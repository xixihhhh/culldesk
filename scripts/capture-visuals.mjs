import { execFileSync, spawn } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const FFMPEG = '/opt/homebrew/bin/ffmpeg';
const ROOT = process.cwd();
const DOCS = join(ROOT, 'docs');
const ASSETS = join(DOCS, 'assets');

mkdirSync(ASSETS, { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
};

function startStaticServer(rootDir) {
  return new Promise((resolveServer) => {
    const server = createServer((req, res) => {
      const urlPath = (req.url || '/').split('?')[0];
      const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
      const full = join(rootDir, rel);
      if (!existsSync(full)) {
        res.statusCode = 404;
        res.end('Not found');
        return;
      }
      const ext = extname(full).toLowerCase();
      res.setHeader('Content-Type', MIME[ext] || 'application/octet-stream');
      res.end(readFileSync(full));
    });
    server.listen(0, '127.0.0.1', () => {
      resolveServer({ server, port: server.address().port });
    });
  });
}

function findFreePort() {
  return new Promise((resolvePort) => {
    const srv = createServer();
    srv.listen(0, '127.0.0.1', () => {
      const p = srv.address().port;
      srv.close(() => resolvePort(p));
    });
  });
}

async function waitForCdpTarget(debugPort, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`http://127.0.0.1:${debugPort}/json/list`);
      if (res.ok) {
        const list = await res.json();
        const page = list.find((item) => item.type === 'page' && item.webSocketDebuggerUrl);
        if (page) return page.webSocketDebuggerUrl;
      }
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('Timed out waiting for headless Chrome CDP endpoint');
}

