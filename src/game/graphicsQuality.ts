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
      postProcessDof: false,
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

export interface PbrAlbedoDetailSet extends PbrDetailMapPair {
  map: THREE.CanvasTexture;
}

function periodicHash2(ix: number, iy: number, periodX: number, periodY: number, seed: number): number {
  const wx = ((ix % periodX) + periodX) % periodX;
  const wy = ((iy % periodY) + periodY) % periodY;
  let n = (wx * 374761393 + wy * 668265263 + seed * 1442695041) | 0;
  n = (n ^ (n >>> 13)) * 1274126177;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function periodicValueNoise(
  u: number,
  v: number,
  freqX: number,
  freqY: number,
  seed: number
): number {
  const px = u * freqX;
  const py = v * freqY;
  const x0 = Math.floor(px);
  const y0 = Math.floor(py);
  const fx = px - x0;
  const fy = py - y0;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const a = periodicHash2(x0, y0, freqX, freqY, seed);
  const b = periodicHash2(x0 + 1, y0, freqX, freqY, seed);
  const c = periodicHash2(x0, y0 + 1, freqX, freqY, seed);
  const d = periodicHash2(x0 + 1, y0 + 1, freqX, freqY, seed);
  return (a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy;
}

export function periodicFbm(
  u: number,
  v: number,
  baseFreqX: number,
  baseFreqY: number,
  octaves: number,
  seed: number
): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let fx = baseFreqX;
  let fy = baseFreqY;
  for (let o = 0; o < octaves; o++) {
    sum += amp * periodicValueNoise(u, v, fx, fy, seed + o * 97);
    norm += amp;
    amp *= 0.5;
    fx *= 2;
    fy *= 2;
  }
  return sum / Math.max(1e-6, norm);
}

/**
 * Converts a scalar heightfield [0..1] into a seamless tileable tangent-space normal map.
 * Uses periodic wrap around edges so tiled geometry never shows seam discontinuities.
 */
export function heightFieldToNormalRgba(
  heights: Float32Array,
  width: number,
  height: number,
  strength: number
): Uint8Array {
  const nData = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const yUp = (y + 1) % height;
    const yDn = (y - 1 + height) % height;
    for (let x = 0; x < width; x++) {
      const xR = (x + 1) % width;
      const xL = (x - 1 + width) % width;
      const dX = (heights[y * width + xR] - heights[y * width + xL]) * strength;
      const dY = (heights[yUp * width + x] - heights[yDn * width + x]) * strength;
      const nx = -dX;
      const ny = -dY;
      const nz = 1.0;
      const invLen = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz);
      const idx = (y * width + x) * 4;
      nData[idx] = Math.max(0, Math.min(255, Math.round((nx * invLen * 0.5 + 0.5) * 255)));
      nData[idx + 1] = Math.max(0, Math.min(255, Math.round((ny * invLen * 0.5 + 0.5) * 255)));
      nData[idx + 2] = Math.max(0, Math.min(255, Math.round((nz * invLen * 0.5 + 0.5) * 255)));
      nData[idx + 3] = 255;
    }
  }
  return nData;
}

/**
 * Seamless weathered architectural concrete normal & roughness maps (128x128 tileable).
 */
export function createConcretePbrMaps(
  maxAniso: number,
  repeatX = 2,
  repeatY = 2
): PbrDetailMapPair {
  const size = 128;
  const heights = new Float32Array(size * size);
  const rData = new Uint8Array(size * size * 4);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    const seamY = y % 64 < 2;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const seamX = x % 64 < 2;
      const isSeam = seamX || seamY;

      const macro = periodicFbm(u, v, 4, 4, 3, 3119);
      const fine = periodicValueNoise(u, v, 32, 32, 3191);
      // Tie-rod form holes centered inside each 64x64 formwork panel
      const px = (x % 64) - 32;
      const py = (y % 64) - 32;
      const distTie = Math.sqrt((Math.abs(px) - 18) ** 2 + (Math.abs(py) - 18) ** 2);
      const tieRecess = distTie < 2.2 ? (2.2 - distTie) * 0.16 : 0;

      const h = macro * 0.42 + fine * 0.24 - (isSeam ? 0.34 : 0) - tieRecess;
      heights[y * size + x] = h;

      const rVal = Math.max(
        186,
        Math.min(248, Math.round(212 + (macro - 0.5) * 32 + (fine - 0.5) * 20 + (isSeam ? 22 : 0)))
      );
      const idx = (y * size + x) * 4;
      rData[idx] = rVal;
      rData[idx + 1] = rVal;
      rData[idx + 2] = rVal;
      rData[idx + 3] = 255;
    }
  }

  return {
    normalMap: finalizeDataMap(heightFieldToNormalRgba(heights, size, size, 1.8), size, size, repeatX, repeatY, maxAniso),
    roughnessMap: finalizeDataMap(rData, size, size, repeatX, repeatY, maxAniso),
  };
}

