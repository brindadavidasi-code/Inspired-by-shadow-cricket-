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

function installMockDocumentForCanvas(): () => void {
  const prevDoc = (globalThis as unknown as { document?: unknown }).document;
  (globalThis as unknown as { document: unknown }).document = {
    createElement: () => {
      let lastImg: { width: number; height: number; data: Uint8ClampedArray } | null = null;
      const canvas: Record<string, unknown> = {
        width: 256,
        height: 256,
        getContext: () => ({
          fillStyle: '#000',
          strokeStyle: '#000',
          globalAlpha: 1,
          lineWidth: 1,
          font: '',
          textAlign: 'left',
          textBaseline: 'alphabetic',
          createLinearGradient: () => ({ addColorStop: () => {} }),
          createRadialGradient: () => ({ addColorStop: () => {} }),
          fillRect: () => {},
          strokeRect: () => {},
          beginPath: () => {},
          arc: () => {},
          ellipse: () => {},
          moveTo: () => {},
          lineTo: () => {},
          save: () => {},
          restore: () => {},
          translate: () => {},
          rotate: () => {},
          stroke: () => {},
          fill: () => {},
          setLineDash: () => {},
          closePath: () => {},
          rect: () => {},
          fillText: () => {},
          drawImage: () => {},
          createImageData: (w: number, h: number) => {
            lastImg = { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
            return lastImg;
          },
          getImageData: (_sx: number, _sy: number, sw: number, sh: number) => {
            if (lastImg && lastImg.width === sw && lastImg.height === sh) return lastImg;
            lastImg = { width: sw, height: sh, data: new Uint8ClampedArray(sw * sh * 4) };
            return lastImg;
          },
          putImageData: (img: { width: number; height: number; data: Uint8ClampedArray }) => {
            lastImg = img;
            canvas.lastImageData = img;
          },
        }),
      };
      return canvas;
    },
  };
  return () => {
    if (prevDoc !== undefined) {
      (globalThis as unknown as { document: unknown }).document = prevDoc;
    } else {
      delete (globalThis as unknown as { document?: unknown }).document;
    }
  };
}

test('Priority 2B sky and drifting cloud layer textures are seamless, horizon-feathered, and preserve all 6 tones', async () => {
  const restore = installMockDocumentForCanvas();
  try {
    const { createCloudLayerTexture, createSkyTexture } = await import('./stadiumEnvironment');
    for (const tone of ['warm', 'day', 'cool', 'sunset', 'dusk', 'cloudy'] as const) {
      const pal = getTonePalette(tone);
      const cloudTex = createCloudLayerTexture(tone, 512, 256);
      assert.equal(cloudTex.colorSpace, THREE.SRGBColorSpace);
      assert.equal(cloudTex.wrapS, THREE.RepeatWrapping);
      assert.equal(cloudTex.wrapT, THREE.ClampToEdgeWrapping);

      const canvasObj = cloudTex.image as unknown as {
        width: number;
        height: number;
        lastImageData: { width: number; height: number; data: Uint8ClampedArray };
      };
      const { width, height, data } = canvasObj.lastImageData;
      assert.equal(width, 512);
      assert.equal(height, 256);

      // Must contain visible clouds in the upper/mid dome and cleanly fade to 0 alpha near/below horizon
      let skyCloudPixels = 0;
      let horizonLeakPixels = 0;
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const a = data[(y * width + x) * 4 + 3];
          if (y >= 26 && y <= 140 && a > 12) skyCloudPixels++;
          if (y >= Math.ceil(height * 0.61) && a > 0) horizonLeakPixels++;
        }
      }
      assert.ok(skyCloudPixels > 500, `${tone} has rich cloud structure`);
      assert.equal(horizonLeakPixels, 0, `${tone} clouds fade cleanly before horizon seam`);

      // Horizontal periodic wrap continuity at x = 0 vs x = width - 1
      let maxAlphaJump = 0;
      for (let y = 24; y < 145; y++) {
        const a0 = data[(y * width) * 4 + 3];
        const a1 = data[(y * width + width - 1) * 4 + 3];
        maxAlphaJump = Math.max(maxAlphaJump, Math.abs(a0 - a1));
      }
      assert.ok(maxAlphaJump <= 24, `${tone} horizontal cloud wrap is seamless (max delta ${maxAlphaJump})`);

      const skyOnly = createSkyTexture(pal, tone, false);
      const skyWithClouds = createSkyTexture(pal, tone, true);
      assert.equal(skyOnly.colorSpace, THREE.SRGBColorSpace);
      assert.equal(skyWithClouds.colorSpace, THREE.SRGBColorSpace);

      cloudTex.dispose();
      skyOnly.dispose();
      skyWithClouds.dispose();
    }
  } finally {
    restore();
  }
});

