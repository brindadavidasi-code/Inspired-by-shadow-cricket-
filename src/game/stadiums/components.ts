import * as THREE from 'three';
import type { CrowdUniformHandle } from './types';

/**
 * Reusable geometry, texture, and composite-prop helpers shared across all 5
 * individual real-world stadium builders. Every venue assembles its own distinct
 * bowl geometry, roof structure, landmarks, lighting towers, boundary design,
 * and surrounding landscape from these primitives.
 */

export interface ResourceTracker {
  trackTex: <T extends THREE.Texture>(t: T) => T;
  trackGeo: <T extends THREE.BufferGeometry>(g: T) => T;
  trackMat: <T extends THREE.Material>(m: T) => T;
  getTextureCount: () => number;
  disposeAll: () => void;
}

export function createResourceTracker(): ResourceTracker {
  const textures = new Set<THREE.Texture>();
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();

  return {
    trackTex: (t) => {
      textures.add(t);
      return t;
    },
    trackGeo: (g) => {
      geometries.add(g);
      return g;
    },
    trackMat: (m) => {
      materials.add(m);
      return m;
    },
    getTextureCount: () => textures.size,
    disposeAll: () => {
      textures.forEach((t) => t.dispose());
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
      textures.clear();
      geometries.clear();
      materials.clear();
    },
  };
}

/**
 * Builds an angular-sector stepped surface by revolving a 2D (radius, y) polyline
 * across [thetaStart, thetaStart + thetaLen], with inward-facing normals and crisp UVs.
 * theta = 0 lies at -Z (bowler end), +PI/2 at +X, -PI/2 at -X, PI at +Z (striker end).
 */
