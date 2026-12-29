// Run from the repo with the locked, offline 3d-ui dependency installed.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as module from 'node:module';
import { hud as bh } from '../public/blood-hud.js';
import { FocusGuard } from '../public/focus-guard.js';

const three = new URL('../public/three.module.js', import.meta.url).href;
if (module.registerHooks) {
  module.registerHooks({ resolve(s, c, next) {
    return s === 'three' ? { url: three, shortCircuit: true } : next(s, c);
  } });
} else {
  module.register('data:text/javascript,' + encodeURIComponent(
    `export function resolve(s, c, next) {return s === 'three' ? {url:${JSON.stringify(three)}, shortCircuit:true} : next(s,c)}`));
}
const { PauseController, PauseConsole } = await import('../public/menu.js');
const { createCrispHudLayer, pingIcon } = await import('../public/crisp-ui-overlay.js');
const { Wrist, projectRadarPoint } = await import('../public/wrist.js');

const bytes = await readFile(new URL('../public/dungeon-hud-blood.wasm', import.meta.url));
const wasm = new WebAssembly.Module(bytes);
assert.deepEqual(WebAssembly.Module.imports(wasm), []);
assert.equal(bh.bh_abi_version(), 0x10000);

// Inspect actual function types, including parameters unused by an export.
// With zero imports the function and export indices have the same origin.
let cursor = 8;
function uleb() {
  let n = 0, shift = 0, b;
  do {
    b = bytes[cursor++];
    n |= (b & 127) << shift;
    shift += 7;
  } while (b & 128);
  return n;
}
const vec = read => Array.from({ length: uleb() }, read);
const byte = () => bytes[cursor++];
let types, functions, exports;
while (cursor < bytes.length) {
  const section = byte(), length = uleb(), end = cursor + length;
  if (section === 1) types = vec(() => {
    assert.equal(byte(), 0x60);
    return { params: vec(byte), results: vec(byte) };
  });
  if (section === 3) functions = vec(uleb);
  if (section === 7) exports = vec(() => {
    const n = uleb(), name = bytes.toString('utf8', cursor, cursor + n);
    cursor += n;
    return { name, kind: byte(), index: uleb() };
  });
  cursor = end;
}
const runtime = new Set(['__wasm_call_ctors', 'blood_alloc', 'blood_free', '__blood_last_trap_ptr']);
const api = exports.filter(e => e.kind === 0 && e.name.startsWith('bh_'));
for (const { name, index } of exports.filter(e => e.kind === 0)) {
  const { params, results } = types[functions[index]];
  assert.ok([...params, ...results].every(t => t === 0x7f || t === 0x7c), name);
  // Runtime functions also have to pass the ABI check. Never fuzz the allocator.
  if (runtime.has(name)) continue;
  assert.match(name, /^bh_/);
  assert.equal(results.length, 1, name);
  for (const x of [NaN, Infinity, -Infinity, -2147483648, 2147483647, 0, 1, Number.MAX_VALUE]) {
    const result = bh[name](...params.map(() => x));
    assert.ok(Number.isFinite(result), name + ' returned ' + result);
  }
}
console.log('PASS', api.length, 'scalar Wasm exports, zero imports, finite boundary results');

// Explore every combination of pause bits and input source flags.
for (let s = 0; s < 64; s++) {
  for (let flags = 0; flags < 16; flags++) {
    const playing = flags & 1, touch = (flags >> 1) & 1, locked = (flags >> 2) & 1, modal = flags >> 3;
    const allowed = bh.bh_fire_allowed(s, 100, 100, playing, touch, locked, modal);
    const safe = playing && !modal && !(s & 13) && (touch || (!(s & 2) && (locked || (s & 32))));
    assert.equal(allowed, Number(!!safe));
    assert.equal(bh.bh_fire_allowed(s, 99, 100, playing, touch, locked, modal), 0);
    for (const event of [1, 6, 7]) {
      const t = bh.bh_pause_transition(s, event, playing, touch, modal);
      assert.equal(bh.bh_fire_allowed(t, 1000, 0, playing, touch, locked, modal), 0);
    }
  }
}

