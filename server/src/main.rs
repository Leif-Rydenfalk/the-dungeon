//! Dream dungeon server. One world, shared by everyone, that never resets by itself:
//! taken loot, dead monsters, pulled levers and broken walls stay that way until "reset".
mod bake;
pub(crate) mod blood_kernel;
mod codes;
mod exploration;
mod gen;
mod loot;
mod reports;
use axum::{extract::{ws::{Message, WebSocket, WebSocketUpgrade}, Extension}, http::{header, HeaderValue, StatusCode}, response::{IntoResponse, Response}, routing::get, Router};
use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use std::{collections::{HashMap, HashSet}, path::PathBuf, sync::{Arc, Mutex}, time::Duration};
use tokio::sync::mpsc;

type V3 = [f32; 3];
fn v3(v: &Value) -> V3 { let f = |i: usize| v[i].as_f64().filter(|x| x.is_finite()).unwrap_or(0.0).clamp(-40000.0, 40000.0) as f32; [f(0), f(1), f(2)] }
fn sub(a: V3, b: V3) -> V3 { [a[0]-b[0], a[1]-b[1], a[2]-b[2]] }
fn add(a: V3, b: V3, k: f32) -> V3 { [a[0]+b[0]*k, a[1]+b[1]*k, a[2]+b[2]*k] }
fn len(a: V3) -> f32 { (a[0]*a[0]+a[1]*a[1]+a[2]*a[2]).sqrt() }
fn norm(a: V3) -> V3 { let l = len(a).max(1e-5); [a[0]/l, a[1]/l, a[2]/l] }
fn r2(x: f32) -> f64 { (x as f64*100.0).round()/100.0 }
fn jp(p: V3) -> Value { json!([r2(p[0]), r2(p[1]), r2(p[2])]) }
fn range(v: &Value, p: V3, pad: f32) -> bool { (0..3).all(|i| { let r = &v[i]; p[i] >= r[0].as_f64().unwrap() as f32-pad && p[i] <= r[1].as_f64().unwrap() as f32+pad }) }

use gen::{Gen, Grid, Rng};

const MAG_CAP: [i64; 4] = [12, 8, 24, 0];
const RELOAD_SEC: [f64; 4] = [1.05, 1.45, 1.25, 0.0];
const FLASHLIGHT: i64 = 1 << 8;

#[derive(Clone)]
struct Player { flash: Option<bool>, next_ping: f64, pid: u32, conn: u64, key: String, name: String, color: String, p: V3, v: V3, yaw: f32, pitch: f32, flags: i64, w: usize, hp: f32, maxhp: f32, armor: f32, gold: i64, total: i64, guns: [bool; 4], ammo: [i64; 4], mag: [i64; 4], fine: [i64; 4], reload_end: f64, reload_w: usize, unlocked: i64, lvl: i64, abil: i64, swing: f64, cast: f64, dead: f32, deaths: i64, kills: i64, on: bool, safe: f32, dev: String, seen: f64, hold: f64 }
impl Player {
    // Explicit toggles survive legacy movement packets. Bit-only clients keep control via f.
    fn snapshot_flags(&self) -> i64 {
        match self.flash {
            Some(true) => self.flags | FLASHLIGHT,
            Some(false) => self.flags & !FLASHLIGHT,
            None => self.flags,
        }
    }
}
struct Mob { id: u32, k: char, p: V3, vy: f32, yaw: f32, hp: f32, max: f32, awake: bool, cd: f32, atk: f32, temp: bool, push: V3, at: V3, lost: f32, said: f32 }
struct Boss { scale: f32, id: i64, name: String, p: V3, home: Value, start: V3, floor: f32, hp: f32, max: f32, st: u8, yaw: f32, t: f32, atk: u8, n: u32, to: V3, vy: f32, dead: bool, woke: bool }
struct Shot { id: u32, k: char, p: V3, v: V3, life: f32, owner: u32, dmg: f32 }
struct Drop { ready: f64, id: u32, k: char, p: V3, from: V3, n: i64 }
struct Lift { id: String, x: [f32; 2], z: [f32; 2], y0: f32, y1: f32, y: f32, speed: f32, dir: f32, wait: f32 }

/// what has changed behind people's backs. A place nobody is near turns into another one: six seconds after the last person has left.
/// Everybody gets the same count, and works out the same place from it.
#[derive(Default)] struct Turns { room: HashMap<usize, u32>, near: HashMap<usize, f64>, boxes: Vec<[f32; 6]>, next: f64 }
impl Turns {
    fn new(lvl: &Value) -> Self { Turns { boxes: lvl["rooms"].as_array().into_iter().flatten().map(|r| std::array::from_fn(|i| r["b"][i].as_f64().unwrap_or(0.0) as f32)).collect(), ..Default::default() } }
    /// true if some place changed
    fn pass(&mut self, t: f64, who: &[V3]) -> bool { if t < self.next { return false } self.next = t+0.5;
        for p in who { { for (i, b) in self.boxes.iter().enumerate() { let d = |k: usize| (b[k*2]-p[k]).max(p[k]-b[k*2+1]).max(0.0); if d(0).hypot(d(2)) < 42.0 && d(1) < 14.0 { self.near.insert(i, t); } } } }
        let gone: Vec<usize> = self.near.iter().filter(|(_, s)| t-**s > 6.0).map(|(k, _)| *k).collect(); for k in &gone { self.near.remove(k); *self.room.entry(*k).or_insert(0) += 1; } !gone.is_empty() }
    fn out(m: &HashMap<usize, u32>) -> Vec<[usize; 2]> { m.iter().map(|(k, v)| [*k, *v as usize]).collect() }
    fn back(v: &Value) -> HashMap<usize, u32> { v.as_array().into_iter().flatten().filter_map(|e| Some((e[0].as_u64()? as usize, e[1].as_u64()? as u32))).collect() }
}
struct Game {
    loot: loot::Loot,
    discovered: HashSet<usize>,
    crates: Vec<exploration::SupplyCrate>,
    broken: HashSet<usize>,
    lvl: Value, lvl_json: Arc<String>, seed: u64, g: Grid, rng: Rng, next: u32, t: f64,
    players: Vec<Player>, mobs: Vec<Mob>, sleeping: Vec<Mob>, nightmare: bool, bosses: Vec<Boss>, shots: Vec<Shot>, drops: Vec<Drop>, lifts: Vec<Lift>,
    taken: HashSet<usize>, veins: HashMap<usize, i64>, doors: HashSet<String>, lamps: [bool; 3], dark: [bool; 3], dark_cd: f32, hunt_cd: f32, zones: [f32; 2], voids: Vec<[f32; 5]>, leaf: HashMap<(i32, i32, i32), Vec<([f32; 6], String)>>, crumbs: HashMap<u32, std::collections::VecDeque<V3>>, crumb_t: f32, 
    turns_at: Turns, elev: f32, won: bool, time: f64, pvp: bool, turns: bool, turn: u32, dirty: bool, save_dirty: bool, stopping: bool,
    conns: HashMap<u64, mpsc::Sender<String>>, lob: HashMap<u64, Vec<(String, i64)>>,
}

const MAXP: usize = 16;
const GEN: i64 = 17; // the generator that made a save: raise it when the same number no longer digs the same dungeon
/// Dungeons walked from end to end by tools/explore.mjs. Games with a join code only use these, so their rooms are lit once and shared.
const WALKED: [u64; 5] = [4, 11, 2, 3, 5];
/* nobody is hurt: for looking at rooms and taking pictures of them */
fn peace() -> bool { static P: std::sync::OnceLock<bool> = std::sync::OnceLock::new(); *P.get_or_init(|| std::env::var_os("DUNGEON_PEACE").is_some()) }
fn coded() -> bool { static P: std::sync::OnceLock<bool> = std::sync::OnceLock::new(); *P.get_or_init(|| std::env::var_os("DUNGEON_ROOMS").is_some()) }
impl Game {
    fn new(seed: u64) -> Self {
        let t = std::time::Instant::now(); let lvl = Gen::build(seed); println!("dungeon {seed}: {} rooms per level, made in {:?}", lvl["counts"], t.elapsed());
        Self::from_level(seed, lvl)
    }
    fn from_level(seed: u64, lvl: Value) -> Self {
        let lvl_json = Arc::new(lvl.to_string());
        let g = Grid::new(lvl.clone());
        let turns_at = Turns::new(&lvl); let mut s = Game { discovered: HashSet::new(), crates: vec![], broken: HashSet::new(),
            loot: loot::Loot::new(&lvl), lvl, lvl_json, seed, g, turns_at, rng: Rng(seed.wrapping_mul(31) | 1), next: 1, t: 0.0, players: vec![], mobs: vec![], sleeping: vec![], nightmare: false, bosses: vec![], shots: vec![], drops: vec![], lifts: vec![], taken: HashSet::new(), veins: HashMap::new(), doors: HashSet::new(), lamps: [true, false, true], dark: [false; 3], dark_cd: 4.0, hunt_cd: 25.0, zones: [0.0; 2], voids: vec![], leaf: HashMap::new(), crumbs: HashMap::new(), crumb_t: 0.0, elev: 0.0, won: false, time: 0.0, pvp: false, turns: false, turn: 0, dirty: true, save_dirty: true, stopping: false, conns: HashMap::new(), lob: HashMap::new() };
        s.populate();
        s.place_crates(); s.sleeping = std::mem::take(&mut s.mobs); s
    }
    fn populate(&mut self) {
        let l = self.lvl.clone(); let f = |v: &Value| v.as_f64().unwrap_or(0.0) as f32; self.zones = [f(&l["zones"][0]), f(&l["zones"][1])]; self.voids = l["voids"].as_array().into_iter().flatten().map(|v| [f(&v["b"][0]), f(&v["b"][1]), f(&v["b"][2]), f(&v["b"][3]), f(&v["y"])]).collect();
        for d in l["doors"].as_array().unwrap() { let b = [f(&d["x"][0]), f(&d["x"][1]), f(&d["y"][0]), f(&d["y"][1]), f(&d["z"][0]), f(&d["z"][1])]; let c = |v: f32| (v/4.0).floor() as i32; for x in c(b[0])..=c(b[1]) { for y in c(b[2])..=c(b[3]) { for z in c(b[4])..=c(b[5]) { self.leaf.entry((x, y, z)).or_default().push((b, d["id"].as_str().unwrap().into())) } } } }
        // Regular openable doors start OPEN by default; locked puzzle/boss gates remain closed until unlocked.
        for u in l["uses"].as_array().into_iter().flatten() { if u["kind"] == "door" { if let Some(id) = u["id"].as_str() { self.doors.insert(id.into()); } } }
        for (i, m) in l["monsters"].as_array().unwrap().iter().enumerate() { if i%5 > 1 { continue } /* few, and every one of them a danger */ let k = m["k"].as_str().unwrap().chars().next().unwrap(); self.mob(k, v3(&m["p"]), false); }
        for b in l["bosses"].as_array().unwrap() { let p = v3(&b["p"]); let hp = b["hp"].as_f64().unwrap() as f32; let id = b["id"].as_i64().unwrap(); let name = b["name"].as_str().filter(|n| !n.is_empty()).unwrap_or(["", "THE WARDEN OF THE FIRST DARK", "THE ONE THEY BUILT IT FOR", "THE LAST GOD"][id.clamp(1, 3) as usize]); self.bosses.push(Boss { scale: b["scale"].as_f64().unwrap_or(1.0).clamp(1.0, 5.0) as f32, id, name: name.into(), p, home: b["home"].clone(), start: p, floor: b["floor"].as_f64().unwrap() as f32, hp, max: hp, st: 0, yaw: std::f32::consts::PI, t: 0.0, atk: 0, n: 0, to: p, vy: 0.0, dead: false, woke: false }); }
        for f in l["lifts"].as_array().unwrap() { let q = |k: &str, i: usize| f[k][i].as_f64().unwrap() as f32; let y0 = f["y0"].as_f64().unwrap() as f32; self.lifts.push(Lift { id: f["id"].as_str().unwrap().into(), x: [q("x",0), q("x",1)], z: [q("z",0), q("z",1)], y0, y1: f["y1"].as_f64().unwrap() as f32, y: y0, speed: f["speed"].as_f64().unwrap() as f32, dir: 0.0, wait: 0.0 }); }
    }
    fn mob(&mut self, k: char, p: V3, temp: bool) { let hp = match k { 'c' => 34.0, 's' => 50.0, 'n' => 1100.0, _ => 170.0 }; let id = self.id(); let yaw = self.rng.r(0.0, 6.28); self.mobs.push(Mob { id, k, p, vy: 0.0, yaw, hp, max: hp, awake: temp, cd: 1.0, atk: 0.0, temp, push: [0.0; 3], at: p, lost: 0.0, said: 0.0 }); }
    fn id(&mut self) -> u32 { self.next += 1; self.next }
    fn zone(&self, y: f32) -> usize { if y > self.zones[0] { 0 } else if y > self.zones[1] { 1 } else { 2 } }
    fn set_nightmare(&mut self, enabled: bool) {
        if enabled == self.nightmare { return }
        if !enabled {
            self.mobs.retain(|m| !m.temp);
            self.shots.retain(|s| !matches!(s.k, 's' | 'b'));
            self.crumbs.clear();
        }
        // Keep one roster. Dormant monsters cannot move, absorb hits or appear in snapshots.
        std::mem::swap(&mut self.mobs, &mut self.sleeping);
        self.nightmare = enabled;
        self.dirty = true;
        self.save_dirty = true;
    }
    fn night(&self) -> bool { self.nightmare && self.dark.iter().any(|d| *d) }
    /// A vault remains reachable even if the player already collected its idol in Dream.
    fn home(&self, i: usize) -> bool { !self.bosses[i].dead }
    /// a closed door at this point
    fn shut(&self, p: V3) -> Option<&String> { let c = |v: f32| (v/4.0).floor() as i32; self.leaf.get(&(c(p[0]), c(p[1]), c(p[2])))?.iter().find(|(b, id)| (0..3).all(|k| p[k] > b[k*2] && p[k] < b[k*2+1]) && !self.doors.contains(id)).map(|d| &d.1) }
    fn at(&self, p: V3) -> bool { self.shut(p).is_some() || self.g.solid((p[0]*2.0).floor() as i32, (p[1]*2.0).floor() as i32, (p[2]*2.0).floor() as i32) }
    fn hit(&self, p: V3, r: f32, h: f32) -> bool { let mut y = 0.05; while y < h { for (dx, dz) in [(-r,-r),(r,-r),(-r,r),(r,r),(0.0,0.0)] { if self.at([p[0]+dx, p[1]+y, p[2]+dz]) { return true } } y += 0.45; } false }
    fn los(&self, a: V3, b: V3) -> bool { let d = sub(b, a); let n = (len(d)/0.4).ceil() as i32; (1..n).all(|i| !self.at(add(a, d, i as f32/n as f32))) }
    fn floor(&self, mut p: V3) -> V3 { for _ in 0..200 { if self.at([p[0], p[1]-0.1, p[2]]) { break } p[1] -= 0.1; } p }
    fn all(&self, v: Value) { let s = v.to_string(); for c in self.conns.values() { let _ = c.try_send(s.clone()); } }
    fn to(&self, conn: u64, v: Value) { if let Some(c) = self.conns.get(&conn) { let _ = c.try_send(v.to_string()); } }
    fn say(&self, t: &str) { self.all(json!({"t":"say","m":t})); }
    fn pi(&self, pid: u32) -> Option<usize> { self.players.iter().position(|p| p.pid == pid) }

