import { getShotDef } from './data';
import type {
  DeliverySpec,
  Difficulty,
  Handedness,
  LineBand,
  ShotZone,
} from './types';

export type TimingClass = 'EARLY' | 'PERFECT' | 'LATE' | 'MISSED';
export type ContactResult = 'HIT' | 'EDGE' | 'MISS';
export type TimingSeverity = 'sweet' | 'slight' | 'moderate' | 'extreme';

export interface TimingClassification {
  timingClass: TimingClass;
  severity: TimingSeverity;
  /** Signed ms offset relative to predicted contact (negative = early, positive = late). */
  timingOffsetMs: number;
  /** Normalized delta in [-1, 1] for physics & wagon-wheel angle shifts. */
  normalizedDelta: number;
}

export interface BallContactEvaluation {
  contactResult: ContactResult;
  zoneScore: number;
  reason:
    | 'clean'
    | 'early_contact'
    | 'late_contact'
    | 'early_edge'
    | 'late_edge'
    | 'wrong_line'
    | 'too_early'
    | 'past_contact';
}

export interface ShotExecutionDebugInfo {
  deliveryId: number;
  source: 'camera' | 'swipe' | 'button' | 'keyboard' | null;
  swingDetected: boolean;
  swingTimestampMs: number | null;
  predictedContactTimeMs: number | null;
  timingOffsetMs: number | null;
  timingClassification: TimingClass | null;
  shotExecuted: boolean;
  contactResult: ContactResult | null;
  contactReason: BallContactEvaluation['reason'] | null;
  shotLabel: string | null;
  swingDx?: number | null;
  shotAngleDeg?: number | null;
}

export const SWEET_SPOT_PROGRESS = 0.84;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function classifyLineForHand(x: number): LineBand {
  if (x >= 0.72) return 'wide_off';
  if (x >= 0.32) return 'outside_off';
  if (x >= 0.1) return 'off_stump';
  if (x >= -0.1) return 'middle';
  if (x >= -0.34) return 'leg_stump';
  return 'down_leg';
}

/**
 * Predicts the exact monotonic timestamp (ms) when the ball reaches the batter's
 * ideal contact point, matching the 84% visual timing marker.
 */
export function predictBallContactTimeMs(
  flightStartMs: number,
  flightDurationSec: number
): number {
  return flightStartMs + Math.max(0.25, flightDurationSec) * SWEET_SPOT_PROGRESS * 1000;
}

/**
 * Classifies a registered swing strictly into EARLY / PERFECT / LATE (or MISSED
 * only if no timing reference exists). Does NOT widen the PERFECT window —
 * early and late swings keep their true classification and still execute.
 */
export function classifySwingTiming(
  timingOffsetMs: number,
  difficulty: Difficulty,
  flightDurationSec = 1.0
): TimingClassification {
  const absMs = Math.abs(timingOffsetMs);
  // Balanced, responsive timing windows tuned for real mobile & camera framerates
  const perfectWinMs = difficulty === 'club' ? 140 : difficulty === 'pro' ? 110 : 80;
  const slightWinMs = difficulty === 'club' ? 285 : difficulty === 'pro' ? 240 : 195;
  const moderateWinMs = difficulty === 'club' ? 480 : difficulty === 'pro' ? 410 : 345;

  let severity: TimingSeverity;
  if (absMs <= perfectWinMs) severity = 'sweet';
  else if (absMs <= slightWinMs) severity = 'slight';
  else if (absMs <= moderateWinMs) severity = 'moderate';
  else severity = 'extreme';

  const timingClass: TimingClass =
    absMs <= perfectWinMs ? 'PERFECT' : timingOffsetMs < 0 ? 'EARLY' : 'LATE';

  // Normalize smoothly against half the flight duration so early/late differences stay expressive
  const scaleMs = Math.max(260, Math.min(540, flightDurationSec * 420));
  const normalizedDelta = clamp(timingOffsetMs / scaleMs, -1, 1);

  return {
    timingClass,
    severity,
    timingOffsetMs,
    normalizedDelta,
  };
}

/**
 * Evaluates spatial bat-to-ball compatibility (line, length, handedness).
 */
