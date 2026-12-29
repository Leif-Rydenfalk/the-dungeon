//! Native Blood `0.0.23` engine kernel FFI bridge (`libdungeon_kernel.a`) with
//! a bit-exact pure-Rust fallback.
//!
//! When `server/build.rs` detects a target-matching `libdungeon_kernel.a`,
//! `#[cfg(has_blood_kernel)]` links the zero-allocation Blood C-ABI staticlib
//! (`dk_probe_diffuse_64`, `dk_pack_probes_u8_64`, `dk_mass_sd`,
//! `dk_crosses_any_door`, `dk_rng_next_u64`, `dk_next_seed_candidate`,
//! `dk_mine_ore_fragments`, `dk_eval_field`, `dk_eval_solid`,
//! `dk_ray_march_chunk`). When absent (e.g. cross-compilation in CI), the
//! exact Rust fallback in `fallback` executes transparently.
#![allow(dead_code)]

#[repr(C)]
#[derive(Copy, Clone, Debug, PartialEq)]
pub struct Vec3 {
    pub x: f32,
    pub y: f32,
    pub z: f32,
}

impl Vec3 {
    #[inline]
    pub const fn new(x: f32, y: f32, z: f32) -> Self {
        Self { x, y, z }
    }

    #[inline]
    pub const fn from_array(v: [f32; 3]) -> Self {
        Self { x: v[0], y: v[1], z: v[2] }
    }
}

#[repr(C)]
#[derive(Copy, Clone, Debug, PartialEq)]
pub struct Prim {
    pub x0: f32,
    pub x1: f32,
    pub y0: f32,
    pub y1: f32,
    pub z0: f32,
    pub z1: f32,
    pub rt: f32,
    pub ax: u8,
    pub m0: u8,
    pub m1: u8,
    pub m2: u8,
}

#[repr(C)]
#[derive(Copy, Clone, Debug, PartialEq)]
pub struct Solid {
    pub x0: f32,
    pub x1: f32,
    pub y0: f32,
    pub y1: f32,
    pub z0: f32,
    pub z1: f32,
    pub r: f32,
    pub m: u8,
    pub pad0: u8,
    pub pad1: u8,
    pub pad2: u8,
}

#[repr(C)]
#[derive(Copy, Clone, Debug, PartialEq)]
pub struct Mass {
    pub k: i32,
    pub b0: f32,
    pub b1: f32,
    pub b2: f32,
    pub b3: f32,
    pub b4: f32,
    pub b5: f32,
    pub p0: f32,
    pub p1: f32,
    pub p2: f32,
    pub p3: f32,
    pub p4: f32,
    pub m: u8,
    pub pad0: u8,
    pub pad1: u8,
    pub pad2: u8,
}

#[repr(C)]
#[derive(Copy, Clone, Debug, PartialEq)]
pub struct TubeSample {
    pub x: f32,
    pub y: f32,
    pub z: f32,
    pub radius: f32,
}

#[repr(C)]
#[derive(Copy, Clone, Debug, PartialEq)]
pub struct DoorBox {
    pub x0: f32,
    pub x1: f32,
    pub y0: f32,
    pub y1: f32,
    pub z0: f32,
    pub z1: f32,
    pub closed: u8,
    pub pad0: u8,
    pub pad1: u8,
    pub pad2: u8,
}

#[repr(C)]
#[derive(Copy, Clone, Debug, PartialEq)]
pub struct FieldSample {
    pub dist: f32,
    pub mat: u8,
    pub pad0: u8,
    pub pad1: u8,
    pub pad2: u8,
}

#[repr(C)]
#[derive(Copy, Clone, Debug, PartialEq)]
pub struct RayHit {
    pub t: f32,
    pub mat: u8,
    pub status: u8,
    pub pad0: u8,
    pub pad1: u8,
}

const _: () = {
    assert!(core::mem::size_of::<Vec3>() == 12);
    assert!(core::mem::size_of::<Prim>() == 32);
    assert!(core::mem::size_of::<Solid>() == 32);
    assert!(core::mem::size_of::<Mass>() == 52);
    assert!(core::mem::size_of::<TubeSample>() == 16);
    assert!(core::mem::size_of::<DoorBox>() == 28);
    assert!(core::mem::size_of::<FieldSample>() == 8);
    assert!(core::mem::size_of::<RayHit>() == 8);
};

#[cfg(has_blood_kernel)]
extern "C" {
    fn dk_mass_sd(m: *const Mass, q: Vec3) -> f32;
    fn dk_eval_field(
        p: Vec3,
        prims_ptr: *const Prim,
        prims_len: usize,
        masses_ptr: *const Mass,
        masses_len: usize,
    ) -> FieldSample;
    fn dk_eval_solid(p: Vec3, solids_ptr: *const Solid, solids_len: usize) -> u8;
    fn dk_ray_march_chunk(
        cx: i32,
        cy: i32,
        cz: i32,
        voxels_ptr: *const u8,
        voxels_len: usize,
        sub: u64,
        origin: Vec3,
        dir: Vec3,
        t_start: f32,
        max_t: f32,
        step: f32,
    ) -> RayHit;
    fn dk_crosses_any_door(
        a: Vec3,
        b: Vec3,
        doors_ptr: *const DoorBox,
        doors_len: usize,
    ) -> u8;
    fn dk_probe_diffuse_64(probes_ptr: *mut f32, probes_len: usize) -> u32;
    fn dk_pack_probes_u8_64(
        probes_ptr: *const f32,
        probes_len: usize,
        out_rgb_ptr: *mut u8,
        out_rgb_len: usize,
    ) -> u32;
    fn dk_rng_next_u64(state: u64) -> u64;
    fn dk_next_seed_candidate(seed: u64) -> u64;
    fn dk_mine_ore_fragments(
        total_ore: i64,
        before_hp: i64,
        after_hp: i64,
        out_frags_ptr: *mut i64,
        out_frags_len: usize,
    ) -> u32;
    fn blood_last_trap_code() -> i32;
}

