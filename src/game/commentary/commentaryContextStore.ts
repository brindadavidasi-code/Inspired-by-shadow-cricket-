import type { CommentaryMatchContext } from './commentaryGenerator';
import type {
  BowlerSpellStats,
  CommentaryTurnMemory,
  MatchMomentum,
  MatchPhase,
  OverHistoryEntry,
  PressureLevel,
} from './commentaryTypes';

const MAX_TURN_MEMORY = 6;
const MAX_OVER_HISTORY = 20;

export function classifyMatchPhase(ctx: CommentaryMatchContext): MatchPhase {
  if (ctx.isPowerplay) return 'powerplay';
  const maxBalls = Math.max(6, ctx.maxOvers * 6);
  const ballsLeft = Math.max(0, maxBalls - ctx.legalBalls);
  const deathThreshold = ctx.maxOvers <= 5 ? 6 : ctx.maxOvers <= 10 ? 12 : 18;
  if (ballsLeft <= deathThreshold) return 'death';
  return 'middle';
}

export function classifyPressureLevel(ctx: CommentaryMatchContext): PressureLevel {
  const maxBalls = Math.max(6, ctx.maxOvers * 6);
  const ballsLeft = Math.max(0, maxBalls - ctx.legalBalls);

  if (ctx.isSuperOver) return 'clutch';
  if (ctx.recentWicketsIn12Balls >= 3) return 'clutch';

  if (ctx.targetRuns !== null && ctx.inningsNum === 2) {
    const runsNeeded = Math.max(0, ctx.targetRuns - ctx.runs);
    const rrr = ballsLeft > 0 ? (runsNeeded / ballsLeft) * 6 : runsNeeded > 0 ? 99 : 0;
    if (ballsLeft <= 6 && runsNeeded <= 24) return 'clutch';
    if (ballsLeft <= 12 && runsNeeded <= 36) return 'high';
    if (rrr >= 11.5) return 'clutch';
    if (rrr >= 9.0) return 'high';
    if (rrr >= 6.8) return 'medium';
    return 'low';
  }

  if (ballsLeft <= 12) return 'high';
  if (ctx.consecutiveDots >= 3 || ctx.recentWicketsIn12Balls >= 2) return 'high';
  if (ctx.consecutiveDots >= 2 || ctx.wickets >= 5) return 'medium';
  return 'low';
}

export function classifyMatchMomentum(
  ctx: Pick<
    CommentaryMatchContext,
    'runs' | 'legalBalls' | 'maxOvers' | 'targetRuns' | 'inningsNum' | 'consecutiveDots' | 'recentWicketsIn12Balls'
  >,
  recentBoundariesIn12Balls: number
): MatchMomentum {
  if (ctx.targetRuns !== null && ctx.inningsNum === 2) {
    const ballsLeft = Math.max(1, ctx.maxOvers * 6 - ctx.legalBalls);
    const runsNeeded = Math.max(0, ctx.targetRuns - ctx.runs);
    const rrr = (runsNeeded / ballsLeft) * 6;
    if (ballsLeft <= 18 && runsNeeded > 0 && rrr >= 8.5 && rrr <= 14.5) {
      return 'tense_chase';
    }
  }
  if (ctx.recentWicketsIn12Balls >= 2 || ctx.consecutiveDots >= 4) {
    return 'bowling_squeeze';
  }
  const crr = ctx.legalBalls > 0 ? (ctx.runs / ctx.legalBalls) * 6 : 0;
  if (recentBoundariesIn12Balls >= 3 || (ctx.legalBalls >= 12 && crr >= 9.8)) {
    return 'batting_surge';
  }
  return 'balanced';
}

export type PartialCommentaryContext = Omit<
  CommentaryMatchContext,
  | 'partnershipRuns'
  | 'partnershipBalls'
  | 'previousBallRuns'
  | 'previousBallWasWicket'
  | 'previousBallWasBoundary'
  | 'consecutiveDots'
  | 'recentWicketsIn12Balls'
>;

