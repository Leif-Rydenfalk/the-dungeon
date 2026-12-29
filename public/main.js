import { pickup } from './loot.js';
import { T, U, PU, LD, setLite, loadSurfaces, NL, blockMesh, rewall, panelMesh, paneMesh, pool, lavaPool, fall, slidePipe, slideWater, obstacle, buildSky, Cubes, Soft, Post, rig, model, entMat, stuffMat, paint, playerRig, mobRig, bossRig, setCreatures, relicMesh, text } from './gfx.js';
import { Vfx } from './vfx.js';
import { Layout, bkey } from './world.js';
import { World, setSlides, slides, newBody, step, frame } from './physics.js';
import { obsAngle, frameSlide } from './slide.js';
import * as snd from './audio.js'; import { probe, march, propagate } from './room-sound/index.js';
import { DUNGEON_PBR_MATERIAL_MAP, resolvePbrMaterial } from 'harmony-audio/pbr-acoustics';
import { Menu, PauseController, PauseConsole, suit } from './menu.js';
import { detectTier } from '3d-ui/tier';
import { Rooms, planBlocks, resolveMemoryTier, unpackBlockBuffer } from './rooms.js';
import { props, byBlock, doorMesh, setDoorVisualState, ladderMesh, openings, casing, chestRig, idolRig, hunterRig, leverRig, speakerMesh, updateSpeakerPulse, crateMesh, pingBeaconMesh, updatePingBeacon } from './things.js';
import { Reports } from './report.js'; import { solid } from './slabs.js';
import { Wrist, surround } from './wrist.js'; import { loadArms, arms, mirror, lightArms, animateReload, updateAmmoLED } from './arms.js';
import { createCrispHudLayer } from './crisp-ui-overlay.js';
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)], touch = matchMedia('(pointer:coarse)').matches || navigator.maxTouchPoints > 1, fl = Math.floor;
const store = { get: (k, d) => { try { return localStorage.getItem('dd.'+k) ?? d; } catch { return d; } }, set: (k, v) => { try { localStorage.setItem('dd.'+k, v); } catch {} } };
const dev = store.get('dev') || Math.random().toString(36).slice(2)+Date.now().toString(36); store.set('dev', dev);
const RATE = [.2,1.15,.085,1.1], SPREAD = [.006,.0015,.03,0], PEL = [1,1,1,1];
// Magazine capacities and reload durations (Pistol has infinite reserve clips; Grenades are finite throws).
const MAG_CAP = [12, 8, 24, 0], RELOAD_TIME = [1.05, 1.45, 1.25, 0];
const WEAPON = ['Pistol','Rifle','Old pistol','Grenades'], LOW_AMMO = [3, 2, 6, 2];
let sens = +store.get('sens', 1), inv = store.get('inv') === '1', track = store.get('track') === '1', auto = store.get('auto', touch || track ? '1' : '0') === '1';
// ------------------------------------------------ renderer
const canvas = $('#c'), ren = new T.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' }); ren.autoClear = false;
canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); try { const again = Date.now()-(+localStorage.gfxLost || 0) < 6e4; localStorage.gfxLost = Date.now(); if (!again) setTimeout(() => location.reload(), 2500); } catch {} }); ren.debug.checkShaderErrors = /shaders/.test(location.hash); ren.outputColorSpace = T.LinearSRGBColorSpace; T.ColorManagement.enabled = false; canvas.tabIndex = 0;
// small graphics chips (2019 iPads, phones, Intel laptops, TVs, Nintendo Switch/Tegra) get the lighter drawing. #lite, #switch and #full decide by hand
const chip = (() => { try { const g = ren.getContext(), x = g.getExtension('WEBGL_debug_renderer_info'); return String(g.getParameter(x ? x.UNMASKED_RENDERER_WEBGL : g.RENDERER)); } catch { return ''; } })(); const tier = detectTier({ renderer: chip }); const lowMemory = navigator.deviceMemory > 0 && navigator.deviceMemory <= 4; const sw = /nintendo/i.test(navigator.userAgent) || /switch/.test(location.hash) || /tegra|nvgpu|nintendo/i.test(chip), compact = tier === 'compact' || sw || /lite/.test(location.hash), weak = compact || tier === 'standard' || (!/full/.test(location.hash) && (lowMemory || touch || /intel|mali|adreno|powervr|videocore|swiftshader|llvmpipe/i.test(chip)));
const appleBase = /apple\s*(gpu|m[1-4]\b)/i.test(chip) && !/\b(pro|max|ultra)\b/i.test(chip) && !(navigator.deviceMemory > 8);
if (weak) setLite(compact);
if (!/full/.test(location.hash) && (weak || appleBase)) LD.NO_SSR = 1;
if (compact) document.documentElement.classList.add('compact');
snd.configure({ compact: compact || (weak && touch) });
const scene = new T.Scene(), water = new T.Scene(), gunScene = new T.Scene(), post = new Post(ren), vfx = new Vfx(scene, water, gunScene, { compact, weak }), TOP = (sw || compact) ? 1 : Math.min(devicePixelRatio, 1.25); // start modest and let a fast machine climb
const budget = p => Math.min(TOP, Math.sqrt(p*1e6/(innerWidth*innerHeight))); let scale = budget(compact ? .30 : weak ? .38 : .65), roof = budget(compact ? .68 : weak ? .92 : 1.15), world, L, sky, cubes, soft, ready = false;
const gunCam = new T.PerspectiveCamera(60, 1, .01, 10); gunCam.rotation.y = Math.PI; for (const s of [scene, water, gunScene]) s.matrixWorldAutoUpdate = false; // settle() in gfx.js does it, only for what moves
const resize = () => { ren.setPixelRatio(scale); ren.setSize(innerWidth, innerHeight, false); post.size(canvas.width, canvas.height); post.css = [innerWidth, innerHeight]; pauseUI?.size(innerWidth, innerHeight); layout(); }; addEventListener('resize', () => {
  roof = budget(compact ? .68 : weak ? .92 : 1.15);
  scale = Math.min(scale, roof);
  resize();
});
// light in the air comes ready-made with every block: sixteen points a floor, blended
let rooms = null, snap = null, reports = null; const zoneOf = y => y > U.uZ.value.x ? 0 : y > U.uZ.value.y ? 1 : 2, gloom = y => y > 100 ? 1 : U.uDark.value.getComponent(zoneOf(y)); const lightAt = (x, y, z, o = [0,0,0]) => { if (y > 141) { o[0] = .30; o[1] = .33; o[2] = .37; return o; } const i = fl(x/12), f = fl((y+2)/12), k = fl(z/12), e = blocks.get(bkey(i,f,k)); if (!e?.probe) { o[0] = o[1] = o[2] = .02; return o; } const q = v => Math.max(0, Math.min(2.999, v)), a = q((x-i*12-1.5)/3), b = q((y-f*12+.6)/3), c = q((z-k*12-1.5)/3), A = fl(a), B = fl(b), C = fl(c), u = a-A, v = b-B, w = c-C, P = e.probe; for (let j = 0; j < 3; j++) { let s = 0; for (let n = 0; n < 8; n++) s += P[(A+(n&1)+4*(C+(n>>1&1)+4*(B+(n>>2))))*3+j]*((n&1) ? u : 1-u)*((n>>1&1) ? w : 1-w)*((n>>2) ? v : 1-v); o[j] = s*1.25/(1+s*.6)+.002; } return o; };
// ------------------------------------------------ the server
const S = { ws: null, w: null, a: null, b: null, tb: 0, pl: new Map(), mo: new Map(), bo: new Map(), dr: new Map(), sh: [], li: [], el: 0, turn: 0, open: {}, veins: {}, taken: new Set(), buf: [], off: undefined }, locals = [];
const clock = now => now+(S.off || 0); // the server's time, in ms, without the jumps of the network
const send = m => { if (S.ws?.readyState === 1) S.ws.send(JSON.stringify(m)); };
const repWait = new Map();
function sendReportWs(blob, id) {
  if (!S.ws || S.ws.readyState !== 1) return Promise.resolve(null);
  return blob.arrayBuffer().then(buf => new Promise(resolve => {
    const timer = setTimeout(() => { repWait.delete(id); resolve(null); }, 12000);
    repWait.set(id, msg => { clearTimeout(timer); repWait.delete(id); resolve(msg); });
    try { S.ws.send(buf); } catch { clearTimeout(timer); repWait.delete(id); resolve(null); }
  }));
}
let hostNightmarePending = (() => {
  try {
    const code = location.pathname.match(/\/(\d{6})\/$/)?.[1] || '';
    const v = sessionStorage.getItem('dd.nightmare');
    if (v === '1:' + code || v === '1') { sessionStorage.removeItem('dd.nightmare'); return true; }
  } catch {}
  return false;
})();
function toggleNightmareOpt() {
  if (typeof S.w?.nightmare === 'boolean') send({ t: 'opt', nightmare: !S.w.nightmare });
  else { hostNightmarePending = !hostNightmarePending; mn?.draw?.(view()); }
}
function connect() { const ws = S.ws = new WebSocket(new URL('ws', location.href).href.replace(/^http/, 'ws')); ws.onopen = () => { told = ''; tell(); if (hostNightmarePending) { hostNightmarePending = false; send({ t: 'opt', nightmare: true }); } for (const l of locals) join(l); reports?.flush(); }; ws.onmessage = e => { const m = JSON.parse(e.data); H1[m.t]?.(m); }; ws.onclose = () => { for (const f of repWait.values()) f(null); repWait.clear(); for (const l of locals) l.pid = 0; setTimeout(connect, 1200); }; }
const join = l => { l.asked = performance.now(); send({ t: 'join', slot: l.slot, key: 'n:'+l.name.toLowerCase(), name: l.name, color: suit(l.name), dev, lvl: l.pickLvl || undefined }); };
const mine = pid => locals.find(l => l.pid === pid), dist = (a, b) => Math.hypot(a[0]-b[0], a[1]-b[1], a[2]-b[2]), vol = p => { let b = 0; for (const l of locals) if (l.body) b = Math.max(b, 1-dist(p, l.body.p)/45); return Math.max(0, b)**1.5; };
const H1 = {
  ping(m) { wave4?.onRemotePing(m); },
  discover(m) { wave4?.onDiscover(m); },
  crateBreak(m) {
    try { wave4?.onCrateBreak(m); }
    finally {
      if (S.w?.crates) S.w.crates = S.w.crates.filter(c => c.id !== m.id);
      removeCrate(m.id);
    }
  },
  w(m) { if (S.w && S.w.seed !== m.seed) { location.reload(); return; } S.w = m; if (ready) applyWorld(m); rooms?.turns(m.tr || []); const mode = $('#nightmare');
    mode.hidden = typeof m.nightmare !== 'boolean';
    mode.textContent = m.nightmare ? 'Nightmare mode · On' : 'Nightmare mode · Off';
    mode.setAttribute('aria-pressed', String(!!m.nightmare));
    $('#pvp').textContent = m.pvp ? 'You can hurt each other' : 'You cannot hurt each other'; $('#turns').textContent = m.turns ? 'One player at a time' : 'Everybody at once'; lobbyChanged(); },
  s(m) { S.tb = performance.now(); { const raw = m.n-S.tb; S.off = S.off === undefined || Math.abs(raw-S.off) > 600 ? raw : S.off+(raw-S.off)*(raw > S.off ? .25 : .02); } S.buf.push(m); while (S.buf.length > 12) S.buf.shift(); S.b = m; S.el = m.el; S.turn = m.turn; m.li.forEach((l, i) => { const q = S.li[i]; if (q) { q.dir = l[1]; q.want = l[0]; } }); S.sh = m.sh.map(s => ({ k: s[1], p: s[2], v: s[3], t: S.tb })); const seen = new Set(); for (const d of m.dr) { seen.add(d[0]); if (!S.dr.has(d[0])) S.dr.set(d[0], { k: d[1], p: d[2], f: d[3], n: d[4], t: S.a ? 0 : 9 }); } for (const k of S.dr.keys()) if (!seen.has(k)) S.dr.delete(k);
    for (const l of locals) if (performance.now()-l.asked > 2500 && S.ws.readyState === 1 && (!l.pid || !m.pl.some(p => p[0] === l.pid))) { l.pid = 0; join(l); } },
  joined(m) { const l = locals.find(l => l.slot === m.slot); if (l) { l.pid = m.pid; l.pickLvl = 0; } },
  joinFull(m) {
    const index = locals.findIndex(l => l.slot === m.slot && !l.pid);
    if (index < 0) return;
    const [l] = locals.splice(index, 1);
    l.el.remove();
    for (const g of l.guns) gunScene.remove(g);
    l.wr.drop(gunScene);
    if (kb === l) { kb = null; document.exitPointerLock?.(); $('#t').hidden = true; }
    if (locals.length) layout();
    else { toHall(); mn.scr = 'title'; }
    const note = document.createElement('div');
    note.setAttribute('role', 'alert');
    note.style.cssText = 'position:fixed;bottom:12vh;left:50%;transform:translateX(-50%);z-index:20;background:#101b1df2;color:white;padding:14px;max-width:90vw;width:max-content;pointer-events:none';
    note.textContent = m.reason === 'roster' ? 'No free save slots. Use your saved name or choose another game.' : 'The dungeon is full. Try again when a player leaves.';
    document.body.append(note);
    setTimeout(() => note.remove(), 6500);
  },
  taken(m) { const l = locals.find(l => l.slot === m.slot); if (l) { l.name = l.name.replace(/ ?\d+$/, '').slice(0, 9)+' '+(2+Math.random()*97|0); join(l); } },
  tp(m) { const l = mine(m.pid) || locals.find(l => !l.pid); if (!l) return; l.body = newBody(m.p); l.yaw = m.yaw; l.pitch = 0; l.dead = 0; l.fade = 1; l.fogL = null; },
  say() {}, lvl(m) { if (mine(m.pid)) snd.sfx('lvl'); }, hurt(m) { const l = mine(m.pid); if (l) { l.red = Math.min(1, l.red+.3+m.n/60); l.shake = Math.min(1, l.shake+m.n/50); snd.sfx('hurt'); l.pad?.vibrationActuator?.playEffect?.('dual-rumble', { duration: 160, strongMagnitude: .7, weakMagnitude: .5 }).catch(() => {}); } },
  die(m) { const l = mine(m.pid), p = S.pl.get(m.pid); if (p) burst([p.p[0], p.p[1]+1, p.p[2]], '#3a0505', 26, 4); if (l) { l.dead = performance.now(); snd.sfx('die'); } }, mdie(m) { burst([m.p[0], m.p[1]+.8, m.p[2]], '#2a0606', m.k === 'b' ? 50 : 26, 5, m.d); burst([m.p[0], m.p[1]+.8, m.p[2]], '#6a6254', 14, 5, m.d); snd.sfx('mdie', 1, m.p); },
  got(m) { const l = mine(m.pid); if (l) { if (m.k === 'u' || m.k === 'j') snd.sfx('ability_unlock', .85); pickup(l, m, performance.now(), snd); } }, fx(m) { if (mine(m.pid)) return; snd.sfx('gun'+m.w, .78, { pos: m.o, maxDist: 56 }); for (const e of m.e || []) { vfx.spawnTracer(m.o[0], m.o[1], m.o[2], e[0], e[1], e[2], 1.15, m.w === 1 ? .85 : .78, .38, m.w === 1 ? .055 : .038, .09); vfx.impact(e, null, 0, false, false); } flash(m.o, [2.1,1.3,.55], 8, .07); },
  boom(m) { burst(m.p, '#3a3632', compact ? 18 : 34, 10); vfx.explosion(m.p, 1.15); flash(m.p, [3.8,1.7,.6], 16, .34); snd.sfx('boom', 1, m.p); quake(m.p, 1.1); }, puff(m) { burst(m.p, '#1c1a18', 7, 3); snd.sfx('puff', .9, m.p); }, slam(m) { burst(m.p, '#4a4642', compact ? 24 : 46, 9); let bs = 1; for (const q of S.bo.values()) if (dist(q.p, m.p) < 26) bs = Math.max(bs, q.size || 1); vfx.bossSlam(m.p, bs); snd.sfx('slam', 1, m.p); quake(m.p, 1.6); }, roar(m) { snd.sfx('roar', 1, { pos: m.p, maxDist: 66 }); quake(m.p, .4); }, growl(m) { snd.sfx('growl', .95, m.p); }, clunk(m) { snd.sfx('clunk', .9, m.p); }, dark() { snd.sfx('dark'); quake(null, .7); }, wake() { snd.sfx('roar', 1); snd.stinger('boss_intro'); }, bdie(m) { for (let i = 0; i < (compact ? 3 : 5); i++) burst([m.p[0]+Math.random()*3-1.5, m.p[1]+1+Math.random()*3, m.p[2]+Math.random()*3-1.5], i%2 ? '#6a6254' : '#2a0606', compact ? 24 : 42, 11); vfx.bossDeath(m.p, 2.5); snd.sfx('boom', 1); quake(null, 1.5); },
  creak(m) { snd.sfx('creak', 1, m.p); }, chest(m) { snd.sfx('chest', 1, m.p); burst([m.p[0], m.p[1]-.3, m.p[2]], '#d7a548', 14, 4); vfx.treasureBurst(m.p); flash([m.p[0], m.p[1], m.p[2]], [2.2,1.4,.5], 6, .5); },
  near(m) { let b = 1e9, L0 = null; for (const l of locals) if (l.cp && !l.dead) { const d = dist(m.p, l.cp); if (d < b) { b = d; L0 = l; } } if (!L0 || b > 66) return; const v = Math.max(0, 1-b/66)**1.5, srcPos = [m.p[0], m.p[1]+1.5, m.p[2]], dx = srcPos[0]-L0.cp[0], dz = srcPos[2]-L0.cp[2], n = Math.hypot(dx, dz) || 1, side = (dx*-Math.cos(L0.yaw)+dz*Math.sin(L0.yaw))/n, way = propagate(blocked, { x: L0.cp[0], y: L0.cp[1], z: L0.cp[2] }, { x: srcPos[0], y: srcPos[1], z: srcPos[2] }, { cell: .5 }), occ = snd.traceOcclusion(L0.cp, srcPos, { submerged: L0.headUnder ? 1 : 0, maxDist: 66, diffractionMin: way.via ? .35 : 0 }); L0.fear = Math.max(L0.fear || 0, Math.max(0, 1-b/38)); const cue = { step: 'hstep', breath: 'hbreath', scream: 'hscream', wake: 'hscream' }[m.k]; if (cue) snd.sfx(cue, v*(m.k === 'scream' ? 1 : .88), { pos: srcPos, pan: side*.85*Math.min(1, n/4), lp: way.lp, maxDist: 66, applyDistanceGain: false, occlusion: occ }); if (m.k === 'scream') quake(m.p, .5); },
  chip(m) { S.veins[m.i] = m.hp; lootT = 0; burst(m.p, L.w.loot[m.i].k === 'e' ? '#0f5a34' : '#a8741c', 10, 4); snd.sfx('chip', .95, m.p); }, report_ack(m) { repWait.get(m.id)?.(m); }, no() { snd.sfx('no'); }, bought() { snd.sfx('buy'); }, reset() { location.reload(); },
  won(m) { snd.sfx('won'); const e = $('#won'); e.textContent = ''; const top = Math.max(1, ...m.ps.map(p => p.gold)); for (const p of m.ps.sort((a, b) => b.gold-a.gold)) { const r = document.createElement('div'), n = document.createElement('span'), b = document.createElement('i'), f = document.createElement('b'); r.className = 'wr'+(p.out ? '' : ' left'); n.textContent = p.name; f.style.width = p.gold/top*100+'%'; b.append(f); r.append(n, b); e.append(r); } setTimeout(() => { e.hidden = false; }, 9000); setTimeout(() => e.hidden = true, 26000); e.onclick = () => e.hidden = true; } };
