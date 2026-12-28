//! The rooms people would recognise. Vitruvian designs them: a hundred interiors as books of rules, merged where two of them meet.
//! Nothing about architecture is decided here. This only asks for a room of a size, says where the doors are, and builds what comes back out of the dungeon's own solids.
//! One rule is broken on purpose, and the engine says so every time: there are no railings. Whoever built this did not care if you fell.
use super::*; use super::deep::*; use super::places::*; use vitruvian::{form, insides::{self, Piece, Stuff}, math, venue::{self, Part, Shape, Site, Venue}};
/// Continuous depth affinity for every Vitruvian interior family:
/// `(centre_depth_m, spread_m, base_weight)`. No hard level walls — families
/// fade smoothly across depth and reinforce neighboring architectural families.
const FAMILY_DEPTH: [(f32, f32, f32); 14] = [
    (60.0, 130.0, 1.45),  // 0: water (waterparks, baths, pools, cisterns)
    (65.0, 95.0, 1.10),   // 1: mall (atriums, arcades, courts)
    (115.0, 90.0, 0.85),  // 2: office (yellow halls, control rooms)
    (65.0, 95.0, 1.10),   // 3: hotel (lobbies, ballrooms, stairwells)
    (95.0, 110.0, 1.15),  // 4: play (playgrounds, slide rooms, ball-steps)
    (125.0, 95.0, 0.95),  // 5: station (grand terminals, metros, platforms)
    (135.0, 95.0, 0.85),  // 6: care (theatres, labs, clinics, schools)
    (95.0, 125.0, 1.25),  // 7: garden (winter gardens, greenhouses, parks)
    (130.0, 105.0, 1.00), // 8: gallery (white galleries, enfilades, aquariums)
    (205.0, 110.0, 1.15), // 9: sacred (naves, throne halls, temples, crypts)
    (195.0, 105.0, 1.00), // 10: works (turbines, boilers, water-works)
    (185.0, 105.0, 0.90), // 11: stacks (archives, record halls, lost property)
    (175.0, 135.0, 1.25), // 12: dream (citadels, hanging gardens, pool palaces)
    (55.0, 115.0, 1.25),  // 13: condo (penthouses, villas, marble baths)
];

pub(super) fn is(th: &str) -> bool { th != "library" && insides::INSIDES.iter().any(|i| i.id == th) }

/// Choose a Vitruvian interior family continuously from vertical depth (metres
/// below start) and optional neighbouring interior theme, without discrete level walls.
pub(super) fn pick_family(depth_m: f32, near: Option<&str>, rng: &mut Rng) -> usize {
    let near_fam = near.filter(|t| is(t)).map(|t| insides::inside(t).family);
    let mut weights = [0.0f32; 14];
    let mut total = 0.0f32;
    for (f, &(center, spread, base)) in FAMILY_DEPTH.iter().enumerate() {
        let delta = (depth_m - center) / spread;
        let mut w = base / (1.0 + delta * delta);
        if let Some(nf) = near_fam {
            if f == nf {
                w *= 1.55;
            } else if (f + 1) % 14 == nf || (nf + 1) % 14 == f {
                w *= 1.25;
            }
        }
        weights[f] = w;
        total += w;
    }
    let mut q = rng.f() * total;
    for (f, &w) in weights.iter().enumerate() {
        if q <= w {
            return f;
        }
        q -= w;
    }
    0
}

