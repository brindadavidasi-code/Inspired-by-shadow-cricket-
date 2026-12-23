import type { NormalizedLandmark } from '@mediapipe/tasks-vision';
import type { BowlingSide, Handedness } from './types';
import {
  CalibrationSession,
  evaluateFraming,
  shouldTriggerRecalibration,
} from './tracking/calibration';
import {
  CALIBRATION_THRESHOLDS,
  DebouncedQualityMonitor,
  LIVE_THRESHOLDS,
  TRACKING_USER_HINTS,
  evaluateLivePresence,
  inspectLiveLandmarks,
  toDisplayX,
} from './tracking/landmarkQuality';
import {
  MotionFeatureExtractor,
  OneEuroFilter,
  Point2DFilter,
} from './tracking/motionFeatures';
import {
  getActivePoseRuntimeLabel,
  getPoseRuntimeStatus,
  initPoseLandmarker,
  isPoseWorkerActive,
  nextMonotonicPoseTimestamp,
  reinitPoseLandmarkerCpu,
  startPoseVideoLoop,
  type PoseLoopHandle,
  type VideoPoseLoopStats,
} from './tracking/poseRuntime';
import { classifyCricketShot } from './tracking/shotClassifier';
import { SwingStateMachine } from './tracking/swingStateMachine';
import { TrackingDiagnosticsTracker } from './tracking/trackingDiagnostics';
import {
  LM,
  type BattingCommand,
  type CalibrationBaseline,
  type CalibrationStepId,
  type DeliveryContext,
  type DetectedBowlRelease,
  type DetectedSwing,
  type FramingCheck,
  type LandmarkQualitySnapshot,
  type LivePresenceStatus,
  type ShotClass,
  type SwingPhase,
  type TrackingDiagnosticsSnapshot,
  type TrackingHealthState,
  type WristSample,
} from './tracking/types';

export {
  CALIBRATION_THRESHOLDS,
  CalibrationSession,
  DebouncedQualityMonitor,
  LIVE_THRESHOLDS,
  LM,
  MotionFeatureExtractor,
  OneEuroFilter,
  Point2DFilter,
  SwingStateMachine,
  TRACKING_USER_HINTS,
  TrackingDiagnosticsTracker,
  classifyCricketShot,
  evaluateFraming,
  evaluateLivePresence,
  getActivePoseRuntimeLabel,
  getPoseRuntimeStatus,
  initPoseLandmarker,
  inspectLiveLandmarks,
  isPoseWorkerActive,
  nextMonotonicPoseTimestamp,
  reinitPoseLandmarkerCpu,
  shouldTriggerRecalibration,
  startPoseVideoLoop,
  toDisplayX,
};

export type {
  BattingCommand,
  CalibrationBaseline,
  CalibrationStepId,
  DeliveryContext,
  DetectedBowlRelease,
  DetectedSwing,
  FramingCheck,
  LandmarkQualitySnapshot,
  LivePresenceStatus,
  PoseLoopHandle,
  ShotClass,
  SwingPhase,
  TrackingDiagnosticsSnapshot,
  TrackingHealthState,
  VideoPoseLoopStats,
  WristSample,
};

const SKELETON_EDGES: [number, number][] = [
  [LM.L_SHOULDER, LM.R_SHOULDER],
  [LM.L_SHOULDER, LM.L_ELBOW],
  [LM.L_ELBOW, LM.L_WRIST],
  [LM.R_SHOULDER, LM.R_ELBOW],
  [LM.R_ELBOW, LM.R_WRIST],
  [LM.L_SHOULDER, LM.L_HIP],
  [LM.R_SHOULDER, LM.R_HIP],
  [LM.L_HIP, LM.R_HIP],
  [LM.L_HIP, LM.L_KNEE],
  [LM.R_HIP, LM.R_KNEE],
];

/**
 * Unified cricket batting swing detector backed by MotionFeatureExtractor,
 * DebouncedQualityMonitor, SwingStateMachine, and context-aware ShotClassifier.
 */
export class SwingMotionDetector {
  private extractor = new MotionFeatureExtractor();
  private stateMachine = new SwingStateMachine();
  private fallbackQuality = new DebouncedQualityMonitor();
  private fallbackDeliverySeq = 1;

  public reset() {
    this.extractor.reset();
    this.stateMachine.reset();
    this.fallbackQuality.reset();
    this.fallbackDeliverySeq = 1;
  }

