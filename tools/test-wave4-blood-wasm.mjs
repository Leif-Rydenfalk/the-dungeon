#!/usr/bin/env node
// Wave-4 Specialist #6 E2E Verification & Benchmark for Pure Blood 0.0.26 WASM Engine
// Validates `public/dungeon-blood.wasm` (direct WebAssembly.instantiate) and `public/blood-engine.js`.

import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import {
  initBloodEngine,
  isBloodWasmActive,
  bloodEngineInfo,
  bloodStepKinematics,
  bloodCheckMantle,
  bloodSpringStep,
  bloodSolveRt60,
  bloodWallOcclusionDb,
  bloodMinnaertHz,
  bloodErPan,
  bloodHermiteInterp,
  bloodYawSlerp,
  bloodHemiGi,
  bloodFresnelSchlick,
  bloodWeaponBallistics,
  bloodRaySphereHit,
  bloodRadarThreat,
} from '../public/blood-engine.js';

const approx = (a, b, eps, msg = '') => {
  assert.ok(Number.isFinite(a), `Expected finite actual value (${msg}): ${a}`);
  assert.ok(Number.isFinite(b), `Expected finite expected value (${msg}): ${b}`);
  assert.ok(Math.abs(a - b) <= eps, `${msg}: expected ${a} ≈ ${b} (±${eps})`);
};

const wasmUrl = new URL('../public/dungeon-blood.wasm', import.meta.url);
const loaderUrl = new URL('../public/blood-engine.js', import.meta.url);
let passed = 0;
const test = (name, fn) => {
  fn();
  passed++;
  console.log(`  PASS  ${name}`);
};

// 1. Validate binary & size invariants
const wasmBytes = await readFile(wasmUrl);
const loaderStat = await stat(loaderUrl);

console.log(`=== Wave-4 Pure Blood WASM E2E Suite (${wasmBytes.byteLength} B wasm, ${loaderStat.size} B loader) ===`);

test('WASM binary validates, has zero host imports, and loader is < 4 KB', () => {
  assert.equal(WebAssembly.validate(wasmBytes), true, 'WebAssembly.validate failed');
  assert.ok(loaderStat.size < 4096, `public/blood-engine.js must be < 4 KB, got ${loaderStat.size} B`);
  const mod = new WebAssembly.Module(wasmBytes);
  assert.equal(WebAssembly.Module.imports(mod).length, 0, 'WASM module must have 0 host imports');
  const exportNames = new Set(WebAssembly.Module.exports(mod).map(e => e.name));
  for (const sym of [
    'memory', 'blood_alloc', 'blood_free',
    'dk_engine_version', 'dk_engine_subsystems',
    'dk_step_kinematics', 'dk_check_mantle', 'dk_spring_step',
    'dk_solve_rt60', 'dk_wall_occlusion_db', 'dk_minnaert_hz', 'dk_er_pan',
    'dk_hermite_interp', 'dk_yaw_slerp',
    'dk_hemi_gi', 'dk_fresnel_schlick',
    'dk_weapon_ballistics', 'dk_ray_sphere_hit', 'dk_radar_threat',
  ]) {
    assert.ok(exportNames.has(sym), `Missing required WASM export: ${sym}`);
  }
});

// 2. Direct raw WebAssembly.instantiate check (zero-i64/BigInt ABI proof!)
const rawInst = new WebAssembly.Instance(new WebAssembly.Module(wasmBytes), {});
const raw = rawInst.exports;
raw.__wasm_call_ctors?.();

test('Raw WebAssembly.instantiate exports execute with pure Number ABI (zero BigInt)', () => {
  assert.equal(raw.dk_engine_version() >>> 0, 400);
  assert.equal(raw.dk_engine_subsystems() >>> 0, 63);
  approx(raw.dk_minnaert_hz(0.001, 0), 3260.0, 0.5, 'raw minnaert surface');
  approx(raw.dk_er_pan(-1, 0, 0, 1, 0, 0), -0.92, 1e-5, 'raw er_pan left');
  approx(raw.dk_fresnel_schlick(0, 0.04, 0), 1.0, 1e-5, 'raw fresnel grazing');
  assert.equal(raw.dk_check_mantle(0, 0.7, 3.0, 2.0, 0, 0), 1);

  const ptr = raw.blood_alloc(64, 16) >>> 0;
  assert.ok(ptr > 0, 'blood_alloc returned non-zero pointer');
  // Re-fetch view after mutating export call
  const rc = raw.dk_solve_rt60(12, 5, 14, 0.03, 0.055, 0.09, 0.52, 0, ptr, 8);
  assert.equal(rc, 8);
  const rt = new Float32Array(raw.memory.buffer, ptr, 8);
  for (let i = 0; i < 8; i++) assert.ok(Number.isFinite(rt[i]) && rt[i] > 0, `rt[${i}] finite > 0`);
  // Short buffer must fail closed with -1 without trapping
  assert.equal(raw.dk_solve_rt60(12, 5, 14, 0.03, 0.055, 0.09, 0.52, 0, ptr, 3), -1);
  assert.equal(raw.dk_step_kinematics(ptr, 4, 0, 0, 0, 0.016, 0, 0), -1);
  raw.blood_free(ptr, 64);
});

