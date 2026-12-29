//! Project multi-storey Vitruvian floor plans (`parti::solve`) onto the dungeon
//! lattice and attach true organic 3D megastructure wings via
//! `vitruvian::graph3d::grow_from_anchors`. Nothing is locked to flat single
//! levels or hardcoded 10 m / 12 m grids: organic annexes emit non-square
//! composite rooms, varied split-level elevations, cyclic exploration loops,
//! and all five Vitruvian connector assemblies (framed corridors, walkable
//! ramps, short stair flights, switchback staircases, and caged ladder shafts).
use super::*;
use vitruvian::{graph3d, math, model::Mat, parti};

const RING: [(i32, i32); 4] = [(1, 0), (0, 1), (-1, 0), (0, -1)];
pub(super) const MAX_WING_ROOMS: usize = 72;
const MAX_LATTICE_WING_ROOMS: usize = 48;

pub(super) struct OrganicRoom {
    pub bounds: [f32; 6],
    pub level: i32,
}

pub(super) struct OrganicWingSummary {
    pub rooms: Vec<OrganicRoom>,
    pub connectors: usize,
    pub cycle_edges: usize,
    pub connector_kinds: u8,
}

struct Bay {
    parent: usize,
    direction: usize,
    /// Vertical storey delta from parent: `0` same floor, `1` up, `-1` down.
    dy: i32,
    large: bool,
    /// Preferred rectangular orientation from the Vitruvian parti polygon.
    along_x: bool,
    elongated: bool,
    depth: usize,
}

fn bounds(pts: &[math::V2]) -> (f64, f64) {
    let (mut x0, mut x1, mut y0, mut y1) = (f64::MAX, f64::MIN, f64::MAX, f64::MIN);
    for p in pts {
        x0 = x0.min(p.x);
        x1 = x1.max(p.x);
        y0 = y0.min(p.y);
        y1 = y1.max(p.y);
    }
    ((x1 - x0).max(0.0), (y1 - y0).max(0.0))
}

fn dir_between(from: math::V2, to: math::V2) -> usize {
    let (dx, dz) = (to.x - from.x, to.y - from.y);
    if dx.abs() >= dz.abs() {
        usize::from(dx < 0.0)
    } else {
        2 + usize::from(dz < 0.0)
    }
}

/// Solve a multi-storey Vitruvian architectural parti and project its gate
/// spanning tree (including vertical storey transitions around `p.hub`).
/// Parent indices refer to the projected tree, never to the solver's cell IDs.
fn plan(seed: u64, beds: usize) -> Vec<Bay> {
    let lock = vec![None; parti::GRAMMAR.families.len()];
    let Some(p) = parti::solve(&lock, beds.clamp(2, 6), 1.0, 3.2, &mut math::Rng::new(seed)) else {
        return vec![];
    };
    let root = p.edges[p.entry].a;
    let (rw, rd) = bounds(&p.cells[root].c);
    let mut seen = HashSet::from([root]);
    let mut queue = VecDeque::from([(root, 0usize, 0usize)]);
    let mut bays = vec![Bay {
        parent: 0,
        direction: seed as usize % 4,
        dy: 0,
        large: true,
        along_x: rw >= rd,
        elongated: rw.max(rd) > rw.min(rd).max(0.1) * 1.25,
        depth: 0,
    }];
    let mut storey_anchor: HashMap<usize, (usize, usize, math::V2)> = HashMap::new();
    let hub = p.hub.0;
    let record_anchor = |map: &mut HashMap<usize, (usize, usize, math::V2)>,
                         storey: usize,
                         bay_idx: usize,
                         depth: usize,
                         center: math::V2| {
        let d = (center.x - hub.x).hypot(center.y - hub.y);
        match map.get(&storey) {
            Some(&(_, _, prev)) if (prev.x - hub.x).hypot(prev.y - hub.y) <= d => {}
            _ => {
                map.insert(storey, (bay_idx, depth, center));
            }
        }
    };
    record_anchor(
        &mut storey_anchor,
        p.cells[root].storey,
        0,
        0,
        parti::middle(&p.cells[root].c),
    );

    let expand_storey = |queue: &mut VecDeque<(usize, usize, usize)>,
                             seen: &mut HashSet<usize>,
                             bays: &mut Vec<Bay>,
                             anchors: &mut HashMap<usize, (usize, usize, math::V2)>| {
        while let Some((cell, parent, depth)) = queue.pop_front() {
            let c = parti::middle(&p.cells[cell].c);
            let s = p.cells[cell].storey;
            for gate in &p.gates {
                let e = &p.edges[gate.edge];
                let j = if e.a == cell {
                    e.b
                } else if e.b == cell {
                    e.a
                } else {
                    continue;
                };
                if j >= p.cells.len() || p.cells[j].storey != s || !seen.insert(j) {
                    continue;
                }
                let target = &p.cells[j].c;
                let t = parti::middle(target);
                let (w, d) = bounds(target);
                let bay_idx = bays.len();
                queue.push_back((j, bay_idx, depth + 1));
                bays.push(Bay {
                    parent,
                    direction: dir_between(c, t),
                    dy: 0,
                    large: parti::area(target).abs() >= 15.0,
                    along_x: w >= d,
                    elongated: w.max(d) > w.min(d).max(0.1) * 1.25,
                    depth: depth + 1,
                });
                record_anchor(anchors, s, bay_idx, depth + 1, t);
            }
        }
    };

    expand_storey(&mut queue, &mut seen, &mut bays, &mut storey_anchor);

    // Bridge additional storeys produced by Vitruvian's multi-storey parti around `p.hub`.
    let vertical_sign = if (seed >> 7) & 1 == 0 { 1 } else { -1 };
    for s in 1..p.floors {
        let Some(&(parent_bay, parent_depth, parent_mid)) = storey_anchor.get(&(s - 1)) else {
            continue;
        };
        let next_cell = (0..p.cells.len())
            .filter(|&j| p.cells[j].storey == s && !seen.contains(&j))
            .min_by(|&a, &b| {
                let ma = parti::middle(&p.cells[a].c);
                let mb = parti::middle(&p.cells[b].c);
                (ma.x - hub.x)
                    .hypot(ma.y - hub.y)
                    .total_cmp(&(mb.x - hub.x).hypot(mb.y - hub.y))
            });
        let Some(j) = next_cell else { continue };
        seen.insert(j);
        let target = &p.cells[j].c;
        let t = parti::middle(target);
        let (w, d) = bounds(target);
        let bay_idx = bays.len();
        bays.push(Bay {
            parent: parent_bay,
            direction: dir_between(parent_mid, t),
            dy: vertical_sign,
            large: parti::area(target).abs() >= 15.0,
            along_x: w >= d,
            elongated: w.max(d) > w.min(d).max(0.1) * 1.25,
            depth: parent_depth + 1,
        });
        record_anchor(&mut storey_anchor, s, bay_idx, parent_depth + 1, t);
        queue.push_back((j, bay_idx, parent_depth + 1));
        expand_storey(&mut queue, &mut seen, &mut bays, &mut storey_anchor);
    }
    bays
}

