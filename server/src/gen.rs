//! The whole dungeon from one number. Rooms sit on a lattice of 12 m blocks; doors join neighbours, slides drop between floors.
//! Every layout holds the two rooms from the dream: the great slide hall and the arena with the stairs.
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet, VecDeque};
mod places; mod deep; mod programme; mod wings; mod orchard;
pub(crate) use wings::clear as clear_floor;
use places::{CLOUD, SKY, STONE, WORKS};

pub struct Rng(pub u64);
impl Rng {
    pub fn f(&mut self) -> f32 { self.0 = crate::blood_kernel::rng_next_u64(self.0); ((self.0 >> 11) % 1_000_003) as f32/1_000_003.0 }
    pub fn r(&mut self, a: f32, b: f32) -> f32 { a+(b-a)*self.f() }
    pub fn n(&mut self, n: usize) -> usize { ((self.f()*n as f32) as usize).min(n.max(1)-1) }
    fn p(&mut self, p: f32) -> bool { self.f() < p }
}
pub const S: f32 = 12.0;
type C = (i32, i32, i32); // block x, floor, block z
type P2 = (f32, f32);
const DIRS: [(i32, i32); 4] = [(1, 0), (-1, 0), (0, 1), (0, -1)];
// surfaces the client knows
const WHITE: i32 = 16; const ICE: i32 = 17; const POOL: i32 = 2; const DARK: i32 = 12; const ROCK: i32 = 4; const ALIEN: i32 = 5; const GOLD: i32 = 6; const RAIN: i32 = 7; const CONC: i32 = 1; const PLY: i32 = 9; const INSUL: i32 = 8; const STEEL: i32 = 3;

