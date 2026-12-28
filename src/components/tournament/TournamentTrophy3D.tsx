import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { Trophy } from 'lucide-react';
import {
  createTournamentTrophyModel,
  TOURNAMENT_CELEBRATION_THEMES,
} from '../../game/tournamentTrophies';
import type { TournamentFormatId } from '../../game/types';

interface TournamentTrophy3DProps {
  formatId: TournamentFormatId;
  className?: string;
}

/**
 * Interactive-look rotating 3D trophy showcase rendered via Three.js
 * with tournament-distinct sculpted trophy model, spotlight glow, and 3D confetti shower.
 */
export function TournamentTrophy3D({ formatId, className = '' }: TournamentTrophy3DProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [webglFailed, setWebglFailed] = useState(false);
  const theme = TOURNAMENT_CELEBRATION_THEMES[formatId];

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;

    let renderer: THREE.WebGLRenderer | null = null;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglFailed(true);
      return;
    }

    const width = Math.max(180, mount.clientWidth || 210);
    const height = Math.max(180, mount.clientHeight || 210);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height, false);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.25;
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    mount.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(34, width / height, 0.1, 30);
    camera.position.set(0, 1.05, 3.35);
    camera.lookAt(0, 0.78, 0);

    // Three-point championship studio lighting tinted per tournament
    const hemi = new THREE.HemisphereLight('#FFFFFF', '#1E293B', 1.15);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight('#FFFBEB', 2.4);
    keyLight.position.set(2.5, 4.2, 3.4);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(theme.primaryHex, 2.2);
    rimLight.position.set(-2.8, 2.4, -2.5);
    scene.add(rimLight);

    const fillLight = new THREE.PointLight(theme.secondaryHex, 1.8, 8);
    fillLight.position.set(1.8, 1.1, 2.0);
    scene.add(fillLight);

    // Glowing display halo under trophy base
    const baseHaloGeo = new THREE.RingGeometry(0.42, 0.56, 36);
    const baseHaloMat = new THREE.MeshBasicMaterial({
      color: theme.primaryHex,
      transparent: true,
      opacity: 0.45,
      side: THREE.DoubleSide,
    });
    const baseHalo = new THREE.Mesh(baseHaloGeo, baseHaloMat);
    baseHalo.rotation.x = -Math.PI / 2;
    baseHalo.position.y = 0.01;
    scene.add(baseHalo);

    const trophy = createTournamentTrophyModel(formatId);
    scene.add(trophy.group);

    // Celebratory floating 3D confetti cards matching the tournament palette
    const confettiCount = 26;
    const confettiGeo = new THREE.PlaneGeometry(0.055, 0.032);
    const confettiMats = theme.confettiColors.map(
      (hex) =>
        new THREE.MeshBasicMaterial({
          color: hex,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.9,
        })
    );
    const confettiPieces: {
      mesh: THREE.Mesh;
      radius: number;
      angle: number;
      speedY: number;
      spinX: number;
      spinZ: number;
      phase: number;
    }[] = [];

    for (let i = 0; i < confettiCount; i++) {
      const m = new THREE.Mesh(confettiGeo, confettiMats[i % confettiMats.length]);
      const angle = (i / confettiCount) * Math.PI * 2 + Math.random() * 0.4;
      const radius = 0.42 + Math.random() * 0.65;
      m.position.set(
        Math.cos(angle) * radius,
        0.15 + Math.random() * 1.65,
        Math.sin(angle) * radius
      );
      scene.add(m);
      confettiPieces.push({
        mesh: m,
        radius,
        angle,
        speedY: 0.28 + Math.random() * 0.35,
        spinX: 2.2 + Math.random() * 3.5,
        spinZ: 1.8 + Math.random() * 3.0,
        phase: Math.random() * Math.PI * 2,
      });
    }

    let rafId = 0;
    let lastTs = performance.now();
    const spinSpeed =
      formatId === 'odi_wc' ? 0.62 : formatId === 't20_wc' ? 0.95 : 0.82;

    const animate = (ts: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (ts - lastTs) / 1000));
      lastTs = ts;
      const nowS = ts / 1000;

      trophy.group.rotation.y += dt * spinSpeed;
      trophy.group.position.y = Math.sin(nowS * 2.1) * 0.032;

      const pulse = 1 + Math.sin(nowS * 3.2) * 0.07;
      baseHalo.scale.setScalar(pulse);
      baseHaloMat.opacity = 0.32 + Math.sin(nowS * 3.2) * 0.14;

      for (let i = 0; i < confettiPieces.length; i++) {
        const c = confettiPieces[i];
        c.mesh.position.y -= c.speedY * dt;
        if (c.mesh.position.y < 0.02) {
          c.mesh.position.y = 1.82;
        }
        c.angle += dt * 0.45;
        c.mesh.position.x = Math.cos(c.angle) * c.radius + Math.sin(nowS * 2.4 + c.phase) * 0.05;
        c.mesh.position.z = Math.sin(c.angle) * c.radius;
        c.mesh.rotation.x += c.spinX * dt;
        c.mesh.rotation.z += c.spinZ * dt;
      }

      renderer!.render(scene, camera);
      rafId = requestAnimationFrame(animate);
    };
    rafId = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(rafId);
      trophy.dispose();
      baseHaloGeo.dispose();
      baseHaloMat.dispose();
      confettiGeo.dispose();
      for (const m of confettiMats) m.dispose();
      renderer?.dispose();
      if (renderer?.domElement.parentElement === mount) {
        mount.removeChild(renderer.domElement);
      }
    };
  }, [formatId, theme.confettiColors, theme.primaryHex, theme.secondaryHex]);

  if (webglFailed) {
    return (
      <div
        className={`flex items-center justify-center rounded-full border-2 ${className}`}
        style={{
          borderColor: theme.primaryHex,
          boxShadow: `0 0 32px ${theme.glowRgba}`,
        }}
      >
        <Trophy className="w-16 h-16" style={{ color: theme.primaryHex }} />
      </div>
    );
  }

  return (
    <div className={`relative ${className}`}>
      <div
        className="pointer-events-none absolute inset-4 rounded-full blur-xl opacity-75"
        style={{ background: theme.glowRgba }}
      />
      <div ref={mountRef} className="relative w-full h-full" />
    </div>
  );
}
