// Lobby title UI + Rock-solid Pause & Focus state machine + PBR 3d-ui@0.6.0 Pause Console
// with Co-op Ping (P), Share Seed to Trana, Audio Mix Sliders (Master/Weapons/Ambience/Reverb),
// Compact/iPad Performance Mode indicator + toggle, Nightmare OFF default & >=48px touch targets.
import { hud } from './blood-hud.js';
import { PauseBinding } from './focus-guard.js';
import { h, Row, Col, MachinedKey, SafetyRocker, Encoder, Slider, Jewel, Text, FONT } from '3d-ui/components';
import { detectTier, tierProfile } from '3d-ui/tier';
import { Instrument, Readout } from './instruments.js';
import { createCrispInstrumentSurface, drawCrispText, installCrispHudStyles, CRISP_FONT } from './crisp-ui-overlay.js';

const suits = ['#50baff', '#ff933f', '#64e3bb', '#d29cff', '#ff7186', '#ffdb62'];
const clamp = (v, a = 0, b = 1) => (Number.isFinite(v) ? (v < a ? a : v > b ? b : v) : a);

export function suit(name) {
  let n = 0;
  for (const c of name.toLowerCase()) n = (n * 31 + c.codePointAt(0)) >>> 0;
  return suits[n % suits.length];
}

// The existing main loop forwards pause, blur and lock events. Bind the
// complementary focus/visibility events here without registering a second Esc.
export class PauseController extends PauseBinding {
  constructor({ guardMs = 250, document: doc = globalThis.document, window: win = globalThis.window,
    backdrop = doc?.querySelector?.('#pause-backdrop'), ...opts } = {}) {
    super({ guardMs, backdrop, ...opts });
    const restore = () => this.restoreFocus(performance.now());
    const visible = () => { if (!doc.hidden) this.restoreVisibility(performance.now()); };
    // main.js forwards mouseup without the MouseEvent. Preserve the button
    // state from capture so right-button release cannot clear a held primary.
    const mouse = e => (!e.pointerType || e.pointerType === 'mouse') && e.isPrimary !== false && !e.sourceCapabilities?.firesTouchEvents;
    const buttons = event => { if (mouse(event)) this.primaryDown = !!(event.buttons & 1); };
    const release = event => { if (!mouse(event)) return; buttons(event); this.onMouseUp(event); };
    const cancel = event => { if (mouse(event)) this.primaryDown = false; };
    win?.addEventListener?.('pointerdown', buttons, true);
    win?.addEventListener?.('pointercancel', cancel, true);
    win?.addEventListener?.('mousedown', buttons, true);
    win?.addEventListener?.('mouseup', buttons, true);
    win?.addEventListener?.('pointerup', release, true);
    win?.addEventListener?.('focus', restore);
    doc?.addEventListener?.('visibilitychange', visible);
    const menu = doc?.querySelector?.('#menu');
    let consoleVisible = false;
    const observer = backdrop && globalThis.MutationObserver && new MutationObserver(() => {
      // syncPauseUI(false) may run after a hidden-tab resume was refused.
      if (!this.isPaused() || !menu) { consoleVisible = false; return; }
      if (menu.hidden) {
        if (consoleVisible) menu.classList.add('pbr-active');
        menu.hidden = false;
      } else consoleVisible = menu.classList?.contains('pbr-active');
    });
    const attributes = { attributes: true, attributeFilter: ['hidden'] };
    observer?.observe(backdrop, attributes);
    if (menu) observer?.observe(menu, attributes);
    this.dispose = () => {
      observer?.disconnect();
      win?.removeEventListener?.('pointerdown', buttons, true);
      win?.removeEventListener?.('pointercancel', cancel, true);
      win?.removeEventListener?.('mousedown', buttons, true);
      win?.removeEventListener?.('mouseup', buttons, true);
      win?.removeEventListener?.('pointerup', release, true);
      win?.removeEventListener?.('focus', restore);
      doc?.removeEventListener?.('visibilitychange', visible);
    };
  }
  // A release outside the window may never arrive. The pause FSM keeps
  // its release and resume guards, but the old physical button is unknown.
  onBlur(opts) {
    this.primaryDown = false;
    return super.onBlur(opts);
  }
  onVisibilityHidden(opts) {
    this.primaryDown = false;
    return super.onVisibilityHidden(opts);
  }
  onMouseUp(event) {
    if (!this.primaryDown) super.onMouseUp(event);
  }
  arm(now) {
    const deadline = super.arm(now);
    // Both pad and auto-fire go through the local weapon's cooldown. Only
    // the game's own controller may project its guard to those weapons.
    const game = globalThis.__dd;
    if (game?.pause === this) for (const player of game.locals) this.guardWeapon(player, now);
    return deadline;
  }
  guardWeapon(player, now) {
    player.cd = hud.bh_weapon_cooldown(player.cd, now, this.focusGuardUntil, this.state, this.primaryDown);
  }
}

