import * as THREE from 'three';
import { getStadium } from './data';
import { FIELD_DIMENSIONS } from './field/fieldState';
import {
  createApronTrackTexture,
  createConcretePbrMaps,
  createPitchSkirtTexture,
  heightFieldToNormalRgba,
  periodicFbm,
} from './graphicsQuality';
import {
  buildStadiumArchitecture,
  type BuiltStadiumArchitecture,
} from './stadiums';
import {
  createInstancedOutfieldGrass,
  createInstancedPitchFringeGrass,
  createResourceTracker,
  setMistTime,
  setStadiumWindTime,
  setVolumetricLightTime,
  type ResourceTracker,
} from './stadiums/components';
import type { StadiumDef, StadiumId } from './types';

const PITCH_HALF_LEN = FIELD_DIMENSIONS.pitchHalfLenM; // 10.06m (22 yards stumps-to-stumps)
const CREASE_Z = FIELD_DIMENSIONS.strikerCreaseZ; // 8.84m
const FIELD_RADIUS = FIELD_DIMENSIONS.fieldRadiusM; // 68m
const ROPE_RADIUS = FIELD_DIMENSIONS.ropeRadiusM; // 60m

export interface TonePalette {
  skyTop: string;
  skyMid: string;
  skyHorizon: string;
  fog: string;
  fogDensity: number;
  sunColor: string;
  sunIntensity: number;
  sunPos: [number, number, number];
  hemiSky: string;
  hemiGround: string;
  hemiIntensity: number;
  rimColor: string;
  rimIntensity: number;
  rimPos: [number, number, number];
  floodlightIntensity: number;
  floodlightColor: string;
  floodHaloOpacity: number;
  exposure: number;
  ambientBoost: number;
  envIntensity: number;
  skyTone?: StadiumDef['ambientTone'];
}

export function getTonePalette(tone: StadiumDef['ambientTone']): TonePalette {
  switch (tone) {
    case 'warm':
      return {
        skyTop: '#0E2554',
        skyMid: '#2D5C96',
        skyHorizon: '#EDA973',
        fog: '#8E7F8C',
        fogDensity: 0.0040,
        sunColor: '#FFE6BF',
        sunIntensity: 3.55,
        sunPos: [28, 34, -24],
        hemiSky: '#9DC8F6',
        hemiGround: '#3E4F2C',
        hemiIntensity: 0.74,
        rimColor: '#9CC9FF',
        rimIntensity: 0.58,
        rimPos: [-32, 22, 28],
        floodlightIntensity: 0.62,
        floodlightColor: '#FFF4DC',
        floodHaloOpacity: 0.34,
        exposure: 1.02,
        ambientBoost: 0.08,
        envIntensity: 0.52,
      };
    case 'day':
      return {
        skyTop: '#1652A0',
        skyMid: '#559AE2',
        skyHorizon: '#D4E9FC',
        fog: '#C2DCF2',
        fogDensity: 0.0033,
        sunColor: '#FFFDF6',
        sunIntensity: 3.75,
        sunPos: [24, 44, -20],
        hemiSky: '#B8DEFF',
        hemiGround: '#385C2E',
        hemiIntensity: 0.78,
        rimColor: '#CBE6FF',
        rimIntensity: 0.52,
        rimPos: [-28, 24, 30],
        floodlightIntensity: 0.22,
        floodlightColor: '#F8FBFF',
        floodHaloOpacity: 0.12,
        exposure: 1.00,
        ambientBoost: 0.06,
        envIntensity: 0.46,
      };
    case 'cool':
      return {
        skyTop: '#060E21',
        skyMid: '#0D2144',
        skyHorizon: '#1D416E',
        fog: '#14294A',
        fogDensity: 0.0044,
        sunColor: '#EEF6FF',
        sunIntensity: 2.85,
        sunPos: [18, 40, -18],
        hemiSky: '#5C92DC',
        hemiGround: '#1E3C24',
        hemiIntensity: 0.62,
        rimColor: '#60B8FF',
        rimIntensity: 0.72,
        rimPos: [-34, 24, 26],
        floodlightIntensity: 0.95,
        floodlightColor: '#EAF6FF',
        floodHaloOpacity: 0.50,
        exposure: 1.10,
        ambientBoost: 0.10,
        envIntensity: 0.62,
      };
    case 'sunset':
      return {
        skyTop: '#1A2756',
        skyMid: '#7C4D6D',
        skyHorizon: '#F4995E',
        fog: '#BA7E64',
        fogDensity: 0.0042,
        sunColor: '#FFD19A',
        sunIntensity: 3.45,
        sunPos: [36, 26, -24],
        hemiSky: '#9882C2',
        hemiGround: '#3E4927',
        hemiIntensity: 0.68,
        rimColor: '#98B4F5',
        rimIntensity: 0.56,
        rimPos: [-30, 20, 30],
        floodlightIntensity: 0.55,
        floodlightColor: '#FFE8C2',
        floodHaloOpacity: 0.36,
        exposure: 1.04,
        ambientBoost: 0.08,
        envIntensity: 0.50,
      };
    case 'cloudy':
      return {
        skyTop: '#496180',
        skyMid: '#7B93B0',
        skyHorizon: '#C0CFD9',
        fog: '#9FB3C7',
        fogDensity: 0.0046,
        sunColor: '#F3F7FD',
        sunIntensity: 2.45,
        sunPos: [20, 44, -18],
        hemiSky: '#BDD4EC',
        hemiGround: '#32522E',
        hemiIntensity: 0.98,
        rimColor: '#B8D4EE',
        rimIntensity: 0.46,
        rimPos: [-28, 22, 28],
        floodlightIntensity: 0.38,
        floodlightColor: '#F4F8FF',
        floodHaloOpacity: 0.22,
        exposure: 1.01,
        ambientBoost: 0.08,
        envIntensity: 0.54,
      };
    case 'dusk':
    default:
      return {
        skyTop: '#0B1D42',
        skyMid: '#1C447A',
        skyHorizon: '#4A7EB5',
        fog: '#294976',
        fogDensity: 0.0042,
        sunColor: '#F6FAFF',
        sunIntensity: 2.95,
        sunPos: [22, 38, -20],
        hemiSky: '#6AA4E6',
        hemiGround: '#22452A',
        hemiIntensity: 0.66,
        rimColor: '#72B9FF',
        rimIntensity: 0.64,
        rimPos: [-32, 24, 28],
        floodlightIntensity: 0.75,
        floodlightColor: '#F0F8FF',
        floodHaloOpacity: 0.44,
        exposure: 1.07,
        ambientBoost: 0.08,
        envIntensity: 0.56,
      };
  }
}

function skyHash2(ix: number, iy: number, seed: number): number {
  let n = (ix * 374761393 + iy * 668265263 + seed * 1442695041) | 0;
  n = (n ^ (n >>> 13)) * 1274126177;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function skyValueNoise(x: number, y: number, periodX: number, seed: number): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);
  const wx0 = ((x0 % periodX) + periodX) % periodX;
  const wx1 = (wx0 + 1) % periodX;
  const a = skyHash2(wx0, y0, seed);
  const b = skyHash2(wx1, y0, seed);
  const c = skyHash2(wx0, y0 + 1, seed);
  const d = skyHash2(wx1, y0 + 1, seed);
  return (a + (b - a) * u) * (1 - v) + (c + (d - c) * u) * v;
}

function skyFbm(x: number, y: number, periodX: number, seed: number): number {
  let sum = 0;
  let amp = 0.54;
  let freq = 1;
  for (let o = 0; o < 4; o++) {
    sum += amp * skyValueNoise(x * freq, y * freq, Math.max(1, periodX * freq), seed + o * 73);
    freq *= 2;
    amp *= 0.48;
  }
  return sum;
}