  /** Clears buffered wrist trajectory at delivery release so pre-flight stance fidgets cannot fire a phantom swing. */
  public clearSamples(deliveryId?: number) {
    this.extractor.clearTrajectory();
    if (typeof deliveryId === 'number') {
      this.fallbackDeliverySeq = deliveryId;
    } else {
      this.fallbackDeliverySeq += 1;
    }
    this.stateMachine.clearForDelivery(this.fallbackDeliverySeq);
  }

  public onTrackingLoss() {
    this.extractor.clearTrajectory();
    this.stateMachine.onTrackingLoss();
  }

  public getPhase(): SwingPhase {
    return this.stateMachine.getPhase();
  }

  public getTrail(): WristSample[] {
    return this.extractor.getTrail();
  }

  public update(
    landmarks: NormalizedLandmark[] | null,
    baseline: CalibrationBaseline | null,
    handedness: Handedness,
    nowMs: number,
    armed: boolean,
    deliveryCtx?: DeliveryContext | null,
    qualityOverride?: LandmarkQualitySnapshot | null,
    invertX = false
  ): DetectedSwing | null {
    const quality = qualityOverride ?? this.fallbackQuality.update(landmarks, nowMs, 0, true);
    const activeId = deliveryCtx?.deliveryId ?? this.fallbackDeliverySeq;
    if (quality.health === 'LOST' || quality.stale || !landmarks || landmarks.length < 25) {
      this.stateMachine.update(null, quality, baseline, nowMs, activeId, armed);
      return null;
    }

    const motion = this.extractor.extract(landmarks, baseline, nowMs, true);
    const candidate = this.stateMachine.update(motion, quality, baseline, nowMs, activeId, armed);
    if (!candidate) return null;

    return classifyCricketShot(candidate, baseline, handedness, deliveryCtx, invertX);
  }
}

/**
 * Shadow Cricket-style camera bowling detector with One Euro smoothing:
 * - Raise left/right hand briefly to toggle Over vs Around the wicket
 * - Jog / pump arms on the spot to build bowling pace (kph)
 * - Whip bowling arm overhead and down to release:
 *     arm tilt  -> line (off-stump / middle / leg-stump)
 *     wrist ht  -> length (yorker / full / good / short)
 */
export class BowlingMotionDetector {
  private leftWristFilter = new Point2DFilter(2.0, 3.2);
  private rightWristFilter = new Point2DFilter(2.0, 3.2);
  private shoulderYFilter = new OneEuroFilter(1.4, 0.5);
  private leftHistory: WristSample[] = [];
  private rightHistory: WristSample[] = [];
  private activeTrail: WristSample[] = [];
  private prevShoulderY: number | null = null;
  private energy = 0; // 0..1 run-up energy
  private lastReleaseAt = 0;
  private sideHoldSide: BowlingSide | null = null;
  private sideHoldMs = 0;
  private lastTs = 0;

  public reset() {
    this.leftWristFilter.reset();
    this.rightWristFilter.reset();
    this.shoulderYFilter.reset();
    this.leftHistory = [];
    this.rightHistory = [];
    this.activeTrail = [];
    this.prevShoulderY = null;
    this.energy = 0;
    this.lastReleaseAt = 0;
    this.sideHoldSide = null;
    this.sideHoldMs = 0;
    this.lastTs = 0;
  }

  public getTrail(): WristSample[] {
    return this.activeTrail;
  }

  public getEnergy(): number {
    return this.energy;
  }

  private evaluateArmRelease(
    hist: WristSample[],
    shoulderY: number,
    shoulderX: number,
    torso: number,
    nowMs: number,
    currentSide: BowlingSide
  ): DetectedBowlRelease | null {
    if (hist.length < 2) return null;
    const normTorso = Math.max(0.14, torso);

    let peakIdx = 0;
    for (let i = 1; i < hist.length; i++) {
      if (hist[i].y < hist[peakIdx].y) {
        peakIdx = i;
      }
    }
    const peak = hist[peakIdx];
    const end = hist[hist.length - 1];
    if (peakIdx >= hist.length - 1) return null;

    const dtDown = Math.max(0.032, (end.t - peak.t) / 1000);
    const dropNorm = (end.y - peak.y) / normTorso;
    const downVel = dropNorm / dtDown;
    // Allow comfortable indoor ceiling-height bowling actions (peak above chest/shoulder line)
    const wasHigh = peak.y < shoulderY + normTorso * 0.08;

    if (wasHigh && dropNorm >= 0.24 && downVel > 1.05) {
      const tilt = (end.x - shoulderX) / normTorso;
      const targetX = Math.max(-0.74, Math.min(0.74, tilt * 0.92));

      const relH = (shoulderY - peak.y) / normTorso;
      const targetZ = Math.max(0.38, Math.min(0.95, 0.56 + relH * 0.42));

      const quality = Math.max(
        0.4,
        Math.min(1, 0.54 + this.energy * 0.30 + Math.min(0.16, downVel * 0.04))
      );
      const speedKph = Math.round(122 + this.energy * 24 + Math.min(10, downVel * 2.5));

      this.lastReleaseAt = nowMs;
      return {
        targetX,
        targetZ,
        releaseQuality: quality,
        speedKph,
        side: currentSide,
      };
    }
    return null;
  }