const GRAPHICS = ['Auto', 'Crisp Pixel', 'High', '2019 iPad Lite'];
const TAILS = ['Natural', 'Cathedral', 'Dry'];

// Centered PBR 3d-ui@0.7.0 hardware Pause Console rendered on the native-DPR crisp overlay.
const P_INK = '#ecfdff', P_DIM = '#94cbd6', P_HOT = '#ffae5c', P_BAD = '#ff6352', P_SAFE = '#64f2be', P_CYAN = '#84ecff';
const MIX_CHANNELS = ['master', 'weapons', 'ambience', 'reverb'];
const MIX_LABELS = { master: 'MASTER', weapons: 'WEAPONS', ambience: 'AMBIENCE', reverb: 'REVERB' };
const MIX_COLORS = { master: 'or', weapons: 'red', ambience: 'cyan', reverb: 'amber' };

export class PauseConsole {
  // act: { resume, nightmare, sound, compact, sens, full, report, leave, giveup,
  //        onDropPing, onShareTrana, onMixChange }
  constructor(ren, snd, act = {}, weak = false, compact = false) {
    this.weak = Boolean(weak);
    this.compact = Boolean(compact);
    this.snd = snd || null;
    this.act = act || {};
    this.s = { nightmare: false, sound: true, compact: this.compact, sens: 1, code: '', tier: this.compact ? 'compact' : 'standard' };
    this.key = '';
    this.w = 960;
    this.h = 640;
    this.lastTree = null;
    this._backdropObserver = null;
    this.graphicsQuality = ({ '#lite': GRAPHICS[3], '#full': GRAPHICS[2] })[globalThis.location?.hash] ?? GRAPHICS[0];
    this.initialQuality = this.graphicsQuality;
    this.reverbTail = 'Natural';
    this.mix = {
      master: 1,
      weapons: 1,
      ambience: 1,
      reverb: 1,
      ...(snd?.getMix?.() || {}),
    };
    this.ui = ren
      ? createCrispInstrumentSurface(ren, snd, weak, {
        compact: this.compact,
        direct: true,
        crispText: true,
        down: .85,
        up: .55,
        slotId: 'pause-console',
      })
      : null;
    this.panel = this.ui?.panel || null;
    installCrispHudStyles();
    this._watchPauseBackdrop();
  }
  _watchPauseBackdrop() {
    if (!this.ui || typeof document === 'undefined' || typeof MutationObserver !== 'function') return;
    const backdrop = document.querySelector?.('#pause-backdrop');
    if (!backdrop) return;
    try {
      this._backdropObserver = new MutationObserver(() => {
        if (backdrop.hidden) this.ui?.setVisible?.(false);
      });
      this._backdropObserver.observe(backdrop, { attributes: true, attributeFilter: ['hidden'] });
    } catch {}
  }
  size(w, height) {
    if (w === this.w && height === this.h) return;
    this.w = w;
    this.h = height;
    this.ui?.resize(w, height);
    this.key = '';
  }
  hide() {
    this.ui?.setVisible?.(false);
  }
  drop() {
    try { this._backdropObserver?.disconnect(); } catch {}
    this._backdropObserver = null;
    this.ui?.setVisible?.(false);
    this.ui?.dispose();
    this.panel = null;
  }
  getCrispStats() {
    return this.ui?.getOverlayStats?.() || null;
  }
  getMix() {
    return { ...this.mix };
  }
  setGraphicsQuality(value) {
    if (!GRAPHICS.includes(value)) return;
    this.graphicsQuality = value;
    if (this.act.onGraphicsQuality) this.act.onGraphicsQuality(value);
    else {
      const canvas = globalThis.document?.querySelector?.('#c');
      if (canvas) canvas.style.imageRendering = value === 'Crisp Pixel' ? 'pixelated' : '';
    }
    this.show(this.s);
  }
  // World rendering tiers are fixed at boot. Never reload while browsing
  // choices. An explicit key applies the new tier; Resume stays available.
  applyGraphics() {
    location.hash = this.graphicsQuality === GRAPHICS[3] ? 'lite' : this.graphicsQuality === GRAPHICS[2] ? 'full' : '';
    location.reload();
  }
  setReverbTail(value) {
    if (!TAILS.includes(value)) return;
    this.reverbTail = value;
    this.snd?.space?.(value === 'Cathedral' ? 90 : null, 0);
    this.snd?.setMix?.({ reverb: value === 'Dry' ? 0 : this.mix.reverb });
    this.act.onReverbTail?.(value);
    this.show(this.s);
  }
  setMixChannel(channel, value) {
    if (!MIX_CHANNELS.includes(channel)) return this.getMix();
    const v = Number(clamp(Number(value), 0, 1).toFixed(2));
    this.mix[channel] = v;
    this.snd?.setMix?.({ [channel]: channel === 'reverb' && this.reverbTail === 'Dry' ? 0 : v });
    const mixCb = this.act.onMixChange || this.act.mix;
    if (typeof mixCb === 'function') mixCb(this.getMix(), channel, v);
    this.key = '';
    if (this.s) this.show(this.s);
    return this.getMix();
  }
  triggerDropPing(kind = 'move') {
    const payload = { kind, source: 'pause-console', code: this.s?.code || '', seed: this.s?.seed ?? null };
    const cb = this.act.onDropPing || this.act.dropPing || this.act.ping;
    if (typeof cb === 'function') return cb(payload);
    if (typeof this.snd?.ping === 'function') return this.snd.ping(null, kind);
    return payload;
  }
  triggerShareTrana() {
    const payload = {
      source: 'pause-console',
      code: this.s?.code || '',
      seed: this.s?.seed ?? null,
      nightmare: Boolean(this.s?.nightmare),
      compact: Boolean(this.s?.compact ?? this.compact),
      tier: this.s?.tier || (this.compact ? 'compact' : detectTier()),
    };
    const cb = this.act.onShareTrana || this.act.shareTrana;
    if (typeof cb === 'function') return cb(payload);
    return payload;
  }
  getPerformanceInfo(s = this.s) {
    const lite = Boolean(s?.compact ?? this.compact);
    const tierName = lite ? 'compact' : (s?.tier || detectTier());
    const profile = tierProfile(tierName);
    return {
      compact: lite,
      tier: profile.name,
      maxDpr: profile.maxDpr,
      shadows: profile.shadows,
      touchSlop: profile.touchSlop,
      label: lite ? 'IPAD / COMPACT' : `${profile.name.toUpperCase()} FULL PBR`,
    };
  }
  // s: { nightmare, sound, compact, sens, code, seed, tier, locked, reason, mix }
  show(s = {}) {
    const merged = {
      nightmare: false, // Strict Nightmare OFF default (Dream Safe mode)
      sound: !this.snd?.muted,
      compact: this.compact,
      sens: 1,
      code: '',
      seed: null,
      tier: this.compact ? 'compact' : 'standard',
      ...(s || {}),
    };
    merged.nightmare = Boolean(merged.nightmare);
    this.s = merged;
    if (merged.mix && typeof merged.mix === 'object') {
      for (const ch of MIX_CHANNELS) {
        if (merged.mix[ch] !== undefined) this.mix[ch] = clamp(Number(merged.mix[ch]), 0, 1);
      }
    }
    const sensNorm = clamp(((merged.sens ?? 1) - 0.3) / 2.2, 0, 1);
    const k = JSON.stringify([
      this.graphicsQuality, this.reverbTail, merged.nightmare,
      !!merged.sound,
      !!merged.compact,
      Math.round(sensNorm * 22),
      Math.round(this.mix.master * 20),
      Math.round(this.mix.weapons * 20),
      Math.round(this.mix.ambience * 20),
      Math.round(this.mix.reverb * 20),
      merged.code || '',
      merged.tier || '',
      this.w,
      this.h,
    ]);
    if (k !== this.key) {
      this.key = k;
      this.lastTree = this.tree(sensNorm);
      this.ui?.update(this.lastTree);
    }
    return this.lastTree;
  }
  tree(sensNorm) {
    const s = this.s || { nightmare: false, sound: true, compact: this.compact, sens: 1 };
    const a = this.act;
    const nm = Boolean(s.nightmare);
    const sndOn = Boolean(s.sound);
    const lite = Boolean(s.compact);
    const k = hud.bh_pause_scale(this.w, this.h);
    const apply = !a.onGraphicsQuality && this.graphicsQuality !== GRAPHICS[1] && this.graphicsQuality !== this.initialQuality &&
      (this.graphicsQuality === GRAPHICS[2] || this.graphicsQuality === GRAPHICS[3] || this.initialQuality !== GRAPHICS[0]);

    return h(Instrument, {
      key: 'pause-console', skin: 'orbital', lean: false, still: true,
      turn: [0, 0, 0], deep: 52, scale: k,
      at: (w, H, x, y) => [(w - x) / 2, (H - y) / 2],
    },
    h(Col, { gap: 10, align: 'center' },
      // Row 1: Telemetry Header OLED + Primary RESUME MachinedKey (>=48px)
      h(Row, { gap: 14, align: 'center' },
        h(Readout, {
          key: 'hdr', w: 368, h: 98, r: 8, crisp: true, halo: true,
          supersample: this.compact ? 2 : 3,
          draw: (c, w, H) => this.drawHeader(c, w, H),
        }),
        h(MachinedKey, {
          key: 'resume', name: 'RESUME', sub: 'ESC', w: 156, h: 98, tall: 20, size: 17,
          primary: true, crisp: true, halo: true, onPress: () => a.resume?.(),
        })),
      // Row 2: Nightmare OFF Default Toggle, Audio Power Rocker, Compact/iPad Perf Mode Toggle + Indicator, Aim Encoder
      h(Row, { gap: 14, align: 'center' },
        h(Col, { gap: 4, align: 'center' },
          h(Row, { gap: 5, align: 'center' },
            h(SafetyRocker, {
              key: 'nm', w: 50, h: 74, value: nm,
              accent: nm ? [1, .2, .08] : [.18, .75, .58],
              onChange: () => a.nightmare?.(),
            }),
            h(Jewel, { key: 'nmLed', r: 8, col: nm ? [1, .2, .08] : [.22, .9, .62], value: 1 })),
          h(Text, { text: nm ? 'NIGHTMARE' : 'DREAM SAFE', w: 108, size: 11, col: nm ? P_BAD : P_SAFE, align: 'center', crisp: true, halo: true })),
        h(Col, { gap: 4, align: 'center' },
          h(SafetyRocker, { key: 'aud', w: 50, h: 74, value: sndOn, onChange: () => a.sound?.() }),
          h(Text, { text: sndOn ? 'AUDIO ON' : 'AUDIO OFF', w: 96, size: 11, col: sndOn ? P_HOT : P_DIM, align: 'center', crisp: true, halo: true })),
        h(Col, { gap: 4, align: 'center' },
          h(Row, { gap: 5, align: 'center' },
            h(SafetyRocker, {
              key: 'gfx', w: 50, h: 74, value: lite,
              accent: lite ? [.22, .85, .96] : [.85, .56, .18],
              onChange: () => a.compact?.(),
            }),
            h(Jewel, { key: 'gfxLed', r: 8, col: lite ? [.22, .9, .95] : [1, .64, .2], value: 1 })),
          h(Text, { text: lite ? 'IPAD COMPACT' : 'FULL PBR', w: 114, size: 11, col: lite ? P_CYAN : P_INK, align: 'center', crisp: true, halo: true })),
        h(Col, { gap: 2, align: 'center' },
          h(Encoder, {
            key: 'sens', r: 22, steps: 23, value: sensNorm, grip: 'fluted',
            onChange: v => a.sens?.(+(0.3 + v * 2.2).toFixed(1)),
          }),
          h(Text, { text: `AIM ${(s.sens ?? 1).toFixed(1)}×`, w: 86, size: 11, col: P_INK, align: 'center', crisp: true, halo: true }))),
      // Row 3: 4 Real 3d-ui PBR Audio Mix Sliders (Master / Weapons / Ambience / Reverb)
      h(Row, { gap: 10, align: 'center' },
        ...MIX_CHANNELS.map(ch => h(Col, { key: `mix_col_${ch}`, gap: 2, align: 'center' },
          h(Slider, {
            key: `mix_${ch}`, w: 96, value: this.mix[ch], col: MIX_COLORS[ch],
            onChange: v => this.setMixChannel(ch, v),
          }),
          h(Text, {
            text: `${MIX_LABELS[ch]} ${Math.round(this.mix[ch] * 100)}%`,
            w: 124, size: 10.5, col: this.mix[ch] > 0.02 ? P_INK : P_DIM, align: 'center', crisp: true, halo: true,
          })))),
      h(Row, { gap: 14, align: 'center' },
        h(MachinedKey, {
          key: 'graphicsQuality', name: 'Graphics Quality', sub: this.graphicsQuality,
          w: apply ? 142 : 262, h: 52, size: 12, crisp: true, halo: true,
          onPress: () => this.setGraphicsQuality(GRAPHICS[hud.bh_next_option(GRAPHICS.indexOf(this.graphicsQuality), GRAPHICS.length)]),
        }),
        ...(apply ? [h(MachinedKey, { key: 'applyGraphics', name: 'APPLY', sub: 'RELOAD',
          w: 106, h: 52, size: 12, onPress: () => this.applyGraphics() })] : []),
        h(MachinedKey, {
          key: 'reverbTail', name: 'Reverb Tail', sub: this.reverbTail,
          w: 262, h: 52, size: 12, crisp: true, halo: true,
          onPress: () => this.setReverbTail(TAILS[hud.bh_next_option(TAILS.indexOf(this.reverbTail), TAILS.length)]),
        })),
      // Row 4: Co-op & Mesh Quick Actions (>= 48 px tall MachinedKeys)
      h(Row, { gap: 14, align: 'center' },
        h(MachinedKey, {
          key: 'ping', name: 'DROP CO-OP PING', sub: 'P', w: 262, h: 50, size: 11.5,
          onPress: () => this.triggerDropPing('move'),
        }),
        h(MachinedKey, {
          key: 'trana', name: 'SHARE SEED TO TRANA', sub: 'SEED', w: 262, h: 50, size: 11.5,
          onPress: () => this.triggerShareTrana(),
        })),
      // Row 5: System Controls (>= 48 px tall MachinedKeys for phones/iPads)
      h(Row, { gap: 10, align: 'center' },
        h(MachinedKey, { key: 'full', name: 'FULLSCRN', w: 126, h: 48, size: 12, crisp: true, halo: true, onPress: () => a.full?.() }),
        h(MachinedKey, { key: 'rep', name: 'REPORT', sub: 'CTRL+B', w: 126, h: 48, size: 12, crisp: true, halo: true, onPress: () => a.report?.() }),
        h(MachinedKey, { key: 'giveup', name: 'GIVE UP', w: 126, h: 48, size: 12, crisp: true, halo: true, onPress: () => a.giveup?.() }),
        h(MachinedKey, { key: 'leave', name: 'LOBBY', w: 126, h: 48, size: 12, col: 'red', crisp: true, halo: true, onPress: () => a.leave?.() }))));
  }
  drawHeader(c, w, H) {
    const s = this.s || {};
    const perf = this.getPerformanceInfo(s);
    const scale = this.compact ? 2 : 3;
    const say = (t, x, y, px, col, al = 'left', maxWidth = w - 20) => {
      drawCrispText(c, t, x, y, {
        size: px,
        weight: 700,
        font: CRISP_FONT,
        color: col,
        align: al,
        baseline: 'middle',
        maxWidth,
        minSize: Math.min(px, 9),
        scale,
        snap: true,
        halo: true,
      });
    };
    c.fillStyle = '#0e202a'; c.fillRect(0, 0, w, 26);
    c.fillStyle = P_HOT; c.fillRect(10, 10, 6, 6);
    say('PAUSED · WEAPONS SAFED', 22, 13, 12, P_INK, 'left', w - 120);
    say(s.code ? 'ROOM ' + s.code : 'LOCAL', w - 10, 13, 12, P_HOT, 'right', 110);
    say(s.nightmare ? 'NIGHTMARE MODE · MONSTERS ON' : 'DREAM MODE · NO MONSTERS', 12, 43, 14, s.nightmare ? P_BAD : P_SAFE);
    say(`PERF: ${perf.label} · DPR<=${perf.maxDpr} · ${perf.compact ? '<=6HZ' : '<=15HZ'}`, 12, 65, 11, perf.compact ? P_CYAN : P_DIM);
    say(
      `MIX M:${Math.round(this.mix.master * 100)} W:${Math.round(this.mix.weapons * 100)} A:${Math.round(this.mix.ambience * 100)} R:${Math.round(this.mix.reverb * 100)} · RESUME SAFE`,
      12, 85, 10.5, P_INK
    );
  }
  render(now) {
    if (!this.ui) return;
    if (typeof this.ui.renderOverlay === 'function') this.ui.renderOverlay(now);
    else this.ui.render(now / 1000);
  }
  move(x, y) { if (!this.panel) return false; this.panel.move(x, y); return !!this.panel.hot; }
  down(x, y, b) { if (!this.panel) return false; this.panel.move(x, y); return this.panel.down(x, y, b); }
  up() {
    const res = this.panel ? this.panel.up() : false;
    if (typeof document !== 'undefined' && document.querySelector?.('#pause-backdrop')?.hidden) {
      this.ui?.setVisible?.(false);
    }
    return res;
  }
  wheel(x, y, dy) { return this.panel ? this.panel.wheel(x, y, dy) : false; }
}

