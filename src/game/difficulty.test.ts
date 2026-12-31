import assert from 'node:assert/strict';
import test from 'node:test';
import { classifySwingTiming } from './battingPipeline';
import { DEFAULT_SETTINGS, loadSettings } from './data';
import {
  DIFFICULTY_ORDER,
  DIFFICULTY_TUNING,
  normalizeDifficulty,
} from './difficulty';
import { evaluateShot, generateDelivery, simulateBotShot } from './physics';
import type { DeliverySpec } from './types';

function makeGoodBall(speedKph = 132): DeliverySpec {
  return {
    kind: 'fast',
    label: 'Seam Up',
    style: 'fast',
    side: 'over',
    speedKph,
    bounceX: 0.18,
    bounceZ: 0.72,
    lineBand: 'off_stump',
    lengthBand: 'good',
    swingAmount: 0.08,
    spinTurn: 0,
    bounceMult: 1.0,
    color: '#78FF06',
    isWide: false,
    isNoBall: false,
    targetHitStumps: true,
  };
}

test('normalizeDifficulty maps legacy club/pro/legend cleanly onto easy/medium/hard/expert', () => {
  assert.equal(normalizeDifficulty('club'), 'easy');
  assert.equal(normalizeDifficulty('easy'), 'easy');
  assert.equal(normalizeDifficulty('pro'), 'medium');
  assert.equal(normalizeDifficulty('medium'), 'medium');
  assert.equal(normalizeDifficulty('legend'), 'hard');
  assert.equal(normalizeDifficulty('hard'), 'hard');
  assert.equal(normalizeDifficulty('expert'), 'expert');
  assert.equal(normalizeDifficulty('unknown'), 'medium');
  assert.equal(DEFAULT_SETTINGS.difficulty, 'medium');

  const store = new Map<string, string>();
  const prevStorage = (globalThis as unknown as { localStorage?: Storage }).localStorage;
  (globalThis as unknown as { localStorage: Storage }).localStorage = {
    get length() {
      return store.size;
    },
    clear: () => store.clear(),
    getItem: (k: string) => store.get(k) ?? null,
    key: (i: number) => Array.from(store.keys())[i] ?? null,
    removeItem: (k: string) => {
      store.delete(k);
    },
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
  };
  try {
    store.set('shadow_cricket_settings_v2', JSON.stringify({ difficulty: 'legend' }));
    assert.equal(loadSettings().difficulty, 'hard');
    store.set('shadow_cricket_settings_v2', JSON.stringify({ difficulty: 'expert' }));
    assert.equal(loadSettings().difficulty, 'expert');
  } finally {
    if (prevStorage) {
      (globalThis as unknown as { localStorage: Storage }).localStorage = prevStorage;
    }
  }
});

test('Timing windows and bowling speeds progress strictly across Easy -> Medium -> Hard -> Expert', () => {
  const perfWindows = DIFFICULTY_ORDER.map((d) => DIFFICULTY_TUNING[d].perfectWinMs);
  assert.ok(perfWindows[0] > perfWindows[1]);
  assert.ok(perfWindows[1] > perfWindows[2]);
  assert.ok(perfWindows[2] > perfWindows[3]);

  // A 75ms offset is PERFECT on Easy, EARLY on Medium/Hard/Expert
  assert.equal(classifySwingTiming(-75, 'easy', 0.9).timingClass, 'PERFECT');
  assert.equal(classifySwingTiming(-75, 'medium', 0.9).timingClass, 'EARLY');
  assert.equal(classifySwingTiming(-75, 'hard', 0.9).timingClass, 'EARLY');
  assert.equal(classifySwingTiming(-75, 'expert', 0.9).timingClass, 'EARLY');

  // Bowling speed increases monotonically across tiers
  const avgSpeeds = DIFFICULTY_ORDER.map((d) => {
    let sum = 0;
    for (let i = 0; i < 120; i++) {
      sum += generateDelivery('mumbai', d, 'fast', false, 'express').speedKph;
    }
    return sum / 120;
  });
  assert.ok(avgSpeeds[0] < avgSpeeds[1], `Easy (${avgSpeeds[0]}) < Medium (${avgSpeeds[1]})`);
  assert.ok(avgSpeeds[1] < avgSpeeds[2], `Medium (${avgSpeeds[1]}) < Hard (${avgSpeeds[2]})`);
  assert.ok(avgSpeeds[2] < avgSpeeds[3], `Hard (${avgSpeeds[2]}) < Expert (${avgSpeeds[3]})`);
});

