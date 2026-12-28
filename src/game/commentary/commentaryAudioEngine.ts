import { soundEngine } from '../audio';
import type { ActiveSpeechLanguage } from './commentaryLanguageManager';
import type { CommentaryTone } from './commentaryQueue';
import type { CommentarySpeaker, CommentaryUtteranceRequest } from './commentaryTypes';
import { resolveCommentaryApiBaseUrl } from './commentaryTypes';

const GEMINI_SAMPLE_RATE = 24_000;
const GEMINI_TTFB_TIMEOUT_MS = 2_800;
const MAX_BUFFER_CACHE_ENTRIES = 128;
const LOCAL_AUDIO_BASE = '/audio/commentary';

export interface AudioEngineCallbacks {
  onSpeakerChange: (speaker: CommentarySpeaker | null, speaking: boolean) => void;
  onTtsSuccess: (ttfbMs: number) => void;
  onTtsFailure: (hard: boolean, rateLimited?: boolean) => void;
  onPlaybackComplete: (eventKey: string) => void;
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
 * - Offline-first: preloads bundled MP3 clips into RAM for zero-latency broadcast triggers.
 * - Smooth per-clip fade-out on barge-in cancellation (no harsh clicks or pops).
 * - Ducks stadium ambience smoothly while speaking and restores immediately on completion.
 * - ZERO Web Speech API usage, ZERO captions/subtitles/text fallbacks anywhere.
 * - Dormant Gemini 3.8 TTS streaming PCM path preserved for future live mode opt-in.
 */
export class CommentaryAudioEngine {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch | null;
  private readonly callbacks: AudioEngineCallbacks;

  private audioCtx: AudioContext | null = null;
  private gainNode: GainNode | null = null;
  private enabled = true;
  private volume = 0.9;
  private paused = false;
  private speaking = false;
  private activeSpeaker: CommentarySpeaker | null = null;
  private playbackEpoch = 0;
  private activeSources = new Set<AudioBufferSourceNode>();
  private activeAbort: AbortController | null = null;
  private delayTimer: ReturnType<typeof setTimeout> | null = null;
  private preloading = new Set<string>();

  // Local MP3 cache & negative cache so missing files aren't requested repeatedly
  private bufferCache = new Map<string, AudioBuffer>();
  private missingFiles = new Set<string>();

  constructor(
    callbacks: AudioEngineCallbacks,
    options?: { baseUrl?: string; fetchImpl?: typeof fetch | null }
  ) {
    this.callbacks = callbacks;
    this.baseUrl = (options?.baseUrl ?? resolveCommentaryApiBaseUrl()).replace(/\/+$/, '');
    this.fetchImpl =
      options?.fetchImpl !== undefined
        ? options.fetchImpl
        : typeof fetch === 'function'
          ? fetch.bind(globalThis)
          : null;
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
    this.paused = paused;
    if (paused) {
      this.cancel();
    } else {
      this.unlockAudioContext();
    }
  }

  public isSpeaking(): boolean {
    return this.speaking;
  }

  public getActiveSpeaker(): CommentarySpeaker | null {
    return this.activeSpeaker;
  }

  public getCachedClipCount(): number {
    return this.bufferCache.size;
  }

  public unlockAudioContext(): void {
    if (typeof window === 'undefined') return;
    try {
      const Ctor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      if (!this.audioCtx) {
        this.audioCtx = new Ctor();
        this.gainNode = this.audioCtx.createGain();
        this.gainNode.gain.value = this.volume;
        this.gainNode.connect(this.audioCtx.destination);
      }
      if (this.audioCtx.state === 'suspended') {
        void this.audioCtx.resume().catch(() => {
          // Silently ignore autoplay refusal until next user gesture
        });
      }
    } catch {
      // Silently skip when Web Audio is unavailable (e.g. Node unit tests)
    }
  }

