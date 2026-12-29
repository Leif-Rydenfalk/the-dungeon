// Zero-jitter netcode engine for The Dungeon:
// 1. EntityInterpolator: adaptive jitter-buffered Cubic Hermite remote interpolation + capped dead-reckoning + teleport snap
// 2. ClientPredictor: bounded ring-buffer prediction & smooth authoritative reconciliation + live RTT/jitter metrics
// 3. ResilientSocket: drop-in WebSocket wrapper with jittered exponential backoff, online/visibility instant reconnect & reliable queue
// Zero external dependencies; pure ES module usable in both browser (public/main.js) and Node tests.

const TAU = Math.PI * 2;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/** Wrap an angle delta into [-PI, PI]. */
export function wrapAngle(a) {
  let d = a;
  while (d > Math.PI) d -= TAU;
  while (d < -Math.PI) d += TAU;
  return d;
}

/** Shortest-arc angular interpolation (slerp on S^1). */
export function lerpAngle(a, b, t) {
  return a + wrapAngle(b - a) * t;
}

/** Evaluate 1D Cubic Hermite spline on u in [0, 1] with endpoint values p0, p1 and tangents m0, m1 (scaled by dt). */
export function cubicHermite(p0, m0, p1, m1, u) {
  const u2 = u * u, u3 = u2 * u;
  return (2 * u3 - 3 * u2 + 1) * p0 + (u3 - 2 * u2 + u) * m0 + (-2 * u3 + 3 * u2) * p1 + (u3 - u2) * m1;
}

/** Evaluate 1D Cubic Hermite derivative wrt u (divide by dtSec for velocity). */
function cubicHermiteDeriv(p0, m0, p1, m1, u) {
  const u2 = u * u;
  return (6 * u2 - 6 * u) * p0 + (3 * u2 - 4 * u + 1) * m0 + (-6 * u2 + 6 * u) * p1 + (3 * u2 - 2 * u) * m1;
}

function dist3Sq(ax, ay, az, bx, by, bz) {
  const dx = bx - ax, dy = by - ay, dz = bz - az;
  return dx * dx + dy * dy + dz * dz;
}

function makeSlot() {
  return { t: 0, px: 0, py: 0, pz: 0, vx: 0, vy: 0, vz: 0, hasVel: false, yaw: 0, pitch: 0, meta: null };
}

function makeTrack(capacity) {
  const slots = new Array(capacity);
  for (let i = 0; i < capacity; i++) slots[i] = makeSlot();
  return { slots, count: 0, lastTeleportAt: -Infinity };
}

function copySlot(dst, src) {
  dst.t = src.t;
  dst.px = src.px; dst.py = src.py; dst.pz = src.pz;
  dst.vx = src.vx; dst.vy = src.vy; dst.vz = src.vz;
  dst.hasVel = src.hasVel;
  dst.yaw = src.yaw; dst.pitch = src.pitch;
  dst.meta = src.meta;
}

/**
 * Adaptive-buffer Cubic Hermite remote entity interpolator.
 * - Ring buffer per entity (pre-allocated slots, sorted by monotonic server timestamp)
 * - Adaptive jitter buffer (default 100 ms, clamped [50 ms, 220 ms]) driven by RFC-3550 arrival jitter
 * - Cubic Hermite spline position interpolation with exact non-uniform Catmull-Rom tangents when velocity is omitted
 * - Shortest-arc yaw/pitch slerp
 * - Velocity-capped dead-reckoning (max 180 ms extrapolation with C1-smooth ease into hold)
 * - Instant teleport snap threshold (> 6 m) for pit/portal transfers without rubber-banding
 */
export class EntityInterpolator {
  constructor(opts = {}) {
    this.capacity = Math.max(4, Math.min(32, opts.capacity || 16));
    this.minDelayMs = opts.minDelayMs ?? 50;
    this.maxDelayMs = opts.maxDelayMs ?? 220;
    this.renderDelayMs = clamp(opts.baseDelayMs ?? 100, this.minDelayMs, this.maxDelayMs);
    this.maxExtrapolationMs = opts.maxExtrapolationMs ?? 180;
    this.maxExtrapSpeed = opts.maxExtrapSpeed ?? 22;
    this.teleportThreshold = opts.teleportThreshold ?? 6.0;
    this._teleportSq = this.teleportThreshold * this.teleportThreshold;

    this._tracks = new Map();
    this._clockOffsetMs = undefined;
    this._lastLocalRecv = undefined;
    this._lastServerTime = undefined;
    this._prevTransit = undefined;
    this._jitterMs = 0;
    this._intervalMs = 50;
    this._packetCount = 0;
    this._lastDelayUpdateMs = undefined;
    this._teleports = 0;
    this._extrapolations = 0;
    this._tangentOut = [0, 0, 0];
  }