/**
 * MatchContextManager / CommentaryContextStore:
 * Single canonical context manager maintaining verified match stats, partnership,
 * bowler spell figures, over-by-over history, momentum, and forward-only checkpoints.
 * Never fabricates stats, injuries, fielding changes, or events not supplied by the match engine.
 */
export class CommentaryContextStore {
  private partnershipRuns = 0;
  private partnershipBalls = 0;
  private lastPartnershipMilestone = 0;
  private previousBallRuns: number | null = null;
  private previousBallWasWicket = false;
  private previousBallWasBoundary = false;
  private consecutiveDots = 0;
  private consecutiveBoundaries = 0;
  private consecutiveSilentBalls = 0;
  private wicketBallsLog: number[] = [];
  private boundaryBallsLog: number[] = [];
  private lastPowerplayState: boolean | null = null;
  private lastSituationBracket: string | null = null;
  private lastProcessedBallSeq = 0;
  private lastSpokenAtMs = 0;
  private turnMemory: CommentaryTurnMemory[] = [];
  private overHistory: OverHistoryEntry[] = [];
  private bowlerSpells = new Map<string, BowlerSpellStats>();
  private lastBowlerName: string | undefined;
  private lastBowlerStyle: 'fast' | 'spin' | undefined;
  private latestContext: CommentaryMatchContext | null = null;

  public resetInnings(): void {
    this.partnershipRuns = 0;
    this.partnershipBalls = 0;
    this.lastPartnershipMilestone = 0;
    this.previousBallRuns = null;
    this.previousBallWasWicket = false;
    this.previousBallWasBoundary = false;
    this.consecutiveDots = 0;
    this.consecutiveBoundaries = 0;
    this.consecutiveSilentBalls = 0;
    this.wicketBallsLog = [];
    this.boundaryBallsLog = [];
    this.lastPowerplayState = null;
    this.lastSituationBracket = null;
    this.lastProcessedBallSeq = 0;
    this.lastSpokenAtMs = 0;
    this.turnMemory = [];
    this.overHistory = [];
    this.bowlerSpells.clear();
    this.lastBowlerName = undefined;
    this.lastBowlerStyle = undefined;
    this.latestContext = null;
  }

  public resetMatch(): void {
    this.resetInnings();
  }

  public getLatestContext(): CommentaryMatchContext | null {
    return this.latestContext;
  }

  public getPartnershipStats(): { runs: number; balls: number } {
    return { runs: this.partnershipRuns, balls: this.partnershipBalls };
  }

  public getLastPartnershipMilestone(): number {
    return this.lastPartnershipMilestone;
  }

  public setLastPartnershipMilestone(ms: number): void {
    this.lastPartnershipMilestone = ms;
  }

  public getLastPowerplayState(): boolean | null {
    return this.lastPowerplayState;
  }

  public setLastPowerplayState(pp: boolean | null): void {
    this.lastPowerplayState = pp;
  }

  public getLastSituationBracket(): string | null {
    return this.lastSituationBracket;
  }

  public setLastSituationBracket(bracket: string | null): void {
    this.lastSituationBracket = bracket;
  }

  public getLastProcessedBallSeq(): number {
    return this.lastProcessedBallSeq;
  }

  public markBallProcessed(ballSeq: number): void {
    if (ballSeq > this.lastProcessedBallSeq) {
      this.lastProcessedBallSeq = ballSeq;
    }
  }

  public getConsecutiveSilentBalls(): number {
    return this.consecutiveSilentBalls;
  }

  public getConsecutiveBoundaries(): number {
    return this.consecutiveBoundaries;
  }

  public getLastSpokenAtMs(): number {
    return this.lastSpokenAtMs;
  }

  public getOverHistory(): ReadonlyArray<OverHistoryEntry> {
    return this.overHistory;
  }

  public getBowlerSpell(bowlerName: string): BowlerSpellStats | null {
    return this.bowlerSpells.get(bowlerName) ?? null;
  }

  public recordSilentBall(): void {
    this.consecutiveSilentBalls += 1;
  }

