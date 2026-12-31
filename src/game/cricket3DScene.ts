import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import {
  applyBallMagnusRotation,
  sampleMagnusBallWorldPos,
} from './ballPhysics/magnusEffect';
import type { RenderState } from './canvasRenderer';
import { getCatchTrajectoryPlan, sampleCatchFlightPosition } from './catchTrajectory';
import { sampleCinematicCamera, type CinematicCueId } from './cinematics/cinematicEngine';
import { BroadcastDofPass } from './postprocessing/broadcastDofPass';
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
  solveArmIK,
  solveGroundedFeetIK,
  solveTwoHandBatGripIK,
} from './players/inverseKinematics';
import {
  createAdaptiveFpsMonitor,
  createAshWoodDetailMaps,
  resolveGraphicsQualityProfile,
  stepDownQualityTier,
  type GraphicsQualityPreference,
  type GraphicsQualityProfile,
  type GraphicsQualityTier,
} from './graphicsQuality';
import {
  createBoardTexture,
  createCrowdTexture,
  createFloodlightTower,
  createOutfieldTexture,
  createSkyTexture,
  createSoftShadowTexture,
  createStadiumEnvironment,
  createVenueEnvironmentTexture,
  getTonePalette,
  type TonePalette,
} from './stadiumEnvironment';
import { createPracticeNetEnvironment } from './practiceNetEnvironment';
import {
  createTournamentTrophyModel,
  TOURNAMENT_CELEBRATION_THEMES,
  type TournamentTrophyBuild,
} from './tournamentTrophies';
import type {
  DeliverySpec,
  FieldPresetId,
  Handedness,
  InningsRole,
  ShotOutcome,
  TournamentFormatId,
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
  shadowMat: THREE.MeshBasicMaterial,
  woodDetail?: { normalMap: THREE.DataTexture; roughnessMap: THREE.DataTexture }
): StumpsRig {
  const group = new THREE.Group();
  group.position.set(0, 0, z);

  // Soft radial contact shadow grounding the three stumps into the clay crease
  const stumpShadow = new THREE.Mesh(new THREE.PlaneGeometry(0.68, 0.34), shadowMat);
  stumpShadow.rotation.x = -Math.PI / 2;
  stumpShadow.position.y = 0.016;
  group.add(stumpShadow);

  const woodMat = new THREE.MeshPhysicalMaterial({
    map: woodTex,
    normalMap: woodDetail?.normalMap,
    normalScale: new THREE.Vector2(0.34, 0.34),
    roughnessMap: woodDetail?.roughnessMap,
    roughness: 1.0,
    metalness: 0.04,
    clearcoat: 0.36,
    clearcoatRoughness: 0.28,
    envMapIntensity: 0.62,
  });
  const bandMat = new THREE.MeshPhysicalMaterial({
    color: '#DC2626',
    roughness: 0.28,
    metalness: 0.12,
    clearcoat: 0.55,
    clearcoatRoughness: 0.22,
    envMapIntensity: 0.68,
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

function createBowlerRig(
  ballTex: THREE.CanvasTexture,
  assets: SharedPlayerAssets,
  sharedShadowMat?: THREE.Material
): BowlerRig {
  const hybrid = createHybridRoleRig('bowler', {
    assets,
    jerseyColor: '#1D4ED8',
    pantsColor: '#1D4ED8',
    skinTone: SKIN_TONES[0],
    ballTexture: ballTex,
    includeShadowDisc: true,
    shadowMaterial: sharedShadowMat,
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

function createUmpireRig(
  assets: SharedPlayerAssets,
  sharedShadowMat?: THREE.Material
): UmpireRig {
  const hybrid = createHybridRoleRig('umpire', {
    assets,
    jerseyColor: '#E91E76',
    pantsColor: '#2B3038',
    accentColor: '#2B3038',
    skinTone: SKIN_TONES[1],
    includeShadowDisc: true,
    shadowMaterial: sharedShadowMat,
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



const _magnusAnchors = {
  releaseX: 0,
  releaseY: 2.16,
  releaseZ: -9.45,
  bounceX: 0,
  bounceZ: 0,
  targetZ: PITCH_HALF_LEN - 0.15,
};

function sampleBallWorldPos(
  d: DeliverySpec,
  rawT: number,
  out: THREE.Vector3
): THREE.Vector3 {
  const bounceWorld = pitchNormToWorld(d.bounceX, d.bounceZ);
  _magnusAnchors.releaseX = d.side === 'over' ? 0.56 : -0.56;
  _magnusAnchors.releaseY = 2.16;
  _magnusAnchors.releaseZ = -9.45;
  _magnusAnchors.bounceX = bounceWorld.x;
  _magnusAnchors.bounceZ = bounceWorld.z;
  _magnusAnchors.targetZ = PITCH_HALF_LEN - 0.15;
  return sampleMagnusBallWorldPos(d, rawT, _magnusAnchors, out);
}

function isFieldedReturnBall(o: ShotOutcome): boolean {
  return o.distanceM > 4 && !o.isSix && !o.isFour && !o.isWide && o.dismissal !== 'CAUGHT';
}

function getRanBatRuns(o: ShotOutcome | null | undefined): number {
  if (!o || o.isWide || o.isFour || o.isSix || o.dismissal !== null) return 0;
  if (o.distanceM <= 2) return 0;
  const batRuns = o.isNoBall ? Math.max(0, o.runs - 1) : o.runs;
  return batRuns >= 1 && batRuns <= 3 ? batRuns : 0;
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
  const initState = getState();
  let lastPref: GraphicsQualityPreference = initState.graphicsQuality ?? 'auto';
  let autoFloorTier: GraphicsQualityTier | null = null;
  let activeProfile: GraphicsQualityProfile = resolveGraphicsQualityProfile(
    isSoftwareGl,
    isMobileGpu,
    lastPref
  );

  if (isSoftwareGl) {
    renderer.setPixelRatio(1);
    renderer.shadowMap.enabled = false;
  } else {
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, activeProfile.pixelRatioCap));
    renderer.shadowMap.enabled = activeProfile.shadowMapSize > 0;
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

  const maxAniso = isSoftwareGl
    ? 1
    : Math.min(activeProfile.anisoCap, renderer.capabilities.getMaxAnisotropy());

  const scene = new THREE.Scene();
  const isPracticeScene = Boolean(initState.isPractice);
  let envTarget: THREE.WebGLRenderTarget | null = null;
  let latestEnvPalette: TonePalette | null = null;
  let latestEnvTone: 'warm' | 'day' | 'cool' | 'sunset' | 'dusk' | 'cloudy' = 'day';

  const applyPracticeRoomEnvironment = () => {
    try {
      const pmrem = new THREE.PMREMGenerator(renderer);
      const roomEnv = new RoomEnvironment();
      const nextTarget = pmrem.fromScene(roomEnv, 0.04);
      roomEnv.dispose();
      pmrem.dispose();
      envTarget?.dispose();
      envTarget = nextTarget;
      scene.environment = envTarget.texture;
    } catch {
      envTarget?.dispose();
      envTarget = null;
    }
  };

  const applyVenueHdrEnvironment = (
    pal: TonePalette,
    skyTone: 'warm' | 'day' | 'cool' | 'sunset' | 'dusk' | 'cloudy'
  ) => {
    latestEnvPalette = pal;
    latestEnvTone = skyTone;
    if (isPracticeScene) return;
    const envWidth = activeProfile.hdriEnvSize || 64;
    const envHeight = Math.max(32, Math.floor(envWidth / 2));
    let eqTex: THREE.CanvasTexture | null = null;
    try {
      eqTex = createVenueEnvironmentTexture(pal, skyTone, envWidth, envHeight);
      eqTex.mapping = THREE.EquirectangularReflectionMapping;
      const pmrem = new THREE.PMREMGenerator(renderer);
      pmrem.compileEquirectangularShader();
      const nextTarget = pmrem.fromEquirectangular(eqTex);
      pmrem.dispose();
      eqTex.dispose();
      envTarget?.dispose();
      envTarget = nextTarget;
      scene.environment = envTarget.texture;
    } catch {
      eqTex?.dispose();
    }
  };

  if (isPracticeScene) {
    applyPracticeRoomEnvironment();
  }
  scene.fog = new THREE.FogExp2('#B8D4E8', 0.004);

  const bowlingPovConfig = DEFAULT_BOWLING_POV_CONFIG;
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

  // Lights (Hemisphere + Full-pitch Sun Directional + Floodlight Rim + Opposing Bounce Fill)
  const hemiLight = new THREE.HemisphereLight('#A8D4FF', '#354F2C', 0.78);
  scene.add(hemiLight);

  const sunLight = new THREE.DirectionalLight('#FFF4DE', 3.55);
  sunLight.position.set(24, 42, -18);
  sunLight.target.position.set(0, 0, -2);
  scene.add(sunLight.target);
  const initialShadowSize = activeProfile.shadowMapSize || 1024;
  sunLight.shadow.mapSize.set(initialShadowSize, initialShadowSize);
  sunLight.shadow.camera.near = 2;
  sunLight.shadow.camera.far = 110;
  const shadowHalf = 21;
  sunLight.shadow.camera.left = -shadowHalf;
  sunLight.shadow.camera.right = shadowHalf;
  sunLight.shadow.camera.top = shadowHalf;
  sunLight.shadow.camera.bottom = -shadowHalf;
  sunLight.shadow.bias = -0.00035;
  sunLight.shadow.normalBias = 0.025;
  sunLight.shadow.radius = activeProfile.shadowRadius;
  sunLight.castShadow = !isSoftwareGl && activeProfile.shadowMapSize > 0;
  scene.add(sunLight);

  const rimLight = new THREE.DirectionalLight('#9CC9FF', 0.54);
  rimLight.position.set(-32, 22, 28);
  scene.add(rimLight);

  const bounceFillLight = new THREE.DirectionalLight('#CBD5E1', 0.14);
  bounceFillLight.position.set(24, 18, 26);
  scene.add(bounceFillLight);

  // TV-broadcast Depth of Field Bokeh + subtle floodlight bloom + ACES OutputPass (High/Ultra hardware GPUs)
  let composer: EffectComposer | null = null;
  let dofPass: BroadcastDofPass | null = null;
  let bloomPass: UnrealBloomPass | null = null;
  let useBloom = !isSoftwareGl && activeProfile.postProcessBloom && !isPracticeScene;
  let useDof = !isSoftwareGl && activeProfile.postProcessDof && !isPracticeScene;
  let curDofFocus = 8.5;
  const tmpDofFocusTarget = new THREE.Vector3(0, 1.05, CREASE_Z - 0.5);
  if (!isSoftwareGl) {
    try {
      composer = new EffectComposer(renderer);
      composer.setPixelRatio(Math.min(window.devicePixelRatio || 1, activeProfile.pixelRatioCap));
      composer.setSize(initW, initH);
      composer.addPass(new RenderPass(scene, camera));
      dofPass = new BroadcastDofPass(scene, camera, {
        focus: curDofFocus,
        aperture: activeProfile.tier === 'ultra' ? 0.00028 : 0.00021,
        maxblur: activeProfile.tier === 'ultra' ? 0.0086 : 0.0064,
      });
      dofPass.enabled = useDof;
      composer.addPass(dofPass);
      bloomPass = new UnrealBloomPass(new THREE.Vector2(initW, initH), 0.24, 0.38, 0.92);
      bloomPass.enabled = useBloom;
      composer.addPass(bloomPass);
      composer.addPass(new OutputPass());
    } catch {
      composer?.dispose();
      dofPass?.dispose();
      composer = null;
      dofPass = null;
      bloomPass = null;
      useBloom = false;
      useDof = false;
    }
  }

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
        crowdCount: activeProfile.crowdCount,
        outfieldTexSize: activeProfile.outfieldTexSize,
        initialStadiumId: initState.stadiumId,
        volumetricBeams: activeProfile.volumetricBeams,
        teamHomeHex: initState.playerTeam?.primary,
        teamAwayHex: initState.opponentTeam?.primary,
        onEnvironmentChange: (pal, skyTone) => {
          applyVenueHdrEnvironment(pal, skyTone);
          bounceFillLight.color.set(pal.floodlightColor);
          bounceFillLight.intensity = 0.06 + pal.floodlightIntensity * 0.28;
          if (bloomPass) {
            const nightTone = skyTone === 'cool' || skyTone === 'dusk';
            bloomPass.strength = nightTone ? 0.27 : skyTone === 'sunset' ? 0.23 : 0.19;
            bloomPass.threshold = 0.92;
          }
        },
      });

  const fpsMonitor = createAdaptiveFpsMonitor();
  const applyQualityProfile = (nextProfile: GraphicsQualityProfile) => {
    const prevHdriSize = activeProfile.hdriEnvSize;
    activeProfile = nextProfile;

    const pxRatio = isSoftwareGl
      ? 1
      : Math.min(window.devicePixelRatio || 1, activeProfile.pixelRatioCap);
    renderer.setPixelRatio(pxRatio);

    const canShadow = !isSoftwareGl && activeProfile.shadowMapSize > 0;
    renderer.shadowMap.enabled = canShadow;
    sunLight.castShadow = canShadow;
    sunLight.shadow.radius = activeProfile.shadowRadius;
    if (canShadow && sunLight.shadow.mapSize.x !== activeProfile.shadowMapSize) {
      sunLight.shadow.map?.dispose();
      sunLight.shadow.map = null;
      sunLight.shadow.mapSize.set(activeProfile.shadowMapSize, activeProfile.shadowMapSize);
      sunLight.shadow.needsUpdate = true;
    }

    useBloom = !isSoftwareGl && Boolean(composer) && activeProfile.postProcessBloom && !isPracticeScene;
    useDof = !isSoftwareGl && Boolean(composer) && activeProfile.postProcessDof && !isPracticeScene;
    if (bloomPass) bloomPass.enabled = useBloom;
    if (dofPass) {
      dofPass.enabled = useDof;
      dofPass.setAperture(activeProfile.tier === 'ultra' ? 0.00028 : 0.00021);
      dofPass.setMaxBlur(activeProfile.tier === 'ultra' ? 0.0086 : 0.0064);
    }
    if (composer) {
      const w = Math.max(1, mountEl.clientWidth || window.innerWidth);
      const h = Math.max(1, mountEl.clientHeight || window.innerHeight);
      composer.setPixelRatio(pxRatio);
      composer.setSize(w, h);
    }

    if (!isPracticeScene && 'setVolumetricBeamsEnabled' in stadiumEnv) {
      stadiumEnv.setVolumetricBeamsEnabled(activeProfile.volumetricBeams);
    }
    if (!isPracticeScene && latestEnvPalette && activeProfile.hdriEnvSize !== prevHdriSize) {
      applyVenueHdrEnvironment(latestEnvPalette, latestEnvTone);
    }
  };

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

  // Grounded Stumps with varnished ash grain + normal/roughness PBR maps + soft base contact shadows
  const stumpWoodTex = createStumpWoodTexture();
  const stumpWoodDetail = createAshWoodDetailMaps(maxAniso);
  const bowlerStumps = createStumpsRig(-PITCH_HALF_LEN, stumpWoodTex, actorShadowMat, stumpWoodDetail);
  const strikerStumps = createStumpsRig(PITCH_HALF_LEN, stumpWoodTex, actorShadowMat, stumpWoodDetail);
  scene.add(bowlerStumps.group, strikerStumps.group);

  // Textures shared across props
  const ballPbr = createBallPBRMaps(maxAniso);
  const ballTex = ballPbr.map;
  const willowTex = createWillowTexture();

  // Single shared geometry/texture pool across all 14 rigged cricket players
  const sharedPlayerAssets = createSharedPlayerAssets();

  // Articulated Bowler + Umpire + Non-Striker + Wicketkeeper (Bowling POV) + 9 Fielders
  const bowler = createBowlerRig(ballTex, sharedPlayerAssets, actorShadowMat);
  bowler.root.position.set(0.65, 0, -16.5);
  scene.add(bowler.root);

  const umpire = createUmpireRig(sharedPlayerAssets, actorShadowMat);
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

  // Dedicated clean jersey captains for Coin Toss (NO batting helmet, NO pads, NO cricket ball)
  const tossCaptainHome = createFielderActor('CH', 'Home Captain', 9, sharedPlayerAssets, actorShadowMat);
  tossCaptainHome.root.visible = false;
  scene.add(tossCaptainHome.root);
  const tossCaptainAway = createFielderActor('CA', 'Away Captain', 10, sharedPlayerAssets, actorShadowMat);
  tossCaptainAway.root.visible = false;
  scene.add(tossCaptainAway.root);

  // Crisp 3D Gold Coin for Toss Ceremony with readable HEADS / TAILS canvas faces
  const makeCoinFaceTexture = (label: 'HEADS' | 'TAILS'): THREE.CanvasTexture => {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 512;
    const ctx = c.getContext('2d');
    if (ctx) {
      const grad = ctx.createRadialGradient(210, 190, 20, 256, 256, 260);
      if (label === 'HEADS') {
        grad.addColorStop(0, '#FFF6B8');
        grad.addColorStop(0.55, '#F5C542');
        grad.addColorStop(1, '#B37B0E');
      } else {
        grad.addColorStop(0, '#FEF08A');
        grad.addColorStop(0.55, '#EAB308');
        grad.addColorStop(1, '#92400E');
      }
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 512, 512);

      // Outer milled rim ring
      ctx.strokeStyle = '#061224';
      ctx.lineWidth = 24;
      ctx.beginPath();
      ctx.arc(256, 256, 224, 0, Math.PI * 2);
      ctx.stroke();

      // Inner accent ring
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
      ctx.lineWidth = 8;
      ctx.setLineDash([18, 12]);
      ctx.beginPath();
      ctx.arc(256, 256, 194, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);

      // Emblem above text
      ctx.fillStyle = '#061224';
      if (label === 'HEADS') {
        // Bold crown silhouette
        ctx.beginPath();
        ctx.moveTo(192, 198);
        ctx.lineTo(182, 146);
        ctx.lineTo(222, 174);
        ctx.lineTo(256, 128);
        ctx.lineTo(290, 174);
        ctx.lineTo(330, 146);
        ctx.lineTo(320, 198);
        ctx.closePath();
        ctx.fill();
      } else {
        // Bold cricket stumps / star crest silhouette
        ctx.fillRect(228, 132, 12, 70);
        ctx.fillRect(250, 126, 12, 76);
        ctx.fillRect(272, 132, 12, 70);
        ctx.fillRect(226, 126, 60, 8);
      }

      // Bold high-contrast label readable from phone screen top-down view
      ctx.fillStyle = '#061224';
      ctx.font = '900 102px system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, 256, 304);

      // Subtle engraved sub-label
      ctx.fillStyle = 'rgba(6, 18, 36, 0.72)';
      ctx.font = '800 30px system-ui, -apple-system, sans-serif';
      ctx.fillText(label === 'HEADS' ? '★ CALL ★' : '◆ TOSS ◆', 256, 378);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = Math.min(8, maxAniso);
    tex.needsUpdate = true;
    return tex;
  };

  const tossHeadsTex = makeCoinFaceTexture('HEADS');
  const tossTailsTex = makeCoinFaceTexture('TAILS');
  const tossCoinGroup = new THREE.Group();
  const tossCoinRadius = 0.055;
  const tossCoinThick = 0.012;
  const tossCoinRim = new THREE.Mesh(
    new THREE.CylinderGeometry(tossCoinRadius, tossCoinRadius, tossCoinThick, 32, 1, true),
    new THREE.MeshStandardMaterial({
      color: '#D4A017',
      metalness: 0.90,
      roughness: 0.20,
      envMapIntensity: 1.05,
      emissive: '#92400E',
      emissiveIntensity: 0.14,
    })
  );
  tossCoinRim.castShadow = true;
  tossCoinGroup.add(tossCoinRim);

  const tossHeadsCap = new THREE.Mesh(
    new THREE.CircleGeometry(tossCoinRadius, 32),
    new THREE.MeshStandardMaterial({
      map: tossHeadsTex,
      emissiveMap: tossHeadsTex,
      emissive: new THREE.Color('#FDE68A'),
      emissiveIntensity: 0.24,
      metalness: 0.35,
      roughness: 0.32,
    })
  );
  tossHeadsCap.position.y = tossCoinThick * 0.5 + 0.001;
  tossHeadsCap.rotation.x = -Math.PI / 2;
  tossHeadsCap.receiveShadow = true;
  tossCoinGroup.add(tossHeadsCap);

  const tossTailsCap = new THREE.Mesh(
    new THREE.CircleGeometry(tossCoinRadius, 32),
    new THREE.MeshStandardMaterial({
      map: tossTailsTex,
      emissiveMap: tossTailsTex,
      emissive: new THREE.Color('#FDE68A'),
      emissiveIntensity: 0.24,
      metalness: 0.35,
      roughness: 0.32,
    })
  );
  tossTailsCap.position.y = -(tossCoinThick * 0.5 + 0.001);
  tossTailsCap.rotation.x = Math.PI / 2;
  tossTailsCap.receiveShadow = true;
  tossCoinGroup.add(tossTailsCap);

  tossCoinGroup.visible = false;
  scene.add(tossCoinGroup);

  const tossCoinShadow = new THREE.Mesh(
    new THREE.CircleGeometry(tossCoinRadius * 1.15, 24),
    new THREE.MeshBasicMaterial({
      color: '#000000',
      transparent: true,
      opacity: 0.38,
      depthWrite: false,
    })
  );
  tossCoinShadow.rotation.x = -Math.PI / 2;
  tossCoinShadow.position.y = 0.006;
  tossCoinShadow.visible = false;
  scene.add(tossCoinShadow);

  // Tournament Final Close-Up Championship Stage + Backdrop Wall + Winner Medals + Lifted Trophy + 3D Confetti
  const trophyStageGroup = new THREE.Group();
  trophyStageGroup.visible = false;
  scene.add(trophyStageGroup);

  const trophyPedestalMat = new THREE.MeshPhysicalMaterial({
    color: '#0F172A',
    metalness: 0.36,
    roughness: 0.32,
    clearcoat: 0.62,
    clearcoatRoughness: 0.22,
    envMapIntensity: 0.78,
  });
  const stageFrontDeck = new THREE.Mesh(
    new THREE.BoxGeometry(6.2, 0.30, 1.65),
    trophyPedestalMat
  );
  stageFrontDeck.position.set(0, 0.15, 0.28);
  stageFrontDeck.receiveShadow = true;
  trophyStageGroup.add(stageFrontDeck);

  const stageBackRiser = new THREE.Mesh(
    new THREE.BoxGeometry(5.8, 0.22, 0.92),
    new THREE.MeshPhysicalMaterial({
      color: '#111827',
      metalness: 0.40,
      roughness: 0.30,
      clearcoat: 0.60,
      clearcoatRoughness: 0.22,
      envMapIntensity: 0.78,
    })
  );
  stageBackRiser.position.set(0, 0.41, -0.40);
  stageBackRiser.receiveShadow = true;
  trophyStageGroup.add(stageBackRiser);

  const trophyRingMat = new THREE.MeshStandardMaterial({
    color: '#F5C542',
    emissive: '#F5C542',
    emissiveIntensity: 0.75,
    metalness: 0.86,
    roughness: 0.18,
    envMapIntensity: 1.05,
  });
  const stageFrontStrip = new THREE.Mesh(
    new THREE.BoxGeometry(6.24, 0.055, 0.06),
    trophyRingMat
  );
  stageFrontStrip.position.set(0, 0.285, 1.11);
  trophyStageGroup.add(stageFrontStrip);

  const backdropTexCache: Partial<Record<TournamentFormatId, THREE.CanvasTexture>> = {};
  const makeChampionBackdropTexture = (formatId: TournamentFormatId): THREE.CanvasTexture => {
    const cached = backdropTexCache[formatId];
    if (cached) return cached;
    const theme = TOURNAMENT_CELEBRATION_THEMES[formatId];
    const c = document.createElement('canvas');
    c.width = 768;
    c.height = 384;
    const ctx = c.getContext('2d');
    if (ctx) {
      const bg = ctx.createLinearGradient(0, 0, 768, 384);
      if (formatId === 'odi_wc') {
        bg.addColorStop(0, '#071329');
        bg.addColorStop(0.5, '#13274D');
        bg.addColorStop(1, '#071329');
      } else if (formatId === 't20_wc') {
        bg.addColorStop(0, '#071B36');
        bg.addColorStop(0.5, '#0E4A7B');
        bg.addColorStop(1, '#071B36');
      } else {
        bg.addColorStop(0, '#042219');
        bg.addColorStop(0.5, '#07503A');
        bg.addColorStop(1, '#042219');
      }
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, 768, 384);

      // Bold angled stadium rays like broadcast trophy presentation walls
      ctx.save();
      ctx.translate(384, 150);
      for (let r = 0; r < 14; r++) {
        ctx.rotate((Math.PI * 2) / 14);
        ctx.fillStyle = r % 2 === 0 ? theme.primaryHex : theme.secondaryHex;
        ctx.globalAlpha = r % 2 === 0 ? 0.22 : 0.10;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(-42, -320);
        ctx.lineTo(42, -320);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();

      // Center crest shield behind captain & trophy
      ctx.globalAlpha = 0.92;
      ctx.fillStyle = 'rgba(4, 10, 22, 0.72)';
      ctx.beginPath();
      ctx.roundRect(204, 34, 360, 140, 22);
      ctx.fill();
      ctx.lineWidth = 5;
      ctx.strokeStyle = theme.primaryHex;
      ctx.stroke();

      ctx.globalAlpha = 1;
      ctx.fillStyle = theme.primaryHex;
      ctx.font = '900 22px system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('NEXTGEN CRICKET', 384, 72);

      ctx.fillStyle = '#FFFFFF';
      ctx.font = '900 44px system-ui, -apple-system, sans-serif';
      const titleText =
        formatId === 'odi_wc'
          ? 'ODI WORLD CUP'
          : formatId === 't20_wc'
            ? 'T20 WORLD CUP'
            : 'KNOCKOUT CUP';
      ctx.fillText(titleText, 384, 124);

      ctx.fillStyle = theme.secondaryHex;
      ctx.font = '800 20px system-ui, -apple-system, sans-serif';
      ctx.fillText('★ CHAMPIONS ★', 384, 156);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = Math.min(8, maxAniso);
    tex.needsUpdate = true;
    backdropTexCache[formatId] = tex;
    return tex;
  };

  const backdropWallMat = new THREE.MeshStandardMaterial({
    color: '#FFFFFF',
    roughness: 0.45,
    metalness: 0.12,
    emissive: '#FFFFFF',
    emissiveIntensity: 0.24,
  });
  const backdropWall = new THREE.Mesh(new THREE.PlaneGeometry(6.6, 3.25), backdropWallMat);
  backdropWall.position.set(0, 1.88, -0.96);
  trophyStageGroup.add(backdropWall);

  const backdropTopTrim = new THREE.Mesh(new THREE.BoxGeometry(6.68, 0.08, 0.08), trophyRingMat);
  backdropTopTrim.position.set(0, 3.50, -0.95);
  trophyStageGroup.add(backdropTopTrim);

  // Trophy holder sits directly in scene so captain raises it high overhead above the front row
  const trophyHolder = new THREE.Group();
  trophyHolder.visible = false;
  scene.add(trophyHolder);

  const trophySpotlight = new THREE.PointLight('#F5C542', 0, 10, 1.3);
  trophySpotlight.position.set(0, 2.75, 2.95);
  trophyStageGroup.add(trophySpotlight);

  // 11 Gold Winner Medals worn around the chests of the winning squad
  const medalGroup = new THREE.Group();
  medalGroup.visible = false;
  scene.add(medalGroup);
  const medalDiscGeo = new THREE.CylinderGeometry(0.048, 0.048, 0.014, 16);
  const medalDiscMat = new THREE.MeshStandardMaterial({
    color: '#F5C542',
    metalness: 0.94,
    roughness: 0.16,
    envMapIntensity: 1.1,
    emissive: '#B45309',
    emissiveIntensity: 0.18,
  });
  const medalStrapGeo = new THREE.BoxGeometry(0.018, 0.13, 0.012);
  const medalStrapMat = new THREE.MeshPhysicalMaterial({
    color: '#DC2626',
    roughness: 0.62,
    sheen: 0.35,
    sheenRoughness: 0.68,
    envMapIntensity: 0.36,
  });
  const medalActors: THREE.Group[] = [];
  for (let i = 0; i < 11; i++) {
    const mg = new THREE.Group();
    const disc = new THREE.Mesh(medalDiscGeo, medalDiscMat);
    disc.rotation.x = Math.PI / 2;
    mg.add(disc);
    const strapL = new THREE.Mesh(medalStrapGeo, medalStrapMat);
    strapL.position.set(-0.036, 0.068, -0.005);
    strapL.rotation.z = 0.42;
    mg.add(strapL);
    const strapR = new THREE.Mesh(medalStrapGeo, medalStrapMat);
    strapR.position.set(0.036, 0.068, -0.005);
    strapR.rotation.z = -0.42;
    mg.add(strapR);
    medalGroup.add(mg);
    medalActors.push(mg);
  }

  let activeTrophyFormat: TournamentFormatId | null = null;
  let activeTrophyBuild: TournamentTrophyBuild | null = null;

  const ensureTournamentTrophy = (formatId: TournamentFormatId) => {
    if (activeTrophyFormat === formatId && activeTrophyBuild) return;
    if (activeTrophyBuild) {
      trophyHolder.remove(activeTrophyBuild.group);
      activeTrophyBuild.dispose();
      activeTrophyBuild = null;
    }
    const theme = TOURNAMENT_CELEBRATION_THEMES[formatId];
    activeTrophyBuild = createTournamentTrophyModel(formatId);
    activeTrophyBuild.group.scale.setScalar(0.58);
    trophyHolder.add(activeTrophyBuild.group);
    activeTrophyFormat = formatId;

    const wallTex = makeChampionBackdropTexture(formatId);
    backdropWallMat.map = wallTex;
    backdropWallMat.emissiveMap = wallTex;
    backdropWallMat.needsUpdate = true;
    trophyPedestalMat.color.set(theme.plinthColor);
    trophyRingMat.color.set(theme.ringEmissive);
    trophyRingMat.emissive.set(theme.ringEmissive);
    trophySpotlight.color.set(theme.primaryHex);
    medalStrapMat.color.set(theme.primaryHex);
  };

  const confettiGroup = new THREE.Group();
  confettiGroup.visible = false;
  scene.add(confettiGroup);
  const confettiGeo = new THREE.PlaneGeometry(0.11, 0.065);
  const confettiPieces: {
    mesh: THREE.Mesh;
    mat: THREE.MeshBasicMaterial;
    xSpan: number;
    zOffset: number;
    speed: number;
    seed: number;
    swirl: number;
  }[] = [];
  for (let i = 0; i < 72; i++) {
    const mat = new THREE.MeshBasicMaterial({
      color: '#F5C542',
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(confettiGeo, mat);
    confettiGroup.add(mesh);
    confettiPieces.push({
      mesh,
      mat,
      xSpan: (((i * 37) % 100) / 100 - 0.5) * 6.4,
      zOffset: (((i * 17) % 100) / 100 - 0.5) * 2.4,
      speed: 0.52 + ((i * 19) % 12) * 0.045,
      seed: ((i * 29) % 100) / 100,
      swirl: 0.35 + (i % 5) * 0.14,
    });
  }
  let activeConfettiFormat: TournamentFormatId | null = null;
  let celebrateColorsActive = false;
  const hideTrophyCelebrationProps = () => {
    trophyStageGroup.visible = false;
    trophyHolder.visible = false;
    medalGroup.visible = false;
    trophySpotlight.intensity = 0;
    confettiGroup.visible = false;
  };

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
      clearcoat: 0.84,
      clearcoatRoughness: 0.16,
      envMapIntensity: 0.95,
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

  // Subtle high-velocity cricket ball motion streak (fast deliveries & boundary hits)
  const streakCanvas = document.createElement('canvas');
  streakCanvas.width = 64;
  streakCanvas.height = 16;
  const sCtx = streakCanvas.getContext('2d')!;
  const streakGrad = sCtx.createLinearGradient(0, 0, 64, 0);
  streakGrad.addColorStop(0.0, 'rgba(255, 255, 255, 0.0)');
  streakGrad.addColorStop(0.55, 'rgba(255, 230, 235, 0.25)');
  streakGrad.addColorStop(1.0, 'rgba(255, 255, 255, 0.92)');
  sCtx.fillStyle = streakGrad;
  sCtx.fillRect(0, 0, 64, 16);
  const streakTex = new THREE.CanvasTexture(streakCanvas);
  streakTex.colorSpace = THREE.SRGBColorSpace;
  streakTex.needsUpdate = true;

  const streakGeo = new THREE.CylinderGeometry(0.005, 0.088, 1.0, 8, 1, true);
  streakGeo.rotateX(Math.PI / 2);
  const motionStreakMat = new THREE.MeshBasicMaterial({
    map: streakTex,
    color: '#FFD6DA',
    transparent: true,
    opacity: 0.30,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const motionStreakMesh = new THREE.Mesh(streakGeo, motionStreakMat);
  motionStreakMesh.visible = false;
  scene.add(motionStreakMesh);

  // Zero-GC pre-allocated Pitch & Outfield Dust Particle System (triggered on bounce/hit/dive)
  const MAX_DUST = 72;
  const dustPos = new Float32Array(MAX_DUST * 3);
  const dustVel = new Float32Array(MAX_DUST * 3);
  const dustLife = new Float32Array(MAX_DUST);
  const dustMaxLife = new Float32Array(MAX_DUST);
  const dustColor = new Float32Array(MAX_DUST * 3);
  for (let i = 0; i < MAX_DUST; i++) {
    dustPos[i * 3 + 1] = -99;
    dustLife[i] = 0;
    dustMaxLife[i] = 1;
  }
  const dustCanvas = document.createElement('canvas');
  dustCanvas.width = 32;
  dustCanvas.height = 32;
  const dCtx = dustCanvas.getContext('2d')!;
  const dGrad = dCtx.createRadialGradient(16, 16, 1, 16, 16, 15);
  dGrad.addColorStop(0.0, 'rgba(255, 255, 255, 0.92)');
  dGrad.addColorStop(0.45, 'rgba(255, 255, 255, 0.42)');
  dGrad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
  dCtx.fillStyle = dGrad;
  dCtx.fillRect(0, 0, 32, 32);
  const dustTex = new THREE.CanvasTexture(dustCanvas);
  dustTex.colorSpace = THREE.SRGBColorSpace;
  dustTex.needsUpdate = true;

  const dustGeo = new THREE.BufferGeometry();
  const dustPosAttr = new THREE.BufferAttribute(dustPos, 3);
  const dustColAttr = new THREE.BufferAttribute(dustColor, 3);
  dustGeo.setAttribute('position', dustPosAttr);
  dustGeo.setAttribute('color', dustColAttr);
  const dustMat = new THREE.PointsMaterial({
    size: 0.34,
    map: dustTex,
    transparent: true,
    opacity: 0.44,
    depthWrite: false,
    vertexColors: true,
    sizeAttenuation: true,
  });
  const dustPoints = new THREE.Points(dustGeo, dustMat);
  dustPoints.frustumCulled = false;
  scene.add(dustPoints);

  let dustWriteIdx = 0;
  let activeDustCount = 0;
  const emitDust = (
    wx: number,
    wy: number,
    wz: number,
    count: number,
    kind: 'pitch' | 'outfield'
  ) => {
    const budget = Math.min(MAX_DUST, activeProfile.particleBudget);
    if (budget <= 0 || count <= 0) return;
    const n = Math.min(count, budget);
    const cr = kind === 'pitch' ? 0.85 : 0.72;
    const cg = kind === 'pitch' ? 0.77 : 0.75;
    const cb = kind === 'pitch' ? 0.62 : 0.53;
    for (let i = 0; i < n; i++) {
      const idx = dustWriteIdx % MAX_DUST;
      dustWriteIdx += 1;
      const angle = (i / Math.max(1, n)) * Math.PI * 2 + (dustWriteIdx * 0.618) % 1;
      const spd = 0.7 + (i % 4) * 0.32;
      dustPos[idx * 3] = wx + Math.cos(angle) * 0.08;
      dustPos[idx * 3 + 1] = Math.max(0.03, wy);
      dustPos[idx * 3 + 2] = wz + Math.sin(angle) * 0.08;
      dustVel[idx * 3] = Math.cos(angle) * spd;
      dustVel[idx * 3 + 1] = 0.55 + (i % 3) * 0.28;
      dustVel[idx * 3 + 2] = Math.sin(angle) * spd;
      dustMaxLife[idx] = 0.48 + (i % 3) * 0.14;
      dustLife[idx] = dustMaxLife[idx];
      dustColor[idx * 3] = cr;
      dustColor[idx * 3 + 1] = cg;
      dustColor[idx * 3 + 2] = cb;
      activeDustCount = Math.max(activeDustCount, idx + 1);
    }
    dustPosAttr.needsUpdate = true;
    dustColAttr.needsUpdate = true;
  };

  const updateDustParticles = (dt: number) => {
    if (activeDustCount === 0) return;
    let anyAlive = false;
    for (let i = 0; i < MAX_DUST; i++) {
      if (dustLife[i] <= 0) continue;
      dustLife[i] -= dt;
      if (dustLife[i] <= 0) {
        dustLife[i] = 0;
        dustPos[i * 3 + 1] = -99;
        continue;
      }
      anyAlive = true;
      const fade = Math.max(0, dustLife[i] / Math.max(0.01, dustMaxLife[i]));
      const drag = Math.exp(-3.2 * dt);
      dustVel[i * 3] *= drag;
      dustVel[i * 3 + 1] = Math.max(-0.2, dustVel[i * 3 + 1] - 0.85 * dt);
      dustVel[i * 3 + 2] *= drag;
      dustPos[i * 3] += dustVel[i * 3] * dt;
      dustPos[i * 3 + 1] = Math.max(0.02, dustPos[i * 3 + 1] + dustVel[i * 3 + 1] * dt);
      dustPos[i * 3 + 2] += dustVel[i * 3 + 2] * dt;
      dustColor[i * 3] *= 0.94 + fade * 0.06;
      dustColor[i * 3 + 1] *= 0.94 + fade * 0.06;
      dustColor[i * 3 + 2] *= 0.94 + fade * 0.06;
    }
    dustPosAttr.needsUpdate = true;
    dustColAttr.needsUpdate = true;
    if (!anyAlive) {
      activeDustCount = 0;
    }
  };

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

  // Hawkeye flight trail + luminous camera-aligned Magnus curve ribbon (pre-allocated Float32Arrays)
  const trailPositions = new Float32Array(TRAIL_MAX_POINTS * 3);
  const trailGeo = new THREE.BufferGeometry();
  trailGeo.setAttribute('position', new THREE.BufferAttribute(trailPositions, 3));
  trailGeo.setDrawRange(0, 0);
  const trailMat = new THREE.LineBasicMaterial({
    color: '#D7FE18',
    transparent: true,
    opacity: 0.96,
    depthWrite: false,
  });
  const trailLine = new THREE.Line(trailGeo, trailMat);
  trailLine.renderOrder = 3;
  scene.add(trailLine);

  const ribbonPositions = new Float32Array(TRAIL_MAX_POINTS * 2 * 3);
  const ribbonIndices = new Uint16Array((TRAIL_MAX_POINTS - 1) * 6);
  for (let i = 0; i < TRAIL_MAX_POINTS - 1; i++) {
    const v = i * 2;
    const o = i * 6;
    ribbonIndices[o] = v;
    ribbonIndices[o + 1] = v + 1;
    ribbonIndices[o + 2] = v + 2;
    ribbonIndices[o + 3] = v + 1;
    ribbonIndices[o + 4] = v + 3;
    ribbonIndices[o + 5] = v + 2;
  }
  const trailRibbonGeo = new THREE.BufferGeometry();
  trailRibbonGeo.setAttribute('position', new THREE.BufferAttribute(ribbonPositions, 3));
  trailRibbonGeo.setIndex(new THREE.BufferAttribute(ribbonIndices, 1));
  trailRibbonGeo.setDrawRange(0, 0);
  const trailRibbonMat = new THREE.MeshBasicMaterial({
    color: '#D7FE18',
    transparent: true,
    opacity: 0.56,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const trailRibbonMesh = new THREE.Mesh(trailRibbonGeo, trailRibbonMat);
  trailRibbonMesh.frustumCulled = false;
  trailRibbonMesh.visible = false;
  trailRibbonMesh.renderOrder = 3;
  scene.add(trailRibbonMesh);
  const tmpRibbonDir = new THREE.Vector3();
  const tmpRibbonCam = new THREE.Vector3();
  const tmpRibbonSide = new THREE.Vector3();

  const updateTrailRibbonFromLine = (pointCount: number, maxHalfWidth: number, colorHex: string) => {
    if (pointCount < 2) {
      trailRibbonMesh.visible = false;
      return;
    }
    for (let i = 0; i < pointCount; i++) {
      const i3 = i * 3;
      const px = trailPositions[i3];
      const py = trailPositions[i3 + 1];
      const pz = trailPositions[i3 + 2];
      if (i < pointCount - 1) {
        tmpRibbonDir.set(
          trailPositions[i3 + 3] - px,
          trailPositions[i3 + 4] - py,
          trailPositions[i3 + 5] - pz
        );
      } else {
        tmpRibbonDir.set(
          px - trailPositions[i3 - 3],
          py - trailPositions[i3 - 2],
          pz - trailPositions[i3 - 1]
        );
      }
      if (tmpRibbonDir.lengthSq() < 1e-6) tmpRibbonDir.set(0, 0, 1);
      tmpRibbonCam.set(camera.position.x - px, camera.position.y - py, camera.position.z - pz);
      tmpRibbonSide.crossVectors(tmpRibbonDir, tmpRibbonCam);
      if (tmpRibbonSide.lengthSq() < 1e-6) tmpRibbonSide.set(1, 0, 0);
      tmpRibbonSide.normalize();
      const frac = i / Math.max(1, pointCount - 1);
      const halfW = maxHalfWidth * (0.22 + 0.78 * frac);
      const v6 = i * 6;
      ribbonPositions[v6] = px + tmpRibbonSide.x * halfW;
      ribbonPositions[v6 + 1] = py + tmpRibbonSide.y * halfW;
      ribbonPositions[v6 + 2] = pz + tmpRibbonSide.z * halfW;
      ribbonPositions[v6 + 3] = px - tmpRibbonSide.x * halfW;
      ribbonPositions[v6 + 4] = py - tmpRibbonSide.y * halfW;
      ribbonPositions[v6 + 5] = pz - tmpRibbonSide.z * halfW;
    }
    trailRibbonGeo.attributes.position.needsUpdate = true;
    trailRibbonGeo.setDrawRange(0, (pointCount - 1) * 6);
    trailRibbonMat.color.set(colorHex);
    trailRibbonMesh.visible = true;
  };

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
  let appliedTossHomePrimary = '';
  let appliedTossHomeSecondary = '';
  let appliedTossAwayPrimary = '';
  let appliedTossAwaySecondary = '';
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

    if (
      state.playerTeam.primary !== appliedTossHomePrimary ||
      state.playerTeam.secondary !== appliedTossHomeSecondary
    ) {
      appliedTossHomePrimary = state.playerTeam.primary;
      appliedTossHomeSecondary = state.playerTeam.secondary;
      tossCaptainHome.applyTeamColors(appliedTossHomePrimary, appliedTossHomeSecondary);
    }
    if (
      state.opponentTeam.primary !== appliedTossAwayPrimary ||
      state.opponentTeam.secondary !== appliedTossAwaySecondary
    ) {
      appliedTossAwayPrimary = state.opponentTeam.primary;
      appliedTossAwaySecondary = state.opponentTeam.secondary;
      tossCaptainAway.applyTeamColors(appliedTossAwayPrimary, appliedTossAwaySecondary);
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
        f.root.scale.setScalar(1);
        f.id = sf.id;
        f.name = sf.name;
        f.side = sf.side;
        f.baseX = sf.worldX;
        f.baseZ = sf.worldZ;
        f.skeleton.pelvis.position.y = f.basePelvisY;
        f.root.position.set(f.baseX, 0, f.baseZ);
        f.root.rotation.set(0, 0, 0);
        f.root.lookAt(0, 0, CREASE_Z);
        drawFielderDebugLabel(f.debugCanvas, f.debugTex, sf.id, sf.name, sf.worldX, sf.worldZ);
      }
      // Guarantee role-scoped visibility whenever switching innings (e.g., 1st -> 2nd innings)
      if (!isPracticeScene) {
        umpire.root.visible = true;
        nonStriker.root.visible = true;
        bowler.root.visible = true;
        wicketkeeper.root.visible = state.role === 'bowling';
        strikerActor.root.visible = state.role === 'bowling';
      }
    }
    if (isPracticeScene) {
      umpire.root.visible = false;
      nonStriker.root.visible = false;
    }
  };

  // Pre-allocated math helpers (zero GC inside render loop)
  const tmpBallPos = new THREE.Vector3();
  const prevBallPos = new THREE.Vector3();
  const streakDir = new THREE.Vector3();
  const streakUp = new THREE.Vector3(0, 0, 1);
  const streakQuat = new THREE.Quaternion();
  let prevBallWorldValid = false;
  let prevBallPhase = '';
  let prevBallY = 1;
  let flightBounceEmitted = false;
  let resultImpactEmitted = false;
  const tmpCamTargetPos = new THREE.Vector3();
  const tmpCamTargetLook = new THREE.Vector3();
  const curLookAt = new THREE.Vector3(
    0,
    initState.role === 'bowling' ? bowlingPovConfig.lookAtY : 1.02,
    initState.role === 'bowling' ? bowlingPovConfig.lookAtZ : -7.0
  );
  let activeCamRole: InningsRole = initState.role;
  let lastCutsceneActive = false;
  let lastCinematicCueId: CinematicCueId | null = null;
  let cinematicStaged = false;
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
          !(getRanBatRuns(state.outcome) === 1 && lp.z > 2)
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

    const nonStrikerRanRuns =
      !isPracticeScene && state.phase === 'result' ? getRanBatRuns(state.outcome) : 0;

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
    } else if (nonStrikerRanRuns > 0) {
      // Sprint realistically between the wickets strictly on bat-ran 1, 2, or 3 runs (handles NB+1..NB+3 accurately)
      const p = Math.min(1, state.phaseProgress);
      const laps = nonStrikerRanRuns;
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
  const _batAimDir = new THREE.Vector3();
  const _batUpHint = new THREE.Vector3(0, 1, 0);
  const _batAxisX = new THREE.Vector3();
  const _batAxisY = new THREE.Vector3();
  const _batAxisZ = new THREE.Vector3();
  const _batBasisMat = new THREE.Matrix4();
  const _batRecoilQuat = new THREE.Quaternion();
  const _batLocalX = new THREE.Vector3(1, 0, 0);
  const _ikTargetL = new THREE.Vector3();
  const _ikTargetR = new THREE.Vector3();
  const _ikPoleL = new THREE.Vector3();
  const _ikPoleR = new THREE.Vector3();
  const _ikShoulderPos = new THREE.Vector3();
  const _ikRefQuat = new THREE.Quaternion();
  const _ikLatOffset = new THREE.Vector3();

  interface LegPoseSnapshot {
    thighLQ: THREE.Quaternion;
    thighRQ: THREE.Quaternion;
    kneeLQ: THREE.Quaternion;
    kneeRQ: THREE.Quaternion;
    footLQ: THREE.Quaternion;
    footRQ: THREE.Quaternion;
  }
  const ikLegRestMap = new WeakMap<CricketSkeleton, LegPoseSnapshot>();
  const ikLegDirtySet = new WeakSet<CricketSkeleton>();

  const captureIkLegRestOnce = (sk: CricketSkeleton) => {
    if (!ikLegRestMap.has(sk)) {
      ikLegRestMap.set(sk, {
        thighLQ: sk.thighL.quaternion.clone(),
        thighRQ: sk.thighR.quaternion.clone(),
        kneeLQ: sk.kneeL.quaternion.clone(),
        kneeRQ: sk.kneeR.quaternion.clone(),
        footLQ: sk.footL.quaternion.clone(),
        footRQ: sk.footR.quaternion.clone(),
      });
    }
  };

  const restoreIkLegsIfDirty = (sk: CricketSkeleton) => {
    if (!ikLegDirtySet.has(sk)) return;
    const snap = ikLegRestMap.get(sk);
    if (!snap) return;
    sk.thighL.quaternion.copy(snap.thighLQ);
    sk.thighR.quaternion.copy(snap.thighRQ);
    sk.kneeL.quaternion.copy(snap.kneeLQ);
    sk.kneeR.quaternion.copy(snap.kneeRQ);
    sk.footL.quaternion.copy(snap.footLQ);
    sk.footR.quaternion.copy(snap.footRQ);
    ikLegDirtySet.delete(sk);
  };

  const applyCuppedCatchArmIK = (
    sk: CricketSkeleton,
    root: THREE.Object3D,
    ballTarget: THREE.Vector3,
    weight: number,
    spread = 0.055
  ) => {
    if (weight <= 0.001) return;
    root.updateMatrixWorld(true);
    root.getWorldQuaternion(_ikRefQuat);
    _ikLatOffset.set(spread, 0, 0).applyQuaternion(_ikRefQuat);
    _ikTargetL.copy(ballTarget).sub(_ikLatOffset);
    _ikTargetR.copy(ballTarget).add(_ikLatOffset);

    sk.chest.getWorldQuaternion(_ikRefQuat);
    sk.upperArmL.getWorldPosition(_ikShoulderPos);
    _ikPoleL.set(-0.48, -0.34, -0.10).applyQuaternion(_ikRefQuat).add(_ikShoulderPos);
    solveArmIK(sk, 'L', _ikTargetL, _ikPoleL, weight, { minBendRad: 0.16, maxReachRatio: 0.99 });

    sk.upperArmR.getWorldPosition(_ikShoulderPos);
    _ikPoleR.set(0.48, -0.34, -0.10).applyQuaternion(_ikRefQuat).add(_ikShoulderPos);
    solveArmIK(sk, 'R', _ikTargetR, _ikPoleR, weight, { minBendRad: 0.16, maxReachRatio: 0.99 });
  };

  const updateStrikerBatter = (state: RenderState, nowS: number) => {
    if (state.role !== 'bowling') {
      strikerActor.root.visible = false;
      return;
    }
    strikerActor.root.visible = true;
    // Mirror stance X by opponent handedness: RHB stands leg-side (-X), LHB stands (+X)
    const mirror = state.opponentHandedness === 'RHB' ? 1 : -1;
    const strikerRanRuns =
      !isPracticeScene && state.phase === 'result' && state.phaseProgress >= 0.24
        ? getRanBatRuns(state.outcome)
        : 0;
    const isRunning = strikerRanRuns > 0;

    const glbRest = strikerActor.isGlbActive ? strikerActor.glbRestPose : null;

    if (isRunning) {
      const p = Math.min(1, Math.max(0, (state.phaseProgress - 0.24) / 0.76));
      const laps = strikerRanRuns;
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
      strikerActor.skeleton.thighL.rotation.set(0, 0, 0);
      strikerActor.skeleton.thighR.rotation.set(0, 0, 0);
      strikerActor.skeleton.footL.rotation.set(0, 0, 0);
      strikerActor.skeleton.footR.rotation.set(0, 0, 0);
    }
    strikerActor.skeleton.kneeL.rotation.set(0.08, 0, 0);
    strikerActor.skeleton.kneeR.rotation.set(0.08, 0, 0);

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
        strikerActor.skeleton.kneeL.rotation.set(mirror === 1 ? kneeLX : kneeRX, 0, 0);
        strikerActor.skeleton.kneeR.rotation.set(mirror === 1 ? kneeRX : kneeLX, 0, 0);
        strikerActor.skeleton.upperArmL.rotation.set(armLX, 0, armLZ + mirror * 0.08);
        strikerActor.skeleton.upperArmR.rotation.set(armRX, 0, armRZ + mirror * 0.08);
        strikerActor.skeleton.forearmL.rotation.set(foreLX, 0, glbRest.forearmL.z + 0.08);
        strikerActor.skeleton.forearmR.rotation.set(foreRX, 0, glbRest.forearmR.z - 0.08);
        strikerActor.batPivot.rotation.set(batX, batY, batZ);
        alignGlbHandsOnBat();
      } else {
        strikerActor.skeleton.thighL.rotation.set(mirror === 1 ? thighLX : thighRX, 0, 0);
        strikerActor.skeleton.thighR.rotation.set(mirror === 1 ? thighRX : thighLX, 0, 0);
        strikerActor.skeleton.kneeL.rotation.set(mirror === 1 ? kneeLX : kneeRX, 0, 0);
        strikerActor.skeleton.kneeR.rotation.set(mirror === 1 ? kneeRX : kneeLX, 0, 0);
        strikerActor.skeleton.upperArmL.rotation.set(armLX, 0, armLZ * 0.65);
        strikerActor.skeleton.upperArmR.rotation.set(armRX, 0, armRZ * 0.65);
        strikerActor.skeleton.forearmL.rotation.set(foreLX, 0, -0.18);
        strikerActor.skeleton.forearmR.rotation.set(foreRX, 0, 0.16);
        strikerActor.batPivot.rotation.set(batX, batY, batZ);
        strikerActor.batPivot.position.set(batPosX, batPosY, batPosZ);
      }
      // Lock both gloved hands onto the bat handle via two-bone arm IK & prevent foot sinking
      solveTwoHandBatGripIK(
        strikerActor.skeleton,
        strikerActor.batPivot,
        mirror,
        isLeave ? 0.55 : 0.96
      );
      solveGroundedFeetIK(strikerActor.skeleton, strikerActor.root, 0, 0.9, { clampOnly: true });
    } else if (isFlight) {
      // Realistic anticipation during ball flight: crouch -> bat pickup/high backlift -> footwork step!
      const coil = THREE.MathUtils.smoothstep(flightP, 0.22, 0.92);
      const step = THREE.MathUtils.smoothstep(flightP, 0.56, 0.98);
      const isShort = state.delivery?.lengthBand === 'short' || state.delivery?.kind === 'bouncer';
      const delX = state.delivery ? (state.opponentHandedness === 'RHB' ? state.delivery.bounceX : -state.delivery.bounceX) : 0;
      const trackSide = THREE.MathUtils.clamp(delX, -1, 1);

      // Smooth pre-contact downswing anticipation once a swing is registered during flight
      const preSwing =
        state.activeShotZone !== null && state.swingAnimProgress > 0
          ? Math.min(1, state.swingAnimProgress / 0.22)
          : 0;
      const preZone = state.activeShotZone;
      const preSideBias =
        preZone === 'front_off' || preZone === 'back_off'
          ? -0.22
          : preZone === 'front_leg' || preZone === 'back_leg'
            ? 0.26
            : 0;
      const preBackFoot =
        preZone === 'back_off' || preZone === 'back_middle' || preZone === 'back_leg';
      const footZShift =
        preSwing > 0 ? (preBackFoot ? 0.14 : -0.24) * preSwing : isShort ? 0.16 * step : -0.20 * step;
      const strideL = isShort ? 0.12 * step : -0.28 * step;
      const strideR = isShort ? -0.22 * step : 0.18 * step;

      strikerActor.root.position.set(-0.34 * mirror - trackSide * 0.08 * step * mirror, 0, CREASE_Z - 0.10 + footZShift);
      strikerActor.root.rotation.y = Math.PI;
      strikerActor.skeleton.spine.rotation.x = 0.15 + coil * 0.08 + preSwing * 0.05;
      strikerActor.skeleton.spine.rotation.y = mirror * (-coil * 0.28 - trackSide * 0.14 * step + preSideBias * preSwing);
      strikerActor.skeleton.kneeL.rotation.set(0.10 + coil * 0.14 + (isShort ? 0 : 0.08 * step) + preSwing * 0.08, 0, 0);
      strikerActor.skeleton.kneeR.rotation.set(0.10 + coil * 0.14 + (isShort ? 0.10 * step : 0), 0, 0);

      if (glbRest) {
        strikerActor.skeleton.thighL.rotation.set(mirror === 1 ? strideL : strideR, 0, glbRest.thighL.z);
        strikerActor.skeleton.thighR.rotation.set(mirror === 1 ? strideR : strideL, 0, glbRest.thighR.z);
        strikerActor.skeleton.upperArmL.rotation.set(-0.48 + coil * 0.26 - step * 0.18 - preSwing * 0.24, 0, 0.36 + mirror * 0.08);
        strikerActor.skeleton.upperArmR.rotation.set(-0.48 + coil * 0.28 - step * 0.20 - preSwing * 0.24, 0, -0.36 + mirror * 0.08);
        strikerActor.skeleton.forearmL.rotation.set(-0.36 - coil * 0.32 - preSwing * 0.10, 0, glbRest.forearmL.z + 0.08);
        strikerActor.skeleton.forearmR.rotation.set(-0.36 - coil * 0.32 - preSwing * 0.10, 0, glbRest.forearmR.z - 0.08);
        strikerActor.batPivot.rotation.set(
          THREE.MathUtils.lerp(0.24 + coil * 0.56 - step * 0.22, -0.38, preSwing),
          mirror * (0.20 + coil * 0.24 + preSideBias * preSwing),
          mirror * (-0.06 - coil * 0.12)
        );
        alignGlbHandsOnBat();
      } else {
        strikerActor.skeleton.thighL.rotation.set(mirror === 1 ? strideL : strideR, 0, 0);
        strikerActor.skeleton.thighR.rotation.set(mirror === 1 ? strideR : strideL, 0, 0);
        strikerActor.skeleton.upperArmL.rotation.set(-0.56 + coil * 0.34 - preSwing * 0.26, 0, 0.24);
        strikerActor.skeleton.upperArmR.rotation.set(-0.52 + coil * 0.36 - preSwing * 0.26, 0, -0.24);
        strikerActor.skeleton.forearmL.rotation.set(-0.58 - coil * 0.18, 0, -0.18);
        strikerActor.skeleton.forearmR.rotation.set(-0.62 - coil * 0.18, 0, 0.16);
        strikerActor.batPivot.rotation.set(
          THREE.MathUtils.lerp(0.18 + coil * 0.62 - step * 0.20, -0.36, preSwing),
          mirror * (0.22 + coil * 0.26 + preSideBias * preSwing),
          mirror * -0.18
        );
        strikerActor.batPivot.position.set(0.18 * mirror, 0.94 + coil * 0.16 - preSwing * 0.08, 0.24 - coil * 0.12 + preSwing * 0.14);
      }
      solveTwoHandBatGripIK(strikerActor.skeleton, strikerActor.batPivot, mirror, 0.96);
      solveGroundedFeetIK(strikerActor.skeleton, strikerActor.root, 0, 0.9, { clampOnly: true });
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
        strikerActor.skeleton.forearmL.rotation.set(-0.58, 0, -0.18);
        strikerActor.skeleton.forearmR.rotation.set(-0.62, 0, 0.16);
        strikerActor.batPivot.rotation.set(0.18 + tap, mirror * 0.22, mirror * -0.15);
        strikerActor.batPivot.position.set(0.18 * mirror, 0.94, 0.24);
      }
      solveTwoHandBatGripIK(strikerActor.skeleton, strikerActor.batPivot, mirror, 0.96);
      solveGroundedFeetIK(strikerActor.skeleton, strikerActor.root, 0, 0.9, { clampOnly: true });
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
    restoreIkLegsIfDirty(wicketkeeper.skeleton);
    captureIkLegRestOnce(wicketkeeper.skeleton);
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
        if (ballActive) {
          applyCuppedCatchArmIK(wicketkeeper.skeleton, wicketkeeper.root, ballPos, reachT * 0.90);
        }
        solveGroundedFeetIK(wicketkeeper.skeleton, wicketkeeper.root, 0, 0.9, { clampOnly: true });
        ikLegDirtySet.add(wicketkeeper.skeleton);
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
        solveGroundedFeetIK(wicketkeeper.skeleton, wicketkeeper.root, 0, 0.9, { clampOnly: true });
        ikLegDirtySet.add(wicketkeeper.skeleton);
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
        getRanBatRuns(state.outcome) === 1 &&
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
      if (ballActive && p > 0.56 && p < 0.90) {
        const dist = ballPos.distanceTo(wicketkeeper.root.position);
        if (dist < 4.5) {
          const trackW = readyT * (1 - THREE.MathUtils.smoothstep(dist, 1.2, 4.5)) * 0.65;
          applyCuppedCatchArmIK(wicketkeeper.skeleton, wicketkeeper.root, ballPos, trackW);
        }
      }
      solveGroundedFeetIK(wicketkeeper.skeleton, wicketkeeper.root, 0, 0.9, { clampOnly: true });
      ikLegDirtySet.add(wicketkeeper.skeleton);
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
    if (ballActive && gather > 0.05) {
      const dist = ballPos.distanceTo(wicketkeeper.root.position);
      if (dist < 2.5) {
        const gatherW = gather * (1 - THREE.MathUtils.smoothstep(dist, 0.8, 2.5)) * 0.55;
        applyCuppedCatchArmIK(wicketkeeper.skeleton, wicketkeeper.root, ballPos, gatherW);
      }
    }
    solveGroundedFeetIK(wicketkeeper.skeleton, wicketkeeper.root, 0, 0.9, { clampOnly: true });
    ikLegDirtySet.add(wicketkeeper.skeleton);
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
    umpire.skeleton.spine.rotation.set(isIdle ? breath * 0.018 : 0, 0, 0);
    umpire.skeleton.head.rotation.y = isIdle ? Math.sin(nowS * 0.72) * 0.085 : 0;
    umpire.skeleton.thighL.rotation.set(0, 0, 0);
    umpire.skeleton.thighR.rotation.set(0, 0, 0);
    umpire.skeleton.kneeL.rotation.set(0, 0, 0);
    umpire.skeleton.kneeR.rotation.set(0, 0, 0);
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
      restoreIkLegsIfDirty(f.skeleton);
      captureIkLegRestOnce(f.skeleton);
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
            applyCuppedCatchArmIK(f.skeleton, f.root, ballPos, setT * 0.92);
            solveGroundedFeetIK(f.skeleton, f.root, 0, 0.9, { clampOnly: true });
            ikLegDirtySet.add(f.skeleton);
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
            solveGroundedFeetIK(f.skeleton, f.root, 0, 0.9, { clampOnly: true });
            ikLegDirtySet.add(f.skeleton);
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
            if (crouch > 0.05) {
              _ikTargetR.set(ballPos.x, Math.max(0.08, ballPos.y), ballPos.z);
              f.root.updateMatrixWorld(true);
              f.skeleton.chest.getWorldQuaternion(_ikRefQuat);
              f.skeleton.upperArmR.getWorldPosition(_ikShoulderPos);
              _ikPoleR.set(0.45, 0.10, -0.25).applyQuaternion(_ikRefQuat).add(_ikShoulderPos);
              solveArmIK(f.skeleton, 'R', _ikTargetR, _ikPoleR, crouch * 0.88, {
                minBendRad: 0.12,
                maxReachRatio: 0.99,
              });
            }
            solveGroundedFeetIK(f.skeleton, f.root, 0, 0.9, { clampOnly: true });
            ikLegDirtySet.add(f.skeleton);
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
    const pref: GraphicsQualityPreference = state.graphicsQuality ?? 'auto';
    if (pref !== lastPref) {
      lastPref = pref;
      autoFloorTier = null;
      fpsMonitor.reset();
      applyQualityProfile(resolveGraphicsQualityProfile(isSoftwareGl, isMobileGpu, pref));
    } else if (pref === 'auto' && !isSoftwareGl) {
      const steppedTier = fpsMonitor.sampleFrame(dt, activeProfile.tier);
      if (steppedTier && steppedTier !== autoFloorTier) {
        autoFloorTier = steppedTier;
        applyQualityProfile(resolveGraphicsQualityProfile(isSoftwareGl, isMobileGpu, steppedTier));
      }
    }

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
      applyBallMagnusRotation(ballMesh, state.delivery, dt);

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

      // Luminous Magnus curved trajectory ribbon + crisp core line
      const count = Math.max(2, Math.floor(state.phaseProgress * TRAIL_MAX_POINTS));
      for (let i = 0; i < count; i++) {
        const tt = (i / Math.max(1, count - 1)) * state.phaseProgress;
        sampleBallWorldPos(state.delivery, tt, trailTmp);
        trailPositions[i * 3] = trailTmp.x;
        trailPositions[i * 3 + 1] = trailTmp.y;
        trailPositions[i * 3 + 2] = trailTmp.z;
      }
      const deliveryAccent = state.delivery.color || '#D7FE18';
      trailGeo.attributes.position.needsUpdate = true;
      trailGeo.setDrawRange(0, count);
      trailMat.color.set(deliveryAccent);
      trailLine.visible = true;
      updateTrailRibbonFromLine(count, 0.048, deliveryAccent);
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
        const throwToKeeper = getRanBatRuns(state.outcome) === 1 && lp.z > 2;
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
        !(getRanBatRuns(state.outcome) === 1 && getResultBallLandingPoint(state.outcome).z > 2);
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
        const trailHex = isReturning
          ? '#FFFFFF'
          : activeCatchPlan
            ? '#EF4444'
            : state.outcome.isSix
              ? '#FFC20F'
              : state.outcome.isFour
                ? '#78FF06'
                : '#38BDF8';
        trailMat.color.set(trailHex);
        const showTrail =
          activeCatchPlan !== null
            ? state.phaseProgress < activeCatchPlan.catchMomentFrac
            : activeThrowTarget === null || state.phaseProgress < 0.48 || state.phaseProgress >= 0.58;
        trailLine.visible = showTrail;
        if (showTrail) {
          updateTrailRibbonFromLine(clampedCount, state.outcome.isSix ? 0.085 : 0.052, trailHex);
        } else {
          trailRibbonMesh.visible = false;
        }
      } else {
        trailLine.visible = false;
        trailRibbonMesh.visible = false;
      }
    } else {
      ballMesh.visible = false;
      ballHalo.visible = false;
      ballShadow.visible = false;
      trailLine.visible = false;
      trailRibbonMesh.visible = false;
    }

    // Track bounce/impact dust puffs & fast-ball velocity streak (zero GC)
    if (state.phase !== prevBallPhase) {
      prevBallPhase = state.phase;
      flightBounceEmitted = false;
      resultImpactEmitted = false;
      prevBallWorldValid = false;
    }
    if (ballActive && ballMesh.visible) {
      if (state.phase === 'flight' && state.delivery) {
        const releaseZ = -9.45;
        const targetZ = PITCH_HALF_LEN - 0.15;
        const bounceZ = pitchNormToWorld(state.delivery.bounceX, state.delivery.bounceZ).z;
        const bounceFrac = Math.max(0.24, Math.min(0.93, (bounceZ - releaseZ) / (targetZ - releaseZ)));
        if (!flightBounceEmitted && state.phaseProgress >= bounceFrac) {
          flightBounceEmitted = true;
          const bw = pitchNormToWorld(state.delivery.bounceX, state.delivery.bounceZ);
          emitDust(bw.x, 0.04, bw.z, 11, 'pitch');
        }
      } else if (state.phase === 'result' && state.outcome) {
        if (!resultImpactEmitted && state.outcome.dismissal === 'BOWLED') {
          resultImpactEmitted = true;
          emitDust(0, 0.05, PITCH_HALF_LEN, 12, 'pitch');
        } else if (
          !resultImpactEmitted &&
          prevBallWorldValid &&
          prevBallY > 0.14 &&
          tmpBallPos.y <= 0.09 &&
          Math.hypot(tmpBallPos.x, tmpBallPos.z) < 62
        ) {
          resultImpactEmitted = true;
          emitDust(tmpBallPos.x, 0.04, tmpBallPos.z, 9, 'outfield');
        }
      }

      const showStreak =
        activeProfile.motionStreak &&
        prevBallWorldValid &&
        ((state.phase === 'flight' && (state.delivery?.speedKph ?? 0) >= 122) ||
          (state.phase === 'result' &&
            Boolean(
              state.outcome &&
                (state.outcome.isSix ||
                  state.outcome.isFour ||
                  (state.outcome.exitSpeedKph ?? 0) >= 95)
            )));
      if (showStreak) {
        streakDir.subVectors(tmpBallPos, prevBallPos);
        const stepDist = streakDir.length();
        const speedEstimate = stepDist / Math.max(0.004, dt);
        if (stepDist > 0.01 && speedEstimate > 9) {
          streakDir.divideScalar(stepDist);
          const streakLen = THREE.MathUtils.clamp(speedEstimate * 0.036, 0.45, 2.2);
          motionStreakMesh.visible = true;
          motionStreakMesh.position.copy(tmpBallPos).addScaledVector(streakDir, -streakLen * 0.5);
          streakQuat.setFromUnitVectors(streakUp, streakDir);
          motionStreakMesh.quaternion.copy(streakQuat);
          motionStreakMesh.scale.set(1, 1, streakLen);
          motionStreakMat.opacity = THREE.MathUtils.clamp(speedEstimate * 0.0085, 0.14, 0.34);
        } else {
          motionStreakMesh.visible = false;
        }
      } else {
        motionStreakMesh.visible = false;
      }

      prevBallPos.copy(tmpBallPos);
      prevBallY = tmpBallPos.y;
      prevBallWorldValid = true;
    } else {
      motionStreakMesh.visible = false;
      prevBallWorldValid = false;
    }
    updateDustParticles(dt);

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

    // Always ensure umpire rests at home crease unless a toss cutscene temporarily stages them
    const cinematicCue = state.cinematicCue?.active ? state.cinematicCue : null;
    const cinematicActive = Boolean(cinematicCue);

    let tossCamOverride: {
      pos: [number, number, number];
      lookAt: [number, number, number];
      fov: number;
    } | null = null;
    let tossCamHardSnap = false;

    if (cinematicCue && !isPracticeScene) {
      cinematicStaged = true;
      const t = Math.max(0, Math.min(1, cinematicCue.progress));
      const glbRest = strikerActor.isGlbActive ? strikerActor.glbRestPose : null;

      if (cinematicCue.id === 'stadium_opening' || cinematicCue.id === 'pitch_report') {
        // Completely EMPTY stadium & unobstructed 22-yard pitch strip
        umpire.root.visible = false;
        bowler.root.visible = false;
        nonStriker.root.visible = false;
        strikerActor.root.visible = false;
        wicketkeeper.root.visible = false;
        tossCaptainHome.root.visible = false;
        tossCaptainAway.root.visible = false;
        tossCoinGroup.visible = false;
        tossCoinShadow.visible = false;
        hideTrophyCelebrationProps();
        for (let i = 0; i < fielderActors.length; i++) {
          fielderActors[i].root.visible = false;
        }
      } else if (cinematicCue.id === 'toss_ceremony') {
        hideTrophyCelebrationProps();
        // ONLY Umpire + 2 clean jersey captains + 3D gold toss coin (NO pads, NO helmets, NO fielders!)
        bowler.root.visible = false;
        nonStriker.root.visible = false;
        strikerActor.root.visible = false;
        wicketkeeper.root.visible = false;
        for (let i = 0; i < fielderActors.length; i++) {
          fielderActors[i].root.visible = false;
        }

        umpire.root.visible = true;
        umpire.root.position.set(0, 0, -1.65);
        umpire.root.rotation.y = 0;

        tossCaptainHome.root.visible = true;
        tossCaptainHome.root.position.set(-1.05, 0, -0.35);
        tossCaptainHome.root.rotation.y = Math.PI * 0.44;
        tossCaptainHome.skeleton.thighL.rotation.x = 0;
        tossCaptainHome.skeleton.thighR.rotation.x = 0;
        tossCaptainHome.skeleton.shoulderL.rotation.x = 0.08;
        tossCaptainHome.skeleton.shoulderR.rotation.x = -0.14 + Math.sin(nowS * 2.2) * 0.04;

        tossCaptainAway.root.visible = true;
        tossCaptainAway.root.position.set(1.05, 0, -0.35);
        tossCaptainAway.root.rotation.y = -Math.PI * 0.44;
        tossCaptainAway.skeleton.thighL.rotation.x = 0;
        tossCaptainAway.skeleton.thighR.rotation.x = 0;
        tossCaptainAway.skeleton.shoulderL.rotation.x = 0.08;
        tossCaptainAway.skeleton.shoulderR.rotation.x = -0.12 + Math.sin(nowS * 2.0 + 1.1) * 0.04;

        const tossAnim = state.tossAnim;
        const flipperSide = tossAnim?.flipper ?? 'player';
        const flippingCaptain = flipperSide === 'opponent' ? tossCaptainAway : tossCaptainHome;
        const handX = flipperSide === 'opponent' ? 0.66 : -0.66;
        const handZ = flipperSide === 'opponent' ? -0.46 : -0.22;
        const landX = 0.0;
        const landY = tossCoinThick * 0.5 + 0.004;
        const landZ = 0.24;
        const portraitBoost = camera.aspect < 0.8 ? 10 : 0;

        tossCoinGroup.visible = true;
        tossCoinShadow.visible = true;

        if (!tossAnim || tossAnim.phase === 'calling') {
          // Captain holds coin ready in hand while waiting for player's Heads/Tails call
          flippingCaptain.skeleton.shoulderR.rotation.x = -0.62 + Math.sin(nowS * 2.6) * 0.04;
          tossCoinGroup.position.set(handX, 0.99 + Math.sin(nowS * 2.6) * 0.012, handZ);
          tossCoinGroup.rotation.set(0.35, 0, 0);
          tossCoinShadow.position.set(handX, 0.006, handZ);
          tossCoinShadow.scale.setScalar(0.55);
          (tossCoinShadow.material as THREE.MeshBasicMaterial).opacity = 0.16;
        } else if (tossAnim.phase === 'flipping') {
          const p = Math.max(0, Math.min(1, tossAnim.progress));
          const finalTurns = tossAnim.result === 'TAILS' ? Math.PI * 9 : Math.PI * 8;

          // Captain hand visibly flicks upward then relaxes
          if (p < 0.22) {
            const lift = p / 0.22;
            const eLift = lift * lift * (3 - 2 * lift);
            flippingCaptain.skeleton.shoulderR.rotation.x = THREE.MathUtils.lerp(-0.62, -2.18, eLift);
          } else if (p < 0.55) {
            const relax = (p - 0.22) / 0.33;
            flippingCaptain.skeleton.shoulderR.rotation.x = THREE.MathUtils.lerp(-2.18, -0.35, relax);
          } else {
            flippingCaptain.skeleton.shoulderR.rotation.x = -0.35;
          }

          let coinX = handX;
          let coinY = 0.99;
          let coinZ = handZ;
          let rotX = 0.35;
          let rotZ = 0;

          if (p < 0.12) {
            // Brief hand raise before release
            const r = p / 0.12;
            coinY = THREE.MathUtils.lerp(0.99, 1.44, r);
            coinX = THREE.MathUtils.lerp(handX, handX * 0.85, r);
            rotX = THREE.MathUtils.lerp(0.35, Math.PI * 0.6, r);
          } else if (p < 0.80) {
            // Parabolic arc soaring upward & descending cleanly onto the pitch
            const f = (p - 0.12) / 0.68;
            const fEase = f * f * (3 - 2 * f);
            coinX = THREE.MathUtils.lerp(handX * 0.85, landX, fEase);
            coinZ = THREE.MathUtils.lerp(handZ, landZ, fEase);
            const baseLin = THREE.MathUtils.lerp(1.44, landY, f);
            coinY = baseLin + 4.0 * f * (1 - f) * 2.45;
            const spinEase = 1 - Math.pow(1 - f, 1.65);
            rotX = THREE.MathUtils.lerp(Math.PI * 0.6, finalTurns, spinEase);
            rotZ = Math.sin(f * Math.PI * 4) * (1 - f) * 0.24;
          } else if (p < 0.92) {
            // Small crisp metallic bounce settling flat on the pitch surface
            const b = (p - 0.80) / 0.12;
            coinX = landX;
            coinZ = landZ;
            coinY = landY + Math.sin(b * Math.PI) * 0.06;
            rotX = finalTurns + Math.sin(b * Math.PI) * 0.16;
            rotZ = Math.sin(b * Math.PI * 2) * (1 - b) * 0.05;
          } else {
            // Resting dead flat showing HEADS or TAILS clearly facing UP
            coinX = landX;
            coinZ = landZ;
            coinY = landY;
            rotX = finalTurns;
            rotZ = 0;
          }

          tossCoinGroup.position.set(coinX, coinY, coinZ);
          tossCoinGroup.rotation.set(rotX, 0, rotZ);

          tossCoinShadow.position.set(coinX, 0.006, coinZ);
          const hNorm = Math.min(1, Math.max(0, (coinY - landY) / 3.3));
          tossCoinShadow.scale.setScalar(THREE.MathUtils.lerp(1.08, 0.42, hNorm));
          (tossCoinShadow.material as THREE.MeshBasicMaterial).opacity = THREE.MathUtils.lerp(0.45, 0.10, hNorm);

          // Camera choreography:
          // 1) Side angle seeing captain toss the coin up (0.0 -> 0.28)
          // 2) Smooth chase arcing up over the coin as it falls down (0.28 -> 0.72)
          // 3) Crisp top-down / high-angle close-up over the landed coin on the pitch (0.72 -> 1.0)
          if (p < 0.28) {
            const s = p / 0.28;
            const se = s * s * (3 - 2 * s);
            const sideSign = flipperSide === 'opponent' ? -1 : 1;
            tossCamOverride = {
              pos: [
                THREE.MathUtils.lerp(sideSign * 1.85, sideSign * 1.25, se),
                THREE.MathUtils.lerp(1.56, 2.55, se),
                THREE.MathUtils.lerp(4.45, 3.10, se),
              ],
              lookAt: [
                THREE.MathUtils.lerp(handX * 0.45, coinX * 0.75, se),
                THREE.MathUtils.lerp(1.14, Math.max(1.15, coinY * 0.92), se),
                THREE.MathUtils.lerp(handZ, coinZ, se),
              ],
              fov: 38 + portraitBoost * 0.6,
            };
          } else if (p < 0.72) {
            const s = (p - 0.28) / 0.44;
            const se = s * s * (3 - 2 * s);
            const sideSign = flipperSide === 'opponent' ? -1 : 1;
            tossCamOverride = {
              pos: [
                THREE.MathUtils.lerp(sideSign * 1.25, 0.0, se),
                THREE.MathUtils.lerp(2.55, 0.92, se),
                THREE.MathUtils.lerp(3.10, 0.72, se),
              ],
              lookAt: [
                THREE.MathUtils.lerp(coinX * 0.75, landX, se),
                THREE.MathUtils.lerp(Math.max(0.75, coinY), Math.max(0.03, coinY * 0.8), se),
                THREE.MathUtils.lerp(coinZ, landZ - 0.01, se),
              ],
              fov: THREE.MathUtils.lerp(38, 31, se) + portraitBoost * 0.5,
            };
          } else {
            const s = (p - 0.72) / 0.28;
            const se = s * s * (3 - 2 * s);
            const targetY = camera.aspect < 0.8 ? 0.44 : 0.36;
            const targetZ = camera.aspect < 0.8 ? 0.44 : 0.40;
            tossCamOverride = {
              pos: [0.0, THREE.MathUtils.lerp(0.92, targetY, se), THREE.MathUtils.lerp(0.72, targetZ, se)],
              lookAt: [landX, 0.01, landZ - 0.02],
              fov: THREE.MathUtils.lerp(31, 28, se) + portraitBoost * 0.42,
            };
          }
        } else {
          // 'landed' phase — coin sits flat on the pitch showing exact HEADS / TAILS face UP
          const finalAngle = tossAnim.result === 'TAILS' ? Math.PI : 0;
          tossCoinGroup.position.set(landX, landY, landZ);
          tossCoinGroup.rotation.set(finalAngle, 0, 0);
          tossCoinShadow.position.set(landX, 0.006, landZ);
          tossCoinShadow.scale.setScalar(1.08);
          (tossCoinShadow.material as THREE.MeshBasicMaterial).opacity = 0.45;
          flippingCaptain.skeleton.shoulderR.rotation.x = -0.25;

          const holdY = camera.aspect < 0.8 ? 0.44 : 0.36;
          const holdZ = camera.aspect < 0.8 ? 0.44 : 0.40;
          tossCamOverride = {
            pos: [Math.sin(nowS * 0.6) * 0.015, holdY, holdZ],
            lookAt: [landX, 0.01, landZ - 0.02],
            fov: 28 + portraitBoost * 0.42,
          };
          tossCamHardSnap = false;
        }
      } else if (cinematicCue.id === 'team_walkout') {
        // Bowling/fielding XI walking onto the field in a single-file column (classic TV broadcast entrance!)
        hideTrophyCelebrationProps();
        tossCaptainHome.root.visible = false;
        tossCaptainAway.root.visible = false;
        tossCoinGroup.visible = false;
        tossCoinShadow.visible = false;
        strikerActor.root.visible = false;
        nonStriker.root.visible = false;

        const walkEase = t * t * (3 - 2 * t);
        const leadZ = THREE.MathUtils.lerp(-25.5, -14.8, walkEase);
        const spacing = 1.28;
        const strideBase = Math.sin(t * Math.PI * 10);

        const umpStride = Math.sin(t * Math.PI * 10 - 0.55);
        umpire.root.visible = true;
        umpire.root.position.set(0.55, Math.abs(umpStride) * 0.026, leadZ + 1.85);
        umpire.root.rotation.y = 0;
        umpire.skeleton.thighL.rotation.x = umpStride * 0.34;
        umpire.skeleton.thighR.rotation.x = -umpStride * 0.34;
        umpire.skeleton.kneeL.rotation.x = Math.max(0.05, -umpStride * 0.36);
        umpire.skeleton.kneeR.rotation.x = Math.max(0.05, umpStride * 0.36);
        umpire.leftArmPivot.rotation.set(-umpStride * 0.24, 0, 0.08);
        umpire.rightArmPivot.rotation.set(umpStride * 0.24, 0, -0.08);
        umpire.skeleton.forearmL.rotation.set(-0.14 - Math.max(0, umpStride) * 0.2, 0, 0);
        umpire.skeleton.forearmR.rotation.set(-0.14 - Math.max(0, -umpStride) * 0.2, 0, 0);
        umpire.skeleton.spine.rotation.set(0.03, umpStride * 0.04, 0);

        // Slot 0: Bowler leading the single-file column
        bowler.root.visible = true;
        bowler.root.position.set(0.0, Math.abs(strideBase) * 0.032, leadZ);
        bowler.root.rotation.y = 0;
        bowler.leftLegPivot.rotation.x = strideBase * 0.36;
        bowler.rightLegPivot.rotation.x = -strideBase * 0.36;
        bowler.leftArmPivot.rotation.x = -strideBase * 0.26;
        bowler.rightArmPivot.rotation.x = strideBase * 0.26;
        bowler.rightArmPivot.rotation.z = -0.05;

        // Slot 1: Wicketkeeper right behind bowler
        const wkStride = Math.sin(t * Math.PI * 10 + 0.65);
        wicketkeeper.root.visible = true;
        wicketkeeper.root.position.set(0.11, Math.abs(wkStride) * 0.028, leadZ - spacing);
        wicketkeeper.root.rotation.y = 0;
        wicketkeeper.skeleton.thighL.rotation.x = wkStride * 0.34;
        wicketkeeper.skeleton.thighR.rotation.x = -wkStride * 0.34;
        wicketkeeper.skeleton.shoulderL.rotation.x = -wkStride * 0.24;
        wicketkeeper.skeleton.shoulderR.rotation.x = wkStride * 0.24;

        // Slots 2..10: All 9 fielders walking strictly behind in a clean single-file line
        for (let i = 0; i < fielderActors.length; i++) {
          const f = fielderActors[i];
          const slot = i + 2;
          const fStride = Math.sin(t * Math.PI * 10 + slot * 0.65);
          const swayX = Math.sin(slot * 1.15) * 0.14;
          f.root.visible = true;
          f.root.position.set(swayX, Math.abs(fStride) * 0.028, leadZ - slot * spacing);
          f.root.rotation.set(0, 0, 0);
          f.skeleton.thighL.rotation.x = fStride * 0.36;
          f.skeleton.thighR.rotation.x = -fStride * 0.36;
          f.skeleton.shoulderL.rotation.x = -fStride * 0.26;
          f.skeleton.shoulderR.rotation.x = fStride * 0.26;
        }
      } else if (cinematicCue.id === 'batsman_walkout') {
        // Opening batters #1 & #2 walk in SIDE-BY-SIDE from the boundary toward the square (never snapping straight to crease!)
        hideTrophyCelebrationProps();
        tossCaptainHome.root.visible = false;
        tossCaptainAway.root.visible = false;
        tossCoinGroup.visible = false;
        tossCoinShadow.visible = false;
        umpire.root.visible = true;
        umpire.root.position.set(0, 0, umpireHomeZ);
        umpire.root.rotation.y = 0;
        wicketkeeper.root.visible = true;
        bowler.root.visible = true;
        bowler.root.position.set(0.64, 0, -15.2);
        bowler.root.rotation.y = 0;

        for (let i = 0; i < fielderActors.length; i++) {
          const f = fielderActors[i];
          f.root.visible = true;
          f.root.position.set(f.baseX, 0, f.baseZ);
          f.root.lookAt(0, 0, CREASE_Z);
          f.skeleton.thighL.rotation.x = 0;
          f.skeleton.thighR.rotation.x = 0;
          f.skeleton.shoulderL.rotation.x = 0;
          f.skeleton.shoulderR.rotation.x = 0;
        }

        const walkEase = t * t * (3 - 2 * t);
        const walkStride = Math.sin(t * Math.PI * 9);
        const z = THREE.MathUtils.lerp(26.2, 18.2, walkEase);

        strikerActor.root.visible = true;
        strikerActor.root.position.set(-0.68, Math.abs(walkStride) * 0.03, z);
        strikerActor.root.rotation.y = Math.PI;
        if (glbRest) {
          strikerActor.skeleton.thighL.rotation.set(walkStride * 0.34, 0, glbRest.thighL.z);
          strikerActor.skeleton.thighR.rotation.set(-walkStride * 0.34, 0, glbRest.thighR.z);
          strikerActor.skeleton.kneeL.rotation.x = Math.max(0.04, -walkStride * 0.38);
          strikerActor.skeleton.kneeR.rotation.x = Math.max(0.04, walkStride * 0.38);
          strikerActor.skeleton.spine.rotation.x = 0.05;
        } else {
          strikerActor.skeleton.thighL.rotation.x = walkStride * 0.34;
          strikerActor.skeleton.thighR.rotation.x = -walkStride * 0.34;
        }

        const nsStride = Math.sin(t * Math.PI * 9 + 0.55);
        nonStriker.root.visible = true;
        nonStriker.root.position.set(0.68, Math.abs(nsStride) * 0.028, z + 0.18);
        nonStriker.root.rotation.y = Math.PI;
        nonStriker.leftLegPivot.rotation.x = nsStride * 0.34;
        nonStriker.rightLegPivot.rotation.x = -nsStride * 0.34;
        nonStriker.leftArmPivot.rotation.x = -nsStride * 0.22;
        nonStriker.rightArmPivot.rotation.x = nsStride * 0.22;
      } else if (cinematicCue.id === 'batter_crossing') {
        // Outgoing dismissed batter walks off toward pavilion (+Z) while the new incoming batter walks past them (-Z)
        hideTrophyCelebrationProps();
        tossCaptainHome.root.visible = false;
        tossCaptainAway.root.visible = false;
        tossCoinGroup.visible = false;
        tossCoinShadow.visible = false;
        umpire.root.visible = true;
        umpire.root.position.set(0, 0, umpireHomeZ);
        umpire.root.rotation.y = 0;
        wicketkeeper.root.visible = true;
        bowler.root.visible = true;
        bowler.root.position.set(0.64, 0, -15.2);
        bowler.root.rotation.y = 0;

        for (let i = 0; i < fielderActors.length; i++) {
          const f = fielderActors[i];
          const clap = i % 2 === 0 ? Math.abs(Math.sin(nowS * 6.5 + i * 0.9)) * 0.18 : 0;
          f.root.visible = true;
          f.root.position.set(f.baseX, 0, f.baseZ);
          f.root.lookAt(0, 0, CREASE_Z);
          f.skeleton.thighL.rotation.x = 0;
          f.skeleton.thighR.rotation.x = 0;
          f.skeleton.shoulderL.rotation.set(clap > 0 ? -0.78 : 0, 0, clap > 0 ? 0.18 - clap : 0);
          f.skeleton.shoulderR.rotation.set(clap > 0 ? -0.78 : 0, 0, clap > 0 ? -0.18 + clap : 0);
        }

        const walkEase = t * t * (3 - 2 * t);
        const outZ = THREE.MathUtils.lerp(14.0, 26.4, walkEase);
        const inZ = THREE.MathUtils.lerp(26.4, 14.0, walkEase);
        const outStride = Math.sin(t * Math.PI * 4.8);
        const inStride = Math.sin(t * Math.PI * 5.2 + 0.6);
        const crossWindow = Math.max(0, 1 - Math.abs(t - 0.5) / 0.22);

        // Dismissed batter walking OFF toward the boundary (+Z), slightly downcast
        strikerActor.root.visible = true;
        strikerActor.root.position.set(-0.82, Math.abs(outStride) * 0.022, outZ);
        strikerActor.root.rotation.set(0, 0, 0);
        strikerActor.batPivot.rotation.set(0.35, 0, 0);
        if (glbRest) {
          strikerActor.skeleton.thighL.rotation.set(outStride * 0.28, 0, glbRest.thighL.z);
          strikerActor.skeleton.thighR.rotation.set(-outStride * 0.28, 0, glbRest.thighR.z);
          strikerActor.skeleton.kneeL.rotation.x = Math.max(0.04, -outStride * 0.30);
          strikerActor.skeleton.kneeR.rotation.x = Math.max(0.04, outStride * 0.30);
          strikerActor.skeleton.spine.rotation.set(0.11, 0, 0);
          strikerActor.skeleton.head.rotation.set(0.16, crossWindow * 0.24, 0);
          strikerActor.skeleton.shoulderL.rotation.set(-outStride * 0.16, 0, 0.08);
          strikerActor.skeleton.shoulderR.rotation.set(outStride * 0.14 + 0.18, 0, -0.08);
        } else {
          strikerActor.skeleton.thighL.rotation.x = outStride * 0.28;
          strikerActor.skeleton.thighR.rotation.x = -outStride * 0.28;
          strikerActor.skeleton.spine.rotation.set(0.11, 0, 0);
          strikerActor.skeleton.head.rotation.set(0.16, crossWindow * 0.24, 0);
        }

        // New incoming batter walking IN from the boundary (-Z), upright and focused
        nonStriker.root.visible = true;
        nonStriker.root.position.set(0.82, Math.abs(inStride) * 0.028, inZ);
        nonStriker.root.rotation.set(0, Math.PI, 0);
        nonStriker.leftLegPivot.rotation.x = inStride * 0.34;
        nonStriker.rightLegPivot.rotation.x = -inStride * 0.34;
        nonStriker.skeleton.kneeL.rotation.x = Math.max(0.04, -inStride * 0.36);
        nonStriker.skeleton.kneeR.rotation.x = Math.max(0.04, inStride * 0.36);
        nonStriker.leftArmPivot.rotation.set(-inStride * 0.24, 0, 0.06);
        nonStriker.rightArmPivot.rotation.set(inStride * 0.20, 0, -0.06);
        nonStriker.skeleton.spine.rotation.set(0.02, 0, 0);
        nonStriker.skeleton.head.rotation.set(0, -crossWindow * 0.28, 0);
      } else if (cinematicCue.id === 'bowler_intro') {
        hideTrophyCelebrationProps();
        tossCaptainHome.root.visible = false;
        tossCaptainAway.root.visible = false;
        tossCoinGroup.visible = false;
        tossCoinShadow.visible = false;
        umpire.root.visible = true;
        umpire.root.position.set(0, 0, umpireHomeZ);
        umpire.root.rotation.y = 0;
        const jogStride = Math.sin(t * Math.PI * 5);
        bowler.root.visible = true;
        bowler.root.position.set(0.55, Math.abs(jogStride) * 0.04, THREE.MathUtils.lerp(-16.2, -13.2, t));
        bowler.root.rotation.y = 0.14;
        bowler.leftLegPivot.rotation.x = jogStride * 0.34;
        bowler.rightLegPivot.rotation.x = -jogStride * 0.34;
        bowler.leftArmPivot.rotation.x = -jogStride * 0.25;
        bowler.rightArmPivot.rotation.x = jogStride * 0.25;
      } else if (cinematicCue.id === 'fifty_celebration' || cinematicCue.id === 'century_celebration') {
        const isCentury = cinematicCue.id === 'century_celebration';
        hideTrophyCelebrationProps();
        tossCaptainHome.root.visible = false;
        tossCaptainAway.root.visible = false;
        tossCoinGroup.visible = false;
        tossCoinShadow.visible = false;
        umpire.root.visible = false;
        bowler.root.visible = false;
        wicketkeeper.root.visible = false;

        // Background fielders applaud warmly toward the crease
        for (let i = 0; i < fielderActors.length; i++) {
          const f = fielderActors[i];
          const clap = Math.abs(Math.sin(nowS * 7.2 + i * 0.8)) * 0.28;
          f.root.visible = true;
          f.root.position.set(f.baseX, 0, f.baseZ);
          f.root.lookAt(0, 0, CREASE_Z);
          f.skeleton.thighL.rotation.x = 0;
          f.skeleton.thighR.rotation.x = 0;
          f.skeleton.shoulderL.rotation.set(-0.92, 0, 0.22 - clap);
          f.skeleton.shoulderR.rotation.set(-0.92, 0, -0.22 + clap);
          f.skeleton.head.rotation.set(0, 0, 0);
        }

        // Non-striker stands beside striker clapping warmly
        const nsClap = Math.abs(Math.sin(nowS * 8.0)) * 0.34;
        nonStriker.root.visible = true;
        nonStriker.root.position.set(1.04, 0, CREASE_Z - 0.14);
        nonStriker.root.rotation.y = Math.PI - 0.44;
        nonStriker.body.rotation.x = 0.04;
        nonStriker.leftLegPivot.rotation.x = 0;
        nonStriker.rightLegPivot.rotation.x = 0;
        nonStriker.leftArmPivot.rotation.set(-1.05, 0, 0.24 - nsClap);
        nonStriker.rightArmPivot.rotation.set(-1.12, 0, -0.24 + nsClap);

        strikerActor.root.visible = true;
        const basePelvisY = glbRest ? glbRest.pelvisY : 0.92;

        // Lock bat handle strictly inside right glove (handR) for clean single-hand sky bat raises
        const lockBatToRightHand = () => {
          strikerActor.root.updateMatrixWorld(true);
          strikerActor.skeleton.handR.getWorldPosition(_strikerHandR);
          strikerActor.root.worldToLocal(_strikerHandR);
          _strikerGripOff.set(0, -0.10, 0).applyQuaternion(strikerActor.batPivot.quaternion);
          strikerActor.batPivot.position.copy(_strikerHandR).sub(_strikerGripOff);
        };

        // Align bat cleanly as a horizontal rifle barrel from handR (handle) through handL (blade support)
        const lockBatAsDhoniRifle = (recoilKick: number) => {
          strikerActor.root.updateMatrixWorld(true);
          strikerActor.skeleton.handR.getWorldPosition(_strikerHandR);
          strikerActor.skeleton.handL.getWorldPosition(_strikerHandL);
          strikerActor.root.worldToLocal(_strikerHandR);
          strikerActor.root.worldToLocal(_strikerHandL);

          _batAimDir.subVectors(_strikerHandL, _strikerHandR);
          if (_batAimDir.lengthSq() < 1e-4) {
            _batAimDir.set(0, 0.08, 1);
          }
          _batAimDir.normalize();

          // In bat local space, blade extends along -Y, handle knob at +Y, wide face along +Z
          _batAxisY.copy(_batAimDir).negate();
          _batUpHint.set(0, 1, 0);
          _batAxisX.crossVectors(_batAxisY, _batUpHint);
          if (_batAxisX.lengthSq() < 1e-4) {
            _batAxisX.set(1, 0, 0);
          }
          _batAxisX.normalize();
          _batAxisZ.crossVectors(_batAxisX, _batAxisY).normalize();
          _batBasisMat.makeBasis(_batAxisX, _batAxisY, _batAxisZ);
          strikerActor.batPivot.quaternion.setFromRotationMatrix(_batBasisMat);

          // Apply sharp muzzle-up recoil pitch around bat's horizontal cross-axis on every shot
          if (recoilKick > 0.001) {
            _batRecoilQuat.setFromAxisAngle(_batLocalX, -recoilKick * 0.38);
            strikerActor.batPivot.quaternion.multiply(_batRecoilQuat);
          }

          // Keep handle grip centered at handR (slightly behind so stock sits near shoulder/chest)
          _strikerGripOff.set(0, -0.09, 0).applyQuaternion(strikerActor.batPivot.quaternion);
          strikerActor.batPivot.position.copy(_strikerHandR).sub(_strikerGripOff);
        };

        if (!isCentury) {
          // 50 HALF-CENTURY CELEBRATION — Dignified normal bat raise toward pavilion & crowd
          const raiseRaw = t < 0.25 ? t / 0.25 : t > 0.80 ? (1 - t) / 0.20 : 1;
          const raiseE = raiseRaw * raiseRaw * (3 - 2 * raiseRaw);
          const acknowledgeYaw = Math.sin(Math.max(0, Math.min(1, (t - 0.22) / 0.62)) * Math.PI * 1.3) * 0.28;

          strikerActor.root.position.set(0, 0, CREASE_Z - 0.15);
          strikerActor.root.rotation.set(0, Math.PI + acknowledgeYaw * 0.45, 0);
          strikerActor.skeleton.pelvis.position.y = basePelvisY;
          strikerActor.skeleton.spine.rotation.set(-0.04 * raiseE, acknowledgeYaw * 0.55, 0);
          strikerActor.skeleton.head.rotation.set(
            t > 0.28 && t < 0.72 ? Math.sin(((t - 0.28) / 0.44) * Math.PI * 2) * 0.10 : 0,
            acknowledgeYaw * 0.35,
            0
          );
          strikerActor.skeleton.kneeL.rotation.x = 0.06;
          strikerActor.skeleton.kneeR.rotation.x = 0.06;

          const armRX = THREE.MathUtils.lerp(-0.34, -2.74, raiseE);
          const armLX = THREE.MathUtils.lerp(-0.24, -0.52, raiseE);
          if (glbRest) {
            strikerActor.skeleton.thighL.rotation.set(0, 0, glbRest.thighL.z);
            strikerActor.skeleton.thighR.rotation.set(0, 0, glbRest.thighR.z);
            strikerActor.skeleton.upperArmL.rotation.set(armLX, 0, 0.26);
            strikerActor.skeleton.upperArmR.rotation.set(armRX, 0, -0.20);
            strikerActor.skeleton.forearmL.rotation.set(-0.42, 0, glbRest.forearmL.z);
            strikerActor.skeleton.forearmR.rotation.set(THREE.MathUtils.lerp(-0.45, -0.16, raiseE), 0, glbRest.forearmR.z);
          } else {
            strikerActor.skeleton.thighL.rotation.x = 0;
            strikerActor.skeleton.thighR.rotation.x = 0;
            strikerActor.skeleton.upperArmL.rotation.set(armLX, 0, 0.22);
            strikerActor.skeleton.upperArmR.rotation.set(armRX, 0, -0.18);
          }

          // Upright bat locked cleanly inside right glove, swaying gently as player salutes pavilion
          strikerActor.batPivot.rotation.set(
            THREE.MathUtils.lerp(-0.28, -2.96, raiseE),
            0.14 * raiseE,
            Math.sin(nowS * 3.0) * 0.06 * raiseE - 0.08
          );
          lockBatToRightHand();
        } else {
          // 100 CENTURY CELEBRATION — MS Dhoni's Gun-Shot Bat Celebration (3/4 side profile, rifle grip & 3 shots) + Sky Salute!
          if (t < 0.18) {
            // Beat 1: Quick proud bat raise & nod before turning into the Gun-Shot stance
            const u1 = t / 0.18;
            const u1e = u1 * u1 * (3 - 2 * u1);
            strikerActor.root.position.set(0, 0, CREASE_Z - 0.15);
            strikerActor.root.rotation.set(0, THREE.MathUtils.lerp(Math.PI, Math.PI - 0.56, u1e), 0);
            strikerActor.skeleton.pelvis.position.y = basePelvisY;
            strikerActor.skeleton.spine.rotation.set(-0.06 * u1e, 0, 0);
            strikerActor.skeleton.head.rotation.set(Math.sin(u1 * Math.PI) * 0.10, 0, 0);
            strikerActor.skeleton.kneeL.rotation.x = 0.08;
            strikerActor.skeleton.kneeR.rotation.x = 0.08;
            if (glbRest) {
              strikerActor.skeleton.thighL.rotation.set(0, 0, glbRest.thighL.z);
              strikerActor.skeleton.thighR.rotation.set(0, 0, glbRest.thighR.z);
              strikerActor.skeleton.upperArmL.rotation.set(THREE.MathUtils.lerp(-0.42, -0.78, u1e), 0, 0.28);
              strikerActor.skeleton.upperArmR.rotation.set(THREE.MathUtils.lerp(-0.42, -2.62, u1e), 0, -0.20);
              strikerActor.skeleton.forearmL.rotation.set(-0.45, 0, glbRest.forearmL.z);
              strikerActor.skeleton.forearmR.rotation.set(-0.18, 0, glbRest.forearmR.z);
            } else {
              strikerActor.skeleton.thighL.rotation.x = 0;
              strikerActor.skeleton.thighR.rotation.x = 0;
              strikerActor.skeleton.upperArmL.rotation.set(THREE.MathUtils.lerp(-0.42, -0.78, u1e), 0, 0.24);
              strikerActor.skeleton.upperArmR.rotation.set(THREE.MathUtils.lerp(-0.42, -2.62, u1e), 0, -0.20);
            }
            strikerActor.batPivot.rotation.set(THREE.MathUtils.lerp(-0.32, -2.92, u1e), 0.12, -0.10);
            lockBatToRightHand();
          } else if (t < 0.78) {
            // Beat 2: MS Dhoni Gun-Shot Celebration — 3/4 side profile so full rifle bat & 3 recoil kicks read clearly!
            const u2 = (t - 0.18) / 0.60;
            const crouchBlend = Math.min(1, u2 / 0.14);
            const cb = crouchBlend * crouchBlend * (3 - 2 * crouchBlend);
            const shotU = (u2 * 3) % 1;
            const recoil = u2 > 0.10 && shotU < 0.36 ? Math.sin((shotU / 0.36) * Math.PI) : 0;
            const aimSweep = THREE.MathUtils.lerp(-0.24, 0.28, u2);

            strikerActor.root.position.set(0, 0, CREASE_Z - 0.15);
            // 3/4 profile facing toward front-left crowd/dugout so camera sees the full bat length sideways-forward!
            strikerActor.root.rotation.set(0, Math.PI - 0.64 + aimSweep * 0.42, 0);
            strikerActor.skeleton.pelvis.position.y = basePelvisY - 0.08 * cb;
            strikerActor.skeleton.spine.rotation.set(0.10 - recoil * 0.10, aimSweep * 0.35, 0);
            strikerActor.skeleton.head.rotation.set(0.06 - recoil * 0.12, 0.18, 0);
            strikerActor.skeleton.kneeL.rotation.x = THREE.MathUtils.lerp(0.08, 0.34, cb);
            strikerActor.skeleton.kneeR.rotation.x = THREE.MathUtils.lerp(0.08, 0.22, cb);

            if (glbRest) {
              strikerActor.skeleton.thighL.rotation.set(-0.24 * cb, 0, glbRest.thighL.z);
              strikerActor.skeleton.thighR.rotation.set(0.20 * cb, 0, glbRest.thighR.z);
              // Right hand tucked near right chest/ribs holding bat handle; Left hand extended forward supporting blade
              strikerActor.skeleton.upperArmR.rotation.set(-0.46 + recoil * 0.22, 0, -0.18);
              strikerActor.skeleton.forearmR.rotation.set(-1.52 - recoil * 0.16, 0, glbRest.forearmR.z - 0.12);
              strikerActor.skeleton.upperArmL.rotation.set(-1.32 + recoil * 0.14, 0, 0.34);
              strikerActor.skeleton.forearmL.rotation.set(-0.38, 0, glbRest.forearmL.z + 0.08);
            } else {
              strikerActor.skeleton.thighL.rotation.x = -0.24 * cb;
              strikerActor.skeleton.thighR.rotation.x = 0.20 * cb;
              strikerActor.skeleton.upperArmR.rotation.set(-0.46 + recoil * 0.22, 0, -0.16);
              strikerActor.skeleton.forearmR.rotation.set(-1.52 - recoil * 0.16, 0, 0.10);
              strikerActor.skeleton.upperArmL.rotation.set(-1.32 + recoil * 0.14, 0, 0.32);
              strikerActor.skeleton.forearmL.rotation.set(-0.38, 0, -0.08);
            }
            lockBatAsDhoniRifle(recoil);
          } else {
            // Beat 3: Stand tall & raise bat straight skyward in final triumphant salute!
            const u3 = (t - 0.78) / 0.22;
            const u3e = u3 * u3 * (3 - 2 * u3);
            strikerActor.root.position.set(0, 0, CREASE_Z - 0.15);
            strikerActor.root.rotation.set(0, THREE.MathUtils.lerp(Math.PI - 0.52, Math.PI, u3e), 0);
            strikerActor.skeleton.pelvis.position.y = THREE.MathUtils.lerp(basePelvisY - 0.08, basePelvisY, u3e);
            strikerActor.skeleton.spine.rotation.set(THREE.MathUtils.lerp(0.10, -0.05, u3e), 0, 0);
            strikerActor.skeleton.head.rotation.set(-0.08 * u3e, 0, 0);
            strikerActor.skeleton.kneeL.rotation.x = THREE.MathUtils.lerp(0.34, 0.06, u3e);
            strikerActor.skeleton.kneeR.rotation.x = THREE.MathUtils.lerp(0.22, 0.06, u3e);

            if (glbRest) {
              strikerActor.skeleton.thighL.rotation.set(THREE.MathUtils.lerp(-0.24, 0, u3e), 0, glbRest.thighL.z);
              strikerActor.skeleton.thighR.rotation.set(THREE.MathUtils.lerp(0.20, 0, u3e), 0, glbRest.thighR.z);
              strikerActor.skeleton.upperArmL.rotation.set(THREE.MathUtils.lerp(-1.32, -0.44, u3e), 0, 0.28);
              strikerActor.skeleton.upperArmR.rotation.set(THREE.MathUtils.lerp(-0.46, -2.78, u3e), 0, -0.18);
              strikerActor.skeleton.forearmL.rotation.set(-0.42, 0, glbRest.forearmL.z);
              strikerActor.skeleton.forearmR.rotation.set(THREE.MathUtils.lerp(-1.52, -0.16, u3e), 0, glbRest.forearmR.z);
            } else {
              strikerActor.skeleton.thighL.rotation.x = THREE.MathUtils.lerp(-0.24, 0, u3e);
              strikerActor.skeleton.thighR.rotation.x = THREE.MathUtils.lerp(0.20, 0, u3e);
              strikerActor.skeleton.upperArmL.rotation.set(THREE.MathUtils.lerp(-1.32, -0.44, u3e), 0, 0.24);
              strikerActor.skeleton.upperArmR.rotation.set(THREE.MathUtils.lerp(-0.46, -2.78, u3e), 0, -0.18);
              strikerActor.skeleton.forearmL.rotation.set(-0.42, 0, 0);
              strikerActor.skeleton.forearmR.rotation.set(THREE.MathUtils.lerp(-1.52, -0.16, u3e), 0, 0);
            }
            strikerActor.batPivot.rotation.set(THREE.MathUtils.lerp(-1.55, -2.96, u3e), 0.12, -0.08);
            lockBatToRightHand();
          }
        }
      } else if (cinematicCue.id === 'match_win') {
        tossCoinGroup.visible = false;
        tossCoinShadow.visible = false;

        const winSide = cinematicCue.winningSide ?? 'bowling';
        const trophyFormatId =
          cinematicCue.showTournamentTrophy && cinematicCue.tournamentFormatId
            ? cinematicCue.tournamentFormatId
            : null;
        const trophyTheme = trophyFormatId
          ? TOURNAMENT_CELEBRATION_THEMES[trophyFormatId]
          : null;
        const showTrophy = Boolean(trophyFormatId && trophyTheme && winSide !== 'tie');

        const enterEase = Math.min(1, t / 0.25);
        const e = enterEase * enterEase * (3 - 2 * enterEase);
        const celebTempo = trophyTheme ? trophyTheme.celebrationTempo : 7.4;
        const jumpAmp = trophyTheme ? trophyTheme.jumpAmplitude : 0.11;
        const battingTeam = state.role === 'batting' ? state.playerTeam : state.opponentTeam;
        const fieldingTeam = state.role === 'batting' ? state.opponentTeam : state.playerTeam;
        const winningTeam = winSide === 'batting' ? battingTeam : fieldingTeam;

        if (showTrophy && trophyFormatId && trophyTheme) {
          // TOURNAMENT FINAL CLOSE-UP PODIUM CELEBRATION:
          // Whole 11-player winning squad shoulder-to-shoulder on a two-tier Championship Stage,
          // gold winner medals, Tournament Champion Backdrop behind them, confetti raining down,
          // and center Captain lifting the distinct 3D Trophy high above his head!
          umpire.root.visible = false;
          bowler.root.visible = false;
          wicketkeeper.root.visible = false;
          strikerActor.root.visible = false;
          nonStriker.root.visible = false;

          const stageZ = 0.78;
          trophyStageGroup.visible = true;
          trophyStageGroup.position.set(0, 0, stageZ);
          trophySpotlight.intensity = 3.2;

          ensureTournamentTrophy(trophyFormatId);
          if (activeConfettiFormat !== trophyFormatId) {
            for (let c = 0; c < confettiPieces.length; c++) {
              confettiPieces[c].mat.color.set(
                trophyTheme.confettiColors[c % trophyTheme.confettiColors.length]
              );
            }
            activeConfettiFormat = trophyFormatId;
          }

          confettiGroup.visible = true;
          confettiGroup.position.set(0, 0, stageZ);
          for (let c = 0; c < confettiPieces.length; c++) {
            const p = confettiPieces[c];
            const cycle = (nowS * p.speed + p.seed) % 1;
            if (trophyFormatId === 'odi_wc') {
              // Royal golden upward fountain arcs + raining ribbons behind & around stage
              const x = p.xSpan + Math.sin(nowS * 2.2 + c) * p.swirl;
              const y = c % 3 === 0 ? 0.4 + Math.sin(cycle * Math.PI) * 3.2 : 3.9 - cycle * 3.4;
              p.mesh.position.set(x, y, p.zOffset);
              p.mesh.rotation.set(nowS * 2.8 + c, nowS * 2.1, c * 0.5);
            } else if (trophyFormatId === 't20_wc') {
              // High-energy electric cyan/gold swirling shower across the T20 backdrop
              const x = p.xSpan + Math.sin(nowS * 3.8 + c * 0.7) * (p.swirl * 1.4);
              const y = 4.0 - cycle * 3.6;
              p.mesh.position.set(x, y, p.zOffset + Math.cos(nowS * 2.4 + c) * 0.28);
              p.mesh.rotation.set(nowS * 5.2 + c, nowS * 4.4, nowS * 3.6);
            } else {
              // Knockout Cup explosive confetti burst cascading over the squad
              const x = p.xSpan * (0.65 + cycle * 0.45) + Math.cos(nowS * 3.0 + c) * p.swirl;
              const y = 3.95 - cycle * 3.55;
              p.mesh.position.set(x, y, p.zOffset);
              p.mesh.rotation.set(nowS * 4.1 + c, nowS * 3.2, Math.sin(nowS * 4.5 + c));
            }
          }

          // Re-color all 11 clean-jersey celebrating actors to the exact winning team colors
          celebrateColorsActive = true;
          const stagePlayers = [tossCaptainHome, tossCaptainAway, ...fielderActors];
          for (let i = 0; i < stagePlayers.length; i++) {
            stagePlayers[i].applyTeamColors(winningTeam.primary, winningTeam.secondary);
          }

          // Front Row (5 players on y = 0.30, z = 1.08), Center index 0 = Captain lifting Trophy!
          // Back Row (6 players on raised tier y = 0.52, z = 0.42) standing cleanly between front shoulders
          const stageSlots: { x: number; y: number; z: number; isCaptain: boolean }[] = [
            { x: 0.0, y: 0.30, z: stageZ + 0.32, isCaptain: true },
            { x: -0.92, y: 0.30, z: stageZ + 0.30, isCaptain: false },
            { x: 0.92, y: 0.30, z: stageZ + 0.30, isCaptain: false },
            { x: -1.80, y: 0.30, z: stageZ + 0.28, isCaptain: false },
            { x: 1.80, y: 0.30, z: stageZ + 0.28, isCaptain: false },
            { x: -0.46, y: 0.52, z: stageZ - 0.34, isCaptain: false },
            { x: 0.46, y: 0.52, z: stageZ - 0.34, isCaptain: false },
            { x: -1.36, y: 0.52, z: stageZ - 0.36, isCaptain: false },
            { x: 1.36, y: 0.52, z: stageZ - 0.36, isCaptain: false },
            { x: -2.22, y: 0.52, z: stageZ - 0.38, isCaptain: false },
            { x: 2.22, y: 0.52, z: stageZ - 0.38, isCaptain: false },
          ];

          medalGroup.visible = true;
          for (let i = 0; i < stagePlayers.length; i++) {
            const actor = stagePlayers[i];
            const slot = stageSlots[i];
            const bounce = Math.abs(Math.sin(nowS * celebTempo + i * 0.55)) * jumpAmp * e;
            const playerY = slot.y + bounce;

            actor.root.visible = true;
            actor.root.position.set(slot.x, playerY, slot.z);
            // Slight inward celebratory angle toward center camera
            actor.root.rotation.set(0, -slot.x * 0.06, 0);
            actor.skeleton.thighL.rotation.x = Math.sin(nowS * celebTempo + i) * 0.12;
            actor.skeleton.thighR.rotation.x = -Math.sin(nowS * celebTempo + i) * 0.12;

            if (slot.isCaptain) {
              // Captain raises BOTH arms straight overhead to lift the 3D Trophy high!
              const liftSway = Math.sin(nowS * 2.6) * 0.05;
              actor.skeleton.shoulderL.rotation.set(-2.88 + liftSway, 0, -0.14);
              actor.skeleton.shoulderR.rotation.set(-2.88 + liftSway, 0, 0.14);

              trophyHolder.visible = true;
              trophyHolder.position.set(
                slot.x,
                playerY + 1.92 + Math.sin(nowS * 2.6) * 0.035,
                slot.z + 0.06
              );
              trophyHolder.rotation.set(
                0.08,
                Math.sin(nowS * 1.4) * 0.28,
                Math.sin(nowS * 2.2) * 0.06
              );
            } else {
              // Teammates raise hands & pump fists excitedly toward camera
              const pump = Math.sin(nowS * (celebTempo + 1.2) + i * 0.9) * 0.24;
              const style = i % 3;
              if (style === 0) {
                // Both arms raised high in V-victory
                actor.skeleton.shoulderL.rotation.set(-2.62 + pump, 0, 0.24);
                actor.skeleton.shoulderR.rotation.set(-2.68 - pump, 0, -0.24);
              } else if (style === 1) {
                // Left arm raised high, right arm bent at waist cheering
                actor.skeleton.shoulderL.rotation.set(-2.78 + pump, 0, 0.20);
                actor.skeleton.shoulderR.rotation.set(-0.55 + pump * 0.5, 0, -0.18);
              } else {
                // Right arm raised high, left arm cheering
                actor.skeleton.shoulderL.rotation.set(-0.55 - pump * 0.5, 0, 0.18);
                actor.skeleton.shoulderR.rotation.set(-2.78 - pump, 0, -0.20);
              }
            }

            // Gold winner medal hung over chest
            medalActors[i].position.set(slot.x, playerY + 1.24, slot.z + 0.135);
            medalActors[i].rotation.y = -slot.x * 0.06;
          }
        } else {
          // NON-TOURNAMENT / REGULAR MATCH WIN — Natural, grounded post-match handshake / chat & calm walk-off!
          hideTrophyCelebrationProps();
          umpire.root.visible = false;

          const turnEaseRaw = Math.max(0, Math.min(1, (t - 0.44) / 0.14));
          const turnEase = turnEaseRaw * turnEaseRaw * (3 - 2 * turnEaseRaw);
          const walkRaw = Math.max(0, Math.min(1, (t - 0.50) / 0.50));
          const walkEase = walkRaw * walkRaw * (3 - 2 * walkRaw);
          const handshakeWave = Math.sin(nowS * 5.2) * 0.08;

          if (winSide === 'batting') {
            // NORMAL BATTING WIN — Two unbeaten batters meet, shake hands warmly, then calmly walk off side-by-side toward pavilion (-Z)
            bowler.root.visible = false;
            wicketkeeper.root.visible = false;
            tossCaptainHome.root.visible = false;
            tossCaptainAway.root.visible = false;
            for (let i = 0; i < fielderActors.length; i++) {
              fielderActors[i].root.visible = false;
            }

            const approachEase = Math.min(1, t / 0.18);
            const ae = approachEase * approachEase * (3 - 2 * approachEase);
            const walkZ = THREE.MathUtils.lerp(1.05, -4.95, walkEase);
            const stride1 = walkRaw > 0.02 ? Math.sin(walkRaw * Math.PI * 6.5) : 0;
            const stride2 = walkRaw > 0.02 ? Math.sin(walkRaw * Math.PI * 6.5 + 0.6) : 0;
            const isShaking = t >= 0.14 && t < 0.46;

            // Striker on left (-0.46) shaking right hand with Non-Striker, then walking calmly toward -Z
            strikerActor.root.visible = true;
            strikerActor.root.position.set(
              THREE.MathUtils.lerp(-0.92, -0.46, ae),
              Math.abs(stride1) * 0.025,
              walkZ
            );
            strikerActor.root.rotation.y = THREE.MathUtils.lerp(Math.PI * 0.45, Math.PI, turnEase);
            strikerActor.skeleton.head.rotation.set(isShaking ? 0.08 : 0, isShaking ? 0.06 : -0.10 * turnEase, 0);
            strikerActor.skeleton.spine.rotation.set(0.05, 0, 0);
            strikerActor.skeleton.kneeL.rotation.x = 0.06 + Math.max(0, -stride1 * 0.25);
            strikerActor.skeleton.kneeR.rotation.x = 0.06 + Math.max(0, stride1 * 0.25);
            if (glbRest) {
              strikerActor.skeleton.pelvis.position.y = glbRest.pelvisY;
              strikerActor.skeleton.thighL.rotation.set(stride1 * 0.34, 0, glbRest.thighL.z);
              strikerActor.skeleton.thighR.rotation.set(-stride1 * 0.34, 0, glbRest.thighR.z);
              strikerActor.skeleton.upperArmL.rotation.set(-stride1 * 0.22 - 0.12, 0, glbRest.upperArmL.z);
              strikerActor.skeleton.upperArmR.rotation.set(
                isShaking ? -0.92 + handshakeWave : stride1 * 0.22 - 0.12,
                0,
                glbRest.upperArmR.z
              );
              strikerActor.skeleton.forearmL.rotation.set(-0.28, 0, glbRest.forearmL.z);
              strikerActor.skeleton.forearmR.rotation.set(isShaking ? -0.42 : -0.28, 0, glbRest.forearmR.z);
              strikerActor.batPivot.rotation.set(-0.42, 0.18, -0.12);
              strikerActor.root.updateMatrixWorld(true);
              strikerActor.skeleton.handL.getWorldPosition(_strikerMid);
              strikerActor.root.worldToLocal(_strikerMid);
              _strikerGripOff.set(0, -0.09, 0).applyEuler(strikerActor.batPivot.rotation);
              strikerActor.batPivot.position.copy(_strikerMid).sub(_strikerGripOff);
            } else {
              strikerActor.skeleton.thighL.rotation.x = stride1 * 0.34;
              strikerActor.skeleton.thighR.rotation.x = -stride1 * 0.34;
              strikerActor.skeleton.upperArmL.rotation.set(-stride1 * 0.22 - 0.12, 0, 0.16);
              strikerActor.skeleton.upperArmR.rotation.set(
                isShaking ? -0.92 + handshakeWave : stride1 * 0.22 - 0.12,
                0,
                -0.14
              );
              strikerActor.batPivot.rotation.set(-0.48, 0.16, -0.14);
              strikerActor.batPivot.position.set(-0.22, 0.96, 0.18);
            }

            // Non-Striker on right (+0.46) shaking right hand warmly, then turning smoothly (-0.45PI -> -PI) & walking off together
            nonStriker.root.visible = true;
            nonStriker.root.position.set(
              THREE.MathUtils.lerp(0.92, 0.46, ae),
              Math.abs(stride2) * 0.025,
              walkZ + 0.06
            );
            nonStriker.root.rotation.y = THREE.MathUtils.lerp(-Math.PI * 0.45, -Math.PI, turnEase);
            nonStriker.body.rotation.x = 0.04;
            nonStriker.leftLegPivot.rotation.x = stride2 * 0.34;
            nonStriker.rightLegPivot.rotation.x = -stride2 * 0.34;
            nonStriker.leftArmPivot.rotation.set(-stride2 * 0.20 - 0.14, 0, 0.14);
            nonStriker.rightArmPivot.rotation.set(
              isShaking ? -0.92 - handshakeWave : stride2 * 0.20 - 0.14,
              0,
              -0.14
            );
          } else if (winSide === 'bowling') {
            // NORMAL BOWLING WIN — Players gather casually in friendly groups, laugh/chat, shake hands / high-five, and walk off calmly together!
            strikerActor.root.visible = false;
            nonStriker.root.visible = false;
            tossCaptainHome.root.visible = false;
            tossCaptainAway.root.visible = false;

            const gatherEase = Math.min(1, t / 0.16);
            const ge = gatherEase * gatherEase * (3 - 2 * gatherEase);
            const walkOffsetZ = -walkEase * 5.4;

            // Bowler & Wicketkeeper chatting & shaking hands near front center, then walking calmly toward -Z
            const bkShake = t >= 0.12 && t < 0.45;
            const bStride = walkRaw > 0.02 ? Math.sin(walkRaw * Math.PI * 6.5) : 0;
            const wkStride = walkRaw > 0.02 ? Math.sin(walkRaw * Math.PI * 6.5 + 0.5) : 0;

            bowler.root.visible = true;
            bowler.root.position.set(
              THREE.MathUtils.lerp(-1.1, -0.44, ge),
              Math.abs(bStride) * 0.024,
              THREE.MathUtils.lerp(-0.4, 1.15, ge) + walkOffsetZ
            );
            bowler.root.rotation.y = THREE.MathUtils.lerp(Math.PI * 0.42, Math.PI, turnEase);
            bowler.leftLegPivot.rotation.x = bStride * 0.34;
            bowler.rightLegPivot.rotation.x = -bStride * 0.34;
            bowler.leftArmPivot.rotation.set(-bStride * 0.20, 0, 0.14);
            bowler.rightArmPivot.rotation.set(
              bkShake ? -0.90 + handshakeWave : bStride * 0.20,
              0,
              -0.12
            );

            wicketkeeper.root.visible = true;
            wicketkeeper.root.position.set(
              THREE.MathUtils.lerp(1.1, 0.44, ge),
              Math.abs(wkStride) * 0.024,
              THREE.MathUtils.lerp(1.9, 1.12, ge) + walkOffsetZ
            );
            wicketkeeper.root.rotation.y = THREE.MathUtils.lerp(-Math.PI * 0.42, -Math.PI, turnEase);
            wicketkeeper.skeleton.thighL.rotation.x = wkStride * 0.34;
            wicketkeeper.skeleton.thighR.rotation.x = -wkStride * 0.34;
            wicketkeeper.skeleton.shoulderL.rotation.set(-wkStride * 0.20, 0, 0.12);
            wicketkeeper.skeleton.shoulderR.rotation.set(
              bkShake ? -0.90 - handshakeWave : wkStride * 0.20,
              0,
              -0.12
            );
            wicketkeeper.skeleton.head.rotation.set(
              bkShake ? Math.sin(nowS * 6.0) * 0.06 : 0,
              bkShake ? Math.sin(nowS * 2.5) * 0.12 : -0.14 * turnEase,
              0
            );

            // Fielders paired casually around the middle, chatting/laughing/shaking hands, then walking off calmly together
            const fielderClusters: { x: number; z: number; chatYaw: number }[] = [
              { x: -1.55, z: 0.96, chatYaw: Math.PI * 0.34 },
              { x: -0.92, z: 0.88, chatYaw: -Math.PI * 0.34 },
              { x: 1.02, z: 0.92, chatYaw: Math.PI * 0.36 },
              { x: 1.66, z: 0.86, chatYaw: -Math.PI * 0.36 },
              { x: -1.25, z: 0.22, chatYaw: Math.PI * 0.30 },
              { x: -0.52, z: 0.18, chatYaw: -Math.PI * 0.30 },
              { x: 0.56, z: 0.20, chatYaw: Math.PI * 0.32 },
              { x: 1.30, z: 0.16, chatYaw: -Math.PI * 0.32 },
              { x: 0.02, z: -0.35, chatYaw: 0.18 },
            ];
            for (let i = 0; i < fielderActors.length; i++) {
              const f = fielderActors[i];
              const slot = fielderClusters[i] ?? { x: 0, z: 0.2, chatYaw: 0 };
              const fStride = walkRaw > 0.02 ? Math.sin(walkRaw * Math.PI * 6.5 + i * 0.55) : 0;
              const targetYaw = slot.chatYaw >= 0 ? Math.PI : -Math.PI;
              const fYaw = THREE.MathUtils.lerp(slot.chatYaw, targetYaw, turnEase);
              const laughNod = !walkRaw ? Math.sin(nowS * 5.2 + i * 1.4) * 0.06 : 0;
              const chatTurn = Math.sin(nowS * 2.2 + i * 1.1) * 0.16;
              const isHandshaking = t >= 0.15 && t < 0.45 && i < 8;

              f.root.visible = true;
              f.root.position.set(
                THREE.MathUtils.lerp(f.baseX * 0.25, slot.x, ge),
                Math.abs(fStride) * 0.024,
                THREE.MathUtils.lerp(f.baseZ * 0.25, slot.z, ge) + walkOffsetZ
              );
              f.root.rotation.set(0, fYaw, 0);
              f.skeleton.thighL.rotation.x = fStride * 0.34;
              f.skeleton.thighR.rotation.x = -fStride * 0.34;
              f.skeleton.shoulderL.rotation.set(-fStride * 0.20, 0, 0.12);
              f.skeleton.shoulderR.rotation.set(
                isHandshaking
                  ? -0.86 + Math.sin(nowS * 5.2 + i) * 0.08
                  : fStride * 0.20,
                0,
                -0.12
              );
              f.skeleton.head.rotation.set(laughNod, chatTurn, 0);
            }
          } else {
            // TIE MATCH — Respectful handshake between captains in front close-up
            bowler.root.visible = false;
            nonStriker.root.visible = false;
            strikerActor.root.visible = false;
            wicketkeeper.root.visible = false;
            for (let i = 0; i < fielderActors.length; i++) {
              fielderActors[i].root.visible = false;
            }

            tossCaptainHome.root.visible = true;
            tossCaptainHome.root.position.set(-0.58, 0, 0.92);
            tossCaptainHome.root.rotation.y = Math.PI * 0.44;
            tossCaptainHome.skeleton.thighL.rotation.x = 0;
            tossCaptainHome.skeleton.thighR.rotation.x = 0;
            tossCaptainHome.skeleton.shoulderL.rotation.set(0.08, 0, 0.04);
            tossCaptainHome.skeleton.shoulderR.rotation.set(-0.82 + Math.sin(nowS * 3.5) * 0.06, 0, -0.08);

            tossCaptainAway.root.visible = true;
            tossCaptainAway.root.position.set(0.58, 0, 0.92);
            tossCaptainAway.root.rotation.y = -Math.PI * 0.44;
            tossCaptainAway.skeleton.thighL.rotation.x = 0;
            tossCaptainAway.skeleton.thighR.rotation.x = 0;
            tossCaptainAway.skeleton.shoulderL.rotation.set(0.08, 0, -0.04);
            tossCaptainAway.skeleton.shoulderR.rotation.set(-0.82 - Math.sin(nowS * 3.5) * 0.06, 0, 0.08);
          }
        }
      } else {
        hideTrophyCelebrationProps();
        if (celebrateColorsActive) {
          celebrateColorsActive = false;
          appliedFieldingPrimary = '';
          appliedTossHomePrimary = '';
          appliedTossAwayPrimary = '';
        }
        tossCaptainHome.root.visible = false;
        tossCaptainAway.root.visible = false;
        tossCoinGroup.visible = false;
        tossCoinShadow.visible = false;
        umpire.root.visible = true;
        umpire.root.position.set(0, 0, umpireHomeZ);
        umpire.root.rotation.y = 0;
        for (let i = 0; i < fielderActors.length; i++) {
          fielderActors[i].root.visible = true;
        }
      }
    } else if (cinematicStaged) {
      cinematicStaged = false;
      hideTrophyCelebrationProps();
      if (celebrateColorsActive) {
        celebrateColorsActive = false;
        appliedFieldingPrimary = '';
        appliedTossHomePrimary = '';
        appliedTossAwayPrimary = '';
      }
      tossCaptainHome.root.visible = false;
      tossCaptainAway.root.visible = false;
      tossCoinGroup.visible = false;
      tossCoinShadow.visible = false;
      umpire.root.position.set(0, 0, umpireHomeZ);
      umpire.root.rotation.set(0, 0, 0);
      bowler.root.rotation.set(0, 0, 0);
      bowler.root.scale.setScalar(1);
      nonStriker.root.rotation.set(0, 0, 0);
      nonStriker.root.scale.setScalar(1);
      nonStriker.skeleton.head.rotation.set(0, 0, 0);
      nonStriker.skeleton.spine.rotation.set(0, 0, 0);
      nonStriker.skeleton.kneeL.rotation.set(0, 0, 0);
      nonStriker.skeleton.kneeR.rotation.set(0, 0, 0);
      strikerActor.root.rotation.set(0, Math.PI, 0);
      strikerActor.root.scale.setScalar(1);
      strikerActor.skeleton.head.rotation.set(0, 0, 0);
      strikerActor.skeleton.spine.rotation.set(0, 0, 0);
      strikerActor.skeleton.kneeL.rotation.x = 0.08;
      strikerActor.skeleton.kneeR.rotation.x = 0.08;
      strikerActor.batPivot.quaternion.set(0, 0, 0, 1);
      strikerActor.batPivot.rotation.set(0, 0, 0);
      if (strikerActor.glbRestPose) {
        strikerActor.skeleton.pelvis.position.y = strikerActor.glbRestPose.pelvisY;
      }
      if (!isPracticeScene) {
        umpire.root.visible = true;
        nonStriker.root.visible = true;
        bowler.root.visible = true;
        strikerActor.root.visible = state.role === 'bowling';
        wicketkeeper.root.visible = state.role === 'bowling';
        for (let i = 0; i < fielderActors.length; i++) {
          const f = fielderActors[i];
          f.root.visible = true;
          f.root.position.set(f.baseX, 0, f.baseZ);
          f.root.rotation.set(0, 0, 0);
          f.root.lookAt(0, 0, CREASE_Z);
        }
      }
    }

    // Also keep squad/batsman walkout and crossing scenes cleanly showing fielders & keeper
    if (
      cinematicCue &&
      !isPracticeScene &&
      (cinematicCue.id === 'batsman_walkout' || cinematicCue.id === 'batter_crossing')
    ) {
      wicketkeeper.root.visible = true;
      nonStriker.root.visible = true;
      for (let i = 0; i < fielderActors.length; i++) {
        fielderActors[i].root.visible = true;
      }
    }

    // Update FOV smoothly for innings role OR broadcast umpire signal cutscene OR dedicated cinematic cue
    const cutsceneActive =
      !cinematicActive &&
      !isPracticeScene &&
      Boolean(state.umpireCutsceneActive) &&
      state.umpireSignal !== 'idle';
    // Keep the follow-through bowler out of the close-up TV umpire camera lens
    bowler.root.visible = cinematicActive ? bowler.root.visible : !cutsceneActive;

    const cinematicCam =
      tossCamOverride ??
      (cinematicCue
        ? sampleCinematicCamera(
            cinematicCue.id,
            cinematicCue.progress,
            state.role,
            camera.aspect,
            {
              showTournamentTrophy: cinematicCue.showTournamentTrophy,
              winningSide: cinematicCue.winningSide,
            }
          )
        : null);
    const roleSwitched = activeCamRole !== state.role;
    const cutsceneSwitched =
      lastCutsceneActive !== cutsceneActive ||
      lastCinematicCueId !== (cinematicCue?.id ?? null) ||
      tossCamHardSnap;
    activeCamRole = state.role;
    lastCutsceneActive = cutsceneActive;
    lastCinematicCueId = cinematicCue?.id ?? null;

    const desiredFov = cinematicCam
      ? cinematicCam.fov
      : cutsceneActive
        ? camera.aspect < 0.8
          ? 50
          : 34
        : getTargetFov(state.role, camera.aspect);
    if (roleSwitched || cutsceneSwitched) {
      if (Math.abs(camera.fov - desiredFov) > 0.02) {
        camera.fov = desiredFov;
        camera.updateProjectionMatrix();
      }
    } else if (Math.abs(camera.fov - desiredFov) > 0.04) {
      camera.fov = THREE.MathUtils.damp(camera.fov, desiredFov, 8.5, dt);
      camera.updateProjectionMatrix();
    }

    if (cinematicCam) {
      tmpCamTargetPos.set(cinematicCam.pos[0], cinematicCam.pos[1], cinematicCam.pos[2]);
      tmpCamTargetLook.set(cinematicCam.lookAt[0], cinematicCam.lookAt[1], cinematicCam.lookAt[2]);
    } else if (cutsceneActive) {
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
      const ranRuns = state.phase === 'result' ? getRanBatRuns(state.outcome) : 0;
      const isRunningRuns = ranRuns > 0;
      const camCatchPlan =
        state.phase === 'result' ? getCatchTrajectoryPlan(state.outcome, state.delivery) : null;
      const isFollow =
        state.phase === 'result' &&
        Boolean((state.outcome && state.outcome.distanceM > 8) || camCatchPlan);

      if (isRunningRuns) {
        const p = Math.min(1, state.phaseProgress);
        const laps = ranRuns; // 1, 2, or 3 bat runs (accurately excludes NB/WD extra)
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
      const camDamp = tossCamOverride
        ? 14.0
        : state.role === 'batting' &&
            state.phase === 'result' &&
            getRanBatRuns(state.outcome) > 0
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

    // Update TV-broadcast Depth of Field focus distance smoothly to the active hero subject
    if (useDof && dofPass) {
      if (state.role === 'batting') {
        if (state.phase === 'result' && state.outcome && (state.outcome.isSix || state.outcome.isFour) && ballActive) {
          tmpDofFocusTarget.set(
            tmpBallPos.x * 0.25,
            1.2,
            THREE.MathUtils.clamp(tmpBallPos.z, -16, CREASE_Z + 1.2)
          );
        } else {
          tmpDofFocusTarget.set(0, 1.05, CREASE_Z - 0.5);
        }
      } else {
        tmpDofFocusTarget.set(0, 0.95, state.phase === 'flight' && ballActive ? tmpBallPos.z : 1.5);
      }
      const desiredFocus = camera.position.distanceTo(tmpDofFocusTarget);
      curDofFocus = THREE.MathUtils.damp(curDofFocus, desiredFocus, 6.5, dt);
      dofPass.setFocus(curDofFocus);
    }

    if ((useBloom || useDof) && composer) {
      composer.render();
    } else {
      renderer.render(scene, camera);
    }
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
  let loopPausedByVisibility = typeof document !== 'undefined' && document.hidden;
  const scheduleNext = () => {
    if (disposed || loopPausedByVisibility) return;
    if (isSoftwareGl && gl instanceof WebGL2RenderingContext && typeof gl.fenceSync === 'function') {
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      if (!sync) {
        pauseTimer = setTimeout(() => {
          if (!disposed && !loopPausedByVisibility) rafId = requestAnimationFrame(renderTick);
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
            if (!disposed && !loopPausedByVisibility) rafId = requestAnimationFrame(renderTick);
          }, 45);
        }
      };
      fenceTimer = setTimeout(pollFence, 8);
    } else {
      rafId = requestAnimationFrame(renderTick);
    }
  };

  const handleVisibilityChange = () => {
    if (disposed || typeof document === 'undefined') return;
    if (document.hidden) {
      loopPausedByVisibility = true;
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      if (fenceTimer) {
        clearTimeout(fenceTimer);
        fenceTimer = null;
      }
      if (pauseTimer) {
        clearTimeout(pauseTimer);
        pauseTimer = null;
      }
    } else if (loopPausedByVisibility) {
      loopPausedByVisibility = false;
      lastFrameMs = performance.now();
      scheduleNext();
    }
  };
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibilityChange);
  }

  const resize = (width: number, height: number) => {
    if (disposed || width <= 0 || height <= 0) return;
    const newAspect = width / height;
    camera.aspect = newAspect;
    camera.fov = getTargetFov(activeCamRole, newAspect);
    camera.updateProjectionMatrix();
    const pxRatio = isSoftwareGl
      ? 1
      : Math.min(window.devicePixelRatio || 1, activeProfile.pixelRatioCap);
    renderer.setPixelRatio(pxRatio);
    renderer.setSize(width, height, false);
    if (composer) {
      composer.setPixelRatio(pxRatio);
      composer.setSize(width, height);
    }
    if (dofPass) {
      (dofPass.uniforms as Record<string, THREE.IUniform>).aspect.value = newAspect;
    }
  };

  const dispose = () => {
    disposed = true;
    if (rafId) cancelAnimationFrame(rafId);
    if (fenceTimer) clearTimeout(fenceTimer);
    if (pauseTimer) clearTimeout(pauseTimer);
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    }
    renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);

    composer?.dispose();
    dofPass?.dispose();
    bloomPass?.dispose();
    trailRibbonGeo.dispose();
    trailRibbonMat.dispose();
    stadiumEnv.dispose();
    bowler.dispose();
    umpire.dispose();
    nonStriker.dispose();
    strikerActor.dispose();
    wicketkeeper.dispose();
    for (const f of fielderActors) f.dispose();
    tossCaptainHome.dispose();
    tossCaptainAway.dispose();
    if (activeTrophyBuild) {
      trophyHolder.remove(activeTrophyBuild.group);
      activeTrophyBuild.dispose();
      activeTrophyBuild = null;
    }
    for (const tex of Object.values(backdropTexCache)) {
      tex?.dispose();
    }
    tossHeadsTex.dispose();
    tossTailsTex.dispose();
    sharedPlayerAssets.dispose();
    softShadowTex.dispose();
    actorShadowMat.dispose();
    bowlingOverlayTex.dispose();
    stumpWoodTex.dispose();
    stumpWoodDetail.normalMap.dispose();
    stumpWoodDetail.roughnessMap.dispose();
    ballPbr.map.dispose();
    ballPbr.normalMap.dispose();
    ballPbr.roughnessMap.dispose();
    ballTexHalo.dispose();
    streakTex.dispose();
    dustTex.dispose();
    willowTex.dispose();
    envTarget?.dispose();

    const disposedGeos = new Set<THREE.BufferGeometry>();
    const disposedMats = new Set<THREE.Material>();
    scene.traverse((obj) => {
      if (
        obj instanceof THREE.Mesh ||
        obj instanceof THREE.Line ||
        obj instanceof THREE.InstancedMesh ||
        obj instanceof THREE.Points
      ) {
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
