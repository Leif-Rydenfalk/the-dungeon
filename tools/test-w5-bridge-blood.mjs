import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';
import { getBloodTelemetry, getBloodWorld, initBloodEngine, bloodMinnaertHz } from '../public/blood-engine.js';
import { createWave4Bridge } from '../public/wave4-bridge.js';
import { buildSeedCard, toTranaGroupPostPayload } from '../public/trana-share.js';

const bytes = await readFile(new URL('../public/dungeon-world-blood.wasm', import.meta.url));
const mod = new WebAssembly.Module(bytes);
assert.deepEqual(WebAssembly.Module.imports(mod), []);
const bw = await getBloodWorld();
const names = WebAssembly.Module.exports(mod).map(e => e.name).filter(n => n.startsWith('bw_'));
const required = [
  'abi_version', 'aabb_contains', 'ray_aabb', 'slab_floor_y', 'room_hash', 'slide_bank_angle',
  'slide_speed_step', 'slide_launch_vy', 'stream_score', 'vram_evict_score', 'radar_rel_x', 'radar_rel_y',
  'radar_vert_band', 'damage_falloff', 'recoil_kick', 'reload_progress',
  'id_step', 'chamber_has_speaker', 'speaker_wall_axis', 'speaker_normal', 'speaker_coord',
  'speaker_mount_height', 'discovery_pct', 'discovery_milestone', 'ping_kind_sanitize', 'ping_alpha',
  'flash_on', 'flash_origin_y', 'flash_smooth', 'flash_intensity', 'crate_loot_roll', 'interact_score', 'distance',
  'forward', 'ping_coord', 'bearing', 'bound', 'arm_kick', 'arm_decay', 'step_sound', 'impact',
];
for (const suffix of required) {
  assert.ok(names.includes('bw_' + suffix), suffix);
  assert.equal(typeof bw['bw_' + suffix], 'function', suffix);
}

// With zero imports, an exported function index maps directly into the function
// section. Inspect signatures, including f32 which would pass Number-only tests.
let offset = 8;
function uint() {
  let n = 0, shift = 0, byte;
  do {
    assert.ok(offset < bytes.length && shift < 35);
    byte = bytes[offset++];
    n |= (byte & 127) << shift;
    shift += 7;
  } while (byte & 128);
  return n >>> 0;
}
const vec = read => Array.from({ length: uint() }, () => read());
const types = [], funcs = [], verified = [];
while (offset < bytes.length) {
  const section = bytes[offset++], size = uint(), end = offset + size;
  if (section === 1) vec(() => {
    assert.equal(bytes[offset++], 0x60);
    types.push([vec(() => bytes[offset++]), vec(() => bytes[offset++])]);
  });
  if (section === 3) funcs.push(...vec(uint));
  if (section === 7) vec(() => {
    const length = uint(), name = bytes.toString('utf8', offset, offset + length);
    offset += length;
    const kind = bytes[offset++], index = uint();
    if (kind !== 0 || !name.startsWith('bw_')) return;
    const [args, results] = types[funcs[index]];
    assert.equal(results.length, 1, name);
    assert.ok([...args, ...results].every(t => t === 0x7f || t === 0x7c), name);
    verified.push(name);
    if (required.slice(16).includes(name.slice(3))) {
      for (const bad of [NaN, Infinity, -Infinity, Number.MAX_VALUE, -Number.MAX_VALUE, -2147483648]) {
        for (let i = 0; i < args.length; i++) {
          const values = args.map((_, j) => i === j ? bad : 0.1);
          assert.ok(Number.isFinite(bw[name](...values)), name);
        }
      }
    }
  });
  offset = end;
}
assert.deepEqual(verified.sort(), names.sort());
assert.equal(bw.abiVersion(), 0x10000);
console.log('PASS', names.length, 'i32/f64 bw_* exports, finite edge cases, no imports');

assert.ok(await initBloodEngine());
const before = getBloodTelemetry();
assert.ok(before.active && before.modules >= 2 && Number.isFinite(before.avgNs));
bloodMinnaertHz(0.001);
bw.bw_discovery_pct(2, 4);
assert.equal(getBloodTelemetry().totalCalls, before.totalCalls + 2);
assert.equal(bw.bw_ping_kind_sanitize(-1), 0);
assert.equal(bw.bw_ping_kind_sanitize(4), 0);
assert.equal(bw.bw_ping_alpha(5, 10), 0.5);
assert.equal(bw.bw_flash_on(257), 1);
assert.equal(bw.bw_flash_intensity(0, 0, 5), 0);
assert.equal(bw.bw_flash_intensity(1, 0, 5), 1);
assert.equal(bw.bw_interact_score(3.1, 3, 3), -1);
assert.equal(bw.bw_discovery_pct(1, 0), 0);
assert.equal(bw.bw_discovery_pct(4, 3), 100);
assert.deepEqual([0, 24.9, 25, 50, 75, 99.9, 100].map(bw.bw_discovery_milestone), [0, 0, 1, 2, 3, 3, 4]);
console.log('PASS live engine and world telemetry, thresholds and clamping');

