import type { DeliverySpec, ShotOutcome } from '../types';
import { classifyMatchPhase, classifyPressureLevel } from './commentaryContextStore';
import type { CommentaryMatchContext } from './commentaryGenerator';
import type { ActiveSpeechLanguage } from './commentaryLanguageManager';
import type { CommentaryMemoryManager } from './commentaryMemory';
import type { CommentaryPacing } from './commentaryPacing';
import type {
  ActiveConversationThread,
  CommentaryCategory,
  CommentaryDecision,
  CommentarySpeaker,
  ConversationStyle,
  MatchLifecyclePhase,
  TopicCategory,
} from './commentaryTypes';

/**
 * Pure factual support validator — ensures the engine NEVER authorizes a topic
 * unless the current MatchContext genuinely supports it.
 */
export function isTopicFactuallySupported(
  topic: TopicCategory,
  ctx: CommentaryMatchContext | null
): boolean {
  if (!ctx) {
    return (
      topic === 'innings_break' ||
      topic === 'match_conclusion' ||
      topic === 'ball_action' ||
      topic === 'powerplay_tactics' ||
      topic === 'match_intro'
    );
  }

  const ballsLeft =
    ctx.ballsRemaining ?? Math.max(0, Math.max(6, ctx.maxOvers * 6) - ctx.legalBalls);
  const oversDone = ctx.overHistory?.length ?? Math.floor(ctx.legalBalls / 6);

  switch (topic) {
    case 'ball_action':
    case 'momentum_shift':
    case 'run_rate':
    case 'new_batter':
    case 'new_bowler':
    case 'milestone':
    case 'innings_break':
    case 'match_conclusion':
      return true;
    case 'chase_equation':
      return ctx.inningsNum === 2 && ctx.targetRuns !== null && ballsLeft > 0;
    case 'collapse':
      return ctx.recentWicketsIn12Balls >= 2 || (ctx.wickets >= 4 && ctx.legalBalls <= 36);
    case 'partnership':
      return ctx.partnershipRuns >= 15 && ctx.partnershipBalls >= 8;
    case 'powerplay_tactics':
    case 'field_restrictions':
      return ctx.maxOvers > 1;
    case 'bowler_spell':
      return ctx.legalBalls >= 2 && Boolean(ctx.bowlerName);
    case 'batter_form':
      return ctx.strikerBalls >= 5 || ctx.strikerRuns >= 10;
    case 'over_review':
      return oversDone >= 1;
    case 'final_overs':
      return ballsLeft > 0 && ballsLeft <= 18;
    case 'drinks_break':
      return ctx.maxOvers >= 10 && oversDone >= 4 && ballsLeft >= 12;
    case 'match_intro':
      return ctx.legalBalls <= 6;
    default:
      return false;
  }
}

/**
 * Structured 7-point CommentaryDecisionEngine:
 * 1. Interprets what is happening in the match
 * 2. Evaluates event priority (1..5)
 * 3. Checks CommentaryMemoryManager for discussed topics & repetitive styles
 * 4. Selects broadcast category & next tactical/narrative topic
 * 5. Chooses speaking commentator (Nitin vs Jocelyn) & organic conversation pattern
 * 6. Decides whether conversation should continue between deliveries or yield to play
 * 7. Verifies factual grounding against live match state before speaking
 */
export class CommentaryDecisionEngine {
  private readonly pacing: CommentaryPacing;
  private readonly rng: () => number;

  constructor(pacing: CommentaryPacing, rng: () => number = Math.random) {
    this.pacing = pacing;
    this.rng = rng;
  }

