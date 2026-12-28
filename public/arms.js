// What you hold: real models with real surfaces, in gloved hands. Packed by tools/arms.py; weapons by Poly Haven (CC0), hands from the WebXR input profiles (MIT).
import * as T from './three.module.js';
const NAME = ['pistol', 'rifle', 'pistol', 'grenade', 'hatchet', 'fist', 'torch'];
let kit = null;
// leather and cloth are drawn here once: grain, creases and a weave, as a height that becomes a normal map
function woven(kind) { const n = 256, c = document.createElement('canvas'); c.width = c.height = n; const x = c.getContext('2d'), I = x.createImageData(n, n), H = new Float32Array(n*n), R = (i, j, s) => { const v = Math.sin((i*127.1+j*311.7+s*74.7)%6283)*43758.5453; return v-Math.floor(v); };
  if (kind === 'glove') { const P = []; for (let i = 0; i < 24; i++) for (let j = 0; j < 24; j++) P.push([(i+R(i,j,1))/24*n, (j+R(i,j,2))/24*n]); for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const a = Math.floor(i/n*24), b = Math.floor(j/n*24); let d1 = 1e9, d2 = 1e9; for (let u = -1; u < 2; u++) for (let v = -1; v < 2; v++) { const q = P[((a+u+24)%24)*24+(b+v+24)%24]; let dx = Math.abs(q[0]-i), dy = Math.abs(q[1]-j); dx = Math.min(dx, n-dx); dy = Math.min(dy, n-dy); const d = Math.hypot(dx, dy); if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d; } H[j*n+i] = Math.min(1, (d2-d1)/4); } }
  else for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const u = i/4, v = j/4, over = (Math.floor(u)+Math.floor(v))%3 === 0; H[j*n+i] = (over ? Math.sin((u%1)*Math.PI) : Math.sin((v%1)*Math.PI))*.8+R(i, j, 3)*.2; }
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const h = (a, b) => H[((b+n)%n)*n+(a+n)%n], k = (j*n+i)*4; I.data[k] = 128+(h(i-1,j)-h(i+1,j))*70; I.data[k+1] = 128+(h(i,j-1)-h(i,j+1))*70; I.data[k+2] = 255; I.data[k+3] = 255; } x.putImageData(I, 0, 0); const t = new T.CanvasTexture(c); t.wrapS = t.wrapT = T.RepeatWrapping; t.anisotropy = 8; return t; }
async function get(f, as) { for (let n = 0;; n++) try { const r = await fetch(f); if (!r.ok) throw new Error(f+' '+r.status); return await r[as](); } catch (e) { if (n > 4) throw e; await new Promise(r => setTimeout(r, 400 << n)); } }
export async function loadArms(at = './arms/') { if (kit) return kit; const [js, buf] = await Promise.all([get(at+'arms.json', 'json'), get(at+'arms.bin', 'arrayBuffer')]);
  const L = new T.TextureLoader(), mats = {}, tex = (k, c) => new Promise(ok => L.load(`${at}${k}_${c}.webp`, t => { t.flipY = false; t.wrapS = t.wrapT = T.RepeatWrapping; t.anisotropy = 8; if (c === 'd') t.colorSpace = T.SRGBColorSpace; ok(t); }, undefined, () => ok(null)));
  await Promise.all(Object.entries(js.tex).map(async ([k, has]) => { const [d, a, n] = await Promise.all(['d', 'a', 'n'].map(c => has.includes(c) ? tex(k, c) : null)); mats[k] = new T.MeshStandardMaterial({ map: d, roughnessMap: a, metalnessMap: a, normalMap: n, roughness: 1, metalness: a ? 1 : 0 }); }));
  const lg = woven('glove'), lc = woven('sleeve'); lg.repeat.set(5, 5); lc.repeat.set(9, 9);
  mats.glove = new T.MeshStandardMaterial({ color: '#2a1c13', roughness: .52, normalMap: lg, normalScale: new T.Vector2(.9, .9) }); mats.sleeve = new T.MeshStandardMaterial({ color: '#2c332f', roughness: .95, normalMap: lc, normalScale: new T.Vector2(1.1, 1.1), side: T.DoubleSide });
  const geo = {}; for (const k in js.parts) geo[k] = js.parts[k].map(p => { const g = new T.BufferGeometry(), b = new T.InterleavedBuffer(new Float32Array(buf, p.v, p.nv*8), 8); g.setAttribute('position', new T.InterleavedBufferAttribute(b, 3, 0)); g.setAttribute('normal', new T.InterleavedBufferAttribute(b, 3, 3)); g.setAttribute('uv', new T.InterleavedBufferAttribute(b, 2, 6)); g.setIndex(new T.BufferAttribute(new Uint32Array(buf, p.i, p.ni), 1)); return { n: p.n, m: p.m, g }; });
  return kit = { geo, mats }; }