test('Priority 2B sculpted mountains, feathered mist, trees, and skylines produce valid vertex AO, inward normals, and safe radii', async () => {
  const restore = installMockDocumentForCanvas();
  try {
    const {
      createLayeredMistArc,
      createMountainArc,
      createOakTreesInstanced,
      createPineTreesInstanced,
      createResourceTracker,
      createSkylineInstanced,
    } = await import('./stadiums/components');

    const tracker = createResourceTracker();

    // 1. Sculpted 3D mountain arc (flatTop and ridge)
    const tableMtn = createMountainArc(tracker, 148, '#53414A', '#D07D52', 51, 32, Math.PI * 0.84, true, 505, 0);
    const mGeo = tableMtn.geometry;
    const mMat = tableMtn.material as THREE.MeshStandardMaterial;
    assert.equal(mMat.vertexColors, true);
    assert.ok(mGeo.attributes.color, 'mountain geometry carries baked vertex colors');
    assert.ok(mGeo.attributes.position.count >= 33 * 6, 'multi-row 3D massif geometry');

    // Verify front slope vertices face inward toward stadium origin (normal dot -pos > 0)
    const posAttr = mGeo.attributes.position;
    const normAttr = mGeo.attributes.normal;
    let inwardCount = 0;
    let frontSamples = 0;
    for (let i = 0; i < posAttr.count; i++) {
      if (i % 6 === 2) {
        const dot =
          -posAttr.getX(i) * normAttr.getX(i) + -posAttr.getZ(i) * normAttr.getZ(i);
        if (dot > 0) inwardCount++;
        frontSamples++;
      }
      const r = Math.hypot(posAttr.getX(i), posAttr.getZ(i));
      assert.ok(r <= 174, `mountain vertex radius ${r.toFixed(1)} stays inside sky dome`);
    }
    assert.ok(inwardCount / frontSamples > 0.9, 'front mountain cliff normals face stadium interior');

    // 2. Curved feathered mist arc
    const mist = createLayeredMistArc(tracker, 144, 47.2, 10.5, Math.PI * 0.72, '#FFE9D2', 0.28, 0, 0.011);
    const mistMat = mist.material as THREE.MeshBasicMaterial;
    assert.equal(mistMat.transparent, true);
    assert.equal(mistMat.depthWrite, false);
    assert.equal(mistMat.fog, true);

    // 3. Instanced Oaks & Pines with baked vertex AO on merged crowns/boughs
    const oaks = createOakTreesInstanced(tracker, [
      { x: -10, z: -86, scale: 1.0 },
      { x: 10, z: -86, scale: 1.15 },
    ]);
    assert.equal(oaks.children.length, 2);
    const oakCrown = oaks.children[1] as THREE.InstancedMesh;
    assert.ok(oakCrown.geometry.attributes.color, 'oak crown has baked AO color attribute');
    assert.equal((oakCrown.material as THREE.MeshStandardMaterial).vertexColors, true);

    const pines = createPineTreesInstanced(tracker, [
      { x: -14, z: -90, scale: 1.0, y: 1.2 },
      { x: 14, z: -90, scale: 1.1, y: 0.4 },
    ]);
    assert.equal(pines.children.length, 2);
    const pineCrown = pines.children[1] as THREE.InstancedMesh;
    assert.ok(pineCrown.geometry.attributes.color, 'pine boughs have baked AO color attribute');
    assert.equal((pineCrown.material as THREE.MeshStandardMaterial).vertexColors, true);

    // 4. Skyline presets (towers + terrace)
    const towers = createSkylineInstanced(tracker, '#152742', '#7DD3FC', 20, 140, 34, 62, Math.PI * 1.8, 123, 0, {
      heightBias: 'towers',
    });
    const terrace = createSkylineInstanced(tracker, '#6E4F40', '#FDE7BA', 20, 122, 9, 17, Math.PI * 1.8, 409, 0, {
      heightBias: 'terrace',
    });
    assert.ok(towers.children.length >= 2);
    assert.ok(terrace.children.length === 2, 'terrace style uses walls + pitched slate roofs');

    tracker.disposeAll();
  } finally {
    restore();
  }
});

