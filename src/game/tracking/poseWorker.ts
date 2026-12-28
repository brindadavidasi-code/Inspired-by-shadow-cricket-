import {
  FilesetResolver,
  PoseLandmarker,
  type NormalizedLandmark,
} from '@mediapipe/tasks-vision';
import {
  BatExtensionDetector,
  type BatExtensionSignal,
} from './batExtensionDetector';

export interface WorkerModelAttempt {
  url: string;
  delegate: 'GPU' | 'CPU';
  tag: string;
}

export type PoseWorkerRequest =
  | {
      type: 'init';
      wasmRoots: string[];
      attempts: WorkerModelAttempt[];
    }
  | {
      type: 'frame';
      seq: number;
      bitmap: ImageBitmap;
      timestampMs: number;
    }
  | {
      type: 'dispose';
    };

export type PoseWorkerResponse =
  | {
      type: 'ready';
      runtimeLabel: string;
      delegate: 'GPU' | 'CPU';
    }
  | {
      type: 'initError';
      error: string;
    }
  | {
      type: 'result';
      seq: number;
      timestampMs: number;
      inferenceMs: number;
      landmarks: NormalizedLandmark[] | null;
      batExtension?: BatExtensionSignal | null;
    }
  | {
      type: 'frameError';
      seq: number;
      error: string;
    };

interface WorkerScopeLike {
  onmessage: ((ev: MessageEvent<PoseWorkerRequest>) => void) | null;
  postMessage: (msg: PoseWorkerResponse, transfer?: Transferable[]) => void;
}

const workerScope = globalThis as unknown as WorkerScopeLike;

let landmarker: PoseLandmarker | null = null;
let disposed = false;
const batDetector = new BatExtensionDetector();
let lastBatAnalyzeTs = 0;
let lastBatSignal: BatExtensionSignal | null = null;

async function handleInit(
  wasmRoots: string[],
  attempts: WorkerModelAttempt[]
): Promise<void> {
  if (landmarker) {
    try {
      landmarker.close();
    } catch {
      // Ignore close errors
    }
    landmarker = null;
  }

  let lastErr: unknown = null;
  for (let i = 0; i < wasmRoots.length; i += 1) {
    if (disposed) return;
    const wasmRoot = wasmRoots[i];
    const usedLocalWasm = i === 0;
    let vision: Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>>;
    try {
      vision = await FilesetResolver.forVisionTasks(wasmRoot, true);
    } catch (err) {
      lastErr = err;
      continue;
    }

    for (const cfg of attempts) {
      if (disposed) return;
      try {
        landmarker = await PoseLandmarker.createFromOptions(vision, {
          baseOptions: { modelAssetPath: cfg.url, delegate: cfg.delegate },
          runningMode: 'VIDEO',
          numPoses: 1,
          minPoseDetectionConfidence: 0.24,
          minPosePresenceConfidence: 0.24,
          minTrackingConfidence: 0.22,
        });
        workerScope.postMessage({
          type: 'ready',
          runtimeLabel: `${usedLocalWasm ? 'local-wasm' : 'pinned-wasm'}·worker·${cfg.tag}`,
          delegate: cfg.delegate,
        });
        return;
      } catch (err) {
        lastErr = err;
      }
    }
  }

  const msg =
    lastErr instanceof Error ? lastErr.message : 'Worker PoseLandmarker initialization failed.';
  workerScope.postMessage({ type: 'initError', error: msg });
}

workerScope.onmessage = (ev: MessageEvent<PoseWorkerRequest>) => {
  const msg = ev.data;
  if (!msg) return;

  if (msg.type === 'init') {
    disposed = false;
    void handleInit(msg.wasmRoots, msg.attempts);
    return;
  }

  if (msg.type === 'dispose') {
    disposed = true;
    batDetector.reset();
    lastBatAnalyzeTs = 0;
    lastBatSignal = null;
    if (landmarker) {
      try {
        landmarker.close();
      } catch {
        // Ignore cleanup errors
      }
      landmarker = null;
    }
    return;
  }

  if (msg.type === 'frame') {
    const { seq, bitmap, timestampMs } = msg;
    const t0 = performance.now();
    try {
      if (disposed || !landmarker) {
        workerScope.postMessage({
          type: 'frameError',
          seq,
          error: 'Worker pose landmarker is not initialized.',
        });
        return;
      }
      const res = landmarker.detectForVideo(bitmap, timestampMs);
      const inferenceMs = Math.max(0.1, performance.now() - t0);
      const primaryPose = res.landmarks && res.landmarks.length > 0 ? res.landmarks[0] : null;
      let batExtension: BatExtensionSignal | null = lastBatSignal;
      if (!primaryPose || primaryPose.length < 17) {
        batExtension = null;
        lastBatSignal = null;
      } else if (timestampMs - lastBatAnalyzeTs >= 60) {
        lastBatAnalyzeTs = timestampMs;
        try {
          batExtension = batDetector.analyze(bitmap, primaryPose, timestampMs);
          lastBatSignal = batExtension;
        } catch {
          batExtension = null;
        }
      }
      workerScope.postMessage({
        type: 'result',
        seq,
        timestampMs,
        inferenceMs,
        landmarks: primaryPose,
        batExtension,
      });
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      workerScope.postMessage({ type: 'frameError', seq, error });
    } finally {
      try {
        bitmap.close();
      } catch {
        // Ignore if already closed
      }
    }
  }
};
