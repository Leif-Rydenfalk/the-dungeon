// The shared shape of the dungeon: what is wall, what is air, where the light comes from. Used by the game, the room builder and the tests.
import { frameSlide } from './slide.js';
export const CELL = .5, B = 12, R = 2;
const K = (x, y, z) => (x+4096)+(y+4096)*8192+(z+4096)*67108864, fl = Math.floor;
export const bkey = K;
export class Layout {
  constructor(w) { this.w = w; this.sea = w.sea; this.idx = new Map(); this.cache = new Map(); this.lk = NaN; this.lc = null; this.slides = w.slides.map(frameSlide);
    const add = (o, x0, x1, y0, y1, z0, z1) => { for (let x = fl((x0-1.5)/8); x <= fl((x1+1.5)/8); x++) for (let y = fl((y0-1.5)/8); y <= fl((y1+1.5)/8); y++) for (let z = fl((z0-1.5)/8); z <= fl((z1+1.5)/8); z++) { const k = K(x,y,z); let a = this.idx.get(k); if (!a) this.idx.set(k, a = { a: [], s: [], t: [], q: [] }); a[o.t0].push(o); } };
    for (const r of w.rooms) { r.t0 = 'a'; r.ax = 3; add(r, ...r.b); } for (const r of w.cuts) { r.t0 = 'a'; add(r, ...r.b); } for (const q of w.mass || []) { q.t0 = 'q'; add(q, ...q.b); } for (const s of w.solids) { s.t0 = 's'; if (s.t === 'c') add(s, s.x-s.r-1, s.x+s.r+1, s.y0, s.y1, s.z-s.r-1, s.z+s.r+1); else add(s, ...s.b); }
    for (const b of w.panes || []) add({ t0: 's', b, m: 36 }, ...b); // glass: you see through it and run into it
    this.slides.forEach(S => { for (let i = 0; i < S.n; i += 8) { const o = { t0: 't', C: S.C.slice(i, i+9), open: S.open.slice(i, i+9) }; const m = [0,1,2].map(j => [Math.min(...o.C.map(c => c[j]))-2.5, Math.max(...o.C.map(c => c[j]))+2.5]); add(o, ...m[0], ...m[1], ...m[2]); } });
    this.cacheLimit = 5000;
  }
  // The client uses baked light. Only direct lighting needs the spatial tables.
  get pi() { if (!this._pi) this.indexLights(); return this._pi; }
  get li() { if (!this._li) this.indexLights(); return this._li; }
  indexLights() {
    const w = this.w;
    this._pi = new Map(); this._li = new Map(); const put = (m, l, r) => { for (let x = fl((l[0]-r)/8); x <= fl((l[0]+r)/8); x++) for (let y = fl((l[1]-r)/8); y <= fl((l[1]+r)/8); y++) for (let z = fl((l[2]-r)/8); z <= fl((l[2]+r)/8); z++) { const k = K(x,y,z); m.has(k) || m.set(k, []); m.get(k).push(l); } }; for (const l of w.panels) put(this._pi, l, l[1]-l[1]+(l[5] > 2 ? 46 : 15)); for (const l of w.points) put(this._li, l, l[3]); }
  // things that come and go: only the 8 m pieces they touch are worked out again
  each8(l, f) { for (const o of l) for (let x = fl((o.b[0]-.1)/8); x <= fl((o.b[1]+.1)/8); x++) for (let y = fl((o.b[2]-.1)/8); y <= fl((o.b[3]+.1)/8); y++) for (let z = fl((o.b[4]-.1)/8); z <= fl((o.b[5]+.1)/8); z++) { const k = K(x,y,z), a = this.idx.get(k); if (a) f(a, o, this.cache.get(k), x, y, z); } }
  // a piece already worked out is only painted over; what was there before is kept beside it
  paint(c, o, X, Y, Z) { const b = o.b, r = (a, z, w) => [Math.max(0, Math.ceil((a-w*8-.25)*2)), Math.min(15, fl((z-w*8-.25)*2))], [x0, x1] = r(b[0], b[1], X), [y0, y1] = r(b[2], b[3], Y), [z0, z1] = r(b[4], b[5], Z); for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) { const i = x+16*z+256*y; if (c[i] === 0 || c[i] === 255) { c[i] = o.m; c.air = false; } } }
  solidsIn(l) { this.each8(l, (a, o, c, x, y, z) => { a.s.push(o); (a.late ||= []).push(o); if (c) { c.base ||= [c.slice(), c.air]; this.paint(c, o, x, y, z); } }); }
  solidsOut(l) { this.each8(l, (a, o, c, x, y, z) => { for (const s of [a.s, a.late || []]) { const i = s.indexOf(o); if (i >= 0) s.splice(i, 1); } if (!c) return; if (!c.base) { const k = K(x,y,z); this.cache.delete(k); if (this.lk === k) this.lk = NaN; return; } c.set(c.base[0]); c.air = c.base[1]; for (const q of a.late || []) this.paint(c, q, x, y, z); }); }
  // distance to open air (negative inside it), without the solid things that stand in rooms
  field(x, y, z, L) { let d = 3, m = 4; for (const r of L.a) { const b = r.b, dx = Math.abs(x-(b[0]+b[1])/2)-(b[1]-b[0])/2, dz = Math.abs(z-(b[4]+b[5])/2)-(b[5]-b[4])/2, up = y-b[3], dn = b[2]-y; let h = r.ax === 0 ? dz : r.ax === 2 ? dx : Math.max(dx, dz), q; const rt = r.rt; if (rt > 0) { const p = h+rt, v = up+rt; q = Math.hypot(Math.max(p,0), Math.max(v,0))+Math.min(Math.max(p,v),0)-rt; if (r.ax === 0) q = Math.max(q, dx); if (r.ax === 2) q = Math.max(q, dz); } else q = Math.max(dx, dz, up); q = Math.max(q, dn); if (q < d) { d = q; m = r.m.length ? (y < b[2] ? r.m[0] : y > b[3]-rt*.35 ? r.m[2] : r.m[1]) : r.m; } } for (const o of L.q) { const e = -massSd(o, x, y, z); if (e > d) { d = e; m = o.m; } } this.m = m; return d; }
  tube(x, y, z, L) { let d = 9; for (const t of L.t) for (let i = 0; i < t.C.length; i++) { if (t.open[i]) continue; const c = t.C[i], q = (c[0]-x)**2+(c[1]-y)**2+(c[2]-z)**2; if (q < d) d = q; } return Math.sqrt(d); }
  solid(x, y, z, L) { for (const s of L.s) if (s.t === 'c' ? y > s.y0 && y < s.y1 && (x-s.x)**2+(z-s.z)**2 < s.r*s.r : x > s.b[0] && x < s.b[1] && y > s.b[2] && y < s.b[3] && z > s.b[4] && z < s.b[5]) return s.m; return 0; }
  make(X, Y, Z) { const o = new Uint8Array(4096), L = this.idx.get(K(X,Y,Z)); if (!L) return o.fill(4); for (let y = 0, i = 0; y < 16; y++) for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++, i++) { const px = X*8+x*.5+.25, py = Y*8+y*.5+.25, pz = Z*8+z*.5+.25, d = this.field(px,py,pz,L); let v = d < 0 ? 0 : this.m; if (v && L.t.length && this.tube(px,py,pz,L) < 2.3) v = 255; const s = (d < 0 || v === 255) && this.solid(px,py,pz,L); o[i] = s || v; } o.air = o.every(v => v === 0 || v === 255); return o; }
  piece(X, Y, Z) { const k = K(X,Y,Z); if (k !== this.lk) { let c = this.cache.get(k); if (!c) { if (this.cache.size >= this.cacheLimit) {
      // Retire one small batch so crossing the limit never flushes the whole world.
      const oldest = this.cache.keys();
      for (let i = 0; i < Math.min(64, this.cacheLimit); i++) this.cache.delete(oldest.next().value);
    } this.cache.set(k, c = this.make(X,Y,Z)); } this.lk = k; this.lc = c; } return this.lc; }
  // how far a ray can jump: straight through any 8 m piece that is nothing but air
  skip(x, y, z, dx, dy, dz) { const X = fl(x/8), Y = fl(y/8), Z = fl(z/8); if (!this.piece(X,Y,Z).air) return 0; const a = dx > 0 ? (X*8+8-x)/dx : dx < 0 ? (X*8-x)/dx : 99, b = dy > 0 ? (Y*8+8-y)/dy : dy < 0 ? (Y*8-y)/dy : 99, c = dz > 0 ? (Z*8+8-z)/dz : dz < 0 ? (Z*8-z)/dz : 99; return Math.min(a,b,c)+.02; }
  cell(x, y, z) { return this.piece(x >> 4, y >> 4, z >> 4)[(x & 15)+16*(z & 15)+256*(y & 15)]; }
  hard(x, y, z) { const v = this.cell(fl(x*2), fl(y*2), fl(z*2)); return v !== 0 && v !== 255; }
