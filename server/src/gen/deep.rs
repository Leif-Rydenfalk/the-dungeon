//! The prison for gods. Nothing in it was built for people: stairs for something enormous, floors that are not there, ledges you can only take downwards.
//! Three rules hold everywhere. A stair always goes to another room. Nobody ever put up a railing. Everything is one building: no way through it is a trick.
use super::*; use super::places::*;
pub(super) const LACQ: i32 = 23; pub(super) const CHROME: i32 = 24; pub(super) const CHECK: i32 = 25; pub(super) const SLAB: i32 = 49; pub(super) const GLOW: i32 = 26; pub(super) const LAMP: i32 = 27;
const RING: [(i32, i32); 4] = [(1, 0), (0, 1), (-1, 0), (0, -1)]; const TAU: f32 = std::f32::consts::TAU;
/// a room several floors deep with a stair around its walls, one side of the room for every floor. `pit` is how many floors of nothing are under it
#[derive(Clone)] pub(super) struct Well { pub id: usize, s0: i32, h: i32, pub kind: usize, pub pit: i32, w: f32 }
impl Well { fn side(&self, k: i32) -> usize { (self.s0+self.h*k).rem_euclid(4) as usize } }
/// a boss hall: the room, who it belongs to, how strong, what is under it, and where a slide throws people in
#[derive(Clone)] pub(super) struct Hall { pub id: usize, pub boss: i64, pub hp: f32, pub pit: i32, pub land: Option<(P2, (i32, i32))> }
/// a small vertical transition tower between rooms: stairs, continuous ramps, mixed ramp/step flights, or express climbable ladders
#[derive(Clone)] pub(super) struct Tower { pub id: usize, pub st: usize, pub h: i32 }
/// along one wall of a room: u from the corner where a stair starts, v inwards
fn wall(r: &Room, s: usize, h: i32) -> (Turn, f32) { let (x, z) = (r.x(), r.z()); let c = r.mid(); let (hx, hz) = ((x.1-x.0)*0.5, (z.1-z.0)*0.5); let o = RING[s]; let t = RING[(s as i32+h).rem_euclid(4) as usize]; let ht = if t.0 != 0 { hx } else { hz }; let ho = if o.0 != 0 { hx } else { hz }; (Turn { c: (c.0+o.0 as f32*ho-t.0 as f32*ht, c.1+o.1 as f32*ho-t.1 as f32*ht), d: (t.0 as f32, t.1 as f32), n: (-o.0 as f32, -o.1 as f32) }, ht*2.0) }
fn hits(a: &[f32; 6], b: &[f32; 6]) -> bool { a[0] < b[1] && a[1] > b[0] && a[2] < b[3] && a[3] > b[2] && a[4] < b[5] && a[5] > b[4] }

impl Gen {
    pub(super) fn unput(&mut self, id: usize) { self.occ.retain(|_, v| *v != id); self.rooms.truncate(id); }
    /// keeps the blocks under a room for falling into, as many floors as are free
    pub(super) fn under(&mut self, c: C, n: (i32, i32), most: i32) -> i32 { let p = (1..=most).take_while(|p| self.free((c.0, c.1-p, c.2), n, 1)).count() as i32; for f in 1..=p { for i in 0..n.0 { for k in 0..n.1 { self.occ.insert((c.0+i, c.1-f, c.2+k), RES); } } } p }
    /// a hole that nobody has seen the end of. Rings of light go down in it until they are too small
    fn abyss(&mut self, x: P2, z: P2, y: f32, p: i32, m: i32, ring: Option<i32>) { let b = y-12.0*p as f32; self.cut(x, (b, y+0.4), z, 0.0, m, 1); self.voids.push(json!({"b":[x.0,x.1,z.0,z.1],"y":b+9.0})); if ring.is_some() { // nobody can see where it goes: slabs stand out of the sides, one after the other round the shaft, so that it seems to turn. Each is a jump below the last, and something lies on some of them
            let (w, d) = (x.1-x.0, z.1-z.0); let mut k = 1.3; let mut s = self.r.n(4); while y-k > b+13.0 { let e = 0.34; let (p, q) = match s%4 { 0 => (x, (z.0, z.0+d*e)), 1 => ((x.0, x.0+w*e), z), 2 => (x, (z.1-d*e, z.1)), _ => ((x.1-w*e, x.1), z) }; self.bx(p, (y-k-0.9, y-k), q, STONE); self.dx(p, (y-k, y-k+0.02), q, m); if self.r.p(0.18) { let c = ((p.0+p.1)*0.5, (q.0+q.1)*0.5); if self.r.p(0.4) { self.item("e", c.0, y-k, c.1, 6, false) } else { self.gold(c.0, y-k, c.1, 26, false) } } s += 1; k += 1.3; } } }
    fn edge(ra: &Room, d: (i32, i32), i: i32, k: i32) -> (i32, i32) { (if d.0 > 0 { ra.c.0+ra.n.0-1 } else if d.0 < 0 { ra.c.0 } else { ra.c.0+i }, if d.1 > 0 { ra.c.2+ra.n.1-1 } else if d.1 < 0 { ra.c.2 } else { ra.c.2+k }) }

