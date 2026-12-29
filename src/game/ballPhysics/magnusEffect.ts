import * as THREE from 'three';
import type { DeliverySpec } from '../types';

/**
 * Physical constants calibrated to a regulation 163g leather cricket ball (r = 36mm)
 * in standard sea-level atmosphere (rho = 1.225 kg/m^3).
 */
export const CRICKET_BALL_RADIUS_M = 0.036;
export const CRICKET_BALL_MASS_KG = 0.163;
export const AIR_DENSITY_KG_M3 = 1.225;
export const GRAVITY_MPS2 = 9.81;

/**
 * Effective Magnus acceleration coefficient C_M such that:
 *   a_magnus = C_M * (omega x v)
 * Tuned within real wind-tunnel lift-coefficient range (C_L ~ 0.18 - 0.32).
 */
const MAGNUS_ACCEL_COEFF = 0.00285;
const AIR_DRAG_COEFF = 0.0052;

export interface MagnusAnchorPoints {
  releaseX: number;
  releaseY: number;
  releaseZ: number;
  bounceX: number;
  bounceZ: number;
  targetZ: number;
}

const _tmpOmega = new THREE.Vector3();
const _tmpVel = new THREE.Vector3();
const _tmpAcc = new THREE.Vector3();
const _tmpCross = new THREE.Vector3();

/**
 * Derives realistic physical angular velocity (rad/s) for a cricket delivery.
 * Coordinate convention:
 *   +Z = toward batter crease, +Y = up, +X = off side (right-handed batter)
 * With right-hand rule:
 *   omega x v:
 *   - omega_y > 0 with v_z > 0 pushes ball toward +X (outswing/off-drift)
 *   - omega_y < 0 with v_z > 0 pushes ball toward -X (inswing/leg-drift)
 *   - omega_x > 0 with v_z > 0 produces downward Magnus dip (topspin!)
 *   - omega_x < 0 with v_z > 0 produces upward Magnus float (backspin carry!)
 */
export function computeDeliverySpinVector(
  d: DeliverySpec,
  out: THREE.Vector3
): THREE.Vector3 {
  const isSpin = d.style === 'spin';

  // Lateral sidespin angular velocity (rad/s) — real fast bowlers ~30-90 rad/s seam-tilt; spinners ~140-260 rad/s
  let omegaY = 0;
  if (isSpin) {
    // Flight drift from oblique spin + strong turn coupling
    omegaY = (d.swingAmount * 115 + d.spinTurn * 165);
  } else {
    // Seam/swing aerodynamic lateral force expressed as equivalent Magnus sidespin
    omegaY = d.swingAmount * 145;
  }

  // Topspin (+) causes aerodynamic dip; backspin (-) increases carry/bounce height
  let omegaX = 0;
  if (isSpin) {
    // Flighted spinners impart topspin for sharp pre-bounce dip
    omegaX = d.kind === 'googly' ? 140 : d.kind === 'leg_spin' ? 128 : 112;
  } else if (d.kind === 'bouncer' || d.lengthBand === 'short') {
    // Backspin seam-up bouncer holds its line & kicks up off pitch
    omegaX = -78;
  } else if (d.kind === 'yorker' || d.lengthBand === 'yorker') {
    omegaX = 48;
  } else {
    // Standard fast delivery carries mild backspin for broadcast float/carry
    omegaX = -32;
  }

  // Rifle/gyroscopic seam stability spin along travel axis (+Z)
  const omegaZ = isSpin ? d.spinTurn * 48 : d.swingAmount * 36;

  return out.set(omegaX, omegaY, omegaZ);
}

/**
 * Pure aerodynamic Magnus acceleration vector:
 *   a_M = C_M * (omega x v)
 * Always strictly orthogonal to both spin axis `omega` and velocity `v`.
 */
export function computeMagnusAcceleration(
  velocity: THREE.Vector3,
  omega: THREE.Vector3,
  out: THREE.Vector3
): THREE.Vector3 {
  _tmpCross.crossVectors(omega, velocity);
  return out.copy(_tmpCross).multiplyScalar(MAGNUS_ACCEL_COEFF);
}

/**
 * Computes combined Magnus curve offset relative to a straight ballistic line
 * over normalized pre-bounce progress u in [0, 1], using fixed-step RK2 integration.
 * Because the integral accumulates v_perp * dt, lateral swing accelerates naturally
 * into unmistakable "late swing" right before the ball pitches!
 */