export function createSectorStripGeometry(
  thetaStart: number,
  thetaLen: number,
  radialSegs: number,
  profile: Array<[number, number]>,
  uvRepeatU = 1,
  uvRepeatV = 1
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const ringCount = radialSegs + 1;
  const profCount = profile.length;

  for (let p = 0; p < profCount; p++) {
    const [r, y] = profile[p];
    const v = (p / Math.max(1, profCount - 1)) * uvRepeatV;
    for (let s = 0; s < ringCount; s++) {
      const frac = s / radialSegs;
      const theta = thetaStart + frac * thetaLen;
      positions.push(Math.sin(theta) * r, y, -Math.cos(theta) * r);
      uvs.push(frac * uvRepeatU, v);
    }
  }

  for (let p = 0; p < profCount - 1; p++) {
    for (let s = 0; s < radialSegs; s++) {
      const a = p * ringCount + s;
      const b = a + 1;
      const c = (p + 1) * ringCount + s;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a scalloped tensile roof sector with sinusoidal inner-edge peaks & dips
 * (authentic PTFE membrane / fabric wave silhouette).
 */
export function createScallopedCanopyGeometry(
  thetaStart: number,
  thetaLen: number,
  radialSegs: number,
  rInner: number,
  rOuter: number,
  yInner: number,
  yOuter: number,
  waveCount: number,
  waveAmpY: number,
  waveAmpR = 0
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const rSteps = 3; // inner, mid-curve, outer
  const ringCount = radialSegs + 1;

  for (let p = 0; p < rSteps; p++) {
    const tR = p / (rSteps - 1);
    for (let s = 0; s < ringCount; s++) {
      const frac = s / radialSegs;
      const theta = thetaStart + frac * thetaLen;
      const wave = Math.sin(frac * Math.PI * 2 * waveCount);
      const rMod = rInner + (rOuter - rInner) * tR + (1 - tR) * wave * waveAmpR;
      const yArch = tR === 0.5 ? 0.85 : 0;
      const yMod = yInner + (yOuter - yInner) * tR + yArch + (1 - tR * 0.55) * wave * waveAmpY;
      positions.push(Math.sin(theta) * rMod, yMod, -Math.cos(theta) * rMod);
      uvs.push(frac * Math.max(1, waveCount * 0.5), tR);
    }
  }

  for (let p = 0; p < rSteps - 1; p++) {
    for (let s = 0; s < radialSegs; s++) {
      const a = p * ringCount + s;
      const b = a + 1;
      const c = (p + 1) * ringCount + s;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Low-poly (~12 triangles) merged spectator silhouette (torso + head) anchored at y=0.
 */
export function createSpectatorGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const indices: number[] = [];
  let vOff = 0;

  const pushBox = (w: number, h: number, d: number, oy: number) => {
    const hw = w * 0.5;
    const hd = d * 0.5;
    const y0 = oy;
    const y1 = oy + h;
    positions.push(
      // Front (+Z)
      -hw, y0, hd, hw, y0, hd, hw, y1, hd, -hw, y1, hd,
      // Back (-Z)
      hw, y0, -hd, -hw, y0, -hd, -hw, y1, -hd, hw, y1, -hd,
      // Left (-X)
      -hw, y0, -hd, -hw, y0, hd, -hw, y1, hd, -hw, y1, -hd,
      // Right (+X)
      hw, y0, hd, hw, y0, -hd, hw, y1, -hd, hw, y1, hd,
      // Top (+Y)
      -hw, y1, hd, hw, y1, hd, hw, y1, -hd, -hw, y1, -hd
    );
    for (let f = 0; f < 5; f++) {
      const b = vOff + f * 4;
      indices.push(b, b + 1, b + 2, b, b + 2, b + 3);
    }
    vOff += 20;
  };

  pushBox(0.46, 0.56, 0.24, 0.0);
  pushBox(0.24, 0.25, 0.24, 0.58);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

export interface CrowdBand {
  thetaStart: number;
  thetaLen: number;
  rows: Array<[number, number]>; // [radius, y]
  weight?: number;
}

/**
 * Instanced GPU-animated crowd strictly distributed across the venue's actual
 * seating arcs and grass banks (zero floating spectators in empty park gaps!).
 */
export function createInstancedCrowdFromBands(
  bands: CrowdBand[],
  totalCount: number,
  paletteHexes: string[],
  tracker: ResourceTracker,
  seedInit = 8821
): { mesh: THREE.InstancedMesh; uniforms: CrowdUniformHandle; count: number } {
  const uniforms: CrowdUniformHandle = {
    uCrowdTime: { value: 0 },
    uCrowdExcite: { value: 0.08 },
  };
  const geo = tracker.trackGeo(createSpectatorGeometry());
  const mat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      color: '#FFFFFF',
      roughness: 0.78,
      metalness: 0.02,
      envMapIntensity: 0.25,
    })
  );
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uCrowdTime = uniforms.uCrowdTime;
    shader.uniforms.uCrowdExcite = uniforms.uCrowdExcite;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         uniform float uCrowdTime;
         uniform float uCrowdExcite;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         #ifdef USE_INSTANCING
           float instPhase = instanceMatrix[3][0] * 0.17 + instanceMatrix[3][2] * 0.13;
           float wave = sin(uCrowdTime * (2.6 + uCrowdExcite * 4.2) + instPhase);
           float hop = max(0.0, wave) * (0.03 + uCrowdExcite * 0.22) * clamp(position.y, 0.0, 1.0);
           transformed.y += hop;
           transformed.x += cos(uCrowdTime * 1.9 + instPhase) * 0.02 * position.y;
         #endif`
      );
  };

  const inst = new THREE.InstancedMesh(geo, mat, totalCount);
  const palette = paletteHexes.map((hex) => new THREE.Color(hex));
  const dummy = new THREE.Object3D();

  let seed = seedInit;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  const weights = bands.map((b) => (b.weight ?? 1) * Math.max(0.05, b.thetaLen) * b.rows.length);
  const totalW = weights.reduce((a, b) => a + b, 0) || 1;
  const pickBand = (u: number): CrowdBand => {
    let acc = 0;
    for (let i = 0; i < bands.length; i++) {
      acc += weights[i] / totalW;
      if (u <= acc) return bands[i];
    }
    return bands[bands.length - 1];
  };

  for (let i = 0; i < totalCount; i++) {
    const band = pickBand(rand());
    const row = band.rows[Math.floor(rand() * band.rows.length)];
    const theta = band.thetaStart + rand() * band.thetaLen;
    const rad = row[0] + (rand() - 0.5) * 0.45;
    const sc = 0.88 + rand() * 0.24;
    dummy.position.set(Math.sin(theta) * rad, row[1], -Math.cos(theta) * rad);
    dummy.rotation.set(0, -theta + (rand() - 0.5) * 0.24, 0);
    dummy.scale.set(sc, sc, sc);
    dummy.updateMatrix();
    inst.setMatrixAt(i, dummy.matrix);
    inst.setColorAt(i, palette[Math.floor(rand() * palette.length)]);
  }
  inst.instanceMatrix.needsUpdate = true;
  if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
  inst.computeBoundingSphere();

  return { mesh: inst, uniforms, count: totalCount };
}

/**
 * Shared procedural texture builders for distinct architectural materials.
 */
export function createCrowdAtlasTexture(
  maxAniso: number,
  seatBaseHex: string,
  shirtPalette: string[],
  rows = 28,
  aisleColor = '#1E293B',
  railColor = '#F59E0B',
  seedInit = 9001
): THREE.CanvasTexture {
  const w = 1024;
  const h = 512;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;

  const base = new THREE.Color(seatBaseHex);
  const darker = base.clone().multiplyScalar(0.68);
  const lighter = base.clone().multiplyScalar(1.16);
  const tierColors = [
    `#${base.getHexString()}`,
    `#${darker.getHexString()}`,
    `#${lighter.getHexString()}`,
  ];

  ctx.fillStyle = `#${darker.clone().multiplyScalar(0.65).getHexString()}`;
  ctx.fillRect(0, 0, w, h);

  const rowH = h / rows;
  for (let row = 0; row < rows; row++) {
    ctx.fillStyle = tierColors[row % tierColors.length];
    ctx.fillRect(0, row * rowH, w, rowH - 2);
    ctx.fillStyle = 'rgba(5,9,18,0.52)';
    ctx.fillRect(0, (row + 1) * rowH - 2, w, 2);
  }

  let seed = seedInit;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let row = 0; row < rows; row++) {
    for (let x = 3; x < w; x += 5) {
      if (x % 128 < 12) continue;
      if (rand() < 0.2) continue;
      const sx = x + (rand() - 0.5) * 1.4;
      const sy = row * rowH + 2.5 + rand() * 2;
      ctx.fillStyle = shirtPalette[Math.floor(rand() * shirtPalette.length)];
      ctx.globalAlpha = 0.44 + rand() * 0.44;
      ctx.fillRect(sx, sy, 3.2, Math.max(4, rowH * 0.36));
      ctx.fillStyle = '#B98D72';
      ctx.globalAlpha = 0.48 + rand() * 0.3;
      ctx.fillRect(sx + 0.6, sy - 2.2, 2.0, 2.2);
    }
  }
  ctx.globalAlpha = 1;

  for (let x = 0; x < w; x += 128) {
    ctx.fillStyle = aisleColor;
    ctx.fillRect(x, 0, 10, h);
    ctx.fillStyle = railColor;
    ctx.fillRect(x + 4, 0, 2, h);
  }

  const shade = ctx.createLinearGradient(0, 0, 0, h);
  shade.addColorStop(0, 'rgba(6,10,18,0.48)');
  shade.addColorStop(0.2, 'rgba(6,10,18,0.06)');
  shade.addColorStop(0.84, 'rgba(6,10,18,0.06)');
  shade.addColorStop(1, 'rgba(6,10,18,0.42)');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, w, h);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = maxAniso;
  tex.needsUpdate = true;
  return tex;
}

