import type { NormalizedLandmark } from '@mediapipe/tasks-vision';
import { LM, type LandmarkQualitySnapshot, type LivePresenceStatus } from './types';

/**
 * Single canonical horizontal projection from raw webcam coordinates to mirrored display space.
 * Applied once here so downstream framing and handedness math never double-flip.
 */
export function toDisplayX(rawX: number, mirrored = true): number {
  return mirrored ? 1 - rawX : rawX;
}

export const CALIBRATION_THRESHOLDS = {
  shoulderVisStrong: 0.28,
  shoulderVisWeak: 0.14,
  hipVisStrong: 0.18,
  hipVisWeak: 0.10,
  elbowVisStrong: 0.18,
  elbowVisWeak: 0.12,
  wristVisStrong: 0.22,
  wristVisWeak: 0.12,
} as const;

export const LIVE_THRESHOLDS = {
  shoulderVisStrong: 0.26,
  shoulderVisWeak: 0.14,
  hipVisStrong: 0.18,
  hipVisWeak: 0.10,
  elbowVisStrong: 0.18,
  elbowVisWeak: 0.12,
  wristVisStrong: 0.22,
  wristVisMinimal: 0.12,
  staleFrameMs: 1100,
} as const;

export const TRACKING_USER_HINTS: Record<'GOOD' | 'LOW' | 'LOST', string> = {
  GOOD: 'Ready — keep your stance',
  LOW: 'Side-on OK — keep lead hand visible',
  LOST: 'Step back into camera view',
};

function weightedAverage(aVal: number, aW: number, bVal: number, bW: number): number {
  const total = aW + bW;
  if (total <= 0.0001) return (aVal + bVal) * 0.5;
  return (aVal * aW + bVal * bW) / total;
}

export function inspectLiveLandmarks(
  landmarks: NormalizedLandmark[] | null,
  frameAgeMs = 0,
  mirrored = true
): LandmarkQualitySnapshot {
  const stale = frameAgeMs > LIVE_THRESHOLDS.staleFrameMs;
  if (!landmarks || landmarks.length < 25 || stale) {
    return {
      health: 'LOST',
      internalScore: 0,
      frameAgeMs,
      stale,
      bothWristsOk: false,
      dominantWristOk: false,
      elbowsOk: false,
      shouldersOk: false,
      hipsOk: false,
      inPosition: false,
      sideOnDetected: false,
      userHint: TRACKING_USER_HINTS.LOST,
      inPosCommand: 'Step into camera view — Stand centered in front of the camera',
    };
  }

  const ls = landmarks[LM.L_SHOULDER];
  const rs = landmarks[LM.R_SHOULDER];
  const le = landmarks[LM.L_ELBOW];
  const re = landmarks[LM.R_ELBOW];
  const lw = landmarks[LM.L_WRIST];
  const rw = landmarks[LM.R_WRIST];
  const lh = landmarks[LM.L_HIP];
  const rh = landmarks[LM.R_HIP];

  const lsVis = ls.visibility ?? 0;
  const rsVis = rs.visibility ?? 0;
  const leVis = le.visibility ?? 0;
  const reVis = re.visibility ?? 0;
  const lwVis = lw.visibility ?? 0;
  const rwVis = rw.visibility ?? 0;
  const lhVis = lh.visibility ?? 0;
  const rhVis = rh.visibility ?? 0;

  const bestShoulder = Math.max(lsVis, rsVis);
  const minShoulder = Math.min(lsVis, rsVis);
  const bestHip = Math.max(lhVis, rhVis);
  const minHip = Math.min(lhVis, rhVis);
  const bestElbow = Math.max(leVis, reVis);
  const minElbow = Math.min(leVis, reVis);
  const bestWrist = Math.max(lwVis, rwVis);
  const minWrist = Math.min(lwVis, rwVis);

  // Side-on cricket stance allows the far shoulder/elbow/wrist to be partially occluded by the torso
  const hipsOk =
    bestHip >= LIVE_THRESHOLDS.hipVisStrong ||
    (bestHip >= LIVE_THRESHOLDS.hipVisWeak && minHip >= LIVE_THRESHOLDS.hipVisWeak);
  const shouldersOk =
    (bestShoulder >= LIVE_THRESHOLDS.shoulderVisStrong && (minShoulder >= LIVE_THRESHOLDS.shoulderVisWeak || hipsOk)) ||
    (lsVis >= 0.22 && rsVis >= 0.22);
  const elbowsOk =
    bestElbow >= LIVE_THRESHOLDS.elbowVisStrong ||
    (leVis >= LIVE_THRESHOLDS.elbowVisWeak && reVis >= LIVE_THRESHOLDS.elbowVisWeak);
  const bothWristsOk =
    lwVis >= LIVE_THRESHOLDS.wristVisMinimal && rwVis >= LIVE_THRESHOLDS.wristVisMinimal;
  const dominantWristOk = bestWrist >= LIVE_THRESHOLDS.wristVisStrong;

  // Weighted landmark quality emphasizes best visible side for side-on batters
  const shoulderScore = bestShoulder * 0.68 + minShoulder * 0.32;
  const hipScore = bestHip * 0.68 + minHip * 0.32;
  const elbowScore = bestElbow * 0.65 + minElbow * 0.35;
  const wristScore = bestWrist * 0.72 + minWrist * 0.28;

  const internalScore = Math.round(
    Math.max(
      0,
      Math.min(
        100,
        (shoulderScore * 0.32 + wristScore * 0.34 + elbowScore * 0.16 + hipScore * 0.18) * 100
      )
    )
  );

  // Weighted center calculation so an occluded back shoulder does not pull framing coordinates off-screen
  const lsX = toDisplayX(ls.x, mirrored);
  const rsX = toDisplayX(rs.x, mirrored);
  const midX = weightedAverage(lsX, lsVis, rsX, rsVis);
  const midY = weightedAverage(ls.y, lsVis, rs.y, rsVis);
  const hipMidY = weightedAverage(lh.y, lhVis, rh.y, rhVis);
  const torsoHeight = hipsOk ? Math.max(0.10, Math.abs(hipMidY - midY)) : 0.26;
  const shoulderSpan = Math.abs(lsX - rsX);

  // Side-on heuristic: narrow horizontal shoulder span relative to torso OR strong left/right shoulder occlusion asymmetry
  const sideOnDetected =
    shouldersOk &&
    (shoulderSpan / Math.max(0.14, torsoHeight) < 0.62 || Math.abs(lsVis - rsVis) > 0.22);

  // Genuine frame exit vs temporary landmark occlusion
  const bodyOutsideFrame =
    midX <= 0.08 || midX >= 0.92 || midY <= 0.04 || midY >= 0.82 || torsoHeight > 0.72;

  let health: 'GOOD' | 'LOW' | 'LOST' = 'GOOD';
  if (!shouldersOk || (!dominantWristOk && !bothWristsOk && !elbowsOk) || internalScore < 22) {
    health = 'LOST';
  } else if (
    bodyOutsideFrame ||
    (!dominantWristOk && !bothWristsOk) ||
    internalScore < 44 ||
    (!hipsOk && !elbowsOk)
  ) {
    health = 'LOW';
  }

  let inPosition = true;
  let inPosCommand = 'In position';
  if (!shouldersOk) {
    inPosition = false;
    inPosCommand = 'Shoulders not visible — Step back into camera frame';
  } else if (midX <= 0.08) {
    inPosition = false;
    inPosCommand = 'Too far left — Step right to stand in the center';
  } else if (midX >= 0.92) {
    inPosition = false;
    inPosCommand = 'Too far right — Step left to stand in the center';
  } else if (midY <= 0.04 || torsoHeight > 0.72) {
    inPosition = false;
    inPosCommand = 'Too close to camera — Step back so upper body fits';
  } else if (midY >= 0.82) {
    inPosition = false;
    inPosCommand = 'Stand upright — Raise camera slightly or step back';
  }
  // Note: temporary wrist occlusion keeps inPosition = true (health = LOW) so gameplay does not falsely pause mid-stance!

  const userHint = TRACKING_USER_HINTS[health];
  return {
    health,
    internalScore,
    frameAgeMs,
    stale,
    bothWristsOk,
    dominantWristOk,
    elbowsOk,
    shouldersOk,
    hipsOk,
    inPosition,
    sideOnDetected,
    userHint,
    inPosCommand,
  };
}

