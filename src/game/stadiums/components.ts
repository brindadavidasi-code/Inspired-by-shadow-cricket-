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
const _mistTimeUniform = { value: 0 };

/** Advances shared exterior foliage wind-sway clock (zero allocations). */
export function setStadiumWindTime(nowS: number): void {
  _stadiumWindUniform.value = nowS;
}

/** Advances shared floodlight volumetric dust/shimmer clock (zero allocations). */
export function setVolumetricLightTime(nowS: number): void {
  _volumetricTimeUniform.value = nowS;
}

/** Advances shared drifting atmospheric mist clock (zero allocations). */
export function setMistTime(nowS: number): void {
  _mistTimeUniform.value = nowS;
}

function mergeSimpleGeometries(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const nonIndexed = geos.map((g) => (g.index ? g.toNonIndexed() : g.clone()));
  let totalVerts = 0;
  let hasColors = false;
  for (const g of nonIndexed) {
    totalVerts += g.attributes.position.count;
    if (g.attributes.color) hasColors = true;
  }

  const posArr = new Float32Array(totalVerts * 3);
  const normArr = new Float32Array(totalVerts * 3);
  const uvArr = new Float32Array(totalVerts * 2);
  const colArr = hasColors ? new Float32Array(totalVerts * 3) : null;

  let offset = 0;
  for (const g of nonIndexed) {
    if (!g.attributes.normal) g.computeVertexNormals();
    const pos = g.attributes.position;
    const norm = g.attributes.normal;
    const uv = g.attributes.uv;
    const col = g.attributes.color;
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
      if (colArr) {
        if (col) {
          colArr[i3] = col.getX(i);
          colArr[i3 + 1] = col.getY(i);
          colArr[i3 + 2] = col.getZ(i);
        } else {
          colArr[i3] = 1;
          colArr[i3 + 1] = 1;
          colArr[i3 + 2] = 1;
        }
      }
    }
    offset += pos.count;
    g.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normArr, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uvArr, 2));
  if (colArr) {
    merged.setAttribute('color', new THREE.BufferAttribute(colArr, 3));
  }
  return merged;
}

