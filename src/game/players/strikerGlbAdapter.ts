import * as THREE from 'three';
import { type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { SharedPlayerAssets } from './assets';
import { buildCricketPlayer, deriveAccentColor } from './cricketPlayerRig';
import { getLoadedMasterGltfSync, getOrLoadMasterGltf } from './modelPreloader';
import { recolorBakedKitTexture } from './roleGlbAdapter';
import type { CricketSkeleton, PlayerMaterials } from './types';

export const STRIKER_GLB_URL = '/assets/models/nextgen_batsman_v1.glb';

const BONE_KEYS: (keyof CricketSkeleton)[] = [
  'pelvis',
  'spine',
  'chest',
  'neck',
  'head',
  'shoulderL',
  'shoulderR',
  'upperArmL',
  'upperArmR',
  'forearmL',
  'forearmR',
  'handL',
  'handR',
  'thighL',
  'thighR',
  'kneeL',
  'kneeR',
  'shinL',
  'shinR',
  'footL',
  'footR',
];

const TEXTURE_SLOTS = [
  'map',
  'normalMap',
  'roughnessMap',
  'metalnessMap',
  'emissiveMap',
  'aoMap',
  'alphaMap',
  'clearcoatNormalMap',
] as const;

export interface StrikerRestPose {
  pelvisY: number;
  upperArmL: THREE.Euler;
  upperArmR: THREE.Euler;
  forearmL: THREE.Euler;
  forearmR: THREE.Euler;
  thighL: THREE.Euler;
  thighR: THREE.Euler;
  footL: THREE.Euler;
  footR: THREE.Euler;
}

export interface StrikerGlbMetrics {
  source: 'procedural_fallback' | 'glb';
  triangles: number;
  vertices: number;
  drawCallsEstimate: number;
  materials: number;
  textures: number;
  bones: number;
  uncompressedVramMB: number;
}

export interface HybridStrikerRig {
  root: THREE.Group;
  readonly body: THREE.Group;
  readonly skeleton: CricketSkeleton;
  readonly batPivot: THREE.Group;
  readonly jerseyMat: THREE.MeshStandardMaterial;
  readonly pantsMat: THREE.MeshStandardMaterial;
  readonly accentMat: THREE.MeshStandardMaterial;
  readonly helmetMat: THREE.MeshStandardMaterial;
  readonly padMat: THREE.MeshStandardMaterial;
  readonly isGlbActive: boolean;
  readonly glbRestPose: StrikerRestPose | null;
  applyTeamColors: (primaryHex: string, secondaryHex?: string) => void;
  getMetrics: () => StrikerGlbMetrics;
  dispose: () => void;
}

export interface CreateHybridStrikerOptions {
  willowTex: THREE.CanvasTexture;
  assets: SharedPlayerAssets;
  shadowMaterial?: THREE.Material;
  glbUrl?: string;
  /** Optional callback fired once when the approved GLB swaps in over the instant fallback. */
  onGlbLoaded?: (rig: HybridStrikerRig) => void;
  /** Disable async GLB fetch (useful for verifying procedural fallback behavior). */
  forceProceduralFallback?: boolean;
}

function disposeObjectTreeWithTextures(root: THREE.Object3D): void {
  const geos = new Set<THREE.BufferGeometry>();
  const mats = new Set<THREE.Material>();
  const texs = new Set<THREE.Texture>();

  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh || obj instanceof THREE.SkinnedMesh || obj instanceof THREE.InstancedMesh) {
      if (obj.geometry && !geos.has(obj.geometry)) {
        geos.add(obj.geometry);
        obj.geometry.dispose();
      }
      const list = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of list) {
        if (!m || mats.has(m)) continue;
        mats.add(m);
        const rec = m as unknown as Record<string, unknown>;
        for (const slot of TEXTURE_SLOTS) {
          const tex = rec[slot];
          if (tex instanceof THREE.Texture && !texs.has(tex)) {
            texs.add(tex);
            tex.dispose();
          }
        }
        m.dispose();
      }
    }
  });
}

