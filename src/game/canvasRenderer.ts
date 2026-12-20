import { getCachedBowlerSprites, selectBowlerFrame } from './bowlerSprites';
import { FIELD_PRESETS, getStadium } from './data';
import type {
  DeliverySpec,
  FieldPresetId,
  Handedness,
  InningsRole,
  ShotOutcome,
  ShotZone,
  StadiumId,
  TeamDef,
} from './types';

export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  color: string;
}

export interface StumpDebris {
  x: number;
  y: number;
  vx: number;
  vy: number;
  rot: number;
  vrot: number;
  w: number;
  h: number;
  color: string;
}

export interface RenderState {
  stadiumId: StadiumId;
  playerTeam: TeamDef;
  opponentTeam: TeamDef;
  role: InningsRole;
  handedness: Handedness;
  fieldPreset: FieldPresetId;
  showBounceRing: boolean;
  phase:
    | 'ready'
    | 'runup'
    | 'flight'
    | 'result'
    | 'bowling_side'
    | 'bowling_target'
    | 'bowling_release';
  phaseProgress: number; // 0..1
  delivery: DeliverySpec | null;
  outcome: ShotOutcome | null;
  activeShotZone: ShotZone | null;
  activeLofted: boolean;
  swingAnimProgress: number; // 0..1
  umpireSignal: 'idle' | 'four' | 'six' | 'out' | 'wide';
  umpireAnim: number;
  shake: number;
  flashAlpha: number;
  particles: Particle[];
  stumpDebris: StumpDebris[];
  stumpsBroken: boolean;
  bowlingSide: 'over' | 'around';
  targetX: number;
  targetZ: number;
  hoverX: number | null;
  hoverZ: number | null;
  nowMs: number;
}

export interface PitchGeom {
  w: number;
  h: number;
  topY: number;
  botY: number;
  topHalfW: number;
  botHalfW: number;
  cx: number;
}

export function getPitchGeom(w: number, h: number): PitchGeom {
  const cx = w * 0.5;
  const topY = h * 0.34;
  const botY = h * 0.98;
  const topHalfW = Math.min(w * 0.095, 102);
  const botHalfW = Math.min(w * 0.40, 380);
  return { w, h, topY, botY, topHalfW, botHalfW, cx };
}

export function projectPitch(
  g: PitchGeom,
  x: number,
  z: number,
  y = 0
): { px: number; py: number; scale: number } {
  const persp = Math.pow(Math.max(0, Math.min(1.4, z)), 1.72);
  const pyGround = g.topY + (g.botY - g.topY) * persp;
  const halfW = g.topHalfW + (g.botHalfW - g.topHalfW) * persp;
  const px = g.cx + x * halfW;
  const scale = 0.30 + persp * 1.18;
  const py = pyGround - y * (g.h * 0.34) * scale;
  return { px, py, scale };
}

export function screenToPitch(
  g: PitchGeom,
  sx: number,
  sy: number
): { x: number; z: number } | null {
  if (sy < g.topY - 12 || sy > g.botY + 20) return null;
  const persp = Math.max(0.05, Math.min(1.02, (sy - g.topY) / (g.botY - g.topY)));
  const z = Math.pow(persp, 1 / 1.72);
  const halfW = g.topHalfW + (g.botHalfW - g.topHalfW) * persp;
  const x = (sx - g.cx) / halfW;
  if (Math.abs(x) > 1.25) return null;
  return {
    x: Math.max(-0.92, Math.min(0.92, x)),
    z: Math.max(0.35, Math.min(0.95, z)),
  };
}

/**
 * Shared exact ball trajectory math used by BOTH the ball renderer AND Hawkeye tracking ribbon!
 */
function sampleFlightBallPos(
  g: PitchGeom,
  d: DeliverySpec,
  role: InningsRole,
  rawT: number
): { px: number; py: number; gx: number; gy: number; scale: number; x: number; z: number; y: number } {
  const startX = d.side === 'over' ? 0.28 : -0.28;
  const z = role === 'bowling' ? Math.max(0.08, 1 - rawT * 0.92) : Math.max(0.14, 0.14 + rawT * 0.92);
  let x = startX * (1 - rawT) + d.bounceX * rawT;
  let y = 0;

  if (role === 'bowling') {
    const bounceZ = Math.max(0.28, Math.min(0.88, 1 - (1 - d.bounceZ) * 0.92));
    const bounceFrac = Math.max(0.35, Math.min(0.86, 1 - bounceZ));
    if (rawT <= bounceFrac) {
      const u = rawT / bounceFrac;
      x = startX * (1 - u) + d.bounceX * u + d.swingAmount * Math.sin(u * Math.PI * 0.7) * 0.35;
      y = 0.48 * (1 - u * u);
    } else {
      const u = Math.min(1, (rawT - bounceFrac) / Math.max(0.12, 1 - bounceFrac));
      x = d.bounceX + d.swingAmount * 0.3 + d.spinTurn * u * 0.38;
      y = Math.max(0.06, 0.32 * d.bounceMult * Math.sin(u * Math.PI * 0.85));
    }
  } else if (z <= d.bounceZ) {
    const u = Math.max(0, (z - 0.14) / Math.max(0.12, d.bounceZ - 0.14));
    x = startX * (1 - u) + d.bounceX * u + d.swingAmount * Math.sin(u * Math.PI * 0.65) * 0.45;
    y = 0.76 * (1 - u * u);
  } else {
    const u = (z - d.bounceZ) / Math.max(0.08, 1 - d.bounceZ);
    x = d.bounceX + d.swingAmount * 0.45 + d.spinTurn * u * 0.46;
    const peak = 0.38 * d.bounceMult;
    y = Math.max(0.04, peak * Math.sin(Math.min(1, u) * Math.PI * 0.85));
  }

  const groundP = projectPitch(g, x, z, 0);
  const ballP = projectPitch(g, x, z, y);
  return { px: ballP.px, py: ballP.py, gx: groundP.px, gy: groundP.py, scale: ballP.scale, x, z, y };
}

/**
 * Computes exact struck ball 3D-projected outfield target position & start origin for both Batting POV and Bowling POV.
 */
