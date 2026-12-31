import { soundEngine } from '../audio';
import type { ActiveSpeechLanguage } from './commentaryLanguageManager';
import type { CommentaryTone } from './commentaryQueue';
import type { CommentarySpeaker, CommentaryUtteranceRequest } from './commentaryTypes';
import { resolveCommentaryApiBaseUrl } from './commentaryTypes';

const GEMINI_SAMPLE_RATE = 24_000;
const GEMINI_TTFB_TIMEOUT_MS = 2_500;
const MAX_BUFFER_CACHE_ENTRIES = 128;
const MAX_TTS_CACHE_ENTRIES = 48;
const LOCAL_AUDIO_BASE = '/audio/commentary';

export type AudioErrorCode =
  | 'context_unavailable'
  | 'context_suspended'
  | 'context_resume_failed'
  | 'fetch_http_error'
  | 'fetch_network_error'
  | 'decode_failed'
  | 'play_exception'
  | 'empty_clip_list'
  | 'sequence_failed'
  | 'playback_watchdog_timeout'
  | 'tts_http_error'
  | 'tts_empty_stream'
  | 'tts_stream_error';

export interface AudioErrorLogEntry {
  timestampMs: number;
  code: AudioErrorCode;
  message: string;
  eventKey?: string;
  file?: string;
  status?: number;
  detail?: string;
}

const MAX_ERROR_LOG_ENTRIES = 80;

export interface AudioEngineCallbacks {
  onSpeakerChange: (speaker: CommentarySpeaker | null, speaking: boolean) => void;
  onTtsSuccess: (ttfbMs: number) => void;
  onTtsFailure: (hard: boolean, rateLimited?: boolean) => void;
  onPlaybackComplete: (eventKey: string) => void;
  onAudioUnlocked?: () => void;
  onAudioBlocked?: () => void;
  onError?: (entry: AudioErrorLogEntry) => void;
}

function pcm16BytesToFloat32(bytes: Uint8Array): Float32Array | null {
  const sampleCount = Math.floor(bytes.byteLength / 2);
  if (sampleCount <= 0) return null;
  const out = new Float32Array(sampleCount);
  const view = new DataView(bytes.buffer, bytes.byteOffset, sampleCount * 2);
  for (let i = 0; i < sampleCount; i += 1) {
    out[i] = view.getInt16(i * 2, true) / 32768;
  }
  return out;
}

/**
 * Unified audio-only playback engine for NextGen Cricket.
 * - Primary online voice: Gemini 3.8 TTS streaming PCM (Nitin=Puck, Jocelyn=Kore) with PCM caching.
 * - Deployed studio clips & automatic fallback: Pre-recorded Gemini studio MP3 clips
 *   (multi-speaker podcast & broadcast exchanges) via Web Audio RAM cache.
 * - ZERO robotic device SpeechSynthesis voices and ZERO UI captions/subtitles.
 * - Deadlock-free cancel(): every active delay/clip Promise settles immediately on cancel or destroy.
 */
export class CommentaryAudioEngine {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch | null;
  private readonly disableCloudTts: boolean;
  private readonly callbacks: AudioEngineCallbacks;

  private audioCtx: AudioContext | null = null;
  private ownsAudioCtx = false;
  private gainNode: GainNode | null = null;
  private enabled = true;
  private volume = 0.9;
  private paused = false;
  private speaking = false;
  private activeSpeaker: CommentarySpeaker | null = null;
  private playbackEpoch = 0;
  private activeSources = new Set<AudioBufferSourceNode>();
  private activeSettleFns = new Set<() => void>();
  private activeAbort: AbortController | null = null;
  private delayTimer: ReturnType<typeof setTimeout> | null = null;
  private preloading = new Set<string>();
  private gestureCleanup: (() => void) | null = null;
  private wasBlocked = false;

  // Local MP3 cache, in-flight dedupe, Gemini PCM cache, negative cache & error log ring buffer
  private bufferCache = new Map<string, AudioBuffer>();
  private inFlightLoads = new Map<string, Promise<AudioBuffer | null>>();
  private ttsBufferCache = new Map<string, { sampleRate: number; chunks: Float32Array[] }>();
  private missingFiles = new Set<string>();
  private errorLog: AudioErrorLogEntry[] = [];
  private activeEventKey: string | undefined;

