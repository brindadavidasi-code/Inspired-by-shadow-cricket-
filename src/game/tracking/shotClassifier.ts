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
 * bat plane, and contact-time estimation.
 */
export function classifyCricketShot(
  candidate: SwingEventCandidate,
  baseline: CalibrationBaseline | null,
  handedness: Handedness,
  deliveryCtx?: DeliveryContext | null
): DetectedSwing {
  const mirror = handedness === 'RHB' ? 1 : -1;
  const shoulderX = baseline?.shoulderMidX ?? candidate.shoulderMid.x;
  const shoulderY = baseline?.shoulderMidY ?? candidate.shoulderMid.y;

  const handOffset = candidate.endX - shoulderX;
  const blendedX = candidate.dx * 0.65 + handOffset * 0.45;
  const dirX = blendedX * mirror;
  const angleDeg = (Math.atan2(-candidate.dy, dirX) * 180) / Math.PI;

  const delivery = deliveryCtx?.delivery ?? null;
  const isShortBall = delivery?.lengthBand === 'short';
  const isFullOrYorker = delivery?.lengthBand === 'full' || delivery?.lengthBand === 'yorker';

  const highWristPath = Math.min(candidate.startY, candidate.endY) < shoulderY + candidate.torso * 0.34;
  // Blend physical high swing plane with genuine short-pitch ball context
  const isBackFoot =
    candidate.intent === 'defensive'
      ? false
      : highWristPath || (isShortBall && Math.abs(dirX) > 0.045 && candidate.dy < candidate.torso * 0.14);

  let zone: ShotZone;
  if (isBackFoot && !isFullOrYorker) {
    if (dirX > 0.048) zone = 'back_off';
    else if (dirX < -0.048) zone = 'back_leg';
    else zone = 'back_middle';
  } else {
    if (dirX > 0.048) zone = 'front_off';
    else if (dirX < -0.048) zone = 'front_leg';
    else zone = 'front_middle';
  }

  // Fallback stabilization when confidence is LOW (Section 6: deterministic safe fallback, never random miss)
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
      : candidate.intent === 'fast' || lofted
        ? 1.06
        : 0.96;
  if (candidate.trackingHealth === 'LOW') {
    powerScale *= 0.9;
  }

  // Estimate bat-ball contact moment (flight progress at predicted contact rather than trigger start frame)
  let timingDeltaOverride: number | undefined;
  if (deliveryCtx && deliveryCtx.flightDurationSec > 0.05) {
    const leadSec = Math.max(0, (candidate.estimatedContactAt - candidate.timestamp) / 1000);
    const contactProg = deliveryCtx.flightProgress + leadSec / deliveryCtx.flightDurationSec;
    timingDeltaOverride = Math.max(-1, Math.min(1, (contactProg - 0.84) / 0.34));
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
  };
}
