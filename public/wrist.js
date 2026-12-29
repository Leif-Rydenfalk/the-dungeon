// In-game PBR wrist instrument console built from 3d-ui@0.7.0 hardware components:
// brushed-metal rescue case, recessed crisp supersampled OLED readout with zero-GC player-centric
// tactical mini-radar, elevation/depth + live RT60 acoustics + Dream/Nightmare indicator + live
// magazine ammo/reload bar, glowing warning jewel, antenna, and tactile machined push keys
// rendered cleanly on the native-DPR crisp UI overlay above the stylized pixelated 3D world.
import { hud } from './blood-hud.js';
import * as T from './three.module.js';
import { h, Row, Col, MachinedKey, Grille, Jewel, Antenna } from '3d-ui/components';
import { Instrument, Readout } from './instruments.js';
import { createCrispHudLayer, pingIcon, createCrispInstrumentSurface, drawCrispText, CRISP_FONT } from './crisp-ui-overlay.js';
export { surround } from './instruments.js';

const INK = '#e8fcff', DIM = '#8ec5d6', LOW = '#244254', HOT = '#ffae5c', BAD = '#ff6352', CYAN = '#84ecff', SAFE = '#64f2be', GOLD = '#ffe170';
const SW = 292, SH = 219, LOWH = 124;
const DW = 442, DH = 264, DL = 168, TOP = 84, SIDE = 30;
const MAX_TEAMMATES = 8, MAX_PINGS = 8, MAX_DOORS = 16;
const TAU = Math.PI * 2;
const ref = () => ({ toJSON: () => 0 });
const ease = t => t < 0 ? 0 : t > 1 ? 1 : t * t * (3 - 2 * t);
const clamp = (v, a = 0, b = 1) => (Number.isFinite(v) ? (v < a ? a : v > b ? b : v) : a);
const _rectV = new T.Vector3();
const _projOut = [0, 0, 0, 0];

// Zero-allocation heading-up projection matching Dungeon's Three.js camera basis:
// fwd = [sin(yaw), 0, cos(yaw)] -> UP (-y), right = [-cos(yaw), 0, sin(yaw)] -> RIGHT (+x).
export function projectRadarPoint(px, pz, yaw, tx, tz, rangeM, radiusPx, out = _projOut) {
  const dx = tx - px, dz = tz - pz;
  out[0] = hud.bh_radar(0, dx, dz, yaw, rangeM, radiusPx);
  out[1] = hud.bh_radar(1, dx, dz, yaw, rangeM, radiusPx);
  out[2] = hud.bh_radar(2, dx, dz, yaw, rangeM, radiusPx);
  out[3] = hud.bh_compass_dist_m(dx, 0, dz);
  return out;
}

function hashInt(h0, v) {
  return Math.imul(h0 ^ (v | 0), 16777619) | 0;
}

function hashStr(h0, s) {
  if (!s) return h0;
  let h1 = h0;
  for (let i = 0; i < s.length; i++) {
    h1 = Math.imul(h1 ^ s.charCodeAt(i), 16777619) | 0;
  }
  return h1;
}

function copyVec3Into(src, dst) {
  if (!src) return false;
  if (Array.isArray(src) || ArrayBuffer.isView(src)) {
    if (src.length < 3) return false;
    dst[0] = Number(src[0]) || 0;
    dst[1] = Number(src[1]) || 0;
    dst[2] = Number(src[2]) || 0;
    return true;
  }
  if (typeof src === 'object') {
    if (src.pos && (Array.isArray(src.pos) || ArrayBuffer.isView(src.pos)) && src.pos.length >= 3) {
      dst[0] = Number(src.pos[0]) || 0;
      dst[1] = Number(src.pos[1]) || 0;
      dst[2] = Number(src.pos[2]) || 0;
      return true;
    }
    if (src.x !== undefined && src.z !== undefined) {
      dst[0] = Number(src.x) || 0;
      dst[1] = Number(src.y) || 0;
      dst[2] = Number(src.z) || 0;
      return true;
    }
  }
  return false;
}

function pingColor(kind) {
  const k = String(kind || 'move').toLowerCase();
  if (k === 'danger' || k === 'enemy') return BAD;
  if (k === 'loot' || k === 'chest') return GOLD;
  if (k === 'rally' || k === 'help') return SAFE;
  return CYAN;
}

function parseAmmoPair(ammo, magSize) {
  let cur = NaN;
  let cap = Number(magSize);
  if (typeof ammo === 'number' && Number.isFinite(ammo)) {
    cur = ammo;
  } else if (typeof ammo === 'string' && ammo.length) {
    const m = /^(\d+)\s*\/\s*(\d+|∞)/.exec(ammo.trim());
    if (m) {
      cur = Number(m[1]);
      if (!Number.isFinite(cap) || cap <= 0) {
        cap = m[2] === '∞' ? Math.max(cur, 1) : Number(m[2]);
      }
    } else {
      const n = Number(ammo);
      if (Number.isFinite(n)) cur = n;
    }
  }
  if (!Number.isFinite(cap) || cap <= 0) cap = 0;
  return [cur, cap];
}

