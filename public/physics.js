// Player physics: collision is against voxels; slides are ridden along their pipe. No DOM, so tests run it too.
import { R, obsAngle } from './slide.js';
const CELL = .5; export let slides = []; export const setSlides = s => slides = s;
// A grown person of 1.7 m, and a weaker pull than at home: 6.2 m/s² (the earth has 9.8). A trot of 3.4 m/s, a run of 6.4, and a jump
// that leaves the ground at 4.45 m/s, as an athlete's does, which here is 1.6 m high and a second and a half long
export const G = 6.2, JUMP = 4.45, SPEED = 3.4, RUN = 1.88, HW = 0.24, TALL = 1.7, DUCK = 0.85, CRAWL = .44, RIDE = R - 0.12;
export const COYOTE_TIME = 0.11, JUMP_BUFFER_TIME = 0.12, MANTLE_MIN = 0.45, MANTLE_MAX = 1.35, STEP_SMOOTH_DECAY = 14;

const GRID_CELL = 16;
const gridKey = (gx, gz) => (gx + 4096) * 8192 + (gz + 4096);
function buildXZGrid(items, getBox, pad = 0) {
  const m = new Map();
  if (!items || !items.length) return m;
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const b = getBox(it);
    if (!b) continue;
    const x0 = Math.floor((b[0] - pad) / GRID_CELL), x1 = Math.floor((b[1] + pad) / GRID_CELL);
    const z0 = Math.floor((b[2] - pad) / GRID_CELL), z1 = Math.floor((b[3] + pad) / GRID_CELL);
    for (let gx = x0; gx <= x1; gx++) {
      for (let gz = z0; gz <= z1; gz++) {
        const k = gridKey(gx, gz);
        let arr = m.get(k);
        if (!arr) m.set(k, arr = []);
        arr.push(it);
      }
    }
  }
  return m;
}
const _waterBox = q => (q && q.k === 0 ? q.b : null);
const _climbBox = c => (c ? [c[0], c[1], c[4], c[5]] : null);
const _voidBox = v => (v ? v.b : null);
const _softBox = s => (s ? [s[0], s[1], s[2], s[3]] : null);

