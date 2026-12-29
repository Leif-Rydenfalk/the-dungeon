// Things that stand in the place and are too round or too small for the walls' grid: machinery and toys out of Vitruvian's rooms, doors, chests, what lies on the stands, and the one you hear first.
import { T, model, rig, entMat, stuffMat, paint } from './gfx.js'; import { bkey } from './world.js';
import { bloodVfx as bv } from './blood-vfx.js';
// the same materials as the walls have, as plain colours. The second number: how much of a metal it is
const MAT = { 1: ['#a9a6a1'], 2: ['#5f9aa2'], 3: ['#8d9396',.7], 4: ['#5c5450'], 5: ['#4a3f4d'], 6: ['#d7a548',1], 9: ['#8f6a44'], 12: ['#25262a'], 16: ['#dfe3e2'], 18: ['#5e3c28'], 19: ['#8c867c'], 23: ['#4b1580',.5], 24: ['#8a8794',1], 25: ['#5a2c86',.3], 26: ['#b45cff',0,1], 27: ['#ffcf8a',0,1], 28: ['#b8261f'], 29: ['#2b56b4'], 30: ['#dfa41c'], 31: ['#3f8a35'], 32: ['#75453f'], 33: ['#bd9440'], 34: ['#4e3526'], 35: ['#aaa595'], 36: ['#182028',.5], 37: ['#a8987a'], 38: ['#8f2a25'], 39: ['#c9b268'], 40: ['#8fae86'], 41: ['#c9cdcd'], 42: ['#c08a3c'], 43: ['#4d7d36'], 44: ['#3d3d40'], 45: ['#955240'], 46: ['#8a5231'], 47: ['#cfe4e4'], 48: ['#cdc6b8'], 49: ['#3a3342',.4], 50: ['#b9defc',0,1], 51: ['#ff3a1e',0,1], 52: ['#b06bff',0,1], 53: ['#f4f7f8',0,1], 54: ['#4dff83',0,1], 55: ['#ffb02e',0,1], 56: ['#44dcff',0,1] };
const flat = g => { const q = g.index ? g.toNonIndexed() : g; q.computeVertexNormals(); return q; }, plain = g => g.index ? g.toNonIndexed() : g; let UNIT = null;
const unit = () => UNIT ||= { 0: plain(new T.BoxGeometry(1,1,1)), 2: plain(new T.CylinderGeometry(.5,.5,1,14)), 3: plain(new T.SphereGeometry(.5,12,8)), 7: plain(new T.ConeGeometry(.5,1,12)), 9: flat(new T.OctahedronGeometry(.5)), 5: (() => { const s = new T.Shape(); s.moveTo(-.5,-.5); s.lineTo(.5,-.5); s.lineTo(.5,.5); s.closePath(); return flat(new T.ExtrudeGeometry(s, { depth: 1, bevelEnabled: false }).translate(0,0,-.5)); })() };
const QX = new T.Quaternion().setFromEuler(new T.Euler(0,0,-Math.PI/2)), QZ = new T.Quaternion().setFromEuler(new T.Euler(Math.PI/2,0,0)), FL = new T.Quaternion().setFromEuler(new T.Euler(Math.PI,0,0)), QY = new T.Quaternion();
const m4 = new T.Matrix4(), n3 = new T.Matrix3(), at = new T.Vector3(), sc = new T.Vector3(), q4 = new T.Quaternion(), v = new T.Vector3(), col = new T.Color();
/// many of them as one piece to draw
// one tuft of a plant in a box of one: two dozen pointed leaves that stand out from the middle and hang a little, seen from both sides
let leaf; const tuft = () => { if (leaf) return leaf; const P = [], N = [], a = new T.Vector3(), b = new T.Vector3(), c = new T.Vector3(), U = new T.Vector3(0,1,0); for (let i = 0; i < 24; i++) { const h = 1-2*(i+.5)/24, w = i*2.39996, q = Math.sqrt(1-h*h); a.set(Math.cos(w)*q, h*.8+.2, Math.sin(w)*q).normalize(); b.crossVectors(a, U).normalize(); c.crossVectors(b, a).normalize(); const L = .62+.26*((i*7)%5)/4, g = .15, at = (t, x, y) => [a.x*t+b.x*x+c.x*y, a.y*t+b.y*x+c.y*y-t*t*.28, a.z*t+b.z*x+c.z*y], A = at(.10,0,0), B = at(L*.55,g,.05), D = at(L*.55,-g,.05), M = at(L*.6,0,-.02), Z = at(L,0,-.10); for (const [x,y,z] of [[A,B,M],[A,M,D],[M,B,Z],[M,Z,D]]) for (const k of [1,-1]) { const t = k > 0 ? [x,y,z] : [x,z,y]; for (const p of t) P.push(...p); const e = new T.Vector3(...t[1]).sub(new T.Vector3(...t[0])).cross(new T.Vector3(...t[2]).sub(new T.Vector3(...t[0]))).normalize().addScaledVector(a, .9).normalize(); for (let j = 0; j < 3; j++) N.push(e.x, e.y, e.z); } } leaf = new T.BufferGeometry(); leaf.setAttribute('position', new T.Float32BufferAttribute(P, 3)); leaf.setAttribute('normal', new T.Float32BufferAttribute(N, 3)); return leaf; };
export function props(list) { const parts = []; let n = 0; for (const p of list) { const [k, x0,x1,y0,y1,z0,z1, a = 0, b = 0, mat] = p, w = x1-x0, h = y1-y0, d = z1-z0; let g, own = false; at.set((x0+x1)/2, (y0+y1)/2, (z0+z1)/2); q4.identity(); sc.set(w, h, d);
    if (k === 8) { const s = [w,h,d], R = Math.min(s[(a+1)%3], s[(a+2)%3])/2-b; g = plain(new T.TorusGeometry(Math.max(.02, R), b, 7, 26)); own = true; sc.set(1,1,1); if (a === 0) q4.setFromEuler(new T.Euler(0, Math.PI/2, 0)); else if (a === 1) q4.setFromEuler(new T.Euler(Math.PI/2, 0, 0)); }
    else if (k === 4 || k === 7) { g = unit()[k === 4 ? 2 : 7]; if (a === 0) { sc.set(h, w, d); q4.copy(QX); } else if (a === 2) { sc.set(w, d, h); q4.copy(QZ); } if (k === 7 && b < 0) q4.multiply(FL); }
    else if (k === 5) { g = unit()[5]; if (a === 0) { if (b < 0) q4.setFromAxisAngle(v.set(0,1,0), Math.PI); } else { sc.set(d, h, w); q4.setFromAxisAngle(v.set(0,1,0), b > 0 ? -Math.PI/2 : Math.PI/2); } } else if (k === 3 && mat === 31) { g = tuft(); q4.setFromAxisAngle(v.set(0,1,0), (x0*17+z0*31)%6.283); sc.multiplyScalar(1.25); } else g = unit()[k] || unit()[0];
    parts.push([g, m4.compose(at, q4, sc).clone(), MAT[mat] || MAT[1], own, k === 3 && mat === 31 ? 65 : mat === 6 ? 60 : mat >= 28 && mat <= 31 ? 61 : (MAT[mat] ? mat : 1)+((MAT[mat] ? mat : 1) < 3 ? 100 : 0)]); n += g.attributes.position.count; }
  const P = new Float32Array(n*3), N = new Float32Array(n*3), C = new Float32Array(n*3), E = new Float32Array(n); let o = 0; for (const [g, m, c, own, id] of parts) { n3.getNormalMatrix(m); col.set(c[0]); const p = g.attributes.position, q = g.attributes.normal; for (let i = 0; i < p.count; i++, o++) { v.fromBufferAttribute(p, i).applyMatrix4(m).toArray(P, o*3); v.fromBufferAttribute(q, i).applyMatrix3(n3).normalize().toArray(N, o*3); C[o*3] = col.r; C[o*3+1] = col.g; C[o*3+2] = col.b; E[o] = id; } if (own) g.dispose(); }
  const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(P, 3)); g.setAttribute('normal', new T.BufferAttribute(N, 3)); g.setAttribute('color', new T.BufferAttribute(C, 3)); g.setAttribute('aE', new T.BufferAttribute(E, 1)); return new T.Mesh(g, stuffMat()); }