const doorBounds = new Map(), doorActions = new Set(), doorM = {}, useM = {}, lampM = [], gunM = new Map(), crateM = new Map(), speakerM = [], pingM = new Map();
function removeCrate(id) {
  const mesh = crateM.get(id);
  if (!mesh) return;
  crateM.delete(id);
  const index = statics.findIndex(entry => entry.m === mesh);
  if (index >= 0) statics.splice(index, 1);
  mesh.dispose();
  touched();
}
function syncCrates(list) {
  const intact = new Set();
  for (const c of list || []) {
    if (c.broken) continue;
    intact.add(c.id);
    const old = crateM.get(c.id);
    if (old && old.position.x === c.p[0] && old.position.y === c.p[1] && old.position.z === c.p[2]) continue;
    if (old) removeCrate(c.id);
    crateM.set(c.id, place(crateMesh(c.p, c.id), c.p, .35));
  }
  for (const id of crateM.keys()) if (!intact.has(id)) removeCrate(id);
}
function applyWorld(m) { touched(); lootT = 0; U.uDark.value.set(...[0,1,2].map(i => m.dark[i] ? .016 : 1)); snd.mood.dark = m.dark.some(Boolean) ? 1 : 0; S.got = new Set(m.doors); for (const u of L.w.uses) { const g = useM[u.id]; if (!g) continue; if (u.kind === 'chest') g.userData.want = S.got.has(u.id) ? -1.75 : 0; if (u.kind === 'idol' || u.kind === 'heart') g.userData.gone = S.got.has(u.id); } const snapDoors = !S.doorsSynced; S.doorsSynced = true; for (const d of L.w.doors) { const isOpen = m.doors.includes(d.id); S.open[d.id] = isOpen; const dm = doorM[d.id]; if (dm) { setDoorVisualState(dm, isOpen, !doorActions.has(d.id) && !isOpen); if (snapDoors) dm.position.y = isOpen ? dm.userData.y + dm.userData.h - .08 : dm.userData.y; } } syncCrates(m.crates); S.taken = new Set(m.taken); lampM.forEach((l, i) => { const on = m.lamps[i] || S.open.puzzle; if (l.userData.on !== on) { l.userData.on = on; paint(l.geometry, on ? '#fff2d8' : '#1c1c1c', on ? 1 : 0); } }); if (useM.dark) useM.dark.userData.j.h.rotation.x = m.dark[0] ? 1.9 : 0; for (const [i, o] of gunM) o.userData.gone = S.taken.has(i); }
// ------------------------------------------------ rooms come and go around the players
const blocks = new Map(), statics = [], sides = new Map(); let gen = 0, sent = 0; const blockOf = p => [fl(p[0]/12), fl((p[1]+2)/12), fl(p[2]/12)], bkeyAt = p => bkey(fl(p[0]/12), fl((p[1]+2)/12), fl(p[2]/12)), bkey3 = (x, y, z) => bkey(fl(x/12), fl((y+2)/12), fl(z/12)), NB = [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]], openTo = (b, d) => (sides.get(bkey(...b)) || 0) >> d & 1;
const fru = new T.Frustum(), pm = new T.Matrix4(), bb = new T.Box3();
// spread out from the camera through openings, never turning back, and stop where the picture ends
let stamp = 0; const NONE = new Map(), touched = () => { stamp++; };
const _bfsX = new Int32Array(2048), _bfsY = new Int32Array(2048), _bfsZ = new Int32Array(2048), _bfsD = new Int32Array(2048);
const _NBX = [1, -1, 0, 0, 0, 0], _NBY = [0, 0, 1, -1, 0, 0], _NBZ = [0, 0, 0, 0, 1, -1];
function visibleFrom(p, cam, reach, pad = 0) {
  const out = new Map(), sx = fl(p[0]/12), sy = fl((p[1]+2)/12), sz = fl(p[2]/12), reach2 = (reach/12)*(reach/12);
  if (cam) { cam.updateMatrixWorld(); fru.setFromProjectionMatrix(pm.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse)); }
  _bfsX[0] = sx; _bfsY[0] = sy; _bfsZ[0] = sz; _bfsD[0] = 0;
  let tail = 1;
  out.set(bkey(sx, sy, sz), [sx, sy, sz]);
  for (let h = 0; h < tail && h < 900; h++) {
    const bx = _bfsX[h], by = _bfsY[h], bz = _bfsZ[h], dirs = _bfsD[h];
    const mask = sides.get(bkey(bx, by, bz)) || 0;
    if (!mask) continue;
    for (let d = 0; d < 6; d++) {
      if (!(mask >> d & 1) || (dirs >> (d^1) & 1)) continue;
      const cx = bx + _NBX[d], cy = by + _NBY[d], cz = bz + _NBZ[d];
      const dx = cx - sx, dy = cy - sy, dz = cz - sz;
      if (dx*dx + dy*dy + dz*dz > reach2) continue;
      const k = bkey(cx, cy, cz);
      if (out.has(k)) continue;
      if (cam) { bb.min.set(cx*12-pad, cy*12-2-pad, cz*12-pad); bb.max.set(cx*12+12+pad, cy*12+10+pad, cz*12+12+pad); if (!fru.intersectsBox(bb)) continue; }
      out.set(k, [cx, cy, cz]);
      if (tail < 2048) { _bfsX[tail] = cx; _bfsY[tail] = cy; _bfsZ[tail] = cz; _bfsD[tail] = dirs | (1 << d); tail++; }
    }
  }
  return out;
}
const wide = new T.PerspectiveCamera(74, 1, .06, 900), fw = new T.Vector3(), upv = new T.Vector3();
function seen(f, cam, cp) { const e = cam.matrixWorld.elements; fw.set(e[8], e[9], e[10]); upv.set(e[4], e[5], e[6]); const nL = locals.length, reach = nL >= 3 ? 62 : nL === 2 ? 78 : 96, move2 = nL >= 3 ? 1.2 : .64, dotMin = nL >= 3 ? .991 : .9945, q = f.seen, b = bkeyAt(cp); if (q && q.b === b && q.r === reach && Math.abs(cam.fov-q.fov) < 2 && cam.aspect === q.as && (cp[0]-q.p[0])**2+(cp[1]-q.p[1])**2+(cp[2]-q.p[2])**2 < move2 && fw.dot(q.f) > dotMin && upv.dot(q.u) > dotMin) return q.vis; wide.fov = Math.min(150, cam.fov+15); wide.aspect = cam.aspect; wide.updateProjectionMatrix(); wide.position.copy(cam.position); wide.quaternion.copy(cam.quaternion); const vis = visibleFrom(cp, wide, reach, .9); f.seen = { b, r: reach, fov: cam.fov, as: cam.aspect, p: [cp[0], cp[1], cp[2]], f: fw.clone(), u: upv.clone(), vis }; return vis; }
let strT = 0, strN = 0, close = NONE;
const wantedBlocks = new Map();
function stream(points, now = performance.now(), previews = []) {
  if (now-strT < 110 && points.length === strN) return;
  strT = now; strN = points.length;
  close = points.length ? visibleFrom(points[0][0], null, compact ? 30 : 40) : NONE;
  gen++;
  const limits = rooms?.governor.limits || resolveMemoryTier({ compact, weak });
  planBlocks(wantedBlocks, limits.maxBlocks, sides, points, visibleFrom, previews);
  if (rooms) rooms.wantedBlocks = wantedBlocks;
  for (const [k, b] of wantedBlocks) {
    const e = blocks.get(k);
    if (e) e.at = gen;
    else if (sent < (compact ? 12 : 36)) load(k, b);
  }
  if (gen%(compact ? 6 : 20) === 0 && blocks.size > (compact ? 110 : 420)) {
    for (const [k, e] of blocks) if (gen-e.at > (compact ? 12 : 60) && e.done) {
      rooms?.walls.delete(e);
      for (const m of e.parts) { scene.remove(m); m.geometry.dispose(); }
      blocks.delete(k);
      rooms?.governor.forgetExternal('block:' + k);
    }
  }
}
let asks = [], single = false; function fetchRoom(b) { return new Promise((ok, no) => { asks.push({ b, ok, no }); if (asks.length === 1) queueMicrotask(sendAsks); }); }
async function sendAsks() { const all = asks; asks = []; const one = async q => { try { const r = await fetch('b/'+q.b.join('.')); if (!r.ok) throw r.status; q.ok(await r.arrayBuffer()); } catch (e) { q.no(e); } }; for (let i = 0; i < all.length; i += 6) { const part = all.slice(i, i+6); if (part.length === 1 || single) { part.forEach(one); continue; } (async () => { try { const r = await fetch('bs/'+part.map(q => q.b.join('.')).join(',')); if (!r.ok) { single = true; part.forEach(one); return; } const d = await r.arrayBuffer(), got = new Map(); for (let o = 0; o < d.byteLength;) { const h = new Int32Array(d, o, 4); got.set(h[0]+'.'+h[1]+'.'+h[2], d.slice(o+16, o+16+h[3])); o = o+16+h[3]+3 & ~3; } for (const q of part) { const v = got.get(q.b.join('.')); v ? q.ok(v) : q.no(404); } } catch (e) { part.forEach(q => q.no(e)); } })(); } }
// the light panels of three by three blocks are one thing to draw
const lampsOf = new Map(), lampList = new Map(), lampKey = b => bkey(fl(b[0]/3), b[1], fl(b[2]/3)), fresh = [], panelsIn = new Map(), readyChunks = []; let guest = null;
function commitChunk(item) {
  const { k, b, e, dec } = item;
  if (blocks.get(k) !== e) return;
  if (dec.nv) {
    const raw = { pos: dec.pos, nor: dec.nor, mat: dec.mat, col: dec.col };
    const q = blockMesh(b, dec);
    e.d = raw;
    e.geo = q.geometry;
    e.gpuBytes = dec.gpuBytes;
    q.visible = false;
    e.parts.push(q);
    scene.add(q);
    fresh.push([q, k]);
  }
  e.probe = dec.probe;
  const pl = panelsIn.get(k);
  if (pl && !lampsOf.has(e.c = lampKey(b))) {
    const q = panelMesh(lampList.get(e.c));
    q.visible = false;
    lampsOf.set(e.c, q);
    scene.add(q);
  }
  e.done = 1;
  touched();
  for (let i = 0; i < statics.length; i++) if (statics[i].k === k) relight(statics[i]);
}
function drainReadyChunks(max = 2) {
  let n = 0;
  while (n < max && readyChunks.length) {
    commitChunk(readyChunks.shift());
    n++;
  }
  return n;
}
async function load(k, b) {
  const e = { b, at: gen, parts: [] };
  blocks.set(k, e);
  sent++;
  try {
    const d = await fetchRoom(b);
    if (blocks.get(k) !== e) { sent--; return; }
    const dec = rooms
      ? await rooms.decodeBlock(k, b, d)
      : unpackBlockBuffer(d, b, null);
    if (blocks.get(k) !== e) { sent--; return; }
    readyChunks.push({ k, b, e, dec });
  } catch {
    if (blocks.get(k) === e) blocks.delete(k);
  }
  sent--;
}
const relight = s => { const l = lightAt(...s.p, []); (s.m.userData.m || s.m.material).uniforms.uTint.value.set(...l); };
const keysOf = (x0, x1, y0, y1, z0, z1) => { const k = []; for (let x = fl(x0/12); x <= fl(x1/12); x++) for (let y = fl((y0+2)/12); y <= fl((y1+2)/12); y++) for (let z = fl(z0/12); z <= fl(z1/12); z++) k.push(bkey(x,y,z)); return k; };
const lazy = []; // water, pipes, doors: made the first time somebody could see them
function prepare() { for (const b of L.w.panes || []) lazy.push({ keys: keysOf(b[0]-.6,b[1]+.6,b[2],b[3],b[4]-.6,b[5]+.6), make: () => { const m = paneMesh(b, lightAt((b[0]+b[1])/2, (b[2]+b[3])/2, (b[4]+b[5])/2, []).map(v => v+.02)); scene.add(m); return [m]; } }); for (const c of L.w.climb || []) lazy.push({ keys: keysOf(c[0]-.6,c[1]+.6,c[2],c[3]+.5,c[4]-.6,c[5]+.6), make: () => { const m = ladderMesh(c), l = lightAt((c[0]+c[1])/2, (c[2]+c[3])/2, (c[4]+c[5])/2, []); m.material.uniforms.uTint.value.set(...l.map(v => v*1.12+.008)); scene.add(m); return [m]; } }); for (const [k, q] of byBlock(L.w)) lazy.push({ keys: [k], make: () => { const m = props(q.l), l = lightAt(q.b[0]*12+6, q.b[1]*12+1.2, q.b[2]*12+6, []); m.material.uniforms.uTint.value.set(...l.map(v => v*1.15+.004)); scene.add(m); return [m]; } }); for (const o of openings(L.w, (x, y, z) => world.at(x, y, z))) { const t = o.ends.map(e => e[0]), a = Math.min(...t, o.at[o.th]), b = Math.max(...t, o.at[o.th]), q = o.p(o.u[0]-.3, 0, a-.5), r = o.p(o.u[1]+.3, 0, b+.5); lazy.push({ keys: keysOf(q[0], r[0], o.y[0]+.1, o.y[0]+1, q[2], r[2]), make: () => { const m = casing(o, lightAt); scene.add(m); return [m]; } }); } for (const q of L.w.water) { const b = q.b, p = { x: [b[0],b[1]], z: [b[2],b[3]], y: q.y }; lazy.push({ keys: keysOf(b[0]+.1,b[1]-.1,q.y,q.y,b[2]+.1,b[3]-.1), make: () => { if (q.k === 1) { const m = lavaPool(p); water.add(m); return [m]; } const n = water.children.length; pool(water, p, lightAt); return water.children.slice(n); } }); }
  L.slides.forEach(s => { const lvl = zoneOf(s.C[0][1])+1; for (let a = 0; a < s.n-1; a += 40) { const e = Math.min(s.n, a+41), cut = { ...s, n: e-a, C: s.C.slice(a,e), T: s.T.slice(a,e), B: s.B.slice(a,e), N: s.N.slice(a,e), open: s.open.slice(a,e), first: a === 0, last: e === s.n }, xs = [0,1,2].map(j => [Math.min(...cut.C.map(c => c[j]))-1.5, Math.max(...cut.C.map(c => c[j]))+1.5]); lazy.push({ keys: keysOf(...xs[0],...xs[1],...xs[2]), make: () => { const g = slidePipe(cut, lightAt, lvl); scene.add(g); const w = slideWater(cut, lightAt); water.add(w); return [g, w]; } }); }
    for (const o of s.obs) { const F = frame(s, o.s); lazy.push({ keys: [bkey(...blockOf(F.C))], make: () => { const m = obstacle(o); const l = lightAt(...F.C, []); m.userData.m.uniforms.uTint.value.set(...l.map(v => v+.10)); scene.add(m); saws.push({ m, o, F }); return [m]; } }); } });
  // the water goes on where the pipe stops: down to the pool or the floor under it
  for (const m of L.slides) { if (m.kind === 'ice') continue; const c = m.C[m.n-1], t = m.T[m.n-1], h = Math.hypot(t[0], t[2]) || 1, d = [t[0]/h, 0, t[2]/h], o = [c[0]+t[0]*.2, c[1]-1.78, c[2]+t[2]*.2], ahead = [o[0]+d[0]*1.6, o[2]+d[2]*1.6]; let y = m.id === 'main' ? -35.7 : null;
    if (y === null) { for (const q of L.w.water) if (q.k !== 1 && ahead[0] > q.b[0] && ahead[0] < q.b[1] && ahead[1] > q.b[2] && ahead[1] < q.b[3] && q.y < o[1] && q.y > o[1]-40 && (y === null || q.y > y)) y = q.y; let f = o[1]; while (f > o[1]-40 && !world.at(ahead[0], f, ahead[1])) f -= .25; if (y === null || f > y) y = f+.02; }
    if (o[1]-y < .25) continue; const at = m.id === 'main' ? [c[0]-t[0]*.4, c[1]-1.75, c[2]-t[2]*.4] : o; lazy.push({ keys: keysOf(c[0]-3, c[0]+3, Math.max(y, c[1]-40), c[1], c[2]-3, c[2]+3), make: () => { const n = water.children.length; fall(water, { p: at, d: m.id === 'main' ? [0,0,1] : d, w: 2.3, y }, lightAt); return water.children.slice(n); } }); } }
const saws = [], lazyBuilt = [], lazyWater = [], ens = [[NONE, -1], [NONE, -1]];
function ensure(vis, w = 0) { const E = ens[w]; if (E[0] === vis && E[1] === stamp) return 0; E[0] = vis; E[1] = stamp; let made = 0; for (let i = 0; i < lazy.length && made < 2; i++) { const z = lazy[i]; if (z.m) continue; const ks = z.keys; let hit = false; for (let j = 0; j < ks.length; j++) if (vis.has(ks[j])) { hit = true; break; } if (!hit) continue; let ok = true; for (let j = 0; j < ks.length; j++) { const k = ks[j]; if (sides.has(k) && !blocks.get(k)?.done) { ok = false; break; } } if (!ok) continue; z.m = z.make(); lazyBuilt.push(z); for (let j = 0; j < z.m.length; j++) if (z.m[j].parent === water) { lazyWater.push(z); break; } made++; } if (made) touched(); return made; }
let shown = null, shownAt = -1;
const showIn = vis => { if (vis === shown && stamp === shownAt) return; shown = vis; shownAt = stamp; let on = vis._lk; if (!on) { on = vis._lk = new Set(); for (const [k, b] of vis) if (panelsIn.has(k)) on.add(lampKey(b)); } for (const [c, m] of lampsOf) m.visible = on.has(c); for (const [k, e] of blocks) { const v = vis.has(k), ps = e.parts; for (let j = 0; j < ps.length; j++) ps[j].visible = v; } for (let i = 0; i < lazyBuilt.length; i++) { const z = lazyBuilt[i], ks = z.keys, ms = z.m; let v = false; for (let j = 0; j < ks.length; j++) if (vis.has(ks[j])) { v = true; break; } for (let j = 0; j < ms.length; j++) ms[j].visible = v; } for (let i = 0; i < statics.length; i++) statics[i].m.visible = false; for (let i = 0; i < statics.length; i++) { const s = statics[i]; if (vis.has(s.k) && !s.m.userData.gone) s.m.visible = true; } };
const showWaterIn = vis => { shown = null; for (let i = 0; i < lazyWater.length; i++) { const z = lazyWater[i], ks = z.keys, ms = z.m; let v = false; for (let j = 0; j < ks.length; j++) if (vis.has(ks[j])) { v = true; break; } for (let j = 0; j < ms.length; j++) if (ms[j].parent === water) ms[j].visible = v; } };
// ------------------------------------------------ effects
const bits = [], flashes = [], tr = [], tmpC = new T.Color();
function burst(p, col, n, sp, d) { tmpC.set(col); const c = [tmpC.r, tmpC.g, tmpC.b]; for (let i = 0; i < n && bits.length < 700; i++) { const a = Math.random()*6.28, u = Math.random()*1.6-.6, k = .7+Math.random()*.6; bits.push({ p: [...p], v: [Math.cos(a)*sp*Math.random()+(d ? d[0]*5 : 0), u*sp+2, Math.sin(a)*sp*Math.random()+(d ? d[2]*5 : 0)], s: .02+Math.random()*Math.random()*.09, c: c.map(v => v*k), t: 1.4+Math.random()*1.8, r: Math.random()*6 }); } }
const flash = (p, c, r, t) => flashes.push({ p: [...p], c, r, t, T: t }), quake = (p, k) => { for (const l of locals) if (l.body) l.shake = Math.min(1.4, l.shake+k*(p ? Math.max(0, 1-dist(p, l.body.p)/26) : 1)); };
// ------------------------------------------------ a player on this screen
class Local { constructor(src, name, pad) { Object.assign(this, { src, name, pi: pad, pid: 0, yaw: 0, pitch: 0, w: 0, red: 0, shake: 0, cd: 0, bob: 0, kick: 0, rel: 0, relDur: 1, relW: -1, reloading: false, reloadProgress: 0, prev: {}, dip: 0, shop: -1, asked: 0, slot: Math.random().toString(36).slice(2), eh: 1.5, roll: 0, fade: 1, dead: 0 });
    const el = this.el = document.createElement('div'); el.className = 'v'; el.innerHTML = '<div class="fl"></div><div class="x"></div><div class="bars"><i class="go"><b></b></i></div><div class="am" hidden role="group"><span></span><strong></strong><em></em></div><div class="hi"></div><div class="pr"></div><div class="sh"></div><div class="bk"></div>'; $('#hud').append(el); this.q = {}; for (const k of ['hi','fl','x','go','am','pr','sh','bk']) this.q[k] = el.querySelector('.'+k);
    this.q.pr.addEventListener('pointerdown', e => { e.preventDefault(); e.stopPropagation(); this.useTap = true; }); this.q.am.addEventListener('pointerdown', e => { if (!touch) return; e.preventDefault(); e.stopPropagation(); this.reloadTap = true; }); this.cam = new T.PerspectiveCamera(74, 1, .06, 900); this._eye = [0, 0, 0]; this.guns = [0,1,2,3,4,5,6].map(w => { const m = arms(w); m.visible = false; gunScene.add(m); return m; }); this.wr = new Wrist(snd, ren, weak, compact, { createHudLayer: false, ping: () => wave4?.dropPing({ player: this }), use: () => { this.useTap = true; }, weap: () => { T1.next = true; }, lamp: () => { this.lampTap = true; }, menu: () => menu(true, 'wrist') }, { createHudLayer: false }); gunScene.add(this.wr.g); }
  bar(k, v) { const e = this.q[k].querySelector('b'), w = (Math.max(0, Math.min(1, v))*100).toFixed(1)+'%'; if (e.style.width !== w) e.style.width = w; } set(k, t) { const e = this.q[k]; if (e.dataset.t !== t) { e.dataset.t = t; e.textContent = t; } } css(k, p, v) { const c = this.wrote ||= {}, id = k+p; if (c[id] === v) return; c[id] = v; const s = this.q[k].style; p[0] === '-' ? s.setProperty(p, v) : s[p] = v; } get data() { return S.pl.get(this.pid); } }
// ------------------------------------------------ input & rock-solid pause/focus guard
import { bindGameMouse, readCrouch, clampDelta, DEFAULT_ESC_DEDUP_MS, DEFAULT_FIRE_GUARD_MS } from './focus-guard.js';
import { createWave4Bridge } from './wave4-bridge.js';
import { initBloodEngine, bloodEngineInfo, getBloodTelemetry } from './blood-engine.js';
import { getBloodWorld, EXPECTED_ABI_VERSION } from './blood-world.js';
const pauseCtrl = new PauseController({ guardMs: DEFAULT_FIRE_GUARD_MS });
let crispHud = null;
try { crispHud = createCrispHudLayer({ compact }); } catch {}
let touchActive = touch;
let wave4, unlocked = !canvas.requestPointerLock, lockLostAt = -Infinity;
const pointerReady = () => document.pointerLockElement === canvas || unlocked;
function unlockFallback() {
  if (document.pointerLockElement === canvas) return;
  unlocked = true;
  lostAim();
}
document.addEventListener('pointerlockerror', unlockFallback);
let pauseUI = null;
const keys = {}, mouse = { x: 0, y: 0, b: false, wheel: 0, cx: .5, in: false }; let kb = null; const T1 = { mx: 0, mz: 0, x: 0, y: 0, fire: false, jump: false, duck: false, next: false, lamp: false, hold: false };
const inGameNow = () => !!locals.length && $('#title').hidden;
const playing = () => kb && $('#title').hidden && !pauseCtrl.paused && $('#menu').hidden && !reports?.up;
addEventListener('keydown', e => {
  if (e.isComposing || e.target.closest?.('input,textarea,[contenteditable]')) return;
  if (e.code === 'KeyB' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); if (ready && !e.repeat) reports?.open(); return; }
  if (e.code === 'Escape' && !e.repeat && inGameNow() && !reports?.up) {
    e.preventDefault();
    if (performance.now() - lockLostAt < DEFAULT_ESC_DEDUP_MS) return;
    const res = pauseCtrl.onEscape({ inGame: true, modalOpen: !!reports?.up, now: performance.now(), requestLock: grab });
    if (res === 'paused') syncPauseUI(true);
    else if (res === 'resumed') syncPauseUI(false);
    return;
  }
  if (!playing()) return;
  if (e.code === 'KeyP' && !e.repeat && !e.ctrlKey && !e.metaKey) wave4?.dropPing({ player: kb });
  if (['Space','ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Tab','Quote','Slash'].includes(e.code)) e.preventDefault();
  if (!e.repeat) keys[e.code] = keys['+'+e.code] = true;
  if (e.code === 'KeyM' && !e.repeat) { e.stopImmediatePropagation(); menu(true, 'key'); }
});
addEventListener('keyup', e => keys[e.code] = false);
function lostAim() {
  mouse.b = mouse.in = false;
  mouse.x = mouse.y = mouse.wheel = 0;
  mouse.recover = mouse.blockAuto = true;
  mouse.capturing = false;
}
function clearHeldInputs() {
  for (const k in keys) keys[k] = false;
  lostAim();
}
addEventListener('blur', () => {
  clearHeldInputs();
  if (pauseCtrl.onBlur({ inGame: inGameNow(), modalOpen: !!reports?.up, now: performance.now() }) === 'paused') syncPauseUI(true);
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    clearHeldInputs();
    if (pauseCtrl.onVisibilityHidden({ inGame: inGameNow(), modalOpen: !!reports?.up, now: performance.now() }) === 'paused') syncPauseUI(true);
  }
});
document.addEventListener('pointerlockchange', () => {
  const locked = document.pointerLockElement === canvas;
  const res = pauseCtrl.onPointerLockChange({ locked, inGame: inGameNow(), touch: touchActive, modalOpen: !!reports?.up, now: performance.now() });
  if (!locked) {
    lostAim();
    if (res === 'paused') { lockLostAt = performance.now(); clearHeldInputs(); syncPauseUI(true); }
  } else {
    unlocked = false;
    mouse.recover = false;
    mouse.b = false;
    mouse.blockAuto = true;
  }
});
const grab = () => {
  canvas.focus({ preventScroll: true });
  if (!touchActive && !pointerReady()) {
    try { canvas.requestPointerLock()?.catch?.(unlockFallback); } catch { unlockFallback(); }
  }
};
function mouseDown(e) {
  if (!inGameNow() || reports?.up || e.target.closest?.('.pr,.sh,#menu,#pause-backdrop,#t')) return;
  if (touchActive) { touchActive = false; lostAim(); }
  const locked = pointerReady();
  const res = pauseCtrl.onCanvasMouseDown({ inGame: true, touch: false, locked, now: performance.now(), requestLock: grab });
  if (res.consumed) {
    e.preventDefault();
    mouse.b = false;
    mouse.blockAuto = mouse.capturing = true;
    mouse.x = mouse.y = 0;
    return;
  }
  if (!playing()) return;
  const recover = mouse.recover || document.activeElement !== canvas || !document.hasFocus();
  e.preventDefault();
  grab();
  if (recover) {
    mouse.recover = mouse.b = false;
    mouse.blockAuto = mouse.capturing = true;
    mouse.x = mouse.y = 0;
    return;
  }
  if (e.button === 0 && res.allowFire) { mouse.blockAuto = false; mouse.b = true; }
}
function mouseUp() { mouse.b = mouse.capturing = false; pauseCtrl.onMouseUp(); }
function mouseMove(e) {
  if (!playing() || mouse.recover) return;
  if (touchActive) { touchActive = false; mouse.blockAuto = true; mouse.in = false; }
  const relative = unlocked && mouse.in;
  const dx = clampDelta(e.movementX || (relative ? e.clientX - mouse.prevX : 0));
  const dy = clampDelta(e.movementY || (relative ? e.clientY - mouse.prevY : 0));
  mouse.prevX = e.clientX; mouse.prevY = e.clientY;
  if (!mouse.capturing && (dx || dy)) mouse.blockAuto = false;
  mouse.x += dx; mouse.y += dy; mouse.cx = e.clientX/innerWidth; mouse.in = true;
}
bindGameMouse(window, touch, () => document.pointerLockElement === canvas, mouseDown, mouseMove, mouseUp);
document.addEventListener('mouseleave', () => mouse.in = false);
addEventListener('wheel', e => { if (!$('#title').hidden) { if (!e.target.closest?.('#others')) { e.preventDefault(); wheelPage(e.deltaY); } return; } if (!playing()) return; e.preventDefault(); if (e.ctrlKey) return; const pad = e.deltaMode === 0 && (e.deltaX !== 0 || Math.abs(e.deltaY) < 40 || !Number.isInteger(e.deltaY)); if (pad && !track) { track = true; store.set('track', '1'); if (store.get('auto') == null) setAuto(true, false); } if (track) { mouse.x -= e.deltaX*.9; mouse.y -= e.deltaY*.7; } else mouse.wheel += Math.sign(e.deltaY); }, { passive: false }); addEventListener('contextmenu', e => e.preventDefault());
{ let sid = null, sx = 0, sy = 0; const lk = new Map(), k = $('#k'); addEventListener('pointerdown', e => { if (!touch || !playing() || e.target.closest?.('.pr,.sh') || e.pointerType === 'mouse') return;
    if (!touchActive) {
      touchActive = true;
      lostAim();
      if (document.pointerLockElement === canvas) document.exitPointerLock?.();
    }
    e.preventDefault(); const b = e.target.closest('#t button'); if (b) { const c = b.className; if (c === 'f') T1.fire = true; if (c === 'j') T1.jump = T1.hold = true; if (c === 'd') { T1.duckTap = true; if (kb.shop < 0) T1.duck = !T1.duck; } if (c === 'w') T1.next = true; if (c === 'l') T1.lamp = true; if (c === 'm') menu(true, 'touch'); if (c === 'f' || c === 'j') lk.set(e.pointerId, { x: e.clientX, y: e.clientY, c }); return; } if (e.clientX < innerWidth*.42 && sid === null) { sid = e.pointerId; sx = e.clientX; sy = e.clientY; k.style.cssText = `display:block;left:${sx}px;top:${sy}px`; } else lk.set(e.pointerId, { x: e.clientX, y: e.clientY }); }, { passive: false });
  addEventListener('pointermove', e => { if (e.pointerId === sid) { let x = (e.clientX-sx)/52, y = (e.clientY-sy)/52, l = Math.hypot(x, y); if (l > 1) { x /= l; y /= l; } T1.mx = x; T1.mz = -y; k.firstElementChild.style.transform = `translate(${x*40}px,${y*40}px)`; } const q = lk.get(e.pointerId); if (q) { T1.x += e.clientX-q.x; T1.y += e.clientY-q.y; q.x = e.clientX; q.y = e.clientY; } }); const up = e => { if (e.pointerId === sid) { sid = null; T1.mx = T1.mz = 0; k.style.display = 'none'; k.firstElementChild.style.transform = ''; } if (lk.get(e.pointerId)?.c === 'f') T1.fire = false; if (lk.get(e.pointerId)?.c === 'j') T1.hold = false; lk.delete(e.pointerId); }; addEventListener('pointerup', up); addEventListener('pointercancel', up);
  function releaseTouches() {
    if (sid !== null) up({ pointerId: sid });
    lk.clear();
    Object.assign(T1, { duckTap: false, lamp: false, x: 0, y: 0, jump: false, hold: false, fire: false, next: false });
  }
  addEventListener('blur', releaseTouches);
  document.addEventListener('visibilitychange', () => { if (document.hidden) releaseTouches(); });
  new MutationObserver(releaseTouches).observe($('#menu'), { attributes: true, attributeFilter: ['hidden'] });
}
function padKind(g) { const id = (g?.id || '').toLowerCase(), comb = /l\+r|combined|dual/.test(id); if (!comb && (/joy-con\s*\(l\)|joy-con l\b/.test(id) || /057e.*2006/.test(id))) return 'joy-l'; if (!comb && (/joy-con\s*\(r\)|joy-con r\b/.test(id) || /057e.*2007/.test(id))) return 'joy-r'; if (/nintendo|pro controller|joy-con|057e/.test(id)) return 'switch'; return 'std'; }
const _pb = (g, i) => !!g.buttons[i]?.pressed || (g.buttons[i]?.value || 0) > .35, _pa = (g, i) => { const v = g.axes[i] || 0; return Math.abs(v) < .14 ? 0 : (v-Math.sign(v)*.14)/.86; }, _pmS = [0,1,2,3,4,5,6,7,9], _pmA = [1,2,0,3,4,5,6,7,9];
function readPad(g) { const kind = padKind(g);
  // single sideways Joy-Con (L or R): 1 stick moves & turns (hold SL to strafe), SR fires, bottom jumps, right uses, top swaps gun
  if (kind === 'joy-l' || kind === 'joy-r') { const s = kind === 'joy-l' ? 1 : -1, rawX = _pa(g, 0), rawY = _pa(g, 1), sx = g.axes.length > 2 ? rawX : -s*rawY, sy = g.axes.length > 2 ? -rawY : s*rawX, sl = _pb(g, 4), sr = _pb(g, 5); return { kind, mx: sl ? sx : 0, mz: sy, lx: sl ? 0 : sx*.92, ly: 0, jump: _pb(g, 0), duck: _pb(g, 2), use: _pb(g, 1), next: _pb(g, 3), last: false, fire: sr || _pb(g, 7), menu: _pb(g, 8) || _pb(g, 9), join: _pb(g, 0) || _pb(g, 1) || _pb(g, 8) || _pb(g, 9), lamp: _pb(g, 10) || _pb(g, 6), cast: sl && sr, up: sy > .6, down: sy < -.6 }; }
  const std = g.mapping === 'standard' || g.buttons.length >= 17, m = std ? _pmS : _pmA; return { kind, mx: _pa(g, 0), mz: -_pa(g, 1), lx: _pa(g, 2), ly: std ? _pa(g, 3) : _pa(g, 5), jump: _pb(g, m[0]), duck: _pb(g, m[1]), use: _pb(g, m[2]), next: _pb(g, m[3]) || _pb(g, m[5]), last: _pb(g, m[4]), fire: _pb(g, m[7]), menu: _pb(g, m[8]), join: kind === 'switch' ? (_pb(g, m[1]) || _pb(g, m[0]) || _pb(g, m[8])) : (_pb(g, m[0]) || _pb(g, m[8])), lamp: _pb(g, 11), cast: _pb(g, 10), up: _pb(g, 12) || _pa(g, 1) < -.6, down: _pb(g, 13) || _pa(g, 1) > .6 }; }
