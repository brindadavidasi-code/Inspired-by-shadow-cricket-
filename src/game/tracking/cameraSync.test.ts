import assert from 'node:assert/strict';
import test from 'node:test';
import {
  classifySwingTiming,
  predictBallContactTimeMs,
  SWEET_SPOT_PROGRESS,
} from '../battingPipeline';
import { DIFFICULTY_ORDER, DIFFICULTY_TUNING } from '../difficulty';
import { OneEuroFilter, type ExtendedMotionSnapshot } from './motionFeatures';
import { SwingStateMachine } from './swingStateMachine';
import type { LandmarkQualitySnapshot } from './types';

function makeQuality(health: 'GOOD' | 'LOW' | 'LOST', stale = false): LandmarkQualitySnapshot {
  return {
    health,
    internalScore: health === 'GOOD' ? 92 : health === 'LOW' ? 58 : 0,
    frameAgeMs: stale ? 400 : 33,
    stale,
    bothWristsOk: health !== 'LOST',
    dominantWristOk: health !== 'LOST',
    elbowsOk: health !== 'LOST',
    shouldersOk: health !== 'LOST',
    hipsOk: health !== 'LOST',
    inPosition: health !== 'LOST',
    inPosCommand: '',
    userHint: '',
  };
}

function makeMotion(overrides: Partial<ExtendedMotionSnapshot> = {}): ExtendedMotionSnapshot {
  return {
    timestamp: 1000,
    dtSec: 0.033,
    torso: 0.3,
    shoulderMid: { x: 0.5, y: 0.35 },
    shoulderWidth: 0.22,
    shoulderTilt: 0,
    wristSpeed: 1.4,
    netDisp: 0.09,
    dx: 0.08,
    dy: 0.02,
    startY: 0.55,
    endY: 0.57,
    endX: 0.62,
    elbowExtensionDelta: 0.06,
    shoulderRotationDelta: 0.03,
    dominantSide: 'right',
    dualWristSync: 0.85,
    straightness: 0.82,
    pathLen: 0.11,
    peakSpeed: 1.5,
    sampleCount: 4,
    activeTrail: [],
    ...overrides,
  };
}

test('SwingStateMachine anchors 2-frame defensive push timestamp back to swing onset', () => {
  const sm = new SwingStateMachine();
  const good = makeQuality('GOOD');
  const m1 = makeMotion({ wristSpeed: 1.45, netDisp: 0.085, straightness: 0.78 });
  const m2 = makeMotion({ wristSpeed: 1.5, netDisp: 0.095, straightness: 0.8 });

  // Frame 1 at 1000ms enters SWINGING and waits for confirmation frame
  assert.equal(sm.update(m1, good, null, 1000, 1, true), null);
  assert.equal(sm.getPhase(), 'SWINGING');

  // Frame 2 at 1040ms emits defensive swing with timestamp averaged back to onset (1020ms, not 1040ms)
  const ev = sm.update(m2, good, null, 1040, 1, true);
  assert.ok(ev, 'Expected defensive swing event on frame 2');
  assert.equal(ev.intent, 'defensive');
  assert.equal(ev.timestamp, 1020);
  assert.equal(ev.estimatedContactAt, 1030);
});

test('SwingStateMachine fires corroborated normal/fast swings on frame 1 and rejects idle jitter', () => {
  const sm = new SwingStateMachine();
  const good = makeQuality('GOOD');

  // Idle fidget rejected
  const jitter = makeMotion({ wristSpeed: 0.45, netDisp: 0.02, elbowExtensionDelta: 0.004, shoulderRotationDelta: 0.002 });
  assert.equal(sm.update(jitter, good, null, 1000, 2, true), null);

  // Real drive triggers immediately on frame 1 with zero artificial confirmation lag
  const drive = makeMotion({ wristSpeed: 2.35, netDisp: 0.12, straightness: 0.65 });
  const ev = sm.update(drive, good, null, 1033, 2, true);
  assert.ok(ev, 'Expected immediate frame-1 trigger on corroborated drive');
  assert.equal(ev.intent, 'normal');
  assert.equal(ev.timestamp, 1033);
  // Duplicate event blocked for same delivery
  assert.equal(sm.update(drive, good, null, 1066, 2, true), null);
});

test('SwingStateMachine survives brief tracking blur and recovers cleanly after prolonged loss', () => {
  const sm = new SwingStateMachine();
  const good = makeQuality('GOOD');
  const lost = makeQuality('LOST', true);

  // Enter PREPARE/SWINGING via defensive frame 1
  const def = makeMotion({ wristSpeed: 1.4, netDisp: 0.08, straightness: 0.72 });
  assert.equal(sm.update(def, good, null, 2000, 3, true), null);
  assert.equal(sm.getPhase(), 'SWINGING');

  // Brief blur (120ms < 280ms grace) preserves active swing phase
  assert.equal(sm.update(null, lost, null, 2050, 3, true), null);
  assert.equal(sm.update(null, lost, null, 2170, 3, true), null);
  assert.equal(sm.getPhase(), 'SWINGING');

  // Prolonged loss (>= 280ms) safely resets to READY without emitting a phantom shot
  assert.equal(sm.update(null, lost, null, 2360, 3, true), null);
  assert.equal(sm.getPhase(), 'READY');

  // Recovery works normally on next clean swing
  const fast = makeMotion({ wristSpeed: 3.1, netDisp: 0.14, straightness: 0.62 });
  const recovered = sm.update(fast, good, null, 2500, 3, true);
  assert.ok(recovered, 'Tracking should recover cleanly and accept next valid swing');
  assert.equal(recovered.intent, 'fast');
});

test('OneEuroFilter resets cleanly across frame dropout gaps without lagging behind', () => {
  const f = new OneEuroFilter(2.0, 3.2, 1.4);
  assert.equal(f.filter(0.2, 1000), 0.2);
  const smoothed = f.filter(0.22, 1033);
  assert.ok(smoothed > 0.2 && smoothed <= 0.22);

  // After a 450ms tracking dropout (>280ms), filter snaps directly to fresh coordinate
  assert.equal(f.filter(0.75, 1483), 0.75);
});

test('Visual-progress contact prediction stays synced under frame drops and matches steady FPS', () => {
  const flightStartMs = 1000;
  const durSec = 0.9;
  const steadyPredicted = predictBallContactTimeMs(flightStartMs, durSec);

  // At 60 FPS with zero drops (prog = 0.5 at 1450ms), both formulas match identically
  const nowSteady = flightStartMs + 0.5 * durSec * 1000;
  const visualSteady = nowSteady + (SWEET_SPOT_PROGRESS - 0.5) * durSec * 1000;
  assert.equal(visualSteady, steadyPredicted);

  // With a 120ms frame drop, visual ball is still at prog = 0.5 at wall time 1570ms.
  // Visual-progress prediction shifts by +120ms so swinging at the visible ball is PERFECT, not LATE.
  const nowDropped = nowSteady + 120;
  const visualDropped = nowDropped + (SWEET_SPOT_PROGRESS - 0.5) * durSec * 1000;
  assert.equal(visualDropped - nowDropped, steadyPredicted - nowSteady);

  // Verify EARLY / PERFECT / LATE classification across all 4 difficulties
  for (const d of DIFFICULTY_ORDER) {
    const win = DIFFICULTY_TUNING[d].perfectWinMs;
    assert.equal(classifySwingTiming(0, d, durSec).timingClass, 'PERFECT');
    assert.equal(classifySwingTiming(-(win + 10), d, durSec).timingClass, 'EARLY');
    assert.equal(classifySwingTiming(win + 10, d, durSec).timingClass, 'LATE');
  }
});
