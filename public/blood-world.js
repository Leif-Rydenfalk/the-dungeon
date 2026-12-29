// Thin Pure Blood 0.0.26 WASM loader & adapter for The Dungeon (Browser + Node ESM).
export const EXPECTED_ABI_VERSION = 0x00010000;
export const DEFAULT_WASM_URL = new URL('./dungeon-world-blood.wasm', import.meta.url);

let _singleton, totalCalls = 0, samples = 0, elapsed = 0;
const modules = new Set();

const trackOn = () => !!(globalThis.__ddProfile || (typeof location !== 'undefined' && /profile/.test(location.hash)) || globalThis.process?.versions?.node);
export function getBloodTelemetry() {
  return { active: !!modules.size, totalCalls, avgNs: samples ? elapsed * 1e6 / samples : 0, modules: modules.size };
}

export function trackBlood(raw, prefix) {
  const api = {}, on = trackOn();
  for (const [name, fn] of Object.entries(raw)) {
    if (!name.startsWith(prefix) || typeof fn !== 'function') continue;
    modules.add(prefix);
    api[name] = on ? function () {
      if ((totalCalls++ & 255) !== 0) return fn.apply(null, arguments);
      const start = performance.now(), value = fn.apply(null, arguments);
      elapsed += performance.now() - start;
      samples++;
      return value;
    } : fn;
  }
  return api;
}

export async function instantiateBlood(src = DEFAULT_WASM_URL) {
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
  const raw = instance.exports;
  raw.__wasm_call_ctors?.();
  const ver = raw.bw_abi_version?.() >>> 0;
  if (ver !== EXPECTED_ABI_VERSION) throw new Error(`Blood world ABI mismatch: ${ver}`);
  const e = trackBlood(raw, 'bw_');
  const aliases = {};
  for (const [name, fn] of Object.entries(e)) {
    aliases[name.slice(3).replace(/_([a-z])/g, (_, c) => c.toUpperCase())] = fn;
  }
  let u8;
  return {
    ...e, ...aliases, raw,
    memoryU8: () => u8?.buffer === raw.memory.buffer ? u8 : (u8 = new Uint8Array(raw.memory.buffer)),
    abiVersion: e.bw_abi_version,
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
  return wrapBloodWorld(await instantiateBlood(src));
}

export function getBloodWorld(src = DEFAULT_WASM_URL) {
  return (_singleton ??= loadBloodWorld(src));
}
