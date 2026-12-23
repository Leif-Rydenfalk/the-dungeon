//! Dream dungeon server. One world, shared by everyone, that never resets by itself:
//! taken loot, dead monsters, pulled levers and broken walls stay that way until "reset".
mod bake;
mod gen;
use axum::{extract::{ws::{Message, WebSocket, WebSocketUpgrade}, State}, http::{header, HeaderValue}, response::{IntoResponse, Response}, routing::get, Router};
use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use std::{collections::{HashMap, HashSet}, path::PathBuf, sync::{Arc, Mutex}, time::Duration};
use tokio::sync::mpsc;

type V3 = [f32; 3];
fn v3(v: &Value) -> V3 { let f = |i: usize| v[i].as_f64().filter(|x| x.is_finite()).unwrap_or(0.0).clamp(-4000.0, 4000.0) as f32; [f(0), f(1), f(2)] }
fn sub(a: V3, b: V3) -> V3 { [a[0]-b[0], a[1]-b[1], a[2]-b[2]] }
fn add(a: V3, b: V3, k: f32) -> V3 { [a[0]+b[0]*k, a[1]+b[1]*k, a[2]+b[2]*k] }
fn len(a: V3) -> f32 { (a[0]*a[0]+a[1]*a[1]+a[2]*a[2]).sqrt() }
fn norm(a: V3) -> V3 { let l = len(a).max(1e-5); [a[0]/l, a[1]/l, a[2]/l] }
fn r2(x: f32) -> f64 { (x as f64*100.0).round()/100.0 }
fn jp(p: V3) -> Value { json!([r2(p[0]), r2(p[1]), r2(p[2])]) }
fn range(v: &Value, p: V3, pad: f32) -> bool { (0..3).all(|i| { let r = &v[i]; p[i] >= r[0].as_f64().unwrap() as f32-pad && p[i] <= r[1].as_f64().unwrap() as f32+pad }) }

use gen::{Gen, Grid, Rng};

#[derive(Clone)]
struct Player { pid: u32, conn: u64, key: String, name: String, color: String, p: V3, v: V3, yaw: f32, pitch: f32, flags: i64, w: usize, hp: f32, maxhp: f32, armor: f32, gold: i64, total: i64, guns: [bool; 4], ammo: [i64; 4], lvl: i64, dead: f32, deaths: i64, kills: i64, on: bool, safe: f32, dev: String, seen: f64, hold: f64 }
struct Mob { id: u32, k: char, p: V3, vy: f32, yaw: f32, hp: f32, max: f32, awake: bool, cd: f32, atk: f32, temp: bool, push: V3 }
struct Boss { id: i64, name: String, p: V3, home: Value, start: V3, floor: f32, hp: f32, max: f32, st: u8, yaw: f32, t: f32, atk: u8, n: u32, to: V3, vy: f32, dead: bool }
struct Shot { id: u32, k: char, p: V3, v: V3, life: f32, owner: u32, dmg: f32 }
struct Drop { id: u32, k: char, p: V3, from: V3, n: i64 }
struct Lift { id: String, x: [f32; 2], z: [f32; 2], y0: f32, y1: f32, y: f32, speed: f32, dir: f32, wait: f32 }

struct Game {
    lvl: Value, seed: u64, g: Grid, rng: Rng, next: u32, t: f64,
    players: Vec<Player>, mobs: Vec<Mob>, bosses: Vec<Boss>, shots: Vec<Shot>, drops: Vec<Drop>, lifts: Vec<Lift>,
    taken: HashSet<usize>, veins: HashMap<usize, i64>, doors: HashSet<String>, lamps: [bool; 3], dark: bool, dark_cd: f32, 
    elev: f32, won: bool, time: f64, pvp: bool, turns: bool, turn: u32, dirty: bool, save_dirty: bool,
    conns: HashMap<u64, mpsc::Sender<String>>, lob: HashMap<u64, Vec<(String, i64)>>,
}

const MAXP: usize = 16;
/// Open to strangers (DUNGEON_URL is the address they use): nobody can erase or change the shared world, a name alone
/// does not open somebody else's progress, and one noisy connection cannot drown the others.
fn public() -> Option<&'static str> { static P: std::sync::OnceLock<Option<String>> = std::sync::OnceLock::new(); P.get_or_init(|| std::env::var("DUNGEON_URL").ok()).as_deref() }
const WALKED: [u64; 2] = [4, 11]; // dungeons walked from end to end by tools/explore.mjs; a public world only uses these
impl Game {
    fn new(seed: u64) -> Self {
        let t = std::time::Instant::now(); let lvl = Gen::build(seed); println!("dungeon {seed}: {} rooms per level, made in {:?}", lvl["counts"], t.elapsed()); let g = Grid::new(lvl.clone());
        let mut s = Game { lvl, seed, g, rng: Rng(seed.wrapping_mul(31) | 1), next: 1, t: 0.0, players: vec![], mobs: vec![], bosses: vec![], shots: vec![], drops: vec![], lifts: vec![], taken: HashSet::new(), veins: HashMap::new(), doors: HashSet::new(), lamps: [true, false, true], dark: false, dark_cd: 4.0, elev: 0.0, won: false, time: 0.0, pvp: false, turns: false, turn: 0, dirty: true, save_dirty: true, conns: HashMap::new(), lob: HashMap::new() };
        s.populate(); s
    }
    fn populate(&mut self) {
        let l = self.lvl.clone();
        for m in l["monsters"].as_array().unwrap() { let k = m["k"].as_str().unwrap().chars().next().unwrap(); self.mob(k, v3(&m["p"]), false); }
        for b in l["bosses"].as_array().unwrap() { let p = v3(&b["p"]); let hp = b["hp"].as_f64().unwrap() as f32; self.bosses.push(Boss { id: b["id"].as_i64().unwrap(), name: b["name"].as_str().unwrap().into(), p, home: b["home"].clone(), start: p, floor: b["floor"].as_f64().unwrap() as f32, hp, max: hp, st: 0, yaw: std::f32::consts::PI, t: 0.0, atk: 0, n: 0, to: p, vy: 0.0, dead: false }); }
        for f in l["lifts"].as_array().unwrap() { let q = |k: &str, i: usize| f[k][i].as_f64().unwrap() as f32; let y0 = f["y0"].as_f64().unwrap() as f32; self.lifts.push(Lift { id: f["id"].as_str().unwrap().into(), x: [q("x",0), q("x",1)], z: [q("z",0), q("z",1)], y0, y1: f["y1"].as_f64().unwrap() as f32, y: y0, speed: f["speed"].as_f64().unwrap() as f32, dir: 0.0, wait: 0.0 }); }
    }
    fn mob(&mut self, k: char, p: V3, temp: bool) { let hp = match k { 'c' => 34.0, 's' => 50.0, _ => 170.0 }; let id = self.id(); let yaw = self.rng.r(0.0, 6.28); self.mobs.push(Mob { id, k, p, vy: 0.0, yaw, hp, max: hp, awake: temp, cd: 1.0, atk: 0.0, temp, push: [0.0; 3] }); }
    fn id(&mut self) -> u32 { self.next += 1; self.next }
    fn at(&self, p: V3) -> bool { self.g.solid((p[0]*2.0).floor() as i32, (p[1]*2.0).floor() as i32, (p[2]*2.0).floor() as i32) }
    fn hit(&self, p: V3, r: f32, h: f32) -> bool { let mut y = 0.05; while y < h { for (dx, dz) in [(-r,-r),(r,-r),(-r,r),(r,r),(0.0,0.0)] { if self.at([p[0]+dx, p[1]+y, p[2]+dz]) { return true } } y += 0.45; } false }
    fn los(&self, a: V3, b: V3) -> bool { let d = sub(b, a); let n = (len(d)/0.4).ceil() as i32; (1..n).all(|i| !self.at(add(a, d, i as f32/n as f32))) }
    fn floor(&self, mut p: V3) -> V3 { for _ in 0..200 { if self.at([p[0], p[1]-0.1, p[2]]) { break } p[1] -= 0.1; } p }
    fn all(&self, v: Value) { let s = v.to_string(); for c in self.conns.values() { let _ = c.try_send(s.clone()); } }
    fn to(&self, conn: u64, v: Value) { if let Some(c) = self.conns.get(&conn) { let _ = c.try_send(v.to_string()); } }
    fn say(&self, t: &str) { self.all(json!({"t":"say","m":t})); }
    fn pi(&self, pid: u32) -> Option<usize> { self.players.iter().position(|p| p.pid == pid) }

