import * as T from './three.module.js';
import { R } from './slide.js';
import { softBox } from './shapes.js';
export { T };
const SEA = 140;
export const NL = 4;
function noiseTex() { const h = new Float32Array(256*256); let q = 12345; for (let i = 0; i < h.length; i++) { q = (Math.imul(q, 1103515245)+12345) >>> 0; h[i] = (q >>> 8 & 65535)/65535; } const at = (x, y) => h[(y & 255)*256+(x & 255)], H = T.DataUtils.toHalfFloat;
  const mk = (n, f, mip) => { const d = new Uint16Array(n*n); for (let i = 0; i < d.length; i++) d[i] = H(f(i % n, i/n | 0)); const t = new T.DataTexture(d, n, n, T.RedFormat, T.HalfFloatType); t.wrapS = t.wrapT = T.RepeatWrapping; t.magFilter = T.LinearFilter; t.minFilter = mip ? T.LinearMipmapLinearFilter : T.LinearFilter; t.generateMipmaps = mip; t.needsUpdate = true; return t; };
  const N = 1024, k = 64/N, vn = (x, y, m, o) => { const X = Math.floor(x), Y = Math.floor(y); let a = x-X, b = y-Y; a = a*a*a*(a*(a*6-15)+10); b = b*b*b*(b*(b*6-15)+10); const g = (i, j) => at((X+i)%m+o, (Y+j)%m+o*3), p = g(0,0), q = g(0,1); return (p+(g(1,0)-p)*a)*(1-b)+(q+(g(1,1)-q)*a)*b; };
  // Seamless procedural PBR micro-detail atlas: RG = micro-normal slope, B = micro-roughness, A = micro-cavity AO
  const P = 256, Ht = new Float32Array(P*P), pd = new Uint8Array(P*P*4);
  for (let y = 0; y < P; y++) for (let x = 0; x < P; x++) {
    const u = x/P, v = y/P;
    Ht[y*P+x] = vn(u*16, v*16, 16, 5)*.46 + vn(u*32, v*32, 32, 29)*.30 + vn(u*64, v*64, 64, 61)*.16 + vn(u*128, v*128, 128, 103)*.08;
  }
  for (let y = 0; y < P; y++) for (let x = 0; x < P; x++) {
    const g = (i, j) => Ht[((j+P)&255)*P+((i+P)&255)];
    const h0 = g(x, y), dx = (g(x-1, y) - g(x+1, y)) * 2.6, dy = (g(x, y-1) - g(x, y+1)) * 2.6;
    const avg = (g(x-1, y) + g(x+1, y) + g(x, y-1) + g(x, y+1)) * .25;
    const cav = Math.max(0, Math.min(1, .86 + (h0 - avg) * 2.2 + (h0 - .5) * .28));
    const rgh = Math.max(0, Math.min(1, .5 + (vn(x/P*24, y/P*24, 24, 91) - .5) * .9 + (h0 - .5) * .35));
    const k4 = (y*P+x)*4;
    pd[k4]   = Math.max(0, Math.min(255, Math.round(128 + dx * 127)));
    pd[k4+1] = Math.max(0, Math.min(255, Math.round(128 + dy * 127)));
    pd[k4+2] = Math.max(0, Math.min(255, Math.round(rgh * 255)));
    pd[k4+3] = Math.max(0, Math.min(255, Math.round(cav * 255)));
  }
  const tPBR = new T.DataTexture(pd, P, P, T.RGBAFormat, T.UnsignedByteType);
  tPBR.wrapS = tPBR.wrapT = T.RepeatWrapping; tPBR.magFilter = T.LinearFilter; tPBR.minFilter = T.LinearMipmapLinearFilter; tPBR.generateMipmaps = true; tPBR.needsUpdate = true;
  return [mk(256, at, false), mk(N, (x, y) => { x *= k; y *= k; return vn(x,y,64,0)*.5+vn(x*2,y*2,128,17)*.27+vn(x*4,y*4,256,41)*.15+vn(x*8,y*8,512,77)*.08; }, true), tPBR]; }
const [tN, tF, tPBR] = noiseTex();
export const U = { tN: { value: tN }, tF: { value: tF }, tPBR: { value: tPBR }, uTo: { value: new T.Vector4(0,0,0,0) }, uTM: { value: new T.Matrix4() }, tSh: { value: null }, uSh: { value: 0 }, uTd: { value: new T.Vector3(0,0,1) }, uL: { value: Array.from({ length: NL }, () => new T.Vector4()) }, uLC: { value: Array.from({ length: NL }, () => new T.Vector3()) }, uDark: { value: new T.Vector3(1,1,1) }, uZ: { value: new T.Vector2(-93,-1e5) }, uFog: { value: new T.Vector3(.01,.04,.06) }, uFogD: { value: 0.012 }, uTime: { value: 0 }, uMood: { value: 0 },
  uGiSky: { value: new T.Vector3(.96,1.01,1.08) }, uGiGround: { value: new T.Vector3(.62,.68,.72) }, uGiMeta: { value: new T.Vector4(.18,9.,.28,0.) }, uGiRoom: { value: new T.Vector4(0.,12.,0.,.22) },
  tCol: { value: null }, tDep: { value: null }, uRes: { value: new T.Vector2(1,1) }, uVP: { value: new T.Vector4(0,0,1,1) }, uNF: { value: new T.Vector2(.06,900) } };
