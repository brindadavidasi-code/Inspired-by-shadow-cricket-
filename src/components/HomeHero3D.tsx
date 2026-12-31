import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import {
  createStrikerBatterRig,
  createWillowTexture,
  detectSoftwareGL,
} from '../game/cricket3DScene';
import {
  resolveGraphicsQualityProfile,
  type GraphicsQualityProfile,
} from '../game/graphicsQuality';
import {
  createSoftShadowTexture,
  createStadiumEnvironment,
  createVenueEnvironmentTexture,
  getTonePalette,
  type StadiumEnvironmentController,
  type TonePalette,
} from '../game/stadiumEnvironment';
import type { GraphicsQualityPreference, StadiumDef, StadiumId } from '../game/types';

interface HomeHero3DProps {
  stadiumId?: StadiumId;
  graphicsQuality?: GraphicsQualityPreference;
  fallbackImage?: string;
  onReady?: () => void;
}

function createJerseyBackTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 256, 256);

  // Subtle athletic shoulder seam & side stripe matching existing royal blue jersey
  ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
  ctx.font = '800 34px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('NEXTGEN', 128, 72);

  ctx.font = '700 132px "Bebas Neue", sans-serif';
  ctx.fillStyle = '#FFFFFF';
  ctx.shadowColor = 'rgba(0, 0, 0, 0.32)';
  ctx.shadowBlur = 8;
  ctx.fillText('18', 128, 162);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Home Screen 3D stadium & player hero stage sharing the upgraded semi-realistic
 * 3-tier stadium environment and exact StrikerBatterRig.
 * Fully disposes all WebGL resources on unmount so gameplay & camera tracking
 * have 100% GPU headroom.
 */
