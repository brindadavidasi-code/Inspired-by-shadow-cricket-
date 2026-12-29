import * as THREE from 'three';
import type { CricketSkeleton } from './types';

export interface TwoBoneIKOptions {
  /** Minimum interior hinge bend in radians to prevent full-extension snap singularities. */
  minBendRad?: number;
  /** Maximum reach ratio relative to (upperLen + lowerLen). Default 0.995. */
  maxReachRatio?: number;
  /** Preserve the end bone's pre-IK world orientation (keeps shoes level on ground). */
  preserveEndRotation?: boolean;
}

export interface BatGripIKOptions {
  /** Local Y along batPivot handle for the top hand (closer to knob). Default -0.045. */
  topHandLocalY?: number;
  /** Local Y along batPivot handle for the bottom hand (closer to shoulder). Default -0.155. */
  bottomHandLocalY?: number;
  /** Lateral elbow pole spread from each shoulder in character-local space. */
  elbowOutOffset?: number;
  /** Downward elbow pole offset from each shoulder in character-local space. */
  elbowDownOffset?: number;
  /** Rearward elbow pole offset from each shoulder in character-local space. */
  elbowBackOffset?: number;
}

export interface GroundedFeetIKOptions {
  /** Distance from shoe sole bottom to ankle bone center (m). Default 0.08. */
  ankleHeight?: number;
  /** When true, only raises feet that sink below groundY + ankleHeight. Default false. */
  clampOnly?: boolean;
  /** Preserve pre-IK shoe orientation so soles remain flat against the turf. Default true. */
  preserveFootRotation?: boolean;
  /** Minimum knee bend in radians to avoid hyper-extension locking. Default 0.06. */
  minBendRad?: number;
}

// Module-scope scratch math objects (zero allocations inside the render loop)
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _bNew = new THREE.Vector3();
const _cNew = new THREE.Vector3();
const _toTarget = new THREE.Vector3();
const _dirAT = new THREE.Vector3();
const _toPole = new THREE.Vector3();
const _bendDir = new THREE.Vector3();
const _bTarget = new THREE.Vector3();
const _cTarget = new THREE.Vector3();
const _uCurr = new THREE.Vector3();
const _uDesired = new THREE.Vector3();
const _lCurr = new THREE.Vector3();
const _lDesired = new THREE.Vector3();
const _fallbackAxis = new THREE.Vector3();

const _upperOrigQ = new THREE.Quaternion();
const _midOrigQ = new THREE.Quaternion();
const _endOrigQ = new THREE.Quaternion();
const _upperWorldQ = new THREE.Quaternion();
const _midWorldQ = new THREE.Quaternion();
const _endWorldQ = new THREE.Quaternion();
const _parentWorldQ = new THREE.Quaternion();
const _parentWorldQInv = new THREE.Quaternion();
const _deltaWorld = new THREE.Quaternion();
const _newUpperWorldQ = new THREE.Quaternion();
const _newUpperLocalQ = new THREE.Quaternion();
const _newMidWorldQ = new THREE.Quaternion();
const _newMidLocalQ = new THREE.Quaternion();
const _newEndLocalQ = new THREE.Quaternion();

const _refWorldQ = new THREE.Quaternion();
const _targetTop = new THREE.Vector3();
const _targetBot = new THREE.Vector3();
const _shoulderPos = new THREE.Vector3();
const _thighPos = new THREE.Vector3();
const _footPos = new THREE.Vector3();
const _poleWorld = new THREE.Vector3();

/**
 * Bone-axis-agnostic, zero-allocation analytical two-bone IK solver.
 *
 * Works on both procedural cricket rigs (`-Y` rest bones) and imported GLB rigs
 * (arbitrary rest bone orientations), as well as indirect leg chains such as
 * `thigh -> knee -> shin -> foot` (pass `knee` as `midBone` and `foot` as `endBone`).
 *
 * The solver rotates `upperBone` and `midBone` from their current world-space segment
 * directions to the solved triangle directions, preserving existing twist naturally,
 * then slerp-blends both bones from the original FK pose by `weight`.
 */
