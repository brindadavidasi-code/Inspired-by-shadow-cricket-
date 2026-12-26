import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { RenderState } from './canvasRenderer';
import { getCatchTrajectoryPlan, sampleCatchFlightPosition } from './catchTrajectory';
import {
  buildSharedFieldState,
  FIELD_DIMENSIONS,
  pitchNormToWorld,
  worldToPitchNorm,
} from './field/fieldState';
import type { SceneDebugSnapshot, SceneFielderDebugEntry } from './field/fieldValidation';
import {
  createHybridRoleRig,
  createHybridStrikerRig,
  createSharedPlayerAssets,
  SKIN_TONES,
  type CricketSkeleton,
  type SharedPlayerAssets,
  type StrikerGlbMetrics,
  type StrikerRestPose,
} from './players';
import {
  createBoardTexture,
  createCrowdTexture,
  createFloodlightTower,
  createOutfieldTexture,
  createSkyTexture,
  createSoftShadowTexture,
  createStadiumEnvironment,
  getTonePalette,
  type TonePalette,
} from './stadiumEnvironment';
import { createPracticeNetEnvironment } from './practiceNetEnvironment';
import type {
  DeliverySpec,
  FieldPresetId,
  Handedness,
  InningsRole,
  ShotOutcome,
  UmpireSignal,
} from './types';

export {
  createBoardTexture,
  createCrowdTexture,
  createFloodlightTower,
  createOutfieldTexture,
  createSharedPlayerAssets,
  createSkyTexture,
  createSoftShadowTexture,
  getTonePalette,
  type SharedPlayerAssets,
  type TonePalette,
};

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
  eyeY: 4.95,
  eyeZ: -21.8,
  lookAtY: 0.52,
  lookAtZ: 3.4,
  fovPortrait: 76,
  fovLandscape: 54,
};

const PITCH_HALF_LEN = FIELD_DIMENSIONS.pitchHalfLenM; // 10.06m (22 yards stumps-to-stumps)
const CREASE_Z = FIELD_DIMENSIONS.strikerCreaseZ; // popping crease distance from center (8.84m)
const TRAIL_MAX_POINTS = 40;

export function detectSoftwareGL(gl: WebGLRenderingContext | WebGL2RenderingContext): boolean {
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



interface BallPBRMaps {
  map: THREE.CanvasTexture;
  normalMap: THREE.DataTexture;
  roughnessMap: THREE.DataTexture;
}

function createBallPBRMaps(maxAniso: number): BallPBRMaps {
  const w = 512;
  const h = 256;

  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;

  // Rich match-ball crimson leather with subtle shiny upper half vs scuffed lower half
  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, '#8E0A16');
  grad.addColorStop(0.28, '#D9182B');
  grad.addColorStop(0.46, '#EB2136');
  grad.addColorStop(0.54, '#C81426');
  grad.addColorStop(0.75, '#B21524');
  grad.addColorStop(1, '#7A0A14');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Glossy lacquered sheen band on the polished hemisphere
  const sheen = ctx.createLinearGradient(0, 26, 0, 96);
  sheen.addColorStop(0, 'rgba(255,235,230,0)');
  sheen.addColorStop(0.5, 'rgba(255,235,230,0.22)');
  sheen.addColorStop(1, 'rgba(255,235,230,0)');
  ctx.fillStyle = sheen;
  ctx.fillRect(0, 26, w, 70);

  // Subtle deterministic leather grain & lower-half scuff marks
  let seed = 7331;
  const rand = () => {
    seed = (seed * 48271) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < 1600; i++) {
    const x = rand() * w;
    const y = rand() * h;
    if (y > 106 && y < 150) continue;
    const isScuffed = y > 152 && rand() > 0.62;
    ctx.fillStyle = isScuffed
      ? 'rgba(218, 165, 130, 0.14)'
      : rand() > 0.5
        ? 'rgba(255, 140, 140, 0.06)'
        : 'rgba(65, 4, 10, 0.12)';
    const rw = isScuffed ? 2 + rand() * 8 : 1.5 + rand() * 2.5;
    const rh = isScuffed ? 1 + rand() * 2.5 : 1.5 + rand() * 2.5;
    ctx.fillRect(x, y, rw, rh);
  }

  // Primary stitched equator seam bed (recessed crimson-dark leather groove)
  ctx.fillStyle = '#4B060D';
  ctx.fillRect(0, 117, w, 22);

  // Dual-row cream-white raised cord seam + inner twin rows
  const drawStitchRow = (y: number, segLen: number, gap: number, offset: number, width: number, color: string) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (let x = offset; x < w; x += segLen + gap) {
      ctx.moveTo(x, y);
      ctx.lineTo(x + segLen, y);
    }
    ctx.stroke();
  };

  drawStitchRow(112, 7, 5, 0, 3.6, '#FFFDF2');
  drawStitchRow(119, 8, 4, 3, 3.2, '#F5EFE0');
  drawStitchRow(128, 512, 0, 0, 2.5, '#340308'); // deep center join
  drawStitchRow(137, 8, 4, 1, 3.2, '#F5EFE0');
  drawStitchRow(144, 7, 5, 4, 3.6, '#FFFDF2');

  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = maxAniso;
  map.needsUpdate = true;

  // Procedural linear normal + roughness maps matched to the pebbled leather & raised cord seam
  const nData = new Uint8Array(w * h * 4);
  const rData = new Uint8Array(w * h * 4);
  let nSeed = 9187;
  const nRand = () => {
    nSeed = (nSeed * 48271) % 2147483647;
    return (nSeed - 1) / 2147483646;
  };

  for (let y = 0; y < h; y++) {
    const seamDist = Math.abs(y - 128);
    const inSeamBand = seamDist < 20;
    const isOuterRow = Math.abs(y - 112) < 2.6 || Math.abs(y - 144) < 2.6;
    const isInnerRow = Math.abs(y - 119) < 2.6 || Math.abs(y - 137) < 2.6;
    const isCenterGroove = seamDist < 2.2;
    const isScuffedHalf = y > 152;

    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      let nx = (nRand() - 0.5) * (isScuffedHalf ? 0.42 : 0.24);
      let ny = (nRand() - 0.5) * (isScuffedHalf ? 0.42 : 0.24);
      let rVal = isScuffedHalf ? Math.round(92 + nRand() * 34) : Math.round(44 + nRand() * 20);

      if (inSeamBand) {
        if (isCenterGroove) {
          ny = 0;
          rVal = 205;
        } else if (isOuterRow || isInnerRow) {
          const stitchPhase = ((x + (isInnerRow ? 3 : 0)) % 12) / 12;
          const isThread = stitchPhase < 0.62;
          if (isThread) {
            nx = Math.cos(stitchPhase / 0.62 * Math.PI) * 0.68;
            ny = ((y < 128 ? -1 : 1) * 0.42);
            rVal = 198;
          } else {
            ny = (y < 128 ? 1 : -1) * 0.25;
            rVal = 148;
          }
        } else {
          // Slight ridge sloping into seam groove
          ny = (y < 128 ? 0.28 : -0.28);
          rVal = 132;
        }
      }

      const nz = Math.sqrt(Math.max(0.2, 1 - nx * nx - ny * ny));
      nData[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      nData[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      nData[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      nData[idx + 3] = 255;

      rData[idx] = rVal;
      rData[idx + 1] = rVal;
      rData[idx + 2] = rVal;
      rData[idx + 3] = 255;
    }
  }

  const normalMap = new THREE.DataTexture(nData, w, h, THREE.RGBAFormat);
  normalMap.generateMipmaps = true;
  normalMap.minFilter = THREE.LinearMipmapLinearFilter;
  normalMap.magFilter = THREE.LinearFilter;
  normalMap.anisotropy = maxAniso;
  normalMap.needsUpdate = true;

  const roughnessMap = new THREE.DataTexture(rData, w, h, THREE.RGBAFormat);
  roughnessMap.generateMipmaps = true;
  roughnessMap.minFilter = THREE.LinearMipmapLinearFilter;
  roughnessMap.magFilter = THREE.LinearFilter;
  roughnessMap.anisotropy = maxAniso;
  roughnessMap.needsUpdate = true;

  return { map, normalMap, roughnessMap };
}

function createStumpWoodTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 256;
  const ctx = c.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, 128, 0);
  grad.addColorStop(0, '#D7BE92');
  grad.addColorStop(0.32, '#F4E5C7');
  grad.addColorStop(0.6, '#FBF1DA');
  grad.addColorStop(1, '#CFAF7B');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 256);

  // Fine vertical English ash wood grain
  ctx.strokeStyle = 'rgba(132, 92, 46, 0.22)';
  ctx.lineWidth = 1.5;
  for (let x = 6; x < 126; x += 10) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.bezierCurveTo(x + 2, 85, x - 2, 170, x + 1, 256);
    ctx.stroke();
  }

  // Subtle clay dirt darkening near the ground base
  const dirt = ctx.createLinearGradient(0, 210, 0, 256);
  dirt.addColorStop(0, 'rgba(92, 66, 38, 0)');
  dirt.addColorStop(1, 'rgba(84, 58, 32, 0.42)');
  ctx.fillStyle = dirt;
  ctx.fillRect(0, 210, 128, 46);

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

export function createWillowTexture(): THREE.CanvasTexture {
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
  ctx.fillText('NEXTGEN', 128, 178);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}



interface StumpsRig {
  group: THREE.Group;
  poles: THREE.Mesh[];
  bails: THREE.Mesh[];
  baseX: number[];
}

function createStumpsRig(
  z: number,
  woodTex: THREE.CanvasTexture,
  shadowMat: THREE.MeshBasicMaterial
): StumpsRig {
  const group = new THREE.Group();
  group.position.set(0, 0, z);

  // Soft radial contact shadow grounding the three stumps into the clay crease
  const stumpShadow = new THREE.Mesh(new THREE.PlaneGeometry(0.68, 0.34), shadowMat);
  stumpShadow.rotation.x = -Math.PI / 2;
  stumpShadow.position.y = 0.016;
  group.add(stumpShadow);

  const woodMat = new THREE.MeshStandardMaterial({
    map: woodTex,
    roughness: 0.34,
    metalness: 0.04,
  });
  const bandMat = new THREE.MeshStandardMaterial({
    color: '#DC2626',
    roughness: 0.32,
    metalness: 0.14,
  });

  const baseX = [-0.114, 0, 0.114];
  const poles: THREE.Mesh[] = [];
  const poleGeo = new THREE.CylinderGeometry(0.018, 0.02, 0.71, 12);
  const bandGeo = new THREE.CylinderGeometry(0.0195, 0.0195, 0.055, 12);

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
  readonly body: THREE.Group;
  readonly skeleton: CricketSkeleton;
  readonly jerseyMats: THREE.MeshStandardMaterial[];
  readonly pantsMats: THREE.MeshStandardMaterial[];
  readonly capMat: THREE.MeshStandardMaterial;
  readonly accentMat: THREE.MeshStandardMaterial;
  readonly headGroup: THREE.Group;
  readonly leftArmPivot: THREE.Group;
  readonly rightArmPivot: THREE.Group;
  readonly leftLegPivot: THREE.Group;
  readonly rightLegPivot: THREE.Group;
  readonly handBall: THREE.Mesh;
  applyTeamColors: (primaryHex: string, secondaryHex?: string) => void;
  dispose: () => void;
}

function createBowlerRig(ballTex: THREE.CanvasTexture, assets: SharedPlayerAssets): BowlerRig {
  const hybrid = createHybridRoleRig('bowler', {
    assets,
    jerseyColor: '#1D4ED8',
    pantsColor: '#1D4ED8',
    skinTone: SKIN_TONES[0],
    ballTexture: ballTex,
    includeShadowDisc: true,
    shadowScale: 0.96,
  });

  return {
    root: hybrid.root,
    get body() {
      return hybrid.body;
    },
    get skeleton() {
      return hybrid.skeleton;
    },
    jerseyMats: [hybrid.materials.jerseyMat],
    pantsMats: [hybrid.materials.pantsMat],
    capMat: hybrid.materials.capMat,
    accentMat: hybrid.materials.accentMat,
    get headGroup() {
      return hybrid.skeleton.head;
    },
    get leftArmPivot() {
      return hybrid.skeleton.shoulderL;
    },
    get rightArmPivot() {
      return hybrid.skeleton.shoulderR;
    },
    get leftLegPivot() {
      return hybrid.skeleton.thighL;
    },
    get rightLegPivot() {
      return hybrid.skeleton.thighR;
    },
    get handBall() {
      return hybrid.handBall!;
    },
    applyTeamColors: (p, s) => hybrid.applyTeamColors(p, s, false),
    dispose: hybrid.dispose,
  };
}

interface UmpireRig {
  root: THREE.Group;
  readonly skeleton: CricketSkeleton;
  readonly leftArmPivot: THREE.Group;
  readonly rightArmPivot: THREE.Group;
  dispose: () => void;
}

function createUmpireRig(assets: SharedPlayerAssets): UmpireRig {
  const hybrid = createHybridRoleRig('umpire', {
    assets,
    jerseyColor: '#E91E76',
    pantsColor: '#2B3038',
    accentColor: '#2B3038',
    skinTone: SKIN_TONES[1],
    includeShadowDisc: true,
    shadowScale: 0.94,
  });

  return {
    root: hybrid.root,
    get skeleton() {
      return hybrid.skeleton;
    },
    get leftArmPivot() {
      return hybrid.skeleton.shoulderL;
    },
    get rightArmPivot() {
      return hybrid.skeleton.shoulderR;
    },
    dispose: hybrid.dispose,
  };
}

interface WicketkeeperRig {
  root: THREE.Group;
  readonly body: THREE.Group;
  readonly skeleton: CricketSkeleton;
  readonly jerseyMat: THREE.MeshStandardMaterial;
  readonly pantsMat: THREE.MeshStandardMaterial;
  readonly capMat: THREE.MeshStandardMaterial;
  readonly accentMat: THREE.MeshStandardMaterial;
  readonly padMat: THREE.MeshStandardMaterial;
  readonly basePelvisY: number;
  applyTeamColors: (primaryHex: string, secondaryHex?: string) => void;
  dispose: () => void;
}

function createWicketkeeperRig(
  assets: SharedPlayerAssets,
  sharedShadowMat?: THREE.Material
): WicketkeeperRig {
  const hybrid = createHybridRoleRig('wicketkeeper', {
    assets,
    jerseyColor: '#1D4ED8',
    pantsColor: '#1D4ED8',
    padColor: '#1D4ED8',
    skinTone: SKIN_TONES[2],
    includeShadowDisc: true,
    shadowMaterial: sharedShadowMat,
    shadowScale: 1.0,
    fieldEmissiveLift: true,
  });

  return {
    root: hybrid.root,
    get body() {
      return hybrid.body;
    },
    get skeleton() {
      return hybrid.skeleton;
    },
    jerseyMat: hybrid.materials.jerseyMat,
    pantsMat: hybrid.materials.pantsMat,
    capMat: hybrid.materials.capMat,
    accentMat: hybrid.materials.accentMat,
    padMat: hybrid.materials.padMat,
    get basePelvisY() {
      return hybrid.basePelvisY;
    },
    applyTeamColors: (p, s) => hybrid.applyTeamColors(p, s, true),
    dispose: hybrid.dispose,
  };
}