export class Menu {
  constructor(root, opts = {}) {
    this.scr = 'title';
    this.page = 0;
    this.key = '';
    this.root = root;
    this.handlers = {
      onShareTrana: opts?.onShareTrana || null,
      onCompactToggle: opts?.onCompactToggle || null,
      onDropPing: opts?.onDropPing || null,
    };
    this.q = k => root.querySelector(k);
    this.marks = [0, 1, 2, 3].map(() => this.q('#marks').appendChild(document.createElement('i')));
    this.tags = [];
    installCrispHudStyles();
    this.multiplayer = multiplayer(root, this.handlers);
  }
  setHandlers(partial = {}) {
    if (!partial || typeof partial !== 'object') return;
    if (partial.onShareTrana !== undefined) this.handlers.onShareTrana = partial.onShareTrana;
    if (partial.onCompactToggle !== undefined) this.handlers.onCompactToggle = partial.onCompactToggle;
    if (partial.onDropPing !== undefined) this.handlers.onDropPing = partial.onDropPing;
  }
  // d: {max, best, people:[{n,l,on,me}], ready, sound, nightmare, seed?, compact?}
  draw(d) {
    const k = JSON.stringify([d, this.scr, this.page]);
    if (k === this.key) return;
    this.key = k;
    this.multiplayer(d);
    const open = this.page < d.max;
    this.root.className = (this.root.classList.contains('decked') ? 'decked ' : '') + 's-' + this.scr + (d.ready ? '' : ' wait') + (open ? '' : ' shut');
    this.q('#go').textContent = !d.ready ? 'Loading dungeon…' : this.scr === 'title' ? (d.max > 1 ? 'Choose level' : 'Play') : 'Enter level ' + (this.page + 1);
    this.marks.forEach((m, i) => m.className = (i === this.page ? 'on ' : '') + (i < d.max ? '' : 'no'));
    this.q('#snd').textContent = d.sound ? 'sound off' : 'sound on';
    const nm = this.q('#titleNightmare');
    if (nm) {
      const on = Boolean(d.nightmare); // Default OFF (Dream mode · no monsters)
      nm.setAttribute('aria-pressed', String(on));
      nm.dataset.on = on ? '1' : '0';
      nm.textContent = on ? 'Nightmare mode · On (monsters active)' : 'Nightmare mode · Off (Dream mode · no monsters)';
    }
  }
  // names under the figures: [{n, x, y, a}] in 0..1 of the screen
  names(list) {
    while (this.tags.length < list.length) {
      const e = document.createElement('span');
      this.q('#names').append(e);
      this.tags.push(e);
    }
    this.tags.forEach((e, i) => {
      const t = list[i];
      e.hidden = !t;
      if (!t) return;
      if (e.textContent !== t.n) e.textContent = t.n;
      e.style.transform = `translate(${(t.x * innerWidth).toFixed(1)}px,${(t.y * innerHeight).toFixed(1)}px) translateX(-50%)`;
      e.style.opacity = t.a.toFixed(2);
    });
  }
}