function bakeVertexVerticalAo(
  geo: THREE.BufferGeometry,
  bottomAo: number,
  topAo: number,
  coreAo = 0.08
): THREE.BufferGeometry {
  geo.computeBoundingBox();
  const bb = geo.boundingBox!;
  const minY = bb.min.y;
  const spanY = Math.max(0.01, bb.max.y - minY);
  const pos = geo.attributes.position;
  if (!geo.attributes.normal) geo.computeVertexNormals();
  const norm = geo.attributes.normal;
  const maxR = Math.max(
    0.1,
    Math.hypot(
      Math.max(Math.abs(bb.max.x), Math.abs(bb.min.x)),
      Math.max(Math.abs(bb.max.z), Math.abs(bb.min.z))
    )
  );
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const yFrac = Math.max(0, Math.min(1, (pos.getY(i) - minY) / spanY));
    const nUp = Math.max(0, Math.min(1, norm.getY(i) * 0.5 + 0.5));
    const radial = Math.min(1, Math.hypot(pos.getX(i), pos.getZ(i)) / maxR);
    const shade = Math.max(
      0.32,
      Math.min(1.0, bottomAo + (topAo - bottomAo) * (yFrac * 0.65 + nUp * 0.35) - (1 - radial) * coreAo)
    );
    const i3 = i * 3;
    colors[i3] = shade;
    colors[i3 + 1] = shade;
    colors[i3 + 2] = shade;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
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
 * `aPartId` scalar (0 = torso/collar, 1 = face/head, 2 = hair/cap, 3 = left arm, 4 = right arm)
 * plus baked vertical/crease vertex AO (`color`) for realistic crowd depth separation.
 */
function mergeIndexedWithPartIds(
  parts: Array<{ geo: THREE.BufferGeometry; partId: number; aoMul?: number }>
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
  const colArr = new Float32Array(totalVerts * 3);
  const partArr = new Float32Array(totalVerts);
  const idxArr = totalVerts > 65535 ? new Uint32Array(totalIndices) : new Uint16Array(totalIndices);

  let vOffset = 0;
  let iOffset = 0;
  for (const { geo, partId, aoMul = 1.0 } of parts) {
    const pos = geo.attributes.position;
    const norm = geo.attributes.normal;
    const uv = geo.attributes.uv;
    for (let i = 0; i < pos.count; i++) {
      const dst = vOffset + i;
      const dst3 = dst * 3;
      const dst2 = dst * 2;
      const px = pos.getX(i);
      const py = pos.getY(i);
      const pz = pos.getZ(i);
      posArr[dst3] = px;
      posArr[dst3 + 1] = py;
      posArr[dst3 + 2] = pz;
      normArr[dst3] = norm.getX(i);
      normArr[dst3 + 1] = norm.getY(i);
      normArr[dst3 + 2] = norm.getZ(i);
      if (uv) {
        uvArr[dst2] = uv.getX(i);
        uvArr[dst2 + 1] = uv.getY(i);
      }
      partArr[dst] = partId;

      // Seated lap-to-crown AO curve (darker lap/underarm crevices, brighter sunlit shoulders & crown)
      const hFrac = Math.max(0, Math.min(1, py / 0.80));
      const baseAo = (0.64 + hFrac * 0.40) * aoMul;
      const aoClamped = Math.max(0.52, Math.min(1.06, baseAo));
      colArr[dst3] = aoClamped;
      colArr[dst3 + 1] = aoClamped;
      colArr[dst3 + 2] = aoClamped;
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
  merged.setAttribute('color', new THREE.BufferAttribute(colArr, 3));
  merged.setAttribute('aPartId', new THREE.BufferAttribute(partArr, 1));
  merged.setIndex(new THREE.BufferAttribute(idxArr, 1));
  return merged;
}

/**
 * Priority 3C: Compact indexed articulated spectator bust (~146 vertices, ~124 triangles)
 * with torso, shoulders, face, cap/hair, left/right arms (`partId` 3 & 4), and baked vertex AO.
 * Anchored at y = 0.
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

  // Relaxed left & right arms extending forward-downward from shoulder anchors (+-0.25, 0.45, 0.02)
  const armL = new THREE.CylinderGeometry(0.056, 0.044, 0.36, 5, 1, false);
  armL.rotateX(0.32);
  armL.rotateZ(-0.12);
  armL.translate(-0.27, 0.29, 0.06);

  const armR = new THREE.CylinderGeometry(0.056, 0.044, 0.36, 5, 1, false);
  armR.rotateX(0.32);
  armR.rotateZ(0.12);
  armR.translate(0.27, 0.29, 0.06);

  const merged = mergeIndexedWithPartIds([
    { geo: torso, partId: 0, aoMul: 0.96 },
    { geo: shoulders, partId: 0, aoMul: 1.04 },
    { geo: face, partId: 1, aoMul: 0.98 },
    { geo: crown, partId: 2, aoMul: 1.02 },
    { geo: armL, partId: 3, aoMul: 0.92 },
    { geo: armR, partId: 4, aoMul: 0.92 },
  ]);
  torso.dispose();
  shoulders.dispose();
  face.dispose();
  crown.dispose();
  armL.dispose();
  armR.dispose();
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
 * Sectorized GPU-instanced crowd with articulated raised cheering arms, clapping/sway idle motion,
 * rolling 360° stadium wave, per-instance jersey/skin/cap colors, team-jersey blending, and baked AO.
 * Splits full-circle or multi-stand arcs into frustum-culled `InstancedMesh` chunks so stands
 * behind the 9:16 portrait camera are culled automatically on mobile GPUs.
 */
export function createInstancedCrowdFromBands(
  bands: CrowdBand[],
  baseCount: number,
  paletteHexes: string[],
  tracker: ResourceTracker,
  seedInit = 8821,
  densityMultiplier = CROWD_INSTANCED_DENSITY_MULTIPLIER,
  homeTeamHex?: string,
  awayTeamHex?: string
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
      vertexColors: true,
      roughness: 0.80,
      metalness: 0.02,
      envMapIntensity: 0.24,
    })
  );
  mat.customProgramCacheKey = () => 'instanced-crowd-multipart-v3';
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
         varying float vVertAo;
         varying float vSleeveFrac;
         varying vec3 vSkinCol;
         varying vec3 vCapCol;
         varying float vHasCap;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         vPartId = aPartId;
         #ifdef USE_COLOR
           vVertAo = color.r;
         #else
           vVertAo = 1.0;
         #endif
         vSleeveFrac = smoothstep(0.24, 0.42, position.y);
         #ifdef USE_INSTANCING
           vSkinCol = aSkinColor;
           vCapCol = aCapColor;
           vHasCap = aCrowdSeed.w;
           vec2 instXZ = vec2(instanceMatrix[3][0], instanceMatrix[3][2]);
           float bowlAngle = atan(instXZ.x, instXZ.y);
           float instRand = aCrowdSeed.x;
           float speed = 0.72 + instRand * 0.65;
           float phase = aCrowdSeed.y + bowlAngle * 1.4;
           float wave = sin(uCrowdTime * (1.85 + uCrowdExcite * 3.1) * speed + phase);
           float rollingWave = pow(max(0.0, sin(uCrowdTime * 2.1 - bowlAngle * 2.0)), 4.0) * uCrowdExcite;

           // Articulated shoulder-pivoted arm gestures: gentle clap/fidget when calm -> overhead cheers on big moments
           if (aPartId > 2.5) {
             float sideSign = aPartId > 3.5 ? 1.0 : -1.0;
             vec3 shPivot = vec3(sideSign * 0.25, 0.45, 0.02);
             vec3 rel = transformed - shPivot;
             float clapMask = step(0.68, instRand);
             float calmClap = clapMask * (0.28 + 0.22 * sin(uCrowdTime * (6.2 + instRand * 2.0) + phase));
             float exciteRaise = clamp((uCrowdExcite - 0.16) * 1.25, 0.0, 1.0) * (0.68 + 0.32 * max(0.0, wave));
             float cheerArmAngle = max(calmClap * (1.0 - clamp(uCrowdExcite * 1.4, 0.0, 0.85)), exciteRaise * (1.85 + aCrowdSeed.z * 0.55) + rollingWave * 1.35);
             float cA = cos(cheerArmAngle * sideSign);
             float sA = sin(cheerArmAngle * sideSign);
             vec3 rotRel = vec3(rel.x * cA - rel.y * sA, rel.x * sA + rel.y * cA, rel.z);
             // Slight inward clap convergence when cheering/clapping
             rotRel.z += clamp(cheerArmAngle * 0.08, 0.0, 0.16);
             transformed = shPivot + rotRel;
           }

           float upperMask = smoothstep(0.08, 0.68, position.y);
           // Natural subtle seated shift when calm; staggered cheering stand-ups on big hits
           float cheerLift = max(0.0, wave) * (0.008 + uCrowdExcite * (0.068 + aCrowdSeed.z * 0.105));
           transformed.y += (cheerLift + rollingWave * 0.072) * upperMask;
           transformed.x += sin(uCrowdTime * 1.25 * speed + phase * 1.7) * (0.012 + uCrowdExcite * 0.022) * upperMask;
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
         varying float vVertAo;
         varying float vSleeveFrac;
         varying vec3 vSkinCol;
         varying vec3 vCapCol;
         varying float vHasCap;`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
         if (vPartId > 2.5) {
           // Short-sleeved jersey upper arm blending cleanly into skin forearm with baked AO
           diffuseColor.rgb = mix(vSkinCol * vVertAo, diffuseColor.rgb, vSleeveFrac);
         } else if (vPartId > 1.5) {
           diffuseColor.rgb = (vHasCap > 0.5 ? vCapCol : vSkinCol * 0.22) * vVertAo;
         } else if (vPartId > 0.5) {
           diffuseColor.rgb = vSkinCol * vVertAo;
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

  const effectiveHexes = [...paletteHexes];
  if (homeTeamHex) effectiveHexes.push(homeTeamHex, homeTeamHex);
  if (awayTeamHex) effectiveHexes.push(awayTeamHex);

  const palette = effectiveHexes.map((hex) => new THREE.Color(hex));
  const skinPalette = DEFAULT_SKIN_TONES.map((hex) => new THREE.Color(hex));
  const capPalette = [
    ...DEFAULT_CAP_TONES.map((hex) => new THREE.Color(hex)),
    ...palette.slice(0, 4),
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
      seedArr[i4 + 3] = rand() > 0.54 ? 1.0 : 0.0; // cap/hat vs dark hair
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
  const darker = base.clone().multiplyScalar(0.66);
  const lighter = base.clone().multiplyScalar(1.18);
  const tierColors = [
    `#${base.getHexString()}`,
    `#${darker.getHexString()}`,
    `#${lighter.getHexString()}`,
  ];

  ctx.fillStyle = `#${darker.clone().multiplyScalar(0.62).getHexString()}`;
  ctx.fillRect(0, 0, w, h);

  let seed = seedInit;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  const rowH = h / rows;
  const seatPitch = 6;
  const seatColTmp = new THREE.Color();
  for (let row = 0; row < rows; row++) {
    const ry = row * rowH;
    // Step concrete deck + individual molded seat shells across row
    ctx.fillStyle = tierColors[row % tierColors.length];
    ctx.fillRect(0, ry, w, rowH - 2);

    // Subtle section-wise & per-seat sun-fade/backrest variation preserving venue identity
    const bayShift = ((row % 3) - 1) * 0.04;
    for (let x = 2; x < w - 2; x += seatPitch) {
      if (x % 128 < 14) continue;
      const fade = 0.88 + rand() * 0.24 + bayShift;
      seatColTmp.copy(base).multiplyScalar(fade);
      ctx.fillStyle = `#${seatColTmp.getHexString()}`;
      ctx.fillRect(x, ry + 1.5, seatPitch - 1.5, Math.max(3, rowH - 5));
      // Molded seat top-lip highlight + backrest crevice shadow
      ctx.fillStyle = 'rgba(255,255,255,0.11)';
      ctx.fillRect(x, ry + 1.5, seatPitch - 1.5, 1.4);
      ctx.fillStyle = 'rgba(4,8,16,0.34)';
      ctx.fillRect(x + seatPitch - 1.5, ry + 1.5, 1.5, Math.max(3, rowH - 4.5));
    }

    // Concrete riser shadow & nosing lip separating every row
    ctx.fillStyle = 'rgba(5,9,18,0.58)';
    ctx.fillRect(0, (row + 1) * rowH - 2.2, w, 2.2);
    ctx.fillStyle = 'rgba(226,232,240,0.08)';
    ctx.fillRect(0, (row + 1) * rowH - 3.2, w, 1.0);
  }

  // Horizontal mid-tier cross-aisle concourse & recessed vomitory portals
  const midVomRow = Math.floor(rows * 0.48);
  const vomY = midVomRow * rowH;
  ctx.fillStyle = aisleColor;
  ctx.fillRect(0, vomY, w, rowH * 1.15);
  ctx.fillStyle = 'rgba(255,255,255,0.14)';
  ctx.fillRect(0, vomY, w, 1.6);
  ctx.fillStyle = railColor;
  ctx.fillRect(0, vomY + rowH * 1.02, w, 1.8);
  for (let x = 64; x < w; x += 256) {
    // Dark recessed vomitory entry tunnel + concrete lintel
    ctx.fillStyle = '#070B12';
    ctx.fillRect(x - 16, vomY - rowH * 0.65, 32, rowH * 1.75);
    ctx.fillStyle = 'rgba(226,232,240,0.22)';
    ctx.fillRect(x - 18, vomY - rowH * 0.72, 36, 2.5);
  }

  const skinTones = ['#C99778', '#A97155', '#8D5840', '#E0B496', '#6E4432'];
  for (let row = 0; row < rows; row++) {
    if (row === midVomRow) continue;
    const rowBaseY = row * rowH;
    // Ambient occlusion shadow band behind seated/standing rows
    ctx.fillStyle = 'rgba(4,8,16,0.44)';
    ctx.fillRect(0, rowBaseY, w, rowH * 0.24);
    const blockSeedColor = shirtPalette[Math.floor(rand() * shirtPalette.length)];
    const rowDensity = 0.78 + rand() * 0.14;

    for (let x = 3; x < w; x += 6) {
      if (x % 128 < 14) continue;
      const inSupporterBlock = ((x + row * 19) % 256) > 88 && ((x + row * 19) % 256) < 142;
      if (rand() > rowDensity) continue;
      const sx = x + (rand() - 0.5) * 2.1;
      const sy = rowBaseY + rowH * 0.56 + (rand() - 0.5) * 2.2;

      // Grounded torso shadow + rounded shoulders
      ctx.fillStyle = 'rgba(4,8,16,0.38)';
      ctx.beginPath();
      ctx.ellipse(sx, sy + 2.2, 3.0, Math.max(3.6, rowH * 0.27), 0, 0, Math.PI * 2);
      ctx.fill();

      // Cluster supporter colors subtly inside bays so stands feel organically populated
      const shirtHex =
        inSupporterBlock && rand() < 0.52
          ? blockSeedColor
          : shirtPalette[Math.floor(rand() * shirtPalette.length)];
      ctx.fillStyle = shirtHex;
      ctx.globalAlpha = 0.62 + rand() * 0.34;
      ctx.beginPath();
      ctx.ellipse(sx, sy + 1.6, 2.7, Math.max(3.2, rowH * 0.23), 0, 0, Math.PI * 2);
      ctx.fill();

      // Natural head circle + occasional sunlit cap/hair
      ctx.fillStyle = skinTones[Math.floor(rand() * skinTones.length)];
      ctx.globalAlpha = 0.8 + rand() * 0.18;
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

  // Radial concrete stairways with safety nosing strips & central handrail posts
  for (let x = 0; x < w; x += 128) {
    ctx.fillStyle = aisleColor;
    ctx.fillRect(x, 0, 13, h);
    // Stair treads + yellow/white safety step nosing edge
    for (let s = 0; s < h; s += 7) {
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      ctx.fillRect(x + 1, s, 11, 2);
      ctx.fillStyle = 'rgba(0,0,0,0.28)';
      ctx.fillRect(x + 1, s + 2, 11, 1.5);
    }
    ctx.fillStyle = 'rgba(250,204,21,0.45)';
    ctx.fillRect(x, 0, 1.3, h);
    ctx.fillRect(x + 11.7, 0, 1.3, h);
    ctx.fillStyle = railColor;
    ctx.fillRect(x + 5.5, 0, 2, h);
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
  repeatX = 6,
  maxAniso = 4
): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = bgHex;
  ctx.fillRect(0, 0, 1024, 64);

  // Modular LED cabinet panel cadence (8 cabinets per tile)
  const cabW = 128;
  for (let i = 0; i < 8; i++) {
    const x0 = i * cabW;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.09)';
    ctx.fillRect(x0, 0, cabW, 64);
    ctx.fillStyle = 'rgba(2, 6, 23, 0.55)';
    ctx.fillRect(x0, 0, 2, 64);
  }

  const grad = ctx.createLinearGradient(0, 0, 1024, 0);
  grad.addColorStop(0, primary);
  grad.addColorStop(0.5, secondary);
  grad.addColorStop(1, primary);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 3, 1024, 6);
  ctx.fillRect(0, 55, 1024, 6);

  ctx.fillStyle = '#F8FAFC';
  ctx.font = '800 24px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let i = 0; i < 4; i++) {
    ctx.fillText(text, i * 256 + 128, 32);
  }

  // Fine LED diode pitch grid (horizontal scanlines + subtle vertical pixel columns)
  ctx.fillStyle = 'rgba(2, 6, 23, 0.24)';
  for (let y = 0; y < 64; y += 4) {
    ctx.fillRect(0, y, 1024, 1);
  }
  ctx.fillStyle = 'rgba(2, 6, 23, 0.14)';
  for (let x = 0; x < 1024; x += 4) {
    ctx.fillRect(x, 0, 1, 64);
  }

  // Upper protective glass sheen highlight across LED face
  const sheen = ctx.createLinearGradient(0, 0, 0, 64);
  sheen.addColorStop(0, 'rgba(255,255,255,0.12)');
  sheen.addColorStop(0.35, 'rgba(255,255,255,0.02)');
  sheen.addColorStop(1, 'rgba(0,0,0,0.18)');
  ctx.fillStyle = sheen;
  ctx.fillRect(0, 0, 1024, 64);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, 1);
  tex.anisotropy = Math.max(1, maxAniso);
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
  maxAniso: number,
  isDigitalLed = true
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
    ctx.fillRect(x0, 0, segW, 9);
    ctx.fillRect(x0, 119, segW, 9);
    // Cabinet/panel vertical seam + subtle bevel
    ctx.fillStyle = isDigitalLed ? 'rgba(2, 6, 23, 0.55)' : 'rgba(15, 23, 42, 0.34)';
    ctx.fillRect(x0, 0, 3, 128);
    ctx.fillStyle = 'rgba(255,255,255,0.14)';
    ctx.fillRect(x0 + 3, 9, 1.5, 110);

    ctx.fillStyle = textHex;
    ctx.font = '800 20px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(lbl, x0 + segW / 2, 64);

    if (isDigitalLed) {
      // Micro LED pixel-grid diode structure (horizontal scanlines + subpixel columns)
      ctx.fillStyle = 'rgba(2, 6, 23, 0.22)';
      for (let y = 9; y < 119; y += 4) {
        ctx.fillRect(x0 + 3, y, segW - 4, 1);
      }
      ctx.fillStyle = 'rgba(2, 6, 23, 0.12)';
      for (let x = Math.round(x0 + 6); x < x0 + segW; x += 5) {
        ctx.fillRect(x, 9, 1, 110);
      }
    }
  });

  // Subtle top bevel & lower ground-contact shadow
  const vShade = ctx.createLinearGradient(0, 0, 0, 128);
  vShade.addColorStop(0, isDigitalLed ? 'rgba(255,255,255,0.08)' : 'rgba(255,255,255,0.05)');
  vShade.addColorStop(0.5, 'rgba(0,0,0,0)');
  vShade.addColorStop(1, 'rgba(0,0,0,0.22)');
  ctx.fillStyle = vShade;
  ctx.fillRect(0, 0, 1024, 128);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.anisotropy = Math.max(1, maxAniso);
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

  // Smooth exponential optical corona falloff
  const grad = ctx.createRadialGradient(64, 64, 2, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255,255,255,0.96)');
  grad.addColorStop(0.14, `rgba(${r},${g},${b},0.74)`);
  grad.addColorStop(0.36, `rgba(${r},${g},${b},0.32)`);
  grad.addColorStop(0.68, `rgba(${r},${g},${b},0.08)`);
  grad.addColorStop(1, `rgba(${r},${g},${b},0)`);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);

  // Delicate subtle 4-ray broadcast lens diffraction glow
  ctx.save();
  ctx.translate(64, 64);
  for (let a = 0; a < 2; a++) {
    ctx.rotate(Math.PI / 2);
    const rayG = ctx.createLinearGradient(-52, 0, 52, 0);
    rayG.addColorStop(0, `rgba(${r},${g},${b},0)`);
    rayG.addColorStop(0.38, `rgba(${r},${g},${b},0.16)`);
    rayG.addColorStop(0.5, 'rgba(255,255,255,0.34)');
    rayG.addColorStop(0.62, `rgba(${r},${g},${b},0.16)`);
    rayG.addColorStop(1, `rgba(${r},${g},${b},0)`);
    ctx.fillStyle = rayG;
    ctx.fillRect(-52, -1.5, 104, 3);
  }
  ctx.restore();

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
  ctx.fillStyle = '#0B1220';
  ctx.fillRect(0, 0, 256, 128);

  // Inner metallic louver housing frame & crossbar dividers
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 4;
  ctx.strokeRect(4, 4, 248, 120);

  const padX = 12;
  const padY = 10;
  const cellW = (256 - padX * 2) / cols;
  const cellH = (128 - padY * 2) / rows;
  ctx.fillStyle = '#1E293B';
  for (let col = 1; col < cols; col++) {
    ctx.fillRect(padX + col * cellW - 1, 6, 2, 116);
  }
  for (let r = 1; r < rows; r++) {
    ctx.fillRect(6, padY + r * cellH - 1, 244, 2);
  }

  for (let r = 0; r < rows; r++) {
    for (let col = 0; col < cols; col++) {
      const cx = padX + col * cellW + cellW * 0.5;
      const cy = padY + r * cellH + cellH * 0.5;
      const rad = Math.min(cellW, cellH) * 0.39;
      // Dark anodized reflector bezel ring
      ctx.fillStyle = '#111827';
      ctx.beginPath();
      ctx.arc(cx, cy, rad + 2.4, 0, Math.PI * 2);
      ctx.fill();
      // Subtle per-emitter color temperature & output micro-variation
      const warmthShift = ((r * 7 + col * 11) % 5) * 4;
      // Parabolic metallic reflector rim + Fresnel lens core
      const g = ctx.createRadialGradient(cx, cy, 1, cx, cy, rad);
      g.addColorStop(0, '#FFFFFF');
      g.addColorStop(0.42, `rgb(255, ${248 - warmthShift}, ${225 - warmthShift * 2})`);
      g.addColorStop(0.74, '#CBD5E1');
      g.addColorStop(0.90, '#475569');
      g.addColorStop(1, '#1E293B');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, cy, rad, 0, Math.PI * 2);
      ctx.fill();
      // Bulb center filament + upper glass specular arc
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(cx, cy, rad * 0.24, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.45)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(cx, cy, rad * 0.68, -Math.PI * 0.85, -Math.PI * 0.25);
      ctx.stroke();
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
 * Venue-styled sightscreen behind the bowler (z = -56.5, safely outside play)
 * with wheeled bogie chassis, recessed frame border molding, rear A-frame gussets, and center rib.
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

  // Mobile wheeled base sill & 4 caster bogie wheels
  const base = new THREE.Mesh(tracker.trackGeo(new THREE.BoxGeometry(12.2, 0.30, 1.55)), frameMat);
  base.position.y = 0.32;
  const wheelGeo = tracker.trackGeo(new THREE.CylinderGeometry(0.18, 0.18, 0.22, 8).rotateZ(Math.PI / 2));
  const wheels = tracker.trackInst(new THREE.InstancedMesh(wheelGeo, frameMat, 4));
  const wDummy = new THREE.Object3D();
  const wCoords: Array<[number, number]> = [
    [-5.2, 0.52],
    [5.2, 0.52],
    [-5.2, -0.52],
    [5.2, -0.52],
  ];
  for (let i = 0; i < wCoords.length; i++) {
    wDummy.position.set(wCoords[i][0], 0.18, wCoords[i][1]);
    wDummy.updateMatrix();
    wheels.setMatrixAt(i, wDummy.matrix);
  }
  wheels.instanceMatrix.needsUpdate = true;
  wheels.computeBoundingSphere();

  const frame = new THREE.Mesh(tracker.trackGeo(new THREE.BoxGeometry(11.8, 5.25, 0.46)), frameMat);
  frame.position.y = 3.05;
  const header = new THREE.Mesh(tracker.trackGeo(new THREE.BoxGeometry(12.15, 0.44, 0.62)), headerMat);
  header.position.y = 5.82;

  // Perimeter molding border strips framing the screen face cleanly
  const stileGeo = tracker.trackGeo(new THREE.BoxGeometry(0.28, 5.15, 0.58));
  const stileL = new THREE.Mesh(stileGeo, frameMat);
  stileL.position.set(-5.76, 3.05, 0.04);
  const stileR = new THREE.Mesh(stileGeo, frameMat);
  stileR.position.set(5.76, 3.05, 0.04);
  const centerRib = new THREE.Mesh(tracker.trackGeo(new THREE.BoxGeometry(0.16, 5.0, 0.12)), frameMat);
  centerRib.position.set(0, 3.05, 0.29);

  // Rear A-frame diagonal gusset struts
  const strutGeo = tracker.trackGeo(new THREE.BoxGeometry(0.26, 5.2, 0.34));
  const strutL = new THREE.Mesh(strutGeo, frameMat);
  strutL.position.set(-5.5, 2.75, -0.55);
  strutL.rotation.x = 0.20;
  const strutR = new THREE.Mesh(strutGeo, frameMat);
  strutR.position.set(5.5, 2.75, -0.55);
  strutR.rotation.x = 0.20;

  const face = new THREE.Mesh(tracker.trackGeo(new THREE.PlaneGeometry(11.2, 4.95)), faceMat);
  face.position.set(0, 3.05, 0.285);

  g.add(base, wheels, frame, header, stileL, stileR, centerRib, strutL, strutR, face);
  return g;
}

