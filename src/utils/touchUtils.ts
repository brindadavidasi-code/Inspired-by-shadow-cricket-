import type React from 'react';

export interface FastTapOptions {
  stopPropagation?: boolean;
  preventDefault?: boolean;
}

/**
 * Creates props for buttons and UI switches to respond on the FIRST touch on mobile/Android
 * without waiting for the synthetic 300ms click delay or requiring a second tap due to
 * mobile browser hover/focus state traps.
 *
 * Safe on both touchscreens, desktop mouse clicks, and keyboard (Space/Enter) interactions.
 */
export function fastTap(action: () => void, options: FastTapOptions = {}) {
  let lastTriggerTime = 0;

  const trigger = (e?: React.SyntheticEvent) => {
    if (options.stopPropagation) {
      e?.stopPropagation();
    }
    if (options.preventDefault) {
      e?.preventDefault();
    }
    lastTriggerTime = Date.now();
    action();
  };

  return {
    onPointerDown: (e: React.PointerEvent) => {
      // Ignore non-primary buttons (right click, etc.)
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      trigger(e);
    },
    onClick: (e: React.MouseEvent) => {
      // If pointerdown already triggered this action in the last 400ms, prevent duplicate execution
      if (Date.now() - lastTriggerTime < 400) {
        e.preventDefault();
        if (options.stopPropagation) {
          e.stopPropagation();
        }
        return;
      }
      // Otherwise, this was a keyboard activation (Space / Enter on focused button)
      trigger(e);
    },
  };
}