/**
 * Seamless brushed structural steel normal & roughness maps (128x128 tileable).
 */
export function createBrushedSteelPbrMaps(
  maxAniso: number,
  repeatX = 1,
  repeatY = 4
): PbrDetailMapPair {
  const size = 128;
  const heights = new Float32Array(size * size);
  const rData = new Uint8Array(size * size * 4);
  const rand = makeSeededRand(7919);

  const rowBias = new Float32Array(size);
  for (let y = 0; y < size; y++) {
    rowBias[y] = (rand() - 0.5) * 0.35;
  }

  for (let y = 0; y < size; y++) {
    const v = y / size;
    const seamY = y % 64 < 2;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const brush = rowBias[y] + (periodicValueNoise(u, v, 8, 64, 7937) - 0.5) * 0.28;
      const h = 0.5 + brush * 0.22 - (seamY ? 0.28 : 0);
      heights[y * size + x] = h;

      // Satin brushed structural steel (0.28..0.46), slightly matte at weld/flange seams
      const rVal = Math.max(72, Math.min(164, Math.round(92 + brush * 46 + (seamY ? 42 : 0))));
      const idx = (y * size + x) * 4;
      rData[idx] = rVal;
      rData[idx + 1] = rVal;
      rData[idx + 2] = rVal;
      rData[idx + 3] = 255;
    }
  }

  return {
    normalMap: finalizeDataMap(heightFieldToNormalRgba(heights, size, size, 1.45), size, size, repeatX, repeatY, maxAniso),
    roughnessMap: finalizeDataMap(rData, size, size, repeatX, repeatY, maxAniso),
  };
}

/**
 * Seamless running-bond terracotta brick normal & roughness maps (256x256),
 * matched 1:1 to createBrickTexture's 16px-tall x 32px-wide courses.
 */
export function createBrickPbrMaps(
  maxAniso: number,
  repeatX = 3,
  repeatY = 2
): PbrDetailMapPair {
  const size = 256;
  const bh = 16;
  const bw = 32;
  const heights = new Float32Array(size * size);
  const rData = new Uint8Array(size * size * 4);

  for (let y = 0; y < size; y++) {
    // Match CanvasTexture flipY orientation (canvas y = 0 is top -> DataTexture v = 1)
    const cy = size - 1 - y;
    const row = Math.floor(cy / bh);
    const localY = cy % bh;
    const off = (row % 2) * (bw * 0.5);
    const v = y / size;

    for (let x = 0; x < size; x++) {
      const u = x / size;
      const sx = (x + off) % bw;
      const col = Math.floor(((x + off) % size) / bw);

      const distEdgeX = Math.min(sx, bw - 1 - sx);
      const distEdgeY = Math.min(localY, bh - 1 - localY);
      const edgeDist = Math.min(distEdgeX, distEdgeY);
      const isMortar = edgeDist < 1.3;
      const bevel = Math.min(1, edgeDist / 2.6);

      const brickSeed = periodicHash2(col, row, 8, 16, 4111);
      const kilnNoise = periodicFbm(u, v, 16, 16, 3, 4153);
      const fineSand = periodicValueNoise(u, v, 64, 64, 4177);

      const brickHeight = 0.62 + brickSeed * 0.14 + kilnNoise * 0.18 + fineSand * 0.08;
      const mortarHeight = 0.12 + fineSand * 0.10;
      heights[y * size + x] = isMortar ? mortarHeight : mortarHeight + bevel * (brickHeight - mortarHeight);

      // Fired clay bricks: ~0.68..0.85 roughness; sandy mortar joints: ~0.92..0.98
      const rVal = isMortar
        ? Math.round(234 + fineSand * 18)
        : Math.max(172, Math.min(228, Math.round(186 + brickSeed * 20 + (fineSand - 0.5) * 24)));
      const idx = (y * size + x) * 4;
      rData[idx] = rVal;
      rData[idx + 1] = rVal;
      rData[idx + 2] = rVal;
      rData[idx + 3] = 255;
    }
  }

  return {
    normalMap: finalizeDataMap(heightFieldToNormalRgba(heights, size, size, 2.35), size, size, repeatX, repeatY, maxAniso),
    roughnessMap: finalizeDataMap(rData, size, size, repeatX, repeatY, maxAniso),
  };
}

