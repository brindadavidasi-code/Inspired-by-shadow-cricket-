import * as THREE from 'three';
import {
  createBrushedSteelPbrMaps,
  createConcretePbrMaps,
  type PbrDetailMapPair,
} from '../graphicsQuality';
import type { CrowdUniformHandle } from './types';

/**
 * Reusable geometry, texture, and composite-prop helpers shared across all 5
 * individual real-world stadium builders. Every venue assembles its own distinct
 * bowl geometry, roof structure, landmarks, lighting towers, boundary design,
 * and surrounding landscape from these primitives.
 */

const _stadiumWindUniform = { value: 0 };
const _volumetricTimeUniform = { value: 0 };

/** Advances shared exterior foliage wind-sway clock (zero allocations). */
export function setStadiumWindTime(nowS: number): void {
  _stadiumWindUniform.value = nowS;
}

/** Advances shared floodlight volumetric dust/shimmer clock (zero allocations). */
export function setVolumetricLightTime(nowS: number): void {
  _volumetricTimeUniform.value = nowS;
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
  trackInst: <T extends THREE.InstancedMesh>(im: T) => T;
  getTextureCount: () => number;
  disposeAll: () => void;
}

export function createResourceTracker(): ResourceTracker {
  const textures = new Set<THREE.Texture>();
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const instancedMeshes = new Set<THREE.InstancedMesh>();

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
    trackInst: (im) => {
      instancedMeshes.add(im);
      return im;
    },
    getTextureCount: () => textures.size,
    disposeAll: () => {
      instancedMeshes.forEach((im) => im.dispose());
      textures.forEach((t) => t.dispose());
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
      instancedMeshes.clear();
      textures.clear();
      geometries.clear();
      materials.clear();
    },
  };
}

/** Ensures all InstancedMesh GPU instance buffers inside a group are released on teardown. */
export function disposeInstancedMeshes(group: THREE.Object3D): void {
  group.traverse((obj) => {
    if (obj instanceof THREE.InstancedMesh) {
      obj.dispose();
    }
  });
}

/**
 * Builds an angular-sector stepped surface by revolving a 2D (radius, y) polyline
 * across [thetaStart, thetaStart + thetaLen], with inward-facing normals and crisp UVs.
 * theta = 0 lies at -Z (bowler end), +PI/2 at +X, -PI/2 at -X, PI at +Z (striker end).
 */
/**
 * Linear-space baked vertex-color ambient occlusion presets for stadium seating bowls,
 * tier gaps, concourse fascias, shells, skybox recesses, and tensile roofs.
 * Subtle cool sky-bounce tinting inside deepest pockets avoids muddy or crushed blacks.
 */
export const BOWL_AO = {
  lowerTier: [0.58, 0.88, 0.98, 0.72] as number[],
  midTier: [0.54, 0.90, 0.70] as number[],
  upperTier: [0.50, 0.76, 0.46] as number[],
  openTier: [0.62, 0.92, 1.0, 0.84] as number[],
  berm: [0.64, 0.88, 0.98, 1.0, 0.90, 0.62] as number[],
  fascia: [0.50, 0.92] as number[],
  skybox: [0.54, 0.86] as number[],
  shell: [0.62, 0.82, 0.86, 0.96, 1.0, 0.64] as number[],
  roof: [0.74, 0.94, 1.0, 0.80] as number[],
};

function sampleAoStop(stops: number[], frac: number): number {
  if (stops.length === 0) return 1;
  if (stops.length === 1) return stops[0];
  const scaled = Math.max(0, Math.min(1, frac)) * (stops.length - 1);
  const i0 = Math.floor(scaled);
  const i1 = Math.min(stops.length - 1, i0 + 1);
  const t = scaled - i0;
  return stops[i0] + (stops[i1] - stops[i0]) * t;
}

function writeCoolAoColor(out: number[], ao: number): void {
  const shade = 1 - Math.max(0, Math.min(1, ao));
  // Shift occluded crevices gently cool (outdoor sky-bounce), keeping sunlit surfaces neutral white
  out.push(
    ao * (1 - shade * 0.08),
    ao * (1 - shade * 0.03),
    Math.min(1, ao * (1 + shade * 0.06))
  );
}

/**
 * Builds an angular-sector stepped surface by revolving a 2D (radius, y) polyline
 * across [thetaStart, thetaStart + thetaLen], with inward-facing normals, crisp UVs,
 * and optional baked vertex-color ambient occlusion for tier gaps & overhangs.
 * theta = 0 lies at -Z (bowler end), +PI/2 at +X, -PI/2 at -X, PI at +Z (striker end).
 */
