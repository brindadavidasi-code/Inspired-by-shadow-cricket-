import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { SharedPlayerAssets } from './assets';
import { buildCricketPlayer, deriveAccentColor } from './cricketPlayerRig';
import type { CricketSkeleton, PlayerBuildOptions, PlayerMaterials } from './types';

export type NonStrikerRoleId =
  | 'non_striker'
  | 'bowler'
  | 'fielder'
  | 'wicketkeeper'
  | 'umpire';

export const ROLE_GLB_URLS: Record<NonStrikerRoleId, string> = {
  non_striker: '/assets/models/nextgen_non_striker_v1.glb',
  bowler: '/assets/models/nextgen_bowler_v1.glb',
  fielder: '/assets/models/nextgen_fielder_v1.glb',
  wicketkeeper: '/assets/models/nextgen_wicketkeeper_v1.glb',
  umpire: '/assets/models/nextgen_umpire_v1.glb',
};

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

export interface RoleGlbMetrics {
  role: NonStrikerRoleId;
  source: 'procedural_fallback' | 'glb';
  triangles: number;
  vertices: number;
  drawCallsEstimate: number;
  materials: number;
  textures: number;
  bones: number;
  uncompressedVramMB: number;
}

export interface HybridRoleRig {
  role: NonStrikerRoleId;
  root: THREE.Group;
  readonly body: THREE.Group;
  readonly skeleton: CricketSkeleton;
  readonly materials: PlayerMaterials;
  readonly batPivot?: THREE.Group;
  readonly handBall?: THREE.Mesh;
  readonly basePelvisY: number;
  readonly isGlbActive: boolean;
  readonly lod?: THREE.LOD;
  applyTeamColors: (primaryHex: string, secondaryHex?: string, emissiveLift?: boolean) => void;
  getMetrics: () => RoleGlbMetrics;
  dispose: () => void;
}

export interface CreateHybridRoleOptions extends PlayerBuildOptions {
  assets: SharedPlayerAssets;
  glbUrl?: string;
  onGlbLoaded?: (rig: HybridRoleRig) => void;
  forceProceduralFallback?: boolean;
}

interface SharedCacheEntry {
  promise: Promise<GLTF>;
  gltf: GLTF | null;
  refCount: number;
}

interface RecoloredMatEntry {
  mat: THREE.MeshStandardMaterial;
  ownedTex: THREE.Texture | null;
}

const gltfCache = new Map<string, SharedCacheEntry>();
const teamKitMatCache = new Map<string, RecoloredMatEntry>();

const TEXTURED_KIT_MATS = new Set(['mat_jersey', 'mat_trousers']);
const PRIMARY_SOLID_MATS = new Set([
  'mat_jersey_trim',
  'mat_cap_shell',
  'mat_helmet_shell',
  'mat_batting_pads',
  'mat_glove_accent',
]);
const ACCENT_SOLID_MATS = new Set(['mat_accent_cyan']);

function disposeObjectResources(root: THREE.Object3D): void {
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

function disposeTeamKitCacheForUrl(url: string): void {
  const prefix = `${url}|`;
  for (const [key, entry] of teamKitMatCache.entries()) {
    if (!key.startsWith(prefix)) continue;
    entry.ownedTex?.dispose();
    entry.mat.dispose();
    teamKitMatCache.delete(key);
  }
}

function acquireCachedGltf(url: string): Promise<GLTF> {
  let entry = gltfCache.get(url);
  if (!entry) {
    const loader = new GLTFLoader();
    const promise = new Promise<GLTF>((resolve, reject) => {
      loader.load(url, resolve, undefined, reject);
    });
    entry = { promise, gltf: null, refCount: 0 };
    gltfCache.set(url, entry);
    promise
      .then((gltf) => {
        if (entry) entry.gltf = gltf;
      })
      .catch(() => {
        if (gltfCache.get(url) === entry) {
          gltfCache.delete(url);
        }
      });
  }
  entry.refCount++;
  return entry.promise;
}

function releaseCachedGltf(url: string): void {
  const entry = gltfCache.get(url);
  if (!entry) return;
  entry.refCount = Math.max(0, entry.refCount - 1);
  if (entry.refCount === 0) {
    gltfCache.delete(url);
    disposeTeamKitCacheForUrl(url);
    if (entry.gltf) {
      disposeObjectResources(entry.gltf.scene);
      entry.gltf = null;
    } else {
      entry.promise
        .then((gltf) => disposeObjectResources(gltf.scene))
        .catch(() => {
          // Ignore failed load cleanup
        });
    }
  }
}

function extractSkeleton(sceneObj: THREE.Object3D): CricketSkeleton | null {
  const map: Partial<Record<keyof CricketSkeleton, THREE.Object3D>> = {};
  for (const key of BONE_KEYS) {
    const found = sceneObj.getObjectByName(key);
    if (!found) return null;
    map[key] = found;
  }
  return map as unknown as CricketSkeleton;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function clampByte(v: number): number {
  return v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v);
}

function rgbToHslDeg(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  const l = (max + min) * 0.5;
  if (d === 0) return [0, 0, l];
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) / 6;
  else if (max === gn) h = ((bn - rn) / d + 2) / 6;
  else h = ((rn - gn) / d + 4) / 6;
  return [h * 360, s, l];
}