export function computeShotZoneScore(
  delivery: DeliverySpec,
  shotZone: ShotZone,
  handedness: Handedness
): number {
  const shot = getShotDef(shotZone);
  const rawX = delivery.bounceX + delivery.swingAmount * 0.42 + delivery.spinTurn * 0.36;
  const effectiveX = handedness === 'RHB' ? rawX : -rawX;
  const effectiveLine = classifyLineForHand(effectiveX);

  const lineMatch = shot.idealLines.includes(effectiveLine);
  const lengthMatch = shot.idealLengths.includes(delivery.lengthBand);
  let zoneScore = (lineMatch ? 0.55 : 0.14) + (lengthMatch ? 0.45 : 0.16);

  const oppositeSide =
    (shot.side === 'OFF' && (effectiveLine === 'leg_stump' || effectiveLine === 'down_leg')) ||
    (shot.side === 'LEG' && (effectiveLine === 'outside_off' || effectiveLine === 'wide_off'));
  if (oppositeSide) zoneScore -= 0.32;
  if (shot.foot === 'BACK' && delivery.lengthBand === 'yorker') zoneScore -= 0.36;
  if (shot.foot === 'FRONT' && delivery.lengthBand === 'short' && delivery.bounceMult > 1.25) {
    zoneScore -= 0.28;
  }

  return clamp(zoneScore, 0, 1);
}

/**
 * Separates physical ball contact evaluation (HIT / EDGE / MISS) from swing detection
 * and timing classification.
 *
 * - Very early swings well before arrival can still MISS cleanly when the ball is too far away.
 * - Slightly/moderately early swings produce HIT or early EDGE contact.
 * - Slightly late swings produce late HIT or late EDGE contact.
 * - Swings after the ball has already passed the contact point return a genuine MISS
 *   (still executed with animation + debug log, never silently ignored).
 */
export function evaluateBallContact(
  delivery: DeliverySpec,
  shotZone: ShotZone,
  timingOffsetMs: number,
  handedness: Handedness,
  difficulty: Difficulty
): BallContactEvaluation {
  const zoneScore = computeShotZoneScore(delivery, shotZone, handedness);
  const isSpin = delivery.style === 'spin';

  const perfectWinMs = difficulty === 'club' ? 140 : difficulty === 'pro' ? 110 : 80;
  const cleanEarlyMs = (difficulty === 'club' ? 310 : difficulty === 'pro' ? 260 : 210) + (isSpin ? 40 : 0);
  const maxEarlyEdgeMs = (difficulty === 'club' ? 640 : difficulty === 'pro' ? 560 : 480) + (isSpin ? 80 : 0);

  const cleanLateMs = (difficulty === 'club' ? 240 : difficulty === 'pro' ? 195 : 150) + (isSpin ? 35 : 0);
  // Once the ball travels well past the stumps/contact point, it has genuinely passed
  const maxLateEdgeMs = (difficulty === 'club' ? 360 : difficulty === 'pro' ? 310 : 255) + (isSpin ? 65 : 0);

  if (timingOffsetMs > maxLateEdgeMs) {
    return { contactResult: 'MISS', zoneScore, reason: 'past_contact' };
  }

  if (timingOffsetMs < -maxEarlyEdgeMs) {
    return { contactResult: 'MISS', zoneScore, reason: 'too_early' };
  }

  // Only count as wrong-line miss on extreme opposite misses outside the sweet spot
  if (zoneScore <= 0.04 && Math.abs(timingOffsetMs) > slightEdgeGuard(difficulty)) {
    return { contactResult: 'MISS', zoneScore, reason: 'wrong_line' };
  }

  // Clean sweet-spot contact
  if (Math.abs(timingOffsetMs) <= perfectWinMs && zoneScore >= 0.16) {
    return { contactResult: 'HIT', zoneScore, reason: 'clean' };
  }

  // Early contact window
  if (timingOffsetMs < 0) {
    if (timingOffsetMs >= -cleanEarlyMs && zoneScore >= 0.20) {
      return { contactResult: 'HIT', zoneScore, reason: 'early_contact' };
    }
    return { contactResult: 'EDGE', zoneScore, reason: 'early_edge' };
  }

  // Late contact window
  if (timingOffsetMs <= cleanLateMs && zoneScore >= 0.20) {
    return { contactResult: 'HIT', zoneScore, reason: 'late_contact' };
  }
  return { contactResult: 'EDGE', zoneScore, reason: 'late_edge' };
}

function slightEdgeGuard(difficulty: Difficulty): number {
  return difficulty === 'club' ? 260 : difficulty === 'pro' ? 210 : 165;
}

export function createEmptyShotDebugInfo(deliveryId: number): ShotExecutionDebugInfo {
  return {
    deliveryId,
    source: null,
    swingDetected: false,
    swingTimestampMs: null,
    predictedContactTimeMs: null,
    timingOffsetMs: null,
    timingClassification: null,
    shotExecuted: false,
    contactResult: null,
    contactReason: null,
    shotLabel: null,
    swingDx: null,
    shotAngleDeg: null,
  };
}
