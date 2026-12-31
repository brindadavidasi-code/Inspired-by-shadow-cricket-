import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const RES_OUT_DIR = path.resolve('resources', 'android', 'res');
const MASTER_CANDIDATES = [
  path.resolve('resources', 'android', 'nextgen-icon-1024.png'),
  path.resolve('public', 'icons', 'nextgen-icon-512.png'),
];

const DENSITIES = [
  { name: 'mipmap-mdpi', legacySize: 48, adaptiveSize: 108 },
  { name: 'mipmap-hdpi', legacySize: 72, adaptiveSize: 162 },
  { name: 'mipmap-xhdpi', legacySize: 96, adaptiveSize: 216 },
  { name: 'mipmap-xxhdpi', legacySize: 144, adaptiveSize: 324 },
  { name: 'mipmap-xxxhdpi', legacySize: 192, adaptiveSize: 432 },
];

const BACKGROUND_HEX = '#010A18';
const BG_R = 1;
const BG_G = 10;
const BG_B = 24;

// --- Minimal dependency-free PNG decoder / encoder (8-bit RGB/RGBA, non-interlaced) ---
const PNG_SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function decodePng(filePath) {
  const buf = fs.readFileSync(filePath);
  if (buf.length < 33 || !buf.subarray(0, 8).equals(PNG_SIG)) {
    throw new Error(`Invalid PNG signature: ${filePath}`);
  }

  let pos = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  const idatParts = [];

  while (pos + 8 <= buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.subarray(pos + 4, pos + 8).toString('ascii');
    const dataStart = pos + 8;
    const dataEnd = dataStart + len;
    if (dataEnd + 4 > buf.length) {
      throw new Error(`Corrupted PNG chunk (${type}) in ${filePath}`);
    }
    const data = buf.subarray(dataStart, dataEnd);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === 'IDAT') {
      idatParts.push(data);
    } else if (type === 'IEND') {
      break;
    }
    pos = dataEnd + 4;
  }

  if (width <= 0 || height <= 0) {
    throw new Error(`Invalid PNG dimensions (${width}x${height}) in ${filePath}`);
  }
  if (bitDepth !== 8 || interlace !== 0 || (colorType !== 2 && colorType !== 6)) {
    throw new Error(
      `Unsupported PNG format in ${filePath}: bitDepth=${bitDepth}, colorType=${colorType}, interlace=${interlace}. Expected 8-bit non-interlaced RGB/RGBA.`
    );
  }

  const bpp = colorType === 6 ? 4 : 3;
  const stride = width * bpp;
  const raw = zlib.inflateSync(Buffer.concat(idatParts));
  const expected = (stride + 1) * height;
  if (raw.length < expected) {
    throw new Error(`Truncated PNG image data in ${filePath}`);
  }

  const decoded = new Uint8Array(width * height * 4);
  const prevRow = new Uint8Array(stride);
  const currRow = new Uint8Array(stride);

  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    const filter = raw[rowStart];
    for (let x = 0; x < stride; x++) {
      const val = raw[rowStart + 1 + x];
      const left = x >= bpp ? currRow[x - bpp] : 0;
      const up = prevRow[x];
      const upLeft = x >= bpp ? prevRow[x - bpp] : 0;
      let out = val;
      if (filter === 1) out = (val + left) & 0xff;
      else if (filter === 2) out = (val + up) & 0xff;
      else if (filter === 3) out = (val + ((left + up) >> 1)) & 0xff;
      else if (filter === 4) out = (val + paethPredictor(left, up, upLeft)) & 0xff;
      else if (filter !== 0) {
        throw new Error(`Unknown PNG filter ${filter} at row ${y} in ${filePath}`);
      }
      currRow[x] = out;
    }

    const dstRow = y * width * 4;
    for (let x = 0; x < width; x++) {
      const si = x * bpp;
      const di = dstRow + x * 4;
      decoded[di] = currRow[si];
      decoded[di + 1] = currRow[si + 1];
      decoded[di + 2] = currRow[si + 2];
      decoded[di + 3] = bpp === 4 ? currRow[si + 3] : 255;
    }

    prevRow.set(currRow);
  }

  return { width, height, data: decoded };
}

