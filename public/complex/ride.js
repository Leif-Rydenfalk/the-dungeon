// Riding a slide: along its line, held in its trough by weight and by the bend. And the long way between two rooms, which grows while one rides.
import * as T from 'three';
export const R = .62, G = 6.2, RUB = .045, DRAG = .011, SEAT = .5;
const Y = new T.Vector3(0, 1, 0), clamp = (v, a, b) => Math.max(a, Math.min(b, v));
/** a line of points, with its length and the way its trough leans at every one of them */
export class Line {
  constructor(p, open = [true, true]) { this.p = []; this.s = []; this.f = []; this.open = open; for (const q of p) this.add(q); this.close(); }
  add(q) { const n = this.p.length, l = n ? this.p[n-1].distanceTo(q) : 0; if (n && l < .02) return; this.p.push(q); this.s.push(n ? this.s[n-1]+l : 0); }
  /** works out the leaning, from the point `from` on */
  close(from = 0) { const p = this.p, n = p.length; for (let i = Math.max(0, from); i < n; i++) { const a = p[Math.max(0, i-1)], c = p[Math.min(n-1, i+1)], d = c.clone().sub(a), l2 = d.lengthSq(); d.normalize(); const side = d.clone().cross(Y).normalize(), up = side.clone().cross(d), bend = a.clone().add(c).addScaledVector(p[i], -2).multiplyScalar(4/Math.max(l2, .01)); const e = i && i < n-1 ? clamp(-4.4*bend.dot(side), -.75, .75) : 0, co = Math.cos(e), si = Math.sin(e); this.f[i] = { d, side: side.clone().multiplyScalar(co).addScaledVector(up, si), up: up.clone().multiplyScalar(co).addScaledVector(side, -si), bend }; } }
  get long() { return this.s[this.s.length-1]; }
  at(s) { const a = this.s; let lo = 0, hi = a.length-1; while (hi-lo > 1) { const m = lo+hi >> 1; if (a[m] <= s) lo = m; else hi = m; } const t = clamp((s-a[lo])/Math.max(a[hi]-a[lo], 1e-6), 0, 1), A = this.f[lo], B = this.f[hi], mix = k => A[k].clone().lerp(B[k], t); return { o: this.p[lo].clone().lerp(this.p[hi], t), d: mix('d').normalize(), side: mix('side').normalize(), up: mix('up').normalize(), bend: mix('bend') }; }
  /** the nearest place on it */
  near(q) { let best = null; for (let i = 0; i < this.p.length-1; i++) { const a = this.p[i], b = this.p[i+1], l = b.clone().sub(a), t = clamp(q.clone().sub(a).dot(l)/Math.max(l.lengthSq(), 1e-9), 0, 1), o = a.clone().addScaledVector(l, t), d = o.distanceToSquared(q); if (!best || d < best.d) best = { d, s: this.s[i]+(this.s[i+1]-this.s[i])*t, o, i }; } return best; }
  moved(m) { for (const q of this.p) q.applyMatrix4(m); this.close(); }
}
/** the slides that a room says it has */
export function slides(h) { return h.facts.filter(f => f[0].startsWith('slide ')).map(f => { const p = f[1].split(';').filter(Boolean).map(t => { const [x, y, z] = t.split(',').map(Number); return new T.Vector3(x, z, -y); }); const down = /^slide down (\d+)/.exec(f[0]); return { down: down ? +down[1] : 0, into: f[0] === 'slide in', line: new Line(p, [!0, !down]) }; }); }
/** whether somebody standing or falling at p has got into it: near its bottom, inside its sides, before its end */
export function caught(list, p, v) { const q = new T.Vector3(...p); for (const s of list) { const n = s.line.near(q); if (n.s < .35 || n.s > s.line.long-(s.down ? .1 : 3)) continue; const f = s.line.at(n.s), r = q.clone().sub(f.o), a = r.dot(f.side), b = r.dot(f.up); const wide = n.s < 1.7 ? .8 : .5; if (Math.abs(a) > wide || b < -.25 || b > .62) continue; if (n.s < 1.2 && v[0]*f.d.x+v[2]*f.d.z < .3) continue; return { slide: s, s: n.s, a: clamp(a/R, -.9, .9) }; } return null; }
export class Ride {
  constructor(slide, s, a, v) { this.slide = slide; this.line = slide.line; this.s = s; const f = this.line.at(s); this.v = Math.max(.9, v[0]*f.d.x+v[1]*f.d.y+v[2]*f.d.z); this.a = Math.asin(a); this.w = 0; this.t = 0; }
  /** one moment. `lean` is where the rider shifts to, -1 to 1 */
  step(dt, lean = 0, hold = false) { const n = Math.max(1, Math.ceil(dt/.008)), h = dt/n; for (let i = 0; i < n; i++) { const f = this.line.at(this.s), v2 = this.v*this.v; const pull = new T.Vector3(0, -G, 0).addScaledVector(f.bend, -v2); // weight, and what the bend adds
      const c = Math.cos(this.a), q = Math.sin(this.a), press = Math.max(0, pull.dot(f.side)*q-pull.dot(f.up)*c); let acc = -G*f.d.y-RUB*press-DRAG*v2-(hold ? 1.6 : 0); const left = this.line.long-this.s; if (!this.slide.down && left < 6 && this.v > 2.6) acc -= (v2-6.8)/(2*Math.max(left, 1)); // water at the end takes the speed
      if (this.v < 1.1) acc = Math.max(acc, .9); this.v = clamp(this.v+acc*h, .5, 24); this.w += ((pull.dot(f.side)*c+pull.dot(f.up)*q)/SEAT-this.w*1.5+lean*5)*h; this.a += this.w*h; const top = 2.3; if (Math.abs(this.a) > top) { this.a = Math.sign(this.a)*top; this.w *= -.2; } this.s = Math.min(this.s+this.v*h, this.line.long); } this.t += dt; return this.s >= this.line.long-1e-3; }
  /** where the seat is, where the eye is, and which way is up for it */
  pose() { const f = this.line.at(this.s), c = Math.cos(this.a), q = Math.sin(this.a), in_ = f.up.clone().multiplyScalar(c).addScaledVector(f.side, -q), seat = f.o.clone().addScaledVector(f.up, R).addScaledVector(in_, -R+.05); return { seat, eye: seat.clone().addScaledVector(in_, .56), up: in_, d: f.d }; }
}
const hash = n => { n = Math.imul(n ^ n >>> 15, 0x2c1b3c6d); n = Math.imul(n ^ n >>> 12, 0x297a2d39); return ((n ^ n >>> 15) >>> 0)/4294967296; };
/** the way between two rooms. It grows ahead of the rider for as long as the next room is not there, bends and drops by its number, and always goes down */
export class Way {
  constructor(line, seed, atleast) { this.seed = seed; this.least = atleast; this.line = new Line(line.p.map(v => v.clone())); this.line.p.splice(0, 0); this.group = new T.Group(); this.parts = []; const e = line.f[line.f.length-1].d; this.h = Math.atan2(e.x, e.z); this.k = -e.y/Math.hypot(e.x, e.z); this.go = 0; this.done = false; this.drawn = this.line.p.length-1; this.look = Math.floor(hash(seed)*5); this.q = [0,1,2,3].map(i => hash(seed+i*77+5)); }
  /** what the way does at a distance along it: how sharply it turns, how steeply it falls */
  law(s) { const [a, b, c, d] = this.q, on = clamp(s/14, 0, 1); return [on*(.055*Math.sin(s*(.021+.02*a)+b*6)+.05*Math.sin(s*(.052+.03*b)+c*6)), .267+on*(.05*Math.sin(s*.03+d*6)+.42*Math.pow(Math.max(0, Math.sin(s*(.013+.008*c)+a*6)), 12))]; }
  grow(m) { const L = this.line, n0 = L.p.length, st = .5; for (let g = 0; g < m; g += st) { const [t, k] = this.law(this.go), left = this.stop ? clamp((this.stop-this.go)/14, 0, 1) : 1; this.h += t*left*st; this.k += (((this.last ?? .267)+(k-(this.last ?? .267))*left)-this.k)*(left < 1 ? .14 : .08); const c = 1/Math.hypot(1, this.k), p = L.p[L.p.length-1]; L.add(new T.Vector3(p.x+Math.sin(this.h)*c*st, p.y-this.k*c*st, p.z+Math.cos(this.h)*c*st)); this.go += st; if (this.stop && this.go >= this.stop) { this.done = true; break; } } L.close(n0-2); this.draw(n0-1); }
  draw(a) { const L = this.line, b = L.p.length-1, N = 28, n = b-a+1, P = new Float32Array(n*(N+1)*3), U = new Float32Array(n*(N+1)*2), I = []; for (let i = 0; i < n; i++) { const f = L.f[a+i], o = L.p[a+i]; for (let k = 0; k <= N; k++) { const e = -Math.PI/2+(k/N)*Math.PI*2, j = i*(N+1)+k, x = R*Math.cos(e), y = R*Math.sin(e)+R; P[j*3] = o.x+f.side.x*x+f.up.x*y; P[j*3+1] = o.y+f.side.y*x+f.up.y*y; P[j*3+2] = o.z+f.side.z*x+f.up.z*y; U[j*2] = L.s[a+i]; U[j*2+1] = k/N; if (i < n-1 && k < N) I.push(j, j+1, j+N+1, j+1, j+N+2, j+N+1); } }
    const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(P, 3)); g.setAttribute('uv', new T.BufferAttribute(U, 2)); g.setIndex(I); const m = new T.Mesh(g, skin()); m.frustumCulled = false; m.userData = { a: L.s[a], b: L.s[b] }; m.onBeforeRender = () => { m.material.uniforms.uLook.value = this.look; m.material.uniformsNeedUpdate = true; }; this.group.add(m); }
  /** called every moment of the ride */
  /** `steep`: how steeply the next room's own tube begins, once that room stands */
  tend(s, steep) { if (steep !== undefined) this.last = steep; if (steep !== undefined && !this.stop && s > this.least-90) this.stop = this.go+30+Math.max(0, this.least-this.go); if (!this.done && this.line.long-s < 90) this.grow(40); for (const m of [...this.group.children]) if (m.userData.b < s-60) { m.geometry.dispose(); this.group.remove(m); } }
  moved(m) { this.line.moved(m); for (const q of this.group.children) q.geometry.applyMatrix4(m); }
}
let one = null; export const time = v => { if (one) one.uniforms.uT.value = v; };
/** the inside of the tube: wet shell with light in it, five ways */
function skin() { return one ||= new T.ShaderMaterial({ side: T.DoubleSide, uniforms: { uLook: { value: 0 }, uT: { value: 0 } }, vertexShader: 'varying vec2 vU; varying vec3 vP; void main() { vU = uv; vP = (modelMatrix*vec4(position, 1.)).xyz; gl_Position = projectionMatrix*viewMatrix*vec4(vP, 1.); }', fragmentShader: `varying vec2 vU; varying vec3 vP; uniform float uLook, uT;
  float h2(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1)))*43758.5453); }
  float n2(vec2 p) { vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f); return mix(mix(h2(i), h2(i+vec2(1, 0)), f.x), mix(h2(i+vec2(0, 1)), h2(i+vec2(1, 1)), f.x), f.y); }
  float ring(float s, float gap, float w) { float d = abs(fract(s/gap)-.5)*gap; return smoothstep(w, w*.4, gap*.5-d); }
  float near(float s, float gap, float r) { float d = gap*.5-abs(fract(s/gap)-.5)*gap; return exp(-d*d/(r*r)); }
  void main() { float s = vU.x, a = vU.y, low = min(a, 1.-a)*2., b = a < .5 ? a : a-1., far = distance(vP, cameraPosition); vec3 c, lit; float w = low*3.;
    // each look gives the colour of the shell and the light that falls along it
    if (uLook < .5) { vec3 k = mix(vec3(1., .22, .03), vec3(.9, .03, .16), .5+.5*sin(s*.03)); lit = k*near(s, 7., 1.1)*.42; c = k*.006+lit+vec3(1., .7, .42)*ring(s, 7., .05)*3.4; }
    else if (uLook < 1.5) { float q = fract(s*.11+a*2.); vec3 k = mix(vec3(.62, .66, .7), vec3(.01, .1, .42), smoothstep(.48, .5, q)*smoothstep(1., .98, q)); lit = vec3(.8, .92, 1.)*near(s, 9., 1.5)*.4; c = k*(.018+lit)+vec3(.75, .9, 1.)*ring(s, 9., .05)*3.4; }
    else if (uLook < 2.5) { c = vec3(0.); for (int l = 0; l < 2; l++) { vec2 z = l < 1 ? vec2(9., 44.) : vec2(3.1, 17.), g = vec2(s*z.x, a*z.y), i = floor(g); float r = h2(i+float(l)*31.); vec2 o = (fract(g)-.5-(vec2(h2(i+3.), h2(i+7.))-.5)*.6)*vec2(44./9.*.29, 1.); float st = smoothstep(l < 1 ? .1 : .06, .0, length(o))*step(.8, r)*(.45+.55*sin(uT*2.+r*90.)); c += mix(vec3(.35, .55, 1.), vec3(1., .6, .35), h2(i+11.))*st*2.6; } lit = vec3(.16, .03, .5)*(near(s, 23., 3.2)*.35+.1*n2(vec2(s*.35, b*5.+9.))); c += vec3(.001, .0015, .007)+lit*.55; }
    else if (uLook < 3.5) { float t = .5+.5*sin(s*.05); vec3 k = mix(vec3(0., .34, .3), vec3(.05, .42, .06), t); float day = smoothstep(.4, 1., low)*(.35+.65*n2(vec2(s*.5, b*7.+3.))*n2(vec2(s*.21, b*3.))*1.8); lit = k*day*.62; c = k*.012+lit; }
    else { float e = smoothstep(.010, .004, abs(low-.62)); vec3 k = mix(vec3(.3, .04, 1.), vec3(1., .04, .32), .5+.5*sin(s*.021)); lit = k*exp(-abs(low-.62)*11.)*.2; c = vec3(.006, .005, .009)+lit+k*e*4.; }
    // moulded pieces, bolted together; a film of dirt where they meet
    float j = near(s, 4.2, .16), seam = ring(s, 4.2, .022), bolt = smoothstep(.02, .012, length(vec2(abs(fract(s/4.2+.5)-.5)*4.2-.11, (fract(a*12.)-.5)*.32))); c *= (1.-.5*j)*(1.-.85*seam)*(.86+.28*n2(vec2(s*1.7, b*21.+5.))); c = mix(c, vec3(.02)+lit*1.6, bolt*.8);
    // gel coat: what lies ahead shines along the walls
    vec3 n = normalize(cross(dFdx(vP), dFdy(vP))); float gr = pow(1.-abs(dot(n, normalize(vP-cameraPosition))), 4.); c += lit*gr*1.2;
    // water runs down the bottom, and shines in what light there is
    float wet = smoothstep(.36, .06, low), rip = n2(vec2(s*2.6-uT*9., b*46.+30.))*n2(vec2(s*.8-uT*5., b*19.+44.)); rip = smoothstep(.22, .7, rip); c = mix(c, c*vec3(.6, .85, .95)+(vec3(.03, .045, .055)+lit*1.5+c*.6)*rip, wet);
    c *= exp(-far*.014); gl_FragColor = vec4(c, 1.); #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`.replace('; #include <tone', ';\n#include <tone') }); }
/** the turn and shift that lays the end of one line on the beginning of another; both go down as steeply */
export function join(from, to) { const a = from.f[from.f.length-2].d, b = to.f[1].d, t = Math.atan2(b.x, b.z)-Math.atan2(a.x, a.z), P = from.p[from.p.length-1], Q = to.p[0]; return new T.Matrix4().makeTranslation(Q.x, Q.y, Q.z).multiply(new T.Matrix4().makeRotationY(t)).multiply(new T.Matrix4().makeTranslation(-P.x, -P.y, -P.z)); }