    /// a well next to `a`: `a` is at the top of it (down) or at the bottom
    pub(super) fn deep(&mut self, a: usize, l: i32, th: &'static str, nf: i32, down: bool) -> Option<usize> { let ra = self.rooms[a].clone(); if ra.special && ra.links.len() > 2 || ra.th == "vault" || ra.th == "arena" && !down { return None }
        for _ in 0..26 { let n = [(3, 3), (3, 4), (4, 3), (4, 4), (3, 5), (5, 3)][self.r.n(if nf > 3 { 4 } else { 6 })]; let (i, k) = (self.r.n(ra.n.0 as usize) as i32, self.r.n(ra.n.1 as usize) as i32); let di = self.r.n(4); let d = RING[di]; let ca = Self::edge(&ra, d, i, k); let e = (ca.0+d.0, ca.1+d.1); let se = (di as i32+2)%4; let h = if self.r.p(0.5) { 1 } else { -1 }; let base = if down { ra.c.1-nf+1 } else { ra.c.1 };
            let tr = RING[(se+h).rem_euclid(4) as usize]; let s0 = if down { se-h*(nf-1) } else { se+h*self.r.n(3) as i32 }; let lat = |g: &mut Gen, t: i32, e: i32, n: i32| if down { if t > 0 { e-n+1 } else { e } } else { e-g.r.n(n as usize) as i32 };
            let o = if d.0 != 0 { (if d.0 > 0 { e.0 } else { e.0-n.0+1 }, lat(self, tr.1, e.1, n.1)) } else { (lat(self, tr.0, e.0, n.0), if d.1 > 0 { e.1 } else { e.1-n.1+1 }) };
            if !self.free((o.0, base, o.1), n, nf) { continue } let c = (ca.0, ra.c.1, ca.1); if down && !self.fits(a, a, c, d) { continue }
            let id = self.put(l, (o.0, base, o.1), n, nf, th, (nf-1) as f32*S+9.0, false); let w = [3.5f32, 4.0, 5.0, 6.0][self.r.n(4)]; let kind = self.r.n(10); let pit = if self.r.p(0.5) { let p = self.under((o.0, base, o.1), n, 4); if p > 1 { p } else { 0 } } else { 0 }; let well = Well { id, s0, h, kind, pit, w };
            // the foot of the stair stays free of doors
            let r = self.rooms[id].clone(); let (t, _) = wall(&r, well.side(1), h); let (p, q) = t.bx((0.5, w+9.0), (-2.0, w)); self.keep.push([p.0, p.1, r.y(), r.y()+8.0, q.0, q.1]); self.wells.push(well);
            if down { self.open(a, id, c, d, 0.0) } else if !self.door(a, id) { self.wells.pop(); self.keep.pop(); self.unput(id); continue } return Some(id) } None }
    /// a room off one of the upper floors of a well, where its stair comes up
    pub(super) fn branch(&mut self, id: usize, k: i32, l: i32) -> Option<usize> { let w = self.wells.iter().find(|w| w.id == id)?.clone(); let r = self.rooms[id].clone(); let s = w.side(k); let d = RING[s]; let t = RING[(s as i32+w.h).rem_euclid(4) as usize]; let c = (if d.0+t.0 > 0 { r.c.0+r.n.0-1 } else { r.c.0 }, r.c.1+k, if d.1+t.1 > 0 { r.c.2+r.n.1-1 } else { r.c.2 }); let q = (c.0+d.0, c.1, c.2+d.1); if !self.free(q, (1, 1), 1) { return None } let th = self.theme(l, r.th); let h = self.r.r(4.0, 7.0); let b = self.put(l, q, (1, 1), 1, th, h, false); self.open(id, b, c, d, 0.0); Some(b) }
    /// rooms of one kind in a row, then a well, then the next kind, always further down. Returns every room and the last one
    pub(super) fn descend(&mut self, l: i32, from: usize, legs: &[(&'static str, usize, i32)]) -> (Vec<usize>, usize) { let mut all = vec![]; let mut cur = from;
        for (th, count, nf) in legs { let mut run = vec![cur]; let mut got = 0; for _ in 0..90 { if got == *count { break } if let Some(b) = self.next(cur, l, th) { run.push(b); all.push(b); cur = b; got += 1 } else if self.r.p(0.25) { cur = run[self.r.n(run.len())] } }
            if *nf > 1 { for t in 0..run.len()*2 { let a = run[run.len()-1-t%run.len()]; if self.rooms[a].special && a != from { continue } if let Some(w) = self.deep(a, l, th, *nf, true) { all.push(w); for k in 1..*nf-1 { if self.r.p(0.7) { if let Some(b) = self.branch(w, k, l) { all.push(b) } } } cur = w; break } } } } (all, cur) }

    /// Where the way on cannot be reached from, a stair tower (or one more room) is dug to somewhere it can. Returns false if a place stays shut in
    pub(super) fn ways(&mut self, l: i32, goal: usize) -> bool { for _ in 0..70 { let ok = self.reach(goal); let stuck: Vec<usize> = (0..self.rooms.len()).filter(|a| self.rooms[*a].l == l && !ok.contains(a) && self.rooms[*a].th != "vault").collect(); if stuck.is_empty() { return true }
            if self.join(&stuck, &ok) { continue } let mut grew = false; for _ in 0..30 { let a = stuck[self.r.n(stuck.len())]; let th = self.rooms[a].th; if matches!(th, "hall" | "arena" | "stair") { continue } if self.next(a, l, th).is_some() { grew = true; break } } if !grew { return false } } false }
    pub(super) fn reach(&self, goal: usize) -> HashSet<usize> { let mut back: HashMap<usize, Vec<usize>> = HashMap::new(); for (a, r) in self.rooms.iter().enumerate() { for (b, _) in &r.links { back.entry(*b).or_default().push(a) } } let mut ok = HashSet::from([goal]); let mut q = vec![goal]; while let Some(a) = q.pop() { for b in back.get(&a).into_iter().flatten() { if ok.insert(*b) { q.push(*b) } } } ok }
    fn plain(&self, id: usize) -> bool { let r = &self.rooms[id]; r.pad == (0.0, 0.0) && !matches!(r.th, "vault" | "arena" | "hall" | "stair") && !(r.special && r.links.len() > 2) }
    fn join(&mut self, stuck: &[usize], ok: &HashSet<usize>) -> bool { let o = self.r.n(stuck.len().max(1)); for i in 0..stuck.len() { let a = stuck[(i+o)%stuck.len()]; if !self.plain(a) { continue } let ra = self.rooms[a].clone();
            for i in 0..ra.n.0 { for k in 0..ra.n.1 { let c = (ra.c.0+i, ra.c.1, ra.c.2+k); for di in 0..4 { let d = RING[di]; let e = (c.0+d.0, c.1, c.2+d.1); if self.occ.contains_key(&e) || !self.fits(a, a, c, d) { continue }
                for way in [1i32, -1] { for f in 0..12 { let q = (e.0, e.1+f*way, e.2); if self.occ.contains_key(&q) { break } for dj in 0..4 { if f == 0 && dj == (di+2)%4 { continue } let g = RING[dj]; let nb = (q.0+g.0, q.1, q.2+g.1); let Some(b) = self.occ.get(&nb).copied() else { continue }; if b == RES || !ok.contains(&b) || !self.plain(b) || self.rooms[b].c.1 != q.1 { continue } let back = (-g.0, -g.1); if !self.fits(b, b, nb, back) { continue }
                    let l = ra.l; if f == 0 { let id = self.put(l, e, (1, 1), 1, ra.th, 5.0, false); self.open(a, id, c, d, 0.0); self.open(id, b, q, g, 0.0); return true }
                    // the door at the top stands by the corner where the stair arrives, the one at the bottom in the middle of a wall the stair has already left
                    let (lo, hi, sl, sh) = if way > 0 { (e, q, (di+2)%4, dj) } else { (q, e, dj, (di+2)%4) }; let h = if (sh as i32+1).rem_euclid(4) as usize != sl { 1 } else { -1 }; let id = self.put(l, lo, (1, 1), f+1, "stair", f as f32*S+7.0, false); self.towers.push(Tower { id, st: sh, h });
                    let t = RING[(sh as i32+h).rem_euclid(4) as usize]; let off = 4.0*(t.0+t.1) as f32; let (ob, oa) = if way > 0 { (off, 0.0) } else { (0.0, off) }; let _ = hi; self.open(a, id, c, d, oa); self.open(id, b, q, g, ob); return true } } } } } } } false }
    /// Procedurally varied vertical transitions per floor around an open well:
    /// perimeter spiral steps, continuous walkable ramps, alternating ramp-and-step
    /// split ranges, cantilevered landings, and optional express climbable ladders.
    pub(super) fn tower(&mut self, t: &Tower) {
        let r = self.rooms[t.id].clone();
        let (x, z, y) = (r.x(), r.z(), r.y());
        // Depth-blended material palette rather than a fixed 4-way constant.
        let depth_m = (-y).max(0.0);
        let m = if depth_m < 75.0 {
            [WHITE, CONC, PLY, 47, STONE][self.r.n(5)]
        } else if depth_m < 170.0 {
            [CONC, STONE, PLY, DARK, WHITE, 45][self.r.n(6)]
        } else {
            [STONE, DARK, CONC, 45, STEEL, PLY][self.r.n(6)]
        };
        let trim = if m == PLY || m == 45 { GOLD } else if m == WHITE || m == 47 { STEEL } else { [STEEL, GOLD, DARK][self.r.n(3)] };
        // Style: 0 spiral steps, 1 continuous walkable ramps, 2 alternating ramps & steps,
        // 3 spiral steps + express climbable ladder, 4 continuous ramps + express ladder,
        // 5 wide cantilevered steps with split-level landings.
        let style = self.r.n(6);
        let width = match style {
            5 => 2.3,
            1 | 4 => 2.1,
            _ => 2.0,
        };
        let tint = if m == WHITE || m == 47 { 1 } else if m == PLY || m == 45 { 0 } else { [0, 1, 4][self.r.n(3)] };
        self.o_rooms.push(json!({"b":[x.0,x.1,y,y+r.h,z.0,z.1],"rt":0.0,"m":[m,m,m],"l":r.l,"th":"stair"}));
        for f in 0..r.nf - 1 {
            for j in 0..4 {
                let s = (t.st as i32 + t.h * (j + 1)).rem_euclid(4) as usize;
                let (w, len) = wall(&r, s, t.h);
                let y0 = y + f as f32 * S + j as f32 * 3.0;
                let use_ramp = style == 1 || style == 4 || (style == 2 && j % 2 == 0);
                if use_ramp {
                    // Smooth walkable sloped ramp (`mass` kind 5) rising 3.0m over 6.0m run.
                    let (p, q) = w.bx((2.0, 8.0), (0.0, width));
                    let (ax, dir) = if w.d.0 != 0.0 { (0.0f32, w.d.0) } else { (2.0f32, w.d.1) };
                    self.mass.push(json!({"k":5,"b":[p.0,p.1,y0,y0+3.0,q.0,q.1],"p":[ax,dir,0.0,0.0,0.0],"m":m}));
                    // Solid slab support under the ramp foot so it reads as an architectural beam.
                    if y0 > y {
                        self.bx(p, ((y0 - 0.5).max(y), y0), q, m);
                    }
                    // Curb rail along the open edge of the ramp.
                    let (e, g) = w.bx((2.0, 8.0), (width, width + 0.12));
                    self.dx(e, ((y0 - 0.35).max(y), y0 + 1.4), g, trim);
                } else {
                    for i in 0..6 {
                        let (p, q) = w.bx((2.0 + i as f32, 3.0 + i as f32), (0.0, width));
                        let top = y0 + 0.5 * (i + 1) as f32;
                        let thick = if style == 5 { 0.5 } else { 1.0 };
                        self.bx(p, ((top - thick).max(y), top), q, m);
                        // Nosing along each tread and a stringer along the open side.
                        let (e, g) = w.bx((1.98 + i as f32, 2.10 + i as f32), (0.04, width - 0.04));
                        self.dx(e, (top - 0.05, top + 0.012), g, trim);
                        let (e, g) = w.bx((1.9 + i as f32, 3.1 + i as f32), (width, width + 0.12));
                        self.dx(e, ((top - 1.25).max(y), top + 0.08), g, DARK);
                    }
                }
                // Corner landing with corbelled bracket underneath.
                let (p, q) = w.bx((len - width, len), (0.0, width));
                self.bx(p, (y0 + 2.0, y0 + 3.0), q, m);
                for k in 0..3 {
                    let o = (width * 0.75) - 0.5 * k as f32;
                    if o <= 0.2 { continue; }
                    let (p, q) = w.bx((len - o, len), (0.0, o));
                    let u = y0 + 2.0 - 0.5 * k as f32;
                    if u - 0.5 > y + 2.4 {
                        self.bx(p, (u - 0.5, u), q, m);
                    }
                }
                let (e, g) = w.bx((len - width, len), (width, width + 0.12));
                self.dx(e, (y0 + 1.9, y0 + 3.08), g, DARK);
                if j % 2 == 1 {
                    let q = w.at(len - width - 0.6, width + 0.6);
                    self.points.push(json!([q.0, y0 + 5.0, q.1, 11.0, 1.3, tint]));
                }
            }
        }
        // Express climbable ladder column on styles 3 & 4, clear of every door and flight.
        if (style == 3 || style == 4) && r.nf >= 2 {
            let (cx, cz) = r.mid();
            let y_top = y + (r.nf - 1) as f32 * S;
            // Central steel spine + climbable ladder rungs facing +x.
            self.dx((cx - 0.08, cx + 0.08), (y, y_top), (cz - 0.32, cz - 0.24), trim);
            self.dx((cx - 0.08, cx + 0.08), (y, y_top), (cz + 0.24, cz + 0.32), trim);
            let mut ry = y + 0.35;
            while ry < y_top {
                self.dx((cx - 0.06, cx + 0.06), (ry, ry + 0.05), (cz - 0.26, cz + 0.26), STEEL);
                ry += 0.42;
            }
            self.climb.push(json!([cx - 0.45, cx + 0.45, y, y_top, cz - 0.35, cz + 0.35, 0.0, 1.0]));
            // Walkable tie-bridges at each floor landing from the perimeter into the ladder spine.
            for f in 1..r.nf {
                let ly = y + f as f32 * S;
                let (w, len) = wall(&r, t.st, t.h);
                let q = w.at(len - width * 0.5, width);
                let bx0 = cx.min(q.0) - 0.45;
                let bx1 = cx.max(q.0) + 0.45;
                let bz0 = cz.min(q.1) - 0.45;
                let bz1 = cz.max(q.1) + 0.45;
                self.bx((bx0, bx1), (ly - 0.5, ly), (bz0, bz1), m);
            }
        }
        let (cx, cz) = r.mid();
        let n = 6 + self.r.n(10) as i64;
        self.gold(cx, y, cz, n, false);
    }

    /// steps, slabs or columns, each lower than the one before, no further apart than a jump. Something lies on some of them
    fn ledges(&mut self, from: P2, y0: f32, y1: f32, b: [f32; 4], round: bool, base: f32, m: i32) { let mut a = self.r.r(0.0, TAU); let mut p = from; let mut y = y0; let mut n = 0; while n < 40 { y -= half(self.r.r(1.5, 3.2)); if y < y1+1.0 { break } n += 1; let e = self.r.r(1.3, 2.2); let mut q = p; for _ in 0..14 { a += self.r.r(-1.2, 1.2); let g = self.r.r(3.6, 6.0); q = (half(p.0+a.cos()*g), half(p.1+a.sin()*g)); if q.0-e > b[0] && q.0+e < b[1] && q.1-e > b[2] && q.1+e < b[3] { break } a += 1.6; q = (q.0.clamp(b[0]+e, b[1]-e), q.1.clamp(b[2]+e, b[3]-e)); }
            if round { self.ms(2, (q.0-e, q.0+e), (base, y), (q.1-e, q.1+e), &[], m) } else { let low = y-self.r.r(0.5, 2.5).round().max(0.5); self.sx((q.0-e, q.0+e), (low, y), (q.1-e, q.1+e), m); } if self.r.p(0.42) { let k = 4+self.r.n(9) as i64; if self.r.p(0.3) { let up = self.r.f() < 0.5; self.item("e", q.0, y, q.1, 3, up) } else { self.gold(q.0, y, q.1, k, k > 8) } } p = q } }
    /// an artifact: something that was never explained. Hangs or stands around a point
    /// something nobody can read the use of. It stands on a plinth, and all of it sits on one axle
    pub(super) fn relic(&mut self, c: P2, base: f32, s: f32, k: usize) { let y = base+1.0+s*1.45; let e = s*0.62; self.bx((c.0-e, c.0+e), (base, base+0.5), (c.1-e, c.1+e), STONE); self.bx((c.0-e*0.7, c.0+e*0.7), (base+0.5, base+1.0), (c.1-e*0.7, c.1+e*0.7), CHROME); let e = 0.05*s; self.ms(2, (c.0-e, c.0+e), (base+1.0, y+s*1.4), (c.1-e, c.1+e), &[], GOLD); let bx = |a: f32, u: f32| ((c.0-a, c.0+a), (y+u-a, y+u+a), (c.1-a, c.1+a)); match k%6 {
            0 => { let (x, _, z) = bx(s*0.55, 0.0); self.ms(9, x, (y-s, y+s), z, &[], LACQ); for (e, q) in [(1.15f32, 0.0f32), (1.45, 2.0)] { let (x, u, z) = bx(s*e, 0.0); self.ms(8, x, u, z, &[q, s*0.09], if q == 0.0 { GOLD } else { CHROME }) } }
            1 => { let (x, u, z) = bx(s*0.6, 0.0); self.ms(3, x, u, z, &[], CHROME); for (ax, d) in [(0.0f32, 1.0f32), (0.0, -1.0), (1.0, 1.0), (1.0, -1.0), (2.0, 1.0), (2.0, -1.0)] { let g = s*0.24; let l = (s*0.5, s*1.35); let f = |on: bool, o: f32| if on { if d > 0.0 { (o+l.0, o+l.1) } else { (o-l.1, o-l.0) } } else { (o-g, o+g) }; self.ms(7, f(ax == 0.0, c.0), f(ax == 1.0, y), f(ax == 2.0, c.1), &[ax, d], GOLD) } }
            2 => { for i in 0..3 { let q = s*(1.3-i as f32*0.36); let (x, u, z) = bx(q, 0.0); self.ms(8, x, u, z, &[[0.0, 2.0, 1.0][i], s*0.1], [CHROME, LACQ, GOLD][i]) } let (x, u, z) = bx(s*0.26, 0.0); self.ms(3, x, u, z, &[], GLOW) }
            3 => { let a = s*0.42; self.ms(10, (c.0-a, c.0+a), (y-s*1.2, y+s*1.2), (c.1-a, c.1+a), &[2.6], LACQ); for u in [-0.9f32, 0.0, 0.9] { let e = s*0.75; self.ms(8, (c.0-e, c.0+e), (y+u*s-e, y+u*s+e), (c.1-e, c.1+e), &[1.0, s*0.1], GOLD) } }
            4 => { let a = s*0.7; self.ms(7, (c.0-a, c.0+a), (y, y+s*1.4), (c.1-a, c.1+a), &[1.0, 1.0], CHROME); self.ms(7, (c.0-a, c.0+a), (y-s*1.4, y), (c.1-a, c.1+a), &[1.0, -1.0], LACQ); let (x, u, z) = bx(s, 0.0); self.ms(8, x, u, z, &[1.0, s*0.12], GOLD) }
            _ => { for i in 0..5 { let g = i as f32/5.0*TAU; let q = (c.0+g.cos()*s*0.8, c.1+g.sin()*s*0.8); let e = s*0.2; self.ms(9, (q.0-e, q.0+e), (y-s*(0.6+0.12*i as f32), y+s*(0.7+0.1*i as f32)), (q.1-e, q.1+e), &[], if i%2 == 0 { LACQ } else { CHROME }) } let (x, u, z) = bx(s*0.4, 0.0); self.ms(3, x, u, z, &[], GOLD) } }
        self.points.push(json!([c.0+s*1.7,y+s*0.4,c.1+s*1.2,s*6.0+4.0,1.7,3])); }

    /// the inside of a well
    pub(super) fn well(&mut self, r: &Room, w: &Well, m: [i32; 3]) { let (x, z, y, h) = (r.x(), r.z(), r.y(), r.h); let c = r.mid(); let wd = w.w; let nf = r.nf; let god = w.kind == 99; let white = matches!(r.th, "pool" | "ice" | "sky"); let m = if god { [CHECK, LACQ, CHROME] } else { m }; let st = if god { CHROME } else if r.th == "sky" { WHITE } else { m[0] };
        self.o_rooms.push(json!({"b":[x.0,x.1,y,y+h,z.0,z.1],"rt":if god || self.r.p(0.4) { 6.0 } else { 0.0 },"m":m,"l":r.l,"th":"well"})); let tint = match r.th { "lava" => 2, "library" | "castle" => 0, _ => 1 }; let tint = if god { 3 } else { tint };
        for k in 1..nf { let (t, len) = wall(r, w.side(k), w.h); let run = ((len-wd-10.5)/24.0).clamp(0.6, 1.3); let y0 = y+(k-1) as f32*S; for i in 0..24 { let a = wd+i as f32*run; if !god && w.kind != 98 && i > 1 && i < 22 && i%4 > 1 { continue } let (p, q) = t.bx((a, a+run), (0.0, wd)); let top = y0+0.5*(i+1) as f32; /* two steps, then two that are gone: a jump up as well as down */ self.bx(p, ((top-1.5).max(y-0.5), top), q, st) } let e = wd+24.0*run; let (p, q) = t.bx((e, len), (0.0, wd)); self.bx(p, (y0+11.0, y0+12.0), q, st);
            let q = t.at(len-2.0, wd+0.8); self.points.push(json!([q.0,y0+15.0,q.1,19.0,if white { 0.9 } else { 1.7 },tint])); let q = t.at(wd+8.0*run, wd+1.0); self.points.push(json!([q.0,y0+6.5,q.1,16.0,if white { 0.7 } else { 1.3 },if god { 0 } else { tint }])); if self.r.p(0.7) { let q = t.at(len-1.2, 1.2); if self.r.p(0.35) { self.item("e", q.0, y0+12.0, q.1, 4, true) } else { self.gold(q.0, y0+12.0, q.1, 12, true) } } }
        if white { let (nx, nz) = ((((x.1-x.0)/11.0) as i32).max(2), (((z.1-z.0)/11.0) as i32).max(2)); for i in 0..nx { for j in 0..nz { if self.r.p(0.15) { continue } self.panels.push(json!([x.0+(x.1-x.0)*(i as f32+0.5)/nx as f32,y+h,z.0+(z.1-z.0)*(j as f32+0.5)/nz as f32,2.4,2.4,4.6+nf as f32*0.7,if r.th == "ice" { 1 } else { 4 }])) } } } else { self.points.push(json!([c.0+3.0,y+h-4.0,c.1+2.0,38.0,0.9,if god { 3 } else { 1 }])) }
        let g = wd+1.0; let b = [x.0+g, x.1-g, z.0+g, z.1-g]; let (iw, id) = (b[1]-b[0], b[3]-b[2]); let small = iw.min(id); let pit = w.pit > 0; if pit { let e = wd+0.5; let dark = if white { m[1] } else { DARK }; self.abyss((x.0+e, x.1-e), (z.0+e, z.1-e), y, w.pit, dark, if god { Some(GLOW) } else { None }) }
        let base = if pit { y-10.0 } else { y }; let top = y+(nf-1) as f32*S; let (tt, tl) = wall(r, w.side(nf-1), w.h); let body = if matches!(r.th, "castle") { STONE } else { m[1] };
        if god { // the heart: an island in the middle of nothing, four beams to it
            self.ms(2, (c.0-3.5, c.0+3.5), (base, y), (c.1-3.5, c.1+3.5), &[], CHECK); for (a, bb) in [((x.0+wd, x.1-wd), (c.1-0.75, c.1+0.75)), ((c.0-0.75, c.0+0.75), (z.0+wd, z.1-wd))] { self.bx(a, (y-1.0, y), bb, CHROME) } self.relic(c, y+6.5, 3.2, 2); self.relic((c.0, c.1), top+2.0, 4.0, 0); self.uses.push(json!({"id":"heart","kind":"heart","p":[c.0,y+1.2,c.1]})); self.solids.push(json!({"t":"b","b":[c.0-0.5,c.0+0.5,y,y+1.0,c.1-0.5,c.1+0.5],"m":GOLD})); for i in 0..8 { let a = i as f32/8.0*TAU; self.item("e", c.0+a.cos()*2.8, y, c.1+a.sin()*2.8, 6, true) } return }
        match w.kind {
            98 => { // the playground at the bottom of it, seen from every step of the stair
                let t = Turn { c, d: (1.0, 0.0), n: (0.0, 1.0) }; let _ = t; let n = ((iw/4.8) as i32).max(1); let k = ((id/4.8) as i32).max(1); let own = vitruvian::insides::inside(if super::programme::is(r.th) { r.th } else { "playground" }); if own.kit.is_empty() { return } for i in 0..n { for j in 0..k { let q = (b[0]+iw*(i as f32+0.5)/n as f32, b[2]+id*(j as f32+0.5)/k as f32); let v = own.kit[self.r.n(own.kit.len())]; self.single(own.id, v, q, y, (iw/n as f32).min(id/k as f32)*0.5-0.2, h, r) } } self.points.push(json!([c.0,y+h-3.0,c.1,h,1.8,2])); for i in 0..9 { let q = (self.r.r(b[0], b[1]), self.r.r(b[2], b[3])); let s = self.r.r(0.5, 1.6); let u = y+self.r.r(8.0, h-3.0); self.dx((q.0-0.03, q.0+0.03), (u, y+h), (q.1-0.03, q.1+0.03), STEEL); self.ms(3, (q.0-s, q.0+s), (u-s*2.0, u), (q.1-s, q.1+s), &[], [28, 29, 30][i%3]) } }
            1 | 2 => { let q = tt.at(tl*0.55, wd+1.0); self.ledges(q, top, y, b, false, y, body) }
            3 => { let q = tt.at(tl*0.55, wd+1.0); self.ledges(q, top, y, b, true, base, body) }
            0 if !pit => { let q = tt.at(tl*0.55, wd+1.0); self.ledges(q, top, y, b, self.r.0%2 == 0, base, body) }
            4 | 0 => { // one of them, still here
                let s = ((h-4.0)/9.4).min((small*0.5-0.5)/2.1).max(1.0); let y1 = if pit { self.ms(0, (c.0-1.7*s, c.0+1.7*s), (base, y+1.0), (c.1-1.9*s, c.1+1.9*s), &[], body); y+1.0 } else { y }; let d = RING[self.r.n(4)]; let d = (d.0 as f32, d.1 as f32); let k = if white { STONE } else { [STONE, CHROME, ALIEN][self.r.n(3)] }; self.giant(Turn { c, d, n: (-d.1, d.0) }, y1, s, k); for (i, j) in [(-1.0f32, -1.0f32), (1.0, -1.0), (-1.0, 1.0), (1.0, 1.0)] { let q = (c.0+i*1.7*s, c.1+j*1.7*s); let mut u = y1+5.6*s; let mut o = false; while u < y+h { let e = if o { (0.28, 0.12) } else { (0.12, 0.28) }; self.dx((q.0-e.0, q.0+e.0), (u, u+1.15), (q.1-e.1, q.1+e.1), CHROME); o = !o; u += 0.95 } } self.points.push(json!([c.0+d.0*3.4*s,y1+3.0*s,c.1+d.1*3.4*s,s*9.0+6.0,2.0,if white { 4 } else { 0 }])); let q = (c.0+d.0*1.2*s, c.1+d.1*1.2*s); self.item("e", q.0, y1+3.8*s, q.1, 8, true) }
            5 => { let s = (small*0.36).min(h*0.3).min(9.0); let k = self.r.n(6); let s = s.min((h-3.0)/3.2); let g = s*0.7; if pit { self.ms(2, (c.0-g, c.0+g), (y-22.0, y+2.0), (c.1-g, c.1+g), &[], STONE) } self.relic(c, if pit { y+2.0 } else { y }, s, k) }
            6 => { // a tower in the middle, a beam to it from every floor
                let a = (small*0.2).clamp(2.0, 4.5); let kind = if self.r.p(0.5) { 0 } else { 2 }; self.ms(kind, (c.0-a, c.0+a), (base, y+h), (c.1-a, c.1+a), &[], body); for k in 1..nf { let (t, len) = wall(r, w.side(k), w.h); let yy = y+k as f32*S; let mid = if t.d.0 != 0.0 { (c.0-t.c.0)*t.d.0 } else { (c.1-t.c.1)*t.d.1 }; let far = if t.n.0 != 0.0 { (c.0-t.c.0)*t.n.0 } else { (c.1-t.c.1)*t.n.1 }; let _ = len; let u = mid.max(wd+24.0*((len-wd-10.5)/24.0).clamp(0.6, 1.3)+1.0); let (p, q) = t.bx((u-0.75, u+0.75), (wd-0.1, far-a-1.9)); self.sx(p, (yy-1.0, yy), q, st); let (p, q) = t.bx(((mid-a-1.9).min(u), (mid+a+1.9).max(u+0.75)), (far-a-2.0, far-a+0.1)); self.sx(p, (yy-1.0, yy), q, st); let q = t.at(mid-a*0.5, far-a-1.0); self.gold(q.0, yy, q.1, 14, true); } }
            7 => { // cells. The bars are thicker than you are
                let g = 7.0; let (nx, nz) = (((iw/g) as i32).max(1), ((id/g) as i32).max(1)); if pit { return self.ledges(tt.at(tl*0.55, wd+1.0), top, y, b, true, base, body) } for i in 0..nx { for j in 0..nz { if self.r.p(0.25) { continue } let q = (half(c.0+(i as f32-(nx-1) as f32*0.5)*g), half(c.1+(j as f32-(nz-1) as f32*0.5)*g)); let hh = half(self.r.r(6.0, (h-4.0).min(16.0))); self.cage(q, 2.5, y, hh, CHROME); if self.r.p(0.5) { self.item("e", q.0, y, q.1, 5, false) } else { let k = self.r.n(6); self.relic(q, y, 1.1, k) } } } }
            8 => { // upside down: a stair and a pyramid on the ceiling, waiting for the building to turn over
                let e = small*0.5; let n = ((h*0.55)/2.0) as i32; for i in 0..n { let q = e*(1.0-i as f32/n as f32); self.ms(0, (c.0-q, c.0+q), (y+h-2.0*(i+1) as f32, y+h-2.0*i as f32), (c.1-q, c.1+q), &[], body) } self.ms(7, (c.0-0.8, c.0+0.8), (y+h-2.0*n as f32-4.0, y+h-2.0*n as f32), (c.1-0.8, c.1+0.8), &[1.0, -1.0], GOLD); if !pit { let n2 = 5; for i in 0..n2 { let q = e*0.8*(1.0-i as f32/n2 as f32); self.ms(0, (c.0-q, c.0+q), (y-0.5, y+(i+1) as f32), (c.1-q, c.1+q), &[], body) } self.item("e", c.0, y+5.0, c.1, 8, true) } }
            _ => { if pit { let q = tt.at(tl*0.55, wd+1.0); return self.ledges(q, top, y, b, true, base, body) } // deep water. Jump
                let p = 1.5f32; self.cut((b[0], b[1]), (y-p, y+0.4), (b[2], b[3]), 0.0, m[0], 1); for i in 0..3 { let (p, q) = tt.bx((tl*0.5-3.0, tl*0.5+3.0), (wd+0.5+i as f32*0.7, wd+1.2+i as f32*0.7)); self.bx(p, (y-1.5, y-0.5*i as f32), q, m[0]) } self.water.push(json!({"b":[b[0],b[1],b[2],b[3]],"y":y-0.12,"k":0})); self.soft.push(json!([b[0],b[1],b[2],b[3],y])); let s = small*0.22; self.ms(3, (c.0-s, c.0+s), (y+h*0.45-s, y+h*0.45+s), (c.1-s, c.1+s), &[], body); let mut u = y+h*0.45+s*0.9; while u < y+h { self.dx((c.0-0.15, c.0+0.15), (u, u+1.1), (c.1-0.15, c.1+0.15), CHROME); u += 1.3 } } } }
    fn cage(&mut self, c: P2, a: f32, y: f32, h: f32, m: i32) { let n = (a*2.0/1.0).round() as i32; for i in 0..=n { let o = -a+2.0*a*i as f32/n as f32; for s in [-1.0f32, 1.0] { if !(s > 0.0 && (i == n/2 || i == n/2+1)) { self.sx((c.0+o-0.2, c.0+o+0.2), (y, y+h), (c.1+s*a-0.2, c.1+s*a+0.2), m); } if i > 0 && i < n { self.sx((c.0+s*a-0.2, c.0+s*a+0.2), (y, y+h), (c.1+o-0.2, c.1+o+0.2), m); } } } self.sx((c.0-a-0.3, c.0+a+0.3), (y+h, y+h+0.5), (c.1-a-0.3, c.1+a+0.3), m); }

    /// more kinds of ordinary rooms. Returns whether there is water in it
    pub(super) fn odd(&mut self, r: &Room, m: [i32; 3], slim: bool, big: bool) -> bool { let (x, z, y, h) = (r.x(), r.z(), r.y(), r.h); let (w, d) = (x.1-x.0, z.1-z.0); let c = r.mid(); let long = w >= d; let t = if long { Turn { c, d: (1.0, 0.0), n: (0.0, 1.0) } } else { Turn { c, d: (0.0, 1.0), n: (1.0, 0.0) } }; let (hu, hv) = if long { (w*0.5, d*0.5) } else { (d*0.5, w*0.5) }; let hot = r.th == "lava"; let ax = if long { 0.0 } else { 2.0 }; let alien = [LACQ, CHROME, GOLD]; let white = matches!(r.th, "pool" | "ice"); let k2 = if white { m[1] } else { alien[self.r.n(3)] };
        let flood = |g: &mut Gen, k: f32| { if !hot { g.water.push(json!({"b":[x.0,x.1,z.0,z.1],"y":y+k,"k":0})) } !hot };
        if slim { let mut u = -hu+2.2; match [2, 3, 5, 2, 3, 5, 2][self.r.n(7)] { // rings, spikes, twisted pillars and crystals stay with the one they belong to
            0 => { let e = hv.min(h*0.5); while u < hu-1.5 { let q = t.at(u, 0.0); let (a, b) = t.bx((u-e*1.25, u+e*1.25), (-e*1.25, e*1.25)); let _ = q; self.ms(8, a, (y+h*0.5-e*1.25, y+h*0.5+e*1.25), b, &[ax, 0.35], k2); u += 3.6 } false } // rings you walk through
            1 => { while u < hu-1.5 { for s in [-1.0f32, 1.0] { let (a, b) = t.bx((u-0.45, u+0.45), if s > 0.0 { (hv-1.1, hv) } else { (-hv, 1.1-hv) }); let dir = if long { [2.0, -s] } else { [0.0, -s] }; self.ms(7, a, (y+1.2, y+2.1), b, &dir, k2) } u += 1.6 } false } // spikes out of the walls
            2 => { let p = self.under(r.c, r.n, 4); if p < 2 { return self.r.p(0.5) && flood(self, 0.3) } while u < hu-3.4 { let g = self.r.r(2.0, 3.6); let (a, b) = t.bx((u, u+g), (-hv, hv)); if !self.near.iter().any(|q| hits(q, &[a.0-0.6, a.1+0.6, y-1.0, y+3.0, b.0, b.1])) { self.abyss(a, b, y, p, DARK, None) } u += g+self.r.r(2.4, 4.4) } false } // the floor is missing in places
            3 => { while u < hu-1.5 { let mut v = -hv+0.25; while v < hv { if v.abs() > 0.75 { let q = t.at(u, v); self.sx((q.0-0.12, q.0+0.12), (y, y+h), (q.1-0.12, q.1+0.12), STEEL); } v += 0.55 } u += 5.2 } false } // bars, bent open
            4 => { while u < hu-1.2 { for s in [-1.0f32, 1.0] { let q = t.at(u, s*(hv-0.45)); self.ms(10, (q.0-0.38, q.0+0.38), (y, y+h), (q.1-0.38, q.1+0.38), &[3.1*s], k2) } u += 2.2 } self.r.p(0.4) && flood(self, 0.25) } // twisted pillars
            5 => { let mut k = 0; while u < hu-1.6 { let (a, b) = t.bx((u, u+1.2), (-hv, hv)); let q = 0.5*(1+k%2) as f32; self.ms(0, a, (y, y+q), b, &[], m[0]); let (a, b) = t.bx((u+2.0, u+3.0), (-hv, hv)); self.ms(0, a, (y+(h-0.2).min(3.0)-q, y+h), b, &[], m[1]); k += 1; u += 4.2 } false } // up, down, up
            _ => { while u < hu-1.0 { let q = t.at(u, 0.0); let e = 0.35; self.ms(9, (q.0-e, q.0+e), (y+h-1.6, y+h-0.1), (q.1-e, q.1+e), &[], k2); self.points.push(json!([q.0,y+h-1.8,q.1,6.0,0.9,if white { 1 } else { 3 }])); u += 3.4 } self.r.p(0.4) && flood(self, 0.28) } } } // hanging crystals
        else { let k = self.r.n(if big { 24 } else { 17 }); let k = match k { 0..=3 | 5 | 6 | 9 | 13 | 15 => [4, 7, 8, 10, 11, 12, 14, 16, 8][k%9], k => k }; match k { // only what a building could have
            0 => { let g = 3.0; let (nx, nz) = ((w/g) as i32, (d/g) as i32); for i in 0..nx { for j in 0..nz { if self.r.p(0.5) { let q = (x.0+w*(i as f32+0.5)/nx as f32, z.0+d*(j as f32+0.5)/nz as f32); let e = self.r.r(0.4, 0.8); let l = self.r.r(1.0, h*0.75); if self.r.p(0.45) { self.ms(7, (q.0-e, q.0+e), (y+h-l.min(h-2.0).max(0.4), y+h), (q.1-e, q.1+e), &[1.0, -1.0], k2) } else { self.ms(7, (q.0-e, q.0+e), (y, y+l), (q.1-e, q.1+e), &[1.0, 1.0], k2) } } } } false } // teeth
            1 => { let e = (h*0.55).min(hv-0.4); let (a, b) = t.bx((-e, e), (-e, e)); self.ms(8, a, (y+e*0.86-e, y+e*0.86+e), b, &[ax, e*0.16], k2); self.gold(c.0, y, c.1, 8, false); self.r.p(0.4) && flood(self, 0.3) } // one great ring to go through
            2 => { for _ in 0..if big { 12 } else { 5 } { let q = (self.r.r(x.0+1.6, x.1-1.6), self.r.r(z.0+1.6, z.1-1.6)); let e = self.r.r(0.3, 0.9); let l = e*self.r.r(2.0, 3.6); self.ms(9, (q.0-e, q.0+e), (y-l*0.4, y+l.min(h)), (q.1-e, q.1+e), &[], if white { ICE } else { LACQ }); if self.r.p(0.4) { self.points.push(json!([q.0+e+0.4,y+1.4,q.1+e+0.4,7.0,1.2,3])) } } self.item("e", c.0, y, c.1, 3, true); false } // it grew here
            3 => { let g = 4.0; let (nx, nz) = (((w/g) as i32).max(1), ((d/g) as i32).max(1)); for i in 0..nx { for j in 0..nz { let q = (x.0+w*(i as f32+0.5)/nx as f32, z.0+d*(j as f32+0.5)/nz as f32); let e = 0.6; self.ms(10, (q.0-e, q.0+e), (y, y+h), (q.1-e, q.1+e), &[if (i+j)%2 == 0 { 2.4 } else { -2.4 }], k2) } } flood(self, 0.3) } // twisted grove
            4 => { for s in [-1.0f32, 1.0] { let mut u = -hu+0.4; while u < hu { let q = t.at(u, s*(hv-2.6).max(1.0)); if (u*0.31).fract().abs() > 0.22 { self.sx((q.0-0.15, q.0+0.15), (y, y+h), (q.1-0.15, q.1+0.15), CHROME); } u += 0.8 } let q = t.at(self.r.r(-hu*0.6, hu*0.6), s*(hv-1.1)); if self.r.p(0.7) { self.item("e", q.0, y, q.1, 3, false) } else { self.gold(q.0, y, q.1, 10, false) } } false } // cells on both sides
            5 => { let s = (h/5.4).min(hv/3.2).min(1.6); let palm = t.bx((-1.6*s, 1.6*s), (-0.5*s, 0.7*s)); self.ms(0, palm.0, (y-0.5, y+2.2*s), palm.1, &[], STONE); for i in 0..4 { let u = (-1.25+i as f32*0.83)*s; let l = [1.7f32, 2.2, 2.0, 1.4][i]*s; let (a, b) = t.bx((u-0.34*s, u+0.34*s), (-0.35*s, 0.35*s)); self.ms(0, a, (y+2.2*s, y+2.2*s+l*0.55), b, &[], STONE); let (a, b) = t.bx((u-0.3*s, u+0.3*s), (-1.0*s, 0.2*s)); self.ms(0, a, (y+2.2*s+l*0.55, y+2.2*s+l), b, &[], STONE) } let (a, b) = t.bx((1.5*s, 2.4*s), (-0.6*s, 0.3*s)); self.ms(0, a, (y+0.9*s, y+2.6*s), b, &[], STONE); let q = t.at(0.0, -1.2*s-1.0); self.gold(q.0, y, q.1, 14, true); false } // a hand coming up through the floor
            6 => { let s = (h*0.42).min(hv*0.7); self.ms(3, (c.0-s*0.8, c.0+s*0.8), (y-s*0.7, y+s*1.5), (c.1-s*0.8, c.1+s*0.8), &[], STONE); let (a, b) = t.bx((s*0.5, s*1.0), (-s*0.12, s*0.12)); self.ms(0, a, (y+s*0.25, y+s*0.8), b, &[], STONE); for e in [-1.0f32, 1.0] { let q = t.at(s*0.66, e*s*0.32); let g = s*0.17; self.ms(3, (q.0-g, q.0+g), (y+s*0.72, y+s*0.72+g*1.4), (q.1-g, q.1+g), &[], if white { DARK } else { GLOW }) } flood(self, 0.3) } // up to its neck
            7 | 17 => { if h < 4.6 { return flood(self, 0.3) } let q = half((h-2.4).min(4.5)); let run = (hu*1.1).min(q*1.6); for s in [-1.0f32, 1.0] { let v = s*(hv-1.25); let (a, b) = t.bx((-hu+2.2, -hu+2.2+run), (v-1.25, v+1.25)); self.ms(5, a, (y, y+q), b, &[ax, 1.0], m[0]); let (a, b) = t.bx((-hu+2.2+run, hu-0.2), (v-1.25, v+1.25)); self.ms(0, a, (y+q-0.5, y+q), b, &[], m[0]); let p = t.at(hu-1.2, v); if s > 0.0 { self.item("e", p.0, y+q, p.1, 4, true) } else { self.gold(p.0, y+q, p.1, 14, true) } } let (a, b) = t.bx((hu-2.6, hu-0.2), (-hv, hv)); self.ms(0, a, (y+q-0.5, y+q), b, &[], m[0]); self.r.p(0.5) && flood(self, 0.3) } // two ramps up to a loft
            8 | 18 | 19 | 20 => { let p = self.under(r.c, r.n, 4); if p < 2 { return flood(self, 0.32) } let e = 2.6; let (px, pz) = ((x.0+e, x.1-e), (z.0+e, z.1-e)); self.abyss(px, pz, y, p, if white { m[1] } else { DARK }, if white { None } else { Some(GLOW) }); match k { 8 | 18 => { let g = 4.2; let (nx, nz) = ((((w-2.0*e)/g) as i32).max(1), (((d-2.0*e)/g) as i32).max(1)); for i in 0..nx { for j in 0..nz { if self.r.p(0.25) { continue } let q = (px.0+(px.1-px.0)*(i as f32+0.5)/nx as f32, pz.0+(pz.1-pz.0)*(j as f32+0.5)/nz as f32); let a = self.r.r(0.8, 1.4); let kind = if self.r.p(0.5) { 0 } else { 2 }; let top = y+0.5*self.r.n(4) as f32; self.ms(kind, (q.0-a, q.0+a), (y-9.0, top), (q.1-a, q.1+a), &[], m[0]); if self.r.p(0.3) { self.gold(q.0, y+1.5, q.1, 8, false) } } } } // stones to jump between
                    19 => { self.bx((px.0, px.1), (y-0.5, y), (c.1-0.5, c.1+0.5), m[0]); self.bx((c.0-0.5, c.0+0.5), (y-0.5, y), (pz.0, pz.1), m[0]); let s = (h*0.3).min(2.4); let k = self.r.n(6); self.relic((c.0, c.1), y+h-s*1.5, s, k); self.item("e", c.0, y, c.1, 5, false) } // two beams
                    _ => { let a = (w.min(d)*0.5-e-3.0).max(1.0); self.ms(2, (c.0-a, c.0+a), (y-10.0, y), (c.1-a, c.1+a), &[], if white { m[0] } else { CHECK }); self.gold(c.0, y, c.1, 18, true); for i in 0..4 { let g = i as f32*TAU/4.0+0.78; self.item("e", c.0+g.cos()*a*0.6, y, c.1+g.sin()*a*0.6, 2, false) } } } false } // an island
            9 => { let q = hv.min(3.2)*0.8; self.ms(7, (c.0-q, c.0+q), (y, y+h*0.56), (c.1-q, c.1+q), &[1.0, 1.0], k2); self.ms(7, (c.0-q, c.0+q), (y+h*0.44, y+h), (c.1-q, c.1+q), &[1.0, -1.0], k2); flood(self, 0.3) } // point to point
            10 => { let n = ((hu*2.0-3.0)/2.4) as i32; for i in 0..n { let u = -hu+2.2+i as f32*2.4; let f = (i as f32/(n-1).max(1) as f32*2.0-1.0).abs(); let q = 0.9+(hv-1.5)*f; let (a, b) = t.bx((u-0.25, u+0.25), (-hv, hv)); self.ms(1, a, (y, y+h), b, &[ax, if long { c.1 } else { c.0 }, q, y+(2.4+(h-2.8)*f).min(h-0.2)+0.0, 0.05], m[1]) } self.r.p(0.4) && flood(self, 0.28) } // frames that shrink, then grow
            11 => { if h < 4.4 { return flood(self, 0.35) } let n = 3+self.r.n(3); let b = [x.0+0.8, x.1-0.8, z.0+0.8, z.1-0.8]; let mut p = (x.0+2.5, z.0+2.5); for i in 0..n+3 { let e = 1.1; let q = 1.0+0.5*(i as f32).min((h-3.4)*2.0).floor(); self.ms(0, (p.0-e, p.0+e), (y+q-0.5, y+q), (p.1-e, p.1+e), &[], m[0]); if i as usize == n+2 { self.item("e", p.0, y+q, p.1, 5, true) } let a = self.r.r(0.0, 1.6); p = ((p.0+a.cos()*3.8).min(b[1]-e), (p.1+a.sin()*3.8).min(b[3]-e)) } false } // slabs in the air, one higher than the other
            12 => { let n = if big { 4 } else { 2 }; for i in 0..n { let u = (i as f32-(n-1) as f32*0.5)*3.6; let l = (hv-1.6).min(3.4); let (a, b) = t.bx((u-1.2, u+1.2), (-l, l)); self.sx(a, (y, y+1.5), b, if white { WHITE } else { STONE }); let (a, b) = t.bx((u-1.35, u+1.35), (-l-0.15, l+0.15)); let o = self.r.r(-0.6, 0.6); self.sx((a.0+if long { 0.0 } else { o }, a.1+if long { 0.0 } else { o }), (y+1.5, y+2.0), (b.0+if long { o } else { 0.0 }, b.1+if long { o } else { 0.0 }), k2); if self.r.p(0.4) { let q = t.at(u, 0.0); self.gold(q.0, y+2.0, q.1, 12, true) } } false } // where they were laid
            13 => { let e = 0.5; let mut u = -hu+2.0; while u < hu-1.5 { let mut k = y+h; let q = t.at(u, self.r.r(-hv+1.0, hv-1.0)); let l = self.r.r(0.5, h-2.2); while k > y+h-l { self.dx((q.0-e*0.3, q.0+e*0.3), (k-0.42, k), (q.1-e*0.12, q.1+e*0.12), CHROME); self.dx((q.0-e*0.12, q.0+e*0.12), (k-0.75, k-0.33), (q.1-e*0.3, q.1+e*0.3), CHROME); k -= 0.66 } if self.r.p(0.4) { self.ms(3, (q.0-0.5, q.0+0.5), (k-0.9, k+0.1), (q.1-0.5, q.1+0.5), &[], k2) } u += 1.3 } flood(self, 0.3) } // chains
            14 => { let n = ((h-2.6)*2.0).floor().clamp(2.0, 9.0) as i32; for i in 0..n { let u = -hu+1.5+i as f32*(hu*2.0-3.0)/n as f32; let (a, b) = t.bx((u, u+(hu*2.0-3.0)/n as f32), (-hv*0.5, hv*0.5)); self.sx(a, (y+h-0.5*(i+1) as f32, y+h-0.5*i as f32), b, WHITE); } self.r.p(0.5) && flood(self, 0.3) } // the stair is on the ceiling
            15 => { let s = (h*0.3).min(hv*0.45).min((h-1.4)/3.0).max(0.5); let k = self.r.n(6); self.relic(c, y, s, k); self.r.p(0.4) && flood(self, 0.3) }
            16 => { let n = (hu*2.0/3.4) as i32; for i in 0..n { let u = -hu+1.7+i as f32*3.4; for s in [-1.0f32, 1.0] { let q = t.at(u, s*(hv-0.7)); self.ms(10, (q.0-0.7, q.0+0.7), (y, y+h), (q.1-0.7, q.1+0.7), &[0.785], m[1]); let e = 0.95; self.ms(8, (q.0-e, q.0+e), (y+h*0.62-e, y+h*0.62+e), (q.1-e, q.1+e), &[1.0, 0.16], GOLD) } } self.r.p(0.6) && flood(self, 0.3) } // columns with gold rings
            21 => { for (i, j) in [(-0.5f32, -0.5f32), (0.5, -0.5), (-0.5, 0.5), (0.5, 0.5)] { let q = (half(c.0+i*(w-6.0)), half(c.1+j*(d-6.0))); let hh = half((h-1.2).min(5.0)); self.cage(q, 1.5, y, hh, CHROME); if self.r.p(0.6) { self.item("e", q.0, y, q.1, 4, false) } } false } // cages
            22 => { let p = self.under(r.c, r.n, 1); if p < 1 { return flood(self, 0.3) } let a = (w.min(d)*0.5-2.6).min(5.0); self.cut((c.0-a, c.0+a), (y-8.0, y+0.4), (c.1-a, c.1+a), 0.0, m[1], 1); let sq = 2.0; let l = 2.0*a-sq; let n = 16; for i in 0..n { let s = 0.6+i as f32*((4.0*l-1.2)/n as f32); let k = (s/l) as i32%4; let o = s%l-a+0.5*sq-sq*0.5; let e = a-sq*0.5; let q = match k { 0 => (o+sq*0.5, -e), 1 => (e, o+sq*0.5), 2 => (-o-sq*0.5, e), _ => (-e, -o-sq*0.5) }; let top = y-0.5*(i+1) as f32; let g = (sq*0.5+0.35, sq*0.5); let g = if k%2 == 0 { g } else { (g.1, g.0) }; self.bx((c.0+q.0-g.0, c.0+q.0+g.0), (top-0.5, top), (c.1+q.1-g.1, c.1+q.1+g.1), m[0]) } self.points.push(json!([c.0,y-5.5,c.1,12.0,1.9,3])); for i in 0..4 { let g = i as f32*TAU/4.0; self.item("e", c.0+g.cos()*1.3, y-8.0, c.1+g.sin()*1.3, 5, true) } self.gold(c.0, y-8.0, c.1, 30, true); false } // a stair down to where it is kept
            _ => { let n = (hu*2.0/2.6) as i32; for i in 0..n { let u = -hu+1.8+i as f32*2.6; let f = i as f32/n as f32; let (a, b) = t.bx((u-0.4, u+0.4), (-hv+1.8, hv-1.8)); self.ms(5, a, (y, y+(h-0.8)*(0.35+0.6*f)), b, &[ax, if i%2 == 0 { 1.0 } else { -1.0 }], m[1]) } self.r.p(0.5) && flood(self, 0.3) } } } } // slabs falling towards each other

    /// gold and emerald where it is hard to get at. The deeper, the more. Always something, never where you look first
    pub(super) fn treasure(&mut self, r: &Room, spots: &[(f32, f32)]) { let y = r.y(); let deep = r.l as f32; for q in spots.iter().copied() { let f = self.r.f(); if f < 0.36 { let n = 4+self.r.n(8) as i64; self.gold(q.0, y, q.1, n, false) } else if f < 0.40+0.08*deep { self.gold(q.0, y, q.1, 14+4*r.l as i64, true) } else if f < 0.44+0.12*deep { self.item("e", q.0, y, q.1, 2+r.l as i64, true) } else if f < 0.50+0.12*deep { self.item("h", q.0, y, q.1, 40, false) } else if r.l > 1 && f < 0.60+0.12*deep { self.item("a", q.0, y, q.1, 1, false) } } }

    /// a chest, turned towards `to`. What is in it is decided when it is opened, by how deep it stands
    pub(super) fn chest(&mut self, x: f32, y: f32, z: f32, to: P2, l: i32) { if self.near.iter().any(|g| x > g[0]-0.5 && x < g[1]+0.5 && z > g[4]-0.5 && z < g[5]+0.5 && y < g[3] && y+1.0 > g[2]) { return } let (dx, dz) = (to.0-x, to.1-z); let n = if dx.abs() > dz.abs() { (dx.signum(), 0.0) } else { (0.0, dz.signum()) }; self.chests += 1; let id = format!("c{}", self.chests); self.uses.push(json!({"id":id,"kind":"chest","p":[x,y+1.0,z],"n":[n.0,n.1],"l":l})) }
    /// one thing in every level that is not nailed down, as far from where you came in as there is. It is bait
    pub(super) fn idol(&mut self, l: i32, from: usize) { let f = self.far(from, l); let Some(id) = f.iter().copied().find(|i| { let r = &self.rooms[*i]; !r.special && r.n == (1, 1) && r.nf == 1 && r.pad == (0.0, 0.0) && r.busy.is_empty() && !matches!(r.th, "vault" | "stair" | "tight") }) else { return }; self.rooms[id].special = true; let r = self.rooms[id].clone(); let (c, y) = (r.mid(), r.y()); self.bx((c.0-1.5, c.0+1.5), (y-0.5, y+0.5), (c.1-1.5, c.1+1.5), CHROME); self.bx((c.0-0.4, c.0+0.4), (y+0.5, y+1.5), (c.1-0.4, c.1+0.4), GOLD); self.points.push(json!([c.0,y+3.2,c.1,9.0,2.2,3])); self.uses.push(json!({"id":format!("idol{l}"),"kind":"idol","l":l,"p":[c.0,y+1.5,c.1]})) }
    /// a room beside `a`, tried until it fits
    pub(super) fn next_of(&mut self, a: usize, l: i32, th: &'static str) -> Option<usize> { (0..60).find_map(|_| self.next(a, l, th)) }

    /// before a boss hall is built its place is kept: the ground under it for the holes, and no doors where its stairs are
    pub(super) fn claim(&mut self, id: usize, boss: i64, hp: f32, land: Option<(P2, (i32, i32))>) { let r = self.rooms[id].clone(); let pit = self.under(r.c, r.n, 5); let (x, z, y) = (r.x(), r.z(), r.y()); let c = r.mid(); for s in [(x.0-2.0, x.0+7.5), (x.1-7.5, x.1+2.0)] { self.keep.push([s.0, s.1, y, y+9.0, c.1-20.0, c.1+9.5]) } let _ = z; self.halls.push(Hall { id, boss, hp, pit, land }) }
    /// the hall of one of them. A stage in the middle, stairs for giants, holes with no end on every side of it, and nobody home the first time
    pub(super) fn arena(&mut self, a: &Hall) { let r = self.rooms[a.id].clone(); let (x, z, y, h) = (r.x(), r.z(), r.y(), r.h); let (cx, cz) = r.mid(); let top = y+h;
        self.o_rooms.push(json!({"b":[x.0,x.1,y,top,z.0,z.1],"rt":11.0,"m":[SLAB,LACQ,LACQ],"l":r.l,"th":"arena"})); self.near = self.gates.iter().filter(|g| hits(g, &[x.0, x.1, y, top, z.0, z.1])).copied().collect();
        // the holes. Never where a slide throws you in
        if a.pit > 1 { let safe = a.land.map(|(p, d)| { let e = (p.0+d.0 as f32*17.0, p.1+d.1 as f32*17.0); (p.0.min(e.0)-3.2, p.0.max(e.0)+3.2, p.1.min(e.1)-3.2, p.1.max(e.1)+3.2) }); let hole = |g: &mut Gen, hx: P2, hz: P2| { if let Some(s) = safe { if hx.0 < s.1 && hx.1 > s.0 && hz.0 < s.3 && hz.1 > s.2 { return } } let e = 0.7; g.abyss(hx, hz, y, a.pit, DARK, Some(GLOW)); for (p, q) in [((hx.0-e, hx.1+e), (hz.0-e, hz.0)), ((hx.0-e, hx.1+e), (hz.1, hz.1+e)), ((hx.0-e, hx.0), hz), ((hx.1, hx.1+e), hz)] { g.dx(p, (y, y+0.03), q, GOLD) } for (i, j) in [(0, 0), (0, 1), (1, 0), (1, 1)] { let q = (if i == 0 { hx.0-0.6 } else { hx.1+0.6 }, if j == 0 { hz.0-0.6 } else { hz.1+0.6 }); g.ms(7, (q.0-0.4, q.0+0.4), (y, y+1.9), (q.1-0.4, q.1+0.4), &[1.0, 1.0], CHROME) } };
            for s in [-1.0f32, 1.0] { let q = |u: f32, v: f32| ((cx+s*u).min(cx+s*v), (cx+s*u).max(cx+s*v)); hole(self, q(4.0, 11.5), (cz-19.5, cz-9.5)); hole(self, q(2.0, 11.5), (cz+9.5, cz+18.5)); } }
        // the stage: lacquer between gold edges, harlequin on top
        for (e, y0, y1, m) in [(7.0f32, 0.0f32, 2.0f32, LACQ), (6.0, 2.0, 5.0, CHROME), (5.0, 5.0, 8.0, LACQ)] { self.bx((cx-e, cx+e), (y+y0, y+y1), (cz-e, cz+e), m); for s in [-1.0f32, 1.0] { let g = e+0.12; self.dx((cx-g, cx+g), (y+y1-0.28, y+y1), (cz+s*e-0.12, cz+s*e+0.12), GOLD); self.dx((cx+s*e-0.12, cx+s*e+0.12), (y+y1-0.28, y+y1), (cz-g, cz+g), GOLD) } } self.dx((cx-4.8, cx+4.8), (y+8.0, y+8.04), (cz-4.4, cz+4.8), SLAB);
        self.steps('z', cz-20.0, cz-4.5, (cx-2.2, cx+2.2), y, y+8.0, CHROME); for s in [-1.0f32, 1.0] { let e = if s < 0.0 { x.0 } else { x.1 }; let q = |a: f32, b: f32| ((e-s*a).min(e-s*b), (e-s*a).max(e-s*b)); self.bx(q(0.0, 7.0), (y, y+8.0), (cz-7.0, cz+9.0), LACQ); self.dx(q(6.9, 7.12), (y+7.7, y+8.0), (cz-7.0, cz+9.0), GOLD); self.steps('z', cz-19.0, cz-7.0, q(1.0, 6.0), y, y+8.0, CHROME); let gx = e-s*3.0; for k in [-0.5f32, 3.0, 6.5] { self.gold(gx, y+8.0, cz+k, 24, true) } for k in 0..4 { let v = cz-5.5+k as f32*4.2; self.ms(7, q(5.9, 6.9), (y+8.0, y+10.6), (v-0.5, v+0.5), &[1.0, 1.0], CHROME) } }
        // four towers of a castle that is inside out, warm windows all the way up
        for (i, j) in [(-1.0f32, -1.0f32), (1.0, -1.0), (-1.0, 1.0), (1.0, 1.0)] { let q = (cx+i*14.0, cz+j*21.0); let t = y+h*0.62; if self.near.iter().any(|g| q.0-2.0 < g[1] && q.0+2.0 > g[0] && q.1-2.0 < g[5] && q.1+2.0 > g[4] && y < g[3]) { continue } self.ms(2, (q.0-1.7, q.0+1.7), (y-0.5, t), (q.1-1.7, q.1+1.7), &[], CHROME); self.ms(7, (q.0-2.5, q.0+2.5), (t, t+6.5), (q.1-2.5, q.1+2.5), &[1.0, 1.0], LACQ); for k in 0..3 { let e = 2.1; let u = y+3.0+k as f32*(t-y-3.0)/3.0; self.ms(8, (q.0-e, q.0+e), (u-e, u+e), (q.1-e, q.1+e), &[1.0, 0.22], GOLD); let v = q.1-j*1.72; self.dx((q.0-0.3, q.0+0.3), (u+1.4, u+2.9), (v-0.06, v+0.06), LAMP); let v = q.0-i*1.72; self.dx((v-0.06, v+0.06), (u+1.4, u+2.9), (q.1-0.3, q.1+0.3), LAMP) } self.points.push(json!([q.0-i*3.0,y+5.5,q.1-j*3.0,17.0,2.3,0])); }
        // the walls: ribs that turn as they go up, spikes between them, plates nobody can read
        for s in 0..4 { let (t, len) = wall(&r, s, 1); let n = 7; for i in 0..=n { let u = 1.2+(len-2.4)*i as f32/n as f32; let q = t.at(u, 0.6); self.ms(10, (q.0-0.62, q.0+0.62), (y, top-8.0), (q.1-0.62, q.1+0.62), &[if i%2 == 0 { 5.5 } else { -5.5 }], if i%2 == 0 { CHROME } else { GOLD }); if i == n { continue } let v = u+(len-2.4)/n as f32*0.5; let mut plate = |g: &mut Gen, u: P2, k: P2, v: P2, m: i32| { let (p, q) = t.bx(u, v); if !g.near.iter().any(|b| hits(b, &[p.0, p.1, y+k.0, y+k.1, q.0, q.1])) { g.dx(p, (y+k.0, y+k.1), q, m) } };
                // between two ribs: a base, tall panels in frames, a narrow line of light between the storeys
                let e = (len-2.4)/n as f32*0.5-0.75; plate(self, (v-e, v+e), (0.0, 0.7), (0.0, 0.28), STONE); for k in 0..4 { let b = 1.0+k as f32*4.6; for s in [-1.0f32, 1.0] { let q = if s > 0.0 { (0.12, e) } else { (-e, -0.12) }; plate(self, (v+q.0, v+q.1), (b, b+3.9), (0.0, 0.10), GOLD); plate(self, (v+q.0+0.1, v+q.1-0.1), (b+0.1, b+3.8), (0.10, 0.16), SLAB); plate(self, (v+q.0+0.35, v+q.1-0.35), (b+0.35, b+3.55), (0.16, 0.2), LACQ) } if k == 1 || k == 3 { plate(self, (v-e, v+e), (b+4.2, b+4.28), (0.0, 0.12), GLOW) } } } }
        // the ribs carry a vault of nine bays
        for i in 0..3 { for k in 0..3 { let (w, d) = ((x.1-x.0)/3.0, (z.1-z.0)/3.0); let p = (x.0+w*i as f32, z.0+d*k as f32); self.mass.push(json!({"k":14,"b":[p.0,p.0+w,top-9.0,top,p.1,p.1+d],"p":[top-9.0,w*0.5,8.6,d*0.5,0.0],"m":LACQ})) } } for i in 1..3 { for k in 1..3 { let q = (x.0+(x.1-x.0)/3.0*i as f32, z.0+(z.1-z.0)/3.0*k as f32); if a.land.is_some_and(|(p, d)| { let (u, v) = ((q.0-p.0)*d.0 as f32+(q.1-p.1)*d.1 as f32, (q.0-p.0)*d.1 as f32-(q.1-p.1)*d.0 as f32); u > -4.0 && u < 17.0 && v.abs() < 4.2 }) { continue } self.ms(2, (q.0-0.8, q.0+0.8), (y-0.5, top-8.4), (q.1-0.8, q.1+0.8), &[], CHROME) } }
        // two of them, on the galleries at the sides, where the light is
        for s in [-1.0f32, 1.0] { let px = if s < 0.0 { x.0+3.0 } else { x.1-3.0 }; self.relic((px, cz-4.2), y+8.0, 1.5, a.boss as usize+(s > 0.0) as usize*2); self.points.push(json!([px-s*2.4,y+12.4,cz+1.0,13.0,2.6,0])) }
        self.item("e", cx, y+8.0, cz+3.5, 14, true); for (u, v) in [(-13.2f32, 21.0f32), (13.2, 21.0), (13.2, -21.5), (-13.2, -21.5)] { self.item("e", cx+u, y, cz+v, 8, true) }
        self.points.push(json!([cx,y+14.5,cz-3.0,30.0,2.6,3])); self.points.push(json!([cx,y+12.0,cz-9.0,18.0,1.7,0])); for (u, v) in [(-15.0f32, 0.0f32), (15.0, 0.0), (0.0, 21.0), (-9.0, -21.5), (9.0, -21.5)] { self.points.push(json!([cx+u,y+if u.abs() == 15.0 { 10.5 } else { 3.4 },cz+v,20.0,2.5,3])) } self.points.push(json!([cx,top-3.0,cz,48.0,1.3,3]));
        self.bosses.push(json!({"id":a.boss,"scale":if a.boss == 1 { 5 } else { 1 },"name":"","p":[cx,y+8.0,cz+1.0],"home":[[x.0,x.1],[z.0,z.1]],"floor":y,"hp":a.hp})); }
}
