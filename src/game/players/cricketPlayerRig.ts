import * as THREE from 'three';
import { PLAYER_BONE_METRICS, SKIN_TONES, type SharedPlayerAssets } from './assets';
import type {
  BuiltCricketPlayer,
  CricketSkeleton,
  PlayerBuildOptions,
  PlayerMaterials,
  PlayerRole,
} from './types';

function attachBattingHelmet(
  head: THREE.Group,
  assets: SharedPlayerAssets,
  helmetMat: THREE.MeshStandardMaterial
): void {
  const helmetGroup = new THREE.Group();
  helmetGroup.name = 'equipment_helmet';

  const shell = new THREE.Mesh(assets.helmetShellGeo, helmetMat);
  shell.position.set(0, 0.038, -0.008);
  shell.castShadow = true;
  helmetGroup.add(shell);

  // Flared side ear guards
  const flapL = new THREE.Mesh(assets.helmetFlapGeo, helmetMat);
  flapL.position.set(-0.114, -0.012, -0.012);
  flapL.rotation.z = 0.14;
  const flapR = new THREE.Mesh(assets.helmetFlapGeo, helmetMat);
  flapR.position.set(0.114, -0.012, -0.012);
  flapR.rotation.z = -0.14;
  helmetGroup.add(flapL, flapR);

  // Curved front peak visor
  const visor = new THREE.Mesh(assets.helmetVisorGeo, helmetMat);
  visor.position.set(0, 0.056, 0.098);
  helmetGroup.add(visor);

  // Rear neck protector guard
  const neckGuard = new THREE.Mesh(assets.helmetNeckGuardGeo, assets.grilleMat);
  neckGuard.position.set(0, -0.048, -0.022);
  helmetGroup.add(neckGuard);

  // Tubular steel face grille (3 horizontal curved bars + center vertical post)
  const barHeights = [0.022, -0.008, -0.036];
  for (let i = 0; i < barHeights.length; i++) {
    const bar = new THREE.Mesh(assets.grilleBarGeo, assets.grilleMat);
    bar.position.set(0, barHeights[i], 0.032 + i * 0.002);
    bar.scale.set(0.95 - i * 0.04, 1.0, 0.94 + i * 0.03);
    helmetGroup.add(bar);
  }
  const postC = new THREE.Mesh(assets.grillePostGeo, assets.grilleMat);
  postC.position.set(0, -0.005, 0.146);
  postC.rotation.x = -0.18;
  helmetGroup.add(postC);

  // Chinstrap under jaw
  const strap = new THREE.Mesh(assets.chinStrapGeo, assets.gripMat);
  strap.position.set(0, -0.024, 0.018);
  strap.rotation.x = 0.42;
  helmetGroup.add(strap);

  head.add(helmetGroup);
}

