import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import {
  solveArmIK,
  solveGroundedFeetIK,
  solveLegIK,
  solveTwoBoneIK,
  solveTwoHandBatGripIK,
} from './inverseKinematics';
import type { CricketSkeleton } from './types';

function makeTestSkeleton(opts?: { rotatedRestAxes?: boolean }): {
  root: THREE.Group;
  skeleton: CricketSkeleton;
  batPivot: THREE.Group;
} {
  const root = new THREE.Group();
  const pelvis = new THREE.Group();
  pelvis.position.set(0, 0.93, 0);
  root.add(pelvis);

  const spine = new THREE.Group();
  spine.position.set(0, 0.08, 0);
  pelvis.add(spine);

  const chest = new THREE.Group();
  chest.position.set(0, 0.22, 0);
  spine.add(chest);

  const neck = new THREE.Group();
  neck.position.set(0, 0.23, 0);
  chest.add(neck);

  const head = new THREE.Group();
  head.position.set(0, 0.095, 0);
  neck.add(head);

  const makeArm = (side: -1 | 1) => {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * 0.232, 0.165, 0);
    chest.add(shoulder);

    const upperArm = new THREE.Group();
    if (opts?.rotatedRestAxes) {
      // Simulate GLB bone whose rest orientation is rotated relative to -Y
      upperArm.rotation.set(0.25, 0.18 * side, -0.32 * side);
    }
    shoulder.add(upperArm);

    const forearm = new THREE.Group();
    if (opts?.rotatedRestAxes) {
      forearm.position.set(0.06 * side, -0.27, 0.04);
      forearm.rotation.set(-0.22, 0.1, 0.15 * side);
    } else {
      forearm.position.set(0, -0.28, 0);
    }
    upperArm.add(forearm);

    const hand = new THREE.Group();
    if (opts?.rotatedRestAxes) {
      hand.position.set(-0.04 * side, -0.24, 0.03);
    } else {
      hand.position.set(0, -0.245, 0);
    }
    forearm.add(hand);

    return { shoulder, upperArm, forearm, hand };
  };

  const makeLeg = (side: -1 | 1) => {
    const thigh = new THREE.Group();
    thigh.position.set(side * 0.105, -0.02, 0);
    if (opts?.rotatedRestAxes) {
      thigh.rotation.set(-0.1, 0, 0.08 * side);
    }
    pelvis.add(thigh);

    const knee = new THREE.Group();
    knee.position.set(0, -0.41, 0);
    thigh.add(knee);

    // Mirror procedural rig hierarchy: thigh -> knee -> shin -> foot
    const shin = new THREE.Group();
    knee.add(shin);

    const foot = new THREE.Group();
    foot.position.set(0, -0.42, 0);
    shin.add(foot);

    return { thigh, knee, shin, foot };
  };

  const armL = makeArm(-1);
  const armR = makeArm(1);
  const legL = makeLeg(-1);
  const legR = makeLeg(1);

  const batPivot = new THREE.Group();
  batPivot.position.set(0.14, 0.96, 0.28);
  batPivot.rotation.set(0.24, 0.18, -0.08);
  root.add(batPivot);

  const skeleton: CricketSkeleton = {
    pelvis,
    spine,
    chest,
    neck,
    head,
    shoulderL: armL.shoulder,
    shoulderR: armR.shoulder,
    upperArmL: armL.upperArm,
    upperArmR: armR.upperArm,
    forearmL: armL.forearm,
    forearmR: armR.forearm,
    handL: armL.hand,
    handR: armR.hand,
    thighL: legL.thigh,
    thighR: legR.thigh,
    kneeL: legL.knee,
    kneeR: legR.knee,
    shinL: legL.shin,
    shinR: legR.shin,
    footL: legL.foot,
    footR: legR.foot,
  };

  root.updateMatrixWorld(true);
  return { root, skeleton, batPivot };
}

