//! The garden under the first arena. Each court has four open edges.
//! Two outer promenades close the grid into loops without locking the exits.
use super::*;

const FLOOR: f32 = -60.0;

impl Gen {
    fn court(&mut self, x: i32, z: i32, w: i32, d: i32, h: f32, surface: i32) -> usize {
        let floors = (h / S).ceil() as i32;
        assert!(self.free((x, -5, z), (w, d), floors));
        let id = self.put(1, (x, -5, z), (w, d), floors, "hall", h, true);
        let room = &self.rooms[id];
        let (a, b) = (room.x(), room.z());
        self.o_rooms
            .push(json!({"b":[a.0,a.1,FLOOR,FLOOR+h,b.0,b.1],
            "rt":0,"m":[surface,WHITE,if surface == STONE { SKY } else { WHITE }],
            "l":1,"th":"hall","garden":true}));
        id
    }

    fn passage(&mut self, a: usize, b: usize, along_x: bool, wall: f32, at: f32, crawl: bool) {
        let (width, h) = if crawl { (0.75, 1.5) } else { (1.75, 3.5) };
        let narrow = (at - width, at + width);
        let span = (wall - 1.5, wall + 1.5);
        let (x, z, axis) = if along_x {
            (span, narrow, 0)
        } else {
            (narrow, span, 2)
        };
        self.cut(x, (FLOOR, FLOOR + h), z, 0.0, WHITE, axis);
        self.gates
            .push([x.0 - 1.5, x.1 + 1.5, FLOOR, FLOOR + h, z.0 - 1.5, z.1 + 1.5]);
        self.rooms[a].links.push((b, true));
        self.rooms[b].links.push((a, true));
        self.points.push(json!([
            if along_x { wall } else { at },
            FLOOR + h - 0.4,
            if along_x { at } else { wall },
            9.0,
            1.4,
            if crawl { 3 } else { 0 }
        ]));
    }