export function createSectorStripGeometry(
  thetaStart: number,
  thetaLen: number,
  radialSegs: number,
  profile: Array<[number, number]>,
  uvRepeatU = 1,
  uvRepeatV = 1,
  aoStops?: number[],
  edgeCreaseAo = 0
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const ringCount = radialSegs + 1;
  const profCount = profile.length;

  for (let p = 0; p < profCount; p++) {
    const [r, y] = profile[p];
    const pFrac = p / Math.max(1, profCount - 1);
    const v = pFrac * uvRepeatV;
    const baseAo = aoStops ? sampleAoStop(aoStops, pFrac) : 1;
    for (let s = 0; s < ringCount; s++) {
      const frac = s / radialSegs;
      const theta = thetaStart + frac * thetaLen;
      positions.push(Math.sin(theta) * r, y, -Math.cos(theta) * r);
      uvs.push(frac * uvRepeatU, v);
      if (aoStops) {
        const edgeDist = Math.abs(frac * 2 - 1);
        const crease = edgeCreaseAo > 0 ? 1 - edgeCreaseAo * Math.pow(edgeDist, 6) : 1;
        writeCoolAoColor(colors, baseAo * crease);
      }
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
  if (aoStops) {
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  }
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a scalloped tensile roof sector with sinusoidal inner-edge peaks & dips
 * (authentic PTFE membrane / fabric wave silhouette) and baked vertex-color wave/edge AO.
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
  const colors: number[] = [];
  const indices: number[] = [];

  const rSteps = 3; // inner, mid-curve, outer
  const ringCount = radialSegs + 1;

  for (let p = 0; p < rSteps; p++) {
    const tR = p / (rSteps - 1);
    // Subtle overhang underside darkening on inner lip, bright sunlit crown, grounded outer edge
    const radialAo = tR < 0.25 ? 0.72 : tR < 0.75 ? 1.0 : 0.88;
    for (let s = 0; s < ringCount; s++) {
      const frac = s / radialSegs;
      const theta = thetaStart + frac * thetaLen;
      const wave = Math.sin(frac * Math.PI * 2 * waveCount);
      const rMod = rInner + (rOuter - rInner) * tR + (1 - tR) * wave * waveAmpR;
      const yArch = tR === 0.5 ? 0.85 : 0;
      const yMod = yInner + (yOuter - yInner) * tR + yArch + (1 - tR * 0.55) * wave * waveAmpY;
      positions.push(Math.sin(theta) * rMod, yMod, -Math.cos(theta) * rMod);
      uvs.push(frac * Math.max(1, waveCount * 0.5), tR);
      // Shaded fabric valleys vs. sunlit tensile crests
      const waveAo = 0.90 + wave * 0.10;
      writeCoolAoColor(colors, Math.min(1, radialAo * waveAo));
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
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Merges indexed BufferGeometries while preserving shared indices and attaching a per-vertex
 * `aPartId` scalar (0 = clothing/torso, 1 = skin/face, 2 = hair/cap) for multi-tone instancing.
 */
function mergeIndexedWithPartIds(
  parts: Array<{ geo: THREE.BufferGeometry; partId: number }>
): THREE.BufferGeometry {
  let totalVerts = 0;
  let totalIndices = 0;
  for (const { geo } of parts) {
    if (!geo.attributes.normal) geo.computeVertexNormals();
    totalVerts += geo.attributes.position.count;
    totalIndices += geo.index ? geo.index.count : geo.attributes.position.count;
  }

  const posArr = new Float32Array(totalVerts * 3);
  const normArr = new Float32Array(totalVerts * 3);
  const uvArr = new Float32Array(totalVerts * 2);
  const partArr = new Float32Array(totalVerts);
  const idxArr = totalVerts > 65535 ? new Uint32Array(totalIndices) : new Uint16Array(totalIndices);

  let vOffset = 0;
  let iOffset = 0;
  for (const { geo, partId } of parts) {
    const pos = geo.attributes.position;
    const norm = geo.attributes.normal;
    const uv = geo.attributes.uv;
    for (let i = 0; i < pos.count; i++) {
      const dst = vOffset + i;
      const dst3 = dst * 3;
      const dst2 = dst * 2;
      posArr[dst3] = pos.getX(i);
      posArr[dst3 + 1] = pos.getY(i);
      posArr[dst3 + 2] = pos.getZ(i);
      normArr[dst3] = norm.getX(i);
      normArr[dst3 + 1] = norm.getY(i);
      normArr[dst3 + 2] = norm.getZ(i);
      if (uv) {
        uvArr[dst2] = uv.getX(i);
        uvArr[dst2 + 1] = uv.getY(i);
      }
      partArr[dst] = partId;
    }

    if (geo.index) {
      const srcIdx = geo.index;
      for (let i = 0; i < srcIdx.count; i++) {
        idxArr[iOffset + i] = srcIdx.getX(i) + vOffset;
      }
      iOffset += srcIdx.count;
    } else {
      for (let i = 0; i < pos.count; i++) {
        idxArr[iOffset + i] = vOffset + i;
      }
      iOffset += pos.count;
    }
    vOffset += pos.count;
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normArr, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uvArr, 2));
  merged.setAttribute('aPartId', new THREE.BufferAttribute(partArr, 1));
  merged.setIndex(new THREE.BufferAttribute(idxArr, 1));
  return merged;
}

/**
 * Compact indexed humanoid spectator bust (~98 vertices, 84 triangles — 4.4x lighter than
 * non-indexed geometry) with part IDs: 0 = torso/shoulders (shirt), 1 = face/head (skin),
 * 2 = crown/cap/hair. Anchored at y = 0.
 */
export function createSpectatorGeometry(): THREE.BufferGeometry {
  const torso = new THREE.CylinderGeometry(0.24, 0.19, 0.50, 6, 1, true);
  torso.scale(1.08, 1.0, 0.68);
  torso.translate(0, 0.25, 0);

  const shoulders = new THREE.SphereGeometry(0.24, 6, 3, 0, Math.PI * 2, 0, Math.PI * 0.56);
  shoulders.scale(1.12, 0.48, 0.68);
  shoulders.translate(0, 0.48, 0);

  const face = new THREE.SphereGeometry(0.125, 6, 3, 0, Math.PI * 2, Math.PI * 0.36, Math.PI * 0.64);
  face.scale(0.95, 1.08, 0.95);
  face.translate(0, 0.67, 0);

  const crown = new THREE.SphereGeometry(0.132, 6, 3, 0, Math.PI * 2, 0, Math.PI * 0.48);
  crown.scale(0.96, 1.06, 0.98);
  crown.translate(0, 0.675, 0);

  const merged = mergeIndexedWithPartIds([
    { geo: torso, partId: 0 },
    { geo: shoulders, partId: 0 },
    { geo: face, partId: 1 },
    { geo: crown, partId: 2 },
  ]);
  torso.dispose();
  shoulders.dispose();
  face.dispose();
  crown.dispose();
  return merged;
}

export interface CrowdBand {
  thetaStart: number;
  thetaLen: number;
  rows: Array<[number, number]>; // [radius, y]
  weight?: number;
}

const DEFAULT_SKIN_TONES = [
  '#E8C2A2',
  '#D9A782',
  '#C48B65',
  '#A56D4A',
  '#865236',
  '#6B3F28',
  '#F0D0B6',
];

const DEFAULT_CAP_TONES = [
  '#1E293B',
  '#F8FAFC',
  '#0F172A',
  '#991B1B',
  '#1E3A8A',
  '#CA8A04',
  '#166534',
];

/** Default GPU-instanced crowd density multiplier enabled by indexed bust geometry & sector culling. */
export const CROWD_INSTANCED_DENSITY_MULTIPLIER = 3;

/**
 * Sectorized GPU-instanced crowd with per-instance clothing (`instanceColor`), skin tone
 * (`aSkinColor`), cap/hair appearance (`aCapColor`), and animation seed (`aCrowdSeed`).
 * Splits full-circle or multi-stand arcs into frustum-culled `InstancedMesh` chunks so stands
 * behind the 9:16 portrait camera are culled automatically on mobile GPUs.
 */
export function createInstancedCrowdFromBands(
  bands: CrowdBand[],
  baseCount: number,
  paletteHexes: string[],
  tracker: ResourceTracker,
  seedInit = 8821,
  densityMultiplier = CROWD_INSTANCED_DENSITY_MULTIPLIER
): { mesh: THREE.Group; uniforms: CrowdUniformHandle; count: number } {
  const uniforms: CrowdUniformHandle = {
    uCrowdTime: { value: 0 },
    uCrowdExcite: { value: 0.08 },
  };
  const group = new THREE.Group();
  group.name = 'instanced_crowd_sectors';

  const totalCount = Math.max(bands.length, Math.round(baseCount * densityMultiplier));
  const baseGeo = tracker.trackGeo(createSpectatorGeometry());
  const mat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      color: '#FFFFFF',
      roughness: 0.78,
      metalness: 0.02,
      envMapIntensity: 0.25,
    })
  );
  mat.customProgramCacheKey = () => 'instanced-crowd-multipart-v2';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uCrowdTime = uniforms.uCrowdTime;
    shader.uniforms.uCrowdExcite = uniforms.uCrowdExcite;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         uniform float uCrowdTime;
         uniform float uCrowdExcite;
         attribute float aPartId;
         attribute vec3 aSkinColor;
         attribute vec3 aCapColor;
         attribute vec4 aCrowdSeed;
         varying float vPartId;
         varying vec3 vSkinCol;
         varying vec3 vCapCol;
         varying float vHasCap;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         vPartId = aPartId;
         #ifdef USE_INSTANCING
           vSkinCol = aSkinColor;
           vCapCol = aCapColor;
           vHasCap = aCrowdSeed.w;
           vec2 instXZ = vec2(instanceMatrix[3][0], instanceMatrix[3][2]);
           float instRand = aCrowdSeed.x;
           float speed = 0.72 + instRand * 0.65;
           float phase = aCrowdSeed.y + atan(instXZ.x, instXZ.y) * 1.4;
           float wave = sin(uCrowdTime * (1.85 + uCrowdExcite * 3.1) * speed + phase);
           float upperMask = smoothstep(0.08, 0.68, position.y);
           // Natural subtle seated shift when calm; staggered cheering stand-ups on big hits
           float cheerLift = max(0.0, wave) * (0.008 + uCrowdExcite * (0.065 + aCrowdSeed.z * 0.095));
           float rollingWave = pow(max(0.0, sin(uCrowdTime * 2.1 - atan(instXZ.x, instXZ.y) * 2.0)), 4.0) * uCrowdExcite * 0.065;
           transformed.y += (cheerLift + rollingWave) * upperMask;
           transformed.x += sin(uCrowdTime * 1.25 * speed + phase * 1.7) * (0.012 + uCrowdExcite * 0.020) * upperMask;
           transformed.z += cos(uCrowdTime * 0.95 * speed + phase * 1.3) * 0.009 * upperMask;
         #else
           vSkinCol = vec3(0.8);
           vCapCol = vec3(0.15);
           vHasCap = 0.0;
         #endif`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
         varying float vPartId;
         varying vec3 vSkinCol;
         varying vec3 vCapCol;
         varying float vHasCap;`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
         if (vPartId > 1.5) {
           diffuseColor.rgb = vHasCap > 0.5 ? vCapCol : vSkinCol * 0.22;
         } else if (vPartId > 0.5) {
           diffuseColor.rgb = vSkinCol;
         }`
      );
  };

  // Subdivide wide bands (> ~60°, e.g., Dubai 360° bowl) into angular chunks for crisp frustum culling
  const sectors: CrowdBand[] = [];
  for (const band of bands) {
    const chunkCount = Math.max(1, Math.ceil(band.thetaLen / (Math.PI * 0.34)));
    const step = band.thetaLen / chunkCount;
    for (let c = 0; c < chunkCount; c++) {
      sectors.push({
        thetaStart: band.thetaStart + c * step,
        thetaLen: step,
        rows: band.rows,
        weight: band.weight,
      });
    }
  }

  const palette = paletteHexes.map((hex) => new THREE.Color(hex));
  const skinPalette = DEFAULT_SKIN_TONES.map((hex) => new THREE.Color(hex));
  const capPalette = [
    ...DEFAULT_CAP_TONES.map((hex) => new THREE.Color(hex)),
    ...palette.slice(0, 3),
  ];
  const dummy = new THREE.Object3D();
  const shirtTmp = new THREE.Color();

  let seed = seedInit;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  const weights = sectors.map((b) => (b.weight ?? 1) * Math.max(0.05, b.thetaLen) * b.rows.length);
  const totalW = weights.reduce((a, b) => a + b, 0) || 1;

  // Allocate integer counts per sector matching totalCount exactly
  const counts = weights.map((w) => Math.max(1, Math.floor((w / totalW) * totalCount)));
  let assigned = counts.reduce((a, b) => a + b, 0);
  let idxFill = 0;
  while (assigned < totalCount) {
    counts[idxFill % counts.length]++;
    assigned++;
    idxFill++;
  }
  while (assigned > totalCount) {
    const maxI = counts.indexOf(Math.max(...counts));
    if (counts[maxI] <= 1) break;
    counts[maxI]--;
    assigned--;
  }

  let actualTotal = 0;
  for (let sIdx = 0; sIdx < sectors.length; sIdx++) {
    const band = sectors[sIdx];
    const count = counts[sIdx];
    if (count <= 0) continue;

    // Clone geometry wrapper sharing base vertex/index buffers so each sector owns its instanced attributes
    const sectorGeo = tracker.trackGeo(baseGeo.clone());
    const skinArr = new Float32Array(count * 3);
    const capArr = new Float32Array(count * 3);
    const seedArr = new Float32Array(count * 4);

    const inst = tracker.trackInst(new THREE.InstancedMesh(sectorGeo, mat, count));
    inst.frustumCulled = true;

    for (let i = 0; i < count; i++) {
      const row = band.rows[Math.floor(rand() * band.rows.length)];
      const theta = band.thetaStart + rand() * band.thetaLen;
      const rad = row[0] + (rand() - 0.5) * 0.55;
      const heightVar = 0.86 + rand() * 0.28;
      const widthVar = 0.88 + rand() * 0.22;
      dummy.position.set(Math.sin(theta) * rad, row[1] + (rand() - 0.5) * 0.04, -Math.cos(theta) * rad);
      dummy.rotation.set((rand() - 0.5) * 0.06, -theta + (rand() - 0.5) * 0.28, (rand() - 0.5) * 0.05);
      dummy.scale.set(widthVar, heightVar, widthVar);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);

      // Subtle per-spectator jersey brightness/hue jitter for natural crowd depth
      shirtTmp.copy(palette[Math.floor(rand() * palette.length)]);
      const lumJitter = 0.82 + rand() * 0.30;
      shirtTmp.multiplyScalar(lumJitter);
      inst.setColorAt(i, shirtTmp);

      const skin = skinPalette[Math.floor(rand() * skinPalette.length)];
      const i3 = i * 3;
      skinArr[i3] = skin.r;
      skinArr[i3 + 1] = skin.g;
      skinArr[i3 + 2] = skin.b;

      const cap = capPalette[Math.floor(rand() * capPalette.length)];
      capArr[i3] = cap.r;
      capArr[i3 + 1] = cap.g;
      capArr[i3 + 2] = cap.b;

      const i4 = i * 4;
      seedArr[i4] = rand();                 // cheer speed seed
      seedArr[i4 + 1] = rand() * Math.PI * 2; // wave phase
      seedArr[i4 + 2] = rand();             // cheer jump height weight
      seedArr[i4 + 3] = rand() > 0.56 ? 1.0 : 0.0; // cap/hat vs dark hair
    }

    sectorGeo.setAttribute('aSkinColor', new THREE.InstancedBufferAttribute(skinArr, 3));
    sectorGeo.setAttribute('aCapColor', new THREE.InstancedBufferAttribute(capArr, 3));
    sectorGeo.setAttribute('aCrowdSeed', new THREE.InstancedBufferAttribute(seedArr, 4));
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    inst.computeBoundingBox();
    inst.computeBoundingSphere();

    group.add(inst);
    actualTotal += count;
  }

  return { mesh: group, uniforms, count: actualTotal };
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