test('Priority 2C floodlight masts, sightscreen, dugouts/broadcast, railings, columns, and all 5 stadiums build cleanly', async () => {
  const restore = installMockDocumentForCanvas();
  try {
    const {
      createFieldDugoutsAndBroadcast,
      createFloodLedTexture,
      createFloodlightMast,
      createHaloSpriteTexture,
      createInstancedArcColumns,
      createInstancedArcRailings,
      createResourceTracker,
      createSightscreenAssembly,
    } = await import('./stadiums/components');
    const { ALL_STADIUM_IDS, buildStadiumArchitecture } = await import('./stadiums');

    const tracker = createResourceTracker();
    const glowMat = tracker.trackMat(new THREE.MeshBasicMaterial({ color: '#FFFFFF' }));
    const haloTex = tracker.trackTex(createHaloSpriteTexture('#FFFFFF'));
    const ledTex = tracker.trackTex(createFloodLedTexture(6, 3));

    // 1. Floodlight masts across all 4 styles
    for (const style of ['monopole', 'curved_lords', 'lattice_classic', 'hex_modern'] as const) {
      const halos: THREE.Sprite[] = [];
      const beams: THREE.Mesh[] = [];
      const mast = createFloodlightMast(
        0,
        -75,
        38,
        style,
        glowMat,
        haloTex,
        ledTex,
        tracker,
        halos,
        0.5,
        '#94A3B8',
        '#1E293B',
        1.0,
        beams,
        true
      );
      let meshCount = 0;
      let instCount = 0;
      mast.traverse((o) => {
        if (o instanceof THREE.InstancedMesh) {
          instCount++;
          for (let k = 0; k < o.instanceMatrix.array.length; k++) {
            assert.ok(Number.isFinite(o.instanceMatrix.array[k]), `${style} inst matrix finite`);
          }
        } else if (o instanceof THREE.Mesh) {
          meshCount++;
        }
      });
      assert.ok(meshCount >= 8, `${style} includes plinth, base plate, cooling box, catwalk, bezel trims`);
      assert.ok(instCount >= 2, `${style} includes instanced struts and glare louvers`);
      assert.equal(halos.length, 1);
      assert.equal(beams.length, 1);
    }

    // 2. Sightscreen non-coplanar face clearance + mobile caster bogies
    const screen = createSightscreenAssembly(tracker, 2, '#0F172A', '#1E3A8A', false);
    const meshes: THREE.Mesh[] = [];
    const insts: THREE.InstancedMesh[] = [];
    screen.traverse((o) => {
      if (o instanceof THREE.InstancedMesh) insts.push(o);
      else if (o instanceof THREE.Mesh) meshes.push(o);
    });
    assert.ok(insts.length >= 1, 'sightscreen includes instanced mobile caster wheels');
    assert.ok(meshes.length >= 8, 'sightscreen includes sill, frame, center rib, perimeter stiles, rear gussets, and face');
    const faceMesh = meshes.find((m) => m.geometry instanceof THREE.PlaneGeometry);
    assert.ok(faceMesh && faceMesh.position.z > 0.24, 'sightscreen face plane is cleanly offset ahead of backing frame');

    // 3. Dugouts, coolers, upgraded broadcast cameras & field-side parabolic mics
    const dugouts = createFieldDugoutsAndBroadcast(tracker, 2);
    assert.equal(dugouts.children.length, 23, 'dugouts + coolers + camera upgrades + fieldside mics use 23 instanced draw calls');

    // 4. Instanced arc railings & structural columns
    const testMat = tracker.trackMat(new THREE.MeshStandardMaterial({ color: '#CBD5E1' }));
    const rails = createInstancedArcRailings(tracker, testMat, [
      { thetaStart: -0.5, thetaLen: 1.0, radius: 75, y: 9.0, height: 0.8 },
    ]);
    const cols = createInstancedArcColumns(tracker, testMat, [
      { thetaStart: -0.5, thetaLen: 1.0, radius: 85, yBottom: 0, yTop: 18, count: 6 },
    ]);
    assert.equal(rails.children.length, 2, 'railings emit rail bar + vertical post instanced batches');
    assert.equal(cols.count, 6);

    tracker.disposeAll();

    // 5. All 5 stadiums build, pass finite matrix/vertex + vertexColors + tracked-texture checks, and dispose cleanly
    for (const id of ALL_STADIUM_IDS) {
      const built = buildStadiumArchitecture(id, {
        ropeRadius: 60.5,
        fieldRadius: 64.0,
        maxAniso: 4,
        crowdCount: 400,
        floodlightColor: '#FFF5E0',
        floodHaloOpacity: 0.65,
        isNightLike: id === 'dubai',
        volumetricBeams: true,
        includeSightscreen: true,
        homeTeamHex: '#1D4ED8',
        awayTeamHex: '#EAB308',
      });
      const sceneTextures = new Set<THREE.Texture>();
      let missingVertexColor = 0;
      built.group.traverse((o) => {
        if (o instanceof THREE.InstancedMesh) {
          for (let i = 0; i < o.instanceMatrix.array.length; i++) {
            assert.ok(Number.isFinite(o.instanceMatrix.array[i]), `${id} finite instance matrix`);
          }
        }
        if (o instanceof THREE.Mesh) {
          const pos = o.geometry.attributes.position;
          if (pos) {
            for (let i = 0; i < Math.min(pos.array.length, 120); i++) {
              assert.ok(Number.isFinite(pos.array[i]), `${id} finite vertex position`);
            }
          }
          const mats = Array.isArray(o.material) ? o.material : [o.material];
          for (const m of mats) {
            if (m instanceof THREE.MeshStandardMaterial || m instanceof THREE.MeshPhysicalMaterial) {
              if (m.vertexColors && !o.geometry.attributes.color) missingVertexColor++;
              if (m.map) sceneTextures.add(m.map);
              if (m.normalMap) sceneTextures.add(m.normalMap);
              if (m.roughnessMap) sceneTextures.add(m.roughnessMap);
              if (m.emissiveMap) sceneTextures.add(m.emissiveMap);
            } else if (m instanceof THREE.MeshBasicMaterial && m.map) {
              sceneTextures.add(m.map);
            }
          }
        }
      });
      assert.equal(missingVertexColor, 0, `${id} has zero vertexColors without color attr`);
      assert.ok(sceneTextures.size <= built.stats.textureCount, `${id} tracks all scene textures`);
      built.dispose();
    }
  } finally {
    restore();
  }
});

