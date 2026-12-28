import * as THREE from 'three';
import { createBrushedSteelPbrMaps, createConcretePbrMaps } from '../graphicsQuality';
import type { CrowdUniformHandle } from './types';

/**
 * Reusable geometry, texture, and composite-prop helpers shared across all 5
 * individual real-world stadium builders. Every venue assembles its own distinct
 * bowl geometry, roof structure, landmarks, lighting towers, boundary design,
 * and surrounding landscape from these primitives.
 */

const _stadiumWindUniform = { value: 0 };

/** Advances shared exterior foliage wind-sway clock (zero allocations). */
export function setStadiumWindTime(nowS: number): void {
  _stadiumWindUniform.value = nowS;
}

function mergeSimpleGeometries(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const nonIndexed = geos.map((g) => (g.index ? g.toNonIndexed() : g.clone()));
  let totalVerts = 0;
  for (const g of nonIndexed) totalVerts += g.attributes.position.count;

  const posArr = new Float32Array(totalVerts * 3);
  const normArr = new Float32Array(totalVerts * 3);
  const uvArr = new Float32Array(totalVerts * 2);

  let offset = 0;
  for (const g of nonIndexed) {
    if (!g.attributes.normal) g.computeVertexNormals();
    const pos = g.attributes.position;
    const norm = g.attributes.normal;
    const uv = g.attributes.uv;
    for (let i = 0; i < pos.count; i++) {
      const i3 = (offset + i) * 3;
      const i2 = (offset + i) * 2;
      posArr[i3] = pos.getX(i);
      posArr[i3 + 1] = pos.getY(i);
      posArr[i3 + 2] = pos.getZ(i);
      normArr[i3] = norm.getX(i);
      normArr[i3 + 1] = norm.getY(i);
      normArr[i3 + 2] = norm.getZ(i);
      if (uv) {
        uvArr[i2] = uv.getX(i);
        uvArr[i2 + 1] = uv.getY(i);
      }
    }
    offset += pos.count;
    g.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normArr, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uvArr, 2));
  return merged;
}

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
 * Low-poly rounded humanoid spectator bust (tapered torso, shoulders, neck, rounded head) anchored at y=0.
 */