/// True when linked against the native Blood `0.0.23` static library.
#[inline]
pub const fn is_native_blood() -> bool {
    cfg!(has_blood_kernel)
}

#[inline]
pub const fn backend_name() -> &'static str {
    if cfg!(has_blood_kernel) {
        "blood-0.0.23-ffi"
    } else {
        "rust-fallback"
    }
}

#[inline]
pub fn last_trap_code() -> i32 {
    #[cfg(has_blood_kernel)]
    {
        unsafe { blood_last_trap_code() }
    }
    #[cfg(not(has_blood_kernel))]
    {
        0
    }
}

#[inline]
fn slice_ptr<T>(s: &[T]) -> (*const T, usize) {
    if s.is_empty() {
        (core::ptr::null(), 0)
    } else {
        (s.as_ptr(), s.len())
    }
}

/// 3-pass 6-neighbor diffusion over a 4x4x4 = 64 RGB light probe grid (192 floats).
#[inline]
pub fn probe_diffuse_64(probes: &mut [f32; 192]) -> u32 {
    #[cfg(has_blood_kernel)]
    {
        unsafe { dk_probe_diffuse_64(probes.as_mut_ptr(), probes.len()) }
    }
    #[cfg(not(has_blood_kernel))]
    {
        fallback::probe_diffuse_64(probes)
    }
}

/// Encode 64 HDR RGB probes (192 floats) into 192 gamma-2 bytes.
#[inline]
pub fn pack_probes_u8_64(probes: &[f32; 192], out_rgb: &mut [u8; 192]) -> u32 {
    #[cfg(has_blood_kernel)]
    {
        unsafe {
            dk_pack_probes_u8_64(
                probes.as_ptr(),
                probes.len(),
                out_rgb.as_mut_ptr(),
                out_rgb.len(),
            )
        }
    }
    #[cfg(not(has_blood_kernel))]
    {
        fallback::pack_probes_u8_64(probes, out_rgb)
    }
}

/// Axis-aligned box signed distance (negative inside, positive outside).
#[inline]
pub fn box_sdf(bounds: [f32; 6], q: Vec3) -> f32 {
    let m = Mass {
        k: 0,
        b0: bounds[0],
        b1: bounds[1],
        b2: bounds[2],
        b3: bounds[3],
        b4: bounds[4],
        b5: bounds[5],
        p0: 0.0,
        p1: 0.0,
        p2: 0.0,
        p3: 0.0,
        p4: 0.0,
        m: 0,
        pad0: 0,
        pad1: 0,
        pad2: 0,
    };
    mass_sd(&m, q)
}

/// Signed distance to any of the 16 architectural `Mass` shapes (`k = 0..=15`).
#[inline]
pub fn mass_sd(m: &Mass, q: Vec3) -> f32 {
    #[cfg(has_blood_kernel)]
    {
        unsafe { dk_mass_sd(m as *const Mass, q) }
    }
    #[cfg(not(has_blood_kernel))]
    {
        fallback::mass_sd(m, q)
    }
}

/// Ray-segment vs single axis-aligned slab intersection test (`t in [0, 1]`).
#[inline]
pub fn ray_slab(a: Vec3, b: Vec3, bounds: [f32; 6]) -> bool {
    let door = [DoorBox {
        x0: bounds[0],
        x1: bounds[1],
        y0: bounds[2],
        y1: bounds[3],
        z0: bounds[4],
        z1: bounds[5],
        closed: 1,
        pad0: 0,
        pad1: 0,
        pad2: 0,
    }];
    crosses_any_door(a, b, &door)
}

/// Ray-segment vs closed door AABB slab test matching `loot::crosses_door`.
#[inline]
pub fn crosses_any_door(a: Vec3, b: Vec3, doors: &[DoorBox]) -> bool {
    #[cfg(has_blood_kernel)]
    {
        let (dp, dl) = slice_ptr(doors);
        unsafe { dk_crosses_any_door(a, b, dp, dl) != 0 }
    }
    #[cfg(not(has_blood_kernel))]
    {
        fallback::crosses_any_door(a, b, doors)
    }
}

/// Exact XorShift64 step matching `gen::Rng::f` (`dk_rng_next_u64`).
#[inline]
pub fn rng_next_u64(state: u64) -> u64 {
    #[cfg(has_blood_kernel)]
    {
        unsafe { dk_rng_next_u64(state) }
    }
    #[cfg(not(has_blood_kernel))]
    {
        fallback::rng_next_u64(state)
    }
}

