import {
  classifySwingTiming,
  computeShotZoneScore,
  evaluateBallContact,
  type ContactResult,
  type TimingClass,
} from './battingPipeline';
import { FIELD_PRESETS, getShotDef, getStadium } from './data';
import { DIFFICULTY_TUNING } from './difficulty';
import type {
  BowlerArchetype,
  BowlingSide,
  BowlingStyle,
  DeliveryKind,
  DeliverySpec,
  Difficulty,
  FieldPresetId,
  Handedness,
  LengthBand,
  LineBand,
  ShotOutcome,
  ShotZone,
  StadiumId,
  TimingRating,
} from './types';

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function rand(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

function pick<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

export function classifyLine(x: number): LineBand {
  if (x >= 0.72) return 'wide_off';
  if (x >= 0.32) return 'outside_off';
  if (x >= 0.1) return 'off_stump';
  if (x >= -0.1) return 'middle';
  if (x >= -0.34) return 'leg_stump';
  return 'down_leg';
}

export function classifyLength(z: number): LengthBand {
  if (z >= 0.88) return 'yorker';
  if (z >= 0.74) return 'full';
  if (z >= 0.52) return 'good';
  return 'short';
}

export function generateDelivery(
  stadiumId: StadiumId,
  difficulty: Difficulty,
  filter: 'mixed' | 'fast' | 'spin' | 'yorker' = 'mixed',
  allowWide = true,
  bowlerArchetype?: BowlerArchetype
): DeliverySpec {
  const tuning = DIFFICULTY_TUNING[difficulty];
  const stadium = getStadium(stadiumId);
  let pool: DeliveryKind[];
  if (bowlerArchetype === 'express') {
    pool = ['fast', 'fast', 'inswing', 'outswing', 'bouncer', 'yorker'];
  } else if (bowlerArchetype === 'medium') {
    pool = ['inswing', 'outswing', 'fast', 'full_toss', 'yorker'];
  } else if (bowlerArchetype === 'off_spin') {
    pool = ['off_spin', 'off_spin', 'off_spin', 'googly', 'full_toss'];
  } else if (bowlerArchetype === 'leg_spin') {
    pool = ['leg_spin', 'leg_spin', 'googly', 'googly'];
  } else if (filter === 'fast') {
    pool = ['fast', 'inswing', 'outswing', 'bouncer', 'yorker', 'full_toss'];
  } else if (filter === 'spin') {
    pool = ['off_spin', 'leg_spin', 'googly'];
  } else if (filter === 'yorker') {
    pool = ['yorker', 'yorker', 'inswing', 'outswing', 'bouncer'];
  } else {
    pool = ['fast', 'inswing', 'outswing', 'bouncer', 'yorker', 'full_toss', 'off_spin', 'leg_spin', 'googly'];
  }

  // Harder bowlers bowl fewer gift full tosses in open play
  let kind = pick(pool);
  if (kind === 'full_toss' && filter === 'mixed' && Math.random() < tuning.tightLengthBias) {
    kind = Math.random() < 0.45 ? 'yorker' : Math.random() < 0.5 ? 'inswing' : 'outswing';
  }
  const side: BowlingSide = Math.random() < 0.76 ? 'over' : 'around';

  const isSpin = kind === 'off_spin' || kind === 'leg_spin' || kind === 'googly';
  const style: BowlingStyle = isSpin ? 'spin' : 'fast';

  const isMedium = bowlerArchetype === 'medium';
  const speedRange = isSpin
    ? tuning.spinSpeedRange
    : isMedium
      ? tuning.mediumSpeedRange
      : tuning.fastSpeedRange;
  let speedKph = Math.round(rand(speedRange[0], speedRange[1]));

  let bounceX = rand(-0.36, 0.52);
  let bounceZ = rand(0.62, 0.8);
  let swingAmount = 0;
  let spinTurn = 0;
  let bounceMult = stadium.bounceFactor;
  let label = isMedium ? 'Medium Pace' : 'Good Length';
  let color = '#78FF06';
  let isWide = false;

  switch (kind) {
    case 'fast':
      label = 'Seam Up';
      bounceX = rand(-0.28, 0.45);
      bounceZ = rand(0.58, 0.78);
      swingAmount = rand(-0.08, 0.08) * stadium.swingFactor;
      color = '#78FF06';
      break;
    case 'inswing':
      label = 'Inswing';
      bounceX = rand(0.18, 0.62);
      bounceZ = rand(0.68, 0.84);
      swingAmount = -rand(0.28, 0.46) * stadium.swingFactor;
      color = '#F59E0B';
      break;
    case 'outswing':
      label = 'Outswing';
      bounceX = rand(-0.18, 0.35);
      bounceZ = rand(0.68, 0.83);
      swingAmount = rand(0.28, 0.48) * stadium.swingFactor;
      color = '#F59E0B';
      break;
    case 'bouncer':
      label = 'Bouncer';
      speedKph = Math.round(speedKph * 1.08);
      bounceX = rand(-0.32, 0.32);
      bounceZ = rand(0.36, 0.51);
      bounceMult = stadium.bounceFactor * 1.48;
      color = '#FF5722';
      break;
    case 'yorker':
      label = 'Yorker';
      speedKph = Math.round(speedKph * 1.05);
      bounceX = rand(-0.24, 0.28);
      bounceZ = rand(0.89, 0.96);
      bounceMult = stadium.bounceFactor * 0.58;
      color = '#FFC20F';
      break;
    case 'full_toss':
      label = 'Full Toss';
      speedKph = Math.round(speedKph * 0.96);
      bounceX = rand(-0.3, 0.42);
      bounceZ = 0.98;
      bounceMult = 0.65;
      color = '#78FF06';
      break;
    case 'off_spin':
      label = 'Off-Break';
      bounceX = rand(0.14, 0.62);
      bounceZ = rand(0.66, 0.82);
      spinTurn = -rand(0.28, 0.52) * stadium.spinFactor;
      bounceMult = stadium.bounceFactor * 0.94;
      color = '#38BDF8';
      break;
    case 'leg_spin':
      label = 'Leg-Break';
      bounceX = rand(-0.42, 0.14);
      bounceZ = rand(0.65, 0.81);
      spinTurn = rand(0.30, 0.56) * stadium.spinFactor;
      bounceMult = stadium.bounceFactor * 0.98;
      color = '#38BDF8';
      break;
    case 'googly':
      label = 'Googly';
      bounceX = rand(0.08, 0.46);
      bounceZ = rand(0.67, 0.82);
      spinTurn = -rand(0.36, 0.58) * stadium.spinFactor;
      bounceMult = stadium.bounceFactor * 0.96;
      color = '#A855F7';
      break;
  }

  // Occasional realistic slower cutter on medium pacers
  if (isMedium && kind === 'fast' && Math.random() < 0.45) {
    label = 'Slower Cutter';
    speedKph = Math.round(speedKph * 0.86);
    spinTurn = rand(-0.22, 0.22) * stadium.spinFactor;
    color = '#38BDF8';
  }

  // Scale lateral swing & spin turn smoothly by difficulty
  swingAmount *= tuning.movementMult;
  spinTurn *= tuning.movementMult;

  // Realistic stray wide or overstep no-ball deliveries scaled by bowler discipline
  let isNoBall = false;
  if (allowWide && filter !== 'yorker' && Math.random() < tuning.wideChance) {
    isWide = true;
    const goOff = Math.random() < 0.7;
    bounceX = goOff ? rand(0.79, 0.92) : -rand(0.74, 0.88);
    label = goOff ? 'Wide Outside Off' : 'Down Leg Wide';
    color = '#94A3B8';
  } else if (
    allowWide &&
    Math.random() < (style === 'fast' ? tuning.noBallFastChance : tuning.noBallSpinChance)
  ) {
    isNoBall = true;
    label = `${label} (No-Ball)`;
    color = '#F43F5E';
  }

  const endX = bounceX + swingAmount * 0.45 + spinTurn * 0.42;
  const targetHitStumps =
    !isWide && Math.abs(endX) <= 0.16 && bounceZ >= 0.58 && bounceZ <= 0.96;

  return {
    kind,
    label,
    style,
    side,
    speedKph,
    bounceX,
    bounceZ,
    lineBand: classifyLine(bounceX),
    lengthBand: classifyLength(bounceZ),
    swingAmount,
    spinTurn,
    bounceMult,
    color,
    isWide,
    isNoBall,
    targetHitStumps,
  };
}

export function buildPlayerDelivery(
  stadiumId: StadiumId,
  side: BowlingSide,
  style: BowlingStyle,
  kind: DeliveryKind,
  targetX: number, // -0.9..0.9 (RHB perspective)
  targetZ: number, // 0.35..0.96
  releaseQuality: number // 0..1 (1 = peak release point)
): DeliverySpec {
  const stadium = getStadium(stadiumId);
  const spread = (1 - releaseQuality) * 0.22;
  const bounceX = clamp(targetX + rand(-spread, spread), -0.94, 0.94);
  const bounceZ = clamp(targetZ + rand(-spread * 0.65, spread * 0.65), 0.34, 0.97);

  const isSpin = style === 'spin';
  let speedKph = isSpin
    ? Math.round(78 + releaseQuality * 18)
    : Math.round(118 + releaseQuality * 32);

  let swingAmount = 0;
  let spinTurn = 0;
  let bounceMult = stadium.bounceFactor;
  let label = isSpin ? 'Off-Break' : 'Seam Up';
  let color = isSpin ? '#38BDF8' : '#78FF06';

  if (kind === 'inswing') {
    swingAmount = -0.38 * releaseQuality * stadium.swingFactor;
    label = 'Inswing';
    color = '#F59E0B';
  } else if (kind === 'outswing') {
    swingAmount = 0.38 * releaseQuality * stadium.swingFactor;
    label = 'Outswing';
    color = '#F59E0B';
  } else if (kind === 'bouncer') {
    speedKph = Math.round(126 + releaseQuality * 28);
    bounceMult = stadium.bounceFactor * 1.48;
    label = 'Bouncer';
    color = '#FF5722';
  } else if (kind === 'yorker') {
    bounceMult = stadium.bounceFactor * 0.6;
    label = 'Yorker';
    color = '#FFC20F';
  } else if (kind === 'off_spin') {
    spinTurn = -0.44 * releaseQuality * stadium.spinFactor;
    label = 'Off-Break';
    color = '#38BDF8';
  } else if (kind === 'leg_spin') {
    spinTurn = 0.46 * releaseQuality * stadium.spinFactor;
    label = 'Leg-Break';
    color = '#38BDF8';
  } else if (kind === 'googly') {
    spinTurn = -0.50 * releaseQuality * stadium.spinFactor;
    label = 'Googly';
    color = '#A855F7';
  }

  const isWide = Math.abs(bounceX) > 0.72 || (releaseQuality < 0.25 && Math.abs(bounceX) > 0.56);
  const isNoBall = !isWide && releaseQuality < 0.17;
  const endX = bounceX + swingAmount * 0.45 + spinTurn * 0.42;
  const targetHitStumps =
    !isWide && Math.abs(endX) <= 0.18 && bounceZ >= 0.56 && bounceZ <= 0.96;

  return {
    kind,
    label: isNoBall ? `${label} (No-Ball)` : label,
    style,
    side,
    speedKph,
    bounceX,
    bounceZ,
    lineBand: classifyLine(bounceX),
    lengthBand: classifyLength(bounceZ),
    swingAmount,
    spinTurn,
    bounceMult,
    color: isNoBall ? '#F43F5E' : color,
    isWide,
    isNoBall,
    targetHitStumps,
  };
}

function lineRelativeToHandedness(x: number, handedness: Handedness): number {
  return handedness === 'RHB' ? x : -x;
}

const FOUR_LINES = [
  'Pierces the infield gap and races to the rope!',
  'Timed off the sweet spot — crisp boundary!',
  'Classic stroke through the carpet for four!',
  'No fielder even moved. Pure timing!',
];

const SIX_LINES = [
  'Launched deep into the stands — massive six!',
  'Middle of the willow! Clears the rope with ease!',
  'What a strike! Into the upper tier!',
  'High, handsome, and way over the boundary!',
];

const DOT_LINES = [
  'Straight to the fielder. No run taken.',
  'Solid defense on the front foot.',
  'Tight bowling, dot ball builds pressure.',
  'Collected cleanly inside the ring.',
];

const WICKET_BOWLED_LINES = [
  'Timber! Sends the off stump cartwheeling!',
  'Right through the gate! Clean bowled!',
  'Unplayable delivery rattles the woodwork!',
];

const WICKET_CAUGHT_LINES = [
  'Slices high in the air — safely held in the deep!',
  'Mistimed the loft and finds the fielder!',
  'Caught! Great awareness under the high ball!',
];

export interface ShotEvaluationTimingOptions {
  /** Signed ms offset relative to predicted contact (negative = early, positive = late). */
  timingOffsetMs?: number;
  flightDurationSec?: number;
  isFreeHit?: boolean;
}

export function evaluateShot(
  delivery: DeliverySpec,
  shotZone: ShotZone | null,
  timingDelta: number, // -1 (very early) .. 0 (perfect) .. +1 (very late)
  lofted: boolean,
  stadiumId: StadiumId,
  handedness: Handedness,
  difficulty: Difficulty,
  fieldPreset: FieldPresetId,
  powerScale = 1.0,
  timingOptions?: ShotEvaluationTimingOptions
): ShotOutcome {
  // Safety lock: a defensive block/push can never be lofted
  const effectiveLoft = powerScale <= 0.78 ? false : lofted;
  const outcome = evaluateShotCore(
    delivery,
    shotZone,
    timingDelta,
    effectiveLoft,
    stadiumId,
    handedness,
    difficulty,
    fieldPreset,
    powerScale,
    timingOptions
  );

  // Enforce authentic No-Ball cricket laws: cannot be Bowled/LBW/Caught off a No-Ball, +1 extra run added, Free Hit next
  if (delivery.isNoBall) {
    return {
      ...outcome,
      runs: outcome.runs + 1,
      isWide: false,
      isNoBall: true,
      dismissal: null,
      commentary:
        outcome.dismissal !== null
          ? `No-Ball! Batter survives ${outcome.dismissal.toLowerCase()} — +1 extra & FREE HIT next!`
          : `No-Ball! ${outcome.runs > 0 ? `+${outcome.runs} off bat + 1 extra` : '+1 extra'} · FREE HIT next!`,
    };
  }

  // Enforce authentic Free Hit cricket laws: batter cannot be bowled/caught/LBW on a Free Hit
  if (timingOptions?.isFreeHit) {
    if (outcome.dismissal !== null) {
      return {
        ...outcome,
        isFreeHit: true,
        dismissal: null,
        commentary: `Free Hit! Saved from ${outcome.dismissal.toLowerCase()}!`,
      };
    }
    return { ...outcome, isFreeHit: true };
  }

  return outcome;
}

function evaluateShotCore(
  delivery: DeliverySpec,
  shotZone: ShotZone | null,
  timingDelta: number,
  lofted: boolean,
  stadiumId: StadiumId,
  handedness: Handedness,
  difficulty: Difficulty,
  fieldPreset: FieldPresetId,
  powerScale = 1.0,
  timingOptions?: ShotEvaluationTimingOptions
): ShotOutcome {
  const tuning = DIFFICULTY_TUNING[difficulty];
  const stadium = getStadium(stadiumId);
  const effectiveX = lineRelativeToHandedness(
    delivery.bounceX + delivery.swingAmount * 0.42 + delivery.spinTurn * 0.36,
    handedness
  );
  const mirrorSign = handedness === 'RHB' ? 1 : -1;

  // Player left the ball / didn't swing
  if (shotZone === null) {
    if (delivery.isWide) {
      return {
        runs: 1,
        isFour: false,
        isSix: false,
        isWide: true,
        dismissal: null,
        shotZone: null,
        shotLabel: 'Leave',
        lofted: false,
        timing: 'MISSED',
        timingDelta: 0,
        exitSpeedKph: 0,
        distanceM: 0,
        radarAngle: 0,
        radarDistFrac: 0.12,
        loftHeight: 0,
        commentary: 'Wide called! Extra run added to the total.',
        ballLabel: delivery.label,
        timingClass: 'MISSED',
        contactResult: 'MISS',
      };
    }

    const bowledChance = tuning.stumpOutLeaveChance;
    if (delivery.targetHitStumps && Math.random() < bowledChance) {
      return {
        runs: 0,
        isFour: false,
        isSix: false,
        isWide: false,
        dismissal: 'BOWLED',
        shotZone: null,
        shotLabel: 'No Shot',
        lofted: false,
        timing: 'MISSED',
        timingDelta: 1,
        exitSpeedKph: 0,
        distanceM: 0,
        radarAngle: 0,
        radarDistFrac: 0.05,
        loftHeight: 0,
        commentary: pick(WICKET_BOWLED_LINES),
        ballLabel: delivery.label,
        timingClass: 'MISSED',
        contactResult: 'MISS',
      };
    }

    return {
      runs: 0,
      isFour: false,
      isSix: false,
      isWide: false,
      dismissal: null,
      shotZone: null,
      shotLabel: 'Leave',
      lofted: false,
      timing: 'MISSED',
      timingDelta: 0,
      exitSpeedKph: 0,
      distanceM: 0,
      radarAngle: 0,
      radarDistFrac: 0.08,
      loftHeight: 0,
      commentary: 'Left alone safely outside the stumps.',
      ballLabel: delivery.label,
      timingClass: 'MISSED',
      contactResult: 'MISS',
    };
  }

  const shot = getShotDef(shotZone);
  const flightDurationSec = timingOptions?.flightDurationSec ?? 1.0;
  const derivedOffsetMs =
    typeof timingOptions?.timingOffsetMs === 'number'
      ? timingOptions.timingOffsetMs
      : timingDelta * Math.max(260, Math.min(540, flightDurationSec * 420));

  const timingEval = classifySwingTiming(derivedOffsetMs, difficulty, flightDurationSec);
  const contactEval = evaluateBallContact(
    delivery,
    shotZone,
    derivedOffsetMs,
    handedness,
    difficulty
  );

  const effectiveDelta =
    typeof timingOptions?.timingOffsetMs === 'number'
      ? timingEval.normalizedDelta
      : timingDelta;
  const zoneScore = contactEval.zoneScore;
  const timingClass: TimingClass = timingEval.timingClass;
  const contactResult: ContactResult = contactEval.contactResult;
  const roundedOffsetMs = Math.round(derivedOffsetMs);

  // Genuine miss only when the ball is physically unreachable (far too early, past contact, or wrong line)
  if (contactResult === 'MISS') {
    if (delivery.isWide) {
      return {
        runs: 1,
        isFour: false,
        isSix: false,
        isWide: true,
        dismissal: null,
        shotZone,
        shotLabel: shot.label,
        lofted,
        timing: 'MISSED',
        timingDelta: effectiveDelta,
        exitSpeedKph: 0,
        distanceM: 0,
        radarAngle: shot.baseAngle * mirrorSign,
        radarDistFrac: 0.12,
        loftHeight: 0,
        commentary: 'Swing and a miss, but the umpire stretches wide!',
        ballLabel: delivery.label,
        timingClass,
        contactResult: 'MISS',
        timingOffsetMs: roundedOffsetMs,
      };
    }

    // Missing a shot is normally a dot ball (beaten) — only get bowled/LBW when dead on stumps by fair difficulty odds
    const stumpOutChance = tuning.stumpOutMissChance;
    const hitStumps = delivery.targetHitStumps && Math.random() < stumpOutChance;
    const missCommentary = hitStumps
      ? pick(WICKET_BOWLED_LINES)
      : contactEval.reason === 'wrong_line'
        ? `Beaten past the edge by the ${delivery.label.toLowerCase()} — dot ball!`
        : contactEval.reason === 'too_early'
          ? 'Swung slightly early — collected cleanly by the keeper.'
          : 'Just beaten for pace — keeper gathers safely.';
    return {
      runs: 0,
      isFour: false,
      isSix: false,
      isWide: false,
      dismissal: hitStumps ? (Math.random() < 0.78 ? 'BOWLED' : 'LBW') : null,
      shotZone,
      shotLabel: shot.label,
      lofted,
      timing: contactEval.reason === 'wrong_line' ? 'WRONG SHOT' : 'MISSED',
      timingDelta: effectiveDelta,
      exitSpeedKph: 0,
      distanceM: 0,
      radarAngle: shot.baseAngle * mirrorSign,
      radarDistFrac: 0.05,
      loftHeight: 0,
      commentary: missCommentary,
      ballLabel: delivery.label,
      timingClass,
      contactResult: 'MISS',
      timingOffsetMs: roundedOffsetMs,
    };
  }

  // Every HIT or EDGE shot preserves its honest timing classification (EARLY / PERFECT / LATE)
  const isEdge = contactResult === 'EDGE';
  const timing: TimingRating =
    timingClass === 'PERFECT'
      ? 'PERFECT'
      : timingEval.severity === 'slight'
        ? timingClass === 'EARLY'
          ? 'EARLY'
          : 'LATE'
        : timingClass === 'EARLY'
          ? 'VERY EARLY'
          : 'VERY LATE';

  // Quality score combining timing + zone fit + contact type + swing power
  const timingScore =
    timingClass === 'PERFECT'
      ? 1.0
      : timingEval.severity === 'slight'
        ? 0.78
        : timingEval.severity === 'moderate'
          ? 0.48
          : 0.30;
  const clampedPower = clamp(powerScale, 0.6, 1.15);
  const contactPenalty = isEdge ? 0.62 : 1.0;
  // Power shapes exit speed without inflating mistimed swings into automatic sweet-spot sixes
  const quality = clamp(
    (timingScore * 0.72 + clamp(zoneScore, 0.25, 1) * 0.28) *
      contactPenalty *
      clamp(0.74 + clampedPower * 0.26, 0.85, 1.05),
    0.25,
    1.0
  );

  // Direction shifts moderately based on early/late timing without inverting the chosen shot side
  const timingAngleShift = effectiveDelta * 26 * (shot.side === 'LEG' ? -1 : 1);
  const rawAngle = clamp(shot.baseAngle + timingAngleShift + rand(-6, 6), -150, 150);
  const radarAngle = rawAngle * mirrorSign;

  // Check fielder proximity & lofted catch risk
  const fielders = FIELD_PRESETS[fieldPreset].fielders;
  let nearestFielder = fielders[0];
  let minAngularDiff = 999;
  for (const f of fielders) {
    const fAngle = f.angle * mirrorSign;
    let diff = Math.abs(radarAngle - fAngle);
    if (diff > 180) diff = 360 - diff;
    if (diff < minAngularDiff) {
      minAngularDiff = diff;
      nearestFielder = f;
    }
  }

  const withContactMeta = (res: ShotOutcome): ShotOutcome => ({
    ...res,
    timingDelta: effectiveDelta,
    timingClass,
    contactResult,
    timingOffsetMs: roundedOffsetMs,
  });

  // Slow controlled defensive push -> soft block / safe single inside ring (never a 4 or 6)
  if (!lofted && clampedPower <= 0.78) {
    const pushRuns = minAngularDiff > 28 && timing === 'PERFECT' ? 1 : 0;
    const blockAngle = shot.baseAngle * 0.45 * mirrorSign;
    return withContactMeta({
      runs: pushRuns,
      isFour: false,
      isSix: false,
      isWide: false,
      dismissal: null,
      shotZone,
      shotLabel: `${shot.label} · Defense`,
      lofted: false,
      timing,
      timingDelta: effectiveDelta,
      exitSpeedKph: Math.round(48 + quality * 26),
      distanceM: pushRuns > 0 ? 18 : 7,
      radarAngle: blockAngle,
      radarDistFrac: pushRuns > 0 ? 0.30 : 0.14,
      loftHeight: 0.04,
      commentary: isEdge
        ? timingClass === 'EARLY'
          ? 'Leading edge off the defensive push — drops harmlessly.'
          : 'Thick outside edge defending late — rolls away safely.'
        : pushRuns > 0
          ? 'Soft hands! Tucked into the gap for a calm single.'
          : 'Solid defensive block right under the eyes.',
      ballLabel: delivery.label,
    });
  }

  if (lofted) {
    // Difficulty-scaled loft risk/reward: sixes require timing + right shot + clearing the boundary fielder
    const isHittableBall =
      delivery.kind === 'full_toss' ||
      delivery.lengthBand === 'short' ||
      !delivery.targetHitStumps;
    const isHighThreatBall =
      !isHittableBall &&
      (delivery.lengthBand === 'yorker' ||
        Math.abs(delivery.swingAmount) + Math.abs(delivery.spinTurn) >= 0.42);
    const fielderThreatBonus = minAngularDiff < 14 ? 0.10 : minAngularDiff < 22 ? 0.04 : 0;

    const baseCatchChance =
      timing === 'PERFECT'
        ? zoneScore >= tuning.sixMinZoneScore
          ? tuning.catchPerfectGoodZone
          : tuning.catchPerfectBadZone
        : timing === 'EARLY' || timing === 'LATE'
          ? minAngularDiff < 20
            ? tuning.catchSlightInFielder
            : tuning.catchSlightInGap
          : isEdge
            ? tuning.catchEdge
            : tuning.catchExtreme;
    const catchChance = clamp(
      baseCatchChance + fielderThreatBonus + (isHighThreatBall ? 0.05 : 0),
      0.03,
      0.92
    );

    if (Math.random() < catchChance) {
      return withContactMeta({
        runs: 0,
        isFour: false,
        isSix: false,
        isWide: false,
        dismissal: 'CAUGHT',
        shotZone,
        shotLabel: `${shot.label} · Lofted`,
        lofted: true,
        timing,
        timingDelta: effectiveDelta,
        exitSpeedKph: Math.round(92 + quality * 36),
        distanceM: Math.round(48 + quality * 22),
        radarAngle,
        radarDistFrac: 0.72 + quality * 0.14,
        loftHeight: 0.88,
        caughtBy: nearestFielder.name,
        commentary: isEdge
          ? `Top edge ${timingClass === 'EARLY' ? 'swung early' : 'swung late'}... ${nearestFielder.name} takes it cleanly!`
          : `In the air... ${nearestFielder.name} settles underneath and takes it!`,
        ballLabel: delivery.label,
      });
    }

    const yorkerAllowed = delivery.lengthBand !== 'yorker' || tuning.sixAllowPerfectYorker;
    const sixEligible =
      !isEdge &&
      timing === 'PERFECT' &&
      clampedPower >= 0.94 &&
      yorkerAllowed &&
      zoneScore >= tuning.sixMinZoneScore &&
      quality >= tuning.sixMinQuality;

    const sixGapAdj = minAngularDiff > 24 ? 0.10 : minAngularDiff < 12 ? -0.14 : 0;
    const sixBallAdj = delivery.kind === 'full_toss' ? 0.14 : isHighThreatBall ? -0.14 : 0;
    const sixOdds = clamp(tuning.sixClearChance + sixGapAdj + sixBallAdj, 0.12, 0.94);

    if (sixEligible && Math.random() < sixOdds) {
      const dist = Math.round(72 + quality * 30 * stadium.outfieldSpeed * shot.powerMult * 0.95);
      return withContactMeta({
        runs: 6,
        isFour: false,
        isSix: true,
        isWide: false,
        dismissal: null,
        shotZone,
        shotLabel: `${shot.label} · Lofted`,
        lofted: true,
        timing,
        timingDelta: effectiveDelta,
        exitSpeedKph: Math.round(132 + quality * 32),
        distanceM: dist,
        radarAngle,
        radarDistFrac: 1.09,
        loftHeight: 0.95,
        commentary: `${pick(SIX_LINES)} (${dist}m)`,
        ballLabel: delivery.label,
      });
    }

    if (quality >= 0.56 && !isEdge) {
      const fourOdds = minAngularDiff > 22 ? 0.62 : minAngularDiff > 14 ? 0.36 : 0.18;
      const isFour =
        (timing === 'PERFECT' && minAngularDiff > tuning.gapBeatMinDeg) ||
        (quality >= 0.78 && Math.random() < fourOdds);
      return withContactMeta({
        runs: isFour ? 4 : minAngularDiff > 12 ? 2 : 1,
        isFour,
        isSix: false,
        isWide: false,
        dismissal: null,
        shotZone,
        shotLabel: `${shot.label} · Lofted`,
        lofted: true,
        timing,
        timingDelta: effectiveDelta,
        exitSpeedKph: Math.round(106 + quality * 24),
        distanceM: isFour ? Math.round(62 + rand(2, 6)) : Math.round(42 + rand(4, 14)),
        radarAngle,
        radarDistFrac: isFour ? 1.0 : 0.74,
        loftHeight: 0.62,
        commentary: isFour
          ? 'Clears the inner ring and bounces over the rope for four!'
          : 'Just short of the rope — great recovery from the deep.',
        ballLabel: delivery.label,
      });
    }

    return withContactMeta({
      runs: 1,
      isFour: false,
      isSix: false,
      isWide: false,
      dismissal: null,
      shotZone,
      shotLabel: `${shot.label} · Lofted`,
      lofted: true,
      timing,
      timingDelta: effectiveDelta,
      exitSpeedKph: Math.round(78 + quality * 24),
      distanceM: Math.round(28 + quality * 18),
      radarAngle,
      radarDistFrac: 0.48,
      loftHeight: 0.42,
      commentary: isEdge
        ? timingClass === 'EARLY'
          ? 'Mistimed early loft off the toe — lands short for a single.'
          : 'Sliced late off the edge — drops in safely for a single.'
        : 'Lofted off the toe of the bat — lands short for a single.',
      ballLabel: delivery.label,
    });
  }

  // Grounded shots (realistic carpet drives, gaps for 4, 1-2-3 when fielders cut off!)
  const exitSpeed = Math.round(
    (82 + quality * 56 * stadium.outfieldSpeed) *
      shot.powerMult *
      0.95 *
      clamp(0.65 + clampedPower * 0.35, 0.7, 1.04)
  );

  if (
    !isEdge &&
    ((timing === 'PERFECT' && zoneScore >= tuning.fourMinZoneScore) ||
      (tuning.fourAllowOffTiming &&
        (timing === 'EARLY' || timing === 'LATE') &&
        quality >= tuning.fourOffTimingMinQuality &&
        minAngularDiff > tuning.fourOffTimingMinGapDeg))
  ) {
    const gapBeat =
      minAngularDiff > tuning.gapBeatMinDeg ||
      (timing === 'PERFECT' && zoneScore >= 0.78 && minAngularDiff > tuning.gapBeatMinDeg - 4);
    if (gapBeat) {
      let fourAngle = radarAngle;
      if (minAngularDiff < 18) {
        const fAng = nearestFielder.angle * mirrorSign;
        const pushDir = radarAngle >= fAng ? 1 : -1;
        fourAngle = clamp(fAng + pushDir * 21, -148, 148);
      }
      return withContactMeta({
        runs: 4,
        isFour: true,
        isSix: false,
        isWide: false,
        dismissal: null,
        shotZone,
        shotLabel: `${shot.label} · Ground`,
        lofted: false,
        timing,
        timingDelta: effectiveDelta,
        exitSpeedKph: exitSpeed,
        distanceM: Math.round(64 + rand(2, 6)),
        radarAngle: fourAngle,
        radarDistFrac: 1.02,
        loftHeight: 0.12,
        commentary: pick(FOUR_LINES),
        ballLabel: delivery.label,
      });
    }
    return withContactMeta({
      runs: Math.random() < 0.45 ? 2 : minAngularDiff > 10 ? 3 : 1,
      isFour: false,
      isSix: false,
      isWide: false,
      dismissal: null,
      shotZone,
      shotLabel: `${shot.label} · Ground`,
      lofted: false,
      timing,
      timingDelta: effectiveDelta,
      exitSpeedKph: exitSpeed,
      distanceM: Math.round(44 + rand(4, 14)),
      radarAngle,
      radarDistFrac: 0.78,
      loftHeight: 0.10,
      commentary: `Crisp ground ${shot.label.toLowerCase()} cut off inside the rope!`,
      ballLabel: delivery.label,
    });
  }

  if (quality >= 0.55 && !isEdge) {
    const runs = minAngularDiff > 24 && Math.random() < 0.46 ? 2 : 1;
    return withContactMeta({
      runs,
      isFour: false,
      isSix: false,
      isWide: false,
      dismissal: null,
      shotZone,
      shotLabel: `${shot.label} · Ground`,
      lofted: false,
      timing,
      timingDelta: effectiveDelta,
      exitSpeedKph: exitSpeed,
      distanceM: Math.round(28 + quality * 28),
      radarAngle,
      radarDistFrac: runs === 2 ? 0.7 : 0.46,
      loftHeight: 0.09,
      commentary:
        runs === 2
          ? `Placed ${timingClass === 'EARLY' ? 'early' : 'late'} into the gap past ${nearestFielder.name} for two.`
          : `Worked ${timingClass === 'EARLY' ? 'early' : 'late'} past ${nearestFielder.name} for a single.`,
      ballLabel: delivery.label,
    });
  }

  // Soft edge / mistimed grounded stroke (always executed, never silently cancelled)
  // Keep edge deflection physically consistent with shot side (LEG glances fine-leg; OFF edges to slip/third-man)
  const lateEdgeAngle =
    shot.side === 'LEG'
      ? -124 * mirrorSign
      : shot.side === 'OFF'
        ? 128 * mirrorSign
        : clamp(radarAngle + (rawAngle >= 0 ? 34 : -34) * mirrorSign, -142, 142);

  const caughtSlip = isEdge && timingClass === 'LATE' && Math.random() < tuning.slipEdgeCatchChance;
  if (caughtSlip) {
    const catchAngle =
      shot.side === 'LEG'
        ? -132 * mirrorSign
        : shot.side === 'OFF'
          ? 138 * mirrorSign
          : clamp((rawAngle >= 0 ? 126 : -126) * mirrorSign, -145, 145);
    return withContactMeta({
      runs: 0,
      isFour: false,
      isSix: false,
      isWide: false,
      dismissal: 'CAUGHT',
      shotZone,
      shotLabel: shot.label,
      lofted: false,
      timing,
      timingDelta: effectiveDelta,
      exitSpeedKph: 68,
      distanceM: 12,
      radarAngle: catchAngle,
      radarDistFrac: 0.34,
      loftHeight: 0.25,
      caughtBy: 'Keeper',
      commentary:
        shot.side === 'LEG'
          ? `Glanced fine off a late swing! ${pick(WICKET_CAUGHT_LINES)}`
          : `Edged behind off a late swing! ${pick(WICKET_CAUGHT_LINES)}`,
      ballLabel: delivery.label,
    });
  }

  const edgeRuns = Math.random() < 0.38 ? 1 : 0;
  return withContactMeta({
    runs: edgeRuns,
    isFour: false,
    isSix: false,
    isWide: false,
    dismissal: null,
    shotZone,
    shotLabel: isEdge ? `${shot.label} · Edge` : shot.label,
    lofted: false,
    timing,
    timingDelta: effectiveDelta,
    exitSpeedKph: Math.max(48, Math.round(exitSpeed * (isEdge ? 0.78 : 1))),
    distanceM: Math.round(10 + quality * 18),
    radarAngle: isEdge && timingClass === 'LATE' ? lateEdgeAngle : radarAngle,
    radarDistFrac: edgeRuns > 0 ? 0.34 : 0.22,
    loftHeight: isEdge ? 0.16 : 0.07,
    commentary: isEdge
      ? timingClass === 'EARLY'
        ? edgeRuns > 0
          ? 'Leading edge off an early swing — squirts away for a single.'
          : 'Played early off the toe of the bat — dies short of the fielder.'
        : edgeRuns > 0
          ? shot.side === 'LEG'
            ? 'Glanced late off the pads/bat toward fine leg for a cheeky single.'
            : 'Late thick edge squeezed past slip for a cheeky single.'
          : 'Inside edge from a late swing — rolls safely near the pitch.'
      : pick(DOT_LINES),
    ballLabel: delivery.label,
  });
}

const BOT_SHOT_ZONES: ShotZone[] = [
  'front_off',
  'front_middle',
  'front_leg',
  'back_off',
  'back_middle',
  'back_leg',
];

function bellNoise3(): number {
  // Sum of 3 centered Uniform(-0.5, 0.5) => range [-1.5, +1.5], exact stdDev = 0.50
  return Math.random() + Math.random() + Math.random() - 1.5;
}

function selectBotShotZone(
  delivery: DeliverySpec,
  handedness: Handedness,
  difficulty: Difficulty,
  releaseQuality: number,
  movement: number
): ShotZone {
  const ranked = BOT_SHOT_ZONES
    .map((zone) => ({
      zone,
      score: computeShotZoneScore(delivery, zone, handedness),
    }))
    .sort((a, b) => b.score - a.score);

  const tuning = DIFFICULTY_TUNING[difficulty];
  // Only high-movement, top-quality deliveries occasionally induce a minor secondary-shot adjustment
  const threatMisreadChance = clamp(
    (movement >= 0.42 ? 0.08 : 0.02) +
      Math.max(0, releaseQuality - 0.72) * 0.16 -
      tuning.botThreatMisreadReduction,
    0.02,
    0.16
  );

  if (
    ranked.length > 1 &&
    ranked[1].score >= 0.42 &&
    Math.random() < threatMisreadChance
  ) {
    return ranked[1].zone;
  }

  return ranked[0].zone;
}

export function simulateBotShot(
  delivery: DeliverySpec,
  releaseQuality: number,
  stadiumId: StadiumId,
  difficulty: Difficulty,
  fieldPreset: FieldPresetId,
  handedness: Handedness = 'RHB'
): ShotOutcome {
  // Wides are usually left calmly; only narrow wides are occasionally chased
  if (delivery.isWide) {
    if (Math.abs(delivery.bounceX) < 0.84 && Math.random() < 0.10) {
      return evaluateShot(
        delivery,
        'front_off',
        0.55,
        false,
        stadiumId,
        handedness,
        difficulty,
        fieldPreset,
        0.92,
        { timingOffsetMs: 260, flightDurationSec: 0.95 }
      );
    }
    return evaluateShot(delivery, null, 0, false, stadiumId, handedness, difficulty, fieldPreset);
  }

  const movement = Math.abs(delivery.swingAmount) + Math.abs(delivery.spinTurn);
  const effectiveLine = classifyLine(
    lineRelativeToHandedness(
      delivery.bounceX + delivery.swingAmount * 0.42 + delivery.spinTurn * 0.36,
      handedness
    )
  );

  // Occasional authentic leave outside off when stumps are completely unthreatened
  if (
    !delivery.targetHitStumps &&
    effectiveLine === 'wide_off' &&
    (delivery.lengthBand === 'good' || delivery.lengthBand === 'short') &&
    Math.random() < 0.08
  ) {
    return evaluateShot(delivery, null, 0, false, stadiumId, handedness, difficulty, fieldPreset);
  }

  const q = clamp(releaseQuality, 0.05, 1.0);
  const shotZone = selectBotShotZone(delivery, handedness, difficulty, q, movement);

  // Evaluate genuine cricket quality of the delivery (punish loose balls, respect great ones)
  const isFullToss = delivery.kind === 'full_toss' || delivery.bounceZ >= 0.97;
  const isLooseDelivery =
    isFullToss ||
    q < 0.52 ||
    (!delivery.targetHitStumps &&
      (delivery.lengthBand === 'short' || effectiveLine === 'down_leg' || effectiveLine === 'wide_off'));
  const isPinpointThreat =
    !isFullToss &&
    q >= 0.78 &&
    (delivery.targetHitStumps ||
      delivery.kind === 'yorker' ||
      delivery.kind === 'googly' ||
      movement >= 0.40);

  const tuning = DIFFICULTY_TUNING[difficulty];
  // Respectful defense/tuck on genuine stump-targeting or good-length deliveries
  if (
    !isLooseDelivery &&
    (delivery.kind === 'yorker' || delivery.targetHitStumps || delivery.lengthBand === 'good') &&
    Math.random() < tuning.botDefenseChance
  ) {
    const defOffsetMs = bellNoise3() * 170;
    return evaluateShot(
      delivery,
      shotZone,
      clamp(defOffsetMs / 399, -0.8, 0.8),
      false,
      stadiumId,
      handedness,
      difficulty,
      fieldPreset,
      0.74,
      { timingOffsetMs: defOffsetMs, flightDurationSec: 0.95 }
    );
  }

  // Natural centered timing error scaled to difficulty contact windows & delivery threat
  const baseTimingScaleMs = tuning.botBaseTimingScaleMs;
  const ballDifficultyMult = isFullToss
    ? 0.56
    : isLooseDelivery
      ? 0.68
      : isPinpointThreat
        ? 1.15 + Math.max(0, q - 0.78) * 0.30 + (delivery.speedKph >= 142 ? 0.05 : 0)
        : 0.94 + q * 0.12;

  const maxSwingWindowMs = tuning.botMaxSwingWindowMs;
  let timingOffsetMs = clamp(
    bellNoise3() * baseTimingScaleMs * ballDifficultyMult,
    -maxSwingWindowMs,
    maxSwingWindowMs
  );

  // Realistic strike-rotation placement: play with soft hands for 1-2 instead of forcing every ball for 4
  const perfectWin = tuning.perfectWinMs;
  const isStrikeRotation =
    !isLooseDelivery && Math.abs(timingOffsetMs) <= perfectWin && Math.random() < tuning.botStrikeRotationChance;
  if (isStrikeRotation) {
    const sign = Math.random() < 0.5 ? -1 : 1;
    timingOffsetMs = sign * (perfectWin + 22 + Math.random() * 48);
  }

  const timingDelta = clamp(timingOffsetMs / 399, -0.95, 0.95);

  // Realistic cricket shot intent: punish full tosses & loose balls cleanly, play smart ground shots to good balls
  const loftProb = isFullToss
    ? Math.max(0.24, tuning.botLooseLoftProb)
    : isLooseDelivery
      ? tuning.botLooseLoftProb
      : isStrikeRotation
        ? 0
        : delivery.lengthBand === 'yorker'
          ? 0.03
          : isPinpointThreat
            ? 0.05
            : tuning.botGoodLoftProb;
  const lofted = Math.random() < loftProb;

  const powerScale = isLooseDelivery
    ? 0.98 + Math.random() * 0.10
    : isStrikeRotation
      ? 0.85 + Math.random() * 0.08
      : isPinpointThreat
        ? 0.86 + Math.random() * 0.09
        : 0.90 + Math.random() * 0.10;

  return evaluateShot(
    delivery,
    shotZone,
    timingDelta,
    lofted,
    stadiumId,
    handedness,
    difficulty,
    fieldPreset,
    powerScale,
    { timingOffsetMs, flightDurationSec: 0.95 }
  );
}