export class Wrist {
  constructor(snd, ren, weak, compact = false, act = null, opts = null) {
    this.weak = weak;
    this.compact = Boolean(compact);
    this.act = act || {};
    this.snd = snd;
    this.ren = ren;
    const cfg = opts && typeof opts === 'object' ? opts : {};
    const hudOpt = cfg.hudLayer !== undefined ? cfg.hudLayer : this.act.hudLayer;
    const createHud = cfg.createHudLayer !== undefined
      ? Boolean(cfg.createHudLayer)
      : (this.act.createHudLayer !== undefined ? Boolean(this.act.createHudLayer) : true);
    this._ownsHudLayer = false;
    this.hudLayer = null;
    this.g = new T.Group();
    this.g.visible = false;
    this.up = 0;
    this.on = 0;
    this.job = null;
    this.said = [];
    this.typed = 0;
    this.line = '';
    this.next = 0;
    this.quiet = 0;
    this.out = 1;
    this.key = {};
    for (const k of ['use', 'up', 'down', 'weap', 'lamp', 'ping', 'menu']) this.key[k] = ref();
    this.scr = ref();
    this.lamp = ref();
    this.box = [0, 0, 1, 1];
    this.k = 0;
    this.mood = '';
    this.mv = NaN;
    this.mc0 = NaN;
    this.mc1 = NaN;
    this.mc2 = NaN;
    this.scrKey = '';
    this._scrHash = 0;
    this._hasPainted = false;
    this.redrawCount = 0;
    this.skippedCount = 0;
    this._lastPaintAt = -1e9;
    this._renderOpts = { rect: [0, 0, 1, 1], clip: [0, 0, 1, 1] };

    // Pre-allocated zero-GC tactical radar & telemetry state
    this.radar = {
      hasState: false,
      pos: new Float64Array(3),
      yaw: 0,
      rangeM: 28,
      depthM: NaN,
      rt60: NaN,
      ammo: null,
      magSize: 0,
      reloading: false,
      reloadProgress: 0,
      nightmare: false,
      hasBounds: false,
      bounds: new Float64Array(4), // [x0, x1, z0, z1]
      teammateCount: 0,
      teammates: Array.from({ length: MAX_TEAMMATES }, () => ({ x: 0, y: 0, z: 0, color: SAFE, name: '' })),
      pingCount: 0,
      pings: Array.from({ length: MAX_PINGS }, () => ({ x: 0, y: 0, z: 0, kind: 'move', label: '' })),
      doorCount: 0,
      doors: Array.from({ length: MAX_DOORS }, () => ({ x: 0, y: 0, z: 0, open: false, sealed: false })),
    };
    this._tmpVec = new Float64Array(3);
    this._boundPts = [0, 0, 0, 0, 0, 0, 0, 0];

    this.explorationPct = null;
    this.paPulse = 0;
    if (!ren) return;
    this.ui = createCrispInstrumentSurface(ren, snd, weak, { down: .9, up: .6, compact: this.compact, crispText: true, slotId: 'wrist' });
    this.panel = this.ui.panel;
    if (hudOpt) {
      this.hudLayer = hudOpt;
    } else if (createHud && globalThis.document?.body) {
      this.hudLayer = createCrispHudLayer({ compact: this.compact, autoResize: false });
      this._ownsHudLayer = true;
    }
  }

  // Zero-allocation update of live tactical radar, elevation, acoustics, ammo & Dream/Nightmare state
  setRadarState(state) {
    if (!state || typeof state !== 'object') return;
    const R = this.radar;
    const prevPings = R.pingCount;
    const prevAmmo = R.ammo;
    const prevReload = R.reloading;
    R.hasState = true;

    if (state.explorationPct !== undefined) R.explorationPct = state.explorationPct;
    if (state.paActive !== undefined) R.paActive = state.paActive;
    // The bridge's interaction target belongs only to its primary local
    // player. Sample at the existing radar cadence, never per draw.
    const locals = globalThis.__dd?.locals;
    const primary = locals?.find(player => player.body) ?? locals?.[0];
    this.bridgeHud = !primary || primary.wr === this ? globalThis.__ddWave4?.getHudState?.(state.now) : null;
    if (state.pos) copyVec3Into(state.pos, R.pos);
    if (state.yaw !== undefined && Number.isFinite(Number(state.yaw))) R.yaw = Number(state.yaw);
    if (state.rangeM !== undefined && Number.isFinite(Number(state.rangeM))) R.rangeM = clamp(Number(state.rangeM), 8, 80);
    if (state.depthM !== undefined) R.depthM = Number.isFinite(Number(state.depthM)) ? Number(state.depthM) : NaN;
    if (state.rt60 !== undefined) R.rt60 = Number.isFinite(Number(state.rt60)) ? Math.max(0, Number(state.rt60)) : NaN;
    if (state.ammo !== undefined) R.ammo = state.ammo;
    if (state.magSize !== undefined) R.magSize = Math.max(0, Number(state.magSize) || 0);
    if (state.reloading !== undefined) R.reloading = Boolean(state.reloading);
    if (state.reloadProgress !== undefined) R.reloadProgress = clamp(Number(state.reloadProgress) || 0, 0, 1);
    if (state.nightmare !== undefined) R.nightmare = Boolean(state.nightmare);

    if (Array.isArray(state.bounds) && state.bounds.length >= 4) {
      R.hasBounds = true;
      R.bounds[0] = Number(state.bounds[0]) || 0;
      R.bounds[1] = Number(state.bounds[1]) || 0;
      R.bounds[2] = Number(state.bounds[2]) || 0;
      R.bounds[3] = Number(state.bounds[3]) || 0;
    } else if (state.bounds === null) {
      R.hasBounds = false;
    }

    if (Array.isArray(state.teammates)) {
      let n = 0;
      for (let i = 0; i < state.teammates.length && n < MAX_TEAMMATES; i++) {
        const src = state.teammates[i];
        if (!copyVec3Into(src, this._tmpVec)) continue;
        const dst = R.teammates[n++];
        dst.x = this._tmpVec[0];
        dst.y = this._tmpVec[1];
        dst.z = this._tmpVec[2];
        dst.color = (src && typeof src === 'object' && typeof src.color === 'string') ? src.color : SAFE;
        dst.name = (src && typeof src === 'object' && typeof src.name === 'string') ? src.name : '';
      }
      R.teammateCount = n;
    }

    if (Array.isArray(state.pings)) {
      let n = 0;
      for (let i = 0; i < state.pings.length && n < MAX_PINGS; i++) {
        const src = state.pings[i];
        if (!copyVec3Into(src, this._tmpVec)) continue;
        const dst = R.pings[n++];
        dst.x = this._tmpVec[0];
        dst.y = this._tmpVec[1];
        dst.z = this._tmpVec[2];
        dst.kind = (src && typeof src === 'object' && typeof src.kind === 'string') ? src.kind : 'move';
        dst.label = (src && typeof src === 'object' && typeof src.label === 'string') ? src.label : '';
      }
      R.pingCount = n;
    }

    if (Array.isArray(state.doors)) {
      let n = 0;
      for (let i = 0; i < state.doors.length && n < MAX_DOORS; i++) {
        const src = state.doors[i];
        if (!copyVec3Into(src, this._tmpVec)) continue;
        const dst = R.doors[n++];
        dst.x = this._tmpVec[0];
        dst.y = this._tmpVec[1];
        dst.z = this._tmpVec[2];
        dst.open = Boolean(src && typeof src === 'object' && src.open);
        dst.sealed = Boolean(src && typeof src === 'object' && src.sealed);
      }
      R.doorCount = n;
    }

    if (R.pingCount > prevPings || R.ammo !== prevAmmo || R.reloading !== prevReload) {
      this.quiet = 0;
    }
  }

