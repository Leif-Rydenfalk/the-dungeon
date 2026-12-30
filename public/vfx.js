// Pooled visual effects, volumetric flashlight cone, volumetric light shafts, spatial GI driver, combat streaks, shockwaves, and Dream/Nightmare atmosphere.
// Zero per-frame allocations; fixed-size typed-array pools scaled for desktop and compact/iPad devices.
import { T, U, PU, mk, computeRoomGI, setSpatialGI } from './gfx.js';
import { bloodVfx as bv } from './blood-vfx.js';

const SK_SPRAY = 0;
const SK_STEAM = 1;
const SK_EMBER = 2;
const SK_MOTE = 3;
const SK_CLOUD = 4;
const SK_LOOT = 5;
const SK_SMOKE = 6;
const SK_BUBBLE = 7;

const _m4 = new T.Matrix4();
const _v1 = new T.Vector3();
const _v2 = new T.Vector3();
const _v3 = new T.Vector3();
const _q1 = new T.Quaternion();
const _eu = new T.Euler();
const _zAxis = new T.Vector3(0, 0, 1);

const PANEL_TINT = [
  [1.00, 0.76, 0.48], [0.76, 0.92, 1.00], [1.00, 0.38, 0.16], [0.72, 0.48, 1.00],
  [0.98, 0.99, 1.00], [0.46, 1.00, 0.58], [1.00, 0.76, 0.32], [0.44, 0.92, 1.00],
];

// Render styles indexed by Blood burst kind. Size, linear RGB, glow, stretch.
const chips = [
  [.036, .58, .56, .52, .20, 1], [.017, 1, .88, .48, 2.6, 5],
  [.029, .76, .86, .89, .34, 1.4], [.022, .62, .32, .12, .13, 4],
  [.038, .74, .92, 1, .45, 2.4], [.065, .58, .29, .10, .12, 3.2],
  null, null, [.018, 1, .85, .42, 2.4, 4.5], [.038, .85, .12, .08, 1.2, 2.2],
];
const up = [0, 1, 0];
function waterAt(x, y, z) {
  for (let i = 0; i < 4; i++) {
    const p = PU.uP.value[i], surface = PU.uPh.value[i].x;
    if (bv.bv_water_depth(x, y, z, p.x, p.y, p.z, p.w, surface) > 0) return surface;
  }
  return null;
}
const fin = (x, y, z) => Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z);

// Tapered 2-plane crossed ribbon aligned along +Z (0..1) so tracers stay crisp from any angle.
function makeTracerGeo() {
  const pos = new Float32Array([
    // horizontal ribbon
    -0.5, 0, 0,   0.5, 0, 0,   0.22, 0, 1,
    -0.5, 0, 0,   0.22, 0, 1, -0.22, 0, 1,
    // vertical ribbon
    0, -0.5, 0,   0, 0.5, 0,   0, 0.22, 1,
    0, -0.5, 0,   0, 0.22, 1,  0, -0.22, 1,
  ]);
  const uv = new Float32Array([
    0, 0,  1, 0,  1, 1,
    0, 0,  1, 1,  0, 1,
    0, 0,  1, 0,  1, 1,
    0, 0,  1, 1,  0, 1,
  ]);
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.BufferAttribute(pos, 3));
  g.setAttribute('uv', new T.BufferAttribute(uv, 2));
  return g;
}

// 3 crossed quads for first-person muzzle star flash (camera looks down +Z in gunScene).
function makeMuzzleGeo() {
  const P = [], UV = [];
  const pushQuad = (ax, ay, az, bx, by, bz) => {
    const p0x = -ax - bx, p0y = -ay - by, p0z = -az - bz;
    const p1x =  ax - bx, p1y =  ay - by, p1z =  az - bz;
    const p2x =  ax + bx, p2y =  ay + by, p2z =  az + bz;
    const p3x = -ax + bx, p3y = -ay + by, p3z = -az + bz;
    P.push(p0x, p0y, p0z, p1x, p1y, p1z, p2x, p2y, p2z, p0x, p0y, p0z, p2x, p2y, p2z, p3x, p3y, p3z);
    UV.push(0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1);
  };
  // Front-facing core star
  pushQuad(0.11, 0, 0, 0, 0.11, 0);
  // Two longitudinal flame fins along +Z
  pushQuad(0.075, 0.04, 0, 0, 0, 0.16);
  pushQuad(-0.04, 0.075, 0, 0, 0, 0.16);
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(P, 3));
  g.setAttribute('uv', new T.Float32BufferAttribute(UV, 2));
  return g;
}

// Open-ended cone with apex at origin expanding along +Z to length 1, radius 1.
function makeConeGeo(seg = 24) {
  const pos = [], nor = [], uv = [], idx = [];
  for (let i = 0; i <= seg; i++) {
    const a = (i / seg) * Math.PI * 2;
    const cx = Math.cos(a), sy = Math.sin(a);
    // Apex ring (small non-zero lens radius 0.045)
    pos.push(cx * 0.045, sy * 0.045, 0.0);
    nor.push(cx, sy, -0.35);
    uv.push(i / seg, 0);
    // Far ring
    pos.push(cx, sy, 1.0);
    nor.push(cx, sy, -0.35);
    uv.push(i / seg, 1);
  }
  for (let i = 0; i < seg; i++) {
    const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
    idx.push(a, b, c, b, d, c);
  }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new T.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

// 2 crossed vertical tapered volumetric light-shaft cards (y in 0..1; narrower at ceiling y=1, fanning gently toward floor y=0).
function makeShaftGeo() {
  const tw = 0.36, bw = 0.68;
  const pos = new Float32Array([
    // Z-facing quad
    -bw, 0, 0,   bw, 0, 0,   tw, 1, 0,
    -bw, 0, 0,   tw, 1, 0,  -tw, 1, 0,
    // X-facing quad
    0, 0, -bw,   0, 0, bw,   0, 1, tw,
    0, 0, -bw,   0, 1, tw,   0, 1, -tw,
  ]);
  const nor = new Float32Array([
    0, 0, 1,  0, 0, 1,  0, 0, 1,
    0, 0, 1,  0, 0, 1,  0, 0, 1,
    1, 0, 0,  1, 0, 0,  1, 0, 0,
    1, 0, 0,  1, 0, 0,  1, 0, 0,
  ]);
  const uv = new Float32Array([
    0, 0,  1, 0,  1, 1,
    0, 0,  1, 1,  0, 1,
    0, 0,  1, 0,  1, 1,
    0, 0,  1, 1,  0, 1,
  ]);
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.BufferAttribute(pos, 3));
  g.setAttribute('normal', new T.BufferAttribute(nor, 3));
  g.setAttribute('uv', new T.BufferAttribute(uv, 2));
  return g;
}

const DEPTH_FN = `
uniform sampler2D tDep; uniform vec2 uRes, uNF;
float linD(float d){ float z=d*2.-1.; return 2.*uNF.x*uNF.y/(uNF.y+uNF.x-z*(uNF.y-uNF.x)); }
`;

const SHAFT_VS = `attribute vec4 aCol; attribute float aPhase; varying vec2 vUv; varying vec3 vNv, vMv; varying vec4 vCol; varying float vZ, vPhase;
void main(){
  vUv=uv;
  vCol=aCol;
  vPhase=aPhase;
  vec4 p=instanceMatrix*vec4(position,1.);
  vW=p.xyz;
  vec4 mv=viewMatrix*p;
  vMv=mv.xyz;
  vNv=normalize(mat3(viewMatrix)*mat3(instanceMatrix)*normal);
  vZ=-mv.z;
  gl_Position=projectionMatrix*mv;
}`;

const SHAFT_FS = `${DEPTH_FN} varying vec2 vUv; varying vec3 vNv, vMv; varying vec4 vCol; varying float vZ, vPhase;
void main(){
  if(vCol.a<.002) discard;
  float dep=linD(texture2D(tDep,gl_FragCoord.xy/uRes).x);
  float depthFade=clamp((dep-vZ)*.72,0.,1.);
  if(depthFade<.002) discard;
  vec3 V=normalize(-vMv);
  float across=1.-abs(vUv.x*2.-1.);
  float radial=pow(max(0.,across),1.85);
  float graze=pow(max(0.,abs(dot(normalize(vNv),V))),1.25);
  float vert=smoothstep(0.0,0.28,vUv.y)*(1.-smoothstep(0.76,1.0,vUv.y)*.32);
  float nearFade=smoothstep(0.85,3.2,vZ)*(1.-smoothstep(34.,62.,vZ));
#ifdef LITE
  float mote=.86+.14*sin(vUv.y*6.283-uTime*.55+vPhase);
#else
  float mote=.72+.42*fbm(vec2(vW.x*.52+vW.z*.44+uTime*.045,vW.y*.40-uTime*.065+vPhase));
#endif
  float z=zone();
  float k=radial*graze*vert*depthFade*nearFade*mote*vCol.a*(z*.92+.08);
  vec3 col=mix(vCol.rgb*.82,vCol.rgb*1.12,vUv.y)*k;
  gl_FragColor=vec4(col,1.);
}`;

export function getVfxShaderSources() {
  return {
    shaft: { vs: SHAFT_VS, fs: SHAFT_FS },
  };
}

export function poolBudgets(opts = {}) {
  const compact = !!opts.compact;
  const weak = !!opts.weak || compact;
  return {
    compact,
    weak,
    soft: compact ? 200 : weak ? 360 : 560,
    sparks: compact ? 140 : weak ? 240 : 380,
    tracers: compact ? 12 : weak ? 20 : 32,
    rings: compact ? 6 : weak ? 8 : 12,
    shafts: compact ? 6 : weak ? 10 : 18,
    coneSeg: compact ? 16 : 24,
    casings: compact ? 12 : weak ? 20 : 32,
    remoteLights: compact ? 2 : weak ? 3 : 6,
    emitScale: compact ? 0.42 : weak ? 0.72 : 1.0,
  };
}

