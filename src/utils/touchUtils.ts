import type React from 'react';

export interface FastTapOptions {
  stopPropagation?: boolean;
  preventDefault?: boolean;
  /** Fire instantaneously on pointerdown (0ms latency) for non-scrolling HUD/game buttons. */
  immediate?: boolean;
}

const TAP_MOVE_THRESHOLD_PX = 24;
const CLICK_DEDUP_WINDOW_MS = 450;

interface PointerStart {
  pointerId: number;
  x: number;
  y: number;
}

const activePointers = new WeakMap<EventTarget, PointerStart>();
const lastElementTapMs = new WeakMap<EventTarget, number>();
let lastGlobalFastTapMs = 0;

/**
 * Creates props for buttons and UI switches to respond reliably on the FIRST touch on
 * Android/mobile WebView without waiting for delayed synthetic clicks, without sticky-hover
 * double-taps, and without accidentally firing while scrolling inside modals/carousels.
 *
 * Safe for touchscreens, desktop mouse clicks, and keyboard (Space/Enter) activation.
 */
export function fastTap(action: () => void, options: FastTapOptions = {}) {
  const fire = (target: EventTarget | null, e?: React.SyntheticEvent) => {
    if (options.stopPropagation) {
      e?.stopPropagation();
    }
    if (options.preventDefault) {
      e?.preventDefault();
    }
    const now = Date.now();
    lastGlobalFastTapMs = now;
    if (target) {
      lastElementTapMs.set(target, now);
    }
    action();
  };

  return {
    onPointerDown: (e: React.PointerEvent) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (options.immediate) {
        activePointers.delete(e.currentTarget);
        fire(e.currentTarget, e);
        return;
      }
      activePointers.set(e.currentTarget, {
        pointerId: e.pointerId,
        x: e.clientX,
        y: e.clientY,
      });
    },
    onPointerUp: (e: React.PointerEvent) => {
      if (options.immediate) return;
      const start = activePointers.get(e.currentTarget);
      if (!start || start.pointerId !== e.pointerId) return;
      activePointers.delete(e.currentTarget);
      const dist = Math.hypot(e.clientX - start.x, e.clientY - start.y);
      if (dist > TAP_MOVE_THRESHOLD_PX) return;
      fire(e.currentTarget, e);
    },
    onPointerCancel: (e: React.PointerEvent) => {
      activePointers.delete(e.currentTarget);
    },
    onPointerLeave: (e: React.PointerEvent) => {
      if (e.pointerType === 'mouse') {
        activePointers.delete(e.currentTarget);
      }
    },
    onClick: (e: React.MouseEvent) => {
      const now = Date.now();
      const elLast = lastElementTapMs.get(e.currentTarget) ?? 0;
      if (now - elLast < CLICK_DEDUP_WINDOW_MS || now - lastGlobalFastTapMs < 180) {
        e.preventDefault();
        if (options.stopPropagation) {
          e.stopPropagation();
        }
        return;
      }
      // Keyboard activation (Enter / Space) or browsers that dispatch click only
      fire(e.currentTarget, e);
    },
  };
}
