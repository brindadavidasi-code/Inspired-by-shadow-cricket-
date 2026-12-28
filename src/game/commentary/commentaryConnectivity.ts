import type { CommentaryMode } from './commentaryTypes';
import { resolveCommentaryApiBaseUrl } from './commentaryTypes';

type CircuitState = 'closed' | 'open' | 'half_open';

export interface ServiceHealth {
  state: CircuitState;
  consecutiveFailures: number;
  consecutiveSlow: number;
  consecutiveProbeSuccesses: number;
  openedAtMs: number;
  retryDelayMs: number;
  nextProbeAtMs: number;
}

export interface HealthProbeResponse {
  ok: boolean;
  provider?: string;
  llmConfigured: boolean;
  ttsConfigured: boolean;
  llmModel?: string;
  ttsSoloModel?: string;
  ttsMultiModel?: string;
}

const BASE_RETRY_MS = 10_000;
const MAX_RETRY_MS = 60_000;
const MIN_DWELL_IN_FALLBACK_MS = 20_000;
const PROBE_TIMEOUT_MS = 2_500;
const REQUIRED_PROBE_SUCCESSES = 2;

function makeCircuit(): ServiceHealth {
  return {
    state: 'closed',
    consecutiveFailures: 0,
    consecutiveSlow: 0,
    consecutiveProbeSuccesses: 0,
    openedAtMs: 0,
    retryDelayMs: BASE_RETRY_MS,
    nextProbeAtMs: 0,
  };
}

function addJitter(ms: number): number {
  return Math.round(ms * (0.85 + Math.random() * 0.3));
}

/**
 * Dual-axis real connectivity & circuit-breaker monitor for Google-native Gemini commentary.
 * - Tracks Gemini LLM (Option A dialogue) and Gemini 3.8 TTS (cloud voice) independently.
 * - Verifies actual backend/API health rather than trusting device Wi-Fi status.
 * - Uses exponential backoff (10s -> 20s -> 40s -> 60s), minimum dwell time,
 *   and 2-probe recovery hysteresis so unstable mobile networks never flap modes.
 */
export class CommentaryConnectivityMonitor {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch | null;
  private llm: ServiceHealth = makeCircuit();
  private tts: ServiceHealth = makeCircuit();
  private deviceOnline = true;
  private appVisible = true;
  private probeInFlight = false;
  private serverLlmConfigured = true;
  private serverTtsConfigured = true;
  private promotionPending = false;
  private modeChangeListeners = new Set<(mode: CommentaryMode) => void>();
  private lastEmittedMode: CommentaryMode = 'offline';
  private enabled = true;
  private cleanupFns: Array<() => void> = [];
  private settleTimer: number | null = null;
  private lastConfigCheckAtMs = 0;
  private readonly offlineOnly: boolean;

  constructor(options?: { baseUrl?: string; fetchImpl?: typeof fetch | null; offlineOnly?: boolean }) {
    this.offlineOnly = Boolean(options?.offlineOnly);
    this.baseUrl = (options?.baseUrl ?? resolveCommentaryApiBaseUrl()).replace(/\/+$/, '');
    this.fetchImpl =
      options?.fetchImpl !== undefined
        ? options.fetchImpl
        : typeof fetch === 'function'
          ? fetch.bind(globalThis)
          : null;

    // On Capacitor APK with no backend URL configured, or offline-only mode, skip network probes
    if (
      this.offlineOnly ||
      (!this.baseUrl && typeof window !== 'undefined' && window.location.protocol === 'capacitor:')
    ) {
      this.serverLlmConfigured = false;
      this.serverTtsConfigured = false;
      this.openCircuit(this.llm, Date.now());
      this.openCircuit(this.tts, Date.now());
    }

    this.deviceOnline =
      typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean'
        ? navigator.onLine
        : true;

    if (!this.offlineOnly) {
      this.llm.state = 'half_open';
      this.tts.state = 'half_open';
      this.llm.openedAtMs = 0;
      this.tts.openedAtMs = 0;
      this.bindLifecycle();
    }
  }

  public destroy(): void {
    if (this.settleTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(this.settleTimer);
      this.settleTimer = null;
    }
    for (const fn of this.cleanupFns) fn();
    this.cleanupFns = [];
    this.modeChangeListeners.clear();
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    this.notifyModeIfChanged();
  }

  public subscribeMode(listener: (mode: CommentaryMode) => void): () => void {
    this.modeChangeListeners.add(listener);
    listener(this.getEffectiveMode());
    return () => {
      this.modeChangeListeners.delete(listener);
    };
  }

  public isAppVisible(): boolean {
    return this.appVisible;
  }

