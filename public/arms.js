// What you hold: real models with real surfaces, in gloved hands. Packed by tools/arms.py; weapons by Poly Haven (CC0), hands from the WebXR input profiles (MIT).
import * as T from './three.module.js';
import { bloodVfx as bv } from './blood-vfx.js';
const NAME = ['pistol', 'rifle', 'pistol', 'grenade', 'hatchet', 'fist', 'torch'];
let kit = null;
// leather and cloth are drawn here once: grain, creases and a weave, as a height that becomes a normal map
function woven(kind) { const n = 256, c = document.createElement('canvas'); c.width = c.height = n; const x = c.getContext('2d'), I = x.createImageData(n, n), H = new Float32Array(n*n), R = (i, j, s) => { const v = Math.sin((i*127.1+j*311.7+s*74.7)%6283)*43758.5453; return v-Math.floor(v); };
  if (kind === 'glove') { const P = []; for (let i = 0; i < 24; i++) for (let j = 0; j < 24; j++) P.push([(i+R(i,j,1))/24*n, (j+R(i,j,2))/24*n]); for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const a = Math.floor(i/n*24), b = Math.floor(j/n*24); let d1 = 1e9, d2 = 1e9; for (let u = -1; u < 2; u++) for (let v = -1; v < 2; v++) { const q = P[((a+u+24)%24)*24+(b+v+24)%24]; let dx = Math.abs(q[0]-i), dy = Math.abs(q[1]-j); dx = Math.min(dx, n-dx); dy = Math.min(dy, n-dy); const d = Math.hypot(dx, dy); if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d; } H[j*n+i] = Math.min(1, (d2-d1)/4); } }
  else for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const u = i/4, v = j/4, over = (Math.floor(u)+Math.floor(v))%3 === 0; H[j*n+i] = (over ? Math.sin((u%1)*Math.PI) : Math.sin((v%1)*Math.PI))*.8+R(i, j, 3)*.2; }
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const h = (a, b) => H[((b+n)%n)*n+(a+n)%n], k = (j*n+i)*4; I.data[k] = 128+(h(i-1,j)-h(i+1,j))*70; I.data[k+1] = 128+(h(i,j-1)-h(i,j+1))*70; I.data[k+2] = 255; I.data[k+3] = 255; } x.putImageData(I, 0, 0); const t = new T.CanvasTexture(c); t.wrapS = t.wrapT = T.RepeatWrapping; t.anisotropy = 8; return t; }
async function get(f, as) { for (let n = 0;; n++) try { const r = await fetch(f); if (!r.ok) throw new Error(f+' '+r.status); return await r[as](); } catch (e) { if (n > 4) throw e; await new Promise(r => setTimeout(r, 400 << n)); } }
export async function loadArms(at = './arms/') { if (kit) return kit; const [js, buf] = await Promise.all([get(at+'arms.json', 'json'), get(at+'arms.bin', 'arrayBuffer')]);
  const L = new T.TextureLoader(), mats = {}, tex = (k, c) => new Promise(ok => L.load(`${at}${k}_${c}.webp`, t => { t.flipY = false; t.wrapS = t.wrapT = T.RepeatWrapping; t.anisotropy = 8; if (c === 'd') t.colorSpace = T.SRGBColorSpace; ok(t); }, undefined, () => ok(null)));
  await Promise.all(Object.entries(js.tex).map(async ([k, has]) => { const [d, a, n] = await Promise.all(['d', 'a', 'n'].map(c => has.includes(c) ? tex(k, c) : null)); mats[k] = new T.MeshStandardMaterial({ map: d, roughnessMap: a, metalnessMap: a, normalMap: n, roughness: 1, metalness: a ? 1 : 0 }); }));
  const lg = woven('glove'), lc = woven('sleeve'); lg.repeat.set(5, 5); lc.repeat.set(9, 9);
  mats.glove = new T.MeshStandardMaterial({ color: '#2a1c13', roughness: .52, normalMap: lg, normalScale: new T.Vector2(.9, .9) }); mats.sleeve = new T.MeshStandardMaterial({ color: '#2c332f', roughness: .95, normalMap: lc, normalScale: new T.Vector2(1.1, 1.1), side: T.DoubleSide });
  const geo = {}; for (const k in js.parts) geo[k] = js.parts[k].map(p => { const g = new T.BufferGeometry(), b = new T.InterleavedBuffer(new Float32Array(buf, p.v, p.nv*8), 8); g.setAttribute('position', new T.InterleavedBufferAttribute(b, 3, 0)); g.setAttribute('normal', new T.InterleavedBufferAttribute(b, 3, 3)); g.setAttribute('uv', new T.InterleavedBufferAttribute(b, 2, 6)); g.setIndex(new T.BufferAttribute(new Uint32Array(buf, p.i, p.ni), 1)); return { n: p.n, m: p.m, g }; });
  return kit = { geo, mats }; }
