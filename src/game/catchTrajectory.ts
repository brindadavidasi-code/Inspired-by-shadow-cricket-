import { FIELD_DIMENSIONS } from './field/fieldState';
import type { DeliverySpec, Handedness, ShotOutcome } from './types';

export type CatchType = 'keeper' | 'close' | 'outfield';

export interface CatchTrajectoryPlan {
  kind: CatchType;
  impactX: number;
  impactY: number;
  impactZ: number;
  targetX: number;
  targetY: number;
  targetZ: number;
  arcPeakY: number;
  /** Normalized `phaseProgress` (0..1) at which the catcher secures the ball cleanly. */
  catchMomentFrac: number;
}

function clampVal(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function lerpVal(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Computes a deterministic catch flight & interception plan strictly for `outcome.dismissal === 'CAUGHT'`.
 * Returns `null` for all non-catch deliveries (grounded shots, boundaries, drops, misses, Free Hits).
 */
export function getCatchTrajectoryPlan(
  outcome: ShotOutcome | null | undefined,
  delivery: DeliverySpec | null | undefined,
  _handedness?: Handedness
): CatchTrajectoryPlan | null {
  if (!outcome || outcome.dismissal !== 'CAUGHT') {
    return null;
  }

  const impactX = delivery ? clampVal(delivery.bounceX * 0.72, -0.85, 0.85) : 0;
  const impactZ = FIELD_DIMENSIONS.strikerCreaseZ - 0.25;
  const impactY = 0.78;
  const rad = (outcome.radarAngle * Math.PI) / 180;

  if (outcome.caughtBy === 'Keeper') {
    const isSpin = delivery?.style === 'spin';
    const keeperZ = isSpin
      ? FIELD_DIMENSIONS.pitchHalfLenM + 1.55
      : FIELD_DIMENSIONS.pitchHalfLenM + 3.45;
    // Lateral glove pocket offset behind/beside stumps so fine glances or outside edges stay realistic
    const targetX = clampVal(Math.sin(rad) * 1.18, -1.32, 1.32);
    const targetY = clampVal(0.88 + outcome.loftHeight * 1.12, 0.84, 1.46);
    const arcPeakY = Math.max(targetY + 0.16, 1.22);
    return {
      kind: 'keeper',
      impactX,
      impactY,
      impactZ,
      targetX,
      targetY,
      targetZ: keeperZ,
      arcPeakY,
      catchMomentFrac: 0.56,
    };
  }

  const rawR = Math.max(10, Math.min(56, outcome.radarDistFrac * 56));
  let targetX = Math.sin(rad) * rawR;
  let targetZ = FIELD_DIMENSIONS.strikerCreaseZ - Math.cos(rad) * rawR;
  const radDist = Math.hypot(targetX, targetZ);
  if (radDist > 56.5) {
    targetX = (targetX / radDist) * 56.5;
    targetZ = (targetZ / radDist) * 56.5;
  }

  const isCloseCatch = outcome.distanceM <= 26 || rawR <= 24;
  const kind: CatchType = isCloseCatch ? 'close' : 'outfield';
  const targetY = isCloseCatch ? 1.16 : 1.56;
  const catchMomentFrac = isCloseCatch ? 0.54 : 0.64;
  const arcPeakY = isCloseCatch
    ? Math.max(2.25, 1.55 + outcome.loftHeight * 2.8)
    : Math.max(4.4, 4.0 + outcome.loftHeight * 9.5);

  return {
    kind,
    impactX,
    impactY,
    impactZ,
    targetX,
    targetY,
    targetZ,
    arcPeakY,
    catchMomentFrac,
  };
}

export interface SampledCatchPosition {
  x: number;
  y: number;
  z: number;
  caughtHeld: boolean;
}

/**
 * Evaluates the exact aerial parabolic arc into the catcher's pocket height (`0..catchMomentFrac`),
 * then marks `caughtHeld = true` at the exact catch target (`catchMomentFrac..1`).
 */
export function sampleCatchFlightPosition(
  plan: CatchTrajectoryPlan,
  t: number
): SampledCatchPosition {
  const clampedT = clampVal(t, 0, 1);
  if (clampedT >= plan.catchMomentFrac) {
    return {
      x: plan.targetX,
      y: plan.targetY,
      z: plan.targetZ,
      caughtHeld: true,
    };
  }

  const u = clampVal(clampedT / Math.max(0.01, plan.catchMomentFrac), 0, 1);
  const x = lerpVal(plan.impactX, plan.targetX, u);
  const z = lerpVal(plan.impactZ, plan.targetZ, u);
  const midY = 0.5 * (plan.impactY + plan.targetY);
  const extraArc = Math.max(0.08, plan.arcPeakY - midY);
  const y = lerpVal(plan.impactY, plan.targetY, u) + 4 * u * (1 - u) * extraArc;

  return { x, y, z, caughtHeld: false };
}