export function byBlock(w) { const m = new Map(); for (const p of w.props || []) { const b = [Math.floor((p[1]+p[2])/24), Math.floor(((p[3]+p[4])/2+2)/12), Math.floor((p[5]+p[6])/24)], k = bkey(...b); m.has(k) || m.set(k, { b, l: [] }); m.get(k).l.push(p); } return m; }
// The frame round every opening in a wall: a bevelled casing on both sides, a step of metal on the floor under it, and where a door hangs, the frame it runs in.
// They follow the opening exactly: straight sides and a top as round as the wall was cut
const CASE = { 16: ['#a7afb1', -1], 17: ['#a7afb1', -1], 2: ['#8f999b', -1], 9: ['#5a3c26', 62], 18: ['#4a2f1c', 62], 19: ['#8c867c', 19], 4: ['#6c6058', 4], 3: ['#6f7a7c', 61], 21: ['#7a6a3c', 61], 22: ['#e8e6de', 60], 23: ['#c99a45', 60], 25: ['#c99a45', 60], 1: ['#8b9190', 61] };
export function openings(w, solid, matAt) { const out = []; for (const c of w.cuts || []) { if (c.ax === 1) continue; const b = c.b, th = c.ax, o = 2-th, B = i => [b[i*2], b[i*2+1]], [t0, t1] = B(th === 0 ? 0 : 2), [u0, u1] = B(o === 0 ? 0 : 2), W = u1-u0, H = b[3]-b[2]; if (W < .9 || W > 9 || H < 1.9 || H > 8 || t1-t0 < 1.5 || t1-t0 > 14) continue;
    const p = (u, y, t) => th === 0 ? [t, y, u] : [u, y, t], ends = [[t0, -1], [t1, 1]].filter(([t, s]) => [[u0-.28, .9], [u1+.28, .9]].every(([u, y]) => solid(...p(u, b[2]+y, t-s*.35)) && !solid(...p(u, b[2]+y, t+s*.4))) && !solid(...p((u0+u1)/2, b[2]+1, t+s*.4)) && solid(...p((u0+u1)/2, b[2]-.25, t-s*.3))); const door = (w.doors || []).find(d => Math.abs(d.y[0]-b[2]) < .1 && (th === 0 ? d.x : d.z)[0] > t0 && (th === 0 ? d.x : d.z)[1] < t1 && Math.abs((o === 0 ? d.x : d.z)[0]-u0) < .1);
    if (ends.length || door) out.push({ th, u: [u0, u1], y: [b[2], b[3]], rt: Math.min(c.rt || 0, W/2, H), ends, door: door && (door[th === 0 ? 'x' : 'z'][0]+door[th === 0 ? 'x' : 'z'][1])/2, m: c.m, at: p((u0+u1)/2, b[2]+1.5, (t0+t1)/2), p }); } return out; }
