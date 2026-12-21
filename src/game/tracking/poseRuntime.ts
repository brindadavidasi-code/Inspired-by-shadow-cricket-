import { FilesetResolver, PoseLandmarker, type PoseLandmarkerResult } from '@mediapipe/tasks-vision';

/**
 * Version-pinned MediaPipe Tasks Vision runtime & model loader.
 * Loads local bundled assets in public/mediapipe/ first so Android WebView / APK builds
 * never depend on runtime @latest CDN lookups, with version-pinned CDN fallbacks.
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

let sharedLandmarker: PoseLandmarker | null = null;
let initPromise: Promise<PoseLandmarker> | null = null;
let activeRuntimeLabel = 'uninitialized';
let activeDelegate: 'GPU' | 'CPU' | 'UNKNOWN' = 'UNKNOWN';
let landmarkerInitStatus: 'uninitialized' | 'loading' | 'ready' | 'error' = 'uninitialized';
let lastInitError: string | null = null;
let lastInferenceError: string | null = null;

// Global monotonic clock shared across ALL PoseLandmarker.detectForVideo calls
// so switching from Calibration <video> to gameplay PiP <video> never sends a backward timestamp.
let globalLastTimestampMs = 0;
let globalLoopSeq = 0;
let activeLoopSeq = 0;

export function getActivePoseRuntimeLabel(): string {
  return activeRuntimeLabel;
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

export async function initPoseLandmarker(): Promise<PoseLandmarker> {
  if (sharedLandmarker) return sharedLandmarker;
  if (initPromise) return initPromise;

  landmarkerInitStatus = 'loading';
  lastInitError = null;

  initPromise = (async () => {
    let vision;
    let usingLocalWasm = false;
    try {
      vision = await FilesetResolver.forVisionTasks(LOCAL_WASM_ROOT);
      usingLocalWasm = true;
    } catch (localWasmErr) {
      console.warn('[poseRuntime] Local WASM load failed, falling back to pinned CDN:', localWasmErr);
      vision = await FilesetResolver.forVisionTasks(PINNED_CDN_WASM_ROOT);
    }

    const isMobileDevice =
      typeof navigator !== 'undefined' &&
      (/Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || navigator.maxTouchPoints > 1);

    const attempts: { url: string; delegate: 'GPU' | 'CPU'; tag: string }[] = isMobileDevice
      ? [
          { url: LOCAL_LITE_MODEL, delegate: 'GPU', tag: 'local-lite-gpu' },
          { url: LOCAL_LITE_MODEL, delegate: 'CPU', tag: 'local-lite-cpu' },
          { url: LOCAL_FULL_MODEL, delegate: 'CPU', tag: 'local-full-cpu' },
          { url: PINNED_CDN_LITE_MODEL, delegate: 'CPU', tag: 'pinned-lite-cpu' },
          { url: PINNED_CDN_LITE_MODEL, delegate: 'GPU', tag: 'pinned-lite-gpu' },
        ]
      : [
          { url: LOCAL_FULL_MODEL, delegate: 'GPU', tag: 'local-full-gpu' },
          { url: LOCAL_LITE_MODEL, delegate: 'GPU', tag: 'local-lite-gpu' },
          { url: LOCAL_LITE_MODEL, delegate: 'CPU', tag: 'local-lite-cpu' },
          { url: PINNED_CDN_FULL_MODEL, delegate: 'GPU', tag: 'pinned-full-gpu' },
          { url: PINNED_CDN_LITE_MODEL, delegate: 'CPU', tag: 'pinned-lite-cpu' },
        ];

    let lastErr: unknown = null;
    for (const cfg of attempts) {
      try {
        sharedLandmarker = await PoseLandmarker.createFromOptions(vision, {
          baseOptions: { modelAssetPath: cfg.url, delegate: cfg.delegate },
          runningMode: 'VIDEO',
          numPoses: 1,
          // Slightly lower tracking/presence thresholds hold lock through fast bat-swing motion blur
          minPoseDetectionConfidence: 0.35,
          minPosePresenceConfidence: 0.35,
          minTrackingConfidence: 0.3,
        });
        activeRuntimeLabel = `${usingLocalWasm ? 'local-wasm' : 'pinned-wasm'}·${cfg.tag}`;
        activeDelegate = cfg.delegate;
        landmarkerInitStatus = 'ready';
        lastInitError = null;
        return sharedLandmarker;
      } catch (err) {
        lastErr = err;
        console.warn(`[poseRuntime] Init attempt failed (${cfg.tag}):`, err);
      }
    }
    const finalErr = lastErr instanceof Error ? lastErr : new Error('Unable to initialize pose landmarker.');
    lastInitError = finalErr.message;
    landmarkerInitStatus = 'error';
    throw finalErr;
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
 * initializes successfully but repeatedly fails during live detectForVideo() calls.
 */