    fn world(&self) -> Value { json!({"t":"w","taken":self.taken,"doors":self.doors,"lamps":self.lamps,"dark":self.dark,"seed":self.seed.to_string(),"elev":self.elev,"won":self.won,"pvp":self.pvp,"turns":self.turns,"turn":self.turn,"open":public().is_some(),"time":self.time as i64,"lob":self.lob.values().flatten().collect::<Vec<_>>(),"ro":self.players.iter().map(|p| json!([p.name,p.color,p.lvl,p.on])).collect::<Vec<_>>()}) }
    fn save(&self) -> Value { json!({"taken":self.taken,"veins":self.veins.iter().map(|(k,v)| json!([k,v])).collect::<Vec<_>>(),"doors":self.doors,"lamps":self.lamps,"dark":self.dark,"gen":3,"seed":self.seed.to_string(),"won":self.won,"time":self.time,"pvp":self.pvp,"turns":self.turns,
        "mobs":self.mobs.iter().filter(|m| !m.temp).map(|m| json!([m.k.to_string(),jp(m.p)])).collect::<Vec<_>>(),"bosses":self.bosses.iter().map(|b| b.dead).collect::<Vec<_>>(),
        "drops":self.drops.iter().map(|d| json!([d.k.to_string(),jp(d.p),d.n])).collect::<Vec<_>>(),
        "players":self.players.iter().map(|p| json!({"key":p.key,"name":p.name,"color":p.color,"gold":p.gold,"total":p.total,"guns":p.guns,"ammo":p.ammo,"lvl":p.lvl,"deaths":p.deaths,"kills":p.kills,"maxhp":p.maxhp,"armor":p.armor})).collect::<Vec<_>>()}) }
    fn load(&mut self, s: &Value) {
        let us = |v: &Value| v.as_array().map(|a| a.iter().filter_map(|x| x.as_u64()).collect::<Vec<_>>()).unwrap_or_default();
        self.taken = us(&s["taken"]).into_iter().map(|x| x as usize).collect();
        for v in s["veins"].as_array().into_iter().flatten() { self.veins.insert(v[0].as_u64().unwrap_or(0) as usize, v[1].as_i64().unwrap_or(0)); }
        self.doors = s["doors"].as_array().into_iter().flatten().filter_map(|x| x.as_str().map(String::from)).collect();
        for i in 0..3 { self.lamps[i] = s["lamps"][i].as_bool().unwrap_or(i != 1); }
        self.dark = s["dark"] == true; self.won = s["won"] == true; self.pvp = s["pvp"] == true; self.turns = s["turns"] == true; self.time = s["time"].as_f64().unwrap_or(0.0);
        if self.won { self.lifts[0].y = self.lifts[0].y1; self.elev = -1.0; }
        self.mobs.clear(); for m in s["mobs"].as_array().into_iter().flatten() { let k = m[0].as_str().and_then(|x| x.chars().next()).unwrap_or('c'); self.mob(k, v3(&m[1]), false); }
        for (i, b) in self.bosses.iter_mut().enumerate() { b.dead = s["bosses"][i] == true; }
        for d in s["drops"].as_array().into_iter().flatten() { let id = self.id(); let p = v3(&d[1]); self.drops.push(Drop { id, k: d[0].as_str().and_then(|x| x.chars().next()).unwrap_or('g'), p, from: p, n: d[2].as_i64().unwrap_or(1) }); }
        for p in s["players"].as_array().into_iter().flatten() { let mut q = self.fresh(0, p["key"].as_str().unwrap_or(""), p["name"].as_str().unwrap_or("?"), p["color"].as_str().unwrap_or("#fff")); q.on = false; q.gold = p["gold"].as_i64().unwrap_or(0); q.total = p["total"].as_i64().unwrap_or(0); for i in 0..4 { q.guns[i] = p["guns"][i] == true; q.ammo[i] = p["ammo"][i].as_i64().unwrap_or(0); } q.lvl = p["lvl"].as_i64().unwrap_or(1).clamp(1, 4); q.deaths = p["deaths"].as_i64().unwrap_or(0); q.kills = p["kills"].as_i64().unwrap_or(0); q.maxhp = p["maxhp"].as_f64().unwrap_or(100.0) as f32; q.armor = p["armor"].as_f64().unwrap_or(0.0) as f32; self.players.push(q); }
    }
    fn fresh(&mut self, conn: u64, key: &str, name: &str, color: &str) -> Player { let pid = self.id(); Player { pid, conn, key: key.into(), name: name.into(), color: color.into(), p: [70.0, 94.0, 8.0], v: [0.0; 3], yaw: 0.0, pitch: 0.0, flags: 0, w: 0, hp: 100.0, maxhp: 100.0, armor: 0.0, gold: 0, total: 0, guns: [false; 4], ammo: [0; 4], lvl: 1, dead: 0.0, deaths: 0, kills: 0, on: true, safe: 3.0, dev: String::new(), seen: self.t, hold: 0.0 } }
    fn spawn_at(&mut self, i: usize) { let s = &self.lvl["spawns"][(self.players[i].lvl-1) as usize]; let mut p = v3(&s["p"]); let yaw = s["yaw"].as_f64().unwrap() as f32; p[0] += self.rng.r(-1.5, 1.5); p[2] += self.rng.r(-1.0, 1.0); let q = &mut self.players[i]; q.p = p; q.v = [0.0; 3]; q.yaw = yaw; q.hp = q.maxhp; q.dead = 0.0; q.safe = 2.5; q.hold = self.t+1.0; let (c, m) = (q.conn, json!({"t":"tp","pid":q.pid,"p":jp(p),"yaw":yaw})); self.to(c, m); }
    fn pass_turn(&mut self, from: u32) { if !self.turns { return } let on: Vec<u32> = self.players.iter().filter(|p| p.on).map(|p| p.pid).collect(); if on.is_empty() { self.turn = 0; return } let i = on.iter().position(|p| *p == from).map(|i| (i+1)%on.len()).unwrap_or(0); self.turn = on[i]; self.dirty = true; if let Some(i) = self.pi(self.turn) { let n = self.players[i].name.clone(); self.say(&format!("{n}'s turn")); } }

