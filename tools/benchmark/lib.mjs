// Shared code for the benchmark scripts: a fake list of executables, a server
// that serves a www folder with fake API answers, and headless Chrome driven
// through the Chrome DevTools Protocol. Needs Node 22 or later (for the
// built-in WebSocket) and Chrome or Edge; nothing to install.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

// Command-line options shared by the scripts:
//   --www <dir>   serve this www folder with the fake list (default: src/go/www)
//   --url <url>   use a running dashboard instead, with a real scan
//   --items <n>   the fake list's length (default: 271962, a full Windows scan)
export function options(extra = {}) {
  const { values } = parseArgs({
    options: {
      www: { type: 'string', default: path.join(repoRoot, 'src', 'go', 'www') },
      url: { type: 'string' },
      items: { type: 'string', default: '271962' },
      ...extra,
    },
  });
  return { ...values, items: Number(values.items) };
}

// A fake /api/executables list. It is the same on every run (a fixed seed),
// and shaped like a real one: many files share a directory (about 9,000
// distinct) or a name (about 70,000 distinct, some differing only in case),
// sizes and times are mostly distinct, and directories are long.
export function fakeExecutables(count) {
  const exts = ['exe', 'dll', 'ps1', 'msi', 'bin', 'sys', 'bat'];
  const categories = ['Executable', 'Library', 'Script', 'Installer', 'Other'];
  let seed = 1;
  const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const items = [];
  for (let i = 0; i < count; i++) {
    const d = Math.floor(random() * 30000);
    items.push({
      Name: `${i % 3 ? 'file' : 'File'}${Math.floor(random() * 120000)}.${exts[i % 7]}`,
      Directory: `C:\\Program Files\\Vendor${d % 300}\\Product${d}\\sub\\folder with a fairly long name ${d % 17}`,
      Size: Math.floor(random() * 5e7),
      Modified: new Date(Date.UTC(2020, 0, 1) + Math.floor(random() * 1.5e11)).toISOString().replace(/\.\d+Z$/, '+00:00'),
      Category: categories[i % 5],
    });
  }
  return { computerName: 'BENCH', generatedAt: '2026-01-01T10:00:00+00:00', categories, items };
}

// Serve wwwDir, with fake answers for the API. Returns the server's URL.
export async function startServer(wwwDir, itemCount) {
  const executables = JSON.stringify(fakeExecutables(itemCount));
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
  const server = http.createServer((req, res) => {
    const { pathname } = new URL(req.url, 'http://localhost');
    const json = (body) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(typeof body === 'string' ? body : JSON.stringify(body));
    };
    if (pathname === '/api/host') return json({ computerName: 'BENCH', ipAddresses: ['192.0.2.1'] });
    if (pathname === '/api/software') {
      return json({ computerName: 'BENCH', generatedAt: '2026-01-01T10:00:00+00:00', items: [{ Name: 'Example', Version: '1.0' }] });
    }
    if (pathname === '/api/executables') return json(executables);
    const file = path.join(wwwDir, pathname === '/' ? 'index.html' : path.normalize(pathname));
    if (!file.startsWith(path.resolve(wwwDir))) { res.writeHead(404); return res.end(); }
    fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' });
      res.end(data);
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
}

function findChrome() {
  if (process.env.CHROME) return process.env.CHROME;
  const candidates = {
    win32: [
      'C:/Program Files/Google/Chrome/Application/chrome.exe',
      'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
      'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    ],
    darwin: [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    ],
    linux: ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge'],
  }[process.platform] || [];
  const found = candidates.find((file) => fs.existsSync(file));
  if (!found) throw new Error('Chrome or Edge not found; set CHROME to its path');
  return found;
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Start headless Chrome with its own temporary profile, so it never touches
// the browser you use, and connect to its page.
export async function startBrowser({ width = 1280, height = 900 } = {}) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'dashboard-benchmark-'));
  const chrome = spawn(findChrome(), [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
    `--window-size=${width},${height}`, '--no-first-run', 'about:blank',
  ], { stdio: 'ignore' });

  // With port 0, Chrome picks a free port and writes it to DevToolsActivePort
  let port;
  for (let i = 0; i < 100 && !port; i++) {
    await delay(100);
    try { port = fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]; } catch {}
  }
  if (!port) throw new Error('Chrome did not start');
  let target;
  for (let i = 0; i < 50 && !target; i++) {
    try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page'); } catch {}
    if (!target) await delay(100);
  }

  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let lastId = 0;
  const pending = new Map();
  const waiting = []; // [event name, resolve] for once()
  ws.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (pending.has(message.id)) {
      pending.get(message.id)(message);
      pending.delete(message.id);
    }
    for (let i = waiting.length - 1; i >= 0; i--) {
      if (waiting[i][0] === message.method) waiting.splice(i, 1)[0][1](message.params);
    }
  };

  // The next time Chrome sends this event
  const once = (method) => new Promise((resolve) => waiting.push([method, resolve]));

  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++lastId;
    pending.set(id, (message) => (message.error ? reject(new Error(message.error.message)) : resolve(message.result)));
    ws.send(JSON.stringify({ id, method, params }));
  });

  // Run an expression in the page and return its value (awaiting a promise)
  const evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    }
    return result.result.value;
  };

  const close = async () => {
    ws.close();
    chrome.kill();
    await new Promise((resolve) => (chrome.exitCode !== null ? resolve() : chrome.once('exit', resolve)));
    for (let i = 0; i < 10; i++) {
      try { fs.rmSync(profile, { recursive: true, force: true }); break; } catch { await delay(200); }
    }
  };

  // Open a URL and wait until it has loaded. Evaluating before then can run
  // in the page being replaced, and never return.
  const open = async (url) => {
    const loaded = once('Page.loadEventFired');
    await send('Page.navigate', { url });
    await loaded;
  };

  await send('Page.enable');
  return { send, evaluate, open, close };
}

// The dashboard to test: the URL given, or a fake server for the www folder
export async function startDashboard(opts) {
  if (opts.url) return { url: opts.url.replace(/\/$/, ''), close() {} };
  return startServer(path.resolve(opts.www), opts.items);
}

// Open the Executables tab, tick All, press Scan and wait until the list is
// shown. Returns the time from pressing Scan, in milliseconds.
export async function openAndScan(browser, url) {
  await browser.open(`${url}/#executables`);
  return browser.evaluate(`(async () => {
    const all = document.getElementById('executables-all');
    all.checked = true;
    all.dispatchEvent(new Event('change'));
    const started = performance.now();
    document.getElementById('executables-scan').click();
    const count = document.getElementById('executables-count');
    const status = document.getElementById('executables-status');
    while (!count.textContent) {
      if (status.classList.contains('error')) throw new Error(status.textContent);
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    await ${nextFrame};
    return Math.round(performance.now() - started);
  })()`);
}

// In the page: a promise that resolves once the browser has drawn a frame
export const nextFrame = 'new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)))';

// In the page: run some statements, wait for the next frame, and return the
// time taken, in milliseconds
export const timed = (browser, statements) => browser.evaluate(`(async () => {
  const started = performance.now();
  ${statements};
  await ${nextFrame};
  return Math.round(performance.now() - started);
})()`);