export function createSpectatorGeometry(): THREE.BufferGeometry {
  const torso = new THREE.CylinderGeometry(0.24, 0.19, 0.50, 6);
  torso.scale(1.08, 1.0, 0.68);
  torso.translate(0, 0.25, 0);

  const shoulders = new THREE.SphereGeometry(0.24, 6, 4);
  shoulders.scale(1.12, 0.45, 0.66);
  shoulders.translate(0, 0.49, 0);

  const head = new THREE.SphereGeometry(0.125, 6, 5);
  head.scale(0.95, 1.08, 0.95);
  head.translate(0, 0.67, 0);

  const merged = mergeSimpleGeometries([torso, shoulders, head]);
  torso.dispose();
  shoulders.dispose();
  head.dispose();
  return merged;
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
           vec2 instXZ = vec2(instanceMatrix[3][0], instanceMatrix[3][2]);
           float instRand = fract(sin(dot(instXZ, vec2(12.9898, 78.233))) * 43758.5453);
           float speed = 0.72 + instRand * 0.65;
           float phase = instRand * 6.2831 + atan(instXZ.x, instXZ.y) * 1.4;
           float wave = sin(uCrowdTime * (1.85 + uCrowdExcite * 3.1) * speed + phase);
           float upperMask = smoothstep(0.08, 0.68, position.y);
           // Natural subtle seated shift when calm; staggered cheering stand-ups on big hits
           float cheerLift = max(0.0, wave) * (0.008 + uCrowdExcite * (0.06 + instRand * 0.085));
           float rollingWave = pow(max(0.0, sin(uCrowdTime * 2.1 - atan(instXZ.x, instXZ.y) * 2.0)), 4.0) * uCrowdExcite * 0.06;
           transformed.y += (cheerLift + rollingWave) * upperMask;
           transformed.x += sin(uCrowdTime * 1.25 * speed + phase * 1.7) * (0.012 + uCrowdExcite * 0.018) * upperMask;
           transformed.z += cos(uCrowdTime * 0.95 * speed + phase * 1.3) * 0.009 * upperMask;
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

  const skinTones = ['#C99778', '#A97155', '#8D5840', '#E0B496', '#6E4432'];
  let seed = seedInit;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let row = 0; row < rows; row++) {
    const rowBaseY = row * rowH;
    // Ambient occlusion shadow band behind seated/standing rows
    ctx.fillStyle = 'rgba(4,8,16,0.44)';
    ctx.fillRect(0, rowBaseY, w, rowH * 0.24);
    const blockSeedColor = shirtPalette[Math.floor(rand() * shirtPalette.length)];
    const rowDensity = 0.80 + rand() * 0.14;

    for (let x = 3; x < w; x += 6) {
      if (x % 128 < 13) continue;
      const inSupporterBlock = ((x + row * 19) % 256) > 88 && ((x + row * 19) % 256) < 142;
      if (rand() > rowDensity) continue;
      const sx = x + (rand() - 0.5) * 2.1;
      const sy = rowBaseY + rowH * 0.56 + (rand() - 0.5) * 2.2;

      // Grounded torso shadow + rounded shoulders
      ctx.fillStyle = 'rgba(4,8,16,0.36)';
      ctx.beginPath();
      ctx.ellipse(sx, sy + 2.2, 3.0, Math.max(3.6, rowH * 0.27), 0, 0, Math.PI * 2);
      ctx.fill();

      // Cluster supporter colors subtly inside bays so stands feel organically populated
      const shirtHex =
        inSupporterBlock && rand() < 0.52
          ? blockSeedColor
          : shirtPalette[Math.floor(rand() * shirtPalette.length)];
      ctx.fillStyle = shirtHex;
      ctx.globalAlpha = 0.58 + rand() * 0.36;
      ctx.beginPath();
      ctx.ellipse(sx, sy + 1.6, 2.7, Math.max(3.2, rowH * 0.23), 0, 0, Math.PI * 2);
      ctx.fill();

      // Natural head circle + occasional sunlit cap/hair
      ctx.fillStyle = skinTones[Math.floor(rand() * skinTones.length)];
      ctx.globalAlpha = 0.78 + rand() * 0.2;
      ctx.beginPath();
      ctx.arc(sx, sy - Math.max(2.6, rowH * 0.16), 1.45, 0, Math.PI * 2);
      ctx.fill();

      if (rand() > 0.62) {
        ctx.fillStyle = rand() > 0.45 ? '#1E293B' : shirtPalette[Math.floor(rand() * shirtPalette.length)];
        ctx.beginPath();
        ctx.arc(sx, sy - Math.max(3.0, rowH * 0.19), 1.35, Math.PI, 0);
        ctx.fill();
      }
    }
  }
  ctx.globalAlpha = 1;

  for (let x = 0; x < w; x += 128) {
    ctx.fillStyle = aisleColor;
    ctx.fillRect(x, 0, 11, h);
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    for (let s = 0; s < h; s += 8) ctx.fillRect(x, s, 11, 2);
    ctx.fillStyle = railColor;
    ctx.fillRect(x + 4.5, 0, 2, h);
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

  const cushionTex = tracker.trackTex(createBoundaryCushionTexture());
  const mat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      color: '#FFFFFF',
      map: cushionTex,
      roughness: 0.46,
      metalness: 0.08,
    })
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

function createBoundaryCushionTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 0, 64);
  grad.addColorStop(0, '#FFFFFF');
  grad.addColorStop(0.45, '#ECEFF4');
  grad.addColorStop(1, '#BCC6D4');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 64);

  // Subtle stitched seam ribs along vinyl padding
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.22)';
  ctx.lineWidth = 2;
  ctx.strokeRect(4, 4, 248, 56);
  ctx.fillStyle = 'rgba(255,255,255,0.28)';
  ctx.fillRect(8, 10, 240, 6);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createBarkTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#4A3625';
  ctx.fillRect(0, 0, 128, 256);

  let seed = 3217;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < 65; i++) {
    const x = rand() * 128;
    const w = 2 + rand() * 5;
    ctx.fillStyle = rand() > 0.45 ? 'rgba(28, 19, 12, 0.55)' : 'rgba(108, 86, 64, 0.42)';
    ctx.fillRect(x, 0, w, 256);
  }
  // Organic bark fissure cracks + subtle moss flecks
  for (let i = 0; i < 42; i++) {
    const x = rand() * 128;
    const y = rand() * 256;
    ctx.strokeStyle = rand() > 0.86 ? 'rgba(66, 94, 48, 0.35)' : 'rgba(18, 12, 8, 0.6)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + (rand() - 0.5) * 6, y + 18 + rand() * 34);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

function createFoliageTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#5D7C52';
  ctx.fillRect(0, 0, 256, 256);

  let seed = 8823;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  // Layered shaded inner clusters + sunlit leaf highlights (multiplies nicely with instanceColor!)
  const tones = ['#3B5434', '#4F6C45', '#769868', '#95B784', '#B6D4A4', '#2F4529'];
  for (let i = 0; i < 480; i++) {
    const x = rand() * 256;
    const y = rand() * 256;
    const rx = 5 + rand() * 11;
    const ry = 4 + rand() * 8;
    ctx.fillStyle = tones[Math.floor(rand() * tones.length)];
    ctx.globalAlpha = 0.65 + rand() * 0.3;
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, rand() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

function createConiferNeedleTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#385745';
  ctx.fillRect(0, 0, 256, 256);

  let seed = 5507;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  // Layered drooping bough shadows + fine needle strokes
  for (let row = 0; row < 256; row += 18) {
    ctx.fillStyle = 'rgba(12, 24, 18, 0.36)';
    ctx.fillRect(0, row, 256, 5);
  }
  const tones = ['#233A2D', '#32503F', '#4E735D', '#769B84', '#9AC0A8'];
  for (let i = 0; i < 650; i++) {
    const x = rand() * 256;
    const y = rand() * 256;
    ctx.strokeStyle = tones[Math.floor(rand() * tones.length)];
    ctx.lineWidth = 2 + rand() * 2;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + (rand() - 0.5) * 10, y + 8 + rand() * 14);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

function createBuildingFacadeTexture(litColor: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#6A7A90';
  ctx.fillRect(0, 0, 256, 256);

  // Subtle floor slab shading
  for (let y = 0; y < 256; y += 16) {
    ctx.fillStyle = 'rgba(15, 23, 42, 0.42)';
    ctx.fillRect(0, y, 256, 4);
  }

  let seed = 4721;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let y = 4; y < 252; y += 16) {
    for (let x = 4; x < 252; x += 14) {
      const r = rand();
      if (r > 0.72) {
        ctx.fillStyle = litColor;
        ctx.globalAlpha = 0.68 + rand() * 0.25;
      } else if (r > 0.45) {
        ctx.fillStyle = '#9BB8D4';
        ctx.globalAlpha = 0.45;
      } else {
        ctx.fillStyle = '#1E293B';
        ctx.globalAlpha = 0.78;
      }
      ctx.fillRect(x, y, 9, 10);
    }
  }
  ctx.globalAlpha = 1;
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

function createMountainRockTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const ctx = c.getContext('2d')!;

  // Smooth elevation gradient: deep scrubby foothills -> rocky cliff face -> lighter weathered ridge
  const g = ctx.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, '#D8DEE6');
  g.addColorStop(0.28, '#9BA5B2');
  g.addColorStop(0.68, '#6B7672');
  g.addColorStop(1, '#3D4D42');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 512, 256);

  let seed = 6101;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  // Horizontal geological cliff strata bands
  for (let y = 0; y < 256; y += 6) {
    ctx.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,35,0.16)';
    ctx.fillRect(0, y, 512, 2 + rand() * 5);
  }
  // Diagonal rock gullies & crevices
  for (let i = 0; i < 120; i++) {
    const x = rand() * 512;
    const y = rand() * 220;
    ctx.strokeStyle = rand() > 0.38 ? 'rgba(18, 24, 34, 0.24)' : 'rgba(235, 240, 248, 0.14)';
    ctx.lineWidth = 2 + rand() * 5;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + (rand() - 0.5) * 44, y + 36 + rand() * 88);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

export type MastStyle = 'monopole' | 'curved_lords' | 'lattice_classic' | 'hex_modern';

function createVolumetricBeamTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  const g = ctx.createLinearGradient(0, 0, 0, 128);
  g.addColorStop(0, 'rgba(255, 255, 255, 0.92)');
  g.addColorStop(0.28, 'rgba(230, 244, 255, 0.42)');
  g.addColorStop(0.72, 'rgba(210, 234, 255, 0.12)');
  g.addColorStop(1, 'rgba(200, 228, 255, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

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
  headScale = 1,
  beamMeshesOut?: THREE.Mesh[],
  volumetricBeams = true
): THREE.Group {
  const tower = new THREE.Group();
  tower.position.set(x, 0, z);
  tower.lookAt(0, 0, 0);

  const mastConcretePbr = createConcretePbrMaps(2, 2, 1);
  const mastSteelPbr = createBrushedSteelPbrMaps(2, 1, 5);
  tracker.trackTex(mastConcretePbr.normalMap);
  tracker.trackTex(mastConcretePbr.roughnessMap);
  tracker.trackTex(mastSteelPbr.normalMap);
  tracker.trackTex(mastSteelPbr.roughnessMap);

  const concreteMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      color: '#475569',
      normalMap: mastConcretePbr.normalMap,
      normalScale: new THREE.Vector2(0.45, 0.45),
      roughnessMap: mastConcretePbr.roughnessMap,
      roughness: 0.90,
      metalness: 0.06,
    })
  );
  const steelMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      color: towerHex,
      normalMap: mastSteelPbr.normalMap,
      normalScale: new THREE.Vector2(0.28, 0.28),
      roughnessMap: mastSteelPbr.roughnessMap,
      metalness: 0.72,
      roughness: 0.42,
      envMapIntensity: 0.85,
    })
  );
  const darkMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      color: headHex,
      normalMap: mastSteelPbr.normalMap,
      normalScale: new THREE.Vector2(0.22, 0.22),
      roughnessMap: mastSteelPbr.roughnessMap,
      metalness: 0.62,
      roughness: 0.48,
      envMapIntensity: 0.65,
    })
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

  // Subtle volumetric light cone radiating downward toward center square on dusk/night/overcast matches
  if (haloOpacity >= 0.20) {
    const beamTex = tracker.trackTex(createVolumetricBeamTexture());
    const beamAlpha = Math.min(0.055, Math.max(0.015, haloOpacity * 0.11));
    const beamMat = tracker.trackMat(
      new THREE.MeshBasicMaterial({
        map: beamTex,
        color: glowMat.color,
        transparent: true,
        opacity: beamAlpha,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        fog: false,
      })
    );
    const beamConeGeo = tracker.trackGeo(new THREE.CylinderGeometry(2.8 * headScale, 13.5 * headScale, 44, 14, 1, true));
    beamConeGeo.translate(0, -22, 0);
    const beam = new THREE.Mesh(beamConeGeo, beamMat);
    beam.position.set(0, headY - 0.6, headZ + 1.2);
    beam.rotation.x = 1.08;
    beam.visible = volumetricBeams;
    tower.add(beam);
    if (beamMeshesOut) beamMeshesOut.push(beam);
  }

  return tower;
}

/**
 * Adds two authentic team dugout shelters on the East/West boundary flanks (r = 62.6m)
 * plus four compact broadcast tripod TV cameras positioned safely outside the boundary rope.
 */
