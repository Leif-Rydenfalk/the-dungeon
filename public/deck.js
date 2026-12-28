// The console on the start/level screen: a solid PBR instrument with a lit screen,
// machined keys, and tactile safety rockers (Audio + Dream/Nightmare mode) built with 3d-ui@0.6.0.
// The page's own fields and buttons stay accessible for keyboards, fingers and screen readers.
import { h, Row, Col, MachinedKey, SafetyRocker, Jewel, Text, Grille, FONT } from '3d-ui/components';
import { instrumentSurface, Instrument, Readout } from './instruments.js';

const INK = '#ddf6f7', DIM = '#80bbc6', HOT = '#ff9d49', BAD = '#ff5a48', SAFE = '#5ee8b5';
const W = 568, TALL = 248;

export class Deck {
  // act: { press, move(-1 or 1), name, sound, nightmare, join, back }
  constructor(ren, snd, act, weak, compact = false) {
    this.weak = weak;
    this.compact = compact;
    this.act = act;
    this.s = null;
    this.key = '';
    this.took = false;
    this.old = '';
    this.blink = true;
    this.ui = instrumentSurface(ren, snd, weak, { compact });
    this.panel = this.ui.panel;
  }
  size(w, height) {
    if (w === this.w && height === this.h) return;
    this.w = w;
    this.h = height;
    this.ui.resize(w, height);
    this.key = '';
  }
  drop() { this.ui.dispose(); }
  // s: { scr, page, max, best, name, typing, ready, sound, nightmare, code, here: [names] }
  show(s) {
    this.s = s;
    const k = JSON.stringify([s.scr, s.page, s.max, s.ready, s.sound, !!s.nightmare, s.code, this.w, this.h]);
    if (k !== this.key) {
      this.key = k;
      this.ui.update(this.tree());
    }
  }
  tree() {
    const s = this.s, a = this.act;
    const want = Math.min(1.05, (this.w - 28) / W, this.h * .48 / TALL);
    const k = want / Math.min(1, this.h / 800, this.w / 1180);
    const lv = s.scr === 'levels';
    const nm = !!s.nightmare;
    return h(Instrument, {
      key: 'deck', lean: this.compact ? false : 'spring', still: true,
      turn: this.compact ? [8, -10, 0] : [16, -20, 3], deep: 62, scale: k,
      at: (w, H, x, y) => [Math.min(26, (w - x) / 2), H - y - Math.min(58, H * .09)],
    },
    h(Row, { gap: 14, align: 'start' },
      h(Col, { gap: 12 },
        h(Readout, { key: 'scr', w: 316, h: 124, draw: (c, w, H, hit) => this.draw(c, w, H, hit) }),
        h(Row, { gap: 10 },
          lv ? h(MachinedKey, { key: 'l', name: '<', w: 54, h: 38, onPress: () => a.move(-1) })
             : h(MachinedKey, { key: 'name', name: 'NAME', w: 102, h: 38, onPress: a.name }),
          lv && h(MachinedKey, { key: 'r', name: '>', w: 54, h: 38, onPress: () => a.move(1) }),
          h(MachinedKey, { key: 'join', name: 'JOIN', w: 90, h: 38, onPress: a.join }),
          // Keep exact 88x38 BACK key geometry for scenes.mjs hardware pick test.
          lv ? h(MachinedKey, { key: 'back', name: 'BACK', w: 88, h: 38, onPress: a.back })
             : h(Grille, { w: 98, h: 36 }))),
      h(Col, { gap: 10, align: 'center' },
        h(Row, { gap: 8, align: 'center' },
          h(Col, { gap: 4, align: 'center' },
            h(SafetyRocker, { key: 'sound', w: 46, h: 70, value: s.sound, onChange: () => a.sound() }),
            h(Text, { text: s.sound ? 'AUDIO ON' : 'MUTED', w: 62, size: 9.5, col: s.sound ? HOT : DIM, align: 'center' })),
          h(Col, { gap: 4, align: 'center' },
            h(Row, { gap: 4, align: 'center' },
              h(SafetyRocker, { key: 'nightmare', w: 46, h: 70, value: nm, accent: nm ? [1, .2, .08] : [.18, .75, .58], onChange: () => a.nightmare?.() }),
              h(Jewel, { key: 'nmLed', r: 7, col: nm ? [1, .2, .08] : [.22, .9, .62], value: 1 })),
            h(Text, { text: nm ? 'NIGHTMARE' : 'DREAM', w: 72, size: 9.5, col: nm ? BAD : SAFE, align: 'center' }))),
        h(MachinedKey, { key: 'go', name: lv ? 'ENTER' : 'START', w: 136, h: 82, size: 15, primary: true, off: !s.ready, onPress: a.press }))));
  }
  draw(c, w, H, hit) {
    const s = this.s;
    const say = (t, x, y, px, col, al = 'left') => {
      c.font = `700 ${px}px ${FONT}`;
      c.textAlign = al;
      c.textBaseline = 'middle';
      c.fillStyle = col;
      c.fillText(t, x, y);
    };
    if (s.scr === 'levels') {
      say('LEVEL ' + (s.page + 1), 14, 24, 25, INK);
      for (let i = 0; i < 4; i++) {
        c.fillStyle = i === s.page ? HOT : i < s.max ? DIM : '#12382a';
        c.fillRect(w - 84 + i * 18, 15, 12, 16);
      }
      const shut = s.page >= s.max;
      say(shut ? 'nobody called ' + (s.name || 'that') + ' has been there' : s.page ? 'you have been this deep' : 'everybody begins here', 14, 52, 12, shut ? HOT : DIM);
      say(s.here.length ? 'inside: ' + s.here.join(', ').slice(0, 32) : 'nobody is down there now', 14, 70, 12, DIM);
      say(s.nightmare ? 'MODE: NIGHTMARE (MONSTERS ON)' : 'MODE: DREAM (NO MONSTERS)', 14, 86, 10.5, s.nightmare ? BAD : SAFE);
    } else {
      c.fillStyle = '#13232b'; c.fillRect(0, 0, w, 25);
      c.fillStyle = s.ready ? HOT : DIM; c.fillRect(12, 9, 6, 6);
      say(s.ready ? 'ONLINE' : 'CONNECTING', 25, 13, 11, INK);
      say(s.code ? 'LINK  ' + s.code : 'LOCAL', w - 12, 13, 11, DIM, 'right');
      c.font = '600 26px Arial, sans-serif'; c.fillStyle = INK; c.textAlign = 'left';
      c.fillText('THE DUNGEON', 12, 54);
      say(s.nightmare ? 'NIGHTMARE ON' : 'DREAM · SAFE MODE', w - 12, 54, 10, s.nightmare ? BAD : SAFE, 'right');
      c.fillStyle = '#33505b'; c.fillRect(12, 78, w - 24, 1);
      hit(0, 76, w, H - 76, () => this.act.name());
    }
    say('>', 14, 106, 18, DIM);
    const n = s.name || '', on = this.blink;
    say(n || (s.typing ? '' : 'your name'), 34, 106, 18, n ? HOT : DIM);
    if (on && (s.typing || n)) {
      c.font = `700 18px ${FONT}`;
      c.fillStyle = HOT;
      c.fillRect(38 + (n ? c.measureText(n).width : 0), 97, 10, 17);
    }
  }
  paint(now) {
    const s = this.s;
    if (!s) return;
    const blink = now % 1100 < 640;
    const k = [s.name, s.typing, !!s.nightmare, s.here.join(), blink].join('|');
    if (k === this.old) return;
    this.old = k;
    this.blink = blink;
    for (const d of this.panel.devs) for (const q of d.items) if (q.scr) q.paint();
  }
  render(ren, now, opacity = 1) {
    this.paint(now);
    this.ui.render(now / 1000, { opacity });
  }
  move(x, y) { this.panel.move(x, y); return !!this.panel.hot; }
  down(x, y, b) { this.panel.move(x, y); return this.took = this.panel.down(x, y, b); }
  up() { this.panel.up(); }
}
