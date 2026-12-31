import {
  FilesetResolver,
  PoseLandmarker,
  type NormalizedLandmark,
  type PoseLandmarkerResult,
} from '@mediapipe/tasks-vision';
import type {
  PoseWorkerRequest,
  PoseWorkerResponse,
  WorkerModelAttempt,
} from './poseWorker';
import type { BatExtensionSignal } from './batExtensionDetector';

/**
 * Version-pinned MediaPipe Tasks Vision runtime & model loader.
 * Loads local bundled assets in public/mediapipe/ first so Android WebView / APK builds
 * never depend on runtime @latest CDN lookups, with version-pinned CDN fallbacks.
 *
 * Off-main-thread execution:
 * - Prefers running PoseLandmarker inside a dedicated ES module Web Worker using
 *   transferable downscaled ImageBitmap frames so Three.js rendering and touch input
 *   never block on MediaPipe inference.
 * - Automatically falls back to the main-thread PoseLandmarker if module Workers,
 *   createImageBitmap, or worker WASM init fail on older Android WebViews.
 */
const PINNED_VISION_VERSION = '1.5.0';
const LOCAL_WASM_ROOT = '/mediapipe/wasm';
const PINNED_CDN_WASM_ROOT = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${PINNED_VISION_VERSION}/wasm`;

const LOCAL_LITE_MODEL = '/mediapipe/models/pose_landmarker_lite.task';
const LOCAL_FULL_MODEL = '/mediapipe/models/pose_landmarker_full.task';
const PINNED_CDN_LITE_MODEL =
  'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task';
const PINNED_CDN_FULL_MODEL =
  'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task';

const WORKER_FRAME_TIMEOUT_MS = 2200;
const WORKER_INIT_TIMEOUT_MS = 10000;
// Match MediaPipe PoseLandmarker native 256px input to cut bitmap transfer & Android inference lag
const WORKER_MAX_BITMAP_WIDTH = 256;

export interface PoseRunner {
  kind: 'worker' | 'main';
  detectBitmap?: (bitmap: ImageBitmap, timestampMs: number) => Promise<{
    result: PoseLandmarkerResult;
    inferenceMs: number;
  }>;
  detectVideo?: (video: HTMLVideoElement, timestampMs: number) => {
    result: PoseLandmarkerResult;
    inferenceMs: number;
  };
  close: () => void;
}

let sharedRunner: PoseRunner | null = null;
let initPromise: Promise<PoseRunner> | null = null;
let activeRuntimeLabel = 'uninitialized';
let activeDelegate: 'GPU' | 'CPU' | 'UNKNOWN' = 'UNKNOWN';
let landmarkerInitStatus: 'uninitialized' | 'loading' | 'ready' | 'error' = 'uninitialized';
let lastInitError: string | null = null;
let lastInferenceError: string | null = null;
let lastBatExtension: BatExtensionSignal | null = null;

// Global monotonic clock shared across ALL PoseLandmarker.detectForVideo calls
// so switching from Calibration <video> to gameplay PiP <video> never sends a backward timestamp.
let globalLastTimestampMs = 0;
let globalLoopSeq = 0;
let activeLoopSeq = 0;

function toAbsoluteUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  if (typeof window !== 'undefined' && window.location?.origin) {
    try {
      return new URL(path, window.location.origin).href;
    } catch {
      return path;
    }
  }
  return path;
}

function isMobileEnvironment(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    (/Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || navigator.maxTouchPoints > 1)
  );
}

function getModelAttempts(cpuOnly = false): WorkerModelAttempt[] {
  const mobile = isMobileEnvironment();
  if (cpuOnly) {
    return [
      { url: toAbsoluteUrl(LOCAL_LITE_MODEL), delegate: 'CPU', tag: 'local-lite-cpu' },
      { url: toAbsoluteUrl(LOCAL_FULL_MODEL), delegate: 'CPU', tag: 'local-full-cpu' },
      { url: PINNED_CDN_LITE_MODEL, delegate: 'CPU', tag: 'pinned-lite-cpu' },
    ];
  }
  if (mobile) {
    return [
      { url: toAbsoluteUrl(LOCAL_LITE_MODEL), delegate: 'GPU', tag: 'local-lite-gpu' },
      { url: toAbsoluteUrl(LOCAL_LITE_MODEL), delegate: 'CPU', tag: 'local-lite-cpu' },
      { url: toAbsoluteUrl(LOCAL_FULL_MODEL), delegate: 'CPU', tag: 'local-full-cpu' },
      { url: PINNED_CDN_LITE_MODEL, delegate: 'CPU', tag: 'pinned-lite-cpu' },
      { url: PINNED_CDN_LITE_MODEL, delegate: 'GPU', tag: 'pinned-lite-gpu' },
    ];
  }
  return [
    { url: toAbsoluteUrl(LOCAL_FULL_MODEL), delegate: 'GPU', tag: 'local-full-gpu' },
    { url: toAbsoluteUrl(LOCAL_LITE_MODEL), delegate: 'GPU', tag: 'local-lite-gpu' },
    { url: toAbsoluteUrl(LOCAL_LITE_MODEL), delegate: 'CPU', tag: 'local-lite-cpu' },
    { url: PINNED_CDN_FULL_MODEL, delegate: 'GPU', tag: 'pinned-full-gpu' },
    { url: PINNED_CDN_LITE_MODEL, delegate: 'CPU', tag: 'pinned-lite-cpu' },
  ];
}

function buildResultWrapper(landmarks: NormalizedLandmark[] | null): PoseLandmarkerResult {
  return {
    landmarks: landmarks && landmarks.length > 0 ? [landmarks] : [],
    worldLandmarks: [],
    close: () => {},
  };
}

export function getActivePoseRuntimeLabel(): string {
  return activeRuntimeLabel;
}

export function isPoseWorkerActive(): boolean {
  return sharedRunner?.kind === 'worker';
}

export function getLastBatExtension(): BatExtensionSignal | null {
  return lastBatExtension;
}

export function getPoseRuntimeStatus() {
  return {
    initStatus: landmarkerInitStatus,
    runtimeLabel: activeRuntimeLabel,
    delegate: activeDelegate,
    lastInitError,
    lastInferenceError,
  };
}

export function nextMonotonicPoseTimestamp(candidateMs?: number): number {
  const perfNow = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const base =
    typeof candidateMs === 'number' && Number.isFinite(candidateMs) && candidateMs > 0
      ? Math.max(perfNow, candidateMs)
      : perfNow;
  const safeTs = base > globalLastTimestampMs ? base : globalLastTimestampMs + 1;
  globalLastTimestampMs = safeTs;
  return safeTs;
}

function canUsePoseWorker(): boolean {
  return (
    typeof Worker !== 'undefined' &&
    typeof createImageBitmap === 'function'
  );
}

function createWorkerRunner(cpuOnly: boolean): Promise<PoseRunner> {
  return new Promise<PoseRunner>((resolve, reject) => {
    let worker: Worker;
    try {
      worker = new Worker(new URL('./poseWorker.ts', import.meta.url), {
        type: 'module',
      });
    } catch (err) {
      reject(err);
      return;
    }

    let settled = false;
    let disposed = false;
    let frameSeq = 0;

    type PendingFrame = {
      resolve: (val: { result: PoseLandmarkerResult; inferenceMs: number }) => void;
      reject: (err: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    };
    const pending = new Map<number, PendingFrame>();

    const rejectAllPending = (reason: string) => {
      for (const [id, entry] of pending.entries()) {
        clearTimeout(entry.timer);
        entry.reject(new Error(reason));
        pending.delete(id);
      }
    };

    const initTimer = setTimeout(() => {
      if (!settled) {
        settled = true;
        disposed = true;
        try {
          worker.terminate();
        } catch {
          // Ignore terminate errors
        }
        reject(new Error('Pose worker initialization timed out.'));
      }
    }, WORKER_INIT_TIMEOUT_MS);

    worker.onerror = (ev) => {
      const msg = ev.message || 'Pose worker script error.';
      if (!settled) {
        settled = true;
        clearTimeout(initTimer);
        disposed = true;
        try {
          worker.terminate();
        } catch {
          // Ignore
        }
        reject(new Error(msg));
        return;
      }
      rejectAllPending(msg);
    };

    worker.onmessageerror = () => {
      if (!settled) {
        settled = true;
        clearTimeout(initTimer);
        disposed = true;
        try {
          worker.terminate();
        } catch {
          // Ignore
        }
        reject(new Error('Pose worker message serialization error.'));
        return;
      }
      rejectAllPending('Pose worker message serialization error.');
    };

    worker.onmessage = (ev: MessageEvent<PoseWorkerResponse>) => {
      const data = ev.data;
      if (!data) return;

      if (data.type === 'ready') {
        if (settled) return;
        settled = true;
        clearTimeout(initTimer);
        activeRuntimeLabel = data.runtimeLabel;
        activeDelegate = data.delegate;
        landmarkerInitStatus = 'ready';
        lastInitError = null;

        const runner: PoseRunner = {
          kind: 'worker',
          detectBitmap: (bitmap: ImageBitmap, timestampMs: number) =>
            new Promise((resFrame, rejFrame) => {
              if (disposed) {
                try {
                  bitmap.close();
                } catch {
                  // Ignore
                }
                rejFrame(new Error('Pose worker disposed.'));
                return;
              }
              const seq = ++frameSeq;
              const timer = setTimeout(() => {
                const entry = pending.get(seq);
                if (entry) {
                  pending.delete(seq);
                  entry.reject(new Error('Pose worker frame timed out.'));
                }
              }, WORKER_FRAME_TIMEOUT_MS);

              pending.set(seq, { resolve: resFrame, reject: rejFrame, timer });

              try {
                const req: PoseWorkerRequest = {
                  type: 'frame',
                  seq,
                  bitmap,
                  timestampMs,
                };
                worker.postMessage(req, [bitmap]);
              } catch (err) {
                clearTimeout(timer);
                pending.delete(seq);
                try {
                  bitmap.close();
                } catch {
                  // Ignore
                }
                rejFrame(err instanceof Error ? err : new Error(String(err)));
              }
            }),
          close: () => {
            disposed = true;
            rejectAllPending('Pose worker closed.');
            try {
              worker.postMessage({ type: 'dispose' } satisfies PoseWorkerRequest);
            } catch {
              // Ignore
            }
            try {
              worker.terminate();
            } catch {
              // Ignore
            }
          },
        };
        resolve(runner);
        return;
      }

      if (data.type === 'initError') {
        if (settled) return;
        settled = true;
        clearTimeout(initTimer);
        disposed = true;
        try {
          worker.terminate();
        } catch {
          // Ignore
        }
        reject(new Error(data.error));
        return;
      }

      if (data.type === 'result') {
        const entry = pending.get(data.seq);
        if (!entry) return;
        pending.delete(data.seq);
        clearTimeout(entry.timer);
        if (data.batExtension !== undefined) {
          lastBatExtension = data.batExtension;
        }
        entry.resolve({
          result: buildResultWrapper(data.landmarks),
          inferenceMs: data.inferenceMs,
        });
        return;
      }

      if (data.type === 'frameError') {
        const entry = pending.get(data.seq);
        if (!entry) return;
        pending.delete(data.seq);
        clearTimeout(entry.timer);
        entry.reject(new Error(data.error));
      }
    };

    const initMsg: PoseWorkerRequest = {
      type: 'init',
      wasmRoots: [toAbsoluteUrl(LOCAL_WASM_ROOT), PINNED_CDN_WASM_ROOT],
      attempts: getModelAttempts(cpuOnly),
    };
    worker.postMessage(initMsg);
  });
}

async function createMainThreadRunner(cpuOnly: boolean): Promise<PoseRunner> {
  const wasmRoots = [LOCAL_WASM_ROOT, PINNED_CDN_WASM_ROOT];
  const attempts = getModelAttempts(cpuOnly);

  let lastErr: unknown = null;
  for (let i = 0; i < wasmRoots.length; i += 1) {
    const wasmRoot = wasmRoots[i];
    const usingLocalWasm = i === 0;
    let vision;
    try {
      vision = await FilesetResolver.forVisionTasks(wasmRoot);
    } catch (err) {
      lastErr = err;
      continue;
    }

    for (const cfg of attempts) {
      try {
        const landmarker = await PoseLandmarker.createFromOptions(vision, {
          baseOptions: { modelAssetPath: cfg.url, delegate: cfg.delegate },
          runningMode: 'VIDEO',
          numPoses: 1,
          // Tuned thresholds detect players quickly on Android front cameras and hold lock through swing blur
          minPoseDetectionConfidence: 0.24,
          minPosePresenceConfidence: 0.24,
          minTrackingConfidence: 0.22,
        });
        activeRuntimeLabel = `${usingLocalWasm ? 'local-wasm' : 'pinned-wasm'}·${cfg.tag}`;
        activeDelegate = cfg.delegate;
        landmarkerInitStatus = 'ready';
        lastInitError = null;
        return {
          kind: 'main',
          detectVideo: (video: HTMLVideoElement, timestampMs: number) => {
            const t0 = performance.now();
            const result = landmarker.detectForVideo(video, timestampMs);
            const inferenceMs = Math.max(0.1, performance.now() - t0);
            return { result, inferenceMs };
          },
          close: () => {
            try {
              landmarker.close();
            } catch {
              // Ignore cleanup errors
            }
          },
        };
      } catch (err) {
        lastErr = err;
        console.warn(`[poseRuntime] Init attempt failed (${cfg.tag}):`, err);
      }
    }
  }

  const finalErr =
    lastErr instanceof Error ? lastErr : new Error('Unable to initialize pose landmarker.');
  lastInitError = finalErr.message;
  landmarkerInitStatus = 'error';
  throw finalErr;
}

export async function initPoseLandmarker(): Promise<PoseRunner> {
  if (sharedRunner) return sharedRunner;
  if (initPromise) return initPromise;

  landmarkerInitStatus = 'loading';
  lastInitError = null;

  initPromise = (async () => {
    if (canUsePoseWorker()) {
      try {
        sharedRunner = await createWorkerRunner(false);
        return sharedRunner;
      } catch (workerErr) {
        console.warn(
          '[poseRuntime] Dedicated worker unavailable, falling back to main-thread tracker:',
          workerErr
        );
      }
    }

    sharedRunner = await createMainThreadRunner(false);
    return sharedRunner;
  })().catch((err) => {
    initPromise = null;
    if (landmarkerInitStatus !== 'error') {
      landmarkerInitStatus = 'error';
      lastInitError = err instanceof Error ? err.message : String(err);
    }
    throw err;
  });

  return initPromise;
}

/**
 * Forces a clean switch to the CPU delegate if an Android WebView GPU delegate
 * initializes successfully but repeatedly fails during live inference calls.
 */
export async function reinitPoseLandmarkerCpu(): Promise<PoseRunner> {
  if (sharedRunner && activeDelegate === 'CPU') return sharedRunner;
  const preferWorker = sharedRunner ? sharedRunner.kind === 'worker' : canUsePoseWorker();
  if (sharedRunner) {
    sharedRunner.close();
    sharedRunner = null;
  }
  initPromise = null;
  landmarkerInitStatus = 'loading';
  lastInitError = null;

  if (preferWorker && canUsePoseWorker()) {
    try {
      sharedRunner = await createWorkerRunner(true);
      return sharedRunner;
    } catch (workerErr) {
      console.warn('[poseRuntime] Worker CPU fallback failed, trying main-thread CPU:', workerErr);
    }
  }

  sharedRunner = await createMainThreadRunner(true);
  return sharedRunner;
}

export interface VideoPoseLoopStats {
  timestampMs: number;
  inferenceMs: number;
  frameAgeMs: number;
  droppedFrames: number;
  lastError: string | null;
  loopSessionId: number;
}

export interface PoseLoopHandle {
  stop: () => void;
  sessionId: number;
}

type VfcMeta = {
  mediaTime?: number;
  presentedFrames?: number;
};

type VfcVideo = HTMLVideoElement & {
  requestVideoFrameCallback?: (cb: (now: number, meta: VfcMeta) => void) => number;
  cancelVideoFrameCallback?: (id: number) => void;
};

let resizeBitmapSupported: boolean | null = null;
let fallbackScaleCanvas: OffscreenCanvas | null = null;
let fallbackScaleCtx: OffscreenCanvasRenderingContext2D | null = null;

async function createScaledFrameBitmap(video: HTMLVideoElement): Promise<ImageBitmap> {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (vw > WORKER_MAX_BITMAP_WIDTH && vh > 0) {
    const targetW = WORKER_MAX_BITMAP_WIDTH;
    const targetH = Math.max(1, Math.round((vh * targetW) / vw));
    if (resizeBitmapSupported !== false) {
      try {
        const bmp = await createImageBitmap(video, {
          resizeWidth: targetW,
          resizeHeight: targetH,
          resizeQuality: 'low',
        });
        resizeBitmapSupported = true;
        return bmp;
      } catch {
        resizeBitmapSupported = false;
      }
    }
    if (typeof OffscreenCanvas !== 'undefined') {
      try {
        if (!fallbackScaleCanvas || fallbackScaleCanvas.width !== targetW || fallbackScaleCanvas.height !== targetH) {
          fallbackScaleCanvas = new OffscreenCanvas(targetW, targetH);
          fallbackScaleCtx = fallbackScaleCanvas.getContext('2d');
        }
        if (fallbackScaleCtx) {
          fallbackScaleCtx.drawImage(video, 0, 0, targetW, targetH);
          return await createImageBitmap(fallbackScaleCanvas);
        }
      } catch {
        // Fall through to full-size bitmap
      }
    }
    return await createImageBitmap(video);
  }
  return await createImageBitmap(video);
}

/**
 * Controlled single-frame camera inference loop decoupled from React renders.
 * Guarantees:
 * - Off-main-thread Web Worker inference via transferable ImageBitmap when available
 * - Strictly monotonic timestamps across video elements & Android WebView resets
 * - Never kills the loop on a single failed frame
 * - Cancels prior sessions automatically when a new loop starts
 * - Deduplicates repeated video frames safely without stalling when Android reports currentTime === 0
 */
export function startPoseVideoLoop(
  video: HTMLVideoElement,
  runner: PoseRunner,
  onFrameResult: (result: PoseLandmarkerResult, stats: VideoPoseLoopStats) => void,
  minIntervalMs = 28,
  onError?: (errMessage: string) => void
): PoseLoopHandle {
  const mySessionId = ++globalLoopSeq;
  activeLoopSeq = mySessionId;

  let active = true;
  let lastVideoTime = -1;
  let lastPresentedFrames = -1;
  let lastProcessedWallMs = 0;
  let lastSeenFrameTs = 0;
  let droppedFrames = 0;
  let vfcId: number | null = null;
  let rafId: number | null = null;
  let watchTimer: ReturnType<typeof setTimeout> | null = null;
  let consecutiveErrors = 0;
  let inFlight = false;

  const isStillCurrent = () => active && activeLoopSeq === mySessionId;

  const handleFrameError = (ts: number, err: unknown) => {
    const msg = err instanceof Error ? err.message : String(err);
    lastInferenceError = msg;
    consecutiveErrors += 1;
    if (consecutiveErrors <= 3 || consecutiveErrors % 30 === 0) {
      console.warn(
        `[poseRuntime] inference error (${runner.kind}, session #${mySessionId}, count=${consecutiveErrors}):`,
        msg
      );
    }
    if (/timestamp|monotonic/i.test(msg)) {
      globalLastTimestampMs = Math.max(globalLastTimestampMs, ts) + 34;
    }
    onError?.(msg);
  };

  const processFrame = (meta?: VfcMeta) => {
    if (!isStillCurrent() || inFlight) return;
    if (
      !video ||
      video.ended ||
      video.readyState < 2 ||
      video.videoWidth <= 0 ||
      video.videoHeight <= 0
    ) {
      return;
    }

    const wallNow = performance.now();

    // Deduplicate identical video frames when WebView exposes changing presentedFrames or currentTime.
    // On some Android WebViews, currentTime stays 0 for live camera streams; use presentedFrames or wall clock.
    const currentMediaTime = Number.isFinite(video.currentTime) ? video.currentTime : -1;
    const presentedFrames = typeof meta?.presentedFrames === 'number' ? meta.presentedFrames : -1;

    if (presentedFrames >= 0) {
      if (presentedFrames === lastPresentedFrames) return;
      lastPresentedFrames = presentedFrames;
    } else if (currentMediaTime > 0) {
      if (currentMediaTime === lastVideoTime) return;
      lastVideoTime = currentMediaTime;
    }

    if (lastProcessedWallMs > 0 && wallNow - lastProcessedWallMs < minIntervalMs) {
      droppedFrames += 1;
      return;
    }

    const ts = nextMonotonicPoseTimestamp(wallNow);
    const frameAgeMs = lastSeenFrameTs > 0 ? Math.max(0, ts - lastSeenFrameTs) : 0;
    lastSeenFrameTs = ts;
    lastProcessedWallMs = wallNow;

    inFlight = true;

    if (runner.kind === 'worker' && runner.detectBitmap) {
      const detectBitmap = runner.detectBitmap;
      void (async () => {
        try {
          const bitmap = await createScaledFrameBitmap(video);
          if (!isStillCurrent()) {
            try {
              bitmap.close();
            } catch {
              // Ignore
            }
            return;
          }
          const { result, inferenceMs } = await detectBitmap(bitmap, ts);
          if (!isStillCurrent()) return;
          consecutiveErrors = 0;
          lastInferenceError = null;
          onFrameResult(result, {
            timestampMs: ts,
            inferenceMs,
            frameAgeMs,
            droppedFrames,
            lastError: null,
            loopSessionId: mySessionId,
          });
        } catch (err) {
          if (isStillCurrent()) {
            handleFrameError(ts, err);
          }
        } finally {
          inFlight = false;
        }
      })();
      return;
    }

    if (runner.detectVideo) {
      try {
        const { result, inferenceMs } = runner.detectVideo(video, ts);
        consecutiveErrors = 0;
        lastInferenceError = null;
        onFrameResult(result, {
          timestampMs: ts,
          inferenceMs,
          frameAgeMs,
          droppedFrames,
          lastError: null,
          loopSessionId: mySessionId,
        });
      } catch (err) {
        handleFrameError(ts, err);
      } finally {
        inFlight = false;
      }
      return;
    }

    inFlight = false;
  };

  const clearScheduled = () => {
    const vfcVideo = video as VfcVideo;
    if (vfcId !== null && typeof vfcVideo.cancelVideoFrameCallback === 'function') {
      try {
        vfcVideo.cancelVideoFrameCallback(vfcId);
      } catch {
        // Ignore if element was detached
      }
      vfcId = null;
    }
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (watchTimer !== null) {
      clearTimeout(watchTimer);
      watchTimer = null;
    }
  };

  const vfcVideo = video as VfcVideo;
  const supportsVfc = typeof vfcVideo.requestVideoFrameCallback === 'function';

  const scheduleNextRaf = () => {
    if (!isStillCurrent() || rafId !== null) return;
    rafId = requestAnimationFrame(() => {
      rafId = null;
      if (!isStillCurrent()) return;
      try {
        processFrame();
      } finally {
        if (isStillCurrent()) {
          scheduleNextRaf();
        }
      }
    });
  };

  if (supportsVfc) {
    let lastVfcWallMs = performance.now();
    const onVfc = (_now: number, meta: VfcMeta) => {
      vfcId = null;
      if (!isStillCurrent()) return;
      lastVfcWallMs = performance.now();
      try {
        processFrame(meta);
      } finally {
        if (isStillCurrent() && vfcVideo.requestVideoFrameCallback) {
          vfcId = vfcVideo.requestVideoFrameCallback(onVfc);
        }
      }
    };
    vfcId = vfcVideo.requestVideoFrameCallback!(onVfc);
    // Kick an immediate frame if video already has decoded pixels so player detection doesn't stall waiting for the first vFC.
    if (video.readyState >= 2 && video.videoWidth > 0) {
      processFrame();
    }

    // Watchdog: Android WebView sometimes pauses requestVideoFrameCallback when switching layouts/PiP.
    // If no vFC fires for 200ms while active, run a gentle rAF kick until frames resume.
    const armWatchdog = () => {
      if (!isStillCurrent()) return;
      watchTimer = setTimeout(() => {
        watchTimer = null;
        if (!isStillCurrent()) return;
        if (typeof document !== 'undefined' && document.hidden) {
          lastVfcWallMs = performance.now();
        } else if (performance.now() - lastVfcWallMs > 200) {
          processFrame();
          if (vfcId === null && vfcVideo.requestVideoFrameCallback) {
            vfcId = vfcVideo.requestVideoFrameCallback(onVfc);
          }
        }
        armWatchdog();
      }, 150);
    };
    armWatchdog();
  } else {
    scheduleNextRaf();
  }

  return {
    sessionId: mySessionId,
    stop: () => {
      active = false;
      clearScheduled();
    },
  };
}