  getRadarStats() {
    const minPeriodMs = this.compact ? 170 : 68;
    const overlayStats = this.ui?.getOverlayStats?.() || null;
    return {
      compact: this.compact,
      minPeriodMs,
      maxHz: Number((1000 / minPeriodMs).toFixed(2)),
      redrawCount: this.redrawCount,
      skippedCount: this.skippedCount,
      lastPaintAt: this._lastPaintAt,
      visible: !!(this.s && this.s.show) && this.on > 0.02 && (this.out > 0.01 || this.up > 0.02),
      teammateCount: this.radar.teammateCount,
      pingCount: this.radar.pingCount,
      explorationPct: this.explorationPct,
      paPulse: this.paPulse,
      doorCount: this.radar.doorCount,
      crispText: true,
      overlayDpr: overlayStats?.dpr ?? null,
      sharpnessRatio: overlayStats?.sharpnessRatio ?? null,
    };
  }

  getCrispStats() {
    return this.ui?.getOverlayStats?.() || null;
  }

  drop(parent) {
    if (this._ownsHudLayer) this.hudLayer?.dispose();
    this.hudLayer = null;
    this._ownsHudLayer = false;
    this.local = null;
    parent.remove(this.g);
    this.ui?.dispose();
    this.panel = null;
  }

  build(k, flat) {
    const w = Math.ceil(DW * k + SIDE * 2 * k);
    const H = Math.ceil(((flat ? DH : DL) + TOP + SIDE) * k);
    this.k = k;
    this.w = w;
    this.h = H;
    this.ui.resize(w, H);
    const small = (id, icon, name, onPress) => h(MachinedKey, {
      key: id, ref: this.key[id], icon, name, w: 76, h: 28, tall: 11, size: 11.5, crisp: true, halo: true, onPress,
    });
    const t = h(Instrument, {
      key: 'wrist', skin: 'rescue', still: true, lean: false, deep: 46, fit: false, scale: k,
      pad: [18, 18, 18, 20], row: true, align: 'start', gap: 14,
      turn: flat ? [0, 0, 0] : this.compact ? [6, 8, 0] : [10, 14, 1],
      from: [0, 0], at: (W, H_, x, y) => [(W - x) / 2, H_ - y - SIDE * k * .8],
    },
    h(Antenna, { h: 92, x: 0, dx: 30, dy: 2, z: -14, lean: 3 }),
    h(Readout, {
      key: 'scr', ref: this.scr, w: SW, h: flat ? SH : LOWH, r: 9, floor: '#051015',
      crisp: true, halo: true, supersample: this.compact ? 2 : 3,
      draw: (c, w_, H_) => this.draw(c, w_, H_),
    }),
    h(Col, { gap: flat ? 5 : 7, align: 'center' },
      h(Row, { gap: 8, align: 'center' },
        h(Jewel, { key: 'lamp', ref: this.lamp, r: 9.5, col: [1, .38, .05], value: 0 }),
        h(Grille, { w: 38, h: 24 })),
      flat && small('up', 'up', '', () => this.act.up?.()),
      flat && small('down', 'down', '', () => this.act.down?.()),
      !flat && h(Row, { gap: 6 },
        h(MachinedKey, { key: 'weap', ref: this.key.weap, name: 'GUN', w: 35, h: 28, tall: 10, size: 10.5, crisp: true, halo: true, onPress: () => this.act.weap?.() }),
        h(MachinedKey, { key: 'lampKey', ref: this.key.lamp, name: 'LIT', w: 35, h: 28, tall: 10, size: 10.5, crisp: true, halo: true, onPress: () => this.act.lamp?.() })),
      h(MachinedKey, { key: 'use', ref: this.key.use, name: 'USE', w: 76, h: flat ? 48 : 54, tall: 16, size: 15, primary: true, crisp: true, halo: true, onPress: () => this.act.use?.() }),
      flat && small('ping', null, 'PING', () => this.act.ping?.()),
      flat && small('menu', 'menu', 'PAUSE', () => this.act.menu?.())));
    this.ui.update(t);
    this.lit = undefined;
    this.mood = '';
    this.mv = NaN;
    this.scrKey = '';
    this._hasPainted = false;
  }

  // the key goes down first, and only when it has reached the bottom does it happen
  press(key, then) {
    if (this.job) return false;
    this.job = { key, then, t: 0, hit: false, off: false };
    return true;
  }
  tap(k) {
    this.job || (this.job = { key: k, then: null, t: .05, hit: false, off: false, short: true });
  }
  get away() { return 0; }
  say(text, col = INK) {
    this.said.push({ text, col, t: 0 });
    if (this.said.length > 3) this.said.shift();
  }
  hold(k, on) {
    const q = this.key[k]?.current;
    if (q && q.press !== +on) {
      q.press = +on;
      this.panel?.wake(10);
    }
  }