  public evaluateDelivery(params: {
    eventType: string;
    outcome: ShotOutcome;
    delivery: DeliverySpec | null;
    ctx: CommentaryMatchContext;
    memory: CommentaryMemoryManager;
    ballSeq: number;
    consecutiveSilentBalls: number;
    timeSinceLastSpokenMs: number;
    lifecyclePhase: MatchLifecyclePhase;
    lang?: ActiveSpeechLanguage;
  }): CommentaryDecision {
    const {
      eventType,
      outcome,
      delivery,
      ctx,
      memory,
      ballSeq,
      consecutiveSilentBalls,
      timeSinceLastSpokenMs,
      lifecyclePhase,
      lang,
    } = params;

    const pacingDecision = this.pacing.evaluate({
      eventType,
      ctx,
      consecutiveSilentBalls,
      timeSinceLastSpokenMs,
      lang,
      runs: outcome.runs,
    });

    const pressure = classifyPressureLevel(ctx);
    const phase = classifyMatchPhase(ctx);
    const priority = this.resolveDeliveryPriority(eventType, outcome, pressure);
    const tone = this.resolveDeliveryTone(eventType, outcome, pressure);

    if (!pacingDecision.shouldSpeak) {
      return {
        shouldSpeak: false,
        category: 'live_ball',
        topic: 'ball_action',
        priority,
        tone,
        conversationStyle: 'solo_lead',
        startingSpeaker: 'lead',
        targetTurns: 0,
        shouldContinueThread: false,
        yieldToLiveBall: lifecyclePhase === 'flight',
        factVerified: true,
        reason: pacingDecision.reason,
      };
    }

    const category: CommentaryCategory =
      eventType === 'match_win' || eventType === 'collapse'
        ? 'special_event'
        : outcome.dismissal || outcome.isSix || outcome.isFour || eventType === 'noball'
          ? 'live_ball'
          : (eventType === 'beaten' || eventType === 'edge' || ctx.consecutiveDots >= 3) &&
              this.rng() < 0.55
            ? 'tactical_analysis'
            : 'live_ball';

    const topic = this.selectDeliveryTopic(eventType, outcome, delivery, ctx, memory, ballSeq);
    const factVerified = isTopicFactuallySupported(topic, ctx);
    const { style, startingSpeaker, targetTurns } = this.chooseConversationPattern({
      eventType,
      priority,
      category,
      pressure,
      phase,
      preferPair: pacingDecision.preferPair,
      ctx,
      memory,
    });

    const ballsRemaining =
      ctx.ballsRemaining ?? Math.max(0, ctx.maxOvers * 6 - ctx.legalBalls);
    const shouldContinueThread =
      ballsRemaining > 1 &&
      (eventType === 'wicket' ||
        eventType === 'six' ||
        ctx.consecutiveDots >= 3 ||
        (category === 'tactical_analysis' && targetTurns >= 2 && this.rng() < 0.55));

    return {
      shouldSpeak: factVerified,
      category,
      topic: factVerified ? topic : 'ball_action',
      priority,
      tone,
      conversationStyle: style,
      startingSpeaker,
      targetTurns,
      shouldContinueThread,
      yieldToLiveBall: lifecyclePhase === 'flight',
      factVerified,
      reason: `${pacingDecision.reason}:${topic}:${style}`,
    };
  }