    fn world(&self) -> Value { json!({"t":"w","discovered":self.discovered,"crates":self.intact_crates(),
        "tr":Turns::out(&self.turns_at.room),"taken":self.taken,"doors":self.doors,"lamps":self.lamps,"dark":(if self.nightmare { self.dark } else { [false; 3] }),"nightmare":self.nightmare,"seed":self.seed.to_string(),"elev":self.elev,"won":self.won,"pvp":self.pvp,"turns":self.turns,"turn":self.turn,"time":self.time as i64,"lob":self.lob.values().flatten().collect::<Vec<_>>(),"ro":self.players.iter().map(|p| json!([p.name,p.color,p.unlocked,p.on])).collect::<Vec<_>>()}) }
    fn save(&self) -> Value { json!({"discovered":self.discovered,"broken":self.broken,
        "tr":Turns::out(&self.turns_at.room),"taken":self.taken,"veins":self.veins.iter().map(|(k,v)| json!([k,v])).collect::<Vec<_>>(),"doors":self.doors,"lamps":self.lamps,"dark":self.dark,"nightmare":self.nightmare,"gen":GEN,"seed":self.seed.to_string(),"won":self.won,"time":self.time,"pvp":self.pvp,"turns":self.turns,
        "mobs":self.mobs.iter().chain(&self.sleeping).filter(|m| !m.temp).map(|m| json!([m.k.to_string(),jp(m.p),r2(m.hp)])).collect::<Vec<_>>(),"bosses":self.bosses.iter().map(|b| b.dead).collect::<Vec<_>>(),"boss_hp":self.bosses.iter().map(|b| json!({"hp":r2(b.hp),"max":r2(b.max),"woke":b.woke})).collect::<Vec<_>>(),
        "drops":self.drops.iter().map(|d| json!([d.k.to_string(),jp(d.p),d.n])).collect::<Vec<_>>(),
        "players":self.players.iter().map(|p| json!({"key":p.key,"name":p.name,"color":p.color,"gold":p.gold,"total":p.total,"guns":p.guns,"ammo":p.ammo,"mag":p.mag,"fine":p.fine,"abil":p.abil,"lvl":p.lvl,"unlocked":p.unlocked,"deaths":p.deaths,"kills":p.kills,"maxhp":p.maxhp,"armor":p.armor})).collect::<Vec<_>>()}) }
    fn load(&mut self, s: &Value) {
        let us = |v: &Value| v.as_array().map(|a| a.iter().filter_map(|x| x.as_u64()).collect::<Vec<_>>()).unwrap_or_default();
        self.turns_at.room = Turns::back(&s["tr"]); self.taken = us(&s["taken"]).into_iter().map(|x| x as usize).collect();
        // GEN 17 saves predate both arrays. Missing fields read as empty, just like taken.
        self.discovered = us(&s["discovered"]).into_iter().filter_map(|id| usize::try_from(id).ok())
            .filter(|&id| id < self.turns_at.boxes.len()).collect();
        self.broken = us(&s["broken"]).into_iter().filter_map(|id| usize::try_from(id).ok())
            .filter(|&id| self.crates.iter().any(|c| c.id == id)).collect();
        for v in s["veins"].as_array().into_iter().flatten() { self.veins.insert(v[0].as_u64().unwrap_or(0) as usize, v[1].as_i64().unwrap_or(0)); }
        if let Some(arr) = s["doors"].as_array() { self.doors = arr.iter().filter_map(|x| x.as_str().map(String::from)).collect(); }
        for i in 0..3 { self.lamps[i] = s["lamps"][i].as_bool().unwrap_or(i != 1); }
        for i in 0..3 { self.dark[i] = s["dark"][i] == true; } self.won = s["won"] == true; self.pvp = s["pvp"] == true; self.turns = s["turns"] == true; self.time = s["time"].as_f64().unwrap_or(0.0);
        if self.won { self.lifts[0].y = self.lifts[0].y1; self.elev = -1.0; }
        self.sleeping.clear(); self.mobs.clear(); for m in s["mobs"].as_array().into_iter().flatten() { let k = m[0].as_str().and_then(|x| x.chars().next()).unwrap_or('c'); self.mob(k, v3(&m[1]), false); if let (Some(mob), Some(hp)) = (self.mobs.last_mut(), m.get(2).and_then(Value::as_f64)) { let hp = hp as f32; if hp.is_finite() && hp > 0.0 { mob.hp = hp.min(mob.max); } } }
        self.nightmare = s["nightmare"] == true;
        if !self.nightmare { self.sleeping = std::mem::take(&mut self.mobs); }
        for (i, b) in self.bosses.iter_mut().enumerate() {
            b.dead = s["bosses"][i] == true;
            if let Some(st) = s["boss_hp"].get(i).and_then(Value::as_object) {
                if let Some(max) = st.get("max").and_then(Value::as_f64).map(|x| x as f32).filter(|x| x.is_finite() && *x > 0.0) { b.max = max; }
                if let Some(hp) = st.get("hp").and_then(Value::as_f64).map(|x| x as f32).filter(|x| x.is_finite() && *x >= 0.0) { b.hp = hp.min(b.max); }
                b.woke = st.get("woke").and_then(Value::as_bool).unwrap_or(false) || b.hp < b.max;
            }
            if b.dead || b.hp <= 0.0 { b.dead = true; b.hp = 0.0; b.woke = true; }
        }
        for d in s["drops"].as_array().into_iter().flatten() { let id = self.id(); let p = v3(&d[1]); self.drops.push(Drop { ready: 0.0, id, k: d[0].as_str().and_then(|x| x.chars().next()).unwrap_or('g'), p, from: p, n: d[2].as_i64().unwrap_or(1) }); }
        for p in s["players"].as_array().into_iter().flatten() { let mut q = self.fresh(0, p["key"].as_str().unwrap_or(""), p["name"].as_str().unwrap_or("?"), p["color"].as_str().unwrap_or("#fff")); q.on = false; q.gold = p["gold"].as_i64().unwrap_or(0); q.total = p["total"].as_i64().unwrap_or(0); let has_mag = p["mag"].is_array(); for i in 0..4 { q.guns[i] = p["guns"][i] == true; q.ammo[i] = p["ammo"][i].as_i64().unwrap_or(0); q.mag[i] = if has_mag { p["mag"][i].as_i64().unwrap_or(0).clamp(0, MAG_CAP[i]) } else if i == 0 { MAG_CAP[0] } else if i < 3 && q.guns[i] { q.ammo[i].min(MAG_CAP[i]).max(0) } else { 0 }; q.fine[i] = p["fine"][i].as_i64().unwrap_or(0).clamp(0, 12); } q.abil = p["abil"].as_i64().unwrap_or(0) & 31; q.lvl = p["lvl"].as_i64().unwrap_or(1).clamp(1, 4); q.unlocked = p["unlocked"].as_i64().unwrap_or(q.lvl).clamp(q.lvl, 4); q.deaths = p["deaths"].as_i64().unwrap_or(0); q.kills = p["kills"].as_i64().unwrap_or(0); q.maxhp = p["maxhp"].as_f64().unwrap_or(100.0) as f32; q.armor = p["armor"].as_f64().unwrap_or(0.0) as f32; self.players.push(q); }
    }
    /// the lights of a level go out, and they do not come back on
    fn dusk(&mut self, l: usize, p: V3, who: &str, how: &str) { if !self.nightmare || self.dark[l] { return } self.dark[l] = true; self.dark_cd = 6.0; self.hunt_cd = 14.0; self.dirty = true; self.save_dirty = true; self.all(json!({"t":"dark","p":jp(p),"l":l+1})); self.say(&format!("{who} {how}. Something opened its eyes.")); }
    /// what a chest holds. The further down it stands the better, and the better things are already yours the more of it is gold
    fn open_chest(&mut self, i: usize, u: &Value) { let l = u["l"].as_i64().unwrap_or(1).clamp(1, 4); let p = v3(&u["p"]); let y = p[1]; let far = match l { 1 => (-y/(-self.zones[0]).max(1.0)).clamp(0.0, 1.0), 2 => ((self.zones[0]-y)/(self.zones[0]-self.zones[1]).max(1.0)).clamp(0.0, 1.0), _ => ((self.zones[1]-y)/150.0).clamp(0.0, 1.0) }; let from = [p[0]+u["n"][0].as_f64().unwrap_or(0.0) as f32*0.6, p[1]-0.4, p[2]+u["n"][1].as_f64().unwrap_or(0.0) as f32*0.6]; let night = self.nightmare && self.dark[self.zone(y)]; let good = (l-1) as f32*3.2+far*3.0+if night { 1.5 } else { 0.0 };
        for _ in 0..4+2*l { let n = 3+(self.rng.f()*(2.0+good)) as i64; self.drop_at('g', from, n) } if self.rng.f() < 0.35+0.08*good { for _ in 0..1+l { self.drop_at('e', from, 1+(good*0.4) as i64) } }
        let what = self.rng.f(); if what < 0.42+0.03*good { let most = [1, 2, 3, 3][(l-1) as usize]; let g = match (self.rng.f()*(most as f32+0.999)) as i64 { 2 => 1, g => g }; let fine = ((good*0.75+self.rng.f()*2.4) as i64).clamp(0, 12); self.drop_at('u', from, g*100+fine) } else if what < 0.60 { self.drop_at('k', from, 5*l) } else if what < 0.8 { self.drop_at('a', from, 1); self.drop_at('h', from, 40) } else { self.drop_at('h', from, 60) }
        // Supply caches deepen with the dungeon. Night chests also carry a
        // guaranteed improvement to a weapon in hand, until it reaches +12.
        self.drop_at('r', from, 10 + 5*l);
        if night {
            let player = &self.players[i];
            let g = player.w.min(3);
            let rank = (player.fine[g] + 1).max(good as i64).min(12);
            self.drop_at('u', from, g as i64 * 100 + rank);
        }
        self.save_dirty = true; }
    fn fresh(&mut self, conn: u64, key: &str, name: &str, color: &str) -> Player { let pid = self.id(); Player { flash: None, next_ping: 0.0, pid, conn, key: key.into(), name: name.into(), color: color.into(), p: [70.0, 94.0, 8.0], v: [0.0; 3], yaw: 0.0, pitch: 0.0, flags: 0, w: 0, hp: 100.0, maxhp: 100.0, armor: 0.0, gold: 0, total: 0, guns: [false; 4], ammo: [0; 4], mag: [MAG_CAP[0], 0, 0, 0], fine: [0; 4], reload_end: 0.0, reload_w: 0, unlocked: 1, lvl: 1, abil: 0, swing: 0.0, cast: 0.0, dead: 0.0, deaths: 0, kills: 0, on: true, safe: 3.0, dev: String::new(), seen: self.t, hold: 0.0 } }
    fn finish_reload(&mut self, i: usize) {
        let p = &mut self.players[i];
        if p.reload_end <= 0.0 || self.t < p.reload_end { return; }
        let rw = p.reload_w;
        p.reload_end = 0.0;
        if rw == 0 {
            p.mag[0] = MAG_CAP[0];
            self.save_dirty = true;
        } else if rw < 3 {
            let need = (MAG_CAP[rw] - p.mag[rw]).max(0);
            let take = need.min(p.ammo[rw].max(0));
            p.mag[rw] += take;
            p.ammo[rw] -= take;
            self.save_dirty = true;
        }
    }
    fn spawn_at(&mut self, i: usize) { let s = &self.lvl["spawns"][(self.players[i].lvl-1) as usize]; let mut p = v3(&s["p"]); let yaw = s["yaw"].as_f64().unwrap() as f32; p[0] += self.rng.r(-1.5, 1.5); p[2] += self.rng.r(-1.0, 1.0); let q = &mut self.players[i]; q.p = p; q.v = [0.0; 3]; q.yaw = yaw; q.hp = q.maxhp; q.dead = 0.0; q.safe = 2.5; q.hold = self.t+1.0; let (c, m) = (q.conn, json!({"t":"tp","pid":q.pid,"p":jp(p),"yaw":yaw})); self.to(c, m); }
    fn pass_turn(&mut self, from: u32) { if !self.turns { return } let on: Vec<u32> = self.players.iter().filter(|p| p.on).map(|p| p.pid).collect(); if on.is_empty() { self.turn = 0; return } let i = on.iter().position(|p| *p == from).map(|i| (i+1)%on.len()).unwrap_or(0); self.turn = on[i]; self.dirty = true; if let Some(i) = self.pi(self.turn) { let n = self.players[i].name.clone(); self.say(&format!("{n}'s turn")); } }

    fn hurt(&mut self, i: usize, mut n: f32, by: &str) {
        if peace() && n < 5000.0 { return }
        let (pid, name, dead) = { let p = &mut self.players[i]; if p.dead > 0.0 || !p.on || p.safe > 0.0 { return } let a = (n*0.6).min(p.armor); n -= a; if n < 500.0 { n *= [0.4, 0.4, 0.55, 0.8, 0.8][p.lvl.clamp(0, 4) as usize] } p.hp -= n; if p.hp <= 0.0 { p.hp = 0.0; p.dead = 1.0; p.deaths += 1; } else if a > 0.0 { p.armor -= a; self.save_dirty = true; } (p.pid, p.name.clone(), p.dead > 0.0) };
        self.all(json!({"t":"hurt","pid":pid,"n":n}));
        if dead { self.save_dirty = true; self.say(&format!("{name} {by}")); self.all(json!({"t":"die","pid":pid})); self.pass_turn(pid); }
    }
    fn drop_at(&mut self, k: char, from: V3, n: i64) { let id = self.id(); let a = self.rng.r(0.0, 6.28); let r = self.rng.r(0.4, 2.2); let mut p = [from[0]+a.cos()*r, from[1]+0.4, from[2]+a.sin()*r]; if self.at(p) || !self.los([from[0], from[1]+0.4, from[2]], p) { p = [from[0], from[1]+0.4, from[2]]; } let mut p = self.floor(p);
        // Keep a drop beside its source when the scatter landed over a shaft.
        if from[1] - p[1] > 2.0 { p = self.floor([from[0], from[1]+0.4, from[2]]); }
        self.drops.push(Drop { ready: self.t + 0.4, id, k, p, from, n }); if self.drops.len() > 500 { let old = self.drops.iter().position(|d| "gha".contains(d.k)).unwrap_or(0); self.drops.remove(old); } self.save_dirty = true; }
    fn hit_mob(&mut self, id: u32, n: f32, dir: V3, who: u32) {
        let Some(i) = self.mobs.iter().position(|m| m.id == id) else { return };
        let temp = self.mobs[i].temp; let m = &mut self.mobs[i]; m.hp = (m.hp - n).max(0.0); m.awake = true; m.push = add(m.push, dir, (n*0.12).min(5.0)/if m.k == 'b' { 4.0 } else { 1.0 }); let died = m.hp <= 0.0; if !temp { self.save_dirty = true; } if died {
            let m = self.mobs.remove(i); self.all(json!({"t":"mdie","id":m.id,"k":m.k.to_string(),"p":jp(m.p),"d":jp(dir)})); if let Some(j) = self.pi(who) { self.players[j].kills += 1; } if !m.temp || m.k == 'n' || self.rng.f() < 0.4 { if m.k == 'n' { self.drop_at('k', m.p, 25); let f = 208+(self.rng.f()*4.0) as i64; self.drop_at('u', m.p, f); } let (g, e) = match m.k { 'c' => (2, 0), 's' => (3, 0), 'n' => (30, 14), _ => (6, 2) }; for _ in 0..g { self.drop_at('g', m.p, 2) } for _ in 0..e { self.drop_at('e', m.p, 1) } let (lucky, half) = (self.rng.f() < 0.4, self.rng.f() < 0.5); if lucky { self.drop_at(if half { 'h' } else { 'a' }, m.p, if m.k == 'b' { 40 } else { 20 }); } } self.save_dirty = true; }
    }
    fn hit_boss(&mut self, id: i64, n: f32) {
        let Some(i) = self.bosses.iter().position(|b| b.id == id && !b.dead).filter(|i| self.home(*i)) else { return };
        self.wake(i); let b = &mut self.bosses[i]; b.hp = (b.hp - n).max(0.0); let died = b.hp <= 0.0; self.save_dirty = true;
        if died { let b = &mut self.bosses[i]; b.dead = true; let (p, name, id) = (b.p, b.name.clone(), b.id); self.doors.insert(format!("boss{id}")); self.dirty = true; self.save_dirty = true; self.all(json!({"t":"bdie","id":id,"p":jp(p)})); self.say(&format!("{name} IS DEAD. A door opens...")); for _ in 0..24 { self.drop_at('g', p, 8) } for _ in 0..10 { self.drop_at('e', p, 2) } self.shots.retain(|s| s.owner != 0); }
    }
    fn wake(&mut self, i: usize) { if self.bosses[i].st == 0 && !self.bosses[i].dead { let on = self.players.iter().filter(|p| p.on).count().max(1) as f32; let base = self.lvl["bosses"][i]["hp"].as_f64().unwrap() as f32; let b = &mut self.bosses[i]; b.st = 1; b.t = 2.2; if !b.woke { b.max = base*(0.7+0.3*on); b.hp = b.max; b.woke = true; self.save_dirty = true; } let b = &self.bosses[i]; let m = json!({"t":"wake","id":b.id,"name":b.name}); self.all(m); } }
    fn boom(&mut self, p: V3, owner: u32) {
        self.all(json!({"t":"boom","p":jp(p)}));
        let ms: Vec<(u32, V3, f32)> = self.mobs.iter().map(|m| (m.id, m.p, len(sub(add(m.p, [0.0,0.8,0.0], 1.0), p)))).filter(|m| m.2 < 5.0).collect();
        for (id, q, d) in ms { self.hit_mob(id, 110.0*(1.0-d/6.0), norm(sub(q, p)), owner) }
        let bs: Vec<i64> = self.bosses.iter().filter(|b| !b.dead && len(sub(add(b.p, [0.0,2.5,0.0], b.scale), p)) < 3.5+2.5*b.scale).map(|b| b.id).collect(); for b in bs { self.hit_boss(b, 95.0) }
        for i in 0..self.players.len() { let q = &self.players[i]; let d = len(sub(add(q.p, [0.0,0.8,0.0], 1.0), p)); if d < 4.0 && (self.pvp || q.pid == owner) { let n = if q.pid == owner { 18.0 } else { 70.0*(1.0-d/5.0) }; self.hurt(i, n, "was blown up"); } }
        self.blast_veins(p);
    }
    fn vein(&mut self, i: usize, dmg: i64) {
        if self.taken.contains(&i) { return } let l = self.lvl["loot"][i].clone(); if l["vein"] != 1 { return }
        let n = l["n"].as_i64().unwrap(); let hp = self.veins.entry(i).or_insert(60); let before = *hp; *hp -= dmg; let after = (*hp).max(0);
        let mut p = v3(&l["p"]); p[1] += 0.7; let k = l["k"].as_str().unwrap().chars().next().unwrap();
        for v in loot::fragments(n, before, after) { self.drop_at(k, p, v) }
        if after == 0 { self.taken.insert(i); self.dirty = true; } self.save_dirty = true; self.all(json!({"t":"chip","i":i,"hp":after,"p":jp(p)}));
    }
    fn give(&mut self, i: usize, k: char, n: i64) -> bool {
        let p = &mut self.players[i]; let what; let mut hand = -1;
        let old_gold = p.gold;
        match k { 'g' => { p.gold += n; p.total += n; what = format!("+{n}"); } 'e' => { p.gold += n*10; p.total += n*10; what = format!("+{} emerald", n*10); }
            'h' | 'r' => {
                let (stat, cap, label) = if k == 'r' { (&mut p.armor, 150.0, "armor") } else { (&mut p.hp, p.maxhp, "health") };
                if *stat >= cap {
                    let gold = (n / 4).max(1);
                    p.gold += gold; p.total += gold;
                    what = format!("{label} full, +{gold} gold");
                } else {
                    let before = *stat;
                    *stat = (*stat + n as f32).min(cap);
                    what = format!("+{} {label}", (*stat - before).ceil() as i64);
                }
            }
            'a' => { p.ammo[1] += 12; p.ammo[2] += 72; p.ammo[3] += 4; what = "+ammo".into(); }
            'k' => {
                let gain = (400.0 - p.maxhp).clamp(0.0, n as f32);
                if gain > 0.0 {
                    p.maxhp += gain;
                    p.hp = (p.hp+n as f32*2.0).min(p.maxhp);
                    what = format!("A STRONGER HEART +{gain}");
                } else {
                    p.hp = p.maxhp; p.gold += n; p.total += n;
                    what = format!("heart full, +{n} gold");
                }
            }
            // a weapon better than the one you have, or it is melted down
            'u' => { let (g, f) = ((n/100).clamp(0, 3) as usize, n%100); if p.guns[g] && f <= p.fine[g] { let c = 15+f*12; p.gold += c; p.total += c; what = format!("+{c} (melted down)"); } else { if !p.guns[g] { p.w = g; hand = g as i64; p.ammo[g] += [0, 24, 120, 8][g]; if g < 3 { p.mag[g] = MAG_CAP[g]; } } p.guns[g] = true; p.fine[g] = f; what = format!("{} {}{}", ["WORN", "SOUND", "FINE", "CURSED", "GILDED", "UNHOLY"][(f/2).clamp(0, 5) as usize], ["PISTOL", "RIFLE", "OLD PISTOL", "STICK GRENADES"][g], if f > 0 { format!(" +{f}") } else { String::new() }); } }
            'w' => { let g = n as usize; if g > 3 { return false }
                if p.guns[g] { return self.give(i, 'u', n*100); }
                p.guns[g] = true; p.w = g; p.ammo[g] += [0, 24, 120, 8][g]; if g < 3 { p.mag[g] = MAG_CAP[g]; } what = ["PISTOL", "RIFLE", "OLD PISTOL", "STICK GRENADES"][g].into(); }
            // what you can do from now on: 0 jump again in the air, 1 climb a bare wall, 2 throw fire, 3 fly on your back, 4 an axe
            'j' => { let b = n.clamp(0, 4); if p.abil >> b & 1 == 1 { p.gold += 30; p.total += 30; what = "+30".into(); } else { p.abil |= 1 << b; if b == 4 { hand = 4; } what = ["YOU CAN JUMP AGAIN IN THE AIR", "HOLD JUMP AGAINST A WALL TO CLIMB", "G THROWS FIRE", "HOLD JUMP IN THE AIR TO FLY", "A FIRE AXE"][b as usize].into(); } }
            _ => return false }
        let conn = p.conn; let m = json!({"t":"got","gold":p.gold-old_gold,"pid":p.pid,"k":k.to_string(),"m":what,"w":if k == 'w' { n } else { hand }}); self.to(conn, m); self.save_dirty = true; true
    }