interface FielderActor {
  root: THREE.Group;
  readonly skeleton: CricketSkeleton;
  readonly jerseyMat: THREE.MeshStandardMaterial;
  readonly pantsMat: THREE.MeshStandardMaterial;
  readonly capMat: THREE.MeshStandardMaterial;
  readonly accentMat: THREE.MeshStandardMaterial;
  debugSprite: THREE.Sprite;
  debugCanvas: HTMLCanvasElement;
  debugTex: THREE.CanvasTexture;
  id: string;
  baseX: number;
  baseZ: number;
  side: 'OFF' | 'LEG' | 'STRAIGHT';
  readonly legL: THREE.Object3D;
  readonly legR: THREE.Object3D;
  readonly basePelvisY: number;
  name: string;
  applyTeamColors: (primaryHex: string, secondaryHex?: string) => void;
  dispose: () => void;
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

function createFielderActor(
  id: string,
  name: string,
  index: number,
  assets: SharedPlayerAssets,
  sharedShadowMat?: THREE.Material
): FielderActor {
  const hybrid = createHybridRoleRig('fielder', {
    assets,
    jerseyColor: '#1D4ED8',
    pantsColor: '#1D4ED8',
    skinTone: SKIN_TONES[index % SKIN_TONES.length],
    includeShadowDisc: true,
    shadowMaterial: sharedShadowMat,
    shadowScale: 0.96,
    fieldEmissiveLift: true,
  });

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
  hybrid.root.add(debugSprite);

  return {
    root: hybrid.root,
    get skeleton() {
      return hybrid.skeleton;
    },
    jerseyMat: hybrid.materials.jerseyMat,
    pantsMat: hybrid.materials.pantsMat,
    capMat: hybrid.materials.capMat,
    accentMat: hybrid.materials.accentMat,
    debugSprite,
    debugCanvas,
    debugTex,
    id,
    baseX: 0,
    baseZ: -20,
    side: 'STRAIGHT',
    get legL() {
      return hybrid.skeleton.thighL;
    },
    get legR() {
      return hybrid.skeleton.thighR;
    },
    get basePelvisY() {
      return hybrid.basePelvisY;
    },
    name,
    applyTeamColors: (p, s) => hybrid.applyTeamColors(p, s, true),
    dispose: hybrid.dispose,
  };
}

export interface StrikerBatterRig {
  root: THREE.Group;
  readonly body: THREE.Group;
  readonly skeleton: CricketSkeleton;
  readonly jerseyMat: THREE.MeshStandardMaterial;
  readonly pantsMat: THREE.MeshStandardMaterial;
  readonly accentMat: THREE.MeshStandardMaterial;
  readonly helmetMat: THREE.MeshStandardMaterial;
  readonly padMat: THREE.MeshStandardMaterial;
  readonly batPivot: THREE.Group;
  readonly isGlbActive: boolean;
  readonly glbRestPose: StrikerRestPose | null;
  applyTeamColors: (primaryHex: string, secondaryHex?: string) => void;
  getMetrics: () => StrikerGlbMetrics;
  dispose: () => void;
}

export interface CreateStrikerBatterOptions {
  onGlbLoaded?: (rig: StrikerBatterRig) => void;
  forceProceduralFallback?: boolean;
}

export function createStrikerBatterRig(
  willowTex: THREE.CanvasTexture,
  sharedShadowMat?: THREE.Material,
  sharedAssets?: SharedPlayerAssets,
  options?: CreateStrikerBatterOptions
): StrikerBatterRig {
  const ownsAssets = !sharedAssets;
  const assets = sharedAssets ?? createSharedPlayerAssets();

  let rig!: StrikerBatterRig;
  const hybrid = createHybridStrikerRig({
    willowTex,
    assets,
    shadowMaterial: sharedShadowMat,
    forceProceduralFallback: options?.forceProceduralFallback,
    onGlbLoaded: () => {
      if (rig) {
        options?.onGlbLoaded?.(rig);
      }
    },
  });

  rig = {
    root: hybrid.root,
    get body() {
      return hybrid.body;
    },
    get skeleton() {
      return hybrid.skeleton;
    },
    jerseyMat: hybrid.jerseyMat,
    pantsMat: hybrid.pantsMat,
    accentMat: hybrid.accentMat,
    helmetMat: hybrid.helmetMat,
    padMat: hybrid.padMat,
    get batPivot() {
      return hybrid.batPivot;
    },
    get isGlbActive() {
      return hybrid.isGlbActive;
    },
    get glbRestPose() {
      return hybrid.glbRestPose;
    },
    applyTeamColors: hybrid.applyTeamColors,
    getMetrics: hybrid.getMetrics,
    dispose: () => {
      hybrid.dispose();
      if (ownsAssets) assets.dispose();
    },
  };

  return rig;
}

interface NonStrikerRig {
  root: THREE.Group;
  readonly body: THREE.Group;
  readonly skeleton: CricketSkeleton;
  readonly jerseyMat: THREE.MeshStandardMaterial;
  readonly pantsMat: THREE.MeshStandardMaterial;
  readonly accentMat: THREE.MeshStandardMaterial;
  readonly helmetMat: THREE.MeshStandardMaterial;
  readonly padMat: THREE.MeshStandardMaterial;
  readonly leftArmPivot: THREE.Group;
  readonly rightArmPivot: THREE.Group;
  readonly leftLegPivot: THREE.Group;
  readonly rightLegPivot: THREE.Group;
  applyTeamColors: (primaryHex: string, secondaryHex?: string) => void;
  dispose: () => void;
}

function createNonStrikerRig(
  willowTex: THREE.CanvasTexture,
  assets: SharedPlayerAssets,
  sharedShadowMat?: THREE.Material
): NonStrikerRig {
  const hybrid = createHybridRoleRig('non_striker', {
    assets,
    jerseyColor: '#1D4ED8',
    helmetColor: '#1E3A8A',
    pantsColor: '#1D4ED8',
    padColor: '#1D4ED8',
    skinTone: SKIN_TONES[3],
    willowTexture: willowTex,
    includeShadowDisc: true,
    shadowMaterial: sharedShadowMat,
    shadowScale: 0.92,
  });

  return {
    root: hybrid.root,
    get body() {
      return hybrid.body;
    },
    get skeleton() {
      return hybrid.skeleton;
    },
    jerseyMat: hybrid.materials.jerseyMat,
    pantsMat: hybrid.materials.pantsMat,
    accentMat: hybrid.materials.accentMat,
    helmetMat: hybrid.materials.helmetMat,
    padMat: hybrid.materials.padMat,
    get leftArmPivot() {
      return hybrid.skeleton.shoulderL;
    },
    get rightArmPivot() {
      return hybrid.skeleton.shoulderR;
    },
    get leftLegPivot() {
      return hybrid.skeleton.thighL;
    },
    get rightLegPivot() {
      return hybrid.skeleton.thighR;
    },
    applyTeamColors: (p, s) => hybrid.applyTeamColors(p, s, false),
    dispose: hybrid.dispose,
  };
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
    // Spin deliveries loop noticeably higher out of the hand compared to flat fast darts
    const spinFlightLift = d.style === 'spin' ? Math.sin(u * Math.PI) * 0.62 : 0;
    y = Math.max(0.04, releaseY * (1 - u * u) + spinFlightLift);
  } else {
    const u = Math.min(1.15, (rawT - bounceFrac) / Math.max(0.08, 1 - bounceFrac));
    x = bounceX + d.swingAmount * 0.52 + d.spinTurn * u * 0.65;
    const peak = Math.max(0.55, Math.min(1.55, 0.96 * d.bounceMult));
    y = Math.max(0.04, peak * Math.sin(Math.min(1, u * 0.92) * Math.PI * 0.86));
  }
  return out.set(x, y, z);
}

function isFieldedReturnBall(o: ShotOutcome): boolean {
  return o.distanceM > 4 && !o.isSix && !o.isFour && !o.isWide && o.dismissal !== 'CAUGHT';
}

function getResultBallLandingPoint(o: ShotOutcome): { x: number; z: number } {
  const rad = (o.radarAngle * Math.PI) / 180;
  const maxR = o.isSix ? 72 : o.isFour ? 61.5 : Math.max(10, Math.min(56, o.radarDistFrac * 56));
  return {
    x: Math.sin(rad) * maxR,
    z: CREASE_Z - Math.cos(rad) * maxR,
  };
}

