import { FIELD_PRESETS, getShotDef, getStadium } from './data';
import type {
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
  allowWide = true
): DeliverySpec {
  const stadium = getStadium(stadiumId);
  const diffMult = difficulty === 'legend' ? 1.09 : difficulty === 'pro' ? 1.0 : 0.91;

  let pool: DeliveryKind[];
  if (filter === 'fast') {
    pool = ['fast', 'inswing', 'outswing', 'bouncer', 'yorker', 'full_toss'];
  } else if (filter === 'spin') {
    pool = ['off_spin', 'leg_spin', 'googly'];
  } else if (filter === 'yorker') {
    pool = ['yorker', 'yorker', 'inswing', 'outswing', 'bouncer'];
  } else {
    pool = ['fast', 'inswing', 'outswing', 'bouncer', 'yorker', 'full_toss', 'off_spin', 'leg_spin', 'googly'];
  }

  const kind = pick(pool);
  const side: BowlingSide = Math.random() < 0.76 ? 'over' : 'around';

  const isSpin = kind === 'off_spin' || kind === 'leg_spin' || kind === 'googly';
  const style: BowlingStyle = isSpin ? 'spin' : 'fast';

  let speedKph = isSpin ? rand(82, 96) : rand(132, 148);
  speedKph = Math.round(speedKph * diffMult);

  let bounceX = rand(-0.36, 0.52);
  let bounceZ = rand(0.62, 0.8);
  let swingAmount = 0;
  let spinTurn = 0;
  let bounceMult = stadium.bounceFactor;
  let label = 'Good Length';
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
      speedKph = Math.round(rand(138, 152) * diffMult);
      bounceX = rand(-0.32, 0.32);
      bounceZ = rand(0.36, 0.51);
      bounceMult = stadium.bounceFactor * 1.48;
      color = '#FF5722';
      break;
    case 'yorker':
      label = 'Yorker';
      speedKph = Math.round(rand(136, 150) * diffMult);
      bounceX = rand(-0.24, 0.28);
      bounceZ = rand(0.89, 0.96);
      bounceMult = stadium.bounceFactor * 0.58;
      color = '#FFC20F';
      break;
    case 'full_toss':
      label = 'Full Toss';
      speedKph = Math.round(rand(122, 138) * diffMult);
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

  // Occasional stray wide or overstep no-ball delivery for realism
  let isNoBall = false;
  if (allowWide && filter !== 'yorker' && Math.random() < 0.055) {
    isWide = true;
    const goOff = Math.random() < 0.72;
    bounceX = goOff ? rand(0.79, 0.92) : -rand(0.74, 0.88);
    label = goOff ? 'Wide Outside Off' : 'Down Leg Wide';
    color = '#94A3B8';
  } else if (allowWide && style === 'fast' && Math.random() < 0.024) {
    isNoBall = true;
    label = `${label} (No-Ball)`;
    color = '#F43F5E';
  }

  const endX = bounceX + swingAmount * 0.45 + spinTurn * 0.42;
  const targetHitStumps = !isWide && Math.abs(endX) <= 0.24 && bounceZ >= 0.52;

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
  const targetHitStumps = !isWide && Math.abs(endX) <= 0.26 && bounceZ >= 0.52;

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

function getTimingBand(delta: number, difficulty: Difficulty): TimingRating {
  const abs = Math.abs(delta);
  const perfWin = difficulty === 'club' ? 0.2 : difficulty === 'pro' ? 0.145 : 0.105;
  const goodWin = difficulty === 'club' ? 0.42 : difficulty === 'pro' ? 0.34 : 0.26;
  const outerWin = difficulty === 'club' ? 0.68 : difficulty === 'pro' ? 0.56 : 0.46;

  if (abs <= perfWin) return 'PERFECT';
  if (abs <= goodWin) return delta < 0 ? 'EARLY' : 'LATE';
  if (abs <= outerWin) return delta < 0 ? 'VERY EARLY' : 'VERY LATE';
  return 'MISSED';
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

export function evaluateShot(
  delivery: DeliverySpec,
  shotZone: ShotZone | null,
  timingDelta: number, // -1 (very early) .. 0 (perfect) .. +1 (very late)
  lofted: boolean,
  stadiumId: StadiumId,
  handedness: Handedness,
  difficulty: Difficulty,
  fieldPreset: FieldPresetId,
  powerScale = 1.0
): ShotOutcome {
  const outcome = evaluateShotCore(
    delivery,
    shotZone,
    timingDelta,
    lofted,
    stadiumId,
    handedness,
    difficulty,
    fieldPreset,
    powerScale
  );

  // Enforce authentic No-Ball cricket laws: cannot be Bowled/LBW/Caught off a No-Ball, +1 extra run added
  if (delivery.isNoBall) {
    return {
      ...outcome,
      runs: outcome.runs + 1,
      isWide: false,
      isNoBall: true,
      dismissal: null,
      commentary:
        outcome.dismissal !== null
          ? `No-Ball! Batter survives ${outcome.dismissal.toLowerCase()} — +1 extra!`
          : `No-Ball! ${outcome.runs > 0 ? `+${outcome.runs} off bat + 1 extra!` : '+1 extra run!'}`,
    };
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
  powerScale = 1.0
): ShotOutcome {
  const stadium = getStadium(stadiumId);
  const effectiveX = lineRelativeToHandedness(
    delivery.bounceX + delivery.swingAmount * 0.42 + delivery.spinTurn * 0.36,
    handedness
  );
  const effectiveLine = classifyLine(effectiveX);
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
      };
    }

    if (delivery.targetHitStumps) {
      const bowled = Math.abs(effectiveX) < 0.21;
      return {
        runs: 0,
        isFour: false,
        isSix: false,
        isWide: false,
        dismissal: bowled ? 'BOWLED' : 'LBW',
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
        commentary: bowled ? pick(WICKET_BOWLED_LINES) : 'Trapped plumb in front! Umpire raises the finger.',
        ballLabel: delivery.label,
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
    };
  }

  const shot = getShotDef(shotZone);
  const rawTiming = getTimingBand(timingDelta, difficulty);

  // Check zone suitability (line + length)
  const lineMatch = shot.idealLines.includes(effectiveLine);
  const lengthMatch = shot.idealLengths.includes(delivery.lengthBand);
  let zoneScore = (lineMatch ? 0.55 : 0.12) + (lengthMatch ? 0.45 : 0.15);

  // Penalize clearly opposite-side shots (e.g., Cover Drive on Down Leg, Pull on Yorker)
  const oppositeSide =
    (shot.side === 'OFF' && (effectiveLine === 'leg_stump' || effectiveLine === 'down_leg')) ||
    (shot.side === 'LEG' && (effectiveLine === 'outside_off' || effectiveLine === 'wide_off'));
  if (oppositeSide) zoneScore -= 0.35;
  if (shot.foot === 'BACK' && delivery.lengthBand === 'yorker') zoneScore -= 0.4;
  if (shot.foot === 'FRONT' && delivery.lengthBand === 'short' && delivery.bounceMult > 1.25) zoneScore -= 0.3;

  // Graded contact: only extreme timing errors (|delta| > 0.88) or wild wrong-line swings whiff cleanly;
  // moderate mistimed early/late swings near the ball line grade down into weak/edge contact.
  const isExtremeMiss =
    (rawTiming === 'MISSED' && (Math.abs(timingDelta) > 0.88 || zoneScore <= 0.16)) ||
    zoneScore <= 0.05;

  if (isExtremeMiss) {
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
        timingDelta,
        exitSpeedKph: 0,
        distanceM: 0,
        radarAngle: shot.baseAngle * mirrorSign,
        radarDistFrac: 0.12,
        loftHeight: 0,
        commentary: 'Swing and a miss, but the umpire stretches wide!',
        ballLabel: delivery.label,
      };
    }

    const hitStumps = delivery.targetHitStumps && Math.random() < (difficulty === 'legend' ? 0.85 : 0.68);
    return {
      runs: 0,
      isFour: false,
      isSix: false,
      isWide: false,
      dismissal: hitStumps ? (Math.random() < 0.78 ? 'BOWLED' : 'LBW') : null,
      shotZone,
      shotLabel: shot.label,
      lofted,
      timing: zoneScore <= 0.05 ? 'WRONG SHOT' : 'MISSED',
      timingDelta,
      exitSpeedKph: 0,
      distanceM: 0,
      radarAngle: shot.baseAngle * mirrorSign,
      radarDistFrac: 0.05,
      loftHeight: 0,
      commentary: hitStumps
        ? pick(WICKET_BOWLED_LINES)
        : zoneScore <= 0.05
          ? `Wrong shot selection against the ${delivery.label.toLowerCase()} — beaten!`
          : `Beaten for pace! Swung ${timingDelta < 0 ? 'too early' : 'too late'}.`,
      ballLabel: delivery.label,
    };
  }

  // Moderate mistiming outside standard outerWin grades as VERY EARLY / VERY LATE weak contact
  const timing: TimingRating =
    rawTiming === 'MISSED' ? (timingDelta < 0 ? 'VERY EARLY' : 'VERY LATE') : rawTiming;
  const isWeakEdge = rawTiming === 'MISSED';

  // Quality score combining timing + zone fit + swing power
  const timingScore = isWeakEdge
    ? 0.24
    : timing === 'PERFECT'
      ? 1.0
      : timing === 'EARLY' || timing === 'LATE'
        ? 0.66
        : 0.34;
  const clampedPower = clamp(powerScale, 0.6, 1.15);
  const quality = clamp((timingScore * 0.68 + clamp(zoneScore, 0.2, 1) * 0.32) * Math.min(1.06, 0.4 + clampedPower * 0.6), 0.16, 1.0);

  // Direction shifts slightly based on early/late timing
  const timingAngleShift = timingDelta * 34 * (shot.side === 'LEG' ? -1 : 1);
  const rawAngle = clamp(shot.baseAngle + timingAngleShift + rand(-7, 7), -150, 150);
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

  // Slow controlled defensive push -> soft block / safe single inside ring
  if (!lofted && clampedPower <= 0.72) {
    const pushRuns = minAngularDiff > 26 && timing === 'PERFECT' ? 1 : 0;
    const blockAngle = shot.baseAngle * 0.45 * mirrorSign;
    return {
      runs: pushRuns,
      isFour: false,
      isSix: false,
      isWide: false,
      dismissal: null,
      shotZone,
      shotLabel: `${shot.label} · Defend`,
      lofted: false,
      timing,
      timingDelta,
      exitSpeedKph: Math.round(52 + quality * 28),
      distanceM: pushRuns > 0 ? 22 : 9,
      radarAngle: blockAngle,
      radarDistFrac: pushRuns > 0 ? 0.34 : 0.16,
      loftHeight: 0.05,
      commentary:
        pushRuns > 0
          ? 'Soft hands! Tucked into the gap for a calm single.'
          : 'Solid defensive block right under the eyes.',
      ballLabel: delivery.label,
    };
  }

  if (lofted) {
    // High reward for sweet-spot lofted power shots
    const catchChance =
      timing === 'PERFECT'
        ? zoneScore > 0.7 ? 0.02 : 0.14
        : timing === 'EARLY' || timing === 'LATE'
          ? minAngularDiff < 24 ? 0.44 : 0.18
          : 0.68;

    if (Math.random() < catchChance) {
      return {
        runs: 0,
        isFour: false,
        isSix: false,
        isWide: false,
        dismissal: 'CAUGHT',
        shotZone,
        shotLabel: `${shot.label} · Lofted`,
        lofted: true,
        timing,
        timingDelta,
        exitSpeedKph: Math.round(92 + quality * 36),
        distanceM: Math.round(48 + quality * 22),
        radarAngle,
        radarDistFrac: 0.72 + quality * 0.14,
        loftHeight: 0.88,
        caughtBy: nearestFielder.name,
        commentary: `In the air... ${nearestFielder.name} settles underneath and takes it!`,
        ballLabel: delivery.label,
      };
    }

    if (quality >= 0.78) {
      const dist = Math.round(74 + quality * 29 * stadium.outfieldSpeed * shot.powerMult * 0.94);
      return {
        runs: 6,
        isFour: false,
        isSix: true,
        isWide: false,
        dismissal: null,
        shotZone,
        shotLabel: `${shot.label} · Lofted`,
        lofted: true,
        timing,
        timingDelta,
        exitSpeedKph: Math.round(132 + quality * 32),
        distanceM: dist,
        radarAngle,
        radarDistFrac: 1.09,
        loftHeight: 0.95,
        commentary: `${pick(SIX_LINES)} (${dist}m)`,
        ballLabel: delivery.label,
      };
    }

    if (quality >= 0.52) {
      const isFour = minAngularDiff > 16 || Math.random() < 0.62;
      return {
        runs: isFour ? 4 : 2,
        isFour,
        isSix: false,
        isWide: false,
        dismissal: null,
        shotZone,
        shotLabel: `${shot.label} · Lofted`,
        lofted: true,
        timing,
        timingDelta,
        exitSpeedKph: Math.round(108 + quality * 26),
        distanceM: isFour ? Math.round(64 + rand(2, 6)) : Math.round(42 + rand(4, 14)),
        radarAngle,
        radarDistFrac: isFour ? 1.0 : 0.74,
        loftHeight: 0.68,
        commentary: isFour
          ? 'Clears the inner ring and bounces over the rope for four!'
          : 'Drops safely in the outfield gap — they hustle back for two.',
        ballLabel: delivery.label,
      };
    }

    return {
      runs: 1,
      isFour: false,
      isSix: false,
      isWide: false,
      dismissal: null,
      shotZone,
      shotLabel: `${shot.label} · Lofted`,
      lofted: true,
      timing,
      timingDelta,
      exitSpeedKph: Math.round(78 + quality * 24),
      distanceM: Math.round(28 + quality * 18),
      radarAngle,
      radarDistFrac: 0.48,
      loftHeight: 0.45,
      commentary: 'Lofted off the toe of the bat — lands short for a single.',
      ballLabel: delivery.label,
    };
  }

  // Grounded shots (safe, precision gap placement!)
  const exitSpeed = Math.round((86 + quality * 60 * stadium.outfieldSpeed) * shot.powerMult * 0.96 * clamp(0.65 + clampedPower * 0.35, 0.7, 1.06));

  if (timing === 'PERFECT' && zoneScore >= 0.6) {
    const gapBeat = minAngularDiff > 14 || quality >= 0.88;
    if (gapBeat) {
      let fourAngle = radarAngle;
      if (minAngularDiff < 18) {
        const fAng = nearestFielder.angle * mirrorSign;
        const pushDir = radarAngle >= fAng ? 1 : -1;
        fourAngle = clamp(fAng + pushDir * 21, -148, 148);
      }
      return {
        runs: 4,
        isFour: true,
        isSix: false,
        isWide: false,
        dismissal: null,
        shotZone,
        shotLabel: shot.label,
        lofted: false,
        timing,
        timingDelta,
        exitSpeedKph: exitSpeed,
        distanceM: Math.round(65 + rand(2, 7)),
        radarAngle: fourAngle,
        radarDistFrac: 1.02,
        loftHeight: 0.14,
        commentary: pick(FOUR_LINES),
        ballLabel: delivery.label,
      };
    }
    return {
      runs: Math.random() < 0.5 ? 2 : 3,
      isFour: false,
      isSix: false,
      isWide: false,
      dismissal: null,
      shotZone,
      shotLabel: shot.label,
      lofted: false,
      timing,
      timingDelta,
      exitSpeedKph: exitSpeed,
      distanceM: Math.round(48 + rand(4, 12)),
      radarAngle,
      radarDistFrac: 0.82,
      loftHeight: 0.12,
      commentary: `Crisp ${shot.label.toLowerCase()} stopped right near the boundary rope!`,
      ballLabel: delivery.label,
    };
  }

  if (quality >= 0.55) {
    const runs = minAngularDiff > 24 && Math.random() < 0.46 ? 2 : 1;
    return {
      runs,
      isFour: false,
      isSix: false,
      isWide: false,
      dismissal: null,
      shotZone,
      shotLabel: shot.label,
      lofted: false,
      timing,
      timingDelta,
      exitSpeedKph: exitSpeed,
      distanceM: Math.round(28 + quality * 28),
      radarAngle,
      radarDistFrac: runs === 2 ? 0.7 : 0.46,
      loftHeight: 0.09,
      commentary:
        runs === 2
          ? `Placed into the space past ${nearestFielder.name} for a comfortable double.`
          : `Worked away past ${nearestFielder.name} for a quick single.`,
      ballLabel: delivery.label,
    };
  }

  // Soft edge / mistimed grounded stroke
  const caughtSlip = timing === 'VERY LATE' && Math.random() < 0.22;
  if (caughtSlip) {
    return {
      runs: 0,
      isFour: false,
      isSix: false,
      isWide: false,
      dismissal: 'CAUGHT',
      shotZone,
      shotLabel: shot.label,
      lofted: false,
      timing,
      timingDelta,
      exitSpeedKph: 68,
      distanceM: 12,
      radarAngle: 138 * mirrorSign,
      radarDistFrac: 0.34,
      loftHeight: 0.25,
      caughtBy: 'Keeper',
      commentary: pick(WICKET_CAUGHT_LINES),
      ballLabel: delivery.label,
    };
  }

  return {
    runs: Math.random() < 0.32 ? 1 : 0,
    isFour: false,
    isSix: false,
    isWide: false,
    dismissal: null,
    shotZone,
    shotLabel: shot.label,
    lofted: false,
    timing,
    timingDelta,
    exitSpeedKph: exitSpeed,
    distanceM: Math.round(10 + quality * 18),
    radarAngle,
    radarDistFrac: 0.26,
    loftHeight: 0.07,
    commentary: pick(DOT_LINES),
    ballLabel: delivery.label,
  };
}

