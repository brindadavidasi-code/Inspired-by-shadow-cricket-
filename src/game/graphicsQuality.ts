import * as THREE from 'three';
import type { GraphicsQualityPreference, GraphicsQualityTier } from './types';

export type { GraphicsQualityPreference, GraphicsQualityTier };

export interface GraphicsQualityProfile {
  tier: GraphicsQualityTier;
  outfieldTexSize: 512 | 1024 | 2048;
  shadowMapSize: 0 | 512 | 1024 | 2048 | 3072;
  shadowRadius: number;
  pixelRatioCap: number;
  crowdCount: number;
  anisoCap: number;
  postProcessBloom: boolean;
  postProcessDof: boolean;
  volumetricBeams: boolean;
  particleBudget: number;
  motionStreak: boolean;
  hdriEnvSize: 0 | 64 | 128 | 256;
  lodDetail: 'low' | 'medium' | 'high';
}

const PROFILES_BY_TIER: Record<GraphicsQualityTier, GraphicsQualityProfile> = {
  low: {
    tier: 'low',
    outfieldTexSize: 512,
    shadowMapSize: 0,
    shadowRadius: 1.5,
    pixelRatioCap: 1.0,
    crowdCount: 420,
    anisoCap: 1,
    postProcessBloom: false,
    postProcessDof: false,
    volumetricBeams: false,
    particleBudget: 0,
    motionStreak: false,
    hdriEnvSize: 64,
    lodDetail: 'low',
  },
  medium: {
    tier: 'medium',
    outfieldTexSize: 1024,
    shadowMapSize: 1024,
    shadowRadius: 2.2,
    pixelRatioCap: 1.35,
    crowdCount: 680,
    anisoCap: 4,
    postProcessBloom: false,
    postProcessDof: false,
    volumetricBeams: true,
    particleBudget: 28,
    motionStreak: true,
    hdriEnvSize: 128,
    lodDetail: 'medium',
  },
  high: {
    tier: 'high',
    outfieldTexSize: 2048,
    shadowMapSize: 2048,
    shadowRadius: 2.8,
    pixelRatioCap: 1.75,
    crowdCount: 960,
    anisoCap: 8,
    postProcessBloom: true,
    postProcessDof: true,
    volumetricBeams: true,
    particleBudget: 48,
    motionStreak: true,
    hdriEnvSize: 128,
    lodDetail: 'high',
  },
  ultra: {
    tier: 'ultra',
    outfieldTexSize: 2048,
    shadowMapSize: 2048,
    shadowRadius: 3.2,
    pixelRatioCap: 2.0,
    crowdCount: 1240,
    anisoCap: 8,
    postProcessBloom: true,
    postProcessDof: true,
    volumetricBeams: true,
    particleBudget: 72,
    motionStreak: true,
    hdriEnvSize: 256,
    lodDetail: 'high',
  },
};

/**
 * Selects a balanced rendering profile tailored to desktop GPUs, mobile GPUs,
 * software WebGL contexts, and explicit user presets ('auto' | 'low' | 'medium' | 'high' | 'ultra')
 * without altering gameplay framing or physics.
 */
export function resolveGraphicsQualityProfile(
  isSoftwareGl: boolean,
  isMobileGpu: boolean,
  preference: GraphicsQualityPreference = 'auto'
): GraphicsQualityProfile {
  if (isSoftwareGl) {
    return { ...PROFILES_BY_TIER.low };
  }

  let chosenTier: GraphicsQualityTier;
  if (preference === 'auto') {
    chosenTier = isMobileGpu ? 'medium' : 'high';
  } else {
    chosenTier = preference;
  }

  const base = PROFILES_BY_TIER[chosenTier];
  // Protect mobile devices from thermal throttling & GPU fill-rate stalls even on High/Ultra
  if (isMobileGpu) {
    return {
      ...base,
      pixelRatioCap:
        chosenTier === 'ultra'
          ? 1.75
          : chosenTier === 'high'
            ? 1.5
            : Math.min(base.pixelRatioCap, 1.35),
      shadowMapSize:
        chosenTier === 'ultra'
          ? 2048
          : chosenTier === 'high'
            ? 1024
            : base.shadowMapSize,
      crowdCount:
        chosenTier === 'ultra'
          ? 960
          : chosenTier === 'high'
            ? 820
            : base.crowdCount,
      anisoCap: Math.min(base.anisoCap, 4),
    };
  }

  // Desktop Ultra unlocks sharp 3072 shadow map for long stadium & player silhouettes
  if (chosenTier === 'ultra') {
    return {
      ...base,
      shadowMapSize: 3072,
    };
  }

  return { ...base };
}

