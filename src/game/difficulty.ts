import type { Difficulty } from './types';

export const DIFFICULTY_ORDER: readonly Difficulty[] = [
  'easy',
  'medium',
  'hard',
  'expert',
] as const;

export const DIFFICULTY_LABELS: Record<Difficulty, string> = {
  easy: 'Easy',
  medium: 'Medium',
  hard: 'Hard',
  expert: 'Expert',
};

/**
 * Normalizes persisted or legacy difficulty identifiers ('club' | 'pro' | 'legend')
 * cleanly onto the 4-tier system ('easy' | 'medium' | 'hard' | 'expert').
 */
export function normalizeDifficulty(value: unknown): Difficulty {
  switch (value) {
    case 'easy':
    case 'club':
      return 'easy';
    case 'medium':
    case 'pro':
      return 'medium';
    case 'hard':
    case 'legend':
      return 'hard';
    case 'expert':
      return 'expert';
    default:
      return 'medium';
  }
}

export interface DifficultyTuning {
  label: string;
  // Timing & contact windows (milliseconds around ideal contact)
  perfectWinMs: number;
  slightWinMs: number;
  moderateWinMs: number;
  cleanEarlyMs: number;
  cleanLateMs: number;
  maxEarlyEdgeMs: number;
  maxLateEdgeMs: number;
  spinEarlyBonusMs: number;
  spinLateBonusMs: number;
  spinEdgeBonusMs: number;
  slightEdgeGuardMs: number;
  minCleanZoneScore: number;
  minGoodZoneScore: number;
  wrongLineZoneThreshold: number;
  // Bowling pace, movement & discipline
  spinSpeedRange: readonly [number, number];
  mediumSpeedRange: readonly [number, number];
  fastSpeedRange: readonly [number, number];
  movementMult: number;
  flightDurationScale: number;
  wideChance: number;
  noBallFastChance: number;
  noBallSpinChance: number;
  tightLengthBias: number;
  // Shot outcome risk / reward balance
  stumpOutLeaveChance: number;
  stumpOutMissChance: number;
  slipEdgeCatchChance: number;
  catchPerfectGoodZone: number;
  catchPerfectBadZone: number;
  catchSlightInFielder: number;
  catchSlightInGap: number;
  catchEdge: number;
  catchExtreme: number;
  sixMinZoneScore: number;
  sixMinQuality: number;
  sixClearChance: number;
  sixAllowPerfectYorker: boolean;
  fourMinZoneScore: number;
  fourAllowOffTiming: boolean;
  fourOffTimingMinQuality: number;
  fourOffTimingMinGapDeg: number;
  gapBeatMinDeg: number;
  // AI batter behavior (when player bowls)
  botDefenseChance: number;
  botBaseTimingScaleMs: number;
  botMaxSwingWindowMs: number;
  botStrikeRotationChance: number;
  botLooseLoftProb: number;
  botGoodLoftProb: number;
  botThreatMisreadReduction: number;
}

