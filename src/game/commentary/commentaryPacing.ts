import type { CommentaryMatchContext } from './commentaryGenerator';
import { classifyMatchPhase, classifyPressureLevel } from './commentaryContextStore';

export interface PacingDecision {
  shouldSpeak: boolean;
  preferPair: boolean;
  reason: string;
}

const MANDATORY_EVENT_TYPES = new Set([
  'wicket',
  'collapse',
  'six',
  'four',
  'fifty',
  'century',
  'partnership',
  'over_complete',
  'powerplay_start',
  'powerplay_end',
  'last_over',
  'toss',
  'innings_start',
  'innings_break',
  'match_win',
  'match_end',
  'new_batter',
]);

/**
 * Dynamic selective pacing engine.
 * - Starts around a 30–40% target for quiet routine deliveries (NOT a rigid cap).
 * - Scales upward naturally with match tension, death overs, chase pressure, streaks, and silence duration.
 * - 100% of important match events always speak.
 */
export class CommentaryPacing {
  private readonly rng: () => number;

  constructor(rng: () => number = Math.random) {
    this.rng = rng;
  }

  public evaluate(params: {
    eventType: string;
    ctx: CommentaryMatchContext;
    consecutiveSilentBalls: number;
    timeSinceLastSpokenMs: number;
    nowMs?: number;
  }): PacingDecision {
    const { eventType, ctx, consecutiveSilentBalls, timeSinceLastSpokenMs } = params;
    const phase = classifyMatchPhase(ctx);
    const pressure = classifyPressureLevel(ctx);

    // Mandatory match events ALWAYS get commentary
    if (MANDATORY_EVENT_TYPES.has(eventType)) {
      const preferPair =
        eventType === 'wicket' ||
        eventType === 'collapse' ||
        eventType === 'century' ||
        eventType === 'match_win' ||
        eventType === 'match_end' ||
        eventType === 'last_over' ||
        eventType === 'innings_break' ||
        ((eventType === 'six' || eventType === 'four' || eventType === 'fifty' || eventType === 'over_complete') &&
          (pressure === 'high' || pressure === 'clutch' || this.rng() < 0.45));
      return { shouldSpeak: true, preferPair, reason: 'mandatory_event' };
    }

    // Exciting non-scoring moments (edges, beaten, fielding saves) usually merit a reaction
    if (eventType === 'edge' || eventType === 'beaten' || eventType === 'fielding_save' || eventType === 'near_boundary') {
      const chance = pressure === 'clutch' || pressure === 'high' ? 0.92 : 0.72;
      const shouldSpeak = this.rng() < chance || consecutiveSilentBalls >= 2;
      return {
        shouldSpeak,
        preferPair: shouldSpeak && (pressure === 'high' || pressure === 'clutch') && this.rng() < 0.35,
        reason: 'notable_moment',
      };
    }

    // Extras (wide / noball) speak more often under death/high pressure
    if (eventType === 'wide' || eventType === 'noball') {
      const chance = eventType === 'noball' ? 0.9 : pressure === 'high' || pressure === 'clutch' ? 0.85 : 0.45;
      return {
        shouldSpeak: this.rng() < chance,
        preferPair: eventType === 'noball' && (pressure === 'high' || pressure === 'clutch'),
        reason: 'extra',
      };
    }

    // Routine deliveries (dots / singles / doubles / triples): dynamic ~35% baseline
    let probability = 0.35;
    if (phase === 'powerplay') probability += 0.08;
    if (phase === 'death') probability += 0.25;
    if (pressure === 'medium') probability += 0.06;
    if (pressure === 'high') probability += 0.16;
    if (pressure === 'clutch') probability += 0.32;
    if (ctx.consecutiveDots >= 3) probability += 0.38;
    if (ctx.previousBallWasWicket || ctx.previousBallWasBoundary) probability -= 0.15;
    if (consecutiveSilentBalls >= 3) probability += 0.35;
    if (consecutiveSilentBalls >= 4) probability = 1.0;

    // Slight cooldown right after a long spoken exchange so stadium ambience breathes
    if (timeSinceLastSpokenMs > 0 && timeSinceLastSpokenMs < 3500 && pressure !== 'clutch') {
      probability *= 0.45;
    }

    const clamped = Math.max(0.15, Math.min(1, probability));
    const shouldSpeak = this.rng() < clamped;
    const preferPair =
      shouldSpeak &&
      (ctx.consecutiveDots >= 3 || (phase === 'death' && pressure === 'clutch' && this.rng() < 0.35));

    return {
      shouldSpeak,
      preferPair,
      reason: `routine_p_${clamped.toFixed(2)}`,
    };
  }
}
