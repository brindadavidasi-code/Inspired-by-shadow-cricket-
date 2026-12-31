import * as THREE from 'three';
import { type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { SharedPlayerAssets } from './assets';
import { createBatGroup } from './cricketPlayerRig';
import type { CricketSkeleton } from './types';

export const MESHY_TEST_GLB_URL = '/assets/models/test/meshy_batsman_test.glb';
export const MESHY_SOURCE_HEIGHT_M = 1.9;
export const NEXTGEN_TARGET_HEIGHT_M = 1.772;
export const MESHY_HEIGHT_SCALE = NEXTGEN_TARGET_HEIGHT_M / MESHY_SOURCE_HEIGHT_M;

/**
 * Exact NextGen 21-bone skeleton contract (unchanged from `strikerGlbAdapter.ts`).
 */
export const NEXTGEN_BONE_KEYS: (keyof CricketSkeleton)[] = [
  'pelvis',
  'spine',
  'chest',
  'neck',
  'head',
  'shoulderL',
  'shoulderR',
  'upperArmL',
  'upperArmR',
  'forearmL',
  'forearmR',
  'handL',
  'handR',
  'thighL',
  'thighR',
  'kneeL',
  'kneeR',
  'shinL',
  'shinR',
  'footL',
  'footR',
];

/**
 * Verified 34-joint Mixamo -> 21-bone NextGen mapping.
 *
 * CRITICAL L/R AXIS CORRECTION:
 * Facing +Z, `nextgen_batsman_v1.glb` names the `-X` side `L` and `+X` side `R`.
 * Standard Mixamo (`Meshy_AI_Cricket_Player_20261230_animate.glb`) names the `+X` side
 * `Left*` and the `-X` side `Right*`. Swapping `Left*` <-> `*R` and `Right*` <-> `*L`
 * prevents mirrored/inverted limbs when applying existing procedural animations.
 */
export const MIXAMO_TO_NEXTGEN_MAP: Readonly<
  Record<Exclude<keyof CricketSkeleton, 'kneeL' | 'kneeR'>, string>
> = {
  pelvis: 'mixamorig:Hips',
  spine: 'mixamorig:Spine',
  chest: 'mixamorig:Spine2',
  neck: 'mixamorig:Neck',
  head: 'mixamorig:Head',
  shoulderL: 'mixamorig:RightShoulder', // -X side in both rigs
  upperArmL: 'mixamorig:RightArm',
  forearmL: 'mixamorig:RightForeArm',
  handL: 'mixamorig:RightHand',
  shoulderR: 'mixamorig:LeftShoulder', // +X side in both rigs
  upperArmR: 'mixamorig:LeftArm',
  forearmR: 'mixamorig:LeftForeArm',
  handR: 'mixamorig:LeftHand',
  thighL: 'mixamorig:RightUpLeg', // -X side in both rigs
  shinL: 'mixamorig:RightLeg',
  footL: 'mixamorig:RightFoot',
  thighR: 'mixamorig:LeftUpLeg', // +X side in both rigs
  shinR: 'mixamorig:LeftLeg',
  footR: 'mixamorig:LeftFoot',
};

export const EXTRA_TORSO_BONE = 'mixamorig:Spine1';
export const EXTRA_TOE_BONES = ['mixamorig:LeftToeBase', 'mixamorig:RightToeBase'] as const;
export const EXTRA_FINGER_BONES = [
  'mixamorig:LeftHandMiddle1',
  'mixamorig:LeftHandMiddle2',
  'mixamorig:LeftHandMiddle3',
  'mixamorig:LeftHandThumb1',
  'mixamorig:LeftHandThumb2',
  'mixamorig:LeftHandThumb3',
  'mixamorig:RightHandMiddle1',
  'mixamorig:RightHandMiddle2',
  'mixamorig:RightHandMiddle3',
  'mixamorig:RightHandThumb1',
  'mixamorig:RightHandThumb2',
  'mixamorig:RightHandThumb3',
] as const;

export type CricketPosePreset =
  | 'rest'
  | 'batting_stance'
  | 'batting_idle'
  | 'defensive_shot'
  | 'front_foot_drive'
  | 'back_foot_shot'
  | 'pull_shot'
  | 'lofted_shot'
  | 'running_between_wickets'
  | 'bowling'
  | 'fielding';

interface BoneBindData {
  bone: THREE.Object3D;
  bindLocalPos: THREE.Vector3;
  bindLocalQuat: THREE.Quaternion;
  parentBindWorldQuat: THREE.Quaternion;
  parentBindWorldQuatInv: THREE.Quaternion;
}

export interface RetargetMappingReport {
  totalMixamoJoints: number;
  mappedCoreBones: number;
  virtualProxyBones: string[];
  extraTorsoBones: string[];
  extraFingerBones: number;
  extraToeBones: number;
  axisFlippedLimbPairs: number;
  missingSourceBones: string[];
  heightScaleApplied: number;
}

export interface MeshyRetargetRig {
  root: THREE.Group;
  modelRoot: THREE.Group;
  /** World-aligned 21-bone proxy skeleton obeying the exact NextGen `CricketSkeleton` contract. */
  skeleton: CricketSkeleton;
  /** Dedicated `bat_pivot` attached to batting hand (`handR` / `mixamorig:LeftHand`). */
  batPivot: THREE.Group;
  /** Optional `AnimationMixer` for embedded glTF clips (`Running`, `Walking`). */
  mixer: THREE.AnimationMixer;
  availableClips: string[];
  /** Syncs proxy 21-bone rotations into the 34-joint Mixamo skeleton via rest-pose delta quaternions. */
  syncProceduralPose: () => void;
  /** Plays an embedded GLB clip (`Running` or `Walking`), or `null` to return to procedural control. */
  playClip: (clipName: string | null) => void;
  /** Advances the embedded clip mixer when an embedded clip is active. */
  update: (dt: number) => void;
  /** Applies one of the verified procedural cricket poses via the 21-bone proxy contract. */
  applyCricketPose: (pose: CricketPosePreset, timeS?: number) => void;
  /** Toggles visibility of the attached willow cricket bat. */
  setBatVisible: (visible: boolean) => void;
  /**
   * Experimental single-atlas jersey tint shader (does NOT replace UV-masking).
   * Attempts to avoid skin/hair pixels; documented as PARTIAL pending UV mask export.
   */
  setExperimentalTeamTint: (hex: string | null, strength?: number) => void;
  /** Returns structural verification stats for the loaded model. */
  getStats: () => {
    triangles: number;
    vertices: number;
    drawCalls: number;
    materials: number;
    textures: number;
    textureVramMB: number;
    bones: number;
    doubleSided: boolean;
  };
  getMappingReport: () => RetargetMappingReport;
  dispose: () => void;
}

const _qProc = new THREE.Quaternion();
const _qCombined = new THREE.Quaternion();
const _qDeltaParent = new THREE.Quaternion();
const _qSpineShare = new THREE.Quaternion();
const _qIdent = new THREE.Quaternion();
const _qArmDrop = new THREE.Quaternion();
const _eulerTmp = new THREE.Euler();
const _handWorldPos = new THREE.Vector3();
const _handWorldQuat = new THREE.Quaternion();
const _batLocalQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.18, 0.0, 0.08));
const _vZero = new THREE.Vector3();