    fn hurt(&mut self, i: usize, mut n: f32, by: &str) {
        let (pid, name, dead) = { let p = &mut self.players[i]; if p.dead > 0.0 || !p.on || p.safe > 0.0 { return } let a = (n*0.6).min(p.armor); p.armor -= a; n -= a; if n < 500.0 { n *= [0.4, 0.4, 0.55, 0.8, 0.8][p.lvl.clamp(0, 4) as usize] } p.hp -= n; if p.hp <= 0.0 { p.hp = 0.0; p.dead = 1.0; p.deaths += 1; } (p.pid, p.name.clone(), p.dead > 0.0) };
        self.all(json!({"t":"hurt","pid":pid,"n":n}));
        if dead { self.save_dirty = true; self.say(&format!("{name} {by}")); self.all(json!({"t":"die","pid":pid})); self.pass_turn(pid); }
    }
    fn drop_at(&mut self, k: char, from: V3, n: i64) { let id = self.id(); let a = self.rng.r(0.0, 6.28); let r = self.rng.r(0.4, 2.2); let mut p = [from[0]+a.cos()*r, from[1]+0.4, from[2]+a.sin()*r]; if self.at(p) || !self.los([from[0], from[1]+0.4, from[2]], p) { p = [from[0], from[1]+0.4, from[2]]; } let p = self.floor(p); self.drops.push(Drop { id, k, p, from, n }); self.save_dirty = true; }
    fn hit_mob(&mut self, id: u32, n: f32, dir: V3, who: u32) {
        let Some(i) = self.mobs.iter().position(|m| m.id == id) else { return };
        let m = &mut self.mobs[i]; m.hp -= n; m.awake = true; m.push = add(m.push, dir, (n*0.12).min(5.0)/if m.k == 'b' { 4.0 } else { 1.0 });
        if m.hp <= 0.0 { let m = self.mobs.remove(i); self.all(json!({"t":"mdie","id":m.id,"k":m.k.to_string(),"p":jp(m.p),"d":jp(dir)})); if let Some(j) = self.pi(who) { self.players[j].kills += 1; } if !m.temp { let (g, e) = match m.k { 'c' => (2, 0), 's' => (3, 0), _ => (6, 2) }; for _ in 0..g { self.drop_at('g', m.p, 2) } for _ in 0..e { self.drop_at('e', m.p, 1) } let (lucky, half) = (self.rng.f() < 0.4, self.rng.f() < 0.5); if lucky { self.drop_at(if half { 'h' } else { 'a' }, m.p, if m.k == 'b' { 40 } else { 20 }); } } self.save_dirty = true; }
    }
    fn hit_boss(&mut self, id: i64, n: f32) {
        let Some(i) = self.bosses.iter().position(|b| b.id == id && !b.dead) else { return };
        self.wake(i); let b = &mut self.bosses[i]; b.hp -= n;
        if b.hp <= 0.0 { b.dead = true; let (p, name, id) = (b.p, b.name.clone(), b.id); self.doors.insert(format!("boss{id}")); self.dirty = true; self.save_dirty = true; self.all(json!({"t":"bdie","id":id,"p":jp(p)})); self.say(&format!("{name} IS DEAD. A door opens...")); for _ in 0..24 { self.drop_at('g', p, 8) } for _ in 0..10 { self.drop_at('e', p, 2) } self.shots.retain(|s| s.owner != 0); }
    }
    fn wake(&mut self, i: usize) { if self.bosses[i].st == 0 && !self.bosses[i].dead { let on = self.players.iter().filter(|p| p.on).count().max(1) as f32; let b = &mut self.bosses[i]; b.st = 1; b.t = 2.2; b.max = self.lvl["bosses"][i]["hp"].as_f64().unwrap() as f32*(0.7+0.3*on); b.hp = b.max; let m = json!({"t":"wake","id":b.id,"name":b.name}); self.all(m); } }
    fn boom(&mut self, p: V3, owner: u32) {
        self.all(json!({"t":"boom","p":jp(p)}));
        let ms: Vec<(u32, V3, f32)> = self.mobs.iter().map(|m| (m.id, m.p, len(sub(add(m.p, [0.0,0.8,0.0], 1.0), p)))).filter(|m| m.2 < 5.0).collect();
        for (id, q, d) in ms { self.hit_mob(id, 110.0*(1.0-d/6.0), norm(sub(q, p)), owner) }
        let bs: Vec<i64> = self.bosses.iter().filter(|b| !b.dead && len(sub(add(b.p, [0.0,2.5,0.0], 1.0), p)) < 6.0).map(|b| b.id).collect(); for b in bs { self.hit_boss(b, 95.0) }
        for i in 0..self.players.len() { let q = &self.players[i]; let d = len(sub(add(q.p, [0.0,0.8,0.0], 1.0), p)); if d < 4.0 && (self.pvp || q.pid == owner) { let n = if q.pid == owner { 18.0 } else { 70.0*(1.0-d/5.0) }; self.hurt(i, n, "was blown up"); } }
        for (i, l) in self.lvl["loot"].as_array().unwrap().clone().iter().enumerate() { if l["vein"] == 1 && len(sub(v3(&l["p"]), p)) < 4.0 { self.vein(i, 100) } }
    }
    fn vein(&mut self, i: usize, dmg: i64) {
        if self.taken.contains(&i) { return } let l = self.lvl["loot"][i].clone(); if l["vein"] != 1 { return }
        let n = l["n"].as_i64().unwrap(); let hp = self.veins.entry(i).or_insert(60); let before = *hp; *hp -= dmg; let after = (*hp).max(0);
        let pieces = 12i64; let give = (before*pieces+59)/60 - (after*pieces+59)/60; let mut p = v3(&l["p"]); p[1] += 0.7; let k = l["k"].as_str().unwrap().chars().next().unwrap();
        for j in 0..give { let v = n*(j+1)/pieces.min(give.max(1)) - n*j/pieces.min(give.max(1)); let v = if give < pieces { ((n as f32/pieces as f32).ceil() as i64).max(1) } else { v }; if v > 0 { self.drop_at(k, p, v) } }
        if after == 0 { self.taken.insert(i); self.dirty = true; } self.save_dirty = true; self.all(json!({"t":"chip","i":i,"hp":after,"p":jp(p)}));
    }
    fn give(&mut self, i: usize, k: char, n: i64, silent: bool) -> bool {
        let p = &mut self.players[i]; let what;
        match k { 'g' => { p.gold += n; p.total += n; what = format!("+{n}"); } 'e' => { p.gold += n*10; p.total += n*10; what = format!("+{} emerald", n*10); }
            'h' => { if p.hp >= p.maxhp { return false } p.hp = (p.hp+n as f32).min(p.maxhp); what = format!("+{n} health"); }
            'a' => { p.ammo[1] += 8; p.ammo[2] += 50; p.ammo[3] += 3; what = "+ammo".into(); }
            'w' => { let g = n as usize; if g > 3 { return false } p.guns[g] = true; p.w = g; p.ammo[g] += [0, 16, 100, 8][g]; what = ["IRON PISTOL", "TWIN BARRELS", "THE CRANK", "HAND CANNON"][g].into(); }
            _ => return false }
        let _ = silent; let m = json!({"t":"got","pid":p.pid,"k":k.to_string(),"m":what,"w":if k == 'w' { n } else { -1 }}); self.all(m); self.save_dirty = true; true
    }

