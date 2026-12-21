import type { NormalizedLandmark } from '@mediapipe/tasks-vision';
import type { Handedness } from '../types';
import { CALIBRATION_THRESHOLDS, toDisplayX } from './landmarkQuality';
import { LM, type CalibrationBaseline, type CalibrationStepId, type FramingCheck } from './types';

function median(vals: number[]): number {
  if (vals.length === 0) return 0;
  const sorted = [...vals].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) * 0.5 : sorted[mid];
}

interface StanceSample {
  shoulderMidX: number;
  shoulderMidY: number;
  shoulderWidth: number;
  hipMidX: number;
  hipMidY: number;
  torsoHeight: number;
  lwX: number;
  lwY: number;
  rwX: number;
  rwY: number;
  quality: number;
  t: number;
}

/**
 * Multi-stage CalibrationSession:
 * 1. camera_check: valid frame dimensions & stable camera FPS
 * 2. position_check: chest centered + head-to-hip torso visible at 5-7 ft
 * 3. hands_check: BOTH wrists & elbows cleanly visible over a short hold window
 * 4. stance_capture: 1.35s stability window across shoulders + wrists -> robust median baseline
 */
export class CalibrationSession {
  private frameTimes: number[] = [];
  private prevSample: { shX: number; shY: number; lwX: number; lwY: number; rwX: number; rwY: number } | null = null;
  private handsHoldMs = 0;
  private stanceSamples: StanceSample[] = [];
  private stanceHoldMs = 0;
  private lastTs = 0;

  public reset() {
    this.frameTimes = [];
    this.prevSample = null;
    this.handsHoldMs = 0;
    this.stanceSamples = [];
    this.stanceHoldMs = 0;
    this.lastTs = 0;
  }