  public isLlmAvailable(): boolean {
    return this.enabled && this.deviceOnline && this.serverLlmConfigured && this.llm.state === 'closed';
  }

  public isTtsAvailable(): boolean {
    return this.enabled && this.deviceOnline && this.serverTtsConfigured && this.tts.state === 'closed';
  }

  public getEffectiveMode(): CommentaryMode {
    if (!this.enabled) return 'off';
    const llmOk = this.isLlmAvailable();
    const ttsOk = this.isTtsAvailable();
    if (llmOk && ttsOk) return 'live';
    if (!llmOk && ttsOk) return 'cloud_voice';
    if (llmOk && !ttsOk) return 'device_voice';
    return 'offline';
  }

  public getDiagnostics(): {
    deviceOnline: boolean;
    llm: ServiceHealth;
    tts: ServiceHealth;
    promotionPending: boolean;
  } {
    return {
      deviceOnline: this.deviceOnline,
      llm: { ...this.llm },
      tts: { ...this.tts },
      promotionPending: this.promotionPending,
    };
  }

  /**
   * Called at safe cutover boundaries (between deliveries / end of over)
   * so promoting back up to Live/Cloud Voice never interrupts mid-sentence.
   */
  public commitPendingPromotion(): boolean {
    if (!this.promotionPending) return false;
    this.promotionPending = false;
    this.notifyModeIfChanged();
    return true;
  }

  public recordLlmSuccess(latencyMs: number, slowThresholdMs = 4_500): void {
    this.llm.consecutiveFailures = 0;
    if (latencyMs > slowThresholdMs) {
      this.llm.consecutiveSlow += 1;
      if (this.llm.consecutiveSlow >= 2) {
        this.openCircuit(this.llm, Date.now());
      }
      return;
    }
    this.llm.consecutiveSlow = 0;
    if (this.llm.state !== 'closed') {
      this.tryRecoverCircuit(this.llm, Date.now());
    }
  }

  public recordLlmFailure(hard = true, nowMs = Date.now(), cooldownOverrideMs?: number): void {
    this.llm.consecutiveFailures += 1;
    if (hard || this.llm.consecutiveFailures >= 2) {
      this.openCircuit(this.llm, nowMs, cooldownOverrideMs);
    }
  }

  public recordTtsSuccess(ttfbMs: number, slowThresholdMs = 2_200): void {
    this.tts.consecutiveFailures = 0;
    if (ttfbMs > slowThresholdMs) {
      this.tts.consecutiveSlow += 1;
      if (this.tts.consecutiveSlow >= 2) {
        this.openCircuit(this.tts, Date.now());
      }
      return;
    }
    this.tts.consecutiveSlow = 0;
    if (this.tts.state !== 'closed') {
      this.tryRecoverCircuit(this.tts, Date.now());
    }
  }

  public recordTtsFailure(hard = true, nowMs = Date.now(), cooldownOverrideMs?: number): void {
    this.tts.consecutiveFailures += 1;
    if (hard || this.tts.consecutiveFailures >= 2) {
      this.openCircuit(this.tts, nowMs, cooldownOverrideMs);
    }
  }

  public setDeviceOnline(online: boolean, nowMs = Date.now()): void {
    this.deviceOnline = online;
    if (!online) {
      this.openCircuit(this.llm, nowMs);
      this.openCircuit(this.tts, nowMs);
      return;
    }
    this.llm.retryDelayMs = BASE_RETRY_MS;
    this.tts.retryDelayMs = BASE_RETRY_MS;
    this.llm.nextProbeAtMs = nowMs;
    this.tts.nextProbeAtMs = nowMs;
  }

  public async probeHealth(force = false, nowMs = Date.now()): Promise<boolean> {
    if (this.offlineOnly || !this.enabled || !this.deviceOnline || !this.fetchImpl || this.probeInFlight) {
      return false;
    }
    if (
      !force &&
      this.llm.state === 'closed' &&
      this.tts.state === 'closed' &&
      nowMs - this.lastConfigCheckAtMs < 60_000
    ) {
      return true;
    }
    const dueLlm = this.llm.state !== 'closed' && nowMs >= this.llm.nextProbeAtMs;
    const dueTts = this.tts.state !== 'closed' && nowMs >= this.tts.nextProbeAtMs;
    if (!force && !dueLlm && !dueTts && (this.llm.state !== 'closed' || this.tts.state !== 'closed')) {
      return false;
    }

    this.probeInFlight = true;
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeoutId =
      controller && typeof setTimeout === 'function'
        ? setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS)
        : null;

