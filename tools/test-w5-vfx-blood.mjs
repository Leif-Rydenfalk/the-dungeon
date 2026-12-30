// Run with node tools/test-w5-vfx-blood.mjs. No DOM, WebGL context or npm packages.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import * as T from '../public/three.module.js';
import { DEFAULT_WASM_URL, bloodVfx as bv, getBloodVfx, loadBloodVfx } from '../public/blood-vfx.js';
import { Vfx, poolBudgets } from '../public/vfx.js';
import { speakerMesh, updateSpeakerPulse, crateMesh, pingBeaconMesh, updatePingBeacon,
  ladderMesh, doorMesh, setDoorVisualState } from '../public/things.js';
import { createWeaponFeel, applyWeaponFeel, updateAmmoLED, animateReload } from '../public/arms.js';

const bytes = await readFile(DEFAULT_WASM_URL);
const module = new WebAssembly.Module(bytes);
assert.deepEqual(WebAssembly.Module.imports(module), []);
assert.equal(getBloodVfx(), bv);
assert.equal((await loadBloodVfx(module)).bv_abi_version(), 0x10000);
assert.equal((await loadBloodVfx(bytes)).bv_abi_version(), 0x10000);
assert.ok(bytes.length < 96 * 1024);
const memory = bv.memory.buffer;

// Read type, function and export sections. Function indices need no import
// adjustment because the actual binary was checked above. Calling with
// numbers alone would miss f32 parameters and i64 return values.
function signatures(buf) {
  let at = 8;
  function uint() {
    let n = 0, shift = 0, b;
    do {
      assert.ok(at < buf.length && shift < 35);
      b = buf[at++];
      n |= (b & 127) << shift;
      shift += 7;
    } while (b & 128);
    return n >>> 0;
  }
  const vector = fn => Array.from({ length: uint() }, () => fn());
  let types, functions;
  const exports = new Map();
  while (at < buf.length) {
    const id = buf[at++], size = uint(), end = at + size;
    assert.ok(end <= buf.length);
    if (id === 1) types = vector(() => {
      assert.equal(buf[at++], 0x60);
      return [vector(uint), vector(uint)];
    });
    if (id === 3) functions = vector(uint);
    if (id === 7) vector(() => {
      const len = uint(), name = buf.toString('utf8', at, at+len);
      at += len;
      const kind = buf[at++], index = uint();
      if (kind === 0) exports.set(name, types[functions[index]]);
    });
    at = end;
  }
  return exports;
}

const abi = signatures(bytes);
for (const [name, [params, results]] of abi)
  assert.ok([...params, ...results].every(t => t === 0x7f || t === 0x7c), name);
const expected = `abi_version frame surface water_depth
  casing_step_x casing_step_y casing_step_z casing_bounce_gain casing_bounce_pitch
  casing_velocity casing_spin casing_contact casing_floor casing_eject
  particle_count particle_velocity particle_drag particle_fade particle_size particle_life
  particle_step particle_step_horiz particle_move particle_reflect particle_drift particle_profile bubble_wobble
  weapon_phase weapon_sway_x weapon_sway_y weapon_lag weapon_rate weapon_kick weapon_impulse
  weapon_bob_roll weapon_recoil_step weapon_pose weapon_reload weapon_ammo_led weapon_led_pulse
  speaker_pulse beacon_scale beacon_alpha`.split(/\s+/).map(s => 'bv_' + s).sort();
assert.deepEqual([...abi.keys()].filter(k => k.startsWith('bv_')).sort(), expected);
for (const name of expected) {
  const [args, results] = abi.get(name);
  assert.equal(results.length, 1, name);
  assert.equal(bv[name].length, args.length);
  for (const bad of [NaN, Infinity, -Infinity, Number.MAX_VALUE, -Number.MAX_VALUE, 0, -1, 2147483647]) {
    const inputs = args.map(() => bad);
    assert.ok(Number.isFinite(bv[name](...inputs)), name);
    for (let i = 0; i < inputs.length; i++) {
      inputs.fill(1);
      inputs[i] = bad;
      assert.ok(Number.isFinite(bv[name](...inputs)), name + ' argument ' + i);
    }
  }
}
console.log('WASM', bytes.length, 'bytes, imports [] and', expected.length, 'finite i32/f64 bv_* exports');

const near = (x, y, eps = 1e-6) => assert.ok(Math.abs(x-y) < eps, x+' != '+y);
const at = [0, 1, 0], dir = [0, 0, 1], up = [0, 1, 0];
const opts = { compact: true };
const caps = poolBudgets(opts);
for (const [pool, limit] of Object.entries({ soft:200, sparks:140, tracers:12, rings:6, shafts:6,
  coneSeg:16, casings:12, remoteLights:2 })) {
  assert.ok(caps[pool] > 0 && caps[pool] <= limit, pool);
}
assert.ok(poolBudgets().casings > caps.casings);
assert.deepEqual([4,3,16,9].map(v => bv.bv_surface(v,0)), [0,1,2,3]);
assert.equal(bv.bv_surface(3,1), 4);
for (const key of ['pitch','gain'])
  assert.equal(new Set([0,1,2,3,4].map(m => bv['bv_casing_bounce_'+key](m,4))).size, 5);