  /**
   * Warm-caches bundled offline MP3 clips into Web Audio buffers sequentially
   * so boundaries, wickets, and overs play with 0 ms delay during matches.
   */
  public preloadFiles(relativeFiles: string[]): void {
    if (typeof window === 'undefined' || !this.fetchImpl || relativeFiles.length === 0) return;
    this.unlockAudioContext();
    if (!this.audioCtx) return;

    const toFetch = relativeFiles
      .filter((f) => f && !this.bufferCache.has(f) && !this.missingFiles.has(f) && !this.preloading.has(f))
      .slice(0, 48);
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
    if (this.delayTimer !== null) {
      clearTimeout(this.delayTimer);
      this.delayTimer = null;
    }

    if (this.activeAbort) {
      this.activeAbort.abort();
      this.activeAbort = null;
    }

    // Tiny soft ramp stops active buffers cleanly without clicks/pops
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
    this.bufferCache.clear();
    this.missingFiles.clear();
    this.preloading.clear();
    if (this.audioCtx) {
      try {
        void this.audioCtx.close();
      } catch {
        // Ignore
      }
      this.audioCtx = null;
      this.gainNode = null;
    }
  }

  /**
   * Plays a commentary request (offline local MP3 solo/pair or optional streaming PCM).
   * Returns true if audio played; false if skipped silently.
   */
  public async play(
    request: CommentaryUtteranceRequest,
    fallbackLocalFiles?: Array<{ speaker: CommentarySpeaker; file: string }>
  ): Promise<boolean> {
    if (!this.enabled || this.volume <= 0.01 || this.paused) {
      return false;
    }
    if (typeof window === 'undefined') {
      return false;
    }

    this.unlockAudioContext();
    this.cancel();

    const myEpoch = this.playbackEpoch;
    let playedAny = false;

    if (request.source === 'gemini_llm_tts' || request.source === 'gemini_option_b_tts') {
      const textTurns = request.turns
        .filter((t): t is { speaker: CommentarySpeaker; text: string; delayMs?: number } =>
          Boolean(t.text && t.text.trim())
        )
        .map((t) => ({ speaker: t.speaker, text: t.text.trim() }));

      if (textTurns.length > 0) {
        playedAny = await this.playGeminiStream(
          textTurns,
          request.language,
          request.tone,
          myEpoch
        );
      }

      if (!playedAny && this.playbackEpoch === myEpoch && fallbackLocalFiles && fallbackLocalFiles.length > 0) {
        playedAny = await this.playLocalSequence(fallbackLocalFiles, myEpoch);
      }
    } else {
      const files = request.turns
        .filter((t): t is { speaker: CommentarySpeaker; file: string; delayMs?: number } =>
          Boolean(t.file)
        )
        .map((t) => ({ speaker: t.speaker, file: t.file, delayMs: t.delayMs }));
      playedAny = await this.playLocalSequence(files, myEpoch);
    }

    if (this.playbackEpoch === myEpoch) {
      this.speaking = false;
      this.activeSpeaker = null;
      soundEngine.setAmbienceDuck(false);
      this.callbacks.onSpeakerChange(null, false);
      this.callbacks.onPlaybackComplete(request.eventKey);
    }

    return playedAny;
  }

  private async playLocalSequence(
    clips: Array<{ speaker: CommentarySpeaker; file: string; delayMs?: number }>,
    epoch: number
  ): Promise<boolean> {
    let playedAny = false;
    for (let i = 0; i < clips.length; i += 1) {
      if (this.playbackEpoch !== epoch || this.paused || !this.enabled) {
        return playedAny;
      }
      const clip = clips[i];
      if (i > 0) {
        const gap = clip.delayMs !== undefined ? clip.delayMs : 340;
        if (gap > 0) {
          const waited = await this.waitMs(gap, epoch);
          if (!waited || this.playbackEpoch !== epoch) return playedAny;
        }
      }
      const ok = await this.playLocalFile(clip.file, clip.speaker, epoch);
      if (ok) {
        playedAny = true;
      } else {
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
      this.delayTimer = setTimeout(() => {
        this.delayTimer = null;
        resolve(this.playbackEpoch === epoch);
      }, ms);
    });
  }