    fn tick(&mut self, dt: f32) {
        self.t += dt as f64; { let who: Vec<V3> = self.players.iter().filter(|p| p.on).map(|p| p.p).collect(); if self.turns_at.pass(self.t, &who) { self.dirty = true; self.save_dirty = true; } } let on = self.players.iter().any(|p| p.on); if !on { return } if !self.won { self.time += dt as f64; }
        // players: respawn, new level, pick things up
        for i in 0..self.players.len() {
            if !self.players[i].on { continue }
            if self.t-self.players[i].seen > 9.0 { self.players[i].on = false; self.gone(i); continue }
            self.players[i].safe -= dt;
            self.finish_reload(i);
            if self.players[i].dead > 0.0 { continue }
            let p = self.players[i].p;
            for s in self.lvl["spawns"].as_array().unwrap().clone() { let l = s["lvl"].as_i64().unwrap(); if l == self.players[i].lvl+1 && range(&s["box"], p, 0.0) {
                self.players[i].lvl = l; self.players[i].unlocked = self.players[i].unlocked.max(l); self.save_dirty = true; self.dirty = true; let (n, pid) = (self.players[i].name.clone(), self.players[i].pid); self.say(&format!("{n} made it to Level {}", ["","I","II","III","IV"][l as usize])); self.all(json!({"t":"lvl","pid":pid,"lvl":l}));
                if l == 2 && !self.players[i].guns[0] { self.give(i, 'w', 0); } let q = &mut self.players[i]; q.hp = q.maxhp; self.pass_turn(pid); } }
            self.discover(i);
            self.collect(i);
        }
        let live: Vec<(usize, V3, u32)> = self.players.iter().enumerate().filter(|(_, p)| p.on && p.dead <= 0.0 && p.safe <= 0.0 && (!self.turns || p.pid == self.turn)).map(|(i, p)| (i, p.p, p.pid)).collect();
        if self.nightmare { self.tick_mobs(dt, &live); } self.tick_bosses(dt, &live); self.tick_shots(dt, &live);
        // lights out: things come out of the walls while anybody is on a level that has gone dark
        if self.nightmare { self.crumb_t -= dt; } if self.nightmare && self.crumb_t <= 0.0 { self.crumb_t = 0.35; for l in &live { let c = self.crumbs.entry(l.2).or_default(); if c.back().is_none_or(|b| len(sub(*b, l.1)) > 0.8) { c.push_back(l.1); while c.len() > 110 { c.pop_front(); } } } }
        if self.night() { self.dark_cd -= dt; self.hunt_cd -= dt; if self.dark_cd <= 0.0 { let deep = self.dark[2]; self.dark_cd = if deep { 9.0 } else { 14.0 }; let low: Vec<(V3, usize)> = live.iter().map(|l| (l.1, self.zone(l.1[1]))).filter(|l| l.0[1] < -6.0 && l.0[1] > -4000.0 && self.dark[l.1]).collect(); let n = self.mobs.iter().filter(|m| m.temp && m.k != 'n').count(); let hunters = self.mobs.iter().filter(|m| m.k == 'n').count();
            if !low.is_empty() { let (t, z) = low[(self.rng.f()*low.len() as f32) as usize % low.len()]; let all: Vec<V3> = self.lvl["darkSpawns"].as_array().unwrap().iter().map(v3).collect(); let pick = |g: &mut Game, a: f32, b: f32, dy: f32| { let c: Vec<V3> = all.iter().copied().filter(|s| { let d = len(sub(*s, t)); d > a && d < b && (s[1]-t[1]).abs() < dy && !g.hit(*s, 0.5, 1.8) && !live.iter().any(|l| g.los([s[0], s[1]+1.4, s[2]], [l.1[0], l.1[1]+1.5, l.1[2]])) }).collect(); if c.is_empty() { None } else { let i = (g.rng.f()*c.len() as f32) as usize % c.len(); Some(c[i]) } };
                let armed = z > 0 || self.players.iter().any(|p| p.on && (p.abil >> 4 & 1 == 1 || p.guns.iter().any(|g| *g))); if armed && n < (1+z)*low.len().min(4)+1 { if let Some(s) = pick(self, 7.0, 44.0, 9.0) { let f = self.rng.f(); let k = if z == 0 { 'c' } else if f < 0.55 { 'c' } else if f < 0.85 { 's' } else { 'b' }; self.mob(k, s, true); self.all(json!({"t":"growl","p":jp(s)})); } }
                // and the one you hear first. Far away, out of sight, and it already knows
                if armed && self.hunt_cd <= 0.0 && hunters < 1+(low.len()-1)/2+(z == 2) as usize { if let Some(s) = pick(self, 26.0, 62.0, 14.0) { self.mob('n', s, true); self.hunt_cd = 55.0; self.all(json!({"t":"near","k":"wake","p":jp(s)})); } else { self.hunt_cd = 5.0 } } }
            let far: Vec<V3> = live.iter().map(|l| l.1).collect(); self.mobs.retain(|m| !m.temp || if m.k == 'n' { m.lost < 40.0 && far.iter().any(|p| len(sub(*p, m.p)) < 100.0) } else { far.iter().any(|p| len(sub(*p, m.p)) < 60.0) }); } }
        if !self.voids.is_empty() { let v = &self.voids; self.mobs.retain(|m| m.p[1] > -2000.0 && !v.iter().any(|b| m.p[0] > b[0] && m.p[0] < b[1] && m.p[2] > b[2] && m.p[2] < b[3] && m.p[1] < b[4] && m.p[1] > b[4]-30.0)); }
        // lifts
        for i in 0..self.lifts.len() { let l = &mut self.lifts[i]; if l.dir != 0.0 { l.y = (l.y+l.dir*l.speed*dt).clamp(l.y0, l.y1); if l.y == l.y0 || l.y == l.y1 { let up = l.y == l.y1; l.dir = 0.0; l.wait = 4.0; if l.id == "elev" && up && !self.won { self.won = true; self.elev = -1.0; self.dirty = true; self.save_dirty = true; let ps: Vec<Value> = self.players.iter().map(|p| json!({"name":p.name,"color":p.color,"gold":p.total,"deaths":p.deaths,"kills":p.kills,"out":p.on && p.p[1] > 140.0})).collect(); let t = self.time as i64; self.all(json!({"t":"won","ps":ps,"time":t})); } } } else if l.y == l.y1 && l.id != "elev" { l.wait -= dt; if l.wait <= 0.0 { l.dir = -1.0; } } }
        if self.elev > 0.0 { self.elev -= dt; if self.elev <= 0.0 { self.elev = -1.0; self.lifts[0].dir = 1.0; self.dirty = true; self.say("GOING UP"); } }
        if self.dirty { self.dirty = false; let w = self.world(); self.all(w); }
    }
    fn tick_mobs(&mut self, dt: f32, live: &[(usize, V3, u32)]) {
        let mut shots = vec![]; let mut hurts = vec![]; let mut heard: Vec<Value> = vec![]; let mut opened: Vec<(String, V3)> = vec![];
        for i in 0..self.mobs.len() {
            let (p, k) = (self.mobs[i].p, self.mobs[i].k); let (r, h) = match k { 'b' => (0.7, 2.6), 'n' => (0.42, 2.2), _ => (0.45, 1.2) }; let eye = [p[0], p[1]+h*0.7, p[2]];
            let near = live.iter().map(|l| (l, len(sub(l.1, p)))).min_by(|a, b| a.1.total_cmp(&b.1)); let Some((l, d)) = near else { continue }; if d > if k == 'n' { 130.0 } else { 70.0 } { continue }
            let tgt = [l.1[0], l.1[1]+1.1, l.1[2]]; let see = d < 32.0 && self.los(eye, tgt); if see && d < 24.0 { self.mobs[i].awake = true }
            let mut q = p; let mut m = self.mobs[i].push; self.mobs[i].push = [m[0]*0.8, m[1]*0.8, m[2]*0.8];
            // the hunter: sees you, or walks the way you walked. A little slower than somebody who runs, and it does not get tired
            if k == 'n' { let see = d < 46.0 && self.los(eye, tgt); let mut goal = None; if see { self.mobs[i].lost = 0.0; goal = Some(l.1) } else { self.mobs[i].lost += dt; if let Some(c) = self.crumbs.get(&l.2) { goal = c.iter().rev().copied().find(|q| len(sub(*q, p)) < 40.0 && self.los(eye, [q[0], q[1]+1.0, q[2]])); if let Some(g) = goal { if len(sub(g, p)) < 1.4 { let at = c.iter().position(|q| *q == g).unwrap_or(0); goal = c.get(at+1).copied().or(goal) } } } }
                let to = goal.unwrap_or(self.mobs[i].at); self.mobs[i].at = to; let e = [to[0]-p[0], 0.0, to[2]-p[2]]; let flat = len(e); let dir = norm(e); let dy = (l.1[1]-p[1]).abs(); let rage = if see { 1.0 } else { 0.62 }; self.mobs[i].cd -= dt; self.mobs[i].atk -= dt; self.mobs[i].said -= dt;
                if self.mobs[i].atk <= 0.0 && flat > 0.5 { m = add([m[0]*0.3, m[1], m[2]*0.3], dir, 9.3*rage); self.mobs[i].yaw = dir[0].atan2(dir[2]); }
                if see && d < 2.3 && dy < 2.4 && self.mobs[i].cd <= 0.0 { self.mobs[i].cd = 1.5; self.mobs[i].atk = 0.55; hurts.push((l.0, 78.0, "was found")); }
                if self.mobs[i].said <= 0.0 { let what = if see && self.mobs[i].cd <= 0.0 && d < 30.0 && self.rng.f() < 0.25 { "scream" } else if self.rng.f() < 0.3 { "breath" } else { "step" }; self.mobs[i].said = if see { 0.34 } else { 0.62 }; heard.push(json!({"t":"near","k":what,"p":jp(p),"id":self.mobs[i].id})); }
                // it knows what a door is
                for q in [0.5f32, 1.2] { if let Some(id) = self.shut([p[0]+dir[0]*q, p[1]+1.0, p[2]+dir[2]*q]).filter(|d| d.starts_with('d')).cloned() { if self.mobs[i].atk <= 0.0 { self.mobs[i].atk = 0.7; opened.push((id, p)) } } }
            } else if self.mobs[i].awake {
                let dir = norm([tgt[0]-p[0], 0.0, tgt[2]-p[2]]); let flat = ((tgt[0]-p[0]).powi(2)+(tgt[2]-p[2]).powi(2)).sqrt(); let sp = match k { 'c' => 5.3, 's' => 2.6, _ => 3.1 };
                let (stop, strafe) = if k == 's' && see { (11.0, (self.t as f32*0.9+i as f32).sin()) } else { (if k == 'b' { 1.9 } else { 1.2 }, (self.t as f32*2.0+i as f32*1.7).sin()*0.35) };
                if self.mobs[i].atk <= 0.0 { if flat > stop { m = add(m, dir, sp) } m = add(m, [dir[2], 0.0, -dir[0]], strafe*sp*0.6); }
                self.mobs[i].yaw = dir[0].atan2(dir[2]); self.mobs[i].cd -= dt; self.mobs[i].atk -= dt;
                let dy = (tgt[1]-1.1-p[1]).abs();
                if self.mobs[i].cd <= 0.0 { match k {
                    'c' if flat < 1.7 && dy < 1.6 => { self.mobs[i].cd = 0.9; self.mobs[i].atk = 0.25; hurts.push((l.0, 26.0, "was eaten by a crawler")) }
                    's' if see => { self.mobs[i].cd = 2.1; self.mobs[i].atk = 0.4; shots.push(('s', eye, norm(sub(tgt, eye)), 13.0, 22.0)) }
                    'b' if flat < 2.7 && dy < 2.5 => { self.mobs[i].cd = 1.4; self.mobs[i].atk = 0.5; hurts.push((l.0, 52.0, "was flattened by a brute")) }
                    'b' if see && d > 7.0 => { self.mobs[i].cd = 3.2; self.mobs[i].atk = 0.6; for a in [-0.16f32, 0.0, 0.16] { let v = norm(sub(tgt, eye)); let (s, c) = a.sin_cos(); shots.push(('b', eye, [v[0]*c-v[2]*s, v[1], v[0]*s+v[2]*c], 11.0, 13.0)) } }
                    _ => {} } }
            }
            for ax in [0usize, 2] { let mut n = q; n[ax] += m[ax]*dt; if !self.hit(n, r, h) { q = n } else { n[1] += 0.55; if !self.hit(n, r, h) { q = n } else if self.mobs[i].vy == 0.0 && self.mobs[i].awake && matches!(k, 'c' | 'n') { self.mobs[i].vy = 7.5 } } }
            let vy = (self.mobs[i].vy-13.0*dt).max(-30.0); let n = [q[0], q[1]+vy*dt, q[2]]; if self.hit(n, r*0.8, h) { self.mobs[i].vy = 0.0; if vy < 0.0 { let mut f = q; for _ in 0..8 { let g = [f[0], f[1]-0.05, f[2]]; if self.hit(g, r*0.8, h) { break } f = g } if q[1]-f[1] < 0.4 { q = f } } } else { self.mobs[i].vy = vy; q = n }
            self.mobs[i].p = q;
        }
        for i in 0..self.mobs.len() { for j in 0..i { let d = sub(self.mobs[i].p, self.mobs[j].p); let l = len(d); if l < 0.9 && l > 0.01 { let n = norm([d[0], 0.0, d[2]]); self.mobs[i].push = add(self.mobs[i].push, n, 0.6); self.mobs[j].push = add(self.mobs[j].push, n, -0.6); } } }
        for v in heard { self.all(v) } for (id, p) in opened { if self.doors.insert(id) { self.dirty = true; self.all(json!({"t":"creak","p":jp(p)})); } }
        for (i, n, w) in hurts { self.hurt(i, n, w) } for (k, p, d, s, dmg) in shots { self.shoot(k, p, d, s, 0, dmg) }
    }
    fn shoot(&mut self, k: char, p: V3, d: V3, s: f32, owner: u32, dmg: f32) { if self.shots.len() > 160 { return } let id = self.id(); self.shots.push(Shot { id, k, p, v: [d[0]*s, d[1]*s, d[2]*s], life: 6.0, owner, dmg }) }
    fn tick_bosses(&mut self, dt: f32, live: &[(usize, V3, u32)]) {
        for i in 0..self.bosses.len() {
            if !self.home(i) { continue } let scale = self.bosses[i].scale; let (home, p, st, floor) = { let b = &self.bosses[i]; (b.home.clone(), b.p, b.st, b.floor) };
            let inside = |q: V3| q[0] > home[0][0].as_f64().unwrap() as f32 && q[0] < home[0][1].as_f64().unwrap() as f32 && q[2] > home[1][0].as_f64().unwrap() as f32 && q[2] < home[1][1].as_f64().unwrap() as f32 && q[1] > floor-1.0 && q[1] < floor+26.0;
            let mut ins: Vec<&(usize, V3, u32)> = live.iter().filter(|l| inside(l.1)).collect(); ins.sort_by(|a, b| len(sub(a.1, p)).total_cmp(&len(sub(b.1, p))));
            if st == 0 { if ins.iter().any(|l| len(sub(l.1, p)) < 21.0*scale.sqrt()) { self.wake(i) } continue }
            if ins.is_empty() { self.bosses[i].t -= dt; if self.bosses[i].t < -9.0 { let b = &mut self.bosses[i]; b.st = 0; b.p = b.start; b.atk = 0; b.t = 0.0; b.vy = 0.0; let n = b.name.clone(); self.say(&format!("{n} goes back to sleep")); } continue }
            let t = ins[(self.bosses[i].n as usize/2)%ins.len()].1; let rage = self.bosses[i].hp < self.bosses[i].max*0.45; let speed = if rage { 1.45 } else { 1.0 };
            let d = [t[0]-p[0], 0.0, t[2]-p[2]]; let dir = norm(d); let dist = len(d); let want = dir[0].atan2(dir[2]); { let b = &mut self.bosses[i]; let mut a = want-b.yaw; while a > 3.1416 { a -= 6.2832 } while a < -3.1416 { a += 6.2832 } b.yaw += a*(dt*4.0).min(1.0); b.t -= dt*speed; }
            match self.bosses[i].atk {
                3 => { // leap
                    let b = &mut self.bosses[i]; b.vy -= 15.0*dt; let to = norm([b.to[0]-b.p[0], 0.0, b.to[2]-b.p[2]]); let left = len([b.to[0]-b.p[0], 0.0, b.to[2]-b.p[2]]); let s = (13.0*dt).min(left); let mut n = add(b.p, to, s); n[1] += b.vy*dt; let vy = b.vy;
                    if vy < 0.0 && (n[1] <= floor || self.at([n[0], n[1]-0.05, n[2]])) { let f = self.floor([n[0], n[1]+1.0, n[2]]); let b = &mut self.bosses[i]; b.p = f; b.atk = 0; b.t = 1.0; b.vy = 0.0; self.all(json!({"t":"slam","p":jp(f)})); let hit: Vec<(usize, f32)> = ins.iter().filter(|l| { let q = &self.players[l.0]; (l.1[1]-f[1]).abs() < 1.0 && q.flags & 1 == 1 }).map(|l| (l.0, len(sub(l.1, f)))).filter(|x| x.1 < 11.0).collect(); for (j, d) in hit { self.hurt(j, if d < 4.0 { 38.0 } else { 20.0 }, "was stomped") } }
                    else { self.bosses[i].p = n } }
                _ => {
                    if self.bosses[i].t > 0.0 { if self.bosses[i].st == 2 && dist > 3.0+2.0*scale { let s = 3.6*speed*dt*scale.sqrt(); for ax in [0usize, 2] { let mut n = self.bosses[i].p; n[ax] += dir[ax]*s; if !self.hit([n[0], n[1]+0.6, n[2]], 1.4*scale, 3.0*scale) { self.bosses[i].p = n } } let q = self.bosses[i].p; let f = self.floor([q[0], q[1]+0.8, q[2]]); let b = &mut self.bosses[i]; b.p[1] += (f[1]-b.p[1]).clamp(-14.0*dt, 6.0*dt); }
                        if dist < 1.6+2.0*scale && (t[1]-p[1]).abs() < 3.0*scale && self.bosses[i].atk != 9 { self.bosses[i].atk = 9; let j = ins[0].0; self.hurt(j, 22.0, "got too close"); } continue }
                    let b = &mut self.bosses[i]; b.st = 2; b.n += 1; let n = b.n; let mouth = [b.p[0]+dir[0]*1.8*scale, b.p[1]+3.6*scale, b.p[2]+dir[2]*1.8*scale]; let aim = norm(sub([t[0], t[1]+1.0, t[2]], mouth)); let yaw = want;
                    match n%4 {
                        1 | 3 => { b.atk = 1; b.t = 1.7; let c = if rage { 9 } else { 5 }; for a in 0..c { let o = (a as f32-(c-1) as f32/2.0)*0.13; let (s, co) = o.sin_cos(); self.shoot('f', mouth, [aim[0]*co-aim[2]*s, aim[1], aim[0]*s+aim[2]*co], 15.0, 0, 15.0) } }
                        2 => { b.atk = 3; b.to = [t[0], floor, t[2]]; b.vy = 11.0; b.p[1] += 0.3; self.all(json!({"t":"roar","p":jp(p)})); }
                        _ => { b.atk = 2; b.t = 2.2; let c = if rage { 28 } else { 18 }; let low = [p[0], p[1]+0.9, p[2]]; for a in 0..c { let o = yaw+a as f32/c as f32*6.2832; self.shoot('o', add(low, [o.sin(), 0.0, o.cos()], 2.0), [o.sin(), 0.0, o.cos()], 9.0, 0, 13.0) } self.all(json!({"t":"roar","p":jp(p)})); if self.nightmare && i > 0 && self.mobs.iter().filter(|m| m.temp).count() < 5 { for s in [-6.0f32, 6.0] { let q = [p[0]+s, floor+0.2, p[2]+s*0.5]; if !self.hit(q, 0.45, 1.2) { self.mob('c', q, true) } } } }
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
                else if s.k == 'r' { if self.mobs.iter().any(|m| len(sub(add(m.p, [0.0,0.8,0.0], 1.0), s.p)) < 1.1) || self.bosses.iter().any(|b| !b.dead && len(sub(add(b.p, [0.0,2.3,0.0], b.scale), s.p)) < 2.6*b.scale) || (self.pvp && live.iter().any(|l| l.2 != s.owner && len(sub(add(l.1, [0.0,0.9,0.0], 1.0), s.p)) < 0.9)) { gone = true; booms.push((s.p, s.owner)) } }
                else { for l in live { let h = if self.players[l.0].flags & 2 == 2 { 0.9 } else { 1.7 }; if (s.p[0]-l.1[0]).hypot(s.p[2]-l.1[2]) < 0.55 && s.p[1] > l.1[1]-0.1 && s.p[1] < l.1[1]+h { gone = true; hurts.push((l.0, s.dmg)); break } } } }
            if gone { if s.k != 'r' { self.all(json!({"t":"puff","p":jp(s.p),"k":s.k.to_string()})) } } else { out.push(s) } }
        out.append(&mut self.shots); self.shots = out; for (i, d) in hurts { self.hurt(i, d, "was burned") } for (p, o) in booms { self.boom(p, o) }
    }
    fn snap(&self, conn: u64) -> Value { let me: Vec<V3> = self.players.iter().filter(|p| p.on && p.conn == conn).map(|p| p.p).collect(); let near = |p: V3| me.iter().any(|m| (m[0]-p[0]).abs() < 62.0 && (m[1]-p[1]).abs() < 34.0 && (m[2]-p[2]).abs() < 62.0); json!({"t":"s","n":(self.t*1000.0) as i64,
        "pl":self.players.iter().filter(|p| p.on).map(|p| json!([p.pid,p.name,p.color,jp(p.p),r2(p.yaw),r2(p.pitch),p.snapshot_flags(),p.w,p.hp.ceil() as i64,p.maxhp as i64,p.armor.ceil() as i64,p.gold,p.lvl,p.guns,p.ammo,r2(p.dead.max(0.0)),p.deaths,p.kills,p.total,p.fine,p.abil,p.mag,r2((p.reload_end-self.t).max(0.0) as f32),p.reload_w,p.snapshot_flags() & FLASHLIGHT != 0])).collect::<Vec<_>>(),
        "mo":self.mobs.iter().filter(|m| near(m.p)).map(|m| json!([m.id,m.k.to_string(),jp(m.p),r2(m.yaw),r2(m.hp/m.max),m.atk > 0.0])).collect::<Vec<_>>(),
        "bo":self.bosses.iter().enumerate().filter(|(i, _)| self.home(*i)).map(|(_, b)| json!([b.id,jp(b.p),r2(b.yaw),r2(b.hp/b.max),b.st,b.atk,r2(b.scale)])).collect::<Vec<_>>(),
        "sh":self.shots.iter().filter(|s| near(s.p)).map(|s| json!([s.id,s.k.to_string(),jp(s.p),jp(s.v)])).collect::<Vec<_>>(),
        "dr":self.drops.iter().filter(|d| near(d.p)).map(|d| json!([d.id,d.k.to_string(),jp(d.p),jp(d.from),d.n])).collect::<Vec<_>>(),
        "li":self.lifts.iter().map(|l| json!([r2(l.y),l.dir])).collect::<Vec<_>>(),"el":r2(self.elev.max(0.0)),"turn":self.turn}) }

    fn msg(&mut self, conn: u64, m: &Value) {
        if self.stopping { return; }
        let s = |k: &str, n: usize| m[k].as_str().unwrap_or("").chars().filter(|c| !c.is_control()).take(n).collect::<String>();
        if m["t"] == "join" {
            let (key, name, color) = (s("key", 40), s("name", 12), s("color", 7)); if key.is_empty() { return } let color = if color.len() == 7 && color.starts_with('#') && color[1..].chars().all(|c| c.is_ascii_hexdigit()) { color } else { "#66ccff".into() };
            if self.players.iter().filter(|p| p.on).count() >= MAXP { self.to(conn, json!({"t":"joinFull","slot":m["slot"],"reason":"online"})); return }
            let dev = s("dev", 40); let now = self.t;
            if let Some(p) = self.players.iter().find(|p| p.key == key) { if p.on && p.conn != conn && p.dev != dev { self.to(conn, json!({"t":"taken","slot":m["slot"],"name":name})); return } }
            let i = match self.players.iter().position(|p| p.key == key) { Some(i) => { let p = &mut self.players[i]; p.conn = conn; p.on = true; p.name = name; p.color = color; p.dead = 0.0; i } None => { // A full roster must never silently erase an offline player's progress.
                if self.players.len() >= 151 {
                    self.to(conn, json!({"t":"joinFull","slot":m["slot"],"reason":"roster"}));
                    return
                }
                let p = self.fresh(conn, &key, &name, &color); self.players.push(p); self.players.len()-1 } };
            if let Some(l) = m["lvl"].as_i64() { if l >= 1 && l <= self.players[i].unlocked { self.players[i].lvl = l; } }
            self.players[i].flash = None;
            self.players[i].flags &= !FLASHLIGHT;
            self.players[i].dev = dev; self.players[i].seen = now; let (pid, n) = (self.players[i].pid, self.players[i].name.clone()); self.to(conn, json!({"t":"joined","slot":m["slot"],"pid":pid})); self.spawn_at(i); if self.turns && self.pi(self.turn).map(|j| !self.players[j].on).unwrap_or(true) { self.turn = pid; } self.dirty = true; self.save_dirty = true; self.say(&format!("{n} joined")); return
        }
        if m["t"] == "reset" { if coded() || !self.players.iter().any(|p| p.on && p.conn == conn) { return } let seed = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos() as u64 >> 8 & 0xFFFF_FFFF; self.reset(if coded() { *WALKED.iter().find(|s| **s != self.seed).unwrap() } else { gen::good_seed(seed) }); return }
        if m["t"] == "lobby" { let v: Vec<(String, i64)> = m["who"].as_array().into_iter().flatten().take(5).filter_map(|w| Some((w[0].as_str()?.chars().filter(|c| !c.is_control()).take(12).collect(), w[1].as_i64()?.clamp(1, 4)))).collect(); if v.is_empty() { self.lob.remove(&conn); } else { self.lob.insert(conn, v); } let w = self.world(); self.all(w); return }
        if m["t"] == "opt" {
            if let Some(enabled) = m["nightmare"].as_bool() {
                if !self.players.iter().any(|p| p.on && p.conn == conn) { return }
                if enabled != self.nightmare {
                    self.set_nightmare(enabled);
                    self.say(if enabled { "Nightmare mode on" } else { "Dream mode on" });
                }
            }
            if let Some(b) = m["pvp"].as_bool() { self.pvp = b; self.say(if b { "You can hurt each other now" } else { "Co-op: you can't hurt each other" }); } if let Some(b) = m["turns"].as_bool() { self.turns = b; self.turn = self.players.iter().find(|p| p.on).map(|p| p.pid).unwrap_or(0); self.say(if b { "One player at a time" } else { "Everybody plays at once" }); } self.dirty = true; self.save_dirty = true; return }
        // Split-screen connections must identify the acting player. A single owner can
        // omit pid on the two new controls, but an invalid or foreign pid never falls back.
        let actor = match m.get("pid") {
            Some(id) => id.as_u64().and_then(|id| u32::try_from(id).ok()).and_then(|id| self.pi(id)),
            None if m["t"] == "flash" || m["t"] == "crate" => {
                let mut local = self.players.iter().enumerate().filter(|(_, p)| p.on && p.conn == conn);
                let first = local.next().map(|(i, _)| i);
                first.filter(|_| local.next().is_none())
            }
            None => None,
        };
        let Some(i) = actor.filter(|&i| self.players[i].on && self.players[i].conn == conn) else { return };
        self.players[i].seen = self.t;
        let dead = self.players[i].dead > 0.0;
        let pid = self.players[i].pid;
        match m["t"].as_str().unwrap_or("") {
            "i" if !dead => { let now = self.t; let p = &mut self.players[i]; if now < p.hold && len(sub(v3(&m["p"]), p.p)) > 8.0 { return } p.p = v3(&m["p"]); p.v = v3(&m["v"]); p.yaw = m["y"].as_f64().unwrap_or(0.0) as f32; p.pitch = m["x"].as_f64().unwrap_or(0.0) as f32; p.flags = m["f"].as_i64().unwrap_or(0); let w = m["w"].as_u64().unwrap_or(0) as usize; if w < 4 { if p.w != w && p.reload_end > now && p.reload_w != w { p.reload_end = 0.0; } p.w = w } }
            "flash" if !dead => {
                if let Some(on) = m["on"].as_bool() { self.players[i].flash = Some(on); }
            }
            "crate" if !dead => {
                if let Some(id) = m["id"].as_u64().and_then(|id| usize::try_from(id).ok()) {
                    self.use_crate(i, id);
                }
            }
            "ping" if !dead && self.t >= self.players[i].next_ping => {
                if !m["p"].as_array().is_some_and(|a| a.len() == 3 && a.iter().all(Value::is_number)) { return }
                let pos = v3(&m["p"]);
                if !pos.iter().all(|n| n.is_finite()) || len(sub(pos, self.players[i].p)) > 48.0 { return }
                self.players[i].next_ping = self.t + 1.0;
                let kind = match m["kind"].as_str().or_else(|| m["k"].as_str()) {
                    Some(k @ ("look" | "loot" | "danger" | "rally")) => k,
                    _ => "look",
                };
                let floor = self.room_at(pos).and_then(|id| self.lvl["rooms"][id]["l"].as_i64())
                    .unwrap_or(self.players[i].lvl);
                let mut ping = json!({"t":"ping","p":jp(pos),"by":self.players[i].name,
                    "k":kind,"kind":kind,"floor":floor,"depth":exploration::depth(pos)});
                let label = s("label", 24);
                if !label.trim().is_empty() { ping["label"] = json!(label.trim()); }
                let wire = ping.to_string();
                for (&other, tx) in &self.conns {
                    if other != conn { let _ = tx.try_send(wire.clone()); }
                }
            }
            "burn" if m["why"] == "fall" => {}
            "burn" if m["why"] == "void" => {
                // Older clients still report pits as lethal. Return them without healing or injury.
                if !dead && self.t >= self.players[i].hold {
                    let hp = self.players[i].hp;
                    self.spawn_at(i);
                    self.players[i].hp = hp;
                }
            }
            "burn" => { self.players[i].safe = 0.0; let a = std::mem::take(&mut self.players[i].armor); self.hurt(i, 9999.0, match m["why"].as_str() { Some("sea") => "drowned", Some("saw") | Some("wall") => "met the machinery", _ => "lava" }); if let Some(p) = self.players.get_mut(i) { p.armor = a } }
            "giveup" if !dead => { self.players[i].safe = 0.0; let a = std::mem::take(&mut self.players[i].armor); self.hurt(i, 9999.0, "gave up"); if let Some(p) = self.players.get_mut(i) { p.armor = a } }
            "again" if dead => { self.spawn_at(i) }
            "leave" => { self.players[i].on = false; self.gone(i) }
            "reload" if !dead => {
                self.finish_reload(i);
                let w = m["w"].as_u64().unwrap_or(self.players[i].w as u64) as usize;
                if w >= 3 || !self.players[i].guns[w] { return }
                let p = &mut self.players[i];
                if p.reload_end > self.t && p.reload_w == w { return }
                if p.mag[w] >= MAG_CAP[w] { return }
                if w > 0 && p.ammo[w] <= 0 { return }
                p.reload_w = w;
                p.reload_end = self.t + RELOAD_SEC[w];
            }
            "fire" if !dead => { self.finish_reload(i); let w = m["w"].as_u64().unwrap_or(9) as usize; if w > 3 || !self.players[i].guns[w] { return } if self.players[i].reload_end > self.t && self.players[i].reload_w == w { return } if w < 3 { if self.players[i].mag[w] <= 0 { return } self.players[i].mag[w] -= 1; self.save_dirty = true; } else { if self.players[i].ammo[3] <= 0 { return } self.players[i].ammo[3] -= 1; self.save_dirty = true; }
                self.players[i].safe = 0.0; let o = v3(&m["o"]); let ends: Vec<Value> = m["e"].as_array().into_iter().flatten().take(12).map(|e| jp(v3(e))).collect(); self.all(json!({"t":"fx","pid":pid,"w":w,"o":jp(o),"e":ends}));
                if w == 3 { let d = norm(v3(&m["d"])); self.shoot('r', add(o, d, 0.4), d, 26.0, pid, 0.0); return }
                let dmg = [13.0, 63.0, 11.0, 0.0][w]*(1.0+0.16*self.players[i].fine[w] as f32); let d = norm(v3(&m["d"]));
                if self.shoot_crate(i, o, d, m) { return }
                // one shot shares out no more than its own pellets, each at best a hit in the head
                let mut left = [1.81, 1.81, 1.81, 0.0][w]; for h in m["h"].as_array().into_iter().flatten().take(20) { let q = h[2].as_f64().unwrap_or(1.0).clamp(0.0, left); left -= q; let n = q as f32*dmg; let id = h[1].as_u64().unwrap_or(0); match h[0].as_str().unwrap_or("") { "m" => self.hit_mob(id as u32, n, d, pid), "b" => self.hit_boss(id as i64, n), "l" => self.vein(id as usize, n as i64), "p" if self.pvp => if let Some(j) = self.pi(id as u32) { let k = self.players[i].name.clone(); self.hurt(j, n, &format!("was shot by {k}")) }, _ => {} } } }
            // with an axe or bare hands. It has to be near, and a swing takes its time
            "melee" if !dead => { let axe = self.players[i].abil >> 4 & 1 == 1; if self.t < self.players[i].swing { return } self.players[i].swing = self.t+if axe { 0.55 } else { 0.38 }; self.players[i].safe = 0.0; let o = self.players[i].p; let d = norm(v3(&m["d"])); let n = if axe { 34.0 } else { 12.0 };
                for h in m["h"].as_array().into_iter().flatten().take(3) { let id = h[1].as_u64().unwrap_or(0); match h[0].as_str().unwrap_or("") {
                    "m" => if self.mobs.iter().any(|q| q.id == id as u32 && len(sub(q.p, o)) < 4.2) { self.hit_mob(id as u32, n, d, pid); if let Some(q) = self.mobs.iter_mut().find(|q| q.id == id as u32) { q.push = add(q.push, d, 5.0); q.cd = q.cd.max(0.45); } },
                    "b" => if self.bosses.iter().any(|q| q.id == id as i64 && len(sub(q.p, o)) < 4.5+2.0*q.scale) { self.hit_boss(id as i64, n) }, _ => {} } } }
            "cast" if !dead => { if self.players[i].abil >> 2 & 1 == 0 || self.t < self.players[i].cast { return } self.players[i].cast = self.t+2.2; self.players[i].safe = 0.0; let d = norm(v3(&m["d"])); let o = self.players[i].p; self.shoot('r', add([o[0], o[1]+1.45, o[2]], d, 0.6), d, 22.0, pid, 0.0); }
            "buy" if !dead => { let near = self.lvl["uses"].as_array().unwrap().iter().any(|u| u["kind"] == "shop" && len(sub(v3(&u["p"]), self.players[i].p)) < 6.0); if !near { return } let it = m["item"].as_u64().unwrap_or(99) as usize; let Some(&cost) = [60i64, 160, 320, 25, 15, 40, 90].get(it) else { return }; let p = &mut self.players[i]; if p.gold < cost || (it == 0 && p.guns[1] || it == 1 && p.guns[3] || it == 2) || (it == 4 && p.hp >= p.maxhp || it == 5 && p.armor >= 150.0 || it == 6 && p.maxhp >= 400.0) { self.to(conn, json!({"t":"no","pid":pid})); return } p.gold -= cost;
                match it { 0..=2 => { self.give(i, 'w', if it == 1 { 3 } else { it as i64+1 }); } 3 => { self.give(i, 'a', 1); } 4 => p.hp = p.maxhp, 5 => p.armor = (p.armor+50.0).min(150.0), _ => { p.maxhp = (p.maxhp+25.0).min(p.maxhp.max(400.0)); p.hp = p.maxhp } } self.save_dirty = true; self.to(conn, json!({"t":"bought","pid":pid})); }
            "use" if !dead => { let id = s("id", 64); let Some(u) = self.lvl["uses"].as_array().unwrap().iter().find(|u| u["id"] == id.as_str()).cloned() else { return }; let me = self.players[i].p; let n = self.players[i].name.clone();
                if u["kind"] == "door" {
                    // Measure to the door leaf, including its edges, from either side.
                    let Some(d) = self.lvl["doors"].as_array().into_iter().flatten().find(|d| d["id"] == id.as_str()) else { return };
                    let gap = |axis: &str, x: f32| (d[axis][0].as_f64().unwrap() as f32 - x).max(x - d[axis][1].as_f64().unwrap() as f32).max(0.0);
                    if gap("y", me[1]+1.0) > 2.0 || gap("x", me[0]).hypot(gap("z", me[2])) > 4.0 { return }
                } else if u["kind"] != "lift" && len(sub(v3(&u["p"]), me)) > 5.0 { return }
                match u["kind"].as_str().unwrap() {
                    "lamp" => { if self.doors.contains("puzzle") { return } for k in self.lvl["lamps"][&id].as_array().unwrap().clone() { let k = k.as_u64().unwrap() as usize; self.lamps[k] = !self.lamps[k]; } self.all(json!({"t":"clunk","p":u["p"]})); if self.lamps.iter().all(|x| *x) { self.doors.insert("puzzle".into()); self.say("Something heavy slides open"); } self.dirty = true; self.save_dirty = true; }
                    "lever" if !self.nightmare => self.all(json!({"t":"clunk","p":u["p"]})),
                    "lever" => if self.dark[0] { self.dark[0] = false; let z = self.zones[0]; self.mobs.retain(|m| !m.temp || m.p[1] <= z); self.hunt_cd = 40.0; self.all(json!({"t":"clunk","p":u["p"]})); self.say(&format!("{n} got the lights back on")); self.dirty = true; self.save_dirty = true; } else { self.dusk(0, v3(&u["p"]), &n, "pulled the wrong lever and the lights went out") },
                    "door" => { if self.doors.contains(&id) { let d = self.lvl["doors"].as_array().into_iter().flatten().find(|d| d["id"] == id.as_str()).cloned(); let inside = |p: V3| d.as_ref().is_some_and(|d| { let r = |k: &str, i: usize| d[k][i].as_f64().unwrap_or(0.0) as f32; p[0] > r("x", 0)-0.4 && p[0] < r("x", 1)+0.4 && p[2] > r("z", 0)-0.4 && p[2] < r("z", 1)+0.4 && p[1]+1.7 > r("y", 0) && p[1] < r("y", 1) }); if self.players.iter().any(|q| q.on && inside(q.p)) { return } self.doors.remove(&id); } else { self.doors.insert(id); } self.all(json!({"t":"creak","p":u["p"]})); self.dirty = true; self.save_dirty = true; }
                    "chest" => if self.doors.insert(id.clone()) { self.all(json!({"t":"chest","id":id,"p":u["p"]})); self.open_chest(i, &u); self.dirty = true; },
                    "idol" => if self.doors.insert(id) { let l = u["l"].as_u64().unwrap_or(1).clamp(1, 3) as usize; let p = v3(&u["p"]); for _ in 0..8 { self.drop_at('g', p, 10*l as i64) } for _ in 0..4 { self.drop_at('e', p, 2*l as i64) } self.dusk(l-1, p, &n, "took what was on the stand, and it had been holding something down"); },
                    "heart" => if self.doors.insert(id) { let p = v3(&u["p"]); self.give(i, 'k', 50); for _ in 0..12 { self.drop_at('e', p, 6) } self.dusk(2, p, &n, "took the heart of the place"); for l in 0..2 { self.dusk(l, p, "Far above", "a door fell shut") } },
                    "lift" => if let Some(l) = self.lifts.iter_mut().find(|l| l.id == id) { if l.dir == 0.0 { l.dir = if l.y == l.y0 { 1.0 } else { -1.0 }; let p = json!([(l.x[0]+l.x[1])/2.0, l.y, (l.z[0]+l.z[1])/2.0]); self.all(json!({"t":"clunk","p":p})); } },
                    "elev" => if self.elev == 0.0 && !self.won { self.elev = 15.0; self.dirty = true; self.say(&format!("{n} called the elevator. It leaves in 15 seconds, and it only goes once!")); },
                    _ => {} } }
            _ => {}
        }
    }
    fn reset(&mut self, seed: u64) {
        let mut next = Game::new(seed);
        next.conns = std::mem::take(&mut self.conns);
        next.lob = std::mem::take(&mut self.lob);
        next.pvp = self.pvp;
        next.set_nightmare(self.nightmare);
        next.turns = self.turns;
        next.turn = self.turn;
        next.next = next.next.max(self.next);
        next.players = std::mem::take(&mut self.players);
        for p in &mut next.players {
            // Keep the entire character, including offline party members.
            p.lvl = 1;
            p.dead = 0.0;
            p.swing = 0.0;
            p.cast = 0.0;
            p.reload_end = 0.0;
            p.seen = 0.0;
            p.flags = 0;
            p.flash = None;
            p.next_ping = 0.0;
            p.pitch = 0.0;
        }
        next.save_dirty = true;
        *self = next;
        self.all(json!({"t":"reset"}));
        for i in 0..self.players.len() {
            if self.players[i].on { self.spawn_at(i); }
        }
    }
    fn gone(&mut self, i: usize) { let (n, pid) = (self.players[i].name.clone(), self.players[i].pid); self.crumbs.remove(&pid); self.say(&format!("{n} left")); if self.turn == pid { self.pass_turn(pid) } self.save_dirty = true; self.dirty = true; }
}

/// read a saved world, or start one. A save from an older generator keeps its people and what they carry, but the dungeon is dug anew.
fn keep_layout(save: &std::path::Path, old: &[u8], generation: i64) -> std::io::Result<PathBuf> {
    keep_snapshot(save, old, |slot| format!("layout-{generation}-{slot}.backup"))
}

fn keep_snapshot(save: &std::path::Path, old: &[u8], name: impl Fn(u32) -> String) -> std::io::Result<PathBuf> {
    use std::io::{Error, ErrorKind, Write};
    for slot in 0..100 {
        let path = save.with_extension(name(slot));
        match std::fs::OpenOptions::new().create_new(true).write(true).open(&path) {
            Ok(mut file) => {
                file.write_all(old)?;
                file.sync_all()?;
                if std::fs::read(&path)? != old {
                    return Err(Error::new(ErrorKind::InvalidData, "save copy differs"));
                }
            }
            Err(e) if e.kind() == ErrorKind::AlreadyExists => {
                if !std::fs::symlink_metadata(&path)?.is_file() || std::fs::read(&path)? != old { continue; }
                std::fs::File::open(&path)?.sync_all()?;
            }
            Err(e) => return Err(e),
        }
        #[cfg(unix)]
        {
            let parent = path.parent().filter(|p| !p.as_os_str().is_empty())
                .unwrap_or_else(|| std::path::Path::new("."));
            std::fs::File::open(parent)?.sync_all()?;
        }
        if std::fs::read(save)? != old {
            return Err(Error::new(ErrorKind::InvalidData, "save changed during migration"));
        }
        return Ok(path);
    }
    Err(Error::new(ErrorKind::AlreadyExists, "no free rollback slot"))
}

fn revive(save: &std::path::Path, away: u64, seed: impl FnOnce(Option<u64>) -> u64) -> std::io::Result<Game> {
    let bytes = match std::fs::read(save) {
        Ok(b) => b,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Game::new(seed(None))),
        Err(e) => return Err(e),
    };
    let v: Value = serde_json::from_slice(&bytes)?;
    // Hall::make writes exactly this sentinel, before the first player arrives.
    if v == json!({"gen":0}) {
        let mut game = Game::new(seed(None));
        game.save_dirty = true;
        return Ok(game);
    }
    let invalid = || std::io::Error::new(std::io::ErrorKind::InvalidData, "unsupported dungeon save");
    let generation = v["gen"].as_i64().filter(|n| (1..=GEN).contains(n)).ok_or_else(invalid)?;
    let saved_seed = v["seed"].as_str().and_then(|s| s.parse::<u64>().ok()
        .filter(|n| n.to_string() == s)).ok_or_else(invalid)?;
    if !v["players"].as_array().is_some_and(|players| players.iter().all(Value::is_object)) {
        return Err(invalid());
    }
    // back after a while: it was a dream, so it is another dungeon. What people carry they keep
    let long = std::fs::metadata(save).and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok()).is_some_and(|t| t.as_secs() > away);
    if generation == GEN && !long {
        let mut game = Game::new(saved_seed);
        game.load(&v);
        println!("continuing the saved dungeon ({})", save.display());
        return Ok(game);
    }
    if generation != GEN { keep_layout(save, &bytes, generation)?; }
    let mut g = Game::new(seed(Some(saved_seed)));
    g.load(&json!({"mobs":g.save()["mobs"],"players":v["players"],"pvp":v["pvp"],"nightmare":v["nightmare"],"turns":v["turns"]})); g.save_dirty = true; Ok(g)
}
// The periodic writer and final flush share this lock for one room only.
// Take it before snapshotting so an older rename cannot win after shutdown.
type SaveFile = Arc<Mutex<PathBuf>>;