    fn tick(&mut self, dt: f32) {
        self.t += dt as f64; let on = self.players.iter().any(|p| p.on); if !on { return } if !self.won { self.time += dt as f64; }
        // players: respawn, new level, pick things up
        for i in 0..self.players.len() {
            if !self.players[i].on { continue }
            if self.t-self.players[i].seen > 9.0 { self.players[i].on = false; self.gone(i); continue }
            self.players[i].safe -= dt;
            if self.players[i].dead > 0.0 { continue }
            let p = self.players[i].p;
            for s in self.lvl["spawns"].as_array().unwrap().clone() { let l = s["lvl"].as_i64().unwrap(); if l == self.players[i].lvl+1 && range(&s["box"], p, 0.0) {
                self.players[i].lvl = l; self.save_dirty = true; self.dirty = true; let (n, pid) = (self.players[i].name.clone(), self.players[i].pid); self.say(&format!("{n} made it to Level {}", ["","I","II","III","IV"][l as usize])); self.all(json!({"t":"lvl","pid":pid,"lvl":l}));
                if l == 2 && !self.players[i].guns[0] { self.give(i, 'w', 0, false); } let q = &mut self.players[i]; q.hp = q.maxhp; self.pass_turn(pid); } }
            let c = [p[0], p[1]+0.6, p[2]];
            for (j, l) in self.lvl["loot"].as_array().unwrap().clone().iter().enumerate() { if l["vein"] == 1 || self.taken.contains(&j) { continue } let q = v3(&l["p"]); if (q[1]-p[1]).abs() < 1.8 && len(sub([q[0], c[1], q[2]], c)) < 1.3 { let k = l["k"].as_str().unwrap().chars().next().unwrap(); if self.give(i, k, l["n"].as_i64().unwrap(), false) { self.taken.insert(j); self.dirty = true; } } }
            let mut j = 0; while j < self.drops.len() { let d = &self.drops[j]; if (d.p[1]-p[1]).abs() < 1.8 && len(sub([d.p[0], c[1], d.p[2]], c)) < 1.7 { let (k, n) = (d.k, d.n); if self.give(i, k, n, true) { self.drops.swap_remove(j); continue } } j += 1; }
        }
        let live: Vec<(usize, V3, u32)> = self.players.iter().enumerate().filter(|(_, p)| p.on && p.dead <= 0.0 && p.safe <= 0.0 && (!self.turns || p.pid == self.turn)).map(|(i, p)| (i, p.p, p.pid)).collect();
        self.tick_mobs(dt, &live); self.tick_bosses(dt, &live); self.tick_shots(dt, &live);
        // lights out: things come while anybody is still down in level I
        if self.dark { self.dark_cd -= dt; if self.dark_cd <= 0.0 { self.dark_cd = 6.0; let low: Vec<V3> = live.iter().filter(|l| l.1[1] > -100.0 && l.1[1] < -6.0).map(|l| l.1).collect(); let n = self.mobs.iter().filter(|m| m.temp).count();
            if !low.is_empty() && n < 4+2*low.len() { let t = low[(self.rng.f()*low.len() as f32) as usize % low.len()]; let c: Vec<V3> = self.lvl["darkSpawns"].as_array().unwrap().iter().map(v3).filter(|s| { let d = len(sub(*s, t)); d > 7.0 && d < 40.0 && (s[1]-t[1]).abs() < 9.0 }).collect(); if !c.is_empty() { let s = c[(self.rng.f()*c.len() as f32) as usize % c.len()]; self.mob('c', s, true); let p = jp(s); self.all(json!({"t":"growl","p":p})); } }
            let far: Vec<V3> = live.iter().map(|l| l.1).collect(); self.mobs.retain(|m| !m.temp || far.iter().any(|p| len(sub(*p, m.p)) < 60.0)); } }
        // lifts
        for i in 0..self.lifts.len() { let l = &mut self.lifts[i]; if l.dir != 0.0 { l.y = (l.y+l.dir*l.speed*dt).clamp(l.y0, l.y1); if l.y == l.y0 || l.y == l.y1 { let up = l.y == l.y1; l.dir = 0.0; l.wait = 4.0; if l.id == "elev" && up && !self.won { self.won = true; self.elev = -1.0; self.dirty = true; self.save_dirty = true; let ps: Vec<Value> = self.players.iter().map(|p| json!({"name":p.name,"color":p.color,"gold":p.total,"deaths":p.deaths,"kills":p.kills,"out":p.on && p.p[1] > 140.0})).collect(); let t = self.time as i64; self.all(json!({"t":"won","ps":ps,"time":t})); } } } else if l.y == l.y1 && l.id != "elev" { l.wait -= dt; if l.wait <= 0.0 { l.dir = -1.0; } } }
        if self.elev > 0.0 { self.elev -= dt; if self.elev <= 0.0 { self.elev = -1.0; self.lifts[0].dir = 1.0; self.dirty = true; self.say("GOING UP"); } }
        if self.dirty { self.dirty = false; let w = self.world(); self.all(w); }
    }
    fn tick_mobs(&mut self, dt: f32, live: &[(usize, V3, u32)]) {
        let mut shots = vec![]; let mut hurts = vec![];
        for i in 0..self.mobs.len() {
            let (p, k) = (self.mobs[i].p, self.mobs[i].k); let (r, h) = if k == 'b' { (0.7, 2.6) } else { (0.45, 1.2) }; let eye = [p[0], p[1]+h*0.7, p[2]];
            let near = live.iter().map(|l| (l, len(sub(l.1, p)))).min_by(|a, b| a.1.total_cmp(&b.1)); let Some((l, d)) = near else { continue }; if d > 70.0 { continue }
            let tgt = [l.1[0], l.1[1]+1.1, l.1[2]]; let see = d < 32.0 && self.los(eye, tgt); if see && d < 24.0 { self.mobs[i].awake = true }
            let mut q = p; let mut m = self.mobs[i].push; self.mobs[i].push = [m[0]*0.8, m[1]*0.8, m[2]*0.8];
            if self.mobs[i].awake {
                let dir = norm([tgt[0]-p[0], 0.0, tgt[2]-p[2]]); let flat = ((tgt[0]-p[0]).powi(2)+(tgt[2]-p[2]).powi(2)).sqrt(); let sp = match k { 'c' => 5.3, 's' => 2.6, _ => 3.1 };
                let (stop, strafe) = if k == 's' && see { (11.0, (self.t as f32*0.9+i as f32).sin()) } else { (if k == 'b' { 1.9 } else { 1.2 }, (self.t as f32*2.0+i as f32*1.7).sin()*0.35) };
                if self.mobs[i].atk <= 0.0 { if flat > stop { m = add(m, dir, sp) } m = add(m, [dir[2], 0.0, -dir[0]], strafe*sp*0.6); }
                self.mobs[i].yaw = dir[0].atan2(dir[2]); self.mobs[i].cd -= dt; self.mobs[i].atk -= dt;
                let dy = (tgt[1]-1.1-p[1]).abs();
                if self.mobs[i].cd <= 0.0 { match k {
                    'c' if flat < 1.7 && dy < 1.6 => { self.mobs[i].cd = 0.9; self.mobs[i].atk = 0.25; hurts.push((l.0, 9.0, "was eaten by a crawler")) }
                    's' if see => { self.mobs[i].cd = 2.1; self.mobs[i].atk = 0.4; shots.push(('s', eye, norm(sub(tgt, eye)), 13.0, 11.0)) }
                    'b' if flat < 2.7 && dy < 2.5 => { self.mobs[i].cd = 1.4; self.mobs[i].atk = 0.5; hurts.push((l.0, 24.0, "was flattened by a brute")) }
                    'b' if see && d > 7.0 => { self.mobs[i].cd = 3.2; self.mobs[i].atk = 0.6; for a in [-0.16f32, 0.0, 0.16] { let v = norm(sub(tgt, eye)); let (s, c) = a.sin_cos(); shots.push(('b', eye, [v[0]*c-v[2]*s, v[1], v[0]*s+v[2]*c], 11.0, 13.0)) } }
                    _ => {} } }
            }
            for ax in [0usize, 2] { let mut n = q; n[ax] += m[ax]*dt; if !self.hit(n, r, h) { q = n } else { n[1] += 0.55; if !self.hit(n, r, h) { q = n } else if self.mobs[i].vy == 0.0 && self.mobs[i].awake && k == 'c' { self.mobs[i].vy = 7.5 } } }
            let vy = (self.mobs[i].vy-13.0*dt).max(-30.0); let n = [q[0], q[1]+vy*dt, q[2]]; if self.hit(n, r*0.8, h) { self.mobs[i].vy = 0.0; if vy < 0.0 { let mut f = q; for _ in 0..8 { let g = [f[0], f[1]-0.05, f[2]]; if self.hit(g, r*0.8, h) { break } f = g } if q[1]-f[1] < 0.4 { q = f } } } else { self.mobs[i].vy = vy; q = n }
            self.mobs[i].p = q;
        }
        for i in 0..self.mobs.len() { for j in 0..i { let d = sub(self.mobs[i].p, self.mobs[j].p); let l = len(d); if l < 0.9 && l > 0.01 { let n = norm([d[0], 0.0, d[2]]); self.mobs[i].push = add(self.mobs[i].push, n, 0.6); self.mobs[j].push = add(self.mobs[j].push, n, -0.6); } } }
        for (i, n, w) in hurts { self.hurt(i, n, w) } for (k, p, d, s, dmg) in shots { self.shoot(k, p, d, s, 0, dmg) }
    }
    fn shoot(&mut self, k: char, p: V3, d: V3, s: f32, owner: u32, dmg: f32) { if self.shots.len() > 160 { return } let id = self.id(); self.shots.push(Shot { id, k, p, v: [d[0]*s, d[1]*s, d[2]*s], life: 6.0, owner, dmg }) }
    fn tick_bosses(&mut self, dt: f32, live: &[(usize, V3, u32)]) {
        for i in 0..self.bosses.len() {
            if self.bosses[i].dead { continue } let (home, p, st, floor) = { let b = &self.bosses[i]; (b.home.clone(), b.p, b.st, b.floor) };
            let inside = |q: V3| q[0] > home[0][0].as_f64().unwrap() as f32 && q[0] < home[0][1].as_f64().unwrap() as f32 && q[2] > home[1][0].as_f64().unwrap() as f32 && q[2] < home[1][1].as_f64().unwrap() as f32 && q[1] > floor-1.0 && q[1] < floor+26.0;
            let mut ins: Vec<&(usize, V3, u32)> = live.iter().filter(|l| inside(l.1)).collect(); ins.sort_by(|a, b| len(sub(a.1, p)).total_cmp(&len(sub(b.1, p))));
            if st == 0 { let r = if i == 0 { 7.0 } else { 19.0 }; if ins.iter().any(|l| len(sub(l.1, p)) < r && (i != 0 || l.1[1] > floor+6.0)) { self.wake(i) } continue }
            if ins.is_empty() { self.bosses[i].t -= dt; if self.bosses[i].t < -9.0 { let b = &mut self.bosses[i]; b.st = 0; b.p = b.start; b.hp = b.max; b.t = 0.0; b.vy = 0.0; let n = b.name.clone(); self.say(&format!("{n} goes back to sleep")); } continue }
            let t = ins[(self.bosses[i].n as usize/2)%ins.len()].1; let rage = self.bosses[i].hp < self.bosses[i].max*0.45; let speed = if rage { 1.45 } else { 1.0 };
            let d = [t[0]-p[0], 0.0, t[2]-p[2]]; let dir = norm(d); let dist = len(d); let want = dir[0].atan2(dir[2]); { let b = &mut self.bosses[i]; let mut a = want-b.yaw; while a > 3.1416 { a -= 6.2832 } while a < -3.1416 { a += 6.2832 } b.yaw += a*(dt*4.0).min(1.0); b.t -= dt*speed; }
            match self.bosses[i].atk {
                3 => { // leap
                    let b = &mut self.bosses[i]; b.vy -= 15.0*dt; let to = norm([b.to[0]-b.p[0], 0.0, b.to[2]-b.p[2]]); let left = len([b.to[0]-b.p[0], 0.0, b.to[2]-b.p[2]]); let s = (13.0*dt).min(left); let mut n = add(b.p, to, s); n[1] += b.vy*dt; let vy = b.vy;
                    if vy < 0.0 && (n[1] <= floor || self.at([n[0], n[1]-0.05, n[2]])) { let f = self.floor([n[0], n[1]+1.0, n[2]]); let b = &mut self.bosses[i]; b.p = f; b.atk = 0; b.t = 1.0; b.vy = 0.0; self.all(json!({"t":"slam","p":jp(f)})); let hit: Vec<(usize, f32)> = ins.iter().filter(|l| { let q = &self.players[l.0]; (l.1[1]-f[1]).abs() < 1.0 && q.flags & 1 == 1 }).map(|l| (l.0, len(sub(l.1, f)))).filter(|x| x.1 < 11.0).collect(); for (j, d) in hit { self.hurt(j, if d < 4.0 { 38.0 } else { 20.0 }, "was stomped") } }
                    else { self.bosses[i].p = n } }
                _ => {
                    if self.bosses[i].t > 0.0 { if self.bosses[i].st == 2 && dist > 5.0 { let s = 3.6*speed*dt; for ax in [0usize, 2] { let mut n = self.bosses[i].p; n[ax] += dir[ax]*s; if !self.hit([n[0], n[1]+0.6, n[2]], 1.4, 3.0) { self.bosses[i].p = n } } let q = self.bosses[i].p; let f = self.floor([q[0], q[1]+0.8, q[2]]); let b = &mut self.bosses[i]; b.p[1] += (f[1]-b.p[1]).clamp(-14.0*dt, 6.0*dt); }
                        if dist < 3.6 && (t[1]-p[1]).abs() < 3.0 && self.bosses[i].atk != 9 { self.bosses[i].atk = 9; let j = ins[0].0; self.hurt(j, 22.0, "got too close"); } continue }
                    let b = &mut self.bosses[i]; b.st = 2; b.n += 1; let n = b.n; let mouth = [b.p[0]+dir[0]*1.8, b.p[1]+3.6, b.p[2]+dir[2]*1.8]; let aim = norm(sub([t[0], t[1]+1.0, t[2]], mouth)); let yaw = want;
                    match n%4 {
                        1 | 3 => { b.atk = 1; b.t = 1.7; let c = if rage { 9 } else { 5 }; for a in 0..c { let o = (a as f32-(c-1) as f32/2.0)*0.13; let (s, co) = o.sin_cos(); self.shoot('f', mouth, [aim[0]*co-aim[2]*s, aim[1], aim[0]*s+aim[2]*co], 15.0, 0, 15.0) } }
                        2 => { b.atk = 3; b.to = [t[0], floor, t[2]]; b.vy = 11.0; b.p[1] += 0.3; self.all(json!({"t":"roar","p":jp(p)})); }
                        _ => { b.atk = 2; b.t = 2.2; let c = if rage { 28 } else { 18 }; let low = [p[0], p[1]+0.9, p[2]]; for a in 0..c { let o = yaw+a as f32/c as f32*6.2832; self.shoot('o', add(low, [o.sin(), 0.0, o.cos()], 2.0), [o.sin(), 0.0, o.cos()], 9.0, 0, 13.0) } self.all(json!({"t":"roar","p":jp(p)})); if i > 0 && self.mobs.iter().filter(|m| m.temp).count() < 5 { for s in [-6.0f32, 6.0] { let q = [p[0]+s, floor+0.2, p[2]+s*0.5]; if !self.hit(q, 0.45, 1.2) { self.mob('c', q, true) } } } }
                    }
                }
            }
        }
    }
    fn tick_shots(&mut self, dt: f32, live: &[(usize, V3, u32)]) {
        let mut hurts = vec![]; let mut booms = vec![]; let mut out = vec![]; let shots = std::mem::take(&mut self.shots);
        for mut s in shots { s.life -= dt; let mut gone = s.life <= 0.0; let n = ((len(s.v)*dt)/0.35).ceil().max(1.0) as i32;
            for _ in 0..n { if gone { break } s.p = add(s.p, s.v, dt/n as f32);
                if self.at(s.p) { gone = true; if s.k == 'r' { booms.push((add(s.p, norm(s.v), -0.3), s.owner)) } }
                else if s.k == 'r' { if self.mobs.iter().any(|m| len(sub(add(m.p, [0.0,0.8,0.0], 1.0), s.p)) < 1.1) || self.bosses.iter().any(|b| !b.dead && len(sub(add(b.p, [0.0,2.3,0.0], 1.0), s.p)) < 2.6) || (self.pvp && live.iter().any(|l| l.2 != s.owner && len(sub(add(l.1, [0.0,0.9,0.0], 1.0), s.p)) < 0.9)) { gone = true; booms.push((s.p, s.owner)) } }
                else { for l in live { let h = if self.players[l.0].flags & 2 == 2 { 0.9 } else { 1.7 }; if (s.p[0]-l.1[0]).hypot(s.p[2]-l.1[2]) < 0.55 && s.p[1] > l.1[1]-0.1 && s.p[1] < l.1[1]+h { gone = true; hurts.push((l.0, s.dmg)); break } } } }
            if gone { if s.k != 'r' { self.all(json!({"t":"puff","p":jp(s.p),"k":s.k.to_string()})) } } else { out.push(s) } }
        out.append(&mut self.shots); self.shots = out; for (i, d) in hurts { self.hurt(i, d, "was burned") } for (p, o) in booms { self.boom(p, o) }
    }
    fn snap(&self, conn: u64) -> Value { let me: Vec<V3> = self.players.iter().filter(|p| p.on && p.conn == conn).map(|p| p.p).collect(); let near = |p: V3| me.iter().any(|m| (m[0]-p[0]).abs() < 62.0 && (m[1]-p[1]).abs() < 34.0 && (m[2]-p[2]).abs() < 62.0); json!({"t":"s","n":(self.t*1000.0) as i64,
        "pl":self.players.iter().filter(|p| p.on).map(|p| json!([p.pid,p.name,p.color,jp(p.p),r2(p.yaw),r2(p.pitch),p.flags,p.w,p.hp.ceil() as i64,p.maxhp as i64,p.armor.ceil() as i64,p.gold,p.lvl,p.guns,p.ammo,r2(p.dead.max(0.0)),p.deaths,p.kills,p.total])).collect::<Vec<_>>(),
        "mo":self.mobs.iter().filter(|m| near(m.p)).map(|m| json!([m.id,m.k.to_string(),jp(m.p),r2(m.yaw),r2(m.hp/m.max),m.atk > 0.0])).collect::<Vec<_>>(),
        "bo":self.bosses.iter().filter(|b| !b.dead).map(|b| json!([b.id,jp(b.p),r2(b.yaw),r2(b.hp/b.max),b.st,b.atk])).collect::<Vec<_>>(),
        "sh":self.shots.iter().filter(|s| near(s.p)).map(|s| json!([s.id,s.k.to_string(),jp(s.p),jp(s.v)])).collect::<Vec<_>>(),
        "dr":self.drops.iter().filter(|d| near(d.p)).map(|d| json!([d.id,d.k.to_string(),jp(d.p),jp(d.from),d.n])).collect::<Vec<_>>(),
        "li":self.lifts.iter().map(|l| json!([r2(l.y),l.dir])).collect::<Vec<_>>(),"el":r2(self.elev.max(0.0)),"turn":self.turn}) }