  /** Record packet arrival timing (once per server snapshot batch) to adapt clock offset & jitter buffer. */
  observeArrival(serverTimeMs, localRecvMs) {
    if (!Number.isFinite(serverTimeMs) || !Number.isFinite(localRecvMs)) return;
    this._packetCount++;

    // Asymmetric min-delay clock offset tracker: tracks fast arrivals quickly, ignores late jitter spikes
    const rawOffset = serverTimeMs - localRecvMs;
    if (this._clockOffsetMs === undefined || Math.abs(rawOffset - this._clockOffsetMs) > 600) {
      this._clockOffsetMs = rawOffset;
    } else {
      const alpha = rawOffset > this._clockOffsetMs ? 0.25 : 0.025;
      this._clockOffsetMs += (rawOffset - this._clockOffsetMs) * alpha;
    }

    // RFC-3550 interarrival jitter estimator
    const transit = localRecvMs - serverTimeMs;
    if (this._prevTransit !== undefined) {
      const d = Math.abs(transit - this._prevTransit);
      const jAlpha = this._packetCount < 8 ? 0.30 : 0.08;
      this._jitterMs += (d - this._jitterMs) * jAlpha;
    }
    this._prevTransit = transit;

    // Estimate nominal snapshot cadence (bounded to reasonable 20..120ms server tick spacing)
    if (this._lastServerTime !== undefined) {
      const dSrv = serverTimeMs - this._lastServerTime;
      if (dSrv >= 15 && dSrv <= 120) {
        this._intervalMs += (dSrv - this._intervalMs) * 0.12;
      }
    }
    this._lastServerTime = serverTimeMs;

    // Smoothly slew adaptive render delay within [minDelayMs, maxDelayMs]
    const targetDelay = clamp(this._intervalMs * 1.15 + this._jitterMs * 2.5, this.minDelayMs, this.maxDelayMs);
    const dtMs = this._lastDelayUpdateMs !== undefined ? clamp(localRecvMs - this._lastDelayUpdateMs, 1, 250) : 50;
    this._lastDelayUpdateMs = localRecvMs;
    const diff = targetDelay - this.renderDelayMs;
    const maxStep = diff > 0 ? dtMs * 0.18 : dtMs * 0.035;
    this.renderDelayMs = clamp(this.renderDelayMs + clamp(diff, -maxStep, maxStep), this.minDelayMs, this.maxDelayMs);
    this._lastLocalRecv = localRecvMs;
  }

  /** Estimate current server clock time in ms for a given local monotonic time. */
  estimateServerTime(localNowMs) {
    return this._clockOffsetMs === undefined ? localNowMs : localNowMs + this._clockOffsetMs;
  }

  /** Push a single entity state sample. Optionally pass localRecvMs to update clock/jitter estimator. */
  push(id, sample, localRecvMs) {
    const t = sample.t;
    if (!Number.isFinite(t) || !sample.p) return;
    if (localRecvMs !== undefined && t !== this._lastServerTime) {
      this.observeArrival(t, localRecvMs);
    }

    let tr = this._tracks.get(id);
    if (!tr) {
      tr = makeTrack(this.capacity);
      this._tracks.set(id, tr);
    }

    const slots = tr.slots;
    const n = tr.count;
    // Fast path: monotonic newest sample
    if (n === 0 || t > slots[n - 1].t) {
      let slot;
      if (n < this.capacity) {
        slot = slots[n];
        tr.count = n + 1;
      } else {
        // Rotate oldest slot to the end without allocating
        slot = slots[0];
        for (let i = 0; i < this.capacity - 1; i++) slots[i] = slots[i + 1];
        slots[this.capacity - 1] = slot;
      }
      this._writeSlot(slot, sample);
      return;
    }

    // Ignore duplicate or expired sample
    if (t === slots[n - 1].t || (n === this.capacity && t <= slots[0].t)) return;

    // Out-of-order insertion inside ring
    let idx = n - 1;
    while (idx > 0 && slots[idx - 1].t > t) idx--;
    if (slots[idx].t === t || (idx > 0 && slots[idx - 1].t === t)) return;

    if (n < this.capacity) {
      const slot = slots[n];
      for (let i = n; i > idx; i--) slots[i] = slots[i - 1];
      slots[idx] = slot;
      tr.count = n + 1;
      this._writeSlot(slot, sample);
    } else {
      // Reuse oldest slot (slots[0]) and shift left up to idx - 1
      const slot = slots[0];
      for (let i = 0; i < idx - 1; i++) slots[i] = slots[i + 1];
      slots[idx - 1] = slot;
      this._writeSlot(slot, sample);
    }
  }

  _writeSlot(slot, sample) {
    slot.t = sample.t;
    slot.px = sample.p[0]; slot.py = sample.p[1]; slot.pz = sample.p[2];
    if (sample.v && Number.isFinite(sample.v[0])) {
      slot.vx = sample.v[0]; slot.vy = sample.v[1]; slot.vz = sample.v[2];
      slot.hasVel = true;
    } else {
      slot.vx = slot.vy = slot.vz = 0;
      slot.hasVel = false;
    }
    slot.yaw = Number.isFinite(sample.yaw) ? sample.yaw : 0;
    slot.pitch = Number.isFinite(sample.pitch) ? sample.pitch : 0;
    slot.meta = sample.meta ?? null;
  }

