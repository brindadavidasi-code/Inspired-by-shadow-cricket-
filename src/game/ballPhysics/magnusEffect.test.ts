import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import type { DeliverySpec } from '../types';
import {
  computeDeliverySpinVector,
  computeMagnusAcceleration,
  integrateMagnusOffsets,
  sampleMagnusBallWorldPos,
  type MagnusAnchorPoints,
} from './magnusEffect';

function makeDelivery(overrides: Partial<DeliverySpec> = {}): DeliverySpec {
  return {
    kind: 'outswing',
    label: 'Outswinger',
    style: 'fast',
    side: 'over',
    speedKph: 142,
    bounceX: 0.25,
    bounceZ: 0.72,
    lineBand: 'outside_off',
    lengthBand: 'good',
    swingAmount: 0.45,
    spinTurn: 0.08,
    bounceMult: 1.0,
    color: '#D7FE18',
    targetHitStumps: false,
    ...overrides,
  };
}

const ANCHORS: MagnusAnchorPoints = {
  releaseX: 0.56,
  releaseY: 2.16,
  releaseZ: -9.45,
  bounceX: 0.28,
  bounceZ: 5.2,
  targetZ: 9.91,
};

test('computeMagnusAcceleration is strictly orthogonal to both spin axis and velocity', () => {
  const v = new THREE.Vector3(0.4, -2.1, 39.0);
  const omega = new THREE.Vector3(-32, 65, 16);
  const acc = computeMagnusAcceleration(v, omega, new THREE.Vector3());

  assert.ok(acc.length() > 0, 'Magnus acceleration must be non-zero for spinning ball');
  assert.ok(Math.abs(acc.dot(v)) < 1e-6, 'a_M must be perpendicular to velocity v');
  assert.ok(Math.abs(acc.dot(omega)) < 1e-6, 'a_M must be perpendicular to spin axis omega');
});

test('Magnus outswinger curves more sharply late in flight than early in flight', () => {
  const d = makeDelivery({ swingAmount: 0.55, speedKph: 144 });
  const early = integrateMagnusOffsets(d, 0.35, 40, 14.65, new THREE.Vector3());
  const late = integrateMagnusOffsets(d, 1.0, 40, 14.65, new THREE.Vector3());

  assert.ok(late.x > 0, 'Positive swingAmount should curve toward +X');
  assert.ok(
    Math.abs(late.x) > Math.abs(early.x) * 4.0,
    `Expected late-swing quadratic acceleration (early=${early.x.toFixed(4)}, late=${late.x.toFixed(4)})`
  );
});

test('Inswing and outswing bend in opposite lateral directions', () => {
  const outS = makeDelivery({ kind: 'outswing', swingAmount: 0.5 });
  const inS = makeDelivery({ kind: 'inswing', swingAmount: -0.5 });

  const oVec = computeDeliverySpinVector(outS, new THREE.Vector3());
  const iVec = computeDeliverySpinVector(inS, new THREE.Vector3());
  assert.ok(oVec.y > 0 && iVec.y < 0);

  const oPos = sampleMagnusBallWorldPos(outS, 0.65, ANCHORS, new THREE.Vector3());
  const iPos = sampleMagnusBallWorldPos(inS, 0.65, ANCHORS, new THREE.Vector3());
  assert.ok(oPos.x > iPos.x + 0.15, 'Outswinger must deviate noticeably right of inswinger');
});

test('Spinner exhibits aerodynamic topspin dip and higher loop than fast bowler', () => {
  const fast = makeDelivery({ kind: 'fast', style: 'fast', speedKph: 145, swingAmount: 0.05 });
  const spin = makeDelivery({
    kind: 'leg_spin',
    style: 'spin',
    speedKph: 86,
    swingAmount: 0.22,
    spinTurn: -0.55,
  });

  const spinOmega = computeDeliverySpinVector(spin, new THREE.Vector3());
  assert.ok(spinOmega.x > 0, 'Looped spinner should impart positive topspin omega_x for dip');

  const fastMid = sampleMagnusBallWorldPos(fast, 0.4, ANCHORS, new THREE.Vector3());
  const spinMid = sampleMagnusBallWorldPos(spin, 0.4, ANCHORS, new THREE.Vector3());
  assert.ok(spinMid.y > fastMid.y + 0.25, 'Spinner must loop noticeably higher than express pace');
});

test('sampleMagnusBallWorldPos is continuous across the bounce boundary with zero NaN', () => {
  const bounceFrac = (ANCHORS.bounceZ - ANCHORS.releaseZ) / (ANCHORS.targetZ - ANCHORS.releaseZ);
  const deliveries = [
    makeDelivery({ kind: 'fast', speedKph: 155, swingAmount: 0 }),
    makeDelivery({ kind: 'outswing', speedKph: 138, swingAmount: 0.62 }),
    makeDelivery({ kind: 'inswing', speedKph: 136, swingAmount: -0.58 }),
    makeDelivery({ kind: 'googly', style: 'spin', speedKph: 78, swingAmount: -0.25, spinTurn: 0.68 }),
    makeDelivery({ kind: 'bouncer', speedKph: 148, lengthBand: 'short', bounceMult: 1.45 }),
  ];

  for (const d of deliveries) {
    const pre = sampleMagnusBallWorldPos(d, bounceFrac - 1e-4, ANCHORS, new THREE.Vector3());
    const post = sampleMagnusBallWorldPos(d, bounceFrac + 1e-4, ANCHORS, new THREE.Vector3());
    assert.ok(Number.isFinite(pre.x) && Number.isFinite(pre.y) && Number.isFinite(pre.z));
    assert.ok(Number.isFinite(post.x) && Number.isFinite(post.y) && Number.isFinite(post.z));
    assert.ok(Math.abs(pre.x - post.x) < 0.05, `X discontinuity at bounce for ${d.kind}: ${pre.x} vs ${post.x}`);
    assert.ok(Math.abs(pre.y - post.y) < 0.08, `Y discontinuity at bounce for ${d.kind}: ${pre.y} vs ${post.y}`);
  }
});