los(a, b) { let dx = b[0]-a[0], dy = b[1]-a[1], dz = b[2]-a[2]; const l = Math.hypot(dx,dy,dz); if (l < .5) return true; dx /= l; dy /= l; dz /= l; for (let t = .40; t < l-.1;) { const x = a[0]+dx*t, y = a[1]+dy*t, z = a[2]+dz*t, k = this.skip(x,y,z,dx,dy,dz); if (k > 0) { t += k; continue; } if (this.hard(x,y,z)) return false; t += .42; } return true; }
  at8(m, p) { return m.get(K(fl(p[0]/8), fl(p[1]/8), fl(p[2]/8))) || []; }
  // light arriving at a point facing n (n = null: from anywhere)
  direct(p, n, o, soft = true) { for (const l of this.at8(this.pi, p)) { const dx = l[0]-p[0], dy = l[1]-.12-p[1], dz = l[2]-p[2]; if (dy <= .05) continue; const d2 = dx*dx+dy*dy+dz*dz, d = Math.sqrt(d2), nd = n ? (dx*n[0]+dy*n[1]+dz*n[2])/d : .6; if (nd <= 0) continue; const e = l[5]*5.2*l[3]*l[4]*nd*(dy/d)/(d2+.7); if (e < .004) continue; let v = 0; if (soft && d < 12) { for (const [a, b] of [[-.6,-.6],[.6,-.6],[.6,.6],[-.6,.6]]) if (this.los(p, [l[0]+a*l[3], l[1]-.3, l[2]+b*l[4]])) v += .25; } else v = this.los(p, [l[0], l[1]-.3, l[2]]) ? 1 : 0; if (v) { const c = TINT[l[6]]; for (let i = 0; i < 3; i++) o[i] += e*v*c[i]; } }
    for (const l of this.at8(this.li, p)) { const dx = l[0]-p[0], dy = l[1]-p[1], dz = l[2]-p[2], d = Math.hypot(dx,dy,dz); if (d > l[3]) continue; const nd = n ? (dx*n[0]+dy*n[1]+dz*n[2])/(d||1) : .6; if (nd <= -.05) continue; const e = (1-d/l[3])**2*(.1+.9*Math.max(0,nd))*l[4]*1.5; if (e < .004 || !this.los(p, [l[0],l[1],l[2]])) continue; const c = TINT[l[5]]; for (let i = 0; i < 3; i++) o[i] += e*c[i]; } return o; }
}
export const TINT = [[1,.55,.24],[.62,.80,1],[1,.26,.05],[.40,.24,.55],[.96,.98,1],[.30,1,.42],[1,.62,.14],[.22,.86,1]];
// how far a point is from one solid shape: the same sums as Mass::sd in server/src/gen.rs
export function massSd(o, x, y, z) { const b = o.b, p = o.p, H = Math.hypot, M = Math.max, A = Math.abs, dx = x-(b[0]+b[1])/2, dy = y-(b[2]+b[3])/2, dz = z-(b[4]+b[5])/2, hx = (b[1]-b[0])/2, hy = (b[3]-b[2])/2, hz = (b[5]-b[4])/2, ex = A(dx)-hx, ey = A(dy)-hy, ez = A(dz)-hz, bx = M(ex, ey, ez); switch (o.k) { case 1: { const u = p[0] === 0 ? z : x, a = A(u-p[1])-p[2]+p[4], v = y-p[3]+p[4]; return M(bx, -(H(M(a,0), M(v,0))+Math.min(M(a,v),0)-p[4])); } case 2: return M(H(dx,dz)-hx, ey); case 3: { const k = Math.min(hx,hy,hz); return (H(dx/hx, dy/hy, dz/hz)-1)*k; } case 4: return p[0] === 0 ? M(H(dz,dy)-hy, ex) : M(H(dx,dy)-hy, ez); case 5: { const u = p[0] === 0 ? dx : dz, l = p[0] === 0 ? hx : hz, t = (u*p[1]/l+1)/2; return M(bx, (y-b[2]-t*hy*2)*l/H(l,hy)); } case 6: { const r = H(dx,dz), ring = M(r-hx, hx-p[0]-r, ey), f = dx*p[1]+dz*p[2], s = A(dx*p[2]-dz*p[1]); return M(ring, -M(-f, s-p[3], y-p[4])); } case 7: { const d = [dx,dy,dz], h = [hx,hy,hz], e = [ex,ey,ez], i = p[0]|0, j = (i+1)%3, k = (i+2)%3, t = (d[i]*p[1]/h[i]+1)/2, w = Math.min(h[j],h[k]), l = h[i]*2; return M((H(d[j],d[k])-w*(1-t))*l/H(l,w), e[i]); }
  case 8: { const d = [dx,dy,dz], h = [hx,hy,hz], i = p[0]|0, j = (i+1)%3, k = (i+2)%3; return H(H(d[j],d[k])-(Math.min(h[j],h[k])-p[1]), d[i])-p[1]; } case 9: return (A(dx)/hx+A(dy)/hy+A(dz)/hz-1)/Math.sqrt(1/(hx*hx)+1/(hy*hy)+1/(hz*hz));
  case 10: { const a = dy/hy*p[0]*.5, s = Math.sin(a), c = Math.cos(a); return M(M(A(dx*c-dz*s)-hx*.7072, A(dx*s+dz*c)-hz*.7072)*.85, ey); }
  // Vitruvian's own: a plane through a block, a round hole, an egg taken out, two drums that cross, a rolling under side
  case 11: return M(bx, p[3]-x*p[0]-y*p[1]-z*p[2]); case 12: return M(bx, -(p[0] === 0 ? oval(z-p[1], y-p[2], p[3], p[4]) : p[0] === 1 ? oval(x-p[1], z-p[2], p[3], p[4]) : oval(x-p[1], y-p[2], p[3], p[4])));
  case 13: { const v = y-p[0], a = H(dx/p[1], v/p[2], dz/p[3]), c = H(dx/p[1]/p[1], v/p[2]/p[2], dz/p[3]/p[3]); return M(bx, c < 1e-4 ? Math.min(p[1],p[2],p[3]) : -a*(a-1)/c); } case 14: return M(bx, -oval(dx, y-p[0], p[1], p[2]), -oval(dz, y-p[0], p[3], p[2]));
  case 15: { const u = p[0] === 0 ? x : z, k = 6.283185307/p[3]; return M(bx, (p[1]+p[2]*Math.sin(u*k+p[4]*6.283185307)-y)/Math.sqrt(1+(p[2]*k)**2)); } default: return bx; } }
const oval = (u, v, a, b) => { const p = Math.hypot(u/a, v/b), q = Math.hypot(u/a/a, v/b/b); return q < 1e-4 ? -Math.min(a, b) : p*(p-1)/q; };
