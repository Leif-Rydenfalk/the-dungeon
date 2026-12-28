// Checks a generated dungeon: every pipe can be ridden into an open room, the dream's jump works, and every exit can be reached.
import { execFileSync } from 'node:child_process'; import { Layout } from '../public/world.js'; import { World, setSlides, newBody, step, CRAWL } from '../public/physics.js';
// which half-metre cells were visited: one bit each, so a level of any size fits (a Set stops at 16.7 million)
class Marks { m = new Map(); size = 0; at(k) { const z = Math.floor(k/67108864), r = k-z*67108864, y = Math.floor(r/8192), x = r-y*8192, c = (x>>4)+(y>>4)*512+(z>>4)*262144; let b = this.m.get(c); if (!b) this.m.set(c, b = new Uint8Array(512)); const i = (x&15)+(y&15)*16+(z&15)*256; return [b, i>>3, 1<<(i&7)]; } has(k) { const [b, i, q] = this.at(k); return !!(b[i]&q); } add(k) { const [b, i, q] = this.at(k); if (!(b[i]&q)) { b[i] |= q; this.size++; } } }
const bin = process.env.DUNGEON_BIN || new URL('../START DUNGEON', import.meta.url).pathname.replaceAll('%20', ' '); // on the floor in front of the slide, before the steps up to it
const floorOf = S => { const d = /^s\d/.test(S.id); return [S.C[0][0]-S.T[0][0]*3.4, S.C[0][1]-1.6-(d ? 1 : 0)+.02, S.C[0][2]-S.T[0][2]*3.4]; }; let bad = 0; const ok = (n, c, x = '') => { if (!c) bad++; console.log((c ? 'PASS ' : 'FAIL ')+n+' '+x); };
// Movement checks
{
  const room = (cell, w = {}) => new World({cell, w});
  const ground = (x,y,z) => +(y < 0);
  const tick = (b, w, input = {}) => step(b, {mx:0, mz:0, yaw:0, ...input}, 1/60, w);
  const b = newBody([0,.05,0]);
  b.v[1] = -28;
  tick(b, room(ground));
  ok('terminal speed landing without damage', b.ground && !b.die && b.land > 0);
  const pit = newBody([0,-1,0]);
  pit.v[1] = -12;
  const pools = room((x,y,z) => +(x > 24 && y < 0), {
    voids:[{b:[-2,2,-2,2], y:0}], water:[{k:0,b:[18,22,-2,2],y:.4},{k:0,b:[28,32,-2,2],y:.4,pitExit:true}]
  });
  tick(pit, pools);
  ok('shaft exits into a safe pool', !pit.die && pit.transferred && pit.p[0] === 30);
  const low = room((x,y,z) => +(y < 0 || (z === 1 && y >= 1)));
  const c = newBody([0,0,.29]);
  c.ground = true; c.v[2] = 3;
  tick(c, low, {mz:1,duck:true});
  ok('enter low passage', c.h < .5);
  c.p[2] = .75;
  tick(c, low);
  ok('crawl under one voxel and stay low', c.duck && c.h < .5 && !low.hit(c.p,c.h));
  c.p[2] = 1.4;
  tick(c, low);
  ok('stand after exiting', !c.duck && c.h === 1.7);
  const ledge = room((x,y,z) => +(y < 0 || (z >= 1 && y < 3)));
  const a = newBody([0,0,.25]);
  a.ground = true; a.v[2] = 4;
  tick(a, ledge, {mz:1,run:true});
  ok('auto jump a running obstacle', a.hop && a.v[1] > 0);
  const m = newBody([0,.4,.25]);
  m.v = [0,-1,3];
  tick(m, ledge, {mz:1});
  ok('grab ledge at hand height', m.wall && m.v[1] > 0);
  const air = room(ground);
  const j = newBody([0,0,0]); j.ground = true;
  tick(j, air, {jump:true});
  tick(j, air, {jump:true});
  ok('air kick once', j.kicked && j.v[2] > 7);
  tick(j, air, {jump:true});
  ok('no free kick loop', !j.kicked);
  const u = newBody([0,0,0]); u.ground = true;
  tick(u, air, {jump:true,abil:1});
  tick(u, air, {jump:true,abil:1});
  ok('pickup grants double jump before kicks', u.twice && u.kicks === 2);
}
// End movement
// Require a continuous supported route at floor level. This checks static
// crawl clearance to each interior without counting flights or swims.
function checkGarden(L, w, requested) {
  const actual = L.w.seed;
  const courts = L.w.rooms.filter(r => r.garden === true);
  if (requested === '4') ok('garden fixture was not replaced by good_seed', actual === '4', actual);
  const expected = BigInt(actual) % 5n === 4n;
  ok('garden reserved for the selected seeds', courts.length === (expected ? 12 : 0), courts.length);
  if (!expected || courts.length !== 12) return;

  // Half-metre cells. Include the strip on the arena side of the northern entrance.
  const x0 = Math.min(...courts.map(r => r.b[0])) * 2;
  const x1 = Math.max(...courts.map(r => r.b[1])) * 2 + 6;
  const z0 = Math.min(...courts.map(r => r.b[4])) * 2;
  const z1 = Math.max(...courts.map(r => r.b[5])) * 2;
  const y = courts[0].b[2] * 2, width = x1 - x0;
  const visited = new Uint8Array(width * (z1 - z0)), queue = [];
  function visit(x, z) {
    if (x < x0 || z < z0 || x >= x1 || z >= z1) return;
    const index = (z - z0) * width + x - x0;
    if (visited[index]) return;
    visited[index] = 1;
    const center = [x/2 + .25, y/2 + .01, z/2 + .25];
    if (w.at(center[0], y/2 - .01, center[2]) && !w.hit(center, CRAWL)) {
      visited[index] = 2;
      queue.push(index);
    }
  }
  visit(-190 * 2, 96 * 2);
  for (let i = 0; i < queue.length; i++) {
    const x = x0 + queue[i] % width, z = z0 + Math.floor(queue[i] / width);
    visit(x-1,z); visit(x+1,z); visit(x,z-1); visit(x,z+1);
  }
  const missed = courts.filter(({ b }) => {
    for (let z = b[4]*2 + 4; z < b[5]*2 - 4; z++)
      for (let x = b[0]*2 + 4; x < b[1]*2 - 4; x++)
        if (visited[(z-z0)*width + x-x0] === 2) return false;
    return true;
  });
  ok('arena connects to all twelve garden interiors', !missed.length, JSON.stringify(missed.map(r => r.b)));
}
for (const seed of (process.argv[2] || '1,2,3,4').split(',')) { const L = new Layout(JSON.parse(execFileSync(bin, ['--gen', seed], { maxBuffer: 1e9 }))), w = new World(L); setSlides(L.slides); w.dyn = [];
  checkGarden(L, w, seed);
  ok(`seed ${seed}: generated connected wing rooms and caches`,
     L.w.wingRooms > 0 && L.w.wingRooms <= 72 && L.w.wingCaches > 0 && L.w.wingCaches <= L.w.wingRooms,
     `${L.w.wingRooms} rooms, ${L.w.wingCaches} caches`);
  const fails = [], obsd = []; for (const S of L.slides) { const y = Math.atan2(S.T[0][0], S.T[0][2]), b = newBody(floorOf(S)); let rode = 0, out = false, t = 0, still = 0; const obs = S.obs, all = L.slides.map(q => q.obs); L.slides.forEach(q => q.obs = []); for (; t < 60*70; t++) { step(b, { mx: 0, mz: b.sl || out ? 0 : 1, yaw: y }, 1/60, w); if (b.sl) rode++; else if (rode) { out = true; still = Math.hypot(...b.v) < .05 ? still+1 : 0; if (b.ground || still > 30) break; } if (b.die) break; } L.slides.forEach((q, n) => q.obs = all[n]); if (!out || b.die || !b.ground && still < 30) fails.push(S.id+':'+(b.die || (out ? 'nofloor' : 'norider'))+'@'+b.p.map(v => v.toFixed(1)).join('/'));
    // a careful rider can get past everything: look ahead and steer to the free side
    if (obs.length && !fails.some(f => f.startsWith(S.id))) { let won = false, why = ''; for (let tr = 0; tr < 6 && !won; tr++) { const c = newBody(floorOf(S)); let r = 0, T = tr*.9; for (let q = 0; q < 60*70; q++) { T += 1/60; let mx = 0, jump = false, mz = 1, yaw = y; if (c.sl) { r = 1; const s = c.sl, o = obs.find(o => o.s > s.s-.5 && o.s < s.s+15), F = S.B[Math.min(S.n-1, Math.floor(s.s*2))], TT = S.T[Math.min(S.n-1, Math.floor(s.s*2))]; yaw = Math.atan2(TT[0], TT[2]); let want = 0; if (o) want = o.t === 'wall' ? -o.a*.75 : o.m ? 0 : -Math.sign(o.a)*.75; mx = Math.max(-1, Math.min(1, (want-s.th)*2.2-s.w*.45)); mz = 0; if (o && o.t === 'saw' && o.m && o.s-s.s < s.v*.42+.3 && o.s-s.s > s.v*.42-.9) jump = true; } else if (r) break; step(c, { mx, mz, yaw, jump, t: T }, 1/60, w); if (c.die) break; } won = r && !c.die; why = (c.die || 'stuck')+'@'+c.p.map(v => v.toFixed(0)).join('/'); } if (!won) obsd.push(S.id+':'+why); } }
  ok(`seed ${seed}: all ${L.slides.length} pipes ridden`, !fails.length, fails.slice(0,8).join()); ok(`seed ${seed}: every pipe with saws and walls can be survived`, !obsd.length, obsd.slice(0,10).join());
  { const shut = L.slides.filter(S => S.C.some((c, i) => i > 2 && i < S.n-3 && L.hard(...c))).map(S => S.id); ok(`seed ${seed}: no pipe has rock in it`, !shut.length, shut.join()); }
  const go = side => { const n = {}; for (let k = 0; k < 24; k++) { const b = newBody([6,0,9]); let left = false, res = 'nothing'; for (let t = 0; t < 60*40; t++) { const id = b.sl && L.slides[b.sl.k].id; if (left && b.sl && id !== 'main') { res = id; break; } const j = id === 'main' && b.sl.s > 6+k*1.5; if (!b.sl && b.p[2] > 21) left = true; step(b, { mx: j || left ? side : 0, mz: left ? .4 : 1, yaw: 0, jump: j && t%20 === 0 }, 1/60, w); if (b.die || (left && b.ground)) { res = b.die || 'floor'; break; } } n[res] = (n[res] || 0)+1; } return n; };
  { const a = go(1), b = go(-1); ok(`seed ${seed}: jumping off the first slide to the right can land on the other one`, (a.lower || 0)+(b.lower || 0) > 0, JSON.stringify([a, b])); }
  // walk the open space from each start, falling through pipes, to the next start
  const sp = L.w.spawns; for (let i = 0; i < 3; i++) { const seen = new Marks(), g = sp[i+1].box, K = (x,y,z) => (x+4096)+(y+4096)*8192+(z+4096)*67108864, q = [[Math.floor(sp[i].p[0]*2), Math.floor((sp[i].p[1]+.6)*2), Math.floor(sp[i].p[2]*2)]]; let hit = false; const open = (x,y,z) => { const a = L.cell(x,y,z), b = L.cell(x,y+1,z); return (a === 0 || a === 255) && (b === 0 || b === 255); }; seen.add(K(...q[0])); while (q.length) { const [x,y,z] = q.pop(); if (x/2 > g[0][0] && x/2 < g[0][1] && z/2 > g[2][0] && z/2 < g[2][1] && y/2 > g[1][0] && y/2 < g[1][1]) { hit = true; break; } for (const [a,b,c] of [[1,0,0],[-1,0,0],[0,0,1],[0,0,-1],[0,-1,0],[0,1,0]]) { const k = K(x+a,y+b,z+c); if (seen.has(k) || !open(x+a,y+b,z+c)) continue; seen.add(k); q.push([x+a,y+b,z+c]); } } ok(`seed ${seed}: level ${i+1} leads to level ${i+2}`, hit, seen.size+' places'+(hit ? '' : ' the way in is '+JSON.stringify(g.map(q => q.map(Math.round)))+' and starts '+sp[i].p.map(Math.round)+'; not reached: '+L.w.rooms.filter(r => (r.l === i+1 || r.l === i+2) && Math.hypot((r.b[0]+r.b[1]-g[0][0]-g[0][1])/2, (r.b[4]+r.b[5]-g[2][0]-g[2][1])/2) < 60).filter(r => { const b = r.b; for (let x = b[0]+1; x < b[1]; x += 2) for (let z = b[4]+1; z < b[5]; z += 2) for (let y = b[2]+.6; y < Math.min(b[3], b[2]+4); y += .5) if (seen.has(K(Math.floor(x*2), Math.floor(y*2), Math.floor(z*2)))) return false; return true; }).slice(0, 12).map(r => r.l+r.th+'@'+r.b.map(v => Math.round(v)).join('/')).join(' '))); } }
process.exit(bad ? 1 : 0);