impl Gen {
    /// Attach a room horizontally on the same floor, allowing rectangular
    /// galleries (`2x1`/`1x2`) and double-height grand halls (`nf = 2`) when
    /// Vitruvian's height proportions call for them.
    fn annex_flat(&mut self, from: usize, bay: &Bay, th: &'static str, seed: u64) -> Option<usize> {
        let r = self.rooms[from].clone();
        let d = bay.direction;
        let rect_a = if bay.along_x { (2, 1) } else { (1, 2) };
        let rect_b = (rect_a.1, rect_a.0);
        let sizes: &[(i32, i32)] = if bay.large {
            &[(2, 2), rect_a, rect_b, (1, 1)]
        } else if bay.elongated {
            &[rect_a, (1, 1)]
        } else {
            &[(1, 1)]
        };
        // Prefer the architect's bearing, then either turn, then back.
        for side in [d, d ^ 2, d ^ 3, d ^ 1] {
            let dir = DIRS[side];
            let along = dir.0 != 0;
            let span = if along { r.n.1 } else { r.n.0 };
            for &n in sizes {
                for offset in 0..span {
                    let wall = |u: i32, len: i32| {
                        if u < 0 {
                            0
                        } else if u > 0 {
                            len - 1
                        } else {
                            offset
                        }
                    };
                    let c = (
                        r.c.0 + wall(dir.0, r.n.0),
                        r.c.1,
                        r.c.2 + wall(dir.1, r.n.1),
                    );
                    let start = (
                        c.0 + dir.0.min(0) * n.0 + dir.0.max(0),
                        c.1,
                        c.2 + dir.1.min(0) * n.1 + dir.1.max(0),
                    );
                    // Both rooms have zero padding, so the existing clearance test applies before insertion.
                    if !self.free(start, n, 1) || !self.fits(from, from, c, dir) {
                        continue;
                    }
                    let tall = n.0 * n.1 >= 2 && self.free(start, n, 2);
                    let w_m = n.0 as f32 * S - 2.0;
                    let d_m = n.1 as f32 * S - 2.0;
                    let max_h = if tall { 19.5 } else { 9.5 };
                    let h = programme::high(th, (w_m, d_m), max_h, seed)?;
                    let nf = if tall && h > 10.5 { 2 } else { 1 };
                    let id = self.put(r.l, start, n, nf, th, h, false);
                    self.open(from, id, c, dir, 0.0);
                    return Some(id);
                }
            }
        }
        None
    }

    /// Attach a room on an adjacent storey (`dy = +1` or `-1`) via a procedurally
    /// varied vertical transition tower (ramps, stairs, ladders, split landings).
    fn annex_vertical(
        &mut self,
        from: usize,
        bay: &Bay,
        th: &'static str,
        seed: u64,
        room_budget: usize,
    ) -> Option<usize> {
        if room_budget < 2 {
            return None;
        }
        let r = self.rooms[from].clone();
        let up = bay.dy > 0;
        let base_y = if up { r.c.1 } else { r.c.1 - 1 };
        let target_y = r.c.1 + bay.dy;
        let start_di = match bay.direction {
            0 => 0,
            1 => 2,
            2 => 1,
            _ => 3,
        };
        for step in 0..4 {
            let di = (start_di + step) % 4;
            let dir = RING[di];
            let along = dir.0 != 0;
            let span = if along { r.n.1 } else { r.n.0 };
            for offset in 0..span {
                let wall = |u: i32, len: i32| {
                    if u < 0 {
                        0
                    } else if u > 0 {
                        len - 1
                    } else {
                        offset
                    }
                };
                let c = (
                    r.c.0 + wall(dir.0, r.n.0),
                    r.c.1,
                    r.c.2 + wall(dir.1, r.n.1),
                );
                let shaft = (c.0 + dir.0, base_y, c.2 + dir.1);
                if !self.free(shaft, (1, 1), 2) || !self.fits(from, from, c, dir) {
                    continue;
                }
                // Try placing the destination room off the tower's opposite or side face on `target_y`.
                for turn in [0usize, 1, 3] {
                    let dj = (di + turn) % 4;
                    let out = RING[dj];
                    let dest = (shaft.0 + out.0, target_y, shaft.2 + out.1);
                    if !self.free(dest, (1, 1), 1) {
                        continue;
                    }
                    let (sl, sh) = if up { ((di + 2) % 4, dj) } else { (dj, (di + 2) % 4) };
                    let h_turn = if (sh as i32 + 1).rem_euclid(4) as usize != sl { 1 } else { -1 };
                    let tang = RING[(sh as i32 + h_turn).rem_euclid(4) as usize];
                    let top_off = 4.0 * (tang.0 + tang.1) as f32;
                    let size = S - 2.0;
                    let h = programme::high(th, (size, size), 9.5, seed)?;
                    let tower_id = self.put(r.l, shaft, (1, 1), 2, "stair", S + 7.0, false);
                    let dest_id = self.put(r.l, dest, (1, 1), 1, th, h, false);
                    self.towers.push(deep::Tower {
                        id: tower_id,
                        st: sh,
                        h: h_turn,
                    });
                    if up {
                        self.open(from, tower_id, c, dir, 0.0);
                        self.open(tower_id, dest_id, (shaft.0, target_y, shaft.2), out, top_off);
                    } else {
                        self.open(from, tower_id, c, dir, top_off);
                        self.open(tower_id, dest_id, (shaft.0, target_y, shaft.2), out, 0.0);
                    }
                    return Some(dest_id);
                }
            }
        }
        None
    }

    /// Merge wing rooms organically into adjacent non-special corridors and
    /// neighboring wings on the same floor so zones blend instead of dead-ending.
    fn merge_corridors(&mut self, wings: &[usize], rng: &mut Rng) {
        for &id in wings {
            let r = self.rooms[id].clone();
            if r.th == "stair" || r.pad != (0.0, 0.0) || r.links.len() >= 3 {
                continue;
            }
            let mut merged = 0;
            for i in 0..r.n.0 {
                for k in 0..r.n.1 {
                    let c = (r.c.0 + i, r.c.1, r.c.2 + k);
                    for dir in DIRS {
                        if merged >= 1 {
                            break;
                        }
                        let q = (c.0 + dir.0, c.1, c.2 + dir.1);
                        let Some(&other) = self.occ.get(&q) else {
                            continue;
                        };
                        if other == RES || other == id || self.rooms[id].links.iter().any(|l| l.0 == other) {
                            continue;
                        }
                        let rb = &self.rooms[other];
                        if rb.c.1 != c.1
                            || rb.l != r.l
                            || rb.special
                            || rb.pad != (0.0, 0.0)
                            || !rb.busy.is_empty()
                            || !rb.land.is_empty()
                            || matches!(rb.th, "stair" | "vault" | "arena" | "hall")
                        {
                            continue;
                        }
                        if self.fits(id, other, c, dir) && rng.p(0.32) {
                            self.open(id, other, c, dir, 0.0);
                            merged += 1;
                        }
                    }
                }
            }
        }
    }

    pub(super) fn add_wings(&mut self) -> Vec<usize> {
        // Isolate wing RNG so main-route geometry, slides, and seed 4's garden fixture stay deterministic.
        let saved_seed = self.r.0;
        let mut rng = Rng(saved_seed ^ 0x517c_c1b7_2722_0a95);
        let base = self.rooms.len();

        // Gather all eligible anchor rooms across the entire dungeon and sort by continuous vertical depth,
        // then sample anchor regions smoothly from shallow to deep (no rigid discrete level walls).
        let mut all_anchors: Vec<usize> = (0..base)
            .filter(|&j| {
                let r = &self.rooms[j];
                r.nf == 1
                    && r.pad == (0.0, 0.0)
                    && !r.special
                    && r.busy.is_empty()
                    && r.land.is_empty()
                    && programme::is(r.th)
                    && !r.links.is_empty()
            })
            .collect();
        all_anchors.sort_by(|&a, &b| {
            self.rooms[b]
                .y()
                .total_cmp(&self.rooms[a].y())
                .then_with(|| a.cmp(&b))
        });

        let band_count = 7usize;
        for w in 0..band_count {
            let added = self.rooms.len() - base;
            if added >= MAX_LATTICE_WING_ROOMS || all_anchors.is_empty() {
                break;
            }
            // Pick a continuous depth window across the sorted anchor pool.
            let frac = (w as f32 + 0.5) / band_count as f32;
            let center = ((all_anchors.len() as f32 * frac) as usize).min(all_anchors.len() - 1);
            let half_win = (all_anchors.len() / 5).max(6);
            let lo = center.saturating_sub(half_win);
            let hi = (center + half_win).min(all_anchors.len());
            let mut pool: Vec<usize> = all_anchors[lo..hi].to_vec();

            // Each wing gets its own multi-storey Vitruvian parti layout.
            let beds = 2 + (w % 4);
            let parti_seed = rng.0 ^ ((w as u64 + 1).wrapping_mul(0x9e37_79b9_7f4a_7c15));
            let bays = plan(parti_seed, beds);
            let bay_cap = 7 + (w % 3) * 2;
            let mut ids: Vec<Option<usize>> = Vec::new();
            for bay in bays.iter().take(bay_cap) {
                let remaining = MAX_LATTICE_WING_ROOMS.saturating_sub(self.rooms.len() - base);
                if remaining == 0 {
                    break;
                }
                let id = if bay.depth == 0 {
                    let mut root = None;
                    while !pool.is_empty() && root.is_none() {
                        let idx = rng.n(pool.len());
                        let a = pool.swap_remove(idx);
                        if let Some(pos) = all_anchors.iter().position(|&x| x == a) {
                            all_anchors.swap_remove(pos);
                        }
                        let depth_m = (-self.rooms[a].y()).max(0.0);
                        let near = self.rooms[a].th;
                        let theme = programme::pick_at(depth_m, Some(near), Some(near), &mut rng);
                        let h_seed = rng.0;
                        let _ = rng.f();
                        root = self.annex_flat(a, bay, theme, h_seed);
                    }
                    root
                } else {
                    ids[bay.parent].and_then(|parent_id| {
                        let depth_m = (-(self.rooms[parent_id].y() + bay.dy as f32 * S)).max(0.0);
                        let prev = self.rooms[parent_id].th;
                        let theme = programme::pick_at(depth_m, Some(prev), Some(prev), &mut rng);
                        let h_seed = rng.0;
                        let _ = rng.f();
                        if bay.dy != 0 {
                            self.annex_vertical(parent_id, bay, theme, h_seed, remaining)
                                .or_else(|| self.annex_flat(parent_id, bay, theme, h_seed))
                        } else {
                            self.annex_flat(parent_id, bay, theme, h_seed)
                        }
                    })
                };
                ids.push(id);
            }
        }

        let wings: Vec<usize> = (base..self.rooms.len()).collect();
        self.merge_corridors(&wings, &mut rng);
        self.r.0 = saved_seed;
        wings
    }

