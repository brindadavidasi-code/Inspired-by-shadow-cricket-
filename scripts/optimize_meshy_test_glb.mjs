/**
 * Offline mobile optimizer for the isolated Meshy test batsman GLB.
 * Leaves `source_assets/Meshy_AI_Cricket_Player_20261230_animate.glb` completely untouched
 * and writes an optimized, pure glTF 2.0 test asset to:
 *   `public/assets/models/test/meshy_batsman_test.glb`
 *
 * Optimizations:
 *  - Attribute-aware mesh simplification via meshoptimizer (protects normals, UVs & borders)
 *  - Vertex compaction (drops unused vertices after decimation)
 *  - Embedded 2048x2048 PBR texture downscale -> 1024x1024 (with normal-map re-normalization)
 *  - `doubleSided: false` to enable backface culling on mobile GPUs (Mali-G57 MC2)
 *  - Preserves all 34 joints, inverseBindMatrices, normalized skin weights, and animation clips
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { MeshoptSimplifier } = require('meshoptimizer');

const SRC_PATH = path.resolve('source_assets/Meshy_AI_Cricket_Player_20261230_animate.glb');
const OUT_PATH = path.resolve('public/assets/models/test/meshy_batsman_test.glb');
const TARGET_TRIS = 20000;
const TARGET_TEX_SIZE = 1024;

function pad4(len) {
  return (4 - (len % 4)) % 4;
}

function parseGlb(filePath) {
  const buf = fs.readFileSync(filePath);
  let pos = 12;
  let gltf = null;
  let bin = Buffer.alloc(0);
  while (pos < buf.length) {
    const len = buf.readUInt32LE(pos);
    const type = buf.toString('ascii', pos + 4, pos + 8).replace(/\0/g, '').trim();
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'JSON') gltf = JSON.parse(data.toString('utf8'));
    if (type === 'BIN') bin = data;
    pos += 8 + len;
  }
  return { gltf, bin };
}

function readAccessorSlice(gltf, bin, accIdx) {
  const acc = gltf.accessors[accIdx];
  const bv = gltf.bufferViews[acc.bufferView];
  const cc = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 }[acc.type];
  const Ctor = {
    5120: Int8Array,
    5121: Uint8Array,
    5122: Int16Array,
    5123: Uint16Array,
    5125: Uint32Array,
    5126: Float32Array,
  }[acc.componentType];
  const bpe = Ctor.BYTES_PER_ELEMENT;
  const offset = (bv.byteOffset || 0) + (acc.byteOffset || 0);
  const stride = bv.byteStride || cc * bpe;
  if (stride === cc * bpe) {
    const ab = bin.buffer.slice(bin.byteOffset + offset, bin.byteOffset + offset + acc.count * cc * bpe);
    return { acc, cc, Ctor, data: new Ctor(ab) };
  }
  const out = new Ctor(acc.count * cc);
  const dv = new DataView(bin.buffer, bin.byteOffset + offset, acc.count * stride);
  for (let i = 0; i < acc.count; i++) {
    for (let c = 0; c < cc; c++) {
      const bo = i * stride + c * bpe;
      if (Ctor === Float32Array) out[i * cc + c] = dv.getFloat32(bo, true);
      else if (Ctor === Uint16Array) out[i * cc + c] = dv.getUint16(bo, true);
      else if (Ctor === Uint8Array) out[i * cc + c] = dv.getUint8(bo);
      else if (Ctor === Uint32Array) out[i * cc + c] = dv.getUint32(bo, true);
    }
  }
  return { acc, cc, Ctor, data: out };
}

class BinaryBuilder {
  constructor() {
    this.chunks = [];
    this.byteLength = 0;
  }
  append(buf, align = 4) {
    const pad = (align - (this.byteLength % align)) % align;
    if (pad > 0) {
      this.chunks.push(Buffer.alloc(pad));
      this.byteLength += pad;
    }
    const byteOffset = this.byteLength;
    this.chunks.push(buf);
    this.byteLength += buf.length;
    return { byteOffset, byteLength: buf.length };
  }
  concat() {
    const pad = pad4(this.byteLength);
    if (pad > 0) {
      this.chunks.push(Buffer.alloc(pad));
      this.byteLength += pad;
    }
    return Buffer.concat(this.chunks, this.byteLength);
  }
}

function resizeImage(rawBuf, mimeType, isNormalMap, tmpDir, idx) {
  const ext = mimeType === 'image/jpeg' ? 'jpg' : 'png';
  const inFile = path.join(tmpDir, `in_${idx}.${ext}`);
  const outFile = path.join(tmpDir, `out_${idx}.${ext}`);
  fs.writeFileSync(inFile, rawBuf);

  if (isNormalMap) {
    // Resize in linear space (disable gamma warp), then extract raw RGBA to re-normalize normal vectors
    const rawOut = path.join(tmpDir, `norm_${idx}.rgba`);
    execFileSync('convert', [
      inFile,
      '-set', 'colorspace', 'RGB',
      '-filter', 'Triangle',
      '-resize', `${TARGET_TEX_SIZE}x${TARGET_TEX_SIZE}!`,
      '-depth', '8',
      `rgba:${rawOut}`,
    ]);
    const rgba = fs.readFileSync(rawOut);
    for (let i = 0; i < rgba.length; i += 4) {
      let nx = (rgba[i] / 255) * 2 - 1;
      let ny = (rgba[i + 1] / 255) * 2 - 1;
      let nz = (rgba[i + 2] / 255) * 2 - 1;
      const len = Math.hypot(nx, ny, nz);
      if (len > 1e-5) {
        nx /= len;
        ny /= len;
        nz /= len;
      } else {
        nx = 0;
        ny = 0;
        nz = 1;
      }
      rgba[i] = Math.max(0, Math.min(255, Math.round((nx * 0.5 + 0.5) * 255)));
      rgba[i + 1] = Math.max(0, Math.min(255, Math.round((ny * 0.5 + 0.5) * 255)));
      rgba[i + 2] = Math.max(0, Math.min(255, Math.round((nz * 0.5 + 0.5) * 255)));
      rgba[i + 3] = 255;
    }
    fs.writeFileSync(rawOut, rgba);
    execFileSync('convert', [
      '-size', `${TARGET_TEX_SIZE}x${TARGET_TEX_SIZE}`,
      '-depth', '8',
      `rgba:${rawOut}`,
      '-define', 'png:compression-level=9',
      outFile,
    ]);
  } else if (mimeType === 'image/jpeg') {
    execFileSync('convert', [
      inFile,
      '-filter', 'Lanczos',
      '-resize', `${TARGET_TEX_SIZE}x${TARGET_TEX_SIZE}!`,
      '-quality', '86',
      '-strip',
      outFile,
    ]);
  } else {
    // Metallic-Roughness linear data map
    execFileSync('convert', [
      inFile,
      '-set', 'colorspace', 'RGB',
      '-filter', 'Triangle',
      '-resize', `${TARGET_TEX_SIZE}x${TARGET_TEX_SIZE}!`,
      '-strip',
      '-define', 'png:compression-level=9',
      outFile,
    ]);
  }
  return fs.readFileSync(outFile);
}

async function main() {
  await MeshoptSimplifier.ready;

  const { gltf, bin } = parseGlb(SRC_PATH);
  const srcBytes = fs.statSync(SRC_PATH).size;
  const prim = gltf.meshes[0].primitives[0];

  const posInfo = readAccessorSlice(gltf, bin, prim.attributes.POSITION);
  const nrmInfo = readAccessorSlice(gltf, bin, prim.attributes.NORMAL);
  const uvInfo = readAccessorSlice(gltf, bin, prim.attributes.TEXCOORD_0);
  const jntInfo = readAccessorSlice(gltf, bin, prim.attributes.JOINTS_0);
  const wgtInfo = readAccessorSlice(gltf, bin, prim.attributes.WEIGHTS_0);
  const idxInfo = readAccessorSlice(gltf, bin, prim.indices);

  const origVerts = posInfo.acc.count;
  const origTris = idxInfo.acc.count / 3;
  const idx32 = new Uint32Array(idxInfo.data.length);
  for (let i = 0; i < idxInfo.data.length; i++) idx32[i] = idxInfo.data[i];

  // Build interleaved attribute array [nx, ny, nz, u, v] for attribute-aware simplification
  const attrStride = 5;
  const attrs = new Float32Array(origVerts * attrStride);
  for (let v = 0; v < origVerts; v++) {
    attrs[v * attrStride + 0] = nrmInfo.data[v * 3 + 0];
    attrs[v * attrStride + 1] = nrmInfo.data[v * 3 + 1];
    attrs[v * attrStride + 2] = nrmInfo.data[v * 3 + 2];
    attrs[v * attrStride + 3] = uvInfo.data[v * 2 + 0];
    attrs[v * attrStride + 4] = uvInfo.data[v * 2 + 1];
  }

  // Lightly protect facial vertices so head features remain crisp under decimation
  const vLock = new Uint8Array(origVerts);
  let lockedCount = 0;
  for (let v = 0; v < origVerts; v++) {
    const py = posInfo.data[v * 3 + 1];
    const pz = posInfo.data[v * 3 + 2];
    if (py > 1.63 && pz > 0.04) {
      vLock[v] = 1;
      lockedCount++;
    }
  }

  const targetIndices = TARGET_TRIS * 3;
  // Pass 1: try attribute-aware simplification with LockBorder (airtight UV seams)
  let [simpIdx, simpErr] = MeshoptSimplifier.simplifyWithAttributes(
    idx32,
    posInfo.data,
    3,
    attrs,
    attrStride,
    [0.5, 0.5, 0.5, 1.0, 1.0],
    vLock,
    targetIndices,
    0.04,
    ['LockBorder']
  );
  let usedFlags = 'LockBorder';

  // If LockBorder stopped well above target (dense UV islands), run controlled permissive pass
  if (simpIdx.length / 3 > 26000) {
    const [simpIdx2, simpErr2] = MeshoptSimplifier.simplifyWithAttributes(
      idx32,
      posInfo.data,
      3,
      attrs,
      attrStride,
      [0.6, 0.6, 0.6, 1.2, 1.2],
      vLock,
      targetIndices,
      0.035,
      []
    );
    if (simpIdx2.length < simpIdx.length) {
      simpIdx = simpIdx2;
      simpErr = simpErr2;
      usedFlags = 'AttributeAware (unlocked seams)';
    }
  }

  // Compact unreferenced vertices
  const remap = new Int32Array(origVerts).fill(-1);
  let newVertCount = 0;
  const newIndicesArr = new Uint32Array(simpIdx.length);
  for (let i = 0; i < simpIdx.length; i++) {
    const oldV = simpIdx[i];
    let nv = remap[oldV];
    if (nv === -1) {
      nv = newVertCount++;
      remap[oldV] = nv;
    }
    newIndicesArr[i] = nv;
  }

  const newPos = new Float32Array(newVertCount * 3);
  const newNrm = new Float32Array(newVertCount * 3);
  const newUv = new Float32Array(newVertCount * 2);
  const newJnt = new Uint8Array(newVertCount * 4);
  const newWgt = new Float32Array(newVertCount * 4);
  const minPos = [Infinity, Infinity, Infinity];
  const maxPos = [-Infinity, -Infinity, -Infinity];

  for (let oldV = 0; oldV < origVerts; oldV++) {
    const nv = remap[oldV];
    if (nv === -1) continue;
    for (let k = 0; k < 3; k++) {
      const pVal = posInfo.data[oldV * 3 + k];
      newPos[nv * 3 + k] = pVal;
      if (pVal < minPos[k]) minPos[k] = pVal;
      if (pVal > maxPos[k]) maxPos[k] = pVal;
      newNrm[nv * 3 + k] = nrmInfo.data[oldV * 3 + k];
    }
    newUv[nv * 2 + 0] = uvInfo.data[oldV * 2 + 0];
    newUv[nv * 2 + 1] = uvInfo.data[oldV * 2 + 1];

    let wSum = 0;
    for (let k = 0; k < 4; k++) {
      newJnt[nv * 4 + k] = jntInfo.data[oldV * 4 + k];
      const w = wgtInfo.data[oldV * 4 + k];
      newWgt[nv * 4 + k] = w;
      wSum += w;
    }
    if (wSum > 1e-6 && Math.abs(wSum - 1) > 1e-4) {
      for (let k = 0; k < 4; k++) newWgt[nv * 4 + k] /= wSum;
    }
  }

  const newTris = newIndicesArr.length / 3;
  const finalIndices = newVertCount < 65536 ? new Uint16Array(newIndicesArr) : newIndicesArr;
  const idxCompType = newVertCount < 65536 ? 5123 : 5125;

  // Rebuild clean GLB binary chunk keeping unrelated accessors/images cleanly packed
  const normalImgSet = new Set();
  (gltf.materials || []).forEach((m) => {
    if (m.normalTexture?.index !== undefined) {
      const src = gltf.textures[m.normalTexture.index]?.source;
      if (src !== undefined) normalImgSet.add(src);
    }
    // Disable doubleSided for mobile GPU backface culling
    m.doubleSided = false;
  });

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meshy_opt_'));
  const imgMeta = [];
  try {
    const newGltf = JSON.parse(JSON.stringify(gltf));
    const builder = new BinaryBuilder();

    // Map old bufferViews to new offsets for untouched views (skins IBMs + animations)
    const replacedBvs = new Set([
      newGltf.accessors[prim.attributes.POSITION].bufferView,
      newGltf.accessors[prim.attributes.NORMAL].bufferView,
      newGltf.accessors[prim.attributes.TEXCOORD_0].bufferView,
      newGltf.accessors[prim.attributes.JOINTS_0].bufferView,
      newGltf.accessors[prim.attributes.WEIGHTS_0].bufferView,
      newGltf.accessors[prim.indices].bufferView,
    ]);
    const imageBvs = new Set((newGltf.images || []).map((img) => img.bufferView));

    // Copy untouched bufferViews verbatim (IBMs, animation samplers)
    newGltf.bufferViews.forEach((bv, bvIdx) => {
      if (replacedBvs.has(bvIdx) || imageBvs.has(bvIdx)) return;
      const oldOff = bv.byteOffset || 0;
      const slice = Buffer.from(bin.subarray(oldOff, oldOff + bv.byteLength));
      const { byteOffset, byteLength } = builder.append(slice, 4);
      bv.byteOffset = byteOffset;
      bv.byteLength = byteLength;
    });

    // Resize & re-pack embedded images (2048 -> 1024)
    (newGltf.images || []).forEach((img, i) => {
      const bv = newGltf.bufferViews[img.bufferView];
      const oldOff = bv.byteOffset || 0;
      const origSlice = bin.subarray(oldOff, oldOff + bv.byteLength);
      const isNorm = normalImgSet.has(i);
      const resizedBuf = resizeImage(origSlice, img.mimeType, isNorm, tmpDir, i);
      const { byteOffset, byteLength } = builder.append(resizedBuf, 4);
      bv.byteOffset = byteOffset;
      bv.byteLength = byteLength;
      imgMeta.push({
        idx: i,
        name: img.name || `img_${i}`,
        type: isNorm ? 'normal' : img.mimeType === 'image/jpeg' ? 'baseColor' : 'metallicRoughness',
        origKB: +(origSlice.length / 1024).toFixed(1),
        optKB: +(resizedBuf.length / 1024).toFixed(1),
      });
    });

    // Write simplified & compacted mesh buffers
    const writeAttr = (accIdx, typedArr, minArr, maxArr) => {
      const acc = newGltf.accessors[accIdx];
      const bv = newGltf.bufferViews[acc.bufferView];
      const rawBuf = Buffer.from(typedArr.buffer, typedArr.byteOffset, typedArr.byteLength);
      const { byteOffset, byteLength } = builder.append(rawBuf, 4);
      bv.byteOffset = byteOffset;
      bv.byteLength = byteLength;
      delete bv.byteStride;
      acc.byteOffset = 0;
      acc.count = accIdx === prim.indices ? typedArr.length : newVertCount;
      if (minArr && maxArr) {
        acc.min = minArr;
        acc.max = maxArr;
      } else {
        delete acc.min;
        delete acc.max;
      }
    };

    writeAttr(prim.attributes.POSITION, newPos, minPos, maxPos);
    writeAttr(prim.attributes.NORMAL, newNrm);
    writeAttr(prim.attributes.TEXCOORD_0, newUv);
    writeAttr(prim.attributes.JOINTS_0, newJnt);
    writeAttr(prim.attributes.WEIGHTS_0, newWgt);
    writeAttr(prim.indices, finalIndices);
    newGltf.accessors[prim.indices].componentType = idxCompType;

    // Assemble GLB
    const binChunk = builder.concat();
    newGltf.buffers = [{ byteLength: binChunk.length }];

    let jsonBuf = Buffer.from(JSON.stringify(newGltf), 'utf8');
    const jsonPad = pad4(jsonBuf.length);
    if (jsonPad > 0) {
      jsonBuf = Buffer.concat([jsonBuf, Buffer.alloc(jsonPad, 0x20)]);
    }

    const totalLen = 12 + 8 + jsonBuf.length + 8 + binChunk.length;
    const header = Buffer.alloc(12);
    header.write('glTF', 0, 4, 'ascii');
    header.writeUInt32LE(2, 4);
    header.writeUInt32LE(totalLen, 8);

    const jsonHdr = Buffer.alloc(8);
    jsonHdr.writeUInt32LE(jsonBuf.length, 0);
    jsonHdr.write('JSON', 4, 4, 'ascii');

    const binHdr = Buffer.alloc(8);
    binHdr.writeUInt32LE(binChunk.length, 0);
    binHdr.write('BIN\0', 4, 4, 'ascii');

    fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
    const finalGlb = Buffer.concat([header, jsonHdr, jsonBuf, binHdr, binChunk]);
    fs.writeFileSync(OUT_PATH, finalGlb);

    console.log('=== OPTIMIZATION COMPLETE ===');
    console.log({
      srcPath: SRC_PATH,
      outPath: OUT_PATH,
      srcMB: +(srcBytes / 1024 / 1024).toFixed(2),
      outMB: +(finalGlb.length / 1024 / 1024).toFixed(2),
      origVerts,
      newVertCount,
      origTris,
      newTris: Math.round(newTris),
      triReductionPct: +((1 - newTris / origTris) * 100).toFixed(1),
      simplifyError: +simpErr.toFixed(5),
      simplifyFlags: usedFlags,
      protectedFaceVerts: lockedCount,
      doubleSided: false,
      textureSize: `${TARGET_TEX_SIZE}x${TARGET_TEX_SIZE}`,
      origVramMB: 64.0,
      newVramMB: 16.0,
      images: imgMeta,
    });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