test('Priority 2D LED ribbons, floodlights, boundary rope/cushions, reflections, and broadcast atmosphere across all 5 stadiums', async () => {
  const restore = installMockDocumentForCanvas();
  try {
    const {
      createBoundaryPerimeter,
      createLedRibbonTexture,
      createMastSharedAssets,
      createResourceTracker,
      createVenueBoardTexture,
      createHaloSpriteTexture,
      createFloodLedTexture,
    } = await import('./stadiums/components');
    const { ALL_STADIUM_IDS, buildStadiumArchitecture } = await import('./stadiums');
    const { createVenueEnvironmentTexture } = await import('./stadiumEnvironment');

    const tracker = createResourceTracker();

    // 1. LED ribbon & digital vs matte painted venue boards
    const ribTex = tracker.trackTex(createLedRibbonTexture('#0EA5E9', '#FFC20F', 'TEST', '#061226', 6, 4));
    assert.equal(ribTex.anisotropy, 4);
    assert.equal(ribTex.colorSpace, THREE.SRGBColorSpace);

    const digiBoard = tracker.trackTex(
      createVenueBoardTexture(['A', 'B'], '#000', '#111', '#0EF', '#FF0', '#FFF', 4, true)
    );
    const matteBoard = tracker.trackTex(
      createVenueBoardTexture(['C', 'D'], '#143A24', '#1A4A2E', '#E2E8F0', '#84CC16', '#FFF', 4, false)
    );
    assert.equal(digiBoard.anisotropy, 4);
    assert.equal(matteBoard.anisotropy, 4);

    // 2. Floodlight mast standby vs night panel luminance scaling
    const glowMat = tracker.trackMat(new THREE.MeshBasicMaterial({ color: '#FFF4DC' }));
    const haloTex = tracker.trackTex(createHaloSpriteTexture('#FFF4DC'));
    const ledTex = tracker.trackTex(createFloodLedTexture(6, 3));
    const dayMast = createMastSharedAssets(tracker, glowMat, haloTex, ledTex, 0.08);
    const nightMast = createMastSharedAssets(tracker, glowMat, haloTex, ledTex, 0.72);
    assert.ok(
      dayMast.panelMat.color.getHex() !== nightMast.panelMat.color.getHex(),
      'daytime floodlight banks dim cleanly compared to active night illumination'
    );

    // 3. Boundary perimeter includes braided rope + 8 anchor straps + clearcoat athletic vinyl cushions
    const perimeter = createBoundaryPerimeter(tracker, 60.0, '#0F5132', '#F59E0B', 48, '#F8FAFC', true);
    assert.equal(perimeter.children.length, 3, 'rope mesh + instanced straps + instanced cushions');
    const cushionInst = perimeter.children[2] as THREE.InstancedMesh;
    const cushionMat = cushionInst.material as THREE.MeshPhysicalMaterial;
    assert.ok(cushionMat instanceof THREE.MeshPhysicalMaterial);
    assert.ok(cushionMat.clearcoat > 0.15 && cushionMat.clearcoat <= 0.4);

    // 4. Environment HDR reflection panorama works across all 6 tones
    for (const tone of ['warm', 'day', 'cool', 'sunset', 'dusk', 'cloudy'] as const) {
      const envTex = createVenueEnvironmentTexture(getTonePalette(tone), tone, 128, 64);
      assert.equal(envTex.mapping, THREE.EquirectangularReflectionMapping);
      envTex.dispose();
    }

    tracker.disposeAll();

    // 5. All 5 stadiums maintain safe emissive caps, no unlit LED ribbons (except heritage/matte boards), and matte/glossy separation
    for (const id of ALL_STADIUM_IDS) {
      const isNight = id === 'dubai';
      const built = buildStadiumArchitecture(id, {
        ropeRadius: 60.0,
        fieldRadius: 68.0,
        maxAniso: 4,
        crowdCount: 400,
        floodlightColor: '#FFF5E0',
        floodHaloOpacity: isNight ? 0.72 : 0.14,
        isNightLike: isNight,
        volumetricBeams: true,
        includeSightscreen: true,
      });

      let maxEmissive = 0;
      let clearcoatMaterials = 0;
      built.group.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          const mats = Array.isArray(o.material) ? o.material : [o.material];
          for (const m of mats) {
            if (m instanceof THREE.MeshStandardMaterial || m instanceof THREE.MeshPhysicalMaterial) {
              const emissiveMag = Math.max(m.emissive.r, m.emissive.g, m.emissive.b);
              maxEmissive = Math.max(maxEmissive, emissiveMag * m.emissiveIntensity);
            }
            if (m instanceof THREE.MeshPhysicalMaterial && m.clearcoat > 0.15) {
              clearcoatMaterials++;
            }
          }
        }
      });

      assert.ok(maxEmissive <= 0.6, `${id} keeps emissive intensity ${maxEmissive} below bloom washout threshold`);
      assert.ok(clearcoatMaterials >= 2, `${id} includes dedicated clearcoat optical/architectural/vinyl reflections`);
      built.dispose();
    }
  } finally {
    restore();
  }
});