export function casing(o, lightAt) { const G = [], W = o.u[1]-o.u[0], H = o.y[1]-o.y[0], c = (o.u[0]+o.u[1])/2;
  const line = (e, dy) => { const w = W/2+e, h = H+e, r = o.rt > 0 ? Math.max(.02, o.rt+e) : 0; return s => { if (r) { s.lineTo(w, h-r); s.absarc(w-r, h-r, r, 0, Math.PI/2, false); s.absarc(-w+r, h-r, r, Math.PI/2, Math.PI, false); } else { s.lineTo(w, h); s.lineTo(-w, h); } s.lineTo(-w, -dy); }; };
  const band = (inn, out, from, to, bev, look) => { const s = new T.Shape(), w = W/2+out, i = W/2+inn; s.moveTo(w, -.02); line(out, .02)(s); s.lineTo(-i, -.02); const q = new T.Shape(); q.moveTo(i, -.02); line(inn, .02)(q); const back = q.getPoints(14).reverse(); for (const v of back) s.lineTo(v.x, v.y); s.closePath(); const g = new T.ExtrudeGeometry(s, { depth: to-from-bev*2, bevelEnabled: bev > 0, bevelSize: bev, bevelThickness: bev, bevelOffset: -bev, bevelSegments: 2, curveSegments: 14 }); g.translate(0, 0, from+bev); G.push([paint(g, ...look), from, to]); };
  const box = (w, h, d, x, y, z, look) => { const g = new T.BoxGeometry(w, h, d); g.translate(x, y, z); G.push([paint(g, ...look), z-d/2, z+d/2]); };
  const look = CASE[o.m] || ['#454d4f', 61], thin = W < 1.9 ? .15 : .21, step = ['#7f8688', -1], base = look[1] === 62 ? ['#2f2118', 62] : ['#3b4143', 61];
  for (const [t, s] of o.ends) { const a = t-s*.40, b = t+s*.075; band(-.045, thin, Math.min(a, b), Math.max(a, b), .018, look); band(thin-.055, thin+.02, Math.min(t, t+s*.105), Math.max(t, t+s*.105), .012, look); for (const q of [-1, 1]) { box(thin+.09, .24, .11, q*(W/2+thin/2-.005), .12, t+s*.06, base); if (o.rt <= .02) box(thin+.07, .14, .12, q*(W/2+thin/2-.01), H+.05, t+s*.065, base); } if (o.rt <= .02) box(W+thin*2+.12, .11, .14, 0, H+thin+.02, t+s*.07, look); box(W+.02, .03, .52, 0, .003, t-s*.16, step); for (const k of [-.16, -.05, .06, .17]) box(W-.16, .008, .035, 0, .021, t-s*.16+k, ['#4c5254', -1]); }
  if (o.door !== undefined) { band(-.10, .06, o.door-.24, o.door-.15, .014, base); band(-.10, .06, o.door+.15, o.door+.24, .014, base); for (const q of [-1, 1]) { box(.05, H-.08, .28, q*(W/2-.02), H/2, o.door, ['#2a2f32', -1]); for (let hy = .45; hy < H-.35; hy += Math.max(.75, (H-.8)/3)) box(.065, .14, .07, q*(W/2-.035), hy, o.door+.16, ['#8d9496', -1]); } box(W+.14, .16, .48, 0, H+.06, o.door, base); box(W, .035, .52, 0, .004, o.door, step); }
  // one piece, turned and put in its place, each end in the light that falls on it
  let n = 0; const parts = G.map(([g, a, b]) => { const q = g.index ? g.toNonIndexed() : g; n += q.attributes.position.count; return [q, (a+b)/2]; }), P = new Float32Array(n*3), R = new Float32Array(n*3), C = new Float32Array(n*3), L = new Float32Array(n*3), E = new Float32Array(n), l = []; let k = 0;
  for (const [g, t] of parts) { const A = g.attributes, far = o.ends.reduce((v, e) => Math.abs(e[0]-t) < .6 ? e : v, null); lightAt(...o.p(c, o.y[0]+1.4, far ? far[0]+far[1]*.7 : t+.8), l); for (let i = 0; i < A.position.count; i++, k++) { const u = A.position.getX(i)+c, y = A.position.getY(i)+o.y[0], z = A.position.getZ(i), nu = A.normal.getX(i), nz = A.normal.getZ(i); P.set(o.p(u, y, z), k*3); R.set(o.th === 0 ? [nz, A.normal.getY(i), nu] : [nu, A.normal.getY(i), nz], k*3); C.set([A.color.getX(i), A.color.getY(i), A.color.getZ(i)], k*3); L.set([l[0]+.003, l[1]+.003, l[2]+.004], k*3); E[k] = A.aE.getX(i); } }
  if (o.th === 0) for (const a of [P, R, C, L]) for (let i = 0; i < n; i += 3) for (let j = 0; j < 3; j++) { const x = a[i*3+3+j]; a[i*3+3+j] = a[i*3+6+j]; a[i*3+6+j] = x; }
  const g = new T.BufferGeometry(); for (const [name, a, w] of [['position', P, 3], ['normal', R, 3], ['color', C, 3], ['aT', L, 3], ['aE', E, 1]]) g.setAttribute(name, new T.BufferAttribute(a, w)); const m = new T.Mesh(g, caseM ||= stuffMat()); caseM.uniforms.uTint.value.set(0, 0, 0); return m; }