  public recordOverCompleted(entry: OverHistoryEntry): void {
    const existingIdx = this.overHistory.findIndex((o) => o.overNumber === entry.overNumber);
    if (existingIdx >= 0) {
      this.overHistory[existingIdx] = entry;
    } else {
      this.overHistory.push(entry);
      if (this.overHistory.length > MAX_OVER_HISTORY) {
        this.overHistory.shift();
      }
    }
    if (entry.runs === 0) {
      const spell = this.bowlerSpells.get(entry.bowlerName);
      if (spell) {
        spell.maidens += 1;
      }
    }
    this.lastBowlerName = entry.bowlerName;
    this.lastBowlerStyle = entry.bowlerStyle;
  }

  public recordSpokenTurn(turn: CommentaryTurnMemory): void {
    this.consecutiveSilentBalls = 0;
    this.lastSpokenAtMs = turn.timestampMs;
    this.turnMemory.push(turn);
    if (this.turnMemory.length > MAX_TURN_MEMORY) {
      this.turnMemory.shift();
    }
  }

  public getRecentTurns(limit = MAX_TURN_MEMORY): ReadonlyArray<CommentaryTurnMemory> {
    return this.turnMemory.slice(-limit);
  }

  public buildContext(partial: PartialCommentaryContext): CommentaryMatchContext {
    const recentWickets = this.wicketBallsLog.filter(
      (ballNum) => partial.legalBalls - ballNum <= 12
    ).length;
    const recentBoundaries = this.boundaryBallsLog.filter(
      (ballNum) => partial.legalBalls - ballNum <= 12
    ).length;

    const spell = this.bowlerSpells.get(partial.bowlerName);
    const bowlerLegalBalls = spell?.legalBalls ?? 0;
    const bowlerRunsConceded = partial.bowlerRunsConceded ?? spell?.runsConceded ?? 0;
    const bowlerWickets = partial.bowlerWickets ?? spell?.wickets ?? 0;
    const bowlerOvers =
      partial.bowlerOvers ??
      `${Math.floor(bowlerLegalBalls / 6)}.${bowlerLegalBalls % 6}`;
    const bowlerEconomy =
      partial.bowlerEconomy ??
      (bowlerLegalBalls > 0 ? Number(((bowlerRunsConceded / bowlerLegalBalls) * 6).toFixed(2)) : 0);

    const maxBalls = Math.max(6, partial.maxOvers * 6);
    const ballsRemaining = Math.max(0, maxBalls - partial.legalBalls);
    const currentRunRate =
      partial.legalBalls > 0 ? Number(((partial.runs / partial.legalBalls) * 6).toFixed(2)) : 0;
    const runsNeeded =
      partial.targetRuns !== null && partial.inningsNum === 2
        ? Math.max(0, partial.targetRuns - partial.runs)
        : null;
    const requiredRunRate =
      runsNeeded !== null
        ? ballsRemaining > 0
          ? Number(((runsNeeded / ballsRemaining) * 6).toFixed(2))
          : runsNeeded > 0
            ? 99
            : 0
        : null;

    const strikerStrikeRate =
      partial.strikerBalls > 0
        ? Number(((partial.strikerRuns / partial.strikerBalls) * 100).toFixed(1))
        : 0;
    const nonStrikerBalls = partial.nonStrikerBalls ?? 0;
    const nonStrikerRuns = partial.nonStrikerRuns ?? 0;
    const nonStrikerStrikeRate =
      nonStrikerBalls > 0 ? Number(((nonStrikerRuns / nonStrikerBalls) * 100).toFixed(1)) : 0;

    const ppLimit =
      partial.powerplayOversLimit ??
      (partial.maxOvers >= 20
        ? 6
        : partial.maxOvers >= 10
          ? Math.max(2, Math.round(partial.maxOvers * 0.3))
          : partial.maxOvers >= 5
            ? 2
            : 1);
    const currentOverIdx = Math.floor(partial.legalBalls / 6);
    const ppRemaining = partial.isPowerplay ? Math.max(0, ppLimit - currentOverIdx) : 0;

    const momentum = classifyMatchMomentum(
      {
        runs: partial.runs,
        legalBalls: partial.legalBalls,
        maxOvers: partial.maxOvers,
        targetRuns: partial.targetRuns,
        inningsNum: partial.inningsNum,
        consecutiveDots: this.consecutiveDots,
        recentWicketsIn12Balls: recentWickets,
      },
      recentBoundaries
    );

    const built: CommentaryMatchContext = {
      ...partial,
      partnershipRuns: this.partnershipRuns,
      partnershipBalls: this.partnershipBalls,
      previousBallRuns: this.previousBallRuns,
      previousBallWasWicket: this.previousBallWasWicket,
      previousBallWasBoundary: this.previousBallWasBoundary,
      consecutiveDots: this.consecutiveDots,
      recentWicketsIn12Balls: recentWickets,
      strikerStrikeRate: partial.strikerStrikeRate ?? strikerStrikeRate,
      nonStrikerRuns,
      nonStrikerBalls,
      nonStrikerStrikeRate,
      bowlerOvers,
      bowlerRunsConceded,
      bowlerWickets,
      bowlerEconomy,
      overHistory: partial.overHistory ?? [...this.overHistory],
      lastBowlerName: partial.lastBowlerName ?? this.lastBowlerName,
      lastBowlerStyle: partial.lastBowlerStyle ?? this.lastBowlerStyle,
      powerplayOversLimit: ppLimit,
      powerplayOversRemaining: ppRemaining,
      currentRunRate,
      requiredRunRate,
      runsNeeded,
      ballsRemaining,
      momentum,
      recentBoundariesIn12Balls: recentBoundaries,
    };

    this.latestContext = built;
    return built;
  }

