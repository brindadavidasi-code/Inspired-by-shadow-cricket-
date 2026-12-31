import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import * as THREE from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import {
  EXTRA_FINGER_BONES,
  EXTRA_TOE_BONES,
  EXTRA_TORSO_BONE,
  MESHY_HEIGHT_SCALE,
  MESHY_TEST_GLB_URL,
  MIXAMO_TO_NEXTGEN_MAP,
  NEXTGEN_BONE_KEYS,
  createMeshyRetargetRig,
  type CricketPosePreset,
} from './meshyRetargetAdapter';

function parseGlbMeta(filePath: string) {
  const buf = fs.readFileSync(filePath);
  const magic = buf.toString('ascii', 0, 4);
  const version = buf.readUInt32LE(4);
  let pos = 12;
  let gltf: Record<string, unknown> | null = null;
  let bin = Buffer.alloc(0);
  while (pos < buf.length) {
    const len = buf.readUInt32LE(pos);
    const type = buf.toString('ascii', pos + 4, pos + 8).replace(/\0/g, '').trim();
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'JSON') gltf = JSON.parse(data.toString('utf8'));
    if (type === 'BIN') bin = data;
    pos += 8 + len;
  }
  return { sizeBytes: buf.length, magic, version, gltf: gltf as any, bin };
}

function getImageDims(buf: Buffer): { fmt: string; w: number; h: number } {
  if (buf[0] === 0x89 && buf[1] === 0x50) {
    return { fmt: 'PNG', w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
  }
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i < buf.length - 8) {
      if (buf[i] !== 0xff) {
        i++;
        continue;
      }
      const m = buf[i + 1];
      if (m === 0xc0 || m === 0xc1 || m === 0xc2) {
        return { fmt: 'JPEG', h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) };
      }
      if (m === 0xd8 || m === 0xd9 || (m >= 0xd0 && m <= 0xd7)) {
        i += 2;
        continue;
      }
      i += 2 + buf.readUInt16BE(i + 2);
    }
  }
  return { fmt: 'UNKNOWN', w: -1, h: -1 };
}

