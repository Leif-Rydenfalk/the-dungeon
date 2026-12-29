// Wave-4 Specialist #7 E2E Verification & Microbenchmark Suite
// Pure Blood 0.0.26 WASM (`public/dungeon-world-blood.wasm` + `public/blood-world.js`)
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  EXPECTED_ABI_VERSION,
  loadBloodWorld,
  wrapBloodWorld,
} from '../public/blood-world.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WASM_PATH = path.resolve(__dirname, '../public/dungeon-world-blood.wasm');
const LOADER_PATH = path.resolve(__dirname, '../public/blood-world.js');

const REQUIRED_EXPORTS = [
  'bw_abi_version',
  'bw_aabb_contains',
  'bw_ray_aabb',
  'bw_slab_floor_y',
  'bw_room_hash',
  'bw_slide_bank_angle',
  'bw_slide_speed_step',
  'bw_slide_launch_vy',
  'bw_stream_score',
  'bw_vram_evict_score',
  'bw_radar_rel_x',
  'bw_radar_rel_y',
  'bw_radar_vert_band',
  'bw_damage_falloff',
  'bw_recoil_kick',
  'bw_reload_progress',
];

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`PASS  ${name}`);
  } catch (err) {
    failed++;
    console.error(`FAIL  ${name}\n  ${err && err.stack ? err.stack : err}`);
  }
}

function approx(actual, expected, eps = 1e-9, label = '') {
  assert.ok(Number.isFinite(actual), `${label}: expected finite number, got ${actual}`);
  assert.ok(
    Math.abs(actual - expected) <= eps,
    `${label}: expected ${expected} ± ${eps}, got ${actual} (diff=${Math.abs(actual - expected)})`,
  );
}

// Reference JS functions mirrored from rooms.js / wrist.js / physics.js for exact cross-parity checks
const jsMixup = (a, b, c) => {
  let h = 2166136261;
  for (const v of [a, b, c]) {
    h = Math.imul(h ^ v, 16777619);
    h ^= h >>> 15;
  }
  return h >>> 0;
};

function jsRadarUnit(px, pz, yaw, tx, tz, rangeM) {
  const dx = tx - px;
  const dz = tz - pz;
  const sinY = Math.sin(yaw);
  const cosY = Math.cos(yaw);
  const localFwd = dx * sinY + dz * cosY;
  const localRight = -dx * cosY + dz * sinY;
  const scale = 1 / Math.max(2, rangeM);
  let rx = localRight * scale;
  let ry = -localFwd * scale;
  const mag = Math.hypot(rx, ry);
  if (mag > 1 && mag > 1e-6) {
    rx /= mag;
    ry /= mag;
  }
  return [rx, ry];
}

// Load WASM both directly via WebAssembly.instantiate AND via public/blood-world.js
const wasmBytes = await fs.readFile(WASM_PATH);
const loaderStat = await fs.stat(LOADER_PATH);
const wasmModule = new WebAssembly.Module(wasmBytes);
const { instance: directInstance } = await WebAssembly.instantiate(wasmBytes, {});
const directBw = wrapBloodWorld(directInstance);
const bw = await loadBloodWorld();

// ================================================================ 0. Artifact & ABI Integrity

test('01_wasm_binary_and_adapter_size_and_zero_imports', () => {
  assert.ok(wasmBytes.byteLength > 1024, `WASM too small: ${wasmBytes.byteLength}`);
  assert.ok(loaderStat.size < 5120, `public/blood-world.js must be < 5 KB, got ${loaderStat.size} bytes`);
  assert.equal(WebAssembly.Module.imports(wasmModule).length, 0, 'WASM must require zero host imports');

  const exportNames = new Set(WebAssembly.Module.exports(wasmModule).map((x) => x.name));
  for (const sym of REQUIRED_EXPORTS) {
    assert.ok(exportNames.has(sym), `Missing required WASM export: ${sym}`);
  }
  assert.equal(directBw.abiVersion(), EXPECTED_ABI_VERSION);
  assert.equal(bw.abiVersion(), EXPECTED_ABI_VERSION);
  assert.ok(bw.memoryU8() instanceof Uint8Array && bw.memoryU8().byteLength > 0);
});

// ================================================================ 1. World Grid (world_grid.blood)

