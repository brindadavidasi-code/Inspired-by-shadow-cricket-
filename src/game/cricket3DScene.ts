import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { RenderState } from './canvasRenderer';
import { getStadium } from './data';
import {
  buildSharedFieldState,
  FIELD_DIMENSIONS,
  pitchNormToWorld,
  worldToPitchNorm,
} from './field/fieldState';
import type { SceneDebugSnapshot, SceneFielderDebugEntry } from './field/fieldValidation';
import type {
  DeliverySpec,
  FieldPresetId,
  Handedness,
  InningsRole,
  ShotOutcome,
  ShotZone,
  StadiumDef,
  UmpireSignal,
} from './types';

export interface Cricket3DController {
  dispose: () => void;
  resize: (width: number, height: number) => void;
  getDebugSnapshot?: () => SceneDebugSnapshot | null;
  screenToPitchTarget?: (clientX: number, clientY: number) => { x: number; z: number } | null;
}

export interface BattingPOVConfig {
  eyeXOffset: number;
  eyeY: number;
  eyeZ: number;
  nearClip: number;
  farClip: number;
  fovPortrait: number;
  fovLandscape: number;
  batAnchorX: number;
  batAnchorY: number;
  batAnchorZ: number;
  batIdleScale: number;
}

export const DEFAULT_BATTING_POV_CONFIG: BattingPOVConfig = {
  eyeXOffset: 0.18,
  eyeY: 1.72,
  eyeZ: 10.95,
  nearClip: 0.12,
  farClip: 260,
  fovPortrait: 80,
  fovLandscape: 52,
  batAnchorX: 0.42,
  batAnchorY: 1.62,
  batAnchorZ: 9.48,
  batIdleScale: 0.86,
};

export interface BowlingPOVConfig {
  eyeXOffset: number;
  eyeY: number;
  eyeZ: number;
  lookAtY: number;
  lookAtZ: number;
  fovPortrait: number;
  fovLandscape: number;
}

export const DEFAULT_BOWLING_POV_CONFIG: BowlingPOVConfig = {
  eyeXOffset: 0.48,
  eyeY: 4.25,
  eyeZ: -20.8,
  lookAtY: 0.40,
  lookAtZ: 0.8,
  fovPortrait: 74,
  fovLandscape: 50,
};

const PITCH_HALF_LEN = FIELD_DIMENSIONS.pitchHalfLenM; // 20.12m stumps-to-stumps
const CREASE_Z = FIELD_DIMENSIONS.strikerCreaseZ; // popping crease distance from center (1.22m ahead of stumps)
const FIELD_RADIUS = FIELD_DIMENSIONS.fieldRadiusM;
const ROPE_RADIUS = FIELD_DIMENSIONS.ropeRadiusM;
const TRAIL_MAX_POINTS = 40;

interface TonePalette {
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
  floodlightIntensity: number;
  floodlightColor: string;
  exposure: number;
  ambientBoost: number;
  envIntensity: number;
}

function getTonePalette(tone: StadiumDef['ambientTone']): TonePalette {
  switch (tone) {
    case 'warm':
      return {
        skyTop: '#163B70',
        skyMid: '#3E72A8',
        skyHorizon: '#F0BE82',
        fog: '#C69F78',
        fogDensity: 0.0046,
        sunColor: '#FFE1B2',
        sunIntensity: 2.8,
        sunPos: [28, 34, -24],
        hemiSky: '#8AB4E8',
        hemiGround: '#5A4A35',
        hemiIntensity: 1.05,
        floodlightIntensity: 0.5,
        floodlightColor: '#FFF5DD',
        exposure: 1.02,
        ambientBoost: 0.15,
        envIntensity: 0.85,
      };
    case 'sunset':
      return {
        skyTop: '#1A1C46',
        skyMid: '#8A3E5D',
        skyHorizon: '#F59E56',
        fog: '#A86258',
        fogDensity: 0.0052,
        sunColor: '#FFC07A',
        sunIntensity: 2.4,
        sunPos: [-32, 18, -36],
        hemiSky: '#9B7596',
        hemiGround: '#3E2D2B',
        hemiIntensity: 0.9,
        floodlightIntensity: 1.3,
        floodlightColor: '#FFF2DC',
        exposure: 1.05,
        ambientBoost: 0.18,
        envIntensity: 0.8,
      };
    case 'dusk':
      return {
        skyTop: '#081226',
        skyMid: '#152B4D',
        skyHorizon: '#2D4D6E',
        fog: '#1A304C',
        fogDensity: 0.0056,
        sunColor: '#DCEBFF',
        sunIntensity: 1.6,
        sunPos: [26, 36, -22],
        hemiSky: '#5C82B0',
        hemiGround: '#1F3025',
        hemiIntensity: 0.95,
        floodlightIntensity: 2.4,
        floodlightColor: '#FFF6E8',
        exposure: 1.12,
        ambientBoost: 0.25,
        envIntensity: 0.95,
      };
    case 'cool':
      return {
        skyTop: '#244A75',
        skyMid: '#6C97BD',
        skyHorizon: '#D4E4F0',
        fog: '#A6C0D6',
        fogDensity: 0.0048,
        sunColor: '#F4F8FF',
        sunIntensity: 2.5,
        sunPos: [-26, 38, -28],
        hemiSky: '#B2D0EA',
        hemiGround: '#3E5742',
        hemiIntensity: 1.15,
        floodlightIntensity: 0.35,
        floodlightColor: '#FFFFFF',
        exposure: 1.0,
        ambientBoost: 0.12,
        envIntensity: 0.9,
      };
    case 'day':
    default:
      return {
        skyTop: '#1D5DA8',
        skyMid: '#62A3DC',
        skyHorizon: '#D9ECFA',
        fog: '#B8D4E8',
        fogDensity: 0.004,
        sunColor: '#FFF4DE',
        sunIntensity: 2.9,
        sunPos: [24, 42, -18],
        hemiSky: '#A8D4FF',
        hemiGround: '#3E5D34',
        hemiIntensity: 1.15,
        floodlightIntensity: 0.25,
        floodlightColor: '#FFFFFF',
        exposure: 1.0,
        ambientBoost: 0.1,
        envIntensity: 0.9,
      };
  }
}

function detectSoftwareGL(gl: WebGLRenderingContext | WebGL2RenderingContext): boolean {
  try {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    if (ext) {
      const renderer = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '');
      if (/SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(renderer)) {
        return true;
      }
    }
    const base = String(gl.getParameter(gl.RENDERER) || '');
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(base);
  } catch {
    return false;
  }
}

function createSkyTexture(palette: TonePalette): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, palette.skyTop);
  grad.addColorStop(0.45, palette.skyMid);
  grad.addColorStop(0.68, palette.skyHorizon);
  grad.addColorStop(1, palette.fog);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 256);

  // Subtle distant soft cloud bands
  ctx.save();
  ctx.globalAlpha = 0.16;
  ctx.fillStyle = '#FFFFFF';
  for (let i = 0; i < 18; i++) {
    const x = ((i * 73) % 512) - 40;
    const y = 78 + ((i * 19) % 54);
    const rw = 42 + ((i * 23) % 72);
    const rh = 6 + ((i * 7) % 10);
    ctx.beginPath();
    ctx.ellipse(x, y, rw, rh, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createOutfieldTexture(outfieldTint: string, maxAniso: number): THREE.CanvasTexture {
  const size = 1024;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const cx = size / 2;
  const cy = size / 2;

  // Blend stadium tint toward rich lush stadium turf so twilight/dusk stays vibrant green
  const baseCol = new THREE.Color(outfieldTint);
  const turfCol = new THREE.Color('#2E6F2B');
  baseCol.lerp(turfCol, 0.55);
  const baseHex = `#${baseCol.getHexString()}`;

  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, size, size);

  // Authentic parallel longitudinal stadium mowing stripes (never pie wedges!)
  const stripeW = size / 20;
  for (let i = 0; i < 20; i++) {
    ctx.fillStyle = i % 2 === 0 ? 'rgba(195,245,140,0.085)' : 'rgba(8,36,10,0.095)';
    ctx.fillRect(i * stripeW, 0, stripeW, size);
  }

  // Subtle cross-mow sheen near the 30-yard square
  const sqGrad = ctx.createRadialGradient(cx, cy, 40, cx, cy, size * 0.48);
  sqGrad.addColorStop(0, 'rgba(165,225,110,0.12)');
  sqGrad.addColorStop(0.65, 'rgba(0,0,0,0)');
  sqGrad.addColorStop(1, 'rgba(6,24,10,0.28)');
  ctx.fillStyle = sqGrad;
  ctx.fillRect(0, 0, size, size);

  // Fine grass grain
  let seed = 1337;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < 6000; i++) {
    const gx = rand() * size;
    const gy = rand() * size;
    ctx.fillStyle = rand() > 0.5 ? 'rgba(195,240,120,0.08)' : 'rgba(8,30,10,0.09)';
    ctx.fillRect(gx, gy, 2, 2);
  }

  // Crisp inner 30-yard fielding circle (27.4m radius)
  const pxPerMeter = (size / 2) / FIELD_RADIUS;
  ctx.save();
  ctx.strokeStyle = 'rgba(255,255,255,0.88)';
  ctx.lineWidth = 4;
  ctx.setLineDash([14, 12]);
  ctx.beginPath();
  ctx.arc(cx, cy, 27.4 * pxPerMeter, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  // Boundary paint ring just inside rope
  ctx.beginPath();
  ctx.arc(cx, cy, ROPE_RADIUS * pxPerMeter, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(255,255,255,0.75)';
  ctx.lineWidth = 3;
  ctx.stroke();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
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
  grad.addColorStop(0.12, baseHex);
  grad.addColorStop(0.5, baseHex);
  grad.addColorStop(0.88, baseHex);
  grad.addColorStop(1, shadeHex);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Subtle rolled clay mottling + grass remnants near ends
  let seed = 4242;
  const rand = () => {
    seed = (seed * 48271) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < 2400; i++) {
    const x = rand() * w;
    const y = rand() * h;
    const rw = 2 + rand() * 8;
    const rh = 4 + rand() * 14;
    ctx.fillStyle = rand() > 0.45 ? 'rgba(255,244,218,0.06)' : 'rgba(92,66,40,0.08)';
    ctx.fillRect(x, y, rw, rh);
  }

  // Light green edge fade
  const edgeL = ctx.createLinearGradient(0, 0, 52, 0);
  edgeL.addColorStop(0, 'rgba(65,105,52,0.5)');
  edgeL.addColorStop(1, 'rgba(65,105,52,0)');
  ctx.fillStyle = edgeL;
  ctx.fillRect(0, 0, 52, h);

  const edgeR = ctx.createLinearGradient(w - 52, 0, w, 0);
  edgeR.addColorStop(0, 'rgba(65,105,52,0)');
  edgeR.addColorStop(1, 'rgba(65,105,52,0.5)');
  ctx.fillStyle = edgeR;
  ctx.fillRect(w - 52, 0, 52, h);

  // Bowler rough/footmarks near both creases
  const drawRough = (cx: number, cy: number, rx: number, ry: number, alpha: number) => {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = '#5E4730';
    for (let i = 0; i < 26; i++) {
      ctx.beginPath();
      ctx.ellipse(
        cx + (rand() - 0.5) * rx,
        cy + (rand() - 0.5) * ry,
        4 + rand() * 11,
        2 + rand() * 6,
        rand() * Math.PI,
        0,
        Math.PI * 2
      );
      ctx.fill();
    }
    ctx.restore();
  };
  drawRough(w * 0.58, h * 0.14, 70, 58, 0.25);
  drawRough(w * 0.42, h * 0.14, 65, 55, 0.18);
  drawRough(w * 0.5, h * 0.34, 90, 95, 0.12);
  drawRough(w * 0.5, h * 0.68, 95, 95, 0.16);
  drawRough(w * 0.5, h * 0.87, 88, 52, 0.22);

  // Hairline pitch cracks (subtle realism)
  ctx.strokeStyle = 'rgba(72,50,30,0.18)';
  ctx.lineWidth = 1.5;
  for (let i = 0; i < 16; i++) {
    let px = 65 + rand() * (w - 130);
    let py = 80 + rand() * (h - 160);
    ctx.beginPath();
    ctx.moveTo(px, py);
    for (let s = 0; s < 5; s++) {
      px += (rand() - 0.5) * 26;
      py += 6 + rand() * 16;
      ctx.lineTo(px, py);
    }
    ctx.stroke();
  }

  // Painted white creases (pitch plane length = 22.8m, width = 3.05m)
  const pitchPlaneLen = 22.8;
  const pitchPlaneW = 3.05;
  const yFromWorldZ = (wz: number) => ((wz + pitchPlaneLen / 2) / pitchPlaneLen) * h;
  const xFromWorldX = (wx: number) => ((wx + pitchPlaneW / 2) / pitchPlaneW) * w;

  ctx.fillStyle = '#F7F8FA';
  const linePx = 6;
  const drawCreaseEnd = (sign: number) => {
    const bowlZ = sign * PITCH_HALF_LEN;
    const popZ = sign * CREASE_Z;
    const retHalf = 1.32;
    const popHalf = 1.5;

    // Bowling crease
    ctx.fillRect(xFromWorldX(-retHalf), yFromWorldZ(bowlZ) - linePx / 2, xFromWorldX(retHalf) - xFromWorldX(-retHalf), linePx);
    // Popping crease
    ctx.fillRect(xFromWorldX(-popHalf), yFromWorldZ(popZ) - linePx / 2, xFromWorldX(popHalf) - xFromWorldX(-popHalf), linePx);
    // Return creases
    const zMin = Math.min(bowlZ, popZ) - (sign > 0 ? 0 : 0.7);
    const zMax = Math.max(bowlZ, popZ) + (sign > 0 ? 0.7 : 0);
    ctx.fillRect(xFromWorldX(-retHalf) - linePx / 2, yFromWorldZ(zMin), linePx, yFromWorldZ(zMax) - yFromWorldZ(zMin));
    ctx.fillRect(xFromWorldX(retHalf) - linePx / 2, yFromWorldZ(zMin), linePx, yFromWorldZ(zMax) - yFromWorldZ(zMin));
  };
  drawCreaseEnd(-1);
  drawCreaseEnd(1);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  tex.needsUpdate = true;
  return tex;
}

function createCrowdTexture(): THREE.CanvasTexture {
  const w = 1024;
  const h = 256;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;

  ctx.fillStyle = '#0F1827';
  ctx.fillRect(0, 0, w, h);

  // Subtle concrete tier rows + architectural aisles
  const tierColors = ['#182438', '#131D2E', '#1C2940', '#141E30'];
  for (let row = 0; row < 28; row++) {
    ctx.fillStyle = tierColors[row % tierColors.length];
    ctx.fillRect(0, row * 9.2, w, 7.2);
  }

  // Fine high-density spectator silhouettes (atmospheric, doesn't fight the ball/players)
  const shirtPalette = [
    '#CBD5E1', '#64748B', '#38BDF8', '#1D4ED8', '#0F766E',
    '#EAB308', '#DC2626', '#94A3B8', '#475569', '#E2E8F0',
  ];
  let seed = 9001;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let row = 0; row < 28; row++) {
    for (let x = 2; x < w; x += 4) {
      if ((x % 128) < 9) continue; // concrete stairwell aisle
      if (rand() < 0.25) continue;
      ctx.fillStyle = shirtPalette[Math.floor(rand() * shirtPalette.length)];
      ctx.globalAlpha = 0.28 + rand() * 0.36;
      ctx.fillRect(x, row * 9.2 + 1.5 + rand() * 1.5, 2.5, 4.5);
    }
  }
  ctx.globalAlpha = 1;

  // Vertical concrete pillars every 128px for authentic architectural structure
  ctx.fillStyle = '#0B1220';
  for (let x = 0; x < w; x += 128) {
    ctx.fillRect(x, 0, 5, h);
  }
  // Ambient gradient darkening near base & under roof
  const shade = ctx.createLinearGradient(0, 0, 0, h);
  shade.addColorStop(0, 'rgba(6,10,18,0.65)');
  shade.addColorStop(0.25, 'rgba(6,10,18,0.1)');
  shade.addColorStop(0.85, 'rgba(6,10,18,0.1)');
  shade.addColorStop(1, 'rgba(6,10,18,0.55)');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, w, h);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.repeat.set(5, 1);
  tex.needsUpdate = true;
  return tex;
}

function createBallTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const ctx = c.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, '#B9101F');
  grad.addColorStop(0.5, '#FF2038');
  grad.addColorStop(1, '#9E0B18');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 256);

  // Glossy specular band
  ctx.fillStyle = 'rgba(255,235,230,0.16)';
  ctx.fillRect(0, 34, 512, 62);

  // Bold high-contrast stitched white seam around equator
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 118, 512, 20);
  ctx.fillStyle = '#700810';
  ctx.fillRect(0, 127, 512, 2);

  ctx.strokeStyle = '#FFFDF5';
  ctx.lineWidth = 3.5;
  ctx.setLineDash([8, 6]);
  ctx.beginPath();
  ctx.moveTo(0, 113);
  ctx.lineTo(512, 113);
  ctx.moveTo(0, 143);
  ctx.lineTo(512, 143);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createBallHaloTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(64, 64, 10, 64, 64, 62);
  grad.addColorStop(0, 'rgba(255,255,255,0.92)');
  grad.addColorStop(0.32, 'rgba(255,95,105,0.62)');
  grad.addColorStop(0.68, 'rgba(255,40,60,0.18)');
  grad.addColorStop(1, 'rgba(255,40,60,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createWillowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 512;
  const ctx = c.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, 256, 0);
  grad.addColorStop(0, '#CEAB72');
  grad.addColorStop(0.28, '#EED6A5');
  grad.addColorStop(0.5, '#F5E4BE');
  grad.addColorStop(0.75, '#E4C68E');
  grad.addColorStop(1, '#C59E64');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 512);

  // Vertical natural English willow grain lines
  ctx.strokeStyle = 'rgba(138, 96, 48, 0.24)';
  ctx.lineWidth = 2;
  for (let x = 14; x < 250; x += 22) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.bezierCurveTo(x + 4, 170, x - 3, 340, x + 2, 512);
    ctx.stroke();
  }

  // Modern cricket bat graphic band on face (low-profile, athletic)
  ctx.fillStyle = '#0F172A';
  ctx.fillRect(0, 130, 256, 92);
  ctx.fillStyle = '#78FF06';
  ctx.beginPath();
  ctx.moveTo(0, 185);
  ctx.lineTo(256, 152);
  ctx.lineTo(256, 168);
  ctx.lineTo(0, 200);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#FFFFFF';
  ctx.font = 'bold 34px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('SHADOW', 128, 178);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createBoardTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 96;
  const ctx = c.getContext('2d')!;
  const labels = ['SHADOW CRICKET', 'PLAY BOLD', 'PRO LEAGUE', 'CRICKET 3D', 'APEX TURF', 'CHAMPIONS'];
  const segW = 1024 / labels.length;
  labels.forEach((lbl, i) => {
    ctx.fillStyle = i % 2 === 0 ? '#0B1628' : '#132642';
    ctx.fillRect(i * segW, 0, segW, 96);
    ctx.fillStyle = i % 2 === 0 ? '#78FF06' : '#38BDF8';
    ctx.fillRect(i * segW, 0, segW, 6);
    ctx.fillRect(i * segW, 90, segW, 6);
    ctx.fillStyle = '#F8FAFC';
    ctx.font = 'bold 20px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(lbl, i * segW + segW / 2, 48);
  });
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.repeat.set(8, 1);
  tex.needsUpdate = true;
  return tex;
}

interface StumpsRig {
  group: THREE.Group;
  poles: THREE.Mesh[];
  bails: THREE.Mesh[];
  baseX: number[];
}

function createStumpsRig(z: number): StumpsRig {
  const group = new THREE.Group();
  group.position.set(0, 0, z);

  const woodMat = new THREE.MeshStandardMaterial({
    color: '#F2E4C8',
    roughness: 0.45,
    metalness: 0.05,
  });
  const bandMat = new THREE.MeshStandardMaterial({
    color: '#DC2626',
    roughness: 0.4,
    metalness: 0.1,
  });

  const baseX = [-0.114, 0, 0.114];
  const poles: THREE.Mesh[] = [];
  const poleGeo = new THREE.CylinderGeometry(0.018, 0.02, 0.71, 10);
  const bandGeo = new THREE.CylinderGeometry(0.0195, 0.0195, 0.055, 10);

  for (let i = 0; i < 3; i++) {
    const pole = new THREE.Mesh(poleGeo, woodMat);
    pole.position.set(baseX[i], 0.355, 0);
    pole.castShadow = true;
    pole.receiveShadow = true;

    const band = new THREE.Mesh(bandGeo, bandMat);
    band.position.y = 0.18;
    pole.add(band);
    group.add(pole);
    poles.push(pole);
  }

  const bailGeo = new THREE.CylinderGeometry(0.011, 0.011, 0.105, 8);
  bailGeo.rotateZ(Math.PI / 2);
  const bails: THREE.Mesh[] = [];
  for (let i = 0; i < 2; i++) {
    const bail = new THREE.Mesh(bailGeo, woodMat);
    bail.position.set(i === 0 ? -0.057 : 0.057, 0.718, 0);
    bail.castShadow = true;
    group.add(bail);
    bails.push(bail);
  }

  return { group, poles, bails, baseX };
}

interface BowlerRig {
  root: THREE.Group;
  body: THREE.Group;
  jerseyMats: THREE.MeshStandardMaterial[];
  pantsMats: THREE.MeshStandardMaterial[];
  headGroup: THREE.Group;
  leftArmPivot: THREE.Group;
  rightArmPivot: THREE.Group;
  leftLegPivot: THREE.Group;
  rightLegPivot: THREE.Group;
  handBall: THREE.Mesh;
}

function createBowlerRig(ballTex: THREE.CanvasTexture): BowlerRig {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);

  const skinMat = new THREE.MeshStandardMaterial({ color: '#8C5B3E', roughness: 0.65 });
  const jerseyMat = new THREE.MeshStandardMaterial({ color: '#1E40AF', roughness: 0.55 });
  const pantsMat = new THREE.MeshStandardMaterial({ color: '#0F172A', roughness: 0.62 });
  const shoeMat = new THREE.MeshStandardMaterial({ color: '#F1F5F9', roughness: 0.45 });
  const hairMat = new THREE.MeshStandardMaterial({ color: '#1C1917', roughness: 0.85 });

  // Torso (centered above hips y=0.95..1.48)
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.54, 0.24), jerseyMat);
  torso.position.y = 1.22;
  torso.castShadow = true;
  body.add(torso);

  // Hips
  const hips = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.16, 0.22), pantsMat);
  hips.position.y = 0.90;
  hips.castShadow = true;
  body.add(hips);

  // Head + cap
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 1.56, 0);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.115, 14, 12), skinMat);
  head.position.y = 0.1;
  head.castShadow = true;
  headGroup.add(head);
  const hair = new THREE.Mesh(new THREE.SphereGeometry(0.12, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.55), hairMat);
  hair.position.y = 0.115;
  headGroup.add(hair);
  body.add(headGroup);

  // Arms pivoted at shoulders
  const armGeo = new THREE.CylinderGeometry(0.055, 0.044, 0.58, 10);
  armGeo.translate(0, -0.27, 0);

  const leftArmPivot = new THREE.Group();
  leftArmPivot.position.set(-0.27, 1.43, 0);
  const leftArm = new THREE.Mesh(armGeo, skinMat);
  leftArm.castShadow = true;
  const leftSleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.062, 0.22, 10), jerseyMat);
  leftSleeve.position.y = -0.08;
  leftArmPivot.add(leftArm, leftSleeve);
  body.add(leftArmPivot);

  const rightArmPivot = new THREE.Group();
  rightArmPivot.position.set(0.27, 1.43, 0);
  const rightArm = new THREE.Mesh(armGeo, skinMat);
  rightArm.castShadow = true;
  const rightSleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.062, 0.22, 10), jerseyMat);
  rightSleeve.position.y = -0.08;
  const handBall = new THREE.Mesh(
    new THREE.SphereGeometry(0.055, 14, 12),
    new THREE.MeshPhysicalMaterial({ map: ballTex, roughness: 0.25, clearcoat: 0.7 })
  );
  handBall.position.set(0, -0.57, 0.02);
  rightArmPivot.add(rightArm, rightSleeve, handBall);
  body.add(rightArmPivot);

  // Legs pivoted at hips
  const legGeo = new THREE.CylinderGeometry(0.082, 0.062, 0.84, 10);
  legGeo.translate(0, -0.42, 0);
  const shoeGeo = new THREE.BoxGeometry(0.11, 0.075, 0.24);

  const leftLegPivot = new THREE.Group();
  leftLegPivot.position.set(-0.11, 0.86, 0);
  const leftLeg = new THREE.Mesh(legGeo, pantsMat);
  leftLeg.castShadow = true;
  const leftShoe = new THREE.Mesh(shoeGeo, shoeMat);
  leftShoe.position.set(0, -0.82, 0.05);
  leftLegPivot.add(leftLeg, leftShoe);
  body.add(leftLegPivot);

  const rightLegPivot = new THREE.Group();
  rightLegPivot.position.set(0.11, 0.86, 0);
  const rightLeg = new THREE.Mesh(legGeo, pantsMat);
  rightLeg.castShadow = true;
  const rightShoe = new THREE.Mesh(shoeGeo, shoeMat);
  rightShoe.position.set(0, -0.82, 0.05);
  rightLegPivot.add(rightLeg, rightShoe);
  body.add(rightLegPivot);

  return {
    root,
    body,
    jerseyMats: [jerseyMat],
    pantsMats: [pantsMat],
    headGroup,
    leftArmPivot,
    rightArmPivot,
    leftLegPivot,
    rightLegPivot,
    handBall,
  };
}

