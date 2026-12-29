import * as THREE from 'three';
import {
  countGroupDrawStats,
  createBoundaryPerimeter,
  createCrowdAtlasTexture,
  createFieldDugoutsAndBroadcast,
  createFloodLedTexture,
  createFloodlightMast,
  createGlassFacadeTexture,
  createHaloSpriteTexture,
  createInstancedCrowdFromBands,
  createInstancedGrassTufts,
  createLedRibbonTexture,
  createMastSharedAssets,
  createMembraneTexture,
  createMountainArc,
  createPineTreesInstanced,
  createResourceTracker,
  createScallopedCanopyGeometry,
  BOWL_AO,
  createSectorStripGeometry,
  createSharedStadiumPbrMaps,
  createSightscreenAssembly,
  createVenueBoardTexture,
  type CrowdBand,
} from './components';
import {
  createGlassFacadePbrMaps,
  createMarblePbrSet,
  createMembranePbrMaps,
  createTurfMicroPbrMaps,
} from '../graphicsQuality';
import type { BuiltStadiumArchitecture, StadiumBuildContext } from './types';

/**
 * Margalla Ridge Ground (Islamabad, Pakistan) — Scenic foothill cricket venue inspired by
 * Islamabad's Sector D-12 Margalla Hills stadium concept & Rawalpindi's modern LED pylons:
 * - Split open-north crescent layout keeping the rolling **Margalla Hills** framed
 *   directly behind the bowler (-Z)
 * - Distinctive **overlapping white/emerald wave-sail tensile canopy** supported by
 *   sculptural arched steel ribs (totally distinct silhouette from all other venues!)
 * - Iconic white limestone/marble **Islamic-geometric Pavilion** flanking the bowler end
 *   with pointed parabolic arch portals, emerald-tinted glass atrium & twin finials
 * - **6 tall hexagonal modern PCB-style LED floodlight masts** ringing the ground
 *   (visibly distinct 6-tower silhouette vs 4-tower venues & towerless Dubai)
 * - Multi-layered rolling dusk **Margalla Hills** foothills dotted with instanced
 *   Himalayan pine / cedar trees
 */
