//! Positions in a generated dungeon are immutable. Index them once, preserving
//! original array indices because the save file and browser refer to those IDs.
use super::{v3, Game, HashMap, Value, V3};

#[derive(Clone, Copy)]
struct Item {
    id: usize,
    p: V3,
    vein: bool,
    kind: char,
    amount: i64,
}

pub(super) struct Loot(HashMap<[i32; 3], Vec<Item>>);

fn cell(p: V3) -> [i32; 3] {
    p.map(|x| (x / 4.0).floor() as i32)
}

impl Loot {
    pub(super) fn new(level: &Value) -> Self {
        let mut map = HashMap::<_, Vec<Item>>::new();
        for (id, l) in level["loot"].as_array().into_iter().flatten().enumerate() {
            let Some(kind) = l["k"].as_str().and_then(|s| s.chars().next()) else {
                continue;
            };
            let p = v3(&l["p"]);
            map.entry(cell(p)).or_default().push(Item {
                id,
                p,
                kind,
                vein: l["vein"] == 1,
                amount: l["n"].as_i64().unwrap_or(1),
            });
        }
        Self(map)
    }

    pub(super) fn occupied(&self, p: V3) -> bool {
        self.nearby(p, 1.0).iter().any(|item| super::len(super::sub(item.p, p)) < 1.0)
    }

    fn nearby(&self, p: V3, radius: f32) -> Vec<Item> {
        let lo = cell(p.map(|x| x - radius));
        let hi = cell(p.map(|x| x + radius));
        let mut close = Vec::new();
        for x in lo[0]..=hi[0] {
            for y in lo[1]..=hi[1] {
                for z in lo[2]..=hi[2] {
                    if let Some(items) = self.0.get(&[x, y, z]) {
                        close.extend_from_slice(items);
                    }
                }
            }
        }
        close
    }
}

// Pay exactly the embedded amount, whether mined in one blast or many hits.
pub(super) fn fragments(n: i64, before: i64, after: i64) -> impl Iterator<Item = i64> {
    let count = |hp: i64| (hp.clamp(0, 60) + 4) / 5;
    (count(after)..count(before))
        .map(move |j| n * (j + 1) / 12 - n * j / 12)
        .filter(|&v| v > 0)
}

impl Game {
    pub(super) fn blast_veins(&mut self, p: V3) {
        for item in self.loot.nearby(p, 4.0) {
            if item.vein && super::len(super::sub(item.p, p)) < 4.0 {
                self.vein(item.id, 100);
            }
        }
    }

    // Geometry rays sample at 40 cm intervals, but a closed door can be thinner.
    // Intersect the actual door slabs in the few buckets touched by a pickup.
    pub(super) fn crosses_door(&self, a: V3, b: V3) -> bool {
        let lo = cell(std::array::from_fn(|i| a[i].min(b[i])));
        let hi = cell(std::array::from_fn(|i| a[i].max(b[i])));
        for x in lo[0]..=hi[0] {
            for y in lo[1]..=hi[1] {
                for z in lo[2]..=hi[2] {
                    let Some(doors) = self.leaf.get(&(x,y,z)) else { continue };
                    for (bounds, id) in doors {
                        if self.doors.contains(id) { continue }
                        let (mut enter, mut exit) = (0.0_f32, 1.0_f32);
                        if (0..3).all(|i| {
                            let d = b[i] - a[i];
                            let (min, max) = (bounds[2*i], bounds[2*i+1]);
                            if d == 0.0 { return a[i] >= min && a[i] <= max }
                            let (u, v) = ((min-a[i])/d, (max-a[i])/d);
                            enter = enter.max(u.min(v));
                            exit = exit.min(u.max(v));
                            enter <= exit
                        }) { return true }
                    }
                }
            }
        }
        false
    }

    pub(super) fn reachable(&self, p: V3, q: V3, radius: f32) -> bool {
        (p[1] - q[1]).abs() < 1.8
            && (p[0] - q[0]).powi(2) + (p[2] - q[2]).powi(2) < radius * radius
            && !self.crosses_door([p[0], p[1] + 0.9, p[2]], [q[0], q[1] + 0.35, q[2]])
            && self.los([p[0], p[1] + 0.9, p[2]], [q[0], q[1] + 0.35, q[2]])
    }