/**
 * Seamless PTFE / tensile fabric membrane normal & roughness maps (256x256),
 * matching createMembraneTexture's radial cable ribs (every 64px) and cross seams (every 32px).
 */
export function createMembranePbrMaps(
  maxAniso: number,
  repeatX = 1,
  repeatY = 1
): PbrDetailMapPair {
  const size = 256;
  const heights = new Float32Array(size * size);
  const rData = new Uint8Array(size * size * 4);

  for (let y = 0; y < size; y++) {
    const cy = size - 1 - y;
    const v = y / size;
    const dySeam = Math.min(cy % 32, 32 - (cy % 32));
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const dxCable = Math.min(x % 64, 64 - (x % 64));

      // Gentle catenary pillowing between radial tension ribs + raised weld seams
      const pillow = Math.sin((x % 64) / 64 * Math.PI) * -0.18;
      const cableRib = dxCable < 3.5 ? Math.cos((dxCable / 3.5) * Math.PI * 0.5) * 0.34 : 0;
      const panelSeam = dySeam < 2.2 ? Math.cos((dySeam / 2.2) * Math.PI * 0.5) * 0.14 : 0;
      const weave = (Math.sin((x / size) * Math.PI * 128) * Math.cos((y / size) * Math.PI * 128)) * 0.035;

      heights[y * size + x] = 0.5 + pillow + cableRib + panelSeam + weave;

      // Satin PTFE coating (0.34..0.46), slightly matte stitched cable seams (0.58..0.68)
      const isSeam = dxCable < 2.5 || dySeam < 1.5;
      const grain = periodicValueNoise(u, v, 24, 24, 6103);
      const rVal = isSeam
        ? Math.round(148 + grain * 26)
        : Math.max(84, Math.min(130, Math.round(96 + grain * 24)));
      const idx = (y * size + x) * 4;
      rData[idx] = rVal;
      rData[idx + 1] = rVal;
      rData[idx + 2] = rVal;
      rData[idx + 3] = 255;
    }
  }

  return {
    normalMap: finalizeDataMap(heightFieldToNormalRgba(heights, size, size, 1.85), size, size, repeatX, repeatY, maxAniso),
    roughnessMap: finalizeDataMap(rData, size, size, repeatX, repeatY, maxAniso),
  };
}

/**
 * Seamless architectural glass curtain-wall normal & roughness maps (256x128),
 * matched to createGlassFacadeTexture's 16-panel cadence so aluminum mullions stay matte-satin
 * while glass bays catch clean PMREM sky/floodlight reflections with subtle pane bow.
 */
