import * as THREE from 'three';
import {
  countGroupDrawStats,
  createBoundaryPerimeter,
  createCrowdAtlasTexture,
  createFieldDugoutsAndBroadcast,
  createFloodLedTexture,
  createGlassFacadeTexture,
  createHaloSpriteTexture,
  createInstancedArcRailings,
  createInstancedCrowdFromBands,
  createInstancedGrassTufts,
  createLayeredMistArc,
  createLedRibbonTexture,
  createResourceTracker,
  BOWL_AO,
  createSectorStripGeometry,
  createSharedStadiumPbrMaps,
  createSightscreenAssembly,
  createSkylineInstanced,
  createVenueBoardTexture,
  createVolumetricBeamMaterial,
  type CrowdBand,
} from './components';
import { createGlassFacadePbrMaps, createMembranePbrMaps } from '../graphicsQuality';
import type { BuiltStadiumArchitecture, StadiumBuildContext } from './types';

/**
 * Dubai International Cricket Stadium — "Ring of Fire" Night Arena
 * Ultra-modern symmetrical 360° circular open-air bowl (zero corner floodlight towers!):
 * - Continuous smooth 2-tier seating bowl interrupted by a signature panoramic
 *   glass VVIP / corporate hospitality skybox terrace ring
 * - Sweeping continuous circular silver-white acoustic roof canopy
 * - Iconic 360° "Ring of Fire" perimeter lighting halo composed of 72 discrete
 *   instanced roof-rim LED floodlight pods + additive cyan-white atmospheric ring glow
 * - Vertical swept architectural exterior concrete fins (32 instanced ribs)
 * - Dual neon cyan/electric-lime LED fascia ribbons
 * - Distant Dubai Sports City glass skyscraper skyline (including tapered landmark spire)
 */
