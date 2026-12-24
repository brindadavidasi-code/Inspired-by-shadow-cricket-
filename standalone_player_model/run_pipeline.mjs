import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const ROOT = process.cwd();
const OUT_DIR = path.join(ROOT, 'standalone_player_model');
const TEX_DIR = path.join(OUT_DIR, 'textures');
const PREV_DIR = path.join(OUT_DIR, 'previews');
fs.mkdirSync(TEX_DIR, { recursive: true });
fs.mkdirSync(PREV_DIR, { recursive: true });

const CHROME = '/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
};

let finishedReport = null;

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch (e) { reject(e); }
    });
    req.on('error', reject);
  });
}

function saveDataUrl(filePath, dataUrl) {
  const b64 = dataUrl.replace(/^data:image\/png;base64,/, '');
  fs.writeFileSync(filePath, Buffer.from(b64, 'base64'));
}

const server = http.createServer(async (req, res) => {
  try {
    const urlPath = (req.url || '/').split('?')[0];
    if (req.method === 'POST' && urlPath === '/save') {
      const body = await readJsonBody(req);
      fs.writeFileSync(path.join(OUT_DIR, 'nextgen_batsman_v1.glb'), Buffer.from(body.glbBase64, 'base64'));
      fs.writeFileSync(path.join(OUT_DIR, 'nextgen_batsman_v1.gltf'), body.gltfText, 'utf8');
      for (const [name, dataUrl] of Object.entries(body.textures)) {
        saveDataUrl(path.join(TEX_DIR, name), dataUrl);
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"ok":true}');
      return;
    }
    if (req.method === 'POST' && urlPath === '/save-previews') {
      const body = await readJsonBody(req);
      for (const [name, dataUrl] of Object.entries(body.images)) {
        saveDataUrl(path.join(PREV_DIR, name), dataUrl);
      }
      fs.writeFileSync(path.join(OUT_DIR, 'model_report.json'), JSON.stringify(body.report, null, 2), 'utf8');
      finishedReport = body.report;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"ok":true}');
      return;
    }

    const cleanRel = urlPath === '/' ? 'standalone_player_model/build_batsman.html' : urlPath.replace(/^\/+/, '');
    const full = path.resolve(ROOT, cleanRel);
    if (!full.startsWith(ROOT) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    const ext = path.extname(full);
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    fs.createReadStream(full).pipe(res);
  } catch (err) {
    console.error('SERVER ERROR:', err);
    res.writeHead(500);
    res.end(String(err));
  }
});

await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const debugPort = 9222 + Math.floor(Math.random() * 500);

const proc = spawn(
  CHROME,
  [
    '--headless',
    '--no-sandbox',
    '--disable-dev-shm-usage',
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--ignore-gpu-blocklist',
    `--remote-debugging-port=${debugPort}`,
    '--window-size=1280,1280',
    'about:blank',
  ],
  { stdio: ['ignore', 'pipe', 'pipe'] }
);

let chromeLogs = '';
proc.stderr.on('data', (d) => { chromeLogs += d.toString(); });

async function waitForJson(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(url);
      if (r.ok) return await r.json();
    } catch {}
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('Timed out waiting for Chrome DevTools: ' + chromeLogs.slice(-800));
}

try {
  const targets = await waitForJson(`http://127.0.0.1:${debugPort}/json/list`);
  const page = targets.find((t) => t.type === 'page') || targets[0];
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });

  let id = 1;
  const pending = new Map();
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(JSON.stringify(msg.error)));
      else resolve(msg.result);
    } else if (msg.method === 'Runtime.consoleAPICalled') {
      const args = (msg.params.args || []).map((a) => a.value ?? a.description ?? '').join(' ');
      if (msg.params.type === 'error') console.error('[CHROME]', args);
    } else if (msg.method === 'Runtime.exceptionThrown') {
      console.error('[CHROME EXC]', JSON.stringify(msg.params.exceptionDetails));
    }
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const cid = id++;
    pending.set(cid, { resolve, reject });
    ws.send(JSON.stringify({ id: cid, method, params }));
  });

  await send('Runtime.enable');
  await send('Page.enable');
  await send('Page.navigate', { url: `http://127.0.0.1:${port}/standalone_player_model/build_batsman.html` });

  const start = Date.now();
  while (Date.now() - start < 90000) {
    const evalRes = await send('Runtime.evaluate', {
      expression: 'window.__PIPELINE_DONE__',
      returnByValue: true,
    });
    const val = evalRes?.result?.value;
    if (val) {
      if (!val.ok) throw new Error('Pipeline failed: ' + val.error);
      console.log('PIPELINE_OK');
      console.log(JSON.stringify(finishedReport || val.report, null, 2));
      break;
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  if (!finishedReport) throw new Error('Timed out before previews finished! Logs: ' + chromeLogs.slice(-800));
  ws.close();
} finally {
  proc.kill('SIGKILL');
  server.close();
}