  public evaluateSpecialEvent(params: {
    eventType:
      | 'over_complete'
      | 'new_batter'
      | 'powerplay_start'
      | 'powerplay_end'
      | 'partnership'
      | 'fifty'
      | 'century'
      | 'collapse'
      | 'situation'
      | 'last_over'
      | 'run_chase'
      | 'toss'
      | 'innings_start'
      | 'innings_break'
      | 'match_win'
      | 'match_end'
      | 'pre_match';
    ctx: CommentaryMatchContext | null;
    memory: CommentaryMemoryManager;
    ballSeq: number;
    preferPair: boolean;
  }): CommentaryDecision {
    const { eventType, ctx, memory, preferPair } = params;
    const topic = this.mapSpecialEventToTopic(eventType);
    const factVerified = isTopicFactuallySupported(topic, ctx);

    const priority =
      eventType === 'century' ||
      eventType === 'collapse' ||
      eventType === 'match_win' ||
      eventType === 'match_end'
        ? 1
        : eventType === 'fifty' ||
            eventType === 'innings_break'
          ? 2
          : eventType === 'over_complete' ||
              eventType === 'new_batter' ||
              eventType === 'powerplay_start' ||
              eventType === 'powerplay_end' ||
              eventType === 'innings_start' ||
              eventType === 'toss' ||
              eventType === 'pre_match' ||
              eventType === 'partnership' ||
              eventType === 'last_over' ||
              eventType === 'run_chase' ||
              eventType === 'situation'
            ? 4
            : 3;

    const category: CommentaryCategory =
      eventType === 'over_complete' ||
      eventType === 'powerplay_start' ||
      eventType === 'powerplay_end'
        ? 'tactical_analysis'
        : eventType === 'partnership' ||
            eventType === 'situation' ||
            eventType === 'run_chase'
          ? 'general_discussion'
          : 'special_event';

    const tone =
      priority === 1
        ? 'climactic'
        : eventType === 'fifty' || eventType === 'last_over' || eventType === 'partnership'
          ? 'excited'
          : eventType === 'innings_break'
            ? 'calm'
            : 'focused';

    const pressure = ctx ? classifyPressureLevel(ctx) : 'medium';
    const recentStyleCount = memory.countConsecutiveSameStyle('short_exchange');

    let style: ConversationStyle = preferPair ? 'short_exchange' : 'solo_lead';
    let startingSpeaker: CommentarySpeaker = 'lead';
    let targetTurns = preferPair ? 2 : 1;

    if (
      eventType === 'over_complete' ||
      eventType === 'innings_break' ||
      eventType === 'collapse' ||
      eventType === 'last_over'
    ) {
      if (recentStyleCount >= 2 || pressure === 'clutch' || eventType === 'innings_break') {
        style = this.rng() < 0.4 ? 'disagreement' : 'extended_discussion';
        targetTurns = 3;
      } else {
        style = 'short_exchange';
        targetTurns = 2;
      }
    } else if (eventType === 'new_batter' && ctx && pressure !== 'low' && this.rng() < 0.55) {
      style = 'short_exchange';
      targetTurns = 2;
    } else if (eventType === 'partnership' && ctx && ctx.partnershipRuns >= 50) {
      style = 'short_exchange';
      targetTurns = 2;
    }

    if (eventType === 'situation' && recentStyleCount >= 1 && this.rng() < 0.45) {
      startingSpeaker = 'analyst';
    }

    return {
      shouldSpeak: factVerified,
      category,
      topic,
      priority,
      tone,
      conversationStyle: style,
      startingSpeaker,
      targetTurns,
      shouldContinueThread: eventType === 'over_complete' || eventType === 'innings_break',
      yieldToLiveBall: false,
      factVerified,
      reason: `special:${eventType}:${style}`,
    };
  }

