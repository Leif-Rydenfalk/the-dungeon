// What you hold: real models with real surfaces, in gloved hands. Packed by tools/arms.py; weapons by Poly Haven (CC0), hands from the WebXR input profiles (MIT).
import * as T from './three.module.js';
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
export function arms(w, bare) { const o = new T.Group(), own = {}; o.userData.j = {}; for (const p of kit.geo[NAME[w]]) { if (bare && p.n === 'hand') continue; const m = new T.Mesh(p.g, bare ? own[p.m] ||= kit.mats[p.m].clone() : kit.mats[p.m]); m.frustumCulled = !!bare; if (p.n && p.n !== 'hand') o.userData.j[p.n] = m; o.add(m); }
  if (bare) { const v = new T.Vector3(.3, .3, .3), set = v.set.bind(v), copy = v.copy.bind(v), go = () => { const k = Math.max(.02, (v.x+v.y+v.z)/3*1.5); for (const m of Object.values(own)) m.envMapIntensity = k; }; v.set = (...a) => { set(...a); go(); return v; }; v.copy = q => { copy(q); go(); return v; }; o.userData.m = { uniforms: { uTint: { value: v } } }; } return o; }
/** the light where you stand, on what you hold */
export const lightArms = (sun, t, kick) => { const k = Math.max(t[0], t[1], t[2], .001), fk = Math.min(1, kick * 1.35); sun.color.setRGB(t[0]/k + (1.0 - t[0]/k)*fk, t[1]/k + (.78 - t[1]/k)*fk, t[2]/k + (.42 - t[2]/k)*fk); sun.intensity = Math.min(1.65, k*1.32)+kick*3.6; const e = Math.min(.72, k*.54)+kick*.48; for (const m of Object.values(kit.mats)) m.envMapIntensity = e; };
/** Smooth 4-phase firearm reload animation: cant & drop -> mag seat impulse -> slide/bolt rack -> return to battery */
export function animateReload(g, w, p) {
  const t = Math.max(0, Math.min(1, p));
  const ss = (a, b, x) => { const u = Math.max(0, Math.min(1, (x - a) / (b - a))); return u * u * (3 - 2 * u); };
  const in_ = ss(0.0, 0.22, t);
  const out = 1 - ss(0.80, 1.0, t);
  const hold = in_ * out;
  // Tactile magazine seat thump around t = 0.50..0.64
  const seat = t > 0.48 && t < 0.66 ? Math.sin(((t - 0.48) / 0.18) * Math.PI) : 0;
  // Crisp slide / bolt rack pullback around t = 0.66..0.86
  const rack = t > 0.66 && t < 0.88 ? Math.sin(((t - 0.66) / 0.22) * Math.PI) : 0;
  const rifle = w === 1;
  g.position.x += hold * (rifle ? 0.032 : 0.022) - seat * 0.008;
  g.position.y -= hold * (rifle ? 0.085 : 0.095) - seat * 0.026 + rack * 0.009;
  g.position.z -= hold * (rifle ? 0.030 : 0.042) + rack * 0.016;
  g.rotation.x += hold * (rifle ? -0.24 : -0.32) + seat * 0.095 - rack * 0.06;
  g.rotation.y += hold * (rifle ? 0.26 : 0.30);
  g.rotation.z += hold * (rifle ? 0.34 : 0.46) + rack * (rifle ? 0.14 : 0.08);
  const sl = g.userData?.j?.slide;
  if (sl) sl.position.z = -(rifle ? 0.086 : 0.040) * rack;
}

// Per-weapon recoil impulse profiles: [zKick, pitchKick, rollKick, yPop, stiffness]
const RECOIL_PROFILE = [
  [1.15, 3.80, 0.75, 0.14, 24], // 0: pistol
  [2.35, 2.75, 1.15, 0.20, 21], // 1: rifle
  [1.25, 4.10, 0.85, 0.16, 24], // 2: alt pistol
  [0.65, 1.60, 0.45, 0.10, 16], // 3: grenade
  [0.80, 1.80, 0.90, 0.12, 18], // 4: hatchet
  [0.55, 1.10, 0.40, 0.08, 20], // 5: fist
  [0.25, 0.45, 0.15, 0.04, 15], // 6: torch
];

