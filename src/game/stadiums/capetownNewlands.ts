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
  createMountainArc,
  createOakTreesInstanced,
  createResourceTracker,
  BOWL_AO,
  createSectorStripGeometry,
  createSharedStadiumPbrMaps,
  createSightscreenAssembly,
  createVenueBoardTexture,
  type CrowdBand,
} from './components';
import {
  createGlassFacadePbrMaps,
  createSlateRoofPbrMaps,
  createTimberPbrSet,
  createTurfMicroPbrMaps,
} from '../graphicsQuality';
import type { BuiltStadiumArchitecture, StadiumBuildContext } from './types';

/**
 * Newlands Cricket Ground (Cape Town, South Africa) — "Table Mountain Oval"
 * Asymmetric open-backed natural amphitheatre specifically oriented to frame Table Mountain:
 * - NO tall bowl or canopy blocking the bowler-end horizon (-Z)!
 * - Low open lush **Grass Embankment ("The Berm")** curving along the bowler-end arc,
 *   crowded with spectators sitting directly on the grassy slope beneath **grand Oak trees**
 * - Modern multi-level **Oaks / President's Pavilion** (Cape glass, warm timber louvers,
 *   cantilevered slate eaves) framing the East flank (+X)
 * - Tiered **Railway & Wynberg Stands** with pitched terracotta/slate gable roofs framing
 *   the West flank (-X) and South striker end (+Z)
 * - Iconic sheer flat-topped **Table Mountain granite plateau** + jagged **Devil's Peak**
 *   + subtle "tablecloth" mist band rising right behind the oaks
 * - 4 classic warm twin-leg **lattice steel floodlight pylons** positioned to frame
 *   the mountain gap rather than bisect it
 */
