//! Project Vitruvian floor plans onto the dungeon lattice. Only the spanning
//! tree of internal gates is needed. A blocked arm can stop without stranding
//! its children or changing the route between levels.
use super::*;
use vitruvian_plan::{math, parti};

const STORIES: [[&[&str]; 3]; 3] = [
    [
        &[
            "hotel-lobby",
            "hotel-corridor",
            "wardrobe-hall",
            "marble-bath",
            "hotel-pool",
            "infinity-pool",
        ],
        &[
            "mall-street",
            "arcade",
            "bowling",
            "food-court",
            "cinema-foyer",
            "cinema",
        ],
        &[
            "shower-rooms",
            "bath-house",
            "water-park",
            "pool-rings",
            "pool-terraces",
            "cistern",
        ],
    ],
    [
        &[
            "ticket-hall",
            "platform",
            "departure-gate",
            "baggage-claim",
            "lost-property",
            "bunker-metro",
        ],
        &[
            "school-corridor",
            "classrooms",
            "lecture-hall",
            "laboratory",
            "care-corridors",
            "operating",
        ],
        &[
            "white-gallery",
            "enfilade",
            "sculpture-hall",
            "wax-hall",
            "dark-gallery",
            "museum-store",
        ],
    ],
    [
        &[
            "warehouse",
            "control-room",
            "turbine-hall",
            "boiler-hall",
            "cold-store",
            "ghost-factory",
        ],
        &[
            "carved-gate",
            "temple-forest",
            "nave",
            "throne-hall",
            "crypt",
            "columbarium",
        ],
        &[
            "greenhouse",
            "winter-garden",
            "hedge-maze",
            "hanging-gardens",
            "cathedral-canyon",
            "titan-hall",
        ],
    ],
];

struct Bay {
    parent: usize,
    direction: usize,
    large: bool,
    depth: usize,
}

// Parent indices refer to the projected tree, never to the solver's cell IDs.
fn plan(seed: u64, level: usize) -> Vec<Bay> {
    let mut lock = vec![None; parti::GRAMMAR.families.len()];
    lock[parti::STACK] = Some(0);
    let Some(p) = parti::solve(&lock, 2 + level, 1.0, 3.2, &mut math::Rng::new(seed)) else {
        return vec![];
    };
    let root = p.edges[p.entry].a;
    let mut seen = HashSet::from([root]);
    let mut queue = VecDeque::from([(root, 0, 0)]);
    let mut bays = vec![Bay {
        parent: 0,
        direction: seed as usize % 4,
        large: true,
        depth: 0,
    }];
    while let Some((cell, parent, depth)) = queue.pop_front() {
        let c = parti::middle(&p.cells[cell].c);
        for gate in &p.gates {
            let e = &p.edges[gate.edge];
            let j = if e.a == cell {
                e.b
            } else if e.b == cell {
                e.a
            } else {
                continue;
            };
            if j >= p.cells.len() || p.cells[j].storey != 0 || !seen.insert(j) {
                continue;
            }
            let target = &p.cells[j].c;
            let t = parti::middle(target);
            let (dx, dz) = (t.x - c.x, t.y - c.y);
            let direction = if dx.abs() >= dz.abs() {
                usize::from(dx < 0.0)
            } else {
                2 + usize::from(dz < 0.0)
            };
            queue.push_back((j, bays.len(), depth + 1));
            bays.push(Bay {
                parent,
                direction,
                large: parti::area(target).abs() >= 16.0,
                depth: depth + 1,
            });
        }
    }
    bays
}

impl Gen {
    fn annex(&mut self, from: usize, bay: &Bay, th: &'static str) -> Option<usize> {
        let r = self.rooms[from].clone();
        let d = bay.direction;
        // Prefer the architect's bearing, then either turn, then back.
        for side in [d, d ^ 2, d ^ 3, d ^ 1] {
            let dir = DIRS[side];
            let along = dir.0 != 0;
            let span = if along { r.n.1 } else { r.n.0 };
            for width in (1..=if bay.large { 2 } else { 1 }).rev() {
                for offset in 0..span {
                    let wall = |u: i32, n: i32| {
                        if u < 0 {
                            0
                        } else if u > 0 {
                            n - 1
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
                        c.0 + dir.0.min(0) * width + dir.0.max(0),
                        c.1,
                        c.2 + dir.1.min(0) * width + dir.1.max(0),
                    );
                    let n = (width, width);
                    // Both rooms have zero padding, so the existing clearance test applies before insertion.
                    if !self.free(start, n, 1) || !self.fits(from, from, c, dir) {
                        continue;
                    }
                    let size = width as f32 * S - 2.0;
                    let h = programme::high(th, (size, size), 9.5, self.r.0)?;
                    let id = self.put(r.l, start, n, 1, th, h, false);
                    self.open(from, id, c, dir, 0.0);
                    return Some(id);
                }
            }
        }
        None
    }

    pub(super) fn add_wings(&mut self) -> Vec<usize> {
        let base = self.rooms.len();
        for (i, stories) in STORIES.iter().enumerate() {
            let level = i as i32 + 1;
            let mut anchors: Vec<_> = (0..base)
                .filter(|&j| {
                    let r = &self.rooms[j];
                    r.l == level
                        && r.nf == 1
                        && r.pad == (0.0, 0.0)
                        && !r.special
                        && r.busy.is_empty()
                        && r.land.is_empty()
                        && programme::is(r.th)
                        && !r.links.is_empty()
                })
                .collect();
            let bays = plan(self.r.0, i + 1);
            let first = self.r.n(stories.len());
            for w in 0..=i {
                let story = stories[(first + w) % stories.len()];
                let mut ids: Vec<Option<usize>> = Vec::new();
                for bay in bays.iter().take(8 + 3 * i) {
                    let theme = story[bay.depth.min(story.len() - 1)];
                    let id = if bay.depth == 0 {
                        let mut root = None;
                        while !anchors.is_empty() && root.is_none() {
                            let a = anchors.swap_remove(self.r.n(anchors.len()));
                            root = self.annex(a, bay, theme);
                        }
                        root
                    } else {
                        ids[bay.parent].and_then(|a| self.annex(a, bay, theme))
                    };
                    ids.push(id);
                }
            }
        }
        (base..self.rooms.len()).collect()
    }

    // One cache at most per room. Search away from the centre first, with
    // floor support and a standing player's clearance on the half-metre grid.
    pub(super) fn stock_wings(&mut self, wings: &[usize], grid: &Grid) {
        let mut health = [0; 4];
        for &id in wings {
            let room = &self.rooms[id];
            let level = room.l as usize;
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
    fn all_wing_interiors_resolve() {
        for story in STORIES.iter().flatten() {
            for &th in *story {
                assert!(programme::is(th), "{th}");
            }
        }
    }
    #[test]
    fn projected_gates_are_connected_and_repeatable() {
        for level in 1..=3 {
            let a = plan(398, level);
            let b = plan(398, level);
            assert!(a.len() > 1);
            assert_eq!(a.len(), b.len());
            for (i, (x, y)) in a.iter().zip(&b).enumerate() {
                assert_eq!(
                    (x.parent, x.direction, x.depth, x.large),
                    (y.parent, y.direction, y.depth, y.large)
                );
                assert!(x.direction < 4);
                if i > 0 {
                    assert!(x.parent < i);
                    assert_eq!(x.depth, a[x.parent].depth + 1);
                }
            }
        }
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
