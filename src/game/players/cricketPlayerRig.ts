import * as THREE from 'three';
import { PLAYER_BONE_METRICS, SKIN_TONES, type SharedPlayerAssets } from './assets';
import type {
  BuiltCricketPlayer,
  CricketSkeleton,
  PlayerBuildOptions,
  PlayerMaterials,
  PlayerRole,
} from './types';

/**
 * Computes a high-contrast accent color for jersey side flanks, trouser stripes,
 * and collar trim. Preserves vivid team secondary colors (e.g. gold on green) and
 * lifts overly dark secondaries into a crisp lighter tint of the primary kit color
 * (matching the bright cyan stripes on the royal-blue reference uniform).
 */
export function deriveAccentColor(
  primaryHex: string,
  secondaryHex?: string,
  target = new THREE.Color()
): THREE.Color {
  const primary = new THREE.Color(primaryHex);
  const pHsl = { h: 0, s: 0, l: 0 };
  primary.getHSL(pHsl);

  if (secondaryHex) {
    const sec = new THREE.Color(secondaryHex);
    const sHsl = { h: 0, s: 0, l: 0 };
    sec.getHSL(sHsl);
    // Keep secondary only when it reads crisply (bright enough on dark/mid kits, or dark on light kits)
    const hueDiff = Math.min(Math.abs(sHsl.h - pHsl.h), 1 - Math.abs(sHsl.h - pHsl.h));
    const brightAccent = sHsl.l >= 0.42 && (Math.abs(sHsl.l - pHsl.l) > 0.14 || hueDiff > 0.06);
    const darkOnLight = pHsl.l > 0.65 && sHsl.l < 0.35;
    if (brightAccent || darkOnLight) {
      return target.copy(sec);
    }
  }

  // Otherwise lift primary toward a vibrant cyan/pastel trim matching reference readability
  const liftedL = Math.min(0.76, Math.max(0.58, pHsl.l + 0.24));
  const shiftedH = pHsl.h > 0.56 && pHsl.h < 0.72 ? Math.max(0.52, pHsl.h - 0.06) : pHsl.h;
  target.setHSL(shiftedH, Math.min(0.95, Math.max(0.65, pHsl.s)), liftedL);
  return target;
}

function attachBattingHelmet(
  head: THREE.Group,
  assets: SharedPlayerAssets,
  helmetMat: THREE.MeshStandardMaterial
): void {
  const helmetGroup = new THREE.Group();
  helmetGroup.name = 'equipment_helmet';

  const shell = new THREE.Mesh(assets.helmetShellGeo, helmetMat);
  shell.position.set(0, 0.042, -0.008);
  shell.castShadow = true;
  helmetGroup.add(shell);

  // Dark rubber comfort rim along lower helmet edge
  const trim = new THREE.Mesh(assets.helmetTrimGeo, assets.gripMat);
  trim.position.set(0, 0.022, -0.008);
  helmetGroup.add(trim);

  // Flared side ear guards
  const flapL = new THREE.Mesh(assets.helmetFlapGeo, helmetMat);
  flapL.position.set(-0.118, -0.010, -0.010);
  flapL.rotation.z = 0.12;
  const flapR = new THREE.Mesh(assets.helmetFlapGeo, helmetMat);
  flapR.position.set(0.118, -0.010, -0.010);
  flapR.rotation.z = -0.12;
  helmetGroup.add(flapL, flapR);

  // Curved front peak visor
  const visor = new THREE.Mesh(assets.helmetVisorGeo, helmetMat);
  visor.position.set(0, 0.056, 0.104);
  helmetGroup.add(visor);

  // Rear neck protector guard
  const neckGuard = new THREE.Mesh(assets.helmetNeckGuardGeo, assets.grilleMat);
  neckGuard.position.set(0, -0.046, -0.024);
  helmetGroup.add(neckGuard);

  // Curved tubular steel face grille (3 horizontal bars + center & side vertical struts)
  const barHeights = [0.024, -0.006, -0.036];
  for (let i = 0; i < barHeights.length; i++) {
    const bar = new THREE.Mesh(assets.grilleBarGeo, assets.grilleMat);
    bar.position.set(0, barHeights[i], 0.036 + i * 0.002);
    bar.scale.set(0.98 - i * 0.04, 1.0, 0.96 + i * 0.03);
    helmetGroup.add(bar);
  }
  const postC = new THREE.Mesh(assets.grillePostGeo, assets.grilleMat);
  postC.position.set(0, -0.006, 0.156);
  postC.rotation.x = -0.16;
  const postL = new THREE.Mesh(assets.grillePostGeo, assets.grilleMat);
  postL.position.set(-0.072, -0.006, 0.132);
  postL.rotation.set(-0.14, -0.35, -0.10);
  const postR = new THREE.Mesh(assets.grillePostGeo, assets.grilleMat);
  postR.position.set(0.072, -0.006, 0.132);
  postR.rotation.set(-0.14, 0.35, 0.10);
  helmetGroup.add(postC, postL, postR);

  // Chinstrap under jaw
  const strap = new THREE.Mesh(assets.chinStrapGeo, assets.gripMat);
  strap.position.set(0, -0.022, 0.024);
  strap.rotation.x = 0.44;
  helmetGroup.add(strap);

  head.add(helmetGroup);
}

