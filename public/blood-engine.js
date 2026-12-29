// The kernel owns all computations. Reuse its single aligned scratch block.
import { instantiateBlood, trackBlood } from './blood-world.js';
export * from './blood-world.js';

let engine, memory, ptr, view, ready;
export const isBloodWasmActive = () => !!engine;
export const bloodEngineInfo = () => ({
  active: !!engine, version: engine ? 400 : 0, subsystems: engine ? 63 : 0,
  exports: Object.keys(engine ?? {}),
});

export function initBloodEngine(src = './dungeon-blood.wasm') {
  return ready ??= instantiateBlood(src).then(({ exports: e }) => {
    e.__wasm_call_ctors?.();
    if (e.dk_engine_version?.() !== 400 || e.dk_engine_subsystems?.() !== 63) throw Error('kernel ABI');
    ptr = e.blood_alloc(128, 16);
    if (!ptr) throw Error('kernel scratch');
    memory = e.memory;
    engine = trackBlood(e, 'dk_');
    return true;
  }).catch(() => { ready = null; return false; });
}

function scratch() {
  if (view?.buffer !== memory.buffer) view = new Float32Array(memory.buffer, ptr, 32);
  return view;
}
function copy(n, out = new Float32Array(n)) {
  const values = scratch();
  for (let i = 0; i < n; i++) out[i] = values[i];
  return out;
}

export function bloodStepKinematics(s, mx, mz, y, dt, flags = 0, ws = 0) {
  if (!engine) return 0;
  const v = scratch();
  for (let i = 0; i < 12; i++) v[i] = s[i] || 0;
  const result = engine.dk_step_kinematics(ptr, 12, mx, mz, y, dt, flags, ws);
  copy(12, s);
  return result;
}
export function bloodSpringStep(s, t, k, z, dt) {
  if (!engine) return s[0] || 0;
  const v = scratch();
  v[0] = s[0] || 0;
  v[1] = s[1] || 0;
  const x = engine.dk_spring_step(ptr, 2, t, k, z, dt);
  copy(2, s);
  return x;
}
export function bloodHermiteInterp(a, va, b, vb, dt, t, out) {
  if (!engine) return out ? -1 : { x:a[0], y:a[1], z:a[2], snapped:false };
  const rc = engine.dk_hermite_interp(a[0], a[1], a[2], va[0], va[1], va[2],
    b[0], b[1], b[2], vb[0], vb[1], vb[2], dt, t, ptr, 3);
  if (out) { copy(3, out); return rc; }
  const v = scratch();
  return { x: v[0], y: v[1], z: v[2], snapped: rc === 1 };
}
export const bloodCheckMantle = (f,l,h,s,d=0,v=0) => engine?.dk_check_mantle(f,l,h,s,d,v) ?? 0;
export const bloodMinnaertHz = (r,d=0) => engine?.dk_minnaert_hz(r,d) ?? 0;
export const bloodErPan = (x,y,z,a,b,c) => engine?.dk_er_pan(x,y,z,a,b,c) ?? 0;
export const bloodYawSlerp = (a,b,t) => engine?.dk_yaw_slerp(a,b,t) ?? 0;
export const bloodFresnelSchlick = (c,f=.04,r=0) => engine?.dk_fresnel_schlick(c,f,r) ?? 0;
export const bloodRaySphereHit = (o,d,c,r,m) =>
  engine?.dk_ray_sphere_hit(o[0],o[1],o[2],d[0],d[1],d[2],c[0],c[1],c[2],r,m) ?? -1;

export function bloodSolveRt60(w,h,d,l,m,hi,hu=.52,op=0,out) {
  if (!engine) return (out ?? new Float32Array(8)).fill(0);
  engine.dk_solve_rt60(w,h,d,l,m,hi,hu,op,ptr,8);
  return copy(8,out);
}
export function bloodWallOcclusionDb(m,th,df=0,sb=0,ds=0,out) {
  if (!engine) return (out ?? new Float32Array(6)).fill(0);
  engine.dk_wall_occlusion_db(m,th,df,sb,ds,ptr,6);
  return copy(6,out);
}
export function bloodHemiGi(n,sk,gn,w=0,ao=1,out) {
  if (!engine) return (out ?? new Float32Array(5)).fill(0);
  engine.dk_hemi_gi(n[0],n[1],n[2],sk[0],sk[1],sk[2],gn[0],gn[1],gn[2],w,ao,ptr,5);
  return copy(5,out);
}
export function bloodWeaponBallistics(w,d,cr=0,s=0,out) {
  if (!engine) return (out ?? new Float32Array(4)).fill(0);
  engine.dk_weapon_ballistics(w,d,cr,s,ptr,4);
  return copy(4,out);
}
export function bloodRadarThreat(p,y,e,k=0,m=40,out) {
  if (!engine) return (out ?? new Float32Array(4)).fill(0);
  engine.dk_radar_threat(p[0],p[1],p[2],y,e[0],e[1],e[2],k,m,ptr,4);
  return copy(4,out);
}
