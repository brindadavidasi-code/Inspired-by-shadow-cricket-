import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_SETTINGS, loadSettings, saveSettings } from './data';
import {
  createAdaptiveFpsMonitor,
  resolveGraphicsQualityProfile,
  stepDownQualityTier,
} from './graphicsQuality';
import { getTonePalette } from './stadiumEnvironment';

test('resolveGraphicsQualityProfile enforces SoftwareGL safety floor regardless of preset', () => {
  for (const pref of ['auto', 'low', 'medium', 'high', 'ultra'] as const) {
    const prof = resolveGraphicsQualityProfile(true, false, pref);
    assert.equal(prof.tier, 'low');
    assert.equal(prof.shadowMapSize, 0);
    assert.equal(prof.postProcessBloom, false);
    assert.equal(prof.postProcessDof, false);
    assert.equal(prof.volumetricBeams, false);
    assert.equal(prof.particleBudget, 0);
    assert.equal(prof.pixelRatioCap, 1.0);
  }
});

test('resolveGraphicsQualityProfile caps mobile GPU fill-rate and shadow budgets safely', () => {
  const autoMobile = resolveGraphicsQualityProfile(false, true, 'auto');
  assert.equal(autoMobile.tier, 'medium');
  assert.ok(autoMobile.pixelRatioCap <= 1.35);

  const highMobile = resolveGraphicsQualityProfile(false, true, 'high');
  assert.equal(highMobile.tier, 'high');
  assert.equal(highMobile.pixelRatioCap, 1.5);
  assert.equal(highMobile.shadowMapSize, 1024);
  assert.ok(highMobile.anisoCap <= 4);

  const ultraMobile = resolveGraphicsQualityProfile(false, true, 'ultra');
  assert.equal(ultraMobile.tier, 'ultra');
  assert.ok(ultraMobile.pixelRatioCap <= 1.75);
  assert.ok(ultraMobile.shadowMapSize <= 2048);
  assert.ok(ultraMobile.crowdCount <= 960);
});

test('resolveGraphicsQualityProfile unlocks desktop Ultra 3072 shadows and Bloom on High/Ultra', () => {
  const autoDesktop = resolveGraphicsQualityProfile(false, false, 'auto');
  assert.equal(autoDesktop.tier, 'high');
  assert.equal(autoDesktop.postProcessBloom, true);
  assert.equal(autoDesktop.postProcessDof, true);
  assert.equal(autoDesktop.shadowMapSize, 2048);

  const ultraDesktop = resolveGraphicsQualityProfile(false, false, 'ultra');
  assert.equal(ultraDesktop.tier, 'ultra');
  assert.equal(ultraDesktop.shadowMapSize, 3072);
  assert.equal(ultraDesktop.hdriEnvSize, 256);
});

test('stepDownQualityTier cascades cleanly down to low and terminates with null', () => {
  assert.equal(stepDownQualityTier('ultra'), 'high');
  assert.equal(stepDownQualityTier('high'), 'medium');
  assert.equal(stepDownQualityTier('medium'), 'low');
  assert.equal(stepDownQualityTier('low'), null);
});

test('createAdaptiveFpsMonitor steps down on sustained low FPS and ignores isolated spikes', () => {
  const monitor = createAdaptiveFpsMonitor();

  // Warmup cooldown window (4s) — isolated dips must never trigger a premature drop
  for (let i = 0; i < 60; i++) {
    assert.equal(monitor.sampleFrame(0.05, 'high'), null);
  }

  // Single 150ms stall frame shouldn't trigger step-down
  assert.equal(monitor.sampleFrame(0.15, 'high'), null);

  // Healthy 60fps window resets streak cleanly
  for (let i = 0; i < 80; i++) {
    assert.equal(monitor.sampleFrame(1 / 60, 'high'), null);
  }

  // Sustained ~20 FPS for >2.2s (two 1.1s windows at 0.05s = 20fps) steps down high -> medium
  let stepped: string | null = null;
  for (let i = 0; i < 60; i++) {
    const res = monitor.sampleFrame(0.05, 'high');
    if (res) {
      stepped = res;
      break;
    }
  }
  assert.equal(stepped, 'medium');
});

test('DEFAULT_SETTINGS and loadSettings support graphicsQuality with auto default', () => {
  assert.equal(DEFAULT_SETTINGS.graphicsQuality, 'auto');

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
    saveSettings({ ...DEFAULT_SETTINGS, graphicsQuality: 'ultra' });
    assert.equal(loadSettings().graphicsQuality, 'ultra');

    store.set('shadow_cricket_settings_v2', JSON.stringify({ graphicsQuality: 'invalid_tier' }));
    assert.equal(loadSettings().graphicsQuality, 'auto');
  } finally {
    if (prevStorage) {
      (globalThis as unknown as { localStorage: Storage }).localStorage = prevStorage;
    }
  }
});

test('getTonePalette returns natural daylight, dusk, night, sunset, and cloudy palettes', () => {
  for (const tone of ['warm', 'day', 'cool', 'sunset', 'dusk', 'cloudy'] as const) {
    const pal = getTonePalette(tone);
    assert.ok(pal.sunIntensity > 1.5 && pal.sunIntensity < 4.0);
    assert.ok(pal.hemiIntensity > 0.8 && pal.hemiIntensity < 2.0);
    assert.ok(pal.fogDensity > 0 && pal.fogDensity < 0.01);
    assert.ok(pal.envIntensity > 0 && pal.envIntensity <= 1.0);
  }
  const cloudy = getTonePalette('cloudy');
  const sunny = getTonePalette('day');
  assert.ok(cloudy.sunIntensity < sunny.sunIntensity);
});