    // One cache at most per room. Search away from the centre first, with
    // floor support and a standing player's clearance on the half-metre grid.
    pub(super) fn stock_wings(&mut self, wings: &[usize], grid: &Grid) {
        let mut health = [0; 4];
        for &id in wings {
            let room = &self.rooms[id];
            if room.th == "stair" {
                continue;
            }
            let level = (room.l as usize).clamp(1, 3);
            let end = room.links.len() == 1;
            if !end && !self.r.p(0.35) {
                continue;
            }
            let (x, z, y) = (room.x(), room.z(), room.y());
            let mut best = None;
            let mut score = -1.0;
            for _ in 0..32 {
                let a = half(self.r.r(x.0 + 1.0, x.1 - 1.0));
                let b = half(self.r.r(z.0 + 1.0, z.1 - 1.0));
                let distance = (a - room.mid().0).hypot(b - room.mid().1);
                if distance <= score || !clear(grid, a, y, b) {
                    continue;
                }
                if self.gates.iter().any(|g| {
                    y < g[3]
                        && y + 2.0 > g[2]
                        && a > g[0] - 0.5
                        && a < g[1] + 0.5
                        && b > g[4] - 0.5
                        && b < g[5] + 0.5
                }) {
                    continue;
                }
                if self
                    .loot
                    .iter()
                    .chain(&self.uses)
                    .chain(&self.mobs)
                    .any(|q| {
                        let p = |i: usize| q["p"][i].as_f64().unwrap_or_default() as f32;
                        (y - p(1)).abs() < 2.0 && (a - p(0)).hypot(b - p(2)) < 1.6
                    })
                {
                    continue;
                }
                best = Some((a, b));
                score = distance;
            }
            if let Some((a, b)) = best {
                let (k, n) = if end && health[level] == 0 {
                    health[level] += 1;
                    ("k", 5 * room.l as i64)
                } else if end && self.r.p(0.5) {
                    let weapon = [0, 1, 3][self.r.n(level)];
                    ("u", weapon * 100 + room.l as i64 * 2 + self.r.n(3) as i64)
                } else {
                    ("r", if level == 3 { 40 } else { 25 })
                };
                self.item(k, a, y, b, n, false);
            }
        }
    }

    /// World-space AABBs of every existing lattice room, special room (`o_rooms`),
    /// reserved cell (`RES` — slides, elevator shaft, abyss pits), `keep` region,
    /// `voids` pit, and slide centerline corridor so organic 3D annexes NEVER
    /// intrude into core traversal, slides, or dream chambers.
    fn existing_obstacle_bounds(&self) -> Vec<[f32; 6]> {
        let mut out = Vec::with_capacity(
            self.rooms.len() + self.o_rooms.len() + self.keep.len() + self.slides.len() * 4,
        );
        for r in &self.rooms {
            let (x, z, y) = (r.x(), r.z(), r.y());
            out.push([
                x.0 - 2.0,
                x.1 + 2.0,
                y - 2.0,
                y + r.h + 2.0,
                z.0 - 2.0,
                z.1 + 2.0,
            ]);
        }
        for o in &self.o_rooms {
            let b = &o["b"];
            let f = |i: usize| b[i].as_f64().unwrap_or(0.0) as f32;
            out.push([
                f(0) - 2.0,
                f(1) + 2.0,
                f(2) - 2.0,
                f(3) + 2.0,
                f(4) - 2.0,
                f(5) + 2.0,
            ]);
        }
        for (&(cx, cy, cz), &owner) in &self.occ {
            if owner == RES {
                let (x0, y0, z0) = (cx as f32 * S, cy as f32 * S, cz as f32 * S);
                out.push([
                    x0 - 2.0,
                    x0 + S + 2.0,
                    y0 - 2.0,
                    y0 + S + 2.0,
                    z0 - 2.0,
                    z0 + S + 2.0,
                ]);
            }
        }
        for k in &self.keep {
            out.push([
                k[0] - 1.5,
                k[1] + 1.5,
                k[2] - 1.5,
                k[3] + 1.5,
                k[4] - 1.5,
                k[5] + 1.5,
            ]);
        }
        for v in &self.voids {
            let b = &v["b"];
            let f = |i: usize| b[i].as_f64().unwrap_or(0.0) as f32;
            let y = v["y"].as_f64().unwrap_or(0.0) as f32;
            out.push([f(0) - 2.5, f(1) + 2.5, y - 40.0, y + 6.0, f(2) - 2.5, f(3) + 2.5]);
        }
        for s in &self.slides {
            if let Some(pts) = s["pts"].as_array() {
                let mut lo = [f32::MAX; 3];
                let mut hi = [f32::MIN; 3];
                for p in pts {
                    for j in 0..3 {
                        let v = p[j].as_f64().unwrap_or(0.0) as f32;
                        lo[j] = lo[j].min(v);
                        hi[j] = hi[j].max(v);
                    }
                }
                if lo[0] <= hi[0] {
                    out.push([
                        lo[0] - 5.0,
                        hi[0] + 5.0,
                        lo[1] - 5.0,
                        hi[1] + 7.0,
                        lo[2] - 5.0,
                        hi[2] + 5.0,
                    ]);
                }
            }
        }
        out
    }

    /// Map Vitruvian Z-up `Aabb3` into Dungeon Y-up `[x0, x1, y0, y1, z0, z1]`
    /// snapped to the 0.5 m voxel grid.
    fn v3_box_to_dungeon(b: &graph3d::Aabb3, origin: [f32; 3]) -> [f32; 6] {
        let mut x0 = half(origin[0] + b.x0 as f32);
        let mut x1 = half(origin[0] + b.x1 as f32);
        let mut y0 = half(origin[1] + b.z0 as f32);
        let mut y1 = half(origin[1] + b.z1 as f32);
        let mut z0 = half(origin[2] + b.y0 as f32);
        let mut z1 = half(origin[2] + b.y1 as f32);
        if x1 <= x0 + 0.5 {
            x1 = x0 + 1.0;
        }
        if y1 <= y0 + 2.0 {
            y1 = y0 + 3.0;
        }
        if z1 <= z0 + 0.5 {
            z1 = z0 + 1.0;
        }
        let _ = (&mut x0, &mut y0, &mut z0);
        [x0, x1, y0, y1, z0, z1]
    }

    fn v3_pt_to_dungeon(p: math::V3, origin: [f32; 3]) -> [f32; 3] {
        [
            half(origin[0] + p.x as f32),
            half(origin[1] + p.z as f32),
            half(origin[2] + p.y as f32),
        ]
    }