/**
 * Debounces tracking health state transitions (GOOD / LOW / LOST) across consecutive frames
 * so the HUD indicator never flickers erratically on borderline joint visibility.
 */
export class DebouncedQualityMonitor {
  private stableHealth: 'GOOD' | 'LOW' | 'LOST' = 'LOST';
  private pendingHealth: 'GOOD' | 'LOW' | 'LOST' | null = null;
  private pendingSinceMs = 0;
  private initialized = false;

  public reset() {
    this.stableHealth = 'LOST';
    this.pendingHealth = null;
    this.pendingSinceMs = 0;
    this.initialized = false;
  }

  public update(
    landmarks: NormalizedLandmark[] | null,
    nowMs: number,
    frameAgeMs = 0,
    mirrored = true
  ): LandmarkQualitySnapshot {
    const raw = inspectLiveLandmarks(landmarks, frameAgeMs, mirrored);

    if (raw.stale) {
      this.stableHealth = 'LOST';
      this.pendingHealth = null;
      this.initialized = true;
      return raw;
    }

    if (!this.initialized) {
      this.initialized = true;
      this.stableHealth = raw.health;
      this.pendingHealth = null;
      return raw;
    }

    if (raw.health === this.stableHealth) {
      this.pendingHealth = null;
      return {
        ...raw,
        health: this.stableHealth,
        userHint: TRACKING_USER_HINTS[this.stableHealth],
      };
    }

    if (this.pendingHealth !== raw.health) {
      this.pendingHealth = raw.health;
      this.pendingSinceMs = nowMs;
    }

    // Hold longer before downgrading to LOST during fast swings; recover promptly when player re-enters
    const holdRequiredMs = raw.health === 'LOST' ? 620 : raw.health === 'LOW' ? 320 : 80;
    if (nowMs - this.pendingSinceMs >= holdRequiredMs) {
      this.stableHealth = raw.health;
      this.pendingHealth = null;
    }

    return {
      ...raw,
      health: this.stableHealth,
      userHint: TRACKING_USER_HINTS[this.stableHealth],
    };
  }
}

export function evaluateLivePresence(
  landmarks: NormalizedLandmark[] | null,
  frameAgeMs = 0
): LivePresenceStatus {
  const q = inspectLiveLandmarks(landmarks, frameAgeMs, true);
  return {
    inPosition: q.inPosition,
    command: q.inPosCommand,
    confidence: q.internalScore,
    trackingState: q.health === 'GOOD' ? 'good' : q.health === 'LOW' ? 'low' : 'lost',
    health: q.health,
    hint: q.userHint,
    stale: q.stale,
  };
}