  public update(
    landmarks: NormalizedLandmark[] | null,
    nowMs: number,
    videoWidth: number,
    videoHeight: number,
    handedness: Handedness,
    mirrored = true
  ): {
    check: FramingCheck;
    progress: number; // 0..1
    completedBaseline: CalibrationBaseline | null;
  } {
    const dtMs = this.lastTs > 0 ? Math.min(120, Math.max(10, nowMs - this.lastTs)) : 33;
    this.lastTs = nowMs;

    this.frameTimes.push(nowMs);
    while (this.frameTimes.length > 0 && nowMs - this.frameTimes[0] > 1000) {
      this.frameTimes.shift();
    }
    const estFps = this.frameTimes.length;
    const dimsValid = videoWidth >= 160 && videoHeight >= 120;
    const fpsReady = dimsValid && (estFps >= 8 || this.frameTimes.length >= 4);

    if (!fpsReady) {
      this.handsHoldMs = 0;
      this.stanceHoldMs = 0;
      this.stanceSamples = [];
      return {
        check: {
          step: 'camera_check',
          hasPose: false,
          fpsReady: false,
          centered: false,
          upperBodyVisible: false,
          handsVisible: false,
          holdingStill: false,
          hint: 'ফোন স্থির রাখুন; আলো সামনে রাখুন',
          allReady: false,
          qualityScore: 0,
        },
        progress: 0,
        completedBaseline: null,
      };
    }

    if (!landmarks || landmarks.length < 25) {
      this.handsHoldMs = Math.max(0, this.handsHoldMs - dtMs);
      this.stanceHoldMs = Math.max(0, this.stanceHoldMs - dtMs * 1.5);
      this.prevSample = null;
      return {
        check: {
          step: 'position_check',
          hasPose: false,
          fpsReady: true,
          centered: false,
          upperBodyVisible: false,
          handsVisible: false,
          holdingStill: false,
          hint: 'ক্যামেরা থেকে এমন দূরত্বে দাঁড়ান যাতে মাথা থেকে কোমর দেখা যায়',
          allReady: false,
          qualityScore: 0,
        },
        progress: 0,
        completedBaseline: null,
      };
    }

    const ls = landmarks[LM.L_SHOULDER];
    const rs = landmarks[LM.R_SHOULDER];
    const le = landmarks[LM.L_ELBOW];
    const re = landmarks[LM.R_ELBOW];
    const lw = landmarks[LM.L_WRIST];
    const rw = landmarks[LM.R_WRIST];
    const lh = landmarks[LM.L_HIP];
    const rh = landmarks[LM.R_HIP];

    const shoulderVis =
      (ls.visibility ?? 0) > CALIBRATION_THRESHOLDS.shoulderVis &&
      (rs.visibility ?? 0) > CALIBRATION_THRESHOLDS.shoulderVis;
    const hipVis =
      (lh.visibility ?? 0) > CALIBRATION_THRESHOLDS.hipVis &&
      (rh.visibility ?? 0) > CALIBRATION_THRESHOLDS.hipVis;
    const elbowsVis =
      (le.visibility ?? 0) > CALIBRATION_THRESHOLDS.elbowVis &&
      (re.visibility ?? 0) > CALIBRATION_THRESHOLDS.elbowVis;
    const bothWristsVis =
      (lw.visibility ?? 0) > CALIBRATION_THRESHOLDS.wristVis &&
      (rw.visibility ?? 0) > CALIBRATION_THRESHOLDS.wristVis;

    const lsX = toDisplayX(ls.x, mirrored);
    const rsX = toDisplayX(rs.x, mirrored);
    const lhX = toDisplayX(lh.x, mirrored);
    const rhX = toDisplayX(rh.x, mirrored);
    const lwX = toDisplayX(lw.x, mirrored);
    const rwX = toDisplayX(rw.x, mirrored);

    const shMidX = (lsX + rsX) * 0.5;
    const shMidY = (ls.y + rs.y) * 0.5;
    const hipMidX = (lhX + rhX) * 0.5;
    const hipMidY = (lh.y + rh.y) * 0.5;
    const shoulderWidth = Math.max(0.08, Math.abs(lsX - rsX));
    const torsoHeight = Math.max(0.11, Math.abs(hipMidY - shMidY));

    const upperBodyVisible = shoulderVis && hipVis && torsoHeight >= 0.11 && torsoHeight <= 0.56;
    const centered = shMidX > 0.22 && shMidX < 0.78 && shMidY > 0.09 && shMidY < 0.64;
    const handsVisible = elbowsVis && bothWristsVis;

    const shMotion = this.prevSample ? Math.hypot(shMidX - this.prevSample.shX, shMidY - this.prevSample.shY) : 0;
    const lwMotion = this.prevSample ? Math.hypot(lwX - this.prevSample.lwX, lw.y - this.prevSample.lwY) : 0;
    const rwMotion = this.prevSample ? Math.hypot(rwX - this.prevSample.rwX, rw.y - this.prevSample.rwY) : 0;
    this.prevSample = { shX: shMidX, shY: shMidY, lwX, lwY: lw.y, rwX, rwY: rw.y };

    const holdingStill = shMotion < 0.032 && lwMotion < 0.048 && rwMotion < 0.048;

    const qualityScore = Math.round(
      Math.max(
        0,
        Math.min(
          100,
          ((((ls.visibility ?? 0) + (rs.visibility ?? 0)) * 0.5) * 0.34 +
            (((lh.visibility ?? 0) + (rh.visibility ?? 0)) * 0.5) * 0.2 +
            (((le.visibility ?? 0) + (re.visibility ?? 0)) * 0.5) * 0.18 +
            (((lw.visibility ?? 0) + (rw.visibility ?? 0)) * 0.5) * 0.28) *
            100
        )
      )
    );

    if (!upperBodyVisible || !centered) {
      this.handsHoldMs = Math.max(0, this.handsHoldMs - dtMs);
      this.stanceHoldMs = Math.max(0, this.stanceHoldMs - dtMs * 1.6);
      this.stanceSamples = [];

      let hint = 'ক্যামেরা থেকে এমন দূরত্বে দাঁড়ান যাতে মাথা থেকে কোমর দেখা যায়';
      if (!upperBodyVisible) {
        hint =
          torsoHeight > 0.56
            ? 'একটু পিছিয়ে দাঁড়ান (5–7 ft) যাতে কোমর পর্যন্ত দেখা যায়'
            : !hipVis
              ? 'কাঁধ ও কোমর (hips) ফ্রেমের ভেতর আনুন'
              : 'দুই কাঁধ ক্যামেরার সামনে স্পষ্টভাবে রাখুন';
      } else if (shMidX <= 0.22) {
        hint = 'একটু ডানে সরে ফ্রেমের মাঝখানে আসুন';
      } else if (shMidX >= 0.78) {
        hint = 'একটু বামে সরে ফ্রেমের মাঝখানে আসুন';
      } else {
        hint = 'বুক ও কাঁধ ফ্রেমের মাঝখানে রাখুন';
      }

      return {
        check: {
          step: 'position_check',
          hasPose: true,
          fpsReady: true,
          centered,
          upperBodyVisible,
          handsVisible,
          holdingStill,
          hint,
          allReady: false,
          qualityScore,
        },
        progress: 0,
        completedBaseline: null,
      };
    }

    if (!handsVisible) {
      this.handsHoldMs = Math.max(0, this.handsHoldMs - dtMs);
      this.stanceHoldMs = Math.max(0, this.stanceHoldMs - dtMs * 1.4);
      this.stanceSamples = [];
      const missingHand =
        (lw.visibility ?? 0) <= CALIBRATION_THRESHOLDS.wristVis ||
        (rw.visibility ?? 0) <= CALIBRATION_THRESHOLDS.wristVis;
      return {
        check: {
          step: 'hands_check',
          hasPose: true,
          fpsReady: true,
          centered: true,
          upperBodyVisible: true,
          handsVisible: false,
          holdingStill,
          hint: missingHand
            ? 'দুই হাত (কনুই ও কবজি) camera frame-এর মধ্যে আনুন'
            : 'দুই কনুই ও হাত পরিষ্কারভাবে দেখা যাচ্ছে না — একটু জায়গা নিন',
          allReady: false,
          qualityScore,
        },
        progress: 0,
        completedBaseline: null,
      };
    }

    // Hands hold window (~280ms) before locking into stance baseline capture
    this.handsHoldMs = Math.min(280, this.handsHoldMs + dtMs);
    if (this.handsHoldMs < 280) {
      return {
        check: {
          step: 'hands_check',
          hasPose: true,
          fpsReady: true,
          centered: true,
          upperBodyVisible: true,
          handsVisible: true,
          holdingStill,
          hint: 'দুই হাত পাওয়া গেছে — এবার আপনার স্বাভাবিক batting stance নিন',
          allReady: false,
          qualityScore,
        },
        progress: 0.08,
        completedBaseline: null,
      };
    }

    const step: CalibrationStepId = 'stance_capture';
    if (holdingStill) {
      this.stanceHoldMs = Math.min(1350, this.stanceHoldMs + dtMs);
      this.stanceSamples.push({
        shoulderMidX: shMidX,
        shoulderMidY: shMidY,
        shoulderWidth,
        hipMidX,
        hipMidY,
        torsoHeight,
        lwX,
        lwY: lw.y,
        rwX,
        rwY: rw.y,
        quality: qualityScore,
        t: nowMs,
      });
      if (this.stanceSamples.length > 60) {
        this.stanceSamples.shift();
      }
    } else {
      this.stanceHoldMs = Math.max(0, this.stanceHoldMs - dtMs * 1.1);
      if (this.stanceHoldMs < 150) {
        this.stanceSamples = [];
      }
    }

    const progress = Math.min(1, this.stanceHoldMs / 1350);
    if (this.stanceHoldMs >= 1350 && this.stanceSamples.length >= 6) {
      const s = this.stanceSamples;
      const lwRest = { x: median(s.map((x) => x.lwX)), y: median(s.map((x) => x.lwY)) };
      const rwRest = { x: median(s.map((x) => x.rwX)), y: median(s.map((x) => x.rwY)) };
      const baseline: CalibrationBaseline = {
        shoulderMidX: median(s.map((x) => x.shoulderMidX)),
        shoulderMidY: median(s.map((x) => x.shoulderMidY)),
        shoulderWidth: median(s.map((x) => x.shoulderWidth)),
        hipMidX: median(s.map((x) => x.hipMidX)),
        hipMidY: median(s.map((x) => x.hipMidY)),
        torsoHeight: median(s.map((x) => x.torsoHeight)),
        leftWristRest: lwRest,
        rightWristRest: rwRest,
        wristRestY: (lwRest.y + rwRest.y) * 0.5,
        handedness,
        mirrored,
        aspectRatio: videoWidth / Math.max(1, videoHeight),
        qualityScore: Math.round(median(s.map((x) => x.quality))),
        capturedAt: nowMs,
      };
      return {
        check: {
          step: 'ready',
          hasPose: true,
          fpsReady: true,
          centered: true,
          upperBodyVisible: true,
          handsVisible: true,
          holdingStill: true,
          hint: 'Tracking ready — বল আসছে!',
          allReady: true,
          qualityScore: baseline.qualityScore,
        },
        progress: 1,
        completedBaseline: baseline,
      };
    }

    return {
      check: {
        step,
        hasPose: true,
        fpsReady: true,
        centered: true,
        upperBodyVisible: true,
        handsVisible: true,
        holdingStill,
        hint: holdingStill
          ? 'দারুণ! আপনার স্বাভাবিক batting stance ধরে রাখুন…'
          : 'শরীর ও হাত নড়ছে — স্ট্যান্স নিয়ে ১ সেকেন্ড স্থির দাঁড়ান',
        allReady: false,
        qualityScore,
      },
      progress,
      completedBaseline: null,
    };
  }
}

