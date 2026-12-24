import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const ROOT = process.cwd();
const OUT_MODELS = path.join(ROOT, 'public/assets/models');
const OUT_PREV = path.join(ROOT, 'standalone_player_models/previews');
const OUT_REPORT = path.join(ROOT, 'standalone_player_models/roles_report.json');
fs.mkdirSync(OUT_MODELS, { recursive: true });
fs.mkdirSync(OUT_PREV, { recursive: true });

const CHROME = '/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell';
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.glb': 'model/gltf-binary',
};

let doneResolve;
const donePromise = new Promise((r) => (doneResolve = r));

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  if (urlPath === '/save-roles' && req.method === 'POST') {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      try {
        const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        for (const [name, b64] of Object.entries(data.glbs)) {
          fs.writeFileSync(path.join(OUT_MODELS, name), Buffer.from(b64, 'base64'));
        }
        for (const [name, dataUrl] of Object.entries(data.previews)) {
          fs.writeFileSync(
            path.join(OUT_PREV, name),
            Buffer.from(dataUrl.replace(/^data:image\/png;base64,/, ''), 'base64')
          );
        }
        fs.writeFileSync(OUT_REPORT, JSON.stringify(data.report, null, 2));
        res.writeHead(200);
        res.end('ok');
        doneResolve({ ok: true, report: data.report });
      } catch (e) {
        res.writeHead(500);
        res.end(String(e));
        doneResolve({ ok: false, msg: String(e) });
      }
    });
    return;
  }
  if (urlPath === '/save-error' && req.method === 'POST') {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const msg = Buffer.concat(chunks).toString('utf8');
      res.writeHead(200);
      res.end('ok');
      doneResolve({ ok: false, msg });
    });
    return;
  }

  const filePath = path.join(ROOT, urlPath === '/' ? 'standalone_player_models/build_roles.html' : urlPath.slice(1));
  if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
    res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream' });
    fs.createReadStream(filePath).pipe(res);
    return;
  }
  res.writeHead(404);
  res.end('Not found: ' + urlPath);
});

await new Promise((r) => server.listen(0, '127.0.0.1', r));
const { port } = server.address();

const chrome = spawn(CHROME, [
  '--no-sandbox',
  '--disable-gpu-sandbox',
  '--ignore-gpu-blocklist',
  '--use-gl=angle',
  '--use-angle=swiftshader',
  '--enable-unsafe-swiftshader',
  '--disable-dev-shm-usage',
  '--window-size=1600,800',
  `http://127.0.0.1:${port}/`,
], { stdio: ['ignore', 'pipe', 'pipe'] });

chrome.stderr.on('data', (d) => {
  const s = d.toString();
  if (/Uncaught|TypeError|ReferenceError|GLTF|ERROR/i.test(s) && !/dbus|inotify|NETLINK|bluez/i.test(s)) {
    process.stderr.write(s);
  }
});

const timeout = setTimeout(() => doneResolve({ ok: false, msg: 'TIMEOUT' }), 90000);
const result = await donePromise;
clearTimeout(timeout);
chrome.kill();
server.close();
console.log(JSON.stringify(result, null, 2));
if (!result.ok) process.exit(1);
