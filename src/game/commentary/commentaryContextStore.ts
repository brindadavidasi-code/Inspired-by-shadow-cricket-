import type { CommentaryMatchContext } from './commentaryGenerator';
import type {
  CommentaryTurnMemory,
  MatchPhase,
  PressureLevel,
} from './commentaryTypes';

const MAX_TURN_MEMORY = 6;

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

/**
 * Single canonical context store shared between Option A (LLM) and Option B (local clips).
 * Decoupled from the match engine — holds verified match snapshots, short-term turn memory,
 * and forward-only recovery checkpoints so mode switches never repeat or lag behind play.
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
  private lastPowerplayState: boolean | null = null;
  private lastSituationBracket: string | null = null;
  private lastProcessedBallSeq = 0;
  private lastSpokenAtMs = 0;
  private turnMemory: CommentaryTurnMemory[] = [];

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
    this.lastPowerplayState = null;
    this.lastSituationBracket = null;
    this.lastProcessedBallSeq = 0;
    this.lastSpokenAtMs = 0;
    this.turnMemory = [];
  }

  public resetMatch(): void {
    this.resetInnings();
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

  public recordSilentBall(): void {
    this.consecutiveSilentBalls += 1;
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

  public buildContext(
    partial: Omit<
      CommentaryMatchContext,
      | 'partnershipRuns'
      | 'partnershipBalls'
      | 'previousBallRuns'
      | 'previousBallWasWicket'
      | 'previousBallWasBoundary'
      | 'consecutiveDots'
      | 'recentWicketsIn12Balls'
    >
  ): CommentaryMatchContext {
    const recentWickets = this.wicketBallsLog.filter(
      (ballNum) => partial.legalBalls - ballNum <= 12
    ).length;
    return {
      ...partial,
      partnershipRuns: this.partnershipRuns,
      partnershipBalls: this.partnershipBalls,
      previousBallRuns: this.previousBallRuns,
      previousBallWasWicket: this.previousBallWasWicket,
      previousBallWasBoundary: this.previousBallWasBoundary,
      consecutiveDots: this.consecutiveDots,
      recentWicketsIn12Balls: recentWickets,
    };
  }

  public applyPreBallState(
    runs: number,
    isWide: boolean,
    isNoBall: boolean,
    hasDismissal: boolean,
    legalBallsAfter: number
  ): void {
    const isLegal = !isWide && !isNoBall;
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
