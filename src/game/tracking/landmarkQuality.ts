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
  shoulderVis: 0.48,
  hipVis: 0.34,
  elbowVis: 0.38,
  wristVis: 0.40,
} as const;

export const LIVE_THRESHOLDS = {
  shoulderVis: 0.36,
  hipVis: 0.25,
  elbowVis: 0.26,
  wristVisStrong: 0.46,
  wristVisMinimal: 0.24,
  staleFrameMs: 480,
} as const;

export const TRACKING_USER_HINTS: Record<'GOOD' | 'LOW' | 'LOST', string> = {
  GOOD: 'Ready — keep your stance',
  LOW: 'দুই হাত camera-তে রাখুন',
  LOST: 'ক্যামেরার সামনে ফিরে আসুন',
};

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

  const shouldersOk = lsVis > LIVE_THRESHOLDS.shoulderVis && rsVis > LIVE_THRESHOLDS.shoulderVis;
  const hipsOk = lhVis > LIVE_THRESHOLDS.hipVis && rhVis > LIVE_THRESHOLDS.hipVis;
  const elbowsOk = leVis > LIVE_THRESHOLDS.elbowVis && reVis > LIVE_THRESHOLDS.elbowVis;
  const bothWristsOk = lwVis > LIVE_THRESHOLDS.wristVisMinimal && rwVis > LIVE_THRESHOLDS.wristVisMinimal;
  const dominantWristOk = Math.max(lwVis, rwVis) > LIVE_THRESHOLDS.wristVisStrong;

  const shoulderScore = (lsVis + rsVis) * 0.5;
  const elbowScore = (leVis + reVis) * 0.5;
  const wristBest = Math.max(lwVis, rwVis);
  const wristAvg = (lwVis + rwVis) * 0.5;
  const hipScore = (lhVis + rhVis) * 0.5;

  const internalScore = Math.round(
    Math.max(
      0,
      Math.min(
        100,
        (shoulderScore * 0.34 + wristAvg * 0.28 + wristBest * 0.14 + elbowScore * 0.12 + hipScore * 0.12) * 100
      )
    )
  );

  let health: 'GOOD' | 'LOW' | 'LOST' = 'GOOD';
  if (!shouldersOk || (!dominantWristOk && !bothWristsOk) || internalScore < 32) {
    health = 'LOST';
  } else if (!bothWristsOk || !elbowsOk || internalScore < 58) {
    health = 'LOW';
  }

  let inPosition = true;
  let inPosCommand = 'In position';
  if (!shouldersOk) {
    inPosition = false;
    inPosCommand = 'Shoulders not visible — Step back and face the camera';
  } else {
    const midX = toDisplayX((ls.x + rs.x) * 0.5, mirrored);
    const midY = (ls.y + rs.y) * 0.5;
    const torsoHeight = hipsOk ? Math.abs((lh.y + rh.y) * 0.5 - midY) : 0.25;

    if (midX <= 0.16) {
      inPosition = false;
      inPosCommand = 'Too far left — Step right to stand in the center';
    } else if (midX >= 0.84) {
      inPosition = false;
      inPosCommand = 'Too far right — Step left to stand in the center';
    } else if (midY <= 0.08 || torsoHeight > 0.58) {
      inPosition = false;
      inPosCommand = 'Too close to camera — Step back so upper body fits';
    } else if (midY >= 0.74) {
      inPosition = false;
      inPosCommand = 'Stand upright — Raise camera slightly or step back';
    } else if (!bothWristsOk && !dominantWristOk) {
      inPosition = false;
      inPosCommand = TRACKING_USER_HINTS.LOW;
    }
  }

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

    const holdRequiredMs = raw.health === 'LOST' ? 320 : raw.health === 'LOW' ? 240 : 180;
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