// LITE: small graphics chips draw the same rooms with fewer moving lights, ripples on fewer walls and a shorter mirror. Set before the first picture
export const LD = {}; let compactSurfaces = false;
export const setLite = (compact = false) => { LD.LITE = 1; compactSurfaces = compact; };
export const isCompact = () => compactSurfaces;
const GI_PALETTES = {
  garden:   { sky: [1.16, 1.12, 1.00], gnd: [0.72, 0.86, 0.56], open: 0.90, water: 0.25, lava: 0.00, wet: 0.34 },
  sky:      { sky: [1.12, 1.16, 1.22], gnd: [0.74, 0.80, 0.86], open: 0.96, water: 0.20, lava: 0.00, wet: 0.24 },
  pool:     { sky: [0.94, 1.06, 1.14], gnd: [0.40, 0.94, 1.02], open: 0.36, water: 0.88, lava: 0.00, wet: 0.86 },
  lava:     { sky: [0.74, 0.56, 0.48], gnd: [1.44, 0.50, 0.16], open: 0.28, water: 0.00, lava: 0.95, wet: 0.18 },
  ice:      { sky: [0.88, 1.05, 1.24], gnd: [0.64, 0.84, 0.98], open: 0.44, water: 0.42, lava: 0.00, wet: 0.68 },
  warm:     { sky: [1.10, 1.00, 0.86], gnd: [0.82, 0.66, 0.48], open: 0.24, water: 0.08, lava: 0.00, wet: 0.20 },
  concrete: { sky: [0.84, 0.92, 1.02], gnd: [0.66, 0.60, 0.54], open: 0.18, water: 0.16, lava: 0.00, wet: 0.36 },
  void:     { sky: [0.86, 0.68, 1.18], gnd: [0.62, 0.36, 0.82], open: 0.30, water: 0.12, lava: 0.08, wet: 0.40 },
};
const _clamp01 = v => v < 0 ? 0 : v > 1 ? 1 : v;
const _fin = (v, fb) => Number.isFinite(v) ? v : fb;
function giKindOf(room) {
  if (!room) return 'pool';
  const th = room.th || '', m = room.m;
  if (room.garden || th === 'inner-court' || th === 'motel-court' || th === 'suburb' || th === 'farm-hall' || th === 'hedge-maze' || th === 'playground') return 'garden';
  if (th === 'sky' || th === 'sky-lobby' || th === 'cloud' || m?.[2] === 20 || m?.[2] === 22) return 'sky';
  if (th === 'lava') return 'lava';
  if (th === 'ice') return 'ice';
  if (th === 'pool' || th === 'hotel-pool' || th === 'pool-hall' || th === 'infinity-pool' || th === 'pool-palace' || th === 'subway-flooded' || th === 'vault-lake' || th === 'slide-room') return 'pool';
  if (th === 'library' || th === 'castle' || th === 'hotel-lobby' || th === 'hotel-corridor' || th === 'mall-atrium' || th === 'school-corridor' || th === 'cafeteria' || th === 'ball-steps' || th === 'carpet-steps' || th === 'office-party') return 'warm';
  if (th === 'alien' || (th === 'arena' && (room.l || 1) >= 3)) return 'void';
  if (m && (m[0] === 2 || m[0] === 16 || m[0] === 47)) return 'pool';
  return 'concrete';
}
export function computeRoomGI(room, opts = {}, out = null) {
  const dst = out || { sky: [0, 0, 0], ground: [0, 0, 0], openness: 0.18, height: 9, waterBounce: 0.28, lavaBounce: 0, floorY: 0, ceilY: 12, depth: 0, wetness: 0.22 };
  const pal = GI_PALETTES[giKindOf(room)] || GI_PALETTES.concrete;
  const b = room?.b;
  const floorY = b ? _fin(b[2], 0) : _fin(opts.floorY, 0);
  const ceilY = b ? Math.max(floorY + 3, _fin(b[3], floorY + 9)) : Math.max(floorY + 3, _fin(opts.ceilY, floorY + 9));
  const height = Math.max(3, Math.min(80, ceilY - floorY));
  const camY = _fin(opts.camY, floorY + 1.7);
  const mood = _clamp01(_fin(opts.mood, 0));
  const waterNear = _clamp01(_fin(opts.waterNear, 0));
  const lavaNear = _clamp01(_fin(opts.lavaNear, 0));
  const depth = _clamp01(camY > 100 ? 0 : Math.max(0, -camY / 160));
  const tallOpen = _clamp01((height - 6) / 26) * 0.45;
  const openness = _clamp01(camY > 100 ? 1 : Math.max(pal.open, tallOpen));
  const waterBounce = _clamp01(Math.max(pal.water, waterNear * 0.92));
  const lavaBounce = _clamp01(Math.max(pal.lava, lavaNear));
  const wetness = _clamp01(Math.max(pal.wet, waterNear * 0.88));
  // Blend palette with live water/lava proximity, depth shift, and Dream vs Nightmare mood
  let sr = pal.sky[0], sg = pal.sky[1], sb = pal.sky[2];
  let gr = pal.gnd[0], gg = pal.gnd[1], gb = pal.gnd[2];
  if (waterNear > 0.05) {
    const wk = waterNear * 0.55;
    gr += (0.38 - gr) * wk; gg += (0.94 - gg) * wk; gb += (1.02 - gb) * wk;
  }
  if (lavaBounce > 0.05) {
    const lk = lavaBounce * 0.72;
    gr += (1.46 - gr) * lk; gg += (0.48 - gg) * lk; gb += (0.14 - gb) * lk;
    sr += (0.82 - sr) * (lk * 0.4); sg += (0.62 - sg) * (lk * 0.4); sb += (0.50 - sb) * (lk * 0.4);
  }
  // Deeper levels subtly cool overhead air while preserving floor warmth contrast
  sr *= 1 - depth * 0.10; sg *= 1 - depth * 0.04; sb *= 1 + depth * 0.08;
  // Nightmare shifts indirect sky slightly colder/deeper and tempers warm ground fill
  if (mood > 0.001) {
    sr += (sr * 0.74 - sr) * mood; sg += (sg * 0.86 - sg) * mood; sb += (sb * 1.06 - sb) * mood;
    gr += (gr * 0.82 - gr) * mood; gg += (gg * 0.88 - gg) * mood; gb += (gb * 0.98 - gb) * mood;
  }
  dst.sky[0] = sr; dst.sky[1] = sg; dst.sky[2] = sb;
  dst.ground[0] = gr; dst.ground[1] = gg; dst.ground[2] = gb;
  dst.openness = openness; dst.height = height;
  dst.waterBounce = waterBounce; dst.lavaBounce = lavaBounce;
  dst.floorY = floorY; dst.ceilY = ceilY; dst.depth = depth; dst.wetness = wetness;
  return dst;
}
export function setSpatialGI(gi, blend = 1) {
  if (!gi) return;
  const k = _clamp01(_fin(blend, 1));
  const sky = U.uGiSky.value, gnd = U.uGiGround.value, meta = U.uGiMeta.value, rm = U.uGiRoom.value;
  if (gi.sky) {
    sky.x += (_fin(gi.sky[0], sky.x) - sky.x) * k;
    sky.y += (_fin(gi.sky[1], sky.y) - sky.y) * k;
    sky.z += (_fin(gi.sky[2], sky.z) - sky.z) * k;
  }
  if (gi.ground) {
    gnd.x += (_fin(gi.ground[0], gnd.x) - gnd.x) * k;
    gnd.y += (_fin(gi.ground[1], gnd.y) - gnd.y) * k;
    gnd.z += (_fin(gi.ground[2], gnd.z) - gnd.z) * k;
  }
  meta.x += (_clamp01(_fin(gi.openness, meta.x)) - meta.x) * k;
  meta.y += (Math.max(3, _fin(gi.height, meta.y)) - meta.y) * k;
  meta.z += (_clamp01(_fin(gi.waterBounce, meta.z)) - meta.z) * k;
  meta.w += (_clamp01(_fin(gi.lavaBounce, meta.w)) - meta.w) * k;
  rm.x += (_fin(gi.floorY, rm.x) - rm.x) * k;
  rm.y += (Math.max(rm.x + 3, _fin(gi.ceilY, rm.y)) - rm.y) * k;
  rm.z += (_clamp01(_fin(gi.depth, rm.z)) - rm.z) * k;
  rm.w += (_clamp01(_fin(gi.wetness, rm.w)) - rm.w) * k;
}
const COMMON = `
#ifdef LITE
#define LN 2
#define PN 2
#define MS 4
#define MG 2.5
#define DS 7
#else
#define LN 4
#define PN 4
#define MS 7
#define MG 1.72
#define DS 14
#endif
uniform vec4 uL[${NL}],uTo; uniform vec3 uLC[${NL}],uTd; uniform float uFogD,uTime,uMood; uniform vec2 uZ; uniform vec3 uFog,uDark,uGiSky,uGiGround; uniform vec4 uGiMeta,uGiRoom; varying vec3 vW;
uniform sampler2D tN,tF,tPBR;
uint hu(uvec2 q){ uint n=q.x*1597334677u^q.y*3812015801u; n=(n^(n>>15u))*1597334677u; return n^(n>>13u); }
float h21(vec2 p){ return float(hu(uvec2(ivec2(floor(p))))&65535u)/65535.; }
float ns(vec2 p){ vec2 i=floor(p),f=p-i; f=f*f*(3.-2.*f); return texture2D(tN,(i+f+.5)/256.).r; }
float fbm(vec2 p){ return texture2D(tF,p/64.).r; }
float zone(){ return vW.y>100.?1.:vW.y>uZ.x?uDark.x:vW.y>uZ.y?uDark.y:uDark.z; }
float inHand=0.;
vec3 night(vec3 L){ if(inHand>.5) return L; float z=zone(),m=max(L.r,max(L.g,L.b)); return L*(z+(1.-z)*(.05*smoothstep(.10,.5,m)+.42*smoothstep(.55,2.2,m))); }
#ifndef FRAG
vec3 torch(vec3 n){ return vec3(0.); }
#else
// the light you carry. A lamp and a mirror behind it: hottest in the middle, falling away without an edge, never quite even; weaker with the square of the way; and what stands in it throws a shadow
uniform mat4 uTM; uniform highp sampler2D tSh;
float shut(vec3 p,vec3 n){
#ifdef LITE
return 1.;
#else
vec4 q=uTM*vec4(p+n*.035,1.); if(q.w<.05) return 1.; vec3 c=q.xyz/q.w*.5+.5; if(c.x<.004||c.y<.004||c.x>.996||c.y>.996) return 0.; float s=0.,a=fract(52.9829*fract(dot(gl_FragCoord.xy,vec2(.06711,.00584))))*6.283,r=mix(.0011,.0034,clamp(q.w*.08,0.,1.)); for(int i=0;i<5;i++){ float t=a+float(i)*2.39996; s+=step(c.z-.00022/max(q.w*.25,.35),texture2D(tSh,c.xy+vec2(cos(t),sin(t))*r*sqrt((float(i)+.5)/5.)).x); } return s*.2;
#endif
}
float lets(vec3 p){
#ifdef LITE
return 1.;
#else
vec4 q=uTM*vec4(p,1.); vec3 c=q.xyz/max(q.w,.05)*.5+.5; return step(c.z,texture2D(tSh,c.xy).x);
#endif
}
float beam(vec3 e,out float l){ l=length(e); float c=clamp(dot(e,uTd)/max(l,.01),-1.,1.); if(c<.48) return 0.; float t=acos(c); float edge=smoothstep(.48,.76,c); float core=exp(-t*t*19.)*.82; float corona=exp(-t*t*5.4)*.34; float spill=smoothstep(1.06,.08,t)*.11; return (core+corona+spill)*edge; }
vec3 torch(vec3 n){ if(uTo.w<.01) return vec3(0.); vec3 d=vW-uTo.xyz; float l,b=beam(d,l); if(b<.0004) return vec3(0.); d/=max(l,.01); float c=clamp(dot(d,uTd),0.,1.); float hot=smoothstep(.88,.992,c); vec3 tint=mix(vec3(1.,.86,.68),vec3(1.,.96,.89),hot); float f=max(0.,-dot(n,d)); return tint*uTo.w*b*(.08+.92*f)*shut(vW,n)*14.2/(.85+l*.22+l*l*.78); }
#endif
vec3 dyn(vec3 n){ vec3 c=torch(n); for(int i=0;i<LN;i++){ vec3 d=uL[i].xyz-vW; float l=length(d); float a=max(0.,1.-l/max(uL[i].w,.01)); c+=uLC[i]*a*a*(.25+.9*max(0.,dot(n,d/max(l,.01)))); } return c; }
vec3 fog(vec3 c){ float d=length(cameraPosition-vW); float fScale=vW.y>${SEA-4}.?.12:1.; float fExt=1.-exp(-d*uFogD*fScale); float hDrop=clamp((uGiRoom.y-vW.y)/max(uGiRoom.y-uGiRoom.x,3.),0.,1.); float litF=clamp(length(uFog)*12.+uGiMeta.w,0.,1.); vec3 scatter=uFog+(uGiSky*uGiMeta.x*.036*smoothstep(6.,46.,d)+uGiGround*(uGiMeta.z*.028+uGiMeta.w*.050)*hDrop*smoothstep(3.,28.,d))*litF; return mix(c,scatter*(zone()*.92+.08),fExt); }
vec3 lava(vec2 p){ float t=uTime; vec2 drift=vec2(t*.014,-t*.011); vec2 w=vec2(fbm(p*.28+drift),fbm(p*.28+5.2-drift.yx))-.5; vec2 q=p+w*3.6; float fine=fbm(q*3.4+t*.018), big=fbm(q*.42+w*1.6-t*.008); float ridge=1.-abs(fbm(q*1.08+3.+w*.5)*2.-1.); float skin=fbm(vec2(q.x*1.25,q.y*4.5)+w*4.2);
  float pulse=.88+.16*sin(t*1.45+big*6.2+p.x*.32+p.y*.27); float open_=smoothstep(.50,.71,big+pow(ridge,4.)*.14-(fine-.5)*.28-(skin-.5)*.20); float crack=smoothstep(.935,.992,1.-abs(fbm(q*.86+11.+w*.4)*2.-1.)+(fine-.5)*.035)*smoothstep(.32,.58,big); float T=max(open_*(.58+.78*skin),crack*.55)*pulse;
  float rope=.5+.5*sin((q.y*.95+q.x*.38)*15.+fbm(q*1.15)*16.); vec3 crust=vec3(.015,.012,.014)*(.35+1.35*fine)*(.72+.42*rope); crust+=vec3(.09,.015,.002)*smoothstep(.34,.60,big)*(1.-open_)*(.5+fine)*pulse;
  vec3 g=vec3(.72,.045,.005)*smoothstep(.02,.32,T)+vec3(1.05,.28,.018)*smoothstep(.25,.64,T)+vec3(1.25,.76,.20)*smoothstep(.65,.98,T)+vec3(1.1,.95,.62)*smoothstep(.95,1.28,T); return crust*(1.-smoothstep(.04,.38,T))+g; }
`;
export const mk = (vs, fs, extra = {}, opt = {}) => new T.ShaderMaterial({ uniforms: { ...U, ...extra }, vertexShader: COMMON + vs, fragmentShader: '#define FRAG\n' + COMMON + 'uniform float uSh;' + fs.replace(/void main\(\) ?\{/, 'void main(){ if(uSh>.5){ gl_FragColor=vec4(0.); return; } '), defines: LD, ...opt });
// ================================================================ surfaces. Painted once (tools/paint.mjs), kept in two stacks of pictures: colour, and slope with wetness
export const LAYERS = 18; U.uA = { value: null }; U.uB = { value: null };
export async function loadSurfaces(ren) { const n = compactSurfaces ? 256 : Math.min(innerWidth, innerHeight) < 600 ? 512 : 1024, any = ren.capabilities.getMaxAnisotropy(), mkT = n => { const t = new T.WebGLArrayRenderTarget(n, n, LAYERS, { depthBuffer: false, generateMipmaps: false, minFilter: T.LinearMipmapLinearFilter, magFilter: T.LinearFilter, wrapS: T.RepeatWrapping, wrapT: T.RepeatWrapping, anisotropy: Math.min(LD.LITE ? 2 : 4, any) }); return t; }, to = [mkT(n), mkT(compactSurfaces ? n : n/2)];
  const s = new T.Scene(), c = new T.OrthographicCamera(-1,1,1,-1,0,1), m = new T.ShaderMaterial({ depthTest: false, depthWrite: false, uniforms: { t: { value: null }, o: { value: new T.Vector4(0,0,1,0) } }, vertexShader: 'varying vec2 u; uniform vec4 o; void main(){ u=clamp(uv,o.w*6.,1.-o.w*6.)*o.z+o.xy*o.z; gl_Position=vec4(position.xy,0.,1.); }', fragmentShader: 'varying vec2 u; uniform sampler2D t; void main(){ gl_FragColor=texture2D(t,u); }' }), q = new T.Mesh(new T.PlaneGeometry(2,2), m); q.frustumCulled = false; s.add(q);
  const pic = async (f, go = 0) => { for (;; go++) try { const im = new Image(); if (f !== 'small') im.fetchPriority = 'low'; im.src = `mat/${f}.webp${go ? '?'+go : ''}`; await im.decode(); return im; } catch (e) { if (go > 4) throw e; await new Promise(r => setTimeout(r, 400 << go)); } };
  const gl = ren.getContext(), mips = () => { for (const t of to) { ren.state.bindTexture(gl.TEXTURE_2D_ARRAY, ren.properties.get(t.texture).__webglTexture); gl.generateMipmap(gl.TEXTURE_2D_ARRAY); } ren.state.unbindTexture(); };
  const lay = (t, w, l) => { m.uniforms.t.value = t; ren.setRenderTarget(to[w], l); ren.render(s, c); };
  // all of them small in one picture first, so the place can open. The sharp ones follow one at a time while somebody is already in it
  { const t = new T.Texture(await pic('small')); t.generateMipmaps = false; t.minFilter = T.LinearFilter; t.needsUpdate = true; for (let i = 0; i < LAYERS*2; i++) { m.uniforms.o.value.set(i%6, 5-(i/6|0), 1/6, .5/1536); lay(t, i/LAYERS|0, i%LAYERS); } m.uniforms.o.value.set(0, 0, 1, 0); ren.setRenderTarget(null); t.dispose(); }
  mips(); U.uA.value = to[0].texture; U.uB.value = to[1].texture;
  // The atlas already has 256px color and normal tiles for every surface.
  // Keep the material set and avoid 36 more decodes during play.
  if (compactSurfaces) {
    m.uniforms.t.value = null;
    q.geometry.dispose();
    m.dispose();
    return async () => { performance.mark('sharp'); };
  }
  // a sharp picture waits while rooms are on their way or the pictures on screen run long, but never more than four seconds
  const calm = async busy => { const from = performance.now(); let was = from, good = 0; while (good < 4 && performance.now()-from < 4000) { await new Promise(r => requestAnimationFrame(r)); const n = performance.now(); good = !busy() && n-was < 30 ? good+1 : 0; was = n; } };
  return async busy => { let worst = 0; const all = ['a','n'].flatMap((k, w) => Array.from({ length: LAYERS }, (_, l) => [k, w, l])); const next = async () => { for (let q; q = all.shift();) { const [k, w, l] = q; await calm(busy); let im; try { im = await pic(k+l); im = await createImageBitmap(im, { imageOrientation: 'flipY', premultiplyAlpha: 'none', colorSpaceConversion: 'none' }).catch(() => im); } catch { continue; } await calm(busy); const t = new T.Texture(im), z = to[w].width < im.width; t.generateMipmaps = z; t.minFilter = z ? T.LinearMipmapLinearFilter : T.LinearFilter; t.needsUpdate = true; const t0 = performance.now(); lay(t, w, l); ren.setRenderTarget(null); t.dispose(); im.close?.(); worst = Math.max(worst, performance.now()-t0); } }; await Promise.all([next(), next()]); await new Promise(r => requestAnimationFrame(r)); mips(); q.geometry.dispose(); m.dispose(); performance.mark('sharp', { detail: worst }); }; }
export const SURF = `
uniform sampler2DArray uA,uB; vec3 A,E,Nn,Ng; float G,M,Rgh,CC,Cav,Wet;
const int LY[23]=int[23](10,10,3,13,6,7,8,9,12,11,10,10,5,11,10,10,0,4,14,15,17,16,17);
// lines of a grid that stay clean far away
float ln(float x,float w){ float d=fwidth(x)+1e-4,f=abs(fract(x+.5)-.5); return (1.-smoothstep(w,w+d*1.5,f))*min(1.,(w+d*.12)/(d*.75)); }
vec4 pbrS(vec2 u){ return texture2D(tPBR,u); }
float D_GGX(float NoH,float a2){ float d=NoH*NoH*(a2-1.)+1.; return a2/(3.14159265*max(d*d,1e-4)); }
vec3 F_Sch(float u,vec3 F0){ float f=1.-u,f2=f*f; return F0+(1.-F0)*(f2*f2*f); }
vec3 F_SchR(float u,vec3 F0,float r){ float f=1.-u,f2=f*f; return F0+(max(vec3(1.-r),F0)-F0)*(f2*f2*f); }
float V_Smith(float NoV,float NoL,float a){ return .5/max(NoL*(NoV*(1.-a)+a)+NoV*(NoL*(1.-a)+a),1e-4); }
// what people and gods left behind: painted by rule with full PBR roughness, metalness, clearcoat and cavity AO
void made(int m,vec3 p,vec3 n,vec2 u,bool fl){ vec3 V=normalize(cameraPosition-p); float v=fbm(u*.35+float(m)*5.),f=fbm(u*3.1+float(m)),f2=fbm(u*11.); vec4 pb=pbrS(u*.85); vec2 mn=pb.rg*2.-1.; float mr=pb.b-.5, mc=pb.a; E=vec3(0.); Nn=n; Ng=n; M=0.; Rgh=.62; CC=0.; Cav=mix(.84,1.,mc); Wet=0.; float rim=pow(1.-max(0.,dot(n,V)),3.);
  if(m==23){ Nn=normalize(n+(vec3(f,v,f2)-.5)*.05); A=vec3(.075,.012,.15)*(.6+.8*v); G=.97; M=.14; Rgh=clamp(.13+mr*.06,.07,.24); CC=.92; Cav=mix(.92,1.,mc); E=vec3(.16,.025,.34)*rim*(.5+.8*v); }
  else if(m==24){ Nn=normalize(n+(vec3(v,f,v*f)-.5)*.08); A=vec3(.38,.36,.44)*(.78+.44*v); G=1.; M=.96; Rgh=clamp(.13+abs(mr)*.12,.08,.28); CC=.14; Cav=mix(.88,1.,mc); E=vec3(.05,.015,.11)*rim; }
  else if(m==25){ vec2 q=vec2(u.x+u.y*.62,u.x-u.y*.62)*.55; float c=mod(floor(q.x)+floor(q.y),2.),l=max(ln(q.x,.012),ln(q.y,.012)); A=mix(vec3(.010,.008,.016),vec3(.20,.035,.36)*(.8+.4*v),c); A=mix(A,vec3(.52,.34,.11),l); G=.95; M=mix(.10,.94,l); Rgh=clamp(mix(.15,.22,l)+mr*.06,.08,.34); CC=.86*(1.-l); Cav=1.-.18*l; E=vec3(.07,.012,.15)*rim*c; }
  else if(m==26){ A=vec3(.2,.06,.35); G=.6; Rgh=.28; CC=.35; E=vec3(1.05,.26,2.2)*(.62+.38*sin(uTime*.7+p.x*.3+p.y*.4+p.z*.3)); }
  else if(m==27){ A=vec3(.8,.6,.35); G=.3; Rgh=.32; CC=.25; E=vec3(2.1,1.22,.46)*(.85+.3*f); } else if(m>49){ vec3 k=m==50?vec3(.86,1.45,2.):m==51?vec3(2.3,.16,.07):m==52?vec3(1.15,.30,2.3):m==53?vec3(1.62,1.68,1.75):m==54?vec3(.18,1.75,.48):m==55?vec3(2.2,1.12,.16):vec3(.18,1.55,2.05); A=min(k,1.); G=.3; Rgh=.28; CC=.30; E=k*(.94+.12*f); }
  else if(m<32){ A=m==28?vec3(.50,.035,.026):m==29?vec3(.024,.085,.36):m==30?vec3(.72,.40,.022):vec3(.055,.24,.035); float wear=smoothstep(.60,.78,f*.6+v*.5); A=mix(A*(.72+.5*v),vec3(.24,.22,.20),wear*.35); G=.66*(1.-wear*.6); M=mix(.06,.76,wear); Rgh=clamp(.32+wear*.34+mr*.10,.16,.88); CC=.36*(1.-wear); Nn=normalize(n+(vec3(f2,f,f2)-.5)*.05); }
  else if(m==32){ float w=u.x*.5,i=mod(floor(w),4.); A=i<.5?vec3(.27,.035,.028):i<1.5?vec3(.30,.18,.022):i<2.5?vec3(.024,.055,.20):vec3(.15,.12,.11); A*=.55+.7*f2+.25*v; float j=max(ln(u.x*.5,.008),ln(u.y*.5,.008)); A*=1.-.7*j; G=.16; Rgh=clamp(.86+mr*.10,.72,.97); Cav=(1.-.28*j)*mix(.76,1.,mc); }
  else if(m==33){ float s1=fbm(vec2(u.x*2.,u.y*24.)),s2=fbm(vec2(u.x*22.,u.y*2.6)+7.); A=vec3(.52,.34,.09)*(.35+.9*mix(s1,s2,step(.5,v))); G=.05; Rgh=.92; Cav=mix(.74,1.,mc); Nn=normalize(n+vec3(s1-.5,0.,s2-.5)*.7); }
  else if(m==34){ A=vec3(.085,.045,.025)*(.4+1.3*f*.7+f2*.5); G=.08; Rgh=.90; Cav=mix(.72,1.,mc); Nn=normalize(n+(vec3(f,f2,v)-.5)*.6); }
  else if(m==35){ vec2 q=u*2.; float c=mod(floor(q.x)+floor(q.y),2.),j=max(ln(q.x,.012),ln(q.y,.012)); A=mix(vec3(.46,.43,.36),vec3(.055,.15,.115),c)*(.72+.4*v); A=mix(A,vec3(.12,.11,.10),j); G=.72*(1.-j); Rgh=clamp(mix(.18,.86,j)+mr*.06,.10,.94); CC=.78*(1.-j); Cav=(1.-.30*j)*mix(.86,1.,mc); }
  else if(m==36){ A=vec3(.010,.016,.022); G=.97; M=.08; Rgh=.08; CC=.96; Cav=1.; E=vec3(.012,.022,.030)*(.4+rim*2.); Nn=normalize(n+(vec3(v)-.5)*.03); }
  else if(m==37){ A=vec3(.34,.27,.165)*(.60+.55*f2+.20*v); A*=mix(1.,.55,smoothstep(.62,.80,v)*.8); G=.02; Rgh=.93; Cav=mix(.74,1.,mc); Nn=normalize(n+(vec3(f2,f,f2)-.5)*.45); }
  else if(m==38){ vec2 q=u*.5,g=fract(q)-.5; float r=length(g),a=atan(g.y,g.x),pet=.30+.09*cos(a*8.),ed=fwidth(r)+.004; float k1=smoothstep(pet+ed,pet-ed,r),k2=smoothstep(.17+ed,.17-ed,r+.02*cos(a*6.)),d=abs(g.x)+abs(g.y); float k3=smoothstep(.012+ed,.012,abs(d-.47)); A=mix(vec3(.21,.018,.016),vec3(.42,.25,.07),k1*.9); A=mix(A,vec3(.028,.030,.085),k2); A=mix(A,vec3(.42,.25,.07),k3); A*=.5+.8*f2; G=.03; Rgh=.91; Cav=mix(.76,1.,mc); }
  else if(m==39){ float w=u.x*5.; float st=smoothstep(.35,.45,abs(fract(w)-.5)*2.); vec2 q=vec2(u.x*2.5,u.y*1.6); float c=smoothstep(.16,.11,abs(abs(fract(q.x)-.5)+abs(fract(q.y)-.5)-.28)); A=mix(vec3(.55,.42,.115),vec3(.46,.335,.080),st*.7+c*.45)*(.70+.42*v); A*=mix(1.,.45,smoothstep(.60,.82,fbm(vec2(u.x*.8,u.y*.18)))); G=.06; Rgh=.84; Cav=mix(.82,1.,mc); }
  else if(m==40){ A=vec3(.17,.30,.15)*(.68+.5*v); A=mix(A,vec3(.10,.16,.09),smoothstep(.58,.8,f)*.5); G=.42; Rgh=clamp(.50+mr*.12,.34,.74); CC=.18; }
  else if(m==41){ vec2 q=u/1.2; float j=max(ln(q.x*2.,.022),ln(q.y,.011)); float h=smoothstep(.70,.80,fbm(u*14.)); A=vec3(.52,.53,.51)*(.82+.25*v)*(1.-.45*h); vec2 id=floor(vec2(q.x*2.,q.y)+.5); float r=h21(id+31.); A*=r>.93?.45:1.; A=mix(A,vec3(.62,.63,.62),j); G=.08; M=mix(0.,.74,j); Rgh=mix(.84,.30,j); Cav=mix(.78,1.,mc); }
  else if(m==42){ vec2 q=u*.5; q=vec2(q.x-q.y*.577,q.y*1.155); vec2 i=floor(q),g=fract(q); float t=step(1.,g.x+g.y),r=h21(i*2.+t*37.+3.); A=r<.22?vec3(.50,.05,.035):r<.42?vec3(.68,.40,.03):r<.60?vec3(.035,.12,.38):r<.74?vec3(.06,.26,.06):vec3(.58,.54,.46); A*=.75+.4*v; G=.35; float j=max(max(ln(q.x,.012),ln(q.y,.012)),ln(q.x+q.y,.012)); A*=1.-.5*j; Rgh=clamp(mix(.26,.86,j)+mr*.08,.16,.94); CC=.48*(1.-j); Cav=1.-.26*j; }
  else if(m==43){ float b=fbm(vec2(u.x*17.,u.y*13.)),c=fbm(u*.9); A=mix(vec3(.045,.13,.018),vec3(.16,.27,.035),b)*(.45+.9*c); G=.10; Rgh=.84; Cav=mix(.74,1.,mc); Nn=normalize(n+(vec3(b,f2,f)-.5)*.75); }
  else if(m==44){ A=vec3(.042,.042,.046)*(.45+1.2*f2)*(.7+.6*v); G=.34*smoothstep(.45,.7,v); Rgh=clamp(.82-G*.52+mr*.14,.22,.96); CC=smoothstep(.55,.85,v)*.34; Cav=mix(.72,1.,mc); Nn=normalize(n+(vec3(f2,f,f2)-.5)*.35*(1.-G)); }
  else if(m==45){ vec2 q=vec2(u.x*4.,u.y*12.); q.x+=.5*mod(floor(q.y),2.); float r=h21(floor(q)+9.),j=max(ln(q.x,.03),ln(q.y,.07)); A=mix(vec3(.26,.075,.042),vec3(.34,.125,.075),r)*(.62+.6*f); A=mix(A,vec3(.26,.24,.21),j); G=.06; Rgh=clamp(.78+j*.14+mr*.12,.58,.96); Cav=(1.-.28*j)*mix(.76,1.,mc); Nn=normalize(n+(vec3(f,r,f)-.5)*.2); }
  else if(m==46){ float r=smoothstep(.34,.62,f*.6+v*.5); A=mix(vec3(.19,.20,.21),mix(vec3(.24,.075,.022),vec3(.10,.035,.016),f2),r)*(.7+.6*f); G=.45*(1.-r); M=mix(.88,.04,r); Rgh=clamp(mix(.26,.88,r)+mr*.10,.16,.96); Cav=mix(.76,1.,mc); Nn=normalize(n+(vec3(f2,f,f2)-.5)*.4*r); }
  else if(m==49){ // slabs too heavy for people to have laid, worn hollow in the middle, with a deep carved line inside the edge
    vec2 q=u/vec2(3.,2.); q.x+=.5*mod(floor(q.y),2.); vec2 id=floor(q),c=(fract(q)-.5)*vec2(3.,2.); float r=h21(id+5.),r2=h21(id+17.); vec2 e=vec2(1.5,1.)-abs(c); float d=min(e.x,e.y); vec2 out2=e.x<e.y?vec2(sign(c.x),0.):vec2(0.,sign(c.y));
    float joint=1.-smoothstep(.012,.030,d),bev=smoothstep(.030,.045,d)*(1.-smoothstep(.07,.10,d)),gr=smoothstep(.20,.215,d)*(1.-smoothstep(.255,.27,d)),in1=smoothstep(.20,.2275,d)*(1.-smoothstep(.2275,.2425,d)),in2=smoothstep(.2425,.2525,d)*(1.-smoothstep(.2525,.27,d));
    float crack=smoothstep(.016,.0,abs(fbm(u*.8+r*40.)-.5))*step(.62,r2),pit=smoothstep(.66,.80,fbm(u*7.+r*9.));
    A=mix(vec3(.060,.050,.072),vec3(.115,.095,.130),r)*(.55+.55*v+.45*f2); A=mix(A,vec3(.17,.05,.27),smoothstep(.55,.85,v)*.45); A*=1.-.80*joint; A*=1.-.62*gr; A*=1.-.75*crack; A*=1.-.35*pit; A*=.82+.18*smoothstep(0.,.5,d);
    G=mix(.30,.78,smoothstep(.10,.9,d)*(.5+.5*v))*(1.-gr)*(1.-joint)*(1.-pit*.7); M=.08; Rgh=clamp(mix(.70,.22,G)+mr*.08,.14,.92); CC=.28*(1.-gr)*(1.-joint); Cav=(1.-.30*joint-.22*gr)*mix(.80,1.,mc);
    vec2 t=out2*(bev*.75-in1*.9+in2*.9)+c*vec2(-.035,-.05)+(vec2(f2,f)-.5)*(.10+.35*pit+.4*crack); Nn=normalize(n+(fl?vec3(t.x,0.,t.y):abs(n.x)>abs(n.z)?vec3(0.,t.y,t.x):vec3(t.x,t.y,0.))); }
  else if(m==48){ if(fl){ float s=h21(floor(u*26.)),t=smoothstep(.55,.62,fbm(u*9.)); A=mix(vec3(.50,.48,.44),mix(vec3(.24,.20,.18),vec3(.62,.60,.56),s),t*.6)*(.78+.3*v); float j=max(ln(u.x*.5,.004),ln(u.y*.5,.004)); A=mix(A,vec3(.50,.36,.14),j); G=.62; M=mix(0.,.94,j); Rgh=clamp(mix(.24,.18,j)+mr*.07,.12,.52); CC=.55*(1.-j); } // terrazzo with brass strips
    else { float hy=mod(p.y+.002,12.); A=vec3(.60,.575,.525)*(.80+.28*v); A*=mix(1.,.80,smoothstep(.56,.80,fbm(vec2(u.x*1.6,u.y*.28)+3.))); float c=smoothstep(.012,.0,abs(fbm(u*1.3+9.)-.5))*smoothstep(.55,.75,v); A*=1.-.5*c; if(hy<.16) A=vec3(.16,.13,.11); G=.10; Rgh=clamp(.78+mr*.14,.58,.96); Cav=mix(.80,1.,mc); Nn=normalize(n+(vec3(f2,f,f2)-.5)*.07); } } // painted plaster, older than the paint
  else { vec2 q=u*5.; float r=h21(floor(q)+3.),j=max(ln(q.x,.013),ln(q.y,.013)); A=mix(vec3(.52,.62,.60),vec3(.40,.56,.56),r)*(.70+.35*v); if(r>.965) A*=vec3(.42,.50,.52); else if(r<.03) A=vec3(.52,.47,.36)*(.7+.3*v); if(!fl&&mod(p.y+.002,12.)<.42) A=vec3(.045,.17,.27)*(.8+.4*r); A=mix(A,vec3(.20,.20,.17)*(.6+.7*v),j); G=.90*(1.-j); Rgh=clamp(mix(.14,.86,j)+mr*.05,.09,.94); CC=.88*(1.-j); Cav=(1.-.30*j)*mix(.88,1.,mc); Nn=normalize(n+(vec3(r,h21(floor(q)+8.),r)-.5)*.045); }
  vec3 tMi=fl?vec3(mn.x,0.,mn.y):abs(n.x)>abs(n.z)?vec3(0.,mn.y,mn.x):vec3(mn.x,mn.y,0.); Nn=normalize(Nn+tMi*mix(.03,.15,Rgh)*(1.-CC*.55));
  if(m==35||m==47||(m==48&&fl)) Wet=clamp(G*.36*uGiRoom.w,0.,.48);
  if(!fl&&m>=28&&m!=36) A*=.72+.28*smoothstep(0.,.45,mod(p.y+.002,12.)); }
void laid(float m,vec3 p,vec3 n){ vec3 a=abs(n); bool fl=a.y>a.x&&a.y>a.z; vec2 u=fl?p.xz:a.x>a.z?p.zy:p.xy; E=vec3(0.); Ng=n; Wet=0.; if(m>22.5){ made(int(m+.5),p,n,u,fl); return; } int k=LY[int(m)]; float hy=mod(p.y+.002,12.), k0=1.; vec3 tint=vec3(1.);
  float v=fbm(u*.30+m*3.), gr=fbm(vec2(u.x*1.9,u.y*(fl?1.9:.30))+m*7.); vec4 pb=pbrS(u*(k<4?.65:1.1)); vec2 mn=pb.rg*2.-1.; float mr=pb.b-.5, mc=pb.a;
  if(k==0){ bool pit=hy>9.; if(n.y<-.7) k=2; else if(pit){ k=3; } else if(n.y>.7) k=1; else { float s1=step(hy,.125), s2=step(1.25,hy)*step(hy,1.375); tint=mix(tint,vec3(.24,.27,.28),s1); tint=mix(tint,vec3(.115,.33,.42),s2); } k0=.20; } else if(k==14&&fl) k=11; else if(k==4) k0=.5; else if(k==17) k0=.1;
  vec3 q=vec3(u*(k==0||k==1?.5:k==3?.4:.25),float(k)); vec2 gx=dFdx(q.xy),gy=dFdy(q.xy); if(k<4){ vec2 id=floor(q.xy); float s=k==0?16.:8.; q.xy+=floor(vec2(h21(id+3.),h21(id+17.))*s)/s; } /* laid by hand, two metres at a time: no stretch like the one beside it */ vec3 c=textureGrad(uA,q,gx,gy).rgb, b=textureGrad(uB,q,gx,gy).rgb; A=c*c*tint; G=b.z; float dirt=mix(fl?.74:.55,1.,smoothstep(.22,.66,gr))*mix(.80,1.12,v); A*=mix(1.,dirt,k0);
  if(!fl) A*=mix(1.,.62+.38*smoothstep(0.,.5,hy),k0*.8);
  vec2 g=-(b.xy*2.-1.)*(k==0||k==3?1.5:1.15)+mn*(k<4?.07:.16); vec3 t=a.x>a.y&&a.x>a.z?vec3(0,g.y,g.x):a.y>a.z?vec3(g.x,0,g.y):vec3(g.x,g.y,0); Nn=normalize(n+t);
  int mi=int(m+.5); M=0.; CC=0.; Cav=mix(.78,1.,mc); Rgh=clamp(.64+(1.-G)*.30+mr*.12,.22,.96);
  if(k<4){ Rgh=clamp(.14+(1.-G)*.60+mr*.07,.09,.88); CC=smoothstep(.22,.82,G)*.86; Cav=mix(.84,1.,mc); Wet=clamp(G*.40*uGiRoom.w,0.,.52); }
  else if(k==4){ Rgh=clamp(.09+(1.-G)*.24+abs(mr)*.06,.06,.40); CC=.92; Cav=mix(.90,1.,mc); Wet=clamp(.28+.38*uGiRoom.w,0.,.62); }
  else if(k==6||mi==6){ M=.95; Rgh=clamp(.18+(1.-G)*.28+mr*.08,.10,.50); CC=.12; Cav=mix(.84,1.,mc); }
  else if(k==12||k==16||mi==3){ M=mi==3||k==12?.86:.74; Rgh=clamp(.24+(1.-G)*.40+mr*.10,.14,.76); CC=.10; Cav=mix(.80,1.,mc); }
  else if(k==14){ Rgh=clamp(.56+(1.-G)*.32+mr*.12,.38,.94); CC=.06; Cav=mix(.76,1.,mc); }
  else if(k==5||k==7||k==9){ M=.22; Rgh=clamp(.18+(1.-G)*.42+mr*.08,.12,.72); CC=.65; Cav=mix(.82,1.,mc); }
  else if(k==8){ Rgh=.92; Cav=mix(.74,1.,mc); }
  if(k==7||k==9){ float w=clamp((A.b-A.g*2.2)*4.,0.,1.); E=A*w*(.55+.45*sin(uTime*.35+v*22.))*(k==9?1.5:.9); }
  else if(k==17){ if(m<20.5){ vec2 r=(a.y>.6?p.xz:vec2(a.x>a.z?p.z:p.x,p.y*1.7))*.085; float c1=fbm(r+vec2(uTime*.004,0.)),c2=fbm(r*2.7+5.+vec2(uTime*.007,0.)); float cl=smoothstep(.44,.66,c1*.72+c2*.32); A*=mix(mix(vec3(.50,.70,.88),vec3(.19,.40,.70),clamp(fract(p.y/12.)*.9,0.,1.)),vec3(1.05)*(.80+.25*c2),cl)*1.15; } else A=mix(vec3(.70,.74,.80),vec3(.93,.94,.95),v*.6+.5*clamp(n.y*.5+.5,0.,1.)); Rgh=.88; }
  else if(k==16&&!fl){ vec2 id=floor(u*.5); float r=h21(id+61.); if(r>.90){ vec2 d=abs(fract(u*.5)-vec2(.5,.62))*2.; float on=.6+.4*sin(uTime*(.5+r*2.)+r*900.); E=mix(vec3(.75,.06,.02),vec3(.08,.42,.50),step(.95,r))*step(d.x,.22)*step(d.y,.016)*on*1.6; } } }
uniform vec4 uP[4]; uniform vec2 uPh[4];
float cL=1.;
float poolWet(vec3 p){ float w=0.; for(int i=0;i<PN;i++){ if(uP[i].y<=uP[i].x) continue; float dx=max(uP[i].x-p.x,max(0.,p.x-uP[i].y)); float dz=max(uP[i].z-p.z,max(0.,p.z-uP[i].w)); float dh=length(vec2(dx,dz)); float dy=p.y-uPh[i].x; if(dh<1.9&&dy>-2.4&&dy<1.35){ float hFade=1.-smoothstep(0.,1.9,dh); float vFade=dy<=0.?1.:(1.-smoothstep(0.,1.35,dy)); w=max(w,hFade*vFade); } } return w; }
vec3 causticN(vec3 p,vec3 n){ vec3 c=vec3(0.); for(int i=0;i<PN;i++){ if(uP[i].y<=uP[i].x) continue; float dy=p.y-uPh[i].x; float hLim=uPh[i].y+1.2; if(dy<hLim&&dy>-3.2&&p.x>uP[i].x-.9&&p.x<uP[i].y+.9&&p.z>uP[i].z-.9&&p.z<uP[i].w+.9){ vec2 q=p.xz*.55+p.y*vec2(.31,.23); float a=ns(q*1.7+uTime*.55),b=ns(q*1.9-uTime*.50+9.); float k=pow(max(0.,1.-abs(a-b)),11.);
#ifndef LITE
  float a2=ns(q*2.9-uTime*.42+3.),b2=ns(q*2.6+uTime*.48+14.); k+=.42*pow(max(0.,1.-abs(a2-b2)),9.);
#endif
  float sub=dy<=0.?smoothstep(-3.2,-.04,dy):(1.-smoothstep(0.,hLim,dy));
  float orient=dy<=0.?(.55+.45*max(0.,n.y)):(.42+.58*(1.-smoothstep(-.25,.75,n.y)));
  vec3 tint=dy<=0.?vec3(.56,.95,1.04):vec3(.64,.96,1.02);
  c+=tint*k*sub*orient*.52*clamp(cL,.08,1.15); } } return c; }
vec3 caustic(vec3 p){ return causticN(p,Ng); }
// Analytic colored multi-bounce AO (Jimenez polynomial) + architectural horizon contact & geometric crease darkening
vec3 multiBounceAO(float occ,vec3 al){ vec3 a=2.0404*al-.3324,b=-4.7951*al+.6417,c=2.7552*al+.6903; return clamp(occ*((occ*a+b)*occ+c),vec3(.12),vec3(1.)); }
float contactAO(vec3 p,vec3 n,float ao,float far){ if(inHand>.5) return clamp(Cav,.35,1.); float hy=mod(p.y+.002,12.); float dFl=min(hy,max(0.,p.y-uGiRoom.x)); float dCl=min(12.-hy,max(0.,uGiRoom.y-p.y)); float isW=1.-smoothstep(.45,.82,abs(n.y)); float flS=mix(1.,.76+.24*smoothstep(0.,.62,dFl),isW); float clS=mix(1.,.86+.14*smoothstep(0.,.48,dCl),isW); float crease=0.;
#ifndef LITE
  vec3 dnx=abs(dFdx(n)),dny=abs(dFdy(n)); crease=clamp((dnx.x+dnx.y+dnx.z+dny.x+dny.y+dny.z)*1.15,0.,1.)*exp(-far*.045);
#endif
  float hAO=mix(.44,1.,pow(clamp(ao,.02,1.),1.20)); return clamp(hAO*flS*clS*(1.-crease*.28)*Cav,.20,1.); }
// Sky/Ceiling-to-Floor Dual-Hemisphere Multi-Bounce GI driven by live room palette, openness, water & lava bounce
vec3 giBounce(vec3 p,vec3 n,vec3 L,float occ,float z){ if(inHand>.5) return L*(.86+.14*(n.y*.5+.5)); float up=clamp(n.y*.5+.5,0.,1.); float roomH=max(uGiRoom.y-uGiRoom.x,3.); float hFrac=clamp((p.y-uGiRoom.x)/roomH,0.,1.); float openK=clamp(uGiMeta.x,0.,1.), waterK=clamp(uGiMeta.z,0.,1.), lavaK=clamp(uGiMeta.w,0.,1.);
  vec3 skyH=uGiSky*mix(.86,1.16,openK*(.55+.45*hFrac));
  vec3 gndH=uGiGround*mix(1.08,.78,hFrac*.65);
  float wrap=.90+.10*dot(n,vec3(.282,.862,.421));
  vec3 hemi=mix(gndH,skyH,smoothstep(.05,.95,up))*wrap;
  float lum=max(L.r,max(L.g,L.b));
  float ceilCatch=(1.-smoothstep(-.85,.35,n.y))*(1.-hFrac*.55);
  vec3 waterUp=vec3(.24,.78,.88)*waterK*ceilCatch*.32*(lum*.85+.035*z);
  float lavaPulse=.88+.12*sin(uTime*2.1+p.x*.25+p.z*.21);
  vec3 lavaUp=vec3(1.15,.36,.08)*lavaK*(1.-smoothstep(-.65,.55,n.y))*(1.-hFrac*.68)*lavaPulse*.40*(.20+lum*.55);
  return L*mix(vec3(1.),hemi,.54+.22*openK)+(waterUp+lavaUp)*mix(.55,1.,occ); }
// True Cook-Torrance GGX PBR shading + Schlick Fresnel + Dual-Hemisphere Multi-Bounce GI + Analytic Contact AO + Wet-Surface Specular Depth (fast LITE path for 2019 iPad)
vec3 shade(vec3 L,float ao){ vec3 D=cameraPosition-vW; float far=length(D); vec3 V=D/max(far,1e-4); float z=zone(); cL=L.g; L=night(L);
  float NoV=max(dot(Nn,V),.001), rgh=clamp(Rgh,.06,.98), a=rgh*rgh, a2=max(a*a,1e-4);
  vec3 F0=mix(vec3(.04),A,M), r=reflect(-V,Nn), spec=vec3(0.), diffDyn=vec3(0.);
  vec3 tc=torch(Nn); diffDyn+=tc;
#ifndef LITE
  if(uTo.w>.01){ vec3 tl=normalize(uTo.xyz-vW); float tNoL=max(dot(Nn,tl),0.); if(tNoL>.001){ vec3 tH=normalize(tl+V); float tNoH=max(dot(Nn,tH),0.), tVoH=max(dot(V,tH),0.); vec3 tF=F_Sch(tVoH,F0); spec+=tc*tF*(D_GGX(tNoH,a2)*V_Smith(NoV,tNoL,a)*2.6+max(CC,Wet*.9)*D_GGX(tNoH,.004)*.28); } }
#endif
  for(int i=0;i<LN;i++) if(uL[i].w>.02){ vec3 d=uL[i].xyz-vW; float l2=dot(d,d); if(l2<uL[i].w*uL[i].w){ float l=sqrt(l2),q=1.-l/uL[i].w; d/=max(l,.01); float NoL=max(dot(Nn,d),0.); vec3 rad=uLC[i]*q*q; vec3 H=normalize(d+V); float NoH=max(dot(Nn,H),0.), VoH=max(dot(V,H),0.); vec3 Fl=F_Sch(VoH,F0);
    diffDyn+=rad*(.20+.92*NoL)*(1.-Fl*.5);
#ifdef LITE
    float sp=pow(NoH,mix(84.,7.,rgh))*(1.15-rgh); spec+=rad*(Fl*sp+vec3(max(CC,Wet*.85)*.38*pow(NoH,96.)))*NoL;
#else
    spec+=rad*(Fl*D_GGX(NoH,a2)*V_Smith(NoV,NoL,a)*3.14159+vec3(max(CC,Wet*.90)*D_GGX(NoH,.004)*.26))*NoL;
#endif
  } }
  float cAO=contactAO(vW,Ng,ao,far);
  vec3 mbAO=multiBounceAO(cAO,A);
  vec3 amb=giBounce(vW,Nn,L+vec3(.0006,.0007,.0009),cAO,z);
  if(far<30.) amb+=causticN(vW,Nn)*(z*.9+.02);
  vec3 Fenv=F_SchR(NoV,F0,rgh);
  vec3 diff=A*(1.-M)*((1.-Fenv*.55)*amb*mbAO+diffDyn*Cav);
  float upR=smoothstep(-.35,.95,r.y), band=smoothstep(.52,.98,r.y)*(1.-rgh*.72);
  vec3 envLo=mix(vec3(.24,.27,.31),uGiGround*.62,.55), envHi=mix(vec3(1.16,1.20,1.24),uGiSky*1.20,.55);
  vec3 env=amb*(mix(envLo,envHi,upR)+uGiSky*(.88+.34*Wet)*band);
  vec3 iblSpec=env*Fenv*mix(1.14,.14,rgh)*mix(1.15,.64,step(.8,Nn.y))*cAO;
  float wetCC=clamp(max(CC,Wet*.92),0.,1.);
  float ccF=.04+.96*pow(1.-NoV,5.);
  vec3 ccSpec=wetCC*ccF*amb*mix(uGiGround*.42,uGiSky*1.44,smoothstep(.10,.96,r.y))*(1.+.36*Wet)*cAO;
  return diff+iblSpec+ccSpec+spec+E*(z*.85+.15); }
void surface(float m,vec3 p,vec3 n,float ao){ laid(m,p,n); if(m>25.5&&m<27.5||m>49.5||int(m)==18||dot(E,E)>.02) return; bool fl=n.y>.75; vec2 u=abs(n.y)>.75?p.xz:vec2(p.x+p.z,p.y); float g1=fbm(u*.23+m),g2=fbm(u*1.7+g1*4.),shut=1.-smoothstep(.52,.93,ao); float pw=poolWet(p);
  float film=smoothstep(.42,.74,g1*.6+g2*.4+shut*.38); A=mix(A,A*vec3(.46,.42,.35)+vec3(.006,.005,.003),film*(fl?.62:.50)); G*=1.-film*.55; Rgh=clamp(mix(Rgh,.92,film*.48),.06,.97); CC*=1.-film*.65; Cav*=1.-.22*shut*(.5+g2); A*=1.-.38*shut*(.6+.8*g2);
  if(!fl&&n.y>-.5){ float run=fbm(vec2(u.x*5.,u.y*.35+g1)),hy=mod(p.y+.002,12.); float w=smoothstep(.56,.78,run)*smoothstep(.40,.66,g1); A*=1.-.45*w; A=mix(A,A*vec3(1.10,.86,.58),w*.6); Rgh=clamp(Rgh+w*.18,.08,.97); A*=1.-.42*(1.-smoothstep(0.,.55,hy))*(.45+g2);
    float wallWet=pw*.92; if(wallWet>.02){ A*=1.-.28*wallWet; Rgh=mix(Rgh,.11,wallWet*.82); CC=max(CC,wallWet*.88); G=mix(G,.94,wallWet*.75); Wet=max(Wet,wallWet); } }
  else if(fl){ float puddle=smoothstep(.565,.615,g1*.72+fbm(u*.9+9.)*.28+shut*.05); float flWet=max(puddle,pw*.95); A*=1.-.46*flWet; G=mix(G,.985,flWet); Rgh=mix(Rgh,.055,flWet); CC=max(CC,flWet*.96); M*=1.-flWet*.45; Nn=normalize(mix(Nn,n,flWet*.94)); Wet=max(Wet,flWet); }
#ifndef LITE
  if(Wet>.22&&pw>.15){ vec2 rip=vec2(sin(p.x*5.2+uTime*1.9+p.z*2.1),cos(p.z*4.8-uTime*1.6+p.x*1.9))*.016*Wet*pw; Nn=normalize(Nn+(fl?vec3(rip.x,0.,rip.y):vec3(rip.x,rip.y*.5,rip.y))); }
#endif
  G=clamp(max(G,max(1.-Rgh,max(CC,Wet)*.92)),0.,1.); }`;
export const PU = { uP: { value: [0,1,2,3].map(() => new T.Vector4(1,0,1,0)) }, uPh: { value: [0,1,2,3].map(() => new T.Vector2(0,1)) } };
const wallVS = `attribute vec4 aN,aC; varying vec3 vN; varying vec4 vC; flat varying float vM; varying highp vec2 vMs; void main(){ vec4 p=modelMatrix*vec4(position/1024.,1.); vW=p.xyz; vN=aN.xyz; vM=floor(aN.w*127.+.5); vMs=vec2(vM,vM*vM); vC=vec4(aC.rgb*aC.rgb*6.,aC.a); gl_Position=projectionMatrix*viewMatrix*p; }`;
const wallFS = `varying vec3 vN; varying vec4 vC; flat varying float vM; varying highp vec2 vMs; ${SURF}
// a triangle can lie across two materials. From m and m*m blended over it, the other one and how far away it is follow, so the seam is a clean line and not saw teeth
float side(){ highp float a=vM,d=vMs.x-a; if(abs(d)<.004) return a; highp float b=floor((vMs.y-a*a)/d-a+.5); return b<0.||b>60.||abs(b-a)<.5||d/(b-a)<.5?a:b; }
void main(){ surface(side(),vW,normalize(vN),vC.a); vec3 c=shade(vC.rgb,vC.a); gl_FragColor=vec4(fog(c),1.-clamp(G,0.,1.)*exp(-length(cameraPosition-vW)*.018)); }`;
const wallM = mk(wallVS, wallFS, PU);
wallM.userData = { ...(wallM.userData || {}), shared: true };
// four values a vertex, in steps of four bytes: any other size gets converted by the graphics driver in the middle of play
export const four = (a, w) => { const n = a.length/3, o = new a.constructor(n*4); for (let i = 0, j = 0, k = 0; i < n; i++) { o[k++] = a[j++]; o[k++] = a[j++]; o[k++] = a[j++]; o[k++] = w ? w[i] : 0; } return o; };
export const rewall = (g, mat) => { const a = g.attributes.aN; for (let i = 0; i < mat.length; i++) a.array[i*4+3] = mat[i]; a.needsUpdate = g.attributes.aC.needsUpdate = true; };
export function blockMesh(b, r) { const g = new T.BufferGeometry(); const p4 = r.pos4 || four(r.pos), n4 = r.nor4 || four(r.nor, r.mat); g.setAttribute('position', new T.BufferAttribute(p4, 4)); g.setAttribute('aN', new T.BufferAttribute(n4, 4, true)); g.setAttribute('aC', new T.BufferAttribute(r.col, 4, true)); g.setIndex(new T.BufferAttribute(r.idx, 1)); if (r.bounds) { g.boundingBox = new T.Box3(new T.Vector3(...r.bounds.min), new T.Vector3(...r.bounds.max)); g.boundingSphere = new T.Sphere(new T.Vector3(...r.bounds.center), r.bounds.radius); } const m = new T.Mesh(g, wallM); m.position.set(b[0]*12, b[1]*12, b[2]*12); m.updateMatrix(); m.matrixAutoUpdate = false; m.frustumCulled = false; m.userData.still = 1; m.userData.gpuBytes = r.gpuBytes || (p4.byteLength + n4.byteLength + r.col.byteLength + r.idx.byteLength); return m; }
// the glowing panels in the ceilings of one block
const kept = {}, once = (k, f) => kept[k] ||= f();
const panelG = new T.BoxGeometry(1,1,1); export function panelMesh(all) { const list = all.filter(l => !l[7]); const m = new T.InstancedMesh(panelG, once('panel', () => mk(`attribute vec3 aK; varying vec3 vK; varying vec2 vQ; void main(){ vK=aK; vec4 p=instanceMatrix*vec4(position,1.); vW=p.xyz; vQ=position.xz; gl_Position=projectionMatrix*viewMatrix*p; }`, `varying vec3 vK; varying vec2 vQ; void main(){ vec2 a=abs(vQ); float e=smoothstep(.5,.42,max(a.x,a.y)); gl_FragColor=vec4(fog(vK*(.35+.65*e)*(zone()*.99+.01)),1.); }`)), list.length), o = new T.Matrix4(), k = new Float32Array(list.length*3); list.forEach((l, i) => { m.setMatrixAt(i, o.compose(new T.Vector3(l[0],l[1]-.03,l[2]), new T.Quaternion(), new T.Vector3(l[3]*1.25,.09,l[4]*1.25))); const c = [[1,.72,.45],[.80,.93,1],[1,.30,.12],[.68,.42,1],[.97,.99,1],[.42,1,.55],[1,.72,.28],[.40,.92,1]][l[6]] || [1,1,1]; k.set(c.map(v => v*(.5+1.5*Math.min(1.3,l[5]))), i*3); }); m.geometry = panelG.clone(); m.geometry.setAttribute('aK', new T.InstancedBufferAttribute(k, 3)); m.computeBoundingSphere(); m.userData.still = 1; return m; }
// ================================================================ water. Drawn after everything solid, so it can bend and mirror what is really there.
const SCENE = `
uniform sampler2D tCol,tDep; uniform vec2 uRes,uNF; uniform vec4 uVP; varying vec4 vP; varying float vZ;
float lin(float d){ float z=d*2.-1.; return 2.*uNF.x*uNF.y/(uNF.y+uNF.x-z*(uNF.y-uNF.x)); }
float depthAt(vec2 uv){ return lin(texture2D(tDep,uv).x); }
vec2 clampVP(vec2 uv){ vec2 a=uVP.xy/uRes,b=(uVP.xy+uVP.zw)/uRes,e=1.5/uRes; return clamp(uv,a+e,b-e); }
void hideBehind(){ if(depthAt(gl_FragCoord.xy/uRes)<vZ-.02) discard; }
uniform mat4 projectionMatrix,viewMatrix;
// follow the mirrored ray through the picture until it meets something
vec4 mirror(vec3 p,vec3 r){ vec3 vp=(viewMatrix*vec4(p,1.)).xyz, vr=mat3(viewMatrix)*r; float t=.25,st=.35; for(int i=0;i<MS;i++){ vec3 q=vp+vr*t; if(q.z>-.1) break; vec4 c=projectionMatrix*vec4(q,1.); vec2 s=c.xy/c.w*.5+.5; if(s.x<0.||s.x>1.||s.y<0.||s.y>1.) break; vec2 uv=(uVP.xy+s*uVP.zw)/uRes; float d=depthAt(uv); float df=-q.z-d; if(df>0.&&df<st*2.2+.4){ vec2 e=smoothstep(vec2(0.),vec2(.12),s)*smoothstep(vec2(0.),vec2(.12),1.-s); return vec4(min(texture2D(tCol,uv).rgb,vec3(4.)),e.x*e.y); } t+=st; st*=MG; } return vec4(0.); }
vec3 through(vec3 N,float k,out float th){ vec2 uv=gl_FragCoord.xy/uRes; th=max(0.,depthAt(uv)-vZ); vec2 o=(mat3(viewMatrix)*N).xy*k*min(1.,th*1.2)/max(1.,vZ*.35); vec2 u2=clampVP(uv+o); float d2=depthAt(u2); if(d2<vZ) u2=uv; else th=d2-vZ; return texture2D(tCol,u2).rgb; }
`;
const VS = (body, attrs = '') => `${attrs} varying vec4 vP; varying float vZ; void main(){ vec3 pos=position; ${body} vW=pos; vec4 mv=viewMatrix*vec4(pos,1.); vZ=-mv.z; gl_Position=projectionMatrix*mv; }`;
const wmat = (vs, fs, extra) => mk(vs, SCENE.replace('uniform mat4 projectionMatrix,viewMatrix;', 'uniform mat4 projectionMatrix;') + fs, extra, { side: T.DoubleSide });
const poolVS = VS('vL=aL; pos.y+=.045*sin(pos.x*1.1+uTime*1.6)+.038*sin(pos.z*1.4-uTime*1.3)+.018*sin((pos.x+pos.z)*2.1+uTime*2.1);', 'attribute vec3 aL; varying vec3 vL;');
const poolFS = `varying vec3 vL; 
      float wave(vec2 p){ float t=uTime; float w=texture2D(tF,(p*.62+vec2(t*.22,t*.12))/64.).r*.54+texture2D(tF,(p*1.12+vec2(-t*.19,t*.27)+9.)/64.).r*.36;
#ifndef LITE
        w+=texture2D(tF,(p*2.35+vec2(t*.31,-t*.24)+19.)/64.).r*.16;
#endif
        return w; }
      void main(){ hideBehind(); vec2 p=vW.xz; float e=.045+vZ*.004; float h=wave(p); float amp=.40; vec3 N=normalize(vec3((h-wave(p+vec2(e,0.)))/e*amp,1.,(h-wave(p+vec2(0.,e)))/e*amp)); vec3 V=normalize(cameraPosition-vW); if(V.y<0.) N=-N; N=normalize(mix(N,vec3(0.,sign(N.y),0.),smoothstep(16.,78.,vZ)*.68)); float z=zone(); vec3 L=night(vL)+.01*z;
        float th; vec3 b=through(N,.125,th);
        float c1=ns(p*1.45+vec2(uTime*.48,-uTime*.36)), c2=ns(p*1.68+vec2(-uTime*.42,uTime*.52)+7.); float ca=pow(max(0.,1.-abs(c1-c2)),10.)*smoothstep(.04,.35,th)*exp(-th*.34); b+=L*vec3(.32,.56,.62)*ca*.55;
        vec3 ab=exp(-th*vec3(.58,.13,.085)*1.45); vec3 shallow=vec3(.014,.145,.160), deep=vec3(.006,.055,.095); vec3 tint=mix(shallow,deep,clamp(th*.24,0.,1.));
        vec3 c=b*ab+tint*L*(1.-ab.r)*.56; float F=.025+.975*pow(1.-max(0.,dot(N,V)),5.); vec3 r=reflect(-V,N); r.y=abs(r.y); vec4 m=F>.035?mirror(vW,r):vec4(0.); vec3 sky=L*(mix(vec3(.40,.49,.52),uGiSky*.54,.45)+uGiSky*.48*smoothstep(.28,1.,r.y)); c=mix(c,mix(sky,m.rgb,m.a),F); c+=dyn(N)*.16;
        float glint=pow(max(0.,r.y),210.)*1.85+pow(max(0.,r.y),44.)*.22; c+=L*vec3(.88,.97,1.)*glint;
        float edge=1.-smoothstep(.0,.17,th); float foam=smoothstep(.42,.64,h+.08*sin(p.x*3.+p.y*2.4+uTime*2.2)); c=mix(c,(L*.88+.003)*vec3(.92,.98,1.),edge*foam*.68); c=mix(b,c,smoothstep(.0,.08,th)); gl_FragColor=vec4(fog(c),1.); }`;
export function pool(scene, p, lightAt, falls = [], mir = 0) { const w = p.x[1]-p.x[0], d = p.z[1]-p.z[0], fine = Math.max(1.2, Math.sqrt(w*d/900)), g = new T.PlaneGeometry(w-.02, d-.02, Math.ceil(w/fine), Math.ceil(d/fine)).rotateX(-Math.PI/2).translate(p.x[0]+w/2, p.y, p.z[0]+d/2), a = g.attributes.position, L = new Float32Array(a.count*3), o = [0,0,0]; for (let i = 0; i < a.count; i++) { lightAt(a.getX(i), a.getY(i)+.6, a.getZ(i), o); L.set(o, i*3); }
    g.setAttribute('aL', new T.BufferAttribute(L, 3)); const M = new T.Mesh(g, once('pool', () => wmat(poolVS, poolFS))); M.userData.still = 1; scene.add(M); }
// running water: a clear, moving sheet with streaks of white water
const flowFS = `varying vec3 vS,vL,vT,vB2; varying vec3 vN2; uniform float uKind; uniform float uFall;
    float hh(vec2 q){ if(uFall>.5) q=vec2(q.x*.35,q.y*1.6); float w=texture2D(tF,q*vec2(.62,2.3)/64.).r*.60+texture2D(tF,(q*vec2(1.75,5.6)+8.)/64.).r*.30;
#ifndef LITE
      w+=texture2D(tF,(q*vec2(3.6,10.2)+17.)/64.).r*.14;
#endif
      return w; }
    void main(){ hideBehind(); float s=vS.x,x=vS.y,ed=vS.z; float sp=uFall>.5?7.5:8.5; vec2 q=vec2(s-uTime*sp+.35*sin(x*1.7+s*.4),x*1.15+.16*sin(s*.55-uTime*1.9));
      if(uKind>1.5){ vec3 l=lava(vec2(s*.55-uTime*(uFall>.5?2.6:3.4),x*1.1)); float a=smoothstep(1.,.86,ed+.1*ns(vec2(s*1.3-uTime*2.,x))); if(a<.35) discard; gl_FragColor=vec4(fog(l*1.08),1.); return; }
      float h=hh(q),e=.045; float dx=(hh(q+vec2(e,0.))-h)/e, dy=(hh(q+vec2(0.,e))-h)/e; vec3 V=normalize(cameraPosition-vW); vec3 N0=normalize(vN2); if(dot(N0,V)<0.) N0=-N0; vec3 N=normalize(N0-vT*dx*.44-vB2*dy*.36); float z=zone(); vec3 L=night(vL)+.012*z; float th; vec3 b=through(N,.165,th); float body=(uFall>.5?.92:.58)*(1.-ed*ed*.35);
      float ca=pow(1.-abs(ns(q*1.6)-ns(q*1.9+5.)),9.)*.34; b+=L*vec3(.30,.58,.66)*ca;
      vec3 c=b*exp(-vec3(.58,.13,.09)*body)+vec3(.012,.108,.128)*L*body*.78; float F=.025+.975*pow(1.-max(0.,dot(N,V)),5.); vec3 r=reflect(-V,N); vec4 m=F>.035?mirror(vW,r):vec4(0.); vec3 sky=L*(vec3(.40,.48,.52)+.52*pow(max(0.,r.y),3.)); c=mix(c,mix(sky,m.rgb,m.a*.8),F); c+=L*vec3(.90,.98,1.)*(pow(max(0.,dot(N,normalize(V+vec3(0.,1.,0.)))),85.)*1.25+pow(max(0.,r.y),160.)*.65)+dyn(N)*.15;
      float str=ns(vec2(s*.42-uTime*sp*.42,x*5.5)),bub=fbm(vec2(s*2.4-uTime*sp*2.1,x*5.)); if(uFall>.5){ str=fbm(vec2(x*3.2,s*.16-uTime*1.05))*.55+fbm(vec2(x*8.5+3.,s*.30-uTime*2.1))*.45; bub=fbm(vec2(x*2.2,s*1.1-uTime*6.)); } float w=uFall>.5?smoothstep(.36,.75,str*.8+bub*.2)*.86+.06:smoothstep(.66,.88,str*.48+h*.46+bub*.22)*.86; w=max(w,smoothstep(.82,1.,ed+.22*(bub-.5))*.85); w*=.58+.62*bub; c=mix(c,(L*.88+.003)*vec3(.92,.98,1.),clamp(w,0.,.92)); 
      if(ed>.985) discard; gl_FragColor=vec4(fog(c),1.); }`;
const flowVS = VS('vS=aS; vL=aL; vT=aT; vB2=aB; vN2=normal; pos+=normal*(sin(aS.x*1.9-uTime*9.)*.035+sin(aS.x*.8-uTime*5.+aS.y)*.045)*(1.-aS.z);', 'attribute vec3 aS,aL,aT,aB; varying vec3 vS,vL,vT,vB2,vN2;');
export const ribbon = (scene, rows, kind, fall) => { const P=[],N=[],S=[],Lx=[],Tt=[],Bb=[],I=[]; const m = rows[0].length; rows.forEach((r, i) => r.forEach((v, j) => { P.push(...v.p); N.push(...v.n); S.push(...v.s); Lx.push(...v.l); Tt.push(...v.t); Bb.push(...v.b); if (i && j) { const a = (i-1)*m+j-1, b = a+m; I.push(a,b,a+1,b,b+1,a+1); } })); const g = new T.BufferGeometry(), f = (k, a) => g.setAttribute(k, new T.Float32BufferAttribute(a, 3)); f('position',P); f('normal',N); f('aS',S); f('aL',Lx); f('aT',Tt); f('aB',Bb); g.setIndex(I); const M = new T.Mesh(g, once('flow'+kind+fall, () => wmat(flowVS, flowFS, { uKind: { value: kind }, uFall: { value: fall } }))); M.userData.still = 1; g.computeBoundingSphere(); g.boundingSphere.radius += 1; scene.add(M); };
export function fall(scene, f, lightAt) { const H = f.p[1]-f.y, v0 = 2.6, side = [f.d[2],0,-f.d[0]], tt = Math.sqrt(2*H/12), rows = []; for (let i = 0; i <= 26; i++) { const t = tt*i/26, y = f.p[1]-6*t*t, o = v0*t*(1-.25*t/tt)-.6, len = Math.hypot(1, 0)*(6*t*t+v0*t), vy = -12*t, L = Math.hypot(v0, vy), dir = [f.d[0]*v0/L, vy/L, f.d[2]*v0/L], n = [f.d[0]*-dir[1], Math.hypot(dir[0],dir[2]), f.d[2]*-dir[1]], r = []; const l = lightAt(f.p[0]+f.d[0]*(o+1), y, f.p[2]+f.d[2]*(o+1), []); for (let j = 0; j <= 10; j++) { const u = j/5-1, w = f.w/2*(1+.12*t); r.push({ p: [f.p[0]+f.d[0]*(o+.25*(1-u*u)*Math.min(1,t*2))+side[0]*u*w, y, f.p[2]+f.d[2]*(o+.25*(1-u*u)*Math.min(1,t*2))+side[2]*u*w], n, s: [len, u*w, Math.abs(u)], l, t: dir, b: side }); } rows.push(r); } ribbon(scene, rows, f.lava ? 2 : 0, 1); }
export function slideWater(S, lightAt) { const g = new T.Group(), rows = [], lt = along(S, lightAt); let l; for (let i = 0; i < S.n; i++) { l = lt(i).map(v => v*.42+(S.open[i] ? 0 : .10)); const r = []; for (let j = 0; j <= 12; j++) { const born = S.last ? 1+.25*Math.max(0, 1-(S.n-1-i)/8) : S.first ? Math.min(1, (i+.6)/7) : 1, th = (-.92+1.84*j/12)*(.25+.75*born), q = R-.02-(.08+.10*Math.cos(th*1.6))*born, s = Math.sin(th), c = -Math.cos(th), n = [0,1,2].map(k => -(S.B[i][k]*s+S.N[i][k]*c)); r.push({ p: [0,1,2].map(k => S.C[i][k]-n[k]*q), n, s: [i*.5, th*(R-.16), Math.abs(j/6-1)], l, t: S.T[i], b: [0,1,2].map(k => S.B[i][k]*Math.cos(th)+S.N[i][k]*Math.sin(th)) }); } rows.push(r); } ribbon(g, rows, 0, 0); return g.children[0]; }
export function lavaPool(p) { const w = p.x[1]-p.x[0], d = p.z[1]-p.z[0], sw = Math.min(14, Math.max(2, Math.ceil(w/2.6))), sd = Math.min(14, Math.max(2, Math.ceil(d/2.6))), g = new T.PlaneGeometry(w, d, sw, sd).rotateX(-Math.PI/2).translate(p.x[0]+w/2, p.y, p.z[0]+d/2); const M = new T.Mesh(g, once('lava', () => wmat(VS('pos.y+=.028*sin(pos.x*.72+uTime*.95)*cos(pos.z*.65-uTime*.78);'), `void main(){ hideBehind(); vec3 V=normalize(cameraPosition-vW); vec2 par=V.xz/max(.25,V.y)*.05; vec3 l=lava(vW.xz*.85-par); float heatRim=pow(1.-max(0.,V.y),3.2)*(.68+.32*sin(uTime*1.8+vW.x*.35+vW.z*.35)); l+=vec3(.45,.11,.015)*heatRim; gl_FragColor=vec4(fog(l),1.); }`))); M.userData.still = 1; return M; }
// a window: hardly there, until the light of the room slides over it
export function paneMesh(b, tint) { const w = b.map(Number), x = w[1]-w[0] > w[5]-w[4], q = new T.PlaneGeometry(x ? w[1]-w[0] : w[5]-w[4], w[3]-w[2]); if (!x) q.rotateY(Math.PI/2); q.translate((w[0]+w[1])/2, (w[2]+w[3])/2, (w[4]+w[5])/2); const M = new T.Mesh(q, mk('varying vec3 vN; void main(){ vW=position; vN=normal; gl_Position=projectionMatrix*viewMatrix*vec4(position,1.); }', 'varying vec3 vN; uniform vec3 uTint; void main(){ vec3 V=normalize(cameraPosition-vW); float fr=.035+.9*pow(1.-abs(dot(V,vN)),4.); vec2 p=vec2(vW.x+vW.z,vW.y); float s=smoothstep(.62,.8,fbm(vec2(p.x*.6+p.y*.5,p.y*.25)))*.05+smoothstep(.55,.9,fbm(p*3.))*.02; gl_FragColor=vec4(uTint*zone()*(fr*.55+s),1.); }', { uTint: { value: new T.Vector3(...tint) } }, { transparent: true, blending: T.AdditiveBlending, depthWrite: false, side: T.DoubleSide })); M.userData.still = 1; return M; }
// ================================================================ the pipes
const PIPE = [[.74,.77,.78],[.74,.77,.78],[.40,.43,.45],[.20,.21,.22],[.5,.5,.5]];
// what a pipe was made of when somebody built it: enamel, yellow and blue bath plastic, sea green, coral, bare steel. Darker the further down
const SKIN = [[1,1,1],[1.05,.80,.22],[.30,.62,1.05],[.42,.92,.78],[1.05,.46,.36],[.62,.66,.70]], skinOf = S => { if (!S.id || S.id === 'main') return 0; let h = 7; for (const c of S.id) h = (h*31+c.charCodeAt(0))%9973; return h%SKIN.length; };
// where a pipe ends, or comes through a wall, somebody fitted a collar: a flange against the plaster, a rounded lip, a groove
const COLLAR = [[1.985,-.02],[1.985,.10],[2.02,.13],[2.10,.13],[2.13,.10],[2.13,.02],[2.34,.02],[2.36,0.],[2.36,-.03],[2.34,-.05],[2.02,-.05],[1.985,-.02]];
// the sides of an open trough come down towards its end, and its edge is rolled over so that it cuts nobody
const side = (S, i) => !S.open[i] ? Math.PI : S.last ? .98+.57*Math.min(1, (S.n-1-i)/9) : 1.55;
const along = (S, lightAt) => { const raw = []; for (let i = 0; i < S.n; i += 3) raw.push(lightAt(S.C[i][0], S.C[i][1]+(S.open[i] ? .9 : 0), S.C[i][2], [])); return i => { const c = i/3, o = [0,0,0]; let w = 0; for (let k = -4; k <= 4; k++) { const q = raw[Math.max(0, Math.min(raw.length-1, Math.round(c)+k))], g = Math.exp(-((Math.round(c)+k-c)**2)/6); w += g; for (let j = 0; j < 3; j++) o[j] += q[j]*g; } return o.map(v => v/w); }; };
export function slidePipe(S, lightAt, lvl) { const scene = new T.Group(); { const pos=[],nor=[],st=[],li=[],ix=[]; const seg=28; let l, base=0; const lt=along(S,lightAt);
    for (let i=0;i<S.n;i++) { l=lt(i).map(v=>v*.42); const op=side(S,i),o_=S.open[i]; for(let j=0;j<=seg;j++){ const e=j<3?j-3:j>seg-3?j-seg+3:0,u=(Math.min(seg-3,Math.max(3,j))-3)/(seg-6),a=o_?Math.abs(e):0,th=(-op+2*op*u)*(a>2?.965:1),q=R+(a===1?.045:a>1?.10:0),s=Math.sin(th),c=-Math.cos(th); for(let k=0;k<3;k++){const d=S.B[i][k]*s+S.N[i][k]*c,t=-S.B[i][k]*c+S.N[i][k]*s,z=Math.sign(e);pos.push(S.C[i][k]+d*q);nor.push(a===1?t*z:a>1?d*.7+t*z*.7:-d);} st.push(i*.5,th,o_?1:0); li.push(...l);} if(i) for(let j=0;j<seg;j++){const a=base-seg-1+j,b=base+j;ix.push(a,b,a+1,b,b+1,a+1);} base+=seg+1; }
    for (let i=0;i<S.n;i++) if (i>0&&!!S.open[i]!==!!S.open[i-1]) { const L0=lt(i).map(v=>v*.55), A=36; for (let q=0;q<COLLAR.length-1;q++) { const [r0,z0]=COLLAR[q],[r1,z1]=COLLAR[q+1],w=Math.hypot(r1-r0,z1-z0)||1,nr=(z1-z0)/w*-1,nz=(r1-r0)/w; for (let j=0;j<=A;j++) { const t=6.283185*j/A,c=Math.cos(t),e=Math.sin(t); for (const [r,z] of [[r0,z0],[r1,z1]]) { for (let k=0;k<3;k++) { const d=S.B[i][k]*e+S.N[i][k]*c; pos.push(S.C[i][k]+d*r+S.T[i][k]*z); nor.push(d*nr+S.T[i][k]*nz); } st.push(1+z*.3,t*2,2); li.push(...L0); } } for (let j=0;j<A;j++) { const a=base+j*2; ix.push(a,a+1,a+2,a+1,a+3,a+2); } base+=(A+1)*2; } }
    const g=new T.BufferGeometry(),f=(k,a)=>g.setAttribute(k,new T.Float32BufferAttribute(a,3)); f('position',pos);f('normal',nor);f('aS',st);f('aL',li);g.setIndex(ix);
    const M=new T.Mesh(g,once('pipe'+lvl+'.'+skinOf(S),()=>mk(`attribute vec3 aS,aL; varying vec3 vS,vL,vN; void main(){ vW=position; vN=normal; vS=aS; vL=aL; gl_Position=projectionMatrix*viewMatrix*vec4(position,1.); }`,`varying vec3 vS,vL,vN; uniform vec3 uCol; void main(){ vec3 V=normalize(cameraPosition-vW),n=normalize(vN); bool in_=dot(V,n)>0.; if(!in_) n=-n; float s=vS.x,z=zone(); float seam=smoothstep(.0,.035,abs(fract(s/3.)-.5)*3.); float fi=fbm(vec2(s*1.1,vS.y*2.4)); float stain=smoothstep(.45,.8,fbm(vec2(s*.35,vS.y*1.6)+5.)); bool col=vS.z>1.5; vec3 base=(col?vec3(.34,.35,.36)*(.7+.4*fi):uCol)*(.80+.3*fi)*mix(vec3(1.),vec3(.62,.60,.52),stain*.55)*mix(.35,1.,seam);
      float ring=vS.z<.5&&in_?smoothstep(.16,.08,abs(fract(s/14.)-.5)*14.):0.; vec3 L=night(vL)+dyn(n)+.01*z; if(vS.z<.5&&in_) L+=vec3(.62,.72,.78)*(.012+exp(-abs(fract(s/14.)-.5)*14.*.36)*.75)*(z*.95+.05); vec3 c=base*L; float fr=.04+.96*pow(1.-max(0.,dot(n,V)),5.); vec3 r=reflect(-V,n); c+=L*(fr*.8+.05*pow(max(0.,r.y),6.)); c+=vec3(1.7,1.9,2.)*ring*step(2.5,abs(vS.y))*(z*.97+.03);   gl_FragColor=vec4(fog(c),1.); }`,{uCol:{value:new T.Vector3(...PIPE[lvl].map((v,k)=>v*SKIN[skinOf(S)][k]))}},{side:T.DoubleSide}))); g.computeBoundingSphere(); scene.add(M);
  }
  scene.userData.still = 1; return scene; }
// machinery in the pipes: a circular saw on an arm that comes in through a slot, and a sluice gate jammed half shut
const OG = {}; const extr = (sh, d, b = .008) => new T.ExtrudeGeometry(sh, { depth: d, bevelEnabled: b > 0, bevelSize: b, bevelThickness: b, bevelSegments: 1, curveSegments: 28 });
export function obstacle(o) { const g = new T.Group(), m = entMat(); m.uniforms.uRough.value = .35; g.userData.m = m; const mesh = (k, f, to = g) => { const q = new T.Mesh(OG[k] ||= f(), m); to.add(q); return q; };
  if (o.t === 'saw') { const mv = g.userData.move = new T.Group(); g.add(mv);
    // the slot in the pipe wall and its worn steel guards, along the whole sweep
    const a0 = o.a-o.m-.16, a1 = o.a+o.m+.16, band = (r, w, d, c, z) => { const sh = new T.Shape(); sh.absarc(0, 0, r, a0-Math.PI/2, a1-Math.PI/2, false); sh.absarc(0, 0, r-d, a1-Math.PI/2, a0-Math.PI/2, true); return new T.Mesh(paint(extr(sh, w, 0).translate(0, 0, z-w/2), c), m); }; g.add(band(1.985, .11, .012, '#050505', 0), band(1.99, .05, .035, '#4d5154', .085), band(1.99, .05, .035, '#4d5154', -.085));
    const b = new T.Group(); mv.add(b); g.userData.blade = b; mesh('blade', () => { const sh = new T.Shape(), n = 48, R1 = .80; for (let i = 0; i < n; i++) { const a = i/n*6.2832, p = 6.2832/n; sh[i ? 'lineTo' : 'moveTo'](Math.cos(a)*R1, Math.sin(a)*R1); sh.lineTo(Math.cos(a+p*.12)*(R1+.055), Math.sin(a+p*.12)*(R1+.055)); sh.lineTo(Math.cos(a+p*.45)*(R1+.012), Math.sin(a+p*.45)*(R1+.012)); sh.lineTo(Math.cos(a+p*.62)*(R1-.035), Math.sin(a+p*.62)*(R1-.035)); } sh.closePath(); for (let i = 0; i < 6; i++) { const h = new T.Path(), a = i*1.0472; h.absarc(Math.cos(a)*.48, Math.sin(a)*.48, .045, 0, 6.2832, true); sh.holes.push(h); } return paint(extr(sh, .010, .003).translate(0, 0, -.005), '#a8adb0'); }, b); mesh('hub', () => model([['y',[0,0,0],[.30,.05,.30],'#5d6164',0,[1.57,0,0]],['y',[0,0,0],[.13,.11,.13],'#3a3d3f',0,[1.57,0,0]],...[0,1,2,3].map(i => ['y',[Math.cos(i*1.5708)*.10,Math.sin(i*1.5708)*.10,0],[.035,.075,.035],'#8b8f91',0,[1.57,0,0]])]), b);
    mesh('arm', () => model([['b',[0,.62,.10],[.13,1.35,.06],'#5a4a2c'],['b',[0,.62,-.10],[.13,1.35,.06],'#5a4a2c'],['b',[0,1.32,0],[.34,.30,.36],'#4a4d4f'],['y',[0,1.32,.30],[.24,.32,.24],'#3c3f41',0,[1.57,0,0]],['b',[0,1.05,0],[.20,.10,.26],'#6a6e70']]), mv); }
  else mesh('gate', () => { const sh = new T.Shape(); sh.moveTo(.10, -1.94); sh.absarc(0, 0, 1.95, -Math.PI/2+.05, Math.PI/2-.05, false); sh.lineTo(.10, 1.94); sh.closePath(); const p = extr(sh, .05, .006).translate(0, 0, -.025); const parts = model([['b',[.12,0,0],[.09,3.8,.16],'#3f4446'],...[-1.45,-.95,-.45,.05,.55,1.05,1.5].map(y => { const w = Math.sqrt(1.9*1.9-y*y)-.14; return ['b',[.14+w/2,y,-.07],[w,.055,.10],'#4a4f51']; }),['b',[.95,0,-.09],[.07,3.1,.09],'#4a4f51'],...[-1.2,-.7,-.2,.3,.8,1.3].flatMap(y => [.32,.66,1.25].filter(x => x*x+y*y < 3.1).map(x => ['s',[x,y,-.045],[.05,.05,.04],'#6d7274']))]); const q = paint(p, '#565b5d'), a = q.index ? q.toNonIndexed() : q, out = new T.BufferGeometry(); for (const k of ['position','normal','color','aE']) { const A = a.attributes[k], B = parts.attributes[k], z = new Float32Array(A.array.length+B.array.length); z.set(A.array); z.set(B.array, A.array.length); out.setAttribute(k, new T.BufferAttribute(z, A.itemSize)); } return out; });
  { const ring = new T.Mesh(OG.ring ||= paint(new T.TorusGeometry(1.97, .05, 8, 48), '#4a4f51'), m); if (o.t !== 'saw') g.add(ring); }
  return g; }
// ================================================================ things that move
const entVS = `attribute vec3 color; attribute float aE; varying vec3 vC,vN,vO; varying float vE; void main(){ vO=position; vC=color*color; vE=aE; vec4 p=modelMatrix*vec4(position,1.); vW=p.xyz; vN=mat3(modelMatrix)*normal; gl_Position=projectionMatrix*viewMatrix*p; }`;
const entFS = `varying vec3 vC,vN,vO; varying float vE; uniform vec3 uTint; uniform float uFlash,uRough; uniform vec4 uAura; void main(){ float lit=max(0.,vE),me=max(0.,-vE); vec3 n=normalize(vN),V=normalize(cameraPosition-vW); if(dot(n,V)<0.) n=-n; float a=fbm(vO.xy*5.+vO.z*3.),b=fbm(vO.zy*5.+vO.x*3.+9.); vec4 pb=texture2D(tPBR,vO.xy*1.6+vO.z*.7); n=normalize(n+(vec3(a,b,a*b*2.)-.5)*.75*(1.-lit)*uRough*(1.-me*.7)+vec3(pb.r-.5,pb.g-.5,0.)*.22*(1.-lit)); float z=zone(); float NoV=max(dot(n,V),.001), up=n.y*.5+.5, k=mix(.10,1.,up*up); float rgh=clamp(mix(.24,.88,uRough)*(1.-me*.72)+(pb.b-.5)*.14,.10,.96); vec3 F0=mix(vec3(.04),vC,me), F=F0+(max(vec3(1.-rgh),F0)-F0)*pow(1.-NoV,5.); vec3 giH=mix(uGiGround,uGiSky,smoothstep(.08,.92,up)); vec3 L=uTint*z; vec3 diff=vC*(1.-me)*mix(1.,.64+.72*a*b*2.,uRough)*pb.a*(L*mix(vec3(k*1.32),giH*1.12,.45)+dyn(n)+.0012); vec3 r=reflect(-V,n); vec3 env=L*(mix(uGiGround*.34,uGiSky*1.26,smoothstep(-.3,.92,r.y))+uGiSky*.75*smoothstep(.55,.98,r.y)*(1.-rgh*.7)); vec3 H=normalize(normalize(vec3(.35,.88,.25))+V); float NoH=max(dot(n,H),0.), a2=max(rgh*rgh*rgh*rgh,1e-4), dG=NoH*NoH*(a2-1.)+1.; float ggx=a2/(3.14159*max(dG*dG,1e-4)); vec3 c=diff+env*F*mix(1.15,.16,rgh)+L*F*ggx*.18; if(me>0.){ c+=vC*dyn(r)*1.35*me; } c+=vC*vC*1.5*lit*lit; if(uAura.w>.001){ float ar=pow(1.-NoV,2.1); float veins=smoothstep(.45,.82,fbm(vO.xy*3.2+vec2(0.,uTime*.8))); c+=uAura.rgb*uAura.w*(.15+1.35*ar+.45*veins); } c+=uFlash*vec3(2.4,.5,.3); gl_FragColor=vec4(fog(c),1.); }`;
export const entMat = () => mk(entVS, entFS, { uTint: { value: new T.Vector3(.6,.6,.6) }, uFlash: { value: 0 }, uRough: { value: .12 }, uAura: { value: new T.Vector4(0,0,0,0) } }, { side: T.DoubleSide });
// things made of something: the same surfaces, lamps and shine as the walls. aE says which: over 2.5 a surface of the place (60 brass, 61 painted steel, 62 wood, 63 rubber, 64 frosted glass),
// 0 plain and matt, under 0 bare metal, up to 2 a lamp
const stuffVS = `attribute vec3 color,aT; attribute float aE; varying vec3 vC,vN,vO,vT; flat varying float vE; void main(){ vO=position; vC=color; vT=aT; vE=aE; vec4 p=modelMatrix*vec4(position,1.); vW=p.xyz; vN=mat3(modelMatrix)*normal; gl_Position=projectionMatrix*viewMatrix*p; }`;
const stuffFS = `varying vec3 vC,vN,vO,vT; flat varying float vE; uniform vec3 uTint; uniform float uFlash,uRough,uHeld; ${SURF}
void main(){ vec3 lit0=uTint+vT; vec3 n=normalize(vN),a=abs(n); if(dot(n,cameraPosition-vW)<0.) n=-n; vec2 u=a.y>a.x&&a.y>a.z?vO.xz:a.x>a.z?vO.zy:vO.xy; float v=fbm(u*.8+3.),f=fbm(u*5.+1.),f2=fbm(u*19.); vec4 pb=pbrS(u*1.25); float mr=pb.b-.5, mc=pb.a; E=vec3(0.); Nn=n; Ng=n; M=0.; Rgh=.58; CC=0.; Cav=mix(.84,1.,mc); Wet=0.; int m=int(vE+.5);
  if(vE>99.5) laid(vE-100.,vO,n); else if(vE>2.5&&m<60) laid(vE,vO,n);
  else if(m==60){ A=vec3(.56,.38,.13)*(.66+.48*f); A=mix(A,vec3(.12,.09,.045),smoothstep(.55,.8,v*.6+f2*.4)*.65); G=.92-.32*f2; M=.94; Rgh=clamp(.20+.26*f2+mr*.08,.10,.52); CC=.12; Nn=normalize(n+(vec3(f,f2,v)-.5)*.09); }
  else if(m==61){ float run=fbm(vec2(u.x*7.,u.y*.55)+5.),chip=smoothstep(.70,.72,f*.40+f2*.40+v*.30),rust=smoothstep(.60,.78,run*.7+v*.35); A=vC*(.74+.34*v+.10*f2); A=mix(A,A*vec3(.52,.36,.25),rust*.75); A=mix(A,mix(vec3(.16,.15,.145),vec3(.17,.062,.022),smoothstep(.4,.6,f)),chip); G=mix(.54,.28,max(chip,rust)); M=mix(.12,.84,chip)*(1.-rust*.85); Rgh=clamp(mix(.32,.74,max(chip,rust))+mr*.10,.16,.92); CC=.30*(1.-max(chip,rust)); Nn=normalize(n+(vec3(f2,f,f2)-.5)*(.045+.16*chip)); }
  else if(m==62){ float w=fbm(vec2(u.x*2.1,u.y*.16)+7.),g=fbm(vec2(u.x*34.,u.y*1.1)+w*3.),r=.5+.5*sin((u.x*9.+w*13.+f*.6)*3.1); A=vC*(.52+.42*g+.34*r*w+.22*v); A*=1.-.50*smoothstep(.62,.70,g*.7+f2*.3); G=.26+.14*r; M=0.; Rgh=clamp(.64-.16*r+mr*.12,.38,.90); CC=.08; Cav=mix(.78,1.,mc); Nn=normalize(n+(vec3(g,f2*.4,g)-.5)*.24); }
  else if(m==63){ A=vec3(.020,.020,.022)*(.7+.6*f2); G=.18; M=0.; Rgh=.84; Cav=mix(.82,1.,mc); Nn=normalize(n+(vec3(f2,f,f2)-.5)*.12); }
  else if(m==65){ A=mix(vec3(.035,.095,.028),vec3(.13,.21,.055),clamp(f*.7+v*.5,0.,1.))*(.75+.5*f2); A=mix(A,vec3(.30,.20,.07),smoothstep(.62,.85,f)*.6); G=.34; M=0.; Rgh=.76; } else if(m==64){ A=vec3(.42,.54,.54)*(.72+.35*v)*(.85+.15*step(.5,fract(u.x*14.))); G=.82; M=.04; Rgh=.22; CC=.82; Nn=normalize(n+(vec3(sin(u.x*88.)*.09,f2-.5,0.))*.35); E=lit0*vec3(.10,.125,.125); }
  else { A=vC*(.80+.22*v+.14*f2); G=vE<0.?.92:.26; M=vE<0.?.92:0.; Rgh=clamp((vE<0.?.22:.72)+mr*.10,.10,.92); Nn=normalize(n+(vec3(f2,f,f2)-.5)*(vE<0.?.05:.09)); if(vE>0.) E=vC*vE*vE*1.7; }
  Wet=max(Wet,clamp(G*.32*uGiRoom.w,0.,.50)*(1.-uHeld));
  float up=n.y*.5+.5; vec3 L=lit0*mix(.44,1.18,up); if(uHeld>.5) L=lit0*(.30+.75*up+.95*max(0.,dot(n,normalize(vec3(.55,.62,-.56))))); inHand=uHeld; /* in your own hands: it is as light there as where you stand */ vec3 c=shade(L,1.); if(uHeld>.5&&(vE<0.||m==60||m==61)){ vec3 V=normalize(cameraPosition-vW),r=reflect(-V,n); float h=r.y*.8+r.x*.25,e=.05+.55*smoothstep(-.1,.75,h)+1.5*smoothstep(.62,.72,h)*(1.-smoothstep(.78,.9,h))+.45*smoothstep(-.52,-.44,h)*(1.-smoothstep(-.36,-.25,h)); float fr=pow(1.-max(0.,dot(n,V)),4.); c=A*lit0*(.22+.35*up)+lit0*mix(A*1.6+.03,vec3(1.),fr*.7)*e*(.75+.5*f)*(m==61?.35:1.); } c+=uFlash*vec3(2.4,.5,.3); gl_FragColor=vec4(fog(c),uHeld>.5?1.:1.-clamp(max(G,max(1.-Rgh,CC*.9)),0.,1.)); }`;
export const stuffMat = () => mk(stuffVS, stuffFS, { ...PU, uTint: { value: new T.Vector3(.6,.6,.6) }, uFlash: { value: 0 }, uRough: { value: 1 }, uHeld: { value: 0 } });
export function paint(g, col, e = 0) { const n = g.attributes.position.count, c = new T.Color(col), a = new Float32Array(n*3), q = new Float32Array(n).fill(e); for (let i = 0; i < n; i++) a.set([c.r,c.g,c.b], i*3); g.setAttribute('color', new T.BufferAttribute(a, 3)); g.setAttribute('aE', new T.BufferAttribute(q, 1)); return g; }
const SH = { b: s => { const m = Math.min(...s.map(Math.abs)), q = softBox(...s.map(Math.abs), Math.min(.09, m*.32), 9, 2), g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(q.pos, 3)); g.setAttribute('normal', new T.Float32BufferAttribute(q.nor, 3)); g.setIndex(q.idx); return g; }, s: () => new T.SphereGeometry(.5,22,16), c: () => new T.CapsuleGeometry(.5,.0001,6,16), y: () => new T.CylinderGeometry(.5,.5,1,18), k: () => new T.LatheGeometry([[0,.5],[.05,.47],[.16,.25],[.32,-.1],[.45,-.42],[.4,-.5],[0,-.5]].map(p => new T.Vector2(...p)).reverse(), 14), t: () => new T.TorusGeometry(.5,.14,10,26) };
SH.o = () => new T.TorusGeometry(.5,.022,6,40);
// a body drawn along a bent line: at each point [x,y,z, half wide, half high]. Stocks, fingers, arms: everything that no box is like. `q` 2 is round, more is squarer
export const loft = (P, q = 2.3, seg = 14) => () => { const V = P.map(p => new T.Vector3(p[0], p[1], p[2])), curve = new T.CatmullRomCurve3(V, false, 'centripetal'), n = (P.length-1)*5, pos = [], idx = [], S = new T.Vector3(1,0,0), Tn = new T.Vector3(), H = new T.Vector3(), at = (i, k) => { const t = i/n*(P.length-1), j = Math.min(P.length-2, t|0), f = t-j, e = f*f*(3-2*f); return P[j][k]+(P[j+1][k]-P[j][k])*e; };
  const L = curve.getLength(), rows = []; for (const e of [-1,-.92,-.7,-.38]) rows.push([0, e]); for (let i = 0; i <= n; i++) rows.push([i, 0]); for (const e of [.38,.7,.92,1]) rows.push([n, e]); curve.getTangent(0, Tn); if (Math.abs(Tn.x) > .8) S.set(0,0,1);
  for (const [i, e] of rows) { const t = i/n, c = curve.getPoint(t); curve.getTangent(t, Tn).normalize(); S.addScaledVector(Tn, -S.dot(Tn)).normalize(); H.crossVectors(Tn, S); const a = at(i, 3), b = at(i, 4), k = Math.sqrt(Math.max(0, 1-e*e)), r = Math.min(a, b)*.7; c.addScaledVector(Tn, e*r); for (let j = 0; j < seg; j++) { const w = j/seg*6.28318, x = Math.cos(w), y = Math.sin(w), f = Math.pow(Math.abs(x)**q+Math.abs(y)**q, -1/q); pos.push(c.x+(S.x*x*a+H.x*y*b)*f*k, c.y+(S.y*x*a+H.y*y*b)*f*k, c.z+(S.z*x*a+H.z*y*b)*f*k); } }
  for (let i = 0; i+1 < rows.length; i++) for (let j = 0; j < seg; j++) { const a = i*seg+j, b = i*seg+(j+1)%seg, c = a+seg, d = b+seg; idx.push(a,b,c, b,d,c); } const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals(); return g; };