  _computeDirtyHash(s, now, full) {
    let h0 = 2166136261 | 0;
    h0 = hashInt(h0, full ? 1 : 0);
    h0 = hashInt(h0, this.flat ? 1 : 0);
    if (full) {
      const rows = s.menu || s.shop || [];
      h0 = hashInt(h0, rows.length);
      for (let i = 0; i < rows.length; i++) {
        const q = rows[i];
        h0 = hashStr(h0, q.text);
        h0 = hashInt(h0, (q.on ? 1 : 0) | (q.off ? 2 : 0) | (q.red ? 4 : 0) | (q.tick === undefined ? 0 : q.tick ? 8 : 16));
        if (q.right) h0 = hashStr(h0, q.right);
        if (q.bar !== undefined) h0 = hashInt(h0, Math.round(q.bar * 200));
      }
      return h0;
    }

    const R = this.radar;
    const px = R.hasState ? R.pos[0] : (s.p ? s.p[0] : 0);
    const py = R.hasState ? R.pos[1] : (s.p ? s.p[1] : 0);
    const pz = R.hasState ? R.pos[2] : (s.p ? s.p[2] : 0);
    const depthVal = Number.isFinite(R.depthM) ? R.depthM : py;
    const rt60Val = Number.isFinite(R.rt60) ? R.rt60 : (this.snd?.getAcoustics?.()?.rt60Mid ?? NaN);
    const reloading = Boolean(R.reloading || s.reloading);
    const reloadProg = Math.round((R.reloadProgress || s.reloadProgress || 0) * 20);
    const ammoVal = R.ammo !== null && R.ammo !== undefined ? R.ammo : (s.ammo || '');
    const nightmare = Boolean(R.hasState ? R.nightmare : s.nightmare);

    h0 = hashInt(h0, Math.round(px * 4));
    h0 = hashInt(h0, Math.round(py * 4));
    h0 = hashInt(h0, Math.round(pz * 4));
    h0 = hashInt(h0, Math.round(R.yaw * 20));
    h0 = hashInt(h0, Math.round(depthVal));
    h0 = hashInt(h0, Number.isFinite(rt60Val) ? Math.round(rt60Val * 10) : -1);
    h0 = hashInt(h0, Number(s.gold) || 0);
    h0 = hashInt(h0, R.magSize | 0);
    h0 = hashInt(h0, this.explorationPct ?? -1);
    h0 = hashInt(h0, this.paPulse * 20);
    h0 = hashInt(h0, (reloading ? 1 : 0) | (nightmare ? 2 : 0) | (s.sealed ? 4 : 0));
    h0 = hashInt(h0, reloadProg);
    if (reloading) h0 = hashInt(h0, now % 420 < 210 ? 1 : 0);
    if (typeof ammoVal === 'number') h0 = hashInt(h0, ammoVal | 0);
    else h0 = hashStr(h0, String(ammoVal));
    if (s.warning) h0 = hashStr(h0, s.warning);

    const last = this.said.length ? this.said[this.said.length - 1] : null;
    const small = last ? last.text : (s.hint || '');
    if (small) h0 = hashStr(h0, small);
    if (last?.col) h0 = hashStr(h0, last.col);
    if (s.boss) {
      h0 = hashStr(h0, s.boss.name);
      h0 = hashInt(h0, Math.ceil(s.boss.hp * 26));
    }
    h0 = hashInt(h0, Math.floor(this.typed));
    if (this.line) {
      h0 = hashStr(h0, this.line);
      h0 = hashInt(h0, now % 900 < 540 ? 1 : 0);
    }
    if (s.wait > 0) h0 = hashInt(h0, Math.round(Math.min(1, s.wait) * 100));

    if (R.hasBounds) {
      h0 = hashInt(h0, Math.round(R.bounds[0] * 2));
      h0 = hashInt(h0, Math.round(R.bounds[1] * 2));
      h0 = hashInt(h0, Math.round(R.bounds[2] * 2));
      h0 = hashInt(h0, Math.round(R.bounds[3] * 2));
    }
    h0 = hashInt(h0, R.teammateCount);
    for (let i = 0; i < R.teammateCount; i++) {
      const m = R.teammates[i];
      h0 = hashInt(h0, Math.round(m.x * 2));
      h0 = hashInt(h0, Math.round(m.y));
      h0 = hashInt(h0, Math.round(m.z * 2));
    }
    h0 = hashInt(h0, R.pingCount);
    for (let i = 0; i < R.pingCount; i++) {
      const p = R.pings[i];
      h0 = hashInt(h0, Math.round(p.x * 2));
      h0 = hashInt(h0, Math.round(p.y));
      h0 = hashInt(h0, Math.round(p.z * 2));
      h0 = hashStr(h0, p.kind);
    }
    h0 = hashInt(h0, R.doorCount);
    for (let i = 0; i < R.doorCount; i++) {
      const d = R.doors[i];
      h0 = hashInt(h0, Math.round(d.x * 2));
      h0 = hashInt(h0, Math.round(d.z * 2));
      h0 = hashInt(h0, (d.open ? 1 : 0) | (d.sealed ? 2 : 0));
    }
    return h0;
  }