const _clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const _fin = v => (Number.isFinite(v) ? v : 0);

/**
 * Exact analytical critically-damped 2nd-order spring integrator (ζ = 1).
 * Unconditionally stable with zero overshoot across arbitrary dt (0.001s .. 0.25s+).
 * Operates in-place on a flat Float64Array [x, v] pair at index `i` — zero allocations.
 */
function _stepSpring(buf, i, target, omega, dt) {
  const x = buf[i], v = buf[i + 1];
  const d = x - target;
  const c2 = v + omega * d;
  const e = Math.exp(-omega * dt);
  buf[i] = target + (d + c2 * dt) * e;
  buf[i + 1] = (v - omega * c2 * dt) * e;
}

/**
 * Zero-allocation critically-damped 2nd-order spring weapon feel engine.
 * Combines:
 *  1) Inertial turn lag / sway (yaw & pitch angular velocity + strafe bank)
 *  2) Walk / sprint figure-8 bob coupled to footstep phase + subtle breathing
 *  3) Landing weight dip (downward inertia + pitch dip)
 *  4) Punchy recoil kick + rotational recovery (per-weapon profiles)
 *  5) Vault / mantle hand-dip brace & crisp rise back to ready
 */
export class WeaponSpring {
  constructor() {
    // 14 springs × 2 floats (pos, vel) = 28 floats:
    //  0: swayX   2: swayY   4: swayRy  6: swayRx  8: swayRz
    // 10: bobX   12: bobY   14: bobRz  16: sprint
    // 18: landY  20: landRx
    // 22: recZ   24: recRx  26: recRz
    // 28: vltY   30: vltRx  32: vltRz
    this._s = new Float64Array(34);
    this._phase = 0;
    this._time = 0;
    this._prevYaw = null;
    this._prevPitch = null;
    this._prevKick = 0;
    this._recoilOmega = 22;
    this._recoilSign = 1;
    // Pre-allocated output pose mutated in place every frame (zero GC allocations)
    this.out = { px: 0, py: 0, pz: 0, rx: 0, ry: 0, rz: 0 };
  }

  /** Reset all spring state cleanly (e.g., on spawn, teleport, or weapon respawn). */
  reset() {
    this._s.fill(0);
    this._phase = 0;
    this._prevYaw = null;
    this._prevPitch = null;
    this._prevKick = 0;
    this.out.px = this.out.py = this.out.pz = 0;
    this.out.rx = this.out.ry = this.out.rz = 0;
    return this.out;
  }

  /** Inject landing impact impulse (impactSpeed in m/s or body.land scalar). */
  impulseLand(impact = 6) {
    const k = _clamp(_fin(impact), 0, 28);
    if (k <= 0) return;
    const s = this._s;
    // Critically-damped velocity impulse: peak displacement = v0 / (e * omega)
    s[19] -= _clamp(k * 0.145, 0.22, 1.55); // landY vel (omega = 14 -> peak up to -0.041m)
    s[21] -= _clamp(k * 0.36, 0.45, 3.20);  // landRx vel (omega = 15 -> peak dip)
  }

  /** Inject punchy weapon recoil kick + rotational recovery for weapon index `w`. */
  impulseRecoil(w = 0, strength = 1) {
    const prof = RECOIL_PROFILE[w] || RECOIL_PROFILE[0];
    const k = _clamp(_fin(strength), 0, 2.5);
    if (k <= 0) return;
    const s = this._s;
    this._recoilOmega = prof[4];
    this._recoilSign = -this._recoilSign;
    // Negative Z pulls weapon back toward shoulder; negative Rx climbs muzzle up in gunCam
    s[23] -= prof[0] * k;                       // recZ vel
    s[25] -= prof[1] * k;                       // recRx vel
    s[27] += prof[2] * k * this._recoilSign;    // recRz vel (subtle alternating torque)
    s[19] += prof[3] * k;                       // subtle upward wrist pop
  }