  /** Push a full server snapshot batch (e.g. players/mobs/bosses array) with one shared arrival update. */
  pushBatch(serverTimeMs, localRecvMs, entries) {
    this.observeArrival(serverTimeMs, localRecvMs);
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      this.push(e.id, e);
    }
  }

  /** Remove entity tracks not in `activeIds` (Set or Map). */
  prune(activeIds) {
    for (const id of this._tracks.keys()) {
      if (!activeIds.has(id)) this._tracks.delete(id);
    }
  }

  /** Remove a single entity track. */
  remove(id) { this._tracks.delete(id); }

  /** Clear all tracks and reset estimators. */
  clear() {
    this._tracks.clear();
    this._clockOffsetMs = undefined;
    this._prevTransit = undefined;
    this._lastServerTime = undefined;
    this._lastLocalRecv = undefined;
    this._lastDelayUpdateMs = undefined;
    this._jitterMs = 0;
    this._packetCount = 0;
  }

  /**
   * Compute velocity tangent at slot index `idx` (m/s).
   * Uses explicit velocity if present; otherwise exact non-uniform Catmull-Rom tangent
   * (exact for quadratic motion even across unequal packet gaps / dropped packets) with teleport guards.
   */
  _tangent(slots, count, idx, out) {
    const cur = slots[idx];
    if (cur.hasVel) {
      out[0] = cur.vx; out[1] = cur.vy; out[2] = cur.vz;
      return out;
    }
    const prev = idx > 0 ? slots[idx - 1] : null;
    const next = idx + 1 < count ? slots[idx + 1] : null;
    const hasPrev = prev && cur.t > prev.t && dist3Sq(prev.px, prev.py, prev.pz, cur.px, cur.py, cur.pz) <= this._teleportSq;
    const hasNext = next && next.t > cur.t && dist3Sq(cur.px, cur.py, cur.pz, next.px, next.py, next.pz) <= this._teleportSq;

    if (hasPrev && hasNext) {
      const dt0 = (cur.t - prev.t) * 0.001;
      const dt1 = (next.t - cur.t) * 0.001;
      const invSum = 1 / (dt0 + dt1);
      const d0x = (cur.px - prev.px) / dt0, d1x = (next.px - cur.px) / dt1;
      const d0y = (cur.py - prev.py) / dt0, d1y = (next.py - cur.py) / dt1;
      const d0z = (cur.pz - prev.pz) / dt0, d1z = (next.pz - cur.pz) / dt1;
      out[0] = (dt1 * d0x + dt0 * d1x) * invSum;
      out[1] = (dt1 * d0y + dt0 * d1y) * invSum;
      out[2] = (dt1 * d0z + dt0 * d1z) * invSum;
    } else if (hasNext) {
      const dt1 = (next.t - cur.t) * 0.001;
      out[0] = (next.px - cur.px) / dt1;
      out[1] = (next.py - cur.py) / dt1;
      out[2] = (next.pz - cur.pz) / dt1;
    } else if (hasPrev) {
      const dt0 = (cur.t - prev.t) * 0.001;
      out[0] = (cur.px - prev.px) / dt0;
      out[1] = (cur.py - prev.py) / dt0;
      out[2] = (cur.pz - prev.pz) / dt0;
    } else {
      out[0] = out[1] = out[2] = 0;
    }
    return out;
  }

  /**
   * Sample entity `id` at local monotonic clock `localNowMs` using the adaptive jitter buffer.
   * Pass a reusable `out` object to avoid allocations in hot render loops.
   */
  sample(id, localNowMs, out) {
    const serverRenderTime = this.estimateServerTime(localNowMs) - this.renderDelayMs;
    return this.sampleAt(id, serverRenderTime, out);
  }

  /**
   * Sample entity `id` at an explicit server timestamp `serverTimeMs`.
   * Returns `out` (or null if entity unknown):
   *   { p: [x,y,z], v: [vx,vy,vz], yaw, pitch, speed, meta, teleported, extrapolating, holding }
   */
  sampleAt(id, serverTimeMs, out) {
    const tr = this._tracks.get(id);
    if (!tr || tr.count === 0) return null;

    const res = out || { p: [0, 0, 0], v: [0, 0, 0], yaw: 0, pitch: 0, speed: 0, meta: null, teleported: false, extrapolating: false, holding: false };
    res.teleported = false;
    res.extrapolating = false;
    res.holding = false;

    const slots = tr.slots;
    const n = tr.count;

    // Case 1: renderTime <= oldest snapshot, or single snapshot without velocity -> hold oldest
    if (serverTimeMs <= slots[0].t || (n === 1 && !slots[0].hasVel)) {
      const s = slots[0];
      res.p[0] = s.px; res.p[1] = s.py; res.p[2] = s.pz;
      res.v[0] = s.vx; res.v[1] = s.vy; res.v[2] = s.vz;
      res.yaw = s.yaw; res.pitch = s.pitch;
      res.speed = Math.hypot(s.vx, s.vz);
      res.meta = s.meta;
      return res;
    }

    // Case 2: Interpolation bracketed between [s0, s1]
    const newest = slots[n - 1];
    if (serverTimeMs <= newest.t) {
      let i1 = n - 1;
      while (i1 > 1 && slots[i1 - 1].t > serverTimeMs) i1--;
      const i0 = i1 - 1;
      const s0 = slots[i0], s1 = slots[i1];
      const spanMs = Math.max(1e-3, s1.t - s0.t);
      const u = clamp((serverTimeMs - s0.t) / spanMs, 0, 1);

      // Teleport snap check (> 6 m portal / pit transfer)
      if (dist3Sq(s0.px, s0.py, s0.pz, s1.px, s1.py, s1.pz) > this._teleportSq) {
        if (tr.lastTeleportAt !== s1.t) {
          tr.lastTeleportAt = s1.t;
          this._teleports++;
        }
        res.p[0] = s1.px; res.p[1] = s1.py; res.p[2] = s1.pz;
        res.v[0] = 0; res.v[1] = 0; res.v[2] = 0;
        res.yaw = s1.yaw; res.pitch = s1.pitch;
        res.speed = 0;
        res.meta = s1.meta;
        res.teleported = true;
        return res;
      }

      const dtSec = spanMs * 0.001;
      const t0 = this._tangent(slots, n, i0, this._tangentOut);
      const m0x = t0[0] * dtSec, m0y = t0[1] * dtSec, m0z = t0[2] * dtSec;
      const t1 = this._tangent(slots, n, i1, this._tangentOut);
      const m1x = t1[0] * dtSec, m1y = t1[1] * dtSec, m1z = t1[2] * dtSec;

      res.p[0] = cubicHermite(s0.px, m0x, s1.px, m1x, u);
      res.p[1] = cubicHermite(s0.py, m0y, s1.py, m1y, u);
      res.p[2] = cubicHermite(s0.pz, m0z, s1.pz, m1z, u);

      const invDt = 1 / dtSec;
      const vx = cubicHermiteDeriv(s0.px, m0x, s1.px, m1x, u) * invDt;
      const vy = cubicHermiteDeriv(s0.py, m0y, s1.py, m1y, u) * invDt;
      const vz = cubicHermiteDeriv(s0.pz, m0z, s1.pz, m1z, u) * invDt;
      res.v[0] = vx; res.v[1] = vy; res.v[2] = vz;
      res.speed = Math.hypot(vx, vz);
      res.yaw = lerpAngle(s0.yaw, s1.yaw, u);
      res.pitch = lerpAngle(s0.pitch, s1.pitch, u);
      res.meta = u < 0.5 ? s0.meta : s1.meta;
      return res;
    }

    // Case 3: Velocity-capped dead-reckoning (max 180 ms extrapolation, C1-smooth ease into hold)
    this._extrapolations++;
    res.extrapolating = true;
    const extraMs = serverTimeMs - newest.t;
    const maxSec = this.maxExtrapolationMs * 0.001;
    const tVel = this._tangent(slots, n, n - 1, this._tangentOut);
    let vx = tVel[0], vy = tVel[1], vz = tVel[2];
    const mag = Math.hypot(vx, vy, vz);
    if (mag > this.maxExtrapSpeed && mag > 1e-6) {
      const sc = this.maxExtrapSpeed / mag;
      vx *= sc; vy *= sc; vz *= sc;
    }

    let tEff, velScale;
    const extraSec = extraMs * 0.001;
    if (maxSec <= 0) {
      tEff = 0; velScale = 0; res.holding = true;
    } else if (extraSec <= maxSec * 0.5) {
      tEff = extraSec; velScale = 1;
    } else if (extraSec < maxSec) {
      const half = maxSec * 0.5;
      const f = (extraSec - half) / half; // 0..1
      tEff = half + half * (f - 0.5 * f * f);
      velScale = 1 - f;
    } else {
      tEff = maxSec * 0.75;
      velScale = 0;
      res.holding = true;
    }

    res.p[0] = newest.px + vx * tEff;
    res.p[1] = newest.py + vy * tEff;
    res.p[2] = newest.pz + vz * tEff;
    res.v[0] = vx * velScale;
    res.v[1] = vy * velScale;
    res.v[2] = vz * velScale;
    res.speed = Math.hypot(res.v[0], res.v[2]);
    res.yaw = newest.yaw;
    res.pitch = newest.pitch;
    res.meta = newest.meta;
    return res;
  }

  getMetrics() {
    return {
      renderDelayMs: this.renderDelayMs,
      jitterMs: this._jitterMs,
      clockOffsetMs: this._clockOffsetMs ?? 0,
      intervalMs: this._intervalMs,
      entityCount: this._tracks.size,
      snapshotsReceived: this._packetCount,
      teleports: this._teleports,
      extrapolations: this._extrapolations,
    };
  }
}

