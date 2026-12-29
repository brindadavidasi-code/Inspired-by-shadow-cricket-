import * as THREE from 'three';
import type { TournamentFormatId } from './types';

export interface TournamentCelebrationTheme {
  id: TournamentFormatId;
  trophyTitle: string;
  championHeadline: string;
  ceremonyBadge: string;
  primaryHex: string;
  secondaryHex: string;
  glowRgba: string;
  confettiColors: string[];
  celebrationTempo: number;
  jumpAmplitude: number;
  plinthColor: string;
  ringEmissive: string;
}

export const TOURNAMENT_CELEBRATION_THEMES: Record<
  TournamentFormatId,
  TournamentCelebrationTheme
> = {
  odi_wc: {
    id: 'odi_wc',
    trophyTitle: 'Golden Globe Trophy',
    championHeadline: 'ODI WORLD CUP CHAMPIONS',
    ceremonyBadge: 'Royal Gold & Platinum Presentation',
    primaryHex: '#F5C542',
    secondaryHex: '#E2E8F0',
    glowRgba: 'rgba(245, 197, 66, 0.36)',
    confettiColors: ['#F5C542', '#FDE047', '#FFFFFF', '#D97706'],
    celebrationTempo: 6.0,
    jumpAmplitude: 0.11,
    plinthColor: '#1E1B18',
    ringEmissive: '#F5C542',
  },
  t20_wc: {
    id: 't20_wc',
    trophyTitle: 'Silver Spiral Crown',
    championHeadline: 'T20 WORLD CUP CHAMPIONS',
    ceremonyBadge: 'Electric Cyan & Chrome Pyro',
    primaryHex: '#38BDF8',
    secondaryHex: '#FACC15',
    glowRgba: 'rgba(56, 189, 248, 0.38)',
    confettiColors: ['#38BDF8', '#FACC15', '#E0F2FE', '#0284C7'],
    celebrationTempo: 8.6,
    jumpAmplitude: 0.15,
    plinthColor: '#0F172A',
    ringEmissive: '#38BDF8',
  },
  knockout_cup: {
    id: 'knockout_cup',
    trophyTitle: 'Emerald Star Chalice',
    championHeadline: 'KNOCKOUT CUP CHAMPIONS',
    ceremonyBadge: 'Emerald & Hammered-Gold Victory',
    primaryHex: '#10B981',
    secondaryHex: '#F5C542',
    glowRgba: 'rgba(16, 185, 129, 0.38)',
    confettiColors: ['#10B981', '#F5C542', '#6EE7B7', '#FEF08A'],
    celebrationTempo: 9.8,
    jumpAmplitude: 0.16,
    plinthColor: '#062019',
    ringEmissive: '#10B981',
  },
};

export interface TournamentTrophyBuild {
  group: THREE.Group;
  dispose: () => void;
}

/**
 * Builds a distinct, sculpted 3D PBR trophy model for each tournament format.
 * Height normalized to ~1.55m so both pitch cutscenes and hero showcases frame cleanly.
 */