const backdrop = { hidden: true };
const controller = new PauseController({ backdrop, guardMs: 300 });
const guard = new FocusGuard({ pauseCtrl: controller });
const sync = value => {
  assert.equal(controller.isPaused(), value);
  assert.equal(controller.paused, value);
  assert.equal(guard.paused, value);
  assert.equal(backdrop.hidden, !value);
};
guard.enterGame({ now: 0 });
guard.onPointerLockChange({ now: 1, locked: true });
guard.onMouseUp();
sync(false);
assert.equal(guard.onPointerLockChange({ now: 500, locked: false }), 'paused');
sync(true);
assert.equal(controller.onEscape({ now: 515, inGame: true }), 'deduped-pause');
sync(true);
assert.equal(controller.onEscape({ now: 700, inGame: true }), 'resumed');
sync(false);
assert.equal(controller.canFire({ now: 1500 }), false);
guard.onMouseUp({ button: 2 });
assert.equal(controller.canFire({ now: 1500 }), false);
guard.onMouseUp();
guard.onPointerLockChange({ now: 1510, locked: true });
assert.equal(guard.canFire({ now: 1809 }), false);
assert.equal(guard.canFire({ now: 1810 }), true);
guard.onVisibilityChange({ hidden: true, now: 2000 });
guard.onWindowFocus({ now: 2300 });
assert.equal(guard.resume({ now: 2450 }), 'ignored');
sync(true);
guard.onVisibilityChange({ hidden: false, now: 2500 });
assert.doesNotThrow(() => controller.resume(2550, () => { throw Error('unsupported'); }));
sync(false);
assert.equal(controller.canFire({ now: 4000, locked: false }), false);
guard.onMouseUp();
assert.equal(controller.canFire({ now: 4000, locked: false }), true);
controller.open('manual', 4100);
backdrop.hidden = true;
sync(true);
controller.reset();
sync(false);
let rejectLock;
controller.resume(4200, () => new Promise((resolve, reject) => { rejectLock = reject; }));
controller.onMouseUp();
rejectLock(Error('denied'));
await Promise.resolve();
assert.equal(controller.canFire({ now: 4600, locked: false }), true);
controller.resume(4700, () => new Promise((resolve, reject) => { rejectLock = reject; }));
controller.onPointerLockChange({ now: 4710, locked: true });
rejectLock(Error('stale'));
await Promise.resolve();
controller.onMouseUp();
assert.equal(controller.canFire({ now: 5100, locked: false }), false);
controller.dispose();
const events = new Map();
const win = {
  addEventListener(name, fn) { events.set(name, fn); },
  removeEventListener(name, fn) { if (events.get(name) === fn) events.delete(name); },
};
let notify;
const classes = new Set();
const menuNode = { hidden: true, classList: { contains: k => classes.has(k), add: k => classes.add(k) } };
const doc = { querySelector: id => id === '#menu' ? menuNode : backdrop };
globalThis.MutationObserver = class {
  constructor(callback) { notify = callback; }
  observe() {}
  disconnect() {}
};
const pc = new PauseController({ window: win, document: doc, backdrop });
delete globalThis.MutationObserver;
pc.open('manual', 0);
events.get('mousedown')({ buttons: 1 });
pc.resume(100);
events.get('mouseup')({ button: 2, buttons: 1 });
pc.onMouseUp();
assert.equal(pc.canFire({ now: 500 }), false);
events.get('pointerup')({ button: 0, buttons: 0 });
assert.equal(pc.canFire({ now: 500 }), true);
pc.onVisibilityHidden({ now: 510, inGame: true });
menuNode.hidden = false;
classes.add('pbr-active');
notify();
assert.equal(pc.resume(600), false);
classes.clear();
backdrop.hidden = menuNode.hidden = true;
notify();
assert.equal(menuNode.hidden, false);
assert.equal(backdrop.hidden, false);
assert.ok(classes.has('pbr-active'));
pc.restoreVisibility(800);
events.get('pointerdown')({ buttons: 1 });
assert.equal(pc.resume(850), true);
const held = { cd: 0 };
for (let time = 850; time < 3050; time += 100) {
  pc.guardWeapon(held, time);
  held.cd -= .1;
  assert.ok(held.cd > 0, 'pad / auto-fire while resume is held');
}
events.get('pointerup')({ button: 0, buttons: 0 });
pc.guardWeapon(held, 3050);
assert.ok(held.cd <= .1);
events.get('pointerdown')({ pointerType: 'mouse', buttons: 1 });
pc.onBlur({ now: 3100, inGame: true });
assert.equal(pc.primaryDown, false);
pc.restoreFocus(3200);
assert.equal(pc.resume(3300), true);
const padAfterBlur = { cd: 0 };
pc.guardWeapon(padAfterBlur, 3301);
assert.ok(padAfterBlur.cd > 0, 'resume still guards against accidental fire');
padAfterBlur.cd = 0;
pc.guardWeapon(padAfterBlur, 4300);
assert.equal(padAfterBlur.cd, 0, 'missing mouseup must not block a gamepad');
pc.dispose();
assert.equal(events.size, 0);
const pad = { cd: -1 }, auto = { cd: 0, rel: 1.5 }, busy = { cd: .82 };
globalThis.__dd = { pause: controller, locals: [pad, auto, busy] };
try {
  controller.open('manual', 6000);
  controller.resume(6500);
  for (const player of [pad, auto]) {
    assert.equal(player.cd, .4);
    // The first game tick may include up to 100 ms before the gesture.
    for (let ms = 0; ms < 300; ms++) assert.ok(player.cd - .1 - ms / 1000 > 0);
    player.cd -= .1;
  }
  controller.restoreFocus(6600);
  assert.equal(pad.cd, .4);
  assert.equal(auto.cd, .4);
  assert.equal(auto.rel, 1.5);
  assert.equal(busy.cd, .82);
} finally {
  delete globalThis.__dd;
}
console.log('PASS 1,024 fire states and shared pause/backdrop, Esc, lock, focus and mouse-release sequences');