export function model(parts) { const P=[],Nn=[],C=[],E=[]; for (const [s0,p,sc,col,e=0,r=[0,0,0]] of parts) { const s = s0 === 'c' ? 'y' : s0; let g = paint(typeof s === 'function' ? s() : SH[s](sc), col, e); g.applyMatrix4(new T.Matrix4().compose(new T.Vector3(...p), new T.Quaternion().setFromEuler(new T.Euler(...r)), s === 'b' ? new T.Vector3(1,1,1) : new T.Vector3(...sc))); g = g.toNonIndexed(); P.push(g.attributes.position.array); Nn.push(g.attributes.normal.array); C.push(g.attributes.color.array); E.push(g.attributes.aE.array); }
  const j = A => { const o = new Float32Array(A.reduce((n, a) => n+a.length, 0)); let k = 0; for (const a of A) { o.set(a, k); k += a.length; } return o; }; const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(j(P),3)); g.setAttribute('normal', new T.BufferAttribute(j(Nn),3)); g.setAttribute('color', new T.BufferAttribute(j(C),3)); g.setAttribute('aE', new T.BufferAttribute(j(E),1)); return g; }
const cache = {}; const geo = (k, f) => cache[k] ||= model(f());
export function rig(parts, m = entMat()) { const o = new T.Group(); o.userData = { m, j: {} }; for (const k in parts) { const [key, at, f] = parts[k], q = new T.Mesh(geo(key, f), m); q.position.set(...at); o.add(q); o.userData.j[k] = q; } return o; }
const INK = '#14131a', BONE = '#b5a685', AU = '#a37a36', V1 = '#5a1d9c', V2 = '#c46bff';
const IRON = '#5b5650', WOOD = '#4a2c18', BRASS = '#8a6630';
const barrel = (x, y, z, r, l, c = IRON) => ['y',[x,y,z],[r,l,r],c,0,[1.57,0,0]];
const ST = '#565c61', DK = '#1b1d20', WN = '#4a2a15', GR = '#17181a', M1 = -1, P1 = 61, W1 = 62, R1 = 63; // polished steel, dark steel, walnut, rubber; and what each is made of
const tube = (x, y, z, r, l, c, e = M1) => ['y',[x,y,z],[r,l,r],c,e,[1.5708,0,0]], O0 = [[0,0,0],[1,1,1]], bent = (P, col, e = 0, q) => [loft(P, q),...O0,col,e], LEATHER = '#2a1f18', CLOTH = '#23282a';
// a right hand closed round a grip at x y z that leans back by `lean`: a palm behind it, four fingers with their joints coming round the front, a thumb on the near side, a cuff and a sleeve
const glove = (x, y, z, s = 1, lean = .24) => { const c = Math.cos(lean), d = Math.sin(lean), on = P => P.map(([a, b, e, w, h]) => [x+a*s, y+(b*c-e*d)*s, z+(b*d+e*c)*s, w*s, h*s]);
  return [bent(on([[-.028,.070,-.040,.026,.030],[-.034,.035,-.048,.036,.044],[-.034,-.020,-.050,.038,.047],[-.026,-.075,-.052,.034,.040]]), LEATHER, 0, 2.6),
    ...[0,1,2,3].map(i => { const h = .036-i*.036, k = [1,1.05,1,.88][i], w = .0185*(i === 3 ? .9 : 1); return bent(on([[-.054,h+.004,-.030,w,w*1.02],[-.060,h+.002,.022*k,w*1.06,w*1.08],[-.034,h,.066*k,w*.98,w],[.012,h-.002,.072*k,w*1.02,w*1.02],[.046,h-.004,.046*k,w*.92,w*.94],[.050,h-.006,.012,w*.80,w*.84]]), LEATHER, 0, 2.2); }),
    bent(on([[-.022,.058,-.064,.022,.024],[.018,.074,-.056,.021,.022],[.046,.072,-.020,.019,.020],[.052,.064,.026,.016,.017]]), LEATHER, 0, 2.2),
    bent(on([[-.028,-.030,-.070,.044,.040],[-.022,-.070,-.115,.043,.036],[-.012,-.108,-.165,.046,.040]]), LEATHER, 0, 2.2),
    bent(on([[-.013,-.100,-.155,.056,.050],[-.008,-.122,-.185,.058,.052]]), '#15110e', 63, 2.2),
    bent(on([[-.008,-.118,-.180,.053,.048],[.004,-.180,-.265,.064,.058],[.020,-.260,-.375,.074,.068]]), CLOTH, 0, 2.1)]; };