class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.errors = [];
    this.ready = new Promise((resolveReady, rejectReady) => {
      this.ws.addEventListener('open', resolveReady);
      this.ws.addEventListener('error', rejectReady);
    });
    this.ws.addEventListener('message', (event) => {
      const msg = JSON.parse(String(event.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || 'CDP error'));
        else resolve(msg.result);
      } else if (msg.method === 'Runtime.exceptionThrown') {
        this.errors.push(msg.params?.exceptionDetails?.text || 'Runtime exception');
      }
    });
  }

  async send(method, params = {}) {
    await this.ready;
    const id = ++this.id;
    return new Promise((resolveSend, rejectSend) => {
      this.pending.set(id, { resolve: resolveSend, reject: rejectSend });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  close() {
    try {
      this.ws.close();
    } catch {
      // ignore
    }
  }
}

const delay = (ms) => new Promise((r) => setTimeout(r, ms));

function buildIconHtml(size) {
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  html, body { margin: 0; padding: 0; width: ${size}px; height: ${size}px; overflow: hidden; background: #0B0B0C; }
  svg { width: ${size}px; height: ${size}px; display: block; }
</style>
</head>
<body>
  <svg viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg">
    <rect width="32" height="32" rx="6.5" fill="#0B0B0C"/>
    <rect x="1.25" y="1.25" width="29.5" height="29.5" rx="5.5" stroke="#2D2D34" stroke-width="1"/>
    <circle cx="16" cy="16" r="10.2" stroke="#F4F4F5" stroke-width="1.5"/>
    <circle cx="16" cy="16" r="4.5" stroke="#A1A1AA" stroke-width="1.15"/>
    <path d="M16 5.8V9.2M16 22.8V26.2M5.8 16H9.2M22.8 16H26.2" stroke="#F4F4F5" stroke-width="1.4" stroke-linecap="square"/>
    <path d="M12.2 11.6L17.8 11.6M20.4 13.8L17.6 18.6M19.8 20.4L14.2 20.4M11.6 18.2L14.4 13.4" stroke="#71717A" stroke-width="0.95"/>
    <circle cx="16" cy="16" r="2.1" fill="#F59E0B"/>
  </svg>
</body>
</html>`;
}

const { server, port } = await startStaticServer(DOCS);
const debugPort = await findFreePort();
const userDataDir = mkdtempSync(join(tmpdir(), 'culldesk-chrome-'));
const gifFramesDir = mkdtempSync(join(tmpdir(), 'culldesk-gif-frames-'));

const chrome = spawn(
  CHROME,
  [
    '--headless=new',
    '--use-mock-keychain',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-networking',
    '--disable-sync',
    '--hide-scrollbars',
    `--user-data-dir=${userDataDir}`,
    `--remote-debugging-port=${debugPort}`,
    'about:blank',
  ],
  { stdio: 'ignore' },
);

let client = null;

async function waitPageReady(waitSelector) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const evalRes = await client.send('Runtime.evaluate', {
      expression: `(() => {
        if (document.readyState !== 'complete') return false;
        const sel = ${JSON.stringify(waitSelector)};
        if (sel && !document.querySelector(sel)) return false;
        const imgs = Array.from(document.querySelectorAll('img'));
        return imgs.every((img) => img.complete && img.naturalWidth > 0);
      })()`,
      returnByValue: true,
    });
    if (evalRes?.result?.value === true) break;
    await delay(120);
  }
  await delay(220);
}

async function capturePage(url, outPath, width, height, waitSelector) {
  await client.send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await client.send('Page.navigate', { url });
  await waitPageReady(waitSelector);
  const shot = await client.send('Page.captureScreenshot', {
    format: 'png',
    captureBeyondViewport: false,
  });
  writeFileSync(resolve(outPath), Buffer.from(shot.data, 'base64'));
}

async function renderHtmlToPng(html, outPath, width, height) {
  await client.send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: 1,
    mobile: false,
  });
  const frameTree = await client.send('Page.getFrameTree');
  const frameId = frameTree?.frameTree?.frame?.id;
  await client.send('Page.setDocumentContent', { frameId, html });
  await delay(350);
  const shot = await client.send('Page.captureScreenshot', {
    format: 'png',
    captureBeyondViewport: false,
  });
  writeFileSync(resolve(outPath), Buffer.from(shot.data, 'base64'));
}

try {
  const wsUrl = await waitForCdpTarget(debugPort);
  client = new CdpClient(wsUrl);
  await client.send('Page.enable');
  await client.send('Runtime.enable');

  const base = `http://127.0.0.1:${port}`;

  // 0. Crisp bespoke PWA icons (192x192 and 512x512) matching CullDesk's SVG mark
  await renderHtmlToPng(buildIconHtml(192), join(ASSETS, 'icon-192.png'), 192, 192);
  await renderHtmlToPng(buildIconHtml(512), join(ASSETS, 'icon-512.png'), 512, 512);

  // 1. Hero 1440x900: 200% Sync Eye Loupe + Blinkies Clipping + EXIF Filter Bar + PWA Install
  const compareShot = join(ASSETS, 'culldesk-compare-loupe.png');
  await capturePage(
    `${base}/?view=compare&stack=1&zoom=2&blinkies=1&lang=en&theme=dark`,
    compareShot,
    1440,
    900,
    '.compare-pane .clipping-overlay-img',
  );

  // Verify live v0.2.0 DOM interactions (EXIF filter, Blinkies toggle, Export split preview, layout bounds)
  const v02Check = await client.send('Runtime.evaluate', {
    expression: `(() => {
      const panes = document.querySelectorAll('.compare-pane').length;
      const blinkOverlays = document.querySelectorAll('.clipping-overlay-img').length;
      const filterBar = Boolean(document.querySelector('.exif-filter-bar'));
      const pwaBtn = Boolean(document.querySelector('.pwa-install-btn'));
      const overflowX = document.documentElement.scrollWidth > window.innerWidth;
      return { panes, blinkOverlays, filterBar, pwaBtn, overflowX };
    })()`,
    returnByValue: true,
  });
  console.log('CullDesk v0.2.0 interactive check:', JSON.stringify(v02Check?.result?.value));

  // Verify Export & Slim interactive 200% Before/After Split Preview renders cleanly
  await capturePage(
    `${base}/?view=export&stack=1&lang=en&theme=dark`,
    join(gifFramesDir, '_check-export.png'),
    1440,
    900,
    '.split-stage img',
  );
  const splitCheck = await client.send('Runtime.evaluate', {
    expression: `(() => ({
      imgs: document.querySelectorAll('.split-stage img').length,
      hudRight: document.querySelector('.split-hud-right')?.textContent?.trim(),
    }))()`,
    returnByValue: true,
  });
  console.log('CullDesk Split Preview check:', JSON.stringify(splitCheck?.result?.value));

  // 2. 1440x900: Darkroom Stacks & AF Eye Zone View
  const stacksShot = join(ASSETS, 'culldesk-stacks-darkroom.png');
  await capturePage(
    `${base}/?view=grid&stack=1&lang=en&theme=dark`,
    stacksShot,
    1440,
    900,
    '.single-photo-img',
  );

  // 3. 1440x900: Gallery Light + 简体中文 Synchronized Loupe (Tokyo Night Architecture)
  const zhLightShot = join(ASSETS, 'culldesk-zh-light.png');
  await capturePage(
    `${base}/?view=compare&stack=2&zoom=2&lang=zh&theme=light`,
    zhLightShot,
    1440,
    900,
    '.compare-pane img',
  );

  // 4. 1280x640 Social Preview Card embedding real darkroom screenshot
  const socialHtml = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; }
  html, body {
    margin: 0; padding: 0; width: 1280px; height: 640px; overflow: hidden;
    background: #0B0B0C; color: #F4F4F5;
    font-family: -apple-system, BlinkMacSystemFont, 'SF Pro Display', 'Inter', 'PingFang SC', sans-serif;
    -webkit-font-smoothing: antialiased;
  }
  .card {
    width: 1280px; height: 640px; padding: 40px 46px;
    display: grid; grid-template-columns: 458px 1fr; gap: 34px; align-items: center;
    background: #0B0B0C; border: 1px solid #222226; position: relative;
  }
  .hairline-grid {
    position: absolute; inset: 0; pointer-events: none;
    background-image:
      linear-gradient(to right, rgba(255,255,255,0.025) 1px, transparent 1px),
      linear-gradient(to bottom, rgba(255,255,255,0.025) 1px, transparent 1px);
    background-size: 64px 64px;
  }
  .left { position: relative; z-index: 2; display: flex; flex-direction: column; gap: 15px; }
  .brand { display: flex; align-items: center; gap: 14px; }
  .mark { width: 42px; height: 42px; color: #F4F4F5; }
  .title { font-size: 40px; font-weight: 700; letter-spacing: -0.03em; line-height: 1; }
  .zh { font-size: 16px; color: #A1A1AA; font-weight: 500; margin-left: 8px; }
  .pill {
    display: inline-flex; align-items: center; gap: 8px; width: fit-content;
    padding: 5px 12px; border-radius: 999px;
    background: #141417; border: 1px solid #2A2A30;
    font-family: 'SF Mono', ui-monospace, monospace; font-size: 11px; color: #D4D4D8;
  }
  .dot { width: 7px; height: 7px; border-radius: 50%; background: #22C55E; }
  .headline { margin: 0; font-size: 25px; font-weight: 600; line-height: 1.28; letter-spacing: -0.02em; color: #F4F4F5; }
  .headline em { font-style: normal; color: #F59E0B; }
  .desc { margin: 0; font-size: 13.8px; line-height: 1.55; color: #A1A1AA; }
  .chips { display: flex; flex-wrap: wrap; gap: 7px; margin-top: 2px; }
  .chip {
    padding: 5px 9px; border-radius: 6px;
    background: #141417; border: 1px solid #26262B;
    font-family: 'SF Mono', ui-monospace, monospace; font-size: 11px; color: #E4E4E7;
  }
  .chip.amber { border-color: rgba(245,158,11,0.45); color: #F59E0B; background: rgba(245,158,11,0.10); }
  .chip.red { border-color: rgba(239,68,68,0.45); color: #F87171; background: rgba(239,68,68,0.10); }
  .chip.green { border-color: rgba(34,197,94,0.42); color: #4ADE80; background: rgba(34,197,94,0.10); }
  .foot {
    margin-top: 6px; padding-top: 14px; border-top: 1px solid #222226;
    display: flex; align-items: center; justify-content: space-between;
    font-family: 'SF Mono', ui-monospace, monospace; font-size: 11.5px; color: #71717A;
  }
  .right { position: relative; z-index: 2; }
  .bezel {
    border-radius: 10px; overflow: hidden;
    border: 1px solid #323238; background: #111113;
    box-shadow: 0 24px 64px rgba(0,0,0,0.75);
  }
  .bezel-bar {
    height: 26px; padding: 0 12px; display: flex; align-items: center; justify-content: space-between;
    background: #161619; border-bottom: 1px solid #242428;
    font-family: 'SF Mono', ui-monospace, monospace; font-size: 10.5px; color: #71717A;
  }
  .dots { display: flex; gap: 6px; }
  .dots span { width: 8px; height: 8px; border-radius: 50%; background: #2D2D33; }
  .bezel img { width: 100%; height: auto; display: block; }
</style>
</head>
<body>
  <div class="card">
    <div class="hairline-grid"></div>
    <div class="left">
      <div class="pill"><span class="dot"></span>v0.2.0 OFFLINE PWA · ZERO CLOUD UPLOAD · MIT</div>
      <div class="brand">
        <svg class="mark" viewBox="0 0 32 32" fill="none">
          <rect x="1.25" y="1.25" width="29.5" height="29.5" rx="6.5" stroke="currentColor" stroke-opacity="0.25" stroke-width="1.25"/>
          <circle cx="16" cy="16" r="10.2" stroke="currentColor" stroke-width="1.5"/>
          <circle cx="16" cy="16" r="4.4" stroke="currentColor" stroke-opacity="0.55" stroke-width="1.2"/>
          <path d="M16 5.8V9.2M16 22.8V26.2M5.8 16H9.2M22.8 16H26.2" stroke="currentColor" stroke-width="1.4"/>
          <circle cx="16" cy="16" r="2.1" fill="#F59E0B"/>
        </svg>
        <div><span class="title">CullDesk</span><span class="zh">挑片台</span></div>
      </div>
      <h1 class="headline">Offline AI Burst Photo Culler &amp; <em>200% Sync Eye Loupe</em></h1>
      <p class="desc">Auto-stack bursts with 64-bit dHash, crown sharpest frames, inspect eyes at 200% with real-time Blinkies clipping, filter by EXIF, and compare WebP compression live.</p>
      <div class="chips">
        <span class="chip amber">★ 200% Sync Eye Loupe</span>
        <span class="chip red">Blinkies Clipping (H)</span>
        <span class="chip green">EXIF Filter &amp; Split Slimmer</span>
        <span class="chip">Offline PWA + CLI</span>
      </div>
      <div class="foot">
        <span>github.com/xixihhhh/culldesk</span>
        <span>Web PWA + CLI · EN / 中文</span>
      </div>
    </div>
    <div class="right">
      <div class="bezel">
        <div class="bezel-bar">
          <div class="dots"><span></span><span></span><span></span></div>
          <span>xixihhhh.github.io/culldesk</span>
          <span>OFFLINE DARKROOM PWA</span>
        </div>
        <img src="data:image/png;base64,${readFileSync(compareShot).toString('base64')}" alt="CullDesk Studio" />
      </div>
    </div>
  </div>
</body>
</html>`;
  const socialShot = join(ASSETS, 'social-preview.png');
  await renderHtmlToPng(socialHtml, socialShot, 1280, 640);

  // 5. REAL Interactive Demo GIF Capture (1280x800 -> crisp 2-pass FFmpeg 960x600 < 1.6MB)
  // Flow: Burst stack -> open 200% Sync Eye Loupe -> pan synchronized eyes -> toggle Blinkies (H) -> P/X culling
  await client.send('Emulation.setDeviceMetricsOverride', {
    width: 1280,
    height: 800,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await client.send('Page.navigate', { url: `${base}/?view=grid&stack=1&lang=en&theme=dark` });
  await waitPageReady('.single-photo-img');

  let frameIdx = 0;
  const grabFrames = async (count, intervalMs = 70) => {
    for (let i = 0; i < count; i++) {
      const shot = await client.send('Page.captureScreenshot', {
        format: 'png',
        captureBeyondViewport: false,
      });
      const fname = join(gifFramesDir, `frame_${String(++frameIdx).padStart(4, '0')}.png`);
      writeFileSync(fname, Buffer.from(shot.data, 'base64'));
      if (intervalMs > 0) await delay(intervalMs);
    }
  };

  // Phase A: Burst stack stage with AF Eye Zone (9 frames)
  await grabFrames(9, 60);

  // Phase B: Open 200% Sync Eye Loupe by pressing 'c' (7 frames)
  await client.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'c', code: 'KeyC', text: 'c' });
  await client.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'c', code: 'KeyC' });
  await waitPageReady('.compare-pane img');
  await grabFrames(7, 60);

  // Phase C: Smoothly pan synchronized eyes across all 4 panes via real mouse drag on Pane 1
  const paneRect = await client.send('Runtime.evaluate', {
    expression: `(() => {
      const r = document.querySelector('.compare-pane')?.getBoundingClientRect();
      return r ? { cx: r.left + r.width * 0.5, cy: r.top + r.height * 0.5 } : { cx: 520, cy: 320 };
    })()`,
    returnByValue: true,
  });
  const startX = paneRect?.result?.value?.cx ?? 520;
  const startY = paneRect?.result?.value?.cy ?? 320;

  await client.send('Input.dispatchMouseEvent', {
    type: 'mousePressed',
    x: startX,
    y: startY,
    button: 'left',
    clickCount: 1,
  });
  const dragWaypoints = [
    [18, 6],
    [38, 12],
    [56, 16],
    [40, 22],
    [12, 26],
    [-22, 18],
    [-46, 8],
    [-32, -8],
    [-12, -14],
    [0, 0],
  ];
  for (const [dx, dy] of dragWaypoints) {
    await client.send('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x: startX + dx,
      y: startY + dy,
      button: 'left',
      buttons: 1,
    });
    await delay(50);
    await grabFrames(1, 30);
  }
  await client.send('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    x: startX,
    y: startY,
    button: 'left',
    clickCount: 1,
  });
  await grabFrames(3, 50);

  // Phase D: Toggle Exposure Clipping Blinkies (H) ON — vermilion highlights & steel-blue shadows light up live!
  await client.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'h', code: 'KeyH', text: 'h' });
  await client.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'h', code: 'KeyH' });
  await waitPageReady('.compare-pane .clipping-overlay-img');
  await delay(120);
  await grabFrames(12, 65);

  // Toggle Blinkies OFF
  await client.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'h', code: 'KeyH', text: 'h' });
  await client.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'h', code: 'KeyH' });
  await delay(100);
  await grabFrames(4, 60);

  // Phase E: Live P / X keyboard triage culling across burst frames!
  // Step to frame 2 (motion blur) and flag Reject (X)
  await client.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'j', code: 'KeyJ', text: 'j' });
  await client.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'j', code: 'KeyJ' });
  await delay(80);
  await grabFrames(3, 50);
  await client.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'x', code: 'KeyX', text: 'x' });
  await client.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'x', code: 'KeyX' });
  await delay(80);
  await grabFrames(4, 60);

  // Step to frame 3 (soft focus) and flag Reject (X)
  await client.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'j', code: 'KeyJ', text: 'j' });
  await client.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'j', code: 'KeyJ' });
  await delay(80);
  await client.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'x', code: 'KeyX', text: 'x' });
  await client.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'x', code: 'KeyX' });
  await delay(80);
  await grabFrames(4, 60);

  // Step back to Crown #1 and flag Pick (P) + show 200% crisp winner
  await client.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'k', code: 'KeyK', text: 'k' });
  await client.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'k', code: 'KeyK' });
  await client.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'k', code: 'KeyK', text: 'k' });
  await client.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'k', code: 'KeyK' });
  await client.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'p', code: 'KeyP', text: 'p' });
  await client.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'p', code: 'KeyP' });
  await delay(100);
  await grabFrames(7, 65);

  // 2-Pass FFmpeg palettegen / paletteuse encoding (< 1.6 MB)
  const palettePath = join(gifFramesDir, 'palette.png');
  const demoGifPath = join(ASSETS, 'demo.gif');
  const inputPattern = join(gifFramesDir, 'frame_%04d.png');

  execFileSync(
    FFMPEG,
    [
      '-y',
      '-framerate',
      '10',
      '-i',
      inputPattern,
      '-vf',
      'scale=960:-1:flags=lanczos,palettegen=max_colors=128:stats_mode=diff',
      palettePath,
    ],
    { stdio: 'pipe' },
  );
  execFileSync(
    FFMPEG,
    [
      '-y',
      '-framerate',
      '10',
      '-i',
      inputPattern,
      '-i',
      palettePath,
      '-lavfi',
      'scale=960:-1:flags=lanczos[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=3:diff_mode=rectangle',
      '-loop',
      '0',
      demoGifPath,
    ],
    { stdio: 'pipe' },
  );

  const gifSizeKb = (statSync(demoGifPath).size / 1024).toFixed(1);
  if (client.errors.length > 0) {
    throw new Error(`Console/runtime errors detected: ${client.errors.join('; ')}`);
  }

  console.log('CullDesk v0.2.0 visuals & demo GIF captured cleanly:');
  console.log(' - icon-192.png & icon-512.png');
  console.log(' -', compareShot);
  console.log(' -', stacksShot);
  console.log(' -', zhLightShot);
  console.log(' -', socialShot);
  console.log(` - ${demoGifPath} (${gifSizeKb} KB, ${frameIdx} frames)`);
} finally {
  if (client) client.close();
  chrome.kill('SIGTERM');
  await delay(300);
  if (!chrome.killed) chrome.kill('SIGKILL');
  rmSync(userDataDir, { recursive: true, force: true });
  rmSync(gifFramesDir, { recursive: true, force: true });
  server.close();
}