  public applyPreBallState(
    runs: number,
    isWide: boolean,
    isNoBall: boolean,
    hasDismissal: boolean,
    legalBallsAfter: number,
    bowlerName?: string,
    bowlerStyle: 'fast' | 'spin' = 'fast',
    isBoundary = false
  ): void {
    const isLegal = !isWide && !isNoBall;
    if (bowlerName) {
      const existing = this.bowlerSpells.get(bowlerName) ?? {
        name: bowlerName,
        style: bowlerStyle,
        legalBalls: 0,
        runsConceded: 0,
        wickets: 0,
        maidens: 0,
      };
      existing.runsConceded += runs;
      if (isLegal) existing.legalBalls += 1;
      if (hasDismissal) existing.wickets += 1;
      this.bowlerSpells.set(bowlerName, existing);
    }

    if (isBoundary) {
      this.boundaryBallsLog.push(legalBallsAfter);
      if (this.boundaryBallsLog.length > 12) {
        this.boundaryBallsLog.shift();
      }
    }

    if (hasDismissal) {
      this.wicketBallsLog.push(legalBallsAfter);
      if (this.wicketBallsLog.length > 10) {
        this.wicketBallsLog.shift();
      }
    } else {
      this.partnershipRuns += runs;
      if (isLegal) {
        this.partnershipBalls += 1;
      }
    }
  }

  public applyPostBallMemory(
    runs: number,
    isFour: boolean,
    isSix: boolean,
    isWide: boolean,
    isNoBall: boolean,
    hasDismissal: boolean
  ): void {
    this.previousBallRuns = runs;
    this.previousBallWasWicket = hasDismissal;
    this.previousBallWasBoundary = isFour || isSix;

    if (isFour || isSix) {
      this.consecutiveBoundaries += 1;
    } else {
      this.consecutiveBoundaries = 0;
    }

    if (runs === 0 && !isWide && !isNoBall && !hasDismissal) {
      this.consecutiveDots += 1;
    } else {
      this.consecutiveDots = 0;
    }

    if (hasDismissal) {
      this.partnershipRuns = 0;
      this.partnershipBalls = 0;
      this.lastPartnershipMilestone = 0;
    }
  }
}

export { CommentaryContextStore as MatchContextManager };