  public update(
    landmarks: NormalizedLandmark[] | null,
    baseline: CalibrationBaseline | null,
    currentSide: BowlingSide,
    nowMs: number,
    armed: boolean
  ): {
    paceEnergy: number;
    projectedKph: number;
    suggestedSide: BowlingSide | null;
    release: DetectedBowlRelease | null;
  } {
    if (!this.lastTs) this.lastTs = nowMs;
    const dtMs = Math.min(100, Math.max(10, nowMs - this.lastTs));
    this.lastTs = nowMs;

    if (!landmarks || landmarks.length < 25) {
      this.energy = Math.max(0, this.energy - dtMs * 0.0005);
      return {
        paceEnergy: this.energy,
        projectedKph: Math.round(118 + this.energy * 36),
        suggestedSide: null,
        release: null,
      };
    }

    const ls = landmarks[LM.L_SHOULDER];
    const rs = landmarks[LM.R_SHOULDER];
    const lw = landmarks[LM.L_WRIST];
    const rw = landmarks[LM.R_WRIST];
    const lVis = lw.visibility ?? 0;
    const rVis = rw.visibility ?? 0;
    const lsVis = ls.visibility ?? 0;
    const rsVis = rs.visibility ?? 0;
    const sVis = Math.max(lsVis, rsVis);
    if (sVis < 0.16 || Math.max(lVis, rVis) < 0.16) {
      this.energy = Math.max(0, this.energy - dtMs * 0.0004);
      return {
        paceEnergy: this.energy,
        projectedKph: Math.round(118 + this.energy * 36),
        suggestedSide: null,
        release: null,
      };
    }

    const shW = Math.max(0.001, lsVis + rsVis);
    const rawShoulderY = (ls.y * lsVis + rs.y * rsVis) / shW;
    const shoulderY = this.shoulderYFilter.filter(rawShoulderY, nowMs);
    const shoulderX =
      (toDisplayX(ls.x, true) * lsVis + toDisplayX(rs.x, true) * rsVis) / shW;
    const lhVis = landmarks[LM.L_HIP]?.visibility ?? 0;
    const rhVis = landmarks[LM.R_HIP]?.visibility ?? 0;
    const hipY = lhVis >= rhVis ? landmarks[LM.L_HIP].y : landmarks[LM.R_HIP].y;
    const torso =
      baseline?.torsoHeight ??
      (Math.max(lhVis, rhVis) >= 0.18 ? Math.max(0.14, Math.abs(hipY - shoulderY)) : 0.26);

    const historyWindowMs = 520;
    let lMove = 0;
    let rMove = 0;

    if (lVis >= 0.16) {
      const lp = this.leftWristFilter.filter(toDisplayX(lw.x, true), lw.y, nowMs);
      this.leftHistory.push({ x: lp.x, y: lp.y, t: nowMs });
      if (this.leftHistory.length >= 2) {
        const a = this.leftHistory[this.leftHistory.length - 2];
        lMove = Math.hypot(lp.x - a.x, lp.y - a.y);
      }
    }
    while (this.leftHistory.length > 0 && nowMs - this.leftHistory[0].t > historyWindowMs) {
      this.leftHistory.shift();
    }

    if (rVis >= 0.16) {
      const rp = this.rightWristFilter.filter(toDisplayX(rw.x, true), rw.y, nowMs);
      this.rightHistory.push({ x: rp.x, y: rp.y, t: nowMs });
      if (this.rightHistory.length >= 2) {
        const a = this.rightHistory[this.rightHistory.length - 2];
        rMove = Math.hypot(rp.x - a.x, rp.y - a.y);
      }
    }
    while (this.rightHistory.length > 0 && nowMs - this.rightHistory[0].t > historyWindowMs) {
      this.rightHistory.shift();
    }

    // Display trail of whichever arm is currently higher/moving faster without ever wiping the other arm
    this.activeTrail = rMove >= lMove && this.rightHistory.length > 0
      ? this.rightHistory
      : this.leftHistory;

    let bob = 0;
    if (this.prevShoulderY !== null) {
      bob = Math.abs(shoulderY - this.prevShoulderY);
    }
    this.prevShoulderY = shoulderY;

    const wristMove = Math.max(lMove, rMove);
    const gain = (bob * 4.8 + wristMove * 1.55) / Math.max(0.15, torso);
    if (gain > 0.1) {
      this.energy = Math.min(1, this.energy + gain * 0.09);
    } else {
      this.energy = Math.max(0, this.energy - dtMs * 0.00025);
    }

    let suggestedSide: BowlingSide | null = null;
    const lRaised = lVis >= 0.22 && lw.y < shoulderY - torso * 0.32 && rw.y > shoulderY + torso * 0.08;
    const rRaised = rVis >= 0.22 && rw.y < shoulderY - torso * 0.32 && lw.y > shoulderY + torso * 0.08;
    if (lRaised || rRaised) {
      const targetSide: BowlingSide = lRaised ? 'around' : 'over';
      if (targetSide !== currentSide) {
        if (this.sideHoldSide === targetSide) {
          this.sideHoldMs += dtMs;
          if (this.sideHoldMs > 460) {
            suggestedSide = targetSide;
            this.sideHoldMs = 0;
          }
        } else {
          this.sideHoldSide = targetSide;
          this.sideHoldMs = 0;
        }
      }
    } else {
      this.sideHoldSide = null;
      this.sideHoldMs = 0;
    }

    let release: DetectedBowlRelease | null = null;
    if (armed && nowMs - this.lastReleaseAt > 900) {
      release =
        this.evaluateArmRelease(this.rightHistory, shoulderY, shoulderX, torso, nowMs, currentSide) ??
        this.evaluateArmRelease(this.leftHistory, shoulderY, shoulderX, torso, nowMs, currentSide);

      if (release) {
        this.energy = Math.max(0.22, this.energy * 0.45);
        this.leftHistory = [];
        this.rightHistory = [];
      }
    }

    return {
      paceEnergy: this.energy,
      projectedKph: Math.round(118 + this.energy * 36),
      suggestedSide,
      release,
    };
  }
}

