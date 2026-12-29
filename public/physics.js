// Player physics: collision is against voxels; slides are ridden along their pipe. No DOM, so tests run it too.
import { R, obsAngle } from './slide.js';
const CELL = .5; export let slides = []; export const setSlides = s => slides = s;
// A grown person of 1.7 m, and a weaker pull than at home: 6.2 m/s² (the earth has 9.8). A trot of 3.4 m/s, a run of 6.4, and a jump
// that leaves the ground at 4.45 m/s, as an athlete's does, which here is 1.6 m high and a second and a half long
export const G = 6.2, JUMP = 4.45, SPEED = 3.4, RUN = 1.88, HW = 0.24, TALL = 1.7, DUCK = 0.85, CRAWL = .44, RIDE = R - 0.12;
export const COYOTE_TIME = 0.11, JUMP_BUFFER_TIME = 0.12, MANTLE_MIN = 0.45, MANTLE_MAX = 1.35, STEP_SMOOTH_DECAY = 14;
export class World {
  constructor(layout) { this.l = layout; this.dyn = []; this._rayHit = { t: 0, n: [0, 1, 0], c: null, m: 0 }; this._rayCell = [0, 0, 0]; }
  cell(x, y, z) { return this.l.cell(x, y, z); }
  at(x, y, z) { const c = this.cell(Math.floor(x/CELL), Math.floor(y/CELL), Math.floor(z/CELL)); return c !== 0 && c !== 255; }
  box(x0, y0, z0, x1, y1, z1) {
    const e = 1e-4, f = Math.floor;
    for (let y = f((y0+e)/CELL); y <= f((y1-e)/CELL); y++) for (let z = f((z0+e)/CELL); z <= f((z1-e)/CELL); z++) for (let x = f((x0+e)/CELL); x <= f((x1-e)/CELL); x++) { const c = this.cell(x, y, z); if (c !== 0 && c !== 255) return true; }
    for (const b of this.dyn) if (x1 > b.x[0]+e && x0 < b.x[1]-e && y1 > b.y[0]+e && y0 < b.y[1]-e && z1 > b.z[0]+e && z0 < b.z[1]-e) return true;
    return false;
  }
  // deep water at the bottom of a shaft: a long fall ends in it and you walk away
  soft(p) { for (const s of this.l.w?.soft || []) if (p[0] > s[0] && p[0] < s[1] && p[2] > s[2] && p[2] < s[3] && Math.abs(p[1]-s[4]) < 4) return true; return false; }
  // The foot of a deep shaft leads to another pool on this floor.
  gone(p) { for (const v of this.l.w?.voids || []) { const b = v.b; if (p[1] < v.y && p[1] > v.y-60 && p[0] > b[0] && p[0] < b[1] && p[2] > b[2] && p[2] < b[3]) return true; } return false; }
  hit(p, h) {
    const r = h <= CRAWL ? .17 : h === DUCK ? .20 : HW;
    return this.box(p[0]-r, p[1], p[2]-r, p[0]+r, p[1]+h, p[2]+r);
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
      if (this.gone(q) || this.hit(q,TALL) || !this.box(x-.1,y-3,z-.1,x+.1,q[1],z+.1)) continue;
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
const dot = (a, b) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
const GR = G; // the same pull in a pipe
export function frame(S, s) {
  const f = Math.max(0, Math.min(S.n - 1.001, s*2)), i = Math.floor(f), t = f - i, m = (A) => [0,1,2].map(k => A[i][k] + (A[i+1][k]-A[i][k])*t);
  return { C: m(S.C), T: m(S.T), B: m(S.B), N: m(S.N), open: S.open[i], i };
}
export function onSlide(F, th, h) { const r = RIDE - h, s = Math.sin(th)*r, c = -Math.cos(th)*r; return [0,1,2].map(k => F.C[k] + F.B[k]*s + F.N[k]*c); }
function capture(b) {
  for (let k = 0; k < slides.length; k++) { const S = slides[k];
    if (S.bb.some((q, j) => b.p[j] < q[0] || b.p[j] > q[1])) continue;
    let best = 1e9, bi = 0; for (let i = 0; i < S.n; i++) { const c = S.C[i], d = (c[0]-b.p[0])**2 + (c[1]-b.p[1])**2 + (c[2]-b.p[2])**2; if (d < best) { best = d; bi = i; } }
    if (bi > S.n - 4) continue;
    const r = [0,1,2].map(j => b.p[j] - S.C[bi][j]), a = dot(r, S.B[bi]), n = dot(r, S.N[bi]), t = dot(r, S.T[bi]);
    if (bi === 0 && t < 0) continue;
    const q = Math.hypot(a, n); if (n > 0.3 || q > R + 0.7 || (S.open[bi] && q < RIDE - 0.55 && b.v[1] < 0 && b.v[1] > -30 && q < 0.9)) continue;
    if (S.open[bi] && b.v[1] > 1) continue;
    if (q < RIDE - 0.75) continue;
    b.sl = { k, s: bi*0.5 + Math.max(0, t), th: Math.atan2(a, -n), w: dot(b.v, S.B[bi])/R, v: Math.max(1.6, dot(b.v, S.T[bi])), h: 0, vh: 0 }; b.duck = false; return true;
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
    const q = b.sl, S = slides[q.k], F = frame(S, q.s), nx = frame(S, q.s + 1), steep = -F.T[1];
    // a body on a wet pipe: gravity down the slope, a little rubbing that grows where a bend presses you to the wall, air and water that hold you back with the square of the speed, and the stream, which carries you on where it is nearly level
    const ice = S.kind === 'ice', turn = Math.hypot(...[0,1,2].map(k => nx.T[k]-F.T[k])), press = GR*Math.sqrt(Math.max(0, 1-steep*steep)) + q.v*q.v*turn, dir = Math.abs(cs*F.T[2] + sn*F.T[0]) > 0.3 ? Math.sign(cs*F.T[2] + sn*F.T[0]) : 0, flow = ice ? 0 : 2.6;
    q.v += (GR*steep - press*(ice ? .02 : .05) - (ice ? .013 : .036)*q.v*q.v + inp.mz*.9*dir + (q.v < flow ? (flow-q.v)*2.2 : 0)) * dt; q.v = Math.max(ice ? 2.4 : 1.4, Math.min(20, q.v));
    // swing up the wall in bends, steer with the stick (relative to where you look)
    const bend = dot([nx.T[0]-F.T[0], nx.T[1]-F.T[1], nx.T[2]-F.T[2]], F.B), wx = -cs*inp.mx + sn*inp.mz*0.4, wz = sn*inp.mx + cs*inp.mz*0.4;
    const steer = Math.max(-1, Math.min(1, wx*F.B[0] + wz*F.B[2]));
    q.w += (-GR/R*Math.sin(q.th) - bend*q.v*q.v/R + steer*5.4) * dt; q.w *= Math.exp(-1.3*dt); q.th += q.w*dt;
    if (q.h > 0 || q.vh > 0) { q.vh -= G*dt; q.h = Math.max(0, q.h + q.vh*dt); if (q.h === 0) q.vh = 0; if (q.h > 1.5) { q.h = 1.5; q.vh = 0; } }
    if (F.open) { const lim = 1.42; if (Math.abs(q.th) > lim) { q.th = lim*Math.sign(q.th); if (q.w*q.th > 0) q.w *= -0.3; } }
    q.s += q.v*dt; b.p = onSlide(F, q.th, q.h); b.v = [0,1,2].map(k => F.T[k]*q.v); b.ground = q.h === 0; b.h = TALL;
    for (const o of S.obs) { const ds = q.s - o.s; if (ds < -.9 || ds > .5) continue; const a = obsAngle(o, inp.t || 0); if (o.t === 'saw' ? Math.abs(q.th - a) < .40 && q.h < .95 && Math.abs(ds) < .55 : o.a*q.th > -.10 && Math.abs(ds) < .4) { b.die = o.t; return; } }
    if (inp.jump) { b.hop = true;
      if (F.open) { b.v = [0,1,2].map(k => F.T[k]*q.v*0.75 + F.B[k]*(steer*6.5 + q.w*0.8)); b.v[1] = Math.max(b.v[1], 0) + JUMP; b.p[1] += 0.3; b.sl = null; b.cool = 0.35; b.ground = false; return; }
      if (q.h === 0) { q.vh = 4.1; q.h = 0.01; } }
    if (q.s >= S.len - 0.3) { b.v = [0,1,2].map(k => F.T[k]*q.v); b.v[1] += .5; b.sl = null; b.cool = 0.8; b.ground = false; b.shot = true; }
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
  let waterY = null;
  for (const q of w.l.w?.water || []) {
    if (q.k !== 0) continue;
    if (b.p[0] > q.b[0] && b.p[0] < q.b[1] && b.p[2] > q.b[2] && b.p[2] < q.b[3] && b.p[1] < q.y - .12 && b.p[1] > q.y - 5.0) {
      if (waterY === null || q.y > waterY) waterY = q.y;
    }
  }
  const sub = waterY !== null ? waterY - b.p[1] : 0;
  const swimming = sub > .55;
  const headSub = waterY !== null && b.p[1] + b.h - .18 < waterY - .04;
  if (b.wasHeadSub && !headSub) b.swimBreath = true;
  b.wasHeadSub = headSub;
  if (swimming) {
    b.swim = true; b.ground = false; b.coyote = 0; b.jumpBuf = 0; b._mantleT = 0; b._mantleY = null;
    // Buoyant water drag and comfortable treading/swimming control
    const wSp = SPEED * (inp.run ? 1.18 : 0.82);
    const wx = (sn * inp.mz - cs * inp.mx) * k * wSp, wz = (cs * inp.mz + sn * inp.mx) * k * wSp;
    const wf = 1 - Math.exp(-5.2 * dt);
    b.v[0] += (wx - b.v[0]) * wf; b.v[2] += (wz - b.v[2]) * wf;
    if (inp.hold) {
      b.v[1] = Math.min(3.1, b.v[1] + 10.5 * dt);
      // Clean ledge hop when swimming up right at the edge of a pool
      if (sub < 1.15 && inp.mz > .25 && w.hit([b.p[0]+sn*.34, b.p[1]+.2, b.p[2]+cs*.34], .9) && !w.hit([b.p[0]+sn*.34, waterY+.12, b.p[2]+cs*.34], TALL)) {
        b.v[1] = Math.max(b.v[1], JUMP * .95); b.hop = true;
      }
    } else if (inp.duck) {
      b.v[1] = Math.max(-2.1, b.v[1] - 6.5 * dt);
    } else {
      // Gentle buoyancy settles near chest/shoulder depth so the player floats naturally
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
    const hasHeadroom = !w.hit([b.p[0], b.p[1]+0.2, b.p[2]], b.h);
    const wasGrounded = b.ground;
    const canCoyote = !wasGrounded && (b.coyote || 0) > 0;
    if ((wasGrounded || canCoyote) && (inp.jump || b.jumpBuf > 0) && hasHeadroom) {
      const fromBuf = !inp.jump && b.jumpBuf > 0;
      b.v[1] = JUMP; b.ground = false; b.hop = true;
      b.coyoteJump = canCoyote; b.bufferedJump = fromBuf;
      b.coyote = 0; b.jumpBuf = 0;
    } else if (!b.ground && !b.hop && inp.jump) {
      // If falling within the pre-landing jump buffer window above a solid floor, buffer the jump rather than triggering an unintended air-kick.
      const fallDist = b.v[1] <= 0
        ? Math.min(1.3, Math.max(0.22, (-b.v[1]) * JUMP_BUFFER_TIME + 0.5 * G * JUMP_BUFFER_TIME * JUMP_BUFFER_TIME))
        : 0;
      const nearFloor = fallDist > 0 && w.box(b.p[0] - HW, b.p[1] - fallDist, b.p[2] - HW, b.p[0] + HW, b.p[1] - 1e-4, b.p[2] + HW);
      if (nearFloor) {
        b.jumpBuf = JUMP_BUFFER_TIME;
      } else if (!b.duck && (can & 1) && b.again > 0) {
        b.again = 0; b.v[1] = JUMP*1.02; b.hop = b.twice = true; b.jumpBuf = 0;
      } else if (!b.duck && b.kicks > 0) {
        const near = w.hit([b.p[0]+sn*.32, b.p[1]+.3, b.p[2]+cs*.32], .8);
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
    // Hold jump into a wall for a short scramble. A climbing pickup extends reach.
    if (!b.duck && !b.kicked && inp.hold && inp.mz > .3 && b.grip > 0 &&
        w.hit([b.p[0]+sn*.30, b.p[1]+.5, b.p[2]+cs*.30], .6) &&
        !w.hit([b.p[0], b.p[1]+.1, b.p[2]], b.h)) {
      b.wall = true; b.ground = false; b.grip -= dt; b.v[1] = Math.max(b.v[1], 2.9);
    }
    if (!b.wall && can & 8 && inp.hold && !b.ground && (b.fuel ?? 0) > 0 && b.v[1] < 4.2 && !b.hop) { b.fly = true; b.fuel -= dt; b.v[1] += (G+9)*dt; }
    b.v[1] = Math.max(-28, b.v[1] - G*dt);
  }
  // a ladder: walk at it (or hold jump) to climb smoothly, back off/duck to descend, stand still to hold on
  const pad = HW + .12;
  const rung = !b.hop && (w.l.w?.climb || []).find(c => b.p[0] > c[0]-pad && b.p[0] < c[1]+pad && b.p[1] > c[2]-.15 && b.p[1] < c[3]+.12 && b.p[2] > c[4]-pad && b.p[2] < c[5]+pad); b.climb = !!rung;
  if (rung) {
    b.coyote = 0; b.jumpBuf = 0; b._mantleT = 0; b._mantleY = null;
    const at = (rung[6] === 0 ? tx : tz)*rung[7]/sp;
    const up = at > .20 || (inp.hold && at > -.25);
    const dn = at < -.25 || inp.duck;
    const ax = rung[6] === 0 ? 0 : 2, sideAx = 2 - ax;
    if (up) {
      b.v[1] = 2.65; b.ground = false;
      // Smooth top-of-ladder dismount onto the upper landing; otherwise stay planted on the rungs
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
  const n = Math.max(1, Math.ceil(Math.hypot(...b.v)*dt/0.25)), d = b.v.map(v => v*dt/n);
  for (let i = 0; i < n; i++) {
    for (const ax of [0, 2]) {
      const q = [...b.p]; q[ax] += d[ax]; if (!d[ax]) continue;
      if (!w.hit(q, b.h)) { b.p = q; continue; }
      let ok = false; const wantDown = l > 0.1;
      for (const up of [0.26, 0.52]) {
        const u = [q[0], b.p[1]+up, q[2]];
        if ((b.ground || b.v[1] < 0.5) && !w.hit(u, b.h) && !w.hit([b.p[0], b.p[1]+up, b.p[2]], b.h)) {
          let lo = up > 0.3 ? 0.26 : 0, hi = up;
          for (let s = 0; s < 5; s++) {
            const m = (lo + hi) * 0.5;
            if (!w.hit([q[0], b.p[1]+m, q[2]], b.h) && !w.hit([b.p[0], b.p[1]+m, b.p[2]], b.h)) hi = m;
            else lo = m;
          }
          const prevY = b.p[1];
          b.p = [q[0], prevY + hi, q[2]];
          const dy = b.p[1] - prevY;
          b.stepSmooth = Math.max(-0.65, Math.min(0.35, (b.stepSmooth || 0) - dy));
          ok = true;
          break;
        }
      }
      if (ok) continue;
      const through = [...q];
      through[ax] += Math.sign(d[ax])*.22;
      if (wantDown && b.h > CRAWL && !w.hit(q, CRAWL) && !w.hit(through, CRAWL)) {
        b.duck = true; b.h = w.hit(through, DUCK) || w.hit(q, DUCK) ? CRAWL : DUCK; b.p = q; continue;
      }
      // Only grab/mantle solid voxel ledges in the direction of travel. Doors and lifts cannot be climbed over.
      let mantlingNow = false;
      if (!b.duck && inp.mz > .3 && d[ax]*(ax === 0 ? sn : cs) > 0 &&
          ((b.ground && (inp.run || inp.hold || inp.jump)) || (!b.ground && b.v[1] > -6) || b._mantleT > 0)) {
        const reach = [...q];
        reach[ax] += Math.sign(d[ax])*.28;
        if (b._mantleT > 0 && b._mantleY !== null) {
          const rem = b._mantleY - b.p[1];
          if (rem > -0.05 && rem <= 0.34 &&
              !w.hit([q[0], b._mantleY + 0.002, q[2]], b.h) &&
              !w.hit([reach[0], b._mantleY + 0.002, reach[2]], TALL)) {
            const prevY = b.p[1];
            b.p = [q[0], b._mantleY + 0.002, q[2]];
            const dy = b.p[1] - prevY;
            if (dy > 0) b.stepSmooth = Math.max(-0.65, Math.min(0.35, (b.stepSmooth || 0) - dy));
            b.v[1] = Math.min(b.v[1], 0.45);
            d[1] = b.v[1] * dt / n;
            b._mantleT = 0; b._mantleY = null;
            continue;
          }
        }
        const top = Math.floor((b.p[1]+1.85)/CELL)*CELL;
        for (let y = top; y > b.p[1]+MANTLE_MIN-1e-4; y -= CELL) {
          if (!w.at(reach[0],y-.02,reach[2])) continue;
          if (w.at(reach[0],y+.02,reach[2])) break;
          const up = y-b.p[1];
          if (w.hit(b.p,TALL+up) || w.hit([reach[0],y,reach[2]],TALL) || w.hit([q[0],y,q[2]],TALL)) break;
          if (up >= MANTLE_MIN && up <= MANTLE_MAX) {
            const fromGround = b.ground;
            if (b._mantleY !== y || b._mantleT <= 0) b.mantled = true;
            b._mantleY = y; b._mantleT = 0.42;
            const liftV = Math.min(5.2, Math.sqrt(2 * G * (up + 0.14)) + 0.65);
            b.v[1] = Math.max(b.v[1], liftV);
            d[1] = b.v[1]*dt/n;
            b.wall = true; b.ground = false; b.coyote = 0;
            if (fromGround && inp.run) b.hop = true;
            mantlingNow = true;
          } else if (b.ground && inp.run && up <= 1.5) {
            b.v[1] = JUMP; d[1] = JUMP*dt/n; b.hop = true; b.ground = false; b.coyote = 0;
          } else if (!b.ground) {
            // Lift at arm speed. Normal substeps still resolve the ceiling and the lip.
            b.v[1] = Math.max(b.v[1], Math.min(5.5, 1.4+up*4));
            d[1] = b.v[1]*dt/n;
            b.wall = true;
          }
          break;
        }
      }
      // slip into gaps you nearly line up with, so nobody gets stuck on a doorframe
      const o = ax === 0 ? 2 : 0; let slip = false; const mid = (Math.floor(b.p[o]*2)+.5)/2-b.p[o]; /* into line with an opening one body wide; only the way you mostly go, or the sides of the gap would push you out again */ if (Math.abs(d[ax]) >= Math.abs(d[o])*.95) for (const e of [mid, mid+(mid < 0 ? .5 : -.5), 0.12, -0.12, 0.3, -0.3]) { if (Math.abs(d[o]) > .002 && e*d[o] < 0) continue; /* never back against the way you are going */ const u = [...q]; u[o] += e; const side = [...b.p]; side[o] += e; if (!w.hit(u, b.h) && !w.hit(side, b.h)) { if (Math.abs(e) <= .06) b.p = u; else b.p[o] += Math.sign(e)*.06; slip = true; break; } }
      if (!slip) {
        if (mantlingNow) {
          // Preserve gentle forward press while actively mantling so the player cleanly crests the lip
          const dirSign = Math.sign(d[ax]);
          b.v[ax] = dirSign * Math.max(Math.abs(b.v[ax]), SPEED * 0.65);
          d[ax] = 0;
        } else {
          b.v[ax] = 0; d[ax] = 0;
        }
      }
    }
    const q = [b.p[0], b.p[1]+d[1], b.p[2]];
    if (!w.hit(q, b.h)) { b.p = q; if (d[1] !== 0) b.ground = false; }
    else if (d[1] < 0) { let lo = 0, hi = -d[1]; for (let j = 0; j < 6; j++) { const m = (lo+hi)/2; w.hit([b.p[0], b.p[1]-m, b.p[2]], b.h) ? hi = m : lo = m; } b.p[1] -= lo; if (!b.ground && b.v[1] < -4.6) b.land = -b.v[1]*1.36; b.v[1] = 0; d[1] = 0; b.ground = true; }
    else { b.v[1] = 0; d[1] = 0; }
    if (b.cool <= 0 && capture(b)) return;
  }
  if (!b.ground && b.v[1] < -6 && w.gone(b.p) && !b.crossing) {
    b.crossing = true;
    const dest = w.poolExit(b.p, inp.level || 1);
    if (dest) {
      b.p = dest; b.v = [0,-1.5,0]; b.cool = .8; b.transferred = true;
      b.coyote = 0; b.jumpBuf = 0; b.stepSmooth = 0; b._mantleT = 0; b._mantleY = null;
    }
  }
  if (b.ground) {
    b.crossing = false;
    if (b.jumpBuf > 0 && !b.climb && !b.swim && !w.hit([b.p[0], b.p[1]+0.2, b.p[2]], b.h)) {
      b.again = 1;
      b.kicks = can & 1 ? 2 : 1;
      b.grip = can & 2 ? 2.6 : .48;
      b.v[1] = JUMP; b.ground = false; b.hop = true; b.bufferedJump = true;
      b.coyote = 0; b.jumpBuf = 0;
    }
  }
  if (b.duck) {
    if (!inp.duck && !w.hit(b.p, TALL)) { b.duck = false; b.h = TALL; }
    else if (b.h === CRAWL && !w.hit(b.p, DUCK)) b.h = DUCK;
  }
}
