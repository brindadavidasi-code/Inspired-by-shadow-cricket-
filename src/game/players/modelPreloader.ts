import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';

// Enable Three.js internal cache so identical URLs are never re-fetched
THREE.Cache.enabled = true;

export const ALL_MODEL_URLS = {
  striker: '/assets/models/nextgen_batsman_v1.glb',
  bowler: '/assets/models/nextgen_bowler_v1.glb',
  fielder: '/assets/models/nextgen_fielder_v1.glb',
  wicketkeeper: '/assets/models/nextgen_wicketkeeper_v1.glb',
  non_striker: '/assets/models/nextgen_non_striker_v1.glb',
  umpire: '/assets/models/nextgen_umpire_v1.glb',
} as const;

export type ModelKey = keyof typeof ALL_MODEL_URLS;

// Permanent in-memory master cache for parsed GLTFs.
// Never evicted on match completion so subsequent matches and scene mounts are instant.
const masterGltfCache = new Map<string, GLTF>();
const masterLoadingPromises = new Map<string, Promise<GLTF>>();

let preloaderStarted = false;

/**
 * Loads and parses a GLB model once, storing the parsed GLTF in masterGltfCache permanently.
 */
export function getOrLoadMasterGltf(url: string): Promise<GLTF> {
  const cached = masterGltfCache.get(url);
  if (cached) {
    return Promise.resolve(cached);
  }

  const existingPromise = masterLoadingPromises.get(url);
  if (existingPromise) {
    return existingPromise;
  }

  const loader = new GLTFLoader();
  const promise = new Promise<GLTF>((resolve, reject) => {
    loader.load(
      url,
      (gltf) => {
        masterGltfCache.set(url, gltf);
        masterLoadingPromises.delete(url);
        resolve(gltf);
      },
      undefined,
      (error) => {
        masterLoadingPromises.delete(url);
        console.warn(`[ModelPreloader] Failed to load ${url}:`, error);
        reject(error);
      }
    );
  });

  masterLoadingPromises.set(url, promise);
  return promise;
}

/**
 * Checks if a model GLTF is already parsed and immediately available in memory.
 */
export function getLoadedMasterGltfSync(url: string): GLTF | null {
  return masterGltfCache.get(url) ?? null;
}

/**
 * Preloads all 6 approved player models on app initialization:
 * 1. Striker model is loaded immediately with high priority for instant HomeHero3D display.
 * 2. Remaining 5 models (Bowler, Fielder, Wicketkeeper, Non-Striker, Umpire) are preloaded
 *    in the background while the user is on the menu, ensuring zero loading delay when
 *    starting a match.
 */
export function preloadAllPlayerModels(): void {
  if (preloaderStarted || typeof window === 'undefined') return;
  preloaderStarted = true;

  // Priority 1: Load Striker GLB alone first so HomeHero3D & Stadium render smoothly on slow phones
  const secondaryUrls = [
    ALL_MODEL_URLS.bowler,
    ALL_MODEL_URLS.fielder,
    ALL_MODEL_URLS.wicketkeeper,
    ALL_MODEL_URLS.non_striker,
    ALL_MODEL_URLS.umpire,
  ];

  const scheduleIdle = (fn: () => void, delayMs = 180) => {
    if (typeof window.requestIdleCallback === 'function') {
      window.requestIdleCallback(() => fn(), { timeout: 1500 });
    } else {
      window.setTimeout(fn, delayMs);
    }
  };

  // Load secondary models one at a time after the striker finishes so they never fight
  // for bandwidth, GLTF parsing CPU, or GPU upload memory during initial app open.
  const loadNext = (index: number) => {
    if (index >= secondaryUrls.length) return;
    getOrLoadMasterGltf(secondaryUrls[index])
      .catch(() => {})
      .finally(() => {
        scheduleIdle(() => loadNext(index + 1), 220);
      });
  };

  getOrLoadMasterGltf(ALL_MODEL_URLS.striker)
    .catch(() => {})
    .finally(() => {
      window.setTimeout(() => scheduleIdle(() => loadNext(0), 250), 350);
    });
}