  update(dt, now, s) {
    const j = this.job;
    this.s = s;
    const bridge = this.bridgeHud ?? s;
    const pct = s.explorationPct ?? bridge.explorationPct ?? this.radar.explorationPct;
    this.explorationPct = pct == null ? null : hud.bh_exploration_pct(pct, 100);
    const pa = s.paActive ?? bridge.paActive ?? this.radar.paActive ?? this.snd?.getSpeakerMusicState?.()?.active;
    this.paPulse = pa ? hud.bh_pulse(now, 960) : 0;
    if (this.hudLayer) {
      this.local ??= globalThis.__dd?.locals?.find(player => player.wr === this);
      this.hudLayer.render(s, now, this.radar, bridge, this.local);
    }
    if (j) {
      j.t += dt;
      if (!j.off) this.hold(j.key, true);
      if (!j.hit && j.t > .11) {
        j.hit = true;
        this.snd?.sfx?.('key', j.short ? .5 : .9);
        try { j.then?.(); } catch (e) { console.warn(e); }
      }
      if (!j.off && j.t > .21) {
        j.off = true;
        this.hold(j.key, false);
        if (!j.short) this.snd?.sfx?.('keyup', .6);
      }
      if (j.t > .30) this.job = null;
    }
    const full = !!(s.menu || s.shop), want = full ? 1 : 0;
    this.up += (want - this.up) * Math.min(1, dt * (full ? 10 : 8));
    if (Math.abs(this.up - want) < .003) this.up = want;
    const wantOn = s.show ? 1 : 0;
    this.on += (wantOn - this.on) * Math.min(1, dt * 6);
    if (Math.abs(this.on - wantOn) < .002) this.on = wantOn;
    this.full = full;

    const line = s.prompt || '';
    if (line !== this.line) { this.line = line; this.typed = 0; }
    if (this.typed < line.length) {
      const a = Math.floor(this.typed);
      this.typed = Math.min(line.length, this.typed + dt * 46);
      if (Math.floor(this.typed) !== a && a % 2 === 0) this.snd?.sfx?.('tick', .22);
    }
    if (this.said.length) {
      for (let i = this.said.length - 1; i >= 0; i--) {
        this.said[i].t += dt;
        if (this.said[i].t >= 6) this.said.splice(i, 1);
      }
    }
    const r = s.view || [0, 0, 960, 540], W = r[2], H = r[3];
    const rest = Math.min(1.35, Math.max(.36, Math.min(H * .36 / DH, W * .62 / DW)));
    const big = Math.min(H * .80 / DH, W * .96 / DW);
    const e = ease(this.up);
    const to = this.up > .02 && (full || this.up > .6) ? big : this.up < .02 ? rest : this.k || rest;
    if (this.panel && (Math.abs(to - this.k) > .012 || this.flat !== (full || this.up > .6))) {
      this.flat = full || this.up > .6;
      this.build(to, this.flat);
      this.next = 0;
    }
    const sRel = Boolean(s.reloading);
    if (s.gold !== this._newsGold || s.ammo !== this._newsAmmo || sRel !== this._newsReload) {
      this._newsGold = s.gold;
      this._newsAmmo = s.ammo;
      this._newsReload = sRel;
      this.quiet = 0;
    }
    if (full || line || s.boss || s.reloading || this.radar.reloading || this.radar.pingCount > 0 || this.said.length || s.hint || s.look || s.wait > 0 || j) this.quiet = 0;
    else this.quiet += dt;
    const up = this.quiet < 2.6 ? 1 : 0;
    this.out += (up - this.out) * Math.min(1, dt * (up ? 11 : 4));
    if (Math.abs(up - this.out) < .002) this.out = up;

    const k = rest + (big - rest) * e;
    const w = (DW + SIDE * 2) * k;
    const hh = ((this.flat ? DH : DL) + TOP + SIDE) * k;
    const sway = (1 - e) * rest;
    const lag = Math.max(-1, Math.min(1, (s.turn || 0) * .16));
    this.lag = (this.lag || 0) + (lag - (this.lag || 0)) * Math.min(1, dt * 9);
    const press = j && !j.off ? Math.min(1, j.t / .08) : 0;
    const x0 = 2 + Math.cos(s.bob || 0) * 5 * sway + this.lag * 16 * sway;
    const y0 = H - hh + SIDE * k * .15 + Math.abs(Math.sin(s.bob || 0)) * 6 * sway + (s.dip || 0) * 34 * sway + press * 3 * sway;
    const x1 = (W - w) / 2, y1 = (H - hh) / 2 - TOP * k * .35;
    const bx = this.box;
    bx[0] = r[0] + x0 * (1 - e) + x1 * e;
    bx[1] = r[1] + y0 * (1 - e) + y1 * e + (1 - this.on * (e + (1 - e) * this.out)) * hh * 1.1;
    bx[2] = w;
    bx[3] = hh;

    // Strictly dirty-gated & rate-capped redraws:
    //   0 Hz when wrist is lowered/hidden
    //   <= 6 Hz on 2019 iPad compact tier (170 ms min period -> 5.88 Hz)
    //   <= 15 Hz on full tier (68 ms min period -> 14.71 Hz)
    const isVisible = !!(s.show) && this.on > .02 && (this.out > .01 || this.up > .02);
    if (!isVisible) this.ui?.setVisible?.(false);
    if (!isVisible || !this.scr.current) {
      this.skippedCount++;
    } else if (now >= this.next) {
      const minPeriodMs = this.compact ? 170 : 68;
      const hash = this._computeDirtyHash(s, now, full);
      if (!this._hasPainted || hash !== this._scrHash) {
        this._scrHash = hash;
        this._hasPainted = true;
        this.next = now + minPeriodMs;
        this._lastPaintAt = now;
        this.now = now;
        this.redrawCount++;
        this.scr.current.paint();
      } else {
        this.skippedCount++;
      }
    } else {
      this.skippedCount++;
    }

    const lamp = this.lamp.current;
    if (lamp?.set) {
      const v = s.sealed ? 1 : (s.reloading || this.radar.reloading) ? +(Math.sin(now / 110) > 0) : (s.prompt || this.radar.pingCount > 0) ? +(Math.sin(now / 170) > -.3) : 0;
      if (v !== this.lit) {
        this.lit = v;
        lamp.set(v);
        this.panel?.wake(4);
      }
    }
  }

