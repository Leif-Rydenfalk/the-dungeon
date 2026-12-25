// 3d-ui/page: an ordinary web page wearing solid parts. The page keeps its own elements, words, focus and clicks; every marked element gets a
// real body behind it, and both are seen by the same eye, so words stay sharp and stay on their keys when a device turns.
//   <section data-device="slab"> <button data-part="cap" data-col="or">Send</button> <div data-part="well">...</div> </section>
//   const page = dress(document.body)      // page.off() takes it all away; the class "solid" on the root says it is on
// Without WebGL 2, or on a machine too slow to draw it, the page looks the way its own style sheet says. page.keep = true draws it anyway.
import * as THREE from 'three';
import { Panel } from './panel.js';
import { LAY } from './stage.js';
import { h, Dev, Box, Cap, Jewel, Knob, Dial, Grille, Counter, define, mount } from './view.js';
import { COL } from './skin.js';
import { Geo, C, TAU } from './geo.js';
const paper = [0.80, 0.80, 0.77], TONE = { paper, night: [0.012, 0.013, 0.016], shell: [0.86, 0.87, 0.88], mist: [0.62, 0.64, 0.66] };
// light aluminium, for pages that are read by day
const SKIN = { slab: { face: [0.93, 0.93, 0.925], rough: 0.42, metal: 0, base: [0.74, 0.75, 0.755], edge: 5, ink: '#1b1d22', trim: [0.6, 0.62, 0.66], grip: false, key: 'white', wear: 0 } }, socket = [0.5, 0.51, 0.52];
const tone = c => TONE[c] || COL[c] || c;
export const Well = define('well', { size: p => [p.w, p.h], build: (d, p, x, y) => ({ mesh: d.well(x, y, p.w, p.h, p.r, p.deep, p.col) }) });
// a clock with three hands in a steel ring; value is seconds since midnight
export const Clock = define('clock', { size: p => [p.w, p.h], update: (q, p) => q.set(p.value), live: ['value'], build: (d, p, x, y) => {
  const r = Math.min(p.w, p.h) / 2 - 5, X = x + p.w / 2, Y = y + p.h / 2, g = new Geo(); g.mat(tone(p.face || 'shell'), 0.5); g.cyl(X, -Y, 9.6, r, 0.9, 64); for (let i = 0; i < 60; i++) { const a = i / 60 * TAU, big = i % 5 === 0, R = r * (big ? 0.84 : 0.89), l = r * (big ? 0.15 : 0.06); g.mat(i ? COL.dark : C.orange, 0.5); g.box(X + Math.cos(Math.PI / 2 - a) * R, -Y + Math.sin(Math.PI / 2 - a) * R, 10.4, l, big ? 2.4 : 1, 0.7, Math.PI / 2 - a); } g.mat(C.steel, 0.22, 0.95); g.ring(X, -Y, 11, r + 2, 3.4, 72, 10); d.mesh(g);
  const hand = (len, wide, z, col) => { const k = new Geo(); k.mat(col, 0.4, 0.1); k.box(len * 0.36, 0, 0, len, wide, 1.4, 0, 0.4); const m = d.mesh(k, d.P.clean, z); m.position.x = X; m.position.y = -Y; return m; }, H = [hand(r * 0.62, 4.6, 12.4, COL.dark), hand(r * 0.92, 3.2, 14.4, COL.dark), hand(r * 1.0, 1.3, 16.4, C.orange)]; const hub = new Geo(); hub.mat(C.steel, 0.25, 0.9); hub.cyl(X, -Y, 12, 4.4, 7, 20, 1); d.mesh(hub);
  const q = { set(v) { if (v === q.v) return; q.v = v; [43200, 3600, 60].forEach((n, i) => { H[i].rotation.z = Math.PI / 2 - v / n * TAU; }); d.P.wake(2); } }; q.set(p.value || 0); return q; } });