function hexToRgb255(hex: string): [number, number, number] {
  const c = new THREE.Color(hex);
  const srgb = { r: 0, g: 0, b: 0 };
  c.getRGB(srgb, THREE.SRGBColorSpace);
  return [srgb.r * 255, srgb.g * 255, srgb.b * 255];
}

/**
 * Recolors baked royal-blue / cyan kit textures (`mat_jersey`, `mat_trousers`) into the
 * target team's primary & accent colors while preserving fabric shading, dark placket/hem
 * seams, and anti-aliased white graphics (`NEXTGEN`, `NG` crest, back numbers, buttons).
 * Never mutates the source GLTF texture.
 */
function recolorBakedKitTexture(
  sourceTex: THREE.Texture,
  primaryHex: string,
  accentHex: string
): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const img = sourceTex.image as (CanvasImageSource & { width?: number; height?: number }) | undefined;
  const w = img?.width ?? 0;
  const h = img?.height ?? 0;
  if (!img || w <= 0 || h <= 0) return null;

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.drawImage(img, 0, 0, w, h);
  let imageData: ImageData;
  try {
    imageData = ctx.getImageData(0, 0, w, h);
  } catch {
    return null;
  }

  const data = imageData.data;
  const [pr, pg, pb] = hexToRgb255(primaryHex);
  const [ar, ag, ab] = hexToRgb255(accentHex);

  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3];
    if (a < 10) continue;

    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const [hDeg, s, l] = rgbToHslDeg(r, g, b);

    // Preserve pure neutral white/light-grey graphics (NEXTGEN, crest ring, back number, buttons)
    if (s < 0.22 && l > 0.62) continue;

    // Only recolor baked royal/navy blue and cyan fabric tones
    if (hDeg < 175 || hDeg > 258 || s < 0.16) continue;

    // Detect cyan accent flanks/stripes/chest underline (#38BDF8 .. #7DD3FC)
    let cyanWeight = 0;
    if (hDeg <= 207 && g > r + 48 && b > g + 8) {
      const hBlend = hDeg <= 198 ? 1 : clamp01((207 - hDeg) / 9);
      const lBlend = clamp01((l - 0.36) / 0.18);
      cyanWeight = hBlend * lBlend;
    }

    // Preserve relative luminance shading from the baked texture without washing out bright kits
    const baseRatio = Math.max(0.32, Math.min(1.08, l / 0.48));
    const accentRatio = Math.max(0.45, Math.min(1.16, l / 0.58));

    const pR = pr * baseRatio;
    const pG = pg * baseRatio;
    const pB = pb * baseRatio;

    const aR = ar * accentRatio;
    const aG = ag * accentRatio;
    const aB = ab * accentRatio;

    let outR = pR + (aR - pR) * cyanWeight;
    let outG = pG + (aG - pG) * cyanWeight;
    let outB = pB + (aB - pB) * cyanWeight;

    // Smoothly preserve anti-aliased white edges on lettering & crest over the blue base
    if (s < 0.72 && l > 0.52 && cyanWeight < 0.35) {
      const whiteMix = clamp01((l - 0.52) / 0.44) * clamp01((0.72 - s) / 0.42);
      outR = outR + (255 - outR) * whiteMix;
      outG = outG + (255 - outG) * whiteMix;
      outB = outB + (255 - outB) * whiteMix;
    }

    data[i] = clampByte(outR);
    data[i + 1] = clampByte(outG);
    data[i + 2] = clampByte(outB);
  }

  ctx.putImageData(imageData, 0, 0);

  const outTex = new THREE.CanvasTexture(canvas);
  outTex.colorSpace = THREE.SRGBColorSpace;
  outTex.flipY = sourceTex.flipY;
  outTex.wrapS = sourceTex.wrapS;
  outTex.wrapT = sourceTex.wrapT;
  outTex.anisotropy = sourceTex.anisotropy;
  outTex.minFilter = sourceTex.minFilter;
  outTex.magFilter = sourceTex.magFilter;
  outTex.needsUpdate = true;
  return outTex;
}