interface UmpireRig {
  root: THREE.Group;
  leftArmPivot: THREE.Group;
  rightArmPivot: THREE.Group;
}

function createUmpireRig(): UmpireRig {
  const root = new THREE.Group();
  const coatMat = new THREE.MeshStandardMaterial({ color: '#F8FAFC', roughness: 0.55 });
  const pantMat = new THREE.MeshStandardMaterial({ color: '#1E293B', roughness: 0.65 });
  const skinMat = new THREE.MeshStandardMaterial({ color: '#9D6D50', roughness: 0.7 });
  const hatMat = new THREE.MeshStandardMaterial({ color: '#FFFFFF', roughness: 0.45 });

  // Legs
  const legGeo = new THREE.CylinderGeometry(0.078, 0.064, 0.84, 8);
  const legL = new THREE.Mesh(legGeo, pantMat);
  legL.position.set(-0.1, 0.42, 0);
  legL.castShadow = true;
  const legR = new THREE.Mesh(legGeo, pantMat);
  legR.position.set(0.1, 0.42, 0);
  legR.castShadow = true;
  root.add(legL, legR);

  // Coat
  const coat = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.62, 0.25), coatMat);
  coat.position.y = 1.14;
  coat.castShadow = true;
  root.add(coat);

  // Head + brimmed umpire hat
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.11, 12, 10), skinMat);
  head.position.y = 1.58;
  root.add(head);
  const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.022, 16), hatMat);
  brim.position.y = 1.67;
  const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.115, 0.09, 14), hatMat);
  crown.position.y = 1.72;
  root.add(brim, crown);

  // Arms
  const armGeo = new THREE.CylinderGeometry(0.056, 0.048, 0.56, 8);
  armGeo.translate(0, -0.26, 0);

  const leftArmPivot = new THREE.Group();
  leftArmPivot.position.set(-0.27, 1.38, 0);
  leftArmPivot.add(new THREE.Mesh(armGeo, coatMat));
  root.add(leftArmPivot);

  const rightArmPivot = new THREE.Group();
  rightArmPivot.position.set(0.27, 1.38, 0);
  const rightArm = new THREE.Mesh(armGeo, coatMat);
  const finger = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.018, 0.12, 6), skinMat);
  finger.position.set(0, -0.58, 0);
  rightArmPivot.add(rightArm, finger);
  root.add(rightArmPivot);

  return { root, leftArmPivot, rightArmPivot };
}

interface FielderActor {
  root: THREE.Group;
  jerseyMat: THREE.MeshStandardMaterial;
  pantsMat: THREE.MeshStandardMaterial;
  debugSprite: THREE.Sprite;
  debugCanvas: HTMLCanvasElement;
  debugTex: THREE.CanvasTexture;
  id: string;
  baseX: number;
  baseZ: number;
  side: 'OFF' | 'LEG' | 'STRAIGHT';
  legL: THREE.Mesh;
  legR: THREE.Mesh;
  name: string;
}

function drawFielderDebugLabel(
  canvas: HTMLCanvasElement,
  tex: THREE.CanvasTexture,
  id: string,
  name: string,
  x: number,
  z: number
) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = 'rgba(9, 15, 27, 0.88)';
  ctx.strokeStyle = '#38BDF8';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.roundRect(4, 4, canvas.width - 8, canvas.height - 8, 10);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#78FF06';
  ctx.font = 'bold 24px monospace';
  ctx.textAlign = 'center';
  ctx.fillText(`${id} ${name}`, canvas.width * 0.5, 34);
  ctx.fillStyle = '#E2E8F0';
  ctx.font = '20px monospace';
  ctx.fillText(`(${x.toFixed(0)},${z.toFixed(0)})`, canvas.width * 0.5, 62);
  tex.needsUpdate = true;
}

function createFielderActor(id: string, name: string): FielderActor {
  const root = new THREE.Group();
  const jerseyMat = new THREE.MeshStandardMaterial({
    color: '#1E40AF',
    emissive: '#1E40AF',
    emissiveIntensity: 0.22,
    roughness: 0.48,
  });
  const pantsMat = new THREE.MeshStandardMaterial({
    color: '#E2E8F0',
    roughness: 0.58,
  });
  const skinMat = new THREE.MeshStandardMaterial({ color: '#8C5B3E', roughness: 0.65 });
  const trimMat = new THREE.MeshStandardMaterial({ color: '#F8FAFC', roughness: 0.45 });

  // Ground shadow disc for crisp visual separation against turf & floodlight turf
  const shadowDisc = new THREE.Mesh(
    new THREE.CircleGeometry(0.46, 16),
    new THREE.MeshBasicMaterial({ color: '#060B14', transparent: true, opacity: 0.42, depthWrite: false })
  );
  shadowDisc.rotation.x = -Math.PI / 2;
  shadowDisc.position.y = 0.018;
  root.add(shadowDisc);

  const legGeo = new THREE.CylinderGeometry(0.082, 0.066, 0.84, 8);
  const legL = new THREE.Mesh(legGeo, pantsMat);
  legL.position.set(-0.105, 0.42, 0);
  legL.castShadow = true;
  const legR = new THREE.Mesh(legGeo, pantsMat);
  legR.position.set(0.105, 0.42, 0);
  legR.castShadow = true;
  root.add(legL, legR);

  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.58, 0.24), jerseyMat);
  torso.position.y = 1.12;
  torso.castShadow = true;
  root.add(torso);

  // Bright shoulder collar band so upper silhouette stands out clearly at 40m+
  const collar = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.09, 0.25), trimMat);
  collar.position.y = 1.37;
  root.add(collar);

  // Ready-stance arms for unmistakable human fielder silhouette
  const armGeo = new THREE.CylinderGeometry(0.052, 0.044, 0.48, 7);
  const armL = new THREE.Mesh(armGeo, jerseyMat);
  armL.position.set(-0.29, 1.12, 0.06);
  armL.rotation.z = 0.24;
  armL.rotation.x = -0.32;
  const armR = new THREE.Mesh(armGeo, jerseyMat);
  armR.position.set(0.29, 1.12, 0.06);
  armR.rotation.z = -0.24;
  armR.rotation.x = -0.32;
  root.add(armL, armR);

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.118, 10, 8), skinMat);
  head.position.y = 1.54;
  root.add(head);

  const cap = new THREE.Mesh(new THREE.SphereGeometry(0.125, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.55), jerseyMat);
  cap.position.y = 1.56;
  root.add(cap);

  const debugCanvas = document.createElement('canvas');
  debugCanvas.width = 256;
  debugCanvas.height = 76;
  const debugTex = new THREE.CanvasTexture(debugCanvas);
  debugTex.colorSpace = THREE.SRGBColorSpace;
  const debugSprite = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: debugTex, transparent: true, depthTest: false, fog: false })
  );
  debugSprite.position.set(0, 2.35, 0);
  debugSprite.scale.set(2.9, 0.86, 1);
  debugSprite.visible = false;
  root.add(debugSprite);

  return {
    root,
    jerseyMat,
    pantsMat,
    debugSprite,
    debugCanvas,
    debugTex,
    id,
    baseX: 0,
    baseZ: -20,
    side: 'STRAIGHT',
    legL,
    legR,
    name,
  };
}

function createFirstPersonBatRig(willowTex: THREE.CanvasTexture): {
  pivot: THREE.Group;
  gloveMat: THREE.MeshStandardMaterial;
} {
  const pivot = new THREE.Group();

  const gripMat = new THREE.MeshStandardMaterial({ color: '#111827', roughness: 0.85 });
  const bandMat = new THREE.MeshStandardMaterial({ color: '#78FF06', roughness: 0.4 });
  const bladeMat = new THREE.MeshStandardMaterial({
    map: willowTex,
    roughness: 0.36,
    metalness: 0.04,
  });
  const backMat = new THREE.MeshStandardMaterial({ color: '#DFC18B', roughness: 0.46 });
  const gloveMat = new THREE.MeshStandardMaterial({ color: '#F8FAFC', roughness: 0.45 });
  const padMat = new THREE.MeshStandardMaterial({ color: '#38BDF8', roughness: 0.4 });

  // Handle (origin = top hand pivot)
  const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.019, 0.30, 10), gripMat);
  handle.position.y = -0.09;
  pivot.add(handle);

  const gripRing = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.022, 10), bandMat);
  gripRing.position.y = -0.02;
  pivot.add(gripRing);

  // Blade (multi-material: willow front face + warm wood edges)
  const blade = new THREE.Mesh(
    new THREE.BoxGeometry(0.108, 0.56, 0.042),
    [backMat, backMat, backMat, backMat, bladeMat, backMat]
  );
  blade.position.set(0, -0.51, 0);
  blade.castShadow = true;
  pivot.add(blade);

  // Subtle curved spine ridge along back of blade
  const spine = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.52, 0.022), backMat);
  spine.position.set(0, -0.50, -0.025);
  pivot.add(spine);

  // Rounded athletic batting gloves (no blocky cubes!)
  const topGlove = new THREE.Mesh(new THREE.SphereGeometry(0.036, 12, 10), gloveMat);
  topGlove.scale.set(1.05, 0.95, 1.15);
  topGlove.position.set(0, -0.02, 0.01);
  const topCuff = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.029, 0.042, 10), padMat);
  topCuff.position.set(0, 0.028, 0.01);
  pivot.add(topGlove, topCuff);

  const botGlove = new THREE.Mesh(new THREE.SphereGeometry(0.034, 12, 10), gloveMat);
  botGlove.scale.set(1.05, 0.95, 1.15);
  botGlove.position.set(0, -0.145, 0.01);
  pivot.add(botGlove);

  // Subtle tapered shoulder bevel connecting handle to willow blade
  const shoulder = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.056, 0.06, 8), backMat);
  shoulder.position.set(0, -0.23, 0);
  pivot.add(shoulder);

  return { pivot, gloveMat };
}

interface StrikerBatterRig {
  root: THREE.Group;
  jerseyMat: THREE.MeshStandardMaterial;
  helmetMat: THREE.MeshStandardMaterial;
  batPivot: THREE.Group;
}