export function createGlassFacadePbrMaps(
  maxAniso: number,
  repeatX = 8,
  repeatY = 1
): PbrDetailMapPair {
  const w = 256;
  const h = 128;
  const heights = new Float32Array(w * h);
  const rData = new Uint8Array(w * h * 4);

  for (let y = 0; y < h; y++) {
    const cy = h - 1 - y;
    const isTransom = cy < 14 || cy >= 112;
    for (let x = 0; x < w; x++) {
      const lx = x % 16;
      const panelIdx = Math.floor(x / 16);
      const isMullion = lx < 2;

      if (isMullion || isTransom) {
        heights[y * w + x] = 0.88;
        const rVal = isTransom ? 132 : 112; // ~0.44..0.52 satin anodized aluminum
        const idx = (y * w + x) * 4;
        rData[idx] = rVal;
        rData[idx + 1] = rVal;
        rData[idx + 2] = rVal;
        rData[idx + 3] = 255;
      } else {
        // Subtle thermal pillowing per glazed pane for realistic outdoor skyline reflections
        const uPane = (lx - 2) / 14;
        const vPane = (cy - 14) / 98;
        const bow = Math.sin(uPane * Math.PI) * Math.sin(vPane * Math.PI);
        const tilt = ((panelIdx * 37) % 11 - 5) * 0.008;
        heights[y * w + x] = 0.35 + bow * 0.08 + uPane * tilt;

        const paneNoise = periodicValueNoise(x / w, y / h, 16, 8, 6613);
        const rVal = Math.max(18, Math.min(46, Math.round(24 + paneNoise * 16))); // 0.09..0.18 low-roughness glass
        const idx = (y * w + x) * 4;
        rData[idx] = rVal;
        rData[idx + 1] = rVal;
        rData[idx + 2] = rVal;
        rData[idx + 3] = 255;
      }
    }
  }

  return {
    normalMap: finalizeDataMap(heightFieldToNormalRgba(heights, w, h, 1.35), w, h, repeatX, repeatY, maxAniso),
    roughnessMap: finalizeDataMap(rData, w, h, repeatX, repeatY, maxAniso),
  };
}

/**
 * Seamless coursed slate shingle normal & roughness maps (128x128) for heritage roofs.
 */
export function createSlateRoofPbrMaps(
  maxAniso: number,
  repeatX = 4,
  repeatY = 3
): PbrDetailMapPair {
  const size = 128;
  const courseH = 16;
  const tileW = 32;
  const heights = new Float32Array(size * size);
  const rData = new Uint8Array(size * size * 4);

  for (let y = 0; y < size; y++) {
    const row = Math.floor(y / courseH);
    const localY = y % courseH;
    const off = (row % 2) * (tileW * 0.5);
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const sx = (x + off) % tileW;
      const col = Math.floor(((x + off) % size) / tileW);
      const tileVar = periodicHash2(col, row, 4, 8, 9103);
      const cleave = periodicFbm(u, v, 8, 16, 3, 9127);

      const slit = sx < 1.4;
      const overlap = localY / courseH;
      heights[y * size + x] = (slit ? 0.15 : 0.45 + overlap * 0.36 + tileVar * 0.08) + cleave * 0.12;

      const rVal = slit || localY < 2
        ? 214
        : Math.max(122, Math.min(184, Math.round(142 + cleave * 34 + (tileVar - 0.5) * 20)));
      const idx = (y * size + x) * 4;
      rData[idx] = rVal;
      rData[idx + 1] = rVal;
      rData[idx + 2] = rVal;
      rData[idx + 3] = 255;
    }
  }

  return {
    normalMap: finalizeDataMap(heightFieldToNormalRgba(heights, size, size, 1.9), size, size, repeatX, repeatY, maxAniso),
    roughnessMap: finalizeDataMap(rData, size, size, repeatX, repeatY, maxAniso),
  };
}

/**
 * Seamless stained architectural timber plank PBR set (256x128 albedo + normal + roughness)
 * for Newlands Oaks Pavilion balconies and heritage timber fascias.
 */