/** what the steel mirrors, for everything held and everything lying about */
export const mirror = env => { for (const m of Object.values(kit.mats)) m.envMap = env; };
/** weapon w as a group. bare: without the hands and with a light of its own, as it lies on the floor or hangs on somebody else */
export function arms(w, bare) { const o = new T.Group(), own = {}; o.userData.weapon = w; o.userData.bare = !!bare; o.userData.j = {}; for (const p of kit.geo[NAME[w]]) { if (bare && p.n === 'hand') continue; const m = new T.Mesh(p.g, bare ? own[p.m] ||= kit.mats[p.m].clone() : kit.mats[p.m]); m.frustumCulled = !!bare; if (p.n && p.n !== 'hand') o.userData.j[p.n] = m; o.add(m); }
  if (bare) { const v = new T.Vector3(.3, .3, .3), set = v.set.bind(v), copy = v.copy.bind(v), go = () => { const k = Math.max(.02, (v.x+v.y+v.z)/3*1.5); for (const m of Object.values(own)) m.envMapIntensity = k; }; v.set = (...a) => { set(...a); go(); return v; }; v.copy = q => { copy(q); go(); return v; }; o.userData.m = { uniforms: { uTint: { value: v } } }; } return o; }
/** the light where you stand, on what you hold */
export const lightArms = (sun, t, kick) => { const k = Math.max(t[0], t[1], t[2], .001), fk = Math.min(1, kick * 1.35); sun.color.setRGB(t[0]/k + (1.0 - t[0]/k)*fk, t[1]/k + (.78 - t[1]/k)*fk, t[2]/k + (.42 - t[2]/k)*fk); sun.intensity = Math.min(1.65, k*1.32)+kick*3.6; const e = Math.min(.72, k*.54)+kick*.48; for (const m of Object.values(kit.mats)) m.envMapIntensity = e; };

// Hold transforms are reset by the caller before each additive pose.
export function animateReload(g, w, p) {
  const offset = bv.bv_weapon_reload;
  g.position.x += offset(0, w, p);
  g.position.y += offset(1, w, p);
  g.position.z += offset(2, w, p);
  g.rotation.x += offset(3, w, p);
  g.rotation.y += offset(4, w, p);
  g.rotation.z += offset(5, w, p);
  const slide = g.userData?.j?.slide;
  if (slide) slide.position.z = offset(6, w, p);
}

// The lamp is created only when the bridge supplies a real magazine reading.
// Dispose its private resources on removal, never the shared arms kit.
const LED_COLORS = [0x52ff91, 0xffb52f, 0xff2921];
export function updateAmmoLED(group, rounds, capacity, time = 0) {
  const data = group.userData;
  let led = data.ammoLED;
  if (!Number.isFinite(rounds) || !(capacity > 0) || data.bare || data.weapon > 2) {
    if (led) led.visible = false;
    return;
  }
  if (!led) {
    led = data.ammoLED = new T.Mesh(new T.BoxGeometry(.006, .003, .002),
      new T.MeshBasicMaterial({ toneMapped: false }));
    led.frustumCulled = false;
    if (data.weapon === 1) led.position.set(0, .079, .049);
    else led.position.set(.007, .054, -.0075);
    (data.weapon === 1 ? group : data.j?.slide || group).add(led);
    group.addEventListener('removed', function releaseLED() {
      group.removeEventListener('removed', releaseLED);
      led.removeFromParent();
      led.geometry.dispose();
      led.material.dispose();
      data.ammoLED = null;
    });
  }
  led.visible = true;
  const state = bv.bv_weapon_ammo_led(rounds, capacity);
  led.material.color.setHex(LED_COLORS[state]).multiplyScalar(bv.bv_weapon_led_pulse(state, time));
  return state;
}