export function createFieldDugoutsAndBroadcast(
  tracker: ResourceTracker,
  maxAniso: number,
  homeTeamHex = '#1D4ED8',
  awayTeamHex = '#EAB308'
): THREE.Group {
  const root = new THREE.Group();
  const concretePbr = createConcretePbrMaps(Math.min(4, maxAniso), 4, 2);
  const steelPbr = createBrushedSteelPbrMaps(Math.min(4, maxAniso), 2, 2);
  tracker.trackTex(concretePbr.normalMap);
  tracker.trackTex(concretePbr.roughnessMap);
  tracker.trackTex(steelPbr.normalMap);
  tracker.trackTex(steelPbr.roughnessMap);

  const deckMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      color: '#1E293B',
      normalMap: concretePbr.normalMap,
      roughnessMap: concretePbr.roughnessMap,
      roughness: 0.88,
      metalness: 0.08,
    })
  );
  const frameMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      color: '#475569',
      normalMap: steelPbr.normalMap,
      roughnessMap: steelPbr.roughnessMap,
      roughness: 0.36,
      metalness: 0.72,
    })
  );
  const canopyMat = tracker.trackMat(
    new THREE.MeshPhysicalMaterial({
      color: '#93C5FD',
      transparent: true,
      opacity: 0.42,
      roughness: 0.14,
      metalness: 0.08,
      clearcoat: 0.85,
      side: THREE.DoubleSide,
    })
  );
  const trimWhiteMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({ color: '#F1F5F9', roughness: 0.42, metalness: 0.15 })
  );

  // Shared dugout geometries
  const padGeo = tracker.trackGeo(new THREE.BoxGeometry(6.8, 0.14, 2.2));
  const postGeo = tracker.trackGeo(new THREE.CylinderGeometry(0.05, 0.05, 2.15, 6));
  const roofGeo = tracker.trackGeo(new THREE.CylinderGeometry(1.16, 1.16, 6.7, 10, 1, true, Math.PI * 0.22, Math.PI * 0.68));
  roofGeo.rotateZ(Math.PI / 2);
  const backPanelGeo = tracker.trackGeo(new THREE.BoxGeometry(6.5, 1.55, 0.08));
  const seatBaseGeo = tracker.trackGeo(new THREE.BoxGeometry(0.54, 0.16, 0.50));
  const seatBackGeo = tracker.trackGeo(new THREE.BoxGeometry(0.52, 0.68, 0.12));

  const dugouts: Array<{ theta: number; hex: string }> = [
    { theta: 1.48, hex: homeTeamHex },
    { theta: -1.48, hex: awayTeamHex },
  ];

  for (const d of dugouts) {
    const shelter = new THREE.Group();
    const r = 62.65;
    shelter.position.set(Math.sin(d.theta) * r, 0, -Math.cos(d.theta) * r);
    shelter.lookAt(0, 0, 0);

    const pad = new THREE.Mesh(padGeo, deckMat);
    pad.position.y = 0.07;
    shelter.add(pad);

    for (const px of [-3.2, 0, 3.2]) {
      const post = new THREE.Mesh(postGeo, frameMat);
      post.position.set(px, 1.15, -0.78);
      shelter.add(post);
    }

    const roof = new THREE.Mesh(roofGeo, canopyMat);
    roof.position.set(0, 1.42, -0.18);
    shelter.add(roof);

    const backPanel = new THREE.Mesh(backPanelGeo, trimWhiteMat);
    backPanel.position.set(0, 1.0, -0.82);
    shelter.add(backPanel);

    const seatMat = tracker.trackMat(
      new THREE.MeshStandardMaterial({ color: d.hex, roughness: 0.48, metalness: 0.06 })
    );
    for (let s = 0; s < 5; s++) {
      const sx = -2.2 + s * 1.1;
      const base = new THREE.Mesh(seatBaseGeo, seatMat);
      base.position.set(sx, 0.44, -0.22);
      const back = new THREE.Mesh(seatBackGeo, seatMat);
      back.position.set(sx, 0.78, -0.46);
      back.rotation.x = -0.12;
      shelter.add(base, back);
    }
    root.add(shelter);
  }

  // 4 Compact Broadcast Tripod TV Cameras framing square / fine-leg / long-on
  const camBodyMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({ color: '#E2E8F0', roughness: 0.34, metalness: 0.25 })
  );
  const lensGlassMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({ color: '#0B1324', roughness: 0.10, metalness: 0.85 })
  );
  const tallyMat = tracker.trackMat(new THREE.MeshBasicMaterial({ color: '#EF4444' }));

  const legGeo = tracker.trackGeo(new THREE.CylinderGeometry(0.025, 0.02, 1.32, 5));
  const bodyGeo = tracker.trackGeo(new THREE.BoxGeometry(0.32, 0.28, 0.56));
  const barrelGeo = tracker.trackGeo(new THREE.CylinderGeometry(0.11, 0.095, 0.46, 10));
  barrelGeo.rotateX(Math.PI / 2);
  const glassGeo = tracker.trackGeo(new THREE.CircleGeometry(0.095, 10));
  const tallyGeo = tracker.trackGeo(new THREE.SphereGeometry(0.032, 6, 6));

  const camAngles = [-2.38, -0.72, 0.72, 2.38];
  for (const ang of camAngles) {
    const camGroup = new THREE.Group();
    const r = 62.4;
    camGroup.position.set(Math.sin(ang) * r, 0, -Math.cos(ang) * r);
    camGroup.lookAt(0, 1.0, 0);

    for (const [lx, lz, rx, rz] of [
      [-0.24, -0.18, 0.18, -0.22],
      [0.24, -0.18, 0.18, 0.22],
      [0, 0.28, -0.24, 0],
    ] as Array<[number, number, number, number]>) {
      const leg = new THREE.Mesh(legGeo, frameMat);
      leg.position.set(lx, 0.64, lz);
      leg.rotation.set(rx, 0, rz);
      camGroup.add(leg);
    }

    const head = new THREE.Mesh(bodyGeo, camBodyMat);
    head.position.set(0, 1.38, -0.05);
    const barrel = new THREE.Mesh(barrelGeo, camBodyMat);
    barrel.position.set(0, 1.38, 0.36);
    const lens = new THREE.Mesh(glassGeo, lensGlassMat);
    lens.position.set(0, 1.38, 0.595);
    const tally = new THREE.Mesh(tallyGeo, tallyMat);
    tally.position.set(0, 1.56, 0.14);
    camGroup.add(head, barrel, lens, tally);
    root.add(camGroup);
  }

  return root;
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
  const facadeTex = tracker.trackTex(createBuildingFacadeTexture(litColor));
  const hazeTint = new THREE.Color(buildingColor).lerp(new THREE.Color('#7C93B2'), 0.32);
  const bMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      color: buildingColor,
      map: facadeTex,
      emissive: hazeTint,
      emissiveIntensity: 0.28,
      roughness: 0.66,
      metalness: 0.24,
      envMapIntensity: 0.55,
    })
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
        h * 0.88,
        -Math.cos(angle) * (dist - d * 0.49)
      );
      dummy.rotation.set(0, angle, 0);
      dummy.scale.set(w * 0.72, 1.15, 0.35);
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
  const rockTex = tracker.trackTex(createMountainRockTexture());
  const mat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      color: baseColor,
      map: rockTex,
      emissive: ridgeColor,
      emissiveIntensity: 0.14,
      roughness: 0.94,
      metalness: 0.0,
      flatShading: false,
    })
  );
  const positions: number[] = [];
  const uvs: number[] = [];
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
    uvs.push(frac * 3, 1);
    positions.push(x * 1.07, Math.max(0.8, h), z * 1.07);
    uvs.push(frac * 3, 0);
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
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  return mesh;
}