/**
 * Shared braided boundary rope + anchor straps + venue-styled instanced boundary cushions.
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
  const ropeTex = tracker.trackTex(createBoundaryRopeTexture());
  const rope = new THREE.Mesh(
    tracker.trackGeo(new THREE.TorusGeometry(ropeRadius, 0.085, 8, 96)),
    tracker.trackMat(
      new THREE.MeshStandardMaterial({
        color: ropeColor,
        map: ropeTex,
        roughness: 0.68,
        metalness: 0.02,
      })
    )
  );
  rope.rotation.x = Math.PI / 2;
  rope.position.y = 0.075;
  g.add(rope);

  // 8 instanced dark athletic strap collars securing the boundary rope cleanly to turf
  const strapCount = 8;
  const strapGeo = tracker.trackGeo(new THREE.TorusGeometry(0.094, 0.018, 5, 10));
  const strapMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({ color: '#1E293B', roughness: 0.56, metalness: 0.14 })
  );
  const strapsInst = tracker.trackInst(new THREE.InstancedMesh(strapGeo, strapMat, strapCount));
  const dummy = new THREE.Object3D();
  for (let i = 0; i < strapCount; i++) {
    const a = (i / strapCount) * Math.PI * 2 + Math.PI / 8;
    dummy.position.set(Math.sin(a) * ropeRadius, 0.076, -Math.cos(a) * ropeRadius);
    dummy.rotation.set(0, -a + Math.PI / 2, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    strapsInst.setMatrixAt(i, dummy.matrix);
  }
  strapsInst.instanceMatrix.needsUpdate = true;
  strapsInst.computeBoundingBox();
  strapsInst.computeBoundingSphere();
  g.add(strapsInst);

  const geo = triangular
    ? tracker.trackGeo(new THREE.CylinderGeometry(0.18, 0.26, 2.35, 3, 1).rotateZ(Math.PI / 2))
    : tracker.trackGeo(new THREE.BoxGeometry(2.55, 0.36, 0.38));

  const cushionTex = tracker.trackTex(createBoundaryCushionTexture());
  const mat = tracker.trackMat(
    new THREE.MeshPhysicalMaterial({
      color: '#FFFFFF',
      map: cushionTex,
      roughness: 0.48,
      metalness: 0.06,
      clearcoat: 0.24,
      clearcoatRoughness: 0.34,
      envMapIntensity: 0.38,
    })
  );
  const cushions = tracker.trackInst(new THREE.InstancedMesh(geo, mat, cushionCount));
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

function createBoundaryRopeTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 32;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, 128, 32);

  // Diagonal braided rope weave strands
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.18)';
  ctx.lineWidth = 4;
  for (let x = -32; x < 160; x += 16) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + 32, 32);
    ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
  ctx.lineWidth = 2;
  for (let x = -24; x < 160; x += 16) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + 32, 32);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(64, 1);
  tex.needsUpdate = true;
  return tex;
}

function createBoundaryCushionTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 0, 64);
  grad.addColorStop(0, '#FFFFFF');
  grad.addColorStop(0.45, '#ECEFF4');
  grad.addColorStop(0.84, '#CBD5E1');
  grad.addColorStop(1, '#94A3B8');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 64);

  // Subtle stitched panel seams & end pleats along athletic vinyl padding
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.24)';
  ctx.lineWidth = 2;
  ctx.strokeRect(4, 4, 248, 56);
  ctx.fillStyle = 'rgba(15, 23, 42, 0.16)';
  ctx.fillRect(42, 6, 2, 52);
  ctx.fillRect(212, 6, 2, 52);

  // Crisp upper vinyl sheen highlight + broadcast chevron accent bar
  ctx.fillStyle = 'rgba(255,255,255,0.34)';
  ctx.fillRect(8, 9, 240, 6);
  ctx.fillStyle = 'rgba(255,255,255,0.22)';
  ctx.fillRect(54, 25, 148, 14);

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
  ctx.fillStyle = '#3B5434';
  ctx.fillRect(0, 0, 256, 256);

  let seed = 8823;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  // Deep interior foliage shadow cavities + twig hints
  for (let i = 0; i < 110; i++) {
    ctx.fillStyle = rand() > 0.3 ? 'rgba(20, 34, 18, 0.42)' : 'rgba(68, 52, 34, 0.28)';
    ctx.beginPath();
    ctx.arc(rand() * 256, rand() * 256, 8 + rand() * 14, 0, Math.PI * 2);
    ctx.fill();
  }
  // Layered shaded inner clusters + crisp sunlit outer leaf rosettes
  const tones = ['#2C4327', '#426038', '#5E804F', '#7FA16C', '#9EC08B', '#BFDAA9'];
  for (let i = 0; i < 620; i++) {
    const x = rand() * 256;
    const y = rand() * 256;
    const rx = 4 + rand() * 9;
    const ry = 3 + rand() * 7;
    const toneIdx = Math.min(tones.length - 1, Math.floor(Math.pow(rand(), 0.85) * tones.length));
    ctx.fillStyle = tones[toneIdx];
    ctx.globalAlpha = 0.62 + rand() * 0.34;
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
  ctx.fillStyle = '#2A4535';
  ctx.fillRect(0, 0, 256, 256);

  let seed = 5507;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  // Layered drooping bough underside shadows
  for (let row = 0; row < 256; row += 16) {
    ctx.fillStyle = 'rgba(10, 20, 14, 0.40)';
    ctx.fillRect(0, row, 256, 5);
  }
  // Fine radiating pine needle sprays & lighter tips
  const tones = ['#1C3226', '#2B4837', '#3E624D', '#5E856E', '#89AF97', '#ACCBB6'];
  for (let i = 0; i < 820; i++) {
    const x = rand() * 256;
    const y = rand() * 256;
    ctx.strokeStyle = tones[Math.floor(rand() * tones.length)];
    ctx.lineWidth = 1.6 + rand() * 1.9;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + (rand() - 0.5) * 11, y + 7 + rand() * 13);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

function createBuildingFacadeTexture(
  litColor: string,
  style: 'glass' | 'terrace' = 'glass'
): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;

  let seed = style === 'terrace' ? 6841 : 4721;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  if (style === 'terrace') {
    // St John's Wood Georgian / Victorian brick terrace facade
    ctx.fillStyle = '#8B624E';
    ctx.fillRect(0, 0, 256, 256);
    for (let y = 0; y < 256; y += 8) {
      ctx.fillStyle = y % 16 === 0 ? 'rgba(60, 38, 28, 0.25)' : 'rgba(220, 200, 180, 0.10)';
      ctx.fillRect(0, y, 256, 2);
    }
    // Stone cornice & lower stucco plinth
    ctx.fillStyle = '#C9BFB0';
    ctx.fillRect(0, 0, 256, 12);
    ctx.fillRect(0, 212, 256, 44);
    for (let y = 20; y < 206; y += 36) {
      for (let x = 10; x < 246; x += 28) {
        // Cream window frame + sash glass
        ctx.fillStyle = '#DDD4C6';
        ctx.fillRect(x - 2, y - 2, 16, 24);
        ctx.fillStyle = rand() > 0.72 ? litColor : '#26323F';
        ctx.globalAlpha = rand() > 0.72 ? 0.55 : 0.85;
        ctx.fillRect(x, y, 12, 20);
        ctx.globalAlpha = 1;
      }
    }
  } else {
    ctx.fillStyle = '#607288';
    ctx.fillRect(0, 0, 256, 256);

    // Structural concrete/steel floor spandrels + vertical curtain-wall mullions
    for (let y = 0; y < 256; y += 16) {
      ctx.fillStyle = 'rgba(12, 19, 34, 0.48)';
      ctx.fillRect(0, y, 256, 4);
    }
    for (let x = 0; x < 256; x += 28) {
      ctx.fillStyle = 'rgba(195, 212, 232, 0.18)';
      ctx.fillRect(x, 0, 2, 256);
    }
    for (let y = 4; y < 252; y += 16) {
      const floorBandLit = rand() > 0.65;
      for (let x = 4; x < 252; x += 14) {
        const r = rand();
        if (r > (floorBandLit ? 0.56 : 0.76)) {
          ctx.fillStyle = litColor;
          ctx.globalAlpha = 0.62 + rand() * 0.28;
        } else if (r > 0.40) {
          ctx.fillStyle = '#9BB8D4';
          ctx.globalAlpha = 0.48;
        } else {
          ctx.fillStyle = '#192436';
          ctx.globalAlpha = 0.80;
        }
        ctx.fillRect(x, y, 9, 10);
      }
    }
    // Subtle dark street-level podium fade
    const baseFade = ctx.createLinearGradient(0, 205, 0, 256);
    baseFade.addColorStop(0, 'rgba(15, 23, 42, 0)');
    baseFade.addColorStop(1, 'rgba(15, 23, 42, 0.45)');
    ctx.globalAlpha = 1;
    ctx.fillStyle = baseFade;
    ctx.fillRect(0, 205, 256, 51);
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

  // Smooth elevation gradient: weathered ridge -> stratified cliff wall -> dark forested/scrub base
  const g = ctx.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, '#DFE5ED');
  g.addColorStop(0.24, '#B5BECB');
  g.addColorStop(0.54, '#8A9599');
  g.addColorStop(0.80, '#5A675D');
  g.addColorStop(1, '#334237');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 512, 256);

  let seed = 6101;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  // Horizontal sandstone / limestone bedding strata
  for (let y = 0; y < 220; y += 5) {
    ctx.fillStyle = rand() > 0.52 ? 'rgba(255,255,255,0.09)' : 'rgba(12,18,28,0.18)';
    ctx.fillRect(0, y, 512, 1.5 + rand() * 4.5);
  }
  // Vertical crags & deep rock couloirs
  for (let i = 0; i < 165; i++) {
    const x = rand() * 512;
    const y = rand() * 210;
    ctx.strokeStyle = rand() > 0.35 ? 'rgba(14, 20, 30, 0.28)' : 'rgba(240, 244, 250, 0.16)';
    ctx.lineWidth = 1.6 + rand() * 4.8;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + (rand() - 0.5) * 34, y + 32 + rand() * 94);
    ctx.stroke();
  }
  // Subtle lower hillside foliage/scrub texture along lower 30%
  for (let i = 0; i < 240; i++) {
    ctx.fillStyle = rand() > 0.45 ? 'rgba(34, 58, 38, 0.22)' : 'rgba(64, 86, 52, 0.18)';
    ctx.beginPath();
    ctx.arc(rand() * 512, 175 + rand() * 80, 4 + rand() * 10, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

function createMistRibbonTexture(): THREE.CanvasTexture {
  const w = 256;
  const h = 128;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(w, h);
  const d = img.data;

  const hash2 = (ix: number, iy: number): number => {
    const hVal = Math.sin(ix * 127.1 + iy * 311.7) * 43758.5453;
    return hVal - Math.floor(hVal);
  };
  const vNoise = (x: number, y: number, px: number): number => {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;
    const ux = fx * fx * (3 - 2 * fx);
    const uy = fy * fy * (3 - 2 * fy);
    const x0 = ((ix % px) + px) % px;
    const x1 = (x0 + 1) % px;
    const a = hash2(x0, iy);
    const b = hash2(x1, iy);
    const c0 = hash2(x0, iy + 1);
    const d0 = hash2(x1, iy + 1);
    return (a + (b - a) * ux) * (1 - uy) + (c0 + (d0 - c0) * ux) * uy;
  };

  for (let py = 0; py < h; py++) {
    const v = py / (h - 1);
    // Soft bell envelope vertically so top and bottom edges feather cleanly to 0 alpha
    const vEnv = Math.pow(Math.sin(v * Math.PI), 1.65);
    for (let px = 0; px < w; px++) {
      const u = px / w;
      const n =
        vNoise(u * 4, v * 3.0, 4) * 0.56 +
        vNoise(u * 8 + 3.1, v * 6.0, 8) * 0.30 +
        vNoise(u * 16 + 7.4, v * 12.0, 16) * 0.14;
      const wisp = Math.max(0, Math.min(1, (n - 0.24) / 0.62));
      const alpha = Math.max(0, Math.min(1, vEnv * (0.28 + 0.72 * wisp)));
      const idx = (py * w + px) * 4;
      d[idx] = 255;
      d[idx + 1] = 255;
      d[idx + 2] = 255;
      d[idx + 3] = Math.round(alpha * 255);
    }
  }
  ctx.putImageData(img, 0, 0);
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
  // Day/standby vs dusk/night active luminance balance for multi-cell LED floodlight banks
  const panelLuminance = Math.min(1.0, 0.36 + haloOpacity * 0.92);
  const panelTint = glowMat.color.clone().multiplyScalar(panelLuminance);
  const panelMat = tracker.trackMat(
    new THREE.MeshBasicMaterial({ map: ledTex, color: panelTint })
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

  const segs = style === 'hex_modern' ? 6 : style === 'lattice_classic' ? 4 : 10;
  const plinth = new THREE.Mesh(
    tracker.trackGeo(new THREE.CylinderGeometry(1.35, 1.75, 2.2, style === 'hex_modern' ? 6 : 8)),
    concreteMat
  );
  plinth.position.y = 1.1;
  tower.add(plinth);

  // Stepped steel base anchor collar flange seated cleanly on plinth
  const basePlate = new THREE.Mesh(
    tracker.trackGeo(new THREE.CylinderGeometry(1.18, 1.32, 0.24, segs)),
    darkMat
  );
  basePlate.position.y = 2.24;
  tower.add(basePlate);

  const dummy = new THREE.Object3D();

  if (style === 'curved_lords') {
    // Sleek swan-neck tapered white/silver Lord's mast with neck joint collar
    const lowerPole = new THREE.Mesh(
      tracker.trackGeo(new THREE.CylinderGeometry(0.55, 0.95, height * 0.68, segs)),
      steelMat
    );
    lowerPole.position.y = height * 0.34 + 1.0;
    const jointCollar = new THREE.Mesh(
      tracker.trackGeo(new THREE.CylinderGeometry(0.68, 0.72, 0.45, segs)),
      darkMat
    );
    jointCollar.position.y = height * 0.68 + 0.95;
    const upperNeck = new THREE.Mesh(
      tracker.trackGeo(new THREE.CylinderGeometry(0.36, 0.55, height * 0.32, segs)),
      steelMat
    );
    upperNeck.position.set(0, height * 0.80 + 1.0, 1.9);
    upperNeck.rotation.x = 0.28;
    tower.add(lowerPole, jointCollar, upperNeck);
  } else if (style === 'lattice_classic') {
    // Open twin-leg steel truss frame + instanced horizontal rungs & diagonal X-bracing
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
    for (let ry = 8; ry < height - 2; ry += 6.5) rungYs.push(ry);
    const rungGeo = tracker.trackGeo(new THREE.BoxGeometry(2.8, 0.35, 0.42));
    const rungs = tracker.trackInst(new THREE.InstancedMesh(rungGeo, darkMat, rungYs.length));
    const braceGeo = tracker.trackGeo(new THREE.BoxGeometry(0.18, 6.8, 0.22));
    const braces = tracker.trackInst(
      new THREE.InstancedMesh(braceGeo, steelMat, Math.max(1, (rungYs.length - 1) * 2))
    );
    let braceIdx = 0;
    for (let i = 0; i < rungYs.length; i++) {
      const ry = rungYs[i];
      const frac = ry / height;
      dummy.position.set(0, ry, 0);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1 - frac * 0.45, 1, 1);
      dummy.updateMatrix();
      rungs.setMatrixAt(i, dummy.matrix);

      if (i < rungYs.length - 1 && braceIdx + 1 < braces.count) {
        const midY = (rungYs[i] + rungYs[i + 1]) * 0.5;
        const bFrac = midY / height;
        const tilt = 0.34 - bFrac * 0.10;
        dummy.position.set(0, midY, 0);
        dummy.rotation.set(0, 0, tilt);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        braces.setMatrixAt(braceIdx++, dummy.matrix);

        dummy.rotation.set(0, 0, -tilt);
        dummy.updateMatrix();
        braces.setMatrixAt(braceIdx++, dummy.matrix);
      }
    }
    rungs.instanceMatrix.needsUpdate = true;
    rungs.computeBoundingBox();
    rungs.computeBoundingSphere();
    braces.count = braceIdx;
    braces.instanceMatrix.needsUpdate = true;
    braces.computeBoundingBox();
    braces.computeBoundingSphere();
    tower.add(rungs, braces);
  } else {
    // Tapered steel monopole or hexagonal PCB-style pylon + rear maintenance cable conduit
    const pole = new THREE.Mesh(
      tracker.trackGeo(new THREE.CylinderGeometry(0.42, 1.06, height, segs)),
      steelMat
    );
    pole.position.y = height * 0.5 + 1.0;
    const conduit = new THREE.Mesh(
      tracker.trackGeo(new THREE.CylinderGeometry(0.11, 0.16, height * 0.9, 6)),
      darkMat
    );
    conduit.position.set(0, height * 0.46 + 1.0, -0.78);
    conduit.rotation.x = 0.014;
    tower.add(pole, conduit);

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

  // Rear cooling transformer fins behind luminaire bank + bottom maintenance service catwalk
  const coolingBox = new THREE.Mesh(
    tracker.trackGeo(new THREE.BoxGeometry(headW * 0.72, headH * 0.56, 0.65)),
    steelMat
  );
  coolingBox.position.set(0, headY + 0.15, headZ - 0.85);
  coolingBox.rotation.x = 0.30;
  tower.add(coolingBox);

  const catwalk = new THREE.Mesh(
    tracker.trackGeo(new THREE.BoxGeometry(headW + 0.4, 0.22, 1.45)),
    steelMat
  );
  catwalk.position.set(0, headY - headH * 0.54, headZ + 0.55);
  const catRail = new THREE.Mesh(
    tracker.trackGeo(new THREE.BoxGeometry(headW + 0.4, 0.12, 0.12)),
    steelMat
  );
  catRail.position.set(0, headY - headH * 0.54 + 0.78, headZ + 1.22);
  tower.add(catwalk, catRail);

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
  panel.position.set(0, headY, headZ + 0.72);
  panel.rotation.x = 0.30;
  tower.add(panel);

  // Recessed side trim bars & horizontal glare louvers in front of LED matrix (offset clear of panel)
  const sideBarGeo = tracker.trackGeo(new THREE.BoxGeometry(0.32, headH + 0.2, 0.35));
  const sideBarL = new THREE.Mesh(sideBarGeo, steelMat);
  sideBarL.position.set(-headW * 0.48, headY, headZ + 0.70);
  sideBarL.rotation.x = 0.30;
  const sideBarR = new THREE.Mesh(sideBarGeo, steelMat);
  sideBarR.position.set(headW * 0.48, headY, headZ + 0.70);
  sideBarR.rotation.x = 0.30;
  const louverGeo = tracker.trackGeo(new THREE.BoxGeometry(headW * 0.90, 0.10, 0.38));
  const louvers = tracker.trackInst(new THREE.InstancedMesh(louverGeo, darkMat, 2));
  const rowOffsets = [-headH * 0.15, headH * 0.15];
  for (let i = 0; i < 2; i++) {
    const dy = rowOffsets[i];
    dummy.position.set(
      0,
      headY + dy * Math.cos(0.30),
      headZ + 0.78 - dy * Math.sin(0.30)
    );
    dummy.rotation.set(0.30, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    louvers.setMatrixAt(i, dummy.matrix);
  }
  louvers.instanceMatrix.needsUpdate = true;
  louvers.computeBoundingBox();
  louvers.computeBoundingSphere();
  tower.add(sideBarL, sideBarR, louvers);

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
  const frontRailGeo = tracker.trackGeo(new THREE.BoxGeometry(6.6, 0.07, 0.07));
  const ribArchGeo = tracker.trackGeo(
    new THREE.TorusGeometry(1.18, 0.045, 5, 10, Math.PI * 0.68)
  );
  ribArchGeo.rotateY(Math.PI / 2);

  const dugouts: Array<{ theta: number; hex: string }> = [
    { theta: 1.48, hex: homeTeamHex },
    { theta: -1.48, hex: awayTeamHex },
  ];

  const padsInst = tracker.trackInst(new THREE.InstancedMesh(padGeo, deckMat, dugouts.length));
  const postsInst = tracker.trackInst(new THREE.InstancedMesh(postGeo, frameMat, dugouts.length * 6));
  const roofsInst = tracker.trackInst(new THREE.InstancedMesh(roofGeo, canopyMat, dugouts.length));
  const backsInst = tracker.trackInst(new THREE.InstancedMesh(backPanelGeo, trimWhiteMat, dugouts.length));
  const frontRailsInst = tracker.trackInst(new THREE.InstancedMesh(frontRailGeo, frameMat, dugouts.length));
  const roofRibsInst = tracker.trackInst(new THREE.InstancedMesh(ribArchGeo, frameMat, dugouts.length * 3));
  const seatBasesInst = tracker.trackInst(new THREE.InstancedMesh(seatBaseGeo, seatSharedMat, dugouts.length * 5));
  const seatBacksInst = tracker.trackInst(new THREE.InstancedMesh(seatBackGeo, seatSharedMat, dugouts.length * 5));

  const parentObj = new THREE.Object3D();
  const childObj = new THREE.Object3D();
  const worldMat = new THREE.Matrix4();
  const seatColor = new THREE.Color();
  const postXs = [-3.2, 0, 3.2];

  let postIdx = 0;
  let ribIdx = 0;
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

    // Front perimeter safety rail
    childObj.position.set(0, 0.62, 0.92);
    childObj.updateMatrix();
    worldMat.multiplyMatrices(parentObj.matrix, childObj.matrix);
    frontRailsInst.setMatrixAt(dIdx, worldMat);

    // 3 structural rear posts + 3 front rail stanchions + 3 arched canopy ribs
    for (let p = 0; p < postXs.length; p++) {
      childObj.position.set(postXs[p], 1.15, -0.78);
      childObj.rotation.set(0, 0, 0);
      childObj.scale.set(1, 1, 1);
      childObj.updateMatrix();
      worldMat.multiplyMatrices(parentObj.matrix, childObj.matrix);
      postsInst.setMatrixAt(postIdx++, worldMat);

      childObj.position.set(postXs[p], 0.36, 0.92);
      childObj.scale.set(0.8, 0.28, 0.8);
      childObj.updateMatrix();
      worldMat.multiplyMatrices(parentObj.matrix, childObj.matrix);
      postsInst.setMatrixAt(postIdx++, worldMat);

      childObj.position.set(postXs[p], 1.42, -0.18);
      childObj.rotation.set(0.18, 0, 0);
      childObj.scale.set(1, 1, 1);
      childObj.updateMatrix();
      worldMat.multiplyMatrices(parentObj.matrix, childObj.matrix);
      roofRibsInst.setMatrixAt(ribIdx++, worldMat);
    }

    // 5 team-colored dugout seats
    seatColor.set(d.hex);
    for (let s = 0; s < 5; s++) {
      const sx = -2.2 + s * 1.1;
      childObj.position.set(sx, 0.44, -0.22);
      childObj.rotation.set(0, 0, 0);
      childObj.scale.set(1, 1, 1);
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

  // Sideline team drinks/kit cooler chests mounted beside each dugout pad
  const coolerBodyGeo = tracker.trackGeo(new THREE.BoxGeometry(0.72, 0.44, 0.48));
  const coolerLidGeo = tracker.trackGeo(new THREE.BoxGeometry(0.76, 0.08, 0.52));
  const coolerBodiesInst = tracker.trackInst(
    new THREE.InstancedMesh(coolerBodyGeo, seatSharedMat, dugouts.length)
  );
  const coolerLidsInst = tracker.trackInst(
    new THREE.InstancedMesh(coolerLidGeo, trimWhiteMat, dugouts.length)
  );

  // 4 Broadcast Tripod TV Cameras on raised deck platforms with fluid pan-tilt head, zoom collar, viewfinder & lens sun-hood
  const camBodyMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({ color: '#E2E8F0', roughness: 0.32, metalness: 0.28, envMapIntensity: 0.72 })
  );
  const camMonitorMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      color: '#1E293B',
      emissive: '#38BDF8',
      emissiveIntensity: 0.28,
      roughness: 0.26,
      metalness: 0.12,
    })
  );
  const lensGlassMat = tracker.trackMat(
    new THREE.MeshPhysicalMaterial({
      color: '#0A182E',
      roughness: 0.06,
      metalness: 0.16,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      ior: 1.52,
      reflectivity: 0.96,
      iridescence: 0.42,
      iridescenceIOR: 1.38,
      envMapIntensity: 0.98,
    })
  );
  const tallyMat = tracker.trackMat(new THREE.MeshBasicMaterial({ color: '#EF4444' }));

  const deckPadGeo = tracker.trackGeo(new THREE.BoxGeometry(1.42, 0.16, 1.42));
  const deckTrimGeo = tracker.trackGeo(new THREE.BoxGeometry(1.48, 0.05, 1.48));
  const legGeo = tracker.trackGeo(new THREE.CylinderGeometry(0.025, 0.02, 1.32, 5));
  const fluidHeadGeo = tracker.trackGeo(new THREE.CylinderGeometry(0.14, 0.12, 0.14, 8));
  const bodyGeo = tracker.trackGeo(new THREE.BoxGeometry(0.32, 0.28, 0.56));
  const barrelGeo = tracker.trackGeo(new THREE.CylinderGeometry(0.11, 0.095, 0.46, 10));
  barrelGeo.rotateX(Math.PI / 2);
  const lensRingGeo = tracker.trackGeo(new THREE.CylinderGeometry(0.118, 0.118, 0.09, 10));
  lensRingGeo.rotateX(Math.PI / 2);
  const hoodGeo = tracker.trackGeo(new THREE.BoxGeometry(0.28, 0.24, 0.16));
  const glassGeo = tracker.trackGeo(new THREE.CircleGeometry(0.095, 10));
  const viewfinderGeo = tracker.trackGeo(new THREE.BoxGeometry(0.14, 0.11, 0.16));
  const tallyGeo = tracker.trackGeo(new THREE.SphereGeometry(0.032, 6, 6));

  const camAngles = [-2.38, -0.72, 0.72, 2.38];
  const camDecksInst = tracker.trackInst(new THREE.InstancedMesh(deckPadGeo, deckMat, camAngles.length));
  const camDeckTrimsInst = tracker.trackInst(new THREE.InstancedMesh(deckTrimGeo, frameMat, camAngles.length));
  const legsInst = tracker.trackInst(new THREE.InstancedMesh(legGeo, frameMat, camAngles.length * 3));
  const fluidHeadsInst = tracker.trackInst(new THREE.InstancedMesh(fluidHeadGeo, frameMat, camAngles.length));
  const bodiesInst = tracker.trackInst(new THREE.InstancedMesh(bodyGeo, camBodyMat, camAngles.length));
  const barrelsInst = tracker.trackInst(new THREE.InstancedMesh(barrelGeo, camBodyMat, camAngles.length));
  const lensRingsInst = tracker.trackInst(new THREE.InstancedMesh(lensRingGeo, frameMat, camAngles.length));
  const hoodsInst = tracker.trackInst(new THREE.InstancedMesh(hoodGeo, frameMat, camAngles.length));
  const lensesInst = tracker.trackInst(new THREE.InstancedMesh(glassGeo, lensGlassMat, camAngles.length));
  const viewfindersInst = tracker.trackInst(new THREE.InstancedMesh(viewfinderGeo, camMonitorMat, camAngles.length));
  const talliesInst = tracker.trackInst(new THREE.InstancedMesh(tallyGeo, tallyMat, camAngles.length));

  // Populate cooler boxes next to each dugout pad
  for (let dIdx = 0; dIdx < dugouts.length; dIdx++) {
    const d = dugouts[dIdx];
    const r = 62.65;
    parentObj.position.set(Math.sin(d.theta) * r, 0, -Math.cos(d.theta) * r);
    parentObj.lookAt(0, 0, 0);
    parentObj.scale.set(1, 1, 1);
    parentObj.updateMatrix();

    seatColor.set(d.hex);
    childObj.position.set(3.88, 0.22, 0.28);
    childObj.rotation.set(0, 0.14, 0);
    childObj.scale.set(1, 1, 1);
    childObj.updateMatrix();
    worldMat.multiplyMatrices(parentObj.matrix, childObj.matrix);
    coolerBodiesInst.setMatrixAt(dIdx, worldMat);
    coolerBodiesInst.setColorAt(dIdx, seatColor);

    childObj.position.set(3.88, 0.48, 0.28);
    childObj.updateMatrix();
    worldMat.multiplyMatrices(parentObj.matrix, childObj.matrix);
    coolerLidsInst.setMatrixAt(dIdx, worldMat);
  }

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

    // Raised broadcast camera deck platform + perimeter metallic trim bezel
    childObj.position.set(0, 0.08, 0);
    childObj.rotation.set(0, 0, 0);
    childObj.scale.set(1, 1, 1);
    childObj.updateMatrix();
    worldMat.multiplyMatrices(parentObj.matrix, childObj.matrix);
    camDecksInst.setMatrixAt(cIdx, worldMat);

    childObj.position.set(0, 0.025, 0);
    childObj.updateMatrix();
    worldMat.multiplyMatrices(parentObj.matrix, childObj.matrix);
    camDeckTrimsInst.setMatrixAt(cIdx, worldMat);

    for (let l = 0; l < legSpecs.length; l++) {
      const [lx, lz, rx, rz] = legSpecs[l];
      childObj.position.set(lx, 0.80, lz);
      childObj.rotation.set(rx, 0, rz);
      childObj.scale.set(1, 1, 1);
      childObj.updateMatrix();
      worldMat.multiplyMatrices(parentObj.matrix, childObj.matrix);
      legsInst.setMatrixAt(legIdx++, worldMat);
    }

    // Fluid pan-tilt tripod head collar
    childObj.position.set(0, 1.36, -0.02);
    childObj.rotation.set(0, 0, 0);
    childObj.updateMatrix();
    worldMat.multiplyMatrices(parentObj.matrix, childObj.matrix);
    fluidHeadsInst.setMatrixAt(cIdx, worldMat);

    childObj.position.set(0, 1.54, -0.05);
    childObj.updateMatrix();
    worldMat.multiplyMatrices(parentObj.matrix, childObj.matrix);
    bodiesInst.setMatrixAt(cIdx, worldMat);

    childObj.position.set(0, 1.54, 0.36);
    childObj.updateMatrix();
    worldMat.multiplyMatrices(parentObj.matrix, childObj.matrix);
    barrelsInst.setMatrixAt(cIdx, worldMat);

    childObj.position.set(0, 1.54, 0.31);
    childObj.updateMatrix();
    worldMat.multiplyMatrices(parentObj.matrix, childObj.matrix);
    lensRingsInst.setMatrixAt(cIdx, worldMat);

    childObj.position.set(0, 1.54, 0.56);
    childObj.updateMatrix();
    worldMat.multiplyMatrices(parentObj.matrix, childObj.matrix);
    hoodsInst.setMatrixAt(cIdx, worldMat);

    childObj.position.set(0, 1.54, 0.65);
    childObj.updateMatrix();
    worldMat.multiplyMatrices(parentObj.matrix, childObj.matrix);
    lensesInst.setMatrixAt(cIdx, worldMat);

    childObj.position.set(0, 1.66, -0.34);
    childObj.updateMatrix();
    worldMat.multiplyMatrices(parentObj.matrix, childObj.matrix);
    viewfindersInst.setMatrixAt(cIdx, worldMat);

    childObj.position.set(0, 1.72, 0.14);
    childObj.updateMatrix();
    worldMat.multiplyMatrices(parentObj.matrix, childObj.matrix);
    talliesInst.setMatrixAt(cIdx, worldMat);
  }

  // 4 Field-side broadcast parabolic audio collector microphones safely outside rope
  const micAngles = [-1.92, -1.04, 1.04, 1.92];
  const micStandGeo = tracker.trackGeo(new THREE.CylinderGeometry(0.025, 0.04, 0.78, 6));
  const micDishGeo = tracker.trackGeo(
    new THREE.SphereGeometry(0.28, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.42)
  );
  micDishGeo.rotateX(-Math.PI / 2);
  const micStandsInst = tracker.trackInst(
    new THREE.InstancedMesh(micStandGeo, frameMat, micAngles.length)
  );
  const micDishesInst = tracker.trackInst(
    new THREE.InstancedMesh(micDishGeo, canopyMat, micAngles.length)
  );
  for (let mIdx = 0; mIdx < micAngles.length; mIdx++) {
    const ang = micAngles[mIdx];
    const r = 62.35;
    parentObj.position.set(Math.sin(ang) * r, 0, -Math.cos(ang) * r);
    parentObj.lookAt(0, 0.6, 0);
    parentObj.scale.set(1, 1, 1);
    parentObj.updateMatrix();

    childObj.position.set(0, 0.39, 0);
    childObj.rotation.set(0, 0, 0);
    childObj.updateMatrix();
    worldMat.multiplyMatrices(parentObj.matrix, childObj.matrix);
    micStandsInst.setMatrixAt(mIdx, worldMat);

    childObj.position.set(0, 0.80, 0.08);
    childObj.rotation.set(-0.18, 0, 0);
    childObj.updateMatrix();
    worldMat.multiplyMatrices(parentObj.matrix, childObj.matrix);
    micDishesInst.setMatrixAt(mIdx, worldMat);
  }

  const allInst = [
    padsInst,
    postsInst,
    roofsInst,
    backsInst,
    frontRailsInst,
    roofRibsInst,
    seatBasesInst,
    seatBacksInst,
    coolerBodiesInst,
    coolerLidsInst,
    camDecksInst,
    camDeckTrimsInst,
    legsInst,
    fluidHeadsInst,
    bodiesInst,
    barrelsInst,
    lensRingsInst,
    hoodsInst,
    lensesInst,
    viewfindersInst,
    talliesInst,
    micStandsInst,
    micDishesInst,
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

export interface ArcRailingBand {
  thetaStart: number;
  thetaLen: number;
  radius: number;
  y: number;
  height?: number;
  postSpacingRad?: number;
}

/**
 * GPU-instanced tubular safety handrails and vertical stanchions along stadium stand rims
 * and concourse decks (2 draw calls total across all bands).
 */