export function solveTwoBoneIK(
  upperBone: THREE.Object3D,
  midBone: THREE.Object3D,
  endBone: THREE.Object3D,
  targetWorld: THREE.Vector3,
  poleWorld: THREE.Vector3,
  weight = 1,
  options?: TwoBoneIKOptions
): void {
  const w = THREE.MathUtils.clamp(weight, 0, 1);
  if (w <= 1e-4) return;

  const maxReachRatio = options?.maxReachRatio ?? 0.995;
  const minBendRad = options?.minBendRad ?? 0;
  const preserveEndRotation = options?.preserveEndRotation ?? false;

  // Ensure ancestor transforms (root, pelvis, spine, chest, shoulder) are current
  if (upperBone.parent) {
    upperBone.parent.updateWorldMatrix(true, false);
  }
  upperBone.updateMatrixWorld(true);

  _upperOrigQ.copy(upperBone.quaternion);
  _midOrigQ.copy(midBone.quaternion);
  if (preserveEndRotation) {
    _endOrigQ.copy(endBone.quaternion);
    endBone.getWorldQuaternion(_endWorldQ);
  }

  upperBone.getWorldPosition(_a);
  midBone.getWorldPosition(_b);
  endBone.getWorldPosition(_c);

  const lenAB = _a.distanceTo(_b);
  const lenBC = _b.distanceTo(_c);
  if (lenAB < 1e-5 || lenBC < 1e-5) return;

  _toTarget.subVectors(targetWorld, _a);
  const rawDist = _toTarget.length();
  if (rawDist < 1e-5) return;

  // Clamp reach to valid triangle range to avoid NaN or hyper-extension popping
  let maxReach = (lenAB + lenBC) * maxReachRatio;
  if (minBendRad > 0) {
    const cosInterior = Math.cos(Math.PI - minBendRad);
    const maxFromBend = Math.sqrt(
      Math.max(1e-8, lenAB * lenAB + lenBC * lenBC - 2 * lenAB * lenBC * cosInterior)
    );
    maxReach = Math.min(maxReach, maxFromBend);
  }
  const minReach = Math.abs(lenAB - lenBC) + Math.min(lenAB, lenBC) * 0.02;
  const dist = THREE.MathUtils.clamp(rawDist, minReach, Math.max(minReach, maxReach));

  _dirAT.copy(_toTarget).divideScalar(rawDist);

  // Project pole direction onto the plane perpendicular to the root-to-target axis
  _toPole.subVectors(poleWorld, _a);
  const poleProj = _toPole.dot(_dirAT);
  _bendDir.copy(_toPole).addScaledVector(_dirAT, -poleProj);

  if (_bendDir.lengthSq() < 1e-8) {
    // Pole is collinear with target axis; fall back to current hinge bend plane
    _toPole.subVectors(_b, _a);
    _bendDir.copy(_toPole).addScaledVector(_dirAT, -_toPole.dot(_dirAT));
  }
  if (_bendDir.lengthSq() < 1e-8) {
    // Entire limb is straight along target axis; pick a stable orthogonal axis
    if (Math.abs(_dirAT.y) < 0.9) {
      _fallbackAxis.set(0, 1, 0);
    } else {
      _fallbackAxis.set(0, 0, 1);
    }
    _bendDir.crossVectors(_fallbackAxis, _dirAT);
  }
  _bendDir.normalize();

  // Law of cosines for the upper segment angle relative to root -> target
  const cosAngleA = THREE.MathUtils.clamp(
    (lenAB * lenAB + dist * dist - lenBC * lenBC) / (2 * lenAB * dist),
    -1,
    1
  );
  const sinAngleA = Math.sqrt(Math.max(0, 1 - cosAngleA * cosAngleA));

  _bTarget
    .copy(_a)
    .addScaledVector(_dirAT, lenAB * cosAngleA)
    .addScaledVector(_bendDir, lenAB * sinAngleA);
  _cTarget.copy(_a).addScaledVector(_dirAT, dist);

  _uDesired.subVectors(_bTarget, _a).normalize();
  _lDesired.subVectors(_cTarget, _bTarget).normalize();

  // Current upper segment direction
  _uCurr.subVectors(_b, _a).normalize();

  // Rotate upperBone in parent space so a -> b aligns with uDesired
  upperBone.getWorldQuaternion(_upperWorldQ);
  _deltaWorld.setFromUnitVectors(_uCurr, _uDesired);
  _newUpperWorldQ.multiplyQuaternions(_deltaWorld, _upperWorldQ);

  if (upperBone.parent) {
    upperBone.parent.getWorldQuaternion(_parentWorldQ);
    _parentWorldQInv.copy(_parentWorldQ).invert();
    _newUpperLocalQ.multiplyQuaternions(_parentWorldQInv, _newUpperWorldQ);
  } else {
    _newUpperLocalQ.copy(_newUpperWorldQ);
  }

  // Apply full upper solve first so midBone's world orientation reflects the new upper pose
  upperBone.quaternion.copy(_newUpperLocalQ);
  upperBone.updateMatrixWorld(true);

  midBone.getWorldPosition(_bNew);
  endBone.getWorldPosition(_cNew);
  _lCurr.subVectors(_cNew, _bNew);
  if (_lCurr.lengthSq() > 1e-10) {
    _lCurr.normalize();
    midBone.getWorldQuaternion(_midWorldQ);
    _deltaWorld.setFromUnitVectors(_lCurr, _lDesired);
    _newMidWorldQ.multiplyQuaternions(_deltaWorld, _midWorldQ);

    if (midBone.parent) {
      midBone.parent.getWorldQuaternion(_parentWorldQ);
      _parentWorldQInv.copy(_parentWorldQ).invert();
      _newMidLocalQ.multiplyQuaternions(_parentWorldQInv, _newMidWorldQ);
    } else {
      _newMidLocalQ.copy(_newMidWorldQ);
    }
  } else {
    _newMidLocalQ.copy(_midOrigQ);
  }

  // Blend cleanly from original FK pose to solved IK pose
  if (w < 1) {
    upperBone.quaternion.copy(_upperOrigQ).slerp(_newUpperLocalQ, w);
    midBone.quaternion.copy(_midOrigQ).slerp(_newMidLocalQ, w);
  } else {
    midBone.quaternion.copy(_newMidLocalQ);
  }
  upperBone.updateMatrixWorld(true);

  if (preserveEndRotation && endBone.parent) {
    endBone.parent.getWorldQuaternion(_parentWorldQ);
    _parentWorldQInv.copy(_parentWorldQ).invert();
    _newEndLocalQ.multiplyQuaternions(_parentWorldQInv, _endWorldQ);
    if (w < 1) {
      endBone.quaternion.copy(_endOrigQ).slerp(_newEndLocalQ, w);
    } else {
      endBone.quaternion.copy(_newEndLocalQ);
    }
    endBone.updateMatrixWorld(true);
  }
}