test('02_world_grid_aabb_contains_exact_margin_and_swapped_bounds', () => {
  assert.equal(bw.aabbContains(5, 2, 3, 0, 0, 0, 10, 4, 6, 0), true);
  assert.equal(bw.aabbContains(10.2, 2, 3, 0, 0, 0, 10, 4, 6, 0), false);
  assert.equal(bw.aabbContains(10.2, 2, 3, 0, 0, 0, 10, 4, 6, 0.25), true);
  assert.equal(bw.aabbContains(5, 2, 3, 10, 4, 6, 0, 0, 0, 0), true);
  assert.equal(bw.bw_aabb_contains(NaN, 2, 3, 0, 0, 0, 10, 4, 6, 0), 0);
});

test('03_world_grid_ray_aabb_slab_intersections_and_misses', () => {
  approx(bw.rayAabb(-3, 1, 1, 1, 0, 0, 2, 0, 0, 6, 4, 4, 50), 5.0, 1e-9, 'axis hit');
  // Diagonal ray from (0, 2, 0) along (1/sqrt2, 0, 1/sqrt2) into box [4, 8] x [0, 4] x [4, 8]
  const invS2 = Math.SQRT1_2;
  approx(bw.rayAabb(0, 2, 0, invS2, 0, invS2, 4, 0, 4, 8, 4, 8, 50), 4 * Math.SQRT2, 1e-9, 'diag hit');
  // Origin inside box -> t = 0
  approx(bw.rayAabb(3, 1, 1, 0, 0, 1, 2, 0, 0, 6, 4, 4, 50), 0.0, 1e-9, 'inside box');
  // Misses (off-axis, pointing away, beyond maxT)
  assert.equal(bw.rayAabb(-3, 6, 1, 1, 0, 0, 2, 0, 0, 6, 4, 4, 50), -1.0);
  assert.equal(bw.rayAabb(-3, 1, 1, -1, 0, 0, 2, 0, 0, 6, 4, 4, 50), -1.0);
  assert.equal(bw.rayAabb(-3, 1, 1, 1, 0, 0, 2, 0, 0, 6, 4, 4, 4.5), -1.0);
});

test('04_world_grid_slab_floor_y_matches_k5_ramps_and_stairs', () => {
  // Continuous X ramp [0..10] rising y [0..4]
  approx(bw.slabFloorY(0, 2, 0, 10, 0, 4, 0, 4, 0, 1, 0), 0.0, 1e-9, 'ramp bottom');
  approx(bw.slabFloorY(2.5, 2, 0, 10, 0, 4, 0, 4, 0, 1, 0), 1.0, 1e-9, 'ramp quarter');
  approx(bw.slabFloorY(5, 2, 0, 10, 0, 4, 0, 4, 0, 1, 0), 2.0, 1e-9, 'ramp mid');
  approx(bw.slabFloorY(10, 2, 0, 10, 0, 4, 0, 4, 0, 1, 0), 4.0, 1e-9, 'ramp top');
  // Clamping outside horizontal span
  approx(bw.slabFloorY(-5, 2, 0, 10, 0, 4, 0, 4, 0, 1, 0), 0.0, 1e-9, 'ramp clamp lo');
  approx(bw.slabFloorY(25, 2, 0, 10, 0, 4, 0, 4, 0, 1, 0), 4.0, 1e-9, 'ramp clamp hi');
  // Reverse Z ramp [0..8] rising toward -Z from y=2 to y=6
  approx(bw.slabFloorY(1, 0, 0, 4, 2, 6, 0, 8, 1, -1, 0), 6.0, 1e-9, 'rev Z high');
  approx(bw.slabFloorY(1, 8, 0, 4, 2, 6, 0, 8, 1, -1, 0), 2.0, 1e-9, 'rev Z low');
  // Quantized 8-step stairs
  approx(bw.slabFloorY(3.0, 2, 0, 10, 0, 4, 0, 4, 0, 1, 8), 1.0, 1e-9, '8-step stair');
  // Flat slab dir=0 -> y1
  approx(bw.slabFloorY(3.0, 2, 0, 10, 0, 4, 0, 4, 0, 0, 0), 4.0, 1e-9, 'flat slab');
});

