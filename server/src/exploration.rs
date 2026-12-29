//! Shared, per-layout exploration. Crates are derived without advancing the
//! generator, gameplay RNG or entity counter. Only their broken IDs are saved.
use super::{add, blood_kernel, gen, jp, len, norm, sub, v3, Game, Rng, V3};
use blood_kernel::Vec3;
use serde_json::{json, Value};

#[cfg(test)]
mod tests;

const CRATE_CANDIDATES: usize = 64;

#[derive(Clone, Copy)]
pub(super) struct SupplyCrate {
    pub(super) id: usize,
    p: V3, // centre of the base of a one-metre cube
    kind: &'static str,
}

pub(super) fn depth(p: V3) -> i32 {
    (-p[1]).max(0.0).round() as i32
}

fn contains(b: &[f32; 6], p: V3) -> bool {
    (0..3).all(|i| p[i] >= b[i * 2] && p[i] < b[i * 2 + 1])
}

impl Game {
    pub(super) fn room_at(&self, p: V3) -> Option<usize> {
        self.turns_at.boxes.iter().position(|b| contains(b, p))
    }

    pub(super) fn discover(&mut self, i: usize) {
        let player = &self.players[i];
        // GEN 17 includes overlapping volumes (e.g. vault and arena). Count
        // every index so the first match cannot permanently hide the next.
        for (id, b) in self.turns_at.boxes.iter().enumerate() {
            if contains(b, player.p) && self.discovered.insert(id) {
                self.save_dirty = true;
                self.announce_discovery(i, id);
            }
        }
    }

    fn announce_discovery(&self, i: usize, id: usize) {
        let player = &self.players[i];
        let room = &self.lvl["rooms"][id];
        let theme = room["th"].as_str().unwrap_or("chamber");
        let name = room["name"].as_str().map(str::to_owned).unwrap_or_else(|| {
            let mut title = theme.replace('-', " ");
            if let Some(first) = title.get_mut(..1) {
                first.make_ascii_uppercase();
            }
            format!("{title} {}", id + 1)
        });
        let found = self.discovered.len();
        let total = self.turns_at.boxes.len();
        self.all(json!({
            "t":"discover", "room":id, "name":name, "theme":theme,
            "depth":depth(player.p), "found":found, "total":total,
            "pct":100 * found / total, "by":player.name
        }));
    }

    pub(super) fn place_crates(&mut self) {
        // Prioritize spawn rooms, then sample across all floors. Bound cold grid
        // probes and the size of every world packet even in very large dungeons.
        let starts: Vec<_> = self.lvl["spawns"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|s| self.room_at(v3(&s["p"])))
            .collect();
        let mut candidates = Vec::new();
        for (room, b) in self.turns_at.boxes.iter().enumerate() {
            if b[1] - b[0] < 3.0
                || b[5] - b[4] < 3.0
                || b[3] - b[2] < 2.0
                || matches!(
                    self.lvl["rooms"][room]["th"].as_str(),
                    Some("stair" | "shaft" | "well" | "lava")
                )
            {
                continue;
            }
            let seed = blood_kernel::splitmix64(self.seed ^ 0xc4a7_e500 ^ room as u64);
            candidates.push((!starts.contains(&room), seed, room));
        }
        candidates.sort_unstable();
        let snap = |x: f32| (x * 2.0).round() * 0.5;
        for (_, seed, room) in candidates.into_iter().take(CRATE_CANDIDATES) {
            let b = self.turns_at.boxes[room];
            let mut rng = Rng(seed | 1);
            for _ in 0..3 {
                let x = snap(rng.r(b[0] + 1.25, b[1] - 1.25));
                let y = snap(b[2]);
                let z = snap(rng.r(b[4] + 1.25, b[5] - 1.25));
                let p = [x, y, z];
                if !gen::clear_floor(&self.g, x, y, z)
                    || self.loot.occupied(p)
                    || self.crates.iter().any(|c| len(sub(p, c.p)) < 2.0)
                    || ["spawns", "uses"].iter().any(|&key| {
                        self.lvl[key]
                            .as_array()
                            .into_iter()
                            .flatten()
                            .any(|v| len(sub(p, v3(&v["p"]))) < 2.0)
                    })
                {
                    continue;
                }
                let kind = match rng.n(8) {
                    0 => "relic",
                    1..=3 => "ammo",
                    _ => "gold",
                };
                self.crates.push(SupplyCrate {
                    id: room + 1,
                    p,
                    kind,
                });
                break;
            }
        }
    }

