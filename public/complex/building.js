// Any design of Vitruvian's as a place in a game: its triangles in its own surfaces, lit by the light that was traced through it.
import * as T from 'three';
import { makeMaterials } from './vit/materials.js'; import { span } from './vit/textures.js';
const GRAIN = new Set(['timber', 'dark timber', 'oak', 'door', 'red paint']), CELL = [18, 8, 18];
export const SKY = new T.Color(.30, .42, .62);
/** reads what tools/vitruvian/pack.rs wrote */
export async function fetchDesign(url) { const b = await (await fetch(url)).arrayBuffer(), u = new Uint8Array(b), e = u.indexOf(10), h = JSON.parse(new TextDecoder().decode(u.subarray(0, e))); let at = e+1; const take = (K, n) => { const v = new K(b.slice(at, at+n*K.BYTES_PER_ELEMENT)); at += n*K.BYTES_PER_ELEMENT; return v; }; const c = h.air.n[0]*h.air.n[1]*h.air.n[2]; return { h, pos: take(Float32Array, h.verts*3), nrm: take(Int8Array, h.verts*4), lamps: take(Uint16Array, c*4), sky: take(Uint16Array, c*4), dim: at < b.byteLength ? take(Uint8Array, h.verts) : null }; }
// where a surface's pattern lies: along the wall and up it, or east and south on a floor; on wood along the longer edge. As in Vitruvian's own viewer
function lay(name, p, o, n, uv) { const [w, h] = span(name), wood = GRAIN.has(name); for (let t = o; t < o+n; t += 3) { const a = t*3, e = [p[a+3]-p[a], p[a+4]-p[a+1], p[a+5]-p[a+2]], f = [p[a+6]-p[a+3], p[a+7]-p[a+4], p[a+8]-p[a+5]]; let nx = e[1]*f[2]-e[2]*f[1], ny = e[2]*f[0]-e[0]*f[2], nz = e[0]*f[1]-e[1]*f[0]; const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l; let U, V;
  if (Math.abs(ny) > .93) { U = [1,0,0]; V = [0,0,-1]; } else { const k = Math.hypot(nx, nz); U = [nz/k, 0, -nx/k]; V = [-ny*nx/k, k, -ny*nz/k]; }
  if (wood) { const g = [p[a]-p[a+6], p[a+1]-p[a+7], p[a+2]-p[a+8]], s = [e, f, g].map(d => [Math.hypot(...d), d]).sort((x, y) => y[0]-x[0]), [L, d] = s[1]; if (L > 1e-6 && !(s[2][0] > .55 && name !== 'oak' && name !== 'door')) { U = d.map(x => x/L); V = [ny*U[2]-nz*U[1], nz*U[0]-nx*U[2], nx*U[1]-ny*U[0]]; } }
  for (let k = t; k < t+3; k++) { const x = p[k*3], y = p[k*3+1], z = p[k*3+2]; uv[k*2] = (x*U[0]+y*U[1]+z*U[2])/w; uv[k*2+1] = (x*V[0]+y*V[1]+z*V[2])/h; } } }
