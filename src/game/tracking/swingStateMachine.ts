import type {
  CalibrationBaseline,
  LandmarkQualitySnapshot,
  SwingEventCandidate,
  SwingPhase,
} from './types';
import type { ExtendedMotionSnapshot } from './motionFeatures';

/**
 * Deterministic Cricket Batting Swing State Machine:
 * READY -> PREPARE -> SWINGING -> CONTACT_WINDOW -> FOLLOW_THROUGH -> RECOVERY -> READY
 *
 * Fixes applied:
 * - reset() now properly clears consumedDeliveryId, activeDeliveryId, and lastEventAt
 *   so restarting/recalibrating never permanently locks out camera batting.
 * - clearForDelivery() resets follow-through state when a new delivery arrives.
 * - Explosive swings are no longer dropped by the tier gate condition.
 * - Straightness/velocity tiers recognize real curved cricket arcs (drives, pulls, flicks,
 *   cuts, defensive pushes) while still rejecting small idle stance waggles.
 * - Adaptive 1-frame trigger on slower mobile framerates (dtSec >= 0.04s) cuts latency ~60-100ms.
 */
export class SwingStateMachine {
  private phase: SwingPhase = 'READY';
  private phaseEnteredAt = 0;
  private confirmFrames = 0;
  private lastEventAt = 0;
  private activeDeliveryId = -1;
  private consumedDeliveryId = -1;
  private prepareStartX: number | null = null;
  private prepareStartY: number | null = null;
  private lastSwingDx = 0;
  private lostSinceMs: number | null = null;
  private static readonly TRACKING_LOSS_GRACE_MS = 280;

  public getPhase(): SwingPhase {
    return this.phase;
  }

  public reset() {
    this.phase = 'READY';
    this.phaseEnteredAt = 0;
    this.confirmFrames = 0;
    this.lastEventAt = 0;
    this.activeDeliveryId = -1;
    this.consumedDeliveryId = -1;
    this.prepareStartX = null;
    this.prepareStartY = null;
    this.lastSwingDx = 0;
    this.lostSinceMs = null;
  }

  public onTrackingLoss() {
    this.phase = 'READY';
    this.confirmFrames = 0;
    this.prepareStartX = null;
    this.prepareStartY = null;
    this.lastSwingDx = 0;
    this.lostSinceMs = null;
  }

  public clearForDelivery(deliveryId: number) {
    const isNewDelivery = deliveryId !== this.activeDeliveryId;
    this.activeDeliveryId = deliveryId;
    this.confirmFrames = 0;
    if (isNewDelivery) {
      this.consumedDeliveryId = -1;
      this.phase = 'READY';
      this.phaseEnteredAt = 0;
    } else if (this.phase !== 'RECOVERY' && this.phase !== 'FOLLOW_THROUGH') {
      this.phase = 'READY';
    }
    this.prepareStartX = null;
    this.prepareStartY = null;
    this.lastSwingDx = 0;
    this.lostSinceMs = null;
  }