export function createBrickTexture(maxAniso: number, baseHex = '#8C3126'): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#C9BFA9'; // mortar
  ctx.fillRect(0, 0, 256, 256);

  const base = new THREE.Color(baseHex);
  let seed = 4111;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  const bh = 16;
  const bw = 32;
  for (let y = 0; y < 256; y += bh) {
    const off = (Math.floor(y / bh) % 2) * (bw * 0.5);
    for (let x = -bw; x < 256 + bw; x += bw) {
      const shade = 0.85 + rand() * 0.3;
      const col = base.clone().multiplyScalar(shade);
      ctx.fillStyle = `#${col.getHexString()}`;
      ctx.fillRect(x + off + 1, y + 1, bw - 2, bh - 2);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 2);
  tex.anisotropy = maxAniso;
  tex.needsUpdate = true;
  return tex;
}

export function createMembraneTexture(maxAniso: number, tintHex = '#F4F7FB', seamHex = '#CBD5E1'): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = tintHex;
  ctx.fillRect(0, 0, 256, 256);
  // Subtle PTFE cable ribs & panels
  ctx.strokeStyle = seamHex;
  ctx.lineWidth = 3;
  for (let x = 0; x <= 256; x += 64) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, 256);
    ctx.stroke();
  }
  ctx.lineWidth = 1.5;
  ctx.globalAlpha = 0.45;
  for (let y = 32; y < 256; y += 32) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(256, y);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = maxAniso;
  tex.needsUpdate = true;
  return tex;
}

export function createGlassFacadeTexture(maxAniso: number, baseHex = '#0D1F38', litHex = '#38BDF8'): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, 512, 128);

  //Mullions & warm/cool backlit luxury box interior strips
  let seed = 6613;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let x = 0; x < 512; x += 32) {
    const lit = rand();
    if (lit > 0.32) {
      ctx.fillStyle = lit > 0.68 ? 'rgba(255,232,188,0.34)' : litHex;
      ctx.globalAlpha = lit > 0.68 ? 0.55 : 0.24;
      ctx.fillRect(x + 3, 18, 26, 90);
      ctx.globalAlpha = 1;
    }
    ctx.fillStyle = 'rgba(226,232,240,0.22)';
    ctx.fillRect(x, 0, 2, 128);
  }
  ctx.fillStyle = 'rgba(15,23,42,0.55)';
  ctx.fillRect(0, 0, 512, 14);
  ctx.fillRect(0, 112, 512, 16);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.repeat.set(8, 1);
  tex.anisotropy = maxAniso;
  tex.needsUpdate = true;
  return tex;
}