let caseM = null;
// Doors, built the way such doors are. Every one of them goes up. u is along the door, y up, t through it; both faces are the same
//   0 a bulkhead of pressed steel with a slit of thick glass   1 a roller shutter   2 planks and forged iron (the great ones are purple lacquer and gold)   3 a swimming hall's door, frosted glass in metal
const doorGeo = {}; export function doorMesh(d) { const s = [d.x[1]-d.x[0], d.y[1]-d.y[0], d.z[1]-d.z[0]], th = s[0] < s[2] ? 0 : 2, wide = 2-th, W = s[wide], H = s[1], k = (d.k || 0)%4, tone = Math.abs(Math.round(d.x[0]*7+d.z[0]*13+d.y[0]*3))%3, key = s.map(v => v.toFixed(2))+k+th+tone;
  const make = () => { const P = [], T0 = s[th], G = 60, PAINT = 61, WOOD = 62, RUB = 63, ICE = 64, GLASS = 36, B = -1, b = (u, y, t, w, h, tt, c, e = 0, lean = 0) => P.push(['b', wide ? [t, y, u] : [u, y, t], wide ? [tt, h, w] : [w, h, tt], c, e, lean ? wide ? [lean, 0, 0] : [0, 0, lean] : undefined].slice(0, lean ? 6 : 5)), rod = (u, y, t, r, l, ax, c, e) => P.push(['y', wide ? [t, y, u] : [u, y, t], [r, l, r], c, e, ax === 'u' ? wide ? [Math.PI/2,0,0] : [0,0,Math.PI/2] : ax === 't' ? wide ? [0,0,Math.PI/2] : [Math.PI/2,0,0] : [0,0,0]]), ball = (u, y, t, r, c, e) => P.push(['s', wide ? [t, y, u] : [u, y, t], [r, r, r], c, e]);
    const lo = -H/2, hi = H/2, hand = lo+1.05, two = f => [-1,1].forEach(f), S = '#8f9699';
    // a bar to lift by: it stands off the door on two feet with brushed rosettes
    const pull = (f, t, l, c, e) => { rod(0, hand, f*(t+.085), .045, l, 'u', c, e); two(q => { rod(q*l*.40, hand, f*(t+.04), .035, .09, 't', c, e); rod(q*l*.40, hand, f*(t+.008), .10, .018, 't', c, e); }); };
    // Architectural side guide-shoes / hinge knuckles & mortise latch hardware common to upgraded doors
    const hinges = (t, c, e) => { for (const f of [-1, 1]) for (const y of [lo+.36, lo+H*.5, hi-.36]) two(q => { rod(q*(W/2-.045), y, f*t, .042, .16, 'y', c, e); b(q*(W/2-.08), y, f*(t-.01), .08, .12, .024, c, e); }); };
    const latch = (f, t, c, e) => { const ux = W/2-.22; b(ux, hand, f*t, .11, .28, .032, c, e); rod(ux-.08, hand+.02, f*(t+.042), .028, .16, 'u', c, e); rod(ux, hand+.02, f*(t+.02), .034, .045, 't', c, e); rod(ux, hand-.07, f*(t+.018), .042, .024, 't', '#202427', B); };
    if (k === 1) { const c = ['#7f8a8b','#6d7f86','#8a8674'][tone], p = .115, n = Math.floor((H-.34)/p); b(0, 0, 0, W-.05, H-.1, T0*.22, '#2c3133', PAINT); for (let i = 0; i < n; i++) { const y = lo+.30+p*(i+.5); b(0, y, 0, W-.03, p*.80, T0*.56, c, PAINT); b(0, y-p*.42, 0, W-.03, p*.20, T0*.38, c, PAINT); } b(0, lo+.17, 0, W-.02, .25, T0*.72, S, B); b(0, lo+.025, 0, W-.02, .05, T0*.60, '#111', RUB); b(0, hi-.04, 0, W-.02, .08, T0*.76, '#434a4d', PAINT);
      two(f => { pull(f, T0*.36, Math.min(.9, W*.42), '#22262a', B); b(0, lo+.62, f*T0*.31, .20, .26, .035, S, B); rod(0, lo+.62, f*(T0*.31+.02), .05, .03, 't', '#1c1f21', B); latch(f, T0*.33, '#b8964c', G); two(q => b(q*(W/2-.05), 0, f*T0*.24, .07, H-.02, T0*.24, '#4a5154', PAINT)); }); hinges(T0*.34, S, B); }
    else if (k === 3) { const fr = '#a9b1b3', st = .095, m = W > 1.9 ? 2 : 1, w = (W-st*(m+1))/m, mid = lo+1.18, rails = [[lo+.16, .32], [mid, .14], [hi-.08, .16]]; for (let i = 0; i <= m; i++) b(-W/2+st/2+i*(w+st), 0, 0, st, H-.01, T0*.54, fr, B); for (const [y, h] of rails) b(0, y, 0, W-.01, h, T0*.50, fr, B);
      for (let i = 0; i < m; i++) { const u = -W/2+st+w/2+i*(w+st); for (const [y0, y1] of [[lo+.32, mid-.07], [mid+.07, hi-.16]]) { b(u, (y0+y1)/2, 0, w+.02, y1-y0+.02, T0*.12, '#b9d3d3', ICE); two(f => { two(q => { b(u+q*(w/2-.014), (y0+y1)/2, f*T0*.14, .028, y1-y0, T0*.18, '#17191a', RUB); b(u, q > 0 ? y1-.014 : y0+.014, f*T0*.14, w, .028, T0*.18, '#17191a', RUB); }); }); } }
      two(f => { b(0, lo+.17, f*T0*.26, W-.12, .26, .016, '#c6cccc', B); pull(f, T0*.25, W*.72, '#d1d8da', B); latch(f, T0*.26, '#c8d0d2', B); }); hinges(T0*.26, '#c8d0d2', B); }
    else if (k === 2 && H < 5) { const c = ['#6b4327','#57351f','#7a5232'][tone], trim = '#452916', n = Math.max(4, Math.round(W/.27)), w = W/n, iron = '#3a3c40', br = '#b88e42'; for (let i = 0; i < n; i++) { const j = (i*37+tone*11)%5; b(-W/2+w*(i+.5), (j-2)*.004, (j%3-1)*.006, w-.012, H-.02, T0*.46, c, WOOD); }
      // Molded outer stiles, header rail and recessed beveled timber coffer frames
      two(f => { two(q => b(q*(W/2-.065), 0, f*T0*.24, .13, H-.01, T0*.16, trim, WOOD)); b(0, hi-.09, f*T0*.25, W-.01, .18, T0*.18, trim, WOOD); b(0, lo+.14, f*T0*.25, W-.01, .28, T0*.18, trim, WOOD); b(0, hand+.02, f*T0*.24, W-.18, .12, T0*.14, trim, WOOD); });
      for (const y of [lo+.38, lo+H*.5+.12, hi-.36]) two(f => { b(0, y, f*T0*.31, W-.04, .115, .032, iron, 61); for (let i = 0; i < n; i++) ball(-W/2+w*(i+.5), y, f*(T0*.31+.018), .052, iron, B); });
      two(f => { two(q => b(q*(W/2-.035), 0, f*T0*.30, .07, H-.01, .04, iron, 61)); b(0, lo+.06, f*T0*.30, W, .12, .04, iron, 61); b(0, hand+.02, f*T0*.30, .22, .36, .032, iron, 61); P.push(['t', (t => wide ? [t, hand-.10, 0] : [0, hand-.10, t])(f*(T0*.30+.05)), [.30,.30,.22], br, G, wide ? [0, Math.PI/2, 0] : [0,0,0]]); ball(0, hand+.05, f*(T0*.30+.03), .085, br, G); latch(f, T0*.31, br, G); }); hinges(T0*.32, iron, B); }
    else if (k === 2) { const n = Math.max(3, Math.round(H/1.9)), m = Math.max(2, Math.round(W/1.7)), g = '#c99a45'; b(0, 0, 0, W-.02, H-.02, T0*.52, '#2a0f45', 23); two(f => { for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) { const u = -W/2+W*(j+.5)/m, y = lo+H*(i+.5)/n, w = W/m, h = H/n; b(u, y, f*T0*.30, w-.42, h-.42, T0*.12, '#2a0f45', 23); b(u, y, f*T0*.36, w-.86, h-.86, T0*.12, '#2a0f45', 25); two(q => { b(u+q*(w/2-.20), y, f*T0*.30, .045, h-.36, T0*.16, g, G); b(u, y+q*(h/2-.20), f*T0*.30, w-.36, .045, T0*.16, g, G); }); } two(q => { b(q*(W/2-.07), 0, f*T0*.31, .14, H-.01, T0*.22, g, G); b(0, q*(H/2-.07), f*T0*.31, W-.01, .14, T0*.22, g, G); }); pull(f, T0*.40, Math.min(1.6, W*.4), g, G); }); hinges(T0*.38, g, G); }
    else { const c = ['#66787a','#8b7a4e','#6c4a41'][tone], dk = '#33393b', eye = Math.min(lo+1.62, hi-.4), slit = Math.min(.95, W*.44); b(0, 0, 0, W-.02, H-.02, T0*.44, c, PAINT);
      two(f => { const t = f*T0*.30; two(q => b(q*(W/2-.08), 0, t, .16, H-.01, T0*.26, c, PAINT)); b(0, hi-.08, t, W-.01, .16, T0*.26, c, PAINT); b(0, lo+.20, t, W-.01, .40, T0*.26, c, PAINT);
        const y0 = lo+.40, y1 = hi-.16, wi = W-.32, low = eye-.24, m = Math.max(1, Math.round(wi/1.15)); for (let j = 0; j < m; j++) { const u = -wi/2+wi*(j+.5)/m; b(u, (y0+low)/2, f*T0*.24, wi/m-.10, low-y0-.10, T0*.14, c, PAINT); b(u, (y0+low)/2, f*T0*.29, wi/m-.26, low-y0-.26, T0*.10, c, PAINT); if (y1-eye > .9) { b(u, (eye+.24+y1)/2, f*T0*.24, wi/m-.10, y1-eye-.34, T0*.14, c, PAINT); b(u, (eye+.24+y1)/2, f*T0*.29, wi/m-.26, y1-eye-.50, T0*.10, c, PAINT); } }
        b(0, eye, f*T0*.27, slit+.18, .34, T0*.16, dk, PAINT); b(0, eye, f*T0*.345, slit, .17, T0*.03, '#0d1416', GLASS); two(q => { b(0, eye+q*.10, f*T0*.37, slit+.06, .03, T0*.07, S, B); b(q*(slit/2+.015), eye, f*T0*.37, .03, .23, T0*.07, S, B); for (const e of [-.5, 0, .5]) rod(e*slit, eye+q*.145, f*T0*.36, .03, .02, 't', S, B); });
        b(0, lo+.20, f*T0*.44, W-.40, .28, .014, S, B); for (let i = 0; i < Math.round(W/.32); i++) rod(-W/2+.08+(W-.16)*i/(Math.round(W/.32)-1), hi-.08, f*T0*.44, .036, .02, 't', S, B); for (let i = 1; i < Math.round(H/.34); i++) two(q => rod(q*(W/2-.08), lo+.08+(H-.16)*i/Math.round(H/.34), f*T0*.44, .036, .02, 't', S, B));
        pull(f, T0*.40, Math.min(.8, W*.36), '#c9b03a', G); b(W/2-.30, hand+.02, f*T0*.40, .12, .22, .05, dk, PAINT); ball(W/2-.30, hand+.06, f*(T0*.40+.028), .035, '#ff9c2a', 1.1); }); b(0, lo+.02, 0, W-.03, .045, T0*.62, '#111', RUB); hinges(T0*.38, S, B); }
    return model(P); };
  const mesh = new T.Mesh(doorGeo[key] ||= make(), stuffMat());
  // Two visible faces of a single recessed annunciator. Leave travel and
  // shake to the door controller and preserve the cached leaf geometry.
  const lamp = new T.Mesh(new T.BoxGeometry(...(wide ? [s[th]+.02,.035,.23] : [.23,.035,s[th]+.02])),
    new T.MeshBasicMaterial({ toneMapped: false }));
  lamp.position.y = H/2 - .135;
  mesh.add(lamp);
  mesh.userData.indicator = lamp;
  setDoorVisualState(mesh, d.open, d.locked);
  mesh.dispose = () => {
    lamp.geometry.dispose();
    lamp.material.dispose();
    mesh.material.dispose();
    mesh.removeFromParent();
  };
  return mesh;
}