    fn msg(&mut self, conn: u64, m: &Value) {
        let s = |k: &str, n: usize| m[k].as_str().unwrap_or("").chars().filter(|c| !c.is_control()).take(n).collect::<String>();
        if m["t"] == "join" {
            let (key, name, color) = (s("key", 40), s("name", 12), s("color", 7)); if key.is_empty() { return } let key = if public().is_some() { format!("{key}|{}", s("dev", 40)) } else { key }; let color = if color.len() == 7 && color.starts_with('#') && color[1..].chars().all(|c| c.is_ascii_hexdigit()) { color } else { "#66ccff".into() };
            if self.players.iter().filter(|p| p.on).count() >= MAXP { self.to(conn, json!({"t":"say","m":"The dungeon is full"})); return }
            let dev = s("dev", 40); let now = self.t;
            if let Some(p) = self.players.iter().find(|p| p.key == key) { if p.on && p.conn != conn && p.dev != dev { self.to(conn, json!({"t":"taken","slot":m["slot"],"name":name})); return } }
            let i = match self.players.iter().position(|p| p.key == key) { Some(i) => { let p = &mut self.players[i]; p.conn = conn; p.on = true; p.name = name; p.color = color; p.dead = 0.0; i } None => { while public().is_some() && self.players.len() > 150 { let Some(o) = (0..self.players.len()).filter(|i| !self.players[*i].on).min_by(|a, b| self.players[*a].seen.total_cmp(&self.players[*b].seen)) else { break }; self.players.remove(o); } let p = self.fresh(conn, &key, &name, &color); self.players.push(p); self.players.len()-1 } };
            if let Some(l) = m["lvl"].as_i64() { if l >= 1 && l < self.players[i].lvl { self.players[i].lvl = l; } }
            self.players[i].dev = dev; self.players[i].seen = now; let (pid, n) = (self.players[i].pid, self.players[i].name.clone()); self.to(conn, json!({"t":"joined","slot":m["slot"],"pid":pid})); self.spawn_at(i); if self.turns && self.pi(self.turn).map(|j| !self.players[j].on).unwrap_or(true) { self.turn = pid; } self.dirty = true; self.save_dirty = true; self.say(&format!("{n} joined")); return
        }
        if public().is_some() && (m["t"] == "reset" || m["t"] == "opt") { return }
        if m["t"] == "reset" { let seed = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos() as u64 >> 8 & 0xFFFF_FFFF; self.reset(gen::good_seed(seed)); return }
        if m["t"] == "lobby" { let v: Vec<(String, i64)> = m["who"].as_array().into_iter().flatten().take(5).filter_map(|w| Some((w[0].as_str()?.chars().filter(|c| !c.is_control()).take(12).collect(), w[1].as_i64()?.clamp(1, 4)))).collect(); if v.is_empty() { self.lob.remove(&conn); } else { self.lob.insert(conn, v); } let w = self.world(); self.all(w); return }
        if m["t"] == "opt" { if let Some(b) = m["pvp"].as_bool() { self.pvp = b; self.say(if b { "You can hurt each other now" } else { "Co-op: you can't hurt each other" }); } if let Some(b) = m["turns"].as_bool() { self.turns = b; self.turn = self.players.iter().find(|p| p.on).map(|p| p.pid).unwrap_or(0); self.say(if b { "One player at a time" } else { "Everybody plays at once" }); } self.dirty = true; self.save_dirty = true; return }
        let Some(i) = self.pi(m["pid"].as_u64().unwrap_or(0) as u32).filter(|i| self.players[*i].conn == conn) else { return }; if !self.players[i].on { return } self.players[i].seen = self.t; let dead = self.players[i].dead > 0.0; let pid = self.players[i].pid;
        match m["t"].as_str().unwrap_or("") {
            "i" if !dead => { let now = self.t; let p = &mut self.players[i]; if now < p.hold && len(sub(v3(&m["p"]), p.p)) > 8.0 { return } p.p = v3(&m["p"]); p.v = v3(&m["v"]); p.yaw = m["y"].as_f64().unwrap_or(0.0) as f32; p.pitch = m["x"].as_f64().unwrap_or(0.0) as f32; p.flags = m["f"].as_i64().unwrap_or(0); let w = m["w"].as_u64().unwrap_or(0) as usize; if w < 4 { p.w = w } }
            "burn" => { self.players[i].safe = 0.0; self.players[i].armor = 0.0; self.hurt(i, 9999.0, "lava") }
            "giveup" if !dead => { self.players[i].safe = 0.0; self.players[i].armor = 0.0; self.hurt(i, 9999.0, "gave up") }
            "again" if dead => { self.spawn_at(i) }
            "leave" => { self.players[i].on = false; self.gone(i) }
            "fire" if !dead => { let w = m["w"].as_u64().unwrap_or(9) as usize; if w > 3 || !self.players[i].guns[w] { return } if w > 0 { if self.players[i].ammo[w] <= 0 { return } self.players[i].ammo[w] -= 1; }
                self.players[i].safe = 0.0; let o = v3(&m["o"]); let ends: Vec<Value> = m["e"].as_array().into_iter().flatten().take(12).map(|e| jp(v3(e))).collect(); self.all(json!({"t":"fx","pid":pid,"w":w,"o":jp(o),"e":ends}));
                if w == 3 { let d = norm(v3(&m["d"])); self.shoot('r', add(o, d, 0.4), d, 26.0, pid, 0.0); return }
                let dmg = [13.0, 9.0, 11.0, 0.0][w]; let d = norm(v3(&m["d"]));
                for h in m["h"].as_array().into_iter().flatten().take(20) { let n = h[2].as_f64().unwrap_or(1.0).clamp(0.0, 10.0) as f32*dmg; let id = h[1].as_u64().unwrap_or(0); match h[0].as_str().unwrap_or("") { "m" => self.hit_mob(id as u32, n, d, pid), "b" => self.hit_boss(id as i64, n), "l" => self.vein(id as usize, n as i64), "p" if self.pvp => if let Some(j) = self.pi(id as u32) { let k = self.players[i].name.clone(); self.hurt(j, n, &format!("was shot by {k}")) }, _ => {} } } }
            "buy" if !dead => { let near = self.lvl["uses"].as_array().unwrap().iter().any(|u| u["kind"] == "shop" && len(sub(v3(&u["p"]), self.players[i].p)) < 6.0); if !near { return } let it = m["item"].as_u64().unwrap_or(99) as usize; let Some(&cost) = [60i64, 160, 320, 25, 15, 40, 90].get(it) else { return }; let p = &mut self.players[i]; if p.gold < cost || (it < 3 && p.guns[it+1]) || (it == 4 && p.hp >= p.maxhp) { self.to(conn, json!({"t":"no","pid":pid})); return } p.gold -= cost;
                match it { 0..=2 => { self.give(i, 'w', it as i64+1, false); } 3 => { self.give(i, 'a', 1, false); } 4 => p.hp = p.maxhp, 5 => p.armor = (p.armor+50.0).min(150.0), _ => { p.maxhp = (p.maxhp+25.0).min(300.0); p.hp = p.maxhp } } self.save_dirty = true; self.to(conn, json!({"t":"bought","pid":pid})); }
            "use" if !dead => { let id = s("id", 12); let Some(u) = self.lvl["uses"].as_array().unwrap().iter().find(|u| u["id"] == id.as_str()).cloned() else { return }; let me = self.players[i].p; let n = self.players[i].name.clone();
                if u["kind"] != "lift" && u["kind"] != "elev" && len(sub(v3(&u["p"]), me)) > 5.0 { return }
                match u["kind"].as_str().unwrap() {
                    "lamp" => { if self.doors.contains("puzzle") { return } for k in self.lvl["lamps"][&id].as_array().unwrap().clone() { let k = k.as_u64().unwrap() as usize; self.lamps[k] = !self.lamps[k]; } self.all(json!({"t":"clunk","p":u["p"]})); if self.lamps.iter().all(|x| *x) { self.doors.insert("puzzle".into()); self.say("Something heavy slides open"); } self.dirty = true; self.save_dirty = true; }
                    "lever" => if !self.dark { self.dark = true; self.dark_cd = 5.0; self.dirty = true; self.save_dirty = true; self.all(json!({"t":"dark","p":u["p"]})); self.say(&format!("{n} turned off the lights in Level I. Forever.")); },
                    "lift" => if let Some(l) = self.lifts.iter_mut().find(|l| l.id == id) { if l.dir == 0.0 { l.dir = if l.y == l.y0 { 1.0 } else { -1.0 }; let p = json!([(l.x[0]+l.x[1])/2.0, l.y, (l.z[0]+l.z[1])/2.0]); self.all(json!({"t":"clunk","p":p})); } },
                    "elev" => if self.elev == 0.0 && !self.won { self.elev = 15.0; self.dirty = true; self.say(&format!("{n} called the elevator. It leaves in 15 seconds, and it only goes once!")); },
                    "drain" => { let hp = self.players[i].hp; self.spawn_at(i); self.players[i].hp = hp; }
                    "back" => { let to = u["to"].as_i64().unwrap(); self.players[i].lvl = to; let hp = self.players[i].hp; self.spawn_at(i); self.players[i].hp = hp; self.save_dirty = true; self.dirty = true; self.say(&format!("{n} went back to Level {}", ["","I","II","III"][to as usize])); }
                    _ => {} } }
            _ => {}
        }
    }
    fn reset(&mut self, seed: u64) { let c = std::mem::take(&mut self.conns); let mut n = Game::new(seed); n.conns = c; n.lob = std::mem::take(&mut self.lob); n.pvp = self.pvp; n.turns = self.turns; n.next = self.next; for p in self.players.iter().filter(|p| p.on) { let mut q = n.fresh(p.conn, &p.key, &p.name, &p.color); q.pid = p.pid; q.dev = p.dev.clone(); n.players.push(q); } n.next = n.next.max(self.next); n.turn = self.turn; *self = n; self.all(json!({"t":"reset"})); }
    fn gone(&mut self, i: usize) { let (n, pid) = (self.players[i].name.clone(), self.players[i].pid); self.say(&format!("{n} left")); if self.turn == pid { self.pass_turn(pid) } self.save_dirty = true; self.dirty = true; }
}

