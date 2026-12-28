import type { ActiveSpeechLanguage } from './commentaryLanguageManager';
import type {
  CommentaryCategory,
  CommentaryMode,
  CommentarySpeaker,
  CommentaryTurnMemory,
  ConversationStyle,
  TopicCategory,
} from './commentaryTypes';

interface TopicDiscussionRecord {
  lastBallSeq: number;
  lastOver: number;
  lastAtMs: number;
  count: number;
}

const MAX_SHORT_TERM_TURNS = 12;
const MAX_RECENT_STEMS = 14;
const MAX_RECENT_STYLES = 6;

function normalizeStem(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .trim()
    .split(/\s+/)
    .slice(0, 3)
    .join(' ');
}

/**
 * Tracks conversation history, discussed topics, phrasing stems, and name/score
 * repetition budgets so Nitin and Jocelyn sound like seasoned live broadcasters
 * instead of repeating scores, names, or mechanical Q&A loops.
 */
export class CommentaryMemoryManager {
  private turns: CommentaryTurnMemory[] = [];
  private topicRecords = new Map<TopicCategory, TopicDiscussionRecord>();
  private recentStems: string[] = [];
  private recentStyles: ConversationStyle[] = [];
  private recentSpeakers: CommentarySpeaker[] = [];
  private lastScoreMentionBallSeq = -10;
  private lastPlayerMentionBall = new Map<string, number>();

  public resetInnings(): void {
    this.turns = [];
    this.topicRecords.clear();
    this.recentStems = [];
    this.recentStyles = [];
    this.recentSpeakers = [];
    this.lastScoreMentionBallSeq = -10;
    this.lastPlayerMentionBall.clear();
  }

  public resetMatch(): void {
    this.resetInnings();
  }

  public recordDialogueTurns(params: {
    eventKey: string;
    eventType: string;
    category: CommentaryCategory;
    topic: TopicCategory;
    style: ConversationStyle;
    lang: ActiveSpeechLanguage;
    mode: CommentaryMode;
    ballSeq: number;
    overNumber: number;
    timestampMs: number;
    turns: Array<{ speaker: CommentarySpeaker; text?: string }>;
    playerNamesInContext?: string[];
  }): void {
    this.recentStyles.push(params.style);
    if (this.recentStyles.length > MAX_RECENT_STYLES) {
      this.recentStyles.shift();
    }

    const existingTopic = this.topicRecords.get(params.topic);
    this.topicRecords.set(params.topic, {
      lastBallSeq: params.ballSeq,
      lastOver: params.overNumber,
      lastAtMs: params.timestampMs,
      count: (existingTopic?.count ?? 0) + 1,
    });

    for (const t of params.turns) {
      const cleaned = (t.text ?? '').trim();
      const summary = cleaned ? cleaned.slice(0, 72) : `${params.eventType}:${params.topic}`;

      this.turns.push({
        eventKey: params.eventKey,
        eventType: params.eventType,
        category: params.category,
        topic: params.topic,
        speaker: t.speaker,
        lang: params.lang,
        mode: params.mode,
        summary,
        text: cleaned || undefined,
        ballSeq: params.ballSeq,
        timestampMs: params.timestampMs,
      });
      if (this.turns.length > MAX_SHORT_TERM_TURNS) {
        this.turns.shift();
      }

      this.recentSpeakers.push(t.speaker);
      if (this.recentSpeakers.length > MAX_SHORT_TERM_TURNS) {
        this.recentSpeakers.shift();
      }

      if (cleaned) {
        const stem = normalizeStem(cleaned);
        if (stem) {
          this.recentStems.push(stem);
          if (this.recentStems.length > MAX_RECENT_STEMS) {
            this.recentStems.shift();
          }
        }
        if (/\b\d+\s*(?:for|\/|पर)\s*\d+\b/i.test(cleaned)) {
          this.lastScoreMentionBallSeq = params.ballSeq;
        }
        if (params.playerNamesInContext) {
          for (const name of params.playerNamesInContext) {
            if (name && cleaned.includes(name)) {
              this.lastPlayerMentionBall.set(name, params.ballSeq);
            }
          }
        }
      }
    }
  }

  public getRecentTurns(limit = 6): ReadonlyArray<CommentaryTurnMemory> {
    return this.turns.slice(-limit);
  }

  public getLastSpeaker(): CommentarySpeaker | null {
    return this.recentSpeakers[this.recentSpeakers.length - 1] ?? null;
  }

  public getRecentStyles(): ReadonlyArray<ConversationStyle> {
    return this.recentStyles;
  }

  public getRecentStems(): ReadonlyArray<string> {
    return this.recentStems;
  }

  public hasRecentlyUsedStem(text: string): boolean {
    const stem = normalizeStem(text);
    return Boolean(stem && this.recentStems.includes(stem));
  }

  public isTopicOnCooldown(
    topic: TopicCategory,
    currentBallSeq: number,
    minBallsGap = 4
  ): boolean {
    const rec = this.topicRecords.get(topic);
    if (!rec) return false;
    return currentBallSeq - rec.lastBallSeq < minBallsGap;
  }

  public getTopicHistory(topic: TopicCategory): TopicDiscussionRecord | null {
    return this.topicRecords.get(topic) ?? null;
  }

  /**
   * Prevents repeating the scoreboard every single ball.
   */
  public shouldMentionScore(currentBallSeq: number, minBallsGap = 4): boolean {
    return currentBallSeq - this.lastScoreMentionBallSeq >= minBallsGap;
  }

  /**
   * Prevents repeating a player's name every consecutive line.
   */
  public shouldUsePlayerName(name: string, currentBallSeq: number, minBallsGap = 2): boolean {
    if (!name) return false;
    const last = this.lastPlayerMentionBall.get(name);
    if (last === undefined) return true;
    return currentBallSeq - last >= minBallsGap;
  }

  /**
   * Detects rigid alternating patterns so conversation flow stays organic.
   */
  public countConsecutiveSameStyle(style: ConversationStyle): number {
    let count = 0;
    for (let i = this.recentStyles.length - 1; i >= 0; i -= 1) {
      if (this.recentStyles[i] === style) count += 1;
      else break;
    }
    return count;
  }
}