function createCloudLayerCanvas(
  tone: StadiumDef['ambientTone'],
  cw = 512,
  ch = 256
): HTMLCanvasElement {
  const cloudCanvas = document.createElement('canvas');
  cloudCanvas.width = cw;
  cloudCanvas.height = ch;
  const cCtx = cloudCanvas.getContext('2d')!;
  const img = cCtx.createImageData(cw, ch);
  const data = img.data;

  const isNight = tone === 'cool' || tone === 'dusk';
  const isWarm = tone === 'sunset' || tone === 'warm';
  const isCloudy = tone === 'cloudy';

  const litCol = tone === 'sunset'
    ? [255, 204, 152]
    : tone === 'warm'
      ? [255, 234, 204]
      : isNight
        ? [116, 146, 188]
        : isCloudy
          ? [242, 247, 252]
          : [255, 255, 255];
  const shadeCol = tone === 'sunset'
    ? [104, 70, 106]
    : tone === 'warm'
      ? [116, 120, 148]
      : isNight
        ? [18, 34, 60]
        : isCloudy
          ? [144, 162, 182]
          : [158, 184, 214];
  const horizonVeilCol = tone === 'sunset'
    ? [244, 162, 114]
    : tone === 'warm'
      ? [235, 182, 146]
      : isNight
        ? [36, 66, 108]
        : isCloudy
          ? [194, 210, 224]
          : [216, 236, 252];

  const cloudSeed = tone === 'sunset' ? 401 : tone === 'warm' ? 613 : isNight ? 887 : isCloudy ? 521 : 229;

  for (let y = 0; y < ch; y++) {
    const v = y / ch;
    // Band clouds gracefully across sky dome & feather completely to 0 before/at horizon seam
    if (v < 0.06 || v > 0.60) continue;
    const zenithFade = Math.min(1, Math.max(0, (v - 0.06) / 0.09));
    const horizonSoft = Math.min(1, Math.max(0, (0.58 - v) / 0.16));
    const bandMask = Math.sin(((v - 0.06) / 0.54) * Math.PI);
    const perspectiveY = v * (2.5 + (1 - v) * 2.4);
    const cirrusMask = v > 0.08 && v < 0.36 ? Math.sin(((v - 0.08) / 0.28) * Math.PI) : 0;
    const veilMask = v > 0.38 && v < 0.58 ? Math.sin(((v - 0.38) / 0.20) * Math.PI) : 0;

    for (let x = 0; x < cw; x++) {
      const u = x / cw;
      const nx = u * 8;

      // Domain warp breaks uniform noise into organic billowing cloud shelves & edges
      const warpX = (skyFbm(nx * 0.5, perspectiveY * 0.5, 4, cloudSeed + 31) - 0.5) * 1.45;
      const warpY = (skyFbm(nx * 0.5 + 1.9, perspectiveY * 0.5, 4, cloudSeed + 59) - 0.5) * 0.72;

      const nMacro = skyFbm(nx + warpX, perspectiveY + warpY, 8, cloudSeed);
      const nDetail = skyFbm(nx * 2.0 + warpX * 1.2 + 3.1, perspectiveY * 1.8 + warpY, 16, cloudSeed + 99);
      const nPuffs = skyFbm(nx * 4.0 + 1.7, perspectiveY * 3.2, 32, cloudSeed + 157);

      // 1. High-altitude wind-sheared cirrus wisps
      const nCirrus = cirrusMask > 0
        ? skyFbm(nx * 1.5 + warpX * 2.1 - 1.7, v * 11.5, 12, cloudSeed + 211)
        : 0;
      const cirrusDensity = nCirrus * cirrusMask;

      // 2. Layered cumulus / stratocumulus volume
      const density = (nMacro * 0.62 + nDetail * 0.26 + nPuffs * 0.12) * (0.48 + bandMask * 0.66);
      const threshold = isNight ? 0.56 : isCloudy ? 0.34 : tone === 'day' ? 0.48 : 0.45;

      // 3. Soft distant horizon cloud haze veil
      const nVeil = veilMask > 0 ? skyFbm(nx * 0.75 + 2.3, v * 5.0, 6, cloudSeed + 307) : 0;

      let rOut = 0;
      let gOut = 0;
      let bOut = 0;
      let aOut = 0;

      if (cirrusDensity > 0.44) {
        const cRaw = Math.min(1, (cirrusDensity - 0.44) / 0.32);
        const cAlpha = cRaw * cRaw * zenithFade * (isNight ? 0.16 : isCloudy ? 0.24 : 0.28);
        rOut = litCol[0] * cAlpha;
        gOut = litCol[1] * cAlpha;
        bOut = litCol[2] * cAlpha;
        aOut = cAlpha;
      }

      if (nVeil > 0.38 && veilMask > 0) {
        const vAlpha = Math.min(0.32, ((nVeil - 0.38) / 0.4) * veilMask * horizonSoft * (isNight ? 0.18 : 0.30));
        const invV = 1 - vAlpha;
        rOut = horizonVeilCol[0] * vAlpha + rOut * invV;
        gOut = horizonVeilCol[1] * vAlpha + gOut * invV;
        bOut = horizonVeilCol[2] * vAlpha + bOut * invV;
        aOut = vAlpha + aOut * invV;
      }

      if (density > threshold) {
        const alphaRaw = Math.min(1, (density - threshold) / (isCloudy ? 0.28 : 0.25));
        const alpha =
          alphaRaw *
          alphaRaw *
          (3 - 2 * alphaRaw) *
          zenithFade *
          horizonSoft *
          (isNight ? 0.48 : isCloudy ? 0.90 : 0.82);

        // Directional top-rim sunlighting + subtle warm/cool silver lining at thin cloud edges
        const nAbove = skyFbm(nx + warpX, perspectiveY + warpY - 0.20, 8, cloudSeed);
        const edgeRim = Math.max(0, 1 - alphaRaw) * 0.24;
        const selfLit = Math.max(
          0,
          Math.min(1, 0.56 + (density - nAbove) * 3.1 - (v - 0.25) * 0.40 + edgeRim)
        );
        const cr = shadeCol[0] + (litCol[0] - shadeCol[0]) * selfLit;
        const cg = shadeCol[1] + (litCol[1] - shadeCol[1]) * selfLit;
        const cb = shadeCol[2] + (litCol[2] - shadeCol[2]) * selfLit;

        const inv = 1 - alpha;
        rOut = cr * alpha + rOut * inv;
        gOut = cg * alpha + gOut * inv;
        bOut = cb * alpha + bOut * inv;
        aOut = alpha + aOut * inv;
      }

      if (aOut <= 0.004) continue;
      const idx = (y * cw + x) * 4;
      data[idx] = Math.min(255, Math.round(rOut / Math.max(aOut, 0.001)));
      data[idx + 1] = Math.min(255, Math.round(gOut / Math.max(aOut, 0.001)));
      data[idx + 2] = Math.min(255, Math.round(bOut / Math.max(aOut, 0.001)));
      data[idx + 3] = Math.round(Math.min(1, aOut) * 255);
    }
  }
  cCtx.putImageData(img, 0, 0);
  return cloudCanvas;
}

