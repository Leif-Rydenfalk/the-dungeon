// Thin Blood 0.0.26 WASM loader + graceful fallback (<4 KB; zero heavy JS logic).
let E,P=0,A=false,V=0,S=0,I;
const W=n=>new Float32Array(E.memory.buffer,P,n);
const C=(v,a,b)=>Number.isFinite(v)?(v<a?a:v>b?b:v):a;
const O=(d,n)=>{const v=W(n),o=d||new Float32Array(n);for(let i=0;i<n;i++)o[i]=v[i];return o;};
const F=(d,a)=>{const o=d||new Float32Array(a.length);for(let i=0;i<a.length;i++)o[i]=a[i];return o;};
export const isBloodWasmActive=()=>A;
export const bloodEngineInfo=()=>({active:A,version:V,subsystems:S,exports:E?Object.keys(E).filter(k=>k.startsWith('dk_')):[]});
export const initBloodEngine=s=>A?Promise.resolve(true):(I||=(async()=>{try{
  let b=s instanceof ArrayBuffer||ArrayBuffer.isView(s)?s:null;
  if(!b){const u=new URL(s||'./dungeon-blood.wasm',import.meta.url);
    b=typeof location!=='undefined'?await fetch(u).then(r=>{if(!r.ok)throw Error(r.status);return r.arrayBuffer();}):await(await import('node:fs/promises')).readFile(u);}
  const e=(await WebAssembly.instantiate(b,{})).instance.exports;e.__wasm_call_ctors?.();
  const v=e.dk_engine_version?.()>>>0,sm=e.dk_engine_subsystems?.()>>>0,p=e.blood_alloc?.(128,16)>>>0;
  if(v!==400||sm!==63||!p)throw Error('abi');E=e;P=p;V=v;S=sm;return A=true;
}catch{return A=false;}})());
export function bloodStepKinematics(s,mx,mz,y,dt,fl=0,ws=0){
  if(A){const v=W(12);for(let i=0;i<12;i++)v[i]=s[i]||0;const r=E.dk_step_kinematics(P,12,mx,mz,y,dt,fl|0,ws);O(s,12);return r;}
  const h=C(dt,0,.1),g=!!(fl&32);if(!g)s[4]=Math.max(-28,(s[4]||0)-6.2*h);
  for(let i=0;i<3;i++)s[i]=(s[i]||0)+(s[i+3]||0)*h;return!g&&s[4]<-6?2:0;
}
export const bloodCheckMantle=(f,l,h,s,d=0,v=0)=>A?E.dk_check_mantle(f,l,h,s,d|0,v):(!d&&s>.25&&v>-6&&l-f>=.45&&l-f<=1.35&&h-l>=1.7?(l-f<=.85?1:2):0);
export function bloodSpringStep(s,t,k,z,dt){
  if(A){const v=W(2);v[0]=s[0]||0;v[1]=s[1]||0;const x=E.dk_spring_step(P,2,t,k,z,dt);O(s,2);return x;}
  return s[0]=(s[0]||0)+(t-(s[0]||0))*(1-Math.exp(-Math.sqrt(Math.max(0,k))*C(dt,0,.25)));
}
export const bloodSolveRt60=(w,h,d,l,m,hi,hu=.52,op=0,o)=>A?(E.dk_solve_rt60(w,h,d,l,m,hi,hu,op,P,8),O(o,8)):(o||new Float32Array(8)).fill(C(.161*w*h*d/Math.max(.08,2*(w*d+h*d+w*h)*m),.08,10.5));
export const bloodWallOcclusionDb=(m,th,df=0,sb=0,ds=0,o)=>A?(E.dk_wall_occlusion_db(m|0,th,df,sb,ds,P,6),O(o,6)):F(o,[th*18,th*56,th*114,.5,2400,0]);
export const bloodMinnaertHz=(r,d=0)=>A?E.dk_minnaert_hz(r,d):(3.26/C(r,.00015,.05))*Math.sqrt(1+.1*Math.max(0,d));
export const bloodErPan=(wx,wy,wz,rx,ry,rz)=>A?E.dk_er_pan(wx,wy,wz,rx,ry,rz):C((wx*rx+wy*ry+wz*rz)*.92,-.92,.92);
export function bloodHermiteInterp(a,va,b,vb,dt,t,o){
  if(A){const r=E.dk_hermite_interp(a[0],a[1],a[2],va[0],va[1],va[2],b[0],b[1],b[2],vb[0],vb[1],vb[2],dt,t,P,3),v=O(o,3);return o?r:{x:v[0],y:v[1],z:v[2],snapped:r===1};}
  const sn=Math.hypot(b[0]-a[0],b[1]-a[1],b[2]-a[2])>6,k=sn?1:C(t,0,1),v=F(o,[a[0]+(b[0]-a[0])*k,a[1]+(b[1]-a[1])*k,a[2]+(b[2]-a[2])*k]);
  return o?+sn:{x:v[0],y:v[1],z:v[2],snapped:sn};
}
export const bloodYawSlerp=(a,b,t)=>A?E.dk_yaw_slerp(a,b,t):a+((((b-a)+Math.PI)%(Math.PI*2)+Math.PI*2)%(Math.PI*2)-Math.PI)*C(t,0,1);
export const bloodHemiGi=(n,sk,gn,w=0,ao=1,o)=>A?(E.dk_hemi_gi(n[0],n[1],n[2],sk[0],sk[1],sk[2],gn[0],gn[1],gn[2],w,ao,P,5),O(o,5)):F(o,[sk[0]*ao,sk[1]*ao,sk[2]*ao,sk[1]*ao,w*ao]);
export const bloodFresnelSchlick=(c,f=.04,r=0)=>A?E.dk_fresnel_schlick(c,f,r):f+((r>0?Math.max(1-r,f):1)-f)*(1-C(c,0,1))**5;
export const bloodWeaponBallistics=(w,d,cr=0,s=0,o)=>A?(E.dk_weapon_ballistics(w|0,d,cr|0,s,P,4),O(o,4)):F(o,[22*(cr?1.8:1),.02,.2,1]);
export const bloodRaySphereHit=(o,d,c,r,m)=>A?E.dk_ray_sphere_hit(o[0],o[1],o[2],d[0],d[1],d[2],c[0],c[1],c[2],r,m):-1;
export const bloodRadarThreat=(p,y,e,k=0,m=40,o)=>A?(E.dk_radar_threat(p[0],p[1],p[2],y,e[0],e[1],e[2],k|0,m,P,4),O(o,4)):F(o,[Math.hypot(e[0]-p[0],e[2]-p[2]),0,e[1]-p[1],0]);
