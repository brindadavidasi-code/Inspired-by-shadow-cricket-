import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { createWillowTexture } from '../game/cricket3DScene';
import { createSharedPlayerAssets } from '../game/players/assets';
import {
  MESHY_TEST_GLB_URL,
  createMeshyRetargetRig,
  type CricketPosePreset,
  type MeshyRetargetRig,
} from '../game/players/meshyRetargetAdapter';
import {
  STRIKER_GLB_URL,
  createHybridStrikerRig,
  type HybridStrikerRig,
} from '../game/players/strikerGlbAdapter';

const POSE_OPTIONS: Array<{ id: CricketPosePreset; label: string }> = [
  { id: 'rest', label: 'Rest / A-Pose' },
  { id: 'batting_stance', label: 'Batting Stance' },
  { id: 'batting_idle', label: 'Batting Idle' },
  { id: 'defensive_shot', label: 'Defensive' },
  { id: 'front_foot_drive', label: 'Front-Foot Drive' },
  { id: 'back_foot_shot', label: 'Back-Foot' },
  { id: 'pull_shot', label: 'Pull Shot' },
  { id: 'lofted_shot', label: 'Lofted Shot' },
  { id: 'running_between_wickets', label: 'Running (Proc)' },
  { id: 'bowling', label: 'Bowling' },
  { id: 'fielding', label: 'Fielding' },
];

const TEAM_SWATCHES = [
  { name: 'Original', hex: null },
  { name: 'IND Blue', hex: '#1D4ED8' },
  { name: 'AUS Gold', hex: '#EAB308' },
  { name: 'PAK Green', hex: '#15803D' },
  { name: 'ENG Navy', hex: '#1E3A8A' },
  { name: 'RCB Red', hex: '#B91C1C' },
];

/**
 * Isolated side-by-side GLB comparison & retarget verification preview.
 * Accessible via `?preview=meshy` — never alters production gameplay or player pipeline.
 */