  /**
   * Decides whether commentators should naturally continue talking or offer
   * tactical / general cricket analysis during between-ball gaps and quiet periods.
   */
  public evaluateBetweenBallGap(params: {
    ctx: CommentaryMatchContext | null;
    memory: CommentaryMemoryManager;
    activeThread: ActiveConversationThread | null;
    lifecyclePhase: MatchLifecyclePhase;
    ballSeq: number;
    timeSinceLastSpokenMs: number;
    lang?: ActiveSpeechLanguage;
    consecutiveSilentBalls?: number;
    lastBetweenBallBallSeq?: number;
    lastConversationTopic?: TopicCategory | null;
  }): CommentaryDecision {
    const {
      ctx,
      memory,
      activeThread,
      lifecyclePhase,
      ballSeq,
      timeSinceLastSpokenMs,
      lang,
      consecutiveSilentBalls = 0,
      lastBetweenBallBallSeq = -10,
      lastConversationTopic = null,
    } = params;

    // Never speak filler during active ball delivery or end of match
    if (
      lifecyclePhase === 'flight' ||
      lifecyclePhase === 'bowling_release' ||
      lifecyclePhase === 'runup' ||
      lifecyclePhase === 'match_end' ||
      !ctx
    ) {
      return {
        shouldSpeak: false,
        category: 'general_discussion',
        topic: 'momentum_shift',
        priority: 4,
        tone: 'calm',
        conversationStyle: 'followup',
        startingSpeaker: 'analyst',
        targetTurns: 0,
        shouldContinueThread: false,
        yieldToLiveBall: true,
        factVerified: false,
        reason: 'live_ball_active',
      };
    }

    const ballsLeft = ctx.ballsRemaining ?? Math.max(0, ctx.maxOvers * 6 - ctx.legalBalls);
    if (ballsLeft <= 0 && lifecyclePhase !== 'innings_break') {
      return {
        shouldSpeak: false,
        category: 'general_discussion',
        topic: 'match_conclusion',
        priority: 4,
        tone: 'calm',
        conversationStyle: 'followup',
        startingSpeaker: 'analyst',
        targetTurns: 0,
        shouldContinueThread: false,
        yieldToLiveBall: false,
        factVerified: false,
        reason: 'innings_finished',
      };
    }

    if (lang === 'hi') {
      return this.evaluateHindiBetweenBallGap({
        ctx,
        memory,
        activeThread,
        lifecyclePhase,
        ballSeq,
        timeSinceLastSpokenMs,
        consecutiveSilentBalls,
        lastBetweenBallBallSeq,
        lastConversationTopic,
      });
    }

    // Require brief breathing room before starting between-ball commentary
    const minQuietMs =
      lifecyclePhase === 'over_break' || lifecyclePhase === 'innings_break'
        ? 850
        : 1_050;
    if (timeSinceLastSpokenMs < minQuietMs) {
      return {
        shouldSpeak: false,
        category: 'general_discussion',
        topic: 'momentum_shift',
        priority: 4,
        tone: 'calm',
        conversationStyle: 'followup',
        startingSpeaker: 'analyst',
        targetTurns: 0,
        shouldContinueThread: false,
        yieldToLiveBall: false,
        factVerified: false,
        reason: 'too_soon_after_last_speech',
      };
    }

    // 1. Continue an active conversation thread if unfinished & still relevant
    if (
      activeThread &&
      activeThread.awaitingContinuation &&
      !activeThread.interruptedByLiveBall &&
      ballSeq - activeThread.startedAtBallSeq <= 1 &&
      isTopicFactuallySupported(activeThread.nextFollowUpTopic ?? activeThread.topic, ctx)
    ) {
      const followTopic = activeThread.nextFollowUpTopic ?? activeThread.topic;
      const nextSpeaker: CommentarySpeaker =
        activeThread.lastSpeaker === 'lead' ? 'analyst' : 'lead';
      const style: ConversationStyle =
        activeThread.turnsCompleted >= 2 && this.rng() < 0.35 ? 'disagreement' : 'followup';

      return {
        shouldSpeak: true,
        category: activeThread.category === 'live_ball' ? 'tactical_analysis' : activeThread.category,
        topic: followTopic,
        priority: 4,
        tone: classifyPressureLevel(ctx) === 'clutch' ? 'excited' : 'focused',
        conversationStyle: style,
        startingSpeaker: nextSpeaker,
        targetTurns: style === 'followup' && this.rng() < 0.45 ? 2 : 1,
        shouldContinueThread: false,
        yieldToLiveBall: false,
        factVerified: true,
        reason: `thread_continuation:${followTopic}`,
      };
    }

    // 2. Otherwise pick a fresh, factually supported tactical or general discussion topic not on cooldown
    const candidateTopics: Array<{ topic: TopicCategory; category: CommentaryCategory }> = [
      { topic: 'chase_equation', category: 'general_discussion' },
      { topic: 'final_overs', category: 'general_discussion' },
      { topic: 'match_intro', category: 'general_discussion' },
      { topic: 'bowler_spell', category: 'tactical_analysis' },
      { topic: 'partnership', category: 'general_discussion' },
      { topic: 'batter_form', category: 'tactical_analysis' },
      { topic: 'powerplay_tactics', category: 'tactical_analysis' },
      { topic: 'field_restrictions', category: 'tactical_analysis' },
      { topic: 'over_review', category: 'general_discussion' },
      { topic: 'run_rate', category: 'tactical_analysis' },
      { topic: 'momentum_shift', category: 'general_discussion' },
      { topic: 'drinks_break', category: 'special_event' },
    ];

    for (const candidate of candidateTopics) {
      if (!isTopicFactuallySupported(candidate.topic, ctx)) continue;
      if (memory.isTopicOnCooldown(candidate.topic, ballSeq, candidate.topic === 'drinks_break' ? 30 : 3)) {
        continue;
      }

      const startingSpeaker: CommentarySpeaker =
        candidate.category === 'tactical_analysis'
          ? 'analyst'
          : memory.getLastSpeaker() === 'lead'
            ? 'analyst'
            : 'lead';

      const style: ConversationStyle =
        lifecyclePhase === 'over_break' || lifecyclePhase === 'innings_break'
          ? this.rng() < 0.35
            ? 'disagreement'
            : 'short_exchange'
          : this.rng() < 0.5
            ? 'short_exchange'
            : startingSpeaker === 'analyst'
              ? 'solo_analyst'
              : 'solo_lead';

      return {
        shouldSpeak: true,
        category: candidate.category,
        topic: candidate.topic,
        priority: 4,
        tone: ctx.momentum === 'tense_chase' ? 'excited' : 'calm',
        conversationStyle: style,
        startingSpeaker,
        targetTurns: style === 'short_exchange' || style === 'disagreement' ? 2 : 1,
        shouldContinueThread: false,
        yieldToLiveBall: false,
        factVerified: true,
        reason: `between_ball:${candidate.topic}:${style}`,
      };
    }

    return {
      shouldSpeak: false,
      category: 'general_discussion',
      topic: 'momentum_shift',
      priority: 4,
      tone: 'calm',
      conversationStyle: 'solo_lead',
      startingSpeaker: 'lead',
      targetTurns: 0,
      shouldContinueThread: false,
      yieldToLiveBall: false,
      factVerified: false,
      reason: 'no_novel_supported_topic',
    };
  }