export function createLedRibbonTexture(
  primary: string,
  secondary: string,
  text: string,
  bgHex = '#07101E',
  repeatX = 6
): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = bgHex;
  ctx.fillRect(0, 0, 1024, 64);

  const grad = ctx.createLinearGradient(0, 0, 1024, 0);
  grad.addColorStop(0, primary);
  grad.addColorStop(0.5, secondary);
  grad.addColorStop(1, primary);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 4, 1024, 7);
  ctx.fillRect(0, 53, 1024, 7);

  ctx.fillStyle = '#F8FAFC';
  ctx.font = 'bold 25px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let i = 0; i < 4; i++) {
    ctx.fillText(text, i * 256 + 128, 32);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, 1);
  tex.needsUpdate = true;
  return tex;
}

export function createVenueBoardTexture(
  labels: string[],
  bgA: string,
  bgB: string,
  accentA: string,
  accentB: string,
  textHex: string,
  maxAniso: number
): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  const segW = 1024 / labels.length;
  labels.forEach((lbl, i) => {
    const x0 = i * segW;
    ctx.fillStyle = i % 2 === 0 ? bgA : bgB;
    ctx.fillRect(x0, 0, segW, 128);
    ctx.fillStyle = i % 2 === 0 ? accentA : accentB;
    ctx.fillRect(x0, 0, segW, 10);
    ctx.fillRect(x0, 118, segW, 10);
    ctx.fillStyle = 'rgba(255,255,255,0.14)';
    ctx.fillRect(x0, 10, 2, 108);
    ctx.fillStyle = textHex;
    ctx.font = '800 20px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(lbl, x0 + segW / 2, 64);
  });
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.anisotropy = maxAniso;
  tex.needsUpdate = true;
  return tex;
}

export function createHaloSpriteTexture(hexColor: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  const col = new THREE.Color(hexColor);
  const r = Math.round(col.r * 255);
  const g = Math.round(col.g * 255);
  const b = Math.round(col.b * 255);

  const grad = ctx.createRadialGradient(64, 64, 4, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255,255,255,0.95)');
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

export function createFloodLedTexture(cols = 6, rows = 3): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#1E293B';
  ctx.fillRect(0, 0, 256, 128);

  const padX = 14;
  const padY = 12;
  const cellW = (256 - padX * 2) / cols;
  const cellH = (128 - padY * 2) / rows;
  for (let r = 0; r < rows; r++) {
    for (let col = 0; col < cols; col++) {
      const cx = padX + col * cellW + cellW * 0.5;
      const cy = padY + r * cellH + cellH * 0.5;
      const rad = Math.min(cellW, cellH) * 0.36;
      const g = ctx.createRadialGradient(cx, cy, 1, cx, cy, rad);
      g.addColorStop(0, '#FFFFFF');
      g.addColorStop(0.55, '#FFF8DF');
      g.addColorStop(1, '#CBD5E1');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, cy, rad, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function createSightscreenTexture(maxAniso: number, baseHex = '#EFF3F8'): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, 512, 256);

  for (let y = 0; y < 256; y += 8) {
    ctx.fillStyle = y % 16 === 0 ? 'rgba(148,163,184,0.16)' : 'rgba(255,255,255,0.22)';
    ctx.fillRect(0, y, 512, 2);
  }
  ctx.fillStyle = 'rgba(100,116,139,0.22)';
  for (let x = 128; x < 512; x += 128) {
    ctx.fillRect(x - 1, 0, 2, 256);
  }
  ctx.strokeStyle = 'rgba(30,41,59,0.28)';
  ctx.lineWidth = 8;
  ctx.strokeRect(4, 4, 504, 248);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Venue-styled sightscreen behind the bowler (z = -56.5, safely outside play).
 */
export function createSightscreenAssembly(
  tracker: ResourceTracker,
  maxAniso: number,
  frameHex: string,
  headerHex: string,
  classicTimber = false
): THREE.Group {
  const sightTex = tracker.trackTex(createSightscreenTexture(maxAniso, classicTimber ? '#F7F5EE' : '#EFF3F8'));
  const g = new THREE.Group();
  g.position.set(0, 0, -56.5);

  const frameMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      color: frameHex,
      roughness: classicTimber ? 0.72 : 0.42,
      metalness: classicTimber ? 0.08 : 0.52,
    })
  );
  const headerMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({ color: headerHex, roughness: 0.45, metalness: 0.25 })
  );
  const faceMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({ map: sightTex, roughness: 0.74, metalness: 0.02 })
  );

  const base = new THREE.Mesh(tracker.trackGeo(new THREE.BoxGeometry(12.2, 0.36, 1.4)), frameMat);
  base.position.y = 0.18;
  const frame = new THREE.Mesh(tracker.trackGeo(new THREE.BoxGeometry(11.8, 5.4, 0.48)), frameMat);
  frame.position.y = 2.95;
  const header = new THREE.Mesh(tracker.trackGeo(new THREE.BoxGeometry(12.0, 0.42, 0.58)), headerMat);
  header.position.y = 5.75;

  const strutGeo = tracker.trackGeo(new THREE.BoxGeometry(0.28, 5.2, 0.36));
  const strutL = new THREE.Mesh(strutGeo, frameMat);
  strutL.position.set(-5.7, 2.7, -0.45);
  strutL.rotation.x = 0.18;
  const strutR = new THREE.Mesh(strutGeo, frameMat);
  strutR.position.set(5.7, 2.7, -0.45);
  strutR.rotation.x = 0.18;

  const face = new THREE.Mesh(tracker.trackGeo(new THREE.PlaneGeometry(11.1, 4.9)), faceMat);
  face.position.set(0, 2.95, 0.25);

  g.add(base, frame, header, strutL, strutR, face);
  return g;
}

