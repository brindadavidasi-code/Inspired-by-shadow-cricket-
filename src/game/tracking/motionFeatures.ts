import type { NormalizedLandmark } from '@mediapipe/tasks-vision';
import { toDisplayX } from './landmarkQuality';
import {
  LM,
  type CalibrationBaseline,
  type MotionSnapshot,
  type Point2D,
  type WristSample,
} from './types';

class LowPassFilter {
  private s: number | null = null;

  public reset() {
    this.s = null;
  }

  public filter(value: number, alpha: number): number {
    const a = Math.max(0.01, Math.min(1, alpha));
    if (this.s === null) {
      this.s = value;
      return value;
    }
    this.s = a * value + (1 - a) * this.s;
    return this.s;
  }
}

export class OneEuroFilter {
  private xFilter = new LowPassFilter();
  private dxFilter = new LowPassFilter();
  private lastTime: number | null = null;
  private lastValue: number | null = null;

  constructor(
    private readonly minCutoff = 2.0,
    private readonly beta = 3.2,
    private readonly dCutoff = 1.4
  ) {}

  public reset() {
    this.xFilter.reset();
    this.dxFilter.reset();
    this.lastTime = null;
    this.lastValue = null;
  }

  private alpha(cutoff: number, freq: number): number {
    const te = 1 / Math.max(1, freq);
    const tau = 1 / (2 * Math.PI * Math.max(0.05, cutoff));
    return 1 / (1 + tau / te);
  }

  public filter(value: number, timestampMs: number): number {
    if (this.lastTime === null || this.lastValue === null || timestampMs <= this.lastTime) {
      this.lastTime = timestampMs;
      this.lastValue = value;
      return this.xFilter.filter(value, 1);
    }

    const dtSec = Math.max(0.008, (timestampMs - this.lastTime) / 1000);
    // Reset filter cleanly after a dropout gap so stale values do not drag the wrist backward
    if (dtSec > 0.28) {
      this.lastTime = timestampMs;
      this.lastValue = value;
      this.dxFilter.reset();
      return this.xFilter.filter(value, 1);
    }

    const freq = 1 / dtSec;
    const dValue = (value - this.lastValue) * freq;
    const edValue = this.dxFilter.filter(dValue, this.alpha(this.dCutoff, freq));
    const cutoff = this.minCutoff + this.beta * Math.abs(edValue);
    const result = this.xFilter.filter(value, this.alpha(cutoff, freq));

    this.lastTime = timestampMs;
    this.lastValue = result;
    return result;
  }
}

export class Point2DFilter {
  private fx: OneEuroFilter;
  private fy: OneEuroFilter;

  constructor(minCutoff = 2.2, beta = 3.5) {
    this.fx = new OneEuroFilter(minCutoff, beta);
    this.fy = new OneEuroFilter(minCutoff, beta);
  }

  public reset() {
    this.fx.reset();
    this.fy.reset();
  }

  public filter(x: number, y: number, t: number): Point2D {
    return { x: this.fx.filter(x, t), y: this.fy.filter(y, t) };
  }
}

interface ArmWindowMetrics {
  speed: number;
  peakSpeed: number;
  disp: number;
  pathLen: number;
  straightness: number;
  dx: number;
  dy: number;
  startY: number;
  endY: number;
  endX: number;
  sampleCount: number;
}

export interface ExtendedMotionSnapshot extends MotionSnapshot {
  straightness: number;
  pathLen: number;
  peakSpeed: number;
  sampleCount: number;
}

/**
 * Computes responsive, delta-time normalized batting kinematics from dual wrists,
 * elbows, and shoulders. All spatial magnitudes are normalized by torsoHeight so
 * swings remain scale-invariant across phone/laptop camera distance.
 *
 * Key responsiveness improvements:
 * - High-beta One Euro filtering (beta=3.5) keeps resting hands steady while tracking
 *   fast cricket swings with near-zero smoothing lag.
 * - Accepts 2-sample bursts so fast swings on 15-22fps mobile cameras are caught immediately.
 * - Auto-prunes stale dropout samples so occluded wrists never emit false velocity spikes.
 */
