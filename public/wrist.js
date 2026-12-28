// In-game PBR wrist instrument console built from 3d-ui@0.6.0 hardware components:
// brushed-metal rescue case, recessed OLED readout (with mag/reserve + reloading state),
// glowing warning jewel, antenna, and tactile machined push keys (USE, WEAP, LAMP, MENU).
import * as T from './three.module.js';
import { h, Row, Col, MachinedKey, Grille, Jewel, Antenna, FONT } from '3d-ui/components';
import { instrumentSurface, Instrument, Readout } from './instruments.js';
export { surround } from './instruments.js';

const INK = '#d7eff1', DIM = '#7baaba', LOW = '#244254', HOT = '#ffa454', BAD = '#ff5a48', CYAN = '#78e6ff';
const SW = 292, SH = 219, LOWH = 104;
const DW = 442, DH = 264, DL = 148, TOP = 84, SIDE = 30;
const ref = () => ({ toJSON: () => 0 });
const ease = t => t < 0 ? 0 : t > 1 ? 1 : t * t * (3 - 2 * t);
const _rectV = new T.Vector3();

export class Wrist {
  constructor(snd, ren, weak, compact = false, act = null) {
    this.weak = weak;
    this.compact = compact;
    this.act = act || {};
    this.snd = snd;
    this.ren = ren;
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
    for (const k of ['use', 'up', 'down', 'weap', 'lamp', 'menu']) this.key[k] = ref();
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
    this._renderOpts = { rect: [0, 0, 1, 1], clip: [0, 0, 1, 1] };
    if (!ren) return;
    this.ui = instrumentSurface(ren, snd, weak, { down: .9, up: .6, compact });
    this.panel = this.ui.panel;
  }
  drop(parent) {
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
      key: id, ref: this.key[id], icon, name, w: 76, h: 30, tall: 11, size: 10.5, onPress,
    });
    const t = h(Instrument, {
      key: 'wrist', skin: 'rescue', still: true, lean: false, deep: 46, fit: false, scale: k,
      pad: [18, 18, 18, 20], row: true, align: 'start', gap: 14,
      turn: flat ? [0, 0, 0] : this.compact ? [10, 14, 1] : [16, 22, 2],
      from: [0, 0], at: (W, H_, x, y) => [(W - x) / 2, H_ - y - SIDE * k * .8],
    },
    h(Antenna, { h: 92, x: 0, dx: 30, dy: 2, z: -14, lean: 3 }),
    h(Readout, { key: 'scr', ref: this.scr, w: SW, h: flat ? SH : LOWH, r: 9, floor: '#051015', draw: (c, w_, H_) => this.draw(c, w_, H_) }),
    h(Col, { gap: 7, align: 'center' },
      h(Row, { gap: 8, align: 'center' },
        h(Jewel, { key: 'lamp', ref: this.lamp, r: 9.5, col: [1, .38, .05], value: 0 }),
        h(Grille, { w: 38, h: 24 })),
      flat && small('up', 'up', '', () => this.act.up?.()),
      flat && small('down', 'down', '', () => this.act.down?.()),
      !flat && h(Row, { gap: 6 },
        h(MachinedKey, { key: 'weap', ref: this.key.weap, name: 'GUN', w: 35, h: 28, tall: 10, size: 9, onPress: () => this.act.weap?.() }),
        h(MachinedKey, { key: 'lampKey', ref: this.key.lamp, name: 'LIT', w: 35, h: 28, tall: 10, size: 9, onPress: () => this.act.lamp?.() })),
      h(MachinedKey, { key: 'use', ref: this.key.use, name: 'USE', w: 76, h: flat ? 56 : 52, tall: 16, size: 14, primary: true, onPress: () => this.act.use?.() }),
      flat && small('menu', 'menu', 'PAUSE', () => this.act.menu?.())));
    this.ui.update(t);
    this.lit = undefined;
    this.mood = '';
    this.mv = NaN;
    this.scrKey = '';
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
  update(dt, now, s) {
    const j = this.job;
    this.s = s;
    if (j) {
      j.t += dt;
      if (!j.off) this.hold(j.key, true);
      if (!j.hit && j.t > .11) {
        j.hit = true;
        this.snd.sfx('key', j.short ? .5 : .9);
        try { j.then?.(); } catch (e) { console.warn(e); }
      }
      if (!j.off && j.t > .21) {
        j.off = true;
        this.hold(j.key, false);
        if (!j.short) this.snd.sfx('keyup', .6);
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
      if (Math.floor(this.typed) !== a && a % 2 === 0) this.snd.sfx('tick', .22);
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
    const news = s.gold + '|' + s.ammo + '|' + (s.reloading ? 1 : 0);
    if (news !== this.news) { this.news = news; this.quiet = 0; }
    if (full || line || s.boss || s.reloading || this.said.length || s.hint || s.look || s.wait > 0 || j) this.quiet = 0;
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
    const x0 = 2 + Math.cos(s.bob) * 5 * sway + this.lag * 16 * sway;
    const y0 = H - hh + SIDE * k * .15 + Math.abs(Math.sin(s.bob)) * 6 * sway + (s.dip || 0) * 34 * sway + press * 3 * sway;
    const x1 = (W - w) / 2, y1 = (H - hh) / 2 - TOP * k * .35;
    const bx = this.box;
    bx[0] = r[0] + x0 * (1 - e) + x1 * e;
    bx[1] = r[1] + y0 * (1 - e) + y1 * e + (1 - this.on * (e + (1 - e) * this.out)) * hh * 1.1;
    bx[2] = w;
    bx[3] = hh;

    if (now >= this.next && this.on > .02 && this.out > .01 && this.scr.current) {
      this.next = now + (full || s.reloading || this.typed < line.length ? 45 : 100);
      let sk;
      if (full) {
        const rows = s.menu || s.shop;
        sk = 'L|' + (this.flat ? 1 : 0) + '|' + rows.length + '|';
        for (let i = 0; i < rows.length; i++) {
          const q = rows[i];
          sk += q.text + '|' + (q.on ? 1 : 0) + (q.off ? 1 : 0) + (q.red ? 1 : 0) + '|' + (q.right || '') + '|' + (q.bar !== undefined ? q.bar.toFixed(3) : '') + '|' + (q.tick !== undefined ? (q.tick ? 'T' : 'F') : '') + ';';
        }
      } else {
        const last = this.said.length ? this.said[this.said.length - 1] : null;
        const small = last ? last.text : (s.hint || '');
        const scol = last ? last.col : '';
        const bkey = s.boss ? s.boss.name + ':' + Math.ceil(s.boss.hp * 26) : '';
        const wkey = s.wait > 0 ? Math.round(Math.min(1, s.wait) * 1000) : 0;
        const rPulse = s.reloading ? (now % 420 < 210 ? 1 : 0) : 0;
        const rProg = s.reloadProgress > 0 ? Math.round(s.reloadProgress * 20) : 0;
        sk = `W|${this.flat ? 1 : 0}|${Math.round(s.p[1])}|${s.gold}|${s.ammo}|${s.warning || ''}|${rPulse}|${rProg}|${small}|${scol}|${bkey}|${Math.floor(this.typed)}|${this.line}|${s.sealed ? 1 : 0}|${now % 900 < 540 ? 1 : 0}|${wkey}`;
      }
      if (sk !== this.scrKey) {
        this.scrKey = sk;
        this.now = now;
        this.scr.current.paint();
      }
    }
    const lamp = this.lamp.current;
    if (lamp?.set) {
      const v = s.sealed ? 1 : s.reloading ? +(Math.sin(now / 110) > 0) : s.prompt ? +(Math.sin(now / 170) > -.3) : 0;
      if (v !== this.lit) {
        this.lit = v;
        lamp.set(v);
        this.panel.wake(4);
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
    if (!this.panel || !this.s || !this.on || this.on <= .01 || (this.out < .01 && this.up < .02) || !this.k) return;
    const [x, y, w, height] = this.box, [left, top, width, h] = this.s.view;
    this.light();
    const o = this._renderOpts;
    o.rect[0] = x; o.rect[1] = innerHeight - y - height; o.rect[2] = w; o.rect[3] = height;
    o.clip[0] = left; o.clip[1] = innerHeight - top - h; o.clip[2] = width; o.clip[3] = h;
    this.ui.render(now / 1000, o);
  }
  text(c, t, x, y, px, col, al = 'left', room = 1e3) {
    c.font = `700 ${px}px ${FONT}`;
    const w = c.measureText(t).width;
    if (w > room) c.font = `700 ${px * room / w}px ${FONT}`;
    c.textAlign = al;
    c.textBaseline = 'middle';
    c.fillStyle = col;
    c.fillText(t, x, y);
    return Math.min(w, room);
  }
  draw(c, W, H) {
    const s = this.s, now = this.now || 0;
    if (!s) return;
    if (s.menu || s.shop) return this.list(c, s.menu || s.shop, W, H);
    c.fillStyle = '#162832'; c.fillRect(0, 0, W, 22);
    this.text(c, `${Math.round(s.p[1]) < 0 ? '-' : ''}${Math.abs(Math.round(s.p[1]))} M`, 9, 11, 13, INK);
    this.text(c, `${s.gold} G`, W - 9, 11, 13, HOT, 'right', W * .26 - 8);
    if (s.reloading) {
      const pulse = now % 420 < 210;
      this.text(c, 'RELOADING', W / 2, 11, 12.5, pulse ? CYAN : HOT, 'center', W * .44);
      if (s.reloadProgress > 0) {
        c.fillStyle = LOW; c.fillRect(W * .26, 20, W * .48, 2.5);
        c.fillStyle = CYAN; c.fillRect(W * .26, 20, W * .48 * Math.min(1, s.reloadProgress), 2.5);
      }
    } else if (s.ammo) {
      const col = s.warning === 'empty' ? BAD : s.warning === 'low' ? HOT : INK;
      this.text(c, s.ammo, W / 2, 11, 13, col, 'center', W * .46);
    }
    const last = this.said.at(-1), small = last ? last.text : s.hint || '';
    this.wrap(c, small, 10, 36, 11.5, last ? last.col : INK, W - 20, 2);
    if (s.boss) {
      c.fillStyle = '#051015'; c.fillRect(0, 23, W, H - 23);
      this.text(c, s.boss.name, W / 2, 39, 12.5, BAD, 'center', W - 16);
      const n = 26, on = Math.ceil(s.boss.hp * n);
      for (let i = 0; i < n; i++) {
        c.fillStyle = i < on ? BAD : '#3a1512';
        c.fillRect(11 + i * (W - 22) / n, 51, (W - 22) / n - 2, 13);
      }
    }
    const line = this.line.slice(0, Math.floor(this.typed)).toUpperCase(), col = s.sealed ? BAD : HOT, y = H - 18;
    this.text(c, '>', 10, y, 19, DIM);
    const w = line ? this.text(c, line, 27, y, 19, col, 'left', W - 52) : 0;
    if (now % 900 < 540) { c.fillStyle = line ? col : DIM; c.fillRect(30 + w, y - 8, 9, 16); }
    if (s.wait > 0) {
      c.fillStyle = LOW; c.fillRect(10, H - 6, W - 20, 3);
      c.fillStyle = HOT; c.fillRect(10, H - 6, (W - 20) * Math.min(1, s.wait), 3);
    }
  }
  wrap(c, t, x, y, px, col, room, most) {
    if (!t) return;
    c.font = `700 ${px}px ${FONT}`;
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