  light() {
    const t = this.s.tint, l = Math.max(.02, (t[0] + t[1] + t[2]) / 3);
    const v = Math.round(Math.log2(l) * 3) / 3;
    const c0 = Math.round(Math.min(1.5, t[0] / l) * 8) / 8;
    const c1 = Math.round(Math.min(1.5, t[1] / l) * 8) / 8;
    const c2 = Math.round(Math.min(1.5, t[2] / l) * 8) / 8;
    if (v === this.mv && c0 === this.mc0 && c1 === this.mc1 && c2 === this.mc2) return;
    this.mv = v; this.mc0 = c0; this.mc1 = c1; this.mc2 = c2;
    const a = Math.min(1.25, Math.max(.16, 2.3 * 2 ** v)), P = this.panel;
    P.lamp.intensity = 3.7 * a;
    P.lamp.color.setRGB(c0, c1, c2);
    P.scene.environmentIntensity = .7 * Math.min(1, a);
    for (const q of P.scene.children) if (q.isHemisphereLight) q.intensity = .62 * a;
    P.wake(1);
  }

  render(now) {
    if (!this.panel || !this.s || !this.on || this.on <= .01 || (this.out < .01 && this.up < .02) || !this.k) {
      this.ui?.setVisible?.(false);
      return;
    }
    const [x, y, w, height] = this.box, [left, top, width, h] = this.s.view;
    this.light();
    const o = this._renderOpts;
    o.rect[0] = x; o.rect[1] = innerHeight - y - height; o.rect[2] = w; o.rect[3] = height;
    o.clip[0] = left; o.clip[1] = innerHeight - top - h; o.clip[2] = width; o.clip[3] = h;
    if (typeof this.ui.renderOverlay === 'function') this.ui.renderOverlay(now, o);
    else this.ui.render(now / 1000, o);
  }

  text(c, t, x, y, px, col, al = 'left', room = 1e3) {
    const res = drawCrispText(c, t, x, y, {
      size: px,
      weight: 700,
      font: CRISP_FONT,
      color: col,
      align: al,
      baseline: 'middle',
      maxWidth: room,
      minSize: Math.min(px, 8),
      scale: this.compact ? 2 : 3,
      snap: true,
      halo: true,
    });
    return Math.min(res.width, room);
  }

  drawRadar(c, cx, cy, rad, s) {
    const R = this.radar;
    const px = R.hasState ? R.pos[0] : (s.p ? s.p[0] : 0);
    const py = R.hasState ? R.pos[1] : (s.p ? s.p[1] : 0);
    const pz = R.hasState ? R.pos[2] : (s.p ? s.p[2] : 0);
    const yaw = R.yaw || 0;
    const rangeM = R.rangeM || 28;

    // Radar disc background + range rings + crosshairs
    c.fillStyle = '#071820';
    c.beginPath();
    c.arc(cx, cy, rad, 0, TAU);
    c.fill();

    c.strokeStyle = '#255064';
    c.lineWidth = 1.2;
    c.beginPath();
    c.arc(cx, cy, rad, 0, TAU);
    c.stroke();

    c.strokeStyle = '#183746';
    c.lineWidth = 0.8;
    c.beginPath();
    c.arc(cx, cy, rad * 0.52, 0, TAU);
    c.stroke();

    c.beginPath();
    c.moveTo(cx - rad + 3, cy); c.lineTo(cx + rad - 3, cy);
    c.moveTo(cx, cy - rad + 3); c.lineTo(cx, cy + rad - 3);
    c.stroke();

    // Rotating North heading compass marker on radar bezel (+Z = North)
    projectRadarPoint(0, 0, yaw, 0, rangeM, rad - 5, rad - 5, _projOut);
    this.text(c, 'N', cx + _projOut[0], cy + _projOut[1], 9.5, CYAN, 'center', 14);

    // Optional nearby room bounds box rotated into player-centric coordinates
    if (R.hasBounds) {
      const b = R.bounds;
      const pts = this._boundPts;
      projectRadarPoint(px, pz, yaw, b[0], b[2], rangeM, rad - 3, _projOut); pts[0] = cx + _projOut[0]; pts[1] = cy + _projOut[1];
      projectRadarPoint(px, pz, yaw, b[1], b[2], rangeM, rad - 3, _projOut); pts[2] = cx + _projOut[0]; pts[3] = cy + _projOut[1];
      projectRadarPoint(px, pz, yaw, b[1], b[3], rangeM, rad - 3, _projOut); pts[4] = cx + _projOut[0]; pts[5] = cy + _projOut[1];
      projectRadarPoint(px, pz, yaw, b[0], b[3], rangeM, rad - 3, _projOut); pts[6] = cx + _projOut[0]; pts[7] = cy + _projOut[1];
      c.strokeStyle = '#3a7a90';
      c.lineWidth = 1.0;
      c.beginPath();
      c.moveTo(pts[0], pts[1]);
      c.lineTo(pts[2], pts[3]);
      c.lineTo(pts[4], pts[5]);
      c.lineTo(pts[6], pts[7]);
      c.closePath();
      c.stroke();
    }

    // Nearby doors
    for (let i = 0; i < R.doorCount; i++) {
      const d = R.doors[i];
      projectRadarPoint(px, pz, yaw, d.x, d.z, rangeM, rad - 4, _projOut);
      if (_projOut[2] && _projOut[3] > rangeM * 1.35) continue;
      c.fillStyle = d.sealed ? BAD : d.open ? SAFE : HOT;
      c.fillRect(cx + _projOut[0] - 2, cy + _projOut[1] - 2, 4, 4);
    }

    // Teammates + vertical storey delta arrows (▲ above / ▼ below)
    for (let i = 0; i < R.teammateCount; i++) {
      const m = R.teammates[i];
      projectRadarPoint(px, pz, yaw, m.x, m.z, rangeM, rad - 6, _projOut);
      const bx = cx + _projOut[0];
      const by = cy + _projOut[1];
      c.fillStyle = m.color || SAFE;
      c.beginPath();
      c.arc(bx, by, 3.0, 0, TAU);
      c.fill();
      const dy = hud.bh_compass_vert_arrow(m.y - py);
      if (dy > 0) {
        this.text(c, '▲', bx + 6, by - 4, 10, CYAN, 'center', 14);
      } else if (dy < 0) {
        this.text(c, '▼', bx + 6, by + 4, 10, HOT, 'center', 14);
      }
    }

    // Active Co-op Ping Waypoints (typed marker + vertical arrow if on another floor)
    for (let i = 0; i < R.pingCount; i++) {
      const p = R.pings[i];
      projectRadarPoint(px, pz, yaw, p.x, p.z, rangeM, rad - 5, _projOut);
      const bx = cx + _projOut[0];
      const by = cy + _projOut[1];
      const col = pingColor(p.kind);
      this.text(c, pingIcon(p.kind), bx, by, 13, col, 'center', 15);
      const dy = hud.bh_compass_vert_arrow(p.y - py);
      if (dy > 0) {
        this.text(c, '▲', bx - 7, by - 4, 10, col, 'center', 14);
      } else if (dy < 0) {
        this.text(c, '▼', bx - 7, by + 4, 10, col, 'center', 14);
      }
    }

    // Center player heading arrow
    c.fillStyle = INK;
    c.beginPath();
    c.moveTo(cx, cy - 4.5);
    c.lineTo(cx + 3.2, cy + 3.2);
    c.lineTo(cx, cy + 1.4);
    c.lineTo(cx - 3.2, cy + 3.2);
    c.closePath();
    c.fill();
  }