test('05_world_grid_room_hash_bit_for_bit_parity_with_rooms_js_mixup', () => {
  const coords = [
    [0, 0, 0],
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
    [-1, -1, -1],
    [-42, 17, -999],
    [2147483647, -2147483648, 0],
    [128, -64, 512],
  ];
  const seen = new Set();
  for (const [cx, cy, cz] of coords) {
    const hBlood = bw.roomHash(cx, cy, cz);
    const hJs = jsMixup(cx, cy, cz);
    assert.equal(hBlood, hJs, `Hash mismatch for (${cx},${cy},${cz}): blood=${hBlood} js=${hJs}`);
    seen.add(hBlood);
  }
  assert.equal(seen.size, coords.length, 'Expected zero collisions across distinct test cells');
});

// ================================================================ 2. Slide Physics (slide_physics.blood)

test('06_slide_physics_bank_angle_centripetal_and_rim_clamp', () => {
  approx(bw.slideBankAngle(0, 14), 0, 1e-12, 'straight');
  approx(bw.slideBankAngle(0.2, 0), 0, 1e-12, 'zero speed');
  approx(bw.slideBankAngle(0.1, 10, 6.2, 1.42), Math.atan(10 / 6.2), 1e-9, 'exact atan');
  approx(bw.slideBankAngle(-0.1, 10, 6.2, 1.42), -Math.atan(10 / 6.2), 1e-9, 'antisymmetric');
  approx(bw.slideBankAngle(4.0, 20, 6.2, 1.42), 1.42, 1e-9, 'open rim clamp');
});

test('07_slide_physics_speed_step_parity_with_physics_js', () => {
  const stepJs = (v, steep, turn, push, dt, ice) => {
    const GR = 6.2;
    const press = GR * Math.sqrt(Math.max(0, 1 - steep * steep)) + v * v * turn;
    const flow = ice ? 0 : 2.6;
    const nv = v + (GR * steep - press * (ice ? 0.02 : 0.05) - (ice ? 0.013 : 0.036) * v * v + push * 0.9 + (v < flow ? (flow - v) * 2.2 : 0)) * dt;
    return Math.max(ice ? 2.4 : 1.4, Math.min(20, nv));
  };
  for (const [v, steep, turn, push, dt, ice] of [
    [5.0, 0.45, 0.03, 0.5, 1 / 60, false],
    [1.6, 0.0, 0.0, 0.0, 0.05, false],
    [17.5, 0.1, 0.08, -0.5, 1 / 30, false],
    [11.0, 0.35, 0.02, 1.0, 1 / 60, true],
  ]) {
    approx(
      bw.slideSpeedStep(v, steep, turn, push, dt, ice),
      stepJs(v, steep, turn, push, dt, ice),
      1e-12,
      `slideSpeedStep(${v},${steep},${ice})`,
    );
  }
  // Long-run terminal velocity bound
  let v = 2.0;
  for (let i = 0; i < 400; i++) v = bw.slideSpeedStep(v, 0.75, 0.01, 1.0, 0.02, false);
  assert.ok(v > 8.0 && v <= 20.0, `Expected converged speed in (8, 20], got ${v}`);
});

test('08_slide_physics_launch_vy_open_exit_and_closed_hop', () => {
  approx(bw.slideLaunchVy(12, -0.4, true, true), 4.45, 1e-9, 'open jump downhill');
  approx(bw.slideLaunchVy(10, 0.4, true, true), 7.45, 1e-9, 'open jump upward lip');
  approx(bw.slideLaunchVy(10, 0.2, true, false), 2.5, 1e-9, 'open passive shoot-out');
  approx(bw.slideLaunchVy(10, 0.0, false, true), 4.1, 1e-9, 'closed pipe hop');
});

// ================================================================ 3. Streaming & VRAM Governor (streaming_rank.blood)

test('09_streaming_rank_look_direction_frustum_and_fall_ahead', () => {
  const sAhead = bw.streamScore(0, 0, 18, 0, 0, 1, 0, 0, 0, 1);
  const sBehind = bw.streamScore(0, 0, -18, 0, 0, 1, 0, 0, 0, 0);
  const sNear = bw.streamScore(0, 0, 8, 0, 0, 1, 0, 0, 0, 1);
  assert.ok(sAhead > sBehind * 4, `Ahead (${sAhead}) must strongly beat behind (${sBehind})`);
  assert.ok(sNear > sAhead, `Near (${sNear}) must beat far (${sAhead})`);

  // Downward fall-ahead velocity boost when plunging down a shaft
  const sBelowIdle = bw.streamScore(0, -15, 0, 0, 0, 1, 0, 0, 0, 0);
  const sBelowFall = bw.streamScore(0, -15, 0, 0, 0, 1, 0, -10, 0, 0);
  assert.ok(sBelowFall > sBelowIdle + 200, `Fall-ahead (${sBelowFall}) must strongly beat idle (${sBelowIdle})`);
});