// what teaches you to move: 0 boots with springs, 1 climbing hooks, 2 a burning stone in an iron cup, 3 a pack with two tanks
const RELIC = [
  () => [-.14,.14].flatMap(x => [['s',[x,.13,-.02],[.15,.17,.19],'#4a3020',0],['y',[x,.24,-.03],[.14,.18,.15],'#4a3020',0],['s',[x,.11,.09],[.14,.12,.22],'#4a3020',0],['b',[x,.055,.03],[.15,.025,.34],GR,R1],['t',[x,.32,-.03],[.15,.15,.16],'#2b1c12',0,[1.57,0,0]],...[-.09,.13].flatMap(z => [0,1,2].map(i => ['t',[x,.012+i*.016,.03+z],[.075,.075,.07],ST,M1,[1.57,0,0]])),['b',[x,.22,.052],[.11,.02,.02],BRASS,60],['b',[x,.17,.085],[.11,.02,.02],BRASS,60]]),
  () => [-.15,.15].flatMap(x => [['s',[x,.10,0],[.17,.12,.24],'#4a3020',0],['b',[x,.155,.02],[.13,.018,.15],ST,M1],...[-.05,0,.05].flatMap(q => [['b',[x+q,.16,.15],[.018,.022,.16],ST,M1,[.25,0,0]],['b',[x+q,.115,.245],[.014,.018,.10],'#c4cacb',M1,[.95,0,0]]]),['b',[x,.10,-.10],[.18,.05,.04],'#2b1c12',0]]),
  () => [['y',[0,.03,0],[.30,.05,.30],DK,P1],['y',[0,.10,0],[.07,.12,.07],DK,P1],['t',[0,.20,0],[.30,.30,.34],DK,M1,[1.57,0,0]],...[0,1,2,3].map(i => ['b',[Math.cos(i*1.57)*.15,.27,Math.sin(i*1.57)*.15],[.028,.19,.028],DK,M1]),['s',[0,.27,0],[.22,.24,.22],'#ff7a1c',1.5],['s',[.03,.31,.02],[.12,.14,.12],'#ffd27a',1.7]],
  () => [-.11,.11].flatMap(x => [['c',[x,.36,0],[.17,.46,.17],'#9c3a24',P1],['s',[x,.60,0],[.17,.10,.17],'#9c3a24',P1],['y',[x,.36,0],[.178,.03,.178],ST,M1],['y',[x,.20,0],[.178,.03,.178],ST,M1],['y',[x,.665,0],[.05,.05,.05],BRASS,60],['y',[x,.09,0],[.09,.06,.09],DK,M1],['k',[x,.035,0],[.17,.09,.17],DK,M1]]).concat([['b',[0,.38,.075],[.20,.34,.05],GR,R1],['b',[0,.52,-.07],[.16,.08,.06],DK,P1],['y',[0,.52,-.105],[.06,.02,.06],'#e8e2cc',0,[1.57,0,0]],...[-.08,.08].map(x => ['b',[x,.38,.115],[.045,.44,.018],'#3a3226',0])]),
]; export const relicMesh = n => new T.Mesh(geo('relic'+n, RELIC[n] || RELIC[0]), stuffMat());
// a hooded traveller: worn cloak in the player's colour, nothing but two dim eyes under the hood, a lantern in one hand
let CR = null; export const setCreatures = (buf, js) => { CR = {}; for (const n in js) CR[n] = js[n].map(p => { const g = new T.BufferGeometry(), dv = new DataView(buf), P = new Float32Array(p.nv*3), N = new Int8Array(p.nv*3), C = new Uint8Array(p.nv*3); for (let i = 0; i < p.nv; i++) for (let j = 0; j < 3; j++) { P[i*3+j] = dv.getInt16(p.off+i*12+j*2, true)/4096; N[i*3+j] = dv.getInt8(p.off+i*12+6+j); C[i*3+j] = dv.getUint8(p.off+i*12+9+j); } g.setAttribute('position', new T.BufferAttribute(P, 3)); g.setAttribute('normal', new T.BufferAttribute(four(N), 4, true)); g.setAttribute('color', new T.BufferAttribute(four(C), 4, true)); g.setIndex(new T.BufferAttribute(new Uint16Array(buf.slice(p.off+p.nv*12, p.off+p.nv*12+p.ni*2)), 1)); return { n: p.n, at: p.at, g }; }); };
const body = name => { const o = new T.Group(), m = entMat(); m.uniforms.uRough.value = 1; o.userData = { m, j: {}, base: {} }; for (const p of CR[name]) { const q = new T.Mesh(p.g, m); q.position.set(...p.at); o.add(q); o.userData.j[p.n] = q; o.userData.base[p.n] = p.at; } return o; };
export const playerRig = () => body('player'), mobRig = k => body({ c: 'crawler', s: 'wraith', b: 'brute' }[k]), bossRig = id => body('boss'+id);
const gemCut = () => { const g = new T.LatheGeometry([[0,-.5],[.5,.10],[.5,.16],[.30,.40],[0,.40]].map(p => new T.Vector2(...p)), 8).toNonIndexed(); g.computeVertexNormals(); return g; };
export class Cubes { constructor(scene, n = 2600, shape = '') { let g; if (shape === 'gem') { const q = gemCut(); g = new T.BufferGeometry(); g.setAttribute('position', q.attributes.position); g.setAttribute('normal', q.attributes.normal); } else if (shape === 'coin') { const q = new T.CylinderGeometry(.5,.5,.17,16); g = new T.BufferGeometry(); g.setAttribute('position', q.attributes.position); g.setAttribute('normal', q.attributes.normal); g.setIndex(q.index); } else { const q = softBox(1,1,1,.16,9,1); g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(q.pos, 3)); g.setAttribute('normal', new T.Float32BufferAttribute(q.nor, 3)); g.setIndex(q.idx); }
    const look = shape === 'gem' ? `float f=max(0.,dot(n,V)); vec3 r=reflect(-V,n); float in_=.5+.5*sin(dot(r,vec3(9.,13.,7.))+dot(vW,vec3(3.1,2.3,2.7))); c=b*(.16+1.5*pow(1.-f,2.5)+.9*in_*in_)*(.30+vG*1.15)+b*dyn(n)*1.4; float sp=pow(max(0.,sin(dot(r,vec3(21.,17.,25.))+uTime*.8)),30.); c+=(b*1.6+.35)*sp*(.35+vG)+vec3(.5)*pow(max(0.,r.y),24.)*(.1+vG);` : shape === 'coin' ? `vec3 r=reflect(-V,n); float e=mix(.12,1.8,smoothstep(-.2,.9,r.y))*(.5+fbm(r.xz*2.3+vW.xz*1.7)); c=b*(e*(.14+vG*1.05)+dyn(r)*1.5+dyn(n)*.6); c+=(b+.12)*pow(max(0.,sin(dot(r,vec3(11.,19.,14.))+uTime*.6)),40.)*(.2+vG*.8);` : ''; this.m = new T.InstancedMesh(g, mk(`attribute vec4 aK; varying vec3 vC,vN; varying float vG; void main(){ vC=aK.rgb; vG=aK.a; vec4 p=instanceMatrix*vec4(position,1.); vW=p.xyz; vN=mat3(instanceMatrix)*normal; gl_Position=projectionMatrix*viewMatrix*p; }`, `varying vec3 vC,vN; varying float vG; void main(){ vec3 n=normalize(vN),V=normalize(cameraPosition-vW); float k=.35+.65*max(0.,dot(n,normalize(vec3(.4,.85,.3)))); vec3 b=vC*vC; vec3 c=b*(k*(.10+vG*.55)+dyn(n)); ${look || 'vec3 r=reflect(-V,n); c+=(b+.15)*(pow(max(0.,r.y),12.)*.9+pow(1.-max(0.,dot(n,V)),4.)*.6)*min(1.,.25+vG)*.22;'} gl_FragColor=vec4(fog(c),1.); }`), n); this.k = new T.InstancedBufferAttribute(new Float32Array(n*4), 4); g.setAttribute('aK', this.k); this.m.frustumCulled = this.m.visible = false; this.max = n; this.n = 0; this.o = new T.Object3D(); scene.add(this.m); }
  begin() { this.n = 0; } add(x, y, z, s, r, g, b, glow = 0, rx = 0, ry = 0, sx = 1, sy = 1, sz = 1) { if (this.n >= this.max) return; const o = this.o; o.position.set(x,y,z); o.rotation.set(rx,ry,0,'YXZ'); o.scale.set(s*sx,s*sy,s*sz); o.updateMatrix(); this.m.setMatrixAt(this.n, o.matrix); this.k.setXYZW(this.n++, r,g,b,glow); }
  end() { this.m.count = this.n; this.m.visible = this.n > 0; if (!this.n) return; const im = this.m.instanceMatrix, k = this.k; im.clearUpdateRanges(); im.addUpdateRange(0, this.n*16); im.needsUpdate = true; k.clearUpdateRanges(); k.addUpdateRange(0, this.n*4); k.needsUpdate = true; } }