function captureBoneBind(bone: THREE.Object3D): BoneBindData {
  const parentBindWorldQuat = new THREE.Quaternion();
  if (bone.parent) {
    bone.parent.getWorldQuaternion(parentBindWorldQuat);
  }
  return {
    bone,
    bindLocalPos: bone.position.clone(),
    bindLocalQuat: bone.quaternion.clone(),
    parentBindWorldQuat,
    parentBindWorldQuatInv: parentBindWorldQuat.clone().invert(),
  };
}

/**
 * Applies a world-aligned procedural rotation quaternion `worldDeltaQ` on top of the
 * Mixamo bone's non-identity bind orientation without twisting axes:
 *   qLocal = (qParentBindWorld^-1 * worldDeltaQ * qParentBindWorld) * qBindLocal
 */
function applyWorldDeltaToBone(bind: BoneBindData, worldDeltaQ: THREE.Quaternion): void {
  _qDeltaParent
    .copy(bind.parentBindWorldQuatInv)
    .multiply(worldDeltaQ)
    .multiply(bind.parentBindWorldQuat);
  bind.bone.quaternion.copy(_qDeltaParent).multiply(bind.bindLocalQuat).normalize();
}

/**
 * Builds an isolated 34-joint Mixamo -> 21-bone NextGen retargeted rig from a loaded GLTF.
 * Never mutates the original 21-bone contract or `nextgen_batsman_v1.glb`.
 */