test('solveTwoBoneIK reaches reachable world target accurately (< 1mm)', () => {
  const { root, skeleton } = makeTestSkeleton();
  root.rotation.y = Math.PI * 0.7;
  root.updateMatrixWorld(true);

  const shoulderPos = skeleton.upperArmR.getWorldPosition(new THREE.Vector3());
  const target = shoulderPos.clone().add(new THREE.Vector3(0.18, -0.14, 0.28));
  const pole = shoulderPos.clone().add(new THREE.Vector3(0.5, -0.2, -0.2));

  solveArmIK(skeleton, 'R', target, pole, 1);

  const handPos = skeleton.handR.getWorldPosition(new THREE.Vector3());
  const err = handPos.distanceTo(target);
  assert.ok(err < 0.001, `expected reach error < 1mm, got ${err.toFixed(6)}m`);
});

test('solveTwoBoneIK works on rotated GLB-style rest bone axes', () => {
  const { root, skeleton } = makeTestSkeleton({ rotatedRestAxes: true });
  const shoulderPos = skeleton.upperArmL.getWorldPosition(new THREE.Vector3());
  const target = shoulderPos.clone().add(new THREE.Vector3(0.10, -0.22, 0.30));
  const pole = shoulderPos.clone().add(new THREE.Vector3(-0.6, -0.3, -0.2));

  solveArmIK(skeleton, 'L', target, pole, 1);

  const handPos = skeleton.handL.getWorldPosition(new THREE.Vector3());
  const err = handPos.distanceTo(target);
  assert.ok(err < 0.001, `expected GLB reach error < 1mm, got ${err.toFixed(6)}m`);
});

test('solveTwoBoneIK clamps unreachable targets safely without NaN', () => {
  const { skeleton } = makeTestSkeleton();
  const shoulderPos = skeleton.upperArmR.getWorldPosition(new THREE.Vector3());
  const target = shoulderPos.clone().add(new THREE.Vector3(0, 0, 5.0));
  const pole = shoulderPos.clone().add(new THREE.Vector3(0.5, -0.3, 0));

  solveTwoBoneIK(
    skeleton.upperArmR,
    skeleton.forearmR,
    skeleton.handR,
    target,
    pole,
    1,
    { maxReachRatio: 0.99 }
  );

  const handPos = skeleton.handR.getWorldPosition(new THREE.Vector3());
  assert.ok(Number.isFinite(handPos.x) && Number.isFinite(handPos.y) && Number.isFinite(handPos.z));
  const dist = handPos.distanceTo(shoulderPos);
  const expectedMax = (0.28 + 0.245) * 0.99;
  assert.ok(Math.abs(dist - expectedMax) < 0.002, `expected clamped dist ~${expectedMax}, got ${dist}`);
});

test('solveTwoBoneIK respects pole vector bend plane', () => {
  const { skeleton } = makeTestSkeleton();
  const shoulderPos = skeleton.upperArmR.getWorldPosition(new THREE.Vector3());
  const target = shoulderPos.clone().add(new THREE.Vector3(0, -0.35, 0.15));

  // Pole straight out to +X should push elbow outward (+X side of line)
  const pole = shoulderPos.clone().add(new THREE.Vector3(1.0, 0, 0));
  solveArmIK(skeleton, 'R', target, pole, 1);

  const elbowPos = skeleton.forearmR.getWorldPosition(new THREE.Vector3());
  assert.ok(elbowPos.x > shoulderPos.x + 0.1, `expected elbow bent toward +X pole, got ${elbowPos.x}`);
});

test('solveTwoBoneIK blends smoothly with weight parameter', () => {
  const { skeleton } = makeTestSkeleton();
  const origUpperQ = skeleton.upperArmR.quaternion.clone();
  const origHandPos = skeleton.handR.getWorldPosition(new THREE.Vector3());

  const target = origHandPos.clone().add(new THREE.Vector3(0.12, 0.25, 0.30));
  const pole = skeleton.upperArmR.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(0.5, -0.2, -0.2));

  // Weight 0 must leave original pose completely unchanged
  solveArmIK(skeleton, 'R', target, pole, 0);
  assert.ok(skeleton.upperArmR.quaternion.angleTo(origUpperQ) < 1e-6);

  // Weight 0.5 must sit strictly between original and full IK target
  solveArmIK(skeleton, 'R', target, pole, 0.5);
  const midHandPos = skeleton.handR.getWorldPosition(new THREE.Vector3());
  const dOrig = midHandPos.distanceTo(origHandPos);
  const dTarget = midHandPos.distanceTo(target);
  assert.ok(dOrig > 0.05 && dTarget > 0.05, `expected blended position, dOrig=${dOrig}, dTarget=${dTarget}`);
});

