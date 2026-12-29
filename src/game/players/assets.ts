import * as THREE from 'three';
import { createAshWoodDetailMaps, createSoftContactShadowTexture } from '../graphicsQuality';

/**
 * Shared procedural stylized PBR textures, sculpted anatomical geometries, and polished
 * cricket equipment pooled across all player roles (zero duplicate geometry/VRAM).
 *
 * Visual direction:
 * - Stylized, clean, smooth, game-ready mobile cricket athlete proportions.
 * - Standing soles flush at y = 0.000m; forward direction is +Z.
 * - Upright height ≈ 1.76m (head crown) / 1.80m (helmet/hat top).
 */

export const PLAYER_BONE_METRICS = {
  pelvisY: 0.93,
  hipOffsetX: 0.105,
  hipOffsetY: -0.02,
  thighLen: 0.41,
  shinLen: 0.42,
  footSoleOffsetY: -0.08, // foot joint at y=0.08 -> sole bottom at y=0.000m
  spineOffsetY: 0.08,
  chestOffsetY: 0.22,
  neckOffsetY: 0.23,
  headOffsetY: 0.095,
  shoulderOffsetX: 0.232,
  shoulderOffsetY: 0.165,
  upperArmLen: 0.28,
  forearmLen: 0.245,
} as const;

/** Warm, clean stylized cricket athlete skin tones matching reference shading. */
export const SKIN_TONES = ['#DCA27B', '#E3AE89', '#CF936C', '#E6B795', '#C2825C'] as const;

function hasDomCanvas(): boolean {
  return typeof document !== 'undefined' && typeof document.createElement === 'function';
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] | null {
  if (!hasDomCanvas()) return null;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  return [c, ctx];
}