const num = (v, d) => v === undefined || v === '' ? d : +v;
// one element -> one part. Add your own here: PARTS.name = (element, box) => a tree
export const PARTS = {
  cap: (e, b) => h(Cap, { ...b, r: num(e.dataset.r, Math.min(9, b.h / 2)), tall: num(e.dataset.tall, 14), in: 2.2, gap: 2, socket, name: '', col: tone(e.dataset.col || 'white'), lamp: null, latch: e.hasAttribute("aria-pressed") || e.dataset.down !== undefined, value: e.getAttribute('aria-pressed') === 'true' || e.dataset.down === '1' ? 1 : 0 }),
  well: (e, b) => h(Well, { ...b, r: num(e.dataset.r, 9), deep: num(e.dataset.deep, 4), col: tone(e.dataset.col || 'paper') }),
  lamp: (e, b) => h(Jewel, { ...b, r: Math.min(b.w, b.h) / 2 - 4, col: e.dataset.col, value: num(e.dataset.value, 1), blink: num(e.dataset.blink, 0) }),
  dial: (e, b) => h(Dial, { ...b, r: Math.min(b.w, b.h) / 2 - 7, value: num(e.dataset.value, 0), name: e.dataset.name }),
  knob: (e, b) => h(Knob, { ...b, r: Math.min(b.w, b.h) / 2 - 8, value: num(e.dataset.value, 0), onChange: v => { e.value = v; e.dispatchEvent(new CustomEvent('turn', { bubbles: true, detail: v })); } }),
  clock: (e, b) => h(Clock, { ...b, value: num(e.dataset.value, 0), face: e.dataset.col }),
  grille: (e, b) => h(Grille, { ...b }),
  counter: (e, b) => h(Counter, { ...b, n: num(e.dataset.n, 3), s: num(e.dataset.size, 24), value: num(e.dataset.value, 0) }),
};
// daylight: a bright room with two soft lamps, for light pages
export function daylight(r) { const s = new THREE.Scene(), add = (k, p, w, t) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, t), new THREE.MeshBasicMaterial({ color: new THREE.Color(k, k, k), side: 2 })); m.position.set(...p); m.lookAt(0, 0, 0); s.add(m); }; s.background = new THREE.Color(0.42, 0.43, 0.45); add(3.4, [-3, 9, 6], 9, 4); add(1.7, [9, 2, 5], 3, 10); add(0.9, [0, 0, 12], 14, 8); add(0.04, [0, -9, 4], 14, 3); add(0.05, [-9, -1, 3], 1.4, 12); const p = new THREE.PMREMGenerator(r), t = p.fromScene(s, 0.03).texture; p.dispose(); return t; }

