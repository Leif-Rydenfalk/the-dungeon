//! Games with a join code. Each group has a world of its own, kept in one file named by its six digits.
//! The first page asks for the code; everything below /<code>/ is that group's game, the same pages as a game at home.
use super::*;
use axum::{body::Body, extract::{Path as P, Request}, http::{HeaderMap, Uri}, response::Redirect};
use std::{
    collections::VecDeque,
    hash::{BuildHasher, Hasher},
    sync::{
        atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering},
        Condvar,
    },
    time::Instant,
};
use tokio::sync::Notify;
use tower::ServiceExt;

const WORLDS: usize = 3000; // on disk, 10 to 100 kB each
const AWAKE: usize = 40; // in memory at once
const WARM_POOL_TARGET: usize = 1; // pre-dug ready room kept hot in RAM for instant <50ms join without OOM spikes

/// Background pre-warmed room pool holding up to `target` ready `Game` worlds in RAM.
///
/// Unclaimed warm worlds stay strictly in memory (zero save files on disk) and are
/// dropped cleanly on `stop()`, so SIGTERM shutdown stays instant and never produces
/// phantom saves. Claiming a ready room pops atomically in `< 1 ms` and wakes the
/// low-priority background replenisher (`spawn_blocking`).
pub(super) struct WarmPool {
    ready: Mutex<VecDeque<Game>>,
    ready_count: AtomicUsize,
    target: usize,
    replenish_delay: Duration,
    stopping: AtomicBool,
    notify: Notify,
    builder: Arc<dyn Fn() -> Game + Send + Sync>,
}

impl WarmPool {
    fn new(
        target: usize,
        replenish_delay: Duration,
        builder: Arc<dyn Fn() -> Game + Send + Sync>,
    ) -> Arc<Self> {
        Arc::new(Self {
            ready: Mutex::new(VecDeque::with_capacity(target)),
            ready_count: AtomicUsize::new(0),
            target,
            replenish_delay,
            stopping: AtomicBool::new(false),
            notify: Notify::new(),
            builder,
        })
    }

    /// Current number of ready pre-warmed `Game` instances available for instant claim.
    pub(super) fn len(&self) -> usize {
        self.ready_count.load(Ordering::Acquire)
    }

    fn is_stopping(&self) -> bool {
        self.stopping.load(Ordering::Acquire)
    }

    /// Spawn a single low-priority background replenisher that keeps up to `target`
    /// fresh `Game` worlds pre-built in RAM. Stops immediately when `stop()` is called.
    pub(super) fn spawn_worker(self: &Arc<Self>) {
        if self.target == 0 {
            return;
        }
        let pool = self.clone();
        tokio::spawn(async move {
            loop {
                if pool.is_stopping() {
                    return;
                }
                while !pool.is_stopping() && pool.len() < pool.target {
                    let p = pool.clone();
                    let built = tokio::task::spawn_blocking(move || {
                        if p.is_stopping() {
                            return None;
                        }
                        let mut game = (p.builder)();
                        game.save_dirty = true;
                        Some(game)
                    })
                    .await;
                    match built {
                        Ok(Some(game)) => {
                            if !pool.push(game) {
                                return;
                            }
                            // Yield politely between pre-warm builds so live traffic always wins CPU.
                            tokio::task::yield_now().await;
                        }
                        _ => {
                            if pool.is_stopping() {
                                return;
                            }
                            tokio::time::sleep(Duration::from_millis(50)).await;
                        }
                    }
                }
                if pool.is_stopping() {
                    return;
                }
                pool.notify.notified().await;
                // Brief debounce after a claim so the player's immediate `GET /<code>/`
                // and static assets never contend with background replenishment CPU.
                if !pool.is_stopping() && !pool.replenish_delay.is_zero() {
                    tokio::time::sleep(pool.replenish_delay).await;
                }
            }
        });
    }

    fn push(&self, game: Game) -> bool {
        let seed = game.seed;
        let len = {
            let mut q = self.ready.lock().unwrap_or_else(|e| e.into_inner());
            if self.is_stopping() {
                return false;
            }
            if q.len() < self.target {
                q.push_back(game);
                self.ready_count.store(q.len(), Ordering::Release);
            }
            q.len()
        };
        if self.target > 0 {
            eprintln!("warm pool ready ({len}/{} rooms hot, seed {seed})", self.target);
        }
        true
    }