function createStrikerBatterRig(willowTex: THREE.CanvasTexture): StrikerBatterRig {
  const root = new THREE.Group();
  const jerseyMat = new THREE.MeshStandardMaterial({ color: '#1D4ED8', roughness: 0.52 });
  const helmetMat = new THREE.MeshStandardMaterial({ color: '#1E3A8A', roughness: 0.35, metalness: 0.25 });
  const padMat = new THREE.MeshStandardMaterial({ color: '#F8FAFC', roughness: 0.5 });
  const pantMat = new THREE.MeshStandardMaterial({ color: '#E2E8F0', roughness: 0.58 });
  const skinMat = new THREE.MeshStandardMaterial({ color: '#8C5B3E', roughness: 0.65 });
  const grilleMat = new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.4, metalness: 0.7 });
  const willowMat = new THREE.MeshStandardMaterial({ map: willowTex, roughness: 0.38 });
  const gripMat = new THREE.MeshStandardMaterial({ color: '#111827', roughness: 0.85 });

  const shadowDisc = new THREE.Mesh(
    new THREE.CircleGeometry(0.46, 16),
    new THREE.MeshBasicMaterial({ color: '#060B14', transparent: true, opacity: 0.42, depthWrite: false })
  );
  shadowDisc.rotation.x = -Math.PI / 2;
  shadowDisc.position.y = 0.018;
  root.add(shadowDisc);

  // Padded legs
  const legGeo = new THREE.CylinderGeometry(0.095, 0.082, 0.84, 10);
  const legL = new THREE.Mesh(legGeo, padMat);
  legL.position.set(-0.12, 0.42, 0);
  legL.castShadow = true;
  const legR = new THREE.Mesh(legGeo, padMat);
  legR.position.set(0.12, 0.42, 0);
  legR.castShadow = true;
  root.add(legL, legR);

  // Hips & torso (athletic batting crouch)
  const hips = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.16, 0.24), pantMat);
  hips.position.y = 0.88;
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.54, 0.24), jerseyMat);
  torso.position.set(0, 1.18, 0.04);
  torso.rotation.x = 0.14;
  torso.castShadow = true;
  root.add(hips, torso);

  // Helmet + face grille
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.115, 12, 10), skinMat);
  head.position.set(0, 1.54, 0.08);
  const helmet = new THREE.Mesh(
    new THREE.SphereGeometry(0.132, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.62),
    helmetMat
  );
  helmet.position.set(0, 1.55, 0.08);
  const grille = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.08, 0.06), grilleMat);
  grille.position.set(0, 1.49, 0.18);
  root.add(head, helmet, grille);

  // Arms & Gloves holding willow bat
  const armGeo = new THREE.CylinderGeometry(0.052, 0.044, 0.46, 8);
  const armL = new THREE.Mesh(armGeo, jerseyMat);
  armL.position.set(-0.24, 1.16, 0.14);
  armL.rotation.set(-0.55, 0, 0.28);
  const armR = new THREE.Mesh(armGeo, jerseyMat);
  armR.position.set(0.24, 1.16, 0.14);
  armR.rotation.set(-0.55, 0, -0.28);
  root.add(armL, armR);

  const batPivot = new THREE.Group();
  batPivot.position.set(0.18, 0.96, 0.24);
  const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.02, 0.28, 8), gripMat);
  handle.position.y = -0.10;
  const blade = new THREE.Mesh(new THREE.BoxGeometry(0.108, 0.56, 0.042), willowMat);
  blade.position.y = -0.50;
  blade.castShadow = true;
  batPivot.add(handle, blade);
  root.add(batPivot);

  return { root, jerseyMat, helmetMat, batPivot };
}

function drawBowlingOverlayTexture(
  canvas: HTMLCanvasElement,
  tex: THREE.CanvasTexture,
  batterHandedness: Handedness
) {
  const w = canvas.width;
  const h = canvas.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.clearRect(0, 0, w, h);

  // Canvas Y maps normZ 0.34 (top y=0, world SHORT -3.46m) -> 0.96 (bottom y=h, world YORKER +8.56m)
  const yForNormZ = (nz: number) => ((nz - 0.34) / (0.96 - 0.34)) * h;
  const bands: Array<{ z0: number; z1: number; label: string; fill: string; text: string }> = [
    { z0: 0.34, z1: 0.52, label: 'SHORT', fill: 'rgba(244, 63, 94, 0.20)', text: '#FFE4E6' },
    { z0: 0.52, z1: 0.74, label: 'GOOD', fill: 'rgba(56, 189, 248, 0.20)', text: '#E0F2FE' },
    { z0: 0.74, z1: 0.88, label: 'FULL', fill: 'rgba(120, 255, 6, 0.20)', text: '#ECFCCB' },
    { z0: 0.88, z1: 0.96, label: 'YORKER', fill: 'rgba(255, 194, 15, 0.28)', text: '#FEF9C3' },
  ];

  for (const b of bands) {
    const y0 = yForNormZ(b.z0);
    const y1 = yForNormZ(b.z1);
    ctx.fillStyle = b.fill;
    ctx.fillRect(0, y0, w, y1 - y0);

    ctx.strokeStyle = 'rgba(15, 23, 42, 0.42)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(8, y0);
    ctx.lineTo(w - 8, y0);
    ctx.stroke();

    // Rotate 180 deg so text reads upright from bowler-end camera looking +Z
    ctx.save();
    ctx.translate(w * 0.5, (y0 + y1) * 0.5);
    ctx.rotate(Math.PI);
    ctx.font = 'bold 30px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 6;
    ctx.strokeStyle = 'rgba(9, 15, 27, 0.72)';
    ctx.strokeText(b.label, 0, 0);
    ctx.fillStyle = b.text;
    ctx.fillText(b.label, 0, 0);
    ctx.restore();
  }

  // Subtle off/middle/leg seam lines (world +X = right half of canvas, -X = left half)
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.36)';
  ctx.setLineDash([12, 10]);
  ctx.lineWidth = 2.5;
  for (const frac of [0.34, 0.5, 0.66]) {
    ctx.beginPath();
    ctx.moveTo(w * frac, 0);
    ctx.lineTo(w * frac, h);
    ctx.stroke();
  }
  ctx.setLineDash([]);

  // OFF / LEG edge markers matched to striker handedness
  // RHB: +X (canvas right w*0.85, screen-left in Bowling POV) = OFF; -X (w*0.15) = LEG
  const offCanvasX = batterHandedness === 'RHB' ? w * 0.85 : w * 0.15;
  const legCanvasX = batterHandedness === 'RHB' ? w * 0.15 : w * 0.85;
  const drawSideTag = (cx: number, label: string, color: string) => {
    ctx.save();
    ctx.translate(cx, h * 0.48);
    ctx.rotate(Math.PI);
    ctx.font = 'bold 28px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 6;
    ctx.strokeStyle = 'rgba(9, 15, 27, 0.78)';
    ctx.strokeText(label, 0, 0);
    ctx.fillStyle = color;
    ctx.fillText(label, 0, 0);
    ctx.restore();
  };
  drawSideTag(offCanvasX, 'OFF', '#86EFAC');
  drawSideTag(legCanvasX, 'LEG', '#7DD3FC');

  tex.needsUpdate = true;
}

function createFloodlightTower(x: number, z: number, glowMat: THREE.MeshBasicMaterial): THREE.Group {
  const tower = new THREE.Group();
  tower.position.set(x, 0, z);
  tower.lookAt(0, 0, 0);

  const steelMat = new THREE.MeshStandardMaterial({
    color: '#64748B',
    metalness: 0.65,
    roughness: 0.42,
  });

  // Grounded tapered steel pylon
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.95, 34, 8), steelMat);
  pole.position.y = 17;
  tower.add(pole);

  // Headframe & crossbars
  const head = new THREE.Mesh(new THREE.BoxGeometry(9.2, 5.4, 1.0), steelMat);
  head.position.set(0, 35.2, 0.5);
  head.rotation.x = 0.25;
  tower.add(head);

  // Glowing LED bank facing center
  const panel = new THREE.Mesh(new THREE.PlaneGeometry(8.2, 4.4), glowMat);
  panel.position.set(0, 35.2, 1.15);
  panel.rotation.x = 0.25;
  tower.add(panel);

  return tower;
}

function sampleBallWorldPos(
  d: DeliverySpec,
  rawT: number,
  out: THREE.Vector3
): THREE.Vector3 {
  const releaseX = d.side === 'over' ? 0.56 : -0.56;
  const releaseZ = -9.45;
  const releaseY = 2.16;
  const targetZ = PITCH_HALF_LEN - 0.15;
  const bounceWorld = pitchNormToWorld(d.bounceX, d.bounceZ);
  const bounceZ = bounceWorld.z;
  const bounceX = bounceWorld.x;
  const bounceFrac = Math.max(0.24, Math.min(0.93, (bounceZ - releaseZ) / (targetZ - releaseZ)));

  const z = releaseZ + rawT * (targetZ - releaseZ);
  let x = releaseX;
  let y = releaseY;

  if (rawT <= bounceFrac) {
    const u = rawT / bounceFrac;
    x = releaseX * (1 - u) + bounceX * u + d.swingAmount * Math.sin(u * Math.PI * 0.5) * 0.52;
    y = Math.max(0.04, releaseY * (1 - u * u));
  } else {
    const u = Math.min(1.15, (rawT - bounceFrac) / Math.max(0.08, 1 - bounceFrac));
    x = bounceX + d.swingAmount * 0.52 + d.spinTurn * u * 0.65;
    const peak = Math.max(0.55, Math.min(1.55, 0.96 * d.bounceMult));
    y = Math.max(0.04, peak * Math.sin(Math.min(1, u * 0.92) * Math.PI * 0.86));
  }
  return out.set(x, y, z);
}

function sampleResultBallWorldPos(
  o: ShotOutcome,
  d: DeliverySpec | null,
  t: number,
  out: THREE.Vector3
): THREE.Vector3 {
  const impactX = d ? Math.max(-0.85, Math.min(0.85, d.bounceX * 0.72)) : 0;
  const impactZ = CREASE_Z - 0.25;
  const impactY = o.dismissal === 'BOWLED' ? 0.42 : 0.78;

  if (o.distanceM <= 2) {
    // Dot ball, bowled, wide, or wicketkeeper take
    const driftZ = o.dismissal === 'BOWLED' ? PITCH_HALF_LEN + t * 2.2 : impactZ + t * 4.2;
    const driftX = impactX + (o.isWide ? (d?.bounceX ?? 0.5) * 0.9 : 0);
    const driftY = o.dismissal === 'BOWLED' ? Math.max(0.05, 0.52 * (1 - t * 0.85)) : Math.max(0.06, 0.72 * (1 - t * 0.45));
    return out.set(driftX, driftY, driftZ);
  }

  const rad = (o.radarAngle * Math.PI) / 180;
  // angle 0 = straight down ground (-Z); +angle = off-side (+X) for RHB
  const maxR = o.isSix ? 72 : o.isFour ? 61.5 : Math.max(10, Math.min(56, o.radarDistFrac * 56));
  const endX = Math.sin(rad) * maxR;
  const endZ = CREASE_Z - Math.cos(rad) * maxR;

  const easedT = o.isSix || o.dismissal === 'CAUGHT' ? t : 1 - Math.pow(1 - t, 1.45);
  const x = impactX + (endX - impactX) * easedT;
  const z = impactZ + (endZ - impactZ) * easedT;

  let y = 0.04;
  if (o.isSix) {
    const peak = 11 + o.loftHeight * 12;
    y = Math.max(0.2, impactY * (1 - t) + Math.sin(t * Math.PI) * peak);
  } else if (o.dismissal === 'CAUGHT') {
    const peak = 4 + o.loftHeight * 10;
    y = Math.max(0.95, impactY * (1 - t) + Math.sin(t * Math.PI) * peak);
  } else if (o.loftHeight > 0.25) {
    // One or two bounces along the outfield
    const peak = 2.6 + o.loftHeight * 5.2;
    if (t < 0.62) {
      y = Math.max(0.04, impactY * (1 - t / 0.62) + Math.sin((t / 0.62) * Math.PI) * peak);
    } else {
      const b = (t - 0.62) / 0.38;
      y = Math.max(0.04, Math.abs(Math.sin(b * Math.PI * 1.4)) * peak * 0.26 * (1 - b * 0.5));
    }
  } else {
    y = Math.max(0.04, impactY * Math.max(0, 1 - t * 3.8));
  }

  return out.set(x, y, z);
}