/**
 * Shared boundary rope + venue-styled instanced boundary cushions (1 draw call).
 */
export function createBoundaryPerimeter(
  tracker: ResourceTracker,
  ropeRadius: number,
  colorA: string,
  colorB: string,
  cushionCount = 48,
  ropeColor = '#F1F5F9',
  triangular = true
): THREE.Group {
  const g = new THREE.Group();
  const rope = new THREE.Mesh(
    tracker.trackGeo(new THREE.TorusGeometry(ropeRadius, 0.085, 8, 96)),
    tracker.trackMat(new THREE.MeshStandardMaterial({ color: ropeColor, roughness: 0.62 }))
  );
  rope.rotation.x = Math.PI / 2;
  rope.position.y = 0.075;
  g.add(rope);

  const geo = triangular
    ? tracker.trackGeo(new THREE.CylinderGeometry(0.18, 0.26, 2.35, 3, 1).rotateZ(Math.PI / 2))
    : tracker.trackGeo(new THREE.BoxGeometry(2.55, 0.36, 0.38));

  const mat = tracker.trackMat(
    new THREE.MeshStandardMaterial({ color: '#FFFFFF', roughness: 0.52, metalness: 0.08 })
  );
  const cushions = new THREE.InstancedMesh(geo, mat, cushionCount);
  const dummy = new THREE.Object3D();
  const colA = new THREE.Color(colorA);
  const colB = new THREE.Color(colorB);
  for (let i = 0; i < cushionCount; i++) {
    const a = (i / cushionCount) * Math.PI * 2;
    dummy.position.set(Math.sin(a) * (ropeRadius + 0.35), triangular ? 0.14 : 0.18, -Math.cos(a) * (ropeRadius + 0.35));
    dummy.rotation.set(0, -a, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    cushions.setMatrixAt(i, dummy.matrix);
    cushions.setColorAt(i, i % 2 === 0 ? colA : colB);
  }
  cushions.instanceMatrix.needsUpdate = true;
  if (cushions.instanceColor) cushions.instanceColor.needsUpdate = true;
  cushions.computeBoundingSphere();
  g.add(cushions);

  return g;
}

export type MastStyle = 'monopole' | 'curved_lords' | 'lattice_classic' | 'hex_modern';

export function createFloodlightMast(
  x: number,
  z: number,
  height: number,
  style: MastStyle,
  glowMat: THREE.MeshBasicMaterial,
  haloTex: THREE.CanvasTexture,
  ledTex: THREE.Texture,
  tracker: ResourceTracker,
  haloSpritesOut: THREE.Sprite[],
  haloOpacity: number,
  towerHex = '#64748B',
  headHex = '#1E293B',
  headScale = 1
): THREE.Group {
  const tower = new THREE.Group();
  tower.position.set(x, 0, z);
  tower.lookAt(0, 0, 0);

  const concreteMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.88, metalness: 0.08 })
  );
  const steelMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({ color: towerHex, metalness: 0.72, roughness: 0.34 })
  );
  const darkMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({ color: headHex, metalness: 0.62, roughness: 0.44 })
  );

  // Concrete plinth anchored at y = 0
  const plinth = new THREE.Mesh(
    tracker.trackGeo(new THREE.CylinderGeometry(1.35, 1.75, 2.2, style === 'hex_modern' ? 6 : 8)),
    concreteMat
  );
  plinth.position.y = 1.1;
  tower.add(plinth);

  const segs = style === 'hex_modern' ? 6 : style === 'lattice_classic' ? 4 : 10;

  if (style === 'curved_lords') {
    // Sleek swan-neck tapered white/silver Lord's mast
    const lowerPole = new THREE.Mesh(
      tracker.trackGeo(new THREE.CylinderGeometry(0.55, 0.95, height * 0.68, segs)),
      steelMat
    );
    lowerPole.position.y = height * 0.34 + 1.0;
    const upperNeck = new THREE.Mesh(
      tracker.trackGeo(new THREE.CylinderGeometry(0.36, 0.55, height * 0.32, segs)),
      steelMat
    );
    upperNeck.position.set(0, height * 0.80 + 1.0, 1.9);
    upperNeck.rotation.x = 0.28;
    tower.add(lowerPole, upperNeck);
  } else if (style === 'lattice_classic') {
    // Open twin-leg steel truss frame (classic Newlands/traditional cricket pylon)
    const legGeo = tracker.trackGeo(new THREE.BoxGeometry(0.55, height, 0.55));
    const legL = new THREE.Mesh(legGeo, steelMat);
    legL.position.set(-1.3, height * 0.5, 0);
    legL.rotation.z = -0.04;
    const legR = new THREE.Mesh(legGeo, steelMat);
    legR.position.set(1.3, height * 0.5, 0);
    legR.rotation.z = 0.04;
    tower.add(legL, legR);

    const rungGeo = tracker.trackGeo(new THREE.BoxGeometry(2.8, 0.35, 0.42));
    for (let ry = 8; ry < height - 2; ry += 7) {
      const rung = new THREE.Mesh(rungGeo, darkMat);
      rung.position.y = ry;
      const frac = ry / height;
      rung.scale.x = 1 - frac * 0.45;
      tower.add(rung);
    }
  } else {
    // Tapered steel monopole or hexagonal PCB-style pylon
    const pole = new THREE.Mesh(
      tracker.trackGeo(new THREE.CylinderGeometry(0.42, 1.06, height, segs)),
      steelMat
    );
    pole.position.y = height * 0.5 + 1.0;
    tower.add(pole);

    const collarGeo = tracker.trackGeo(new THREE.CylinderGeometry(1.0, 1.0, 0.42, segs));
    for (const frac of [0.35, 0.65, 0.88]) {
      const collar = new THREE.Mesh(collarGeo, darkMat);
      collar.position.y = height * frac;
      const sc = 0.96 - frac * 0.42;
      collar.scale.set(sc, 1, sc);
      tower.add(collar);
    }
  }

  const headY = height + 0.4;
  const headZ = style === 'curved_lords' ? 3.4 : 0.7;

  // Y-struts supporting luminaire head
  const strutGeo = tracker.trackGeo(new THREE.BoxGeometry(0.45, 3.6, 0.5));
  const strutL = new THREE.Mesh(strutGeo, darkMat);
  strutL.position.set(-1.35 * headScale, headY - 2.1, headZ - 0.25);
  strutL.rotation.z = -0.34;
  const strutR = new THREE.Mesh(strutGeo, darkMat);
  strutR.position.set(1.35 * headScale, headY - 2.1, headZ - 0.25);
  strutR.rotation.z = 0.34;
  tower.add(strutL, strutR);

  const headW = (style === 'curved_lords' ? 7.8 : style === 'hex_modern' ? 8.6 : 10.6) * headScale;
  const headH = (style === 'curved_lords' ? 4.8 : style === 'hex_modern' ? 6.2 : 5.8) * headScale;

  const head = new THREE.Mesh(
    tracker.trackGeo(new THREE.BoxGeometry(headW, headH, 1.3)),
    darkMat
  );
  head.position.set(0, headY, headZ);
  head.rotation.x = 0.30;
  tower.add(head);

  const visor = new THREE.Mesh(
    tracker.trackGeo(new THREE.BoxGeometry(headW + 0.3, 0.28, 1.95)),
    steelMat
  );
  visor.position.set(0, headY + headH * 0.49, headZ + 0.55);
  visor.rotation.x = 0.35;
  tower.add(visor);

  const panelMat = tracker.trackMat(
    new THREE.MeshBasicMaterial({ map: ledTex, color: glowMat.color })
  );
  const panel = new THREE.Mesh(
    tracker.trackGeo(new THREE.PlaneGeometry(headW * 0.88, headH * 0.82)),
    panelMat
  );
  panel.position.set(0, headY, headZ + 0.7);
  panel.rotation.x = 0.30;
  tower.add(panel);

  const halo = new THREE.Sprite(
    tracker.trackMat(
      new THREE.SpriteMaterial({
        map: haloTex,
        transparent: true,
        opacity: haloOpacity,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      })
    )
  );
  halo.position.set(0, headY, headZ + 2.0);
  halo.scale.set(22 * headScale, 17 * headScale, 1);
  tower.add(halo);
  haloSpritesOut.push(halo);

  return tower;
}

