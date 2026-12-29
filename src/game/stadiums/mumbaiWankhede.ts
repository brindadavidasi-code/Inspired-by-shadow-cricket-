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
  createMembraneTexture,
  createResourceTracker,
  createScallopedCanopyGeometry,
  BOWL_AO,
  createSectorStripGeometry,
  createSharedStadiumPbrMaps,
  createSightscreenAssembly,
  createSkylineInstanced,
  createVenueBoardTexture,
  type ArcColumnBand,
  type ArcRailingBand,
  type CrowdBand,
} from './components';
import { createGlassFacadePbrMaps, createMembranePbrMaps } from '../graphicsQuality';
import type { BuiltStadiumArchitecture, StadiumBuildContext } from './types';

/**
 * Wankhede Stadium (Mumbai, India) — Architectural recreation inspired by the 2011
 * Shashi Prabhu redevelopment:
 * - Tight urban 3-tier concrete bowl with ventilation slots ("sea-breeze notches")
 *   between North, East, South, and West stands
 * - Sweeping cantilevered white PTFE-coated Teflon tensile membrane canopy (~22m overhang)
 *   supported by heavy radial tubular steel trusses & peripheral pergola ring
 * - Auxiliary under-canopy floodlight pods along the inner edge
 * - Recessed multi-level Garware/MCA-style hospitality pavilion block with glass balconies
 * - 4 tall slender coastal high-mast LED floodlights (72m-inspired tall proportions)
 * - Dense Marine Drive / South Mumbai coastal high-rise skyline behind the stands
 */