export function createInstancedArcRailings(
  tracker: ResourceTracker,
  material: THREE.Material,
  bands: ArcRailingBand[]
): THREE.Group {
  const g = new THREE.Group();
  if (bands.length === 0) return g;

  const railMatrices: THREE.Matrix4[] = [];
  const postMatrices: THREE.Matrix4[] = [];
  const dummy = new THREE.Object3D();

  for (const b of bands) {
    const h = b.height ?? 0.92;
    const spacing = b.postSpacingRad ?? 0.14;
    const segs = Math.max(2, Math.round(b.thetaLen / spacing));
    const step = b.thetaLen / segs;
    const chord = Math.max(0.4, 2 * b.radius * Math.sin(step * 0.5) + 0.04);

    for (let i = 0; i <= segs; i++) {
      const a = b.thetaStart + i * step;
      dummy.position.set(Math.sin(a) * b.radius, b.y + h * 0.5, -Math.cos(a) * b.radius);
      dummy.rotation.set(0, -a, 0);
      dummy.scale.set(1, h, 1);
      dummy.updateMatrix();
      postMatrices.push(dummy.matrix.clone());

      if (i < segs) {
        const aMid = a + step * 0.5;
        for (const railFrac of [0.55, 0.96]) {
          dummy.position.set(
            Math.sin(aMid) * b.radius,
            b.y + h * railFrac,
            -Math.cos(aMid) * b.radius
          );
          dummy.rotation.set(0, -aMid, 0);
          dummy.scale.set(chord, 1, 1);
          dummy.updateMatrix();
          railMatrices.push(dummy.matrix.clone());
        }
      }
    }
  }

  if (railMatrices.length > 0) {
    const railGeo = tracker.trackGeo(new THREE.BoxGeometry(1, 0.065, 0.065));
    const railInst = tracker.trackInst(new THREE.InstancedMesh(railGeo, material, railMatrices.length));
    for (let i = 0; i < railMatrices.length; i++) railInst.setMatrixAt(i, railMatrices[i]);
    railInst.instanceMatrix.needsUpdate = true;
    railInst.computeBoundingBox();
    railInst.computeBoundingSphere();
    g.add(railInst);
  }
  if (postMatrices.length > 0) {
    const postGeo = tracker.trackGeo(new THREE.CylinderGeometry(0.036, 0.042, 1, 6));
    const postInst = tracker.trackInst(new THREE.InstancedMesh(postGeo, material, postMatrices.length));
    for (let i = 0; i < postMatrices.length; i++) postInst.setMatrixAt(i, postMatrices[i]);
    postInst.instanceMatrix.needsUpdate = true;
    postInst.computeBoundingBox();
    postInst.computeBoundingSphere();
    g.add(postInst);
  }
  return g;
}

