import type { Handedness, ShotZone } from '../types';
import type {
  CalibrationBaseline,
  DeliveryContext,
  DetectedSwing,
  ShotClass,
  SwingEventCandidate,
} from './types';

/**
 * Classifies a validated SwingEventCandidate into cricket shot zones & shot classes
 * using delivery context (line, length, bounce), handedness (RHB/LHB without double-flip),
 * live forward swing vector, and contact-time estimation.
 *
 * Key direction fixes:
 * - Weights the live strike velocity vector (candidate.dx * 0.86) over resting stance
 *   offset (handOffset * 0.14) so side-on stances and wind-ups never reverse shots.
 * - Supports optional invertX flag so players using non-mirrored cameras, rear cameras,
 *   or bowler-facing mental mapping can flip L<->R in one tap.
 * - Exposes swingDx, swingDy, and dirX for live DBG verification.
 */
export function classifyCricketShot(
  candidate: SwingEventCandidate,
  baseline: CalibrationBaseline | null,
  handedness: Handedness,
  deliveryCtx?: DeliveryContext | null,
  invertX = false
): DetectedSwing {
  const mirror = handedness === 'RHB' ? 1 : -1;
  const xFlip = invertX ? -1 : 1;
  const shoulderX = baseline?.shoulderMidX ?? candidate.shoulderMid.x;
  const shoulderY = baseline?.shoulderMidY ?? candidate.shoulderMid.y;

  const rawDx = candidate.dx * xFlip;
  const handOffset = (candidate.endX - shoulderX) * xFlip;
  // Rely primarily on actual strike direction rather than resting side-on stance position
  const blendedX = rawDx * 0.86 + handOffset * 0.14;
  const dirX = blendedX * mirror;
  const angleDeg = (Math.atan2(-candidate.dy, dirX) * 180) / Math.PI;

  const delivery = deliveryCtx?.delivery ?? null;
  const isShortBall = delivery?.lengthBand === 'short';
  const isFullOrYorker = delivery?.lengthBand === 'full' || delivery?.lengthBand === 'yorker';

  // High finish / horizontal cut-pull plane distinguishes back-foot shots from high-backlift drives
  const highFinish = candidate.endY < shoulderY + candidate.torso * 0.34;
  const flatOrUpwardPlane = candidate.dy <= candidate.torso * 0.16;
  const isBackFoot =
    candidate.intent === 'defensive'
      ? false
      : (highFinish && flatOrUpwardPlane && !isFullOrYorker) ||
        (isShortBall && Math.abs(dirX) > 0.038 && candidate.dy < candidate.torso * 0.18);

  const sideThreshold = 0.04;
  let zone: ShotZone;
  if (isBackFoot && !isFullOrYorker) {
    if (dirX > sideThreshold) zone = 'back_off';
    else if (dirX < -sideThreshold) zone = 'back_leg';
    else zone = 'back_middle';
  } else {
    if (dirX > sideThreshold) zone = 'front_off';
    else if (dirX < -sideThreshold) zone = 'front_leg';
    else zone = 'front_middle';
  }

  // Fallback stabilization when confidence is LOW: deterministic safe fallback, never random miss
  if (candidate.trackingHealth === 'LOW' && candidate.intent === 'defensive') {
    zone = 'front_middle';
  }

  const lofted = candidate.intent === 'lofted';

  let shotClass: ShotClass;
  if (lofted) {
    shotClass = 'lofted';
  } else if (candidate.intent === 'defensive') {
    shotClass = 'defensive';
  } else if (zone === 'back_off') {
    shotClass = 'cut';
  } else if (zone === 'back_leg') {
    shotClass = 'pull_hook';
  } else if (zone === 'front_off') {
    shotClass = 'off_drive';
  } else if (zone === 'front_leg') {
    shotClass = 'leg_flick';
  } else {
    shotClass = 'straight_drive';
  }

  // Scale shot power based on swing speed + deterministic low-confidence caution factor
  let powerScale =
    candidate.intent === 'defensive'
      ? 0.68
      : lofted
        ? 1.06
        : candidate.intent === 'fast'
          ? 1.00
          : 0.90;
  if (candidate.trackingHealth === 'LOW') {
    powerScale *= 0.9;
  }

  // Estimate bat-ball contact moment (actual ms-based timing evaluation runs in battingPipeline.ts)
  let timingDeltaOverride: number | undefined;
  if (deliveryCtx && deliveryCtx.flightDurationSec > 0.05) {
    const leadSec = Math.max(0, (candidate.estimatedContactAt - candidate.timestamp) / 1000);
    const contactProg = deliveryCtx.flightProgress + leadSec / deliveryCtx.flightDurationSec;
    timingDeltaOverride = Math.max(-1, Math.min(1, (contactProg - 0.84) / 0.48));
  }

  return {
    zone,
    shotClass,
    lofted,
    speed: candidate.normalizedSpeed,
    powerScale,
    angleDeg,
    timestamp: candidate.timestamp,
    estimatedContactAt: candidate.estimatedContactAt,
    confidence: candidate.confidence,
    trackingQuality: candidate.trackingHealth,
    deliveryId: candidate.deliveryId,
    timingDeltaOverride,
    swingDx: Math.round(rawDx * 1000) / 1000,
    swingDy: Math.round(candidate.dy * 1000) / 1000,
    dirX: Math.round(dirX * 1000) / 1000,
  };
}
