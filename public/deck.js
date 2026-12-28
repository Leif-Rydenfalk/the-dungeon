// The console on the start screen: a solid thing with a lit screen and keys that go down, made with 3d-ui. It lies at the bottom left
// over the picture of the place. The page's own field and buttons stay, unseen, for keyboards, fingers and screen readers.
import { h, Row, Col, MachinedKey, SafetyRocker, Text, Grille, FONT } from '3d-ui/components';
import { instrumentSurface, Instrument, Readout } from './instruments.js';
const INK = '#ddf6f7', DIM = '#80bbc6', HOT = '#ff9d49', W = 508, TALL = 236;
export class Deck {
  // act: { press, move(-1 or 1), name, sound, join, back }
  constructor(ren, snd, act, weak) { this.weak = weak; this.act = act; this.s = null; this.key = ''; this.took = false; this.old = 0;
    this.ui = instrumentSurface(ren, snd, weak);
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
  // s: { scr, page, max, best, name, typing, ready, sound, code, here: [names] }
  show(s) { this.s = s; const k = JSON.stringify([s.scr, s.page, s.max, s.ready, s.sound, s.code, this.w, this.h]); if (k !== this.key) { this.key = k; this.ui.update(this.tree()); } }
  tree() { const s = this.s, a = this.act, want = Math.min(1.05, (this.w-28)/W, this.h*.46/TALL), k = want/Math.min(1, this.h/800, this.w/1180), lv = s.scr === 'levels';
    return h(Instrument, { key: 'deck', lean: 'spring', still: true, turn: [16, -20, 3], deep: 62, scale: k, at: (w, H, x, y) => [Math.min(26, (w-x)/2), H-y-Math.min(58, H*.09)] },
      h(Row, { gap: 16, align: 'start' },
        h(Col, { gap: 12 }, h(Readout, { key: 'scr', w: 316, h: 124, draw: (c, w, H, hit) => this.draw(c, w, H, hit) }),
          h(Row, { gap: 10 },
            lv ? h(MachinedKey, { key:'l', name:'<', w:54, h:38, onPress:()=>a.move(-1) })
               : h(MachinedKey, { key:'name', name:'NAME', w:102, h:38, onPress:a.name }),
            lv && h(MachinedKey, { key:'r', name:'>', w:54, h:38, onPress:()=>a.move(1) }),
            h(MachinedKey, { key:'join', name:'JOIN', w:90, h:38, onPress:a.join }),
            lv ? h(MachinedKey, { key:'back', name:'BACK', w:88, h:38, onPress:a.back })
               : h(Grille, { w:98, h:36 }))),
        h(Col, { gap: 12, align:'center' },
          h(Row, { gap:5, align:'center' },
            h(SafetyRocker, { key:'sound', w:48, h:74, value:s.sound, onChange:()=>a.sound() }),
            h(Col, { gap:6, align:'center' },
              h(Text, { text:'AUDIO', w:50, size:11, col:'#dbe3eb', align:'center' }),
              h(Text, { text:s.sound ? 'ON' : 'OFF', w:50, size:12, col:s.sound ? HOT : DIM, align:'center' }))),
          h(MachinedKey, { key:'go', name:lv ? 'ENTER' : 'START', w:104, h:88, size:15, primary:true, off:!s.ready, onPress:a.press })))); }
  draw(c, w, H, hit) { const s = this.s, say = (t, x, y, px, col, al = 'left') => { c.font = `700 ${px}px ${FONT}`; c.textAlign = al; c.textBaseline = 'middle'; c.fillStyle = col; c.fillText(t, x, y); };
    if (s.scr === 'levels') { say('LEVEL '+(s.page+1), 14, 28, 27, INK); for (let i = 0; i < 4; i++) { c.fillStyle = i === s.page ? HOT : i < s.max ? DIM : '#12382a'; c.fillRect(w-84+i*18, 19, 12, 18); }
      const shut = s.page >= s.max; say(shut ? 'nobody called '+(s.name || 'that')+' has been there' : s.page ? 'you have been this deep' : 'everybody begins here', 14, 60, 12.5, shut ? HOT : DIM); say(s.here.length ? 'inside: '+s.here.join(', ').slice(0, 34) : 'nobody is down there now', 14, 80, 12.5, DIM); }
    else {
      c.fillStyle = '#13232b'; c.fillRect(0,0,w,25);
      c.fillStyle = s.ready ? HOT : DIM; c.fillRect(12,9,6,6);
      say(s.ready ? 'ONLINE' : 'CONNECTING',25,13,11,INK);
      say(s.code ? 'LINK  '+s.code : 'LOCAL', w-12,13,11,DIM,'right');
      c.font='600 27px Arial, sans-serif'; c.fillStyle=INK; c.textAlign='left';
      c.fillText('THE DUNGEON',12,57);
      c.fillStyle='#33505b'; c.fillRect(12,80,w-24,1);
      hit(0,78,w,H-78,()=>this.act.name());
    }
    say('>', 14, 104, 19, DIM); const n = s.name || '', on = this.blink; say(n || (s.typing ? '' : 'your name'), 34, 104, 19, n ? HOT : DIM); if (on && (s.typing || n)) { c.font = `700 19px ${FONT}`; c.fillStyle = HOT; c.fillRect(38+(n ? c.measureText(n).width : 0), 95, 10, 18); } }
  // what stands on the screen changes more often than the keys do
  paint(now) { const s = this.s, blink = now%1100 < 640, k = [s.name, s.typing, s.here.join(), blink].join('|'); if (k === this.old) return; this.old = k; this.blink = blink; for (const d of this.panel.devs) for (const q of d.items) if (q.scr) q.paint(); }
  // over the picture that has just been drawn
  render(ren, now, opacity = 1) {
    this.paint(now);
    this.ui.render(now / 1000, { opacity });
  }
  move(x, y) { this.panel.move(x, y); return !!this.panel.hot; }
  down(x, y, b) { this.panel.move(x, y); return this.took = this.panel.down(x, y, b); }
  up() { this.panel.up(); }
}