function buildSyntheticMeshyGltfFromActualSpec(): GLTF {
  const root = new THREE.Group();
  root.name = 'SmartRigArmature';

  const mkBone = (
    name: string,
    parent: THREE.Object3D,
    t: [number, number, number],
    q: [number, number, number, number]
  ): THREE.Bone => {
    const b = new THREE.Bone();
    b.name = name;
    b.position.set(t[0], t[1], t[2]);
    b.quaternion.set(q[0], q[1], q[2], q[3]).normalize();
    parent.add(b);
    return b;
  };

  // Use exact verified transforms & non-identity bind rotations from Meshy GLB
  const hips = mkBone('mixamorig:Hips', root, [0, 1.0391, -0.0074], [-0.0333, 0, 0, 0.9994]);
  const spine = mkBone('mixamorig:Spine', hips, [0, 0.1116, 0], [-0.0253, 0, 0, 0.9997]);
  const spine1 = mkBone('mixamorig:Spine1', spine, [0, 0.127, 0], [0.0061, 0, 0, 1]);
  const spine2 = mkBone('mixamorig:Spine2', spine1, [0, 0.1418, 0], [0.0071, 0, 0, 1]);
  const neck = mkBone('mixamorig:Neck', spine2, [0, 0.164, 0], [0.2047, 0, 0, 0.9788]);
  const head = mkBone('mixamorig:Head', neck, [0, 0.0939, 0], [0, 0, 0, 1]);

  const lSh = mkBone('mixamorig:LeftShoulder', spine2, [0.0594, 0.1344, -0.0027], [0.6217, 0.3918, -0.5886, 0.3369]);
  const lArm = mkBone('mixamorig:LeftArm', lSh, [0, 0.1428, 0], [0.2975, -0.0253, -0.0251, 0.9541]);
  const lFore = mkBone('mixamorig:LeftForeArm', lArm, [0, 0.2259, 0], [-0.0632, 0.0884, 0.0533, 0.9926]);
  const lHand = mkBone('mixamorig:LeftHand', lFore, [0, 0.2891, 0], [-0.2036, 0.1717, 0.1834, 0.9463]);
  const lM1 = mkBone('mixamorig:LeftHandMiddle1', lHand, [0.0059, 0.0471, 0.015], [0.2247, 0.7678, 0.0549, 0.5975]);
  const lM2 = mkBone('mixamorig:LeftHandMiddle2', lM1, [0, 0.0584, 0], [-0.103, -0.1784, 0.1186, 0.9713]);
  const lM3 = mkBone('mixamorig:LeftHandMiddle3', lM2, [0, 0.0407, 0], [0, 0, 0, 1]);
  const lT1 = mkBone('mixamorig:LeftHandThumb1', lHand, [-0.0059, 0.0395, -0.015], [-0.0787, 0.8923, -0.0141, 0.4444]);
  const lT2 = mkBone('mixamorig:LeftHandThumb2', lT1, [0, 0.0348, 0], [0.1139, 0.0942, 0.0912, 0.9848]);
  const lT3 = mkBone('mixamorig:LeftHandThumb3', lT2, [0, 0.0364, 0], [0, 0, 0, 1]);

  const rSh = mkBone('mixamorig:RightShoulder', spine2, [-0.0594, 0.1344, -0.0027], [0.6217, -0.3918, 0.5886, 0.3369]);
  const rArm = mkBone('mixamorig:RightArm', rSh, [0, 0.1428, 0], [0.2975, 0.0253, 0.0251, 0.9541]);
  const rFore = mkBone('mixamorig:RightForeArm', rArm, [0, 0.2259, 0], [-0.0632, -0.0884, -0.0533, 0.9926]);
  const rHand = mkBone('mixamorig:RightHand', rFore, [0, 0.2891, 0], [-0.1588, -0.161, -0.1562, 0.9615]);
  const rM1 = mkBone('mixamorig:RightHandMiddle1', rHand, [-0.0082, 0.0623, 0.0185], [0.1893, -0.7373, -0.0687, 0.6449]);
  const rM2 = mkBone('mixamorig:RightHandMiddle2', rM1, [0, 0.054, 0], [-0.0169, -0.1208, 0.1377, 0.9829]);
  const rM3 = mkBone('mixamorig:RightHandMiddle3', rM2, [0, 0.0223, 0], [0, 0, 0, 1]);
  const rT1 = mkBone('mixamorig:RightHandThumb1', rHand, [0.0082, 0.0375, -0.0185], [-0.0284, -0.8984, 0.0586, 0.4344]);
  const rT2 = mkBone('mixamorig:RightHandThumb2', rT1, [0, 0.0306, 0], [0.0247, -0.0943, 0.063, 0.9932]);
  const rT3 = mkBone('mixamorig:RightHandThumb3', rT2, [0, 0.04, 0], [0, 0, 0, 1]);

  const lUp = mkBone('mixamorig:LeftUpLeg', hips, [0.0965, -0.0587, -0.0114], [0.0007, 0.0657, -0.9962, 0.0571]);
  const lLeg = mkBone('mixamorig:LeftLeg', lUp, [0, 0.4567, 0], [0.0055, 0.0022, 0.0062, 1]);
  const lFoot = mkBone('mixamorig:LeftFoot', lLeg, [0, 0.4121, 0], [0.4789, -0.0711, 0.0374, 0.8742]);
  const lToe = mkBone('mixamorig:LeftToeBase', lFoot, [0, 0.185, 0], [0, -0.0871, 0, 0.9962]);

  const rUp = mkBone('mixamorig:RightUpLeg', hips, [-0.0965, -0.0587, -0.0114], [0.0012, -0.0576, 0.9967, 0.0571]);
  const rLeg = mkBone('mixamorig:RightLeg', rUp, [0, 0.4562, 0], [-0.0116, -0.0022, -0.0061, 0.9999]);
  const rFoot = mkBone('mixamorig:RightFoot', rLeg, [0, 0.4126, 0], [0.4868, 0.0714, -0.0368, 0.8698]);
  const rToe = mkBone('mixamorig:RightToeBase', rFoot, [0, 0.185, 0], [0, 0.0867, 0, 0.9962]);

  const allBones = [
    hips, spine, spine1, spine2, neck, head,
    lSh, lArm, lFore, lHand, lM1, lM2, lM3, lT1, lT2, lT3,
    rSh, rArm, rFore, rHand, rM1, rM2, rM3, rT1, rT2, rT3,
    lUp, lLeg, lFoot, lToe, rUp, rLeg, rFoot, rToe,
  ];
  const geo = new THREE.BoxGeometry(0.1, 0.1, 0.1);
  const skinned = new THREE.SkinnedMesh(geo, new THREE.MeshStandardMaterial());
  skinned.name = 'Mesh_0';
  const skel = new THREE.Skeleton(allBones);
  skinned.bind(skel);
  root.add(skinned);
  root.updateMatrixWorld(true);

  const runningClip = new THREE.AnimationClip('Running', 0.633, [
    new THREE.QuaternionKeyframeTrack('mixamorig:LeftArm.quaternion', [0, 0.3, 0.633], [
      0.29, -0.02, -0.02, 0.95,
      -0.3, 0.05, 0.05, 0.95,
      0.29, -0.02, -0.02, 0.95,
    ]),
  ]);
  const walkingClip = new THREE.AnimationClip('Walking', 1.033, [
    new THREE.QuaternionKeyframeTrack('mixamorig:RightArm.quaternion', [0, 0.5, 1.033], [
      0.29, 0.02, 0.02, 0.95,
      0.1, 0.02, 0.02, 0.99,
      0.29, 0.02, 0.02, 0.95,
    ]),
  ]);

  return {
    scene: root,
    scenes: [root],
    animations: [runningClip, walkingClip],
    cameras: [],
    asset: { version: '2.0' },
    parser: {} as any,
    userData: {},
  };
}