/// Choose a Vitruvian interior theme continuously from vertical depth and neighbour.
pub(super) fn pick_at(depth_m: f32, near: Option<&str>, avoid: Option<&str>, rng: &mut Rng) -> &'static str {
    let f = pick_family(depth_m, near, rng);
    let mut all: Vec<&'static str> = insides::INSIDES
        .iter()
        .filter(|i| i.family == f && is(i.id) && Some(i.id) != avoid)
        .map(|i| i.id)
        .collect();
    if all.is_empty() {
        all = insides::INSIDES.iter().filter(|i| is(i.id)).map(|i| i.id).collect();
    }
    all[rng.n(all.len())]
}
/// how high such a room wants to be
pub(super) fn high(th: &str, n: (f32, f32), most: f32, seed: u64) -> Option<f32> { is(th).then(|| form::height(insides::inside(th), n.0 as f64, n.1 as f64, most as f64, &mut math::Rng::new(seed)).max(3.2) as f32) }
fn mat(s: Stuff) -> i32 { match s { Stuff::Concrete => CONC, Stuff::White => WHITE, Stuff::Dark => DARK, Stuff::Steel => STEEL, Stuff::Wood => PLY, Stuff::Stone => STONE, Stuff::Gold => GOLD, Stuff::Books => BOOKS, Stuff::Chrome => CHROME, Stuff::Lamp => LAMP, Stuff::LampCool => 50, Stuff::LampRed => 51, Stuff::LampPurple => 52, Stuff::LampWhite => 53, Stuff::LampGreen => 54, Stuff::LampAmber => 55, Stuff::LampCyan => 56, Stuff::Red => 28, Stuff::Blue => 29, Stuff::Yellow => 30, Stuff::Green => 31, Stuff::Mat => 32, Stuff::Hay => 33, Stuff::Soil => 34, Stuff::Check => 35, Stuff::Pane => 36, Stuff::Carpet => 37, Stuff::Ornate => 38, Stuff::Paper => 39, Stuff::Sick => 40, Stuff::Grid => 41, Stuff::Triangles => 42, Stuff::Grass => 43, Stuff::Asphalt => 44, Stuff::Brick => 45, Stuff::Rust => 46, Stuff::PoolTile => 47 } }
/// white is tile only where there is water or illness; everywhere else it is old plaster
fn worn(s: Stuff, th: &str) -> i32 { if s == Stuff::White && !matches!(insides::FAMILIES[insides::inside(th).family].0, "water" | "care") { 48 } else { mat(s) } }
pub(super) fn stuff(th: &str) -> [i32; 3] { let s = insides::inside(th).stuff; [worn(s[0], th), worn(s[1], th), worn(s[2], th)] }
/// before the lights go out you can see where you are: the darkest rooms keep some light, less of it further down. What the lever takes away has to be there first
fn seen(th: &str, l: i32) -> f32 { let l0 = { let q = insides::inside(th).light; ((q.0+q.1)*0.5) as f32 }; let k = if l >= 3 { 0.26 } else { 0.38 }; ((k+(1.0-k)*l0)/l0.max(0.05)).min(4.5) }

