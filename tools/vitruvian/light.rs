// The light of a whole building, worked out once: how much arrives at every metre of air, from the lamps and from the sky apart,
// and from which side. Rays go through the real triangles; what they hit gives light on, three times over.
// No assumptions about rooms, so it serves any design. Included by pack.rs.
type V = [f32; 3];
fn sub(a: V, b: V) -> V { [a[0]-b[0], a[1]-b[1], a[2]-b[2]] }
fn dot(a: V, b: V) -> f32 { a[0]*b[0]+a[1]*b[1]+a[2]*b[2] }
fn cross(a: V, b: V) -> V { [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]] }
fn go(a: V, d: V, t: f32) -> V { [a[0]+d[0]*t, a[1]+d[1]*t, a[2]+d[2]*t] }
pub struct Tri { pub p: [V; 3], pub n: V, pub albedo: V, pub glow: V }
struct Node { lo: V, hi: V, a: u32, n: u32 } // n > 0: a leaf with n triangles from a; else children at a and a+1
pub struct Scene { tris: Vec<Tri>, nodes: Vec<Node> }
impl Scene {
    pub fn new(tris: Vec<Tri>) -> Scene {
        let mid: Vec<V> = tris.iter().map(|t| [0, 1, 2].map(|k| (t.p[0][k]+t.p[1][k]+t.p[2][k])/3.0)).collect(); let mut ids: Vec<u32> = (0..tris.len() as u32).collect(); let mut nodes = vec![Node { lo: [0.0; 3], hi: [0.0; 3], a: 0, n: 0 }]; let mut todo = vec![(0usize, 0usize, tris.len())];
        while let Some((at, from, to)) = todo.pop() {
            let (mut lo, mut hi, mut cl, mut ch) = ([f32::MAX; 3], [f32::MIN; 3], [f32::MAX; 3], [f32::MIN; 3]);
            for &i in &ids[from..to] { for k in 0..3 { for p in &tris[i as usize].p { lo[k] = lo[k].min(p[k]); hi[k] = hi[k].max(p[k]) } cl[k] = cl[k].min(mid[i as usize][k]); ch[k] = ch[k].max(mid[i as usize][k]) } }
            let n = to-from; let ax = (0..3).max_by(|&a, &b| (ch[a]-cl[a]).total_cmp(&(ch[b]-cl[b]))).unwrap(); let wide = ch[ax]-cl[ax];
            if n <= 4 || wide < 1e-6 { nodes[at] = Node { lo, hi, a: from as u32, n: n as u32 }; continue }
            // sixteen slices, cut where the surface to be searched is least
            const S: usize = 16; let slot = |i: u32| (((mid[i as usize][ax]-cl[ax])/wide*S as f32) as usize).min(S-1); let mut b = [([f32::MAX; 3], [f32::MIN; 3], 0usize); S];
            for &i in &ids[from..to] { let q = &mut b[slot(i)]; q.2 += 1; for p in &tris[i as usize].p { for k in 0..3 { q.0[k] = q.0[k].min(p[k]); q.1[k] = q.1[k].max(p[k]) } } }
            let area = |q: &([f32; 3], [f32; 3], usize)| { if q.2 == 0 { return 0.0 } let d = sub(q.1, q.0); (d[0]*d[1]+d[1]*d[2]+d[2]*d[0])*q.2 as f32 }; let join = |a: &mut (V, V, usize), q: &(V, V, usize)| { for k in 0..3 { a.0[k] = a.0[k].min(q.0[k]); a.1[k] = a.1[k].max(q.1[k]) } a.2 += q.2 };
            let none = ([f32::MAX; 3], [f32::MIN; 3], 0usize); let mut right = [0.0; S]; let mut acc = none; for s in (1..S).rev() { join(&mut acc, &b[s]); right[s] = area(&acc) } let mut acc = none; let (mut best, mut cut) = (f32::MAX, S/2); for s in 1..S { join(&mut acc, &b[s-1]); let c = area(&acc)+right[s]; if acc.2 > 0 && acc.2 < n && c < best { best = c; cut = s } }
            let (mut i, mut j) = (from, to); while i < j { if slot(ids[i]) < cut { i += 1 } else { j -= 1; ids.swap(i, j) } } if i == from || i == to { i = (from+to)/2 }
            let a = nodes.len(); nodes[at] = Node { lo, hi, a: a as u32, n: 0 }; for _ in 0..2 { nodes.push(Node { lo: [0.0; 3], hi: [0.0; 3], a: 0, n: 0 }) } todo.push((a, from, i)); todo.push((a+1, i, to));
        }
        let mut old: Vec<Option<Tri>> = tris.into_iter().map(Some).collect(); Scene { tris: ids.iter().map(|&i| old[i as usize].take().unwrap()).collect(), nodes }
    }
    /// the first triangle on the way, and how far; `any` stops at whatever is found first
    fn ray(&self, o: V, d: V, far: f32, any: bool) -> Option<(u32, f32)> {
        let inv = d.map(|v| 1.0/if v.abs() < 1e-9 { 1e-9 } else { v }); let mut stack = [0u32; 64]; let mut top = 1; let (mut t, mut hit) = (far, None);
        let bx = |n: &Node, t: f32| { let (mut a, mut b) = (0.0f32, t); for k in 0..3 { let (p, q) = ((n.lo[k]-o[k])*inv[k], (n.hi[k]-o[k])*inv[k]); a = a.max(p.min(q)); b = b.min(p.max(q)) } if a <= b { a } else { f32::MAX } };
        while top > 0 { top -= 1; let n = &self.nodes[stack[top] as usize]; if bx(n, t) == f32::MAX { continue }
            if n.n > 0 { for i in n.a..n.a+n.n { let q = &self.tris[i as usize].p; let (e, f) = (sub(q[1], q[0]), sub(q[2], q[0])); let h = cross(d, f); let det = dot(e, h); if det.abs() < 1e-12 { continue } let g = 1.0/det; let s = sub(o, q[0]); let u = g*dot(s, h); if !(0.0..=1.0).contains(&u) { continue } let r = cross(s, e); let v = g*dot(d, r); if v < 0.0 || u+v > 1.0 { continue } let k = g*dot(f, r); if k > 1e-4 && k < t { t = k; hit = Some((i, k)); if any { return hit } } } continue }
            let (a, b) = (n.a, n.a+1); let (p, q) = (bx(&self.nodes[a as usize], t), bx(&self.nodes[b as usize], t)); let (near, late) = if p <= q { (a, b) } else { (b, a) }; if p.max(q) < f32::MAX { stack[top] = late; top += 1 } if p.min(q) < f32::MAX { stack[top] = near; top += 1 } }
        hit
    }
}
impl Scene {
    /// how open the air is over a point of a surface, for as far as a big chair is wide. The side with more air is meant when the surface was turned inside out
    pub fn open(&self, p: V, n: V) -> f32 {
        let a = self.side(p, n); if a > 0.3 { return a } let b = self.side(p, n.map(|v| -v)); if b > a*1.6+0.1 { b } else { a }
    }
    fn side(&self, p: V, n: V) -> f32 {
        const N: usize = 20; const FAR: f32 = 1.3; let t = if n[1].abs() < 0.9 { [0.0, 1.0, 0.0] } else { [1.0, 0.0, 0.0] }; let u = cross(t, n); let l = dot(u, u).sqrt().max(1e-6); let u = u.map(|v| v/l); let v = cross(n, u); let o = go(p, n, 0.006); let mut all = 0.0;
        for i in 0..N { let r = ((i as f32+0.5)/N as f32).sqrt(); let a = i as f32*2.399_963; let (x, y, z) = (r*a.cos(), r*a.sin(), (1.0-r*r).max(0.0).sqrt()); let d = [0, 1, 2].map(|k| u[k]*x+v[k]*y+n[k]*z); all += match self.ray(o, d, FAR, false) { Some((t, k)) if self.tris[t as usize].glow == [0.0; 3] => (k/FAR).powf(0.7), _ => 1.0 } }
        all/N as f32
    }
}
type C = (V, [i8; 4], f32); // a corner: place, direction with tint, openness
/// cuts a triangle where the shade changes across it, so that a sofa has its shadow on a floor of one piece
pub fn shade(s: &Scene, t: [(V, [i8; 4]); 3], out: &mut Vec<C>) {
    let see = |c: (V, [i8; 4])| -> C { let n = [c.1[0] as f32, c.1[1] as f32, c.1[2] as f32]; let l = dot(n, n).sqrt().max(1e-6); (c.0, c.1, s.open(c.0, n.map(|v| v/l))) };
    let mid = |a: &C, b: &C| see(([0, 1, 2].map(|k| (a.0[k]+b.0[k])/2.0), a.1)); let mut todo = vec![(t.map(see), 0)];
    while let Some((q, deep)) = todo.pop() {
        let len = |a: &C, b: &C| { let d = sub(a.0, b.0); dot(d, d).sqrt() }; let l = [len(&q[0], &q[1]), len(&q[1], &q[2]), len(&q[2], &q[0])]; let k = (0..3).max_by(|&a, &b| l[a].total_cmp(&l[b])).unwrap();
        if l[k] < 0.16 || deep > 13 { out.extend(q); continue }
        let (a, b, c) = (q[k], q[(k+1)%3], q[(k+2)%3]); let m = mid(&a, &b); let flat = (m.2-(a.2+b.2)/2.0).abs() < 0.05 && (a.2-b.2).abs() < 0.12 && (c.2-m.2).abs() < 0.12;
        if flat && l[k] < 1.1 { out.extend(q); continue }
        todo.push(([a, m, c], deep+1)); todo.push(([m, b, c], deep+1));
    }
}
pub struct Grid { pub lo: V, pub n: [usize; 3], pub step: f32, pub lamps: Vec<[f32; 4]>, pub sky: Vec<[f32; 4]> }
/// lamps: red, green, blue and 1 where the air is open; sky: how much, then the side it all comes from, longer when it is more from one side
pub fn bake(s: &Scene, lo: V, hi: V, step: f32, threads: usize) -> Grid {
    let n = [0, 1, 2].map(|k| ((hi[k]-lo[k])/step).ceil() as usize+1); let all = n[0]*n[1]*n[2]; let place = |i: usize| -> V { [lo[0]+(i%n[0]) as f32*step, lo[1]+(i/n[0]%n[1]) as f32*step, lo[2]+(i/n[0]/n[1]) as f32*step] };
    // lamps near each other are one lamp
    let mut near: std::collections::BTreeMap<(i32, i32, i32, u8), ([f32; 3], f32, [f32; 3], [f32; 3])> = Default::default();
    for t in s.tris.iter().filter(|t| t.glow != [0.0; 3]) { let c = cross(sub(t.p[1], t.p[0]), sub(t.p[2], t.p[0])); let a = dot(c, c).sqrt()/2.0; let m = [0, 1, 2].map(|k| (t.p[0][k]+t.p[1][k]+t.p[2][k])/3.0); let side = (0..3).max_by(|&a, &b| t.n[a].abs().total_cmp(&t.n[b].abs())).unwrap(); let e = near.entry(((m[0]/0.7).floor() as i32, (m[1]/0.7).floor() as i32, (m[2]/0.7).floor() as i32, side as u8*2+(t.n[side] > 0.0) as u8)).or_default(); for k in 0..3 { e.0[k] += m[k]*a; e.2[k] += t.n[k]*a; e.3[k] += t.glow[k]*a } e.1 += a }
    let lamps: Vec<(V, V, V)> = near.values().filter(|e| e.1 > 0.0015).map(|e| (e.0.map(|v| v/e.1), { let l = dot(e.2, e.2).sqrt().max(1e-6); e.2.map(|v| v/l) }, e.3)).collect();
    const C: f32 = 6.0; let mut cells: std::collections::HashMap<(i32, i32, i32), Vec<u32>> = Default::default(); for (i, l) in lamps.iter().enumerate() { let r = ((l.2[0]+l.2[1]+l.2[2])/3.0/0.02).sqrt().min(26.0); let f = |v: f32| (v/C).floor() as i32; for x in f(l.0[0]-r)..=f(l.0[0]+r) { for y in f(l.0[1]-r)..=f(l.0[1]+r) { for z in f(l.0[2]-r)..=f(l.0[2]+r) { cells.entry((x, y, z)).or_default().push(i as u32) } } } }
    println!("  {} triangles, {} lamps, {} points of air", s.tris.len(), lamps.len(), all);
    const N: usize = 72; let dirs: Vec<V> = (0..N).map(|i| { let y = 1.0-2.0*(i as f32+0.5)/N as f32; let r = (1.0-y*y).sqrt(); let a = i as f32*2.399_963; [r*a.cos(), y, r*a.sin()] }).collect(); let solid = 4.0*std::f32::consts::PI/N as f32;
    struct Probe { lamp: V, sky: f32, dir: V, hits: Vec<(u32, f32)>, open: bool, spin: f32 }
    let turn = |d: V, a: f32| -> V { let (s, c) = a.sin_cos(); [d[0]*c-d[2]*s, d[1], d[0]*s+d[2]*c] };
    let part = all.div_ceil(threads*16); let next = std::sync::atomic::AtomicUsize::new(0); let out: std::sync::Mutex<Vec<(usize, Vec<Probe>)>> = Default::default();
    std::thread::scope(|q| for _ in 0..threads { q.spawn(|| loop { let j = next.fetch_add(1, std::sync::atomic::Ordering::Relaxed); if j*part >= all { break }
        let v: Vec<Probe> = (j*part..((j+1)*part).min(all)).map(|i| { let p = place(i); let spin = (i as f32*0.618_034).fract()*6.283; let (mut hits, mut back) = (Vec::with_capacity(N), 0); let (mut lamp, mut sky, mut dir) = ([0.0; 3], 0.0, [0.0; 3]);
            for &d in &dirs { let d = turn(d, spin); match s.ray(p, d, 400.0, false) { None => { hits.push((u32::MAX, 0.0)); if d[1] > -0.02 { let g = (0.45+0.55*d[1].max(0.0))*solid; sky += g; for k in 0..3 { dir[k] += d[k]*g*0.3 } } } Some((t, k)) => { if dot(s.tris[t as usize].n, d) > 0.0 { back += 1 } hits.push((t, k)) } } }
            let open = back*10 < N*3; if open { let f = |v: f32| (v/C).floor() as i32; if let Some(l) = cells.get(&(f(p[0]), f(p[1]), f(p[2]))) { for &k in l { let (c, m, g) = &lamps[k as usize]; let v = sub(*c, p); let d2 = dot(v, v).max(0.06); let r = d2.sqrt(); let u = v.map(|x| x/r); let cos = -dot(u, *m); if cos <= 0.02 { continue } let e = cos/d2; if (g[0]+g[1]+g[2])*e < 0.01 { continue } if s.ray(p, u, (r-0.05).max(0.01), true).is_some_and(|h| s.tris[h.0 as usize].glow == [0.0; 3]) { continue } for k in 0..3 { lamp[k] += g[k]*e; dir[k] += u[k]*e*(g[0]+g[1]+g[2])/3.0 } } } }
            Probe { lamp, sky, dir, hits, open, spin } }).collect(); out.lock().unwrap().push((j, v)); }); });
    let mut v = out.into_inner().unwrap(); v.sort_by_key(|p| p.0); let probes: Vec<Probe> = v.into_iter().flat_map(|p| p.1).collect();
    let mut grid = Grid { lo, n, step, lamps: probes.iter().map(|p| [p.lamp[0], p.lamp[1], p.lamp[2], p.open as u8 as f32]).collect(), sky: probes.iter().map(|p| [p.sky, p.dir[0], p.dir[1], p.dir[2]]).collect() };
    fill(&mut grid);
    for _ in 0..3 { let was = &grid; let next = std::sync::atomic::AtomicUsize::new(0); let out: std::sync::Mutex<Vec<(usize, Vec<([f32; 4], [f32; 4])>)>> = Default::default();
        std::thread::scope(|q| for _ in 0..threads { q.spawn(|| loop { let j = next.fetch_add(1, std::sync::atomic::Ordering::Relaxed); if j*part >= all { break }
            let v = (j*part..((j+1)*part).min(all)).map(|i| { let q = &probes[i]; let (mut lamp, mut sky, mut dir) = (q.lamp, q.sky, q.dir); if q.open { let p = place(i); for (&(t, far), &d) in q.hits.iter().zip(&dirs) { if t == u32::MAX { continue } let d = turn(d, q.spin); let t = &s.tris[t as usize]; let n = if dot(t.n, d) > 0.0 { t.n.map(|v| -v) } else { t.n }; let (e, k) = was.at(go(go(p, d, far), n, step*0.55), n); for c in 0..3 { let l = e[c]*t.albedo[c]/std::f32::consts::PI*solid; lamp[c] += l; dir[c] += d[c]*l } let g = k*(t.albedo[0]+t.albedo[1]+t.albedo[2])/3.0/std::f32::consts::PI*solid; sky += g; for c in 0..3 { dir[c] += d[c]*g*0.3 } } }
                ([lamp[0], lamp[1], lamp[2], q.open as u8 as f32], [sky, dir[0], dir[1], dir[2]]) }).collect(); out.lock().unwrap().push((j, v)); }); });
        let mut v = out.into_inner().unwrap(); v.sort_by_key(|p| p.0); let (a, b): (Vec<_>, Vec<_>) = v.into_iter().flat_map(|p| p.1).unzip(); grid.lamps = a; grid.sky = b; fill(&mut grid); }
    for i in 0..all { let q = &mut grid.sky[i]; let l = &grid.lamps[i]; let w = (l[0]+l[1]+l[2])/3.0+q[0]*0.3; for k in 1..4 { q[k] = if w > 1e-6 { q[k]/w } else { 0.0 } } } grid
}
/// inside a wall there is no light: such points take what the open air beside them has, so that nothing dark shows through
fn fill(g: &mut Grid) { let n = g.n; for _ in 0..2 { let was: Vec<f32> = g.lamps.iter().map(|l| l[3]).collect(); let (l0, s0) = (g.lamps.clone(), g.sky.clone()); for i in 0..was.len() { if was[i] > 0.0 { continue } let c = [i%n[0], i/n[0]%n[1], i/n[0]/n[1]]; let (mut a, mut b, mut w) = ([0.0; 4], [0.0; 4], 0.0); for (k, s) in [1, n[0], n[0]*n[1]].into_iter().enumerate() { for up in [false, true] { if if up { c[k]+1 >= n[k] } else { c[k] == 0 } { continue } let j = if up { i+s } else { i-s }; if was[j] > 0.0 { for q in 0..4 { a[q] += l0[j][q]; b[q] += s0[j][q] } w += 1.0 } } } if w > 0.0 { for q in 0..3 { g.lamps[i][q] = a[q]/w } g.lamps[i][3] = 0.5; for q in 0..4 { g.sky[i][q] = b[q]/w } } } } }
impl Grid {
    /// light on a surface that looks along n, while the sides are still weighed sums
    fn at(&self, p: V, n: V) -> (V, f32) { let f = [0, 1, 2].map(|k| ((p[k]-self.lo[k])/self.step).clamp(0.0, (self.n[k]-1) as f32-0.001)); let i = f.map(|v| v as usize); let u = [0, 1, 2].map(|k| f[k]-i[k] as f32); let (mut l, mut s) = ([0.0; 4], [0.0; 4]); let mut all = 0.0;
        for c in 0..8 { let b = [c&1, c>>1&1, c>>2]; let j = i[0]+b[0]+(i[1]+b[1])*self.n[0]+(i[2]+b[2])*self.n[0]*self.n[1]; let mut w = 1.0; for k in 0..3 { w *= if b[k] == 1 { u[k] } else { 1.0-u[k] } } if self.lamps[j][3] <= 0.0 { continue } all += w; for k in 0..4 { l[k] += self.lamps[j][k]*w; s[k] += self.sky[j][k]*w } }
        if all < 0.05 { return ([0.0; 3], 0.0) } let w = (l[0]+l[1]+l[2])/3.0+s[0]*0.3; let d = [s[1], s[2], s[3]]; let m = dot(d, d).sqrt(); let one = if w > 1e-9 { (m/w).min(1.0) } else { 0.0 }; let k = ((1.0-one)*0.25+one*if m > 1e-9 { (dot(d, n)/m).max(0.0) } else { 0.0 })/all; ([l[0]*k, l[1]*k, l[2]*k], s[0]*k) }
}
/// a small float, as graphics cards read it
pub fn half(v: f32) -> u16 { let v = v.clamp(-60000.0, 60000.0); let b = v.to_bits(); let s = (b >> 16 & 0x8000) as u16; let e = (b >> 23 & 255) as i32-112; if e <= 0 { return s } s|((e as u16) << 10)|(b >> 13 & 1023) as u16 }