test('10_streaming_rank_vram_evict_score_ipad_48mb_governor', () => {
  const MB = 1024 * 1024;
  const budget48 = 48 * MB;
  const budget260 = 260 * MB;

  const base = bw.vramEvictScore(2, 12, 0.5 * MB, budget48, false);
  const older = bw.vramEvictScore(45, 12, 0.5 * MB, budget48, false);
  const farther = bw.vramEvictScore(2, 85, 0.5 * MB, budget48, false);
  const heavier = bw.vramEvictScore(2, 12, 4.0 * MB, budget48, false);
  const desktop = bw.vramEvictScore(2, 12, 4.0 * MB, budget260, false);
  const pinned = bw.vramEvictScore(200, 150, 8.0 * MB, budget48, true);

  assert.ok(base >= 0);
  assert.ok(older > base, 'Older block must evict sooner');
  assert.ok(farther > base, 'Far block (>72m compact cutoff) must evict sooner');
  assert.ok(heavier > base, 'Larger GPU mesh must evict sooner');
  assert.ok(heavier > desktop, '48 MiB iPad governor must pressure heavy blocks harder than 260 MiB tier');
  assert.ok(pinned < 0, 'Pinned/active block must stay protected (< 0)');
});

// ================================================================ 4. Tactical Wrist Radar (radar_proj.blood)

test('11_radar_proj_exact_parity_with_wrist_js_across_yaws_and_clamp', () => {
  const cases = [
    [0, 0, 0, 0, 14, 28],
    [0, 0, Math.PI / 2, 14, 0, 28],
    [12.5, -8.2, 1.17, 25.0, 4.3, 28],
    [-4.0, 9.0, -2.4, 80.0, -90.0, 28],
    [0, 0, 0.65, -200, 150, 20],
  ];
  for (const [px, pz, yaw, tx, tz, rangeM] of cases) {
    const [ex, ey] = jsRadarUnit(px, pz, yaw, tx, tz, rangeM);
    const rx = bw.radarRelX(px, pz, yaw, tx, tz, rangeM);
    const ry = bw.radarRelY(px, pz, yaw, tx, tz, rangeM);
    approx(rx, ex, 1e-12, `radarRelX(${yaw})`);
    approx(ry, ey, 1e-12, `radarRelY(${yaw})`);
    assert.ok(Math.hypot(rx, ry) <= 1.0 + 1e-12, 'Clamped within unit disc');
  }
});

test('12_radar_vert_band_vitruvian_storeys', () => {
  assert.equal(bw.radarVertBand(0, 2.5, 1.8), 1);
  assert.equal(bw.radarVertBand(0, -2.5, 1.8), -1);
  assert.equal(bw.radarVertBand(0, 1.79, 1.8), 0);
  assert.equal(bw.radarVertBand(0, -1.79, 1.8), 0);
  const proj = bw.radarProject(0, 0, 0, 0, 14, 28, 10, 14, 1.8);
  approx(proj.x, 0, 1e-12);
  approx(proj.y, -0.5, 1e-12);
  assert.equal(proj.band, 1);
});

// ================================================================ 5. Weapon Ballistics (weapon_ballistics.blood)

test('13_weapon_ballistics_damage_falloff_headshot_and_armor', () => {
  // 0=pistol, 1=shotgun, 2=rifle
  approx(bw.damageFalloff(0, 13, 8, false, 0), 13.0, 1e-9, 'pistol near');
  approx(bw.damageFalloff(0, 13, 8, true, 0), 13.0 * 1.8, 1e-9, 'pistol headshot');
  approx(bw.damageFalloff(0, 13, 60, false, 0), 13.0 * 0.45, 1e-9, 'pistol far floor');

  const sgNear = bw.damageFalloff(1, 48, 4, false, 0);
  const sgFar = bw.damageFalloff(1, 48, 24, false, 0);
  approx(sgNear, 48.0, 1e-9, 'shotgun point-blank');
  approx(sgFar, 48.0 * 0.2, 1e-9, 'shotgun far floor');

  const rfFar = bw.damageFalloff(2, 63, 95, true, 0);
  approx(rfFar, 63.0 * 0.65 * 2.0, 1e-9, 'rifle far headshot');

  // Rifle penetrates armor significantly better than shotgun
  const sgArmor = bw.damageFalloff(1, 50, 4, false, 100);
  const rfArmor = bw.damageFalloff(2, 50, 4, false, 100);
  assert.ok(rfArmor > sgArmor && rfArmor < 50 && sgArmor > 0);
});

