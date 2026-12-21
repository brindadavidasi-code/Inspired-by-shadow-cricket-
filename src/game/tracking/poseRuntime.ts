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

export function getActivePoseRuntimeLabel(): string {
  return activeRuntimeLabel;
}

export async function initPoseLandmarker(): Promise<PoseLandmarker> {
  if (sharedLandmarker) return sharedLandmarker;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    let vision;
    let usingLocalWasm = false;
    try {
      vision = await FilesetResolver.forVisionTasks(LOCAL_WASM_ROOT);
      usingLocalWasm = true;
    } catch {
      vision = await FilesetResolver.forVisionTasks(PINNED_CDN_WASM_ROOT);
    }

    const isMobileDevice =
      typeof navigator !== 'undefined' &&
      (/Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || navigator.maxTouchPoints > 1);

    const attempts: { url: string; delegate: 'GPU' | 'CPU'; tag: string }[] = isMobileDevice
      ? [
          { url: LOCAL_LITE_MODEL, delegate: 'GPU', tag: 'local-lite-gpu' },
          { url: LOCAL_LITE_MODEL, delegate: 'CPU', tag: 'local-lite-cpu' },
          { url: LOCAL_FULL_MODEL, delegate: 'GPU', tag: 'local-full-gpu' },
          { url: PINNED_CDN_LITE_MODEL, delegate: 'GPU', tag: 'pinned-lite-gpu' },
          { url: PINNED_CDN_LITE_MODEL, delegate: 'CPU', tag: 'pinned-lite-cpu' },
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
          minPoseDetectionConfidence: 0.45,
          minPosePresenceConfidence: 0.45,
          minTrackingConfidence: 0.45,
        });
        activeRuntimeLabel = `${usingLocalWasm ? 'local-wasm' : 'pinned-wasm'}·${cfg.tag}`;
        return sharedLandmarker;
      } catch (err) {
        lastErr = err;
      }
    }
    throw lastErr ?? new Error('Unable to initialize pose landmarker.');
  })().catch((err) => {
    initPromise = null;
    throw err;
  });

  return initPromise;
}

export interface VideoPoseLoopStats {
  timestampMs: number;
  inferenceMs: number;
  frameAgeMs: number;
  droppedFrames: number;
}

export interface PoseLoopHandle {
  stop: () => void;
}

type VfcVideo = HTMLVideoElement & {
  requestVideoFrameCallback?: (cb: (now: number, meta: { mediaTime: number }) => void) => number;
  cancelVideoFrameCallback?: (id: number) => void;
};

/**
 * Controlled single-frame camera inference loop decoupled from React renders.
 * Prevents duplicate inference on the exact same video frame and measures real frame age + inference time.
 */
export function startPoseVideoLoop(
  video: HTMLVideoElement,
  landmarker: PoseLandmarker,
  onFrameResult: (result: PoseLandmarkerResult, stats: VideoPoseLoopStats) => void,
  minIntervalMs = 30
): PoseLoopHandle {
  let active = true;
  let lastVideoTime = -1;
  let prevProcessTs = 0;
  let lastSeenFrameTs = 0;
  let droppedFrames = 0;
  let vfcId: number | null = null;
  let rafId: number | null = null;

  const processFrame = (ts: number) => {
    if (!active) return;
    if (video.readyState < 2 || video.videoWidth <= 0 || video.videoHeight <= 0) return;

    const currentMediaTime = video.currentTime;
    if (currentMediaTime === lastVideoTime) return;

    if (prevProcessTs > 0 && ts - prevProcessTs < minIntervalMs) {
      droppedFrames += 1;
      lastVideoTime = currentMediaTime;
      return;
    }

    lastVideoTime = currentMediaTime;
    const frameAgeMs = lastSeenFrameTs > 0 ? Math.max(0, ts - lastSeenFrameTs) : 0;
    lastSeenFrameTs = ts;
    prevProcessTs = ts;

    const t0 = performance.now();
    const result = landmarker.detectForVideo(video, ts);
    const inferenceMs = Math.max(0.1, performance.now() - t0);

    onFrameResult(result, {
      timestampMs: ts,
      inferenceMs,
      frameAgeMs,
      droppedFrames,
    });
  };

  const vfcVideo = video as VfcVideo;
  if (typeof vfcVideo.requestVideoFrameCallback === 'function') {
    const onVfc = (now: number, meta: { mediaTime: number }) => {
      if (!active) return;
      const frameTs = meta.mediaTime > 0 ? meta.mediaTime * 1000 : now;
      processFrame(frameTs);
      if (active && vfcVideo.requestVideoFrameCallback) {
        vfcId = vfcVideo.requestVideoFrameCallback(onVfc);
      }
    };
    vfcId = vfcVideo.requestVideoFrameCallback(onVfc);
  } else {
    const onRaf = (ts: number) => {
      if (!active) return;
      processFrame(ts);
      if (active) {
        rafId = requestAnimationFrame(onRaf);
      }
    };
    rafId = requestAnimationFrame(onRaf);
  }

  return {
    stop: () => {
      active = false;
      if (vfcId !== null && vfcVideo.cancelVideoFrameCallback) {
        vfcVideo.cancelVideoFrameCallback(vfcId);
        vfcId = null;
      }
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
    },
  };
}