/** what the steel mirrors, for everything held and everything lying about */
export const mirror = env => { for (const m of Object.values(kit.mats)) m.envMap = env; };
/** weapon w as a group. bare: without the hands and with a light of its own, as it lies on the floor or hangs on somebody else */
export function arms(w, bare) { const o = new T.Group(), own = {}; o.userData.j = {}; for (const p of kit.geo[NAME[w]]) { if (bare && p.n === 'hand') continue; const m = new T.Mesh(p.g, bare ? own[p.m] ||= kit.mats[p.m].clone() : kit.mats[p.m]); m.frustumCulled = !!bare; if (p.n && p.n !== 'hand') o.userData.j[p.n] = m; o.add(m); }
  if (bare) { const v = new T.Vector3(.3, .3, .3), set = v.set.bind(v), copy = v.copy.bind(v), go = () => { const k = Math.max(.02, (v.x+v.y+v.z)/3*1.5); for (const m of Object.values(own)) m.envMapIntensity = k; }; v.set = (...a) => { set(...a); go(); return v; }; v.copy = q => { copy(q); go(); return v; }; o.userData.m = { uniforms: { uTint: { value: v } } }; } return o; }
/** the light where you stand, on what you hold */
export const lightArms = (sun, t, kick) => { const k = Math.max(t[0], t[1], t[2], .001), fk = Math.min(1, kick * 1.35); sun.color.setRGB(t[0]/k + (1.0 - t[0]/k)*fk, t[1]/k + (.78 - t[1]/k)*fk, t[2]/k + (.42 - t[2]/k)*fk); sun.intensity = Math.min(1.65, k*1.32)+kick*3.6; const e = Math.min(.72, k*.54)+kick*.48; for (const m of Object.values(kit.mats)) m.envMapIntensity = e; };
/** Smooth 4-phase firearm reload animation: cant & drop -> mag seat impulse -> slide/bolt rack -> return to battery */
export function animateReload(g, w, p) {
  const t = Math.max(0, Math.min(1, p));
  const ss = (a, b, x) => { const u = Math.max(0, Math.min(1, (x - a) / (b - a))); return u * u * (3 - 2 * u); };
  const in_ = ss(0.0, 0.22, t);
  const out = 1 - ss(0.80, 1.0, t);
  const hold = in_ * out;
  // Tactile magazine seat thump around t = 0.50..0.64
  const seat = t > 0.48 && t < 0.66 ? Math.sin(((t - 0.48) / 0.18) * Math.PI) : 0;
  // Crisp slide / bolt rack pullback around t = 0.66..0.86
  const rack = t > 0.66 && t < 0.88 ? Math.sin(((t - 0.66) / 0.22) * Math.PI) : 0;
  const rifle = w === 1;
  g.position.x += hold * (rifle ? 0.032 : 0.022) - seat * 0.008;
  g.position.y -= hold * (rifle ? 0.085 : 0.095) - seat * 0.026 + rack * 0.009;
  g.position.z -= hold * (rifle ? 0.030 : 0.042) + rack * 0.016;
  g.rotation.x += hold * (rifle ? -0.24 : -0.32) + seat * 0.095 - rack * 0.06;
  g.rotation.y += hold * (rifle ? 0.26 : 0.30);
  g.rotation.z += hold * (rifle ? 0.34 : 0.46) + rack * (rifle ? 0.14 : 0.08);
  const sl = g.userData?.j?.slide;
  if (sl) sl.position.z = -(rifle ? 0.086 : 0.040) * rack;
}