function getOrCreateRecoloredKitMaterial(
  url: string,
  sourceMat: THREE.MeshStandardMaterial,
  primaryHex: string,
  secondaryHex: string | undefined,
  emissiveLift: boolean
): THREE.MeshStandardMaterial {
  const matName = sourceMat.name ?? '';
  const isTexturedKit = TEXTURED_KIT_MATS.has(matName);
  const isPrimarySolid = PRIMARY_SOLID_MATS.has(matName);
  const isAccentSolid = ACCENT_SOLID_MATS.has(matName);
  if (!isTexturedKit && !isPrimarySolid && !isAccentSolid) {
    return sourceMat;
  }

  const accentColor = deriveAccentColor(primaryHex, secondaryHex);
  const accentHex = '#' + accentColor.getHexString();
  const key = `${url}|${matName}|${primaryHex.toLowerCase()}|${accentHex.toLowerCase()}|${emissiveLift ? '1' : '0'}`;
  const cached = teamKitMatCache.get(key);
  if (cached) return cached.mat;

  const cloned = sourceMat.clone();
  let ownedTex: THREE.Texture | null = null;

  if (isTexturedKit) {
    cloned.color.set('#FFFFFF');
    if (sourceMat.map) {
      ownedTex = recolorBakedKitTexture(sourceMat.map, primaryHex, accentHex);
      if (ownedTex) {
        cloned.map = ownedTex;
      }
    }
    if (emissiveLift && cloned.map) {
      cloned.emissive.set('#FFFFFF');
      cloned.emissiveMap = cloned.map;
      cloned.emissiveIntensity = 0.12;
    } else {
      cloned.emissive.set('#000000');
      cloned.emissiveMap = null;
      cloned.emissiveIntensity = 0;
    }
  } else if (isPrimarySolid) {
    const shade = matName === 'mat_jersey_trim' ? 0.94 : matName === 'mat_glove_accent' ? 0.90 : 1.0;
    const c = new THREE.Color(primaryHex);
    if (shade !== 1.0) c.multiplyScalar(shade);
    cloned.color.copy(c);
    if (emissiveLift) {
      cloned.emissive.copy(c);
      cloned.emissiveIntensity = matName === 'mat_cap_shell' ? 0.14 : 0.12;
    } else {
      cloned.emissive.set('#000000');
      cloned.emissiveIntensity = 0;
    }
  } else if (isAccentSolid) {
    cloned.color.copy(accentColor);
    if (emissiveLift) {
      cloned.emissive.copy(accentColor);
      cloned.emissiveIntensity = 0.12;
    } else {
      cloned.emissive.set('#000000');
      cloned.emissiveIntensity = 0;
    }
  }

  cloned.needsUpdate = true;
  teamKitMatCache.set(key, { mat: cloned, ownedTex });
  return cloned;
}

function measureMetrics(
  role: NonStrikerRoleId,
  root: THREE.Object3D,
  source: 'procedural_fallback' | 'glb'
): RoleGlbMetrics {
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
              textureBytes += img.width * img.height * 4 * 1.333;
            }
          }
        }
      }
    }
  });

  return {
    role,
    source,
    triangles: Math.round(triangles),
    vertices,
    drawCallsEstimate: meshes,
    materials: mats.size,
    textures: texs.size,
    bones: BONE_KEYS.length,
    uncompressedVramMB: +(textureBytes / (1024 * 1024)).toFixed(2),
  };
}

