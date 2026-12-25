// The console on the start screen: a solid thing with a lit screen and keys that go down, made with 3d-ui. It lies at the bottom left
// over the picture of the place. The page's own field and buttons stay, unseen, for keyboards, fingers and screen readers.
import * as T from './three.module.js';
import { Panel, mount, h, Dev, Row, Col, Cap, Screen, FONT, LAY } from './3d-ui/index.js';
import { surround, dots, free } from './wrist.js';
const INK = '#7dffc0', DIM = '#3f9f78', HOT = '#ffb347', W = 508, TALL = 236;
const NOISE = { down: ['key', .8], up: ['keyup', .55], touch: ['tick', .5], dead: ['no', .5] };

export class Deck {
  // act: { press, move(-1 or 1), name, sound, join, back }
  constructor(ren, snd, act, weak) { this.weak = weak; this.act = act; this.s = null; this.key = ''; this.time = { value: 0 }; this.took = false; this.old = 0;
    this.panel = new Panel({ env: surround(ren), time: this.time, quality: weak ? .5 : .8, sound: { play: (k, v = 1) => { const q = NOISE[k]; if (q) snd.sfx(q[0], q[1]*v); } } });
    this.panel.lit.userData.u.uDim.value = .05; this.mat = new T.ShaderMaterial({ glslVersion: T.GLSL3, depthTest: false, depthWrite: false, transparent: true, blending: T.CustomBlending, blendSrc: T.OneFactor, blendDst: T.OneMinusSrcAlphaFactor, uniforms: { t: { value: null }, k: { value: 0 } },
      vertexShader: 'out vec2 v; void main(){ v=uv; gl_Position=vec4(position.xy,0.,1.); }', fragmentShader: `precision highp float; in vec2 v; out vec4 o_; uniform sampler2D t; uniform float k; void main(){ vec4 q=texture(t,v); if(q.a<.002) discard; ${LAY} o_=vec4(u,q.a)*k; }` });
    this.scene = new T.Scene(); const m = new T.Mesh(new T.PlaneGeometry(2, 2), this.mat); m.frustumCulled = false; this.scene.add(m); this.cam = new T.Camera(); }
  size(w, h_) { if (w === this.w && h_ === this.h) return; this.w = w; this.h = h_; this.panel.dpr = dots(w, h_, this.weak); this.panel.resize(w, h_); this.key = ''; }
  drop() { for (const d of [...this.panel.devs]) this.panel.drop(d); free(this.panel); this.mat.dispose(); this.scene.children[0].geometry.dispose(); }
  // s: { scr, page, max, best, name, typing, ready, sound, code, here: [names] }
  show(s) { this.s = s; const k = JSON.stringify([s.scr, s.page, s.max, s.ready, s.sound, s.code, this.w, this.h]); if (k !== this.key) { this.key = k; const t = this.tree(); this.root ? this.root.update(t) : this.root = mount(this.panel, t); } }
  tree() { const s = this.s, a = this.act, want = Math.min(1.05, (this.w-28)/W, this.h*.46/TALL), k = want/Math.min(1, this.h/800, this.w/1180), lv = s.scr === 'levels';
    return h(Dev, { key: 'deck', skin: 'warning', lean: 'spring', deep: 44, scale: k, at: (w, H, x, y) => [Math.min(26, (w-x)/2), H-y-Math.min(26, H*.03)] },
      h(Row, { gap: 16, align: 'start' },
        h(Col, { gap: 12 }, h(Screen, { key: 'scr', w: 316, h: 124, trim: [.055, .05, .045], glow: 2.6, draw: (c, w, H, hit) => this.draw(c, w, H, hit) }),
          h(Row, { gap: 8 }, h(Cap, { key: 'l', name: lv ? '<' : 'NAME', w: lv ? 40 : 74, h: 38, col: 'gun', onPress: () => lv ? a.move(-1) : a.name() }), lv && h(Cap, { key: 'r', name: '>', w: 40, h: 38, col: 'gun', onPress: () => a.move(1) }), h(Cap, { key: 's', name: s.sound ? 'MUTE' : 'SOUND', w: 74, h: 38, col: 'gun', onPress: a.sound }), h(Cap, { key: 'j', name: 'JOIN', w: 66, h: 38, col: 'gun', onPress: a.join }), lv && h(Cap, { key: 'b', name: 'BACK', w: 66, h: 38, col: 'gun', onPress: a.back }))),
        h(Cap, { key: 'go', name: lv ? 'ENTER' : 'START', w: 104, h: 174, size: 17, col: 'or', off: !s.ready, onPress: a.press }))); }
  draw(c, w, H, hit) { const s = this.s, say = (t, x, y, px, col, al = 'left') => { c.font = `700 ${px}px ${FONT}`; c.textAlign = al; c.textBaseline = 'middle'; c.fillStyle = col; c.fillText(t, x, y); };
    if (s.scr === 'levels') { say('LEVEL '+(s.page+1), 14, 28, 27, INK); for (let i = 0; i < 4; i++) { c.fillStyle = i === s.page ? HOT : i < s.max ? DIM : '#12382a'; c.fillRect(w-84+i*18, 19, 12, 18); }
      const shut = s.page >= s.max; say(shut ? 'nobody called '+(s.name || 'that')+' has been there' : s.page ? 'you have been this deep' : 'everybody begins here', 14, 60, 12.5, shut ? HOT : DIM); say(s.here.length ? 'inside: '+s.here.join(', ').slice(0, 34) : 'nobody is down there now', 14, 80, 12.5, DIM); }
    else { say('THE DUNGEON', 14, 28, 27, INK); say(s.code ? 'code '+s.code : 'a prison, and not for people', 14, 60, 12.5, DIM); hit(0, 78, w, H-78, () => this.act.name()); }
    say('>', 14, 104, 19, DIM); const n = s.name || '', on = this.blink; say(n || (s.typing ? '' : 'your name'), 34, 104, 19, n ? HOT : DIM); if (on && (s.typing || n)) { c.font = `700 19px ${FONT}`; c.fillStyle = HOT; c.fillRect(38+(n ? c.measureText(n).width : 0), 95, 10, 18); } }
  // what stands on the screen changes more often than the keys do
  paint(now) { const s = this.s, blink = now%1100 < 640, k = [s.name, s.typing, s.here.join(), blink].join('|'); if (k === this.old) return; this.old = k; this.blink = blink; for (const d of this.panel.devs) for (const q of d.items) if (q.scr) q.paint(); }
  // over the picture that has just been drawn
  render(ren, now, k = 1) { this.time.value = now/1000; this.paint(now); this.panel.render(ren); this.mat.uniforms.t.value = this.panel.picture; this.mat.uniforms.k.value = k; ren.setRenderTarget(null); ren.setScissorTest(false); ren.setViewport(0, 0, this.w, this.h); ren.render(this.scene, this.cam); }
  move(x, y) { this.panel.move(x, y); return !!this.panel.hot; }
  down(x, y, b) { this.panel.move(x, y); return this.took = this.panel.down(x, y, b); }
  up() { this.panel.up(); }
}