/**
 * Instanced distant city skyline + lit rooftop window bands (2 draw calls total).
 */
export function createSkylineInstanced(
  tracker: ResourceTracker,
  buildingColor: string,
  litColor: string,
  count: number,
  baseR: number,
  minH: number,
  maxH: number,
  spanRad: number,
  seedInit: number,
  centerTheta = 0
): THREE.Group {
  const g = new THREE.Group();
  let seed = seedInit;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  const bMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({ color: buildingColor, roughness: 0.78, metalness: 0.25 })
  );
  const wMat = tracker.trackMat(new THREE.MeshBasicMaterial({ color: litColor }));
  const boxGeo = tracker.trackGeo(new THREE.BoxGeometry(1, 1, 1));
  const inst = new THREE.InstancedMesh(boxGeo, bMat, count);
  const capCount = Math.ceil(count / 3);
  const caps = new THREE.InstancedMesh(boxGeo, wMat, capCount);
  const dummy = new THREE.Object3D();
  let capIdx = 0;

  for (let i = 0; i < count; i++) {
    const angle = centerTheta - spanRad * 0.5 + (i / Math.max(1, count - 1)) * spanRad;
    const dist = baseR + rand() * 26;
    const w = 6 + rand() * 12;
    const d = 6 + rand() * 10;
    const h = minH + rand() * (maxH - minH);
    dummy.position.set(Math.sin(angle) * dist, h * 0.5, -Math.cos(angle) * dist);
    dummy.rotation.set(0, angle, 0);
    dummy.scale.set(w, h, d);
    dummy.updateMatrix();
    inst.setMatrixAt(i, dummy.matrix);

    if (i % 3 === 0 && capIdx < capCount) {
      dummy.position.set(
        Math.sin(angle) * (dist - d * 0.49),
        h * 0.86,
        -Math.cos(angle) * (dist - d * 0.49)
      );
      dummy.rotation.set(0, angle, 0);
      dummy.scale.set(w * 0.74, 1.35, 0.35);
      dummy.updateMatrix();
      caps.setMatrixAt(capIdx++, dummy.matrix);
    }
  }
  inst.instanceMatrix.needsUpdate = true;
  inst.computeBoundingSphere();
  caps.count = capIdx;
  caps.instanceMatrix.needsUpdate = true;
  caps.computeBoundingSphere();
  g.add(inst, caps);
  return g;
}