  draw(c, W, H) {
    const s = this.s, now = this.now || 0;
    if (!s) return;
    if (s.menu || s.shop) return this.list(c, s.menu || s.shop, W, H);

    const R = this.radar;
    const depthVal = Number.isFinite(R.depthM) ? R.depthM : (s.p ? s.p[1] : 0);
    const depthRounded = Math.round(depthVal);
    const rt60Val = Number.isFinite(R.rt60) ? R.rt60 : (this.snd?.getAcoustics?.()?.rt60Mid ?? NaN);
    const nightmare = Boolean(R.hasState ? R.nightmare : s.nightmare);
    const reloading = Boolean(R.reloading || s.reloading);
    const reloadProgress = R.reloadProgress || s.reloadProgress || 0;
    const rawAmmo = R.ammo !== null && R.ammo !== undefined ? R.ammo : (s.ammo || '');
    const [ammoCur, ammoCap] = parseAmmoPair(rawAmmo, R.magSize);

    // Top telemetry strip: Elevation/Depth | Ammo + Magazine Bar | Gold
    c.fillStyle = '#10242e';
    c.fillRect(0, 0, W, 24);
    this.text(c, `${depthRounded < 0 ? '-' : ''}${Math.abs(depthRounded)}M`, 8, 10.5, 13, INK, 'left', 58);
    this.text(c, `${s.gold ?? 0}G`, W - 8, 10.5, 13, HOT, 'right', 66);

    if (reloading) {
      const pulse = now % 420 < 210;
      this.text(c, 'RELOADING', W / 2, 9.5, 12.5, pulse ? CYAN : HOT, 'center', W * .46);
      c.fillStyle = LOW; c.fillRect(W * .25, 18.5, W * .50, 3);
      c.fillStyle = CYAN; c.fillRect(W * .25, 18.5, W * .50 * clamp(reloadProgress, 0.05, 1), 3);
    } else if (rawAmmo !== '' && rawAmmo !== null) {
      const label = typeof rawAmmo === 'number' && ammoCap > 0 ? `${rawAmmo}/${ammoCap}` : String(rawAmmo);
      const frac = ammoCap > 0 && Number.isFinite(ammoCur) ? clamp(ammoCur / ammoCap, 0, 1) : NaN;
      const col = s.warning === 'empty' || (Number.isFinite(frac) && frac <= 0)
        ? BAD
        : s.warning === 'low' || (Number.isFinite(frac) && frac <= 0.34)
          ? HOT
          : INK;
      this.text(c, label, W / 2, 9.5, 13, col, 'center', W * .46);
      if (Number.isFinite(frac)) {
        c.fillStyle = LOW; c.fillRect(W * .25, 18.5, W * .50, 3);
        c.fillStyle = col === INK ? SAFE : col;
        c.fillRect(W * .25, 18.5, W * .50 * frac, 3);
      }
    }

    // Left tactical pane (acoustics RT60, Dream/Nightmare badge, status/boss, prompt)
    const radarRad = Math.min(41, Math.floor((H - 28) * 0.44));
    const radarCx = W - radarRad - 8;
    const radarCy = 25 + Math.floor((H - 28) / 2);
    const leftW = radarCx - radarRad - 10;

    // Row 2: Live RT60 Acoustics + Dream/Nightmare Mode indicator
    const rtText = Number.isFinite(rt60Val) ? `RT60 ${rt60Val.toFixed(1)}S` : 'RT60 --';
    this.text(c, rtText, 8, 33, 11, CYAN, 'left', 82);
    this.text(c, nightmare ? 'NIGHTMARE' : 'DREAM', leftW - 2, 33, 11, nightmare ? BAD : SAFE, 'right', 88);

    // Draw Rotating Player-Centric Mini-Radar on the right side
    this.drawRadar(c, radarCx, radarCy, radarRad, s);

    if (s.boss) {
      this.text(c, s.boss.name, 8, 50, 11.5, BAD, 'left', leftW - 10);
      const n = 18, on = Math.ceil(s.boss.hp * n);
      const barW = Math.max(40, leftW - 12);
      for (let i = 0; i < n; i++) {
        c.fillStyle = i < on ? BAD : '#3a1512';
        c.fillRect(8 + i * barW / n, 60, barW / n - 1.5, 11);
      }
    } else {
      const last = this.said.at(-1);
      let small = last ? last.text : s.hint || '';
      let scol = last ? last.col : INK;
      if (!small && R.pingCount > 0) {
        const p0 = R.pings[0];
        const px = R.hasState ? R.pos[0] : (s.p ? s.p[0] : 0);
        const py = R.hasState ? R.pos[1] : (s.p ? s.p[1] : 0);
        const pz = R.hasState ? R.pos[2] : (s.p ? s.p[2] : 0);
        const dM = hud.bh_snap(hud.bh_compass_dist_m(p0.x - px, p0.y - py, p0.z - pz), 1);
        const dy = hud.bh_compass_vert_arrow(p0.y - py);
        const arr = dy > 0 ? ' ▲' : dy < 0 ? ' ▼' : '';
        small = `PING ${(p0.label || p0.kind || 'MARK').toUpperCase()} ${dM}M${arr}`;
        scol = pingColor(p0.kind);
      }
      this.wrap(c, small, 8, 50, 11.5, scol, leftW - 10, 2);
    }

    if (this.explorationPct != null) {
      this.text(c, this.explorationPct + '% EXPLORED', 8, 84, 11, SAFE, 'left', leftW - 55);
    }
    if (this.paPulse) {
      c.save();
      c.globalAlpha = this.paPulse;
      this.text(c, '◖ PA', leftW - 2, 84, 12, GOLD, 'right', 45);
      c.restore();
    }

    // Bottom prompt & typewriter cursor
    const line = this.line.slice(0, Math.floor(this.typed)).toUpperCase(), col = s.sealed ? BAD : HOT, y = H - 17;
    this.text(c, '>', 8, y, 16, DIM);
    const w = line ? this.text(c, line, 22, y, 16, col, 'left', Math.max(40, leftW - 32)) : 0;
    if (this.line && now % 900 < 540) { c.fillStyle = line ? col : DIM; c.fillRect(25 + w, y - 7, 8, 14); }
    if (s.wait > 0) {
      c.fillStyle = LOW; c.fillRect(8, H - 5, leftW - 10, 3);
      c.fillStyle = HOT; c.fillRect(8, H - 5, (leftW - 10) * Math.min(1, s.wait), 3);
    }
  }