export class Vfx {
  constructor(scene, water, gunScene, opts = {}) {
    this.budgets = poolBudgets(opts);
    const B = this.budgets;
    this.compact = B.compact;
    this.weak = B.weak;
    this.emitScale = B.emitScale;
    this._rng = 133791;
    this._lavaAcc = 0;
    this._moteAcc = 0;
    this._cloudAcc = 0;
    this._lootAcc = 0;
    this._bossAcc = 0;
    this._grenAcc = 0;
    this._slideAcc = 0;
    this._hazeAcc = 0;
    this._shaftTimer = 0;
    this._lastRoomRef = null;
    this._lavaNear = 0;
    this._waterNear = 0;
    this._shaftsDirty = false;
    this._giTmp = { sky: [0.96, 1.01, 1.08], ground: [0.62, 0.68, 0.72], openness: 0.18, height: 9, waterBounce: 0.28, lavaBounce: 0, floorY: 0, ceilY: 12, depth: 0, wetness: 0.22 };
    this._giOpts = { camY: 1.7, mood: 0, waterNear: 0, lavaNear: 0 };
    this._time = 0;
    this._muzzleT = 0;
    this._muzzleMax = 0.055;
    this._muzzleRoll = 0;
    this._muzzleW = 0;
    this._muzzleCol = new T.Vector3(1.0, 0.86, 0.55);

    // 1. Pre-allocated Soft Particle Pool (SoA)
    const S = B.soft;
    this.sMax = S;
    this.sCount = 0;
    this.spx = new Float32Array(S); this.spy = new Float32Array(S); this.spz = new Float32Array(S);
    this.svx = new Float32Array(S); this.svy = new Float32Array(S); this.svz = new Float32Array(S);
    this.sage = new Float32Array(S); this.slife = new Float32Array(S);
    this.ss0 = new Float32Array(S); this.ss1 = new Float32Array(S);
    this.scr = new Float32Array(S); this.scg = new Float32Array(S); this.scb = new Float32Array(S);
    this.salpha = new Float32Array(S); this.sgrav = new Float32Array(S);
    this.sdrag = new Float32Array(S); this.sturb = new Float32Array(S);
    this.skind = new Uint8Array(S);
    this.sphase = new Float32Array(S);
    this._bubbleTimer = 0;

    // 2. Pre-allocated Solid Spark / Droplet / Debris Pool (SoA)
    const K = B.sparks;
    this.kMax = K;
    this.kCount = 0;
    this.kpx = new Float32Array(K); this.kpy = new Float32Array(K); this.kpz = new Float32Array(K);
    this.kvx = new Float32Array(K); this.kvy = new Float32Array(K); this.kvz = new Float32Array(K);
    this.kage = new Float32Array(K); this.klife = new Float32Array(K);
    this.ksize = new Float32Array(K); this.krot = new Float32Array(K);
    this.kcr = new Float32Array(K); this.kcg = new Float32Array(K); this.kcb = new Float32Array(K);
    this.kglow = new Float32Array(K); this.kgrav = new Float32Array(K);
    this.kbounce = new Float32Array(K); this.kstretch = new Float32Array(K);
    this.kdrag = new Float32Array(K);

    // 3. Pre-allocated Glowing Tracer Pool (SoA + 1 InstancedMesh)
    const TR = B.tracers;
    this.tMax = TR;
    this.tCount = 0;
    this.tax = new Float32Array(TR); this.tay = new Float32Array(TR); this.taz = new Float32Array(TR);
    this.tbx = new Float32Array(TR); this.tby = new Float32Array(TR); this.tbz = new Float32Array(TR);
    this.tage = new Float32Array(TR); this.tlife = new Float32Array(TR);
    this.twidth = new Float32Array(TR);
    this.tcr = new Float32Array(TR); this.tcg = new Float32Array(TR); this.tcb = new Float32Array(TR);

    // 4. Pre-allocated Expanding Shockwave Ring Pool (SoA + 1 InstancedMesh)
    const RG = B.rings;
    this.rMax = RG;
    this.rCount = 0;
    this.rpx = new Float32Array(RG); this.rpy = new Float32Array(RG); this.rpz = new Float32Array(RG);
    this.rnx = new Float32Array(RG); this.rny = new Float32Array(RG); this.rnz = new Float32Array(RG);
    this.rage = new Float32Array(RG); this.rlife = new Float32Array(RG);
    this.rr0 = new Float32Array(RG); this.rr1 = new Float32Array(RG);
    this.rcr = new Float32Array(RG); this.rcg = new Float32Array(RG); this.rcb = new Float32Array(RG);

    // 5. Pre-allocated Volumetric Light-Shaft / God-Ray Pool (SoA + 1 InstancedMesh)
    const SH = B.shafts;
    this.shMax = SH;
    this.shCount = 0;
    this.shpx = new Float32Array(SH); this.shpy = new Float32Array(SH); this.shpz = new Float32Array(SH);
    this.shw = new Float32Array(SH); this.shh = new Float32Array(SH);
    this.shtx = new Float32Array(SH); this.shtz = new Float32Array(SH);
    this.shcr = new Float32Array(SH); this.shcg = new Float32Array(SH); this.shcb = new Float32Array(SH);
    this.shalpha = new Float32Array(SH); this.shphase = new Float32Array(SH);
    this._shScore = new Float32Array(SH);

    // Build GPU meshes only if scenes were supplied (allows headless Node unit tests too!)
    this.tracerMesh = null;
    this.ringMesh = null;
    this.shaftMesh = null;
    this.coneMesh = null;
    this.muzzleMesh = null;
    if (water) this._initWaterMeshes(water, B);
    if (gunScene) this._initGunMeshes(gunScene);
    this.onBounce = opts.onBounce ?? null;
    this._eject = [0,0,0];
    this._lootCacheRef = null; this._lootCacheLen = -1; this._lootBeacons = null;
    this._useCacheRef = null; this._useCacheLen = -1; this._useBeaconGrid = null; this._useShaftList = null;
    this._panelCacheRef = null; this._panelCacheLen = -1; this._panelGrid = null;
    this.casings = Array.from({ length: B.casings }, () => ({
      p: [0,0,0], v: [0,0,0], active: false, sleeping: false,
      age: 0, mat: 0, floor: null, callback: null,
    }));
    this._caseCursor = this.cCount = 0;
    if (scene) {
      // Hollow mouth, rolled rim and a recessed primer, all in one draw.
      const profile = [[0,-.017],[.009,-.017],[.009,-.015],[.007,-.014],
        [.008,-.012],[.008,.017],[.006,.017],[.006,.010],[0,.010]];
      const geo = new T.LatheGeometry(profile.map(p => new T.Vector2(...p)), 8);
      const colors = new T.BufferAttribute(new Float32Array(geo.attributes.position.count * 3), 3);
      for (let i = 0; i < colors.count; i++) {
        const j = i % profile.length;
        if (j >= 7) colors.setXYZ(i, .09, .04, .01);
        else if (j === 3 || j === 5) colors.setXYZ(i, .48, .24, .052);
        else colors.setXYZ(i, 1, .72, .29);
      }
      geo.setAttribute('color', colors);
      const mesh = this.casingMesh = new T.InstancedMesh(geo,
        new T.MeshBasicMaterial({ vertexColors: true }), B.casings);
      mesh.count = 0;
      mesh.frustumCulled = mesh.visible = false;
      scene.add(mesh);
    }
    this.remoteLights = [];
    if (water) {
      const src = this.coneMat;
      // Keep the shared depth texture and frame uniforms. Remote beams have
      // their own intensity so split-screen local cone updates cannot hide them.
      for (let i = 0; i < B.remoteLights; i++) {
        const beam = new T.Mesh(this.coneMesh.geometry, new T.ShaderMaterial({
          uniforms: { ...src.uniforms, uConeK: { value: 0 } },
          vertexShader: src.vertexShader, fragmentShader: src.fragmentShader,
          defines: src.defines, transparent: true, depthWrite: false,
          depthTest: false, blending: T.AdditiveBlending, side: src.side,
        }));
        beam.visible = false;
        beam.renderOrder = this.coneMesh.renderOrder;
        beam.scale.set(2.4, 2.4, 8);
        water.add(beam);
        this.remoteLights.push({ id: null, mesh: beam });
      }
    }
  }

  _rand() {
    this._rng = (Math.imul(this._rng, 1664525) + 1013904223) >>> 0;
    return (this._rng >>> 8) / 16777216;
  }

  _initWaterMeshes(water, B) {
    // Glowing Tracer InstancedMesh
    const tg = makeTracerGeo();
    this.tColAttr = new T.InstancedBufferAttribute(new Float32Array(B.tracers * 4), 4);
    tg.setAttribute('aCol', this.tColAttr);
    const tMat = mk(
      `attribute vec4 aCol; varying vec2 vUv; varying vec4 vCol; varying float vZ;
       void main(){ vUv=uv; vCol=aCol; vec4 p=instanceMatrix*vec4(position,1.); vW=p.xyz; vec4 mv=viewMatrix*p; vZ=-mv.z; gl_Position=projectionMatrix*mv; }`,
      `${DEPTH_FN} varying vec2 vUv; varying vec4 vCol; varying float vZ;
       void main(){
         float dep=linD(texture2D(tDep,gl_FragCoord.xy/uRes).x);
         if(dep<vZ-.05) discard;
         float side=1.-abs(vUv.x*2.-1.);
         float core=pow(max(0.,side),2.2);
         float tail=smoothstep(0.,0.35,vUv.y)*smoothstep(1.0,0.78,vUv.y);
         float head=smoothstep(0.55,0.96,vUv.y)*pow(max(0.,side),1.4);
         float fade=clamp((dep-vZ)*2.5+.2,0.,1.)*vCol.a;
         vec3 col=mix(vCol.rgb,vec3(1.6,1.5,1.3),head*.65)*(core*.9+head*1.1)*tail*fade;
         gl_FragColor=vec4(col,1.);
       }`,
      {},
      { transparent: true, depthWrite: false, depthTest: false, side: T.DoubleSide, blending: T.AdditiveBlending }
    );
    this.tracerMesh = new T.InstancedMesh(tg, tMat, B.tracers);
    this.tracerMesh.frustumCulled = false;
    this.tracerMesh.visible = false;
    this.tracerMesh.renderOrder = 6;
    water.add(this.tracerMesh);

    // Expanding Shockwave Ring InstancedMesh
    const rg = new T.RingGeometry(0.68, 1.0, B.compact ? 24 : 36, 1);
    this.rColAttr = new T.InstancedBufferAttribute(new Float32Array(B.rings * 4), 4);
    rg.setAttribute('aCol', this.rColAttr);
    const rMat = mk(
      `attribute vec4 aCol; varying vec2 vPos; varying vec4 vCol; varying float vZ;
       void main(){ vPos=position.xy; vCol=aCol; vec4 p=instanceMatrix*vec4(position,1.); vW=p.xyz; vec4 mv=viewMatrix*p; vZ=-mv.z; gl_Position=projectionMatrix*mv; }`,
      `${DEPTH_FN} varying vec2 vPos; varying vec4 vCol; varying float vZ;
       void main(){
         float dep=linD(texture2D(tDep,gl_FragCoord.xy/uRes).x);
         if(dep<vZ-.18) discard;
         float r=length(vPos);
         float ring=smoothstep(0.68,0.88,r)*smoothstep(1.0,0.90,r);
         float rim=pow(smoothstep(0.76,0.93,r)*smoothstep(1.0,0.92,r),1.5);
         float soft=clamp((dep-vZ)*1.2+.25,0.,1.);
         float n=.82+.36*fbm(vW.xz*1.6+uTime*2.2);
         vec3 col=(vCol.rgb*ring+vec3(1.25,1.1,0.85)*rim*.65)*vCol.a*soft*n;
         gl_FragColor=vec4(col,1.);
       }`,
      {},
      { transparent: true, depthWrite: false, depthTest: false, side: T.DoubleSide, blending: T.AdditiveBlending }
    );
    this.ringMesh = new T.InstancedMesh(rg, rMat, B.rings);
    this.ringMesh.frustumCulled = false;
    this.ringMesh.visible = false;
    this.ringMesh.renderOrder = 6;
    water.add(this.ringMesh);

    // Volumetric Flashlight Cone (1 draw call; works on BOTH Full & Compact/iPad!)
    const cg = makeConeGeo(B.coneSeg);
    this.coneMat = mk(
      `varying vec2 vUv; varying vec3 vNv, vMv; varying float vZ;
       void main(){
         vUv=uv;
         vec4 p=modelMatrix*vec4(position,1.);
         vW=p.xyz;
         vec4 mv=viewMatrix*p;
         vMv=mv.xyz;
         vNv=normalize(normalMatrix*normal);
         vZ=-mv.z;
         gl_Position=projectionMatrix*mv;
       }`,
      `${DEPTH_FN} varying vec2 vUv; varying vec3 vNv, vMv; varying float vZ; uniform float uConeK;
       void main(){
         if(uConeK<.002) discard;
         float dep=linD(texture2D(tDep,gl_FragCoord.xy/uRes).x);
         float depthFade=clamp((dep-vZ)*0.85,0.,1.);
         if(depthFade<.002) discard;
         vec3 V=normalize(-vMv);
         float edge=pow(abs(dot(normalize(vNv),V)),1.75);
         float along=smoothstep(0.02,0.22,vUv.y)*smoothstep(1.0,0.16,vUv.y);
         float dust=.74+.48*fbm(vec2(vW.x*.9+vW.z*.7+uTime*.08,vW.y*.9-uTime*.05));
         float nearFade=smoothstep(0.32,1.25,vZ);
         float k=edge*along*depthFade*nearFade*dust*uConeK;
         vec3 col=mix(vec3(1.0,0.93,0.80),vec3(0.84,0.92,1.0),vUv.y*.38)*k;
         gl_FragColor=vec4(col,1.);
       }`,
      { uConeK: { value: 0 } },
      { transparent: true, depthWrite: false, depthTest: false, side: T.FrontSide, blending: T.AdditiveBlending }
    );
    this.coneMesh = new T.Mesh(cg, this.coneMat);
    this.coneMesh.frustumCulled = false;
    this.coneMesh.visible = false;
    this.coneMesh.renderOrder = 4;
    water.add(this.coneMesh);

    // Volumetric Light Shafts / God-Ray Cards (1 InstancedMesh draw call; bounded compact/full budgets)
    const shg = makeShaftGeo();
    this.shColAttr = new T.InstancedBufferAttribute(new Float32Array(B.shafts * 4), 4);
    this.shPhaseAttr = new T.InstancedBufferAttribute(new Float32Array(B.shafts), 1);
    shg.setAttribute('aCol', this.shColAttr);
    shg.setAttribute('aPhase', this.shPhaseAttr);
    const shMat = mk(SHAFT_VS, SHAFT_FS, {}, {
      transparent: true, depthWrite: false, depthTest: false, side: T.DoubleSide, blending: T.AdditiveBlending,
    });
    this.shaftMesh = new T.InstancedMesh(shg, shMat, B.shafts);
    this.shaftMesh.frustumCulled = false;
    this.shaftMesh.visible = false;
    this.shaftMesh.renderOrder = 4;
    water.add(this.shaftMesh);
  }