/// Deterministic LCG seed stepper matching `gen::good_seed` (`dk_next_seed_candidate`).
#[inline]
pub fn next_seed_candidate(seed: u64) -> u64 {
    #[cfg(has_blood_kernel)]
    {
        unsafe { dk_next_seed_candidate(seed) }
    }
    #[cfg(not(has_blood_kernel))]
    {
        fallback::next_seed_candidate(seed)
    }
}

/// SplitMix64 mixing step for deterministic seed derivation across subsystems.
#[inline]
pub fn splitmix64(x: u64) -> u64 {
    let mut z = x.wrapping_add(0x9E37_79B9_7F4A_7C15);
    z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
    z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
    z ^ (z >> 31)
}

/// Exact integer ore fragment conservation matching `loot::fragments`.
#[inline]
pub fn mine_ore_fragments(
    total_ore: i64,
    before_hp: i64,
    after_hp: i64,
    out_frags: &mut [i64],
) -> u32 {
    #[cfg(has_blood_kernel)]
    {
        let (ptr, len) = if out_frags.is_empty() {
            (core::ptr::null_mut(), 0)
        } else {
            (out_frags.as_mut_ptr(), out_frags.len())
        };
        unsafe { dk_mine_ore_fragments(total_ore, before_hp, after_hp, ptr, len) }
    }
    #[cfg(not(has_blood_kernel))]
    {
        fallback::mine_ore_fragments(total_ore, before_hp, after_hp, out_frags)
    }
}

#[inline]
pub fn eval_field(p: Vec3, prims: &[Prim], masses: &[Mass]) -> FieldSample {
    #[cfg(has_blood_kernel)]
    {
        let (pp, pl) = slice_ptr(prims);
        let (mp, ml) = slice_ptr(masses);
        unsafe { dk_eval_field(p, pp, pl, mp, ml) }
    }
    #[cfg(not(has_blood_kernel))]
    {
        fallback::eval_field(p, prims, masses)
    }
}

#[inline]
pub fn eval_solid(p: Vec3, solids: &[Solid]) -> u8 {
    #[cfg(has_blood_kernel)]
    {
        let (sp, sl) = slice_ptr(solids);
        unsafe { dk_eval_solid(p, sp, sl) }
    }
    #[cfg(not(has_blood_kernel))]
    {
        fallback::eval_solid(p, solids)
    }
}

#[inline]
pub fn ray_march_chunk(
    cx: i32,
    cy: i32,
    cz: i32,
    voxels: &[u8; 32768],
    sub: u64,
    origin: Vec3,
    dir: Vec3,
    t_start: f32,
    max_t: f32,
    step: f32,
) -> RayHit {
    #[cfg(has_blood_kernel)]
    {
        unsafe {
            dk_ray_march_chunk(
                cx,
                cy,
                cz,
                voxels.as_ptr(),
                voxels.len(),
                sub,
                origin,
                dir,
                t_start,
                max_t,
                step,
            )
        }
    }
    #[cfg(not(has_blood_kernel))]
    {
        fallback::ray_march_chunk(cx, cy, cz, voxels, sub, origin, dir, t_start, max_t, step)
    }
}

/// Bit-exact Rust fallback mirrors of the Blood `0.0.23` kernel algorithms.
/// Always compiled so tests verify live FFI parity directly against this module.
pub mod fallback {
    use super::*;

    const EPS_DENOM: f32 = 1.0e-6;

    #[inline]
    fn finite_or(x: f32, fallback: f32) -> f32 {
        if x.is_finite() { x } else { fallback }
    }

    #[inline]
    fn safe_pos(x: f32) -> f32 {
        let v = x.abs();
        if v > EPS_DENOM && v.is_finite() { v } else { EPS_DENOM }
    }

    #[inline]
    fn safe_div(num: f32, den: f32) -> f32 {
        if den.abs() > EPS_DENOM && den.is_finite() { num / den } else { 0.0 }
    }

    #[inline]
    fn fast_hypot(a: f32, b: f32) -> f32 {
        (a * a + b * b).sqrt()
    }

    #[inline]
    fn vec3_finite(v: Vec3) -> bool {
        v.x.is_finite() && v.y.is_finite() && v.z.is_finite()
    }

    #[inline]
    fn oval_sd(u: f32, v: f32, a: f32, b: f32) -> f32 {
        let sa = safe_pos(a);
        let sb = safe_pos(b);
        let ua = u / sa;
        let vb = v / sb;
        let p = fast_hypot(ua, vb);
        let q = fast_hypot(ua / sa, vb / sb);
        if q < 1.0e-4 {
            -sa.min(sb)
        } else {
            finite_or(p * (p - 1.0) / q, 0.0)
        }
    }