    pub(super) fn orchard(&mut self, arena: usize) {
        // Keep this wing independent of the random sequence for ordinary rooms.
        let mut rng = Rng(self.r.0 ^ 0x43f8_2a99);
        let wood = self.court(-35, 7, 10, 13, 57.0, STONE);
        let north = self.court(-25, 7, 9, 2, 9.0, WHITE);
        let south = self.court(-25, 18, 9, 2, 9.0, WHITE);
        self.under((-25, -5, 12), (4, 3), 3);
        let x = [-25, -21, -18, -16];
        let mut cells = [[0; 3]; 3];
        for i in 0..3 {
            for j in 0..3 {
                let z = 9 + 3 * j as i32;
                let id = self.court(x[i], z, x[i + 1] - x[i], 3, 11.0, POOL);
                cells[i][j] = id;
                let (u, v) = self.rooms[id].mid();
                self.panels
                    .push(json!([u, FLOOR + 11.0, v, 4.0, 4.0, 5.0, 4]));
                let prev = if i == 0 { wood } else { cells[i - 1][j] };
                self.passage(prev, id, true, x[i] as f32 * S, v, i == 0 || rng.p(0.23));
                if i == 2 {
                    // The landing above the arena stairs occupies z=142..171.
                    self.passage(
                        id,
                        arena,
                        true,
                        -192.0,
                        if j == 1 { 176.0 } else { v },
                        false,
                    );
                }
                let up = if j == 0 { north } else { cells[i][j - 1] };
                self.passage(up, id, false, z as f32 * S, u, rng.p(0.25));
                if j == 2 {
                    self.passage(id, south, false, 216.0, u, false);
                }
                if (i, j) == (0, 1) || (i, j) == (1, 0) || (i, j) == (1, 2) {
                    continue;
                }
                if (i + j) % 2 == 0 {
                    self.steps(
                        'x',
                        u - 7.0,
                        u - 1.0,
                        (v - 2.0, v + 2.0),
                        FLOOR,
                        FLOOR + 3.0,
                        WHITE,
                    );
                    self.steps(
                        'x',
                        u + 7.0,
                        u + 1.0,
                        (v - 2.0, v + 2.0),
                        FLOOR,
                        FLOOR + 3.0,
                        WHITE,
                    );
                    self.bx(
                        (u - 1.0, u + 1.0),
                        (FLOOR, FLOOR + 3.0),
                        (v - 2.0, v + 2.0),
                        POOL,
                    );
                    self.item("e", u, FLOOR + 3.0, v, 5, true);
                } else {
                    self.water
                        .push(json!({"b":[u-8.0,u+8.0,v-11.0,v+11.0],"y":FLOOR+0.35,"k":0}));
                    for side in [-1.0, 1.0] {
                        self.col(u + side * 5.0, v, 0.8, FLOOR, FLOOR + 11.0, WHITE, false);
                    }
                }
            }
        }
        for (id, z) in [(north, 96.0), (south, 228.0)] {
            self.passage(wood, id, true, -300.0, z, true);
            self.passage(id, arena, true, -192.0, z, false);
            for k in 0..5 {
                self.panels.push(json!([
                    -290.0 + 21.0 * k as f32,
                    FLOOR + 9.0,
                    z,
                    2.0,
                    3.0,
                    4.0,
                    4
                ]));
            }
        }
        // Both Vitruvian venues must leave a clear cross between all four entrances.
        // Generate only after all gates have been cut, including those from later courts.
        let old_seed = self.r.0;
        for (id, kind) in [(cells[1][0], "water-park"), (cells[1][2], "winter-garden")] {
            if !programme::is(kind) {
                continue;
            }
            let mut r = self.rooms[id].clone();
            r.th = kind;
            let (x, z) = r.mid();
            self.near = self.gates.clone();
            self.near
                .push([x - 2.0, x + 2.0, FLOOR, FLOOR + 4.0, r.z().0, r.z().1]);
            self.near
                .push([r.x().0, r.x().1, FLOOR, FLOOR + 4.0, z - 2.0, z + 2.0]);
            self.programme(&r, kind);
            self.near.clear();
        }
        self.r.0 = old_seed;
        // The fall transfer lands above a shelf. Both banks have stairs to dry ground.
        self.cut(
            (-277.0, -261.0),
            (-95.0, -59.5),
            (153.0, 171.0),
            0.0,
            POOL,
            1,
        );
        self.water
            .push(json!({"k":0,"b":[-277,-261,153,171],"y":-60.5,"pitExit":true}));
        self.bx((-271.0, -267.0), (-95.0, -62.0), (160.0, 164.0), WHITE);
        for side in [-1.0, 1.0] {
            self.steps(
                'x',
                -269.0 + side * 2.0,
                -269.0 + side * 8.0,
                (160.0, 164.0),
                -62.0,
                FLOOR,
                POOL,
            );
        }
        for k in 0..5 {
            let z = 99.0 + k as f32 * 31.0;
            let peak = rng.r(23.0, 43.0);
            let u = rng.r(-401.0, -384.0);
            self.ms(
                7,
                (u - 16.0, u + 16.0),
                (FLOOR, FLOOR + peak),
                (z - 13.0, z + 13.0),
                &[1.0, 1.0],
                ROCK,
            );
            self.ms(
                7,
                (u - 4.0, u + 4.0),
                (FLOOR + peak * 0.76, FLOOR + peak + 1.0),
                (z - 4.0, z + 4.0),
                &[1.0, 1.0],
                WHITE,
            );
            for p in 0..3 {
                let x = -375.0 + 21.0 * p as f32 + rng.r(-4.0, 4.0);
                let h = rng.r(-34.0, -16.0);
                for (offset, r) in [(-7.0, 6.0), (0.0, 9.0), (8.0, 5.0)] {
                    self.ms(
                        3,
                        (x + offset - r, x + offset + r),
                        (h - r * 0.4, h + r * 0.4),
                        (z - r, z + r),
                        &[],
                        CLOUD,
                    );
                }
                self.points.push(json!([x, -44.0, z, 28.0, 2.1, 4]));
            }
            for _ in 0..12 {
                let x = rng.r(-378.0, -312.0);
                let v = z + rng.r(-9.0, 9.0);
                let h = FLOOR + rng.r(6.0, 15.0);
                self.col(x, v, 0.38, FLOOR, h - 2.0, PLY, false);
                self.ms(
                    7,
                    (x - 2.6, x + 2.6),
                    (FLOOR + 2.5, h),
                    (v - 2.6, v + 2.6),
                    &[1.0, 1.0],
                    ALIEN,
                );
            }
        }
        debug_assert!(cells
            .iter()
            .flatten()
            .all(|i| self.rooms[*i].links.len() == 4));
    }
}