function attachTeamCap(
  head: THREE.Group,
  assets: SharedPlayerAssets,
  capMat: THREE.MeshStandardMaterial,
  accentMat: THREE.MeshStandardMaterial
): void {
  const capGroup = new THREE.Group();
  capGroup.name = 'equipment_cap';

  const crown = new THREE.Mesh(assets.capCrownGeo, capMat);
  crown.position.set(0, 0.046, -0.005);
  crown.castShadow = true;
  capGroup.add(crown);

  const brim = new THREE.Mesh(assets.capBrimGeo, capMat);
  brim.position.set(0, 0.056, 0.098);
  brim.scale.set(0.96, 0.9, 1.12);
  capGroup.add(brim);

  // Crisp front crest badge matching reference fielder & keeper caps
  const badge = new THREE.Mesh(assets.capBadgeGeo, accentMat);
  badge.position.set(0, 0.102, 0.122);
  badge.rotation.x = -0.36;
  capGroup.add(badge);

  head.add(capGroup);
}

function attachUmpireHat(
  head: THREE.Group,
  assets: SharedPlayerAssets,
  hatMat: THREE.MeshStandardMaterial,
  bandMat: THREE.MeshStandardMaterial
): void {
  const hatGroup = new THREE.Group();
  hatGroup.name = 'equipment_umpire_hat';

  const brim = new THREE.Mesh(assets.umpireBrimGeo, hatMat);
  brim.position.set(0, 0.072, 0);
  brim.castShadow = true;
  const crown = new THREE.Mesh(assets.umpireCrownGeo, hatMat);
  crown.position.set(0, 0.122, 0);
  const band = new THREE.Mesh(assets.umpireBandGeo, bandMat);
  band.position.set(0, 0.090, 0);
  hatGroup.add(brim, crown, band);

  head.add(hatGroup);
}

function attachLegPads(
  knee: THREE.Group,
  shin: THREE.Group,
  assets: SharedPlayerAssets,
  padMat: THREE.MeshStandardMaterial,
  isKeeper: boolean
): void {
  const padGroup = new THREE.Group();
  padGroup.name = isKeeper ? 'equipment_keeper_pad' : 'equipment_batting_pad';

  const shieldGeo = isKeeper ? assets.keeperPadShinGeo : assets.padShinGeo;
  const shield = new THREE.Mesh(shieldGeo, padMat);
  shield.position.set(0, -0.215, 0.036);
  shield.castShadow = true;
  padGroup.add(shield);

  // 3 sculpted vertical rounded shin bolsters (exact reference silhouette!)
  const bolsterScaleX = isKeeper ? 1.18 : 1.0;
  const bolsterOffsets: [number, number][] = [
    [-0.048 * bolsterScaleX, 0.056],
    [0, 0.068],
    [0.048 * bolsterScaleX, 0.056],
  ];
  for (const [bx, bz] of bolsterOffsets) {
    const bolster = new THREE.Mesh(assets.padBolsterGeo, padMat);
    bolster.position.set(bx, -0.215, bz);
    bolster.scale.set(isKeeper ? 1.12 : 1.0, 1.0, 0.72);
    bolster.castShadow = true;
    padGroup.add(bolster);
  }

  // Rear calf straps holding pad securely to shin
  const strapHeights = [-0.09, -0.22, -0.35];
  for (const sy of strapHeights) {
    const strap = new THREE.Mesh(assets.padStrapGeo, assets.padStrapMat);
    strap.position.set(0, sy, -0.008);
    padGroup.add(strap);
  }
  shin.add(padGroup);

  // 3 stacked horizontal curved knee rolls + protective thigh wing attached at knee joint
  const kneeGroup = new THREE.Group();
  kneeGroup.name = isKeeper ? 'equipment_keeper_knee_roll' : 'equipment_batting_knee_roll';
  const rollHeights = [-0.022, 0.016, 0.054];
  const rollScaleX = isKeeper ? 1.18 : 1.0;
  for (let i = 0; i < rollHeights.length; i++) {
    const roll = new THREE.Mesh(assets.padKneeRollGeo, padMat);
    roll.position.set(0, rollHeights[i], 0.064 + (i === 1 ? 0.006 : 0));
    roll.scale.set(rollScaleX * (i === 1 ? 1.04 : 0.96), 0.94, 0.85);
    roll.castShadow = true;
    kneeGroup.add(roll);
  }

  if (!isKeeper) {
    const wing = new THREE.Mesh(assets.padTopWingGeo, padMat);
    wing.position.set(0, 0.132, 0.050);
    wing.rotation.x = -0.10;
    wing.castShadow = true;
    kneeGroup.add(wing);
  }
  knee.add(kneeGroup);
}

