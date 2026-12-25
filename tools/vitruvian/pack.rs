//! pack <out folder> <seeds, comma> [request] : builds designs and writes each as one file a game can load:
//! a line of JSON (materials with their ranges, rooms, doors, view points), then positions (f32) and normals with tint (i8).
//! After that the light of the air (light.rs): two blocks of half floats, a point every metre; then the shade of every corner (u8).
//! x east, y up, z south, metres.
use std::io::Write; mod light { include!("light.rs"); }
use vitruvian::{catalogue, model::{kind_info, MATS}};
fn main() {
    let a: Vec<String> = std::env::args().collect(); let ask = a.get(3).cloned().unwrap_or("kind=complex".into()); let name = a.get(4).cloned().unwrap_or_default(); std::fs::create_dir_all(&a[1]).unwrap();
    for s in a[2].split(',') {
        let t = std::time::Instant::now(); let Some(m) = catalogue::build(&catalogue::parse(&format!("{ask};seed={s}"))) else { println!("{s}: nothing"); continue }; let ms = t.elapsed().as_millis();
        let q = |s: &str| format!("{s:?}"); let mut mats = vec![]; let (mut pos, mut nrm): (Vec<u8>, Vec<u8>) = (vec![], vec![]); let mut lo = [f32::MAX, m.bufs.iter().flat_map(|b| b.pos.chunks(3).map(|p| p[2])).fold(f32::MAX, f32::min), f32::MAX]; let mut hi = [f32::MIN; 3];
        let mut count = std::collections::BTreeMap::new(); for e in &m.elems { *count.entry(format!("{}: {}", kind_info(e.kind).0, e.name)).or_insert(0usize) += e.ranges.iter().map(|r| r.count).sum::<usize>() }
        let mut big: Vec<_> = count.into_iter().collect(); big.sort_by_key(|v| std::cmp::Reverse(v.1)); 
        let spaces: Vec<String> = m.spaces.iter().map(|s| format!("{{\"name\":{},\"storey\":{},\"y\":{:.2},\"h\":{:.2},\"c\":[{}]}}", q(&s.name), s.storey, s.level, s.height, s.corners.iter().map(|c| format!("{:.2},{:.2}", c.x, -c.y)).collect::<Vec<_>>().join(","))).collect();
        let doors: Vec<String> = m.doors.iter().map(|d| format!("[{},{},{:.2},{:.2},{:.2}]", d.a, d.b as i64, d.at.x, -d.at.y, d.width)).collect();
        let facts: Vec<String> = m.facts.iter().map(|f| format!("[{},{}]", q(&f.0), q(&f.1))).collect();
        let els: Vec<String> = big.iter().take(60).map(|e| format!("[{},{}]", q(&e.0), e.1)).collect(); 
        // what stops light and what gives it. Glass and water let it through
        let lin = |c: u32| [16, 8, 0].map(|k| { let v = (c >> k & 255) as f32/255.0; if v < 0.04045 { v/12.92 } else { ((v+0.055)/1.055).powf(2.4) } }); let mut tris = vec![];
        for (i, b) in m.bufs.iter().enumerate() { let name = MATS[i].1; if b.pos.is_empty() || name.contains("glass") || name.contains("water") { continue } let glow = match name { "lamp" => 70.0, "red light" | "green light" => 14.0, "amber light" => 24.0, "blue light" => 5.0, "violet light" => 9.0, "dusk light" => 3.2, "horizon light" => 3.0, "day light" => 8.0, "lava" => 9.0, _ => 0.0 }; let c = lin(MATS[i].2); let w = b.nrm.len()/(b.pos.len().max(3)/3);
            for (p, n) in b.pos.chunks(9).zip(b.nrm.chunks(w*3)) { let v = |k: usize| [p[k*3], p[k*3+2], -p[k*3+1]]; let mut q = [0.0f32; 3]; for k in 0..3 { q[0] += n[k*w] as f32; q[1] += n[k*w+2] as f32; q[2] -= n[k*w+1] as f32 } let l = (q[0]*q[0]+q[1]*q[1]+q[2]*q[2]).sqrt().max(1e-6); tris.push(light::Tri { p: [v(0), v(1), v(2)], n: q.map(|x| x/l), albedo: c.map(|x| x.min(0.82)), glow: c.map(|x| x*glow) }) } }
        let (mut a0, mut a1) = ([f32::MAX, lo[1].max(-3.0), f32::MAX], [f32::MIN, m.top as f32+1.5, f32::MIN]); for s in &m.spaces { for c in &s.corners { for (k, v) in [(0, c.x as f32), (2, -c.y as f32)] { a0[k] = a0[k].min(v-4.0); a1[k] = a1[k].max(v+4.0) } } }
        let t1 = std::time::Instant::now(); let scene = light::Scene::new(tris); let g = light::bake(&scene, a0, a1, if ask.contains("showroom") { 0.5 } else { 1.0 }, std::thread::available_parallelism().map_or(4, |n| n.get())); println!("  lit in {:.1} s", t1.elapsed().as_secs_f32());
        // every corner with its shade, material by material, all cores at it
        let t2 = std::time::Instant::now(); let mut dim: Vec<u8> = vec![]; let cores = std::thread::available_parallelism().map_or(4, |n| n.get());
        for (i, b) in m.bufs.iter().enumerate() { if b.pos.is_empty() { continue } let w = b.nrm.len()/(b.pos.len()/3); let many = b.pos.len()/9; let part = many.div_ceil(cores*8).max(1); let next = std::sync::atomic::AtomicUsize::new(0); let got: std::sync::Mutex<Vec<(usize, Vec<_>)>> = Default::default(); let plain = MATS[i].1 == "lamp" || MATS[i].1.contains("light") || MATS[i].1.contains("water");
            std::thread::scope(|q| for _ in 0..cores { q.spawn(|| loop { let j = next.fetch_add(1, std::sync::atomic::Ordering::Relaxed); if j*part >= many { break } let mut out = vec![];
                for t in j*part..((j+1)*part).min(many) { let c = [0, 1, 2].map(|k| { let v = t*3+k; let (p, n) = (&b.pos[v*3..v*3+3], &b.nrm[v*w..v*w+w]); ([p[0], p[2], -p[1]], [n[0] as i8, n[2] as i8, (n[1] as i8).wrapping_neg(), if w > 3 { n[3] as i8 } else { 0 }]) }); if plain { out.extend(c.map(|c| (c.0, c.1, 1.0f32))) } else { light::shade(&scene, c, &mut out) } } got.lock().unwrap().push((j, out)); }); });
            let mut got = got.into_inner().unwrap(); got.sort_by_key(|g| g.0); let from = dim.len();
            for c in got.into_iter().flat_map(|g| g.1) { for k in 0..3 { lo[k] = lo[k].min(c.0[k]); hi[k] = hi[k].max(c.0[k]); pos.extend(c.0[k].to_le_bytes()) } nrm.extend(c.1.map(|v| v as u8)); dim.push((c.2*255.0) as u8) }
            mats.push(format!("{{\"m\":{},\"c\":{},\"o\":{},\"n\":{}}}", q(MATS[i].1), MATS[i].2, from, dim.len()-from)) }
        let n = dim.len(); println!("  shaded in {:.1} s, {} triangles became {}", t2.elapsed().as_secs_f32(), m.bufs.iter().map(|b| b.pos.len()/9).sum::<usize>(), n/3);
        let half = |v: &Vec<[f32; 4]>| v.iter().flatten().flat_map(|v| light::half(*v).to_le_bytes()).collect::<Vec<u8>>(); let (la, sk) = (half(&g.lamps), half(&g.sky)); let doorways: Vec<String> = m.elems.iter().filter(|e| kind_info(e.kind).0 == "door").flat_map(|e| e.ranges.iter().map(move |r| format!("[{},{},{},{}]", q(&e.name), r.mat, r.start, r.count))).collect();
        let head = format!("{{\"seed\":{s},\"title\":{},\"verts\":{n},\"lo\":{lo:?},\"hi\":{hi:?},\"mats\":[{}],\"spaces\":[{}],\"doors\":[{}],\"facts\":[{}],\"elems\":[{}],\"leaves\":[{}],\"air\":{{\"lo\":{:?},\"n\":{:?},\"step\":{}}}}}\n", q(&m.title), mats.join(","), spaces.join(","), doors.join(","), facts.join(","), els.join(","), doorways.join(","), g.lo, g.n, g.step);
        let mut f = std::fs::File::create(format!("{}/{name}{s}.vit", a[1])).unwrap(); f.write_all(head.as_bytes()).unwrap(); f.write_all(&pos).unwrap(); f.write_all(&nrm).unwrap(); f.write_all(&la).unwrap(); f.write_all(&sk).unwrap(); f.write_all(&dim).unwrap();
        println!("{s}: {} | {} triangles, {} rooms, {} doors, {} levels, {ms} ms, box {lo:?} {hi:?}, broken rules {}", m.title, n/3, m.spaces.len(), m.doors.len(), m.storeys.len(), m.checks.iter().filter(|c| c.failed > 0).map(|c| c.rule).collect::<Vec<_>>().join(", "));
    }
}