function attachFoliageWindShader(mat: THREE.MeshStandardMaterial, amplitude: number): void {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uWindTime = _stadiumWindUniform;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nuniform float uWindTime;`)
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         #ifdef USE_INSTANCING
           float treePhase = instanceMatrix[3][0] * 0.19 + instanceMatrix[3][2] * 0.23;
           float gust = sin(uWindTime * 1.35 + treePhase) * 0.7 + sin(uWindTime * 2.4 + treePhase * 1.7) * 0.3;
           float canopyFlex = smoothstep(-3.0, 4.5, position.y);
           transformed.x += gust * ${amplitude.toFixed(3)} * canopyFlex;
           transformed.z += cos(uWindTime * 1.15 + treePhase) * ${(amplitude * 0.65).toFixed(3)} * canopyFlex;
         #endif`
      );
  };
}

/**
 * Instanced composite broadleaf Oak trees (2 draw calls: furrowed bark trunks + multi-lobe textured leafy crowns with wind sway).
 */
export function createOakTreesInstanced(
  tracker: ResourceTracker,
  placements: Array<{ x: number; z: number; scale: number }>,
  leafColors = ['#2E5C26', '#3A6F2E', '#254C20', '#487A34']
): THREE.Group {
  const g = new THREE.Group();
  const count = placements.length;
  if (count === 0) return g;

  const barkTex = tracker.trackTex(createBarkTexture());
  const foliageTex = tracker.trackTex(createFoliageTexture());

  const trunkGeo = tracker.trackGeo(new THREE.CylinderGeometry(0.42, 0.78, 5.4, 8));
  const trunkMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({ color: '#9C826B', map: barkTex, roughness: 0.94 })
  );
  const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, count);

  // Composite 4-lobe organic oak canopy merged into 1 single draw call
  const l0 = new THREE.IcosahedronGeometry(3.5, 1);
  l0.scale(1.18, 0.82, 1.1);
  l0.translate(0, 0.2, 0);
  const l1 = new THREE.IcosahedronGeometry(2.65, 1);
  l1.translate(-2.3, -0.5, 0.9);
  const l2 = new THREE.IcosahedronGeometry(2.5, 1);
  l2.translate(2.4, -0.35, -0.7);
  const l3 = new THREE.IcosahedronGeometry(2.3, 1);
  l3.translate(0.4, 1.85, 0.4);
  const crownGeo = tracker.trackGeo(mergeSimpleGeometries([l0, l1, l2, l3]));
  l0.dispose();
  l1.dispose();
  l2.dispose();
  l3.dispose();

  const crownMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({ color: '#FFFFFF', map: foliageTex, roughness: 0.88 })
  );
  attachFoliageWindShader(crownMat, 0.28);
  const crowns = new THREE.InstancedMesh(crownGeo, crownMat, count);

  const dummy = new THREE.Object3D();
  const cols = leafColors.map((h) => new THREE.Color(h));

  for (let i = 0; i < count; i++) {
    const p = placements[i];
    dummy.position.set(p.x, 2.7 * p.scale, p.z);
    dummy.rotation.set(0, i * 1.1, 0);
    dummy.scale.set(p.scale, p.scale, p.scale);
    dummy.updateMatrix();
    trunks.setMatrixAt(i, dummy.matrix);

    dummy.position.set(p.x, 6.9 * p.scale, p.z);
    dummy.rotation.set(0, i * 1.7, 0);
    dummy.scale.set(p.scale, p.scale, p.scale);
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
 * Instanced conifer / Himalayan pine trees (2 draw calls: furrowed bark trunks + 3-tier layered needle boughs with wind sway).
 */
export function createPineTreesInstanced(
  tracker: ResourceTracker,
  placements: Array<{ x: number; z: number; scale: number; y?: number }>,
  leafColors = ['#1D3C2C', '#244A34', '#183226', '#2D583D']
): THREE.Group {
  const g = new THREE.Group();
  const count = placements.length;
  if (count === 0) return g;

  const barkTex = tracker.trackTex(createBarkTexture());
  const needleTex = tracker.trackTex(createConiferNeedleTexture());

  const trunkGeo = tracker.trackGeo(new THREE.CylinderGeometry(0.28, 0.58, 4.8, 7));
  const trunkMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({ color: '#8A7058', map: barkTex, roughness: 0.94 })
  );
  const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, count);

  // 3 stacked layered conifer bough tiers merged into 1 geometry
  const c0 = new THREE.ConeGeometry(3.45, 5.2, 8);
  c0.translate(0, -1.6, 0);
  const c1 = new THREE.ConeGeometry(2.65, 4.8, 8);
  c1.rotateY(0.4);
  c1.translate(0, 1.35, 0);
  const c2 = new THREE.ConeGeometry(1.75, 4.4, 8);
  c2.rotateY(0.8);
  c2.translate(0, 4.05, 0);
  const coneGeo = tracker.trackGeo(mergeSimpleGeometries([c0, c1, c2]));
  c0.dispose();
  c1.dispose();
  c2.dispose();

  const coneMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({ color: '#FFFFFF', map: needleTex, roughness: 0.9 })
  );
  attachFoliageWindShader(coneMat, 0.22);
  const cones = new THREE.InstancedMesh(coneGeo, coneMat, count);

  const dummy = new THREE.Object3D();
  const cols = leafColors.map((h) => new THREE.Color(h));
  for (let i = 0; i < count; i++) {
    const p = placements[i];
    const baseY = p.y ?? 0;
    dummy.position.set(p.x, baseY + 2.4 * p.scale, p.z);
    dummy.rotation.set(0, i * 0.9, 0);
    dummy.scale.set(p.scale, p.scale, p.scale);
    dummy.updateMatrix();
    trunks.setMatrixAt(i, dummy.matrix);

    dummy.position.set(p.x, baseY + 7.2 * p.scale, p.z);
    dummy.scale.set(p.scale, p.scale * 1.06, p.scale);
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