export function stepDownQualityTier(tier: GraphicsQualityTier): GraphicsQualityTier | null {
  if (tier === 'ultra') return 'high';
  if (tier === 'high') return 'medium';
  if (tier === 'medium') return 'low';
  return null;
}

export interface AdaptiveFpsMonitor {
  sampleFrame: (dtSec: number, activeTier: GraphicsQualityTier) => GraphicsQualityTier | null;
  reset: () => void;
}

/**
 * Lightweight zero-allocation rolling FPS watchdog for Auto quality mode.
 * Steps down one quality tier if sustained FPS drops below 34 fps for >2.2s.
 */
export function createAdaptiveFpsMonitor(): AdaptiveFpsMonitor {
  let accSec = 0;
  let frameCount = 0;
  let lowFpsStreak = 0;
  let cooldownSec = 4.0;

  return {
    sampleFrame: (dtSec, activeTier) => {
      if (dtSec <= 0 || dtSec > 0.25) return null;
      if (cooldownSec > 0) {
        cooldownSec -= dtSec;
        return null;
      }
      accSec += dtSec;
      frameCount += 1;
      if (accSec < 1.1) return null;

      const avgFps = frameCount / accSec;
      accSec = 0;
      frameCount = 0;

      if (avgFps < 34) {
        lowFpsStreak += 1;
        if (lowFpsStreak >= 2) {
          lowFpsStreak = 0;
          cooldownSec = 5.0;
          return stepDownQualityTier(activeTier);
        }
      } else {
        lowFpsStreak = Math.max(0, lowFpsStreak - 1);
      }
      return null;
    },
    reset: () => {
      accSec = 0;
      frameCount = 0;
      lowFpsStreak = 0;
      cooldownSec = 3.0;
    },
  };
}

function makeSeededRand(seedInit: number): () => number {
  let seed = seedInit;
  return () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
}

function finalizeDataMap(
  data: Uint8Array,
  width: number,
  height: number,
  repeatX: number,
  repeatY: number,
  maxAniso: number
): THREE.DataTexture {
  const tex = new THREE.DataTexture(data, width, height, THREE.RGBAFormat);
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = Math.max(1, maxAniso);
  tex.needsUpdate = true;
  return tex;
}

export interface PbrDetailMapPair {
  normalMap: THREE.DataTexture;
  roughnessMap: THREE.DataTexture;
}

/**
 * Weathered architectural concrete normal & roughness maps (tileable power-of-2).
 */
