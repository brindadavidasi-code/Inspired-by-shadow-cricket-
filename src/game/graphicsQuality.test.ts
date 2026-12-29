import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { DEFAULT_SETTINGS, loadSettings, saveSettings } from './data';
import {
  createAdaptiveFpsMonitor,
  createBrickPbrMaps,
  createBrushedSteelPbrMaps,
  createConcretePbrMaps,
  createGlassFacadePbrMaps,
  createMarblePbrSet,
  createMembranePbrMaps,
  createSlateRoofPbrMaps,
  createTimberPbrSet,
  createTurfMicroPbrMaps,
  resolveGraphicsQualityProfile,
  stepDownQualityTier,
  type PbrDetailMapPair,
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
    assert.ok(pal.sunIntensity > 2.0 && pal.sunIntensity < 4.2);
    assert.ok(pal.hemiIntensity >= 0.55 && pal.hemiIntensity <= 1.2);
    assert.ok(pal.sunIntensity > pal.hemiIntensity * 2.0);
    assert.ok(pal.fogDensity > 0 && pal.fogDensity < 0.01);
    assert.ok(pal.envIntensity > 0 && pal.envIntensity <= 1.0);
  }
  const cloudy = getTonePalette('cloudy');
  const sunny = getTonePalette('day');
  assert.ok(cloudy.sunIntensity < sunny.sunIntensity);
});

test('Priority 2A PBR texture generators enforce compact power-of-2 sizes, linear data space, and valid physical ranges', () => {
  const prevDoc = (globalThis as unknown as { document?: unknown }).document;
  (globalThis as unknown as { document: unknown }).document = {
    createElement: () => {
      const c = {
        width: 256,
        height: 256,
        getContext: () => ({
          createImageData: (w: number, h: number) => ({
            width: w,
            height: h,
            data: new Uint8ClampedArray(w * h * 4),
          }),
          putImageData: () => {},
        }),
      };
      return c;
    },
  };

  try {
    const sets: Array<{ name: string; maxDim: number; set: PbrDetailMapPair & { map?: THREE.Texture } }> = [
      { name: 'concrete', maxDim: 128, set: createConcretePbrMaps(4, 3, 2) },
      { name: 'steel', maxDim: 128, set: createBrushedSteelPbrMaps(4, 1, 4) },
      { name: 'brick', maxDim: 256, set: createBrickPbrMaps(4, 3, 2) },
      { name: 'membrane', maxDim: 256, set: createMembranePbrMaps(4, 1, 1) },
      { name: 'glass', maxDim: 256, set: createGlassFacadePbrMaps(4, 8, 1) },
      { name: 'slate', maxDim: 128, set: createSlateRoofPbrMaps(4, 4, 3) },
      { name: 'timber', maxDim: 256, set: createTimberPbrSet(4) },
      { name: 'marble', maxDim: 256, set: createMarblePbrSet(4) },
      { name: 'turfMicro', maxDim: 128, set: createTurfMicroPbrMaps(4, 12, 8) },
    ];

    for (const { name, maxDim, set } of sets) {
      assert.equal(set.normalMap.colorSpace, THREE.NoColorSpace, `${name} normalMap linear`);
      assert.equal(set.roughnessMap.colorSpace, THREE.NoColorSpace, `${name} roughnessMap linear`);
      assert.equal(set.normalMap.wrapS, THREE.RepeatWrapping);
      assert.equal(set.normalMap.wrapT, THREE.RepeatWrapping);
      assert.ok(set.normalMap.image.width <= maxDim && set.normalMap.image.height <= maxDim, `${name} mobile cap`);

      const nData = set.normalMap.image.data as Uint8Array;
      for (let i = 2; i < nData.length; i += 4) {
        assert.ok(nData[i] > 128, `${name} normal Z points outward`);
      }
      const rData = set.roughnessMap.image.data as Uint8Array;
      let minR = 255;
      let maxR = 0;
      for (let i = 0; i < rData.length; i += 4) {
        if (rData[i] < minR) minR = rData[i];
        if (rData[i] > maxR) maxR = rData[i];
      }
      assert.ok(maxR > minR, `${name} has realistic roughness variation`);

      if (set.map) {
        assert.equal(set.map.colorSpace, THREE.SRGBColorSpace, `${name} albedo sRGB`);
        set.map.dispose();
      }
      set.normalMap.dispose();
      set.roughnessMap.dispose();
    }
  } finally {
    if (prevDoc !== undefined) {
      (globalThis as unknown as { document: unknown }).document = prevDoc;
    } else {
      delete (globalThis as unknown as { document?: unknown }).document;
    }
  }
});