export function buildMumbaiWankhede(ctx: StadiumBuildContext): BuiltStadiumArchitecture {
  const tracker = createResourceTracker();
  const group = new THREE.Group();
  const haloSprites: THREE.Sprite[] = [];
  const beamMeshes: THREE.Mesh[] = [];
  const floodGlowMaterials: THREE.MeshBasicMaterial[] = [];

  const sharedPbr = createSharedStadiumPbrMaps(tracker, ctx.maxAniso);

  // Boundary rope + electric-blue/gold padded triangular cushions
  group.add(
    createBoundaryPerimeter(tracker, ctx.ropeRadius, '#0EA5E9', '#FFC20F', 52, '#F1F5F9', true),
    createFieldDugoutsAndBroadcast(tracker, ctx.maxAniso, ctx.homeTeamHex, ctx.awayTeamHex, sharedPbr)
  );

  // Venue-specific textures
  const boardTex = tracker.trackTex(
    createVenueBoardTexture(
      ['WANKHEDE', 'MUMBAI', 'NEXTGEN T20', 'MARINE DRIVE', 'SIXER ZONE', 'CHAMPIONS'],
      '#091834',
      '#102850',
      '#38BDF8',
      '#FFC20F',
      '#F8FAFC',
      ctx.maxAniso
    )
  );
  const crowdTex = tracker.trackTex(
    createCrowdAtlasTexture(
      ctx.maxAniso,
      '#162946',
      ['#2563EB', '#38BDF8', '#FACC15', '#F97316', '#E2E8F0', '#1D4ED8', '#DC2626', '#94A3B8'],
      30,
      '#1E293B',
      '#F59E0B',
      1107
    )
  );
  const ptfeTex = tracker.trackTex(createMembraneTexture(ctx.maxAniso, '#F2F6FC', '#B6C4D8'));
  const ribbonTex = tracker.trackTex(
    createLedRibbonTexture('#0EA5E9', '#FFC20F', 'WANKHEDE STADIUM · MUMBAI', '#061226', 6, ctx.maxAniso)
  );
  const floodLedTex = tracker.trackTex(createFloodLedTexture(6, 3));
  const glassTex = tracker.trackTex(createGlassFacadeTexture(ctx.maxAniso, '#0D213F', '#38BDF8'));
  const membranePbr = createMembranePbrMaps(Math.min(4, ctx.maxAniso), 1, 1);
  tracker.trackTex(membranePbr.normalMap);
  tracker.trackTex(membranePbr.roughnessMap);
  const glassPbr = createGlassFacadePbrMaps(Math.min(4, ctx.maxAniso), 8, 1);
  tracker.trackTex(glassPbr.normalMap);
  tracker.trackTex(glassPbr.roughnessMap);

  // Shared materials
  const boardMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      map: boardTex,
      emissive: '#FFFFFF',
      emissiveMap: boardTex,
      emissiveIntensity: ctx.isNightLike ? 0.34 : 0.14,
      side: THREE.DoubleSide,
      roughness: 0.45,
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
  const concreteMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      color: '#1A2436',
      side: THREE.DoubleSide,
      normalMap: sharedPbr.concrete.normalMap,
      normalScale: new THREE.Vector2(0.42, 0.42),
      roughnessMap: sharedPbr.concrete.roughnessMap,
      roughness: 1.0,
      metalness: 0.03,
    })
  );
  const fasciaMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      color: '#0A162B',
      side: THREE.DoubleSide,
      normalMap: sharedPbr.concrete.normalMap,
      normalScale: new THREE.Vector2(0.24, 0.24),
      roughnessMap: sharedPbr.concrete.roughnessMap,
      roughness: 0.85,
      vertexColors: true,
    })
  );
  const ptfeMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      map: ptfeTex,
      color: '#FFFFFF',
      side: THREE.DoubleSide,
      normalMap: membranePbr.normalMap,
      normalScale: new THREE.Vector2(0.36, 0.36),
      roughnessMap: membranePbr.roughnessMap,
      roughness: 1.0,
      metalness: 0.06,
      envMapIntensity: 0.48,
      vertexColors: true,
    })
  );
  const trussMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      color: '#CBD5E1',
      normalMap: sharedPbr.steel.normalMap,
      normalScale: new THREE.Vector2(0.26, 0.26),
      roughnessMap: sharedPbr.steel.roughnessMap,
      roughness: 1.0,
      metalness: 0.62,
      envMapIntensity: 0.76,
    })
  );
  const glassMat = tracker.trackMat(
    new THREE.MeshPhysicalMaterial({
      map: glassTex,
      normalMap: glassPbr.normalMap,
      normalScale: new THREE.Vector2(0.18, 0.18),
      roughnessMap: glassPbr.roughnessMap,
      roughness: 1.0,
      metalness: 0.18,
      clearcoat: 0.85,
      clearcoatRoughness: 0.08,
      ior: 1.52,
      reflectivity: 0.9,
      envMapIntensity: 0.96,
      emissive: '#1E40AF',
      emissiveIntensity: ctx.isNightLike ? 0.22 : 0.05,
    })
  );

  // 4 Major Stands (tight urban square-rounded bowl with sea-breeze corner slots!)
  const standDefs = [
    { start: -0.66, len: 1.32, name: 'NorthStand' },   // Behind bowler (-Z)
    { start: 0.82, len: 1.18, name: 'GarwareEnd' },    // East flank (+X) - pavilion side
    { start: 2.18, len: 1.92, name: 'SouthStand' },    // Behind striker (+Z)
    { start: -2.02, len: 1.2, name: 'WestStand' },     // West flank (-X)
  ];

  const crowdBands: CrowdBand[] = [];
  const railBands: ArcRailingBand[] = [];
  const outerColBands: ArcColumnBand[] = [];

  for (const st of standDefs) {
    const sector = new THREE.Group();
    const isPavilionFlank = st.name === 'GarwareEnd';

    // Perimeter LED board arc
    sector.add(
      new THREE.Mesh(
        tracker.trackGeo(
          createSectorStripGeometry(st.start, st.len, 10, [[64.3, 0], [64.3, 1.48]], 1, 1)
        ),
        boardMat
      )
    );

    // Concrete stepped shell + exterior vertical facade wall (strictly behind seating)
    const shellProfile: Array<[number, number]> = [
      [65.1, 0],
      [65.1, 1.4],
      [73.8, 7.5],
      [75.9, 7.5],
      [75.9, 9.1],
      [81.5, 13.3],
      [83.4, 13.3],
      [83.4, 14.8],
      [90.5, 20.9],
      [91.8, 20.9],
      [91.8, 0],
    ];
    sector.add(
      new THREE.Mesh(
        tracker.trackGeo(createSectorStripGeometry(st.start, st.len, 10, shellProfile, 1, 1)),
        concreteMat
      )
    );

    // Steep 3-tier seating bowls
    sector.add(
      new THREE.Mesh(
        tracker.trackGeo(
          createSectorStripGeometry(
            st.start,
            st.len,
            10,
            [[64.9, 1.55], [67.8, 3.6], [70.5, 5.6], [73.2, 7.6]],
            1.4,
            0.9,
            BOWL_AO.lowerTier,
            0.16
          )
        ),
        seatingMat
      )
    );
    sector.add(
      new THREE.Mesh(
        tracker.trackGeo(
          createSectorStripGeometry(
            st.start,
            st.len,
            10,
            [[75.3, 9.25], [78.0, 11.3], [80.8, 13.4]],
            1.3,
            0.7,
            BOWL_AO.midTier,
            0.16
          )
        ),
        seatingMat
      )
    );
    if (!isPavilionFlank) {
      sector.add(
        new THREE.Mesh(
          tracker.trackGeo(
            createSectorStripGeometry(
              st.start,
              st.len,
              10,
              [[82.7, 14.95], [86.2, 17.95], [89.8, 21.0]],
              1.6,
              0.85,
              BOWL_AO.upperTier,
              0.16
            )
          ),
          seatingMat
        )
      );
    }

    // Mid-concourse LED fascia & upper hospitality glass ring
    sector.add(
      new THREE.Mesh(
        tracker.trackGeo(
          createSectorStripGeometry(
            st.start,
            st.len,
            10,
            [[75.1, 7.6], [75.1, 9.2]],
            1,
            1,
            BOWL_AO.fascia
          )
        ),
        fasciaMat
      )
    );
    sector.add(
      new THREE.Mesh(
        tracker.trackGeo(
          createSectorStripGeometry(st.start, st.len, 10, [[82.5, 13.4], [82.5, 14.9]], 1, 1)
        ),
        glassMat
      )
    );

    // Sweeping scalloped white PTFE Teflon tensile canopy (~22m cantilever overhang!)
    const canopyGeo = tracker.trackGeo(
      createScallopedCanopyGeometry(
        st.start - 0.02,
        st.len + 0.04,
        14,
        69.2,   // deep overhang inward
        91.6,
        21.4,
        23.2,
        3,
        0.95,
        0.85
      )
    );
    sector.add(new THREE.Mesh(canopyGeo, ptfeMat));

    railBands.push(
      { thetaStart: st.start + 0.02, thetaLen: st.len - 0.04, radius: 64.9, y: 1.55, height: 0.72, postSpacingRad: 0.16 },
      { thetaStart: st.start + 0.02, thetaLen: st.len - 0.04, radius: 75.28, y: 9.24, height: 0.78, postSpacingRad: 0.16 }
    );
    if (!isPavilionFlank) {
      railBands.push({
        thetaStart: st.start + 0.02,
        thetaLen: st.len - 0.04,
        radius: 82.68,
        y: 14.95,
        height: 0.8,
        postSpacingRad: 0.16,
      });
    }
    outerColBands.push({
      thetaStart: st.start + 0.04,
      thetaLen: st.len - 0.08,
      radius: 91.95,
      yBottom: 0,
      yTop: 22.8,
      count: isPavilionFlank ? 7 : 9,
      colRadius: 0.52,
    });

    group.add(sector);

    // Crowd band placements strictly inside this stand's actual seating tiers
    crowdBands.push({
      thetaStart: st.start + 0.05,
      thetaLen: st.len - 0.1,
      rows: [
        [66.4, 2.55], [69.0, 4.45], [71.7, 6.45],
        [76.6, 10.2], [79.4, 12.3],
        ...(isPavilionFlank ? [] : [[84.4, 16.4] as [number, number], [87.8, 19.3] as [number, number]]),
      ],
    });
  }

  group.add(
    createInstancedArcRailings(tracker, trussMat, railBands),
    createInstancedArcColumns(tracker, concreteMat, outerColBands)
  );

  // Fill sea-breeze corner notches at lower concourse level with perimeter boards + low glass wall
  const gapAngles = [0.66, 2.0, 4.1, -0.82];
  for (const ga of gapAngles) {
    group.add(
      new THREE.Mesh(
        tracker.trackGeo(createSectorStripGeometry(ga, 0.16, 3, [[64.3, 0], [64.3, 1.48]], 0.25, 1)),
        boardMat
      )
    );
    group.add(
      new THREE.Mesh(
        tracker.trackGeo(createSectorStripGeometry(ga, 0.16, 3, [[65.2, 1.5], [66.5, 4.6]], 0.25, 1)),
        glassMat
      )
    );
  }

  // Garware/MCA-style multi-level hospitality pavilion block on East flank (+X)
  const pavGroup = new THREE.Group();
  pavGroup.position.set(82.5, 0, -6.5);
  pavGroup.lookAt(0, 0, 0);
  const pavBody = new THREE.Mesh(tracker.trackGeo(new THREE.BoxGeometry(36, 19.5, 10.5)), concreteMat);
  pavBody.position.y = 9.75;
  const pavGlass = new THREE.Mesh(tracker.trackGeo(new THREE.BoxGeometry(34.5, 10.2, 0.6)), glassMat);
  pavGlass.position.set(0, 14.4, 5.25);
  const slabYs = [9.4, 13.8, 17.8, 19.8];
  const slabGeo = tracker.trackGeo(new THREE.BoxGeometry(37.2, 0.65, 12.2));
  const slabMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      color: '#E2E8F0',
      normalMap: sharedPbr.concrete.normalMap,
      normalScale: new THREE.Vector2(0.28, 0.28),
      roughnessMap: sharedPbr.concrete.roughnessMap,
      roughness: 0.82,
      metalness: 0.02,
    })
  );
  const slabsInst = tracker.trackInst(new THREE.InstancedMesh(slabGeo, slabMat, slabYs.length));
  const pavDummy = new THREE.Object3D();
  for (let i = 0; i < slabYs.length; i++) {
    pavDummy.position.set(0, slabYs[i], 0);
    pavDummy.rotation.set(0, 0, 0);
    pavDummy.scale.set(1, 1, 1);
    pavDummy.updateMatrix();
    slabsInst.setMatrixAt(i, pavDummy.matrix);
  }
  slabsInst.instanceMatrix.needsUpdate = true;
  slabsInst.computeBoundingBox();
  slabsInst.computeBoundingSphere();

  // Garware Pavilion structural pilotis columns, front balcony railings & window mullions
  const pavColGeo = tracker.trackGeo(new THREE.CylinderGeometry(0.28, 0.34, 19.8, 8));
  const pavColXs = [-16.8, -11.2, -5.6, 0, 5.6, 11.2, 16.8];
  const pavColsInst = tracker.trackInst(new THREE.InstancedMesh(pavColGeo, slabMat, pavColXs.length));
  for (let i = 0; i < pavColXs.length; i++) {
    pavDummy.position.set(pavColXs[i], 9.9, 5.8);
    pavDummy.rotation.set(0, 0, 0);
    pavDummy.scale.set(1, 1, 1);
    pavDummy.updateMatrix();
    pavColsInst.setMatrixAt(i, pavDummy.matrix);
  }
  pavColsInst.instanceMatrix.needsUpdate = true;
  pavColsInst.computeBoundingBox();
  pavColsInst.computeBoundingSphere();

  const pavRailGeo = tracker.trackGeo(new THREE.BoxGeometry(36.8, 0.09, 0.09));
  const pavRailsInst = tracker.trackInst(new THREE.InstancedMesh(pavRailGeo, trussMat, 3));
  for (let i = 0; i < 3; i++) {
    pavDummy.position.set(0, slabYs[i] + 1.15, 5.98);
    pavDummy.updateMatrix();
    pavRailsInst.setMatrixAt(i, pavDummy.matrix);
  }
  pavRailsInst.instanceMatrix.needsUpdate = true;
  pavRailsInst.computeBoundingBox();
  pavRailsInst.computeBoundingSphere();

  const pavMulGeo = tracker.trackGeo(new THREE.BoxGeometry(0.18, 10.2, 0.16));
  const pavMulsInst = tracker.trackInst(new THREE.InstancedMesh(pavMulGeo, trussMat, pavColXs.length));
  for (let i = 0; i < pavColXs.length; i++) {
    pavDummy.position.set(pavColXs[i] * 0.96, 14.4, 5.58);
    pavDummy.updateMatrix();
    pavMulsInst.setMatrixAt(i, pavDummy.matrix);
  }
  pavMulsInst.instanceMatrix.needsUpdate = true;
  pavMulsInst.computeBoundingBox();
  pavMulsInst.computeBoundingSphere();

  pavGroup.add(pavBody, pavGlass, slabsInst, pavColsInst, pavRailsInst, pavMulsInst);
  group.add(pavGroup);

  // Continuous peripheral LED ribbon around the mid concourse
  const ribbonMesh = new THREE.Mesh(
    tracker.trackGeo(new THREE.CylinderGeometry(74.9, 74.9, 1.38, 64, 1, true)),
    tracker.trackMat(
      new THREE.MeshStandardMaterial({
        map: ribbonTex,
        emissive: '#FFFFFF',
        emissiveMap: ribbonTex,
        emissiveIntensity: ctx.isNightLike ? 0.42 : 0.16,
        roughness: 0.34,
        metalness: 0.08,
        envMapIntensity: 0.55,
        side: THREE.BackSide,
      })
    )
  );
  ribbonMesh.position.y = 8.4;
  group.add(ribbonMesh);

  // Continuous outer pergola ring + inner purlin ring + 36 instanced cantilevered tubular steel roof trusses & diagonal struts
  const pergolaRing = new THREE.Mesh(
    tracker.trackGeo(new THREE.TorusGeometry(91.2, 0.65, 8, 72)),
    trussMat
  );
  pergolaRing.rotation.x = Math.PI / 2;
  pergolaRing.position.y = 22.8;
  const innerPurlinRing = new THREE.Mesh(
    tracker.trackGeo(new THREE.TorusGeometry(80.2, 0.34, 6, 72)),
    trussMat
  );
  innerPurlinRing.rotation.x = Math.PI / 2;
  innerPurlinRing.position.y = 21.95;
  group.add(pergolaRing, innerPurlinRing);

  const trussCount = 36;
  const trussGeo = tracker.trackGeo(new THREE.BoxGeometry(0.62, 0.82, 23.0));
  const trusses = new THREE.InstancedMesh(trussGeo, trussMat, trussCount);
  const diagGeo = tracker.trackGeo(new THREE.BoxGeometry(0.32, 0.36, 11.4));
  const diags = new THREE.InstancedMesh(diagGeo, trussMat, trussCount);
  const tieGeo = tracker.trackGeo(new THREE.CylinderGeometry(0.18, 0.22, 16.5, 6));
  const ties = new THREE.InstancedMesh(tieGeo, trussMat, trussCount);
  const auxLightGeo = tracker.trackGeo(new THREE.BoxGeometry(1.8, 0.42, 0.65));
  const auxLum = Math.min(1.0, 0.38 + ctx.floodHaloOpacity * 0.88);
  const auxLightMat = tracker.trackMat(
    new THREE.MeshBasicMaterial({
      map: floodLedTex,
      color: new THREE.Color(ctx.floodlightColor).multiplyScalar(auxLum),
    })
  );
  floodGlowMaterials.push(auxLightMat);
  const auxLights = new THREE.InstancedMesh(auxLightGeo, auxLightMat, trussCount);

  const dummy = new THREE.Object3D();
  for (let i = 0; i < trussCount; i++) {
    const a = (i / trussCount) * Math.PI * 2;
    // Main cantilevered roof truss
    dummy.position.set(Math.sin(a) * 80.4, 22.3, -Math.cos(a) * 80.4);
    dummy.rotation.set(-0.08, -a, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    trusses.setMatrixAt(i, dummy.matrix);

    // Lower-chord diagonal truss web strut tying inner overhang back to rear deck
    dummy.position.set(Math.sin(a) * 82.0, 20.55, -Math.cos(a) * 82.0);
    dummy.rotation.set(-0.26, -a, 0);
    dummy.updateMatrix();
    diags.setMatrixAt(i, dummy.matrix);

    // Outer diagonal steel spine strut tying pergola down to deck
    dummy.position.set(Math.sin(a) * 90.2, 14.5, -Math.cos(a) * 90.2);
    dummy.rotation.set(0.24, -a, 0);
    dummy.updateMatrix();
    ties.setMatrixAt(i, dummy.matrix);

    // Auxiliary under-canopy LED lamp bank (prevents roof shadows near boundary!)
    dummy.position.set(Math.sin(a) * 69.8, 21.0, -Math.cos(a) * 69.8);
    dummy.rotation.set(0.42, -a, 0);
    dummy.updateMatrix();
    auxLights.setMatrixAt(i, dummy.matrix);
  }
  trusses.instanceMatrix.needsUpdate = true;
  trusses.computeBoundingBox();
  trusses.computeBoundingSphere();
  diags.instanceMatrix.needsUpdate = true;
  diags.computeBoundingBox();
  diags.computeBoundingSphere();
  ties.instanceMatrix.needsUpdate = true;
  ties.computeBoundingBox();
  ties.computeBoundingSphere();
  auxLights.instanceMatrix.needsUpdate = true;
  auxLights.computeBoundingBox();
  auxLights.computeBoundingSphere();
  tracker.trackInst(trusses);
  tracker.trackInst(diags);
  tracker.trackInst(ties);
  tracker.trackInst(auxLights);
  group.add(trusses, diags, ties, auxLights);

  // Subtle electric-blue under-canopy ambient edge strip
  const underEdge = new THREE.Mesh(
    tracker.trackGeo(new THREE.TorusGeometry(69.5, 0.22, 6, 72)),
    tracker.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#0EA5E9',
        emissive: '#38BDF8',
        emissiveIntensity: ctx.isNightLike ? 0.52 : 0.16,
        roughness: 0.32,
        metalness: 0.18,
      })
    )
  );
  underEdge.rotation.x = Math.PI / 2;
  underEdge.position.y = 21.35;
  group.add(underEdge);

  // Instanced GPU-animated crowd strictly seated inside the 4 stands
  const crowd = createInstancedCrowdFromBands(
    crowdBands,
    ctx.crowdCount,
    ['#2563EB', '#38BDF8', '#FACC15', '#E2E8F0', '#F97316', '#1D4ED8', '#CBD5E1'],
    tracker,
    2026,
    undefined,
    ctx.homeTeamHex,
    ctx.awayTeamHex
  );
  group.add(crowd.mesh);

  // GPU-instanced low grass verge along boundary edge outside the rope (strictly clear of outfield)
  group.add(
    createInstancedGrassTufts(
      tracker,
      [{ thetaStart: 0, thetaLen: Math.PI * 2, rMin: 61.2, rMax: 63.3, yBase: 0, count: 520 }],
      ['#2C6327', '#35702C', '#245220', '#3F7C32'],
      1188
    )
  );

  // Sightscreen
  if (ctx.includeSightscreen) {
    group.add(
      createSightscreenAssembly(tracker, ctx.maxAniso, '#0F172A', '#1E3A8A', false, sharedPbr.steel)
    );
  }

  // 4 Tall Slender Coastal High-Mast Floodlights (72m-inspired tall proportions)
  const floodGlowMat = tracker.trackMat(new THREE.MeshBasicMaterial({ color: ctx.floodlightColor }));
  floodGlowMaterials.push(floodGlowMat);
  const haloTex = tracker.trackTex(createHaloSpriteTexture('#FFF3D1'));
  const sharedMastAssets = createMastSharedAssets(
    tracker,
    floodGlowMat,
    haloTex,
    floodLedTex,
    ctx.floodHaloOpacity,
    '#94A3B8',
    '#1E293B',
    sharedPbr.concrete,
    sharedPbr.steel
  );
  const towerPositions: Array<[number, number]> = [
    [-64, -71],
    [64, -71],
    [-76, 48],
    [76, 48],
  ];
  for (const [tx, tz] of towerPositions) {
    group.add(
      createFloodlightMast(
        tx,
        tz,
        42,
        'monopole',
        floodGlowMat,
        haloTex,
        floodLedTex,
        tracker,
        haloSprites,
        ctx.floodHaloOpacity,
        '#94A3B8',
        '#1E293B',
        1.08,
        beamMeshes,
        ctx.volumetricBeams ?? true,
        sharedMastAssets
      )
    );
  }

  // Two-ring Marine Drive / South Mumbai coastal skyline + subtle coastal horizon haze
  const bldgColorNear = ctx.isNightLike ? '#22334E' : '#526885';
  const bldgColorFar = ctx.isNightLike ? '#2E4364' : '#6F86A3';
  const winLit = ctx.isNightLike ? '#FFD28F' : '#E2ECF7';
  const hazeHex = ctx.isNightLike ? '#4E6588' : '#B7CAE0';
  group.add(
    createSkylineInstanced(
      tracker,
      bldgColorNear,
      winLit,
      32,
      112,
      20,
      44,
      Math.PI * 1.88,
      101,
      0,
      { maxBaseJitter: 18, heightBias: 'mixed', hazeTargetHex: hazeHex, hazeStrength: 0.25 }
    )
  );
  group.add(
    createSkylineInstanced(
      tracker,
      bldgColorFar,
      winLit,
      26,
      140,
      36,
      66,
      Math.PI * 1.85,
      211,
      0.05,
      { maxBaseJitter: 24, heightBias: 'towers', hazeTargetHex: hazeHex, hazeStrength: 0.45 }
    )
  );
  group.add(
    createLayeredMistArc(
      tracker,
      132,
      11.0,
      14.0,
      Math.PI * 1.65,
      ctx.isNightLike ? '#475F82' : '#D2E0EF',
      0.13,
      0,
      0.006
    )
  );

  const drawStats = countGroupDrawStats(group);

  return {
    stadiumId: 'mumbai',
    group,
    meta: {
      canopyColor: '#F2F6FC',
      midDeckColor: '#0A162B',
      boardAccentA: '#38BDF8',
      boardAccentB: '#FFC20F',
      floodlightColor: ctx.floodlightColor,
      floodHaloOpacity: ctx.floodHaloOpacity,
      towerCount: towerPositions.length,
      hasRingOfFire: false,
      architectureSummary:
        '4-stand urban 3-tier bowl, sea-breeze notches, cantilevered scalloped PTFE Teflon roof with steel pergola trusses, Garware glass pavilion, 4 tall coastal masts & dense skyline.',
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
