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
  createInstancedArcColumns,
  createInstancedArcRailings,
  createInstancedCrowdFromBands,
  createInstancedGrassTufts,
  createLayeredMistArc,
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
    createLedRibbonTexture('#F59E0B', '#10B981', 'NEWLANDS · CAPE TOWN', '#1C1612', 5, ctx.maxAniso)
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
    tracker.trackMat(
      new THREE.MeshStandardMaterial({
        map: ribbonTex,
        emissive: '#FFFFFF',
        emissiveMap: ribbonTex,
        emissiveIntensity: ctx.isNightLike ? 0.38 : 0.15,
        roughness: 0.36,
        metalness: 0.08,
        envMapIntensity: 0.5,
        side: THREE.BackSide,
      })
    )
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

  // Cantilevered warm timber louver balconies, safety rails, columns, vertical mullions & slate eave trim
  const oaksDummy = new THREE.Object3D();
  const balRailGeo = tracker.trackGeo(new THREE.BoxGeometry(46.8, 0.10, 0.10));
  const balRailsInst = tracker.trackInst(new THREE.InstancedMesh(balRailGeo, timberMat, 3));
  const balYs = [6.0, 11.8, 17.5];
  for (let i = 0; i < balYs.length; i++) {
    const by = balYs[i];
    const bal = new THREE.Mesh(tracker.trackGeo(new THREE.BoxGeometry(47.2, 0.85, 13.4)), timberMat);
    bal.position.y = by;
    oaksPav.add(bal);
    oaksDummy.position.set(0, by + 1.24, 6.52);
    oaksDummy.rotation.set(0, 0, 0);
    oaksDummy.scale.set(1, 1, 1);
    oaksDummy.updateMatrix();
    balRailsInst.setMatrixAt(i, oaksDummy.matrix);
  }
  balRailsInst.instanceMatrix.needsUpdate = true;
  balRailsInst.computeBoundingBox();
  balRailsInst.computeBoundingSphere();

  const oakColXs = [-22, -13.2, -4.4, 4.4, 13.2, 22];
  const oakColGeo = tracker.trackGeo(new THREE.BoxGeometry(0.44, 19.8, 0.44));
  const oakColsInst = tracker.trackInst(new THREE.InstancedMesh(oakColGeo, timberMat, oakColXs.length));
  for (let i = 0; i < oakColXs.length; i++) {
    oaksDummy.position.set(oakColXs[i], 9.9, 6.38);
    oaksDummy.updateMatrix();
    oakColsInst.setMatrixAt(i, oaksDummy.matrix);
  }
  oakColsInst.instanceMatrix.needsUpdate = true;
  oakColsInst.computeBoundingBox();
  oakColsInst.computeBoundingSphere();

  const louverXs = [-20, -15, -10, -5, 0, 5, 10, 15, 20];
  const louverGeo = tracker.trackGeo(new THREE.BoxGeometry(0.24, 4.45, 0.28));
  const louversInst = tracker.trackInst(new THREE.InstancedMesh(louverGeo, timberMat, louverXs.length * 2));
  let lvIdx = 0;
  for (const lx of louverXs) {
    oaksDummy.position.set(lx, 8.6, 6.08);
    oaksDummy.updateMatrix();
    louversInst.setMatrixAt(lvIdx++, oaksDummy.matrix);
    oaksDummy.position.set(lx, 14.8, 6.08);
    oaksDummy.updateMatrix();
    louversInst.setMatrixAt(lvIdx++, oaksDummy.matrix);
  }
  louversInst.instanceMatrix.needsUpdate = true;
  louversInst.computeBoundingBox();
  louversInst.computeBoundingSphere();

  const eave = new THREE.Mesh(tracker.trackGeo(new THREE.BoxGeometry(49.0, 1.1, 16.5)), slateRoofMat);
  eave.position.set(0, 20.1, 1.4);
  eave.rotation.x = 0.08;
  const eaveTrim = new THREE.Mesh(tracker.trackGeo(new THREE.BoxGeometry(49.2, 0.36, 0.42)), timberMat);
  eaveTrim.position.set(0, 19.35, 9.45);
  oaksPav.add(
    pavMain,
    pavGlassA,
    pavGlassB,
    balRailsInst,
    oakColsInst,
    louversInst,
    eave,
    eaveTrim
  );
  group.add(oaksPav);

  // Stand & berm timber safety railings + pitched roof structural columns & eave purlin trims
  group.add(
    createInstancedArcRailings(tracker, timberMat, [
      { thetaStart: bermStart + 0.02, thetaLen: bermLen - 0.04, radius: 64.65, y: 1.12, height: 0.68, postSpacingRad: 0.18 },
      { thetaStart: westStart + 0.02, thetaLen: westLen - 0.04, radius: 64.85, y: 1.25, height: 0.72, postSpacingRad: 0.16 },
      { thetaStart: westStart + 0.02, thetaLen: westLen - 0.04, radius: 75.55, y: 10.15, height: 0.80, postSpacingRad: 0.16 },
      { thetaStart: southStart + 0.02, thetaLen: southLen - 0.04, radius: 64.85, y: 1.25, height: 0.72, postSpacingRad: 0.16 },
      { thetaStart: southStart + 0.02, thetaLen: southLen - 0.04, radius: 76.75, y: 10.95, height: 0.80, postSpacingRad: 0.16 },
      { thetaStart: eastStart + 0.02, thetaLen: eastLen - 0.04, radius: 64.85, y: 1.25, height: 0.72, postSpacingRad: 0.16 },
    ]),
    createInstancedArcColumns(tracker, timberMat, [
      { thetaStart: westStart + 0.05, thetaLen: westLen - 0.10, radius: 83.7, yBottom: 0, yTop: 16.5, count: 6, colRadius: 0.34 },
      { thetaStart: westStart + 0.06, thetaLen: westLen - 0.12, radius: 82.4, yBottom: 15.2, yTop: 16.8, count: 6, colRadius: 0.20 },
      { thetaStart: southStart + 0.05, thetaLen: southLen - 0.10, radius: 85.3, yBottom: 0, yTop: 17.3, count: 7, colRadius: 0.34 },
      { thetaStart: southStart + 0.06, thetaLen: southLen - 0.12, radius: 84.0, yBottom: 16.0, yTop: 17.5, count: 7, colRadius: 0.20 },
    ]),
    new THREE.Mesh(
      tracker.trackGeo(
        createSectorStripGeometry(westStart - 0.03, westLen + 0.06, 12, [[70.2, 16.1], [70.2, 16.55]], 1, 1)
      ),
      timberMat
    ),
    new THREE.Mesh(
      tracker.trackGeo(
        createSectorStripGeometry(southStart - 0.02, southLen + 0.04, 14, [[72.4, 17.3], [72.4, 17.75]], 1, 1)
      ),
      timberMat
    )
  );

  // Instanced GPU-animated crowd strictly on the grassy berm and actual seating tiers
  const crowd = createInstancedCrowdFromBands(
    crowdBands,
    ctx.crowdCount,
    ['#F59E0B', '#15803D', '#E2E8F0', '#0284C7', '#DC2626', '#FDE68A', '#166534'],
    tracker,
    6161,
    undefined,
    ctx.homeTeamHex,
    ctx.awayTeamHex
  );
  group.add(crowd.mesh);

  // Grand Mature Newlands Oak Trees ("under the oaks") ringing the grass bank!
  const oakPlacements: Array<{ x: number; z: number; scale: number }> = [];
  for (let i = 0; i < 30; i++) {
    const a = -1.04 + (i / 29) * 2.08; // densely frame the grass berm & flanking park gaps
    const dist = 84 + ((i * 19) % 13);
    const sc = 0.88 + ((i * 13) % 9) * 0.062;
    oakPlacements.push({ x: Math.sin(a) * dist, z: -Math.cos(a) * dist, scale: sc });
  }
  oakPlacements.push(
    { x: -58, z: -68, scale: 1.26 },
    { x: 58, z: -66, scale: 1.24 },
    { x: -66, z: -56, scale: 1.18 },
    { x: 66, z: -54, scale: 1.16 },
    { x: -46, z: -84, scale: 1.14 },
    { x: 48, z: -82, scale: 1.12 }
  );
  group.add(
    createOakTreesInstanced(tracker, oakPlacements, ['#335E28', '#3F6E2E', '#2A5021', '#4E7C36', '#37662A'])
  );

  // === ICONIC 4-LAYER BACKDROP: Twelve Apostles + Table Mountain Plateau + Devil's Peak + Kirstenbosch Foothills ===
  group.add(
    createMountainArc(tracker, 165, '#5E505C', '#9B7872', 55, 44, Math.PI * 1.06, false, 404, -0.08)
  );
  group.add(
    createMountainArc(tracker, 148, '#53414A', '#D07D52', 51, 46, Math.PI * 0.84, true, 505, 0)
  );
  // Jagged rocky crag shoulder (Devil's Peak on the left/west flank)
  group.add(
    createMountainArc(tracker, 135, '#43383F', '#B66F4D', 43, 28, Math.PI * 0.42, false, 717, -0.78)
  );
  // Eastern sandstone flank spur
  group.add(
    createMountainArc(tracker, 131, '#484142', '#A87654', 29, 24, Math.PI * 0.34, false, 818, 0.82)
  );
  // Lush Kirstenbosch forested foothill skirt
  group.add(
    createMountainArc(tracker, 116, '#384431', '#645940', 18, 32, Math.PI * 1.08, false, 606, 0.06)
  );
  // Feathered drifting "tablecloth" summit mist + lower Kloof valley separation haze
  group.add(
    createLayeredMistArc(tracker, 144, 47.2, 10.5, Math.PI * 0.72, '#FFE9D2', 0.28, 0, 0.011)
  );
  group.add(
    createLayeredMistArc(tracker, 125, 14.5, 9.0, Math.PI * 0.96, '#E8D4C5', 0.16, 0.04, -0.007)
  );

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