export interface SharedStadiumPbrMaps {
  concrete: PbrDetailMapPair;
  steel: PbrDetailMapPair;
}

/**
 * Allocates shared concrete and brushed-steel PBR detail maps once per stadium so
 * bowls, pavilions, trusses, dugouts, sightscreens, and all floodlight masts reuse
 * the same GPU textures without redundant VRAM copies.
 */
export function createSharedStadiumPbrMaps(
  tracker: ResourceTracker,
  maxAniso: number
): SharedStadiumPbrMaps {
  const safeAniso = Math.min(4, Math.max(1, maxAniso));
  const concrete = createConcretePbrMaps(safeAniso, 3, 2);
  const steel = createBrushedSteelPbrMaps(safeAniso, 1, 4);
  tracker.trackTex(concrete.normalMap);
  tracker.trackTex(concrete.roughnessMap);
  tracker.trackTex(steel.normalMap);
  tracker.trackTex(steel.roughnessMap);
  return { concrete, steel };
}

export function createBrickTexture(maxAniso: number, baseHex = '#8C3126'): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#C4B9A2'; // weathered lime mortar
  ctx.fillRect(0, 0, 256, 256);

  const base = new THREE.Color(baseHex);
  let seed = 4111;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  // Subtle sandy mortar mottling before laying bricks
  for (let i = 0; i < 900; i++) {
    ctx.fillStyle = rand() > 0.5 ? 'rgba(255,248,236,0.12)' : 'rgba(92,82,66,0.14)';
    ctx.fillRect(rand() * 256, rand() * 256, 2, 2);
  }

  const bh = 16;
  const bw = 32;
  for (let y = 0; y < 256; y += bh) {
    const off = (Math.floor(y / bh) % 2) * (bw * 0.5);
    for (let x = -bw; x < 256 + bw; x += bw) {
      const shade = 0.78 + rand() * 0.34;
      const warmShift = (rand() - 0.5) * 0.08;
      const col = base.clone().multiplyScalar(shade);
      col.r = Math.min(1, Math.max(0, col.r + warmShift));
      col.b = Math.min(1, Math.max(0, col.b - warmShift * 0.5));
      ctx.fillStyle = `#${col.getHexString()}`;
      ctx.fillRect(x + off + 1.5, y + 1.5, bw - 3, bh - 3);

      // Subtle top kiln edge highlight + bottom recess shadow inside each brick
      ctx.fillStyle = 'rgba(255,236,214,0.09)';
      ctx.fillRect(x + off + 2, y + 1.5, bw - 4, 2);
      ctx.fillStyle = 'rgba(28,14,10,0.12)';
      ctx.fillRect(x + off + 2, y + bh - 3, bw - 4, 1.5);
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

  // Soft tensioned panel luminance gradient between radial cables
  for (let x = 0; x < 256; x += 64) {
    const g = ctx.createLinearGradient(x, 0, x + 64, 0);
    g.addColorStop(0, 'rgba(148,163,184,0.12)');
    g.addColorStop(0.5, 'rgba(255,255,255,0.09)');
    g.addColorStop(1, 'rgba(148,163,184,0.12)');
    ctx.fillStyle = g;
    ctx.fillRect(x, 0, 64, 256);
  }

  // Fine woven architectural PTFE micro-texture
  ctx.fillStyle = 'rgba(100,116,139,0.035)';
  for (let y = 0; y < 256; y += 4) {
    ctx.fillRect(0, y, 256, 1);
  }

  // PTFE cable ribs & welded cross seams
  ctx.strokeStyle = seamHex;
  ctx.lineWidth = 3;
  for (let x = 0; x <= 256; x += 64) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, 256);
    ctx.stroke();
  }
  ctx.lineWidth = 1.5;
  ctx.globalAlpha = 0.5;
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

  // Subtle vertical sky-reflection gradient across panes + crisp aluminum mullions
  const skyPaneGrad = ctx.createLinearGradient(0, 14, 0, 112);
  skyPaneGrad.addColorStop(0, 'rgba(186,230,253,0.16)');
  skyPaneGrad.addColorStop(0.45, 'rgba(56,189,248,0.05)');
  skyPaneGrad.addColorStop(1, 'rgba(15,23,42,0.22)');
  ctx.fillStyle = skyPaneGrad;
  ctx.fillRect(0, 14, 512, 98);

  let seed = 6613;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let x = 0; x < 512; x += 32) {
    const lit = rand();
    if (lit > 0.34) {
      ctx.fillStyle = lit > 0.68 ? 'rgba(255,232,188,0.32)' : litHex;
      ctx.globalAlpha = lit > 0.68 ? 0.48 : 0.22;
      ctx.fillRect(x + 4, 20, 24, 86);
      ctx.globalAlpha = 1;
    }
    ctx.fillStyle = 'rgba(203,213,225,0.34)';
    ctx.fillRect(x, 0, 3, 128);
  }
  ctx.fillStyle = 'rgba(15,23,42,0.68)';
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
  classicTimber = false,
  sharedSteelPbr?: PbrDetailMapPair
): THREE.Group {
  const sightTex = tracker.trackTex(createSightscreenTexture(maxAniso, classicTimber ? '#F7F5EE' : '#EFF3F8'));
  const g = new THREE.Group();
  g.position.set(0, 0, -56.5);

  const frameMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      color: frameHex,
      normalMap: sharedSteelPbr?.normalMap ?? null,
      normalScale: new THREE.Vector2(0.24, 0.24),
      roughnessMap: sharedSteelPbr?.roughnessMap ?? null,
      roughness: sharedSteelPbr ? (classicTimber ? 1.0 : 0.96) : (classicTimber ? 0.72 : 0.42),
      metalness: classicTimber ? 0.06 : 0.48,
      envMapIntensity: classicTimber ? 0.35 : 0.68,
    })
  );
  const headerMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      color: headerHex,
      roughness: 0.45,
      metalness: classicTimber ? 0.06 : 0.24,
    })
  );
  const faceMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({ map: sightTex, roughness: 0.78, metalness: 0.02 })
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
  const cushions = tracker.trackInst(new THREE.InstancedMesh(geo, mat, cushionCount));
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