test('Priority 3A curved 3D grass blades, verge tufts, and 5-stadium outfield grass keep pitch clear and match venue variation', async () => {
  const restore = installMockDocumentForCanvas();
  try {
    const {
      buildCurvedGrassClumpGeometry,
      createInstancedGrassTufts,
      createInstancedOutfieldGrass,
      createResourceTracker,
    } = await import('./stadiums/components');
    const { STADIUMS } = await import('./data');

    const tracker = createResourceTracker();

    // 1. Curved multi-blade clump geometry with root-to-tip vertex AO & upward normals
    const clumpGeo = tracker.trackGeo(
      buildCurvedGrassClumpGeometry(4, 0.052, 0.078, 0.026, 0.065, 0.032, 9422)
    );
    const pos = clumpGeo.attributes.position;
    const norm = clumpGeo.attributes.normal;
    const col = clumpGeo.attributes.color;
    assert.equal(pos.count, 20, '4 curved 2-segment blades use 20 vertices');
    assert.ok(col, 'curved blade clump carries baked root-to-tip vertex AO colors');
    let minAo = Infinity;
    let maxAo = -Infinity;
    for (let i = 0; i < pos.count; i++) {
      assert.ok(Number.isFinite(pos.getY(i)) && pos.getY(i) >= 0);
      assert.ok(norm.getY(i) > 0.7, 'upward-biased blade normals shade seamlessly with turf');
      minAo = Math.min(minAo, col.getX(i));
      maxAo = Math.max(maxAo, col.getX(i));
    }
    assert.ok(minAo < 0.55 && maxAo > 0.95, `root-to-tip AO range ${minAo.toFixed(2)}..${maxAo.toFixed(2)}`);

    // 2. Upgraded curved verge grass tufts
    const verge = createInstancedGrassTufts(tracker, [
      { thetaStart: 0, thetaLen: Math.PI * 2, rMin: 61.2, rMax: 63.3, yBase: 0, count: 160 },
    ]);
    assert.ok(verge.children.length >= 2);
    const vergeMesh = verge.children[0] as THREE.InstancedMesh;
    assert.equal((vergeMesh.material as THREE.MeshStandardMaterial).vertexColors, true);
    assert.equal(vergeMesh.geometry.attributes.position.count, 25, '5-blade curved verge clump uses 25 vertices');

    tracker.disposeAll();

    // 3. Outfield 3D grass across all 5 stadiums
    const m4 = new THREE.Matrix4();
    const posV = new THREE.Vector3();
    for (const s of STADIUMS) {
      const sTracker = createResourceTracker();
      const g = createInstancedOutfieldGrass(sTracker, {
        outfieldTint: s.outfieldTint,
        fieldRadius: 68.0,
        ropeRadius: 60.0,
        totalClumps: 2400,
        seedInit: 9403,
      });
      assert.equal(g.children.length, 5, `${s.id} builds 1 inner + 4 quadrant frustum-culled batches`);

      let totalInstances = 0;
      let pitchViolations = 0;
      let ropeViolations = 0;
      let nanCount = 0;
      const colorHashes = new Set<string>();

      for (const child of g.children) {
        const inst = child as THREE.InstancedMesh;
        totalInstances += inst.count;
        assert.equal((inst.material as THREE.MeshStandardMaterial).vertexColors, true);
        assert.ok(inst.instanceColor, `${s.id} outfield grass carries per-instance stripe/patch color`);

        for (let i = 0; i < inst.count; i++) {
          inst.getMatrixAt(i, m4);
          posV.setFromMatrixPosition(m4);
          if (!Number.isFinite(posV.x) || !Number.isFinite(posV.y) || !Number.isFinite(posV.z)) {
            nanCount++;
          }
          if (Math.abs(posV.x) < 2.04 && Math.abs(posV.z) < 12.05) {
            pitchViolations++;
          }
          const r = Math.hypot(posV.x, posV.z);
          if (r > 60.0) {
            ropeViolations++;
          }
          if (i < 40 && inst.instanceColor) {
            colorHashes.add(
              `${inst.instanceColor.getX(i).toFixed(2)}_${inst.instanceColor.getY(i).toFixed(2)}`
            );
          }
        }
      }

      assert.equal(totalInstances, 2400, `${s.id} places full requested clump budget`);
      assert.equal(nanCount, 0, `${s.id} zero NaN grass transforms`);
      assert.equal(pitchViolations, 0, `${s.id} strictly excludes 22-yard pitch & skirt`);
      assert.equal(ropeViolations, 0, `${s.id} keeps all outfield grass inside boundary rope`);
      assert.ok(colorHashes.size >= 4, `${s.id} exhibits multi-tone mowing stripe & patch color variation`);
      sTracker.disposeAll();
    }
  } finally {
    restore();
  }
});