  constructor(
    callbacks: AudioEngineCallbacks,
    options?: { baseUrl?: string; fetchImpl?: typeof fetch | null; disableCloudTts?: boolean }
  ) {
    this.callbacks = callbacks;
    this.disableCloudTts = options?.disableCloudTts ?? true;
    this.baseUrl = (options?.baseUrl ?? resolveCommentaryApiBaseUrl()).replace(/\/+$/, '');
    this.fetchImpl =
      options?.fetchImpl !== undefined
        ? options.fetchImpl
        : typeof fetch === 'function'
          ? fetch.bind(globalThis)
          : null;
    this.bindGestureUnlock();
  }

  private bindGestureUnlock(): void {
    if (typeof window === 'undefined') return;
    const onGesture = () => {
      this.unlockAudioContext();
    };
    window.addEventListener('pointerdown', onGesture, { passive: true });
    window.addEventListener('keydown', onGesture, { passive: true });
    window.addEventListener('touchstart', onGesture, { passive: true });
    this.gestureCleanup = () => {
      window.removeEventListener('pointerdown', onGesture);
      window.removeEventListener('keydown', onGesture);
      window.removeEventListener('touchstart', onGesture);
    };
  }

  private settleAllPending(): void {
    if (this.delayTimer !== null) {
      clearTimeout(this.delayTimer);
      this.delayTimer = null;
    }
    const fns = Array.from(this.activeSettleFns);
    this.activeSettleFns.clear();
    for (const fn of fns) {
      try {
        fn();
      } catch {
        // Ignore cleanup errors
      }
    }
  }

  public configure(enabled: boolean, volume: number): void {
    this.enabled = enabled;
    this.volume = Math.max(0, Math.min(1, volume));
    if (this.gainNode && this.audioCtx) {
      this.gainNode.gain.setTargetAtTime(this.volume, this.audioCtx.currentTime, 0.03);
    }
    if (!this.enabled || this.volume <= 0.01) {
      this.cancel();
    }
  }

  public setPaused(paused: boolean): void {
    if (this.paused === paused) return;
    this.paused = paused;
    if (paused) {
      this.cancel();
    } else {
      this.unlockAudioContext();
    }
  }

  public getPlaybackEpoch(): number {
    return this.playbackEpoch;
  }

  public wasAudioBlocked(): boolean {
    return this.wasBlocked;
  }

  public isSpeaking(): boolean {
    return this.speaking;
  }

  public isAudioUnlocked(): boolean {
    return Boolean(this.audioCtx && this.audioCtx.state === 'running');
  }

  public getActiveSpeaker(): CommentarySpeaker | null {
    return this.activeSpeaker;
  }

  public getCachedClipCount(): number {
    return this.bufferCache.size;
  }

  public getErrorLog(): ReadonlyArray<AudioErrorLogEntry> {
    return this.errorLog;
  }

  public clearErrorLog(): void {
    this.errorLog = [];
  }

  private recordError(
    code: AudioErrorCode,
    message: string,
    extra?: { eventKey?: string; file?: string; status?: number; detail?: string }
  ): void {
    const entry: AudioErrorLogEntry = {
      timestampMs: Date.now(),
      code,
      message,
      eventKey: extra?.eventKey ?? this.activeEventKey,
      ...(extra?.file ? { file: extra.file } : {}),
      ...(extra?.status !== undefined ? { status: extra.status } : {}),
      ...(extra?.detail ? { detail: extra.detail } : {}),
    };
    this.errorLog.push(entry);
    if (this.errorLog.length > MAX_ERROR_LOG_ENTRIES) {
      this.errorLog.shift();
    }
    this.callbacks.onError?.(entry);
    if (code === 'context_suspended' || code === 'playback_watchdog_timeout') {
      console.warn(`[CommentaryAudio] ${code}: ${message}`, entry);
    } else {
      console.error(`[CommentaryAudio] ${code}: ${message}`, entry);
    }
  }