export function createConcretePbrMaps(
  maxAniso: number,
  repeatX = 2,
  repeatY = 2
): PbrDetailMapPair {
  const size = 128;
  const nData = new Uint8Array(size * size * 4);
  const rData = new Uint8Array(size * size * 4);
  const rand = makeSeededRand(3119);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const macro = Math.sin(x * 0.14 + Math.cos(y * 0.11) * 1.4) * 0.14;
      const seam = x % 64 < 2 || y % 64 < 2 ? -0.32 : 0;
      const grain = (rand() - 0.5) * 0.42;
      const nx = Math.max(-1, Math.min(1, macro + seam * 0.6 + grain));
      const ny = Math.max(-1, Math.min(1, macro * 0.7 + seam * 0.6 + (rand() - 0.5) * 0.42));
      const nz = Math.sqrt(Math.max(0.35, 1 - nx * nx * 0.35 - ny * ny * 0.35));

      nData[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      nData[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      nData[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      nData[idx + 3] = 255;

      const rVal = Math.max(185, Math.min(248, Math.round(218 + (seam < 0 ? 18 : 0) + (rand() - 0.5) * 28)));
      rData[idx] = rVal;
      rData[idx + 1] = rVal;
      rData[idx + 2] = rVal;
      rData[idx + 3] = 255;
    }
  }

  return {
    normalMap: finalizeDataMap(nData, size, size, repeatX, repeatY, maxAniso),
    roughnessMap: finalizeDataMap(rData, size, size, repeatX, repeatY, maxAniso),
  };
}

/**
 * Brushed structural steel normal & roughness maps for floodlight masts and roof trusses.
 */
export function createBrushedSteelPbrMaps(
  maxAniso: number,
  repeatX = 1,
  repeatY = 4
): PbrDetailMapPair {
  const size = 128;
  const nData = new Uint8Array(size * size * 4);
  const rData = new Uint8Array(size * size * 4);
  const rand = makeSeededRand(7919);

  const rowBias = new Float32Array(size);
  for (let y = 0; y < size; y++) {
    rowBias[y] = (rand() - 0.5) * 0.32;
  }

  for (let y = 0; y < size; y++) {
    const seamY = y % 64 < 2 ? 0.36 : 0;
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const streak = rowBias[y] + (rand() - 0.5) * 0.14;
      const nx = Math.max(-1, Math.min(1, streak * 0.35));
      const ny = Math.max(-1, Math.min(1, streak * 0.9 + seamY));
      const nz = Math.sqrt(Math.max(0.45, 1 - nx * nx * 0.3 - ny * ny * 0.3));

      nData[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      nData[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      nData[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      nData[idx + 3] = 255;

      const rVal = Math.max(72, Math.min(156, Math.round(98 + streak * 42 + (seamY > 0 ? 34 : 0))));
      rData[idx] = rVal;
      rData[idx + 1] = rVal;
      rData[idx + 2] = rVal;
      rData[idx + 3] = 255;
    }
  }

  return {
    normalMap: finalizeDataMap(nData, size, size, repeatX, repeatY, maxAniso),
    roughnessMap: finalizeDataMap(rData, size, size, repeatX, repeatY, maxAniso),
  };
}

/**
 * English ash wood micro-grain normal & roughness maps for stumps and bails.
 */
export function createAshWoodDetailMaps(maxAniso: number): PbrDetailMapPair {
  const w = 128;
  const h = 256;
  const nData = new Uint8Array(w * h * 4);
  const rData = new Uint8Array(w * h * 4);
  const rand = makeSeededRand(2399);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      const grain = Math.sin(x * 0.48 + Math.sin(y * 0.045) * 2.2) * 0.28;
      const fine = (rand() - 0.5) * 0.14;
      const nx = Math.max(-1, Math.min(1, grain + fine));
      const ny = Math.max(-1, Math.min(1, fine * 0.4));
      const nz = Math.sqrt(Math.max(0.45, 1 - nx * nx * 0.35 - ny * ny * 0.35));

      nData[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      nData[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      nData[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      nData[idx + 3] = 255;

      // Varnished ash wood sheen: slightly glossy ridge, rougher grain groove
      const rVal = Math.max(76, Math.min(148, Math.round(98 + (grain > 0 ? 18 : -8) + (rand() - 0.5) * 14)));
      rData[idx] = rVal;
      rData[idx + 1] = rVal;
      rData[idx + 2] = rVal;
      rData[idx + 3] = 255;
    }
  }

  return {
    normalMap: finalizeDataMap(nData, w, h, 1, 1, maxAniso),
    roughnessMap: finalizeDataMap(rData, w, h, 1, 1, maxAniso),
  };
}

/**
 * Weathered stadium perimeter track / warning apron texture (replaces flat solid ring).
 */
export function createApronTrackTexture(maxAniso: number): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const rand = makeSeededRand(5591);

  ctx.fillStyle = '#202B3B';
  ctx.fillRect(0, 0, size, size);

  // Subtle aggregate asphalt/synthetic track speckles
  for (let i = 0; i < 1800; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const s = 1 + rand() * 2.5;
    ctx.fillStyle = rand() > 0.5 ? 'rgba(148,163,184,0.11)' : 'rgba(8,14,24,0.18)';
    ctx.fillRect(x, y, s, s);
  }
  // Faint expansion joint seams
  ctx.strokeStyle = 'rgba(10,16,28,0.34)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, size * 0.5);
  ctx.lineTo(size, size * 0.5);
  ctx.moveTo(size * 0.5, 0);
  ctx.lineTo(size * 0.5, size);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(22, 4);
  tex.anisotropy = Math.max(1, maxAniso);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Subtle blended grass fringe texture for the 22-yard pitch edge skirt.
 */
export function createPitchSkirtTexture(maxAniso: number): THREE.CanvasTexture {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const rand = makeSeededRand(8123);

  ctx.fillStyle = '#2D5E29';
  ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < 900; i++) {
    const x = rand() * size;
    const y = rand() * size;
    ctx.fillStyle = rand() > 0.45 ? 'rgba(118,176,82,0.16)' : 'rgba(24,52,20,0.2)';
    ctx.fillRect(x, y, 2, 4);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 10);
  tex.anisotropy = Math.max(1, maxAniso);
  tex.needsUpdate = true;
  return tex;
}

let cachedFabricWeaveMap: THREE.DataTexture | null = null;

/**
 * Shared tiny diagonal polyester knit normal map used non-destructively across player
 * jerseys and trousers so uniforms catch natural stadium sunlight without flat plastic sheen.
 */
export function getSharedFabricWeaveNormalMap(maxAniso = 4): THREE.DataTexture | null {
  if (typeof document === 'undefined') return null;
  if (cachedFabricWeaveMap) return cachedFabricWeaveMap;

  const size = 64;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const warp = Math.sin(((x + y * 0.5) / size) * Math.PI * 32) * 0.34;
      const weft = Math.cos(((y - x * 0.5) / size) * Math.PI * 32) * 0.28;
      const nx = warp;
      const ny = weft;
      const nz = Math.sqrt(Math.max(0.5, 1 - nx * nx * 0.4 - ny * ny * 0.4));
      data[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      data[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      data[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }

  cachedFabricWeaveMap = finalizeDataMap(data, size, size, 10, 10, maxAniso);
  return cachedFabricWeaveMap;
}

/**
 * Non-destructively refines PBR response (roughness, metalness, envMapIntensity, anisotropy,
 * and subtle fabric micro-normal) on approved player GLB materials without modifying geometry,
 * bones, proportions, animations, or recoloring behavior.
 */
export function enhancePlayerGlbMaterial(
  mat: THREE.MeshStandardMaterial,
  maxAniso = 4
): void {
  const name = (mat.name || '').toLowerCase();
  const safeAniso = Math.max(1, maxAniso);

  if (mat.map) mat.map.anisotropy = safeAniso;
  if (mat.normalMap) mat.normalMap.anisotropy = safeAniso;
  if (mat.roughnessMap) mat.roughnessMap.anisotropy = safeAniso;

  if (name === 'mat_jersey' || name === 'mat_trousers' || name === 'mat_jersey_trim') {
    mat.roughness = 0.82;
    mat.metalness = 0.0;
    mat.envMapIntensity = 0.36;
    const weave = getSharedFabricWeaveNormalMap(safeAniso);
    if (weave && !mat.normalMap) {
      mat.normalMap = weave;
      mat.normalScale = new THREE.Vector2(0.24, 0.24);
    }
    if (mat instanceof THREE.MeshPhysicalMaterial) {
      mat.sheen = 0.32;
      mat.sheenRoughness = 0.78;
      mat.sheenColor = new THREE.Color('#E2E8F0');
    }
  } else if (name === 'mat_helmet_shell') {
    mat.roughness = 0.24;
    mat.metalness = 0.16;
    mat.envMapIntensity = 0.78;
    if (mat instanceof THREE.MeshPhysicalMaterial) {
      mat.clearcoat = 0.65;
      mat.clearcoatRoughness = 0.18;
    }
  } else if (name === 'mat_cap_shell') {
    mat.roughness = 0.86;
    mat.metalness = 0.0;
    mat.envMapIntensity = 0.28;
  } else if (name === 'mat_batting_pads' || name === 'mat_glove_accent' || name.includes('glove')) {
    mat.roughness = 0.44;
    mat.metalness = 0.04;
    mat.envMapIntensity = 0.42;
  } else if (name.includes('skin')) {
    mat.roughness = 0.58;
    mat.metalness = 0.0;
    mat.envMapIntensity = 0.28;
  } else if (name.includes('shoe') || name.includes('boot')) {
    mat.roughness = 0.48;
    mat.metalness = 0.08;
    mat.envMapIntensity = 0.42;
  } else if (name.includes('grille') || name.includes('metal')) {
    mat.roughness = 0.24;
    mat.metalness = 0.86;
    mat.envMapIntensity = 0.92;
  } else if (name.includes('bat') && !name.includes('decal')) {
    mat.roughness = 0.34;
    mat.metalness = 0.02;
    mat.envMapIntensity = 0.46;
  } else {
    mat.envMapIntensity = Math.min(mat.envMapIntensity ?? 1, 0.50);
  }
}

/**
 * Generates a soft radial contact shadow alpha texture shared by procedural fallback rigs.
 */
export function createSoftContactShadowTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  const g = ctx.createRadialGradient(32, 32, 3, 32, 32, 31);
  g.addColorStop(0, 'rgba(6, 11, 20, 0.82)');
  g.addColorStop(0.45, 'rgba(6, 11, 20, 0.46)');
  g.addColorStop(0.78, 'rgba(6, 11, 20, 0.12)');
  g.addColorStop(1, 'rgba(6, 11, 20, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}