    /// Atomically claim a pre-warmed `Game` if one is ready (zero blocking, `< 1 ms`)
    /// and wake the background replenisher.
    pub(super) fn try_pop(&self) -> Option<Game> {
        if self.is_stopping() || self.ready_count.load(Ordering::Acquire) == 0 {
            return None;
        }
        let popped = {
            let mut q = self.ready.lock().unwrap_or_else(|e| e.into_inner());
            if self.is_stopping() {
                None
            } else {
                let g = q.pop_front();
                self.ready_count.store(q.len(), Ordering::Release);
                g
            }
        };
        if popped.is_some() {
            self.notify.notify_one();
        }
        popped
    }

    /// Stop background pre-warming and discard any unclaimed warm worlds in memory
    /// without writing any files to disk.
    pub(super) fn stop(&self) {
        self.stopping.store(true, Ordering::Release);
        {
            let mut q = self.ready.lock().unwrap_or_else(|e| e.into_inner());
            q.clear();
            self.ready_count.store(0, Ordering::Release);
        }
        self.notify.notify_waiters();
        self.notify.notify_one();
    }
}

struct Live { here: Here, file: SaveFile, seen: Instant }
enum WakeState { Pending, Done(Option<Here>) }
type WakeSlot = Arc<(Mutex<WakeState>, Condvar)>;
pub(super) struct Hall {
    stopping: AtomicBool,
    dir: PathBuf,
    home: String,
    shops: Arc<Shops>,
    warm_pool: Arc<WarmPool>,
    live: Mutex<HashMap<String, Live>>,
    waking: Mutex<HashMap<String, WakeSlot>>,
    known: Mutex<HashSet<String>>,
    tries: Mutex<HashMap<String, (Instant, u32)>>,
    pages: Router,
}

/// seconds everybody has to be away before the dungeon is another one
pub(crate) fn away() -> u64 { std::env::var("DUNGEON_AWAY").ok().and_then(|s| s.parse().ok()).unwrap_or(u64::MAX) }
fn six(s: &str) -> bool { s.len() == 6 && s.bytes().all(|b| b.is_ascii_digit()) }
fn chance() -> u64 { std::collections::hash_map::RandomState::new().build_hasher().finish() }
fn who(h: &HeaderMap) -> String { h.get("cf-connecting-ip").and_then(|v| v.to_str().ok()).unwrap_or("home").chars().take(45).collect() }

fn is_new_sentinel(file: &std::path::Path) -> bool {
    std::fs::read(file)
        .ok()
        .and_then(|b| serde_json::from_slice::<Value>(&b).ok())
        .is_some_and(|v| v == json!({"gen": 0}))
}

impl Hall {
    pub(super) fn freeze(&self) -> Vec<(App, SaveFile)> {
        // Complete any in-flight code creation before taking the live snapshot.
        // Never nest the registry and live-room locks.
        {
            let _registry = self.known.lock().unwrap_or_else(|e| e.into_inner());
            self.stopping.store(true, Ordering::Release);
        }
        // Discard unclaimed warm rooms in RAM (zero phantom saves on shutdown).
        self.warm_pool.stop();
        let rooms = self.live.lock().unwrap_or_else(|e| e.into_inner());
        rooms.values().filter_map(|room| {
            if room.here.dead.swap(true, Ordering::AcqRel) { return None; }
            Some((room.here.g.clone(), room.file.clone()))
        }).collect()
    }

    /// a few of these per visitor and quarter of an hour, so nobody can guess their way into a family's game. Kept in memory only
    fn allow(&self, what: &str, ip: &str, most: u32, count: bool) -> bool { let mut t = self.tries.lock().unwrap_or_else(|e| e.into_inner()); if t.len() > 20_000 { t.retain(|_, v| v.0.elapsed().as_secs() < 900) } let e = t.entry(format!("{what}{ip}")).or_insert((Instant::now(), 0)); if e.0.elapsed().as_secs() >= 900 { *e = (Instant::now(), 0) } if e.1 >= most { return false } if count { e.1 += 1 } true }
    fn file(&self, code: &str) -> PathBuf { self.dir.join(format!("{code}.json")) }

