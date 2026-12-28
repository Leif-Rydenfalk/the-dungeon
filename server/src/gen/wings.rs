//! Project multi-storey Vitruvian floor plans (`parti::solve`) onto the dungeon
//! lattice. Nothing is locked to flat single levels or hardcoded level tables:
//! plans may rise or descend across storeys via procedurally varied stair/ramp/
//! ladder towers, grow into double-height grand halls and rectangular galleries,
//! blend Vitruvian interior programmes continuously by depth and neighborhood,
//! and merge organically with adjacent corridors.
use super::*;
use vitruvian::{math, parti};

const RING: [(i32, i32); 4] = [(1, 0), (0, 1), (-1, 0), (0, -1)];
const MAX_WING_ROOMS: usize = 72;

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
            if added >= MAX_WING_ROOMS || all_anchors.is_empty() {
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
                let remaining = MAX_WING_ROOMS.saturating_sub(self.rooms.len() - base);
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
}

fn clear(grid: &Grid, x: f32, y: f32, z: f32) -> bool {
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
}