export function setDoorVisualState(mesh, open, locked = false) {
  const lamp = mesh.userData.indicator;
  lamp.material.color.setHex(locked ? 0xff4934 : open ? 0x62ffc5 : 0xffae38);
}
// Climbable architectural ladder: twin steel side rails, knurled brass-collared rungs, wall standoff brackets, and top handhold loops
const ladderGeo = {}; export function ladderMesh(c) {
  const [x0, x1, y0, y1, z0, z1, ax, dir] = c, H = Math.max(.6, y1 - y0), cx = (x0+x1)/2, cz = (z0+z1)/2;
  const W = Math.max(.46, Math.min(.72, (ax === 0 ? z1-z0 : x1-x0) - .10)), alongX = ax === 0;
  const key = `${H.toFixed(2)}_${W.toFixed(2)}_${alongX ? 1 : 0}_${dir > 0 ? 1 : -1}`;
  const make = () => {
    const P = [], rail = '#7d868a', br = '#b88d42', dk = '#262a2d', B = -1, G = 60, RUB = 63;
    const d = dir >= 0 ? 1 : -1, t0 = d * .08;
    const pt = (u, y, t) => alongX ? [t, y, u] : [u, y, t];
    const rod = (u, y, t, r, l, mode, col, e) => P.push(['y', pt(u, y, t), [r, l, r], col, e,
      mode === 'u' ? (alongX ? [Math.PI/2, 0, 0] : [0, 0, Math.PI/2]) :
      mode === 't' ? (alongX ? [0, 0, Math.PI/2] : [Math.PI/2, 0, 0]) : [0, 0, 0]]);
    const topExt = .36, railH = H + topExt;
    for (const s of [-1, 1]) {
      const u = s * W * .5;
      rod(u, railH * .5, t0, .034, railH, 'y', rail, B);
      // Curved top grab-loop cap & rubber base shoe
      rod(u, railH, t0 + d * .08, .032, .18, 't', rail, B);
      rod(u, railH - .12, t0 + d * .16, .032, .24, 'y', rail, B);
      rod(u, railH - .14, t0, .041, .17, 'y', '#ffbc49', .72);
      P.push(['s', pt(u, railH, t0), [.038, .038, .038], br, G]);
      P.push(['b', pt(u, .025, t0), [.06, .05, .06], '#141618', RUB]);
    }
    const nRungs = Math.max(2, Math.floor((H - .18) / .30));
    for (let i = 0; i < nRungs; i++) {
      const ry = .24 + i * ((H - .36) / Math.max(1, nRungs - 1));
      rod(0, ry, t0, .022, W, 'u', rail, B);
      rod(0, ry, t0, .026, W * .46, 'u', br, G);
      if (i === 0 || i === nRungs-1)
        rod(0, ry, t0, .030, W * .32, 'u', '#ffce67', .86);
    }
    const nBr = Math.max(2, Math.ceil(H / 1.4));
    for (let i = 0; i <= nBr; i++) {
      const by = Math.min(H - .18, .28 + i * ((H - .46) / nBr));
      for (const s of [-1, 1]) {
        const u = s * W * .5;
        rod(u, by, t0 + d * .10, .020, .20, 't', dk, 61);
        P.push(['b', pt(u, by, t0 + d * .19), alongX ? [.025, .10, .08] : [.08, .10, .025], dk, 61]);
      }
    }
    return model(P);
  };
  const m = new T.Mesh(ladderGeo[key] ||= make(), stuffMat());
  m.position.set(cx, y0, cz);
  m.dispose = () => { m.material.dispose(); m.removeFromParent(); };
  return m;
}