// 3. Initialize facade `public/blood-engine.js`
const ok = await initBloodEngine();
test('initBloodEngine() activates Pure Blood WASM runtime', () => {
  assert.equal(ok, true);
  assert.equal(isBloodWasmActive(), true);
  const info = bloodEngineInfo();
  assert.equal(info.active, true);
  assert.equal(info.version, 400);
  assert.equal(info.subsystems, 63);
  assert.ok(info.exports.length >= 28, `Expected >= 28 dk_* exports, got ${info.exports.length}`);
});

// 4. Subsystem #1: Physics Core
test('Physics: coyote time (0.11s), jump buffer (0.12s), step decay, buoyancy, pit transfer', () => {
  const st = new Float32Array(12);
  st[8] = 0.50; // stair step offset
  st[9] = 1.0;  // full stamina

  // Grounded sprint charges coyote window and decays stair step offset
  const ev1 = bloodStepKinematics(st, 0, 1, 0, 0.05, 32 | 4, 0);
  assert.equal(ev1, 0);
  approx(st[6], 0.11, 1e-4, 'coyote_t charged');
  assert.ok(st[5] > 1.0, 'sprint forward vz');
  assert.ok(st[8] < 0.30 && st[8] > 0.15, 'step offset decayed smoothly');

  // Walk off ledge for 0.05s, then press jump -> coyote jump succeeds
  bloodStepKinematics(st, 0, 1, 0, 0.05, 0, 0);
  const evJump = bloodStepKinematics(st, 0, 1, 0, 0.016, 1, 0);
  assert.ok((evJump & 1) !== 0, 'coyote jump fired');
  assert.ok(st[4] > 4.0, 'jump velocity applied');

  // Jump buffer: press jump in midair 0.05s before landing -> fires on touchdown
  const buf = new Float32Array(12);
  buf[9] = 1.0;
  assert.equal(bloodStepKinematics(buf, 0, 0, 0, 0.05, 1, 0) & 1, 0);
  assert.ok(buf[7] > 0.05, 'jump buffer active');
  const evLand = bloodStepKinematics(buf, 0, 0, 0, 0.016, 32, 0);
  assert.ok((evLand & 1) !== 0, 'buffered jump fired on landing');

  // Water buoyancy lifts submerged player
  const sw = new Float32Array(12);
  sw[9] = 1.0;
  const evSwim = bloodStepKinematics(sw, 0, 0, 0, 0.05, 0, 2.0);
  assert.ok((evSwim & 4) !== 0, 'swimming flag set');
  assert.ok(sw[4] > 0.1, 'buoyancy lifts upward');

  // Pit fall + void transfer detection (`vy < -6.0`)
  const pit = new Float32Array(12);
  pit[4] = -7.5;
  const evPit = bloodStepKinematics(pit, 0, 0, 0, 0.016, 64, 0);
  assert.ok((evPit & 2) !== 0 && (evPit & 8) !== 0, 'pit fall + transfer detected');
});

test('Physics: waist-high mantle/vault validation + critically-damped spring convergence', () => {
  assert.equal(bloodCheckMantle(0, 0.65, 3.0, 1.5, 0, 0), 1);
  assert.equal(bloodCheckMantle(0, 1.15, 3.2, 1.5, 0, 0), 2);
  assert.equal(bloodCheckMantle(0, 1.0, 2.4, 1.5, 0, 0), 0); // headroom < 1.70m
  assert.equal(bloodCheckMantle(0, 0.30, 3.0, 1.5, 0, 0), 0);
  assert.equal(bloodCheckMantle(0, 1.55, 4.0, 1.5, 0, 0), 0);
  assert.equal(bloodCheckMantle(0, 1.0, 3.0, 1.5, 1, 0), 0); // ducking
  assert.equal(bloodCheckMantle(NaN, 1.0, 3.0, 1.5, 0, 0), -1);

  const sp = new Float32Array([0, 0]);
  for (let i = 0; i < 60; i++) {
    const x = bloodSpringStep(sp, 1.0, 100.0, 1.0, 0.016);
    assert.ok(Number.isFinite(x) && x <= 1.0001, `no overshoot step ${i}: ${x}`);
  }
  approx(sp[0], 1.0, 0.002, 'spring converged to target');
});

