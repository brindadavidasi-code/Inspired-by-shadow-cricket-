import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CAMERA_AUTO_PAUSE_CONFIG,
  CameraAutoPauseController,
} from './autoPauseStateMachine';

test('normal player detection stays active without pausing', () => {
  const ctrl = new CameraAutoPauseController();
  const s1 = ctrl.updateFrame(33, true, '', 100);
  const s2 = ctrl.updateFrame(33, true, '', 133);
  assert.equal(s1.state, 'active');
  assert.equal(s1.isPaused, false);
  assert.equal(s1.didJustPause, false);
  assert.equal(s2.state, 'active');
});

test('brief single-frame or short dropout stays in grace period without pausing', () => {
  const ctrl = new CameraAutoPauseController();
  const s1 = ctrl.updateFrame(40, false, 'Step back', 100);
  assert.equal(s1.state, 'grace');
  assert.equal(s1.isPaused, false);
  assert.equal(s1.didJustPause, false);

  const s2 = ctrl.updateFrame(200, false, 'Step back', 300);
  assert.equal(s2.state, 'grace');
  assert.equal(s2.isPaused, false);

  // Brief lighting flicker resolves before gracePeriodMs
  const s3 = ctrl.updateFrame(33, true, '', 333);
  assert.equal(s3.state, 'active');
  assert.equal(s3.outOfFrameMs, 0);
  assert.equal(s3.isPaused, false);
});

test('sustained player absence triggers auto-pause exactly once (no duplicates)', () => {
  const ctrl = new CameraAutoPauseController();
  let t = 0;
  let pauseEvents = 0;
  for (let i = 0; i < 20; i++) {
    t += 100;
    const snap = ctrl.updateFrame(100, false, 'Move into frame', t);
    if (snap.didJustPause) pauseEvents += 1;
  }
  assert.equal(pauseEvents, 1);
  assert.equal(ctrl.getState(), 'paused_lost');
  assert.equal(ctrl.isPaused(), true);
});

test('returning player automatically resumes after recoverConfirmMs with cooldown', () => {
  const ctrl = new CameraAutoPauseController();
  let t = 0;
  for (let i = 0; i < 12; i++) {
    t += 100;
    ctrl.updateFrame(100, false, 'Step back', t);
  }
  assert.equal(ctrl.getState(), 'paused_lost');

  // Player returns momentarily (< recoverConfirmMs) -> still paused_lost
  const mid = ctrl.updateFrame(150, true, '', t + 150);
  assert.equal(mid.state, 'paused_lost');
  assert.equal(mid.isPaused, true);
  assert.equal(mid.didJustDetectPlayer, false);

  // Player holds steady -> automatically resumes into active state
  const resumed = ctrl.updateFrame(250, true, '', t + 400);
  assert.equal(resumed.state, 'active');
  assert.equal(resumed.isPaused, false);
  assert.equal(resumed.playerDetected, false);
  assert.equal(resumed.didJustDetectPlayer, true);

  // Brief flicker immediately after auto-resume is ignored by cooldown
  const cooldownTick = ctrl.updateFrame(100, false, 'Step back', t + 500);
  assert.equal(cooldownTick.state, 'active');
  assert.equal(cooldownTick.isPaused, false);

  // After cooldown expires, leaving frame triggers grace period again normally
  const afterCooldown = ctrl.updateFrame(
    100,
    false,
    'Step back',
    t + 400 + CAMERA_AUTO_PAUSE_CONFIG.pauseCooldownMs + 50
  );
  assert.equal(afterCooldown.state, 'grace');
  assert.equal(afterCooldown.isPaused, false);
});

test('manual resume applies cooldown to avoid immediate bounce-back pause', () => {
  const ctrl = new CameraAutoPauseController();
  ctrl.triggerImmediatePause('Interrupted', 1000);
  ctrl.resume(1200);

  // During cooldown window, brief glitch is ignored
  const s = ctrl.updateFrame(100, false, 'Step back', 1400);
  assert.equal(s.state, 'active');
  assert.equal(s.isPaused, false);

  // After cooldown window expires, grace period starts normally
  const sAfter = ctrl.updateFrame(100, false, 'Step back', 1200 + CAMERA_AUTO_PAUSE_CONFIG.pauseCooldownMs + 50);
  assert.equal(sAfter.state, 'grace');
  assert.equal(sAfter.isPaused, false);
});

test('watchdog triggers safe auto-pause when camera feed freezes or stalls', () => {
  const ctrl = new CameraAutoPauseController();
  const notStale = ctrl.checkWatchdog(1500, 1000);
  assert.equal(notStale, null);

  const stale = ctrl.checkWatchdog(1000 + CAMERA_AUTO_PAUSE_CONFIG.staleWatchdogMs + 50, 1000);
  assert.ok(stale);
  assert.equal(stale.state, 'paused_lost');
  assert.equal(stale.isPaused, true);
  assert.equal(stale.didJustPause, true);

  // Repeated watchdog ticks do not duplicate pause events
  assert.equal(ctrl.checkWatchdog(3000, 1000), null);
});

test('immediate pause on track mute or disconnect emits didJustPause once', () => {
  const ctrl = new CameraAutoPauseController();
  const first = ctrl.triggerImmediatePause('Camera muted', 500);
  assert.equal(first.isPaused, true);
  assert.equal(first.didJustPause, true);

  const second = ctrl.triggerImmediatePause('Camera disconnected', 600);
  assert.equal(second.isPaused, true);
  assert.equal(second.didJustPause, false);
  assert.equal(second.command, 'Camera disconnected');
});
