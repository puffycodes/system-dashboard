// Headless Chrome, driven through the Chrome DevTools Protocol. Needs Node 22
// or later (for the built-in WebSocket) and Chrome or Edge; nothing to install.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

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
// the browser you use, and connect to its page. Call close() when done: it
// stops Chrome and deletes the profile.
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

  // Send a DevTools Protocol command and return its result
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++lastId;
    pending.set(id, (message) => (message.error ? reject(new Error(message.error.message)) : resolve(message.result)));
    ws.send(JSON.stringify({ id, method, params }));
  });

  // The next time Chrome sends this event
  const once = (method) => new Promise((resolve) => waiting.push([method, resolve]));

  // Run an expression in the page and return its value (awaiting a promise)
  const evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    }
    return result.result.value;
  };

  // Open a URL and wait until it has loaded. Evaluating before then can run
  // in the page being replaced, and never return.
  const open = async (url) => {
    const loaded = once('Page.loadEventFired');
    await send('Page.navigate', { url });
    await loaded;
  };

  const close = async () => {
    ws.close();
    chrome.kill();
    await new Promise((resolve) => (chrome.exitCode !== null ? resolve() : chrome.once('exit', resolve)));
    for (let i = 0; i < 10; i++) {
      try { fs.rmSync(profile, { recursive: true, force: true }); break; } catch { await delay(200); }
    }
  };

  await send('Page.enable');
  return { send, once, evaluate, open, close };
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