export function MeshyModelPreview() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const meshyRigRef = useRef<MeshyRetargetRig | null>(null);
  const origRigRef = useRef<HybridStrikerRig | null>(null);

  const [pose, setPose] = useState<CricketPosePreset>('batting_stance');
  const [embeddedClip, setEmbeddedClip] = useState<string | null>(null);
  const [showBat, setShowBat] = useState(true);
  const [teamHex, setTeamHex] = useState<string | null>(null);
  const [showOriginal, setShowOriginal] = useState(true);
  const [status, setStatus] = useState('Loading isolated models...');
  const [meshyStats, setMeshyStats] = useState<ReturnType<MeshyRetargetRig['getStats']> | null>(null);
  const [origStats, setOrigStats] = useState<ReturnType<HybridStrikerRig['getMetrics']> | null>(null);
  const [clips, setClips] = useState<string[]>([]);
  const [fps, setFps] = useState(0);

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#0f172a');
    scene.fog = new THREE.Fog('#0f172a', 8, 22);

    const w = mount.clientWidth || window.innerWidth;
    const h = mount.clientHeight || window.innerHeight;
    const camera = new THREE.PerspectiveCamera(38, w / h, 0.1, 40);
    camera.position.set(0, 1.55, 4.6);

    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.setSize(w, h);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    mount.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, 0.95, 0);
    controls.enableDamping = true;
    controls.update();

    const hemi = new THREE.HemisphereLight('#dbeafe', '#334155', 0.9);
    const sun = new THREE.DirectionalLight('#fff7ed', 2.2);
    sun.position.set(3.5, 5.5, 4.0);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    const rim = new THREE.DirectionalLight('#93c5fd', 0.85);
    rim.position.set(-3, 2.5, -3.5);
    scene.add(hemi, sun, rim);

    const ground = new THREE.Mesh(
      new THREE.CircleGeometry(6, 48),
      new THREE.MeshStandardMaterial({ color: '#1e3a29', roughness: 0.92 })
    );
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    scene.add(ground);

    const grid = new THREE.GridHelper(6, 12, '#475569', '#1e293b');
    grid.position.y = 0.004;
    scene.add(grid);

    const assets = createSharedPlayerAssets();
    const willowTex = createWillowTexture();

    // Mount existing production batsman on the left (-0.85m) for side-by-side comparison
    const origRig = createHybridStrikerRig({
      assets,
      willowTex,
      glbUrl: STRIKER_GLB_URL,
      onGlbLoaded: (r) => {
        setOrigStats(r.getMetrics());
      },
    });
    origRig.root.position.set(-0.85, 0, 0);
    origRigRef.current = origRig;
    scene.add(origRig.root);

    // Load isolated optimized Meshy test GLB on the right (+0.85m)
    let disposed = false;
    const loader = new GLTFLoader();
    loader.load(
      MESHY_TEST_GLB_URL,
      (gltf) => {
        if (disposed) return;
        const mRig = createMeshyRetargetRig(gltf, assets, willowTex);
        mRig.root.position.set(0.85, 0, 0);
        meshyRigRef.current = mRig;
        scene.add(mRig.root);
        setMeshyStats(mRig.getStats());
        setClips(mRig.availableClips);
        setOrigStats(origRig.getMetrics());
        setStatus('Loaded isolated Meshy test model + existing production batsman');
      },
      undefined,
      (err) => {
        if (!disposed) setStatus(`Load failed: ${String(err)}`);
      }
    );

    const handleResize = () => {
      if (!mount) return;
      const nw = mount.clientWidth || window.innerWidth;
      const nh = mount.clientHeight || window.innerHeight;
      camera.aspect = nw / nh;
      camera.updateProjectionMatrix();
      renderer.setSize(nw, nh);
    };
    window.addEventListener('resize', handleResize);

    let rafId = 0;
    let lastMs = performance.now();
    let fpsAcc = 0;
    let fpsFrames = 0;
    let startS = lastMs * 0.001;

    const tick = () => {
      if (disposed) return;
      const nowMs = performance.now();
      const dt = Math.min(0.05, (nowMs - lastMs) / 1000);
      lastMs = nowMs;
      const elapsedS = nowMs * 0.001 - startS;

      fpsAcc += dt;
      fpsFrames++;
      if (fpsAcc >= 0.5) {
        setFps(Math.round(fpsFrames / fpsAcc));
        fpsAcc = 0;
        fpsFrames = 0;
      }

      if (meshyRigRef.current) {
        meshyRigRef.current.update(dt);
        if (elapsedS > 0 && meshyRigRef.current.mixer) {
          // Animated idle / running procedural preview synced by effect state
        }
      }

      controls.update();
      renderer.render(scene, camera);
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', handleResize);
      controls.dispose();
      meshyRigRef.current?.dispose();
      origRig.dispose();
      assets.dispose();
      willowTex.dispose();
      renderer.dispose();
      if (renderer.domElement.parentElement === mount) {
        mount.removeChild(renderer.domElement);
      }
    };
  }, []);

  useEffect(() => {
    const mRig = meshyRigRef.current;
    if (!mRig) return;
    if (embeddedClip) {
      mRig.playClip(embeddedClip);
    } else {
      mRig.applyCricketPose(pose, 0.35);
    }
  }, [pose, embeddedClip]);

  useEffect(() => {
    meshyRigRef.current?.setBatVisible(showBat);
  }, [showBat]);

  useEffect(() => {
    meshyRigRef.current?.setExperimentalTeamTint(teamHex, 0.65);
    if (origRigRef.current && teamHex) {
      origRigRef.current.applyTeamColors(teamHex);
    }
  }, [teamHex]);

  useEffect(() => {
    if (origRigRef.current) {
      origRigRef.current.root.visible = showOriginal;
    }
  }, [showOriginal]);

  return (
    <div className="relative h-[var(--app-height,100dvh)] w-full overflow-hidden bg-slate-950 text-white">
      <div ref={mountRef} className="h-full w-full" />

      <div className="pointer-events-none absolute top-3 left-3 max-w-sm rounded-xl border border-slate-700/80 bg-slate-900/85 p-3 text-xs backdrop-blur">
        <div className="font-semibold text-amber-300">Isolated Model Preview (?preview=meshy)</div>
        <div className="mt-0.5 text-slate-300">{status}</div>
        <div className="mt-2 grid grid-cols-2 gap-2 border-t border-slate-700/70 pt-2">
          <div>
            <div className="font-semibold text-sky-300">Original (Left)</div>
            <div>Tris: {origStats?.triangles ?? '—'}</div>
            <div>Verts: {origStats?.vertices ?? '—'}</div>
            <div>Calls: {origStats?.drawCallsEstimate ?? '—'}</div>
            <div>VRAM: {origStats?.uncompressedVramMB ?? '—'} MB</div>
            <div>Bones: {origStats?.bones ?? 21}</div>
          </div>
          <div>
            <div className="font-semibold text-emerald-300">Meshy Test (Right)</div>
            <div>Tris: {meshyStats?.triangles ?? '—'}</div>
            <div>Verts: {meshyStats?.vertices ?? '—'}</div>
            <div>Calls: {meshyStats?.drawCalls ?? '—'}</div>
            <div>VRAM: {meshyStats?.textureVramMB ?? '—'} MB</div>
            <div>Bones: {meshyStats?.bones ?? 34}</div>
          </div>
        </div>
        <div className="mt-2 flex items-center justify-between border-t border-slate-700/70 pt-1.5 text-[11px] text-slate-400">
          <span>FPS: {fps}</span>
          <span>Production model unchanged</span>
        </div>
      </div>

      <div className="absolute right-3 bottom-3 left-3 flex flex-wrap items-center gap-1.5 rounded-xl border border-slate-700/80 bg-slate-900/90 p-2.5 text-[11px] backdrop-blur">
        {POSE_OPTIONS.map((p) => (
          <button
            key={p.id}
            onClick={() => {
              setEmbeddedClip(null);
              setPose(p.id);
            }}
            className={`rounded-md px-2 py-1 font-medium transition ${
              !embeddedClip && pose === p.id
                ? 'bg-emerald-500 text-slate-950'
                : 'bg-slate-800 text-slate-200 hover:bg-slate-700'
            }`}
          >
            {p.label}
          </button>
        ))}

        {clips.map((c) => (
          <button
            key={c}
            onClick={() => setEmbeddedClip(c)}
            className={`rounded-md px-2 py-1 font-medium transition ${
              embeddedClip === c
                ? 'bg-amber-400 text-slate-950'
                : 'bg-indigo-900/80 text-indigo-100 hover:bg-indigo-800'
            }`}
          >
            Clip: {c}
          </button>
        ))}

        <button
          onClick={() => setShowBat((b) => !b)}
          className={`rounded-md px-2 py-1 font-medium ${
            showBat ? 'bg-sky-600 text-white' : 'bg-slate-800 text-slate-300'
          }`}
        >
          Bat: {showBat ? 'ON' : 'OFF'}
        </button>

        <button
          onClick={() => setShowOriginal((v) => !v)}
          className={`rounded-md px-2 py-1 font-medium ${
            showOriginal ? 'bg-slate-600 text-white' : 'bg-slate-800 text-slate-300'
          }`}
        >
          Original: {showOriginal ? 'ON' : 'OFF'}
        </button>

        <div className="ml-auto flex items-center gap-1">
          <span className="text-slate-400">Tint*:</span>
          {TEAM_SWATCHES.map((sw) => (
            <button
              key={sw.name}
              title={sw.name}
              onClick={() => setTeamHex(sw.hex)}
              className={`h-5 w-5 rounded-full border ${
                teamHex === sw.hex ? 'border-white scale-110' : 'border-slate-600'
              }`}
              style={{ backgroundColor: sw.hex ?? '#475569' }}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