  wrap(c, t, x, y, px, col, room, most) {
    if (!t) return;
    c.font = `700 ${px}px ${CRISP_FONT}`;
    const out = [''];
    for (const w of t.split(' ')) {
      const q = out.at(-1), n = q ? q + ' ' + w : w;
      if (c.measureText(n).width > room && q) out.push(w);
      else out[out.length - 1] = n;
    }
    out.slice(0, most).forEach((l, i) => this.text(c, l, x, y + i * (px + 2.5), px, col));
  }

  list(c, rows, W, H) {
    for (const r of rows) {
      const y = r.y * H, hh = r.h * H, col = r.red ? BAD : r.off ? DIM : INK, px = Math.min(14, hh * .62);
      if (r.on) {
        c.fillStyle = r.red ? '#4a1712' : '#194459';
        c.fillRect(4, y + 1, W - 8, hh - 2);
        c.fillStyle = col;
        c.fillRect(4, y + 1, 4, hh - 2);
      }
      let room = W - 26;
      if (r.bar !== undefined) {
        room = 112;
        c.fillStyle = LOW; c.fillRect(138, y + hh / 2 - 2.5, 138, 5);
        c.fillStyle = HOT; c.fillRect(138, y + hh / 2 - 2.5, Math.max(1, 138 * r.bar), 5);
        c.fillRect(135 + 138 * r.bar, y + hh / 2 - 6, 6, 12);
      }
      if (r.right) { this.text(c, r.right, W - 11, y + hh / 2, px, r.off ? DIM : HOT, 'right'); room = 196; }
      if (r.tick !== undefined) {
        c.strokeStyle = col; c.lineWidth = 1.4; c.strokeRect(15, y + hh / 2 - 5, 10, 10);
        if (r.tick) { c.fillStyle = HOT; c.fillRect(17.5, y + hh / 2 - 2.5, 5, 5); }
      }
      this.text(c, r.text, r.tick === undefined ? 15 : 33, y + hh / 2, px, col, 'left', room);
    }
  }

  rect(what = 'glass') {
    const q = (what === 'glass' ? this.scr : this.key[what])?.current, [bx, by, bw, bh] = this.box;
    if (!q) return { left: bx, top: by, width: bw, height: bh };
    const d = q.dev, P = this.panel;
    d.group.updateWorldMatrix(true, false);
    P.eye.updateMatrixWorld();
    let x0 = 9, x1 = -9, y0 = 9, y1 = -9;
    for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) {
      _rectV.set(q.x + q.w * i, -(q.y + q.h * j), q.z ?? 11).applyMatrix4(d.group.matrixWorld).project(P.eye);
      if (_rectV.x < x0) x0 = _rectV.x;
      if (_rectV.x > x1) x1 = _rectV.x;
      if (_rectV.y < y0) y0 = _rectV.y;
      if (_rectV.y > y1) y1 = _rectV.y;
    }
    return { left: bx + (x0 + 1) / 2 * bw, top: by + (1 - y1) / 2 * bh, width: (x1 - x0) / 2 * bw, height: (y1 - y0) / 2 * bh };
  }
}