    /// Attach a ready `Game` to `self.live`, start its 50 ms simulation loop, and return `Here` + `SaveFile`.
    /// Caller must hold `self.live` lock (`l`).
    fn insert_live_locked(self: &Arc<Self>, l: &mut HashMap<String, Live>, code: &str, game: Game, path: PathBuf) -> (Here, SaveFile) {
        let g: App = Arc::new(Mutex::new(game));
        let here = Here { g: g.clone(), shops: self.shops.clone(), link: format!("{}{code}/", self.home), dead: Arc::new(AtomicBool::new(false)) };
        let file = Arc::new(Mutex::new(path));
        l.insert(code.into(), Live { here: here.clone(), file: file.clone(), seen: Instant::now() });
        let (hall, code_s, dead, file_tick) = (self.clone(), code.to_string(), here.dead.clone(), file.clone());
        tokio::spawn(async move {
            let mut iv = tokio::time::interval(Duration::from_millis(50));
            iv.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
            let mut n = 0u32;
            loop {
                iv.tick().await;
                n += 1;
                if dead.load(Ordering::Acquire) { return }
                // a fault in one game ends that game's round, not the others'; it starts again from its file
                if std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| beat(&g))).is_err() {
                    eprintln!("a game stopped and starts again from its save");
                    dead.store(true, Ordering::Relaxed);
                    hall.live.lock().unwrap_or_else(|e| e.into_inner()).remove(&code_s);
                    return
                }
                if n % 60 == 0 {
                    periodic_save(&g, &file_tick).await;
                    let mut l = hall.live.lock().unwrap_or_else(|e| e.into_inner());
                    let Some(r) = l.get_mut(&code_s) else { return };
                    if !hold(&g).conns.is_empty() {
                        r.seen = Instant::now();
                    } else if r.seen.elapsed().as_secs() > 90 && !hold(&g).save_dirty {
                        dead.store(true, Ordering::Relaxed);
                        l.remove(&code_s);
                        return
                    }
                }
            }
        });
        (here, file)
    }

    /// Fast lock-free-of-I/O check for an already-live room so `GET /<code>/*`
    /// never waits on `spawn_blocking` queue scheduling once a warm room is claimed.
    fn live_here(&self, code: &str) -> Option<Here> {
        let mut l = self.live.lock().unwrap_or_else(|e| e.into_inner());
        if self.stopping.load(Ordering::Acquire) {
            return None;
        }
        let r = l.get_mut(code)?;
        r.seen = Instant::now();
        Some(r.here.clone())
    }

    /// the group's world, woken up if nobody was in it. Never holds `self.live` across slow world generation;
    /// concurrent wakes of the same code share one singleflight load.
    fn wake(self: &Arc<Self>, code: &str) -> Option<Here> {
        let pool = self.warm_pool.clone();
        self.wake_with(code, |file| {
            // Instant `< 1 ms` claim from the pre-warmed pool for brand-new `{"gen":0}` rooms!
            if is_new_sentinel(file) {
                if let Some(mut game) = pool.try_pop() {
                    game.save_dirty = true;
                    return Ok(game);
                }
            }
            revive(file, away(), |was| self.shops.fresh(was))
        })
    }

    fn wake_with(self: &Arc<Self>, code: &str, loader: impl FnOnce(&PathBuf) -> std::io::Result<Game>) -> Option<Here> {
        if !self.known.lock().unwrap_or_else(|e| e.into_inner()).contains(code) { return None }
        // Lock order: live -> waking (never reversed, never nested with known).
        let (slot, leader) = {
            let mut l = self.live.lock().unwrap_or_else(|e| e.into_inner());
            if self.stopping.load(Ordering::Acquire) { return None }
            if let Some(r) = l.get_mut(code) { r.seen = Instant::now(); return Some(r.here.clone()) }
            let mut w = self.waking.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(existing) = w.get(code) { (existing.clone(), false) }
            else {
                if l.len() + w.len() >= AWAKE { return None }
                let slot = Arc::new((Mutex::new(WakeState::Pending), Condvar::new()));
                w.insert(code.to_string(), slot.clone());
                (slot, true)
            }
        };
        if !leader {
            let mut st = slot.0.lock().unwrap_or_else(|e| e.into_inner());
            while matches!(*st, WakeState::Pending) { st = slot.1.wait(st).unwrap_or_else(|e| e.into_inner()); }
            return match &*st { WakeState::Done(res) => res.clone(), WakeState::Pending => None };
        }
        struct WakeGuard<'a> { hall: &'a Hall, code: String, slot: WakeSlot, finished: bool }
        impl std::ops::Drop for WakeGuard<'_> {
            fn drop(&mut self) {
                if !self.finished {
                    self.hall.waking.lock().unwrap_or_else(|e| e.into_inner()).remove(&self.code);
                    *self.slot.0.lock().unwrap_or_else(|e| e.into_inner()) = WakeState::Done(None);
                    self.slot.1.notify_all();
                }
            }
        }
        let mut guard = WakeGuard { hall: self, code: code.to_string(), slot: slot.clone(), finished: false };
        let file = self.file(code);
        let was_sentinel = is_new_sentinel(&file);
        let loaded = loader(&file).map_err(|e| eprintln!("could not restore dungeon: {e}")).ok();
        let (result, initial_save) = {
            let mut l = self.live.lock().unwrap_or_else(|e| e.into_inner());
            let mut w = self.waking.lock().unwrap_or_else(|e| e.into_inner());
            w.remove(code);
            guard.finished = true;
            if self.stopping.load(Ordering::Acquire) { (None, None) }
            else if let Some(game) = loaded {
                let (here, save_file) = self.insert_live_locked(&mut l, code, game, file);
                let init = if was_sentinel { Some((here.g.clone(), save_file)) } else { None };
                (Some(here), init)
            } else { (None, None) }
        };
        if let Some((g, save_file)) = initial_save {
            if let Err(e) = save_room(&g, &save_file, false) {
                eprintln!("Initial dungeon save failed, retrying on tick: {e}");
            }
        }
        *slot.0.lock().unwrap_or_else(|e| e.into_inner()) = WakeState::Done(result.clone());
        slot.1.notify_all();
        result
    }

    fn make(self: &Arc<Self>) -> Option<String> {
        // Allocate code & write sentinel under `known` lock only (never nest `known` and `live`).
        let code = {
            let mut k = self.known.lock().unwrap_or_else(|e| e.into_inner());
            if self.stopping.load(Ordering::Acquire) || k.len() >= WORLDS { return None }
            loop {
                let c = (100_000 + chance() % 900_000).to_string();
                if k.contains(&c) || c == "123456" || c.bytes().all(|b| b == c.as_bytes()[0]) { continue }
                if std::fs::write(self.file(&c), "{\"gen\":0}").is_err() { return None }
                k.insert(c.clone());
                break c;
            }
        };
        // Fast-path: claim a pre-warmed `Game` atomically so the immediate `GET /<code>/`
        // hits `self.live` in <1ms and never blocks on cold dungeon generation!
        if let Some(mut game) = self.warm_pool.try_pop() {
            game.save_dirty = true;
            let file = self.file(&code);
            let claimed = {
                let mut l = self.live.lock().unwrap_or_else(|e| e.into_inner());
                let w = self.waking.lock().unwrap_or_else(|e| e.into_inner());
                if !self.stopping.load(Ordering::Acquire)
                    && l.len() + w.len() < AWAKE
                    && !l.contains_key(&code)
                    && !w.contains_key(&code)
                {
                    let (here, save_file) = self.insert_live_locked(&mut l, &code, game, file);
                    Some((here.g, save_file))
                } else {
                    None
                }
            };
            if let Some((g, save_file)) = claimed {
                if let Err(e) = save_room(&g, &save_file, false) {
                    eprintln!("Initial warm room save failed, retrying on tick: {e}");
                }
            }
        }
        Some(code)
    }

    /// codes nobody ever played with are given back after two days
    fn sweep(&self) { let live: HashSet<String> = self.live.lock().unwrap_or_else(|e| e.into_inner()).keys().cloned().collect(); let mut k = self.known.lock().unwrap_or_else(|e| e.into_inner()); k.retain(|c| { if live.contains(c) { return true } let f = self.file(c); let old = f.metadata().and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok()).is_some_and(|t| t.as_secs() > 2*86400); if !old { return true } let empty = std::fs::read(&f).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok()).is_some_and(|v| v["players"].as_array().is_none_or(|p| p.is_empty())); if empty { let _ = std::fs::remove_file(&f); } !empty }) }
}