const rooms = Array.from({ length: 2048 }, (_, id) => ({
  name: 'Chamber ' + id, b: [id * 12, id * 12 + 10, -5, 1, -8, 8],
}));
const S = { w: { seed: '-93', discovered: [0], crates: [{ id: 8, p: [2, -4, 0], kind: 'ammo' }] }, pl: new Map() };
const player = { pid: 7, name: 'Explorer', body: { p: [1, -4, 0] } };
const sent = [], audio = [], shards = [], beams = [], banners = [];
const win = {};
let now = 100;
const bridge = createWave4Bridge({
  windowObj: win, S, L: { w: { rooms } }, locals: [player], now: () => now,
  send: m => sent.push(m), onDiscover: d => banners.push(d),
  snd: { notifyRoomEnter: (...a) => audio.push(a) },
  vfx: { shatterCrate: (...a) => shards.push(a), updateRemoteFlashlight: (...a) => beams.push(a) },
  pingOptions: { ttlMs: 2000, rateLimitMs: 0 },
});
const speakers = bridge.getChamberSpeakers();
assert.equal(bridge.getChamberSpeakers(), speakers);
const walls = [0, 0, 0, 0];
for (const speaker of speakers) {
  const { axis, roomId, normal: [nx, ny, nz], pos: [x, y, z] } = speaker;
  walls[axis]++;
  const [a, b, floor, ceiling, c, d] = rooms[roomId].b;
  assert.equal(nx * nx + nz * nz, 1);
  assert.equal(ny, 0);
  assert.ok(x > a && x < b && y > floor && y < ceiling && z > c && z < d);
  assert.ok(Math.abs((x - (a + b) / 2) * nx + z * nz + (nx ? 5 : 8) - 0.12) < 1e-8);
}
assert.deepEqual(walls, [58, 57, 48, 54]);
const wideA = bridge.getChamberSpeakers(rooms, '18446744073709551614');
const wideB = bridge.getChamberSpeakers(rooms, '18446744073709551615');
assert.notDeepEqual(wideA, wideB);
const speaker = speakers.find(s => s.roomId > 0);
const discovery = { t: 'discover', room: speaker.roomId, name: 'Blue Vault', found: 2, total: 4, pct: 94 };
assert.equal(bridge.onDiscover(discovery).milestone, 2);
bridge.onDiscover(discovery);
assert.equal(banners.length, 1);
assert.equal(audio.length, 0, 'remote discovery does not trigger local PA');
const silent = rooms.findIndex((_, id) => !bw.bw_chamber_has_speaker(-93, id));
bridge.onRoomEnter(silent);
assert.equal(audio.length, 0);
bridge.onRoomEnter(speaker.roomId);
bridge.onRoomEnter(speaker.roomId);
assert.deepEqual(audio, [[speaker.roomId, speaker.pos, { force: true }]]);
assert.equal(audio[0][1], speaker.pos);
assert.equal(win.__ddWave4.getHudState().chamber, 'Blue Vault');
assert.equal(bridge.getHudState().explorationPct, 50);
console.log('PASS 217/2048 PA rooms, four walls, wide seeds, shared mount and discovery deduplication');

for (const [i, kind] of ['look', 'loot', 'danger', 'rally', 'look'].entries()) {
  const res = bridge.emitPing(i, [i, 0, 1]);
  assert.equal(res.ping.kind, kind);
  assert.equal(sent.at(-1).kind, kind);
  assert.equal(sent.at(-1).k, kind);
}
assert.equal(bridge.onRemotePing({ t: 'ping', p: [2, 3, 4], by: 'B', kind: 2 }).ping.kind, 'danger');
assert.equal(bridge.onRemotePing({ t: 'ping', p: [NaN, 0, 0] }).accepted, false);
assert.equal(sent.length, 5, 'no remote echo');
assert.equal(bridge.pings.active().length, 6, 'tracker shares the bridge clock');
now += 1000;
assert.equal(bridge.getHudState().pings.length, 6);
assert.equal(bridge.getHudState().pings[0].alpha, 0.5);
now += 1000;
assert.equal(bridge.getHudState().pings.length, 0);
assert.equal(bridge.emitPing({ k: 2, p: [0, 0, 1] }).wire.k, 'danger');
console.log('PASS typed wire pings, remote filtering, decay and expiry');