/**
 * Builds a role rig synchronously from the existing procedural builder as instant fallback,
 * then asynchronously swaps in the Phase 2.5 AAA GLB while preserving the exact 21-bone
 * animation interface, equipment attachments (`equipment_bat`, `equipment_ball`),
 * contact shadows, and true team-kit recoloring across all distances and animation states.
 */
export function createHybridRoleRig(
  role: NonStrikerRoleId,
  opts: CreateHybridRoleOptions
): HybridRoleRig {
  const root = new THREE.Group();
  root.name = `cricket_player_${role}_hybrid`;

  const fallback = buildCricketPlayer(role, opts.assets, opts);
  const fallbackContainer = new THREE.Group();
  fallbackContainer.name = `${role}_procedural_fallback`;
  while (fallback.root.children.length > 0) {
    fallbackContainer.add(fallback.root.children[0]);
  }
  root.add(fallbackContainer);

  let activeBody: THREE.Group = fallback.body;
  let activeSkeleton: CricketSkeleton = fallback.skeleton;
  let activeBatPivot: THREE.Group | undefined = fallback.batPivot;
  let activeHandBall: THREE.Mesh | undefined = fallback.handBall;
  let activeBasePelvisY = fallback.skeleton.pelvis.position.y;
  let activeLod: THREE.LOD | undefined = fallback.lod;
  let activeGlb = false;
  let glbContainer: THREE.Group | null = null;
  let disposed = false;

  let lastPrimary = opts.jerseyColor ?? '#1D4ED8';
  let lastSecondary: string | undefined = opts.accentColor;
  let lastEmissiveLift = Boolean(opts.fieldEmissiveLift);

  const url = opts.glbUrl ?? ROLE_GLB_URLS[role];
  let acquiredCache = false;

  // Map each cloned GLB mesh to its original untouched source material so recoloring
  // can safely switch between any teams without compounding tints or mutating cache.
  const glbOriginalMatByMesh = new Map<THREE.Mesh, THREE.MeshStandardMaterial>();

  const applyTeamColors = (primaryHex: string, secondaryHex?: string, emissiveLift?: boolean) => {
    lastPrimary = primaryHex;
    lastSecondary = secondaryHex;
    if (typeof emissiveLift === 'boolean') lastEmissiveLift = emissiveLift;

    const accent = deriveAccentColor(primaryHex, secondaryHex);
    const mats = fallback.materials;
    mats.jerseyMat.color.set(primaryHex);
    mats.pantsMat.color.set(primaryHex);
    mats.padMat.color.set(primaryHex);
    mats.helmetMat.color.set(primaryHex);
    mats.capMat.color.set(primaryHex);
    mats.accentMat.color.copy(accent);
    if (lastEmissiveLift && role !== 'umpire') {
      mats.jerseyMat.emissive.set(primaryHex);
      mats.jerseyMat.emissiveIntensity = 0.22;
      mats.capMat.emissive.set(primaryHex);
      mats.capMat.emissiveIntensity = 0.16;
      mats.pantsMat.emissive.set(primaryHex);
      mats.pantsMat.emissiveIntensity = 0.16;
      mats.padMat.emissive.set(primaryHex);
      mats.padMat.emissiveIntensity = 0.14;
      mats.accentMat.emissive.copy(accent);
      mats.accentMat.emissiveIntensity = 0.14;
    }

    if (role === 'umpire' || glbOriginalMatByMesh.size === 0) return;

    for (const [mesh, origMat] of glbOriginalMatByMesh.entries()) {
      mesh.material = getOrCreateRecoloredKitMaterial(
        url,
        origMat,
        primaryHex,
        secondaryHex,
        lastEmissiveLift
      );
    }
  };

  const rig: HybridRoleRig = {
    role,
    root,
    get body() {
      return activeBody;
    },
    get skeleton() {
      return activeSkeleton;
    },
    materials: fallback.materials,
    get batPivot() {
      return activeBatPivot;
    },
    get handBall() {
      return activeHandBall;
    },
    get basePelvisY() {
      return activeBasePelvisY;
    },
    get isGlbActive() {
      return activeGlb;
    },
    get lod() {
      return activeLod;
    },
    applyTeamColors,
    getMetrics: () =>
      measureMetrics(
        role,
        activeGlb && glbContainer ? glbContainer : fallbackContainer,
        activeGlb ? 'glb' : 'procedural_fallback'
      ),
    dispose: () => {
      if (disposed) return;
      disposed = true;
      glbOriginalMatByMesh.clear();
      fallback.disposeInstance();
      if (glbContainer) {
        // Clear container hierarchy without double-disposing shared cached geometries/textures
        glbContainer.clear();
        glbContainer = null;
      }
      if (acquiredCache) {
        acquiredCache = false;
        releaseCachedGltf(url);
      }
    },
  };

  const shouldLoadGlb =
    !opts.forceProceduralFallback &&
    typeof window !== 'undefined' &&
    typeof fetch === 'function';

  if (shouldLoadGlb) {
    // Prevent the old procedural model from flashing and popping into the new GLB
    // during async load for fielders and the umpire (restored only on load failure).
    const hideFallbackWhileLoading = role === 'fielder' || role === 'umpire';
    if (hideFallbackWhileLoading) {
      fallbackContainer.visible = false;
    }

    acquiredCache = true;
    acquireCachedGltf(url)
      .then((gltf) => {
        if (disposed) return;
        // Clone independently for each role instance while sharing GPU geometry buffers!
        const clonedScene = SkeletonUtils.clone(gltf.scene) as THREE.Group;
        const extractedSkeleton = extractSkeleton(clonedScene);
        if (!extractedSkeleton) {
          if (hideFallbackWhileLoading) fallbackContainer.visible = true;
          return;
        }

        // Configure shadows and record original kit materials for safe per-team recoloring
        clonedScene.traverse((obj) => {
          if (obj instanceof THREE.Mesh || obj instanceof THREE.SkinnedMesh) {
            const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
            const matName = mat?.name ?? '';
            const isDecal = matName === 'mat_badge_ng' || matName === 'mat_cricket_bat_decal';
            obj.castShadow = !isDecal;
            obj.receiveShadow = !isDecal;

            if (
              role !== 'umpire' &&
              mat instanceof THREE.MeshStandardMaterial &&
              (TEXTURED_KIT_MATS.has(matName) ||
                PRIMARY_SOLID_MATS.has(matName) ||
                ACCENT_SOLID_MATS.has(matName))
            ) {
              glbOriginalMatByMesh.set(obj, mat);
            }
          }
        });

        const nextContainer = new THREE.Group();
        nextContainer.name = `${role}_approved_glb`;
        // Always render the GLB fielder directly at all distances so distant outfielders
        // never pop between the old procedural low-detail LOD mesh and the approved GLB.
        nextContainer.add(clonedScene);
        activeLod = undefined;

        if (opts.includeShadowDisc) {
          const shadowDisc = new THREE.Mesh(
            opts.assets.shadowDiscGeo,
            opts.shadowMaterial ?? opts.assets.defaultShadowMat
          );
          shadowDisc.name = `${role}_shadow_disc`;
          shadowDisc.position.y = 0.018;
          shadowDisc.scale.setScalar(opts.shadowScale ?? 0.96);
          nextContainer.add(shadowDisc);
        }

        // Preserve role-specific dynamic attachment references
        const glbBat = clonedScene.getObjectByName('equipment_bat');
        if (glbBat instanceof THREE.Group || glbBat instanceof THREE.Object3D) {
          if (role === 'non_striker') activeBatPivot = glbBat as THREE.Group;
        }
        const glbBall = clonedScene.getObjectByName('equipment_ball');
        if (glbBall instanceof THREE.Mesh) {
          if (activeHandBall) glbBall.visible = activeHandBall.visible;
          activeHandBall = glbBall;
        }

        // Apply team kit colors before attaching so there is no blue flash on frame 1
        applyTeamColors(lastPrimary, lastSecondary, lastEmissiveLift);

        // Swap in cleanly (procedural fallback is fully removed and hidden)
        fallbackContainer.visible = false;
        root.remove(fallbackContainer);
        root.add(nextContainer);

        glbContainer = nextContainer;
        activeBody = clonedScene;
        activeSkeleton = extractedSkeleton;
        activeBasePelvisY = extractedSkeleton.pelvis.position.y;
        activeGlb = true;

        opts.onGlbLoaded?.(rig);
      })
      .catch(() => {
        // Restore instant procedural fallback only if GLB fails to load
        if (!disposed && hideFallbackWhileLoading) {
          fallbackContainer.visible = true;
        }
      });
  }

  return rig;
}
