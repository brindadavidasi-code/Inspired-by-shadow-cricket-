import type { MatchLifecyclePhase } from './commentaryTypes';

const SAFE_GAP_PHASES = new Set<MatchLifecyclePhase>([
  'ready',
  'over_break',
  'innings_break',
  'bowling_side',
  'bowling_target',
]);

const LIVE_LOCKED_PHASES = new Set<MatchLifecyclePhase>([
  'flight',
  'bowling_release',
  'runup',
  'match_end',
]);

export interface SchedulerCallbacks {
  isPaused: () => boolean;
  isEnabled: () => boolean;
  isSpeaking: () => boolean;
  onBetweenBallTrigger: () => void;
}

/**
 * Continuous CommentaryScheduler:
 * - Operates during between-delivery gaps, over transitions, innings breaks, and quiet spells.
 * - Immediately yields and cancels scheduled follow-ups when live ball delivery starts ('flight').
 * - Avoids forcing unnecessary chatter when nothing meaningful is pending.
 */
export class CommentaryScheduler {
  private readonly callbacks: SchedulerCallbacks;
  private lifecyclePhase: MatchLifecyclePhase = 'ready';
  private timer: ReturnType<typeof setTimeout> | null = null;
  private destroyed = false;
  private lastScheduledAtMs = 0;

  constructor(callbacks: SchedulerCallbacks) {
    this.callbacks = callbacks;
  }

  public getLifecyclePhase(): MatchLifecyclePhase {
    return this.lifecyclePhase;
  }

  public isSafeForBetweenBallDiscussion(): boolean {
    return (
      !this.destroyed &&
      this.callbacks.isEnabled() &&
      !this.callbacks.isPaused() &&
      !this.callbacks.isSpeaking() &&
      SAFE_GAP_PHASES.has(this.lifecyclePhase)
    );
  }

  public isLiveBallLocked(): boolean {
    return LIVE_LOCKED_PHASES.has(this.lifecyclePhase);
  }

  public setLifecyclePhase(phase: MatchLifecyclePhase, delayMs = 1_450): void {
    if (this.destroyed) return;
    this.lifecyclePhase = phase;

    if (LIVE_LOCKED_PHASES.has(phase) || phase === 'result') {
      this.cancelPending();
      return;
    }

    if (SAFE_GAP_PHASES.has(phase)) {
      this.scheduleBetweenBallCheck(delayMs);
    }
  }

  public notifyPlaybackFinished(delayMs = 1_250): void {
    if (this.destroyed) return;
    if (SAFE_GAP_PHASES.has(this.lifecyclePhase)) {
      this.scheduleBetweenBallCheck(delayMs);
    }
  }

  public scheduleBetweenBallCheck(delayMs = 1_450): void {
    if (this.destroyed || typeof setTimeout !== 'function') return;
    this.cancelPending();

    if (!this.callbacks.isEnabled() || this.callbacks.isPaused()) return;
    if (!SAFE_GAP_PHASES.has(this.lifecyclePhase)) return;

    const clamped = Math.max(250, Math.min(4_500, Math.round(delayMs)));
    this.lastScheduledAtMs = Date.now();
    this.timer = setTimeout(() => {
      this.timer = null;
      if (!this.isSafeForBetweenBallDiscussion()) return;
      this.callbacks.onBetweenBallTrigger();
    }, clamped);
  }

  public getLastScheduledAtMs(): number {
    return this.lastScheduledAtMs;
  }

  public cancelPending(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  public destroy(): void {
    this.destroyed = true;
    this.cancelPending();
  }
}
