//! What a player saw and wrote, sent from inside the game with Ctrl+B: one line of JSON, then the picture.
//! Kept in a folder a day beside the saved games, with one line each in index.jsonl. Nothing here is ever served back: only whoever runs the game reads them.
use super::*;
use std::{io::Write, time::{Instant, SystemTime, UNIX_EPOCH}};
pub const MOST: usize = 2 << 20;
const DAY: usize = 200; // a day, all players together
const FULL: u64 = 1 << 30; // all of them together: then no more are taken, and none is thrown away for it
static LAST: Mutex<Option<(u64, usize, Instant)>> = Mutex::new(None);

/// year, month and day of a count of days since 1970
fn date(z: i64) -> (i64, i64, i64) { let z = z+719_468; let era = z.div_euclid(146_097); let d = z.rem_euclid(146_097); let y = (d-d/1460+d/36_524-d/146_096)/365; let n = d-(365*y+y/4-y/100); let m = (5*n+2)/153; let day = n-(153*m+2)/5+1; let m = if m < 10 { m+3 } else { m-9 }; (y+era*400+(m <= 2) as i64, m, day) }
/// what may stand in a report: short text and numbers
fn tidy(v: &Value, deep: u8) -> Value { match v { Value::String(s) => json!(s.chars().filter(|c| !c.is_control() || *c == '\n').take(4000).collect::<String>()), Value::Array(a) if deep > 0 => a.iter().take(40).map(|v| tidy(v, deep-1)).collect(), Value::Object(o) if deep > 0 => Value::Object(o.iter().take(40).map(|(k, v)| (k.chars().take(40).collect(), tidy(v, deep-1))).collect()), Value::Array(_) | Value::Object(_) => Value::Null, v => v.clone() } }
fn size(dir: &std::path::Path) -> u64 { std::fs::read_dir(dir).into_iter().flatten().flatten().map(|e| match e.metadata() { Ok(m) if m.is_dir() => size(&e.path()), Ok(m) => m.len(), Err(_) => 0 }).sum() }
pub fn store(dir: &std::path::Path, body: &[u8], g: &App) -> Result<String, u16> {
    let cut = body.iter().position(|b| *b == b'\n').ok_or(400u16)?; if cut > 40_000 { return Err(413) } let meta: Value = serde_json::from_slice(&body[..cut]).map_err(|_| 400u16)?; let pic = &body[cut+1..]; if !meta.is_object() { return Err(400) }
    let ext = if pic.starts_with(&[0xFF, 0xD8, 0xFF]) { "jpg" } else if pic.len() > 12 && &pic[..4] == b"RIFF" && &pic[8..12] == b"WEBP" { "webp" } else if pic.is_empty() { "" } else { return Err(415) };
    // the same report sent twice, because the wifi went, is one report
    let id: String = meta["id"].as_str().unwrap_or("").chars().filter(|c| c.is_ascii_alphanumeric()).take(24).collect(); if id.len() < 8 { return Err(400) }
    let now = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0); let (y, m, d) = date((now/86_400) as i64); let day = dir.join(format!("{y}-{m:02}-{d:02}")); std::fs::create_dir_all(&day).map_err(|_| 500u16)?; let file = day.join(format!("{id}.json")); if file.exists() { return Ok(id) }
    { let mut l = LAST.lock().unwrap_or_else(|e| e.into_inner()); let today = now/86_400; let n = l.as_ref().filter(|l| l.0 == today).map_or(0, |l| l.1); if n >= DAY || l.as_ref().is_some_and(|l| l.2.elapsed().as_millis() < 700) { return Err(429) } *l = Some((today, n+1, Instant::now()));
      // a month of days is kept, so that nobody can fill the disk
      if n == 0 { let mut days: Vec<_> = std::fs::read_dir(dir).into_iter().flatten().flatten().map(|e| e.path()).filter(|p| p.is_dir()).collect(); days.sort(); while days.len() > 30 { let _ = std::fs::remove_dir_all(days.remove(0)); } } }
    if size(dir) > FULL { eprintln!("the reports are full: no more are taken"); return Err(507) }
    let (seed, dark, state) = { let g = hold(g); (g.seed, g.dark, g.save()) }; let mut o = tidy(&meta, 3); o["at"] = json!(now); o["seed"] = json!(seed.to_string()); o["gen"] = json!(GEN); o["night"] = json!(dark); o["build"] = json!(option_env!("CE_COMMIT_SHA").or(option_env!("GITHUB_SHA")).unwrap_or("")); o["time"] = state["time"].clone();
    // the whole game as it was, in the form of a saved game: tools/again.mjs puts you back in the same spot of the same dungeon
    /* what a player is known by is nobody else's business: the save is kept without it */
    let mut state = state.clone(); for p in state["players"].as_array_mut().into_iter().flatten() { p["key"] = json!("") }
    std::fs::write(day.join(format!("{id}.save")), state.to_string()).map_err(|_| 500u16)?; if !ext.is_empty() { o["picture"] = json!(format!("{id}.{ext}")); std::fs::write(day.join(format!("{id}.{ext}")), pic).map_err(|_| 500u16)?; }
    std::fs::write(&file, o.to_string()).map_err(|_| 500u16)?; let mut f = std::fs::OpenOptions::new().create(true).append(true).open(dir.join("index.jsonl")).map_err(|_| 500u16)?; writeln!(f, "{}", json!({"id":id,"day":format!("{y}-{m:02}-{d:02}"),"kind":o["kind"],"text":o["text"],"name":o["name"],"p":o["p"],"seed":o["seed"]})).map_err(|_| 500u16)?; println!("a player sent a report: {id}"); Ok(id)
}
#[cfg(test)] mod tests { #[test] fn days() { assert_eq!(super::date(0), (1970, 1, 1)); assert_eq!(super::date(20_812), (2026, 12, 25)); assert_eq!(super::date(19_782), (2024, 2, 29)); }
    #[test] fn sizes() { let d = std::env::temp_dir().join(format!("dungeon-size-{}", std::process::id())); std::fs::create_dir_all(d.join("a")).unwrap(); std::fs::write(d.join("x"), [0; 10]).unwrap(); std::fs::write(d.join("a/y"), [0; 5]).unwrap(); assert_eq!(super::size(&d), 15); let _ = std::fs::remove_dir_all(&d); } }