export function buildIslamabadMargalla(ctx: StadiumBuildContext): BuiltStadiumArchitecture {
  const tracker = createResourceTracker();
  const group = new THREE.Group();
  const haloSprites: THREE.Sprite[] = [];
  const beamMeshes: THREE.Mesh[] = [];
  const floodGlowMaterials: THREE.MeshBasicMaterial[] = [];

  const sharedPbr = createSharedStadiumPbrMaps(tracker, ctx.maxAniso);

  // Emerald green & electric lime boundary cushions
  group.add(
    createBoundaryPerimeter(tracker, ctx.ropeRadius, '#10B981', '#78FF06', 50, '#F1F5F9', true),
    createFieldDugoutsAndBroadcast(tracker, ctx.maxAniso, ctx.homeTeamHex, ctx.awayTeamHex, sharedPbr)
  );

  // Venue-specific textures
  const boardTex = tracker.trackTex(
    createVenueBoardTexture(
      ['ISLAMABAD', 'MARGALLA RIDGE', 'PAKISTAN', 'GREEN ARENA', 'RIDGE END', 'CHAMPIONS'],
      '#06231C',
      '#0B3429',
      '#78FF06',
      '#10B981',
      '#F8FAFC',
      ctx.maxAniso
    )
  );
  const crowdTex = tracker.trackTex(
    createCrowdAtlasTexture(
      ctx.maxAniso,
      '#0D2824',
      ['#10B981', '#78FF06', '#E2E8F0', '#059669', '#FACC15', '#CBD5E1', '#14B8A6'],
      26,
      '#13352D',
      '#78FF06',
      9204
    )
  );
  const sailTex = tracker.trackTex(createMembraneTexture(ctx.maxAniso, '#EAF4F0', '#A7C4B8'));
  const marbleGlassTex = tracker.trackTex(
    createGlassFacadeTexture(ctx.maxAniso, '#0A2E25', '#10B981')
  );
  const marbleSet = createMarblePbrSet(Math.min(4, ctx.maxAniso), '#EAECE8', '#8FA29B', 3, 2);
  tracker.trackTex(marbleSet.map);
  tracker.trackTex(marbleSet.normalMap);
  tracker.trackTex(marbleSet.roughnessMap);
  const sailPbr = createMembranePbrMaps(Math.min(4, ctx.maxAniso), 1, 1);
  tracker.trackTex(sailPbr.normalMap);
  tracker.trackTex(sailPbr.roughnessMap);
  const glassPbr = createGlassFacadePbrMaps(Math.min(4, ctx.maxAniso), 8, 1);
  tracker.trackTex(glassPbr.normalMap);
  tracker.trackTex(glassPbr.roughnessMap);
  const turfPbr = createTurfMicroPbrMaps(Math.min(4, ctx.maxAniso), 12, 8);
  tracker.trackTex(turfPbr.normalMap);
  tracker.trackTex(turfPbr.roughnessMap);
  const ribbonTex = tracker.trackTex(
    createLedRibbonTexture('#10B981', '#78FF06', 'MARGALLA RIDGE · ISLAMABAD', '#051914', 6)
  );

  // Shared materials
  const boardMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      map: boardTex,
      emissive: '#FFFFFF',
      emissiveMap: boardTex,
      emissiveIntensity: ctx.isNightLike ? 0.3 : 0.12,
      side: THREE.DoubleSide,
      roughness: 0.48,
    })
  );
  const seatingMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      map: crowdTex,
      side: THREE.DoubleSide,
      roughness: 0.9,
      envMapIntensity: 0.2,
      vertexColors: true,
    })
  );
  const marbleMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      map: marbleSet.map,
      side: THREE.DoubleSide,
      normalMap: marbleSet.normalMap,
      normalScale: new THREE.Vector2(0.36, 0.36),
      roughnessMap: marbleSet.roughnessMap,
      roughness: 1.0,
      metalness: 0.04,
      envMapIntensity: 0.56,
    })
  );
  const emeraldMetalMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      color: '#0D5C46',
      side: THREE.DoubleSide,
      normalMap: sharedPbr.steel.normalMap,
      normalScale: new THREE.Vector2(0.26, 0.26),
      roughnessMap: sharedPbr.steel.roughnessMap,
      roughness: 0.92,
      metalness: 0.44,
      envMapIntensity: 0.72,
    })
  );
  const sailMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      map: sailTex,
      color: '#FFFFFF',
      side: THREE.DoubleSide,
      normalMap: sailPbr.normalMap,
      normalScale: new THREE.Vector2(0.36, 0.36),
      roughnessMap: sailPbr.roughnessMap,
      roughness: 1.0,
      metalness: 0.08,
      envMapIntensity: 0.5,
      vertexColors: true,
    })
  );
  const glassAtriumMat = tracker.trackMat(
    new THREE.MeshPhysicalMaterial({
      map: marbleGlassTex,
      normalMap: glassPbr.normalMap,
      normalScale: new THREE.Vector2(0.18, 0.18),
      roughnessMap: glassPbr.roughnessMap,
      roughness: 1.0,
      metalness: 0.18,
      clearcoat: 0.88,
      clearcoatRoughness: 0.07,
      ior: 1.52,
      reflectivity: 0.92,
      envMapIntensity: 0.96,
      emissive: '#059669',
      emissiveIntensity: ctx.isNightLike ? 0.34 : 0.08,
    })
  );
  const terraceGrassMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      color: '#1F5233',
      side: THREE.DoubleSide,
      normalMap: turfPbr.normalMap,
      normalScale: new THREE.Vector2(0.45, 0.45),
      roughnessMap: turfPbr.roughnessMap,
      roughness: 1.0,
      metalness: 0,
    })
  );

  // Low perimeter boards around entire oval
  group.add(
    new THREE.Mesh(
      tracker.trackGeo(
        createSectorStripGeometry(0, Math.PI * 2, 48, [[64.2, 0], [64.2, 1.4]], 4, 1)
      ),
      boardMat
    )
  );

  const crowdBands: CrowdBand[] = [];

  // === OPEN MARGALLA HILLS TERRACE (low stepped emerald lawn facing hills at -Z) ===
  const northStart = -0.72;
  const northLen = 1.44;
  group.add(
    new THREE.Mesh(
      tracker.trackGeo(
        createSectorStripGeometry(
          northStart,
          northLen,
          14,
          [[64.6, 1.35], [68.8, 2.8], [73.4, 4.4], [78.4, 5.5], [82.0, 5.5], [83.5, 0]],
          1,
          1
        )
      ),
      terraceGrassMat
    )
  );
  crowdBands.push({
    thetaStart: northStart + 0.12,
    thetaLen: northLen - 0.24,
    rows: [[67.2, 2.3], [71.2, 3.65], [75.8, 4.9]],
    weight: 0.65,
  });

  // === SPLIT CRESCENT ENCLOSURES (West, East, and grand South Crescent Main Stand) ===
  const enclosures = [
    { start: -2.06, len: 1.24, heightScale: 1.0, waves: 2 }, // West Margalla Stand
    { start: 0.82, len: 1.24, heightScale: 1.0, waves: 2 },  // East Valley Stand
    { start: 2.18, len: 1.92, heightScale: 1.16, waves: 3 }, // South Main Crescent Stand
  ];

  const ribGeo = tracker.trackGeo(new THREE.TorusGeometry(11.5, 0.42, 6, 16, Math.PI * 0.85));
  const ribMatrices: Array<{ x: number; y: number; z: number; ry: number }> = [];

  for (const enc of enclosures) {
    const g = new THREE.Group();
    const hS = enc.heightScale;

    // Lower deck
    g.add(
      new THREE.Mesh(
        tracker.trackGeo(
          createSectorStripGeometry(
            enc.start,
            enc.len,
            12,
            [[64.8, 1.4], [68.6, 4.2 * hS], [72.4, 7.0 * hS]],
            1.3,
            0.85,
            BOWL_AO.lowerTier,
            0.16
          )
        ),
        seatingMat
      )
    );
    // Mid concourse white marble band
    g.add(
      new THREE.Mesh(
        tracker.trackGeo(
          createSectorStripGeometry(
            enc.start,
            enc.len,
            12,
            [[72.4, 7.0 * hS], [74.4, 7.0 * hS], [74.4, 8.5 * hS]],
            1,
            1
          )
        ),
        marbleMat
      )
    );
    // Upper crescent deck
    g.add(
      new THREE.Mesh(
        tracker.trackGeo(
          createSectorStripGeometry(
            enc.start,
            enc.len,
            12,
            [[74.5, 8.55 * hS], [78.4, 11.7 * hS], [82.6, 15.0 * hS]],
            1.4,
            0.85,
            BOWL_AO.upperTier,
            0.16
          )
        ),
        seatingMat
      )
    );
    // Exterior white marble crescent backwall (strictly behind seating tiers)
    g.add(
      new THREE.Mesh(
        tracker.trackGeo(
          createSectorStripGeometry(
            enc.start,
            enc.len,
            12,
            [[84.0, 0], [84.0, 15.4 * hS], [82.8, 15.4 * hS]],
            1,
            1
          )
        ),
        marbleMat
      )
    );

    // Signature sculpted overlapping WAVE-SAIL tensile canopy!
    g.add(
      new THREE.Mesh(
        tracker.trackGeo(
          createScallopedCanopyGeometry(
            enc.start - 0.03,
            enc.len + 0.06,
            18,
            68.2,
            84.8,
            17.2 * hS,
            18.4 * hS,
            enc.waves,
            2.15,
            1.35
          )
        ),
        sailMat
      )
    );

    // Collect emerald-steel roof ribs into a single stadium-wide InstancedMesh after loop
    for (let rIdx = 0; rIdx <= enc.waves; rIdx++) {
      const a = enc.start + (rIdx / enc.waves) * enc.len;
      ribMatrices.push({
        x: Math.sin(a) * 76.5,
        y: 11.2 * hS,
        z: -Math.cos(a) * 76.5,
        ry: -a + Math.PI / 2,
      });
    }

    group.add(g);

    crowdBands.push({
      thetaStart: enc.start + 0.06,
      thetaLen: enc.len - 0.12,
      rows: [
        [67.2, 3.1 * hS],
        [70.8, 5.8 * hS],
        [76.8, 10.4 * hS],
        [80.8, 13.6 * hS],
      ],
    });
  }

  // Single InstancedMesh for all 10 sculpted emerald-steel roof ribs across 3 enclosures
  if (ribMatrices.length > 0) {
    const ribsInst = tracker.trackInst(
      new THREE.InstancedMesh(ribGeo, emeraldMetalMat, ribMatrices.length)
    );
    const ribDummy = new THREE.Object3D();
    for (let i = 0; i < ribMatrices.length; i++) {
      const rm = ribMatrices[i];
      ribDummy.position.set(rm.x, rm.y, rm.z);
      ribDummy.rotation.set(0, rm.ry, 0.25);
      ribDummy.scale.set(1, 1, 1);
      ribDummy.updateMatrix();
      ribsInst.setMatrixAt(i, ribDummy.matrix);
    }
    ribsInst.instanceMatrix.needsUpdate = true;
    ribsInst.computeBoundingBox();
    ribsInst.computeBoundingSphere();
    group.add(ribsInst);
  }

  // Emerald LED fascia ribbon sweeping along the South Main Crescent
  const ribbonMesh = new THREE.Mesh(
    tracker.trackGeo(
      createSectorStripGeometry(2.18, 1.92, 16, [[74.1, 7.0 * 1.16], [74.1, 8.45 * 1.16]], 1, 1)
    ),
    tracker.trackMat(new THREE.MeshBasicMaterial({ map: ribbonTex, side: THREE.BackSide }))
  );
  group.add(ribbonMesh);

  // === ICONIC LANDMARK: White Marble Islamic-Geometric Pavilion (bowler-end left flank) ===
  const pavGroup = new THREE.Group();
  pavGroup.position.set(-28.0, 0, -68.5);
  pavGroup.lookAt(0, 0, 0);

  const pavHall = new THREE.Mesh(tracker.trackGeo(new THREE.BoxGeometry(24, 12.2, 9.2)), marbleMat);
  pavHall.position.y = 6.1;
  const atrium = new THREE.Mesh(tracker.trackGeo(new THREE.BoxGeometry(20, 8.4, 0.65)), glassAtriumMat);
  atrium.position.set(0, 5.4, 4.6);

  // Three instanced sculptural pointed parabolic arch portals in emerald-trimmed marble
  const archGeo = tracker.trackGeo(new THREE.TorusGeometry(2.9, 0.42, 6, 16, Math.PI));
  const archesInst = tracker.trackInst(new THREE.InstancedMesh(archGeo, emeraldMetalMat, 3));
  const pavDummy = new THREE.Object3D();
  const archXs = [-6.4, 0, 6.4];
  for (let i = 0; i < archXs.length; i++) {
    pavDummy.position.set(archXs[i], 5.6, 4.82);
    pavDummy.rotation.set(0, 0, 0);
    pavDummy.scale.set(0.95, 1.65, 1);
    pavDummy.updateMatrix();
    archesInst.setMatrixAt(i, pavDummy.matrix);
  }
  archesInst.instanceMatrix.needsUpdate = true;
  archesInst.computeBoundingBox();
  archesInst.computeBoundingSphere();
  pavGroup.add(archesInst);

  // Curved marble dome roof + instanced twin corner slender finial minarets
  const crownRoof = new THREE.Mesh(
    tracker.trackGeo(new THREE.SphereGeometry(6.8, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.5)),
    marbleMat
  );
  crownRoof.position.set(0, 12.0, 0);
  crownRoof.scale.set(1.55, 0.62, 0.72);

  const finialGeo = tracker.trackGeo(new THREE.CylinderGeometry(0.32, 0.6, 16.5, 8));
  const tipGeo = tracker.trackGeo(new THREE.ConeGeometry(0.45, 2.2, 8));
  const finsInst = tracker.trackInst(new THREE.InstancedMesh(finialGeo, marbleMat, 2));
  const tipsInst = tracker.trackInst(new THREE.InstancedMesh(tipGeo, emeraldMetalMat, 2));
  const finXs = [-11.5, 11.5];
  for (let i = 0; i < finXs.length; i++) {
    pavDummy.position.set(finXs[i], 8.25, 3.6);
    pavDummy.rotation.set(0, 0, 0);
    pavDummy.scale.set(1, 1, 1);
    pavDummy.updateMatrix();
    finsInst.setMatrixAt(i, pavDummy.matrix);
    pavDummy.position.set(finXs[i], 17.5, 3.6);
    pavDummy.updateMatrix();
    tipsInst.setMatrixAt(i, pavDummy.matrix);
  }
  finsInst.instanceMatrix.needsUpdate = true;
  finsInst.computeBoundingBox();
  finsInst.computeBoundingSphere();
  tipsInst.instanceMatrix.needsUpdate = true;
  tipsInst.computeBoundingBox();
  tipsInst.computeBoundingSphere();
  pavGroup.add(finsInst, tipsInst, pavHall, atrium, crownRoof);
  group.add(pavGroup);

  // Contemporary Emerald Ridge Hospitality Suite Pod balancing the bowler-end right flank
  const rightPod = new THREE.Group();
  rightPod.position.set(28.0, 0, -68.5);
  rightPod.lookAt(0, 0, 0);
  const podBase = new THREE.Mesh(tracker.trackGeo(new THREE.BoxGeometry(20, 7.6, 7.5)), marbleMat);
  podBase.position.y = 3.8;
  const podGlass = new THREE.Mesh(tracker.trackGeo(new THREE.BoxGeometry(18.6, 4.6, 0.6)), glassAtriumMat);
  podGlass.position.set(0, 5.2, 3.8);
  const podWing = new THREE.Mesh(tracker.trackGeo(new THREE.BoxGeometry(23.5, 0.9, 10.5)), emeraldMetalMat);
  podWing.position.set(0, 8.0, 1.0);
  podWing.rotation.z = -0.06;
  rightPod.add(podBase, podGlass, podWing);
  group.add(rightPod);

  // Instanced GPU-animated crowd strictly on terrace & split crescent enclosures
  const crowd = createInstancedCrowdFromBands(
    crowdBands,
    ctx.crowdCount,
    ['#10B981', '#78FF06', '#E2E8F0', '#059669', '#FACC15', '#CBD5E1'],
    tracker,
    7272
  );
  group.add(crowd.mesh);

  // Multi-layered rolling Margalla Hills dusk backdrop (dominates open north horizon -Z!)
  group.add(
    createMountainArc(tracker, 146, '#183034', '#2F645B', 44, 40, Math.PI * 1.18, false, 808, 0)
  );
  group.add(
    createMountainArc(tracker, 118, '#14292A', '#1E463F', 24, 34, Math.PI * 1.32, false, 909, 0.14)
  );

  // Instanced Himalayan pine / cedar trees along foothills & outer concourse perimeter
  const pinePlacements: Array<{ x: number; z: number; scale: number; y?: number }> = [];
  for (let i = 0; i < 42; i++) {
    const a = -1.25 + (i / 41) * 2.5;
    const dist = 86 + ((i * 23) % 18);
    const sc = 0.8 + ((i * 13) % 9) * 0.07;
    pinePlacements.push({
      x: Math.sin(a) * dist,
      z: -Math.cos(a) * dist,
      scale: sc,
      y: dist > 96 ? 1.8 : 0,
    });
  }
  group.add(createPineTreesInstanced(tracker, pinePlacements));

  // Instanced lush foothill grass tufts framing the open north terrace & outer boundary verge
  group.add(
    createInstancedGrassTufts(
      tracker,
      [
        { thetaStart: -0.92, thetaLen: 1.84, rMin: 64.5, rMax: 72.5, yBase: 0.25, ySlope: 0.14, count: 440 },
        { thetaStart: 0, thetaLen: Math.PI * 2, rMin: 61.2, rMax: 63.3, yBase: 0, count: 380 },
      ],
      ['#225236', '#2C6341', '#1A422B', '#357249'],
      7299
    )
  );

  // Modern emerald-framed sightscreen
  if (ctx.includeSightscreen) {
    group.add(
      createSightscreenAssembly(tracker, ctx.maxAniso, '#06231C', '#10B981', false, sharedPbr.steel)
    );
  }

  // === 6 Tall Modern Hexagonal LED Floodlight Masts (PCB / Rawalpindi LED Upgrade Silhouette!) ===
  const floodGlowMat = tracker.trackMat(new THREE.MeshBasicMaterial({ color: ctx.floodlightColor }));
  floodGlowMaterials.push(floodGlowMat);
  const floodLedTex = tracker.trackTex(createFloodLedTexture(6, 4));
  const haloTex = tracker.trackTex(createHaloSpriteTexture('#D9F9EC'));
  const sharedMastAssets = createMastSharedAssets(
    tracker,
    floodGlowMat,
    haloTex,
    floodLedTex,
    ctx.floodHaloOpacity,
    '#94A3B8',
    '#0A241E',
    sharedPbr.concrete,
    sharedPbr.steel
  );
  const towerPositions: Array<[number, number]> = [
    [-58, -68],
    [58, -68],
    [-86, -4],
    [86, -4],
    [-64, 62],
    [64, 62],
  ];
  for (const [tx, tz] of towerPositions) {
    group.add(
      createFloodlightMast(
        tx,
        tz,
        39,
        'hex_modern',
        floodGlowMat,
        haloTex,
        floodLedTex,
        tracker,
        haloSprites,
        ctx.floodHaloOpacity,
        '#94A3B8',
        '#0A241E',
        0.96,
        beamMeshes,
        ctx.volumetricBeams ?? true,
        sharedMastAssets
      )
    );
  }

  const drawStats = countGroupDrawStats(group);

  return {
    stadiumId: 'islamabad',
    group,
    meta: {
      canopyColor: '#EAF4F0',
      midDeckColor: '#0A1E24',
      boardAccentA: '#78FF06',
      boardAccentB: '#10B981',
      floodlightColor: ctx.floodlightColor,
      floodHaloOpacity: ctx.floodHaloOpacity,
      towerCount: towerPositions.length,
      hasRingOfFire: false,
      architectureSummary:
        'Open-north crescent split bowl facing rolling Margalla Hills & pine foothills, overlapping wave-sail tensile canopies with emerald steel ribs, white marble Islamic-arch Pavilion, and 6 hexagonal LED masts.',
    },
    crowdUniforms: [crowd.uniforms],
    floodGlowMaterials,
    haloSprites,
    beamMeshes,
    stats: {
      meshCount: drawStats.meshCount,
      instancedMeshCount: drawStats.instancedMeshCount,
      crowdCount: crowd.count,
      textureCount: tracker.getTextureCount(),
      instanceCount: drawStats.instanceCount,
      materialCount: drawStats.materialCount,
      vertexCount: drawStats.vertexCount,
      estimatedInstanceMemBytes: drawStats.estimatedInstanceMemBytes,
    },
    dispose: () => tracker.disposeAll(),
  };
}
