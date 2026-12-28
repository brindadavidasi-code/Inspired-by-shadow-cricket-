export type CameraAutoPauseState = 'active' | 'grace' | 'paused_lost' | 'player_detected';

export interface CameraAutoPauseConfig {
  /** Time player must remain undetected before safely pausing the match (prevents single-frame false pauses). */
  gracePeriodMs: number;
  /** Time player must stay steadily back in view before switching to the ready-to-resume state. */
  recoverConfirmMs: number;
  /** Max gap between incoming camera pose frames before the watchdog triggers a safe auto-pause. */
  staleWatchdogMs: number;
  /** Cooldown after manual resume before another grace timer can trigger an auto-pause. */
  pauseCooldownMs: number;
}

export const CAMERA_AUTO_PAUSE_CONFIG: CameraAutoPauseConfig = {
  gracePeriodMs: 1100,
  recoverConfirmMs: 180,
  staleWatchdogMs: 1400,
  pauseCooldownMs: 800,
};

export interface CameraAutoPauseSnapshot {
  state: CameraAutoPauseState;
  isPaused: boolean;
  playerDetected: boolean;
  command: string;
  outOfFrameMs: number;
  recoverInFrameMs: number;
  /** True only on the single tick that transitions into a paused state (prevents duplicate pause events). */
  didJustPause: boolean;
  /** True only on the single tick that transitions from paused_lost -> player_detected. */
  didJustDetectPlayer: boolean;
}

/**
 * Pure, deterministic state machine for camera-based player detection & safe auto-pause.
 * - Tolerates brief dropouts / lighting flickers using a configurable grace window.
 * - Pauses match once without emitting duplicate pause events.
 * - When the player returns steadily into view, automatically resumes gameplay with a short cooldown.
 */
export class CameraAutoPauseController {
  private readonly cfg: CameraAutoPauseConfig;
  private state: CameraAutoPauseState = 'active';
  private outOfFrameMs = 0;
  private recoverInFrameMs = 0;
  private command = '';
  private lastResumeTs = -Infinity;
  private lastPauseTs = -Infinity;

  constructor(config: Partial<CameraAutoPauseConfig> = {}) {
    this.cfg = { ...CAMERA_AUTO_PAUSE_CONFIG, ...config };
  }

  public reset(): void {
    this.state = 'active';
    this.outOfFrameMs = 0;
    this.recoverInFrameMs = 0;
    this.command = '';
    this.lastResumeTs = -Infinity;
    this.lastPauseTs = -Infinity;
  }

  public getState(): CameraAutoPauseState {
    return this.state;
  }

  public isPaused(): boolean {
    return this.state === 'paused_lost' || this.state === 'player_detected';
  }

  public getSnapshot(didJustPause = false, didJustDetectPlayer = false): CameraAutoPauseSnapshot {
    return {
      state: this.state,
      isPaused: this.isPaused(),
      playerDetected: this.state === 'player_detected',
      command: this.command,
      outOfFrameMs: this.outOfFrameMs,
      recoverInFrameMs: this.recoverInFrameMs,
      didJustPause,
      didJustDetectPlayer,
    };
  }

  public updateFrame(
    dtMs: number,
    inPosition: boolean,
    inPosCommand: string,
    nowMs: number
  ): CameraAutoPauseSnapshot {
    const safeDt = Math.max(0, Math.min(250, dtMs));
    let didJustPause = false;
    let didJustDetectPlayer = false;

    if (this.state === 'active' || this.state === 'grace') {
      if (inPosition) {
        this.outOfFrameMs = 0;
        this.recoverInFrameMs = 0;
        this.command = '';
        this.state = 'active';
        return this.getSnapshot(false, false);
      }

      // Respect short cooldown after manual resume to avoid instant bounce-back pausing
      if (nowMs - this.lastResumeTs < this.cfg.pauseCooldownMs) {
        this.outOfFrameMs = 0;
        this.state = 'active';
        return this.getSnapshot(false, false);
      }

      this.outOfFrameMs += safeDt;
      this.command = inPosCommand || 'Step back into camera view';
      if (this.outOfFrameMs >= this.cfg.gracePeriodMs) {
        this.state = 'paused_lost';
        this.recoverInFrameMs = 0;
        this.lastPauseTs = nowMs;
        didJustPause = true;
      } else {
        this.state = 'grace';
      }
      return this.getSnapshot(didJustPause, false);
    }

    // Currently paused due to missing player: auto-resume once back steadily in view.
    if (!inPosition) {
      this.recoverInFrameMs = 0;
      this.state = 'paused_lost';
      this.command = inPosCommand || 'Step back into camera view';
      return this.getSnapshot(false, false);
    }

    if (this.state === 'paused_lost') {
      this.recoverInFrameMs += safeDt;
      this.command = 'Player returning — hold steady…';
      if (this.recoverInFrameMs >= this.cfg.recoverConfirmMs) {
        this.state = 'active';
        this.outOfFrameMs = 0;
        this.recoverInFrameMs = 0;
        this.command = '';
        this.lastResumeTs = nowMs;
        didJustDetectPlayer = true;
      }
    } else if (this.state === 'player_detected') {
      this.state = 'active';
      this.outOfFrameMs = 0;
      this.recoverInFrameMs = 0;
      this.command = '';
      this.lastResumeTs = nowMs;
      didJustDetectPlayer = true;
    }

    return this.getSnapshot(false, didJustDetectPlayer);
  }

  /**
   * Immediately pauses on hard camera interruptions (track mute, camera covered/ended,
   * permission revoked). Emits `didJustPause` only if not already paused.
   */
  public triggerImmediatePause(reason: string, nowMs: number): CameraAutoPauseSnapshot {
    const wasPaused = this.isPaused();
    this.outOfFrameMs = this.cfg.gracePeriodMs;
    this.recoverInFrameMs = 0;
    this.command = reason;
    this.state = 'paused_lost';
    const didJustPause = !wasPaused && nowMs - this.lastPauseTs >= 0;
    if (didJustPause) {
      this.lastPauseTs = nowMs;
    }
    return this.getSnapshot(didJustPause, false);
  }

  /**
   * Called by a periodic watchdog timer in case pose callbacks freeze entirely
   * (e.g., backgrounded tab, OS camera pause, stalled video element).
   */
  public checkWatchdog(nowMs: number, lastPoseFrameWallTsMs: number): CameraAutoPauseSnapshot | null {
    if (this.isPaused()) return null;
    if (lastPoseFrameWallTsMs <= 0) return null;
    if (nowMs - this.lastResumeTs < this.cfg.pauseCooldownMs) return null;
    if (nowMs - lastPoseFrameWallTsMs >= this.cfg.staleWatchdogMs) {
      return this.triggerImmediatePause(
        'Camera feed interrupted — check camera view or switch to Swipe',
        nowMs
      );
    }
    return null;
  }

  /**
   * Explicit user-initiated resume (via Resume button or Pause/Resume control).
   */
  public resume(nowMs: number): CameraAutoPauseSnapshot {
    this.state = 'active';
    this.outOfFrameMs = 0;
    this.recoverInFrameMs = 0;
    this.command = '';
    this.lastResumeTs = nowMs;
    return this.getSnapshot(false, false);
  }
}