async fn periodic_save(game: &App, file: &SaveFile) {
    // At most one outstanding save per room. Avoid blocking network workers
    // on fsync, including the last periodic save before an idle eviction.
    if !hold(game).save_dirty { return; }
    let (g, path) = (game.clone(), file.clone());
    match tokio::task::spawn_blocking(move || save_room(&g, &path, false)).await {
        Ok(Ok(())) => {}
        Ok(Err(e)) => eprintln!("Dungeon save failed, retrying: {e}"),
        Err(e) => {
            hold(game).save_dirty = true;
            eprintln!("Dungeon save task failed, retrying: {e}");
        }
    }
}

fn save_room(game: &App, file: &SaveFile, final_flush: bool) -> std::io::Result<()> {
    use std::io::Write;
    let path = file.lock().unwrap_or_else(|e| e.into_inner());
    let sv = path.as_path();
    let snapshot = {
        let mut g = hold(game);
        if (!final_flush && g.stopping) || !g.save_dirty { return Ok(()); }
        let snapshot = g.save();
        g.save_dirty = false;
        snapshot
    };
    let result = (|| -> std::io::Result<()> {
        match std::fs::read(sv) {
            Ok(bytes) => {
                let prior: Value = serde_json::from_slice(&bytes)?;
                if prior["seed"].is_string() && prior["seed"] != snapshot["seed"] {
                    if prior["gen"] == GEN {
                        let seed = prior["seed"].as_str().and_then(|v| v.parse::<u64>().ok())
                            .ok_or_else(|| std::io::Error::other("invalid previous seed"))?;
                        keep_snapshot(sv, &bytes, |slot| if slot == 0 {
                            format!("before-reset-{seed}.json")
                        } else {
                            format!("before-reset-{seed}-{slot}.json")
                        })?;
                    } else {
                        keep_layout(sv, &bytes, prior["gen"].as_i64().unwrap_or(0))?;
                    }
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(e),
        }
        let tmp = sv.with_extension("tmp");
        let mut out = std::fs::File::create(&tmp)?;
        out.write_all(&serde_json::to_vec(&snapshot)?)?;
        out.sync_all()?;
        drop(out);
        std::fs::rename(tmp, sv)?;
        #[cfg(unix)]
        {
            let parent = sv.parent().filter(|p| !p.as_os_str().is_empty())
                .unwrap_or_else(|| std::path::Path::new("."));
            std::fs::File::open(parent)?.sync_all()?;
        }
        Ok(())
    })();
    if result.is_err() { hold(game).save_dirty = true; }
    result
}

fn flush_rooms(rooms: &[(App, SaveFile)]) -> usize {
    for (game, _) in rooms {
        let mut state = hold(game);
        if !state.stopping {
            state.stopping = true;
            state.save_dirty = true;
        }
    }
    let mut failures = 0;
    for (game, file) in rooms {
        if let Err(e) = save_room(game, file, true) {
            failures += 1;
            eprintln!("Final dungeon save failed: {e}");
        }
    }
    failures
}

async fn stop_signal() {
    #[cfg(unix)]
    {
        use tokio::signal::unix::{signal, SignalKind};
        let mut term = signal(SignalKind::terminate()).expect("listen for SIGTERM");
        tokio::select! {
            _ = term.recv() => (),
            result = tokio::signal::ctrl_c() => result.expect("listen for Ctrl+C"),
        }
    }
    #[cfg(not(unix))]
    tokio::signal::ctrl_c().await.expect("listen for Ctrl+C");
}

fn hold(g: &App) -> std::sync::MutexGuard<'_, Game> { g.lock().unwrap_or_else(|e| e.into_inner()) }
/// one step of the world, and what everybody sees of it
fn beat(g: &App) { let mut g = hold(g); if g.stopping { return; } g.tick(0.05); if !g.conns.is_empty() { let ids: Vec<u64> = g.conns.keys().copied().collect(); for c in ids { let s = g.snap(c); g.to(c, s) } } }

type App = Arc<Mutex<Game>>;
const HOT_LIMIT: usize = 256;
type HotBlocks = std::collections::VecDeque<((i32, i32, i32), Arc<Vec<u8>>)>;
/// finished blocks of the current dungeon. Whatever a player is waiting for is built first, the rest in the background.
struct Shop { at: Mutex<HashMap<(i32, i32, i32), (u64, usize)>>, seed: String, world: bake::World, list: Vec<(i32, i32, i32)>, list_set: HashSet<(i32, i32, i32)>, hot: Mutex<HotBlocks>, sides: Vec<u8>, done: Mutex<HashMap<(i32, i32, i32), Arc<Vec<u8>>>>, busy: Mutex<HashSet<(i32, i32, i32)>>, file: PathBuf, disk: Option<std::fs::File>, end: Mutex<u64>, stop: std::sync::atomic::AtomicBool }
impl Shop {
    fn open(w: &Value, dir: &std::path::Path) -> Arc<Shop> { let file = dir.join(format!("rooms-{}.v{GEN}", w["seed"].as_str().unwrap_or(""))); let t = std::time::Instant::now(); let world = bake::World::new(w); let list = bake::blocks(&world); let (kept, ks, end) = Shop::index(&file, list.len()).unwrap_or_default(); let full = kept.len() == list.len(); let n = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(2); let step = list.len()/n+1; let sides = if !ks.is_empty() { ks } else { std::thread::scope(|s| { let hs: Vec<_> = list.chunks(step).map(|c| { let w = &world; s.spawn(move || { let mut e = bake::Eye::new(w); c.iter().map(|b| e.sides(b.0, b.1, b.2)).collect::<Vec<_>>() }) }).collect(); hs.into_iter().flat_map(|h| h.join().unwrap()).collect() }) }; println!("{} blocks mapped in {:?}", list.len(), t.elapsed()); 
        /* every room goes to disk as soon as it is lit, so a dungeon never has to fit in memory and a restart goes on where it was. Without a file it all stays in memory */
        let (disk, end) = if std::env::var_os("DUNGEON_NO_CACHE").is_some() { (None, 0) } else { match Shop::shelf(&file, &sides, end) { Ok((f, e)) => (Some(f), e), Err(e) => { eprintln!("the lit rooms stay in memory: {e}"); (None, 0) } } };
        if !coded() { if let Ok(d) = std::fs::read_dir(dir) { for e in d.flatten() { let n = e.file_name().to_string_lossy().to_string(); if n.starts_with("rooms-") && n.contains(".v") && e.path().file_name() != file.file_name() { let _ = std::fs::remove_file(e.path()); } } } }
        let s = Arc::new(Shop { seed: w["seed"].as_str().unwrap_or("").into(), world, list_set: list.iter().copied().collect(), list, hot: Default::default(), sides, at: Mutex::new(if disk.is_some() { kept } else { HashMap::new() }), done: Default::default(), busy: Default::default(), disk, end: Mutex::new(end), file, stop: Default::default() });
        if full { println!("every room was already lit"); return s }
        // near the start of each level first, one quiet thread less than the machine has
        let mut order: Vec<_> = s.list.clone(); let sp: Vec<V3> = w["spawns"].as_array().unwrap().iter().map(|p| v3(&p["p"])).collect(); order.sort_by_key(|b| sp.iter().enumerate().map(|(i, p)| (len(sub([b.0 as f32*12.0+6.0, b.1 as f32*12.0+4.0, b.2 as f32*12.0+6.0], *p)) as i32)+i as i32*25).min().unwrap()); let q = Arc::new(Mutex::new(order.into_iter())); let total = s.list.len(); for k in 0..(n/2).max(1) { let (s, q) = (s.clone(), q.clone()); std::thread::spawn(move || { let t = std::time::Instant::now(); let mut e = bake::Eye::new(&s.world); loop { if s.stop.load(std::sync::atomic::Ordering::Acquire) { return } let Some(b) = q.lock().unwrap_or_else(|e| e.into_inner()).next() else { println!("all rooms lit in {:?}", t.elapsed()); return }; let w = std::time::Instant::now(); s.make(&mut e, b); if k == 0 { let d = s.at.lock().unwrap_or_else(|e| e.into_inner()).len()+s.done.lock().unwrap_or_else(|e| e.into_inner()).len(); if d%200 < 2 { println!("{d} of {total} rooms lit") } } std::thread::sleep(w.elapsed()/4); } }); } s }
    /// where every lit room is in the file, without reading the rooms themselves
    fn index(file: &std::path::Path, want: usize) -> Option<(HashMap<(i32, i32, i32), (u64, usize)>, Vec<u8>, u64)> { use std::os::unix::fs::FileExt; let f = std::fs::File::open(file).ok()?; let size = f.metadata().ok()?.len(); let mut h = [0u8; 16]; f.read_exact_at(&mut h[..4], 0).ok()?; let i = |h: &[u8], o: usize| i32::from_le_bytes(h[o..o+4].try_into().unwrap()); if i(&h, 0) as usize != want { return None } let mut ks = vec![0; want]; f.read_exact_at(&mut ks, 4).ok()?; let (mut o, mut m) = (4+want as u64, HashMap::new()); while o+16 <= size { f.read_exact_at(&mut h, o).ok()?; let l = i(&h, 12) as u64; if l == 0 || o+16+l > size { break } m.insert((i(&h, 0), i(&h, 4), i(&h, 8)), (o+16, l as usize)); o += 16+l; } Some((m, ks, o)) }
    /// the file the rooms are written to, open at its end. What a crash left half written is cut off
    fn shelf(file: &std::path::Path, sides: &[u8], end: u64) -> std::io::Result<(std::fs::File, u64)> { use std::os::unix::fs::FileExt; let f = std::fs::OpenOptions::new().read(true).write(true).create(true).truncate(false).open(file)?; f.set_len(end)?; if end > 0 { return Ok((f, end)) } let mut h = (sides.len() as i32).to_le_bytes().to_vec(); h.extend(sides); f.write_all_at(&h, 0)?; Ok((f, h.len() as u64)) }
    fn store(&self, b: (i32, i32, i32), v: &Arc<Vec<u8>>) { use std::os::unix::fs::FileExt; let z = { let mut e = flate2::write::ZlibEncoder::new(Vec::with_capacity(v.len()/2), flate2::Compression::fast()); match std::io::Write::write_all(&mut e, v).and_then(|_| e.finish()) { Ok(z) => z, Err(_) => vec![] } }; let mut end = self.end.lock().unwrap_or_else(|e| e.into_inner()); if self.stop.load(std::sync::atomic::Ordering::Acquire) { return }
        if let (Some(f), false) = (&self.disk, z.is_empty()) { let mut o = Vec::with_capacity(16+z.len()); for i in [b.0, b.1, b.2, z.len() as i32] { o.extend(i.to_le_bytes()) } o.extend(&z); if f.write_all_at(&o, *end).is_ok() { self.at.lock().unwrap_or_else(|e| e.into_inner()).insert(b, (*end+16, z.len())); *end += o.len() as u64; return } } drop(end); self.done.lock().unwrap_or_else(|e| e.into_inner()).insert(b, v.clone()); }
    // Most recent at the back. A single short queue keeps recency and data
    // under one lock, with no second index or accumulating access records.
    fn cached(hot: &mut HotBlocks, b: &(i32, i32, i32)) -> Option<Arc<Vec<u8>>> {
        let i = hot.iter().rposition(|(key, _)| key == b)?;
        let entry = hot.remove(i)?;
        let v = Arc::clone(&entry.1);
        hot.push_back(entry);
        Some(v)
    }
    fn have(&self, b: &(i32, i32, i32)) -> Option<Arc<Vec<u8>>> {
        if let Some(v) = self.done.lock().unwrap_or_else(|e| e.into_inner()).get(b) { return Some(v.clone()) }
        if let Some(v) = Self::cached(&mut self.hot.lock().unwrap_or_else(|e| e.into_inner()), b) { return Some(v) }
        let (o, l) = *self.at.lock().unwrap_or_else(|e| e.into_inner()).get(b)?;
        use std::os::unix::fs::FileExt;
        let mut v = vec![0; l]; self.disk.as_ref()?.read_exact_at(&mut v, o).ok()?;
        /* a room that was only half written fails its checksum, and is lit again */
        let mut r = vec![]; std::io::Read::read_to_end(&mut flate2::read::ZlibDecoder::new(&v[..]), &mut r).ok()?;
        let r = Arc::new(r);
        // Only disk-backed copies are evictable; done also holds rooms whose disk write failed.
        let mut hot = self.hot.lock().unwrap_or_else(|e| e.into_inner());
        // Another reader may have filled the same slot during pread/decompression.
        if let Some(v) = Self::cached(&mut hot, b) { return Some(v) }
        if hot.len() >= HOT_LIMIT { hot.pop_front(); }
        hot.push_back((*b, r.clone()));
        Some(r)
    }
    fn ready(&self) -> bool { self.at.lock().unwrap_or_else(|e| e.into_inner()).len()+self.done.lock().unwrap_or_else(|e| e.into_inner()).len() >= self.list.len() }
    fn make(&self, e: &mut bake::Eye, b: (i32, i32, i32)) -> Arc<Vec<u8>> {
        // whoever takes a room gives it back, also when the lighting of it fails, so that nobody waits for it for ever
        struct Mine<'a>(&'a Shop, (i32, i32, i32)); impl std::ops::Drop for Mine<'_> { fn drop(&mut self) { self.0.busy.lock().unwrap_or_else(|e| e.into_inner()).remove(&self.1); } }
        loop { if let Some(v) = self.have(&b) { return v } if self.busy.lock().unwrap_or_else(|e| e.into_inner()).insert(b) { break } std::thread::sleep(Duration::from_millis(3)); }
        let _mine = Mine(self, b); let v = Arc::new(e.block(b.0, b.1, b.2)); self.store(b, &v); v }
}
/// the lit rooms of every dungeon in use. Games with the same dungeon share them.
pub struct Shops { dir: PathBuf, open_gate: Mutex<()>, open: Mutex<HashMap<String, Arc<Shop>>>, pool: Mutex<Vec<u64>>, warm: Mutex<Vec<u64>>, warming: Mutex<Option<u64>>, dug: std::sync::atomic::AtomicBool, stopping: std::sync::atomic::AtomicBool }
const POOL: usize = 2; // whole dungeons ready to walk into, keeping peak RAM safely below cgroup limits
impl Shops {
    fn new(dir: PathBuf) -> Arc<Self> {
        Arc::new(Shops { dir, open_gate: Mutex::new(()), open: Default::default(), pool: Default::default(), warm: Default::default(), warming: Default::default(), dug: Default::default(), stopping: Default::default() })
    }
    fn stop(&self) {
        self.stopping.store(true, std::sync::atomic::Ordering::Release);
        for s in self.open.lock().unwrap_or_else(|e| e.into_inner()).values() {
            s.stop.store(true, std::sync::atomic::Ordering::Relaxed);
        }
    }
    /// Pre-warm 1-2 dungeon layouts immediately on startup so the first `/new` -> `/<code>/` after restart
    /// does not block on cold world generation, then finish lighting all kept dungeons into `pool`.
    /// Returns the ordered `kept` seed list synchronously so `WarmPool` shares the exact same `Gen::build`
    /// singleflight without duplicate world generation or premature light-bake CPU contention.
    pub(crate) fn spawn_prewarm(self: &Arc<Self>) -> Vec<u64> {
        let kept = self.kept();
        *self.warming.lock().unwrap_or_else(|e| e.into_inner()) = kept.first().copied();
        let sh = self.clone();
        let kept_bg = kept.clone();
        std::thread::spawn(move || {
            let mut warmed: Vec<Value> = Vec::new();
            for &s in kept_bg.iter().take(2) {
                if sh.stopping.load(std::sync::atomic::Ordering::Acquire) { return }
                *sh.warming.lock().unwrap_or_else(|e| e.into_inner()) = Some(s);
                let lvl = Gen::build(s);
                {
                    let mut w = sh.warm.lock().unwrap_or_else(|e| e.into_inner());
                    if !w.contains(&s) { w.push(s) }
                    while w.len() > POOL { w.remove(0); }
                }
                warmed.push(lvl);
            }
            *sh.warming.lock().unwrap_or_else(|e| e.into_inner()) = None;
            for lvl in warmed {
                if sh.stopping.load(std::sync::atomic::Ordering::Acquire) { return }
                sh.open_level(lvl);
            }
            for s in kept_bg {
                if sh.stopping.load(std::sync::atomic::Ordering::Acquire) { return }
                sh.light(s);
            }
        });
        kept
    }
    /// a dungeon that is ready and is not the one they had. Taking one starts the digging of a fresh one
    fn fresh(self: &Arc<Self>, was: Option<u64>) -> u64 {
        let n = || { use std::hash::{BuildHasher, Hasher}; std::collections::hash_map::RandomState::new().build_hasher().finish() };
        let pick = |src: &[u64]| -> Option<u64> {
            let l: Vec<u64> = src.iter().copied().filter(|s| Some(*s) != was).collect();
            if l.is_empty() { None } else { Some(l[(n() % l.len() as u64) as usize]) }
        };
        let s = {
            let p = self.pool.lock().unwrap_or_else(|e| e.into_inner());
            pick(&p)
        }.or_else(|| {
            let w = self.warm.lock().unwrap_or_else(|e| e.into_inner());
            pick(&w)
        }).or_else(|| {
            let cur = *self.warming.lock().unwrap_or_else(|e| e.into_inner());
            cur.filter(|s| Some(*s) != was)
        }).or_else(|| pick(&WALKED))
          .unwrap_or(WALKED[0]);
        if !self.stopping.load(std::sync::atomic::Ordering::Acquire) && !self.dug.swap(true, std::sync::atomic::Ordering::Relaxed) {
            let me = self.clone();
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_secs(120));
                if me.stopping.load(std::sync::atomic::Ordering::Acquire) { return }
                let s = gen::good_seed(n() & 0xFFFF_FFFF);
                me.light(s);
                std::thread::sleep(Duration::from_secs(1200));
                me.dug.store(false, std::sync::atomic::Ordering::Relaxed);
            });
        }
        s
    }
    /// the dungeons whose rooms are already lit on disk, and the walked ones to fill up. Lit rooms beyond that, or from an older digger, are thrown out
    fn kept(&self) -> Vec<u64> { let end = format!(".v{GEN}"); let mut l: Vec<(std::time::SystemTime, u64)> = vec![]; let files: Vec<PathBuf> = std::fs::read_dir(&self.dir).into_iter().flatten().flatten().map(|e| e.path()).filter(|p| p.file_name().is_some_and(|n| { let n = n.to_string_lossy(); n.starts_with("rooms-") && n.contains(".v") })).collect(); for p in &files { let n = p.file_name().unwrap().to_string_lossy().to_string(); if let Some(s) = n.strip_prefix("rooms-").and_then(|n| n.strip_suffix(&end)).and_then(|s| s.parse().ok()) { l.push((p.metadata().and_then(|m| m.modified()).unwrap_or(std::time::UNIX_EPOCH), s)) } } l.sort(); l.reverse(); let mut o: Vec<u64> = l.into_iter().map(|e| e.1).take(POOL).collect(); for s in WALKED { if o.len() < POOL && !o.contains(&s) { o.push(s) } } o.reverse(); for p in files { let n = p.file_name().unwrap().to_string_lossy().to_string(); if n.ends_with(&end) && !o.iter().any(|s| n == format!("rooms-{s}{end}")) { let _ = std::fs::remove_file(p); } } o }
    fn light(&self, s: u64) {
        if self.stopping.load(std::sync::atomic::Ordering::Acquire) { return }
        let lvl = Gen::build(s);
        {
            let mut w = self.warm.lock().unwrap_or_else(|e| e.into_inner());
            if !w.contains(&s) { w.push(s) }
            while w.len() > POOL { w.remove(0); }
        }
        let shop = self.open_level(lvl);
        while !shop.ready() {
            if self.stopping.load(std::sync::atomic::Ordering::Acquire)
                || shop.stop.load(std::sync::atomic::Ordering::Acquire) { return }
            std::thread::sleep(Duration::from_secs(1))
        }
        let mut pool = self.pool.lock().unwrap_or_else(|e| e.into_inner());
        if self.stopping.load(std::sync::atomic::Ordering::Acquire)
            || shop.stop.load(std::sync::atomic::Ordering::Acquire)
            || !self.cached(&shop.seed).is_some_and(|current| Arc::ptr_eq(&shop, &current)) { return }
        if !pool.contains(&s) { pool.push(s) }
        while pool.len() > POOL { pool.remove(0); }
    }

    fn cached(&self, seed: &str) -> Option<Arc<Shop>> {
        self.open.lock().unwrap_or_else(|e| e.into_inner()).get(seed).cloned()
    }

    fn open_level(&self, w: Value) -> Arc<Shop> {
        let seed = w["seed"].as_str().unwrap_or("").to_owned();
        self.open_seed(|| seed.clone(), || w)
    }

    // Only cold requests serialize. Recheck before copying the layout or allocating a world.
    fn open_seed(&self, current: impl Fn() -> String, level: impl FnOnce() -> Value) -> Arc<Shop> {
        if let Some(shop) = self.cached(&current()) { return shop }
        let _gate = self.open_gate.lock().unwrap_or_else(|e| e.into_inner());
        // The game can reset during a wait for another world to finish loading.
        let seed = current();
        if let Some(shop) = self.cached(&seed) { return shop }
        let w = level();
        // A game can switch levels between the fast lookup and the snapshot.
        // Reuse the new level's writer before evicting any resident world.
        let actual = w["seed"].as_str().unwrap_or("");
        if actual != seed.as_str() {
            if let Some(shop) = self.cached(actual) { return shop }
        }
        let victim = {
            let mut pool = self.pool.lock().unwrap_or_else(|e| e.into_inner());
            let mut open = self.open.lock().unwrap_or_else(|e| e.into_inner());
            let capacity = if coded() { POOL } else { 1 };
            if open.len() >= capacity {
                let key = pool.iter().map(u64::to_string).find(|k| open.contains_key(k))
                    .or_else(|| open.keys().next().cloned()).expect("nonempty shop cache");
                if let Ok(id) = key.parse::<u64>() { pool.retain(|n| *n != id); }
                open.remove(&key)
            } else { None }
        };
        if let Some(old) = victim {
            old.stop.store(true, std::sync::atomic::Ordering::Release);
            // Finish any ongoing shelf write. Late workers check stop under this same lock.
            let _end = old.end.lock().unwrap_or_else(|e| e.into_inner());
            // Only unlink the evicted derived shelf when it still names our open inode.
            use std::os::unix::fs::MetadataExt;
            if let (Some(owned), Ok(path)) = (
                old.disk.as_ref().and_then(|f| f.metadata().ok()), old.file.symlink_metadata()
            ) {
                if path.is_file() && (path.dev(), path.ino()) == (owned.dev(), owned.ino()) {
                    let _ = std::fs::remove_file(&old.file);
                }
            }
        }
        let shop = Shop::open(&w, &self.dir);
        let mut open = self.open.lock().unwrap_or_else(|e| e.into_inner());
        if self.stopping.load(std::sync::atomic::Ordering::Acquire) {
            shop.stop.store(true, std::sync::atomic::Ordering::Release);
        }
        open.insert(shop.seed.clone(), shop.clone());
        shop
    }
    fn get(&self, g: &App) -> Arc<Shop> {
        self.open_seed(|| hold(g).lvl["seed"].as_str().unwrap_or("").to_owned(), || hold(g).lvl.clone())
    }
    async fn get_async(self: &Arc<Self>, g: &App) -> Arc<Shop> {
        if let Some(shop) = self.cached(hold(g).lvl["seed"].as_str().unwrap_or("")) { return shop }
        let (me, game) = (self.clone(), g.clone());
        tokio::task::spawn_blocking(move || me.get(&game)).await.expect("open shop")
    }
}
/// the world a request is about, and the address its join code shows
#[derive(Clone)] pub struct Here { g: App, shops: Arc<Shops>, link: String, dead: Arc<std::sync::atomic::AtomicBool> }
async fn ws(up: WebSocketUpgrade, Extension(h): Extension<Here>) -> Response { up.max_message_size(reports::MOST + 64 * 1024).on_upgrade(move |s| conn(s, h)) }
fn bytes(v: Vec<u8>) -> Response { ([(header::CONTENT_TYPE, "application/octet-stream"), (header::CACHE_CONTROL, "private, no-store")], v).into_response() }
async fn static_cache(req: axum::extract::Request, next: axum::middleware::Next) -> Response {
    let path = req.uri().path();
    let library = !path.trim_start_matches('/').contains('/') && (path.starts_with("/three.") || path.starts_with("/creatures."));
    let asset = (path.starts_with("/mat/") || path.starts_with("/arms/")) && !path.ends_with(".js");
    let cache = (library || asset || path == "/join.jpg" || path.ends_with(".wasm")) && !path.ends_with(".html") && !path.ends_with(".json");
    let mut res = next.run(req).await;
    if cache && (res.status().is_success() || res.status() == StatusCode::NOT_MODIFIED) {
        res.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("public, max-age=86400"));
    }
    res
}
/// everything one world serves; which world is in the request (Here)
fn pages(root: PathBuf) -> Router {
    Router::new().route("/ws", get(ws)).route("/map.bin", get(|Extension(h): Extension<Here>| async move { let s = h.shops.get_async(&h.g).await; let mut o: Vec<u8> = vec![]; for (b, d) in s.list.iter().zip(&s.sides) { for v in [b.0, b.1, b.2] { o.extend((v as i16).to_le_bytes()) } o.push(*d); o.push(0) } bytes(o) }))
        .route("/bs/{ids}", get(|Extension(h): Extension<Here>, axum::extract::Path(ids): axum::extract::Path<String>| async move { let s = h.shops.get_async(&h.g).await; let want: Vec<(i32, i32, i32)> = ids.split(',').take(12).filter_map(|id| { let n: Vec<i32> = id.split('.').filter_map(|v| v.parse().ok()).collect(); if n.len() == 3 && s.list_set.contains(&(n[0], n[1], n[2])) { Some((n[0], n[1], n[2])) } else { None } }).collect(); if want.is_empty() { return StatusCode::NOT_FOUND.into_response() } let v = tokio::task::spawn_blocking(move || { let mut o: Vec<u8> = vec![]; let mut eye = bake::Eye::new(&s.world); for c in want { let v = s.make(&mut eye, c); for n in [c.0, c.1, c.2, v.len() as i32] { o.extend_from_slice(&n.to_le_bytes()) } o.extend_from_slice(&v); while o.len()%4 != 0 { o.push(0) } } o }).await.unwrap(); bytes(v) }))
        .route("/b/{id}", get(|Extension(h): Extension<Here>, axum::extract::Path(id): axum::extract::Path<String>| async move { let s = h.shops.get_async(&h.g).await; let n: Vec<i32> = id.split('.').filter_map(|v| v.parse().ok()).collect(); if n.len() != 3 || !s.list_set.contains(&(n[0], n[1], n[2])) { return StatusCode::NOT_FOUND.into_response() } let v = tokio::task::spawn_blocking(move || s.make(&mut bake::Eye::new(&s.world), (n[0], n[1], n[2]))).await.unwrap(); bytes(v.to_vec()) }))
        .route("/world.json", get(|Extension(h): Extension<Here>| async move { let w = hold(&h.g).lvl_json.clone(); ([(header::CONTENT_TYPE, "application/json")], (*w).clone()) })).route("/url", get(|Extension(h): Extension<Here>| async move { h.link }))
        .route("/qr.svg", get(|Extension(h): Extension<Here>| async move { let s = qrcode::QrCode::new(h.link.as_bytes()).unwrap().render::<qrcode::render::svg::Color>().min_dimensions(220, 220).build(); ([(header::CONTENT_TYPE, "image/svg+xml")], s) }))
        .route("/report", axum::routing::post(|Extension(h): Extension<Here>, b: axum::body::Bytes| async move { let g = h.g.clone(); let dir = h.shops.dir.join("reports"); match tokio::task::spawn_blocking(move || reports::store(&dir, &b, &g)).await.unwrap_or(Err(500)) { Ok(id) => (StatusCode::OK, id), Err(c) => (StatusCode::from_u16(c).unwrap(), String::new()) } }).layer(axum::extract::DefaultBodyLimit::max(reports::MOST)))
        .fallback_service(Router::new().fallback_service(tower_http::services::ServeDir::new(root)).layer(axum::middleware::from_fn(static_cache))).layer(tower_http::compression::CompressionLayer::new()).layer(tower_http::set_header::SetResponseHeaderLayer::if_not_present(header::CACHE_CONTROL, HeaderValue::from_static("no-cache")))
}
async fn conn(s: WebSocket, h: Here) {
    let g = h.g.clone();
    let (mut tx, mut rx) = s.split(); let (q, mut out) = mpsc::channel::<String>(256);
    if g.lock().unwrap_or_else(|e| e.into_inner()).conns.len() >= 120 { return }
    let q_rep = q.clone();
    let id = { let mut g = g.lock().unwrap_or_else(|e| e.into_inner()); if g.stopping { return; } let id = g.id() as u64+1_000_000; g.conns.insert(id, q); let w = g.world(); g.to(id, w); id };
    let w = tokio::spawn(async move { while let Some(m) = out.recv().await { if tx.send(Message::Text(m.into())).await.is_err() { break } } });
    let (mut left, mut at) = (400.0f32, std::time::Instant::now());
    while let Some(Ok(m)) = rx.next().await { if h.dead.load(std::sync::atomic::Ordering::Relaxed) { break } match m {
        Message::Text(t) if t.len() <= 16 * 1024 => if let Ok(v) = serde_json::from_str::<Value>(&t) { left = (left+at.elapsed().as_secs_f32()*200.0).min(400.0); at = std::time::Instant::now(); let cost = match v["t"].as_str() { Some("lobby") | Some("join") => 20.0, Some("i") => 1.0, _ => 4.0 }; if left < cost { continue } left -= cost;
            let g = g.clone(); if std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| g.lock().unwrap_or_else(|e| e.into_inner()).msg(id, &v))).is_err() { break } },
        Message::Binary(b) => {
            left = (left+at.elapsed().as_secs_f32()*200.0).min(400.0); at = std::time::Instant::now();
            let req_id = b.iter().position(|&c| c == b'\n').and_then(|n| serde_json::from_slice::<Value>(&b[..n]).ok()).and_then(|v| v["id"].as_str().map(String::from)).unwrap_or_default();
            if left < 40.0 {
                let _ = q_rep.try_send(json!({"t":"report_ack","id":req_id,"ok":false,"status":429}).to_string());
                continue;
            }
            left -= 40.0;
            if b.len() > reports::MOST {
                let _ = q_rep.try_send(json!({"t":"report_ack","id":req_id,"ok":false,"status":413}).to_string());
                continue;
            }
            let g = g.clone();
            let dir = h.shops.dir.join("reports");
            let q_ack = q_rep.clone();
            tokio::spawn(async move {
                let msg = match tokio::task::spawn_blocking(move || reports::store(&dir, &b, &g)).await.unwrap_or(Err(500)) {
                    Ok(saved) => json!({"t":"report_ack","id":saved,"ok":true,"status":200}),
                    Err(code) => json!({"t":"report_ack","id":req_id,"ok":false,"status":code}),
                };
                let _ = q_ack.try_send(msg.to_string());
            });
        }
        Message::Close(_) => break, _ => {} } }
    { let mut g = g.lock().unwrap_or_else(|e| e.into_inner()); g.conns.remove(&id); if g.stopping { w.abort(); return; } if g.lob.remove(&id).is_some() { let w = g.world(); g.all(w); } for i in 0..g.players.len() { if g.players[i].conn == id && g.players[i].on { g.players[i].on = false; g.gone(i) } } } w.abort();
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
    let dir = save.parent().filter(|p| !p.as_os_str().is_empty()).unwrap_or(std::path::Path::new(".")).to_path_buf(); let _ = gen::KEEP.set(dir.clone()); let shops = Shops::new(dir); let shops_stop = shops.clone();
    let mut u2 = format!("http://{}:{port}", lan()); let mut last = None; let mut hall = None;
    let app = if let Some(d) = std::env::var_os("DUNGEON_ROOMS") { u2 = std::env::var("DUNGEON_HOME").unwrap_or(format!("{u2}/")); let (router, rooms) = codes::hall(d.into(), u2.clone(), shops, root); hall = Some(rooms); router } else {
        let g: App = Arc::new(Mutex::new(revive(&save, u64::MAX, |_| a.get(4).and_then(|s| s.parse().ok()).unwrap_or_else(|| { println!("digging a new dungeon..."); gen::good_seed(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos() as u64 >> 8 & 0xFFFF_FFFF) })).expect("could not restore dungeon safely"))); shops.get(&g); let save = Arc::new(Mutex::new(save)); last = Some((g.clone(), save.clone())); let (l, sv) = (g.clone(), save.clone());
        let world = tokio::spawn(async move { let mut iv = tokio::time::interval(Duration::from_millis(50)); iv.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip); let mut n = 0u32; loop { iv.tick().await; beat(&l); n += 1; if n%60 == 0 { periodic_save(&l, &sv).await } } });
        tokio::spawn(async move { let _ = world.await; eprintln!("the world stopped"); std::process::exit(3) }); // the service manager starts it again from the save
        pages(root).layer(Extension(Here { g, shops, link: u2.clone(), dead: Default::default() })) };
    // behind a shared address: serve both under DUNGEON_PATH (e.g. /dungeon for play.ce-net.com)
    // AND at / directly so the exact same live instance serves `ce://dungeon` over ce-scale!
    let app = match std::env::var("DUNGEON_PATH") {
        Ok(p) if p.len() > 1 => Router::new().nest_service(&p, app.clone()).fallback_service(app),
        _ => app,
    };
    let lst = tokio::net::TcpListener::bind((std::env::var("DUNGEON_BIND").unwrap_or("0.0.0.0".into()).as_str(), port)).await.unwrap_or_else(|_| { println!("The dungeon is already open on this computer: http://localhost:{port}"); if a.len() < 2 { let _ = std::process::Command::new("open").arg(format!("http://localhost:{port}")).status(); } std::process::exit(1) });
    println!("\n  THE DUNGEON IS OPEN\n\n  TV / this computer:  http://localhost:{port}\n  Phones on the wifi:  {u2}\n");
    // on ce-net: say again every ten minutes that this node has the game, because records expire
    if let Ok(name) = std::env::var("DUNGEON_SERVICE") { std::thread::spawn(move || loop { let ok = std::process::Command::new("ce").args(["discover", "advertise", &name]).stdout(std::process::Stdio::null()).status().map(|s| s.success()).unwrap_or(false); println!("{name} {}", if ok { "announced on ce-net" } else { "could not be announced on ce-net" }); std::thread::sleep(Duration::from_secs(600)); }); }
    // started by double-click: show it on this screen and keep the computer awake while it runs
    if a.len() < 2 { let _ = std::process::Command::new("open").arg(format!("http://localhost:{port}")).spawn(); let _ = std::process::Command::new("caffeinate").args(["-dims", "-w", &std::process::id().to_string()]).spawn(); println!("  Keep this window open while you play. Closing it stops the game; your progress is saved.\n"); }
    let (result, flushed) = tokio::sync::oneshot::channel();
    let stopping = async move {
        stop_signal().await;
        tokio::task::spawn_blocking(move || {
            shops_stop.stop();
            let rooms = hall.map(|h| h.freeze()).unwrap_or_else(|| last.into_iter().collect());
            let mut failed = flush_rooms(&rooms);
            for delay in [100, 400] {
                if failed == 0 { break; }
                std::thread::sleep(Duration::from_millis(delay));
                failed = flush_rooms(&rooms);
            }
            eprintln!("Shutdown processed {} dungeon saves, {failed} failed", rooms.len());
            let _ = result.send(failed);
        }).await.expect("flush active dungeon rooms");
    };
    axum::serve(lst, app).with_graceful_shutdown(stopping).await.expect("serve dungeon");
    let failed = flushed.await.expect("missing shutdown result");
    if failed != 0 {
        eprintln!("{failed} dungeon saves failed during shutdown");
        std::process::exit(1);
    }
}