    fn boxes_overlap(a: &[f32; 6], b: &[f32; 6]) -> bool {
        a[0] < b[1] && a[1] > b[0] && a[2] < b[3] && a[3] > b[2] && a[4] < b[5] && a[5] > b[4]
    }

    fn map_graph3d_mat(m: Mat) -> i32 {
        match m {
            Mat::Concrete | Mat::Paving => CONC,
            Mat::Whitewash | Mat::Plaster | Mat::Ceiling => WHITE,
            Mat::FloorStone | Mat::Stone => STONE,
            Mat::Steel | Mat::Titanium | Mat::Chrome | Mat::Glazing | Mat::Glass => STEEL,
            Mat::Timber | Mat::DarkTimber | Mat::FloorWood | Mat::DoorWood | Mat::Oak => PLY,
            Mat::WetDeck | Mat::PoolTile | Mat::Pool => POOL,
            Mat::DarkMetal => DARK,
            Mat::AmberLight => GOLD,
            _ => CONC,
        }
    }

    fn archetype_theme(a: graph3d::Archetype) -> &'static str {
        match a {
            graph3d::Archetype::SunkenPoolCourt => "pool",
            graph3d::Archetype::VaultedChamber | graph3d::Archetype::ServiceBay => "works",
            graph3d::Archetype::MultiLevelAtrium | graph3d::Archetype::SteppedGallery => "castle",
            graph3d::Archetype::LShapeWing | graph3d::Archetype::ObservationDeck => "library",
            graph3d::Archetype::TShapeJunction | graph3d::Archetype::CorridorGallery => "dark",
        }
    }

    fn dungeon_wing_rulebook() -> graph3d::RuleBook {
        let mut book = graph3d::RuleBook::space_station();
        // Rich organic elevation variation (±1.5 m .. ±7.0 m, never locked to 10 m / 12 m)
        // while staying compact enough to fit cleanly off perimeter walls on every level.
        book.placement.min_z = -6.0;
        book.placement.max_z = 9.0;
        book.placement.clearance = 1.0;
        book.placement.elevation_deltas = vec![
            0.0, 0.0, 0.0,
            1.5, -1.5, 2.0, -2.0, 2.5, -2.5,
            3.5, -3.5, 4.5, -4.5, 5.5, -5.5,
            7.0, -7.0,
        ];
        for rule in &mut book.rooms {
            rule.width_range = (rule.width_range.0.min(13.0), rule.width_range.1.min(17.0));
            rule.depth_range = (rule.depth_range.0.min(13.0), rule.depth_range.1.min(17.0));
            rule.height_range = (rule.height_range.0.min(15.0), rule.height_range.1.min(21.0));
        }
        book
    }

    fn mark_occ_box(&mut self, b: [f32; 6]) {
        let cx0 = (b[0] / S).floor() as i32;
        let cx1 = (b[1] / S).floor() as i32;
        let cy0 = (b[2] / S).floor() as i32;
        let cy1 = (b[3] / S).floor() as i32;
        let cz0 = (b[4] / S).floor() as i32;
        let cz1 = (b[5] / S).floor() as i32;
        for cx in cx0..=cx1 {
            for cy in cy0..=cy1 {
                for cz in cz0..=cz1 {
                    self.occ.entry((cx, cy, cz)).or_insert(RES);
                }
            }
        }
    }

    /// Attach organic 3D `vitruvian::graph3d` megastructure annexes off unobstructed
    /// exterior perimeter faces across levels 1..=3. Guarantees zero AABB overlap
    /// against core rooms, slides, orchard courts, and `keep` volumes while preserving
    /// deterministic main-dungeon RNG and full `Grid::walkable()` connectivity.
    pub(super) fn add_organic_wings(&mut self, budget: usize) -> OrganicWingSummary {
        let mut summary = OrganicWingSummary {
            rooms: Vec::new(),
            connectors: 0,
            cycle_edges: 0,
            connector_kinds: 0,
        };
        if budget < 6 {
            return summary;
        }
        // Isolate RNG so main-route geometry, windows, furnishing, and seed 4's garden stay deterministic.
        let saved_seed = self.r.0;
        let mut occupied = self.existing_obstacle_bounds();
        let book = Self::dungeon_wing_rulebook();

        for level in 1..=3i32 {
            let remaining = budget.saturating_sub(summary.rooms.len());
            if remaining < 6 {
                break;
            }
            let levels_left = (4 - level) as usize;
            let target_rooms = (remaining / levels_left).clamp(6, 8).min(remaining);

            // Level centroid so we prefer outermost perimeter faces pointing into clear void.
            let mut sum_x = 0.0f32;
            let mut sum_z = 0.0f32;
            let mut count = 0.0f32;
            for r in &self.rooms {
                if r.l == level {
                    let (mx, mz) = r.mid();
                    sum_x += mx;
                    sum_z += mz;
                    count += 1.0;
                }
            }
            if count == 0.0 {
                continue;
            }
            let (mid_x, mid_z) = (sum_x / count, sum_z / count);

            let mut candidates: Vec<(usize, usize, f32)> = Vec::new();
            for (idx, r) in self.rooms.iter().enumerate() {
                if r.l != level
                    || r.nf != 1
                    || r.special
                    || r.pad != (0.0, 0.0)
                    || !r.busy.is_empty()
                    || !r.land.is_empty()
                    || r.links.is_empty()
                    || matches!(r.th, "stair" | "vault" | "arena" | "hall" | "lava" | "tight")
                {
                    continue;
                }
                let (rx, rz) = r.mid();
                for (side, dir) in DIRS.iter().enumerate() {
                    let clear_out = (1..=4).all(|step| {
                        let cx = if dir.0 > 0 {
                            r.c.0 + r.n.0 - 1 + dir.0 * step
                        } else if dir.0 < 0 {
                            r.c.0 + dir.0 * step
                        } else {
                            r.c.0 + r.n.0 / 2
                        };
                        let cz = if dir.1 > 0 {
                            r.c.2 + r.n.1 - 1 + dir.1 * step
                        } else if dir.1 < 0 {
                            r.c.2 + dir.1 * step
                        } else {
                            r.c.2 + r.n.1 / 2
                        };
                        !self.occ.contains_key(&(cx, r.c.1, cz))
                            && !self.occ.contains_key(&(cx, r.c.1 + 1, cz))
                    });
                    if !clear_out {
                        continue;
                    }
                    let outward = (rx - mid_x) * dir.0 as f32 + (rz - mid_z) * dir.1 as f32;
                    candidates.push((idx, side, outward));
                }
            }
            if candidates.is_empty() {
                continue;
            }
            candidates.sort_by(|a, b| b.2.total_cmp(&a.2).then_with(|| a.0.cmp(&b.0)));

            let base_seed = crate::blood_kernel::splitmix64(
                saved_seed ^ ((level as u64).wrapping_mul(0x9E37_79B9_7F4A_7C15)),
            );

            // Preserve the first 18 layouts. If none fits the perimeter, retry
            // those faces with a compact four-room annex and fresh deterministic seeds.
            const FACE_LIMIT: usize = 18;
            for (attempt, &(host_id, side, _)) in candidates.iter().take(FACE_LIMIT).cycle().take(2 * FACE_LIMIT).enumerate() {
                let host = self.rooms[host_id].clone();
                let (hx, hz, hy) = (host.x(), host.z(), host.y());
                let (cx, cz) = host.mid();
                let (dir, facing) = match side {
                    0 => ((1.0f32, 0.0f32), graph3d::Dir::East),
                    1 => ((-1.0f32, 0.0f32), graph3d::Dir::West),
                    2 => ((0.0f32, 1.0f32), graph3d::Dir::North),
                    _ => ((0.0f32, -1.0f32), graph3d::Dir::South),
                };

                let seed = crate::blood_kernel::splitmix64(base_seed.wrapping_add(attempt as u64));
                let anchors = [graph3d::Anchor3D::new(
                    math::p3(0.0, 0.0, 0.0),
                    facing,
                    graph3d::Archetype::MultiLevelAtrium,
                )];
                let cfg = graph3d::GrowthConfig {
                    seed,
                    max_rooms: if attempt < FACE_LIMIT { target_rooms } else { 4 },
                    max_depth: 5,
                    branching_factor: (2, 3),
                    require_supports: true,
                };
                let graph = graph3d::grow_from_anchors(&anchors, &book, &cfg);
                if graph.rooms.len() < 2 || graph.rooms.len() > remaining {
                    continue;
                }

                // Position origin so the root atrium's near face sits cleanly 3.0 m outside
                // the host room's exterior wall, centered on the host wall and flush at `hy`.
                let root_v0 = &graph.rooms[0].volumes[0];
                let wall_x = if dir.0 > 0.0 {
                    hx.1
                } else if dir.0 < 0.0 {
                    hx.0
                } else {
                    cx
                };
                let wall_z = if dir.1 > 0.0 {
                    hz.1
                } else if dir.1 < 0.0 {
                    hz.0
                } else {
                    cz
                };
                let origin = if dir.0 > 0.0 {
                    [
                        half(wall_x + 3.0 - root_v0.x0 as f32),
                        half(hy - root_v0.z0 as f32),
                        half(cz - ((root_v0.y0 + root_v0.y1) * 0.5) as f32),
                    ]
                } else if dir.0 < 0.0 {
                    [
                        half(wall_x - 3.0 - root_v0.x1 as f32),
                        half(hy - root_v0.z0 as f32),
                        half(cz - ((root_v0.y0 + root_v0.y1) * 0.5) as f32),
                    ]
                } else if dir.1 > 0.0 {
                    [
                        half(cx - ((root_v0.x0 + root_v0.x1) * 0.5) as f32),
                        half(hy - root_v0.z0 as f32),
                        half(wall_z + 3.0 - root_v0.y0 as f32),
                    ]
                } else {
                    [
                        half(cx - ((root_v0.x0 + root_v0.x1) * 0.5) as f32),
                        half(hy - root_v0.z0 as f32),
                        half(wall_z - 3.0 - root_v0.y1 as f32),
                    ]
                };

                // Map every composite room volume and every join envelope into Dungeon coords.
                let room_boxes: Vec<Vec<[f32; 6]>> = graph
                    .rooms
                    .iter()
                    .map(|rn| {
                        rn.volumes
                            .iter()
                            .map(|v| Self::v3_box_to_dungeon(v, origin))
                            .collect()
                    })
                    .collect();

                let mut join_boxes: Vec<[f32; 6]> = Vec::new();
                for j in &graph.joins {
                    for env in &j.envelopes {
                        join_boxes.push(Self::v3_box_to_dungeon(env, origin));
                    }
                    let pa = Self::v3_pt_to_dungeon(j.casing_a.pos, origin);
                    let pb = Self::v3_pt_to_dungeon(j.casing_b.pos, origin);
                    let la = Self::v3_pt_to_dungeon(j.landing_a, origin);
                    let lb = Self::v3_pt_to_dungeon(j.landing_b, origin);
                    let hw = half((j.width as f32 * 0.5).max(1.25));
                    let jx0 = pa[0].min(pb[0]).min(la[0]).min(lb[0]) - hw;
                    let jx1 = pa[0].max(pb[0]).max(la[0]).max(lb[0]) + hw;
                    let jy0 = pa[1].min(pb[1]).min(la[1]).min(lb[1]);
                    let jy1 = pa[1].max(pb[1]).max(la[1]).max(lb[1]) + 3.5;
                    let jz0 = pa[2].min(pb[2]).min(la[2]).min(lb[2]) - hw;
                    let jz1 = pa[2].max(pb[2]).max(la[2]).max(lb[2]) + hw;
                    join_boxes.push([jx0, jx1, jy0, jy1, jz0, jz1]);
                }

                // Keep all organic rooms safely below sea level and strictly clear of all obstacles.
                let above_sea = room_boxes
                    .iter()
                    .flatten()
                    .chain(join_boxes.iter())
                    .any(|b| b[3] > 120.0);
                if above_sea {
                    continue;
                }
                let collides = room_boxes
                    .iter()
                    .flatten()
                    .chain(join_boxes.iter())
                    .any(|b| occupied.iter().any(|ex| Self::boxes_overlap(b, ex)));
                if collides {
                    continue;
                }

                // Validate exterior span of entry bridge does not intrude on any existing obstacle.
                let root_box = room_boxes[0][0];
                let (ax, px, pz, bridge_check) = if dir.0 != 0.0 {
                    let near_x = if dir.0 > 0.0 { root_box[0] } else { root_box[1] };
                    let x0 = wall_x.min(near_x) - 1.0;
                    let x1 = wall_x.max(near_x) + 1.0;
                    let (bx0, bx1) = (wall_x.min(near_x) + 0.1, wall_x.max(near_x) - 0.1);
                    (
                        0,
                        (half(x0), half(x1)),
                        (half(cz - 1.6), half(cz + 1.6)),
                        [bx0.min(bx1), bx0.max(bx1), hy, hy + 3.4, half(cz - 1.6), half(cz + 1.6)],
                    )
                } else {
                    let near_z = if dir.1 > 0.0 { root_box[4] } else { root_box[5] };
                    let z0 = wall_z.min(near_z) - 1.0;
                    let z1 = wall_z.max(near_z) + 1.0;
                    let (bz0, bz1) = (wall_z.min(near_z) + 0.1, wall_z.max(near_z) - 0.1);
                    (
                        2,
                        (half(cx - 1.6), half(cx + 1.6)),
                        (half(z0), half(z1)),
                        [half(cx - 1.6), half(cx + 1.6), hy, hy + 3.4, bz0.min(bz1), bz0.max(bz1)],
                    )
                };
                let bridge_blocked = occupied
                    .iter()
                    .enumerate()
                    .any(|(oi, ex)| oi != host_id && Self::boxes_overlap(&bridge_check, ex));
                if bridge_blocked {
                    continue;
                }

                // ---- COMMIT THIS COLLISION-FREE ORGANIC 3D ANNEX ----
                // 1. Entry doorway bridge + clearance gate & keep reservation (so host furnishing stays clear)
                self.cut(px, (hy, hy + 3.4), pz, 0.0, STEEL, ax);
                let gate_box = [
                    px.0 - 1.0,
                    px.1 + 1.0,
                    hy + 0.1,
                    hy + 2.8,
                    pz.0 - 1.0,
                    pz.1 + 1.0,
                ];
                self.gates.push(gate_box);
                self.keep.push(gate_box);
                // Frame the bulkhead threshold at the host wall
                if dir.0 != 0.0 {
                    self.dx((wall_x - 0.15, wall_x + 0.15), (hy, hy + 3.4), (pz.0 - 0.15, pz.0), DARK);
                    self.dx((wall_x - 0.15, wall_x + 0.15), (hy, hy + 3.4), (pz.1, pz.1 + 0.15), DARK);
                    self.dx((wall_x - 0.15, wall_x + 0.15), (hy + 3.4, hy + 3.6), (pz.0 - 0.15, pz.1 + 0.15), DARK);
                } else {
                    self.dx((px.0 - 0.15, px.0), (hy, hy + 3.4), (wall_z - 0.15, wall_z + 0.15), DARK);
                    self.dx((px.1, px.1 + 0.15), (hy, hy + 3.4), (wall_z - 0.15, wall_z + 0.15), DARK);
                    self.dx((px.0 - 0.15, px.1 + 0.15), (hy + 3.4, hy + 3.6), (wall_z - 0.15, wall_z + 0.15), DARK);
                }

                // 2. Emit composite non-square rooms (all sub-volumes, internal decks, lighting)
                for (rn, vols) in graph.rooms.iter().zip(room_boxes.iter()) {
                    let mats = [
                        Self::map_graph3d_mat(rn.materials.floor),
                        Self::map_graph3d_mat(rn.materials.wall),
                        Self::map_graph3d_mat(rn.materials.roof),
                    ];
                    let th = Self::archetype_theme(rn.archetype);
                    let rt: f32 = match rn.archetype {
                        graph3d::Archetype::VaultedChamber => 2.5,
                        graph3d::Archetype::MultiLevelAtrium => 1.5,
                        _ => 0.0,
                    };
                    let tint = match rn.archetype {
                        graph3d::Archetype::SunkenPoolCourt | graph3d::Archetype::ObservationDeck => 1,
                        graph3d::Archetype::VaultedChamber => 0,
                        _ => 4,
                    };
                    for b in vols {
                        let room_h = b[3] - b[2];
                        let eff_rt = if room_h > 6.0 { rt.min(room_h * 0.25) } else { 0.0 };
                        self.o_rooms.push(json!({
                            "b": b,
                            "rt": eff_rt,
                            "m": mats,
                            "l": level,
                            "th": th,
                            "organic": true
                        }));
                        self.mark_occ_box(*b);
                        occupied.push([
                            b[0] - 2.0,
                            b[1] + 2.0,
                            b[2] - 2.0,
                            b[3] + 2.0,
                            b[4] - 2.0,
                            b[5] + 2.0,
                        ]);
                        let mx = (b[0] + b[1]) * 0.5;
                        let mz = (b[4] + b[5]) * 0.5;
                        let rad = (b[1] - b[0]).max(b[5] - b[4]).clamp(12.0, 26.0);
                        let ly = (b[3] - 0.8).max(b[2] + 2.5);
                        self.points.push(json!([mx, ly, mz, rad, 1.35, tint, 1]));
                    }
                    if let Some(&main_b) = vols.first() {
                        summary.rooms.push(OrganicRoom {
                            bounds: main_b,
                            level,
                        });
                        // Internal mezzanine/catwalk ledges from `rn.deck_levels`
                        let span_x = main_b[1] - main_b[0];
                        let span_z = main_b[5] - main_b[4];
                        let mut prev_deck_y = main_b[2];
                        for &deck_z in &rn.deck_levels {
                            let dy = half(origin[1] + deck_z as f32);
                            if dy > prev_deck_y + 1.5 && dy + 2.4 < main_b[3] && span_x > 6.0 && span_z > 6.0 {
                                let w = 1.8f32.min(span_x * 0.24);
                                self.bx(
                                    (main_b[0], main_b[0] + w),
                                    (dy - 0.35, dy),
                                    (main_b[4] + 1.0, main_b[5] - 1.0),
                                    STEEL,
                                );
                                // Access ladder along the mezzanine face so upper decks are reachable
                                let lx = main_b[0] + w + 0.1;
                                let lz = half((main_b[4] + main_b[5]) * 0.5);
                                self.climb.push(json!([
                                    lx - 0.45,
                                    lx + 0.45,
                                    prev_deck_y,
                                    dy + 0.4,
                                    lz - 0.45,
                                    lz + 0.45,
                                    0.0,
                                    -1.0
                                ]));
                                self.dx((lx - 0.05, lx + 0.05), (prev_deck_y, dy), (lz - 0.28, lz - 0.22), STEEL);
                                self.dx((lx - 0.05, lx + 0.05), (prev_deck_y, dy), (lz + 0.22, lz + 0.28), STEEL);
                                prev_deck_y = dy;
                            }
                        }
                    }
                }

                // 3. Emit ALL 5 `vitruvian::graph3d::ConnectorKind` assemblies (tree + cyclic loops!)
                for j in &graph.joins {
                    summary.connectors += 1;
                    if j.is_cycle_edge {
                        summary.cycle_edges += 1;
                    }
                    let kind_bit = match j.kind {
                        graph3d::ConnectorKind::FramedCorridor => 1 << 0,
                        graph3d::ConnectorKind::WalkableRamp => 1 << 1,
                        graph3d::ConnectorKind::ShortStairFlight => 1 << 2,
                        graph3d::ConnectorKind::SwitchbackStaircase => 1 << 3,
                        graph3d::ConnectorKind::CagedLadderShaft => 1 << 4,
                    };
                    summary.connector_kinds |= kind_bit;

                    let pa = Self::v3_pt_to_dungeon(j.casing_a.pos, origin);
                    let pb = Self::v3_pt_to_dungeon(j.casing_b.pos, origin);
                    let la = Self::v3_pt_to_dungeon(j.landing_a, origin);
                    let lb = Self::v3_pt_to_dungeon(j.landing_b, origin);
                    let hw = half((j.width as f32 * 0.5).max(1.25));
                    let jh = (j.height as f32).clamp(2.6, 3.6);
                    let deck_m = Self::map_graph3d_mat(j.deck_mat);
                    let trim_m = Self::map_graph3d_mat(j.trim_mat);

                    // Cut bulkhead entry/exit thresholds from each room wall (`casing`) to `landing`.
                    for (p, l, d_dir) in [
                        (pa, la, j.casing_a.dir),
                        (pb, lb, j.casing_b.dir),
                    ] {
                        let (in_dx, in_dz) = match d_dir {
                            graph3d::Dir::East => (-0.85f32, 0.0f32),
                            graph3d::Dir::West => (0.85, 0.0),
                            graph3d::Dir::North => (0.0, -0.85),
                            graph3d::Dir::South => (0.0, 0.85),
                        };
                        let pin = [half(p[0] + in_dx), p[1], half(p[2] + in_dz)];
                        let tx0 = pin[0].min(l[0]) - hw;
                        let tx1 = pin[0].max(l[0]) + hw;
                        let tz0 = pin[2].min(l[2]) - hw;
                        let tz1 = pin[2].max(l[2]) + hw;
                        let tax = if in_dx != 0.0 { 0 } else { 2 };
                        self.cut((tx0, tx1), (p[1], p[1] + jh), (tz0, tz1), 0.0, trim_m, tax);
                        self.gates.push([tx0, tx1, p[1] + 0.1, p[1] + 2.5, tz0, tz1]);
                    }

                    let x0 = la[0].min(lb[0]) - hw;
                    let x1 = la[0].max(lb[0]) + hw;
                    let y0 = la[1].min(lb[1]);
                    let y1 = la[1].max(lb[1]);
                    let z0 = la[2].min(lb[2]) - hw;
                    let z1 = la[2].max(lb[2]) + hw;
                    let along_x = (lb[0] - la[0]).abs() >= (lb[2] - la[2]).abs();
                    let ax = if along_x { 0 } else { 2 };

                    match j.kind {
                        graph3d::ConnectorKind::FramedCorridor => {
                            self.cut((x0, x1), (y0, y1 + jh), (z0, z1), 0.0, deck_m, ax);
                            self.gates.push([x0, x1, y0 + 0.1, y1 + 2.5, z0, z1]);
                            self.dx((x0, x1), (y0 - 0.1, y0 + 0.02), (z0, z1), STEEL);
                        }
                        graph3d::ConnectorKind::WalkableRamp => {
                            self.cut((x0, x1), (y0, y1 + jh), (z0, z1), 0.0, deck_m, ax);
                            self.gates.push([x0, x1, y0 + 0.1, y1 + 2.5, z0, z1]);
                            if y1 - y0 >= 0.5 {
                                let (p_axis, sign) = if along_x {
                                    (
                                        0.0,
                                        if (lb[1] - la[1]) * (lb[0] - la[0]) >= 0.0 {
                                            1.0
                                        } else {
                                            -1.0
                                        },
                                    )
                                } else {
                                    (
                                        2.0,
                                        if (lb[1] - la[1]) * (lb[2] - la[2]) >= 0.0 {
                                            1.0
                                        } else {
                                            -1.0
                                        },
                                    )
                                };
                                self.mass.push(json!({
                                    "k": 5,
                                    "b": [x0, x1, y0, y1, z0, z1],
                                    "p": [p_axis, sign, 0.0, 0.0, 0.0],
                                    "m": deck_m
                                }));
                                // Ensure high landing sits flush over solid floor even if offset laterally
                                let hi = if la[1] >= lb[1] { la } else { lb };
                                self.bx(
                                    (hi[0] - hw, hi[0] + hw),
                                    (y0, y1),
                                    (hi[2] - hw, hi[2] + hw),
                                    deck_m,
                                );
                            }
                        }
                        graph3d::ConnectorKind::ShortStairFlight => {
                            self.cut((x0, x1), (y0, y1 + jh), (z0, z1), 0.0, deck_m, ax);
                            self.gates.push([x0, x1, y0 + 0.1, y1 + 2.5, z0, z1]);
                            if y1 - y0 >= 0.5 {
                                if along_x {
                                    let (lo_x, hi_x) = if la[1] <= lb[1] {
                                        (la[0], lb[0])
                                    } else {
                                        (lb[0], la[0])
                                    };
                                    if (hi_x - lo_x).abs() >= 0.5 {
                                        self.steps('x', lo_x, hi_x, (z0, z1), y0, y1, deck_m);
                                    }
                                } else {
                                    let (lo_z, hi_z) = if la[1] <= lb[1] {
                                        (la[2], lb[2])
                                    } else {
                                        (lb[2], la[2])
                                    };
                                    if (hi_z - lo_z).abs() >= 0.5 {
                                        self.steps('z', lo_z, hi_z, (x0, x1), y0, y1, deck_m);
                                    }
                                }
                                let hi = if la[1] >= lb[1] { la } else { lb };
                                self.bx(
                                    (hi[0] - hw, hi[0] + hw),
                                    (y0, y1),
                                    (hi[2] - hw, hi[2] + hw),
                                    deck_m,
                                );
                            }
                        }
                        graph3d::ConnectorKind::SwitchbackStaircase => {
                            self.cut((x0, x1), (y0, y1 + jh), (z0, z1), 0.0, deck_m, ax);
                            self.gates.push([x0, x1, y0 + 0.1, y1 + 2.5, z0, z1]);
                            if y1 - y0 >= 1.0 {
                                let y_mid = half((y0 + y1) * 0.5);
                                let hi = if la[1] >= lb[1] { la } else { lb };
                                let lo = if la[1] < lb[1] { la } else { lb };
                                if along_x && (hi[0] - lo[0]).abs() >= 1.5 {
                                    let xm = half((lo[0] + hi[0]) * 0.5);
                                    self.steps('x', lo[0], xm, (z0, z1), y0, y_mid, deck_m);
                                    self.bx(
                                        (xm - 0.8, xm + 0.8),
                                        (y0, y_mid),
                                        (z0, z1),
                                        trim_m,
                                    );
                                    self.steps('x', xm, hi[0], (z0, z1), y_mid, y1, deck_m);
                                } else if !along_x && (hi[2] - lo[2]).abs() >= 1.5 {
                                    let zm = half((lo[2] + hi[2]) * 0.5);
                                    self.steps('z', lo[2], zm, (x0, x1), y0, y_mid, deck_m);
                                    self.bx(
                                        (x0, x1),
                                        (y0, y_mid),
                                        (zm - 0.8, zm + 0.8),
                                        trim_m,
                                    );
                                    self.steps('z', zm, hi[2], (x0, x1), y_mid, y1, deck_m);
                                } else {
                                    // Tight vertical shaft fallback: real climbable ladder volume so traversal never stalls
                                    let (lx, lz) = (half(hi[0]), half(hi[2]));
                                    self.cut(
                                        (lx - 1.2, lx + 1.2),
                                        (y0, y1 + jh),
                                        (lz - 1.2, lz + 1.2),
                                        0.0,
                                        deck_m,
                                        ax,
                                    );
                                    let dir = if hi[ax as usize] >= lo[ax as usize] { 1 } else { -1 };
                                    self.climb.push(json!([
                                        lx - 0.55, lx + 0.55, y0, y1 + 0.4,
                                        lz - 0.55, lz + 0.55, ax, dir
                                    ]));
                                }
                                self.bx(
                                    (hi[0] - hw, hi[0] + hw),
                                    (y0, y1),
                                    (hi[2] - hw, hi[2] + hw),
                                    deck_m,
                                );
                            }
                        }
                        graph3d::ConnectorKind::CagedLadderShaft => {
                            let (lx, lz) = (half((la[0] + lb[0]) * 0.5), half((la[2] + lb[2]) * 0.5));
                            // Horizontal approach galleries at both lower and upper elevations
                            for l in [la, lb] {
                                let gx0 = l[0].min(lx) - hw;
                                let gx1 = l[0].max(lx) + hw;
                                let gz0 = l[2].min(lz) - hw;
                                let gz1 = l[2].max(lz) + hw;
                                self.cut((gx0, gx1), (l[1], l[1] + jh), (gz0, gz1), 0.0, deck_m, ax);
                            }
                            // Vertical ladder shaft
                            self.cut(
                                (lx - 1.25, lx + 1.25),
                                (y0, y1 + jh),
                                (lz - 1.25, lz + 1.25),
                                0.0,
                                STEEL,
                                1,
                            );
                            let hi = if la[1] >= lb[1] { la } else { lb };
                            let (dismount_ax, dismount_sgn) = if (hi[0] - lx).abs() >= (hi[2] - lz).abs() {
                                (0.0f32, if hi[0] >= lx { 1.0f32 } else { -1.0f32 })
                            } else {
                                (2.0f32, if hi[2] >= lz { 1.0f32 } else { -1.0f32 })
                            };
                            self.climb.push(json!([
                                lx - 0.65,
                                lx + 0.65,
                                y0,
                                y1 + 0.5,
                                lz - 0.65,
                                lz + 0.65,
                                dismount_ax,
                                dismount_sgn
                            ]));
                            // Visual steel ladder rails, rungs, and safety hoops
                            self.dx((lx - 0.34, lx - 0.26), (y0, y1 + 0.4), (lz - 0.08, lz + 0.08), STEEL);
                            self.dx((lx + 0.26, lx + 0.34), (y0, y1 + 0.4), (lz - 0.08, lz + 0.08), STEEL);
                            let mut ry = y0 + 0.35;
                            while ry < y1 + 0.1 {
                                self.dx((lx - 0.3, lx + 0.3), (ry, ry + 0.05), (lz - 0.06, lz + 0.06), STEEL);
                                ry += 0.4;
                            }
                            let mut hy_hoop = y0 + 2.2;
                            while hy_hoop < y1 {
                                self.dx((lx - 0.55, lx + 0.55), (hy_hoop, hy_hoop + 0.06), (lz - 0.55, lz - 0.48), DARK);
                                self.dx((lx - 0.55, lx + 0.55), (hy_hoop, hy_hoop + 0.06), (lz + 0.48, lz + 0.55), DARK);
                                hy_hoop += 1.4;
                            }
                        }
                    }
                }

                for jb in &join_boxes {
                    self.mark_occ_box(*jb);
                    occupied.push([
                        jb[0] - 1.5,
                        jb[1] + 1.5,
                        jb[2] - 1.5,
                        jb[3] + 1.5,
                        jb[4] - 1.5,
                        jb[5] + 1.5,
                    ]);
                }
                break;
            }
        }

        self.r.0 = saved_seed;
        summary
    }

    /// Stock organic 3D annex rooms with at most one cache per room using the
    /// exact half-metre `clear(grid, x, y, z)` floor & headroom verification.
    pub(super) fn stock_organic_wings(&mut self, organic: &[OrganicRoom]) {
        if organic.is_empty() {
            return;
        }
        let saved_seed = self.r.0;
        let mut rng = Rng(crate::blood_kernel::splitmix64(saved_seed ^ 0xA5A5_5A5A_1357_2468) | 1);
        let grid = Grid::new(json!({
            "rooms": self.o_rooms,
            "cuts": self.cuts,
            "solids": self.solids,
            "slides": self.slides,
            "mass": self.mass,
            "panes": self.panes
        }));
        for room in organic {
            if !rng.p(0.45) {
                continue;
            }
            let b = room.bounds;
            let (cx, y, cz) = (half((b[0] + b[1]) * 0.5), b[2], half((b[4] + b[5]) * 0.5));
            let mut spot = None;
            for (ox, oz) in [
                (0.0f32, 0.0f32),
                (1.5, 0.0),
                (-1.5, 0.0),
                (0.0, 1.5),
                (0.0, -1.5),
                (2.0, 2.0),
                (-2.0, -2.0),
            ] {
                let (a, c) = (half(cx + ox), half(cz + oz));
                if a <= b[0] + 0.8 || a >= b[1] - 0.8 || c <= b[4] + 0.8 || c >= b[5] - 0.8 {
                    continue;
                }
                if !clear(&grid, a, y, c) {
                    continue;
                }
                if self.gates.iter().any(|g| {
                    y < g[3]
                        && y + 2.0 > g[2]
                        && a > g[0] - 0.5
                        && a < g[1] + 0.5
                        && c > g[4] - 0.5
                        && c < g[5] + 0.5
                }) {
                    continue;
                }
                spot = Some((a, c));
                break;
            }
            if let Some((a, c)) = spot {
                self.item("r", a, y, c, if room.level >= 3 { 40 } else { 25 }, false);
            }
        }
        self.r.0 = saved_seed;
    }
}

