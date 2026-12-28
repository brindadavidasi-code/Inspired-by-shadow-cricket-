import type {
  ActiveConversationThread,
  CommentaryDecision,
  CommentarySpeaker,
  TopicCategory,
} from './commentaryTypes';

function pickFollowUpTopic(primary: TopicCategory): TopicCategory | null {
  switch (primary) {
    case 'ball_action':
      return 'bowler_spell';
    case 'bowler_spell':
      return 'batter_form';
    case 'collapse':
      return 'partnership';
    case 'over_review':
      return 'momentum_shift';
    case 'powerplay_tactics':
      return 'field_restrictions';
    case 'new_batter':
      return 'partnership';
    case 'batter_form':
      return 'chase_equation';
    case 'chase_equation':
      return 'final_overs';
    default:
      return null;
  }
}

/**
 * Manages continuous broadcast conversation arcs between Nitin ('lead') and Jocelyn ('analyst'):
 * - Supports 1..4 turn exchanges, spontaneous analyst observations, follow-ups, and disagreements.
 * - Tracks interrupted threads when live deliveries demand immediate ball-by-ball focus.
 */
export class CommentaryConversationManager {
  private activeThread: ActiveConversationThread | null = null;
  private threadSeq = 0;

  public resetInnings(): void {
    this.activeThread = null;
  }

  public resetMatch(): void {
    this.activeThread = null;
    this.threadSeq = 0;
  }

  public getActiveThread(): ActiveConversationThread | null {
    return this.activeThread ? { ...this.activeThread } : null;
  }

  public markInterruptedByLiveBall(): void {
    if (this.activeThread && this.activeThread.awaitingContinuation) {
      this.activeThread.interruptedByLiveBall = true;
      this.activeThread.awaitingContinuation = false;
    }
  }

  /**
   * Builds a natural speaker sequence for the requested decision while tracking
   * whether follow-up discussion should naturally continue between deliveries.
   */
  public planSpeakerSequence(
    decision: CommentaryDecision,
    ballSeq: number,
    nowMs = Date.now()
  ): { thread: ActiveConversationThread; speakers: CommentarySpeaker[] } {
    const isFollowUp = decision.conversationStyle === 'followup' && this.activeThread !== null;
    const count = Math.max(1, Math.min(4, decision.targetTurns || 1));

    const speakers: CommentarySpeaker[] = [];
    let current: CommentarySpeaker = decision.startingSpeaker;
    for (let i = 0; i < count; i += 1) {
      speakers.push(current);
      current = current === 'lead' ? 'analyst' : 'lead';
    }

    const lastSpeaker = speakers[speakers.length - 1];
    const followTopic = pickFollowUpTopic(decision.topic);

    if (isFollowUp && this.activeThread) {
      this.activeThread.turnsCompleted += speakers.length;
      this.activeThread.lastSpeaker = lastSpeaker;
      this.activeThread.awaitingContinuation = false;
      this.activeThread.interruptedByLiveBall = false;
      return {
        thread: { ...this.activeThread },
        speakers,
      };
    }

    const thread: ActiveConversationThread = {
      threadId: `thread_${++this.threadSeq}`,
      topic: decision.topic,
      category: decision.category,
      style: decision.conversationStyle,
      startedAtBallSeq: ballSeq,
      targetTurns: decision.shouldContinueThread ? Math.max(count + 1, 3) : count,
      turnsCompleted: speakers.length,
      lastSpeaker,
      awaitingContinuation: Boolean(decision.shouldContinueThread && followTopic),
      interruptedByLiveBall: false,
      nextFollowUpTopic: followTopic,
      createdAtMs: nowMs,
    };

    this.activeThread = thread;
    return {
      thread: { ...thread },
      speakers,
    };
  }

  public clearContinuation(): void {
    if (this.activeThread) {
      this.activeThread.awaitingContinuation = false;
    }
  }
}