export async function reinitPoseLandmarkerCpu(): Promise<PoseLandmarker> {
  if (sharedLandmarker && activeDelegate === 'CPU') return sharedLandmarker;
  if (sharedLandmarker) {
    try {
      sharedLandmarker.close();
    } catch {
      // Ignore cleanup errors on broken GPU context
    }
    sharedLandmarker = null;
  }
  initPromise = null;
  landmarkerInitStatus = 'loading';
  lastInitError = null;

  let vision;
  let usingLocalWasm = false;
  try {
    vision = await FilesetResolver.forVisionTasks(LOCAL_WASM_ROOT);
    usingLocalWasm = true;
  } catch {
    vision = await FilesetResolver.forVisionTasks(PINNED_CDN_WASM_ROOT);
  }

  const cpuAttempts = [
    { url: LOCAL_LITE_MODEL, tag: 'local-lite-cpu' },
    { url: LOCAL_FULL_MODEL, tag: 'local-full-cpu' },
    { url: PINNED_CDN_LITE_MODEL, tag: 'pinned-lite-cpu' },
  ];

  let lastErr: unknown = null;
  for (const cfg of cpuAttempts) {
    try {
      sharedLandmarker = await PoseLandmarker.createFromOptions(vision, {
        baseOptions: { modelAssetPath: cfg.url, delegate: 'CPU' },
        runningMode: 'VIDEO',
        numPoses: 1,
        minPoseDetectionConfidence: 0.35,
        minPosePresenceConfidence: 0.35,
        minTrackingConfidence: 0.3,
      });
      activeRuntimeLabel = `${usingLocalWasm ? 'local-wasm' : 'pinned-wasm'}·${cfg.tag}`;
      activeDelegate = 'CPU';
      landmarkerInitStatus = 'ready';
      lastInitError = null;
      return sharedLandmarker;
    } catch (err) {
      lastErr = err;
    }
  }
  const finalErr = lastErr instanceof Error ? lastErr : new Error('CPU pose fallback failed.');
  lastInitError = finalErr.message;
  landmarkerInitStatus = 'error';
  throw finalErr;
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

/**
 * Controlled single-frame camera inference loop decoupled from React renders.
 * Guarantees:
 * - Strictly monotonic timestamps across video elements & Android WebView resets
 * - Never kills the loop on a single failed detectForVideo() frame
 * - Cancels prior sessions automatically when a new loop starts
 * - Deduplicates repeated video frames safely without stalling when Android reports currentTime === 0
 */
export function startPoseVideoLoop(
  video: HTMLVideoElement,
  landmarker: PoseLandmarker,
  onFrameResult: (result: PoseLandmarkerResult, stats: VideoPoseLoopStats) => void,
  minIntervalMs = 30,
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
    const t0 = performance.now();
    try {
      const result = landmarker.detectForVideo(video, ts);
      const inferenceMs = Math.max(0.1, performance.now() - t0);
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
      const msg = err instanceof Error ? err.message : String(err);
      lastInferenceError = msg;
      consecutiveErrors += 1;
      // Log clearly instead of silently swallowing errors (throttled after first few frames)
      if (consecutiveErrors <= 3 || consecutiveErrors % 30 === 0) {
        console.warn(`[poseRuntime] detectForVideo error (session #${mySessionId}, count=${consecutiveErrors}):`, msg);
      }
      // If timestamp mismatch somehow occurred externally, push global clock forward safely
      if (/timestamp|monotonic/i.test(msg)) {
        globalLastTimestampMs = Math.max(globalLastTimestampMs, ts) + 34;
      }
      onError?.(msg);
    } finally {
      inFlight = false;
    }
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

    // Watchdog: Android WebView sometimes pauses requestVideoFrameCallback when switching layouts/PiP.
    // If no vFC fires for 300ms while active, run a gentle rAF kick until frames resume.
    const armWatchdog = () => {
      if (!isStillCurrent()) return;
      watchTimer = setTimeout(() => {
        watchTimer = null;
        if (!isStillCurrent()) return;
        if (performance.now() - lastVfcWallMs > 300) {
          processFrame();
          if (vfcId === null && vfcVideo.requestVideoFrameCallback) {
            vfcId = vfcVideo.requestVideoFrameCallback(onVfc);
          }
        }
        armWatchdog();
      }, 220);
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