function createFabricNormalTexture(): THREE.CanvasTexture | null {
  const res = makeCanvas(128, 128);
  if (!res) return null;
  const [c, ctx] = res;
  const img = ctx.createImageData(128, 128);
  const d = img.data;
  for (let y = 0; y < 128; y++) {
    for (let x = 0; x < 128; x++) {
      // Smooth fine athletic jersey knit (subtle so stylized silhouettes stay clean)
      const wx = Math.sin((x / 128) * Math.PI * 30);
      const wy = Math.sin((y / 128) * Math.PI * 30);
      const nx = Math.round(128 + wx * 11);
      const ny = Math.round(128 + wy * 11);
      const idx = (y * 128 + x) * 4;
      d[idx] = nx;
      d[idx + 1] = ny;
      d[idx + 2] = 247;
      d[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 3);
  tex.needsUpdate = true;
  return tex;
}

function createPadNormalTexture(): THREE.CanvasTexture | null {
  const res = makeCanvas(128, 128);
  if (!res) return null;
  const [c, ctx] = res;
  const img = ctx.createImageData(128, 128);
  const d = img.data;
  for (let y = 0; y < 128; y++) {
    for (let x = 0; x < 128; x++) {
      const rib = Math.cos(((x % 32) / 32) * Math.PI * 2);
      const seam = x % 32 < 2 ? -18 : 0;
      const nx = Math.round(128 + rib * 24 + seam);
      const ny = 128;
      const idx = (y * 128 + x) * 4;
      d[idx] = Math.max(0, Math.min(255, nx));
      d[idx + 1] = ny;
      d[idx + 2] = 244;
      d[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

function createFaceFeatureTexture(withBeard: boolean): THREE.CanvasTexture | null {
  const res = makeCanvas(256, 256);
  if (!res) return null;
  const [c, ctx] = res;
  ctx.clearRect(0, 0, 256, 256);

  // Soft warm cheek shading (stylized clean look)
  for (const cx of [74, 182]) {
    const cg = ctx.createRadialGradient(cx, 134, 4, cx, 134, 34);
    cg.addColorStop(0, 'rgba(218, 108, 86, 0.24)');
    cg.addColorStop(1, 'rgba(218, 108, 86, 0)');
    ctx.fillStyle = cg;
    ctx.beginPath();
    ctx.arc(cx, 134, 34, 0, Math.PI * 2);
    ctx.fill();
  }

  // Thick expressive stylized dark eyebrows
  ctx.fillStyle = '#221814';
  const drawBrow = (dir: -1 | 1) => {
    ctx.save();
    ctx.translate(128 + dir * 44, 80);
    ctx.beginPath();
    ctx.moveTo(-dir * 26, 4);
    ctx.quadraticCurveTo(0, -10, dir * 28, 1);
    ctx.quadraticCurveTo(dir * 26, 10, dir * 18, 8);
    ctx.quadraticCurveTo(0, 1, -dir * 24, 11);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  };
  drawBrow(-1);
  drawBrow(1);

  // Clean stylized expressive eyes (larger bright sclera, warm brown iris, double catchlight)
  for (const ex of [84, 172]) {
    // Soft upper eyelid crease
    ctx.strokeStyle = 'rgba(72, 42, 28, 0.38)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(ex, 106, 22, Math.PI * 1.16, Math.PI * 1.84);
    ctx.stroke();

    // Sclera
    ctx.fillStyle = '#FAF8F5';
    ctx.beginPath();
    ctx.ellipse(ex, 104, 19.5, 11.8, 0, 0, Math.PI * 2);
    ctx.fill();

    // Iris (warm deep brown)
    const irisG = ctx.createRadialGradient(ex, 104, 2, ex, 104, 10);
    irisG.addColorStop(0, '#5A3420');
    irisG.addColorStop(0.75, '#2E1910');
    irisG.addColorStop(1, '#1A0E08');
    ctx.fillStyle = irisG;
    ctx.beginPath();
    ctx.arc(ex, 104, 9.6, 0, Math.PI * 2);
    ctx.fill();

    // Pupil
    ctx.fillStyle = '#0B0705';
    ctx.beginPath();
    ctx.arc(ex, 104, 4.6, 0, Math.PI * 2);
    ctx.fill();

    // Crisp double catchlight highlights
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.arc(ex - 3.6, 99.8, 2.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(ex + 3.2, 107.2, 1.3, 0, Math.PI * 2);
    ctx.fill();

    // Clean stylized upper lash line
    ctx.strokeStyle = '#1D1410';
    ctx.lineWidth = 4.6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.ellipse(ex, 104, 20, 12, 0, Math.PI * 1.06, Math.PI * 1.94);
    ctx.stroke();
  }

  // Subtle nose nostril shadows
  ctx.fillStyle = 'rgba(110, 62, 42, 0.34)';
  ctx.beginPath();
  ctx.ellipse(119, 146, 5.2, 3.0, 0.25, 0, Math.PI * 2);
  ctx.ellipse(137, 146, 5.2, 3.0, -0.25, 0, Math.PI * 2);
  ctx.fill();

  // Neat stylized beard & mustache (matches Batsman / Non-Striker reference close-up)
  if (withBeard) {
    ctx.fillStyle = 'rgba(34, 26, 22, 0.86)';
    // Jawline beard band
    ctx.beginPath();
    ctx.moveTo(48, 152);
    ctx.quadraticCurveTo(56, 206, 128, 224);
    ctx.quadraticCurveTo(200, 206, 208, 152);
    ctx.quadraticCurveTo(196, 166, 184, 178);
    ctx.quadraticCurveTo(164, 198, 128, 200);
    ctx.quadraticCurveTo(92, 198, 72, 178);
    ctx.quadraticCurveTo(60, 166, 48, 152);
    ctx.closePath();
    ctx.fill();

    // Connected clean mustache
    ctx.beginPath();
    ctx.moveTo(92, 174);
    ctx.quadraticCurveTo(114, 161, 128, 167);
    ctx.quadraticCurveTo(142, 161, 164, 174);
    ctx.quadraticCurveTo(146, 176, 128, 173);
    ctx.quadraticCurveTo(110, 176, 92, 174);
    ctx.closePath();
    ctx.fill();

    // Soul patch under lower lip
    ctx.beginPath();
    ctx.ellipse(128, 193, 9, 5.5, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // Smooth clean friendly lips
  ctx.fillStyle = withBeard ? '#AD6456' : '#BA6B5A';
  ctx.beginPath();
  ctx.moveTo(100, 180);
  ctx.quadraticCurveTo(128, 187, 156, 180);
  ctx.quadraticCurveTo(128, 196, 100, 180);
  ctx.fill();

  ctx.strokeStyle = 'rgba(92, 42, 34, 0.65)';
  ctx.lineWidth = 2.4;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(98, 180);
  ctx.quadraticCurveTo(128, 184.5, 158, 180);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createJerseyFrontDecalTexture(isUmpire: boolean): THREE.CanvasTexture | null {
  const res = makeCanvas(256, 192);
  if (!res) return null;
  const [c, ctx] = res;
  ctx.clearRect(0, 0, 256, 192);

  if (isUmpire) {
    // Subtle crisp left-chest emblem matching umpire polo in reference
    ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
    ctx.beginPath();
    ctx.arc(178, 60, 16, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#E11D48';
    ctx.font = '800 11px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('NC', 178, 60);
  } else {
    // Circular left-chest crest emblem
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
    ctx.lineWidth = 3;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.beginPath();
    ctx.arc(182, 48, 18, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '900 13px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('NG', 182, 49);

    // Bold clean NEXTGEN wordmark across chest (exact reference look!)
    ctx.save();
    ctx.font = 'italic 900 44px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.28)';
    ctx.shadowBlur = 4;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText('NEXTGEN', 128, 108);
    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createShoeAlbedoTexture(): THREE.CanvasTexture | null {
  const res = makeCanvas(256, 128);
  if (!res) return null;
  const [c, ctx] = res;
  // Clean crisp white athletic upper
  ctx.fillStyle = '#F8FAFC';
  ctx.fillRect(0, 0, 256, 128);
  // Subtle mesh seam lines
  ctx.fillStyle = '#E2E8F0';
  ctx.fillRect(0, 38, 256, 4);
  ctx.fillRect(0, 74, 256, 3);
  // Sporty blue & cyan diagonal accent stripes (matches close-up reference shoe!)
  ctx.fillStyle = '#1D4ED8';
  ctx.beginPath();
  ctx.moveTo(64, 128);
  ctx.lineTo(106, 26);
  ctx.lineTo(124, 26);
  ctx.lineTo(84, 128);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#38BDF8';
  ctx.beginPath();
  ctx.moveTo(104, 128);
  ctx.lineTo(146, 32);
  ctx.lineTo(160, 32);
  ctx.lineTo(120, 128);
  ctx.closePath();
  ctx.fill();

  // Soft heel collar trim
  ctx.fillStyle = '#1E3A8A';
  ctx.fillRect(0, 102, 256, 26);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createBatNGOverlayTexture(): THREE.CanvasTexture | null {
  const res = makeCanvas(128, 256);
  if (!res) return null;
  const [c, ctx] = res;
  ctx.clearRect(0, 0, 128, 256);

  // Subtle vertical willow wood grain
  ctx.fillStyle = 'rgba(130, 86, 42, 0.14)';
  for (let x = 8; x < 128; x += 14) {
    ctx.fillRect(x, 0, 2, 256);
  }

  // Bold vertical blue NG brand badge matching the reference close-up bat!
  ctx.save();
  ctx.translate(64, 106);
  ctx.fillStyle = '#1D4ED8';
  ctx.font = 'italic 900 54px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('NG', 0, 0);
  ctx.restore();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function buildSculptedTorsoGeometry(): THREE.BufferGeometry {
  // Smooth athletic stylized V-taper chest
  const pts = [
    new THREE.Vector2(0.01, -0.025),
    new THREE.Vector2(0.168, -0.015),
    new THREE.Vector2(0.172, 0.06),
    new THREE.Vector2(0.192, 0.18),
    new THREE.Vector2(0.222, 0.30),
    new THREE.Vector2(0.228, 0.385),
    new THREE.Vector2(0.196, 0.445),
    new THREE.Vector2(0.094, 0.466),
    new THREE.Vector2(0.01, 0.47),
  ];
  const geo = new THREE.LatheGeometry(pts, 16);
  geo.scale(1.06, 1.0, 0.65);
  geo.computeVertexNormals();
  return geo;
}

function buildPelvisGeometry(): THREE.BufferGeometry {
  const pts = [
    new THREE.Vector2(0.01, -0.095),
    new THREE.Vector2(0.148, -0.082),
    new THREE.Vector2(0.18, -0.02),
    new THREE.Vector2(0.182, 0.05),
    new THREE.Vector2(0.168, 0.102),
    new THREE.Vector2(0.01, 0.106),
  ];
  const geo = new THREE.LatheGeometry(pts, 14);
  geo.scale(1.04, 1.0, 0.66);
  geo.computeVertexNormals();
  return geo;
}

function buildTaperedLimbGeometry(
  topR: number,
  midR: number,
  botR: number,
  len: number,
  midT = 0.42,
  radialSegs = 12
): THREE.BufferGeometry {
  const pts = [
    new THREE.Vector2(0.005, 0.0),
    new THREE.Vector2(topR * 0.94, -0.015 * len),
    new THREE.Vector2(topR, -0.08 * len),
    new THREE.Vector2(midR, -midT * len),
    new THREE.Vector2(botR * 1.05, -0.84 * len),
    new THREE.Vector2(botR, -0.96 * len),
    new THREE.Vector2(0.005, -len),
  ];
  const geo = new THREE.LatheGeometry(pts, radialSegs);
  geo.computeVertexNormals();
  return geo;
}

function buildCricketShoeGeometry(): {
  upperGeo: THREE.BufferGeometry;
  soleGeo: THREE.BufferGeometry;
} {
  // Foot joint at y = 0.080m -> sole bottom MUST sit exactly at y = -0.080m
  const shape = new THREE.Shape();
  shape.moveTo(-0.052, -0.070);
  shape.quadraticCurveTo(-0.058, 0.04, -0.050, 0.122);
  shape.quadraticCurveTo(-0.038, 0.180, 0.0, 0.186);
  shape.quadraticCurveTo(0.040, 0.180, 0.052, 0.122);
  shape.quadraticCurveTo(0.060, 0.04, 0.052, -0.070);
  shape.quadraticCurveTo(0.0, -0.086, -0.052, -0.070);

  const soleGeo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.026,
    bevelEnabled: true,
    bevelThickness: 0.004,
    bevelSize: 0.004,
    bevelSegments: 1,
    curveSegments: 6,
  });
  soleGeo.rotateX(Math.PI / 2);
  soleGeo.computeBoundingBox();
  if (soleGeo.boundingBox) {
    soleGeo.translate(0, -0.080 - soleGeo.boundingBox.min.y, 0);
  }
  soleGeo.computeVertexNormals();

  const upperGeo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.052,
    bevelEnabled: true,
    bevelThickness: 0.014,
    bevelSize: 0.004,
    bevelSegments: 1,
    curveSegments: 6,
  });
  upperGeo.rotateX(Math.PI / 2);
  const pos = upperGeo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const z = pos.getZ(i);
    const y = pos.getY(i);
    if (z > 0.04 && y < 0) {
      const toeFrac = THREE.MathUtils.clamp((z - 0.04) / 0.15, 0, 1);
      pos.setY(i, y + toeFrac * 0.026);
    }
  }
  upperGeo.computeBoundingBox();
  if (upperGeo.boundingBox) {
    upperGeo.translate(0, -0.056 - upperGeo.boundingBox.min.y, 0);
  }
  upperGeo.computeVertexNormals();

  return { upperGeo, soleGeo };
}

function buildCricketBatBladeGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-0.056, -0.018);
  shape.lineTo(0.056, -0.018);
  shape.lineTo(0.056, 0.014);
  shape.lineTo(0.010, 0.040);
  shape.lineTo(0.0, 0.042);
  shape.lineTo(-0.010, 0.040);
  shape.lineTo(-0.056, 0.014);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.55,
    bevelEnabled: true,
    bevelThickness: 0.008,
    bevelSize: 0.004,
    bevelSegments: 1,
  });
  geo.rotateX(Math.PI / 2);
  geo.translate(0, -0.24, 0);
  geo.rotateY(Math.PI);
  geo.computeVertexNormals();
  return geo;
}

function buildBattingPadShieldGeometry(width = 0.098, height = 0.44): THREE.BufferGeometry {
  const geo = new THREE.CylinderGeometry(
    width,
    width * 0.88,
    height,
    12,
    1,
    false,
    -Math.PI * 0.5,
    Math.PI * 1.0
  );
  geo.scale(1.06, 1.0, 0.64);
  geo.computeVertexNormals();
  return geo;
}

function buildHelmetVisorGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-0.122, 0);
  shape.quadraticCurveTo(0, 0.112, 0.122, 0);
  shape.quadraticCurveTo(0, 0.020, -0.122, 0);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.014,
    bevelEnabled: true,
    bevelThickness: 0.005,
    bevelSize: 0.003,
    bevelSegments: 1,
    curveSegments: 8,
  });
  geo.rotateX(-Math.PI / 2 + 0.14);
  geo.computeVertexNormals();
  return geo;
}

function buildBatFaceDecalUVs(geo: THREE.BufferGeometry): void {
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  if (!uv) return;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    uv.setXY(i, (x + 0.062) / 0.124, (y + 0.80) / 0.58);
  }
  uv.needsUpdate = true;
}

function buildDistantFielderSilhouetteGeometry(): {
  legsGeo: THREE.BufferGeometry;
  torsoGeo: THREE.BufferGeometry;
  headGeo: THREE.BufferGeometry;
} {
  const legsGeo = new THREE.CylinderGeometry(0.15, 0.115, 0.86, 6);
  legsGeo.translate(0, 0.43, 0);
  const torsoGeo = new THREE.CylinderGeometry(0.245, 0.175, 0.62, 6);
  torsoGeo.scale(1.04, 1.0, 0.68);
  torsoGeo.translate(0, 1.18, 0);
  const headGeo = new THREE.SphereGeometry(0.145, 6, 5);
  headGeo.translate(0, 1.63, 0);
  return { legsGeo, torsoGeo, headGeo };
}

export interface SharedPlayerAssets {
  // Procedural shared textures
  fabricNormalTex: THREE.CanvasTexture | null;
  padNormalTex: THREE.CanvasTexture | null;
  faceCleanTex: THREE.CanvasTexture | null;
  faceBeardTex: THREE.CanvasTexture | null;
  jerseyFrontTex: THREE.CanvasTexture | null;
  umpireFrontTex: THREE.CanvasTexture | null;
  shoeTex: THREE.CanvasTexture | null;
  batNgTex: THREE.CanvasTexture | null;

  // Shared sculpted body geometries
  torsoGeo: THREE.BufferGeometry;
  pelvisGeo: THREE.BufferGeometry;
  neckGeo: THREE.BufferGeometry;
  headGeo: THREE.BufferGeometry;
  jawGeo: THREE.BufferGeometry;
  cheekGeo: THREE.BufferGeometry;
  noseGeo: THREE.BufferGeometry;
  earGeo: THREE.BufferGeometry;
  hairCapGeo: THREE.BufferGeometry;
  hairQuiffGeo: THREE.BufferGeometry;
  hairSideGeo: THREE.BufferGeometry;
  faceDecalGeo: THREE.BufferGeometry;
  chestDecalGeo: THREE.BufferGeometry;
  upperArmGeo: THREE.BufferGeometry;
  sleeveShortGeo: THREE.BufferGeometry;
  sleeveLongGeo: THREE.BufferGeometry;
  forearmGeo: THREE.BufferGeometry;
  handPalmGeo: THREE.BufferGeometry;
  fingerGeo: THREE.BufferGeometry;
  thighGeo: THREE.BufferGeometry;
  kneeGeo: THREE.BufferGeometry;
  shinGeo: THREE.BufferGeometry;
  shoeUpperGeo: THREE.BufferGeometry;
  shoeSoleGeo: THREE.BufferGeometry;
  collarBaseGeo: THREE.BufferGeometry;
  collarFlapGeo: THREE.BufferGeometry;
  placketGeo: THREE.BufferGeometry;
  torsoStripeGeo: THREE.BufferGeometry;
  thighStripeGeo: THREE.BufferGeometry;
  beltGeo: THREE.BufferGeometry;
  beltBuckleGeo: THREE.BufferGeometry;
  shadowDiscGeo: THREE.BufferGeometry;

  // Shared equipment geometries
  helmetShellGeo: THREE.BufferGeometry;
  helmetFlapGeo: THREE.BufferGeometry;
  helmetVisorGeo: THREE.BufferGeometry;
  helmetTrimGeo: THREE.BufferGeometry;
  helmetNeckGuardGeo: THREE.BufferGeometry;
  grilleBarGeo: THREE.BufferGeometry;
  grillePostGeo: THREE.BufferGeometry;
  chinStrapGeo: THREE.BufferGeometry;
  padShinGeo: THREE.BufferGeometry;
  padBolsterGeo: THREE.BufferGeometry;
  padKneeRollGeo: THREE.BufferGeometry;
  padTopWingGeo: THREE.BufferGeometry;
  padStrapGeo: THREE.BufferGeometry;
  keeperPadShinGeo: THREE.BufferGeometry;
  glovePalmGeo: THREE.BufferGeometry;
  gloveCuffGeo: THREE.BufferGeometry;
  gloveFingerGeo: THREE.BufferGeometry;
  gloveBarGeo: THREE.BufferGeometry;
  keeperMittGeo: THREE.BufferGeometry;
  keeperWebGeo: THREE.BufferGeometry;
  batHandleGeo: THREE.BufferGeometry;
  batBladeGeo: THREE.BufferGeometry;
  batDecalGeo: THREE.BufferGeometry;
  capCrownGeo: THREE.BufferGeometry;
  capBrimGeo: THREE.BufferGeometry;
  capBadgeGeo: THREE.BufferGeometry;
  umpireBrimGeo: THREE.BufferGeometry;
  umpireCrownGeo: THREE.BufferGeometry;
  umpireBandGeo: THREE.BufferGeometry;
  handBallGeo: THREE.BufferGeometry;
  wristBandGeo: THREE.BufferGeometry;
  cuffTrimGeo: THREE.BufferGeometry;

  // Distant fielder LOD geometries
  lodLegsGeo: THREE.BufferGeometry;
  lodTorsoGeo: THREE.BufferGeometry;
  lodHeadGeo: THREE.BufferGeometry;

  // Shared immutable materials
  padStrapMat: THREE.MeshStandardMaterial;
  gloveMat: THREE.MeshPhysicalMaterial;
  gloveAccentMat: THREE.MeshStandardMaterial;
  keeperGloveMat: THREE.MeshPhysicalMaterial;
  shoeMat: THREE.MeshPhysicalMaterial;
  soleMat: THREE.MeshStandardMaterial;
  umpireShoeMat: THREE.MeshPhysicalMaterial;
  grilleMat: THREE.MeshStandardMaterial;
  gripMat: THREE.MeshStandardMaterial;
  beltMat: THREE.MeshStandardMaterial;
  buckleMat: THREE.MeshStandardMaterial;
  navyBandMat: THREE.MeshStandardMaterial;
  hairMat: THREE.MeshStandardMaterial;
  faceCleanMat: THREE.MeshStandardMaterial;
  faceBeardMat: THREE.MeshStandardMaterial;
  jerseyFrontMat: THREE.MeshStandardMaterial;
  umpireFrontMat: THREE.MeshStandardMaterial;
  batNgMat: THREE.MeshStandardMaterial;
  defaultWillowMat: THREE.MeshPhysicalMaterial;
  defaultSkinMat: THREE.MeshStandardMaterial;
  defaultShadowMat: THREE.MeshBasicMaterial;
  ballMatCache: Map<string, THREE.MeshPhysicalMaterial>;
  skinMatCache: Map<string, THREE.MeshStandardMaterial>;
  hairMatCache: Map<string, THREE.MeshStandardMaterial>;
  willowMatCache: Map<string, THREE.MeshPhysicalMaterial>;

  // Helpers
  getSkinMaterial: (tone: string) => THREE.MeshStandardMaterial;
  getHairMaterial: (color: string) => THREE.MeshStandardMaterial;
  getWillowMaterial: (tex?: THREE.CanvasTexture | null) => THREE.MeshPhysicalMaterial;
  getBallMaterial: (tex?: THREE.CanvasTexture | null) => THREE.MeshPhysicalMaterial;
  dispose: () => void;
}

export function createSharedPlayerAssets(): SharedPlayerAssets {
  const fabricNormalTex = createFabricNormalTexture();
  const padNormalTex = createPadNormalTexture();
  const faceCleanTex = createFaceFeatureTexture(false);
  const faceBeardTex = createFaceFeatureTexture(true);
  const jerseyFrontTex = createJerseyFrontDecalTexture(false);
  const umpireFrontTex = createJerseyFrontDecalTexture(true);
  const shoeTex = createShoeAlbedoTexture();
  const batNgTex = createBatNGOverlayTexture();

  const torsoGeo = buildSculptedTorsoGeometry();
  const pelvisGeo = buildPelvisGeometry();
  const neckGeo = new THREE.CylinderGeometry(0.056, 0.066, 0.115, 12);
  neckGeo.translate(0, 0.048, 0);

  // Stylized clean smooth head (~1.12x hero ratio for expressive mobile readability)
  const headGeo = new THREE.SphereGeometry(0.118, 16, 14);
  headGeo.scale(0.92, 1.05, 0.96);
  const jawGeo = new THREE.SphereGeometry(0.082, 12, 10);
  jawGeo.scale(0.98, 0.90, 0.92);
  const cheekGeo = new THREE.SphereGeometry(0.042, 8, 6);
  cheekGeo.scale(0.92, 0.86, 0.72);
  const noseGeo = new THREE.ConeGeometry(0.019, 0.046, 8);
  noseGeo.rotateX(Math.PI * 0.44);
  const earGeo = new THREE.SphereGeometry(0.025, 8, 6);
  earGeo.scale(0.42, 1.18, 0.82);

  // Sculpted stylized layered hair (crown + swept pompadour quiff + side temples)
  const hairCapGeo = new THREE.SphereGeometry(0.124, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.58);
  hairCapGeo.scale(0.94, 1.05, 1.02);
  const hairQuiffGeo = new THREE.SphereGeometry(0.082, 10, 8);
  hairQuiffGeo.scale(1.18, 0.58, 0.88);
  const hairSideGeo = new THREE.BoxGeometry(0.026, 0.072, 0.046);

  // Curved front face feature decal sitting flush above stylized head
  const faceDecalGeo = new THREE.CylinderGeometry(
    0.114,
    0.105,
    0.165,
    12,
    1,
    true,
    -Math.PI * 0.34,
    Math.PI * 0.68
  );
  faceDecalGeo.scale(0.93, 1.0, 0.98);

  // Front jersey chest logo decal (curves subtly around front chest surface)
  const chestDecalGeo = new THREE.PlaneGeometry(0.28, 0.21);

  const upperArmGeo = buildTaperedLimbGeometry(0.062, 0.056, 0.046, PLAYER_BONE_METRICS.upperArmLen, 0.44, 12);
  const sleeveShortGeo = buildTaperedLimbGeometry(0.074, 0.072, 0.064, 0.215, 0.48, 12);
  const sleeveLongGeo = buildTaperedLimbGeometry(0.054, 0.050, 0.040, PLAYER_BONE_METRICS.forearmLen + 0.01, 0.34, 10);
  const forearmGeo = buildTaperedLimbGeometry(0.048, 0.044, 0.034, PLAYER_BONE_METRICS.forearmLen, 0.34, 10);
  const handPalmGeo = new THREE.SphereGeometry(0.038, 10, 8);
  handPalmGeo.scale(0.92, 1.18, 0.62);
  handPalmGeo.translate(0, -0.040, 0);
  const fingerGeo = new THREE.CapsuleGeometry(0.0085, 0.034, 4, 6);

  const thighGeo = buildTaperedLimbGeometry(0.102, 0.090, 0.072, PLAYER_BONE_METRICS.thighLen, 0.38, 12);
  const kneeGeo = new THREE.SphereGeometry(0.070, 10, 8);
  const shinGeo = buildTaperedLimbGeometry(0.071, 0.074, 0.050, PLAYER_BONE_METRICS.shinLen, 0.32, 12);

  const { upperGeo: shoeUpperGeo, soleGeo: shoeSoleGeo } = buildCricketShoeGeometry();

  // Folded polo collar + collar flaps + front button placket + team flank/trouser stripes
  const collarBaseGeo = new THREE.TorusGeometry(0.096, 0.018, 6, 14);
  collarBaseGeo.rotateX(Math.PI / 2);
  collarBaseGeo.scale(1.02, 0.85, 0.80);
  const collarFlapGeo = new THREE.BoxGeometry(0.068, 0.044, 0.018);
  const placketGeo = new THREE.BoxGeometry(0.032, 0.125, 0.022);
  const torsoStripeGeo = new THREE.BoxGeometry(0.028, 0.42, 0.072);
  const thighStripeGeo = new THREE.BoxGeometry(0.022, 0.36, 0.042);

  const beltGeo = new THREE.CylinderGeometry(0.178, 0.178, 0.046, 14);
  beltGeo.scale(1.05, 1.0, 0.67);
  const beltBuckleGeo = new THREE.BoxGeometry(0.054, 0.044, 0.020);

  const shadowDiscGeo = new THREE.PlaneGeometry(1.18, 1.18);
  shadowDiscGeo.rotateX(-Math.PI / 2);

  // Batting helmet with glossy dome, visor peak, ear guards, comfort rim & curved metal grille
  const helmetShellGeo = new THREE.SphereGeometry(0.146, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.59);
  helmetShellGeo.scale(0.95, 1.03, 1.06);
  const helmetFlapGeo = new THREE.BoxGeometry(0.026, 0.125, 0.126);
  const helmetVisorGeo = buildHelmetVisorGeometry();
  const helmetTrimGeo = new THREE.TorusGeometry(0.144, 0.009, 6, 18, Math.PI * 1.15);
  helmetTrimGeo.rotateX(Math.PI / 2);
  helmetTrimGeo.rotateZ(Math.PI * 0.92);
  const helmetNeckGuardGeo = new THREE.CylinderGeometry(0.126, 0.136, 0.072, 12, 1, false, Math.PI * 0.65, Math.PI * 0.70);
  const grilleBarGeo = new THREE.TorusGeometry(0.134, 0.0062, 6, 16, Math.PI * 0.80);
  grilleBarGeo.rotateX(Math.PI / 2);
  grilleBarGeo.rotateZ(-Math.PI * 0.10);
  grilleBarGeo.rotateY(Math.PI * 0.5);
  const grillePostGeo = new THREE.CylinderGeometry(0.0052, 0.0052, 0.118, 6);
  const chinStrapGeo = new THREE.TorusGeometry(0.122, 0.0068, 5, 14, Math.PI * 0.86);
  chinStrapGeo.rotateZ(Math.PI * 1.07);

  // Team-colored leg pads with sculpted vertical bolsters & 3 horizontal knee rolls
  const padShinGeo = buildBattingPadShieldGeometry(0.100, 0.44);
  const padBolsterGeo = new THREE.CapsuleGeometry(0.024, 0.36, 4, 8);
  const padKneeRollGeo = new THREE.CapsuleGeometry(0.022, 0.142, 4, 8);
  padKneeRollGeo.rotateZ(Math.PI / 2);
  const padTopWingGeo = new THREE.BoxGeometry(0.172, 0.145, 0.068);
  const padStrapGeo = new THREE.TorusGeometry(0.078, 0.011, 5, 12, Math.PI * 1.15);
  padStrapGeo.rotateX(Math.PI / 2);
  padStrapGeo.rotateZ(Math.PI * 0.92);
  const keeperPadShinGeo = buildBattingPadShieldGeometry(0.116, 0.45);

  // Sculpted white batting gloves & oversized cupped wicketkeeper gloves
  const glovePalmGeo = new THREE.SphereGeometry(0.044, 10, 8);
  glovePalmGeo.scale(0.95, 1.16, 0.72);
  glovePalmGeo.translate(0, -0.042, 0);
  const gloveCuffGeo = new THREE.CylinderGeometry(0.052, 0.046, 0.072, 10);
  const gloveFingerGeo = new THREE.CapsuleGeometry(0.0105, 0.036, 4, 6);
  const gloveBarGeo = new THREE.BoxGeometry(0.086, 0.020, 0.028);
  const keeperMittGeo = new THREE.SphereGeometry(0.078, 12, 10);
  keeperMittGeo.scale(1.08, 1.28, 0.62);
  const keeperWebGeo = new THREE.BoxGeometry(0.068, 0.090, 0.026);

  // Sculpted willow cricket bat + NG front logo decal
  const batHandleGeo = new THREE.CylinderGeometry(0.016, 0.020, 0.27, 10);
  batHandleGeo.translate(0, -0.10, 0);
  const batBladeGeo = buildCricketBatBladeGeometry();
  buildBatFaceDecalUVs(batBladeGeo);
  const batDecalGeo = new THREE.PlaneGeometry(0.105, 0.22);

  // Team cap with front crest badge & umpire brimmed hat
  const capCrownGeo = new THREE.SphereGeometry(0.130, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.55);
  capCrownGeo.scale(0.94, 0.98, 1.05);
  const capBrimGeo = buildHelmetVisorGeometry();
  const capBadgeGeo = new THREE.CircleGeometry(0.024, 10);
  const umpireBrimGeo = new THREE.CylinderGeometry(0.255, 0.255, 0.018, 20);
  const umpireCrownGeo = new THREE.CylinderGeometry(0.106, 0.124, 0.102, 16);
  const umpireBandGeo = new THREE.CylinderGeometry(0.126, 0.127, 0.024, 16);

  const handBallGeo = new THREE.SphereGeometry(0.048, 14, 12);
  const wristBandGeo = new THREE.CylinderGeometry(0.042, 0.039, 0.056, 10);
  const cuffTrimGeo = new THREE.CylinderGeometry(0.042, 0.040, 0.028, 10);

  const { legsGeo: lodLegsGeo, torsoGeo: lodTorsoGeo, headGeo: lodHeadGeo } =
    buildDistantFielderSilhouetteGeometry();

  // Shared immutable PBR materials
  const willowDetail = createAshWoodDetailMaps(4);
  const padStrapMat = new THREE.MeshStandardMaterial({ color: '#1E293B', roughness: 0.65, envMapIntensity: 0.34 });
  const gloveMat = new THREE.MeshPhysicalMaterial({
    color: '#F8FAFC',
    roughness: 0.42,
    metalness: 0.02,
    clearcoat: 0.18,
    clearcoatRoughness: 0.42,
    envMapIntensity: 0.48,
    normalMap: padNormalTex,
    normalScale: new THREE.Vector2(0.32, 0.32),
  });
  const gloveAccentMat = new THREE.MeshStandardMaterial({ color: '#1E3A8A', roughness: 0.50, metalness: 0.04, envMapIntensity: 0.42 });
  const keeperGloveMat = new THREE.MeshPhysicalMaterial({
    color: '#F1F5F9',
    roughness: 0.38,
    metalness: 0.02,
    clearcoat: 0.22,
    clearcoatRoughness: 0.38,
    envMapIntensity: 0.52,
    normalMap: padNormalTex,
    normalScale: new THREE.Vector2(0.42, 0.42),
  });
  const shoeMat = new THREE.MeshPhysicalMaterial({
    color: '#FFFFFF',
    map: shoeTex,
    roughness: 0.36,
    metalness: 0.04,
    clearcoat: 0.32,
    clearcoatRoughness: 0.30,
    envMapIntensity: 0.52,
  });
  const soleMat = new THREE.MeshStandardMaterial({ color: '#1E293B', roughness: 0.82, envMapIntensity: 0.26 });
  const umpireShoeMat = new THREE.MeshPhysicalMaterial({
    color: '#18181B',
    roughness: 0.40,
    metalness: 0.08,
    clearcoat: 0.28,
    clearcoatRoughness: 0.32,
    envMapIntensity: 0.48,
  });
  const grilleMat = new THREE.MeshStandardMaterial({ color: '#1F2937', roughness: 0.24, metalness: 0.88, envMapIntensity: 0.96 });
  const gripMat = new THREE.MeshStandardMaterial({ color: '#1E293B', roughness: 0.86, envMapIntensity: 0.24 });
  const beltMat = new THREE.MeshStandardMaterial({ color: '#111827', roughness: 0.44, metalness: 0.12, envMapIntensity: 0.42 });
  const buckleMat = new THREE.MeshStandardMaterial({ color: '#E2E8F0', roughness: 0.18, metalness: 0.92, envMapIntensity: 1.05 });
  const navyBandMat = new THREE.MeshStandardMaterial({ color: '#0F172A', roughness: 0.72, envMapIntensity: 0.28 });
  const hairMat = new THREE.MeshStandardMaterial({ color: '#201814', roughness: 0.72, metalness: 0.04, envMapIntensity: 0.24 });

  const faceCleanMat = new THREE.MeshStandardMaterial({
    map: faceCleanTex,
    transparent: true,
    alphaTest: 0.04,
    roughness: 0.52,
    envMapIntensity: 0.28,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
  const faceBeardMat = new THREE.MeshStandardMaterial({
    map: faceBeardTex,
    transparent: true,
    alphaTest: 0.04,
    roughness: 0.56,
    envMapIntensity: 0.26,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
  const jerseyFrontMat = new THREE.MeshStandardMaterial({
    map: jerseyFrontTex,
    transparent: true,
    roughness: 0.64,
    metalness: 0.0,
    envMapIntensity: 0.32,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });
  const umpireFrontMat = new THREE.MeshStandardMaterial({
    map: umpireFrontTex,
    transparent: true,
    roughness: 0.64,
    metalness: 0.0,
    envMapIntensity: 0.32,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });
  const batNgMat = new THREE.MeshStandardMaterial({
    map: batNgTex,
    transparent: true,
    roughness: 0.34,
    metalness: 0.04,
    envMapIntensity: 0.48,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });
  const defaultWillowMat = new THREE.MeshPhysicalMaterial({
    color: '#E6C289',
    normalMap: willowDetail.normalMap,
    normalScale: new THREE.Vector2(0.26, 0.26),
    roughnessMap: willowDetail.roughnessMap,
    roughness: 1.0,
    metalness: 0.02,
    clearcoat: 0.28,
    clearcoatRoughness: 0.36,
    envMapIntensity: 0.58,
  });
  const defaultSkinMat = new THREE.MeshStandardMaterial({
    color: SKIN_TONES[0],
    roughness: 0.54,
    metalness: 0.0,
    envMapIntensity: 0.28,
  });
  const softContactShadowTex = createSoftContactShadowTexture();
  const defaultShadowMat = new THREE.MeshBasicMaterial({
    color: softContactShadowTex ? '#FFFFFF' : '#060B14',
    map: softContactShadowTex ?? undefined,
    transparent: true,
    opacity: softContactShadowTex ? 0.56 : 0.34,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });

  const skinMatCache = new Map<string, THREE.MeshStandardMaterial>([[SKIN_TONES[0], defaultSkinMat]]);
  const hairMatCache = new Map<string, THREE.MeshStandardMaterial>([['#201814', hairMat]]);
  const willowMatCache = new Map<string, THREE.MeshPhysicalMaterial>();
  const ballMatCache = new Map<string, THREE.MeshPhysicalMaterial>();

  const getSkinMaterial = (tone: string) => {
    let mat = skinMatCache.get(tone);
    if (!mat) {
      mat = new THREE.MeshStandardMaterial({
        color: tone,
        roughness: 0.54,
        metalness: 0.0,
        envMapIntensity: 0.28,
      });
      skinMatCache.set(tone, mat);
    }
    return mat;
  };

  const getHairMaterial = (color: string) => {
    let mat = hairMatCache.get(color);
    if (!mat) {
      mat = new THREE.MeshStandardMaterial({
        color,
        roughness: 0.72,
        metalness: 0.04,
        envMapIntensity: 0.22,
      });
      hairMatCache.set(color, mat);
    }
    return mat;
  };

  const getWillowMaterial = (tex?: THREE.CanvasTexture | null) => {
    if (!tex) return defaultWillowMat;
    let mat = willowMatCache.get(tex.uuid);
    if (!mat) {
      mat = new THREE.MeshPhysicalMaterial({
        map: tex,
        normalMap: willowDetail.normalMap,
        normalScale: new THREE.Vector2(0.26, 0.26),
        roughnessMap: willowDetail.roughnessMap,
        roughness: 1.0,
        metalness: 0.02,
        clearcoat: 0.28,
        clearcoatRoughness: 0.36,
        envMapIntensity: 0.58,
      });
      willowMatCache.set(tex.uuid, mat);
    }
    return mat;
  };

  const getBallMaterial = (tex?: THREE.CanvasTexture | null) => {
    const key = tex ? tex.uuid : 'default';
    let mat = ballMatCache.get(key);
    if (!mat) {
      mat = new THREE.MeshPhysicalMaterial({
        color: tex ? '#FFFFFF' : '#F8FAFC',
        map: tex ?? null,
        roughness: 0.22,
        metalness: 0.04,
        clearcoat: 0.80,
        clearcoatRoughness: 0.18,
        envMapIntensity: 0.90,
      });
      ballMatCache.set(key, mat);
    }
    return mat;
  };

  const allGeos: THREE.BufferGeometry[] = [
    torsoGeo, pelvisGeo, neckGeo, headGeo, jawGeo, cheekGeo, noseGeo, earGeo,
    hairCapGeo, hairQuiffGeo, hairSideGeo, faceDecalGeo, chestDecalGeo,
    upperArmGeo, sleeveShortGeo, sleeveLongGeo, forearmGeo, handPalmGeo, fingerGeo,
    thighGeo, kneeGeo, shinGeo, shoeUpperGeo, shoeSoleGeo,
    collarBaseGeo, collarFlapGeo, placketGeo, torsoStripeGeo, thighStripeGeo,
    beltGeo, beltBuckleGeo, shadowDiscGeo,
    helmetShellGeo, helmetFlapGeo, helmetVisorGeo, helmetTrimGeo, helmetNeckGuardGeo,
    grilleBarGeo, grillePostGeo, chinStrapGeo,
    padShinGeo, padBolsterGeo, padKneeRollGeo, padTopWingGeo, padStrapGeo, keeperPadShinGeo,
    glovePalmGeo, gloveCuffGeo, gloveFingerGeo, gloveBarGeo, keeperMittGeo, keeperWebGeo,
    batHandleGeo, batBladeGeo, batDecalGeo,
    capCrownGeo, capBrimGeo, capBadgeGeo,
    umpireBrimGeo, umpireCrownGeo, umpireBandGeo,
    handBallGeo, wristBandGeo, cuffTrimGeo,
    lodLegsGeo, lodTorsoGeo, lodHeadGeo,
  ];

  const allSharedMats: THREE.Material[] = [
    padStrapMat, gloveMat, gloveAccentMat, keeperGloveMat,
    shoeMat, soleMat, umpireShoeMat, grilleMat, gripMat,
    beltMat, buckleMat, navyBandMat, hairMat,
    faceCleanMat, faceBeardMat, jerseyFrontMat, umpireFrontMat, batNgMat,
    defaultWillowMat, defaultSkinMat, defaultShadowMat,
  ];

  const allTextures: THREE.Texture[] = [
    fabricNormalTex, padNormalTex, faceCleanTex, faceBeardTex,
    jerseyFrontTex, umpireFrontTex, shoeTex, batNgTex, softContactShadowTex,
    willowDetail.normalMap, willowDetail.roughnessMap,
  ].filter((t): t is THREE.CanvasTexture | THREE.DataTexture => t !== null);

  const dispose = () => {
    for (const g of allGeos) g.dispose();
    for (const m of allSharedMats) m.dispose();
    for (const m of skinMatCache.values()) {
      if (m !== defaultSkinMat) m.dispose();
    }
    for (const m of hairMatCache.values()) {
      if (m !== hairMat) m.dispose();
    }
    for (const m of willowMatCache.values()) m.dispose();
    for (const m of ballMatCache.values()) m.dispose();
    for (const t of allTextures) t.dispose();
  };

  return {
    fabricNormalTex, padNormalTex, faceCleanTex, faceBeardTex,
    jerseyFrontTex, umpireFrontTex, shoeTex, batNgTex,
    torsoGeo, pelvisGeo, neckGeo, headGeo, jawGeo, cheekGeo, noseGeo, earGeo,
    hairCapGeo, hairQuiffGeo, hairSideGeo, faceDecalGeo, chestDecalGeo,
    upperArmGeo, sleeveShortGeo, sleeveLongGeo, forearmGeo, handPalmGeo, fingerGeo,
    thighGeo, kneeGeo, shinGeo, shoeUpperGeo, shoeSoleGeo,
    collarBaseGeo, collarFlapGeo, placketGeo, torsoStripeGeo, thighStripeGeo,
    beltGeo, beltBuckleGeo, shadowDiscGeo,
    helmetShellGeo, helmetFlapGeo, helmetVisorGeo, helmetTrimGeo, helmetNeckGuardGeo,
    grilleBarGeo, grillePostGeo, chinStrapGeo,
    padShinGeo, padBolsterGeo, padKneeRollGeo, padTopWingGeo, padStrapGeo, keeperPadShinGeo,
    glovePalmGeo, gloveCuffGeo, gloveFingerGeo, gloveBarGeo, keeperMittGeo, keeperWebGeo,
    batHandleGeo, batBladeGeo, batDecalGeo,
    capCrownGeo, capBrimGeo, capBadgeGeo,
    umpireBrimGeo, umpireCrownGeo, umpireBandGeo,
    handBallGeo, wristBandGeo, cuffTrimGeo,
    lodLegsGeo, lodTorsoGeo, lodHeadGeo,
    padStrapMat, gloveMat, gloveAccentMat, keeperGloveMat,
    shoeMat, soleMat, umpireShoeMat, grilleMat, gripMat,
    beltMat, buckleMat, navyBandMat, hairMat,
    faceCleanMat, faceBeardMat, jerseyFrontMat, umpireFrontMat, batNgMat,
    defaultWillowMat, defaultSkinMat, defaultShadowMat,
    ballMatCache, skinMatCache, hairMatCache, willowMatCache,
    getSkinMaterial, getHairMaterial, getWillowMaterial, getBallMaterial, dispose,
  };
}