    #[inline]
    pub fn mass_sd(m: &Mass, q: Vec3) -> f32 {
        if !vec3_finite(q) {
            return 1.0e6;
        }
        let cx = (m.b0 + m.b1) * 0.5;
        let cy = (m.b2 + m.b3) * 0.5;
        let cz = (m.b4 + m.b5) * 0.5;

        let hx = (m.b1 - m.b0) * 0.5;
        let hy = (m.b3 - m.b2) * 0.5;
        let hz = (m.b5 - m.b4) * 0.5;

        let dx = q.x - cx;
        let dy = q.y - cy;
        let dz = q.z - cz;

        let ex = dx.abs() - hx;
        let ey = dy.abs() - hy;
        let ez = dz.abs() - hz;
        let bx = ex.max(ey).max(ez);

        let res = match m.k {
            1 => {
                let u = if m.p0 == 0.0 { q.z } else { q.x };
                let a = (u - m.p1).abs() - m.p2 + m.p4;
                let v = q.y - m.p3 + m.p4;
                let arch = fast_hypot(a.max(0.0), v.max(0.0)) + a.max(v).min(0.0) - m.p4;
                bx.max(-arch)
            }
            2 => (fast_hypot(dx, dz) - hx).max(ey),
            3 => {
                let shx = safe_pos(hx);
                let shy = safe_pos(hy);
                let shz = safe_pos(hz);
                let nx = dx / shx;
                let ny = dy / shy;
                let nz = dz / shz;
                let mn = hx.min(hy).min(hz);
                (nx * nx + ny * ny + nz * nz).sqrt() * mn - mn
            }
            4 => {
                if m.p0 == 0.0 {
                    (fast_hypot(dz, dy) - hy).max(ex)
                } else {
                    (fast_hypot(dx, dy) - hy).max(ez)
                }
            }
            5 => {
                let u = if m.p0 == 0.0 { dx } else { dz };
                let l = if m.p0 == 0.0 { hx } else { hz };
                let sl = safe_pos(l);
                let t = (u * m.p1 / sl + 1.0) * 0.5;
                let slope_den = (sl * sl + hy * hy).sqrt();
                bx.max((q.y - m.b2 - t * hy * 2.0) * sl / safe_pos(slope_den))
            }
            6 => {
                let r = fast_hypot(dx, dz);
                let ring = (r - hx).max(hx - m.p0 - r).max(ey);
                let f = dx * m.p1 + dz * m.p2;
                let s = (dx * m.p2 - dz * m.p1).abs();
                let cut = (-f).max(s - m.p3).max(q.y - m.p4);
                ring.max(-cut)
            }
            7 => {
                let ax = m.p0 as i32;
                let (di, dj, dk) = if ax == 0 {
                    (dx, dy, dz)
                } else if ax == 1 {
                    (dy, dz, dx)
                } else {
                    (dz, dx, dy)
                };
                let (hi, hj, hk) = if ax == 0 {
                    (hx, hy, hz)
                } else if ax == 1 {
                    (hy, hz, hx)
                } else {
                    (hz, hx, hy)
                };
                let ei = if ax == 0 { ex } else if ax == 1 { ey } else { ez };
                let shi = safe_pos(hi);
                let t = (di * m.p1 / shi + 1.0) * 0.5;
                let w = hj.min(hk);
                let l = hi * 2.0;
                let den = safe_pos((l * l + w * w).sqrt());
                ((fast_hypot(dj, dk) - w * (1.0 - t)) * l / den).max(ei)
            }
            8 => {
                let ax = m.p0 as i32;
                let (di, dj, dk) = if ax == 0 {
                    (dx, dy, dz)
                } else if ax == 1 {
                    (dy, dz, dx)
                } else {
                    (dz, dx, dy)
                };
                let (hj, hk) = if ax == 0 {
                    (hy, hz)
                } else if ax == 1 {
                    (hz, hx)
                } else {
                    (hx, hy)
                };
                fast_hypot(fast_hypot(dj, dk) - (hj.min(hk) - m.p1), di) - m.p1
            }
            9 => {
                let shx = safe_pos(hx);
                let shy = safe_pos(hy);
                let shz = safe_pos(hz);
                let inv_sq = 1.0 / (shx * shx) + 1.0 / (shy * shy) + 1.0 / (shz * shz);
                let l = 1.0 / safe_pos(inv_sq.sqrt());
                (dx.abs() / shx + dy.abs() / shy + dz.abs() / shz - 1.0) * l
            }
            10 => {
                let shy = safe_pos(hy);
                let a = dy / shy * m.p0 * 0.5;
                let (s, c) = a.sin_cos();
                let r = 0.7072;
                let rx = (dx * c - dz * s).abs() - hx * r;
                let rz = (dx * s + dz * c).abs() - hz * r;
                (rx.max(rz) * 0.85).max(ey)
            }
            11 => bx.max(m.p3 - q.x * m.p0 - q.y * m.p1 - q.z * m.p2),
            12 => {
                let ax = m.p0 as i32;
                let u = if ax == 0 { q.z } else { q.x };
                let v = if ax == 1 { q.z } else { q.y };
                bx.max(-oval_sd(u - m.p1, v - m.p2, m.p3, m.p4))
            }
            13 => {
                let x = dx;
                let y = q.y - m.p0;
                let z = dz;
                let sp1 = safe_pos(m.p1);
                let sp2 = safe_pos(m.p2);
                let sp3 = safe_pos(m.p3);
                let x1 = x / sp1;
                let y1 = y / sp2;
                let z1 = z / sp3;
                let a = (x1 * x1 + y1 * y1 + z1 * z1).sqrt();
                let x2 = x1 / sp1;
                let y2 = y1 / sp2;
                let z2 = z1 / sp3;
                let b = (x2 * x2 + y2 * y2 + z2 * z2).sqrt();
                let cav = if b < 1.0e-4 {
                    sp1.min(sp2).min(sp3)
                } else {
                    -a * (a - 1.0) / b
                };
                bx.max(cav)
            }
            14 => {
                let y = q.y - m.p0;
                let d1 = -oval_sd(dx, y, m.p1, m.p2);
                let d2 = -oval_sd(dz, y, m.p3, m.p2);
                bx.max(d1).max(d2)
            }
            15 => {
                let u = if m.p0 == 0.0 { q.x } else { q.z };
                let period = safe_pos(m.p3);
                let k = core::f32::consts::TAU / period;
                let wave = m.p1 + m.p2 * (u * k + m.p4 * core::f32::consts::TAU).sin() - q.y;
                let pk = m.p2 * k;
                let norm_f = (1.0 + pk * pk).sqrt();
                bx.max(safe_div(wave, norm_f))
            }
            _ => bx,
        };
        finite_or(res, 1.0e6)
    }