const fx = new Vfx(new T.Scene(), new T.Scene(), new T.Scene(), opts);
fx.materialImpact(null, up, 0);
fx.barrelSmoke(at, null);
fx.shatterCrate(undefined);
fx.emitBubbles(null);
assert.equal(fx.sCount + fx.kCount, 0);
assert.equal(fx.updateRemoteFlashlight(0, at, dir, true, -.5), false);
assert.equal(fx.stats().remoteLights, 0);
for (let mat = 0; mat < 5; mat++) {
  fx.clear();
  const events = [];
  fx.spawnCasing([0,-.8,0], [1,-2,1], -1, mat, (p, surface, pitch, gain) => {
    near(p[1], -1);
    assert.equal(surface, mat);
    assert.ok(pitch > 0 && gain > 0 && gain <= 1);
    events.push(gain);
  });
  for (let i = 0; i < 140; i++) fx.update(1/60);
  assert.ok(events.length >= 1 && events.length <= 6, 'bounded rest');
  if (mat === 4) assert.equal(events.length, 1);
  if (mat === 1) assert.ok(events.length > 1);
  assert.ok(events.slice(1).every((v,i) => v < events[i]));
  assert.equal(fx.casings[0].sleeping, true);
  assert.equal(fx.casingMesh.count, 1);
}
fx.clear();
let strikes = 0;
fx.spawnCasing([0, .8, 0], [1,-2,1], 0, 1, () => strikes++);
fx.spawnCasing([0, 0, 0], [0,0,0], 0, 1, () => assert.fail('resting case made noise'));
for (let i = 0; i < 22; i++) fx.update(.1);
assert.ok(strikes > 0 && strikes <= 5 && fx.casings[0].sleeping && fx.casings[1].sleeping);
fx.clear();
let surface;
fx.onBounce = (p, mat) => { surface = mat; };
fx.spawnCasing([0,.02,0], [0,-1,0]);
fx.update(.05, { cell: (x,y,z) => y < 0 ? 9 : 0 });
assert.equal(surface, 3);
fx.clear();
fx.emitBubbles(at, 2);
const y = fx.spy[0];
fx.update(.05);
assert.ok(fx.spy[0] > y && fx.svx[0] !== 0);
fx.barrelSmoke(at, dir);
assert.ok(fx.sCount > 2);
fx.impact(at, up, 3);
assert.ok(fx.kglow[0] > 2);
fx.impact(at, up, 9);
assert.ok(fx.kstretch[fx.kCount-1] > 1);
fx.impact(at, up, 0, true);
assert.equal(fx.rCount, 1);
fx.shatterCrate(at, 42);
const launch = fx.kvx[fx.kCount-1];
fx.clear();
fx.shatterCrate(at, 42);
assert.equal(fx.kvx[fx.kCount-1], launch);
fx.clear();
fx.shatterCrate(at, 0x7fffffff);
assert.equal(new Set(fx.kvx.subarray(0, fx.kCount)).size, fx.kCount);
for (let i = 0; i < 60; i++) fx.update(.05);
assert.equal(fx.kCount, 0);
assert.ok(fx.updateRemoteFlashlight(0, at, dir, true));
assert.ok(fx.updateRemoteFlashlight(1, at, up, true, .5));
near(fx.remoteLights[0].mesh.material.uniforms.uConeK.value, .035);
near(fx.remoteLights[1].mesh.material.uniforms.uConeK.value, .0175);
assert.equal(fx.updateRemoteFlashlight(2, at, dir, true), false);
fx.updateRemoteFlashlight(0, null, null, false);
assert.ok(fx.updateRemoteFlashlight(2, at, dir, true));
assert.equal(fx.stats().remoteLights, 2);
fx.clear();

const speaker = speakerMesh(at, [1,0,0]), crate = crateMesh(at, 7), ping = pingBeaconMesh('danger');
const door = doorMesh({ x:[0,2], y:[0,3], z:[0,.3], k:0 });
const ladder = ladderMesh([0,.3,0,3,0,.8,0,1]);
near(new T.Vector3(0,0,1).applyQuaternion(speaker.quaternion).x, 1);
const peak = updateSpeakerPulse(speaker, 1, .1);
assert.ok(peak > .9 && updateSpeakerPulse(speaker, 0, .1) < peak);
updatePingBeacon(ping, .6);
near(ping.scale.x, bv.bv_beacon_scale(.6));
near(ping.material.opacity, bv.bv_beacon_alpha(.6));
door.position.y = 7;
setDoorVisualState(door, false, true);
const locked = door.userData.indicator.material.color.getHex();
setDoorVisualState(door, true);
assert.notEqual(door.userData.indicator.material.color.getHex(), locked);
assert.equal(door.position.y, 7);
for (const mesh of [speaker, crate, ping, door, ladder]) {
  assert.ok(mesh.isMesh && mesh.geometry.attributes.position.array.every(Number.isFinite));
  mesh.dispose();
}
const gun = new T.Group(), holder = new T.Scene();
holder.add(gun);
for (const [ammo,state] of [[30,0],[9,1],[3,2],[0,2]]) assert.equal(updateAmmoLED(gun, ammo, 30, 0), state);
const led = gun.userData.ammoLED, red = led.material.color.r;
updateAmmoLED(gun, 2, 30, .25);
assert.equal(gun.userData.ammoLED, led);
assert.ok(led.material.color.r < red);
const feel = createWeaponFeel();
feel.impulseRecoil(1);
const pose = feel.update(.05, { sprint:true, speed:6, yaw:0 });
assert.ok(pose.pz < -.025);
applyWeaponFeel(gun, feel);
animateReload(gun, 1, .6);
assert.ok(gun.position.toArray().every(Number.isFinite));
assert.equal(feel.update(.05, { speed:NaN, turnYaw:Infinity }), pose);
gun.removeFromParent();
assert.equal(gun.userData.ammoLED, null);
console.log('PASS casing acoustics, burst profiles, water, smoke, remote beams, props and weapon controls');