test('14_weapon_ballistics_recoil_kick_accumulation_and_decay', () => {
  approx(bw.recoilKick(0, 0, 1, 0), 0.22, 1e-9, 'pistol first shot');
  approx(bw.recoilKick(1, 0, 1, 0), 0.52, 1e-9, 'shotgun first shot');
  approx(bw.recoilKick(2, 0, 1, 0), 0.30, 1e-9, 'rifle first shot');

  let r = 0;
  for (let i = 0; i < 40; i++) r = bw.recoilKick(2, r, 1.0, 0.03);
  assert.ok(r > 0.8 && r <= 1.25, `Rifle sustained bloom should clamp <= 1.25, got ${r}`);

  const recovered = bw.recoilKick(2, r, 0.0, 0.5);
  assert.ok(recovered < r * 0.02 && recovered >= 0, `Expected exponential decay, got ${recovered}`);
});

test('15_weapon_ballistics_reload_progress_4phase_and_arms_parity', () => {
  approx(bw.reloadProgress(0, 1.8, 0), 0.0, 1e-9);
  approx(bw.reloadProgress(1.8, 1.8, 0), 1.0, 1e-9);
  approx(bw.reloadProgress(5.0, 1.8, 0), 1.0, 1e-9);

  let prev = -1;
  for (let i = 0; i <= 50; i++) {
    const p = bw.reloadProgress((i / 50) * 1.8, 1.8, 0);
    assert.ok(p >= prev - 1e-12 && p >= 0 && p <= 1, `Monotonicity failed at step ${i}: ${p} < ${prev}`);
    prev = p;
  }

  // Exact match to arms.js animateReload sub-curves (modes 1=hold, 2=seat, 3=rack)
  approx(bw.reloadProgress(0.5, 1.0, 1), 1.0, 1e-9, 'hold peak');
  approx(bw.reloadProgress(0.57, 1.0, 2), Math.sin(((0.57 - 0.48) / 0.18) * Math.PI), 1e-9, 'mag seat');
  approx(bw.reloadProgress(0.77, 1.0, 3), Math.sin(((0.77 - 0.66) / 0.22) * Math.PI), 1e-9, 'slide rack');
});

// ================================================================ 6. Adversarial NaN / Infinity Immunity

test('16_zero_nan_zero_trap_under_adversarial_inputs', () => {
  const bad = [NaN, Infinity, -Infinity, -0, 1e308, -1e308];
  const outputs = [];
  for (const x of bad) {
    outputs.push(
      bw.bw_aabb_contains(x, x, x, 0, 0, 0, 1, 1, 1, x),
      bw.bw_ray_aabb(x, 0, 0, x, 0, 0, 0, 0, 0, 1, 1, 1, x),
      bw.bw_slab_floor_y(x, x, 0, 10, 0, 4, 0, 4, 0, x, 4),
      bw.bw_room_hash(x | 0, (x | 0) ^ 1, -1),
      bw.bw_slide_bank_angle(x, x, x, x),
      bw.bw_slide_speed_step(x, x, x, x, x, 0),
      bw.bw_slide_launch_vy(x, x, 1, 1),
      bw.bw_stream_score(x, x, x, x, x, x, x, x, x, -1),
      bw.bw_vram_evict_score(x, x, x, x, 0),
      bw.bw_radar_rel_x(x, x, x, x, x, x),
      bw.bw_radar_rel_y(x, x, x, x, x, x),
      bw.bw_radar_vert_band(x, x, x),
      bw.bw_damage_falloff(99, x, x, 1, x),
      bw.bw_recoil_kick(-5, x, x, x),
      bw.bw_reload_progress(x, x, 0),
    );
  }
  for (let i = 0; i < outputs.length; i++) {
    assert.ok(Number.isFinite(outputs[i]), `Non-finite output at adversarial index ${i}: ${outputs[i]}`);
  }
});