/**
 * Natural layered mountain or flat-topped granite plateau wrapping a horizon arc.
 */
export function createMountainArc(
  tracker: ResourceTracker,
  radius: number,
  baseColor: string,
  ridgeColor: string,
  peakHeight: number,
  segments: number,
  spanAngle: number,
  flatTop = false,
  seedInit = 77,
  centerTheta = 0
): THREE.Mesh {
  let seed = seedInit;
  const rand = () => {
    seed = (seed * 48271) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  const mat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      color: baseColor,
      emissive: ridgeColor,
      emissiveIntensity: 0.16,
      roughness: 0.96,
      metalness: 0.0,
      flatShading: true,
    })
  );
  const positions: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= segments; i++) {
    const frac = i / segments;
    const angle = centerTheta - spanAngle * 0.5 + frac * spanAngle;
    const edgeFade = Math.sin(frac * Math.PI);
    let h = peakHeight * edgeFade;
    if (flatTop) {
      const inPlateau = frac > 0.23 && frac < 0.77;
      h = inPlateau
        ? peakHeight * (0.95 + Math.sin(frac * 28) * 0.024)
        : peakHeight * Math.pow(Math.max(0.06, edgeFade), 1.38) * (0.58 + rand() * 0.2);
    } else {
      h *= 0.58 + 0.36 * Math.sin(frac * Math.PI * 4.8) + rand() * 0.22;
    }

    const x = Math.sin(angle) * radius;
    const z = -Math.cos(angle) * radius;
    positions.push(x, 0, z);
    positions.push(x * 1.07, Math.max(0.8, h), z * 1.07);
    if (i < segments) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, b, c, b, d, c);
    }
  }

  const geo = tracker.trackGeo(new THREE.BufferGeometry());
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  return mesh;
}

/**
 * Instanced composite broadleaf Oak trees (2 draw calls: trunks + rounded leafy crowns).
 */