const idle = {};
export class WeaponSpring {
  constructor() {
    this._s = new Float64Array(34);
    this.out = {};
    this.reset();
  }

  reset() {
    this._s.fill(0);
    this._time = this._phase = this._prevKick = this._weapon = 0;
    this._prevYaw = this._prevPitch = NaN;
    this._sign = 1;
    const o = this.out;
    o.px = o.py = o.pz = o.rx = o.ry = o.rz = 0;
    return o;
  }

  impulseLand(impact = 6) {
    this._s[19] += bv.bv_weapon_impulse(18, 1, 0, impact, 1);
    this._s[21] += bv.bv_weapon_impulse(20, 1, 0, impact, 1);
  }

  impulseRecoil(w = 0, strength = 1) {
    this._weapon = w;
    this._sign = -this._sign;
    this._s[19] += bv.bv_weapon_impulse(18, 0, w, strength, this._sign);
    for (let i = 22; i <= 26; i += 2)
      this._s[i+1] += bv.bv_weapon_impulse(i, 0, w, strength, this._sign);
  }

  impulseVault(strength = 1) {
    for (let i = 28; i <= 32; i += 2)
      this._s[i+1] += bv.bv_weapon_impulse(i, 2, 0, strength, 1);
  }

  _step(i, h, target) {
    const s = this._s, x = s[i], v = s[i+1];
    s[i] = bv.bv_weapon_recoil_step(x, v, h, i, this._weapon, target, 0);
    s[i+1] = bv.bv_weapon_recoil_step(x, v, h, i, this._weapon, target, 1);
  }

  update(dt, state) {
    const st = state || idle, s = this._s, o = this.out;
    if (!Number.isFinite(dt) || dt <= 0) return o;
    const h = Math.min(dt, .25);
    this._time += h;
    const yaw = bv.bv_weapon_rate(this._prevYaw, st.yaw, st.turnYaw, h, 1);
    const pitch = bv.bv_weapon_rate(this._prevPitch, st.pitch, st.turnPitch, h, 0);
    this._prevYaw = st.yaw;
    this._prevPitch = st.pitch;
    if (st.land) this.impulseLand(st.land);
    if (st.mantled) this.impulseVault();
    const kick = bv.bv_weapon_kick(this._prevKick, st.kick);
    if (kick) this.impulseRecoil(st.weapon, kick);
    if (Number.isFinite(st.kick)) this._prevKick = st.kick;

    const ground = st.ground !== false, speed = ground ? st.speed : 0;
    const sprint = +st.sprint || 0;
    const phase = this._phase = bv.bv_weapon_phase(this._phase, st.bob, speed, ground, h);
    for (let i = 0; i < 10; i += 2)
      this._step(i, h, bv.bv_weapon_lag(i, yaw, pitch, st.strafe, ground ? 0 : st.vy));
    this._step(10, h, bv.bv_weapon_sway_x(this._time, phase, speed, sprint));
    this._step(12, h, bv.bv_weapon_sway_y(this._time, phase, speed, sprint));
    this._step(14, h, bv.bv_weapon_bob_roll(phase, speed, sprint));
    this._step(16, h, sprint);
    for (let i = 18; i < s.length; i += 2) this._step(i, h, 0);

    const pose = bv.bv_weapon_pose;
    o.px = pose(0, s[0], s[10], 0, 0, s[16]);
    o.py = pose(1, s[2], s[12], s[18], s[28], s[16]);
    o.pz = pose(2, s[22], 0, 0, 0, s[16]);
    o.rx = pose(3, s[6], s[20], s[24], s[30], s[16]);
    o.ry = pose(4, s[4], 0, 0, 0, s[16]);
    o.rz = pose(5, s[8], s[14], s[26], s[32], s[16]);
    return o;
  }
}

export const createWeaponFeel = () => new WeaponSpring();

export function applyWeaponFeel(g, feel, w = 0, lamp = false) {
  if (!g || !feel) return;
  const o = feel.out || feel, scale = lamp ? .35 : 1;
  g.position.x += o.px * (lamp ? -scale : 1);
  g.position.y += o.py * scale;
  g.position.z += o.pz * (lamp ? .15 : 1);
  g.rotation.x += o.rx * scale;
  g.rotation.y += o.ry * scale;
  g.rotation.z += o.rz * scale;
}