function measureTreeMetrics(
  root: THREE.Object3D,
  source: 'procedural_fallback' | 'glb',
  bones: number
): StrikerGlbMetrics {
  let triangles = 0;
  let vertices = 0;
  let meshes = 0;
  const mats = new Set<THREE.Material>();
  const texs = new Set<THREE.Texture>();
  let textureBytes = 0;

  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh || obj instanceof THREE.SkinnedMesh) {
      meshes++;
      const g = obj.geometry;
      if (g) {
        vertices += g.attributes.position?.count ?? 0;
        triangles += g.index
          ? g.index.count / 3
          : (g.attributes.position?.count ?? 0) / 3;
      }
      const list = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of list) {
        if (!m || mats.has(m)) continue;
        mats.add(m);
        const rec = m as unknown as Record<string, unknown>;
        for (const slot of TEXTURE_SLOTS) {
          const tex = rec[slot];
          if (tex instanceof THREE.Texture && !texs.has(tex)) {
            texs.add(tex);
            const img = tex.image as { width?: number; height?: number } | undefined;
            if (img?.width && img?.height) {
              // RGBA8 uncompressed + mipmap pyramid (~1.333x)
              textureBytes += img.width * img.height * 4 * 1.333;
            }
          }
        }
      }
    }
  });

  return {
    source,
    triangles: Math.round(triangles),
    vertices,
    drawCallsEstimate: meshes,
    materials: mats.size,
    textures: texs.size,
    bones,
    uncompressedVramMB: +(textureBytes / (1024 * 1024)).toFixed(2),
  };
}

function extractSkeletonFromGlb(glbScene: THREE.Object3D): CricketSkeleton | null {
  const map: Partial<Record<keyof CricketSkeleton, THREE.Object3D>> = {};
  for (const key of BONE_KEYS) {
    const found = glbScene.getObjectByName(key);
    if (!found) return null;
    map[key] = found;
  }
  return map as unknown as CricketSkeleton;
}

/**
 * Creates a Striker rig backed immediately by the existing procedural striker model,
 * then asynchronously swaps in the approved `nextgen_batsman_v1.glb` without modifying
 * its geometry, baked textures, or 21-bone skeletal rig.
 */