// Low-poly parts are baked into a single draw per prop by the existing model packer.
const box = () => new T.BoxGeometry();
const disc = () => new T.CylinderGeometry(.5,.5,1,16);
const facing = [Math.PI/2,0,0];
function propMesh(parts, pos, material = stuffMat()) {
  const mesh = new T.Mesh(model(parts), material);
  if (pos) mesh.position.fromArray(pos);
  mesh.dispose = () => {
    mesh.removeFromParent();
    mesh.geometry.dispose();
    material.dispose();
  };
  return mesh;
}

export function speakerMesh(pos, normal = [0,0,1]) {
  const parts = [
    [box,[0,0,.053],[.43,.30,.106],'#303438',61],
    [box,[0,0,.109],[.39,.26,.018],'#171c1e',63],
    [disc,[-.055,0,.124],[.23,.018,.23],'#aa9060',60,facing],
    [disc,[-.055,0,.136],[.20,.012,.20],'#121618',63,facing],
    [box,[.122,.065,.127],[.065,.024,.016],'#f4af42',1],
  ];
  for (let i = -3; i <= 3; i++)
    parts.push([box,[-.055,i*.026,.147],[.202,.009,.01],'#606765',-1]);
  const mesh = propMesh(parts, pos);
  v.fromArray(normal).normalize();
  if (v.lengthSq()) mesh.quaternion.setFromUnitVectors(at.set(0,0,1), v);
  mesh.userData.pulse = 0;
  return mesh;
}