export function HomeHero3D({
  stadiumId = 'mumbai',
  graphicsQuality = 'auto',
  fallbackImage,
  onReady,
}: HomeHero3DProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const stadiumEnvRef = useRef<StadiumEnvironmentController | null>(null);
  const heroPaletteRef = useRef<Partial<TonePalette> | null>(null);
  const initialStadiumRef = useRef<StadiumId>(stadiumId);
  const initialQualityRef = useRef<GraphicsQualityPreference>(graphicsQuality);
  const applyQualityRef = useRef<((pref: GraphicsQualityPreference) => void) | null>(null);
  const onReadyRef = useRef<(() => void) | undefined>(onReady);
  onReadyRef.current = onReady;
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);

  useEffect(() => {
    const mountEl = mountRef.current;
    if (!mountEl) return;

    let disposed = false;
    let rafId = 0;
    let fenceTimer: ReturnType<typeof setTimeout> | null = null;
    let pauseTimer: ReturnType<typeof setTimeout> | null = null;
    let readyFired = false;

    const notifyReady = () => {
      if (readyFired || disposed) return;
      readyFired = true;
      onReadyRef.current?.();
    };

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        powerPreference: 'high-performance',
        alpha: false,
      });
    } catch {
      notifyReady();
      return;
    }

    const gl = renderer.getContext();
    if (!gl) {
      renderer.dispose();
      notifyReady();
      return;
    }

    const isSoftwareGl = detectSoftwareGL(gl);
    const isMobileGpu =
      typeof navigator !== 'undefined' &&
      (/Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
        Math.min(window.innerWidth, window.innerHeight) < 768);

    let activeHeroProfile: GraphicsQualityProfile = resolveGraphicsQualityProfile(
      isSoftwareGl,
      isMobileGpu,
      initialQualityRef.current
    );

    renderer.setPixelRatio(
      isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, activeHeroProfile.pixelRatioCap)
    );
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.14;
    renderer.shadowMap.enabled = !isSoftwareGl && activeHeroProfile.shadowMapSize > 0;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const initW = Math.max(1, mountEl.clientWidth || window.innerWidth);
    const initH = Math.max(1, mountEl.clientHeight || window.innerHeight);
    renderer.setSize(initW, initH, false);
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    mountEl.innerHTML = '';
    mountEl.appendChild(renderer.domElement);

    const maxAniso = isSoftwareGl
      ? 1
      : Math.min(activeHeroProfile.anisoCap, renderer.capabilities.getMaxAnisotropy());
    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    const ownedTextures: THREE.Texture[] = [];
    const ownTex = <T extends THREE.Texture>(t: T): T => {
      ownedTextures.push(t);
      return t;
    };

    const scene = new THREE.Scene();
    let envTarget: THREE.WebGLRenderTarget | null = null;
    let latestHeroPal: TonePalette | null = null;
    let latestHeroTone: StadiumDef['ambientTone'] = 'dusk';

    const applyHeroHdrEnv = (pal: TonePalette, skyTone: StadiumDef['ambientTone']) => {
      latestHeroPal = pal;
      latestHeroTone = skyTone;
      const envW = activeHeroProfile.hdriEnvSize || 64;
      const envH = Math.max(32, Math.floor(envW / 2));
      let eqTex: THREE.CanvasTexture | null = null;
      try {
        eqTex = createVenueEnvironmentTexture(pal, skyTone, envW, envH);
        eqTex.mapping = THREE.EquirectangularReflectionMapping;
        const pmrem = new THREE.PMREMGenerator(renderer);
        pmrem.compileEquirectangularShader();
        const nextTarget = pmrem.fromEquirectangular(eqTex);
        pmrem.dispose();
        eqTex.dispose();
        envTarget?.dispose();
        envTarget = nextTarget;
        scene.environment = envTarget.texture;
      } catch {
        eqTex?.dispose();
      }
    };

    const camera = new THREE.PerspectiveCamera(56, initW / initH, 0.15, 260);

    // Warm/cool 3-point stadium lighting harmonized with the blue floodlit night sky
    const hemiLight = new THREE.HemisphereLight('#7CC4FF', '#1F5C2D', 1.3);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight('#FFF1D4', 2.45);
    keyLight.position.set(16, 28, -20);
    const heroShadowSize = activeHeroProfile.shadowMapSize || 512;
    keyLight.shadow.mapSize.set(heroShadowSize, heroShadowSize);
    keyLight.shadow.camera.near = 2;
    keyLight.shadow.camera.far = 80;
    const d = 8;
    keyLight.shadow.camera.left = -d;
    keyLight.shadow.camera.right = d;
    keyLight.shadow.camera.top = d;
    keyLight.shadow.camera.bottom = -d;
    keyLight.shadow.bias = -0.0006;
    keyLight.shadow.normalBias = 0.025;
    keyLight.shadow.radius = activeHeroProfile.shadowRadius;
    keyLight.castShadow = !isSoftwareGl && activeHeroProfile.shadowMapSize > 0;
    scene.add(keyLight);

    // Cool rear-left rim light separating the blue jersey & helmet from the stadium bowl
    const rimLight = new THREE.DirectionalLight('#60A5FA', 1.45);
    rimLight.position.set(-10, 10, 14);
    scene.add(rimLight);

    const softFill = new THREE.DirectionalLight('#BAE6FD', 0.72);
    softFill.position.set(8, 6, 12);
    scene.add(softFill);

    // Deep-blue twilight stadium atmosphere inspired by the Home Screen reference
    const baseDusk = getTonePalette('dusk');
    const heroPaletteOverride: Partial<TonePalette> = {
      ...baseDusk,
      skyTop: '#061B49',
      skyMid: '#0D438E',
      skyHorizon: '#2D7EC8',
      fog: '#143F7A',
      fogDensity: 0.0052,
      hemiSky: '#7CC4FF',
      hemiGround: '#1F5C2D',
      hemiIntensity: 1.3,
      ambientBoost: 0,
      sunColor: '#FFF1D4',
      sunIntensity: 2.45,
      sunPos: [16, 28, -20],
      rimColor: '#60A5FA',
      rimIntensity: 1.45,
      rimPos: [-10, 10, 14],
      floodlightColor: '#F0F9FF',
      floodHaloOpacity: 0.44,
      exposure: 1.14,
      skyTone: 'dusk',
    };

    heroPaletteRef.current = heroPaletteOverride;
    rendererRef.current = renderer;
    sceneRef.current = scene;
    cameraRef.current = camera;

    let stadiumEnv: StadiumEnvironmentController | null = null;
    try {
      stadiumEnv = createStadiumEnvironment({
        scene,
        renderer,
        hemiLight,
        sunLight: keyLight,
        rimLight,
        maxAniso,
        includePitch: false,
        includeSightscreen: false,
        includeMarkings: false,
        crowdCount: Math.min(840, activeHeroProfile.crowdCount),
        outfieldTexSize: activeHeroProfile.outfieldTexSize,
        initialStadiumId: initialStadiumRef.current,
        initialPaletteOverride: heroPaletteOverride,
        volumetricBeams: activeHeroProfile.volumetricBeams,
        onEnvironmentChange: (pal, skyTone) => {
          applyHeroHdrEnv(pal, skyTone);
        },
      });
      stadiumEnvRef.current = stadiumEnv;
    } catch (err) {
      console.error('HomeHero3D stadium init failed:', err);
    }

    applyQualityRef.current = (pref) => {
      const nextProf = resolveGraphicsQualityProfile(isSoftwareGl, isMobileGpu, pref);
      const prevHdri = activeHeroProfile.hdriEnvSize;
      activeHeroProfile = nextProf;
      renderer.setPixelRatio(
        isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, nextProf.pixelRatioCap)
      );
      const canShadow = !isSoftwareGl && nextProf.shadowMapSize > 0;
      renderer.shadowMap.enabled = canShadow;
      keyLight.castShadow = canShadow;
      keyLight.shadow.radius = nextProf.shadowRadius;
      if (canShadow && keyLight.shadow.mapSize.x !== nextProf.shadowMapSize) {
        keyLight.shadow.map?.dispose();
        keyLight.shadow.map = null;
        keyLight.shadow.mapSize.set(nextProf.shadowMapSize, nextProf.shadowMapSize);
        keyLight.shadow.needsUpdate = true;
      }
      stadiumEnv?.setVolumetricBeamsEnabled?.(nextProf.volumetricBeams);
      if (latestHeroPal && nextProf.hdriEnvSize !== prevHdri) {
        applyHeroHdrEnv(latestHeroPal, latestHeroTone);
      }
      if (!disposed) {
        renderer.render(scene, camera);
      }
    };

    // Soft radial contact shadow shared with player rig
    const softShadowTex = ownTex(createSoftShadowTexture());
    const actorShadowMat = new THREE.MeshBasicMaterial({
      map: softShadowTex,
      transparent: true,
      opacity: 0.48,
      depthWrite: false,
    });

    // Reuse the approved GLB striker with instant procedural fallback (helmet, grille, pads, gloves, bat)
    const willowTex = ownTex(createWillowTexture());
    let backPrint: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial> | null = null;

    let striker!: ReturnType<typeof createStrikerBatterRig>;
    const applyHeroPose = () => {
      if (!striker) return;
      if (striker.isGlbActive && striker.glbRestPose) {
        const rest = striker.glbRestPose;
        if (backPrint) backPrint.visible = false; // GLB jersey texture already has NEXTGEN 18 baked in
        striker.skeleton.pelvis.position.y = rest.pelvisY;
        striker.skeleton.spine.rotation.set(0.03, 0, 0);
        striker.skeleton.head.rotation.set(-0.02, 0, 0);
        striker.skeleton.upperArmL.rotation.copy(rest.upperArmL);
        striker.skeleton.forearmL.rotation.copy(rest.forearmL);
        striker.skeleton.upperArmR.rotation.copy(rest.upperArmR);
        striker.skeleton.forearmR.rotation.copy(rest.forearmR);
        striker.skeleton.thighL.rotation.copy(rest.thighL);
        striker.skeleton.thighR.rotation.copy(rest.thighR);
        striker.skeleton.footL.rotation.copy(rest.footL);
        striker.skeleton.footR.rotation.copy(rest.footR);
        striker.skeleton.kneeL.rotation.set(0, 0, 0);
        striker.skeleton.kneeR.rotation.set(0, 0, 0);
        // Natural resting bat held alongside right leg (handle clears handR, toe clears turf)
        striker.batPivot.position.set(0.32, 0.805, 0.04);
        striker.batPivot.rotation.set(0.06, 0.18, -0.06);
      } else {
        if (backPrint) backPrint.visible = true;
        // Heroic upright stance facing the floodlit stadium bowl (matching Home Screen visual reference)
        striker.skeleton.spine.rotation.x = 0.04;
        striker.skeleton.head.rotation.x = -0.04;
        striker.skeleton.upperArmL.rotation.set(-0.08, 0, 0.14);
        striker.skeleton.forearmL.rotation.set(-0.22, 0, -0.08);
        striker.skeleton.upperArmR.rotation.set(-0.06, 0, -0.16);
        striker.skeleton.forearmR.rotation.set(-0.18, 0, 0.06);
        striker.skeleton.thighL.rotation.z = 0.06;
        striker.skeleton.thighR.rotation.z = -0.06;
        striker.skeleton.kneeL.rotation.x = 0.03;
        striker.skeleton.kneeR.rotation.x = 0.03;
        striker.skeleton.pelvis.position.y += 0.0074;

        // Natural resting bat held alongside right leg matching the reference silhouette
        striker.batPivot.position.set(0.28, 0.798, 0.06);
        striker.batPivot.rotation.set(0.08, 0.22, 0.18);
      }
    };

    let fallbackRevealTimer: ReturnType<typeof setTimeout> | null = null;
    striker = createStrikerBatterRig(willowTex, actorShadowMat, undefined, {
      onGlbLoaded: () => {
        if (disposed || !striker) return;
        if (fallbackRevealTimer) {
          clearTimeout(fallbackRevealTimer);
          fallbackRevealTimer = null;
        }
        applyHeroPose();
        striker.root.visible = true;
        renderer.render(scene, camera);
        notifyReady();
      },
    });
    // Hide placeholder only while the approved GLB is still downloading (never hide a cached GLB)
    striker.root.visible = striker.isGlbActive;
    if (!striker.isGlbActive) {
      fallbackRevealTimer = setTimeout(() => {
        if (!disposed && striker) {
          striker.root.visible = true;
          renderer.render(scene, camera);
          notifyReady();
        }
      }, 2800);
    }

    // Rear jersey print decal (NEXTGEN / 18) for procedural fallback ONLY (hidden once GLB loads)
    const jerseyBackTex = ownTex(createJerseyBackTexture());
    backPrint = new THREE.Mesh(
      new THREE.PlaneGeometry(0.28, 0.28),
      new THREE.MeshBasicMaterial({
        map: jerseyBackTex,
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
      })
    );
    // Upper-back torso surface in spine local space measures z = -0.1482; offset cleanly to -0.153
    backPrint.position.set(0, 0.28, -0.153);
    backPrint.rotation.set(0, Math.PI, 0);
    striker.skeleton.spine.add(backPrint);

    applyHeroPose();

    // Hero rear 3/4 stance facing the floodlit stadium bowl
    striker.root.rotation.y = Math.PI + 0.28;
    scene.add(striker.root);

    // Layout helper keeping player cleanly on the right side across 9:16, 9:20, and desktop widths
    let heroBaseX = 0.48;
    let heroBaseZ = 1.0;
    const camTarget = new THREE.Vector3(0.08, 1.32, -10.0);
    const camBasePos = new THREE.Vector3(0.0, 1.38, 4.35);

    const applyLayout = (w: number, h: number) => {
      const asp = w / Math.max(1, h);
      camera.aspect = asp;
      if (asp < 0.85) {
        // Portrait Android (9:16 -> 20:9): adjust camera distance slightly on very tall phones
        camera.fov = asp < 0.5 ? 58 : 55;
        camBasePos.set(0.0, 1.36, asp < 0.5 ? 4.72 : 4.28);
        camTarget.set(0.06, 1.36, -12.0);
        const dist = camBasePos.z - heroBaseZ;
        const halfH = dist * Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5));
        const halfW = halfH * asp;
        heroBaseX = THREE.MathUtils.clamp(halfW * 0.56, 0.34, 0.72);
        heroBaseZ = 0.92;
        striker.root.scale.setScalar(1.0);
        striker.root.position.set(heroBaseX, 0, heroBaseZ);
      } else {
        // Tablet / desktop landscape: generous heroic framing on right third
        camera.fov = 48;
        camBasePos.set(0.0, 1.48, 4.95);
        camTarget.set(0.0, 1.3, -12.0);
        const dist = camBasePos.z - 0.85;
        const halfH = dist * Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5));
        const halfW = halfH * asp;
        heroBaseX = THREE.MathUtils.clamp(halfW * 0.44, 0.95, 2.35);
        heroBaseZ = 0.85;
        striker.root.scale.setScalar(1.16);
        striker.root.position.set(heroBaseX, 0, heroBaseZ);
      }
      camera.position.copy(camBasePos);
      camera.lookAt(camTarget);
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
    };

    applyLayout(initW, initH);

    // Pre-compile WebGL shaders before first rendered frame on hardware GPUs
    if (!isSoftwareGl) {
      try {
        renderer.compile(scene, camera);
      } catch {
        // Ignore non-fatal shader compile prewarm errors
      }
    }

    const onResize = () => {
      if (disposed || !mountRef.current) return;
      const w = Math.max(1, mountRef.current.clientWidth || window.innerWidth);
      const h = Math.max(1, mountRef.current.clientHeight || window.innerHeight);
      applyLayout(w, h);
    };

    window.addEventListener('resize', onResize);

    // Software WebGL pacing helper (matches Three.js skill requirements)
    const afterDraw = (cb: () => void) => {
      const gl2 = renderer.getContext() as WebGL2RenderingContext;
      if (typeof gl2.fenceSync === 'function') {
        const sync = gl2.fenceSync(gl2.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl2.flush();
        const poll = () => {
          if (disposed) {
            if (sync) gl2.deleteSync(sync);
            return;
          }
          const st = sync ? gl2.getSyncParameter(sync, gl2.SYNC_STATUS) : gl2.SIGNALED;
          if (st === gl2.UNSIGNALED) {
            fenceTimer = setTimeout(poll, 5);
          } else {
            if (sync) gl2.deleteSync(sync);
            pauseTimer = setTimeout(cb, 80);
          }
        };
        fenceTimer = setTimeout(poll, 5);
      } else {
        pauseTimer = setTimeout(cb, 90);
      }
    };

    let elapsed = 0;
    let lastTs = performance.now();

    const tick = () => {
      if (disposed) return;
      const now = performance.now();
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;
      elapsed += dt;

      if (!reducedMotion) {
        // Gentle stadium life: subtle breathing + head glance + shoulder sway + micro parallax + GPU crowd wave
        const breath = Math.sin(elapsed * 1.45);
        const lookWave = Math.sin(elapsed * 0.55);
        const baseSpineX = striker.isGlbActive ? 0.03 : 0.04;
        const baseHeadX = striker.isGlbActive ? -0.02 : -0.04;
        const baseBatZ = striker.isGlbActive ? -0.06 : 0.18;
        striker.skeleton.spine.rotation.x = baseSpineX + breath * 0.018;
        striker.skeleton.spine.rotation.y = lookWave * 0.032;
        striker.skeleton.head.rotation.x = baseHeadX + breath * 0.012;
        striker.skeleton.head.rotation.y = lookWave * 0.095;
        striker.batPivot.rotation.z = baseBatZ + Math.sin(elapsed * 1.1) * 0.026;
        camera.position.x = camBasePos.x + Math.sin(elapsed * 0.42) * 0.075;
        camera.position.y = camBasePos.y + Math.sin(elapsed * 0.6) * 0.026;
        camera.lookAt(camTarget);
        stadiumEnv?.updateAtmosphere(elapsed, 0.14);
      } else {
        stadiumEnv?.updateAtmosphere(0, 0.06);
      }

      renderer.render(scene, camera);
      if (striker.isGlbActive) {
        notifyReady();
      }

      if (reducedMotion || (typeof document !== 'undefined' && document.hidden)) {
        return; // Single crisp frame when reduced motion is requested, or pause while backgrounded
      }
      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        rafId = requestAnimationFrame(tick);
      }
    };

    const handleVisibilityChange = () => {
      if (disposed || reducedMotion || typeof document === 'undefined') return;
      if (document.hidden) {
        if (rafId) {
          cancelAnimationFrame(rafId);
          rafId = 0;
        }
        if (fenceTimer) {
          clearTimeout(fenceTimer);
          fenceTimer = null;
        }
        if (pauseTimer) {
          clearTimeout(pauseTimer);
          pauseTimer = null;
        }
      } else if (!rafId) {
        rafId = requestAnimationFrame(tick);
      }
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }

    const handleContextLost = (e: Event) => {
      e.preventDefault();
    };
    renderer.domElement.addEventListener('webglcontextlost', handleContextLost, false);

    tick();

    return () => {
      disposed = true;
      stadiumEnvRef.current = null;
      heroPaletteRef.current = null;
      applyQualityRef.current = null;
      rendererRef.current = null;
      sceneRef.current = null;
      cameraRef.current = null;
      window.removeEventListener('resize', onResize);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
      renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);
      if (rafId) cancelAnimationFrame(rafId);
      if (fenceTimer) clearTimeout(fenceTimer);
      if (pauseTimer) clearTimeout(pauseTimer);
      if (fallbackRevealTimer) clearTimeout(fallbackRevealTimer);

      stadiumEnv?.dispose();
      if (backPrint) {
        backPrint.parent?.remove(backPrint);
        backPrint.geometry.dispose();
        backPrint.material.dispose();
      }
      scene.remove(striker.root);
      striker.dispose();
      actorShadowMat.dispose();
      envTarget?.dispose();
      ownedTextures.forEach((t) => t.dispose());
      const disposedGeos = new Set<THREE.BufferGeometry>();
      const disposedMats = new Set<THREE.Material>();
      scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh || obj instanceof THREE.InstancedMesh) {
          if (!disposedGeos.has(obj.geometry)) {
            disposedGeos.add(obj.geometry);
            obj.geometry.dispose();
          }
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const m of mats) {
            if (m && !disposedMats.has(m)) {
              disposedMats.add(m);
              m.dispose();
            }
          }
        } else if (obj instanceof THREE.Sprite) {
          if (!disposedMats.has(obj.material)) {
            disposedMats.add(obj.material);
            obj.material.dispose();
          }
        }
      });
      renderer.dispose();
      if (renderer.domElement.parentNode === mountEl) {
        mountEl.removeChild(renderer.domElement);
      }
    };
  }, []);

  // Swap stadium architecture smoothly in-place without tearing down WebGL context or striker GLB
  useEffect(() => {
    const env = stadiumEnvRef.current;
    const palette = heroPaletteRef.current;
    if (!env || !palette) return;
    try {
      env.applyStadium(stadiumId, palette);
      if (rendererRef.current && sceneRef.current && cameraRef.current) {
        rendererRef.current.render(sceneRef.current, cameraRef.current);
      }
    } catch (err) {
      console.error(`HomeHero3D failed switching stadium to ${stadiumId}:`, err);
    }
  }, [stadiumId]);

  useEffect(() => {
    applyQualityRef.current?.(graphicsQuality);
  }, [graphicsQuality]);

  return (
    <div className="absolute inset-0 overflow-hidden bg-[#061B49]">
      {/* Fallback stadium backdrop beneath WebGL canvas */}
      {fallbackImage ? (
        <img
          src={fallbackImage}
          alt=""
          aria-hidden="true"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover opacity-55"
        />
      ) : (
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-b from-[#061B49] via-[#0D438E] to-[#11422A]"
        />
      )}
      <div ref={mountRef} className="relative w-full h-full" />
    </div>
  );
}