/**
 * Client-side movement prediction & authoritative server reconciliation.
 * - Bounded ring buffer (<= 64) of sequenced local inputs + predicted states
 * - Smooth visual micro-error blending (< 0.15 m over 120 ms), medium smooth blend (0.15..2.5 m),
 *   and instant snap (> 2.5 m) for teleports/respawns
 * - Live RTT, RTT jitter, and correction telemetry
 */
export class ClientPredictor {
  constructor(opts = {}) {
    this.capacity = Math.max(8, Math.min(64, opts.capacity || 64));
    this.microThreshold = opts.microThreshold ?? 0.15;
    this.snapThreshold = opts.snapThreshold ?? 2.5;
    this.microBlendMs = opts.microBlendMs ?? 120;
    this.mediumBlendMs = opts.mediumBlendMs ?? 80;

    this._ring = [];
    this._seq = 0;
    this._visualOffset = [0, 0, 0];
    this._activeBlendMs = this.microBlendMs;

    this._rttMs = 0;
    this._rttJitterMs = 0;
    this._minRttMs = Infinity;
    this._maxRttMs = 0;
    this._rttSamples = 0;
    this._reconciliations = 0;
    this._microCorrections = 0;
    this._mediumCorrections = 0;
    this._snaps = 0;
    this._lastError = 0;
    this._maxError = 0;
  }