const VOLUMETRIC_BEAM_VERT = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;
  varying float vViewDist;

  void main() {
    vUv = uv;
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vWorldPos = worldPos.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    vViewDist = length(cameraPosition - worldPos.xyz);
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const VOLUMETRIC_BEAM_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uIntensity;
  uniform float uTime;
  uniform float uEdgePower;

  varying vec2 vUv;
  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;
  varying float vViewDist;

  void main() {
    vec3 N = normalize(vWorldNormal);
    vec3 V = normalize(cameraPosition - vWorldPos);
    float ndotv = abs(dot(N, V));

    // Dual-layer Fresnel falloff: soft outer atmospheric scatter + tighter inner core
    float outerGlow = pow(clamp(ndotv, 0.0, 1.0), uEdgePower);
    float innerCore = pow(clamp(ndotv, 0.0, 1.0), uEdgePower * 2.8) * 0.65;
    float edgeFade = clamp(outerGlow + innerCore, 0.0, 1.5);

    // Smooth axial falloff from lamp head (vUv.y = 1) toward outfield (vUv.y = 0)
    float topSoft = smoothstep(1.0, 0.84, vUv.y);
    float distFalloff = pow(clamp(vUv.y, 0.0, 1.0), 1.85);

    // Gentle fade before ground/seating height and near the camera to prevent hard cuts
    float groundFade = smoothstep(0.5, 9.0, vWorldPos.y);
    float nearFade = smoothstep(4.0, 18.0, vViewDist);

    // Seamless periodic ray flutes & subtle floating atmospheric dust shimmer (no texture reads)
    float rays = 0.86 + 0.14 * sin(vUv.x * 37.69911 + uTime * 0.18) * cos(vUv.x * 18.84956 - uTime * 0.11);
    float dust = 0.90 + 0.10 * sin(vUv.y * 22.0 - uTime * 0.45 + vUv.x * 12.56637);

    // Slightly warmer/brighter hot core near the luminaire bank
    vec3 beamColor = mix(uColor, vec3(1.0), 0.35 * pow(clamp(vUv.y, 0.0, 1.0), 2.5));
    float alpha = uIntensity * edgeFade * topSoft * distFalloff * groundFade * nearFade * rays * dust;

    if (alpha < 0.001) discard;
    gl_FragColor = vec4(beamColor, alpha);
  }
`;

/**
 * Computes mobile-friendly volumetric floodlight intensity from the stadium's halo opacity
 * so bright daytime skies stay crisp while dusk/night arenas get dramatic atmospheric shafts.
 */
export function computeVolumetricBeamIntensity(haloOpacity: number, scale = 1): number {
  const normalized = Math.max(0, Math.min(1, (haloOpacity - 0.16) / 0.34));
  return (0.025 + normalized * 0.105) * scale;
}

/**
 * Creates a tracked, additive custom GLSL ShaderMaterial for soft volumetric light shafts.
 */
export function createVolumetricBeamMaterial(
  tracker: ResourceTracker,
  color: THREE.ColorRepresentation,
  haloOpacity: number,
  intensityScale = 1,
  edgePower = 1.85
): THREE.ShaderMaterial {
  return tracker.trackMat(
    new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color(color) },
        uIntensity: { value: computeVolumetricBeamIntensity(haloOpacity, intensityScale) },
        uTime: _volumetricTimeUniform,
        uEdgePower: { value: edgePower },
      },
      vertexShader: VOLUMETRIC_BEAM_VERT,
      fragmentShader: VOLUMETRIC_BEAM_FRAG,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: true,
      fog: false,
    })
  );
}

export interface MastSharedAssets {
  concreteMat: THREE.MeshStandardMaterial;
  steelMat: THREE.MeshStandardMaterial;
  darkMat: THREE.MeshStandardMaterial;
  panelMat: THREE.MeshBasicMaterial;
  haloMat: THREE.SpriteMaterial;
  beamMat: THREE.ShaderMaterial | null;
}

/**
 * Allocates shared PBR maps, materials, halo sprite material, and volumetric beam material
 * once per stadium so 4–6 floodlight masts reuse zero duplicate GPU textures or materials.
 */
export function createMastSharedAssets(
  tracker: ResourceTracker,
  glowMat: THREE.MeshBasicMaterial,
  haloTex: THREE.CanvasTexture,
  ledTex: THREE.Texture,
  haloOpacity: number,
  towerHex = '#64748B',
  headHex = '#1E293B',
  sharedConcretePbr?: PbrDetailMapPair,
  sharedSteelPbr?: PbrDetailMapPair
): MastSharedAssets {
  const mastConcretePbr = sharedConcretePbr ?? (() => {
    const p = createConcretePbrMaps(2, 2, 1);
    tracker.trackTex(p.normalMap);
    tracker.trackTex(p.roughnessMap);
    return p;
  })();
  const mastSteelPbr = sharedSteelPbr ?? (() => {
    const p = createBrushedSteelPbrMaps(2, 1, 5);
    tracker.trackTex(p.normalMap);
    tracker.trackTex(p.roughnessMap);
    return p;
  })();

  const concreteMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      color: '#475569',
      normalMap: mastConcretePbr.normalMap,
      normalScale: new THREE.Vector2(0.45, 0.45),
      roughnessMap: mastConcretePbr.roughnessMap,
      roughness: 1.0,
      metalness: 0.04,
    })
  );
  const steelMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      color: towerHex,
      normalMap: mastSteelPbr.normalMap,
      normalScale: new THREE.Vector2(0.28, 0.28),
      roughnessMap: mastSteelPbr.roughnessMap,
      metalness: 0.64,
      roughness: 1.0,
      envMapIntensity: 0.78,
    })
  );
  const darkMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      color: headHex,
      normalMap: mastSteelPbr.normalMap,
      normalScale: new THREE.Vector2(0.22, 0.22),
      roughnessMap: mastSteelPbr.roughnessMap,
      metalness: 0.54,
      roughness: 1.0,
      envMapIntensity: 0.62,
    })
  );
  const panelMat = tracker.trackMat(
    new THREE.MeshBasicMaterial({ map: ledTex, color: glowMat.color })
  );
  const haloMat = tracker.trackMat(
    new THREE.SpriteMaterial({
      map: haloTex,
      transparent: true,
      opacity: haloOpacity,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    })
  );

  let beamMat: THREE.ShaderMaterial | null = null;
  if (haloOpacity >= 0.18) {
    beamMat = createVolumetricBeamMaterial(tracker, glowMat.color, haloOpacity);
  }

  return { concreteMat, steelMat, darkMat, panelMat, haloMat, beamMat };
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
  volumetricBeams = true,
  sharedAssets?: MastSharedAssets
): THREE.Group {
  const tower = new THREE.Group();
  tower.position.set(x, 0, z);
  tower.lookAt(0, 0, 0);

  const assets =
    sharedAssets ??
    createMastSharedAssets(tracker, glowMat, haloTex, ledTex, haloOpacity, towerHex, headHex);
  const { concreteMat, steelMat, darkMat, panelMat, haloMat, beamMat } = assets;

  // Concrete plinth anchored at y = 0
  const plinth = new THREE.Mesh(
    tracker.trackGeo(new THREE.CylinderGeometry(1.35, 1.75, 2.2, style === 'hex_modern' ? 6 : 8)),
    concreteMat
  );
  plinth.position.y = 1.1;
  tower.add(plinth);

  const segs = style === 'hex_modern' ? 6 : style === 'lattice_classic' ? 4 : 10;
  const dummy = new THREE.Object3D();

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
    const legs = tracker.trackInst(new THREE.InstancedMesh(legGeo, steelMat, 2));
    dummy.position.set(-1.3, height * 0.5, 0);
    dummy.rotation.set(0, 0, -0.04);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    legs.setMatrixAt(0, dummy.matrix);
    dummy.position.set(1.3, height * 0.5, 0);
    dummy.rotation.set(0, 0, 0.04);
    dummy.updateMatrix();
    legs.setMatrixAt(1, dummy.matrix);
    legs.instanceMatrix.needsUpdate = true;
    legs.computeBoundingBox();
    legs.computeBoundingSphere();
    tower.add(legs);

    const rungYs: number[] = [];
    for (let ry = 8; ry < height - 2; ry += 7) rungYs.push(ry);
    const rungGeo = tracker.trackGeo(new THREE.BoxGeometry(2.8, 0.35, 0.42));
    const rungs = tracker.trackInst(new THREE.InstancedMesh(rungGeo, darkMat, rungYs.length));
    for (let i = 0; i < rungYs.length; i++) {
      const ry = rungYs[i];
      const frac = ry / height;
      dummy.position.set(0, ry, 0);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1 - frac * 0.45, 1, 1);
      dummy.updateMatrix();
      rungs.setMatrixAt(i, dummy.matrix);
    }
    rungs.instanceMatrix.needsUpdate = true;
    rungs.computeBoundingBox();
    rungs.computeBoundingSphere();
    tower.add(rungs);
  } else {
    // Tapered steel monopole or hexagonal PCB-style pylon
    const pole = new THREE.Mesh(
      tracker.trackGeo(new THREE.CylinderGeometry(0.42, 1.06, height, segs)),
      steelMat
    );
    pole.position.y = height * 0.5 + 1.0;
    tower.add(pole);

    const fracs = [0.35, 0.65, 0.88];
    const collarGeo = tracker.trackGeo(new THREE.CylinderGeometry(1.0, 1.0, 0.42, segs));
    const collars = tracker.trackInst(new THREE.InstancedMesh(collarGeo, darkMat, fracs.length));
    for (let i = 0; i < fracs.length; i++) {
      const frac = fracs[i];
      const sc = 0.96 - frac * 0.42;
      dummy.position.set(0, height * frac, 0);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(sc, 1, sc);
      dummy.updateMatrix();
      collars.setMatrixAt(i, dummy.matrix);
    }
    collars.instanceMatrix.needsUpdate = true;
    collars.computeBoundingBox();
    collars.computeBoundingSphere();
    tower.add(collars);
  }

  const headY = height + 0.4;
  const headZ = style === 'curved_lords' ? 3.4 : 0.7;

  // Instanced Y-struts supporting luminaire head
  const strutGeo = tracker.trackGeo(new THREE.BoxGeometry(0.45, 3.6, 0.5));
  const struts = tracker.trackInst(new THREE.InstancedMesh(strutGeo, darkMat, 2));
  dummy.position.set(-1.35 * headScale, headY - 2.1, headZ - 0.25);
  dummy.rotation.set(0, 0, -0.34);
  dummy.scale.set(1, 1, 1);
  dummy.updateMatrix();
  struts.setMatrixAt(0, dummy.matrix);
  dummy.position.set(1.35 * headScale, headY - 2.1, headZ - 0.25);
  dummy.rotation.set(0, 0, 0.34);
  dummy.updateMatrix();
  struts.setMatrixAt(1, dummy.matrix);
  struts.instanceMatrix.needsUpdate = true;
  struts.computeBoundingBox();
  struts.computeBoundingSphere();
  tower.add(struts);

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

  const panel = new THREE.Mesh(
    tracker.trackGeo(new THREE.PlaneGeometry(headW * 0.88, headH * 0.82)),
    panelMat
  );
  panel.position.set(0, headY, headZ + 0.7);
  panel.rotation.x = 0.30;
  tower.add(panel);

  const halo = new THREE.Sprite(haloMat);
  halo.position.set(0, headY, headZ + 2.0);
  halo.scale.set(22 * headScale, 17 * headScale, 1);
  tower.add(halo);
  haloSpritesOut.push(halo);

  // Volumetric GLSL light shaft radiating inward & downward toward center square on overcast/dusk/night matches
  if (beamMat) {
    const beamConeGeo = tracker.trackGeo(
      new THREE.CylinderGeometry(2.7 * headScale, 15.5 * headScale, 60, 24, 1, true)
    );
    beamConeGeo.translate(0, -30, 0);
    const beam = new THREE.Mesh(beamConeGeo, beamMat);
    beam.position.set(0, headY - 0.5, headZ + 1.1);
    beam.rotation.x = -1.14;
    beam.renderOrder = 2;
    beam.visible = volumetricBeams;
    tower.add(beam);
    if (beamMeshesOut) beamMeshesOut.push(beam);
  }

  return tower;
}

/**
 * Adds two authentic team dugout shelters on the East/West boundary flanks (r = 62.6m)
 * plus four compact broadcast tripod TV cameras positioned safely outside the boundary rope.
 * All repeated geometry is GPU-instanced (11 draw calls total vs. 60 individual meshes).
 */
export function createFieldDugoutsAndBroadcast(
  tracker: ResourceTracker,
  maxAniso: number,
  homeTeamHex = '#1D4ED8',
  awayTeamHex = '#EAB308',
  sharedPbr?: SharedStadiumPbrMaps
): THREE.Group {
  const root = new THREE.Group();
  root.name = 'dugouts_and_broadcast_instanced';
  const concretePbr = sharedPbr?.concrete ?? (() => {
    const p = createConcretePbrMaps(Math.min(4, maxAniso), 4, 2);
    tracker.trackTex(p.normalMap);
    tracker.trackTex(p.roughnessMap);
    return p;
  })();
  const steelPbr = sharedPbr?.steel ?? (() => {
    const p = createBrushedSteelPbrMaps(Math.min(4, maxAniso), 2, 2);
    tracker.trackTex(p.normalMap);
    tracker.trackTex(p.roughnessMap);
    return p;
  })();

  const deckMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      color: '#1E293B',
      normalMap: concretePbr.normalMap,
      normalScale: new THREE.Vector2(0.4, 0.4),
      roughnessMap: concretePbr.roughnessMap,
      roughness: 1.0,
      metalness: 0.04,
    })
  );
  const frameMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      color: '#475569',
      normalMap: steelPbr.normalMap,
      normalScale: new THREE.Vector2(0.26, 0.26),
      roughnessMap: steelPbr.roughnessMap,
      roughness: 1.0,
      metalness: 0.64,
      envMapIntensity: 0.78,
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
  const seatSharedMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({ color: '#FFFFFF', roughness: 0.48, metalness: 0.06 })
  );

  // Shared dugout geometries
  const padGeo = tracker.trackGeo(new THREE.BoxGeometry(6.8, 0.14, 2.2));
  const postGeo = tracker.trackGeo(new THREE.CylinderGeometry(0.05, 0.05, 2.15, 6));
  const roofGeo = tracker.trackGeo(
    new THREE.CylinderGeometry(1.16, 1.16, 6.7, 10, 1, true, Math.PI * 0.22, Math.PI * 0.68)
  );
  roofGeo.rotateZ(Math.PI / 2);
  const backPanelGeo = tracker.trackGeo(new THREE.BoxGeometry(6.5, 1.55, 0.08));
  const seatBaseGeo = tracker.trackGeo(new THREE.BoxGeometry(0.54, 0.16, 0.50));
  const seatBackGeo = tracker.trackGeo(new THREE.BoxGeometry(0.52, 0.68, 0.12));

  const dugouts: Array<{ theta: number; hex: string }> = [
    { theta: 1.48, hex: homeTeamHex },
    { theta: -1.48, hex: awayTeamHex },
  ];

  const padsInst = tracker.trackInst(new THREE.InstancedMesh(padGeo, deckMat, dugouts.length));
  const postsInst = tracker.trackInst(new THREE.InstancedMesh(postGeo, frameMat, dugouts.length * 3));
  const roofsInst = tracker.trackInst(new THREE.InstancedMesh(roofGeo, canopyMat, dugouts.length));
  const backsInst = tracker.trackInst(new THREE.InstancedMesh(backPanelGeo, trimWhiteMat, dugouts.length));
  const seatBasesInst = tracker.trackInst(new THREE.InstancedMesh(seatBaseGeo, seatSharedMat, dugouts.length * 5));
  const seatBacksInst = tracker.trackInst(new THREE.InstancedMesh(seatBackGeo, seatSharedMat, dugouts.length * 5));

  const parentObj = new THREE.Object3D();
  const childObj = new THREE.Object3D();
  const worldMat = new THREE.Matrix4();
  const seatColor = new THREE.Color();
  const postXs = [-3.2, 0, 3.2];

  let postIdx = 0;
  let seatIdx = 0;
  for (let dIdx = 0; dIdx < dugouts.length; dIdx++) {
    const d = dugouts[dIdx];
    const r = 62.65;
    parentObj.position.set(Math.sin(d.theta) * r, 0, -Math.cos(d.theta) * r);
    parentObj.lookAt(0, 0, 0);
    parentObj.scale.set(1, 1, 1);
    parentObj.updateMatrix();

    // Pad
    childObj.position.set(0, 0.07, 0);
    childObj.rotation.set(0, 0, 0);
    childObj.scale.set(1, 1, 1);
    childObj.updateMatrix();
    worldMat.multiplyMatrices(parentObj.matrix, childObj.matrix);
    padsInst.setMatrixAt(dIdx, worldMat);

    // Roof canopy
    childObj.position.set(0, 1.42, -0.18);
    childObj.updateMatrix();
    worldMat.multiplyMatrices(parentObj.matrix, childObj.matrix);
    roofsInst.setMatrixAt(dIdx, worldMat);

    // Back panel
    childObj.position.set(0, 1.0, -0.82);
    childObj.updateMatrix();
    worldMat.multiplyMatrices(parentObj.matrix, childObj.matrix);
    backsInst.setMatrixAt(dIdx, worldMat);

    // 3 structural posts
    for (let p = 0; p < postXs.length; p++) {
      childObj.position.set(postXs[p], 1.15, -0.78);
      childObj.rotation.set(0, 0, 0);
      childObj.updateMatrix();
      worldMat.multiplyMatrices(parentObj.matrix, childObj.matrix);
      postsInst.setMatrixAt(postIdx++, worldMat);
    }

    // 5 team-colored dugout seats
    seatColor.set(d.hex);
    for (let s = 0; s < 5; s++) {
      const sx = -2.2 + s * 1.1;
      childObj.position.set(sx, 0.44, -0.22);
      childObj.rotation.set(0, 0, 0);
      childObj.updateMatrix();
      worldMat.multiplyMatrices(parentObj.matrix, childObj.matrix);
      seatBasesInst.setMatrixAt(seatIdx, worldMat);
      seatBasesInst.setColorAt(seatIdx, seatColor);

      childObj.position.set(sx, 0.78, -0.46);
      childObj.rotation.set(-0.12, 0, 0);
      childObj.updateMatrix();
      worldMat.multiplyMatrices(parentObj.matrix, childObj.matrix);
      seatBacksInst.setMatrixAt(seatIdx, worldMat);
      seatBacksInst.setColorAt(seatIdx, seatColor);
      seatIdx++;
    }
  }

  // 4 Compact Broadcast Tripod TV Cameras framing square / fine-leg / long-on
  const camBodyMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({ color: '#E2E8F0', roughness: 0.34, metalness: 0.25 })
  );
  const lensGlassMat = tracker.trackMat(
    new THREE.MeshPhysicalMaterial({
      color: '#0B1324',
      roughness: 0.08,
      metalness: 0.14,
      clearcoat: 1.0,
      clearcoatRoughness: 0.05,
      ior: 1.52,
      reflectivity: 0.94,
      envMapIntensity: 0.96,
    })
  );
  const tallyMat = tracker.trackMat(new THREE.MeshBasicMaterial({ color: '#EF4444' }));

  const legGeo = tracker.trackGeo(new THREE.CylinderGeometry(0.025, 0.02, 1.32, 5));
  const bodyGeo = tracker.trackGeo(new THREE.BoxGeometry(0.32, 0.28, 0.56));
  const barrelGeo = tracker.trackGeo(new THREE.CylinderGeometry(0.11, 0.095, 0.46, 10));
  barrelGeo.rotateX(Math.PI / 2);
  const glassGeo = tracker.trackGeo(new THREE.CircleGeometry(0.095, 10));
  const tallyGeo = tracker.trackGeo(new THREE.SphereGeometry(0.032, 6, 6));

  const camAngles = [-2.38, -0.72, 0.72, 2.38];
  const legsInst = tracker.trackInst(new THREE.InstancedMesh(legGeo, frameMat, camAngles.length * 3));
  const bodiesInst = tracker.trackInst(new THREE.InstancedMesh(bodyGeo, camBodyMat, camAngles.length));
  const barrelsInst = tracker.trackInst(new THREE.InstancedMesh(barrelGeo, camBodyMat, camAngles.length));
  const lensesInst = tracker.trackInst(new THREE.InstancedMesh(glassGeo, lensGlassMat, camAngles.length));
  const talliesInst = tracker.trackInst(new THREE.InstancedMesh(tallyGeo, tallyMat, camAngles.length));

  const legSpecs: Array<[number, number, number, number]> = [
    [-0.24, -0.18, 0.18, -0.22],
    [0.24, -0.18, 0.18, 0.22],
    [0, 0.28, -0.24, 0],
  ];

  let legIdx = 0;
  for (let cIdx = 0; cIdx < camAngles.length; cIdx++) {
    const ang = camAngles[cIdx];
    const r = 62.4;
    parentObj.position.set(Math.sin(ang) * r, 0, -Math.cos(ang) * r);
    parentObj.lookAt(0, 1.0, 0);
    parentObj.scale.set(1, 1, 1);
    parentObj.updateMatrix();

    for (let l = 0; l < legSpecs.length; l++) {
      const [lx, lz, rx, rz] = legSpecs[l];
      childObj.position.set(lx, 0.64, lz);
      childObj.rotation.set(rx, 0, rz);
      childObj.scale.set(1, 1, 1);
      childObj.updateMatrix();
      worldMat.multiplyMatrices(parentObj.matrix, childObj.matrix);
      legsInst.setMatrixAt(legIdx++, worldMat);
    }

    childObj.position.set(0, 1.38, -0.05);
    childObj.rotation.set(0, 0, 0);
    childObj.updateMatrix();
    worldMat.multiplyMatrices(parentObj.matrix, childObj.matrix);
    bodiesInst.setMatrixAt(cIdx, worldMat);

    childObj.position.set(0, 1.38, 0.36);
    childObj.updateMatrix();
    worldMat.multiplyMatrices(parentObj.matrix, childObj.matrix);
    barrelsInst.setMatrixAt(cIdx, worldMat);

    childObj.position.set(0, 1.38, 0.595);
    childObj.updateMatrix();
    worldMat.multiplyMatrices(parentObj.matrix, childObj.matrix);
    lensesInst.setMatrixAt(cIdx, worldMat);

    childObj.position.set(0, 1.56, 0.14);
    childObj.updateMatrix();
    worldMat.multiplyMatrices(parentObj.matrix, childObj.matrix);
    talliesInst.setMatrixAt(cIdx, worldMat);
  }

  const allInst = [
    padsInst,
    postsInst,
    roofsInst,
    backsInst,
    seatBasesInst,
    seatBacksInst,
    legsInst,
    bodiesInst,
    barrelsInst,
    lensesInst,
    talliesInst,
  ];
  for (const im of allInst) {
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    im.computeBoundingBox();
    im.computeBoundingSphere();
    root.add(im);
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
  const inst = tracker.trackInst(new THREE.InstancedMesh(boxGeo, bMat, count));
  const capCount = Math.ceil(count / 3);
  const caps = tracker.trackInst(new THREE.InstancedMesh(boxGeo, wMat, capCount));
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
  mat.customProgramCacheKey = () => `foliage-wind-${amplitude.toFixed(3)}`;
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
  const trunks = tracker.trackInst(new THREE.InstancedMesh(trunkGeo, trunkMat, count));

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
  const crowns = tracker.trackInst(new THREE.InstancedMesh(crownGeo, crownMat, count));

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
  const trunks = tracker.trackInst(new THREE.InstancedMesh(trunkGeo, trunkMat, count));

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
  const cones = tracker.trackInst(new THREE.InstancedMesh(coneGeo, coneMat, count));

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

export interface GrassTuftArc {
  thetaStart: number;
  thetaLen: number;
  rMin: number;
  rMax: number;
  yBase: number;
  ySlope?: number; // extra y per (r - rMin)
  count: number;
}

/**
 * GPU-instanced low-poly crossed grass blade tufts placed outside the playing field
 * (boundary verge, landscaped garden banks, and grassy berms) with wind sway via shared
 * `_stadiumWindUniform` and per-instance color variation. 1 draw call per arc group.
 */
export function createInstancedGrassTufts(
  tracker: ResourceTracker,
  arcs: GrassTuftArc[],
  paletteHexes = ['#2D5E27', '#396E2F', '#254F22', '#477E34', '#31642B'],
  seedInit = 4177
): THREE.Group {
  const g = new THREE.Group();
  g.name = 'instanced_grass_tufts';
  const totalCount = arcs.reduce((acc, a) => acc + Math.max(0, a.count), 0);
  if (totalCount === 0) return g;

  // Compact indexed 2-plane crossed grass clump (6 vertices per tuft, tapered tips)
  const positions = new Float32Array([
    // Blade pair A
    -0.22, 0.0, 0.0,   0.22, 0.0, 0.0,   0.0, 0.44, 0.0,
    // Blade pair B (rotated ~90 deg)
    0.0, 0.0, -0.22,   0.0, 0.0, 0.22,   0.0, 0.40, 0.0,
    // Blade pair C (diagonal slight lean)
    -0.16, 0.0, -0.15, 0.16, 0.0, 0.15,  0.05, 0.36, -0.04,
  ]);
  const normals = new Float32Array([
    0, 0.45, 0.9,  0, 0.45, 0.9,  0, 0.95, 0.3,
    0.9, 0.45, 0,  0.9, 0.45, 0,  0.3, 0.95, 0,
    -0.65, 0.45, 0.6, -0.65, 0.45, 0.6, 0.0, 0.95, 0.3,
  ]);
  const geo = tracker.trackGeo(new THREE.BufferGeometry());
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setIndex([0, 1, 2, 3, 4, 5, 6, 7, 8]);

  const mat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      color: '#FFFFFF',
      roughness: 0.92,
      metalness: 0.0,
      side: THREE.DoubleSide,
      envMapIntensity: 0.18,
    })
  );
  mat.customProgramCacheKey = () => 'instanced-grass-wind-v1';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uWindTime = _stadiumWindUniform;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nuniform float uWindTime;`)
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         #ifdef USE_INSTANCING
           float gPhase = instanceMatrix[3][0] * 0.31 + instanceMatrix[3][2] * 0.27;
           float gSway = sin(uWindTime * 1.9 + gPhase) * 0.045 + sin(uWindTime * 3.1 + gPhase * 1.4) * 0.015;
           float tipMask = smoothstep(0.0, 0.40, position.y);
           transformed.x += gSway * tipMask;
           transformed.z += cos(uWindTime * 1.5 + gPhase) * 0.028 * tipMask;
         #endif`
      );
  };

  let seed = seedInit;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  const palette = paletteHexes.map((h) => new THREE.Color(h));
  const dummy = new THREE.Object3D();
  const cTmp = new THREE.Color();

  // Group wide arcs into angular chunks for frustum culling (max 2..4 draw calls)
  for (const arc of arcs) {
    if (arc.count <= 0) continue;
    const chunks = Math.max(1, Math.ceil(arc.thetaLen / (Math.PI * 0.7)));
    const perChunk = Math.ceil(arc.count / chunks);
    const stepLen = arc.thetaLen / chunks;
    let remaining = arc.count;

    for (let c = 0; c < chunks && remaining > 0; c++) {
      const n = Math.min(perChunk, remaining);
      remaining -= n;
      const tStart = arc.thetaStart + c * stepLen;
      const inst = tracker.trackInst(new THREE.InstancedMesh(geo, mat, n));
      inst.frustumCulled = true;
      inst.receiveShadow = false;
      inst.castShadow = false;

      for (let i = 0; i < n; i++) {
        const theta = tStart + rand() * stepLen;
        const r = arc.rMin + rand() * (arc.rMax - arc.rMin);
        const y = arc.yBase + (arc.ySlope ?? 0) * (r - arc.rMin);
        const sW = 0.85 + rand() * 0.65;
        const sH = 0.65 + rand() * 0.90;
        dummy.position.set(Math.sin(theta) * r, y, -Math.cos(theta) * r);
        dummy.rotation.set((rand() - 0.5) * 0.14, rand() * Math.PI * 2, (rand() - 0.5) * 0.14);
        dummy.scale.set(sW, sH, sW);
        dummy.updateMatrix();
        inst.setMatrixAt(i, dummy.matrix);

        cTmp.copy(palette[Math.floor(rand() * palette.length)]);
        cTmp.multiplyScalar(0.84 + rand() * 0.30);
        inst.setColorAt(i, cTmp);
      }
      inst.instanceMatrix.needsUpdate = true;
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
      inst.computeBoundingBox();
      inst.computeBoundingSphere();
      g.add(inst);
    }
  }
  return g;
}