export function createTournamentTrophyModel(formatId: TournamentFormatId): TournamentTrophyBuild {
  const group = new THREE.Group();
  const geos: THREE.BufferGeometry[] = [];
  const mats: THREE.Material[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geos.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    mats.push(m);
    return m;
  };

  if (formatId === 'odi_wc') {
    // 1. ODI WORLD CUP: Stepped ebony/obsidian pedestal + 3 sweeping platinum columns + crowning 24k Gold Globe
    const baseMat = trackMat(
      new THREE.MeshPhysicalMaterial({
        color: '#181412',
        metalness: 0.35,
        roughness: 0.26,
        clearcoat: 0.72,
        clearcoatRoughness: 0.18,
        envMapIntensity: 0.85,
      })
    );
    const goldMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#F5C542',
        metalness: 0.94,
        roughness: 0.16,
        envMapIntensity: 1.15,
        emissive: '#92400E',
        emissiveIntensity: 0.12,
      })
    );
    const silverMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#E5E7EB',
        metalness: 0.94,
        roughness: 0.14,
        envMapIntensity: 1.15,
        emissive: '#64748B',
        emissiveIntensity: 0.08,
      })
    );

    const lowerBase = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.42, 0.48, 0.16, 36)), baseMat);
    lowerBase.position.y = 0.08;
    lowerBase.castShadow = true;
    group.add(lowerBase);

    const goldCollar = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.39, 0.41, 0.07, 36)), goldMat);
    goldCollar.position.y = 0.195;
    group.add(goldCollar);

    const upperBase = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.31, 0.37, 0.13, 36)), baseMat);
    upperBase.position.y = 0.295;
    group.add(upperBase);

    const topPlate = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.32, 0.32, 0.03, 36)), goldMat);
    topPlate.position.y = 0.375;
    group.add(topPlate);

    // Three sweeping silver columns supporting the golden world globe
    for (let i = 0; i < 3; i++) {
      const ang = (i / 3) * Math.PI * 2;
      const colPivot = new THREE.Group();
      colPivot.rotation.y = ang;

      const pillar = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.038, 0.056, 0.86, 16)), silverMat);
      pillar.position.set(0.21, 0.78, 0);
      pillar.rotation.z = 0.16;
      pillar.castShadow = true;
      colPivot.add(pillar);

      const cap = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.052, 14, 12)), goldMat);
      cap.position.set(0.145, 1.19, 0);
      colPivot.add(cap);

      group.add(colPivot);
    }

    // Center support ring + gleaming 24k Gold World Cup Globe with tilted cricket seam rings
    const cradleRing = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.18, 0.022, 14, 36)), goldMat);
    cradleRing.rotation.x = Math.PI / 2;
    cradleRing.position.y = 1.14;
    group.add(cradleRing);

    const globe = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.24, 32, 24)), goldMat);
    globe.position.y = 1.33;
    globe.castShadow = true;
    group.add(globe);

    const equator = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.252, 0.015, 12, 40)), silverMat);
    equator.position.y = 1.33;
    equator.rotation.set(Math.PI * 0.36, 0.25, 0);
    group.add(equator);

    const meridian = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.252, 0.012, 12, 40)), silverMat);
    meridian.position.y = 1.33;
    meridian.rotation.set(Math.PI * 0.15, Math.PI * 0.45, 0.3);
    group.add(meridian);
  } else if (formatId === 't20_wc') {
    // 2. T20 WORLD CUP: Hexagonal titanium base + neon cyan ring + 3 twisted silver blades cradling a glowing T20 sphere
    const slateMat = trackMat(
      new THREE.MeshPhysicalMaterial({
        color: '#0F172A',
        metalness: 0.65,
        roughness: 0.24,
        clearcoat: 0.60,
        clearcoatRoughness: 0.20,
        envMapIntensity: 0.92,
      })
    );
    const chromeMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#F1F5F9',
        metalness: 0.97,
        roughness: 0.11,
        envMapIntensity: 1.18,
        emissive: '#38BDF8',
        emissiveIntensity: 0.10,
      })
    );
    const cyanCoreMat = trackMat(
      new THREE.MeshPhysicalMaterial({
        color: '#38BDF8',
        metalness: 0.45,
        roughness: 0.16,
        clearcoat: 0.85,
        clearcoatRoughness: 0.12,
        envMapIntensity: 1.0,
        emissive: '#0EA5E9',
        emissiveIntensity: 0.64,
      })
    );

    const hexBase = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.38, 0.46, 0.20, 6)), slateMat);
    hexBase.position.y = 0.10;
    hexBase.castShadow = true;
    group.add(hexBase);

    const cyanRing = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.36, 0.025, 12, 6)), cyanCoreMat);
    cyanRing.rotation.x = Math.PI / 2;
    cyanRing.rotation.z = Math.PI / 6;
    cyanRing.position.y = 0.205;
    group.add(cyanRing);

    const riser = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.24, 0.33, 0.12, 6)), chromeMat);
    riser.position.y = 0.27;
    group.add(riser);

    // Three sleek helical silver fins rising like modern T20 tournament blades
    for (let i = 0; i < 3; i++) {
      const finPivot = new THREE.Group();
      finPivot.rotation.y = (i / 3) * Math.PI * 2;

      const lowerBlade = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.06, 0.58, 0.13)), chromeMat);
      lowerBlade.position.set(0.16, 0.58, 0.02);
      lowerBlade.rotation.set(0.18, 0.25, -0.14);
      lowerBlade.castShadow = true;
      finPivot.add(lowerBlade);

      const upperBlade = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.048, 0.62, 0.11)), chromeMat);
      upperBlade.position.set(0.14, 1.06, -0.05);
      upperBlade.rotation.set(-0.22, -0.32, 0.12);
      upperBlade.castShadow = true;
      finPivot.add(upperBlade);

      const tipAccent = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.055, 0.12, 0.055)), cyanCoreMat);
      tipAccent.position.set(0.11, 1.38, -0.08);
      finPivot.add(tipAccent);

      group.add(finPivot);
    }

    // Floating faceted chrome & cyan T20 core ball crowned inside the top blades
    const innerCore = new THREE.Mesh(trackGeo(new THREE.IcosahedronGeometry(0.19, 1)), chromeMat);
    innerCore.position.y = 1.18;
    innerCore.castShadow = true;
    group.add(innerCore);

    const glowSeam = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.205, 0.018, 12, 32)), cyanCoreMat);
    glowSeam.position.y = 1.18;
    glowSeam.rotation.set(Math.PI * 0.35, 0.4, 0.2);
    group.add(glowSeam);

    const topHalo = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.13, 0.014, 10, 32)), cyanCoreMat);
    topHalo.position.y = 1.46;
    topHalo.rotation.x = Math.PI / 2;
    group.add(topHalo);
  } else {
    // 3. KNOCKOUT CUP: Octagonal emerald plinth + hammered-gold fluted chalice + twin sweeping handles + star finial
    const emeraldPlinthMat = trackMat(
      new THREE.MeshPhysicalMaterial({
        color: '#064E3B',
        metalness: 0.42,
        roughness: 0.22,
        clearcoat: 0.76,
        clearcoatRoughness: 0.16,
        envMapIntensity: 0.92,
        emissive: '#065F46',
        emissiveIntensity: 0.16,
      })
    );
    const goldCupMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#FBBF24',
        metalness: 0.94,
        roughness: 0.15,
        envMapIntensity: 1.15,
        emissive: '#B45309',
        emissiveIntensity: 0.12,
      })
    );
    const emeraldGemMat = trackMat(
      new THREE.MeshPhysicalMaterial({
        color: '#10B981',
        metalness: 0.30,
        roughness: 0.10,
        clearcoat: 1.0,
        clearcoatRoughness: 0.08,
        envMapIntensity: 1.15,
        emissive: '#059669',
        emissiveIntensity: 0.56,
      })
    );

    const plinth = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.36, 0.44, 0.22, 8)), emeraldPlinthMat);
    plinth.position.y = 0.11;
    plinth.castShadow = true;
    group.add(plinth);

    const plinthTrim = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.38, 0.38, 0.04, 8)), goldCupMat);
    plinthTrim.position.y = 0.23;
    group.add(plinthTrim);

    // Sculpted chalice silhouette using LatheGeometry
    const cupPoints = [
      new THREE.Vector2(0.01, 0.25),
      new THREE.Vector2(0.24, 0.25),
      new THREE.Vector2(0.16, 0.34),
      new THREE.Vector2(0.075, 0.48),
      new THREE.Vector2(0.11, 0.62),
      new THREE.Vector2(0.07, 0.72),
      new THREE.Vector2(0.25, 0.90),
      new THREE.Vector2(0.32, 1.15),
      new THREE.Vector2(0.34, 1.32),
      new THREE.Vector2(0.29, 1.32),
      new THREE.Vector2(0.25, 1.05),
      new THREE.Vector2(0.01, 0.88),
    ];
    const chalice = new THREE.Mesh(trackGeo(new THREE.LatheGeometry(cupPoints, 32)), goldCupMat);
    chalice.castShadow = true;
    group.add(chalice);

    // Emerald enamel belt around the goblet waist
    const emeraldBelt = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.285, 0.022, 12, 32)), emeraldGemMat);
    emeraldBelt.rotation.x = Math.PI / 2;
    emeraldBelt.position.y = 1.04;
    group.add(emeraldBelt);

    // Twin sweeping victory handles
    for (const side of [-1, 1]) {
      const handle = new THREE.Mesh(
        trackGeo(new THREE.TorusGeometry(0.19, 0.026, 12, 28, Math.PI * 1.18)),
        goldCupMat
      );
      handle.position.set(side * 0.29, 1.10, 0);
      handle.rotation.z = side === 1 ? -Math.PI * 0.56 : Math.PI * 0.44;
      handle.castShadow = true;
      group.add(handle);
    }

    // Domed trophy lid & crowning emerald star crest
    const lid = new THREE.Mesh(
      trackGeo(new THREE.SphereGeometry(0.29, 24, 12, 0, Math.PI * 2, 0, Math.PI * 0.35)),
      goldCupMat
    );
    lid.position.y = 1.18;
    group.add(lid);

    const starCrest = new THREE.Mesh(trackGeo(new THREE.OctahedronGeometry(0.11, 0)), emeraldGemMat);
    starCrest.position.y = 1.54;
    starCrest.rotation.y = Math.PI / 4;
    group.add(starCrest);
  }

  return {
    group,
    dispose: () => {
      for (const g of geos) g.dispose();
      for (const m of mats) m.dispose();
    },
  };
}