  /** Record a local predicted step. Returns assigned sequence number. */
  record(entry) {
    const seq = Number.isFinite(entry.seq) ? entry.seq : ++this._seq;
    if (seq > this._seq) this._seq = seq;

    const item = {
      seq,
      timeMs: Number.isFinite(entry.timeMs) ? entry.timeMs : 0,
      dt: Number.isFinite(entry.dt) ? entry.dt : 1 / 60,
      input: entry.input ? { ...entry.input } : null,
      p: [entry.p[0], entry.p[1], entry.p[2]],
      v: entry.v ? [entry.v[0], entry.v[1], entry.v[2]] : [0, 0, 0],
    };

    this._ring.push(item);
    while (this._ring.length > this.capacity) this._ring.shift();
    return seq;
  }

  /**
   * Reconcile against an authoritative server snapshot:
   *   ack = { seq, p: [x,y,z], v?: [vx,vy,vz], receivedAtMs?: number }
   *   currentPos = current predicted local position [x,y,z]
   *   replayFn = optional (state, input, dt) => void to re-simulate unacked inputs from `ack`
   *
   * Returns { mode: 'none'|'micro'|'medium'|'snap', error, correctedPos: [x,y,z], replayed }.
   */
  reconcile(ack, currentPos, replayFn) {
    if (!ack || !ack.p || !currentPos) {
      return { mode: 'none', error: 0, correctedPos: currentPos ? [...currentPos] : [0, 0, 0], replayed: 0 };
    }

    const idx = this._ring.findIndex(e => e.seq === ack.seq);
    const matched = idx >= 0 ? this._ring[idx] : null;

    // Live RTT + jitter measurement from acked sequence send timestamp
    if (matched && Number.isFinite(ack.receivedAtMs) && matched.timeMs > 0) {
      const sampleRtt = Math.max(0, ack.receivedAtMs - matched.timeMs);
      this._rttSamples++;
      if (this._rttSamples === 1) {
        this._rttMs = sampleRtt;
        this._rttJitterMs = 0;
      } else {
        const diff = Math.abs(sampleRtt - this._rttMs);
        this._rttMs += (sampleRtt - this._rttMs) * 0.15;
        this._rttJitterMs += (diff - this._rttJitterMs) * 0.15;
      }
      if (sampleRtt < this._minRttMs) this._minRttMs = sampleRtt;
      if (sampleRtt > this._maxRttMs) this._maxRttMs = sampleRtt;
    }

    // Recompute target position at present tick
    const target = [ack.p[0], ack.p[1], ack.p[2]];
    let replayed = 0;
    if (matched) {
      if (typeof replayFn === 'function') {
        const sim = {
          p: [ack.p[0], ack.p[1], ack.p[2]],
          v: ack.v ? [ack.v[0], ack.v[1], ack.v[2]] : [matched.v[0], matched.v[1], matched.v[2]],
        };
        for (let i = idx + 1; i < this._ring.length; i++) {
          const stepEntry = this._ring[i];
          replayFn(sim, stepEntry.input, stepEntry.dt);
          stepEntry.p[0] = sim.p[0]; stepEntry.p[1] = sim.p[1]; stepEntry.p[2] = sim.p[2];
          stepEntry.v[0] = sim.v[0]; stepEntry.v[1] = sim.v[1]; stepEntry.v[2] = sim.v[2];
          replayed++;
        }
        target[0] = sim.p[0]; target[1] = sim.p[1]; target[2] = sim.p[2];
      } else {
        // Delta-based correction when no custom replay callback is provided
        target[0] = currentPos[0] + (ack.p[0] - matched.p[0]);
        target[1] = currentPos[1] + (ack.p[1] - matched.p[1]);
        target[2] = currentPos[2] + (ack.p[2] - matched.p[2]);
      }
      // Drop acknowledged entries (seq <= ack.seq)
      this._ring.splice(0, idx + 1);
    } else if (Number.isFinite(ack.seq)) {
      while (this._ring.length && this._ring[0].seq <= ack.seq) this._ring.shift();
    }

    const dx = target[0] - currentPos[0];
    const dy = target[1] - currentPos[1];
    const dz = target[2] - currentPos[2];
    const error = Math.hypot(dx, dy, dz);
    this._reconciliations++;
    this._lastError = error;
    if (error > this._maxError) this._maxError = error;

    if (error < 1e-4) {
      return { mode: 'none', error, correctedPos: [currentPos[0], currentPos[1], currentPos[2]], replayed };
    }

    if (error > this.snapThreshold) {
      // Large divergence / portal / respawn -> snap cleanly with zero leftover offset
      this._visualOffset[0] = this._visualOffset[1] = this._visualOffset[2] = 0;
      this._snaps++;
      return { mode: 'snap', error, correctedPos: target, replayed };
    }

    // Smooth visual error absorption: shift physical pos to authoritative target,
    // carry negative delta in visualOffset so visual view stays continuous and decays smoothly!
    this._visualOffset[0] += currentPos[0] - target[0];
    this._visualOffset[1] += currentPos[1] - target[1];
    this._visualOffset[2] += currentPos[2] - target[2];

    // Clamp visual offset so rapid consecutive corrections never exceed snapThreshold
    const vMag = Math.hypot(this._visualOffset[0], this._visualOffset[1], this._visualOffset[2]);
    if (vMag > this.snapThreshold) {
      this._visualOffset[0] = this._visualOffset[1] = this._visualOffset[2] = 0;
      this._snaps++;
      return { mode: 'snap', error, correctedPos: target, replayed };
    }

    if (error < this.microThreshold) {
      this._activeBlendMs = this.microBlendMs;
      this._microCorrections++;
      return { mode: 'micro', error, correctedPos: target, replayed };
    }

    this._activeBlendMs = this.mediumBlendMs;
    this._mediumCorrections++;
    return { mode: 'medium', error, correctedPos: target, replayed };
  }