    pub fn probe_diffuse_64(probes: &mut [f32; 192]) -> u32 {
        let mut old = [0.0f32; 192];
        const DX: [i32; 6] = [1, -1, 0, 0, 0, 0];
        const DY: [i32; 6] = [0, 0, 1, -1, 0, 0];
        const DZ: [i32; 6] = [0, 0, 0, 0, 1, -1];

        for _ in 0..3 {
            old.copy_from_slice(probes);
            for i in 0..64usize {
                let base = i * 3;
                if old[base] < 0.0 {
                    let x = (i & 3) as i32;
                    let z = ((i >> 2) & 3) as i32;
                    let y = (i >> 4) as i32;
                    let (mut sr, mut sg, mut sb, mut cnt) = (0.0f32, 0.0f32, 0.0f32, 0.0f32);
                    for dir in 0..6 {
                        let nx = x + DX[dir];
                        let ny = y + DY[dir];
                        let nz = z + DZ[dir];
                        if (nx | ny | nz) >= 0 && nx <= 3 && ny <= 3 && nz <= 3 {
                            let nb = ((nx + ((nz + (ny << 2)) << 2)) * 3) as usize;
                            if old[nb] >= 0.0 {
                                sr += old[nb];
                                sg += old[nb + 1];
                                sb += old[nb + 2];
                                cnt += 1.0;
                            }
                        }
                    }
                    if cnt > 0.0 {
                        let inv_c = 1.0f32 / cnt;
                        probes[base] = sr * inv_c;
                        probes[base + 1] = sg * inv_c;
                        probes[base + 2] = sb * inv_c;
                    }
                }
            }
        }
        let mut valid = 0u32;
        for p in 0..64usize {
            if probes[p * 3] >= 0.0 {
                valid += 1;
            }
        }
        valid
    }

    pub fn pack_probes_u8_64(probes: &[f32; 192], out_rgb: &mut [u8; 192]) -> u32 {
        for i in 0..192usize {
            let v = probes[i];
            let clamped = if v.is_finite() && v > 0.0 { v } else { 0.0 };
            let scaled = (clamped * 0.16666667f32).sqrt() * 255.0f32;
            let capped = if scaled > 255.0 { 255.0 } else { scaled };
            out_rgb[i] = (capped as u32).min(255) as u8;
        }
        192
    }

    pub fn crosses_any_door(a: Vec3, b: Vec3, doors: &[DoorBox]) -> bool {
        if !vec3_finite(a) || !vec3_finite(b) {
            return true;
        }
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        let dz = b.z - a.z;
        for d in doors {
            if d.closed == 0 {
                continue;
            }
            let (mut enter, mut exit) = (0.0f32, 1.0f32);
            let mut hit = true;
            if dx == 0.0 {
                if a.x < d.x0 || a.x > d.x1 {
                    hit = false;
                }
            } else {
                let u = (d.x0 - a.x) / dx;
                let v = (d.x1 - a.x) / dx;
                enter = enter.max(u.min(v));
                exit = exit.min(u.max(v));
                if enter > exit {
                    hit = false;
                }
            }
            if hit {
                if dy == 0.0 {
                    if a.y < d.y0 || a.y > d.y1 {
                        hit = false;
                    }
                } else {
                    let u = (d.y0 - a.y) / dy;
                    let v = (d.y1 - a.y) / dy;
                    enter = enter.max(u.min(v));
                    exit = exit.min(u.max(v));
                    if enter > exit {
                        hit = false;
                    }
                }
            }
            if hit {
                if dz == 0.0 {
                    if a.z < d.z0 || a.z > d.z1 {
                        hit = false;
                    }
                } else {
                    let u = (d.z0 - a.z) / dz;
                    let v = (d.z1 - a.z) / dz;
                    enter = enter.max(u.min(v));
                    exit = exit.min(u.max(v));
                    if enter > exit {
                        hit = false;
                    }
                }
            }
            if hit {
                return true;
            }
        }
        false
    }