const _inp = { mx: 0, mz: 0, jump: false, hold: false, duck: false, dismissShop: false, run: false, use: false, reload: false, lamp: false, cast: false, next: 0, fire: false, canShoot: false, up: false, down: false };
function readInput(l, dt) { const i = _inp; i.mx = 0; i.mz = 0; i.jump = false; i.hold = false; i.duck = false; i.dismissShop = false; i.run = false; i.use = false; i.reload = false; i.lamp = false; i.cast = false; i.next = 0; i.fire = false; i.canShoot = false; i.up = false; i.down = false; const edge = (k, v) => { const p = l.prev[k]; l.prev[k] = v; return v && !p; };
  if (l.src === 'pad') { const g = gamepads()[l.pi]; if (!g || !g.connected) return i; l.pad = g; const p = readPad(g), c = v => v*Math.abs(v)*.6+v*.4, as = l.tgt ? .55 : 1; l.yaw -= c(p.lx)*3.1*sens*dt*as; l.pitch += (inv ? 1 : -1)*c(p.ly)*2.1*sens*dt*as; i.mx = p.mx; i.mz = p.mz; i.jump = edge('j', p.jump); i.hold = p.jump; i.lamp = edge('lp', p.lamp); i.cast = edge('ca', p.cast); i.use = edge('u', p.use); i.fire = p.fire; i.run = Math.hypot(p.mx, p.mz) > .97; i.next = edge('n', p.next) ? 1 : edge('b', p.last) ? -1 : 0; i.up = edge('up', p.up); i.down = edge('dn', p.down); readCrouch(i, l.prev, p.duck); if (edge('m', p.menu)) menu($('#menu').hidden); }
  else { const hit = k => { const v = keys['+'+k]; keys['+'+k] = false; return !!v; }; i.mx = (keys.KeyD ? 1 : 0)-(keys.KeyA ? 1 : 0)+T1.mx; i.mz = (keys.KeyW ? 1 : 0)-(keys.KeyS ? 1 : 0)+T1.mz; let turn = (keys.ArrowRight ? 1 : 0)-(keys.ArrowLeft ? 1 : 0); if (!touchActive && document.pointerLockElement !== canvas && mouse.in) { const c = mouse.cx; if (c > .88) turn += (c-.88)/.12; if (c < .12) turn -= (.12-c)/.12; } l.yaw -= mouse.x*.0026*sens+T1.x*.0062*sens+turn*2.4*dt; l.pitch -= (inv ? -1 : 1)*(mouse.y*.0026+T1.y*.0052)*sens; if (l.shop < 0) l.pitch += ((keys.ArrowUp ? 1 : 0)-(keys.ArrowDown ? 1 : 0))*1.7*dt; i.up = hit('ArrowUp') || hit('KeyW') && l.shop >= 0; i.down = hit('ArrowDown') || hit('KeyS') && l.shop >= 0; i.jump = hit('Space') || T1.jump; i.hold = !!keys.Space || T1.hold; i.lamp = hit('KeyT') || T1.lamp || !!l.lampTap; i.cast = hit('KeyG'); i.reload = hit('KeyR') || !!l.reloadTap; if (hit('Digit5') || hit('KeyV')) l.w = 4; readCrouch(i, l.prev, keys.KeyC, T1); i.run = !!(keys.ShiftLeft || keys.ShiftRight) || touch && Math.hypot(T1.mx, T1.mz) > .94; i.use = hit('KeyE') || hit('Enter') || !!l.useTap; const canShoot = pauseCtrl.canFire({ now: performance.now(), inGame: inGameNow(), touch: touchActive || T1.fire, locked: pointerReady(), modalOpen: !!reports?.up }); i.canShoot = canShoot; i.fire = canShoot && (mouse.b || T1.fire || !!keys.KeyF); i.next = (hit('KeyQ') || T1.next ? 1 : 0)+Math.sign(mouse.wheel); for (let k = 0; k < 4; k++) if (hit('Digit'+(k+1)) && l.data?.guns[k]) l.w = k; mouse.x = mouse.y = T1.x = T1.y = mouse.wheel = 0; T1.jump = T1.next = T1.lamp = false; l.useTap = l.lampTap = l.reloadTap = false; }
  l.pitch = Math.max(-1.45, Math.min(1.45, l.pitch)); return i; }
// Gamepad access can be unavailable or blocked in embedded browsers.
function gamepads() {
  try { return navigator.getGamepads?.() || []; } catch { return []; }
}
const padWait = {}; function scanPads() { const pads = gamepads(); for (let pi = 0; pi < pads.length; pi++) { const g = pads[pi]; if (!g || !g.connected) continue; let used = false; for (let j = 0; j < locals.length; j++) if (locals[j].src === 'pad' && locals[j].pi === g.index) { used = true; break; } if (used) continue; const p = readPad(g), k = p.join || p.jump || p.menu; if (!locals.length) lobbyPad(g, p, k && !padWait[g.index]); else if (k && !padWait[g.index] && ready && locals.length < 4) { let n = 0; for (let j = 0; j < locals.length; j++) if (locals[j].src === 'pad') n++; add('pad', padName(n), g.index); } padWait[g.index] = k; } }
const splitRoof = n => budget(n >= 3 ? (sw ? .42 : .62) : n === 2 ? (sw ? .68 : 1.0) : (sw ? .92 : 1.15));
function add(src, name, pi, lvl = 0) { snd.start(); const l = new Local(src, name.slice(0, 12), pi); l.pickLvl = lvl; if (src !== 'pad') kb = l; locals.push(l); l.prev = { j: true, m: true }; document.activeElement?.blur?.(); $('#title').hidden = true; clearDeck(); wake(); $('#t').hidden = !(touch && kb); const cap = splitRoof(locals.length); if (scale > cap) scale = cap; resize(); join(l); }
function layout() { const n = locals.length, A = innerWidth, B = innerHeight, g = n < 2 ? [[0,0,1,1]] : n === 2 ? (A > B*1.2 ? [[0,0,.5,1],[.5,0,.5,1]] : [[0,0,1,.5],[0,.5,1,.5]]) : [[0,0,.5,.5],[.5,0,.5,.5],[0,.5,.5,.5],[.5,.5,.5,.5]]; locals.forEach((l, i) => { l.r = g[i].map((v, k) => v*(k%2 ? B : A)); l.el.style.cssText = `left:${l.r[0]}px;top:${l.r[1]}px;width:${l.r[2]}px;height:${l.r[3]}px`; l.cam.aspect = l.r[2]/l.r[3]; l.cam.updateProjectionMatrix(); }); }
// ------------------------------------------------ pause (proper PBR 3d-ui console + focus guard)
const pauseBackdrop = $('#pause-backdrop');
function ensurePauseConsole() {
  if (pauseUI) return pauseUI;
  try {
    pauseUI = new PauseConsole(ren, snd, {
      resume: () => menu(false),
      nightmare: () => toggleNightmareOpt(),
      sound: () => $('#mut').click(),
      compact: () => { location.hash = compact ? 'full' : 'lite'; location.reload(); },
      sens: v => { sens = v; $('#sens').value = v; store.set('sens', v); },
      full: () => $('#full').click(),
      report: () => { menu(false); reports?.open(); },
      giveup: () => $('#stuck').click(),
      leave: () => toHall(),
    }, weak, compact);
    wave4?.attachMenu(pauseUI);
    pauseUI.size(innerWidth, innerHeight);
  } catch (e) { console.warn('pause console fallback', e); pauseUI = null; }
  return pauseUI;
}
function pauseState() {
  const code = location.pathname.match(/\/(\d{6})\/$/)?.[1] || '';
  return {
    nightmare: typeof S.w?.nightmare === 'boolean' ? S.w.nightmare : hostNightmarePending,
    sound: !snd.muted,
    compact,
    sens,
    code: code ? code.slice(0, 3) + ' ' + code.slice(3) : '',
    tier,
    locked: document.pointerLockElement === canvas,
    reason: pauseCtrl.reason,
  };
}
function syncPauseUI(v) {
  const m = $('#menu');
  if (v) {
    clearHeldInputs();
    const ui = ensurePauseConsole();
    m.classList.toggle('pbr-active', !!ui);
    m.hidden = false;
    pauseBackdrop.hidden = !ui;
    if (ui) { ui.size(innerWidth, innerHeight); ui.show(pauseState()); }
    document.exitPointerLock?.();
    $('#res').focus({ preventScroll: true });
  } else {
    m.hidden = true;
    m.classList.remove('pbr-active');
    pauseBackdrop.hidden = true;
    pauseUI?.up();
  }
}
const menu = (v, reason = 'manual') => {
  if (!locals.length) return;
  const now = performance.now();
  if (v) {
    pauseCtrl.open(reason, now);
    syncPauseUI(true);
  } else {
    pauseCtrl.resume(now, grab);
    syncPauseUI(false);
  }
};
pauseBackdrop.addEventListener('pointermove', e => {
  if (!pauseUI || pauseBackdrop.hidden) return;
  pauseBackdrop.style.cursor = pauseUI.move(e.clientX, e.clientY) ? 'pointer' : '';
});
pauseBackdrop.addEventListener('pointerdown', e => {
  if (!pauseUI || pauseBackdrop.hidden) return;
  e.preventDefault();
  e.stopPropagation();
  snd.start();
  pauseUI.down(e.clientX, e.clientY, e.button);
});
pauseBackdrop.addEventListener('pointerup', e => {
  if (!pauseUI || pauseBackdrop.hidden) return;
  e.stopPropagation();
  pauseUI.up();
});
pauseBackdrop.addEventListener('pointercancel', () => pauseUI?.up());
pauseBackdrop.addEventListener('wheel', e => {
  if (!pauseUI || pauseBackdrop.hidden) return;
  e.preventDefault();
  pauseUI.wheel(e.clientX, e.clientY, e.deltaY);
}, { passive: false });
const setAuto = (v, save = true) => { auto = v; $('#auto').checked = v; if (save) store.set('auto', v ? '1' : '0'); };
$('#res').onclick = e => { e?.stopPropagation?.(); menu(false); }; $('#leave').onclick = () => toHall(); $('#stuck').onclick = () => { for (const l of locals) send({ t: 'giveup', pid: l.pid }); menu(false); }; $('#full').onclick = () => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.()?.catch?.(() => {}); $('#mut').onclick = e => e.target.textContent = snd.mute() ? 'Sound on' : 'Sound off'; $('#sens').value = sens; $('#sens').oninput = e => { sens = +e.target.value; store.set('sens', sens); }; $('#inv').checked = inv; $('#inv').onchange = e => { inv = e.target.checked; store.set('inv', inv ? '1' : '0'); }; $('#auto').checked = auto; $('#auto').onchange = e => setAuto(e.target.checked);
$('#nightmare').onclick = () => toggleNightmareOpt();
$('#titleNightmare').onclick = e => { e.stopPropagation(); toggleNightmareOpt(); };
$('#pvp').onclick = () => send({ t: 'opt', pvp: !S.w.pvp }); $('#turns').onclick = () => send({ t: 'opt', turns: !S.w.turns }); { let armed = 0; $('#reset').onclick = e => { if (performance.now()-armed < 4000) send({ t: 'reset' }); else { armed = performance.now(); e.target.textContent = 'Again to reset the world and keep your gear'; setTimeout(() => e.target.textContent = 'Mega reset', 4000); } }; } addEventListener('keydown', e => { if (e.code === 'KeyM' && pauseCtrl.paused && !e.repeat) menu(false); });
// ------------------------------------------------ start screen and level select
const mn = new Menu($('#title')), lobby = [{ src: 'main', sel: 0 }], padName = n => $$('.pn')[n]?.value.trim() || 'Player '+(n+1), reached = n => S.w?.ro?.find(p => p[0].toLowerCase() === (n || '').toLowerCase())?.[2] || 1, best = () => Math.max(1, ...(S.w?.ro || []).map(p => p[2])); let told = '';
const myName = () => $('#name').value.trim(); function lobbyChanged() { for (const e of lobby) { if (e.src === 'main') e.name = myName(); e.max = reached(e.name); if (!e.sel || e.auto) { e.sel = e.max; e.auto = true; } } if (lobby[0].auto) mn.page = lobby[0].sel-1; tell(); }
function tell() { const m = JSON.stringify({ t: 'lobby', who: locals.length ? [] : lobby.filter(e => e.name).map(e => [e.name, Math.min(e.sel, e.max)]) }); if (m !== told && S.ws?.readyState === 1) { told = m; S.ws.send(m); } }
function view() { const o = new Map(); for (const p of S.w?.ro || []) o.set(p[0].toLowerCase(), { n: p[0], l: p[2], on: p[3] }); for (const p of S.w?.lob || []) o.set(p[0].toLowerCase(), { n: p[0], l: p[1], on: true }); lobby.forEach(e => { if (e.name) o.set(e.name.toLowerCase(), { n: e.name, l: Math.min(e.sel, e.max), on: true, me: true }); }); return { name: myName(), max: lobby[0].max || 1, best: best(), people: [...o.values()], pads: lobby.filter(e => e.src === 'pad').length, ready, sound: !snd.muted, nightmare: typeof S.w?.nightmare === 'boolean' ? S.w.nightmare : hostNightmarePending }; }
const blip = () => snd.sfx('step', .4); function pageTo(k) { k = Math.max(0, Math.min(3, k)); if (k === mn.page) return; mn.page = k; lobby[0].sel = k+1; lobby[0].auto = false; blip(); tell(); }
function press() { if (!ready || locals.length || !$('#others').hidden) return; snd.start(); if (mn.scr === 'title') { if (!myName()) { $('#name').focus(); return; } store.set('name', myName()); $('#name').blur(); mn.scr = 'levels'; lobby[0].auto = true; lobbyChanged(); if (lobby[0].max === 1 && lobby.length === 1) return enter(true); blip(); return; } enter(true); }
function move(d) { if (mn.scr === 'levels') pageTo(mn.page+d); } function backOut() { if (!$('#others').hidden) $('#others').hidden = true; else mn.scr = 'title'; }
let wheelAcc = 0, wheelT = 0; function wheelPage(d) { const n = performance.now(); if (n < wheelT) return; wheelAcc += d; if (Math.abs(wheelAcc) > 30) { move(Math.sign(wheelAcc)); wheelAcc = 0; wheelT = n+380; } }
function enter(withMain) { if (!ready) return; const pads = lobby.filter(e => e.src === 'pad'); if (pads.length >= 4) withMain = false; if (withMain && mn.page+1 > (lobby[0].max || 1)) { snd.sfx('no'); return; } if (withMain) { mouse.recover = mouse.blockAuto = false; const n = myName() || 'P'+(2+Math.random()*97|0); store.set('name', n); if (touch) {
    // Orientation and fullscreen are optional. A platform refusal must not block joining.
    try {
      document.documentElement.requestFullscreen?.()?.then?.(() => screen.orientation?.lock?.('landscape')).catch(() => {});
    } catch {}
  } add('main', n, undefined, mn.page+1); grab(); } for (const e of pads) add('pad', e.name, e.pi, Math.min(e.sel, e.max)); lobby.length = 1; told = ''; tell(); }
function lobbyPad(g, p, hit) { let e = lobby.find(e => e.src === 'pad' && e.pi === g.index); if (!e) { if (hit && ready && lobby.length < 5) { snd.start(); e = { src: 'pad', pi: g.index, name: padName(lobby.length-1), sel: 0, last: 0 }; lobby.push(e); lobbyChanged(); mn.scr = 'levels'; mn.page = e.sel-1; } return; } const d = (p.down ? 1 : 0)-(p.up ? 1 : 0); if (d && d !== e.last) { mn.page = Math.max(0, Math.min(3, mn.page+d)); e.sel = mn.page+1; e.auto = false; blip(); tell(); } e.last = d; if (hit && e.sel <= e.max) enter(false); }
function toHall() { T1.duck = T1.duckTap = false; vfx.clear(); pauseCtrl.reset(); syncPauseUI(false); if (meter) { meter.textContent = ''; meterAt = 0; } for (const l of locals) { send({ t: 'leave', pid: l.pid }); l.el.remove(); for (const g of l.guns) gunScene.remove(g); l.wr.drop(gunScene); } locals.length = 0; kb = null; document.exitPointerLock?.(); $('#menu').hidden = $('#t').hidden = true; $('#title').hidden = false; mn.scr = 'levels'; lobby.length = 1; lobby[0].auto = true; snd.mood.boss = 0; told = ''; lobbyChanged(); }
addEventListener('keydown', e => { if (reports?.up || $('#title').hidden || e.isComposing || e.keyCode === 229 || e.target.closest?.('button,.pn,textarea,a')) return;
  const k = e.code || e.key, typing = e.target.id === 'name';
  if (typing && k !== 'Enter' && k !== 'NumpadEnter' && e.key !== 'Enter') return;
  if (k === 'NumpadEnter' || (typing && e.key === 'Enter')) { e.preventDefault(); if (!e.repeat) press(); return; }
  if (k === 'Enter') { e.preventDefault(); if (!e.repeat) press(); } else if (k === 'Escape') backOut(); else if (k === 'ArrowDown' || !typing && k === 'KeyS') { e.preventDefault(); move(1); } else if (k === 'ArrowUp' || !typing && k === 'KeyW') { e.preventDefault(); move(-1); } else if (k === 'Space' && !typing) { e.preventDefault(); if (!e.repeat) press(); } });
$('#title').onclick = e => {
  if (e.target.closest('#roster,#name,#titleNightmare')) return;
  if (e.target.closest('#go')) { press(); return; }
  if (mn.scr === 'title' && $('#others').hidden) return;
  if (deck?.took && !e.target.closest('#others')) { deck.took = false; return; } if (e.target.closest('#others input,.qr,.url,.w,#name')) return; if (!$('#others').hidden) $('#others').hidden = true; else press(); }; $('#back').onclick = () => backOut(); $('#phn').onclick = () => $('#others').hidden = false; $('#snd').onclick = () => { snd.start(); snd.mute(); }; { let y0 = 0; $('#title').addEventListener('touchstart', e => { y0 = e.touches[0].clientY; }, { passive: true }); $('#title').addEventListener('touchend', e => { const d = y0-e.changedTouches[0].clientY; if (Math.abs(d) > 46) move(Math.sign(d)); }, { passive: true }); }
// ---- the windows show the real rooms, rendered small
const shots = []; function shotCams() { L.w.spawns.forEach((s, i) => { const m = s.p; let bd = 0, dir = [0,1]; for (let k = 0; k < 12; k++) { const a = k/12*6.283, d = world.ray([m[0],m[1]+1.8,m[2]], [Math.sin(a),0,Math.cos(a)], 30).t; if (d > bd) { bd = d; dir = [Math.sin(a), Math.cos(a)]; } } const back = Math.max(.2, Math.min(world.ray([m[0],m[1]+2.1,m[2]], [-dir[0],0,-dir[1]], 9).t-.7, 6)); const c = new T.PerspectiveCamera(64, 16/9, .06, 900); c.userData = { p: [m[0]-dir[0]*back, m[1]+2.0, m[2]-dir[1]*back], a: Math.atan2(dir[0], dir[1]) }; shots[i] = c; }); const s = L.slides.find(s => s.id === 'main'), c = new T.PerspectiveCamera(72, 1.6, .06, 900); c.userData = { slide: s, p: s.C[0] }; shots[4] = c; }
// The start screen: you drift through the place half asleep. Views dissolve into the dark and out of it again; whoever has joined stands there.
const drift = { k: -1, f: 0, t: 0, dir: 1, at: 0, last: 0 }, crowd = new Map(); let places = null;
function findPlaces() { const out = [{ slide: L.slides.find(s => s.id === 'main'), sec: 17 }]; for (const q of L.w.rooms.filter(q => q.th === 'pool' && q.l < 3 && Math.max(q.b[1]-q.b[0], q.b[5]-q.b[4]) > 20)) { const b = q.b, X = b[1]-b[0] > b[5]-b[4], y = b[2]+1.75, c = X ? (b[4]+b[5])/2 : (b[0]+b[1])/2; for (const e of [1, -1]) { const s = X ? [e > 0 ? b[0]+1.2 : b[1]-1.2, y, c] : [c, y, e > 0 ? b[4]+1.2 : b[5]-1.2], d = X ? [e,0,0] : [0,0,e]; if (world.ray(s, d, 40).t < 17) continue; const area = (b[1]-b[0])*(b[5]-b[4]), glow = L.w.panels.filter(l => l[0] > b[0] && l[0] < b[1] && l[2] > b[4] && l[2] < b[5] && l[1] > b[2] && l[1] < b[3]+1).reduce((n, l) => n+l[3]*l[4]*l[5], 0)/area; if (glow < .035) continue; const wet = L.w.water.some(w => w.k !== 1 && Math.abs(w.y-b[2]) < 1 && w.b[0] >= b[0]-1 && w.b[1] <= b[1]+1 && w.b[2] >= b[4]-1 && w.b[3] <= b[5]+1 && (w.b[1]-w.b[0])*(w.b[3]-w.b[2]) > area*.6), odd = (L.w.mass || []).some(m => m.b[0] >= b[0]-1.2 && m.b[1] <= b[1]+1.2 && m.b[4] >= b[4]-1.2 && m.b[5] <= b[5]+1.2 && m.b[2] >= b[2]-2 && m.b[3] <= b[3]+2); out.push({ p: s, d, sec: 13, v: (wet ? 2 : 0)+(odd ? 2 : 0)+Math.min(1.5, glow*20)+h1(b[0]+b[4]) }); break; } } return [out[0], ...out.slice(1).sort((a, b) => b.v-a.v).slice(0, 7)]; }
const dreamCam = new T.PerspectiveCamera(66, 1.6, .06, 900);
let deck = null, deckRequest = null;
const titleScreen = $('#title');
function clearDeck() {
  const prior = deck;
  deck = null;
  deckRequest = null;
  titleScreen.classList.remove('decked');
  titleScreen.style.cursor = '';
  prior?.drop();
}
function wantDeck() {
  if (deckRequest || deck || mn.scr !== 'levels') return;
  const request = deckRequest = {};
  import('./deck.js').then(({ Deck }) => {
    if (deckRequest !== request || locals.length || mn.scr !== 'levels') return;
    deck = new Deck(ren, snd, {
      press, move, back: backOut,
      name: () => { $('#others').hidden = true; mn.scr = 'title'; $('#name').focus(); },
      sound: () => $('#snd').click(),
      nightmare: () => toggleNightmareOpt(),
      join: () => { $('#others').hidden = false; }
    }, weak, compact);
    titleScreen.classList.add('decked');
  }).catch(e => console.warn('no console', e));
}
const deckTarget = e => deck && mn.scr === 'levels' && !e.target.closest?.('#others,#word,#multiplayer,#feedback');
titleScreen.addEventListener('pointermove', e => {
  if (deckTarget(e)) titleScreen.style.cursor = deck.move(e.clientX, e.clientY) ? 'pointer' : '';
});
titleScreen.addEventListener('pointerdown', e => {
  if (!deckTarget(e)) return;
  snd.start();
  deck.down(e.clientX, e.clientY, e.button);
});
function releaseDeck(e) {
  const active = deck;
  if (!active) return;
  active.up();
  if (e.type === 'pointerup') setTimeout(() => { if (deck === active) active.took = false; }, 60);
  else active.took = false;
}
addEventListener('pointerup', releaseDeck);
addEventListener('pointercancel', releaseDeck);
addEventListener('blur', releaseDeck);
const deckState = v => ({ scr: mn.scr, page: mn.page, max: lobby[0].max || 1, name: myName(), typing: document.activeElement === $('#name'), ready, sound: v.sound, nightmare: !!v.nightmare, code: $('#phn').classList.contains('code') ? $('#phn').textContent.replace('code ', '') : '', here: v.people.filter(p => p.on && p.l === mn.page+1).map(p => p.n) });
function dream(now) {
  if (mn.scr === 'levels') wantDeck();
  else if (deckRequest || deck) clearDeck();
  if (!shots.length) { shotCams(); places = findPlaces(); } const D = drift, dt = Math.min(.1, (now-D.last)/1000); D.last = now; const v0 = view(); mn.draw(v0); const title = mn.scr === 'title', t = now/1000, c = dreamCam;
  let want = title ? (D.k >= 10 ? D.k : 10+D.at) : mn.page; if (title && D.k >= 10 && D.t > places[D.at].sec) { do D.at = (D.at+1)%places.length; while (!places[D.at].sec); want = 10+D.at; }
  if (D.k !== want) { D.f -= dt*(title ? .55 : 1.9); if (D.f <= 0 || D.k < 0) { D.dir = want < 10 && D.k < 10 ? Math.sign(want-D.k) : 0; D.k = want; D.f = 0; D.t = 0; c.userData.wait = 99; c.userData.fogL = null; } }
  const near = title ? places[(D.at+1)%places.length] : null; stream([[D.t > 0 && D.k === want ? c.position.toArray() : title ? (places[D.at].p || places[D.at].slide.C[4]) : shots[mn.page].userData.p, title ? 100 : 60]], now, (near ? [[near.p || near.slide.C[4], 34]] : [mn.page-1, mn.page+1].filter(i => i >= 0 && i < best()).map(i => [shots[i].userData.p, 30])));
  const shut = D.k < 10 && D.k >= best(), dim = D.k < 10 && D.k >= (lobby[0].max || 1) ? .22 : 1; const P = D.k >= 10 && places[D.k-10]; if (P && P.p && !P.ok && c.userData.wait <= 1) { if (lightAt(...P.p, [])[1] > .2) P.ok = 1; else { P.sec = 0; D.t = 1; } } if (D.k === want && !shut && (!P || !P.p || P.ok) && (D.t > 0 || (c.userData.wait ?? 9) <= 1)) { D.f = Math.min(1, D.f+dt*(title ? .55 : 1.7)); D.t += dt; }
  // breathing: the head never quite still
  const sx = Math.sin(t*.31)*.05+Math.sin(t*.17+1)*.04, sy = Math.sin(t*.23+2)*.025, bob = Math.sin(t*.9)*.025, pl = D.k >= 10 ? places[D.k-10] : null; let floor = null;
  if (pl?.slide) { const S = pl.slide, a = 2+D.t*2.4, F = frame(S, a), G = frame(S, a+8); c.position.set(F.C[0], F.C[1]+.5+bob, F.C[2]); c.lookAt(G.C[0]+sx*8, G.C[1]+.3+sy*8, G.C[2]); } else { if (!pl && !shots[D.k]) { console.warn('dream lost its place', D.k, want, mn.page); D.k = -1; D.f = 0; return; } const u = pl || shots[D.k].userData, d = pl ? pl.d : [Math.sin(u.a), 0, Math.cos(u.a)], go = pl ? D.t*.42 : Math.sin(t*.12)*.25; c.position.set(u.p[0]+d[0]*go, u.p[1]+bob, u.p[2]+d[2]*go); c.lookAt(c.position.x+d[0]+sx*d[2], c.position.y+sy-.03, c.position.z+d[2]-sx*d[0]); if (!pl) floor = d; } c.rotateZ(Math.sin(t*.19)*.022);
  c.aspect = innerWidth/innerHeight; c.fov = c.aspect < 1 ? 84 : 66; c.updateProjectionMatrix(); c.updateMatrixWorld();
  // everybody who joined, standing with their backs to you
  const here = floor && !shut ? v0.people.filter(p => p.on && p.l === D.k+1).slice(0, 7) : [], tags = [], seen = new Set(); here.forEach((p, i) => { const id = p.n.toLowerCase(); seen.add(id); let e = crowd.get(id); if (!e) { crowd.set(id, e = { o: playerRig(), suit: new T.Color(suit(p.n)), a: 0 }); scene.add(e.o); } e.a = Math.min(1, e.a+dt*.8); const side = (i%2 ? 1 : -1)*Math.ceil(i/2)*1.15+(i ? 0 : -.35), u = shots[D.k].userData, far = 5.4+h1(i+3)*1.1, x = u.p[0]+floor[0]*far-floor[2]*side, z = u.p[2]+floor[2]*far+floor[0]*side, y = u.p[1]+.2-world.ray([x,u.p[1]+.2,z], [0,-1,0], 5).t; e.o.position.set(x, y, z); e.o.rotation.y = Math.atan2(floor[0], floor[2])+(h1(i*7+1)-.5)*.5; const j = e.o.userData.j, s = Math.sin(t*.8+i*2); j.head.rotation.y = Math.sin(t*.21+i*1.7)*.35; j.head.rotation.x = .10+s*.03; j.al.rotation.x = s*.03; j.ar.rotation.x = -s*.03; tintAt(e, [x,y,z], dt); const q = new T.Vector3(x, y-.10, z).project(c); if (q.z < 1) tags.push({ n: p.n, x: q.x*.5+.5, y: Math.min(.93, .5-q.y*.5), a: e.a*D.f*(p.me ? .95 : .6) }); });
  for (const [id, e] of crowd) if (!seen.has(id)) { scene.remove(e.o); crowd.delete(id); } mn.names(title || deck ? [] : tags);
  const pr = Math.min(scale, Math.sqrt((weak ? 3e5 : 4.2e5)/(innerWidth*innerHeight))), W = Math.floor(innerWidth*pr); const cr = deck ? Math.max(pr, Math.min(devicePixelRatio, weak ? 1 : 1.5)) : pr; if (canvas.width !== Math.floor(innerWidth*cr) || canvas.height !== Math.floor(innerHeight*cr) || post.w !== W) { ren.setPixelRatio(cr); ren.setSize(innerWidth, innerHeight, false); post.size(W, Math.floor(innerHeight*pr)); post.css = [innerWidth, innerHeight]; }
  const vw = viewOf(c, [0,0,1,1], null), o = post.out.uniforms; cubes.begin(); cubes.end(); for (const q of [still, coins, gems, coinsS, gemsS]) { q.begin(); q.end(); } soft.begin(); soft.end(); const e = D.f*D.f*(3-2*D.f); o.uDream.value.set(1, e*dim, (1-e)*.16*(D.k === want ? -D.dir : Math.sign(want-D.k)*(want < 10 && D.k < 10)), t); post.render(scene, water, [vw]); if (deck) try { deck.size(innerWidth, innerHeight); deck.show(deckState(v0)); deck.render(ren, now); } catch (e) { console.error(e); clearDeck(); deckRequest = {}; // Keep the DOM controls until the next level selection.
  } if (now-hearT > 200) { hearT = now; snd.ambience({ water: .7, waterCoverage: .68, slide: 0, lit: .45, dark: 0, ice: 0, lava: 0, fall: pl?.slide ? 1 : 0, big: .65, wind: 0, dims: [22, 8, 26], roomMaterials: { floor: 16, walls: 2, ceiling: 1 }, altitude: 5, depth: 0, depthM: 0, nightmare: !!v0.nightmare, compact: compact || (weak && touch) }); } }