/**
 * Convenience wrapper solving an arm chain (`upperArm -> forearm -> hand`) on a CricketSkeleton.
 */
export function solveArmIK(
  skeleton: CricketSkeleton,
  side: 'L' | 'R',
  targetWorld: THREE.Vector3,
  poleWorld: THREE.Vector3,
  weight = 1,
  options?: TwoBoneIKOptions
): void {
  const upper = side === 'L' ? skeleton.upperArmL : skeleton.upperArmR;
  const mid = side === 'L' ? skeleton.forearmL : skeleton.forearmR;
  const end = side === 'L' ? skeleton.handL : skeleton.handR;
  solveTwoBoneIK(upper, mid, end, targetWorld, poleWorld, weight, options);
}

/**
 * Convenience wrapper solving a leg chain (`thigh -> knee -> [shin] -> foot`) on a CricketSkeleton.
 */
export function solveLegIK(
  skeleton: CricketSkeleton,
  side: 'L' | 'R',
  targetWorld: THREE.Vector3,
  poleWorld: THREE.Vector3,
  weight = 1,
  options?: TwoBoneIKOptions
): void {
  const upper = side === 'L' ? skeleton.thighL : skeleton.thighR;
  const mid = side === 'L' ? skeleton.kneeL : skeleton.kneeR;
  const end = side === 'L' ? skeleton.footL : skeleton.footR;
  solveTwoBoneIK(upper, mid, end, targetWorld, poleWorld, weight, options);
}