function attachBattingGlove(
  hand: THREE.Group,
  assets: SharedPlayerAssets,
  sideSign: -1 | 1
): void {
  const g = new THREE.Group();
  g.name = 'equipment_batting_glove';

  const cuff = new THREE.Mesh(assets.gloveCuffGeo, assets.gloveMat);
  cuff.position.set(0, 0.024, 0);
  g.add(cuff);

  const cuffBand = new THREE.Mesh(assets.cuffTrimGeo, assets.gloveAccentMat);
  cuffBand.scale.set(1.26, 0.72, 1.16);
  cuffBand.position.set(0, 0.048, 0);
  g.add(cuffBand);

  const palm = new THREE.Mesh(assets.glovePalmGeo, assets.gloveMat);
  g.add(palm);

  // Armored knuckle/finger protective bars
  const barTop = new THREE.Mesh(assets.gloveBarGeo, assets.gloveAccentMat);
  barTop.position.set(0, -0.022, 0.026);
  const barMid = new THREE.Mesh(assets.gloveBarGeo, assets.gloveMat);
  barMid.position.set(0, -0.048, 0.030);
  g.add(barTop, barMid);

  // 4 sculpted rounded padded fingers curled naturally
  const fingerX = [-0.029, -0.010, 0.010, 0.029];
  const fingerLen = [0.88, 1.0, 0.96, 0.80];
  for (let i = 0; i < 4; i++) {
    const f = new THREE.Mesh(assets.gloveFingerGeo, assets.gloveMat);
    f.position.set(fingerX[i], -0.088 - (fingerLen[i] - 0.8) * 0.018, 0.016);
    f.scale.set(0.88, fingerLen[i] * 0.82, 0.88);
    f.rotation.x = 0.24;
    g.add(f);
  }

  // Side padded thumb guard
  const thumb = new THREE.Mesh(assets.gloveFingerGeo, assets.gloveMat);
  thumb.position.set(-sideSign * 0.042, -0.028, 0.018);
  thumb.rotation.set(0.18, 0, sideSign * 0.48);
  thumb.scale.set(0.95, 0.86, 0.95);
  g.add(thumb);

  hand.add(g);
}

function attachKeeperGlove(
  hand: THREE.Group,
  assets: SharedPlayerAssets,
  sideSign: -1 | 1
): void {
  const g = new THREE.Group();
  g.name = 'equipment_keeper_glove';

  const cuff = new THREE.Mesh(assets.gloveCuffGeo, assets.keeperGloveMat);
  cuff.scale.set(1.36, 1.18, 1.28);
  cuff.position.set(0, 0.032, 0);
  g.add(cuff);

  const cuffBand = new THREE.Mesh(assets.cuffTrimGeo, assets.gloveAccentMat);
  cuffBand.scale.set(1.52, 0.78, 1.38);
  cuffBand.position.set(0, 0.064, 0);
  g.add(cuffBand);

  const mitt = new THREE.Mesh(assets.keeperMittGeo, assets.keeperGloveMat);
  mitt.position.set(0, -0.068, 0.012);
  mitt.castShadow = true;
  g.add(mitt);

  // 4 wide padded cupped keeper fingers
  const fingerX = [-0.046, -0.016, 0.016, 0.046];
  const fingerLen = [0.92, 1.04, 1.0, 0.84];
  for (let i = 0; i < 4; i++) {
    const f = new THREE.Mesh(assets.gloveFingerGeo, assets.keeperGloveMat);
    f.position.set(fingerX[i], -0.140 - (fingerLen[i] - 0.84) * 0.02, 0.018);
    f.scale.set(1.22, fingerLen[i] * 0.98, 1.18);
    f.rotation.x = 0.22;
    g.add(f);
  }

  // Reinforced palm webbing gusset between thumb & index finger
  const web = new THREE.Mesh(assets.keeperWebGeo, assets.gloveAccentMat);
  web.position.set(-sideSign * 0.052, -0.058, 0.030);
  web.rotation.z = sideSign * 0.30;
  g.add(web);

  // Thick padded keeper thumb
  const thumb = new THREE.Mesh(assets.gloveFingerGeo, assets.keeperGloveMat);
  thumb.position.set(-sideSign * 0.072, -0.048, 0.026);
  thumb.scale.set(1.28, 1.05, 1.24);
  thumb.rotation.set(0.18, 0, sideSign * 0.56);
  g.add(thumb);

  hand.add(g);
}