    try {
      const url = `${this.baseUrl}/api/commentary/health`;
      const res = await this.fetchImpl(url, {
        method: 'GET',
        cache: 'no-store',
        signal: controller?.signal,
      });
      if (!res.ok) {
        this.openCircuit(this.llm, Date.now());
        this.openCircuit(this.tts, Date.now());
        return false;
      }
      const data = (await res.json()) as Partial<HealthProbeResponse>;
      this.lastConfigCheckAtMs = Date.now();
      this.serverLlmConfigured = Boolean(data.llmConfigured);
      this.serverTtsConfigured = Boolean(data.ttsConfigured);

      const t = Date.now();
      if (this.serverLlmConfigured) {
        if (this.llm.state === 'closed' || force || t >= this.llm.nextProbeAtMs) {
          this.tryRecoverCircuit(this.llm, t);
        }
      } else {
        this.openCircuit(this.llm, t);
      }
      if (this.serverTtsConfigured) {
        if (this.tts.state === 'closed' || force || t >= this.tts.nextProbeAtMs) {
          this.tryRecoverCircuit(this.tts, t);
        }
      } else {
        this.openCircuit(this.tts, t);
      }
      return data.ok === true;
    } catch {
      const t = Date.now();
      this.openCircuit(this.llm, t);
      this.openCircuit(this.tts, t);
      return false;
    } finally {
      if (timeoutId !== null) clearTimeout(timeoutId);
      this.probeInFlight = false;
    }
  }

  private openCircuit(c: ServiceHealth, nowMs: number, cooldownOverrideMs?: number): void {
    const wasClosed = c.state === 'closed';
    c.state = 'open';
    c.consecutiveProbeSuccesses = 0;
    if (cooldownOverrideMs && cooldownOverrideMs > 0) {
      c.openedAtMs = nowMs;
      c.retryDelayMs = Math.max(BASE_RETRY_MS, cooldownOverrideMs);
      c.nextProbeAtMs = nowMs + cooldownOverrideMs;
    } else if (wasClosed || c.openedAtMs === 0) {
      c.openedAtMs = nowMs;
      c.retryDelayMs = BASE_RETRY_MS;
      c.nextProbeAtMs = nowMs + addJitter(c.retryDelayMs);
    } else {
      c.retryDelayMs = Math.min(MAX_RETRY_MS, c.retryDelayMs * 2);
      c.nextProbeAtMs = nowMs + addJitter(c.retryDelayMs);
    }
    this.notifyModeIfChanged();
  }

  private tryRecoverCircuit(c: ServiceHealth, nowMs: number): void {
    if (c.state === 'closed') return;
    const isInitialStartup = c.openedAtMs === 0 && c.state === 'half_open';
    const dwelledEnough = isInitialStartup || nowMs - c.openedAtMs >= MIN_DWELL_IN_FALLBACK_MS;

    if (c.state === 'open') {
      c.state = 'half_open';
      c.consecutiveProbeSuccesses = 1;
      c.nextProbeAtMs = nowMs + 3_000;
      return;
    }

    c.consecutiveProbeSuccesses += 1;
    if (isInitialStartup || (dwelledEnough && c.consecutiveProbeSuccesses >= REQUIRED_PROBE_SUCCESSES)) {
      c.state = 'closed';
      c.consecutiveFailures = 0;
      c.consecutiveSlow = 0;
      c.consecutiveProbeSuccesses = 0;
      c.openedAtMs = 0;
      c.retryDelayMs = BASE_RETRY_MS;
      c.nextProbeAtMs = 0;
      if (!isInitialStartup) {
        this.promotionPending = true;
      } else {
        this.notifyModeIfChanged();
      }
    } else {
      c.nextProbeAtMs = nowMs + 3_000;
    }
  }

  private notifyModeIfChanged(): void {
    const next = this.getEffectiveMode();
    if (next === this.lastEmittedMode) return;
    this.lastEmittedMode = next;
    for (const listener of this.modeChangeListeners) {
      listener(next);
    }
  }

  private bindLifecycle(): void {
    if (typeof window === 'undefined') return;

    const onOnline = () => {
      this.setDeviceOnline(true);
      if (this.settleTimer !== null) window.clearTimeout(this.settleTimer);
      this.settleTimer = window.setTimeout(() => {
        void this.probeHealth(true);
      }, 2_000);
    };
    const onOffline = () => {
      this.setDeviceOnline(false);
    };
    const onVisibility = () => {
      const visible = typeof document === 'undefined' ? true : document.visibilityState === 'visible';
      this.appVisible = visible;
      if (visible && this.deviceOnline && this.enabled) {
        if (this.settleTimer !== null) window.clearTimeout(this.settleTimer);
        this.settleTimer = window.setTimeout(() => {
          void this.probeHealth(false);
        }, 2_000);
      }
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibility);
    }
    this.cleanupFns.push(() => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibility);
      }
    });
  }
}