export class World {
  constructor(layout) {
    this.l = layout;
    this.dyn = [];
    this._rayHit = { t: 0, n: [0, 1, 0], c: null, m: 0 };
    this._rayCell = [0, 0, 0];
    this._wRef = null; this._wLen = -1; this._wGrid = null;
    this._cRef = null; this._cLen = -1; this._cGrid = null;
    this._vRef = null; this._vLen = -1; this._vGrid = null;
    this._sRef = null; this._sLen = -1; this._sGrid = null;
  }
  cell(x, y, z) { return this.l.cell(x, y, z); }
  at(x, y, z) { const c = this.cell(Math.floor(x/CELL), Math.floor(y/CELL), Math.floor(z/CELL)); return c !== 0 && c !== 255; }
  box(x0, y0, z0, x1, y1, z1) {
    const e = 1e-4, f = Math.floor;
    const iy0 = f((y0+e)/CELL), iy1 = f((y1-e)/CELL);
    const iz0 = f((z0+e)/CELL), iz1 = f((z1-e)/CELL);
    const ix0 = f((x0+e)/CELL), ix1 = f((x1-e)/CELL);
    for (let y = iy0; y <= iy1; y++) for (let z = iz0; z <= iz1; z++) for (let x = ix0; x <= ix1; x++) {
      const c = this.cell(x, y, z);
      if (c !== 0 && c !== 255) return true;
    }
    const dyn = this.dyn;
    for (let i = 0; i < dyn.length; i++) {
      const b = dyn[i];
      if (x1 > b.x[0]+e && x0 < b.x[1]-e && y1 > b.y[0]+e && y0 < b.y[1]-e && z1 > b.z[0]+e && z0 < b.z[1]-e) return true;
    }
    return false;
  }
  hitXYZ(x, y, z, h) {
    const r = h <= CRAWL ? .17 : h === DUCK ? .20 : HW;
    return this.box(x - r, y, z - r, x + r, y + h, z + r);
  }
  waterSurfaceAt(x, y, z) {
    const arr = this.l.w?.water;
    if (!arr || !arr.length) return null;
    if (this._wRef !== arr || this._wLen !== arr.length) {
      this._wGrid = buildXZGrid(arr, _waterBox, 0);
      this._wRef = arr; this._wLen = arr.length;
    }
    const bucket = this._wGrid.get(gridKey(Math.floor(x / GRID_CELL), Math.floor(z / GRID_CELL)));
    if (!bucket) return null;
    let waterY = null;
    for (let i = 0; i < bucket.length; i++) {
      const q = bucket[i];
      if (x > q.b[0] && x < q.b[1] && z > q.b[2] && z < q.b[3] && y < q.y - .12 && y > q.y - 5.0) {
        if (waterY === null || q.y > waterY) waterY = q.y;
      }
    }
    return waterY;
  }
  climbAt(x, y, z, pad) {
    const arr = this.l.w?.climb;
    if (!arr || !arr.length) return null;
    if (this._cRef !== arr || this._cLen !== arr.length) {
      this._cGrid = buildXZGrid(arr, _climbBox, 0.5);
      this._cRef = arr; this._cLen = arr.length;
    }
    const bucket = this._cGrid.get(gridKey(Math.floor(x / GRID_CELL), Math.floor(z / GRID_CELL)));
    if (!bucket) return null;
    for (let i = 0; i < bucket.length; i++) {
      const c = bucket[i];
      if (x > c[0]-pad && x < c[1]+pad && y > c[2]-.15 && y < c[3]+.12 && z > c[4]-pad && z < c[5]+pad) return c;
    }
    return null;
  }
  // deep water at the bottom of a shaft: a long fall ends in it and you walk away
  soft(p) {
    const arr = this.l.w?.soft;
    if (!arr || !arr.length) return false;
    if (this._sRef !== arr || this._sLen !== arr.length) {
      this._sGrid = buildXZGrid(arr, _softBox, 0);
      this._sRef = arr; this._sLen = arr.length;
    }
    const bucket = this._sGrid.get(gridKey(Math.floor(p[0] / GRID_CELL), Math.floor(p[2] / GRID_CELL)));
    if (!bucket) return false;
    for (let i = 0; i < bucket.length; i++) {
      const s = bucket[i];
      if (p[0] > s[0] && p[0] < s[1] && p[2] > s[2] && p[2] < s[3] && Math.abs(p[1]-s[4]) < 4) return true;
    }
    return false;
  }
  // The foot of a deep shaft leads to another pool on this floor.
  gone(p) {
    const arr = this.l.w?.voids;
    if (!arr || !arr.length) return false;
    if (this._vRef !== arr || this._vLen !== arr.length) {
      this._vGrid = buildXZGrid(arr, _voidBox, 0);
      this._vRef = arr; this._vLen = arr.length;
    }
    const bucket = this._vGrid.get(gridKey(Math.floor(p[0] / GRID_CELL), Math.floor(p[2] / GRID_CELL)));
    if (!bucket) return false;
    for (let i = 0; i < bucket.length; i++) {
      const v = bucket[i], b = v.b;
      if (p[1] < v.y && p[1] > v.y-60 && p[0] > b[0] && p[0] < b[1] && p[2] > b[2] && p[2] < b[3]) return true;
    }
    return false;
  }
  hit(p, h) {
    return this.hitXYZ(p[0], p[1], p[2], h);
  }
  poolExit(p, level) {
    const data = this.l.w, water = data.water || [], zones = data.zones || [];
    const start = Math.abs(Math.floor(p[0]*29 + p[2]*43));
    const preferred = level === 1 ? water.find(v => v.pitExit && v.k === 0) : null;
    let tries = 0;
    for (let j = preferred ? -1 : 0; j < water.length && tries < 6; j++) {
      const { b, y, k } = j < 0 ? preferred : water[(start+j)%water.length];
      if (k !== 0 || (j >= 0 && zones.length && (y > zones[0] ? 1 : y > zones[1] ? 2 : 3) !== level)) continue;
      const x = (b[0]+b[1])/2, z = (b[2]+b[3])/2;
      if (Math.hypot(x-p[0],z-p[2]) < 12 || b[1]-b[0] < 2 || b[3]-b[2] < 2) continue;
      const q = [x, y+.25, z];
      tries++;
      if (this.gone(q) || this.hitXYZ(x, y+.25, z, TALL) || !this.box(x-.1,y-3,z-.1,x+.1,q[1],z+.1)) continue;
      if (water.some(w => w.k === 1 && x > w.b[0] && x < w.b[1] && z > w.b[2] && z < w.b[3] && Math.abs(y-w.y) < 4)) continue;
      return q;
    }
    const spawn = data.spawns?.[level-1]?.p || data.spawns?.[0]?.p;
    return spawn && !this.hit(spawn,TALL) ? [...spawn] : null;
  }
  // distance along a ray to the first wall (zero-alloc on the hot path via reusable scratch output)
  ray(o, d, max = 120, out = this._rayHit) {
    const ox = o[0], oy = o[1], oz = o[2];
    const dx = d[0], dy = d[1], dz = d[2];
    let t = 0, cx = Math.floor(ox/CELL), cy = Math.floor(oy/CELL), cz = Math.floor(oz/CELL);
    const sx = dx > 0 ? 1 : -1, sy = dy > 0 ? 1 : -1, sz = dz > 0 ? 1 : -1;
    const dtx = Math.abs(CELL/(dx || 1e-9)), dty = Math.abs(CELL/(dy || 1e-9)), dtz = Math.abs(CELL/(dz || 1e-9));
    const fx = ox/CELL - cx, fy = oy/CELL - cy, fz = oz/CELL - cz;
    let mx = (dx > 0 ? 1-fx : fx) * dtx, my = (dy > 0 ? 1-fy : fy) * dty, mz = (dz > 0 ? 1-fz : fz) * dtz;
    let ax = 0;
    const n = out.n;
    while (t < max) {
      const v = this.cell(cx, cy, cz);
      if (v !== 0 && v !== 255) {
        n[0] = ax === 0 ? -sx : 0; n[1] = ax === 1 ? -sy : 0; n[2] = ax === 2 ? -sz : 0;
        const rc = out === this._rayHit ? this._rayCell : (out.c || (out.c = [0, 0, 0]));
        rc[0] = cx; rc[1] = cy; rc[2] = cz;
        out.t = t; out.c = rc; out.m = v;
        return this.rayDyn(o, d, out);
      }
      if (mx < my) {
        if (mx < mz) { ax = 0; t = mx; mx += dtx; cx += sx; }
        else { ax = 2; t = mz; mz += dtz; cz += sz; }
      } else if (my < mz) {
        ax = 1; t = my; my += dty; cy += sy;
      } else {
        ax = 2; t = mz; mz += dtz; cz += sz;
      }
    }
    out.t = max; n[0] = 0; n[1] = 1; n[2] = 0; out.c = null; out.m = 0;
    return this.rayDyn(o, d, out);
  }
  rayDyn(o, d, best) {
    const dyn = this.dyn, len = dyn.length;
    if (!len) return best;
    const ox = o[0], oy = o[1], oz = o[2];
    const ivx = 1/(d[0] || 1e-9), ivy = 1/(d[1] || 1e-9), ivz = 1/(d[2] || 1e-9);
    for (let k = 0; k < len; k++) {
      const b = dyn[k];
      let a = 0, z = best.t, ax = 0;
      let p = (b.x[0]-ox)*ivx, q = (b.x[1]-ox)*ivx;
      if (p > q) { const tmp = p; p = q; q = tmp; }
      if (p > a) { a = p; ax = 0; }
      if (q < z) z = q;
      if (a >= z) continue;
      p = (b.y[0]-oy)*ivy; q = (b.y[1]-oy)*ivy;
      if (p > q) { const tmp = p; p = q; q = tmp; }
      if (p > a) { a = p; ax = 1; }
      if (q < z) z = q;
      if (a >= z) continue;
      p = (b.z[0]-oz)*ivz; q = (b.z[1]-oz)*ivz;
      if (p > q) { const tmp = p; p = q; q = tmp; }
      if (p > a) { a = p; ax = 2; }
      if (q < z) z = q;
      if (a < z && a > 0 && a < best.t) {
        best.t = a;
        best.n[0] = ax === 0 ? -Math.sign(d[0]) : 0;
        best.n[1] = ax === 1 ? -Math.sign(d[1]) : 0;
        best.n[2] = ax === 2 ? -Math.sign(d[2]) : 0;
        best.c = null;
        best.m = 3;
      }
    }
    return best;
  }
}
export const newBody = p => ({ p: [...p], v: [0,0,0], h: TALL, ground: false, duck: false, sl: null, cool: 0, burn: 0, ext: [0,0], coyote: 0, jumpBuf: 0, stepSmooth: 0, mantled: false, coyoteJump: false, bufferedJump: false, _mantleT: 0, _mantleY: null });
const GR = G; // the same pull in a pipe