function computeShotEndpoint(
  g: PitchGeom,
  o: ShotOutcome,
  role: InningsRole,
  delivery: DeliverySpec | null
): { endX: number; endY: number; startX: number; startY: number; liftPeak: number; groundEndY: number } {
  const rad = (o.radarAngle * Math.PI) / 180;

  if (role === 'bowling') {
    // Ball is hit FROM the far-end batsman (z = 0.08) OUT into the field / past the bowler!
    const farImpactX = delivery ? delivery.bounceX * 0.5 : 0;
    const startP = projectPitch(g, farImpactX, 0.08, 0.25);
    const horizReach = (o.isSix ? 0.44 : o.isFour ? 0.40 : Math.max(0.18, o.radarDistFrac * 0.34)) * g.w;
    const forwardPush = Math.cos(rad); // +1 = straight back past bowler toward bottom camera
    const endX = Math.max(g.w * 0.06, Math.min(g.w * 0.94, g.cx + Math.sin(rad) * horizReach));
    const travelDist = o.isSix ? g.h * 0.55 : o.isFour ? g.h * 0.48 : g.h * (0.18 + o.radarDistFrac * 0.3);
    const groundEndY = Math.max(g.topY - 12, Math.min(g.h * 0.95, startP.py + forwardPush * travelDist));
    const endY = o.isSix ? Math.max(g.h * 0.16, groundEndY - 80) : groundEndY;
    const liftPeak = o.loftHeight * (o.isSix ? 210 : o.dismissal === 'CAUGHT' ? 140 : 70);
    return { endX, endY, groundEndY, startX: startP.px, startY: startP.py, liftPeak };
  }

  // Batting POV: impact happens near near-end crease (`z = 0.92`, offset slightly toward the delivery line)
  const impactX = delivery ? Math.max(-0.55, Math.min(0.55, delivery.bounceX * 0.55)) : 0;
  const startP = projectPitch(g, impactX, 0.92, 0.28);
  const startX = startP.px;
  const startY = startP.py;

  const horizReach = (o.isSix ? 0.45 : o.isFour ? 0.41 : Math.max(0.16, o.radarDistFrac * 0.35)) * g.w;
  const endX = Math.max(g.w * 0.06, Math.min(g.w * 0.94, g.cx + Math.sin(rad) * horizReach));

  // Forward shots fly deep toward topY/boundary rope; behind-square shots sweep laterally rather than snapping forward
  const forwardCos = Math.cos(rad);
  const ropeY = g.topY + 12 + (1 - Math.abs(forwardCos)) * 18;
  const groundEndY = o.isSix
    ? g.topY - 22
    : o.isFour
      ? ropeY
      : Math.max(
          g.topY + 18,
          Math.min(g.botY - 90, g.botY - 95 - (forwardCos * 0.5 + 0.5) * (g.botY - g.topY - 125) * Math.min(1, o.radarDistFrac * 1.15))
        );
  const endY = o.isSix ? Math.max(g.h * 0.14, g.topY - 110) : groundEndY;
  const liftPeak = o.loftHeight * (o.isSix ? 245 : o.dismissal === 'CAUGHT' ? 165 : 78);
  return { endX, endY, groundEndY, startX, startY, liftPeak };
}