export class Building {
  constructor(d) { this.d = d; const { h, pos, nrm } = d; this.group = new T.Group(); this.u = { uA: { value: null }, uB: { value: null }, uLo: { value: new T.Vector3(...h.air.lo) }, uN: { value: new T.Vector3(...h.air.n) }, uStep: { value: h.air.step }, uLamp: { value: 1 }, uSky: { value: SKY.clone().multiplyScalar(.6) }, uT: { value: 0 } };
    for (const [k, v] of [['uA', d.lamps], ['uB', d.sky]]) { const t = new T.Data3DTexture(v, ...h.air.n); t.format = T.RGBAFormat; t.type = T.HalfFloatType; t.minFilter = t.magFilter = T.LinearFilter; t.unpackAlignment = 1; t.needsUpdate = true; this.u[k].value = t; }
    const M = makeMaterials(h.mats.map(m => [m.m, m.c])); this.mats = M.live; this.mats.forEach(m => this.light(m)); this.dressed = M.dress(h.mats.map((m, i) => i), () => {});
    // the same triangles again, sorted by where they are: what is out of sight is then not drawn
    const uv = new Float32Array(h.verts*2), tint = new Float32Array(h.verts*3), dim = new Uint8Array(h.verts).fill(255); const P = new Float32Array(pos.length), N = new Float32Array(pos.length); this.kind = new Uint8Array(h.verts/3); this.pos = P;
    h.mats.forEach((m, mi) => { const from = m.o/3, n = m.n/3, id = new Uint32Array(n), key = new Int32Array(n); for (let i = 0; i < n; i++) { const a = (from+i)*9; id[i] = i; const c = [0,1,2].map(k => Math.floor((pos[a+k]+pos[a+3+k]+pos[a+6+k])/3/CELL[k])+64); key[i] = c[0]+c[1]*128+c[2]*16384; } id.sort((a, b) => key[a]-key[b]);
      for (let i = 0; i < n; i++) { const s = (from+id[i])*3, t = (from+i)*3; this.kind[from+i] = mi; for (let v = 0; v < 3; v++) { if (d.dim) dim[t+v] = d.dim[s+v]; const l = Math.hypot(nrm[(s+v)*4], nrm[(s+v)*4+1], nrm[(s+v)*4+2]) || 1, q = nrm[(s+v)*4+3]/127; for (let k = 0; k < 3; k++) { P[(t+v)*3+k] = pos[(s+v)*3+k]; N[(t+v)*3+k] = nrm[(s+v)*4+k]/l; tint[(t+v)*3+k] = .86+[.14,.12,.09][k]*q; } } }
      lay(m.m, P, m.o, m.n, uv); const at = (A, k) => new T.BufferAttribute(A.subarray(m.o*k, (m.o+m.n)*k), k), A = { position: at(P, 3), normal: at(N, 3), uv: at(uv, 2), color: at(tint, 3), dim: new T.BufferAttribute(dim.subarray(m.o, m.o+m.n), 1, true) };
      for (let i = 0; i < n;) { let j = i; while (j < n && key[id[j]] === key[id[i]]) j++; const g = new T.BufferGeometry(); for (const k in A) g.setAttribute(k, A[k]); g.setDrawRange(i*3, (j-i)*3); const b = new T.Box3(), v = new T.Vector3(); for (let k = i*3; k < j*3; k++) b.expandByPoint(v.fromBufferAttribute(A.position, k)); g.boundingBox = b; g.boundingSphere = b.getBoundingSphere(new T.Sphere()); const o = new T.Mesh(g, this.mats[mi]); o.matrixAutoUpdate = false; if (/water|glass$/.test(m.m)) o.renderOrder = 2; this.group.add(o); i = j; } }); }
  /** takes a material out of the lamps of three.js and puts it into the light of the building */
  light(m) { const was = m.onBeforeCompile, glows = m.emissiveIntensity > 1 && m.emissive?.getHex(); m.onBeforeCompile = (s, r) => { was?.call(m, s, r); Object.assign(s.uniforms, this.u); s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWp; attribute float dim; varying float vDim;').replace('#include <project_vertex>', '#include <project_vertex>\nvWp = (modelMatrix*vec4(transformed, 1.)).xyz; vDim = dim;');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nprecision highp sampler3D; varying vec3 vWp; varying float vDim; uniform sampler3D uA, uB; uniform vec3 uLo, uN, uSky; uniform float uStep, uLamp;')
        .replace('#include <lights_fragment_maps>', `vec3 before = irradiance;
        #include <lights_fragment_maps>
        { vec3 nw = inverseTransformDirection(normal, viewMatrix), gw = inverseTransformDirection(nonPerturbedNormal, viewMatrix), at = ((vWp+gw*.45*uStep-uLo)/uStep+.5)/uN; vec4 a = texture(uA, at), b = texture(uB, at); float m = min(1., length(b.yzw)); vec3 d = b.yzw/max(m, 1e-4); float k = (1.-m)*.25+m*max(0., (dot(nw, d)+.12)/1.12); float shut = vDim*vDim; vec3 F = (a.rgb*uLamp+uSky*b.x)*mix(shut, 1., .06);
          irradiance = before+F*k; vec3 around = F*.25/PI; radiance *= around*1.15;
          #ifdef USE_CLEARCOAT
            clearcoatRadiance *= around*1.15;
          #endif
        }`);
      if (glows) s.fragmentShader = s.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance *= mix(.012, 1., uLamp);'); }; m.customProgramCacheKey = () => 'vit'+m.name; }
  /** how much light is in the air at a place, lamps and sky, as an eye would take it in */
  bright(x, y, z) { const { lo, n, step } = this.d.h.air, i = [x, y, z].map((v, k) => Math.max(0, Math.min(n[k]-1, Math.round((v-lo[k])/step)))), j = (i[0]+i[1]*n[0]+i[2]*n[0]*n[1])*4, f = T.DataUtils.fromHalfFloat, L = this.d.lamps, s = this.u.uSky.value; return (f(L[j])*.3+f(L[j+1])*.6+f(L[j+2])*.1)*this.u.uLamp.value+f(this.d.sky[j])*s.g; }
  /** the view points Vitruvian marked: [name, eye, yaw] */
  get views() { return this.d.h.facts.filter(f => /^-?[\d.]+ -?[\d.]+ -?[\d.]+ -?[\d.]+$/.test(f[1])).map(f => { const [x, y, z, a] = f[1].split(' ').map(Number), t = a*Math.PI/180; return [f[0], [x, z, -y], Math.atan2(-Math.sin(t), -Math.cos(t))]; }); }
}