for (let bits = 0; bits < 128; bits++) {
  const first = [1, 2, 4, 8, 16, 32, 64].findIndex(bit => bits & bit);
  assert.equal(bh.bh_select_prompt(bits), first + 1);
}
assert.equal(bh.bh_compass_dist_m(3, 4, 12), 13);
assert.equal(bh.bh_compass_vert_arrow(1.8), 0);
assert.equal(bh.bh_compass_vert_arrow(-2), -1);
assert.ok(Math.abs(bh.bh_compass_screen_x(7, 0, Math.PI / 2, 800) - 400) < 1e-6);
assert.ok(bh.bh_compass_screen_x(-7, 0, 0, 800) > 400);
assert.deepEqual(projectRadarPoint(0, 0, 0, -20, 0, 10, 25).map(x => x || 0), [25, 0, 1, 20]);
assert.deepEqual([0, 120, 240, 1800, 2100, 2400].map(t => bh.bh_banner_alpha(t)), [0, .5, 1, 1, .5, 0]);
assert.equal(bh.bh_reload_arc_rad(2), 2 * Math.PI);
assert.equal(bh.bh_reload_arc_rad(-1), 0);
assert.equal(bh.bh_hud_dpr(4, 1), 1.5);
assert.equal(bh.bh_hud_dpr(4, 0), 2);
assert.equal(bh.bh_ammo_pip_state(1, 2, 8), 2);
assert.equal(bh.bh_ammo_pip_state(2, 2, 8), 0);
assert.equal(new Set(['look', 'loot', 'danger', 'rally'].map(pingIcon)).size, 4);
console.log('PASS all 128 prompt masks, heading, distance, vertical projection, reload and discovery curves');