impl Gen {
    pub(super) fn pick(&mut self, l: i32) -> &'static str {
        let base_depth = match l.clamp(1, 3) {
            1 => 36.0,
            2 => 122.0,
            _ => 216.0,
        };
        let depth_m = (base_depth + self.r.r(-34.0, 34.0)).max(0.0);
        pick_at(depth_m, None, None, &mut self.r)
    }
    /// climb, pass it, slide down on the other side: a chamber with a stair to its roof, a way out up there, and the next places in a row below
    pub(super) fn promenade(&mut self, l: i32, from: usize, places: &[&'static str]) -> Vec<usize> { let mut all = vec![]; let mut a = from; let first = places[0];
        for _ in 0..8 { if self.rooms[a].th == first { break } if let Some(b) = self.next(a, l, first) { all.push(b); a = b } }
        let nf = 3; if let Some(w) = (0..6).find_map(|_| self.deep(a, l, first, nf, false)) { all.push(w); let n = self.wells.len()-1; self.wells[n].kind = 98; self.wells[n].pit = 0; if let Some(t) = self.branch(w, nf-1, l) { self.rooms[t].th = first; all.push(t); a = t; for n in [(2, 3), (3, 2), (2, 2), (1, 2)] { if let Some(c) = self.drop(t, 2, places[1], n, "water", false, l) { all.push(c); a = c; break } } } }
        for th in places[1..].iter().copied() { for k in 0..60 { if let Some(b) = self.next(a, l, th) { all.push(b); a = b; if k > 40 || self.rooms[b].pad == (0.0, 0.0) { break } } } } all }

    /// ask Vitruvian for this room and build it. Returns whether there is water in it, and where on its floor something may stand
    pub(super) fn programme(&mut self, r: &Room, th: &'static str) -> (bool, Vec<(f32, f32)>) { let (x, z, y, h) = (r.x(), r.z(), r.y(), r.h); let mut keep: Vec<[f64; 4]> = vec![]; let mut add = |a: f32, b: f32, c: f32, d: f32| { let q = [(a-x.0).max(0.0) as f64, (b-x.0).min(x.1-x.0) as f64, (c-z.0).max(0.0) as f64, (d-z.0).min(z.1-z.0) as f64]; if q[1] > q[0] && q[3] > q[2] { keep.push(q) } };
        for g in self.near.iter().filter(|g| g[2] < y+1.0 && g[3] > y) { add(g[0], g[1], g[4], g[5]) }
        for l in &r.land { let (dx, dz) = (l.2 as f32, l.3 as f32); let e = (l.0+dx*13.4, l.1+dz*13.4); add(l.0.min(e.0)-if dx == 0.0 { 4.6 } else { 4.0 }, l.0.max(e.0)+if dx == 0.0 { 4.6 } else { 4.0 }, l.1.min(e.1)-if dz == 0.0 { 4.6 } else { 4.0 }, l.1.max(e.1)+if dz == 0.0 { 4.6 } else { 4.0 }) }
        // where a pipe runs through the room, or begins on its deck
        for s in &self.slides { let p: Vec<[f32; 3]> = s["pts"].as_array().into_iter().flatten().map(|p| [p[0].as_f64().unwrap_or(0.0) as f32, p[1].as_f64().unwrap_or(0.0) as f32, p[2].as_f64().unwrap_or(0.0) as f32]).collect(); for w in p.windows(2) { let (a, b) = (w[0], w[1]); let q = [a[0].min(b[0]), a[0].max(b[0]), a[2].min(b[2]), a[2].max(b[2])]; if a[1].min(b[1]) < y+h && a[1].max(b[1])+4.0 > y && q[0] < x.1+1.0 && q[1] > x.0-1.0 && q[2] < z.1+1.0 && q[3] > z.0-1.0 { let along = q[1]-q[0] > q[3]-q[2]; let (u, v) = if along { (5.0, 2.9) } else { (2.9, 5.0) }; add(q[0]-if w[0] == p[0] { u } else { 2.9 }, q[1]+if w[0] == p[0] { u } else { 2.9 }, q[2]-if w[0] == p[0] { v } else { 2.9 }, q[3]+if w[0] == p[0] { v } else { 2.9 }) } } }
        let other: Vec<&'static str> = r.links.iter().map(|q| self.rooms[q.0].th).filter(|t| *t != th && is(t)).collect(); let guest = if other.is_empty() { None } else { Some(other[self.r.n(other.len())].to_string()) };
        let head = self.cuts.iter().filter_map(|c| { let q = |i: usize| c["b"][i].as_f64().unwrap_or(0.0) as f32; if c["ax"] != 1 && q(0) < x.1+0.5 && q(1) > x.0-0.5 && q(4) < z.1+0.5 && q(5) > z.0-0.5 && (q(2)-y).abs() < 1.2 { Some(q(3)-y) } else { None } }).fold(2.6, f32::max);
        let site = Site { width: (x.1-x.0) as f64, depth: (z.1-z.0) as f64, height: h as f64, keep, inside: th.into(), guest, step: 0.5, head: head as f64, guards: false, dig: r.land.is_empty(), seed: self.r.0 }; let _ = self.r.f(); let v = venue::solve(&site); let wet = self.raise(&v, (x.0, y, z.0), r);
        // free floor, the places furthest from the middle first: a room of any shape has its own corners
        let mut at: Vec<(f32, f32)> = vec![]; if let Some(f) = &v.form { let mut all = vec![]; for i in 0..60 { let (a, b) = (self.r.r(1.0, x.1-x.0-1.0) as f64, self.r.r(1.0, z.1-z.0-1.0) as f64); let clear = [(0.0, 0.0), (0.9, 0.0), (-0.9, 0.0), (0.0, 0.9), (0.0, -0.9)].iter().all(|q| !f.outside(a+q.0, b+q.1)) && !site.keep.iter().any(|k| a > k[0] && a < k[1] && b > k[2] && b < k[3]) && !v.parts.iter().any(|p| (p.solid && p.b[2] < 1.8 && p.b[3] > 0.1 || p.shape == Shape::Cut) && !matches!(p.shape, Shape::Slant | Shape::Bore) && a > p.b[0]-0.6 && a < p.b[1]+0.6 && b > p.b[4]-0.6 && b < p.b[5]+0.6); if clear { let q = f.outside(site.width*0.5, site.depth*0.5); all.push((if q { i as f64 } else { -(a-site.width*0.5).hypot(b-site.depth*0.5) }, a as f32+x.0, b as f32+z.0)) } } all.sort_by(|a, b| a.0.total_cmp(&b.0)); for q in all { if at.iter().all(|p| (p.0-q.1).hypot(p.1-q.2) > 3.0) { at.push((q.1, q.2)) } if at.len() > 7 { break } } }
        if at.is_empty() { at.push(r.mid()) } (wet, at) }
    /// one thing on its own, `e` metres to each side
    pub(super) fn single(&mut self, th: &str, what: Piece, c: (f32, f32), y: f32, e: f32, h: f32, r: &Room) { let site = Site { width: e as f64*2.0, depth: e as f64*2.0, height: h as f64, keep: vec![], inside: th.into(), guest: None, step: 0.5, head: 2.6, guards: false, dig: false, seed: self.r.0 }; let _ = self.r.f(); let v = venue::single(&site, what); self.raise(&v, (c.0-e, y, c.1-e), r); }

    /// typed parts become the dungeon's solids, trim, lamps and loot
    fn raise(&mut self, v: &Venue, o: (f32, f32, f32), r: &Room) -> bool {
        for p in &v.parts { self.part(p, o, r.th) }
        let lit = seen(r.th, r.l) as f64; for l in &v.lamps { let q = [l.at[0] as f32+o.0, l.at[1] as f32+o.1, l.at[2] as f32+o.2]; if l.point { self.points.push(json!([q[0],q[1],q[2],l.half[0],l.power*1.25*lit,l.tint,1])) } else { let mut v = json!([q[0],q[1],q[2],l.half[0],l.half[1],l.power*2.6*lit,l.tint]); if l.bare { v.as_array_mut().unwrap().push(json!(1)) } self.panels.push(v) } }
        let c = r.mid(); let mut some = 0; for s in &v.spots { let q = [s.at[0] as f32+o.0, s.at[1] as f32+o.1, s.at[2] as f32+o.2]; if !self.r.p([0.25, 0.4, 0.6, 0.85][s.worth.min(3)]) || some > 14 { continue } some += 1; let chest = s.worth > 1 && self.r.p(if s.back { 0.45 } else { 0.18 }); if chest { self.chest(q[0], q[1], q[2], c, r.l) } else if self.r.p(0.25+0.1*s.worth as f32) { let vein = self.r.p(0.4); self.item("e", q[0], q[1], q[2], 1+s.worth as i64*2, vein) } else { let vein = self.r.p(0.3); self.gold(q[0], q[1], q[2], 4+4*s.worth as i64, vein) } }
        for w in &v.water { let b = [w[0] as f32+o.0, w[1] as f32+o.0, w[2] as f32+o.2, w[3] as f32+o.2]; self.water.push(json!({"b":b,"y":w[4] as f32+o.1,"k":0})) } !v.water.is_empty() }

    /// one part of Vitruvian's, `o` away from where it was drawn
    pub(super) fn part(&mut self, p: &Part, o: (f32, f32, f32), th: &str) {
        let b = |i: usize, o: f32| (p.b[i] as f32+o, p.b[i+1] as f32+o); let (x, y, z) = (b(0, o.0), b(2, o.1), b(4, o.2)); let m = worn(p.stuff, th); let (w, d, h) = (x.1-x.0, z.1-z.0, y.1-y.0); let q: Vec<f32> = p.p.iter().map(|v| *v as f32).collect();
        let slim = w.min(d) < 0.7 || p.shape == Shape::Ring && q[1] < 0.16; let k = match p.shape { Shape::Pillar => 2, Shape::Egg => 3, Shape::Drum => 4, Shape::Ramp => 5, Shape::Ring => 8, Shape::Spike => 7, _ => 0 };
        let mut own = |k: i32, q: [f32; 5]| self.mass.push(json!({"k":k,"b":[x.0,x.1,y.0,y.1,z.0,z.1],"p":q,"m":m}));
        match p.shape {
            Shape::Cut => self.cut(x, y, z, 0.0, m, 1),
            Shape::Ladder => self.climb.push(json!([x.0,x.1,y.0,y.1,z.0,z.1,q[0],q[1]])),
            Shape::Arch => { let e = if q[0] == 0.0 { o.2 } else { o.0 }; own(1, [q[0], q[1]+e, q[2], q[3]+o.1, q[4]]) }
            Shape::Slant => own(11, [q[0], q[1], q[2], q[3]+q[0]*o.0+q[1]*o.1+q[2]*o.2, 0.0]),
            Shape::Bore => { let (u, v) = match q[0] as i32 { 0 => (o.2, o.1), 1 => (o.0, o.2), _ => (o.0, o.1) }; own(12, [q[0], q[1]+u, q[2]+v, q[3], q[4]]) }
            Shape::Bowl => own(13, [q[0]+o.1, q[1], q[2], q[3], 0.0]),
            Shape::Groin => own(14, [q[0]+o.1, q[1], q[2], q[3], 0.0]),
            Shape::Wave => { let e = if q[0] == 0.0 { o.0 } else { o.2 }; own(15, [q[0], q[1]+o.1, q[2], q[3], q[4]-e/q[3]]) }
            Shape::Block if !p.solid || w.min(d) < 0.3 && h < 1.7 || h < 0.3 && y.0 > o.1 => self.dx(x, y, z, m),
            Shape::Block => self.bx(x, y, z, m),
            // too fine for the walls' own grid: drawn as the round thing it is
            _ if slim || !p.solid || h < 0.6 => self.props.push(json!([k,x.0,x.1,y.0,y.1,z.0,z.1,q[0],q[1],m])),
            _ => self.mass.push(json!({"k":k,"b":[x.0,x.1,y.0,y.1,z.0,z.1],"p":[q[0],q[1]],"m":m})) } }

    /// windows between two chambers that share a wall: you see where you could go, or what is coming, and nobody fits through
    pub(super) fn windows(&mut self) { let cells: Vec<(C, usize)> = { let mut l: Vec<_> = self.occ.iter().filter(|e| *e.1 != RES).map(|e| (*e.0, *e.1)).collect(); l.sort(); l }; let well: Vec<usize> = self.wells.iter().map(|w| w.id).collect(); let fit = |r: &Room, i: usize| !r.special && r.pad == (0.0, 0.0) && !well.contains(&i) && !matches!(r.th, "stair" | "arena" | "vault" | "hall" | "tight" | "lava");
        for (c, a) in cells { for d in [(1, 0), (0, 1)] { let Some(&b) = self.occ.get(&(c.0+d.0, c.1, c.2+d.1)) else { continue }; if b == RES || a == b { continue } let (ra, rb) = (self.rooms[a].clone(), self.rooms[b].clone()); if ra.l != rb.l || ra.c.1 != c.1 || rb.c.1 != c.1 || !fit(&ra, a) || !fit(&rb, b) || ra.busy.contains(&(c.0, c.2)) || rb.busy.contains(&(c.0+d.0, c.2+d.1)) || !self.r.p(0.34) { continue }
            let (e, mid) = Self::line(c, d); let y = c.1 as f32*S; let w = self.r.r(1.2, 3.4); let sill = if self.r.p(0.3) { 0.5 } else { 1.0 }; let top = (ra.h.min(rb.h)-0.7).min(self.r.r(2.6, 5.0)); if top-sill < 1.2 { continue }
            let put = |u: P2, v: P2| if d.0 != 0 { (u, v) } else { (v, u) }; let (x, z) = put((e-3.0, e+3.0), (mid-w-0.4, mid+w+0.4)); if self.gates.iter().chain(&self.keep).any(|g| x.0 < g[1] && x.1 > g[0] && y < g[3] && y+2.3 > g[2] && z.0 < g[5] && z.1 > g[4]) { continue }
            let (x, z) = put((e-2.0, e+2.0), (mid-w, mid+w)); self.gates.push([x.0, x.1, y+0.1, y+2.3, z.0, z.1]); let (x, z) = put((e-1.05, e+1.05), (mid-w, mid+w)); self.cut(x, (y+sill, y+top), z, 0.0, STEEL, if d.0 != 0 { 0 } else { 2 }); let (x, z) = put((e-0.25, e+0.25), (mid-w, mid+w)); self.panes.push(json!([x.0,x.1,y+sill,y+top,z.0,z.1]));
            let metal = if programme_warm(ra.th) { Stuff::Wood } else { Stuff::Steel }; let l = form::window(w as f64*2.0, (top-sill) as f64, 0.24, metal, &mut math::Rng::new(self.r.0)); let _ = self.r.f(); for p in l { let q = |i: usize| p.b[i] as f32; let (x, z) = put((e-0.12+q(4), e-0.12+q(5)), (mid-w+q(0), mid-w+q(1))); self.dx(x, (y+sill+q(2), y+sill+q(3)), z, mat(p.stuff)) } } } }

    /// every light hangs from something, stands on something or is held by a wall. What nothing can hold shines without a lamp to see
    pub(super) fn lights(&mut self, wings: &[usize]) { let g = Grid::new(json!({"rooms":self.o_rooms,"cuts":self.cuts,"solids":self.solids,"slides":self.slides,"mass":self.mass})); let full = |p: [f32; 3]| g.solid((p[0]*2.0).floor() as i32, (p[1]*2.0).floor() as i32, (p[2]*2.0).floor() as i32); let mut out = vec![];
        for l in &self.points { if l.get(6).is_some() || l[5] == 2 { continue } let p = [l[0].as_f64().unwrap() as f32, l[1].as_f64().unwrap() as f32, l[2].as_f64().unwrap() as f32]; if full(p) { continue } let go = |d: [f32; 3], max: f32| { let mut t = 0.0; while t < max { if full([p[0]+d[0]*t, p[1]+d[1]*t, p[2]+d[2]*t]) { return Some(t as f64) } t += 0.1 } None };
            let side = [[1.0f32, 0.0], [-1.0, 0.0], [0.0, 1.0], [0.0, -1.0]].into_iter().filter_map(|d| go([d[0], 0.0, d[1]], 1.6).map(|t| ([d[0] as f64, d[1] as f64], t))).min_by(|a, b| a.1.total_cmp(&b.1)); let metal = if l[5] == 0 { Stuff::Gold } else { Stuff::Steel };
            out.extend(form::fitting([p[0] as f64, p[1] as f64, p[2] as f64], go([0.0, 1.0, 0.0], 14.0), side, go([0.0, -1.0, 0.0], 6.0), metal)) }
        for p in &out { self.part(p, (0.0, 0.0, 0.0), "warehouse") } drop(g);
        if !wings.is_empty() {
            let finished = Grid::new(json!({"rooms":self.o_rooms,"cuts":self.cuts,"solids":self.solids,"slides":self.slides,"mass":self.mass,"panes":self.panes}));
            self.stock_wings(wings, &finished);
        } }
}
/// rooms whose windows are made of wood
fn programme_warm(th: &str) -> bool { matches!(th, "library" | "castle") || is(th) && matches!(insides::FAMILIES[insides::inside(th).family].0, "hotel" | "condo" | "stacks" | "garden") }