function attachTeamCap(
  head: THREE.Group,
  assets: SharedPlayerAssets,
  capMat: THREE.MeshStandardMaterial
): void {
  const capGroup = new THREE.Group();
  capGroup.name = 'equipment_cap';

  const crown = new THREE.Mesh(assets.capCrownGeo, capMat);
  crown.position.set(0, 0.042, -0.004);
  capGroup.add(crown);

  const brim = new THREE.Mesh(assets.capBrimGeo, capMat);
  brim.position.set(0, 0.052, 0.095);
  brim.scale.set(0.96, 0.9, 1.1);
  capGroup.add(brim);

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
  isKeeper: boolean
): void {
  const padGroup = new THREE.Group();
  padGroup.name = isKeeper ? 'equipment_keeper_pad' : 'equipment_batting_pad';

  const shieldGeo = isKeeper ? assets.keeperPadShinGeo : assets.padShinGeo;
  const shield = new THREE.Mesh(shieldGeo, assets.padMat);
  shield.position.set(0, -0.215, 0.036);
  shield.castShadow = true;
  padGroup.add(shield);

  // Rear calf straps holding pad securely to shin
  const strapHeights = [-0.09, -0.22, -0.35];
  for (const sy of strapHeights) {
    const strap = new THREE.Mesh(assets.padStrapGeo, assets.padStrapMat);
    strap.position.set(0, sy, -0.006);
    padGroup.add(strap);
  }
  shin.add(padGroup);

  // Sculpted knee roll + protective thigh wing attached at knee joint so bending stays natural
  const kneeGroup = new THREE.Group();
  kneeGroup.name = isKeeper ? 'equipment_keeper_knee_roll' : 'equipment_batting_knee_roll';
  const roll = new THREE.Mesh(assets.padKneeRollGeo, assets.padMat);
  roll.position.set(0, 0.015, 0.058);
  roll.scale.set(isKeeper ? 1.15 : 1.0, 1.0, 1.0);
  roll.castShadow = true;
  kneeGroup.add(roll);

  if (!isKeeper) {
    const wing = new THREE.Mesh(assets.padTopWingGeo, assets.padMat);
    wing.position.set(0, 0.12, 0.048);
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
  cuff.position.set(0, 0.025, 0);
  g.add(cuff);

  const palm = new THREE.Mesh(assets.glovePalmGeo, assets.gloveMat);
  g.add(palm);

  // Armored knuckle/finger rolls
  const roll1 = new THREE.Mesh(assets.gloveRollGeo, assets.gloveAccentMat);
  roll1.position.set(0, -0.026, 0.022);
  const roll2 = new THREE.Mesh(assets.gloveRollGeo, assets.gloveMat);
  roll2.position.set(0, -0.054, 0.026);
  const roll3 = new THREE.Mesh(assets.gloveRollGeo, assets.gloveMat);
  roll3.position.set(0, -0.078, 0.022);
  g.add(roll1, roll2, roll3);

  // Side padded thumb guard
  const thumb = new THREE.Mesh(assets.fingerGeo, assets.gloveMat);
  thumb.position.set(-sideSign * 0.042, -0.022, 0.014);
  thumb.rotation.z = sideSign * 0.42;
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
  cuff.scale.set(1.32, 1.15, 1.25);
  cuff.position.set(0, 0.032, 0);
  g.add(cuff);

  const mitt = new THREE.Mesh(assets.keeperMittGeo, assets.keeperGloveMat);
  mitt.position.set(0, -0.068, 0.012);
  mitt.castShadow = true;
  g.add(mitt);

  // Reinforced palm webbing gusset between thumb & index finger
  const web = new THREE.Mesh(assets.keeperWebGeo, assets.gloveAccentMat);
  web.position.set(-sideSign * 0.046, -0.058, 0.028);
  web.rotation.z = sideSign * 0.30;
  g.add(web);

  hand.add(g);
}

function createBatGroup(
  assets: SharedPlayerAssets,
  willowTex?: THREE.CanvasTexture | null
): THREE.Group {
  const batGroup = new THREE.Group();
  batGroup.name = 'equipment_cricket_bat';

  const handle = new THREE.Mesh(assets.batHandleGeo, assets.gripMat);
  const blade = new THREE.Mesh(assets.batBladeGeo, assets.getWillowMaterial(willowTex));
  blade.castShadow = true;
  batGroup.add(handle, blade);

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

  const defaultJersey =
    role === 'umpire' ? '#E11D48' : role === 'wicketkeeper' ? '#1E40AF' : '#1D4ED8';
  const defaultPants =
    role === 'umpire' ? '#111827' : role === 'bowler' ? '#0F172A' : '#E2E8F0';
  const defaultAccent = role === 'umpire' ? '#F8FAFC' : '#F1F5F9';
  const defaultHelmet = '#1E3A8A';

  const jerseyColor = opts.jerseyColor ?? defaultJersey;
  const jerseyMat = new THREE.MeshStandardMaterial({
    color: jerseyColor,
    roughness: 0.56,
    metalness: 0.02,
    normalMap: assets.fabricNormalTex,
    normalScale: new THREE.Vector2(0.32, 0.32),
    roughnessMap: assets.fabricRoughnessTex,
    ...(opts.fieldEmissiveLift
      ? { emissive: jerseyColor, emissiveIntensity: 0.22 }
      : {}),
  });

  const pantsMat = new THREE.MeshStandardMaterial({
    color: opts.pantsColor ?? defaultPants,
    roughness: 0.62,
    metalness: 0.01,
    normalMap: assets.fabricNormalTex,
    normalScale: new THREE.Vector2(0.24, 0.24),
  });

  const accentMat = new THREE.MeshStandardMaterial({
    color: opts.accentColor ?? defaultAccent,
    roughness: 0.48,
  });

  const helmetMat = new THREE.MeshStandardMaterial({
    color: opts.helmetColor ?? defaultHelmet,
    roughness: 0.32,
    metalness: 0.26,
  });

  const capMat = new THREE.MeshStandardMaterial({
    color: opts.jerseyColor ?? defaultJersey,
    roughness: 0.54,
    ...(opts.fieldEmissiveLift
      ? { emissive: jerseyColor, emissiveIntensity: 0.16 }
      : {}),
  });

  const skinMat = assets.getSkinMaterial(
    opts.skinTone ??
      SKIN_TONES[role === 'umpire' ? 1 : role === 'wicketkeeper' ? 2 : 0]
  );
  const hairMat = assets.getHairMaterial(opts.hairColor ?? '#1C1917');

  const materials: PlayerMaterials = {
    jerseyMat,
    pantsMat,
    accentMat,
    helmetMat,
    capMat,
  };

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

  // --- Full articulated skeletal hierarchy ---
  const pelvis = new THREE.Group();
  pelvis.name = 'bone_pelvis';
  pelvis.position.y = M.pelvisY;
  body.add(pelvis);

  const pelvisMesh = new THREE.Mesh(assets.pelvisGeo, pantsMat);
  pelvisMesh.castShadow = true;
  pelvis.add(pelvisMesh);

  const beltMesh = new THREE.Mesh(assets.beltGeo, assets.beltMat);
  beltMesh.position.y = 0.072;
  pelvis.add(beltMesh);

  const spine = new THREE.Group();
  spine.name = 'bone_spine';
  spine.position.y = M.spineOffsetY;
  pelvis.add(spine);

  const torsoMesh = new THREE.Mesh(assets.torsoGeo, jerseyMat);
  torsoMesh.position.y = 0.01;
  torsoMesh.castShadow = true;
  spine.add(torsoMesh);

  const chest = new THREE.Group();
  chest.name = 'bone_chest';
  chest.position.y = M.chestOffsetY;
  spine.add(chest);

  const collarMesh = new THREE.Mesh(assets.collarRingGeo, accentMat);
  collarMesh.position.y = 0.228;
  chest.add(collarMesh);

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

  // Sculpted natural head + jaw + nose + ears + hair + facial decal
  const cranium = new THREE.Mesh(assets.headGeo, skinMat);
  cranium.position.y = 0.032;
  cranium.castShadow = true;
  const jaw = new THREE.Mesh(assets.jawGeo, skinMat);
  jaw.position.set(0, -0.024, 0.026);
  const nose = new THREE.Mesh(assets.noseGeo, skinMat);
  nose.position.set(0, 0.014, 0.104);
  const earL = new THREE.Mesh(assets.earGeo, skinMat);
  earL.position.set(-0.094, 0.022, -0.008);
  const earR = new THREE.Mesh(assets.earGeo, skinMat);
  earR.position.set(0.094, 0.022, -0.008);
  const hair = new THREE.Mesh(assets.hairCapGeo, hairMat);
  hair.position.set(0, 0.044, -0.008);
  head.add(cranium, jaw, nose, earL, earR, hair);

  if (assets.faceTex) {
    const faceDecal = new THREE.Mesh(assets.faceDecalGeo, assets.faceDecalMat);
    faceDecal.position.set(0, 0.014, 0.008);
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

    const upperArmMesh = new THREE.Mesh(assets.upperArmGeo, skinMat);
    upperArmMesh.castShadow = true;
    const sleeveMesh = new THREE.Mesh(assets.sleeveGeo, jerseyMat);
    sleeveMesh.scale.set(1.0, role === 'umpire' ? 1.18 : 1.0, 1.0);
    sleeveMesh.castShadow = true;
    upperArm.add(upperArmMesh, sleeveMesh);

    const forearm = new THREE.Group();
    forearm.name = `bone_forearm${tag}`;
    forearm.position.y = -M.upperArmLen;
    upperArm.add(forearm);

    const forearmMesh = new THREE.Mesh(assets.forearmGeo, skinMat);
    forearmMesh.castShadow = true;
    forearm.add(forearmMesh);

    if (role === 'bowler' && side === 1) {
      const wristBand = new THREE.Mesh(assets.wristBandGeo, accentMat);
      wristBand.position.y = -M.forearmLen + 0.032;
      forearm.add(wristBand);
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
      const handMesh = new THREE.Mesh(assets.handGeo, skinMat);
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
      attachLegPads(knee, shin, assets, false);
    } else if (role === 'wicketkeeper') {
      attachLegPads(knee, shin, assets, true);
    }

    const foot = new THREE.Group();
    foot.name = `bone_foot${tag}`;
    foot.position.y = -M.shinLen;
    shin.add(foot);

    const shoeSole = new THREE.Mesh(assets.shoeSoleGeo, assets.soleMat);
    const shoeUpper = new THREE.Mesh(
      assets.shoeUpperGeo,
      role === 'umpire' ? assets.soleMat : assets.shoeMat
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
    attachTeamCap(head, assets, capMat);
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
    attachTeamCap(head, assets, capMat);
    // Ready athletic fielding stance
    spine.rotation.x = 0.08;
    armL.upperArm.rotation.set(-0.24, 0, 0.20);
    armL.forearm.rotation.set(-0.38, 0, 0);
    armR.upperArm.rotation.set(-0.24, 0, -0.20);
    armR.forearm.rotation.set(-0.38, 0, 0);
  } else if (role === 'umpire') {
    const hatMat = new THREE.MeshStandardMaterial({ color: '#1E293B', roughness: 0.54 });
    attachUmpireHat(head, assets, hatMat, jerseyMat);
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
    if (role === 'umpire') {
      const hat = head.getObjectByName('equipment_umpire_hat');
      hat?.traverse((obj) => {
        if (obj instanceof THREE.Mesh && obj.material !== jerseyMat) {
          const mat = obj.material as THREE.Material;
          if (mat !== assets.grilleMat && mat !== assets.soleMat) {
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