export function buildCapetownNewlands(ctx: StadiumBuildContext): BuiltStadiumArchitecture {
  const tracker = createResourceTracker();
  const group = new THREE.Group();
  const haloSprites: THREE.Sprite[] = [];
  const beamMeshes: THREE.Mesh[] = [];
  const floodGlowMaterials: THREE.MeshBasicMaterial[] = [];

  const sharedPbr = createSharedStadiumPbrMaps(tracker, ctx.maxAniso);

  // Cape green & Protea gold boundary cushions
  group.add(
    createBoundaryPerimeter(tracker, ctx.ropeRadius, '#0F5132', '#F59E0B', 48, '#F8FAFC', true),
    createFieldDugoutsAndBroadcast(tracker, ctx.maxAniso, ctx.homeTeamHex, ctx.awayTeamHex, sharedPbr)
  );

  // Venue-specific textures
  const boardTex = tracker.trackTex(
    createVenueBoardTexture(
      ['NEWLANDS', 'CAPE TOWN', 'TABLE MTN', 'THE OAKS', 'PROTEAS', 'SUNSET OVAL'],
      '#1C3325',
      '#2B241E',
      '#F59E0B',
      '#10B981',
      '#FEF3C7',
      ctx.maxAniso
    )
  );
  const crowdTex = tracker.trackTex(
    createCrowdAtlasTexture(
      ctx.maxAniso,
      '#2F2A24',
      ['#F59E0B', '#15803D', '#E2E8F0', '#0284C7', '#DC2626', '#FDE68A', '#166534'],
      24,
      '#3F2D22',
      '#F59E0B',
      5512
    )
  );
  const oakGlassTex = tracker.trackTex(createGlassFacadeTexture(ctx.maxAniso, '#222832', '#F59E0B'));
  const turfPbr = createTurfMicroPbrMaps(Math.min(4, ctx.maxAniso), 12, 8);
  tracker.trackTex(turfPbr.normalMap);
  tracker.trackTex(turfPbr.roughnessMap);
  const slatePbr = createSlateRoofPbrMaps(Math.min(4, ctx.maxAniso), 4, 3);
  tracker.trackTex(slatePbr.normalMap);
  tracker.trackTex(slatePbr.roughnessMap);
  const timberSet = createTimberPbrSet(Math.min(4, ctx.maxAniso), '#784826', 3, 2);
  tracker.trackTex(timberSet.map);
  tracker.trackTex(timberSet.normalMap);
  tracker.trackTex(timberSet.roughnessMap);
  const glassPbr = createGlassFacadePbrMaps(Math.min(4, ctx.maxAniso), 8, 1);
  tracker.trackTex(glassPbr.normalMap);
  tracker.trackTex(glassPbr.roughnessMap);
  const ribbonTex = tracker.trackTex(
    createLedRibbonTexture('#F59E0B', '#10B981', 'NEWLANDS · CAPE TOWN', '#1C1612', 5)
  );

  // Shared materials
  const boardMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      map: boardTex,
      emissive: '#FFFFFF',
      emissiveMap: boardTex,
      emissiveIntensity: ctx.isNightLike ? 0.24 : 0.08,
      side: THREE.DoubleSide,
      roughness: 0.62,
    })
  );
  const seatingMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      map: crowdTex,
      side: THREE.DoubleSide,
      roughness: 0.92,
      envMapIntensity: 0.16,
      vertexColors: true,
    })
  );
  const bermGrassMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      color: '#346E30',
      side: THREE.DoubleSide,
      normalMap: turfPbr.normalMap,
      normalScale: new THREE.Vector2(0.48, 0.48),
      roughnessMap: turfPbr.roughnessMap,
      roughness: 1.0,
      metalness: 0,
      vertexColors: true,
    })
  );
  const plasterMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      color: '#EAE1D2',
      side: THREE.DoubleSide,
      normalMap: sharedPbr.concrete.normalMap,
      normalScale: new THREE.Vector2(0.26, 0.26),
      roughnessMap: sharedPbr.concrete.roughnessMap,
      roughness: 0.92,
      metalness: 0.02,
    })
  );
  const slateRoofMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      color: '#333C42',
      side: THREE.DoubleSide,
      normalMap: slatePbr.normalMap,
      normalScale: new THREE.Vector2(0.48, 0.48),
      roughnessMap: slatePbr.roughnessMap,
      roughness: 1.0,
      metalness: 0.14,
    })
  );
  const timberMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      map: timberSet.map,
      normalMap: timberSet.normalMap,
      normalScale: new THREE.Vector2(0.45, 0.45),
      roughnessMap: timberSet.roughnessMap,
      roughness: 1.0,
      metalness: 0.02,
      envMapIntensity: 0.36,
    })
  );
  const oakGlassMat = tracker.trackMat(
    new THREE.MeshPhysicalMaterial({
      map: oakGlassTex,
      normalMap: glassPbr.normalMap,
      normalScale: new THREE.Vector2(0.18, 0.18),
      roughnessMap: glassPbr.roughnessMap,
      roughness: 1.0,
      metalness: 0.16,
      clearcoat: 0.85,
      clearcoatRoughness: 0.08,
      ior: 1.52,
      reflectivity: 0.9,
      envMapIntensity: 0.94,
      emissive: '#B45309',
      emissiveIntensity: ctx.isNightLike ? 0.25 : 0.06,
    })
  );

  // Low continuous Cape perimeter boards
  group.add(
    new THREE.Mesh(
      tracker.trackGeo(
        createSectorStripGeometry(0, Math.PI * 2, 48, [[64.2, 0], [64.2, 1.24]], 4, 1)
      ),
      boardMat
    )
  );

  const crowdBands: CrowdBand[] = [];

  // === ICONIC OPEN GRASS EMBANKMENT ("The Berm") behind the bowler (-Z) ===
  // Keeps Table Mountain completely unobstructed!
  const bermStart = -0.82;
  const bermLen = 1.64;
  group.add(
    new THREE.Mesh(
      tracker.trackGeo(
        createSectorStripGeometry(
          bermStart,
          bermLen,
          16,
          [[64.6, 1.1], [69.0, 2.5], [74.5, 4.1], [80.5, 5.2], [87.0, 5.2], [90.0, 0]],
          1,
          1,
          BOWL_AO.berm,
          0.10
        )
      ),
      bermGrassMat
    )
  );
  crowdBands.push({
    thetaStart: bermStart + 0.08,
    thetaLen: bermLen - 0.16,
    rows: [[67.6, 2.1], [71.8, 3.3], [76.8, 4.5]],
    weight: 0.7,
  });

  // === WEST FLANK (-X): Historic-Modern Tiered Railway Stand with Pitched Slate Roof ===
  const westStart = -2.25;
  const westLen = 1.38;
  group.add(
    new THREE.Mesh(
      tracker.trackGeo(
        createSectorStripGeometry(
          westStart,
          westLen,
          12,
          [[64.8, 1.25], [68.4, 3.9], [72.0, 6.6], [75.2, 8.9]],
          1.4,
          0.9,
          BOWL_AO.lowerTier,
          0.16
        )
      ),
      seatingMat
    ),
    new THREE.Mesh(
      tracker.trackGeo(
        createSectorStripGeometry(westStart, westLen, 12, [[75.0, 8.8], [75.0, 10.1]], 1, 1)
      ),
      timberMat
    ),
    new THREE.Mesh(
      tracker.trackGeo(
        createSectorStripGeometry(
          westStart,
          westLen,
          12,
          [[75.6, 10.15], [79.0, 12.8], [82.6, 15.6]],
          1.4,
          0.8,
          BOWL_AO.upperTier,
          0.16
        )
      ),
      seatingMat
    ),
    new THREE.Mesh(
      tracker.trackGeo(
        createSectorStripGeometry(
          westStart,
          westLen,
          12,
          [[83.6, 0], [83.6, 16.0], [82.6, 16.0]],
          1,
          1
        )
      ),
      plasterMat
    ),
    // Classic steep pitched slate roof overhang
    new THREE.Mesh(
      tracker.trackGeo(
        createSectorStripGeometry(
          westStart - 0.03,
          westLen + 0.06,
          12,
          [[70.2, 16.4], [76.5, 19.6], [84.4, 16.4]],
          1,
          1
        )
      ),
      slateRoofMat
    )
  );
  crowdBands.push({
    thetaStart: westStart + 0.06,
    thetaLen: westLen - 0.12,
    rows: [[67.0, 2.8], [70.8, 5.6], [77.6, 11.7], [81.2, 14.5]],
  });

  // === SOUTH END (+Z): Wynberg / North-South Stand wrapping behind striker ===
  const southStart = 2.18;
  const southLen = 1.76;
  group.add(
    new THREE.Mesh(
      tracker.trackGeo(
        createSectorStripGeometry(
          southStart,
          southLen,
          14,
          [[64.8, 1.25], [68.8, 4.1], [72.6, 7.0], [76.2, 9.6]],
          1.8,
          0.9,
          BOWL_AO.lowerTier,
          0.16
        )
      ),
      seatingMat
    ),
    new THREE.Mesh(
      tracker.trackGeo(
        createSectorStripGeometry(southStart, southLen, 14, [[76.0, 9.5], [76.0, 10.9]], 1, 1)
      ),
      plasterMat
    ),
    new THREE.Mesh(
      tracker.trackGeo(
        createSectorStripGeometry(
          southStart,
          southLen,
          14,
          [[76.8, 10.95], [80.6, 13.8], [84.2, 16.4]],
          1.8,
          0.8,
          BOWL_AO.upperTier,
          0.16
        )
      ),
      seatingMat
    ),
    new THREE.Mesh(
      tracker.trackGeo(
        createSectorStripGeometry(
          southStart,
          southLen,
          14,
          [[85.2, 0], [85.2, 16.6], [84.2, 16.6]],
          1,
          1
        )
      ),
      plasterMat
    ),
    new THREE.Mesh(
      tracker.trackGeo(
        createSectorStripGeometry(
          southStart - 0.02,
          southLen + 0.04,
          14,
          [[72.4, 17.6], [79.0, 19.2], [85.8, 17.2]],
          1,
          1
        )
      ),
      slateRoofMat
    )
  );
  // Warm amber fascia ribbon along the Wynberg Stand
  const southRibbon = new THREE.Mesh(
    tracker.trackGeo(
      createSectorStripGeometry(southStart, southLen, 14, [[75.8, 9.5], [75.8, 10.85]], 1, 1)
    ),
    tracker.trackMat(new THREE.MeshBasicMaterial({ map: ribbonTex, side: THREE.BackSide }))
  );
  group.add(southRibbon);
  crowdBands.push({
    thetaStart: southStart + 0.06,
    thetaLen: southLen - 0.12,
    rows: [[67.2, 3.0], [71.4, 6.0], [78.8, 12.4], [82.6, 15.2]],
  });

  // === EAST FLANK (+X): Oaks Pavilion / President's Pavilion (Cape glass & timber modernism) ===
  const eastStart = 0.88;
  const eastLen = 1.18;
  group.add(
    new THREE.Mesh(
      tracker.trackGeo(
        createSectorStripGeometry(
          eastStart,
          eastLen,
          10,
          [[64.8, 1.25], [68.0, 3.5], [71.4, 5.8]],
          1.2,
          0.75,
          BOWL_AO.openTier,
          0.14
        )
      ),
      seatingMat
    )
  );
  crowdBands.push({
    thetaStart: eastStart + 0.06,
    thetaLen: eastLen - 0.12,
    rows: [[67.0, 2.8], [70.2, 4.9]],
    weight: 0.8,
  });

  const oaksPav = new THREE.Group();
  oaksPav.position.set(78.2, 0, -4.0);
  oaksPav.lookAt(0, 0, 0);

  const pavMain = new THREE.Mesh(tracker.trackGeo(new THREE.BoxGeometry(46, 19.5, 11.5)), plasterMat);
  pavMain.position.y = 9.75;
  const pavGlassA = new THREE.Mesh(tracker.trackGeo(new THREE.BoxGeometry(44.2, 4.4, 0.6)), oakGlassMat);
  pavGlassA.position.set(0, 8.6, 5.75);
  const pavGlassB = new THREE.Mesh(tracker.trackGeo(new THREE.BoxGeometry(44.2, 4.4, 0.6)), oakGlassMat);
  pavGlassB.position.set(0, 14.8, 5.75);

  // Cantilevered warm timber louver balconies & overhanging flat slate eave
  for (const by of [6.0, 11.8, 17.5]) {
    const bal = new THREE.Mesh(tracker.trackGeo(new THREE.BoxGeometry(47.2, 0.85, 13.4)), timberMat);
    bal.position.y = by;
    oaksPav.add(bal);
  }
  const eave = new THREE.Mesh(tracker.trackGeo(new THREE.BoxGeometry(49.0, 1.1, 16.5)), slateRoofMat);
  eave.position.set(0, 20.1, 1.4);
  eave.rotation.x = 0.08;
  oaksPav.add(pavMain, pavGlassA, pavGlassB, eave);
  group.add(oaksPav);

  // Instanced GPU-animated crowd strictly on the grassy berm and actual seating tiers
  const crowd = createInstancedCrowdFromBands(
    crowdBands,
    ctx.crowdCount,
    ['#F59E0B', '#15803D', '#E2E8F0', '#0284C7', '#DC2626', '#FDE68A', '#166534'],
    tracker,
    6161
  );
  group.add(crowd.mesh);

  // Grand Mature Newlands Oak Trees ("under the oaks") ringing the grass bank!
  const oakPlacements: Array<{ x: number; z: number; scale: number }> = [];
  for (let i = 0; i < 24; i++) {
    const a = -0.92 + (i / 23) * 1.84; // densely frame the grass berm & flanking gaps
    const dist = 84 + ((i * 19) % 10);
    const sc = 0.92 + ((i * 13) % 8) * 0.065;
    oakPlacements.push({ x: Math.sin(a) * dist, z: -Math.cos(a) * dist, scale: sc });
  }
  oakPlacements.push(
    { x: -58, z: -68, scale: 1.25 },
    { x: 58, z: -66, scale: 1.22 },
    { x: -66, z: -56, scale: 1.18 },
    { x: 66, z: -54, scale: 1.15 }
  );
  group.add(
    createOakTreesInstanced(tracker, oakPlacements, ['#335E28', '#3F6E2E', '#2A5021', '#4E7C36'])
  );

  // === ICONIC BACKDROP: Table Mountain Sheer Flat-Topped Plateau + Devil's Peak ===
  group.add(
    createMountainArc(tracker, 146, '#53414A', '#D07D52', 52, 42, Math.PI * 0.88, true, 505, 0)
  );
  // Jagged rocky crag shoulder (Devil's Peak on the left/west side)
  group.add(
    createMountainArc(tracker, 134, '#43383F', '#B66F4D', 42, 26, Math.PI * 0.42, false, 717, -0.78)
  );
  // Subtle lower foothill scrub ridge
  group.add(
    createMountainArc(tracker, 118, '#3B4232', '#6B5740', 18, 30, Math.PI * 1.05, false, 606, 0.1)
  );
  // Soft translucent "tablecloth" mist band draped along the flat summit
  const mistMat = tracker.trackMat(
    new THREE.MeshBasicMaterial({
      color: '#FFE9D2',
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
    })
  );
  const mistCloud = new THREE.Mesh(
    tracker.trackGeo(new THREE.BoxGeometry(108, 6.2, 8.0)),
    mistMat
  );
  mistCloud.position.set(0, 50.5, -150);
  group.add(mistCloud);

  // Instanced grass tufts across Newlands' iconic grassy berm & outer boundary apron
  group.add(
    createInstancedGrassTufts(
      tracker,
      [
        { thetaStart: -0.95, thetaLen: 1.9, rMin: 64.5, rMax: 78.5, yBase: 0.45, ySlope: 0.24, count: 680 },
        { thetaStart: 0, thetaLen: Math.PI * 2, rMin: 61.2, rMax: 63.3, yBase: 0, count: 400 },
      ],
      ['#306127', '#3E732F', '#285220', '#4D8236', '#37682A'],
      6199
    )
  );

  // Classic Cape sightscreen
  if (ctx.includeSightscreen) {
    group.add(
      createSightscreenAssembly(tracker, ctx.maxAniso, '#28382B', '#F5EFE2', true, sharedPbr.steel)
    );
  }

  // 4 Warm Classic Twin-Leg Steel Lattice Pylons framing (NOT bisecting) Table Mountain!
  const floodGlowMat = tracker.trackMat(new THREE.MeshBasicMaterial({ color: ctx.floodlightColor }));
  floodGlowMaterials.push(floodGlowMat);
  const floodLedTex = tracker.trackTex(createFloodLedTexture(6, 3));
  const haloTex = tracker.trackTex(createHaloSpriteTexture('#FFE3B5'));
  const sharedMastAssets = createMastSharedAssets(
    tracker,
    floodGlowMat,
    haloTex,
    floodLedTex,
    ctx.floodHaloOpacity,
    '#6E7275',
    '#2B3034',
    sharedPbr.concrete,
    sharedPbr.steel
  );
  const towerPositions: Array<[number, number]> = [
    [-68, -60], // wide left so central Table Mountain plateau stays clear!
    [68, -60],  // wide right framing Oaks Pavilion edge
    [-74, 52],
    [74, 52],
  ];
  for (const [tx, tz] of towerPositions) {
    group.add(
      createFloodlightMast(
        tx,
        tz,
        36,
        'lattice_classic',
        floodGlowMat,
        haloTex,
        floodLedTex,
        tracker,
        haloSprites,
        ctx.floodHaloOpacity,
        '#6E7275',
        '#2B3034',
        1.0,
        beamMeshes,
        ctx.volumetricBeams ?? true,
        sharedMastAssets
      )
    );
  }

  const drawStats = countGroupDrawStats(group);

  return {
    stadiumId: 'capetown',
    group,
    meta: {
      canopyColor: '#333C42',
      midDeckColor: '#3F2D22',
      boardAccentA: '#F59E0B',
      boardAccentB: '#10B981',
      floodlightColor: ctx.floodlightColor,
      floodHaloOpacity: ctx.floodHaloOpacity,
      towerCount: towerPositions.length,
      hasRingOfFire: false,
      architectureSummary:
        'Open-backed amphitheatre with bowler-end grass berm & grand oak trees framing sheer flat-top Table Mountain & Devil’s Peak, glass-and-timber Oaks Pavilion, pitched slate Railway/Wynberg stands, and 4 classic lattice masts.',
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