export function renderFrame(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  bgImage: HTMLImageElement | null,
  state: RenderState
) {
  const stadium = getStadium(state.stadiumId);
  const g = getPitchGeom(w, h);
  const isFieldingChase =
    state.phase === 'result' && Boolean(state.outcome && state.outcome.distanceM > 4);

  ctx.save();

  // Dynamic VR lens zoom + directional shot-follow camera pan after contact
  let zoom = 1.0;
  let panX = 0;
  let panY = 0;
  if (isFieldingChase && state.outcome) {
    const ep = computeShotEndpoint(g, state.outcome, state.role, state.delivery);
    const chaseEase = Math.min(1, Math.pow(Math.max(0.02, state.phaseProgress) * 2.2, 0.72));
    panX = Math.max(-w * 0.32, Math.min(w * 0.32, (g.cx - ep.endX) * 0.58 * chaseEase));
    panY =
      state.role === 'batting'
        ? Math.max(-h * 0.05, Math.min(h * 0.14, (h * 0.35 - ep.groundEndY) * 0.22 * chaseEase))
        : 0;
    zoom = 1.0 + 0.12 * chaseEase;
  } else if (state.role === 'batting') {
    if (state.phase === 'runup') zoom = 1.0 + state.phaseProgress * 0.025;
    else if (state.phase === 'flight') zoom = 1.025 + Math.pow(state.phaseProgress, 1.4) * 0.065;
  }

  if (zoom > 1.001 || Math.abs(panX) > 0.5 || Math.abs(panY) > 0.5) {
    ctx.translate(w * 0.5 + panX, h * 0.46 + panY);
    ctx.scale(zoom, zoom);
    ctx.translate(-w * 0.5, -h * 0.46);
  }

  if (state.shake > 0.2) {
    ctx.translate(
      (Math.random() - 0.5) * state.shake * 2,
      (Math.random() - 0.5) * state.shake * 2
    );
  }

  // 1. Oversized Stadium Background Photography (bleeds past edges so directional pan never exposes black bars)
  const bleedW = w * 1.48;
  const bleedH = h * 1.32;
  const bleedX = -w * 0.24;
  const bleedY = -h * 0.16;

  if (bgImage && bgImage.complete && bgImage.naturalWidth > 0) {
    const ir = bgImage.naturalWidth / bgImage.naturalHeight;
    const cr = bleedW / bleedH;
    let dw = bleedW;
    let dh = bleedH;
    let dx = bleedX;
    let dy = bleedY;
    if (cr > ir) {
      dh = bleedW / ir;
      dy = bleedY + (bleedH - dh) * 0.42;
    } else {
      dw = bleedH * ir;
      dx = bleedX + (bleedW - dw) * 0.5;
    }
    ctx.drawImage(bgImage, dx, dy, dw, dh);
  } else {
    const fallbackGrad = ctx.createLinearGradient(0, bleedY, 0, bleedY + bleedH);
    fallbackGrad.addColorStop(0, '#0B1324');
    fallbackGrad.addColorStop(0.45, '#112536');
    fallbackGrad.addColorStop(1, '#0F3824');
    ctx.fillStyle = fallbackGrad;
    ctx.fillRect(bleedX, bleedY, bleedW, bleedH);
  }

  const topScrim = ctx.createLinearGradient(0, bleedY, 0, bleedY + bleedH);
  topScrim.addColorStop(0, 'rgba(6, 12, 24, 0.48)');
  topScrim.addColorStop(0.36, 'rgba(6, 12, 24, 0.14)');
  topScrim.addColorStop(0.44, stadium.outfieldTint);
  topScrim.addColorStop(1, 'rgba(6, 14, 20, 0.48)');
  ctx.fillStyle = topScrim;
  ctx.fillRect(bleedX, bleedY, bleedW, bleedH);

  // 2. Foreground mowed grass outfield
  const outfieldGrad = ctx.createLinearGradient(0, g.topY - 22, 0, h * 1.25);
  outfieldGrad.addColorStop(0, 'rgba(18, 66, 36, 0.0)');
  outfieldGrad.addColorStop(0.14, 'rgba(18, 68, 34, 0.52)');
  outfieldGrad.addColorStop(1, 'rgba(10, 42, 24, 0.92)');
  ctx.fillStyle = outfieldGrad;
  ctx.fillRect(bleedX, g.topY - 22, bleedW, h * 1.25 - (g.topY - 22));

  // Mowed stripes
  ctx.save();
  ctx.globalAlpha = 0.085;
  for (let i = -8; i <= 8; i++) {
    if (i % 2 === 0) continue;
    ctx.beginPath();
    ctx.moveTo(g.cx + i * 28, g.topY);
    ctx.lineTo(g.cx + (i + 1) * 28, g.topY);
    ctx.lineTo(g.cx + (i + 1) * 210, h * 1.2);
    ctx.lineTo(g.cx + i * 210, h * 1.2);
    ctx.closePath();
    ctx.fillStyle = '#D9F99D';
    ctx.fill();
  }
  ctx.restore();

  // 3. Illuminated Stadium Boundary Rope (pulses on FOUR / SIX!)
  drawBoundaryRope(ctx, g, state);

  // 4. Perspective 22-Yard Cricket Pitch
  drawPitch(ctx, g, stadium.pitchBase, stadium.pitchShade);

  // 5. Sightscreen backdrop
  drawSightscreen(ctx, g);

  // 6. Interactive Bowling Target Grid (bowling mode only)
  if (
    state.role === 'bowling' &&
    (state.phase === 'bowling_target' ||
      state.phase === 'bowling_side' ||
      state.phase === 'bowling_release')
  ) {
    drawBowlingTargetGrid(ctx, g, state);
  }

  // 7. Far-End Stumps
  drawStumps(ctx, g, 0.03, false, []);

  // 8. 2D Animated Umpire (idle / signaling sprites!)
  drawUmpire(ctx, g, state);

  // 9. Pitch Bounce Ring + Hawkeye Ground Prediction Line
  if (
    state.showBounceRing &&
    state.delivery &&
    (state.phase === 'flight' || state.phase === 'runup') &&
    state.role === 'batting'
  ) {
    drawBounceRing(
      ctx,
      g,
      state.delivery,
      state.phase === 'flight' ? state.phaseProgress : 0,
      state.nowMs
    );
  }

  // 10. All 2D Animated Outfield Fielders (ready → sprint chase → heroic dive!)
  drawFielders(ctx, g, state);

  // 11. Realistic 2D Bowler (batting POV) OR Realistic 2D Front Batter (bowling POV)
  if (state.role === 'batting') {
    drawRealisticBowler(ctx, g, state);
  } else {
    drawBowlerPovBatsman(ctx, g, state);
  }

  // 12. Hawkeye Speed-Tracking Ribbon + Fast Ball Depth Streaks
  if (state.delivery && state.phase === 'flight') {
    drawHawkeyeTrail(ctx, g, state.delivery, state.role, state.phaseProgress);
    if (state.delivery.speedKph >= 124 && state.role === 'batting') {
      drawSpeedStreaks(ctx, w, h, state.phaseProgress, state.delivery.speedKph);
    }
  }

  // 13. Cricket Ball + Outfield Fielding Return Throw
  drawBall(ctx, g, state);

  // 14. Near-end stumps shatter particles
  if (state.stumpsBroken || state.role === 'bowling') {
    drawStumps(ctx, g, 0.99, state.stumpsBroken, state.stumpDebris);
  }

  // 15. First-Person Willow Bat Swing Slash Arc
  if (state.role === 'batting' && state.swingAnimProgress > 0 && state.swingAnimProgress < 1) {
    drawFirstPersonBatSlash(ctx, w, h, state);
  }

  // 16. Floating Hawkeye Pitch Bounce Readout on Flight/Result
  if (state.delivery && (state.phase === 'flight' || state.phase === 'result')) {
    drawHawkeyeBadge(ctx, g, state.delivery, state.outcome);
  }

  // 17. Impact & Turf Particles
  for (const p of state.particles) {
    ctx.save();
    ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // 18. Sweet-spot / Boundary Flash
  if (state.flashAlpha > 0.01) {
    ctx.fillStyle =
      state.umpireSignal === 'six'
        ? `rgba(255, 194, 15, ${state.flashAlpha * 0.22})`
        : `rgba(120, 255, 6, ${state.flashAlpha * 0.22})`;
    ctx.fillRect(0, 0, w, h);
  }

  ctx.restore();
}

function drawBoundaryRope(ctx: CanvasRenderingContext2D, g: PitchGeom, state: RenderState) {
  const isFour = state.phase === 'result' && state.outcome?.isFour;
  const isSix = state.phase === 'result' && state.outcome?.isSix;
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(g.cx, g.topY + 12, g.w * 0.48, 22, 0, Math.PI, Math.PI * 2);
  ctx.lineWidth = isFour || isSix ? 4 : 2;
  ctx.strokeStyle = isSix
    ? '#FFC20F'
    : isFour
      ? '#78FF06'
      : 'rgba(255, 255, 255, 0.34)';
  if (isFour || isSix) {
    ctx.shadowColor = isSix ? '#FFC20F' : '#78FF06';
    ctx.shadowBlur = 18;
  }
  ctx.stroke();
  ctx.restore();
}

function drawSightscreen(ctx: CanvasRenderingContext2D, g: PitchGeom) {
  const sw = Math.min(g.w * 0.22, 220);
  const sh = Math.min(g.h * 0.09, 64);
  const sx = g.cx - sw * 0.5;
  const sy = g.topY - sh + 2;

  ctx.save();
  ctx.fillStyle = 'rgba(241, 245, 249, 0.24)';
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.38)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(sx, sy, sw, sh, 4);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

function drawPitch(ctx: CanvasRenderingContext2D, g: PitchGeom, baseColor: string, shadeColor: string) {
  const tl = projectPitch(g, -0.82, 0.0);
  const tr = projectPitch(g, 0.82, 0.0);
  const br = projectPitch(g, 0.82, 1.08);
  const bl = projectPitch(g, -0.82, 1.08);

  ctx.beginPath();
  ctx.moveTo(tl.px - 4, tl.py);
  ctx.lineTo(tr.px + 4, tr.py);
  ctx.lineTo(br.px + 12, br.py);
  ctx.lineTo(bl.px - 12, bl.py);
  ctx.closePath();
  ctx.fillStyle = 'rgba(0,0,0,0.22)';
  ctx.fill();

  const pg = ctx.createLinearGradient(0, tl.py, 0, bl.py);
  pg.addColorStop(0, shadeColor);
  pg.addColorStop(0.55, baseColor);
  pg.addColorStop(1, shadeColor);
  ctx.beginPath();
  ctx.moveTo(tl.px, tl.py);
  ctx.lineTo(tr.px, tr.py);
  ctx.lineTo(br.px, br.py);
  ctx.lineTo(bl.px, bl.py);
  ctx.closePath();
  ctx.fillStyle = pg;
  ctx.fill();

  ctx.save();
  ctx.globalAlpha = 0.14;
  ctx.fillStyle = '#3B2F1F';
  const wear1 = projectPitch(g, -0.18, 0.80);
  const wear2 = projectPitch(g, 0.20, 0.14);
  ctx.beginPath();
  ctx.ellipse(wear1.px, wear1.py, 32 * wear1.scale, 10 * wear1.scale, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(wear2.px, wear2.py, 18 * wear2.scale, 6 * wear2.scale, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  const goodStart = projectPitch(g, -0.82, 0.52);
  const goodEnd = projectPitch(g, 0.82, 0.52);
  const fullStart = projectPitch(g, -0.82, 0.74);
  const fullEnd = projectPitch(g, 0.82, 0.74);
  ctx.save();
  ctx.strokeStyle = 'rgba(255,255,255,0.18)';
  ctx.setLineDash([6, 8]);
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(goodStart.px, goodStart.py);
  ctx.lineTo(goodEnd.px, goodEnd.py);
  ctx.moveTo(fullStart.px, fullStart.py);
  ctx.lineTo(fullEnd.px, fullEnd.py);
  ctx.stroke();
  ctx.restore();

  ctx.strokeStyle = 'rgba(255,255,255,0.88)';
  ctx.lineWidth = 2;
  const fL = projectPitch(g, -0.70, 0.08);
  const fR = projectPitch(g, 0.70, 0.08);
  ctx.beginPath();
  ctx.moveTo(fL.px, fL.py);
  ctx.lineTo(fR.px, fR.py);
  ctx.stroke();

  const nL = projectPitch(g, -0.82, 0.90);
  const nR = projectPitch(g, 0.82, 0.90);
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.moveTo(nL.px, nL.py);
  ctx.lineTo(nR.px, nR.py);
  ctx.stroke();

  const rL1 = projectPitch(g, -0.58, 0.90);
  const rL2 = projectPitch(g, -0.58, 1.05);
  const rR1 = projectPitch(g, 0.58, 0.90);
  const rR2 = projectPitch(g, 0.58, 1.05);
  ctx.beginPath();
  ctx.moveTo(rL1.px, rL1.py);
  ctx.lineTo(rL2.px, rL2.py);
  ctx.moveTo(rR1.px, rR1.py);
  ctx.lineTo(rR2.px, rR2.py);
  ctx.stroke();

  const wL1 = projectPitch(g, -0.70, 0.86);
  const wL2 = projectPitch(g, -0.70, 1.02);
  const wR1 = projectPitch(g, 0.70, 0.86);
  const wR2 = projectPitch(g, 0.70, 1.02);
  ctx.lineWidth = 1.6;
  ctx.strokeStyle = 'rgba(255,255,255,0.6)';
  ctx.beginPath();
  ctx.moveTo(wL1.px, wL1.py);
  ctx.lineTo(wL2.px, wL2.py);
  ctx.moveTo(wR1.px, wR1.py);
  ctx.lineTo(wR2.px, wR2.py);
  ctx.stroke();
}

function drawBowlingTargetGrid(ctx: CanvasRenderingContext2D, g: PitchGeom, state: RenderState) {
  const zones: { z0: number; z1: number; label: string; color: string }[] = [
    { z0: 0.35, z1: 0.52, label: 'SHORT', color: 'rgba(255, 87, 34, 0.14)' },
    { z0: 0.52, z1: 0.74, label: 'GOOD', color: 'rgba(120, 255, 6, 0.12)' },
    { z0: 0.74, z1: 0.88, label: 'FULL', color: 'rgba(56, 189, 248, 0.14)' },
    { z0: 0.88, z1: 0.97, label: 'YORKER', color: 'rgba(255, 194, 15, 0.18)' },
  ];

  for (const zn of zones) {
    const a = projectPitch(g, -0.72, zn.z0);
    const b = projectPitch(g, 0.72, zn.z0);
    const c = projectPitch(g, 0.72, zn.z1);
    const d = projectPitch(g, -0.72, zn.z1);
    ctx.beginPath();
    ctx.moveTo(a.px, a.py);
    ctx.lineTo(b.px, b.py);
    ctx.lineTo(c.px, c.py);
    ctx.lineTo(d.px, d.py);
    ctx.closePath();
    ctx.fillStyle = zn.color;
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = 'rgba(255,255,255,0.68)';
    ctx.font = '700 10px "JetBrains Mono", monospace';
    ctx.textAlign = 'right';
    ctx.fillText(zn.label, a.px - 8, (a.py + d.py) * 0.5 + 3);
  }

  if (state.hoverX !== null && state.hoverZ !== null && state.phase === 'bowling_target') {
    const hp = projectPitch(g, state.hoverX, state.hoverZ);
    ctx.strokeStyle = 'rgba(255,255,255,0.45)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.ellipse(hp.px, hp.py, 18 * hp.scale, 7 * hp.scale, 0, 0, Math.PI * 2);
    ctx.stroke();
  }

  const tp = projectPitch(g, state.targetX, state.targetZ);
  const pulse = 1 + Math.sin(state.nowMs * 0.008) * 0.14;
  ctx.save();
  ctx.strokeStyle = '#78FF06';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.ellipse(tp.px, tp.py, 22 * tp.scale * pulse, 8 * tp.scale * pulse, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = '#78FF06';
  ctx.beginPath();
  ctx.ellipse(tp.px, tp.py, 5 * tp.scale, 2.5 * tp.scale, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawBounceRing(
  ctx: CanvasRenderingContext2D,
  g: PitchGeom,
  delivery: DeliverySpec,
  progress: number,
  nowMs: number
) {
  const pos = projectPitch(g, delivery.bounceX, delivery.bounceZ);
  const distToBounce = Math.max(0, 1 - progress / Math.max(0.4, delivery.bounceZ));
  const ringScale = 0.62 + distToBounce * 1.25;
  const rx = 26 * pos.scale * ringScale;
  const ry = 9.5 * pos.scale * ringScale;

  ctx.save();
  ctx.strokeStyle = delivery.color;
  ctx.lineWidth = 2.8;
  ctx.globalAlpha = 0.94;
  ctx.shadowColor = delivery.color;
  ctx.shadowBlur = 10;
  ctx.beginPath();
  ctx.ellipse(pos.px, pos.py, rx, ry, 0, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = delivery.color;
  ctx.globalAlpha = 0.28 + Math.sin(nowMs * 0.012) * 0.09;
  ctx.beginPath();
  ctx.ellipse(pos.px, pos.py, 11 * pos.scale, 4 * pos.scale, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/**
 * Draws the smooth Hawkeye ball-speed tracking ribbon following the exact delivery arc!
 */
function drawHawkeyeTrail(
  ctx: CanvasRenderingContext2D,
  g: PitchGeom,
  d: DeliverySpec,
  role: InningsRole,
  progress: number
) {
  const steps = 18;
  const pts: { px: number; py: number; scale: number }[] = [];
  const startT = Math.max(0, progress - 0.52);
  for (let i = 0; i <= steps; i++) {
    const t = startT + ((progress - startT) * i) / steps;
    pts.push(sampleFlightBallPos(g, d, role, t));
  }
  if (pts.length < 2) return;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const alpha = (i / pts.length) * 0.72;
    ctx.strokeStyle = d.color;
    ctx.globalAlpha = alpha;
    ctx.lineWidth = Math.max(1.5, 11 * b.scale * (i / pts.length));
    ctx.beginPath();
    ctx.moveTo(a.px, a.py);
    ctx.lineTo(b.px, b.py);
    ctx.stroke();
  }
  ctx.restore();
}

function drawSpeedStreaks(ctx: CanvasRenderingContext2D, w: number, h: number, prog: number, speedKph: number) {
  const intensity = Math.min(1, (speedKph - 120) / 30) * (0.28 + prog * 0.65);
  ctx.save();
  ctx.strokeStyle = `rgba(255, 255, 255, ${intensity * 0.42})`;
  ctx.lineWidth = 1.8;
  for (let i = 0; i < 10; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const x1 = w * 0.5 + side * (w * 0.22 + (i * 41) % (w * 0.24));
    const y1 = h * (0.26 + ((i * 0.13 + prog * 0.9) % 0.6));
    const len = 42 + prog * 64;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x1 + side * len * 0.65, y1 + len * 0.55);
    ctx.stroke();
  }
  ctx.restore();
}

function drawHawkeyeBadge(ctx: CanvasRenderingContext2D, g: PitchGeom, d: DeliverySpec, outcome: ShotOutcome | null) {
  const bp = projectPitch(g, d.bounceX, d.bounceZ);
  const bx = Math.max(85, Math.min(g.w - 85, bp.px + 42));
  const by = Math.max(g.topY + 20, Math.min(g.botY - 60, bp.py - 12));
  const move = Math.abs(d.spinTurn) > 0.08 ? 'TURN' : Math.abs(d.swingAmount) > 0.08 ? 'SWING' : 'SEAM';
  const text = outcome && outcome.exitSpeedKph > 0
    ? `${d.speedKph} → ${outcome.exitSpeedKph} KPH`
    : `${d.speedKph} KPH · ${move}`;

  ctx.save();
  ctx.font = '700 10px "JetBrains Mono", monospace';
  const tw = ctx.measureText(text).width;
  ctx.fillStyle = 'rgba(9, 15, 27, 0.78)';
  ctx.strokeStyle = d.color;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(bx - tw * 0.5 - 8, by - 10, tw + 16, 18, 4);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#F8FAFC';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, bx, by - 1);
  ctx.restore();
}

/**
 * Tight broadcast fielders:
 * - During run-up/delivery (`!chaseActive`): displays only 2–3 ring fielders cleanly beside the pitch edges
 *   so the 22-yard pitch dominates the frame without clutter.
 * - During post-shot camera follow (`chaseActive`): tracks the nearest fielder sprinting & diving in the
 *   struck ball's directional sector.
 */
function drawFielders(ctx: CanvasRenderingContext2D, g: PitchGeom, state: RenderState) {
  const sprites = getCachedBowlerSprites();
  const readySprite = sprites.fielder_ready;
  const runSprite = sprites.fielder_run;
  const diveSprite = sprites.fielder_dive;

  const fielders = FIELD_PRESETS[state.fieldPreset].fielders;
  const mirror = state.handedness === 'RHB' ? 1 : -1;
  const chaseActive = state.phase === 'result' && Boolean(state.outcome && state.outcome.distanceM > 4);
  const shotEnd =
    chaseActive && state.outcome
      ? computeShotEndpoint(g, state.outcome, state.role, state.delivery)
      : null;

  let chaserIdx = -1;
  let bestDist = Infinity;
  let leftCount = 0;
  let rightCount = 0;

  const baseCoords = fielders.map((f, idx) => {
    const rad = (f.angle * mirror * Math.PI) / 180;
    const inFront = Math.cos(rad) >= -0.15;
    const sinA = Math.sin(rad);
    const rawFx = g.cx + sinA * g.w * 0.45 * f.dist;
    const minPitchClear = g.topHalfW * 1.48;
    const fx =
      Math.abs(rawFx - g.cx) < minPitchClear
        ? g.cx + (sinA >= 0 ? 1 : -1) * minPitchClear
        : rawFx;
    const fy = g.topY + 18 + (1 - Math.cos(rad)) * 78;

    let showPreShot = false;
    if (inFront && Math.abs(sinA) >= 0.35 && Math.cos(rad) >= 0.05) {
      if (sinA < 0 && leftCount < 1) {
        showPreShot = true;
        leftCount += 1;
      } else if (sinA >= 0 && rightCount < 2) {
        showPreShot = true;
        rightCount += 1;
      }
    }

    if (inFront && shotEnd) {
      const dist = Math.hypot(shotEnd.endX - fx, Math.max(g.topY + 8, shotEnd.groundEndY) - fy);
      if (dist < bestDist) {
        bestDist = dist;
        chaserIdx = idx;
      }
    }
    return { fx, fy, inFront, showPreShot };
  });

  fielders.forEach((_, idx) => {
    const base = baseCoords[idx];
    if (!base.inFront) return;
    if (!chaseActive && !base.showPreShot) return;
    if (chaseActive && idx !== chaserIdx && !base.showPreShot) return;

    let fx = base.fx;
    let fy = base.fy;
    let sprite = readySprite;
    let flipX = false;
    let bob = Math.sin(state.nowMs * 0.005 + idx * 1.4) * 1.2;
    let isDiving = false;

    if (chaseActive && shotEnd && state.outcome) {
      const t = Math.min(1, state.phaseProgress);
      const isChaser = idx === chaserIdx;
      const o = state.outcome;
      const rawTargetX = shotEnd.endX;
      const rawTargetY = Math.max(g.topY + 14, Math.min(g.botY - 60, shotEnd.groundEndY));

      if (o.isSix) {
        const watchAmt = isChaser ? Math.min(0.42, t * 0.52) : Math.min(0.22, t * 0.3);
        const dx = rawTargetX - base.fx;
        fx = base.fx + dx * watchAmt;
        fy = base.fy + (Math.max(g.topY + 14, rawTargetY) - base.fy) * watchAmt * 0.5;
        flipX = dx > 0;
        sprite = t < 0.6 ? (runSprite ?? readySprite) : readySprite;
        bob = t < 0.6 ? -Math.abs(Math.sin(t * Math.PI * 5 + idx)) * 3.5 : 0;
      } else if (o.isFour) {
        const sideGap = base.fx >= rawTargetX ? 28 : -28;
        const chaseStopX = rawTargetX + sideGap;
        const chaseStopY = Math.min(g.botY - 56, rawTargetY + 16);
        const moveAmt = isChaser ? Math.min(0.86, t * 1.02) : Math.min(0.32, t * 0.4);
        const dx = chaseStopX - base.fx;
        fx = base.fx + dx * moveAmt;
        fy = base.fy + (chaseStopY - base.fy) * moveAmt;
        flipX = dx > 0;

        if (isChaser && t > 0.44 && t < 0.88) {
          sprite = diveSprite ?? runSprite ?? readySprite;
          flipX = dx < 0;
          bob = -Math.sin(((t - 0.44) / 0.44) * Math.PI) * 9;
          isDiving = true;
        } else {
          sprite = runSprite ?? readySprite;
          bob = -Math.abs(Math.sin(t * Math.PI * 6 + idx)) * 4.5;
        }
      } else {
        const moveAmt = isChaser ? Math.min(1, t / 0.66) : Math.min(0.4, t * 0.48);
        const dx = rawTargetX - base.fx;
        fx = base.fx + dx * moveAmt;
        fy = base.fy + (rawTargetY - base.fy) * moveAmt;
        flipX = dx > 0;

        if (isChaser && t > 0.48 && t < 0.78 && !o.dismissal) {
          sprite = diveSprite ?? runSprite ?? readySprite;
          flipX = dx < 0;
          bob = -Math.sin(((t - 0.48) / 0.3) * Math.PI) * 10;
          isDiving = true;
        } else if (isChaser && t >= 0.78) {
          sprite = readySprite;
          bob = 0;
        } else {
          sprite = runSprite ?? readySprite;
          bob = -Math.abs(Math.sin(t * Math.PI * 6 + idx)) * 5.5;
        }
      }
    }

    const s = 0.54 + (fy - g.topY) * 0.0036;

    // Ground shadow
    ctx.fillStyle = 'rgba(0,0,0,0.34)';
    ctx.beginPath();
    ctx.ellipse(fx, fy + 2, (isDiving ? 28 : 14) * s, 4.5 * s, 0, 0, Math.PI * 2);
    ctx.fill();

    if (sprite) {
      const targetH = (isDiving ? 52 : 68) * s;
      const targetW = (sprite.w / sprite.h) * targetH;
      ctx.save();
      ctx.translate(fx, fy + bob);
      if (flipX) ctx.scale(-1, 1);
      ctx.drawImage(sprite.canvas, -targetW * 0.5, -targetH, targetW, targetH);
      ctx.restore();
    } else {
      ctx.fillStyle = '#0F172A';
      ctx.fillRect(fx - 6 * s, fy - 24 * s, 12 * s, 24 * s);
    }
  });
}

function drawStumps(
  ctx: CanvasRenderingContext2D,
  g: PitchGeom,
  z: number,
  broken: boolean,
  debris: StumpDebris[]
) {
  const stumpPositions = [-0.19, 0, 0.19];
  const baseH = z > 0.5 ? 64 : 38;

  if (broken && z > 0.5) {
    stumpPositions.forEach((sx, idx) => {
      const p = projectPitch(g, sx, z);
      const sh = baseH * p.scale;
      ctx.save();
      ctx.translate(p.px, p.py);
      ctx.rotate(idx === 0 ? -0.22 : idx === 2 ? 0.52 : -0.34);
      ctx.fillStyle = '#F3D299';
      ctx.fillRect(-2.6 * p.scale, -sh, 5.2 * p.scale, sh);
      ctx.fillStyle = '#C69754';
      ctx.fillRect(0.6 * p.scale, -sh, 2 * p.scale, sh);
      ctx.restore();
    });
    for (const d of debris) {
      ctx.save();
      ctx.translate(d.x, d.y);
      ctx.rotate(d.rot);
      ctx.fillStyle = d.color;
      ctx.fillRect(-d.w / 2, -d.h / 2, d.w, d.h);
      ctx.restore();
    }
    return;
  }

  for (const sx of stumpPositions) {
    const p = projectPitch(g, sx, z);
    const sh = baseH * p.scale;
    const sw = (z > 0.5 ? 5.2 : 3.4) * p.scale;

    ctx.fillStyle = 'rgba(0,0,0,0.3)';
    ctx.beginPath();
    ctx.ellipse(p.px, p.py + 2, sw * 1.1, 2.5 * p.scale, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = z > 0.5 ? 'rgba(243, 210, 153, 0.9)' : '#F3D299';
    ctx.fillRect(p.px - sw / 2, p.py - sh, sw, sh);
    ctx.fillStyle = '#C69754';
    ctx.fillRect(p.px, p.py - sh, sw / 2, sh);
  }

  const leftTop = projectPitch(g, stumpPositions[0], z);
  const rightTop = projectPitch(g, stumpPositions[2], z);
  const sh = baseH * leftTop.scale;
  ctx.fillStyle = '#FF5722';
  ctx.fillRect(leftTop.px - 2, leftTop.py - sh - 3, rightTop.px - leftTop.px + 4, 3.2 * leftTop.scale);
}

/**
 * 2D Illustrated Animated International Umpire!
 */
function drawUmpire(ctx: CanvasRenderingContext2D, g: PitchGeom, state: RenderState) {
  const sprites = getCachedBowlerSprites();
  const isSignaling = state.umpireSignal === 'six' || state.umpireSignal === 'four' || state.umpireSignal === 'out';
  const sprite = isSignaling ? sprites.umpire_signal ?? sprites.umpire_idle : sprites.umpire_idle;

  const pos = projectPitch(g, -0.58, 0.04);
  const s = pos.scale * 1.75;
  const x = pos.px;
  const y = pos.py;
  const bounce = isSignaling ? -Math.abs(Math.sin(state.umpireAnim * Math.PI * 2)) * 4 : 0;

  ctx.fillStyle = 'rgba(0,0,0,0.34)';
  ctx.beginPath();
  ctx.ellipse(x, y, 13 * s, 4.5 * s, 0, 0, Math.PI * 2);
  ctx.fill();

  if (sprite) {
    const targetH = (isSignaling ? 64 : 56) * s;
    const targetW = (sprite.w / sprite.h) * targetH;
    ctx.save();
    ctx.translate(x, y + bounce);
    ctx.drawImage(sprite.canvas, -targetW * 0.5, -targetH, targetW, targetH);
    ctx.restore();
    return;
  }

  ctx.fillStyle = '#F8FAFC';
  ctx.fillRect(x - 8 * s, y - 44 * s, 16 * s, 26 * s);
}

function drawRealisticBowler(ctx: CanvasRenderingContext2D, g: PitchGeom, state: RenderState) {
  const sprites = getCachedBowlerSprites();
  const side = state.delivery?.side ?? 'over';
  const baseSideX = side === 'over' ? 0.25 : -0.25;

  // Bowler starts BEHIND the far-end bowling crease (z = -0.24), releases RIGHT behind the crease (z = 0.075),
  // and follows through laterally off the pitch strip without ever running down the middle of the pitch!
  let z = -0.24;
  let sideX = baseSideX;
  let bob = 0;

  if (state.phase === 'ready') {
    z = -0.24;
    bob = Math.sin(state.nowMs * 0.006) * 1.2;
  } else if (state.phase === 'runup') {
    z = -0.24 + state.phaseProgress * 0.315; // reaches z = 0.075 right at the bowling crease!
    if (state.phaseProgress > 0.78) {
      bob = -Math.sin(((state.phaseProgress - 0.78) / 0.22) * Math.PI) * 10;
    } else {
      bob = -Math.abs(Math.sin(state.phaseProgress * Math.PI * 4)) * 3.5;
    }
  } else if (state.phase === 'flight') {
    const ft = Math.min(1, state.phaseProgress * 1.4);
    z = 0.075 + ft * 0.055; // stays near popping crease (z <= 0.13) and drifts sideways out of danger zone
    sideX = baseSideX * (1 + ft * 0.55);
  } else {
    z = 0.13;
    sideX = baseSideX * 1.55;
  }

  // Clamp persp nicely for negative z behind the far stumps
  const perspScale = 0.28 + Math.max(-0.08, z) * 0.42;
  const pyGround = g.topY + (g.botY - g.topY) * (z < 0 ? z * 0.38 : Math.pow(z, 1.72));
  const halfW = g.topHalfW + (g.botHalfW - g.topHalfW) * Math.max(0, Math.pow(Math.max(0, z), 1.72));
  const px = g.cx + sideX * halfW;
  const py = pyGround;

  const frameKey = selectBowlerFrame(
    state.phase === 'flight' || state.phase === 'runup' || state.phase === 'result' ? state.phase : 'ready',
    state.phaseProgress
  );
  const frame = sprites[frameKey];

  // Realistic human-to-stumps scale at 22 yards (~2.6x umpire/stumps height, never gigantic)
  const targetH = (frameKey === 'release' ? 235 : 210) * perspScale * (g.h / 820 + 0.28);

  ctx.fillStyle = 'rgba(0,0,0,0.4)';
  ctx.beginPath();
  ctx.ellipse(px, py + 2, targetH * 0.18, 4 + Math.max(0, z) * 14, 0, 0, Math.PI * 2);
  ctx.fill();

  if (frame) {
    const targetW = (frame.w / frame.h) * targetH;

    ctx.save();
    ctx.translate(px, py + bob);
    if (side === 'around') ctx.scale(-1, 1);
    ctx.shadowColor = 'rgba(120, 255, 6, 0.18)';
    ctx.shadowBlur = frameKey === 'release' ? 12 : 6;
    ctx.drawImage(frame.canvas, -targetW * 0.5, -targetH, targetW, targetH);
    ctx.restore();
    return;
  }

  ctx.fillStyle = '#0F172A';
  ctx.fillRect(px - targetH * 0.15, py - targetH, targetH * 0.3, targetH);
}

/**
 * Animated upright Opponent Batsman for Bowling POV:
 * - Stands tall on batting guard (`batsman_guard`) beside the far crease
 * - Pre-swings & executes full drive (`batsman_drive`) or pull (`batsman_pull`) strokes on ball arrival & result!
 */
function drawBowlerPovBatsman(ctx: CanvasRenderingContext2D, g: PitchGeom, state: RenderState) {
  const sprites = getCachedBowlerSprites();
  const o = state.outcome;
  const isPullShot = Boolean(
    o && (Math.abs(o.radarAngle) > 60 || /pull|hook|cut|sweep/i.test(o.shotLabel))
  );
  const isSwinging =
    state.phase === 'result' ||
    (state.phase === 'flight' && state.phaseProgress >= 0.78);

  const sprite = isSwinging
    ? (isPullShot ? sprites.batsman_pull : sprites.batsman_drive) ?? sprites.batsman_guard
    : sprites.batsman_guard;

  const sideX = state.handedness === 'RHB' ? -0.22 : 0.22;
  const pos = projectPitch(g, sideX, 0.075);
  const s = pos.scale * 2.1;
  const x = pos.px;
  const y = pos.py;
  const breathe = !isSwinging ? Math.sin(state.nowMs * 0.005) * 1.4 : 0;

  let swingShiftX = 0;
  let swingTilt = 0;
  if (state.phase === 'result' && o && o.distanceM > 0) {
    const swingEase = Math.sin(Math.min(1, state.swingAnimProgress * 1.5) * Math.PI);
    swingShiftX = (o.radarAngle > 0 ? 1 : -1) * swingEase * 5 * pos.scale;
    swingTilt = (o.radarAngle > 0 ? 1 : -1) * swingEase * 0.08;
  }

  const flipX =
    isSwinging && o
      ? o.radarAngle < -20
      : state.handedness === 'LHB';

  ctx.fillStyle = 'rgba(0,0,0,0.36)';
  ctx.beginPath();
  ctx.ellipse(x + swingShiftX, y + 2, 16 * s, 5 * s, 0, 0, Math.PI * 2);
  ctx.fill();

  if (sprite) {
    const targetH = 68 * s;
    const targetW = (sprite.w / sprite.h) * targetH;
    ctx.save();
    ctx.translate(x + swingShiftX, y + breathe);
    if (flipX) ctx.scale(-1, 1);
    ctx.rotate(swingTilt);
    ctx.drawImage(sprite.canvas, -targetW * 0.5, -targetH, targetW, targetH);
    ctx.restore();
  } else {
    ctx.fillStyle = '#0F172A';
    ctx.fillRect(x - 8 * s, y - 46 * s, 16 * s, 46 * s);
  }

  // Far-end bat swing flash arc right on contact in Bowling POV
  if (state.phase === 'result' && o && o.distanceM > 0 && state.swingAnimProgress < 0.72) {
    const arcAlpha = Math.sin((state.swingAnimProgress / 0.72) * Math.PI);
    ctx.save();
    ctx.strokeStyle = o.isSix
      ? `rgba(255, 194, 15, ${arcAlpha * 0.85})`
      : `rgba(120, 255, 6, ${arcAlpha * 0.78})`;
    ctx.lineWidth = Math.max(2, 4.5 * pos.scale);
    ctx.lineCap = 'round';
    ctx.beginPath();
    const cx = x + (o.radarAngle > 0 ? 8 : -8) * s;
    const cy = y - 28 * s;
    ctx.arc(cx, cy, 24 * s, Math.PI * 0.1, Math.PI * 0.9, o.radarAngle < 0);
    ctx.stroke();
    ctx.restore();
  }
}

function drawFirstPersonBatSlash(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  state: RenderState
) {
  const p = state.swingAnimProgress;
  const ease = Math.sin(p * Math.PI);
  const mirror = state.handedness === 'RHB' ? 1 : -1;
  const zone = state.activeShotZone ?? 'front_middle';

  let startX = w * 0.52;
  let startY = h * 0.94;
  let endX = w * 0.52;
  let endY = h * 0.52;
  let ctrlX = w * 0.5;
  let ctrlY = h * 0.72;

  if (zone === 'front_off') {
    startX = w * (0.5 - 0.16 * mirror);
    endX = w * (0.5 + 0.30 * mirror);
    endY = h * 0.56;
    ctrlX = w * (0.5 + 0.16 * mirror);
    ctrlY = h * 0.80;
  } else if (zone === 'front_leg') {
    startX = w * (0.5 + 0.18 * mirror);
    endX = w * (0.5 - 0.30 * mirror);
    endY = h * 0.54;
    ctrlX = w * (0.5 - 0.16 * mirror);
    ctrlY = h * 0.80;
  } else if (zone === 'back_off') {
    startX = w * (0.5 - 0.12 * mirror);
    startY = h * 0.62;
    endX = w * (0.5 + 0.36 * mirror);
    endY = h * 0.66;
    ctrlX = w * (0.5 + 0.16 * mirror);
    ctrlY = h * 0.56;
  } else if (zone === 'back_leg') {
    startX = w * (0.5 + 0.24 * mirror);
    startY = h * 0.54;
    endX = w * (0.5 - 0.36 * mirror);
    endY = h * 0.58;
    ctrlX = w * (0.5 - 0.08 * mirror);
    ctrlY = h * 0.44;
  } else if (zone === 'back_middle') {
    startX = w * 0.5;
    startY = h * 0.84;
    endX = w * 0.5;
    endY = h * 0.48;
    ctrlX = w * (0.5 + 0.08 * mirror);
    ctrlY = h * 0.66;
  }

  if (state.activeLofted) endY -= h * 0.12;

  ctx.save();
  ctx.strokeStyle = state.activeLofted
    ? `rgba(255, 194, 15, ${ease * 0.72})`
    : `rgba(120, 255, 6, ${ease * 0.68})`;
  ctx.lineWidth = 22 * ease;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(startX, startY);
  ctx.quadraticCurveTo(ctrlX, ctrlY, endX, endY);
  ctx.stroke();

  ctx.strokeStyle = `rgba(255, 255, 255, ${ease * 0.9})`;
  ctx.lineWidth = 5 * ease;
  ctx.beginPath();
  ctx.moveTo(startX, startY);
  ctx.quadraticCurveTo(ctrlX, ctrlY, endX, endY);
  ctx.stroke();

  const t = Math.min(1, p * 1.15);
  const bx = (1 - t) * (1 - t) * startX + 2 * (1 - t) * t * ctrlX + t * t * endX;
  const by = (1 - t) * (1 - t) * startY + 2 * (1 - t) * t * ctrlY + t * t * endY;
  const tx = 2 * (1 - t) * (ctrlX - startX) + 2 * t * (endX - ctrlX);
  const ty = 2 * (1 - t) * (ctrlY - startY) + 2 * t * (endY - ctrlY);
  const ang = Math.atan2(ty, tx);

  ctx.translate(bx, by);
  ctx.rotate(ang + Math.PI * 0.5);
  ctx.globalAlpha = ease * 0.92;
  ctx.fillStyle = '#E6C280';
  ctx.strokeStyle = state.activeLofted ? '#FFC20F' : '#78FF06';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(-14, -52, 28, 92, 5);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#0F172A';
  ctx.fillRect(-5, 38, 10, 44);
  ctx.restore();
}

function drawBall(ctx: CanvasRenderingContext2D, g: PitchGeom, state: RenderState) {
  if (!state.delivery) return;
  const d = state.delivery;

  // 1. Flight phase
  if (state.phase === 'flight') {
    const rawT = Math.max(0, Math.min(1.06, state.phaseProgress));
    const bp = sampleFlightBallPos(g, d, state.role, rawT);
    const radius = Math.max(4.5, 16 * bp.scale);

    // Shadow
    ctx.fillStyle = 'rgba(0,0,0,0.46)';
    ctx.beginPath();
    ctx.ellipse(bp.gx, bp.gy, radius * 0.95, radius * 0.38, 0, 0, Math.PI * 2);
    ctx.fill();

    // High-speed motion blur ghost echo behind rapid pace balls
    if (d.speedKph >= 126 && rawT > 0.14) {
      const prevBp = sampleFlightBallPos(g, d, state.role, Math.max(0, rawT - 0.065));
      ctx.save();
      ctx.fillStyle = d.color;
      ctx.globalAlpha = 0.28;
      ctx.beginPath();
      ctx.arc(prevBp.px, prevBp.py, radius * 0.84, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // High-contrast red leather ball with outer speed halo
    ctx.save();
    ctx.shadowColor = d.color;
    ctx.shadowBlur = d.speedKph >= 138 ? 14 : 10;
    const bg = ctx.createRadialGradient(
      bp.px - radius * 0.32,
      bp.py - radius * 0.32,
      radius * 0.14,
      bp.px,
      bp.py,
      radius
    );
    bg.addColorStop(0, '#FF8080');
    bg.addColorStop(0.55, '#DC2626');
    bg.addColorStop(1, '#7F1D1D');
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.arc(bp.px, bp.py, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Crisp spinning white seam
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = Math.max(1.3, radius * 0.22);
    ctx.beginPath();
    ctx.arc(
      bp.px,
      bp.py,
      radius * 0.72,
      state.nowMs * 0.028,
      state.nowMs * 0.028 + Math.PI * 0.95
    );
    ctx.stroke();
    return;
  }

  // 2. Post-hit realistic 3D ball physics + outfield chase & throw-back sequence
  if (state.phase === 'result' && state.outcome && state.outcome.distanceM > 4) {
    const o = state.outcome;
    const ep = computeShotEndpoint(g, o, state.role, state.delivery);
    const rawP = Math.max(0, Math.min(1, state.phaseProgress));

    const isReturnThrow = !o.isSix && !o.isFour && !o.dismissal && rawP > 0.72;
    let bx: number;
    let by: number;
    let groundY: number;
    let r: number;

    if (isReturnThrow) {
      const rt = (rawP - 0.72) / 0.28;
      const throwEnd = projectPitch(g, 0, state.role === 'batting' ? 0.96 : 0.08, 0.22);
      bx = ep.endX + (throwEnd.px - ep.endX) * rt;
      groundY = ep.groundEndY + (throwEnd.py - ep.groundEndY) * rt;
      by = groundY - Math.sin(rt * Math.PI) * 38;
      r = 4.2 + rt * (state.role === 'batting' ? 3.5 : 0.8);
    } else {
      const durFrac = o.isSix || o.isFour ? 0.9 : 0.66;
      const linT = Math.min(1, rawP / durFrac);
      // Fast exit burst off the bat followed by realistic aerodynamic drag / grass friction!
      const travelT = 1 - Math.pow(1 - linT, o.isFour ? 1.55 : o.isSix ? 1.25 : 1.75);

      const samplePos = (u: number) => {
        const px = ep.startX + (ep.endX - ep.startX) * u;
        const gy = ep.startY + (ep.groundEndY - ep.startY) * u;
        let lift = 0;
        if (o.isSix || o.loftHeight > 0.35) {
          // True ballistic gravity parabola 4*h*u*(1-u) scaled cleanly by depth!
          lift = 4 * u * (1 - u) * ep.liftPeak;
        } else {
          // Realistic cricket boundary FOUR / ground drive: 2 crisp early bounces then skims fast along turf!
          if (u < 0.22) {
            lift = Math.sin((u / 0.22) * Math.PI) * 26;
          } else if (u < 0.42) {
            lift = Math.sin(((u - 0.22) / 0.2) * Math.PI) * 11;
          } else {
            lift = 0;
          }
        }
        return { px, py: gy - lift, gy };
      };

      const cur = samplePos(travelT);
      bx = cur.px;
      groundY = cur.gy;
      by = cur.py;

      // Perspective size shrink into the deep outfield / crowd stands (or grow in Bowling POV!)
      const startR = state.role === 'batting' ? 14.5 : 5.5;
      const endR = state.role === 'batting' ? (o.isSix ? 2.4 : 3.4) : o.isSix ? 14 : 11;
      const heightBoost = (groundY - by) * 0.015;
      r = Math.max(2.4, startR + (endR - startR) * travelT + heightBoost);

      // Tapered curved Hawkeye trajectory ribbon following the actual 3D arc
      ctx.save();
      const segs = 14;
      const startU = Math.max(0, travelT - 0.55);
      const col = o.isSix
        ? 'rgba(255, 194, 15,'
        : o.isFour
          ? 'rgba(120, 255, 6,'
          : o.dismissal
            ? 'rgba(239, 68, 68,'
            : 'rgba(255, 255, 255,';
      ctx.lineCap = 'round';
      for (let i = 1; i <= segs; i++) {
        const u0 = startU + ((travelT - startU) * (i - 1)) / segs;
        const u1 = startU + ((travelT - startU) * i) / segs;
        const p0 = samplePos(u0);
        const p1 = samplePos(u1);
        const frac = i / segs;
        ctx.strokeStyle = `${col} ${frac * 0.85})`;
        ctx.lineWidth = Math.max(1.5, r * 1.4 * frac);
        ctx.beginPath();
        ctx.moveTo(p0.px, p0.py);
        ctx.lineTo(p1.px, p1.py);
        ctx.stroke();
      }
      ctx.restore();

      // Subtle grass spray particles when skimming along the turf for a Four
      if (o.isFour && travelT > 0.42 && travelT < 0.96) {
        ctx.save();
        ctx.fillStyle = 'rgba(220, 252, 231, 0.55)';
        ctx.beginPath();
        ctx.arc(bx - (ep.endX - ep.startX) * 0.018, groundY, Math.max(1.5, r * 0.55), 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }

    // Bat-impact shockwave ring in the first 0.25s
    if (rawP < 0.22) {
      const ringP = rawP / 0.22;
      ctx.save();
      ctx.strokeStyle = o.isSix ? '#FFC20F' : o.isFour ? '#78FF06' : '#FFFFFF';
      ctx.globalAlpha = (1 - ringP) * 0.72;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(ep.startX, ep.startY, 12 + ringP * 38, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Ground shadow directly below aerial ball (fades & softens as ball climbs higher!)
    const heightNorm = Math.min(1, (groundY - by) / 180);
    ctx.fillStyle = `rgba(0,0,0,${0.36 * (1 - heightNorm * 0.65)})`;
    ctx.beginPath();
    ctx.ellipse(bx, groundY, r * (0.9 + heightNorm * 0.5), r * 0.34, 0, 0, Math.PI * 2);
    ctx.fill();

    // Leather cricket ball with specular shading
    ctx.save();
    ctx.fillStyle = isReturnThrow ? '#FFFFFF' : o.isSix ? '#FFD166' : '#DC2626';
    if (o.isSix || o.isFour) {
      ctx.shadowColor = o.isSix ? '#FFC20F' : '#78FF06';
      ctx.shadowBlur = 10;
    }
    ctx.beginPath();
    ctx.arc(bx, by, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}