export function simulateBotShot(
  delivery: DeliverySpec,
  releaseQuality: number,
  stadiumId: StadiumId,
  difficulty: Difficulty,
  fieldPreset: FieldPresetId,
  handedness: Handedness = 'RHB'
): ShotOutcome {
  if (delivery.isWide) {
    return evaluateShot(delivery, null, 0, false, stadiumId, handedness, difficulty, fieldPreset);
  }

  // AI batter reads the delivery relative to their own stance (RHB/LHB) and chooses matching zone
  const effectiveLine = classifyLine(lineRelativeToHandedness(delivery.bounceX, handedness));
  let foot: 'FRONT' | 'BACK' = delivery.lengthBand === 'short' ? 'BACK' : 'FRONT';
  let side: 'OFF' | 'MIDDLE' | 'LEG' =
    effectiveLine === 'outside_off' || effectiveLine === 'wide_off'
      ? 'OFF'
      : effectiveLine === 'leg_stump' || effectiveLine === 'down_leg'
        ? 'LEG'
        : 'MIDDLE';

  // Good bowling quality tricks the AI batter into mistakes
  const mistakeChance = clamp(releaseQuality * 0.42 + (delivery.targetHitStumps ? 0.12 : 0), 0.12, 0.55);
  if (Math.random() < mistakeChance) {
    foot = foot === 'FRONT' ? 'BACK' : 'FRONT';
  }

  const shotZone = `${foot.toLowerCase()}_${side.toLowerCase()}` as ShotZone;
  const diffSkill = difficulty === 'legend' ? 0.72 : difficulty === 'pro' ? 0.58 : 0.45;
  const spread = (1 - diffSkill) * 0.45 + releaseQuality * 0.34;
  const timingDelta = clamp((Math.random() * 2 - 1) * spread, -0.92, 0.92);
  const lofted = releaseQuality < 0.55 && Math.random() < 0.42;

  return evaluateShot(delivery, shotZone, timingDelta, lofted, stadiumId, handedness, difficulty, fieldPreset);
}
