// 极简 CDP 客户端（只用 Node 24 内置 fetch/WebSocket），给 UI 冒烟用，不引入 Playwright。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/** 依次找 ZF_CHROME、Chrome、Edge、Playwright 缓存里的 Chromium。 */
export function findChrome() {
  const env = process.env.ZF_CHROME;
  if (env && fs.existsSync(env)) return env;
  const candidates = [
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ];
  const pw = path.join(os.homedir(), 'AppData', 'Local', 'ms-playwright');
  try {
    for (const name of fs.readdirSync(pw)) {
      if (!name.startsWith('chromium-')) continue;
      candidates.push(path.join(pw, name, 'chrome-win64', 'chrome.exe'));
      candidates.push(path.join(pw, name, 'chrome-win', 'chrome.exe'));
    }
  } catch {
    /* 没有 Playwright 缓存就算了 */
  }
  return candidates.find((p) => fs.existsSync(p)) || '';
}

export async function launch({ chrome, port = 9360, width = 1440, height = 900 } = {}) {
  const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zf-ui-smoke-'));
  const child = spawn(
    chrome,
    [
      '--headless=new',
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${userDir}`,
      `--window-size=${width},${height}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-networking',
      '--disable-component-update',
      '--disable-sync',
      '--mute-audio',
      '--hide-scrollbars',
      '--force-device-scale-factor=1',
      '--lang=zh-CN',
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] }
  );
  let wsUrl = null;
  let stderr = '';
  child.stderr.on('data', (d) => {
    stderr += String(d);
    const m = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
    if (m) wsUrl = m[1];
  });
  const deadline = Date.now() + 15000;
  while (!wsUrl && Date.now() < deadline) await sleep(100);
  if (!wsUrl) {
    try { child.kill(); } catch {}
    throw new Error('浏览器未启动：' + stderr.slice(-500));
  }

  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', () => reject(new Error('CDP WebSocket 连接失败')), { once: true });
  });

  let nextId = 0;
  const pending = new Map();
  const listeners = new Map();
  ws.addEventListener('message', (ev) => {
    let msg;
    try { msg = JSON.parse(ev.data); } catch { return; }
    if (msg.id) {
      const p = pending.get(msg.id);
      if (!p) return;
      pending.delete(msg.id);
      if (msg.error) p.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
      else p.resolve(msg.result);
    } else if (msg.method) {
      const set = listeners.get(msg.method);
      if (set) for (const fn of set) { try { fn(msg.params || {}, msg.sessionId); } catch {} }
    }
  });

  function send(method, params = {}, sessionId) {
    const id = ++nextId;
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify(payload));
    });
  }
  function on(method, fn) {
    if (!listeners.has(method)) listeners.set(method, new Set());
    listeners.get(method).add(fn);
  }

  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const consoleErrors = [];
  const pageErrors = [];
  await send('Page.enable', {}, sessionId);
  await send('Runtime.enable', {}, sessionId);
  await send('Log.enable', {}, sessionId);
  on('Runtime.consoleAPICalled', (p) => {
    if (p.type !== 'error') return;
    consoleErrors.push((p.args || []).map((a) => a.value ?? a.description ?? a.type).join(' '));
  });
  on('Runtime.exceptionThrown', (p) => {
    const d = p.exceptionDetails || {};
    pageErrors.push((d.exception && (d.exception.description || d.exception.value)) || d.text || 'exception');
  });
  on('Log.entryAdded', (p) => {
    if (p.entry?.level === 'error') consoleErrors.push(p.entry.text);
  });

  const loadWaiters = new Set();
  on('Page.loadEventFired', (p, sid) => {
    if (sid !== sessionId) return;
    for (const fn of loadWaiters) fn();
    loadWaiters.clear();
  });

  async function navigate(url, waitMs = 500) {
    const loaded = new Promise((resolve) => loadWaiters.add(resolve));
    await send('Page.navigate', { url }, sessionId);
    await Promise.race([loaded, sleep(12000)]);
    await sleep(waitMs);
  }
  async function reload(waitMs = 700) {
    const loaded = new Promise((resolve) => loadWaiters.add(resolve));
    await send('Page.reload', {}, sessionId);
    await Promise.race([loaded, sleep(12000)]);
    await sleep(waitMs);
  }
  async function evaluate(expression) {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId);
    if (r.exceptionDetails) {
      throw new Error('evaluate 异常：' + ((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text));
    }
    return r.result ? r.result.value : undefined;
  }
  async function waitFor(expr, timeoutMs = 8000) {
    const end = Date.now() + timeoutMs;
    let last;
    while (Date.now() < end) {
      try {
        last = await evaluate(expr);
        if (last) return last;
      } catch (e) {
        last = e.message;
      }
      await sleep(120);
    }
    throw new Error('waitFor 超时：' + expr + '（最后：' + JSON.stringify(last) + '）');
  }
  async function click(selector) {
    return evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return 'missing'; el.click(); return 'ok'; })()`);
  }
  async function setFiles(selector, files) {
    const { root } = await send('DOM.getDocument', { depth: 1 }, sessionId);
    const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector }, sessionId);
    await send('DOM.setFileInputFiles', { nodeId, files }, sessionId);
  }
  async function setViewport(w, h, { mobile = false } = {}) {
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile }, sessionId);
  }
  // 截图存到指定路径（冒烟排障用）
  async function screenshot(filePath) {
    const { data } = await send('Page.captureScreenshot', { format: 'png' }, sessionId);
    fs.writeFileSync(filePath, Buffer.from(data, 'base64'));
    return filePath;
  }
  async function close() {
    try { await send('Browser.close'); } catch {}
    try { ws.close(); } catch {}
    try { child.kill(); } catch {}
    await sleep(200);
    try { fs.rmSync(userDir, { recursive: true, force: true }); } catch {}
  }

  return { navigate, reload, evaluate, waitFor, click, setFiles, setViewport, screenshot, close, consoleErrors, pageErrors };
}