test('solveTwoHandBatGripIK locks both hands accurately onto RHB and LHB handle grips', () => {
  for (const mirror of [1, -1] as const) {
    const { root, skeleton, batPivot } = makeTestSkeleton();
    root.rotation.y = Math.PI;
    // Slight batting crouch bringing both shoulders comfortably within reach of the handle
    skeleton.spine.rotation.x = 0.22;
    batPivot.position.set(0.02 * mirror, 1.12, 0.30);
    batPivot.rotation.set(0.24, 0.18 * mirror, -0.08 * mirror);
    root.updateMatrixWorld(true);

    solveTwoHandBatGripIK(skeleton, batPivot, mirror, 1, {
      topHandLocalY: -0.045,
      bottomHandLocalY: -0.155,
    });

    const topWorld = batPivot.localToWorld(new THREE.Vector3(0, -0.045, 0));
    const botWorld = batPivot.localToWorld(new THREE.Vector3(0, -0.155, 0));
    const handL = skeleton.handL.getWorldPosition(new THREE.Vector3());
    const handR = skeleton.handR.getWorldPosition(new THREE.Vector3());

    if (mirror === 1) {
      assert.ok(handL.distanceTo(topWorld) < 0.002, `RHB top hand (L) should lock onto handle, err=${handL.distanceTo(topWorld)}`);
      assert.ok(handR.distanceTo(botWorld) < 0.002, `RHB bottom hand (R) should lock onto handle, err=${handR.distanceTo(botWorld)}`);
    } else {
      assert.ok(handR.distanceTo(topWorld) < 0.002, `LHB top hand (R) should lock onto handle, err=${handR.distanceTo(topWorld)}`);
      assert.ok(handL.distanceTo(botWorld) < 0.002, `LHB bottom hand (L) should lock onto handle, err=${handL.distanceTo(botWorld)}`);
    }
  }
});

test('solveLegIK and solveGroundedFeetIK keep crouched feet flush with ground and knee forward', () => {
  const { root, skeleton } = makeTestSkeleton();
  // Drop pelvis into a keeper crouch so FK feet sink into the floor
  skeleton.pelvis.position.y = 0.72;
  root.updateMatrixWorld(true);

  const sunkY = skeleton.footL.getWorldPosition(new THREE.Vector3()).y;
  assert.ok(sunkY < 0, `expected foot to sink below ground before IK, got ${sunkY}`);

  solveGroundedFeetIK(skeleton, root, 0, 1, { ankleHeight: 0.08, clampOnly: true });

  const footL = skeleton.footL.getWorldPosition(new THREE.Vector3());
  const footR = skeleton.footR.getWorldPosition(new THREE.Vector3());
  const kneeL = skeleton.kneeL.getWorldPosition(new THREE.Vector3());

  assert.ok(Math.abs(footL.y - 0.08) < 0.002, `expected footL grounded at 0.08m, got ${footL.y}`);
  assert.ok(Math.abs(footR.y - 0.08) < 0.002, `expected footR grounded at 0.08m, got ${footR.y}`);
  assert.ok(kneeL.z > footL.z + 0.08, `expected knee bent forward (+Z), kneeZ=${kneeL.z}, footZ=${footL.z}`);

  // Also ensure direct solveLegIK keeps pre-IK foot orientation level when requested
  const levelQ = new THREE.Quaternion();
  skeleton.footR.getWorldQuaternion(levelQ);
  const footTarget = new THREE.Vector3(0.105, 0.14, 0.12);
  const kneePole = new THREE.Vector3(0.14, 0.50, 0.80);
  solveLegIK(skeleton, 'R', footTarget, kneePole, 1, { preserveEndRotation: true });
  const afterQ = skeleton.footR.getWorldQuaternion(new THREE.Quaternion());
  assert.ok(levelQ.angleTo(afterQ) < 0.002, 'expected foot world orientation preserved');
});