type App = Arc<Mutex<Game>>;
/// finished blocks of the current dungeon. Whatever a player is waiting for is built first, the rest in the background.
struct Shop { seed: String, world: bake::World, list: Vec<(i32, i32, i32)>, sides: Vec<u8>, done: Mutex<HashMap<(i32, i32, i32), Arc<Vec<u8>>>>, busy: Mutex<HashSet<(i32, i32, i32)>>, file: PathBuf, stop: std::sync::atomic::AtomicBool, kept: std::sync::atomic::AtomicBool }
impl Shop {
    fn open(w: &Value, dir: &std::path::Path) -> Arc<Shop> { let file = dir.join(format!("rooms-{}.v3", w["seed"].as_str().unwrap_or(""))); let t = std::time::Instant::now(); let world = bake::World::new(w); let list = bake::blocks(&world); let mut kept: HashMap<(i32, i32, i32), Arc<Vec<u8>>> = HashMap::new(); let mut ks = vec![]; if let Ok(d) = std::fs::read(&file) { let i = |o: usize| i32::from_le_bytes(d[o..o+4].try_into().unwrap()); let n = i(0) as usize; if n == list.len() && d.len() > n+4 { ks = d[4..4+n].to_vec(); let mut o = 4+n; while o+16 <= d.len() { let l = i(o+12) as usize; if o+16+l > d.len() { break } kept.insert((i(o), i(o+4), i(o+8)), Arc::new(d[o+16..o+16+l].to_vec())); o += 16+l; } } } let full = kept.len() == list.len(); let n = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(2); let step = list.len()/n+1; let sides = if !ks.is_empty() { ks } else { std::thread::scope(|s| { let hs: Vec<_> = list.chunks(step).map(|c| { let w = &world; s.spawn(move || { let mut e = bake::Eye::new(w); c.iter().map(|b| e.sides(b.0, b.1, b.2)).collect::<Vec<_>>() }) }).collect(); hs.into_iter().flat_map(|h| h.join().unwrap()).collect() }) }; println!("{} blocks mapped in {:?}", list.len(), t.elapsed()); let s = Arc::new(Shop { seed: w["seed"].as_str().unwrap_or("").into(), world, list, sides, done: Mutex::new(kept), busy: Default::default(), file, stop: Default::default(), kept: Default::default() });
        if full { println!("every room was already lit"); return s }
        // near the start of each level first, one quiet thread less than the machine has
        let mut order: Vec<_> = s.list.clone(); let sp: Vec<V3> = w["spawns"].as_array().unwrap().iter().map(|p| v3(&p["p"])).collect(); order.sort_by_key(|b| sp.iter().enumerate().map(|(i, p)| (len(sub([b.0 as f32*12.0+6.0, b.1 as f32*12.0+4.0, b.2 as f32*12.0+6.0], *p)) as i32)+i as i32*25).min().unwrap()); let q = Arc::new(Mutex::new(order.into_iter())); let total = s.list.len(); for k in 0..(n/2).max(1) { let (s, q) = (s.clone(), q.clone()); std::thread::spawn(move || { let t = std::time::Instant::now(); let mut e = bake::Eye::new(&s.world); loop { if s.stop.load(std::sync::atomic::Ordering::Relaxed) { return } let Some(b) = q.lock().unwrap_or_else(|e| e.into_inner()).next() else { println!("all rooms lit in {:?}", t.elapsed()); s.keep(); return }; let w = std::time::Instant::now(); s.make(&mut e, b); if k == 0 { let d = s.done.lock().unwrap_or_else(|e| e.into_inner()).len(); if d%200 < 2 { println!("{d} of {total} rooms lit") } } std::thread::sleep(w.elapsed()/4); } }); } s }
    fn keep(&self) { let d = self.done.lock().unwrap_or_else(|e| e.into_inner()); if d.len() < self.list.len() || std::env::var_os("DUNGEON_NO_CACHE").is_some() || self.kept.swap(true, std::sync::atomic::Ordering::Relaxed) { return } let mut o = Vec::with_capacity(1 << 26); o.extend((self.list.len() as i32).to_le_bytes()); o.extend(&self.sides); for (k, v) in d.iter() { for i in [k.0, k.1, k.2, v.len() as i32] { o.extend(i.to_le_bytes()) } o.extend(v.iter()) } drop(d); let t = self.file.with_extension("tmp"); if std::fs::write(&t, o).and_then(|_| std::fs::rename(&t, &self.file)).is_err() { eprintln!("could not keep the lit rooms") } else if let Ok(d) = std::fs::read_dir(self.file.parent().unwrap_or(std::path::Path::new("."))) { for e in d.flatten() { let n = e.file_name().to_string_lossy().to_string(); if n.starts_with("rooms-") && n.ends_with(".v3") && e.path().file_name() != self.file.file_name() { let _ = std::fs::remove_file(e.path()); } } } }
    fn make(&self, e: &mut bake::Eye, b: (i32, i32, i32)) -> Arc<Vec<u8>> { if let Some(v) = self.done.lock().unwrap_or_else(|e| e.into_inner()).get(&b) { return v.clone() } if !self.busy.lock().unwrap_or_else(|e| e.into_inner()).insert(b) { loop { std::thread::sleep(Duration::from_millis(3)); if let Some(v) = self.done.lock().unwrap_or_else(|e| e.into_inner()).get(&b) { return v.clone() } } } let v = Arc::new(e.block(b.0, b.1, b.2)); self.done.lock().unwrap_or_else(|e| e.into_inner()).insert(b, v.clone()); v }
}
async fn ws(up: WebSocketUpgrade, State(g): State<App>) -> Response { up.max_message_size(16*1024).on_upgrade(move |s| conn(s, g)) }
async fn conn(s: WebSocket, g: App) {
    let (mut tx, mut rx) = s.split(); let (q, mut out) = mpsc::channel::<String>(256);
    if g.lock().unwrap_or_else(|e| e.into_inner()).conns.len() >= 120 { return }
    let id = { let mut g = g.lock().unwrap_or_else(|e| e.into_inner()); let id = g.id() as u64+1_000_000; g.conns.insert(id, q); let w = g.world(); g.to(id, w); id };
    let w = tokio::spawn(async move { while let Some(m) = out.recv().await { if tx.send(Message::Text(m.into())).await.is_err() { break } } });
    let (mut left, mut at) = (400.0f32, std::time::Instant::now());
    while let Some(Ok(m)) = rx.next().await { match m { Message::Text(t) => if let Ok(v) = serde_json::from_str::<Value>(&t) { left = (left+at.elapsed().as_secs_f32()*200.0).min(400.0); at = std::time::Instant::now(); let cost = match v["t"].as_str() { Some("lobby") | Some("join") => 20.0, Some("i") => 1.0, _ => 4.0 }; if left < cost { continue } left -= cost;
        let g = g.clone(); if std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| g.lock().unwrap_or_else(|e| e.into_inner()).msg(id, &v))).is_err() { break } }, Message::Close(_) => break, _ => {} } }
    { let mut g = g.lock().unwrap_or_else(|e| e.into_inner()); g.conns.remove(&id); if g.lob.remove(&id).is_some() { let w = g.world(); g.all(w); } for i in 0..g.players.len() { if g.players[i].conn == id && g.players[i].on { g.players[i].on = false; g.gone(i) } } } w.abort();
}
/// The address phones on the same wifi can reach. A VPN often owns the default route, so ask the real network cards first.
fn lan() -> String {
    if let Ok(b) = std::env::var("DUNGEON_BIND") { if b != "0.0.0.0" { return b } }
    for n in 0..8 { if let Ok(o) = std::process::Command::new("ipconfig").args(["getifaddr", &format!("en{n}")]).output() { let ip = String::from_utf8_lossy(&o.stdout).trim().to_string(); if !ip.is_empty() && !ip.starts_with("169.254") && ip.parse::<std::net::Ipv4Addr>().is_ok() { return ip } } }
    std::net::UdpSocket::bind("0.0.0.0:0").and_then(|s| { s.connect("192.0.2.1:9")?; s.local_addr() }).map(|a| a.ip().to_string()).unwrap_or("localhost".into())
}

