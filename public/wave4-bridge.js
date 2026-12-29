// Game events, transport and renderer hooks. Geometry and curves live in Blood.
import { getBloodWorld, getBloodTelemetry, trackBlood } from './blood-engine.js';
import { PingTracker, buildSeedCard, shareToTrana } from './trana-share.js';

// The HUD and VFX packages land independently and own their WASM instances.
const [bw, ui, fx] = await Promise.all([
  getBloodWorld(),
  import('./blood-hud.js').catch(() => null),
  import('./blood-vfx.js').catch(() => null),
]);
export const BRIDGE_VERSION = 'wave5-1.0.0';
const kinds = ['look', 'loot', 'danger', 'rally'];
const loot = ['gold', 'ammo', 'relic'];
const components = [0, 1, 2];
const origin = [0, 0, 0];
const entries = col => col?.values?.() ?? [];
const vector = v => v?.length === 3 && components.every(i => Number.isFinite(v[i]));
const round2 = n => Number(n.toFixed(2));
const bound = bw.bw_bound;
const forward = (yaw, pitch) => components.map(i => bw.bw_forward(yaw, pitch, i));
const dist = (a, b) => bw.bw_distance(a[0], a[1], a[2], b[0], b[1], b[2]);
const depth = p => bound(-p[1], 0, Number.MAX_VALUE);
function call(obj, name, ...args) {
  try { return obj?.[name]?.(...args); } catch { return undefined; }
}

function seedKey(seed) {
  if (Number(seed) === (Number(seed) | 0)) return Number(seed);
  const str = String(seed);
  let key = 0;
  for (let i = 0; i < str.length; i++) key = bw.bw_id_step(key, str.charCodeAt(i));
  return key;
}

function mount(seed, room, roomId) {
  const b = room?.b;
  if (b?.length !== 6 || !b.every(Number.isFinite) || !bw.bw_chamber_has_speaker(seed, roomId)) return;
  const axis = bw.bw_speaker_wall_axis(seed, roomId);
  const normal = components.map(i => bw.bw_speaker_normal(axis, i));
  const pos = [bw.bw_speaker_coord(b[0], b[1], normal[0]), bw.bw_speaker_mount_height(b[2], b[3]),
    bw.bw_speaker_coord(b[4], b[5], normal[2])];
  return { roomId, axis, normal, pos };
}

function contains(room, pos) {
  const b = room?.b;
  return b?.length === 6 && bw.aabbContains(...pos, b[0], b[2], b[4], b[1], b[3], b[5], 0.6);
}

function pingKind(value) {
  const code = typeof value === 'string' ? kinds.indexOf(value) : value;
  return kinds[bw.bw_ping_kind_sanitize(Number.isSafeInteger(code) && code === (code | 0) ? code : 0)];
}

