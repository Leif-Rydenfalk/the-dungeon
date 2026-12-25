//! pack <out folder> <seeds, comma> [request] : builds designs and writes each as one file a game can load:
//! a line of JSON (materials with their ranges, rooms, doors, view points), then positions (f32) and normals with tint (i8).
//! x east, y up, z south, metres.
use std::io::Write;
use vitruvian::{catalogue, model::{kind_info, MATS}};
fn main() {
    let a: Vec<String> = std::env::args().collect(); let ask = a.get(3).cloned().unwrap_or("kind=complex".into()); std::fs::create_dir_all(&a[1]).unwrap();
    for s in a[2].split(',') {
        let t = std::time::Instant::now(); let Some(m) = catalogue::build(&catalogue::parse(&format!("{ask};seed={s}"))) else { println!("{s}: nothing"); continue }; let ms = t.elapsed().as_millis();
        let q = |s: &str| format!("{s:?}"); let mut mats = vec![]; let (mut pos, mut nrm): (Vec<u8>, Vec<u8>) = (vec![], vec![]); let mut lo = [f32::MAX; 3]; let mut hi = [f32::MIN; 3];
        for (i, b) in m.bufs.iter().enumerate() { if b.pos.is_empty() { continue }
            mats.push(format!("{{\"m\":{},\"c\":{},\"o\":{},\"n\":{}}}", q(MATS[i].1), MATS[i].2, pos.len()/12, b.pos.len()/3));
            for p in b.pos.chunks(3) { let v = [p[0], p[2], -p[1]]; for k in 0..3 { lo[k] = lo[k].min(v[k]); hi[k] = hi[k].max(v[k]); pos.extend(v[k].to_le_bytes()) } }
            let w = b.nrm.len()/(b.pos.len()/3); for n in b.nrm.chunks(w) { nrm.extend([n[0] as u8, n[2] as u8, n[1].wrapping_neg() as u8, if w > 3 { n[3] as u8 } else { 0 }]) } }
        let mut count = std::collections::BTreeMap::new(); for e in &m.elems { *count.entry(format!("{}: {}", kind_info(e.kind).0, e.name)).or_insert(0usize) += e.ranges.iter().map(|r| r.count).sum::<usize>() }
        let mut big: Vec<_> = count.into_iter().collect(); big.sort_by_key(|v| std::cmp::Reverse(v.1)); 
        let spaces: Vec<String> = m.spaces.iter().map(|s| format!("{{\"name\":{},\"storey\":{},\"y\":{:.2},\"h\":{:.2},\"c\":[{}]}}", q(&s.name), s.storey, s.level, s.height, s.corners.iter().map(|c| format!("{:.2},{:.2}", c.x, -c.y)).collect::<Vec<_>>().join(","))).collect();
        let doors: Vec<String> = m.doors.iter().map(|d| format!("[{},{},{:.2},{:.2},{:.2}]", d.a, d.b as i64, d.at.x, -d.at.y, d.width)).collect();
        let facts: Vec<String> = m.facts.iter().map(|f| format!("[{},{}]", q(&f.0), q(&f.1))).collect();
        let els: Vec<String> = big.iter().take(60).map(|e| format!("[{},{}]", q(&e.0), e.1)).collect(); let n = pos.len()/12;
        let head = format!("{{\"seed\":{s},\"title\":{},\"verts\":{n},\"lo\":{lo:?},\"hi\":{hi:?},\"mats\":[{}],\"spaces\":[{}],\"doors\":[{}],\"facts\":[{}],\"elems\":[{}]}}\n", q(&m.title), mats.join(","), spaces.join(","), doors.join(","), facts.join(","), els.join(","));
        let mut f = std::fs::File::create(format!("{}/{s}.vit", a[1])).unwrap(); f.write_all(head.as_bytes()).unwrap(); f.write_all(&pos).unwrap(); f.write_all(&nrm).unwrap();
        println!("{s}: {} | {} triangles, {} rooms, {} doors, {} levels, {ms} ms, box {lo:?} {hi:?}, broken rules {}", m.title, n/3, m.spaces.len(), m.doors.len(), m.storeys.len(), m.checks.iter().filter(|c| c.failed > 0).map(|c| c.rule).collect::<Vec<_>>().join(", "));
    }
}
