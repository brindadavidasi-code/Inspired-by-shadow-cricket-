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
    private readonly minCutoff = 1.5,
    private readonly beta = 0.08,
    private readonly dCutoff = 1.0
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
    if (this.lastTime === null || this.lastValue === null) {
      this.lastTime = timestampMs;
      this.lastValue = value;
      return this.xFilter.filter(value, 1);
    }

    const dtSec = Math.max(0.008, (timestampMs - this.lastTime) / 1000);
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

  constructor(minCutoff = 1.6, beta = 0.08) {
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
  disp: number;
  pathLen: number;
  straightness: number;
  dx: number;
  dy: number;
  startY: number;
  endY: number;
  endX: number;
}

export interface ExtendedMotionSnapshot extends MotionSnapshot {
  straightness: number;
  pathLen: number;
}

/**
 * Computes real delta-time normalized batting kinematics from dual wrists, elbows, and shoulders.
 * All spatial magnitudes are normalized by torsoHeight so swings remain scale-invariant across camera distance.
 */
export class MotionFeatureExtractor {
  private leftWristFilter = new Point2DFilter(1.7, 0.09);
  private rightWristFilter = new Point2DFilter(1.7, 0.09);
  private shoulderMidFilter = new Point2DFilter(1.3, 0.04);

  private leftSamples: WristSample[] = [];
  private rightSamples: WristSample[] = [];
  private activeTrail: WristSample[] = [];
  private prevArmSpanNorm: number | null = null;
  private prevShoulderWidthNorm: number | null = null;
  private lastTs = 0;

  public reset() {
    this.leftWristFilter.reset();
    this.rightWristFilter.reset();
    this.shoulderMidFilter.reset();
    this.clearTrajectory();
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
    if (samples.length < 3) return null;
    const start = samples[0];
    const end = samples[samples.length - 1];
    const dtSec = Math.max(0.055, (end.t - start.t) / 1000);
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const disp = Math.hypot(dx, dy);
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
      const segDt = Math.max(0.025, (b.t - a.t) / 1000);
      const segSp = segDist / segDt / normTorso;
      if (segSp >= top1) {
        top2 = top1;
        top1 = segSp;
      } else if (segSp > top2) {
        top2 = segSp;
      }
    }

    const straightness = pathLen > 0.001 ? Math.min(1, disp / pathLen) : 1;

    return {
      speed: Math.max(netSpeed, top2 * 0.9),
      disp,
      pathLen,
      straightness,
      dx,
      dy,
      startY: start.y,
      endY: end.y,
      endX: end.x,
    };
  }

  public extract(
    landmarks: NormalizedLandmark[] | null,
    baseline: CalibrationBaseline | null,
    nowMs: number,
    mirrored = true
  ): ExtendedMotionSnapshot | null {
    if (!landmarks || landmarks.length < 25) return null;

    const dtSec = this.lastTs > 0 ? Math.min(0.15, Math.max(0.008, (nowMs - this.lastTs) / 1000)) : 0.033;
    this.lastTs = nowMs;

    const ls = landmarks[LM.L_SHOULDER];
    const rs = landmarks[LM.R_SHOULDER];
    const le = landmarks[LM.L_ELBOW];
    const re = landmarks[LM.R_ELBOW];
    const lw = landmarks[LM.L_WRIST];
    const rw = landmarks[LM.R_WRIST];
    const lh = landmarks[LM.L_HIP];

    const lsX = toDisplayX(ls.x, mirrored);
    const rsX = toDisplayX(rs.x, mirrored);
    const rawMidX = (lsX + rsX) * 0.5;
    const rawMidY = (ls.y + rs.y) * 0.5;
    const shoulderMid = this.shoulderMidFilter.filter(rawMidX, rawMidY, nowMs);

    const torso =
      baseline?.torsoHeight ??
      Math.max(0.14, Math.abs(lh.y - rawMidY));
    const shoulderWidth = Math.max(0.08, Math.abs(lsX - rsX));
    const shoulderTilt = rs.y - ls.y;

    const lOk = (lw.visibility ?? 0) > 0.44;
    const rOk = (rw.visibility ?? 0) > 0.44;
    if (!lOk && !rOk) {
      return null;
    }

    const windowMs = 240;
    if (lOk) {
      const p = this.leftWristFilter.filter(toDisplayX(lw.x, mirrored), lw.y, nowMs);
      this.leftSamples.push({ x: p.x, y: p.y, t: nowMs });
      while (this.leftSamples.length > 0 && nowMs - this.leftSamples[0].t > windowMs) {
        this.leftSamples.shift();
      }
    }
    if (rOk) {
      const p = this.rightWristFilter.filter(toDisplayX(rw.x, mirrored), rw.y, nowMs);
      this.rightSamples.push({ x: p.x, y: p.y, t: nowMs });
      while (this.rightSamples.length > 0 && nowMs - this.rightSamples[0].t > windowMs) {
        this.rightSamples.shift();
      }
    }

    const lm = this.measureWindow(this.leftSamples, torso);
    const rm = this.measureWindow(this.rightSamples, torso);
    if (!lm && !rm) return null;

    const pickRight = (rm?.speed ?? 0) >= (lm?.speed ?? 0);
    const dom = pickRight ? rm : lm;
    if (!dom) return null;
    this.activeTrail = pickRight ? this.rightSamples : this.leftSamples;

    // Arm extension corroboration: distance from shoulder -> elbow -> wrist relative to torso
    const domShoulder = pickRight ? { x: rsX, y: rs.y } : { x: lsX, y: ls.y };
    const domElbow = pickRight
      ? { x: toDisplayX(re.x, mirrored), y: re.y, vis: re.visibility ?? 0 }
      : { x: toDisplayX(le.x, mirrored), y: le.y, vis: le.visibility ?? 0 };
    const armReachNorm = Math.hypot(dom.endX - domShoulder.x, dom.endY - domShoulder.y) / Math.max(0.14, torso);
    const elbowReachBonus =
      domElbow.vis > 0.3
        ? Math.hypot(dom.endX - domElbow.x, dom.endY - domElbow.y) / Math.max(0.14, torso)
        : 0;
    const combinedArmSpan = armReachNorm + elbowReachBonus * 0.25;
    const elbowExtensionDelta =
      this.prevArmSpanNorm !== null ? combinedArmSpan - this.prevArmSpanNorm : 0;
    this.prevArmSpanNorm = this.prevArmSpanNorm !== null ? this.prevArmSpanNorm * 0.72 + combinedArmSpan * 0.28 : combinedArmSpan;

    const shWidthNorm = shoulderWidth / Math.max(0.14, torso);
    const shoulderRotationDelta =
      this.prevShoulderWidthNorm !== null ? Math.abs(shWidthNorm - this.prevShoulderWidthNorm) : 0;
    this.prevShoulderWidthNorm =
      this.prevShoulderWidthNorm !== null ? this.prevShoulderWidthNorm * 0.78 + shWidthNorm * 0.22 : shWidthNorm;

    // Dual-wrist coherence (checks whether secondary wrist also tracks in roughly the same hemisphere)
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
      activeTrail: this.activeTrail,
    };
  }
}