  /** Decay smooth visual correction offset over `dt` seconds (micro errors blend ~95% in 120 ms). */
  stepVisual(dt) {
    const h = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.25) : 0;
    if (h === 0) return this._visualOffset;
    // tau = blendMs / 3000 -> exp(-3) = 0.0498 (95% converged in blendMs)
    const tau = Math.max(0.01, this._activeBlendMs / 3000);
    const k = Math.exp(-h / tau);
    this._visualOffset[0] *= k;
    this._visualOffset[1] *= k;
    this._visualOffset[2] *= k;
    if (Math.hypot(this._visualOffset[0], this._visualOffset[1], this._visualOffset[2]) < 1e-4) {
      this._visualOffset[0] = this._visualOffset[1] = this._visualOffset[2] = 0;
    }
    return this._visualOffset;
  }

  /** Apply visual reconciliation offset onto physical position without allocating when `out` is provided. */
  applyVisual(physPos, out) {
    const o = out || [0, 0, 0];
    o[0] = physPos[0] + this._visualOffset[0];
    o[1] = physPos[1] + this._visualOffset[1];
    o[2] = physPos[2] + this._visualOffset[2];
    return o;
  }

  /** Clear ring and offsets (e.g., on server teleport `tp`). */
  reset() {
    this._ring.length = 0;
    this._visualOffset[0] = this._visualOffset[1] = this._visualOffset[2] = 0;
  }

  getMetrics() {
    return {
      rttMs: this._rttMs,
      rttJitterMs: this._rttJitterMs,
      minRttMs: Number.isFinite(this._minRttMs) ? this._minRttMs : 0,
      maxRttMs: this._maxRttMs,
      pendingInputs: this._ring.length,
      totalReconciliations: this._reconciliations,
      microCorrections: this._microCorrections,
      mediumCorrections: this._mediumCorrections,
      snaps: this._snaps,
      lastErrorMeters: this._lastError,
      maxErrorMeters: this._maxError,
      visualOffsetMeters: Math.hypot(this._visualOffset[0], this._visualOffset[1], this._visualOffset[2]),
    };
  }
}