export function drawPoseSkeleton(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  landmarks: NormalizedLandmark[] | null,
  trail: WristSample[],
  accentColor = '#78FF06',
  compact = false,
  showSkeleton = true
) {
  ctx.clearRect(0, 0, w, h);

  if (trail.length > 1) {
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (let i = 1; i < trail.length; i++) {
      const a = trail[i - 1];
      const b = trail[i];
      const frac = i / trail.length;
      ctx.strokeStyle = accentColor;
      ctx.globalAlpha = frac * 0.85;
      ctx.lineWidth = (compact ? 2.8 : 6) * frac;
      ctx.beginPath();
      ctx.moveTo(a.x * w, a.y * h);
      ctx.lineTo(b.x * w, b.y * h);
      ctx.stroke();
    }
    ctx.restore();
  }

  if (!showSkeleton || !landmarks || landmarks.length < 27) return;

  ctx.save();
  ctx.strokeStyle = accentColor;
  ctx.lineWidth = compact ? 2 : 3.2;
  ctx.globalAlpha = 0.88;
  ctx.lineCap = 'round';

  for (const [aIdx, bIdx] of SKELETON_EDGES) {
    const a = landmarks[aIdx];
    const b = landmarks[bIdx];
    if ((a.visibility ?? 0) < 0.2 || (b.visibility ?? 0) < 0.2) continue;
    ctx.beginPath();
    ctx.moveTo(toDisplayX(a.x, true) * w, a.y * h);
    ctx.lineTo(toDisplayX(b.x, true) * w, b.y * h);
    ctx.stroke();
  }

  const jointIds = [
    LM.NOSE,
    LM.L_SHOULDER,
    LM.R_SHOULDER,
    LM.L_ELBOW,
    LM.R_ELBOW,
    LM.L_WRIST,
    LM.R_WRIST,
    LM.L_HIP,
    LM.R_HIP,
    LM.L_KNEE,
    LM.R_KNEE,
  ];
  for (const id of jointIds) {
    const pt = landmarks[id];
    if ((pt.visibility ?? 0) < 0.2) continue;
    const isWrist = id === LM.L_WRIST || id === LM.R_WRIST;
    ctx.fillStyle = isWrist ? '#FFC20F' : '#FFFFFF';
    ctx.beginPath();
    ctx.arc(
      toDisplayX(pt.x, true) * w,
      pt.y * h,
      isWrist ? (compact ? 3.8 : 6.5) : compact ? 2.2 : 4.2,
      0,
      Math.PI * 2
    );
    ctx.fill();
  }
  ctx.restore();
}