function sampleResultBallWorldPos(
  o: ShotOutcome,
  d: DeliverySpec | null,
  t: number,
  out: THREE.Vector3,
  throwTarget?: THREE.Vector3 | null
): THREE.Vector3 {
  const impactX = d ? Math.max(-0.85, Math.min(0.85, d.bounceX * 0.72)) : 0;
  const impactZ = CREASE_Z - 0.25;
  const impactY = o.dismissal === 'BOWLED' ? 0.42 : 0.78;

  const catchPlan = getCatchTrajectoryPlan(o, d);
  if (catchPlan) {
    const pos = sampleCatchFlightPosition(catchPlan, t);
    return out.set(pos.x, pos.y, pos.z);
  }

  if (o.distanceM <= 2) {
    // Dot ball, bowled, wide, or wicketkeeper take
    const driftZ = o.dismissal === 'BOWLED' ? PITCH_HALF_LEN + t * 2.2 : impactZ + t * 4.2;
    const driftX = impactX + (o.isWide ? (d?.bounceX ?? 0.5) * 0.9 : 0);
    const driftY = o.dismissal === 'BOWLED' ? Math.max(0.05, 0.52 * (1 - t * 0.85)) : Math.max(0.06, 0.72 * (1 - t * 0.45));
    return out.set(driftX, driftY, driftZ);
  }

  const landing = getResultBallLandingPoint(o);
  const endX = landing.x;
  const endZ = landing.z;

  // Fielded non-boundary shot: ball rolls out (0..0.44), fielder picks up (0.44..0.58), throws back to bowler/keeper (0.58..0.94)
  if (throwTarget && isFieldedReturnBall(o)) {
    if (t <= 0.44) {
      const u = t / 0.44;
      const easedU = 1 - Math.pow(1 - u, 1.5);
      const x = impactX + (endX - impactX) * easedU;
      const z = impactZ + (endZ - impactZ) * easedU;
      let y = 0.04;
      if (o.loftHeight > 0.25) {
        const peak = 2.4 + o.loftHeight * 4.4;
        if (u < 0.65) {
          y = Math.max(0.04, impactY * (1 - u / 0.65) + Math.sin((u / 0.65) * Math.PI) * peak);
        } else {
          const b = (u - 0.65) / 0.35;
          y = Math.max(0.04, Math.abs(Math.sin(b * Math.PI * 1.2)) * peak * 0.22 * (1 - b * 0.5));
        }
      } else {
        y = Math.max(0.04, impactY * Math.max(0, 1 - u * 3.4));
      }
      return out.set(x, y, z);
    }
    if (t <= 0.58) {
      // Fielder bends down, scoops the ball, and lifts it into throwing cocked position
      const p = (t - 0.44) / 0.14;
      const liftY = THREE.MathUtils.lerp(0.08, 1.58, THREE.MathUtils.smoothstep(p, 0.15, 1.0));
      return out.set(endX, liftY, endZ);
    }
    if (t <= 0.94) {
      // Flat athletic bullet throw arcing straight back to bowler or keeper
      const u = (t - 0.58) / 0.36;
      const x = THREE.MathUtils.lerp(endX, throwTarget.x, u);
      const z = THREE.MathUtils.lerp(endZ, throwTarget.z, u);
      const throwDist = Math.hypot(throwTarget.x - endX, throwTarget.z - endZ);
      const arcPeak = THREE.MathUtils.clamp(throwDist * 0.058, 1.2, 3.6);
      const y = THREE.MathUtils.lerp(1.58, throwTarget.y, u) + Math.sin(u * Math.PI) * arcPeak;
      return out.set(x, Math.max(0.08, y), z);
    }
    return out.copy(throwTarget);
  }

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

function samplePracticeNetBallWorldPos(
  o: ShotOutcome,
  d: DeliverySpec | null,
  t: number,
  out: THREE.Vector3
): THREE.Vector3 {
  const impactX = d ? Math.max(-0.85, Math.min(0.85, d.bounceX * 0.72)) : 0;
  const impactZ = CREASE_Z - 0.25;
  const impactY = o.dismissal === 'BOWLED' ? 0.42 : 0.78;

  if (o.distanceM <= 2) {
    const driftZ = o.dismissal === 'BOWLED' ? PITCH_HALF_LEN + t * 2.2 : impactZ + t * 3.5;
    const driftX = impactX + (o.isWide ? (d?.bounceX ?? 0.5) * 0.9 : 0);
    const driftY =
      o.dismissal === 'BOWLED'
        ? Math.max(0.05, 0.52 * (1 - t * 0.85))
        : Math.max(0.06, 0.72 * (1 - t * 0.45));
    return out.set(driftX, driftY, driftZ);
  }

  const rad = (o.radarAngle * Math.PI) / 180;
  const dirX = Math.sin(rad);
  const dirZ = -Math.cos(rad);

  const isHigh = Boolean(o.isSix || o.lofted || o.loftHeight > 0.3);

  if (isHigh) {
    // High / six / lofted shot hits the overhead cage roof or side netting and drops down
    const hitTime = THREE.MathUtils.clamp(0.24 + (1 - o.loftHeight) * 0.08, 0.22, 0.32);
    if (t <= hitTime) {
      // Stage 1: Ascends rapidly toward the roof net (height ~4.12m)
      const u = t / hitTime;
      const x = impactX + dirX * 5.0 * u;
      const z = impactZ + dirZ * 11.5 * u;
      const peakY = 4.12;
      const y = impactY + (peakY - impactY) * Math.sin(u * (Math.PI * 0.5));
      return out.set(
        THREE.MathUtils.clamp(x, -2.75, 2.75),
        Math.min(peakY, y),
        THREE.MathUtils.clamp(z, -9.8, 12.2)
      );
    }

    // Stage 2: Net collision arrested momentum & gravity drop to turf with small soft bounce
    const hitX = THREE.MathUtils.clamp(impactX + dirX * 5.0, -2.75, 2.75);
    const hitZ = THREE.MathUtils.clamp(impactZ + dirZ * 11.5, -9.8, 12.2);
    const dropU = (t - hitTime) / (1 - hitTime);
    const reboundX = hitX * 0.90;
    const reboundZ = hitZ + (dirZ < 0 ? 0.75 : -0.75) * Math.min(1, dropU * 1.5);

    let y = 0.04;
    if (dropU < 0.6) {
      const v = dropU / 0.6;
      y = Math.max(0.04, 4.12 * Math.pow(1 - v, 2));
    } else {
      const v = (dropU - 0.6) / 0.4;
      y = Math.max(0.04, Math.sin(v * Math.PI) * 0.3 * (1 - v));
    }

    const x = THREE.MathUtils.lerp(hitX, reboundX, Math.min(1, dropU * 2));
    const z = THREE.MathUtils.lerp(hitZ, reboundZ, Math.min(1, dropU * 2));
    return out.set(
      THREE.MathUtils.clamp(x, -2.75, 2.75),
      y,
      THREE.MathUtils.clamp(z, -9.8, 12.2)
    );
  }

  // Ground shot or drive inside the net: rolls along turf and stays inside cage boundaries
  const groundDistance = Math.min(16, Math.max(4, o.distanceM * 0.35));
  const targetX = THREE.MathUtils.clamp(impactX + dirX * groundDistance, -2.75, 2.75);
  const targetZ = THREE.MathUtils.clamp(impactZ + dirZ * groundDistance, -9.8, 12.2);

  const easedT = 1 - Math.pow(1 - t, 1.6);
  const x = impactX + (targetX - impactX) * easedT;
  const z = impactZ + (targetZ - impactZ) * easedT;
  let y = 0.04;
  if (o.loftHeight > 0.15) {
    const hopPeak = Math.min(1.6, 0.7 + o.loftHeight * 1.4);
    if (t < 0.45) {
      y = Math.max(0.04, impactY * (1 - t / 0.45) + Math.sin((t / 0.45) * Math.PI) * hopPeak);
    } else {
      const b = (t - 0.45) / 0.55;
      y = Math.max(0.04, Math.abs(Math.sin(b * Math.PI * 1.2)) * hopPeak * 0.2 * (1 - b));
    }
  } else {
    y = Math.max(0.04, impactY * Math.max(0, 1 - t * 4.0));
  }

  return out.set(
    THREE.MathUtils.clamp(x, -2.75, 2.75),
    y,
    THREE.MathUtils.clamp(z, -9.8, 12.2)
  );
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
  const refPortraitTanHalf = Math.tan(THREE.MathUtils.degToRad(povConfig.fovPortrait * 0.5)) * 0.575;
  const getTargetFov = (role: InningsRole, asp: number) => {
    if (role === 'bowling') {
      if (asp >= 0.8) {
        return bowlingPovConfig.fovLandscape;
      }
      const safeAsp = Math.max(0.40, asp);
      const bowlRefTanHalf = Math.tan(THREE.MathUtils.degToRad(bowlingPovConfig.fovPortrait * 0.5)) * 0.56;
      const bowlVfov = THREE.MathUtils.radToDeg(2 * Math.atan(bowlRefTanHalf / safeAsp));
      return THREE.MathUtils.clamp(bowlVfov, 76, 85);
    }
    if (asp >= 0.8) {
      return povConfig.fovLandscape;
    }
    const safeAsp = Math.max(0.38, asp);
    const balancedVfov = THREE.MathUtils.radToDeg(2 * Math.atan(refPortraitTanHalf / safeAsp));
    return THREE.MathUtils.clamp(balancedVfov, 72, 95);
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

  // Lights (Hemisphere + tight-frustum Sun Directional + Floodlight Rim Directional)
  const hemiLight = new THREE.HemisphereLight('#A8D4FF', '#3E5D34', 1.15);
  scene.add(hemiLight);

  const sunLight = new THREE.DirectionalLight('#FFF4DE', 2.9);
  sunLight.position.set(24, 42, -18);
  if (!isSoftwareGl) {
    sunLight.castShadow = true;
    const shadowSize = isMobileGpu ? 1024 : 2048;
    sunLight.shadow.mapSize.set(shadowSize, shadowSize);
    sunLight.shadow.camera.near = 2;
    sunLight.shadow.camera.far = 96;
    const d = 15;
    sunLight.shadow.camera.left = -d;
    sunLight.shadow.camera.right = d;
    sunLight.shadow.camera.top = d;
    sunLight.shadow.camera.bottom = -d;
    sunLight.shadow.bias = -0.00035;
    sunLight.shadow.normalBias = 0.02;
    sunLight.shadow.radius = 2.6;
  }
  scene.add(sunLight);

  const rimLight = new THREE.DirectionalLight('#9CC9FF', 0.78);
  rimLight.position.set(-32, 22, 28);
  scene.add(rimLight);

  const isPracticeScene = Boolean(initState.isPractice);
  // Dedicated Cricket Academy Net Practice cage for Practice Mode, full stadium for Matches
  const stadiumEnv = isPracticeScene
    ? createPracticeNetEnvironment({
        scene,
        renderer,
        hemiLight,
        sunLight,
        rimLight,
        maxAniso,
      })
    : createStadiumEnvironment({
        scene,
        renderer,
        hemiLight,
        sunLight,
        rimLight,
        maxAniso,
        includePitch: true,
        includeSightscreen: true,
        includeMarkings: true,
        crowdCount: 768,
        initialStadiumId: initState.stadiumId,
      });

  // Shared soft radial contact shadow texture & material for ball and all field actors
  const softShadowTex = createSoftShadowTexture();
  const actorShadowMat = new THREE.MeshBasicMaterial({
    map: softShadowTex,
    transparent: true,
    opacity: 0.62,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });

  // Grounded Stumps with varnished ash grain + soft base contact shadows
  const stumpWoodTex = createStumpWoodTexture();
  const bowlerStumps = createStumpsRig(-PITCH_HALF_LEN, stumpWoodTex, actorShadowMat);
  const strikerStumps = createStumpsRig(PITCH_HALF_LEN, stumpWoodTex, actorShadowMat);
  scene.add(bowlerStumps.group, strikerStumps.group);

  // Textures shared across props
  const ballPbr = createBallPBRMaps(maxAniso);
  const ballTex = ballPbr.map;
  const willowTex = createWillowTexture();

  // Single shared geometry/texture pool across all 14 rigged cricket players
  const sharedPlayerAssets = createSharedPlayerAssets();

  // Articulated Bowler + Umpire + Non-Striker + Wicketkeeper (Bowling POV) + 9 Fielders
  const bowler = createBowlerRig(ballTex, sharedPlayerAssets);
  bowler.root.position.set(0.65, 0, -16.5);
  scene.add(bowler.root);

  const umpire = createUmpireRig(sharedPlayerAssets);
  const umpireHomeZ = -PITCH_HALF_LEN - 1.55;
  umpire.root.position.set(0, 0, umpireHomeZ);
  umpire.root.visible = !isPracticeScene;
  scene.add(umpire.root);

  const nonStriker = createNonStrikerRig(willowTex, sharedPlayerAssets, actorShadowMat);
  nonStriker.root.position.set(-1.18, 0, -PITCH_HALF_LEN + 1.1);
  nonStriker.root.visible = !isPracticeScene;
  scene.add(nonStriker.root);

  const wicketkeeper = createWicketkeeperRig(sharedPlayerAssets, actorShadowMat);
  wicketkeeper.root.visible = false;
  wicketkeeper.root.rotation.y = Math.PI;
  scene.add(wicketkeeper.root);

  const fielderActors: FielderActor[] = [];
  for (let i = 0; i < 9; i++) {
    const f = createFielderActor(`F${i + 1}`, `F${i + 1}`, i, sharedPlayerAssets, actorShadowMat);
    scene.add(f.root);
    fielderActors.push(f);
  }

  // Active flight/result Cricket Ball + high-contrast visibility halo + soft radial ground shadow
  const ballTexHalo = createBallHaloTexture();
  const ballMesh = new THREE.Mesh(
    new THREE.SphereGeometry(0.095, 24, 20),
    new THREE.MeshPhysicalMaterial({
      map: ballPbr.map,
      normalMap: ballPbr.normalMap,
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughnessMap: ballPbr.roughnessMap,
      emissive: '#E11D2E',
      emissiveIntensity: 0.28,
      roughness: 1.0,
      metalness: 0.04,
      clearcoat: 0.82,
      clearcoatRoughness: 0.18,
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
    new THREE.PlaneGeometry(0.38, 0.38),
    new THREE.MeshBasicMaterial({
      map: softShadowTex,
      transparent: true,
      opacity: 0.68,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    })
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

  // First-person 3D bat intentionally omitted in Batting POV for clean sightline & APK performance.
  // Invisible batting physics & collision remain handled independently of rendering.

  // Opponent Striker 3D Batter actor (Bowling POV only, hidden in Batting POV)
  const strikerActor = createStrikerBatterRig(willowTex, actorShadowMat, sharedPlayerAssets);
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

  // Cached team / field state to avoid re-building textures unnecessarily
  let appliedFieldPreset: FieldPresetId | null = null;
  let appliedBatterHandedness: Handedness | null = null;
  let appliedFieldRole: InningsRole | null = null;
  let appliedBowlingOverlayHandedness: Handedness | null = null;
  let appliedFieldingPrimary = '';
  let appliedFieldingSecondary = '';
  let appliedBattingPrimary = '';
  let appliedBattingSecondary = '';
  let curCrowdExcite = 0.08;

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
      bowler.applyTeamColors(appliedFieldingPrimary, appliedFieldingSecondary);
      wicketkeeper.applyTeamColors(appliedFieldingPrimary, appliedFieldingSecondary);
      for (const f of fielderActors) {
        f.applyTeamColors(appliedFieldingPrimary, appliedFieldingSecondary);
      }
    }

    if (
      battingTeam.primary !== appliedBattingPrimary ||
      battingTeam.secondary !== appliedBattingSecondary
    ) {
      appliedBattingPrimary = battingTeam.primary;
      appliedBattingSecondary = battingTeam.secondary;
      strikerActor.applyTeamColors(appliedBattingPrimary, appliedBattingSecondary);
      nonStriker.applyTeamColors(appliedBattingPrimary, appliedBattingSecondary);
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
        if (isPracticeScene) {
          f.root.visible = false;
          continue;
        }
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
    if (isPracticeScene) {
      umpire.root.visible = false;
      nonStriker.root.visible = false;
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
  let lastCutsceneActive = false;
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

  const updateBowler = (
    state: RenderState,
    nowS: number,
    throwTarget: THREE.Vector3 | null
  ) => {
    const activeSide = state.delivery?.side ?? state.bowlingSide;
    const sideX = activeSide === 'around' ? -0.64 : 0.64;
    const isSpin = state.delivery?.style === 'spin';
    const startZ = isSpin
      ? state.role === 'bowling'
        ? -11.6
        : -12.3
      : state.role === 'bowling'
        ? -14.2
        : -18.2;
    const isRunup = state.phase === 'runup' || state.phase === 'bowling_release';
    if (isRunup) {
      const p =
        state.phase === 'bowling_release'
          ? Math.min(1, Math.max(0, state.bowlingRunupProgress ?? 0))
          : state.phaseProgress;
      const z = startZ + p * (-9.5 - startZ); // reaches -9.5 at release
      if (isSpin) {
        // Classic calm spin walk-in + side-on round-arm flighted release
        const step = Math.sin(p * Math.PI * 4.5);
        const hop = p > 0.7 ? Math.sin(((p - 0.7) / 0.3) * Math.PI) * 0.09 : Math.abs(step) * 0.04;
        bowler.root.position.set(sideX, hop, z);
        bowler.root.rotation.y = p > 0.55 ? -0.42 * ((p - 0.55) / 0.45) : 0;
        bowler.leftLegPivot.rotation.x = step * 0.34;
        bowler.rightLegPivot.rotation.x = -step * 0.34;
        bowler.skeleton.kneeL.rotation.x = Math.max(0.05, -step * 0.42);
        bowler.skeleton.kneeR.rotation.x = Math.max(0.05, step * 0.42);
        bowler.skeleton.forearmL.rotation.x = -0.55;
        bowler.skeleton.forearmR.rotation.x = -0.25;
        bowler.body.rotation.x = 0.03;
        bowler.body.rotation.y = p > 0.55 ? -0.32 * ((p - 0.55) / 0.45) : 0;
        if (p < 0.68) {
          bowler.leftArmPivot.rotation.x = -step * 0.28;
          bowler.rightArmPivot.rotation.x = step * 0.26;
          bowler.rightArmPivot.rotation.z = -0.14;
        } else {
          // Loopy high-arc side-arm spinner coil
          const u = (p - 0.68) / 0.32;
          bowler.rightArmPivot.rotation.x = THREE.MathUtils.lerp(0.25, -Math.PI * 0.92, u);
          bowler.rightArmPivot.rotation.z = THREE.MathUtils.lerp(-0.14, -0.58, u);
          bowler.leftArmPivot.rotation.x = THREE.MathUtils.lerp(0, -1.92, u);
        }
      } else {
        // Explosive fast-bowler sprint + vertical overhead seam whip
        const stride = Math.sin(p * Math.PI * 11);
        const bob = Math.abs(stride) * 0.16;
        bowler.root.position.set(sideX, bob, z);
        bowler.root.rotation.y = 0;
        bowler.body.rotation.y = 0;
        bowler.leftLegPivot.rotation.x = stride * 0.85;
        bowler.rightLegPivot.rotation.x = -stride * 0.85;
        bowler.skeleton.kneeL.rotation.x = Math.max(0.08, -stride * 0.85);
        bowler.skeleton.kneeR.rotation.x = Math.max(0.08, stride * 0.85);
        bowler.leftArmPivot.rotation.x = -stride * 0.72;
        bowler.skeleton.forearmL.rotation.x = -0.95;
        bowler.rightArmPivot.rotation.z = 0;
        if (p < 0.74) {
          bowler.rightArmPivot.rotation.x = stride * 0.62;
          bowler.skeleton.forearmR.rotation.x = -0.82;
        } else {
          const u = (p - 0.74) / 0.26;
          bowler.rightArmPivot.rotation.x = THREE.MathUtils.lerp(0.45, -Math.PI * 1.24, u);
          bowler.skeleton.forearmR.rotation.x = THREE.MathUtils.lerp(-0.82, -0.05, u);
          bowler.leftArmPivot.rotation.x = THREE.MathUtils.lerp(bowler.leftArmPivot.rotation.x, -1.72, u);
        }
        bowler.body.rotation.x = 0.12 + p * 0.1;
      }
      bowler.handBall.visible = true;
    } else if (state.phase === 'flight') {
      const p = Math.min(1, state.phaseProgress);
      if (isSpin) {
        // Gentle spinner pivot follow-through right near crease
        bowler.root.position.set(sideX - p * 0.12, 0, -9.5 + p * 0.75);
        bowler.root.rotation.y = -0.42 * (1 - p);
        bowler.body.rotation.y = -0.32 * (1 - p);
        bowler.body.rotation.x = 0.08 * (1 - p * 0.5);
        bowler.rightArmPivot.rotation.x = -Math.PI * 0.92 - p * 1.15;
        bowler.rightArmPivot.rotation.z = THREE.MathUtils.lerp(-0.58, -0.1, p);
        bowler.skeleton.forearmR.rotation.x = -0.18;
        bowler.leftArmPivot.rotation.x = -1.92 + p * 1.5;
        bowler.skeleton.forearmL.rotation.x = -0.45;
        bowler.leftLegPivot.rotation.x = -0.18 + p * 0.35;
        bowler.rightLegPivot.rotation.x = 0.22 - p * 0.35;
        bowler.skeleton.kneeL.rotation.x = 0.22;
        bowler.skeleton.kneeR.rotation.x = 0.18;
      } else {
        // Powerful fast-bowler surging follow-through down pitch
        bowler.root.position.set(sideX - p * 0.28, Math.max(0, 0.14 * (1 - p * 2.2)), -9.5 + p * 2.35);
        bowler.root.rotation.y = 0;
        bowler.body.rotation.y = 0;
        bowler.rightArmPivot.rotation.x = -Math.PI * 1.24 - p * 2.05;
        bowler.rightArmPivot.rotation.z = 0;
        bowler.skeleton.forearmR.rotation.x = -0.22;
        bowler.leftArmPivot.rotation.x = -1.72 + p * 1.4;
        bowler.skeleton.forearmL.rotation.x = -0.65;
        bowler.leftLegPivot.rotation.x = -0.45 + p * 0.85;
        bowler.rightLegPivot.rotation.x = 0.55 - p * 0.95;
        bowler.skeleton.kneeL.rotation.x = 0.38 * (1 - p * 0.4);
        bowler.skeleton.kneeR.rotation.x = 0.28 * (1 - p * 0.4);
        bowler.body.rotation.x = 0.22 * (1 - p * 0.45);
      }
      bowler.handBall.visible = false;
    } else if (state.phase === 'result') {
      // Hold naturally at the follow-through end watching the shot, celebrating wicket, or catching return throw
      const p = Math.min(1, state.phaseProgress);
      const settleZ = isSpin ? -8.75 : -7.15;
      const settleX = isSpin ? sideX - 0.12 : sideX - 0.28;
      const catchPlan = getCatchTrajectoryPlan(state.outcome, state.delivery);
      // For caught-out dismissals, bowler watches the flight/catch first and only celebrates after catch completion
      const isWicket =
        Boolean(state.outcome?.dismissal) && (!catchPlan || p >= catchPlan.catchMomentFrac);
      const lp = state.outcome && isFieldedReturnBall(state.outcome) ? getResultBallLandingPoint(state.outcome) : null;
      const isCatchingThrow = Boolean(
        throwTarget &&
          lp &&
          state.outcome &&
          !(state.outcome.runs === 1 && lp.z > 2)
      );

      if (isWicket) {
        const fist = Math.sin(nowS * 6.0);
        bowler.root.position.set(settleX, Math.abs(fist) * 0.03, settleZ);
        bowler.root.rotation.y = 0;
        bowler.body.rotation.y = 0;
        bowler.body.rotation.x = -0.06;
        bowler.leftArmPivot.rotation.x = -1.9 + fist * 0.18;
        bowler.rightArmPivot.rotation.x = -2.1 - fist * 0.18;
        bowler.rightArmPivot.rotation.z = -0.32;
        bowler.skeleton.forearmL.rotation.x = -0.45;
        bowler.skeleton.forearmR.rotation.x = -0.42;
        bowler.leftLegPivot.rotation.x = 0.12;
        bowler.rightLegPivot.rotation.x = -0.12;
        bowler.skeleton.kneeL.rotation.x = 0.10;
        bowler.skeleton.kneeR.rotation.x = 0.08;
        bowler.handBall.visible = false;
      } else if (isCatchingThrow && lp) {
        // Turn smoothly toward the fielder, raise both hands into a catching basket, then cushion the catch!
        const faceYaw = Math.atan2(lp.x - settleX, lp.z - settleZ);
        const turnT = THREE.MathUtils.smoothstep(p, 0.36, 0.62);
        const readyT = THREE.MathUtils.smoothstep(p, 0.56, 0.78);
        const catchT = THREE.MathUtils.smoothstep(p, 0.90, 0.97);
        const recoil = Math.sin(Math.min(1, Math.max(0, (p - 0.91) / 0.09)) * Math.PI);

        // Shortest-angle yaw interpolation from 0 to faceYaw
        let dYaw = ((faceYaw + Math.PI) % (Math.PI * 2)) - Math.PI;
        if (dYaw < -Math.PI) dYaw += Math.PI * 2;
        bowler.root.position.set(settleX, -recoil * 0.045, settleZ);
        bowler.root.rotation.y = dYaw * turnT;
        bowler.body.rotation.y = 0;
        bowler.body.rotation.x = THREE.MathUtils.lerp(
          0.08 * (1 - p * 0.5),
          0.16 * readyT - 0.18 * catchT,
          readyT
        );

        // Arms reach forward & slightly wide while waiting, then snap smoothly inward to cushion the ball at chest
        const armRaise = THREE.MathUtils.lerp(-0.32, -1.24, readyT);
        const armFinal = THREE.MathUtils.lerp(armRaise, -0.78, catchT);
        const elbowBend = THREE.MathUtils.lerp(-0.42, -0.62, readyT);
        const elbowFinal = THREE.MathUtils.lerp(elbowBend, -1.16, catchT);
        const armSpread = THREE.MathUtils.lerp(0.18, 0.06, catchT);

        bowler.leftArmPivot.rotation.set(armFinal, 0, armSpread);
        bowler.rightArmPivot.rotation.set(armFinal, 0, -armSpread);
        bowler.skeleton.forearmL.rotation.x = elbowFinal;
        bowler.skeleton.forearmR.rotation.x = elbowFinal;

        bowler.leftLegPivot.rotation.x = 0.14 - readyT * 0.24;
        bowler.rightLegPivot.rotation.x = -0.14 + readyT * 0.22;
        bowler.skeleton.kneeL.rotation.x = 0.10 + readyT * 0.16 + recoil * 0.12;
        bowler.skeleton.kneeR.rotation.x = 0.08 + readyT * 0.14 + recoil * 0.10;
        bowler.handBall.visible = p >= 0.935;
      } else {
        bowler.root.position.set(settleX, 0, settleZ);
        bowler.root.rotation.y = 0;
        bowler.body.rotation.y = 0;
        bowler.body.rotation.x = 0.08 * (1 - p * 0.5);
        bowler.rightArmPivot.rotation.x = THREE.MathUtils.lerp(-Math.PI * 1.2, -0.35, Math.min(1, p * 2.2));
        bowler.rightArmPivot.rotation.z = isSpin ? -0.14 : -0.06;
        bowler.leftArmPivot.rotation.x = THREE.MathUtils.lerp(-0.4, -0.22, Math.min(1, p * 2.2));
        bowler.leftArmPivot.rotation.z = 0;
        bowler.skeleton.forearmL.rotation.x = -0.42;
        bowler.skeleton.forearmR.rotation.x = -0.38;
        bowler.leftLegPivot.rotation.x = 0.12;
        bowler.rightLegPivot.rotation.x = -0.12;
        bowler.skeleton.kneeL.rotation.x = 0.10;
        bowler.skeleton.kneeR.rotation.x = 0.08;
        bowler.handBall.visible = false;
      }
    } else {
      // Ready stance breathing idle
      const idle = Math.sin(nowS * 2.2) * 0.03;
      bowler.root.position.set(sideX, 0, startZ);
      bowler.root.rotation.y = 0;
      bowler.body.rotation.y = 0;
      bowler.body.rotation.x = idle;
      bowler.leftArmPivot.rotation.x = idle * 2;
      bowler.rightArmPivot.rotation.x = 0.15 + idle;
      bowler.rightArmPivot.rotation.z = isSpin ? -0.12 : 0;
      bowler.skeleton.forearmL.rotation.x = -0.28;
      bowler.skeleton.forearmR.rotation.x = -0.35;
      bowler.leftLegPivot.rotation.x = 0;
      bowler.rightLegPivot.rotation.x = 0;
      bowler.skeleton.kneeL.rotation.x = 0.04;
      bowler.skeleton.kneeR.rotation.x = 0.04;
      bowler.handBall.visible = true;
    }
  };

  const updateNonStriker = (state: RenderState, nowS: number) => {
    const activeSide = state.delivery?.side ?? state.bowlingSide;
    // Stand opposite the bowler's run-up lane beside the popping crease
    const homeX = activeSide === 'around' ? 1.18 : -1.18;
    const creaseZ = -PITCH_HALF_LEN + 1.15;
    const farCreaseZ = CREASE_Z - 1.1;

    if (state.phase === 'runup' || state.phase === 'bowling_release') {
      const p =
        state.phase === 'bowling_release'
          ? Math.min(1, Math.max(0, state.bowlingRunupProgress ?? 0))
          : state.phaseProgress;
      // Backing up smoothly at the non-striker end
      const walkStride = Math.sin(p * Math.PI * 3.5);
      nonStriker.root.position.set(homeX, Math.abs(walkStride) * 0.03, creaseZ + p * 1.45);
      nonStriker.root.rotation.y = 0;
      nonStriker.body.rotation.x = 0.10;
      nonStriker.leftLegPivot.rotation.x = walkStride * 0.28;
      nonStriker.rightLegPivot.rotation.x = -walkStride * 0.28;
      nonStriker.leftArmPivot.rotation.x = -walkStride * 0.22;
      nonStriker.rightArmPivot.rotation.x = -0.35 + walkStride * 0.18;
    } else if (state.phase === 'flight') {
      const readyBob = Math.sin(nowS * 6.5) * 0.025;
      nonStriker.root.position.set(homeX, Math.max(0, readyBob), creaseZ + 1.55);
      nonStriker.root.rotation.y = 0;
      nonStriker.body.rotation.x = 0.16;
      nonStriker.leftLegPivot.rotation.x = -0.18;
      nonStriker.rightLegPivot.rotation.x = 0.22;
      nonStriker.leftArmPivot.rotation.x = -0.25;
      nonStriker.rightArmPivot.rotation.x = -0.45;
    } else if (
      !isPracticeScene &&
      state.phase === 'result' &&
      state.outcome &&
      state.outcome.runs >= 1 &&
      state.outcome.runs <= 3 &&
      state.outcome.distanceM > 2 &&
      !state.outcome.isFour &&
      !state.outcome.isSix &&
      !state.outcome.isWide &&
      state.outcome.dismissal === null
    ) {
      // Sprint realistically between the wickets strictly on hit 1, 2, or 3 runs (never on 4s or 6s)
      const p = Math.min(1, state.phaseProgress);
      const laps = state.outcome.runs;
      const rawLap = p * laps;
      const lapIdx = Math.min(laps - 1, Math.floor(rawLap));
      const u = rawLap - lapIdx;
      const goingToStriker = lapIdx % 2 === 0;
      const z = goingToStriker
        ? THREE.MathUtils.lerp(creaseZ + 1.4, farCreaseZ, u)
        : THREE.MathUtils.lerp(farCreaseZ, creaseZ + 0.4, u);
      const runFreq = Math.PI * (laps === 1 ? 8 : 11);
      const stride = Math.sin(p * runFreq);
      nonStriker.root.position.set(homeX * 0.92, Math.abs(stride) * 0.11, z);
      nonStriker.root.rotation.y = goingToStriker ? 0 : Math.PI;
      nonStriker.body.rotation.x = 0.24;
      nonStriker.leftLegPivot.rotation.x = stride * 0.78;
      nonStriker.rightLegPivot.rotation.x = -stride * 0.78;
      nonStriker.leftArmPivot.rotation.x = -stride * 0.68;
      nonStriker.rightArmPivot.rotation.x = -0.58 + stride * 0.35;
    } else {
      // Relaxed idle stance tapping bat beside bowler's stumps
      const tap = Math.sin(nowS * 2.8) * 0.05;
      nonStriker.root.position.set(homeX, 0, creaseZ);
      nonStriker.root.rotation.y = 0;
      nonStriker.body.rotation.x = 0.04;
      nonStriker.leftLegPivot.rotation.x = 0;
      nonStriker.rightLegPivot.rotation.x = 0;
      nonStriker.leftArmPivot.rotation.x = tap * 0.6;
      nonStriker.rightArmPivot.rotation.x = -0.18 + tap;
    }
  };

  const _strikerHandL = new THREE.Vector3();
  const _strikerHandR = new THREE.Vector3();
  const _strikerMid = new THREE.Vector3();
  const _strikerGripOff = new THREE.Vector3();

  const updateStrikerBatter = (state: RenderState, nowS: number) => {
    if (state.role !== 'bowling') {
      strikerActor.root.visible = false;
      return;
    }
    strikerActor.root.visible = true;
    // Mirror stance X by opponent handedness: RHB stands leg-side (-X), LHB stands (+X)
    const mirror = state.opponentHandedness === 'RHB' ? 1 : -1;
    const isRunning =
      !isPracticeScene &&
      state.phase === 'result' &&
      state.phaseProgress >= 0.24 &&
      Boolean(
        state.outcome &&
          state.outcome.runs >= 1 &&
          state.outcome.runs <= 3 &&
          state.outcome.distanceM > 2 &&
          !state.outcome.isSix &&
          !state.outcome.isFour &&
          !state.outcome.isWide &&
          state.outcome.dismissal === null
      );

    const glbRest = strikerActor.isGlbActive ? strikerActor.glbRestPose : null;

    if (isRunning && state.outcome) {
      const p = Math.min(1, Math.max(0, (state.phaseProgress - 0.24) / 0.76));
      const laps = Math.min(3, Math.max(1, state.outcome.runs));
      const rawLap = p * laps;
      const lapIdx = Math.min(laps - 1, Math.floor(rawLap));
      const u = rawLap - lapIdx;
      const goingToBowler = lapIdx % 2 === 0;
      const activeSide = state.delivery?.side ?? state.bowlingSide;
      const laneX = activeSide === 'around' ? -0.92 : 0.92;
      const bowlerCreaseZ = -PITCH_HALF_LEN + 1.15;
      const z = goingToBowler
        ? THREE.MathUtils.lerp(CREASE_Z - 0.15, bowlerCreaseZ, u)
        : THREE.MathUtils.lerp(bowlerCreaseZ, CREASE_Z - 0.15, u);
      const stride = Math.sin(p * Math.PI * (laps === 1 ? 8 : 12));
      strikerActor.root.position.set(laneX, Math.abs(stride) * 0.10, z);
      strikerActor.root.rotation.y = goingToBowler ? Math.PI : 0;
      if (glbRest) {
        strikerActor.skeleton.pelvis.position.y = glbRest.pelvisY;
        strikerActor.skeleton.thighL.rotation.set(stride * 0.72, 0, glbRest.thighL.z);
        strikerActor.skeleton.thighR.rotation.set(-stride * 0.72, 0, glbRest.thighR.z);
        strikerActor.skeleton.footL.rotation.set(0, 0, glbRest.footL.z);
        strikerActor.skeleton.footR.rotation.set(0, 0, glbRest.footR.z);
        strikerActor.skeleton.upperArmL.rotation.set(mirror === 1 ? -stride * 0.52 : -0.18, 0, glbRest.upperArmL.z - (mirror === -1 ? 0.08 : 0));
        strikerActor.skeleton.upperArmR.rotation.set(mirror === -1 ? stride * 0.52 : -0.18, 0, glbRest.upperArmR.z + (mirror === 1 ? 0.08 : 0));
        strikerActor.skeleton.forearmL.rotation.set(mirror === 1 ? -0.62 : -0.36, 0, glbRest.forearmL.z);
        strikerActor.skeleton.forearmR.rotation.set(mirror === -1 ? -0.62 : -0.36, 0, glbRest.forearmR.z);
      } else {
        strikerActor.skeleton.thighL.rotation.x = stride * 0.72;
        strikerActor.skeleton.thighR.rotation.x = -stride * 0.72;
      }
      strikerActor.skeleton.kneeL.rotation.x = Math.max(0.08, -stride * 0.72);
      strikerActor.skeleton.kneeR.rotation.x = Math.max(0.08, stride * 0.72);
      strikerActor.skeleton.spine.rotation.x = 0.24;
      strikerActor.skeleton.spine.rotation.y = 0;
      if (glbRest) {
        strikerActor.batPivot.rotation.set(-0.35 + stride * 0.14, mirror * 0.18, mirror * -0.14);
        strikerActor.root.updateMatrixWorld(true);
        const carryHand = mirror === 1 ? strikerActor.skeleton.handR : strikerActor.skeleton.handL;
        carryHand.getWorldPosition(_strikerMid);
        strikerActor.root.worldToLocal(_strikerMid);
        _strikerGripOff.set(0, -0.09, 0).applyEuler(strikerActor.batPivot.rotation);
        strikerActor.batPivot.position.copy(_strikerMid).sub(_strikerGripOff);
        strikerActor.batPivot.position.x += 0.045 * mirror;
      } else {
        strikerActor.batPivot.rotation.set(-0.55 + stride * 0.25, mirror * 0.2, mirror * -0.15);
        strikerActor.batPivot.position.set(0.18 * mirror, 0.98, 0.22);
      }
      return;
    }

    strikerActor.root.position.set(-0.34 * mirror, 0, CREASE_Z - 0.10);
    strikerActor.root.rotation.y = Math.PI;
    if (glbRest) {
      strikerActor.skeleton.pelvis.position.y = glbRest.pelvisY + 0.014;
      strikerActor.skeleton.thighL.rotation.set(0, 0, glbRest.thighL.z);
      strikerActor.skeleton.thighR.rotation.set(0, 0, glbRest.thighR.z);
      strikerActor.skeleton.footL.rotation.set(0, 0, glbRest.footL.z);
      strikerActor.skeleton.footR.rotation.set(0, 0, glbRest.footR.z);
    } else {
      strikerActor.skeleton.thighL.rotation.x = 0;
      strikerActor.skeleton.thighR.rotation.x = 0;
    }
    strikerActor.skeleton.kneeL.rotation.x = 0.08;
    strikerActor.skeleton.kneeR.rotation.x = 0.08;

    const alignGlbHandsOnBat = () => {
      strikerActor.root.updateMatrixWorld(true);
      strikerActor.skeleton.handL.getWorldPosition(_strikerHandL);
      strikerActor.skeleton.handR.getWorldPosition(_strikerHandR);
      _strikerMid.addVectors(_strikerHandL, _strikerHandR).multiplyScalar(0.5);
      strikerActor.root.worldToLocal(_strikerMid);
      _strikerGripOff.set(0, -0.10, 0).applyEuler(strikerActor.batPivot.rotation);
      strikerActor.batPivot.position.copy(_strikerMid).sub(_strikerGripOff);
    };

    const sw = state.phase === 'result' ? Math.min(1, Math.max(0, state.swingAnimProgress)) : 0;
    const isFlight = state.phase === 'flight';
    const flightP = isFlight ? Math.min(1, Math.max(0, state.phaseProgress)) : 0;

    if (sw > 0.01 && state.outcome) {
      const out = state.outcome;
      const zone = out.shotZone ?? state.activeShotZone;
      const isLeave = zone === null || out.shotLabel.includes('Leave');
      const isDefense = out.shotLabel.includes('Defense');
      const isBowled = out.dismissal === 'BOWLED';
      const isMiss = out.contactResult === 'MISS' && !isLeave && !isBowled;
      const isLoft = out.lofted || out.isSix;

      // Smooth punchy attack -> held follow-through curve
      const attack = Math.min(1, sw / 0.38);
      const follow = THREE.MathUtils.smoothstep(sw, 0, 0.72);
      const easeOut = 1 - Math.pow(1 - Math.min(1, sw * 1.18), 3);
      const arc = Math.sin(Math.min(1, sw * 1.05) * Math.PI);

      // Default front-foot straight drive kinematics
      let rootShiftX = -0.34 * mirror;
      let rootShiftZ = CREASE_Z - 0.10;
      let rootYaw = Math.PI;
      let spineX = 0.16;
      let spineY = 0;
      let thighLX = -0.26;
      let thighRX = 0.22;
      let kneeLX = 0.24;
      let kneeRX = 0.10;
      let armLX = -0.68;
      let armRX = -0.64;
      let armLZ = 0.36;
      let armRZ = -0.36;
      let foreLX = -0.52;
      let foreRX = -0.48;
      let batX = -0.65;
      let batY = 0;
      let batZ = -0.18;
      let batPosX = 0.18 * mirror;
      let batPosY = 0.96;
      let batPosZ = 0.28;

      if (isLeave) {
        // Calm shoulder-arms leave watching the ball sail past outside off
        rootShiftX = (-0.34 + 0.08 * easeOut) * mirror;
        spineX = 0.08;
        spineY = mirror * 0.26 * easeOut;
        thighLX = -0.14 * easeOut;
        thighRX = 0.12 * easeOut;
        kneeLX = 0.14;
        kneeRX = 0.12;
        armLX = -1.25 * easeOut - 0.32 * (1 - easeOut);
        armRX = -1.22 * easeOut - 0.32 * (1 - easeOut);
        armLZ = 0.48;
        armRZ = -0.48;
        foreLX = -0.68;
        foreRX = -0.68;
        batX = 0.42 + easeOut * 0.55;
        batY = mirror * 0.38;
        batZ = mirror * -0.48;
        batPosX = 0.22 * mirror;
        batPosY = 1.18 + easeOut * 0.12;
        batPosZ = 0.14;
      } else if (isBowled) {
        // Late swing beaten on the inside + torso recoil watching stumps shatter
        const recoil = THREE.MathUtils.smoothstep(sw, 0.25, 0.85);
        rootShiftZ = CREASE_Z - 0.12 - recoil * 0.18;
        spineX = 0.22 - recoil * 0.28;
        spineY = mirror * (-0.38 * easeOut + recoil * 0.52);
        thighLX = -0.34;
        thighRX = 0.26;
        kneeLX = 0.32;
        kneeRX = 0.16;
        armLX = -0.62 - arc * 0.45 + recoil * 0.32;
        armRX = -0.58 - arc * 0.48 + recoil * 0.36;
        foreLX = -0.58;
        foreRX = -0.56;
        batX = -0.78 - arc * 0.68 + recoil * 0.44;
        batY = mirror * -0.25;
        batZ = mirror * 0.22;
        batPosY = 0.92;
        batPosZ = 0.32;
      } else if (isMiss) {
        // Play-and-miss: awkward reach & late flash past the line, slight lean
        rootShiftX = (-0.34 - 0.10 * arc) * mirror;
        rootShiftZ = CREASE_Z - 0.18 * arc;
        spineX = 0.24 + arc * 0.12;
        spineY = mirror * 0.34 * easeOut;
        thighLX = -0.36 * attack;
        thighRX = 0.24 * attack;
        kneeLX = 0.32;
        kneeRX = 0.14;
        armLX = -0.72 - arc * 0.52;
        armRX = -0.68 - arc * 0.54;
        batX = -0.58 - easeOut * 0.95;
        batY = mirror * 0.35 * easeOut;
        batZ = mirror * -0.28;
        batPosX = (0.18 - 0.14 * easeOut) * mirror;
        batPosY = 0.98;
        batPosZ = 0.34 + arc * 0.18;
      } else if (isDefense) {
        // Soft dead-bat defensive block right under the eyes
        rootShiftZ = CREASE_Z - 0.34 * easeOut;
        spineX = 0.26 + easeOut * 0.08;
        spineY = mirror * 0.08;
        thighLX = -0.36 * easeOut;
        thighRX = 0.28 * easeOut;
        kneeLX = 0.34;
        kneeRX = 0.12;
        armLX = -0.62 - easeOut * 0.22;
        armRX = -0.58 - easeOut * 0.20;
        foreLX = -0.52;
        foreRX = -0.48;
        batX = 0.08 - easeOut * 0.38;
        batY = mirror * 0.06;
        batZ = 0;
        batPosX = 0.08 * mirror;
        batPosY = 0.84;
        batPosZ = 0.38;
      } else if (zone === 'back_leg') {
        // Pull / Hook shot: deep back-foot pivot + chest-high horizontal swivel across the line
        rootShiftZ = CREASE_Z + 0.24 * easeOut;
        rootYaw = Math.PI - mirror * 0.42 * follow;
        spineX = 0.04 - arc * 0.12;
        spineY = mirror * (-0.34 + 1.05 * easeOut);
        thighLX = 0.18 * easeOut;
        thighRX = -0.32 * easeOut;
        kneeLX = 0.18;
        kneeRX = 0.28;
        armLX = -0.82 - follow * 0.58;
        armRX = -0.78 - follow * 0.62;
        armLZ = 0.48 + mirror * 0.14;
        armRZ = -0.48 + mirror * 0.14;
        foreLX = -0.58 - follow * 0.18;
        foreRX = -0.56 - follow * 0.20;
        batX = -0.42 - follow * 0.62;
        batY = mirror * (-0.95 + 1.75 * easeOut);
        batZ = mirror * (1.05 - easeOut * 0.25);
        batPosX = (0.14 - 0.36 * easeOut) * mirror;
        batPosY = 1.24 + arc * 0.16;
        batPosZ = 0.26 + arc * 0.12;
      } else if (zone === 'back_off') {
        // Cut shot: back-foot transfer + slashing blade past point
        rootShiftX = (-0.34 + 0.16 * easeOut) * mirror;
        rootShiftZ = CREASE_Z + 0.22 * easeOut;
        rootYaw = Math.PI + mirror * 0.26 * follow;
        spineX = 0.12;
        spineY = mirror * (0.38 - 0.92 * easeOut);
        thighLX = 0.16 * easeOut;
        thighRX = -0.28 * easeOut;
        kneeLX = 0.18;
        kneeRX = 0.26;
        armLX = -0.74 - arc * 0.46;
        armRX = -0.72 - arc * 0.48;
        armLZ = 0.52;
        armRZ = -0.52;
        batX = -0.36 - follow * 0.44;
        batY = mirror * (0.85 - 1.35 * easeOut);
        batZ = mirror * -1.08;
        batPosX = (0.18 + 0.28 * easeOut) * mirror;
        batPosY = 1.06 + arc * 0.10;
        batPosZ = 0.22 + arc * 0.14;
      } else if (zone === 'front_off') {
        // Cover Drive: classic deep front-foot lunge & flowing off-side high elbow follow-through
        rootShiftX = (-0.34 - 0.16 * easeOut) * mirror;
        rootShiftZ = CREASE_Z - 0.44 * easeOut;
        spineX = 0.22 + arc * 0.08;
        spineY = mirror * (-0.18 - 0.36 * follow);
        thighLX = -0.50 * easeOut;
        thighRX = 0.36 * easeOut;
        kneeLX = 0.42;
        kneeRX = 0.14;
        armLX = -0.76 - follow * (isLoft ? 0.96 : 0.72);
        armRX = -0.72 - follow * (isLoft ? 0.92 : 0.68);
        batX = -0.42 - follow * (isLoft ? 1.85 : 1.48);
        batY = mirror * (-0.32 * easeOut);
        batZ = mirror * (-0.28 - 0.22 * follow);
        batPosX = (0.16 + 0.14 * easeOut) * mirror;
        batPosY = 0.96 + follow * (isLoft ? 0.44 : 0.26);
        batPosZ = 0.34 + arc * 0.18;
      } else if (zone === 'front_leg') {
        // Wristy Flick / Whip across to mid-wicket / fine leg
        rootShiftZ = CREASE_Z - 0.34 * easeOut;
        spineX = 0.18 + arc * 0.06;
        spineY = mirror * (0.58 * easeOut);
        thighLX = -0.42 * easeOut;
        thighRX = 0.28 * easeOut;
        kneeLX = 0.36;
        kneeRX = 0.12;
        armLX = -0.68 - follow * 0.74;
        armRX = -0.66 - follow * 0.76;
        batX = -0.48 - follow * 1.45;
        batY = mirror * 0.64 * easeOut;
        batZ = mirror * 0.42 * follow;
        batPosX = (0.16 - 0.28 * easeOut) * mirror;
        batPosY = 0.94 + follow * (isLoft ? 0.42 : 0.24);
        batPosZ = 0.34 + arc * 0.16;
      } else if (zone === 'back_middle') {
        // Compact upright back-foot punch
        rootShiftZ = CREASE_Z + 0.18 * easeOut;
        spineX = 0.10 + arc * 0.06;
        spineY = mirror * 0.12 * easeOut;
        thighLX = 0.14 * easeOut;
        thighRX = -0.22 * easeOut;
        kneeLX = 0.16;
        kneeRX = 0.22;
        armLX = -0.64 - follow * (isLoft ? 0.92 : 0.64);
        armRX = -0.62 - follow * (isLoft ? 0.88 : 0.62);
        batX = -0.32 - follow * (isLoft ? 1.65 : 1.18);
        batY = mirror * 0.12 * easeOut;
        batZ = mirror * -0.10;
        batPosX = 0.14 * mirror;
        batPosY = 0.98 + follow * (isLoft ? 0.36 : 0.20);
        batPosZ = 0.30 + arc * 0.14;
      } else {
        // Straight / On Drive (with extra explosive high follow-through on loft/six)
        rootShiftZ = CREASE_Z - 0.42 * easeOut;
        spineX = 0.18 + arc * 0.08;
        spineY = mirror * 0.18 * follow;
        thighLX = -0.46 * easeOut;
        thighRX = 0.32 * easeOut;
        kneeLX = 0.40;
        kneeRX = 0.12;
        armLX = -0.72 - follow * (isLoft ? 1.05 : 0.78);
        armRX = -0.70 - follow * (isLoft ? 1.02 : 0.76);
        batX = -0.38 - follow * (isLoft ? 1.98 : 1.56);
        batY = mirror * 0.16 * follow;
        batZ = mirror * -0.14;
        batPosX = 0.16 * mirror;
        batPosY = 0.96 + follow * (isLoft ? 0.48 : 0.28);
        batPosZ = 0.36 + arc * 0.16;
      }

      strikerActor.root.position.set(rootShiftX, 0, rootShiftZ);
      strikerActor.root.rotation.y = rootYaw;
      strikerActor.skeleton.spine.rotation.x = spineX;
      strikerActor.skeleton.spine.rotation.y = spineY;
      if (glbRest) {
        strikerActor.skeleton.thighL.rotation.set(mirror === 1 ? thighLX : thighRX, 0, glbRest.thighL.z);
        strikerActor.skeleton.thighR.rotation.set(mirror === 1 ? thighRX : thighLX, 0, glbRest.thighR.z);
        strikerActor.skeleton.kneeL.rotation.x = mirror === 1 ? kneeLX : kneeRX;
        strikerActor.skeleton.kneeR.rotation.x = mirror === 1 ? kneeRX : kneeLX;
        strikerActor.skeleton.upperArmL.rotation.set(armLX, 0, armLZ + mirror * 0.08);
        strikerActor.skeleton.upperArmR.rotation.set(armRX, 0, armRZ + mirror * 0.08);
        strikerActor.skeleton.forearmL.rotation.set(foreLX, 0, glbRest.forearmL.z + 0.08);
        strikerActor.skeleton.forearmR.rotation.set(foreRX, 0, glbRest.forearmR.z - 0.08);
        strikerActor.batPivot.rotation.set(batX, batY, batZ);
        alignGlbHandsOnBat();
      } else {
        strikerActor.skeleton.thighL.rotation.x = mirror === 1 ? thighLX : thighRX;
        strikerActor.skeleton.thighR.rotation.x = mirror === 1 ? thighRX : thighLX;
        strikerActor.skeleton.kneeL.rotation.x = mirror === 1 ? kneeLX : kneeRX;
        strikerActor.skeleton.kneeR.rotation.x = mirror === 1 ? kneeRX : kneeLX;
        strikerActor.skeleton.upperArmL.rotation.set(armLX, 0, armLZ * 0.65);
        strikerActor.skeleton.upperArmR.rotation.set(armRX, 0, armRZ * 0.65);
        strikerActor.batPivot.rotation.set(batX, batY, batZ);
        strikerActor.batPivot.position.set(batPosX, batPosY, batPosZ);
      }
    } else if (isFlight) {
      // Realistic anticipation during ball flight: crouch -> bat pickup/high backlift -> footwork step!
      const coil = THREE.MathUtils.smoothstep(flightP, 0.22, 0.92);
      const step = THREE.MathUtils.smoothstep(flightP, 0.56, 0.98);
      const isShort = state.delivery?.lengthBand === 'short' || state.delivery?.kind === 'bouncer';
      const delX = state.delivery ? (state.opponentHandedness === 'RHB' ? state.delivery.bounceX : -state.delivery.bounceX) : 0;
      const trackSide = THREE.MathUtils.clamp(delX, -1, 1);

      const footZShift = isShort ? 0.16 * step : -0.20 * step;
      const strideL = isShort ? 0.12 * step : -0.28 * step;
      const strideR = isShort ? -0.22 * step : 0.18 * step;

      strikerActor.root.position.set(-0.34 * mirror - trackSide * 0.08 * step * mirror, 0, CREASE_Z - 0.10 + footZShift);
      strikerActor.root.rotation.y = Math.PI;
      strikerActor.skeleton.spine.rotation.x = 0.15 + coil * 0.08;
      strikerActor.skeleton.spine.rotation.y = mirror * (-coil * 0.28 - trackSide * 0.14 * step);
      strikerActor.skeleton.kneeL.rotation.x = 0.10 + coil * 0.14 + (isShort ? 0 : 0.08 * step);
      strikerActor.skeleton.kneeR.rotation.x = 0.10 + coil * 0.14 + (isShort ? 0.10 * step : 0);

      if (glbRest) {
        strikerActor.skeleton.thighL.rotation.set(mirror === 1 ? strideL : strideR, 0, glbRest.thighL.z);
        strikerActor.skeleton.thighR.rotation.set(mirror === 1 ? strideR : strideL, 0, glbRest.thighR.z);
        strikerActor.skeleton.upperArmL.rotation.set(-0.48 + coil * 0.26 - step * 0.18, 0, 0.36 + mirror * 0.08);
        strikerActor.skeleton.upperArmR.rotation.set(-0.48 + coil * 0.28 - step * 0.20, 0, -0.36 + mirror * 0.08);
        strikerActor.skeleton.forearmL.rotation.set(-0.36 - coil * 0.32, 0, glbRest.forearmL.z + 0.08);
        strikerActor.skeleton.forearmR.rotation.set(-0.36 - coil * 0.32, 0, glbRest.forearmR.z - 0.08);
        strikerActor.batPivot.rotation.set(0.24 + coil * 0.56 - step * 0.22, mirror * (0.20 + coil * 0.24), mirror * (-0.06 - coil * 0.12));
        alignGlbHandsOnBat();
      } else {
        strikerActor.skeleton.thighL.rotation.x = mirror === 1 ? strideL : strideR;
        strikerActor.skeleton.thighR.rotation.x = mirror === 1 ? strideR : strideL;
        strikerActor.skeleton.upperArmL.rotation.set(-0.56 + coil * 0.34, 0, 0.24);
        strikerActor.skeleton.upperArmR.rotation.set(-0.52 + coil * 0.36, 0, -0.24);
        strikerActor.batPivot.rotation.set(0.18 + coil * 0.62 - step * 0.20, mirror * (0.22 + coil * 0.26), mirror * -0.18);
        strikerActor.batPivot.position.set(0.18 * mirror, 0.94 + coil * 0.16, 0.24 - coil * 0.12);
      }
    } else {
      const tap = Math.sin(nowS * 3.1) * 0.025;
      strikerActor.skeleton.spine.rotation.x = 0.14;
      strikerActor.skeleton.spine.rotation.y = 0;
      if (glbRest) {
        // Two-handed batting grip converging cleanly in front of the waist
        strikerActor.skeleton.upperArmL.rotation.set(-0.48 + (mirror === -1 ? tap * 0.5 : 0), 0, 0.36 + mirror * 0.08);
        strikerActor.skeleton.upperArmR.rotation.set(-0.48 + (mirror === 1 ? tap * 0.5 : 0), 0, -0.36 + mirror * 0.08);
        strikerActor.skeleton.forearmL.rotation.set(-0.34, 0, glbRest.forearmL.z + 0.08);
        strikerActor.skeleton.forearmR.rotation.set(-0.34, 0, glbRest.forearmR.z - 0.08);
        strikerActor.batPivot.rotation.set(0.24 + tap, mirror * 0.20, mirror * -0.06);
        alignGlbHandsOnBat();
      } else {
        strikerActor.skeleton.upperArmL.rotation.set(-0.56, 0, 0.24);
        strikerActor.skeleton.upperArmR.rotation.set(-0.52 + tap * 0.8, 0, -0.24);
        strikerActor.batPivot.rotation.set(0.18 + tap, mirror * 0.22, mirror * -0.15);
        strikerActor.batPivot.position.set(0.18 * mirror, 0.94, 0.24);
      }
    }
  };

  const updateWicketkeeper = (
    state: RenderState,
    ballActive: boolean,
    ballPos: THREE.Vector3,
    nowS: number,
    throwTarget: THREE.Vector3 | null
  ) => {
    const catchPlan = state.phase === 'result' ? getCatchTrajectoryPlan(state.outcome, state.delivery) : null;
    const isKeeperCatch = Boolean(catchPlan && catchPlan.kind === 'keeper');
    if (state.role !== 'bowling' && !isKeeperCatch) {
      wicketkeeper.root.visible = false;
      return;
    }
    wicketkeeper.root.visible = true;
    const isSpin = state.delivery?.style === 'spin';
    const activeHand = state.role === 'batting' ? state.handedness : state.opponentHandedness;
    const mirror = activeHand === 'RHB' ? 1 : -1;
    const baseZ = isSpin ? PITCH_HALF_LEN + 1.55 : PITCH_HALF_LEN + 3.45;
    const defaultStartX = -0.18 * mirror;

    if (isKeeperCatch && catchPlan) {
      const p = Math.min(1, Math.max(0, state.phaseProgress));
      const cm = catchPlan.catchMomentFrac;
      const reachT = THREE.MathUtils.smoothstep(p, 0.04, cm);
      const cushion = THREE.MathUtils.smoothstep(p, cm, cm + 0.14);
      const celebrateT = THREE.MathUtils.smoothstep(p, cm + 0.14, cm + 0.26);

      const kx = THREE.MathUtils.lerp(defaultStartX, catchPlan.targetX, reachT);
      const diveDx = catchPlan.targetX - defaultStartX;
      const diveSign = diveDx === 0 ? 0 : Math.sign(diveDx);
      const diveMag = Math.min(1, Math.abs(diveDx) / 0.85);
      const leanAngle = -diveSign * diveMag * 0.34 * reachT * (1 - celebrateT);

      wicketkeeper.root.position.set(kx, 0, catchPlan.targetZ);
      wicketkeeper.root.rotation.set(0, Math.PI, 0);

      if (p < cm) {
        // Lateral lunge/dive with gloves open toward the edge trajectory
        wicketkeeper.skeleton.pelvis.position.y =
          wicketkeeper.basePelvisY - 0.08 * diveMag * reachT;
        wicketkeeper.skeleton.spine.rotation.set(0.18 * (1 - reachT * 0.4), 0, leanAngle);
        wicketkeeper.skeleton.head.rotation.set(-0.08, THREE.MathUtils.clamp(-diveDx * 0.25, -0.35, 0.35), 0);
        const reachArmX = THREE.MathUtils.lerp(-0.42, -1.36, reachT);
        const reachForeX = THREE.MathUtils.lerp(-0.45, -0.58, reachT);
        wicketkeeper.skeleton.upperArmL.rotation.set(reachArmX, 0, THREE.MathUtils.lerp(0.16, 0.08, reachT));
        wicketkeeper.skeleton.upperArmR.rotation.set(reachArmX, 0, THREE.MathUtils.lerp(-0.16, -0.08, reachT));
        wicketkeeper.skeleton.forearmL.rotation.set(reachForeX, 0, 0);
        wicketkeeper.skeleton.forearmR.rotation.set(reachForeX, 0, 0);
        wicketkeeper.skeleton.kneeL.rotation.x = 0.22 + diveMag * 0.18 * reachT;
        wicketkeeper.skeleton.kneeR.rotation.x = 0.22 + diveMag * 0.18 * reachT;
      } else if (p < cm + 0.14) {
        // Soft-hands catch cushion: snap gloves shut and pull safely into chest
        const absorb = Math.sin(cushion * Math.PI);
        wicketkeeper.skeleton.pelvis.position.y =
          wicketkeeper.basePelvisY - 0.12 * absorb - 0.05 * diveMag * (1 - cushion);
        wicketkeeper.skeleton.spine.rotation.set(0.14 - cushion * 0.10, 0, leanAngle);
        wicketkeeper.skeleton.head.rotation.set(0.06, 0, 0);
        wicketkeeper.skeleton.upperArmL.rotation.set(
          THREE.MathUtils.lerp(-1.36, -0.84, cushion),
          0,
          THREE.MathUtils.lerp(0.08, 0.03, cushion)
        );
        wicketkeeper.skeleton.upperArmR.rotation.set(
          THREE.MathUtils.lerp(-1.36, -0.84, cushion),
          0,
          THREE.MathUtils.lerp(-0.08, -0.03, cushion)
        );
        wicketkeeper.skeleton.forearmL.rotation.set(THREE.MathUtils.lerp(-0.58, -1.38, cushion), 0, 0);
        wicketkeeper.skeleton.forearmR.rotation.set(THREE.MathUtils.lerp(-0.58, -1.38, cushion), 0, 0);
        wicketkeeper.skeleton.kneeL.rotation.x = 0.24 + absorb * 0.24;
        wicketkeeper.skeleton.kneeR.rotation.x = 0.24 + absorb * 0.24;
      } else {
        // Rise & hold ball aloft in celebration
        const pump = Math.sin(nowS * 6.0);
        wicketkeeper.skeleton.pelvis.position.y = wicketkeeper.basePelvisY + Math.abs(pump) * 0.018 * celebrateT;
        wicketkeeper.skeleton.spine.rotation.set(-0.05 * celebrateT, 0, 0);
        wicketkeeper.skeleton.head.rotation.set(-0.12 * celebrateT, 0, 0);
        wicketkeeper.skeleton.upperArmL.rotation.set(
          THREE.MathUtils.lerp(-0.84, -0.42, celebrateT),
          0,
          0.16
        );
        wicketkeeper.skeleton.upperArmR.rotation.set(
          THREE.MathUtils.lerp(-0.84, -2.28 + pump * 0.12, celebrateT),
          0,
          THREE.MathUtils.lerp(-0.03, -0.18, celebrateT)
        );
        wicketkeeper.skeleton.forearmL.rotation.set(-0.72, 0, 0);
        wicketkeeper.skeleton.forearmR.rotation.set(THREE.MathUtils.lerp(-1.38, -0.34, celebrateT), 0, 0);
        wicketkeeper.skeleton.kneeL.rotation.x = 0.08;
        wicketkeeper.skeleton.kneeR.rotation.x = 0.08;
      }
      return;
    }

    const lp = state.outcome && isFieldedReturnBall(state.outcome) ? getResultBallLandingPoint(state.outcome) : null;
    const isCatchingThrow = Boolean(
      state.phase === 'result' &&
        throwTarget &&
        lp &&
        state.outcome &&
        state.outcome.runs === 1 &&
        lp.z > 2
    );
    const trackX = isCatchingThrow
      ? 0
      : ballActive
        ? THREE.MathUtils.clamp(ballPos.x * 0.62, -1.75, 1.75)
        : defaultStartX;
    wicketkeeper.root.position.set(trackX, 0, baseZ);
    if (isCatchingThrow && lp) {
      const p = Math.min(1, Math.max(0, state.phaseProgress));
      const readyT = THREE.MathUtils.smoothstep(p, 0.56, 0.78);
      const catchT = THREE.MathUtils.smoothstep(p, 0.90, 0.97);
      const recoil = Math.sin(Math.min(1, Math.max(0, (p - 0.91) / 0.09)) * Math.PI);
      wicketkeeper.root.lookAt(lp.x, 0, lp.z);
      wicketkeeper.skeleton.pelvis.position.y = wicketkeeper.basePelvisY - 0.04 * readyT - recoil * 0.05;
      wicketkeeper.skeleton.spine.rotation.set(0.16 * readyT - 0.14 * catchT, 0, 0);
      wicketkeeper.skeleton.head.rotation.set(0, 0, 0);
      const armX = THREE.MathUtils.lerp(THREE.MathUtils.lerp(-0.34, -1.20, readyT), -0.76, catchT);
      const foreX = THREE.MathUtils.lerp(THREE.MathUtils.lerp(-0.42, -0.60, readyT), -1.10, catchT);
      wicketkeeper.skeleton.upperArmL.rotation.set(armX, 0, THREE.MathUtils.lerp(0.16, 0.06, catchT));
      wicketkeeper.skeleton.upperArmR.rotation.set(armX, 0, THREE.MathUtils.lerp(-0.16, -0.06, catchT));
      wicketkeeper.skeleton.forearmL.rotation.set(foreX, 0, 0);
      wicketkeeper.skeleton.forearmR.rotation.set(foreX, 0, 0);
      return;
    }
    wicketkeeper.root.rotation.set(0, Math.PI, 0);
    const isGatheringMiss =
      state.phase === 'result' && Boolean(state.outcome && state.outcome.distanceM <= 2 && state.outcome.dismissal !== 'BOWLED');
    const gather = isGatheringMiss ? Math.sin(Math.min(1, state.phaseProgress * 2.4) * Math.PI) : 0;
    const readyBob = Math.sin(nowS * 4.2) * 0.015;
    const readySway = Math.sin(nowS * 2.1) * 0.03;
    wicketkeeper.skeleton.pelvis.position.y = wicketkeeper.basePelvisY + readyBob - gather * 0.06;
    wicketkeeper.skeleton.spine.rotation.set(0.14 + gather * 0.16 + Math.sin(nowS * 2.6) * 0.025, 0, 0);
    wicketkeeper.skeleton.head.rotation.set(
      0,
      ballActive ? THREE.MathUtils.clamp((ballPos.x - trackX) * 0.35, -0.35, 0.35) : readySway * 2.0,
      0
    );
    wicketkeeper.skeleton.upperArmL.rotation.set(-0.34 - gather * 0.42 - Math.abs(readyBob) * 1.4, 0, 0.14 - gather * 0.06);
    wicketkeeper.skeleton.upperArmR.rotation.set(-0.34 - gather * 0.42 - Math.abs(readyBob) * 1.4, 0, -0.14 + gather * 0.06);
    wicketkeeper.skeleton.forearmL.rotation.set(-0.42 - gather * 0.25 + readySway, 0, 0);
    wicketkeeper.skeleton.forearmR.rotation.set(-0.42 - gather * 0.25 - readySway, 0, 0);
  };

  const updateUmpire = (signal: UmpireSignal, anim: number, nowS: number) => {
    const raise = Math.min(1, Math.max(0, anim));
    let lZ = 0.08;
    let lY = 0;
    let rZ = -0.08;
    let rY = 0;
    let rX = 0;
    let lElbowX = 0;
    let rElbowX = 0;
    let rElbowZ = 0;

    if (signal === 'six') {
      lZ = THREE.MathUtils.lerp(0.08, -Math.PI + 0.12, raise);
      rZ = THREE.MathUtils.lerp(-0.08, Math.PI - 0.12, raise);
    } else if (signal === 'four') {
      // Official FOUR signal: right arm held at chest height, waving clearly across the chest centerline
      const wave = Math.sin(nowS * 9.5);
      rZ = THREE.MathUtils.lerp(-0.08, Math.PI / 2 - 0.08, raise);
      rY = THREE.MathUtils.lerp(0, -0.78 + wave * 0.80, raise);
      rElbowX = THREE.MathUtils.lerp(0, -0.35 - Math.abs(wave) * 0.22, raise);
      rElbowZ = THREE.MathUtils.lerp(0, 0.22, raise);
    } else if (signal === 'out') {
      rZ = THREE.MathUtils.lerp(-0.08, Math.PI - 0.08, raise);
    } else if (signal === 'wide') {
      lZ = THREE.MathUtils.lerp(0.08, -Math.PI / 2, raise);
      rZ = THREE.MathUtils.lerp(-0.08, Math.PI / 2, raise);
    } else if (signal === 'noball') {
      // Official NO BALL signal: one arm extended rigidly straight out horizontally
      rZ = THREE.MathUtils.lerp(-0.08, Math.PI / 2, raise);
    }

    const isIdle = signal === 'idle';
    const breath = Math.sin(nowS * 1.65);
    umpire.skeleton.spine.rotation.x = isIdle ? breath * 0.018 : 0;
    umpire.skeleton.head.rotation.y = isIdle ? Math.sin(nowS * 0.72) * 0.085 : 0;
    umpire.leftArmPivot.rotation.set(isIdle ? breath * 0.02 : 0, lY, lZ);
    umpire.rightArmPivot.rotation.set(isIdle ? -breath * 0.02 : rX, rY, rZ);
    umpire.skeleton.forearmL.rotation.set(lElbowX, 0, 0);
    umpire.skeleton.forearmR.rotation.set(rElbowX, 0, rElbowZ);
  };

  const _tmpThrowTarget = new THREE.Vector3();
  const _catchHandL = new THREE.Vector3();
  const _catchHandR = new THREE.Vector3();
  const _catchHandMid = new THREE.Vector3();

  const updateFielders = (
    state: RenderState,
    ballActive: boolean,
    ballPos: THREE.Vector3,
    nowS: number,
    throwTarget: THREE.Vector3 | null
  ): FielderActor | null => {
    const isSix = Boolean(state.outcome?.isSix);
    const isFour = Boolean(state.outcome?.isFour);
    const catchPlan = state.phase === 'result' ? getCatchTrajectoryPlan(state.outcome, state.delivery) : null;
    const isOutfieldCatch = Boolean(catchPlan && catchPlan.kind !== 'keeper');
    const isKeeperCatch = Boolean(catchPlan && catchPlan.kind === 'keeper');
    const isChase =
      state.phase === 'result' &&
      !isSix &&
      !isKeeperCatch &&
      Boolean(state.outcome && (state.outcome.distanceM > 4 || isOutfieldCatch));
    const isReturnThrow = Boolean(throwTarget && state.outcome && isFieldedReturnBall(state.outcome));
    // Stagger celebration until catch is actually completed!
    const isWicketCelebrate =
      state.phase === 'result' &&
      Boolean(state.outcome?.dismissal) &&
      (!catchPlan || state.phaseProgress >= catchPlan.catchMomentFrac);
    const isBoundaryReact =
      state.phase === 'result' &&
      !state.outcome?.dismissal &&
      (isSix || isFour);
    let nearestIdx = -1;
    let nearestDistSq = Infinity;
    let landX = ballPos.x;
    let landZ = ballPos.z;

    if (isChase && state.outcome) {
      if (isOutfieldCatch && catchPlan) {
        landX = catchPlan.targetX;
        landZ = catchPlan.targetZ;
      } else if (isReturnThrow || isFour) {
        const lp = getResultBallLandingPoint(state.outcome);
        landX = lp.x;
        landZ = lp.z;
      }
      for (let i = 0; i < fielderActors.length; i++) {
        const f = fielderActors[i];
        if (!f.root.visible) continue;
        const dx = f.baseX - landX;
        const dz = f.baseZ - landZ;
        const dSq = dx * dx + dz * dz;
        const nameMatchBoost = isOutfieldCatch && state.outcome.caughtBy === f.name && dSq < 256 ? 0.45 : 1.0;
        const score = dSq * nameMatchBoost;
        if (score < nearestDistSq) {
          nearestDistSq = score;
          nearestIdx = i;
        }
      }
    }

    const showDebugLabels = Boolean(state.showFieldDebug);
    let caughtFielderActor: FielderActor | null = null;
    for (let i = 0; i < fielderActors.length; i++) {
      const f = fielderActors[i];
      if (!f.root.visible) continue;
      f.debugSprite.visible = showDebugLabels;
      const phase = i * 1.37;
      f.skeleton.pelvis.position.y = f.basePelvisY;
      f.skeleton.head.rotation.x = 0;

      if (isChase && i === nearestIdx && ballActive) {
        const p = Math.min(1, Math.max(0, state.phaseProgress));
        if (isOutfieldCatch && catchPlan) {
          caughtFielderActor = f;
          const cm = catchPlan.catchMomentFrac;
          const arriveFrac = Math.max(0.18, cm - 0.04);
          const isCloseCatch = catchPlan.kind === 'close';
          const reachArmX = isCloseCatch ? -1.24 : -1.82;
          const reachForeX = isCloseCatch ? -0.78 : -0.68;

          if (p < arriveFrac) {
            // Stage 1: Sprint smoothly from fielding station to exact catch intercept
            const u = THREE.MathUtils.smoothstep(p, 0, arriveFrac);
            const fx = THREE.MathUtils.lerp(f.baseX, landX, u);
            const fz = THREE.MathUtils.lerp(f.baseZ, landZ, u);
            const moveDist = Math.hypot(landX - f.baseX, landZ - f.baseZ);
            const stride = moveDist > 1.2 ? Math.sin(nowS * 16) * 0.54 : Math.sin(nowS * 10) * 0.22;
            f.root.position.set(fx, Math.abs(stride) * 0.07, fz);
            if (moveDist > 1.0) {
              f.root.lookAt(landX, 0, landZ);
            } else {
              f.root.lookAt(0, 0, CREASE_Z);
            }
            f.legL.rotation.x = stride;
            f.legR.rotation.x = -stride;
            f.skeleton.kneeL.rotation.x = Math.max(0.08, -stride * 0.68);
            f.skeleton.kneeR.rotation.x = Math.max(0.08, stride * 0.68);
            // Begin lifting arms early if near intercept
            const prepArms = THREE.MathUtils.smoothstep(p, Math.max(0, arriveFrac - 0.14), arriveFrac);
            f.skeleton.upperArmL.rotation.set(
              THREE.MathUtils.lerp(-stride * 0.62, reachArmX * 0.72, prepArms),
              0,
              0.12 * prepArms
            );
            f.skeleton.upperArmR.rotation.set(
              THREE.MathUtils.lerp(stride * 0.62, reachArmX * 0.72, prepArms),
              0,
              -0.12 * prepArms
            );
            f.skeleton.forearmL.rotation.set(-0.68, 0, 0);
            f.skeleton.forearmR.rotation.set(-0.68, 0, 0);
            f.skeleton.spine.rotation.set(0.18 * (1 - prepArms), 0, 0);
            f.skeleton.head.rotation.set(-0.26, 0, 0);
          } else if (p < cm) {
            // Stage 2: Settle squarely under the descending ball & extend cupped hands
            const setT = THREE.MathUtils.smoothstep(p, arriveFrac, cm);
            const diveTilt = isCloseCatch ? Math.sin(setT * Math.PI * 0.5) * 0.16 * Math.sign(landX - f.baseX || 1) : 0;
            f.root.position.set(landX, 0, landZ);
            f.root.lookAt(0, 0, CREASE_Z);
            f.skeleton.pelvis.position.y = f.basePelvisY - (isCloseCatch ? 0.14 * setT : 0.04 * setT);
            f.legL.rotation.x = -0.10;
            f.legR.rotation.x = 0.10;
            f.skeleton.kneeL.rotation.x = isCloseCatch ? 0.36 : 0.24;
            f.skeleton.kneeR.rotation.x = isCloseCatch ? 0.36 : 0.24;
            f.skeleton.spine.rotation.set(isCloseCatch ? 0.12 : -0.10, 0, diveTilt);
            f.skeleton.head.rotation.set(isCloseCatch ? -0.18 : -0.36, 0, 0);
            f.skeleton.upperArmL.rotation.set(reachArmX, 0, 0.12);
            f.skeleton.upperArmR.rotation.set(reachArmX, 0, -0.12);
            f.skeleton.forearmL.rotation.set(reachForeX, 0, 0);
            f.skeleton.forearmR.rotation.set(reachForeX, 0, 0);
          } else if (p < cm + 0.14) {
            // Stage 3: Soft-hands catch impact cushion — knees flex & both hands cradle ball into chest
            const c = THREE.MathUtils.smoothstep(p, cm, cm + 0.14);
            const absorb = Math.sin(c * Math.PI);
            f.root.position.set(landX, 0, landZ);
            f.root.lookAt(0, 0, CREASE_Z);
            f.skeleton.pelvis.position.y = f.basePelvisY - 0.14 * absorb - (isCloseCatch ? 0.08 * (1 - c) : 0);
            f.legL.rotation.x = -0.08 * (1 - c);
            f.legR.rotation.x = 0.08 * (1 - c);
            f.skeleton.kneeL.rotation.x = 0.24 + absorb * 0.30;
            f.skeleton.kneeR.rotation.x = 0.24 + absorb * 0.30;
            f.skeleton.spine.rotation.set(THREE.MathUtils.lerp(-0.08, 0.14, absorb), 0, 0);
            f.skeleton.head.rotation.set(0.08 * absorb, 0, 0);
            f.skeleton.upperArmL.rotation.set(
              THREE.MathUtils.lerp(reachArmX, -0.88, c),
              0,
              THREE.MathUtils.lerp(0.12, 0.04, c)
            );
            f.skeleton.upperArmR.rotation.set(
              THREE.MathUtils.lerp(reachArmX, -0.88, c),
              0,
              THREE.MathUtils.lerp(-0.12, -0.04, c)
            );
            f.skeleton.forearmL.rotation.set(THREE.MathUtils.lerp(reachForeX, -1.42, c), 0, 0);
            f.skeleton.forearmR.rotation.set(THREE.MathUtils.lerp(reachForeX, -1.42, c), 0, 0);
          } else {
            // Stage 4: Stand tall & raise right arm holding the match ball aloft in celebration
            const celT = THREE.MathUtils.smoothstep(p, cm + 0.14, cm + 0.26);
            const pump = Math.sin(nowS * 6.0);
            f.root.position.set(landX, Math.abs(pump) * 0.02 * celT, landZ);
            f.root.lookAt(0, 0, CREASE_Z);
            f.skeleton.pelvis.position.y = f.basePelvisY;
            f.legL.rotation.x = 0.05;
            f.legR.rotation.x = -0.05;
            f.skeleton.kneeL.rotation.x = 0.08;
            f.skeleton.kneeR.rotation.x = 0.08;
            f.skeleton.spine.rotation.set(-0.04 * celT, 0, 0);
            f.skeleton.head.rotation.set(-0.12 * celT, 0, 0);
            f.skeleton.upperArmL.rotation.set(THREE.MathUtils.lerp(-0.88, -0.45, celT), 0, 0.16);
            f.skeleton.upperArmR.rotation.set(
              THREE.MathUtils.lerp(-0.88, -2.32 + pump * 0.10, celT),
              0,
              THREE.MathUtils.lerp(-0.04, -0.18, celT)
            );
            f.skeleton.forearmL.rotation.set(-0.72, 0, 0);
            f.skeleton.forearmR.rotation.set(THREE.MathUtils.lerp(-1.42, -0.35, celT), 0, 0);
          }
        } else if (isReturnThrow && throwTarget) {
          if (p <= 0.44) {
            // Sprint athletically to intercept the ball at its landing point
            const u = p / 0.44;
            const fx = THREE.MathUtils.lerp(f.baseX, landX, u);
            const fz = THREE.MathUtils.lerp(f.baseZ, landZ, u);
            const stride = Math.sin(nowS * 16) * 0.58;
            f.root.position.set(fx, Math.abs(stride) * 0.08, fz);
            f.root.lookAt(landX, 0, landZ);
            f.legL.rotation.x = stride;
            f.legR.rotation.x = -stride;
            f.skeleton.kneeL.rotation.x = Math.max(0.06, -stride * 0.72);
            f.skeleton.kneeR.rotation.x = Math.max(0.06, stride * 0.72);
            f.skeleton.upperArmL.rotation.set(-stride * 0.65, 0, 0);
            f.skeleton.upperArmR.rotation.set(stride * 0.65, 0, 0);
            f.skeleton.forearmL.rotation.set(-0.68, 0, 0);
            f.skeleton.forearmR.rotation.set(-0.68, 0, 0);
            f.skeleton.spine.rotation.set(0.22, 0, 0);
            f.skeleton.head.rotation.y = 0;
          } else if (p <= 0.52) {
            // Scoop / pickup crouch down to the turf
            const crouch = Math.sin(((p - 0.44) / 0.08) * Math.PI);
            f.root.position.set(landX, -crouch * 0.14, landZ);
            f.root.lookAt(throwTarget.x, 0, throwTarget.z);
            f.legL.rotation.x = -0.34 * crouch;
            f.legR.rotation.x = 0.28 * crouch;
            f.skeleton.kneeL.rotation.x = 0.12 + crouch * 0.58;
            f.skeleton.kneeR.rotation.x = 0.12 + crouch * 0.46;
            f.skeleton.spine.rotation.set(0.22 + crouch * 0.54, 0, 0);
            f.skeleton.upperArmL.rotation.set(-0.24 + crouch * 0.35, 0, 0.26);
            f.skeleton.upperArmR.rotation.set(-0.88 - crouch * 0.45, 0, -0.08);
            f.skeleton.forearmL.rotation.set(-0.52, 0, 0);
            f.skeleton.forearmR.rotation.set(-0.18, 0, 0);
            f.skeleton.head.rotation.y = 0;
          } else if (p <= 0.58) {
            // Cock throwing arm back & aim toward bowler/keeper
            const w = (p - 0.52) / 0.06;
            f.root.position.set(landX, 0, landZ);
            f.root.lookAt(throwTarget.x, 0, throwTarget.z);
            f.legL.rotation.x = -0.22 * w;
            f.legR.rotation.x = 0.24 * w;
            f.skeleton.kneeL.rotation.x = 0.20;
            f.skeleton.kneeR.rotation.x = 0.16;
            f.skeleton.spine.rotation.set(0.06, -0.45 * w, 0);
            f.skeleton.upperArmL.rotation.set(-1.15 * w, 0, 0.18);
            f.skeleton.upperArmR.rotation.set(0.75 * w, 0, -0.34);
            f.skeleton.forearmL.rotation.set(-0.42, 0, 0);
            f.skeleton.forearmR.rotation.set(-0.78 * w, 0, 0);
            f.skeleton.head.rotation.y = 0.35 * w;
          } else {
            // Explosive overarm throw whip & follow-through watching the ball reach the stumps
            const th = Math.min(1, (p - 0.58) / 0.18);
            const whip = Math.sin(th * Math.PI * 0.5);
            const settle = Math.max(0, (p - 0.76) / 0.24);
            f.root.position.set(landX, 0, landZ);
            f.root.lookAt(throwTarget.x, 0, throwTarget.z);
            f.legL.rotation.x = THREE.MathUtils.lerp(-0.34, -0.06, settle);
            f.legR.rotation.x = THREE.MathUtils.lerp(0.32, 0.06, settle);
            f.skeleton.kneeL.rotation.x = THREE.MathUtils.lerp(0.28, 0.08, settle);
            f.skeleton.kneeR.rotation.x = 0.12;
            f.skeleton.spine.rotation.set(
              THREE.MathUtils.lerp(0.06 + whip * 0.26, 0.08, settle),
              THREE.MathUtils.lerp(-0.45 + whip * 0.92, 0.12, settle),
              0
            );
            f.skeleton.upperArmL.rotation.set(THREE.MathUtils.lerp(-1.15, -0.24, settle), 0, 0.22);
            f.skeleton.upperArmR.rotation.set(
              THREE.MathUtils.lerp(0.75 - whip * 2.75, -0.32, settle),
              0,
              THREE.MathUtils.lerp(-0.34, -0.10, settle)
            );
            f.skeleton.forearmL.rotation.set(-0.55, 0, 0);
            f.skeleton.forearmR.rotation.set(THREE.MathUtils.lerp(-0.78, -0.18, whip), 0, 0);
            f.skeleton.head.rotation.y = 0;
          }
        } else if (isFour) {
          // Give up smoothly once the ball nears/crosses the rope — pull up inside the boundary cushion
          const ballR = Math.hypot(ballPos.x, ballPos.z);
          const pullUp = p >= 0.36 || ballR >= 56;
          const runT = Math.min(0.36, p);
          const chaseFrac = runT * 0.72;
          let fx = THREE.MathUtils.lerp(f.baseX, landX, chaseFrac);
          let fz = THREE.MathUtils.lerp(f.baseZ, landZ, chaseFrac);
          const fr = Math.hypot(fx, fz);
          if (fr > 56.5) {
            fx = (fx / fr) * 56.5;
            fz = (fz / fr) * 56.5;
          }
          if (!pullUp) {
            const stride = Math.sin(nowS * 14) * 0.48;
            f.root.position.set(fx, Math.abs(stride) * 0.06, fz);
            f.root.lookAt(ballPos.x, 0, ballPos.z);
            f.legL.rotation.x = stride;
            f.legR.rotation.x = -stride;
            f.skeleton.kneeL.rotation.x = Math.max(0.06, -stride * 0.62);
            f.skeleton.kneeR.rotation.x = Math.max(0.06, stride * 0.62);
            f.skeleton.upperArmL.rotation.set(-stride * 0.55, 0, 0);
            f.skeleton.upperArmR.rotation.set(stride * 0.55, 0, 0);
            f.skeleton.forearmL.rotation.set(-0.62, 0, 0);
            f.skeleton.forearmR.rotation.set(-0.62, 0, 0);
            f.skeleton.spine.rotation.set(0.18, 0, 0);
            f.skeleton.head.rotation.y = 0;
          } else {
            const sigh = Math.sin(nowS * 2.0 + phase);
            f.root.position.set(fx, 0, fz);
            f.root.lookAt(ballPos.x, 0, ballPos.z);
            f.legL.rotation.x = 0.04;
            f.legR.rotation.x = -0.04;
            f.skeleton.kneeL.rotation.x = 0.08;
            f.skeleton.kneeR.rotation.x = 0.08;
            f.skeleton.upperArmL.rotation.set(-0.14, 0, 0.28);
            f.skeleton.upperArmR.rotation.set(-0.14, 0, -0.28);
            f.skeleton.forearmL.rotation.set(-0.56, 0, 0);
            f.skeleton.forearmR.rotation.set(-0.56, 0, 0);
            f.skeleton.spine.rotation.set(0.08 + sigh * 0.015, 0, 0);
            f.skeleton.head.rotation.y = sigh * 0.04;
          }
        } else {
          // Non-catch chase sprint fallback
          const chaseFrac = Math.min(0.82, p * 0.92);
          const fx = THREE.MathUtils.lerp(f.baseX, ballPos.x, chaseFrac);
          const fz = THREE.MathUtils.lerp(f.baseZ, ballPos.z, chaseFrac);
          const stride = Math.sin(nowS * 16) * 0.58;
          f.root.position.set(fx, Math.abs(stride) * 0.08, fz);
          f.root.lookAt(ballPos.x, 0, ballPos.z);
          f.legL.rotation.x = stride;
          f.legR.rotation.x = -stride;
          f.skeleton.kneeL.rotation.x = Math.max(0.06, -stride * 0.72);
          f.skeleton.kneeR.rotation.x = Math.max(0.06, stride * 0.72);
          f.skeleton.upperArmL.rotation.set(-stride * 0.65, 0, 0);
          f.skeleton.upperArmR.rotation.set(stride * 0.65, 0, 0);
          f.skeleton.forearmL.rotation.set(-0.68, 0, 0);
          f.skeleton.forearmR.rotation.set(-0.68, 0, 0);
          f.skeleton.spine.rotation.set(0.22, 0, 0);
          f.skeleton.head.rotation.y = 0;
        }
      } else if (isWicketCelebrate) {
        // Grounded, staggered athletic celebration (natural fist-pumps & light spring step, zero cartoonish hopping)
        const rate = 2.6 + (i % 3) * 0.45;
        const pump = Math.sin(nowS * rate + phase);
        const stepBounce = Math.abs(Math.sin(nowS * (rate * 0.5) + phase)) * 0.022;
        const isOneArm = i % 2 === 0;
        f.root.position.set(f.baseX + Math.sin(nowS * 1.6 + phase) * 0.04, stepBounce, f.baseZ);
        f.root.lookAt(0, 0, CREASE_Z);
        f.legL.rotation.x = Math.sin(nowS * 2.2 + phase) * 0.08;
        f.legR.rotation.x = -Math.sin(nowS * 2.2 + phase) * 0.08;
        f.skeleton.kneeL.rotation.x = 0.06 + stepBounce * 1.8;
        f.skeleton.kneeR.rotation.x = 0.06 + stepBounce * 1.8;
        f.skeleton.upperArmL.rotation.set(
          isOneArm ? -0.45 + pump * 0.25 : -1.85 + pump * 0.28,
          0,
          isOneArm ? 0.14 : 0.34
        );
        f.skeleton.upperArmR.rotation.set(-1.95 - pump * 0.26, 0, -0.32);
        f.skeleton.forearmL.rotation.set(isOneArm ? -0.75 : -0.45 - pump * 0.2, 0, 0);
        f.skeleton.forearmR.rotation.set(-0.55 + pump * 0.22, 0, 0);
        f.skeleton.spine.rotation.set(-0.04 + pump * 0.04, Math.sin(nowS * 1.8 + phase) * 0.09, 0);
        f.skeleton.head.rotation.y = Math.sin(nowS * 1.4 + phase) * 0.08;
      } else if (isBoundaryReact) {
        const sigh = Math.sin(nowS * 1.8 + phase);
        f.root.position.set(f.baseX, 0, f.baseZ);
        f.root.lookAt(ballActive ? ballPos.x : 0, 0, ballActive ? ballPos.z : CREASE_Z);
        f.legL.rotation.x = 0;
        f.legR.rotation.x = 0;
        f.skeleton.kneeL.rotation.x = 0.04;
        f.skeleton.kneeR.rotation.x = 0.04;
        f.skeleton.upperArmL.rotation.set(-0.14, 0, 0.26);
        f.skeleton.upperArmR.rotation.set(-0.14, 0, -0.26);
        f.skeleton.forearmL.rotation.set(-0.55, 0, 0);
        f.skeleton.forearmR.rotation.set(-0.55, 0, 0);
        f.skeleton.spine.rotation.set(0.05 + sigh * 0.012, 0, 0);
        f.skeleton.head.rotation.y = sigh * 0.07;
      } else {
        // Athletic idle breathing, weight shift & subtle ball tracking (also used while watching a high catch pre-completion)
        const breath = Math.sin(nowS * 2.1 + phase);
        const shift = Math.sin(nowS * 1.15 + phase * 0.8);
        const readyCrouch = 0.06 + Math.abs(shift) * 0.035;
        f.root.position.set(f.baseX + shift * 0.025, 0, f.baseZ);
        if (catchPlan && ballActive) {
          f.root.lookAt(catchPlan.targetX, 0, catchPlan.targetZ);
          f.skeleton.head.rotation.set(-0.18, 0, 0);
        } else {
          f.root.lookAt(0, 0, CREASE_Z);
          f.skeleton.head.rotation.y = ballActive
            ? THREE.MathUtils.clamp((ballPos.x - f.baseX) * 0.04, -0.28, 0.28)
            : shift * 0.06;
        }
        f.legL.rotation.x = shift * 0.03;
        f.legR.rotation.x = -shift * 0.03;
        f.skeleton.kneeL.rotation.x = readyCrouch;
        f.skeleton.kneeR.rotation.x = readyCrouch;
        f.skeleton.upperArmL.rotation.set(-0.24 + breath * 0.035, 0, 0.08);
        f.skeleton.upperArmR.rotation.set(-0.24 + breath * 0.035, 0, -0.08);
        f.skeleton.forearmL.rotation.set(-0.22 + breath * 0.02, 0, 0);
        f.skeleton.forearmR.rotation.set(-0.22 + breath * 0.02, 0, 0);
        f.skeleton.spine.rotation.set(0.08 + breath * 0.024, shift * 0.04, 0);
      }

      // Modest distance-compensated scaling keeps distant boundary/behind-wicket fielders legible on portrait mobile
      const camDist = camera.position.distanceTo(f.root.position);
      const readScale = THREE.MathUtils.clamp(1.0 + Math.max(0, camDist - 16) * 0.0125, 1.0, 1.58);
      f.root.scale.setScalar(readScale);
    }
    return caughtFielderActor;
  };

  const renderTick = () => {
    if (disposed) return;

    const nowMs = performance.now();
    const dt = Math.min(0.05, Math.max(0.001, (nowMs - lastFrameMs) / 1000));
    lastFrameMs = nowMs;
    const nowS = nowMs * 0.001;

    const state = getState();
    stadiumEnv.applyStadium(state.stadiumId);
    applyTeamAndField(state);
    const targetExcite =
      state.phase === 'result' &&
      (state.outcome?.isSix || state.outcome?.isFour || state.outcome?.dismissal)
        ? 1.0
        : state.phase === 'flight'
          ? 0.28
          : 0.08;
    curCrowdExcite = THREE.MathUtils.damp(curCrowdExcite, targetExcite, 5.5, dt);
    stadiumEnv.updateAtmosphere(nowS, curCrowdExcite);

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
    let activeThrowTarget: THREE.Vector3 | null = null;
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
      if (!isPracticeScene && isFieldedReturnBall(state.outcome)) {
        const lp = getResultBallLandingPoint(state.outcome);
        const activeSide = state.delivery?.side ?? state.bowlingSide;
        const sideX = activeSide === 'around' ? -0.64 : 0.64;
        const isSpin = state.delivery?.style === 'spin';
        const bowlerCatchX = isSpin ? sideX - 0.12 : sideX - 0.28;
        const bowlerCatchZ = isSpin ? -8.75 : -7.15;
        // Throw straight to bowler's end on dots/2+ runs/infield; throw to keeper on singles behind square
        const throwToKeeper = state.outcome.runs === 1 && lp.z > 2;
        if (throwToKeeper) {
          _tmpThrowTarget.set(0, 1.12, isSpin ? PITCH_HALF_LEN + 1.4 : PITCH_HALF_LEN + 2.8);
        } else {
          _tmpThrowTarget.set(bowlerCatchX, 1.18, bowlerCatchZ);
        }
        activeThrowTarget = _tmpThrowTarget;
      }
      if (isPracticeScene) {
        samplePracticeNetBallWorldPos(state.outcome, state.delivery, state.phaseProgress, tmpBallPos);
      } else {
        sampleResultBallWorldPos(state.outcome, state.delivery, state.phaseProgress, tmpBallPos, activeThrowTarget);
      }
      const caughtByBowler =
        !isPracticeScene &&
        activeThrowTarget !== null &&
        state.phaseProgress >= 0.935 &&
        !(state.outcome.runs === 1 && getResultBallLandingPoint(state.outcome).z > 2);
      const distCam = camera.position.distanceTo(tmpBallPos);
      const visScale = THREE.MathUtils.clamp(0.95 + (distCam - 4) / 26, 0.95, 2.2);
      ballMesh.visible = !caughtByBowler;
      ballMesh.position.copy(tmpBallPos);
      ballMesh.scale.setScalar(visScale);
      ballMesh.rotation.x -= dt * 28;

      ballHalo.visible = !caughtByBowler;
      ballHalo.position.copy(tmpBallPos);
      ballHalo.scale.setScalar(visScale * 0.38);

      ballShadow.visible = !caughtByBowler;
      ballShadow.position.set(tmpBallPos.x, 0.022, tmpBallPos.z);
      const shScale = Math.max(0.45, 1.35 - tmpBallPos.y * 0.06);
      ballShadow.scale.set(shScale, shScale, 1);
      (ballShadow.material as THREE.MeshBasicMaterial).opacity = Math.max(
        0.12,
        0.46 - tmpBallPos.y * 0.03
      );

      const activeCatchPlan = getCatchTrajectoryPlan(state.outcome, state.delivery);
      if (state.outcome.distanceM > 4 || activeCatchPlan) {
        const isReturning = activeThrowTarget !== null && state.phaseProgress >= 0.58;
        const segStart = isReturning ? 0.58 : 0;
        const segEnd = activeThrowTarget !== null && !isReturning
          ? Math.min(0.44, state.phaseProgress)
          : activeCatchPlan
            ? Math.min(activeCatchPlan.catchMomentFrac, state.phaseProgress)
            : state.phaseProgress;
        const span = Math.max(0.01, segEnd - segStart);
        const denom = activeThrowTarget ? 0.44 : activeCatchPlan ? activeCatchPlan.catchMomentFrac : 1;
        const count = Math.max(2, Math.floor((span / Math.max(0.01, denom)) * TRAIL_MAX_POINTS));
        const clampedCount = Math.min(TRAIL_MAX_POINTS, count);
        for (let i = 0; i < clampedCount; i++) {
          const tt = segStart + (i / Math.max(1, clampedCount - 1)) * span;
          if (isPracticeScene) {
            samplePracticeNetBallWorldPos(state.outcome, state.delivery, tt, trailTmp);
          } else {
            sampleResultBallWorldPos(state.outcome, state.delivery, tt, trailTmp, activeThrowTarget);
          }
          trailPositions[i * 3] = trailTmp.x;
          trailPositions[i * 3 + 1] = trailTmp.y;
          trailPositions[i * 3 + 2] = trailTmp.z;
        }
        trailGeo.attributes.position.needsUpdate = true;
        trailGeo.setDrawRange(0, clampedCount);
        trailMat.color.set(
          isReturning
            ? '#FFFFFF'
            : activeCatchPlan
              ? '#EF4444'
              : state.outcome.isSix
                ? '#FFC20F'
                : state.outcome.isFour
                  ? '#78FF06'
                  : '#38BDF8'
        );
        trailLine.visible =
          activeCatchPlan !== null
            ? state.phaseProgress < activeCatchPlan.catchMomentFrac
            : activeThrowTarget === null || state.phaseProgress < 0.48 || state.phaseProgress >= 0.58;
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
    updateBowler(state, nowS, activeThrowTarget);
    updateNonStriker(state, nowS);
    updateStrikerBatter(state, nowS);
    updateWicketkeeper(state, ballActive, tmpBallPos, nowS, activeThrowTarget);
    updateUmpire(state.umpireSignal, state.umpireAnim, nowS);
    const caughtFielderActor = updateFielders(state, ballActive, tmpBallPos, nowS, activeThrowTarget);

    // Hand-lock caught ball directly inside catcher's gloves/hands once catchMomentFrac is reached (strictly when dismissal === 'CAUGHT')
    const postRigCatchPlan = state.phase === 'result' ? getCatchTrajectoryPlan(state.outcome, state.delivery) : null;
    if (ballActive && postRigCatchPlan && state.phaseProgress >= postRigCatchPlan.catchMomentFrac) {
      const catcherSkeleton =
        postRigCatchPlan.kind === 'keeper'
          ? wicketkeeper.skeleton
          : caughtFielderActor?.skeleton ?? null;
      const catcherRoot =
        postRigCatchPlan.kind === 'keeper'
          ? wicketkeeper.root
          : caughtFielderActor?.root ?? null;
      if (catcherSkeleton && catcherRoot) {
        catcherRoot.updateMatrixWorld(true);
        catcherSkeleton.handR.getWorldPosition(_catchHandR);
        if (state.phaseProgress < postRigCatchPlan.catchMomentFrac + 0.14) {
          catcherSkeleton.handL.getWorldPosition(_catchHandL);
          _catchHandMid.copy(_catchHandL).add(_catchHandR).multiplyScalar(0.5);
        } else {
          _catchHandMid.copy(_catchHandR);
        }
        tmpBallPos.copy(_catchHandMid);
        ballMesh.visible = true;
        ballMesh.position.copy(_catchHandMid);
        ballHalo.visible = true;
        ballHalo.position.copy(_catchHandMid);
        ballShadow.visible = true;
        ballShadow.position.set(_catchHandMid.x, 0.022, _catchHandMid.z);
        const catchCamDist = camera.position.distanceTo(_catchHandMid);
        const catchScale = THREE.MathUtils.clamp(0.95 + (catchCamDist - 4) / 26, 0.95, 2.2);
        ballMesh.scale.setScalar(catchScale);
        ballHalo.scale.setScalar(catchScale * 0.36);
      }
    }

    // Update FOV smoothly for innings role OR broadcast umpire signal cutscene
    const cutsceneActive =
      !isPracticeScene &&
      Boolean(state.umpireCutsceneActive) &&
      state.umpireSignal !== 'idle';
    // Keep the follow-through bowler out of the close-up TV umpire camera lens
    bowler.root.visible = !cutsceneActive;
    const desiredFov = cutsceneActive
      ? camera.aspect < 0.8
        ? 50
        : 34
      : getTargetFov(state.role, camera.aspect);
    if (Math.abs(camera.fov - desiredFov) > 0.05) {
      camera.fov = desiredFov;
      camera.updateProjectionMatrix();
    }

    const roleSwitched = activeCamRole !== state.role;
    const cutsceneSwitched = lastCutsceneActive !== cutsceneActive;
    activeCamRole = state.role;
    lastCutsceneActive = cutsceneActive;

    if (cutsceneActive) {
      // Crisp TV broadcast medium shot squarely in front of the Umpire performing the signal
      tmpCamTargetPos.set(0.38, 1.54, umpireHomeZ + 4.95);
      tmpCamTargetLook.set(0, 1.24, umpireHomeZ);
    } else if (state.role === 'bowling') {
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
        tmpCamTargetPos.set(sideSign * 0.52, 3.85, -18.8);
        tmpCamTargetLook.set(
          ballActive ? tmpBallPos.x * 0.30 : 0,
          0.68 + (ballActive ? tmpBallPos.y * 0.18 : 0),
          8.8
        );
      } else if (state.phase === 'result' && ballActive && state.outcome && state.outcome.distanceM > 6) {
        tmpCamTargetPos.set(sideSign * 0.48, 4.15, -18.6);
        tmpCamTargetLook.set(
          THREE.MathUtils.clamp(tmpBallPos.x * 0.65, -32, 32),
          THREE.MathUtils.clamp(tmpBallPos.y * 0.5 + 0.8, 0.8, 11),
          THREE.MathUtils.clamp(tmpBallPos.z * 0.65, -24, 34)
        );
      } else {
        tmpCamTargetPos.set(sideSign * 0.48, 4.05, -19.2);
        tmpCamTargetLook.set(0, 0.72, 9.2);
      }
    } else {
      // Striker-eye camera choreography with realistic running-between-the-wickets POV on 1/2/3 runs
      const eyeX = state.handedness === 'RHB' ? -povConfig.eyeXOffset : povConfig.eyeXOffset;
      const isRunningRuns =
        state.phase === 'result' &&
        Boolean(
          state.outcome &&
            state.outcome.runs >= 1 &&
            state.outcome.runs <= 3 &&
            state.outcome.distanceM > 2 &&
            !state.outcome.isSix &&
            !state.outcome.isFour &&
            !state.outcome.isWide &&
            state.outcome.dismissal === null
        );
      const camCatchPlan =
        state.phase === 'result' ? getCatchTrajectoryPlan(state.outcome, state.delivery) : null;
      const isFollow =
        state.phase === 'result' &&
        Boolean((state.outcome && state.outcome.distanceM > 8) || camCatchPlan);

      if (isRunningRuns && state.outcome) {
        const p = Math.min(1, state.phaseProgress);
        const laps = state.outcome.runs; // 1, 2, or 3 runs
        const rawLap = p * laps;
        const lapIdx = Math.min(laps - 1, Math.floor(rawLap));
        const u = rawLap - lapIdx;
        const goingToBowler = lapIdx % 2 === 0;
        const activeSide = state.delivery?.side ?? state.bowlingSide;
        // Run down the opposite lane from the non-striker so both batters visibly cross past each other
        const laneX = activeSide === 'around' ? -0.92 : 0.92;
        const bowlerCreaseZ = -PITCH_HALF_LEN + 1.35;
        const strikerCreaseZ = CREASE_Z - 0.35;
        const z = goingToBowler
          ? THREE.MathUtils.lerp(strikerCreaseZ, bowlerCreaseZ, u)
          : THREE.MathUtils.lerp(bowlerCreaseZ, strikerCreaseZ, u);
        const stride = Math.sin(p * Math.PI * (laps === 1 ? 8 : 12));
        const bobY = Math.abs(stride) * 0.13;
        const swayX = stride * 0.06;
        const glanceX = THREE.MathUtils.clamp(tmpBallPos.x * 0.12, -2.2, 2.2);

        tmpCamTargetPos.set(laneX + swayX, povConfig.eyeY - 0.05 + bobY, z);
        tmpCamTargetLook.set(
          goingToBowler ? glanceX * 0.55 : -glanceX * 0.35,
          1.12 + bobY * 0.35,
          goingToBowler ? z - 8.2 : z + 8.2
        );
      } else if (camCatchPlan && camCatchPlan.kind === 'keeper') {
        // Side-quarter broadcast angle looking back behind stumps at the diving wicketkeeper catch
        const camSide = camCatchPlan.targetX >= 0 ? -3.1 : 3.1;
        tmpCamTargetPos.set(camSide, 2.08, CREASE_Z - 1.1);
        tmpCamTargetLook.set(camCatchPlan.targetX * 0.78, 1.12, camCatchPlan.targetZ);
      } else if (isFollow && ballActive) {
        tmpCamTargetPos.set(
          eyeX + tmpBallPos.x * 0.08,
          povConfig.eyeY + (camCatchPlan ? 0.42 : 0.19) + Math.min(1.4, tmpBallPos.y * 0.12),
          povConfig.eyeZ + 0.45
        );
        tmpCamTargetLook.set(
          THREE.MathUtils.clamp(tmpBallPos.x * 0.85, -54, 54),
          Math.max(0.95, Math.min(14, tmpBallPos.y * 0.65 + 0.8)),
          camCatchPlan
            ? THREE.MathUtils.clamp(tmpBallPos.z * 0.90, -60, 56)
            : Math.min(4, tmpBallPos.z * 0.85)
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

    if (roleSwitched || cutsceneSwitched) {
      camera.position.copy(tmpCamTargetPos);
      curLookAt.copy(tmpCamTargetLook);
    } else {
      const camDamp =
        state.role === 'batting' &&
        state.phase === 'result' &&
        Boolean(
          state.outcome &&
            state.outcome.runs >= 1 &&
            state.outcome.runs <= 3 &&
            state.outcome.distanceM > 2 &&
            !state.outcome.isSix &&
            !state.outcome.isFour &&
            !state.outcome.isWide &&
            state.outcome.dismissal === null
        )
          ? 11.0
          : 7.5;
      camera.position.x = THREE.MathUtils.damp(camera.position.x, tmpCamTargetPos.x, camDamp, dt);
      camera.position.y = THREE.MathUtils.damp(camera.position.y, tmpCamTargetPos.y, camDamp, dt);
      camera.position.z = THREE.MathUtils.damp(camera.position.z, tmpCamTargetPos.z, camDamp, dt);
      curLookAt.x = THREE.MathUtils.damp(curLookAt.x, tmpCamTargetLook.x, camDamp, dt);
      curLookAt.y = THREE.MathUtils.damp(curLookAt.y, tmpCamTargetLook.y, camDamp, dt);
      curLookAt.z = THREE.MathUtils.damp(curLookAt.z, tmpCamTargetLook.z, camDamp, dt);
    }

    // Subtle impact camera shake
    if (state.shake > 0.05) {
      const sAmt = Math.min(0.18, state.shake * 0.012);
      camera.position.x += (Math.random() - 0.5) * sAmt;
      camera.position.y += (Math.random() - 0.5) * sAmt;
    }
    camera.lookAt(curLookAt);
    lastBallActive = ballActive;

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
    renderer.setPixelRatio(
      isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, isMobileGpu ? 1.5 : 2)
    );
    renderer.setSize(width, height, false);
  };

  const dispose = () => {
    disposed = true;
    if (rafId) cancelAnimationFrame(rafId);
    if (fenceTimer) clearTimeout(fenceTimer);
    if (pauseTimer) clearTimeout(pauseTimer);
    renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);

    stadiumEnv.dispose();
    bowler.dispose();
    umpire.dispose();
    nonStriker.dispose();
    strikerActor.dispose();
    wicketkeeper.dispose();
    for (const f of fielderActors) f.dispose();
    sharedPlayerAssets.dispose();
    softShadowTex.dispose();
    actorShadowMat.dispose();
    bowlingOverlayTex.dispose();
    stumpWoodTex.dispose();
    ballPbr.map.dispose();
    ballPbr.normalMap.dispose();
    ballPbr.roughnessMap.dispose();
    ballTexHalo.dispose();
    willowTex.dispose();
    envTarget?.dispose();

    const disposedGeos = new Set<THREE.BufferGeometry>();
    const disposedMats = new Set<THREE.Material>();
    scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.Line || obj instanceof THREE.InstancedMesh) {
        if (!disposedGeos.has(obj.geometry)) {
          disposedGeos.add(obj.geometry);
          obj.geometry.dispose();
        }
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (m && !disposedMats.has(m)) {
            disposedMats.add(m);
            m.dispose();
          }
        }
      } else if (obj instanceof THREE.Sprite) {
        obj.material.map?.dispose();
        if (!disposedMats.has(obj.material)) {
          disposedMats.add(obj.material);
          obj.material.dispose();
        }
      }
    });

    renderer.dispose();
    if (renderer.domElement.parentElement === mountEl) {
      mountEl.removeChild(renderer.domElement);
    }
  };

  // Pre-compile shaders once to avoid first-delivery hitching, then start loop
  try {
    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }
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