export const DEFAULT_BACKOFF_MS = [400, 1000, 2000, 4000, 8000];

/**
 * Drop-in resilient WebSocket wrapper for mobile / Wi-Fi-to-5G handoffs.
 * - Jittered exponential backoff ladder: 0.4s -> 1s -> 2s -> 4s -> 8s
 * - Instant reconnect triggers on browser `online` and `visibilitychange` (visible)
 * - Outbound reliable control queue (auto-flushes pending joins/pings/reports upon reconnect)
 * - Clean state callbacks: 'connecting' | 'open' | 'reconnecting' | 'offline'
 */
export class ResilientSocket {
  constructor(url, opts = {}) {
    this.url = url;
    this.backoffMs = Array.isArray(opts.backoffMs) && opts.backoffMs.length ? opts.backoffMs.slice() : DEFAULT_BACKOFF_MS.slice();
    this.jitterFactor = opts.jitterFactor ?? 0.2;
    this.maxQueue = opts.maxQueue ?? 64;
    this.protocols = opts.protocols;
    this._WebSocket = opts.WebSocket || globalThis.WebSocket;
    this._random = opts.random || Math.random;
    this._setTimer = opts.setTimer || globalThis.setTimeout.bind(globalThis);
    this._clearTimer = opts.clearTimer || globalThis.clearTimeout.bind(globalThis);
    this._now = opts.now || (() => Date.now());
    this._win = opts.window ?? (typeof globalThis.addEventListener === 'function' ? globalThis : null);
    this._doc = opts.document ?? (typeof document !== 'undefined' ? document : null);
    this._nav = opts.navigator ?? (typeof navigator !== 'undefined' ? navigator : null);

    this.onopen = opts.onopen || null;
    this.onmessage = opts.onmessage || null;
    this.onclose = opts.onclose || null;
    this.onerror = opts.onerror || null;
    this.onstatechange = opts.onstatechange || null;

    this._ws = null;
    this._state = 'offline';
    this._closed = false;
    this._attempt = 0;
    this._timer = null;
    this._queue = []; // Array<{ data, key }>

    this._reconnects = 0;
    this._sentCount = 0;
    this._flushedCount = 0;
    this._droppedCount = 0;
    this._lastOpenAt = 0;
    this._lastCloseAt = 0;
    this._everOpened = false;

    this._onOnline = () => {
      if (this._closed) return;
      this._attempt = 0;
      this.reconnectNow('online');
    };
    this._onOffline = () => {
      if (this._closed) return;
      this._cancelTimer();
      this._setState('offline', { reason: 'offline' });
    };
    this._onVisibility = () => {
      if (this._closed) return;
      if (this._doc && this._doc.visibilityState === 'visible' && this.readyState !== 1) {
        this._attempt = 0;
        this.reconnectNow('visible');
      }
    };

    this._bindEnv();
    if (opts.autoConnect !== false) this.connect();
  }

  get state() { return this._state; }
  get attempt() { return this._attempt; }
  get queueLength() { return this._queue.length; }
  get readyState() { return this._ws ? this._ws.readyState : 3; }

  _bindEnv() {
    try {
      this._win?.addEventListener?.('online', this._onOnline);
      this._win?.addEventListener?.('offline', this._onOffline);
      this._doc?.addEventListener?.('visibilitychange', this._onVisibility);
    } catch {}
  }

  _unbindEnv() {
    try {
      this._win?.removeEventListener?.('online', this._onOnline);
      this._win?.removeEventListener?.('offline', this._onOffline);
      this._doc?.removeEventListener?.('visibilitychange', this._onVisibility);
    } catch {}
  }

  _setState(next, info = {}) {
    if (next === this._state) return;
    const prev = this._state;
    this._state = next;
    try { this.onstatechange?.(next, prev, info); } catch {}
  }

  _cancelTimer() {
    if (this._timer !== null) {
      this._clearTimer(this._timer);
      this._timer = null;
    }
  }

  _computeDelay(attemptIndex) {
    const base = this.backoffMs[Math.min(attemptIndex, this.backoffMs.length - 1)];
    const jitter = this.jitterFactor > 0 ? (this._random() * 2 - 1) * this.jitterFactor : 0;
    return Math.max(100, Math.round(base * (1 + jitter)));
  }

  _isOffline() {
    return this._nav && this._nav.onLine === false;
  }

