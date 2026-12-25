// 3d-ui/metal: one material for everything solid. Paint with seams, rivets, chips and soot; bare metal; lamps. Colour, roughness, metal
// and glow come with each corner, so a whole console is one material and few draw calls.
import * as THREE from 'three';
export const NOISE = `float h21(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
float vn(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y); }
float fb(vec2 p){ return vn(p)*.53+vn(p*2.03+7.)*.27+vn(p*4.1+3.)*.14+vn(p*8.3+1.)*.06; }`;
export const toGeo = q => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(q.pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(q.nor, 4, true)); g.setAttribute('col', new THREE.BufferAttribute(q.col, 4, true)); g.setAttribute('mtl', new THREE.BufferAttribute(q.mtl, 4, true)); g.setAttribute('prt', new THREE.BufferAttribute(q.prt, 1)); g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e4); return g; };
// painted metal: panel seams, chipped paint, soot and embers where it is hurt, lamps that die with the power
export function metal(u = {}, o = {}) {
  const m = new THREE.MeshStandardMaterial({ ...o }), U = { uParts: { value: null }, uN: { value: 0 }, uOpen: { value: 0 }, uOn: { value: 1 }, uHot: { value: 0 }, uTime: { value: 0 }, uGhost: { value: new THREE.Vector4() }, uK: { value: 1 }, uSeam: { value: 1 }, uWear: { value: new THREE.Vector4() }, uDim: { value: 1 }, uLat: { value: null }, uGrid: { value: new THREE.Vector4() }, uLn: { value: new THREE.Vector2() }, ...u }; m.userData.u = U;
  m.onBeforeCompile = s => { Object.assign(s.uniforms, U); s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>
      attribute vec4 col; attribute vec4 mtl; attribute float prt; uniform sampler2D uParts; uniform float uN; uniform float uOpen; uniform sampler2D uLat; uniform vec4 uGrid; uniform vec2 uLn; varying vec3 vCol; varying vec4 vMtl; varying vec3 vObj; varying vec3 vON; varying vec4 vPart;`).replace('#include <begin_vertex>', `#include <begin_vertex>
      vCol=col.rgb*col.rgb; vMtl=mtl; vObj=position; vON=normal; vPart=uN>.5?texelFetch(uParts,ivec2(int(prt+.5),0),0):vec4(1.,1.,0.,0.); vMtl.w=floor(mtl.w*255.+.5);
      if(uGrid.w>.5){ vec4 L=texture(uLat,(position.xy-uGrid.xy)/uGrid.z/uLn); transformed.xy+=L.xy; transformed.z+=min(.7,length(L.xy)*.16)*sign(position.z-.3)*step(.8,position.z)*sin(position.x*3.1+position.y*2.7); }
      if(vMtl.w>.5&&vMtl.w<1.5) transformed.z+=uOpen*uOpen*7.;
      #ifdef USE_INSTANCING_COLOR
        vCol*=instanceColor;
      #endif`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
      uniform float uOpen,uOn,uHot,uTime,uK,uSeam,uN; uniform sampler2D uLat; uniform vec4 uGrid; uniform vec2 uLn; float rim_=0.,glow_=0.,back_=0.; uniform vec4 uGhost; uniform vec4 uWear; uniform float uDim; varying vec3 vCol; varying vec4 vMtl; varying vec3 vObj; varying vec3 vON; varying vec4 vPart; ${NOISE} float burn_=0.;`).replace('#include <color_fragment>', `
      if(vMtl.w>.5&&vMtl.w<1.5&&uOpen>.01&&h21(gl_FragCoord.xy)<uOpen*1.05) discard;
      if(uGrid.w>.5){ vec4 L=texture(uLat,(vObj.xy-uGrid.xy)/uGrid.z/uLn); float jag=(vn(vObj.xy*2.3/uGrid.z)-.5)*.42+(vn(vObj.xy*7.+vObj.z*3.)-.5)*.2; float a=L.z+jag*step(L.z,.985); if(a<.5) discard; rim_=smoothstep(.78,.5,a)*step(L.z,.985); glow_=L.w; if(!gl_FrontFacing) back_=1.; }
      vec3 an=abs(vON); vec2 pq=an.z>.6?vObj.xy:an.x>an.y?vObj.yz:vObj.xz; pq*=uK; float px=max(fwidth(pq.x),fwidth(pq.y)); float near_=smoothstep(.22,.03,px); float sm_=near_*uSeam;
      float n1=fb(pq*.9+vPart.w*37.), n2=vn(pq*7.); vec3 al=vCol*(.80+.34*n1);
      vec2 cell=vec2(1.7,1.13); vec2 cf=abs(fract(pq/cell+vPart.w*3.1)-.5)*cell; float seam=1.-smoothstep(.012,.012+px*1.3+.012,min(cell.x*.5-cf.x,cell.y*.5-cf.y)); float paint=step(.3,vMtl.x)*(1.-step(.5,vMtl.y))*step(vMtl.z,.02); al*=1.-.42*seam*sm_*paint; 
      vec2 rv=abs(fract(pq/cell+vPart.w*3.1)*cell-cell*.5)-cell*.5+.10; float rivet=smoothstep(.030,.018,length(rv)); al*=1.-.35*rivet*sm_*paint;
      float chip=smoothstep(.70,.76,n1+n2*.16)*paint*near_*(1.-step(.001,uWear.x+uWear.y)); al=mix(al,vec3(.20,.19,.19),chip*.75);
      if(uWear.x+uWear.y+uWear.z+uWear.w>.001&&vMtl.z<.02){ vec2 q=vObj.xy*.055+vPart.w*7.; float big=fb(q),fin=fb(q*5.3+9.),corner=smoothstep(.22,.45,1.-abs(vON.z))*smoothstep(.02,.3,abs(vON.z))+.45*smoothstep(.75,.2,abs(vON.z));
        float w_=smoothstep(.86-.27*uWear.x,.885-.25*uWear.x,big*.60+fin*.36+corner*.24*(.5+uWear.x))*step(.02,uWear.x)*paint; vec3 bare=mix(vec3(.23,.22,.21),mix(vec3(.17,.055,.018),vec3(.34,.13,.04),fin),clamp(uWear.z*(.5+big),0.,1.)); al=mix(al,bare,w_); chip=max(chip,w_*(1.-uWear.z*.8));
        float halo=smoothstep(.68-.26*uWear.x,.92-.26*uWear.x,big*.60+fin*.36+corner*.2)*uWear.z*paint; al=mix(al,al*vec3(.80,.55,.36),halo*.55);
        vec2 s_=vec2(q.x*.35+q.y*2.6,q.x*2.4-q.y*.4)*vec2(3.,.35); float scr=smoothstep(.93-.05*uWear.y,.965,vn(s_*5.)*.6+vn(s_*13.+4.)*.4)*uWear.y; al=mix(al,al*1.7+.05,scr*.6); al*=1.-uWear.w*.42*smoothstep(.35,.85,fb(q*.7+3.)+.25*(1.-abs(vON.z))); }
      al*=mix(1.,.72+.28*smoothstep(-1.7,.4,vObj.z),step(uN,1e5)*step(.5,vMtl.w+1.)); 
      float hp=vPart.x; burn_=hp<.985?smoothstep(hp-.16,hp+.22,n1*.8+n2*.25):0.; al=mix(al,vec3(.018,.014,.016),burn_*.92); al=mix(al,vec3(.05,.045,.05),max(rim_*.85,back_*.8)); diffuseColor.rgb=mix(al,uGhost.rgb,uGhost.a*.65)*uDim;`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor=clamp(max(vMtl.x,.75*step(uDim,.99))+(n1-.5)*.22+chip*.05+burn_*.3,.04,1.);').replace('#include <metalnessmap_fragment>', 'float metalnessFactor=mix(vMtl.y,.75,chip)*(1.-burn_);')
      .replace('#include <emissivemap_fragment>', `float lamp=vMtl.z*5.; totalEmissiveRadiance+=vCol*lamp*mix(.05,1.,uOn*vPart.y)*(1.-burn_)*.85; totalEmissiveRadiance+=vec3(1.,.24,.04)*smoothstep(.55,.05,hp)*pow(n1,3.)*burn_*5.*(.65+.35*sin(uTime*9.+vObj.x*4.)); totalEmissiveRadiance+=vec3(1.,.17,.03)*vPart.z*uHot*3.2; totalEmissiveRadiance+=vec3(1.,.27,.05)*rim_*rim_*glow_*7.+vec3(1.,.2,.03)*glow_*glow_*burn_*1.5; totalEmissiveRadiance+=uGhost.rgb*uGhost.a*.35;`); };
  // Safari throws every pixel away when a shader holds these cut-away lines, even where they are switched off. Consoles have no holes: leave them out
  const f = m.onBeforeCompile; m.onBeforeCompile = s => { f(s); s.fragmentShader = s.fragmentShader.replace(/ *if\(vMtl\.w>\.5&&vMtl\.w<1\.5&&uOpen[^\n]*discard;\n/, '').replace(/ *if\(uGrid\.w>\.5\)[^\n]*\n/, ''); };
  m.customProgramCacheKey = () => 'metal'; return m;
}