#[cfg(test)]
mod progression_tests {
    use super::*;

    #[test]
    fn concurrent_shop_requests_build_one_world_and_hits_skip_the_gate() {
        use std::sync::{Barrier, atomic::{AtomicUsize, Ordering}};
        let dir = std::env::temp_dir().join(format!("dungeon-cold-{}", std::process::id()));
        std::fs::create_dir(&dir).unwrap();
        let shops = Shops::new(dir.clone());
        let builds = AtomicUsize::new(0);
        let start = Barrier::new(8);
        let opened = std::thread::scope(|scope| {
            let handles: Vec<_> = (0..8).map(|_| scope.spawn(|| {
                start.wait();
                shops.open_seed(|| "42".to_owned(), || {
                    builds.fetch_add(1, Ordering::SeqCst);
                    json!({"seed":"42","rooms":[],"cuts":[],"solids":[],"decor":[],
                        "slides":[],"panels":[],"points":[],"mass":[],"spawns":[]})
                })
            })).collect();
            handles.into_iter().map(|h| h.join().unwrap()).collect::<Vec<_>>()
        });
        assert_eq!(builds.load(Ordering::SeqCst), 1);
        assert!(opened.iter().all(|s| Arc::ptr_eq(s, &opened[0])));
        let reads = std::cell::Cell::new(0);
        let hit_after_reset = shops.open_seed(|| {
            reads.set(reads.get() + 1);
            if reads.get() == 1 { "41".to_owned() } else { "42".to_owned() }
        }, || panic!("existing world should not be cloned"));
        assert!(Arc::ptr_eq(&hit_after_reset, &opened[0]));
        let switched = shops.open_seed(|| "41".to_owned(), || json!({"seed":"42"}));
        assert!(Arc::ptr_eq(&switched, &opened[0]));
        let (tx, rx) = std::sync::mpsc::channel();
        let other = shops.clone();
        let gate = shops.open_gate.lock().unwrap();
        let reader = std::thread::spawn(move || {
            let _ = tx.send(other.open_seed(|| "42".to_owned(), || panic!("cache miss")));
        });
        let hit = rx.recv_timeout(Duration::from_secs(3));
        drop(gate);
        reader.join().unwrap();
        assert!(Arc::ptr_eq(&hit.expect("cached read waited for a cold bake"), &opened[0]));
        let file = opened[0].file.clone();
        drop(opened);
        drop(shops);
        if file.exists() { std::fs::remove_file(file).unwrap(); }
        std::fs::remove_dir(dir).unwrap();
    }