export function createBatGroup(
  assets: SharedPlayerAssets,
  willowTex?: THREE.CanvasTexture | null
): THREE.Group {
  const batGroup = new THREE.Group();
  batGroup.name = 'equipment_cricket_bat';

  const handle = new THREE.Mesh(assets.batHandleGeo, assets.gripMat);
  const blade = new THREE.Mesh(assets.batBladeGeo, assets.getWillowMaterial(willowTex));
  blade.castShadow = true;
  batGroup.add(handle, blade);

  // Crisp vertical blue NG brand badge mounted flush on the flat +Z striking face
  if (assets.batNgTex) {
    const decal = new THREE.Mesh(assets.batDecalGeo, assets.batNgMat);
    decal.position.set(0, -0.45, 0.023);
    batGroup.add(decal);
  }

  return batGroup;
}

function buildDistantFielderLOD(
  assets: SharedPlayerAssets,
  materials: PlayerMaterials,
  skinMat: THREE.MeshStandardMaterial
): THREE.Group {
  const lowGroup = new THREE.Group();
  lowGroup.name = 'fielder_lod_low';

  const legs = new THREE.Mesh(assets.lodLegsGeo, materials.pantsMat);
  const torso = new THREE.Mesh(assets.lodTorsoGeo, materials.jerseyMat);
  torso.castShadow = true;
  const head = new THREE.Mesh(assets.lodHeadGeo, skinMat);
  const cap = new THREE.Mesh(assets.capCrownGeo, materials.capMat);
  cap.position.set(0, 1.66, 0);
  cap.scale.setScalar(1.06);

  lowGroup.add(legs, torso, head, cap);
  return lowGroup;
}

