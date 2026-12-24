import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  createBoardTexture,
  createCrowdTexture,
  createFloodlightTower,
  createOutfieldTexture,
  createSkyTexture,
  createStrikerBatterRig,
  createWillowTexture,
  detectSoftwareGL,
  getTonePalette,
} from '../game/cricket3DScene';
import { buildStadiumStyleExtras, createHaloSpriteTexture } from '../game/stadiumStyles';
import type { StadiumId } from '../game/types';

interface HomeHero3DProps {
  stadiumId?: StadiumId;
  fallbackImage?: string;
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
 * Lightweight Home Screen 3D stadium & player hero stage reusing the exact
 * existing StrikerBatterRig and procedural stadium assets from cricket3DScene.
 * Fully disposes all WebGL resources on unmount so gameplay & camera tracking
 * have 100% GPU headroom.
 */
export function HomeHero3D({ stadiumId = 'mumbai', fallbackImage }: HomeHero3DProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const mountEl = mountRef.current;
    if (!mountEl) return;

    let disposed = false;
    let rafId = 0;
    let fenceTimer: ReturnType<typeof setTimeout> | null = null;
    let pauseTimer: ReturnType<typeof setTimeout> | null = null;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        powerPreference: 'high-performance',
        alpha: false,
      });
    } catch {
      return;
    }

    const gl = renderer.getContext();
    if (!gl) {
      renderer.dispose();
      return;
    }

    const isSoftwareGl = detectSoftwareGL(gl);
    const isMobileGpu =
      typeof navigator !== 'undefined' &&
      (/Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
        Math.min(window.innerWidth, window.innerHeight) < 768);

    renderer.setPixelRatio(
      isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, isMobileGpu ? 1.5 : 2)
    );
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.14;
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const initW = Math.max(1, mountEl.clientWidth || window.innerWidth);
    const initH = Math.max(1, mountEl.clientHeight || window.innerHeight);
    renderer.setSize(initW, initH, false);
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    mountEl.innerHTML = '';
    mountEl.appendChild(renderer.domElement);

    const maxAniso = isSoftwareGl ? 1 : Math.min(8, renderer.capabilities.getMaxAnisotropy());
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
    try {
      const pmrem = new THREE.PMREMGenerator(renderer);
      const roomEnv = new RoomEnvironment();
      envTarget = pmrem.fromScene(roomEnv, 0.04);
      roomEnv.dispose();
      pmrem.dispose();
      scene.environment = envTarget.texture;
    } catch {
      envTarget?.dispose();
      envTarget = null;
    }

    // Deep-blue twilight stadium atmosphere inspired by the Home Screen reference
    const basePalette = getTonePalette('dusk');
    const heroPalette = {
      ...basePalette,
      skyTop: '#061B49',
      skyMid: '#0D438E',
      skyHorizon: '#2D7EC8',
      fog: '#143F7A',
      fogDensity: 0.0052,
    };
    scene.fog = new THREE.FogExp2(heroPalette.fog, heroPalette.fogDensity);

    const camera = new THREE.PerspectiveCamera(56, initW / initH, 0.15, 260);

    // Warm/cool 3-point stadium lighting harmonized with the blue floodlit night sky
    const hemiLight = new THREE.HemisphereLight('#7CC4FF', '#1F5C2D', 1.3);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight('#FFF1D4', 2.45);
    keyLight.position.set(16, 28, -20);
    if (!isSoftwareGl) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(isMobileGpu ? 512 : 1024, isMobileGpu ? 512 : 1024);
      keyLight.shadow.camera.near = 2;
      keyLight.shadow.camera.far = 80;
      const d = 8;
      keyLight.shadow.camera.left = -d;
      keyLight.shadow.camera.right = d;
      keyLight.shadow.camera.top = d;
      keyLight.shadow.camera.bottom = -d;
      keyLight.shadow.bias = -0.0006;
    }
    scene.add(keyLight);

    // Cool rear-left rim light separating the blue jersey & helmet from the stadium bowl
    const rimLight = new THREE.DirectionalLight('#60A5FA', 1.45);
    rimLight.position.set(-10, 10, 14);
    scene.add(rimLight);

    const softFill = new THREE.DirectionalLight('#BAE6FD', 0.72);
    softFill.position.set(8, 6, 12);
    scene.add(softFill);

    // Sky dome (existing procedural sky builder)
    const skyTex = ownTex(createSkyTexture(heroPalette, 'dusk'));
    const skyMesh = new THREE.Mesh(
      new THREE.SphereGeometry(200, 24, 16),
      new THREE.MeshBasicMaterial({ map: skyTex, side: THREE.BackSide, fog: false })
    );
    scene.add(skyMesh);

    // Outfield lush stadium turf (existing procedural grass stripes builder)
    const outfieldTex = ownTex(createOutfieldTexture('rgba(20, 72, 34, 0.14)', maxAniso));
    const outfieldMat = new THREE.MeshStandardMaterial({
      map: outfieldTex,
      roughness: 0.94,
      metalness: 0.0,
      envMapIntensity: 0.22,
    });
    const outfield = new THREE.Mesh(new THREE.CircleGeometry(78, 64), outfieldMat);
    outfield.rotation.x = -Math.PI / 2;
    outfield.receiveShadow = true;
    scene.add(outfield);

    // Boundary rope
    const rope = new THREE.Mesh(
      new THREE.TorusGeometry(62, 0.14, 8, 96),
      new THREE.MeshStandardMaterial({ color: '#E2E8F0', roughness: 0.6 })
    );
    rope.rotation.x = Math.PI / 2;
    rope.position.y = 0.09;
    scene.add(rope);

    // Perimeter boards (existing builder)
    const boardTex = ownTex(createBoardTexture('#38BDF8', '#FFC20F'));
    const boardMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(64.5, 64.5, 1.35, 64, 1, true),
      new THREE.MeshStandardMaterial({ map: boardTex, side: THREE.BackSide, roughness: 0.6 })
    );
    boardMesh.position.y = 0.68;
    scene.add(boardMesh);

    // Lower & upper stadium crowd bowls (existing builder)
    const crowdTex = ownTex(createCrowdTexture());
    const lowerBowl = new THREE.Mesh(
      new THREE.CylinderGeometry(74, 65, 8.2, 64, 1, true),
      new THREE.MeshStandardMaterial({
        map: crowdTex,
        side: THREE.BackSide,
        roughness: 0.9,
        envMapIntensity: 0.2,
      })
    );
    lowerBowl.position.y = 4.1;
    scene.add(lowerBowl);

    const midDeck = new THREE.Mesh(
      new THREE.CylinderGeometry(77, 74, 1.1, 64, 1, true),
      new THREE.MeshStandardMaterial({ color: '#0A1E3E', side: THREE.BackSide, roughness: 0.5 })
    );
    midDeck.position.y = 8.6;
    scene.add(midDeck);

    const upperBowl = new THREE.Mesh(
      new THREE.CylinderGeometry(86, 76, 7.6, 64, 1, true),
      new THREE.MeshStandardMaterial({
        map: crowdTex,
        side: THREE.BackSide,
        roughness: 0.9,
        envMapIntensity: 0.2,
      })
    );
    upperBowl.position.y = 12.8;
    scene.add(upperBowl);

    const canopy = new THREE.Mesh(
      new THREE.RingGeometry(72, 90, 64),
      new THREE.MeshStandardMaterial({
        color: '#1E2A40',
        side: THREE.DoubleSide,
        roughness: 0.55,
        metalness: 0.3,
      })
    );
    canopy.rotation.x = Math.PI / 2;
    canopy.position.y = 17.0;
    scene.add(canopy);

    // Reuse existing stadium architectural style bundle
    const styleBundle = buildStadiumStyleExtras(stadiumId);
    scene.add(styleBundle.group);

    // Hero floodlight towers framing left & right behind the stadium bowl
    const floodGlowMat = new THREE.MeshBasicMaterial({ color: '#F0F9FF' });
    const towerHaloTex = ownTex(createHaloSpriteTexture('#BFE3FF'));
    const towerPositions: Array<[number, number]> = [
      [-52, -74],
      [54, -74],
    ];
    for (const [tx, tz] of towerPositions) {
      scene.add(createFloodlightTower(tx, tz, floodGlowMat, towerHaloTex));
    }

    // Reuse the EXACT existing 3D cricket player model (helmet, grille, blue jersey, pads, bat)
    const willowTex = ownTex(createWillowTexture());
    const striker = createStrikerBatterRig(willowTex);

    // Slight heroic upright posture + natural resting bat angle matching the reference silhouette
    striker.batPivot.position.set(0.27, 0.92, 0.08);
    striker.batPivot.rotation.set(0.16, 0.24, 0.22);

    // Non-destructive rear jersey print decal (NEXTGEN / 18) on the back of the existing torso
    const jerseyBackTex = ownTex(createJerseyBackTexture());
    const backPrint = new THREE.Mesh(
      new THREE.PlaneGeometry(0.38, 0.38),
      new THREE.MeshBasicMaterial({
        map: jerseyBackTex,
        transparent: true,
        depthWrite: false,
      })
    );
    // Torso sits at (0, 1.18, 0.04) depth 0.24 rotated x=0.14; local -Z faces camera after PI flip
    backPrint.position.set(0, 1.21, -0.084);
    backPrint.rotation.set(0.14, Math.PI, 0);
    striker.root.add(backPrint);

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
        // Gentle stadium life: subtle breathing + micro parallax sway
        const breath = Math.sin(elapsed * 1.45) * 0.008;
        striker.root.position.y = breath;
        striker.batPivot.rotation.z = 0.22 + Math.sin(elapsed * 1.1) * 0.025;
        camera.position.x = camBasePos.x + Math.sin(elapsed * 0.42) * 0.07;
        camera.position.y = camBasePos.y + Math.sin(elapsed * 0.6) * 0.025;
        camera.lookAt(camTarget);
      }

      renderer.render(scene, camera);

      if (reducedMotion) {
        return; // Single crisp frame when reduced motion is requested
      }
      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        rafId = requestAnimationFrame(tick);
      }
    };

    const handleContextLost = (e: Event) => {
      e.preventDefault();
    };
    renderer.domElement.addEventListener('webglcontextlost', handleContextLost, false);

    tick();

    return () => {
      disposed = true;
      window.removeEventListener('resize', onResize);
      renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);
      if (rafId) cancelAnimationFrame(rafId);
      if (fenceTimer) clearTimeout(fenceTimer);
      if (pauseTimer) clearTimeout(pauseTimer);

      styleBundle.dispose();
      envTarget?.dispose();
      ownedTextures.forEach((t) => t.dispose());
      scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh || obj instanceof THREE.InstancedMesh) {
          obj.geometry.dispose();
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const m of mats) m?.dispose();
        } else if (obj instanceof THREE.Sprite) {
          obj.material.dispose();
        }
      });
      renderer.dispose();
      if (renderer.domElement.parentNode === mountEl) {
        mountEl.removeChild(renderer.domElement);
      }
    };
  }, [stadiumId]);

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