export function createHybridStrikerRig(opts: CreateHybridStrikerOptions): HybridStrikerRig {
  const root = new THREE.Group();
  root.name = 'cricket_player_striker_hybrid';

  // 1. Instant synchronous procedural fallback (zero blank frame or gameplay stall)
  const fallback = buildCricketPlayer('striker', opts.assets, {
    jerseyColor: '#1D4ED8',
    helmetColor: '#1E3A8A',
    pantsColor: '#1D4ED8',
    padColor: '#1D4ED8',
    skinTone: '#DCA27B',
    willowTexture: opts.willowTex,
    includeShadowDisc: true,
    shadowMaterial: opts.shadowMaterial,
    shadowScale: 1.0,
  });

  // Mount procedural internals directly under hybrid root so root transforms stay stable
  const fallbackContainer = new THREE.Group();
  fallbackContainer.name = 'striker_procedural_fallback';
  while (fallback.root.children.length > 0) {
    fallbackContainer.add(fallback.root.children[0]);
  }
  root.add(fallbackContainer);

  let activeBody: THREE.Group = fallback.body;
  let activeSkeleton: CricketSkeleton = fallback.skeleton;
  let activeBatPivot: THREE.Group = fallback.batPivot!;
  let activeGlbActive = false;
  let glbContainer: THREE.Group | null = null;
  let glbRestPose: StrikerRestPose | null = null;
  let disposed = false;

  // Track last requested team colors so async GLB swap applies safely right away.
  // Only recolor the GLB when applyTeamColors() is explicitly called (HomeHero3D keeps
  // the 100% untouched approved royal-blue textures).
  let hasExplicitTeamColors = false;
  let lastPrimary = '#1D4ED8';
  let lastSecondary: string | undefined;

  // Captured original GLB material/texture refs for non-destructive per-team recoloring
  let glbHelmetMat: THREE.MeshStandardMaterial | null = null;
  let glbPadMat: THREE.MeshStandardMaterial | null = null;
  let glbGloveAccentMat: THREE.MeshStandardMaterial | null = null;
  let glbJerseyTrimMat: THREE.MeshStandardMaterial | null = null;
  let glbAccentCyanMat: THREE.MeshStandardMaterial | null = null;
  let glbJerseyMat: THREE.MeshStandardMaterial | null = null;
  let glbTrousersMat: THREE.MeshStandardMaterial | null = null;
  let glbOrigJerseyTex: THREE.Texture | null = null;
  let glbOrigTrousersTex: THREE.Texture | null = null;
  let glbOwnedJerseyTex: THREE.CanvasTexture | null = null;
  let glbOwnedTrousersTex: THREE.CanvasTexture | null = null;
  const glbClonedKitMats: THREE.MeshStandardMaterial[] = [];
  let appliedGlbKey = '';

  const fallbackMats: PlayerMaterials = fallback.materials;

  const disposeOwnedRecoloredTextures = () => {
    if (glbOwnedJerseyTex) {
      glbOwnedJerseyTex.dispose();
      glbOwnedJerseyTex = null;
    }
    if (glbOwnedTrousersTex) {
      glbOwnedTrousersTex.dispose();
      glbOwnedTrousersTex = null;
    }
  };

  const applyTeamColors = (primaryHex: string, secondaryHex?: string) => {
    hasExplicitTeamColors = true;
    lastPrimary = primaryHex;
    lastSecondary = secondaryHex;

    // Always keep procedural fallback materials fully synced
    const accent = deriveAccentColor(primaryHex, secondaryHex);
    const accentHex = '#' + accent.getHexString();
    fallbackMats.jerseyMat.color.set(primaryHex);
    fallbackMats.pantsMat.color.set(primaryHex);
    fallbackMats.padMat.color.set(primaryHex);
    fallbackMats.helmetMat.color.set(primaryHex);
    fallbackMats.accentMat.color.copy(accent);

    if (!activeGlbActive) return;
    const key = `${primaryHex.toLowerCase()}|${accentHex.toLowerCase()}`;
    if (key === appliedGlbKey) return;
    appliedGlbKey = key;

    // Non-destructively recolor baked blue/cyan jersey & trouser textures from clean originals
    disposeOwnedRecoloredTextures();
    if (glbJerseyMat) {
      glbJerseyMat.color.set('#FFFFFF');
      if (glbOrigJerseyTex) {
        glbOwnedJerseyTex = recolorBakedKitTexture(glbOrigJerseyTex, primaryHex, accentHex);
        glbJerseyMat.map = glbOwnedJerseyTex ?? glbOrigJerseyTex;
        glbJerseyMat.needsUpdate = true;
      }
    }
    if (glbTrousersMat) {
      glbTrousersMat.color.set('#FFFFFF');
      if (glbOrigTrousersTex) {
        glbOwnedTrousersTex = recolorBakedKitTexture(glbOrigTrousersTex, primaryHex, accentHex);
        glbTrousersMat.map = glbOwnedTrousersTex ?? glbOrigTrousersTex;
        glbTrousersMat.needsUpdate = true;
      }
    }

    const primaryColor = new THREE.Color(primaryHex);
    if (glbHelmetMat) glbHelmetMat.color.copy(primaryColor);
    if (glbPadMat) glbPadMat.color.copy(primaryColor);
    if (glbGloveAccentMat) glbGloveAccentMat.color.copy(primaryColor).multiplyScalar(0.90);
    if (glbJerseyTrimMat) glbJerseyTrimMat.color.copy(primaryColor).multiplyScalar(0.94);
    if (glbAccentCyanMat) glbAccentCyanMat.color.copy(accent);
  };

  const rig: HybridStrikerRig = {
    root,
    get body() {
      return activeBody;
    },
    get skeleton() {
      return activeSkeleton;
    },
    get batPivot() {
      return activeBatPivot;
    },
    jerseyMat: fallbackMats.jerseyMat,
    pantsMat: fallbackMats.pantsMat,
    accentMat: fallbackMats.accentMat,
    helmetMat: fallbackMats.helmetMat,
    padMat: fallbackMats.padMat,
    get isGlbActive() {
      return activeGlbActive;
    },
    get glbRestPose() {
      return glbRestPose;
    },
    applyTeamColors,
    getMetrics: () =>
      measureTreeMetrics(
        activeGlbActive && glbContainer ? glbContainer : fallbackContainer,
        activeGlbActive ? 'glb' : 'procedural_fallback',
        BONE_KEYS.length
      ),
    dispose: () => {
      if (disposed) return;
      disposed = true;
      disposeOwnedRecoloredTextures();
      // Do NOT dispose glbOrigJerseyTex / glbOrigTrousersTex — they belong to the
      // shared master GLTF template cached in modelPreloader.
      glbOrigJerseyTex = null;
      glbOrigTrousersTex = null;
      for (const m of glbClonedKitMats) {
        m.dispose();
      }
      glbClonedKitMats.length = 0;
      fallback.disposeInstance();
      if (glbContainer) {
        // Clear container hierarchy without disposing shared master template geometries
        glbContainer.clear();
        root.remove(glbContainer);
        glbContainer = null;
      }
      root.remove(fallbackContainer);
    },
  };

  // 2. Async load the approved GLB model when running in a browser with fetch/XHR
  const shouldLoadGlb =
    !opts.forceProceduralFallback &&
    typeof window !== 'undefined' &&
    typeof fetch === 'function';

  if (shouldLoadGlb) {
    // Hide the procedural placeholder while the approved GLB loads so MatchView & HomeHero3D
    // never flash or swap from the old model (restored only if loading fails).
    fallbackContainer.visible = false;

    const url = opts.glbUrl ?? STRIKER_GLB_URL;

    const setupStrikerFromGltf = (gltf: GLTF) => {
      if (disposed) return;
      const glbScene = SkeletonUtils.clone(gltf.scene) as THREE.Group;

      const extractedSkeleton = extractSkeletonFromGlb(glbScene);
      if (!extractedSkeleton) {
        fallbackContainer.visible = true;
        return;
      }

            // Capture baked A-pose rest rotations directly from the GLB bones
            glbRestPose = {
              pelvisY: extractedSkeleton.pelvis.position.y,
              upperArmL: extractedSkeleton.upperArmL.rotation.clone(),
              upperArmR: extractedSkeleton.upperArmR.rotation.clone(),
              forearmL: extractedSkeleton.forearmL.rotation.clone(),
              forearmR: extractedSkeleton.forearmR.rotation.clone(),
              thighL: extractedSkeleton.thighL.rotation.clone(),
              thighR: extractedSkeleton.thighR.rotation.clone(),
              footL: extractedSkeleton.footL.rotation.clone(),
              footR: extractedSkeleton.footR.rotation.clone(),
            };

            // Configure shadows and capture material/texture references cleanly
            glbScene.traverse((obj) => {
              if (obj instanceof THREE.Mesh || obj instanceof THREE.SkinnedMesh) {
                const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
                const matName = mat?.name ?? '';
                const isAlphaDecal =
                  matName === 'mat_helmet_badge' || matName === 'mat_cricket_bat_decal';
                obj.castShadow = !isAlphaDecal;
                obj.receiveShadow = !isAlphaDecal;

                if (mat instanceof THREE.MeshStandardMaterial) {
                  if (matName === 'mat_jersey') {
                    const clonedMat = mat.clone();
                    glbClonedKitMats.push(clonedMat);
                    obj.material = clonedMat;
                    glbJerseyMat = clonedMat;
                    glbOrigJerseyTex = mat.map;
                  } else if (matName === 'mat_trousers') {
                    const clonedMat = mat.clone();
                    glbClonedKitMats.push(clonedMat);
                    obj.material = clonedMat;
                    glbTrousersMat = clonedMat;
                    glbOrigTrousersTex = mat.map;
                  } else if (matName === 'mat_helmet_shell') {
                    const clonedMat = mat.clone();
                    glbClonedKitMats.push(clonedMat);
                    obj.material = clonedMat;
                    glbHelmetMat = clonedMat;
                  } else if (matName === 'mat_batting_pads') {
                    const clonedMat = mat.clone();
                    glbClonedKitMats.push(clonedMat);
                    obj.material = clonedMat;
                    glbPadMat = clonedMat;
                  } else if (matName === 'mat_glove_accent') {
                    const clonedMat = mat.clone();
                    glbClonedKitMats.push(clonedMat);
                    obj.material = clonedMat;
                    glbGloveAccentMat = clonedMat;
                  } else if (matName === 'mat_jersey_trim') {
                    const clonedMat = mat.clone();
                    glbClonedKitMats.push(clonedMat);
                    obj.material = clonedMat;
                    glbJerseyTrimMat = clonedMat;
                  } else if (matName === 'mat_accent_cyan') {
                    const clonedMat = mat.clone();
                    glbClonedKitMats.push(clonedMat);
                    obj.material = clonedMat;
                    glbAccentCyanMat = clonedMat;
                  }
                }
              }
            });

            // Build clean GLB container preserving approved scale (1.0) & grounding (shoesMinY = 0.000m)
            const nextContainer = new THREE.Group();
            nextContainer.name = 'striker_approved_glb';
            nextContainer.add(glbScene);

            // Attach the existing soft contact shadow disc beneath the GLB striker root
            const glbShadowDisc = new THREE.Mesh(
              opts.assets.shadowDiscGeo,
              opts.shadowMaterial ?? opts.assets.defaultShadowMat
            );
            glbShadowDisc.name = 'striker_shadow_disc';
            glbShadowDisc.position.y = 0.018;
            glbShadowDisc.scale.setScalar(1.0);
            nextContainer.add(glbShadowDisc);

            // Reparent equipment_bat into a root-level bat_pivot matching the existing striker contract
            const glbBatObj = glbScene.getObjectByName('equipment_bat');
            const nextBatPivot = new THREE.Group();
            nextBatPivot.name = 'bat_pivot';
            if (glbBatObj) {
              glbBatObj.parent?.remove(glbBatObj);
              glbBatObj.position.set(0, 0, 0);
              glbBatObj.rotation.set(0, 0, 0);
              glbBatObj.scale.set(1, 1, 1);
              nextBatPivot.add(glbBatObj);
            }
            nextBatPivot.position.copy(activeBatPivot.position);
            nextBatPivot.rotation.copy(activeBatPivot.rotation);
            nextContainer.add(nextBatPivot);

            glbContainer = nextContainer;
            activeBody = glbScene;
            activeSkeleton = extractedSkeleton;
            activeBatPivot = nextBatPivot;
            activeGlbActive = true;

            // Apply explicit team colors BEFORE adding to scene so there is no blue flash on frame 1
            if (hasExplicitTeamColors) {
              applyTeamColors(lastPrimary, lastSecondary);
            }

            // Swap out procedural fallback cleanly
            fallbackContainer.visible = false;
            root.remove(fallbackContainer);
            root.add(nextContainer);

            if (opts.onGlbLoaded) {
              const notify = opts.onGlbLoaded;
              queueMicrotask(() => {
                if (!disposed) notify(rig);
              });
            }
    };

    const syncGltf = getLoadedMasterGltfSync(url);
    if (syncGltf) {
      setupStrikerFromGltf(syncGltf);
    } else {
      getOrLoadMasterGltf(url)
        .then(setupStrikerFromGltf)
        .catch(() => {
          if (!disposed) fallbackContainer.visible = true;
        });
    }
  }

  return rig;
}