export function createOakTreesInstanced(
  tracker: ResourceTracker,
  placements: Array<{ x: number; z: number; scale: number }>,
  leafColors = ['#2E5C26', '#3A6F2E', '#254C20', '#487A34']
): THREE.Group {
  const g = new THREE.Group();
  const count = placements.length;
  if (count === 0) return g;

  const trunkGeo = tracker.trackGeo(new THREE.CylinderGeometry(0.45, 0.72, 5.2, 7));
  const trunkMat = tracker.trackMat(new THREE.MeshStandardMaterial({ color: '#4B3621', roughness: 0.94 }));
  const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, count);

  const crownGeo = tracker.trackGeo(new THREE.IcosahedronGeometry(4.4, 1));
  const crownMat = tracker.trackMat(new THREE.MeshStandardMaterial({ color: '#FFFFFF', roughness: 0.9 }));
  const crowns = new THREE.InstancedMesh(crownGeo, crownMat, count);

  const dummy = new THREE.Object3D();
  const cols = leafColors.map((h) => new THREE.Color(h));

  for (let i = 0; i < count; i++) {
    const p = placements[i];
    dummy.position.set(p.x, 2.6 * p.scale, p.z);
    dummy.rotation.set(0, i * 1.1, 0);
    dummy.scale.set(p.scale, p.scale, p.scale);
    dummy.updateMatrix();
    trunks.setMatrixAt(i, dummy.matrix);

    dummy.position.set(p.x, 6.8 * p.scale, p.z);
    dummy.rotation.set(0, i * 1.7, 0);
    dummy.scale.set(p.scale * 1.18, p.scale * 0.88, p.scale * 1.12);
    dummy.updateMatrix();
    crowns.setMatrixAt(i, dummy.matrix);
    crowns.setColorAt(i, cols[i % cols.length]);
  }
  trunks.instanceMatrix.needsUpdate = true;
  trunks.computeBoundingSphere();
  crowns.instanceMatrix.needsUpdate = true;
  if (crowns.instanceColor) crowns.instanceColor.needsUpdate = true;
  crowns.computeBoundingSphere();
  g.add(trunks, crowns);
  return g;
}

/**
 * Instanced conifer / Himalayan pine trees (2 draw calls: trunks + layered cones).
 */
export function createPineTreesInstanced(
  tracker: ResourceTracker,
  placements: Array<{ x: number; z: number; scale: number; y?: number }>,
  leafColors = ['#1D3C2C', '#244A34', '#183226', '#2D583D']
): THREE.Group {
  const g = new THREE.Group();
  const count = placements.length;
  if (count === 0) return g;

  const trunkGeo = tracker.trackGeo(new THREE.CylinderGeometry(0.32, 0.55, 4.4, 6));
  const trunkMat = tracker.trackMat(new THREE.MeshStandardMaterial({ color: '#3B2B1E', roughness: 0.94 }));
  const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, count);

  const coneGeo = tracker.trackGeo(new THREE.ConeGeometry(3.2, 10.5, 7));
  const coneMat = tracker.trackMat(new THREE.MeshStandardMaterial({ color: '#FFFFFF', roughness: 0.92 }));
  const cones = new THREE.InstancedMesh(coneGeo, coneMat, count);

  const dummy = new THREE.Object3D();
  const cols = leafColors.map((h) => new THREE.Color(h));
  for (let i = 0; i < count; i++) {
    const p = placements[i];
    const baseY = p.y ?? 0;
    dummy.position.set(p.x, baseY + 2.2 * p.scale, p.z);
    dummy.rotation.set(0, i * 0.9, 0);
    dummy.scale.set(p.scale, p.scale, p.scale);
    dummy.updateMatrix();
    trunks.setMatrixAt(i, dummy.matrix);

    dummy.position.set(p.x, baseY + 7.6 * p.scale, p.z);
    dummy.scale.set(p.scale, p.scale * 1.15, p.scale);
    dummy.updateMatrix();
    cones.setMatrixAt(i, dummy.matrix);
    cones.setColorAt(i, cols[i % cols.length]);
  }
  trunks.instanceMatrix.needsUpdate = true;
  trunks.computeBoundingSphere();
  cones.instanceMatrix.needsUpdate = true;
  if (cones.instanceColor) cones.instanceColor.needsUpdate = true;
  cones.computeBoundingSphere();
  g.add(trunks, cones);
  return g;
}

/**
 * Counts mesh / instancedMesh objects inside a built stadium group for performance reporting.
 */
export function countGroupDrawStats(group: THREE.Group): {
  meshCount: number;
  instancedMeshCount: number;
} {
  let meshCount = 0;
  let instancedMeshCount = 0;
  group.traverse((o) => {
    if (o instanceof THREE.InstancedMesh) {
      instancedMeshCount++;
    } else if (o instanceof THREE.Mesh) {
      meshCount++;
    }
  });
  return { meshCount, instancedMeshCount };
}