#[derive(Clone)]
struct Room { l: i32, c: C, n: (i32, i32), nf: i32, th: &'static str, h: f32, links: Vec<(usize, bool)>, busy: Vec<(i32, i32)>, special: bool, pad: (f32, f32), land: Vec<(f32, f32, i32, i32)> }
impl Room { fn y(&self) -> f32 { self.c.1 as f32*S } fn x(&self) -> (f32, f32) { (self.c.0 as f32*S+1.0+self.pad.0, (self.c.0+self.n.0) as f32*S-1.0-self.pad.0) } fn z(&self) -> (f32, f32) { (self.c.2 as f32*S+1.0+self.pad.1, (self.c.2+self.n.1) as f32*S-1.0-self.pad.1) } fn mid(&self) -> (f32, f32) { let (x, z) = (self.x(), self.z()); ((x.0+x.1)/2.0, (z.0+z.1)/2.0) } }

pub struct Gen { r: Rng, rooms: Vec<Room>, occ: HashMap<C, usize>, o_rooms: Vec<Value>, solids: Vec<Value>, decor: Vec<Value>, mass: Vec<Value>, gates: Vec<[f32; 6]>, near: Vec<[f32; 6]>, cuts: Vec<Value>, water: Vec<Value>, slides: Vec<Value>, panels: Vec<Value>, points: Vec<Value>, loot: Vec<Value>, mobs: Vec<Value>, doors: Vec<Value>, uses: Vec<Value>, spawns: Vec<Value>, bosses: Vec<Value>, dark: Vec<Value>, lifts: Vec<Value>, holes: Vec<Value>, props: Vec<Value>, voids: Vec<Value>, soft: Vec<Value>, climb: Vec<Value>, panes: Vec<Value>, keep: Vec<[f32; 6]>, wells: Vec<deep::Well>, halls: Vec<deep::Hall>, towers: Vec<deep::Tower>, chests: usize, huge: [i32; 5] }
const RES: usize = usize::MAX;

fn half(v: f32) -> f32 { (v*2.0).round()*0.5 }
impl Gen {
    fn free(&self, c: C, n: (i32, i32), nf: i32) -> bool { (0..n.0).all(|i| (0..n.1).all(|k| (0..nf).all(|f| !self.occ.contains_key(&(c.0+i, c.1+f, c.2+k))))) }
    fn put(&mut self, l: i32, c: C, n: (i32, i32), nf: i32, th: &'static str, h: f32, special: bool) -> usize { let id = self.rooms.len(); for i in 0..n.0 { for k in 0..n.1 { for f in 0..nf { self.occ.insert((c.0+i, c.1+f, c.2+k), id); } } } self.rooms.push(Room { l, c, n, nf, th, h, links: vec![], busy: vec![], special, pad: (0.0, 0.0), land: vec![] }); id }
    fn bx(&mut self, x: (f32, f32), y: (f32, f32), z: (f32, f32), m: i32) { self.solids.push(json!({"t":"b","b":[x.0,x.1,y.0,y.1,z.0,z.1],"m":m})) }
    /// a solid shape: 0 block, 1 wall with an arch, 2 pillar, 3 egg, 4 lying drum, 5 ramp, 6 round tower with a door, 7 spike, 8 ring, 9 crystal, 10 twisted pillar
    fn ms(&mut self, k: i32, x: (f32, f32), y: (f32, f32), z: (f32, f32), p: &[f32], m: i32) { if self.near.iter().any(|g| x.0 < g[1] && x.1 > g[0] && y.0 < g[3] && y.1 > g[2] && z.0 < g[5] && z.1 > g[4]) { return } self.mass.push(json!({"k":k,"b":[x.0,x.1,y.0,y.1,z.0,z.1],"p":p,"m":m})) }
    fn dx(&mut self, x: (f32, f32), y: (f32, f32), z: (f32, f32), m: i32) { self.decor.push(json!({"t":"b","b":[x.0,x.1,y.0,y.1,z.0,z.1],"m":m})) }
    fn col(&mut self, x: f32, z: f32, r: f32, y0: f32, y1: f32, m: i32, sq: bool) { if sq { self.bx((x-r, x+r), (y0, y1), (z-r, z+r), m) } else { self.solids.push(json!({"t":"c","x":x,"z":z,"r":r,"y0":y0,"y1":y1,"m":m})) } }
    /// a passage or a sunken basin
    fn cut(&mut self, x: (f32, f32), y: (f32, f32), z: (f32, f32), rt: f32, m: i32, ax: i32) { self.cuts.push(json!({"b":[x.0,x.1,y.0,y.1,z.0,z.1],"rt":rt,"m":m,"ax":ax})) }
    fn steps(&mut self, ax: char, a: f32, b: f32, c: (f32, f32), y0: f32, y1: f32, m: i32) { let n = ((y1-y0)/0.5).round() as i32; let st = (b-a)/n as f32; for i in 0..n { let p = a+st*i as f32; let q = (p.min(b), p.max(b)); let y = (y0, y0+0.5*(i+1) as f32); if ax == 'x' { self.bx(q, y, c, m) } else { self.bx(c, y, q, m) } } }
    /// the further down, the more it is worth
    fn worth(y: f32, n: i64, per: f32) -> i64 { (n as f32*(1.0+(-y/per).max(0.0))).round() as i64 }
    /* what lies about is mostly something to use: every second heap of coins is shells and powder instead */
    fn gold(&mut self, x: f32, y: f32, z: f32, n: i64, vein: bool) { if !vein && n < 40 && ((x*7.3+z*3.1+y).abs() as i64)%2 == 0 { return self.item("a", x, y, z, 1, false) } let n = Self::worth(y, n, 80.0); let mut v = json!({"k":"g","p":[x,y,z],"n":n}); if vein { v["vein"] = json!(1) } self.loot.push(v) }
    fn item(&mut self, k: &str, x: f32, y: f32, z: f32, n: i64, vein: bool) { let n = if k == "e" { Self::worth(y, n, 160.0) } else { n }; let mut v = json!({"k":k,"p":[x,y,z],"n":n}); if vein { v["vein"] = json!(1) } self.loot.push(v) }
    fn slide(&mut self, id: &str, kind: &str, pts: Vec<[f32; 3]>, open: Vec<[f32; 6]>, danger: f32) {
        let len: f32 = pts.windows(2).map(|w| ((w[1][0]-w[0][0]).powi(2)+(w[1][1]-w[0][1]).powi(2)+(w[1][2]-w[0][2]).powi(2)).sqrt()).sum(); let mut obs = vec![]; let mut s = 16.0+self.r.r(0.0, 5.0); let mut last = 0.0f32;
        // only where the pipe runs straight, so there is time to see it and steer
        let head = |s: f32| { let mut a = 0.0; for w in pts.windows(2) { let d = [w[1][0]-w[0][0], w[1][1]-w[0][1], w[1][2]-w[0][2]]; let l = (d[0]*d[0]+d[1]*d[1]+d[2]*d[2]).sqrt(); a += l; if a >= s { let h = d[0].hypot(d[2]).max(1e-4); return (d[0]/h, d[2]/h) } } (0.0, 0.0) }; let straight = |s: f32| { let e = head(s+2.0); [15.0f32, 10.0, 5.0].iter().all(|b| { let q = head((s-b).max(0.0)); q.0*e.0+q.1*e.1 > 0.85 }) };
        while s < len-9.0 { if self.r.p(danger) && straight(s) { let side = if last != 0.0 && self.r.p(0.7) { -last } else if self.r.p(0.5) { 1.0 } else { -1.0 }; let k = self.r.f(); if k < 0.42 { obs.push(json!({"s":s,"t":"wall","a":side})); last = side; } else if k < 0.75 && danger > 0.4 { let ph = self.r.r(0.0, 6.28); let v = self.r.r(1.1, 1.9); obs.push(json!({"s":s,"t":"saw","a":0.0,"m":0.85,"v":v,"ph":ph})); } else { obs.push(json!({"s":s,"t":"saw","a":side*0.5,"m":0.0,"v":0.0,"ph":0.0})); last = side; } } s += self.r.r(19.0, 25.0); }
        self.slides.push(json!({"id":id,"kind":kind,"pts":pts,"open":open,"obs":obs}))
    }

    /// doorway through the 2 m of wall between two neighbours
    fn door(&mut self, a: usize, b: usize) -> bool {
        let (ra, rb) = (self.rooms[a].clone(), self.rooms[b].clone()); if ra.c.1 != rb.c.1 { return false }
        let mut opt = vec![]; for i in 0..ra.n.0 { for k in 0..ra.n.1 { let c = (ra.c.0+i, ra.c.1, ra.c.2+k); for d in DIRS { let q = (c.0+d.0, c.1, c.2+d.1); if self.occ.get(&q) == Some(&b) && self.fits(a, b, c, d) { opt.push((c, d)); } } } }
        if opt.is_empty() { return false } let (c, d) = opt[self.r.n(opt.len())]; self.open(a, b, c, d, 0.0); true
    }
    /// the wall a doorway between two rooms goes through, on both sides of the line between their blocks
    fn thick(&self, a: usize, b: usize, d: (i32, i32)) -> P2 { let (ra, rb) = (&self.rooms[a], &self.rooms[b]); let (f, g) = if d.0+d.1 > 0 { (ra, rb) } else { (rb, ra) }; if d.0 != 0 { (f.pad.0, g.pad.0) } else { (f.pad.1, g.pad.1) } }
    /// the line it is on, and the middle of it along the wall
    fn line(c: C, d: (i32, i32)) -> (f32, f32) { if d.0 != 0 { ((if d.0 > 0 { c.0+1 } else { c.0 }) as f32*S, c.2 as f32*S+6.0) } else { ((if d.1 > 0 { c.2+1 } else { c.2 }) as f32*S, c.0 as f32*S+6.0) } }
    /// is nothing planned where this doorway would be?
    fn fits(&self, a: usize, b: usize, c: C, d: (i32, i32)) -> bool { let (pl, pr) = self.thick(a, b, d); let (e, m) = Self::line(c, d); let y = c.1 as f32*S; let (u, v) = ((e-2.9-pl, e+2.9+pr), (m-1.9, m+1.9)); let (x, z) = if d.0 != 0 { (u, v) } else { (v, u) }; !self.keep.iter().any(|k| x.0 < k[1] && x.1 > k[0] && y < k[3] && y+2.3 > k[2] && z.0 < k[5] && z.1 > k[4]) }
    /// what changes the way you can move and fight lies where gold already lay, so it can always be walked to. The axe and a pistol come before anything that bites; every other find is there several times, deeper and deeper
    fn finds(&mut self) {
        let Some(from) = self.spawns.first().map(|s| [0, 1, 2].map(|j| s["p"][j].as_f64().unwrap_or(0.0) as f32)) else { return }; let at = |l: &Value| [0, 1, 2].map(|j| l["p"][j].as_f64().unwrap_or(0.0) as f32);
        let mut free: Vec<(usize, [f32; 3])> = self.loot.iter().enumerate().filter(|(_, l)| (l["k"] == "g" || l["k"] == "a") && l["vein"] != 1).map(|(i, l)| (i, at(l))).collect(); let far = |p: [f32; 3]| ((p[0]-from[0]).powi(2)+(p[1]-from[1]).powi(2)*4.0+(p[2]-from[2]).powi(2)).sqrt();
        free.sort_by(|a, b| far(a.1).total_cmp(&far(b.1))); let total = free.len(); if total == 0 { return } let mut used: Vec<[f32; 3]> = vec![];
        // what, how much, and how far along: a share of all there is, nearest first
        let list: [(&str, i64, f32); 17] = [("j", 4, 0.0), ("w", 0, 0.012), ("j", 0, 0.05), ("j", 0, 0.12), ("w", 1, 0.14), ("j", 1, 0.17), ("j", 4, 0.20), ("j", 2, 0.24), ("j", 1, 0.30), ("j", 0, 0.34), ("j", 2, 0.40), ("j", 3, 0.44), ("w", 3, 0.48), ("j", 1, 0.52), ("j", 3, 0.60), ("j", 2, 0.68), ("j", 3, 0.80)];
        for (k, n, share) in list { let start = (total as f32*share) as usize; if let Some(q) = (start..free.len()).find(|q| used.iter().all(|u| { let p = free[*q].1; (p[0]-u[0]).abs()+(p[1]-u[1]).abs()+(p[2]-u[2]).abs() > 5.0 })) { let (i, p) = free[q]; used.push(p); self.loot[i]["k"] = json!(k); self.loot[i]["n"] = json!(n); } }
    }
    /// cut the doorway. Half of the ordinary ones get a door in it, and doors stay shut until somebody opens them
    fn open(&mut self, a: usize, b: usize, c: C, d: (i32, i32), side: f32) {
        let (ra, rb) = (self.rooms[a].clone(), self.rooms[b].clone()); let y = c.1 as f32*S; let white = |t: &str| t == "pool" || t == "ice"; let tight = side == 0.0 && (ra.th == "tight" || rb.th == "tight") && ra.nf == 1 && rb.nf == 1; let (pl, pr) = self.thick(a, b, d); let slim = pl.max(pr) > 0.0 || ra.pad.0.max(ra.pad.1).max(rb.pad.0).max(rb.pad.1) > 0.0;
        let w = if side != 0.0 { 0.9 } else if slim { self.r.r(1.0, 1.35) } else if tight { self.r.r(0.55, 0.8) } else if white(ra.th) && white(rb.th) && self.r.p(0.35) { self.r.r(2.2, 4.2) } else { self.r.r(1.1, 1.8) }; let top = ((ra.y()+ra.h-y).min(rb.y()+rb.h-y)-0.5).min(if tight { 2.2 } else { self.r.r(2.7, 5.0) }).max(2.0);
        let arch = if self.r.p(0.6) { (w-0.05).min(top-1.7).max(0.0) } else { 0.0 }; let m = match ra.th { "pool" | "ice" => WHITE, "tight" | "library" => PLY, "lava" => ROCK, "castle" => STONE, "sky" => CLOUD, "works" => STEEL, _ => DARK };
        let (e, mid) = Self::line(c, d); let off = side+if tight { self.r.r(-3.0, 3.0) } else { 0.0 }; let mid = mid+off; let along = d.0 != 0; let put = |u: P2, v: P2| if along { (u, v) } else { (v, u) }; // u through the wall, v along it
        { let q = 2.9; let (x, z) = put((e-q-pl, e+q+pr), (mid-w, mid+w)); self.gates.push([x.0, x.1, y+0.1, y+2.3, z.0, z.1]) } // nothing solid is ever put just inside a doorway
        let (x, z) = put((e-1.05-pl, e+1.05+pr), (mid-w, mid+w)); self.cut(x, (y, y+top), z, arch, m, if along { 0 } else { 2 });
        let shut = !tight && w < 1.85 && self.r.p(0.5); let fm = if white(ra.th) { STEEL } else { DARK }; if arch == 0.0 || tight || shut { for s in [e-1.05-pl, e+1.05+pr] { let t = 0.09; for (v, h) in [((mid-w-t, mid-w), (y, y+top+t)), ((mid+w, mid+w+t), (y, y+top+t)), ((mid-w, mid+w), (y+top, y+top+t))] { let (x, z) = put((s-0.05, s+0.05), v); self.dx(x, h, z, fm) } } }
        if shut { let id = format!("d{}", self.doors.len()); let (x, z) = put((e-0.15, e+0.15), (mid-w, mid+w)); self.doors.push(json!({"id":id,"k":1+self.r.n(3),"x":[x.0,x.1],"y":[y,y+top],"z":[z.0,z.1]})); let (x, z) = if along { (e, mid) } else { (mid, e) }; self.uses.push(json!({"id":id,"kind":"door","p":[x,y+1.0,z]})) }
        self.rooms[a].links.push((b, true)); self.rooms[b].links.push((a, true));
    }
    /// a slide out through a free side of `a`, down through empty blocks, into a new room. Returns the new room.
    fn drop(&mut self, a: usize, floors: i32, th: &'static str, n: (i32, i32), kind: &str, special: bool, lvl: i32) -> Option<usize> {
        let ra = self.rooms[a].clone(); if ra.pad != (0.0, 0.0) || ra.nf > 1 || !ra.busy.is_empty() || !ra.land.is_empty() { return None } let mut sides = vec![]; for i in 0..ra.n.0 { for k in 0..ra.n.1 { for d in DIRS { let c = (ra.c.0+i, ra.c.1, ra.c.2+k); if !self.occ.contains_key(&(c.0+d.0, c.1, c.2+d.1)) { sides.push((c, d)) } } } } let arena = th == "arena";
        for _ in 0..70 { if sides.is_empty() { return None } let (c, d) = sides[self.r.n(sides.len())]; let len = floors.max(1)*2+self.r.n(if arena { 2 } else { 2+floors.max(1) as usize }) as i32; // never steeper than a real slide: two blocks along for every floor down
            let mut vr = vitruvian::math::Rng::new(self.r.0); let _ = self.r.f(); let mood = vitruvian::flume::mood(&mut vr); let hand = if vr.chance(0.5) { 1 } else { -1 };
            let mut path = vec![]; let (mut q, mut dir) = ((c.0+d.0, c.2+d.1), d); for s in 0..len { path.push(q); if s+1 < len && s > 0 { match vitruvian::flume::turn(mood, hand, s as usize, &mut vr) { 1 => dir = (dir.1, -dir.0), -1 => dir = (-dir.1, dir.0), _ => {} } } if s+1 < len { q = (q.0+dir.0, q.1+dir.1) } }
            let tf = c.1-floors; let (y0, y1) = (ra.y()+1.0, tf as f32*S+if arena { 9.0 } else { 0.02 }); let (top, end) = (y0-0.45, y1+if arena { 0.6 } else { 0.92 }); let run = vitruvian::flume::course(mood, len as usize, S as f64, (top-end) as f64, &mut vr); let yat = |t: f32| top-run.down(t as f64) as f32;
            let mut cells: Vec<C> = vec![]; let mut ok = true; for (s, p) in path.iter().enumerate() { let (hi, lo) = (yat(s as f32/len as f32)+4.6, yat((s as f32+1.0)/len as f32)-0.6); for f in ((lo+2.0)/S).floor() as i32..=((hi+2.0)/S).floor() as i32 { let k = (p.0, f, p.1); if self.occ.contains_key(&k) || cells.contains(&k) { ok = false } cells.push(k) } } if !ok { continue }
            let e = (q.0+dir.0, q.1+dir.1); let o = (if dir.0 < 0 { e.0-n.0+1 } else if dir.0 > 0 { e.0 } else { e.0-self.r.n(n.0 as usize) as i32 }, if dir.1 < 0 { e.1-n.1+1 } else if dir.1 > 0 { e.1 } else { e.1-self.r.n(n.1 as usize) as i32 }); let nf = if arena { 3 } else { 1 };
            if !self.free((o.0, tf, o.1), n, nf) || cells.iter().any(|k| k.1 >= tf && k.1 < tf+nf && k.0 >= o.0 && k.0 < o.0+n.0 && k.2 >= o.1 && k.2 < o.1+n.1) { continue }
            for k in &cells { self.occ.insert(*k, RES); } let h = self.r.r(6.4, 8.4); let b = self.put(lvl, (o.0, tf, o.1), n, nf, th, if arena { 31.0 } else { h }, special); self.rooms[a].h = self.rooms[a].h.max(6.3);
            let ctr = |p: (i32, i32)| (p.0 as f32*S+6.0, p.1 as f32*S+6.0); let a0 = ctr((c.0, c.2)); let (dx, dz) = (d.0 as f32, d.1 as f32); let e0 = ctr(e); let (ex, ez) = (dir.0 as f32, dir.1 as f32); let along = |t: f32, y: f32| [a0.0+dx*t, y, a0.1+dz*t]; let mut pts = vec![along(2.7, y0), along(4.4, y0-0.03), along(6.6, y0-0.35)];
            let mid: Vec<[f64; 2]> = path.iter().map(|p| { let m = ctr(*p); [m.0 as f64, m.1 as f64] }).collect(); for p in run.line(&mid, [dx as f64, dz as f64], S as f64) { pts.push([p[0] as f32, top-p[1] as f32, p[2] as f32]) } if arena { for (t, h) in [(6.4, 0.35), (4.8, 0.06), (3.3, 0.0)] { pts.push([e0.0-ex*t, y1+h, e0.1-ez*t]) } } else { for (t, h) in vitruvian::flume::PROFILE { pts.push([e0.0+ex*t as f32, y1+h as f32, e0.1+ez*t as f32]) } } if arena { pts.push([e0.0-ex*0.5, y1-0.2, e0.1-ez*0.5]) }
            let bx = |r: &Room| { let (x, z) = (r.x(), r.z()); [x.0, x.1, r.y(), r.y()+r.h, z.0, z.1] }; let open = vec![bx(&self.rooms[a]), bx(&self.rooms[b])]; let id = format!("s{}", self.slides.len()); let dg = [0.0, 0.0, 0.4, 0.7][lvl as usize]; self.slide(&id, kind, pts, open, dg); self.deck((a0.0, a0.1), (dx, dz), ra.y(), if ra.th == "pool" || ra.th == "ice" { WHITE } else { CONC });
            self.rooms[a].links.push((b, false)); self.rooms[a].busy.push((c.0, c.2)); self.rooms[b].busy.push(e); self.rooms[b].land.push((e0.0, e0.1, dir.0, dir.1)); return Some(b) }
        None
    }
    /// where a slide begins: two steps up to a deck with nothing to hold on to, a gantry with a lamp, and the pipes that feed the water
    fn deck(&mut self, a: (f32, f32), d: (f32, f32), y: f32, m: i32) { let n = (-d.1, d.0); let put = |t0: f32, t1: f32, s0: f32, s1: f32| { let x = (a.0+d.0*t0+n.0*s0, a.0+d.0*t1+n.0*s1); let z = (a.1+d.1*t0+n.1*s0, a.1+d.1*t1+n.1*s1); ((x.0.min(x.1), x.0.max(x.1)), (z.0.min(z.1), z.0.max(z.1))) };
        let (x, z) = put(1.1, 5.0, -2.15, 2.15); self.bx(x, (y-0.5, y+1.0), z, m); let (x, z) = put(0.5, 1.1, -1.6, 1.6); self.bx(x, (y-0.5, y+0.5), z, m);
        for s in [-1.0f32, 1.0] {
            let (x, z) = put(2.55, 2.70, s*2.2, s*2.35); self.dx(x, (y+1.0, y+4.35), z, STEEL); let (x, z) = put(4.72, 4.95, s*1.5, s*1.72); self.dx(x, (y+3.6, y+6.0), z, STEEL); let (x, z) = put(3.6, 4.95, s*1.5, s*1.72); self.dx(x, (y+3.4, y+3.62), z, STEEL); }
        let (x, z) = put(2.5, 2.75, -2.4, 2.4); self.dx(x, (y+4.35, y+4.62), z, STEEL); self.panels.push(json!([a.0+d.0*2.0,y+4.6,a.1+d.1*2.0,0.5,0.5,1.2,1])); }
    fn theme(&mut self, l: i32, near: &'static str) -> &'static str { if near != "arena" && near != "hall" && self.r.p(0.8) { return near } if self.r.p([0.0, 0.34, 0.74, 0.6][l.clamp(0, 3) as usize]) { return self.pick(l) } let f = self.r.f(); let mut q = f; let list: &[(f32, &'static str)] = match l { 1 => &[(0.46, "pool"), (0.17, "dark"), (0.10, "ice"), (0.10, "library"), (0.09, "castle"), (0.08, "sky")], 2 => &[(0.17, "pool"), (0.14, "dark"), (0.10, "ice"), (0.11, "tight"), (0.17, "library"), (0.15, "castle"), (0.10, "works"), (0.06, "sky")], _ => &[(0.08, "pool"), (0.16, "dark"), (0.11, "ice"), (0.13, "lava"), (0.09, "library"), (0.20, "castle"), (0.19, "works"), (0.04, "sky")] }; let mut th = "dark"; for (p, t) in list { if q < *p { th = t; break } q -= p } self.real(th, l) }
    /// the old names were rooms of one shape each. What they stood for is a family of Vitruvian's, and it draws the room; ice to slip on, lava and crawl spaces stay the dungeon's own
    fn real(&mut self, th: &'static str, l: i32) -> &'static str { let own = self.r.p(match th { "lava" => 1.0, "tight" => 0.6, "ice" => 0.45, _ => 0.08 }); if own { return th } let f: &[usize] = match th { "pool" => &[0], "library" => &[11], "castle" => &[9, 12], "works" => &[10, 5], "sky" => &[12, 13], "ice" => &[0, 6], "tight" => &[3, 6, 2], _ => return self.pick(l.max(1)) }; let f = f[self.r.n(f.len())]; let all: Vec<&'static str> = vitruvian::insides::INSIDES.iter().filter(|i| i.family == f && programme::is(i.id)).map(|i| i.id).collect(); all[self.r.n(all.len())] }
    /// keep adding rooms next to rooms (sometimes down a slide or a well) until the level is full
    fn grow(&mut self, l: i32, seeds: Vec<usize>, count: usize, low: i32) -> Vec<usize> {
        let mut all = seeds; let start = self.rooms.len(); let mut tries = 0;
        while self.rooms.len()-start < count && tries < count*60 { tries += 1; let a = if self.r.p(0.62) { all[all.len()-1-self.r.n(all.len().min(9))] } else { all[self.r.n(all.len())] }; if self.rooms[a].special && self.rooms[a].links.len() > 2 { continue }
            let ra = self.rooms[a].clone(); let th = self.theme(l, ra.th);
            if self.huge[l as usize] < [0, 7, 15, 30, 0][l as usize] && th != "tight" && self.r.p(0.09) { let b = if th != "lava" && self.r.p(0.35) { self.vast(a, l, th) } else { let room = ra.c.1-low; let down = room > 0 && self.r.p(0.7); let nf = 2+self.r.n(3) as i32; let nf = if down { nf.min(room+1) } else { nf }; let w = self.deep(a, l, th, nf, down); if let Some(w) = w { for k in 1..nf { if down && k == nf-1 { continue } if self.r.p(if k == nf-1 { 1.0 } else { 0.6 }) { if let Some(b) = self.branch(w, k, l) { all.push(b) } } } } w }; if let Some(b) = b { self.huge[l as usize] += 1; all.push(b); continue } }
            if ra.c.1 > low && self.r.p(0.13) { let deep = 1+self.r.n(2) as i32; let n = self.size(th); let k = if th == "ice" { "ice" } else { "water" }; if let Some(b) = self.drop(a, deep.min(ra.c.1-low), th, n.0, k, false, l) { all.push(b) } continue }
            if let Some(b) = self.next(a, l, th) { all.push(b) } }
        for a in start..self.rooms.len() { for b in a+1..self.rooms.len() { if self.rooms[a].c.1 == self.rooms[b].c.1 && !matches!(self.rooms[b].th, "stair" | "vault") && !self.rooms[a].links.iter().any(|x| x.0 == b) && self.r.p(0.13) { self.door(a, b); } } } all
    }
    /// how many blocks, and whether it is a corridor
    fn size(&mut self, th: &str) -> ((i32, i32), bool) { if programme::is(th) && self.r.p(0.68) { return ([(2, 2), (3, 2), (2, 3), (3, 3), (4, 2), (2, 4), (4, 3)][self.r.n(7)], false) } let n = match self.r.n(10) { 0..=4 => (1, 1), 5 => (2, 1), 6 => (1, 2), 7 | 8 => (2, 2), _ => if th == "tight" { (1, 1) } else { [(3, 2), (2, 3)][self.r.n(2)] } }; let hallway = self.r.p(if th == "tight" { 0.72 } else { 0.24 }); if hallway { let l = 2+self.r.n(3) as i32; (if self.r.p(0.5) { (l, 1) } else { (1, l) }, true) } else { (n, false) } }
    /// one more room beside `a`
    fn next(&mut self, a: usize, l: i32, th: &'static str) -> Option<usize> { let ra = self.rooms[a].clone(); if matches!(ra.th, "vault" | "stair" | "hall") { return None } let (n, hallway) = self.size(th);
        let i = self.r.n(ra.n.0 as usize) as i32; let k = self.r.n(ra.n.1 as usize) as i32; let d = DIRS[self.r.n(4)]; let e = if d.0 > 0 { (ra.c.0+ra.n.0, ra.c.2+k) } else if d.0 < 0 { (ra.c.0-1, ra.c.2+k) } else if d.1 > 0 { (ra.c.0+i, ra.c.2+ra.n.1) } else { (ra.c.0+i, ra.c.2-1) };
        let o = (if d.0 < 0 { e.0-n.0+1 } else if d.0 > 0 { e.0 } else { e.0-self.r.n(n.0 as usize) as i32 }, ra.c.1, if d.1 < 0 { e.1-n.1+1 } else if d.1 > 0 { e.1 } else { e.1-self.r.n(n.1 as usize) as i32 }); if !self.free(o, n, 1) { return None }
        let big = n.0*n.1 > 1; let h = if th == "tight" { self.r.r(2.4, 3.4) } else if big { self.r.r(5.5, 9.5) } else { self.r.r(3.4, 8.0) }; let tall = !hallway && big && self.r.p(0.36) && self.free((o.0, o.1+1, o.2), n, 1); let own = if hallway { None } else { programme::high(th, (n.0 as f32*S-2.0, n.1 as f32*S-2.0), if tall { 20.5 } else { 9.5 }, self.r.0) }; let _ = self.r.f(); let h = if let Some(q) = own { if tall { q.max(12.5) } else { q } } else if hallway { self.r.r(3.0, 7.0) } else if tall { self.r.r(13.0, 19.0) } else { h }; let b = self.put(l, o, n, if tall { 2 } else { 1 }, th, h, false); if n == (1, 1) && !hallway && self.r.p(0.14) { let (p, q) = (self.r.r(2.9, 3.8), self.r.r(2.9, 3.8)); self.rooms[b].pad = (p, q); self.rooms[b].h = self.r.r(2.3, 3.0); } if hallway { let p = self.r.r(2.4, 3.9); self.rooms[b].pad = if n.0 > 1 { (0.0, p) } else { (p, 0.0) }; } if self.door(a, b) { Some(b) } else { self.unput(b); None } }
    /// a room of up to sixty metres, three floors high
    fn vast(&mut self, a: usize, l: i32, th: &'static str) -> Option<usize> { let ra = self.rooms[a].clone(); if ra.special && ra.links.len() > 2 { return None } for _ in 0..12 { let n = [(4, 3), (3, 4), (5, 3), (3, 5), (4, 4), (3, 3)][self.r.n(6)]; let (i, k) = (self.r.n(ra.n.0 as usize) as i32, self.r.n(ra.n.1 as usize) as i32); let d = DIRS[self.r.n(4)]; let e = if d.0 > 0 { (ra.c.0+ra.n.0, ra.c.2+k) } else if d.0 < 0 { (ra.c.0-1, ra.c.2+k) } else if d.1 > 0 { (ra.c.0+i, ra.c.2+ra.n.1) } else { (ra.c.0+i, ra.c.2-1) };
        let o = (if d.0 < 0 { e.0-n.0+1 } else if d.0 > 0 { e.0 } else { e.0-self.r.n(n.0 as usize) as i32 }, ra.c.1, if d.1 < 0 { e.1-n.1+1 } else if d.1 > 0 { e.1 } else { e.1-self.r.n(n.1 as usize) as i32 }); let nf = if self.free(o, n, 3) { 3 } else if self.free(o, n, 2) { 2 } else { continue }; let h = if nf == 3 { self.r.r(27.0, 33.0) } else { self.r.r(17.0, 21.0) }; let b = self.put(l, o, n, nf, th, h, false); if self.door(a, b) { return Some(b) } self.unput(b); } None }
    fn far(&self, from: usize, l: i32) -> Vec<usize> { let mut d = vec![usize::MAX; self.rooms.len()]; d[from] = 0; let mut q = VecDeque::from([from]); let mut o = vec![]; while let Some(a) = q.pop_front() { o.push(a); for (b, _) in &self.rooms[a].links { if d[*b] == usize::MAX && self.rooms[*b].l == l { d[*b] = d[a]+1; q.push_back(*b) } } } o.reverse(); o }

    /// give an ordinary room its walls, water, light and contents
    fn furnish(&mut self, id: usize) {
        let r = self.rooms[id].clone(); if r.th == "stair" { if let Some(t) = self.towers.iter().find(|t| t.id == id).cloned() { self.tower(&t) } return } if r.th == "arena" { if let Some(h) = self.halls.iter().find(|h| h.id == id).cloned() { self.arena(&h) } return } if r.special && r.th == "hall" { return } let (x, z, y) = (r.x(), r.z(), r.y()); let (w, d) = (x.1-x.0, z.1-z.0); let (cx, cz) = r.mid(); let big = w*d > 150.0; let h = r.h; let sq = self.r.p(0.6);
        let (m, rt) = match r.th { "pool" => ([WHITE, WHITE, WHITE], if self.r.p(0.25) { (h-2.6).min(3.5) } else { 0.0 }), "ice" => ([ICE, if self.r.p(0.6) { WHITE } else { ICE }, WHITE], if self.r.p(0.3) { 2.0 } else { 0.0 }), "tight" => ([CONC, if self.r.p(0.5) { PLY } else { INSUL }, PLY], 0.0), "lava" => ([ROCK, ROCK, ROCK], (h-2.4).min(4.0)), "library" => ([PLY, PLY, if self.r.p(0.5) { PLY } else { DARK }], 0.0), "castle" => ([STONE, STONE, if self.r.p(0.5) { PLY } else { STONE }], if self.r.p(0.4) { (h-2.6).min(3.5) } else { 0.0 }), "sky" => ([CLOUD, SKY, SKY], (h-2.4).min(3.0)), "works" => ([WORKS, WORKS, STEEL], 0.0), t if programme::is(t) => (programme::stuff(t), 0.0), _ => ([DARK, if self.r.p(0.5) { DARK } else { POOL }, DARK], if self.r.p(0.4) { (h-2.6).min(3.5) } else { 0.0 }) };
        if let Some(w) = self.wells.iter().find(|w| w.id == id).cloned() { self.near = self.gates.iter().filter(|g| x.0 < g[1] && x.1 > g[0] && y < g[3] && y+h > g[2] && z.0 < g[5] && z.1 > g[4]).copied().collect(); self.well(&r, &w, m); let e = 1.6; self.treasure(&r, &[(x.0+e, z.0+e), (x.1-e, z.1-e), (x.0+e, z.1-e), (x.1-e, z.0+e)]); if r.l > 1 { for _ in 0..1+self.r.n(3) { let k = ["c", "s", "s", "b"][self.r.n(4)]; let q = if self.r.p(0.5) { (x.0+e, z.1-e) } else { (x.1-e, z.0+e) }; self.mobs.push(json!({"k":k,"p":[q.0,y+0.05,q.1]})) } } self.dark.push(json!([x.0+e,y+0.05,z.1-e])); return }
        self.o_rooms.push(json!({"b":[x.0,x.1,y,y+h,z.0,z.1],"rt":rt,"m":m,"l":r.l,"th":r.th})); let calm = r.special || !r.busy.is_empty(); let slim = w.min(d) < 6.5; let vast = r.nf >= 2 && r.n.0*r.n.1 >= 9; let tiny = r.pad.0 > 0.0 && r.pad.1 > 0.0; let new = matches!(r.th, "library" | "castle" | "sky" | "works") || programme::is(r.th); let place = programme::is(r.th); let ours = place && !r.special;
        self.near = self.gates.iter().filter(|g| x.0 < g[1] && x.1 > g[0] && y < g[3] && y+h > g[2] && z.0 < g[5] && z.1 > g[4]).copied().collect(); let mut wet = false; let mut isl: Vec<(f32, f32)> = vec![]; // where things may stand
        match r.th {
            _ if tiny => { if self.r.p(0.3) { self.gold(cx, y, cz, 6, false) } else if self.r.p(0.3) { self.sx_chair(cx, y, cz) } }
            _ if ours => { let (v, at) = self.programme(&r, r.th); wet = v; isl = at }
            "pool" | "dark" if !calm && !slim && !vast && r.land.is_empty() && self.r.p(0.85) => { let t = if r.th == "pool" { ["pool-terraces", "pool-rings", "pool-hall", "pool-terraces", "bath-house", "inner-court"][self.r.n(6)] } else { self.pick(r.l.max(2)) }; let (v, at) = self.programme(&r, t); wet = v; isl = at }
            _ if (vast || new) && !calm => { wet = self.place(&r, m, vast); if vast { for (a, b) in [(x.0+2.5, z.0+2.5), (x.1-2.5, z.1-2.5), (x.0+2.5, z.1-2.5), (x.1-2.5, z.0+2.5)] { isl.push((a, b)) } } }
            "pool" | "dark" | "ice" if !r.land.is_empty() => { wet = true; }
            "pool" | "dark" | "ice" | "lava" if !calm && (r.th != "lava" || slim) && self.r.p(if slim { 0.85 } else { 0.92 }) => { wet = if self.r.p(0.62) { self.odd(&r, m, slim, big) } else { self.strange(&r, m, slim, big) }; if r.th == "lava" { self.points.push(json!([cx,y+h*0.6,cz,w.max(d)*0.7,1.3,2])) } }
            "pool" | "dark" | "ice" => { let k = if slim { 0.5 } else { self.r.f() };
                if k < 0.42 && !calm { // sunken basin with a ledge to climb out on
                    let e = 2.2; let (a, b, c, g) = (x.0+e, x.1-e, z.0+e, z.1-e); self.cut((a, b), (y-0.5, y+0.6), (c, g), 0.0, m[0], 1); self.cut((a+0.8, b-0.8), (y-1.0, y+0.6), (c+0.8, g-0.8), 0.0, m[0], 1); let kd = 0; self.water.push(json!({"b":[a,b,c,g],"y":y-0.14,"k":kd})); wet = true; }
                else if k < 0.62 && !r.special { self.water.push(json!({"b":[x.0,x.1,z.0,z.1],"y":y+0.3,"k":0})); wet = true }
                if big { let (nx, nz) = ((w/6.0).round() as i32, (d/6.0).round() as i32); let rad = self.r.r(0.4, 0.7); if !calm && self.r.p(0.8) { for i in 1..nx { for j in 1..nz { let (px, pz) = (x.0+w*i as f32/nx as f32, z.0+d*j as f32/nz as f32); self.col(px, pz, rad, y-1.5, y+h, m[1], sq); } } } else if h > 5.5 && !calm { let s = self.r.r(1.5, 3.0); let y1 = ((s*2.0).round()/2.0).max(1.0); if !wet { let e = x.0+2.4+w*0.3; self.bx((x.0+2.4, e), (y, y+y1), (z.0+2.4, z.1-2.4), m[0]); self.steps('x', e+y1*2.0, e, (cz-1.6, cz+1.6), y, y+y1, m[0]); } } }
                else if !calm && self.r.p(0.3) { let q = self.r.r(1.0, 2.0); let t = self.r.r(0.5, 1.2); self.bx((cx-q, cx+q), (y-1.5, y+t), (cz-q, cz+q), m[0]); } }
            "tight" if !calm && slim => { self.squeeze(&r) }
            "tight" if !calm => { let n = 2+self.r.n(2); for i in 0..n { let f = x.0+w*(i as f32+1.0)/(n as f32+1.0); if self.near.iter().any(|g| f-0.2 < g[1] && f+0.2 > g[0]) { continue } let g = self.r.r(z.0+1.2, z.1-1.2); let q = self.r.r(0.42, 0.6); let mm = [PLY, CONC, INSUL, STEEL][self.r.n(4)]; self.bx((f-0.15, f+0.15), (y, y+h), (z.0, g-q), mm); self.bx((f-0.15, f+0.15), (y, y+h), (g+q, z.1), mm); if self.r.p(0.4) { self.bx((f-0.15, f+0.15), (y+1.05, y+h), (g-q, g+q), mm) } } }
            "lava" => { if calm { self.points.push(json!([cx,y+h*0.6,cz,w.max(d)*0.7,1.2,2])) } else { let a = self.r.p(0.5) || w > d; let k = self.r.r(1.5, 2.6); let (p, q) = if a { ((cx-k, cx+k), z) } else { (x, (cz-k, cz+k)) }; if big { self.cut(p, (y-0.6, y+0.4), q, 0.0, ROCK, 1); self.water.push(json!({"b":[p.0,p.1,q.0,q.1],"y":y-0.12,"k":1})); let g = 1.3; if a { let bz = self.r.r(z.0+2.5, z.1-2.5); self.bx((cx-k-0.6, cx+k+0.6), (y-0.6, y+0.25), (bz-g, bz+g), ROCK); self.bx((cx-k-0.6, cx+k+0.6), (y-0.6, y+0.25), (cz-g, cz+g), ROCK); } else { let bx = self.r.r(x.0+2.5, x.1-2.5); self.bx((bx-g, bx+g), (y-0.6, y+0.25), (cz-k-0.6, cz+k+0.6), ROCK); self.bx((cx-g, cx+g), (y-0.6, y+0.25), (cz-k-0.6, cz+k+0.6), ROCK); } self.points.push(json!([cx,y+1.4,cz,(w.max(d))*0.8,1.5,2])); isl.push((x.0+1.6, z.0+1.6)); isl.push((x.1-1.6, z.1-1.6)); } else { self.points.push(json!([x.0+1.0,y+2.8,cz,10.0,1.1,0])) } } }
            _ => {} }
        for l in r.land.clone() { let (lx, lz, dx, dz) = l; let free = if dx > 0 { x.1-lx } else if dx < 0 { lx-x.0 } else if dz > 0 { z.1-lz } else { lz-z.0 }; let q = vitruvian::flume::landing([lx as f64, lz as f64], [dx as f64, dz as f64], free as f64, 2.0, self.r.0); let _ = self.r.f(); for c in &q.cuts { let c = c.map(|v| v as f32); self.cut((c[0], c[1]), (y+c[2], y+c[3]), (c[4], c[5]), 0.0, m[0], 1) } for p in &q.parts { self.part(p, (0.0, y, 0.0), r.th) } for p in &q.lamps { self.points.push(json!([p.at[0] as f32,y+p.at[1] as f32,p.at[2] as f32,p.half[0],p.power,p.tint,1])) } let w = q.water; self.water.push(json!({"b":[w[0],w[1],w[2],w[3]],"y":y+w[4] as f32,"k":0})); }
        // light: calm even panels in the white rooms, almost nothing in the dark ones
        let lit = match r.th { "pool" => 0.93, "ice" => 0.85, "tight" => 0.5, "dark" => 0.28, "sky" => 1.0, "library" => 0.22, "works" => 0.6, "castle" => 0.06, _ => 0.0 }; let lit = if tiny && r.th != "sky" { 0.45 } else { lit };
        if ours {} else if vast { if matches!(r.th, "sky" | "pool" | "ice") { let (nx, nz) = (((w/10.0) as i32).max(2), ((d/10.0) as i32).max(2)); for i in 0..nx { for j in 0..nz { if self.r.p(0.12) { continue } let q = (x.0+w*(i as f32+0.5)/nx as f32, z.0+d*(j as f32+0.5)/nz as f32); let b = if r.th == "sky" { 5.5 } else { 4.2 }; self.panels.push(json!([q.0,y+h,q.1,2.4,2.4,b,if r.th == "ice" { 1 } else { 4 }])) } } } else { // enough to see how big it is, never enough to see everything
                let (k, c) = match r.th { "library" => (2.6, 0), "castle" => (1.5, 0), "works" => (2.4, 1), _ => (1.0, 1) }; for (a, b) in [(-0.3f32, -0.3f32), (0.3, 0.3), (-0.3, 0.3), (0.3, -0.3)] { self.points.push(json!([half(cx+a*w)+0.25,y+h*0.72,half(cz+b*d)+0.25,w.max(d)*0.85,k*if a == b { 1.0 } else { 0.55 },if a == b { c } else { 1 }])) } } } else if self.r.p(lit) || (r.special && r.th != "lava") { let step = if big { 6.0 } else { 5.0 }; let (nx, nz) = (((w/step).round() as i32).max(1), ((d/step).round() as i32).max(1)); let bright = if r.th == "works" { 0.6 } else if r.th == "dark" { 0.35 } else if r.th == "library" || r.th == "castle" { 0.4 } else if r.th == "sky" { self.r.r(1.1, 1.4) } else if r.th == "tight" { 0.55 } else { self.r.r(0.8, 1.15) }; let dead = if self.r.p(0.35) && !r.special { 0.4 } else { 0.0 }; let ci = if r.th == "ice" { 1 } else if r.th == "tight" || r.th == "library" || r.th == "castle" { 0 } else { 4 };
            for i in 0..nx { for j in 0..nz { if self.r.p(dead) && nx*nz > 1 { continue } self.panels.push({ let q = (x.0+w*(i as f32+0.5)/nx as f32, z.0+d*(j as f32+0.5)/nz as f32, if big { 1.5f32 } else { 1.2 }, if self.r.p(0.5) || !big { 1.2f32 } else { 0.35 }); json!([q.0,y+h,q.1,q.2,q.3,bright,ci]) }) } } }
        else if r.th == "dark" || r.th == "works" || calm && new { for i in 0..if big { 2 } else { 1 } { let v = (self.r.r(x.0+1.5, x.1-1.5), y+self.r.r(1.6, 3.2), self.r.r(z.0+1.0, z.1-1.0), self.r.r(9.0, 14.0)); let c = if i == 1 || self.r.p(0.5) { 1 } else { 0 }; self.points.push(json!([v.0,v.1,v.2,v.3,1.15,c])) } }
        if isl.is_empty() { for (a, b) in [(x.0+1.1, z.0+1.1), (x.1-1.1, z.1-1.1), (x.0+1.1, z.1-1.1), (x.1-1.1, z.0+1.1)] { isl.push((a, b)) } } if r.special { return }
        if !tiny && !vast && !new { self.fit(&r, rt, wet, big) }
        // things to find and things that find you. Level I stays empty until somebody pulls the lever
        let deep = r.l as f32; self.treasure(&r, &isl); if !tiny && !vast && self.r.p(0.10+0.05*deep) { let q = isl[self.r.n(isl.len())]; self.chest(q.0, y, q.1, r.mid(), r.l) }
        if r.l > 1 { let n = (w*d/130.0).ceil() as usize; let p = match r.th { "dark" => 0.55, "castle" => 0.42, "works" => 0.42, "lava" => 0.45, t if programme::is(t) => 0.2, "tight" => 0.35, "library" => 0.22, "ice" => 0.18, "sky" => 0.0, _ => 0.10 }; let n = n.min(9); for _ in 0..n { if self.r.p(p) { let k = if big && self.r.p(0.12*(deep-1.0)) { "b" } else if self.r.p(0.32) && h > 3.6 { "s" } else { "c" }; let q = isl[self.r.n(isl.len())]; self.mobs.push(json!({"k":k,"p":[q.0,y+0.05,q.1]})) } } } self.dark.push(json!([isl[0].0,y+0.05,isl[0].1]));
    }
    fn sx_chair(&mut self, x: f32, y: f32, z: f32) { let q = |a: f32, b: f32, o: f32| (o+a, o+b); self.dx(q(-0.22, 0.22, x), (y+0.42, y+0.47), q(-0.22, 0.22, z), PLY); self.dx(q(-0.22, 0.22, x), (y+0.47, y+0.95), q(0.18, 0.22, z), PLY); for (i, j) in [(-0.22f32, -0.22f32), (0.18, -0.22), (-0.22, 0.18), (0.18, 0.18)] { self.dx((x+i, x+i+0.04), (y, y+0.42), (z+j, z+j+0.04), PLY) } } // one chair, facing the wall
    /// rooms that make you stop. Returns whether there is water in it
    fn strange(&mut self, r: &Room, m: [i32; 3], slim: bool, big: bool) -> bool { let (x, z, y, h) = (r.x(), r.z(), r.y(), r.h); let (w, d) = (x.1-x.0, z.1-z.0); let (cx, cz) = r.mid(); let long_x = w >= d; let (len, lat) = if long_x { (w, d) } else { (d, w) }; let (l0, c0) = if long_x { (x.0, cz) } else { (z.0, cx) }; let ax = if long_x { 0.0 } else { 2.0 }; let wall = m[1]; let hot = r.th == "lava";
        let at = |a: (f32, f32), b: (f32, f32)| if long_x { (a, b) } else { (b, a) }; // (along, across) -> (x, z)
        let flood = |g: &mut Gen, lvl: f32| { if !hot { g.water.push(json!({"b":[x.0,x.1,z.0,z.1],"y":y+lvl,"k":0})) } !hot };
        if slim { let k = self.r.n(7); let mut t = self.r.r(1.4, 2.6); return match k {
            0 | 1 => { let st = self.r.r(2.2, 3.6); let hw = (lat*0.5-0.55).min(1.25); while t < len-1.0 { let (a, b) = at((l0+t, l0+t+0.42), (c0-lat*0.5, c0+lat*0.5)); self.ms(1, a, (y, y+h), b, &[ax, c0, hw, y+h.min(3.4)-0.25, hw], wall); t += st } if k == 1 { flood(self, 0.3) } else { false } }
            2 => { let mut s = 1.0; while t < len-1.6 { let (a, b) = at((l0+t, l0+t+0.3), if s > 0.0 { (c0-0.25, c0+lat*0.5) } else { (c0-lat*0.5, c0+0.25) }); self.ms(0, a, (y, y+h), b, &[], wall); s = -s; t += 2.5 } false }
            3 => { while t < len-1.5 { for s in [-1.0f32, 1.0] { let (a, b) = at((l0+t, l0+t+0.5), (c0+s*(lat*0.5-0.28)-0.28, c0+s*(lat*0.5-0.28)+0.28)); self.ms(2, a, (y, y+h), b, &[], wall) } t += 2.0 } flood(self, 0.25) }
            4 => { let n = (len/6.0) as i32; for i in 0..n { let e = l0+3.0+i as f32*6.0; let q = self.r.r(0.5, 1.0); let q = (q*2.0f32).round()*0.5; for (o, u) in [(-1.2f32, 1.0f32), (1.2, -1.0)] { let (a, b) = at(if u > 0.0 { (e+o-0.8, e+o+0.4) } else { (e+o-0.4, e+o+0.8) }, (c0-lat*0.5, c0+lat*0.5)); self.ms(5, a, (y, y+q), b, &[ax, u], m[0]) } let (a, b) = at((e-0.8, e+0.8), (c0-lat*0.5, c0+lat*0.5)); self.ms(0, a, (y, y+q), b, &[], m[0]) } false }
            5 => { while t < len-1.2 { let (a, b) = at((l0+t, l0+t+1.1), (c0-lat*0.5, c0+lat*0.5)); let q = self.r.r(0.3, (h-2.3).max(0.4)); self.ms(0, a, (y+h-q, y+h), b, &[], wall); t += self.r.r(2.0, 3.4) } false }
            _ => { while t < len-1.8 { for s in [-1.0f32, 1.0] { let e = c0+s*lat*0.5; let (a, b) = at((l0+t, l0+t+1.3), (e.min(e+s*0.75), e.max(e+s*0.75))); self.cut(a, (y+0.4, y+2.5), b, 0.62, wall, if long_x { 2 } else { 0 }) } t += 2.1 } self.r.p(0.4) && flood(self, 0.28) } } }
        let k = if big { self.r.n(23) } else { let k = self.r.n(17); if k > 12 { k+4 } else { k } }; match k {
            0 => { let n = (len/3.0) as i32; let hw = (lat*0.5-1.4).min(2.4); for i in 0..n { let t = l0+1.6+i as f32*(len-3.2)/(n-1).max(1) as f32; let (a, b) = at((t-0.27, t+0.27), (c0-lat*0.5, c0+lat*0.5)); self.ms(1, a, (y, y+h), b, &[ax, c0, hw, y+(h-0.5).min(5.2), hw], wall) } flood(self, 0.32) } // arch behind arch behind arch
            1 => { let g = self.r.r(2.5, 3.1); let q = self.r.r(0.26, 0.42); let (nx, nz) = ((w/g) as i32, (d/g) as i32); for i in 0..nx { for j in 0..nz { let (px, pz) = (x.0+w*(i as f32+0.5)/nx as f32, z.0+d*(j as f32+0.5)/nz as f32); self.ms(2, (px-q, px+q), (y-1.2, y+h), (pz-q, pz+q), &[], wall) } } self.r.p(0.6) && flood(self, 0.35) } // a forest of pillars
            2 => { let q = (w.min(d)*0.30).min(h*0.8); let up = self.r.r(-0.35, 0.45)*q; self.ms(3, (cx-q, cx+q), (y+up-q+0.4, y+up+q+0.4), (cz-q, cz+q), &[], wall); flood(self, 0.3) } // the egg
            3 => { let mut e = 1.5; for i in 1..=4 { if w-2.0*e < 2.0 || d-2.0*e < 2.0 { break } self.cut((x.0+e, x.1-e), (y-0.5*i as f32, y+0.6), (z.0+e, z.1-e), 0.0, m[0], 1); e += if big { 1.3 } else { 0.8 } } if hot { return false } let e = 1.5; self.water.push(json!({"b":[x.0+e,x.1-e,z.0+e,z.1-e],"y":y-0.65,"k":0})); true } // steps going down into the water on every side
            4 => { let g = 3.3; let (nx, nz) = ((w/g) as i32, (d/g) as i32); let q = if h > 4.5 { 2.3 } else { h }; for i in 1..nx { for j in 0..nz { if self.r.p(0.55) { let px = x.0+w*i as f32/nx as f32; let a = z.0+d*j as f32/nz as f32; self.ms(0, (px-0.14, px+0.14), (y, y+q), (a, a+d/nz as f32), &[], wall) } } } for i in 0..nx { for j in 1..nz { if self.r.p(0.4) { let pz = z.0+d*j as f32/nz as f32; let a = x.0+w*i as f32/nx as f32; self.ms(0, (a+0.9, a+w/nx as f32), (y, y+q), (pz-0.14, pz+0.14), &[], wall) } } } false } // half a maze
            5 => { let q = 2.5; let e = c0+lat*0.5; let (a, b) = at((l0, l0+len), (e-lat*0.32, e)); if h < 5.0 { return flood(self, 0.3) } self.ms(0, a, (y, y+q), b, &[], m[0]); let (a, b) = at((l0+len*0.25, l0+len*0.25+6.0), (e-lat*0.32-1.7, e-lat*0.32)); self.ms(5, a, (y, y+q), b, &[ax, 1.0], m[0]); let (a, b) = at((l0+len*0.25+6.0, l0+len*0.25+7.4), (e-lat*0.32-1.7, e-lat*0.32)); self.ms(0, a, (y, y+q), b, &[], m[0]); let (a, b) = at((l0, l0+len*0.25+6.0), (e-lat*0.32, e-lat*0.32+0.05)); let _ = (a, b); let (a, b) = at((l0+len*0.8, l0), (e-lat*0.16, 0.0)); self.item("e", a.0, y+q, b.0, 4, true); false } // a gallery with a ramp
            6 => { let n = (len/3.4) as i32; let q = self.r.r(0.6, 1.0); for i in 0..n { let t = l0+2.2+i as f32*3.4; let (a, b) = at((t-q, t+q), (c0-lat*0.5+1.6, c0+lat*0.5-1.6)); self.ms(4, a, (y-q*0.3, y+q*1.7), b, &[2.0-ax], wall) } flood(self, 0.3) } // drums lying in the water
            7 => { return self.odd(r, m, slim, big) }
            8 => { let q = (w.min(d)*0.30).min(3.4); let g = if self.r.p(0.5) { 1.0 } else { -1.0 }; self.ms(6, (cx-q, cx+q), (y, y+h), (cz-q, cz+q), &[0.35, if long_x { g } else { 0.0 }, if long_x { 0.0 } else { g }, 0.75, y+2.4], wall); self.points.push(json!([cx,y+2.2,cz,8.0,1.3,if self.r.p(0.5) { 0 } else { 1 }])); let n = 4+self.r.n(8) as i64; self.gold(cx, y, cz, n, false); self.r.p(0.4) && flood(self, 0.25) } // a round room inside the room, something lit in it
            9 => { let g = 2.2; let (nx, nz) = ((w/g) as i32, (d/g) as i32); for i in 0..nx { for j in 0..nz { if self.r.p(0.42) { let q = (self.r.r(0.5, (h-1.6).clamp(0.6, 3.6))*2.0).round()*0.5; let (px, pz) = (x.0+w*(i as f32+0.5)/nx as f32, z.0+d*(j as f32+0.5)/nz as f32); let e = self.r.r(0.45, 0.85); self.ms(0, (px-e, px+e), (y-1.0, y+q), (pz-e, pz+e), &[], wall) } } } flood(self, 0.35) } // blocks of every height
            10 => { let mut s = 1.0; let mut t = 2.0; while t < len-1.8 { let (a, b) = at((l0+t, l0+t+0.3), if s > 0.0 { (c0-lat*0.5+2.0, c0+lat*0.5) } else { (c0-lat*0.5, c0+lat*0.5-2.0) }); self.ms(0, a, (y, y+h), b, &[], wall); s = -s; t += 2.6 } self.r.p(0.3) && flood(self, 0.25) } // walls that make you zigzag
            11 => { let g = 2.7; let (nx, nz) = ((w/g) as i32, (d/g) as i32); for i in 0..nx { for j in 0..nz { let (px, pz) = (x.0+w*(i as f32+0.5)/nx as f32, z.0+d*(j as f32+0.5)/nz as f32); let q = self.r.r(0.2, (h-2.2).max(0.3)); let e = 0.95; let k = if self.r.p(0.5) { 0 } else { 2 }; self.ms(k, (px-e, px+e), (y+h-q, y+h), (pz-e, pz+e), &[], wall) } } flood(self, 0.3) } // the ceiling comes down in lumps
            12 => { for s in [-1.0f32, 1.0] { let n = (len/2.4) as i32; for i in 0..n { let t = l0+1.2+i as f32*(len-2.4)/(n-1).max(1) as f32; let e = c0+s*lat*0.5; let (a, b) = at((t-0.8, t+0.8), (e.min(e+s*0.78), e.max(e+s*0.78))); self.cut(a, (y+0.3, y+(h-0.6).min(2.9)), b, 0.78, wall, if long_x { 2 } else { 0 }) } } flood(self, 0.3) } // rows of empty alcoves
            13 => { let q = (w.min(d)*0.24).min(4.0); self.ms(2, (cx-q, cx+q), (y-1.0, y+h), (cz-q, cz+q), &[], wall); for i in 0..3 { let e = q+0.7+i as f32*0.9; self.ms(2, (cx-e, cx+e), (y-1.0, y+1.5-0.5*i as f32), (cz-e, cz+e), &[], m[0]) } flood(self, 0.35) } // one enormous column on a stepped foot
            14 => { let n = 3+self.r.n(3) as i32; for i in 0..n { let t = l0+len*(i as f32+0.6)/(n as f32+0.2); let q = (lat*0.5-1.0-i as f32*0.55).max(1.1); let (a, b) = at((t-0.3, t+0.3), (c0-lat*0.5, c0+lat*0.5)); self.ms(1, a, (y, y+h), b, &[ax, c0, q, y+(q*1.7).min(h-0.4), q*0.98], wall) } self.r.p(0.5) && flood(self, 0.3) } // each opening smaller than the one before
            15 => { let n = (len/4.6) as i32; for i in 0..n { let t = l0+2.6+i as f32*4.6; let s = if i%2 == 0 { 1.0 } else { -1.0 }; let q = (h-0.6).min(3.0); let (a, b) = at((t-1.7, t+1.7), (c0-lat*0.5+1.4, c0+lat*0.5-1.4)); self.ms(5, a, (y, y+q*0.5), b, &[ax, s], m[0]) } false } // a floor of tilted slabs
            17 => { for f in [0.33f32, 0.67] { let t = l0+len*f; let n = (lat/1.3) as i32; for i in 0..=n { let o = c0-lat*0.5+lat*i as f32/n as f32; if (o-c0).abs() < 1.0 { continue } let (a, b) = at((t-0.2, t+0.2), (o-0.2, o+0.2)); self.ms(0, a, (y, y+h), b, &[], wall) } let mut u = y+2.8; while u < y+h { let (a, b) = at((t-0.2, t+0.2), (c0-lat*0.5, c0+lat*0.5)); self.ms(0, a, (u, u+0.35), b, &[], wall); u += 1.4 } } self.r.p(0.6) && flood(self, 0.3) } // screens of square bars, a gap in the middle
            18 => { let n = ((h-2.4)/0.5).floor().clamp(1.0, 7.0) as i32; for i in 0..n { let e = 0.9+(n-1-i) as f32*(w.min(d)*0.5-1.6)/n as f32; let e = w.min(d)*0.5-e; let e = e.max(0.5); self.ms(0, (cx-e, cx+e), (y+h-0.5*(n-i) as f32, y+h-0.5*(n-1-i) as f32), (cz-e, cz+e), &[], wall) } flood(self, 0.3) } // a stepped pyramid hanging from the ceiling
            19 => { let e = 0.9; self.cut((x.0+e, x.1-e), (y-0.5, y+0.6), (z.0+e, z.1-e), 0.0, m[0], 1); self.cut((x.0+e+0.7, x.1-e-0.7), (y-1.0, y+0.6), (z.0+e+0.7, z.1-e-0.7), 0.0, m[0], 1); let (a, b) = at((l0, l0+len), (c0-0.8, c0+0.8)); self.ms(0, a, (y-1.5, y), b, &[], m[0]); if hot { return false } self.water.push(json!({"b":[x.0+e,x.1-e,z.0+e,z.1-e],"y":y-0.12,"k":0})); true } // a narrow causeway over the water
            20 => { let q = w.min(d)*0.42; let g = if self.r.p(0.5) { 1.0f32 } else { -1.0 }; for (q, g) in [(q, g), (q-1.7, -g)] { if q < 1.3 { continue } self.ms(6, (cx-q, cx+q), (y, y+h.min(3.6)), (cz-q, cz+q), &[0.3, if long_x { g } else { 0.0 }, if long_x { 0.0 } else { g }, 0.7, y+h], wall) } self.gold(cx, y, cz, 5, false); self.r.p(0.4) && flood(self, 0.25) } // a ring inside a ring, open on opposite sides
            21 => { let n = ((h-2.2)*2.0).floor().clamp(2.0, 7.0) as i32; let q = w.min(d)*0.5-1.6; for i in 0..n { let e = (q-i as f32*0.8).max(0.8); self.ms(0, (cx-e, cx+e), (y-0.5, y+0.5*(i+1) as f32), (cz-e, cz+e), &[], m[0]) } flood(self, 0.35) } // a stepped mound to climb
            22 => { let mut t = 2.0; let mut i = 0; while t < len-1.5 { let g = 2.4; let n = (lat/g) as i32; for j in 0..n { if (i+j)%2 == 0 { continue } let o = c0-lat*0.5+(j as f32+0.5)*lat/n as f32; let q = (h-0.4).min(self.r.r(2.2, 5.0)); let (a, b) = at((t-0.18, t+0.18), (o-0.95, o+0.95)); self.ms(0, a, (y, y+q), b, &[], wall) } t += 2.3; i += 1 } self.r.p(0.5) && flood(self, 0.3) } // standing slabs, like graves
            _ => { let q = self.r.r(1.1, 1.7); for (i, j) in [(0.27f32, 0.27f32), (0.73, 0.3), (0.32, 0.72), (0.7, 0.7), (0.5, 0.5)] { let e = q*self.r.r(0.5, 1.2); let u = self.r.r(e*0.6, h-e); let (px, pz) = (x.0+w*i, z.0+d*j); self.ms(3, (px-e, px+e), (y+u-e, y+u+e), (pz-e, pz+e), &[], wall) } flood(self, 0.35) } // spheres, hanging in the air
        } }
    /// pipes under the ceiling, vents, benches, ladders, rails, drains: the plain fittings of a building
    fn fit(&mut self, r: &Room, rt: f32, wet: bool, big: bool) { let (x, z, y, h) = (r.x(), r.z(), r.y(), r.h); let (cx, cz) = r.mid(); let clean = r.th == "pool" || r.th == "ice"; if r.th == "lava" { return }
        if rt == 0.0 { let alongx = x.1-x.0 >= z.1-z.0; // services along one wall, with brackets
            if self.r.p(if clean { 0.35 } else { 0.7 }) { let n = 1+self.r.n(3); for i in 0..n { let d = 0.10+0.05*self.r.n(3) as f32; let off = 0.35+i as f32*0.34; let yy = (y+h-0.45-d, y+h-0.45); if alongx { self.dx(x, yy, (z.0+off, z.0+off+d), STEEL) } else { self.dx((x.0+off, x.0+off+d), yy, z, STEEL) } } let mut t = 1.5; let e = if alongx { x } else { z }; while e.0+t < e.1 { if alongx { self.dx((e.0+t, e.0+t+0.06), (y+h-0.62, y+h), (z.0+0.25, z.0+0.45+n as f32*0.34), STEEL) } else { self.dx((x.0+0.25, x.0+0.45+n as f32*0.34), (y+h-0.62, y+h), (e.0+t, e.0+t+0.06), STEEL) } t += 3.0; } }
            if big && h > 5.0 && self.r.p(0.6) { let mut t = 3.0; if alongx { while x.0+t < x.1 { self.dx((x.0+t-0.2, x.0+t+0.2), (y+h-0.5, y+h), z, if clean { WHITE } else { CONC }); t += 6.0 } } else { while z.0+t < z.1 { self.dx(x, (y+h-0.5, y+h), (z.0+t-0.2, z.0+t+0.2), if clean { WHITE } else { CONC }); t += 6.0 } } } }
        if (x.1-x.0).min(z.1-z.0) < 6.5 { return }
        // ventilation grille
        if self.r.p(0.55) && h-rt > 2.9 { let zz = self.r.r(z.0+1.5, z.1-2.5); let yy = y+2.35; let xx = if self.r.p(0.5) { (x.0, x.0+0.05) } else { (x.1-0.05, x.1) }; let inn = if xx.0 == x.0 { (x.0+0.05, x.0+0.075) } else { (x.1-0.075, x.1-0.05) }; self.dx(xx, (yy, yy+0.62), (zz, zz+0.95), STEEL); for k in 0..6 { let q = yy+0.08+k as f32*0.085; self.dx(inn, (q, q+0.035), (zz+0.06, zz+0.89), DARK) } }
        // a bench along a wall
        if !wet && r.th != "tight" && self.r.p(0.3) { let l = (z.1-z.0)*0.45; let xx = x.1-0.52; self.dx((xx, x.1-0.06), (y+0.42, y+0.48), (cz-l*0.5, cz+l*0.5), if clean { WHITE } else { PLY }); for s in [-0.42f32, 0.0, 0.42] { self.dx((xx+0.06, x.1-0.12), (y, y+0.42), (cz+l*s-0.03, cz+l*s+0.03), STEEL) } }
        if wet && clean && r.land.is_empty() && self.r.p(0.5) { // a steel ladder into the water, and a rail at one end
            let e = 2.2; for s in [-0.25f32, 0.25] { self.dx((cx+s-0.02, cx+s+0.02), (y-0.9, y+0.85), (z.0+e+0.10, z.0+e+0.14), STEEL); self.dx((cx+s-0.02, cx+s+0.02), (y+0.81, y+0.85), (z.0+e-0.45, z.0+e+0.14), STEEL); self.dx((cx+s-0.02, cx+s+0.02), (y, y+0.85), (z.0+e-0.45, z.0+e-0.41), STEEL) } for k in 0..4 { let q = y-0.8+k as f32*0.26; self.dx((cx-0.25, cx+0.25), (q, q+0.035), (z.0+e+0.08, z.0+e+0.16), STEEL) } }
        else if self.r.p(0.5) { let (gx, gz) = (self.r.r(x.0+2.0, x.1-2.0), self.r.r(z.0+2.0, z.1-2.0)); if !wet { self.dx((gx-0.16, gx+0.16), (y, y+0.008), (gz-0.16, gz+0.16), STEEL); } }
    }
    fn vault(&mut self, a: usize, door: &str, guns: &[i64], n: i64) -> bool { // a locked room full of loot behind a boss
        let ra = self.rooms[a].clone(); for i in 0..ra.n.0 { for (c, d) in [((ra.c.0+i, ra.c.1, ra.c.2+ra.n.1), 1), ((ra.c.0+i, ra.c.1, ra.c.2-1), -1)] { if self.occ.contains_key(&c) { continue } let b = self.put(ra.l, c, (1, 1), 1, "vault", 5.0, true); let r = self.rooms[b].clone(); let (x, z, y) = (r.x(), r.z(), r.y()); let (cx, cz) = r.mid(); self.o_rooms.push(json!({"b":[x.0,x.1,y,y+5.0,z.0,z.1],"rt":2.4,"m":[GOLD,ALIEN,ALIEN],"l":ra.l,"th":"arena"})); let zz = if d > 0 { c.2 as f32*S } else { (c.2+1) as f32*S }; self.cut((cx-1.6, cx+1.6), (y, y+3.6), (zz-1.05, zz+1.05), 0.0, GOLD, 2); self.gates.push([cx-1.6, cx+1.6, y+0.1, y+2.3, zz-2.9, zz+2.9]); self.doors.push(json!({"id":door,"x":[cx-1.6,cx+1.6],"y":[y,y+3.6],"z":[zz-0.25,zz+0.25]})); self.points.push(json!([cx,y+3.6,cz,11.0,1.6,0])); for q in 0..5 { self.gold(cx-4.0+q as f32*2.0, y, cz+3.0*d as f32, n, false); self.item("e", cx-4.0+q as f32*2.0, y, cz+1.2*d as f32, 4, false) } for (q, g) in guns.iter().enumerate() { self.item("w", cx+q as f32*1.6, y, cz, *g, false) } return true } } false }
    fn spawn(&mut self, l: i64, id: usize) { let r = self.rooms[id].clone(); let (x, z, y) = (r.x(), r.z(), r.y()); let (cx, cz) = r.mid(); self.spawns.push(json!({"lvl":l,"p":[cx,y+0.02,cz],"yaw":0.0,"box":[[x.0,x.1],[y-0.6,y+r.h],[z.0,z.1]]})); if l > 1 { self.uses.push({ let q = (x.1-1.0, y+1.2, z.0+2.2); json!({"id":format!("shop{l}"),"kind":"shop","p":[q.0,q.1,q.2]}) }); } }

    pub fn build(seed: u64) -> Value {
        let map = BUILDING.get_or_init(Default::default);
        loop {
            if let Some(v) = known(seed) { return v }
            let (slot, leader) = {
                let mut m = map.lock().unwrap_or_else(|e| e.into_inner());
                if let Some(v) = known(seed) { return v }
                if let Some(s) = m.get(&seed) { (s.clone(), false) }
                else {
                    let s = std::sync::Arc::new((std::sync::Mutex::new(BuildState::Pending), std::sync::Condvar::new()));
                    m.insert(seed, s.clone());
                    (s, true)
                }
            };
            if !leader {
                let mut st = slot.0.lock().unwrap_or_else(|e| e.into_inner());
                while matches!(*st, BuildState::Pending) { st = slot.1.wait(st).unwrap_or_else(|e| e.into_inner()); }
                if let BuildState::Done(Some(v)) = &*st { return v.clone() }
                continue;
            }
            struct Guard<'a> { map: &'a std::sync::Mutex<HashMap<u64, BuildSlot>>, seed: u64, slot: BuildSlot, done: bool }
            impl Drop for Guard<'_> {
                fn drop(&mut self) {
                    if !self.done {
                        self.map.lock().unwrap_or_else(|e| e.into_inner()).remove(&self.seed);
                        *self.slot.0.lock().unwrap_or_else(|e| e.into_inner()) = BuildState::Done(None);
                        self.slot.1.notify_all();
                    }
                }
            }
            let mut guard = Guard { map, seed, slot: slot.clone(), done: false };
            // several layouts are tried at the same time; the first number that holds is the one that counts, so a seed always gives the same dungeon
            let one = |t: u64| { let mut g = Gen { r: Rng((seed ^ 0x9E37_79B9_7F4A_7C15).wrapping_mul(0x2545_F491_4F6C_DD1D).wrapping_add(t*7919) | 1), rooms: vec![], occ: HashMap::new(), o_rooms: vec![], solids: vec![], decor: vec![], mass: vec![], gates: vec![], near: vec![], cuts: vec![], water: vec![], slides: vec![], panels: vec![], points: vec![], loot: vec![], mobs: vec![], doors: vec![], uses: vec![], spawns: vec![], bosses: vec![], dark: vec![], lifts: vec![], holes: vec![], props: vec![], voids: vec![], soft: vec![], climb: vec![], panes: vec![], keep: vec![], wells: vec![], halls: vec![], towers: vec![], chests: 0, huge: [0; 5] }; for _ in 0..9 { g.r.f(); } g.run(seed % 5 == 4) };
            let k = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(2).clamp(1, 4) as u64; let mut t = 0;
            while t < 60 {
                let all: Vec<Option<Value>> = std::thread::scope(|s| { let hs: Vec<_> = (t..t+k).map(|t| { let one = &one; s.spawn(move || one(t)) }).collect(); hs.into_iter().map(|h| h.join().unwrap()).collect() });
                if let Some(mut v) = all.into_iter().flatten().next() {
                    v["seed"] = json!(seed.to_string()); v["by"] = json!(BY);
                    remember(seed, &v);
                    map.lock().unwrap_or_else(|e| e.into_inner()).remove(&seed);
                    *slot.0.lock().unwrap_or_else(|e| e.into_inner()) = BuildState::Done(Some(v.clone()));
                    guard.done = true;
                    slot.1.notify_all();
                    return v
                }
                t += k
            }
            panic!("no layout for seed {seed}")
        }
    }
    fn run(&mut self, garden: bool) -> Option<Value> {
        // ---- LEVEL I. The first room, then the great hall: a long slide straight ahead, and another one below it on the right
        let s = self.put(1, (0, 0, 0), (1, 1), 1, "pool", 5.0, true); let hall = self.put(1, (-1, -3, 1), (3, 6), 4, "hall", 45.0, true); let (hx, hz) = (self.rooms[hall].x(), self.rooms[hall].z()); let hy = -36.0;
        self.cut((4.4, 7.6), (0.0, 3.6), (10.9, 16.0), 1.5, WHITE, 2); self.o_rooms.push(json!({"b":[hx.0,hx.1,hy,hy+45.0,hz.0,hz.1],"rt":11.0,"m":[WHITE,WHITE,WHITE],"l":1,"th":"hall"})); self.rooms[s].links.push((hall, true)); self.rooms[hall].links.push((s, true));
        self.bx((1.0, 11.0), (-1.0, 0.0), (13.0, 17.6), WHITE); for k in 0..5 { for sx in [hx.0+0.2, hx.1-4.0] { if sx < 0.0 && (k == 1 || k == 2) { continue } self.col(sx, 20.0+k as f32*13.0, 0.9, hy, hy+45.0, WHITE, true) } }
        for k in 0..5 { for a in 0..3 { if self.r.p(0.86) { self.panels.push(json!([hx.0+7.0+a as f32*10.0,hy+45.0,20.0+k as f32*13.0,2.6,2.6,7.0,4])) } } } self.water.push(json!({"b":[hx.0,hx.1,hz.0,hz.1],"y":hy+0.35,"k":0}));
        let j = self.put(1, (0, -2, 8), (2, 2), 1, "pool", 8.0, false); self.occ.insert((0, -1, 7), RES); self.occ.insert((0, -2, 7), RES); self.rooms[j].busy.push((0, 8)); self.rooms[hall].links.push((j, false));
        let open = [hx.0, hx.1, hy, hy+45.0, hz.0-1.0, hz.1];
        // one long slide from the first deck to the pool at the far end. Follow it and you are fine; jump off it to the right and you are on the other one
        let jr = { let r = &self.rooms[j]; let (x, z) = (r.x(), r.z()); [x.0, x.1, r.y(), r.y()+20.0, z.0, z.1] }; self.slide("main", "water", vec![[6.0,0.0,16.6],[6.0,-0.15,19.0],[6.0,-2.2,27.0],[6.0,-6.6,41.0],[6.0,-11.2,55.0],[6.0,-15.8,69.0],[6.0,-20.2,83.0],[6.0,-22.8,93.0],[6.0,-23.56,97.2],[6.0,-23.82,98.8],[6.0,-23.94,100.1],[6.0,-23.98,101.2]], vec![open, jr], 0.0); self.rooms[j].land.push((6.0, 102.0, 0, 1));
        for s in [-2.35f32, 2.2] { self.dx((6.0+s, 6.15+s), (0.0, 3.6), (16.4, 16.55), STEEL) } self.dx((3.6, 8.4), (3.6, 3.85), (16.35, 16.6), STEEL);
        // beside the first room: down a stairwell to a balcony over the hall, where the second slide starts
        let u = self.put(1, (-1, 0, 0), (1, 1), 1, "pool", 4.0, false); self.door(s, u); let t = self.put(1, (-2, -1, 0), (1, 1), 2, "stair", 17.0, true); let q = self.put(1, (-2, -1, 1), (1, 1), 1, "dark", 4.2, false); self.cut((-13.05, -10.95), (0.0, 3.0), (4.7, 7.3), 0.0, WHITE, 0); self.rooms[u].links.push((t, true)); self.rooms[t].links.push((u, true)); self.door(t, q);
        self.o_rooms.push(json!({"b":[-23.0,-13.0,-12.0,5.0,1.0,11.0],"rt":0.0,"m":[CONC,WHITE,WHITE],"l":1,"th":"pool"})); self.bx((-15.4, -13.0), (-12.0, 0.0), (1.0, 8.5), WHITE); self.steps('x', -20.5, -15.4, (1.0, 3.5), -6.0, 0.0, WHITE); self.bx((-20.5, -15.4), (-12.0, -6.0), (1.0, 3.5), WHITE); self.bx((-23.0, -20.5), (-12.0, -6.0), (1.0, 3.5), WHITE); self.steps('z', 10.5, 3.5, (-23.0, -20.5), -12.0, -6.0, WHITE); self.panels.push(json!([-18.0,5.0,6.0,1.4,1.4,1.6,4])); self.panels.push(json!([-16.5,5.0,9.0,1.2,1.2,1.0,4]));
        self.cut((-13.05, -9.6), (-12.0, -8.6), (16.6, 19.4), 0.0, DARK, 0); self.rooms[q].links.push((hall, false)); self.bx((-11.0, -3.6), (-13.0, -12.0), (14.6, 20.6), WHITE); for s in [-8.35f32, -3.8] { self.dx((s, s+0.15), (-12.0, -8.4), (18.9, 19.05), STEEL) } self.dx((-8.4, -3.6), (-8.4, -8.15), (18.85, 19.1), STEEL);
        let ar = self.put(1, (-16, -5, 7), (13, 13), 4, "arena", 43.0, true); if garden { self.orchard(ar); } self.claim(ar, 1, 1500.0, Some(((-42.0, 90.0), (-1, 0)))); for c in [(-2, -4, 7), (-2, -3, 7), (-1, -3, 7), (-1, -4, 7), (-3, -4, 7), (-3, -3, 7), (-1, -2, 7), (-3, -5, 7)] { if self.occ.contains_key(&c) { return None } self.occ.insert(c, RES); }
        self.slide("lower", "water", vec![[-6.0,-12.0,19.2],[-6.2,-12.15,22.0],[-8.6,-14.0,31.0],[-8.6,-17.4,44.0],[-7.6,-20.4,56.0],[-5.0,-23.6,68.0],[-5.0,-28.4,78.0],[-7.5,-33.6,87.0],[-17.0,-39.6,91.0],[-29.0,-46.0,90.5],[-36.5,-49.4,90.0],[-42.0,-50.6,90.0]], vec![open, [-191.0, -37.0, -60.0, -17.0, 85.0, 239.0]], 0.0); self.rooms[hall].links.push((ar, false));
        { let (a, b, c, d) = (hx.0, 0.0, 24.0, 74.0); let t = hy+2.0; for (x, z) in [((a, a+0.5), (c, d)), ((b-1.0, b), (c, d)), ((a, b), (c, c+1.0)), ((a, b), (d-1.0, d)), ((a, b), (47.5, 49.0))] { self.bx(x, (hy, t), z, STONE) } self.water.push(json!({"b":[a+0.5,b-1.0,c+1.0,d-1.0],"y":t-0.45,"k":1})); for k in 0..4 { self.points.push(json!([a+5.0,t+2.6,c+6.0+k as f32*12.5,21.0,2.3,2])) } }
        for k in 0..6 { let q = [2.0, hx.1-1.5][k%2]; let zz = 22.0+k as f32*10.0; if k < 3 { self.gold(q, hy, zz, 8, false) } else { self.gold(q, hy, zz, 16, true) } }
        // way out of the bottom of the hall and out of the arena, so nobody is trapped
        let below = [(2, 3), (2, 5), (2, 4), (2, 2)].iter().find_map(|c| { let c = (c.0, -3, c.1); if self.free(c, (1, 1), 1) { Some(c) } else { None } })?; let b = self.put(1, below, (1, 1), 1, "dark", 4.5, false); if !self.door(hall, b) { return None }
        let side = [(-5, 20), (-6, 20), (-4, 20), (-7, 20)].iter().find_map(|c| { let c = (c.0, -5, c.1); if self.free(c, (1, 1), 1) { Some(c) } else { None } })?; let ax = self.put(1, side, (1, 1), 1, "dark", 4.0, false); if !self.door(ar, ax) { return None } if !self.vault(ar, "boss1", &[1], 22) { return None }
        // the way on: the same white rooms, down and down, until you are sure that this is all there is
        let (mut line, last) = self.descend(1, j, &[("pool", 6, 3), ("pool", 5, 2), ("pool", 5, 3), ("dark", 4, 2), ("castle", 3, 0)]); let low = self.rooms.iter().filter(|r| r.l == 1).map(|r| r.c.1).min().unwrap(); if low > -8 { return None } line.extend([j, b, ax, u, q]); self.grow(1, line, 70, low); let _ = last; let f = self.far(j, 1); let lever = *f.iter().skip(4).find(|i| !self.rooms[**i].special && self.rooms[**i].th == "dark" && self.rooms[**i].busy.is_empty()).or(f.iter().skip(4).find(|i| !self.rooms[**i].special && self.rooms[**i].busy.is_empty()))?;
        let l2 = { let mut o = None; for e in f.iter() { if self.rooms[*e].special || *e == lever || self.rooms[*e].n != (1, 1) || self.rooms[*e].nf > 1 || self.rooms[*e].c.1 > low+4 { continue } self.rooms[*e].special = true; if let Some(n) = self.drop(*e, 2+self.rooms[*e].c.1-low, "pool", (1, 1), "water", true, 2) { o = Some((*e, n)); break } self.rooms[*e].special = false } o? };
        // the exit of level I is a room with three levers and a door over the slide
        { let r = self.rooms[l2.0].clone(); let (x, z, y) = (r.x(), r.z(), r.y()); let sl = self.slides.last().unwrap()["pts"][0].clone(); let (px, pz) = (sl[0].as_f64().unwrap() as f32, sl[2].as_f64().unwrap() as f32); let (cx, cz) = r.mid(); let d = ((px-cx)/2.7, (pz-cz)/2.7); if d.0.abs() > 0.5 { let e = cx+d.0*0.1; self.doors.push(json!({"id":"puzzle","x":[e-0.25,e+0.25],"y":[y,y+r.h],"z":[z.0,z.1]})) } else { let e = cz+d.1*0.1; self.doors.push(json!({"id":"puzzle","x":[x.0,x.1],"y":[y,y+r.h],"z":[e-0.25,e+0.25]})) }
          let n = (-d.1, d.0); for (i, t) in ["lampA", "lampB", "lampC"].iter().enumerate() { let o = (i as f32-1.0)*3.0; self.uses.push(json!({"id":t,"kind":"lamp","p":[cx-d.0*4.6+n.0*o,y+1.3,cz-d.1*4.6+n.1*o],"n":[d.0,d.1]})) } let at: Vec<Value> = (0..3).map(|i| { let o = (i as f32-1.0)*1.6; { let q = (cx-d.0*0.35+n.0*o, cz-d.1*0.35+n.1*o); json!([q.0,y+3.0,q.1]) } }).collect(); self.lifts.push(json!({"lamps":at})); }
        { let r = self.rooms[lever].clone(); let (cx, cz) = r.mid(); self.rooms[lever].special = true; self.uses.push(json!({"id":"dark","kind":"lever","p":[cx,r.y()+1.2,cz],"n":[0,1]})); self.solids.push(json!({"t":"b","b":[cx-0.4,cx+0.4,r.y(),r.y()+0.8,cz-0.9,cz-0.3],"m":STEEL})); self.gold(cx+2.5, r.y(), cz, 20, false); self.item("e", cx-2.5, r.y(), cz, 3, false); }
        if !self.ways(1, l2.0) { return None } self.spawn(1, s); self.spawn(2, l2.1); let zone1 = self.rooms[l2.1].y()+9.5; self.idol(1, j);
        // ---- LEVEL II: the great shaft, and a hundred and sixty rooms around the bottom of it and off its galleries
        let top = self.rooms[l2.1].c.1; let (_, b2, low, gal, land) = self.shaft(l2.1)?; self.claim(b2, 2, 2200.0, Some(land)); if !self.vault(b2, "boss2", &[2], 30) { return None }
        let c = self.rooms[b2].c; let mut out = None; for k in 0..4 { for q in [(c.0+4, c.2+k), (c.0-1, c.2+k), (c.0+k, c.2+4), (c.0+k, c.2-1)] { let q = (q.0, c.1, q.1); if out.is_none() && self.free(q, (1, 1), 1) { let o = self.put(2, q, (1, 1), 1, "dark", 4.0, false); if self.door(b2, o) { out = Some(o) } else { self.unput(o) } } } } let out = out?;
        let mut low = low; let (more, _) = self.descend(2, low[0], &[("dark", 4, 2), ("library", 5, 0)]); low.extend(more); let deepest = self.rooms.iter().filter(|r| r.l == 2).map(|r| r.c.1).min().unwrap(); for (a, p) in [(l2.1, &["playground", "cafeteria", "farm-hall", "hedge-maze"][..]), (low[0], &["mall-atrium", "ball-steps", "carpet-steps", "office-party", "inner-court"]), (*low.last().unwrap(), &["station-hall", "subway-flooded", "hotel-corridor", "suburb", "slide-room"])] { let b = self.promenade(2, a, p); low.extend(b); } self.grow(2, low, 130, deepest); let f = self.far(l2.1, 2); let n2 = f.len(); if n2 < 70 { return None }
        let e2 = f.iter().find_map(|e| { let r = &self.rooms[*e]; if r.special || *e == b2 { None } else { Some(*e) } })?; let mut l3 = None; for e in f.iter().take(40) { if self.rooms[*e].special { continue } let deep = self.rooms[*e].c.1-deepest+2; if deep > 9 || self.rooms[*e].nf > 1 { continue } if let Some(n) = self.drop(*e, deep, "ice", (1, 1), "ice", true, 3) { l3 = Some((*e, n)); break } } let (gate3, l3) = l3?; let _ = e2; self.spawn(3, l3); let zone2 = self.rooms[l3].y()+9.5; let mut wings = gal; wings.push(out); self.grow(2, wings, 45, top-6); if !self.ways(2, gate3) { return None } self.idol(2, l2.1);
        // ---- LEVEL III, more than three hundred
        let top = self.rooms[l3].c.1; let (mut line, _) = self.descend(3, l3, &[("ice", 5, 3), ("castle", 5, 2), ("works", 5, 3)]); line.push(l3); let more = self.promenade(3, l3, &["columbarium", "morgue", "vault-lake", "library", "ghost-factory"]); line.extend(more); self.grow(3, line, 300, top-10); let f = self.far(l3, 3); if f.len() < 200 { return None }
        let mut b3 = None; for a in f.iter() { if self.rooms[*a].special { continue } if let Some(q) = self.drop(*a, 2+(self.rooms[*a].c.1-(top-10)).max(0), "arena", (4, 4), "water", true, 3) { b3 = Some(q); break } } let b3 = b3?; { let q = self.rooms[b3].land[0]; self.claim(b3, 3, 3600.0, Some(((q.0, q.1), (q.2, q.3)))); }
        // past the last hall and further down still: what the place was built around. Taking it is what wakes them
        // ---- LEVEL IV: behind the last one, the elevator. It goes up through everything, once
        let c = self.rooms[b3].c; let mut ev = None; for (e, d) in [((c.0+1, c.2+4), (0, 1)), ((c.0+1, c.2-2), (0, -1))] { let o = (e.0, c.1, e.1); if self.free(o, (2, 2), 1) && (c.1+1..13).all(|f| (0..2).all(|i| (0..2).all(|k| !self.occ.contains_key(&(o.0+i, f, o.2+k))))) { ev = Some((o, d)); break } } let (o, d) = ev?; let q = self.put(4, o, (2, 2), 1, "vault", 9.0, true);
        for f in c.1+1..13 { for i in 0..2 { for k in 0..2 { self.occ.insert((o.0+i, f, o.2+k), RES); } } } let r = self.rooms[q].clone(); let (x, z, y) = (r.x(), r.z(), r.y()); let (cx, cz) = r.mid(); self.o_rooms.push(json!({"b":[x.0,x.1,y,y+9.0,z.0,z.1],"rt":3.0,"m":[DARK,WHITE,WHITE],"l":4,"th":"arena"}));
        let (dx, dz) = if d.0 != 0 { ((if d.0 > 0 { o.0 } else { o.0+2 }) as f32*S, cz-0.0) } else { (cx, (if d.1 > 0 { o.2 } else { o.2+2 }) as f32*S) }; if d.0 != 0 { self.cut((dx-1.05, dx+1.05), (y, y+4.0), (dz-2.0, dz+2.0), 0.0, DARK, 0); self.doors.push(json!({"id":"boss3","x":[dx-0.25,dx+0.25],"y":[y,y+4.0],"z":[dz-2.0,dz+2.0]})); self.gates.push([dx-2.9, dx+2.9, y+0.1, y+2.3, dz-2.0, dz+2.0]) } else { self.cut((dx-2.0, dx+2.0), (y, y+4.0), (dz-1.05, dz+1.05), 0.0, DARK, 2); self.doors.push(json!({"id":"boss3","x":[dx-2.0,dx+2.0],"y":[y,y+4.0],"z":[dz-0.25,dz+0.25]})); self.gates.push([dx-2.0, dx+2.0, y+0.1, y+2.3, dz-2.9, dz+2.9]) }
        self.cut((cx-1.0, cx+1.0), (y-1.5, y+0.3), (cz-5.0, cz-3.5), 0.0, STEEL, 1); self.cut((cx-1.5, cx+1.5), (y-1.5, y-0.5), (cz-4.0, cz+1.0), 0.0, STEEL, 2); self.item("e", cx-0.6, y-1.5, cz-0.5, 16, false); self.gold(cx+0.5, y-1.5, cz-1.5, 40, false); self.points.push(json!([cx,y-0.9,cz-1.0,3.0,0.7,3]));
        let topy = 146.0; self.o_rooms.push(json!({"b":[cx-3.0,cx+3.0,y,topy+30.0,cz-3.0,cz+3.0],"rt":0.0,"m":[STEEL,WHITE,WHITE],"l":4,"th":"shaft"})); self.lifts.push(json!({"id":"elev","x":[cx-3.0,cx+3.0],"z":[cz-3.0,cz+3.0],"y0":y,"y1":topy,"speed":22})); self.uses.push(json!({"id":"elev","kind":"elev","p":[cx,y+1.2,cz+2.6]})); let mut yy = y+6.0; while yy < topy { self.points.push(json!([cx,yy,cz,13.0,0.9,1])); yy += 17.0; } self.points.push(json!([cx+7.0,y+6.0,cz+7.0,16.0,1.6,0])); self.points.push(json!([cx-7.0,y+6.0,cz-7.0,16.0,1.6,0])); self.spawn(4, q); let sp = self.spawns.len()-1; self.spawns[sp]["p"] = json!([x.0+4.0,y+0.02,z.1-4.0]);
        // the last way down, once the elevator has its place
        { let a = self.next_of(b3, 3, "dark")?; let (_, end) = self.descend(3, a, &[("dark", 3, 2), ("castle", 3, 0)]); let mut heart = None; for nf in [3, 2] { if heart.is_none() { heart = self.deep(end, 3, "dark", nf, true) } } let w = heart?; let n = self.wells.len()-1; self.wells[n].kind = 99; self.rooms[w].special = true; } if !self.ways(3, b3) { return None }
        let wings = self.add_wings();
        let organic = self.add_organic_wings(wings::MAX_WING_ROOMS.saturating_sub(wings.len()));
        self.windows(); for i in 0..self.rooms.len() { self.furnish(i) } for i in 0..self.rooms.len() { self.hole(i) }
        let lamps = self.lifts.iter().find_map(|l| l.get("lamps").cloned())?; self.lifts.retain(|l| l.get("lamps").is_none());
        let counts: Vec<usize> = (1..5).map(|l| self.rooms.iter().filter(|r| r.l == l).count()).collect();
        self.finds(); let first_cache = self.loot.len(); self.lights(&wings);
        self.stock_organic_wings(&organic.rooms);
        Some(json!({"wingRooms":wings.len()+organic.rooms.len(),"organicWingRooms":organic.rooms.len(),"organicConnectors":organic.connectors,"organicCycles":organic.cycle_edges,"wingCaches":self.loot.len()-first_cache,"rooms":self.o_rooms,"solids":self.solids,"decor":self.decor,"mass":self.mass,"cuts":self.cuts,"water":self.water,"slides":self.slides,"panels":self.panels,"points":self.points,"loot":self.loot,"monsters":self.mobs,"doors":self.doors,"uses":self.uses,"spawns":self.spawns,"bosses":self.bosses,"darkSpawns":self.dark,"lifts":self.lifts,"holes":self.holes,"props":self.props,"voids":self.voids,"soft":self.soft,"climb":self.climb,"panes":self.panes,"zones":[zone1,zone2],"lamps":{"start":[1,0,1],"lampA":[0,1],"lampB":[1,2],"lampC":[0,1,2],"at":lamps},"sea":140.0,"counts":counts}))
    }
}

/// one solid shape and how far a point is from it
pub struct Mass { pub k: i32, pub b: [f32; 6], pub p: [f32; 5], pub m: u8 }
impl Mass { pub fn all(w: &Value) -> Vec<Mass> { w["mass"].as_array().into_iter().flatten().map(|q| { let mut b = [0.0; 6]; for i in 0..6 { b[i] = q["b"][i].as_f64().unwrap() as f32 } let mut p = [0.0; 5]; for i in 0..5 { p[i] = q["p"][i].as_f64().unwrap_or(0.0) as f32 } Mass { k: q["k"].as_i64().unwrap() as i32, b, p, m: q["m"].as_u64().unwrap() as u8 } }).collect() }
    pub fn sd(&self, q: [f32; 3]) -> f32 {
        let km = crate::blood_kernel::Mass {
            k: self.k,
            b0: self.b[0], b1: self.b[1], b2: self.b[2], b3: self.b[3], b4: self.b[4], b5: self.b[5],
            p0: self.p[0], p1: self.p[1], p2: self.p[2], p3: self.p[3], p4: self.p[4],
            m: self.m, pad0: 0, pad1: 0, pad2: 0,
        };
        crate::blood_kernel::mass_sd(&km, crate::blood_kernel::Vec3::from_array(q))
    } }

/// The same solid/air rule the client uses, for monsters and shots. Built in 8 m pieces when somebody gets near.
pub struct Grid { pub w: Value, idx: HashMap<(i32, i32, i32), Vec<(u8, usize)>>, tubes: Vec<Vec<[f32; 4]>>, prims: [Vec<[f32; 7]>; 3], mass: Vec<Mass>, cache: std::cell::RefCell<HashMap<(i32, i32, i32), Box<[u8; 4096]>>> }
impl Grid {
    pub fn new(w: Value) -> Self {
        let nums = |v: &Value| -> [f32; 6] { let mut o = [0.0; 6]; for i in 0..6 { o[i] = v[i].as_f64().unwrap_or(0.0) as f32 } o }; let mut g = Grid { idx: HashMap::new(), tubes: vec![], prims: [vec![], vec![], vec![]], mass: vec![], cache: Default::default(), w };
        for (k, key) in [(0usize, "rooms"), (1, "cuts")] { for r in g.w[key].as_array().unwrap() { let b = nums(&r["b"]); let rt = r["rt"].as_f64().unwrap_or(0.0) as f32; g.prims[k].push([b[0],b[1],b[2],b[3],b[4],b[5],rt]); } }
        for s in g.w["solids"].as_array().unwrap() { if s["t"] == "b" { let b = nums(&s["b"]); g.prims[2].push([b[0],b[1],b[2],b[3],b[4],b[5],0.0]) } else { let q = |k: &str| s[k].as_f64().unwrap() as f32; g.prims[2].push([q("x")-q("r"),q("x")+q("r"),q("y0"),q("y1"),q("z")-q("r"),q("z")+q("r"),q("r")]) } }
        for s in g.w["panes"].as_array().into_iter().flatten() { let b = nums(s); g.prims[2].push([b[0],b[1],b[2],b[3],b[4],b[5],0.0]) } for s in g.w["slides"].as_array().unwrap() { let p: Vec<[f32; 3]> = s["pts"].as_array().unwrap().iter().map(|p| [p[0].as_f64().unwrap() as f32, p[1].as_f64().unwrap() as f32, p[2].as_f64().unwrap() as f32]).collect(); let mut t = vec![]; for i in 0..p.len()-1 { let (a, b, c, d) = (p[i.max(1)-1], p[i], p[i+1], p[(i+2).min(p.len()-1)]); for k in 0..14 { let t0 = k as f32/14.0; let f = |j: usize| 0.5*(2.0*b[j]+(c[j]-a[j])*t0+(2.0*a[j]-5.0*b[j]+4.0*c[j]-d[j])*t0*t0+(3.0*b[j]-a[j]-3.0*c[j]+d[j])*t0*t0*t0); t.push([f(0), f(1)+2.0, f(2), 2.3]) } } g.tubes.push(t) }
        g.mass = Mass::all(&g.w);
        let mut add = |k: u8, i: usize, b: [f32; 6]| { let c = |v: f32| (v/8.0).floor() as i32; for x in c(b[0]-0.5)..=c(b[1]+0.5) { for y in c(b[2]-0.5)..=c(b[3]+0.5) { for z in c(b[4]-0.5)..=c(b[5]+0.5) { g.idx.entry((x, y, z)).or_default().push((k, i)) } } } };
        for k in 0..3 { for (i, p) in g.prims[k].iter().enumerate() { add(k as u8, i, [p[0],p[1],p[2],p[3],p[4],p[5]]) } } for (i, t) in g.tubes.iter().enumerate() { let mut b = [1e9f32, -1e9, 1e9, -1e9, 1e9, -1e9]; for p in t { for j in 0..3 { b[j*2] = b[j*2].min(p[j]-2.4); b[j*2+1] = b[j*2+1].max(p[j]+2.4) } } add(3, i, b) } for (i, q) in g.mass.iter().enumerate() { add(4, i, q.b) } g
    }
    fn make(&self, c: (i32, i32, i32)) -> Box<[u8; 4096]> { let mut o = Box::new([4u8; 4096]); let Some(l) = self.idx.get(&c) else { return o }; for i in 0..4096usize { let p = [(c.0*8) as f32+(i%16) as f32*0.5+0.25, (c.1*8) as f32+(i/256) as f32*0.5+0.25, (c.2*8) as f32+(i/16%16) as f32*0.5+0.25]; let (mut air, mut hard, mut pipe) = (false, false, false);
            for (k, j) in l { match k { 0 | 1 => { let b = &self.prims[*k as usize][*j]; if p[0] > b[0] && p[0] < b[1] && p[1] > b[2] && p[1] < b[3] && p[2] > b[4] && p[2] < b[5] { let rt = b[6]; let mut inside = true; if rt > 0.0 { let ax = if *k == 1 { self.w["cuts"][*j]["ax"].as_i64().unwrap_or(1) } else { 3 }; let dx = (p[0]-(b[0]+b[1])/2.0).abs()-(b[1]-b[0])/2.0; let dz = (p[2]-(b[4]+b[5])/2.0).abs()-(b[5]-b[4])/2.0; let h = match ax { 0 => dz, 2 => dx, _ => dx.max(dz) }+rt; let v = p[1]-b[3]+rt; if h > 0.0 && v > 0.0 && h.hypot(v) > rt { inside = false } } air |= inside } } 2 => { let b = &self.prims[2][*j]; if p[0] > b[0] && p[0] < b[1] && p[1] > b[2] && p[1] < b[3] && p[2] > b[4] && p[2] < b[5] && (b[6] == 0.0 || (p[0]-(b[0]+b[1])/2.0).hypot(p[2]-(b[4]+b[5])/2.0) < b[6]) { hard = true } } 4 => { if !hard && self.mass[*j].sd(p) < 0.0 { hard = true } } _ => { if self.tubes[*j].iter().any(|t| (p[0]-t[0]).powi(2)+(p[1]-t[1]).powi(2)+(p[2]-t[2]).powi(2) < t[3]*t[3]) { pipe = true } } } }
            o[i] = if (air || pipe) && !hard || pipe { 0 } else { 4 } } o }
    pub fn solid(&self, x: i32, y: i32, z: i32) -> bool { let c = (x.div_euclid(16), y.div_euclid(16), z.div_euclid(16)); let i = (x.rem_euclid(16)+16*z.rem_euclid(16)+256*y.rem_euclid(16)) as usize; if let Some(b) = self.cache.borrow().get(&c) { return b[i] != 0 } let b = self.make(c); let v = b[i] != 0; let mut m = self.cache.borrow_mut(); if m.len() > 6000 { m.clear() } m.insert(c, b); v }

    /// can a person get from every level's first room to the next one?
    pub fn walkable(&self) -> bool { let sp = self.w["spawns"].as_array().unwrap(); (0..3).all(|i| { let p = &sp[i]["p"]; let f = |v: &Value| (v.as_f64().unwrap()*2.0).floor() as i32; let g = &sp[i+1]["box"]; let g: Vec<(i32, i32)> = (0..3).map(|k| (f(&g[k][0]), f(&g[k][1]))).collect(); let open = |c: (i32, i32, i32)| !self.solid(c.0, c.1, c.2) && !self.solid(c.0, c.1+1, c.2); let a = (f(&p[0]), f(&p[1])+1, f(&p[2])); let mut seen: HashSet<(i32, i32, i32)> = HashSet::with_capacity(1 << 21); let mut q = vec![a]; seen.insert(a);
        while let Some(c) = q.pop() { if c.0 > g[0].0 && c.0 < g[0].1 && c.1 > g[1].0 && c.1 < g[1].1 && c.2 > g[2].0 && c.2 < g[2].1 { return true } for d in [(1, 0, 0), (-1, 0, 0), (0, 0, 1), (0, 0, -1), (0, -1, 0), (0, 1, 0)] { let n = (c.0+d.0, c.1+d.1, c.2+d.2); if !seen.contains(&n) && open(n) { seen.insert(n); q.push(n) } } } false }) }
}
/// The build that dug a new dungeon. Existing indexed saves need their original world.
const BY: Option<&str> = match option_env!("CE_COMMIT_SHA") { Some(sha) => Some(sha), None => option_env!("GITHUB_SHA") };
pub static KEEP: std::sync::OnceLock<std::path::PathBuf> = std::sync::OnceLock::new();
static LAST: std::sync::Mutex<Vec<(u64, Value)>> = std::sync::Mutex::new(vec![]);
fn file(seed: u64) -> Option<std::path::PathBuf> { BY?; Some(KEEP.get()?.join(format!("world-{seed}.json"))) }
enum BuildState { Pending, Done(Option<Value>) }
type BuildSlot = std::sync::Arc<(std::sync::Mutex<BuildState>, std::sync::Condvar)>;
static BUILDING: std::sync::OnceLock<std::sync::Mutex<HashMap<u64, BuildSlot>>> = std::sync::OnceLock::new();
// GEN 17 saves index loot and monsters by position. Keep the verified
// Wave 4 layouts on disk with their original provenance. A cold seed still
// uses the new generator. Never reuse these layouts after a format change.
fn compatible_world(seed: u64, world: &Value, build: &str) -> bool {
    if world["seed"] != json!(seed.to_string()) { return false }
    match world["by"].as_str() {
        Some(by) if by == build => true,
        Some("f894e812c5ed81e903befd6df6cb32d34821c4e3") => crate::GEN == 17 && matches!(seed, 2 | 4),
        Some("f781ac168da9a0cdbb89ca08a2500af1ae9e925d" | "b4a58289090c9b2fd2ada591783eecd9578abd1b") => crate::GEN == 17,
        Some("7fb794cdd95cf88ae08d6638bbb4fe582b0137a5") => crate::GEN == 17 && seed == 11,
        _ => false,
    }
}

#[test]
fn saved_world_requires_matching_seed_and_known_build() {
    let old = "f894e812c5ed81e903befd6df6cb32d34821c4e3";
    let prior = "7fb794cdd95cf88ae08d6638bbb4fe582b0137a5";
    for seed in [2, 4, 11] {
        let v = json!({"by":if seed == 11 { prior } else { old }, "seed":seed.to_string()});
        assert!(compatible_world(seed, &v, "current"));
        assert!(!compatible_world(seed + 1, &v, "current"));
    }
    assert!(compatible_world(3, &json!({"by":"current","seed":"3"}), "current"));
    assert!(compatible_world(1413998267, &json!({"by":"f781ac168da9a0cdbb89ca08a2500af1ae9e925d","seed":"1413998267"}), "current"));
    for by in [prior, "unrelated"] {
        assert!(!compatible_world(4, &json!({"by":by,"seed":"4"}), "current"));
    }
}

fn known(seed: u64) -> Option<Value> {
    if let Some(v) = LAST.lock().unwrap_or_else(|e| e.into_inner()).iter().find(|l| l.0 == seed) {
        return Some(v.1.clone())
    }
    let v: Value = serde_json::from_slice(&std::fs::read(file(seed)?).ok()?).ok()?;
    if !compatible_world(seed, &v, BY?) { return None }
    cache_world(seed, &v);
    Some(v)
}

fn cache_world(seed: u64, v: &Value) {
    let mut l = LAST.lock().unwrap_or_else(|e| e.into_inner());
    if !l.iter().any(|q| q.0 == seed) {
        if l.len() >= 3 { l.remove(0); }
        l.push((seed, v.clone()));
    }
}

fn remember(seed: u64, v: &Value) {
    cache_world(seed, v);
    if let Some(f) = file(seed) { if !f.exists() || std::fs::read(&f).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok()).is_none_or(|o| o["by"].as_str() != BY) { let t = f.with_extension("part"); if std::fs::write(&t, v.to_string()).is_ok() { let _ = std::fs::rename(&t, &f); } } } }
pub fn good_seed(mut s: u64) -> u64 { loop { if Grid::new(Gen::build(s)).walkable() { return s } s = crate::blood_kernel::next_seed_candidate(s) } }