  _initGunMeshes(gunScene) {
    const mg = makeMuzzleGeo();
    this.muzzleMat = new T.ShaderMaterial({
      uniforms: {
        uFlashK: { value: 0 },
        uCol: { value: this._muzzleCol },
      },
      vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
      fragmentShader: `varying vec2 vUv; uniform float uFlashK; uniform vec3 uCol;
        void main(){
          vec2 q=vUv*2.-1.;
          float r=length(q);
          if(r>1.) discard;
          float core=exp(-r*r*9.5);
          float a=atan(q.y,q.x);
          float rays=pow(max(0.,cos(a*4.)),4.)*.45+pow(max(0.,cos(a*6.+0.5)),6.)*.30;
          float glow=(core*1.55+rays*exp(-r*3.2))*smoothstep(1.,.15,r)*uFlashK;
          vec3 c=mix(uCol,vec3(1.9,1.8,1.5),clamp(core*1.2,0.,1.))*glow;
          gl_FragColor=vec4(c,1.);
        }`,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: T.DoubleSide,
      blending: T.AdditiveBlending,
    });
    this.muzzleMesh = new T.Mesh(mg, this.muzzleMat);
    this.muzzleMesh.frustumCulled = false;
    this.muzzleMesh.visible = false;
    this.muzzleMesh.renderOrder = 10;
    gunScene.add(this.muzzleMesh);
  }

  // Expose helper meshes for shader prewarming in main.js
  prewarmGroup(water) {
    if (this.tracerMesh) {
      this.tracerMesh.count = 1;
      this.tracerMesh.visible = true;
      _m4.identity();
      this.tracerMesh.setMatrixAt(0, _m4);
      this.tColAttr.setXYZW(0, 1, 0.8, 0.4, 0.01);
      this.tracerMesh.instanceMatrix.needsUpdate = true;
      this.tColAttr.needsUpdate = true;
    }
    if (this.ringMesh) {
      this.ringMesh.count = 1;
      this.ringMesh.visible = true;
      _m4.identity();
      this.ringMesh.setMatrixAt(0, _m4);
      this.rColAttr.setXYZW(0, 1, 0.6, 0.2, 0.01);
      this.ringMesh.instanceMatrix.needsUpdate = true;
      this.rColAttr.needsUpdate = true;
    }
    if (this.coneMesh) {
      this.coneMat.uniforms.uConeK.value = 0.001;
      this.coneMesh.visible = true;
    }
    if (this.shaftMesh) {
      this.shaftMesh.count = 1;
      this.shaftMesh.visible = true;
      _m4.identity();
      this.shaftMesh.setMatrixAt(0, _m4);
      this.shColAttr.setXYZW(0, 1, 0.95, 0.85, 0.005);
      this.shPhaseAttr.setX(0, 0);
      this.shaftMesh.instanceMatrix.needsUpdate = true;
      this.shColAttr.needsUpdate = true;
      this.shPhaseAttr.needsUpdate = true;
    }
    if (this.muzzleMesh) {
      this.muzzleMat.uniforms.uFlashK.value = 0.001;
      this.muzzleMesh.visible = true;
    }
  }

  finishPrewarm() {
    if (this.tracerMesh) { this.tracerMesh.count = 0; this.tracerMesh.visible = false; }
    if (this.ringMesh) { this.ringMesh.count = 0; this.ringMesh.visible = false; }
    if (this.shaftMesh) { this.shaftMesh.count = 0; this.shaftMesh.visible = false; }
    if (this.coneMesh) { this.coneMat.uniforms.uConeK.value = 0; this.coneMesh.visible = false; }
    if (this.muzzleMesh) { this.muzzleMat.uniforms.uFlashK.value = 0; this.muzzleMesh.visible = false; }
  }

  clear() {
    this._caseCursor = this.cCount = this._bubbleTimer = 0;
    for (const c of this.casings) { c.active = false; c.callback = null; }
    if (this.casingMesh) { this.casingMesh.count = 0; this.casingMesh.visible = false; }
    for (const slot of this.remoteLights) { slot.id = null; slot.mesh.visible = false; }
    this.sCount = 0;
    this.kCount = 0;
    this.tCount = 0;
    this.rCount = 0;
    this.shCount = 0;
    this._shaftsDirty = false;
    this._lastRoomRef = null;
    this._lavaNear = 0;
    this._waterNear = 0;
    this._muzzleT = 0;
    this.finishPrewarm();
  }