const sink = { add() {} };
const arrays = Object.values(fx).filter(ArrayBuffer.isView);
const heap = arrays.reduce((n,a) => n+a.byteLength, 0);
assert.ok(heap < 48*1024, 'compact CPU pool bytes ' + heap);
const buffers = new Set();
for (const mesh of [fx.casingMesh, fx.tracerMesh, fx.ringMesh, fx.coneMesh, fx.shaftMesh, fx.muzzleMesh]) {
  for (const attr of [...Object.values(mesh.geometry.attributes), mesh.geometry.index, mesh.instanceMatrix])
    if (attr) buffers.add(attr.array.buffer);
}
const gpu = [...buffers].reduce((n,b) => n+b.byteLength, 0);
assert.ok(gpu < 128*1024, 'compact mesh attribute and index bytes ' + gpu);
function frame(i) {
  if (i%4 === 0) {
    fx.muzzleFlash(1, at, dir);
    fx.materialImpact(at, up, i%5);
    fx.emitBubbles(at);
    fx.shatterCrate(at, i);
  }
  fx.update(1/60);
  fx.drawCubesInto(sink);
  fx.drawSoftInto(sink);
  fx.syncMeshes();
}
for (let i = 0; i < 80; i++) {
  fx.splash(0,0,0);
  fx.muzzleFlash(1, at, dir);
  fx.spawnTracer(0,0,0,1,1,1);
}
fx.update(.01);
const stress = fx.stats();
for (const name of ['soft','sparks','tracers','rings','casings']) assert.equal(stress[name], caps[name], name);
for (let i = 0; i < 240; i++) frame(i);
const times = [];
for (let run = 0; run < 3; run++) {
  const start = performance.now();
  for (let i = 0; i < 1000; i++) frame(i);
  times.push((performance.now()-start)/1000);
}
const current = Object.values(fx).filter(ArrayBuffer.isView);
assert.equal(current.length, arrays.length);
arrays.forEach((a,i) => {
  assert.equal(a, current[i]);
  assert.ok(a.every(Number.isFinite));
});
fx.dispose();
console.log('Compact pool bytes', heap, 'mesh buffer bytes', gpu, '3 x 1000 stress frames ms/frame', times.map(t => t.toFixed(4)));
assert.ok([...times].sort((a,b) => a-b)[1] < .2, 'compact VFX median exceeded 0.2 ms/frame');

// Observe real Three disposal events, including instance buffers. Shared
// geometry is counted once. Existing scene objects must survive teardown.
const scene = new T.Scene(), water = new T.Scene(), view = new T.Scene();
const sentinel = new T.Group();
scene.add(sentinel);
let released = 0;
for (let i = 0; i < 1000; i++) {
  const v = new Vfx(scene, water, view, opts);
  const resources = new Set();
  for (const root of [scene,water,view]) for (const m of root.children) {
    if (!m.isMesh) continue;
    resources.add(m.geometry);
    resources.add(m.material);
    if (m.isInstancedMesh) resources.add(m);
  }
  assert.ok(resources.size >= 16);
  for (const resource of resources) resource.addEventListener('dispose', () => {
    assert.ok(resources.delete(resource), 'double disposal');
    released++;
  });
  v.muzzleFlash(0, at, dir);
  v.updateRemoteFlashlight(i, at, dir, true);
  v.update(.016);
  v.clear();
  assert.ok(v.remoteLights.every(s => s.id === null && !s.mesh.visible));
  assert.equal(v.casingMesh.count, 0);
  v.muzzleFlash(1, at, dir);
  v.update(.016);
  v.syncMeshes();
  assert.equal(v.casingMesh.count, 1);
  v.dispose();
  v.dispose();
  assert.equal(resources.size, 0);
  assert.equal(scene.children.length, 1);
  assert.equal(scene.children[0], sentinel);
  assert.equal(water.children.length + view.children.length, 0);
  assert.equal(v.onBounce, null);
  assert.ok(v.casings.every(c => !c.active && !c.callback));
}
assert.equal(bv.memory.buffer, memory, 'WASM memory grew');
console.log('PASS 1000 clear/reuse/dispose cycles,', released, 'resources released exactly once, no scene residue or WASM growth');