function wake() { for (const e of crowd.values()) scene.remove(e.o); crowd.clear(); mn.names([]); post.out.uniforms.uDream.value.set(0,1,0,0); drift.k = -1; drift.f = 0; }
$('#name').oninput = () => { lobby[0].auto = true; lobbyChanged(); }; $$('.pn').forEach((e, i) => { e.value = store.get('pn'+i, ''); e.oninput = () => store.set('pn'+i, e.value.trim()); });
// ------------------------------------------------ things in the world
const ents = { pl: new Map(), mo: new Map(), bo: new Map() }, liftM = [], lerpA = (a, b, t) => { let d = b-a; while (d > Math.PI) d -= 6.2832; while (d < -Math.PI) d += 6.2832; return a+d*t; };
function place(m, p, up = .6) { touched(); scene.add(m); statics.push({ m, k: bkey(...blockOf(p)), p: [p[0], p[1]+up, p[2]] }); return m; }
function buildThings() { const W = L.w; for (const q of W.uses) if (q.kind === 'door') doorActions.add(q.id);
  for (const d of W.doors) { doorBounds.set(d.id, d); const s = [d.x,d.y,d.z].map(r => [r[1]-r[0], (r[0]+r[1])/2]), thin = s[0][0] < s[2][0] ? 0 : 2, m = doorMesh(d), q = s.map(v => v[1]); const openDef = doorActions.has(d.id); S.open[d.id] = openDef; setDoorVisualState(m, openDef, !openDef); m.userData.y = q[1]; m.userData.h = s[1][0]; m.position.set(q[0], openDef ? q[1]+s[1][0]-.08 : q[1], q[2]); scene.add(m); doorM[d.id] = m; const a = [...q], b = [...q]; a[thin] -= 1.4; b[thin] += 1.4; a[1] = b[1] = d.y[0]+1; for (const v of [a, b]) statics.push({ m, k: bkey(...blockOf(v)), p: v }); }
  W.lifts.forEach(l => { S.li.push({ y: l.y0, dir: 0 }); const w = l.x[1]-l.x[0], d = l.z[1]-l.z[0], p = [['b',[0,-.14,0],[w-.08,.28,d-.08],'#767c7f']]; for (const a of [-1,1]) for (const b of [-1,1]) p.push(['b',[a*(w/2-.12),1.4,b*(d/2-.12)],[.10,2.8,.10],'#8c9396']); for (const a of [-1,1]) for (const y of [2.75]) { p.push(['b',[a*(w/2-.12),y,0],[.06,.06,d-.2],'#8c9396']); p.push(['b',[0,y,a*(d/2-.12)],[w-.2,.06,.06],'#8c9396']); } p.push(['b',[0,1.0,2.6],[.36,.9,.18],'#5b6063']); const m = new T.Mesh(model(p), entMat()); m.position.set((l.x[0]+l.x[1])/2, l.y0, (l.z[0]+l.z[1])/2); scene.add(m); liftM.push(m); });
  for (const u of W.uses) { const p = u.p; if (u.kind === 'lamp' || u.kind === 'lever') { const g = leverRig(u.kind === 'lever'); g.position.set(...p); g.rotation.y = Math.atan2(u.n[0], u.n[1]); if (u.kind === 'lever') g.scale.setScalar(1.7); useM[u.id] = place(g, [p[0]+u.n[0]*.6, p[1], p[2]+u.n[1]*.6], 0); } else if (u.kind === 'shop') { const g = mobRig('s'); g.position.set(p[0], p[1]-1.35, p[2]); g.rotation.y = -Math.PI/2; useM[u.id] = place(g, p, .3); } else if (u.kind === 'chest') { const g = chestRig(); g.position.set(...p); g.rotation.y = Math.atan2(u.n[0], u.n[1]); useM[u.id] = place(g, p, .2); } else if (u.kind === 'idol' || u.kind === 'heart') { const g = idolRig(u.kind); g.position.set(...p); g.scale.setScalar(u.kind === 'heart' ? 1.5 : 1.15); useM[u.id] = place(g, p, .5);  } }
  W.lamps.at.forEach(p => { const m = new T.Mesh(paint(new T.SphereGeometry(.13,18,12), '#1c1c1c', 0), entMat()); m.position.set(...p); lampM.push(place(m, p, -.4)); }); W.loot.forEach((l, i) => { if (l.k !== 'w' && l.k !== 'j') return; const m = l.k === 'j' && l.n !== 4 ? relicMesh(l.n) : arms(l.k === 'j' ? 4 : l.n, true); m.position.set(l.p[0], l.p[1]+(l.k === 'j' && l.n !== 4 ? .02 : .035), l.p[2]); if (l.k === 'w') { m.rotation.set(l.n === 3 ? 1.57 : 0, i, l.n === 3 ? 0 : 1.57); m.scale.setScalar(1.25); } else if (l.n === 4) { m.rotation.set(1.57, i, 0, 'YXZ'); m.scale.setScalar(1.25); } gunM.set(i, place(m, l.p)); });
  const e = W.lifts[0], at = [(e.x[0]+e.x[1])/2, (e.z[0]+e.z[1])/2]; sky = buildSky(scene, water, at); { const g = new T.Mesh(model([['b',[-9,-3.5,0],[12,7,30],'#9aa0a3'],['b',[9,-3.5,0],[12,7,30],'#9aa0a3'],['b',[0,-3.5,9],[6.05,7,12],'#9aa0a3'],['b',[0,-3.5,-9],[6.05,7,12],'#9aa0a3']]), entMat()); g.position.set(at[0], e.y1, at[1]); g.material.uniforms.uTint.value.set(.32,.35,.39); scene.add(g); sky.top = g; } }
function tintAt(e, p, dt) { e.lt = (e.lt || 0)-dt; if (e.lt <= 0) { e.lt = .25+Math.random()*.2; e.tw = lightAt(p[0], p[1]+1.1, p[2], e.tw || [0,0,0]); } const u = e.o.userData.m.uniforms.uTint.value, tw = e.tw; if (e.suit) {
    const light = .12 + (tw[0]+tw[1]+tw[2])/3;
    u.x += (light*(.15+1.85*e.suit.r)-u.x)*.2;
    u.y += (light*(.15+1.85*e.suit.g)-u.y)*.2;
    u.z += (light*(.15+1.85*e.suit.b)-u.z)*.2;
    return;
  }
  u.x += (tw[0]+.006-u.x)*.2; u.y += (tw[1]+.006-u.y)*.2; u.z += (tw[2]+.006-u.z)*.2; }
const _oldEnt = (arr, id) => { if (!arr) return undefined; for (let i = 0; i < arr.length; i++) if (arr[i][0] === id) return arr[i]; return undefined; };
const _mix3To = (out, a, b, k) => { if (a) { out[0] = a[0]+(b[0]-a[0])*k; out[1] = a[1]+(b[1]-a[1])*k; out[2] = a[2]+(b[2]-a[2])*k; } else { out[0] = b[0]; out[1] = b[1]; out[2] = b[2]; } return out; };
const _keepEnts = (m, ids) => { for (const [id, e] of m) if (!ids.has(id)) { scene.remove(e.o); m.delete(id); } };
const _legPh = [0, 3.14, 3.5, .4], _bTintP = [0, 0, 0], _seenIds = new Set();
function syncEnts(dt, now) { if (!S.buf.length) return; { const t = clock(now)-100, B = S.buf; let i = B.length-1; while (i > 0 && B[i].n > t) i--; S.a = B[i]; S.b = B[Math.min(i+1, B.length-1)]; if (S.a === S.b && i > 0) S.a = B[i-1]; } const span = S.a ? Math.max(20, S.b.n-S.a.n) : 50, invSpan = 1000/span, k = S.a ? Math.max(0, Math.min(1.5, (clock(now)-100-S.a.n)/span)) : 1, K = Math.min(1, k), aPl = S.a?.pl, aMo = S.a?.mo, aBo = S.a?.bo;
  _seenIds.clear(); for (let pi = 0; pi < S.b.pl.length; pi++) { const p = S.b.pl[pi], id = p[0]; _seenIds.add(id); const a = _oldEnt(aPl, id), far = a && dist(a[3], p[3]) > 6, flags = p[6] | (p[24] ? 256 : 0); let rec = S.pl.get(id); if (!rec) { rec = { pid: id, _p: [0,0,0], p: null, mag: [0,0,0,0] }; S.pl.set(id, rec); } const rp = rec._p; if (far) { rp[0] = p[3][0]; rp[1] = p[3][1]; rp[2] = p[3][2]; } else _mix3To(rp, a?.[3], p[3], k); rec.p = rp; const rm = rec.mag; if (Array.isArray(p[21])) { rm[0] = p[21][0] || 0; rm[1] = p[21][1] || 0; rm[2] = p[21][2] || 0; rm[3] = p[21][3] || 0; } else { rm[0] = MAG_CAP[0]; rm[1] = Math.min(MAG_CAP[1], p[14][1] || 0); rm[2] = Math.min(MAG_CAP[2], p[14][2] || 0); rm[3] = 0; } rec.name = p[1]; rec.yaw = a ? lerpA(a[4], p[4], K) : p[4]; rec.pitch = p[5]; rec.f = flags; rec.torch = !!(flags & 256); rec.w = p[7]; rec.hp = p[8]; rec.max = p[9]; rec.ar = p[10]; rec.gold = p[11]; rec.lvl = p[12]; rec.guns = p[13]; rec.ammo = p[14]; rec.abil = p[20] || 0; rec.rel = p[22] || 0; rec.relW = p[23] ?? -1; rec.dead = p[15]; rec.sp = far || !a ? 0 : Math.hypot(p[3][0]-a[3][0], p[3][2]-a[3][2])*invSpan; }
  if (S.pl.size > _seenIds.size) for (const id of S.pl.keys()) if (!_seenIds.has(id)) S.pl.delete(id);
  _keepEnts(ents.pl, S.pl); for (const p of S.pl.values()) { let e = ents.pl.get(p.pid); if (!e) { e = { o: playerRig(), suit: new T.Color(suit(p.name)), ph: 0, g: -1 }; scene.add(e.o); ents.pl.set(p.pid, e); } const l = mine(p.pid); if (l?.body) p.p = l.body.p; const j = e.o.userData.j, sl = p.f & 4, du = p.f & 2; e.o.position.set(p.p[0], p.p[1], p.p[2]); e.o.rotation.y = l ? l.yaw : p.yaw; e.hide = p.dead > 0; e.ph += Math.min(9, p.sp)*dt*1.5; const s = Math.sin(e.ph)*Math.min(1, p.sp/5)*.55, gn = p.guns.some(Boolean); j.l.rotation.x = sl ? -1.35 : s; j.r.rotation.x = sl ? -1.25 : -s; j.al.rotation.x = sl ? -2.5 : -s*.5; j.ar.rotation.x = sl ? -2.7 : gn ? -1.35-p.pitch : s*.5; j.head.rotation.x = -p.pitch*.5; e.o.scale.y = du ? .62 : 1; const gw = gn ? p.w : -1; if (e.g !== gw) { if (e.gm) e.o.remove(e.gm); e.g = gw; if (gw >= 0) { for (const m of e.gone || []) m.dispose(); e.gm = arms(gw, true); e.gone = [...new Set(e.gm.children.map(m => m.material))]; e.gm.position.set(.26,1.30,.52); e.o.add(e.gm); } else e.gm = null; } if (e.gm) e.gm.userData.m.uniforms.uTint.value.copy(e.o.userData.m.uniforms.uTint.value); if (sl) e.o.position.y -= .5; tintAt(e, p.p, dt); }
  _seenIds.clear(); for (let mi = 0; mi < S.b.mo.length; mi++) { const m = S.b.mo[mi], id = m[0]; _seenIds.add(id); const a = _oldEnt(aMo, id); let rec = S.mo.get(id); if (!rec) { rec = { id, p: [0,0,0] }; S.mo.set(id, rec); } _mix3To(rec.p, a?.[2], m[2], k); rec.k = m[1]; rec.yaw = a ? lerpA(a[3], m[3], K) : m[3]; rec.hp = m[4]; rec.atk = m[5]; rec.sp = a ? Math.hypot(m[2][0]-a[2][0], m[2][2]-a[2][2])*invSpan : 0; }
  if (S.mo.size > _seenIds.size) for (const id of S.mo.keys()) if (!_seenIds.has(id)) S.mo.delete(id);
  _keepEnts(ents.mo, S.mo); for (const m of S.mo.values()) { let e = ents.mo.get(m.id); if (!e) { e = { o: m.k === 'n' ? hunterRig() : mobRig(m.k), ph: Math.random()*6, hp: m.hp }; scene.add(e.o); ents.mo.set(m.id, e); } const f = e.o.userData.m.uniforms.uFlash, j = e.o.userData.j, b = e.o.userData.base; if (m.hp < e.hp) { f.value = .12; e.hp = m.hp; } f.value = Math.max(0, f.value-dt); e.o.position.set(m.p[0], m.p[1], m.p[2]); e.o.rotation.y = m.yaw; e.ph += (m.sp*(m.k === 'c' ? 2.4 : 1.7)+.7)*dt; const w = Math.min(1, m.sp/2+.05), bn = m.k === 'b' || m.k === 'n', amp = (m.k === 'b' ? .45 : .55)*w, freq = bn ? 1 : 1.7; for (let i = 0; i < 4; i++) if (j['leg'+i]) { j['leg'+i].rotation.x = Math.sin(e.ph*freq+(bn ? i*3.14 : _legPh[i]))*amp; } j.body.position.y = b.body[1]+Math.sin(e.ph*2)*.025+(m.k === 's' ? Math.sin(e.ph*.7)*.09 : 0); j.body.rotation.x = m.atk ? .28 : 0; if (j.al) { if (m.k === 'n') { j.head.rotation.z = Math.sin(e.ph*.37)*.22+(Math.random() < .02 ? .5 : 0); j.head.position.y = b.head[1]+Math.sin(e.ph*2)*.04; j.body.rotation.x = .18+(m.atk ? .4 : 0); } const r = m.atk ? -2.0 : m.k === 's' ? -.25+Math.sin(e.ph*.6)*.12 : 0; j.al.rotation.x = r+Math.sin(e.ph)*.3*w; j.ar.rotation.x = r-Math.sin(e.ph)*.3*w; } tintAt(e, m.p, dt); }
  _seenIds.clear(); for (let bi = 0; bi < S.b.bo.length; bi++) { const b = S.b.bo[bi], id = b[0]; _seenIds.add(id); const a = _oldEnt(aBo, id); let rec = S.bo.get(id); if (!rec) { rec = { id, p: [0,0,0] }; S.bo.set(id, rec); } _mix3To(rec.p, a?.[1], b[1], k); rec.yaw = a ? lerpA(a[2], b[2], K) : b[2]; rec.hp = b[3]; rec.st = b[4]; rec.atk = b[5]; rec.size = b[6] || 1; rec.sp = a ? Math.hypot(b[1][0]-a[1][0], b[1][2]-a[1][2])*invSpan : 0; }
  if (S.bo.size > _seenIds.size) for (const id of S.bo.keys()) if (!_seenIds.has(id)) S.bo.delete(id);
  _keepEnts(ents.bo, S.bo); for (const b of S.bo.values()) { let e = ents.bo.get(b.id); if (!e) { e = { o: bossRig(b.id), ph: 0, hp: b.hp, z: 1 }; scene.add(e.o); ents.bo.set(b.id, e); } const u = e.o.userData.m.uniforms.uFlash, au = e.o.userData.m.uniforms.uAura.value; if (b.hp < e.hp-.0005) u.value = .06; e.hp = b.hp; u.value = Math.max(0, u.value-dt*.6); e.ph += dt*(b.st ? 1.6+b.sp*.7 : .7); const j = e.o.userData.j, B = e.o.userData.base; e.z += ((b.st ? 0 : 1)-e.z)*Math.min(1, dt*1.4); const z = e.z; e.o.scale.setScalar(b.size); e.o.position.set(b.p[0], b.p[1]-z*1.15*b.size, b.p[2]); e.o.rotation.y = b.yaw; j.body.rotation.x = z*.35; j.head.position.set(0, B.head[1]-z*1.0+Math.sin(e.ph)*.05, B.head[2]+z*.5); j.head.rotation.x = z*.7; j.jaw.position.set(0, B.jaw[1]-z*1.1, B.jaw[2]+z*.5); j.jaw.rotation.x = z*.7+(b.atk === 1 || b.st === 1 ? .5 : .08); j.leg0.rotation.x = z*-.9+Math.sin(e.ph*1.6)*.4*Math.min(1, b.sp/2); j.leg1.rotation.x = z*-.9-Math.sin(e.ph*1.6)*.4*Math.min(1, b.sp/2); const up = b.atk === 3 ? -2.3 : b.atk === 2 ? -1.7 : z*.2-.12; j.al.rotation.x += (up-j.al.rotation.x)*.14; j.ar.rotation.x += (up-j.ar.rotation.x)*.14; if (b.st) { const rage = b.hp < .45, pu = .66+.34*Math.sin(now*(rage ? .011 : .0055)); if (b.atk === 1) au.set(1.9,.55,.12,.95*pu); else if (b.atk === 2) au.set(1.25,.22,1.95,1.0*pu); else if (b.atk === 3) au.set(2.0,.20,.16,1.15*pu); else if (rage) au.set(1.6,.18,.35,.72*pu); else au.set(.75,.18,1.25,.28*pu); } else au.set(0,0,0,0); _bTintP[0] = b.p[0]; _bTintP[1] = b.p[1]+3*b.size; _bTintP[2] = b.p[2]; tintAt(e, _bTintP, dt); } }
// is the room around this place there to be looked at? Nothing is drawn where the walls are still missing
const built = p => { const k = bkeyAt(p); return !sides.has(k) || !!blocks.get(k)?.done; };

const near = (p, r) => { for (let i = 0; i < locals.length; i++) { const cp = locals[i].cp; if (cp && Math.abs(p[0]-cp[0]) < r && Math.abs(p[1]-cp[1]) < r && Math.abs(p[2]-cp[2]) < r) return true; } return false; }, h1 = n => { const v = Math.sin(n*127.1)*43758.5453; return v-fl(v); };
// gold is ore: small rough cubes of metal, loose or still in the rock. Emerald is dark glass.
let still, coins, gems, coinsS, gemsS; const lo = [0,0,0], _p3 = [0,0,0], _d3 = [0,0,0], _z3 = [0,0,0];
function lit3(x, y, z) { lightAt(x, y+.5, z, lo); return Math.min(1.6, (lo[0]+lo[1]+lo[2])/3)+.02; }
function lit(k, p) { return lit3(p[0], p[1], p[2]); }
let lootNear = [], lootT = 0;
function _heap(c, now, k, p, n, sd, C, Gm) { const l = lit3(p[0], p[1], p[2]); if (k === 'r') {
    // Layered blue steel with brass edging and a pale enamel stripe.
    for (let i = 0; i < 3; i++) {
      const y = p[1]+.045+i*.055, a = sd+i*.12;
      C.add(p[0], y, p[2], .32, .94,.66,.28, l+.15, 0, a, 1.32,.14,1);
      c.add(p[0], y+.022, p[2], .3, .13,.38,.68, l+.23, 0, a, 1.32,.13,1);
    }
    Gm.add(p[0], p[1]+.21, p[2], .27, .54,.87,1, l+.45, 0, sd+.24, .26,.12,1);
    return;
  }
  if (k === 'h') { c.add(p[0], p[1]+.13, p[2], .17, .62,.05,.06, l+.15, 0, sd, 1,1.5,1); c.add(p[0], p[1]+.30, p[2], .07, .75,.62,.40, l, 0, sd, 1,1,1); Gm.add(p[0], p[1]+.14, p[2], .20, 1,.10,.12, l+.4, 0, sd, 1,1.3,1); return; } if (k === 'a') { c.add(p[0], p[1]+.12, p[2], .34, .30,.26,.18, l, 0, sd, 1.3,.66,.75); c.add(p[0], p[1]+.24, p[2], .34, .20,.17,.12, l, 0, sd, 1.32,.10,.78); for (let i = 0; i < 4; i++) C.add(p[0]+(i-1.5)*.08, p[1]+.30, p[2], .07, 1,.70,.32, l, 1.57, sd, 1,2.4,1); return; }
  if (k === 'k') { const y = p[1]+.17, b = 1+.05*Math.max(0, Math.sin(now*.0065))**6; c.add(p[0], p[1]+.02, p[2], .46, .16,.09,.05, l, 0, sd, 1,.1,1); Gm.add(p[0]-.07, y+.03, p[2], .30*b, 1,.06,.20, l+.5, .2, sd, 1,1.2,.8); Gm.add(p[0]+.07, y, p[2], .30*b, .95,.05,.25, l+.5, -.2, sd, 1,1.3,.8); return; } if (k === 'u') { const f = (n%100)/12, y = p[1], cs = Math.cos(sd), sn = Math.sin(sd); c.add(p[0], y+.12, p[2], .34, .20,.12,.07, l, 0, sd, 2.6,.7,1); c.add(p[0]-cs*.36, y+.12, p[2]+sn*.36, .36, 1,.72,.28, l*1.4+.1, 0, sd, .14,.72,1); c.add(p[0]+cs*.36, y+.12, p[2]-sn*.36, .36, 1,.72,.28, l*1.4+.1, 0, sd, .14,.72,1); Gm.add(p[0], y+.27, p[2], .12, .62+f*.3,.22,1-f*.3, l+.6, 0, sd, 1,.6,1); return; }
  if (k === 'e') { const q = Math.min(9, 1+n); for (let i = 0; i < q; i++) { const a = h1(i*2.1+sd)*6.28, r = i ? .11+.17*h1(i*3.3+sd) : 0, s = i ? .10+.09*h1(i*7.7+sd) : .20+Math.min(.12, n*.014); Gm.add(p[0]+Math.cos(a)*r, p[1]+s*.42, p[2]+Math.sin(a)*r, s, .10,.92+.2*h1(i),.46, l+.10, .5*h1(i*5)+(i ? 1.0 : .22), a*3, 1,1.12,1); } return; }
  const q = Math.min(26, 6+n), wide = .15+Math.min(.22, n*.012); for (let i = 0; i < q; i++) { const a = h1(i+sd)*6.28, t = Math.sqrt(h1(i*3.3+sd)), r = wide*t, s = .115+.03*h1(i*7.7+sd), top = Math.max(0, 1-t)*Math.min(.17, n*.012+.02); C.add(p[0]+Math.cos(a)*r, p[1]+.012+top*h1(i*1.7)+.006*(i%4), p[2]+Math.sin(a)*r, s, 1,.72+.08*h1(i),.26, l, (h1(i*5.1)-.5)*(i%5 ? .5 : 2.2), a*5, 1,1,1); } for (let i = 0; i < Math.min(4, (n-9)/6); i++) { const a = h1(i*9+sd)*3.14; c.add(p[0]+(h1(i+sd)-.5)*.3, p[1]+.05+.075*(i%2), p[2]+(h1(i*4+sd)-.5)*.3, .13, 1,.74,.30, l*1.5+.2, 0, a, 2.1,.62,1); } }