    #[test]
    fn shop_hot_is_bounded_and_evicted_blocks_reload_from_disk() {
        // Exercise the real compressed store/pread path without starting bake workers
        // or depending on DUNGEON_NO_CACHE and the user's room cache.
        let file = std::env::temp_dir().join(format!("dungeon-hot-{}", std::process::id()));
        let disk = std::fs::OpenOptions::new().read(true).write(true).create_new(true)
            .open(&file).unwrap();
        std::fs::remove_file(&file).unwrap(); // private anonymous file until the handle drops
        let list: Vec<_> = (0..(HOT_LIMIT as i32 + 64)).map(|x| (x, 0, 0)).collect();
        let shop = Shop {
            seed: "test".into(), file, disk: Some(disk), end: Mutex::new(0),
            world: bake::World::new(&json!({"rooms":[],"cuts":[],"solids":[],"decor":[],
                "slides":[],"panels":[],"points":[],"mass":[]})),
            list_set: list.iter().copied().collect(), list, sides: vec![],
            at: Default::default(), hot: Default::default(), done: Default::default(),
            busy: Default::default(), stop: Default::default(),
        };
        for &b in &shop.list {
            shop.store(b, &Arc::new(vec![b.0 as u8; 128]));
        }
        assert!(shop.ready());
        assert!(shop.done.lock().unwrap().is_empty());
        let recent = shop.have(&shop.list[0]).unwrap();
        let cold = shop.have(&shop.list[1]).unwrap();
        for b in &shop.list[2..] {
            assert_eq!(shop.have(b).unwrap().as_slice(), &[b.0 as u8; 128]);
            assert!(Arc::ptr_eq(&recent, &shop.have(&shop.list[0]).unwrap()));
            assert!(shop.hot.lock().unwrap().len() <= HOT_LIMIT);
        }
        let reloaded = shop.have(&shop.list[1]).unwrap();
        assert!(!Arc::ptr_eq(&cold, &reloaded));
        assert_eq!(cold, reloaded);
        assert_eq!(shop.hot.lock().unwrap().len(), HOT_LIMIT);
    }

