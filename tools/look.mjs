// GL=gl on a Linux machine draws with its real graphics card instead of in software.
// Drive a hidden Chrome against a server: node tools/look.mjs <port> <script.js> ; the script gets {ev, shot, wait}
import { spawn } from 'node:child_process'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const DP = Number(process.env.DEBUG_PORT || 0), [port, script] = process.argv.slice(2), prof = fs.mkdtempSync(path.join(os.tmpdir(), 'look-')), soft = process.platform === 'linux', c = spawn(soft ? process.env.CHROME || '/usr/bin/chromium' : '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', ...(soft ? ['--use-gl=angle', '--use-angle='+(process.env.GL || 'swiftshader'), '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-sandbox'] : ['--use-angle=metal', '--enable-gpu']), '--no-first-run', '--mute-audio', '--window-size='+(process.env.SIZE || '1280,760'), '--force-device-scale-factor='+(process.env.DPR || 1), '--remote-debugging-port='+DP, '--user-data-dir='+prof, 'about:blank'], { stdio: 'ignore' });
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const strict = process.env.STRICT_BROWSER === '1', errs = [], pend = new Map();
let ws, closed = false, n = 0, launchError;
const exited = new Promise(resolve => c.once('close', resolve));
c.once('error', e => { launchError = e; });
function disconnect() {
  closed = true;
  for (const { reject } of pend.values()) reject(new Error('Browser disconnected'));
  pend.clear();
}
let cleanup;
function stop() {
  return cleanup ??= (async () => {
    disconnect();
    ws?.close();
    if (c.pid && c.exitCode == null && !c.signalCode) {
      c.kill();
      await Promise.race([exited, wait(1500)]);
      if (c.exitCode == null && !c.signalCode) c.kill('SIGKILL');
    }
    await exited;
    fs.rmSync(prof, { recursive: true, force: true, maxRetries: 3 });
  })();
}
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => { stop().finally(() => process.exit(1)); });
}
try {
  let tab;
  for (let i = 0; i < 300 && !tab; i++) {
    await wait(200);
    if (launchError) throw launchError;
    if (c.exitCode != null || c.signalCode) throw new Error('Chrome exited during startup');
    try {
      const dp = DP || fs.readFileSync(path.join(prof, 'DevToolsActivePort'), 'utf8').split('\n')[0];
      const response = await fetch('http://127.0.0.1:'+dp+'/json', {signal: AbortSignal.timeout(2000)});
      tab = (await response.json()).find(t => t.type === 'page');
    } catch { /* Chrome is still starting. */ }
  }
  if (!tab) throw new Error('Chrome did not open a page');
  ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = ws.onclose = () => reject(new Error('Chrome connection failed'));
  });
  ws.onclose = ws.onerror = disconnect;
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.id) {
      const pending = pend.get(m.id);
      pend.delete(m.id);
      if (m.error && strict) pending?.reject(new Error(m.error.message));
      else pending?.resolve(m);
    } else if (m.method === 'Runtime.exceptionThrown') {
      errs.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    } else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
      errs.push(m.params.args.map(a => a.value || a.description).join(' '));
    }
  };
  const send = (method, params = {}) => {
    if (closed) return Promise.reject(new Error('Browser disconnected'));
    const id = ++n;
    let timer;
    return new Promise((resolve, reject) => {
      pend.set(id, { resolve, reject });
      if (strict) timer = setTimeout(() => reject(new Error(method+' stalled for 180 seconds')), 180000);
      ws.send(JSON.stringify({ id, method, params }));
    }).finally(() => {
      clearTimeout(timer);
      pend.delete(id);
    });
  };
  await send('Runtime.enable');
  await send('Page.enable');
  const nav = await send('Page.navigate', {url: /^http/.test(port) ? port : 'http://localhost:'+port+'/'+(process.env.HASH || '#shaders')});
  if (strict && nav.result?.errorText) throw new Error(nav.result.errorText);
  if (process.env.SLOW) await send('Emulation.setCPUThrottlingRate', {rate: +process.env.SLOW});
  await wait(1500);
  const ev = async s => {
    const r = await send('Runtime.evaluate', {expression: '(async()=>{'+s+'})()', awaitPromise: true, returnByValue: true});
    if (!r.result) { errs.push(JSON.stringify(r.error)); return null; }
    const error = r.result.exceptionDetails;
    if (error) errs.push(error.exception?.description || error.text);
    return r.result.result?.value;
  };
  // All three dungeon levels share the renderer's lighting vector.
  let lighting;
  const lit = async value => {
    if (!Number.isFinite(value)) throw new Error('Invalid lighting value');
    const ok = await ev(`const d = window.__dd.U.uDark.value;
      d.set(${value}, ${value}, ${value});
      return d.x === ${value} && d.y === ${value} && d.z === ${value}`);
    if (!ok) throw new Error('Could not set dungeon lighting');
    lighting = value;
  };
  const shot = async file => {
    if (lighting !== undefined && !await ev(`const d = window.__dd.U.uDark.value;
      return d.x === ${lighting} && d.y === ${lighting} && d.z === ${lighting}`)) {
      throw new Error('Dungeon lighting changed before capture');
    }
    const r = await send('Page.captureScreenshot', {format:'jpeg', quality:82});
    fs.writeFileSync(file, Buffer.from(r.result.data, 'base64'));
  };
  await (await import(path.resolve(script))).default({ev, shot, wait, send, lit});
  if (strict && closed) throw new Error('Browser disconnected');
} finally {
  if (errs.length) {
    console.error('ERRORS', [...new Set(errs)].slice(0, 6).join('\n'));
    if (strict) process.exitCode = 1;
  }
  await stop();
}
