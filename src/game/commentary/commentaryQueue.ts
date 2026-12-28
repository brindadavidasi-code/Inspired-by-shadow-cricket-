import type { ActiveSpeechLanguage } from './commentaryLanguageManager';

/**
 * Priority order (lower number = higher priority):
 * 1. Wicket and major match events (match win/end, century, collapse)
 * 2. Sixes, fours, and half-centuries
 * 3. Important fielding events (boundary saves, catches, close moments)
 * 4. Match situation analysis (over complete, powerplay, partnership, RRR shift, last over, toss)
 * 5. Normal ball-by-ball commentary (dots, singles, doubles, triples, wides, deliveries)
 */
export type CommentaryPriority = 1 | 2 | 3 | 4 | 5;

export type CommentaryTone = 'calm' | 'focused' | 'excited' | 'climactic';

export interface CommentaryItem {
  id: string;
  eventKey: string;
  eventType: string;
  badge: string;
  text: string;
  language: ActiveSpeechLanguage;
  priority: CommentaryPriority;
  tone: CommentaryTone;
  overLabel: string;
  createdAtMs: number;
  maxAgeMs: number;
}

export interface EnqueueResult {
  accepted: boolean;
  shouldPreemptActive: boolean;
  activeItem: CommentaryItem | null;
}

const DEFAULT_MAX_QUEUE_SIZE = 4;

/**
 * Smart non-overlapping priority queue for real-time cricket commentary.
 * - Drops stale queued lines automatically.
 * - Prevents duplicate event keys from speaking twice.
 * - Preempts lower-priority active/queued chatter when a major event (wicket, boundary, win) arrives.
 */
export class CommentaryQueue {
  private pending: CommentaryItem[] = [];
  private active: CommentaryItem | null = null;
  private recentKeys = new Map<string, number>();
  private readonly maxQueueSize: number;

  constructor(maxQueueSize = DEFAULT_MAX_QUEUE_SIZE) {
    this.maxQueueSize = Math.max(1, maxQueueSize);
  }

  public getActive(): CommentaryItem | null {
    return this.active;
  }

  public getPendingCount(): number {
    return this.pending.length;
  }

  public peekNext(nowMs: number = Date.now()): CommentaryItem | null {
    this.pruneExpired(nowMs);
    return this.pending[0] ?? null;
  }

  public enqueue(item: CommentaryItem, nowMs: number = Date.now()): EnqueueResult {
    this.pruneExpired(nowMs);

    // Deduplicate identical event signatures inside a 4-second window
    const prevAt = this.recentKeys.get(item.eventKey);
    if (prevAt !== undefined && nowMs - prevAt < 4000) {
      return {
        accepted: false,
        shouldPreemptActive: false,
        activeItem: this.active,
      };
    }
    this.recentKeys.set(item.eventKey, nowMs);
    if (this.recentKeys.size > 48) {
      for (const [k, ts] of this.recentKeys.entries()) {
        if (nowMs - ts > 10000) this.recentKeys.delete(k);
      }
    }

    // If a high-priority event (1 or 2) arrives, drop queued lower-priority chatter
    if (item.priority <= 2) {
      this.pending = this.pending.filter((entry) => entry.priority <= item.priority);
    }

    // Determine whether this event should preempt the currently playing lower-priority line
    const isLiveBallOrOver =
      !item.eventType.startsWith('between_ball') &&
      item.eventType !== 'pre_match' &&
      item.eventType !== 'toss' &&
      item.eventType !== 'innings_start';
    const shouldPreemptActive =
      this.active !== null &&
      ((item.priority <= 2 && item.priority < this.active.priority) ||
        (isLiveBallOrOver &&
          item.priority <= 5 &&
          this.active.eventType === 'between_ball'));

    // For normal ball-by-ball (priority 5), replace any stale queued priority-5 line so audio never lags behind play
    if (item.priority === 5) {
      this.pending = this.pending.filter((entry) => entry.priority < 5);
    }

    // Keep at most 2 pending pre_match cues queued so cutscene audio stays synchronized with screen
    if (item.eventType === 'pre_match') {
      const pendingPre = this.pending.filter((entry) => entry.eventType === 'pre_match');
      if (pendingPre.length >= 2) {
        const dropId = pendingPre[0].id;
        this.pending = this.pending.filter((entry) => entry.id !== dropId);
      }
    }

    // Keep priority order stable (lower priority number first, FIFO within equal priority)
    let inserted = false;
    for (let i = 0; i < this.pending.length; i += 1) {
      if (item.priority < this.pending[i].priority) {
        this.pending.splice(i, 0, item);
        inserted = true;
        break;
      }
    }
    if (!inserted) {
      this.pending.push(item);
    }

    // Trim lowest-priority tail if queue exceeds bound
    while (this.pending.length > this.maxQueueSize) {
      let dropIdx = this.pending.length - 1;
      for (let i = this.pending.length - 1; i >= 0; i -= 1) {
        if (this.pending[i].priority >= this.pending[dropIdx].priority) {
          dropIdx = i;
        }
      }
      this.pending.splice(dropIdx, 1);
    }

    return {
      accepted: true,
      shouldPreemptActive,
      activeItem: this.active,
    };
  }

  public dequeueNext(nowMs: number = Date.now()): CommentaryItem | null {
    this.pruneExpired(nowMs);
    const next = this.pending.shift() ?? null;
    this.active = next;
    return next;
  }

  public markActiveComplete(id?: string): void {
    if (!this.active) return;
    if (id && this.active.id !== id) return;
    this.active = null;
  }

  public dropPendingByEventType(eventTypePrefix: string): string[] {
    const removedIds: string[] = [];
    this.pending = this.pending.filter((entry) => {
      if (entry.eventType.startsWith(eventTypePrefix)) {
        removedIds.push(entry.id);
        return false;
      }
      return true;
    });
    return removedIds;
  }

  public clear(resetActive = true): void {
    this.pending = [];
    if (resetActive) {
      this.active = null;
    }
  }

  public resetAll(): void {
    this.pending = [];
    this.active = null;
    this.recentKeys.clear();
  }

  private pruneExpired(nowMs: number): void {
    this.pending = this.pending.filter(
      (entry) => nowMs - entry.createdAtMs <= entry.maxAgeMs
    );
  }
}