export function buildCricketPlayer(
  role: PlayerRole,
  assets: SharedPlayerAssets,
  opts: PlayerBuildOptions = {}
): BuiltCricketPlayer {
  const M = PLAYER_BONE_METRICS;
  const root = new THREE.Group();
  root.name = `cricket_player_${role}`;

  const body = new THREE.Group();
  body.name = 'player_body';

  // Exact reference default palettes: matching royal blue kits + magenta/charcoal umpire
  const defaultJersey = role === 'umpire' ? '#E91E76' : '#1D4ED8';
  const defaultPants = role === 'umpire' ? '#2B3038' : '#1D4ED8';
  const defaultHelmet = '#1E3A8A';
  const defaultPad = opts.jerseyColor ?? defaultJersey;

  const jerseyColor = opts.jerseyColor ?? defaultJersey;
  const pantsColor = opts.pantsColor ?? defaultPants;
  const padColor = opts.padColor ?? defaultPad;
  const accentColorObj = opts.accentColor
    ? new THREE.Color(opts.accentColor)
    : role === 'umpire'
      ? new THREE.Color('#2B3038')
      : deriveAccentColor(jerseyColor, '#38BDF8');

  const jerseyMat = new THREE.MeshPhysicalMaterial({
    color: jerseyColor,
    roughness: 0.52,
    metalness: 0.02,
    sheen: 0.24,
    sheenRoughness: 0.72,
    envMapIntensity: 0.44,
    normalMap: assets.fabricNormalTex,
    normalScale: new THREE.Vector2(0.24, 0.24),
    ...(opts.fieldEmissiveLift
      ? { emissive: jerseyColor, emissiveIntensity: 0.20 }
      : {}),
  });

  const pantsMat = new THREE.MeshPhysicalMaterial({
    color: pantsColor,
    roughness: 0.56,
    metalness: 0.01,
    sheen: 0.16,
    sheenRoughness: 0.78,
    envMapIntensity: 0.38,
    normalMap: assets.fabricNormalTex,
    normalScale: new THREE.Vector2(0.20, 0.20),
    ...(opts.fieldEmissiveLift
      ? { emissive: pantsColor, emissiveIntensity: 0.15 }
      : {}),
  });

  const accentMat = new THREE.MeshStandardMaterial({
    color: accentColorObj,
    roughness: 0.42,
    envMapIntensity: 0.42,
    ...(opts.fieldEmissiveLift
      ? { emissive: accentColorObj, emissiveIntensity: 0.14 }
      : {}),
  });

  const helmetMat = new THREE.MeshPhysicalMaterial({
    color: opts.helmetColor ?? defaultHelmet,
    roughness: 0.24,
    metalness: 0.20,
    clearcoat: 0.72,
    clearcoatRoughness: 0.18,
    envMapIntensity: 0.82,
  });

  const capMat = new THREE.MeshPhysicalMaterial({
    color: jerseyColor,
    roughness: 0.68,
    metalness: 0.0,
    sheen: 0.28,
    sheenRoughness: 0.78,
    normalMap: assets.fabricNormalTex,
    normalScale: new THREE.Vector2(0.22, 0.22),
    envMapIntensity: 0.36,
    ...(opts.fieldEmissiveLift
      ? { emissive: jerseyColor, emissiveIntensity: 0.15 }
      : {}),
  });

  // Per-instance PU-leather pad material so batting & keeper pads contrast crisply against matte trousers
  const padMat = new THREE.MeshPhysicalMaterial({
    color: padColor,
    roughness: 0.36,
    metalness: 0.04,
    clearcoat: 0.26,
    clearcoatRoughness: 0.36,
    envMapIntensity: 0.56,
    normalMap: assets.padNormalTex,
    normalScale: new THREE.Vector2(0.36, 0.36),
    ...(opts.fieldEmissiveLift
      ? { emissive: padColor, emissiveIntensity: 0.14 }
      : {}),
  });

  const skinMat = assets.getSkinMaterial(
    opts.skinTone ??
      SKIN_TONES[role === 'umpire' ? 1 : role === 'wicketkeeper' ? 2 : 0]
  );
  const hairMat = assets.getHairMaterial(opts.hairColor ?? '#201814');

  const materials: PlayerMaterials = {
    jerseyMat,
    pantsMat,
    accentMat,
    helmetMat,
    capMat,
    padMat,
  };

  const hasLongSleeves =
    opts.longSleeves ?? (role === 'wicketkeeper' || role === 'umpire');
  const hasBeard =
    opts.facialHair === 'beard' ||
    (opts.facialHair === undefined &&
      (role === 'striker' || role === 'non_striker'));

  // Optional soft contact shadow grounded just above turf (no z-fighting)
  let shadowDisc: THREE.Mesh | undefined;
  if (opts.includeShadowDisc) {
    shadowDisc = new THREE.Mesh(
      assets.shadowDiscGeo,
      opts.shadowMaterial ?? assets.defaultShadowMat
    );
    shadowDisc.position.y = 0.018;
    const s = opts.shadowScale ?? 1.0;
    shadowDisc.scale.setScalar(s);
    root.add(shadowDisc);
  }

  // --- Full articulated 21-bone skeletal hierarchy ---
  const pelvis = new THREE.Group();
  pelvis.name = 'bone_pelvis';
  pelvis.position.y = M.pelvisY;
  body.add(pelvis);

  const pelvisMesh = new THREE.Mesh(assets.pelvisGeo, pantsMat);
  pelvisMesh.castShadow = true;
  pelvis.add(pelvisMesh);

  const beltMesh = new THREE.Mesh(
    assets.beltGeo,
    role === 'umpire' ? assets.beltMat : pantsMat
  );
  beltMesh.position.y = 0.072;
  pelvis.add(beltMesh);

  if (role === 'umpire') {
    const buckle = new THREE.Mesh(assets.beltBuckleGeo, assets.buckleMat);
    buckle.position.set(0, 0.072, 0.120);
    pelvis.add(buckle);
  }

  const spine = new THREE.Group();
  spine.name = 'bone_spine';
  spine.position.y = M.spineOffsetY;
  pelvis.add(spine);

  const torsoMesh = new THREE.Mesh(assets.torsoGeo, jerseyMat);
  torsoMesh.position.y = 0.01;
  torsoMesh.castShadow = true;
  spine.add(torsoMesh);

  // Side flank athletic accent stripes tilted outward along torso V-taper
  if (role !== 'umpire') {
    const stripeL = new THREE.Mesh(assets.torsoStripeGeo, accentMat);
    stripeL.position.set(-0.208, 0.215, 0.008);
    stripeL.rotation.z = 0.165;
    const stripeR = new THREE.Mesh(assets.torsoStripeGeo, accentMat);
    stripeR.position.set(0.208, 0.215, 0.008);
    stripeR.rotation.z = -0.165;
    spine.add(stripeL, stripeR);
  }

  // Front chest NEXTGEN wordmark + left-chest NG crest (or umpire NC crest)
  const frontTex = role === 'umpire' ? assets.umpireFrontTex : assets.jerseyFrontTex;
  if (frontTex) {
    const chestDecal = new THREE.Mesh(
      assets.chestDecalGeo,
      role === 'umpire' ? assets.umpireFrontMat : assets.jerseyFrontMat
    );
    chestDecal.position.set(0, 0.305, 0.152);
    chestDecal.rotation.x = -0.05;
    spine.add(chestDecal);
  }

  const chest = new THREE.Group();
  chest.name = 'bone_chest';
  chest.position.y = M.chestOffsetY;
  spine.add(chest);

  // Folded polo collar base + left/right collar flaps + front button placket
  const collarBase = new THREE.Mesh(assets.collarBaseGeo, jerseyMat);
  collarBase.position.y = 0.236;
  const collarFlapL = new THREE.Mesh(assets.collarFlapGeo, jerseyMat);
  collarFlapL.position.set(-0.056, 0.228, 0.058);
  collarFlapL.rotation.set(-0.34, 0.38, -0.26);
  const collarFlapR = new THREE.Mesh(assets.collarFlapGeo, jerseyMat);
  collarFlapR.position.set(0.056, 0.228, 0.058);
  collarFlapR.rotation.set(-0.34, -0.38, 0.26);
  const placket = new THREE.Mesh(
    assets.placketGeo,
    role === 'umpire' ? jerseyMat : accentMat
  );
  placket.position.set(0, 0.172, 0.132);
  placket.rotation.x = -0.18;
  chest.add(collarBase, collarFlapL, collarFlapR, placket);

  const neck = new THREE.Group();
  neck.name = 'bone_neck';
  neck.position.y = M.neckOffsetY;
  chest.add(neck);

  const neckMesh = new THREE.Mesh(assets.neckGeo, skinMat);
  neckMesh.castShadow = true;
  neck.add(neckMesh);

  const head = new THREE.Group();
  head.name = 'bone_head';
  head.position.y = M.headOffsetY;
  neck.add(head);

  // Smooth stylized head + jaw + cheeks + nose + ears + layered 3D hair + expressive face decal
  const cranium = new THREE.Mesh(assets.headGeo, skinMat);
  cranium.position.y = 0.032;
  cranium.castShadow = true;
  const jaw = new THREE.Mesh(assets.jawGeo, skinMat);
  jaw.position.set(0, -0.024, 0.026);
  const cheekL = new THREE.Mesh(assets.cheekGeo, skinMat);
  cheekL.position.set(-0.058, 0.002, 0.068);
  const cheekR = new THREE.Mesh(assets.cheekGeo, skinMat);
  cheekR.position.set(0.058, 0.002, 0.068);
  const nose = new THREE.Mesh(assets.noseGeo, skinMat);
  nose.position.set(0, 0.012, 0.106);
  const earL = new THREE.Mesh(assets.earGeo, skinMat);
  earL.position.set(-0.098, 0.022, -0.008);
  const earR = new THREE.Mesh(assets.earGeo, skinMat);
  earR.position.set(0.098, 0.022, -0.008);
  const hairCap = new THREE.Mesh(assets.hairCapGeo, hairMat);
  hairCap.position.set(0, 0.044, -0.010);
  const hairSideL = new THREE.Mesh(assets.hairSideGeo, hairMat);
  hairSideL.position.set(-0.088, 0.020, 0.018);
  const hairSideR = new THREE.Mesh(assets.hairSideGeo, hairMat);
  hairSideR.position.set(0.088, 0.020, 0.018);
  head.add(cranium, jaw, cheekL, cheekR, nose, earL, earR, hairCap, hairSideL, hairSideR);

  // Swept pompadour quiff prominently visible on bare-headed bowler (tucked under headwear otherwise)
  if (role === 'bowler') {
    const quiff = new THREE.Mesh(assets.hairQuiffGeo, hairMat);
    quiff.position.set(0.006, 0.138, 0.044);
    quiff.rotation.set(-0.28, -0.10, -0.12);
    quiff.castShadow = true;
    head.add(quiff);
  }

  const faceTex = hasBeard ? assets.faceBeardTex : assets.faceCleanTex;
  if (faceTex) {
    const faceDecal = new THREE.Mesh(
      assets.faceDecalGeo,
      hasBeard ? assets.faceBeardMat : assets.faceCleanMat
    );
    faceDecal.position.set(0, 0.014, 0.009);
    head.add(faceDecal);
  }

  // Shoulders -> Upper Arms -> Forearms -> Hands
  const buildArm = (side: -1 | 1) => {
    const tag = side === -1 ? 'L' : 'R';
    const shoulder = new THREE.Group();
    shoulder.name = `bone_shoulder${tag}`;
    shoulder.position.set(side * M.shoulderOffsetX, M.shoulderOffsetY, 0);
    chest.add(shoulder);

    const upperArm = new THREE.Group();
    upperArm.name = `bone_upperArm${tag}`;
    shoulder.add(upperArm);

    const upperArmMesh = new THREE.Mesh(
      assets.upperArmGeo,
      hasLongSleeves ? jerseyMat : skinMat
    );
    upperArmMesh.castShadow = true;
    const sleeveMesh = new THREE.Mesh(assets.sleeveShortGeo, jerseyMat);
    sleeveMesh.castShadow = true;
    upperArm.add(upperArmMesh, sleeveMesh);

    const forearm = new THREE.Group();
    forearm.name = `bone_forearm${tag}`;
    forearm.position.y = -M.upperArmLen;
    upperArm.add(forearm);

    if (hasLongSleeves) {
      const longSleeve = new THREE.Mesh(assets.sleeveLongGeo, jerseyMat);
      longSleeve.castShadow = true;
      forearm.add(longSleeve);
      if (role === 'wicketkeeper') {
        const cuffTrim = new THREE.Mesh(assets.cuffTrimGeo, accentMat);
        cuffTrim.position.y = -M.forearmLen + 0.022;
        forearm.add(cuffTrim);
      }
    } else {
      const forearmMesh = new THREE.Mesh(assets.forearmGeo, skinMat);
      forearmMesh.castShadow = true;
      forearm.add(forearmMesh);
    }

    // Reference bowler arm accessories: navy right forearm sweatband + accent left wristband
    if (role === 'bowler') {
      if (side === 1) {
        const sweatBand = new THREE.Mesh(assets.wristBandGeo, assets.navyBandMat);
        sweatBand.scale.set(1.08, 1.35, 1.08);
        sweatBand.position.y = -M.forearmLen + 0.068;
        forearm.add(sweatBand);
      } else {
        const wristBand = new THREE.Mesh(assets.wristBandGeo, accentMat);
        wristBand.scale.set(1.0, 0.85, 1.0);
        wristBand.position.y = -M.forearmLen + 0.024;
        forearm.add(wristBand);
      }
    }

    const hand = new THREE.Group();
    hand.name = `bone_hand${tag}`;
    hand.position.y = -M.forearmLen;
    forearm.add(hand);

    if (role === 'striker' || role === 'non_striker') {
      attachBattingGlove(hand, assets, side);
    } else if (role === 'wicketkeeper') {
      attachKeeperGlove(hand, assets, side);
    } else {
      const handMesh = new THREE.Mesh(assets.handPalmGeo, skinMat);
      hand.add(handMesh);
      if (role === 'umpire' && side === 1) {
        const indexFinger = new THREE.Mesh(assets.fingerGeo, skinMat);
        indexFinger.position.set(0, -0.072, 0.008);
        hand.add(indexFinger);
      }
    }

    return { shoulder, upperArm, forearm, hand };
  };

  const armL = buildArm(-1);
  const armR = buildArm(1);

  // Pelvis -> Thighs -> Knees -> Shins -> Feet (sole flush at y = 0.000m!)
  const buildLeg = (side: -1 | 1) => {
    const tag = side === -1 ? 'L' : 'R';
    const thigh = new THREE.Group();
    thigh.name = `bone_thigh${tag}`;
    thigh.position.set(side * M.hipOffsetX, M.hipOffsetY, 0);
    pelvis.add(thigh);

    const thighMesh = new THREE.Mesh(assets.thighGeo, pantsMat);
    thighMesh.castShadow = true;
    thigh.add(thighMesh);

    if (role !== 'umpire') {
      const outerStripe = new THREE.Mesh(assets.thighStripeGeo, accentMat);
      outerStripe.position.set(side * 0.088, -0.20, 0.004);
      outerStripe.rotation.z = -side * 0.075;
      thigh.add(outerStripe);
    }

    const knee = new THREE.Group();
    knee.name = `bone_knee${tag}`;
    knee.position.y = -M.thighLen;
    thigh.add(knee);

    const kneeMesh = new THREE.Mesh(assets.kneeGeo, pantsMat);
    knee.add(kneeMesh);

    const shin = new THREE.Group();
    shin.name = `bone_shin${tag}`;
    knee.add(shin);

    const shinMesh = new THREE.Mesh(assets.shinGeo, pantsMat);
    shinMesh.castShadow = true;
    shin.add(shinMesh);

    if (role === 'striker' || role === 'non_striker') {
      attachLegPads(knee, shin, assets, padMat, false);
    } else if (role === 'wicketkeeper') {
      attachLegPads(knee, shin, assets, padMat, true);
    }

    const foot = new THREE.Group();
    foot.name = `bone_foot${tag}`;
    foot.position.y = -M.shinLen;
    shin.add(foot);

    const shoeSole = new THREE.Mesh(assets.shoeSoleGeo, assets.soleMat);
    const shoeUpper = new THREE.Mesh(
      assets.shoeUpperGeo,
      role === 'umpire' ? assets.umpireShoeMat : assets.shoeMat
    );
    shoeUpper.castShadow = true;
    foot.add(shoeSole, shoeUpper);

    return { thigh, knee, shin, foot };
  };

  const legL = buildLeg(-1);
  const legR = buildLeg(1);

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

  // --- Role-specific headwear & equipment ---
  let batPivot: THREE.Group | undefined;
  let handBall: THREE.Mesh | undefined;
  let lod: THREE.LOD | undefined;

  if (role === 'striker') {
    attachBattingHelmet(head, assets, helmetMat);
    // Athletic batting crouch baseline posture
    spine.rotation.x = 0.14;
    armL.upperArm.rotation.set(-0.56, 0, 0.24);
    armL.forearm.rotation.set(-0.58, 0, -0.18);
    armR.upperArm.rotation.set(-0.52, 0, -0.24);
    armR.forearm.rotation.set(-0.62, 0, 0.16);

    // Expose batPivot directly on root for backwards compatibility with updateStrikerBatter & HomeHero3D
    batPivot = createBatGroup(assets, opts.willowTexture);
    batPivot.name = 'bat_pivot';
    batPivot.position.set(0.18, 0.96, 0.24);
    root.add(batPivot);
  } else if (role === 'non_striker') {
    attachBattingHelmet(head, assets, helmetMat);
    batPivot = createBatGroup(assets, opts.willowTexture);
    batPivot.name = 'bat_pivot';
    batPivot.position.set(0, -0.02, 0.03);
    armR.hand.add(batPivot);
  } else if (role === 'bowler') {
    handBall = new THREE.Mesh(
      assets.handBallGeo,
      assets.getBallMaterial(opts.ballTexture)
    );
    handBall.name = 'bowler_hand_ball';
    handBall.position.set(0, -0.045, 0.032);
    armR.hand.add(handBall);
  } else if (role === 'wicketkeeper') {
    attachTeamCap(head, assets, capMat, accentMat);
    // Athletic wicketkeeper ready crouch (auto-grounded so soles sit flush at y = 0.000m)
    spine.rotation.x = 0.44;
    head.rotation.x = -0.34;
    legL.thigh.rotation.set(-0.62, -0.14, 0.09);
    legL.knee.rotation.set(1.02, 0, 0);
    legL.foot.rotation.set(-0.40, 0, -0.09);
    legR.thigh.rotation.set(-0.62, 0.14, -0.09);
    legR.knee.rotation.set(1.02, 0, 0);
    legR.foot.rotation.set(-0.40, 0, 0.09);
    armL.upperArm.rotation.set(-0.62, 0, 0.24);
    armL.forearm.rotation.set(-0.68, 0, -0.26);
    armR.upperArm.rotation.set(-0.62, 0, -0.24);
    armR.forearm.rotation.set(-0.68, 0, 0.26);
    body.updateMatrixWorld(true);
    const footBox = new THREE.Box3().setFromObject(legL.foot);
    footBox.expandByObject(legR.foot);
    pelvis.position.y -= footBox.min.y;
  } else if (role === 'fielder') {
    attachTeamCap(head, assets, capMat, accentMat);
    // Ready athletic fielding stance
    spine.rotation.x = 0.08;
    armL.upperArm.rotation.set(-0.24, 0, 0.20);
    armL.forearm.rotation.set(-0.38, 0, 0);
    armR.upperArm.rotation.set(-0.24, 0, -0.20);
    armR.forearm.rotation.set(-0.38, 0, 0);
  } else if (role === 'umpire') {
    const hatMat = new THREE.MeshStandardMaterial({ color: '#27272A', roughness: 0.56 });
    attachUmpireHat(head, assets, hatMat, assets.beltMat);
  }

  if (role === 'fielder') {
    // High/low detail LOD for outfielders (switches cleanly at 28m camera distance)
    lod = new THREE.LOD();
    lod.name = 'fielder_lod';
    lod.addLevel(body, 0);
    lod.addLevel(buildDistantFielderLOD(assets, materials, skinMat), 28);
    root.add(lod);
  } else {
    root.add(body);
  }

  const disposeInstance = () => {
    jerseyMat.dispose();
    pantsMat.dispose();
    accentMat.dispose();
    helmetMat.dispose();
    capMat.dispose();
    padMat.dispose();
    if (role === 'umpire') {
      const hat = head.getObjectByName('equipment_umpire_hat');
      hat?.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          const mat = obj.material as THREE.Material;
          if (mat !== assets.beltMat && mat !== jerseyMat && mat !== assets.soleMat) {
            mat.dispose();
          }
        }
      });
    }
  };

  return {
    role,
    root,
    body,
    skeleton,
    materials,
    batPivot,
    handBall,
    shadowDisc,
    lod,
    disposeInstance,
  };
}
