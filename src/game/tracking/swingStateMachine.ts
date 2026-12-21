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
 * Guarantees:
 * - One deliveryId can trigger at most ONE swing event.
 * - Tracking loss or stale frames neutralize active swing state without emitting phantom shots.
 * - Rejects small practice waggles (low straightness or insufficient net travel).
 * - Supports slow defensive pushes, normal drives, and fast/explosive swings.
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

  public getPhase(): SwingPhase {
    return this.phase;
  }

  public reset() {
    this.phase = 'READY';
    this.phaseEnteredAt = 0;
    this.confirmFrames = 0;
    this.prepareStartX = null;
    this.prepareStartY = null;
  }

  public onTrackingLoss() {
    this.phase = 'READY';
    this.confirmFrames = 0;
    this.prepareStartX = null;
    this.prepareStartY = null;
  }

  public clearForDelivery(deliveryId: number) {
    this.activeDeliveryId = deliveryId;
    this.confirmFrames = 0;
    if (this.phase !== 'RECOVERY' && this.phase !== 'FOLLOW_THROUGH') {
      this.phase = 'READY';
    }
    this.prepareStartX = null;
    this.prepareStartY = null;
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
    if (this.phase === 'FOLLOW_THROUGH' && nowMs - this.phaseEnteredAt >= 260) {
      this.phase = 'RECOVERY';
      this.phaseEnteredAt = nowMs;
    } else if (this.phase === 'RECOVERY' && nowMs - this.phaseEnteredAt >= 320) {
      this.phase = 'READY';
      this.phaseEnteredAt = nowMs;
    }

    if (quality.health === 'LOST' || quality.stale || !motion) {
      this.onTrackingLoss();
      return null;
    }

    if (deliveryId !== this.activeDeliveryId) {
      this.activeDeliveryId = deliveryId;
      this.confirmFrames = 0;
    }

    // Delivery already has a committed shot -> lock until next delivery
    if (this.consumedDeliveryId === deliveryId) {
      return null;
    }

    const torso = motion.torso;
    const restY = baseline?.wristRestY ?? motion.shoulderMid.y + torso * 0.45;
    const raisedOrCoiled =
      motion.endY < restY - torso * 0.08 ||
      motion.wristSpeed >= 0.95;

    if (this.phase === 'READY' && raisedOrCoiled) {
      this.phase = 'PREPARE';
      this.phaseEnteredAt = nowMs;
      this.prepareStartX = motion.endX;
      this.prepareStartY = motion.endY;
    }

    if (!armed || nowMs - this.lastEventAt < 680) {
      this.confirmFrames = 0;
      return null;
    }

    // Reject oscillating practice waggles (curved back-and-forth movement with low net displacement)
    const isStraightPath = motion.straightness >= 0.62;
    const hasCorroboration =
      motion.elbowExtensionDelta > 0.06 ||
      motion.shoulderRotationDelta > 0.035 ||
      motion.dualWristSync >= 0.45 ||
      motion.netDisp >= torso * 0.3;

    // 3 calibrated velocity tiers:
    // 1. Slow defensive push: deliberate forward movement with clean straight path
    const isDefensivePush =
      motion.wristSpeed >= 1.38 &&
      motion.wristSpeed < 2.25 &&
      motion.netDisp >= Math.max(0.048, torso * 0.19) &&
      motion.straightness >= 0.72 &&
      hasCorroboration;

    // 2. Normal bat swing
    const isNormalSwing =
      motion.wristSpeed >= 2.25 &&
      motion.netDisp >= Math.max(0.055, torso * 0.27) &&
      isStraightPath;

    // 3. Explosive fast drive / pull / loft
    const isExplosiveSwing =
      motion.wristSpeed >= 3.35 &&
      motion.netDisp >= torso * 0.36 &&
      motion.straightness >= 0.58;

    if (!isDefensivePush && !isNormalSwing) {
      this.confirmFrames = 0;
      if (this.phase === 'SWINGING' && nowMs - this.phaseEnteredAt > 240) {
        this.phase = 'READY';
      }
      return null;
    }

    if (this.phase !== 'SWINGING') {
      this.phase = 'SWINGING';
      this.phaseEnteredAt = nowMs;
    }

    this.confirmFrames += 1;
    const neededFrames = isExplosiveSwing ? 1 : 2;
    if (this.confirmFrames < neededFrames) {
      return null;
    }

    // Enter CONTACT_WINDOW and emit single atomic swing event for this delivery
    this.phase = 'CONTACT_WINDOW';
    this.phaseEnteredAt = nowMs;
    this.confirmFrames = 0;
    this.lastEventAt = nowMs;
    this.consumedDeliveryId = deliveryId;

    const isLoftedIntent =
      !isDefensivePush &&
      motion.dy < -torso * 0.2 &&
      motion.endY < (baseline?.shoulderMidY ?? motion.shoulderMid.y) + torso * 0.38 &&
      motion.wristSpeed >= 2.4;

    const intent: SwingEventCandidate['intent'] = isLoftedIntent
      ? 'lofted'
      : isExplosiveSwing
        ? 'fast'
        : isDefensivePush
          ? 'defensive'
          : 'normal';

    // Estimate bat-ball contact moment slightly ahead of peak acceleration midpoint
    const leadTimeMs = isExplosiveSwing ? 32 : isDefensivePush ? 62 : 45;
    const estimatedContactAt = nowMs + leadTimeMs;

    const totalDisp =
      this.prepareStartX !== null && this.prepareStartY !== null
        ? Math.max(motion.netDisp, Math.hypot(motion.endX - this.prepareStartX, motion.endY - this.prepareStartY) * 0.72)
        : motion.netDisp;

    // Transition immediately to FOLLOW_THROUGH after emission
    this.phase = 'FOLLOW_THROUGH';

    return {
      deliveryId,
      timestamp: nowMs,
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