export function buildDubaiRingArena(ctx: StadiumBuildContext): BuiltStadiumArchitecture {
  const tracker = createResourceTracker();
  const group = new THREE.Group();
  const haloSprites: THREE.Sprite[] = [];
  const beamMeshes: THREE.Mesh[] = [];
  const floodGlowMaterials: THREE.MeshBasicMaterial[] = [];

  const sharedPbr = createSharedStadiumPbrMaps(tracker, ctx.maxAniso);

  // Sleek dark-navy & cyan-lime boundary cushions
  group.add(
    createBoundaryPerimeter(tracker, ctx.ropeRadius, '#38BDF8', '#78FF06', 56, '#E2E8F0', true),
    createFieldDugoutsAndBroadcast(tracker, ctx.maxAniso, ctx.homeTeamHex, ctx.awayTeamHex, sharedPbr)
  );

  // Venue-specific textures
  const boardTex = tracker.trackTex(
    createVenueBoardTexture(
      ['DUBAI STADIUM', 'RING OF FIRE', 'SPORTS CITY', 'NIGHT SERIES', 'APEX ARENA', 'UAE T20'],
      '#061121',
      '#0B1D36',
      '#38BDF8',
      '#78FF06',
      '#F8FAFC',
      ctx.maxAniso
    )
  );
  const crowdTex = tracker.trackTex(
    createCrowdAtlasTexture(
      ctx.maxAniso,
      '#0E1E36',
      ['#38BDF8', '#78FF06', '#E2E8F0', '#2563EB', '#FACC15', '#CBD5E1', '#14B8A6', '#F43F5E'],
      28,
      '#091529',
      '#38BDF8',
      7707
    )
  );
  const skyboxGlassTex = tracker.trackTex(
    createGlassFacadeTexture(ctx.maxAniso, '#0A192F', '#38BDF8')
  );
  const glassPbr = createGlassFacadePbrMaps(Math.min(4, ctx.maxAniso), 8, 1);
  tracker.trackTex(glassPbr.normalMap);
  tracker.trackTex(glassPbr.roughnessMap);
  const roofPanelPbr = createMembranePbrMaps(Math.min(4, ctx.maxAniso), 2, 1);
  tracker.trackTex(roofPanelPbr.normalMap);
  tracker.trackTex(roofPanelPbr.roughnessMap);
  const ribbonTex = tracker.trackTex(
    createLedRibbonTexture('#38BDF8', '#78FF06', 'RING OF FIRE · DUBAI', '#050C18', 8, ctx.maxAniso)
  );

  // Shared materials
  const boardMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      map: boardTex,
      emissive: '#FFFFFF',
      emissiveMap: boardTex,
      emissiveIntensity: ctx.isNightLike ? 0.42 : 0.16,
      side: THREE.DoubleSide,
      roughness: 0.4,
    })
  );
  const seatingMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      map: crowdTex,
      side: THREE.DoubleSide,
      roughness: 0.88,
      envMapIntensity: 0.25,
      vertexColors: true,
    })
  );
  const shellMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      color: '#111E33',
      side: THREE.DoubleSide,
      normalMap: sharedPbr.concrete.normalMap,
      normalScale: new THREE.Vector2(0.36, 0.36),
      roughnessMap: sharedPbr.concrete.roughnessMap,
      roughness: 0.88,
      metalness: 0.14,
      vertexColors: true,
    })
  );
  const skyboxMat = tracker.trackMat(
    new THREE.MeshPhysicalMaterial({
      map: skyboxGlassTex,
      side: THREE.DoubleSide,
      normalMap: glassPbr.normalMap,
      normalScale: new THREE.Vector2(0.18, 0.18),
      roughnessMap: glassPbr.roughnessMap,
      roughness: 1.0,
      metalness: 0.2,
      clearcoat: 0.88,
      clearcoatRoughness: 0.07,
      ior: 1.52,
      reflectivity: 0.92,
      envMapIntensity: 0.98,
      emissive: '#1E3A5F',
      emissiveIntensity: ctx.isNightLike ? 0.35 : 0.08,
      vertexColors: true,
    })
  );
  const roofSilverMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      color: '#D5E0EC',
      side: THREE.DoubleSide,
      normalMap: roofPanelPbr.normalMap,
      normalScale: new THREE.Vector2(0.28, 0.28),
      roughnessMap: roofPanelPbr.roughnessMap,
      roughness: 0.92,
      metalness: 0.44,
      envMapIntensity: 0.74,
      vertexColors: true,
    })
  );
  const finMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      color: '#94A3B8',
      normalMap: sharedPbr.concrete.normalMap,
      normalScale: new THREE.Vector2(0.32, 0.32),
      roughnessMap: sharedPbr.concrete.roughnessMap,
      roughness: 0.86,
      metalness: 0.32,
      envMapIntensity: 0.62,
    })
  );

  // Continuous symmetrical 360° bowl built in 8 frustum-culled sectors
  const sectorCount = 8;
  const sectorTheta = (Math.PI * 2) / sectorCount;

  const boardProfile: Array<[number, number]> = [[64.3, 0], [64.3, 1.5]];
  const lowerTierProfile: Array<[number, number]> = [
    [64.8, 1.55], [68.0, 3.6], [71.2, 5.8], [74.4, 8.0],
  ];
  const skyboxProfile: Array<[number, number]> = [
    [76.0, 8.1], [76.0, 11.4],
  ];
  const upperTierProfile: Array<[number, number]> = [
    [76.8, 11.6], [80.6, 14.4], [84.4, 17.2], [88.0, 19.8],
  ];
  const outerShellProfile: Array<[number, number]> = [
    [65.2, 0], [76.5, 8.0], [77.2, 11.4], [89.2, 19.9], [90.6, 19.9], [90.6, 0],
  ];
  const roofProfile: Array<[number, number]> = [
    [72.2, 21.8], [80.5, 22.8], [90.8, 22.2], [91.4, 19.8],
  ];

  for (let s = 0; s < sectorCount; s++) {
    const t0 = s * sectorTheta;
    const sector = new THREE.Group();
    sector.add(
      new THREE.Mesh(tracker.trackGeo(createSectorStripGeometry(t0, sectorTheta, 10, boardProfile, 1, 1)), boardMat),
      new THREE.Mesh(tracker.trackGeo(createSectorStripGeometry(t0, sectorTheta, 10, lowerTierProfile, 1.3, 0.9, BOWL_AO.lowerTier)), seatingMat),
      new THREE.Mesh(tracker.trackGeo(createSectorStripGeometry(t0, sectorTheta, 10, skyboxProfile, 1.5, 1, BOWL_AO.skybox)), skyboxMat),
      new THREE.Mesh(tracker.trackGeo(createSectorStripGeometry(t0, sectorTheta, 10, upperTierProfile, 1.5, 0.85, BOWL_AO.upperTier)), seatingMat),
      new THREE.Mesh(tracker.trackGeo(createSectorStripGeometry(t0, sectorTheta, 10, outerShellProfile, 1, 1, BOWL_AO.shell)), shellMat),
      new THREE.Mesh(tracker.trackGeo(createSectorStripGeometry(t0, sectorTheta, 12, roofProfile, 1, 1, BOWL_AO.roof)), roofSilverMat)
    );
    group.add(sector);
  }

  // Dual glowing LED fascias separating lower bowl / skybox / upper bowl
  const ribbonMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      map: ribbonTex,
      emissive: '#FFFFFF',
      emissiveMap: ribbonTex,
      emissiveIntensity: ctx.isNightLike ? 0.46 : 0.18,
      roughness: 0.32,
      metalness: 0.1,
      envMapIntensity: 0.62,
      side: THREE.BackSide,
    })
  );
  const lowerRibbon = new THREE.Mesh(
    tracker.trackGeo(new THREE.CylinderGeometry(75.3, 75.3, 1.15, 72, 1, true)),
    ribbonMat
  );
  lowerRibbon.position.y = 8.2;
  const upperRibbon = new THREE.Mesh(
    tracker.trackGeo(new THREE.CylinderGeometry(76.3, 76.3, 1.05, 72, 1, true)),
    ribbonMat
  );
  upperRibbon.position.y = 11.45;
  group.add(lowerRibbon, upperRibbon);

  // Skybox horizontal panoramic transom bar + 360-degree safety railings on bowl tiers
  const skyboxTransom = new THREE.Mesh(
    tracker.trackGeo(new THREE.TorusGeometry(75.88, 0.12, 6, 72)),
    finMat
  );
  skyboxTransom.rotation.x = Math.PI / 2;
  skyboxTransom.position.y = 9.75;
  group.add(
    skyboxTransom,
    createInstancedArcRailings(tracker, finMat, [
      { thetaStart: 0, thetaLen: Math.PI * 2, radius: 64.82, y: 1.55, height: 0.72, postSpacingRad: 0.18 },
      { thetaStart: 0, thetaLen: Math.PI * 2, radius: 75.72, y: 8.25, height: 0.85, postSpacingRad: 0.18 },
      { thetaStart: 0, thetaLen: Math.PI * 2, radius: 76.82, y: 11.65, height: 0.80, postSpacingRad: 0.18 },
    ])
  );

  // === SIGNATURE "RING OF FIRE" 360° ROOF LIGHTING SYSTEM (NO CORNER PYLONS!) ===
  const ringGlowMat = tracker.trackMat(new THREE.MeshBasicMaterial({ color: ctx.floodlightColor }));
  floodGlowMaterials.push(ringGlowMat);
  const podLedTex = tracker.trackTex(createFloodLedTexture(4, 2));
  const podLum = Math.min(1.0, 0.42 + ctx.floodHaloOpacity * 0.86);
  const podLumMat = tracker.trackMat(
    new THREE.MeshBasicMaterial({
      map: podLedTex,
      color: new THREE.Color(ctx.floodlightColor).multiplyScalar(podLum),
    })
  );
  floodGlowMaterials.push(podLumMat);
  const darkLuminaireMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      color: '#0F172A',
      normalMap: sharedPbr.steel.normalMap,
      normalScale: new THREE.Vector2(0.24, 0.24),
      roughnessMap: sharedPbr.steel.roughnessMap,
      roughness: 0.9,
      metalness: 0.62,
      envMapIntensity: 0.78,
    })
  );

  // Continuous inner glowing torus ring + structural catwalk & outer roof perimeter ring beam
  const ledRingCore = new THREE.Mesh(
    tracker.trackGeo(new THREE.TorusGeometry(72.0, 0.72, 10, 96)),
    ringGlowMat
  );
  ledRingCore.rotation.x = Math.PI / 2;
  ledRingCore.position.y = 21.65;
  const ringCatwalk = new THREE.Mesh(
    tracker.trackGeo(new THREE.TorusGeometry(73.1, 0.28, 6, 96)),
    finMat
  );
  ringCatwalk.rotation.x = Math.PI / 2;
  ringCatwalk.position.y = 21.35;
  const outerRoofBeam = new THREE.Mesh(
    tracker.trackGeo(new THREE.TorusGeometry(90.6, 0.48, 8, 72)),
    finMat
  );
  outerRoofBeam.rotation.x = Math.PI / 2;
  outerRoofBeam.position.y = 22.05;
  group.add(ledRingCore, ringCatwalk, outerRoofBeam);

  // Additive atmospheric cyan halo tube wrapped around the inner lip
  const haloTube = new THREE.Mesh(
    tracker.trackGeo(new THREE.TorusGeometry(72.2, 1.85, 8, 96)),
    tracker.trackMat(
      new THREE.MeshBasicMaterial({
        color: '#38BDF8',
        transparent: true,
        opacity: Math.max(0.08, Math.min(0.32, ctx.floodHaloOpacity * 0.42)),
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    )
  );
  haloTube.rotation.x = Math.PI / 2;
  haloTube.position.y = 21.45;
  group.add(haloTube);

  // 72 Discrete Instanced Roof-Rim Floodlight Pods paired with dark anodized metallic luminaire housings
  const podCount = 72;
  const podGeo = tracker.trackGeo(new THREE.BoxGeometry(1.75, 0.95, 0.52));
  const podMesh = new THREE.InstancedMesh(podGeo, podLumMat, podCount);
  const podHousingGeo = tracker.trackGeo(new THREE.BoxGeometry(1.98, 1.24, 0.48));
  const podHousingInst = new THREE.InstancedMesh(podHousingGeo, darkLuminaireMat, podCount);
  const finCount = 32;
  const finGeo = tracker.trackGeo(new THREE.BoxGeometry(0.92, 22.8, 3.2));
  const fins = new THREE.InstancedMesh(finGeo, finMat, finCount);
  const dummy = new THREE.Object3D();

  for (let i = 0; i < podCount; i++) {
    const a = (i / podCount) * Math.PI * 2;
    dummy.position.set(Math.sin(a) * 72.1, 21.05, -Math.cos(a) * 72.1);
    dummy.rotation.set(0.36, -a, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    podMesh.setMatrixAt(i, dummy.matrix);

    dummy.position.set(Math.sin(a) * 72.36, 21.12, -Math.cos(a) * 72.36);
    dummy.updateMatrix();
    podHousingInst.setMatrixAt(i, dummy.matrix);
  }
  podMesh.instanceMatrix.needsUpdate = true;
  podMesh.computeBoundingBox();
  podMesh.computeBoundingSphere();
  podHousingInst.instanceMatrix.needsUpdate = true;
  podHousingInst.computeBoundingBox();
  podHousingInst.computeBoundingSphere();

  for (let i = 0; i < finCount; i++) {
    const a = (i / finCount) * Math.PI * 2;
    dummy.position.set(Math.sin(a) * 89.2, 11.4, -Math.cos(a) * 89.2);
    dummy.rotation.set(-0.18, -a, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    fins.setMatrixAt(i, dummy.matrix);
  }
  fins.instanceMatrix.needsUpdate = true;
  fins.computeBoundingBox();
  fins.computeBoundingSphere();
  tracker.trackInst(podMesh);
  tracker.trackInst(podHousingInst);
  tracker.trackInst(fins);
  group.add(podMesh, podHousingInst, fins);

  // 20 Ring glow sprites evenly spaced around the 360° halo (sharing 1 SpriteMaterial)
  const haloTex = tracker.trackTex(createHaloSpriteTexture('#88DAFF'));
  const sharedHaloMat = tracker.trackMat(
    new THREE.SpriteMaterial({
      map: haloTex,
      transparent: true,
      opacity: Math.max(0.28, ctx.floodHaloOpacity * 0.85),
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    })
  );
  for (let i = 0; i < 20; i++) {
    const a = (i / 20) * Math.PI * 2;
    const sp = new THREE.Sprite(sharedHaloMat);
    sp.position.set(Math.sin(a) * 71.8, 21.5, -Math.cos(a) * 71.8);
    sp.scale.set(15.5, 15.5, 1);
    group.add(sp);
    haloSprites.push(sp);
  }

  // 8 subtle volumetric light shafts radiating inward from the "Ring of Fire" canopy
  if (ctx.floodHaloOpacity >= 0.18) {
    const ringBeamMat = createVolumetricBeamMaterial(
      tracker,
      ctx.floodlightColor,
      ctx.floodHaloOpacity,
      0.58,
      2.05
    );
    const ringBeamGeo = tracker.trackGeo(new THREE.CylinderGeometry(2.6, 11.5, 52, 24, 1, true));
    ringBeamGeo.translate(0, -26, 0);
    const showBeams = ctx.volumetricBeams ?? true;
    const shaftCount = 8;
    for (let i = 0; i < shaftCount; i++) {
      const a = (i / shaftCount) * Math.PI * 2 + Math.PI / shaftCount;
      const pivot = new THREE.Group();
      pivot.position.set(Math.sin(a) * 71.2, 20.9, -Math.cos(a) * 71.2);
      pivot.lookAt(0, 6.0, 0);
      const beam = new THREE.Mesh(ringBeamGeo, ringBeamMat);
      beam.rotation.x = -Math.PI / 2;
      beam.renderOrder = 2;
      beam.visible = showBeams;
      pivot.add(beam);
      group.add(pivot);
      beamMeshes.push(beam);
    }
  }

  // Instanced GPU-animated crowd evenly distributed across both circular decks
  const crowdBands: CrowdBand[] = [
    {
      thetaStart: 0,
      thetaLen: Math.PI * 2,
      rows: [
        [66.4, 2.55], [69.5, 4.65], [72.6, 6.75],
        [78.6, 12.95], [82.2, 15.55], [85.8, 18.2],
      ],
    },
  ];
  const crowd = createInstancedCrowdFromBands(
    crowdBands,
    ctx.crowdCount,
    ['#38BDF8', '#78FF06', '#E2E8F0', '#2563EB', '#FACC15', '#CBD5E1'],
    tracker,
    8808,
    undefined,
    ctx.homeTeamHex,
    ctx.awayTeamHex
  );
  group.add(crowd.mesh);

  // GPU-instanced low grass verge along boundary edge outside the rope
  group.add(
    createInstancedGrassTufts(
      tracker,
      [{ thetaStart: 0, thetaLen: Math.PI * 2, rMin: 61.2, rMax: 63.3, yBase: 0, count: 480 }],
      ['#245A26', '#2F6B2D', '#1E4A20', '#387633'],
      8844
    )
  );

  // Sleek dark-navy modern sightscreen
  if (ctx.includeSightscreen) {
    group.add(
      createSightscreenAssembly(tracker, ctx.maxAniso, '#091529', '#0EA5E9', false, sharedPbr.steel)
    );
  }

  // Two-layer Dubai glass skyscraper skyline + desert atmospheric haze + slender stepped spire
  group.add(
    createSkylineInstanced(
      tracker,
      '#0B172A',
      '#38BDF8',
      26,
      120,
      26,
      50,
      Math.PI * 1.9,
      303,
      0,
      { maxBaseJitter: 18, heightBias: 'mixed', hazeTargetHex: '#435E82', hazeStrength: 0.28 }
    )
  );
  group.add(
    createSkylineInstanced(
      tracker,
      '#152742',
      '#7DD3FC',
      24,
      144,
      38,
      66,
      Math.PI * 1.88,
      389,
      0.06,
      { maxBaseJitter: 22, heightBias: 'towers', hazeTargetHex: '#597499', hazeStrength: 0.48 }
    )
  );
  group.add(
    createLayeredMistArc(tracker, 138, 13.0, 14.0, Math.PI * 1.6, '#4B678A', 0.12, 0, 0.008)
  );
  // Subtle distant stepped needle tower inspired by Dubai's iconic skyline silhouette
  const spireGroup = new THREE.Group();
  spireGroup.position.set(34, 0, -148);
  const spireMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      color: '#1A2D4A',
      normalMap: sharedPbr.steel.normalMap,
      normalScale: new THREE.Vector2(0.22, 0.22),
      roughnessMap: sharedPbr.steel.roughnessMap,
      roughness: 0.92,
      metalness: 0.42,
      envMapIntensity: 0.76,
    })
  );
  const spireTiers = [
    { r: 6.4, h: 24, y: 12 },
    { r: 4.5, h: 24, y: 36 },
    { r: 2.9, h: 22, y: 59 },
    { r: 1.6, h: 18, y: 79 },
    { r: 0.55, h: 16, y: 96 },
  ];
  for (const t of spireTiers) {
    const seg = new THREE.Mesh(
      tracker.trackGeo(new THREE.CylinderGeometry(t.r * 0.86, t.r, t.h, 6)),
      spireMat
    );
    seg.position.y = t.y;
    spireGroup.add(seg);
  }
  const beacon = new THREE.Mesh(
    tracker.trackGeo(new THREE.SphereGeometry(0.9, 8, 8)),
    tracker.trackMat(new THREE.MeshBasicMaterial({ color: '#38BDF8' }))
  );
  beacon.position.y = 104.5;
  spireGroup.add(beacon);
  group.add(spireGroup);

  const drawStats = countGroupDrawStats(group);

  return {
    stadiumId: 'dubai',
    group,
    meta: {
      canopyColor: '#D5E0EC',
      midDeckColor: '#060E1C',
      boardAccentA: '#38BDF8',
      boardAccentB: '#78FF06',
      floodlightColor: ctx.floodlightColor,
      floodHaloOpacity: ctx.floodHaloOpacity,
      towerCount: 0,
      hasRingOfFire: true,
      architectureSummary:
        'Symmetrical 360° circular 2-tier bowl with panoramic glass VVIP skybox ring, 32 exterior structural fins, zero corner towers, 72 instanced roof-rim "Ring of Fire" LED pods, and Dubai spire skyline.',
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