// 5. Subsystem #2: Acoustics Core
test('Acoustics: 3-band Eyring/Sabine RT60, wall occlusion + Fresnel diffraction, Minnaert, ER pan', () => {
  const rtPool = bloodSolveRt60(24, 10, 30, 0.015, 0.02, 0.028, 0.7, 0);
  const rtSoft = bloodSolveRt60(6, 3, 6, 0.35, 0.65, 0.8, 0.5, 0);
  const rtOpen = bloodSolveRt60(24, 10, 30, 0.015, 0.02, 0.028, 0.7, 0.95);
  assert.ok(rtPool[1] > rtSoft[1] * 8, 'pool hall RT60 >> carpet room');
  assert.ok(rtPool[0] > rtPool[2], 'air + surface absorption makes RT60_low > RT60_high');
  assert.ok(rtOpen[1] < rtPool[1] * 0.15, 'open sky crushes RT60');

  const occSealed = bloodWallOcclusionDb(1, 0.5, 0.0, 0.0, 5.0);
  const occDoor = bloodWallOcclusionDb(1, 0.5, 0.6, 0.0, 5.0);
  assert.ok(occSealed[2] > occSealed[0] + 25, 'concrete wall crushes HF more than LF');
  assert.ok(occDoor[0] < occSealed[0] && occDoor[3] > occSealed[3], 'doorway Fresnel diffraction restores sound');

  approx(bloodMinnaertHz(0.001, 0), 3260.0, 0.5, '1mm bubble at surface');
  approx(bloodMinnaertHz(0.001, 10), 3260.0 * Math.SQRT2, 1.0, '1mm bubble at 10m depth');

  approx(bloodErPan(1, 0, 0, 1, 0, 0), 0.92, 1e-5, 'pan right');
  approx(bloodErPan(-1, 0, 0, 1, 0, 0), -0.92, 1e-5, 'pan left');
  approx(bloodErPan(0, 0, 1, 1, 0, 0), 0.0, 1e-5, 'pan center');
});

// 6. Subsystem #3: Netcode Core
test('Netcode: Cubic Hermite interpolation, >6m teleport snap guard, shortest-arc yaw slerp', () => {
  const out = new Float32Array(3);
  const rc0 = bloodHermiteInterp([0, 0, 0], [4, 0, 0], [4, 0, 0], [4, 0, 0], 1.0, 0.5, out);
  assert.equal(rc0, 0);
  approx(out[0], 2.0, 1e-5, 'hermite linear midpoint');

  const rc1 = bloodHermiteInterp([0, 0, 0], [0, 0, 0], [12, 3, -5], [0, 0, 0], 0.1, 0.25, out);
  assert.equal(rc1, 1, 'teleport > 6m must snap');
  approx(out[0], 12.0, 1e-5); approx(out[1], 3.0, 1e-5); approx(out[2], -5.0, 1e-5);

  const midYaw = bloodYawSlerp(3.0, -3.0, 0.5);
  approx(Math.abs(midYaw), Math.PI, 1e-3, 'shortest-arc across +-PI seam');
});

