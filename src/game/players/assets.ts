import * as THREE from 'three';

/**
 * Shared procedural PBR textures, sculpted anatomical geometries, and base materials
 * pooled across all cricket players to eliminate duplicate geometry/VRAM and minimize
 * shader/state switches on mobile GPUs.
 *
 * Coordinate convention:
 * - Standing player feet rest flush at y = 0.000m (sole bottom of cricket shoe).
 * - Forward direction is +Z (matching existing cricket3DScene actor orientation).
 * - Total upright adult height ≈ 1.77m (head crown) / 1.80m (helmet/hat top).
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
  neckOffsetY: 0.24,
  headOffsetY: 0.09,
  shoulderOffsetX: 0.23,
  shoulderOffsetY: 0.17,
  upperArmLen: 0.28,
  forearmLen: 0.25,
} as const;

export const SKIN_TONES = ['#8C5B3E', '#9D6D50', '#77492E', '#B07D5B', '#6B3F26'] as const;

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
      // Fine athletic knit cross-weave
      const wx = Math.sin((x / 128) * Math.PI * 32);
      const wy = Math.sin((y / 128) * Math.PI * 32);
      const checker = ((x >> 1) + (y >> 1)) & 1 ? 1 : -1;
      const nx = Math.round(128 + wx * 16 + checker * 6);
      const ny = Math.round(128 + wy * 16 - checker * 5);
      const idx = (y * 128 + x) * 4;
      d[idx] = nx;
      d[idx + 1] = ny;
      d[idx + 2] = 242;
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

function createFabricRoughnessTexture(): THREE.CanvasTexture | null {
  const res = makeCanvas(128, 128);
  if (!res) return null;
  const [c, ctx] = res;
  ctx.fillStyle = '#C8C8C8';
  ctx.fillRect(0, 0, 128, 128);
  for (let y = 0; y < 128; y += 2) {
    for (let x = 0; x < 128; x += 2) {
      const v = 188 + (((x * 13 + y * 7) % 19) - 9) * 2;
      ctx.fillStyle = `rgb(${v},${v},${v})`;
      ctx.fillRect(x, y, 2, 2);
    }
  }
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
      // Ribbed vertical bolster stitching & subtle leather grain
      const rib = Math.cos(((x % 32) / 32) * Math.PI * 2);
      const grain = Math.sin(x * 1.9 + y * 0.7) * Math.cos(y * 1.4) * 5;
      const nx = Math.round(128 + rib * 28 + grain);
      const ny = Math.round(128 + grain * 0.8);
      const idx = (y * 128 + x) * 4;
      d[idx] = nx;
      d[idx + 1] = ny;
      d[idx + 2] = 240;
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

function createFaceFeatureTexture(): THREE.CanvasTexture | null {
  const res = makeCanvas(128, 128);
  if (!res) return null;
  const [c, ctx] = res;
  ctx.clearRect(0, 0, 128, 128);

  // Subtle shading around eye sockets & jaw
  ctx.fillStyle = 'rgba(28, 16, 10, 0.22)';
  ctx.beginPath();
  ctx.ellipse(42, 48, 14, 7, 0, 0, Math.PI * 2);
  ctx.ellipse(86, 48, 14, 7, 0, 0, Math.PI * 2);
  ctx.fill();

  // Natural dark eyebrows
  ctx.strokeStyle = 'rgba(24, 18, 15, 0.92)';
  ctx.lineWidth = 4.2;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(29, 39);
  ctx.quadraticCurveTo(42, 34, 54, 40);
  ctx.moveTo(74, 40);
  ctx.quadraticCurveTo(86, 34, 99, 39);
  ctx.stroke();

  // Eyes (sclera + dark iris + subtle highlight)
  for (const ex of [42, 86]) {
    ctx.fillStyle = '#F3EFEA';
    ctx.beginPath();
    ctx.ellipse(ex, 49, 8.2, 4.4, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#241811';
    ctx.beginPath();
    ctx.arc(ex, 49, 3.6, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    ctx.beginPath();
    ctx.arc(ex - 1.2, 47.6, 1.1, 0, Math.PI * 2);
    ctx.fill();
  }

  // Subtle nose bridge shadow & nostrils
  ctx.fillStyle = 'rgba(38, 22, 14, 0.25)';
  ctx.beginPath();
  ctx.ellipse(59, 73, 3.2, 2.2, 0.2, 0, Math.PI * 2);
  ctx.ellipse(69, 73, 3.2, 2.2, -0.2, 0, Math.PI * 2);
  ctx.fill();

  // Natural mouth / lips
  ctx.fillStyle = 'rgba(116, 68, 56, 0.72)';
  ctx.beginPath();
  ctx.moveTo(50, 91);
  ctx.quadraticCurveTo(64, 95, 78, 91);
  ctx.quadraticCurveTo(64, 100, 50, 91);
  ctx.fill();

  ctx.strokeStyle = 'rgba(54, 28, 20, 0.55)';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(49, 91);
  ctx.quadraticCurveTo(64, 93.5, 79, 91);
  ctx.stroke();

  // Very light natural jaw stubble gradient
  const grad = ctx.createLinearGradient(0, 82, 0, 124);
  grad.addColorStop(0, 'rgba(28, 22, 19, 0)');
  grad.addColorStop(0.55, 'rgba(28, 22, 19, 0.16)');
  grad.addColorStop(1, 'rgba(28, 22, 19, 0.28)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.ellipse(64, 104, 38, 24, 0, 0, Math.PI * 2);
  ctx.fill();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createShoeAlbedoTexture(): THREE.CanvasTexture | null {
  const res = makeCanvas(128, 128);
  if (!res) return null;
  const [c, ctx] = res;
  ctx.fillStyle = '#F1F5F9';
  ctx.fillRect(0, 0, 128, 128);
  // Subtle athletic navy heel accent & lace strip
  ctx.fillStyle = '#1E293B';
  ctx.fillRect(0, 92, 128, 36);
  ctx.fillStyle = '#38BDF8';
  ctx.fillRect(0, 84, 128, 8);
  ctx.fillStyle = '#CBD5E1';
  ctx.fillRect(0, 42, 128, 4);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function buildSculptedTorsoGeometry(): THREE.BufferGeometry {
  // Athletic V-taper chest lathe profile (slightly flattened front-to-back via scale)
  const pts = [
    new THREE.Vector2(0.01, -0.02),
    new THREE.Vector2(0.165, -0.01),
    new THREE.Vector2(0.168, 0.06),
    new THREE.Vector2(0.184, 0.18),
    new THREE.Vector2(0.212, 0.30),
    new THREE.Vector2(0.218, 0.38),
    new THREE.Vector2(0.192, 0.44),
    new THREE.Vector2(0.088, 0.46),
    new THREE.Vector2(0.01, 0.465),
  ];
  const geo = new THREE.LatheGeometry(pts, 14);
  geo.scale(1.06, 1.0, 0.64);
  geo.computeVertexNormals();
  return geo;
}

function buildPelvisGeometry(): THREE.BufferGeometry {
  const pts = [
    new THREE.Vector2(0.01, -0.09),
    new THREE.Vector2(0.14, -0.08),
    new THREE.Vector2(0.175, -0.02),
    new THREE.Vector2(0.178, 0.05),
    new THREE.Vector2(0.164, 0.10),
    new THREE.Vector2(0.01, 0.105),
  ];
  const geo = new THREE.LatheGeometry(pts, 12);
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
  radialSegs = 10
): THREE.BufferGeometry {
  const pts = [
    new THREE.Vector2(0.005, 0.0),
    new THREE.Vector2(topR * 0.92, -0.01 * len),
    new THREE.Vector2(topR, -0.08 * len),
    new THREE.Vector2(midR, -midT * len),
    new THREE.Vector2(botR * 1.04, -0.84 * len),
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
  // Foot joint sits at y = 0.080m above ground -> sole bottom MUST sit at y = -0.080m!
  const shape = new THREE.Shape();
  shape.moveTo(-0.048, -0.068);
  shape.quadraticCurveTo(-0.052, 0.04, -0.046, 0.115);
  shape.quadraticCurveTo(-0.036, 0.172, 0.0, 0.178);
  shape.quadraticCurveTo(0.038, 0.172, 0.048, 0.115);
  shape.quadraticCurveTo(0.054, 0.04, 0.048, -0.068);
  shape.quadraticCurveTo(0.0, -0.082, -0.048, -0.068);

  const soleGeo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.022,
    bevelEnabled: true,
    bevelThickness: 0.003,
    bevelSize: 0.003,
    bevelSegments: 1,
    curveSegments: 6,
  });
  // Rotate so shape lies flat in XZ plane (+Y shape -> +Z forward), extrusion goes downward to -0.080
  soleGeo.rotateX(Math.PI / 2);
  soleGeo.computeBoundingBox();
  if (soleGeo.boundingBox) {
    // Place bottom of sole exactly at y = -0.080m
    soleGeo.translate(0, -0.080 - soleGeo.boundingBox.min.y, 0);
  }
  soleGeo.computeVertexNormals();

  const upperGeo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.048,
    bevelEnabled: true,
    bevelThickness: 0.012,
    bevelSize: 0.004,
    bevelSegments: 1,
    curveSegments: 5,
  });
  upperGeo.rotateX(Math.PI / 2);
  // Taper toe box slightly downward for realistic athletic shoe silhouette
  const pos = upperGeo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const z = pos.getZ(i);
    const y = pos.getY(i);
    if (z > 0.04 && y < 0) {
      const toeFrac = THREE.MathUtils.clamp((z - 0.04) / 0.14, 0, 1);
      pos.setY(i, y + toeFrac * 0.024);
    }
  }
  upperGeo.computeBoundingBox();
  if (upperGeo.boundingBox) {
    // Rest cleanly atop sole (-0.056)
    upperGeo.translate(0, -0.058 - upperGeo.boundingBox.min.y, 0);
  }
  upperGeo.computeVertexNormals();

  return { upperGeo, soleGeo };
}

function buildCricketBatBladeGeometry(): THREE.BufferGeometry {
  // Real English willow profile with beveled edges and central spine ridge
  const shape = new THREE.Shape();
  shape.moveTo(-0.054, -0.016); // flat striking face left
  shape.lineTo(0.054, -0.016);  // flat striking face right
  shape.lineTo(0.054, 0.012);   // right edge shoulder
  shape.lineTo(0.009, 0.036);   // spine right bevel
  shape.lineTo(0.0, 0.038);     // spine peak
  shape.lineTo(-0.009, 0.036);  // spine left bevel
  shape.lineTo(-0.054, 0.012);  // left edge shoulder
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.54,
    bevelEnabled: true,
    bevelThickness: 0.008,
    bevelSize: 0.004,
    bevelSegments: 1,
  });
  // Extrude runs along +Z; rotate so blade hangs down along -Y, striking face facing +Z
  geo.rotateX(Math.PI / 2);
  geo.translate(0, -0.24, 0);
  // Flip Z so flat face points toward +Z
  geo.rotateY(Math.PI);
  geo.computeVertexNormals();
  return geo;
}

function buildBattingPadShieldGeometry(width = 0.088, height = 0.44): THREE.BufferGeometry {
  // Curved semi-cylindrical vertical shin guard wrapping front of lower leg
  const geo = new THREE.CylinderGeometry(
    width,
    width * 0.88,
    height,
    10,
    1,
    false,
    -Math.PI * 0.48,
    Math.PI * 0.96
  );
  // Orient curved outer shield toward +Z
  geo.scale(1.06, 1.0, 0.62);
  geo.computeVertexNormals();
  return geo;
}

function buildHelmetVisorGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-0.105, 0);
  shape.quadraticCurveTo(0, 0.095, 0.105, 0);
  shape.quadraticCurveTo(0, 0.018, -0.105, 0);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.012,
    bevelEnabled: true,
    bevelThickness: 0.004,
    bevelSize: 0.003,
    bevelSegments: 1,
    curveSegments: 8,
  });
  geo.rotateX(-Math.PI / 2 + 0.16);
  geo.computeVertexNormals();
  return geo;
}

function buildBatFaceDecalUVs(geo: THREE.BufferGeometry): void {
  // Simple planar projection so willow grain texture aligns vertically down the bat blade
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  if (!uv) return;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    uv.setXY(i, (x + 0.06) / 0.12, (y + 0.80) / 0.58);
  }
  uv.needsUpdate = true;
}

function buildDistantFielderSilhouetteGeometry(): {
  legsGeo: THREE.BufferGeometry;
  torsoGeo: THREE.BufferGeometry;
  headGeo: THREE.BufferGeometry;
} {
  // Ultra-lightweight (~100 tris total) merged silhouettes for fielders beyond 28m
  const legsGeo = new THREE.CylinderGeometry(0.145, 0.115, 0.86, 6);
  legsGeo.translate(0, 0.43, 0);
  const torsoGeo = new THREE.CylinderGeometry(0.24, 0.175, 0.62, 6);
  torsoGeo.scale(1.04, 1.0, 0.68);
  torsoGeo.translate(0, 1.18, 0);
  const headGeo = new THREE.SphereGeometry(0.135, 6, 5);
  headGeo.translate(0, 1.62, 0);
  return { legsGeo, torsoGeo, headGeo };
}

export interface SharedPlayerAssets {
  // Procedural shared textures
  fabricNormalTex: THREE.CanvasTexture | null;
  fabricRoughnessTex: THREE.CanvasTexture | null;
  padNormalTex: THREE.CanvasTexture | null;
  faceTex: THREE.CanvasTexture | null;
  shoeTex: THREE.CanvasTexture | null;

  // Shared sculpted body geometries
  torsoGeo: THREE.BufferGeometry;
  pelvisGeo: THREE.BufferGeometry;
  neckGeo: THREE.BufferGeometry;
  headGeo: THREE.BufferGeometry;
  jawGeo: THREE.BufferGeometry;
  noseGeo: THREE.BufferGeometry;
  earGeo: THREE.BufferGeometry;
  hairCapGeo: THREE.BufferGeometry;
  faceDecalGeo: THREE.BufferGeometry;
  upperArmGeo: THREE.BufferGeometry;
  sleeveGeo: THREE.BufferGeometry;
  forearmGeo: THREE.BufferGeometry;
  handGeo: THREE.BufferGeometry;
  fingerGeo: THREE.BufferGeometry;
  thighGeo: THREE.BufferGeometry;
  kneeGeo: THREE.BufferGeometry;
  shinGeo: THREE.BufferGeometry;
  shoeUpperGeo: THREE.BufferGeometry;
  shoeSoleGeo: THREE.BufferGeometry;
  collarRingGeo: THREE.BufferGeometry;
  beltGeo: THREE.BufferGeometry;
  shadowDiscGeo: THREE.BufferGeometry;

  // Shared equipment geometries
  helmetShellGeo: THREE.BufferGeometry;
  helmetFlapGeo: THREE.BufferGeometry;
  helmetVisorGeo: THREE.BufferGeometry;
  helmetNeckGuardGeo: THREE.BufferGeometry;
  grilleBarGeo: THREE.BufferGeometry;
  grillePostGeo: THREE.BufferGeometry;
  chinStrapGeo: THREE.BufferGeometry;
  padShinGeo: THREE.BufferGeometry;
  padKneeRollGeo: THREE.BufferGeometry;
  padTopWingGeo: THREE.BufferGeometry;
  padStrapGeo: THREE.BufferGeometry;
  keeperPadShinGeo: THREE.BufferGeometry;
  glovePalmGeo: THREE.BufferGeometry;
  gloveCuffGeo: THREE.BufferGeometry;
  gloveRollGeo: THREE.BufferGeometry;
  keeperMittGeo: THREE.BufferGeometry;
  keeperWebGeo: THREE.BufferGeometry;
  batHandleGeo: THREE.BufferGeometry;
  batBladeGeo: THREE.BufferGeometry;
  capCrownGeo: THREE.BufferGeometry;
  capBrimGeo: THREE.BufferGeometry;
  umpireBrimGeo: THREE.BufferGeometry;
  umpireCrownGeo: THREE.BufferGeometry;
  umpireBandGeo: THREE.BufferGeometry;
  handBallGeo: THREE.BufferGeometry;
  wristBandGeo: THREE.BufferGeometry;

  // Distant fielder LOD geometries
  lodLegsGeo: THREE.BufferGeometry;
  lodTorsoGeo: THREE.BufferGeometry;
  lodHeadGeo: THREE.BufferGeometry;

  // Shared immutable materials
  padMat: THREE.MeshStandardMaterial;
  padStrapMat: THREE.MeshStandardMaterial;
  gloveMat: THREE.MeshStandardMaterial;
  gloveAccentMat: THREE.MeshStandardMaterial;
  keeperGloveMat: THREE.MeshStandardMaterial;
  shoeMat: THREE.MeshStandardMaterial;
  soleMat: THREE.MeshStandardMaterial;
  grilleMat: THREE.MeshStandardMaterial;
  gripMat: THREE.MeshStandardMaterial;
  beltMat: THREE.MeshStandardMaterial;
  hairMat: THREE.MeshStandardMaterial;
  faceDecalMat: THREE.MeshBasicMaterial | THREE.MeshStandardMaterial;
  defaultWillowMat: THREE.MeshStandardMaterial;
  defaultSkinMat: THREE.MeshStandardMaterial;
  defaultShadowMat: THREE.MeshBasicMaterial;
  ballMatCache: Map<string, THREE.MeshPhysicalMaterial>;
  skinMatCache: Map<string, THREE.MeshStandardMaterial>;
  hairMatCache: Map<string, THREE.MeshStandardMaterial>;
  willowMatCache: Map<string, THREE.MeshStandardMaterial>;

  // Helpers
  getSkinMaterial: (tone: string) => THREE.MeshStandardMaterial;
  getHairMaterial: (color: string) => THREE.MeshStandardMaterial;
  getWillowMaterial: (tex?: THREE.CanvasTexture | null) => THREE.MeshStandardMaterial;
  getBallMaterial: (tex?: THREE.CanvasTexture | null) => THREE.MeshPhysicalMaterial;
  dispose: () => void;
}

export function createSharedPlayerAssets(): SharedPlayerAssets {
  const fabricNormalTex = createFabricNormalTexture();
  const fabricRoughnessTex = createFabricRoughnessTexture();
  const padNormalTex = createPadNormalTexture();
  const faceTex = createFaceFeatureTexture();
  const shoeTex = createShoeAlbedoTexture();

  const torsoGeo = buildSculptedTorsoGeometry();
  const pelvisGeo = buildPelvisGeometry();
  const neckGeo = new THREE.CylinderGeometry(0.052, 0.062, 0.11, 10);
  neckGeo.translate(0, 0.045, 0);

  const headGeo = new THREE.SphereGeometry(0.106, 14, 12);
  headGeo.scale(0.90, 1.05, 0.96);
  const jawGeo = new THREE.SphereGeometry(0.072, 10, 8);
  jawGeo.scale(0.96, 0.92, 0.92);
  const noseGeo = new THREE.ConeGeometry(0.017, 0.048, 6);
  noseGeo.rotateX(Math.PI * 0.42);
  const earGeo = new THREE.SphereGeometry(0.022, 6, 5);
  earGeo.scale(0.45, 1.15, 0.85);
  const hairCapGeo = new THREE.SphereGeometry(0.111, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.56);
  hairCapGeo.scale(0.92, 1.04, 0.99);

  // Subtle curved front face decal plane projected slightly outside head surface
  const faceDecalGeo = new THREE.CylinderGeometry(
    0.101,
    0.094,
    0.145,
    10,
    1,
    true,
    -Math.PI * 0.34,
    Math.PI * 0.68
  );
  faceDecalGeo.scale(0.91, 1.0, 0.97);

  const upperArmGeo = buildTaperedLimbGeometry(
    0.058,
    0.052,
    0.043,
    PLAYER_BONE_METRICS.upperArmLen,
    0.45,
    10
  );
  const sleeveGeo = buildTaperedLimbGeometry(0.069, 0.066, 0.058, 0.21, 0.48, 10);
  const forearmGeo = buildTaperedLimbGeometry(
    0.045,
    0.042,
    0.032,
    PLAYER_BONE_METRICS.forearmLen,
    0.34,
    9
  );
  const handGeo = new THREE.BoxGeometry(0.064, 0.082, 0.042);
  handGeo.translate(0, -0.042, 0);
  const fingerGeo = new THREE.CylinderGeometry(0.011, 0.012, 0.085, 6);
  fingerGeo.translate(0, -0.042, 0);

  const thighGeo = buildTaperedLimbGeometry(
    0.096,
    0.086,
    0.068,
    PLAYER_BONE_METRICS.thighLen,
    0.38,
    10
  );
  const kneeGeo = new THREE.SphereGeometry(0.066, 9, 8);
  const shinGeo = buildTaperedLimbGeometry(
    0.067,
    0.072,
    0.046,
    PLAYER_BONE_METRICS.shinLen,
    0.32,
    10
  );

  const { upperGeo: shoeUpperGeo, soleGeo: shoeSoleGeo } = buildCricketShoeGeometry();

  const collarRingGeo = new THREE.TorusGeometry(0.092, 0.016, 6, 12);
  collarRingGeo.rotateX(Math.PI / 2);
  collarRingGeo.scale(1.0, 0.85, 0.78);

  const beltGeo = new THREE.CylinderGeometry(0.172, 0.172, 0.044, 12);
  beltGeo.scale(1.05, 1.0, 0.67);

  const shadowDiscGeo = new THREE.PlaneGeometry(1.16, 1.16);
  shadowDiscGeo.rotateX(-Math.PI / 2);

  // Batting helmet with flared side flaps, peak visor, rear neck guard & steel grille
  const helmetShellGeo = new THREE.SphereGeometry(0.132, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.60);
  helmetShellGeo.scale(0.95, 1.03, 1.05);
  const helmetFlapGeo = new THREE.BoxGeometry(0.024, 0.115, 0.115);
  const helmetVisorGeo = buildHelmetVisorGeometry();
  const helmetNeckGuardGeo = new THREE.CylinderGeometry(
    0.112,
    0.122,
    0.065,
    10,
    1,
    false,
    Math.PI * 0.65,
    Math.PI * 0.70
  );
  const grilleBarGeo = new THREE.TorusGeometry(0.118, 0.0055, 6, 14, Math.PI * 0.76);
  grilleBarGeo.rotateX(Math.PI / 2);
  grilleBarGeo.rotateZ(-Math.PI * 0.12);
  grilleBarGeo.rotateY(Math.PI * 0.5);
  const grillePostGeo = new THREE.CylinderGeometry(0.0045, 0.0045, 0.105, 5);
  const chinStrapGeo = new THREE.TorusGeometry(0.108, 0.006, 5, 12, Math.PI * 0.88);
  chinStrapGeo.rotateZ(Math.PI * 1.06);

  // Batting & Keeper leg guards
  const padShinGeo = buildBattingPadShieldGeometry(0.094, 0.43);
  const padKneeRollGeo = new THREE.BoxGeometry(0.168, 0.115, 0.088);
  const padTopWingGeo = new THREE.BoxGeometry(0.162, 0.135, 0.068);
  const padStrapGeo = new THREE.TorusGeometry(0.072, 0.011, 5, 12, Math.PI * 1.15);
  padStrapGeo.rotateX(Math.PI / 2);
  padStrapGeo.rotateZ(Math.PI * 0.92);
  const keeperPadShinGeo = buildBattingPadShieldGeometry(0.114, 0.45);

  // Batting gloves & oversized keeper webbing gloves
  const glovePalmGeo = new THREE.BoxGeometry(0.078, 0.095, 0.058);
  glovePalmGeo.translate(0, -0.044, 0);
  const gloveCuffGeo = new THREE.CylinderGeometry(0.048, 0.044, 0.064, 9);
  const gloveRollGeo = new THREE.BoxGeometry(0.082, 0.022, 0.036);
  const keeperMittGeo = new THREE.SphereGeometry(0.074, 10, 8);
  keeperMittGeo.scale(1.08, 1.32, 0.56);
  const keeperWebGeo = new THREE.BoxGeometry(0.066, 0.085, 0.024);

  // Real willow cricket bat geometry
  const batHandleGeo = new THREE.CylinderGeometry(0.016, 0.019, 0.27, 8);
  batHandleGeo.translate(0, -0.10, 0);
  const batBladeGeo = buildCricketBatBladeGeometry();
  buildBatFaceDecalUVs(batBladeGeo);

  // Team cap & umpire wide-brim hat
  const capCrownGeo = new THREE.SphereGeometry(0.117, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.54);
  capCrownGeo.scale(0.94, 0.98, 1.04);
  const capBrimGeo = buildHelmetVisorGeometry();
  const umpireBrimGeo = new THREE.CylinderGeometry(0.24, 0.24, 0.018, 18);
  const umpireCrownGeo = new THREE.CylinderGeometry(0.098, 0.115, 0.098, 14);
  const umpireBandGeo = new THREE.CylinderGeometry(0.117, 0.118, 0.022, 14);

  const handBallGeo = new THREE.SphereGeometry(0.046, 12, 10);
  const wristBandGeo = new THREE.CylinderGeometry(0.039, 0.037, 0.042, 8);

  const { legsGeo: lodLegsGeo, torsoGeo: lodTorsoGeo, headGeo: lodHeadGeo } =
    buildDistantFielderSilhouetteGeometry();

  // Shared immutable materials
  const padMat = new THREE.MeshStandardMaterial({
    color: '#F1F5F9',
    roughness: 0.46,
    metalness: 0.02,
    normalMap: padNormalTex,
    normalScale: new THREE.Vector2(0.55, 0.55),
  });
  const padStrapMat = new THREE.MeshStandardMaterial({
    color: '#CBD5E1',
    roughness: 0.68,
  });
  const gloveMat = new THREE.MeshStandardMaterial({
    color: '#F8FAFC',
    roughness: 0.48,
    normalMap: padNormalTex,
    normalScale: new THREE.Vector2(0.35, 0.35),
  });
  const gloveAccentMat = new THREE.MeshStandardMaterial({
    color: '#0F172A',
    roughness: 0.55,
  });
  const keeperGloveMat = new THREE.MeshStandardMaterial({
    color: '#E2E8F0',
    roughness: 0.44,
    normalMap: padNormalTex,
    normalScale: new THREE.Vector2(0.45, 0.45),
  });
  const shoeMat = new THREE.MeshStandardMaterial({
    color: '#FFFFFF',
    map: shoeTex,
    roughness: 0.44,
    metalness: 0.04,
  });
  const soleMat = new THREE.MeshStandardMaterial({
    color: '#1E293B',
    roughness: 0.85,
  });
  const grilleMat = new THREE.MeshStandardMaterial({
    color: '#334155',
    roughness: 0.32,
    metalness: 0.78,
  });
  const gripMat = new THREE.MeshStandardMaterial({
    color: '#111827',
    roughness: 0.88,
  });
  const beltMat = new THREE.MeshStandardMaterial({
    color: '#0F172A',
    roughness: 0.52,
    metalness: 0.12,
  });
  const hairMat = new THREE.MeshStandardMaterial({
    color: '#1C1917',
    roughness: 0.88,
  });
  const faceDecalMat = new THREE.MeshStandardMaterial({
    map: faceTex,
    transparent: true,
    alphaTest: 0.05,
    roughness: 0.62,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
  const defaultWillowMat = new THREE.MeshStandardMaterial({
    color: '#E3BE86',
    roughness: 0.40,
    metalness: 0.02,
  });
  const defaultSkinMat = new THREE.MeshStandardMaterial({
    color: SKIN_TONES[0],
    roughness: 0.66,
    metalness: 0.01,
  });
  const defaultShadowMat = new THREE.MeshBasicMaterial({
    color: '#060B14',
    transparent: true,
    opacity: 0.40,
    depthWrite: false,
  });

  const skinMatCache = new Map<string, THREE.MeshStandardMaterial>([[SKIN_TONES[0], defaultSkinMat]]);
  const hairMatCache = new Map<string, THREE.MeshStandardMaterial>([['#1C1917', hairMat]]);
  const willowMatCache = new Map<string, THREE.MeshStandardMaterial>();
  const ballMatCache = new Map<string, THREE.MeshPhysicalMaterial>();

  const getSkinMaterial = (tone: string) => {
    let mat = skinMatCache.get(tone);
    if (!mat) {
      mat = new THREE.MeshStandardMaterial({ color: tone, roughness: 0.66, metalness: 0.01 });
      skinMatCache.set(tone, mat);
    }
    return mat;
  };

  const getHairMaterial = (color: string) => {
    let mat = hairMatCache.get(color);
    if (!mat) {
      mat = new THREE.MeshStandardMaterial({ color, roughness: 0.88 });
      hairMatCache.set(color, mat);
    }
    return mat;
  };

  const getWillowMaterial = (tex?: THREE.CanvasTexture | null) => {
    if (!tex) return defaultWillowMat;
    let mat = willowMatCache.get(tex.uuid);
    if (!mat) {
      mat = new THREE.MeshStandardMaterial({
        map: tex,
        roughness: 0.36,
        metalness: 0.02,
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
        color: tex ? '#FFFFFF' : '#B91C1C',
        map: tex ?? null,
        roughness: 0.25,
        clearcoat: 0.72,
      });
      ballMatCache.set(key, mat);
    }
    return mat;
  };

  const allGeos: THREE.BufferGeometry[] = [
    torsoGeo,
    pelvisGeo,
    neckGeo,
    headGeo,
    jawGeo,
    noseGeo,
    earGeo,
    hairCapGeo,
    faceDecalGeo,
    upperArmGeo,
    sleeveGeo,
    forearmGeo,
    handGeo,
    fingerGeo,
    thighGeo,
    kneeGeo,
    shinGeo,
    shoeUpperGeo,
    shoeSoleGeo,
    collarRingGeo,
    beltGeo,
    shadowDiscGeo,
    helmetShellGeo,
    helmetFlapGeo,
    helmetVisorGeo,
    helmetNeckGuardGeo,
    grilleBarGeo,
    grillePostGeo,
    chinStrapGeo,
    padShinGeo,
    padKneeRollGeo,
    padTopWingGeo,
    padStrapGeo,
    keeperPadShinGeo,
    glovePalmGeo,
    gloveCuffGeo,
    gloveRollGeo,
    keeperMittGeo,
    keeperWebGeo,
    batHandleGeo,
    batBladeGeo,
    capCrownGeo,
    capBrimGeo,
    umpireBrimGeo,
    umpireCrownGeo,
    umpireBandGeo,
    handBallGeo,
    wristBandGeo,
    lodLegsGeo,
    lodTorsoGeo,
    lodHeadGeo,
  ];

  const allSharedMats: THREE.Material[] = [
    padMat,
    padStrapMat,
    gloveMat,
    gloveAccentMat,
    keeperGloveMat,
    shoeMat,
    soleMat,
    grilleMat,
    gripMat,
    beltMat,
    hairMat,
    faceDecalMat,
    defaultWillowMat,
    defaultSkinMat,
    defaultShadowMat,
  ];

  const allTextures = [fabricNormalTex, fabricRoughnessTex, padNormalTex, faceTex, shoeTex].filter(
    (t): t is THREE.CanvasTexture => t !== null
  );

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
    fabricNormalTex,
    fabricRoughnessTex,
    padNormalTex,
    faceTex,
    shoeTex,
    torsoGeo,
    pelvisGeo,
    neckGeo,
    headGeo,
    jawGeo,
    noseGeo,
    earGeo,
    hairCapGeo,
    faceDecalGeo,
    upperArmGeo,
    sleeveGeo,
    forearmGeo,
    handGeo,
    fingerGeo,
    thighGeo,
    kneeGeo,
    shinGeo,
    shoeUpperGeo,
    shoeSoleGeo,
    collarRingGeo,
    beltGeo,
    shadowDiscGeo,
    helmetShellGeo,
    helmetFlapGeo,
    helmetVisorGeo,
    helmetNeckGuardGeo,
    grilleBarGeo,
    grillePostGeo,
    chinStrapGeo,
    padShinGeo,
    padKneeRollGeo,
    padTopWingGeo,
    padStrapGeo,
    keeperPadShinGeo,
    glovePalmGeo,
    gloveCuffGeo,
    gloveRollGeo,
    keeperMittGeo,
    keeperWebGeo,
    batHandleGeo,
    batBladeGeo,
    capCrownGeo,
    capBrimGeo,
    umpireBrimGeo,
    umpireCrownGeo,
    umpireBandGeo,
    handBallGeo,
    wristBandGeo,
    lodLegsGeo,
    lodTorsoGeo,
    lodHeadGeo,
    padMat,
    padStrapMat,
    gloveMat,
    gloveAccentMat,
    keeperGloveMat,
    shoeMat,
    soleMat,
    grilleMat,
    gripMat,
    beltMat,
    hairMat,
    faceDecalMat,
    defaultWillowMat,
    defaultSkinMat,
    defaultShadowMat,
    ballMatCache,
    skinMatCache,
    hairMatCache,
    willowMatCache,
    getSkinMaterial,
    getHairMaterial,
    getWillowMaterial,
    getBallMaterial,
    dispose,
  };
}
