import { FilesetResolver, PoseLandmarker, type NormalizedLandmark } from '@mediapipe/tasks-vision';
import type { BowlingSide, Handedness, ShotZone } from './types';

export interface CalibrationBaseline {
  shoulderMidX: number;
  shoulderMidY: number;
  torsoHeight: number;
  wristRestY: number;
  hipMidY: number;
}

export interface FramingCheck {
  hasPose: boolean;
  centered: boolean;
  upperBodyVisible: boolean;
  handsVisible: boolean;
  holdingStill: boolean;
  hint: string;
  allReady: boolean;
}

export interface LivePresenceStatus {
  inPosition: boolean;
  command: string;
}

export interface DetectedSwing {
  zone: ShotZone;
  lofted: boolean;
  speed: number;
  angleDeg: number;
  timestamp: number;
}

export interface DetectedBowlRelease {
  targetX: number; // -0.78..0.78 line from arm tilt
  targetZ: number; // 0.36..0.95 length from wrist height
  releaseQuality: number; // 0..1
  speedKph: number;
  side: BowlingSide;
}

interface WristSample {
  x: number;
  y: number;
  t: number;
}

/**
 * Adaptive One Euro Filter for low-latency sports motion tracking:
 * suppresses micro-jitter at rest while keeping zero-lag responsiveness during rapid swings.
 */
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

class OneEuroFilter {
  private xFilter = new LowPassFilter();
  private dxFilter = new LowPassFilter();
  private lastTime: number | null = null;
  private lastValue: number | null = null;