// 7. Subsystem #4, #5, #6: Lighting, Weapons, Radar & NaN resilience
test('Lighting (Hemi GI + Schlick Fresnel), Weapons, Radar & NaN fail-safety', () => {
  const giDry = bloodHemiGi([0, 1, 0], [0.8, 0.9, 1.0], [0.2, 0.1, 0.1], 0.0, 1.0);
  const giWet = bloodHemiGi([0, 1, 0], [0.8, 0.9, 1.0], [0.2, 0.1, 0.1], 1.0, 1.0);
  assert.ok(giWet[3] < giDry[3], 'wet surface darkens diffuse GI');
  assert.ok(giWet[4] > 0.9 && giDry[4] === 0, 'wet surface raises clearcoat boost');

  approx(bloodFresnelSchlick(1.0, 0.04, 0.0), 0.04, 1e-5, 'normal incidence F0');
  approx(bloodFresnelSchlick(0.0, 0.04, 0.0), 1.0, 1e-5, 'grazing smooth = 1.0');
  approx(bloodFresnelSchlick(0.0, 0.04, 0.4), 0.6, 1e-5, 'grazing rough = 1-rgh');

  const wp = bloodWeaponBallistics(2, 30, 1, 3.0);
  approx(wp[0], 54.0, 1e-4, 'rifle crit damage');
  approx(bloodRaySphereHit([0, 0, 0], [0, 0, 1], [0, 0, 10], 0.5, 50), 9.5, 1e-4, 'hitscan exact t');
  assert.equal(bloodRaySphereHit([0, 0, 0], [1, 0, 0], [0, 0, 10], 0.5, 50), -1.0);

  const rd = bloodRadarThreat([0, 0, 0], 0, [3, 1, 4], 2, 30);
  approx(rd[0], 5.0, 1e-4, 'radar horiz dist');
  assert.ok(rd[3] > 0.8 && rd[3] <= 1.0, 'close boss high urgency');

  // NaN / Infinity safety across all exports (zero NaN ever returned!)
  assert.ok(Number.isFinite(bloodMinnaertHz(NaN, Infinity)));
  assert.ok(Number.isFinite(bloodErPan(NaN, 0, 0, 0, 0, 0)));
  assert.ok(Number.isFinite(bloodYawSlerp(NaN, Infinity, NaN)));
  assert.ok(Number.isFinite(bloodFresnelSchlick(NaN, NaN, NaN)));
  const nanState = new Float32Array(12).fill(NaN);
  bloodStepKinematics(nanState, NaN, Infinity, NaN, NaN, 0, NaN);
  for (let i = 0; i < 12; i++) assert.ok(Number.isFinite(nanState[i]), `nanState[${i}] sanitized`);
});

// 8. Real 3-Trial Microbenchmark (ns/call on raw WASM exports + facade!)
const N = 200_000;
function benchNs(fn) {
  for (let i = 0; i < 10_000; i++) fn(i); // JIT warmup
  const trials = [];
  for (let t = 0; t < 3; t++) {
    const t0 = performance.now();
    let acc = 0;
    for (let i = 0; i < N; i++) acc += fn(i);
    const dtMs = performance.now() - t0;
    if (!Number.isFinite(acc)) throw new Error('NaN in benchmark');
    trials.push((dtMs * 1e6) / N);
  }
  trials.sort((a, b) => a - b);
  return trials[1]; // median ns/call
}

const bPtr = raw.blood_alloc(128, 16) >>> 0;
const benchResults = {
  dk_step_kinematics_ns: +benchNs(i => raw.dk_step_kinematics(bPtr, 12, 0.2, 0.8, i * 0.001, 0.016, 36, 0)).toFixed(1),
  dk_spring_step_ns: +benchNs(i => raw.dk_spring_step(bPtr, 2, 1.0, 100.0, 1.0, 0.016 + (i & 1) * 1e-4)).toFixed(1),
  dk_solve_rt60_ns: +benchNs(i => raw.dk_solve_rt60(16, 6, 20, 0.02, 0.03, 0.05, 0.55, (i & 7) * 0.05, bPtr, 8)).toFixed(1),
  dk_wall_occlusion_db_ns: +benchNs(i => raw.dk_wall_occlusion_db((i % 20) + 1, 0.5, 0.25, 0, 8, bPtr, 6)).toFixed(1),
  dk_minnaert_hz_ns: +benchNs(i => raw.dk_minnaert_hz(0.001 + (i & 15) * 1e-4, 4.0)).toFixed(1),
  dk_hermite_interp_ns: +benchNs(i => raw.dk_hermite_interp(0, 0, 0, 2, 0, 0, 3, 1, 2, 2, 0, 0, 0.1, (i & 15) / 16, bPtr, 3)).toFixed(1),
  dk_yaw_slerp_ns: +benchNs(i => raw.dk_yaw_slerp(2.8, -2.9, (i & 15) / 16)).toFixed(1),
  dk_hemi_gi_ns: +benchNs(i => raw.dk_hemi_gi(0, 1, 0, 0.8, 0.9, 1.0, 0.2, 0.15, 0.1, 0.4, 0.9, bPtr, 5)).toFixed(1),
  dk_fresnel_schlick_ns: +benchNs(i => raw.dk_fresnel_schlick((i & 15) / 16, 0.04, 0.1)).toFixed(1),
  facade_step_kinematics_ns: +(() => { const st = new Float32Array(12); return benchNs(i => bloodStepKinematics(st, 0.2, 0.8, i * 0.001, 0.016, 36, 0)); })().toFixed(1),
};
raw.blood_free(bPtr, 128);

console.log(`=== ALL ${passed}/${passed} E2E TESTS PASSED ===`);
console.log('BENCHMARK_MEDIAN_NS_PER_CALL:', JSON.stringify(benchResults));