  private evaluateHindiBetweenBallGap(params: {
    ctx: CommentaryMatchContext;
    memory: CommentaryMemoryManager;
    activeThread: ActiveConversationThread | null;
    lifecyclePhase: MatchLifecyclePhase;
    ballSeq: number;
    timeSinceLastSpokenMs: number;
    consecutiveSilentBalls: number;
    lastBetweenBallBallSeq: number;
    lastConversationTopic: TopicCategory | null;
  }): CommentaryDecision {
    const {
      ctx,
      memory,
      lifecyclePhase,
      ballSeq,
      timeSinceLastSpokenMs,
      consecutiveSilentBalls,
      lastBetweenBallBallSeq,
      lastConversationTopic,
    } = params;

    const isBreak = lifecyclePhase === 'over_break' || lifecyclePhase === 'innings_break';
    const silent = (reason: string): CommentaryDecision => ({
      shouldSpeak: false,
      category: 'general_discussion',
      topic: 'momentum_shift',
      priority: 4,
      tone: 'calm',
      conversationStyle: 'short_exchange',
      startingSpeaker: 'lead',
      targetTurns: 0,
      shouldContinueThread: false,
      yieldToLiveBall: false,
      factVerified: false,
      reason,
    });

    // Avoid starting a quiet-period conversation right after a wicket, four, or six during normal play
    if (!isBreak && (ctx.previousBallWasWicket || ctx.previousBallWasBoundary)) {
      return silent('hi_post_big_moment_cooldown');
    }

    // Require genuine breathing room before opening a two-commentator Hindi conversation
    const minQuietMs = isBreak ? 1_800 : 3_600;
    if (timeSinceLastSpokenMs < minQuietMs) {
      return silent('too_soon_after_last_speech');
    }

    // During routine play (outside over/innings breaks), wait for a real quiet spell rather than every silent ball
    if (!isBreak) {
      const longSilence =
        consecutiveSilentBalls >= 2 ||
        ctx.consecutiveDots >= 2 ||
        timeSinceLastSpokenMs >= 6_500;
      if (!longSilence) {
        return silent('hi_wait_for_longer_quiet');
      }
      if (lastBetweenBallBallSeq >= 0 && ballSeq - lastBetweenBallBallSeq < 3) {
        return silent('hi_conversation_cooldown');
      }
    } else if (lastBetweenBallBallSeq >= 0 && ballSeq - lastBetweenBallBallSeq < 1 && lifecyclePhase === 'over_break') {
      return silent('hi_over_break_already_discussed');
    }

    // Context-aware topic priority so Hindi conversations always match what's unfolding on the field
    const baseCandidates: Array<{ topic: TopicCategory; category: CommentaryCategory }> = [];
    if (lifecyclePhase === 'innings_break') {
      baseCandidates.push({ topic: 'innings_break', category: 'general_discussion' });
    }
    if (lifecyclePhase === 'over_break') {
      baseCandidates.push({ topic: 'over_review', category: 'general_discussion' });
    }
    if (ctx.inningsNum === 2 && ctx.targetRuns !== null && (ctx.ballsRemaining ?? 99) <= 24) {
      baseCandidates.push(
        { topic: 'chase_equation', category: 'general_discussion' },
        { topic: 'final_overs', category: 'general_discussion' }
      );
    }
    if (ctx.consecutiveDots >= 2 || ctx.momentum === 'bowling_squeeze') {
      baseCandidates.push(
        { topic: 'bowler_spell', category: 'tactical_analysis' },
        { topic: 'field_restrictions', category: 'tactical_analysis' },
        { topic: 'momentum_shift', category: 'general_discussion' }
      );
    }
    if (ctx.isPowerplay) {
      baseCandidates.push(
        { topic: 'powerplay_tactics', category: 'tactical_analysis' },
        { topic: 'field_restrictions', category: 'tactical_analysis' }
      );
    }
    if (ctx.partnershipRuns >= 25) {
      baseCandidates.push({ topic: 'partnership', category: 'general_discussion' });
    }
    if (ctx.strikerBalls >= 5 || ctx.strikerRuns >= 10) {
      baseCandidates.push({ topic: 'batter_form', category: 'tactical_analysis' });
    }

    // Append general fallbacks to keep topic rotation alive without repeating recent ones
    const fallbackPool: Array<{ topic: TopicCategory; category: CommentaryCategory }> = [
      { topic: 'bowler_spell', category: 'tactical_analysis' },
      { topic: 'batter_form', category: 'tactical_analysis' },
      { topic: 'partnership', category: 'general_discussion' },
      { topic: 'field_restrictions', category: 'tactical_analysis' },
      { topic: 'powerplay_tactics', category: 'tactical_analysis' },
      { topic: 'chase_equation', category: 'general_discussion' },
      { topic: 'final_overs', category: 'general_discussion' },
      { topic: 'over_review', category: 'general_discussion' },
      { topic: 'momentum_shift', category: 'general_discussion' },
      { topic: 'drinks_break', category: 'special_event' },
    ];
    const seen = new Set(baseCandidates.map((c) => c.topic));
    for (const item of fallbackPool) {
      if (!seen.has(item.topic)) {
        baseCandidates.push(item);
        seen.add(item.topic);
      }
    }

    const supported = baseCandidates.filter((c) => {
      if (!isTopicFactuallySupported(c.topic, ctx)) return false;
      const cd = c.topic === 'drinks_break' ? 30 : 6;
      return !memory.isTopicOnCooldown(c.topic, ballSeq, cd);
    });

    // Strongly avoid repeating the immediately preceding conversation topic if another supported topic exists
    const nonRepeating = supported.filter((c) => c.topic !== lastConversationTopic);
    const chosen = nonRepeating[0] ?? supported[0];
    if (!chosen) {
      return silent('no_novel_supported_topic');
    }

    const repeatedShort = memory.countConsecutiveSameStyle('short_exchange');
    const repeatedDisagree = memory.countConsecutiveSameStyle('disagreement');
    let style: ConversationStyle;
    if (isBreak && repeatedShort >= 1 && repeatedDisagree === 0 && this.rng() < 0.55) {
      style = 'disagreement';
    } else if (repeatedShort >= 2) {
      style = 'disagreement';
    } else if (!isBreak && this.rng() < 0.35) {
      style = 'disagreement';
    } else {
      style = 'short_exchange';
    }

    // Alternate which commentator opens naturally so conversations feel organic rather than rigid Q&A
    const lastSpeaker = memory.getLastSpeaker();
    const startingSpeaker: CommentarySpeaker =
      chosen.category === 'tactical_analysis' && lastSpeaker === 'lead'
        ? 'analyst'
        : lastSpeaker === 'analyst'
          ? 'lead'
          : this.rng() < 0.45
            ? 'analyst'
            : 'lead';

    const targetTurns = isBreak && (ctx.momentum === 'tense_chase' || this.rng() < 0.35) ? 3 : 2;

    return {
      shouldSpeak: true,
      category: chosen.category,
      topic: chosen.topic,
      priority: 4,
      tone: ctx.momentum === 'tense_chase' || classifyPressureLevel(ctx) === 'clutch' ? 'excited' : 'calm',
      conversationStyle: style,
      startingSpeaker,
      targetTurns,
      shouldContinueThread: false,
      yieldToLiveBall: false,
      factVerified: true,
      reason: `hi_between_ball:${chosen.topic}:${style}`,
    };
  }