export function createWave4Bridge(deps = {}) {
  const { S, L, locals = [], blocks, world, canvas, arms, wrist } = deps;
  const win = deps.windowObj === undefined ? globalThis.window : deps.windowObj;
  const clock = deps.now ?? (() => performance.now());
  const snd = deps.snd ?? deps.audio;
  const vfx = () => deps.vfx ?? win?.__dd?.vfx;
  const bh = trackBlood(deps.hud ?? ui?.hud ?? {}, 'bh_');
  const bv = trackBlood(deps.bloodVfx ?? fx?.bloodVfx ?? {}, 'bv_');
  const pings = deps.pings instanceof PingTracker ? deps.pings : new PingTracker({ ...deps.pingOptions, now: clock });
  const primary = () => locals.find(l => l?.body) ?? locals[0];
  const rooms = () => L?.w?.rooms ?? S?.w?.rooms ?? deps.rooms ?? [];
  const seed = () => S?.w?.seed ?? L?.w?.seed ?? deps.seed ?? 0;
  const interval = bound(deps.radarIntervalMs ?? 80, 16, 1000);
  const range = bound(deps.radarRangeM ?? 42, 10, 120);
  const visited = new Set(), broken = new Set(), beams = new Map(), tracks = new WeakMap();
  const telemetry = { mantles: 0, landings: 0, waterPlunges: 0, footstepVelocityCalls: 0,
    stepSmoothSamples: 0, radarUpdates: 0, listenerYawUpdates: 0, lastListenerYaw: null,
    lastStepSmooth: 0, lastLandingVelocity: 0 };
  let { streaming, netcode } = deps;
  let lastSharedCard = null, lastShareResult = null, lastRadarAt = -Infinity;
  let socket, key, seedValue, lastRooms, speakers, seenWorld, currentRoom = -1;
  let discovery = null, found = 0, total = 0, prompt = null, prompts = 0, pulse = 0;

  // Bind once per connection, including reconnects. The legacy dispatcher
  // already owns pings. Ignore unrelated snapshots without decoding them.
  function receive({ data }) {
    if (typeof data !== 'string' || !/"t"\s*:\s*"(discover|crateBreak)"/.test(data)) return;
    let msg;
    try { msg = JSON.parse(data); } catch { return; }
    if (msg?.t === 'discover') onDiscover(msg);
    if (msg?.t === 'crateBreak') onCrateBreak(msg);
  }
  function clearBeams() {
    for (const b of beams.values()) call(vfx(), 'updateRemoteFlashlight', b.pid, b.pos, b.dir, false, 0);
    beams.clear();
  }
  function syncWorld() {
    if (socket !== S?.ws) {
      call(socket, 'removeEventListener', 'message', receive);
      socket = S?.ws;
      call(socket, 'addEventListener', 'message', receive);
    }
    if (seedValue !== seed()) {
      if (seedValue !== undefined) pings.clear();
      seedValue = seed();
      key = seedKey(seedValue);
      visited.clear();
      broken.clear();
      clearBeams();
      prompts = pulse = 0;
      found = total = 0;
      discovery = speakers = seenWorld = prompt = null;
      currentRoom = -1;
    }
    if (S?.w && seenWorld !== S.w) {
      seenWorld = S.w;
      for (const id of entries(seenWorld.discovered)) visited.add(id);
      if (visited.size > found) found = visited.size;
    }
  }
  syncWorld();

  function getChamberSpeakers(list = rooms(), worldSeed = seed()) {
    syncWorld();
    if (speakers && lastRooms === list && worldSeed === seedValue) return speakers;
    const result = [], k = seedKey(worldSeed);
    list.forEach((room, id) => {
      const speaker = mount(k, room, id);
      if (speaker) result.push(speaker);
    });
    if (worldSeed === seedValue) { lastRooms = list; speakers = result; }
    return result;
  }

  // Local entry drives the PA, independent of who first discovered this room.
  function onRoomEnter(roomId) {
    if (currentRoom === roomId) return;
    currentRoom = roomId;
    if (roomId < 0) return;
    const speaker = getChamberSpeakers().find(s => s.roomId === roomId);
    if (speaker) call(snd, 'notifyRoomEnter', roomId, speaker.pos, { force: true });
    return speaker;
  }

  function progress() {
    const count = total || rooms().length;
    const pct = bw.bw_discovery_pct(found, count);
    return { found, total: count, pct, milestone: bw.bw_discovery_milestone(pct) };
  }

  function onDiscover(msg) {
    if (!msg) return null;
    syncWorld();
    const id = msg.room ?? msg.roomId ?? msg.id;
    if (!Number.isInteger(id) || id < 0 || visited.has(id)) return null;
    visited.add(id);
    if (Number.isInteger(msg.total) && msg.total > 0) total = msg.total;
    if (Number.isInteger(msg.found) && msg.found > found) found = msg.found;
    if (visited.size > found) found = visited.size;
    const room = rooms()[id];
    discovery = { room: id, name: msg.name || room?.name || room?.th || 'Dungeon Chamber',
      by: msg.by, depth: msg.depth, at: clock(), ...progress() };
    call(primary()?.wr ?? wrist, 'say', discovery.name, '#78e6ff');
    call(deps, 'onDiscover', discovery);
    return discovery;
  }

  function pingPosition(local) {
    const eye = local?.eye ?? local?.cp ?? local?.body?.p;
    if (!eye) return origin;
    const dir = forward(local.yaw, local.pitch);
    const hit = call(world, 'ray', eye, dir, 45);
    if (!(hit?.t > 0.25 && hit.t <= 45)) return local.body?.p ?? eye;
    return components.map(i => bw.bw_ping_coord(eye[i], dir[i], hit.t, hit.n?.[i] ?? origin[i]));
  }

  function recordPing(input, opts, local) {
    const res = pings.add(input, { now: opts.now ?? clock(), bypassRateLimit: opts.bypassRateLimit });
    if (!res.accepted) return res;
    const { ping, wire } = res;
    if (local !== null) {
      if (local?.pid) wire.pid = local.pid;
      if (kinds.includes(wire.k)) wire.kind = wire.k;
      if (wire.l) wire.label = wire.l;
      call(deps, 'send', wire);
      call(local?.wr, 'say', `PING ${ping.kind.toUpperCase()}`, ping.color);
    }
    if (snd?.ping) call(snd, 'ping', ping.pos, ping.kind);
    else call(snd, 'sfx', 'tick', local === null ? 0.55 : 0.65, ping.pos);
    return res;
  }
  function dropPing(opts = {}) {
    const local = opts.player ?? primary();
    return recordPing({ label: opts.label, color: opts.color, kind: opts.kind ?? 'beacon', pos: opts.pos ?? pingPosition(local),
      by: opts.by || local?.name || 'Explorer' }, opts, local);
  }
  function emitPing(kind, pos, opts = {}) {
    if (kind && typeof kind === 'object') opts = kind;
    else opts = { ...opts, kind, pos };
    return dropPing({ ...opts, kind: pingKind(opts.kind ?? opts.k), pos: opts.pos ?? opts.p });
  }
  function onRemotePing(msg, opts = {}) {
    if (typeof msg === 'string') {
      try { msg = JSON.parse(msg); } catch { msg = null; }
    }
    const kind = msg?.kind ?? msg?.k;
    const packet = ['beacon', 'chest', 'stairs', 'exit'].includes(kind) ? msg : { ...msg, kind: pingKind(kind) };
    return recordPing(packet, opts, null);
  }
  function activePings(now) {
    return pings.active(now).map(p => {
      const age = now - p.createdAt;
      return { ...p, alpha: bw.bw_ping_alpha(age, pings.ttlMs), scale: bv.bv_beacon_scale?.(age / 1000) };
    });
  }

  function onLocalFlashlightToggle(player, on = player?.torch) {
    if (typeof player === 'boolean') { on = player; player = primary(); }
    if (!player || typeof on !== 'boolean' || (socket?.readyState != null && socket.readyState !== 1)) return false;
    const tr = track(player);
    if (tr.torch === on && tr.pid === player.pid && tr.socket === socket) return false;
    tr.socket = socket;
    tr.pid = player.pid;
    tr.torch = player.torch = on;
    call(deps, 'send', { t: 'flash', pid: player.pid, on });
    return true;
  }
  function onRemoteFlashlight(msg, snapshot = false) {
    const pid = msg?.pid;
    if (!Number.isInteger(pid) || locals.some(l => l?.pid === pid)) return null;
    const on = !msg.dead && (typeof msg.on === 'boolean' ? msg.on : !!bw.bw_flash_on(msg.f));
    let beam = beams.get(pid);
    if (!beam && !on) return null;
    const pos = msg.pos ?? msg.p ?? S?.pl?.get(pid)?.p ?? beam?.pos;
    if (!vector(pos)) return null;
    const dir = beam?.target ?? [0, 0, 0];
    const supplied = vector(msg.dir);
    for (const i of components) dir[i] = supplied ? msg.dir[i] : bw.bw_forward(msg.yaw, msg.pitch, i);
    if (!beam) {
      beam = { pid, power: 0, dir: [...dir], target: dir, origin: [0, 0, 0] };
      beams.set(pid, beam);
    }
    if (snapshot && !msg.pos && msg.p) {
      beam.origin[0] = pos[0];
      beam.origin[1] = bw.bw_flash_origin_y(pos[1], msg.f);
      beam.origin[2] = pos[2];
      beam.pos = beam.origin;
    } else beam.pos = pos;
    beam.on = on;
    beam.snapshot = snapshot;
    beam.battery = msg.battery ?? 1;
    return beam;
  }
  function updateBeams(dt, now) {
    for (const [id, b] of beams) {
      if (b.snapshot && !S?.pl?.has?.(id)) b.on = false;
      for (const i of components) b.dir[i] = bw.bw_flash_smooth(b.dir[i], b.target[i], dt);
      b.power = bw.bw_flash_smooth(b.power, b.on ? bw.bw_flash_intensity(b.battery, now, id) : 0, dt);
      call(vfx(), 'updateRemoteFlashlight', id, b.pos, b.dir, b.power > 0, b.power);
      if (!b.on && !b.power) beams.delete(id);
    }
  }

  function onCrateBreak(msg) {
    syncWorld();
    const id = msg?.id;
    if (!Number.isInteger(id) || id < 0 || broken.has(id)) return null;
    const crate = S?.w?.crates?.find(c => c.id === id);
    const pos = msg.p ?? msg.pos ?? crate?.p;
    if (!vector(pos)) return null;
    broken.add(id);
    const kind = crate?.kind ?? msg.kind ?? loot[bw.bw_crate_loot_roll(key, id)];
    const event = { id, pos, kind, by: msg.by };
    call(vfx(), 'shatterCrate', pos, bw.bw_room_hash(key, id, 0));
    call(snd, 'sfx', 'crate_shatter', 1, pos);
    call(deps, 'onCrateBreak', event);
    if (prompt?.kind === 'crate' && prompt.id === id) setInteractionPrompt(null);
    return event;
  }
  function setInteractionPrompt(target, mask = target?.prompts ?? 0) {
    prompt = target;
    prompts = mask;
    return prompt;
  }
  function updateInteractionPrompt(pos, candidates = L?.w?.uses, crates = S?.w?.crates) {
    let best = -1, target = null;
    for (const source of [candidates, crates]) {
      for (const obj of entries(source)) {
        const crate = source === crates || obj?.kind === 'crate';
        if (!vector(obj?.p) || (crate && broken.has(obj.id))) continue;
        if (['heart', 'idol', 'chest'].includes(obj.kind) && S?.got?.has?.(obj.id)) continue;
        const mask = obj.prompts ?? (crate ? 16 : obj.kind === 'ladder' ? 4 :
          obj.kind === 'door' ? ((S?.open?.[obj.id] ?? obj.open) ? 2 : 1) : obj.kind === 'chest' ? 1 : 0);
        if (!mask) continue;
        const distance = dist(pos, obj.p);
        const score = bw.bw_interact_score(distance, obj.priority ?? 0, 3);
        if (score <= best) continue;
        best = score;
        target = { id: obj.id, kind: crate ? 'crate' : obj.kind, distance, score,
          prompts: mask };
      }
    }
    return setInteractionPrompt(target);
  }

  function getHudState(now = clock()) {
    const stats = progress();
    return { ...stats, explorationPct: stats.pct, discoveryPct: stats.pct, discovery,
      chamber: discovery?.name ?? '', discoveryAt: discovery?.at ?? 0,
      bannerAlpha: discovery ? bh.bh_banner_alpha?.(now - discovery.at) : 0,
      prompt, prompts, promptCode: bh.bh_select_prompt?.(prompts),
      paActive: !!call(snd, 'getSpeakerMusicState')?.active, speakerPulse: pulse,
      get pings() { return activePings(now); }, get flashlights() { return [...beams.values()]; },
      get blood() { return getBloodTelemetry(); } };
  }

  function buildCurrentSeedCard(opts = {}) {
    syncWorld();
    const local = opts.player ?? primary();
    const pos = opts.pos ?? local?.body?.p ?? origin;
    const room = rooms().find(r => contains(r, pos));
    return buildSeedCard({
      roomCode: call(deps, 'getRoomCode') || globalThis.location?.pathname?.match(/\/(\d{6})\/?$/)?.[1],
      buildSha: call(deps, 'getBuildSha') || globalThis.document?.querySelector?.('#build')?.textContent?.match(/\b[\da-f]{7,40}\b/i)?.[0],
      mode: S?.w?.nightmare ? 'nightmare' : 'dream', pos, seed: seed(), depthM: depth(pos),
      roomName: call(deps, 'getRoomName', pos) || room?.name || room?.th,
      playerName: local?.name, origin: globalThis.location?.href, ...opts,
      discoveryPct: progress().pct, bloodModules: getBloodTelemetry().modules,
    });
  }
  async function shareCurrentWorld(opts = {}) {
    const card = opts.card?.schema ? opts.card : buildCurrentSeedCard(opts);
    const result = await shareToTrana(card, { ...call(deps, 'getTranaConfig'), canvas, ...opts });
    lastSharedCard = result.card || card;
    lastShareResult = result;
    if (result.ok) call((opts.player ?? primary())?.wr, 'say',
      result.channel === 'trana' ? 'SHARED TO TRANA' : 'SEED CARD READY', '#78e6ff');
    return result;
  }
  function attachMenu(menu) {
    if (!menu || typeof menu !== 'object') return false;
    const hooks = { onDropPing: dropPing, onShareTrana: shareCurrentWorld };
    try {
      Object.assign(menu, hooks);
      if (menu.act) {
        menu.act.onDropPing ??= dropPing;
        menu.act.dropPing ??= dropPing;
        menu.act.onShareTrana ??= shareCurrentWorld;
        menu.act.shareTrana ??= shareCurrentWorld;
      }
    } catch {}
    call(menu, 'setHandlers', hooks);
    call(menu, 'setWave4Hooks', hooks);
    return true;
  }

  function track(local) {
    if (!tracks.has(local)) tracks.set(local, {
      ground: !!local.body?.ground, swim: !!local.body?.swim, vy: local.body?.v?.[1] || 0,
      step: 0, lastSound: -Infinity, vaultDip: 0, landDip: 0, recoil: 0, stepOffset: 0,
    });
    return tracks.get(local);
  }
  function onWeaponFire(local, weapon = 0) {
    if (!local) return;
    const tr = track(local), strength = bw.bw_arm_kick(weapon);
    tr.recoil = bound(tr.recoil + strength, 0, 0.32);
    call(arms, 'recoil', local, strength, 'fire');
  }
  function applyArmsDynamics(local, dt) {
    if (!local) return;
    const tr = track(local);
    local.vaultDip = tr.vaultDip = bw.bw_arm_decay(tr.vaultDip, dt, 0);
    local.landDip = tr.landDip = bw.bw_arm_decay(tr.landDip, dt, 0);
    local.stepOffset = tr.stepOffset = bw.bw_arm_decay(tr.stepOffset, dt, 1);
    tr.recoil = bw.bw_arm_decay(tr.recoil, dt, 0);
    const gun = local.guns?.[local.w];
    if (gun?.userData?.on && gun.position && gun.rotation) {
      gun.position.y -= tr.vaultDip * 0.35 + tr.landDip * 0.25;
      gun.position.z -= tr.recoil * 0.15;
      gun.rotation.x += tr.recoil * 0.4 - tr.vaultDip * 0.45 - tr.landDip * 0.2;
    }
  }
  function onPhysicsStep(local, dt = 1 / 60, extra = {}) {
    if (!local) return;
    if (Number.isFinite(local.yaw)) {
      telemetry.lastListenerYaw = local.yaw;
      if (snd?.setListenerYaw) {
        call(snd, 'setListenerYaw', local.yaw, local.pitch || 0);
        telemetry.listenerYawUpdates++;
      }
    }
    const b = local.body;
    if (!b) return;
    const tr = track(local), now = extra.now ?? clock(), consume = extra.consumeEvents !== false;
    const water = !!(b.swim || local.inWater || extra.inWater);
    function footstep(speed, kind) {
      if (!snd?.footstepVelocity) return;
      call(snd, 'footstepVelocity', speed, { kind, surface: extra.surface || b.surface || 'stone',
        pos: b.p, crouched: !!b.duck, stepSmooth: b.stepSmooth });
      telemetry.footstepVelocityCalls++;
    }
    if (b.mantled) {
      const power = bound(b.mantled.intensity ?? 0.85, 0.25, 1.5);
      telemetry.mantles++;
      if (snd?.mantle) call(snd, 'mantle', power, b.p);
      else call(snd, 'sfx', 'mantle', bound(power, 0.3, 1), b.p);
      tr.vaultDip = bound(power * 0.14, tr.vaultDip, 0.5);
      if (Number.isFinite(local.dip)) local.dip = bound(local.dip + 0.08 * power, -0.5, 0.5);
      call(arms, 'vaultDip', local, power);
      if (consume) b.mantled = false;
    }
    const impact = bw.bw_impact(b.waterPlunge, b.landImpact, b.landVelocity, b.land, water,
      water && !tr.swim && !tr.ground, b.ground && !tr.ground, tr.vy);
    if (impact < 0) {
      telemetry.waterPlunges++;
      if (snd?.waterPlunge) call(snd, 'waterPlunge', -impact, b.p);
      else call(snd, 'sfx', 'splash', bound(-impact / 10, 0.4, 1), b.p);
      tr.landDip = bound(tr.landDip + bound(-impact / 14, 0.05, 0.2), 0, 0.28);
      if (consume && b.waterPlunge) b.waterPlunge = 0;
    } else if (impact > 0) {
      telemetry.landings++;
      telemetry.lastLandingVelocity = round2(impact);
      const power = bound(impact / 12, 0.15, 1);
      if (snd?.footstepVelocity) footstep(impact, 'land');
      else call(snd, 'sfx', 'land', bound(power, 0.25, 1), b.p);
      tr.landDip = bound(tr.landDip + power * 0.16, 0, 0.28);
      call(arms, 'recoil', local, power * 0.5, 'land');
    }
    if (consume && impact) {
      if (b.landImpact) b.landImpact = 0;
      if (b.landVelocity) b.landVelocity = 0;
    }
    const step = Number(b.stepSmooth);
    if (Number.isFinite(step) && (step > 0.001 || step < -0.001)) {
      telemetry.stepSmoothSamples++;
      telemetry.lastStepSmooth = round2(step);
      const delta = step - tr.step;
      tr.stepOffset = bound(tr.stepOffset + delta, -0.6, 0.6);
      const speed = bw.bw_step_sound(delta, now - tr.lastSound, b.v?.[0], b.v?.[2]);
      if (speed) { tr.lastSound = now; footstep(speed, 'step'); }
      tr.step = step;
    } else tr.step = 0;
    if (extra.footstepSpeed > 0) footstep(extra.footstepSpeed, 'stride');
    tr.ground = !!b.ground;
    tr.swim = water;
    tr.vy = b.v?.[1] || 0;
    applyArmsDynamics(local, dt);
  }

  function updateWristRadar(local, now = clock()) {
    const wr = local?.wr ?? wrist;
    if (!wr?.setRadarState) return false;
    const pos = local?.body?.p ?? origin, yaw = local?.yaw || 0;
    const teammates = [], threats = [], pois = [];
    function add(list, obj, kind, label, max = range) {
      const p = obj.p;
      if (!vector(p)) return;
      const dx = p[0] - pos[0], dy = p[1] - pos[1], dz = p[2] - pos[2];
      const horizDist = bw.bw_distance(0, 0, 0, dx, 0, dz);
      if (horizDist > max) return;
      const band = bw.radarVertBand(pos[1], p[1], pings.levelThresholdM);
      list.push({ id: obj.pid ?? obj.id, kind, label, name: obj.name, color: obj.color, pos: p,
        dx: round2(dx), dy: round2(dy), dz: round2(dz), distance: round2(dist(pos, p)),
        horizDist: round2(horizDist), verticalDelta: round2(dy),
        verticalRelation: band < 0 ? 'below' : band > 0 ? 'above' : 'level',
        bearingRad: round2(bw.bw_bearing(dx, dz, yaw)) });
    }
    for (const p of entries(S?.pl)) if (p && p.pid !== local?.pid && !p.dead) add(teammates, p, 'teammate', p.name || 'Ally');
    for (const m of entries(S?.mo)) if (m) add(threats, m, 'mob', m.k || 'mob');
    for (const b of entries(S?.bo)) if (b?.st) add(threats, b, 'boss', 'boss', range * 1.5);
    for (const u of entries(L?.w?.uses)) {
      if (['chest', 'elev', 'shop', 'heart'].includes(u?.kind) && !S?.got?.has?.(u.id)) add(pois, u, u.kind, u.kind);
    }
    for (const list of [teammates, threats, pois]) list.sort((a, b) => a.distance - b.distance);
    try {
      wr.setRadarState({ pos: pos.map(round2), yaw: round2(yaw), depthM: round2(depth(pos)),
        nightmare: !!S?.w?.nightmare, mode: S?.w?.nightmare ? 'nightmare' : 'dream', rangeM: range,
        pings: pings.describeFor(pos, { yaw, now }), teammates, threats, pois, now });
      telemetry.radarUpdates++;
      return true;
    } catch { return false; }
  }

  function tick(dt = 1 / 60, now = clock()) {
    syncWorld();
    pings.prune(now);
    for (const l of locals) if (l) {
      if (!l.pid || l.dead) track(l).pid = null;
      else if (typeof l.torch === 'boolean') onLocalFlashlightToggle(l);
    }
    for (const player of entries(S?.pl)) if (player?.f != null) onRemoteFlashlight(player, true);
    updateBeams(dt, now);
    if (bv.bv_speaker_pulse) pulse = bv.bv_speaker_pulse(pulse, call(snd, 'getSpeakerMusicState')?.active ? 1 : 0, dt);
    if (now - lastRadarAt < interval) return;
    lastRadarAt = now;
    const pos = primary()?.body?.p;
    if (pos) {
      const list = rooms();
      if (!contains(list[currentRoom], pos)) onRoomEnter(list.findIndex(r => contains(r, pos)));
      updateInteractionPrompt(pos);
    }
    for (const l of locals) updateWristRadar(l, now);
    if (!locals.length && wrist) updateWristRadar(null, now);
  }
  function stats(source) {
    return call(source, 'getStats') ?? call(source, 'stats') ?? source?.metrics;
  }
  function getStreamingStats() {
    const raw = call(streaming, 'getStreamingStats') ?? stats(streaming);
    return { loadedBlocks: blocks?.size ?? 0, inFlight: 0, evicted: 0, ...raw };
  }
  function getNetcodeStats() {
    const raw = stats(netcode);
    return { rttMs: raw?.rtt ?? null, jitterMs: raw?.jitter ?? null, packetLoss: 0, interpDelayMs: 100,
      clockOffsetMs: Number.isFinite(S?.off) ? round2(S.off) : null, ...raw };
  }

  const bridge = {
    version: BRIDGE_VERSION, pings, attachMenu, attachNetcode(n) { netcode = n; }, attachStreaming(s) { streaming = s; },
    dropPing, emitPing, onRemotePing, onLocalFlashlightToggle, onRemoteFlashlight, onCrateBreak, onDiscover,
    onRoomEnter, getChamberSpeakers, setInteractionPrompt, updateInteractionPrompt, getHudState, getBloodTelemetry,
    buildCurrentSeedCard, shareCurrentWorld, onWeaponFire, onPhysicsStep, applyArmsDynamics, updateWristRadar, tick,
    getStreamingStats, getNetcodeStats, getLastSharedCard: () => lastSharedCard, getLastShareResult: () => lastShareResult,
    getTelemetry: () => ({ ...telemetry }),
    snapshot(now = clock()) {
      return { version: BRIDGE_VERSION, streaming: getStreamingStats(), netcode: getNetcodeStats(),
        activePings: activePings(now), pingStats: pings.stats(now), lastSharedCard, telemetry: { ...telemetry } };
    },
    dispose() {
      pings.clear();
      call(socket, 'removeEventListener', 'message', receive);
      clearBeams();
      if (win?.__ddWave4?.bridge === bridge) delete win.__ddWave4;
    },
  };
  attachMenu(deps.menu);
  attachMenu(deps.pauseUI);
  if (win) {
    try {
      win.__ddWave4 = { ...bridge, bridge, shareToTrana: shareCurrentWorld, buildSeedCard: buildCurrentSeedCard,
        getActivePings: (now = clock()) => activePings(now), getPhysicsAudioTelemetry: bridge.getTelemetry };
    } catch {}
  }
  return bridge;
}