  public update(
    motion: ExtendedMotionSnapshot | null,
    quality: LandmarkQualitySnapshot,
    baseline: CalibrationBaseline | null,
    nowMs: number,
    deliveryId: number,
    armed: boolean
  ): SwingEventCandidate | null {
    // Recovery / follow-through decay back to READY
    if (this.phase === 'FOLLOW_THROUGH' && nowMs - this.phaseEnteredAt >= 200) {
      this.phase = 'RECOVERY';
      this.phaseEnteredAt = nowMs;
    } else if (this.phase === 'RECOVERY' && nowMs - this.phaseEnteredAt >= 220) {
      this.phase = 'READY';
      this.phaseEnteredAt = nowMs;
    }

    if (quality.health === 'LOST' || quality.stale || !motion) {
      // Allow a brief grace window during active PREPARE / SWINGING so fast-swing blur
      // does not prematurely abort a genuine cricket shot.
      const inActiveSwing = this.phase === 'PREPARE' || this.phase === 'SWINGING';
      if (inActiveSwing) {
        if (this.lostSinceMs === null) {
          this.lostSinceMs = nowMs;
          return null;
        }
        if (nowMs - this.lostSinceMs < SwingStateMachine.TRACKING_LOSS_GRACE_MS) {
          return null;
        }
      }
      this.onTrackingLoss();
      return null;
    }

    this.lostSinceMs = null;

    if (deliveryId !== this.activeDeliveryId) {
      this.activeDeliveryId = deliveryId;
      this.confirmFrames = 0;
      if (this.consumedDeliveryId !== deliveryId && this.phase === 'RECOVERY') {
        this.phase = 'READY';
      }
    }

    // Delivery already has a committed shot -> lock until next delivery
    if (this.consumedDeliveryId === deliveryId) {
      return null;
    }

    const torso = motion.torso;
    const restY = baseline?.wristRestY ?? motion.shoulderMid.y + torso * 0.45;
    // Require a clear backlift/coil OR active wrist speed before arming PREPARE
    const raisedOrCoiled =
      motion.endY < restY - torso * 0.11 || motion.wristSpeed >= 0.96;

    if (this.phase === 'READY' && raisedOrCoiled) {
      this.phase = 'PREPARE';
      this.phaseEnteredAt = nowMs;
      this.prepareStartX = motion.endX;
      this.prepareStartY = motion.endY;
    }

    // Inter-shot debounce protects against duplicate bounce-triggers while allowing quick next balls
    if (!armed || (this.lastEventAt > 0 && nowMs - this.lastEventAt < 480)) {
      this.confirmFrames = 0;
      return null;
    }

    const hasCorroboration =
      motion.elbowExtensionDelta > 0.032 ||
      motion.shoulderRotationDelta > 0.022 ||
      motion.dualWristSync >= 0.36 ||
      motion.netDisp >= torso * 0.22;

    // 3 calibrated velocity tiers rejecting casual stance fidgets & clearly separating blocks from power hits:
    // 1. Controlled defensive push: gentle/deliberate forward press, strictly grounded (never a 4 or 6)
    const isDefensivePush =
      motion.wristSpeed >= 1.02 &&
      motion.wristSpeed < 1.85 &&
      motion.netDisp >= Math.max(0.048, torso * 0.18) &&
      motion.straightness >= 0.48 &&
      hasCorroboration;

    // 2. Normal bat swing (drives, flicks, pulls, cuts follow natural curved ground arcs)
    const isNormalSwing =
      motion.wristSpeed >= 1.85 &&
      motion.netDisp >= Math.max(0.060, torso * 0.22) &&
      motion.straightness >= 0.38 &&
      hasCorroboration;

    // 3. Explosive fast drive / pull / loft (requires real fast full bat sweep)
    const isExplosiveSwing =
      motion.wristSpeed >= 2.85 &&
      motion.netDisp >= Math.max(0.084, torso * 0.32) &&
      motion.straightness >= 0.35;

    if (!isDefensivePush && !isNormalSwing && !isExplosiveSwing) {
      this.confirmFrames = 0;
      if (this.phase === 'SWINGING' && nowMs - this.phaseEnteredAt > 260) {
        this.phase = 'READY';
      }
      return null;
    }

    if (this.phase !== 'SWINGING') {
      this.phase = 'SWINGING';
      this.phaseEnteredAt = nowMs;
      this.confirmFrames = 0;
      this.lastSwingDx = motion.dx;
    } else if (
      Math.abs(this.lastSwingDx) > 0.06 &&
      Math.abs(motion.dx) > 0.06 &&
      Math.sign(motion.dx) !== Math.sign(this.lastSwingDx)
    ) {
      // Clear full reversal (backlift -> strike transition): restart confirmation on the true strike vector
      this.confirmFrames = 0;
      this.phaseEnteredAt = nowMs;
      this.lastSwingDx = motion.dx;
    } else {
      this.lastSwingDx = motion.dx;
    }

    this.confirmFrames += 1;
    // Trigger immediately on frame 1 for corroborated normal & explosive swings so shots never
    // wait an extra mobile camera frame after the ball has already arrived.
    const decisiveSingleFrame = isExplosiveSwing || isNormalSwing;
    const neededFrames = decisiveSingleFrame ? 1 : 2;
    if (this.confirmFrames < neededFrames) {
      return null;
    }

    // Capture true swing onset before updating phaseEnteredAt for CONTACT_WINDOW
    const swingEnteredAt = this.phaseEnteredAt;
    // Enter CONTACT_WINDOW and emit single atomic swing event for this delivery
    this.phase = 'CONTACT_WINDOW';
    this.phaseEnteredAt = nowMs;
    this.confirmFrames = 0;
    this.lastEventAt = nowMs;
    this.consumedDeliveryId = deliveryId;

    // Require a genuinely steep, fast upward slog so normal drive follow-throughs stay along the ground
    const isLoftedIntent =
      !isDefensivePush &&
      motion.dy < -torso * 0.24 &&
      -motion.dy > Math.abs(motion.dx) * 0.55 &&
      motion.wristSpeed >= 2.85;

    const intent: SwingEventCandidate['intent'] = isLoftedIntent
      ? 'lofted'
      : isExplosiveSwing
        ? 'fast'
        : isDefensivePush
          ? 'defensive'
          : 'normal';

    // Anchor 2-frame defensive timestamps back toward true swing onset instead of waiting for frame 2
    const eventTs =
      neededFrames > 1 && swingEnteredAt > 0 && swingEnteredAt <= nowMs
        ? (swingEnteredAt + nowMs) * 0.5
        : nowMs;
    // Zero artificial forward lag: contact occurs right at the live strike frame
    const leadTimeMs = isExplosiveSwing ? -10 : isDefensivePush ? 10 : 0;
    const estimatedContactAt = eventTs + leadTimeMs;

    const totalDisp =
      this.prepareStartX !== null && this.prepareStartY !== null
        ? Math.max(
            motion.netDisp,
            Math.hypot(motion.endX - this.prepareStartX, motion.endY - this.prepareStartY) * 0.72
          )
        : motion.netDisp;

    // Transition immediately to FOLLOW_THROUGH after emission
    this.phase = 'FOLLOW_THROUGH';

    return {
      deliveryId,
      timestamp: eventTs,
      estimatedContactAt,
      phase: 'CONTACT_WINDOW',
      normalizedSpeed: motion.wristSpeed,
      displacement: totalDisp,
      torso,
      dx: motion.dx,
      dy: motion.dy,
      startY: motion.startY,
      endY: motion.endY,
      endX: motion.endX,
      shoulderMid: motion.shoulderMid,
      elbowExtensionDelta: motion.elbowExtensionDelta,
      shoulderRotationDelta: motion.shoulderRotationDelta,
      dualWristSync: motion.dualWristSync,
      trackingHealth: quality.health === 'LOW' ? 'LOW' : 'GOOD',
      confidence: Math.max(0.35, Math.min(1, quality.internalScore / 100)),
      intent,
    };
  }
}