// soft round sprites: spray, mist and the glow round every lamp
export class Soft { constructor(scene, n = 1400) { const g = new T.BufferGeometry(); this.p = new T.BufferAttribute(new Float32Array(n*4), 4); this.c = new T.BufferAttribute(new Float32Array(n*4), 4); g.setAttribute('position', new T.BufferAttribute(new Float32Array(n*3), 3)); g.setAttribute('aP', this.p); g.setAttribute('aC', this.c); this.max = n; this.n = 0;
    this.m = new T.Points(g, mk(`attribute vec4 aP,aC; uniform vec4 uVP; varying vec4 vC; varying float vZ; void main(){ vW=aP.xyz; vC=aC; vec4 mv=viewMatrix*vec4(aP.xyz,1.); vZ=-mv.z; gl_Position=projectionMatrix*mv; gl_PointSize=min(uVP.w*.9,aP.w*projectionMatrix[1][1]*uVP.w*.5/max(.1,vZ)); }`, `uniform sampler2D tDep; uniform vec2 uRes,uNF; varying vec4 vC; varying float vZ; float lin(float d){ float z=d*2.-1.; return 2.*uNF.x*uNF.y/(uNF.y+uNF.x-z*(uNF.y-uNF.x)); } void main(){ vec2 q=gl_PointCoord*2.-1.; float r=dot(q,q); if(r>1.) discard; float d=lin(texture2D(tDep,gl_FragCoord.xy/uRes).x); float a=(1.-r)*(1.-r)*clamp((d-vZ)*1.4+.15,0.,1.)*smoothstep(.2,1.2,vZ); float add=step(vC.a,0.); float z=zone(); vec3 c=vC.rgb*(add>.5?1.:1.)*(z*.94+.06); gl_FragColor=add>.5?vec4(c*a*a,0.):vec4(c*a*vC.a,a*vC.a); }`, {}, { transparent: true, depthWrite: false, depthTest: false, blending: T.CustomBlending, blendSrc: T.OneFactor, blendDst: T.OneMinusSrcAlphaFactor })); this.m.frustumCulled = this.m.visible = false; this.m.renderOrder = 5; scene.add(this.m); }
  begin() { this.n = 0; } add(x,y,z,s,r,g,b,a) { if (this.n >= this.max) return; this.p.setXYZW(this.n,x,y,z,s); this.c.setXYZW(this.n++,r,g,b,a); } end() { this.m.geometry.setDrawRange(0, this.n); this.m.visible = this.n > 0; if (!this.n) return; const p = this.p, c = this.c, n4 = this.n*4; p.clearUpdateRanges(); p.addUpdateRange(0, n4); p.needsUpdate = true; c.clearUpdateRanges(); c.addUpdateRange(0, n4); c.needsUpdate = true; } }