function drawCubes(dt, now) { let c = cubes; c.begin(); coins.begin(); gems.begin();
  if (now-lootT > 400) { lootT = now; lootNear.length = 0; const loot = L.w.loot; for (let i = 0; i < loot.length; i++) { const l = loot[i]; if (l.k !== 'w' && l.k !== 'j' && !S.taken.has(i) && near(l.p, 32) && built(l.p)) lootNear.push(i); } c = still; c.begin(); coinsS.begin(); gemsS.begin();
    for (let li0 = 0; li0 < lootNear.length; li0++) { const i = lootNear[li0], l = loot[i]; if (S.taken.has(i)) continue; if (!l.vein) { _heap(c, now, l.k, l.p, l.n, i, coinsS, gemsS); continue; } const hp = (S.veins[i] ?? 60)/60, li = lit3(l.p[0], l.p[1], l.p[2]); // what somebody stacked here and never came back for
      const em = l.k === 'e', y = l.p[1], t = h1(i)*.5-.25, C0 = Math.cos(t), S0 = Math.sin(t), px = l.p[0], pz = l.p[2];
      // a pallet: three bearers and five boards
      c.add(px-.42*S0, y+.05, pz-.42*C0, 1, .30,.21,.13, li, 0, t, 1.04,.10,.09); c.add(px, y+.05, pz, 1, .30,.21,.13, li, 0, t, 1.04,.10,.09); c.add(px+.42*S0, y+.05, pz+.42*C0, 1, .30,.21,.13, li, 0, t, 1.04,.10,.09);
      for (let j = 0; j < 5; j++) { const u = (j-2)*.225; c.add(px+u*C0, y+.115, pz-u*S0, 1, .36+.05*h1(j+i),.26,.16, li, 0, t, .17,.03,1.0); }
      if (em) { // an open case of cut stones in their rows
        c.add(px, y+.19, pz, 1, .11,.09,.08, li, 0, t, .92,.12,.70);
        c.add(px+.35*S0, y+.22, pz+.35*C0, 1, .22,.15,.10, li, 0, t, .96,.20,.04); c.add(px-.35*S0, y+.22, pz-.35*C0, 1, .22,.15,.10, li, 0, t, .96,.20,.04); c.add(px+.46*C0, y+.22, pz-.46*S0, 1, .22,.15,.10, li, 0, t, .04,.20,.74); c.add(px-.46*C0, y+.22, pz+.46*S0, 1, .22,.15,.10, li, 0, t, .04,.20,.74);
        const n = Math.ceil(24*hp); for (let j = 0; j < n; j++) { const u = (j%6-2.5)*.145, v = (fl(j/6)-1.5)*.155; gemsS.add(px+u*C0+v*S0, y+.295, pz-u*S0+v*C0, 1, .10,.92+.12*h1(j),.46, li+.12, 0, t+.785, .10,.11,.10); } }
      else { // bars, laid crosswise layer on layer
        const n = Math.ceil(28*hp); for (let j = 0; j < n; j++) { const Lv = fl(j/8), k = j%8, a = (k%4-1.5)*.155, b = (k < 4 ? -.21 : .21)*(1-.1*Lv), u = Lv%2 ? b : a, v = Lv%2 ? a : b; c.add(px+u*C0+v*S0, y+.165+Lv*.075, pz-u*S0+v*C0, 1, 1,.72,.25, li*1.5+.10, 0, t+(Lv%2 ? 1.5708 : 0), .135,.066,.36); } } } c.end(); coinsS.end(); gemsS.end(); c = cubes; }
  for (const [, d] of S.dr) { d.t += dt*2.2; if (!near(d.p, 30) || !built(d.p)) continue; const k = Math.min(1, d.t); _p3[0] = d.f[0]+(d.p[0]-d.f[0])*k; _p3[1] = d.f[1]+(d.p[1]-d.f[1])*k+Math.sin(k*Math.PI)*1.2; _p3[2] = d.f[2]+(d.p[2]-d.f[2])*k; _heap(c, now, d.k, _p3, d.k === 'u' ? d.n : Math.min(8, d.n), d.p[0]*9, coins, gems); } coins.end(); gems.end();
  for (let si = 0; si < S.sh.length; si++) { const s = S.sh[si], e = Math.min(.12, (now-s.t)/1000); _p3[0] = s.p[0]+s.v[0]*e; _p3[1] = s.p[1]+s.v[1]*e; _p3[2] = s.p[2]+s.v[2]*e; if (near(_p3, 50)) { if (s.k === 'r') { const sp = now*.016; c.add(_p3[0], _p3[1], _p3[2], .09, .24,.28,.22, .35, sp, sp*.7, .65, 2.2, .65); c.add(_p3[0], _p3[1]+.11, _p3[2], .055, 1.0,.82,.30, 2.8, sp, sp, 1,1,1); } else { const fire = s.k === 'f', cr = fire ? .65 : .36, cg = fire ? .24 : .12, cb = fire ? .06 : .62, gl = fire ? 1.8 : 1.1, rk = s.k === 'o' ? .20 : .12; for (let i = 0; i < (compact ? 6 : 9); i++) { const a = h1(i)*6.28+now*.004, r = rk*h1(i*3.1); c.add(_p3[0]+Math.cos(a)*r, _p3[1]+(h1(i*5.3)-.5)*r*2, _p3[2]+Math.sin(a)*r, .05+.08*h1(i*7.7), cr, cg, cb, gl, a, a*2); } } } }
  for (let i = bits.length-1; i >= 0; i--) { const b = bits[i]; b.t -= dt; if (b.t <= 0) { bits[i] = bits[bits.length-1]; bits.pop(); continue; } const bp = b.p, bv = b.v; bv[1] -= 18*dt; for (let a = 0; a < 3; a++) { const o = bp[a]; bp[a] += bv[a]*dt; if (world.at(bp[0], bp[1], bp[2])) { bp[a] = o; bv[a] *= -.3; bv[(a+1)%3] *= .7; bv[(a+2)%3] *= .7; } } c.add(bp[0], bp[1], bp[2], b.s*Math.min(1, b.t*2), b.c[0], b.c[1], b.c[2], .5, b.r, b.r); }
  for (let i = tr.length-1; i >= 0; i--) { const q = tr[i]; q.t -= dt; if (q.t <= 0) { tr[i] = tr[tr.length-1]; tr.pop(); continue; } const dx = q.b[0]-q.a[0], dy = q.b[1]-q.a[1], dz = q.b[2]-q.a[2], n = Math.hypot(dx, dy, dz), f = Math.min(1, 1.2-q.t/.06); c.add(q.a[0]+dx*f, q.a[1]+dy*f, q.a[2]+dz*f, .02, 1,.9,.7, 2.5, -Math.asin(dy/n), Math.atan2(dx, dz), 1,1,30); } vfx.drawCubesInto(c); c.end(); }
function drawSoft(now) { const t = now/1000, q = soft; q.begin(); for (let li0 = 0; li0 < locals.length; li0++) { const l = locals[li0]; if (l.eye && !l.dead && l.shop < 0 && l.guns[l.w]?.userData.on) { fwdTo(l.yaw, l.pitch, _d3); const h = world.ray(l.eye, _d3, 70), dist_ = Math.max(.3, h.t-.06), k = l.hitT > 0; q.add(l.eye[0]+_d3[0]*dist_, l.eye[1]+_d3[1]*dist_, l.eye[2]+_d3[2]*dist_, (k ? .030 : .014)+dist_*(k ? .008 : .0042), k ? 6 : 3.2, k ? 5 : .25, k ? 4 : .12, .9); } }
  for (let si = 0; si < slides.length; si++) { const s = slides[si], e = s.C[s.n-1]; if (!near(e, 30)) continue; const d = s.T[s.n-1], l = lit3(e[0]+d[0], e[1]-2, e[2]+d[2]); const nSp = compact ? 10 : 18; for (let i = 0; i < nSp; i++) { const a = h1(i), b = h1(i*3.7+.3), ph = (t*.8+b)%1; q.add(e[0]+d[0]*(ph*2.6+.3)+(a-.5)*1.5, e[1]-1.6-ph*ph*2.2+a*.3, e[2]+d[2]*(ph*2.6+.3)+(b-.5)*1.5, i%3 ? .05+a*.06 : .8+ph*1.4, l*.8, l*.85, l*.9, (i%3 ? .75 : .06)*(1-ph)); } }
  for (const p of S.pl.values()) if (p.f & 4 && !(p.dead > 0)) { const v = mine(p.pid)?.body?.v || _z3, n = Math.hypot(v[0], v[1], v[2]) || 1, vx = v[0]/n, vz = v[2]/n, l = lit3(p.p[0], p.p[1], p.p[2]); const nWk = compact ? 8 : 14; for (let i = 0; i < nWk; i++) { const a = h1(i), b = h1(i+40), ph = (t*2.6+b)%1, sd = i%2 ? 1 : -1; q.add(p.p[0]+vx*(1.6-ph*2.4)-vz*sd*(.4+ph*(.5+a)), p.p[1]+.12+Math.sin(ph*3.1)*(.2+a*.4), p.p[2]+vz*(1.6-ph*2.4)+vx*sd*(.4+ph*(.5+a)), .03+a*.06, l, l*1.03, l*1.06, .75*(1-ph)); } }
  for (let si = 0; si < S.sh.length; si++) { const s = S.sh[si]; if (s.k !== 'r') continue; const e = Math.min(.12, (now-s.t)/1000); q.add(s.p[0]+s.v[0]*e, s.p[1]+s.v[1]*e+.08, s.p[2]+s.v[2]*e, .32+.10*Math.sin(now*.04), 1.8, .95, .30, 0); }
  for (const b of S.bo.values()) if (b.st && near(b.p, 56)) { const sz = b.size || 1, rage = b.hp < .45, pu = .72+.28*Math.sin(now*(rage ? .011 : .005)); q.add(b.p[0], b.p[1]+2.2*sz, b.p[2], (b.atk ? 2.9 : 2.1)*sz, b.atk === 1 ? 1.5*pu : rage ? 1.4*pu : .75*pu, b.atk === 1 ? .45*pu : .16*pu, b.atk === 2 ? 1.6*pu : rage ? .28*pu : 1.1*pu, 0); }
  for (let i = 0; i < flashes.length; i++) { const f = flashes[i], k = f.t/f.T; q.add(f.p[0], f.p[1], f.p[2], f.r*.22, f.c[0]*k, f.c[1]*k, f.c[2]*k, 0); } vfx.drawSoftInto(q); q.end(); }
// ------------------------------------------------ playing
let _liftDyn = null, _wonDyn = null;
function boxes(dt) { const lifts = L.w.lifts; if (!_liftDyn) _liftDyn = lifts.map(l => ({ x: l.x, y: [l.y0-.3, l.y0], z: l.z })); world.dyn.length = 0;
  for (let i = 0; i < lifts.length; i++) { const l = lifts[i], q = S.li[i], o = q.y; if (q.dir) q.y = Math.max(l.y0, Math.min(l.y1, q.y+q.dir*l.speed*dt)); if (q.want !== undefined) { const e = q.want-q.y; q.y += Math.abs(e) > 4 ? e : e*Math.min(1, dt*(q.dir ? 2 : 10)); } liftM[i].position.y = q.y; for (let j = 0; j < locals.length; j++) { const b = locals[j].body; if (!b || b.sl) continue; if (b.p[0] > l.x[0]-.1 && b.p[0] < l.x[1]+.1 && b.p[2] > l.z[0]-.1 && b.p[2] < l.z[1]+.1 && (Math.abs(b.p[1]-o) < .5 && b.v[1] <= .1 || b.p[1] < q.y && b.p[1]+b.h > q.y-.3)) { b.p[1] = q.y+.001; b.ground = true; b.v[1] = 0; } } const ld = _liftDyn[i]; ld.y[0] = q.y-.3; ld.y[1] = q.y; world.dyn.push(ld); }
  if (S.w?.won) { if (!_wonDyn) { const e = lifts[0], cx = (e.x[0]+e.x[1])/2, cz = (e.z[0]+e.z[1])/2; _wonDyn = { x: [cx-15,cx+15], y: [e.y1-7,e.y1], z: [cz-15,cz+15] }; } world.dyn.push(_wonDyn); }
  const uses = L.w.uses; for (let i = 0; i < uses.length; i++) { const u = uses[i], g = useM[u.id]; if (u.kind === 'chest') { const h = g.userData.j.h.rotation, w = g.userData.want || 0; if (h.x !== w) h.x = Math.abs(h.x-w) < .01 ? w : h.x+(w-h.x)*Math.min(1, dt*6); } else if (u.kind === 'heart') g.scale.setScalar(1.5+.09*Math.max(0, Math.sin(U.uTime.value*2.6))**8); else if (u.kind === 'idol') g.rotation.y += dt*.35; }
  const doors = L.w.doors, nowB = performance.now(); for (let i = 0; i < doors.length; i++) { const d = doors[i], m = doorM[d.id], w = S.open[d.id] ? m.userData.y+m.userData.h-.08 : m.userData.y, e = w-m.position.y; if (e) m.position.y = Math.abs(e) < .01 ? w : m.position.y+Math.sign(e)*Math.min(Math.abs(e), dt*(m.userData.h > 5 ? 2.2 : 6.5)); { const q = m.userData, k = (nowB-(q.shake || -1e9))/1000; if (k < .7 || q.was) { const ax = d.x[1]-d.x[0] < d.z[1]-d.z[0] ? 'x' : 'z'; m.position[ax] = (d[ax][0]+d[ax][1])/2+(k < .6 ? Math.sin(k*70)*.022*(1-k/.6) : 0); q.was = k < .7; } } if (!S.open[d.id]) { for (let j = 0; j < locals.length; j++) { const b = locals[j].body; if (b && Math.abs(d.x[0]-b.p[0]) < 44 && Math.abs(d.z[0]-b.p[2]) < 44 && Math.abs(d.y[0]-b.p[1]) < 24) { world.dyn.push(d); break; } } } } }
// what this place sounds like: the room you stand in, and what is close
const FEET = { 2: 'st_tile', 16: 'st_tile', 35: 'st_tile', 41: 'st_tile', 42: 'st_tile', 47: 'st_tile', 3: 'st_metal', 6: 'st_metal', 24: 'st_metal', 46: 'st_metal', 9: 'st_wood', 18: 'st_wood', 32: 'st_carpet', 37: 'st_carpet', 38: 'st_carpet', 33: 'st_grass', 34: 'st_grass', 43: 'st_grass' }; // what a foot sounds like on it
// things that happen somewhere else in the building. 1:1 photorealistic HVAC, pipes, drains & facility life (eerie far* ONLY in Nightmare/dark!)
let farT = 25e3; function elsewhere(h, now) { if (now < farT || h.slide > 0 || h.boss) return; farT = now+(15+Math.random()*38)*1e3/(.65+h.dark); const pan = Math.random()*1.6-.8; const roll = Math.random(); if (h.lava > .35 && roll < .42) snd.sfx(Math.random() < .5 ? 'lava_hiss' : 'steam_burst', .34*h.lava+.16, h.lavaPos || [pan, null]); else if (h.water > .22 && roll < .30) snd.sfx(Math.random() < .55 ? 'drip' : 'drain_gurgle', .34, h.waterPos || [pan, null]); else if (h.lit > .25 && roll < .58) { const facility = ['vent', 'duct_hum', 'pipe_creak', 'metal_ping', 'water_pipe_flow', 'vent_rattle', 'tube', 'distant_door_thud']; snd.sfx(facility[(Math.random()*facility.length)|0], .26 + Math.random()*.14, [pan, null]); } else if (roll < .15) snd.sfx('wind', .3, [pan, null]); else if (h.nightmare || h.dark > .55) snd.sfx('far'+(1+Math.floor(Math.random()*6)), .18+.32*h.dark*Math.random(), [pan, null]); else snd.sfx(Math.random() < .5 ? 'pipe_creak' : 'distant_door_thud', .24, [pan, null]); }
const SOFT = { 32: .7, 33: .9, 34: .7, 37: .8, 38: .75, 43: .8 }; // floors that swallow sound: mats, hay, soil, carpet, grass
// Physically based PBR wall absorption LUT derived directly from Harmony 0.6.0's DUNGEON_PBR_MATERIAL_MAP (zero copied constants!)
const SOAK = new Float32Array(256).fill(.08);
for (const idStr of Object.keys(DUNGEON_PBR_MATERIAL_MAP)) { const id = Number(idStr) | 0; if (id > 0 && id < 256) SOAK[id] = resolvePbrMaterial(id).alphaMid; }
const echo = march((x, y, z) => { const c = L.cell(fl(x*2), fl(y*2), fl(z*2)); return c === 0 || c === 255 ? null : SOAK[c]; }), blocked = (x, y, z) => { const c = L.cell(fl(x*2), fl(y*2), fl(z*2)); return c === 0 || c === 255 ? 0 : 1; }; let rays = null, raysT = 0, raysX = 1e9, raysY = 1e9, raysZ = 1e9, raysRoom = -2, raysSub = -1;
let hearT = 0, inRoom = null, audioRoomId = null, speakerPos = null, stepB = 0; function hear(v) { const l = locals.find(l => l.cp); if (!l) return { water: 0, waterCoverage: 0, slide: 0, lit: 0, dark: 0, ice: 0, lava: 0, fall: 0, big: 0, wind: 0, submerged: 0, nightmare: !!S.w?.nightmare }; const p = l.cp, tn = performance.now(); const right = [-Math.cos(l.yaw), Math.sin(l.yaw)]; snd.setListener(p, right); const ins = b => p[0] > b[0]-.6 && p[0] < b[1]+.6 && p[1] > b[2]-1.2 && p[1] < b[3]+.5 && p[2] > b[4]-.6 && p[2] < b[5]+.6; const roomHit = (inRoom && ins(inRoom.b)) ? inRoom : L.w.rooms.find(q => ins(q.b)) || null; if (roomHit && roomHit !== inRoom) {
      inRoom = roomHit;
      audioRoomId = L.w.rooms.indexOf(roomHit);
      const bounds = roomHit.b;
      speakerPos = [(bounds[0]+bounds[1])/2, bounds[3]-.35, (bounds[4]+bounds[5])/2];
    } const curRoom = roomHit || inRoom; const b = curRoom?.b || [0,5,0,5,0,5], D3 = [Math.max(1.5, b[1]-b[0]), Math.max(2.0, b[3]-b[2]), Math.max(1.5, b[5]-b[4])], floorArea = Math.max(1, D3[0]*D3[2]), vol = D3[0]*D3[1]*D3[2], g = lightAt(...p, []), off = gloom(p[1]) < .5, li = off ? 0 : Math.min(1, g[1]*1.4); let wa = 0, la = 0, fa = 0, waterArea = 0, submerged = false, headUnder = false, waterPos = null, lavaPos = null; for (const q of L.w.water) { if (Math.abs(q.y-p[1]) > 14) continue; const cx = Math.max(q.b[0], Math.min(p[0], q.b[1])), cz = Math.max(q.b[2], Math.min(p[2], q.b[3])); const d = Math.hypot(cx-p[0], cz-p[2])+Math.abs(q.y-p[1])*.5, k = Math.max(0, 1-d/14); if (q.k === 1) { if (k > la) { la = k; lavaPos = [cx, q.y, cz]; } } else {
      const wk = Math.sqrt(k); if (wk > wa) { wa = wk; waterPos = [cx, q.y, cz]; }
      if (q.y >= b[2]-1.5 && q.y <= b[3]+1.0) { const ox = Math.max(0, Math.min(q.b[1], b[1])-Math.max(q.b[0], b[0])), oz = Math.max(0, Math.min(q.b[3], b[5])-Math.max(q.b[2], b[4])); if (ox > 0 && oz > 0) waterArea += ox*oz; }
      const feet = l.body?.p;
      if (feet && feet[1] < q.y-.08 && feet[1] > q.y-4 && feet[0] > q.b[0] && feet[0] < q.b[1] && feet[2] > q.b[2] && feet[2] < q.b[3]) submerged = true;
      if (p[1] < q.y-.04 && p[1] > q.y-5 && p[0] > q.b[0] && p[0] < q.b[1] && p[2] > q.b[2] && p[2] < q.b[3]) headUnder = true;
    } }
    if (headUnder && !l.headUnder) snd.sfx('submerge', .78);
    else if (!headUnder && l.headUnder) { snd.sfx('emerge', .72); snd.sfx('swim_breath', .72); }
    l.headUnder = headUnder;
    if (submerged && !l.inWater && !l.body?.sl && tn > (l.lastSplash || 0)+650) {
      snd.sfx('splash', .68);
      l.lastSplash = tn;
    }
    if (submerged && !l.body?.sl && l.body) {
      const spW = Math.hypot(l.body.v[0], l.body.v[2]);
      if (spW > 1.0 && tn > (l.lastSwim || 0)+560) { snd.sfx('swim_stroke', Math.min(.78, .35 + spW * .08)); l.lastSwim = tn; }
      else if (spW <= 1.0 && tn > (l.lastSwim || 0)+1350) { snd.sfx('tread_water', .38); l.lastSwim = tn; }
    }
    l.inWater = submerged;
    const curRoomId = roomHit ? audioRoomId : -1, curSub = (submerged || headUnder) ? 1 : 0;
    const probeMoved = (p[0]-raysX)**2 + (p[1]-raysY)**2 + (p[2]-raysZ)**2 >= 0.5625;
    if (curRoomId !== raysRoom || curSub !== raysSub || (tn - raysT > (compact ? 750 : 450) && probeMoved)) {
      raysT = tn; raysX = p[0]; raysY = p[1]; raysZ = p[2]; raysRoom = curRoomId; raysSub = curSub;
      try { rays = probe(echo, p[0], p[1], p[2]); if (rays?.walls) { const fbMat = curRoom?.m?.[1] || 4; for (let wi = 0; wi < rays.walls.length; wi++) { const w = rays.walls[wi], c = L.cell(fl((p[0]+w[2]*w[0])*2), fl((p[1]+w[3]*w[0])*2), fl((p[2]+w[4]*w[0])*2)); w[5] = (c && c !== 255) ? c : fbMat; } } } catch { rays = null; }
    }
    for (const q of slides) { const e = q.C[q.n-1], d = dist(e, p); if (d < 16) fa = Math.max(fa, 1-d/16); }
    const th = curRoom?.th, mArr = curRoom?.m, sl = l.body?.sl, op = sl ? !!slides[sl.k]?.open[Math.min(slides[sl.k].n-1, Math.floor(sl.s*2))] : false;
    let foli = 0, wood = 0, met = 0, iceM = 0, snowM = 0, mTot = 0;
    const tallyMat = id => { const k = DUNGEON_PBR_MATERIAL_MAP[id | 0]; if (!k) return; mTot++; if (k === 'foliage_canopy' || k === 'soil_moss') foli++; else if (k === 'wood_oak' || k === 'wood_hollow') wood++; else if (k === 'steel_plate' || k === 'galvanized_duct' || k === 'aluminum_grate' || k === 'copper_pipe') met++; else if (k === 'ice_glacial') iceM++; else if (k === 'snow_packed') snowM++; };
    if (Array.isArray(mArr)) for (let i = 0; i < mArr.length; i++) tallyMat(mArr[i]);
    if (rays?.walls) for (let i = 0; i < rays.walls.length; i++) tallyMat(rays.walls[i][5]);
    const invM = mTot ? 1/mTot : 0;
    const isOrchardSky = !!(curRoom && ((curRoom.garden && (D3[1] > 24 || mArr?.[2] === 20 || mArr?.[2] === 22)) || (th === 'sky' && D3[1] > 16)));
    const canopy = Math.min(1, (curRoom?.garden ? .85 : 0) + foli*invM*1.1);
    const wooden = Math.min(1, wood*invM*1.2 + (th === 'library' ? .65 : th === 'castle' ? .32 : 0));
    const works = Math.min(1, (th === 'works' || th === 'ghost-factory' ? 1 : 0) + met*invM*.55);
    const ice = Math.min(1, (th === 'ice' ? 1 : 0) + iceM*invM*.85);
    const w = p[1] > 100 ? 1 : isOrchardSky ? .42 : th === 'sky' ? .58 : 0;
    const openVal = p[1] > 100 ? 1 : sl ? (op ? 1 : 0) : Math.min(1, Math.max(rays?.open || 0, isOrchardSky ? .45 : 0, th === 'sky' ? .55 : 0));
    const snow = Math.min(1, snowM*invM*1.3 + (th === 'ice' && openVal > .35 ? .55 : 0));
    const rain = canopy > .15 && wa > .15 ? Math.min(1, canopy*wa*(D3[1] > 12 ? .65 : .28)) : 0;
    const waterCoverage = Math.min(1, waterArea/floorArea);
    const roomMaterials = Array.isArray(mArr) && mArr.length ? { floor: mArr[0] || 4, walls: mArr[1] || mArr[0] || 4, ceiling: mArr[2] || mArr[1] || 4 } : null;
    const soft = SOFT[mArr?.[0]] ?? (mArr?.[0] ? Math.min(1, resolvePbrMaterial(mArr[0]).alphaMid*.95) : 0);
    const depth = Math.min(1, Math.max(0, zoneOf(p[1])/2)), depthM = Math.max(0, -p[1]), altitude = p[1] > 100 ? Math.max(24, p[1]-90) : Math.max(0, D3[1]-3);
    return { roomId: roomHit && !sl ? audioRoomId : null, speakerPos, size: sl && !op ? 4 : Math.cbrt(vol), dims: roomHit && !sl ? D3 : null, roomMaterials, soft: sl ? 0 : soft, open: openVal, water: wa, waterCoverage, slide: v, slideBank: sl ? Math.max(-1, Math.min(1, sl.th || 0)) : 0, lit: li, dark: 1-li, ice, works, boss: snd.mood.boss, lava: la, steam: Math.min(1, la*(.55+wa*.45)), fall: fa*.8, big: Math.min(1, Math.max(0, Math.log10(vol/90)/2.3)), wind: w, canopy, rain, snow, wooden, depth, depthM, altitude, submerged: headUnder ? 1 : 0, nightmare: !!S.w?.nightmare, compact: compact || (weak && touch), probe: p[1] < 100 ? rays : null, right, listenerPos: p, listenerRight: right, waterPos, lavaPos }; }
const fwd = (y, p) => [Math.sin(y)*Math.cos(p), Math.sin(p), Math.cos(y)*Math.cos(p)], fwdTo = (y, p, o) => { const cp = Math.cos(p); o[0] = Math.sin(y)*cp; o[1] = Math.sin(p); o[2] = Math.cos(y)*cp; return o; };
function targets(l, o) { const r = []; for (const m of S.mo.values()) { if (m.k === 'c') r.push(['m', m.id, [m.p[0], m.p[1]+.62, m.p[2]], .5, 1]); else if (m.k === 's') r.push(['m', m.id, [m.p[0], m.p[1]+1.2, m.p[2]], .5, 1], ['m', m.id, [m.p[0], m.p[1]+1.95, m.p[2]], .22, 1.8]); else r.push(['m', m.id, [m.p[0], m.p[1]+1.5, m.p[2]], .9, 1], ['m', m.id, [m.p[0]+Math.sin(m.yaw)*.4, m.p[1]+2.15, m.p[2]+Math.cos(m.yaw)*.4], .28, 1.8]); } for (const b of S.bo.values()) {
    const s = b.size;
    r.push(['b', b.id, [b.p[0], b.p[1]+2.3*s, b.p[2]], 1.3*s, 1],
      ['b', b.id, [b.p[0]+Math.sin(b.yaw)*s, b.p[1]+(b.st ? 3.6 : 1.6)*s, b.p[2]+Math.cos(b.yaw)*s], .75*s, 1.6]);
    if (s > 1) r.push(['b', b.id, [b.p[0], b.p[1]+.7*s, b.p[2]], .75*s, 1]);
  } if (S.w?.pvp) for (const p of S.pl.values()) if (p.pid !== l.pid && !(p.dead > 0)) r.push(['p', p.pid, [p.p[0], p.p[1]+1, p.p[2]], .5, 1]); L.w.loot.forEach((v, i) => { if (v.vein && !S.taken.has(i) && dist(v.p, o) < 60) r.push(['l', i, [v.p[0], v.p[1]+.55, v.p[2]], .7, 1]); }); for (const cr of S.w?.crates || []) { const cm = crateM.get(cr.id); if (!cr.broken && !cm?.userData?.gone && dist(cr.p, o) <= 48) r.push(['c', cr.id, [cr.p[0], cr.p[1]+.5, cr.p[2]], .48, 1]); } return r.filter(t => dist(t[2], o) < 75); }
function assist(l, o, d, tg) { let best = null, ba = l.src === 'pad' || touch ? .115 : track ? .10 : 0; for (const t of tg) { const v = [t[2][0]-o[0], t[2][1]-o[1], t[2][2]-o[2]], n = Math.hypot(...v), a = Math.acos(Math.min(1, (v[0]*d[0]+v[1]*d[1]+v[2]*d[2])/n))-t[3]*.5/n; if (a < ba && world.ray(o, v.map(q => q/n), n).t > n-t[3]-.2) { ba = a; best = v.map(q => q/n); } } return best; }
// an axe or a fist: whatever stands close in front of you
function strike(l, d) { const axe = l.data.abil & 16, o = l.eye; l.cd = axe ? .58 : .40; l.swing = 1; snd.sfx(axe ? 'axe_swing' : 'melee', axe ? .85 : .65); setTimeout(() => { if (l.dead || !l.pid) return; let hit = null, bd = 9; for (const t of targets(l, o)) { if (t[0] === 'l') continue; const v = [t[2][0]-l.eye[0], t[2][1]-l.eye[1], t[2][2]-l.eye[2]], n = Math.hypot(...v), q = fwd(l.yaw, l.pitch), reach = t[0] === 'b' ? 4.6 : 2.5; if (n < reach && (v[0]*q[0]+v[1]*q[1]+v[2]*q[2])/n > .55 && n < bd) { bd = n; hit = t; } }
    if (hit?.[0] === 'c') { send({ t: 'crate', pid: l.pid, id: hit[1] }); return; }
    if (hit) { send({ t: 'melee', pid: l.pid, d: d.map(v => +v.toFixed(3)), h: [[hit[0], hit[1], 1]] }); burst(hit[2], '#2a0606', 9, 3.4); snd.sfx('melee_hit', axe ? .9 : .72); l.hitT = .1; l.shake = Math.min(1, l.shake+.22); } else { const h = world.ray(l.eye, fwd(l.yaw, l.pitch), 1.9); if (h.c) { const q = fwd(l.yaw, l.pitch), e = [0,1,2].map(k => l.eye[k]+q[k]*h.t+h.n[k]*.04); burst(e, '#8f9290', 6, 2); snd.sfx('land', .7); l.shake = Math.min(1, l.shake+.12); } } }, axe ? 170 : 110); }