export class MotionFeatureExtractor {
  private leftWristFilter = new Point2DFilter(2.8, 5.8);
  private rightWristFilter = new Point2DFilter(2.8, 5.8);
  private shoulderMidFilter = new Point2DFilter(1.6, 1.0);

  private leftSamples: WristSample[] = [];
  private rightSamples: WristSample[] = [];
  private activeTrail: WristSample[] = [];
  private leftLastSeenMs = 0;
  private rightLastSeenMs = 0;
  private activeArm: 'left' | 'right' = 'right';
  private prevArmSpanNorm: number | null = null;
  private prevShoulderWidthNorm: number | null = null;
  private lastTs = 0;

  public reset() {
    this.leftWristFilter.reset();
    this.rightWristFilter.reset();
    this.shoulderMidFilter.reset();
    this.clearTrajectory();
    this.leftLastSeenMs = 0;
    this.rightLastSeenMs = 0;
    this.activeArm = 'right';
    this.prevArmSpanNorm = null;
    this.prevShoulderWidthNorm = null;
    this.lastTs = 0;
  }

  public clearTrajectory() {
    this.leftSamples = [];
    this.rightSamples = [];
    this.activeTrail = [];
  }

  public getTrail(): WristSample[] {
    return this.activeTrail;
  }

  private measureWindow(samples: WristSample[], torso: number): ArmWindowMetrics | null {
    // Allow 2-sample windows so rapid 15-22fps mobile swings are detected without waiting extra frames
    if (samples.length < 2) return null;
    const start = samples[0];
    const end = samples[samples.length - 1];
    // For strike direction, prefer the live acceleration segment (last ~95ms) so an early
    // opposite-side backlift in the buffer does not delay or flip the final shot direction.
    let dirStartIdx = 0;
    for (let i = samples.length - 2; i >= 0; i--) {
      if (end.t - samples[i].t >= 95) {
        dirStartIdx = i;
        break;
      }
    }
    const dirStart = samples[dirStartIdx];
    const dtSec = Math.max(0.032, (end.t - start.t) / 1000);
    const fullDx = end.x - start.x;
    const fullDy = end.y - start.y;
    const dx = end.x - dirStart.x;
    const dy = end.y - dirStart.y;
    const disp = Math.hypot(fullDx, fullDy);
    const normTorso = Math.max(0.14, torso);
    const netSpeed = disp / dtSec / normTorso;

    let pathLen = 0;
    let top1 = 0;
    let top2 = 0;
    for (let i = 1; i < samples.length; i++) {
      const a = samples[i - 1];
      const b = samples[i];
      const segDist = Math.hypot(b.x - a.x, b.y - a.y);
      pathLen += segDist;
      const segDt = Math.max(0.022, (b.t - a.t) / 1000);
      const segSp = segDist / segDt / normTorso;
      if (segSp >= top1) {
        top2 = top1;
        top1 = segSp;
      } else if (segSp > top2) {
        top2 = segSp;
      }
    }

    const straightness = pathLen > 0.001 ? Math.min(1, disp / pathLen) : 1;
    // Blend net speed with peak segment speed without letting single-frame noise explode
    const peakSpeed = samples.length >= 3 ? Math.max(top2, top1 * 0.85) : top1 * 0.92;
    const speed = Math.max(netSpeed, peakSpeed * 0.92);

    return {
      speed,
      peakSpeed,
      disp,
      pathLen,
      straightness,
      dx,
      dy,
      startY: dirStart.y,
      endY: end.y,
      endX: end.x,
      sampleCount: samples.length,
    };
  }