  /** Inject tactile vault / mantle hand-dip brace impulse. */
  impulseVault(strength = 1) {
    const k = _clamp(_fin(strength), 0, 2.0);
    if (k <= 0) return;
    const s = this._s;
    s[29] -= 2.35 * k;  // vltY vel (omega = 10 -> smooth ~-0.086m brace dip)
    s[31] += 5.40 * k;  // vltRx vel (barrel lowers while bracing)
    s[33] += 6.20 * k;  // vltRz vel (forearm cants inward across lip)
  }

  /**
   * Advance all critically-damped springs by `dt` seconds and write combined local offsets into `this.out`.
   * Zero heap allocations per call.
   *
   * @param {number} dt Frame delta in seconds (clamped safely to [0, 0.25]).
   * @param {object} [state] Optional frame telemetry:
   *   { yaw, pitch, turnYaw, turnPitch, speed, strafe, vy, ground, sprint, bob, kick, land, mantled, weapon }
   */
  update(dt, state) {
    const h = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.25) : 0;
    const s = this._s;
    const st = state || null;
    if (h === 0) return this.out;
    this._time += h;

    // 1. Angular velocity for turn lag / sway (accepts explicit turn rates OR yaw/pitch angles)
    let yawRate = 0, pitchRate = 0;
    if (st) {
      if (Number.isFinite(st.turnYaw)) {
        yawRate = st.turnYaw;
      } else if (Number.isFinite(st.yaw)) {
        if (this._prevYaw !== null) {
          let dy = st.yaw - this._prevYaw;
          while (dy > Math.PI) dy -= Math.PI * 2;
          while (dy < -Math.PI) dy += Math.PI * 2;
          yawRate = dy / Math.max(h, 0.004);
        }
        this._prevYaw = st.yaw;
      }
      if (Number.isFinite(st.turnPitch)) {
        pitchRate = st.turnPitch;
      } else if (Number.isFinite(st.pitch)) {
        if (this._prevPitch !== null) pitchRate = (st.pitch - this._prevPitch) / Math.max(h, 0.004);
        this._prevPitch = st.pitch;
      }

      // Optional event edge triggers for 1-line main.js wiring
      if (st.land > 0) this.impulseLand(st.land);
      if (st.mantled) this.impulseVault(1);
      if (Number.isFinite(st.kick)) {
        if (st.kick > this._prevKick + 0.35) this.impulseRecoil(st.weapon || 0, Math.min(1.5, st.kick));
        this._prevKick = st.kick;
      }
    }

    yawRate = _clamp(_fin(yawRate), -8, 8);
    pitchRate = _clamp(_fin(pitchRate), -6, 6);
    const speed = st ? _clamp(_fin(st.speed), 0, 14) : 0;
    const strafe = st ? _clamp(_fin(st.strafe), -1, 1) : 0;
    const vy = st ? _clamp(_fin(st.vy), -16, 12) : 0;
    const ground = st ? (st.ground !== false) : true;
    const sprintTarget = st ? _clamp(typeof st.sprint === 'number' ? st.sprint : (st.sprint ? 1 : 0), 0, 1) : 0;

    // Target turn lag / sway + air weightless float (gunCam: right is -x, forward is +z)
    const airY = ground ? 0 : _clamp(-vy * 0.0038, -0.028, 0.026);
    const tgtSwayX = _clamp(yawRate * 0.0068 - strafe * 0.009, -0.038, 0.038);
    const tgtSwayY = _clamp(-pitchRate * 0.0052 + airY, -0.038, 0.038);
    const tgtSwayRy = _clamp(yawRate * 0.022, -0.14, 0.14);
    const tgtSwayRx = _clamp(-pitchRate * 0.018 + airY * 1.4, -0.12, 0.12);
    const tgtSwayRz = _clamp(-yawRate * 0.016 - strafe * 0.042, -0.12, 0.12);