export interface ArcColumnBand {
  thetaStart: number;
  thetaLen: number;
  radius: number;
  yBottom: number;
  yTop: number;
  count: number;
  colRadius?: number;
  tiltRad?: number;
}

/**
 * GPU-instanced structural columns / eave stanchions supporting stadium roofs and decks
 * (1 draw call across all bands).
 */
export function createInstancedArcColumns(
  tracker: ResourceTracker,
  material: THREE.Material,
  bands: ArcColumnBand[]
): THREE.InstancedMesh {
  let total = 0;
  for (const b of bands) total += Math.max(0, b.count);
  const colGeo = tracker.trackGeo(new THREE.CylinderGeometry(0.82, 1.0, 1, 8));
  const inst = tracker.trackInst(new THREE.InstancedMesh(colGeo, material, Math.max(1, total)));
  const dummy = new THREE.Object3D();
  let idx = 0;
  for (const b of bands) {
    const h = Math.max(0.5, b.yTop - b.yBottom);
    const rCol = b.colRadius ?? 0.38;
    const tilt = b.tiltRad ?? 0;
    for (let i = 0; i < b.count; i++) {
      const frac = b.count <= 1 ? 0.5 : i / (b.count - 1);
      const a = b.thetaStart + frac * b.thetaLen;
      dummy.position.set(
        Math.sin(a) * b.radius,
        b.yBottom + h * 0.5,
        -Math.cos(a) * b.radius
      );
      dummy.rotation.set(tilt, -a, 0);
      dummy.scale.set(rCol, h, rCol);
      dummy.updateMatrix();
      inst.setMatrixAt(idx++, dummy.matrix);
    }
  }
  inst.count = idx;
  inst.instanceMatrix.needsUpdate = true;
  inst.computeBoundingBox();
  inst.computeBoundingSphere();
  return inst;
}

export interface SkylineOptions {
  maxBaseJitter?: number;
  heightBias?: 'mixed' | 'towers' | 'terrace';
  hazeTargetHex?: string;
  hazeStrength?: number;
}