  private resolveDeliveryPriority(
    eventType: string,
    outcome: ShotOutcome,
    pressure: ReturnType<typeof classifyPressureLevel>
  ): 1 | 2 | 3 | 4 | 5 {
    if (eventType === 'match_win' || outcome.dismissal || eventType === 'collapse') return 1;
    if (outcome.isSix || outcome.isFour) return 2;
    if (eventType === 'fielding_save' || eventType === 'near_boundary' || outcome.isNoBall) return 3;
    if (pressure === 'clutch' && (eventType === 'beaten' || eventType === 'edge')) return 4;
    return 5;
  }

  private resolveDeliveryTone(
    eventType: string,
    outcome: ShotOutcome,
    pressure: ReturnType<typeof classifyPressureLevel>
  ): 'calm' | 'focused' | 'excited' | 'climactic' {
    if (eventType === 'match_win' || outcome.dismissal || outcome.isSix) return 'climactic';
    if (outcome.isFour || eventType === 'fielding_save' || outcome.isNoBall) return 'excited';
    if (eventType === 'beaten' || eventType === 'edge' || pressure === 'high' || pressure === 'clutch') {
      return 'focused';
    }
    return 'calm';
  }

  private selectDeliveryTopic(
    eventType: string,
    outcome: ShotOutcome,
    _delivery: DeliverySpec | null,
    ctx: CommentaryMatchContext,
    memory: CommentaryMemoryManager,
    ballSeq: number
  ): TopicCategory {
    if (eventType === 'match_win') return 'match_conclusion';
    if (outcome.dismissal && ctx.recentWicketsIn12Balls >= 2) return 'collapse';
    if (outcome.dismissal) return 'ball_action';

    if (
      (eventType === 'beaten' || eventType === 'edge' || ctx.consecutiveDots >= 3) &&
      !memory.isTopicOnCooldown('bowler_spell', ballSeq, 4) &&
      isTopicFactuallySupported('bowler_spell', ctx)
    ) {
      return 'bowler_spell';
    }

    if (
      (outcome.isFour || outcome.isSix) &&
      ctx.strikerRuns >= 20 &&
      !memory.isTopicOnCooldown('batter_form', ballSeq, 5) &&
      this.rng() < 0.45
    ) {
      return 'batter_form';
    }

    if (
      ctx.inningsNum === 2 &&
      ctx.targetRuns !== null &&
      (ctx.ballsRemaining ?? 99) <= 18 &&
      !memory.isTopicOnCooldown('chase_equation', ballSeq, 4) &&
      this.rng() < 0.4
    ) {
      return 'chase_equation';
    }

    if (
      ctx.isPowerplay &&
      outcome.runs <= 1 &&
      !memory.isTopicOnCooldown('powerplay_tactics', ballSeq, 6) &&
      this.rng() < 0.35
    ) {
      return 'powerplay_tactics';
    }

    return 'ball_action';
  }