/// The page of the joined rooms, whole under its own name so that it needs no code. The rooms are large: each address gets so many in a while.
fn rooms(h: Arc<Hall>, root: PathBuf) -> Router {
    use tower_http::{compression::{predicate::{NotForContentType, Predicate}, CompressionLayer, DefaultPredicate}, services::{ServeDir, ServeFile}};
    let all = ServeDir::new(root.clone());
    Router::new().route("/complex", get(|| async { Redirect::temporary("complex/") })).route_service("/complex/", ServeFile::new(root.join("complex/index.html")))
        // whatever way the path is written, a room is a file that ends in .gz
        .route("/complex/{*p}", get(move |P(p): P<String>, rq: Request| async move { if p.to_lowercase().ends_with(".gz") && !h.allow("rooms", &who(rq.headers()), 90, true) { return StatusCode::TOO_MANY_REQUESTS.into_response() } all.oneshot(rq).await.into_response() }))
        .route_service("/three.module.js", ServeFile::new(root.join("three.module.js"))).route_service("/three.core.js", ServeFile::new(root.join("three.core.js")))
        .nest_service("/3d-ui", ServeDir::new(root.join("3d-ui")))
        .layer(CompressionLayer::new().compress_when(DefaultPredicate::new().and(NotForContentType::new("application/gzip"))))
}