test('Preserved source GLB, original production batsman, and optimized mobile test GLB pass integrity checks', () => {
  const srcPath = path.resolve('source_assets/Meshy_AI_Cricket_Player_20261230_animate.glb');
  const testPath = path.resolve('public' + MESHY_TEST_GLB_URL);
  const prodPath = path.resolve('public/assets/models/nextgen_batsman_v1.glb');

  assert.ok(fs.existsSync(srcPath), 'original Meshy source asset is preserved');
  assert.ok(fs.existsSync(testPath), 'isolated optimized test GLB exists');
  assert.ok(fs.existsSync(prodPath), 'existing production batsman GLB is untouched');

  const src = parseGlbMeta(srcPath);
  const opt = parseGlbMeta(testPath);
  const prod = parseGlbMeta(prodPath);

  // Production model untouched (21-bone contract, 2.09 MB)
  assert.equal(prod.magic, 'glTF');
  assert.equal(prod.gltf.skins[0].joints.length, 21);

  // Optimized mobile GLB targets achieved
  assert.equal(opt.magic, 'glTF');
  assert.equal(opt.version, 2);
  assert.ok(opt.sizeBytes < src.sizeBytes * 0.4, `file shrunk >60%: ${opt.sizeBytes} vs ${src.sizeBytes}`);
  assert.equal(opt.gltf.materials[0].doubleSided, false, 'backface culling enabled for Mali-G57 MC2');
  assert.deepEqual(opt.gltf.extensionsRequired || [], [], 'pure glTF 2.0 with zero required extensions');

  const optPrim = opt.gltf.meshes[0].primitives[0];
  const optTris = opt.gltf.accessors[optPrim.indices].count / 3;
  assert.ok(optTris >= 18000 && optTris <= 22000, `triangle count ${optTris} inside 18k-22k target`);
  assert.equal(opt.gltf.skins[0].joints.length, 34, 'all 34 joints preserved');
  assert.deepEqual(
    opt.gltf.animations.map((a: any) => a.name),
    ['Running', 'Walking'],
    'both embedded animation clips preserved'
  );

  // All 3 embedded textures downscaled cleanly to 1024x1024
  assert.equal(opt.gltf.images.length, 3);
  for (const img of opt.gltf.images) {
    const bv = opt.gltf.bufferViews[img.bufferView];
    const dims = getImageDims(opt.bin.subarray(bv.byteOffset || 0, (bv.byteOffset || 0) + bv.byteLength));
    assert.equal(dims.w, 1024, `${img.name} width is 1024`);
    assert.equal(dims.h, 1024, `${img.name} height is 1024`);
  }
});