    #[tokio::test]
    async fn shutdown_flushes_each_room_and_retries_only_failed_saves() {
        let root = std::env::temp_dir().join(format!("dungeon-stop-{}-{}", std::process::id(),
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()));
        std::fs::create_dir(&root).unwrap();
        let make = |name: &str, gold: i64| {
            let mut g = Game::new(4);
            let mut p = g.fresh(1, "n:test", "Test", "#fff");
            p.gold = gold;
            g.players.push(p);
            g.save_dirty = false;
            (Arc::new(Mutex::new(g)), Arc::new(Mutex::new(root.join(name))))
        };
        let rooms = [make("123457.json", 91), make("123458.json", 72)];
        let path = root.join("123457.json");
        let other = root.join("123458.json");
        let read = |file: &PathBuf| serde_json::from_slice::<Value>(&std::fs::read(file).unwrap()).unwrap();
        hold(&rooms[1].0).save_dirty = true;
        periodic_save(&rooms[1].0, &rooms[1].1).await;
        assert_eq!(read(&other)["players"][0]["gold"], 72);
        assert!(!hold(&rooms[1].0).save_dirty);
        // Final flush still captures changes between the last tick and SIGTERM.
        hold(&rooms[1].0).players[0].gold = 73;
        let old = json!({"gen":GEN,"seed":"3","players":[]}).to_string();
        std::fs::write(&path, &old).unwrap();
        let retained = path.with_extension("before-reset-3.json");
        std::fs::write(&retained, b"earlier").unwrap();
        // Force a write failure even for a privileged test runner.
        std::fs::create_dir(path.with_extension("tmp")).unwrap();
        assert_eq!(flush_rooms(&rooms), 1);
        assert!(hold(&rooms[0].0).save_dirty);
        assert_eq!(std::fs::read_to_string(&path).unwrap(), old);
        assert_eq!(std::fs::read(&retained).unwrap(), b"earlier");
        assert_eq!(std::fs::read_to_string(path.with_extension("before-reset-3-1.json")).unwrap(), old);
        assert_eq!(read(&other)["players"][0]["gold"], 73);
        assert!(!hold(&rooms[1].0).save_dirty);
        std::fs::remove_dir(path.with_extension("tmp")).unwrap();
        assert_eq!(flush_rooms(&rooms), 0);
        assert_eq!(read(&path)["players"][0]["gold"], 91);
        let before = hold(&rooms[0].0).save();
        beat(&rooms[0].0);
        hold(&rooms[0].0).msg(1, &json!({"t":"opt","nightmare":true}));
        assert_eq!(hold(&rooms[0].0).save(), before);
        assert!(!hold(&rooms[0].0).save_dirty);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn relay_ping_only_from_owner_to_peers_and_limit_repeats() {
        let mut game = Game::new(4);
        let player = game.fresh(1, "n:zo", "Zo", "#0066ff");
        let ping = json!({"t":"ping", "pid":player.pid, "by":"spoof", "p":jp(player.p)});
        game.players.push(player);
        let (sender, mut own) = mpsc::channel(4);
        let (peer, mut other) = mpsc::channel(4);
        game.conns.insert(1, sender);
        game.conns.insert(2, peer);
        game.msg(2, &ping);
        assert!(other.try_recv().is_err());
        game.msg(1, &ping);
        game.msg(1, &ping);
        let received: Value = serde_json::from_str(&other.try_recv().unwrap()).unwrap();
        assert_eq!(received["by"], "Zo");
        assert!(own.try_recv().is_err() && other.try_recv().is_err());
    }

    #[test]
    fn migrate_v15_keeps_gear_modes_and_exact_previous_save() {
        let root = std::env::temp_dir().join(format!("dungeon-{}-{}", std::process::id(),
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()));
        std::fs::create_dir(&root).unwrap();
        let path = root.join("123456.json");
        for invalid in [json!({}), json!({"gen":-1}), json!({"gen":"16"}), json!({"gen":0,"seed":"3"}),
            json!({"gen":GEN+1,"seed":"3","players":[]}), json!({"gen":GEN,"players":[]}),
            json!({"gen":GEN,"seed":"-1","players":[]}), json!({"gen":GEN,"seed":3,"players":[]}),
            json!({"gen":GEN,"seed":"18446744073709551616","players":[]}),
            json!({"gen":GEN,"seed":"3","players":false})] {
            let original = invalid.to_string();
            std::fs::write(&path, &original).unwrap();
            assert!(revive(&path, u64::MAX, |_| panic!("unexpected regeneration")).is_err());
            assert_eq!(std::fs::read_to_string(&path).unwrap(), original);
        }
        let old = json!({"gen":15,"seed":"3","taken":[999],"doors":["obsolete"],"won":true,
            "turns":true,"pvp":true,"nightmare":true,"players":[{"key":"n:zo","name":"Zo",
            "lvl":2,"unlocked":4,"gold":19,"abil":7,"ammo":[1,2,3,4],"guns":[true,false,true,false],
            "fine":[0,1,2,3],"armor":12.0,"maxhp":135.0}]}).to_string();
        std::fs::write(&path, old.as_bytes()).unwrap();
        let held = path.with_extension("layout-15-0.backup");
        std::fs::write(&held, b"earlier").unwrap();
        let migrated = revive(&path, u64::MAX, |_| 4).unwrap().save();
        let p = &migrated["players"][0];
        let source: Value = serde_json::from_str(&old).unwrap();
        for field in ["key","name","lvl","unlocked","gold","abil","ammo","guns","fine","armor","maxhp"] {
            assert_eq!(p[field], source["players"][0][field]);
        }
        assert_eq!(migrated["gen"], GEN);
        for key in ["pvp","turns","nightmare"] { assert_eq!(migrated[key], true); }
        assert_eq!(migrated["won"], false);
        assert_ne!(migrated["taken"], source["taken"]);
        assert_ne!(migrated["doors"], source["doors"]);
        let backup = path.with_extension("layout-15-1.backup");
        assert_eq!(std::fs::read(&backup).unwrap(), old.as_bytes());
        assert_eq!(std::fs::read(&held).unwrap(), b"earlier");
        assert_eq!(keep_layout(&path, old.as_bytes(), 15).unwrap(), backup);
        std::fs::write(&path, migrated.to_string()).unwrap();
        std::fs::copy(&backup, &path).unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), old.as_bytes());
        let v16 = old.replacen("\"gen\":15", "\"gen\":16", 1);
        std::fs::write(&path, v16.as_bytes()).unwrap();
        let upgraded = revive(&path, u64::MAX, |_| 4).unwrap().save();
        assert_eq!(upgraded["gen"], GEN);
        assert_eq!(upgraded["players"], migrated["players"]);
        assert_eq!(std::fs::read(path.with_extension("layout-16-0.backup")).unwrap(), v16.as_bytes());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn dream_pauses_monsters_preserves_boss_and_ignores_falls() {
        let mut game = Game::new(4);
        let player = game.fresh(1, "n:zo", "Zo", "#0066ff");
        let pid = player.pid;
        game.players.push(player);
        let mode = |enabled: bool| json!({"t":"opt","nightmare":enabled});
        assert!(!game.nightmare && game.mobs.is_empty());
        game.msg(2, &mode(true));
        assert!(!game.nightmare);
        game.msg(1, &mode(true));
        assert!(game.nightmare);
        game.dark[0] = true;
        game.mob('c', [0.0; 3], true);
        game.shoot('s', [0.0; 3], [0.0; 3], 1.0, 0, 1.0);
        let roster = game.save()["mobs"].clone();
        game.msg(1, &mode(false));
        assert!(game.mobs.is_empty() && game.shots.is_empty());
        assert_eq!(game.world()["dark"], json!([false, false, false]));
        assert!(!game.night());
        assert_eq!(game.snap(1)["mo"], json!([]));
        assert_eq!(game.save()["mobs"], roster);
        let id = game.bosses[0].id;
        game.hit_boss(id, 1_000_000.0);
        assert!(game.doors.contains(&format!("boss{id}")));
        let hp = game.players[0].hp;
        game.msg(1, &json!({"t":"burn","pid":pid,"why":"fall"}));
        assert_eq!((game.players[0].hp, game.players[0].deaths), (hp, 0));
        let mut legacy = game.save();
        legacy.as_object_mut().unwrap().remove("nightmare");
        game.load(&legacy);
        assert!(game.mobs.is_empty() && !game.nightmare);
        game.set_nightmare(true);
        assert!(game.night());
        assert_eq!(game.save()["mobs"], roster);
        let saved = game.save();
        game.load(&saved);
        assert!(game.nightmare && game.night());
        assert_eq!(game.mobs.len(), roster.as_array().unwrap().len());
    }