  public extract(
    landmarks: NormalizedLandmark[] | null,
    baseline: CalibrationBaseline | null,
    nowMs: number,
    mirrored = true
  ): ExtendedMotionSnapshot | null {
    if (!landmarks || landmarks.length < 25) return null;

    const dtSec =
      this.lastTs > 0 ? Math.min(0.16, Math.max(0.008, (nowMs - this.lastTs) / 1000)) : 0.033;
    this.lastTs = nowMs;

    const ls = landmarks[LM.L_SHOULDER];
    const rs = landmarks[LM.R_SHOULDER];
    const le = landmarks[LM.L_ELBOW];
    const re = landmarks[LM.R_ELBOW];
    const lw = landmarks[LM.L_WRIST];
    const rw = landmarks[LM.R_WRIST];
    const lh = landmarks[LM.L_HIP];
    const rh = landmarks[LM.R_HIP];

    const lsX = toDisplayX(ls.x, mirrored);
    const rsX = toDisplayX(rs.x, mirrored);
    const lsVis = ls.visibility ?? 0;
    const rsVis = rs.visibility ?? 0;
    const shW = Math.max(0.001, lsVis + rsVis);
    const rawMidX = (lsX * lsVis + rsX * rsVis) / shW;
    const rawMidY = (ls.y * lsVis + rs.y * rsVis) / shW;
    const shoulderMid = this.shoulderMidFilter.filter(rawMidX, rawMidY, nowMs);

    const hipVisBest = Math.max(lh.visibility ?? 0, rh.visibility ?? 0);
    const hipY = (lh.visibility ?? 0) >= (rh.visibility ?? 0) ? lh.y : rh.y;
    const torso =
      baseline?.torsoHeight ??
      (hipVisBest >= 0.2 ? Math.max(0.14, Math.abs(hipY - rawMidY)) : 0.26);
    const shoulderWidth = Math.max(0.08, Math.abs(lsX - rsX));
    const shoulderTilt = rs.y - ls.y;

    const lVis = lw.visibility ?? 0;
    const rVis = rw.visibility ?? 0;
    // Forgiving visibility thresholds preserve blurred fast-moving wrists on mobile cameras
    const lOk = lVis >= 0.18 || (lVis >= 0.12 && rVis >= 0.12);
    const rOk = rVis >= 0.18 || (rVis >= 0.12 && lVis >= 0.12);

    const windowMs = 340;
    const dropoutResetMs = 240;

    if (lOk) {
      if (this.leftLastSeenMs > 0 && nowMs - this.leftLastSeenMs > dropoutResetMs) {
        this.leftSamples = [];
        this.leftWristFilter.reset();
      }
      this.leftLastSeenMs = nowMs;
      const p = this.leftWristFilter.filter(toDisplayX(lw.x, mirrored), lw.y, nowMs);
      this.leftSamples.push({ x: p.x, y: p.y, t: nowMs });
    } else if (this.leftLastSeenMs > 0 && nowMs - this.leftLastSeenMs > dropoutResetMs) {
      this.leftSamples = [];
      this.leftWristFilter.reset();
    }
    while (this.leftSamples.length > 0 && nowMs - this.leftSamples[0].t > windowMs) {
      this.leftSamples.shift();
    }

    if (rOk) {
      if (this.rightLastSeenMs > 0 && nowMs - this.rightLastSeenMs > dropoutResetMs) {
        this.rightSamples = [];
        this.rightWristFilter.reset();
      }
      this.rightLastSeenMs = nowMs;
      const p = this.rightWristFilter.filter(toDisplayX(rw.x, mirrored), rw.y, nowMs);
      this.rightSamples.push({ x: p.x, y: p.y, t: nowMs });
    } else if (this.rightLastSeenMs > 0 && nowMs - this.rightLastSeenMs > dropoutResetMs) {
      this.rightSamples = [];
      this.rightWristFilter.reset();
    }
    while (this.rightSamples.length > 0 && nowMs - this.rightSamples[0].t > windowMs) {
      this.rightSamples.shift();
    }

    if (!lOk && !rOk) {
      return null;
    }

    const lm = this.measureWindow(this.leftSamples, torso);
    const rm = this.measureWindow(this.rightSamples, torso);
    if (!lm && !rm) return null;

    // Hysteresis keeps the tracked wrist stable through two-handed swings so swapping wrists
    // mid-swing cannot invert dx
    const leftScore = lm ? lm.speed * (lVis >= 0.3 ? 1.0 : 0.92) : -1;
    const rightScore = rm ? rm.speed * (rVis >= 0.3 ? 1.0 : 0.92) : -1;
    if (this.activeArm === 'right' && leftScore > rightScore * 1.18) {
      this.activeArm = 'left';
    } else if (this.activeArm === 'left' && rightScore > leftScore * 1.18) {
      this.activeArm = 'right';
    } else if (rightScore < 0 && leftScore >= 0) {
      this.activeArm = 'left';
    } else if (leftScore < 0 && rightScore >= 0) {
      this.activeArm = 'right';
    }
    const pickRight = this.activeArm === 'right';
    const dom = pickRight ? rm : lm;
    if (!dom) return null;
    this.activeTrail = pickRight ? this.rightSamples : this.leftSamples;

    // Arm extension corroboration: shoulder -> elbow -> wrist relative to torso
    const domShoulder = pickRight ? { x: rsX, y: rs.y } : { x: lsX, y: ls.y };
    const domElbow = pickRight
      ? { x: toDisplayX(re.x, mirrored), y: re.y, vis: re.visibility ?? 0 }
      : { x: toDisplayX(le.x, mirrored), y: le.y, vis: le.visibility ?? 0 };
    const armReachNorm =
      Math.hypot(dom.endX - domShoulder.x, dom.endY - domShoulder.y) / Math.max(0.14, torso);
    const elbowReachBonus =
      domElbow.vis > 0.25
        ? Math.hypot(dom.endX - domElbow.x, dom.endY - domElbow.y) / Math.max(0.14, torso)
        : 0;
    const combinedArmSpan = armReachNorm + elbowReachBonus * 0.25;
    const elbowExtensionDelta =
      this.prevArmSpanNorm !== null ? combinedArmSpan - this.prevArmSpanNorm : 0;
    this.prevArmSpanNorm =
      this.prevArmSpanNorm !== null
        ? this.prevArmSpanNorm * 0.65 + combinedArmSpan * 0.35
        : combinedArmSpan;

    const shWidthNorm = shoulderWidth / Math.max(0.14, torso);
    const shoulderRotationDelta =
      this.prevShoulderWidthNorm !== null ? Math.abs(shWidthNorm - this.prevShoulderWidthNorm) : 0;
    this.prevShoulderWidthNorm =
      this.prevShoulderWidthNorm !== null
        ? this.prevShoulderWidthNorm * 0.72 + shWidthNorm * 0.28
        : shWidthNorm;

    // Dual-wrist coherence (checks whether secondary wrist moves in the same hemisphere)
    let dualWristSync = 0.5;
    if (lm && rm && lOk && rOk) {
      const dot = lm.dx * rm.dx + lm.dy * rm.dy;
      const mag = Math.max(0.0001, lm.disp * rm.disp);
      dualWristSync = Math.max(0, Math.min(1, (dot / mag + 1) * 0.5));
    }

    return {
      timestamp: nowMs,
      dtSec,
      torso,
      shoulderMid,
      shoulderWidth,
      shoulderTilt,
      wristSpeed: dom.speed,
      netDisp: dom.disp,
      dx: dom.dx,
      dy: dom.dy,
      startY: dom.startY,
      endY: dom.endY,
      endX: dom.endX,
      elbowExtensionDelta,
      shoulderRotationDelta,
      dominantSide: pickRight ? 'right' : 'left',
      dualWristSync,
      straightness: dom.straightness,
      pathLen: dom.pathLen,
      peakSpeed: dom.peakSpeed,
      sampleCount: dom.sampleCount,
      activeTrail: this.activeTrail,
    };
  }
}