function encodePng(width, height, rgba, includeAlpha) {
  const bpp = includeAlpha ? 4 : 3;
  const stride = width * bpp;
  const raw = Buffer.alloc((stride + 1) * height);

  for (let y = 0; y < height; y++) {
    const rowOut = y * (stride + 1);
    raw[rowOut] = 0; // Filter None
    for (let x = 0; x < width; x++) {
      const si = (y * width + x) * 4;
      const di = rowOut + 1 + x * bpp;
      raw[di] = rgba[si];
      raw[di + 1] = rgba[si + 1];
      raw[di + 2] = rgba[si + 2];
      if (includeAlpha) raw[di + 3] = rgba[si + 3];
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = includeAlpha ? 6 : 2; // RGBA or RGB
  ihdr[10] = 0; // deflate
  ihdr[11] = 0; // adaptive filtering
  ihdr[12] = 0; // no interlace

  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([PNG_SIG, pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', Buffer.alloc(0))]);
}

// --- High-quality area-average resampling & adaptive layer builders ---
function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function sampleAreaRgba(src, u0, v0, u1, v1) {
  const xStart = clamp(u0 * src.width, 0, src.width - 1e-6);
  const yStart = clamp(v0 * src.height, 0, src.height - 1e-6);
  const xEnd = clamp(u1 * src.width, xStart + 1e-4, src.width);
  const yEnd = clamp(v1 * src.height, yStart + 1e-4, src.height);

  const ix0 = Math.floor(xStart);
  const iy0 = Math.floor(yStart);
  const ix1 = Math.min(src.width - 1, Math.floor(xEnd - 1e-6));
  const iy1 = Math.min(src.height - 1, Math.floor(yEnd - 1e-6));

  let r = 0;
  let g = 0;
  let b = 0;
  let a = 0;
  let wSum = 0;

  for (let iy = iy0; iy <= iy1; iy++) {
    const wy = Math.min(iy + 1, yEnd) - Math.max(iy, yStart);
    if (wy <= 0) continue;
    for (let ix = ix0; ix <= ix1; ix++) {
      const wx = Math.min(ix + 1, xEnd) - Math.max(ix, xStart);
      if (wx <= 0) continue;
      const w = wx * wy;
      const i = (iy * src.width + ix) * 4;
      const alpha = src.data[i + 3] / 255;
      r += src.data[i] * alpha * w;
      g += src.data[i + 1] * alpha * w;
      b += src.data[i + 2] * alpha * w;
      a += src.data[i + 3] * w;
      wSum += w;
    }
  }

  if (wSum <= 0) return [BG_R, BG_G, BG_B, 255];
  const avgA = a / wSum;
  if (avgA <= 0.001) return [BG_R, BG_G, BG_B, 0];
  const invAlphaSum = 255 / a;
  return [
    clamp(Math.round(r * invAlphaSum), 0, 255),
    clamp(Math.round(g * invAlphaSum), 0, 255),
    clamp(Math.round(b * invAlphaSum), 0, 255),
    clamp(Math.round(avgA), 0, 255),
  ];
}

function buildLegacyIcon(src, size, roundMask) {
  const out = new Uint8Array(size * size * 4);
  const center = (size - 1) / 2;
  const radius = size / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const [r, g, b, a] = sampleAreaRgba(src, x / size, y / size, (x + 1) / size, (y + 1) / size);
      const di = (y * size + x) * 4;
      out[di] = r;
      out[di + 1] = g;
      out[di + 2] = b;
      if (roundMask) {
        const d = Math.hypot(x - center, y - center);
        const mask = clamp(radius + 0.35 - d, 0, 1);
        out[di + 3] = Math.round(a * mask);
      } else {
        out[di + 3] = 255;
      }
    }
  }
  return out;
}

function buildAdaptiveForeground(src, size) {
  // Fit the metallic N + cricket ball + golden trail cleanly inside Android's 66dp–72dp safe mask
  const scale = 0.76;
  const yShift = 0.012;
  const out = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const cx = (x + 0.5) / size;
      const cy = (y + 0.5) / size;
      const dist = Math.hypot(cx - 0.5, cy - (0.5 + yShift));

      const u0 = (x / size - 0.5) / scale + 0.5;
      const v0 = (y / size - 0.5 - yShift) / scale + 0.5;
      const u1 = ((x + 1) / size - 0.5) / scale + 0.5;
      const v1 = ((y + 1) / size - 0.5 - yShift) / scale + 0.5;

      const di = (y * size + x) * 4;
      if (u1 <= 0 || u0 >= 1 || v1 <= 0 || v0 >= 1) {
        out[di] = BG_R;
        out[di + 1] = BG_G;
        out[di + 2] = BG_B;
        out[di + 3] = 0;
        continue;
      }

      const [r, g, b, a] = sampleAreaRgba(src, u0, v0, u1, v1);
      // Smoothly feather radially to alpha 0 before the scaled source edge (0.38) so no flat edges appear
      const edgeFade = 1 - smoothstep(0.28, 0.375, dist);

      out[di] = r;
      out[di + 1] = g;
      out[di + 2] = b;
      out[di + 3] = Math.round(a * edgeFade);
    }
  }
  return out;
}

