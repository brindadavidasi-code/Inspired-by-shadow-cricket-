import * as THREE from 'three';
import {
  countGroupDrawStats,
  createBoundaryPerimeter,
  createBrickTexture,
  createCrowdAtlasTexture,
  createFieldDugoutsAndBroadcast,
  createFloodLedTexture,
  createFloodlightMast,
  createHaloSpriteTexture,
  createInstancedArcColumns,
  createInstancedArcRailings,
  createInstancedCrowdFromBands,
  createInstancedGrassTufts,
  createMastSharedAssets,
  createMembraneTexture,
  createOakTreesInstanced,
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
import {
  createBrickPbrMaps,
  createGlassFacadePbrMaps,
  createMembranePbrMaps,
  createSlateRoofPbrMaps,
} from '../graphicsQuality';
import type { BuiltStadiumArchitecture, StadiumBuildContext } from './types';

/**
 * Lord's Cricket Ground (London, England) — "The Home of Cricket"
 * Distinct asymmetric heritage composition (NOT a closed 360° concrete bowl!):
 * - 1889–90 Victorian Red-Brick & Terracotta Pavilion (left-center bowler end)
 *   with arched lower colonnade, double cream balconies, steep slate roof,
 *   and twin domed clock turrets with weathervane spires
 * - Iconic J.P. Morgan Media Centre (right-center bowler end) — futuristic white
 *   monocoque aluminum capsule pod with raked dark glass viewing gallery on twin legs
 * - Sweeping modern 3-tier Compton & Edrich stands with curved white fabric roofs
 *   framing the flanks of the Media Centre & Pavilion
 * - Traditional Grand / Mound Stand white scalloped marquee fabric tent arches
 * - St John's Wood oak tree groves & low Georgian brick terrace skyline visible
 *   through open heritage park gaps
 * - Classic restrained green/white perimeter boards & 4 sleek swan-neck Lord's masts
 */
export function buildLondonLords(ctx: StadiumBuildContext): BuiltStadiumArchitecture {
  const tracker = createResourceTracker();
  const group = new THREE.Group();
  const haloSprites: THREE.Sprite[] = [];
  const beamMeshes: THREE.Mesh[] = [];
  const floodGlowMaterials: THREE.MeshBasicMaterial[] = [];

  const sharedPbr = createSharedStadiumPbrMaps(tracker, ctx.maxAniso);

  // Classic restrained dark-green & white rope perimeter
  group.add(
    createBoundaryPerimeter(tracker, ctx.ropeRadius, '#166534', '#F8FAFC', 44, '#F8FAFC', false),
    createFieldDugoutsAndBroadcast(tracker, ctx.maxAniso, ctx.homeTeamHex, ctx.awayTeamHex, sharedPbr)
  );

  // Venue-specific textures
  const boardTex = tracker.trackTex(
    createVenueBoardTexture(
      ['LORD’S', 'HOME OF CRICKET', 'EST. 1814', 'MCC', 'ST JOHN’S WOOD', 'PAVILION END'],
      '#143A24',
      '#1A4A2E',
      '#E2E8F0',
      '#84CC16',
      '#F8FAFC',
      ctx.maxAniso,
      false
    )
  );
  const crowdTex = tracker.trackTex(
    createCrowdAtlasTexture(
      ctx.maxAniso,
      '#243D2C',
      ['#F8FAFC', '#1E3A5F', '#CBD5E1', '#8C3126', '#14532D', '#E2E8F0', '#334155', '#FDE68A'],
      24,
      '#D6D3D1',
      '#166534',
      3311
    )
  );
  const brickTex = tracker.trackTex(createBrickTexture(ctx.maxAniso, '#8C3126'));
  const marqueeTex = tracker.trackTex(createMembraneTexture(ctx.maxAniso, '#FAF9F5', '#D6D3CD'));
  const brickPbr = createBrickPbrMaps(Math.min(4, ctx.maxAniso), 3, 2);
  tracker.trackTex(brickPbr.normalMap);
  tracker.trackTex(brickPbr.roughnessMap);
  const marqueePbr = createMembranePbrMaps(Math.min(4, ctx.maxAniso), 1, 1);
  tracker.trackTex(marqueePbr.normalMap);
  tracker.trackTex(marqueePbr.roughnessMap);
  const slatePbr = createSlateRoofPbrMaps(Math.min(4, ctx.maxAniso), 4, 3);
  tracker.trackTex(slatePbr.normalMap);
  tracker.trackTex(slatePbr.roughnessMap);
  const glassPbr = createGlassFacadePbrMaps(Math.min(4, ctx.maxAniso), 2, 1);
  tracker.trackTex(glassPbr.normalMap);
  tracker.trackTex(glassPbr.roughnessMap);

  // Shared materials
  const boardMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      map: boardTex,
      side: THREE.DoubleSide,
      roughness: 0.68,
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
  const brickMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      map: brickTex,
      normalMap: brickPbr.normalMap,
      normalScale: new THREE.Vector2(0.55, 0.55),
      roughnessMap: brickPbr.roughnessMap,
      roughness: 1.0,
      envMapIntensity: 0.32,
    })
  );
  const creamMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      color: '#F5EFE2',
      normalMap: sharedPbr.concrete.normalMap,
      normalScale: new THREE.Vector2(0.22, 0.22),
      roughnessMap: sharedPbr.concrete.roughnessMap,
      roughness: 0.78,
      metalness: 0.02,
    })
  );
  const slateMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      color: '#2F3B47',
      normalMap: slatePbr.normalMap,
      normalScale: new THREE.Vector2(0.45, 0.45),
      roughnessMap: slatePbr.roughnessMap,
      roughness: 1.0,
      metalness: 0.12,
    })
  );
  const concreteMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      color: '#D6D3D1',
      side: THREE.DoubleSide,
      normalMap: sharedPbr.concrete.normalMap,
      normalScale: new THREE.Vector2(0.38, 0.38),
      roughnessMap: sharedPbr.concrete.roughnessMap,
      roughness: 1.0,
      metalness: 0.02,
    })
  );
  const marqueeMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      map: marqueeTex,
      side: THREE.DoubleSide,
      normalMap: marqueePbr.normalMap,
      normalScale: new THREE.Vector2(0.34, 0.34),
      roughnessMap: marqueePbr.roughnessMap,
      roughness: 1.0,
      metalness: 0.04,
      envMapIntensity: 0.35,
      vertexColors: true,
    })
  );
  const greenHedgeMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({ color: '#244A26', roughness: 0.95 })
  );

  // Low continuous classic green/white perimeter boards (all around field)
  group.add(
    new THREE.Mesh(
      tracker.trackGeo(
        createSectorStripGeometry(0, Math.PI * 2, 48, [[64.2, 0], [64.2, 1.18]], 4, 1)
      ),
      boardMat
    )
  );

  // Asymmetric Stand Arcs — leaving open heritage park sightlines between buildings!
  const modernStands = [
    // Compton & Edrich sweeping modern curved 3-tier stands (bowler-end flanks)
    { start: 0.56, len: 1.04, tiers: 3, roofType: 'curved' as const },  // East / Edrich Stand
    { start: -1.62, len: 1.04, tiers: 3, roofType: 'curved' as const }, // West / Compton Stand
    // Grand Stand & Mound Stand with white scalloped fabric tent marquee roofs
    { start: 1.78, len: 1.28, tiers: 2, roofType: 'marquee' as const }, // South-East Grandstand
    { start: -3.06, len: 1.28, tiers: 2, roofType: 'marquee' as const },// South-West Mound Stand
  ];

  const crowdBands: CrowdBand[] = [];
  const railBands: ArcRailingBand[] = [];
  const colBands: ArcColumnBand[] = [];

  for (const st of modernStands) {
    const g = new THREE.Group();
    const isThree = st.tiers === 3;

    // Lower deck (limestone/cream backing)
    const lowerProfile: Array<[number, number]> = [[65.2, 1.2], [68.2, 3.6], [71.2, 5.8], [73.6, 7.6]];
    g.add(
      new THREE.Mesh(
        tracker.trackGeo(
          createSectorStripGeometry(st.start, st.len, 10, lowerProfile, 1.2, 0.85, BOWL_AO.lowerTier, 0.16)
        ),
        seatingMat
      )
    );

    // Cream architectural fascia band
    g.add(
      new THREE.Mesh(
        tracker.trackGeo(createSectorStripGeometry(st.start, st.len, 10, [[73.4, 7.5], [73.4, 8.8]], 1, 1)),
        creamMat
      )
    );

    // Mid deck
    const midProfile: Array<[number, number]> = [[73.8, 8.85], [76.5, 11.1], [79.2, 13.2]];
    g.add(
      new THREE.Mesh(
        tracker.trackGeo(
          createSectorStripGeometry(
            st.start,
            st.len,
            10,
            midProfile,
            1.1,
            0.65,
            isThree ? BOWL_AO.midTier : BOWL_AO.upperTier,
            0.16
          )
        ),
        seatingMat
      )
    );

    const shellTopY = isThree ? 18.6 : 13.6;
    const shellTopR = isThree ? 85.8 : 80.2;

    if (isThree) {
      g.add(
        new THREE.Mesh(
          tracker.trackGeo(createSectorStripGeometry(st.start, st.len, 10, [[79.0, 13.1], [79.0, 14.2]], 1, 1)),
          creamMat
        )
      );
      g.add(
        new THREE.Mesh(
          tracker.trackGeo(
            createSectorStripGeometry(
              st.start,
              st.len,
              10,
              [[79.5, 14.25], [82.4, 16.5], [85.2, 18.6]],
              1.3,
              0.65,
              BOWL_AO.upperTier,
              0.16
            )
          ),
          seatingMat
        )
      );
    }

    // Back exterior limestone/brick facade shell (strictly behind all seating tiers)
    g.add(
      new THREE.Mesh(
        tracker.trackGeo(
          createSectorStripGeometry(
            st.start,
            st.len,
            10,
            [[shellTopR, 0], [shellTopR, shellTopY], [shellTopR - 1.2, shellTopY]],
            1,
            1
          )
        ),
        concreteMat
      )
    );

    // Signature roof: either smooth sweeping Compton/Edrich fabric shell or Mound Stand marquee tents!
    if (st.roofType === 'curved') {
      g.add(
        new THREE.Mesh(
          tracker.trackGeo(
            createScallopedCanopyGeometry(
              st.start - 0.02,
              st.len + 0.04,
              12,
              71.5,
              86.5,
              19.4,
              18.2,
              1,
              0.7,
              0.2
            )
          ),
          marqueeMat
        )
      );
    } else {
      // Iconic white scalloped Mound Stand fabric peaks
      g.add(
        new THREE.Mesh(
          tracker.trackGeo(
            createScallopedCanopyGeometry(
              st.start - 0.02,
              st.len + 0.04,
              16,
              68.4,
              81.5,
              14.6,
              16.2,
              4,
              1.65,
              0.55
            )
          ),
          marqueeMat
        )
      );
    }

    railBands.push(
      { thetaStart: st.start + 0.02, thetaLen: st.len - 0.04, radius: 65.2, y: 1.25, height: 0.72, postSpacingRad: 0.16 },
      { thetaStart: st.start + 0.02, thetaLen: st.len - 0.04, radius: 73.75, y: 8.84, height: 0.76, postSpacingRad: 0.16 }
    );
    if (isThree) {
      railBands.push({
        thetaStart: st.start + 0.02,
        thetaLen: st.len - 0.04,
        radius: 79.45,
        y: 14.24,
        height: 0.78,
        postSpacingRad: 0.16,
      });
    }
    if (st.roofType === 'curved') {
      colBands.push({
        thetaStart: st.start + 0.05,
        thetaLen: st.len - 0.1,
        radius: 85.9,
        yBottom: 0,
        yTop: 18.4,
        count: 6,
        colRadius: 0.42,
      });
    } else {
      colBands.push(
        {
          thetaStart: st.start + 0.05,
          thetaLen: st.len - 0.1,
          radius: 80.5,
          yBottom: 0,
          yTop: 16.0,
          count: 6,
          colRadius: 0.36,
        },
        {
          thetaStart: st.start + 0.08,
          thetaLen: st.len - 0.16,
          radius: 74.8,
          yBottom: 13.0,
          yTop: 16.4,
          count: 5,
          colRadius: 0.22,
        }
      );
    }

    group.add(g);

    crowdBands.push({
      thetaStart: st.start + 0.05,
      thetaLen: st.len - 0.1,
      rows: [
        [67.2, 2.75], [70.2, 5.05],
        [75.4, 10.15], [78.0, 12.25],
        ...(isThree ? [[81.2, 15.6] as [number, number], [84.0, 17.7] as [number, number]] : []),
      ],
    });
  }

  group.add(
    createInstancedArcRailings(tracker, creamMat, railBands),
    createInstancedArcColumns(tracker, concreteMat, colBands)
  );

  // Low traditional green landscaped garden banks in the gaps behind bowler end
  for (const gapAngle of [-0.52, 0.0, 0.44]) {
    const bank = new THREE.Mesh(
      tracker.trackGeo(
        createSectorStripGeometry(gapAngle - 0.1, 0.2, 4, [[64.6, 0.1], [68.0, 1.5], [74.0, 1.5]], 1, 1)
      ),
      greenHedgeMat
    );
    group.add(bank);
  }

  // === ICONIC LANDMARK 1: 1889–90 Victorian Red-Brick Pavilion (bowler-end left) ===
  const pavGroup = new THREE.Group();
  pavGroup.position.set(-22.5, 0, -70.5);
  pavGroup.lookAt(0, 0, 0);

  const pavBase = new THREE.Mesh(tracker.trackGeo(new THREE.BoxGeometry(31.5, 1.2, 11.4)), creamMat);
  pavBase.position.y = 0.6;
  const pavBody = new THREE.Mesh(tracker.trackGeo(new THREE.BoxGeometry(30.4, 14.2, 9.8)), brickMat);
  pavBody.position.y = 8.2;

  // Ornate cream projecting double viewing balconies
  const lowerBalcony = new THREE.Mesh(tracker.trackGeo(new THREE.BoxGeometry(31.4, 1.15, 11.8)), creamMat);
  lowerBalcony.position.y = 6.2;
  const upperBalcony = new THREE.Mesh(tracker.trackGeo(new THREE.BoxGeometry(31.4, 1.05, 11.6)), creamMat);
  upperBalcony.position.y = 10.6;
  const cornice = new THREE.Mesh(tracker.trackGeo(new THREE.BoxGeometry(32.0, 1.1, 11.2)), creamMat);
  cornice.position.y = 15.2;

  // Instanced arched Victorian window recesses across both gallery floors (14 → 1 draw call)
  const winMat = tracker.trackMat(
    new THREE.MeshPhysicalMaterial({
      color: '#1E293B',
      normalMap: glassPbr.normalMap,
      normalScale: new THREE.Vector2(0.16, 0.16),
      roughnessMap: glassPbr.roughnessMap,
      roughness: 1.0,
      metalness: 0.2,
      clearcoat: 0.86,
      clearcoatRoughness: 0.07,
      ior: 1.52,
      reflectivity: 0.92,
      envMapIntensity: 0.94,
    })
  );
  const winGeo = tracker.trackGeo(new THREE.BoxGeometry(2.0, 3.0, 0.35));
  const winXs = [-12, -8, -4, 0, 4, 8, 12];
  const winInst = tracker.trackInst(new THREE.InstancedMesh(winGeo, winMat, winXs.length * 2));
  const pavDummy = new THREE.Object3D();
  let winIdx = 0;
  for (const wx of winXs) {
    pavDummy.position.set(wx, 8.3, 4.95);
    pavDummy.rotation.set(0, 0, 0);
    pavDummy.scale.set(1, 1, 1);
    pavDummy.updateMatrix();
    winInst.setMatrixAt(winIdx++, pavDummy.matrix);
    pavDummy.position.set(wx, 12.8, 4.95);
    pavDummy.updateMatrix();
    winInst.setMatrixAt(winIdx++, pavDummy.matrix);
  }
  winInst.instanceMatrix.needsUpdate = true;
  winInst.computeBoundingBox();
  winInst.computeBoundingSphere();
  pavGroup.add(winInst);

  // Instanced cream window lintels & central mullions across both gallery floors
  const lintelGeo = tracker.trackGeo(new THREE.BoxGeometry(2.35, 0.32, 0.28));
  const mulGeo = tracker.trackGeo(new THREE.BoxGeometry(0.14, 2.8, 0.12));
  const lintelsInst = tracker.trackInst(new THREE.InstancedMesh(lintelGeo, creamMat, winXs.length * 2));
  const mulsInst = tracker.trackInst(new THREE.InstancedMesh(mulGeo, creamMat, winXs.length * 2));
  let trimIdx = 0;
  for (const wx of winXs) {
    pavDummy.position.set(wx, 9.92, 4.98);
    pavDummy.rotation.set(0, 0, 0);
    pavDummy.scale.set(1, 1, 1);
    pavDummy.updateMatrix();
    lintelsInst.setMatrixAt(trimIdx, pavDummy.matrix);
    pavDummy.position.set(wx, 8.3, 5.14);
    pavDummy.updateMatrix();
    mulsInst.setMatrixAt(trimIdx++, pavDummy.matrix);

    pavDummy.position.set(wx, 14.42, 4.98);
    pavDummy.updateMatrix();
    lintelsInst.setMatrixAt(trimIdx, pavDummy.matrix);
    pavDummy.position.set(wx, 12.8, 5.14);
    pavDummy.updateMatrix();
    mulsInst.setMatrixAt(trimIdx++, pavDummy.matrix);
  }
  lintelsInst.instanceMatrix.needsUpdate = true;
  lintelsInst.computeBoundingBox();
  lintelsInst.computeBoundingSphere();
  mulsInst.instanceMatrix.needsUpdate = true;
  mulsInst.computeBoundingBox();
  mulsInst.computeBoundingSphere();

  // Balcony front balustrade rails, stanchions & ground colonnade pillars
  const balRailGeo = tracker.trackGeo(new THREE.BoxGeometry(31.2, 0.12, 0.12));
  const balRailsInst = tracker.trackInst(new THREE.InstancedMesh(balRailGeo, creamMat, 2));
  pavDummy.position.set(0, 7.62, 5.78);
  pavDummy.updateMatrix();
  balRailsInst.setMatrixAt(0, pavDummy.matrix);
  pavDummy.position.set(0, 11.98, 5.68);
  pavDummy.updateMatrix();
  balRailsInst.setMatrixAt(1, pavDummy.matrix);
  balRailsInst.instanceMatrix.needsUpdate = true;
  balRailsInst.computeBoundingBox();
  balRailsInst.computeBoundingSphere();

  const colonnadeXs = [-13.5, -8.1, -2.7, 2.7, 8.1, 13.5];
  const colPillarGeo = tracker.trackGeo(new THREE.CylinderGeometry(0.24, 0.28, 4.5, 8));
  const colPillarsInst = tracker.trackInst(
    new THREE.InstancedMesh(colPillarGeo, creamMat, colonnadeXs.length)
  );
  for (let i = 0; i < colonnadeXs.length; i++) {
    pavDummy.position.set(colonnadeXs[i], 3.45, 5.55);
    pavDummy.updateMatrix();
    colPillarsInst.setMatrixAt(i, pavDummy.matrix);
  }
  colPillarsInst.instanceMatrix.needsUpdate = true;
  colPillarsInst.computeBoundingBox();
  colPillarsInst.computeBoundingSphere();

  // Brick corner pilasters framing the pavilion facade
  const pilasterGeo = tracker.trackGeo(new THREE.BoxGeometry(0.95, 14.2, 0.45));
  const pilasterL = new THREE.Mesh(pilasterGeo, brickMat);
  pilasterL.position.set(-14.8, 8.2, 4.92);
  const pilasterR = new THREE.Mesh(pilasterGeo, brickMat);
  pilasterR.position.set(14.8, 8.2, 4.92);

  // Steep pitched slate roof + ridge cap beam + central heritage gable
  const roofMesh = new THREE.Mesh(
    tracker.trackGeo(new THREE.CylinderGeometry(0.4, 19.6, 5.2, 4, 1).rotateY(Math.PI / 4)),
    slateMat
  );
  roofMesh.scale.set(1.16, 1, 0.42);
  roofMesh.position.y = 18.0;
  const ridgeCap = new THREE.Mesh(tracker.trackGeo(new THREE.BoxGeometry(26.0, 0.45, 0.85)), creamMat);
  ridgeCap.position.set(0, 20.48, 0);

  // Instanced twin corner domed clock turrets & slender spires
  const turretGeo = tracker.trackGeo(new THREE.CylinderGeometry(1.35, 1.65, 8.2, 10));
  const trimGeo = tracker.trackGeo(new THREE.CylinderGeometry(1.65, 1.65, 0.55, 10));
  const domeGeo = tracker.trackGeo(new THREE.SphereGeometry(1.5, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.55));
  const spireGeo = tracker.trackGeo(new THREE.ConeGeometry(0.26, 3.2, 6));
  const clockFaceMat = tracker.trackMat(
    new THREE.MeshPhysicalMaterial({
      color: '#FEF3C7',
      emissive: '#FDE68A',
      emissiveIntensity: ctx.isNightLike ? 0.5 : 0.26,
      roughness: 0.24,
      metalness: 0.05,
      clearcoat: 0.82,
      clearcoatRoughness: 0.08,
      ior: 1.5,
      envMapIntensity: 0.72,
    })
  );
  const clockGeo = tracker.trackGeo(new THREE.CircleGeometry(0.65, 12));

  const turretSides = [-13.4, 13.4];
  const turretsInst = tracker.trackInst(new THREE.InstancedMesh(turretGeo, brickMat, 2));
  const trimsInst = tracker.trackInst(new THREE.InstancedMesh(trimGeo, creamMat, 2));
  const domesInst = tracker.trackInst(new THREE.InstancedMesh(domeGeo, slateMat, 2));
  const spiresInst = tracker.trackInst(new THREE.InstancedMesh(spireGeo, creamMat, 2));
  const clocksInst = tracker.trackInst(new THREE.InstancedMesh(clockGeo, clockFaceMat, 2));
  for (let i = 0; i < turretSides.length; i++) {
    const sx = turretSides[i];
    pavDummy.position.set(sx, 18.4, 2.2);
    pavDummy.updateMatrix();
    turretsInst.setMatrixAt(i, pavDummy.matrix);
    pavDummy.position.set(sx, 21.8, 2.2);
    pavDummy.updateMatrix();
    trimsInst.setMatrixAt(i, pavDummy.matrix);
    pavDummy.position.set(sx, 22.0, 2.2);
    pavDummy.updateMatrix();
    domesInst.setMatrixAt(i, pavDummy.matrix);
    pavDummy.position.set(sx, 24.4, 2.2);
    pavDummy.updateMatrix();
    spiresInst.setMatrixAt(i, pavDummy.matrix);
    pavDummy.position.set(sx, 19.4, 3.72);
    pavDummy.updateMatrix();
    clocksInst.setMatrixAt(i, pavDummy.matrix);
  }
  for (const im of [turretsInst, trimsInst, domesInst, spiresInst, clocksInst]) {
    im.instanceMatrix.needsUpdate = true;
    im.computeBoundingBox();
    im.computeBoundingSphere();
    pavGroup.add(im);
  }

  // Central cream cupola crest (subtle nod to Lord's iconic roof crest)
  const centerClock = new THREE.Mesh(tracker.trackGeo(new THREE.BoxGeometry(3.4, 3.4, 1.6)), creamMat);
  centerClock.position.set(0, 17.5, 3.8);
  const centerFace = new THREE.Mesh(clockGeo, clockFaceMat);
  centerFace.position.set(0, 17.6, 4.65);

  pavGroup.add(
    pavBase,
    pavBody,
    lowerBalcony,
    upperBalcony,
    cornice,
    lintelsInst,
    mulsInst,
    balRailsInst,
    colPillarsInst,
    pilasterL,
    pilasterR,
    roofMesh,
    ridgeCap,
    centerClock,
    centerFace
  );
  group.add(pavGroup);

  // === ICONIC LANDMARK 2: J.P. Morgan Media Centre Pod (bowler-end right) ===
  const mediaGroup = new THREE.Group();
  mediaGroup.position.set(22.5, 0, -70.5);
  mediaGroup.lookAt(0, 0, 0);

  const podMat = tracker.trackMat(
    new THREE.MeshPhysicalMaterial({
      color: '#F8FAFC',
      normalMap: sharedPbr.steel.normalMap,
      normalScale: new THREE.Vector2(0.18, 0.18),
      roughnessMap: sharedPbr.steel.roughnessMap,
      roughness: 0.96,
      metalness: 0.34,
      clearcoat: 0.44,
      clearcoatRoughness: 0.22,
      reflectivity: 0.86,
      envMapIntensity: 0.82,
    })
  );
  const podGlassMat = tracker.trackMat(
    new THREE.MeshPhysicalMaterial({
      color: '#0E243D',
      normalMap: glassPbr.normalMap,
      normalScale: new THREE.Vector2(0.1, 0.1),
      roughness: 0.12,
      metalness: 0.16,
      clearcoat: 0.92,
      clearcoatRoughness: 0.06,
      ior: 1.52,
      reflectivity: 0.94,
      envMapIntensity: 1.0,
    })
  );
  // Sculptural semi-monocoque aluminum shell elevated on angled twin pylons
  const podHullGeo = tracker.trackGeo(new THREE.CylinderGeometry(4.2, 4.2, 18.5, 20).rotateZ(Math.PI / 2));
  const podHull = new THREE.Mesh(podHullGeo, podMat);
  podHull.position.set(0, 13.8, 0);
  podHull.scale.set(1, 0.92, 1.18);

  const endCapGeo = tracker.trackGeo(new THREE.SphereGeometry(4.16, 16, 12));
  const capL = new THREE.Mesh(endCapGeo, podMat);
  capL.position.set(-9.2, 13.8, 0);
  capL.scale.set(0.82, 0.92, 1.18);
  const capR = new THREE.Mesh(endCapGeo, podMat);
  capR.position.set(9.2, 13.8, 0);
  capR.scale.set(0.82, 0.92, 1.18);

  // Raked wrap-around panoramic commentary window seated cleanly forward of hull + bezel & vertical mullions
  const podWindow = new THREE.Mesh(tracker.trackGeo(new THREE.BoxGeometry(17.5, 3.6, 0.72)), podGlassMat);
  podWindow.position.set(0, 13.9, 4.72);
  podWindow.rotation.x = -0.18;
  const podBezel = new THREE.Mesh(tracker.trackGeo(new THREE.BoxGeometry(18.0, 3.92, 0.46)), creamMat);
  podBezel.position.set(0, 13.9, 4.56);
  podBezel.rotation.x = -0.18;
  const podMulGeo = tracker.trackGeo(new THREE.BoxGeometry(0.16, 3.65, 0.16));
  const podMulXs = [-6.2, -3.1, 0, 3.1, 6.2];
  const podMulsInst = tracker.trackInst(new THREE.InstancedMesh(podMulGeo, podMat, podMulXs.length));
  for (let i = 0; i < podMulXs.length; i++) {
    pavDummy.position.set(podMulXs[i], 13.9, 5.06);
    pavDummy.rotation.set(-0.18, 0, 0);
    pavDummy.scale.set(1, 1, 1);
    pavDummy.updateMatrix();
    podMulsInst.setMatrixAt(i, pavDummy.matrix);
  }
  podMulsInst.instanceMatrix.needsUpdate = true;
  podMulsInst.computeBoundingBox();
  podMulsInst.computeBoundingSphere();

  // Sleek concrete-clad lift towers, angled legs, base collar rings & upper hull saddles
  const legGeo = tracker.trackGeo(new THREE.CylinderGeometry(0.82, 1.18, 12.2, 10));
  const legL = new THREE.Mesh(legGeo, concreteMat);
  legL.position.set(-6.8, 6.1, -0.6);
  legL.rotation.z = -0.08;
  const legR = new THREE.Mesh(legGeo, concreteMat);
  legR.position.set(6.8, 6.1, -0.6);
  legR.rotation.z = 0.08;
  const legCollarGeo = tracker.trackGeo(new THREE.CylinderGeometry(1.32, 1.44, 0.5, 10));
  const legCollarL = new THREE.Mesh(legCollarGeo, creamMat);
  legCollarL.position.set(-7.1, 2.35, -0.6);
  const legCollarR = new THREE.Mesh(legCollarGeo, creamMat);
  legCollarR.position.set(7.1, 2.35, -0.6);
  const saddleGeo = tracker.trackGeo(new THREE.BoxGeometry(2.6, 1.4, 3.2));
  const saddleL = new THREE.Mesh(saddleGeo, concreteMat);
  saddleL.position.set(-6.35, 10.6, -0.45);
  const saddleR = new THREE.Mesh(saddleGeo, concreteMat);
  saddleR.position.set(6.35, 10.6, -0.45);
  const plinthBox = new THREE.Mesh(tracker.trackGeo(new THREE.BoxGeometry(16.0, 2.2, 6.2)), creamMat);
  plinthBox.position.set(0, 1.1, -0.8);

  mediaGroup.add(
    podHull,
    capL,
    capR,
    podBezel,
    podWindow,
    podMulsInst,
    legL,
    legR,
    legCollarL,
    legCollarR,
    saddleL,
    saddleR,
    plinthBox
  );
  group.add(mediaGroup);

  // Instanced GPU-animated crowd strictly inside Compton/Edrich/Grand/Mound stands
  const crowd = createInstancedCrowdFromBands(
    crowdBands,
    ctx.crowdCount,
    ['#F8FAFC', '#1E3A5F', '#E2E8F0', '#166534', '#991B1B', '#CBD5E1'],
    tracker,
    4044,
    undefined,
    ctx.homeTeamHex,
    ctx.awayTeamHex
  );
  group.add(crowd.mesh);

  // St John's Wood mature broadleaf oak tree grove + Georgian/Victorian brick terraces beyond
  const oakPlacements: Array<{ x: number; z: number; scale: number }> = [];
  for (let i = 0; i < 44; i++) {
    const a = (i / 44) * Math.PI * 2;
    const dist = 94 + ((i * 29) % 20);
    const sc = 0.85 + ((i * 17) % 10) * 0.052;
    oakPlacements.push({ x: Math.sin(a) * dist, z: -Math.cos(a) * dist, scale: sc });
  }
  // Extra visible oaks peeking directly through the bowler-end Nursery gap between Pavilion & Media Centre
  oakPlacements.push(
    { x: -3.5, z: -84, scale: 1.18 },
    { x: 3.8, z: -88, scale: 1.28 },
    { x: 0.2, z: -92, scale: 1.12 },
    { x: -46, z: -78, scale: 1.15 },
    { x: 46, z: -78, scale: 1.2 }
  );
  group.add(
    createOakTreesInstanced(
      tracker,
      oakPlacements,
      ['#2D5B25', '#3B6F2F', '#244A1F', '#4A7B35', '#336228']
    )
  );
  group.add(
    createSkylineInstanced(
      tracker,
      '#6E4F40',
      '#FDE7BA',
      36,
      122,
      9,
      17,
      Math.PI * 1.85,
      409,
      0.08,
      { maxBaseJitter: 20, heightBias: 'terrace', hazeTargetHex: '#94A9BD', hazeStrength: 0.36 }
    )
  );

  // Instanced lush grass tufts on the heritage Nursery garden banks & outer apron verge
  group.add(
    createInstancedGrassTufts(
      tracker,
      [
        { thetaStart: -0.62, thetaLen: 0.22, rMin: 65.0, rMax: 73.2, yBase: 0.25, ySlope: 0.16, count: 160 },
        { thetaStart: -0.10, thetaLen: 0.22, rMin: 65.0, rMax: 73.2, yBase: 0.25, ySlope: 0.16, count: 160 },
        { thetaStart: 0.34, thetaLen: 0.22, rMin: 65.0, rMax: 73.2, yBase: 0.25, ySlope: 0.16, count: 160 },
        { thetaStart: 0, thetaLen: Math.PI * 2, rMin: 61.2, rMax: 63.3, yBase: 0, count: 400 },
      ],
      ['#2D5E26', '#3A7030', '#244D20', '#4A7F36'],
      3399
    )
  );

  // Traditional painted white timber sightscreen
  if (ctx.includeSightscreen) {
    group.add(
      createSightscreenAssembly(tracker, ctx.maxAniso, '#143A24', '#F8FAFC', true, sharedPbr.steel)
    );
  }

  // 4 Iconic Sleek Curved Swan-Neck Retractable-Style Lord's Floodlight Masts
  const floodGlowMat = tracker.trackMat(new THREE.MeshBasicMaterial({ color: ctx.floodlightColor }));
  floodGlowMaterials.push(floodGlowMat);
  const floodLedTex = tracker.trackTex(createFloodLedTexture(5, 3));
  const haloTex = tracker.trackTex(createHaloSpriteTexture('#FFFFFF'));
  const sharedMastAssets = createMastSharedAssets(
    tracker,
    floodGlowMat,
    haloTex,
    floodLedTex,
    ctx.floodHaloOpacity,
    '#E2E8F0',
    '#334155',
    sharedPbr.concrete,
    sharedPbr.steel
  );
  const towerPositions: Array<[number, number]> = [
    [-54, -76],
    [54, -76],
    [-68, 56],
    [68, 56],
  ];
  for (const [tx, tz] of towerPositions) {
    group.add(
      createFloodlightMast(
        tx,
        tz,
        36,
        'curved_lords',
        floodGlowMat,
        haloTex,
        floodLedTex,
        tracker,
        haloSprites,
        ctx.floodHaloOpacity,
        '#E2E8F0',
        '#334155',
        0.95,
        beamMeshes,
        ctx.volumetricBeams ?? true,
        sharedMastAssets
      )
    );
  }

  const drawStats = countGroupDrawStats(group);

  return {
    stadiumId: 'london',
    group,
    meta: {
      canopyColor: '#FAF9F5',
      midDeckColor: '#E8ECEF',
      boardAccentA: '#166534',
      boardAccentB: '#F8FAFC',
      floodlightColor: ctx.floodlightColor,
      floodHaloOpacity: ctx.floodHaloOpacity,
      towerCount: towerPositions.length,
      hasRingOfFire: false,
      architectureSummary:
        'Open-gap heritage ground with 1889 Victorian brick clock-turret Pavilion, elevated curved white Media Centre pod, Compton/Edrich & marquee Mound stands, oak tree groves, and 4 curved swan-neck masts.',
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
