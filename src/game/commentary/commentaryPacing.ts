import type { CommentaryMatchContext } from './commentaryGenerator';
import type { ActiveSpeechLanguage } from './commentaryLanguageManager';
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
 * - Hindi (`lang === 'hi'`) uses a calmer, broadcaster-like routine frequency so dots and singles
 *   do not trigger relentlessly back-to-back while boundaries, sixes, wickets, and key moments stay vivid.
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
    lang?: ActiveSpeechLanguage;
    runs?: number;
  }): PacingDecision {
    const { eventType, ctx, consecutiveSilentBalls, timeSinceLastSpokenMs, lang, runs } = params;
    const phase = classifyMatchPhase(ctx);
    const pressure = classifyPressureLevel(ctx);

    if (lang === 'hi') {
      return this.evaluateHindi(eventType, ctx, phase, pressure, consecutiveSilentBalls, timeSinceLastSpokenMs, runs);
    }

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

    // Routine deliveries (dots / singles / doubles / triples): dynamic ~46% baseline, scaling quickly with silence
    let probability = 0.46;
    if (phase === 'powerplay') probability += 0.08;
    if (phase === 'death') probability += 0.24;
    if (pressure === 'medium') probability += 0.08;
    if (pressure === 'high') probability += 0.16;
    if (pressure === 'clutch') probability += 0.32;
    if (ctx.consecutiveDots >= 2) probability += 0.25;
    if (ctx.consecutiveDots >= 3) probability += 0.20;
    if (ctx.previousBallWasWicket || ctx.previousBallWasBoundary) probability -= 0.08;
    if (consecutiveSilentBalls === 1) probability += 0.24;
    if (consecutiveSilentBalls === 2) probability += 0.38;
    if (consecutiveSilentBalls >= 3) probability = 1.0;

    // Gentle cooldown right after a rapid exchange so stadium ambience still breathes
    if (timeSinceLastSpokenMs > 0 && timeSinceLastSpokenMs < 1800 && pressure !== 'clutch' && consecutiveSilentBalls < 2) {
      probability *= 0.72;
    }

    const clamped = Math.max(0.2, Math.min(1, probability));
    const shouldSpeak = this.rng() < clamped;
    const preferPair =
      shouldSpeak &&
      (ctx.consecutiveDots >= 3 ||
        (phase === 'death' && pressure === 'clutch' && this.rng() < 0.4) ||
        (consecutiveSilentBalls >= 2 && this.rng() < 0.45));

    return {
      shouldSpeak,
      preferPair,
      reason: `routine_p_${clamped.toFixed(2)}`,
    };
  }

  private evaluateHindi(
    eventType: string,
    ctx: CommentaryMatchContext,
    phase: ReturnType<typeof classifyMatchPhase>,
    pressure: ReturnType<typeof classifyPressureLevel>,
    consecutiveSilentBalls: number,
    timeSinceLastSpokenMs: number,
    runs?: number
  ): PacingDecision {
    // Big/mandatory moments ALWAYS get natural, expressive Hindi commentary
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
          (pressure === 'high' || pressure === 'clutch' || this.rng() < 0.48));
      return { shouldSpeak: true, preferPair, reason: 'hi_mandatory_event' };
    }

    // Notable non-boundary events: selective unless pressure is high or many silent balls passed
    if (eventType === 'edge' || eventType === 'beaten' || eventType === 'fielding_save' || eventType === 'near_boundary') {
      let chance = pressure === 'clutch' || pressure === 'high' ? 0.76 : 0.44;
      if (timeSinceLastSpokenMs > 0 && timeSinceLastSpokenMs < 3_500 && pressure !== 'clutch') {
        chance *= 0.55;
      }
      const shouldSpeak = this.rng() < chance || consecutiveSilentBalls >= 5;
      return {
        shouldSpeak,
        preferPair: shouldSpeak && (pressure === 'high' || pressure === 'clutch') && this.rng() < 0.30,
        reason: 'hi_notable_moment',
      };
    }

    // Extras: keep routine wides quiet often; call no-balls reliably because free hit changes the game
    if (eventType === 'wide' || eventType === 'noball') {
      let chance = eventType === 'noball' ? 0.85 : pressure === 'high' || pressure === 'clutch' ? 0.62 : 0.24;
      if (eventType === 'wide' && timeSinceLastSpokenMs > 0 && timeSinceLastSpokenMs < 4_000 && pressure !== 'clutch') {
        chance *= 0.5;
      }
      return {
        shouldSpeak: this.rng() < chance,
        preferPair: eventType === 'noball' && (pressure === 'high' || pressure === 'clutch'),
        reason: 'hi_extra',
      };
    }

    // Routine deliveries: calm broadcast rhythm (dots often silent, singles/doubles occasional)
    let probability = 0.14; // default dot ball baseline
    if (eventType === 'runs') {
      if (runs === 3) {
        probability = 0.56;
      } else if (runs === 2) {
        probability = 0.32;
      } else {
        probability = 0.20; // single
      }
    }

    if (phase === 'powerplay') probability += 0.03;
    if (phase === 'death') probability += 0.14;
    if (pressure === 'medium') probability += 0.03;
    if (pressure === 'high') probability += 0.10;
    if (pressure === 'clutch') probability += 0.22;

    // Combine dot-ball streaks into natural pressure observations instead of narrating every single dot
    if (ctx.consecutiveDots >= 3) probability += 0.26;
    if (ctx.consecutiveDots >= 4) probability += 0.22;

    // Let wickets and boundaries breathe on the very next routine delivery
    if (ctx.previousBallWasWicket || ctx.previousBallWasBoundary) {
      probability *= 0.45;
    }

    // Gentle silence ramp so Hindi never feels robotic or relentlessly ball-by-ball
    if (consecutiveSilentBalls === 2) probability += 0.04;
    if (consecutiveSilentBalls === 3) probability += 0.10;
    if (consecutiveSilentBalls === 4) probability += 0.18;
    if (consecutiveSilentBalls === 5) probability += 0.26;
    if (consecutiveSilentBalls >= 6) probability = Math.max(probability, 0.82);
    if (consecutiveSilentBalls >= 8) probability = 1.0;

    // Stronger cooldown after recent speech so consecutive routine balls stay uncluttered
    if (timeSinceLastSpokenMs > 0 && timeSinceLastSpokenMs < 4_000 && pressure !== 'clutch' && consecutiveSilentBalls < 5) {
      probability *= 0.30;
    } else if (timeSinceLastSpokenMs > 0 && timeSinceLastSpokenMs < 8_000 && pressure !== 'clutch' && consecutiveSilentBalls < 4) {
      probability *= 0.60;
    }

    const clamped = Math.max(0.06, Math.min(1, probability));
    const shouldSpeak = this.rng() < clamped;
    const preferPair =
      shouldSpeak &&
      (ctx.consecutiveDots >= 4 || (phase === 'death' && pressure === 'clutch' && this.rng() < 0.28));

    return {
      shouldSpeak,
      preferPair,
      reason: `hi_routine_p_${clamped.toFixed(2)}`,
    };
  }
}