  private chooseConversationPattern(params: {
    eventType: string;
    priority: 1 | 2 | 3 | 4 | 5;
    category: CommentaryCategory;
    pressure: ReturnType<typeof classifyPressureLevel>;
    phase: ReturnType<typeof classifyMatchPhase>;
    preferPair: boolean;
    ctx: CommentaryMatchContext;
    memory: CommentaryMemoryManager;
  }): {
    style: ConversationStyle;
    startingSpeaker: CommentarySpeaker;
    targetTurns: number;
  } {
    const { eventType, priority, category, pressure, preferPair, ctx, memory } = params;

    const repeatedShort = memory.countConsecutiveSameStyle('short_exchange');
    const repeatedSoloLead = memory.countConsecutiveSameStyle('solo_lead');
    const lastSpeaker = memory.getLastSpeaker();

    // Climactic wickets / wins / big pressure sixes get multi-turn discussions
    if (priority === 1) {
      if (ctx.recentWicketsIn12Balls >= 2 || pressure === 'clutch') {
        return {
          style: 'extended_discussion',
          startingSpeaker: 'lead',
          targetTurns: 3,
        };
      }
      if (repeatedShort >= 2 && this.rng() < 0.5) {
        return {
          style: 'extended_discussion',
          startingSpeaker: 'lead',
          targetTurns: 3,
        };
      }
      return {
        style: 'short_exchange',
        startingSpeaker: 'lead',
        targetTurns: 2,
      };
    }

    if (priority === 2) {
      if (preferPair && repeatedShort < 2) {
        return {
          style: this.rng() < 0.25 ? 'disagreement' : 'short_exchange',
          startingSpeaker: 'lead',
          targetTurns: this.rng() < 0.25 ? 3 : 2,
        };
      }
      if (preferPair) {
        return {
          style: 'extended_discussion',
          startingSpeaker: 'lead',
          targetTurns: 3,
        };
      }
      return {
        style: 'solo_lead',
        startingSpeaker: 'lead',
        targetTurns: 1,
      };
    }

    // Tactical observations or consecutive dots: let Jocelyn initiate spontaneously!
    if (category === 'tactical_analysis' || eventType === 'beaten' || eventType === 'edge') {
      if (preferPair) {
        const analystStarts = lastSpeaker === 'lead' || repeatedShort >= 1;
        return {
          style: analystStarts && this.rng() < 0.45 ? 'disagreement' : 'short_exchange',
          startingSpeaker: analystStarts ? 'analyst' : 'lead',
          targetTurns: analystStarts && this.rng() < 0.45 ? 3 : 2,
        };
      }
      if (repeatedSoloLead >= 1 || this.rng() < 0.65) {
        return {
          style: 'solo_analyst',
          startingSpeaker: 'analyst',
          targetTurns: 1,
        };
      }
    }

    // Break rigid solo_lead streaks naturally with solo_analyst or short_exchange
    if (repeatedSoloLead >= 2) {
      return this.rng() < 0.5
        ? { style: 'solo_analyst', startingSpeaker: 'analyst', targetTurns: 1 }
        : { style: 'short_exchange', startingSpeaker: 'lead', targetTurns: 2 };
    }

    if (preferPair) {
      return {
        style: 'short_exchange',
        startingSpeaker: lastSpeaker === 'lead' && this.rng() < 0.35 ? 'analyst' : 'lead',
        targetTurns: 2,
      };
    }

    return {
      style: 'solo_lead',
      startingSpeaker: 'lead',
      targetTurns: 1,
    };
  }

  private mapSpecialEventToTopic(eventType: string): TopicCategory {
    switch (eventType) {
      case 'over_complete':
        return 'over_review';
      case 'new_batter':
        return 'new_batter';
      case 'powerplay_start':
      case 'powerplay_end':
        return 'powerplay_tactics';
      case 'partnership':
        return 'partnership';
      case 'fifty':
      case 'century':
        return 'milestone';
      case 'collapse':
        return 'collapse';
      case 'last_over':
        return 'final_overs';
      case 'run_chase':
        return 'chase_equation';
      case 'innings_break':
        return 'innings_break';
      case 'match_win':
      case 'match_end':
        return 'match_conclusion';
      case 'pre_match':
      case 'toss':
      case 'innings_start':
        return 'match_intro';
      case 'situation':
      default:
        return 'momentum_shift';
    }
  }
}