export function createCricket3DScene(
  mountEl: HTMLElement,
  getState: () => RenderState,
  onWebGLUnavailable: () => void,
  povConfig: BattingPOVConfig = DEFAULT_BATTING_POV_CONFIG
): Cricket3DController {
  let disposed = false;
  let rafId = 0;
  let fenceTimer: ReturnType<typeof setTimeout> | null = null;
  let pauseTimer: ReturnType<typeof setTimeout> | null = null;
  let renderer: THREE.WebGLRenderer;

  try {
    renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      alpha: false,
    });
  } catch {
    onWebGLUnavailable();
    return { dispose: () => {}, resize: () => {} };
  }

  const gl = renderer.getContext();
  if (!gl) {
    renderer.dispose();
    onWebGLUnavailable();
    return { dispose: () => {}, resize: () => {} };
  }

  const isSoftwareGl = detectSoftwareGL(gl);
  const isMobileGpu =
    typeof navigator !== 'undefined' &&
    (/Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
      Math.min(window.innerWidth, window.innerHeight) < 768);
  if (isSoftwareGl) {
    // Recreate lightweight context if possible without MSAA
    renderer.setPixelRatio(1);
    renderer.shadowMap.enabled = false;
  } else {
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isMobileGpu ? 1.5 : 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  }

  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.02;

  const initW = Math.max(1, mountEl.clientWidth || window.innerWidth);
  const initH = Math.max(1, mountEl.clientHeight || window.innerHeight);
  renderer.setSize(initW, initH, false);
  renderer.domElement.style.width = '100%';
  renderer.domElement.style.height = '100%';
  renderer.domElement.style.display = 'block';
  mountEl.innerHTML = '';
  mountEl.appendChild(renderer.domElement);

  const handleContextLost = (e: Event) => {
    e.preventDefault();
    if (!disposed) onWebGLUnavailable();
  };
  renderer.domElement.addEventListener('webglcontextlost', handleContextLost, false);

  const maxAniso = isSoftwareGl ? 1 : Math.min(8, renderer.capabilities.getMaxAnisotropy());

  // Environment IBL (RoomEnvironment on every device, safely guarded for legacy mobile GPUs)
  const scene = new THREE.Scene();
  let envTarget: THREE.WebGLRenderTarget | null = null;
  try {
    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    envTarget = pmrem.fromScene(roomEnv, 0.04);
    roomEnv.dispose();
    pmrem.dispose();
    scene.environment = envTarget.texture;
  } catch {
    envTarget?.dispose();
    envTarget = null;
  }
  scene.fog = new THREE.FogExp2('#B8D4E8', 0.004);

  const bowlingPovConfig = DEFAULT_BOWLING_POV_CONFIG;
  const initState = getState();
  const aspect = initW / initH;
  const getTargetFov = (role: InningsRole, asp: number) => {
    if (role === 'bowling') {
      return asp < 0.8 ? bowlingPovConfig.fovPortrait : bowlingPovConfig.fovLandscape;
    }
    return asp < 0.8 ? povConfig.fovPortrait : povConfig.fovLandscape;
  };
  const camera = new THREE.PerspectiveCamera(
    getTargetFov(initState.role, aspect),
    aspect,
    povConfig.nearClip,
    povConfig.farClip
  );
  if (initState.role === 'bowling') {
    const sideSign = initState.bowlingSide === 'around' ? -1 : 1;
    camera.position.set(
      sideSign * bowlingPovConfig.eyeXOffset,
      bowlingPovConfig.eyeY,
      bowlingPovConfig.eyeZ
    );
    camera.lookAt(0, bowlingPovConfig.lookAtY, bowlingPovConfig.lookAtZ);
  } else {
    const initEyeX = initState.handedness === 'RHB' ? -povConfig.eyeXOffset : povConfig.eyeXOffset;
    camera.position.set(initEyeX, povConfig.eyeY, povConfig.eyeZ);
    camera.lookAt(0, 1.02, -7.0);
  }

  // Lights
  const hemiLight = new THREE.HemisphereLight('#A8D4FF', '#3E5D34', 1.15);
  scene.add(hemiLight);

  const sunLight = new THREE.DirectionalLight('#FFF4DE', 2.8);
  sunLight.position.set(24, 42, -18);
  if (!isSoftwareGl) {
    sunLight.castShadow = true;
    const shadowSize = isMobileGpu ? 512 : 1024;
    sunLight.shadow.mapSize.set(shadowSize, shadowSize);
    sunLight.shadow.camera.near = 2;
    sunLight.shadow.camera.far = 110;
    const d = 22;
    sunLight.shadow.camera.left = -d;
    sunLight.shadow.camera.right = d;
    sunLight.shadow.camera.top = d;
    sunLight.shadow.camera.bottom = -d;
    sunLight.shadow.bias = -0.0008;
  }
  scene.add(sunLight);

  const floodGlowMat = new THREE.MeshBasicMaterial({ color: '#FFF7E6' });
  const floodLightLeft = new THREE.PointLight('#FFF7E6', 0.4, 130, 0.8);
  floodLightLeft.position.set(-48, 34, -44);
  const floodLightRight = new THREE.PointLight('#FFF7E6', 0.4, 130, 0.8);
  floodLightRight.position.set(48, 34, -44);
  scene.add(floodLightLeft, floodLightRight);

  // Sky dome
  const skyGeo = new THREE.SphereGeometry(210, 24, 16);
  const skyMat = new THREE.MeshBasicMaterial({ side: THREE.BackSide, fog: false });
  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  scene.add(skyMesh);

  // Outfield turf (low envMapIntensity keeps emerald grass crisp instead of sky-washed grey)
  const outfieldMat = new THREE.MeshStandardMaterial({
    roughness: 0.96,
    metalness: 0.0,
    envMapIntensity: 0.22,
  });
  const outfield = new THREE.Mesh(new THREE.CircleGeometry(FIELD_RADIUS, 64), outfieldMat);
  outfield.rotation.x = -Math.PI / 2;
  outfield.receiveShadow = true;
  scene.add(outfield);

  // Boundary rope
  const rope = new THREE.Mesh(
    new THREE.TorusGeometry(ROPE_RADIUS, 0.14, 8, 96),
    new THREE.MeshStandardMaterial({ color: '#F1F5F9', roughness: 0.65 })
  );
  rope.rotation.x = Math.PI / 2;
  rope.position.y = 0.09;
  scene.add(rope);

  // Rolled clay pitch strip
  const pitchMat = new THREE.MeshStandardMaterial({
    roughness: 0.94,
    metalness: 0.0,
    envMapIntensity: 0.28,
  });
  const pitchMesh = new THREE.Mesh(new THREE.PlaneGeometry(3.05, 22.8), pitchMat);
  pitchMesh.rotation.x = -Math.PI / 2;
  pitchMesh.position.y = 0.012;
  pitchMesh.receiveShadow = true;
  scene.add(pitchMesh);

  // Stadium perimeter advertising boards
  const boardTex = createBoardTexture();
  const boardMesh = new THREE.Mesh(
    new THREE.CylinderGeometry(64.5, 64.5, 1.35, 64, 1, true),
    new THREE.MeshStandardMaterial({ map: boardTex, side: THREE.BackSide, roughness: 0.65 })
  );
  boardMesh.position.y = 0.68;
  scene.add(boardMesh);

  // Lowered open-sky stadium bowl so horizon & floodlights frame cleanly
  const crowdTex = createCrowdTexture();
  const lowerBowl = new THREE.Mesh(
    new THREE.CylinderGeometry(74, 65, 8.2, 64, 1, true),
    new THREE.MeshStandardMaterial({ map: crowdTex, side: THREE.BackSide, roughness: 0.9, envMapIntensity: 0.2 })
  );
  lowerBowl.position.y = 4.1;
  scene.add(lowerBowl);

  const midDeck = new THREE.Mesh(
    new THREE.CylinderGeometry(77, 74, 1.1, 64, 1, true),
    new THREE.MeshStandardMaterial({ color: '#0F172A', side: THREE.BackSide, roughness: 0.55 })
  );
  midDeck.position.y = 8.6;
  scene.add(midDeck);

  const upperBowl = new THREE.Mesh(
    new THREE.CylinderGeometry(86, 76, 7.6, 64, 1, true),
    new THREE.MeshStandardMaterial({ map: crowdTex, side: THREE.BackSide, roughness: 0.9, envMapIntensity: 0.2 })
  );
  upperBowl.position.y = 12.8;
  scene.add(upperBowl);

  // Slim cantilevered roof canopy ring
  const canopy = new THREE.Mesh(
    new THREE.RingGeometry(72, 90, 64),
    new THREE.MeshStandardMaterial({ color: '#1E293B', side: THREE.DoubleSide, roughness: 0.6, metalness: 0.25 })
  );
  canopy.rotation.x = Math.PI / 2;
  canopy.position.y = 17.0;
  scene.add(canopy);

  // White sightscreen behind bowler
  const sightGroup = new THREE.Group();
  sightGroup.position.set(0, 0, -56.5);
  const sightFrame = new THREE.Mesh(
    new THREE.BoxGeometry(11.4, 5.2, 0.5),
    new THREE.MeshStandardMaterial({ color: '#1E293B', roughness: 0.55 })
  );
  sightFrame.position.y = 2.6;
  const sightFace = new THREE.Mesh(
    new THREE.BoxGeometry(10.8, 4.7, 0.16),
    new THREE.MeshStandardMaterial({ color: '#F1F5F9', roughness: 0.65 })
  );
  sightFace.position.set(0, 2.65, 0.24);
  sightGroup.add(sightFrame, sightFace);
  scene.add(sightGroup);

  // 4 Floodlight towers grounded cleanly OUTSIDE the stadium canopy ring (r > 90m)
  const towerPositions: Array<[number, number]> = [
    [-70, -70],
    [70, -70],
    [-82, 42],
    [82, 42],
  ];
  for (const [tx, tz] of towerPositions) {
    scene.add(createFloodlightTower(tx, tz, floodGlowMat));
  }

  // Grounded Stumps at both ends
  const bowlerStumps = createStumpsRig(-PITCH_HALF_LEN);
  const strikerStumps = createStumpsRig(PITCH_HALF_LEN);
  scene.add(bowlerStumps.group, strikerStumps.group);

  // Textures shared across props
  const ballTex = createBallTexture();
  const willowTex = createWillowTexture();

  // Articulated Bowler + Umpire (offset left/right so neither occludes the other) + 9 Fielders
  const bowler = createBowlerRig(ballTex);
  bowler.root.position.set(0.65, 0, -16.5);
  scene.add(bowler.root);

  const umpire = createUmpireRig();
  umpire.root.position.set(-0.92, 0, -12.4);
  scene.add(umpire.root);

  const fielderActors: FielderActor[] = [];
  for (let i = 0; i < 9; i++) {
    const f = createFielderActor(`F${i + 1}`, `F${i + 1}`);
    scene.add(f.root);
    fielderActors.push(f);
  }

  // Active flight/result Cricket Ball + high-contrast visibility halo + dynamic shadow
  const ballTexHalo = createBallHaloTexture();
  const ballMesh = new THREE.Mesh(
    new THREE.SphereGeometry(0.095, 20, 16),
    new THREE.MeshPhysicalMaterial({
      map: ballTex,
      emissive: '#E11D2E',
      emissiveIntensity: 0.36,
      roughness: 0.22,
      metalness: 0.04,
      clearcoat: 0.78,
      clearcoatRoughness: 0.2,
    })
  );
  ballMesh.castShadow = !isSoftwareGl;
  ballMesh.visible = false;
  scene.add(ballMesh);

  const ballHalo = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: ballTexHalo,
      transparent: true,
      opacity: 0.56,
      depthWrite: false,
      fog: false,
    })
  );
  ballHalo.visible = false;
  scene.add(ballHalo);

  const ballShadow = new THREE.Mesh(
    new THREE.CircleGeometry(0.14, 16),
    new THREE.MeshBasicMaterial({ color: '#090F1B', transparent: true, opacity: 0.48, depthWrite: false })
  );
  ballShadow.rotation.x = -Math.PI / 2;
  ballShadow.position.y = 0.022;
  ballShadow.visible = false;
  scene.add(ballShadow);

  // Pitch Bounce Ring (high-visibility glowing cyan/lime marker synced to delivery bounceX/bounceZ)
  const bounceRingOuter = new THREE.Mesh(
    new THREE.RingGeometry(0.20, 0.38, 32),
    new THREE.MeshBasicMaterial({
      color: '#38BDF8',
      transparent: true,
      opacity: 0.96,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
  );
  bounceRingOuter.rotation.x = -Math.PI / 2;
  bounceRingOuter.position.y = 0.03;
  bounceRingOuter.visible = false;
  scene.add(bounceRingOuter);

  const bounceRingCore = new THREE.Mesh(
    new THREE.CircleGeometry(0.12, 24),
    new THREE.MeshBasicMaterial({
      color: '#78FF06',
      transparent: true,
      opacity: 0.88,
      depthWrite: false,
    })
  );
  bounceRingCore.rotation.x = -Math.PI / 2;
  bounceRingCore.position.y = 0.032;
  bounceRingCore.visible = false;
  scene.add(bounceRingCore);

  // Hawkeye flight trail (pre-allocated Float32Array)
  const trailPositions = new Float32Array(TRAIL_MAX_POINTS * 3);
  const trailGeo = new THREE.BufferGeometry();
  trailGeo.setAttribute('position', new THREE.BufferAttribute(trailPositions, 3));
  trailGeo.setDrawRange(0, 0);
  const trailMat = new THREE.LineBasicMaterial({
    color: '#38BDF8',
    transparent: true,
    opacity: 0.92,
  });
  const trailLine = new THREE.Line(trailGeo, trailMat);
  scene.add(trailLine);

  // First-person 3D English willow bat + batting gloves (Batting POV)
  const batRig = createFirstPersonBatRig(willowTex);
  scene.add(batRig.pivot);

  // Opponent Striker 3D Batter actor (Bowling POV only, hidden in Batting POV)
  const strikerActor = createStrikerBatterRig(willowTex);
  strikerActor.root.visible = false;
  scene.add(strikerActor.root);

  // 3D Pitch Target Zone Overlay + Target/Hover Reticles (Bowling POV aiming on physical 3D pitch)
  const bowlingOverlayCanvas = document.createElement('canvas');
  bowlingOverlayCanvas.width = 512;
  bowlingOverlayCanvas.height = 1024;
  const bowlingOverlayTex = new THREE.CanvasTexture(bowlingOverlayCanvas);
  bowlingOverlayTex.colorSpace = THREE.SRGBColorSpace;
  bowlingOverlayTex.anisotropy = maxAniso;

  const zoneStartWorld = pitchNormToWorld(-0.94, 0.34);
  const zoneEndWorld = pitchNormToWorld(0.94, 0.96);
  const zoneWidth = zoneEndWorld.x - zoneStartWorld.x;
  const zoneLength = zoneEndWorld.z - zoneStartWorld.z;
  const zoneCenterZ = (zoneStartWorld.z + zoneEndWorld.z) * 0.5;

  const bowlingZonesPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(zoneWidth, zoneLength),
    new THREE.MeshBasicMaterial({
      map: bowlingOverlayTex,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    })
  );
  bowlingZonesPlane.rotation.x = -Math.PI / 2;
  bowlingZonesPlane.position.set(0, 0.020, zoneCenterZ);
  bowlingZonesPlane.visible = false;
  scene.add(bowlingZonesPlane);

  const targetReticleGroup = new THREE.Group();
  const targetOuterRing = new THREE.Mesh(
    new THREE.RingGeometry(0.19, 0.28, 32),
    new THREE.MeshBasicMaterial({
      color: '#78FF06',
      transparent: true,
      opacity: 0.95,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
  );
  targetOuterRing.rotation.x = -Math.PI / 2;
  const targetInnerDot = new THREE.Mesh(
    new THREE.CircleGeometry(0.085, 20),
    new THREE.MeshBasicMaterial({
      color: '#FFC20F',
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
    })
  );
  targetInnerDot.rotation.x = -Math.PI / 2;
  targetInnerDot.position.y = 0.002;
  targetReticleGroup.add(targetOuterRing, targetInnerDot);
  targetReticleGroup.position.y = 0.024;
  targetReticleGroup.visible = false;
  scene.add(targetReticleGroup);

  const hoverReticle = new THREE.Mesh(
    new THREE.RingGeometry(0.16, 0.22, 24),
    new THREE.MeshBasicMaterial({
      color: '#FFFFFF',
      transparent: true,
      opacity: 0.48,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
  );
  hoverReticle.rotation.x = -Math.PI / 2;
  hoverReticle.position.y = 0.023;
  hoverReticle.visible = false;
  scene.add(hoverReticle);

  // Cached stadium / team / field state to avoid re-building textures unnecessarily
  let appliedStadiumId: string | null = null;
  let appliedFieldPreset: FieldPresetId | null = null;
  let appliedBatterHandedness: Handedness | null = null;
  let appliedFieldRole: InningsRole | null = null;
  let appliedBowlingOverlayHandedness: Handedness | null = null;
  let appliedFieldingPrimary = '';
  let appliedFieldingSecondary = '';
  let appliedBattingPrimary = '';
  let appliedBattingSecondary = '';
  let activeSkyTex: THREE.CanvasTexture | null = null;
  let activeOutfieldTex: THREE.CanvasTexture | null = null;
  let activePitchTex: THREE.CanvasTexture | null = null;

  const applyStadium = (stadiumId: RenderState['stadiumId']) => {
    if (appliedStadiumId === stadiumId) return;
    appliedStadiumId = stadiumId;
    const stadium = getStadium(stadiumId);
    const pal = getTonePalette(stadium.ambientTone);

    activeSkyTex?.dispose();
    activeOutfieldTex?.dispose();
    activePitchTex?.dispose();

    activeSkyTex = createSkyTexture(pal);
    activeOutfieldTex = createOutfieldTexture(stadium.outfieldTint, maxAniso);
    activePitchTex = createPitchTexture(stadium.pitchBase, stadium.pitchShade, maxAniso);

    skyMat.map = activeSkyTex;
    skyMat.needsUpdate = true;
    outfieldMat.map = activeOutfieldTex;
    outfieldMat.needsUpdate = true;
    pitchMat.map = activePitchTex;
    pitchMat.needsUpdate = true;

    scene.fog = new THREE.FogExp2(pal.fog, pal.fogDensity);
    scene.environmentIntensity = pal.envIntensity;

    hemiLight.color.set(pal.hemiSky);
    hemiLight.groundColor.set(pal.hemiGround);
    hemiLight.intensity = pal.hemiIntensity + pal.ambientBoost;

    sunLight.color.set(pal.sunColor);
    sunLight.intensity = pal.sunIntensity;
    sunLight.position.set(pal.sunPos[0], pal.sunPos[1], pal.sunPos[2]);

    floodLightLeft.color.set(pal.floodlightColor);
    floodLightRight.color.set(pal.floodlightColor);
    floodLightLeft.intensity = pal.floodlightIntensity;
    floodLightRight.intensity = pal.floodlightIntensity;
    floodGlowMat.color.set(pal.floodlightColor);

    renderer.toneMappingExposure = pal.exposure;
  };

  const applyTeamAndField = (state: RenderState) => {
    const fieldingTeam = state.role === 'batting' ? state.opponentTeam : state.playerTeam;
    const battingTeam = state.role === 'batting' ? state.playerTeam : state.opponentTeam;
    const activeBatterHandedness =
      state.role === 'batting' ? state.handedness : state.opponentHandedness;

    if (
      fieldingTeam.primary !== appliedFieldingPrimary ||
      fieldingTeam.secondary !== appliedFieldingSecondary
    ) {
      appliedFieldingPrimary = fieldingTeam.primary;
      appliedFieldingSecondary = fieldingTeam.secondary;
      bowler.jerseyMats[0].color.set(appliedFieldingPrimary);
      bowler.pantsMats[0].color.set(appliedFieldingSecondary);
      for (const f of fielderActors) {
        f.jerseyMat.color.set(appliedFieldingPrimary);
        f.jerseyMat.emissive.set(appliedFieldingPrimary);
        f.jerseyMat.emissiveIntensity = 0.24;
        // Keep light crisp trousers on fielders so distant players contrast clearly against grass & dark boards
        f.pantsMat.color.set('#E2E8F0');
      }
    }

    if (
      battingTeam.primary !== appliedBattingPrimary ||
      battingTeam.secondary !== appliedBattingSecondary
    ) {
      appliedBattingPrimary = battingTeam.primary;
      appliedBattingSecondary = battingTeam.secondary;
      batRig.gloveMat.color.set('#F8FAFC');
      strikerActor.jerseyMat.color.set(appliedBattingPrimary);
      strikerActor.helmetMat.color.set(appliedBattingPrimary);
    }

    if (state.role === 'bowling' && appliedBowlingOverlayHandedness !== state.opponentHandedness) {
      appliedBowlingOverlayHandedness = state.opponentHandedness;
      drawBowlingOverlayTexture(bowlingOverlayCanvas, bowlingOverlayTex, state.opponentHandedness);
    }

    if (
      appliedFieldPreset !== state.fieldPreset ||
      appliedBatterHandedness !== activeBatterHandedness ||
      appliedFieldRole !== state.role
    ) {
      appliedFieldPreset = state.fieldPreset;
      appliedBatterHandedness = activeBatterHandedness;
      appliedFieldRole = state.role;
      const shared = buildSharedFieldState({
        fieldPreset: state.fieldPreset,
        handedness: activeBatterHandedness,
        role: state.role,
        phase: state.phase,
      });
      for (let i = 0; i < fielderActors.length; i++) {
        const f = fielderActors[i];
        const sf = shared.fielders[i];
        if (!sf) {
          f.root.visible = false;
          continue;
        }
        f.root.visible = true;
        f.id = sf.id;
        f.name = sf.name;
        f.side = sf.side;
        f.baseX = sf.worldX;
        f.baseZ = sf.worldZ;
        f.root.position.set(f.baseX, 0, f.baseZ);
        f.root.lookAt(0, 0, CREASE_Z);
        drawFielderDebugLabel(f.debugCanvas, f.debugTex, sf.id, sf.name, sf.worldX, sf.worldZ);
      }
    }
  };

  // Pre-allocated math helpers (zero GC inside render loop)
  const tmpBallPos = new THREE.Vector3();
  const tmpCamTargetPos = new THREE.Vector3();
  const tmpCamTargetLook = new THREE.Vector3();
  const curLookAt = new THREE.Vector3(
    0,
    initState.role === 'bowling' ? bowlingPovConfig.lookAtY : 1.02,
    initState.role === 'bowling' ? bowlingPovConfig.lookAtZ : -7.0
  );
  let activeCamRole: InningsRole = initState.role;
  const trailTmp = new THREE.Vector3();
  let lastFrameMs = performance.now();

  const updateStumps = (broken: boolean, progress: number) => {
    for (let i = 0; i < 3; i++) {
      const pole = strikerStumps.poles[i];
      if (!broken) {
        pole.position.set(strikerStumps.baseX[i], 0.355, 0);
        pole.rotation.set(0, 0, 0);
      } else {
        const t = Math.min(1, progress * 1.4);
        const splay = (i - 1) * 0.42 + (i === 1 ? 0.14 : 0);
        pole.position.set(strikerStumps.baseX[i] + splay * t, 0.355 * (1 - t * 0.72), t * (0.95 + i * 0.25));
        pole.rotation.set(-t * (1.28 + i * 0.12), 0, splay * t * 0.9);
      }
    }
    for (let i = 0; i < 2; i++) {
      const bail = strikerStumps.bails[i];
      if (!broken) {
        bail.position.set(i === 0 ? -0.057 : 0.057, 0.718, 0);
        bail.rotation.set(0, 0, 0);
      } else {
        const t = Math.min(1, progress * 1.8);
        const dir = i === 0 ? -1 : 1;
        const arcY = Math.max(0.02, 0.72 + Math.sin(t * Math.PI) * 0.65 - t * 0.7);
        bail.position.set(dir * (0.18 + t * 1.35), arcY, t * (1.45 + i * 0.35));
        bail.rotation.set(t * 7.5, dir * t * 5.2, dir * t * 4.8);
      }
    }
  };

  const updateBowler = (state: RenderState, nowS: number) => {
    const activeSide = state.delivery?.side ?? state.bowlingSide;
    const sideX = activeSide === 'around' ? -0.64 : 0.64;
    const startZ = state.role === 'bowling' ? -14.2 : -17.5;
    const isRunup = state.phase === 'runup' || state.phase === 'bowling_release';
    if (isRunup) {
      const p =
        state.phase === 'bowling_release'
          ? Math.min(1, Math.max(0, state.bowlingRunupProgress ?? 0))
          : state.phaseProgress;
      const z = startZ + p * (-9.5 - startZ); // reaches -9.5 at release
      const stride = Math.sin(p * Math.PI * 10);
      const bob = Math.abs(stride) * 0.14;
      bowler.root.position.set(sideX, bob, z);
      bowler.root.rotation.y = 0;
      bowler.leftLegPivot.rotation.x = stride * 0.75;
      bowler.rightLegPivot.rotation.x = -stride * 0.75;
      bowler.leftArmPivot.rotation.x = -stride * 0.62;
      if (p < 0.74) {
        bowler.rightArmPivot.rotation.x = stride * 0.55;
      } else {
        // Gather -> high-arm whip coil approaching release
        const u = (p - 0.74) / 0.26;
        bowler.rightArmPivot.rotation.x = THREE.MathUtils.lerp(0.4, -Math.PI * 1.15, u);
        bowler.leftArmPivot.rotation.x = THREE.MathUtils.lerp(bowler.leftArmPivot.rotation.x, -1.65, u);
      }
      bowler.handBall.visible = true;
      bowler.body.rotation.x = 0.08 + p * 0.06;
    } else if (state.phase === 'flight') {
      // Smooth follow-through stride after releasing ball
      const p = Math.min(1, state.phaseProgress);
      bowler.root.position.set(sideX - p * 0.24, Math.max(0, 0.12 * (1 - p * 2.5)), -9.5 + p * 1.85);
      bowler.rightArmPivot.rotation.x = -Math.PI * 1.15 - p * 1.9;
      bowler.leftArmPivot.rotation.x = -1.65 + p * 1.3;
      bowler.leftLegPivot.rotation.x = -0.35 + p * 0.7;
      bowler.rightLegPivot.rotation.x = 0.45 - p * 0.8;
      bowler.body.rotation.x = 0.18 * (1 - p * 0.5);
      bowler.handBall.visible = false;
    } else {
      // Ready stance breathing idle
      const idle = Math.sin(nowS * 2.2) * 0.03;
      bowler.root.position.set(sideX, 0, state.role === 'bowling' ? -14.0 : -16.8);
      bowler.body.rotation.x = idle;
      bowler.leftArmPivot.rotation.x = idle * 2;
      bowler.rightArmPivot.rotation.x = 0.15 + idle;
      bowler.leftLegPivot.rotation.x = 0;
      bowler.rightLegPivot.rotation.x = 0;
      bowler.handBall.visible = true;
    }
  };

  const updateStrikerBatter = (state: RenderState, nowS: number) => {
    if (state.role !== 'bowling') {
      strikerActor.root.visible = false;
      return;
    }
    strikerActor.root.visible = true;
    // Mirror stance X by opponent handedness: RHB stands leg-side (-X), LHB stands (+X)
    const mirror = state.opponentHandedness === 'RHB' ? 1 : -1;
    strikerActor.root.position.set(-0.34 * mirror, 0, CREASE_Z - 0.10);
    strikerActor.root.rotation.y = Math.PI;

    const sw = state.phase === 'result' ? Math.min(1, Math.max(0, state.swingAnimProgress)) : 0;
    if (sw > 0.01) {
      const arc = Math.sin(sw * Math.PI);
      strikerActor.batPivot.rotation.set(-0.55 - arc * 1.45, mirror * 0.45 * arc, mirror * -0.35);
      strikerActor.batPivot.position.set(0.18 * mirror, 0.96 + arc * 0.16, 0.24 + arc * 0.14);
    } else {
      const tap = Math.sin(nowS * 3.1) * 0.025;
      strikerActor.batPivot.rotation.set(0.18 + tap, mirror * 0.22, mirror * -0.15);
      strikerActor.batPivot.position.set(0.18 * mirror, 0.94, 0.24);
    }
  };

  const updateUmpire = (signal: UmpireSignal, anim: number, nowS: number) => {
    const raise = Math.min(1, Math.max(0, anim));
    let lZ = 0.08;
    let rZ = -0.08;
    let rX = 0;

    if (signal === 'six') {
      lZ = THREE.MathUtils.lerp(0.08, -Math.PI + 0.12, raise);
      rZ = THREE.MathUtils.lerp(-0.08, Math.PI - 0.12, raise);
    } else if (signal === 'four') {
      rZ = THREE.MathUtils.lerp(-0.08, Math.PI / 2, raise);
      rX = Math.sin(nowS * 12) * 0.55 * raise;
    } else if (signal === 'out') {
      rZ = THREE.MathUtils.lerp(-0.08, Math.PI - 0.08, raise);
    } else if (signal === 'wide') {
      lZ = THREE.MathUtils.lerp(0.08, -Math.PI / 2, raise);
      rZ = THREE.MathUtils.lerp(-0.08, Math.PI / 2, raise);
    } else if (signal === 'noball') {
      rZ = THREE.MathUtils.lerp(-0.08, Math.PI / 2, raise);
    }

    umpire.leftArmPivot.rotation.z = lZ;
    umpire.rightArmPivot.rotation.z = rZ;
    umpire.rightArmPivot.rotation.x = rX;
  };

  const updateFielders = (state: RenderState, ballActive: boolean, ballPos: THREE.Vector3, nowS: number) => {
    const isChase = state.phase === 'result' && Boolean(state.outcome && state.outcome.distanceM > 4);
    let nearestIdx = -1;
    let nearestDistSq = Infinity;

    if (isChase && ballActive) {
      for (let i = 0; i < fielderActors.length; i++) {
        const f = fielderActors[i];
        if (!f.root.visible) continue;
        const dx = f.baseX - ballPos.x;
        const dz = f.baseZ - ballPos.z;
        const dSq = dx * dx + dz * dz;
        if (dSq < nearestDistSq) {
          nearestDistSq = dSq;
          nearestIdx = i;
        }
      }
    }

    const showDebugLabels = Boolean(state.showFieldDebug);
    for (let i = 0; i < fielderActors.length; i++) {
      const f = fielderActors[i];
      if (!f.root.visible) continue;
      f.debugSprite.visible = showDebugLabels;

      if (isChase && i === nearestIdx && ballActive) {
        const chaseFrac = Math.min(0.82, state.phaseProgress * 0.92);
        const fx = THREE.MathUtils.lerp(f.baseX, ballPos.x, chaseFrac);
        const fz = THREE.MathUtils.lerp(f.baseZ, ballPos.z, chaseFrac);
        const stride = Math.sin(nowS * 16) * 0.52;
        f.root.position.set(fx, Math.abs(stride) * 0.08, fz);
        f.root.lookAt(ballPos.x, 0, ballPos.z);
        f.legL.rotation.x = stride;
        f.legR.rotation.x = -stride;
      } else {
        f.root.position.set(f.baseX, 0, f.baseZ);
        f.root.lookAt(0, 0, CREASE_Z);
        f.legL.rotation.x = 0;
        f.legR.rotation.x = 0;
      }

      // Modest distance-compensated scaling keeps distant boundary fielders legible on portrait mobile
      const camDist = camera.position.distanceTo(f.root.position);
      const readScale = THREE.MathUtils.clamp(1.0 + Math.max(0, camDist - 16) * 0.0105, 1.0, 1.42);
      f.root.scale.setScalar(readScale);
    }
  };

  const updateBat = (
    handedness: Handedness,
    zone: ShotZone | null,
    lofted: boolean,
    swingProgress: number,
    nowS: number
  ) => {
    const m = handedness === 'RHB' ? 1 : -1;
    // Sleek resting stance tucked at the lower edge showing willow blade face without blocking pitch bounce/contact
    const baseX = m * povConfig.batAnchorX;
    const baseY = povConfig.batAnchorY + Math.sin(nowS * 2.5) * 0.01;
    const baseZ = povConfig.batAnchorZ;

    if (swingProgress <= 0.001 || !zone) {
      batRig.pivot.position.set(baseX, baseY, baseZ);
      batRig.pivot.rotation.set(0.18, m * -0.45, m * 0.16);
      batRig.pivot.scale.setScalar(povConfig.batIdleScale);
      return;
    }
    batRig.pivot.scale.setScalar(1.0);

    const s = Math.sin(Math.min(1, swingProgress) * Math.PI);
    const sweep = Math.min(1, swingProgress * 1.15);

    let endX = -m * 0.14;
    let endY = 1.24;
    let endZ = 9.75;
    let rotX = lofted ? -1.45 : -0.95;
    let rotY = m * 0.35;
    let rotZ = -m * 0.45;

    if (zone === 'front_off') {
      endX = m * 0.24;
      endZ = 9.55;
      rotY = m * -0.68;
      rotZ = m * 0.42;
      rotX = lofted ? -1.6 : -1.05;
    } else if (zone === 'front_leg') {
      endX = -m * 0.42;
      endZ = 9.65;
      rotY = m * 0.88;
      rotZ = -m * 0.92;
      rotX = lofted ? -1.3 : -0.65;
    } else if (zone === 'back_off') {
      endX = m * 0.38;
      endY = 1.26;
      endZ = 10.05;
      rotY = m * -1.05;
      rotZ = m * 0.85;
      rotX = -0.35;
    } else if (zone === 'back_leg') {
      endX = -m * 0.44;
      endY = 1.38;
      endZ = 10.08;
      rotY = m * 1.22;
      rotZ = -m * 1.28;
      rotX = -0.25;
    } else if (zone === 'back_middle') {
      endX = -m * 0.08;
      endY = 1.32;
      endZ = 9.95;
      rotX = lofted ? -1.25 : -0.68;
    }

    batRig.pivot.position.set(
      THREE.MathUtils.lerp(baseX, endX, sweep),
      THREE.MathUtils.lerp(baseY, endY, s),
      THREE.MathUtils.lerp(baseZ, endZ, sweep)
    );
    batRig.pivot.rotation.set(
      THREE.MathUtils.lerp(0.55, rotX, sweep),
      THREE.MathUtils.lerp(m * -0.35, rotY, sweep),
      THREE.MathUtils.lerp(m * 0.24, rotZ, sweep)
    );
  };

  const renderTick = () => {
    if (disposed) return;

    const nowMs = performance.now();
    const dt = Math.min(0.05, Math.max(0.001, (nowMs - lastFrameMs) / 1000));
    lastFrameMs = nowMs;
    const nowS = nowMs * 0.001;

    const state = getState();
    applyStadium(state.stadiumId);
    applyTeamAndField(state);

    // Bounce ring marker synced precisely with delivery bounceX/bounceZ
    const showRing =
      state.showBounceRing &&
      state.delivery !== null &&
      (state.phase === 'runup' || state.phase === 'flight');
    if (showRing && state.delivery) {
      const bounceWorld = pitchNormToWorld(state.delivery.bounceX, state.delivery.bounceZ);
      bounceRingOuter.visible = true;
      bounceRingCore.visible = true;
      bounceRingOuter.position.set(bounceWorld.x, 0.03, bounceWorld.z);
      bounceRingCore.position.set(bounceWorld.x, 0.034, bounceWorld.z);
      const pulse = 1 + Math.sin(nowS * 8) * 0.16;
      bounceRingOuter.scale.set(pulse, pulse, 1);
      (bounceRingOuter.material as THREE.MeshBasicMaterial).color.set(
        state.delivery.color || '#38BDF8'
      );
    } else {
      bounceRingOuter.visible = false;
      bounceRingCore.visible = false;
    }

    // 3D Bowling Target Zones + Target/Hover Reticles (only in bowling_target)
    const showBowlingTarget = state.role === 'bowling' && state.phase === 'bowling_target';
    bowlingZonesPlane.visible = showBowlingTarget;
    if (showBowlingTarget) {
      const tgtWorld = pitchNormToWorld(state.targetX, state.targetZ);
      targetReticleGroup.visible = true;
      targetReticleGroup.position.set(tgtWorld.x, 0.024, tgtWorld.z);
      const tp = 1 + Math.sin(nowS * 5.2) * 0.1;
      targetOuterRing.scale.set(tp, tp, 1);

      if (state.hoverX !== null && state.hoverZ !== null) {
        const hvWorld = pitchNormToWorld(state.hoverX, state.hoverZ);
        hoverReticle.visible = true;
        hoverReticle.position.set(hvWorld.x, 0.023, hvWorld.z);
      } else {
        hoverReticle.visible = false;
      }
    } else {
      targetReticleGroup.visible = false;
      hoverReticle.visible = false;
    }

    // Ball + Distance-Compensated Halo + Trail
    let ballActive = false;
    if (state.phase === 'flight' && state.delivery) {
      ballActive = true;
      sampleBallWorldPos(state.delivery, state.phaseProgress, tmpBallPos);
      const distCam = camera.position.distanceTo(tmpBallPos);
      const visScale = THREE.MathUtils.clamp(0.95 + (distCam - 3.5) / 20, 0.95, 1.95);
      ballMesh.visible = true;
      ballMesh.position.copy(tmpBallPos);
      ballMesh.scale.setScalar(visScale);
      ballMesh.rotation.x += dt * 38;
      ballMesh.rotation.z += dt * (state.delivery.spinTurn * 18);

      ballHalo.visible = true;
      ballHalo.position.copy(tmpBallPos);
      ballHalo.scale.setScalar(visScale * 0.44);

      ballShadow.visible = true;
      ballShadow.position.set(tmpBallPos.x, 0.022, tmpBallPos.z);
      const shScale = Math.max(0.65, 1.45 - tmpBallPos.y * 0.35);
      ballShadow.scale.set(shScale, shScale, 1);
      (ballShadow.material as THREE.MeshBasicMaterial).opacity = Math.max(
        0.2,
        0.52 - tmpBallPos.y * 0.14
      );

      // Hawkeye flight ribbon
      const count = Math.max(2, Math.floor(state.phaseProgress * TRAIL_MAX_POINTS));
      for (let i = 0; i < count; i++) {
        const tt = (i / Math.max(1, count - 1)) * state.phaseProgress;
        sampleBallWorldPos(state.delivery, tt, trailTmp);
        trailPositions[i * 3] = trailTmp.x;
        trailPositions[i * 3 + 1] = trailTmp.y;
        trailPositions[i * 3 + 2] = trailTmp.z;
      }
      trailGeo.attributes.position.needsUpdate = true;
      trailGeo.setDrawRange(0, count);
      trailMat.color.set(state.delivery.color || '#38BDF8');
      trailLine.visible = true;
    } else if (state.phase === 'result' && state.outcome) {
      ballActive = true;
      sampleResultBallWorldPos(state.outcome, state.delivery, state.phaseProgress, tmpBallPos);
      const distCam = camera.position.distanceTo(tmpBallPos);
      const visScale = THREE.MathUtils.clamp(0.95 + (distCam - 4) / 26, 0.95, 2.2);
      ballMesh.visible = true;
      ballMesh.position.copy(tmpBallPos);
      ballMesh.scale.setScalar(visScale);
      ballMesh.rotation.x -= dt * 28;

      ballHalo.visible = true;
      ballHalo.position.copy(tmpBallPos);
      ballHalo.scale.setScalar(visScale * 0.38);

      ballShadow.visible = true;
      ballShadow.position.set(tmpBallPos.x, 0.022, tmpBallPos.z);
      const shScale = Math.max(0.45, 1.35 - tmpBallPos.y * 0.06);
      ballShadow.scale.set(shScale, shScale, 1);
      (ballShadow.material as THREE.MeshBasicMaterial).opacity = Math.max(
        0.12,
        0.46 - tmpBallPos.y * 0.03
      );

      if (state.outcome.distanceM > 4) {
        const count = Math.max(2, Math.floor(state.phaseProgress * TRAIL_MAX_POINTS));
        for (let i = 0; i < count; i++) {
          const tt = (i / Math.max(1, count - 1)) * state.phaseProgress;
          sampleResultBallWorldPos(state.outcome, state.delivery, tt, trailTmp);
          trailPositions[i * 3] = trailTmp.x;
          trailPositions[i * 3 + 1] = trailTmp.y;
          trailPositions[i * 3 + 2] = trailTmp.z;
        }
        trailGeo.attributes.position.needsUpdate = true;
        trailGeo.setDrawRange(0, count);
        trailMat.color.set(
          state.outcome.isSix ? '#FFC20F' : state.outcome.isFour ? '#78FF06' : '#38BDF8'
        );
        trailLine.visible = true;
      } else {
        trailLine.visible = false;
      }
    } else {
      ballMesh.visible = false;
      ballHalo.visible = false;
      ballShadow.visible = false;
      trailLine.visible = false;
    }

    updateStumps(state.stumpsBroken, state.phase === 'result' ? state.phaseProgress : 0);
    updateBowler(state, nowS);
    updateStrikerBatter(state, nowS);
    updateUmpire(state.umpireSignal, state.umpireAnim, nowS);
    updateFielders(state, ballActive, tmpBallPos, nowS);
    if (state.role === 'batting') {
      updateBat(
        state.handedness,
        state.activeShotZone,
        state.activeLofted,
        state.swingAnimProgress,
        nowS
      );
    }

    // Update FOV smoothly if innings role switched
    const desiredFov = getTargetFov(state.role, camera.aspect);
    if (Math.abs(camera.fov - desiredFov) > 0.05) {
      camera.fov = desiredFov;
      camera.updateProjectionMatrix();
    }

    const roleSwitched = activeCamRole !== state.role;
    activeCamRole = state.role;

    if (state.role === 'bowling') {
      const sideSign = (state.delivery?.side ?? state.bowlingSide) === 'around' ? -1 : 1;
      if (state.phase === 'bowling_target') {
        tmpCamTargetPos.set(
          sideSign * bowlingPovConfig.eyeXOffset,
          bowlingPovConfig.eyeY,
          bowlingPovConfig.eyeZ
        );
        tmpCamTargetLook.set(0, bowlingPovConfig.lookAtY, bowlingPovConfig.lookAtZ);
      } else if (state.phase === 'bowling_release') {
        const rp = Math.min(1, Math.max(0, state.bowlingRunupProgress ?? 0));
        tmpCamTargetPos.set(
          sideSign * (bowlingPovConfig.eyeXOffset + 0.08 * rp),
          bowlingPovConfig.eyeY - rp * 1.15,
          bowlingPovConfig.eyeZ + rp * 2.4
        );
        tmpCamTargetLook.set(0, bowlingPovConfig.lookAtY + rp * 0.35, bowlingPovConfig.lookAtZ + rp * 3.8);
      } else if (state.phase === 'flight') {
        tmpCamTargetPos.set(sideSign * 0.54, 2.72, -16.6);
        tmpCamTargetLook.set(
          ballActive ? tmpBallPos.x * 0.36 : 0,
          0.72 + (ballActive ? tmpBallPos.y * 0.22 : 0),
          6.2
        );
      } else if (state.phase === 'result' && ballActive && state.outcome && state.outcome.distanceM > 6) {
        tmpCamTargetPos.set(sideSign * 0.48, 3.65, -17.4);
        tmpCamTargetLook.set(
          THREE.MathUtils.clamp(tmpBallPos.x * 0.65, -32, 32),
          THREE.MathUtils.clamp(tmpBallPos.y * 0.5 + 0.8, 0.8, 11),
          THREE.MathUtils.clamp(tmpBallPos.z * 0.65, -24, 34)
        );
      } else {
        tmpCamTargetPos.set(sideSign * 0.48, 3.25, -17.6);
        tmpCamTargetLook.set(0, 0.75, 8.6);
      }
    } else {
      // Striker-eye camera choreography with smooth follow on struck balls (unchanged Batting POV)
      const eyeX = state.handedness === 'RHB' ? -povConfig.eyeXOffset : povConfig.eyeXOffset;
      const isFollow =
        state.phase === 'result' && Boolean(state.outcome && state.outcome.distanceM > 8);

      if (isFollow && ballActive) {
        tmpCamTargetPos.set(
          eyeX + tmpBallPos.x * 0.08,
          povConfig.eyeY + 0.19 + Math.min(1.4, tmpBallPos.y * 0.12),
          povConfig.eyeZ + 0.45
        );
        tmpCamTargetLook.set(
          THREE.MathUtils.clamp(tmpBallPos.x * 0.85, -36, 36),
          Math.max(1.2, Math.min(14, tmpBallPos.y * 0.65 + 0.8)),
          Math.min(4, tmpBallPos.z * 0.85)
        );
      } else {
        const breathY = Math.sin(nowS * 2.1) * 0.015;
        tmpCamTargetPos.set(eyeX, povConfig.eyeY + breathY, povConfig.eyeZ);
        if (state.phase === 'flight' && ballActive) {
          tmpCamTargetLook.set(tmpBallPos.x * 0.32, 0.92 + tmpBallPos.y * 0.18, -5.8);
        } else {
          tmpCamTargetLook.set(0, 1.02, -7.0);
        }
      }
    }

    if (roleSwitched) {
      camera.position.copy(tmpCamTargetPos);
      curLookAt.copy(tmpCamTargetLook);
    } else {
      camera.position.x = THREE.MathUtils.damp(camera.position.x, tmpCamTargetPos.x, 7.5, dt);
      camera.position.y = THREE.MathUtils.damp(camera.position.y, tmpCamTargetPos.y, 7.5, dt);
      camera.position.z = THREE.MathUtils.damp(camera.position.z, tmpCamTargetPos.z, 7.5, dt);
      curLookAt.x = THREE.MathUtils.damp(curLookAt.x, tmpCamTargetLook.x, 7.5, dt);
      curLookAt.y = THREE.MathUtils.damp(curLookAt.y, tmpCamTargetLook.y, 7.5, dt);
      curLookAt.z = THREE.MathUtils.damp(curLookAt.z, tmpCamTargetLook.z, 7.5, dt);
    }

    // Subtle impact camera shake
    if (state.shake > 0.05) {
      const sAmt = Math.min(0.18, state.shake * 0.012);
      camera.position.x += (Math.random() - 0.5) * sAmt;
      camera.position.y += (Math.random() - 0.5) * sAmt;
    }
    camera.lookAt(curLookAt);
    lastBallActive = ballActive;

    // Hide first-person bat in Bowling POV or during big outfield Batting POV chase
    const isBattingFollow =
      state.role === 'batting' &&
      state.phase === 'result' &&
      Boolean(state.outcome && state.outcome.distanceM > 8);
    batRig.pivot.visible = state.role === 'batting' && !(isBattingFollow && state.phaseProgress > 0.25);

    renderer.render(scene, camera);
    scheduleNext();
  };

  let lastBallActive = false;
  const frustumMatrix = new THREE.Matrix4();
  const frustum = new THREE.Frustum();
  const tmpCheckVec = new THREE.Vector3();
  const raycaster = new THREE.Raycaster();
  const pointerNdc = new THREE.Vector2();
  const pitchPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.015);
  const rayHit = new THREE.Vector3();

  const screenToPitchTarget = (
    clientX: number,
    clientY: number
  ): { x: number; z: number } | null => {
    if (disposed) return null;
    const rect = renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    camera.updateMatrixWorld();
    raycaster.setFromCamera(pointerNdc, camera);
    if (!raycaster.ray.intersectPlane(pitchPlane, rayHit)) return null;
    return worldToPitchNorm(rayHit.x, rayHit.z);
  };

  const getDebugSnapshot = (): SceneDebugSnapshot | null => {
    if (disposed) return null;
    const state = getState();
    camera.updateMatrixWorld();
    frustumMatrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(frustumMatrix);

    const fielders: SceneFielderDebugEntry[] = fielderActors
      .filter((f) => f.root.visible)
      .map((f) => {
        tmpCheckVec.set(f.root.position.x, 1.0, f.root.position.z);
        return {
          id: f.id,
          name: f.name,
          side: f.side,
          worldX: f.baseX,
          worldZ: f.baseZ,
          visible: f.root.visible,
          inFrustum: frustum.containsPoint(tmpCheckVec),
          distFromCameraM: camera.position.distanceTo(tmpCheckVec),
        };
      });

    return {
      fieldPreset: state.fieldPreset,
      handedness: state.role === 'batting' ? state.handedness : state.opponentHandedness,
      cameraPos: { x: camera.position.x, y: camera.position.y, z: camera.position.z },
      lookTarget: { x: curLookAt.x, y: curLookAt.y, z: curLookAt.z },
      fovDeg: camera.fov,
      aspect: camera.aspect,
      strikerStumpsZ: PITCH_HALF_LEN,
      bowlerStumpsZ: -PITCH_HALF_LEN,
      strikerCreaseZ: CREASE_Z,
      ballPos: lastBallActive
        ? { x: tmpBallPos.x, y: tmpBallPos.y, z: tmpBallPos.z }
        : null,
      phase: state.phase,
      fielders,
    };
  };

  // Software GL pacing via bounded fenceSync (prevents browser thread stalls without hanging)
  const scheduleNext = () => {
    if (disposed) return;
    if (isSoftwareGl && gl instanceof WebGL2RenderingContext && typeof gl.fenceSync === 'function') {
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      if (!sync) {
        pauseTimer = setTimeout(() => {
          if (!disposed) rafId = requestAnimationFrame(renderTick);
        }, 45);
        return;
      }
      const waitStart = performance.now();
      const pollFence = () => {
        if (disposed) {
          gl.deleteSync(sync);
          return;
        }
        const status = gl.clientWaitSync(sync, 0, 0);
        if (status === gl.TIMEOUT_EXPIRED && performance.now() - waitStart < 90) {
          fenceTimer = setTimeout(pollFence, 8);
        } else {
          gl.deleteSync(sync);
          pauseTimer = setTimeout(() => {
            if (!disposed) rafId = requestAnimationFrame(renderTick);
          }, 45);
        }
      };
      fenceTimer = setTimeout(pollFence, 8);
    } else {
      rafId = requestAnimationFrame(renderTick);
    }
  };

  const resize = (width: number, height: number) => {
    if (disposed || width <= 0 || height <= 0) return;
    const newAspect = width / height;
    camera.aspect = newAspect;
    camera.fov = getTargetFov(activeCamRole, newAspect);
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height, false);
  };

  const dispose = () => {
    disposed = true;
    if (rafId) cancelAnimationFrame(rafId);
    if (fenceTimer) clearTimeout(fenceTimer);
    if (pauseTimer) clearTimeout(pauseTimer);
    renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);

    activeSkyTex?.dispose();
    activeOutfieldTex?.dispose();
    activePitchTex?.dispose();
    bowlingOverlayTex.dispose();
    boardTex.dispose();
    crowdTex.dispose();
    ballTex.dispose();
    ballTexHalo.dispose();
    willowTex.dispose();
    envTarget?.dispose();

    scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.Line) {
        obj.geometry.dispose();
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          m?.dispose();
        }
      } else if (obj instanceof THREE.Sprite) {
        obj.material.map?.dispose();
        obj.material.dispose();
      }
    });

    renderer.dispose();
    if (renderer.domElement.parentElement === mountEl) {
      mountEl.removeChild(renderer.domElement);
    }
  };

  // Start rendering loop safely (graceful fallback to 2D canvas if GPU throws)
  try {
    renderTick();
  } catch {
    dispose();
    onWebGLUnavailable();
    return {
      dispose: () => {},
      resize: () => {},
      getDebugSnapshot: () => null,
      screenToPitchTarget: () => null,
    };
  }

  return { dispose, resize, getDebugSnapshot, screenToPitchTarget };
}