    pub(super) fn intact_crates(&self) -> Vec<Value> {
        self.crates
            .iter()
            .filter(|c| !self.broken.contains(&c.id))
            .map(|c| json!({"id":c.id, "p":jp(c.p), "kind":c.kind}))
            .collect()
    }

    pub(super) fn use_crate(&mut self, i: usize, id: usize) {
        let Some(&c) = self.crates.iter().find(|c| c.id == id) else {
            return;
        };
        if !self.broken.contains(&id) && self.reachable(self.players[i].p, c.p, 3.0) {
            self.break_crate(i, c);
        }
    }

    // Called only after the weapon and magazine checks. Never accept a client
    // hit ID as proof of a hit. Stop at the first intact crate along the shot.
    pub(super) fn shoot_crate(&mut self, i: usize, o: V3, d: V3, m: &Value) -> bool {
        let eye = add(self.players[i].p, [0.0, 1.0, 0.0], 1.0);
        let vector = |v: &Value| {
            v.as_array()
                .is_some_and(|v| v.len() == 3 && v.iter().all(Value::is_number))
        };
        if len(sub(eye, o)) > 1.5 || !vector(&m["o"]) {
            return false;
        }
        // Spread changes the ray. Use the actual tracer segment when available,
        // and allow at most one shatter per accepted shot.
        if let Some(ends) = m["e"].as_array().filter(|ends| !ends.is_empty()) {
            return ends.iter().take(12).any(|end| {
                if !vector(end) {
                    return false;
                }
                let ray = sub(v3(end), o);
                self.crate_ray(i, eye, o, norm(ray), len(ray).min(48.0))
            });
        }
        vector(&m["d"]) && self.crate_ray(i, eye, o, d, 48.0)
    }

    fn crate_ray(&mut self, i: usize, eye: V3, o: V3, d: V3, range: f32) -> bool {
        if len(d) < 0.99 {
            return false;
        }
        let end = Vec3::from_array(add(o, d, range));
        let hit = self
            .crates
            .iter()
            .filter_map(|&c| {
                let [x, y, z] = c.p;
                let bounds = [x - 0.5, x + 0.5, y, y + 1.0, z - 0.5, z + 0.5];
                if self.broken.contains(&c.id)
                    || !blood_kernel::ray_slab(Vec3::from_array(o), end, bounds)
                {
                    return None;
                }
                let delta = sub([x, y + 0.5, z], o);
                let distance =
                    (delta[0] * d[0] + delta[1] * d[1] + delta[2] * d[2]).clamp(0.0, range);
                Some((distance, c))
            })
            .min_by(|a, b| a.0.total_cmp(&b.0));
        let Some((distance, c)) = hit else {
            return false;
        };
        let target = add(o, d, distance);
        if self.at(o)
            || !self.los(eye, o)
            || self.crosses_door(eye, o)
            || !self.los(o, target)
            || self.crosses_door(o, target)
        {
            return false;
        }
        self.break_crate(i, c)
    }

    fn break_crate(&mut self, i: usize, c: SupplyCrate) -> bool {
        let player = &self.players[i];
        if !player.on
            || player.dead > 0.0
            || self.turns && player.pid != self.turn
            || !self.broken.insert(c.id)
        {
            return false;
        }
        self.dirty = true;
        self.save_dirty = true;
        self.all(json!({"t":"crateBreak","id":c.id,"p":jp(c.p),"by":player.name}));
        self.drop_at('g', c.p, 5);
        match c.kind {
            "ammo" => self.drop_at('a', c.p, 1),
            "relic" => self.drop_at('k', c.p, 5), // permanent heart upgrade
            _ => self.drop_at('g', c.p, 10),
        }
        true
    }
}