export function createTimberPbrSet(
  maxAniso: number,
  baseHex = '#784826',
  repeatX = 3,
  repeatY = 2
): PbrAlbedoDetailSet {
  const w = 256;
  const h = 128;
  const plankH = 32;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(w, h);
  const px = img.data;

  const baseCol = new THREE.Color(baseHex);
  const rBase = Math.round(baseCol.r * 255);
  const gBase = Math.round(baseCol.g * 255);
  const bBase = Math.round(baseCol.b * 255);

  const heights = new Float32Array(w * h);
  const rData = new Uint8Array(w * h * 4);

  for (let y = 0; y < h; y++) {
    const cy = h - 1 - y;
    const plank = Math.floor(cy / plankH);
    const localY = cy % plankH;
    const v = y / h;
    const isJoint = localY < 2 || localY >= plankH - 1;
    const plankShift = (periodicHash2(plank, 0, 4, 1, 5209) - 0.5) * 0.22;

    for (let x = 0; x < w; x++) {
      const u = x / w;
      const warp = periodicFbm(u, v, 2, 16, 3, 5231) * 1.4;
      const ring = Math.sin((v * 24 + warp + plank * 0.7) * Math.PI * 2) * 0.5 + 0.5;
      const fiber = periodicValueNoise(u, v, 8, 64, 5261);

      const hVal = isJoint ? 0.14 : 0.58 + ring * 0.18 + fiber * 0.12;
      heights[y * w + x] = hVal;

      const idx = (y * w + x) * 4;
      const rVal = isJoint
        ? 226
        : Math.max(132, Math.min(204, Math.round(156 + (1 - ring) * 28 + (fiber - 0.5) * 18)));
      rData[idx] = rVal;
      rData[idx + 1] = rVal;
      rData[idx + 2] = rVal;
      rData[idx + 3] = 255;

      const cIdx = (cy * w + x) * 4;
      const tone = isJoint ? 0.42 : 0.84 + plankShift + ring * 0.20 + (fiber - 0.5) * 0.10;
      px[cIdx] = Math.max(0, Math.min(255, Math.round(rBase * tone)));
      px[cIdx + 1] = Math.max(0, Math.min(255, Math.round(gBase * tone * 0.98)));
      px[cIdx + 2] = Math.max(0, Math.min(255, Math.round(bBase * tone * 0.94)));
      px[cIdx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(repeatX, repeatY);
  map.generateMipmaps = true;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.anisotropy = Math.max(1, maxAniso);
  map.needsUpdate = true;

  return {
    map,
    normalMap: finalizeDataMap(heightFieldToNormalRgba(heights, w, h, 1.7), w, h, repeatX, repeatY, maxAniso),
    roughnessMap: finalizeDataMap(rData, w, h, repeatX, repeatY, maxAniso),
  };
}

/**
 * Seamless honed ashlar marble PBR set (256x256 albedo + normal + roughness)
 * with subtle sage-grey mineral veining and carved block joints for Islamabad Margalla.
 */
export function createMarblePbrSet(
  maxAniso: number,
  baseHex = '#EAECE8',
  veinHex = '#8FA29B',
  repeatX = 3,
  repeatY = 2
): PbrAlbedoDetailSet {
  const size = 256;
  const blockH = 64;
  const blockW = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const px = img.data;

  const baseCol = new THREE.Color(baseHex);
  const veinCol = new THREE.Color(veinHex);
  const warmAccent = new THREE.Color('#D8D3C6');

  const heights = new Float32Array(size * size);
  const rData = new Uint8Array(size * size * 4);

  for (let y = 0; y < size; y++) {
    const cy = size - 1 - y;
    const row = Math.floor(cy / blockH);
    const localY = cy % blockH;
    const off = (row % 2) * (blockW * 0.5);
    const v = y / size;

    for (let x = 0; x < size; x++) {
      const u = x / size;
      const sx = (x + off) % blockW;
      const col = Math.floor(((x + off) % size) / blockW);
      const distX = Math.min(sx, blockW - 1 - sx);
      const distY = Math.min(localY, blockH - 1 - localY);
      const edge = Math.min(distX, distY);
      const isJoint = edge < 1.4;
      const bevel = Math.min(1, edge / 3.2);

      // Periodic turbulent mineral veining across honed limestone/marble slabs
      const blockTone = (periodicHash2(col, row, 2, 4, 8311) - 0.5) * 0.045;
      const turb = periodicFbm(u + blockTone, v, 3, 3, 4, 8353);
      const veinWave = Math.abs(Math.sin((u * 2.0 + v * 3.0 + turb * 2.6) * Math.PI));
      const veinStrength = Math.pow(Math.max(0, 1 - veinWave * 2.4), 2.2) * 0.52;
      const warmCloud = periodicFbm(u, v, 4, 4, 2, 8387);

      heights[y * size + x] = isJoint
        ? 0.16
        : 0.24 + bevel * (0.64 + turb * 0.12 - veinStrength * 0.06);

      // Honed stone faces stay smooth satin (0.28..0.44); carved block joints stay matte (0.80)
      const rVal = isJoint
        ? 206
        : Math.max(70, Math.min(126, Math.round(86 + turb * 22 + veinStrength * 28)));
      const idx = (y * size + x) * 4;
      rData[idx] = rVal;
      rData[idx + 1] = rVal;
      rData[idx + 2] = rVal;
      rData[idx + 3] = 255;

      const cIdx = (cy * size + x) * 4;
      let r = baseCol.r * (1 + blockTone);
      let g = baseCol.g * (1 + blockTone);
      let b = baseCol.b * (1 + blockTone);

      const warmBlend = (warmCloud - 0.45) * 0.22;
      if (warmBlend > 0) {
        r += (warmAccent.r - r) * warmBlend;
        g += (warmAccent.g - g) * warmBlend;
        b += (warmAccent.b - b) * warmBlend;
      }

      r += (veinCol.r - r) * veinStrength;
      g += (veinCol.g - g) * veinStrength;
      b += (veinCol.b - b) * veinStrength;

      if (isJoint) {
        r *= 0.72;
        g *= 0.73;
        b *= 0.72;
      }

      px[cIdx] = Math.max(0, Math.min(255, Math.round(r * 255)));
      px[cIdx + 1] = Math.max(0, Math.min(255, Math.round(g * 255)));
      px[cIdx + 2] = Math.max(0, Math.min(255, Math.round(b * 255)));
      px[cIdx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(repeatX, repeatY);
  map.generateMipmaps = true;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.anisotropy = Math.max(1, maxAniso);
  map.needsUpdate = true;

  return {
    map,
    normalMap: finalizeDataMap(heightFieldToNormalRgba(heights, size, size, 1.55), size, size, repeatX, repeatY, maxAniso),
    roughnessMap: finalizeDataMap(rData, size, size, repeatX, repeatY, maxAniso),
  };
}

/**
 * Lightweight 128x128 seamless organic turf normal & roughness pair for grass berms/terraces.
 */
export function createTurfMicroPbrMaps(
  maxAniso: number,
  repeatX = 12,
  repeatY = 8
): PbrDetailMapPair {
  const size = 128;
  const heights = new Float32Array(size * size);
  const rData = new Uint8Array(size * size * 4);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const clump = periodicFbm(u, v, 6, 6, 3, 2741);
      const blades = periodicValueNoise(u, v, 32, 32, 2777);
      heights[y * size + x] = clump * 0.55 + blades * 0.45;

      const rVal = Math.max(198, Math.min(248, Math.round(224 + (0.5 - blades) * 34)));
      const idx = (y * size + x) * 4;
      rData[idx] = rVal;
      rData[idx + 1] = rVal;
      rData[idx + 2] = rVal;
      rData[idx + 3] = 255;
    }
  }

  return {
    normalMap: finalizeDataMap(heightFieldToNormalRgba(heights, size, size, 1.45), size, size, repeatX, repeatY, maxAniso),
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
 * Feathers outer turf into fine trimmed stubble near the rolled clay edge.
 */
export function createPitchSkirtTexture(maxAniso: number): THREE.CanvasTexture {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const rand = makeSeededRand(8123);

  // Outer-to-inner mowed apron gradient (darker outer grass transitioning toward trimmed clay border)
  const baseGrad = ctx.createLinearGradient(0, 0, size, 0);
  baseGrad.addColorStop(0, '#2A5926');
  baseGrad.addColorStop(0.14, '#366D2E');
  baseGrad.addColorStop(0.50, '#447A37');
  baseGrad.addColorStop(0.86, '#366D2E');
  baseGrad.addColorStop(1, '#2A5926');
  ctx.fillStyle = baseGrad;
  ctx.fillRect(0, 0, size, size);

  // Subtle mowed longitudinal pass stripes + dense blade stubble
  ctx.fillStyle = 'rgba(165, 212, 108, 0.08)';
  ctx.fillRect(size * 0.14, 0, size * 0.22, size);
  ctx.fillRect(size * 0.64, 0, size * 0.22, size);

  for (let i = 0; i < 1400; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const rRoll = rand();
    ctx.fillStyle =
      rRoll > 0.58
        ? 'rgba(138, 194, 88, 0.20)'
        : rRoll > 0.20
          ? 'rgba(22, 50, 18, 0.22)'
          : 'rgba(168, 140, 96, 0.14)';
    ctx.fillRect(x, y, 1.5 + rand() * 1.5, 3 + rand() * 4);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 10);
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