/**
 * Instanced distant city skyline with stepped setback silhouettes, cylindrical glass towers,
 * rooftop spires/terraces, radial haze tinting, and glowing crown bands (3–4 draw calls total).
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
  centerTheta = 0,
  options: SkylineOptions = {}
): THREE.Group {
  const g = new THREE.Group();
  let seed = seedInit;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  const maxJitter = options.maxBaseJitter ?? 24;
  const heightBias = options.heightBias ?? 'mixed';
  const hazeTarget = new THREE.Color(options.hazeTargetHex ?? '#7C93B2');
  const hazeStrength = options.hazeStrength ?? 0.34;
  const isTerrace = heightBias === 'terrace';

  const facadeTex = tracker.trackTex(
    createBuildingFacadeTexture(litColor, isTerrace ? 'terrace' : 'glass')
  );
  const baseCol = new THREE.Color(buildingColor);
  const hazeTint = baseCol.clone().lerp(hazeTarget, 0.32);
  const bMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      color: '#FFFFFF',
      map: facadeTex,
      emissive: hazeTint,
      emissiveIntensity: isTerrace ? 0.16 : 0.28,
      roughness: isTerrace ? 0.88 : 0.62,
      metalness: isTerrace ? 0.04 : 0.28,
      envMapIntensity: isTerrace ? 0.32 : 0.62,
    })
  );
  const wMat = tracker.trackMat(new THREE.MeshBasicMaterial({ color: litColor }));
  const boxGeo = tracker.trackGeo(new THREE.BoxGeometry(1, 1, 1));
  const inst = tracker.trackInst(new THREE.InstancedMesh(boxGeo, bMat, count));

  const cylGeo = isTerrace ? null : tracker.trackGeo(new THREE.CylinderGeometry(0.46, 0.54, 1, 8));
  const spireGeo = isTerrace
    ? tracker.trackGeo(new THREE.CylinderGeometry(0.06, 0.72, 1, 4).rotateY(Math.PI * 0.25))
    : tracker.trackGeo(new THREE.ConeGeometry(0.16, 1, 4));
  const cylInst = cylGeo ? tracker.trackInst(new THREE.InstancedMesh(cylGeo, bMat, Math.max(1, Math.ceil(count * 0.35)))) : null;
  const setbackInst = !isTerrace
    ? tracker.trackInst(new THREE.InstancedMesh(boxGeo, bMat, Math.max(1, Math.ceil(count * 0.65))))
    : null;
  const spireMat = isTerrace
    ? tracker.trackMat(
        new THREE.MeshStandardMaterial({
          color: '#3B424C',
          roughness: 0.84,
          metalness: 0.06,
        })
      )
    : bMat;
  const spireInst = tracker.trackInst(new THREE.InstancedMesh(spireGeo, spireMat, count));
  const capCount = isTerrace ? 0 : Math.ceil(count * 0.55);
  const caps = capCount > 0 ? tracker.trackInst(new THREE.InstancedMesh(boxGeo, wMat, capCount)) : null;

  const dummy = new THREE.Object3D();
  const cTmp = new THREE.Color();
  let boxIdx = 0;
  let cylIdx = 0;
  let setbackIdx = 0;
  let spireIdx = 0;
  let capIdx = 0;

  for (let i = 0; i < count; i++) {
    const jitterAngle = ((rand() - 0.5) * spanRad) / Math.max(2, count);
    const angle = centerTheta - spanRad * 0.5 + (i / Math.max(1, count - 1)) * spanRad + jitterAngle;
    const distFrac = rand();
    const dist = baseR + distFrac * maxJitter;
    const w = isTerrace ? 10 + rand() * 12 : 6 + rand() * 11;
    const d = isTerrace ? 8 + rand() * 7 : 6 + rand() * 9;
    const hRaw = minH + Math.pow(rand(), heightBias === 'towers' ? 0.72 : 1.0) * (maxH - minH);
    const h = hRaw;

    cTmp.copy(baseCol).lerp(hazeTarget, distFrac * hazeStrength);
    if (!isTerrace && rand() > 0.75 && cylInst && cylIdx < cylInst.count) {
      dummy.position.set(Math.sin(angle) * dist, h * 0.5, -Math.cos(angle) * dist);
      dummy.rotation.set(0, angle, 0);
      dummy.scale.set(w * 0.92, h, d * 0.92);
      dummy.updateMatrix();
      cylInst.setMatrixAt(cylIdx, dummy.matrix);
      cylInst.setColorAt(cylIdx, cTmp);
      cylIdx++;

      if (h > minH + (maxH - minH) * 0.52 && spireIdx < spireInst.count) {
        const spH = 4 + rand() * 8;
        dummy.position.set(Math.sin(angle) * dist, h + spH * 0.5, -Math.cos(angle) * dist);
        dummy.rotation.set(0, angle, 0);
        dummy.scale.set(w * 0.34, spH, d * 0.34);
        dummy.updateMatrix();
        spireInst.setMatrixAt(spireIdx, dummy.matrix);
        spireInst.setColorAt(spireIdx, cTmp);
        spireIdx++;
      }
    } else {
      dummy.position.set(Math.sin(angle) * dist, h * 0.5, -Math.cos(angle) * dist);
      dummy.rotation.set(0, angle, 0);
      dummy.scale.set(w, h, d);
      dummy.updateMatrix();
      inst.setMatrixAt(boxIdx, dummy.matrix);
      inst.setColorAt(boxIdx, cTmp);
      boxIdx++;

      if (isTerrace) {
        const roofH = 2.1 + rand() * 1.6;
        dummy.position.set(Math.sin(angle) * dist, h + roofH * 0.5 - 0.1, -Math.cos(angle) * dist);
        dummy.rotation.set(0, angle, 0);
        dummy.scale.set(w * 1.04, roofH, d * 1.04);
        dummy.updateMatrix();
        spireInst.setMatrixAt(spireIdx, dummy.matrix);
        spireIdx++;
      } else {
        let topH = h;
        if (setbackInst && setbackIdx < setbackInst.count && rand() > 0.42) {
          const setH = h * (0.18 + rand() * 0.22);
          dummy.position.set(Math.sin(angle) * dist, h + setH * 0.5 - 0.15, -Math.cos(angle) * dist);
          dummy.rotation.set(0, angle, 0);
          dummy.scale.set(w * 0.66, setH, d * 0.68);
          dummy.updateMatrix();
          setbackInst.setMatrixAt(setbackIdx, dummy.matrix);
          setbackInst.setColorAt(setbackIdx, cTmp);
          setbackIdx++;
          topH += setH;
        }
        if (topH > minH + (maxH - minH) * 0.56 && rand() > 0.52 && spireIdx < spireInst.count) {
          const spH = 4 + rand() * 7;
          dummy.position.set(Math.sin(angle) * dist, topH + spH * 0.5, -Math.cos(angle) * dist);
          dummy.rotation.set(0, angle, 0);
          dummy.scale.set(w * 0.26, spH, d * 0.26);
          dummy.updateMatrix();
          spireInst.setMatrixAt(spireIdx, dummy.matrix);
          spireInst.setColorAt(spireIdx, cTmp);
          spireIdx++;
        }
        if (caps && i % 2 === 0 && capIdx < caps.count) {
          dummy.position.set(
            Math.sin(angle) * (dist - d * 0.48),
            h * 0.90,
            -Math.cos(angle) * (dist - d * 0.48)
          );
          dummy.rotation.set(0, angle, 0);
          dummy.scale.set(w * 0.68, 0.95, 0.35);
          dummy.updateMatrix();
          caps.setMatrixAt(capIdx++, dummy.matrix);
        }
      }
    }
  }

  inst.count = boxIdx;
  inst.instanceMatrix.needsUpdate = true;
  if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
  inst.computeBoundingSphere();
  g.add(inst);

  if (cylInst && cylIdx > 0) {
    cylInst.count = cylIdx;
    cylInst.instanceMatrix.needsUpdate = true;
    if (cylInst.instanceColor) cylInst.instanceColor.needsUpdate = true;
    cylInst.computeBoundingSphere();
    g.add(cylInst);
  }
  if (setbackInst && setbackIdx > 0) {
    setbackInst.count = setbackIdx;
    setbackInst.instanceMatrix.needsUpdate = true;
    if (setbackInst.instanceColor) setbackInst.instanceColor.needsUpdate = true;
    setbackInst.computeBoundingSphere();
    g.add(setbackInst);
  }
  if (spireIdx > 0) {
    spireInst.count = spireIdx;
    spireInst.instanceMatrix.needsUpdate = true;
    if (spireInst.instanceColor) spireInst.instanceColor.needsUpdate = true;
    spireInst.computeBoundingSphere();
    g.add(spireInst);
  }
  if (caps && capIdx > 0) {
    caps.count = capIdx;
    caps.instanceMatrix.needsUpdate = true;
    caps.computeBoundingSphere();
    g.add(caps);
  }
  return g;
}

/**
 * Sculpted 3D multi-row mountain massif or flat-topped sandstone plateau wrapping a horizon arc
 * with inward-facing geometry normals, natural spur/ravine relief, and baked vertex AO shading.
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
      color: '#FFFFFF',
      map: rockTex,
      emissive: ridgeColor,
      emissiveIntensity: 0.14,
      roughness: 0.94,
      metalness: 0.0,
      vertexColors: true,
      flatShading: false,
    })
  );

  // Precompute coherent height & spur offsets along angular slices
  const sliceHeights: number[] = [];
  const sliceSpurs: number[] = [];
  const p0 = rand() * Math.PI * 2;
  const p1 = rand() * Math.PI * 2;
  for (let i = 0; i <= segments; i++) {
    const frac = i / segments;
    const edgeFade = Math.sin(frac * Math.PI);
    let h = peakHeight * edgeFade;
    if (flatTop) {
      const plateauMask =
        frac > 0.20 && frac < 0.80
          ? 1.0
          : Math.pow(Math.max(0.05, Math.min(frac / 0.20, (1 - frac) / 0.20)), 0.88);
      const buttress = 0.025 * Math.sin(frac * 26 + p0) + 0.015 * Math.cos(frac * 44 + p1);
      h = peakHeight * (0.94 + buttress) * plateauMask;
    } else {
      const harmonic =
        0.62 +
        0.25 * Math.sin(frac * Math.PI * 4.5 + p0) +
        0.14 * Math.cos(frac * Math.PI * 9.2 + p1) +
        0.08 * Math.sin(frac * Math.PI * 17.0 + p0 * 1.7);
      h *= Math.max(0.22, harmonic);
    }
    sliceHeights.push(Math.max(1.2, h));
    sliceSpurs.push(
      Math.sin(frac * Math.PI * 6.5 + p1) * 0.55 + Math.cos(frac * Math.PI * 13.0 + p0) * 0.45
    );
  }

  // 6 elevation profile rows for 3D cliff volume & clean grounding
  const rowCount = 6;
  const radialDepth = Math.min(11, Math.max(5.5, peakHeight * 0.20));
  const rowSpecs = flatTop
    ? [
        { rOff: -0.45, hFrac: 0.0, yFloor: -0.8, vUv: 1.0, spurMul: 0.6 },
        { rOff: -0.24, hFrac: 0.28, yFloor: 0.2, vUv: 0.78, spurMul: 1.1 },
        { rOff: -0.08, hFrac: 0.66, yFloor: 0.4, vUv: 0.46, spurMul: 1.35 },
        { rOff: 0.04, hFrac: 0.96, yFloor: 0.6, vUv: 0.14, spurMul: 0.75 },
        { rOff: 0.22, hFrac: 1.0, yFloor: 0.8, vUv: 0.0, spurMul: 0.35 },
        { rOff: 0.52, hFrac: 0.55, yFloor: -0.4, vUv: 0.35, spurMul: 0.0 },
      ]
    : [
        { rOff: -0.48, hFrac: 0.0, yFloor: -0.8, vUv: 1.0, spurMul: 0.75 },
        { rOff: -0.24, hFrac: 0.26, yFloor: 0.2, vUv: 0.76, spurMul: 1.15 },
        { rOff: -0.06, hFrac: 0.56, yFloor: 0.4, vUv: 0.48, spurMul: 1.25 },
        { rOff: 0.08, hFrac: 0.84, yFloor: 0.6, vUv: 0.22, spurMul: 0.85 },
        { rOff: 0.24, hFrac: 1.0, yFloor: 0.8, vUv: 0.0, spurMul: 0.40 },
        { rOff: 0.54, hFrac: 0.48, yFloor: -0.4, vUv: 0.38, spurMul: 0.0 },
      ];

  const baseCol = new THREE.Color(baseColor);
  const ridgeCol = new THREE.Color(ridgeColor);
  const scrubCol = baseCol.clone().lerp(new THREE.Color('#273A2B'), 0.42);
  const cTmp = new THREE.Color();

  const positions: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= segments; i++) {
    const frac = i / segments;
    const angle = centerTheta - spanAngle * 0.5 + frac * spanAngle;
    const sinA = Math.sin(angle);
    const cosA = Math.cos(angle);
    const h = sliceHeights[i];
    const spur = sliceSpurs[i];

    for (let rIdx = 0; rIdx < rowCount; rIdx++) {
      const spec = rowSpecs[rIdx];
      const rLocal = radius + spec.rOff * radialDepth + spur * spec.spurMul * 2.2;
      const yLocal = spec.hFrac === 0 ? spec.yFloor : Math.max(spec.yFloor, h * spec.hFrac);
      positions.push(sinA * rLocal, yLocal, -cosA * rLocal);
      uvs.push(frac * 3.5, spec.vUv);

      // Ravine AO + elevation coloration (darker scrub skirt, sunlit upper crags)
      const gullyAo = 0.84 + 0.16 * (-spur); // spurs projecting forward brighten, recessed gullies darken
      if (rIdx <= 1) {
        cTmp.copy(scrubCol).lerp(baseCol, rIdx * 0.65);
      } else if (rIdx >= 3) {
        cTmp.copy(baseCol).lerp(ridgeCol, rIdx === 4 ? 0.42 : 0.24);
      } else {
        cTmp.copy(baseCol);
      }
      cTmp.multiplyScalar(gullyAo);
      colors.push(cTmp.r, cTmp.g, cTmp.b);
    }

    if (i < segments) {
      for (let rIdx = 0; rIdx < rowCount - 1; rIdx++) {
        const a = i * rowCount + rIdx;
        const b = a + 1;
        const c = (i + 1) * rowCount + rIdx;
        const d = c + 1;
        // Counter-clockwise inward winding facing the stadium center (0, 0, 0)
        indices.push(a, c, b, b, c, d);
      }
    }
  }

  const geo = tracker.trackGeo(new THREE.BufferGeometry());
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  return mesh;
}

/**
 * Curved feathered atmospheric mist ribbon (e.g. Table Mountain "tablecloth" mist or valley haze)
 * with smooth horizontal edge-to-edge dissolve and gentle GPU wind drift.
 */
export function createLayeredMistArc(
  tracker: ResourceTracker,
  radius: number,
  yCenter: number,
  height: number,
  spanAngle: number,
  tintHex: string,
  opacity: number,
  centerTheta = 0,
  scrollSpeed = 0.012
): THREE.Mesh {
  const segments = 36;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const yBot = yCenter - height * 0.5;
  const yTop = yCenter + height * 0.5;

  for (let i = 0; i <= segments; i++) {
    const frac = i / segments;
    const angle = centerTheta - spanAngle * 0.5 + frac * spanAngle;
    const x = Math.sin(angle) * radius;
    const z = -Math.cos(angle) * radius;
    const waveY = Math.sin(frac * Math.PI * 3.0) * (height * 0.08);
    positions.push(x, yBot + waveY, z);
    uvs.push(frac, 1);
    positions.push(x, yTop + waveY, z);
    uvs.push(frac, 0);
    if (i < segments) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = tracker.trackGeo(new THREE.BufferGeometry());
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  const mistTex = tracker.trackTex(createMistRibbonTexture());
  const mat = tracker.trackMat(
    new THREE.MeshBasicMaterial({
      color: tintHex,
      map: mistTex,
      transparent: true,
      opacity,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: true,
    })
  );
  mat.customProgramCacheKey = () => `mist-ribbon-${scrollSpeed.toFixed(4)}`;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uMistTime = _mistTimeUniform;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vMistArcUv;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvMistArcUv = uv;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nuniform float uMistTime;\nvarying vec2 vMistArcUv;'
      )
      .replace(
        '#include <map_fragment>',
        `#ifdef USE_MAP
          vec2 driftUv = vec2(vMistArcUv.x * 2.2 + uMistTime * ${scrollSpeed.toFixed(4)}, vMistArcUv.y);
          vec4 sampledDiffuseColor = texture2D( map, driftUv );
          diffuseColor *= sampledDiffuseColor;
          diffuseColor.a *= sin(clamp(vMistArcUv.x, 0.0, 1.0) * 3.14159265);
        #endif`
      );
  };

  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 2;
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
 * Instanced composite broadleaf Oak trees (2 draw calls: root-flared scaffold-branched trunks +
 * 6-lobe baked-AO leafy crowns with gentle wind sway).
 */
