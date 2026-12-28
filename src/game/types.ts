export type GameMode = 'quick' | 'nets' | 'scenario' | 'tournament';

export type ScreenState = 'MENU' | 'SETUP' | 'PLAYING' | 'TOURNAMENT' | 'RESULTS';

export type Handedness = 'RHB' | 'LHB';

export type Difficulty = 'easy' | 'medium' | 'hard' | 'expert';

export type InningsRole = 'batting' | 'bowling';

export type ControlMode = 'camera' | 'swipe';

export type GraphicsQualityTier = 'low' | 'medium' | 'high' | 'ultra';

export type GraphicsQualityPreference = 'auto' | GraphicsQualityTier;

export type ShotZone =
  | 'front_off'
  | 'front_middle'
  | 'front_leg'
  | 'back_off'
  | 'back_middle'
  | 'back_leg';

export type DeliveryKind =
  | 'fast'
  | 'inswing'
  | 'outswing'
  | 'bouncer'
  | 'yorker'
  | 'full_toss'
  | 'off_spin'
  | 'leg_spin'
  | 'googly';

export type BowlingSide = 'over' | 'around';

export type BowlingStyle = 'fast' | 'spin';

export type BowlerArchetype = 'express' | 'medium' | 'off_spin' | 'leg_spin';

export interface BowlerProfile {
  name: string;
  archetype: BowlerArchetype;
  style: BowlingStyle;
  label: string;
}

export type LengthBand = 'yorker' | 'full' | 'good' | 'short';

export type LineBand = 'wide_off' | 'outside_off' | 'off_stump' | 'middle' | 'leg_stump' | 'down_leg';

export type TimingRating =
  | 'PERFECT'
  | 'EARLY'
  | 'LATE'
  | 'VERY EARLY'
  | 'VERY LATE'
  | 'MISSED'
  | 'WRONG SHOT';

export type DismissalType = 'BOWLED' | 'CAUGHT' | 'LBW' | null;

export type UmpireSignal = 'idle' | 'four' | 'six' | 'out' | 'wide' | 'noball';

export type FieldPresetId = 'aggressive' | 'balanced' | 'defensive';

export type StadiumId = 'mumbai' | 'london' | 'dubai' | 'capetown' | 'islamabad';

export interface StadiumDef {
  id: StadiumId;
  name: string;
  city: string;
  country: string;
  pitchLabel: string;
  conditions: string;
  image: string;
  pitchBase: string;
  pitchShade: string;
  outfieldTint: string;
  bounceFactor: number;
  swingFactor: number;
  spinFactor: number;
  outfieldSpeed: number;
  ambientTone: 'warm' | 'day' | 'cloudy' | 'cool' | 'sunset' | 'dusk';
}

export interface TeamDef {
  id: string;
  name: string;
  short: string;
  primary: string;
  secondary: string;
  rating: number;
}

export interface ShotDef {
  id: ShotZone;
  label: string;
  foot: 'FRONT' | 'BACK';
  side: 'OFF' | 'MIDDLE' | 'LEG';
  keyHint: string;
  baseAngle: number; // degrees in wagon wheel (0 = straight down the ground, + = off side for RHB, - = leg side for RHB)
  idealLengths: LengthBand[];
  idealLines: LineBand[];
  powerMult: number;
}

export interface ScenarioDef {
  id: string;
  title: string;
  subtitle: string;
  stadiumId: StadiumId;
  playerTeamId: string;
  opponentTeamId: string;
  role: InningsRole;
  targetRuns: number;
  ballsRemaining: number;
  wicketsLeft: number;
  bowlingFocus: 'mixed' | 'fast' | 'spin' | 'yorker';
  difficultyLabel: string;
}

export interface FielderPos {
  name: string;
  angle: number; // degrees from straight (0 = straight, + = off side RHB, - = leg side RHB)
  dist: number;  // 0.25..0.95 of boundary
}

export interface DeliverySpec {
  kind: DeliveryKind;
  label: string;
  style: BowlingStyle;
  side: BowlingSide;
  speedKph: number;
  bounceX: number; // -1 (leg) to +1 (off) relative to RHB
  bounceZ: number; // 0 (bowler) to 1 (batter crease)
  lineBand: LineBand;
  lengthBand: LengthBand;
  swingAmount: number; // lateral acceleration in air
  spinTurn: number;    // lateral velocity shift off pitch
  bounceMult: number;  // restitution/height off pitch
  color: string;
  isWide?: boolean;
  isNoBall?: boolean;
  targetHitStumps: boolean;
}