  dispose() {
    if (this._disposed) return;
    this._disposed = true;
    this.clear();
    this.onBounce = null;
    for (const slot of this.remoteLights) {
      slot.mesh.removeFromParent();
      slot.mesh.material.dispose();
    }
    this.remoteLights.length = 0;
    for (const mesh of [this.tracerMesh, this.ringMesh, this.shaftMesh, this.coneMesh,
      this.muzzleMesh, this.casingMesh]) {
      if (!mesh) continue;
      mesh.removeFromParent();
      mesh.dispose?.();
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
  }

  updateRemoteFlashlight(id, pos, dir, on, power = 1) {
    if (id == null) return false;
    let slot;
    for (const s of this.remoteLights) {
      if (s.id === id) { slot = s; break; }
      if (!slot && s.id === null) slot = s;
    }
    if (!slot) return false;
    const beam = slot.mesh;
    if (!on || !Number.isFinite(power) || power <= 0 || power > 1 || !pos || !dir
        || !fin(pos[0], pos[1], pos[2]) || !fin(dir[0], dir[1], dir[2])
        || !_v2.fromArray(dir).lengthSq()) {
      slot.id = null;
      beam.visible = false;
      return false;
    }
    slot.id = id;
    beam.material.uniforms.uConeK.value = .035 * power;
    beam.position.fromArray(pos);
    beam.quaternion.setFromUnitVectors(_zAxis, _v2.normalize());
    beam.visible = true;
    return true;
  }

  // A null floor probes the current voxel grid. Explicit floor and material
  // support replay and non-voxel platforms. Callback positions are borrowed.
  spawnCasing(pos, velocity, floorY = null, mat = 0, onBounce = null) {
    if (!pos || !velocity || !fin(pos[0], pos[1], pos[2]) ||
        !fin(velocity[0], velocity[1], velocity[2])) return;
    const c = this.casings[this._caseCursor];
    this._caseCursor = (this._caseCursor + 1) % this.casings.length;
    for (let i = 0; i < 3; i++) { c.p[i] = pos[i]; c.v[i] = velocity[i]; }
    c.floor = Number.isFinite(floorY) ? floorY : null;
    c.mat = mat;
    c.callback = onBounce;
    c.age = 0;
    c.active = true;
    c.sleeping = false;
  }

  _updateCasings(h, world) {
    let count = 0;
    for (let i = 0; i < this.casings.length; i++) {
      const c = this.casings[i];
      if (!c.active) continue;
      c.age += h;
      if (c.age >= 3) { c.active = false; c.callback = null; continue; }
      const p = c.p, v = c.v;
      if (!c.sleeping && h > 0) {
        p[0] = bv.bv_casing_step_x(p[0], v[0], h);
        p[2] = bv.bv_casing_step_z(p[2], v[2], h);
        let floor = c.floor;
        if (floor === null) {
          const y = bv.bv_casing_step_y(p[1], v[1], h, -1e6);
          const water = waterAt(p[0], y, p[2]);
          const voxel = world?.cell?.(Math.floor(p[0]*2), Math.floor(y*2), Math.floor(p[2]*2)) ?? 0;
          floor = water ?? (world?.cell ? bv.bv_casing_floor(y, voxel) : 0);
          c.mat = bv.bv_surface(voxel, water !== null);
        }
        const contact = bv.bv_casing_contact(p[1], v[1], h, floor);
        p[1] = bv.bv_casing_step_y(p[1], v[1], h, floor);
        for (let j = 0; j < 3; j++) v[j] = bv.bv_casing_velocity(j, v[j], h, contact, c.mat);
        if (contact >= 0) {
          c.sleeping = v[1] === 0;
          const gain = bv.bv_casing_bounce_gain(c.mat, contact);
          if (gain) (c.callback ?? this.onBounce)?.(p, c.mat, bv.bv_casing_bounce_pitch(c.mat, contact), gain);
        }
      }
      if (this.casingMesh) {
        _eu.set(bv.bv_casing_spin(c.age, v[1]), i, 0);
        _m4.makeRotationFromEuler(_eu).setPosition(p[0], p[1], p[2]);
        this.casingMesh.setMatrixAt(count, _m4);
      }
      count++;
    }
    this.cCount = count;
    if (this.casingMesh) {
      this.casingMesh.count = count;
      this.casingMesh.visible = count > 0;
      if (count) this.casingMesh.instanceMatrix.needsUpdate = true;
    }
  }

  // ---- Internal pooled spawn primitives (zero allocations) ----

  _spawnSoft(x, y, z, vx, vy, vz, life, s0, s1, r, g, b, alpha, grav, drag, turb, kind, priority = 0) {
    if (!fin(x, y, z) || !fin(vx, vy, vz) || !(life > 0.01)) return;
    let i = this.sCount;
    if (i >= this.sMax) {
      if (priority <= 0) return;
      // Evict the oldest low-priority or oldest slot for combat/splash effects
      let pick = 0, bestScore = -1;
      for (let j = 0; j < this.sCount; j++) {
        const sc = (this.skind[j] === SK_MOTE || this.skind[j] === SK_CLOUD || this.skind[j] === SK_LOOT ? 10 : 0) + this.sage[j] / this.slife[j];
        if (sc > bestScore) { bestScore = sc; pick = j; }
      }
      i = pick;
    } else {
      this.sCount = i + 1;
    }
    this.spx[i] = x; this.spy[i] = y; this.spz[i] = z;
    this.svx[i] = vx; this.svy[i] = vy; this.svz[i] = vz;
    this.sage[i] = 0; this.slife[i] = life;
    this.ss0[i] = s0; this.ss1[i] = s1;
    this.scr[i] = r; this.scg[i] = g; this.scb[i] = b;
    this.salpha[i] = alpha; this.sgrav[i] = grav;
    this.sdrag[i] = drag; this.sturb[i] = turb;
    this.skind[i] = kind;
    this.sphase[i] = this._rand() * 6.283;
  }

  _spawnSpark(x, y, z, vx, vy, vz, life, size, r, g, b, glow, grav, bounce, stretch, priority = 1, drag = 0) {
    if (!fin(x, y, z) || !fin(vx, vy, vz) || !(life > 0.01)) return;
    let i = this.kCount;
    if (i >= this.kMax) {
      if (priority <= 0) return;
      let pick = 0, oldest = -1;
      for (let j = 0; j < this.kCount; j++) {
        const frac = this.kage[j] / this.klife[j];
        if (frac > oldest) { oldest = frac; pick = j; }
      }
      i = pick;
    } else {
      this.kCount = i + 1;
    }
    this.kpx[i] = x; this.kpy[i] = y; this.kpz[i] = z;
    this.kvx[i] = vx; this.kvy[i] = vy; this.kvz[i] = vz;
    this.kage[i] = 0; this.klife[i] = life;
    this.ksize[i] = size; this.krot[i] = this._rand() * 6.283;
    this.kcr[i] = r; this.kcg[i] = g; this.kcb[i] = b;
    this.kglow[i] = glow; this.kgrav[i] = grav;
    this.kbounce[i] = bounce; this.kstretch[i] = stretch;
    this.kdrag[i] = drag;
  }

  spawnTracer(ax, ay, az, bx, by, bz, r = 1.0, g = 0.85, b = 0.50, width = 0.045, life = 0.09) {
    if (!fin(ax, ay, az) || !fin(bx, by, bz)) return;
    const dx = bx - ax, dy = by - ay, dz = bz - az;
    if (dx * dx + dy * dy + dz * dz < 0.04) return;
    let i = this.tCount;
    if (i >= this.tMax) {
      let pick = 0, oldest = -1;
      for (let j = 0; j < this.tCount; j++) {
        const f = this.tage[j] / this.tlife[j];
        if (f > oldest) { oldest = f; pick = j; }
      }
      i = pick;
    } else {
      this.tCount = i + 1;
    }
    this.tax[i] = ax; this.tay[i] = ay; this.taz[i] = az;
    this.tbx[i] = bx; this.tby[i] = by; this.tbz[i] = bz;
    this.tage[i] = 0; this.tlife[i] = life;
    this.twidth[i] = width;
    this.tcr[i] = r; this.tcg[i] = g; this.tcb[i] = b;
  }

  spawnRing(x, y, z, nx, ny, nz, r0, r1, life, cr, cg, cb) {
    if (!fin(x, y, z) || !fin(nx, ny, nz) || !(life > 0.01)) return;
    let i = this.rCount;
    if (i >= this.rMax) {
      let pick = 0, oldest = -1;
      for (let j = 0; j < this.rCount; j++) {
        const f = this.rage[j] / this.rlife[j];
        if (f > oldest) { oldest = f; pick = j; }
      }
      i = pick;
    } else {
      this.rCount = i + 1;
    }
    const nl = Math.hypot(nx, ny, nz) || 1;
    this.rpx[i] = x; this.rpy[i] = y; this.rpz[i] = z;
    this.rnx[i] = nx / nl; this.rny[i] = ny / nl; this.rnz[i] = nz / nl;
    this.rage[i] = 0; this.rlife[i] = life;
    this.rr0[i] = r0; this.rr1[i] = r1;
    this.rcr[i] = cr; this.rcg[i] = cg; this.rcb[i] = cb;
  }

  // ---- High-level gameplay VFX triggers ----

  // First-person weapon muzzle flash + gunsmoke wisp
  muzzleFlash(w, worldPos, dir) {
    this._muzzleW = w;
    this._muzzleMax = w === 1 ? 0.068 : 0.052;
    this._muzzleT = this._muzzleMax;
    this._muzzleRoll = this._rand() * 6.283;
    if (w === 1) this._muzzleCol.set(1.35, 0.86, 0.34);
    else if (w === 2) this._muzzleCol.set(1.25, 0.72, 0.28);
    else this._muzzleCol.set(1.25, 0.96, 0.56);

    if (!worldPos || !dir) return;
    const seed = this._rand();
    for (let i = 0; i < 3; i++) this._eject[i] = bv.bv_casing_eject(i, dir[0], dir[2], seed);
    this.spawnCasing(worldPos, this._eject);
    this.barrelSmoke(worldPos, dir);
    this._burst(8, worldPos[0], worldPos[1], worldPos[2], dir);
  }

  // The host chooses only the render pool and palette. Blood samples
  // repeatable, independent velocity components from a common launch seed.
  _burst(kind, x, y, z, n, seed = this._rand(), power = 1, light = 1, count = 0) {
    const total = count || bv.bv_particle_count(kind, this.emitScale, power);
    const gravity = bv.bv_particle_profile(kind, 0), bounce = bv.bv_particle_profile(kind, 1);
    const drag = bv.bv_particle_drag(kind), style = chips[kind];
    for (let i = 0; i < total; i++) {
      const key = seed + i;
      const vx = bv.bv_particle_velocity(kind, 0, n[0], key, power);
      const vy = bv.bv_particle_velocity(kind, 1, n[1], key, power);
      const vz = bv.bv_particle_velocity(kind, 2, n[2], key, power);
      const life = bv.bv_particle_life(kind, key);
      if (kind === 6) {
        this._spawnSoft(x+vx, y, z+vz, vx, vy, vz, life, .022, .058,
          .34, .78, 1, 0, gravity, drag, 0, SK_BUBBLE);
      } else if (kind === 7) {
        this._spawnSoft(x, y, z, vx, vy, vz, life, .08, .42,
          .52, .50, .46, .24, gravity, drag, .12, SK_SMOKE, 1);
      } else if (kind === 10) {
        this._spawnSoft(x, y+.12, z, vx, vy, vz, life, .24*power, .95*power,
          .76*light, .91*light, .98*light, .34, gravity, drag, .2, SK_SPRAY, 2);
      } else {
        this._spawnSpark(x, y, z, vx, vy, vz, life, style[0], style[1]*light, style[2]*light,
          style[3]*light, style[4], gravity, bounce, style[5], 2, drag);
      }
    }
  }

  impact(p, n, mat, isWater = false, isEntity = false) {
    if (!p) return;
    this.materialImpact(p, n, isEntity ? 9 : bv.bv_surface(mat, isWater));
  }

  // Direct 0..4 material interface for callers without voxel IDs.
  materialImpact(p, normal, mat) {
    if (!p || !fin(p[0], p[1], p[2])) return;
    if (mat === 4) return this.splash(p[0], p[1], p[2], .85);
    const n = normal || up;
    const x = p[0]+n[0]*.04, y = p[1]+n[1]*.04, z = p[2]+n[2]*.04;
    const kind = chips[mat] ? mat : 0;
    this._burst(kind, x, y, z, n);
    if (kind !== 1 && kind !== 9) this._burst(7, x, y, z, n);
    this._spawnSoft(x, y, z, 0, .5, 0, .11, .12, .34, 1.4,
      kind === 9 ? .35 : 1, kind === 9 ? .16 : .55, 0, 0, 5, 0, SK_EMBER, 2);
  }

  shatterCrate(pos, seed = 0) {
    if (!pos || !fin(pos[0], pos[1], pos[2])) return;
    this._burst(5, pos[0], pos[1]+.4, pos[2], up, seed);
  }

  barrelSmoke(pos, dir) {
    if (!pos || !dir || !fin(pos[0], pos[1], pos[2])) return;
    this._burst(7, pos[0], pos[1], pos[2], dir);
  }

  emitBubbles(pos, count = 3) {
    if (!pos || !fin(pos[0], pos[1], pos[2])) return;
    if (count > 0) this._burst(6, pos[0], pos[1], pos[2], up, this._rand(), 1, 1, Math.min(12, count));
  }

  splash(x, y, z, power = 1, light = .85) {
    if (!fin(x, y, z)) return;
    const k = Math.max(.35, Math.min(2.2, power)), L = Math.max(.18, Math.min(1.4, light));
    this._burst(4, x, y+.06, z, up, this._rand(), k, L);
    this._burst(10, x, y, z, up, this._rand(), k, L);
    this.spawnRing(x, y+.04, z, 0, 1, 0, .22*k, 2.3*k, .58, .52*L, .78*L, .90*L);
  }

  // Grenade / explosive detonation: shockwave ring + fiery embers + debris + smoke plume
  explosion(p, scale = 1.0) {
    if (!p || !fin(p[0], p[1], p[2])) return;
    const x = p[0], y = p[1], z = p[2];
    const s = Math.max(0.5, Math.min(2.5, scale));
    // Twin shockwave rings (horizontal + tilted)
    this.spawnRing(x, y + 0.08, z, 0, 1, 0, 0.35 * s, 5.8 * s, 0.46, 1.8, 0.95, 0.36);
    if (!this.compact) {
      this.spawnRing(x, y + 0.2, z, 0.35, 0.85, 0.35, 0.25 * s, 4.4 * s, 0.36, 1.5, 0.55, 0.18);
    }
    // Incandescent core flash + smoke plume
    const smokes = Math.max(5, Math.round(14 * s * this.emitScale));
    for (let i = 0; i < smokes; i++) {
      const a = this._rand() * 6.283, sp = (1.5 + this._rand() * 4.5) * s;
      const fiery = i < (smokes >> 1);
      this._spawnSoft(
        x + (this._rand() - 0.5) * 0.4, y + 0.15, z + (this._rand() - 0.5) * 0.4,
        Math.cos(a) * sp, (1.8 + this._rand() * 3.8) * s, Math.sin(a) * sp,
        (fiery ? 0.32 : 0.95) + this._rand() * (fiery ? 0.25 : 0.75),
        (fiery ? 0.55 : 0.65) * s, (fiery ? 2.4 : 3.2) * s,
        fiery ? 1.8 : 0.22, fiery ? 0.78 : 0.18, fiery ? 0.20 : 0.16,
        fiery ? 0 : 0.42, fiery ? -1.4 : -1.8, 2.2, 0.35, fiery ? SK_EMBER : SK_SMOKE, 3
      );
    }
    // High-velocity glowing embers & charred debris chunks
    const sparks = Math.max(12, Math.round(36 * s * this.emitScale));
    for (let i = 0; i < sparks; i++) {
      const a = this._rand() * 6.283, el = (this._rand() - 0.18) * 1.4;
      const sp = (4.5 + this._rand() * 11.0) * s;
      const ember = i < Math.round(sparks * 0.65);
      this._spawnSpark(
        x, y + 0.1, z,
        Math.cos(a) * Math.cos(el) * sp, Math.sin(el) * sp + 3.2 * s, Math.sin(a) * Math.cos(el) * sp,
        (ember ? 0.45 : 0.95) + this._rand() * 0.7,
        ember ? 0.025 + this._rand() * 0.025 : 0.045 + this._rand() * 0.06,
        ember ? 1.0 : 0.18, ember ? 0.55 + this._rand() * 0.35 : 0.16, ember ? 0.14 : 0.14,
        ember ? 2.6 : 0.15, ember ? 9.5 : 18.0, 0.45, ember ? 4.5 : 1.0, 3
      );
    }
  }

  // Boss ground slam shockwave & debris
  bossSlam(p, size = 1.0) {
    if (!p || !fin(p[0], p[1], p[2])) return;
    const s = Math.max(1, Math.min(5, size));
    const rMax = 4.5 + s * 2.2;
    this.spawnRing(p[0], p[1] + 0.12, p[2], 0, 1, 0, 0.8 * s, rMax, 0.65, 1.5, 0.32, 0.85);
    const nDust = Math.max(8, Math.round(18 * this.emitScale));
    for (let i = 0; i < nDust; i++) {
      const a = (i / nDust) * 6.283 + this._rand() * 0.25;
      const sp = (3.5 + this._rand() * 5.5) * Math.sqrt(s);
      this._spawnSoft(
        p[0] + Math.cos(a) * 0.8 * s, p[1] + 0.2, p[2] + Math.sin(a) * 0.8 * s,
        Math.cos(a) * sp, 1.2 + this._rand() * 2.2, Math.sin(a) * sp,
        0.7 + this._rand() * 0.5, 0.6 * Math.sqrt(s), 2.5 * Math.sqrt(s),
        0.42, 0.36, 0.46, 0.38, 1.4, 2.0, 0.3, SK_SMOKE, 3
      );
    }
  }

  // Boss death dramatic shockwave & ember storm
  bossDeath(p, size = 1.0) {
    if (!p || !fin(p[0], p[1], p[2])) return;
    const s = Math.max(1, Math.min(5, size));
    this.spawnRing(p[0], p[1] + 1.2 * s, p[2], 0, 1, 0, 1.0 * s, 9.5 * s, 0.95, 1.6, 0.35, 1.9);
    this.explosion([p[0], p[1] + 1.5 * s, p[2]], Math.min(2.2, 1.1 + s * 0.25));
  }

  // Treasure / chest golden shimmer burst
  treasureBurst(p) {
    if (!p || !fin(p[0], p[1], p[2])) return;
    const n = Math.max(6, Math.round(16 * this.emitScale));
    for (let i = 0; i < n; i++) {
      const a = this._rand() * 6.283, r = 0.2 + this._rand() * 0.5;
      this._spawnSoft(
        p[0] + Math.cos(a) * r, p[1] - 0.1 + this._rand() * 0.3, p[2] + Math.sin(a) * r,
        Math.cos(a) * 0.9, 1.1 + this._rand() * 1.4, Math.sin(a) * 0.9,
        0.75 + this._rand() * 0.55, 0.10, 0.03,
        1.8, 1.35, 0.48, 0, -0.4, 1.6, 0.25, SK_LOOT, 2
      );
    }
  }

  // ---- Per-frame continuous emitters (zero allocations) ----

  // 1. Water-slide spray & wake droplets for active sliding players
  emitSlideSpray(dt, players, slides, frameFn, lightAt, localBodies) {
    this._slideAcc += dt * (this.compact ? 22 : 52);
    const steps = this._slideAcc | 0;
    if (steps <= 0) return;
    this._slideAcc -= steps;
    for (const p of players) {
      if (!(p.f & 4) || p.dead > 0) continue;
      const body = localBodies(p.pid);
      const sl = body?.sl;
      const vx = body ? body.v[0] : 0, vy = body ? body.v[1] : 0, vz = body ? body.v[2] : 0;
      const spd = Math.hypot(vx, vy, vz);
      if (spd < 1.2 && !sl) continue;
      const L = lightAt(p.p[0], p.p[1] + 0.5, p.p[2]);
      const br = Math.max(0.22, Math.min(1.2, L));
      const inv = 1 / (spd || 1);
      const tx = vx * inv, tz = vz * inv;
      // Lateral binormal
      let bx = -tz, bz = tx;
      if (sl && slides[sl.k]) {
        const F = frameFn(slides[sl.k], sl.s);
        bx = F.B[0]; bz = F.B[2];
      }
      const wallFactor = sl ? Math.min(1.4, 0.65 + Math.abs(sl.th) * 0.6) : 0.8;
      const count = Math.min(4, Math.max(1, Math.round(steps * Math.min(1.5, spd / 8) * wallFactor)));
      for (let i = 0; i < count; i++) {
        const side = (this._rand() < 0.5 ? -1 : 1) * (0.35 + this._rand() * 0.55);
        const back = -0.35 - this._rand() * 0.65;
        const px = p.p[0] + bx * side * 0.45 + tx * back * 0.4;
        const py = p.p[1] + 0.08 + this._rand() * 0.16;
        const pz = p.p[2] + bz * side * 0.45 + tz * back * 0.4;
        // Crisp ballistic spray droplet
        this._spawnSpark(
          px, py, pz,
          vx * 0.35 + bx * side * (1.8 + this._rand() * 2.2),
          1.3 + this._rand() * 2.0 + Math.min(1.4, spd * 0.1),
          vz * 0.35 + bz * side * (1.8 + this._rand() * 2.2),
          0.32 + this._rand() * 0.28, 0.022 + this._rand() * 0.02,
          0.78 * br, 0.94 * br, 1.0 * br, 0.38, 12.5, 0.05, 2.8, 1
        );
        // Trailing foam wake puff
        if ((i & 1) === 0) {
          this._spawnSoft(
            px, py, pz,
            vx * 0.15 + bx * side * 0.8, 0.45 + this._rand() * 0.6, vz * 0.15 + bz * side * 0.8,
            0.38 + this._rand() * 0.25, 0.14, 0.56,
            0.82 * br, 0.94 * br, 1.0 * br, 0.32, 0.8, 2.5, 0.18, SK_SPRAY, 0
          );
        }
      }
    }
  }

  // 2. Lava steam wisps & drifting glowing ember sparks above nearby lava pools
  emitLava(dt, lavaPools, camPos) {
    if (!lavaPools || !lavaPools.length || !camPos) { this._lavaNear = 0; return; }
    const cx = camPos[0], cy = camPos[1], cz = camPos[2];
    const maxR = this.compact ? 26 : 42;
    let bestProx = 0;
    for (let p = 0; p < lavaPools.length; p++) {
      const q = lavaPools[p], b = q.b;
      const dx = b[0] > cx ? b[0] - cx : cx > b[1] ? cx - b[1] : 0;
      const dz = b[2] > cz ? b[2] - cz : cz > b[3] ? cz - b[3] : 0;
      const dy = Math.abs(q.y - cy);
      if (dy > 20) continue;
      const d = Math.hypot(dx, dy * 0.65, dz);
      if (d < 22) {
        const k = 1 - d / 22;
        if (k > bestProx) bestProx = k;
      }
    }
    this._lavaNear = bestProx;
    this._lavaAcc += dt * (this.compact ? 11 : 28);
    const steps = this._lavaAcc | 0;
    if (steps <= 0) return;
    this._lavaAcc -= steps;
    let emitted = 0;
    for (let p = 0; p < lavaPools.length && emitted < steps; p++) {
      const q = lavaPools[p], b = q.b;
      const dx = b[0] > cx ? b[0] - cx : cx > b[1] ? cx - b[1] : 0;
      const dz = b[2] > cz ? b[2] - cz : cz > b[3] ? cz - b[3] : 0;
      const dy = Math.abs(q.y - cy);
      if (dx * dx + dz * dz + dy * dy > maxR * maxR) continue;
      // Pick a point inside the pool clamped near the camera
      const x0 = Math.max(b[0] + 0.3, cx - 22), x1 = Math.min(b[1] - 0.3, cx + 22);
      const z0 = Math.max(b[2] + 0.3, cz - 22), z1 = Math.min(b[3] - 0.3, cz + 22);
      if (x1 <= x0 || z1 <= z0) continue;
      const tries = Math.min(3, steps - emitted);
      for (let t = 0; t < tries; t++) {
        const x = x0 + this._rand() * (x1 - x0);
        const z = z0 + this._rand() * (z1 - z0);
        if (this._rand() < 0.54) {
          // Rising translucent heat steam wisp
          this._spawnSoft(
            x, q.y + 0.15, z,
            (this._rand() - 0.5) * 0.45, 0.75 + this._rand() * 0.95, (this._rand() - 0.5) * 0.45,
            2.2 + this._rand() * 1.8, 0.45 + this._rand() * 0.35, 1.95 + this._rand() * 1.1,
            0.46, 0.24, 0.16, 0.16, -0.18, 0.65, 0.55, SK_STEAM, 0
          );
        } else {
          // Drifting glowing incandescent ember spark
          this._spawnSoft(
            x, q.y + 0.08, z,
            (this._rand() - 0.5) * 0.75, 1.15 + this._rand() * 1.65, (this._rand() - 0.5) * 0.75,
            1.6 + this._rand() * 1.6, 0.065 + this._rand() * 0.055, 0.015,
            2.2, 0.78 + this._rand() * 0.55, 0.16, 0, -0.35, 0.55, 0.95, SK_EMBER, 0
          );
        }
        emitted++;
      }
    }
  }

  // 3. Stick-grenade fuse spark trail + fireball embers
  emitProjectiles(dt, shots, now, camPos) {
    if (!shots || !shots.length || !camPos) return;
    this._grenAcc += dt * (this.compact ? 35 : 75);
    const steps = this._grenAcc | 0;
    if (steps <= 0) return;
    this._grenAcc -= steps;
    const cx = camPos[0], cy = camPos[1], cz = camPos[2];
    for (let si = 0; si < shots.length; si++) {
      const s = shots[si];
      const e = Math.min(0.12, (now - s.t) / 1000);
      const px = s.p[0] + s.v[0] * e;
      const py = s.p[1] + s.v[1] * e;
      const pz = s.p[2] + s.v[2] * e;
      const d2 = (px - cx) ** 2 + (py - cy) ** 2 + (pz - cz) ** 2;
      if (d2 > 2800) continue;
      if (s.k === 'r') {
        // Stick-grenade crackling fuse sparks + thin smoke trail
        const nSp = Math.min(3, steps);
        for (let i = 0; i < nSp; i++) {
          this._spawnSpark(
            px, py + 0.06, pz,
            -s.v[0] * 0.12 + (this._rand() - 0.5) * 2.4,
            0.8 + this._rand() * 1.8,
            -s.v[2] * 0.12 + (this._rand() - 0.5) * 2.4,
            0.16 + this._rand() * 0.14, 0.019, 1.0, 0.78, 0.25, 2.8, 8.5, 0.2, 3.8, 2
          );
        }
        this._spawnSoft(
          px, py + 0.04, pz,
          (this._rand() - 0.5) * 0.3, 0.5, (this._rand() - 0.5) * 0.3,
          0.42 + this._rand() * 0.22, 0.10, 0.44,
          0.34, 0.31, 0.28, 0.26, -0.35, 2.2, 0.22, SK_SMOKE, 1
        );
      } else if (s.k === 'f' || s.k === 'o') {
        // Boss fireball / shock orb trail embers
        const fire = s.k === 'f';
        this._spawnSoft(
          px + (this._rand() - 0.5) * 0.16, py + (this._rand() - 0.5) * 0.16, pz + (this._rand() - 0.5) * 0.16,
          (this._rand() - 0.5) * 0.6, 0.4 + this._rand() * 0.6, (this._rand() - 0.5) * 0.6,
          0.32 + this._rand() * 0.22, fire ? 0.18 : 0.16, 0.04,
          fire ? 1.8 : 0.95, fire ? 0.58 : 0.28, fire ? 0.12 : 1.75,
          0, -0.3, 1.8, 0.3, SK_EMBER, 1
        );
      }
    }
  }

  // 4. Boss telegraph aura, rage glow embers & attack telegraph ground rings (scaled to 5x boss!)
  emitBosses(dt, bosses, camPos) {
    if (!bosses || !bosses.size || !camPos) return;
    this._bossAcc += dt * (this.compact ? 14 : 32);
    const steps = this._bossAcc | 0;
    if (steps <= 0) return;
    this._bossAcc -= steps;
    const cx = camPos[0], cy = camPos[1], cz = camPos[2];
    for (const b of bosses.values()) {
      if (!b.st) continue;
      const sz = Math.max(1, b.size || 1);
      const dx = b.p[0] - cx, dy = b.p[1] - cy, dz = b.p[2] - cz;
      if (dx * dx + dy * dy + dz * dz > (60 * Math.sqrt(sz)) ** 2) continue;
      const rage = b.hp < 0.45;
      const atk = b.atk || 0;
      // Telegraph ground pulse ring on attack transition
      if (atk > 0 && atk !== b._vfxAtk) {
        b._vfxAtk = atk;
        const r0 = 1.1 * sz, r1 = (atk === 3 ? 4.8 : 3.6) * sz;
        if (atk === 1) this.spawnRing(b.p[0], b.p[1] + 0.18, b.p[2], 0, 1, 0, r0, r1, 0.55, 1.9, 0.62, 0.14);
        else if (atk === 2) this.spawnRing(b.p[0], b.p[1] + 0.18, b.p[2], 0, 1, 0, r0, r1 * 1.15, 0.65, 1.35, 0.25, 2.0);
        else if (atk === 3) this.spawnRing(b.p[0], b.p[1] + 0.18, b.p[2], 0, 1, 0, r0 * 0.8, r1, 0.50, 2.0, 0.22, 0.18);
      } else if (atk === 0) {
        b._vfxAtk = 0;
      }
      // Rising rage / telegraph aura motes scaled to boss size
      const n = Math.min(4, Math.max(1, Math.round(steps * (rage ? 1.5 : 0.75) * (atk > 0 ? 1.35 : 1))));
      for (let i = 0; i < n; i++) {
        const a = this._rand() * 6.283;
        const rad = (0.9 + this._rand() * 1.45) * sz;
        const h = this._rand() * 3.2 * sz;
        const cr = atk === 1 ? 2.1 : rage ? 2.1 : 1.15;
        const cg = atk === 1 ? 0.65 : rage ? 0.22 : 0.28;
        const cb = atk === 2 ? 2.2 : rage ? 0.45 : 1.95;
        this._spawnSoft(
          b.p[0] + Math.cos(a) * rad, b.p[1] + 0.2 + h, b.p[2] + Math.sin(a) * rad,
          Math.cos(a) * 0.4 * sz, (0.9 + this._rand() * 1.4) * Math.sqrt(sz), Math.sin(a) * 0.4 * sz,
          0.85 + this._rand() * 0.75, 0.14 * Math.sqrt(sz), 0.03 * Math.sqrt(sz),
          cr, cg, cb, 0, -0.6, 0.9, 0.6, SK_EMBER, 1
        );
      }
    }
  }

  _getBeaconLoot(worldLoot) {
    if (!worldLoot || !worldLoot.length) return null;
    if (this._lootCacheRef === worldLoot && this._lootCacheLen === worldLoot.length) return this._lootBeacons;
    const out = [];
    for (let i = 0; i < worldLoot.length; i++) {
      const l = worldLoot[i];
      if (!l) continue;
      const k = l.k;
      if (k === 'j' || k === 'w' || k === 'k' || k === 'u') out.push(i, l);
    }
    this._lootCacheRef = worldLoot;
    this._lootCacheLen = worldLoot.length;
    this._lootBeacons = out;
    return out;
  }

  _ensureUseCaches(uses) {
    if (!uses || !uses.length) return;
    if (this._useCacheRef === uses && this._useCacheLen === uses.length) return;
    const grid = new Map();
    const shafts = [];
    for (let i = 0; i < uses.length; i++) {
      const u = uses[i];
      if (!u || !u.p) continue;
      const k = u.kind;
      if (k === 'chest' || k === 'idol' || k === 'heart') {
        const gx = Math.floor(u.p[0] / 32), gz = Math.floor(u.p[2] / 32);
        const key = (gx + 2048) * 4096 + (gz + 2048);
        let bucket = grid.get(key);
        if (!bucket) grid.set(key, bucket = []);
        bucket.push(u);
      }
      if (k === 'heart' || k === 'idol' || k === 'elev') shafts.push(i, u);
    }
    this._useCacheRef = uses;
    this._useCacheLen = uses.length;
    this._useBeaconGrid = grid;
    this._useShaftList = shafts;
  }

  _getBrightPanelGrid(panels) {
    if (!panels || !panels.length) return null;
    if (this._panelCacheRef === panels && this._panelCacheLen === panels.length) return this._panelGrid;
    const grid = new Map();
    for (let i = 0; i < panels.length; i++) {
      const l = panels[i];
      if (!l || l[7] || l[5] < 0.62) continue;
      const gx = Math.floor(l[0] / 32), gz = Math.floor(l[2] / 32);
      const key = (gx + 2048) * 4096 + (gz + 2048);
      let bucket = grid.get(key);
      if (!bucket) grid.set(key, bucket = []);
      bucket.push(l);
    }
    this._panelCacheRef = panels;
    this._panelCacheLen = panels.length;
    this._panelGrid = grid;
    return grid;
  }

  // 5. Crisp loot-beacon shimmer particles for relics, weapons, chests, idols, hearts, and nearby drops
  emitLootBeacons(dt, worldLoot, taken, uses, got, drops, camPos) {
    if (!camPos) return;
    this._lootAcc += dt * (this.compact ? 6 : 16);
    const steps = this._lootAcc | 0;
    if (steps <= 0) return;
    this._lootAcc -= steps;
    const cx = camPos[0], cy = camPos[1], cz = camPos[2];
    const maxD2 = this.compact ? 484 : 900; // 22m / 30m
    let budget = steps;

    // Priority 1: pre-filtered relics ('j'), weapons ('w'), hearts ('k') & upgrades ('u')
    const bl = this._getBeaconLoot(worldLoot);
    if (bl) {
      for (let idx = 0; idx < bl.length && budget > 0; idx += 2) {
        const i = bl[idx];
        if (taken.has(i)) continue;
        const l = bl[idx + 1];
        const dx = l.p[0] - cx, dy = l.p[1] - cy, dz = l.p[2] - cz;
        if (dx * dx + dy * dy + dz * dz > maxD2) continue;
        if (this._rand() > 0.35) continue;
        const a = this._rand() * 6.283, r = 0.08 + this._rand() * 0.26;
        const isRelic = l.k === 'j';
        const isHeart = l.k === 'k';
        this._spawnSoft(
          l.p[0] + Math.cos(a) * r, l.p[1] + 0.18 + this._rand() * 0.35, l.p[2] + Math.sin(a) * r,
          (this._rand() - 0.5) * 0.12, 0.55 + this._rand() * 0.55, (this._rand() - 0.5) * 0.12,
          0.95 + this._rand() * 0.65, isRelic ? 0.11 : 0.085, 0.02,
          isRelic ? 1.55 : isHeart ? 1.9 : 1.75,
          isRelic ? 0.92 : isHeart ? 0.32 : 1.38,
          isRelic ? 2.1 : isHeart ? 0.45 : 0.52,
          0, -0.15, 0.9, 0.22, SK_LOOT, 0
        );
        budget--;
      }
    }

    // Priority 2: spatially bucketed unopened chests, idols, hearts (3x3 32m XZ neighborhood)
    if (uses && budget > 0) {
      this._ensureUseCaches(uses);
      const grid = this._useBeaconGrid;
      if (grid && grid.size) {
        const gcx = Math.floor(cx / 32), gcz = Math.floor(cz / 32);
        for (let ox = -1; ox <= 1 && budget > 0; ox++) {
          const row = (gcx + ox + 2048) * 4096;
          for (let oz = -1; oz <= 1 && budget > 0; oz++) {
            const bucket = grid.get(row + (gcz + oz + 2048));
            if (!bucket) continue;
            for (let i = 0; i < bucket.length && budget > 0; i++) {
              const u = bucket[i];
              if (got?.has(u.id)) continue;
              const dx = u.p[0] - cx, dy = u.p[1] - cy, dz = u.p[2] - cz;
              if (dx * dx + dy * dy + dz * dz > maxD2) continue;
              if (this._rand() > 0.4) continue;
              const a = this._rand() * 6.283, r = 0.15 + this._rand() * 0.42;
              const isChest = u.kind === 'chest';
              this._spawnSoft(
                u.p[0] + Math.cos(a) * r, u.p[1] + (isChest ? -0.35 : 0.2) + this._rand() * 0.4, u.p[2] + Math.sin(a) * r,
                0, 0.48 + this._rand() * 0.45, 0,
                1.1 + this._rand() * 0.7, 0.10, 0.02,
                isChest ? 1.75 : 1.45, isChest ? 1.30 : 0.62, isChest ? 0.45 : 2.05,
                0, -0.12, 0.8, 0.24, SK_LOOT, 0
              );
              budget--;
            }
          }
        }
      }
    }

    // Priority 3: live enemy drops
    if (drops && budget > 0) {
      for (const d of drops.values()) {
        if (budget <= 0) break;
        const dx = d.p[0] - cx, dy = d.p[1] - cy, dz = d.p[2] - cz;
        if (dx * dx + dy * dy + dz * dz > maxD2) continue;
        if (this._rand() > 0.35) continue;
        const a = this._rand() * 6.283, r = this._rand() * 0.24;
        const cr = d.k === 'e' ? 0.35 : d.k === 'r' ? 0.65 : d.k === 'h' || d.k === 'k' ? 1.85 : 1.75;
        const cg = d.k === 'e' ? 1.75 : d.k === 'r' ? 1.35 : d.k === 'h' || d.k === 'k' ? 0.45 : 1.35;
        const cb = d.k === 'e' ? 0.95 : d.k === 'r' ? 1.95 : d.k === 'h' || d.k === 'k' ? 0.42 : 0.45;
        this._spawnSoft(
          d.p[0] + Math.cos(a) * r, d.p[1] + 0.14, d.p[2] + Math.sin(a) * r,
          0, 0.5 + this._rand() * 0.4, 0,
          0.85 + this._rand() * 0.45, 0.08, 0.015,
          cr, cg, cb, 0, -0.12, 1.0, 0.18, SK_LOOT, 0
        );
        budget--;
      }
    }
  }

  // Set/override one volumetric light shaft slot directly (zero allocations)
  setLightShaft(idx, x, y, z, width, height, r, g, b, alpha, tiltX = 0, tiltZ = 0, phase = 0) {
    if (idx < 0 || idx >= this.shMax || !fin(x, y, z)) return;
    this.shpx[idx] = x; this.shpy[idx] = y; this.shpz[idx] = z;
    this.shw[idx] = Math.max(0.4, width); this.shh[idx] = Math.max(1.0, height);
    this.shtx[idx] = tiltX; this.shtz[idx] = tiltZ;
    this.shcr[idx] = r; this.shcg[idx] = g; this.shcb[idx] = b;
    this.shalpha[idx] = Math.max(0, Math.min(0.35, alpha));
    this.shphase[idx] = phase;
    if (idx >= this.shCount) this.shCount = idx + 1;
    this._shaftsDirty = true;
  }

  // Zero-allocation insertion into bounded volumetric light-shaft pool (keeps top shMax scored shafts)
  _offerShaft(score, x, y, z, width, height, r, g, b, alpha, tiltX, tiltZ, phase) {
    if (score <= 0 || alpha < 0.004 || !fin(x, y, z)) return;
    const max = this.shMax;
    let pos = this.shCount;
    if (pos >= max) {
      if (score <= this._shScore[max - 1]) return;
      pos = max - 1;
    } else {
      this.shCount = pos + 1;
    }
    while (pos > 0 && score > this._shScore[pos - 1]) {
      this._shScore[pos] = this._shScore[pos - 1];
      this.shpx[pos] = this.shpx[pos - 1]; this.shpy[pos] = this.shpy[pos - 1]; this.shpz[pos] = this.shpz[pos - 1];
      this.shw[pos] = this.shw[pos - 1]; this.shh[pos] = this.shh[pos - 1];
      this.shtx[pos] = this.shtx[pos - 1]; this.shtz[pos] = this.shtz[pos - 1];
      this.shcr[pos] = this.shcr[pos - 1]; this.shcg[pos] = this.shcg[pos - 1]; this.shcb[pos] = this.shcb[pos - 1];
      this.shalpha[pos] = this.shalpha[pos - 1]; this.shphase[pos] = this.shphase[pos - 1];
      pos--;
    }
    this._shScore[pos] = score;
    this.shpx[pos] = x; this.shpy[pos] = y; this.shpz[pos] = z;
    this.shw[pos] = width; this.shh[pos] = height;
    this.shtx[pos] = tiltX; this.shtz[pos] = tiltZ;
    this.shcr[pos] = r; this.shcg[pos] = g; this.shcb[pos] = b;
    this.shalpha[pos] = alpha; this.shphase[pos] = phase;
  }

  // Refresh pool-allocated volumetric light shafts around sunlit openings, bright ceiling panels, and portals (zero GC)
  syncLightShafts(camPos, inRoom, world, mood = 0, ambientLight = 0.25) {
    this.shCount = 0;
    this._shaftsDirty = true;
    if (!camPos || !fin(camPos[0], camPos[1], camPos[2])) return;
    const cx = camPos[0], cy = camPos[1], cz = camPos[2];
    const maxDist = this.compact ? 24 : 38;
    const maxDist2 = maxDist * maxDist;
    const moodScale = 1 - Math.max(0, Math.min(1, mood)) * 0.42;
    const floorHint = inRoom?.b ? inRoom.b[2] : (cy - 6);
    const isOpenSky = !!(inRoom && (inRoom.garden || inRoom.th === 'sky' || inRoom.th === 'sky-lobby' || inRoom.th === 'inner-court' || inRoom.m?.[2] === 20 || inRoom.m?.[2] === 22));

    // 1. Spatially bucketed bright ceiling panels & skylight openings from world layout
    const panels = world?.l?.w?.panels;
    const pGrid = this._getBrightPanelGrid(panels);
    if (pGrid && pGrid.size) {
      const minBright = this.compact ? 0.95 : 0.62;
      const radCells = this.compact ? 1 : 2;
      const gcx = Math.floor(cx / 32), gcz = Math.floor(cz / 32);
      for (let ox = -radCells; ox <= radCells; ox++) {
        const row = (gcx + ox + 2048) * 4096;
        for (let oz = -radCells; oz <= radCells; oz++) {
          const bucket = pGrid.get(row + (gcz + oz + 2048));
          if (!bucket) continue;
          for (let i = 0; i < bucket.length; i++) {
            const l = bucket[i];
            const bright = l[5];
            if (bright < minBright) continue;
            const dx = l[0] - cx, dy = l[1] - cy, dz = l[2] - cz;
            if (dy < -1.5 || dy > 32) continue;
            const d2 = dx * dx + dy * dy + dz * dz;
            if (d2 > maxDist2) continue;
            const dist = Math.sqrt(d2);
            const w = Math.max(1.2, Math.min(5.2, Math.max(l[3], l[4]) * 1.45));
            const h = Math.max(2.5, Math.min(22, l[1] - floorHint));
            const tint = PANEL_TINT[l[6]] || PANEL_TINT[4];
            const alpha = Math.min(0.11, (0.022 + Math.min(1.6, bright) * 0.032) * (isOpenSky ? 1.35 : 1.0) * moodScale * (this.compact ? 0.72 : 1.0));
            const score = (bright * 24 + (l[3] + l[4]) * 2.5) / (1 + dist * 0.09);
            const tilt = isOpenSky ? 0.14 : 0.04;
            this._offerShaft(
              score, l[0], l[1] - h, l[2], w, h,
              tint[0], tint[1], tint[2], alpha, tilt, tilt * 0.6, (l[0] * 0.37 + l[2] * 0.29)
            );
          }
        }
      }
    }

    // 2. Sunlit garden / high sky-vault god-ray anchor when open overhead
    if (isOpenSky && inRoom?.b && ambientLight > 0.06) {
      const b = inRoom.b;
      const rw = b[1] - b[0], rd = b[5] - b[4], rh = Math.min(28, b[3] - b[2]);
      if (rw > 6 && rd > 6 && rh > 6) {
        const sx = Math.max(b[0] + 3, Math.min(b[1] - 3, cx + 4));
        const sz = Math.max(b[4] + 3, Math.min(b[5] - 3, cz + 3));
        const alpha = Math.min(0.12, 0.068 * moodScale * (this.compact ? 0.7 : 1.0));
        this._offerShaft(
          42, sx, b[2], sz, Math.min(6.0, Math.min(rw, rd) * 0.28), rh,
          1.08, 1.00, 0.84, alpha, 0.18, 0.11, 1.7
        );
      }
    }

    // 3. Portal / sanctum accent shafts around pre-filtered idols, hearts & elevators
    const uses = world?.l?.w?.uses;
    if (uses && uses.length && !this.compact) {
      this._ensureUseCaches(uses);
      const su = this._useShaftList;
      if (su) {
        for (let idx = 0; idx < su.length; idx += 2) {
          const i = su[idx], u = su[idx + 1], p = u.p;
          const dx = p[0] - cx, dy = p[1] - cy, dz = p[2] - cz;
          const d2 = dx * dx + dy * dy + dz * dz;
          if (d2 > maxDist2) continue;
          const isHeart = u.kind === 'heart';
          const isElev = u.kind === 'elev';
          this._offerShaft(
            30 / (1 + Math.sqrt(d2) * 0.1), p[0], p[1] - 0.5, p[2],
            isElev ? 2.8 : 1.6, isElev ? 11 : 6.5,
            isHeart ? 1.15 : isElev ? 0.75 : 1.1,
            isHeart ? 0.38 : isElev ? 0.96 : 0.88,
            isHeart ? 1.45 : isElev ? 1.15 : 0.44,
            0.062 * moodScale, 0.0, 0.0, i * 1.1
          );
        }
      }
    }
  }

  // 6. Dream sunlit dust motes, Nightmare eerie ash, live spatial GI driver, volumetric light shafts, and depth-layered atmospheric haze
  emitAtmosphere(dt, camPos, inRoom, mood, ambientLight, world) {
    if (!camPos) return;
    const cx = camPos[0], cy = camPos[1], cz = camPos[2];

    // Live water proximity from active nearest-pool uniforms (zero allocations)
    let wNear = 0;
    const uP = PU.uP.value, uPh = PU.uPh.value;
    for (let i = 0; i < 4; i++) {
      const p = uP[i];
      if (p.y <= p.x) continue;
      const dx = p.x > cx ? p.x - cx : cx > p.y ? cx - p.y : 0;
      const dz = p.z > cz ? p.z - cz : cz > p.w ? cz - p.w : 0;
      const dy = Math.abs(uPh[i].x - cy);
      const d = Math.hypot(dx, dy * 0.7, dz);
      if (d < 16) {
        const k = 1 - d / 16;
        if (k > wNear) wNear = k;
      }
    }
    this._waterNear = wNear;
    this._bubbleTimer -= bv.bv_frame(dt);
    if (this._bubbleTimer <= 0 && waterAt(cx, cy, cz) !== null) {
      this.emitBubbles(camPos, this.compact ? 1 : 3);
      this._bubbleTimer = .18;
    }

    // Drive real-time Dual-Hemisphere Multi-Bounce GI uniforms smoothly on every frame (zero GC)
    const opts = this._giOpts;
    opts.camY = cy;
    opts.mood = mood || 0;
    opts.waterNear = wNear;
    opts.lavaNear = this._lavaNear;
    computeRoomGI(inRoom, opts, this._giTmp);
    const blend = 1 - Math.exp(-Math.min(0.1, Math.max(0.001, dt)) * 3.8);
    setSpatialGI(this._giTmp, blend);

    // Periodically refresh pool-allocated volumetric light shafts (<= 0.05 ms/frame, zero GC)
    this._shaftTimer -= dt;
    if (this._shaftTimer <= 0 || inRoom !== this._lastRoomRef) {
      this._lastRoomRef = inRoom;
      this._shaftTimer = this.compact ? 0.55 : 0.35;
      this.syncLightShafts(camPos, inRoom, world, mood, ambientLight);
    }

    // Sunlit dust motes (Dream mode in lit spaces) / Cold eerie ash (Nightmare mode)
    this._moteAcc += dt * (this.compact ? 4.5 : 13.0);
    const mSteps = this._moteAcc | 0;
    if (mSteps > 0) {
      this._moteAcc -= mSteps;
      const bright = ambientLight > 0.09;
      for (let i = 0; i < Math.min(3, mSteps); i++) {
        const a = this._rand() * 6.283;
        const rad = 1.6 + this._rand() * (this.compact ? 9.5 : 14.5);
        const px = cx + Math.cos(a) * rad;
        const py = cy + (this._rand() - 0.35) * 4.8;
        const pz = cz + Math.sin(a) * rad;
        if (world && world.at(px, py, pz)) continue;
        if (mood < 0.5 && bright) {
          // Dream sunlit golden-white dust mote
          this._spawnSoft(
            px, py, pz,
            (this._rand() - 0.5) * 0.14, 0.04 + this._rand() * 0.10, (this._rand() - 0.5) * 0.14,
            4.2 + this._rand() * 3.4, 0.032 + this._rand() * 0.038, 0.022,
            1.15, 1.04, 0.82, 0, 0, 0.25, 0.18, SK_MOTE, 0
          );
        } else if (mood >= 0.5) {
          // Nightmare sparse cold ash mote
          this._spawnSoft(
            px, py + 1.2, pz,
            (this._rand() - 0.5) * 0.22, -0.16 - this._rand() * 0.14, (this._rand() - 0.5) * 0.22,
            3.6 + this._rand() * 2.8, 0.04 + this._rand() * 0.035, 0.02,
            0.48, 0.54, 0.62, 0.34, 0, 0.35, 0.24, SK_MOTE, 0
          );
        }
      }
    }

    // Depth-layered low atmospheric haze in humid pool halls & tall chambers (strictly bounded)
    if (inRoom?.b && (wNear > 0.25 || this._giTmp.height > 10) && ambientLight > 0.05) {
      this._hazeAcc += dt * (this.compact ? 0.9 : 2.4);
      const hSteps = this._hazeAcc | 0;
      if (hSteps > 0) {
        this._hazeAcc -= hSteps;
        const gi = this._giTmp;
        const b = inRoom.b;
        const a = this._rand() * 6.283;
        const rad = 5.5 + this._rand() * (this.compact ? 9.0 : 16.0);
        const px = Math.max(b[0] + 1.5, Math.min(b[1] - 1.5, cx + Math.cos(a) * rad));
        const pz = Math.max(b[4] + 1.5, Math.min(b[5] - 1.5, cz + Math.sin(a) * rad));
        const py = b[2] + 0.8 + this._rand() * Math.min(4.5, gi.height * 0.45);
        if (!world || !world.at(px, py, pz)) {
          this._spawnSoft(
            px, py, pz,
            (this._rand() - 0.5) * 0.22, 0.03 + this._rand() * 0.05, (this._rand() - 0.5) * 0.22,
            5.5 + this._rand() * 4.5, 2.0 + this._rand() * 1.4, 3.8 + this._rand() * 2.0,
            gi.ground[0] * 0.55 + gi.sky[0] * 0.30,
            gi.ground[1] * 0.55 + gi.sky[1] * 0.30,
            gi.ground[2] * 0.55 + gi.sky[2] * 0.30,
            (this.compact ? 0.042 : 0.058) * (1 - mood * 0.3),
            0, 0.14, 0.10, SK_CLOUD, 0
          );
        }
      }
    }

    // Orchard cavern & high sky-vault soft drifting indoor cloud wisps
    const isOrchardSky = !!(inRoom && ((inRoom.garden && (inRoom.b[3] - inRoom.b[2] > 24 || inRoom.m?.[2] === 20 || inRoom.m?.[2] === 22)) || (inRoom.th === 'sky' && inRoom.b[3] - inRoom.b[2] > 16)));
    if (isOrchardSky) {
      this._cloudAcc += dt * (this.compact ? 1.8 : 4.6);
      const cSteps = this._cloudAcc | 0;
      if (cSteps > 0) {
        this._cloudAcc -= cSteps;
        const b = inRoom.b;
        const ceilY = b[3];
        const floorY = b[2];
        for (let i = 0; i < Math.min(2, cSteps); i++) {
          const px = b[0] + 4 + this._rand() * Math.max(4, (b[1] - b[0]) - 8);
          const pz = b[4] + 4 + this._rand() * Math.max(4, (b[5] - b[4]) - 8);
          const highLayer = this._rand() < 0.72;
          const py = highLayer
            ? ceilY - 6 - this._rand() * Math.min(18, (ceilY - floorY) * 0.35)
            : floorY + 11 + this._rand() * 14;
          const tint = 1 - mood * 0.45;
          this._spawnSoft(
            px, py, pz,
            0.35 + this._rand() * 0.45, (this._rand() - 0.5) * 0.06, (this._rand() - 0.5) * 0.18,
            8.5 + this._rand() * 6.5,
            highLayer ? 3.8 + this._rand() * 2.6 : 2.2 + this._rand() * 1.4,
            highLayer ? 7.2 + this._rand() * 3.8 : 4.2 + this._rand() * 2.0,
            0.84 * tint, 0.90 * tint, 0.96 * tint,
            (highLayer ? 0.11 : 0.065) * (1 - mood * 0.35),
            0, 0.08, 0.14, SK_CLOUD, 0
          );
        }
      }
    }
  }

  // ---- Update simulation & GPU buffers (zero allocations!) ----

  update(dt, world) {
    const h = bv.bv_frame(dt);
    this._time += h;
    this._updateCasings(h, world);
    if (this._muzzleT > 0) this._muzzleT = Math.max(0, this._muzzleT - h);

    // Update soft particles
    for (let i = this.sCount - 1; i >= 0; i--) {
      const age = this.sage[i] + h;
      if (age >= this.slife[i]) {
        const last = --this.sCount;
        if (i !== last) {
          this.spx[i] = this.spx[last]; this.spy[i] = this.spy[last]; this.spz[i] = this.spz[last];
          this.svx[i] = this.svx[last]; this.svy[i] = this.svy[last]; this.svz[i] = this.svz[last];
          this.sage[i] = this.sage[last]; this.slife[i] = this.slife[last];
          this.ss0[i] = this.ss0[last]; this.ss1[i] = this.ss1[last];
          this.scr[i] = this.scr[last]; this.scg[i] = this.scg[last]; this.scb[i] = this.scb[last];
          this.salpha[i] = this.salpha[last]; this.sgrav[i] = this.sgrav[last];
          this.sdrag[i] = this.sdrag[last]; this.sturb[i] = this.sturb[last];
          this.skind[i] = this.skind[last]; this.sphase[i] = this.sphase[last];
        }
        continue;
      }
      this.sage[i] = age;
      const phase = this.sphase[i], drag = this.sdrag[i], turb = this.sturb[i], isBub = this.skind[i] === SK_BUBBLE ? 1 : 0;
      const vx = bv.bv_particle_step_horiz(this.svx[i], drag, age, phase, turb, isBub, h);
      const vy = bv.bv_particle_step(this.svy[i], this.sgrav[i], drag, h);
      const vz = bv.bv_particle_step_horiz(this.svz[i], drag, age, phase + 1.57, turb, isBub, h);
      this.svx[i] = vx; this.svy[i] = vy; this.svz[i] = vz;
      this.spx[i] = bv.bv_particle_move(this.spx[i], vx, h);
      this.spy[i] = bv.bv_particle_move(this.spy[i], vy, h);
      this.spz[i] = bv.bv_particle_move(this.spz[i], vz, h);
    }

    // Update solid sparks / droplets / debris
    for (let i = this.kCount - 1; i >= 0; i--) {
      const age = this.kage[i] + h;
      if (age >= this.klife[i]) {
        const last = --this.kCount;
        if (i !== last) {
          this.kpx[i] = this.kpx[last]; this.kpy[i] = this.kpy[last]; this.kpz[i] = this.kpz[last];
          this.kvx[i] = this.kvx[last]; this.kvy[i] = this.kvy[last]; this.kvz[i] = this.kvz[last];
          this.kage[i] = this.kage[last]; this.klife[i] = this.klife[last];
          this.ksize[i] = this.ksize[last]; this.krot[i] = this.krot[last];
          this.kcr[i] = this.kcr[last]; this.kcg[i] = this.kcg[last]; this.kcb[i] = this.kcb[last];
          this.kglow[i] = this.kglow[last]; this.kgrav[i] = this.kgrav[last];
          this.kbounce[i] = this.kbounce[last]; this.kstretch[i] = this.kstretch[last]; this.kdrag[i] = this.kdrag[last];
        }
        continue;
      }
      this.kage[i] = age;
      const drag = this.kdrag[i], bo = this.kbounce[i];
      let vx = bv.bv_particle_step(this.kvx[i], 0, drag, h);
      let vy = bv.bv_particle_step(this.kvy[i], this.kgrav[i], drag, h);
      let vz = bv.bv_particle_step(this.kvz[i], 0, drag, h);
      let px = bv.bv_particle_move(this.kpx[i], vx, h);
      let py = bv.bv_particle_move(this.kpy[i], vy, h);
      let pz = bv.bv_particle_move(this.kpz[i], vz, h);
      if (bo > .01 && world?.at?.(px, py, pz)) {
        const hitX = world.at(px, this.kpy[i], this.kpz[i]);
        const hitY = world.at(this.kpx[i], py, this.kpz[i]);
        const hitZ = world.at(this.kpx[i], this.kpy[i], pz);
        if (hitX) px = this.kpx[i];
        if (hitY) py = this.kpy[i];
        if (hitZ) pz = this.kpz[i];
        vx = bv.bv_particle_reflect(vx, bo, hitX, hitY);
        vy = bv.bv_particle_reflect(vy, bo, hitY, 0);
        vz = bv.bv_particle_reflect(vz, bo, hitZ, hitY);
      }
      this.kpx[i] = px; this.kpy[i] = py; this.kpz[i] = pz;
      this.kvx[i] = vx; this.kvy[i] = vy; this.kvz[i] = vz;
      this.krot[i] += h * 6.0;
    }

    // Update glowing tracers
    for (let i = this.tCount - 1; i >= 0; i--) {
      const age = this.tage[i] + h;
      if (age >= this.tlife[i]) {
        const last = --this.tCount;
        if (i !== last) {
          this.tax[i] = this.tax[last]; this.tay[i] = this.tay[last]; this.taz[i] = this.taz[last];
          this.tbx[i] = this.tbx[last]; this.tby[i] = this.tby[last]; this.tbz[i] = this.tbz[last];
          this.tage[i] = this.tage[last]; this.tlife[i] = this.tlife[last];
          this.twidth[i] = this.twidth[last];
          this.tcr[i] = this.tcr[last]; this.tcg[i] = this.tcg[last]; this.tcb[i] = this.tcb[last];
        }
        continue;
      }
      this.tage[i] = age;
    }

    // Update shockwave rings
    for (let i = this.rCount - 1; i >= 0; i--) {
      const age = this.rage[i] + h;
      if (age >= this.rlife[i]) {
        const last = --this.rCount;
        if (i !== last) {
          this.rpx[i] = this.rpx[last]; this.rpy[i] = this.rpy[last]; this.rpz[i] = this.rpz[last];
          this.rnx[i] = this.rnx[last]; this.rny[i] = this.rny[last]; this.rnz[i] = this.rnz[last];
          this.rage[i] = this.rage[last]; this.rlife[i] = this.rlife[last];
          this.rr0[i] = this.rr0[last]; this.rr1[i] = this.rr1[last];
          this.rcr[i] = this.rcr[last]; this.rcg[i] = this.rcg[last]; this.rcb[i] = this.rcb[last];
        }
        continue;
      }
      this.rage[i] = age;
    }
  }

  // Push pooled particles into Cubes & Soft, and update InstancedMeshes
  drawCubesInto(cubes) {
    for (let i = 0; i < this.kCount; i++) {
      const fade = bv.bv_particle_fade(0, this.kage[i], this.klife[i], 0);
      const sz = this.ksize[i] * (.4 + .6*fade);
      const st = this.kstretch[i];
      if (st > 1.05) {
        const vx = this.kvx[i], vy = this.kvy[i], vz = this.kvz[i];
        const sp = Math.hypot(vx, vy, vz) || 1;
        const pitch = -Math.asin(Math.max(-1, Math.min(1, vy / sp)));
        const yaw = Math.atan2(vx, vz);
        const len = Math.min(st, 1 + sp * 0.45);
        cubes.add(this.kpx[i], this.kpy[i], this.kpz[i], sz, this.kcr[i], this.kcg[i], this.kcb[i], this.kglow[i] * fade, pitch, yaw, 0.75, 0.75, len);
      } else {
        const r = this.krot[i];
        cubes.add(this.kpx[i], this.kpy[i], this.kpz[i], sz, this.kcr[i], this.kcg[i], this.kcb[i], this.kglow[i] * fade, r, r * 0.7, 1, 1, 1);
      }
    }
  }

  drawSoftInto(soft) {
    for (let i = 0; i < this.sCount; i++) {
      const kind = this.skind[i];
      const mode = kind === SK_BUBBLE ? 3 : kind === SK_MOTE ? 5 :
        kind === SK_EMBER || kind === SK_LOOT ? 4 : 1;
      const mult = bv.bv_particle_fade(mode, this.sage[i], this.slife[i], this.sphase[i]);
      if (mult <= 0) continue;
      const sz = bv.bv_particle_size(this.ss0[i], this.ss1[i], this.sage[i], this.slife[i], 0);
      const a = this.salpha[i];
      if (a <= 0) {
        // Additive glow sprite (Soft treats a <= 0 as additive)
        soft.add(this.spx[i], this.spy[i], this.spz[i], sz, this.scr[i] * mult, this.scg[i] * mult, this.scb[i] * mult, 0);
      } else {
        soft.add(this.spx[i], this.spy[i], this.spz[i], sz, this.scr[i], this.scg[i], this.scb[i], a * mult);
      }
    }
  }

  syncMeshes() {
    // Update glowing tracer InstancedMesh
    if (this.tracerMesh) {
      const n = this.tCount;
      this.tracerMesh.count = n;
      this.tracerMesh.visible = n > 0;
      if (n > 0) {
        for (let i = 0; i < n; i++) {
          const u = this.tage[i] / this.tlife[i];
          const dx = this.tbx[i] - this.tax[i];
          const dy = this.tby[i] - this.tay[i];
          const dz = this.tbz[i] - this.taz[i];
          const total = Math.hypot(dx, dy, dz) || 0.01;
          const segLen = Math.min(total, Math.max(2.2, total * 0.42));
          const head = Math.min(1.0, u * 1.55 + 0.12);
          const tail = Math.max(0.0, head - segLen / total);
          const drawLen = Math.max(0.25, (head - tail) * total);
          _v1.set(this.tax[i] + dx * tail, this.tay[i] + dy * tail, this.taz[i] + dz * tail);
          _v2.set(dx / total, dy / total, dz / total);
          _q1.setFromUnitVectors(_zAxis, _v2);
          const w = this.twidth[i] * (1 - u * 0.45);
          _v3.set(w, w, drawLen);
          _m4.compose(_v1, _q1, _v3);
          this.tracerMesh.setMatrixAt(i, _m4);
          this.tColAttr.setXYZW(i, this.tcr[i], this.tcg[i], this.tcb[i], (1 - u) * (1 - u * 0.35));
        }
        const im = this.tracerMesh.instanceMatrix;
        im.clearUpdateRanges(); im.addUpdateRange(0, n * 16); im.needsUpdate = true;
        this.tColAttr.clearUpdateRanges(); this.tColAttr.addUpdateRange(0, n * 4); this.tColAttr.needsUpdate = true;
      }
    }

    // Update expanding shockwave ring InstancedMesh
    if (this.ringMesh) {
      const n = this.rCount;
      this.ringMesh.count = n;
      this.ringMesh.visible = n > 0;
      if (n > 0) {
        for (let i = 0; i < n; i++) {
          const rad = bv.bv_particle_size(this.rr0[i], this.rr1[i], this.rage[i], this.rlife[i], 1);
          _v1.set(this.rpx[i], this.rpy[i], this.rpz[i]);
          _v2.set(this.rnx[i], this.rny[i], this.rnz[i]);
          _q1.setFromUnitVectors(_zAxis, _v2);
          _v3.set(rad, rad, rad);
          _m4.compose(_v1, _q1, _v3);
          this.ringMesh.setMatrixAt(i, _m4);
          const a = bv.bv_particle_fade(2, this.rage[i], this.rlife[i], 0);
          this.rColAttr.setXYZW(i, this.rcr[i], this.rcg[i], this.rcb[i], a);
        }
        const im = this.ringMesh.instanceMatrix;
        im.clearUpdateRanges(); im.addUpdateRange(0, n * 16); im.needsUpdate = true;
        this.rColAttr.clearUpdateRanges(); this.rColAttr.addUpdateRange(0, n * 4); this.rColAttr.needsUpdate = true;
      }
    }

    // Update volumetric light-shaft InstancedMesh only when changed (zero-GC, < 0.05 ms/frame)
    if (this.shaftMesh && this._shaftsDirty) {
      this._shaftsDirty = false;
      const n = this.shCount;
      this.shaftMesh.count = n;
      this.shaftMesh.visible = n > 0;
      if (n > 0) {
        for (let i = 0; i < n; i++) {
          _v1.set(this.shpx[i], this.shpy[i], this.shpz[i]);
          _eu.set(this.shtx[i], 0, this.shtz[i]);
          _q1.setFromEuler(_eu);
          _v3.set(this.shw[i], this.shh[i], this.shw[i]);
          _m4.compose(_v1, _q1, _v3);
          this.shaftMesh.setMatrixAt(i, _m4);
          this.shColAttr.setXYZW(i, this.shcr[i], this.shcg[i], this.shcb[i], this.shalpha[i]);
          this.shPhaseAttr.setX(i, this.shphase[i]);
        }
        const im = this.shaftMesh.instanceMatrix;
        im.clearUpdateRanges(); im.addUpdateRange(0, n * 16); im.needsUpdate = true;
        this.shColAttr.clearUpdateRanges(); this.shColAttr.addUpdateRange(0, n * 4); this.shColAttr.needsUpdate = true;
        this.shPhaseAttr.clearUpdateRanges(); this.shPhaseAttr.addUpdateRange(0, n); this.shPhaseAttr.needsUpdate = true;
      }
    }
  }

  // Update volumetric flashlight cone transform & subtle halo strength for current viewport
  setFlashlightCone(originX, originY, originZ, dirX, dirY, dirZ, power, rayDist, hasRaymarchGloss) {
    if (!this.coneMesh) return;
    if (power < 0.015 || !fin(originX, originY, originZ) || !fin(dirX, dirY, dirZ)) {
      this.coneMesh.visible = false;
      this.coneMat.uniforms.uConeK.value = 0;
      return;
    }
    const len = Math.max(1.4, Math.min(15.5, (rayDist || 12) + 0.4));
    const rad = len * 0.46; // smooth soft ~25 deg half-angle volumetric envelope
    _v1.set(originX, originY, originZ);
    _v2.set(dirX, dirY, dirZ).normalize();
    _q1.setFromUnitVectors(_zAxis, _v2);
    this.coneMesh.position.copy(_v1);
    this.coneMesh.quaternion.copy(_q1);
    this.coneMesh.scale.set(rad, rad, len);
    this.coneMesh.updateMatrixWorld();
    const baseK = hasRaymarchGloss ? 0.036 : 0.068;
    this.coneMat.uniforms.uConeK.value = Math.min(0.11, baseK * Math.min(1.3, power));
    this.coneMesh.visible = true;
  }

  // Update first-person muzzle flash mesh in gunScene for active player
  setGunMuzzle(activeWeaponMesh, w) {
    if (!this.muzzleMesh) return;
    if (this._muzzleT <= 0 || !activeWeaponMesh || !activeWeaponMesh.visible || w !== this._muzzleW || w >= 3) {
      this.muzzleMesh.visible = false;
      return;
    }
    const k = this._muzzleT / this._muzzleMax;
    const zOff = w === 1 ? 0.50 : 0.25;
    const yOff = w === 1 ? 0.045 : 0.055;
    this.muzzleMesh.position.set(
      activeWeaponMesh.position.x,
      activeWeaponMesh.position.y + yOff,
      activeWeaponMesh.position.z + zOff
    );
    this.muzzleMesh.rotation.set(0, 0, this._muzzleRoll);
    const sc = (w === 1 ? 1.45 : 0.92) * (0.65 + 0.55 * k);
    this.muzzleMesh.scale.setScalar(sc);
    this.muzzleMat.uniforms.uFlashK.value = k * k * 1.4;
    this.muzzleMesh.visible = true;
  }

  // Diagnostic / test summary
  stats() {
    return {
      casings: this.cCount, casingsMax: this.casings.length,
      remoteLights: this.remoteLights.filter(s => s.id !== null).length,
      soft: this.sCount, softMax: this.sMax,
      sparks: this.kCount, sparksMax: this.kMax,
      tracers: this.tCount, tracersMax: this.tMax,
      rings: this.rCount, ringsMax: this.rMax,
      shafts: this.shCount, shaftsMax: this.shMax,
      compact: this.compact,
      weak: this.weak,
    };
  }
}