export function createOakTreesInstanced(
  tracker: ResourceTracker,
  placements: Array<{ x: number; z: number; scale: number }>,
  leafColors = ['#2E5C26', '#3A6F2E', '#254C20', '#487A34', '#346329']
): THREE.Group {
  const g = new THREE.Group();
  const count = placements.length;
  if (count === 0) return g;

  const barkTex = tracker.trackTex(createBarkTexture());
  const foliageTex = tracker.trackTex(createFoliageTexture());

  // Main furrowed trunk + 3 splayed scaffold limbs merged into 1 geometry
  const mainTrunk = new THREE.CylinderGeometry(0.36, 0.84, 5.4, 8);
  const limbA = new THREE.CylinderGeometry(0.14, 0.28, 3.1, 6);
  limbA.rotateZ(0.56);
  limbA.translate(-1.05, 2.55, 0.35);
  const limbB = new THREE.CylinderGeometry(0.14, 0.26, 3.0, 6);
  limbB.rotateZ(-0.54);
  limbB.rotateY(0.5);
  limbB.translate(1.05, 2.6, -0.3);
  const limbC = new THREE.CylinderGeometry(0.13, 0.24, 2.8, 6);
  limbC.rotateX(-0.52);
  limbC.translate(0.1, 2.45, -0.95);
  const trunkGeo = tracker.trackGeo(mergeSimpleGeometries([mainTrunk, limbA, limbB, limbC]));
  mainTrunk.dispose();
  limbA.dispose();
  limbB.dispose();
  limbC.dispose();

  const trunkMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({ color: '#9C826B', map: barkTex, roughness: 0.94 })
  );
  const trunks = tracker.trackInst(new THREE.InstancedMesh(trunkGeo, trunkMat, count));

  // Composite 6-lobe asymmetric oak canopy with baked underside/interior vertex AO (1 draw call)
  const lobeSpecs = [
    { r: 3.35, sx: 1.20, sy: 0.82, sz: 1.12, x: 0.0, y: 0.15, z: 0.0 },
    { r: 2.60, sx: 1.08, sy: 0.88, sz: 1.02, x: -2.25, y: -0.45, z: 0.85 },
    { r: 2.50, sx: 1.06, sy: 0.86, sz: 1.04, x: 2.35, y: -0.35, z: -0.65 },
    { r: 2.28, sx: 1.10, sy: 0.85, sz: 1.05, x: 0.35, y: 1.85, z: 0.35 },
    { r: 2.15, sx: 1.04, sy: 0.82, sz: 1.06, x: -0.95, y: 0.95, z: -1.75 },
    { r: 2.05, sx: 1.05, sy: 0.84, sz: 1.02, x: 1.15, y: 0.75, z: 1.65 },
  ];
  const lobeGeos = lobeSpecs.map((s) => {
    const l = new THREE.IcosahedronGeometry(s.r, 1);
    l.scale(s.sx, s.sy, s.sz);
    l.translate(s.x, s.y, s.z);
    return l;
  });
  const crownGeo = tracker.trackGeo(
    bakeVertexVerticalAo(mergeSimpleGeometries(lobeGeos), 0.56, 1.0, 0.12)
  );
  for (const l of lobeGeos) l.dispose();

  const crownMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      color: '#FFFFFF',
      map: foliageTex,
      roughness: 0.88,
      vertexColors: true,
    })
  );
  attachFoliageWindShader(crownMat, 0.28);
  const crowns = tracker.trackInst(new THREE.InstancedMesh(crownGeo, crownMat, count));

  const dummy = new THREE.Object3D();
  const cols = leafColors.map((h) => new THREE.Color(h));

  for (let i = 0; i < count; i++) {
    const p = placements[i];
    const wVar = p.scale * (0.90 + ((i * 7) % 5) * 0.06);
    const hVar = p.scale * (0.92 + ((i * 11) % 5) * 0.05);
    const tiltX = (((i * 13) % 7) - 3) * 0.015;
    const tiltZ = (((i * 17) % 7) - 3) * 0.015;

    dummy.position.set(p.x, 2.7 * hVar, p.z);
    dummy.rotation.set(tiltX, i * 1.1, tiltZ);
    dummy.scale.set(wVar, hVar, wVar);
    dummy.updateMatrix();
    trunks.setMatrixAt(i, dummy.matrix);

    dummy.position.set(p.x, 6.85 * hVar, p.z);
    dummy.rotation.set(tiltX, i * 1.7, tiltZ);
    dummy.scale.set(wVar, hVar, wVar);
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
 * Instanced conifer / Himalayan pine trees (2 draw calls: tapered bark trunks +
 * 5 irregular sculpted drooping needle tiers with baked vertex AO & wind sway).
 */
export function createPineTreesInstanced(
  tracker: ResourceTracker,
  placements: Array<{ x: number; z: number; scale: number; y?: number }>,
  leafColors = ['#1D3C2C', '#244A34', '#183226', '#2D583D', '#224432']
): THREE.Group {
  const g = new THREE.Group();
  const count = placements.length;
  if (count === 0) return g;

  const barkTex = tracker.trackTex(createBarkTexture());
  const needleTex = tracker.trackTex(createConiferNeedleTexture());

  const mainTrunk = new THREE.CylinderGeometry(0.22, 0.62, 5.2, 7);
  const stubA = new THREE.CylinderGeometry(0.08, 0.14, 1.5, 5);
  stubA.rotateZ(0.82);
  stubA.translate(-0.55, 1.6, 0.15);
  const stubB = new THREE.CylinderGeometry(0.08, 0.13, 1.4, 5);
  stubB.rotateZ(-0.78);
  stubB.translate(0.52, 2.05, -0.2);
  const trunkGeo = tracker.trackGeo(mergeSimpleGeometries([mainTrunk, stubA, stubB]));
  mainTrunk.dispose();
  stubA.dispose();
  stubB.dispose();

  const trunkMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({ color: '#8A7058', map: barkTex, roughness: 0.94 })
  );
  const trunks = tracker.trackInst(new THREE.InstancedMesh(trunkGeo, trunkMat, count));

  // 5 overlapping radially scalloped drooping conifer bough tiers with baked vertex AO
  const tierSpecs = [
    { r: 3.55, h: 3.9, y: -2.2, rot: 0.0 },
    { r: 3.05, h: 3.8, y: -0.45, rot: 0.42 },
    { r: 2.50, h: 3.6, y: 1.30, rot: 0.85 },
    { r: 1.90, h: 3.4, y: 2.95, rot: 1.28 },
    { r: 1.25, h: 3.2, y: 4.55, rot: 1.72 },
  ];
  const tiers = tierSpecs.map((t, tIdx) => {
    const c = new THREE.ConeGeometry(t.r, t.h, 9, 1);
    const pos = c.attributes.position;
    for (let v = 0; v < pos.count; v++) {
      const py = pos.getY(v);
      if (py < 0) {
        const px = pos.getX(v);
        const pz = pos.getZ(v);
        const ang = Math.atan2(pz, px);
        const scallop = 0.86 + 0.24 * Math.abs(Math.sin(ang * 4.5 + tIdx * 1.1));
        pos.setX(v, px * scallop);
        pos.setZ(v, pz * scallop);
        pos.setY(v, py - 0.24 * Math.sin(ang * 3 + tIdx));
      }
    }
    c.rotateY(t.rot);
    c.translate(0, t.y, 0);
    c.computeVertexNormals();
    return c;
  });
  const coneGeo = tracker.trackGeo(
    bakeVertexVerticalAo(mergeSimpleGeometries(tiers), 0.50, 1.0, 0.10)
  );
  for (const t of tiers) t.dispose();

  const coneMat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      color: '#FFFFFF',
      map: needleTex,
      roughness: 0.90,
      vertexColors: true,
    })
  );
  attachFoliageWindShader(coneMat, 0.22);
  const cones = tracker.trackInst(new THREE.InstancedMesh(coneGeo, coneMat, count));

  const dummy = new THREE.Object3D();
  const cols = leafColors.map((h) => new THREE.Color(h));
  for (let i = 0; i < count; i++) {
    const p = placements[i];
    const baseY = p.y ?? 0;
    const wVar = p.scale * (0.88 + ((i * 5) % 5) * 0.06);
    const hVar = p.scale * (0.94 + ((i * 9) % 5) * 0.07);

    dummy.position.set(p.x, baseY + 2.5 * hVar, p.z);
    dummy.rotation.set(0, i * 0.9, 0);
    dummy.scale.set(wVar, hVar, wVar);
    dummy.updateMatrix();
    trunks.setMatrixAt(i, dummy.matrix);

    dummy.position.set(p.x, baseY + 7.2 * hVar, p.z);
    dummy.rotation.set(0, i * 1.4, 0);
    dummy.scale.set(wVar, hVar * 1.06, wVar);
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

function parseCssColorSafe(cssColor?: string): THREE.Color {
  if (!cssColor) return new THREE.Color('#488A3C');
  const m = cssColor.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i);
  if (m) {
    return new THREE.Color(
      Math.min(1, Number(m[1]) / 255),
      Math.min(1, Number(m[2]) / 255),
      Math.min(1, Number(m[3]) / 255)
    );
  }
  try {
    return new THREE.Color(cssColor);
  } catch {
    return new THREE.Color('#488A3C');
  }
}

/**
 * Builds a multi-blade curved 3D grass clump geometry with 2 vertical segments per blade
 * (natural arch, tapered tip, upward-biased smooth normals, and baked root-to-tip vertex AO).
 */