export function createMeshyRetargetRig(
  gltf: GLTF,
  assets?: SharedPlayerAssets,
  willowTex?: THREE.CanvasTexture | null
): MeshyRetargetRig {
  const root = new THREE.Group();
  root.name = 'meshy_batsman_retarget_root';

  const cloned = SkeletonUtils.clone(gltf.scene);
  cloned.name = 'meshy_batsman_cloned_scene';
  cloned.scale.setScalar(MESHY_HEIGHT_SCALE);
  cloned.updateMatrixWorld(true);

  const modelRoot = new THREE.Group();
  modelRoot.name = 'meshy_batsman_model';
  modelRoot.add(cloned);
  root.add(modelRoot);

  // Measure bones & capture exact bind poses before any animation touches them.
  // GLTFLoader 0.188.0 runs PropertyBinding.sanitizeNodeName(), turning `mixamorig:LeftArm`
  // into `mixamorigLeftArm` — index both raw and sanitized keys so lookup always succeeds.
  const boneByName = new Map<string, THREE.Object3D>();
  let totalMixamoJoints = 0;
  let skinRef: THREE.Skeleton | null = null;
  cloned.traverse((obj) => {
    if (obj.name) {
      boneByName.set(obj.name, obj);
      const sanitized = THREE.PropertyBinding.sanitizeNodeName(obj.name);
      if (sanitized !== obj.name) boneByName.set(sanitized, obj);
    }
    if (obj instanceof THREE.SkinnedMesh) {
      obj.castShadow = true;
      obj.receiveShadow = true;
      obj.frustumCulled = false; // prevent shadow/bounds clipping while posed
      if (obj.skeleton && !skinRef) {
        skinRef = obj.skeleton;
        totalMixamoJoints = obj.skeleton.bones.length;
      }
    }
  });

  const bindMap = new Map<string, BoneBindData>();
  const missingSourceBones: string[] = [];

  const captureNamed = (name: string): BoneBindData | null => {
    const obj =
      boneByName.get(name) ??
      boneByName.get(THREE.PropertyBinding.sanitizeNodeName(name));
    if (!obj) {
      missingSourceBones.push(name);
      return null;
    }
    const b = captureBoneBind(obj);
    bindMap.set(name, b);
    return b;
  };

  Object.values(MIXAMO_TO_NEXTGEN_MAP).forEach((mixName) => captureNamed(mixName));
  const spine1Bind = captureNamed(EXTRA_TORSO_BONE);
  const toeBinds = EXTRA_TOE_BONES.map((n) => captureNamed(n)).filter(Boolean) as BoneBindData[];
  const fingerBinds = EXTRA_FINGER_BONES.map((n) => captureNamed(n)).filter(Boolean) as BoneBindData[];

  // Build world-aligned 21-bone proxy skeleton (receives existing procedural Euler rotations)
  const proxyParent = new THREE.Group();
  proxyParent.name = 'nextgen_21bone_proxy';
  const proxyRecord: Record<string, THREE.Object3D> = {};
  for (const key of NEXTGEN_BONE_KEYS) {
    const node = new THREE.Object3D();
    node.name = `proxy_${key}`;
    proxyRecord[key] = node;
    proxyParent.add(node);
  }
  const skeleton = proxyRecord as unknown as CricketSkeleton;

  // Initialize pelvis baseline height matching Meshy scaled bind hip height
  const hipsBind = bindMap.get(MIXAMO_TO_NEXTGEN_MAP.pelvis) ?? null;
  const basePelvisY = hipsBind ? hipsBind.bindLocalPos.y : 1.039;
  skeleton.pelvis.position.set(0, basePelvisY * MESHY_HEIGHT_SCALE, 0);

  // Build cricket bat pivot (reuses existing procedural willow bat geometry if assets supplied)
  const batPivot = new THREE.Group();
  batPivot.name = 'bat_pivot';
  let batMeshGroup: THREE.Object3D;
  if (assets && willowTex) {
    batMeshGroup = createBatGroup(assets, willowTex);
  } else {
    // Lightweight standalone fallback bat for isolated headless tests or missing textures
    const fallbackBat = new THREE.Group();
    const blade = new THREE.Mesh(
      new THREE.BoxGeometry(0.108, 0.56, 0.042),
      new THREE.MeshStandardMaterial({ color: '#DFC394', roughness: 0.42 })
    );
    blade.position.y = -0.34;
    blade.castShadow = true;
    const handle = new THREE.Mesh(
      new THREE.CylinderGeometry(0.017, 0.018, 0.28, 10),
      new THREE.MeshStandardMaterial({ color: '#1E293B', roughness: 0.85 })
    );
    handle.position.y = 0.08;
    fallbackBat.add(blade, handle);
    batMeshGroup = fallbackBat;
  }
  batPivot.add(batMeshGroup);
  root.add(batPivot);

  // Optional experimental team tint uniform (single-atlas limitation documented honestly)
  const tintUniforms = {
    uTintColor: { value: new THREE.Color('#1D4ED8') },
    uTintStrength: { value: 0.0 },
  };
  let doubleSidedFlag = false;
  cloned.traverse((obj) => {
    if (obj instanceof THREE.Mesh || obj instanceof THREE.SkinnedMesh) {
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      const nextMats = mats.map((m) => {
        if (!(m instanceof THREE.MeshStandardMaterial)) return m;
        const matClone = m.clone();
        matClone.side = THREE.FrontSide;
        doubleSidedFlag = false;
        matClone.customProgramCacheKey = () => 'meshy-retarget-tint-v1';
        matClone.onBeforeCompile = (shader) => {
          shader.uniforms.uTintColor = tintUniforms.uTintColor;
          shader.uniforms.uTintStrength = tintUniforms.uTintStrength;
          shader.fragmentShader = shader.fragmentShader
            .replace(
              '#include <common>',
              `#include <common>
               uniform vec3 uTintColor;
               uniform float uTintStrength;`
            )
            .replace(
              '#include <color_fragment>',
              `#include <color_fragment>
               if (uTintStrength > 0.001) {
                 float luma = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
                 float sat = max(diffuseColor.r, max(diffuseColor.g, diffuseColor.b)) - min(diffuseColor.r, min(diffuseColor.g, diffuseColor.b));
                 // Soft mask: focus tint on mid-tone saturated clothing pixels, avoiding very bright whites/pads and skin tones
                 float isSkinLike = step(diffuseColor.b, diffuseColor.g) * step(diffuseColor.g, diffuseColor.r) * smoothstep(0.18, 0.42, diffuseColor.r - diffuseColor.b);
                 float kitMask = smoothstep(0.08, 0.28, sat) * (1.0 - isSkinLike) * smoothstep(0.10, 0.26, luma);
                 vec3 recolored = mix(diffuseColor.rgb, uTintColor * (0.45 + luma * 1.15), kitMask * uTintStrength);
                 diffuseColor.rgb = recolored;
               }`
            );
        };
        return matClone;
      });
      obj.material = Array.isArray(obj.material) ? nextMats : nextMats[0];
    }
  });

  // Embedded GLB clip mixer (`Running`, `Walking`)
  // Sanitize any colon-bearing Mixamo track names (`mixamorig:LeftArm.quaternion` -> `mixamorigLeftArm.quaternion`)
  // and ensure matching bone names on cloned root so PropertyBinding never drops tracks.
  cloned.traverse((obj) => {
    if (obj instanceof THREE.Bone && obj.name.includes(':')) {
      obj.name = THREE.PropertyBinding.sanitizeNodeName(obj.name);
    }
  });
  const mixer = new THREE.AnimationMixer(cloned);
  const clipMap = new Map<string, THREE.AnimationAction>();
  const availableClips: string[] = [];
  for (const clip of gltf.animations) {
    const sanitizedClip = clip.clone();
    for (const track of sanitizedClip.tracks) {
      const dotIdx = track.name.lastIndexOf('.');
      if (dotIdx > 0) {
        const nodePart = track.name.slice(0, dotIdx);
        const propPart = track.name.slice(dotIdx);
        if (nodePart.includes(':')) {
          track.name = THREE.PropertyBinding.sanitizeNodeName(nodePart) + propPart;
        }
      }
    }
    availableClips.push(sanitizedClip.name);
    const action = mixer.clipAction(sanitizedClip);
    action.setLoop(THREE.LoopRepeat, Infinity);
    clipMap.set(sanitizedClip.name, action);
  }
  let activeClipName: string | null = null;
  let activeAction: THREE.AnimationAction | null = null;

  const updateBatAttachment = () => {
    const handBone = bindMap.get(MIXAMO_TO_NEXTGEN_MAP.handR)?.bone;
    if (!handBone) return;
    modelRoot.updateMatrixWorld(true);
    handBone.getWorldPosition(_handWorldPos);
    root.worldToLocal(_handWorldPos);
    handBone.getWorldQuaternion(_handWorldQuat);

    // Offset slightly into palm center for natural grip contact
    batPivot.position.copy(_handWorldPos);
    batPivot.quaternion.copy(_handWorldQuat).multiply(_batLocalQuat);
    // Keep bat pivot upright-aligned during active pose
    if (activeClipName === null) {
      batPivot.position.y -= 0.025;
    }
  };

  const resetProxiesToZero = () => {
    for (const key of NEXTGEN_BONE_KEYS) {
      skeleton[key].rotation.set(0, 0, 0);
    }
    skeleton.pelvis.position.set(0, basePelvisY * MESHY_HEIGHT_SCALE, 0);
  };

  const syncProceduralPose = () => {
    if (activeClipName !== null) return;

    // 1. Pelvis translation delta (preserve Meshy hip height relative to ground)
    if (hipsBind) {
      const dyM = skeleton.pelvis.position.y / MESHY_HEIGHT_SCALE - basePelvisY;
      hipsBind.bone.position.set(
        hipsBind.bindLocalPos.x + skeleton.pelvis.position.x / MESHY_HEIGHT_SCALE,
        hipsBind.bindLocalPos.y + dyM,
        hipsBind.bindLocalPos.z + skeleton.pelvis.position.z / MESHY_HEIGHT_SCALE
      );
      _qProc.setFromEuler(skeleton.pelvis.rotation);
      applyWorldDeltaToBone(hipsBind, _qProc);
    }

    // 2. Spine + distributed Spine1 + Chest
    const spineBind = bindMap.get(MIXAMO_TO_NEXTGEN_MAP.spine);
    const chestBind = bindMap.get(MIXAMO_TO_NEXTGEN_MAP.chest);
    if (spineBind) {
      _qProc.setFromEuler(skeleton.spine.rotation);
      applyWorldDeltaToBone(spineBind, _qProc);
    }
    _qCombined.setFromEuler(skeleton.chest.rotation);
    if (spine1Bind) {
      _qSpineShare.copy(_qIdent).slerp(_qCombined, 0.36);
      applyWorldDeltaToBone(spine1Bind, _qSpineShare);
    }
    if (chestBind) {
      _qSpineShare.copy(_qIdent).slerp(_qCombined, 0.64);
      applyWorldDeltaToBone(chestBind, _qSpineShare);
    }

    // 3. Neck & Head
    const neckBind = bindMap.get(MIXAMO_TO_NEXTGEN_MAP.neck);
    if (neckBind) {
      _qProc.setFromEuler(skeleton.neck.rotation);
      applyWorldDeltaToBone(neckBind, _qProc);
    }
    const headBind = bindMap.get(MIXAMO_TO_NEXTGEN_MAP.head);
    if (headBind) {
      _qProc.setFromEuler(skeleton.head.rotation);
      applyWorldDeltaToBone(headBind, _qProc);
    }

    // 4. Arms (with gentle A-pose -> neutral athletic drop bias of ~0.22 rad)
    const armPairs: Array<[keyof CricketSkeleton, string, number]> = [
      ['shoulderL', MIXAMO_TO_NEXTGEN_MAP.shoulderL, 0],
      ['upperArmL', MIXAMO_TO_NEXTGEN_MAP.upperArmL, -0.22], // tuck -X arm inward
      ['forearmL', MIXAMO_TO_NEXTGEN_MAP.forearmL, 0],
      ['handL', MIXAMO_TO_NEXTGEN_MAP.handL, 0],
      ['shoulderR', MIXAMO_TO_NEXTGEN_MAP.shoulderR, 0],
      ['upperArmR', MIXAMO_TO_NEXTGEN_MAP.upperArmR, 0.22], // tuck +X arm inward
      ['forearmR', MIXAMO_TO_NEXTGEN_MAP.forearmR, 0],
      ['handR', MIXAMO_TO_NEXTGEN_MAP.handR, 0],
    ];
    for (const [key, mixName, dropZ] of armPairs) {
      const b = bindMap.get(mixName);
      if (!b) continue;
      _qProc.setFromEuler(skeleton[key].rotation);
      if (dropZ !== 0) {
        _qArmDrop.setFromAxisAngle(_vZero.set(0, 0, 1), dropZ);
        _qProc.multiply(_qArmDrop);
      }
      applyWorldDeltaToBone(b, _qProc);
    }

    // 5. Legs (combining virtual `kneeL/R` proxy rotation into `RightLeg/LeftLeg`)
    const thighL = bindMap.get(MIXAMO_TO_NEXTGEN_MAP.thighL);
    if (thighL) {
      _qProc.setFromEuler(skeleton.thighL.rotation);
      applyWorldDeltaToBone(thighL, _qProc);
    }
    const shinL = bindMap.get(MIXAMO_TO_NEXTGEN_MAP.shinL);
    if (shinL) {
      _qCombined.setFromEuler(skeleton.kneeL.rotation);
      _qProc.setFromEuler(skeleton.shinL.rotation);
      _qCombined.multiply(_qProc);
      applyWorldDeltaToBone(shinL, _qCombined);
    }
    const footL = bindMap.get(MIXAMO_TO_NEXTGEN_MAP.footL);
    if (footL) {
      _qProc.setFromEuler(skeleton.footL.rotation);
      applyWorldDeltaToBone(footL, _qProc);
    }

    const thighR = bindMap.get(MIXAMO_TO_NEXTGEN_MAP.thighR);
    if (thighR) {
      _qProc.setFromEuler(skeleton.thighR.rotation);
      applyWorldDeltaToBone(thighR, _qProc);
    }
    const shinR = bindMap.get(MIXAMO_TO_NEXTGEN_MAP.shinR);
    if (shinR) {
      _qCombined.setFromEuler(skeleton.kneeR.rotation);
      _qProc.setFromEuler(skeleton.shinR.rotation);
      _qCombined.multiply(_qProc);
      applyWorldDeltaToBone(shinR, _qCombined);
    }
    const footR = bindMap.get(MIXAMO_TO_NEXTGEN_MAP.footR);
    if (footR) {
      _qProc.setFromEuler(skeleton.footR.rotation);
      applyWorldDeltaToBone(footR, _qProc);
    }

    // 6. Keep extra toe & finger bones cleanly grounded in bind pose
    for (let i = 0; i < toeBinds.length; i++) {
      toeBinds[i].bone.quaternion.copy(toeBinds[i].bindLocalQuat);
    }
    const curlAmt = batMeshGroup.visible ? 0.28 : 0;
    for (let i = 0; i < fingerBinds.length; i++) {
      const fb = fingerBinds[i];
      if (curlAmt > 0 && fb.bone.name.includes('LeftHand')) {
        _eulerTmp.set(curlAmt, 0, 0);
        _qProc.setFromEuler(_eulerTmp);
        fb.bone.quaternion.copy(fb.bindLocalQuat).multiply(_qProc).normalize();
      } else {
        fb.bone.quaternion.copy(fb.bindLocalQuat);
      }
    }

    updateBatAttachment();
  };

  const applyCricketPose = (pose: CricketPosePreset, timeS = 0) => {
    if (pose === 'rest') {
      playClip(null);
      resetProxiesToZero();
      syncProceduralPose();
      return;
    }

    playClip(null);
    resetProxiesToZero();
    const s = Math.sin(timeS * 3.0);
    const hipY = basePelvisY * MESHY_HEIGHT_SCALE;

    switch (pose) {
      case 'batting_stance':
      case 'batting_idle': {
        const bob = pose === 'batting_idle' ? Math.sin(timeS * 2.6) * 0.015 : 0;
        const tap = pose === 'batting_idle' ? Math.max(0, Math.sin(timeS * 4.2)) * 0.08 : 0;
        skeleton.pelvis.position.y = hipY - 0.065 + bob;
        skeleton.pelvis.rotation.set(0.14, 0.42, 0);
        skeleton.spine.rotation.set(0.14, -0.18, 0);
        skeleton.chest.rotation.set(0.10, -0.16, 0);
        skeleton.head.rotation.set(-0.22, -0.20, 0);
        skeleton.thighL.rotation.set(-0.34, 0, 0.08);
        skeleton.kneeL.rotation.set(0.56, 0, 0);
        skeleton.footL.rotation.set(-0.22, 0, 0);
        skeleton.thighR.rotation.set(-0.42, 0, -0.10);
        skeleton.kneeR.rotation.set(0.62, 0, 0);
        skeleton.footR.rotation.set(-0.20, 0, 0);
        skeleton.upperArmL.rotation.set(-0.52 + tap, 0.12, 0.12);
        skeleton.forearmL.rotation.set(-0.78, 0, 0);
        skeleton.upperArmR.rotation.set(-0.62 + tap, -0.22, -0.18);
        skeleton.forearmR.rotation.set(-0.88, 0, 0);
        skeleton.handR.rotation.set(0.18, 0, 0);
        break;
      }
      case 'defensive_shot': {
        skeleton.pelvis.position.set(0, hipY - 0.11, 0.14);
        skeleton.pelvis.rotation.set(0.22, 0.25, 0);
        skeleton.spine.rotation.set(0.20, -0.05, 0);
        skeleton.chest.rotation.set(0.16, -0.05, 0);
        skeleton.head.rotation.set(-0.28, -0.12, 0);
        skeleton.thighL.rotation.set(-0.74, 0, 0.05);
        skeleton.kneeL.rotation.set(0.82, 0, 0);
        skeleton.thighR.rotation.set(0.24, 0, -0.05);
        skeleton.kneeR.rotation.set(0.26, 0, 0);
        skeleton.upperArmL.rotation.set(-0.92, 0.25, 0.18);
        skeleton.forearmL.rotation.set(-0.55, 0, 0);
        skeleton.upperArmR.rotation.set(-0.96, -0.18, -0.14);
        skeleton.forearmR.rotation.set(-0.48, 0, 0);
        skeleton.handR.rotation.set(0.25, 0, 0);
        break;
      }
      case 'front_foot_drive': {
        skeleton.pelvis.position.set(0, hipY - 0.12, 0.20);
        skeleton.pelvis.rotation.set(0.24, -0.10, 0);
        skeleton.spine.rotation.set(0.18, -0.18, 0);
        skeleton.chest.rotation.set(0.12, -0.14, 0);
        skeleton.head.rotation.set(-0.22, 0.18, 0);
        skeleton.thighL.rotation.set(-0.84, 0, 0.06);
        skeleton.kneeL.rotation.set(0.78, 0, 0);
        skeleton.thighR.rotation.set(0.38, 0, -0.04);
        skeleton.kneeR.rotation.set(0.22, 0, 0);
        skeleton.upperArmL.rotation.set(-1.35, 0.28, 0.22);
        skeleton.forearmL.rotation.set(-0.32, 0, 0);
        skeleton.upperArmR.rotation.set(-1.42, -0.12, -0.15);
        skeleton.forearmR.rotation.set(-0.28, 0, 0);
        skeleton.handR.rotation.set(-0.22, 0, 0);
        break;
      }
      case 'back_foot_shot': {
        skeleton.pelvis.position.set(0, hipY - 0.05, -0.16);
        skeleton.pelvis.rotation.set(0.06, 0.62, 0);
        skeleton.spine.rotation.set(-0.04, 0.16, 0);
        skeleton.chest.rotation.set(0.02, 0.20, 0);
        skeleton.head.rotation.set(-0.06, -0.58, 0);
        skeleton.thighL.rotation.set(-0.18, 0, 0.08);
        skeleton.kneeL.rotation.set(0.38, 0, 0);
        skeleton.thighR.rotation.set(-0.38, 0, -0.12);
        skeleton.kneeR.rotation.set(0.46, 0, 0);
        skeleton.upperArmL.rotation.set(-1.10, -0.25, 0.45);
        skeleton.forearmL.rotation.set(-0.52, 0, 0);
        skeleton.upperArmR.rotation.set(-1.02, -0.45, -0.22);
        skeleton.forearmR.rotation.set(-0.62, 0, 0);
        break;
      }
      case 'pull_shot': {
        skeleton.pelvis.position.set(0, hipY - 0.08, -0.10);
        skeleton.pelvis.rotation.set(0.10, -0.78, 0);
        skeleton.spine.rotation.set(0.04, -0.42, 0);
        skeleton.chest.rotation.set(0.02, -0.38, 0);
        skeleton.head.rotation.set(-0.08, 0.62, 0);
        skeleton.thighL.rotation.set(-0.42, 0, 0.14);
        skeleton.kneeL.rotation.set(0.44, 0, 0);
        skeleton.thighR.rotation.set(-0.28, 0, -0.16);
        skeleton.kneeR.rotation.set(0.48, 0, 0);
        skeleton.upperArmL.rotation.set(-1.32, 0.55, 0.52);
        skeleton.forearmL.rotation.set(-0.45, 0, 0);
        skeleton.upperArmR.rotation.set(-1.38, 0.35, -0.22);
        skeleton.forearmR.rotation.set(-0.38, 0, 0);
        skeleton.handR.rotation.set(0, 0, 0.72);
        break;
      }
      case 'lofted_shot': {
        skeleton.pelvis.position.set(0, hipY - 0.09, 0.16);
        skeleton.pelvis.rotation.set(-0.10, -0.22, 0);
        skeleton.spine.rotation.set(-0.14, -0.24, 0);
        skeleton.chest.rotation.set(-0.10, -0.20, 0);
        skeleton.head.rotation.set(-0.24, 0.18, 0);
        skeleton.thighL.rotation.set(-0.62, 0, 0.06);
        skeleton.kneeL.rotation.set(0.58, 0, 0);
        skeleton.thighR.rotation.set(0.28, 0, -0.04);
        skeleton.kneeR.rotation.set(0.28, 0, 0);
        skeleton.upperArmL.rotation.set(-2.35, 0.18, 0.24);
        skeleton.forearmL.rotation.set(-0.22, 0, 0);
        skeleton.upperArmR.rotation.set(-2.40, -0.14, -0.18);
        skeleton.forearmR.rotation.set(-0.18, 0, 0);
        break;
      }
      case 'running_between_wickets': {
        const stride = Math.sin(timeS * 10.5);
        skeleton.pelvis.position.y = hipY - 0.03 + Math.abs(stride) * 0.045;
        skeleton.pelvis.rotation.set(0.24, stride * 0.14, 0);
        skeleton.spine.rotation.set(0.14, -stride * 0.12, 0);
        skeleton.thighL.rotation.set(stride * 0.68, 0, 0);
        skeleton.kneeL.rotation.set(Math.max(0.12, -stride * 0.85), 0, 0);
        skeleton.thighR.rotation.set(-stride * 0.68, 0, 0);
        skeleton.kneeR.rotation.set(Math.max(0.12, stride * 0.85), 0, 0);
        skeleton.upperArmL.rotation.set(-stride * 0.72, 0, 0.1);
        skeleton.forearmL.rotation.set(-1.15, 0, 0);
        skeleton.upperArmR.rotation.set(stride * 0.55 - 0.3, 0, -0.12);
        skeleton.forearmR.rotation.set(-0.85, 0, 0);
        break;
      }
      case 'bowling': {
        skeleton.pelvis.position.y = hipY - 0.04;
        skeleton.pelvis.rotation.set(0.20, 0.35, 0);
        skeleton.spine.rotation.set(0.18, -0.22, -0.14);
        skeleton.chest.rotation.set(0.16, -0.20, -0.12);
        skeleton.thighL.rotation.set(-0.62, 0, 0);
        skeleton.kneeL.rotation.set(0.32, 0, 0);
        skeleton.thighR.rotation.set(0.45, 0, 0);
        skeleton.kneeR.rotation.set(0.55, 0, 0);
        skeleton.upperArmR.rotation.set(-2.55 + s * 0.25, 0, -0.16);
        skeleton.forearmR.rotation.set(-0.18, 0, 0);
        skeleton.upperArmL.rotation.set(-0.42, 0, 0.32);
        skeleton.forearmL.rotation.set(-0.85, 0, 0);
        break;
      }
      case 'fielding': {
        skeleton.pelvis.position.y = hipY - 0.22;
        skeleton.pelvis.rotation.set(0.36, 0, 0);
        skeleton.spine.rotation.set(0.22, 0, 0);
        skeleton.head.rotation.set(-0.42, 0, 0);
        skeleton.thighL.rotation.set(-0.72, 0, 0.20);
        skeleton.kneeL.rotation.set(0.95, 0, 0);
        skeleton.thighR.rotation.set(-0.72, 0, -0.20);
        skeleton.kneeR.rotation.set(0.95, 0, 0);
        skeleton.upperArmL.rotation.set(-0.65, 0, 0.24);
        skeleton.forearmL.rotation.set(-0.62, 0, 0);
        skeleton.upperArmR.rotation.set(-0.65, 0, -0.24);
        skeleton.forearmR.rotation.set(-0.62, 0, 0);
        break;
      }
    }

    syncProceduralPose();
  };

  const playClip = (clipName: string | null) => {
    if (clipName === activeClipName) return;
    if (activeAction) {
      activeAction.fadeOut(0.15);
      activeAction = null;
    }
    activeClipName = clipName;
    if (clipName && clipMap.has(clipName)) {
      const next = clipMap.get(clipName)!;
      next.reset().fadeIn(0.15).play();
      activeAction = next;
    }
  };

  const update = (dt: number) => {
    if (activeClipName !== null && activeAction) {
      mixer.update(dt);
      updateBatAttachment();
    }
  };

  const setBatVisible = (visible: boolean) => {
    batMeshGroup.visible = visible;
    if (activeClipName === null) {
      syncProceduralPose();
    }
  };

  const setExperimentalTeamTint = (hex: string | null, strength = 0.65) => {
    if (!hex) {
      tintUniforms.uTintStrength.value = 0;
      return;
    }
    tintUniforms.uTintColor.value.set(hex);
    tintUniforms.uTintStrength.value = Math.max(0, Math.min(1, strength));
  };

  const getStats = () => {
    let triangles = 0;
    let vertices = 0;
    let drawCalls = 0;
    const mats = new Set<THREE.Material>();
    const texs = new Set<THREE.Texture>();
    let vramBytes = 0;
    cloned.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.SkinnedMesh) {
        drawCalls++;
        const g = obj.geometry;
        if (g) {
          vertices += g.attributes.position?.count ?? 0;
          triangles += g.index ? g.index.count / 3 : (g.attributes.position?.count ?? 0) / 3;
        }
        const list = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of list) {
          if (!m || mats.has(m)) continue;
          mats.add(m);
          const rec = m as unknown as Record<string, unknown>;
          for (const slot of ['map', 'normalMap', 'roughnessMap', 'metalnessMap']) {
            const t = rec[slot];
            if (t instanceof THREE.Texture && !texs.has(t)) {
              texs.add(t);
              const img = t.image as { width?: number; height?: number } | undefined;
              if (img?.width && img?.height) {
                vramBytes += img.width * img.height * 4 * 1.333;
              }
            }
          }
        }
      }
    });
    return {
      triangles: Math.round(triangles),
      vertices,
      drawCalls,
      materials: mats.size,
      textures: texs.size,
      textureVramMB: +(vramBytes / (1024 * 1024)).toFixed(2),
      bones: totalMixamoJoints,
      doubleSided: doubleSidedFlag,
    };
  };

  const getMappingReport = (): RetargetMappingReport => ({
    totalMixamoJoints,
    mappedCoreBones: NEXTGEN_BONE_KEYS.length - 2 - missingSourceBones.length,
    virtualProxyBones: ['kneeL -> mixamorig:RightLeg', 'kneeR -> mixamorig:LeftLeg'],
    extraTorsoBones: spine1Bind ? [EXTRA_TORSO_BONE] : [],
    extraFingerBones: fingerBinds.length,
    extraToeBones: toeBinds.length,
    axisFlippedLimbPairs: 7, // shoulder, upperArm, forearm, hand, thigh, shin, foot (7 pairs = 14 Mixamo limb bones)
    missingSourceBones,
    heightScaleApplied: +MESHY_HEIGHT_SCALE.toFixed(4),
  });

  // Start grounded in batting stance ready for inspection
  applyCricketPose('batting_stance', 0);

  const dispose = () => {
    mixer.stopAllAction();
    mixer.uncacheRoot(cloned);
    const geos = new Set<THREE.BufferGeometry>();
    const mats = new Set<THREE.Material>();
    root.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.SkinnedMesh) {
        if (obj.geometry && !geos.has(obj.geometry)) {
          geos.add(obj.geometry);
          obj.geometry.dispose();
        }
        const list = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of list) {
          if (m && !mats.has(m)) {
            mats.add(m);
            m.dispose();
          }
        }
      }
    });
  };

  return {
    root,
    modelRoot,
    skeleton,
    batPivot,
    mixer,
    availableClips,
    syncProceduralPose,
    playClip,
    update,
    applyCricketPose,
    setBatVisible,
    setExperimentalTeamTint,
    getStats,
    getMappingReport,
    dispose,
  };
}