// Both the rendered JOIN key and the plain HTML menu open #others. Keep the
// existing QR, URL and controller name inputs so the game still owns them,
// plus >=48px phone/iPad touch ergonomics, Share Seed to Trana & Compact Mode toggle.
function multiplayer(root, handlers = {}) {
  const panel = root.querySelector('#others');
  const code = location.pathname.match(/\/(\d{6})\/$/)?.[1];
  const pretty = code ? code.slice(0, 3) + ' ' + code.slice(3) : '';
  const open = document.createElement('button');
  open.id = 'multiplayer';
  open.textContent = 'Multiplayer' + (code ? ' · ' + pretty : '');
  open.setAttribute('aria-controls', 'others');
  open.setAttribute('aria-haspopup', 'dialog');
  open.setAttribute('aria-expanded', 'false');
  root.append(open);
  const css = document.createElement('style');
  css.textContent = `
    #title #multiplayer,#title #others button {
      font:600 16px/1.3 Optima,Candara,"Segoe UI",sans-serif;
      border:1px solid #cae4dc88;border-radius:6px;min-height:48px;min-width:48px;
      padding:10px 14px;color:#f2fcf9;background:#0a1819f2;cursor:pointer;
      text-rendering:geometricPrecision;-webkit-font-smoothing:antialiased;
      text-shadow:1px 1px 0 #000
    }
    #title #multiplayer{position:absolute;top:calc(12px + env(safe-area-inset-top));
      right:calc(12px + env(safe-area-inset-right));z-index:2;font-variant-numeric:tabular-nums}
    #title #multiplayer:hover,#title #others button:hover{background:#204238}
    #title #multiplayer:focus-visible,#title #others :focus-visible{outline:2px solid #ffc874;outline-offset:3px}
    #title #others{display:flex;align-items:flex-start;justify-content:center;touch-action:pan-y;
      padding:max(18px,env(safe-area-inset-top)) 14px max(18px,env(safe-area-inset-bottom));text-align:center}
    #party{width:min(100%,420px);margin:auto;display:grid;gap:14px;min-width:0}
    #party h2{color:#f3f5ef;font-size:1.55em;font-weight:400}
    #party>div,#party section{display:grid;gap:12px}
    #party .modes{grid-template-columns:1fr 1fr;gap:8px}
    #party .host-actions{display:grid;grid-template-columns:1fr 1fr;gap:8px}
    #title #others button[aria-pressed=true]{color:#ffcb80;border-color:#ffc874;background:#352b1e}
    #party .qr{width:min(42vw,30vh,180px);min-width:120px;justify-self:center;margin:0}
    #title #party .url{font-size:16px;overflow-wrap:anywhere;line-height:1.3}
    #title #party .url.digits{font-size:clamp(34px,6vh,60px);font-variant-numeric:tabular-nums;letter-spacing:.07em;color:#ffcb80}
    #party p,#party #how{font-size:15px;line-height:1.4;color:#c7d7d2}
    #title #others .pn{width:100%;min-height:48px;padding:10px 6px;font-size:16px;border:1px solid #cae4dc66;border-radius:5px;background:#0a1819ec}
    #party .pads{display:grid;gap:8px;grid-template-columns:repeat(2,minmax(0,1fr))}
    #title #others #done{background:#efc384;color:#14231f;border-color:#efc384}
    #title #others #done:hover{background:#ffd8a4}
    #party a{color:inherit;text-underline-offset:4px;padding:10px;min-height:48px;display:inline-flex;align-items:center;justify-content:center;font-size:15px}
    @media(max-width:380px){#title #multiplayer{font-size:14px;padding:8px 10px}#party .host-actions{grid-template-columns:1fr}}
  `;
  document.head.append(css);
  const box = document.createElement('div');
  box.id = 'party';
  box.innerHTML = `
    <h2 id="partyTitle">Multiplayer</h2>
    <div class="modes" role="group" aria-label="How to play together">
      <button id="invite" aria-controls="remotePlayers">Invite players</button>
      <button id="local" aria-controls="localPlayers">Split screen</button>
    </div>
    <section id="remotePlayers" aria-labelledby="invite"></section>
    <section id="localPlayers" aria-labelledby="local">
      <p>Connect up to four controllers. Give each player a name, then press ✕ or A on each controller to join.</p>
      <div class="pads"></div>
      <p>Choose a level with ↑ or ↓. Press ✕ or A again to play. Switch Pro and Joy-Con are supported.</p>
    </section>
    <div class="host-actions">
      <button id="shareTrana" type="button">Share Seed to Trana</button>
      <button id="compactModeToggle" type="button" aria-pressed="false">Perf: Auto</button>
    </div>
    <p id="online" role="status"></p>
    <button id="done">Done</button>
  `;
  const q = s => box.querySelector(s);
  const remote = q('#remotePlayers'), local = q('#localPlayers');
  const shareBtn = q('#shareTrana'), compactBtn = q('#compactModeToggle');
  const qr = panel.querySelector('.qr'), url = panel.querySelector('.url'), how = panel.querySelector('#how');
  if (code) url.classList.add('digits');
  remote.append(qr, url, how);
  if (code) {
    const copy = document.createElement('button');
    copy.textContent = 'Copy invite link';
    copy.onclick = async () => {
      try {
        await navigator.clipboard.writeText(new URL('./', location.href).href);
        copy.textContent = 'Link copied';
      } catch {
        copy.textContent = 'Share code ' + pretty + ' instead';
      }
      setTimeout(() => { copy.textContent = 'Copy invite link'; }, 3000);
    };
    remote.append(copy);
    const other = document.createElement('a');
    other.href = '../';
    other.textContent = 'Join a different game';
    box.append(other);
  }
  panel.querySelectorAll('.pn').forEach((input, i) => {
    input.placeholder = 'Player ' + (i + 1);
    input.setAttribute('aria-label', 'Controller ' + (i + 1) + ' name');
    q('.pads').append(input);
  });
  panel.replaceChildren(box);
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'true');
  panel.setAttribute('aria-labelledby', 'partyTitle');

  let lastDrawState = {};
  const isCompactNow = () => {
    if (lastDrawState.compact !== undefined) return Boolean(lastDrawState.compact);
    return detectTier() === 'compact';
  };
  const syncCompactBtn = () => {
    const on = isCompactNow();
    compactBtn.setAttribute('aria-pressed', String(on));
    compactBtn.textContent = on ? 'Perf: iPad Compact' : 'Perf: Full PBR';
  };
  syncCompactBtn();

  shareBtn.onclick = async () => {
    const payload = {
      source: 'host-menu',
      code: pretty || code || '',
      seed: lastDrawState.seed ?? null,
      nightmare: Boolean(lastDrawState.nightmare),
      compact: isCompactNow(),
    };
    if (typeof handlers.onShareTrana === 'function') {
      handlers.onShareTrana(payload);
      shareBtn.textContent = 'Shared to Trana';
      setTimeout(() => { shareBtn.textContent = 'Share Seed to Trana'; }, 2500);
      return;
    }
    try {
      const shareText = `ce://trana · The Dungeon ${payload.code ? 'Room ' + payload.code : 'Seed ' + (payload.seed ?? 'local')}`;
      await navigator.clipboard?.writeText(shareText);
      shareBtn.textContent = 'Trana seed copied';
    } catch {
      shareBtn.textContent = 'Trana share ready';
    }
    setTimeout(() => { shareBtn.textContent = 'Share Seed to Trana'; }, 2500);
  };

  compactBtn.onclick = () => {
    const nextCompact = !isCompactNow();
    if (typeof handlers.onCompactToggle === 'function') {
      handlers.onCompactToggle(nextCompact);
      lastDrawState.compact = nextCompact;
      syncCompactBtn();
    } else if (typeof location !== 'undefined') {
      location.hash = nextCompact ? 'lite' : 'full';
      location.reload();
    }
  };

  function choose(split) {
    local.hidden = !split;
    remote.hidden = split;
    q('#local').setAttribute('aria-pressed', String(split));
    q('#invite').setAttribute('aria-pressed', String(!split));
  }
  function show(split) {
    choose(split);
    syncCompactBtn();
    panel.hidden = false;
  }
  function close() { panel.hidden = true; }
  q('#local').onclick = () => choose(true);
  q('#invite').onclick = () => choose(false);
  q('#done').onclick = close;
  open.onclick = e => { e.stopPropagation(); show(false); };
  open.onpointerdown = e => e.stopPropagation();
  open.onkeydown = e => { if (['Enter', 'Space'].includes(e.code)) e.stopPropagation(); };
  panel.onclick = e => { e.stopPropagation(); if (e.target === panel) close(); };
  panel.addEventListener('touchend', e => e.stopPropagation());
  panel.onkeydown = e => {
    if (e.ctrlKey || e.metaKey) return;
    e.stopPropagation();
    if (e.key === 'Escape') close();
    if (e.key === 'Tab') {
      const first = q('#invite'), last = q('a') || q('#done');
      if (e.shiftKey && e.target === first) { e.preventDefault(); last.focus(); }
      if (!e.shiftKey && e.target === last) { e.preventDefault(); first.focus(); }
    }
  };
  choose(false);
  new MutationObserver(() => {
    open.setAttribute('aria-expanded', String(!panel.hidden));
    if (panel.hidden) {
      choose(false);
      if (!root.hidden) open.focus({ preventScroll: true });
    } else {
      (local.hidden ? q('#invite') : q('#local')).focus({ preventScroll: true });
      panel.scrollTop = 0;
    }
  }).observe(panel, { attributes: true, attributeFilter: ['hidden'] });
  let started = false, previousPads = 0;
  return d => {
    lastDrawState = d || {};
    syncCompactBtn();
    if (!d.ready) return;
    if (!started) {
      started = true;
      if (code) {
        how.textContent = 'Scan the QR code or enter these six digits on another screen.';
        try {
          const setup = sessionStorage.getItem('dd.setup');
          if (setup === 'host:' + code || setup === 'split:' + code) {
            sessionStorage.removeItem('dd.setup');
            show(setup === 'split:' + code);
          }
        } catch {}
      } else how.textContent = 'Scan the QR code or open this address on another screen.';
    }
    const people = d.people.filter(p => p.on);
    const roster = root.querySelector('#roster');
    roster.textContent = '';
    for (const p of people) {
      const row = document.createElement('span'), avatar = document.createElement('i');
      avatar.style.color = suit(p.n);
      row.append(avatar, p.n + (p.me ? ' (you)' : ''));
      roster.append(row);
    }
    const pads = d.pads ?? 0;
    if (pads > previousPads && !panel.hidden) close();
    previousPads = pads;
    const names = people.map(p => p.n).join(', ');
    q('#online').textContent = names ? 'In this game · ' + names : '';
  };
}