export function buildCurvedGrassClumpGeometry(
  bladeCount: number,
  minHeight: number,
  maxHeight: number,
  halfWidth: number,
  spreadRadius: number,
  bendAmount: number,
  seedInit = 1901
): THREE.BufferGeometry {
  const count = Math.max(2, bladeCount);
  const vertsPerBlade = 5;
  const trisPerBlade = 3;
  const totalVerts = count * vertsPerBlade;
  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const colors = new Float32Array(totalVerts * 3);
  const indices: number[] = [];

  let seed = seedInit;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  const nTmp = new THREE.Vector3();
  const rootAo = 0.52;
  const midAo = 0.82;
  const tipAo = 1.06;

  for (let b = 0; b < count; b++) {
    const yaw = (b / count) * Math.PI * 2 + (rand() - 0.5) * 0.48;
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    const ox = cosY * spreadRadius * (0.25 + rand() * 0.75);
    const oz = sinY * spreadRadius * (0.25 + rand() * 0.75);
    const h = minHeight + rand() * (maxHeight - minHeight);
    const hw = halfWidth * (0.85 + rand() * 0.35);
    const bend = bendAmount * (0.75 + rand() * 0.55);

    // Local blade tangent (width axis) and outward curve axis
    const tx = -sinY;
    const tz = cosY;
    const fx = cosY;
    const fz = sinY;

    const vBase = b * vertsPerBlade;
    const pts: Array<[number, number, number, number]> = [
      [ox - tx * hw, 0.0, oz - tz * hw, rootAo],
      [ox + tx * hw, 0.0, oz + tz * hw, rootAo],
      [ox - tx * hw * 0.58 + fx * bend * 0.32, h * 0.52, oz - tz * hw * 0.58 + fz * bend * 0.32, midAo],
      [ox + tx * hw * 0.58 + fx * bend * 0.32, h * 0.52, oz + tz * hw * 0.58 + fz * bend * 0.32, midAo],
      [ox + fx * bend, h, oz + fz * bend, tipAo],
    ];

    for (let k = 0; k < vertsPerBlade; k++) {
      const i3 = (vBase + k) * 3;
      const [px, py, pz, ao] = pts[k];
      positions[i3] = px;
      positions[i3 + 1] = py;
      positions[i3 + 2] = pz;

      // Upward-biased organic normal keeps turf unified with ground shading
      const upWeight = k === 4 ? 0.96 : k >= 2 ? 0.90 : 0.84;
      nTmp.set(fx * 0.38, upWeight, fz * 0.38).normalize();
      normals[i3] = nTmp.x;
      normals[i3 + 1] = nTmp.y;
      normals[i3 + 2] = nTmp.z;

      colors[i3] = ao;
      colors[i3 + 1] = ao;
      colors[i3 + 2] = ao;
    }

    indices.push(
      vBase, vBase + 1, vBase + 2,
      vBase + 1, vBase + 3, vBase + 2,
      vBase + 2, vBase + 3, vBase + 4
    );
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setIndex(indices);
  if (trisPerBlade * count * 3 !== indices.length) {
    geo.computeVertexNormals();
  }
  return geo;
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
 * GPU-instanced curved 5-blade grass clumps placed outside the playing field
 * (boundary verge, landscaped garden banks, and grassy berms) with baked root-to-tip AO,
 * dual-frequency wind sway via `_stadiumWindUniform`, and per-instance color variation.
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

  const geo = tracker.trackGeo(
    buildCurvedGrassClumpGeometry(5, 0.32, 0.46, 0.048, 0.12, 0.11, seedInit + 7)
  );

  const mat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      color: '#FFFFFF',
      vertexColors: true,
      roughness: 0.88,
      metalness: 0.0,
      side: THREE.DoubleSide,
      envMapIntensity: 0.22,
    })
  );
  mat.customProgramCacheKey = () => 'instanced-grass-wind-v2';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uWindTime = _stadiumWindUniform;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nuniform float uWindTime;`)
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         #ifdef USE_INSTANCING
           float gPhase = instanceMatrix[3][0] * 0.31 + instanceMatrix[3][2] * 0.27;
           float gSway = sin(uWindTime * 1.9 + gPhase) * 0.046 + sin(uWindTime * 3.1 + gPhase * 1.4) * 0.016;
           float tipMask = pow(clamp(position.y / 0.44, 0.0, 1.0), 1.45);
           transformed.x += gSway * tipMask;
           transformed.z += cos(uWindTime * 1.5 + gPhase) * 0.03 * tipMask;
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
        const sH = 0.68 + rand() * 0.88;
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

export interface OutfieldGrassOptions {
  outfieldTint: string;
  fieldRadius: number;
  ropeRadius: number;
  totalClumps: number;
  seedInit?: number;
}

/**
 * Priority 3A: GPU-instanced manicured 3D playing-field grass clumps spanning the cricket
 * outfield (`r <= ropeRadius - 0.18m`), strictly excluding the 22-yard pitch & skirt.
 * Matches each venue's turf tint and parallel/cross mowing stripe bands, tapers smoothly with
 * camera distance to avoid shimmer, and animates gently in wind without burying the ball.
 */
export function createInstancedOutfieldGrass(
  tracker: ResourceTracker,
  opts: OutfieldGrassOptions
): THREE.Group {
  const g = new THREE.Group();
  g.name = 'instanced_outfield_grass';
  const totalClumps = Math.max(0, Math.floor(opts.totalClumps));
  if (totalClumps === 0) return g;

  const { outfieldTint, fieldRadius, ropeRadius } = opts;
  const seedInit = opts.seedInit ?? 9403;

  // Compact 4-blade curved clump (20 verts / 12 tris per clump) calibrated for low-cut outfield turf
  const geo = tracker.trackGeo(
    buildCurvedGrassClumpGeometry(4, 0.052, 0.078, 0.026, 0.065, 0.032, seedInit + 19)
  );

  const mat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      color: '#FFFFFF',
      vertexColors: true,
      roughness: 0.86,
      metalness: 0.0,
      side: THREE.DoubleSide,
      envMapIntensity: 0.24,
    })
  );
  mat.customProgramCacheKey = () => 'outfield-grass-wind-v1';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uWindTime = _stadiumWindUniform;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nuniform float uWindTime;`)
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         #ifdef USE_INSTANCING
           vec4 gViewCenter = viewMatrix * modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
           float gDist = length(gViewCenter.xyz);
           float distFade = mix(1.0, 0.20, smoothstep(34.0, 74.0, gDist));
           float gPhase = instanceMatrix[3][0] * 0.27 + instanceMatrix[3][2] * 0.31;
           float tipMask = pow(clamp(position.y / 0.078, 0.0, 1.0), 1.4);
           transformed.y *= distFade;
           transformed.x += (sin(uWindTime * 1.85 + gPhase) * 0.011 + sin(uWindTime * 3.1 + gPhase * 1.3) * 0.004) * tipMask * distFade;
           transformed.z += cos(uWindTime * 1.45 + gPhase) * 0.007 * tipMask * distFade;
         #endif`
      );
  };

  // Match exact outfield albedo color & mowing stripe math from createOutfieldTexture
  const baseTurf = parseCssColorSafe(outfieldTint).lerp(new THREE.Color('#32782A'), 0.62);
  const lightMow = new THREE.Color('#94D878');
  const darkMow = new THREE.Color('#2A6224');
  const crossLight = new THREE.Color('#A8E28C');
  const crossDark = new THREE.Color('#326E2C');
  const infieldWarm = new THREE.Color('#8ED068');
  const stripeW = (fieldRadius * 2) / 22;
  const crossH = (fieldRadius * 2) / 18;
  const maxR = Math.max(8, ropeRadius - 0.18);

  let seed = seedInit;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  const innerMatrices: number[] = [];
  const innerColors: number[] = [];
  const outerChunks: Array<{ matrices: number[]; colors: number[] }> = [
    { matrices: [], colors: [] },
    { matrices: [], colors: [] },
    { matrices: [], colors: [] },
    { matrices: [], colors: [] },
  ];

  const dummy = new THREE.Object3D();
  const cTmp = new THREE.Color();
  const innerQuota = Math.round(totalClumps * 0.44);
  const outerQuota = totalClumps - innerQuota;

  const isInsidePitchExclusion = (x: number, z: number): boolean => {
    // Keep 22-yard pitch + grassy fringe skirt clear, plus thin bowler run-up pads
    if (Math.abs(x) < 2.05 && Math.abs(z) < 12.1) return true;
    if (Math.abs(x) < 1.85 && Math.abs(z) >= 12.1 && Math.abs(z) <= 21.4 && rand() < 0.72) {
      return true;
    }
    return false;
  };

  const computeTurfColor = (x: number, z: number, r: number): THREE.Color => {
    cTmp.copy(baseTurf);
    const stripeIdx = Math.floor((x + fieldRadius) / stripeW);
    if (stripeIdx % 2 === 0) cTmp.lerp(lightMow, 0.11);
    else cTmp.lerp(darkMow, 0.12);

    const crossIdx = Math.floor((z + fieldRadius) / crossH);
    if (crossIdx % 2 === 0) cTmp.lerp(crossLight, 0.035);
    else cTmp.lerp(crossDark, 0.035);

    // Subtle infield-to-outfield lushness curve + organic moisture patch modulation
    const rFrac = r / fieldRadius;
    if (rFrac < 0.45) cTmp.lerp(infieldWarm, 0.10 * (1 - rFrac / 0.45));
    const patch = Math.sin(x * 0.13 + z * 0.09) * Math.cos(x * 0.07 - z * 0.11);
    cTmp.multiplyScalar(0.92 + patch * 0.06 + (rand() - 0.5) * 0.12);
    return cTmp;
  };

  // Zone 1: Dense manicured 30-yard infield ring & camera foreground (`3.0m .. 31.5m`)
  let placedInner = 0;
  let guard = 0;
  while (placedInner < innerQuota && guard < innerQuota * 5) {
    guard++;
    const u = rand();
    const r = 2.4 + Math.pow(u, 0.65) * 29.1;
    const theta = rand() * Math.PI * 2;
    const x = Math.sin(theta) * r;
    const z = -Math.cos(theta) * r;
    if (isInsidePitchExclusion(x, z)) continue;

    // Slightly shorter manicured cut inside the inner ring so ball stays crisp
    const sW = 0.85 + rand() * 0.55;
    const sH = 0.72 + rand() * 0.36;
    dummy.position.set(x, 0, z);
    dummy.rotation.set((rand() - 0.5) * 0.08, rand() * Math.PI * 2, (rand() - 0.5) * 0.08);
    dummy.scale.set(sW, sH, sW);
    dummy.updateMatrix();
    for (let k = 0; k < 16; k++) innerMatrices.push(dummy.matrix.elements[k]);

    const col = computeTurfColor(x, z, r);
    innerColors.push(col.r, col.g, col.b);
    placedInner++;
  }

  // Zone 2: Lusher outer outfield (`31.5m .. maxR`) chunked into 4 angular quadrants for frustum culling
  let placedOuter = 0;
  guard = 0;
  while (placedOuter < outerQuota && guard < outerQuota * 3) {
    guard++;
    const r = Math.sqrt(31.5 * 31.5 + rand() * (maxR * maxR - 31.5 * 31.5));
    const theta = rand() * Math.PI * 2;
    const x = Math.sin(theta) * r;
    const z = -Math.cos(theta) * r;
    const qIdx = Math.min(3, Math.floor((theta / (Math.PI * 2)) * 4));

    const sW = 0.95 + rand() * 0.65;
    const sH = 0.94 + rand() * 0.44;
    dummy.position.set(x, 0, z);
    dummy.rotation.set((rand() - 0.5) * 0.10, rand() * Math.PI * 2, (rand() - 0.5) * 0.10);
    dummy.scale.set(sW, sH, sW);
    dummy.updateMatrix();
    const bucket = outerChunks[qIdx];
    for (let k = 0; k < 16; k++) bucket.matrices.push(dummy.matrix.elements[k]);

    const col = computeTurfColor(x, z, r);
    bucket.colors.push(col.r, col.g, col.b);
    placedOuter++;
  }

  const buildBucketInst = (matrices: number[], colors: number[]) => {
    const n = colors.length / 3;
    if (n <= 0) return;
    const inst = tracker.trackInst(new THREE.InstancedMesh(geo, mat, n));
    inst.frustumCulled = true;
    inst.receiveShadow = false;
    inst.castShadow = false;
    inst.instanceMatrix.array.set(matrices);
    inst.instanceMatrix.needsUpdate = true;
    cTmp.setRGB(colors[0], colors[1], colors[2]);
    inst.setColorAt(0, cTmp);
    if (inst.instanceColor) {
      inst.instanceColor.array.set(colors);
      inst.instanceColor.needsUpdate = true;
    }
    inst.computeBoundingBox();
    inst.computeBoundingSphere();
    g.add(inst);
  };

  buildBucketInst(innerMatrices, innerColors);
  for (const chunk of outerChunks) {
    buildBucketInst(chunk.matrices, chunk.colors);
  }

  return g;
}

export interface PitchFringeGrassOptions {
  outfieldTint?: string;
  ropeRadius?: number;
  apronInnerRadius?: number;
  fringeCount?: number;
  seedInit?: number;
}

/**
 * Priority 3B: Short GPU-instanced pitch-skirt fringe tufts along the eastern/western borders
 * of the 22-yard strip (`1.56m <= |x| <= 1.96m`, strictly outside the 3.05m clay pitch & creases)
 * plus outer warning-apron turf transition tufts (`r ~ 63.2m`) so the pitch, square, and
 * apron merge seamlessly in 3D with zero Z-fighting.
 */
export function createInstancedPitchFringeGrass(
  tracker: ResourceTracker,
  opts: PitchFringeGrassOptions
): THREE.Group {
  const g = new THREE.Group();
  g.name = 'instanced_pitch_fringe_grass';

  const count = Math.max(0, Math.floor(opts.fringeCount ?? 520));
  if (count === 0) return g;

  const seedInit = opts.seedInit ?? 7193;
  const apronR = opts.apronInnerRadius ?? 63.4;

  // Compact 3-blade ultra-low mowed fringe clump (15 verts / 9 tris)
  const geo = tracker.trackGeo(
    buildCurvedGrassClumpGeometry(3, 0.024, 0.044, 0.020, 0.045, 0.018, seedInit + 31)
  );
  const mat = tracker.trackMat(
    new THREE.MeshStandardMaterial({
      color: '#FFFFFF',
      vertexColors: true,
      roughness: 0.88,
      metalness: 0.0,
      side: THREE.DoubleSide,
      envMapIntensity: 0.22,
    })
  );
  mat.customProgramCacheKey = () => 'pitch-fringe-grass-wind-v1';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uWindTime = _stadiumWindUniform;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nuniform float uWindTime;`)
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         #ifdef USE_INSTANCING
           vec4 fViewCenter = viewMatrix * modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
           float fDistFade = mix(1.0, 0.18, smoothstep(26.0, 66.0, length(fViewCenter.xyz)));
           float fPhase = instanceMatrix[3][0] * 0.41 + instanceMatrix[3][2] * 0.37;
           float tipMask = pow(clamp(position.y / 0.044, 0.0, 1.0), 1.4);
           transformed.y *= fDistFade;
           transformed.x += sin(uWindTime * 1.95 + fPhase) * 0.005 * tipMask * fDistFade;
           transformed.z += cos(uWindTime * 1.55 + fPhase) * 0.004 * tipMask * fDistFade;
         #endif`
      );
  };

  const baseTurf = parseCssColorSafe(opts.outfieldTint).lerp(new THREE.Color('#2B6D29'), 0.58);
  const dryEdgeTint = new THREE.Color('#5F7E3A');
  const lushSquareTint = new THREE.Color('#478939');

  let seed = seedInit;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  const skirtCount = Math.round(count * 0.65);
  const apronCount = count - skirtCount;
  const dummy = new THREE.Object3D();
  const cTmp = new THREE.Color();

  // 1. Pitch-skirt outer border fringe (`1.56m <= |x| <= 1.96m`, `|z| <= 11.45m`)
  if (skirtCount > 0) {
    const skirtInst = tracker.trackInst(new THREE.InstancedMesh(geo, mat, skirtCount));
    skirtInst.frustumCulled = true;
    skirtInst.receiveShadow = false;
    skirtInst.castShadow = false;

    for (let i = 0; i < skirtCount; i++) {
      const sideSign = i % 2 === 0 ? -1 : 1;
      const edgeFrac = rand(); // 0 = near clay border (1.56m), 1 = outer square turf (1.96m)
      const x = sideSign * (1.56 + edgeFrac * 0.40);
      const z = (rand() * 2 - 1) * 11.45;
      const sW = 0.8 + rand() * 0.45;
      const sH = 0.58 + edgeFrac * 0.52 + rand() * 0.25;

      dummy.position.set(x, 0.008, z);
      dummy.rotation.set((rand() - 0.5) * 0.08, rand() * Math.PI * 2, (rand() - 0.5) * 0.08);
      dummy.scale.set(sW, sH, sW);
      dummy.updateMatrix();
      skirtInst.setMatrixAt(i, dummy.matrix);

      cTmp.copy(baseTurf).lerp(edgeFrac < 0.35 ? dryEdgeTint : lushSquareTint, 0.38);
      cTmp.multiplyScalar(0.88 + rand() * 0.22);
      skirtInst.setColorAt(i, cTmp);
    }
    skirtInst.instanceMatrix.needsUpdate = true;
    if (skirtInst.instanceColor) skirtInst.instanceColor.needsUpdate = true;
    skirtInst.computeBoundingBox();
    skirtInst.computeBoundingSphere();
    g.add(skirtInst);
  }

  // 2. Outer turf-to-warning-apron transition fringe (`apronR - 0.28m .. apronR + 0.14m`)
  if (apronCount > 0) {
    const apronInst = tracker.trackInst(new THREE.InstancedMesh(geo, mat, apronCount));
    apronInst.frustumCulled = true;
    apronInst.receiveShadow = false;
    apronInst.castShadow = false;
    const minR = Math.max(opts.ropeRadius + 1.0, apronR - 0.28);

    for (let i = 0; i < apronCount; i++) {
      const theta = (i / apronCount) * Math.PI * 2 + (rand() - 0.5) * 0.03;
      const r = minR + rand() * 0.42;
      const sW = 0.9 + rand() * 0.55;
      const sH = 0.85 + rand() * 0.55;
      dummy.position.set(Math.sin(theta) * r, 0.004, -Math.cos(theta) * r);
      dummy.rotation.set((rand() - 0.5) * 0.1, rand() * Math.PI * 2, (rand() - 0.5) * 0.1);
      dummy.scale.set(sW, sH, sW);
      dummy.updateMatrix();
      apronInst.setMatrixAt(i, dummy.matrix);

      cTmp.copy(baseTurf).lerp(dryEdgeTint, 0.28);
      cTmp.multiplyScalar(0.82 + rand() * 0.24);
      apronInst.setColorAt(i, cTmp);
    }
    apronInst.instanceMatrix.needsUpdate = true;
    if (apronInst.instanceColor) apronInst.instanceColor.needsUpdate = true;
    apronInst.computeBoundingBox();
    apronInst.computeBoundingSphere();
    g.add(apronInst);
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