function buildAdaptiveBackground(src, size) {
  // Smooth deep-navy radial stadium glow derived from the master icon palette, fading seamlessly to #010A18 at outer rim
  const out = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const cx = (x + 0.5) / size;
      const cy = (y + 0.5) / size;
      const dist = Math.hypot(cx - 0.5, cy - 0.5);

      // Subtle blurred ambient tint from center-ish region blended heavily with dark navy
      const glow = 1 - smoothstep(0.05, 0.58, dist);
      const cyanBand = Math.exp(-Math.pow((dist - 0.28) / 0.16, 2)) * 0.35;
      const warmTint = Math.exp(-(Math.pow((cx - 0.45) / 0.25, 2) + Math.pow((cy - 0.36) / 0.25, 2))) * 0.14;

      const r = clamp(Math.round(BG_R + glow * 4 + cyanBand * 6 + warmTint * 36), 0, 255);
      const g = clamp(Math.round(BG_G + glow * 18 + cyanBand * 36 + warmTint * 22), 0, 255);
      const b = clamp(Math.round(BG_B + glow * 34 + cyanBand * 58 + warmTint * 8), 0, 255);

      const di = (y * size + x) * 4;
      out[di] = r;
      out[di + 1] = g;
      out[di + 2] = b;
      out[di + 3] = 255;
    }
  }
  void src;
  return out;
}

function resolveMasterIcon() {
  for (const candidate of MASTER_CANDIDATES) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).size > 0) {
      return candidate;
    }
  }
  throw new Error(
    `Missing approved NextGen Cricket master icon source. Checked:\n${MASTER_CANDIDATES.map((p) => `  - ${p}`).join('\n')}`
  );
}

function writeXmlFiles() {
  const anydpiDir = path.join(RES_OUT_DIR, 'mipmap-anydpi-v26');
  const valuesDir = path.join(RES_OUT_DIR, 'values');
  fs.mkdirSync(anydpiDir, { recursive: true });
  fs.mkdirSync(valuesDir, { recursive: true });

  const adaptiveXml = `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@mipmap/ic_launcher_background" />
    <foreground android:drawable="@mipmap/ic_launcher_foreground" />
</adaptive-icon>
`;
  fs.writeFileSync(path.join(anydpiDir, 'ic_launcher.xml'), adaptiveXml, 'utf8');
  fs.writeFileSync(path.join(anydpiDir, 'ic_launcher_round.xml'), adaptiveXml, 'utf8');

  const backgroundColorXml = `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="ic_launcher_background">${BACKGROUND_HEX}</color>
</resources>
`;
  fs.writeFileSync(path.join(valuesDir, 'ic_launcher_background.xml'), backgroundColorXml, 'utf8');
}

function main() {
  const masterPath = resolveMasterIcon();
  const master = decodePng(masterPath);
  if (master.width < 512 || master.height < 512) {
    throw new Error(
      `Approved icon source ${masterPath} is too small (${master.width}x${master.height}). Expected at least 512x512.`
    );
  }

  fs.mkdirSync(RES_OUT_DIR, { recursive: true });
  writeXmlFiles();

  let generatedCount = 3; // 3 XML files
  for (const d of DENSITIES) {
    const dir = path.join(RES_OUT_DIR, d.name);
    fs.mkdirSync(dir, { recursive: true });

    const legacySq = buildLegacyIcon(master, d.legacySize, false);
    const legacyRd = buildLegacyIcon(master, d.legacySize, true);
    const fg = buildAdaptiveForeground(master, d.adaptiveSize);
    const bg = buildAdaptiveBackground(master, d.adaptiveSize);

    fs.writeFileSync(path.join(dir, 'ic_launcher.png'), encodePng(d.legacySize, d.legacySize, legacySq, false));
    fs.writeFileSync(path.join(dir, 'ic_launcher_round.png'), encodePng(d.legacySize, d.legacySize, legacyRd, true));
    fs.writeFileSync(path.join(dir, 'ic_launcher_foreground.png'), encodePng(d.adaptiveSize, d.adaptiveSize, fg, true));
    fs.writeFileSync(path.join(dir, 'ic_launcher_background.png'), encodePng(d.adaptiveSize, d.adaptiveSize, bg, false));
    generatedCount += 4;
  }

  console.log(
    `[generate-android-icons] Generated ${generatedCount} branded Android icon resources at ${RES_OUT_DIR} from ${masterPath} (${master.width}x${master.height}).`
  );
}

main();