pub(crate) fn clear(grid: &Grid, x: f32, y: f32, z: f32) -> bool {
    let [a, b, c] = [x, y, z].map(|v| (v * 2.0).round() as i32);
    (a - 1..=a).all(|i| {
        (c - 1..=c).all(|j| grid.solid(i, b - 1, j) && (b..b + 4).all(|h| !grid.solid(i, h, j)))
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn continuous_depth_blending_resolves_every_vitruvian_family() {
        let mut rng = Rng(0x1234_5678_9abc_def1);
        let mut families = HashSet::new();
        for depth in [0.0f32, 30.0, 60.0, 100.0, 140.0, 190.0, 250.0, 320.0] {
            for _ in 0..80 {
                let th = programme::pick_at(depth, None, None, &mut rng);
                assert!(programme::is(th), "{th}");
                families.insert(vitruvian::insides::inside(th).family);
            }
        }
        assert_eq!(families.len(), vitruvian::insides::FAMILIES.len());
    }
    #[test]
    fn projected_multi_storey_parti_is_connected_and_repeatable() {
        let mut saw_vertical = false;
        for beds in 2..=5 {
            let a = plan(398 + beds as u64, beds);
            let b = plan(398 + beds as u64, beds);
            assert!(a.len() > 1);
            assert_eq!(a.len(), b.len());
            for (i, (x, y)) in a.iter().zip(&b).enumerate() {
                assert_eq!(
                    (x.parent, x.direction, x.dy, x.depth, x.large, x.along_x, x.elongated),
                    (y.parent, y.direction, y.dy, y.depth, y.large, y.along_x, y.elongated)
                );
                assert!(x.direction < 4);
                assert!((-1..=1).contains(&x.dy));
                if x.dy != 0 {
                    saw_vertical = true;
                }
                if i > 0 {
                    assert!(x.parent < i);
                    assert_eq!(x.depth, a[x.parent].depth + 1);
                }
            }
        }
        assert!(saw_vertical, "expected multi-storey parti to emit vertical transitions");
    }
    #[test]
    fn cache_requires_floor_and_headroom() {
        let g = Grid::new(
            json!({"rooms":[{"b":[-4,4,0,4,-4,4],"m":[1,1,1]}],"solids":[{"t":"b","b":[1,2,1,2,1,2],"m":1}],"mass":[],"slides":[],"cuts":[]}),
        );
        assert!(clear(&g, 0.0, 0.0, 0.0));
        assert!(!clear(&g, 0.0, 0.5, 0.0));
        assert!(!clear(&g, 1.5, 0.0, 1.5));
        assert!(!clear(&g, 4.0, 0.0, 0.0));
    }
    #[test]
    fn organic_graph3d_wings_are_deterministic_non_overlapping_and_walkable() {
        let a = Gen::build(4);
        let b = Gen::build(4);
        let org_rooms_a = a["organicWingRooms"].as_u64().unwrap_or(0);
        let org_rooms_b = b["organicWingRooms"].as_u64().unwrap_or(0);
        assert!(org_rooms_a > 0, "expected organic graph3d wing rooms on seed 4");
        assert_eq!(org_rooms_a, org_rooms_b, "organic wing count must be deterministic");
        let wing_rooms = a["wingRooms"].as_u64().unwrap_or(0);
        let wing_caches = a["wingCaches"].as_u64().unwrap_or(0);
        assert!(wing_rooms > 0 && wing_rooms <= 72, "wingRooms={wing_rooms} out of 1..=72");
        assert!(
            wing_caches > 0 && wing_caches <= wing_rooms,
            "wingCaches={wing_caches} out of 1..={wing_rooms}"
        );
        assert!(a["organicConnectors"].as_u64().unwrap_or(0) > 0, "expected organic 3D connectors");

        // Verify zero AABB overlap between any organic room volume and any non-organic core room!
        let rooms = a["rooms"].as_array().unwrap();
        let box6 = |v: &Value| -> [f32; 6] {
            std::array::from_fn(|i| v["b"][i].as_f64().unwrap_or(0.0) as f32)
        };
        let organic: Vec<[f32; 6]> = rooms
            .iter()
            .filter(|r| r["organic"] == true)
            .map(box6)
            .collect();
        let core: Vec<[f32; 6]> = rooms
            .iter()
            .filter(|r| r["organic"] != true)
            .map(box6)
            .collect();
        assert!(!organic.is_empty());
        assert!(!core.is_empty());
        for o in &organic {
            for c in &core {
                assert!(
                    !Gen::boxes_overlap(o, c),
                    "organic room {o:?} overlaps core room {c:?}"
                );
            }
        }
        // Seed 4 garden must keep all 12 courts intact.
        let garden_count = rooms.iter().filter(|r| r["garden"] == true).count();
        assert_eq!(garden_count, 12, "seed 4 garden must preserve all 12 courts");

        // Verify voxel walkability & open connectivity between the first organic annex room
        // and its neighboring core host room + sibling organic rooms on the 0.5 m Grid!
        let grid = Grid::new(a);
        let root = organic[0];
        let start = (
            ((root[0] + root[1]) * 0.5 * 2.0).floor() as i32,
            (root[2] * 2.0).floor() as i32 + 1,
            ((root[4] + root[5]) * 0.5 * 2.0).floor() as i32,
        );
        let open = |c: (i32, i32, i32)| !grid.solid(c.0, c.1, c.2) && !grid.solid(c.0, c.1 + 1, c.2);
        assert!(open(start), "organic root floor center {start:?} must have standing clearance");

        // Bounded 3D BFS from the organic root: must reach a core host room via the cut bridge
        // AND at least 3 distinct organic room volumes (proving traversal across 3D connectors
        // beyond the root room's own 1-2 composite sub-volumes).
        let mut seen = HashSet::with_capacity(32768);
        let mut q = VecDeque::from([start]);
        seen.insert(start);
        let mut reached_core = false;
        let mut reached_org_vols = HashSet::new();
        let contains = |b: &[f32; 6], c: (i32, i32, i32)| {
            let (x, y, z) = (c.0 as f32 * 0.5 + 0.25, c.1 as f32 * 0.5 + 0.25, c.2 as f32 * 0.5 + 0.25);
            x > b[0] && x < b[1] && y > b[2] && y < b[3] && z > b[4] && z < b[5]
        };
        while let Some(c) = q.pop_front() {
            if !reached_core && core.iter().any(|b| contains(b, c)) {
                reached_core = true;
            }
            for (oi, b) in organic.iter().enumerate() {
                if contains(b, c) {
                    reached_org_vols.insert(oi);
                }
            }
            if reached_core && reached_org_vols.len() >= 3 {
                break;
            }
            if seen.len() >= 120_000 {
                break;
            }
            for d in [(1, 0, 0), (-1, 0, 0), (0, 0, 1), (0, 0, -1), (0, -1, 0), (0, 1, 0)] {
                let n = (c.0 + d.0, c.1 + d.1, c.2 + d.2);
                if (n.0 - start.0).abs() <= 96
                    && (n.1 - start.1).abs() <= 48
                    && (n.2 - start.2).abs() <= 96
                    && !seen.contains(&n)
                    && open(n)
                {
                    seen.insert(n);
                    q.push_back(n);
                }
            }
        }
        assert!(reached_core, "organic annex must connect walkably to its host core room (visited {})", seen.len());
        assert!(
            reached_org_vols.len() >= 3,
            "organic annex must connect across 3D connectors to sibling organic rooms (reached {} vols, visited {})",
            reached_org_vols.len(),
            seen.len()
        );
    }
}