/**
 * Locks both batting gloves onto exact grip positions along `batPivot`'s handle axis
 * using two-bone arm IK.
 *
 * Right-handed (`mirror === 1`): left hand on top grip, right hand on bottom grip.
 * Left-handed (`mirror === -1`): right hand on top grip, left hand on bottom grip.
 */
export function solveTwoHandBatGripIK(
  skeleton: CricketSkeleton,
  batPivot: THREE.Object3D,
  mirror: 1 | -1,
  weight = 1,
  options?: BatGripIKOptions
): void {
  const w = THREE.MathUtils.clamp(weight, 0, 1);
  if (w <= 1e-4) return;

  const topY = options?.topHandLocalY ?? -0.045;
  const botY = options?.bottomHandLocalY ?? -0.155;
  const elbowOut = options?.elbowOutOffset ?? 0.62;
  const elbowDown = options?.elbowDownOffset ?? 0.34;
  const elbowBack = options?.elbowBackOffset ?? 0.14;

  // Ensure batPivot and torso matrices are up-to-date before sampling grip targets
  if (batPivot.parent) {
    batPivot.parent.updateWorldMatrix(true, false);
  }
  batPivot.updateWorldMatrix(true, false);

  _targetTop.set(0, topY, 0);
  batPivot.localToWorld(_targetTop);

  _targetBot.set(0, botY, 0);
  batPivot.localToWorld(_targetBot);

  const leftTarget = mirror === 1 ? _targetTop : _targetBot;
  const rightTarget = mirror === 1 ? _targetBot : _targetTop;

  // Orient elbow pole hints in chest world space so elbows stay natural during torso twists
  skeleton.chest.updateWorldMatrix(true, false);
  skeleton.chest.getWorldQuaternion(_refWorldQ);

  skeleton.upperArmL.getWorldPosition(_shoulderPos);
  _poleWorld.set(-elbowOut, -elbowDown, -elbowBack).applyQuaternion(_refWorldQ).add(_shoulderPos);
  solveArmIK(skeleton, 'L', leftTarget, _poleWorld, w, { minBendRad: 0.14, maxReachRatio: 0.992 });

  skeleton.upperArmR.getWorldPosition(_shoulderPos);
  _poleWorld.set(elbowOut, -elbowDown, -elbowBack).applyQuaternion(_refWorldQ).add(_shoulderPos);
  solveArmIK(skeleton, 'R', rightTarget, _poleWorld, w, { minBendRad: 0.14, maxReachRatio: 0.992 });
}

/**
 * Keeps both feet grounded against `groundY` (preventing shoe sinking during crouches/lunges
 * and optionally eliminating slight floating) while keeping knees bent forward naturally.
 */
export function solveGroundedFeetIK(
  skeleton: CricketSkeleton,
  root: THREE.Object3D,
  groundY = 0,
  weight = 1,
  options?: GroundedFeetIKOptions
): void {
  const w = THREE.MathUtils.clamp(weight, 0, 1);
  if (w <= 1e-4) return;

  const ankleHeight = options?.ankleHeight ?? 0.08;
  const clampOnly = options?.clampOnly ?? false;
  const preserveFootRotation = options?.preserveFootRotation ?? true;
  const minBendRad = options?.minBendRad ?? 0.06;
  const desiredAnkleY = groundY + ankleHeight;

  root.updateMatrixWorld(true);
  root.getWorldQuaternion(_refWorldQ);

  const sides: ('L' | 'R')[] = ['L', 'R'];
  for (let i = 0; i < 2; i++) {
    const side = sides[i];
    const footBone = side === 'L' ? skeleton.footL : skeleton.footR;
    const thighBone = side === 'L' ? skeleton.thighL : skeleton.thighR;
    const sideSign = side === 'L' ? -1 : 1;

    footBone.getWorldPosition(_footPos);
    if (clampOnly && _footPos.y >= desiredAnkleY) {
      continue;
    }

    _footPos.y = desiredAnkleY;

    thighBone.getWorldPosition(_thighPos);
    _poleWorld.set(sideSign * 0.08, 0.06, 0.65).applyQuaternion(_refWorldQ).add(_thighPos);

    solveLegIK(skeleton, side, _footPos, _poleWorld, w, {
      minBendRad,
      maxReachRatio: 0.995,
      preserveEndRotation: preserveFootRotation,
    });
  }
}