pub(super) fn hall(dir: PathBuf, home: String, shops: Arc<Shops>, root: PathBuf) -> (Router, Arc<Hall>) {
    std::fs::create_dir_all(&dir).expect("a folder for the games"); let known: HashSet<String> = std::fs::read_dir(&dir).unwrap().flatten().filter_map(|e| { let n = e.file_name().to_string_lossy().to_string(); n.strip_suffix(".json").filter(|c| six(c)).map(String::from) }).collect(); println!("{} games with a code", known.len());
    let initial_seeds = shops.spawn_prewarm(); // pre-warm layouts and light rooms before anybody comes
    let warm_pool = {
        let shops_for_pool = shops.clone();
        let seed_cursor = Arc::new(AtomicUsize::new(0));
        let prev_seed = Arc::new(AtomicU64::new(0));
        WarmPool::new(
            WARM_POOL_TARGET,
            Duration::from_millis(400),
            Arc::new(move || {
                let idx = seed_cursor.fetch_add(1, Ordering::Relaxed);
                let seed = if let Some(&s) = initial_seeds.get(idx) {
                    s
                } else {
                    let prev = prev_seed.load(Ordering::Acquire);
                    shops_for_pool.fresh(if prev == 0 { None } else { Some(prev) })
                };
                prev_seed.store(seed, Ordering::Release);
                Game::new(seed)
            }),
        )
    };
    warm_pool.spawn_worker();
    let h = Arc::new(Hall {
        stopping: AtomicBool::new(false),
        dir,
        home,
        shops,
        warm_pool,
        live: Default::default(),
        waking: Default::default(),
        known: Mutex::new(known),
        tries: Default::default(),
        pages: pages(root.clone()),
    });
    { let h = h.clone(); tokio::spawn(async move { loop { h.sweep(); tokio::time::sleep(Duration::from_secs(3600)).await } }); }
    let (a, b, c) = (h.clone(), h.clone(), h.clone()); let no = || [(header::CACHE_CONTROL, "no-store")];
    let router = Router::new()
        .route("/new", get(move |hd: HeaderMap| async move {
            if !a.allow("new", &who(&hd), 8, true) {
                return (StatusCode::TOO_MANY_REQUESTS, no(), String::new());
            }
            let hall = a.clone();
            match tokio::task::spawn_blocking(move || hall.make()).await.ok().flatten() {
                Some(c) => (StatusCode::OK, no(), c),
                None => (StatusCode::SERVICE_UNAVAILABLE, no(), String::new()),
            }
        }))
        .route("/find/{code}", get(move |hd: HeaderMap, P(code): P<String>| async move { let ip = who(&hd); if !b.allow("find", &ip, 15, false) { return (StatusCode::TOO_MANY_REQUESTS, no()) } if six(&code) && b.known.lock().unwrap_or_else(|e| e.into_inner()).contains(&code) { return (StatusCode::OK, no()) } b.allow("find", &ip, 15, true); (StatusCode::NOT_FOUND, no()) }))
        .route_service("/", tower_http::services::ServeFile::new(root.join("join.html")))
        // Identify the running executable even when the static files have already changed.
        .route("/release.txt", get(|| async { option_env!("CE_COMMIT_SHA").or(option_env!("GITHUB_SHA")).unwrap_or("development") }))
        .route("/version.txt", get(|| async { env!("CARGO_PKG_VERSION") }))
        .route_service("/join.jpg", tower_http::services::ServeFile::new(root.join("join.jpg")))
        .merge(rooms(h.clone(), root))
        .fallback(move |rq: Request| async move { inside(c, rq).await })
        .layer(tower_http::set_header::SetResponseHeaderLayer::if_not_present(header::CACHE_CONTROL, HeaderValue::from_static("no-cache")));
    (router, h)
}
async fn inside(h: Arc<Hall>, mut rq: Request<Body>) -> Response {
    let p = rq.uri().path().to_string(); let (code, rest) = match p[1..].split_once('/') { Some((c, r)) => (c.to_string(), Some(r.to_string())), None => (p[1..].to_string(), None) }; if !six(&code) { return StatusCode::NOT_FOUND.into_response() }
    let ip = who(rq.headers()); if !h.allow("find", &ip, 15, false) { return StatusCode::TOO_MANY_REQUESTS.into_response() } let page = rest.as_deref().unwrap_or("").is_empty();
    let here = if let Some(live) = h.live_here(&code) {
        live
    } else {
        let k = h.clone(); let c = code.clone();
        match tokio::task::spawn_blocking(move || k.wake(&c)).await.ok().flatten() {
            Some(here) => here,
            None => {
                if !h.known.lock().unwrap_or_else(|e| e.into_inner()).contains(&code) { h.allow("find", &ip, 15, true); }
                return if page { Redirect::temporary(&h.home).into_response() } else { StatusCode::NOT_FOUND.into_response() };
            }
        }
    };
    let Some(rest) = rest else { return Redirect::temporary(&here.link).into_response() }; let q = rq.uri().query().map(|q| format!("?{q}")).unwrap_or_default(); let Ok(u) = format!("/{rest}{q}").parse::<Uri>() else { return StatusCode::BAD_REQUEST.into_response() }; *rq.uri_mut() = u; rq.extensions_mut().insert(here);
    h.pages.clone().oneshot(rq).await.into_response()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{atomic::AtomicUsize, mpsc as std_mpsc};

    fn test_hall_with_pool(codes: &[&str], warm_pool: Arc<WarmPool>) -> (Arc<Hall>, PathBuf) {
        let dir = std::env::temp_dir().join(format!(
            "dungeon-hall-{}-{}",
            std::process::id(),
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let mut known = HashSet::new();
        for &c in codes {
            std::fs::write(dir.join(format!("{c}.json")), "{\"gen\":0}").unwrap();
            known.insert(c.to_string());
        }
        let shops = Shops::new(dir.clone());
        let h = Arc::new(Hall {
            stopping: AtomicBool::new(false),
            dir: dir.clone(),
            home: "http://127.0.0.1/".into(),
            shops,
            warm_pool,
            live: Default::default(),
            waking: Default::default(),
            known: Mutex::new(known),
            tries: Default::default(),
            pages: Router::new(),
        });
        (h, dir)
    }

    fn test_hall(codes: &[&str]) -> (Arc<Hall>, PathBuf) {
        let pool = WarmPool::new(0, Duration::ZERO, Arc::new(stub_game));
        test_hall_with_pool(codes, pool)
    }

    fn stub_game() -> Game {
        stub_game_seed(4)
    }

    fn stub_game_seed(seed: u64) -> Game {
        Game::from_level(seed, json!({
            "seed": seed.to_string(),
            "rooms": [], "cuts": [], "solids": [], "panes": [], "slides": [], "mass": [],
            "loot": [], "doors": [], "monsters": [], "bosses": [], "lifts": [], "voids": [],
            "zones": [-20.0, -50.0],
            "spawns": [{"lvl": 1, "p": [6.0, 0.02, 6.0], "yaw": 0.0, "box": [[1.0, 11.0], [-0.6, 5.0], [1.0, 11.0]]}]
        }))
    }

    #[tokio::test]
    async fn concurrent_wake_same_code_singleflights_without_blocking_other_rooms() {
        let (hall, dir) = test_hall(&["111112", "222223", "333334"]);
        // Pre-wake 222223 so we can confirm live hits are never blocked by a slow cold wake.
        let live_b = {
            let h = hall.clone();
            tokio::task::spawn_blocking(move || h.wake_with("222223", |_| Ok(stub_game()))).await.unwrap().unwrap()
        };

        let loads = Arc::new(AtomicUsize::new(0));
        let (entered_tx, entered_rx) = std_mpsc::channel();
        let (release_tx, release_rx) = std_mpsc::channel();
        let release_rx = Arc::new(Mutex::new(release_rx));

        let h1 = hall.clone();
        let l1 = loads.clone();
        let rel1 = release_rx.clone();
        let t1 = tokio::task::spawn_blocking(move || {
            h1.wake_with("111112", |_| {
                l1.fetch_add(1, Ordering::SeqCst);
                let _ = entered_tx.send(());
                let _ = rel1.lock().unwrap().recv();
                Ok(stub_game())
            })
        });

        // Wait until t1 is inside the slow loader for 111112.
        entered_rx.recv_timeout(Duration::from_secs(2)).expect("t1 should enter loader");

        // Concurrent wake of the SAME code 111112 must join t1's singleflight and never run its loader.
        let h2 = hall.clone();
        let l2 = loads.clone();
        let t2 = tokio::task::spawn_blocking(move || {
            h2.wake_with("111112", |_| {
                l2.fetch_add(1, Ordering::SeqCst);
                Ok(stub_game())
            })
        });

        // While 111112 is still blocked inside loader, waking already-live 222223 AND cold 333334 must succeed immediately!
        let h_b = hall.clone();
        let got_b = tokio::time::timeout(
            Duration::from_secs(1),
            tokio::task::spawn_blocking(move || h_b.wake_with("222223", |_| panic!("already live"))),
        ).await.expect("live room must not block on slow wake").unwrap().unwrap();
        assert!(Arc::ptr_eq(&live_b.g, &got_b.g));

        let h_c = hall.clone();
        let got_c = tokio::time::timeout(
            Duration::from_secs(1),
            tokio::task::spawn_blocking(move || h_c.wake_with("333334", |_| Ok(stub_game()))),
        ).await.expect("different cold room must not block on slow wake").unwrap().unwrap();
        assert_eq!(got_c.link, "http://127.0.0.1/333334/");

        // Let t1 finish; both t1 and t2 must receive the exact same woken Game and loader ran once.
        tokio::time::sleep(Duration::from_millis(30)).await;
        release_tx.send(()).unwrap();
        let r1 = t1.await.unwrap().expect("leader wake succeeds");
        let r2 = t2.await.unwrap().expect("follower wake succeeds");
        assert!(Arc::ptr_eq(&r1.g, &r2.g));
        assert_eq!(loads.load(Ordering::SeqCst), 1);

        hall.freeze();
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn freeze_does_not_block_on_slow_wake_and_rejects_late_insert() {
        let (hall, dir) = test_hall(&["444445"]);
        let (entered_tx, entered_rx) = std_mpsc::channel();
        let (release_tx, release_rx) = std_mpsc::channel();
        let release_rx = Arc::new(Mutex::new(release_rx));

        let h1 = hall.clone();
        let rel = release_rx.clone();
        let t1 = tokio::task::spawn_blocking(move || {
            h1.wake_with("444445", |_| {
                let _ = entered_tx.send(());
                let _ = rel.lock().unwrap().recv();
                Ok(stub_game())
            })
        });
        entered_rx.recv_timeout(Duration::from_secs(2)).unwrap();

        let h2 = hall.clone();
        let t2 = tokio::task::spawn_blocking(move || h2.wake_with("444445", |_| panic!("follower must not run loader")));
        tokio::time::sleep(Duration::from_millis(30)).await;

        // freeze() must return immediately without waiting for t1's slow loader.
        let frozen = tokio::time::timeout(
            Duration::from_secs(1),
            tokio::task::spawn_blocking({ let h = hall.clone(); move || h.freeze() }),
        ).await.expect("freeze must not block on slow wake").unwrap();
        assert!(frozen.is_empty());

        release_tx.send(()).unwrap();
        assert!(t1.await.unwrap().is_none());
        assert!(t2.await.unwrap().is_none());
        assert!(hall.live.lock().unwrap().is_empty());
        assert!(hall.waking.lock().unwrap().is_empty());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn failed_wake_clears_slot_and_allows_retry() {
        let (hall, dir) = test_hall(&["555556"]);
        let h1 = hall.clone();
        let res = tokio::task::spawn_blocking(move || {
            h1.wake_with("555556", |_| Err(std::io::Error::other("transient")))
        }).await.unwrap();
        assert!(res.is_none());
        assert!(hall.waking.lock().unwrap().is_empty());

        let h2 = hall.clone();
        let retry = tokio::task::spawn_blocking(move || h2.wake_with("555556", |_| Ok(stub_game()))).await.unwrap();
        assert!(retry.is_some());

        hall.freeze();
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn warm_pool_claims_in_under_50ms_and_replenishes_background() {
        let built = Arc::new(AtomicUsize::new(0));
        let built_clone = built.clone();
        let pool = WarmPool::new(
            WARM_POOL_TARGET,
            Duration::ZERO,
            Arc::new(move || {
                let n = built_clone.fetch_add(1, Ordering::SeqCst) as u64;
                // Simulate noticeable world-dig time so we prove claim does NOT wait on builder.
                std::thread::sleep(Duration::from_millis(60));
                stub_game_seed(100 + n)
            }),
        );
        pool.spawn_worker();

        // Wait until the background worker fills the pool to capacity 2.
        let deadline = Instant::now() + Duration::from_secs(3);
        while pool.len() < WARM_POOL_TARGET && Instant::now() < deadline {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        assert_eq!(pool.len(), WARM_POOL_TARGET);

        let (hall, dir) = test_hall_with_pool(&[], pool.clone());

        // Claiming via Hall::make + immediate Hall::wake must complete in well under 50 ms!
        let t0 = Instant::now();
        let code = {
            let h = hall.clone();
            tokio::task::spawn_blocking(move || h.make()).await.unwrap().expect("make code")
        };
        let here = {
            let h = hall.clone();
            let c = code.clone();
            tokio::task::spawn_blocking(move || h.wake(&c)).await.unwrap().expect("instant wake")
        };
        let elapsed = t0.elapsed();
        assert!(
            elapsed < Duration::from_millis(50),
            "warm claim + wake took {:?}, expected < 50ms",
            elapsed
        );
        assert_eq!(here.link, format!("http://127.0.0.1/{code}/"));

        // Initial save was written immediately with valid `gen == GEN` (no lingering `{"gen":0}`).
        let saved: Value = serde_json::from_slice(&std::fs::read(dir.join(format!("{code}.json"))).unwrap()).unwrap();
        assert_eq!(saved["gen"], GEN);
        assert!(saved["seed"].is_string());

        // Background replenisher must refill WarmPool back to capacity 2 automatically!
        let refill_deadline = Instant::now() + Duration::from_secs(3);
        while pool.len() < WARM_POOL_TARGET && Instant::now() < refill_deadline {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        assert_eq!(pool.len(), WARM_POOL_TARGET);
        assert!(built.load(Ordering::SeqCst) >= WARM_POOL_TARGET + 1);

        // Shutdown must flush ONLY the 1 claimed room, with ZERO phantom saves from the 2 unclaimed warm rooms!
        let frozen = hall.freeze();
        assert_eq!(frozen.len(), 1, "only claimed room should be flushed, not unclaimed warm pool rooms");
        assert_eq!(flush_rooms(&frozen), 0);
        assert_eq!(pool.len(), 0);
        let json_files: Vec<_> = std::fs::read_dir(&dir)
            .unwrap()
            .flatten()
            .filter(|e| e.file_name().to_string_lossy().ends_with(".json"))
            .collect();
        assert_eq!(json_files.len(), 1, "unclaimed warm rooms must never write orphan save files");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn warm_pool_wake_claims_sentinel_room_and_shutdown_has_zero_phantom_saves() {
        let pool = WarmPool::new(WARM_POOL_TARGET, Duration::ZERO, Arc::new(|| stub_game_seed(77)));
        pool.spawn_worker();
        let deadline = Instant::now() + Duration::from_secs(2);
        while pool.len() < WARM_POOL_TARGET && Instant::now() < deadline {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        assert_eq!(pool.len(), WARM_POOL_TARGET);

        // Pre-existing `{"gen":0}` room (e.g. created before warm pool filled) claims on wake in < 50 ms.
        let (hall, dir) = test_hall_with_pool(&["777778"], pool.clone());
        let t0 = Instant::now();
        let here = {
            let h = hall.clone();
            tokio::task::spawn_blocking(move || h.wake("777778")).await.unwrap().expect("wake from warm pool")
        };
        assert!(t0.elapsed() < Duration::from_millis(50));
        assert_eq!(hold(&here.g).seed, 77);
        let saved: Value = serde_json::from_slice(&std::fs::read(dir.join("777778.json")).unwrap()).unwrap();
        assert_eq!(saved["gen"], GEN);
        assert_eq!(saved["seed"], "77");

        // Freeze + flush with unclaimed rooms still sitting in pool -> exactly 1 room processed, 0 failed.
        let frozen = hall.freeze();
        assert_eq!(frozen.len(), 1);
        assert_eq!(flush_rooms(&frozen), 0);
        assert_eq!(pool.len(), 0);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn warm_pool_clean_shutdown_with_zero_claimed_rooms_writes_zero_files() {
        let pool = WarmPool::new(WARM_POOL_TARGET, Duration::ZERO, Arc::new(|| stub_game_seed(42)));
        pool.spawn_worker();
        let deadline = Instant::now() + Duration::from_secs(2);
        while pool.len() < WARM_POOL_TARGET && Instant::now() < deadline {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        assert_eq!(pool.len(), WARM_POOL_TARGET);

        let (hall, dir) = test_hall_with_pool(&[], pool.clone());
        let frozen = hall.freeze();
        assert!(frozen.is_empty());
        assert_eq!(pool.len(), 0);
        let entries: Vec<_> = std::fs::read_dir(&dir).unwrap().flatten().collect();
        assert!(entries.is_empty(), "zero unclaimed warm rooms may touch disk: {entries:?}");
        std::fs::remove_dir_all(dir).unwrap();
    }
}
