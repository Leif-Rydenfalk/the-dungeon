// Thin Pure Blood 0.0.26 WASM loader & adapter for The Dungeon (Browser + Node ESM).
export const EXPECTED_ABI_VERSION = 0x00010000;
export const DEFAULT_WASM_URL = new URL('./dungeon-world-blood.wasm', import.meta.url);

let _singleton = null;

async function instantiate(src = DEFAULT_WASM_URL) {
  if (src instanceof WebAssembly.Module) return WebAssembly.instantiate(src, {});
  if (src instanceof ArrayBuffer || ArrayBuffer.isView(src)) {
    return (await WebAssembly.instantiate(src, {})).instance;
  }
  const url = src instanceof URL ? src : new URL(String(src), import.meta.url);
  if (url.protocol === 'file:') {
    const { readFile } = await import('node:fs/promises');
    return (await WebAssembly.instantiate(await readFile(url), {})).instance;
  }
  if (typeof WebAssembly.instantiateStreaming === 'function') {
    try { return (await WebAssembly.instantiateStreaming(fetch(url), {})).instance; } catch {}
  }
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to fetch ${url}: HTTP ${res.status}`);
  return (await WebAssembly.instantiate(await res.arrayBuffer(), {})).instance;
}

export function wrapBloodWorld(instance) {
  const e = instance.exports;
  if (typeof e.__wasm_call_ctors === 'function') e.__wasm_call_ctors();
  const ver = typeof e.bw_abi_version === 'function' ? (e.bw_abi_version() >>> 0) : 0;
  if (ver !== EXPECTED_ABI_VERSION) throw new Error(`Blood world ABI mismatch: expected ${EXPECTED_ABI_VERSION}, got ${ver}`);
  let buf = null, u8 = null;
  const memoryU8 = () => (e.memory.buffer === buf ? u8 : (u8 = new Uint8Array((buf = e.memory.buffer))));

  return {
    raw: e,
    memoryU8,
    abiVersion: () => e.bw_abi_version() >>> 0,
    // Raw Blood exports
    bw_aabb_contains: e.bw_aabb_contains,
    bw_ray_aabb: e.bw_ray_aabb,
    bw_slab_floor_y: e.bw_slab_floor_y,
    bw_room_hash: e.bw_room_hash,
    bw_slide_bank_angle: e.bw_slide_bank_angle,
    bw_slide_speed_step: e.bw_slide_speed_step,
    bw_slide_launch_vy: e.bw_slide_launch_vy,
    bw_stream_score: e.bw_stream_score,
    bw_vram_evict_score: e.bw_vram_evict_score,
    bw_radar_rel_x: e.bw_radar_rel_x,
    bw_radar_rel_y: e.bw_radar_rel_y,
    bw_radar_vert_band: e.bw_radar_vert_band,
    bw_damage_falloff: e.bw_damage_falloff,
    bw_recoil_kick: e.bw_recoil_kick,
    bw_reload_progress: e.bw_reload_progress,
    // Ergonomic JS adapters
    aabbContains: (px, py, pz, x0, y0, z0, x1, y1, z1, m = 0) => e.bw_aabb_contains(px, py, pz, x0, y0, z0, x1, y1, z1, m) === 1,
    rayAabb: (ox, oy, oz, dx, dy, dz, x0, y0, z0, x1, y1, z1, maxT = 120) => e.bw_ray_aabb(ox, oy, oz, dx, dy, dz, x0, y0, z0, x1, y1, z1, maxT),
    slabFloorY: (px, pz, x0, x1, y0, y1, z0, z1, ax = 0, dir = 1, steps = 0) => e.bw_slab_floor_y(px, pz, x0, x1, y0, y1, z0, z1, ax | 0, dir, steps | 0),
    roomHash: (cx, cy, cz) => e.bw_room_hash(cx | 0, cy | 0, cz | 0) >>> 0,
    slideBankAngle: (k, v, g = 6.2, lim = 1.42) => e.bw_slide_bank_angle(k, v, g, lim),
    slideSpeedStep: (v, slope, turn = 0, push = 0, dt = 1 / 60, ice = false) => e.bw_slide_speed_step(v, slope, turn, push, dt, ice ? 1 : 0),
    slideLaunchVy: (v, ty, open = true, jump = true) => e.bw_slide_launch_vy(v, ty, open ? 1 : 0, jump ? 1 : 0),
    streamScore: (dx, dy, dz, fx = 0, fy = 0, fz = 1, vx = 0, vy = 0, vz = 0, frustum = -1) => e.bw_stream_score(dx, dy, dz, fx, fy, fz, vx, vy, vz, frustum | 0),
    vramEvictScore: (age, dist, bytes, budget = 50331648, pinned = false) => e.bw_vram_evict_score(age, dist, bytes, budget, pinned ? 1 : 0),
    radarRelX: (px, pz, yaw, tx, tz, range = 28) => e.bw_radar_rel_x(px, pz, yaw, tx, tz, range),
    radarRelY: (px, pz, yaw, tx, tz, range = 28) => e.bw_radar_rel_y(px, pz, yaw, tx, tz, range),
    radarVertBand: (py, ty, thr = 1.8) => e.bw_radar_vert_band(py, ty, thr),
    radarProject: (px, pz, yaw, tx, tz, range = 28, py = 0, ty = 0, thr = 1.8) => ({
      x: e.bw_radar_rel_x(px, pz, yaw, tx, tz, range),
      y: e.bw_radar_rel_y(px, pz, yaw, tx, tz, range),
      band: e.bw_radar_vert_band(py, ty, thr),
    }),
    damageFalloff: (cls, base, dist, head = false, armor = 0) => e.bw_damage_falloff(cls | 0, base, dist, head ? 1 : 0, armor),
    recoilKick: (cls, cur, str = 1, dt = 0) => e.bw_recoil_kick(cls | 0, cur, str, dt),
    reloadProgress: (elapsed, dur, mode = 0) => e.bw_reload_progress(elapsed, dur, mode | 0),
  };
}

export async function loadBloodWorld(src = DEFAULT_WASM_URL) {
  return wrapBloodWorld(await instantiate(src));
}

export function getBloodWorld(src = DEFAULT_WASM_URL) {
  return (_singleton ??= loadBloodWorld(src));
}
