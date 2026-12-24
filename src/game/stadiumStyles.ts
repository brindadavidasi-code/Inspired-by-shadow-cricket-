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

  // Helper: slim distant skyline towers / buildings behind horizon (2 instanced draw calls total)
  const addSkyline = (color: string, litWindowColor: string, count: number, baseR: number, maxH: number, seedInit: number) => {
    let seed = seedInit;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };
    const bMat = new THREE.MeshStandardMaterial({ color, roughness: 0.85, metalness: 0.15 });
    const wMat = new THREE.MeshBasicMaterial({ color: litWindowColor });
    const boxGeo = new THREE.BoxGeometry(1, 1, 1);
    const capGeo = new THREE.BoxGeometry(1, 1, 1);
    const inst = new THREE.InstancedMesh(boxGeo, bMat, count);
    const capCount = Math.ceil(count / 4);
    const caps = new THREE.InstancedMesh(capGeo, wMat, capCount);
    const dummy = new THREE.Object3D();
    let capIdx = 0;

    for (let i = 0; i < count; i++) {
      const angle = -Math.PI * 0.92 + (i / Math.max(1, count - 1)) * Math.PI * 1.84;
      const dist = baseR + rand() * 24;
      const w = 6 + rand() * 11;
      const d = 6 + rand() * 9;
      const h = 18 + rand() * maxH;
      dummy.position.set(Math.sin(angle) * dist, h * 0.5, -Math.cos(angle) * dist);
      dummy.rotation.set(0, angle, 0);
      dummy.scale.set(w, h, d);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);

      if (i % 4 === 0 && capIdx < capCount) {
        dummy.position.set(
          Math.sin(angle) * (dist - d * 0.48),
          h * 0.84,
          -Math.cos(angle) * (dist - d * 0.48)
        );
        dummy.rotation.set(0, angle, 0);
        dummy.scale.set(w * 0.72, 1.15, d * 0.2);
        dummy.updateMatrix();
        caps.setMatrixAt(capIdx++, dummy.matrix);
      }
    }
    inst.instanceMatrix.needsUpdate = true;
    inst.computeBoundingSphere();
    caps.count = capIdx;
    caps.instanceMatrix.needsUpdate = true;
    caps.computeBoundingSphere();
    group.add(inst, caps);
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
    // Wankhede Twilight: electric-blue & gold concourse LED fascia + glowing canopy rim + coastal skyline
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
      new THREE.CylinderGeometry(75.7, 75.7, 1.32, 64, 1, true),
      new THREE.MeshBasicMaterial({ map: ribbonTex, side: THREE.BackSide })
    );
    ribbon.position.y = 7.95;
    group.add(ribbon);

    // Subtle warm stadium under-canopy accent strip
    const underCanopyGlow = new THREE.Mesh(
      new THREE.TorusGeometry(73.7, 0.24, 6, 72),
      new THREE.MeshBasicMaterial({ color: '#38BDF8' })
    );
    underCanopyGlow.rotation.x = Math.PI / 2;
    underCanopyGlow.position.y = 20.55;
    group.add(underCanopyGlow);

    addSkyline('#14233C', '#FFD08A', 24, 118, 38, 101);
  } else if (stadiumId === 'london') {
    // Lord's Green: Victorian brick pavilion + rounded Media Centre pod above concourse + park treeline
    ribbonColor = '#1E3A5F';
    canopyColor = '#284536';
    midDeckColor = '#E8ECEF';
    boardAccentA = '#15803D';
    boardAccentB = '#F1F5F9';
    showCornerTowers = true;

    // Classic Victorian Pavilion elevated on the bowler-end promenade
    const pavGroup = new THREE.Group();
    pavGroup.position.set(-24, 7.2, -74.5);
    pavGroup.lookAt(0, 7.2, 0);

    const brickMat = new THREE.MeshStandardMaterial({ color: '#8C3126', roughness: 0.78 });
    const creamMat = new THREE.MeshStandardMaterial({ color: '#F5EFE2', roughness: 0.52 });
    const slateMat = new THREE.MeshStandardMaterial({ color: '#2F3B47', roughness: 0.62 });

    const body = new THREE.Mesh(new THREE.BoxGeometry(28, 11.2, 8.6), brickMat);
    body.position.y = 5.6;
    const lowerColonnade = new THREE.Mesh(new THREE.BoxGeometry(29.0, 1.0, 9.8), creamMat);
    lowerColonnade.position.y = 0.5;
    const balcony = new THREE.Mesh(new THREE.BoxGeometry(29.2, 1.1, 10.2), creamMat);
    balcony.position.y = 5.8;
    const cornice = new THREE.Mesh(new THREE.BoxGeometry(29.6, 0.9, 10.2), creamMat);
    cornice.position.y = 11.2;
    const roof = new THREE.Mesh(new THREE.BoxGeometry(28.8, 3.0, 8.4), slateMat);
    roof.position.y = 13.0;

    // Multi-window colonnade accents
    const winMat = new THREE.MeshStandardMaterial({ color: '#1E293B', roughness: 0.2, metalness: 0.6 });
    const winGeo = new THREE.BoxGeometry(1.8, 3.2, 0.25);
    for (let w = -10; w <= 10; w += 4) {
      const win = new THREE.Mesh(winGeo, winMat);
      win.position.set(w, 8.4, 4.35);
      pavGroup.add(win);
    }

    const turretGeo = new THREE.CylinderGeometry(1.1, 1.35, 6.0, 10);
    const turretL = new THREE.Mesh(turretGeo, creamMat);
    turretL.position.set(-12.2, 14.0, 1.8);
    const turretR = new THREE.Mesh(turretGeo, creamMat);
    turretR.position.set(12.2, 14.0, 1.8);
    const spireGeo = new THREE.ConeGeometry(1.32, 3.2, 10);
    const spireL = new THREE.Mesh(spireGeo, slateMat);
    spireL.position.set(-12.2, 18.4, 1.8);
    const spireR = new THREE.Mesh(spireGeo, slateMat);
    spireR.position.set(12.2, 18.4, 1.8);
    pavGroup.add(body, lowerColonnade, balcony, cornice, roof, turretL, turretR, spireL, spireR);
    group.add(pavGroup);

    // Iconic futuristic curved white Media Centre pod on the opposite side
    const mediaGroup = new THREE.Group();
    mediaGroup.position.set(24, 7.2, -74.5);
    mediaGroup.lookAt(0, 7.2, 0);
    const whitePodMat = new THREE.MeshStandardMaterial({
      color: '#F8FAFC',
      roughness: 0.24,
      metalness: 0.22,
    });
    const glassMat = new THREE.MeshStandardMaterial({
      color: '#1E3A5F',
      roughness: 0.14,
      metalness: 0.78,
    });
    // Rounded horizontal capsule pod hull
    const podHullGeo = new THREE.CylinderGeometry(3.2, 3.2, 15.5, 16);
    podHullGeo.rotateZ(Math.PI / 2);
    const podHull = new THREE.Mesh(podHullGeo, whitePodMat);
    podHull.position.y = 10.6;
    podHull.scale.set(1, 0.92, 1.15);

    const endCapGeo = new THREE.SphereGeometry(3.18, 14, 12);
    const capL = new THREE.Mesh(endCapGeo, whitePodMat);
    capL.position.set(-7.75, 10.6, 0);
    capL.scale.set(0.75, 0.92, 1.15);
    const capR = new THREE.Mesh(endCapGeo, whitePodMat);
    capR.position.set(7.75, 10.6, 0);
    capR.scale.set(0.75, 0.92, 1.15);

    const glassBand = new THREE.Mesh(new THREE.BoxGeometry(14.8, 2.7, 0.5), glassMat);
    glassBand.position.set(0, 10.7, 3.45);
    glassBand.rotation.x = -0.14;

    const legGeo = new THREE.CylinderGeometry(0.45, 0.6, 8.8, 8);
    const legL = new THREE.Mesh(legGeo, slateMat);
    legL.position.set(-5.8, 4.4, -0.4);
    const legR = new THREE.Mesh(legGeo, slateMat);
    legR.position.set(5.8, 4.4, -0.4);
    mediaGroup.add(podHull, capL, capR, glassBand, legL, legR);
    group.add(mediaGroup);

    // Distant lush park treeline ring with per-instance color variation
    const treeGeo = new THREE.ConeGeometry(4.8, 12, 7);
    const treeMat = new THREE.MeshStandardMaterial({ color: '#FFFFFF', roughness: 0.92 });
    const trees = new THREE.InstancedMesh(treeGeo, treeMat, 32);
    const dummy = new THREE.Object3D();
    const treeCols = ['#2D5A27', '#35692E', '#254C21', '#3E7334'].map((c) => new THREE.Color(c));
    for (let i = 0; i < 32; i++) {
      const a = (i / 32) * Math.PI * 2;
      const sc = 0.8 + ((i * 37) % 10) * 0.055;
      dummy.position.set(Math.sin(a) * 105, 5.4 * sc, -Math.cos(a) * 105);
      dummy.scale.set(sc, sc * 1.12, sc);
      dummy.updateMatrix();
      trees.setMatrixAt(i, dummy.matrix);
      trees.setColorAt(i, treeCols[i % treeCols.length]);
    }
    trees.instanceMatrix.needsUpdate = true;
    if (trees.instanceColor) trees.instanceColor.needsUpdate = true;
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
    const ledRing = new THREE.Mesh(new THREE.TorusGeometry(73.7, 0.72, 10, 96), ringGlowMat);
    ledRing.rotation.x = Math.PI / 2;
    ledRing.position.y = 20.65;
    group.add(ledRing);

    const haloTex = registerTex(createHaloSpriteTexture('#38BDF8'));
    const outerRim = new THREE.Mesh(
      new THREE.TorusGeometry(74.0, 1.55, 8, 96),
      new THREE.MeshBasicMaterial({
        color: '#38BDF8',
        transparent: true,
        opacity: 0.28,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    outerRim.rotation.x = Math.PI / 2;
    outerRim.position.y = 20.5;
    group.add(outerRim);

    const ribbonTex = registerTex(
      createLedRibbonTexture('#38BDF8', '#78FF06', 'RING ARENA NIGHT')
    );
    const midRibbon = new THREE.Mesh(
      new THREE.CylinderGeometry(75.7, 75.7, 1.38, 64, 1, true),
      new THREE.MeshBasicMaterial({ map: ribbonTex, side: THREE.BackSide })
    );
    midRibbon.position.y = 7.95;
    group.add(midRibbon);

    const upperRibbon = new THREE.Mesh(
      new THREE.CylinderGeometry(83.35, 83.35, 1.15, 64, 1, true),
      new THREE.MeshBasicMaterial({ map: ribbonTex, side: THREE.BackSide })
    );
    upperRibbon.position.y = 13.22;
    group.add(upperRibbon);

    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      const sp = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: haloTex,
          transparent: true,
          opacity: 0.40,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          fog: false,
        })
      );
      sp.position.set(Math.sin(a) * 73.2, 20.8, -Math.cos(a) * 73.2);
      sp.scale.set(16, 16, 1);
      group.add(sp);
    }

    addSkyline('#091326', '#38BDF8', 20, 128, 34, 303);
  } else if (stadiumId === 'capetown') {
    // Cape Town Table Mountain Oval: Iconic flat-top plateau bathed in golden sunset light
    ribbonColor = '#F59E0B';
    canopyColor = '#2C2424';
    midDeckColor = '#3F2D22';
    boardAccentA = '#F59E0B';
    boardAccentB = '#38BDF8';
    showCornerTowers = true;

    addMountainArc(148, '#4F3F4B', '#C97B55', 46, 36, true, 505);
    addMountainArc(124, '#3A3A33', '#7A5440', 21, 30, false, 606);

    const ribbonTex = registerTex(
      createLedRibbonTexture('#F59E0B', '#F97316', 'CAPE TOWN OVAL')
    );
    const ribbon = new THREE.Mesh(
      new THREE.CylinderGeometry(75.7, 75.7, 1.24, 64, 1, true),
      new THREE.MeshBasicMaterial({ map: ribbonTex, side: THREE.BackSide })
    );
    ribbon.position.y = 7.95;
    group.add(ribbon);
  } else {
    // Islamabad Margalla Ridge Ground: Layered rolling dusk hills + emerald/gold stadium fascia
    ribbonColor = '#10B981';
    canopyColor = '#14262E';
    midDeckColor = '#0A1E24';
    boardAccentA = '#78FF06';
    boardAccentB = '#10B981';
    showCornerTowers = true;

    addMountainArc(138, '#1B3438', '#2E5955', 36, 36, false, 808);
    addMountainArc(114, '#152A2C', '#1F423B', 20, 30, false, 909);

    const ribbonTex = registerTex(
      createLedRibbonTexture('#10B981', '#78FF06', 'MARGALLA RIDGE')
    );
    const ribbon = new THREE.Mesh(
      new THREE.CylinderGeometry(75.7, 75.7, 1.28, 64, 1, true),
      new THREE.MeshBasicMaterial({ map: ribbonTex, side: THREE.BackSide })
    );
    ribbon.position.y = 7.95;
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