export function text(str, col = '#fff', size = 64) { const c = document.createElement('canvas'), x = c.getContext('2d'), f = `400 ${size}px "Iowan Old Style","Palatino","Book Antiqua",Georgia,serif`; x.font = f; c.width = Math.ceil(x.measureText(str).width)+24; c.height = size*1.4; x.font = f; x.textBaseline = 'middle'; x.shadowColor = '#000'; x.shadowBlur = size*.10; x.fillStyle = col; x.fillText(str, 12, c.height/2); const t = new T.CanvasTexture(c); t.userData = { a: c.width/c.height }; return t; }
const SKY = `vec3 skyc(vec3 n){ float y=max(0.,n.y); vec3 c=mix(vec3(.30,.25,.20),vec3(.085,.095,.11),smoothstep(0.,.22,y)); c=mix(c,vec3(.022,.026,.036),smoothstep(.15,.9,y)); vec2 q=n.xz/(y+.16); float k=fbm(q*.55+vec2(uTime*.006,0.)); float cl=smoothstep(.46,.74,k)*smoothstep(.0,.12,y); vec3 cc=mix(vec3(.030,.032,.040),vec3(.26,.22,.18),smoothstep(.74,.46,k)); return mix(c,cc,cl*.85*(1.-smoothstep(.5,1.,y)*.6)); }`;
export function buildSky(scene, water, at) {
  const sky = new T.Mesh(new T.SphereGeometry(700, 32, 20), new T.ShaderMaterial({ side: T.BackSide, depthWrite: false, uniforms: U, vertexShader: `varying vec3 d,vW; void main(){ d=position; vW=position; vec4 p=projectionMatrix*mat4(mat3(viewMatrix))*vec4(position,1.); gl_Position=p.xyww; }`, fragmentShader: COMMON + `varying vec3 d; ${SKY} void main(){ gl_FragColor=vec4(skyc(normalize(d)),1.); }` }));
  const EY = `vec2 e=p.xz-vec2(${(at[0]+70).toFixed(1)},${(at[1]+20).toFixed(1)}); float r=length(e);`, sea = new T.Mesh(new T.RingGeometry(1, 650, 120, 90).rotateX(-Math.PI/2).translate(at[0], SEA, at[1]), wmat(VS(`float k=length(pos.xz-vec2(${at[0].toFixed(1)},${at[1].toFixed(1)})); float a=smoothstep(12.,34.,k); vec3 p=pos; ${EY} pos.y+=a*(sin(p.x*.11+uTime*.9)*.8+sin(p.z*.15-uTime*.8+p.x*.06)*.65+sin((p.x+p.z)*.31+uTime*1.4)*.2); pos.y-=26.*exp(-r*r/210.);`), `${SKY}
    float sw(vec2 p){ float h=0.,a=.5; vec2 q=p*.16; for(int i=0;i<6;i++){ q=mat2(.8,.6,-.6,.8)*q; float w=sin(q.x+uTime*(.8+float(i)*.22)+1.7*ns(q*.7+float(i)*3.)); h+=a*(1.-abs(w))*(1.-abs(w)); a*=.52; q*=1.93; } return h; }
    void main(){ hideBehind(); vec3 V=normalize(cameraPosition-vW); vec3 g0=normalize(cross(dFdy(vW),dFdx(vW))); if(g0.y<0.) g0=-g0; vec2 p=vW.xz; float e=.05+vZ*.004,h=sw(p); vec3 N=normalize(g0+vec3(h-sw(p+vec2(e,0.)),0.,h-sw(p+vec2(0.,e)))/e*.55*exp(-vZ*.006)); float F=.02+.98*pow(1.-max(0.,dot(N,V)),5.); vec3 r=reflect(-V,N); r.y=abs(r.y); vec4 m=vZ<70.?mirror(vW,r):vec4(0.); vec3 up=mix(vec3(.002,.010,.013),vec3(.012,.055,.055),smoothstep(.55,1.15,h)+max(0.,vW.y-${SEA}.)*.12); vec3 c=mix(up,mix(skyc(r),m.rgb,m.a),F); vec2 q=p-vec2(${(at[0]+70).toFixed(1)},${(at[1]+20).toFixed(1)}); float rr=length(q),an=atan(q.y,q.x); float wh=smoothstep(40.,8.,rr)*smoothstep(.5,.72,fbm(vec2(an*2.6+rr*.22+uTime*1.1,rr*.22+uTime*1.6))); float cr=smoothstep(1.02,1.3,h+max(0.,vW.y-${SEA}.)*.12)*smoothstep(.35,.6,fbm(p*.9+uTime*.2)); c=mix(c,vec3(.26,.27,.27),clamp(wh+cr*.75,0.,.9)); float d=vZ; c=mix(c,skyc(normalize(vec3(-V.x,.012,-V.z))),1.-exp(-d*.0032)); gl_FragColor=vec4(c,1.); }`));
  sky.frustumCulled = sea.frustumCulled = false; sky.renderOrder = -1; scene.add(sky); water.add(sea); return { sky, sea };
}
// Most of the place never moves. Those things get their position worked out once; only what moves and can be seen is worked out again
export const settle = s => { for (const c of s.children) { if (!c.visible) continue; const u = c.userData; if (u.still) { if (u.still === 1) { c.updateMatrixWorld(true); u.still = 2; } } else c.updateMatrixWorld(); } };
// ================================================================ the picture: solid things, then water, then glow and grading
export class Post { constructor(ren) { this.ren = ren;
  // Sampling half floats does not guarantee a renderable color attachment.
  // Compact/2019-iPad tier stays in 8-bit RGBA to cut framebuffer VRAM in half.
  const gl = ren.getContext();
  const hdr = !compactSurfaces && (gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));
  const o = { type: hdr ? T.HalfFloatType : T.UnsignedByteType, format: T.RGBAFormat, generateMipmaps: false, minFilter: T.LinearFilter, magFilter: T.LinearFilter, depthBuffer: true }; this.css = [4, 4]; this.A = new T.WebGLRenderTarget(4, 4, o); this.A.depthTexture = new T.DepthTexture(4, 4, T.UnsignedIntType); this.A.depthTexture.minFilter = this.A.depthTexture.magFilter = T.NearestFilter; this.B = new T.WebGLRenderTarget(4, 4, o); this.D = [0,1].map(() => new T.WebGLRenderTarget(4, 4, { ...o, depthBuffer: false }));
    this.cam = new T.OrthographicCamera(-1,1,1,-1,0,1); this.s = new T.Scene(); this.q = new T.Mesh(new T.PlaneGeometry(2,2)); this.q.frustumCulled = false; this.s.add(this.q); const f = (fs, u) => new T.ShaderMaterial({ defines: LD, depthTest: false, depthWrite: false, uniforms: u, vertexShader: 'varying vec2 u; void main(){ u=uv; gl_Position=vec4(position.xy,0.,1.); }', fragmentShader: 'varying vec2 u; uniform sampler2D t; uniform vec2 px;' + fs });
    this.copy = f('void main(){ gl_FragColor=texture2D(t,u); }', { t: { value: null }, px: { value: new T.Vector2() } });
    // what smooth floors and wet tiles mirror, and the lamp's beam in the damp air
    if (!('LITE' in LD)) { this.sh = new T.WebGLRenderTarget(1024, 1024, { depthBuffer: true, minFilter: T.NearestFilter, magFilter: T.NearestFilter, generateMipmaps: false }); this.sh.depthTexture = new T.DepthTexture(1024, 1024, T.UnsignedIntType); this.none = new T.DataTexture(new Uint8Array([255,255,255,255]), 1, 1); this.none.needsUpdate = true; U.tSh.value = this.none; this.eye = new T.PerspectiveCamera(88, 1, .12, 46);
      const HEAD = `varying vec2 u; uniform sampler2D tCol,tDep; uniform vec2 uRes; uniform vec4 uVP; uniform mat4 PV,IV; uniform vec3 uEye;
vec2 full(vec2 v){ return (uVP.xy+v*uVP.zw)/uRes; } vec3 at(vec2 v){ float d=texture2D(tDep,full(v)).x; vec4 q=IV*vec4(vec3(v,d)*2.-1.,1.); return q.xyz/q.w; }
vec3 facing(vec3 p,vec3 V){ vec2 e=1./uVP.zw; vec3 a=at(u+vec2(e.x,0.))-p,b=p-at(u-vec2(e.x,0.)),t=at(u+vec2(0.,e.y))-p,s=p-at(u-vec2(0.,e.y)); a=dot(a,a)<dot(b,b)?a:b; t=dot(t,t)<dot(s,s)?t:s; vec3 n=cross(a,t); float l=dot(n,n); if(!(l>1e-14)) return -V; n/=sqrt(l); return dot(n,V)>0.?-n:n; }
uniform vec2 uCl; float deep(vec2 v){ float z=texture2D(tDep,full(v)).x*2.-1.; return 2.*uCl.x*uCl.y/(uCl.y+uCl.x-z*(uCl.y-uCl.x)); }
float dith(){ return fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715)))); }`, VQ = 'varying vec2 u; void main(){ u=uv; vW=vec3(0.); gl_Position=vec4(position.xy,0.,1.); }', un = { PV: { value: new T.Matrix4() }, IV: { value: new T.Matrix4() }, uEye: { value: new T.Vector3() }, uCl: { value: new T.Vector2(.06, 900) }, tMir: { value: null }, uDir: { value: new T.Vector2() } }, no = { depthTest: false, depthWrite: false };
      this.M = new T.WebGLRenderTarget(4, 4, { type: T.HalfFloatType, format: T.RGBAFormat, depthBuffer: false, generateMipmaps: false, minFilter: T.LinearFilter, magFilter: T.LinearFilter });
      // one ray a point: what it met, and in the fourth how far off that was (nothing: 0)
      this.mirror = mk(VQ, HEAD+`
void main(){ vec4 o=vec4(0.); float g=1.-texture2D(tCol,full(u)).a; if(g>.12){ vec3 p=at(u),V=p-uEye; float far=length(V); V/=far; vec3 n=facing(p,V); bool fl=n.y>.8; vec2 q=fl?p.xz:abs(n.x)>abs(n.z)?p.zy:p.xy,id=floor(q*(fl?3.03:6.06)); vec2 w=(vec2(h21(id+7.),h21(id+91.))-.5)*.012+(vec2(fbm(q*.9),fbm(q*.9+7.))-.5)*.035; n=normalize(n+(fl?vec3(w.x,0.,w.y):vec3(w.x,w.y,w.x)*.7)); vec3 r=reflect(V,n);
    float dz=dith(),st=.07,k=.05+st*dz,last=0.; vec4 P0=PV*vec4(p,1.),P1=PV*vec4(r,0.); for(int i=0;i<32;i++){ vec4 z=P0+P1*k; if(z.w<.05) break; vec2 v=z.xy/z.w*.5+.5; if(v.x<0.||v.x>1.||v.y<0.||v.y>1.) break; float dd=z.w-deep(v); if(dd>0.&&dd<st*2.2+.16){ float lo=last,hi=k; for(int j=0;j<5;j++){ float m=(lo+hi)*.5; vec4 y=P0+P1*m; if(y.w>deep(y.xy/y.w*.5+.5)) hi=m; else lo=m; } vec4 y=P0+P1*hi; v=y.xy/y.w*.5+.5; vec2 f=smoothstep(vec2(0.),vec2(.12),v)*smoothstep(vec2(0.),vec2(.12),1.-v); float a=f.x*f.y*smoothstep(34.,16.,k); vec3 c=texture2D(tCol,full(v)).rgb; o=vec4(c/(1.+.18*max(c.r,max(c.g,c.b)))*a,1.); o.a=clamp(k/34.,.004,1.); break; } last=k; k+=st; st*=1.15; } }
  gl_FragColor=(o.r>=0.&&o.r<99.)?o:vec4(0.); }`, un, no);
      this.M2 = this.M.clone();
      // the rays are few and scattered: spread each over its neighbours on the same surface, long ways up and down as in a wet floor. Points that met nothing count as dark, not as missing
      this.smear = mk(VQ, HEAD+`
uniform sampler2D tMir; uniform vec2 uDir;
void main(){ vec4 m0=texture2D(tMir,full(u)); float g=1.-texture2D(tCol,full(u)).a; if(g<=.12){ gl_FragColor=vec4(0.); return; } float z0=deep(u); vec4 s=m0; float w=1.; vec2 st=uDir/uVP.zw*(.16+(1.-g)*4.5); for(int i=1;i<=6;i++){ float f=float(i),k=exp(-f*f*.075); for(int q=0;q<2;q++){ vec2 v=u+st*(q==0?f:-f); if(v.x<0.||v.x>1.||v.y<0.||v.y>1.) continue; float e=k*exp(-abs(deep(v)-z0)/(.03*z0+.02)*.35); if(1.-texture2D(tCol,full(v)).a<=.12) e=0.; s+=texture2D(tMir,full(v))*e; w+=e; } } gl_FragColor=s/w; }`, un, no);
      this.gloss = mk(VQ, HEAD+`
uniform sampler2D tMir;
void main(){ vec4 c=texture2D(tCol,full(u)); vec3 p=at(u), o=c.rgb, V=p-uEye; float far=length(V); V/=far; float g=1.-c.a, dz=dith();
  if(g>.12){ vec3 n=facing(p,V); bool fl=n.y>.8; float cs=max(0.,-dot(n,V)), F=.05+.95*pow(1.-cs,5.);
    vec3 s=vec3(0.); float w=0.; vec2 hp=vec2(1.)/uVP.zw; for(int i=0;i<4;i++){ vec2 v=u+hp*(i==0?vec2(-1.,-.5):i==1?vec2(1.,.5):i==2?vec2(-.5,1.):vec2(.5,-1.)); s+=texture2D(tMir,full(clamp(v,.002,.998))).rgb; w+=1.; } o+=s/max(w,1.)*F*smoothstep(.12,.75,g)*(fl?2.1:1.1); }
  if(uTo.w>.01){ float L=min(far,12.5),s=0.,ph=.48+.52*pow(max(0.,dot(V,uTd)),2.); for(int i=0;i<7;i++){ float m=(float(i)+dz)/7.; m*=m; vec3 x=uEye+V*(m*L); float l,b=beam(x-uTo.xyz,l); s+=b*lets(x)*(.30+1.4*fbm(x.xz*1.2+x.y*.85+uTime*.06))*(2.*sqrt(max(m,.0001))*L/7.)/(.9+l*l); } o+=vec3(1.,.95,.86)*min(uTo.w,.42)*s*ph*.034; }
  if(!(o.r>=0.&&o.g>=0.&&o.b>=0.&&o.r<999.)) o=(c.r>=0.&&c.g>=0.&&c.b>=0.&&c.r<999.)?c.rgb:vec3(0.); gl_FragColor=vec4(o,1.); }`, un, no); }
    this.down = f('uniform float k; void main(){ vec3 c=vec3(0.); for(int i=0;i<4;i++){ vec2 o=vec2(i<2?-1.:1.,(i==0||i==2)?-1.:1.)*px; vec3 s=min(texture2D(t,u+o).rgb,vec3(12.)); if(k>.5){ float l=max(s.r,max(s.g,s.b)); s*=smoothstep(.75,2.6,l); s/=1.+l*.12; } c+=s; } gl_FragColor=vec4(c*.25,1.); }', { t: { value: null }, px: { value: new T.Vector2() }, k: { value: 0 } });
    this.out = f(`
#ifdef LITE
#define DS 7
#else
#define DS 14
#endif
uniform sampler2D b0,b1; uniform vec4 V[4]; uniform int nV; uniform float uEx,uRetro,uMood; uniform vec4 uDream; float bay(vec2 a){ a=floor(a); return fract(a.x/2.+a.y*a.y*.75); } float bay4(vec2 a){ return bay(.5*a)*.25+bay(a); }
// Calibrated Hill ACES Filmic RRT+ODT tone mapping (AP1 primaries) + exact linear->sRGB gamma
vec3 aces(vec3 c){ c=max(c,vec3(0.)); float l0=dot(c,vec3(.2126,.7152,.0722)); c+=vec3(.0016,.0018,.0021)*(1.-smoothstep(0.,.06,l0)); vec3 v=mat3(.59719,.07600,.02840,.35458,.90834,.13383,.04823,.01566,.83777)*c; vec3 a=v*(v+.0245786)-.000090537; vec3 b=v*(.983729*v+.4329510)+.238081; v=max(a/b,vec3(0.)); v=clamp(mat3(1.60475,-.10208,-.00327,-.53108,1.10813,-.07276,-.07367,-.00605,1.07602)*v,0.,1.); vec3 lo=v*12.92; vec3 hi=1.055*pow(max(v,vec3(.0031308)),vec3(1./2.4))-.055; return clamp(mix(lo,hi,step(vec3(.0031308),v)),0.,1.); }
vec3 soft(vec2 v){ vec3 c=min(texture2D(t,v).rgb,vec3(60.)); return c/(1.+max(c.r,max(c.g,c.b))); } vec3 back(vec3 c){ return c/max(1.-max(c.r,max(c.g,c.b)),.012); } float lum(vec3 c){ c=c/(1.+c); return dot(c,vec3(.3,.6,.1)); }
      void main(){ vec3 m=texture2D(t,u).rgb; vec3 a=texture2D(t,u+px*vec2(-1.,-1.)).rgb,b=texture2D(t,u+px*vec2(1.,-1.)).rgb,c=texture2D(t,u+px*vec2(-1.,1.)).rgb,d=texture2D(t,u+px*vec2(1.,1.)).rgb; float la=lum(a),lb=lum(b),lc=lum(c),ld=lum(d),lm=lum(m); float mn=min(lm,min(min(la,lb),min(lc,ld))),mx=max(lm,max(max(la,lb),max(lc,ld))); vec3 o=m; if(mx-mn>max(.03,mx*.12)){ vec2 g=vec2(-((la+lb)-(lc+ld)),(la+lc)-(lb+ld)); float r=1./(min(abs(g.x),abs(g.y))+max((la+lb+lc+ld)*.03,.008)); g=clamp(g*r,-6.,6.)*px; vec3 A=back(.5*(soft(u+g*(-.1667))+soft(u+g*.1667))),B=back(.25*(soft(u+g*(-.1667))+soft(u+g*.1667)+soft(u-g*.5)+soft(u+g*.5))); float lB=lum(B); o=(lB<mn||lB>mx)?A:B; } vec3 sh=m-(a+b+c+d)*.25; o=max(o+clamp(sh*.55,-.12*(m+.02),.12*(m+.02)),0.);
      vec3 bl=texture2D(b0,u).rgb*1.15+texture2D(b1,u).rgb*1.65; o+=bl*mix(.105,.090,uMood);
      if(uDream.x>.5){ // half asleep: sharp only where you look, everything else swims and sinks into the dark
        vec2 q=u-.5; float ed=smoothstep(.13,.66,length(q*vec2(1.,1.15))), T=uDream.w; vec2 w=u+vec2(sin(q.y*7.+T*.5),cos(q.x*6.+T*.41))*.0045*(.25+ed)+vec2(0.,uDream.z); float rr=.0009+.027*ed+.05*(1.-uDream.y); float a0=fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.5453)*6.283; vec3 s=vec3(0.); for(int i=0;i<DS;i++){ float a=a0+float(i)*2.39996, d=sqrt((float(i)+.5)/float(DS)); s+=min(texture2D(t,clamp(w+vec2(cos(a),sin(a)*1.6)*d*rr,.002,.998)).rgb,vec3(3.)); } s/=float(DS);
        vec3 g=texture2D(b1,clamp(w,.01,.99)).rgb*.25+texture2D(b1,clamp(w+q*-.05,.01,.99)).rgb*.25; o=s+g*.55; float l=dot(o,vec3(.3,.59,.11)); o=mix(o,vec3(l)*vec3(.72,1.,1.04),.16); o*=mix(1.,.05,pow(ed,1.5))*uDream.y; } vec2 v=u; for(int i=0;i<4;i++) if(i<nV&&u.x>=V[i].x&&u.x<=V[i].x+V[i].z&&u.y>=V[i].y&&u.y<=V[i].y+V[i].w) v=(u-V[i].xy)/V[i].zw; vec2 e=v-.5; o*=max(.20,1.-dot(e,e)*mix(.40,.82,uMood)); o=aces(o*(uEx*.98)); float g=dot(o,vec3(.2126,.7152,.0722)); o=mix(o,o*o*(3.-2.*o),mix(.08,.20,uMood)); o=max(vec3(g)+(o-vec3(g))*mix(1.06,.92,uMood),0.); vec3 shTint=mix(vec3(.96,1.,1.03),vec3(.87,.93,1.05),uMood), hiTint=mix(vec3(1.025,1.005,.975),vec3(.98,.97,1.0),uMood); o=clamp(o*mix(shTint,hiTint,smoothstep(.04,.62,g)),0.,1.); if(uMood>.01) o=mix(o,vec3(g),uMood*.14*(1.-smoothstep(.08,.55,g))); // balanced ACES Dream luminance vs cold deep-contrast Nightmare
 o+=(fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.5453)-.5)/255.; if(uRetro>.5){ float d=bay4(gl_FragCoord.xy)*.25+bay(gl_FragCoord.xy*.25)*.0625; vec3 h=o*1.12; float y=dot(h,vec3(.3,.59,.11)); h=mix(vec3(y),h,1.35); vec3 lv=vec3(4.,5.,4.); o=floor(h*lv+d*1.25+.05)/lv; o=clamp(o,0.,1.); } gl_FragColor=vec4(o,1.); }`, { uRetro: { value: 0 }, uMood: U.uMood, uDream: { value: new T.Vector4(0,1,0,0) }, t: { value: null }, px: { value: new T.Vector2() }, b0: { value: this.D[0].texture }, b1: { value: this.D[1].texture },  V: { value: [0,1,2,3].map(() => new T.Vector4()) }, nV: { value: 1 }, uEx: { value: .96 } }); }
  size(w, h) { if (this.w === w && this.h === h) return; this.w = w; this.h = h; this.A.setSize(w, h); this.B.setSize(w, h); this.M?.setSize(Math.max(2, w >> 1), Math.max(2, h >> 1)); this.M2?.setSize(Math.max(2, w >> 1), Math.max(2, h >> 1)); this.D.forEach((d, i) => d.setSize(Math.max(2, w >> (i*2+2)), Math.max(2, h >> (i*2+2)))); U.uRes.value.set(w, h); U.tCol.value = this.A.texture; U.tDep.value = this.A.depthTexture; }
  full(m, to) { this.q.material = m; this.ren.setRenderTarget(to); if (to) to.viewport.set(0, 0, to.width, to.height); this.ren.render(this.s, this.cam); }
  // how long the graphics chip works on a picture, asked every few pictures. 0 where the browser will not say
  clock(go) { const g = this.ren.getContext(); if (this.X === undefined) { this.X = g.getExtension('EXT_disjoint_timer_query_webgl2'); this.asked = []; this.took = []; this.nth = 0; } if (!this.X) return; if (go) { while (this.asked.length && g.getQueryParameter(this.asked[0], g.QUERY_RESULT_AVAILABLE)) { const q = this.asked.shift(); if (!g.getParameter(this.X.GPU_DISJOINT_EXT)) { this.took.push(g.getQueryParameter(q, g.QUERY_RESULT)/1e6); if (this.took.length > 15) this.took.shift(); } g.deleteQuery(q); } this.on = !this.hush && this.nth++%6 === 0 && this.asked.length < 4; if (this.on) { const q = g.createQuery(); g.beginQuery(this.X.TIME_ELAPSED_EXT, q); this.asked.push(q); } } else if (this.on) { g.endQuery(this.X.TIME_ELAPSED_EXT); this.on = false; } }
  get ms() { const t = this.took; return t?.length > 5 ? [...t].sort((a, b) => a-b)[t.length >> 1] : 0; }
  // the place as the lamp in your hand sees it
  lamp(scene) { if (!this.sh || U.uTo.value.w < .01) return; const e = this.eye, p = U.uTo.value, d = U.uTd.value, r = this.ren; e.position.set(p.x, p.y, p.z); e.up.set(0, Math.abs(d.y) > .97 ? 0 : 1, Math.abs(d.y) > .97 ? 1 : 0); e.lookAt(p.x+d.x, p.y+d.y, p.z+d.z); e.updateMatrixWorld(); U.uTM.value.multiplyMatrices(e.projectionMatrix, e.matrixWorldInverse); U.tSh.value = this.none; U.uSh.value = 1; r.setRenderTarget(this.sh); r.clear(); r.render(scene, e); U.uSh.value = 0; U.tSh.value = this.sh.depthTexture; }
  // views: [{cam, r:[x,y,w,h] in 0..1 from the bottom left, before(), gun}]
  render(scene, water, views) { const r = this.ren, { w, h } = this, nV = views.length; r.autoClear = false; this.clock(true); const one = nV === 1, heavy = nV >= 3, useGloss = !!this.gloss && !heavy; let wet = useGloss;
    if (heavy && this.none) U.tSh.value = this.none;
    const wc = water.children;
    for (let vi = 0; vi < nV; vi++) { const v = views[vi], vr = v.r; v.before(); settle(scene); settle(water); if (!heavy) this.lamp(scene); const vx = Math.round(vr[0]*w), vy = Math.round(vr[1]*h), vw = Math.round(vr[2]*w), vh = Math.round(vr[3]*h); this.A.viewport.set(vx, vy, vw, vh); this.A.scissor.set(vx, vy, vw, vh); this.A.scissorTest = true; U.uVP.value.set(vx, vy, vw, vh); r.setRenderTarget(this.A); r.clear(); r.render(scene, v.cam); if (!wet) for (let j = 0; j < wc.length; j++) if (wc[j].visible) { wet = true; break; } }
    if (!wet) { for (let vi = 0; vi < nV; vi++) { const v = views[vi]; if (!v.gun) continue; if (!one) (v.gunBefore ? v.gunBefore() : v.before()); const vr = v.r, vx = Math.round(vr[0]*w), vy = Math.round(vr[1]*h), vw = Math.round(vr[2]*w), vh = Math.round(vr[3]*h); this.A.viewport.set(vx, vy, vw, vh); this.A.scissor.set(vx, vy, vw, vh); this.A.scissorTest = true; U.uVP.value.set(vx, vy, vw, vh); r.setRenderTarget(this.A); settle(v.gun); r.clearDepth(); r.render(v.gun, v.gunCam); } this.A.scissorTest = false; } // no water in sight: skip the B copy and second pass even in split-screen
    if (wet) {
    this.B.scissorTest = false; this.copy.uniforms.t.value = this.A.texture; r.setRenderTarget(this.B); this.B.viewport.set(0,0,w,h); r.clear(); if (!useGloss) this.full(this.copy, this.B);
    for (let vi = 0; vi < nV; vi++) { const v = views[vi], vr = v.r; if (!one) { v.waterBefore ? v.waterBefore(useGloss) : v.before(); settle(water); if (useGloss) this.lamp(scene); } const vx = Math.round(vr[0]*w), vy = Math.round(vr[1]*h), vw = Math.round(vr[2]*w), vh = Math.round(vr[3]*h); if (useGloss) { const q = this.gloss.uniforms; q.PV.value.multiplyMatrices(v.cam.projectionMatrix, v.cam.matrixWorldInverse); q.IV.value.copy(q.PV.value).invert(); q.uEye.value.setFromMatrixPosition(v.cam.matrixWorld); const m = this.M, mx = Math.round(vr[0]*m.width), my = Math.round(vr[1]*m.height), mw = Math.round(vr[2]*m.width), mh = Math.round(vr[3]*m.height); m.viewport.set(mx, my, mw, mh); m.scissor.set(mx, my, mw, mh); m.scissorTest = true; this.M2.viewport.set(mx, my, mw, mh); this.M2.scissor.set(mx, my, mw, mh); this.M2.scissorTest = true; this.q.material = this.mirror; q.uCl.value.set(v.cam.near, v.cam.far); r.setRenderTarget(this.M); r.clear(); r.render(this.s, this.cam); this.q.material = this.smear; q.tMir.value = this.M.texture; q.uDir.value.set(1.6, 0); r.setRenderTarget(this.M2); r.render(this.s, this.cam); q.tMir.value = this.M2.texture; q.uDir.value.set(0, 3.4); r.setRenderTarget(this.M); r.render(this.s, this.cam); q.tMir.value = this.M.texture; q.uDir.value.set(0, 1.6); r.setRenderTarget(this.M2); r.render(this.s, this.cam); q.tMir.value = this.M2.texture; this.B.viewport.set(vx, vy, vw, vh); this.B.scissor.set(vx, vy, vw, vh); this.B.scissorTest = true; U.uVP.value.set(vx, vy, vw, vh); this.q.material = this.gloss; r.setRenderTarget(this.B); r.render(this.s, this.cam); q.tMir.value = null; } this.B.viewport.set(vx, vy, vw, vh); this.B.scissor.set(vx, vy, vw, vh); this.B.scissorTest = true; U.uVP.value.set(vx, vy, vw, vh); r.setRenderTarget(this.B); r.render(water, v.cam); if (v.gun) { settle(v.gun); r.clearDepth(); r.render(v.gun, v.gunCam); } } this.B.scissorTest = false; }
    const top = wet ? this.B : this.A; let src = top; for (let i = 0; i < this.D.length; i++) { const d = this.D[i]; this.down.uniforms.t.value = src.texture; this.down.uniforms.px.value.set(1/src.width, 1/src.height); this.down.uniforms.k.value = i ? 0 : 1; this.full(this.down, d); src = d; }
    const o = this.out.uniforms; o.t.value = top.texture; o.px.value.set(.5/w, .5/h); o.nV.value = nV; for (let i = 0; i < nV; i++) { const vr = views[i].r; o.V.value[i].set(vr[0], vr[1], vr[2], vr[3]); } r.setRenderTarget(null); r.setScissorTest(false); r.setViewport(0, 0, this.css[0], this.css[1]); this.q.material = this.out; r.render(this.s, this.cam); this.clock(false); }
}
export function getShaderSources() {
  return {
    common: COMMON,
    surf: SURF,
    wall: { vs: wallM.vertexShader, fs: wallM.fragmentShader },
    entity: { vs: COMMON + entVS, fs: '#define FRAG\n' + COMMON + 'uniform float uSh;' + entFS.replace(/void main\(\) ?\{/, 'void main(){ if(uSh>.5){ gl_FragColor=vec4(0.); return; } ') },
    stuff: { vs: COMMON + stuffVS, fs: '#define FRAG\n' + COMMON + 'uniform float uSh;' + stuffFS.replace(/void main\(\) ?\{/, 'void main(){ if(uSh>.5){ gl_FragColor=vec4(0.); return; } ') },
    pool: { vs: COMMON + poolVS, fs: '#define FRAG\n' + COMMON + 'uniform float uSh;' + SCENE.replace('uniform mat4 projectionMatrix,viewMatrix;', 'uniform mat4 projectionMatrix;') + poolFS.replace(/void main\(\) ?\{/, 'void main(){ if(uSh>.5){ gl_FragColor=vec4(0.); return; } ') },
    flow: { vs: COMMON + flowVS, fs: '#define FRAG\n' + COMMON + 'uniform float uSh;' + SCENE.replace('uniform mat4 projectionMatrix,viewMatrix;', 'uniform mat4 projectionMatrix;') + flowFS.replace(/void main\(\) ?\{/, 'void main(){ if(uSh>.5){ gl_FragColor=vec4(0.); return; } ') },
  };
}