export function updateSpeakerPulse(mesh, level, dt) {
  const pulse = bv.bv_speaker_pulse(mesh.userData.pulse, level, dt);
  mesh.userData.pulse = pulse;
  mesh.material.uniforms.uFlash.value = pulse * .16;
  mesh.scale.z = 1 + pulse * .08;
  return pulse;
}

export function crateMesh(pos, seed = 0) {
  const wood = ['#9b6337','#86552f','#ac7648','#936542'][seed & 3];
  const parts = [[box,[0,.4,0],[.74,.74,.74],wood,62]];
  for (const f of [-1,1]) {
    for (const s of [-1,1]) {
      parts.push([box,[s*.35,.4,f*.35],[.094,.80,.094],'#684126',62],
        [box,[0,.4+s*.345,f*.38],[.80,.09,.04],wood,62],
        [box,[f*.38,.4+s*.345,0],[.04,.09,.80],wood,62]);
    }
    parts.push([box,[0,.4,f*.38],[.85,.075,.038],'#c78c53',62,[0,0,f*.7854]],
      [box,[f*.38,.4,0],[.038,.075,.85],'#c78c53',62,[f*.7854,0,0]]);
  }
  return propMesh(parts, pos);
}

const pingColors = { beacon: 0x78e6ff, chest: 0xffcb6b, stairs: 0x7ef0b5, exit: 0x64f59d,
  danger: 0xff6652, loot: 0xffd56e, rally: 0xc9a6ff };
export function pingBeaconMesh(kind = 'beacon') {
  const mat = new T.MeshBasicMaterial({ color: pingColors[kind] ?? pingColors.beacon,
    transparent: true, depthWrite: false, toneMapped: false });
  const mesh = propMesh([
    [() => new T.TorusGeometry(.24,.015,5,20),[0,.025,0],[1,1,1],'#fff',0,facing],
    [() => new T.SphereGeometry(.12,4,2),[0,.34,0],[1,1.65,1],'#fff'],
  ], null, mat);
  updatePingBeacon(mesh, 0);
  return mesh;
}

export function updatePingBeacon(mesh, age) {
  mesh.scale.setScalar(bv.bv_beacon_scale(age));
  mesh.material.opacity = bv.bv_beacon_alpha(age);
}
// a machine's own switch: black housing with a cream face, screws, hazard stripes, an orange grip and one amber lamp. The big one is the one you should not have pulled
export function leverRig(big) { const K = '#17181b', C = '#d9d2c0', O = '#ff5a1f', S = '#9aa2a6', stripes = (y, h) => [0,1,2,3,4,5].map(i => ['b',[-.125+i*.05,y,.071],[.024,h,.012],i%2 ? K : '#e2a512',0,[0,0,-.55]]);
  return rig({ base: [big ? 'lvB' : 'lvb',[0,0,0], () => [['b',[0,0,0],[.36,.54,.12],K],['b',[0,0,.03],[.33,.51,.08],C],['b',[0,.02,.066],[.09,.34,.02],'#08090a'],...[-1,1].map(e => ['b',[e*.058,.02,.074],[.018,.36,.03],S,-1]),...[-1,1].flatMap(x => [-1,1].map(y => ['s',[x*.142,y*.232,.072],[.026,.026,.014],S,-1])),...stripes(-.225,.042),...(big ? stripes(.225,.042) : []),['s',[.115,.13,.075],[.045,.045,.03],'#ffae3b',.9],['b',[.115,.13,.068],[.062,.062,.014],K],...[0,1,2,3].map(i => ['b',[-.115,.10-i*.05,.071],[.05-.012*(i%2),.008,.004],K]),['y',[0,-.36,-.02],[.05,.20,.05],S,-1],['y',[.07,-.36,-.02],[.03,.20,.03],K]]],
    h: [big ? 'lvH' : 'lvh',[0,0,.05], () => [['s',[0,0,.02],[.085,.085,.085],S,-1],['y',[0,.15,.10],[.032,.34,.032],S,-1,[.55,0,0]],['y',[0,.305,.195],[.062,.16,.062],O,0,[0,0,1.5708]],...[-1,1].map(e => ['s',[e*.082,.305,.195],[.066,.066,.066],K])]] }); }
