//! Games with a join code. Each group has a world of its own, kept in one file named by its six digits.
//! The first page asks for the code; everything below /<code>/ is that group's game, the same pages as a game at home.
use super::*;
use axum::{body::Body, extract::{Path as P, Request}, http::{HeaderMap, Uri}, response::Redirect};
use std::{hash::{BuildHasher, Hasher}, sync::atomic::{AtomicBool, Ordering}, time::Instant};
use tower::ServiceExt;

const WORLDS: usize = 3000; // on disk, 10 to 100 kB each
const AWAKE: usize = 40; // in memory at once
struct Live { here: Here, file: SaveFile, seen: Instant }
pub(super) struct Hall { stopping: AtomicBool, dir: PathBuf, home: String, shops: Arc<Shops>, live: Mutex<HashMap<String, Live>>, known: Mutex<HashSet<String>>, tries: Mutex<HashMap<String, (Instant, u32)>>, pages: Router }

/// seconds everybody has to be away before the dungeon is another one
fn away() -> u64 { std::env::var("DUNGEON_AWAY").ok().and_then(|s| s.parse().ok()).unwrap_or(600) }
fn six(s: &str) -> bool { s.len() == 6 && s.bytes().all(|b| b.is_ascii_digit()) }
fn chance() -> u64 { std::collections::hash_map::RandomState::new().build_hasher().finish() }
fn who(h: &HeaderMap) -> String { h.get("cf-connecting-ip").and_then(|v| v.to_str().ok()).unwrap_or("home").chars().take(45).collect() }

impl Hall {
    pub(super) fn freeze(&self) -> Vec<(App, SaveFile)> {
        // Complete any in-flight code creation before taking the live snapshot.
        // Never nest the registry and live-room locks.
        {
            let _registry = self.known.lock().unwrap_or_else(|e| e.into_inner());
            self.stopping.store(true, Ordering::Release);
        }
        let rooms = self.live.lock().unwrap_or_else(|e| e.into_inner());
        rooms.values().filter_map(|room| {
            if room.here.dead.swap(true, Ordering::AcqRel) { return None; }
            Some((room.here.g.clone(), room.file.clone()))
        }).collect()
    }

    /// a few of these per visitor and quarter of an hour, so nobody can guess their way into a family's game. Kept in memory only
    fn allow(&self, what: &str, ip: &str, most: u32, count: bool) -> bool { let mut t = self.tries.lock().unwrap_or_else(|e| e.into_inner()); if t.len() > 20_000 { t.retain(|_, v| v.0.elapsed().as_secs() < 900) } let e = t.entry(format!("{what}{ip}")).or_insert((Instant::now(), 0)); if e.0.elapsed().as_secs() >= 900 { *e = (Instant::now(), 0) } if e.1 >= most { return false } if count { e.1 += 1 } true }
    fn file(&self, code: &str) -> PathBuf { self.dir.join(format!("{code}.json")) }
    /// the group's world, woken up if nobody was in it
    fn wake(self: &Arc<Self>, code: &str) -> Option<Here> {
        if !self.known.lock().unwrap_or_else(|e| e.into_inner()).contains(code) { return None }
        let mut l = self.live.lock().unwrap_or_else(|e| e.into_inner()); if self.stopping.load(Ordering::Acquire) { return None } if let Some(r) = l.get_mut(code) { r.seen = Instant::now(); return Some(r.here.clone()) } if l.len() >= AWAKE { return None }
        let file = self.file(code); let g: App = Arc::new(Mutex::new(revive(&file, away(), |was| self.shops.fresh(was)).map_err(|e| eprintln!("could not restore dungeon: {e}")).ok()?)); let here = Here { g: g.clone(), shops: self.shops.clone(), link: format!("{}{code}/", self.home), dead: Arc::new(AtomicBool::new(false)) };
        let file = Arc::new(Mutex::new(file));
        l.insert(code.into(), Live { here: here.clone(), file: file.clone(), seen: Instant::now() }); let (hall, code, dead) = (self.clone(), code.to_string(), here.dead.clone());
        tokio::spawn(async move { let mut iv = tokio::time::interval(Duration::from_millis(50)); iv.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip); let mut n = 0u32; loop { iv.tick().await; n += 1;
            if dead.load(Ordering::Acquire) { return }
            // a fault in one game ends that game's round, not the others'; it starts again from its file
            if std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| beat(&g))).is_err() { eprintln!("a game stopped and starts again from its save"); dead.store(true, Ordering::Relaxed); hall.live.lock().unwrap_or_else(|e| e.into_inner()).remove(&code); return }
            if n%60 == 0 { periodic_save(&g, &file).await; let mut l = hall.live.lock().unwrap_or_else(|e| e.into_inner()); let Some(r) = l.get_mut(&code) else { return }; if !hold(&g).conns.is_empty() { r.seen = Instant::now() } else if r.seen.elapsed().as_secs() > 90 && !hold(&g).save_dirty { dead.store(true, Ordering::Relaxed); l.remove(&code); return } } } });
        Some(here)
    }
    fn make(&self) -> Option<String> { let mut k = self.known.lock().unwrap_or_else(|e| e.into_inner()); if self.stopping.load(Ordering::Acquire) || k.len() >= WORLDS { return None } loop { let c = (100_000+chance()%900_000).to_string(); if k.contains(&c) || c == "123456" || c.bytes().all(|b| b == c.as_bytes()[0]) { continue } if std::fs::write(self.file(&c), "{\"gen\":0}").is_err() { return None } k.insert(c.clone()); return Some(c) } }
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
        .layer(CompressionLayer::new().compress_when(DefaultPredicate::new().and(NotForContentType::new("application/gzip"))))
}