test('Priority 3B cricket pitch wear details, multi-strip cricket square, and 3D pitch-skirt fringe tufts integrate seamlessly', async () => {
  const restore = installMockDocumentForCanvas();
  try {
    const {
      createInstancedPitchFringeGrass,
      createResourceTracker,
    } = await import('./stadiums/components');
    const { createPitchSkirtTexture } = await import('./graphicsQuality');
    const { createOutfieldTexture } = await import('./stadiumEnvironment');

    const tracker = createResourceTracker();

    // 1. Upgraded pitch-skirt texture
    const skirtTex = tracker.trackTex(createPitchSkirtTexture(4));
    assert.equal(skirtTex.anisotropy, 4);
    assert.equal(skirtTex.colorSpace, THREE.SRGBColorSpace);

    // 2. Outfield canvas texture with multi-strip center cricket square & markings
    const outfieldTex = tracker.trackTex(createOutfieldTexture('#2F7B32', 4, true, 1024));
    assert.equal(outfieldTex.anisotropy, 4);
    assert.equal(outfieldTex.colorSpace, THREE.SRGBColorSpace);

    // 3. GPU-instanced pitch fringe grass tufts along 22-yard clay border & outer warning apron
    const fringe = createInstancedPitchFringeGrass(tracker, {
      outfieldTint: '#2F7B32',
      ropeRadius: 60.0,
      apronInnerRadius: 63.4,
      fringeCount: 520,
      seedInit: 7193,
    });
    assert.equal(fringe.children.length, 2, 'contains pitch-skirt fringe + warning-apron fringe batches');

    let totalTufts = 0;
    const m4 = new THREE.Matrix4();
    const posV = new THREE.Vector3();
    let nanCount = 0;
    let pitchViolations = 0; // cannot be inside the 3.05m clay pitch (|x| < 1.52m, |z| < 11.4m)

    for (const child of fringe.children) {
      const inst = child as THREE.InstancedMesh;
      totalTufts += inst.count;
      assert.equal((inst.material as THREE.MeshStandardMaterial).vertexColors, true);
      assert.ok(inst.instanceColor, 'pitch fringe tufts carry per-instance grass tint');

      for (let i = 0; i < inst.count; i++) {
        inst.getMatrixAt(i, m4);
        posV.setFromMatrixPosition(m4);
        if (!Number.isFinite(posV.x) || !Number.isFinite(posV.y) || !Number.isFinite(posV.z)) {
          nanCount++;
        }
        if (Math.abs(posV.x) < 1.52 && Math.abs(posV.z) < 11.4) {
          pitchViolations++;
        }
      }
    }

    assert.equal(totalTufts, 520, 'places full requested pitch fringe tuft count');
    assert.equal(nanCount, 0, 'zero NaN fringe transforms');
    assert.equal(pitchViolations, 0, 'fringe tufts stay strictly outside the 3.05m clay wicket strip');

    tracker.disposeAll();
  } finally {
    restore();
  }
});