#[tokio::main]
async fn main() {
    let a: Vec<String> = std::env::args().collect(); if a.get(1).map(|s| s == "--gen").unwrap_or(false) { println!("{}", Gen::build(gen::good_seed(a[2].parse().unwrap()))); return } let home = std::env::current_exe().ok().and_then(|e| e.canonicalize().ok()).and_then(|e| e.ancestors().skip(1).take(3).find(|d| d.join("public/main.js").exists()).map(|d| d.to_path_buf())).unwrap_or(".".into());
    let root = a.get(1).map(PathBuf::from).unwrap_or(home.join("public")); let port: u16 = a.get(2).and_then(|p| p.parse().ok()).unwrap_or(8666); let save = PathBuf::from(a.get(3).cloned().unwrap_or(home.join("save.json").to_string_lossy().into()));
    let old = std::fs::read(&save).ok().and_then(|s| match serde_json::from_slice::<Value>(&s) { Ok(v) => Some(v), Err(e) => { println!("save file is damaged ({e}); keeping it as save.damaged.json"); let _ = std::fs::rename(&save, save.with_extension("damaged.json")); None } });
    let seed = old.as_ref().filter(|v| v["gen"] == 3).and_then(|v| v["seed"].as_str()?.parse::<u64>().ok()); let fresh = seed.is_none(); if old.is_some() && fresh { let _ = std::fs::rename(&save, save.with_extension("older-dungeon.json")); }
    let mut game = Game::new(a.get(4).and_then(|s| s.parse().ok()).or(seed).unwrap_or_else(|| { println!("digging a new dungeon..."); gen::good_seed(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos() as u64 >> 8 & 0xFFFF_FFFF) })); if let (Some(v), false) = (&old, fresh) { game.load(v); println!("continuing the saved dungeon ({})", save.display()) }
    let save2 = save.parent().filter(|p| !p.as_os_str().is_empty()).unwrap_or(std::path::Path::new(".")).to_path_buf(); let shop = Arc::new(Mutex::new(Shop::open(&game.lvl, &save2))); let g: App = Arc::new(Mutex::new(game)); let l = g.clone(); let sv = save.clone();
    let write = move |g: &App| { let s = { let mut g = g.lock().unwrap_or_else(|e| e.into_inner()); if !g.save_dirty { return } g.save_dirty = false; g.save().to_string() }; let t = sv.with_extension("tmp"); if std::fs::write(&t, s).and_then(|_| std::fs::rename(&t, &sv)).is_err() { eprintln!("could not save to {}", sv.display()) } };
    let w2 = write.clone();
    let world = tokio::spawn(async move { let mut iv = tokio::time::interval(Duration::from_millis(50)); iv.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip); let mut n = 0u32; loop { iv.tick().await; { let mut g = l.lock().unwrap_or_else(|e| e.into_inner()); g.tick(0.05); if !g.conns.is_empty() { let ids: Vec<u64> = g.conns.keys().copied().collect(); for c in ids { let s = g.snap(c); g.to(c, s) } } } n += 1; if n%60 == 0 { write(&l) } if n%600 == 0 && public().is_some() { let mut g = l.lock().unwrap_or_else(|e| e.into_inner()); if g.won && !g.players.iter().any(|p| p.on) { let s = WALKED.into_iter().find(|s| *s != g.seed).unwrap(); g.reset(s); g.players.clear(); g.save_dirty = true } } } });
    tokio::spawn(async move { let _ = world.await; eprintln!("the world stopped"); std::process::exit(3) }); // the service manager starts it again from the save
    let gz = tower_http::compression::CompressionLayer::new(); let nc = tower_http::set_header::SetResponseHeaderLayer::overriding(header::CACHE_CONTROL, HeaderValue::from_static("no-cache"));
    let url = format!("http://{}:{port}", lan()); let u2 = url.clone();
    let app = Router::new().route("/ws", get(ws)).route("/map.bin", get({ let s = shop.clone(); let g = g.clone(); let dir = save2.clone(); move || { let s = { let mut cur = s.lock().unwrap_or_else(|e| e.into_inner()); let w = { let g = g.lock().unwrap_or_else(|e| e.into_inner()); if g.lvl["seed"].as_str() != Some(&cur.seed) { Some(g.lvl.clone()) } else { None } }; if let Some(w) = w { cur.stop.store(true, std::sync::atomic::Ordering::Relaxed); *cur = Shop::open(&w, &dir) } cur.clone() }; async move { let mut o: Vec<u8> = vec![]; for (b, d) in s.list.iter().zip(&s.sides) { for v in [b.0, b.1, b.2] { o.extend((v as i16).to_le_bytes()) } o.push(*d); o.push(0) } ([(header::CONTENT_TYPE, "application/octet-stream")], o) } } }))
        .route("/b/{id}", get({ let s = shop.clone(); move |axum::extract::Path(id): axum::extract::Path<String>| { let s = s.lock().unwrap_or_else(|e| e.into_inner()).clone(); async move { let n: Vec<i32> = id.split('.').filter_map(|v| v.parse().ok()).collect(); if n.len() != 3 || !s.list.contains(&(n[0], n[1], n[2])) { return (axum::http::StatusCode::NOT_FOUND, "").into_response() } let v = tokio::task::spawn_blocking(move || s.make(&mut bake::Eye::new(&s.world), (n[0], n[1], n[2]))).await.unwrap(); ([(header::CONTENT_TYPE, "application/octet-stream")], v.to_vec()).into_response() } } }))
        .route("/world.json", get({ let g = g.clone(); move || { let w = g.lock().unwrap_or_else(|e| e.into_inner()).lvl.to_string(); async move { ([(header::CONTENT_TYPE, "application/json")], w) } } })).route("/url", get(move || { let u = public().map(String::from).unwrap_or_else(|| format!("http://{}:{port}", lan())); async move { u } }))
        .route("/qr.svg", get(move || async move { let u = public().map(String::from).unwrap_or_else(|| format!("http://{}:{port}", lan())); let s = qrcode::QrCode::new(u.as_bytes()).unwrap().render::<qrcode::render::svg::Color>().min_dimensions(220, 220).build(); ([(header::CONTENT_TYPE, "image/svg+xml")], s).into_response() }))
        .fallback_service(tower_http::services::ServeDir::new(root)).layer(gz).layer(nc).with_state(g.clone());
    // behind a shared address: everything below one path, like /dungeon
    let app = match std::env::var("DUNGEON_PATH") { Ok(p) if p.len() > 1 => Router::new().nest_service(&p, app), _ => app };
    let lst = tokio::net::TcpListener::bind((std::env::var("DUNGEON_BIND").unwrap_or("0.0.0.0".into()).as_str(), port)).await.unwrap_or_else(|_| { println!("The dungeon is already open on this computer: http://localhost:{port}"); if a.len() < 2 { let _ = std::process::Command::new("open").arg(format!("http://localhost:{port}")).status(); } std::process::exit(1) });
    println!("\n  THE DUNGEON IS OPEN\n\n  TV / this computer:  http://localhost:{port}\n  Phones on the wifi:  {u2}\n");
    // on ce-net: say again every ten minutes that this node has the game, because records expire
    if let Ok(name) = std::env::var("DUNGEON_SERVICE") { std::thread::spawn(move || loop { let ok = std::process::Command::new("ce").args(["discover", "advertise", &name]).stdout(std::process::Stdio::null()).status().map(|s| s.success()).unwrap_or(false); println!("{name} {}", if ok { "announced on ce-net" } else { "could not be announced on ce-net" }); std::thread::sleep(Duration::from_secs(600)); }); }
    // started by double-click: show it on this screen and keep the computer awake while it runs
    if a.len() < 2 { let _ = std::process::Command::new("open").arg(format!("http://localhost:{port}")).spawn(); let _ = std::process::Command::new("caffeinate").args(["-dims", "-w", &std::process::id().to_string()]).spawn(); println!("  Keep this window open while you play. Closing it stops the game; your progress is saved.\n"); }
    axum::serve(lst, app).with_graceful_shutdown(async { let _ = tokio::signal::ctrl_c().await; }).await.unwrap_or(()); w2(&g);
}