const _wHit = [0, 0, 0], _wUp = [0, 1, 0];
function rayWater(o, d, maxT, out) { if (Math.abs(d[1]) < 1e-4) return -1; let best = maxT; for (let i = 0; i < waterPools.length; i++) { const q = waterPools[i], t = (q.y-o[1])/d[1]; if (t <= .1 || t >= best) continue; const x = o[0]+d[0]*t, z = o[2]+d[2]*t, b = q.b; if (x >= b[0] && x <= b[1] && z >= b[2] && z <= b[3]) { best = t; out[0] = x; out[1] = q.y; out[2] = z; } } return best < maxT ? best : -1; }
function startReload(l) {
  const p = l.data, w = l.w;
  if (!p || w >= 3 || !p.guns[w]) return false;
  if (l.rel > 0 && l.relW === w) return false;
  const cap = MAG_CAP[w], cur = p.mag ? p.mag[w] : 0;
  if (cur >= cap) return false;
  if (w > 0 && p.ammo[w] <= 0) { l.cd = .3; snd.sfx('empty', .75); return false; }
  l.rel = l.relDur = RELOAD_TIME[w];
  l.relW = w;
  l.ammoKey = '';
  snd.sfx('reload', .88);
  send({ t: 'reload', pid: l.pid, w });
  return true;
}
function shoot(l, d0) { const p = l.data, w = l.w; if (!p?.guns[w]) return; if (l.rel > 0 && l.relW === w) return;
  if (w < 3) {
    const mag = p.mag ? p.mag[w] : (w === 0 ? MAG_CAP[0] : p.ammo[w]);
    if (mag <= 0) {
      if (w === 0 || p.ammo[w] > 0) { startReload(l); return; }
      l.cd = .3; snd.sfx('empty', .75);
      const n = [2,1,0].find(k => p.guns[k] && (k === 0 || (p.mag?.[k] || 0) > 0 || p.ammo[k] > 0));
      if (n !== undefined) l.w = n;
      return;
    }
    if (p.mag) p.mag[w] = Math.max(0, p.mag[w] - 1);
  } else if (p.ammo[3] <= 0) {
    l.cd = .3; snd.sfx('empty', .75);
    const n = [2,1,0].find(k => p.guns[k] && (k === 0 || (p.mag?.[k] || 0) > 0 || p.ammo[k] > 0));
    if (n !== undefined) l.w = n;
    return;
  } else p.ammo[3]--;
  l.cd = RATE[w]; l.kick = 1; l.shake = Math.min(1, l.shake+[.03,.22,.05,.3][w]); const o = l.eye, tg = targets(l, o), dir = assist(l, o, d0, tg) || d0, hits = new Map(), ends = [], r = [-Math.cos(l.yaw), 0, Math.sin(l.yaw)], muz = [0,1,2].map(i => o[i]+d0[i]*.5+r[i]*.16-(i === 1 ? .16 : 0));
  if (w < 3) { vfx.muzzleFlash(w, muz, dir); for (let i = 0; i < PEL[w]; i++) { const s = SPREAD[w], a = Math.random()*6.28, q = Math.sqrt(Math.random())*s; let d = [dir[0]+Math.cos(a)*q, dir[1]+Math.sin(a)*q, dir[2]+Math.cos(a+2)*q]; const n = Math.hypot(...d); d = d.map(v => v/n); const h = world.ray(o, d, 110); let t = h.t, hit = null; for (const g of tg) { const v = [g[2][0]-o[0], g[2][1]-o[1], g[2][2]-o[2]], b = v[0]*d[0]+v[1]*d[1]+v[2]*d[2], c = v[0]**2+v[1]**2+v[2]**2-b*b; if (b < 0 || c > g[3]**2) continue; const x = Math.max(.1, b-Math.sqrt(g[3]**2-c)); if (x < t) { t = x; hit = g; } } const wt = rayWater(o, d, t, _wHit); const e = [0,1,2].map(k => o[k]+d[k]*t); ends.push(e.map(v => +v.toFixed(2))); if (i < 3) vfx.spawnTracer(muz[0], muz[1], muz[2], e[0], e[1], e[2], w === 1 ? 1.4 : 1.2, w === 1 ? .95 : .82, w === 1 ? .52 : .38, w === 1 ? .06 : .04, w === 1 ? .10 : .08); if (wt > 0) { vfx.impact(_wHit, _wUp, 0, true, false); snd.sfx('bullet_water', .72, _wHit); } if (hit) { if (hit[0] !== 'c') { const k = hit[0]+hit[1]; hits.set(k, hits.get(k) || [hit[0], hit[1], 0]); hits.get(k)[2] += hit[4]; if (hit[0] !== 'l') { burst(e, '#2a0606', 4, 3); vfx.impact(e, null, 0, false, true); l.hitT = .1; } } } else if (h.c || h.m) { burst([0,1,2].map(k => e[k]+h.n[k]*.05), '#8f9290', w === 1 ? 2 : 3, 2.2); vfx.impact(e, h.n, h.m, false, false); if (wt <= 0 && Math.random() < .42) snd.sfx('ricochet', .58, e); } } }
  const liveHits = [...hits.values()].filter(h => 'mbp'.includes(h[0])); if (liveHits.length) snd.sfx(liveHits.some(h => h[2] >= 1.5) ? 'crit' : 'hit', .85); snd.sfx('gun'+w); flash(muz, w === 1 ? [2.8,1.7,.72] : [2.2,1.4,.62], w === 1 ? 11 : 9, .07); send({ t: 'fire', pid: l.pid, w, o: muz.map(v => +v.toFixed(2)), d: dir.map(v => +v.toFixed(4)), e: ends, h: [...hits.values()] }); }
const ITEMS = [['a rifle',60,1],['stick grenades',160,3],['shot and powder',25],['mend',15],['plate',40],['a stronger heart',90]];
function drawShop(l) { const e = l.q.sh; if (l.shop < 0) { if (e.dataset.k) { e.dataset.k = ''; e.textContent = ''; } return; } const p = l.data, k = l.shop+'|'+p.gold+'|'+p.guns; if (e.dataset.k === k) return; e.dataset.k = k; e.textContent = ''; [...ITEMS, ['leave']].forEach((it, i) => { const d = document.createElement('div'), a = document.createElement('span'), own = it[2] && p.guns[it[2]]; a.textContent = it[0]; d.append(a); if (it[1]) { const b = document.createElement('i'), f = document.createElement('b'); f.style.width = Math.min(100, p.gold/it[1]*100)+'%'; b.style.width = 26+it[1]*.22+'px'; b.append(f); d.append(b); } d.className = (i === l.shop ? 'on ' : '')+(own ? 'own' : it[1] > p.gold ? 'off' : ''); d.addEventListener('pointerdown', ev => { ev.preventDefault(); ev.stopPropagation(); l.shop = i; l.useTap = true; }); e.append(d); }); }
const WORD = { lamp: 'pull', lever: 'pull', shop: 'trade', chest: 'open it', idol: 'take it', heart: 'take the heart', elev: 'raise it. it only goes once' };
const HINT = { main: [['walk', 'W A S D to walk'], ['look', 'one finger on the trackpad, or the arrow keys, to look around'], ['jump', 'space to jump'], ['ride', 'step into the water and let it take you'], ['run', 'hold shift to run']], touch: [['walk', 'left thumb walks'], ['look', 'right thumb looks around'], ['jump', 'jump'], ['ride', 'step into the water and let it take you']], pad: [['walk', 'left stick walks'], ['look', 'right stick looks around'], ['jump', '✕ jumps'], ['ride', 'step into the water and let it take you']], sw: [['walk', 'left stick walks'], ['look', 'right stick looks around'], ['jump', 'B jumps'], ['ride', 'step into the water and let it take you']] };
const inp_run = l => !!(keys.ShiftLeft || keys.ShiftRight); function hint(l, dt, i) { if ((l.toast = (l.toast || 0)-dt) > 0) { l.set('hi', l.told); l.css('hi', 'opacity', Math.min(.95, l.toast*1.5).toFixed(2)); return; } const k = l.src === 'pad' ? (l.pad && padKind(l.pad) !== 'std' ? 'sw' : 'pad') : touch ? 'touch' : 'main'; l.hk ||= { n: +store.get('knows.'+k, 0), done: 0, t: 0, y: l.yaw, x: 0 }; const h = l.hk, H = HINT[k]; if (h.n >= H.length || l.dead) { l.set('hi', ''); return; } const [w, text] = H[h.n]; h.t += dt; if (w === 'walk') h.done += Math.hypot(i.mx, i.mz) > .3 ? dt : 0; if (w === 'look') { h.done += Math.abs(lerpA(h.y, l.yaw, 1)-h.y) > .004 && !l.body.sl ? dt*2 : 0; } if (w === 'jump' && i.jump) h.done = 1; if (w === 'ride' && (l.body.sl || h.t > 14)) h.done = 1; if (w === 'run' && (inp_run(l) || h.t > 9)) h.done = 1; h.y = l.yaw; if (h.done >= .9 && h.t > 1.2) { h.n++; h.done = h.t = 0; h.rest = .7; store.set('knows.'+k, h.n); } h.rest = Math.max(0, (h.rest || 0)-dt); l.set('hi', h.rest ? '' : text); l.css('hi', 'opacity', h.rest ? '0' : Math.min(.85, h.t*.8).toFixed(2)); }
const _inp0 = { mx: 0, mz: 0, jump: false }, _stepI = { mx: 0, mz: 0, yaw: 0, jump: false, hold: false, duck: false, level: 1, abil: 0, run: false, t: 0 }, _camD = [0, 0, 0], _fd = [0, 0, 0];
function play(l, dt, now) { const prevW = l.w, inp = readInput(l, dt); _inp0.mx = inp.mx; _inp0.mz = inp.mz; _inp0.jump = inp.jump; const p = l.data, b = l.body; l.red = Math.max(0, l.red-dt*1.6); l.shake = Math.max(0, l.shake-dt*2.2); l.kick = Math.max(0, l.kick-dt*7); l.hitT = (l.hitT || 0)-dt; l.cd -= dt; pauseCtrl.guardWeapon(l, now); if (l.rel > 0) { l.rel = Math.max(0, l.rel-dt); if (l.rel === 0) l.relW = -1; } l.held = (l.fade === 1 && (l.wait ?? 9) > 0 || l.lost) && (l.held || 0) < 20 ? (l.held || 0)+dt : 0; l.fade = l.dead ? Math.min(1, l.fade+dt*1.1) : l.held ? Math.min(1, l.fade+dt*(l.fade < 1 ? 7 : 0)) : Math.max(0, l.fade-dt*(l.blink ? 3 : .9)); if (l.held && l.lost) l.blink = true; else if (l.fade === 0) l.blink = false; l.css('bk', 'opacity', l.fade.toFixed(2)); l.css('bk', 'display', l.fade > .004 ? '' : 'none'); if (!p || !b) { l.q.am.hidden = true; l.cp = null; return; } const wait = S.w?.turns && S.turn !== l.pid;
  if (l.dead && now-l.dead > 2200) { if (locals.length === 1) { toHall(); return; } if (inp.jump || inp.use) { l.dead = now+9e9; send({ t: 'again', pid: l.pid }); } }
  if (l.shop >= 0) { if (inp.up) { l.shop = (l.shop+6)%7; l.wr.tap('up'); } if (inp.down) { l.shop = (l.shop+1)%7; l.wr.tap('down'); } if (inp.use || inp.jump) { const it = l.shop; l.wr.press('use', () => { if (it === 6) l.shop = -1; else send({ t: 'buy', pid: l.pid, item: it < 2 ? it : it+1 }); /* the second place in the shop's list is no longer sold */ }); } if (inp.dismissShop) l.shop = -1; } if (l.shop >= 0 || l.dead || wait || !$('#menu').hidden || reports?.up) { inp.mx = inp.mz = 0; inp.jump = inp.hold = inp.cast = inp.fire = inp.use = false; }
  const kill = why => { if (l.dead) return; l.dead = now; send({ t: 'burn', pid: l.pid, why }); if (why === 'lava') { snd.sfx('lava_hiss', .9); snd.sfx('steam_burst', .75); l.fade = .5; } };
  { const go = inp.run && Math.hypot(inp.mx, inp.mz) > .2 && !b.sl && !b.duck; l.air ??= 1; if (go && !l.tired) l.air -= dt/12; else l.air += dt/(l.tired ? 5 : 6); if (l.air <= 0) { l.air = 0; l.tired = true; } if (l.air > .35) l.tired = false; l.air = Math.min(1, l.air); inp.run = go && !l.tired; const out = l.tired ? Math.max(.7, 1-l.air) : 1-l.air; l.puff = (l.puff || 0)+(out-(l.puff || 0))*Math.min(1, dt*2); l.br = (l.br || 0)-dt; if (l.puff > .3 && l.br <= 0 && !l.dead) { l.br = 1.5-.8*l.puff; snd.sfx('pant', .10+.55*l.puff); } } // no bar: you hear yourself run out of breath
  if (!wait && !l.dead) { const was = b.sl; let y0 = 0; if (was) { const F = frame(slides[was.k], was.s); y0 = Math.atan2(F.T[0], F.T[2]); } let t = Math.min(dt, .1); _stepI.mx = inp.mx; _stepI.mz = inp.mz; _stepI.yaw = l.yaw; _stepI.hold = inp.hold; _stepI.duck = inp.duck; _stepI.level = p.lvl; _stepI.abil = p.abil; _stepI.run = inp.run; _stepI.t = clock(now)/1000; while (t > 1e-5) { const h = Math.min(t, 1/60); _stepI.jump = inp.jump; step(b, _stepI, h, world); inp.jump = false;
      if (b.transferred) { b.transferred = false; l.lastSplash = now; snd.sfx('portal_hum', .82); snd.sfx('splash', 1); vfx.splash(b.p[0], b.p[1], b.p[2], 1.5, lit3(b.p[0], b.p[1], b.p[2])); l.fade = 1; l.dip = 0; l.fogL = null; }
      if (b.kicked) { l.shake = Math.max(l.shake,.12); l.swing = 1; snd.sfx('dash', .72); }
      if (b.hop && !b.kicked) snd.sfx(b.twice ? 'double_jump' : 'jump', b.twice ? .8 : .55); b.twice = false;
      if (b.swimStroke) { b.swimStroke = false; snd.sfx('swim_stroke', inp.run ? .68 : .52); }
      if (b.swimBreath) { b.swimBreath = false; snd.sfx('swim_breath', .60); }
      if (b.ladderStep) { b.ladderStep = false; snd.sfx('ladder_climb', .58); }
      if (b.sl) for (const o of slides[b.sl.k].obs) if (o.t === 'saw' && Math.abs(o.s-b.sl.s-3) < .25 && l.sawAt !== o) { l.sawAt = o; snd.sfx('saw', .8); } if (b.die) { kill(b.die); break; } t -= h; }
    if (was && b.sl === was) { const F = frame(slides[b.sl.k], b.sl.s), y1 = Math.atan2(F.T[0], F.T[2]); l.yaw += lerpA(y0, y1, 1)-y0; l.lookT = (l.lookT || 0)+dt; if (l.lookT < .9) { l.yaw = lerpA(l.yaw, y1, dt*4); l.pitch += (F.T[1]*.7-l.pitch)*dt*3; } } if (!was && b.sl) { l.lookT = 0; snd.sfx('slide_enter', .92); vfx.splash(b.p[0], b.p[1], b.p[2], 1.1, lit3(b.p[0], b.p[1], b.p[2])); } if (b.shot) { b.shot = false; snd.sfx('slide_exit', 1); vfx.splash(b.p[0], b.p[1], b.p[2], 1.45, lit3(b.p[0], b.p[1], b.p[2])); l.shake = .4; } if (b.land) { snd.sfx('land', Math.min(1, Math.max(.35, b.land/14))); l.dip = Math.min(.5, b.land*.02); b.land = 0; }
    { let wetPool = null; for (let wi = 0; wi < waterPools.length; wi++) { const q = waterPools[wi]; if (b.p[1] < q.y+.05 && b.p[1] > q.y-4 && b.p[0] > q.b[0] && b.p[0] < q.b[1] && b.p[2] > q.b[2] && b.p[2] < q.b[3]) { wetPool = q; break; } } const nowWet = !!wetPool; if (nowWet !== !!l._wetVfx && !b.sl && now > (l._splashVfxT || 0)+280) { l._splashVfxT = now; const sy = wetPool ? wetPool.y : (l._wetY ?? b.p[1]); const pw = nowWet ? Math.min(1.8, .75+Math.abs(b.v[1])*.14) : .65; vfx.splash(b.p[0], sy, b.p[2], pw, lit3(b.p[0], sy, b.p[2])); } l._wetVfx = nowWet; if (wetPool) l._wetY = wetPool.y; }
    for (const q of L.w.water) if (q.k === 1 && b.p[0] > q.b[0] && b.p[0] < q.b[1] && b.p[2] > q.b[2] && b.p[2] < q.b[3] && b.p[1] < q.y+.12 && b.p[1] > q.y-1) kill('lava'); if (S.w?.won && b.p[1] > 100 && b.p[1] < L.sea+.3) kill('sea'); if (!b.p.every(Number.isFinite)) kill('lost'); }
  const spec = wait ? S.pl.get(S.turn) : null, C = l.cam, eye = l._eye || (l._eye = [0, 0, 0]); let yaw = l.yaw, pit = l.pitch, roll = 0; const stepN = Math.floor(l.bob/2.35); if (stepN !== l.stepN) { if (l.stepN !== undefined && b.ground && !b.sl && !l.dead) snd.sfx(L.w.water.some(q => q.k !== 1 && b.p[0] > q.b[0] && b.p[0] < q.b[1] && b.p[2] > q.b[2] && b.p[2] < q.b[3] && q.y-b.p[1] > .02 && q.y-b.p[1] < 1.6) ? 'st_wet' : FEET[inRoom?.m?.[0]] || 'st_stone', b.duck ? .15 : inp.run ? .46 : .34); l.stepN = stepN; } l.bob += (b.ground && !b.sl ? 2.35*Math.hypot(b.v[0], b.v[2])/(.65+.22*Math.hypot(b.v[0], b.v[2])) : 0)*dt; l.dip = Math.max(0, (l.dip || 0)-dt*2); // a step is as long as a body of this size takes it at this speed
  if (spec) { const ox = spec.p[0], oy = spec.p[1]+1.6, oz = spec.p[2], dx = -Math.sin(spec.yaw)*3, dy = .8, dz = -Math.cos(spec.yaw)*3, n = Math.hypot(dx, dy, dz); _p3[0] = ox; _p3[1] = oy; _p3[2] = oz; _d3[0] = dx/n; _d3[1] = dy/n; _d3[2] = dz/n; const h = world.ray(_p3, _d3, n), k = Math.max(.2, h.t-.35); eye[0] = ox+_d3[0]*k; eye[1] = oy+_d3[1]*k; eye[2] = oz+_d3[2]*k; yaw = spec.yaw; pit = -.15; } else if (b.sl) { const F = frame(slides[b.sl.k], b.sl.s), qx = F.C[0]-b.p[0], qy = F.C[1]-b.p[1], qz = F.C[2]-b.p[2], n = Math.hypot(qx, qy, qz) || 1, sc = Math.min(1.15, n)/n; eye[0] = b.p[0]+qx*sc; eye[1] = b.p[1]+qy*sc; eye[2] = b.p[2]+qz*sc; roll = b.sl.th*.35; l.eh = 1; } else { l.eh += ((l.dead ? .3 : b.h-.18)-l.eh)*Math.min(1, dt*12); eye[0] = b.p[0]; eye[1] = b.p[1]+l.eh+Math.sin(l.bob*2.674)*(.012+.004*Math.min(7, Math.hypot(b.v[0], b.v[2])))-l.dip-.07*(l.pain || 0)*Math.max(0, Math.sin(l.bob*1.336))+.018*(l.puff || 0)*Math.sin(now/1000*6.5); eye[2] = b.p[2]; if (b.duck) eye[1] = Math.max(b.p[1]+.12, Math.min(eye[1], b.p[1]+b.h-.08)); roll += .035*(l.pain || 0)*Math.sin(l.bob*1.336); }
  l.roll += (roll-l.roll)*Math.min(1, dt*8); l.eye = eye; const sh = l.shake*l.shake*.05; fwdTo(yaw+(Math.random()-.5)*sh, pit+(Math.random()-.5)*sh, _camD); C.position.set(eye[0], eye[1], eye[2]); C.lookAt(eye[0]+_camD[0], eye[1]+_camD[1], eye[2]+_camD[2]); C.rotateZ(l.roll+(l.dead ? .6 : 0)); const fv = (l.r[2]/l.r[3] > 1.2 ? 70 : 82)+(b.sl ? Math.min(12, b.sl.v*.7) : 0); if (Math.abs(C.fov-fv) > .1) { C.fov += (fv-C.fov)*Math.min(1, dt*5); C.updateProjectionMatrix(); } l.cp = eye;
  if (b.fly) { l.jet = (l.jet || 0)-dt; if (l.jet <= 0) { l.jet = .05; burst([b.p[0]-Math.sin(l.yaw)*.25, b.p[1]+.5, b.p[2]-Math.cos(l.yaw)*.25], '#ff9a3c', 3, 1.4); } if ((l.jetS = (l.jetS || 0)-dt) <= 0) { l.jetS = .34; snd.sfx('sizzle', .5); } } if (b.wall && (l.climbS = (l.climbS || 0)-dt) <= 0) { l.climbS = .28; snd.sfx('ladder_climb', .62); }
  // the light in your other hand. The first time it gets too dark to see it comes on by itself
  if (inp.lamp) { l.torch = !l.torch; l.knowT = true; snd.sfx('key', .7); const lb = $('#t .l'); if (lb) lb.setAttribute('aria-pressed', String(!!l.torch)); } if (l.torch === undefined && !spec && !l.dead && l.tw && (l.tw[0]+l.tw[1]+l.tw[2])/3*gloom(eye[1]) < .035) { l.dim = (l.dim || 0)+dt; if (l.dim > .8) { l.torch = true; snd.sfx('key', .7); const lb = $('#t .l'); if (lb) lb.setAttribute('aria-pressed', 'true'); if (!touch) { l.told = l.src === 'pad' ? 'press the right stick for your light' : 'T turns your light on and off'; l.toast = 6; } } }
  if (inp.cast && p.abil & 4 && now > (l.castT || 0) && !l.dead && !spec) { l.castT = now+2250; const q = fwd(l.yaw, l.pitch); send({ t: 'cast', pid: l.pid, d: q.map(v => +v.toFixed(3)) }); l.shake = Math.min(1, l.shake+.2); l.swing = 1; flash([eye[0]+q[0], eye[1]+q[1], eye[2]+q[2]], [2.4,1,.3], 9, .25); snd.sfx('gun3', .6); }
  if (inp.next) { const g = [0,1,2,3].filter(k => p.guns[k]).concat(4); if (g.length) l.w = g[(g.indexOf(l.w)+inp.next+g.length)%g.length]; } if (l.w !== prevW) { l.rel = 0; l.relW = -1; } if (inp.reload && !l.dead && !spec && l.shop < 0) startReload(l); l.reloading = l.w < 3 && ((l.rel > 0 && l.relW === l.w) || (p.rel > .05 && p.relW === l.w)); l.reloadProgress = l.reloading ? (l.rel > 0 ? 1 - l.rel / Math.max(.05, l.relDur) : 1 - p.rel / Math.max(.05, RELOAD_TIME[l.w] || 1)) : 0; fwdTo(l.yaw, l.pitch, _fd); l.at = (l.at || 0)-dt; if (l.at <= 0) { l.at = .12; l.tgt = (l.src === 'pad' || auto) && l.w < 4 && p.guns.some(Boolean) && assist(l, eye, _fd, targets(l, eye).filter(t => t[0] !== 'l')); } if (auto && inp.canShoot && (touchActive || !mouse.blockAuto && document.hasFocus()) && !reports?.up && l.src !== 'pad' && l.tgt && l.shop < 0 && $('#menu').hidden) inp.fire = true; if (l.w < 4 && !p.guns[l.w]) l.w = [0,1,2,3].find(k => p.guns[k]) ?? 4; l.swing = Math.max(0, (l.swing || 0)-dt*(p.abil & 16 ? 2.1 : 3.2)); if (inp.fire && l.cd <= 0 && !l.dead && !spec) l.w === 4 ? strike(l, _fd) : shoot(l, _fd);
  let u = null, ud = 2.4; if (l.shop < 0 && !l.dead && !spec) for (const q of L.w.uses) { if (q.kind === 'door') {
      const door = doorBounds.get(q.id);
      if (!door || b.p[1]+1 < door.y[0]-.75 || b.p[1]+1 > door.y[1]+.75) continue;
      const dx = Math.max(0, door.x[0]-b.p[0], b.p[0]-door.x[1]);
      const dz = Math.max(0, door.z[0]-b.p[2], b.p[2]-door.z[1]);
      if (dx >= ud || dz >= ud) continue;
      const n = Math.hypot(dx, dz);
      if (n < ud) { u = q; ud = n; }
      continue;
    }
    if (Math.abs(q.p[1]-b.p[1]-1) > 2) continue; if (q.kind === 'elev' && (S.w?.elev !== 0 || S.w?.won) || q.kind === 'lamp' && S.open.puzzle || q.kind === 'lever' && S.w?.dark[0] || (q.kind === 'chest' || q.kind === 'idol' || q.kind === 'heart') && S.got?.has(q.id)) continue; const n = Math.hypot(q.p[0]-b.p[0], q.p[2]-b.p[2]); if (n < ud) { ud = n; u = q; } } let shut = null; if (!u && l.shop < 0 && !l.dead && !spec) shut = L.w.doors.find(d => !S.open[d.id] && !doorActions.has(d.id) && b.p[0] > d.x[0]-1.8 && b.p[0] < d.x[1]+1.8 && b.p[2] > d.z[0]-1.8 && b.p[2] < d.z[1]+1.8 && b.p[1] > d.y[0]-1 && b.p[1] < d.y[1]); let tx = ''; if (shut) { tx = (kb === l && !touch ? '[E] ' : '')+'sealed'; if (inp.use && now > (l.tryT || 0)) { l.tryT = now+900; l.wr.press('use', () => { doorM[shut.id].userData.shake = now; snd.sfx('locked', .9); l.shake = Math.min(1, l.shake+.12); l.told = shut.id.startsWith('boss') ? 'it will not move. whatever sleeps in the great hall holds it shut' : shut.id === 'puzzle' ? 'light all three lamps to open the gate' : 'it will not move from this side'; l.toast = 4.5; }); } } if (u) { tx = u.kind === 'door' ? S.open[u.id] ? 'close' : 'open' : WORD[u.kind]; if (kb === l && !touch) tx = '[E] '+tx; if (inp.use) { const q = u; l.wr.press('use', () => { const u = q; if (u.kind === 'shop') l.shop = 0; else send({ t: 'use', pid: l.pid, id: u.id }); if (u.kind === 'lamp') { snd.sfx('lever', .72); useM[u.id].userData.j.h.rotation.x = useM[u.id].userData.j.h.rotation.x ? 0 : 1.7; } else if (u.kind === 'lever') snd.sfx('lever', .85); }); } } l.set('pr', tx); if (tx && now > (l.cueT || 0)) { l.cueT = now+260; const d = u ? u.p : shut ? [(shut.x[0]+shut.x[1])/2, b.p[1]+1.2, (shut.z[0]+shut.z[1])/2] : null, n = d && Math.hypot(d[0]-eye[0], d[2]-eye[2]) || 1; if (d) flash([d[0]+(eye[0]-d[0])/n*.5, d[1]+.25, d[2]+(eye[2]-d[2])/n*.5], shut ? [.50,.10,.05] : [.62,.46,.24], 2.6, .5); } if (tx && inp.use) l.reach = 1; l.shut = !!shut; l.css('pr', '--e', S.el > 0 ? (S.el/15).toFixed(2) : 0); drawShop(l);
  hint(l, dt, _inp0);
  { const h = l.dead ? 0 : Math.min(1, Math.max(0, (1-p.hp/p.max-.3)/.7)); l.pain = (l.pain || 0)+(h-(l.pain || 0))*Math.min(1, dt*3); l.pulse = Math.max(0, (l.pulse || 0)-dt*2.4); if (l.plate > 0 && !p.ar) snd.sfx('clunk', .8); l.plate = p.ar; } // health is not a number either: the edges close in red with every heartbeat, and you limp
  { const f = Math.min(1, Math.max(l.red*.8, l.pain*(.55+.45*l.pulse))); l.css('fl', 'opacity', f.toFixed(2)); l.css('fl', 'display', f > .01 ? '' : 'none'); } let bo = null; for (const q of S.bo.values()) if (q.st && dist(q.p, b.p) < 46*Math.sqrt(q.size)) bo = q; if (bo) { const q = Math.ceil(bo.hp*4); if (l.bq > q && q > 0) { snd.sfx('roar', .7); l.shake = Math.min(1, l.shake+.4); } l.bq = q; } else l.bq = 0; l.boss = !!bo; l.bossAt = bo && { name: ['', 'THE WARDEN OF THE FIRST DARK', 'THE ONE THEY BUILT IT FOR', 'THE LAST GOD'][bo.id] || 'IT', hp: bo.hp }; l.fear = Math.max(0, (l.fear || 0)-dt*.22); l.beat = (l.beat || 0)-dt; { const u = Math.max(l.fear, l.pain); if (u > .12 && l.beat <= 0 && !l.dead) { l.beat = 1.05-.6*u; l.pulse = 1; snd.sfx('beat', .25+.7*u); } }
  l.lt = (l.lt || 0)-dt; if (l.lt <= 0) { l.lt = .15; l.tw = lightAt(...eye, l.tw || []); } holdUp(l, dt, p, eye, spec); wear(l, dt, now, p, b, eye, spec); }
