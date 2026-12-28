import type { NormalizedLandmark } from '@mediapipe/tasks-vision';

export interface BatExtensionSignal {
  /** True when coherent moving pixels extend noticeably beyond the gripped wrist (e.g., bat or badminton racket). */
  detected: boolean;
  /** Normalized motion energy beyond wrist (0..1). */
  energy: number;
  /** Timestamp (ms) of detection frame. */
  timestampMs: number;
  /** Held-object confidence smoothed over recent frames (0..1). */
  confidence: number;
}

const GRID_W = 48;
const GRID_H = 36;
const L_ELBOW = 13;
const R_ELBOW = 14;
const L_WRIST = 15;
const R_WRIST = 16;

/**
 * Ultra-lightweight (<1ms) worker-side handheld object extension detector.
 * Samples luminance frame-difference strictly past the player's wrists along each
 * forearm vector (1.0x..2.2x forearm length). Works for any elongated handheld prop
 * (cricket bat, badminton racket, stick) without downloading or running a heavy CNN
 * object detector that would lag Android WebViews.
 */
export class BatExtensionDetector {
  private canvas: OffscreenCanvas | null = null;
  private ctx: OffscreenCanvasRenderingContext2D | null = null;
  private bufA = new Uint8Array(GRID_W * GRID_H);
  private bufB = new Uint8Array(GRID_W * GRID_H);
  private useBufA = true;
  private hasPrev = false;
  private smoothedConf = 0;

  private ensureContext(): OffscreenCanvasRenderingContext2D | null {
    if (this.ctx) return this.ctx;
    if (typeof OffscreenCanvas === 'undefined') return null;
    try {
      this.canvas = new OffscreenCanvas(GRID_W, GRID_H);
      this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
      return this.ctx;
    } catch {
      return null;
    }
  }

  public reset(): void {
    this.hasPrev = false;
    this.smoothedConf = 0;
  }

  public analyze(
    bitmap: ImageBitmap,
    landmarks: NormalizedLandmark[] | null,
    timestampMs: number
  ): BatExtensionSignal | null {
    if (!landmarks || landmarks.length < 17) {
      this.hasPrev = false;
      this.smoothedConf *= 0.9;
      return {
        detected: this.smoothedConf >= 0.35,
        energy: 0,
        timestampMs,
        confidence: this.smoothedConf,
      };
    }

    const ctx = this.ensureContext();
    if (!ctx) return null;

    ctx.drawImage(bitmap, 0, 0, GRID_W, GRID_H);
    const img = ctx.getImageData(0, 0, GRID_W, GRID_H).data;
    const curr = this.useBufA ? this.bufA : this.bufB;
    const prev = this.useBufA ? this.bufB : this.bufA;
    this.useBufA = !this.useBufA;
    for (let i = 0, p = 0; i < curr.length; i += 1, p += 4) {
      curr[i] = (img[p] * 77 + img[p + 1] * 150 + img[p + 2] * 29) >> 8;
    }

    if (!this.hasPrev) {
      this.hasPrev = true;
      this.smoothedConf *= 0.9;
      return {
        detected: this.smoothedConf >= 0.35,
        energy: 0,
        timestampMs,
        confidence: this.smoothedConf,
      };
    }

    const sampleArmExtension = (elbowIdx: number, wristIdx: number): number => {
      const e = landmarks[elbowIdx];
      const w = landmarks[wristIdx];
      if ((w.visibility ?? 0) < 0.2 || (e.visibility ?? 0) < 0.18) return 0;

      const vx = w.x - e.x;
      const vy = w.y - e.y;
      const len = Math.hypot(vx, vy);
      if (len < 0.04) return 0;
      const ux = vx / len;
      const uy = vy / len;
      // Perpendicular normal for sampling a narrow corridor around the held shaft/blade
      const px = -uy;
      const py = ux;

      let diffSum = 0;
      let count = 0;
      // Probe 6 rings extending from 0.45x..1.85x forearm length BEYOND the wrist
      for (let step = 1; step <= 6; step += 1) {
        const reach = len * (0.25 + step * 0.28);
        const cx = w.x + ux * reach;
        const cy = w.y + uy * reach;
        for (let lat = -1; lat <= 1; lat += 1) {
          const sx = Math.round((cx + px * lat * 0.045) * (GRID_W - 1));
          const sy = Math.round((cy + py * lat * 0.045) * (GRID_H - 1));
          if (sx < 1 || sx >= GRID_W - 1 || sy < 1 || sy >= GRID_H - 1) continue;
          const idx = sy * GRID_W + sx;
          diffSum += Math.abs(curr[idx] - prev[idx]);
          count += 1;
        }
      }

      if (count < 4) return 0;
      const meanDiff = diffSum / count;
      // Map raw 0..255 luma delta into normalized 0..1 energy (ignores tiny camera noise < 10)
      return Math.max(0, Math.min(1, (meanDiff - 10) / 36));
    };

    const eLeft = sampleArmExtension(L_ELBOW, L_WRIST);
    const eRight = sampleArmExtension(R_ELBOW, R_WRIST);
    const energy = Math.max(eLeft, eRight);

    // Fast attack when moving bat/racket extends past wrist, gentle decay so HUD pill stays readable
    if (energy > 0.26) {
      this.smoothedConf = Math.min(1, this.smoothedConf * 0.45 + energy * 0.85);
    } else {
      this.smoothedConf *= 0.88;
    }

    return {
      detected: this.smoothedConf >= 0.34,
      energy: Math.round(energy * 100) / 100,
      timestampMs,
      confidence: Math.round(this.smoothedConf * 100) / 100,
    };
  }
}