const texts = [], rects = [], arcs = [];
const pen = {
  save() {}, restore() {}, clearRect() {}, setTransform() {}, beginPath() {}, stroke() {},
  moveTo() {}, lineTo() {}, closePath() {}, fill() {}, strokeRect() {}, setLineDash() {},
  measureText(t) { return { width: t.length * 6 }; }, strokeText() {},
  fillText(t) { texts.push(t); }, fillRect(...p) { rects.push(p); }, arc(...p) { arcs.push(p); },
};
const canvas = { style: {}, getContext: () => pen };
const layer = createCrispHudLayer({ canvas, width: 800, height: 480, deviceDpr: 1.5 });
const sample = { mag: 6, magSize: 8, chamber: 'WELL', discoveryAt: 0, prompts: 10,
  pos: [0, 0, 0], yaw: 0, pings: [{ kind: 'look', pos: [0, 3, 4] }] };
assert.equal(layer.render(sample, 500), true);
assert.equal(canvas.width, 1200);
assert.equal(canvas.height, 720);
assert.equal(rects.length, 8);
assert.ok(rects.flat().every(v => Math.abs(v * 1.5 - Math.round(v * 1.5)) < 1e-8));
assert.ok(texts.includes('CLOSE GATE') && texts.includes('WELL') && texts.some(t => t.includes('5m ▲')));
assert.equal(layer.render(sample, 900), false);
sample.pings[0].pos[0] = 4;
assert.equal(layer.render(sample, 950), true);
sample.reloading = true;
sample.reloadProgress = .5;
assert.equal(layer.render(sample, 1000), true);
assert.equal(arcs.at(-1)[4] - arcs.at(-1)[3], Math.PI);
layer.invalidate();
assert.equal(layer.render(sample, 1000), true);
assert.equal(layer.render(sample, 2401), true);
assert.equal(layer.render(sample, 2450), false);
assert.equal(layer.render({ ...sample, prompt: '[E] open it' }, 2500), true);
assert.ok(texts.includes('[E] open it'));
layer.dispose();
assert.equal(layer.render(sample, 3000), false);
console.log('PASS native DPR, snapped pips, dirty redraw, in-place waypoint updates and disposal');

const qualities = [], tails = [], spaces = [], mixes = [];
const menu = new PauseConsole(null, { space: v => spaces.push(v), setMix: v => mixes.push(v) }, {
  onGraphicsQuality: q => qualities.push(q), onReverbTail: t => tails.push(t),
});
function find(node, key) {
  if (node?.key === key) return node;
  for (const child of node?.kids ?? []) {
    const found = find(child, key);
    if (found) return found;
  }
}
menu.show();
for (let i = 0; i < 4; i++) find(menu.lastTree, 'graphicsQuality').p.onPress();
for (let i = 0; i < 3; i++) find(menu.lastTree, 'reverbTail').p.onPress();
assert.deepEqual(qualities, ['Crisp Pixel', 'High', '2019 iPad Lite', 'Auto']);
assert.deepEqual(tails, ['Cathedral', 'Dry', 'Natural']);
assert.deepEqual(spaces, [90, null, null]);
assert.deepEqual(mixes, [{ reverb: 1 }, { reverb: 0 }, { reverb: 1 }]);
const wrist = new Wrist(null, null, false);
wrist.on = 1;
wrist.scr.current = { paint() { wrist.draw(pen, 292, 124); } };
wrist.update(.016, 480, { show: true, explorationPct: 45, paActive: true });
assert.ok(texts.includes('45% EXPLORED') && texts.includes('◖ PA'));
assert.ok(wrist.getRadarStats().paPulse > 0);
const other = new Wrist(null, null, false);
let reads = 0;
globalThis.__dd = { locals: [{ wr: wrist, body: {} }, { wr: other, body: {} }] };
globalThis.__ddWave4 = { getHudState() { reads++; return { prompts: 1, explorationPct: 22 }; } };
try {
  wrist.setRadarState({ now: 1000 });
  other.setRadarState({ now: 1000 });
  assert.equal(wrist.bridgeHud.prompts, 1);
  assert.equal(other.bridgeHud, null);
  wrist.update(.016, 1000, { show: false });
  wrist.update(.016, 1016, { show: false });
  assert.equal(reads, 1);
} finally {
  delete globalThis.__dd;
  delete globalThis.__ddWave4;
}
console.log('PASS 3D-UI preset keys, reverb routing, wrist exploration and PA');