    pub(super) fn collect(&mut self, i: usize) {
        let player = &self.players[i];
        if !player.on || player.dead > 0.0 || self.turns && player.pid != self.turn {
            return;
        }
        let p = player.p;
        for item in self.loot.nearby(p, 1.85) {
            if self.taken.contains(&item.id) || !self.reachable(p, item.p, 1.85) {
                continue;
            }
            if item.vein {
                self.vein(item.id, 100);
            } else if self.give(i, item.kind, item.amount) {
                self.taken.insert(item.id);
                self.dirty = true;
            }
        }
        let mut j = 0;
        while j < self.drops.len() {
            let d = &self.drops[j];
            if self.t >= d.ready && self.reachable(p, d.p, 2.4) && self.give(i, d.k, d.n) {
                self.drops.swap_remove(j);
            } else {
                j += 1;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn index_preserves_ids_across_negative_cell_boundaries() {
        let loot = Loot::new(&json!({"loot":[
            {"k":"g","p":[50,0,0],"n":5},
            {"k":"r","p":[0.2,-4.1,-8.1],"n":25}
        ]}));
        let found = loot.nearby([-0.2, -3.9, -7.9], 1.85);
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].id, 1);
        assert_eq!(found[0].kind, 'r');
        assert_eq!(found[0].amount, 25);
    }

    #[test]
    fn mining_cannot_multiply_ore() {
        for n in [1, 5, 12, 31, 1200] {
            for damage in 1..=100 {
                let mut hp = 60;
                let mut total = 0;
                while hp > 0 {
                    total += fragments(n, hp, hp - damage).sum::<i64>();
                    hp -= damage;
                }
                assert_eq!(total, n);
            }
        }
    }

    fn room() -> Game {
        Game::from_level(
            1,
            json!({
                "rooms":[{"b":[-4,4,0,4,-4,4]}],
                "doors":[{"id":"gate","x":[0.5,1.0],"y":[0,3],"z":[-1,1]}],
                "cuts":[],"slides":[],"solids":[],"monsters":[],"bosses":[],"lifts":[],
                "loot":[{"k":"r","p":[1.5,0,0],"n":25},{"k":"h","p":[0,0,0],"n":20}]
            }),
        )
    }

    #[test]
    fn thin_door_between_ray_samples_still_blocks_loot() {
        let mut game = room();
        game.leaf.clear();
        game.leaf.insert((0,0,0), vec![([-0.15,0.15,0.0,3.0,-1.0,1.0], "gate".into())]);
        let (p,q) = ([-0.9,0.0,0.0], [0.9,0.0,0.0]);
        assert!(!game.reachable(p,q,1.85));
        game.doors.insert("gate".into());
        assert!(game.reachable(p,q,1.85));
    }

    #[test]
    fn pickups_respect_closed_doors_turns_and_save_state() {
        let mut game = room();
        for name in ["a", "b"] {
            let mut p = game.fresh(1, name, name, "#fff");
            p.p = [0.0; 3];
            game.players.push(p);
        }
        game.turns = true;
        game.turn = game.players[1].pid;
        game.collect(0);
        assert!(game.taken.is_empty());
        game.collect(1);
        assert_eq!(game.players[1].gold, 5);
        assert_eq!(game.players[1].armor, 0.0);
        game.doors.insert("gate".into());
        game.collect(1);
        game.collect(1);
        assert_eq!(game.players[1].armor, 25.0);
        assert_eq!(game.players[1].total, 5);
        let mut restored = room();
        restored.load(&game.save());
        assert_eq!(restored.taken.len(), 2);
        assert_eq!(restored.players[1].armor, 25.0);
        assert_eq!(restored.players[1].gold, 5);
    }

    #[test]
    fn duplicate_weapon_preserves_rank_and_hand() {
        let mut game = room();
        let p = game.fresh(1, "a", "a", "#fff");
        game.players.push(p);
        assert!(game.give(0, 'u', 106));
        assert!(game.give(0, 'w', 3));
        assert!(game.give(0, 'w', 1));
        assert_eq!(game.players[0].w, 3);
        assert_eq!(game.players[0].gold, 15);
        assert_eq!(game.players[0].fine[1], 6);
    }
}