export interface ShotOutcome {
  runs: number;
  isFour: boolean;
  isSix: boolean;
  isWide: boolean;
  isNoBall?: boolean;
  isFreeHit?: boolean;
  dismissal: DismissalType;
  shotZone: ShotZone | null;
  shotLabel: string;
  lofted: boolean;
  timing: TimingRating;
  timingDelta: number; // -1 early .. 0 perfect .. +1 late
  exitSpeedKph: number;
  distanceM: number;
  radarAngle: number; // degrees, 0 = straight down ground, + = right (off for RHB), - = left (leg for RHB)
  radarDistFrac: number; // 0.1..1.15
  loftHeight: number; // 0..1 peak arc height
  caughtBy?: string;
  commentary: string;
  ballLabel: string;
  timingClass?: 'EARLY' | 'PERFECT' | 'LATE' | 'MISSED';
  contactResult?: 'HIT' | 'EDGE' | 'MISS';
  timingOffsetMs?: number;
}

export interface BallRecord {
  over: number;
  ballInOver: number;
  runs: number;
  isWide: boolean;
  isNoBall?: boolean;
  isFreeHit?: boolean;
  bowlerName?: string;
  isFour: boolean;
  isSix: boolean;
  dismissal: DismissalType;
  shotLabel: string;
  timing: TimingRating;
  deliveryLabel: string;
  speedKph: number;
  distanceM: number;
  radarAngle: number;
  radarDistFrac: number;
  commentary: string;
  role: InningsRole;
}

export interface MatchConfig {
  mode: GameMode;
  stadiumId: StadiumId;
  playerTeamId: string;
  opponentTeamId: string;
  overs: number;
  role: InningsRole; // starting role
  twoInnings: boolean;
  targetRuns?: number;
  wicketsLimit: number;
  netsFilter?: 'mixed' | 'fast' | 'spin';
  scenarioId?: string;
  fieldPreset: FieldPresetId;
  /** When true, Quick Match resolves a fair coin toss automatically at match start instead of interactive manual toss. */
  autoToss?: boolean;
  tournamentFormatId?: TournamentFormatId;
  isTournamentFinal?: boolean;
}

export interface SettingsState {
  handedness: Handedness;
  difficulty: Difficulty;
  showBounceRing: boolean;
  soundEnabled: boolean;
  crowdEnabled: boolean;
  controlMode: ControlMode;
  cameraInvertX?: boolean;
  cinematicsEnabled?: boolean;
  commentaryEnabled?: boolean;
  commentaryLanguage?: 'en' | 'hi' | 'off';
  commentaryVolume?: number;
  crowdVolume?: number;
  paEnabled?: boolean;
  paVolume?: number;
  musicEnabled?: boolean;
  musicVolume?: number;
  graphicsQuality?: GraphicsQualityPreference;
}

export interface SavedStats {
  matchesPlayed: number;
  matchesWon: number;
  highScore: number;
  totalRuns: number;
  totalSixes: number;
  totalFours: number;
  totalWickets: number;
  bestBowling: { wickets: number; runs: number } | null;
  tournamentsWon: number;
  scenariosCompleted: string[];
  longestSixM: number;
  perfectShots: number;
}

export type TournamentFormatId = 'odi_wc' | 't20_wc' | 'knockout_cup';

export type TournamentStage = 'GROUP' | 'QF' | 'SF' | 'FINAL' | 'COMPLETED';

export type TournamentGroupId = 'ALL' | 'A' | 'B' | 'KO';

export interface TournamentFormatConfig {
  id: TournamentFormatId;
  name: string;
  shortName: string;
  subtitle: string;
  badge: string;
  overs: number;
  wicketsLimit: number;
  teamCount: number;
  hasGroups: boolean;
  groupLabels: ('ALL' | 'A' | 'B')[];
  qualifyPerGroup: number;
  totalMatches: number;
  finalStadiumId: StadiumId;
}

export interface TournamentInningsScore {
  teamId: string;
  runs: number;
  wickets: number;
  balls: number; // legal deliveries faced
}

export interface TournamentPlayerMatchBatter {
  name: string;
  teamId: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  out: boolean;
}

export interface TournamentPlayerMatchBowler {
  name: string;
  teamId: string;
  wickets: number;
  runsConceded: number;
  balls: number;
}

export interface TournamentMatchDetails {
  firstBattingTeamId: string;
  secondBattingTeamId: string;
  scoreA: TournamentInningsScore;
  scoreB: TournamentInningsScore;
  batters: TournamentPlayerMatchBatter[];
  bowlers: TournamentPlayerMatchBowler[];
  longestSixM: number;
  manOfTheMatch?: string;
}