    _stepSpring(s, 0, tgtSwayX, 14, h);
    _stepSpring(s, 2, tgtSwayY, 14, h);
    _stepSpring(s, 4, tgtSwayRy, 16, h);
    _stepSpring(s, 6, tgtSwayRx, 16, h);
    _stepSpring(s, 8, tgtSwayRz, 14, h);

    // 2. Walk / sprint figure-8 bob tied to footstep phase + subtle idle breathing
    let phase;
    if (st && Number.isFinite(st.bob)) {
      phase = st.bob * 1.337;
    } else {
      if (ground && speed > 0.15) this._phase += (2.35 * speed / (0.65 + 0.22 * speed)) * 1.337 * h;
      phase = this._phase;
    }
    const moveK = ground ? _clamp(speed / 5.2, 0, 1.35) : 0;
    const breathX = Math.sin(this._time * 0.95) * 0.0014;
    const breathY = Math.cos(this._time * 1.90) * 0.0018;
    const bobAmp = moveK * (1 + sprintTarget * 0.45);
    const tgtBobX = Math.sin(phase) * 0.0105 * bobAmp + breathX;
    const tgtBobY = Math.abs(Math.cos(phase)) * 0.0115 * bobAmp - 0.005 * bobAmp + breathY;
    const tgtBobRz = Math.sin(phase) * 0.022 * bobAmp;

    _stepSpring(s, 10, tgtBobX, 18, h);
    _stepSpring(s, 12, tgtBobY, 18, h);
    _stepSpring(s, 14, tgtBobRz, 16, h);
    _stepSpring(s, 16, sprintTarget, 11, h);

    // 3. Landing weight dip recovery
    _stepSpring(s, 18, 0, 14, h);
    _stepSpring(s, 20, 0, 15, h);

    // 4. Recoil kick & rotational recovery
    const rw = this._recoilOmega;
    _stepSpring(s, 22, 0, rw, h);
    _stepSpring(s, 24, 0, rw * 0.85, h);
    _stepSpring(s, 26, 0, rw * 0.78, h);

    // 5. Vault / mantle hand-dip recovery
    _stepSpring(s, 28, 0, 10, h);
    _stepSpring(s, 30, 0, 10.5, h);
    _stepSpring(s, 32, 0, 10.5, h);

    // Combine into pre-allocated output struct
    const sp = s[16];
    const out = this.out;
    out.px = s[0] + s[10];
    out.py = s[2] + s[12] + s[18] + s[28] - sp * 0.048;
    out.pz = s[22] - sp * 0.012;
    out.rx = s[6] + s[20] + s[24] + s[30] + sp * 0.28;
    out.ry = s[4] - sp * 0.24;
    out.rz = s[8] + s[14] + s[26] + s[32] + sp * 0.12;
    return out;
  }
}

export const createWeaponFeel = () => new WeaponSpring();

/**
 * Apply spring offsets onto a held weapon/arm Three.js Group (additive over base HOLD pose).
 * Works cleanly with any object exposing `.position` and `.rotation` (no DOM required).
 */
export function applyWeaponFeel(g, feel, w = 0, lamp = false) {
  if (!g || !feel) return;
  const o = feel.out || feel;
  const scale = lamp ? 0.35 : 1;
  g.position.x += o.px * (lamp ? -scale : 1);
  g.position.y += o.py * scale;
  g.position.z += o.pz * (lamp ? 0.15 : 1);
  g.rotation.x += o.rx * scale;
  g.rotation.y += o.ry * scale;
  g.rotation.z += o.rz * scale;
}