/**
 * Checks whether recalibration should be suggested due to orientation change,
 * prolonged tracking loss (>4.5s), or a sustained large framing distance shift.
 * Short landmark flickers never trigger full recalibration.
 */
export function shouldTriggerRecalibration(
  baseline: CalibrationBaseline | null,
  landmarks: NormalizedLandmark[] | null,
  lostDurationMs: number,
  videoWidth: number,
  videoHeight: number
): string | null {
  if (!baseline) return 'Missing stance baseline';
  if (videoWidth > 0 && videoHeight > 0) {
    const curRatio = videoWidth / videoHeight;
    const orientationFlipped =
      (baseline.aspectRatio >= 1 && curRatio < 0.92) ||
      (baseline.aspectRatio < 1 && curRatio > 1.08);
    if (orientationFlipped) {
      return 'Camera orientation changed — recalibrate stance';
    }
  }
  if (lostDurationMs >= 4500) {
    return 'Tracking lost for several seconds — tap Recalibrate if you changed player';
  }
  if (landmarks && landmarks.length >= 25) {
    const ls = landmarks[LM.L_SHOULDER];
    const rs = landmarks[LM.R_SHOULDER];
    const lh = landmarks[LM.L_HIP];
    const rh = landmarks[LM.R_HIP];
    if ((ls.visibility ?? 0) > 0.5 && (rs.visibility ?? 0) > 0.5 && (lh.visibility ?? 0) > 0.4 && (rh.visibility ?? 0) > 0.4) {
      const torsoNow = Math.abs((lh.y + rh.y) * 0.5 - (ls.y + rs.y) * 0.5);
      const ratioDiff = Math.abs(torsoNow - baseline.torsoHeight) / Math.max(0.12, baseline.torsoHeight);
      if (ratioDiff > 0.65) {
        return 'Standing distance changed significantly — quick recalibrate recommended';
      }
    }
  }
  return null;
}