export function dress(root = document.body, o = {}) {
  const calm = matchMedia('(prefers-reduced-motion:reduce)'), small = o.quality ? o.quality < 1 : matchMedia('(pointer:coarse)').matches || (navigator.hardwareConcurrency || 8) <= 4, cv = document.createElement('canvas'); let r;
  cv.setAttribute('aria-hidden', 'true'); cv.style.cssText = 'position:fixed;left:0;top:0;width:100vw;height:100vh;height:100lvh;pointer-events:none;z-index:0';
  try { r = new THREE.WebGLRenderer({ canvas: cv, antialias: false, alpha: true, premultipliedAlpha: true, powerPreference: 'low-power' }); } catch { return null; }
  root.prepend(cv); r.autoClear = false; r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFShadowMap; const dpr = q => Math.min(q, devicePixelRatio || 1); let level = small ? 1.5 : 2; r.setPixelRatio(dpr(level));
  const time = { value: 0 }, P = new Panel({ env: daylight(r), time, sound: o.sound || null, quality: small ? 0.5 : 1, contact: o.contact ?? 0.5 }); P.lamp.color.set(0xfffbf4); P.lamp.intensity = o.lamp ?? 2.5; P.scene.environmentIntensity = o.room ?? 0.95; P.under.material.opacity = 0.15; P.lamp.shadow.radius = 4; P.scene.traverse(q => { if (q.isHemisphereLight) { q.color.set(0xffffff); q.groundColor.set(0x8a8c90); } });
  const m = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, depthTest: false, blending: THREE.NoBlending, uniforms: { t: { value: P.picture } }, vertexShader: 'out vec2 v; void main(){ v=uv; gl_Position=vec4(position.xy,0.,1.); }', fragmentShader: `in vec2 v; out vec4 o_; uniform sampler2D t; void main(){ vec4 q=texture(t,v); ${LAY} o_=vec4(min(u*step(.001,q.a),vec3(q.a)),q.a); }` }), s = new THREE.Scene(), c = new THREE.Camera(), quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), m); quad.frustumCulled = false; s.add(quad);
  const ids = new WeakMap(); let last = 0, n = 0, tree = null, view = null, off = false, asked = false, busy = false, until = 0; const id = e => { if (!ids.has(e)) ids.set(e, 'e' + n++); return ids.get(e); }, S = { panel: P, renderer: r, devices: new Map(), frames: [] };
  const wake = (ms = 900) => { until = Math.max(until, performance.now() + ms); if (!busy && !off) { busy = true; last = 0; requestAnimationFrame(frame); } };
  const seen = e => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden';
  // read the page as it lies flat, and say it as a tree of devices
  function read() {
    asked = false; if (off) return; const all = [...root.querySelectorAll('[data-device]')].filter(seen); for (const e of all) { e.style.transform = 'none'; e.style.transformStyle = 'preserve-3d'; for (const q of e.querySelectorAll('[data-part=cap]')) q.style.transform = 'none'; } const X = scrollX, Y = scrollY, D = [];
    for (const e of all) { const up = []; const a = e.getBoundingClientRect(); if (a.width < 8 || a.height < 8) continue; const parts = [...e.querySelectorAll('[data-part]')].filter(q => seen(q) && q.closest('[data-device]') === e && PARTS[q.dataset.part]).map(q => { const b = q.getBoundingClientRect(); const t = PARTS[q.dataset.part](q, { x: Math.round(b.left - a.left), y: Math.round(b.top - a.top), w: Math.round(b.width), h: Math.round(b.height) }); t.p.key = t.key = id(q); if (q.dataset.part === 'cap') up.push({ e: q, z: 10 + t.p.tall, x: b.left - a.left + b.width / 2, y: b.top - a.top + b.height / 2 }); for (let u = q.parentElement; u && u !== e; u = u.parentElement) u.style.transformStyle = 'preserve-3d'; return t; }); D.push({ e, up, key: id(e), box: [a.left + X, a.top + Y, Math.round(a.width), Math.round(a.height)], parts }); }
    S.devices = new Map(D.map(d => [d.key, d])); tree = D.map(({ e, key, box: [x, y, w, H], parts }) => h(Dev, { key, skin: SKIN[e.dataset.device || 'slab'] || e.dataset.device, w, h: H, pad: [0, 0, 0, 0], fit: false, from: [0, 0], deep: num(e.dataset.deep, 20), cut: num(e.dataset.r, 16), screws: e.dataset.screws !== undefined, wear: 0, lean: calm.matches || e.dataset.lean === 'none' ? false : 'spring', look: calm.matches ? 0 : num(e.dataset.look, small ? 0 : 0.5), at: () => [x - scrollX, y - scrollY] }, h(Box, {}, parts)));
    const app = () => tree; if (view) view.update(h(app)); else view = mount(P, h(app)); S.list = D; for (const d of P.devs) d.place(); P.wake(4); wake();
  }
  const ask = () => { if (!asked && !off) { asked = true; requestAnimationFrame(read); } };
  // the same turn for the words as for the body: three.js counts y upwards, the page counts it downwards
  // At rest nothing is turned, so words are drawn on whole pixels; a word on a raised part only steps aside to where the eye sees that part
  const M = new THREE.Matrix4(), f = v => v.toFixed(5); function follow() { const w = innerWidth / 2, H = P.h / 2; P.devs.forEach((d, i) => { const D = S.list[i]; if (!D) return; const [x, y] = d.at(), [, , a, b] = D.box, ox = w - x - a / 2, oy = H - y - b / 2, flat = Math.abs(d.pose.quaternion.w) > 0.9999995, m = flat ? null : M.makeRotationFromQuaternion(d.pose.quaternion).elements;
    D.e.style.transform = flat ? 'none' : `translate(${f(ox)}px,${f(oy)}px) perspective(1500px) translate(${f(-ox)}px,${f(-oy)}px) matrix3d(${f(m[0])},${f(-m[1])},${f(m[2])},0,${f(-m[4])},${f(m[5])},${f(-m[6])},0,${f(m[8])},${f(-m[9])},${f(m[10])},0,0,0,0,1)`;
    for (const q of D.up) { const k = q.z / (1500 - q.z); q.e.style.transform = flat ? `translate(${Math.round((x + q.x - w) * k)}px,${Math.round((y + q.y - H) * k)}px)` : `translateZ(${q.z}px)`; } }); }
  function frame(t) {
    if (off) { busy = false; return; } const dt = last ? t - last : 16; last = t; time.value = t / 1000; const drew = P.render(r); if (drew) { follow(); r.setRenderTarget(null); r.clear(); r.render(s, c); S.frames.push(dt); if (S.frames.length > 40) S.frames.shift(); if (!S.keep && S.frames.length === 8 && [...S.frames].sort((a, b) => a - b)[4] > 120) { busy = false; S.off(); return; } if (S.frames.length === 40 && level > 1) { const mid = [...S.frames].sort((a, b) => a - b)[20]; if (mid > 26) { level = Math.max(1, level - 0.5); S.frames.length = 0; P.dpr = dpr(level); size(); } } }
    if (drew || t < until) requestAnimationFrame(frame); else { busy = false; S.frames.length = 0; }
  }
  const size = () => { const w = innerWidth, H = cv.clientHeight || innerHeight; r.setPixelRatio(dpr(level)); r.setSize(w, H, false); P.resize(w, H); ask(); };
  const scroll = () => { for (const d of P.devs) d.place(); P.wake(2); wake(200); }, move = e => { if (e.pointerType === 'mouse' || P.held) { P.move(e.clientX, e.clientY); wake(); } };
  const down = e => { const q = e.target.closest && e.target.closest('[data-part]'), bare = e.target.closest && e.target.closest('[data-device]') && (!q && !e.target.closest('a,button,input,textarea,select,label,dialog,[data-flat]') || e.target.closest('[data-grip]')); if (q && !q.disabled && (q.dataset.part === 'cap' || q.dataset.part === 'knob') || bare) { P.move(e.clientX, e.clientY); P.down(e.clientX, e.clientY, 0); wake(); } }, up = () => { if (P.up()) wake(); };
  const L = [[window, 'resize', size], [window, 'scroll', scroll, { passive: true, capture: true }], [window, 'pointermove', move, { passive: true }], [window, 'pointerdown', down, { passive: true }], [window, 'pointerup', up], [window, 'pointercancel', up], [document, 'visibilitychange', () => document.hidden || (P.wake(2), wake())]]; for (const [t, k, f, q] of L) t.addEventListener(k, f, q); root.addEventListener('load', ask, true);
  const watch = new MutationObserver(L => { if (L.some(q => q.target !== cv && !(q.target.closest && q.target.closest('[data-flat]')))) ask(); }), sizes = new ResizeObserver(ask); watch.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'hidden', 'disabled', 'aria-pressed', 'data-value', 'data-col', 'data-down', 'data-blink', 'open'] }); sizes.observe(root); document.fonts && document.fonts.ready.then(ask);
  cv.addEventListener('webglcontextlost', e => { e.preventDefault(); S.off(); }); root.classList.add('solid'); size(); read();
  S.wake = wake; S.read = ask; S.off = () => { off = true; watch.disconnect(); sizes.disconnect(); for (const [t, k, f, q] of L) t.removeEventListener(k, f, q); if (view) view.unmount(); for (const d of S.list || []) { d.e.style.transform = ''; for (const q of d.up) q.e.style.transform = ''; } root.classList.remove('solid'); cv.remove(); r.dispose(); }; return S;
}