assert.equal(bridge.onLocalFlashlightToggle(player, true), true);
assert.equal(bridge.onLocalFlashlightToggle(player, true), false);
assert.deepEqual(sent.at(-1), { t: 'flash', pid: 7, on: true });
const beforeReconnect = sent.length;
S.ws = {};
S.pl.set(8, { pid: 8, p: [2, -4, 4], f: 256, yaw: 0, pitch: 0 });
bridge.tick(0.05, now);
assert.equal(sent.length, beforeReconnect + 1);
assert.equal(beams.at(-1)[0], 8);
assert.deepEqual(beams.at(-1)[1], [2, -2.7, 4]);
assert.deepEqual(S.pl.get(8).p, [2, -4, 4]);
assert.ok(beams.at(-1)[4] > 0 && beams.at(-1)[4] < 1);
for (const [f, height] of [[258, 0.806], [260, 0.8], [262, 0.306]]) {
  S.pl.get(8).f = f;
  bridge.tick(0.05, now);
  assert.ok(Math.abs(beams.at(-1)[1][1] - (-4 + height)) < 1e-9);
}
const explicit = [3, 5, 1];
assert.equal(bridge.onRemoteFlashlight({ ...S.pl.get(8), pos: explicit }, true).pos, explicit);
assert.equal(bridge.onRemoteFlashlight({ pid: 7, on: true, p: [0, 0, 0] }), null);
S.pl.delete(8);
for (let i = 0; i < 10; i++) bridge.tick(0.1, now += 100);
assert.equal(bridge.getHudState().flashlights.length, 0);
assert.equal(beams.at(-1)[3], false);
console.log('PASS local toggle deduplication, reconnect, remote smoothing and disconnect');

const target = bridge.updateInteractionPrompt(player.body.p, [
  { id: 2, kind: 'door', p: [3.8, -4, 0], priority: 2 },
  { id: 3, kind: 'chest', p: [5, -4, 0], priority: 99 },
]);
assert.equal(target.id, 8);
assert.equal(bridge.getHudState().prompts, 16);
const broken = { t: 'crateBreak', id: 8, p: [2, -4, 0] };
assert.equal(bridge.onCrateBreak(broken).kind, 'ammo');
assert.equal(bridge.onCrateBreak(broken), null);
assert.equal(shards.length, 1);
assert.equal(bridge.getHudState().prompt, null);
assert.equal(bridge.updateInteractionPrompt(player.body.p, []), null);
assert.equal(bridge.onCrateBreak({ id: 44, p: [0, NaN, 0] }), null);
assert.equal(bridge.onCrateBreak({ id: 44, p: [1, 0, 0] }).kind, ['gold', 'ammo', 'relic'][bw.bw_crate_loot_roll(-93, 44)]);
console.log('PASS reach, prompt lifecycle, server crate precedence and deterministic fallback');

const card = bridge.buildCurrentSeedCard({ roomCode: '123456' });
assert.equal(card.discoveryPct, 50);
assert.equal(card.bloodModules, getBloodTelemetry().modules);
assert.match(toTranaGroupPostPayload(card).text, /50%.*Blood WASM modules [2-4]/);
assert.equal(buildSeedCard({ discoveryPct: Infinity }).discoveryPct, 0);
assert.equal(buildSeedCard({ discoveryPct: 250 }).discoveryPct, 100);
S.w = { seed: '4294967297', discovered: [2, 4] };
bridge.tick(0.01, now += 100);
assert.equal(bridge.getHudState().found, 2);
assert.equal(bridge.getHudState().discovery, null);
assert.notDeepEqual(bridge.getChamberSpeakers(), bridge.getChamberSpeakers(rooms, '1'));
bridge.dispose();
assert.equal(win.__ddWave4, undefined);
console.log('PASS Trana cards, world reset, 32-bit seed collision regression and disposal');

const oldSocket = new EventTarget();
const source = { ws: oldSocket };
const live = createWave4Bridge({ S: source, now: () => 10 });
const deliver = (target, packet) => target.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(packet) }));
deliver(oldSocket, { t: 'discover', room: 0, found: 1, total: 4 });
assert.equal(live.getHudState().pct, 25);
source.ws = new EventTarget();
live.tick();
deliver(oldSocket, { t: 'discover', room: 1, found: 2, total: 4 });
assert.equal(live.getHudState().pct, 25);
deliver(source.ws, { t: 'discover', room: 1, found: 2, total: 4 });
assert.equal(live.getHudState().pct, 50);
live.dispose();
deliver(source.ws, { t: 'discover', room: 2, found: 3, total: 4 });
assert.equal(live.getHudState().pct, 50);
console.log('PASS snapshot socket replacement and disposal');