export function createCloudLayerTexture(
  tone: StadiumDef['ambientTone'],
  cw = 512,
  ch = 256
): THREE.CanvasTexture {
  const cloudCanvas = createCloudLayerCanvas(tone, cw, ch);
  const tex = new THREE.CanvasTexture(cloudCanvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

export function createSkyTexture(
  palette: TonePalette,
  tone: StadiumDef['ambientTone'],
  includeClouds = true
): THREE.CanvasTexture {
  const w = 1024;
  const h = 512;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;

  // Smooth multi-stop Rayleigh-to-horizon scatter gradient ending identically in palette.fog
  const upperMid = new THREE.Color(palette.skyTop).lerp(new THREE.Color(palette.skyMid), 0.55);
  const horizonSoftCol = new THREE.Color(palette.skyHorizon).lerp(new THREE.Color(palette.fog), 0.42);
  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0.0, palette.skyTop);
  grad.addColorStop(0.14, `#${upperMid.getHexString()}`);
  grad.addColorStop(0.30, palette.skyMid);
  grad.addColorStop(0.49, palette.skyHorizon);
  grad.addColorStop(0.58, `#${horizonSoftCol.getHexString()}`);
  grad.addColorStop(0.69, palette.fog);
  grad.addColorStop(1.0, palette.fog);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  const isNight = tone === 'cool' || tone === 'dusk';
  const isWarm = tone === 'sunset' || tone === 'warm';
  const isCloudy = tone === 'cloudy';

  // Atmospheric horizon scatter glow + directional solar horizon flush
  const orbX = isWarm ? w * 0.66 : w * 0.36;
  const orbY = tone === 'sunset' ? h * 0.46 : isNight ? h * 0.22 : h * 0.31;

  const hazeGrad = ctx.createLinearGradient(0, h * 0.39, 0, h * 0.66);
  const hazeRgb = tone === 'sunset'
    ? '255,158,92'
    : tone === 'warm'
      ? '255,198,138'
      : isCloudy
        ? '196,214,230'
        : isNight
          ? '42,88,148'
          : '220,238,255';
  hazeGrad.addColorStop(0, `rgba(${hazeRgb},0)`);
  hazeGrad.addColorStop(0.52, `rgba(${hazeRgb},${isNight ? 0.24 : isCloudy ? 0.42 : 0.36})`);
  hazeGrad.addColorStop(1, `rgba(${hazeRgb},0)`);
  ctx.fillStyle = hazeGrad;
  ctx.fillRect(0, h * 0.39, w, h * 0.27);

  if (!isNight) {
    const horizonBloom = ctx.createRadialGradient(orbX, h * 0.51, 16, orbX, h * 0.51, 340);
    const bloomRgb = tone === 'sunset' ? '255,162,92' : tone === 'warm' ? '255,212,158' : '240,248,255';
    horizonBloom.addColorStop(0, `rgba(${bloomRgb},${isCloudy ? 0.12 : tone === 'sunset' ? 0.34 : 0.22})`);
    horizonBloom.addColorStop(0.55, `rgba(${bloomRgb},${tone === 'sunset' ? 0.12 : 0.06})`);
    horizonBloom.addColorStop(1, `rgba(${bloomRgb},0)`);
    ctx.fillStyle = horizonBloom;
    ctx.fillRect(0, h * 0.25, w, h * 0.42);
  }

  // Night / dusk varied-magnitude starfield
  if (isNight) {
    let seed = tone === 'cool' ? 3141 : 2718;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };
    for (let i = 0; i < 240; i++) {
      const sx = rand() * w;
      const sy = rand() * h * 0.42;
      const fade = Math.max(0, 1 - sy / (h * 0.44));
      const sr = 0.45 + Math.pow(rand(), 2.2) * 1.6;
      const tint = rand() > 0.8 ? '255,240,210' : rand() > 0.5 ? '210,232,255' : '255,255,255';
      ctx.fillStyle = `rgba(${tint}, ${((tone === 'cool' ? 0.32 : 0.16) + rand() * 0.55) * fade})`;
      ctx.beginPath();
      ctx.arc(sx, sy, sr, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Realistic solar / lunar disc + Mie atmospheric scatter halo
  const orbOuter = isNight ? 96 : isCloudy ? 260 : 235;
  const orbColor = isNight ? '195,222,255' : tone === 'sunset' ? '255,168,94' : isCloudy ? '230,240,252' : '255,242,208';
  const orbGrad = ctx.createRadialGradient(orbX, orbY, 4, orbX, orbY, orbOuter);
  orbGrad.addColorStop(0, `rgba(255,255,255,${isNight ? 0.92 : isCloudy ? 0.38 : 0.90})`);
  orbGrad.addColorStop(0.06, `rgba(255,252,238,${isNight ? 0.62 : isCloudy ? 0.28 : 0.70})`);
  orbGrad.addColorStop(0.24, `rgba(${orbColor},${isNight ? 0.22 : isCloudy ? 0.18 : 0.38})`);
  orbGrad.addColorStop(0.58, `rgba(${orbColor},${isNight ? 0.06 : 0.12})`);
  orbGrad.addColorStop(1, `rgba(${orbColor},0)`);
  ctx.fillStyle = orbGrad;
  ctx.fillRect(0, 0, w, h);

  if (includeClouds) {
    const cloudCanvas = createCloudLayerCanvas(tone, 512, 256);
    ctx.drawImage(cloudCanvas, 0, 0, w, h);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates an HDRI-inspired equirectangular environment panorama matched to the
 * venue's sky gradient, solar/lunar corona, floodlight ring towers, and outfield grass
 * bounce so metallic/clearcoat helmets, cricket leather, PTFE roofs, and player skin
 * pick up natural venue reflections via PMREMGenerator.
 */
export function createVenueEnvironmentTexture(
  palette: TonePalette,
  tone: StadiumDef['ambientTone'],
  width = 128,
  height = 64
): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  const ctx = c.getContext('2d')!;

  const isNight = tone === 'cool' || tone === 'dusk';
  const isWarm = tone === 'sunset' || tone === 'warm';

  // Sky dome upper hemisphere -> sunlit/floodlit canopy bounce rim -> stadium bowl silhouette -> turf ground bounce
  const grad = ctx.createLinearGradient(0, 0, 0, height);
  grad.addColorStop(0.0, palette.skyTop);
  grad.addColorStop(0.26, palette.skyMid);
  grad.addColorStop(0.46, palette.skyHorizon);
  grad.addColorStop(0.505, isNight ? '#334861' : '#94A3B8'); // Roof edge / fascia skyline specular band
  grad.addColorStop(0.555, '#1E2D3D'); // Shaded stadium stands bowl band at horizon
  grad.addColorStop(0.68, palette.hemiGround);
  grad.addColorStop(1.0, '#143218');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  // Broad solar / lunar energy bloom for crisp specular highlights on glass, metal, ball & helmets
  const sunX = (isWarm ? 0.66 : 0.36) * width;
  const sunY = (tone === 'sunset' ? 0.42 : isNight ? 0.24 : 0.27) * height;
  const sunRad = Math.max(12, width * 0.21);
  const sunG = ctx.createRadialGradient(sunX, sunY, 1, sunX, sunY, sunRad);
  sunG.addColorStop(0, isNight ? 'rgba(220,238,255,0.88)' : 'rgba(255,252,240,0.96)');
  sunG.addColorStop(0.28, isWarm ? 'rgba(255,204,132,0.58)' : 'rgba(232,244,255,0.48)');
  sunG.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = sunG;
  ctx.fillRect(0, 0, width, height);

  // Floodlight tower specular highlights evenly spaced around upper bowl rim
  if (palette.floodlightIntensity > 0.22) {
    const flAlpha = Math.min(0.95, 0.26 + palette.floodlightIntensity * 0.7);
    const flPositions = [0.14, 0.35, 0.65, 0.86];
    for (const fx of flPositions) {
      const gx = fx * width;
      const gy = height * 0.38;
      const r = Math.max(6, width * 0.09);
      const fg = ctx.createRadialGradient(gx, gy, 0.5, gx, gy, r);
      fg.addColorStop(0, `rgba(255,252,242,${flAlpha})`);
      fg.addColorStop(0.32, `rgba(210,235,255,${flAlpha * 0.48})`);
      fg.addColorStop(1, 'rgba(210,235,255,0)');
      ctx.fillStyle = fg;
      ctx.fillRect(gx - r, gy - r, r * 2, r * 2);
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates shared seamless linear normal + roughness detail maps for outfield turf.
 * Uses periodic multi-octave blade + clump heightfield normals so the 136m field tiles seamlessly.
 */
function createGrassDetailMaps(maxAniso: number): {
  normalMap: THREE.DataTexture;
  roughnessMap: THREE.DataTexture;
} {
  const size = 256;
  const heights = new Float32Array(size * size);
  const rData = new Uint8Array(size * size * 4);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const clump = periodicFbm(u, v, 4, 4, 3, 7319);
      const bladeDirA = periodicFbm(u * 1.0 + v * 0.25, v * 2.0, 16, 16, 2, 7351);
      const bladeDirB = periodicFbm(u * 2.0, v * 1.0 - u * 0.25, 16, 16, 2, 7393);
      const fineBlade = periodicFbm(u, v, 32, 32, 2, 7417);

      const h = clump * 0.36 + bladeDirA * 0.26 + bladeDirB * 0.22 + fineBlade * 0.26;
      heights[y * size + x] = h;

      // Dewy sunlit blade crests (~0.72) vs. matte shaded turf thatch (~0.94)
      const tipSheen = Math.max(0, fineBlade - 0.45) * 1.4;
      const rVal = Math.max(182, Math.min(244, Math.round(230 - tipSheen * 46 - (clump - 0.5) * 20)));
      const idx = (y * size + x) * 4;
      rData[idx] = rVal;
      rData[idx + 1] = rVal;
      rData[idx + 2] = rVal;
      rData[idx + 3] = 255;
    }
  }

  const normalMap = new THREE.DataTexture(
    heightFieldToNormalRgba(heights, size, size, 1.95),
    size,
    size,
    THREE.RGBAFormat
  );
  normalMap.colorSpace = THREE.NoColorSpace;
  normalMap.wrapS = THREE.RepeatWrapping;
  normalMap.wrapT = THREE.RepeatWrapping;
  normalMap.repeat.set(32, 32);
  normalMap.generateMipmaps = true;
  normalMap.minFilter = THREE.LinearMipmapLinearFilter;
  normalMap.magFilter = THREE.LinearFilter;
  normalMap.anisotropy = maxAniso;
  normalMap.needsUpdate = true;

  const roughnessMap = new THREE.DataTexture(rData, size, size, THREE.RGBAFormat);
  roughnessMap.colorSpace = THREE.NoColorSpace;
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(32, 32);
  roughnessMap.generateMipmaps = true;
  roughnessMap.minFilter = THREE.LinearMipmapLinearFilter;
  roughnessMap.magFilter = THREE.LinearFilter;
  roughnessMap.anisotropy = maxAniso;
  roughnessMap.needsUpdate = true;

  return { normalMap, roughnessMap };
}

interface PitchCrackSegment {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  depth: number;
}

interface PitchFootmarkSpot {
  u: number;
  v: number;
  rx: number;
  ry: number;
  angle: number;
  depth: number;
}

function getSharedPitchWearFeatures(): {
  cracks: PitchCrackSegment[];
  footmarks: PitchFootmarkSpot[];
  bounceMarks: PitchFootmarkSpot[];
} {
  let seed = 4242;
  const rand = () => {
    seed = (seed * 48271) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  const cracks: PitchCrackSegment[] = [];
  for (let i = 0; i < 34; i++) {
    let px = 0.14 + rand() * 0.72;
    let py = 0.08 + rand() * 0.84;
    const isCenterCrack = py > 0.22 && py < 0.78;
    const segs = 4 + Math.floor(rand() * 3);
    const depth = isCenterCrack ? 0.45 + rand() * 0.35 : 0.6 + rand() * 0.4;
    for (let s = 0; s < segs; s++) {
      const nx = Math.max(0.11, Math.min(0.89, px + (rand() - 0.5) * 0.055));
      const ny = Math.max(0.05, Math.min(0.95, py + (0.008 + rand() * 0.018) * (rand() > 0.2 ? 1 : -1)));
      cracks.push({ x0: px, y0: py, x1: nx, y1: ny, depth });
      px = nx;
      py = ny;
    }
  }

  const footmarks: PitchFootmarkSpot[] = [];
  const addFootCluster = (cu: number, cv: number, spreadU: number, spreadV: number, count: number, depthScale: number) => {
    for (let i = 0; i < count; i++) {
      footmarks.push({
        u: cu + (rand() - 0.5) * spreadU,
        v: cv + (rand() - 0.5) * spreadV,
        rx: 0.016 + rand() * 0.022,
        ry: 0.009 + rand() * 0.013,
        angle: (rand() - 0.5) * 0.7,
        depth: (0.45 + rand() * 0.55) * depthScale,
      });
    }
  };
  // Bowler follow-through footmarks (both ends, over & around the wicket)
  addFootCluster(0.62, 0.145, 0.13, 0.065, 28, 1.0);
  addFootCluster(0.38, 0.145, 0.11, 0.055, 22, 0.85);
  addFootCluster(0.61, 0.855, 0.13, 0.065, 26, 0.95);
  addFootCluster(0.39, 0.855, 0.11, 0.055, 20, 0.8);
  // Striker popping-crease guard marks
  addFootCluster(0.50, 0.88, 0.16, 0.04, 24, 0.9);
  addFootCluster(0.50, 0.12, 0.14, 0.035, 18, 0.75);

  const bounceMarks: PitchFootmarkSpot[] = [];
  const addBounceCluster = (cu: number, cv: number, spreadU: number, spreadV: number, count: number) => {
    for (let i = 0; i < count; i++) {
      bounceMarks.push({
        u: cu + (rand() - 0.5) * spreadU,
        v: cv + (rand() - 0.5) * spreadV,
        rx: 0.012 + rand() * 0.020,
        ry: 0.014 + rand() * 0.022,
        angle: (rand() - 0.5) * 1.2,
        depth: 0.35 + rand() * 0.45,
      });
    }
  };
  // Good-length & short-of-length ball impact wear zones
  addBounceCluster(0.50, 0.34, 0.24, 0.09, 26);
  addBounceCluster(0.50, 0.68, 0.26, 0.10, 32);

  // Stump-socket compacted depressions at bowler (z = -10.06m -> v ~ 0.059) and striker (z = +10.06m -> v ~ 0.941)
  const stumpOffsetsU = [-0.075, 0, 0.075];
  for (const vStump of [0.059, 0.941]) {
    for (const du of stumpOffsetsU) {
      footmarks.push({
        u: 0.50 + du,
        v: vStump,
        rx: 0.015,
        ry: 0.009,
        angle: 0,
        depth: 0.95,
      });
    }
  }

  return { cracks, footmarks, bounceMarks };
}

function distToSegmentSq(px: number, py: number, x0: number, y0: number, x1: number, y1: number): number {
  const vx = x1 - x0;
  const vy = y1 - y0;
  const lenSq = vx * vx + vy * vy;
  if (lenSq < 1e-8) return (px - x0) ** 2 + (py - y0) ** 2;
  const t = Math.max(0, Math.min(1, ((px - x0) * vx + (py - y0) * vy) / lenSq));
  const dx = px - (x0 + t * vx);
  const dy = py - (y0 + t * vy);
  return dx * dx + dy * dy;
}

/**
 * Generates shared linear normal + roughness detail maps matched 1:1 to the 22-yard pitch UV
 * (recessed drying cracks, scuffed bowler footmarks, bounce divots, and rolled clay corridor).
 */
function createPitchDetailMaps(maxAniso: number): {
  normalMap: THREE.DataTexture;
  roughnessMap: THREE.DataTexture;
} {
  const w = 256;
  const h = 512;
  const heights = new Float32Array(w * h);
  const rData = new Uint8Array(w * h * 4);
  const { cracks, footmarks, bounceMarks } = getSharedPitchWearFeatures();

  // First pass: base clay soil loam + grass fringe relief
  for (let y = 0; y < h; y++) {
    const v = y / h;
    for (let x = 0; x < w; x++) {
      const u = x / w;
      const isEdgeGrass = u < 0.095 || u > 0.905;
      const loamMacro = periodicFbm(u, v, 6, 12, 3, 4909);
      const loamGrain = periodicFbm(u, v, 24, 48, 2, 4951);
      const rollerLine = Math.sin(u * Math.PI * 36) * 0.025;

      let heightVal = 0.56 + (loamMacro - 0.5) * 0.14 + (loamGrain - 0.5) * 0.12 + rollerLine;
      if (isEdgeGrass) {
        heightVal += (loamGrain - 0.5) * 0.34;
      }
      heights[y * w + x] = heightVal;

      // Compacted central clay is smoother (~0.62..0.74), outer edges & stubble rougher (~0.92)
      const inCorridor = u > 0.22 && u < 0.78;
      const baseR = isEdgeGrass ? 238 : inCorridor ? 168 + loamGrain * 34 : 196 + loamGrain * 28;
      const rVal = Math.max(146, Math.min(250, Math.round(baseR)));
      const idx = (y * w + x) * 4;
      rData[idx] = rVal;
      rData[idx + 1] = rVal;
      rData[idx + 2] = rVal;
      rData[idx + 3] = 255;
    }
  }

  // Stamp sunken rough footmark & bounce scuff zones directly into height + roughness buffers
  const stampSpots = (spots: PitchFootmarkSpot[], scuffGain: number) => {
    for (const s of spots) {
      const cosA = Math.cos(s.angle);
      const sinA = Math.sin(s.angle);
      const maxRad = Math.max(s.rx, s.ry) * 1.45;
      const xMin = Math.max(0, Math.floor((s.u - maxRad) * w));
      const xMax = Math.min(w - 1, Math.ceil((s.u + maxRad) * w));
      const yMinCanvas = Math.max(0, Math.floor((s.v - maxRad) * (h - 1)));
      const yMaxCanvas = Math.min(h - 1, Math.ceil((s.v + maxRad) * (h - 1)));

      for (let cy = yMinCanvas; cy <= yMaxCanvas; cy++) {
        const dy = h - 1 - cy;
        const vCanvas = cy / (h - 1);
        for (let x = xMin; x <= xMax; x++) {
          const u = x / w;
          const dx = u - s.u;
          const dz = vCanvas - s.v;
          const lx = (dx * cosA + dz * sinA) / s.rx;
          const ly = (-dx * sinA + dz * cosA) / s.ry;
          const d2 = lx * lx + ly * ly;
          if (d2 >= 1.35) continue;

          const pIdx = dy * w + x;
          // Recessed pit in middle, tiny displaced clay lip around rim
          const pit = d2 < 1.0 ? (1 - d2) * 0.24 * s.depth : -Math.max(0, 1 - (d2 - 1.0) / 0.35) * 0.05 * s.depth;
          heights[pIdx] -= pit;

          if (d2 < 1.05) {
            const rIdx = pIdx * 4;
            const boosted = Math.min(248, Math.round(rData[rIdx] + scuffGain * (1 - Math.min(1, d2)) * s.depth));
            rData[rIdx] = boosted;
            rData[rIdx + 1] = boosted;
            rData[rIdx + 2] = boosted;
          }
        }
      }
    }
  };
  stampSpots(footmarks, 76);
  stampSpots(bounceMarks, 58);

  // Carve deterministic soil drying cracks into height + roughness
  const crackRadU = 0.0055;
  const crackRadSq = crackRadU * crackRadU;
  for (const c of cracks) {
    const xMin = Math.max(0, Math.floor((Math.min(c.x0, c.x1) - crackRadU) * w));
    const xMax = Math.min(w - 1, Math.ceil((Math.max(c.x0, c.x1) + crackRadU) * w));
    const yMinC = Math.max(0, Math.floor((Math.min(c.y0, c.y1) - crackRadU) * (h - 1)));
    const yMaxC = Math.min(h - 1, Math.ceil((Math.max(c.y0, c.y1) + crackRadU) * (h - 1)));

    for (let cy = yMinC; cy <= yMaxC; cy++) {
      const dy = h - 1 - cy;
      const vCanvas = cy / (h - 1);
      for (let x = xMin; x <= xMax; x++) {
        const u = x / w;
        const d2 = distToSegmentSq(u, vCanvas, c.x0, c.y0, c.x1, c.y1);
        if (d2 >= crackRadSq) continue;
        const t = 1 - Math.sqrt(d2) / crackRadU;
        const pIdx = dy * w + x;
        heights[pIdx] -= t * 0.36 * c.depth;
        const rIdx = pIdx * 4;
        const rVal = Math.min(250, Math.round(rData[rIdx] + t * 54));
        rData[rIdx] = rVal;
        rData[rIdx + 1] = rVal;
        rData[rIdx + 2] = rVal;
      }
    }
  }

  const normalMap = new THREE.DataTexture(
    heightFieldToNormalRgba(heights, w, h, 2.05),
    w,
    h,
    THREE.RGBAFormat
  );
  normalMap.colorSpace = THREE.NoColorSpace;
  normalMap.generateMipmaps = true;
  normalMap.minFilter = THREE.LinearMipmapLinearFilter;
  normalMap.magFilter = THREE.LinearFilter;
  normalMap.anisotropy = maxAniso;
  normalMap.needsUpdate = true;

  const roughnessMap = new THREE.DataTexture(rData, w, h, THREE.RGBAFormat);
  roughnessMap.colorSpace = THREE.NoColorSpace;
  roughnessMap.generateMipmaps = true;
  roughnessMap.minFilter = THREE.LinearMipmapLinearFilter;
  roughnessMap.magFilter = THREE.LinearFilter;
  roughnessMap.anisotropy = maxAniso;
  roughnessMap.needsUpdate = true;

  return { normalMap, roughnessMap };
}

export function createOutfieldTexture(
  outfieldTint: string,
  maxAniso: number,
  includeMarkings = true,
  texSize: 512 | 1024 | 2048 = 1024
): THREE.CanvasTexture {
  const size = texSize;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const cx = size / 2;
  const cy = size / 2;
  const pxPerMeter = (size / 2) / FIELD_RADIUS;

  const baseCol = new THREE.Color(outfieldTint);
  const turfCol = new THREE.Color('#2B6D29');
  baseCol.lerp(turfCol, 0.58);
  const baseHex = `#${baseCol.getHexString()}`;

  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, size, size);

  // Crisp alternating parallel mowing lanes for broadcast turf realism
  const stripeW = size / 22;
  for (let i = 0; i < 22; i++) {
    ctx.fillStyle = i % 2 === 0 ? 'rgba(206,250,148,0.105)' : 'rgba(6,30,10,0.115)';
    ctx.fillRect(i * stripeW, 0, stripeW, size);
  }
  // Subtle perpendicular cross-cut mowing pass
  const crossH = size / 18;
  for (let j = 0; j < 18; j++) {
    ctx.fillStyle = j % 2 === 0 ? 'rgba(220,255,170,0.03)' : 'rgba(8,32,12,0.032)';
    ctx.fillRect(0, j * crossH, size, crossH);
  }

  // Cross-cut circular infield tone & outer warning track gradient
  const sqGrad = ctx.createRadialGradient(cx, cy, 32, cx, cy, size * 0.5);
  sqGrad.addColorStop(0, 'rgba(162,226,112,0.12)');
  sqGrad.addColorStop(0.42, 'rgba(130,200,90,0.05)');
  sqGrad.addColorStop(0.84, 'rgba(12,38,16,0.10)');
  sqGrad.addColorStop(0.93, 'rgba(10,28,14,0.34)');
  sqGrad.addColorStop(1, 'rgba(8,18,12,0.52)');
  ctx.fillStyle = sqGrad;
  ctx.fillRect(0, 0, size, size);

  // Natural living grass patches (prevents flat synthetic carpet look)
  let pSeed = 5113;
  const pRand = () => {
    pSeed = (pSeed * 16807) % 2147483647;
    return (pSeed - 1) / 2147483646;
  };
  for (let i = 0; i < 65; i++) {
    const px = pRand() * size;
    const py = pRand() * size;
    const pr = 28 + pRand() * 78;
    const pg = ctx.createRadialGradient(px, py, 2, px, py, pr);
    if (pRand() > 0.45) {
      pg.addColorStop(0, 'rgba(138, 198, 72, 0.08)');
      pg.addColorStop(1, 'rgba(138, 198, 72, 0)');
    } else {
      pg.addColorStop(0, 'rgba(18, 52, 16, 0.09)');
      pg.addColorStop(1, 'rgba(18, 52, 16, 0)');
    }
    ctx.fillStyle = pg;
    ctx.fillRect(px - pr, py - pr, pr * 2, pr * 2);
  }

  // Subtle concentric circular mower halo around the 30-yard fielding circle
  ctx.save();
  ctx.strokeStyle = 'rgba(205, 246, 138, 0.045)';
  ctx.lineWidth = 22;
  ctx.beginPath();
  ctx.arc(cx, cy, 34 * pxPerMeter, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  // Precompute lightweight 128x128 organic FBM field for fast natural color variation (zero runtime stall)
  const gridN = 128;
  const fbmGrid = new Float32Array(gridN * gridN);
  for (let gy = 0; gy < gridN; gy++) {
    const gv = gy / gridN;
    for (let gx = 0; gx < gridN; gx++) {
      fbmGrid[gy * gridN + gx] = periodicFbm(gx / gridN, gv, 5, 5, 3, 5407) - 0.5;
    }
  }

  // Combined natural turf FBM mottling + blade micro-speckle in a single ImageData pass
  const imgData = ctx.getImageData(0, 0, size, size);
  const px = imgData.data;
  let seed = 1337;
  const gridScale = gridN / size;
  for (let y = 0; y < size; y++) {
    const fy = y * gridScale;
    const gy0 = Math.floor(fy) & 127;
    const gy1 = (gy0 + 1) & 127;
    const ty = fy - Math.floor(fy);
    const rowOff0 = gy0 * gridN;
    const rowOff1 = gy1 * gridN;

    for (let x = 0; x < size; x++) {
      const fx = x * gridScale;
      const gx0 = Math.floor(fx) & 127;
      const gx1 = (gx0 + 1) & 127;
      const tx = fx - Math.floor(fx);

      const n00 = fbmGrid[rowOff0 + gx0];
      const n10 = fbmGrid[rowOff0 + gx1];
      const n01 = fbmGrid[rowOff1 + gx0];
      const n11 = fbmGrid[rowOff1 + gx1];
      const organicTint = ((n00 + (n10 - n00) * tx) * (1 - ty) + (n01 + (n11 - n01) * tx) * ty) * 26;

      seed = (seed * 16807) % 2147483647;
      const micro = ((seed & 31) - 15) * 0.9;
      const i = (y * size + x) * 4;
      px[i] = Math.max(0, Math.min(255, px[i] + micro * 0.65 + organicTint * 0.85));
      px[i + 1] = Math.max(0, Math.min(255, px[i + 1] + micro + organicTint * 0.55));
      px[i + 2] = Math.max(0, Math.min(255, px[i + 2] + micro * 0.50 - organicTint * 0.35));
    }
  }
  ctx.putImageData(imgData, 0, 0);

  if (includeMarkings) {
    // Authentic multi-strip center Cricket Square (~16.5m x 23.8m) with adjacent prepared/semi-grassed strips
    const sqW = 16.5 * pxPerMeter;
    const sqH = 23.8 * pxPerMeter;
    const sqX0 = cx - sqW / 2;
    const sqY0 = cy - sqH / 2;
    ctx.fillStyle = 'rgba(170, 218, 114, 0.10)';
    ctx.fillRect(sqX0, sqY0, sqW, sqH);

    // 4 flanking neighbor practice/alternate match strips inside the square
    const neighborOffsetsM = [-6.3, -3.2, 3.2, 6.3];
    const stripWpx = 2.85 * pxPerMeter;
    const stripHpx = 22.4 * pxPerMeter;
    for (let sIdx = 0; sIdx < neighborOffsetsM.length; sIdx++) {
      const sx = cx + neighborOffsetsM[sIdx] * pxPerMeter - stripWpx / 2;
      const sy = cy - stripHpx / 2;
      const isWarmClay = sIdx === 1 || sIdx === 2;
      ctx.fillStyle = isWarmClay ? 'rgba(168, 152, 102, 0.22)' : 'rgba(138, 174, 96, 0.16)';
      ctx.fillRect(sx, sy, stripWpx, stripHpx);
      ctx.strokeStyle = 'rgba(92, 116, 62, 0.18)';
      ctx.lineWidth = Math.max(1, 1.2 * (size / 1024));
      ctx.strokeRect(sx, sy, stripWpx, stripHpx);
    }

    ctx.strokeStyle = 'rgba(218, 245, 168, 0.20)';
    ctx.lineWidth = 2;
    ctx.strokeRect(sqX0, sqY0, sqW, sqH);

    // Crisp inner 30-yard fielding circle (27.4m radius)
    const lwScale = size / 1024;
    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,0.88)';
    ctx.lineWidth = 3.5 * lwScale;
    ctx.setLineDash([13 * lwScale, 11 * lwScale]);
    ctx.beginPath();
    ctx.arc(cx, cy, 27.4 * pxPerMeter, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    // Subtle bowler run-up turf wear beyond both ends of the pitch (natural dirt-to-turf blend)
    const drawRunupWear = (sign: number) => {
      const rx = cx;
      const ry = cy + sign * 15.8 * pxPerMeter;
      const rg = ctx.createRadialGradient(rx, ry, 2, rx, ry, 6.4 * pxPerMeter);
      rg.addColorStop(0, 'rgba(108, 92, 58, 0.28)');
      rg.addColorStop(0.45, 'rgba(92, 92, 52, 0.16)');
      rg.addColorStop(0.82, 'rgba(72, 92, 48, 0.06)');
      rg.addColorStop(1, 'rgba(72, 92, 48, 0)');
      ctx.fillStyle = rg;
      ctx.beginPath();
      ctx.ellipse(rx, ry, 2.35 * pxPerMeter, 6.0 * pxPerMeter, 0, 0, Math.PI * 2);
      ctx.fill();
    };
    drawRunupWear(-1);
    drawRunupWear(1);

    // Boundary line & outer apron edge
    ctx.beginPath();
    ctx.arc(cx, cy, ROPE_RADIUS * pxPerMeter, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255,255,255,0.72)';
    ctx.lineWidth = 3 * lwScale;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, cy, 63.4 * pxPerMeter, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(30,41,59,0.55)';
    ctx.lineWidth = 5 * lwScale;
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = Math.max(1, maxAniso);
  tex.needsUpdate = true;
  return tex;
}

function createPitchTexture(baseHex: string, shadeHex: string, maxAniso: number): THREE.CanvasTexture {
  const w = 512;
  const h = 1024;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, w, 0);
  grad.addColorStop(0, shadeHex);
  grad.addColorStop(0.11, baseHex);
  grad.addColorStop(0.5, baseHex);
  grad.addColorStop(0.89, baseHex);
  grad.addColorStop(1, shadeHex);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Subtle rolled soil sheen down the central batting corridor
  const sheenGrad = ctx.createLinearGradient(w * 0.22, 0, w * 0.78, 0);
  sheenGrad.addColorStop(0, 'rgba(255,248,230,0)');
  sheenGrad.addColorStop(0.5, 'rgba(255,248,230,0.145)');
  sheenGrad.addColorStop(1, 'rgba(255,248,230,0)');
  ctx.fillStyle = sheenGrad;
  ctx.fillRect(w * 0.22, 0, w * 0.56, h);

  // Organic compacted soil loam + fine mineral sand grain in a single ImageData pass
  const img = ctx.getImageData(0, 0, w, h);
  const px = img.data;
  const loamW = 64;
  const loamH = 128;
  const loamGrid = new Float32Array(loamW * loamH);
  for (let ly = 0; ly < loamH; ly++) {
    for (let lx = 0; lx < loamW; lx++) {
      loamGrid[ly * loamW + lx] = periodicFbm(lx / loamW, ly / loamH, 4, 8, 3, 4271) - 0.5;
    }
  }
  let gSeed = 4242;
  for (let y = 0; y < h; y++) {
    const gy = Math.min(loamH - 1, Math.floor((y / h) * loamH));
    for (let x = 0; x < w; x++) {
      const gx = Math.min(loamW - 1, Math.floor((x / w) * loamW));
      const loamShift = loamGrid[gy * loamW + gx] * 18;
      gSeed = (gSeed * 48271) % 2147483647;
      const grit = (((gSeed & 31) - 15) * 0.62);
      const i = (y * w + x) * 4;
      px[i] = Math.max(0, Math.min(255, px[i] + loamShift + grit));
      px[i + 1] = Math.max(0, Math.min(255, px[i + 1] + loamShift * 0.92 + grit * 0.9));
      px[i + 2] = Math.max(0, Math.min(255, px[i + 2] + loamShift * 0.78 + grit * 0.72));
    }
  }
  ctx.putImageData(img, 0, 0);

  let seed = 4242;
  const rand = () => {
    seed = (seed * 48271) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < 2400; i++) {
    const x = rand() * w;
    const y = rand() * h;
    const rw = 2 + rand() * 7;
    const rh = 3 + rand() * 14;
    ctx.fillStyle = rand() > 0.44 ? 'rgba(255,244,218,0.06)' : 'rgba(86,58,34,0.08)';
    ctx.fillRect(x, y, rw, rh);
  }

  // Subtle heavy-roller longitudinal sheen lines down the baked strip
  for (let x = w * 0.16; x < w * 0.84; x += 14) {
    ctx.fillStyle = rand() > 0.5 ? 'rgba(255,248,228,0.036)' : 'rgba(82,58,36,0.032)';
    ctx.fillRect(x, 0, 5, h);
  }

  // Natural grass seam-edge feathering into square
  const edgeL = ctx.createLinearGradient(0, 0, 56, 0);
  edgeL.addColorStop(0, 'rgba(58,104,48,0.72)');
  edgeL.addColorStop(0.55, 'rgba(72,114,54,0.25)');
  edgeL.addColorStop(1, 'rgba(65,105,52,0)');
  ctx.fillStyle = edgeL;
  ctx.fillRect(0, 0, 56, h);

  const edgeR = ctx.createLinearGradient(w - 56, 0, w, 0);
  edgeR.addColorStop(0, 'rgba(65,105,52,0)');
  edgeR.addColorStop(0.45, 'rgba(72,114,54,0.25)');
  edgeR.addColorStop(1, 'rgba(58,104,48,0.72)');
  ctx.fillStyle = edgeR;
  ctx.fillRect(w - 56, 0, 56, h);

  // Render aligned bowler footmark cleats, dusty landing zones, and bounce wear
  const { cracks, footmarks, bounceMarks } = getSharedPitchWearFeatures();
  const drawWearSpots = (spots: PitchFootmarkSpot[], fillHex: string, baseAlpha: number) => {
    ctx.save();
    ctx.fillStyle = fillHex;
    for (const s of spots) {
      ctx.globalAlpha = baseAlpha * s.depth;
      ctx.beginPath();
      ctx.ellipse(s.u * w, s.v * h, s.rx * w, s.ry * h, s.angle, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  };
  drawWearSpots(footmarks, '#573F28', 0.34);
  drawWearSpots(bounceMarks, '#6B5136', 0.24);

  // Subtle highlight lip + dark recessed fissure along deterministic drying cracks
  ctx.lineCap = 'round';
  for (const seg of cracks) {
    ctx.strokeStyle = `rgba(255,244,218,${0.12 * seg.depth})`;
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(seg.x0 * w + 0.8, seg.y0 * h + 0.8);
    ctx.lineTo(seg.x1 * w + 0.8, seg.y1 * h + 0.8);
    ctx.stroke();

    ctx.strokeStyle = `rgba(68,46,26,${0.32 * seg.depth})`;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(seg.x0 * w, seg.y0 * h);
    ctx.lineTo(seg.x1 * w, seg.y1 * h);
    ctx.stroke();
  }

  // Painted white regulation creases (pitch plane 22.8m x 3.05m; stumps at +-10.06m)
  const pitchPlaneLen = 22.8;
  const pitchPlaneW = 3.05;
  const yFromWorldZ = (wz: number) => ((wz + pitchPlaneLen / 2) / pitchPlaneLen) * h;
  const xFromWorldX = (wx: number) => ((wx + pitchPlaneW / 2) / pitchPlaneW) * w;

  // Grounded stump-base soil collar & soft contact AO at both wicket lines
  for (const sign of [-1, 1]) {
    const wy = yFromWorldZ(sign * PITCH_HALF_LEN);
    const stumpGrad = ctx.createRadialGradient(w * 0.5, wy, 2, w * 0.5, wy, 30);
    stumpGrad.addColorStop(0, 'rgba(42, 28, 16, 0.34)');
    stumpGrad.addColorStop(0.55, 'rgba(56, 38, 22, 0.14)');
    stumpGrad.addColorStop(1, 'rgba(56, 38, 22, 0)');
    ctx.fillStyle = stumpGrad;
    ctx.beginPath();
    ctx.ellipse(w * 0.5, wy, 34, 15, 0, 0, Math.PI * 2);
    ctx.fill();

    // Subtle brushed chalk dust scuff halo around popping crease guard area
    const guardY = yFromWorldZ(sign * CREASE_Z);
    ctx.fillStyle = 'rgba(248, 250, 252, 0.14)';
    ctx.beginPath();
    ctx.ellipse(w * 0.5, guardY + (sign > 0 ? 10 : -10), 42, 11, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.fillStyle = '#F8FAFC';
  const linePx = 6.5;
  const drawCreaseEnd = (sign: number) => {
    const bowlZ = sign * PITCH_HALF_LEN;
    const popZ = sign * CREASE_Z;
    const retHalf = 1.32;
    const popHalf = 1.5;

    ctx.fillRect(
      xFromWorldX(-retHalf),
      yFromWorldZ(bowlZ) - linePx / 2,
      xFromWorldX(retHalf) - xFromWorldX(-retHalf),
      linePx
    );
    ctx.fillRect(
      xFromWorldX(-popHalf),
      yFromWorldZ(popZ) - linePx / 2,
      xFromWorldX(popHalf) - xFromWorldX(-popHalf),
      linePx
    );
    const zMin = Math.min(bowlZ, popZ) - (sign > 0 ? 0 : 0.72);
    const zMax = Math.max(bowlZ, popZ) + (sign > 0 ? 0.72 : 0);
    ctx.fillRect(
      xFromWorldX(-retHalf) - linePx / 2,
      yFromWorldZ(zMin),
      linePx,
      yFromWorldZ(zMax) - yFromWorldZ(zMin)
    );
    ctx.fillRect(
      xFromWorldX(retHalf) - linePx / 2,
      yFromWorldZ(zMin),
      linePx,
      yFromWorldZ(zMax) - yFromWorldZ(zMin)
    );
  };
  drawCreaseEnd(-1);
  drawCreaseEnd(1);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  tex.needsUpdate = true;
  return tex;
}

export function createCrowdTexture(maxAniso = 4): THREE.CanvasTexture {
  const w = 1024;
  const h = 512;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;

  ctx.fillStyle = '#0D1524';
  ctx.fillRect(0, 0, w, h);

  const rows = 32;
  const rowH = h / rows;
  const tierColors = ['#18253A', '#131E31', '#1D2B44', '#152033'];
  for (let row = 0; row < rows; row++) {
    ctx.fillStyle = tierColors[row % tierColors.length];
    ctx.fillRect(0, row * rowH, w, rowH - 2);
    // Concrete step shadow lip
    ctx.fillStyle = 'rgba(5,9,18,0.55)';
    ctx.fillRect(0, (row + 1) * rowH - 2, w, 2);
  }

  const shirtPalette = [
    '#E2E8F0', '#94A3B8', '#38BDF8', '#1D4ED8', '#0F766E',
    '#EAB308', '#DC2626', '#64748B', '#F8FAFC', '#F97316', '#10B981',
  ];
  const skinTones = ['#C99778', '#A97155', '#8D5840', '#E0B496', '#6E4432'];
  let seed = 9001;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let row = 0; row < rows; row++) {
    const rowBaseY = row * rowH;
    // Empty concrete shadow band behind heads for depth
    ctx.fillStyle = 'rgba(4,8,16,0.42)';
    ctx.fillRect(0, rowBaseY, w, rowH * 0.25);

    for (let x = 3; x < w; x += 6) {
      if (x % 128 < 13) continue; // concrete stairwell aisle
      if (rand() < 0.16) continue;
      const sx = x + (rand() - 0.5) * 1.8;
      const sy = rowBaseY + rowH * 0.56 + (rand() - 0.5) * 2.0;

      // Grounded torso shadow + rounded shoulders
      ctx.fillStyle = 'rgba(4,8,16,0.38)';
      ctx.beginPath();
      ctx.ellipse(sx, sy + 2.4, 3.0, 4.4, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = shirtPalette[Math.floor(rand() * shirtPalette.length)];
      ctx.globalAlpha = 0.62 + rand() * 0.34;
      ctx.beginPath();
      ctx.ellipse(sx, sy + 1.8, 2.7, 3.8, 0, 0, Math.PI * 2);
      ctx.fill();

      // Natural head circle + occasional sunlit cap/hair
      ctx.fillStyle = skinTones[Math.floor(rand() * skinTones.length)];
      ctx.globalAlpha = 0.78 + rand() * 0.2;
      ctx.beginPath();
      ctx.arc(sx, sy - 2.6, 1.45, 0, Math.PI * 2);
      ctx.fill();

      if (rand() > 0.68) {
        ctx.fillStyle = rand() > 0.5 ? '#1E293B' : shirtPalette[Math.floor(rand() * shirtPalette.length)];
        ctx.beginPath();
        ctx.arc(sx, sy - 3.1, 1.35, Math.PI, 0);
        ctx.fill();
      }
    }
  }
  ctx.globalAlpha = 1;

  // Vertical concrete stairwell steps & handrails every 128px
  for (let x = 0; x < w; x += 128) {
    ctx.fillStyle = '#1E293B';
    ctx.fillRect(x, 0, 11, h);
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    for (let s = 0; s < h; s += 8) ctx.fillRect(x, s, 11, 2);
    ctx.fillStyle = '#F59E0B';
    ctx.fillRect(x + 4.5, 0, 2, h);
  }

  const shade = ctx.createLinearGradient(0, 0, 0, h);
  shade.addColorStop(0, 'rgba(6,10,18,0.52)');
  shade.addColorStop(0.2, 'rgba(6,10,18,0.08)');
  shade.addColorStop(0.82, 'rgba(6,10,18,0.08)');
  shade.addColorStop(1, 'rgba(6,10,18,0.48)');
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

export function createBoardTexture(
  accentA = '#38BDF8',
  accentB = '#FFC20F',
  maxAniso = 4
): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  const labels = ['NEXTGEN CRICKET', 'PLAY BOLD', 'PRO LEAGUE', 'STADIUM 3D', 'APEX TURF', 'CHAMPIONS'];
  const segW = 1024 / labels.length;
  labels.forEach((lbl, i) => {
    const x0 = i * segW;
    ctx.fillStyle = i % 2 === 0 ? '#091529' : '#102442';
    ctx.fillRect(x0, 0, segW, 128);
    ctx.fillStyle = i % 2 === 0 ? accentA : accentB;
    ctx.fillRect(x0, 0, segW, 9);
    ctx.fillRect(x0, 119, segW, 9);
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.fillRect(x0, 9, 2, 110);
    ctx.fillStyle = '#F8FAFC';
    ctx.font = '800 21px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(lbl, x0 + segW / 2, 64);

    // Subtle LED matrix scanlines & pixel columns for crisp digital broadcast look
    ctx.fillStyle = 'rgba(2, 6, 23, 0.2)';
    for (let y = 9; y < 119; y += 4) {
      ctx.fillRect(x0 + 2, y, segW - 4, 1);
    }
    ctx.fillStyle = 'rgba(2, 6, 23, 0.12)';
    for (let x = Math.round(x0 + 6); x < x0 + segW; x += 5) {
      ctx.fillRect(x, 9, 1, 110);
    }
  });
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.anisotropy = maxAniso;
  tex.needsUpdate = true;
  return tex;
}


/**
 * Shared 64x64 soft radial contact shadow alpha map (eliminates harsh solid discs).
 */
export function createSoftShadowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 3, 32, 32, 31);
  g.addColorStop(0, 'rgba(6, 11, 20, 0.88)');
  g.addColorStop(0.45, 'rgba(6, 11, 20, 0.52)');
  g.addColorStop(0.8, 'rgba(6, 11, 20, 0.14)');
  g.addColorStop(1, 'rgba(6, 11, 20, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function createFloodlightTower(
  x: number,
  z: number,
  glowMat: THREE.MeshBasicMaterial,
  haloTex: THREE.CanvasTexture,
  haloSpritesOut?: THREE.Sprite[],
  sharedLedTex?: THREE.Texture
): THREE.Group {
  const tower = new THREE.Group();
  tower.position.set(x, 0, z);
  tower.lookAt(0, 0, 0);

  const concreteMat = new THREE.MeshStandardMaterial({
    color: '#334155',
    roughness: 0.88,
    metalness: 0.08,
  });
  const steelMat = new THREE.MeshStandardMaterial({
    color: '#64748B',
    metalness: 0.72,
    roughness: 0.36,
  });
  const darkSteelMat = new THREE.MeshStandardMaterial({
    color: '#1E293B',
    metalness: 0.65,
    roughness: 0.44,
  });

  // Concrete base plinth
  const plinth = new THREE.Mesh(new THREE.CylinderGeometry(1.45, 1.8, 2.2, 8), concreteMat);
  plinth.position.y = 1.1;
  tower.add(plinth);

  // Tapered main steel pylon + maintenance collars
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 1.02, 33.5, 8), steelMat);
  pole.position.y = 17.8;
  tower.add(pole);

  const collarGeo = new THREE.CylinderGeometry(0.95, 0.95, 0.38, 8);
  for (const cy of [12, 22, 31.5]) {
    const sc = cy === 12 ? 0.95 : cy === 22 ? 0.76 : 0.6;
    const collar = new THREE.Mesh(collarGeo, darkSteelMat);
    collar.position.y = cy;
    collar.scale.set(sc, 1, sc);
    tower.add(collar);
  }

  // Twin Y-brace neck struts supporting headframe
  const neckGeo = new THREE.BoxGeometry(0.48, 3.8, 0.56);
  const strutL = new THREE.Mesh(neckGeo, darkSteelMat);
  strutL.position.set(-1.35, 33.4, 0.35);
  strutL.rotation.z = -0.34;
  const strutR = new THREE.Mesh(neckGeo, darkSteelMat);
  strutR.position.set(1.35, 33.4, 0.35);
  strutR.rotation.z = 0.34;
  tower.add(strutL, strutR);

  // Structural luminaire housing + top glare visor hood
  const head = new THREE.Mesh(new THREE.BoxGeometry(10.0, 5.6, 1.25), darkSteelMat);
  head.position.set(0, 35.6, 0.55);
  head.rotation.x = 0.28;
  tower.add(head);

  const visor = new THREE.Mesh(new THREE.BoxGeometry(10.2, 0.28, 1.9), steelMat);
  visor.position.set(0, 38.35, 1.15);
  visor.rotation.x = 0.34;
  tower.add(visor);

  // LED luminaire bank panel (multi-pod texture if provided, else flat glow)
  const panelMat = sharedLedTex
    ? new THREE.MeshBasicMaterial({ map: sharedLedTex, color: glowMat.color })
    : glowMat;
  const panel = new THREE.Mesh(new THREE.PlaneGeometry(8.8, 4.5), panelMat);
  panel.position.set(0, 35.6, 1.24);
  panel.rotation.x = 0.28;
  tower.add(panel);

  const halo = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: haloTex,
      transparent: true,
      opacity: 0.44,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    })
  );
  halo.position.set(0, 35.6, 2.4);
  halo.scale.set(24, 19, 1);
  tower.add(halo);
  if (haloSpritesOut) haloSpritesOut.push(halo);

  return tower;
}


export interface StadiumEnvironmentOptions {
  scene: THREE.Scene;
  renderer: THREE.WebGLRenderer;
  hemiLight: THREE.HemisphereLight;
  sunLight: THREE.DirectionalLight;
  rimLight: THREE.DirectionalLight;
  maxAniso: number;
  includePitch?: boolean;
  includeSightscreen?: boolean;
  includeMarkings?: boolean;
  crowdCount?: number;
  outfieldTexSize?: 512 | 1024 | 2048;
  volumetricBeams?: boolean;
  teamHomeHex?: string;
  teamAwayHex?: string;
  onEnvironmentChange?: (pal: TonePalette, skyTone: StadiumDef['ambientTone']) => void;
  initialStadiumId: StadiumId;
  initialPaletteOverride?: Partial<TonePalette>;
}

export interface StadiumEnvironmentController {
  applyStadium: (stadiumId: StadiumId, paletteOverride?: Partial<TonePalette>) => void;
  setVolumetricBeamsEnabled: (enabled: boolean) => void;
  updateAtmosphere: (nowS: number, crowdExcite: number) => void;
  getActiveArchitecture: () => BuiltStadiumArchitecture | null;
  dispose: () => void;
}

export function createStadiumEnvironment(
  opts: StadiumEnvironmentOptions
): StadiumEnvironmentController {
  const {
    scene,
    renderer,
    hemiLight,
    sunLight,
    rimLight,
    maxAniso,
    includePitch = true,
    includeSightscreen = true,
    includeMarkings = true,
    crowdCount = 768,
    outfieldTexSize = 1024,
    volumetricBeams = true,
    teamHomeHex,
    teamAwayHex,
    onEnvironmentChange,
    initialStadiumId,
    initialPaletteOverride,
  } = opts;

  const ownedTextures: THREE.Texture[] = [];
  const trackTex = <T extends THREE.Texture>(t: T): T => {
    ownedTextures.push(t);
    return t;
  };

  const envRoot = new THREE.Group();
  scene.add(envRoot);

  // 1. Sky dome + independent seamless drifting multi-layer cloud dome (keeps sun/stars anchored)
  const skyGeo = new THREE.SphereGeometry(210, 28, 18);
  const skyMat = new THREE.MeshBasicMaterial({ side: THREE.BackSide, fog: false });
  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  skyMesh.frustumCulled = false;
  skyMesh.renderOrder = -10;
  envRoot.add(skyMesh);

  const cloudGeo = new THREE.SphereGeometry(203, 24, 14);
  const cloudMat = new THREE.MeshBasicMaterial({
    side: THREE.BackSide,
    transparent: true,
    depthWrite: false,
    fog: false,
  });
  const cloudMesh = new THREE.Mesh(cloudGeo, cloudMat);
  cloudMesh.frustumCulled = false;
  cloudMesh.renderOrder = -9;
  envRoot.add(cloudMesh);

  // 2. Outfield PBR turf + shared micro-detail maps
  const grassDetail = createGrassDetailMaps(maxAniso);
  trackTex(grassDetail.normalMap);
  trackTex(grassDetail.roughnessMap);

  const outfieldMat = new THREE.MeshStandardMaterial({
    roughness: 1.0,
    metalness: 0.0,
    normalMap: grassDetail.normalMap,
    normalScale: new THREE.Vector2(0.56, 0.56),
    roughnessMap: grassDetail.roughnessMap,
    envMapIntensity: 0.34,
  });
  const outfield = new THREE.Mesh(new THREE.CircleGeometry(FIELD_RADIUS, 72), outfieldMat);
  outfield.rotation.x = -Math.PI / 2;
  outfield.receiveShadow = true;
  envRoot.add(outfield);

  // Outer perimeter stadium warning apron (63.4m .. 68.4m) with weathered aggregate PBR texture
  const apronTex = trackTex(createApronTrackTexture(maxAniso));
  const apronPbr = createConcretePbrMaps(maxAniso, 16, 2);
  trackTex(apronPbr.normalMap);
  trackTex(apronPbr.roughnessMap);
  const apronMat = new THREE.MeshStandardMaterial({
    map: apronTex,
    normalMap: apronPbr.normalMap,
    normalScale: new THREE.Vector2(0.36, 0.36),
    roughnessMap: apronPbr.roughnessMap,
    roughness: 1.0,
    metalness: 0.04,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const apron = new THREE.Mesh(new THREE.RingGeometry(63.4, 68.4, 72), apronMat);
  apron.rotation.x = -Math.PI / 2;
  apron.position.y = 0.004;
  apron.receiveShadow = true;
  envRoot.add(apron);

  // 3. Detailed 22-yard cricket pitch + textured grassy edge skirt
  const pitchMat = new THREE.MeshStandardMaterial({
    roughness: 1.0,
    metalness: 0.0,
    envMapIntensity: 0.40,
  });
  if (includePitch) {
    const pitchDetail = createPitchDetailMaps(maxAniso);
    trackTex(pitchDetail.normalMap);
    trackTex(pitchDetail.roughnessMap);
    pitchMat.normalMap = pitchDetail.normalMap;
    pitchMat.normalScale = new THREE.Vector2(0.58, 0.58);
    pitchMat.roughnessMap = pitchDetail.roughnessMap;

    const skirtTex = trackTex(createPitchSkirtTexture(maxAniso));
    const pitchSkirt = new THREE.Mesh(
      new THREE.PlaneGeometry(3.75, 23.45),
      new THREE.MeshStandardMaterial({
        map: skirtTex,
        normalMap: grassDetail.normalMap,
        normalScale: new THREE.Vector2(0.42, 0.42),
        roughnessMap: grassDetail.roughnessMap,
        roughness: 0.96,
        metalness: 0,
        polygonOffset: true,
        polygonOffsetFactor: 1,
        polygonOffsetUnits: 1,
      })
    );
    pitchSkirt.rotation.x = -Math.PI / 2;
    pitchSkirt.position.y = 0.008;
    pitchSkirt.receiveShadow = true;
    envRoot.add(pitchSkirt);

    const pitchMesh = new THREE.Mesh(new THREE.PlaneGeometry(3.05, 22.8), pitchMat);
    pitchMesh.rotation.x = -Math.PI / 2;
    pitchMesh.position.y = 0.012;
    pitchMesh.receiveShadow = true;
    envRoot.add(pitchMesh);
  }

  // 4. Venue-specific 3D architecture container (swapped & fully disposed on stadium change)
  let appliedStadiumId: StadiumId | null = null;
  let activeSkyTex: THREE.CanvasTexture | null = null;
  let activeCloudTex: THREE.CanvasTexture | null = null;
  let activeOutfieldTex: THREE.CanvasTexture | null = null;
  let activePitchTex: THREE.CanvasTexture | null = null;
  let activeArch: BuiltStadiumArchitecture | null = null;
  let activeGrassTracker: ResourceTracker | null = null;
  let activeOutfieldGrass: THREE.Group | null = null;
  let beamsEnabled = volumetricBeams;

  const syncBeamVisibility = () => {
    if (!activeArch?.beamMeshes) return;
    for (let i = 0; i < activeArch.beamMeshes.length; i++) {
      activeArch.beamMeshes[i].visible = beamsEnabled;
    }
  };

  const applyStadium = (stadiumId: StadiumId, paletteOverride?: Partial<TonePalette>) => {
    const hasOverride = Boolean(paletteOverride);
    if (appliedStadiumId === stadiumId && !hasOverride) return;
    appliedStadiumId = stadiumId;

    const stadium = getStadium(stadiumId);
    const pal: TonePalette = {
      ...getTonePalette(stadium.ambientTone),
      ...(paletteOverride ?? {}),
    };

    activeSkyTex?.dispose();
    activeCloudTex?.dispose();
    activeOutfieldTex?.dispose();
    activePitchTex?.dispose();
    if (activeOutfieldGrass) {
      envRoot.remove(activeOutfieldGrass);
      activeOutfieldGrass = null;
    }
    if (activeGrassTracker) {
      activeGrassTracker.disposeAll();
      activeGrassTracker = null;
    }
    if (activeArch) {
      envRoot.remove(activeArch.group);
      activeArch.dispose();
      activeArch = null;
    }

    const skyTone = pal.skyTone ?? stadium.ambientTone;
    const isNightLike = skyTone === 'cool' || skyTone === 'dusk';

    const built = buildStadiumArchitecture(stadiumId, {
      maxAniso,
      ropeRadius: ROPE_RADIUS,
      fieldRadius: FIELD_RADIUS,
      includeSightscreen,
      crowdCount,
      isNightLike,
      floodlightColor: pal.floodlightColor,
      floodHaloOpacity: pal.floodHaloOpacity,
      volumetricBeams: beamsEnabled,
      homeTeamHex: teamHomeHex,
      awayTeamHex: teamAwayHex,
    });
    activeArch = built;
    envRoot.add(built.group);
    syncBeamVisibility();

    activeSkyTex = createSkyTexture(pal, skyTone, false);
    activeCloudTex = createCloudLayerTexture(skyTone, 512, 256);
    activeOutfieldTex = createOutfieldTexture(
      stadium.outfieldTint,
      maxAniso,
      includeMarkings,
      outfieldTexSize
    );
    skyMat.map = activeSkyTex;
    skyMat.needsUpdate = true;
    cloudMat.map = activeCloudTex;
    cloudMat.needsUpdate = true;
    outfieldMat.map = activeOutfieldTex;
    outfieldMat.needsUpdate = true;

    // Priority 3A & 3B: Instanced 3D playing-field turf + pitch-skirt/apron edge fringe
    const grassCount =
      outfieldTexSize <= 512 ? 2400 : outfieldTexSize === 1024 ? 5200 : 9000;
    const fringeCount =
      outfieldTexSize <= 512 ? 220 : outfieldTexSize === 1024 ? 380 : 560;
    const grassTracker = createResourceTracker();
    const grassSeed =
      9403 +
      stadiumId.split('').reduce((sum, ch, idx) => sum + ch.charCodeAt(0) * (idx + 17), 0);
    const outfieldGrass = createInstancedOutfieldGrass(grassTracker, {
      outfieldTint: stadium.outfieldTint,
      fieldRadius: FIELD_RADIUS,
      ropeRadius: ROPE_RADIUS,
      totalClumps: grassCount,
      seedInit: grassSeed,
    });
    const grassContainer = new THREE.Group();
    grassContainer.name = 'priority3_3d_turf';
    grassContainer.add(outfieldGrass);
    if (includePitch) {
      const pitchFringe = createInstancedPitchFringeGrass(grassTracker, {
        outfieldTint: stadium.outfieldTint,
        ropeRadius: ROPE_RADIUS,
        apronInnerRadius: 63.4,
        fringeCount,
        seedInit: grassSeed + 313,
      });
      grassContainer.add(pitchFringe);
    }
    activeGrassTracker = grassTracker;
    activeOutfieldGrass = grassContainer;
    envRoot.add(grassContainer);

    if (includePitch) {
      activePitchTex = createPitchTexture(stadium.pitchBase, stadium.pitchShade, maxAniso);
      pitchMat.map = activePitchTex;
      pitchMat.needsUpdate = true;
    }

    scene.fog = new THREE.FogExp2(pal.fog, pal.fogDensity);
    scene.environmentIntensity = pal.envIntensity;

    hemiLight.color.set(pal.hemiSky);
    hemiLight.groundColor.set(pal.hemiGround);
    hemiLight.intensity = pal.hemiIntensity + pal.ambientBoost;

    sunLight.color.set(pal.sunColor);
    sunLight.intensity = pal.sunIntensity;
    sunLight.position.set(pal.sunPos[0], pal.sunPos[1], pal.sunPos[2]);

    rimLight.color.set(pal.rimColor);
    rimLight.intensity = pal.rimIntensity;
    rimLight.position.set(pal.rimPos[0], pal.rimPos[1], pal.rimPos[2]);

    renderer.toneMappingExposure = pal.exposure;
    onEnvironmentChange?.(pal, skyTone);
  };

  applyStadium(initialStadiumId, initialPaletteOverride);

  const setVolumetricBeamsEnabled = (enabled: boolean) => {
    beamsEnabled = enabled;
    syncBeamVisibility();
  };

  const updateAtmosphere = (nowS: number, crowdExcite: number) => {
    setStadiumWindTime(nowS);
    setVolumetricLightTime(nowS);
    setMistTime(nowS);
    if (activeCloudTex) {
      activeCloudTex.offset.x = (nowS * 0.0012) % 1;
    }
    if (!activeArch) return;
    for (let i = 0; i < activeArch.crowdUniforms.length; i++) {
      activeArch.crowdUniforms[i].uCrowdTime.value = nowS;
      activeArch.crowdUniforms[i].uCrowdExcite.value = crowdExcite;
    }
  };

  const getActiveArchitecture = (): BuiltStadiumArchitecture | null => activeArch;

  const dispose = () => {
    if (activeOutfieldGrass) {
      envRoot.remove(activeOutfieldGrass);
      activeOutfieldGrass = null;
    }
    if (activeGrassTracker) {
      activeGrassTracker.disposeAll();
      activeGrassTracker = null;
    }
    if (activeArch) {
      envRoot.remove(activeArch.group);
      activeArch.dispose();
      activeArch = null;
    }
    activeSkyTex?.dispose();
    activeCloudTex?.dispose();
    activeOutfieldTex?.dispose();
    activePitchTex?.dispose();
    for (const t of ownedTextures) {
      t.dispose();
    }
    envRoot.traverse((obj) => {
      if (obj instanceof THREE.InstancedMesh) {
        obj.dispose();
        obj.geometry.dispose();
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) m?.dispose();
      } else if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) m?.dispose();
      } else if (obj instanceof THREE.Sprite) {
        obj.material.dispose();
      }
    });
    scene.remove(envRoot);
  };

  return {
    applyStadium,
    setVolumetricBeamsEnabled,
    updateAtmosphere,
    getActiveArchitecture,
    dispose,
  };
}