test('Priority 3C articulated crowd spectator busts, left/right arm cheering gestures, baked vertex AO, and team jersey blending across all 5 stadiums', async () => {
  const restore = installMockDocumentForCanvas();
  try {
    const {
      createSpectatorGeometry,
      createInstancedCrowdFromBands,
      createResourceTracker,
    } = await import('./stadiums/components');
    const { ALL_STADIUM_IDS, buildStadiumArchitecture } = await import('./stadiums');

    const tracker = createResourceTracker();

    // 1. Articulated spectator bust geometry (torso, shoulders, head, cap, and left/right arms)
    const specGeo = tracker.trackGeo(createSpectatorGeometry());
    const pos = specGeo.attributes.position;
    const norm = specGeo.attributes.normal;
    const col = specGeo.attributes.color;
    const part = specGeo.attributes.aPartId;

    assert.ok(pos.count >= 130 && pos.count <= 180, `spectator bust vertex count ${pos.count}`);
    assert.ok(specGeo.index, 'spectator geometry is indexed for GPU efficiency');
    assert.ok(col, 'spectator carries baked vertex AO');
    assert.ok(part, 'spectator carries per-vertex aPartId');

    let minAo = Infinity;
    let maxAo = -Infinity;
    const partIds = new Set<number>();
    for (let i = 0; i < pos.count; i++) {
      assert.ok(Number.isFinite(norm.getX(i)));
      minAo = Math.min(minAo, col.getX(i));
      maxAo = Math.max(maxAo, col.getX(i));
      partIds.add(Math.round(part.getX(i)));
    }
    assert.ok(minAo >= 0.50 && maxAo <= 1.10, `vertex AO range ${minAo.toFixed(2)}..${maxAo.toFixed(2)}`);
    assert.ok(partIds.has(0), 'has torso partId 0');
    assert.ok(partIds.has(1), 'has face partId 1');
    assert.ok(partIds.has(2), 'has cap partId 2');
    assert.ok(partIds.has(3), 'has left arm partId 3');
    assert.ok(partIds.has(4), 'has right arm partId 4');

    // 2. Crowd bands instantiation with team jersey colors & sector chunking
    const crowd = createInstancedCrowdFromBands(
      [
        {
          thetaStart: 0,
          thetaLen: Math.PI * 0.8,
          rows: [
            [64, 2.0],
            [67, 3.5],
            [70, 5.0],
          ],
        },
      ],
      120,
      ['#F8FAFC', '#1E3A5F'],
      tracker,
      9001,
      1,
      '#1D4ED8',
      '#EAB308'
    );

    assert.ok(crowd.mesh.children.length >= 2, 'subdivides 0.8PI arc into frustum-culled sectors');
    assert.equal(crowd.count, 120);

    const firstSector = crowd.mesh.children[0] as THREE.InstancedMesh;
    assert.ok(firstSector.geometry.attributes.aSkinColor, 'has instanced aSkinColor');
    assert.ok(firstSector.geometry.attributes.aCapColor, 'has instanced aCapColor');
    assert.ok(firstSector.geometry.attributes.aCrowdSeed, 'has instanced aCrowdSeed (speed/phase/jump/cap)');
    assert.ok(firstSector.instanceColor, 'has instanced jersey instanceColor');

    tracker.disposeAll();

    // 3. Verify all 5 stadiums instantiate crowd cleanly with team jersey support
    for (const id of ALL_STADIUM_IDS) {
      const built = buildStadiumArchitecture(id, {
        ropeRadius: 60.0,
        fieldRadius: 68.0,
        maxAniso: 4,
        crowdCount: 450,
        floodlightColor: '#FFF5E0',
        floodHaloOpacity: 0.35,
        isNightLike: id === 'dubai',
        volumetricBeams: true,
        includeSightscreen: true,
        homeTeamHex: '#1D4ED8',
        awayTeamHex: '#EAB308',
      });

      assert.ok(built.crowdUniforms.length >= 1, `${id} exposes crowd uniforms handle for celebration anims`);
      assert.ok(built.group.getObjectByName('instanced_crowd_sectors'), `${id} contains sectorized crowd`);

      built.dispose();
    }
  } finally {
    restore();
  }
});