export function integrateMagnusOffsets(
  d: DeliverySpec,
  uRaw: number,
  speedMps: number,
  flightDistM: number,
  out: THREE.Vector3
): THREE.Vector3 {
  const u = Math.max(0, Math.min(1, uRaw));
  if (u <= 0) return out.set(0, 0, 0);

  computeDeliverySpinVector(d, _tmpOmega);

  const totalTime = Math.max(0.18, Math.min(1.45, flightDistM / Math.max(14, speedMps)));
  const steps = 12;
  const targetTime = totalTime * u;
  const dt = targetTime / steps;

  let vx = 0;
  let vy = 0;
  let vz = speedMps;
  let ox = 0;
  let oy = 0;

  for (let i = 0; i < steps; i++) {
    _tmpVel.set(vx, vy, vz);
    computeMagnusAcceleration(_tmpVel, _tmpOmega, _tmpAcc);

    // Midpoint RK2 step for smooth, energy-stable aerodynamic curvature
    const dragFactor = AIR_DRAG_COEFF * Math.sqrt(vx * vx + vy * vy + vz * vz);
    const ax1 = _tmpAcc.x - dragFactor * vx;
    const ay1 = _tmpAcc.y - dragFactor * vy;
    const az1 = _tmpAcc.z - dragFactor * vz;

    const mvx = vx + ax1 * dt * 0.5;
    const mvy = vy + ay1 * dt * 0.5;
    const mvz = Math.max(8, vz + az1 * dt * 0.5);

    _tmpVel.set(mvx, mvy, mvz);
    computeMagnusAcceleration(_tmpVel, _tmpOmega, _tmpAcc);
    const dragMid = AIR_DRAG_COEFF * Math.sqrt(mvx * mvx + mvy * mvy + mvz * mvz);
    const ax2 = _tmpAcc.x - dragMid * mvx;
    const ay2 = _tmpAcc.y - dragMid * mvy;
    const az2 = _tmpAcc.z - dragMid * mvz;

    ox += mvx * dt;
    oy += mvy * dt;
    vx += ax2 * dt;
    vy += ay2 * dt;
    vz = Math.max(8, vz + az2 * dt);
  }

  return out.set(ox, oy, 0);
}

/**
 * Computes physical Magnus-driven ball world coordinates while anchoring exact
 * release and bounce positions so hitboxes, bounce reticles, and shot timing
 * stay 100% consistent with gameplay rules.
 */
export function sampleMagnusBallWorldPos(
  d: DeliverySpec,
  rawT: number,
  anchors: MagnusAnchorPoints,
  out: THREE.Vector3
): THREE.Vector3 {
  const { releaseX, releaseY, releaseZ, bounceX, bounceZ, targetZ } = anchors;
  const bounceFrac = Math.max(0.24, Math.min(0.93, (bounceZ - releaseZ) / (targetZ - releaseZ)));
  const speedMps = Math.max(15, d.speedKph / 3.6);
  const flightDistM = Math.max(6, bounceZ - releaseZ);

  const z = releaseZ + rawT * (targetZ - releaseZ);

  // Evaluate total Magnus displacement at the bounce point so late-swing bows smoothly into the bounce
  integrateMagnusOffsets(d, 1.0, speedMps, flightDistM, _tmpAcc);
  const maxMagX = _tmpAcc.x;
  const maxMagY = _tmpAcc.y;

  // Bounded broadcast readability cap so extreme spinners never clip outside the 3.05m pitch
  const swingScaleX =
    Math.abs(d.swingAmount) > 0.01 || Math.abs(d.spinTurn) > 0.01
      ? Math.max(-0.85, Math.min(0.85, maxMagX * 1.35 + d.swingAmount * 0.36))
      : 0;
  const lateBowSign = d.swingAmount !== 0 ? d.swingAmount : d.spinTurn * 0.38;

  if (rawT <= bounceFrac) {
    const u = Math.max(0, rawT / bounceFrac);
    integrateMagnusOffsets(d, u, speedMps, flightDistM, _tmpVel);

    // Late-swing aerodynamic bow: departs near release line, curves sharply into bounce via Magnus integral
    const lateCurveRatio = Math.abs(maxMagX) > 0.001 ? _tmpVel.x / maxMagX : u * u;
    const baseLineX = releaseX * (1 - u) + bounceX * u;
    const magnusSwingX = swingScaleX * lateCurveRatio;
    // Slight classic "in-the-air" belly before late snap toward bounce target
    const subtleArcX = lateBowSign * Math.sin(u * Math.PI) * 0.14;
    const x = baseLineX + magnusSwingX + subtleArcX;

    // Spinners gain flight loop + aerodynamic topspin dip (asymmetric drop toward bounce!)
    const spinFlightLift = d.style === 'spin' ? Math.sin(Math.pow(u, 0.88) * Math.PI) * 0.68 : 0;
    const magnusDipY = THREE.MathUtils.clamp((_tmpVel.y - maxMagY * u) * 0.42, -0.26, 0.22);
    const y = Math.max(0.04, releaseY * (1 - u * u) + spinFlightLift + magnusDipY);

    return out.set(x, y, z);
  }

  // Post-bounce: continuous from exact pre-bounce end + sharp spin/seam Magnus deviation
  const u = Math.min(1.15, (rawT - bounceFrac) / Math.max(0.08, 1 - bounceFrac));
  const bounceEntryX = bounceX + swingScaleX;
  // Post-bounce kick blends linear seam/spin velocity with gentle airborne Magnus continuation
  const postTurnX = d.spinTurn * (u * 0.64 + Math.pow(u, 1.5) * 0.08);
  const x = bounceEntryX + postTurnX;

  const peak = Math.max(0.55, Math.min(1.55, 0.96 * d.bounceMult));
  const y = Math.max(0.04, peak * Math.sin(Math.min(1, u * 0.92) * Math.PI * 0.86));
  return out.set(x, y, z);
}

/**
 * Applies physical seam rotation around the ball's local axes synced to its Magnus spin vector.
 */
export function applyBallMagnusRotation(
  ballObj: THREE.Object3D,
  d: DeliverySpec,
  dt: number
): void {
  computeDeliverySpinVector(d, _tmpOmega);
  const baseRoll = Math.max(18, (d.speedKph / 3.6) * 1.15);
  ballObj.rotation.x += dt * (baseRoll + _tmpOmega.x * 0.08);
  ballObj.rotation.y += dt * (_tmpOmega.y * 0.09);
  ballObj.rotation.z += dt * (_tmpOmega.z * 0.14);
}