  private async loadLocalBuffer(relativeFile: string): Promise<AudioBuffer | null> {
    if (!this.audioCtx || !this.fetchImpl) return null;
    if (this.missingFiles.has(relativeFile)) return null;

    const cached = this.bufferCache.get(relativeFile);
    if (cached) return cached;

    try {
      const url = `${LOCAL_AUDIO_BASE}/${relativeFile.replace(/^\/+/, '')}`;
      const res = await this.fetchImpl(url, { cache: 'force-cache' });
      if (!res.ok) {
        this.missingFiles.add(relativeFile);
        return null;
      }
      const arrayBuf = await res.arrayBuffer();
      if (!this.audioCtx) return null;
      const decoded = await this.audioCtx.decodeAudioData(arrayBuf.slice(0));
      this.bufferCache.set(relativeFile, decoded);
      if (this.bufferCache.size > MAX_BUFFER_CACHE_ENTRIES) {
        const oldest = this.bufferCache.keys().next().value;
        if (oldest !== undefined) this.bufferCache.delete(oldest);
      }
      return decoded;
    } catch {
      this.missingFiles.add(relativeFile);
      return null;
    }
  }

  private async playLocalFile(
    relativeFile: string,
    speaker: CommentarySpeaker,
    epoch: number
  ): Promise<boolean> {
    if (!this.audioCtx || !this.gainNode || !this.fetchImpl) return false;
    const buffer = await this.loadLocalBuffer(relativeFile);
    if (!buffer || this.playbackEpoch !== epoch || !this.audioCtx || !this.gainNode) return false;

    return new Promise((resolve) => {
      try {
        const ctx = this.audioCtx!;
        const now = ctx.currentTime;
        this.gainNode!.gain.cancelScheduledValues(now);
        this.gainNode!.gain.setValueAtTime(this.volume, now);

        const src = ctx.createBufferSource();
        src.buffer = buffer;
        src.connect(this.gainNode!);
        this.activeSources.add(src);
        this.speaking = true;
        this.activeSpeaker = speaker;
        soundEngine.setAmbienceDuck(true);
        this.callbacks.onSpeakerChange(speaker, true);

        const done = () => {
          this.activeSources.delete(src);
          try {
            src.disconnect();
          } catch {
            // Ignore
          }
          resolve(this.playbackEpoch === epoch);
        };

        src.onended = done;
        src.start();
      } catch {
        resolve(false);
      }
    });
  }

  private async playGeminiStream(
    turns: Array<{ speaker: CommentarySpeaker; text: string }>,
    language: ActiveSpeechLanguage,
    tone: CommentaryTone,
    epoch: number
  ): Promise<boolean> {
    if (!this.audioCtx || !this.gainNode || !this.fetchImpl) return false;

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
    const leadSpeaker: CommentarySpeaker = turns[0]?.speaker ?? 'lead';

    try {
      const res = await this.fetchImpl(`${this.baseUrl}/api/commentary/tts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ language, tone, turns }),
        signal: controller?.signal,
      });

      if (!res.ok || !res.body) {
        if (this.playbackEpoch === epoch) {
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
          this.callbacks.onTtsFailure(true);
        }
        return false;
      }

      const remainingMs = this.audioCtx
        ? Math.max(0, Math.round((nextPlayTime - this.audioCtx.currentTime) * 1000))
        : 0;
      if (remainingMs > 10 && this.playbackEpoch === epoch) {
        await this.waitMs(remainingMs, epoch);
      }
      return true;
    } catch {
      if (this.playbackEpoch === epoch && !gotFirstChunk) {
        this.callbacks.onTtsFailure(false);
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
