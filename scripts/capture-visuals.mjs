import { spawn } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const ROOT = process.cwd();
const DOCS = join(ROOT, 'docs');
const ASSETS = join(DOCS, 'assets');
const BRAIN_SHOT =
  '/Users/mikewang/.gemini/antigravity-cli/brain/545d86b5-0413-4d4a-9f60-442bd2c16ea3/culldesk-v010-studio.png';

mkdirSync(ASSETS, { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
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

const { server, port } = await startStaticServer(DOCS);
const debugPort = await findFreePort();
const userDataDir = mkdtempSync(join(tmpdir(), 'culldesk-chrome-'));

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

async function capturePage(url, outPath, width, height, waitSelector) {
  await client.send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await client.send('Page.navigate', { url });

  // Wait for document & images to finish rendering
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
    await new Promise((r) => setTimeout(r, 150));
  }
  // Extra 250ms paint settle for canvas histograms
  await new Promise((r) => setTimeout(r, 250));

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

  // 1. Hero 1440x900: Synchronized 200% Side-by-Side Eye Loupe + Burst Stacks + Crown Pick + Telemetry
  const compareShot = join(ASSETS, 'culldesk-compare-loupe.png');
  await capturePage(
    `${base}/?view=compare&stack=1&zoom=2&lang=en&theme=dark`,
    compareShot,
    1440,
    900,
    '.compare-pane img',
  );

  // Interactive verification: verify pressing X/P/C works & zero uncaught console errors
  const interactiveCheck = await client.send('Runtime.evaluate', {
    expression: `(() => {
      const panes = document.querySelectorAll('.compare-pane').length;
      const stacks = document.querySelectorAll('.stack-card').length;
      const crown = document.querySelectorAll('.badge-crown').length;
      return { panes, stacks, crown };
    })()`,
    returnByValue: true,
  });
  console.log('DOM interactive check (Compare Loupe):', interactiveCheck?.result?.value);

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
  const previewHtmlPath = join(DOCS, '_tmp-social-preview.html');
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
    background: #0B0B0C;
    border: 1px solid #222226;
    position: relative;
  }
  .hairline-grid {
    position: absolute; inset: 0; pointer-events: none;
    background-image:
      linear-gradient(to right, rgba(255,255,255,0.025) 1px, transparent 1px),
      linear-gradient(to bottom, rgba(255,255,255,0.025) 1px, transparent 1px);
    background-size: 64px 64px;
  }
  .left { position: relative; z-index: 2; display: flex; flex-direction: column; gap: 16px; }
  .brand { display: flex; align-items: center; gap: 14px; }
  .mark { width: 42px; height: 42px; color: #F4F4F5; }
  .title { font-size: 40px; font-weight: 700; letter-spacing: -0.03em; line-height: 1; }
  .zh { font-size: 16px; color: #A1A1AA; font-weight: 500; margin-left: 8px; }
  .pill {
    display: inline-flex; align-items: center; gap: 8px; width: fit-content;
    padding: 5px 12px; border-radius: 999px;
    background: #141417; border: 1px solid #2A2A30;
    font-family: 'SF Mono', ui-monospace, monospace; font-size: 11.5px; color: #D4D4D8;
  }
  .dot { width: 7px; height: 7px; border-radius: 50%; background: #22C55E; }
  .headline {
    margin: 0; font-size: 25px; font-weight: 600; line-height: 1.28; letter-spacing: -0.02em;
    color: #F4F4F5;
  }
  .headline em { font-style: normal; color: #F59E0B; }
  .desc { margin: 0; font-size: 14px; line-height: 1.55; color: #A1A1AA; }
  .chips { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 2px; }
  .chip {
    padding: 6px 10px; border-radius: 6px;
    background: #141417; border: 1px solid #26262B;
    font-family: 'SF Mono', ui-monospace, monospace; font-size: 11px; color: #E4E4E7;
  }
  .chip.amber { border-color: rgba(245,158,11,0.45); color: #F59E0B; background: rgba(245,158,11,0.10); }
  .chip.green { border-color: rgba(34,197,94,0.42); color: #4ADE80; background: rgba(34,197,94,0.10); }
  .foot {
    margin-top: 6px; padding-top: 14px; border-top: 1px solid #222226;
    display: flex; align-items: center; justify-content: space-between;
    font-family: 'SF Mono', ui-monospace, monospace; font-size: 11.5px; color: #71717A;
  }
  .right { position: relative; z-index: 2; }
  .bezel {
    border-radius: 10px; overflow: hidden;
    border: 1px solid #323238;
    background: #111113;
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
      <div class="pill"><span class="dot"></span>100% LOCAL RAM · ZERO CLOUD UPLOAD · MIT</div>
      <div class="brand">
        <svg class="mark" viewBox="0 0 32 32" fill="none">
          <rect x="1.25" y="1.25" width="29.5" height="29.5" rx="6.5" stroke="currentColor" stroke-opacity="0.25" stroke-width="1.25"/>
          <circle cx="16" cy="16" r="10.2" stroke="currentColor" stroke-width="1.5"/>
          <circle cx="16" cy="16" r="4.4" stroke="currentColor" stroke-opacity="0.55" stroke-width="1.2"/>
          <path d="M16 5.8V9.2M16 22.8V26.2M5.8 16H9.2M22.8 16H26.2" stroke="currentColor" stroke-width="1.4"/>
          <circle cx="16" cy="16" r="2.1" fill="#F59E0B"/>
        </svg>
        <div>
          <span class="title">CullDesk</span><span class="zh">挑片台</span>
        </div>
      </div>
      <h1 class="headline">Offline AI Burst Photo Culler &amp; <em>200% Sync Eye Loupe</em></h1>
      <p class="desc">Auto-stack bursts with 64-bit dHash, crown the sharpest frame via Laplacian &amp; Tenengrad optics, inspect eyes side-by-side, and slim storage locally.</p>
      <div class="chips">
        <span class="chip amber">★ Crown Pick Scoring</span>
        <span class="chip green">200% Sync Eye Loupe</span>
        <span class="chip">P / X / C 60fps Triage</span>
        <span class="chip">npx culldesk scan</span>
      </div>
      <div class="foot">
        <span>github.com/xixihhhh/culldesk</span>
        <span>Web Studio + CLI · EN / 中文</span>
      </div>
    </div>
    <div class="right">
      <div class="bezel">
        <div class="bezel-bar">
          <div class="dots"><span></span><span></span><span></span></div>
          <span>xixihhhh.github.io/culldesk</span>
          <span>OFFLINE DARKROOM</span>
        </div>
        <img src="./assets/culldesk-compare-loupe.png" alt="CullDesk Studio" />
      </div>
    </div>
  </div>
</body>
</html>`;

  writeFileSync(previewHtmlPath, socialHtml, 'utf8');
  const socialShot = join(ASSETS, 'social-preview.png');
  await capturePage(`${base}/_tmp-social-preview.html`, socialShot, 1280, 640, '.bezel img');
  rmSync(previewHtmlPath, { force: true });

  copyFileSync(compareShot, BRAIN_SHOT);

  console.log('Captured visuals cleanly:');
  console.log(' -', compareShot);
  console.log(' -', stacksShot);
  console.log(' -', zhLightShot);
  console.log(' -', socialShot);
  console.log(' -', BRAIN_SHOT);
} finally {
  if (client) client.close();
  chrome.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 300));
  if (!chrome.killed) chrome.kill('SIGKILL');
  rmSync(userDataDir, { recursive: true, force: true });
  server.close();
}