// Module-level zero-allocation scratch buffers for 60Hz/120Hz step()
const _d = [0, 0, 0];
const _slipOffs = [0, 0, 0.12, -0.12, 0.3, -0.3];
const _stepUps = [0.26, 0.52];
const _fCur = { C: [0, 0, 0], T: [0, 0, 0], B: [0, 0, 0], N: [0, 0, 0], open: false, i: 0 };
const _fNxt = { C: [0, 0, 0], T: [0, 0, 0], B: [0, 0, 0], N: [0, 0, 0], open: false, i: 0 };

function _frameInto(S, s, out) {
  const f = Math.max(0, Math.min(S.n - 1.001, s * 2)), i = Math.floor(f), t = f - i;
  const C0 = S.C[i], C1 = S.C[i+1], T0 = S.T[i], T1 = S.T[i+1], B0 = S.B[i], B1 = S.B[i+1], N0 = S.N[i], N1 = S.N[i+1];
  out.C[0] = C0[0] + (C1[0]-C0[0])*t; out.C[1] = C0[1] + (C1[1]-C0[1])*t; out.C[2] = C0[2] + (C1[2]-C0[2])*t;
  out.T[0] = T0[0] + (T1[0]-T0[0])*t; out.T[1] = T0[1] + (T1[1]-T0[1])*t; out.T[2] = T0[2] + (T1[2]-T0[2])*t;
  out.B[0] = B0[0] + (B1[0]-B0[0])*t; out.B[1] = B0[1] + (B1[1]-B0[1])*t; out.B[2] = B0[2] + (B1[2]-B0[2])*t;
  out.N[0] = N0[0] + (N1[0]-N0[0])*t; out.N[1] = N0[1] + (N1[1]-N0[1])*t; out.N[2] = N0[2] + (N1[2]-N0[2])*t;
  out.open = S.open[i]; out.i = i;
  return out;
}
export function frame(S, s) {
  const f = Math.max(0, Math.min(S.n - 1.001, s*2)), i = Math.floor(f), t = f - i;
  const C0 = S.C[i], C1 = S.C[i+1], T0 = S.T[i], T1 = S.T[i+1], B0 = S.B[i], B1 = S.B[i+1], N0 = S.N[i], N1 = S.N[i+1];
  return {
    C: [C0[0]+(C1[0]-C0[0])*t, C0[1]+(C1[1]-C0[1])*t, C0[2]+(C1[2]-C0[2])*t],
    T: [T0[0]+(T1[0]-T0[0])*t, T0[1]+(T1[1]-T0[1])*t, T0[2]+(T1[2]-T0[2])*t],
    B: [B0[0]+(B1[0]-B0[0])*t, B0[1]+(B1[1]-B0[1])*t, B0[2]+(B1[2]-B0[2])*t],
    N: [N0[0]+(N1[0]-N0[0])*t, N0[1]+(N1[1]-N0[1])*t, N0[2]+(N1[2]-N0[2])*t],
    open: S.open[i], i,
  };
}
export function onSlide(F, th, h) {
  const r = RIDE - h, s = Math.sin(th)*r, c = -Math.cos(th)*r;
  return [F.C[0] + F.B[0]*s + F.N[0]*c, F.C[1] + F.B[1]*s + F.N[1]*c, F.C[2] + F.B[2]*s + F.N[2]*c];
}
function capture(b) {
  const px = b.p[0], py = b.p[1], pz = b.p[2];
  for (let k = 0; k < slides.length; k++) {
    const S = slides[k], bb = S.bb;
    if (px < bb[0][0] || px > bb[0][1] || py < bb[1][0] || py > bb[1][1] || pz < bb[2][0] || pz > bb[2][1]) continue;
    let best = 1e9, bi = 0;
    const SC = S.C;
    for (let i = 0; i < S.n; i++) {
      const c = SC[i], dx = c[0]-px, dy = c[1]-py, dz = c[2]-pz;
      const d = dx*dx + dy*dy + dz*dz;
      if (d < best) { best = d; bi = i; }
    }
    if (bi > S.n - 4) continue;
    const c = SC[bi], B = S.B[bi], N = S.N[bi], T = S.T[bi];
    const rx = px - c[0], ry = py - c[1], rz = pz - c[2];
    const a = rx*B[0] + ry*B[1] + rz*B[2];
    const n = rx*N[0] + ry*N[1] + rz*N[2];
    const t = rx*T[0] + ry*T[1] + rz*T[2];
    if (bi === 0 && t < 0) continue;
    const q = Math.hypot(a, n);
    if (n > 0.3 || q > R + 0.7 || (S.open[bi] && q < RIDE - 0.55 && b.v[1] < 0 && b.v[1] > -30 && q < 0.9)) continue;
    if (S.open[bi] && b.v[1] > 1) continue;
    if (q < RIDE - 0.75) continue;
    const vw = (b.v[0]*B[0] + b.v[1]*B[1] + b.v[2]*B[2]) / R;
    const vt = b.v[0]*T[0] + b.v[1]*T[1] + b.v[2]*T[2];
    b.sl = { k, s: bi*0.5 + Math.max(0, t), th: Math.atan2(a, -n), w: vw, v: Math.max(1.6, vt), h: 0, vh: 0 };
    b.duck = false;
    return true;
  }
  return false;
}
// inp: mx (right), mz (forward) in -1..1, jump (pressed this tick), yaw
export function step(b, inp, dt, w) {
  b.cool -= dt; b.hop = false; b.die = null; b.mantled = false; b.coyoteJump = false; b.bufferedJump = false;
  if (b.stepSmooth) {
    b.stepSmooth *= Math.exp(-STEP_SMOOTH_DECAY * dt);
    if (Math.abs(b.stepSmooth) < 1e-4) b.stepSmooth = 0;
  }
  if (b._mantleT > 0) {
    b._mantleT = Math.max(0, b._mantleT - dt);
    if (b._mantleT === 0) b._mantleY = null;
  }
  const sn = Math.sin(inp.yaw), cs = Math.cos(inp.yaw);
  if (b.sl) {
    b.coyote = 0; b.jumpBuf = 0; b.stepSmooth = 0; b._mantleT = 0; b._mantleY = null;
    const q = b.sl, S = slides[q.k], F = _frameInto(S, q.s, _fCur), nx = _frameInto(S, q.s + 1, _fNxt), steep = -F.T[1];
    const dtx = nx.T[0]-F.T[0], dty = nx.T[1]-F.T[1], dtz = nx.T[2]-F.T[2];
    const ice = S.kind === 'ice', turn = Math.hypot(dtx, dty, dtz), press = GR*Math.sqrt(Math.max(0, 1-steep*steep)) + q.v*q.v*turn, dir = Math.abs(cs*F.T[2] + sn*F.T[0]) > 0.3 ? Math.sign(cs*F.T[2] + sn*F.T[0]) : 0, flow = ice ? 0 : 2.6;
    q.v += (GR*steep - press*(ice ? .02 : .05) - (ice ? .013 : .036)*q.v*q.v + inp.mz*.9*dir + (q.v < flow ? (flow-q.v)*2.2 : 0)) * dt; q.v = Math.max(ice ? 2.4 : 1.4, Math.min(20, q.v));
    const bend = dtx*F.B[0] + dty*F.B[1] + dtz*F.B[2], wx = -cs*inp.mx + sn*inp.mz*0.4, wz = sn*inp.mx + cs*inp.mz*0.4;
    const steer = Math.max(-1, Math.min(1, wx*F.B[0] + wz*F.B[2]));
    q.w += (-GR/R*Math.sin(q.th) - bend*q.v*q.v/R + steer*5.4) * dt; q.w *= Math.exp(-1.3*dt); q.th += q.w*dt;
    if (q.h > 0 || q.vh > 0) { q.vh -= G*dt; q.h = Math.max(0, q.h + q.vh*dt); if (q.h === 0) q.vh = 0; if (q.h > 1.5) { q.h = 1.5; q.vh = 0; } }
    if (F.open) { const lim = 1.42; if (Math.abs(q.th) > lim) { q.th = lim*Math.sign(q.th); if (q.w*q.th > 0) q.w *= -0.3; } }
    q.s += q.v*dt;
    const rad = RIDE - q.h, sth = Math.sin(q.th)*rad, cth = -Math.cos(q.th)*rad;
    b.p[0] = F.C[0] + F.B[0]*sth + F.N[0]*cth;
    b.p[1] = F.C[1] + F.B[1]*sth + F.N[1]*cth;
    b.p[2] = F.C[2] + F.B[2]*sth + F.N[2]*cth;
    b.v[0] = F.T[0]*q.v; b.v[1] = F.T[1]*q.v; b.v[2] = F.T[2]*q.v;
    b.ground = q.h === 0; b.h = TALL;
    for (let oi = 0; oi < S.obs.length; oi++) { const o = S.obs[oi], ds = q.s - o.s; if (ds < -.9 || ds > .5) continue; const a = obsAngle(o, inp.t || 0); if (o.t === 'saw' ? Math.abs(q.th - a) < .40 && q.h < .95 && Math.abs(ds) < .55 : o.a*q.th > -.10 && Math.abs(ds) < .4) { b.die = o.t; return; } }
    if (inp.jump) { b.hop = true;
      if (F.open) {
        const lat = steer*6.5 + q.w*0.8;
        b.v[0] = F.T[0]*q.v*0.75 + F.B[0]*lat;
        b.v[1] = Math.max(F.T[1]*q.v*0.75 + F.B[1]*lat, 0) + JUMP;
        b.v[2] = F.T[2]*q.v*0.75 + F.B[2]*lat;
        b.p[1] += 0.3; b.sl = null; b.cool = 0.35; b.ground = false; return;
      }
      if (q.h === 0) { q.vh = 4.1; q.h = 0.01; } }
    if (q.s >= S.len - 0.3) { b.v[0] = F.T[0]*q.v; b.v[1] = F.T[1]*q.v + .5; b.v[2] = F.T[2]*q.v; b.sl = null; b.cool = 0.8; b.ground = false; b.shot = true; }
    return;
  }
  // Crouch before moving, then unfold in stages only when the wider box fits.
  if (inp.duck && !b.duck) { b.duck = true; b.h = DUCK; }
  // walking and falling
  const l = Math.hypot(inp.mx, inp.mz), k = l > 1 ? 1/l : 1, sp = SPEED*(b.duck ? 0.55 : inp.run ? RUN : 1);
  const tx = (sn*inp.mz - cs*inp.mx)*k*sp, tz = (cs*inp.mz + sn*inp.mx)*k*sp, acc = b.ground ? (w.cell(Math.floor(b.p[0]*2), Math.floor((b.p[1]-.3)*2), Math.floor(b.p[2]*2)) === 17 ? 1.1 : 8.5) : (l > 0.1 ? 1.9 : 0.25), f = 1 - Math.exp(-acc*dt);
  b.v[0] += (tx - b.v[0])*f; b.v[2] += (tz - b.v[2])*f;
  const can = inp.abil || 0;
  if (b.ground) {
    b.again = 1;
    b.kicks = can & 1 ? 2 : 1;
    b.grip = can & 2 ? 2.6 : .48;
    b.fuel = Math.min(2.4, (b.fuel ?? 2.4)+dt*1.6);
    b.coyote = COYOTE_TIME;
  } else {
    b.coyote = Math.max(0, (b.coyote || 0) - dt);
  }
  b.fly = b.wall = b.kicked = b.swim = false;
  const waterY = w.waterSurfaceAt(b.p[0], b.p[1], b.p[2]);
  const sub = waterY !== null ? waterY - b.p[1] : 0;
  const swimming = sub > .55;
  const headSub = waterY !== null && b.p[1] + b.h - .18 < waterY - .04;
  if (b.wasHeadSub && !headSub) b.swimBreath = true;
  b.wasHeadSub = headSub;
  if (swimming) {
    b.swim = true; b.ground = false; b.coyote = 0; b.jumpBuf = 0; b._mantleT = 0; b._mantleY = null;
    const wSp = SPEED * (inp.run ? 1.18 : 0.82);
    const wx = (sn * inp.mz - cs * inp.mx) * k * wSp, wz = (cs * inp.mz + sn * inp.mx) * k * wSp;
    const wf = 1 - Math.exp(-5.2 * dt);
    b.v[0] += (wx - b.v[0]) * wf; b.v[2] += (wz - b.v[2]) * wf;
    if (inp.hold) {
      b.v[1] = Math.min(3.1, b.v[1] + 10.5 * dt);
      if (sub < 1.15 && inp.mz > .25 && w.hitXYZ(b.p[0]+sn*.34, b.p[1]+.2, b.p[2]+cs*.34, .9) && !w.hitXYZ(b.p[0]+sn*.34, waterY+.12, b.p[2]+cs*.34, TALL)) {
        b.v[1] = Math.max(b.v[1], JUMP * .95); b.hop = true;
      }
    } else if (inp.duck) {
      b.v[1] = Math.max(-2.1, b.v[1] - 6.5 * dt);
    } else {
      const targetVy = Math.max(-1.6, Math.min(1.6, (sub - 1.12) * 2.4));
      b.v[1] += (targetVy - b.v[1]) * (1 - Math.exp(-4.5 * dt));
    }
    const strokeEffort = l > .15 || inp.hold || inp.duck;
    if (strokeEffort) {
      b.swimT = (b.swimT || 0) + dt * (inp.run ? 1.55 : 1.05);
      if (b.swimT >= .74) {
        b.swimT -= .74;
        b.swimStroke = true;
        b.swimN = (b.swimN || 0) + 1;
        if (!headSub && b.swimN % 4 === 0) b.swimBreath = true;
      }
    }
  } else {
    b.jumpBuf = Math.max(0, (b.jumpBuf || 0) - dt);
    const hasHeadroom = !w.hitXYZ(b.p[0], b.p[1]+0.2, b.p[2], b.h);
    const wasGrounded = b.ground;
    const canCoyote = !wasGrounded && (b.coyote || 0) > 0;
    if ((wasGrounded || canCoyote) && (inp.jump || b.jumpBuf > 0) && hasHeadroom) {
      const fromBuf = !inp.jump && b.jumpBuf > 0;
      b.v[1] = JUMP; b.ground = false; b.hop = true;
      b.coyoteJump = canCoyote; b.bufferedJump = fromBuf;
      b.coyote = 0; b.jumpBuf = 0;
    } else if (!b.ground && !b.hop && inp.jump) {
      const fallDist = b.v[1] <= 0
        ? Math.min(1.3, Math.max(0.22, (-b.v[1]) * JUMP_BUFFER_TIME + 0.5 * G * JUMP_BUFFER_TIME * JUMP_BUFFER_TIME))
        : 0;
      const nearFloor = fallDist > 0 && w.box(b.p[0] - HW, b.p[1] - fallDist, b.p[2] - HW, b.p[0] + HW, b.p[1] - 1e-4, b.p[2] + HW);
      if (nearFloor) {
        b.jumpBuf = JUMP_BUFFER_TIME;
      } else if (!b.duck && (can & 1) && b.again > 0) {
        b.again = 0; b.v[1] = JUMP*1.02; b.hop = b.twice = true; b.jumpBuf = 0;
      } else if (!b.duck && b.kicks > 0) {
        const near = w.hitXYZ(b.p[0]+sn*.32, b.p[1]+.3, b.p[2]+cs*.32, .8);
        const power = near ? -5.8 : 8.5;
        b.v[0] = sn*power; b.v[2] = cs*power;
        b.v[1] = Math.max(b.v[1], near ? JUMP : 1.5);
        b.kicks--; b.hop = b.kicked = true; b.jumpBuf = 0;
      } else {
        b.jumpBuf = JUMP_BUFFER_TIME;
      }
    } else if (inp.jump) {
      b.jumpBuf = JUMP_BUFFER_TIME;
    }
    if (!b.duck && !b.kicked && inp.hold && inp.mz > .3 && b.grip > 0 &&
        w.hitXYZ(b.p[0]+sn*.30, b.p[1]+.5, b.p[2]+cs*.30, .6) &&
        !w.hitXYZ(b.p[0], b.p[1]+.1, b.p[2], b.h)) {
      b.wall = true; b.ground = false; b.grip -= dt; b.v[1] = Math.max(b.v[1], 2.9);
    }
    if (!b.wall && can & 8 && inp.hold && !b.ground && (b.fuel ?? 0) > 0 && b.v[1] < 4.2 && !b.hop) { b.fly = true; b.fuel -= dt; b.v[1] += (G+9)*dt; }
    b.v[1] = Math.max(-28, b.v[1] - G*dt);
  }
  const pad = HW + .12;
  const rung = !b.hop ? w.climbAt(b.p[0], b.p[1], b.p[2], pad) : null;
  b.climb = !!rung;
  if (rung) {
    b.coyote = 0; b.jumpBuf = 0; b._mantleT = 0; b._mantleY = null;
    const at = (rung[6] === 0 ? tx : tz)*rung[7]/sp;
    const up = at > .20 || (inp.hold && at > -.25);
    const dn = at < -.25 || inp.duck;
    const ax = rung[6] === 0 ? 0 : 2, sideAx = 2 - ax;
    if (up) {
      b.v[1] = 2.65; b.ground = false;
      if (b.p[1] >= rung[3] - .48) {
        b.v[ax] = rung[7] * 2.4;
      } else {
        b.v[ax] *= .22; b.v[sideAx] *= .45;
      }
    } else if (dn) {
      b.v[1] = -2.8;
      b.v[sideAx] *= .45;
    } else if (!b.ground) {
      b.v[1] = 0; b.v[ax] *= .25; b.v[sideAx] *= .35;
    }
    if (Math.abs(b.v[1]) > .35) {
      b.rungT = (b.rungT || 0) + Math.abs(b.v[1]) * dt;
      if (b.rungT >= .34) { b.rungT -= .34; b.ladderStep = true; }
    }
  }
  const n = Math.max(1, Math.ceil(Math.hypot(b.v[0], b.v[1], b.v[2])*dt/0.25));
  const invN = dt / n;
  _d[0] = b.v[0]*invN; _d[1] = b.v[1]*invN; _d[2] = b.v[2]*invN;
  const bp = b.p;
  for (let i = 0; i < n; i++) {
    for (let ai = 0; ai < 2; ai++) {
      const ax = ai === 0 ? 0 : 2;
      const dax = _d[ax];
      if (!dax) continue;
      const qx = ax === 0 ? bp[0] + dax : bp[0];
      const qy = bp[1];
      const qz = ax === 2 ? bp[2] + dax : bp[2];
      if (!w.hitXYZ(qx, qy, qz, b.h)) { bp[0] = qx; bp[2] = qz; continue; }
      let ok = false; const wantDown = l > 0.1;
      for (let ui = 0; ui < 2; ui++) {
        const up = _stepUps[ui];
        if ((b.ground || b.v[1] < 0.5) && !w.hitXYZ(qx, qy+up, qz, b.h) && !w.hitXYZ(bp[0], qy+up, bp[2], b.h)) {
          let lo = up > 0.3 ? 0.26 : 0, hi = up;
          for (let s = 0; s < 5; s++) {
            const m = (lo + hi) * 0.5;
            if (!w.hitXYZ(qx, qy+m, qz, b.h) && !w.hitXYZ(bp[0], qy+m, bp[2], b.h)) hi = m;
            else lo = m;
          }
          bp[0] = qx; bp[1] = qy + hi; bp[2] = qz;
          b.stepSmooth = Math.max(-0.65, Math.min(0.35, (b.stepSmooth || 0) - hi));
          ok = true;
          break;
        }
      }
      if (ok) continue;
      const stepSign = Math.sign(dax);
      const thx = ax === 0 ? qx + stepSign*.22 : qx;
      const thz = ax === 2 ? qz + stepSign*.22 : qz;
      if (wantDown && b.h > CRAWL && !w.hitXYZ(qx, qy, qz, CRAWL) && !w.hitXYZ(thx, qy, thz, CRAWL)) {
        b.duck = true; b.h = w.hitXYZ(thx, qy, thz, DUCK) || w.hitXYZ(qx, qy, qz, DUCK) ? CRAWL : DUCK;
        bp[0] = qx; bp[2] = qz; continue;
      }
      let mantlingNow = false;
      if (!b.duck && inp.mz > .3 && dax*(ax === 0 ? sn : cs) > 0 &&
          ((b.ground && (inp.run || inp.hold || inp.jump)) || (!b.ground && b.v[1] > -6) || b._mantleT > 0)) {
        const rx = ax === 0 ? qx + stepSign*.28 : qx;
        const rz = ax === 2 ? qz + stepSign*.28 : qz;
        if (b._mantleT > 0 && b._mantleY !== null) {
          const rem = b._mantleY - bp[1];
          if (rem > -0.05 && rem <= 0.34 &&
              !w.hitXYZ(qx, b._mantleY + 0.002, qz, b.h) &&
              !w.hitXYZ(rx, b._mantleY + 0.002, rz, TALL)) {
            const prevY = bp[1];
            bp[0] = qx; bp[1] = b._mantleY + 0.002; bp[2] = qz;
            const dy = bp[1] - prevY;
            if (dy > 0) b.stepSmooth = Math.max(-0.65, Math.min(0.35, (b.stepSmooth || 0) - dy));
            b.v[1] = Math.min(b.v[1], 0.45);
            _d[1] = b.v[1] * invN;
            b._mantleT = 0; b._mantleY = null;
            continue;
          }
        }
        const top = Math.floor((bp[1]+1.85)/CELL)*CELL;
        for (let y = top; y > bp[1]+MANTLE_MIN-1e-4; y -= CELL) {
          if (!w.at(rx,y-.02,rz)) continue;
          if (w.at(rx,y+.02,rz)) break;
          const up = y-bp[1];
          if (w.hitXYZ(bp[0],bp[1],bp[2],TALL+up) || w.hitXYZ(rx,y,rz,TALL) || w.hitXYZ(qx,y,qz,TALL)) break;
          if (up >= MANTLE_MIN && up <= MANTLE_MAX) {
            const fromGround = b.ground;
            if (b._mantleY !== y || b._mantleT <= 0) b.mantled = true;
            b._mantleY = y; b._mantleT = 0.42;
            const liftV = Math.min(5.2, Math.sqrt(2 * G * (up + 0.14)) + 0.65);
            b.v[1] = Math.max(b.v[1], liftV);
            _d[1] = b.v[1]*invN;
            b.wall = true; b.ground = false; b.coyote = 0;
            if (fromGround && inp.run) b.hop = true;
            mantlingNow = true;
          } else if (b.ground && inp.run && up <= 1.5) {
            b.v[1] = JUMP; _d[1] = JUMP*invN; b.hop = true; b.ground = false; b.coyote = 0;
          } else if (!b.ground) {
            b.v[1] = Math.max(b.v[1], Math.min(5.5, 1.4+up*4));
            _d[1] = b.v[1]*invN;
            b.wall = true;
          }
          break;
        }
      }
      // slip into gaps you nearly line up with, so nobody gets stuck on a doorframe
      const o = ax === 0 ? 2 : 0; let slip = false;
      const mid = (Math.floor(bp[o]*2)+.5)/2 - bp[o];
      if (Math.abs(dax) >= Math.abs(_d[o])*.95) {
        _slipOffs[0] = mid;
        _slipOffs[1] = mid + (mid < 0 ? .5 : -.5);
        for (let ei = 0; ei < 6; ei++) {
          const e = _slipOffs[ei];
          if (Math.abs(_d[o]) > .002 && e*_d[o] < 0) continue;
          const ux = o === 0 ? qx + e : qx, uz = o === 2 ? qz + e : qz;
          const sx = o === 0 ? bp[0] + e : bp[0], sz = o === 2 ? bp[2] + e : bp[2];
          if (!w.hitXYZ(ux, qy, uz, b.h) && !w.hitXYZ(sx, qy, sz, b.h)) {
            if (Math.abs(e) <= .06) { bp[0] = ux; bp[2] = uz; }
            else bp[o] += Math.sign(e)*.06;
            slip = true; break;
          }
        }
      }
      if (!slip) {
        if (mantlingNow) {
          b.v[ax] = stepSign * Math.max(Math.abs(b.v[ax]), SPEED * 0.65);
          _d[ax] = 0;
        } else {
          b.v[ax] = 0; _d[ax] = 0;
        }
      }
    }
    const ny = bp[1] + _d[1];
    if (!w.hitXYZ(bp[0], ny, bp[2], b.h)) { bp[1] = ny; if (_d[1] !== 0) b.ground = false; }
    else if (_d[1] < 0) {
      let lo = 0, hi = -_d[1];
      for (let j = 0; j < 6; j++) {
        const m = (lo+hi)*0.5;
        w.hitXYZ(bp[0], bp[1]-m, bp[2], b.h) ? hi = m : lo = m;
      }
      bp[1] -= lo;
      if (!b.ground && b.v[1] < -4.6) b.land = -b.v[1]*1.36;
      b.v[1] = 0; _d[1] = 0; b.ground = true;
    } else {
      b.v[1] = 0; _d[1] = 0;
    }
    if (b.cool <= 0 && capture(b)) return;
  }
  if (!b.ground && b.v[1] < -6 && w.gone(bp) && !b.crossing) {
    b.crossing = true;
    const dest = w.poolExit(bp, inp.level || 1);
    if (dest) {
      bp[0] = dest[0]; bp[1] = dest[1]; bp[2] = dest[2];
      b.v[0] = 0; b.v[1] = -1.5; b.v[2] = 0;
      b.cool = .8; b.transferred = true;
      b.coyote = 0; b.jumpBuf = 0; b.stepSmooth = 0; b._mantleT = 0; b._mantleY = null;
    }
  }
  if (b.ground) {
    b.crossing = false;
    if (b.jumpBuf > 0 && !b.climb && !b.swim && !w.hitXYZ(bp[0], bp[1]+0.2, bp[2], b.h)) {
      b.again = 1;
      b.kicks = can & 1 ? 2 : 1;
      b.grip = can & 2 ? 2.6 : .48;
      b.v[1] = JUMP; b.ground = false; b.hop = true; b.bufferedJump = true;
      b.coyote = 0; b.jumpBuf = 0;
    }
  }
  if (b.duck) {
    if (!inp.duck && !w.hitXYZ(bp[0], bp[1], bp[2], TALL)) { b.duck = false; b.h = TALL; }
    else if (b.h === CRAWL && !w.hitXYZ(bp[0], bp[1], bp[2], DUCK)) b.h = DUCK;
  }
}