if (process.env.W5_HARMONY) {
  const root = pathToFileURL(process.env.W5_HARMONY + '/');
  const { OfflineAudioContext } = await import(new URL('test/offline-audio.mjs', root));
  const { readyBloodDsp } = await import(new URL('web/js/blood-dsp.js', root));
  const { createDiegeticSpeakerMusic } = await import(new URL('web/js/game-music.js', root));
  await readyBloodDsp();
  const ctx = new OfflineAudioContext();
  const positions = [];
  const music = createDiegeticSpeakerMusic(ctx, ctx.createGain(), {
    seed: 53, compact: true, roomProbability: 0, onSpeakerPosition: p => positions.push(p),
  });
  const pa = createWave4Bridge({ seed: -93, rooms, snd: { notifyRoomEnter: music.onRoomEnter } });
  pa.onRoomEnter(silent);
  assert.equal(positions.length, 0);
  pa.onRoomEnter(speaker.roomId);
  assert.deepEqual(positions, [speaker.pos]);
  assert.deepEqual(music.getState().speakerPos, speaker.pos);
  music.dispose();
  pa.dispose();
  console.log('PASS Harmony PA callback matches visual position');
}

// Exercise renderer exports when built together, or inject real sibling binaries
// into the isolated branch without adding their artifacts to the bridge commit.
const modules = {};
for (const [key, env] of [['hud', 'W5_HUD_WASM'], ['bloodVfx', 'W5_VFX_WASM']]) {
  if (process.env[env]) {
    const data = Buffer.from(process.env[env], 'base64');
    const { instance } = await WebAssembly.instantiate(data, {});
    modules[key] = instance.exports;
  }
}
const view = createWave4Bridge({ ...modules, now: () => 0, snd: { getSpeakerMusicState: () => ({ active: true }) } });
view.onDiscover({ room: 0, total: 4, name: 'Entry' });
view.emitPing(3, [0, 0, 1]);
view.tick(0.016, 300);
view.setInteractionPrompt({ prompts: 16 });
const hud = view.getHudState(300);
if (modules.hud || hud.promptCode !== undefined) {
  assert.equal(hud.promptCode, 5);
  assert.equal(hud.bannerAlpha, 1);
  console.log('PASS HUD WASM banner and prompt');
}
if (modules.bloodVfx || hud.pings[0].scale !== undefined) {
  assert.ok(hud.pings[0].scale > 0 && hud.speakerPulse > 0);
  console.log('PASS VFX WASM speaker pulse and beacon');
}
view.dispose();
const memory = bw.raw.memory.buffer.byteLength;
const trials = [];
for (let j = 0; j < 3; j++) {
  let count = 0;
  const start = performance.now();
  for (let i = 0; i < 100000; i++) count += bw.raw.bw_chamber_has_speaker(42, i);
  trials.push(((performance.now() - start) * 10).toFixed(1));
  assert.ok(count > 9400 && count < 10600);
}
assert.equal(bw.raw.memory.buffer.byteLength, memory);
console.log('PASS speaker ns/call (three trials)', trials, 'stable linear memory', memory);
console.log('Wave 5 Blood bridge PASS', getBloodTelemetry());

// Exercise the actual snapshot reconciliation without creating a GPU context.
{
  const { runInNewContext } = await import('node:vm');
  const js = await readFile(new URL('../public/main.js', import.meta.url), 'utf8');
  const start = js.indexOf('function removeCrate('), end = js.indexOf('function applyWorld(', start);
  assert.ok(start >= 0 && end > start);
  const crateM = new Map(), statics = [];
  let disposed = 0;
  const sync = runInNewContext(js.slice(start, end) + '\nsyncCrates', {
    crateM, statics, touched() {},
    place(m) { statics.push({ m }); return m; },
    crateMesh([x,y,z]) { return { position: {x,y,z}, dispose() { disposed++; } }; },
  });
  const a = { id: 8, p: [1,2,3] }, b = { id: 9, p: [2,3,4] };
  sync([a,b]);
  const first = crateM.get(8);
  sync([a,b]);
  assert.equal(crateM.get(8), first);
  assert.equal(disposed, 0);
  sync([a]);
  assert.equal(crateM.has(9), false);
  assert.equal(statics.length, 1);
  sync([{ ...a, p: [3,2,1] }]);
  assert.notEqual(crateM.get(8), first);
  sync([]);
  sync([]);
  assert.equal(statics.length, 0);
  assert.equal(disposed, 3);
}