  public unlockAudioContext(): void {
    if (typeof window === 'undefined') return;
    try {
      if (!this.audioCtx) {
        // Prefer SoundEngine's already-unlocked AudioContext from menu clicks when available
        const sharedCtx = soundEngine.getAudioContext();
        if (sharedCtx) {
          this.audioCtx = sharedCtx;
          this.ownsAudioCtx = false;
        } else {
          const Ctor =
            window.AudioContext ||
            (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
          if (!Ctor) {
            this.recordError('context_unavailable', 'Web Audio API AudioContext is not available in this browser');
            return;
          }
          this.audioCtx = new Ctor();
          this.ownsAudioCtx = true;
        }
        this.gainNode = this.audioCtx.createGain();
        this.gainNode.gain.value = this.volume;
        this.gainNode.connect(this.audioCtx.destination);
      }

      if (this.audioCtx.state === 'running') {
        if (this.wasBlocked) {
          this.wasBlocked = false;
          this.callbacks.onAudioUnlocked?.();
        }
        return;
      }

      const state = this.audioCtx.state as string;
      if (state === 'suspended' || state === 'interrupted') {
        void this.audioCtx
          .resume()
          .then(() => {
            if (this.audioCtx?.state === 'running' && this.wasBlocked) {
              this.wasBlocked = false;
              this.callbacks.onAudioUnlocked?.();
            }
          })
          .catch((err) => {
            this.recordError(
              'context_resume_failed',
              'Failed to resume AudioContext after user gesture',
              { detail: err instanceof Error ? err.message : String(err) }
            );
          });
      }
    } catch (err) {
      this.recordError('context_unavailable', 'Exception while initializing AudioContext', {
        detail: err instanceof Error ? err.message : String(err),
      });
    }
  }

  public preloadFiles(relativeFiles: string[]): void {
    if (typeof window === 'undefined' || !this.fetchImpl || relativeFiles.length === 0) return;
    this.unlockAudioContext();
    if (!this.audioCtx) return;

    const priorityOrder = (f: string) => {
      if (f.includes('pre_pod_')) return 0;
      if (f.includes('brk_')) return 1;
      if (f.includes('btb_pod_')) return 2;
      if (f.includes('wkt_') || f.includes('four_') || f.includes('six_')) return 3;
      if (f.includes('ovr_') || f.includes('dot_') || f.includes('run_')) return 4;
      return 5;
    };

    const toFetch = relativeFiles
      .filter((f) => f && !this.bufferCache.has(f) && !this.missingFiles.has(f) && !this.preloading.has(f))
      .sort((a, b) => priorityOrder(a) - priorityOrder(b))
      .slice(0, 64);
    if (toFetch.length === 0) return;

    for (const f of toFetch) this.preloading.add(f);
    void (async () => {
      for (const file of toFetch) {
        try {
          if (!this.audioCtx) break;
          await this.loadLocalBuffer(file);
        } finally {
          this.preloading.delete(file);
        }
      }
    })();
  }

  public cancel(): void {
    this.playbackEpoch += 1;

    // Immediately settle all pending waitMs() / playLocalFile() promises so drainQueue() never deadlocks
    this.settleAllPending();

    if (this.activeAbort) {
      this.activeAbort.abort();
      this.activeAbort = null;
    }

    const now = this.audioCtx?.currentTime ?? 0;
    if (this.gainNode && this.audioCtx && this.activeSources.size > 0) {
      try {
        this.gainNode.gain.cancelScheduledValues(now);
        this.gainNode.gain.setValueAtTime(this.gainNode.gain.value, now);
        this.gainNode.gain.linearRampToValueAtTime(0.0001, now + 0.025);
      } catch {
        // Ignore ramp error
      }
    }

    const toStop = Array.from(this.activeSources);
    this.activeSources.clear();
    for (const src of toStop) {
      try {
        src.onended = null;
        src.stop(this.audioCtx ? now + 0.03 : 0);
        src.disconnect();
      } catch {
        // Already stopped
      }
    }

    if (this.gainNode && this.audioCtx) {
      try {
        this.gainNode.gain.setValueAtTime(this.volume, now + 0.04);
      } catch {
        // Ignore
      }
    }

    if (this.speaking || this.activeSpeaker !== null) {
      this.speaking = false;
      this.activeSpeaker = null;
      soundEngine.setAmbienceDuck(false);
      this.callbacks.onSpeakerChange(null, false);
    }
  }

  public destroy(): void {
    this.cancel();
    if (this.gestureCleanup) {
      this.gestureCleanup();
      this.gestureCleanup = null;
    }
    this.bufferCache.clear();
    this.inFlightLoads.clear();
    this.ttsBufferCache.clear();
    this.missingFiles.clear();
    this.preloading.clear();
    if (this.gainNode) {
      try {
        this.gainNode.disconnect();
      } catch {
        // Ignore
      }
      this.gainNode = null;
    }
    if (this.audioCtx) {
      if (this.ownsAudioCtx) {
        try {
          void this.audioCtx.close();
        } catch {
          // Ignore
        }
      }
      this.audioCtx = null;
      this.ownsAudioCtx = false;
    }
  }

  /**
   * Plays commentary cleanly through:
   * 1. Gemini 3.8 TTS streaming PCM (or cached PCM) when Live / Cloud Voice is active.
   * 2. Deployed studio-recorded MP3 clips (single or multi-speaker podcast exchanges).
   */
  public async play(
    request: CommentaryUtteranceRequest,
    fallbackLocalFiles?: Array<{ speaker: CommentarySpeaker; file: string }>,
    _fallbackTextTurns?: Array<{ speaker: CommentarySpeaker; text: string; delayMs?: number }>
  ): Promise<boolean> {
    if (!this.enabled || this.volume <= 0.01 || this.paused) {
      return false;
    }
    if (typeof window === 'undefined') {
      return false;
    }

    this.activeEventKey = request.eventKey;
    this.unlockAudioContext();
    if (this.audioCtx && (this.audioCtx.state as string) !== 'running') {
      try {
        await Promise.race([
          this.audioCtx.resume(),
          new Promise((r) => setTimeout(r, 180)),
        ]);
      } catch (err) {
        this.recordError('context_resume_failed', 'AudioContext.resume() rejected before playback', {
          eventKey: request.eventKey,
          detail: err instanceof Error ? err.message : String(err),
        });
      }
    }

    // Never start Web Audio buffer sources on a suspended/interrupted context (that stalls onended indefinitely)
    if (!this.audioCtx || this.audioCtx.state !== 'running') {
      this.wasBlocked = true;
      this.recordError(
        this.audioCtx ? 'context_suspended' : 'context_unavailable',
        this.audioCtx
          ? `AudioContext state is "${this.audioCtx.state}" — waiting for user gesture to unlock`
          : 'AudioContext could not be created',
        { eventKey: request.eventKey, detail: this.audioCtx?.state ?? 'missing' }
      );
      this.callbacks.onAudioBlocked?.();
      return false;
    }
    this.wasBlocked = false;

    this.cancel();
    this.activeEventKey = request.eventKey;
    this.speaking = true;
    const myEpoch = this.playbackEpoch;
    let playedAny = false;

    const textTurns = request.turns
      .filter((t): t is { speaker: CommentarySpeaker; text: string; delayMs?: number } =>
        Boolean(t.text && t.text.trim())
      )
      .map((t) => ({
        speaker: t.speaker,
        text: t.text.trim(),
        delayMs: t.delayMs,
      }));

    let skippedScriptOnly = false;
    if (!this.disableCloudTts && (request.source === 'gemini_llm_tts' || request.source === 'gemini_option_b_tts')) {
      if (textTurns.length > 0) {
        playedAny = await this.playGeminiStream(
          textTurns.map((t) => ({ speaker: t.speaker, text: t.text })),
          request.language,
          request.tone,
          myEpoch
        );
      }

      if (!playedAny && this.playbackEpoch === myEpoch && fallbackLocalFiles && fallbackLocalFiles.length > 0) {
        playedAny = await this.playLocalSequence(fallbackLocalFiles, myEpoch, request.eventKey);
      }
    } else {
      const files = request.turns
        .filter((t): t is { speaker: CommentarySpeaker; file: string; delayMs?: number } =>
          Boolean(t.file)
        )
        .map((t) => ({ speaker: t.speaker, file: t.file, delayMs: t.delayMs }));
      if (files.length > 0) {
        playedAny = await this.playLocalSequence(files, myEpoch, request.eventKey);
      } else if (fallbackLocalFiles && fallbackLocalFiles.length > 0) {
        playedAny = await this.playLocalSequence(fallbackLocalFiles, myEpoch, request.eventKey);
      } else if (textTurns.length > 0) {
        // Script-only request (e.g. manifest still loading or unbundled event) — complete quietly
        skippedScriptOnly = true;
      } else {
        this.recordError('empty_clip_list', 'No local MP3 clip files resolved for playback request', {
          eventKey: request.eventKey,
          detail: request.eventType,
        });
      }
    }

    if (this.playbackEpoch === myEpoch) {
      if (!playedAny && !skippedScriptOnly && !this.paused && this.enabled && !this.wasBlocked) {
        this.recordError('sequence_failed', 'Commentary playback finished without playing any audio clip', {
          eventKey: request.eventKey,
          detail: request.source,
        });
      }
      this.speaking = false;
      this.activeSpeaker = null;
      this.activeEventKey = undefined;
      soundEngine.setAmbienceDuck(false);
      this.callbacks.onSpeakerChange(null, false);
      this.callbacks.onPlaybackComplete(request.eventKey);
    }

    return playedAny;
  }

  private async playLocalSequence(
    clips: Array<{ speaker: CommentarySpeaker; file: string; delayMs?: number }>,
    epoch: number,
    eventKey?: string
  ): Promise<boolean> {
    let playedAny = false;
    for (let i = 0; i < clips.length; i += 1) {
      if (this.playbackEpoch !== epoch || this.paused || !this.enabled || this.wasBlocked) {
        return playedAny;
      }
      const clip = clips[i];
      if (i > 0 && playedAny) {
        const gap = clip.delayMs !== undefined ? clip.delayMs : 320;
        if (gap > 0) {
          const waited = await this.waitMs(gap, epoch);
          if (!waited || this.playbackEpoch !== epoch) return playedAny;
        }
      }
      const ok = await this.playLocalFile(clip.file, clip.speaker, epoch, eventKey);
      if (ok) {
        playedAny = true;
      } else if (this.playbackEpoch !== epoch || this.paused || !this.enabled || this.wasBlocked) {
        break;
      }
    }
    return playedAny;
  }

  private waitMs(ms: number, epoch: number): Promise<boolean> {
    return new Promise((resolve) => {
      if (this.playbackEpoch !== epoch) {
        resolve(false);
        return;
      }
      let settled = false;
      const settle = (ok: boolean) => {
        if (settled) return;
        settled = true;
        this.activeSettleFns.delete(onCancel);
        if (timer !== null) {
          clearTimeout(timer);
        }
        if (this.delayTimer === timer) {
          this.delayTimer = null;
        }
        resolve(ok && this.playbackEpoch === epoch);
      };
      const onCancel = () => settle(false);
      this.activeSettleFns.add(onCancel);
      const timer = setTimeout(() => settle(true), ms);
      this.delayTimer = timer;
    });
  }

  private async loadLocalBuffer(relativeFile: string, eventKey?: string): Promise<AudioBuffer | null> {
    if (!this.audioCtx || !this.fetchImpl) {
      this.recordError('context_unavailable', 'Cannot load MP3 without AudioContext and fetch', {
        eventKey,
        file: relativeFile,
      });
      return null;
    }
    if (this.missingFiles.has(relativeFile)) {
      this.recordError('fetch_http_error', 'Skipped clip previously flagged missing (404/410)', {
        eventKey,
        file: relativeFile,
        status: 404,
      });
      return null;
    }

    const cached = this.bufferCache.get(relativeFile);
    if (cached) return cached;

    const existingInFlight = this.inFlightLoads.get(relativeFile);
    if (existingInFlight) return existingInFlight;

    const loadPromise = (async (): Promise<AudioBuffer | null> => {
      const url = `${LOCAL_AUDIO_BASE}/${relativeFile.replace(/^\/+/, '')}`;
      let arrayBuf: ArrayBuffer;
      try {
        const res = await this.fetchImpl!(url, { cache: 'default' });
        if (!res.ok) {
          if (res.status === 404 || res.status === 410) {
            this.missingFiles.add(relativeFile);
          }
          this.recordError('fetch_http_error', `HTTP ${res.status} fetching commentary MP3`, {
            eventKey,
            file: relativeFile,
            status: res.status,
            detail: url,
          });
          return null;
        }
        arrayBuf = await res.arrayBuffer();
      } catch (err) {
        this.recordError('fetch_network_error', 'Network error fetching commentary MP3', {
          eventKey,
          file: relativeFile,
          detail: `${url}: ${err instanceof Error ? err.message : String(err)}`,
        });
        return null;
      }

      if (!this.audioCtx) return null;
      try {
        const decoded = await this.audioCtx.decodeAudioData(arrayBuf.slice(0));
        this.bufferCache.set(relativeFile, decoded);
        if (this.bufferCache.size > MAX_BUFFER_CACHE_ENTRIES) {
          const oldest = this.bufferCache.keys().next().value;
          if (oldest !== undefined) this.bufferCache.delete(oldest);
        }
        return decoded;
      } catch (err) {
        this.recordError('decode_failed', 'Failed to decode commentary MP3 audio data', {
          eventKey,
          file: relativeFile,
          detail: `bytes=${arrayBuf.byteLength}: ${err instanceof Error ? err.message : String(err)}`,
        });
        return null;
      }
    })();

    this.inFlightLoads.set(relativeFile, loadPromise);
    try {
      return await loadPromise;
    } finally {
      this.inFlightLoads.delete(relativeFile);
    }
  }

  private async playLocalFile(
    relativeFile: string,
    speaker: CommentarySpeaker,
    epoch: number,
    eventKey?: string
  ): Promise<boolean> {
    if (!this.audioCtx || !this.gainNode || !this.fetchImpl) {
      this.recordError('context_unavailable', 'AudioContext/GainNode/fetch unavailable in playLocalFile', {
        eventKey,
        file: relativeFile,
      });
      return false;
    }
    const buffer = await this.loadLocalBuffer(relativeFile, eventKey);
    if (!buffer || this.playbackEpoch !== epoch || !this.audioCtx || !this.gainNode) return false;

    if (this.audioCtx.state !== 'running') {
      try {
        await Promise.race([
          this.audioCtx.resume(),
          new Promise((r) => setTimeout(r, 500)),
        ]);
      } catch (err) {
        this.recordError('context_resume_failed', 'AudioContext.resume() failed before starting clip', {
          eventKey,
          file: relativeFile,
          detail: err instanceof Error ? err.message : String(err),
        });
      }
      const resumedState = this.audioCtx?.state as AudioContextState | undefined;
      if (!this.audioCtx || resumedState !== 'running' || this.playbackEpoch !== epoch) {
        if (this.playbackEpoch === epoch) {
          this.wasBlocked = true;
          this.recordError(
            'context_suspended',
            `Cannot start clip because AudioContext state is "${resumedState ?? 'missing'}"`,
            { eventKey, file: relativeFile }
          );
          this.callbacks.onAudioBlocked?.();
        }
        return false;
      }
    }

    return new Promise((resolve) => {
      let settled = false;
      let watchdog: ReturnType<typeof setTimeout> | null = null;
      let src: AudioBufferSourceNode | null = null;

      const cleanup = (ok: boolean) => {
        if (settled) return;
        settled = true;
        this.activeSettleFns.delete(onCancel);
        if (watchdog !== null) {
          clearTimeout(watchdog);
          watchdog = null;
        }
        if (src) {
          this.activeSources.delete(src);
          try {
            src.onended = null;
            src.disconnect();
          } catch {
            // Ignore
          }
        }
        resolve(ok && this.playbackEpoch === epoch);
      };

      const onCancel = () => cleanup(false);
      this.activeSettleFns.add(onCancel);

      try {
        const ctx = this.audioCtx!;
        const now = ctx.currentTime;
        this.gainNode!.gain.cancelScheduledValues(now);
        this.gainNode!.gain.setValueAtTime(this.volume, now);

        src = ctx.createBufferSource();
        src.buffer = buffer;
        src.connect(this.gainNode!);
        this.activeSources.add(src);
        this.speaking = true;
        this.activeSpeaker = speaker;
        soundEngine.setAmbienceDuck(true);
        this.callbacks.onSpeakerChange(speaker, true);

        const maxWaitMs = Math.max(5_000, Math.round(buffer.duration * 1000) + 2_500);
        watchdog = setTimeout(() => {
          this.recordError(
            'playback_watchdog_timeout',
            `onended did not fire within ${maxWaitMs}ms; forcing completion`,
            { eventKey, file: relativeFile, detail: `durationSec=${buffer.duration.toFixed(2)}` }
          );
          cleanup(true);
        }, maxWaitMs);

        src.onended = () => cleanup(true);
        src.start();
      } catch (err) {
        this.recordError('play_exception', 'Exception starting AudioBufferSourceNode', {
          eventKey,
          file: relativeFile,
          detail: err instanceof Error ? err.message : String(err),
        });
        cleanup(false);
      }
    });
  }

  private async playCachedPcm(
    cacheKey: string,
    leadSpeaker: CommentarySpeaker,
    epoch: number
  ): Promise<boolean> {
    const cached = this.ttsBufferCache.get(cacheKey);
    if (!cached || !this.audioCtx || !this.gainNode || cached.chunks.length === 0) return false;
    if (this.audioCtx.state !== 'running') return false;

    const now = this.audioCtx.currentTime;
    this.gainNode.gain.cancelScheduledValues(now);
    this.gainNode.gain.setValueAtTime(this.volume, now);

    let nextPlayTime = now + 0.04;
    this.speaking = true;
    this.activeSpeaker = leadSpeaker;
    soundEngine.setAmbienceDuck(true);
    this.callbacks.onSpeakerChange(leadSpeaker, true);

    for (const samples of cached.chunks) {
      if (this.playbackEpoch !== epoch || !this.audioCtx || !this.gainNode) return false;
      const buf = this.audioCtx.createBuffer(1, samples.length, cached.sampleRate);
      buf.getChannelData(0).set(samples);
      const src = this.audioCtx.createBufferSource();
      src.buffer = buf;
      src.connect(this.gainNode);

      const startAt = Math.max(this.audioCtx.currentTime + 0.015, nextPlayTime);
      nextPlayTime = startAt + buf.duration;
      this.activeSources.add(src);
      src.onended = () => {
        this.activeSources.delete(src);
        try {
          src.disconnect();
        } catch {
          // Ignore
        }
      };
      src.start(startAt);
    }

    const remainingMs = this.audioCtx
      ? Math.max(0, Math.round((nextPlayTime - this.audioCtx.currentTime) * 1000))
      : 0;
    if (remainingMs > 10 && this.playbackEpoch === epoch) {
      await this.waitMs(remainingMs, epoch);
    }
    return this.playbackEpoch === epoch;
  }

  private async playGeminiStream(
    turns: Array<{ speaker: CommentarySpeaker; text: string }>,
    language: ActiveSpeechLanguage,
    tone: CommentaryTone,
    epoch: number
  ): Promise<boolean> {
    if (this.disableCloudTts || !this.audioCtx || !this.gainNode || !this.fetchImpl) return false;
    if (this.audioCtx.state !== 'running') return false;

    const leadSpeaker: CommentarySpeaker = turns[0]?.speaker ?? 'lead';
    const cacheKey = `${language}:${tone}:${turns.map((t) => `${t.speaker}:${t.text}`).join('|')}`;
    if (this.ttsBufferCache.has(cacheKey)) {
      return this.playCachedPcm(cacheKey, leadSpeaker, epoch);
    }

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    this.activeAbort = controller;
    let gotFirstChunk = false;
    const ttfbTimer =
      controller && typeof setTimeout === 'function'
        ? setTimeout(() => {
            if (!gotFirstChunk) controller.abort();
          }, GEMINI_TTFB_TIMEOUT_MS)
        : null;

    const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
    let nextPlayTime = this.audioCtx.currentTime + 0.09;
    let sampleRate = GEMINI_SAMPLE_RATE;
    let carryByte: number | null = null;
    const recordedChunks: Float32Array[] = [];

    try {
      const res = await this.fetchImpl(`${this.baseUrl}/api/commentary/tts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ language, tone, turns }),
        signal: controller?.signal,
      });

      if (!res.ok || !res.body) {
        if (this.playbackEpoch === epoch) {
          this.recordError('tts_http_error', `HTTP ${res.status} from commentary TTS endpoint`, {
            status: res.status,
          });
          this.callbacks.onTtsFailure(true, res.status === 429);
        }
        return false;
      }

      const srHeader = Number(res.headers.get('X-Audio-Sample-Rate'));
      if (Number.isFinite(srHeader) && srHeader >= 8_000 && srHeader <= 48_000) {
        sampleRate = srHeader;
      }

      const reader = res.body.getReader();
      while (true) {
        if (this.playbackEpoch !== epoch || this.paused || !this.enabled) {
          try {
            await reader.cancel();
          } catch {
            // Ignore cancel errors
          }
          return gotFirstChunk;
        }

        const { value, done } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;

        if (!gotFirstChunk) {
          gotFirstChunk = true;
          if (ttfbTimer !== null) clearTimeout(ttfbTimer);
          const ttfb = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt;
          this.callbacks.onTtsSuccess(ttfb);
          const now = this.audioCtx.currentTime;
          this.gainNode.gain.cancelScheduledValues(now);
          this.gainNode.gain.setValueAtTime(this.volume, now);
          this.speaking = true;
          this.activeSpeaker = leadSpeaker;
          soundEngine.setAmbienceDuck(true);
          this.callbacks.onSpeakerChange(leadSpeaker, true);
        }

        let chunk = value;
        if (carryByte !== null) {
          const merged = new Uint8Array(value.byteLength + 1);
          merged[0] = carryByte;
          merged.set(value, 1);
          chunk = merged;
          carryByte = null;
        }
        if (chunk.byteLength % 2 === 1) {
          carryByte = chunk[chunk.byteLength - 1];
          chunk = chunk.subarray(0, chunk.byteLength - 1);
        }
        if (chunk.byteLength < 2 || !this.audioCtx || !this.gainNode) continue;

        const samples = pcm16BytesToFloat32(chunk);
        if (!samples || samples.length === 0) continue;
        recordedChunks.push(samples);

        try {
          const buf = this.audioCtx.createBuffer(1, samples.length, sampleRate);
          buf.getChannelData(0).set(samples);
          const src = this.audioCtx.createBufferSource();
          src.buffer = buf;
          src.connect(this.gainNode);

          const startAt = Math.max(this.audioCtx.currentTime + 0.015, nextPlayTime);
          nextPlayTime = startAt + buf.duration;
          this.activeSources.add(src);
          src.onended = () => {
            this.activeSources.delete(src);
            try {
              src.disconnect();
            } catch {
              // Ignore
            }
          };
          src.start(startAt);
        } catch {
          // Skip malformed chunk silently
        }
      }

      if (!gotFirstChunk) {
        if (this.playbackEpoch === epoch) {
          this.recordError('tts_empty_stream', 'Commentary TTS stream ended without audio data');
          this.callbacks.onTtsFailure(true);
        }
        return false;
      }

      if (recordedChunks.length > 0 && this.playbackEpoch === epoch) {
        this.ttsBufferCache.set(cacheKey, { sampleRate, chunks: recordedChunks });
        if (this.ttsBufferCache.size > MAX_TTS_CACHE_ENTRIES) {
          const oldest = this.ttsBufferCache.keys().next().value;
          if (oldest !== undefined) this.ttsBufferCache.delete(oldest);
        }
      }

      const remainingMs = this.audioCtx
        ? Math.max(0, Math.round((nextPlayTime - this.audioCtx.currentTime) * 1000))
        : 0;
      if (remainingMs > 10 && this.playbackEpoch === epoch) {
        await this.waitMs(remainingMs, epoch);
      }
      return true;
    } catch (err) {
      if (this.playbackEpoch === epoch && !gotFirstChunk) {
        this.recordError('tts_stream_error', 'Commentary TTS stream failed or timed out', {
          detail: err instanceof Error ? err.message : String(err),
        });
        // Trip TTS circuit hard on timeout/network failure so subsequent balls immediately use studio MP3s
        this.callbacks.onTtsFailure(true, false);
      }
      return gotFirstChunk;
    } finally {
      if (ttfbTimer !== null) clearTimeout(ttfbTimer);
      if (this.activeAbort === controller) {
        this.activeAbort = null;
      }
    }
  }
}