  constructor(
    private readonly minCutoff = 1.4,
    private readonly beta = 0.04,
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

class Point2DFilter {
  private fx: OneEuroFilter;
  private fy: OneEuroFilter;

  constructor(minCutoff = 1.6, beta = 0.06) {
    this.fx = new OneEuroFilter(minCutoff, beta);
    this.fy = new OneEuroFilter(minCutoff, beta);
  }

  public reset() {
    this.fx.reset();
    this.fy.reset();
  }

  public filter(x: number, y: number, t: number): { x: number; y: number } {
    return { x: this.fx.filter(x, t), y: this.fy.filter(y, t) };
  }
}

const LM_NOSE = 0;
const LM_L_SHOULDER = 11;
const LM_R_SHOULDER = 12;
const LM_L_ELBOW = 13;
const LM_R_ELBOW = 14;
const LM_L_WRIST = 15;
const LM_R_WRIST = 16;
const LM_L_HIP = 23;
const LM_R_HIP = 24;
const LM_L_KNEE = 25;
const LM_R_KNEE = 26;

const SKELETON_EDGES: [number, number][] = [
  [LM_L_SHOULDER, LM_R_SHOULDER],
  [LM_L_SHOULDER, LM_L_ELBOW],
  [LM_L_ELBOW, LM_L_WRIST],
  [LM_R_SHOULDER, LM_R_ELBOW],
  [LM_R_ELBOW, LM_R_WRIST],
  [LM_L_SHOULDER, LM_L_HIP],
  [LM_R_SHOULDER, LM_R_HIP],
  [LM_L_HIP, LM_R_HIP],
  [LM_L_HIP, LM_L_KNEE],
  [LM_R_HIP, LM_R_KNEE],
];

let sharedLandmarker: PoseLandmarker | null = null;
let initPromise: Promise<PoseLandmarker> | null = null;

export async function initPoseLandmarker(): Promise<PoseLandmarker> {
  if (sharedLandmarker) return sharedLandmarker;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    const vision = await FilesetResolver.forVisionTasks(
      'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@latest/wasm'
    );
    const fullModelUrl =
      'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/latest/pose_landmarker_full.task';
    const liteModelUrl =
      'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/latest/pose_landmarker_lite.task';

    const isMobileDevice =
      typeof navigator !== 'undefined' &&
      (/Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || navigator.maxTouchPoints > 1);

    const attempts: { url: string; delegate: 'GPU' | 'CPU' }[] = isMobileDevice
      ? [
          { url: liteModelUrl, delegate: 'GPU' },
          { url: liteModelUrl, delegate: 'CPU' },
          { url: fullModelUrl, delegate: 'GPU' },
        ]
      : [
          { url: fullModelUrl, delegate: 'GPU' },
          { url: liteModelUrl, delegate: 'GPU' },
          { url: liteModelUrl, delegate: 'CPU' },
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

export function evaluateFraming(
  landmarks: NormalizedLandmark[] | null,
  prevMid: { x: number; y: number } | null
): { check: FramingCheck; mid: { x: number; y: number } | null; baseline: CalibrationBaseline | null } {
  if (!landmarks || landmarks.length < 25) {
    return {
      check: {
        hasPose: false,
        centered: false,
        upperBodyVisible: false,
        handsVisible: false,
        holdingStill: false,
        hint: 'Step in front of the camera',
        allReady: false,
      },
      mid: null,
      baseline: null,
    };
  }

  const ls = landmarks[LM_L_SHOULDER];
  const rs = landmarks[LM_R_SHOULDER];
  const lw = landmarks[LM_L_WRIST];
  const rw = landmarks[LM_R_WRIST];
  const lh = landmarks[LM_L_HIP];
  const rh = landmarks[LM_R_HIP];

  const shoulderVis = (ls.visibility ?? 0) > 0.4 && (rs.visibility ?? 0) > 0.4;
  const hipVis = (lh.visibility ?? 0) > 0.3 && (rh.visibility ?? 0) > 0.3;
  const handsVis = (lw.visibility ?? 0) > 0.32 || (rw.visibility ?? 0) > 0.32;

  const midX = 1 - (ls.x + rs.x) * 0.5;
  const midY = (ls.y + rs.y) * 0.5;
  const hipMidY = (lh.y + rh.y) * 0.5;
  const torsoHeight = Math.max(0.12, Math.abs(hipMidY - midY));

  const centered = midX > 0.22 && midX < 0.78 && midY > 0.1 && midY < 0.64;
  const upperBodyVisible = shoulderVis && hipVis && torsoHeight >= 0.11 && torsoHeight <= 0.56;
  const motion = prevMid ? Math.hypot(midX - prevMid.x, midY - prevMid.y) : 0;
  const holdingStill = motion < 0.036;

  let hint = 'Hold your stance';
  if (!upperBodyVisible) {
    hint = torsoHeight > 0.56 ? 'Step back to 5–7 ft so hips show' : 'Show shoulders and hips in frame';
  } else if (!centered) {
    hint = midX < 0.22 ? 'Move slightly right' : midX > 0.78 ? 'Move slightly left' : 'Center your chest in frame';
  } else if (!handsVis) {
    hint = 'Raise your hands into view';
  } else if (!holdingStill) {
    hint = 'Steady your stance…';
  }

  return {
    check: {
      hasPose: true,
      centered,
      upperBodyVisible,
      handsVisible: handsVis,
      holdingStill,
      hint,
      allReady: centered && upperBodyVisible && handsVis && holdingStill,
    },
    mid: { x: midX, y: midY },
    baseline: {
      shoulderMidX: midX,
      shoulderMidY: midY,
      torsoHeight,
      wristRestY: (lw.y + rw.y) * 0.5,
      hipMidY,
    },
  };
}

/**
 * Real-time in-match framing guard:
 * detects when the player walks out of frame, leans too far off-center,
 * moves too close/far, or hides shoulders/hands so the match can auto-pause with an actionable command.
 */
export function evaluateLivePresence(landmarks: NormalizedLandmark[] | null): LivePresenceStatus {
  if (!landmarks || landmarks.length < 25) {
    return {
      inPosition: false,
      command: 'Step into camera view — Stand centered in front of the camera',
    };
  }

  const ls = landmarks[LM_L_SHOULDER];
  const rs = landmarks[LM_R_SHOULDER];
  const lw = landmarks[LM_L_WRIST];
  const rw = landmarks[LM_R_WRIST];
  const lh = landmarks[LM_L_HIP];
  const rh = landmarks[LM_R_HIP];

  const shoulderVis = (ls.visibility ?? 0) > 0.36 && (rs.visibility ?? 0) > 0.36;
  const handsVis = (lw.visibility ?? 0) > 0.22 || (rw.visibility ?? 0) > 0.22;

  if (!shoulderVis) {
    return {
      inPosition: false,
      command: 'Shoulders not visible — Step back and face the camera',
    };
  }

  const midX = 1 - (ls.x + rs.x) * 0.5;
  const midY = (ls.y + rs.y) * 0.5;
  const hipVis = (lh.visibility ?? 0) > 0.25 && (rh.visibility ?? 0) > 0.25;
  const torsoHeight = hipVis ? Math.abs((lh.y + rh.y) * 0.5 - midY) : 0.25;

  if (midX <= 0.16) {
    return {
      inPosition: false,
      command: 'Too far left — Step right to stand in the center',
    };
  }
  if (midX >= 0.84) {
    return {
      inPosition: false,
      command: 'Too far right — Step left to stand in the center',
    };
  }
  if (midY <= 0.08 || torsoHeight > 0.56) {
    return {
      inPosition: false,
      command: 'Too close to camera — Step back so your upper body fits',
    };
  }
  if (midY >= 0.72) {
    return {
      inPosition: false,
      command: 'Stand upright — Raise camera slightly or step back',
    };
  }
  if (!handsVis) {
    return {
      inPosition: false,
      command: 'Hands out of view — Keep both hands visible in stance',
    };
  }

  return { inPosition: true, command: 'In position' };
}

/**
 * Low-latency dual-wrist SwingMotionDetector with One Euro smoothing:
 * tracks left & right wrists independently and fires on the dominant fast-moving hand
 * so one-handed shadow drives, quick flicks, and pull shots register accurately.
 */
export class SwingMotionDetector {
  private leftFilter = new Point2DFilter(2.0, 0.12);
  private rightFilter = new Point2DFilter(2.0, 0.12);
  private leftSamples: WristSample[] = [];
  private rightSamples: WristSample[] = [];
  private activeTrail: WristSample[] = [];
  private lastSwingAt = 0;

  public reset() {
    this.leftFilter.reset();
    this.rightFilter.reset();
    this.leftSamples = [];
    this.rightSamples = [];
    this.activeTrail = [];
  }

  public getTrail(): WristSample[] {
    return this.activeTrail;
  }

  private measureWindow(samples: WristSample[], torso: number): {
    speed: number;
    dx: number;
    dy: number;
    startY: number;
    endY: number;
    endX: number;
  } | null {
    if (samples.length < 2) return null;
    const start = samples[0];
    const end = samples[samples.length - 1];
    const dtSec = Math.max(0.028, (end.t - start.t) / 1000);
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const netSpeed = Math.hypot(dx, dy) / dtSec / Math.max(0.13, torso);

    let peakSegSpeed = 0;
    for (let i = 1; i < samples.length; i++) {
      const a = samples[i - 1];
      const b = samples[i];
      const segDt = Math.max(0.022, (b.t - a.t) / 1000);
      const segSp = Math.hypot(b.x - a.x, b.y - a.y) / segDt / Math.max(0.13, torso);
      if (segSp > peakSegSpeed) peakSegSpeed = segSp;
    }

    return {
      speed: Math.max(netSpeed, peakSegSpeed * 0.88),
      dx,
      dy,
      startY: start.y,
      endY: end.y,
      endX: end.x,
    };
  }

  public update(
    landmarks: NormalizedLandmark[] | null,
    baseline: CalibrationBaseline | null,
    handedness: Handedness,
    nowMs: number,
    armed: boolean
  ): DetectedSwing | null {
    if (!landmarks || landmarks.length < 25) return null;

    const lw = landmarks[LM_L_WRIST];
    const rw = landmarks[LM_R_WRIST];
    const lOk = (lw.visibility ?? 0) > 0.24;
    const rOk = (rw.visibility ?? 0) > 0.24;
    if (!lOk && !rOk) return null;

    const windowMs = 240;
    if (lOk) {
      const p = this.leftFilter.filter(1 - lw.x, lw.y, nowMs);
      this.leftSamples.push({ x: p.x, y: p.y, t: nowMs });
      while (this.leftSamples.length > 0 && nowMs - this.leftSamples[0].t > windowMs) {
        this.leftSamples.shift();
      }
    }
    if (rOk) {
      const p = this.rightFilter.filter(1 - rw.x, rw.y, nowMs);
      this.rightSamples.push({ x: p.x, y: p.y, t: nowMs });
      while (this.rightSamples.length > 0 && nowMs - this.rightSamples[0].t > windowMs) {
        this.rightSamples.shift();
      }
    }

    const torso = baseline?.torsoHeight ?? 0.26;
    const lm = this.measureWindow(this.leftSamples, torso);
    const rm = this.measureWindow(this.rightSamples, torso);

    const pickRight = (rm?.speed ?? 0) >= (lm?.speed ?? 0);
    const dom = pickRight ? rm : lm;
    this.activeTrail = pickRight ? this.rightSamples : this.leftSamples;

    if (!armed || !dom || nowMs - this.lastSwingAt < 500) {
      return null;
    }

    // Crisp velocity threshold tuned for quick mobile 25-30fps shadow swings
    if (dom.speed < 1.52) return null;

    this.lastSwingAt = nowMs;

    const shoulderX = 1 - (landmarks[LM_L_SHOULDER].x + landmarks[LM_R_SHOULDER].x) * 0.5;
    const shoulderY =
      baseline?.shoulderMidY ?? (landmarks[LM_L_SHOULDER].y + landmarks[LM_R_SHOULDER].y) * 0.5;
    const isHighSwing = Math.min(dom.startY, dom.endY) < shoulderY + torso * 0.34;
    const isLofted = dom.dy < -torso * 0.22 && dom.endY < shoulderY + torso * 0.2;

    const mirror = handedness === 'RHB' ? 1 : -1;
    // Combine wrist travel direction with lateral reach relative to chest so reaching right goes off-side & pulling left goes leg-side
    const handOffset = dom.endX - shoulderX;
    const blendedX = dom.dx * 0.65 + handOffset * 0.45;
    const dirX = blendedX * mirror;
    const angleDeg = (Math.atan2(-dom.dy, dirX) * 180) / Math.PI;

    let zone: ShotZone;
    if (isHighSwing) {
      if (dirX > 0.045) zone = 'back_off';
      else if (dirX < -0.045) zone = 'back_leg';
      else zone = 'back_middle';
    } else {
      if (dirX > 0.045) zone = 'front_off';
      else if (dirX < -0.045) zone = 'front_leg';
      else zone = 'front_middle';
    }

    return {
      zone,
      lofted: isLofted,
      speed: dom.speed,
      angleDeg,
      timestamp: nowMs,
    };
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
  private wristFilter = new Point2DFilter(1.6, 0.07);
  private shoulderYFilter = new OneEuroFilter(1.2, 0.03);
  private wristHistory: WristSample[] = [];
  private prevShoulderY: number | null = null;
  private energy = 0; // 0..1 run-up energy
  private lastReleaseAt = 0;
  private sideHoldSide: BowlingSide | null = null;
  private sideHoldMs = 0;
  private lastTs = 0;

  public reset() {
    this.wristFilter.reset();
    this.shoulderYFilter.reset();
    this.wristHistory = [];
    this.prevShoulderY = null;
    this.energy = 0;
    this.sideHoldSide = null;
    this.sideHoldMs = 0;
  }

  public getTrail(): WristSample[] {
    return this.wristHistory;
  }

  public getEnergy(): number {
    return this.energy;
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
    const dtMs = Math.min(80, Math.max(10, nowMs - this.lastTs));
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

    const ls = landmarks[LM_L_SHOULDER];
    const rs = landmarks[LM_R_SHOULDER];
    const lw = landmarks[LM_L_WRIST];
    const rw = landmarks[LM_R_WRIST];
    const shoulderY = this.shoulderYFilter.filter((ls.y + rs.y) * 0.5, nowMs);
    const shoulderX = 1 - (ls.x + rs.x) * 0.5;
    const torso = baseline?.torsoHeight ?? Math.max(0.16, Math.abs(landmarks[LM_L_HIP].y - shoulderY));

    const lScreenX = 1 - lw.x;
    const rScreenX = 1 - rw.x;
    const useRight = rw.y <= lw.y;
    const rawW = useRight ? { x: rScreenX, y: rw.y } : { x: lScreenX, y: lw.y };
    const activeW = this.wristFilter.filter(rawW.x, rawW.y, nowMs);

    this.wristHistory.push({ x: activeW.x, y: activeW.y, t: nowMs });
    while (this.wristHistory.length > 0 && nowMs - this.wristHistory[0].t > 260) {
      this.wristHistory.shift();
    }

    let bob = 0;
    if (this.prevShoulderY !== null) {
      bob = Math.abs(shoulderY - this.prevShoulderY);
    }
    this.prevShoulderY = shoulderY;

    const wristMove =
      this.wristHistory.length >= 2
        ? Math.hypot(
            this.wristHistory[this.wristHistory.length - 1].x -
              this.wristHistory[this.wristHistory.length - 2].x,
            this.wristHistory[this.wristHistory.length - 1].y -
              this.wristHistory[this.wristHistory.length - 2].y
          )
        : 0;

    const gain = (bob * 4.8 + wristMove * 1.55) / Math.max(0.15, torso);
    if (gain > 0.11) {
      this.energy = Math.min(1, this.energy + gain * 0.085);
    } else {
      this.energy = Math.max(0, this.energy - dtMs * 0.00025);
    }

    let suggestedSide: BowlingSide | null = null;
    const lRaised = lw.y < shoulderY - torso * 0.25 && rw.y > shoulderY;
    const rRaised = rw.y < shoulderY - torso * 0.25 && lw.y > shoulderY;
    if (lRaised || rRaised) {
      const targetSide: BowlingSide = lRaised ? 'around' : 'over';
      if (targetSide !== currentSide) {
        if (this.sideHoldSide === targetSide) {
          this.sideHoldMs += dtMs;
          if (this.sideHoldMs > 380) {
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
    if (armed && nowMs - this.lastReleaseAt > 1050 && this.wristHistory.length >= 4) {
      const start = this.wristHistory[0];
      const peakMinY = Math.min(...this.wristHistory.map((p) => p.y));
      const end = this.wristHistory[this.wristHistory.length - 1];
      const dtSec = Math.max(0.05, (end.t - start.t) / 1000);
      const downVel = (end.y - peakMinY) / dtSec / torso;
      const wasHigh = peakMinY < shoulderY - torso * 0.1;

      if (wasHigh && downVel > 1.65) {
        this.lastReleaseAt = nowMs;
        const tilt = (end.x - shoulderX) / Math.max(0.14, torso);
        const targetX = Math.max(-0.74, Math.min(0.74, tilt * 0.92));

        const relH = (shoulderY - peakMinY) / Math.max(0.14, torso);
        const targetZ = Math.max(0.38, Math.min(0.95, 0.56 + relH * 0.42));

        const quality = Math.max(0.35, Math.min(1, 0.5 + this.energy * 0.32 + Math.min(0.18, downVel * 0.04)));
        const speedKph = Math.round(122 + this.energy * 24 + Math.min(10, downVel * 2.5));

        release = {
          targetX,
          targetZ,
          releaseQuality: quality,
          speedKph,
          side: currentSide,
        };
        this.energy = Math.max(0.22, this.energy * 0.45);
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
  compact = false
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

  if (!landmarks || landmarks.length < 27) return;

  ctx.save();
  ctx.strokeStyle = accentColor;
  ctx.lineWidth = compact ? 2 : 3.2;
  ctx.globalAlpha = 0.88;
  ctx.lineCap = 'round';

  for (const [aIdx, bIdx] of SKELETON_EDGES) {
    const a = landmarks[aIdx];
    const b = landmarks[bIdx];
    if ((a.visibility ?? 0) < 0.28 || (b.visibility ?? 0) < 0.28) continue;
    ctx.beginPath();
    ctx.moveTo((1 - a.x) * w, a.y * h);
    ctx.lineTo((1 - b.x) * w, b.y * h);
    ctx.stroke();
  }

  const jointIds = [
    LM_NOSE,
    LM_L_SHOULDER,
    LM_R_SHOULDER,
    LM_L_ELBOW,
    LM_R_ELBOW,
    LM_L_WRIST,
    LM_R_WRIST,
    LM_L_HIP,
    LM_R_HIP,
    LM_L_KNEE,
    LM_R_KNEE,
  ];
  for (const id of jointIds) {
    const pt = landmarks[id];
    if ((pt.visibility ?? 0) < 0.28) continue;
    const isWrist = id === LM_L_WRIST || id === LM_R_WRIST;
    ctx.fillStyle = isWrist ? '#FFC20F' : '#FFFFFF';
    ctx.beginPath();
    ctx.arc(
      (1 - pt.x) * w,
      pt.y * h,
      isWrist ? (compact ? 3.8 : 6.5) : compact ? 2.2 : 4.2,
      0,
      Math.PI * 2
    );
    ctx.fill();
  }
  ctx.restore();
}