pub(super) fn hall(dir: PathBuf, home: String, shops: Arc<Shops>, root: PathBuf) -> (Router, Arc<Hall>) {
    std::fs::create_dir_all(&dir).expect("a folder for the games"); let known: HashSet<String> = std::fs::read_dir(&dir).unwrap().flatten().filter_map(|e| { let n = e.file_name().to_string_lossy().to_string(); n.strip_suffix(".json").filter(|c| six(c)).map(String::from) }).collect(); println!("{} games with a code", known.len());
    let sh = shops.clone(); std::thread::spawn(move || for s in sh.kept() { sh.light(s); }); // light the rooms before anybody comes
    let h = Arc::new(Hall { stopping: AtomicBool::new(false), dir, home, shops, live: Default::default(), known: Mutex::new(known), tries: Default::default(), pages: pages(root.clone()) });
    { let h = h.clone(); tokio::spawn(async move { loop { h.sweep(); tokio::time::sleep(Duration::from_secs(3600)).await } }); }
    let (a, b, c) = (h.clone(), h.clone(), h.clone()); let no = || [(header::CACHE_CONTROL, "no-store")];
    let router = Router::new()
        .route("/new", get(move |hd: HeaderMap| async move { if !a.allow("new", &who(&hd), 8, true) { return (StatusCode::TOO_MANY_REQUESTS, no(), String::new()) } match a.make() { Some(c) => (StatusCode::OK, no(), c), None => (StatusCode::SERVICE_UNAVAILABLE, no(), String::new()) } }))
        .route("/find/{code}", get(move |hd: HeaderMap, P(code): P<String>| async move { let ip = who(&hd); if !b.allow("find", &ip, 15, false) { return (StatusCode::TOO_MANY_REQUESTS, no()) } if six(&code) && b.known.lock().unwrap_or_else(|e| e.into_inner()).contains(&code) { return (StatusCode::OK, no()) } b.allow("find", &ip, 15, true); (StatusCode::NOT_FOUND, no()) }))
        .route_service("/", tower_http::services::ServeFile::new(root.join("join.html")))
        // Identify the running executable even when the static files have already changed.
        .route("/release.txt", get(|| async { option_env!("GITHUB_SHA").unwrap_or("development") }))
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
    let k = h.clone(); let c = code.clone(); let Some(here) = tokio::task::spawn_blocking(move || k.wake(&c)).await.ok().flatten() else { if !h.known.lock().unwrap_or_else(|e| e.into_inner()).contains(&code) { h.allow("find", &ip, 15, true); } return if page { Redirect::temporary(&h.home).into_response() } else { StatusCode::NOT_FOUND.into_response() } };
    let Some(rest) = rest else { return Redirect::temporary(&here.link).into_response() }; let q = rq.uri().query().map(|q| format!("?{q}")).unwrap_or_default(); let Ok(u) = format!("/{rest}{q}").parse::<Uri>() else { return StatusCode::BAD_REQUEST.into_response() }; *rq.uri_mut() = u; rq.extensions_mut().insert(here);
    h.pages.clone().oneshot(rq).await.into_response()
}