export const DIFFICULTY_TUNING: Record<Difficulty, DifficultyTuning> = {
  easy: {
    label: 'Easy',
    perfectWinMs: 120,
    slightWinMs: 240,
    moderateWinMs: 410,
    cleanEarlyMs: 265,
    cleanLateMs: 215,
    maxEarlyEdgeMs: 520,
    maxLateEdgeMs: 330,
    spinEarlyBonusMs: 36,
    spinLateBonusMs: 30,
    spinEdgeBonusMs: 60,
    slightEdgeGuardMs: 235,
    minCleanZoneScore: 0.24,
    minGoodZoneScore: 0.26,
    wrongLineZoneThreshold: 0.06,
    spinSpeedRange: [64, 76],
    mediumSpeedRange: [84, 98],
    fastSpeedRange: [94, 110],
    movementMult: 0.7,
    flightDurationScale: 1.18,
    wideChance: 0.09,
    noBallFastChance: 0.05,
    noBallSpinChance: 0.024,
    tightLengthBias: 0.0,
    stumpOutLeaveChance: 0.18,
    stumpOutMissChance: 0.08,
    slipEdgeCatchChance: 0.05,
    catchPerfectGoodZone: 0.01,
    catchPerfectBadZone: 0.06,
    catchSlightInFielder: 0.16,
    catchSlightInGap: 0.08,
    catchEdge: 0.22,
    catchExtreme: 0.3,
    sixMinZoneScore: 0.5,
    sixMinQuality: 0.76,
    sixClearChance: 0.86,
    sixAllowPerfectYorker: true,
    fourMinZoneScore: 0.45,
    fourAllowOffTiming: true,
    fourOffTimingMinQuality: 0.78,
    fourOffTimingMinGapDeg: 22,
    gapBeatMinDeg: 13,
    botDefenseChance: 0.42,
    botBaseTimingScaleMs: 520,
    botMaxSwingWindowMs: 360,
    botStrikeRotationChance: 0.48,
    botLooseLoftProb: 0.08,
    botGoodLoftProb: 0.02,
    botThreatMisreadReduction: 0.0,
  },
  medium: {
    label: 'Medium',
    perfectWinMs: 74,
    slightWinMs: 175,
    moderateWinMs: 325,
    cleanEarlyMs: 205,
    cleanLateMs: 165,
    maxEarlyEdgeMs: 430,
    maxLateEdgeMs: 270,
    spinEarlyBonusMs: 30,
    spinLateBonusMs: 24,
    spinEdgeBonusMs: 48,
    slightEdgeGuardMs: 180,
    minCleanZoneScore: 0.32,
    minGoodZoneScore: 0.34,
    wrongLineZoneThreshold: 0.12,
    spinSpeedRange: [72, 85],
    mediumSpeedRange: [96, 112],
    fastSpeedRange: [108, 124],
    movementMult: 0.88,
    flightDurationScale: 1.04,
    wideChance: 0.068,
    noBallFastChance: 0.038,
    noBallSpinChance: 0.018,
    tightLengthBias: 0.16,
    stumpOutLeaveChance: 0.32,
    stumpOutMissChance: 0.16,
    slipEdgeCatchChance: 0.11,
    catchPerfectGoodZone: 0.03,
    catchPerfectBadZone: 0.12,
    catchSlightInFielder: 0.28,
    catchSlightInGap: 0.14,
    catchEdge: 0.38,
    catchExtreme: 0.48,
    sixMinZoneScore: 0.58,
    sixMinQuality: 0.82,
    sixClearChance: 0.68,
    sixAllowPerfectYorker: false,
    fourMinZoneScore: 0.52,
    fourAllowOffTiming: true,
    fourOffTimingMinQuality: 0.82,
    fourOffTimingMinGapDeg: 26,
    gapBeatMinDeg: 16,
    botDefenseChance: 0.28,
    botBaseTimingScaleMs: 275,
    botMaxSwingWindowMs: 210,
    botStrikeRotationChance: 0.35,
    botLooseLoftProb: 0.16,
    botGoodLoftProb: 0.05,
    botThreatMisreadReduction: 0.03,
  },
  hard: {
    label: 'Hard',
    perfectWinMs: 56,
    slightWinMs: 132,
    moderateWinMs: 255,
    cleanEarlyMs: 158,
    cleanLateMs: 124,
    maxEarlyEdgeMs: 350,
    maxLateEdgeMs: 220,
    spinEarlyBonusMs: 24,
    spinLateBonusMs: 20,
    spinEdgeBonusMs: 38,
    slightEdgeGuardMs: 138,
    minCleanZoneScore: 0.42,
    minGoodZoneScore: 0.44,
    wrongLineZoneThreshold: 0.18,
    spinSpeedRange: [78, 92],
    mediumSpeedRange: [108, 122],
    fastSpeedRange: [122, 136],
    movementMult: 1.06,
    flightDurationScale: 0.96,
    wideChance: 0.048,
    noBallFastChance: 0.026,
    noBallSpinChance: 0.012,
    tightLengthBias: 0.38,
    stumpOutLeaveChance: 0.46,
    stumpOutMissChance: 0.26,
    slipEdgeCatchChance: 0.18,
    catchPerfectGoodZone: 0.06,
    catchPerfectBadZone: 0.2,
    catchSlightInFielder: 0.42,
    catchSlightInGap: 0.24,
    catchEdge: 0.52,
    catchExtreme: 0.62,
    sixMinZoneScore: 0.68,
    sixMinQuality: 0.87,
    sixClearChance: 0.52,
    sixAllowPerfectYorker: false,
    fourMinZoneScore: 0.6,
    fourAllowOffTiming: true,
    fourOffTimingMinQuality: 0.89,
    fourOffTimingMinGapDeg: 32,
    gapBeatMinDeg: 19,
    botDefenseChance: 0.15,
    botBaseTimingScaleMs: 145,
    botMaxSwingWindowMs: 120,
    botStrikeRotationChance: 0.2,
    botLooseLoftProb: 0.24,
    botGoodLoftProb: 0.1,
    botThreatMisreadReduction: 0.05,
  },
  expert: {
    label: 'Expert',
    perfectWinMs: 42,
    slightWinMs: 100,
    moderateWinMs: 205,
    cleanEarlyMs: 122,
    cleanLateMs: 96,
    maxEarlyEdgeMs: 285,
    maxLateEdgeMs: 180,
    spinEarlyBonusMs: 18,
    spinLateBonusMs: 16,
    spinEdgeBonusMs: 32,
    slightEdgeGuardMs: 102,
    minCleanZoneScore: 0.5,
    minGoodZoneScore: 0.52,
    wrongLineZoneThreshold: 0.22,
    spinSpeedRange: [84, 96],
    mediumSpeedRange: [118, 130],
    fastSpeedRange: [132, 145],
    movementMult: 1.2,
    flightDurationScale: 0.9,
    wideChance: 0.032,
    noBallFastChance: 0.016,
    noBallSpinChance: 0.008,
    tightLengthBias: 0.58,
    stumpOutLeaveChance: 0.58,
    stumpOutMissChance: 0.34,
    slipEdgeCatchChance: 0.24,
    catchPerfectGoodZone: 0.09,
    catchPerfectBadZone: 0.26,
    catchSlightInFielder: 0.54,
    catchSlightInGap: 0.32,
    catchEdge: 0.64,
    catchExtreme: 0.74,
    sixMinZoneScore: 0.74,
    sixMinQuality: 0.9,
    sixClearChance: 0.38,
    sixAllowPerfectYorker: false,
    fourMinZoneScore: 0.66,
    fourAllowOffTiming: false,
    fourOffTimingMinQuality: 0.95,
    fourOffTimingMinGapDeg: 38,
    gapBeatMinDeg: 22,
    botDefenseChance: 0.09,
    botBaseTimingScaleMs: 85,
    botMaxSwingWindowMs: 76,
    botStrikeRotationChance: 0.12,
    botLooseLoftProb: 0.3,
    botGoodLoftProb: 0.14,
    botThreatMisreadReduction: 0.08,
  },
};