test('34-to-21 bone retargeting adapter preserves 21-bone contract, flips L/R axes correctly, and tracks bat pivot across all cricket poses', () => {
  const gltf = buildSyntheticMeshyGltfFromActualSpec();
  const rig = createMeshyRetargetRig(gltf);

  const report = rig.getMappingReport();
  assert.equal(report.totalMixamoJoints, 34);
  assert.equal(report.mappedCoreBones, 19);
  assert.equal(report.missingSourceBones.length, 0);
  assert.equal(report.virtualProxyBones.length, 2);
  assert.deepEqual(report.extraTorsoBones, [EXTRA_TORSO_BONE]);
  assert.equal(report.extraFingerBones, EXTRA_FINGER_BONES.length);
  assert.equal(report.extraToeBones, EXTRA_TOE_BONES.length);
  assert.equal(report.axisFlippedLimbPairs, 7);
  assert.equal(NEXTGEN_BONE_KEYS.length, 21);
  assert.ok(MESHY_HEIGHT_SCALE < 1.0 && MESHY_HEIGHT_SCALE > 0.9);

  // Verify mathematical L/R X-axis mapping: NextGen *R (+X) maps to Mixamo Left* (+X)
  const rightArmBone = rig.modelRoot.getObjectByName(
    THREE.PropertyBinding.sanitizeNodeName(MIXAMO_TO_NEXTGEN_MAP.upperArmR)
  )!;
  const leftArmBone = rig.modelRoot.getObjectByName(
    THREE.PropertyBinding.sanitizeNodeName(MIXAMO_TO_NEXTGEN_MAP.upperArmL)
  )!;
  const rPos = new THREE.Vector3();
  const lPos = new THREE.Vector3();
  rightArmBone.getWorldPosition(rPos);
  leftArmBone.getWorldPosition(lPos);
  assert.ok(rPos.x > 0, `upperArmR maps to +X side (${rPos.x.toFixed(3)})`);
  assert.ok(lPos.x < 0, `upperArmL maps to -X side (${lPos.x.toFixed(3)})`);

  // Verify all 11 procedural poses produce unit quaternions, zero NaNs, and move bat_pivot cleanly
  const poses: CricketPosePreset[] = [
    'rest',
    'batting_stance',
    'batting_idle',
    'defensive_shot',
    'front_foot_drive',
    'back_foot_shot',
    'pull_shot',
    'lofted_shot',
    'running_between_wickets',
    'bowling',
    'fielding',
  ];
  const batPositions: THREE.Vector3[] = [];
  for (const p of poses) {
    rig.applyCricketPose(p, 0.25);
    rig.root.updateMatrixWorld(true);
    assert.ok(Number.isFinite(rig.batPivot.position.x));
    assert.ok(Number.isFinite(rig.batPivot.position.y));
    assert.ok(Number.isFinite(rig.batPivot.position.z));
    batPositions.push(rig.batPivot.position.clone());

    rig.modelRoot.traverse((obj) => {
      if (obj instanceof THREE.Bone) {
        const len = obj.quaternion.length();
        assert.ok(Number.isFinite(len) && Math.abs(len - 1) < 1e-3, `${p}: ${obj.name} unit quat`);
      }
    });
  }

  // Bat must track hand movement across distinct shots (stance vs lofted vs pull)
  const stancePos = batPositions[poses.indexOf('batting_stance')];
  const loftPos = batPositions[poses.indexOf('lofted_shot')];
  assert.ok(stancePos.distanceTo(loftPos) > 0.25, 'bat_pivot moves dramatically with lofted shot');

  // Verify embedded Running & Walking clips play and advance cleanly
  assert.deepEqual(rig.availableClips, ['Running', 'Walking']);
  rig.playClip('Running');
  const before = rig.batPivot.position.clone();
  rig.update(0.3);
  assert.ok(rig.batPivot.position.distanceTo(before) > 0.05, 'bat follows hand during Running clip');

  rig.dispose();
});