    #[inline]
    pub fn rng_next_u64(mut s: u64) -> u64 {
        s ^= s << 13;
        s ^= s >> 7;
        s ^= s << 17;
        s
    }

    #[inline]
    pub fn next_seed_candidate(s: u64) -> u64 {
        s.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407) >> 32
    }

    pub fn mine_ore_fragments(
        total_ore: i64,
        before_hp: i64,
        after_hp: i64,
        out_frags: &mut [i64],
    ) -> u32 {
        if total_ore <= 0 || out_frags.is_empty() {
            return 0;
        }
        let c_before = (before_hp.clamp(0, 60) + 4) / 5;
        let c_after = (after_hp.clamp(0, 60) + 4) / 5;
        if c_after >= c_before {
            return 0;
        }
        let mut written = 0usize;
        for j in c_after..c_before {
            let val = (total_ore * (j + 1)) / 12 - (total_ore * j) / 12;
            if val > 0 && written < out_frags.len() {
                out_frags[written] = val;
                written += 1;
            }
        }
        written as u32
    }

    pub fn eval_field(p: Vec3, prims: &[Prim], masses: &[Mass]) -> FieldSample {
        if !vec3_finite(p) {
            return FieldSample { dist: 3.0, mat: 4, pad0: 0, pad1: 0, pad2: 0 };
        }
        let mut d = 3.0f32;
        let mut m = 4u8;
        for r in prims {
            let dx = (p.x - (r.x0 + r.x1) * 0.5).abs() - (r.x1 - r.x0) * 0.5;
            let dz = (p.z - (r.z0 + r.z1) * 0.5).abs() - (r.z1 - r.z0) * 0.5;
            let up = p.y - r.y1;
            let q0 = if r.rt > 0.0 {
                let h_base = if r.ax == 0 {
                    dz
                } else if r.ax == 2 {
                    dx
                } else {
                    dx.max(dz)
                };
                let h = h_base + r.rt;
                let v = up + r.rt;
                let rounded = fast_hypot(h.max(0.0), v.max(0.0)) + h.max(v).min(0.0) - r.rt;
                if r.ax == 0 {
                    rounded.max(dx)
                } else if r.ax == 2 {
                    rounded.max(dz)
                } else {
                    rounded
                }
            } else {
                dx.max(dz).max(up)
            };
            let q = q0.max(r.y0 - p.y);
            if q < d {
                d = q;
                m = if p.y < r.y0 {
                    r.m0
                } else if p.y > r.y1 - r.rt * 0.35 {
                    r.m2
                } else {
                    r.m1
                };
            }
        }
        for qm in masses {
            let e = -mass_sd(qm, p);
            if e > d {
                d = e;
                m = qm.m;
            }
        }
        FieldSample { dist: d, mat: m, pad0: 0, pad1: 0, pad2: 0 }
    }

    pub fn eval_solid(p: Vec3, solids: &[Solid]) -> u8 {
        for s in solids {
            if p.x > s.x0 && p.x < s.x1 && p.y > s.y0 && p.y < s.y1 && p.z > s.z0 && p.z < s.z1 {
                if s.r == 0.0 {
                    return s.m;
                }
                let cx = (s.x0 + s.x1) * 0.5;
                let cz = (s.z0 + s.z1) * 0.5;
                let dx = p.x - cx;
                let dz = p.z - cz;
                if dx * dx + dz * dz < s.r * s.r {
                    return s.m;
                }
            }
        }
        0
    }

    pub fn ray_march_chunk(
        cx: i32,
        cy: i32,
        cz: i32,
        voxels: &[u8; 32768],
        sub: u64,
        origin: Vec3,
        dir: Vec3,
        t_start: f32,
        max_t: f32,
        step: f32,
    ) -> RayHit {
        if !vec3_finite(origin)
            || !vec3_finite(dir)
            || !t_start.is_finite()
            || !max_t.is_finite()
            || !step.is_finite()
            || step <= 1.0e-5
            || max_t < 0.0
        {
            return RayHit { t: 0.0, mat: 0, status: 3, pad0: 0, pad1: 0 };
        }
        let dir_sq = dir.x * dir.x + dir.y * dir.y + dir.z * dir.z;
        if dir_sq < 1.0e-12 {
            return RayHit { t: 0.0, mat: 0, status: 3, pad0: 0, pad1: 0 };
        }
        let mut t = if t_start > 0.0 { t_start } else { step };
        let base_vx = cx.wrapping_shl(5);
        let base_vy = cy.wrapping_shl(5);
        let base_vz = cz.wrapping_shl(5);
        let inv_dx = if dir.x.abs() > 1.0e-5 { 1.0 / dir.x } else { 0.0 };
        let inv_dy = if dir.y.abs() > 1.0e-5 { 1.0 / dir.y } else { 0.0 };
        let inv_dz = if dir.z.abs() > 1.0e-5 { 1.0 / dir.z } else { 0.0 };

        for _ in 0..16384u32 {
            if t >= max_t {
                break;
            }
            let px = origin.x + dir.x * t;
            let py = origin.y + dir.y * t;
            let pz = origin.z + dir.z * t;
            let lx = (px * 4.0).floor() as i32 - base_vx;
            let ly = (py * 4.0).floor() as i32 - base_vy;
            let lz = (pz * 4.0).floor() as i32 - base_vz;
            if (lx | ly | lz) < 0 || lx >= 32 || ly >= 32 || lz >= 32 {
                return RayHit { t, mat: 0, status: 2, pad0: 0, pad1: 0 };
            }
            let idx = (lx + ((lz + (ly << 5)) << 5)) as usize;
            let mat = voxels[idx];
            if mat != 0 {
                return RayHit { t, mat, status: 1, pad0: 0, pad1: 0 };
            }
            if sub != 0 {
                let bit = (((lx >> 3) + (((lz >> 3) + ((ly >> 3) << 2)) << 2)) & 63) as u32;
                if ((sub >> bit) & 1) == 1 {
                    let c0 = (px * 0.5).floor() as i32;
                    let c1 = (py * 0.5).floor() as i32;
                    let c2 = (pz * 0.5).floor() as i32;
                    let mut e = 99.0f32;
                    let k0 = c0 as f32 * 2.0;
                    if inv_dx > 0.0 {
                        e = e.min((k0 + 2.0 - px) * inv_dx);
                    } else if inv_dx < 0.0 {
                        e = e.min((k0 - px) * inv_dx);
                    }
                    let k1 = c1 as f32 * 2.0;
                    if inv_dy > 0.0 {
                        e = e.min((k1 + 2.0 - py) * inv_dy);
                    } else if inv_dy < 0.0 {
                        e = e.min((k1 - py) * inv_dy);
                    }
                    let k2 = c2 as f32 * 2.0;
                    if inv_dz > 0.0 {
                        e = e.min((k2 + 2.0 - pz) * inv_dz);
                    } else if inv_dz < 0.0 {
                        e = e.min((k2 - pz) * inv_dz);
                    }
                    t += e.max(0.0) + 0.01;
                    continue;
                }
            }
            t += step;
        }
        RayHit { t: max_t, mat: 0, status: 0, pad0: 0, pad1: 0 }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blood_kernel_parity() {
        // 1. 64-probe light diffusion + gamma packing parity
        let mut active_probes = [-1.0f32; 192];
        for &(idx, rgb) in &[
            (0usize, [1.8f32, 0.9, 0.45]),
            (21, [0.5, 1.2, 2.4]),
            (42, [3.0, 2.1, 1.5]),
            (63, [0.25, 0.75, 1.1]),
        ] {
            active_probes[idx * 3] = rgb[0];
            active_probes[idx * 3 + 1] = rgb[1];
            active_probes[idx * 3 + 2] = rgb[2];
        }
        let mut ref_probes = active_probes;
        let active_valid = probe_diffuse_64(&mut active_probes);
        let ref_valid = fallback::probe_diffuse_64(&mut ref_probes);
        assert_eq!(active_valid, ref_valid);
        assert_eq!(active_valid, 64);
        for i in 0..192 {
            assert!(
                (active_probes[i] - ref_probes[i]).abs() <= 1e-6,
                "probe[{i}] mismatch: active={} ref={}",
                active_probes[i],
                ref_probes[i]
            );
        }
        let mut active_rgb = [0u8; 192];
        let mut ref_rgb = [0u8; 192];
        assert_eq!(pack_probes_u8_64(&active_probes, &mut active_rgb), 192);
        assert_eq!(fallback::pack_probes_u8_64(&ref_probes, &mut ref_rgb), 192);
        assert_eq!(active_rgb, ref_rgb);

        // 2. Box SDF & all 16 Mass::sd architectural SDF shapes parity
        let bounds = [-3.0, 5.0, -1.0, 4.0, 2.0, 10.0];
        for pt in [
            Vec3::new(1.0, 1.5, 6.0),
            Vec3::new(-3.0, 1.5, 6.0),
            Vec3::new(9.5, 7.0, -2.0),
            Vec3::new(f32::NAN, 0.0, 0.0),
        ] {
            let got = box_sdf(bounds, pt);
            let m0 = Mass {
                k: 0,
                b0: bounds[0],
                b1: bounds[1],
                b2: bounds[2],
                b3: bounds[3],
                b4: bounds[4],
                b5: bounds[5],
                p0: 0.0,
                p1: 0.0,
                p2: 0.0,
                p3: 0.0,
                p4: 0.0,
                m: 1,
                pad0: 0,
                pad1: 0,
                pad2: 0,
            };
            assert_eq!(got.to_bits(), fallback::mass_sd(&m0, pt).to_bits());
        }
        for k in 0..=15 {
            let m = Mass {
                k,
                b0: -4.0,
                b1: 4.0,
                b2: 0.0,
                b3: 6.0,
                b4: -4.0,
                b5: 4.0,
                p0: if k == 6 { 0.4 } else if k == 10 { 1.2 } else { 0.0 },
                p1: if k == 1 { 0.0 } else if k == 6 || k == 5 || k == 7 { 1.0 } else { 1.5 },
                p2: if k == 1 { 1.4 } else { 1.2 },
                p3: if k == 1 { 4.2 } else if k == 15 { 4.0 } else { 1.4 },
                p4: if k == 1 { 0.8 } else { 0.5 },
                m: 3,
                pad0: 0,
                pad1: 0,
                pad2: 0,
            };
            for pt in [
                Vec3::new(0.25, 2.5, -0.5),
                Vec3::new(3.8, 0.2, 3.5),
                Vec3::new(-6.0, 7.0, 1.0),
            ] {
                let a = mass_sd(&m, pt);
                let b = fallback::mass_sd(&m, pt);
                assert!(
                    (a - b).abs() < 1e-5,
                    "mass_sd k={k} pt={pt:?} mismatch: active={a} ref={b}"
                );
            }
        }

        // 3. Ray-vs-AABB slab & thin closed door intersection parity
        let doors = [
            DoorBox {
                x0: -0.15,
                x1: 0.15,
                y0: 0.0,
                y1: 3.0,
                z0: -1.0,
                z1: 1.0,
                closed: 1,
                pad0: 0,
                pad1: 0,
                pad2: 0,
            },
            DoorBox {
                x0: 4.0,
                x1: 4.3,
                y0: 0.0,
                y1: 3.0,
                z0: -1.0,
                z1: 1.0,
                closed: 0,
                pad0: 0,
                pad1: 0,
                pad2: 0,
            },
        ];
        for (a, b, expect) in [
            (Vec3::new(-1.0, 1.0, 0.0), Vec3::new(1.0, 1.0, 0.0), true),
            (Vec3::new(3.0, 1.0, 0.0), Vec3::new(5.0, 1.0, 0.0), false),
            (Vec3::new(-1.0, 4.0, 0.0), Vec3::new(1.0, 4.0, 0.0), false),
            (Vec3::new(0.0, 1.0, -2.0), Vec3::new(0.0, 1.0, 2.0), true),
        ] {
            assert_eq!(crosses_any_door(a, b, &doors), expect);
            assert_eq!(crosses_any_door(a, b, &doors), fallback::crosses_any_door(a, b, &doors));
        }
        assert!(ray_slab(
            Vec3::new(-1.0, 1.0, 0.0),
            Vec3::new(1.0, 1.0, 0.0),
            [-0.15, 0.15, 0.0, 3.0, -1.0, 1.0]
        ));
        assert!(!ray_slab(
            Vec3::new(-1.0, 3.5, 0.0),
            Vec3::new(1.0, 3.5, 0.0),
            [-0.15, 0.15, 0.0, 3.0, -1.0, 1.0]
        ));

        // 4. Deterministic XorShift64 PRNG + LCG seed stepper + SplitMix64 bit-exact parity
        let mut s_act = 0x9E37_79B9_7F4A_7C15u64;
        let mut s_ref = s_act;
        for _ in 0..1000 {
            s_act = rng_next_u64(s_act);
            s_ref = fallback::rng_next_u64(s_ref);
            assert_eq!(s_act, s_ref);
        }
        let mut seed_act = 4u64;
        let mut seed_ref = 4u64;
        for _ in 0..100 {
            seed_act = next_seed_candidate(seed_act);
            seed_ref = fallback::next_seed_candidate(seed_ref);
            assert_eq!(seed_act, seed_ref);
        }
        assert_ne!(splitmix64(4), splitmix64(5));

        // 5. Exact ore fragment conservation parity
        let mut fr_act = [0i64; 12];
        let mut fr_ref = [0i64; 12];
        let n_act = mine_ore_fragments(31, 60, 0, &mut fr_act);
        let n_ref = fallback::mine_ore_fragments(31, 60, 0, &mut fr_ref);
        assert_eq!(n_act, n_ref);
        assert_eq!(fr_act[..n_act as usize], fr_ref[..n_ref as usize]);
        assert_eq!(fr_act[..n_act as usize].iter().sum::<i64>(), 31);

        // 6. Chunk raymarcher parity
        let mut voxels = [0u8; 32768];
        for y in 0..32usize {
            for z in 0..32usize {
                voxels[24 + 32 * (z + 32 * y)] = 16;
            }
        }
        let hit_act = ray_march_chunk(
            0,
            0,
            0,
            &voxels,
            0,
            Vec3::new(1.0, 2.0, 2.0),
            Vec3::new(1.0, 0.0, 0.0),
            0.2,
            10.0,
            0.2,
        );
        let hit_ref = fallback::ray_march_chunk(
            0,
            0,
            0,
            &voxels,
            0,
            Vec3::new(1.0, 2.0, 2.0),
            Vec3::new(1.0, 0.0, 0.0),
            0.2,
            10.0,
            0.2,
        );
        assert_eq!(hit_act.status, 1);
        assert_eq!(hit_act.mat, 16);
        assert_eq!(hit_act.status, hit_ref.status);
        assert_eq!(hit_act.mat, hit_ref.mat);
        assert!((hit_act.t - hit_ref.t).abs() < 1e-5);

        // 7. Zero Blood runtime traps across all FFI invocations
        assert_eq!(last_trap_code(), 0);
        println!(
            "blood_kernel_parity PASS backend={} native_blood={} trap_code={}",
            backend_name(),
            is_native_blood(),
            last_trap_code()
        );
    }
}