    #[test]
    fn death_replay_and_new_round_preserve_each_character() {
        let mut game = Game::new(4);
        let mut player = game.fresh(1, "n:ada", "Ada", "#000000");
        let pid = player.pid;
        player.gold = 83;
        player.total = 213;
        player.abil = 31;
        player.maxhp = 140.0;
        player.armor = 26.0;
        player.guns = [true; 4];
        player.fine = [1, 2, 3, 4];
        player.ammo = [0, 3, 67, 1];
        player.lvl = 4;
        player.unlocked = 4;
        game.players.push(player);
        let mut friend = game.fresh(2, "n:bo", "Bo", "#ffffff");
        friend.on = false;
        friend.gold = 12;
        game.players.push(friend);
        game.msg(1, &json!({"t":"giveup","pid":pid}));
        assert_eq!(game.players[0].deaths, 1);
        game.msg(1, &json!({"t":"again","pid":pid}));
        assert_eq!(game.players[0].hp, 140.0);
        let join = |lvl: i64| json!({"t":"join","name":"Ada","key":"n:ada","lvl":lvl});
        game.msg(1, &join(1));
        assert_eq!(game.players[0].lvl, 1);
        assert_eq!(game.world()["ro"][0][2], 4);
        game.reset(5);
        let saved = game.save();
        assert_eq!(saved["players"][1]["gold"], 12);
        assert!(game.save_dirty);
        drop(game);
        let mut next = Game::new(5);
        next.load(&saved);
        next.msg(1, &join(4));
        let p = &next.players[0];
        assert_eq!((p.gold, p.total, p.lvl, p.abil), (83, 213, 4, 31));
        assert_eq!((p.maxhp, p.armor), (140.0, 26.0));
        assert_eq!(p.guns, [true; 4]);
        assert_eq!(p.ammo, [0, 3, 67, 1]);
        assert_eq!(p.fine, [1, 2, 3, 4]);
        assert_eq!(next.players[1].gold, 12);
    }

    #[test]
    fn openable_doors_default_open_and_magazine_reload_works() {
        let mut game = Game::new(4);
        // Every regular openable door (kind == "door") starts OPEN; puzzle/boss gates stay closed.
        let openable: Vec<String> = game.lvl["uses"].as_array().unwrap().iter()
            .filter(|u| u["kind"] == "door")
            .filter_map(|u| u["id"].as_str().map(String::from))
            .collect();
        assert!(!openable.is_empty());
        for id in &openable {
            assert!(game.doors.contains(id), "openable door {id} should start open");
        }
        for locked in ["puzzle", "boss1", "boss2", "boss3"] {
            assert!(!game.doors.contains(locked), "locked gate {locked} must start closed");
        }
        // Magazine & reload verification
        let player = game.fresh(1, "n:mag", "Mag", "#ffffff");
        let pid = player.pid;
        game.players.push(player);
        game.give(0, 'w', 0);
        game.give(0, 'w', 1);
        assert_eq!(game.players[0].mag[0], MAG_CAP[0]);
        assert_eq!(game.players[0].mag[1], MAG_CAP[1]);
        let rifle_res = game.players[0].ammo[1];
        // Fire 12 pistol rounds -> empties mag, 13th shot blocked until reload finishes
        for _ in 0..MAG_CAP[0] {
            game.msg(1, &json!({"t":"fire","pid":pid,"w":0,"o":[0,0,0],"d":[0,0,1],"e":[],"h":[]}));
        }
        assert_eq!(game.players[0].mag[0], 0);
        game.msg(1, &json!({"t":"reload","pid":pid,"w":0}));
        assert!(game.players[0].reload_end > game.t);
        game.t += RELOAD_SEC[0] + 0.05;
        game.finish_reload(0);
        assert_eq!(game.players[0].mag[0], MAG_CAP[0]);
        // Fire 3 rifle rounds -> reload draws exactly 3 from reserve
        for _ in 0..3 {
            game.msg(1, &json!({"t":"fire","pid":pid,"w":1,"o":[0,0,0],"d":[0,0,1],"e":[],"h":[]}));
        }
        assert_eq!(game.players[0].mag[1], MAG_CAP[1] - 3);
        game.msg(1, &json!({"t":"reload","pid":pid,"w":1}));
        // Firing during active reload is rejected
        game.msg(1, &json!({"t":"fire","pid":pid,"w":1,"o":[0,0,0],"d":[0,0,1],"e":[],"h":[]}));
        assert_eq!(game.players[0].mag[1], MAG_CAP[1] - 3);
        game.t += RELOAD_SEC[1] + 0.05;
        game.finish_reload(0);
        assert_eq!(game.players[0].mag[1], MAG_CAP[1]);
        assert_eq!(game.players[0].ammo[1], rifle_res - 3);
    }

    #[test]
    fn procedural_vertical_connectors_generate_stairs_ramps_and_ladders() {
        let lvl = Gen::build(4);
        let stairs = lvl["rooms"].as_array().unwrap().iter().filter(|r| r["th"] == "stair").count();
        let climbs = lvl["climb"].as_array().unwrap().len();
        let ramps = lvl["mass"].as_array().unwrap().iter().filter(|m| m["k"] == 5).count();
        assert!(stairs > 0 && climbs > 0 && ramps > 0, "seed 4 expected procedural stair towers, ladders & ramps (stairs={stairs}, climbs={climbs}, ramps={ramps})");
    }

    #[test]
    #[ignore = "full 6-seed 3D voxel flood-fill walkability check; run with --release -- --ignored"]
    fn procedural_vertical_connectors_walkable_across_ci_seeds() {
        for seed in [2u64, 3, 4, 5, 7, 11] {
            let lvl = Gen::build(seed);
            let stairs = lvl["rooms"].as_array().unwrap().iter().filter(|r| r["th"] == "stair").count();
            let climbs = lvl["climb"].as_array().unwrap().len();
            assert!(stairs > 0 && climbs > 0, "seed {seed} expected stair connectors & ladders (stairs={stairs}, climbs={climbs})");
            assert!(Grid::new(lvl).walkable(), "seed {seed} must remain walkable");
        }
    }

    #[test]
    fn shops_fresh_prefers_pool_then_warm_then_warming_and_avoids_previous_seed() {
        let shops = Shops::new(std::env::temp_dir());
        shops.dug.store(true, std::sync::atomic::Ordering::Relaxed);
        // 1. When pool and warm are empty, picks actively warming seed (unless equal to `was`).
        *shops.warming.lock().unwrap() = Some(11);
        assert_eq!(shops.fresh(None), 11);
        assert_ne!(shops.fresh(Some(11)), 11);
        // 2. When warm has seeds, prefers warm over warming and avoids `was`.
        *shops.warm.lock().unwrap() = vec![4, 2];
        assert_eq!(shops.fresh(Some(4)), 2);
        assert_eq!(shops.fresh(Some(2)), 4);
        // 3. When pool has seeds, prefers pool over warm and avoids `was`.
        *shops.pool.lock().unwrap() = vec![5];
        assert_eq!(shops.fresh(None), 5);
        assert!(matches!(shops.fresh(Some(5)), 4 | 2));
    }

    #[test]
    fn boss_health_and_world_state_persist_across_deaths_rounds_and_reloads() {
        let mut game = Game::new(4);
        let p1 = game.fresh(1, "n:leif", "Leif", "#ffaa00");
        let pid1 = p1.pid;
        game.players.push(p1);
        assert!(!game.bosses.is_empty(), "seed 4 must have bosses");

        // 1. Engage boss and deal non-lethal damage.
        let bid = game.bosses[0].id;
        game.save_dirty = false;
        game.hit_boss(bid, 120.0);
        assert!(game.save_dirty, "non-lethal boss damage must mark save_dirty");
        let max_after_wake = game.bosses[0].max;
        let hp_after_hit = game.bosses[0].hp;
        assert!(game.bosses[0].woke && game.bosses[0].st == 1);
        assert!((hp_after_hit - (max_after_wake - 120.0)).abs() < 0.01);
        assert!(!game.bosses[0].dead);

        // Also mutate world state (taken loot, doors, discovered, broken crates).
        game.taken.insert(0);
        game.doors.insert("puzzle".into());
        game.discovered.insert(0);
        if let Some(c) = game.crates.first().map(|c| c.id) { game.broken.insert(c); }

        // 2. Player dies in boss room and arena stays empty for >9s so boss goes dormant.
        game.players[0].safe = 0.0;
        game.hurt(0, 9999.0, "was stomped");
        assert!(game.players[0].dead > 0.0);
        for _ in 0..150 { game.tick_bosses(0.1, &[]); }
        assert_eq!(game.bosses[0].st, 0, "boss returns to dormant state when arena is empty");
        assert!((game.bosses[0].hp - hp_after_hit).abs() < 0.01, "boss HP must not heal when going dormant after death");
        assert!((game.bosses[0].max - max_after_wake).abs() < 0.01, "boss max HP must not reset");

        // 3. Player respawns and a second player joins; re-waking the boss must NOT heal or rescale it.
        game.msg(1, &json!({"t":"again","pid":pid1}));
        let p2 = game.fresh(2, "n:ally", "Ally", "#00ccff");
        game.players.push(p2);
        game.wake(0);
        assert_eq!(game.bosses[0].st, 1);
        assert!((game.bosses[0].hp - hp_after_hit).abs() < 0.01, "re-waking boss must retain damaged HP");
        assert!((game.bosses[0].max - max_after_wake).abs() < 0.01, "re-waking boss must retain original max HP");

        // 4. Deal more damage, then player gives up the round and rejoins a fresh round on level 1.
        game.hit_boss(bid, 85.0);
        let hp_after_second_hit = game.bosses[0].hp;
        assert!((hp_after_second_hit - (hp_after_hit - 85.0)).abs() < 0.01);
        game.msg(1, &json!({"t":"giveup","pid":pid1}));
        game.msg(1, &json!({"t":"again","pid":pid1}));
        game.msg(1, &json!({"t":"join","name":"Leif","key":"n:leif","lvl":1}));
        assert!((game.bosses[0].hp - hp_after_second_hit).abs() < 0.01, "new round must retain boss HP");
        assert!(game.taken.contains(&0) && game.doors.contains("puzzle") && game.discovered.contains(&0));

        // 5. Save to disk and revive via default away() — boss HP and all dungeon state must survive reload.
        let root = std::env::temp_dir().join(format!("dd-boss-persist-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir(&root).unwrap();
        let path = root.join("795422.json");
        std::fs::write(&path, game.save().to_string()).unwrap();
        let mut reloaded = revive(&path, codes::away(), |_| panic!("must not regenerate saved dungeon")).unwrap();
        assert!(!reloaded.bosses[0].dead);
        assert!(reloaded.bosses[0].woke);
        assert!((reloaded.bosses[0].hp - hp_after_second_hit).abs() < 0.05, "reloaded boss HP must match saved HP");
        assert!((reloaded.bosses[0].max - max_after_wake).abs() < 0.05, "reloaded boss max HP must match saved max HP");
        assert!(reloaded.taken.contains(&0) && reloaded.doors.contains("puzzle") && reloaded.discovered.contains(&0));

        // Re-waking reloaded boss must still retain damaged HP.
        reloaded.wake(0);
        assert!((reloaded.bosses[0].hp - hp_after_second_hit).abs() < 0.05, "re-waking reloaded boss must not heal");

        // 6. Legacy save without boss_hp field still loads cleanly.
        let mut legacy = game.save();
        legacy.as_object_mut().unwrap().remove("boss_hp");
        legacy["bosses"] = json!([false, true, false]);
        let mut legacy_game = Game::new(4);
        legacy_game.load(&legacy);
        assert!(!legacy_game.bosses[0].dead && legacy_game.bosses[0].hp > 0.0);
        assert!(legacy_game.bosses[1].dead && legacy_game.bosses[1].hp == 0.0);

        // 7. Finishing the boss marks it dead with 0 HP and persists across reload.
        reloaded.hit_boss(bid, reloaded.bosses[0].hp + 10.0);
        assert!(reloaded.bosses[0].dead && reloaded.bosses[0].hp == 0.0);
        assert!(reloaded.doors.contains(&format!("boss{bid}")));
        std::fs::write(&path, reloaded.save().to_string()).unwrap();
        let after_kill = revive(&path, codes::away(), |_| panic!("must not regenerate")).unwrap();
        assert!(after_kill.bosses[0].dead && after_kill.bosses[0].hp == 0.0);
        assert!(after_kill.doors.contains(&format!("boss{bid}")));
        std::fs::remove_dir_all(root).unwrap();
    }
}