// dark wood, gold bands, and a line of light where the lid does not quite close
export function chestRig() { const A = '#d7a548', W = '#4b2716', D = '#2c160c'; const o = rig({ base: ['chb',[0,-1,0], () => [['b',[0,.27,0],[.98,.50,.62],W],['b',[0,.03,0],[1.04,.07,.68],A,-1],['b',[0,.50,0],[.90,.03,.54],'#ffcf72',1],...[-.36,.36].flatMap(x => [['b',[x,.27,.32],[.11,.52,.03],A,-1],['b',[x,.27,-.32],[.11,.52,.03],A,-1]]),...[-1,1].map(e => ['b',[e*.505,.27,0],[.03,.46,.12],A,-1]),['b',[0,.42,.33],[.20,.22,.05],A,-1],['s',[0,.42,.36],[.07,.07,.04],'#7d1fd0',.9],...[.14,.27,.40].map(y => ['b',[0,y,.314],[.94,.012,.01],D])]], h: ['chl',[0,-.47,-.31], () => [['b',[0,.10,.31],[.98,.16,.62],W],['b',[0,.21,.31],[.94,.10,.46],W],['b',[0,.27,.31],[.90,.04,.26],D],...[-.36,.36].flatMap(x => [['b',[x,.11,.31],[.11,.20,.66],A,-1],['b',[x,.23,.31],[.11,.12,.50],A,-1],['b',[x,.29,.31],[.11,.04,.28],A,-1]]),['b',[0,.05,.64],[.20,.12,.04],A,-1],['b',[0,.025,.31],[1.02,.03,.66],A,-1]]] }); o.userData.m.uniforms.uRough.value = .5; return o; }
/// what lies on the stands. Nobody remembers whose they were
export function idolRig(kind) { const A = '#d7a548', P = '#9a35ff'; if (kind === 'heart') return rig({ h: ['hrt',[0,.4,0], () => [['s',[0,0,0],[.62,.72,.56],'#5a0f8c',.55],['s',[-.17,.24,.02],[.36,.40,.34],P,.7],['s',[.18,.20,-.02],[.34,.36,.34],P,.7],...[0,1,2,3,4].map(i => ['y',[Math.cos(i*1.26)*.22,.42+.05*(i%2),Math.sin(i*1.26)*.2],[.10,.34,.10],'#2a1038',0,[Math.sin(i*1.26)*.6,0,-Math.cos(i*1.26)*.6]]),['t',[0,-.05,0],[.86,.86,.5],A,-1,[1.4,.2,0]],['t',[0,.05,0],[.98,.98,.3],A,-1,[.5,.9,0]]]] });
  return rig({ h: ['idl',[0,0,0], () => [['b',[0,.05,0],[.34,.10,.34],A,-1],['s',[0,.30,0],[.30,.44,.26],A,-1],['s',[0,.62,0],[.26,.30,.25],A,-1],...[-1,1].flatMap(e => [['s',[e*.07,.63,.11],[.06,.08,.05],P,1],['k',[e*.12,.82,0],[.10,.26,.10],A,-1,[0,0,-e*.4]],['y',[e*.17,.32,.06],[.07,.32,.07],A,-1,[.5,0,e*.35]]]),['t',[0,.34,.02],[.52,.52,.35],'#8a8794',-1,[1.2,0,0]]]] }); }
/// it stands taller than the doors were made for, and it has been waiting
export function hunterRig() { const K = '#0b0a0e', G = '#1a161e', B = '#c9bfae'; const limb = (y, l, w) => ['s',[0,y,0],[w,l,w],K]; const o = rig({
  body: ['nbd',[0,1.32,0], () => [['s',[0,.42,-.06],[.52,.62,.34],K],['s',[0,.05,0],[.34,.62,.24],G],['s',[0,-.26,0],[.36,.26,.24],K],...[0,1,2,3,4].map(i => ['s',[0,.06+i*.13,.10+.02*i],[.30+.04*i,.035,.12],G]),...[0,1,2,3,4,5].map(i => ['k',[0,-.08+i*.13,-.18-.03*i],[.05,.17,.05],B,0,[-1.9,0,0]])]],
  head: ['nhd',[0,2.06,.10], () => [['s',[0,.12,.03],[.25,.44,.29],B],['s',[0,-.03,.11],[.15,.24,.12],'#050306'],['s',[-.062,.17,.145],[.065,.09,.05],'#050306'],['s',[.062,.17,.145],[.065,.09,.05],'#050306'],['s',[-.062,.17,.165],[.014,.014,.012],'#ffffff',1],['s',[.062,.17,.165],[.014,.014,.012],'#ffffff',1],['s',[0,.24,-.08],[.24,.36,.26],K],...[-.045,-.015,.015,.045].map(x => ['k',[x,.05,.155],[.018,.05,.018],B,0,[3.14,0,0]])]],
  al: ['nal',[-.31,1.86,0], () => [limb(-.40,.88,.11),['s',[0,-1.12,.05],[.085,.74,.085],K],...[-.05,-.017,.017,.05].map(x => ['k',[x,-1.62,.07],[.022,.40,.022],B,0,[3.1,0,0]])]], ar: ['nal',[.31,1.86,0], () => []],
  leg0: ['nlg',[-.13,1.12,0], () => [limb(-.27,.62,.15),['s',[0,-.80,-.05],[.095,.66,.10],K],['s',[0,-1.09,.08],[.12,.07,.34],G]]], leg1: ['nlg',[.13,1.12,0], () => []] }); o.userData.base = { body: [0,1.32,0], head: [0,2.06,.10] }; o.userData.m.uniforms.uRough.value = 1; return o; }
