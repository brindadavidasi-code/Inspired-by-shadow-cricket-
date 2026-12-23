import * as THREE from 'three';
import type { StadiumId } from './types';

export interface StadiumStyleBundle {
  group: THREE.Group;
  ribbonColor: string;
  showCornerTowers: boolean;
  canopyColor: string;
  midDeckColor: string;
  boardAccentA: string;
  boardAccentB: string;
  dispose: () => void;
}

function createHaloSpriteTexture(hexColor: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  const col = new THREE.Color(hexColor);
  const r = Math.round(col.r * 255);
  const g = Math.round(col.g * 255);
  const b = Math.round(col.b * 255);

  const grad = ctx.createRadialGradient(64, 64, 4, 64, 64, 64);
  grad.addColorStop(0, `rgba(255,255,255,0.95)`);
  grad.addColorStop(0.22, `rgba(${r},${g},${b},0.65)`);
  grad.addColorStop(0.55, `rgba(${r},${g},${b},0.18)`);
  grad.addColorStop(1, `rgba(${r},${g},${b},0)`);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createLedRibbonTexture(primary: string, secondary: string, text: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 64;
  const ctx = c.getContext('2d')!;

  ctx.fillStyle = '#07101E';
  ctx.fillRect(0, 0, 1024, 64);

  const grad = ctx.createLinearGradient(0, 0, 1024, 0);
  grad.addColorStop(0, primary);
  grad.addColorStop(0.5, secondary);
  grad.addColorStop(1, primary);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 4, 1024, 7);
  ctx.fillRect(0, 53, 1024, 7);

  ctx.fillStyle = '#F8FAFC';
  ctx.font = 'bold 26px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let i = 0; i < 4; i++) {
    ctx.fillText(text, i * 256 + 128, 32);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.repeat.set(6, 1);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Lightweight, Android-friendly procedural architectural accents giving each of the
 * 5 stadiums a genuinely recognizable silhouette and lighting atmosphere with minimal draw calls.
 */
export function buildStadiumStyleExtras(stadiumId: StadiumId): StadiumStyleBundle {
  const group = new THREE.Group();
  const ownedTextures: THREE.Texture[] = [];

  const registerTex = <T extends THREE.Texture>(t: T): T => {
    ownedTextures.push(t);
    return t;
  };

  let ribbonColor = '#38BDF8';
  let showCornerTowers = true;
  let canopyColor = '#1E293B';
  let midDeckColor = '#0F172A';
  let boardAccentA = '#38BDF8';
  let boardAccentB = '#FFC20F';

  // Helper: slim distant skyline towers / buildings behind horizon
  const addSkyline = (color: string, litWindowColor: string, count: number, baseR: number, maxH: number, seedInit: number) => {
    let seed = seedInit;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };
    const bMat = new THREE.MeshStandardMaterial({ color, roughness: 0.85, metalness: 0.15 });
    const wMat = new THREE.MeshBasicMaterial({ color: litWindowColor });
    const boxGeo = new THREE.BoxGeometry(1, 1, 1);
    const inst = new THREE.InstancedMesh(boxGeo, bMat, count);
    const dummy = new THREE.Object3D();

    for (let i = 0; i < count; i++) {
      // Spread predominantly behind the bowler's end & flanks (Batting POV vista)
      const angle = -Math.PI * 0.92 + (i / Math.max(1, count - 1)) * Math.PI * 1.84;
      const dist = baseR + rand() * 24;
      const w = 6 + rand() * 11;
      const d = 6 + rand() * 9;
      const h = 16 + rand() * maxH;
      dummy.position.set(Math.sin(angle) * dist, h * 0.5, -Math.cos(angle) * dist);
      dummy.rotation.y = angle;
      dummy.scale.set(w, h, d);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);

      // Occasional warm rooftop beacon
      if (i % 5 === 0) {
        const cap = new THREE.Mesh(new THREE.BoxGeometry(w * 0.72, 1.1, d * 0.18), wMat);
        cap.position.set(
          Math.sin(angle) * (dist - d * 0.48),
          h * 0.84,
          -Math.cos(angle) * (dist - d * 0.48)
        );
        cap.rotation.y = angle;
        group.add(cap);
      }
    }
    inst.instanceMatrix.needsUpdate = true;
    inst.computeBoundingSphere();
    group.add(inst);
  };

  // Helper: layered mountain / hill range silhouette wrapping the far arc
  const addMountainArc = (
    radius: number,
    baseColor: string,
    ridgeColor: string,
    peakHeight: number,
    segments: number,
    flatTop = false,
    seedInit = 77
  ) => {
    let seed = seedInit;
    const rand = () => {
      seed = (seed * 48271) % 2147483647;
      return (seed - 1) / 2147483646;
    };
    const mat = new THREE.MeshStandardMaterial({
      color: baseColor,
      emissive: ridgeColor,
      emissiveIntensity: 0.18,
      roughness: 0.96,
      metalness: 0.0,
      flatShading: true,
    });
    const spanAngle = Math.PI * 1.15;
    const positions: number[] = [];
    const indices: number[] = [];

    for (let i = 0; i <= segments; i++) {
      const frac = i / segments;
      const angle = -spanAngle * 0.5 + frac * spanAngle;
      const edgeFade = Math.sin(frac * Math.PI);
      let h = peakHeight * edgeFade;
      if (flatTop) {
        // Iconic Table Mountain plateau profile
        const inPlateau = frac > 0.24 && frac < 0.76;
        h = inPlateau
          ? peakHeight * (0.94 + Math.sin(frac * 22) * 0.03)
          : peakHeight * Math.pow(Math.max(0.05, edgeFade), 1.45) * (0.55 + rand() * 0.2);
      } else {
        h *= 0.62 + 0.38 * Math.sin(frac * Math.PI * 5.2) + rand() * 0.18;
      }

      const x = Math.sin(angle) * radius;
      const z = -Math.cos(angle) * radius;
      positions.push(x, 0, z);
      positions.push(x * 1.06, Math.max(0.5, h), z * 1.06);
      if (i < segments) {
        const a = i * 2;
        const b = a + 1;
        const c = a + 2;
        const d = a + 3;
        indices.push(a, b, c, b, d, c);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    group.add(mesh);
  };

  if (stadiumId === 'mumbai') {
    // Wankhede Twilight: electric-blue & gold LED ribbon + curved canopy ribs + coastal skyline
    ribbonColor = '#38BDF8';
    canopyColor = '#1E2A40';
    midDeckColor = '#0A162B';
    boardAccentA = '#38BDF8';
    boardAccentB = '#FFC20F';
    showCornerTowers = true;

    const ribbonTex = registerTex(
      createLedRibbonTexture('#0EA5E9', '#FFC20F', 'NEXTGEN CRICKET')
    );
    const ribbon = new THREE.Mesh(
      new THREE.CylinderGeometry(74.8, 74.8, 1.35, 64, 1, true),
      new THREE.MeshBasicMaterial({ map: ribbonTex, side: THREE.BackSide })
    );
    ribbon.position.y = 8.95;
    group.add(ribbon);

    // Coastal twilight skyline behind bowler's vista
    addSkyline('#14233C', '#FFD08A', 22, 118, 36, 101);

    // Warm cantilevered roof ribs around the bowl
    const ribGeo = new THREE.BoxGeometry(1.1, 0.7, 18);
    const ribMat = new THREE.MeshStandardMaterial({ color: '#CBD5E1', roughness: 0.4, metalness: 0.5 });
    const ribs = new THREE.InstancedMesh(ribGeo, ribMat, 24);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      dummy.position.set(Math.sin(a) * 80.5, 16.5, -Math.cos(a) * 80.5);
      dummy.rotation.y = -a;
      dummy.updateMatrix();
      ribs.setMatrixAt(i, dummy.matrix);
    }
    ribs.instanceMatrix.needsUpdate = true;
    ribs.computeBoundingSphere();
    group.add(ribs);
  } else if (stadiumId === 'london') {
    // Lord's Green: Classic Victorian red-brick pavilion + white Media Centre + lush pitched roofs
    ribbonColor = '#1E3A5F';
    canopyColor = '#284536';
    midDeckColor = '#F1F5F9';
    boardAccentA = '#15803D';
    boardAccentB = '#F1F5F9';
    showCornerTowers = true;

    // Classic Victorian Pavilion facade behind bowler's end (slightly off-center so sightscreen stays clear)
    const pavGroup = new THREE.Group();
    pavGroup.position.set(-22, 0, -68);
    pavGroup.lookAt(0, 0, 0);

    const brickMat = new THREE.MeshStandardMaterial({ color: '#8C3126', roughness: 0.8 });
    const creamMat = new THREE.MeshStandardMaterial({ color: '#F5EFE2', roughness: 0.55 });
    const slateMat = new THREE.MeshStandardMaterial({ color: '#2F3B47', roughness: 0.65 });

    const body = new THREE.Mesh(new THREE.BoxGeometry(28, 12.5, 9), brickMat);
    body.position.y = 6.25;
    const balcony = new THREE.Mesh(new THREE.BoxGeometry(29.2, 1.1, 10), creamMat);
    balcony.position.y = 6.4;
    const cornice = new THREE.Mesh(new THREE.BoxGeometry(29.6, 0.9, 10.2), creamMat);
    cornice.position.y = 12.4;
    const roof = new THREE.Mesh(new THREE.BoxGeometry(28.8, 3.2, 8.6), slateMat);
    roof.position.y = 14.3;
    const turretGeo = new THREE.CylinderGeometry(1.1, 1.35, 6.2, 10);
    const turretL = new THREE.Mesh(turretGeo, creamMat);
    turretL.position.set(-12.2, 15.2, 1.8);
    const turretR = new THREE.Mesh(turretGeo, creamMat);
    turretR.position.set(12.2, 15.2, 1.8);
    const spireGeo = new THREE.ConeGeometry(1.3, 3.2, 10);
    const spireL = new THREE.Mesh(spireGeo, slateMat);
    spireL.position.set(-12.2, 19.8, 1.8);
    const spireR = new THREE.Mesh(spireGeo, slateMat);
    spireR.position.set(12.2, 19.8, 1.8);
    pavGroup.add(body, balcony, cornice, roof, turretL, turretR, spireL, spireR);
    group.add(pavGroup);

    // Iconic futuristic rounded white Media Centre pod on the opposite side behind the bowler's end
    const mediaGroup = new THREE.Group();
    mediaGroup.position.set(22, 0, -68);
    mediaGroup.lookAt(0, 0, 0);
    const whitePodMat = new THREE.MeshStandardMaterial({
      color: '#F8FAFC',
      roughness: 0.25,
      metalness: 0.2,
    });
    const glassMat = new THREE.MeshStandardMaterial({
      color: '#1E3A5F',
      roughness: 0.14,
      metalness: 0.72,
    });
    const pod = new THREE.Mesh(new THREE.BoxGeometry(19, 5.8, 6.2), whitePodMat);
    pod.position.y = 12.2;
    const glassBand = new THREE.Mesh(new THREE.BoxGeometry(16.8, 2.8, 0.35), glassMat);
    glassBand.position.set(0, 12.4, 3.05);
    const legGeo = new THREE.CylinderGeometry(0.42, 0.52, 9.6, 8);
    const legL = new THREE.Mesh(legGeo, slateMat);
    legL.position.set(-6.8, 4.8, 0);
    const legR = new THREE.Mesh(legGeo, slateMat);
    legR.position.set(6.8, 4.8, 0);
    mediaGroup.add(pod, glassBand, legL, legR);
    group.add(mediaGroup);

    // Distant lush park treeline ring
    const treeGeo = new THREE.ConeGeometry(4.8, 11, 7);
    const treeMat = new THREE.MeshStandardMaterial({ color: '#2D5A27', roughness: 0.92 });
    const trees = new THREE.InstancedMesh(treeGeo, treeMat, 28);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < 28; i++) {
      const a = (i / 28) * Math.PI * 2;
      const sc = 0.8 + ((i * 37) % 10) * 0.05;
      dummy.position.set(Math.sin(a) * 102, 5.0 * sc, -Math.cos(a) * 102);
      dummy.scale.set(sc, sc * 1.1, sc);
      dummy.updateMatrix();
      trees.setMatrixAt(i, dummy.matrix);
    }
    trees.instanceMatrix.needsUpdate = true;
    trees.computeBoundingSphere();
    group.add(trees);
  } else if (stadiumId === 'dubai') {
    // Dubai Ring Arena Night: Continuous glowing "Ring of Fire" halo roof + dual LED fascia (no corner poles!)
    ribbonColor = '#38BDF8';
    canopyColor = '#0A1324';
    midDeckColor = '#060E1C';
    boardAccentA = '#38BDF8';
    boardAccentB = '#78FF06';
    showCornerTowers = false;

    const ringGlowMat = new THREE.MeshBasicMaterial({ color: '#F0F9FF' });
    const ledRing = new THREE.Mesh(new THREE.TorusGeometry(73.2, 0.72, 10, 96), ringGlowMat);
    ledRing.rotation.x = Math.PI / 2;
    ledRing.position.y = 17.15;
    group.add(ledRing);

    const haloTex = registerTex(createHaloSpriteTexture('#38BDF8'));
    const outerRim = new THREE.Mesh(
      new THREE.TorusGeometry(73.5, 1.55, 8, 96),
      new THREE.MeshBasicMaterial({
        color: '#38BDF8',
        transparent: true,
        opacity: 0.28,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    outerRim.rotation.x = Math.PI / 2;
    outerRim.position.y = 17.0;
    group.add(outerRim);

    const ribbonTex = registerTex(
      createLedRibbonTexture('#38BDF8', '#78FF06', 'RING ARENA NIGHT')
    );
    const midRibbon = new THREE.Mesh(
      new THREE.CylinderGeometry(74.8, 74.8, 1.45, 64, 1, true),
      new THREE.MeshBasicMaterial({ map: ribbonTex, side: THREE.BackSide })
    );
    midRibbon.position.y = 8.95;
    group.add(midRibbon);

    // Subtle glowing roof light pods around the halo
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      const sp = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: haloTex,
          transparent: true,
          opacity: 0.42,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          fog: false,
        })
      );
      sp.position.set(Math.sin(a) * 72.5, 17.3, -Math.cos(a) * 72.5);
      sp.scale.set(16, 16, 1);
      group.add(sp);
    }

    addSkyline('#091326', '#38BDF8', 18, 128, 32, 303);
  } else if (stadiumId === 'capetown') {
    // Cape Town Table Mountain Oval: Iconic flat-top plateau bathed in golden sunset light
    ribbonColor = '#F59E0B';
    canopyColor = '#2C2424';
    midDeckColor = '#3F2D22';
    boardAccentA = '#F59E0B';
    boardAccentB = '#38BDF8';
    showCornerTowers = true;

    addMountainArc(148, '#4F3F4B', '#C97B55', 44, 34, true, 505);
    addMountainArc(124, '#3A3A33', '#7A5440', 18, 28, false, 606);

    const ribbonTex = registerTex(
      createLedRibbonTexture('#F59E0B', '#F97316', 'CAPE TOWN OVAL')
    );
    const ribbon = new THREE.Mesh(
      new THREE.CylinderGeometry(74.8, 74.8, 1.15, 64, 1, true),
      new THREE.MeshBasicMaterial({ map: ribbonTex, side: THREE.BackSide })
    );
    ribbon.position.y = 8.9;
    group.add(ribbon);
  } else {
    // Islamabad Margalla Ridge Ground: Layered rolling dusk hills + emerald/gold stadium fascia
    ribbonColor = '#10B981';
    canopyColor = '#14262E';
    midDeckColor = '#0A1E24';
    boardAccentA = '#78FF06';
    boardAccentB = '#10B981';
    showCornerTowers = true;

    addMountainArc(138, '#1B3438', '#2E5955', 34, 36, false, 808);
    addMountainArc(114, '#152A2C', '#1F423B', 19, 30, false, 909);

    const ribbonTex = registerTex(
      createLedRibbonTexture('#10B981', '#78FF06', 'MARGALLA RIDGE')
    );
    const ribbon = new THREE.Mesh(
      new THREE.CylinderGeometry(74.8, 74.8, 1.25, 64, 1, true),
      new THREE.MeshBasicMaterial({ map: ribbonTex, side: THREE.BackSide })
    );
    ribbon.position.y = 8.9;
    group.add(ribbon);
  }

  const dispose = () => {
    for (const tex of ownedTextures) {
      tex.dispose();
    }
    group.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.InstancedMesh) {
        obj.geometry.dispose();
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          m?.dispose();
        }
      } else if (obj instanceof THREE.Sprite) {
        obj.material.dispose();
      }
    });
  };

  return {
    group,
    ribbonColor,
    showCornerTowers,
    canopyColor,
    midDeckColor,
    boardAccentA,
    boardAccentB,
    dispose,
  };
}

export { createHaloSpriteTexture };
