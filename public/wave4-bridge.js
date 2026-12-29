// Clean zero-conflict Wave-4 coordinator bridge for The Dungeon.
// Connects Specialists #2 (streaming/gfx), #3 (physics/netcode), #4 (audio/wrist/menu),
// and #5 (Trana playable world sharing & co-op pings) into `public/main.js` via
// duck-typed optional hooks — never throws under `STRICT_BROWSER=1` even with partial modules.

import {
  PingTracker,
  buildSeedCard,
  decodePing,
  shareToTrana,
} from './trana-share.js';

export const BRIDGE_VERSION = 'wave4-1.0.0';

const clamp = (v, lo, hi) => (Number.isFinite(v) ? (v < lo ? lo : v > hi ? hi : v) : lo);
const round2 = v => (Number.isFinite(v) ? Math.round(v * 100) / 100 : 0);

function safeCall(obj, method, ...args) {
  if (!obj || typeof obj[method] !== 'function') return undefined;
  try {
    return obj[method](...args);
  } catch {
    return undefined;
  }
}

function forwardVector(yaw = 0, pitch = 0) {
  const cp = Math.cos(pitch);
  return [Math.sin(yaw) * cp, Math.sin(pitch), Math.cos(yaw) * cp];
}

function normalizeAngle(rad) {
  let a = rad;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function inferRoomCode(deps) {
  const fromGetter = typeof deps.getRoomCode === 'function' ? deps.getRoomCode() : '';
  if (fromGetter) return String(fromGetter);
  try {
    const m = globalThis.location?.pathname?.match?.(/\/(\d{6})\/?$/);
    if (m) return m[1];
  } catch {}
  return '';
}

function inferBuildSha(deps) {
  const fromGetter = typeof deps.getBuildSha === 'function' ? deps.getBuildSha() : '';
  if (fromGetter) return String(fromGetter);
  try {
    const txt = globalThis.document?.querySelector?.('#build')?.textContent || '';
    const m = txt.match(/\b([0-9a-f]{7,40})\b/i);
    if (m) return m[1];
  } catch {}
  return '';
}

function inferRoomName(deps, pos) {
  if (typeof deps.getRoomName === 'function') {
    try {
      const n = deps.getRoomName(pos);
      if (n) return String(n);
    } catch {}
  }
  const rooms = deps.L?.w?.rooms;
  if (Array.isArray(rooms) && Array.isArray(pos) && pos.length >= 3) {
    for (let i = 0; i < rooms.length; i++) {
      const r = rooms[i];
      const b = r?.b;
      if (
        Array.isArray(b) && b.length >= 6 &&
        pos[0] >= b[0] - 0.6 && pos[0] <= b[1] + 0.6 &&
        pos[1] >= b[2] - 1.2 && pos[1] <= b[3] + 0.6 &&
        pos[2] >= b[4] - 0.6 && pos[2] <= b[5] + 0.6
      ) {
        return r.name || r.th || 'Dungeon Chamber';
      }
    }
  }
  return 'Dungeon Chamber';
}

function iterValues(col) {
  if (!col) return null;
  if (typeof col.values === 'function') return col.values();
  if (Array.isArray(col)) return col;
  return null;
}

function collectRadarContacts(items, origin, yaw, maxDist, levelThresholdM, mapper) {
  const out = [];
  const iter = iterValues(items);
  if (!iter) return out;
  for (const item of iter) {
    const mapped = mapper(item);
    if (!mapped || !Array.isArray(mapped.pos) || mapped.pos.length < 3) continue;
    const dx = mapped.pos[0] - origin[0];
    const dy = mapped.pos[1] - origin[1];
    const dz = mapped.pos[2] - origin[2];
    const horizDist = Math.hypot(dx, dz);
    if (horizDist > maxDist) continue;
    const distance = Math.hypot(dx, dy, dz);
    out.push({
      ...mapped,
      dx: round2(dx),
      dy: round2(dy),
      dz: round2(dz),
      horizDist: round2(horizDist),
      distance: round2(distance),
      verticalDelta: round2(dy),
      verticalRelation: dy > levelThresholdM ? 'above' : dy < -levelThresholdM ? 'below' : 'level',
      bearingRad: round2(normalizeAngle(Math.atan2(dx, dz) - yaw)),
    });
  }
  out.sort((a, b) => a.distance - b.distance);
  return out;
}

/**
 * Creates a clean Wave-4 coordinator bridge.
 * All subsystem dependencies are optional and duck-typed.
 */
export function createWave4Bridge(deps = {}) {
  const nowFn = typeof deps.now === 'function' ? deps.now : () => Date.now();
  const pings = deps.pings instanceof PingTracker
    ? deps.pings
    : new PingTracker(deps.pingOptions || {});

  const state = {
    S: deps.S || null,
    locals: Array.isArray(deps.locals) ? deps.locals : [],
    send: typeof deps.send === 'function' ? deps.send : null,
    snd: deps.snd || deps.audio || null,
    world: deps.world || null,
    L: deps.L || null,
    canvas: deps.canvas || null,
    blocks: deps.blocks || null,
    arms: deps.arms || null,
    wrist: deps.wrist || null,
    netcode: deps.netcode || null,
    streaming: deps.streaming || null,
    menus: new Set(),
    lastSharedCard: null,
    lastShareResult: null,
    lastRadarAt: -Infinity,
    radarIntervalMs: clamp(Number(deps.radarIntervalMs ?? 80), 16, 1000),
    radarRangeM: clamp(Number(deps.radarRangeM ?? 42), 10, 120),
    localTrack: new WeakMap(),
    telemetry: {
      mantles: 0,
      landings: 0,
      waterPlunges: 0,
      footstepVelocityCalls: 0,
      stepSmoothSamples: 0,
      radarUpdates: 0,
      listenerYawUpdates: 0,
      lastListenerYaw: null,
      lastStepSmooth: 0,
      lastLandingVelocity: 0,
    },
  };

  function getTrack(local) {
    let t = state.localTrack.get(local);
    if (!t) {
      t = {
        wasGround: !!local?.body?.ground,
        wasSwim: !!local?.body?.swim,
        prevVy: Number(local?.body?.v?.[1]) || 0,
        prevStepSmooth: 0,
        lastStepSfxAt: -Infinity,
        vaultDip: 0,
        landDip: 0,
        recoilKick: 0,
        stepOffset: 0,
      };
      state.localTrack.set(local, t);
    }
    return t;
  }

  function getPrimaryLocal() {
    if (Array.isArray(state.locals) && state.locals.length) {
      return state.locals.find(l => l && l.body) || state.locals[0] || null;
    }
    return null;
  }

  function resolvePingTarget(local, opts = {}) {
    if (Array.isArray(opts.pos) && opts.pos.length >= 3) return opts.pos;
    const eye = local?.eye || (local?.body?.p
      ? [local.body.p[0], local.body.p[1] + 1.5, local.body.p[2]]
      : null);
    if (eye && state.world && typeof state.world.ray === 'function') {
      const dir = forwardVector(Number(local.yaw) || 0, Number(local.pitch) || 0);
      try {
        const hit = state.world.ray(eye, dir, 45);
        if (hit && Number.isFinite(hit.t) && hit.t > 0.25) {
          const n = Array.isArray(hit.n) ? hit.n : [0, 1, 0];
          return [
            eye[0] + dir[0] * hit.t + n[0] * 0.15,
            eye[1] + dir[1] * hit.t + n[1] * 0.15,
            eye[2] + dir[2] * hit.t + n[2] * 0.15,
          ];
        }
      } catch {}
    }
    if (Array.isArray(local?.body?.p) && local.body.p.length >= 3) return [...local.body.p];
    return [0, 0, 0];
  }

  function dropPing(opts = {}) {
    const now = Number.isFinite(Number(opts.now)) ? Number(opts.now) : nowFn();
    const local = opts.player || getPrimaryLocal();
    const pos = resolvePingTarget(local, opts);
    const by = opts.by || local?.name || 'Explorer';
    const res = pings.add(
      {
        kind: opts.kind || 'beacon',
        pos,
        by,
        label: opts.label || '',
        color: opts.color,
      },
      { now, bypassRateLimit: !!opts.bypassRateLimit },
    );

    if (res.accepted) {
      if (state.send && res.wire) {
        try { state.send(local?.pid ? { ...res.wire, pid: local.pid } : res.wire); } catch {}
      }
      if (state.snd) {
        if (typeof state.snd.ping === 'function') {
          safeCall(state.snd, 'ping', res.ping.pos, res.ping.kind);
        } else {
          safeCall(state.snd, 'sfx', 'tick', 0.65, res.ping.pos);
        }
      }
      safeCall(local?.wr, 'say', `PING ${res.ping.kind.toUpperCase()}`, res.ping.color);
    }
    return res;
  }

  function onRemotePing(msg, opts = {}) {
    const now = Number.isFinite(Number(opts.now)) ? Number(opts.now) : nowFn();
    const decoded = decodePing(msg, { defaultTtlMs: pings.ttlMs, now });
    if (!decoded) return { accepted: false, reason: 'invalid', ping: null, wire: null };
    const res = pings.add(decoded, { now, bypassRateLimit: !!opts.bypassRateLimit });
    if (res.accepted && state.snd) {
      if (typeof state.snd.ping === 'function') {
        safeCall(state.snd, 'ping', res.ping.pos, res.ping.kind);
      } else {
        safeCall(state.snd, 'sfx', 'tick', 0.55, res.ping.pos);
      }
    }
    return res;
  }

  function buildCurrentSeedCard(opts = {}) {
    const local = opts.player || getPrimaryLocal();
    const pos = Array.isArray(opts.pos) ? opts.pos : (local?.body?.p || [0, 0, 0]);
    const roomCode = opts.roomCode ?? inferRoomCode(deps);
    const seed = opts.seed ?? state.S?.w?.seed ?? state.L?.w?.seed ?? '0';
    const mode = opts.mode ?? (state.S?.w?.nightmare ? 'nightmare' : 'dream');
    const depthM = opts.depthM ?? Math.max(0, -(Number(pos[1]) || 0));
    const roomName = opts.roomName ?? inferRoomName(deps, pos);
    const playerName = opts.playerName ?? local?.name ?? 'Explorer';
    const buildSha = opts.buildSha ?? inferBuildSha(deps);
    const origin = opts.origin ?? (() => {
      try { return globalThis.location?.href || ''; } catch { return ''; }
    })();

    return buildSeedCard({
      roomCode,
      seed,
      mode,
      depthM,
      roomName,
      playerName,
      pos,
      buildSha,
      origin,
      groupSlug: opts.groupSlug,
      createdAt: opts.createdAt,
    });
  }

  async function shareCurrentWorld(opts = {}) {
    const card = opts.card?.schema ? opts.card : buildCurrentSeedCard(opts);
    let runtimeTrana = {};
    if (typeof deps.getTranaConfig === 'function') {
      try { runtimeTrana = deps.getTranaConfig() || {}; } catch {}
    }
    const shareOpts = {
      ...runtimeTrana,
      ...opts,
      canvas: opts.canvas !== undefined ? opts.canvas : state.canvas,
    };
    const result = await shareToTrana(card, shareOpts);
    state.lastSharedCard = result.card || card;
    state.lastShareResult = result;
    const local = opts.player || getPrimaryLocal();
    if (result.ok) {
      safeCall(local?.wr, 'say', result.channel === 'trana' ? 'SHARED TO TRANA' : 'SEED CARD READY', '#78e6ff');
    }
    return result;
  }

  function attachMenu(menuTarget) {
    if (!menuTarget || typeof menuTarget !== 'object') return false;
    state.menus.add(menuTarget);
    const onDropPing = opts => dropPing(opts);
    const onShareTrana = opts => shareCurrentWorld(opts);
    try {
      menuTarget.onDropPing = onDropPing;
      menuTarget.onShareTrana = onShareTrana;
    } catch {}
    if (menuTarget.act && typeof menuTarget.act === 'object') {
      try {
        menuTarget.act.onDropPing ??= onDropPing;
        menuTarget.act.dropPing ??= onDropPing;
        menuTarget.act.onShareTrana ??= onShareTrana;
        menuTarget.act.shareTrana ??= onShareTrana;
      } catch {}
    }
    safeCall(menuTarget, 'setHandlers', { onDropPing, onShareTrana });
    safeCall(menuTarget, 'setWave4Hooks', { onDropPing, onShareTrana });
    return true;
  }

  function attachNetcode(netcode) {
    state.netcode = netcode || null;
  }

  function attachStreaming(streaming) {
    state.streaming = streaming || null;
  }

  function onWeaponFire(local, weaponIdx = 0) {
    if (!local) return;
    const tr = getTrack(local);
    const strength = weaponIdx === 1 ? 0.14 : weaponIdx === 3 ? 0.18 : 0.08;
    tr.recoilKick = Math.min(0.32, tr.recoilKick + strength);
    safeCall(state.arms, 'recoil', local, strength, 'fire');
  }

  function applyArmsDynamics(local, dt) {
    if (!local) return;
    const tr = getTrack(local);
    const decay = Math.exp(-clamp(dt, 0.001, 0.1) * 10);
    tr.vaultDip *= decay;
    tr.landDip *= decay;
    tr.recoilKick *= decay;
    tr.stepOffset *= Math.exp(-clamp(dt, 0.001, 0.1) * 14);
    if (tr.vaultDip < 0.0005) tr.vaultDip = 0;
    if (tr.landDip < 0.0005) tr.landDip = 0;
    if (tr.recoilKick < 0.0005) tr.recoilKick = 0;
    if (Math.abs(tr.stepOffset) < 0.0005) tr.stepOffset = 0;

    local.vaultDip = tr.vaultDip;
    local.landDip = tr.landDip;
    local.stepOffset = tr.stepOffset;

    const g = Array.isArray(local.guns) ? local.guns[local.w] : null;
    if (g && g.userData?.on && g.position && g.rotation) {
      const dipY = tr.vaultDip * 0.35 + tr.landDip * 0.25;
      if (dipY > 0) {
        g.position.y -= dipY;
        g.rotation.x -= tr.vaultDip * 0.45 + tr.landDip * 0.2;
      }
      if (tr.recoilKick > 0) {
        g.position.z -= tr.recoilKick * 0.15;
        g.rotation.x += tr.recoilKick * 0.4;
      }
    }
  }

  /**
   * Connects physics events (`b.mantled`, landing impact velocity, water plunges, `b.stepSmooth`)
   * to audio (`mantle`, `footstepVelocity`, `waterPlunge`, `setListenerYaw`) and arms recoil/vault dip.
   */
  function onPhysicsStep(local, dt = 1 / 60, extra = {}) {
    if (!local) return;
    const b = local.body;
    const snd = state.snd;
    const now = Number.isFinite(Number(extra.now)) ? Number(extra.now) : nowFn();
    const consume = extra.consumeEvents !== false;

    if (Number.isFinite(local.yaw)) {
      state.telemetry.lastListenerYaw = local.yaw;
      if (typeof snd?.setListenerYaw === 'function') {
        safeCall(snd, 'setListenerYaw', local.yaw, Number(local.pitch) || 0);
        state.telemetry.listenerYawUpdates++;
      }
    }

    if (!b) return;
    const tr = getTrack(local);
    const vy = Number(b.v?.[1]) || 0;
    const horizSpeed = Math.hypot(Number(b.v?.[0]) || 0, Number(b.v?.[2]) || 0);
    const surface = extra.surface || b.surface || 'stone';

    // 1. Mantle / ledge vault event (`b.mantled`).
    if (b.mantled) {
      const intensity = typeof b.mantled === 'object'
        ? clamp(Number(b.mantled.intensity ?? 0.85), 0.25, 1.5)
        : 0.85;
      state.telemetry.mantles++;
      if (typeof snd?.mantle === 'function') {
        safeCall(snd, 'mantle', intensity, b.p);
      } else {
        safeCall(snd, 'sfx', 'mantle', clamp(intensity, 0.3, 1), b.p);
      }
      tr.vaultDip = Math.max(tr.vaultDip, 0.14 * intensity);
      if (Number.isFinite(local.dip)) {
        local.dip = Math.min(0.5, local.dip + 0.08 * intensity);
      }
      safeCall(state.arms, 'vaultDip', local, intensity);
      if (consume) b.mantled = false;
    }

    // 2. Water plunge detection (airborne entry into water with downward velocity or explicit flag).
    const inWater = !!(b.swim || local.inWater || extra.inWater);
    const explicitPlunge = Number.isFinite(Number(b.waterPlunge)) ? Number(b.waterPlunge) : 0;
    const plungeSpeed = explicitPlunge > 0
      ? explicitPlunge
      : (inWater && !tr.wasSwim && !tr.wasGround && tr.prevVy < -2.0 ? -tr.prevVy : 0);

    if (plungeSpeed > 0) {
      state.telemetry.waterPlunges++;
      if (typeof snd?.waterPlunge === 'function') {
        safeCall(snd, 'waterPlunge', plungeSpeed, b.p);
      } else {
        safeCall(snd, 'sfx', 'splash', clamp(plungeSpeed / 10, 0.4, 1), b.p);
      }
      tr.landDip = Math.min(0.28, tr.landDip + clamp(plungeSpeed / 14, 0.05, 0.2));
      if (consume && b.waterPlunge) b.waterPlunge = 0;
    }

    // 3. Landing impact velocity (`b.landImpact`, `b.landVelocity`, `b.land`, or ground rising edge).
    let impactVel = 0;
    if (Number.isFinite(b.landImpact) && b.landImpact > 0) impactVel = b.landImpact;
    else if (Number.isFinite(b.landVelocity) && Math.abs(b.landVelocity) > 0) impactVel = Math.abs(b.landVelocity);
    else if (Number.isFinite(b.land) && b.land > 0) impactVel = b.land;
    else if (b.ground && !tr.wasGround && tr.prevVy < -1.8) impactVel = -tr.prevVy;

    if (impactVel > 0 && plungeSpeed === 0) {
      state.telemetry.landings++;
      state.telemetry.lastLandingVelocity = round2(impactVel);
      if (inWater && impactVel >= 2.0) {
        state.telemetry.waterPlunges++;
        if (typeof snd?.waterPlunge === 'function') {
          safeCall(snd, 'waterPlunge', impactVel, b.p);
        } else {
          safeCall(snd, 'sfx', 'splash', clamp(impactVel / 10, 0.4, 1), b.p);
        }
      } else if (typeof snd?.footstepVelocity === 'function') {
        safeCall(snd, 'footstepVelocity', impactVel, {
          kind: 'land',
          surface,
          pos: b.p,
          crouched: !!b.duck,
        });
        state.telemetry.footstepVelocityCalls++;
      } else {
        safeCall(snd, 'sfx', 'land', clamp(impactVel / 12, 0.25, 1), b.p);
      }
      const norm = clamp(impactVel / 12, 0.15, 1);
      tr.landDip = Math.min(0.28, tr.landDip + norm * 0.16);
      safeCall(state.arms, 'recoil', local, norm * 0.5, 'land');
      if (consume) {
        if (b.landImpact) b.landImpact = 0;
        if (b.landVelocity) b.landVelocity = 0;
      }
    }

    // 4. Step-up smoothing (`b.stepSmooth`) and velocity-scaled footsteps.
    // Non-destructive read so both pulsed and decaying physics.js stepSmooth implementations work cleanly.
    const stepSmooth = Number(b.stepSmooth);
    if (Number.isFinite(stepSmooth) && Math.abs(stepSmooth) > 0.001) {
      state.telemetry.stepSmoothSamples++;
      state.telemetry.lastStepSmooth = round2(stepSmooth);
      const stepDelta = stepSmooth - tr.prevStepSmooth;
      tr.stepOffset = clamp(tr.stepOffset + stepDelta, -0.6, 0.6);
      if (Math.abs(stepDelta) >= 0.12 && now - tr.lastStepSfxAt >= 140) {
        tr.lastStepSfxAt = now;
        if (typeof snd?.footstepVelocity === 'function') {
          safeCall(snd, 'footstepVelocity', Math.max(1.5, horizSpeed), {
            kind: 'step',
            surface,
            stepSmooth,
            pos: b.p,
            crouched: !!b.duck,
          });
          state.telemetry.footstepVelocityCalls++;
        }
      }
      tr.prevStepSmooth = stepSmooth;
    } else {
      tr.prevStepSmooth = 0;
    }

    if (Number.isFinite(extra.footstepSpeed) && extra.footstepSpeed > 0) {
      if (typeof snd?.footstepVelocity === 'function') {
        safeCall(snd, 'footstepVelocity', extra.footstepSpeed, {
          kind: 'stride',
          surface,
          pos: b.p,
          crouched: !!b.duck,
        });
        state.telemetry.footstepVelocityCalls++;
      }
    }

    tr.wasGround = !!b.ground;
    tr.wasSwim = inWater;
    tr.prevVy = vy;

    applyArmsDynamics(local, dt);
  }

  function updateWristRadar(local, now = nowFn()) {
    const wr = local?.wr || state.wrist;
    if (!wr || typeof wr.setRadarState !== 'function') return false;
    const pos = local?.body?.p || [0, 0, 0];
    const yaw = Number(local?.yaw) || 0;
    const maxDist = state.radarRangeM;
    const thr = pings.levelThresholdM;

    const relPings = pings.describeFor(pos, { yaw, now });
    const teammates = collectRadarContacts(
      state.S?.pl,
      pos,
      yaw,
      maxDist,
      thr,
      p => (p && p.pid !== local?.pid && !(p.dead > 0)
        ? { id: p.pid, kind: 'teammate', label: p.name || 'Ally', name: p.name || 'Ally', color: p.color, pos: p.p }
        : null),
    );
    const threats = [
      ...collectRadarContacts(
        state.S?.mo,
        pos,
        yaw,
        maxDist,
        thr,
        m => (m ? { id: m.id, kind: 'mob', label: m.k || 'mob', pos: m.p } : null),
      ),
      ...collectRadarContacts(
        state.S?.bo,
        pos,
        yaw,
        maxDist * 1.5,
        thr,
        bo => (bo && bo.st ? { id: bo.id, kind: 'boss', label: 'boss', pos: bo.p } : null),
      ),
    ];
    const pois = collectRadarContacts(
      state.L?.w?.uses,
      pos,
      yaw,
      maxDist,
      thr,
      u => (u && (u.kind === 'chest' || u.kind === 'elev' || u.kind === 'shop' || u.kind === 'heart') && !state.S?.got?.has?.(u.id)
        ? { id: u.id, kind: u.kind, label: u.kind, pos: u.p }
        : null),
    );

    const payload = {
      pos: [round2(pos[0]), round2(pos[1]), round2(pos[2])],
      yaw: round2(yaw),
      depthM: round2(Math.max(0, -(Number(pos[1]) || 0))),
      nightmare: !!state.S?.w?.nightmare,
      mode: state.S?.w?.nightmare ? 'nightmare' : 'dream',
      rangeM: maxDist,
      pings: relPings,
      teammates,
      threats,
      pois,
      now,
    };

    try {
      wr.setRadarState(payload);
      state.telemetry.radarUpdates++;
      return true;
    } catch {
      return false;
    }
  }

  function tick(dt = 1 / 60, now = nowFn()) {
    pings.prune(now);
    if (now - state.lastRadarAt >= state.radarIntervalMs) {
      state.lastRadarAt = now;
      if (Array.isArray(state.locals) && state.locals.length) {
        for (let i = 0; i < state.locals.length; i++) {
          updateWristRadar(state.locals[i], now);
        }
      } else if (state.wrist) {
        updateWristRadar({ body: { p: [0, 0, 0] }, yaw: 0, wr: state.wrist }, now);
      }
    }
  }

  function getStreamingStats() {
    const raw = safeCall(state.streaming, 'getStreamingStats')
      ?? safeCall(state.streaming, 'getStats')
      ?? safeCall(state.streaming, 'stats')
      ?? (state.streaming && typeof state.streaming === 'object' ? state.streaming.metrics : null);
    if (raw && typeof raw === 'object') {
      return {
        loadedBlocks: state.blocks?.size ?? raw.loadedBlocks ?? 0,
        ...raw,
      };
    }
    return {
      loadedBlocks: state.blocks?.size ?? 0,
      inFlight: 0,
      evicted: 0,
    };
  }

  function getNetcodeStats() {
    const raw = safeCall(state.netcode, 'getStats')
      ?? safeCall(state.netcode, 'stats')
      ?? (state.netcode && typeof state.netcode === 'object' ? state.netcode.metrics : null);
    if (raw && typeof raw === 'object') {
      return {
        rttMs: raw.rttMs ?? raw.rtt ?? null,
        jitterMs: raw.jitterMs ?? raw.jitter ?? null,
        packetLoss: raw.packetLoss ?? 0,
        interpDelayMs: raw.interpDelayMs ?? 100,
        ...raw,
      };
    }
    return {
      rttMs: null,
      jitterMs: null,
      packetLoss: 0,
      interpDelayMs: 100,
      clockOffsetMs: Number.isFinite(state.S?.off) ? round2(state.S.off) : null,
    };
  }

  const bridge = {
    version: BRIDGE_VERSION,
    pings,
    attachMenu,
    attachNetcode,
    attachStreaming,
    dropPing,
    onRemotePing,
    buildCurrentSeedCard,
    shareCurrentWorld,
    onWeaponFire,
    onPhysicsStep,
    applyArmsDynamics,
    updateWristRadar,
    tick,
    getStreamingStats,
    getNetcodeStats,
    getLastSharedCard: () => state.lastSharedCard,
    getLastShareResult: () => state.lastShareResult,
    getTelemetry: () => ({ ...state.telemetry }),
    snapshot(now = nowFn()) {
      return {
        version: BRIDGE_VERSION,
        streaming: getStreamingStats(),
        netcode: getNetcodeStats(),
        activePings: pings.active(now),
        pingStats: pings.stats(now),
        lastSharedCard: state.lastSharedCard,
        telemetry: { ...state.telemetry },
      };
    },
    dispose() {
      pings.clear();
      state.menus.clear();
      const targetWin = deps.windowObj !== undefined ? deps.windowObj : globalThis.window;
      if (targetWin && targetWin.__ddWave4?.bridge === bridge) {
        try { delete targetWin.__ddWave4; } catch {}
      }
    },
  };

  // Wire initial menu/pause console if supplied.
  if (deps.menu) attachMenu(deps.menu);
  if (deps.pauseUI) attachMenu(deps.pauseUI);

  // Expose diagnostic handle `window.__ddWave4` for automated browser & E2E verification.
  const win = deps.windowObj !== undefined ? deps.windowObj : globalThis.window;
  if (win && typeof win === 'object') {
    const handle = {
      version: BRIDGE_VERSION,
      bridge,
      pings,
      dropPing,
      onRemotePing,
      shareToTrana: shareCurrentWorld,
      buildSeedCard: buildCurrentSeedCard,
      getStreamingStats,
      getNetcodeStats,
      getActivePings: (now = nowFn()) => pings.active(now),
      getLastSharedCard: () => state.lastSharedCard,
      getLastShareResult: () => state.lastShareResult,
      getPhysicsAudioTelemetry: () => ({ ...state.telemetry }),
      snapshot: (now = nowFn()) => bridge.snapshot(now),
    };
    try { win.__ddWave4 = handle; } catch {}
  }

  return bridge;
}