// where each thing is held, in metres from your eyes: right is -x. The pistol close and low, the rifle across, the axe ready at the side
const HOLD = [[-.115,-.135,.36], [-.120,-.150,.335], [-.115,-.135,.36], [-.17,-.17,.38], [-.185,-.20,.40], [-.13,-.16,.34], [.20,-.30,.42]], gunSun = new T.DirectionalLight('#fff', 1), _armCol = [0, 0, 0]; gunSun.position.set(.5, 1, -.35); gunScene.add(gunSun, gunSun.target);
function applyArmLight(l) { const tw = l.tw; if (!tw) return; const z = l._armZ, bc = l.bounce ? l.bounce[1] : null; _armCol[0] = tw[0]*z*1.1+.018+(bc ? bc[0]*.30 : 0); _armCol[1] = tw[1]*z*1.1+.019+(bc ? bc[1]*.30 : 0); _armCol[2] = tw[2]*z*1.1+.023+(bc ? bc[2]*.30 : 0); lightArms(gunSun, _armCol, l._armK); }
function holdUp(l, dt, p, eye, spec) { l.reach = Math.max(0, (l.reach || 0)-dt*2.6); const bx = Math.cos(l.bob)*.007, by = Math.abs(Math.sin(l.bob))*.009, k = l.kick, run = Math.min(1, Math.max(0, Math.hypot(l.body.v[0], l.body.v[2])-6)/3)*(l.body.ground ? 1 : 0); l.run = (l.run || 0)+(run-(l.run || 0))*Math.min(1, dt*7); const cyc = l.cd > 0 ? 1-l.cd/RATE[l.w] : 1;
  for (let i = 0; i < l.guns.length; i++) { const g = l.guns[i], lamp = i === 6, held = i < 4 ? i === l.w && p.guns[i] : i === 4 ? l.w === 4 && p.abil & 16 : lamp ? false : l.w === 4 && !(p.abil & 16) && (l.swing > .02 || l.reach > .02); g.userData.on = !!held && !spec && !l.dead; if (!g.userData.on) continue;
    const h = HOLD[i], low = l.run*(lamp ? .02 : .05); g.position.set(h[0]-bx*(lamp ? -1 : 1), h[1]+by-low, h[2]-k*(lamp ? .004 : i === 1 ? .07 : .035)); g.rotation.set(lamp ? 0 : -k*(i === 1 ? .10 : .22)+l.run*.30, lamp ? 0 : -.02-l.run*.25, lamp ? 0 : l.run*.12);
    const j = g.userData.j.slide; if (j) { j.position.z = i === 1 ? -.075*Math.max(0, Math.sin(Math.min(1, Math.max(0, (cyc-.30)/.50))*Math.PI)) : -.030*Math.max(0, k*2-1); if (i === 1) { const u = Math.min(1, Math.max(0, (cyc-.25)/.6)); g.rotation.z += Math.sin(u*Math.PI)*.16; g.rotation.x += Math.sin(u*Math.PI)*.05; } }
    if (i < 3 && l.rel > 0 && l.relW === i) animateReload(g, i, 1 - l.rel / Math.max(.05, l.relDur));
    if (i < 3 && Array.isArray(p.mag)) updateAmmoLED(g, p.mag[i], MAG_CAP[i], U.uTime.value);
    if (i > 3 && !lamp) { const s = 1-l.swing, a = l.swing <= 0 ? 0 : s < .28 ? -s/.28*.55 : s < .5 ? -.55+(s-.28)/.22*2.3 : 1.75*(1-(s-.5)/.5); if (i === 4) { g.position.x += Math.max(0, a)*.10; g.position.y += Math.max(0, -a)*.10-Math.max(0, a)*.05; g.position.z += Math.max(0, a)*.06; g.rotation.set(.20+a*.80, .20, .22-a*.30); } else { const q = Math.max(0, a, Math.sin(Math.min(1, l.reach)*Math.PI)); g.position.x += q*.05; g.position.y += q*.05; g.position.z += q*.20; } } }
  l._armZ = gloom(eye[1]); l._armK = k; }
// what the bracelet is told, and the page's own menu, shop and prompt laid over its glass
const menuRows = () => { const e = [...$('#menu').children].filter(c => c.tagName !== 'HR' && !c.hidden), n = e.length; return e.map((c, i) => { const q = c.querySelector?.('input'), on = c.matches(':hover') || c === document.activeElement || q && q === document.activeElement; return { y: i/n, h: 1/n, text: c.textContent.trim(), on, red: c.classList.contains('r'), ...(q?.type === 'range' ? { bar: (q.value-q.min)/(q.max-q.min) } : q ? { tick: q.checked } : {}) }; }); };
const shopRows = (l, p) => [...ITEMS, ['leave']].map((it, i, a) => ({ y: i/a.length, h: 1/a.length, text: it[0], right: it[2] && p.guns[it[2]] ? 'yours' : it[1] ? it[1]+' g' : '', on: i === l.shop, off: it[1] > p.gold || it[2] && p.guns[it[2]] }));
const lay = (e, q) => { const k = [q.left, q.top, q.width, q.height].map(Math.round).join(); if (e.dataset.at === k) return; e.dataset.at = k; Object.assign(e.style, { left: q.left+'px', top: q.top+'px', width: q.width+'px', height: q.height+'px' }); };
const inside = (q, r) => ({ ...q, left: q.left-r[0], top: q.top-r[1] });
// The wrist can lower out of view. Leave a small counter in each player's
// own viewport and use the exact same mag / reserve + reloading state on the glass.
function showAmmo(l, p, ws, visible) {
  const w = l.w, el = l.q.am, armed = w < 4 && p.guns[w];
  const hide = !visible || !armed;
  if (el.hidden !== hide) el.hidden = hide;
  if (!armed) { ws.ammo = ws.warning = ''; ws.reloading = false; ws.reloadProgress = 0; return; }
  const reserve = w === 0 ? Infinity : Math.max(0, p.ammo[w]);
  const hasMag = w < 3 && Array.isArray(p.mag) && typeof p.mag[w] === 'number';
  const mag = hasMag ? Math.max(0, p.mag[w]) : null;
  const reloading = w < 3 && !!(p.reloading || l.reloading);
  const reloadProgress = p.reloadProgress ?? l.reloadProgress ?? 0;
  const ammoSig = `${w}|${mag}|${reserve}|${reloading ? 1 : 0}`;
  ws.reloading = reloading;
  ws.reloadProgress = reloadProgress;
  if (ws.ammo && l.ammoSig === ammoSig) return;
  l.ammoSig = ammoSig;
  const reserveText = reserve === Infinity ? '∞' : String(reserve);
  const value = hasMag ? `${mag} / ${reserveText}` : reserveText;
  const effective = hasMag ? mag : reserve;
  const state = reloading ? 'reloading' : effective === 0 && (hasMag ? reserve === 0 : true) ? 'empty' : effective <= LOW_AMMO[w] ? 'low' : '';
  const tag = reloading ? '' : state === 'low' && hasMag && (w === 0 || reserve > 0) && !touch && kb === l ? '[R]' : state;
  ws.warning = state;
  ws.ammo = reloading ? 'RELOADING' : (hasMag ? value : 'AMMO ' + value + (state ? ' ' + state.toUpperCase() : ''));
  el.dataset.state = state;
  el.children[0].textContent = WEAPON[w];
  el.children[1].textContent = reloading ? 'RELOADING' : value;
  el.children[2].textContent = tag;
  el.setAttribute('aria-label', l.name + ', ' + WEAPON[w] + ', ' + (reloading ? 'reloading' : hasMag ? `${mag} in magazine, ${reserve === Infinity ? 'unlimited' : reserve} reserve` : (reserve === Infinity ? 'unlimited ammo' : reserve + ' ammo ' + state)));
}
function wear(l, dt, now, p, b, eye, spec) { const up = pauseCtrl.paused || !$('#menu').hidden, mine = up && !pauseUI && l === locals[0], z = gloom(eye[1]), r = l.r, wr = l.wr; let turn = l.yaw-(l.yaw0 ?? l.yaw); l.yaw0 = l.yaw; turn = Math.atan2(Math.sin(turn), Math.cos(turn))/Math.max(dt, .004); if (up && !l.wasUp) snd.sfx('raise', .5); l.wasUp = up;
  const ti = l._tint || (l._tint = [0, 0, 0]), tw = l.tw, kk = .03+l.kick*.4; ti[0] = tw[0]*z+kk; ti[1] = tw[1]*z+kk; ti[2] = tw[2]*z+kk;
  const ws = l._ws || (l._ws = {}), hiOp = +l.q.hi.style.opacity > .05, prT = l.q.pr.dataset.t;
  ws.show = mine || !spec && !l.dead && !up && (l.shop >= 0 || kb === l && keys.Tab || touch || !!prT || hiOp || !!(l.boss && l.bossAt) || !!ws.reloading); ws.menu = mine ? menuRows() : null; ws.shop = l.shop >= 0 ? shopRows(l, p) : null; ws.prompt = prT; ws.sealed = l.shut; ws.hint = hiOp ? l.q.hi.dataset.t : ''; ws.wait = S.el > 0 ? S.el/15 : 0; ws.look = kb === l && keys.Tab; ws.boss = l.boss && l.bossAt ? l.bossAt : null; ws.view = r; ws.turn = turn; ws.bob = l.bob; ws.dip = l.dip; ws.tint = ti; ws.p = b.p; ws.gold = p.gold;
  showAmmo(l, p, ws, !up && !spec && !l.dead && !l.lost && l.shop < 0 && !reports?.up);
  wr.update(dt, now, ws);
  if (mine) lay($('#menu'), wr.rect()); if (l.shop >= 0) lay(l.q.sh, inside(wr.rect(), r)); else if (touch && prT) lay(l.q.pr, inside(wr.rect('use'), r)); }
setInterval(() => { for (const l of locals) if (l.pid && l.body && !l.dead) { const b = l.body; send({ t: 'i', pid: l.pid, p: b.p.map(v => +v.toFixed(2)), v: b.v.map(v => +v.toFixed(1)), y: +l.yaw.toFixed(2), x: +l.pitch.toFixed(2), f: (b.ground ? 1 : 0)|(b.duck ? 2 : 0)|(b.sl ? 4 : 0)|(l.torch ? 256 : 0), w: l.w }); } else if (l.pid) send({ t: 'alive', pid: l.pid }); }, 50);
// a room that has just arrived is handed to the graphics chip while it is still out of sight, one a picture, so turning round never waits for it
let made = 0; function invite(vis) { if (guest) { guest[0].visible = vis.has(guest[1]); guest = null; } while (fresh.length) { const q = fresh.shift(); if (q[0].visible || !q[0].parent) continue; q[0].visible = true; guest = q; break; } }
let waterPools = [], lavaPools = []; const _ld = new Float64Array(NL), _lx = new Float64Array(NL), _ly = new Float64Array(NL), _lz = new Float64Array(NL), _lr = new Float64Array(NL), _lcr = new Float64Array(NL), _lcg = new Float64Array(NL), _lcb = new Float64Array(NL), _wd = new Float64Array(4), _lampCol = [0, 0, 0], _lt = [0, 0, 0];
function setLights(cp, lamp, bounce, f) { const cx = cp[0], cy = cp[1], cz = cp[2]; let base = 0;
  if (bounce) { const bp = bounce[0], bc = bounce[1]; U.uL.value[base].set(bp[0], bp[1], bp[2], bounce[2]); U.uLC.value[base].set(bc[0], bc[1], bc[2]); base++; }
  if (lamp && base < NL) { U.uL.value[base].set(cx, cy-.2, cz, 10); U.uLC.value[base].set(lamp[0], lamp[1], lamp[2]); base++; }
  const rem = NL-base; let cnt = 0;
  if (rem > 0) {
    for (let i = 0; i < flashes.length; i++) { const fl0 = flashes[i], p = fl0.p, dx = p[0]-cx, dy = p[1]-cy, dz = p[2]-cz, d2 = dx*dx+dy*dy+dz*dz; if (cnt < rem || d2 < _ld[cnt-1]) { let pos = cnt < rem ? cnt++ : rem-1; while (pos > 0 && d2 < _ld[pos-1]) { _ld[pos] = _ld[pos-1]; _lx[pos] = _lx[pos-1]; _ly[pos] = _ly[pos-1]; _lz[pos] = _lz[pos-1]; _lr[pos] = _lr[pos-1]; _lcr[pos] = _lcr[pos-1]; _lcg[pos] = _lcg[pos-1]; _lcb[pos] = _lcb[pos-1]; pos--; } const k = fl0.t/fl0.T; _ld[pos] = d2; _lx[pos] = p[0]; _ly[pos] = p[1]; _lz[pos] = p[2]; _lr[pos] = fl0.r; _lcr[pos] = fl0.c[0]*k; _lcg[pos] = fl0.c[1]*k; _lcb[pos] = fl0.c[2]*k; } }
    for (let i = 0; i < S.sh.length; i++) { const s = S.sh[i]; if (s.k !== 'f' && s.k !== 'r') continue; const p = s.p, dx = p[0]-cx, dy = p[1]-cy, dz = p[2]-cz, d2 = dx*dx+dy*dy+dz*dz; if (cnt < rem || d2 < _ld[cnt-1]) { let pos = cnt < rem ? cnt++ : rem-1; while (pos > 0 && d2 < _ld[pos-1]) { _ld[pos] = _ld[pos-1]; _lx[pos] = _lx[pos-1]; _ly[pos] = _ly[pos-1]; _lz[pos] = _lz[pos-1]; _lr[pos] = _lr[pos-1]; _lcr[pos] = _lcr[pos-1]; _lcg[pos] = _lcg[pos-1]; _lcb[pos] = _lcb[pos-1]; pos--; } _ld[pos] = d2; _lx[pos] = p[0]; _ly[pos] = p[1]; _lz[pos] = p[2]; _lr[pos] = s.k === 'r' ? 5 : 7; _lcr[pos] = s.k === 'r' ? .95 : 1.1; _lcg[pos] = s.k === 'r' ? .52 : .45; _lcb[pos] = .12; } }
    // Pulsing warm molten lava underglow & awake boss aura light (only into unused slots on non-compact devices)
    if (!compact && cnt < rem) {
      let bestLd = 625, lq = null, lpx = 0, lpz = 0;
      for (let i = 0; i < lavaPools.length; i++) { const q = lavaPools[i], dy = q.y-cy; if (Math.abs(dy) > 18) continue; const b = q.b, qx = Math.max(b[0], Math.min(b[1], cx)), qz = Math.max(b[2], Math.min(b[3], cz)), d2 = (qx-cx)**2+dy*dy+(qz-cz)**2; if (d2 < bestLd) { bestLd = d2; lq = q; lpx = qx; lpz = qz; } }
      if (lq) { const pu = .85+.18*Math.sin(U.uTime.value*2.3+lpx*.2); _ld[cnt] = bestLd; _lx[cnt] = lpx; _ly[cnt] = lq.y+1.6; _lz[cnt] = lpz; _lr[cnt] = 16; _lcr[cnt] = 1.18*pu; _lcg[cnt] = .34*pu; _lcb[cnt] = .06*pu; cnt++; }
    }
    if (!compact && cnt < rem) {
      for (const b of S.bo.values()) { if (!b.st || cnt >= rem) continue; const sz = b.size || 1, dx = b.p[0]-cx, dy = b.p[1]-cy, dz = b.p[2]-cz, d2 = dx*dx+dy*dy+dz*dz; if (d2 > 1400) continue; const rage = b.hp < .45, pu = .75+.25*Math.sin(U.uTime.value*(rage ? 8 : 4)); _ld[cnt] = d2; _lx[cnt] = b.p[0]; _ly[cnt] = b.p[1]+2.4*sz; _lz[cnt] = b.p[2]; _lr[cnt] = 10+5*sz; _lcr[cnt] = (b.atk === 1 ? 1.6 : rage ? 1.4 : .75)*pu; _lcg[cnt] = (b.atk === 1 ? .48 : .16)*pu; _lcb[cnt] = (b.atk === 2 ? 1.6 : rage ? .30 : 1.15)*pu; cnt++; }
    }
  }
  for (let i = 0; i < rem; i++) { const idx = base+i; if (i < cnt) { U.uL.value[idx].set(_lx[i], _ly[i], _lz[i], _lr[i]); U.uLC.value[idx].set(_lcr[i], _lcg[i], _lcb[i]); } else U.uL.value[idx].set(0,-9999,0,.01); }
  let wp = f?._wp;
  if (!wp || (cx-f._wpx)**2+(cy-f._wpy)**2+(cz-f._wpz)**2 >= .04) {
    wp = f ? (f._wp || (f._wp = [null, null, null, null])) : [null, null, null, null];
    wp[0] = wp[1] = wp[2] = wp[3] = null; let wn = 0;
    for (let i = 0; i < waterPools.length; i++) { const q = waterPools[i], dy = Math.abs(q.y-cy); if (dy >= 40) continue; const b = q.b, dx = b[0] > cx ? b[0]-cx : cx > b[1] ? cx-b[1] : 0, dz = b[2] > cz ? b[2]-cz : cz > b[3] ? cz-b[3] : 0, d = Math.hypot(dx, dz)+dy*.6; if (wn < 4 || d < _wd[wn-1]) { let pos = wn < 4 ? wn++ : 3; while (pos > 0 && d < _wd[pos-1]) { _wd[pos] = _wd[pos-1]; wp[pos] = wp[pos-1]; pos--; } _wd[pos] = d; wp[pos] = q; } }
    if (f) { f._wpx = cx; f._wpy = cy; f._wpz = cz; }
  }
  for (let i = 0; i < 4; i++) { const q = wp[i]; if (q) { const b = q.b; PU.uP.value[i].set(b[0], b[1], b[2], b[3]); PU.uPh.value[i].set(q.y, 5); } else PU.uP.value[i].set(1,0,1,0); } }
const now0 = () => performance.now();
function _setGuns(l, cam) { if (!l) return; applyArmLight(l); for (let i = 0; i < locals.length; i++) { const q = locals[i], isL = q === l, gs = q.guns; for (let j = 0; j < gs.length; j++) gs[j].visible = isL && gs[j].userData.on; q.wr.g.visible = isL && q.wr.on > .01; } vfx.setGunMuzzle(l.guns[l.w], l.w); gunCam.aspect = cam.aspect; gunCam.updateProjectionMatrix(); }
function _setEntsVis(vis, l, cy) { const hasPl = locals.length > 0; for (const [id, e] of ents.pl) { const p = e.o.position; e.o.visible = hasPl && !e.hide && !(l && id === l.pid) && vis.has(bkey3(p.x, p.y+1, p.z)); } for (const e of ents.mo.values()) { const p = e.o.position; e.o.visible = vis.has(bkey3(p.x, p.y+1, p.z)); } for (const e of ents.bo.values()) { const p = e.o.position; e.o.visible = vis.has(bkey3(p.x, p.y+1, p.z)); } for (let i = 0; i < liftM.length; i++) liftM[i].visible = Math.abs(liftM[i].position.y-cy) < 60; }
function viewOf(cam, r, l, dim = 1) {
  const f = (l || cam.userData), cp = f._cp || (f._cp = [0, 0, 0]);
  cp[0] = cam.position.x; cp[1] = cam.position.y; cp[2] = cam.position.z;
  cam.updateMatrixWorld();
  const vis = seen(f, cam, cp), t = lightAt(cp[0], cp[1], cp[2], _lt);
  if (f.fogL) { f.fogL[0] += (t[0]-f.fogL[0])*.06; f.fogL[1] += (t[1]-f.fogL[1])*.06; f.fogL[2] += (t[2]-f.fogL[2])*.06; }
  else f.fogL = [t[0], t[1], t[2]];
  made += ensure(vis);
  if (f.waitV !== vis || f.waitS !== stamp) {
    f.waitV = vis; f.waitS = stamp; let wait = 0;
    for (const [k, b] of vis) { if (Math.hypot(b[0]*12+6-cp[0], (b[1]*12+4-cp[1])*1.5, b[2]*12+6-cp[2]) > 32) continue; const e = blocks.get(k); if (!e || !e.done) wait++; }
    f.wait = wait; const own = bkeyAt(cp); f.lost = cp[1] < 100 && sides.has(own) && !blocks.get(own)?.done;
  }
  const out = cp[1] > 100, z = gloom(cp[1]), m = (f.fogL[0]+f.fogL[1]+f.fogL[2])/3*z;
  let vw = f._vw;
  if (!vw) {
    const applyEnv = () => {
      const nm = U.uMood.value, vl = vw._l, vf = vw._f, vcp = vw._cp, vz = vw._z, vm = vw._m;
      if (vw._out) { U.uFog.value.set(.10,.11,.13); U.uFogD.value = .004; }
      else { U.uFog.value.set(vf.fogL[0]*(.20-.04*nm)*vz+.0008, vf.fogL[1]*(.22-.03*nm)*vz+.001, vf.fogL[2]*(.23+.01*nm)*vz+.0012); U.uFogD.value = (vm > .12 ? .0055 : .026)*(1+nm*.28); }
      if (vl) { const d0 = vm < .08 ? 1 : 0; _lampCol[0] = .13+.10*d0; _lampCol[1] = .10+.08*d0; _lampCol[2] = .075+.05*d0; setLights(vcp, _lampCol, vl.bounce, vf); }
      else setLights(vcp, null, null, vf);
    };
    vw = f._vw = {
      cam, r, gun: l ? gunScene : null, gunCam,
      _vis: vis, _out: out, _z: z, _m: m, _cp: cp, _l: l, _f: f,
      before() {
        const vl = vw._l, vcam = vw.cam, vcp = vw._cp, vvis = vw._vis;
        const beam = vl && vl.torch && !vl.dead && vcp[1] < 100 ? 1 : 0;
        if (vl) {
          const t0 = now0(), dt = Math.min(.1, (t0-(vl.beamT || t0))/1000); vl.beamT = t0;
          if (!beam && (vl.beamK || 0) < .001) { vl.beamK = 0; vl.beamD = null; vl.beamL = undefined; vl.bounce = null; vl._toW = 0; U.uTo.value.w = 0; vfx.setFlashlightCone(0,0,0,0,0,1,0,0,false); }
          else {
            const e = vcam.matrixWorld.elements; vl.beamK = (vl.beamK || 0)+(beam-(vl.beamK || 0))*Math.min(1, dt*18);
            const swX = Math.sin(vl.bob*1.337)*.014 + Math.sin(t0*.0014)*.005, swY = Math.cos(vl.bob*2.674)*.008 + Math.cos(t0*.0011)*.004 - (vl.kick || 0)*.032;
            const wx = -e[8]+e[0]*(.032+swX)+e[4]*swY, wy = -e[9]+e[1]*(.032+swX)+e[5]*swY-.018, wz = -e[10]+e[2]*(.032+swX)+e[6]*swY;
            const bd = vl.beamD || (vl.beamD = [wx, wy, wz]), lk = 1-Math.exp(-dt*8.5); bd[0] += (wx-bd[0])*lk; bd[1] += (wy-bd[1])*lk; bd[2] += (wz-bd[2])*lk;
            const n = Math.hypot(bd[0], bd[1], bd[2]) || 1, D = vl._bDir || (vl._bDir = [0, 0, 0]); D[0] = bd[0]/n; D[1] = bd[1]/n; D[2] = bd[2]/n;
            const P = vl._bP || (vl._bP = [0, 0, 0]); P[0] = vcp[0]-e[0]*.21-e[4]*.24; P[1] = vcp[1]-e[1]*.21-e[5]*.24; P[2] = vcp[2]-e[2]*.21-e[6]*.24;
            if (world.at(P[0], P[1], P[2])) P[0] = vcp[0]; if (world.at(P[0], P[1], P[2])) P[2] = vcp[2];
            const h = world.ray(P, D, 40); vl.beamL = (vl.beamL ?? h.t)+(h.t-(vl.beamL ?? h.t))*Math.min(1, dt*5);
            const w = vl.beamK*(.11+Math.min(1.45, vl.beamL*vl.beamL*.028+vl.beamL*.048));
            vl._toX = P[0]; vl._toY = P[1]; vl._toZ = P[2]; vl._toW = w; vl._tdX = D[0]; vl._tdY = D[1]; vl._tdZ = D[2]; vl._beamH = h.t;
            U.uTo.value.set(P[0], P[1], P[2], w); U.uTd.value.set(D[0], D[1], D[2]);
            vfx.setFlashlightCone(P[0], P[1], P[2], D[0], D[1], D[2], w, h.t, !!post.gloss && locals.length < 3);
            if (w > .01 && h.t < 39) { const bp = vl._bPos || (vl._bPos = [0,0,0]), bc = vl._bCol || (vl._bCol = [0,0,0]), bo = vl._bounce || (vl._bounce = [bp, bc, 0]), ht = h.t-.1, sc = w*3.2/(.85+h.t*h.t*.16); bp[0] = P[0]+D[0]*ht+h.n[0]*.55; bp[1] = P[1]+D[1]*ht+h.n[1]*.55; bp[2] = P[2]+D[2]*ht+h.n[2]*.55; bc[0] = .64*sc; bc[1] = .58*sc; bc[2] = .49*sc; bo[2] = 6.5+h.t*.45; vl.bounce = bo; } else vl.bounce = null;
          }
        } else { U.uTo.value.w = 0; vfx.setFlashlightCone(0,0,0,0,0,1,0,0,false); }
        sky.sky.visible = sky.sea.visible = sky.top.visible = vw._out; applyEnv(); showIn(vvis); invite(vvis); _setEntsVis(vvis, vl, vcp[1]); _setGuns(vl, vcam);
      },
      waterBefore(needScene) {
        const vl = vw._l, vcam = vw.cam, vcp = vw._cp, vvis = vw._vis;
        if (vl && vl._toW > 0) { U.uTo.value.set(vl._toX, vl._toY, vl._toZ, vl._toW); U.uTd.value.set(vl._tdX, vl._tdY, vl._tdZ); vfx.setFlashlightCone(vl._toX, vl._toY, vl._toZ, vl._tdX, vl._tdY, vl._tdZ, vl._toW, vl._beamH || 12, !!post.gloss && locals.length < 3); }
        else { U.uTo.value.w = 0; vfx.setFlashlightCone(0,0,0,0,0,1,0,0,false); }
        applyEnv();
        if (needScene) { sky.sky.visible = sky.sea.visible = sky.top.visible = vw._out; showIn(vvis); _setEntsVis(vvis, vl, vcp[1]); }
        else { sky.sea.visible = vw._out; showWaterIn(vvis); }
        _setGuns(vl, vcam);
      },
      gunBefore() { _setGuns(vw._l, vw.cam); }
    };
  }
  vw.cam = cam; vw.r = r; vw.gun = l ? gunScene : null; vw.gunCam = gunCam;
  vw._vis = vis; vw._out = out; vw._z = z; vw._m = m; vw._cp = cp; vw._l = l; vw._f = f;
  return vw;
}
// Sharpness follows the graphics chip, both ways. If the chip is not what holds the picture up, a blurrier one would not help, so it stays
// Use actual callback intervals. ProMotion-capable hardware can still run at 60 Hz
// in Safari or Low Power Mode. Frame timing never changes the physics timestep.
const beats = new Float32Array(30), works = new Float32Array(30);
let sample = 0, calm = 0, lid = 9, fastFor = 0, targetHz = 60;
function judge(dt, js) {
  if (!locals.length || document.hidden) {
    sample = calm = fastFor = 0;
    targetHz = 60;
    return;
  }
  beats[sample] = dt*1000;
  works[sample] = js;
  calm += dt;
  fastFor = Math.max(0, fastFor-dt);
  if (++sample < beats.length) return;
  sample = 0;
  beats.sort();
  works.sort();
  // Require sustained fast callbacks, then tolerate short stalls before reverting.
  if (beats[7] < 9.6) fastFor = 5;
  targetHz = fastFor > 0 ? 120 : 60;
  const frame = 1000/targetHz, gpu = post.ms, gap = beats[22], cpu = works[15];
  const low = budget(locals.length >= 3 ? .18 : .24);
  if (calm > 40) lid = 9;
  const top = Math.min(TOP, roof, lid, splitRoof(locals.length));
  let to = scale;
  const missed = gap > frame*1.18;
  // Do not repeatedly shrink the picture for a CPU bottleneck; when gpu timer query is unavailable (0), compare CPU against actual frame gap.
  if (gpu ? gpu > frame*.8 || missed && gpu > frame*.63 : missed && cpu < gap*.85) {
    if (calm > (targetHz === 120 ? .5 : .9)) {
      to *= gpu ? Math.max(.7, Math.min(.93, Math.sqrt(frame*.63/gpu))) : .82;
      lid = Math.max(low, scale*.97);
    }
  } else if (calm > 5 && gap < frame*1.09 && (gpu ? gpu < frame*.45 : cpu < frame*.54)) {
    to *= gpu ? Math.min(1.25, Math.sqrt(frame*.57/Math.max(gpu, 1))) : 1.1;
  }
  to = Math.max(low, Math.min(top, to));
  if (Math.abs(to/scale-1) > .04) {
    scale = to;
    calm = 0;
    if (post.took) post.took.length = 0;
    resize();
  }
}
// Every drawing program is prepared while the rest is still on its way, and everything is drawn once behind the start screen, so nothing is prepared in the middle of a jump
const pre = (() => { const cut = frameSlide({ pts: [[0,9,0],[0,8,6],[0,7,12],[0,6,18]], kind: '' }); Object.assign(cut, { first: true, last: false }); const hide = new T.Group(), wet = new T.Group(), P = { x: [0,1], z: [0,1], y: 0 }, b = { pos: new Int16Array(9), nor: new Int8Array(9), mat: new Uint8Array(3), col: new Uint8Array(12), idx: new Uint32Array([0,1,2]) };
  hide.add(blockMesh([0,0,0], b), panelMesh([[0,0,0,1,1,1,4]]), ...[1,2,3].map(l => slidePipe(cut, lightAt, l)), obstacle({ t: 'saw', a: 0, m: 0 }), obstacle({ t: 'wall', a: 1, m: 0 })); pool(wet, P, lightAt); wet.add(lavaPool(P), slideWater(cut, lightAt)); fall(wet, { p: [0,1,0], d: [0,0,1], w: 1, y: 0 }, lightAt); for (const k of ['coin','gem']) { const q = new Cubes(hide, 1, k); q.begin(); q.add(0,0,0,1,1,1,1); q.end(); } const c1 = new Cubes(hide, 1), s1 = new Soft(wet, 1); c1.begin(); c1.add(0,0,0,1,1,1,1); c1.end(); s1.begin(); s1.add(0,0,0,1,1,1,1,1); s1.end(); hide.traverse(o => o.frustumCulled = false); wet.traverse(o => o.frustumCulled = false); scene.add(hide); water.add(wet);
  const c = new T.PerspectiveCamera(66, 1.6, .06, 900); c.position.set(6, 1.7, 6); c.updateMatrixWorld(); const done = Promise.all([ren.compileAsync(scene, c), ren.compileAsync(water, c), ...[post.copy, post.down, post.out].map(m => { const s = new T.Scene(); s.add(new T.Mesh(post.q.geometry, m)); return ren.compileAsync(s, post.cam); })]).catch(e => console.warn('prepare', e)); hide.visible = wet.visible = false; return { hide, wet, done }; })();
