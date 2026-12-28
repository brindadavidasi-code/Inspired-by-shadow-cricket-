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
    perfectWinMs: 95,
    slightWinMs: 205,
    moderateWinMs: 360,
    cleanEarlyMs: 235,
    cleanLateMs: 190,
    maxEarlyEdgeMs: 480,
    maxLateEdgeMs: 295,
    spinEarlyBonusMs: 32,
    spinLateBonusMs: 26,
    spinEdgeBonusMs: 55,
    slightEdgeGuardMs: 210,
    minCleanZoneScore: 0.26,
    minGoodZoneScore: 0.28,
    wrongLineZoneThreshold: 0.08,
    spinSpeedRange: [66, 80],
    mediumSpeedRange: [88, 104],
    fastSpeedRange: [98, 116],
    movementMult: 0.78,
    flightDurationScale: 1.14,
    wideChance: 0.085,
    noBallFastChance: 0.048,
    noBallSpinChance: 0.022,
    tightLengthBias: 0.0,
    stumpOutLeaveChance: 0.28,
    stumpOutMissChance: 0.14,
    slipEdgeCatchChance: 0.08,
    catchPerfectGoodZone: 0.04,
    catchPerfectBadZone: 0.12,
    catchSlightInFielder: 0.26,
    catchSlightInGap: 0.14,
    catchEdge: 0.34,
    catchExtreme: 0.42,
    sixMinZoneScore: 0.52,
    sixMinQuality: 0.78,
    sixClearChance: 0.82,
    sixAllowPerfectYorker: true,
    fourMinZoneScore: 0.48,
    fourAllowOffTiming: true,
    fourOffTimingMinQuality: 0.80,
    fourOffTimingMinGapDeg: 24,
    gapBeatMinDeg: 14,
    botDefenseChance: 0.30,
    botBaseTimingScaleMs: 420,
    botMaxSwingWindowMs: 285,
    botStrikeRotationChance: 0.42,
    botLooseLoftProb: 0.12,
    botGoodLoftProb: 0.04,
    botThreatMisreadReduction: 0.0,
  },
  medium: {
    label: 'Medium',
    perfectWinMs: 62,
    slightWinMs: 148,
    moderateWinMs: 280,
    cleanEarlyMs: 175,
    cleanLateMs: 140,
    maxEarlyEdgeMs: 390,
    maxLateEdgeMs: 240,
    spinEarlyBonusMs: 28,
    spinLateBonusMs: 22,
    spinEdgeBonusMs: 45,
    slightEdgeGuardMs: 160,
    minCleanZoneScore: 0.36,
    minGoodZoneScore: 0.38,
    wrongLineZoneThreshold: 0.14,
    spinSpeedRange: [74, 88],
    mediumSpeedRange: [100, 116],
    fastSpeedRange: [114, 130],
    movementMult: 0.96,
    flightDurationScale: 1.0,
    wideChance: 0.062,
    noBallFastChance: 0.036,
    noBallSpinChance: 0.016,
    tightLengthBias: 0.2,
    stumpOutLeaveChance: 0.44,
    stumpOutMissChance: 0.24,
    slipEdgeCatchChance: 0.16,
    catchPerfectGoodZone: 0.08,
    catchPerfectBadZone: 0.20,
    catchSlightInFielder: 0.40,
    catchSlightInGap: 0.22,
    catchEdge: 0.50,
    catchExtreme: 0.60,
    sixMinZoneScore: 0.62,
    sixMinQuality: 0.84,
    sixClearChance: 0.62,
    sixAllowPerfectYorker: false,
    fourMinZoneScore: 0.56,
    fourAllowOffTiming: true,
    fourOffTimingMinQuality: 0.84,
    fourOffTimingMinGapDeg: 28,
    gapBeatMinDeg: 17,
    botDefenseChance: 0.18,
    botBaseTimingScaleMs: 185,
    botMaxSwingWindowMs: 145,
    botStrikeRotationChance: 0.28,
    botLooseLoftProb: 0.22,
    botGoodLoftProb: 0.08,
    botThreatMisreadReduction: 0.04,
  },
  hard: {
    label: 'Hard',
    perfectWinMs: 42,
    slightWinMs: 108,
    moderateWinMs: 220,
    cleanEarlyMs: 130,
    cleanLateMs: 100,
    maxEarlyEdgeMs: 310,
    maxLateEdgeMs: 190,
    spinEarlyBonusMs: 22,
    spinLateBonusMs: 18,
    spinEdgeBonusMs: 35,
    slightEdgeGuardMs: 115,
    minCleanZoneScore: 0.46,
    minGoodZoneScore: 0.48,
    wrongLineZoneThreshold: 0.20,
    spinSpeedRange: [82, 96],
    mediumSpeedRange: [112, 128],
    fastSpeedRange: [128, 142],
    movementMult: 1.15,
    flightDurationScale: 0.9,
    wideChance: 0.044,
    noBallFastChance: 0.024,
    noBallSpinChance: 0.01,
    tightLengthBias: 0.45,
    stumpOutLeaveChance: 0.58,
    stumpOutMissChance: 0.34,
    slipEdgeCatchChance: 0.24,
    catchPerfectGoodZone: 0.13,
    catchPerfectBadZone: 0.30,
    catchSlightInFielder: 0.54,
    catchSlightInGap: 0.32,
    catchEdge: 0.64,
    catchExtreme: 0.74,
    sixMinZoneScore: 0.72,
    sixMinQuality: 0.89,
    sixClearChance: 0.45,
    sixAllowPerfectYorker: false,
    fourMinZoneScore: 0.64,
    fourAllowOffTiming: false,
    fourOffTimingMinQuality: 0.95,
    fourOffTimingMinGapDeg: 36,
    gapBeatMinDeg: 20,
    botDefenseChance: 0.11,
    botBaseTimingScaleMs: 92,
    botMaxSwingWindowMs: 82,
    botStrikeRotationChance: 0.16,
    botLooseLoftProb: 0.30,
    botGoodLoftProb: 0.13,
    botThreatMisreadReduction: 0.07,
  },
  expert: {
    label: 'Expert',
    perfectWinMs: 28,
    slightWinMs: 78,
    moderateWinMs: 170,
    cleanEarlyMs: 95,
    cleanLateMs: 72,
    maxEarlyEdgeMs: 240,
    maxLateEdgeMs: 150,
    spinEarlyBonusMs: 16,
    spinLateBonusMs: 14,
    spinEdgeBonusMs: 28,
    slightEdgeGuardMs: 80,
    minCleanZoneScore: 0.56,
    minGoodZoneScore: 0.58,
    wrongLineZoneThreshold: 0.26,
    spinSpeedRange: [88, 102],
    mediumSpeedRange: [122, 134],
    fastSpeedRange: [138, 152],
    movementMult: 1.32,
    flightDurationScale: 0.82,
    wideChance: 0.028,
    noBallFastChance: 0.014,
    noBallSpinChance: 0.006,
    tightLengthBias: 0.7,
    stumpOutLeaveChance: 0.7,
    stumpOutMissChance: 0.44,
    slipEdgeCatchChance: 0.32,
    catchPerfectGoodZone: 0.18,
    catchPerfectBadZone: 0.38,
    catchSlightInFielder: 0.66,
    catchSlightInGap: 0.42,
    catchEdge: 0.74,
    catchExtreme: 0.84,
    sixMinZoneScore: 0.8,
    sixMinQuality: 0.93,
    sixClearChance: 0.32,
    sixAllowPerfectYorker: false,
    fourMinZoneScore: 0.72,
    fourAllowOffTiming: false,
    fourOffTimingMinQuality: 0.98,
    fourOffTimingMinGapDeg: 40,
    gapBeatMinDeg: 23,
    botDefenseChance: 0.06,
    botBaseTimingScaleMs: 48,
    botMaxSwingWindowMs: 46,
    botStrikeRotationChance: 0.08,
    botLooseLoftProb: 0.38,
    botGoodLoftProb: 0.18,
    botThreatMisreadReduction: 0.10,
  },
};
