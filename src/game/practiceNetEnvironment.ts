import * as THREE from 'three';
import { FIELD_DIMENSIONS } from './field/fieldState';
import type { StadiumId } from './types';

const PITCH_HALF_LEN = FIELD_DIMENSIONS.pitchHalfLenM; // 10.06m
const CREASE_Z = FIELD_DIMENSIONS.strikerCreaseZ; // 8.84m

export interface PracticeNetEnvironmentOptions {
  scene: THREE.Scene;
  renderer: THREE.WebGLRenderer;
  hemiLight: THREE.HemisphereLight;
  sunLight: THREE.DirectionalLight;
  rimLight: THREE.DirectionalLight;
  maxAniso: number;
}

export interface PracticeNetEnvironmentController {
  applyStadium: (stadiumId: StadiumId) => void;
  updateAtmosphere: (nowS: number, crowdExcite?: number) => void;
  dispose: () => void;
}

function createAcademySkyTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const ctx = c.getContext('2d')!;

  // Crisp morning/afternoon cricket academy sky (clean bright daylight, distinct from floodlit night bowls)
  const g = ctx.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0.0, '#1B4B8A');
  g.addColorStop(0.32, '#4A89CA');
  g.addColorStop(0.60, '#9AC6EB');
  g.addColorStop(0.78, '#DCEBF7');
  g.addColorStop(1.0, '#C7D9C2');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 512, 256);

  // Subtle soft high-altitude cirrus streaks
  ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
  for (let i = 0; i < 14; i++) {
    const x = (i * 47) % 512;
    const y = 34 + (i % 5) * 18;
    ctx.beginPath();
    ctx.ellipse(x, y, 52 + (i % 3) * 24, 5 + (i % 2) * 3, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createAcademyTurfTexture(maxAniso: number): THREE.CanvasTexture {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;

  // Mowed grass stripes for clean academy training ground
  const stripeW = 64;
  for (let x = 0; x < size; x += stripeW) {
    const even = Math.floor(x / stripeW) % 2 === 0;
    ctx.fillStyle = even ? '#2F6F36' : '#3A7D40';
    ctx.fillRect(x, 0, stripeW, size);
  }

  // Fine blade grain noise (deterministic)
  let seed = 4219;
  const rand = () => {
    seed = (seed * 48271) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < 6000; i++) {
    const x = rand() * size;
    const y = rand() * size;
    ctx.fillStyle = rand() > 0.5 ? 'rgba(130, 195, 110, 0.10)' : 'rgba(18, 48, 22, 0.12)';
    ctx.fillRect(x, y, 2, 3);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(16, 16);
  tex.anisotropy = maxAniso;
  tex.needsUpdate = true;
  return tex;
}

function createPracticePitchTexture(maxAniso: number): THREE.CanvasTexture {
  const w = 256;
  const h = 1024;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;

  // Rich rolled loam practice pitch clay
  const grad = ctx.createLinearGradient(0, 0, w, 0);
  grad.addColorStop(0.0, '#A9966E');
  grad.addColorStop(0.14, '#CEB98D');
  grad.addColorStop(0.5, '#D8C59B');
  grad.addColorStop(0.86, '#CEB98D');
  grad.addColorStop(1.0, '#A9966E');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Subtle clay wear speckles & bowler landing marks
  let seed = 8801;
  const rand = () => {
    seed = (seed * 48271) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < 4200; i++) {
    const x = rand() * w;
    const y = rand() * h;
    ctx.fillStyle = rand() > 0.5 ? 'rgba(92, 74, 46, 0.11)' : 'rgba(248, 240, 214, 0.11)';
    ctx.fillRect(x, y, 2 + rand() * 3, 2 + rand() * 5);
  }

  // Authentic academy coaching colored length target zones (matches training cones)
  const drawTargetZone = (
    yMinFrac: number,
    yMaxFrac: number,
    fillColor: string,
    strokeColor: string,
    label: string
  ) => {
    const y1 = h * yMinFrac;
    const y2 = h * yMaxFrac;
    ctx.fillStyle = fillColor;
    ctx.fillRect(w * 0.16, y1, w * 0.68, y2 - y1);
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = 1.8;
    ctx.setLineDash([5, 5]);
    ctx.strokeRect(w * 0.16, y1, w * 0.68, y2 - y1);
    ctx.setLineDash([]);
    ctx.fillStyle = strokeColor;
    ctx.font = 'bold 11px monospace';
    ctx.textAlign = 'center';
    ctx.fillText(label, w * 0.5, (y1 + y2) / 2 + 4);
  };

  // Coaching length zones: Short (orange), Good Length (amber), Full (sky blue), Yorker (red)
  drawTargetZone(0.48, 0.55, 'rgba(249, 115, 22, 0.08)', 'rgba(249, 115, 22, 0.45)', 'SHORT');
  drawTargetZone(0.58, 0.68, 'rgba(250, 204, 21, 0.09)', 'rgba(250, 204, 21, 0.50)', 'GOOD LENGTH');
  drawTargetZone(0.70, 0.78, 'rgba(56, 189, 248, 0.09)', 'rgba(56, 189, 248, 0.50)', 'FULL PITCH');
  drawTargetZone(0.80, 0.86, 'rgba(239, 68, 68, 0.10)', 'rgba(239, 68, 68, 0.52)', 'YORKER ZONE');

  // Subtle clay micro-fissures
  ctx.strokeStyle = 'rgba(74, 56, 34, 0.18)';
  ctx.lineWidth = 1;
  for (let i = 0; i < 28; i++) {
    const startX = rand() * w;
    const startY = rand() * h;
    ctx.beginPath();
    ctx.moveTo(startX, startY);
    ctx.lineTo(startX + (rand() - 0.5) * 14, startY + rand() * 18);
    ctx.stroke();
  }

  // Worn batting/bowling patches
  const drawPatch = (cx: number, cy: number, rx: number, ry: number, alpha: number) => {
    const pg = ctx.createRadialGradient(cx, cy, 4, cx, cy, rx);
    pg.addColorStop(0, `rgba(116, 94, 62, ${alpha})`);
    pg.addColorStop(1, 'rgba(116, 94, 62, 0)');
    ctx.fillStyle = pg;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
  };
  drawPatch(w * 0.5, h * 0.14, 44, 58, 0.34);
  drawPatch(w * 0.5, h * 0.86, 48, 54, 0.32);
  drawPatch(w * 0.5, h * 0.72, 34, 46, 0.22);

  // Crisp white popping & return creases matched to PITCH_HALF_LEN = 10.06m, total plane length = 22.8m
  const planeHalfLen = 11.4;
  const zToY = (z: number) => ((z + planeHalfLen) / (planeHalfLen * 2)) * h;

  ctx.fillStyle = '#F8FAFC';
  const drawCreaseEnd = (stumpZ: number, poppingZ: number, dir: number) => {
    const sy = zToY(stumpZ);
    const py = zToY(poppingZ);
    // Bowling crease
    ctx.fillRect(w * 0.14, sy - 2, w * 0.72, 4);
    // Popping crease
    ctx.fillRect(w * 0.06, py - 2.5, w * 0.88, 5);
    // Return creases
    const retStart = Math.min(sy, py);
    const retLen = Math.abs(py - sy) + 34;
    const retTop = dir > 0 ? retStart : retStart - 34;
    ctx.fillRect(w * 0.14, retTop, 4, retLen);
    ctx.fillRect(w * 0.86 - 4, retTop, 4, retLen);
  };
  drawCreaseEnd(-PITCH_HALF_LEN, -CREASE_Z, 1);
  drawCreaseEnd(PITCH_HALF_LEN, CREASE_Z, -1);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  tex.needsUpdate = true;
  return tex;
}

function createSyntheticLaneTexture(maxAniso: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#1E5D3A';
  ctx.fillRect(0, 0, 128, 512);
  ctx.fillStyle = '#256E45';
  for (let y = 0; y < 512; y += 32) {
    ctx.fillRect(0, y, 128, 16);
  }
  ctx.fillStyle = 'rgba(255,255,255,0.72)';
  ctx.fillRect(10, 44, 108, 4);
  ctx.fillRect(10, 464, 108, 4);
  ctx.fillStyle = 'rgba(255,255,255,0.22)';
  ctx.fillRect(0, 0, 4, 512);
  ctx.fillRect(124, 0, 4, 512);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  tex.needsUpdate = true;
  return tex;
}

function createNetMeshTexture(maxAniso: number): THREE.CanvasTexture {
  // High-contrast braided green/charcoal cricket net mesh with clear alpha cutouts
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  ctx.strokeStyle = 'rgba(24, 48, 34, 0.96)';
  ctx.lineWidth = 4.2;

  // Diamond braided cricket netting
  for (let i = -size; i <= size * 2; i += 24) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + size, size);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(i, size);
    ctx.lineTo(i + size, 0);
    ctx.stroke();
  }

  // Slight twine highlight knots at intersections
  ctx.strokeStyle = 'rgba(134, 179, 148, 0.42)';
  ctx.lineWidth = 1.4;
  for (let i = -size; i <= size * 2; i += 24) {
    ctx.beginPath();
    ctx.moveTo(i + 1, 0);
    ctx.lineTo(i + size + 1, size);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = maxAniso;
  tex.needsUpdate = true;
  return tex;
}

function createSignTexture(text: string, sub: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#071226';
  ctx.fillRect(0, 0, 512, 128);
  ctx.fillStyle = '#F5C542';
  ctx.fillRect(0, 0, 512, 8);
  ctx.fillRect(0, 120, 512, 8);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '800 50px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 256, 52);
  ctx.fillStyle = '#F5C542';
  ctx.font = '700 22px monospace';
  ctx.fillText(sub, 256, 94);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createGalvanizedSteelTexture(maxAniso: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#9BA5AF';
  ctx.fillRect(0, 0, 256, 256);

  // Zinc spangle crystalline flakes
  let seed = 3019;
  const rand = () => {
    seed = (seed * 48271) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < 480; i++) {
    const x = rand() * 256;
    const y = rand() * 256;
    const r = 5 + rand() * 12;
    const v = Math.floor(135 + rand() * 85);
    ctx.fillStyle = `rgba(${v}, ${v + 3}, ${v + 8}, 0.28)`;
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    for (let a = 1; a < 6; a++) {
      const ang = (a / 6) * Math.PI * 2;
      ctx.lineTo(x + Math.cos(ang) * r, y + Math.sin(ang) * r);
    }
    ctx.closePath();
    ctx.fill();
  }

  // Brushed vertical micro-streaks
  for (let i = 0; i < 256; i += 2) {
    ctx.fillStyle = rand() > 0.5 ? 'rgba(255, 255, 255, 0.09)' : 'rgba(70, 80, 90, 0.09)';
    ctx.fillRect(i, 0, 1, 256);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 4);
  tex.anisotropy = maxAniso;
  tex.needsUpdate = true;
  return tex;
}

function createConcreteTexture(maxAniso: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#647080';
  ctx.fillRect(0, 0, 256, 256);

  // Fine sand aggregate & tiny stone flecks
  let seed = 5123;
  const rand = () => {
    seed = (seed * 48271) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < 3200; i++) {
    const x = rand() * 256;
    const y = rand() * 256;
    const isDark = rand() > 0.45;
    ctx.fillStyle = isDark ? 'rgba(35, 42, 52, 0.24)' : 'rgba(215, 222, 232, 0.22)';
    ctx.fillRect(x, y, 1 + rand() * 2, 1 + rand() * 2);
  }

  // Subtle horizontal formwork line
  ctx.strokeStyle = 'rgba(40, 48, 58, 0.35)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(0, 128);
  ctx.lineTo(256, 128);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = maxAniso;
  tex.needsUpdate = true;
  return tex;
}

function createTarpSkirtTexture(maxAniso: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#0F2F1F';
  ctx.fillRect(0, 0, 256, 64);

  // Ripstop diamond microgrid
  ctx.strokeStyle = 'rgba(26, 72, 48, 0.65)';
  ctx.lineWidth = 1;
  for (let x = -64; x < 256 + 64; x += 16) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + 64, 64);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x + 64, 0);
    ctx.lineTo(x, 64);
    ctx.stroke();
  }

  // Reinforced hem top and bottom
  ctx.fillStyle = '#092014';
  ctx.fillRect(0, 0, 256, 9);
  ctx.fillRect(0, 55, 256, 9);

  // Stitched hem thread
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(0, 5);
  ctx.lineTo(256, 5);
  ctx.moveTo(0, 59);
  ctx.lineTo(256, 59);
  ctx.stroke();
  ctx.setLineDash([]);

  // Brass metallic eyelets
  for (let x = 16; x < 256; x += 32) {
    ctx.fillStyle = '#D4AF37';
    ctx.beginPath();
    ctx.arc(x, 5, 3.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#092014';
    ctx.beginPath();
    ctx.arc(x, 5, 1.6, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.repeat.set(8, 1);
  tex.anisotropy = maxAniso;
  tex.needsUpdate = true;
  return tex;
}

function createAstroTurfTexture(maxAniso: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#1A4D30';
  ctx.fillRect(0, 0, 256, 256);

  // Woven artificial turf micro-tufts
  let seed = 7182;
  const rand = () => {
    seed = (seed * 48271) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let y = 0; y < 256; y += 4) {
    for (let x = 0; x < 256; x += 4) {
      const r = rand();
      ctx.fillStyle = r > 0.65 ? '#24643F' : r > 0.3 ? '#1E5635' : '#133D24';
      ctx.fillRect(x, y, 3, 3);
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(6, 9);
  tex.anisotropy = maxAniso;
  tex.needsUpdate = true;
  return tex;
}

function createCrushedGravelTexture(maxAniso: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#827C70';
  ctx.fillRect(0, 0, 256, 256);

  // Multi-tone pea gravel stones
  let seed = 9183;
  const rand = () => {
    seed = (seed * 48271) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  const pebbleColors = ['#9E9789', '#5C564B', '#B4AD9F', '#736D61', '#3E3A33', '#C6BFB2'];
  for (let i = 0; i < 2800; i++) {
    const x = rand() * 256;
    const y = rand() * 256;
    const rx = 1.5 + rand() * 3.5;
    const ry = 1.2 + rand() * 2.8;
    ctx.fillStyle = pebbleColors[Math.floor(rand() * pebbleColors.length)];
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, rand() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(8, 11);
  tex.anisotropy = maxAniso;
  tex.needsUpdate = true;
  return tex;
}

function createRunupTurfTexture(maxAniso: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#164E2F';
  ctx.fillRect(0, 0, 128, 512);

  // Ribbed traction stripes
  for (let y = 0; y < 512; y += 8) {
    ctx.fillStyle = '#1C5C38';
    ctx.fillRect(0, y, 128, 4);
  }

  // Center alignment guide line
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
  ctx.lineWidth = 3;
  ctx.setLineDash([12, 12]);
  ctx.beginPath();
  ctx.moveTo(64, 0);
  ctx.lineTo(64, 512);
  ctx.stroke();
  ctx.setLineDash([]);

  // Stride distance marks
  ctx.fillStyle = '#F5C542';
  for (const y of [120, 240, 360, 480]) {
    ctx.fillRect(20, y - 2, 88, 4);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  tex.needsUpdate = true;
  return tex;
}

function createTrainingConeTexture(baseColorHex: string, maxAniso: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 256;
  const ctx = c.getContext('2d')!;

  // Base fluorescent cone body
  ctx.fillStyle = baseColorHex;
  ctx.fillRect(0, 0, 128, 256);

  // Molded plastic ribs
  for (let y = 0; y < 256; y += 12) {
    ctx.fillStyle = 'rgba(0, 0, 0, 0.08)';
    ctx.fillRect(0, y, 128, 2);
  }

  // Micro-prismatic reflective white hazard band (center band)
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 95, 128, 58);
  ctx.fillStyle = 'rgba(200, 220, 240, 0.35)';
  for (let x = 0; x < 128; x += 8) {
    for (let y = 95; y < 153; y += 8) {
      ctx.fillRect(x, y, 4, 4);
    }
  }

  // Subtle base scuff gradient
  const scuff = ctx.createLinearGradient(0, 220, 0, 256);
  scuff.addColorStop(0, 'rgba(0, 0, 0, 0)');
  scuff.addColorStop(1, 'rgba(40, 35, 25, 0.45)');
  ctx.fillStyle = scuff;
  ctx.fillRect(0, 220, 128, 36);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  tex.needsUpdate = true;
  return tex;
}

function createBallBucketTexture(maxAniso: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#1A2332';
  ctx.fillRect(0, 0, 256, 256);

  // Molded bucket ribs
  for (let y = 0; y < 256; y += 16) {
    ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
    ctx.fillRect(0, y, 256, 3);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.25)';
    ctx.fillRect(0, y + 3, 256, 3);
  }

  // Academy logo print on bucket
  ctx.fillStyle = '#F5C542';
  ctx.font = 'bold 22px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('NEXTGEN CRICKET', 128, 120);
  ctx.font = 'bold 12px monospace';
  ctx.fillText('TRAINING BALLS', 128, 145);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  tex.needsUpdate = true;
  return tex;
}

function createCricketBallTexture(maxAniso: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const ctx = c.getContext('2d')!;

  // Deep cherry-red leather
  ctx.fillStyle = '#BA1526';
  ctx.fillRect(0, 0, 256, 128);

  // Natural leather grain noise
  let seed = 4421;
  const rand = () => {
    seed = (seed * 48271) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < 1800; i++) {
    const x = rand() * 256;
    const y = rand() * 128;
    ctx.fillStyle = rand() > 0.5 ? 'rgba(80, 5, 12, 0.18)' : 'rgba(240, 60, 75, 0.15)';
    ctx.fillRect(x, y, 1.5, 1.5);
  }

  // Central quarter seam with prominent white chevron stitches
  ctx.fillStyle = 'rgba(40, 2, 8, 0.65)';
  ctx.fillRect(0, 62, 256, 4);

  // White hand-stitched seam thread
  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = 1.2;
  for (let x = 0; x < 256; x += 6) {
    ctx.beginPath();
    ctx.moveTo(x, 58);
    ctx.lineTo(x + 3, 64);
    ctx.lineTo(x + 6, 58);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(x, 70);
    ctx.lineTo(x + 3, 64);
    ctx.lineTo(x + 6, 70);
    ctx.stroke();
  }

  // Gold foil manufacturer stamp
  ctx.fillStyle = 'rgba(245, 197, 66, 0.72)';
  ctx.font = 'bold 11px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('SPECIAL TEST · 156g', 128, 32);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  tex.needsUpdate = true;
  return tex;
}

function createKitBagTexture(maxAniso: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const ctx = c.getContext('2d')!;

  // Dark navy 600D ballistic cordura fabric
  ctx.fillStyle = '#0B1A34';
  ctx.fillRect(0, 0, 512, 256);

  // Woven crosshatch canvas texture
  for (let x = 0; x < 512; x += 4) {
    ctx.fillStyle = 'rgba(255, 255, 255, 0.05)';
    ctx.fillRect(x, 0, 2, 256);
  }
  for (let y = 0; y < 256; y += 4) {
    ctx.fillStyle = 'rgba(0, 0, 0, 0.2)';
    ctx.fillRect(0, y, 512, 2);
  }

  // Contrasting gold athletic piping and panels
  ctx.fillStyle = '#F5C542';
  ctx.fillRect(0, 36, 512, 8);
  ctx.fillRect(0, 212, 512, 8);

  // Silver zipper track along the top
  ctx.fillStyle = '#CBD5E1';
  ctx.fillRect(0, 8, 512, 6);
  ctx.fillStyle = '#475569';
  for (let x = 0; x < 512; x += 4) {
    ctx.fillRect(x, 8, 2, 6);
  }

  // Club embroidered crest patch
  ctx.fillStyle = '#060E1F';
  ctx.fillRect(190, 80, 132, 96);
  ctx.strokeStyle = '#F5C542';
  ctx.lineWidth = 3;
  ctx.strokeRect(190, 80, 132, 96);
  ctx.fillStyle = '#F5C542';
  ctx.font = 'bold 20px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('NEXTGEN', 256, 122);
  ctx.font = 'bold 12px monospace';
  ctx.fillText('PRO KIT', 256, 148);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  tex.needsUpdate = true;
  return tex;
}

function createBrickPlinthTexture(maxAniso: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const ctx = c.getContext('2d')!;

  // Mortar background
  ctx.fillStyle = '#CDC4BA';
  ctx.fillRect(0, 0, 256, 128);

  // Brick rows
  const brickH = 16;
  const brickW = 32;
  const brickColors = ['#883928', '#994432', '#752F20', '#A34E3C', '#6E281C'];
  let seed = 3381;
  const rand = () => {
    seed = (seed * 48271) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let row = 0; row < 8; row++) {
    const y = row * brickH;
    const offset = row % 2 === 0 ? 0 : -brickW / 2;
    for (let x = offset; x < 256 + brickW; x += brickW) {
      ctx.fillStyle = brickColors[Math.floor(rand() * brickColors.length)];
      ctx.fillRect(x + 2, y + 2, brickW - 4, brickH - 4);
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 2);
  tex.anisotropy = maxAniso;
  tex.needsUpdate = true;
  return tex;
}

function createWeatherboardTexture(maxAniso: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;

  // Off-white timber weatherboard
  ctx.fillStyle = '#E8EDF3';
  ctx.fillRect(0, 0, 256, 256);

  // Horizontal lap boards with bevel shadows
  const boardH = 20;
  for (let y = 0; y < 256; y += boardH) {
    ctx.fillStyle = '#D6DFE8';
    ctx.fillRect(0, y, 256, 3);
    ctx.fillStyle = 'rgba(70, 85, 105, 0.28)';
    ctx.fillRect(0, y + boardH - 2, 256, 2);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 2);
  tex.anisotropy = maxAniso;
  tex.needsUpdate = true;
  return tex;
}

function createStandingSeamRoofTexture(maxAniso: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;

  // Deep architectural navy roof
  ctx.fillStyle = '#0D1A2E';
  ctx.fillRect(0, 0, 256, 256);

  // Vertical standing seams
  for (let x = 0; x < 256; x += 24) {
    ctx.fillStyle = 'rgba(255, 255, 255, 0.18)';
    ctx.fillRect(x, 0, 2, 256);
    ctx.fillStyle = '#060E1A';
    ctx.fillRect(x + 2, 0, 4, 256);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 3);
  tex.anisotropy = maxAniso;
  tex.needsUpdate = true;
  return tex;
}

function createPavilionWindowTexture(maxAniso: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 128;
  const ctx = c.getContext('2d')!;

  // Glass reflection gradient
  const grad = ctx.createLinearGradient(0, 0, 0, 128);
  grad.addColorStop(0, '#1E2D42');
  grad.addColorStop(0.5, '#2D415C');
  grad.addColorStop(1, '#152030');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 128);

  // Soft warm interior light glow in center panes
  const glow = ctx.createRadialGradient(256, 64, 10, 256, 64, 180);
  glow.addColorStop(0, 'rgba(253, 224, 71, 0.22)');
  glow.addColorStop(1, 'rgba(253, 224, 71, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 512, 128);

  // White window panes and mullions
  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = 4;
  ctx.strokeRect(2, 2, 508, 124);
  for (let x = 64; x < 512; x += 64) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, 128);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.moveTo(0, 64);
  ctx.lineTo(512, 64);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  tex.needsUpdate = true;
  return tex;
}

function createTreeBarkTexture(maxAniso: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#4A3423';
  ctx.fillRect(0, 0, 128, 256);

  // Vertical bark ridges
  let seed = 6721;
  const rand = () => {
    seed = (seed * 48271) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < 600; i++) {
    const x = rand() * 128;
    const y = rand() * 256;
    const h = 8 + rand() * 24;
    ctx.fillStyle = rand() > 0.5 ? '#2F2014' : '#5E432D';
    ctx.fillRect(x, y, 2 + rand() * 3, h);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 3);
  tex.anisotropy = maxAniso;
  tex.needsUpdate = true;
  return tex;
}

function createTreeFoliageTexture(maxAniso: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#265C2B';
  ctx.fillRect(0, 0, 256, 256);

  let seed = 8841;
  const rand = () => {
    seed = (seed * 48271) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  const leafColors = ['#1C4A21', '#327339', '#3D8545', '#163B1A', '#499952'];
  for (let i = 0; i < 2200; i++) {
    const x = rand() * 256;
    const y = rand() * 256;
    ctx.fillStyle = leafColors[Math.floor(rand() * leafColors.length)];
    ctx.beginPath();
    ctx.arc(x, y, 2 + rand() * 4, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = maxAniso;
  tex.needsUpdate = true;
  return tex;
}

function createSightScreenBannerTexture(maxAniso: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#0B1D38';
  ctx.fillRect(0, 0, 256, 128);

  // Diagonal mesh hash pattern
  ctx.strokeStyle = 'rgba(245, 197, 66, 0.22)';
  ctx.lineWidth = 1.5;
  for (let x = -128; x < 256 + 128; x += 16) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + 128, 128);
    ctx.stroke();
  }

  // Border and text
  ctx.strokeStyle = '#F5C542';
  ctx.lineWidth = 4;
  ctx.strokeRect(4, 4, 248, 120);

  ctx.fillStyle = '#FFFFFF';
  ctx.font = 'bold 20px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('NEXTGEN CRICKET', 128, 54);
  ctx.fillStyle = '#F5C542';
  ctx.font = 'bold 12px monospace';
  ctx.fillText('ACADEMY NETS', 128, 82);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  tex.needsUpdate = true;
  return tex;
}

export function createPracticeNetEnvironment({
  scene,
  renderer,
  hemiLight,
  sunLight,
  rimLight,
  maxAniso,
}: PracticeNetEnvironmentOptions): PracticeNetEnvironmentController {
  const root = new THREE.Group();
  root.name = 'practice_net_academy';
  scene.add(root);

  const instancedMeshes = new Set<THREE.InstancedMesh>();
  const disposables: { dispose: () => void }[] = [];
  const track = <T extends { dispose: () => void }>(item: T): T => {
    disposables.push(item);
    return item;
  };

  // Bright daylight cricket academy lighting & horizon fog (distinct from match stadiums)
  const skyTex = track(createAcademySkyTexture());
  const skyGeo = track(new THREE.SphereGeometry(170, 24, 16));
  const skyMat = track(
    new THREE.MeshBasicMaterial({ map: skyTex, side: THREE.BackSide, fog: false })
  );
  const skyDome = new THREE.Mesh(skyGeo, skyMat);
  root.add(skyDome);

  scene.background = new THREE.Color('#BBD6EC');
  scene.fog = null;
  renderer.toneMappingExposure = 1.02;

  hemiLight.color.set('#BFE0FF');
  hemiLight.groundColor.set('#3A6132');
  hemiLight.intensity = 1.28;
  sunLight.color.set('#FFF8E7');
  sunLight.intensity = 2.95;
  sunLight.position.set(22, 38, -14);
  rimLight.color.set('#BFDFFF');
  rimLight.intensity = 0.68;
  rimLight.position.set(-20, 18, 22);

  // 1) Continuous mowed academy training ground
  const turfTex = track(createAcademyTurfTexture(maxAniso));
  const groundGeo = track(new THREE.CircleGeometry(120, 48));
  const groundMat = track(
    new THREE.MeshStandardMaterial({
      map: turfTex,
      roughness: 0.94,
      metalness: 0.0,
    })
  );
  const groundMesh = new THREE.Mesh(groundGeo, groundMat);
  groundMesh.rotation.x = -Math.PI / 2;
  groundMesh.receiveShadow = true;
  root.add(groundMesh);

  // Concrete/synthetic apron pad directly beneath the 3-lane net facility
  const apronTex = track(createAstroTurfTexture(maxAniso));
  const apronGeo = track(new THREE.BoxGeometry(20.6, 0.03, 30.8));
  const apronMat = track(
    new THREE.MeshStandardMaterial({
      map: apronTex,
      roughness: 0.88,
      metalness: 0.0,
    })
  );
  const apron = new THREE.Mesh(apronGeo, apronMat);
  apron.position.set(0, 0.005, 0.4);
  apron.receiveShadow = true;
  root.add(apron);

  // Subtle tan crushed gravel walking border around the training bays
  const gravelTex = track(createCrushedGravelTexture(maxAniso));
  const walkwayGeo = track(new THREE.BoxGeometry(23.4, 0.02, 33.6));
  const walkwayMat = track(
    new THREE.MeshStandardMaterial({
      map: gravelTex,
      roughness: 0.94,
      metalness: 0.0,
    })
  );
  const walkway = new THREE.Mesh(walkwayGeo, walkwayMat);
  walkway.position.set(0, 0.002, 0.4);
  walkway.receiveShadow = true;
  root.add(walkway);

  // 2) Main 22-yard practice turf pitch (exact match with FIELD_DIMENSIONS)
  const pitchTex = track(createPracticePitchTexture(maxAniso));
  const pitchGeo = track(new THREE.PlaneGeometry(3.05, 22.8));
  const pitchMat = track(
    new THREE.MeshStandardMaterial({
      map: pitchTex,
      roughness: 0.92,
      metalness: 0.0,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    })
  );
  const pitchMesh = new THREE.Mesh(pitchGeo, pitchMat);
  pitchMesh.rotation.x = -Math.PI / 2;
  pitchMesh.position.y = 0.024;
  pitchMesh.receiveShadow = true;
  root.add(pitchMesh);

  // Bowler synthetic run-up carpet with ribbed traction & stride markers
  const runupTex = track(createRunupTurfTexture(maxAniso));
  const runupMatGeo = track(new THREE.PlaneGeometry(2.6, 12.6));
  const runupMatMat = track(
    new THREE.MeshStandardMaterial({
      map: runupTex,
      roughness: 0.84,
      metalness: 0.0,
    })
  );
  const runupMat = new THREE.Mesh(runupMatGeo, runupMatMat);
  runupMat.rotation.x = -Math.PI / 2;
  runupMat.position.set(0, 0.022, -17.6);
  runupMat.receiveShadow = true;
  root.add(runupMat);

  // 3) Flanking practice lanes (left & right academy bays)
  const synthTex = track(createSyntheticLaneTexture(maxAniso));
  const synthMat = track(
    new THREE.MeshStandardMaterial({
      map: synthTex,
      roughness: 0.86,
      metalness: 0.0,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    })
  );
  const sideLaneGeo = track(new THREE.PlaneGeometry(2.8, 22.8));
  for (const lx of [-5.85, 5.85]) {
    const lane = new THREE.Mesh(sideLaneGeo, synthMat);
    lane.rotation.x = -Math.PI / 2;
    lane.position.set(lx, 0.023, 0);
    lane.receiveShadow = true;
    root.add(lane);
  }

  // 4) Composite Galvanized Steel Net Cage + Braided Mesh Panels
  const steelTex = track(createGalvanizedSteelTexture(maxAniso));
  const steelMat = track(
    new THREE.MeshStandardMaterial({
      map: steelTex,
      roughness: 0.38,
      metalness: 0.74,
    })
  );
  const concreteTex = track(createConcreteTexture(maxAniso));
  const footingMat = track(
    new THREE.MeshStandardMaterial({
      map: concreteTex,
      roughness: 0.88,
      metalness: 0.05,
    })
  );
  const skirtTex = track(createTarpSkirtTexture(maxAniso));
  const skirtMat = track(
    new THREE.MeshStandardMaterial({
      map: skirtTex,
      roughness: 0.76,
      metalness: 0.05,
      side: THREE.DoubleSide,
    })
  );

  const createNetMat = (repeatX: number, repeatY: number) => {
    const tex = track(createNetMeshTexture(maxAniso));
    tex.repeat.set(repeatX, repeatY);
    return track(
      new THREE.MeshStandardMaterial({
        map: tex,
        transparent: true,
        alphaTest: 0.16,
        side: THREE.DoubleSide,
        roughness: 0.86,
        metalness: 0.02,
      })
    );
  };

  const poleGeo = track(new THREE.CylinderGeometry(0.052, 0.06, 4.45, 10));
  const collarGeo = track(new THREE.CylinderGeometry(0.14, 0.18, 0.14, 10));
  const laneXCoords = [-8.75, -2.95, 2.95, 8.75];
  const poleZCoords = [-10.8, -5.0, 0.9, 6.8, 12.8];
  const cageH = 4.35;
  const wallLen = 12.8 - -10.8; // 23.6m
  const wallCenterZ = (12.8 + -10.8) / 2; // 1.0m

  const sideNetMat = createNetMat(18, 3.6);
  const backNetMat = createNetMat(4.6, 3.6);
  const roofNetMat = createNetMat(4.6, 13.5);
  const sideWallGeo = track(new THREE.PlaneGeometry(wallLen, cageH - 0.62));
  const sideSkirtGeo = track(new THREE.PlaneGeometry(wallLen, 0.64));
  const railGeo = track(new THREE.CylinderGeometry(0.036, 0.036, wallLen, 8));
  const cableGeo = track(new THREE.CylinderGeometry(0.012, 0.012, wallLen, 6));

  const instDummy = new THREE.Object3D();
  const trackInst = <T extends THREE.InstancedMesh>(im: T): T => {
    instancedMeshes.add(im);
    return im;
  };

  // GPU-instanced support poles (20 → 1) & concrete footing collars (20 → 1)
  const poleCount = laneXCoords.length * poleZCoords.length;
  const polesInst = trackInst(new THREE.InstancedMesh(poleGeo, steelMat, poleCount));
  const collarsInst = trackInst(new THREE.InstancedMesh(collarGeo, footingMat, poleCount));
  polesInst.castShadow = true;

  // GPU-instanced top rails (4 → 1), mid cables (4 → 1), side nets (4 → 1), side skirts (4 → 1)
  const railsInst = trackInst(new THREE.InstancedMesh(railGeo, steelMat, laneXCoords.length));
  const cablesInst = trackInst(new THREE.InstancedMesh(cableGeo, steelMat, laneXCoords.length));
  const sideNetsInst = trackInst(new THREE.InstancedMesh(sideWallGeo, sideNetMat, laneXCoords.length));
  const sideSkirtsInst = trackInst(new THREE.InstancedMesh(sideSkirtGeo, skirtMat, laneXCoords.length));

  let pIdx = 0;
  for (let xi = 0; xi < laneXCoords.length; xi++) {
    const x = laneXCoords[xi];
    for (let zi = 0; zi < poleZCoords.length; zi++) {
      const z = poleZCoords[zi];
      instDummy.position.set(x, cageH / 2 + 0.05, z);
      instDummy.rotation.set(0, 0, 0);
      instDummy.scale.set(1, 1, 1);
      instDummy.updateMatrix();
      polesInst.setMatrixAt(pIdx, instDummy.matrix);

      instDummy.position.set(x, 0.07, z);
      instDummy.updateMatrix();
      collarsInst.setMatrixAt(pIdx, instDummy.matrix);
      pIdx++;
    }

    instDummy.position.set(x, cageH, wallCenterZ);
    instDummy.rotation.set(Math.PI / 2, 0, 0);
    instDummy.scale.set(1, 1, 1);
    instDummy.updateMatrix();
    railsInst.setMatrixAt(xi, instDummy.matrix);

    instDummy.position.set(x, cageH * 0.52, wallCenterZ);
    instDummy.updateMatrix();
    cablesInst.setMatrixAt(xi, instDummy.matrix);

    instDummy.position.set(x, 0.62 + (cageH - 0.62) / 2, wallCenterZ);
    instDummy.rotation.set(0, Math.PI / 2, 0);
    instDummy.updateMatrix();
    sideNetsInst.setMatrixAt(xi, instDummy.matrix);

    instDummy.position.set(x, 0.32, wallCenterZ);
    instDummy.updateMatrix();
    sideSkirtsInst.setMatrixAt(xi, instDummy.matrix);
  }
  for (const im of [polesInst, collarsInst, railsInst, cablesInst, sideNetsInst, sideSkirtsInst]) {
    im.instanceMatrix.needsUpdate = true;
    im.computeBoundingBox();
    im.computeBoundingSphere();
    root.add(im);
  }

  // Backstop net behind batter (z = +12.8) across all 3 bays — batter camera at z=10.95 sits safely inside!
  const fullWidth = 8.75 - -8.75; // 17.5m
  const backWallGeo = track(new THREE.PlaneGeometry(fullWidth, cageH - 0.62));
  const backWall = new THREE.Mesh(backWallGeo, backNetMat);
  backWall.position.set(0, 0.62 + (cageH - 0.62) / 2, 12.8);
  root.add(backWall);

  const backSkirtGeo = track(new THREE.PlaneGeometry(fullWidth, 0.64));
  const backSkirt = new THREE.Mesh(backSkirtGeo, skirtMat);
  backSkirt.position.set(0, 0.32, 12.8);
  root.add(backSkirt);

  // GPU-instanced horizontal top & rear braces across bays (4 → 1)
  const crossZs = [-5.0, 0.9, 6.8, 12.8];
  const crossRailGeo = track(new THREE.CylinderGeometry(0.036, 0.036, fullWidth, 8));
  const crossInst = trackInst(new THREE.InstancedMesh(crossRailGeo, steelMat, crossZs.length));
  for (let i = 0; i < crossZs.length; i++) {
    instDummy.position.set(0, cageH, crossZs[i]);
    instDummy.rotation.set(0, 0, Math.PI / 2);
    instDummy.scale.set(1, 1, 1);
    instDummy.updateMatrix();
    crossInst.setMatrixAt(i, instDummy.matrix);
  }
  crossInst.instanceMatrix.needsUpdate = true;
  crossInst.computeBoundingBox();
  crossInst.computeBoundingSphere();
  root.add(crossInst);

  // Overhead roof netting spanning from z = -5.0 to +12.8 (well above bowling POV ray!)
  const roofLen = 12.8 - -5.0; // 17.8m
  const roofGeo = track(new THREE.PlaneGeometry(fullWidth, roofLen));
  const roofMesh = new THREE.Mesh(roofGeo, roofNetMat);
  roofMesh.rotation.x = Math.PI / 2;
  roofMesh.position.set(0, cageH + 0.02, (-5.0 + 12.8) / 2);
  root.add(roofMesh);

  // Academy sight/backstop banner strip on outer lanes at bowler end (keeps central lane OPEN for bowling camera!)
  const bannerTex = track(createSightScreenBannerTexture(maxAniso));
  const wingBannerGeo = track(new THREE.PlaneGeometry(5.6, 2.8));
  const wingBannerMat = track(
    new THREE.MeshStandardMaterial({
      map: bannerTex,
      roughness: 0.72,
      side: THREE.DoubleSide,
    })
  );
  const goldTrimGeo = track(new THREE.PlaneGeometry(5.6, 0.14));
  const goldTrimMat = track(
    new THREE.MeshStandardMaterial({ color: '#F5C542', roughness: 0.45, metalness: 0.4, side: THREE.DoubleSide })
  );
  const wingXs = [-5.85, 5.85];
  const bannersInst = trackInst(new THREE.InstancedMesh(wingBannerGeo, wingBannerMat, wingXs.length));
  const trimsInst = trackInst(new THREE.InstancedMesh(goldTrimGeo, goldTrimMat, wingXs.length));
  for (let i = 0; i < wingXs.length; i++) {
    instDummy.position.set(wingXs[i], 1.42, -10.8);
    instDummy.rotation.set(0, 0, 0);
    instDummy.scale.set(1, 1, 1);
    instDummy.updateMatrix();
    bannersInst.setMatrixAt(i, instDummy.matrix);

    instDummy.position.set(wingXs[i], 2.75, -10.78);
    instDummy.updateMatrix();
    trimsInst.setMatrixAt(i, instDummy.matrix);
  }
  bannersInst.instanceMatrix.needsUpdate = true;
  bannersInst.computeBoundingBox();
  bannersInst.computeBoundingSphere();
  trimsInst.instanceMatrix.needsUpdate = true;
  trimsInst.computeBoundingBox();
  trimsInst.computeBoundingSphere();
  root.add(bannersInst, trimsInst);

  // 5) Grounded Academy Training Props (instanced cones with 1 neutral texture + instanceColor, ball bucket, kit bag)
  const coneGeo = track(new THREE.ConeGeometry(0.11, 0.24, 16));
  const coneBaseTex = track(createTrainingConeTexture('#FFFFFF', maxAniso));
  const coneMat = track(
    new THREE.MeshStandardMaterial({
      color: '#FFFFFF',
      map: coneBaseTex,
      roughness: 0.44,
      metalness: 0.06,
    })
  );
  const coneColors = ['#F97316', '#FACC15', '#38BDF8', '#EF4444'];
  const coneZonesZ = [8.4, 6.2, 3.6, 1.0]; // Yorker, Full, Good, Short
  const conesInst = trackInst(new THREE.InstancedMesh(coneGeo, coneMat, coneZonesZ.length * 2));
  conesInst.castShadow = true;
  const coneBandGeo = track(new THREE.CylinderGeometry(0.046, 0.070, 0.052, 16, 1, true));
  const coneBandMat = track(
    new THREE.MeshStandardMaterial({ color: '#FFFFFF', roughness: 0.28, metalness: 0.12 })
  );
  const coneBandsInst = trackInst(
    new THREE.InstancedMesh(coneBandGeo, coneBandMat, coneZonesZ.length * 2)
  );
  const coneColorTmp = new THREE.Color();
  let cIdx = 0;
  for (let idx = 0; idx < coneZonesZ.length; idx++) {
    const cz = coneZonesZ[idx];
    coneColorTmp.set(coneColors[idx]);
    for (const side of [-2.35, 2.35]) {
      instDummy.position.set(side, 0.12, cz);
      instDummy.rotation.set(0, 0, 0);
      instDummy.scale.set(1, 1, 1);
      instDummy.updateMatrix();
      conesInst.setMatrixAt(cIdx, instDummy.matrix);
      conesInst.setColorAt(cIdx, coneColorTmp);
      coneBandsInst.setMatrixAt(cIdx, instDummy.matrix);
      cIdx++;
    }
  }
  conesInst.instanceMatrix.needsUpdate = true;
  if (conesInst.instanceColor) conesInst.instanceColor.needsUpdate = true;
  conesInst.computeBoundingBox();
  conesInst.computeBoundingSphere();
  coneBandsInst.instanceMatrix.needsUpdate = true;
  coneBandsInst.computeBoundingBox();
  coneBandsInst.computeBoundingSphere();
  root.add(conesInst, coneBandsInst);

  // Ball bucket with stacked crimson cricket balls (outside main cage skirt)
  const bucketGroup = new THREE.Group();
  const bucketTex = track(createBallBucketTexture(maxAniso));
  const bucketMat = track(
    new THREE.MeshStandardMaterial({
      map: bucketTex,
      roughness: 0.44,
      metalness: 0.12,
    })
  );
  const bucketBody = new THREE.Mesh(track(new THREE.CylinderGeometry(0.24, 0.19, 0.42, 16)), bucketMat);
  bucketBody.position.y = 0.21;
  bucketGroup.add(bucketBody);
  const bucketRim = new THREE.Mesh(
    track(new THREE.TorusGeometry(0.24, 0.02, 8, 20)),
    goldTrimMat
  );
  bucketRim.rotation.x = Math.PI / 2;
  bucketRim.position.y = 0.42;
  bucketGroup.add(bucketRim);

  const ballTex = track(createCricketBallTexture(maxAniso));
  const ballRedMat = track(
    new THREE.MeshStandardMaterial({
      map: ballTex,
      roughness: 0.32,
      metalness: 0.08,
    })
  );
  const practiceBallGeo = track(new THREE.SphereGeometry(0.055, 12, 12));
  const ballsInst = trackInst(new THREE.InstancedMesh(practiceBallGeo, ballRedMat, 6));
  for (let i = 0; i < 6; i++) {
    const ang = (i / 6) * Math.PI * 2;
    instDummy.position.set(Math.cos(ang) * 0.1, 0.44, Math.sin(ang) * 0.1);
    instDummy.rotation.set(0.4, ang, 0.2);
    instDummy.scale.set(1, 1, 1);
    instDummy.updateMatrix();
    ballsInst.setMatrixAt(i, instDummy.matrix);
  }
  ballsInst.instanceMatrix.needsUpdate = true;
  ballsInst.computeBoundingBox();
  ballsInst.computeBoundingSphere();
  bucketGroup.add(ballsInst);
  bucketGroup.position.set(3.55, 0, 8.6);
  root.add(bucketGroup);

  // Navy Cricket Kit Bag beside left net pole
  const bagTex = track(createKitBagTexture(maxAniso));
  const bagMat = track(
    new THREE.MeshStandardMaterial({
      map: bagTex,
      roughness: 0.72,
      metalness: 0.08,
    })
  );
  const kitBag = new THREE.Mesh(track(new THREE.BoxGeometry(0.36, 0.34, 0.92)), bagMat);
  kitBag.position.set(-3.55, 0.17, 9.1);
  kitBag.rotation.y = 0.12;
  kitBag.castShadow = true;
  root.add(kitBag);

  // 6) Academy Clubhouse / Pavilion in the far background (replaces stadium bowls!)
  const pavilion = new THREE.Group();
  const brickTex = track(createBrickPlinthTexture(maxAniso));
  const pavBaseMat = track(
    new THREE.MeshStandardMaterial({
      map: brickTex,
      roughness: 0.9,
      metalness: 0.02,
    })
  );
  const weatherboardTex = track(createWeatherboardTexture(maxAniso));
  const pavWallMat = track(
    new THREE.MeshStandardMaterial({
      map: weatherboardTex,
      roughness: 0.78,
      metalness: 0.0,
    })
  );
  const roofTex = track(createStandingSeamRoofTexture(maxAniso));
  const pavRoofMat = track(
    new THREE.MeshStandardMaterial({
      map: roofTex,
      roughness: 0.52,
      metalness: 0.32,
    })
  );
  const windowTex = track(createPavilionWindowTexture(maxAniso));
  const glassMat = track(
    new THREE.MeshStandardMaterial({
      map: windowTex,
      roughness: 0.18,
      metalness: 0.62,
    })
  );

  const plinth = new THREE.Mesh(track(new THREE.BoxGeometry(22, 0.7, 9)), pavBaseMat);
  plinth.position.y = 0.35;
  pavilion.add(plinth);

  const hall = new THREE.Mesh(track(new THREE.BoxGeometry(20, 4.6, 7.6)), pavWallMat);
  hall.position.set(0, 3.0, -0.4);
  pavilion.add(hall);

  const windows = new THREE.Mesh(track(new THREE.BoxGeometry(16, 2.2, 0.12)), glassMat);
  windows.position.set(0, 2.8, 3.45);
  pavilion.add(windows);

  const roof = new THREE.Mesh(track(new THREE.BoxGeometry(23.2, 0.6, 10.6)), pavRoofMat);
  roof.position.set(0, 5.55, 0.0);
  pavilion.add(roof);

  // Instanced veranda columns (5 → 1)
  const colXs = [-8.8, -4.4, 0, 4.4, 8.8];
  const colGeo = track(new THREE.BoxGeometry(0.28, 4.5, 0.28));
  const colsInst = trackInst(new THREE.InstancedMesh(colGeo, steelMat, colXs.length));
  for (let i = 0; i < colXs.length; i++) {
    instDummy.position.set(colXs[i], 2.95, 4.1);
    instDummy.rotation.set(0, 0, 0);
    instDummy.scale.set(1, 1, 1);
    instDummy.updateMatrix();
    colsInst.setMatrixAt(i, instDummy.matrix);
  }
  colsInst.instanceMatrix.needsUpdate = true;
  colsInst.computeBoundingBox();
  colsInst.computeBoundingSphere();
  pavilion.add(colsInst);

  // Academy fascia board
  const signTex = track(createSignTexture('NEXTGEN ACADEMY', 'PRACTICE NETS · EST. 2026'));
  const signMat = track(
    new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.45, metalness: 0.1 })
  );
  const signBoard = new THREE.Mesh(track(new THREE.PlaneGeometry(10.8, 1.8)), signMat);
  signBoard.position.set(0, 4.95, 5.36);
  pavilion.add(signBoard);

  pavilion.position.set(-14, 0, -40);
  pavilion.rotation.y = 0.28;
  root.add(pavilion);

  // 7) Instanced Slender Academy LED Training Masts (8 meshes → 2 draw calls)
  const mastPoleGeo = track(new THREE.CylinderGeometry(0.08, 0.14, 9.2, 8));
  const lampHeadGeo = track(new THREE.BoxGeometry(1.5, 0.28, 0.34));
  const lampGlowMat = track(
    new THREE.MeshBasicMaterial({ color: '#FFFDF0' })
  );
  const mastPositions: Array<[number, number]> = [
    [-10.2, -10.8],
    [10.2, -10.8],
    [-10.2, 12.8],
    [10.2, 12.8],
  ];
  const mastPolesInst = trackInst(new THREE.InstancedMesh(mastPoleGeo, steelMat, mastPositions.length));
  const mastHeadsInst = trackInst(new THREE.InstancedMesh(lampHeadGeo, lampGlowMat, mastPositions.length));
  const lookDummy = new THREE.Object3D();
  for (let i = 0; i < mastPositions.length; i++) {
    const [mx, mz] = mastPositions[i];
    instDummy.position.set(mx, 4.6, mz);
    instDummy.rotation.set(0, 0, 0);
    instDummy.scale.set(1, 1, 1);
    instDummy.updateMatrix();
    mastPolesInst.setMatrixAt(i, instDummy.matrix);

    lookDummy.position.set(mx, 9.2, mz);
    lookDummy.lookAt(0, 0, 0);
    lookDummy.updateMatrix();
    mastHeadsInst.setMatrixAt(i, lookDummy.matrix);
  }
  mastPolesInst.instanceMatrix.needsUpdate = true;
  mastPolesInst.computeBoundingBox();
  mastPolesInst.computeBoundingSphere();
  mastHeadsInst.instanceMatrix.needsUpdate = true;
  mastHeadsInst.computeBoundingBox();
  mastHeadsInst.computeBoundingSphere();
  root.add(mastPolesInst, mastHeadsInst);

  // 8) Natural Academy Tree Perimeter (InstancedMesh with scale + hue variation)
  const treeCount = 46;
  const trunkTex = track(createTreeBarkTexture(maxAniso));
  const trunkGeo = track(new THREE.CylinderGeometry(0.22, 0.34, 3.2, 7));
  const trunkMat = track(
    new THREE.MeshStandardMaterial({
      map: trunkTex,
      roughness: 0.94,
      metalness: 0.0,
    })
  );
  const foliageTex = track(createTreeFoliageTexture(maxAniso));
  const foliageGeo = track(new THREE.IcosahedronGeometry(2.6, 1));
  const foliageMat = track(
    new THREE.MeshStandardMaterial({
      map: foliageTex,
      roughness: 0.88,
      metalness: 0.0,
    })
  );

  const trunks = trackInst(new THREE.InstancedMesh(trunkGeo, trunkMat, treeCount));
  const foliage = trackInst(new THREE.InstancedMesh(foliageGeo, foliageMat, treeCount));
  const dummy = new THREE.Object3D();
  const cTmp = new THREE.Color();
  let tSeed = 1337;
  const tRand = () => {
    tSeed = (tSeed * 48271) % 2147483647;
    return (tSeed - 1) / 2147483646;
  };
  const greens = ['#2C5E2E', '#356E37', '#26532B', '#3E7A3E', '#2F6532'];

  for (let i = 0; i < treeCount; i++) {
    const ang = (i / treeCount) * Math.PI * 2 + (tRand() - 0.5) * 0.08;
    const rad = 46 + tRand() * 24;
    const x = Math.cos(ang) * rad;
    const z = Math.sin(ang) * rad;
    // Keep camera approach behind bowler open so tree never blocks bowling camera
    if (Math.abs(x) < 9 && z < -18 && z > -55) {
      dummy.scale.set(0.01, 0.01, 0.01);
      dummy.position.set(0, -10, 0);
    } else {
      const s = 0.85 + tRand() * 0.55;
      dummy.position.set(x, 1.5 * s, z);
      dummy.rotation.set(0, tRand() * Math.PI * 2, 0);
      dummy.scale.set(s, s * (0.9 + tRand() * 0.25), s);
    }
    dummy.updateMatrix();
    trunks.setMatrixAt(i, dummy.matrix);

    if (Math.abs(x) < 9 && z < -18 && z > -55) {
      dummy.scale.set(0.01, 0.01, 0.01);
      dummy.position.set(0, -10, 0);
    } else {
      const s = 0.9 + tRand() * 0.65;
      dummy.position.set(x, 4.4 * s, z);
      dummy.rotation.set(tRand() * 0.3, tRand() * Math.PI * 2, tRand() * 0.3);
      dummy.scale.set(s * (0.95 + tRand() * 0.2), s * (0.85 + tRand() * 0.3), s);
    }
    dummy.updateMatrix();
    foliage.setMatrixAt(i, dummy.matrix);
    cTmp.set(greens[i % greens.length]);
    foliage.setColorAt(i, cTmp);
  }
  trunks.instanceMatrix.needsUpdate = true;
  foliage.instanceMatrix.needsUpdate = true;
  if (foliage.instanceColor) foliage.instanceColor.needsUpdate = true;
  trunks.computeBoundingBox();
  trunks.computeBoundingSphere();
  foliage.computeBoundingBox();
  foliage.computeBoundingSphere();
  root.add(trunks);
  root.add(foliage);

  const applyStadium = (_stadiumId: StadiumId) => {
    // Dedicated academy environment keeps crisp training daylight regardless of stadium selection
  };

  const updateAtmosphere = (nowS: number) => {
    // Subtle natural sway on sky dome clouds
    skyDome.rotation.y = nowS * 0.004;
  };

  const dispose = () => {
    scene.remove(root);
    instancedMeshes.forEach((im) => im.dispose());
    instancedMeshes.clear();
    for (const d of disposables) d.dispose();
    disposables.length = 0;
  };

  return { applyStadium, updateAtmosphere, dispose };
}