async function warm() { const { hide, wet, done } = pre; { const c = new T.PerspectiveCamera(66, 1.6, .06, 900), lying = new T.Group(), held = new T.Group(); for (const w of [0,1,3,4,6]) { lying.add(arms(w, true)); held.add(arms(w)); } await Promise.all([ren.compileAsync(lying, c, scene), ren.compileAsync(held, gunCam, gunScene)]).catch(e => console.warn('prepare', e)); for (const o of [held, lying]) o.traverse(m => { for (const t of ['map','normalMap','roughnessMap']) if (m.material?.[t]) ren.initTexture(m.material[t]); }); } await done; post.hush = true; post.out.uniforms.uDream.value.set(1,0,0,0); const cam = dreamCam, size = k => { scale = k; resize(); return canvas.width*canvas.height; };
  cam.position.set(6, 1.7, 9); cam.lookAt(6, 1.2, 20); cam.updateMatrixWorld(); stream([[[6,1.7,9], 90]]); hide.visible = wet.visible = true; vfx.prewarmGroup(water); size(budget(.2)); post.render(scene, water, [{ cam, r: [0,0,1,1], gun: gunScene, gunCam, before() {} }]); hide.visible = wet.visible = false; vfx.finishPrewarm();
  mark('programs'); for (let i = 0; i < 50; i++) { drainReadyChunks(8); if ([[0,0,0],[0,0,1],[0,0,2]].every(b => !sides.has(bkey(...b)) || blocks.get(bkey(...b))?.done)) break; await new Promise(r => setTimeout(r, 40)); } drainReadyChunks(8); // the first room and what you see from it
  // Skip synchronous gl.readPixels() stalls at startup; start at the tier budget and let 30-frame judge() tune smoothly.
  size(Math.min(TOP, roof, budget(compact ? .30 : weak ? .38 : .65)));
  window.__warm = { chip, lite: !!LD.LITE, noSsr: !!LD.NO_SSR, scale };
  post.hush = false; }
// the way down is fetched before you are on it: along the slide you ride, or the one you stand beside
function ahead(l) { const q = l.body?.sl, o = [], put = (S, i) => { for (const m of [36, 76, 120, 170]) if (i+m < S.n+30) o.push([S.C[Math.min(S.n-1, i+m)], 26]); }; if (q) { const S = slides[q.k]; if (S) put(S, Math.floor((q.s || 0)*2)); } else for (const S of L.slides) if (Math.abs(S.C[0][1]-l.cp[1]) < 6 && dist(S.C[0], l.cp) < 22) { put(S, 0); break; } return o; }
let busy = 0, last = performance.now(), fps = 60, menuT = 0;
const touchKeys = touch && !compact ? $$('#t button') : [];
const meter = /(?:^#|[,&])fps(?:$|[,&])/.test(location.hash) ? document.createElement('span') : null;
if (meter) $('#build').appendChild(meter);
let meterAt = 0, meterFrames = 0;
// the picture for a report is taken in the same breath as it is drawn; afterwards the canvas is empty
const shotNow = () => { if (!snap) return; const f = snap; snap = null; try { canvas.toBlob(f, 'image/jpeg', .9); } catch { f(null); } };
function makeReports() { const l = () => locals.find(l => l.cp) || null; const callbacks = { sendWs: sendReportWs, picture: () => new Promise((ok, no) => { snap = b => b ? ok(b) : no(new Error('no picture')); setTimeout(() => no(new Error('late')), 3000); }), opened() { document.exitPointerLock?.(); $('#menu').hidden = true; for (const k in keys) keys[k] = false; mouse.b = false; }, closed() { if (locals.length) grab(); },
  meta() { const q = l(), p = q?.body?.p, r = inRoom, d = q?.data; return { name: q?.name || $('#name').value, p: p?.map(v => +v.toFixed(2)), yaw: q && +q.yaw.toFixed(3), pitch: q && +q.pitch.toFixed(3), level: d?.lvl, room: r && { th: r.th, b: r.b.map(v => +v.toFixed(1)) }, hp: d?.hp, gold: d?.gold, fps: Math.round(fps), sharp: +scale.toFixed(2), ms: +(post.ms || 0).toFixed(1), size: [innerWidth, innerHeight], chip, v: q?.body?.v?.map(v => +v.toFixed(2)), duck: !!q?.body?.duck, slide: q?.body?.sl ? { id: slides[q.body.sl.k]?.id, s: +q.body.sl.s.toFixed(1), th: +q.body.sl.th.toFixed(2), v: +q.body.sl.v.toFixed(1) } : null, eye: q?.eye?.map(v => +v.toFixed(2)), fov: q?.cam?.fov, ends: L.w.rooms.length+' rooms', guns: d?.guns, ammo: d?.ammo, on: new Date().toISOString(), near: [...S.mo.values()].slice(0, 12).map(m => m.k+' '+m.p.map(v => v.toFixed(0)).join('/')) }; } };
  reports = window.dungeonReports ||= new Reports(callbacks);
  reports.g = callbacks;
  const report = $('#report');
  report.textContent = touch ? 'Report / request a feature' : 'Report / request a feature (Ctrl+B)';
  report.onclick = () => reports.open();
 }
let onN = 0, aheadT = 0; const _v1 = new T.Vector3(), _v2 = new T.Vector3(), _v3 = new T.Vector3(), _loc = [], _on = [], _cps = [], _V = [], _EMPTY = [], _bodyOf = pid => mine(pid)?.body, _seenP = new Set(), _hudHidden = { hidden: true }, _hudState = {}, _hudRadar = { pos: null, yaw: 0, pings: null }, _EMPTY_HUD = {};
function loop(now) { requestAnimationFrame(loop); const t0 = performance.now(); const dt = Math.min(.1, Math.max(.001, (now-last)/1000)); last = now; if (dt < .09) { fps += (1/dt-fps)*.05; } judge(dt, busy); drainReadyChunks(2);
  U.uTime.value = now/1000%1000; U.uMood.value += ((S.w?.nightmare ? 1 : 0)-U.uMood.value)*Math.min(1, dt*1.4); boxes(dt); syncEnts(dt, now); scanPads(); const time = clock(now)/1000;
  for (let i = 0; i < saws.length; i++) { const { m, o, F } = saws[i]; if (!m.visible) continue; const u = m.userData;
    if (!u.placed) { u.placed = 1; m.position.set(F.C[0], F.C[1], F.C[2]); if (o.t === 'saw') { m.quaternion.setFromRotationMatrix(pm.makeBasis(_v1.set(F.B[0], F.B[1], F.B[2]), _v2.set(F.N[0], F.N[1], F.N[2]), _v3.set(-F.T[0], -F.T[1], -F.T[2]))); for (let j = 0; j < u.move.children.length; j++) if (u.move.children[j] !== u.blade) u.move.children[j].rotation.z = Math.PI; } else { m.quaternion.setFromRotationMatrix(pm.makeBasis(_v1.set(F.B[0]*o.a, F.B[1]*o.a, F.B[2]*o.a), _v2.set(F.N[0], F.N[1], F.N[2]), _v3.set(-F.T[0]*o.a, -F.T[1]*o.a, -F.T[2]*o.a))); } }
    if (o.t === 'saw') { const a = obsAngle(o, time); u.move.rotation.z = a; u.move.position.set(Math.sin(a)*1.72, -Math.cos(a)*1.72, 0); u.blade.rotation.z = -now*.035; } }
  if (!locals.length) { crispHud?.render(_hudHidden, now); if (now-menuT > (weak ? 32 : 15)) { menuT = now; dream(now); shotNow(); } return; }
  _loc.length = locals.length; for (let i = 0; i < locals.length; i++) _loc[i] = locals[i];
  for (let i = 0; i < _loc.length; i++) play(_loc[i], dt, now);
  if (touchKeys.length) solid($('#menu').hidden ? touchKeys : _EMPTY, dt); if (!locals.length) return;
  _on.length = 0; _cps.length = 0; let v = 0, bo = false, boRage = 0, sk = false;
  for (let i = 0; i < locals.length; i++) { const l = locals[i]; if (l.cp) { _on.push(l); _cps.push(l.cp); } if (l.body?.sl) v = Math.max(v, l.body.sl.v); if (l.boss) { bo = true; boRage = Math.max(boRage, l.bossAt ? Math.max(.25, 1-(l.bossAt.hp ?? 1)) : .5); } sk ||= l.body?.p[1] > 100; }
  if (rooms) rooms.update(blocks, _cps);
  wave4?.tick(dt, now);
  { const spLv = snd.getSpeakerMusicState?.()?.active ? 1 : 0; for (let i = 0; i < speakerM.length; i++) { const sm = speakerM[i]; if ((!spLv || !sm.visible) && !(sm.userData.pulse > .001)) continue; updateSpeakerPulse(sm, spLv, dt); } }
  const hudS = wave4 ? wave4.getHudState(now) : null;
  if (hudS) {
    const pings = hudS.pings, hasPings = !!(pings && pings.length);
    if (hasPings || pingM.size > 0) {
      _seenP.clear();
      if (hasPings) {
        for (let i = 0; i < pings.length; i++) {
          const p = pings[i];
          _seenP.add(p.id);
          let pm = pingM.get(p.id);
          if (!pm) { pm = pingBeaconMesh(p.kind); pm.position.set(p.pos[0], p.pos[1], p.pos[2]); scene.add(pm); pingM.set(p.id, pm); }
          updatePingBeacon(pm, (now - p.createdAt) / 1000);
        }
      }
      if (pingM.size > _seenP.size) {
        for (const [id, pm] of pingM) if (!_seenP.has(id)) { pm.dispose?.(); scene.remove(pm); pingM.delete(id); }
      }
    }
  }
  for (let i = flashes.length-1; i >= 0; i--) if ((flashes[i].t -= dt) <= 0) { flashes[i] = flashes[flashes.length-1]; flashes.pop(); }
  vfx.update(dt, world);
  if (_cps.length) {
    const cp0 = _cps[0], l0 = _on[0], amb = l0?.tw ? (l0.tw[0]+l0.tw[1]+l0.tw[2])/3*gloom(cp0[1]) : .2;
    vfx.emitSlideSpray(dt, S.pl.values(), slides, frame, lit3, _bodyOf);
    vfx.emitLava(dt, lavaPools, cp0);
    vfx.emitProjectiles(dt, S.sh, now, cp0);
    vfx.emitBosses(dt, S.bo, cp0);
    vfx.emitLootBeacons(dt, L.w.loot, S.taken, L.w.uses, S.got, S.dr, cp0);
    vfx.emitAtmosphere(dt, cp0, inRoom, U.uMood.value, amb, world);
  }
  drawCubes(dt, now); drawSoft(now); vfx.syncMeshes();
  if (now-hearT > 110) { hearT = now; const h = hear(v); snd.ambience(h); elsewhere(h, now); } snd.mood.boss = bo ? 1 : 0; snd.mood.bossRage = boRage; snd.mood.sky = sk ? 1 : 0;
  if (now-strT > 110 || _on.length !== onN) { onN = _on.length; const sr = _on.length >= 3 ? (compact ? 42 : 64) : _on.length === 2 ? (compact ? 48 : 78) : (compact ? 54 : 90); stream(_on.map(l => [l.cp, sr, l.seen?.b === bkeyAt(l.cp) ? l.seen.vis : null]), now+200, _on.flatMap(ahead)); strT = now; }
  made = 0;
  if (_on.length) {
    let gs = 0; for (let i = 0; i < _on.length; i++) { const l = _on[i]; gs += l.tw ? (l.tw[0]+l.tw[1]+l.tw[2])/3*gloom(l.cp[1]) : .3; }
    const g = gs/_on.length, to = Math.min(1.75, Math.max(.80, 1.06*Math.pow(.30/(g+.035), .24))), e = post.out.uniforms.uEx; e.value += (to-e.value)*Math.min(1, dt*(to < e.value ? 1.7 : .55)); // eyes: quick to the light, slow to the dark
    _V.length = _on.length; const invW = 1/innerWidth, invH = 1/innerHeight;
    for (let i = 0; i < _on.length; i++) { const l = _on[i], lr = l.r, vr = l._vr || (l._vr = [0,0,0,0]); vr[0] = lr[0]*invW; vr[1] = 1-(lr[1]+lr[3])*invH; vr[2] = lr[2]*invW; vr[3] = lr[3]*invH; _V[i] = viewOf(l.cam, vr, l); }
    if (!made && now-aheadT > 90) { aheadT = now; ensure(close, 1); } post.render(scene, water, _V); for (let i = 0; i < _on.length; i++) _on[i].wr.render(now);
    if (crispHud && _on.length) {
      const l0 = _on[0], ws0 = l0._ws;
      _hudState.view = ws0 ? ws0.view : null;
      _hudState.menu = ws0 ? ws0.menu : null;
      _hudState.shop = ws0 ? ws0.shop : null;
      _hudState.reloading = ws0 ? ws0.reloading : false;
      _hudState.reloadProgress = ws0 ? ws0.reloadProgress : 0;
      _hudState.prompt = ws0 ? ws0.prompt : '';
      _hudState.p = ws0 ? ws0.p : null;
      _hudState.hidden = pauseCtrl.paused || !$('#menu').hidden;
      _hudState.mag = l0.data?.mag?.[l0.w];
      _hudState.magSize = MAG_CAP[l0.w] || 0;
      _hudState.chamber = hudS ? hudS.chamber : undefined;
      _hudState.discoveryAt = hudS ? hudS.discoveryAt : undefined;
      _hudState.prompts = hudS ? hudS.prompts : undefined;
      _hudRadar.pos = l0.body?.p || null;
      _hudRadar.yaw = l0.yaw;
      _hudRadar.pings = hudS ? hudS.pings : undefined;
      crispHud.render(_hudState, now, _hudRadar, hudS || _EMPTY_HUD, l0);
    }
    if (pauseCtrl.paused && pauseUI) { pauseUI.show(pauseState()); pauseUI.render(now); }
    shotNow();
    if (meter) {
      if (!meterAt || document.hidden) { meterAt = now; meterFrames = 0; }
      else if ((meterFrames++, now-meterAt >= 1000)) {
        meter.textContent = ' · '+Math.round(1000*meterFrames/(now-meterAt))+' fps · '+canvas.width+'×'+canvas.height;
        meterAt = now; meterFrames = 0;
      }
    }
  } busy = performance.now()-t0; }
// the wait: a dim picture of the place and one thin line that fills
function load01(n) { const at = { fetched: .35, mapped: .45, built: .55, doors: .62, surfaces: .75, programs: .88, warm: 1 }[n], e = $('#wait b'); if (e && at) e.style.transform = `scaleX(${at})`; if (n === 'warm') setTimeout(() => $('#wait')?.remove(), 900); }
{ const early = () => { if (ready) return; mn.draw(view()); setTimeout(early, 80); }; early(); }
// a bad moment on the wifi is tried again and does not stop the game from opening
async function got(f, as) {
  for (let go = 0; ; go++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);
    try {
      const r = await fetch(f, { signal: controller.signal });
      if (!r.ok) throw new Error(f+' '+r.status);
      return await r[as]();
    } catch (e) {
      if (go > 4) throw e;
      await new Promise(r => setTimeout(r, 400 << go));
    } finally { clearTimeout(timer); }
  }
}
const mark = n => { performance.mark(n); load01(n); }; try { resize(); snd.readyBloodDsp?.().catch?.(() => {}); initBloodEngine().catch(() => {}); const held = loadArms().then(() => mirror(surround(ren, compact))), surf = loadSurfaces(ren), mapped = got('map.bin', 'arrayBuffer'); const [wt, cb, cj] = await Promise.all([got('world.json', 'text'), got('creatures.bin', 'arrayBuffer'), got('creatures.json', 'json'), held]); mark('fetched'); const wj = JSON.parse(wt); await new Promise(r => setTimeout(r)); setCreatures(cb, cj); U.uZ.value.set(...wj.zones); L = new Layout(wj); snd.setWorldSampler((x, y, z) => L.cell(fl(x*2), fl(y*2), fl(z*2))); if (compact) L.cacheLimit = 512; waterPools = L.w.water.filter(q => q.k === 0); lavaPools = L.w.water.filter(q => q.k === 1); world = new World(L); setSlides(L.slides); for (const l of wj.panels) { const k = bkey(fl(l[0]/12), fl((l[1]+1.9)/12), fl(l[2]/12)); panelsIn.has(k) || panelsIn.set(k, []); panelsIn.get(k).push(l); const c = lampKey([fl(l[0]/12), fl((l[1]+1.9)/12), fl(l[2]/12)]); lampList.has(c) || lampList.set(c, []); lampList.get(c).push(l); } { const m = new DataView(await mapped); for (let i = 0; i < m.byteLength; i += 8) sides.set(bkey(m.getInt16(i, true), m.getInt16(i+2, true), m.getInt16(i+4, true)), m.getUint8(i+6)); } strT = 0; stream([[[6,1.7,9], compact ? 48 : 60]]); await new Promise(r => setTimeout(r)); mark('mapped'); cubes = new Cubes(scene, compact ? 1400 : 2600); still = new Cubes(scene, compact ? 1400 : 2600); coins = new Cubes(scene, compact ? 420 : 700, 'coin'); gems = new Cubes(scene, compact ? 180 : 300, 'gem'); coinsS = new Cubes(scene, compact ? 1000 : 1800, 'coin'); gemsS = new Cubes(scene, compact ? 420 : 700, 'gem'); soft = new Soft(water, compact ? 500 : 1500); prepare(); await new Promise(r => setTimeout(r)); buildThings(); mark('built'); { const c = location.pathname.match(/\/(\d{6})\/$/)?.[1]; if (c) { const t = c.slice(0,3)+' '+c.slice(3); $('.url').textContent = t; $('#how').textContent = 'play.ce-net.com, The Dungeon, then this code'; $('#phn').textContent = 'code '+t; $('#phn').classList.add('code'); document.title = 'The Dungeon '+t; try { localStorage.setItem('dd.codes', JSON.stringify([c, ...JSON.parse(localStorage.getItem('dd.codes') || '[]').filter(x => x !== c)].slice(0, 3))); } catch {} } else fetch('url').then(r => r.text()).then(u => { for (const e of $$('.url')) e.textContent = u; }).catch(() => {}); } let maker = null; try { maker = new Worker(new URL('./rooms-worker.js', import.meta.url), { type: 'module' }); maker.postMessage({ w: wt, seed: wj.seed, doors: [], compact }); } catch { maker?.terminate(); maker = null; } rooms = new Rooms({ compact, weak, worker: maker, T, L, L2: L, world, seed: wj.seed, scene, model, stuffMat, place, doors: [], rewall, unplace: m => { touched(); const i = statics.findIndex(s => s.m === m); if (i >= 0) statics.splice(i, 1); } }); if (S.w) rooms.turns(S.w.tr || []); mark('doors'); const sharpen = await surf; mark('surfaces'); await warm(); mark('warm'); snd.ready(); await new Promise(r => setTimeout(r, 60)); ready = true; makeReports(); if (S.w) applyWorld(S.w); connect(); lobbyChanged(); mn.draw(view());
wave4 = createWave4Bridge({
  S, L, locals, world, canvas, blocks, snd, menu: mn, pauseUI, streaming: rooms,
  radarIntervalMs: compact ? 175 : 80,
  send,
});
for (const sp of wave4.getChamberSpeakers()) { const sm = speakerMesh(sp.pos, sp.normal); speakerM.push(place(sm, sp.pos, 0)); }
mn.setHandlers?.({ onDropPing: opts => wave4.dropPing(opts), onShareTrana: opts => wave4.shareCurrentWorld(opts) });
if (window.__ddWave4) {
  const bloodStatus = window.__ddWave4.blood = { engine: null, world: null, ready: false };
  Promise.allSettled([initBloodEngine(), getBloodWorld()]).then(([eng, wld]) => {
    const info = bloodEngineInfo();
    bloodStatus.engine = eng.status === 'fulfilled' && eng.value && info.version === 400 && info.subsystems === 63 ? info : null;
    bloodStatus.world = wld.status === 'fulfilled' && wld.value.abiVersion() === EXPECTED_ABI_VERSION ? wld.value : null;
    bloodStatus.ready = !!(bloodStatus.engine && bloodStatus.world);
  }).catch(() => { bloodStatus.ready = false; });
}
$('#go').disabled = false;
window.dungeonLoaded?.(true);
requestAnimationFrame(loop); sharpen(() => sent > 0); window.__dd = { rooms, reports, world, L, vfx, snd, wave4, hud: crispHud, get blood() { return getBloodTelemetry(); }, still: () => still, blocks, menu: mn, pause: pauseCtrl, tier, enter, S, locals, scene, ren, U, lazy, post, readPad, padKind, sw, get fps() { return fps; }, get targetHz() { return targetHz; }, get scale() { return scale; } }; } catch (e) { console.error(e); window.dungeonLoaded?.(false); }
if (navigator.wakeLock) document.addEventListener('pointerdown', () => navigator.wakeLock.request('screen').catch(() => {}), { once: true });