// ================================================================ 7. Real 3-Trial ns/call Microbenchmark

function bench(name, fn, iters = 200000) {
  let sink = 0;
  for (let w = 0; w < 5000; w++) sink += fn(w);
  const trials = [];
  for (let t = 0; t < 3; t++) {
    const t0 = process.hrtime.bigint();
    let acc = 0;
    for (let i = 0; i < iters; i++) acc += fn(i);
    const elapsedNs = Number(process.hrtime.bigint() - t0);
    sink += acc;
    trials.push(elapsedNs / iters);
  }
  trials.sort((a, b) => a - b);
  const medianNs = Number(trials[1].toFixed(2));
  return { name, medianNs, opsPerSec: Math.round(1e9 / medianNs), sink };
}

const e = bw.raw;
const benchResults = [
  bench('bw_aabb_contains', (i) => e.bw_aabb_contains(5 + (i & 3), 2, 3, 0, 0, 0, 10, 4, 6, 0.2)),
  bench('bw_ray_aabb', (i) => e.bw_ray_aabb(-3, 1, 1 + (i & 1) * 0.1, 1, 0, 0, 2, 0, 0, 6, 4, 4, 50)),
  bench('bw_slab_floor_y', (i) => e.bw_slab_floor_y((i & 7), 2, 0, 10, 0, 4, 0, 4, 0, 1, 0)),
  bench('bw_room_hash', (i) => e.bw_room_hash(i, -i, i ^ 7)),
  bench('bw_slide_bank_angle', (i) => e.bw_slide_bank_angle(0.08, 8 + (i & 3), 6.2, 1.42)),
  bench('bw_slide_speed_step', (i) => e.bw_slide_speed_step(8 + (i & 3), 0.35, 0.04, 0.5, 0.016, 0)),
  bench('bw_slide_launch_vy', (i) => e.bw_slide_launch_vy(10 + (i & 3), 0.2, 1, 1)),
  bench('bw_stream_score', (i) => e.bw_stream_score(2, -6, 14 + (i & 7), 0, 0, 1, 0, -5, 4, 1)),
  bench('bw_vram_evict_score', (i) => e.bw_vram_evict_score(15 + (i & 15), 40, 524288, 50331648, 0)),
  bench('bw_radar_rel_x', (i) => e.bw_radar_rel_x(0, 0, 0.4 + (i & 3) * 0.1, 10, 12, 28)),
  bench('bw_radar_rel_y', (i) => e.bw_radar_rel_y(0, 0, 0.4 + (i & 3) * 0.1, 10, 12, 28)),
  bench('bw_radar_vert_band', (i) => e.bw_radar_vert_band(10, 10 + ((i & 7) - 3), 1.8)),
  bench('bw_damage_falloff', (i) => e.bw_damage_falloff(i % 3, 45, 18 + (i & 15), i & 1, 50)),
  bench('bw_recoil_kick', (i) => e.bw_recoil_kick(i % 3, 0.3, 1.0, 0.016)),
  bench('bw_reload_progress', (i) => e.bw_reload_progress((i & 31) * 0.05, 1.6, 0)),
];

let totalSink = 0;
let sumNs = 0;
console.log('\n=== Pure Blood 0.0.26 WASM Microbenchmark (3 trials x 200,000 calls) ===');
for (const r of benchResults) {
  totalSink += r.sink;
  sumNs += r.medianNs;
  console.log(`  ${r.name.padEnd(22)} ${String(r.medianNs).padStart(7)} ns/call  (${r.opsPerSec.toLocaleString()} ops/s)`);
}
const avgNs = Number((sumNs / benchResults.length).toFixed(2));
console.log(JSON.stringify({
  wasm_bytes: wasmBytes.byteLength,
  loader_bytes: loaderStat.size,
  exports_verified: REQUIRED_EXPORTS.length,
  tests_passed: passed,
  tests_failed: failed,
  avg_ns_per_call: avgNs,
  benchmarks: Object.fromEntries(benchResults.map((r) => [r.name, { median_ns: r.medianNs, ops_per_sec: r.opsPerSec }])),
  sink_finite: Number.isFinite(totalSink),
}));

if (failed > 0) {
  console.error(`\nFAILED: ${failed} test(s) failed (${passed} passed).`);
  process.exit(1);
}
console.log(`\nALL ${passed}/${passed} PURE BLOOD WASM TESTS PASSED!`);