test('Lofted batting six rate drops realistically from Easy to Expert (no six every ball)', () => {
  const N = 600;
  const ball = makeGoodBall();

  const stats = DIFFICULTY_ORDER.map((d) => {
    let sixes = 0;
    let wickets = 0;
    for (let i = 0; i < N; i++) {
      // Simulate a player repeatedly lofting slightly off-center swings (-55ms..+55ms)
      const offsetMs = ((i % 11) - 5) * 18; // -90ms .. +90ms spread
      const res = evaluateShot(
        ball,
        'front_middle',
        offsetMs / 380,
        true,
        'mumbai',
        'RHB',
        d,
        'balanced',
        1.05,
        { timingOffsetMs: offsetMs, flightDurationSec: 0.9 }
      );
      if (res.isSix) sixes += 1;
      if (res.dismissal) wickets += 1;
    }
    return { d, sixRate: sixes / N, wicketRate: wickets / N };
  });

  // Strict monotonic difficulty progression
  assert.ok(
    stats[0].sixRate > stats[1].sixRate,
    `Easy sixRate (${stats[0].sixRate.toFixed(3)}) > Medium (${stats[1].sixRate.toFixed(3)})`
  );
  assert.ok(
    stats[1].sixRate > stats[2].sixRate,
    `Medium sixRate (${stats[1].sixRate.toFixed(3)}) > Hard (${stats[2].sixRate.toFixed(3)})`
  );
  assert.ok(
    stats[2].sixRate > stats[3].sixRate,
    `Hard sixRate (${stats[2].sixRate.toFixed(3)}) > Expert (${stats[3].sixRate.toFixed(3)})`
  );
  // Expert must not hand out sixes on nearly every ball, while still rewarding clean hits
  assert.ok(stats[3].sixRate > 0.02 && stats[3].sixRate < 0.25, `Expert sixRate ${stats[3].sixRate}`);
  assert.ok(stats[0].wicketRate < stats[3].wicketRate, 'Expert carries higher wicket risk than Easy');
});

test('AI batting scales sensibly across Easy, Medium, Hard, and Expert', () => {
  const N = 400;
  const rpos = DIFFICULTY_ORDER.map((d) => {
    let runs = 0;
    for (let i = 0; i < N; i++) {
      const ball = generateDelivery('dubai', d, 'mixed', false);
      const out = simulateBotShot(ball, 0.72, 'dubai', d, 'balanced', i % 2 === 0 ? 'RHB' : 'LHB');
      runs += out.runs;
    }
    return (runs / N) * 6;
  });

  assert.ok(rpos[0] < rpos[2], `Easy AI RPO (${rpos[0].toFixed(2)}) < Hard AI RPO (${rpos[2].toFixed(2)})`);
  assert.ok(rpos[1] < rpos[3], `Medium AI RPO (${rpos[1].toFixed(2)}) < Expert AI RPO (${rpos[3].toFixed(2)})`);
});

test('All four difficulty tiers preserve mobile-fair timing, flight speed, and clean-shot reward', () => {
  for (const d of DIFFICULTY_ORDER) {
    const t = DIFFICULTY_TUNING[d];
    // At 60fps on mobile touchscreens, even Expert must give >= 40ms (~2.4 frames) for perfect timing
    assert.ok(t.perfectWinMs >= 40, `${d} perfectWinMs ${t.perfectWinMs}ms should be >= 40ms`);
    // Ball flight must remain readable across all tiers
    assert.ok(t.flightDurationScale >= 0.9, `${d} flightDurationScale ${t.flightDurationScale} should be >= 0.9`);
    // A perfectly timed shot in a good zone should never be disproportionately caught out
    assert.ok(t.catchPerfectGoodZone <= 0.1, `${d} catchPerfectGoodZone ${t.catchPerfectGoodZone} should be <= 0.1`);
  }
  assert.ok(DIFFICULTY_TUNING.easy.perfectWinMs >= 110, 'Easy should be genuinely forgiving');
  assert.ok(DIFFICULTY_TUNING.easy.botDefenseChance > DIFFICULTY_TUNING.medium.botDefenseChance);
  assert.ok(DIFFICULTY_TUNING.medium.botDefenseChance > DIFFICULTY_TUNING.hard.botDefenseChance);
  assert.ok(DIFFICULTY_TUNING.hard.botDefenseChance > DIFFICULTY_TUNING.expert.botDefenseChance);
});