  /** Initiate (or re-initiate) WebSocket connection. */
  connect(reason = 'connect') {
    if (this._closed) return;
    this._cancelTimer();

    if (this._isOffline()) {
      this._setState('offline', { reason: 'navigator_offline' });
      return;
    }

    if (this._ws && (this._ws.readyState === 0 || this._ws.readyState === 1)) return;

    this._setState(this._everOpened ? 'reconnecting' : 'connecting', { attempt: this._attempt, reason });

    let ws;
    try {
      ws = this.protocols !== undefined
        ? new this._WebSocket(this.url, this.protocols)
        : new this._WebSocket(this.url);
    } catch (err) {
      this._scheduleReconnect('construct_error');
      return;
    }

    this._ws = ws;

    ws.onopen = ev => {
      if (this._ws !== ws) return;
      const wasReconnect = this._everOpened;
      this._everOpened = true;
      if (wasReconnect) this._reconnects++;
      this._attempt = 0;
      this._lastOpenAt = this._now();
      this._setState('open', { reconnected: wasReconnect });
      this.flush();
      try { this.onopen?.(ev); } catch {}
    };

    ws.onmessage = ev => {
      if (this._ws !== ws) return;
      this.onmessage?.(ev);
    };

    ws.onerror = ev => {
      if (this._ws !== ws) return;
      try { this.onerror?.(ev); } catch {}
    };

    ws.onclose = ev => {
      if (this._ws !== ws) return;
      this._ws = null;
      this._lastCloseAt = this._now();
      try { this.onclose?.(ev); } catch {}
      if (!this._closed) this._scheduleReconnect('close');
    };
  }

  _scheduleReconnect(reason) {
    if (this._closed) return;
    this._cancelTimer();
    if (this._isOffline()) {
      this._setState('offline', { reason: 'navigator_offline' });
      return;
    }
    const delayMs = this._computeDelay(this._attempt);
    this._setState('reconnecting', { attempt: this._attempt + 1, delayMs, reason });
    this._attempt++;
    this._timer = this._setTimer(() => {
      this._timer = null;
      this.connect('backoff');
    }, delayMs);
  }

  /** Cancel any pending backoff timer and reconnect immediately (e.g. on Wi-Fi -> 5G handoff). */
  reconnectNow(reason = 'manual') {
    if (this._closed) return;
    this._cancelTimer();
    if (this._ws && this._ws.readyState === 1) return;
    if (this._ws && this._ws.readyState !== 3) {
      const old = this._ws;
      this._ws = null;
      try { old.onopen = old.onmessage = old.onerror = old.onclose = null; old.close(); } catch {}
    }
    this.connect(reason);
  }

  _encode(data) {
    if (typeof data === 'string') return data;
    if (data instanceof ArrayBuffer || ArrayBuffer.isView(data)) return data;
    if (typeof Blob !== 'undefined' && data instanceof Blob) return data;
    return JSON.stringify(data);
  }

  _enqueue(encoded, key) {
    if (key !== undefined && key !== null) {
      const idx = this._queue.findIndex(q => q.key === key);
      if (idx >= 0) {
        this._queue[idx].data = encoded;
        return;
      }
    }
    while (this._queue.length >= this.maxQueue) {
      this._queue.shift();
      this._droppedCount++;
    }
    this._queue.push({ data: encoded, key: key ?? null });
  }

  /**
   * Send a message. If `opts.reliable` is true and socket isn't open (or send throws),
   * queues the message for automatic delivery upon reconnect.
   * Returns true if sent immediately, false if queued or dropped.
   */
  send(data, opts = {}) {
    const encoded = this._encode(data);
    if (this._ws && this._ws.readyState === 1) {
      try {
        this._ws.send(encoded);
        this._sentCount++;
        return true;
      } catch {
        if (opts.reliable) this._enqueue(encoded, opts.key);
        this.reconnectNow('send_error');
        return false;
      }
    }
    if (opts.reliable) this._enqueue(encoded, opts.key);
    return false;
  }

  /** Queue-guaranteed send for critical control packets (joins, pings, reports, options). */
  sendReliable(data, opts = {}) {
    return this.send(data, { ...opts, reliable: true });
  }

  /** Flush queued reliable control messages in FIFO order when socket is OPEN. */
  flush() {
    if (!this._ws || this._ws.readyState !== 1) return 0;
    let flushed = 0;
    while (this._queue.length > 0 && this._ws && this._ws.readyState === 1) {
      const item = this._queue[0];
      try {
        this._ws.send(item.data);
        this._queue.shift();
        this._sentCount++;
        this._flushedCount++;
        flushed++;
      } catch {
        this.reconnectNow('flush_error');
        break;
      }
    }
    return flushed;
  }

  /** Permanently close the socket and stop automatic reconnection. */
  close(code, reason) {
    this._closed = true;
    this._cancelTimer();
    this._unbindEnv();
    const ws = this._ws;
    this._ws = null;
    if (ws) {
      try { ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null; ws.close(code, reason); } catch {}
    }
    this._setState('offline', { reason: 'closed' });
  }

  getMetrics() {
    return {
      state: this._state,
      attempt: this._attempt,
      reconnects: this._reconnects,
      sentCount: this._sentCount,
      queuedCount: this._queue.length,
      flushedCount: this._flushedCount,
      droppedCount: this._droppedCount,
      lastOpenAt: this._lastOpenAt,
      lastCloseAt: this._lastCloseAt,
    };
  }
}