test('Outfield grass visual correction and complete mobile performance profile optimization', async () => {
  const restore = installMockDocumentForCanvas();
  try {
    const { createOutfieldTexture, createStadiumEnvironment } = await import('./stadiumEnvironment');
    const { resolveGraphicsQualityProfile, createAdaptiveFpsMonitor } = await import('./graphicsQuality');
    const { createResourceTracker } = await import('./stadiums/components');

    const tracker = createResourceTracker();

    // 1. Outfield texture generates smooth manicured turf with cylinder mowing passes and cricket square
    const tex = tracker.trackTex(createOutfieldTexture('#2F7B32', 4, true, 1024));
    assert.equal(tex.colorSpace, THREE.SRGBColorSpace);
    assert.equal(tex.anisotropy, 4);

    // 2. Mobile GPU profiles for MediaTek Dimensity 6300 (Mali-G57 MC2)
    const mobileAuto = resolveGraphicsQualityProfile(false, true, 'auto');
    assert.equal(mobileAuto.tier, 'medium');
    assert.equal(mobileAuto.postProcessBloom, false);
    assert.equal(mobileAuto.postProcessDof, false);
    assert.ok(mobileAuto.pixelRatioCap <= 1.35);
    assert.ok(mobileAuto.shadowMapSize <= 1024);

    const mobileHigh = resolveGraphicsQualityProfile(false, true, 'high');
    assert.equal(mobileHigh.tier, 'high');
    assert.equal(mobileHigh.postProcessDof, false, 'DoF disabled on mobile to prevent Mali fill-rate stalls');
    assert.equal(mobileHigh.shadowMapSize, 1024);
    assert.ok(mobileHigh.pixelRatioCap <= 1.5);

    const mobileUltra = resolveGraphicsQualityProfile(false, true, 'ultra');
    assert.equal(mobileUltra.tier, 'ultra');
    assert.equal(mobileUltra.postProcessDof, false);
    assert.ok(mobileUltra.pixelRatioCap <= 1.75);

    // 3. Adaptive FPS Monitor responds smoothly to sustained load
    const monitor = createAdaptiveFpsMonitor();
    assert.equal(monitor.sampleFrame(0.016, 'medium'), null);
    monitor.reset();

    // 4. Test stadium environment construction & verify playable outfield has zero scattered weed clumps
    const dummyScene = new THREE.Scene();
    const dummyHemi = new THREE.HemisphereLight();
    const dummySun = new THREE.DirectionalLight();
    const dummyRim = new THREE.DirectionalLight();
    const dummyRenderer = {
      toneMappingExposure: 1.0,
      shadowMap: { enabled: true },
      setPixelRatio: () => {},
      setSize: () => {},
      compile: () => {},
      render: () => {},
      dispose: () => {},
    } as unknown as THREE.WebGLRenderer;

    const envCtrl = createStadiumEnvironment({
      scene: dummyScene,
      renderer: dummyRenderer,
      hemiLight: dummyHemi,
      sunLight: dummySun,
      rimLight: dummyRim,
      maxAniso: 4,
      initialStadiumId: 'mumbai',
      includePitch: true,
      includeMarkings: true,
      outfieldTexSize: 1024,
      crowdCount: 400,
    });

    const turfGroup = dummyScene.getObjectByName('priority3_3d_turf') as THREE.Group;
    assert.ok(turfGroup, 'priority3_3d_turf group is mounted');
    // Playable outfield must have 0 scattered 3D weed clumps
    const outfieldClumps = turfGroup.getObjectByName('instanced_outfield_grass');
    assert.ok(!outfieldClumps, 'scattered 3D weed clumps are completely removed from outfield');

    // Switch stadium cleanly
    envCtrl.applyStadium('london');
    envCtrl.updateAtmosphere(1.5, 0.5);

    // Cleanup
    envCtrl.dispose();
    tracker.disposeAll();
  } finally {
    restore();
  }
});