/**
 * Lightweight stateless framing helper preserved for unit tests & diagnostics.
 */
export function evaluateFraming(
  landmarks: NormalizedLandmark[] | null,
  prevMid: { x: number; y: number } | null
): { check: FramingCheck; mid: { x: number; y: number } | null; baseline: CalibrationBaseline | null } {
  if (!landmarks || landmarks.length < 25) {
    return {
      check: {
        step: 'position_check',
        hasPose: false,
        fpsReady: true,
        centered: false,
        upperBodyVisible: false,
        handsVisible: false,
        holdingStill: false,
        hint: 'ক্যামেরার সামনে দাঁড়ান',
        allReady: false,
        qualityScore: 0,
      },
      mid: null,
      baseline: null,
    };
  }

  const ls = landmarks[LM.L_SHOULDER];
  const rs = landmarks[LM.R_SHOULDER];
  const le = landmarks[LM.L_ELBOW];
  const re = landmarks[LM.R_ELBOW];
  const lw = landmarks[LM.L_WRIST];
  const rw = landmarks[LM.R_WRIST];
  const lh = landmarks[LM.L_HIP];
  const rh = landmarks[LM.R_HIP];

  const shoulderVis = (ls.visibility ?? 0) > 0.42 && (rs.visibility ?? 0) > 0.42;
  const hipVis = (lh.visibility ?? 0) > 0.3 && (rh.visibility ?? 0) > 0.3;
  const elbowVis = (le.visibility ?? 0) > 0.34 && (re.visibility ?? 0) > 0.34;
  const handsVis =
    elbowVis && (lw.visibility ?? 0) > 0.34 && (rw.visibility ?? 0) > 0.34;

  const lsX = toDisplayX(ls.x, true);
  const rsX = toDisplayX(rs.x, true);
  const midX = (lsX + rsX) * 0.5;
  const midY = (ls.y + rs.y) * 0.5;
  const hipMidX = (toDisplayX(lh.x, true) + toDisplayX(rh.x, true)) * 0.5;
  const hipMidY = (lh.y + rh.y) * 0.5;
  const torsoHeight = Math.max(0.12, Math.abs(hipMidY - midY));

  const centered = midX > 0.22 && midX < 0.78 && midY > 0.1 && midY < 0.64;
  const upperBodyVisible = shoulderVis && hipVis && torsoHeight >= 0.11 && torsoHeight <= 0.56;
  const motion = prevMid ? Math.hypot(midX - prevMid.x, midY - prevMid.y) : 0;
  const holdingStill = motion < 0.034;

  let hint = 'স্বাভাবিক batting stance ধরে রাখুন';
  if (!upperBodyVisible) {
    hint = torsoHeight > 0.56 ? 'একটু পিছিয়ে দাঁড়ান (5–7 ft)' : 'কাঁধ ও কোমর ফ্রেমে দেখান';
  } else if (!centered) {
    hint = midX < 0.22 ? 'একটু ডানে সরুন' : midX > 0.78 ? 'একটু বামে সরুন' : 'মাঝখানে দাঁড়ান';
  } else if (!handsVis) {
    hint = 'দুই হাত ও কনুই ফ্রেমের মধ্যে আনুন';
  } else if (!holdingStill) {
    hint = '১ সেকেন্ড স্থির দাঁড়ান…';
  }

  return {
    check: {
      step: centered && upperBodyVisible && handsVis ? 'stance_capture' : 'position_check',
      hasPose: true,
      fpsReady: true,
      centered,
      upperBodyVisible,
      handsVisible: handsVis,
      holdingStill,
      hint,
      allReady: centered && upperBodyVisible && handsVis && holdingStill,
      qualityScore: 80,
    },
    mid: { x: midX, y: midY },
    baseline: {
      shoulderMidX: midX,
      shoulderMidY: midY,
      shoulderWidth: Math.max(0.08, Math.abs(lsX - rsX)),
      hipMidX,
      hipMidY,
      torsoHeight,
      leftWristRest: { x: toDisplayX(lw.x, true), y: lw.y },
      rightWristRest: { x: toDisplayX(rw.x, true), y: rw.y },
      wristRestY: (lw.y + rw.y) * 0.5,
      handedness: 'RHB',
      mirrored: true,
      aspectRatio: 4 / 3,
      qualityScore: 80,
      capturedAt: 0,
    },
  };
}