/**
 * Counts mesh / instancedMesh objects, total instances, unique materials, vertices,
 * and estimated GPU instance buffer memory inside a built stadium group.
 */
export function countGroupDrawStats(group: THREE.Group): {
  meshCount: number;
  instancedMeshCount: number;
  instanceCount: number;
  materialCount: number;
  vertexCount: number;
  estimatedInstanceMemBytes: number;
} {
  let meshCount = 0;
  let instancedMeshCount = 0;
  let instanceCount = 0;
  let vertexCount = 0;
  let estimatedInstanceMemBytes = 0;
  const materials = new Set<THREE.Material>();

  group.traverse((o) => {
    if (o instanceof THREE.InstancedMesh) {
      instancedMeshCount++;
      instanceCount += o.count;
      const posAttr = o.geometry.attributes.position;
      if (posAttr) vertexCount += posAttr.count * o.count;
      estimatedInstanceMemBytes += o.instanceMatrix.array.byteLength;
      if (o.instanceColor) estimatedInstanceMemBytes += o.instanceColor.array.byteLength;
      for (const attr of Object.values(o.geometry.attributes)) {
        if (attr instanceof THREE.InstancedBufferAttribute) {
          estimatedInstanceMemBytes += attr.array.byteLength;
        }
      }
    } else if (o instanceof THREE.Mesh) {
      meshCount++;
      const posAttr = o.geometry.attributes.position;
      if (posAttr) vertexCount += posAttr.count;
    }
    if ('material' in o && o.material) {
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (m instanceof THREE.Material) materials.add(m);
      }
    }
  });
  return {
    meshCount,
    instancedMeshCount,
    instanceCount,
    materialCount: materials.size,
    vertexCount,
    estimatedInstanceMemBytes,
  };
}