export interface TournamentFixture {
  id: string;
  matchNumber: number;
  stage: Exclude<TournamentStage, 'COMPLETED'>;
  groupId: TournamentGroupId;
  label: string; // e.g. "Match 1 · Group A" or "Semifinal 1"
  stadiumId: StadiumId;
  teamAId: string | null;
  teamBId: string | null;
  status: 'locked' | 'upcoming' | 'completed';
  winnerId: string | null;
  isTie: boolean;
  scoreA: TournamentInningsScore | null;
  scoreB: TournamentInningsScore | null;
  summaryText?: string;
  simulatedByAI?: boolean;
  details?: TournamentMatchDetails;
}

export interface TournamentStandingRow {
  teamId: string;
  groupId: 'ALL' | 'A' | 'B';
  played: number;
  won: number;
  lost: number;
  tied: number;
  points: number;
  runsFor: number;
  ballsFacedForNrr: number;
  runsAgainst: number;
  ballsBowledForNrr: number;
  nrr: number;
  qualified: boolean;
}

export interface TournamentPlayerAggregate {
  name: string;
  teamId: string;
  matches: number;
  runs: number;
  ballsFaced: number;
  fours: number;
  sixes: number;
  wickets: number;
  runsConceded: number;
  ballsBowled: number;
  longestSixM: number;
  bestBowlingWickets: number;
  bestBowlingRuns: number;
}

export interface TournamentState {
  id: string;
  version: number;
  formatId: TournamentFormatId;
  name: string;
  overs: number;
  wicketsLimit: number;
  difficulty?: Difficulty;
  playerTeamId: string;
  participantTeamIds: string[];
  groups: Record<string, string[]>; // e.g. { ALL: [...] } or { A: [...], B: [...] }
  fixtures: TournamentFixture[];
  standings: TournamentStandingRow[];
  playerLeaders: TournamentPlayerAggregate[];
  stage: TournamentStage;
  currentMatchNumber: number;
  championId: string | null;
  runnerUpId: string | null;
  finalMatchSummary: MatchResultSummary | null;
  createdAt: number;
  updatedAt: number;
}

export interface MatchResultSummary {
  config: MatchConfig;
  playerRuns: number;
  playerWickets: number;
  playerBalls: number;
  opponentRuns: number;
  opponentWickets: number;
  opponentBalls: number;
  didWin: boolean | null; // null for nets
  isTie: boolean;
  title: string;
  subtitle: string;
  ballLog: BallRecord[];
  bestTimingCount: number;
  longestSixM: number;
  fours: number;
  sixes: number;
  wicketsTaken: number;
  earnedNewRecord?: boolean;
}

export interface BatterStatsSnapshot {
  name: string;
  handedness: Handedness;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
}

export interface InningsStateSnapshot {
  runs: number;
  wickets: number;
  legalBalls: number;
  extras: number;
  wides: number;
  noBalls: number;
  freeHitNext: boolean;
  striker: BatterStatsSnapshot;
  nonStriker: BatterStatsSnapshot;
  nextBatterIdx: number;
  inningsEnded: boolean;
  endReason: 'all_out' | 'overs_complete' | 'target_chased' | null;
}

export interface OverSummarySnapshot {
  overNumber: number;
  bowlerName: string;
  bowlerStyle: 'fast' | 'spin';
  bowlerStyleLabel: string;
  runsConceded: number;
  wickets: number;
  balls: BallRecord[];
  nextBowlerName: string;
  nextBowlerStyle: 'fast' | 'spin';
  nextBowlerStyleLabel: string;
  nextBowlerRole: string;
  nextBowlerMatches: number;
  nextBowlerWickets: number;
  nextBowlerEconomy: number;
  isNextPowerplay: boolean;
  powerplayJustEnded: boolean;
}

export interface InningsBreakSnapshot {
  title: string;
  firstScore: string;
  endLabel: string;
  target: number;
  nextRole: InningsRole;
}

export interface SavedInProgressMatch {
  version: number;
  savedAt: number;
  matchId?: string;
  tournamentId?: string;
  fixtureId?: string;
  config: MatchConfig;
  inningsNum: 1 | 2;
  role: InningsRole;
  targetRuns: number | null;
  playerRuns: number;
  playerWickets: number;
  playerBalls: number;
  opponentRuns: number;
  opponentWickets: number;
  opponentBalls: number;
  inningsState: InningsStateSnapshot;
  ballLog: BallRecord[];
  fieldPreset: FieldPresetId;
  bowlingSide: BowlingSide;
  selectedBowlKind: DeliveryKind;
  netsFilter: 'mixed' | 'fast' | 'spin';
  currentBowler: BowlerProfile;
  ballSeq: number;
  resolvedBallSeq: number;
  pendingOverSummary: boolean;
  overSummary: OverSummarySnapshot | null;
  incomingBatterOrder: number | null;
  inningsBreak: InningsBreakSnapshot | null;
  commentary: string;
}

