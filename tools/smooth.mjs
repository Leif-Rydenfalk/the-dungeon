// How smooth is it really? node tools/look.mjs <port or address of a game> tools/smooth.mjs
// Joins, looks around, rides the first slide, walks. Prints every stretch: pictures per second, the slow ones, how sharp the picture is.
export default async ({ ev, wait, shot }) => {
  for (let i = 0; i < 60 && !await ev('return !!window.__dd'); i++) await wait(500);
  await ev(`localStorage.setItem('dd.name','Tess'); document.querySelector('#name').value='Tess'; document.querySelector('#name').oninput(); window.__f=[]; let l=performance.now(); const t=()=>{const n=performance.now();window.__f.push(n-l);l=n;requestAnimationFrame(t)};requestAnimationFrame(t); window.__long=[]; try{new PerformanceObserver(o=>{for(const e of o.getEntries())window.__long.push(e.duration)}).observe({entryTypes:['longtask']})}catch{}`);
  const part = async (name, ms) => { await ev('window.__f.length=0;window.__long.length=0'); await wait(ms); console.log(name.padEnd(26), await ev(`const f=[...window.__f].sort((a,b)=>a-b),s=f.reduce((a,b)=>a+b,0),q=p=>f[Math.min(f.length-1,Math.floor(f.length*p))]||0; return (f.length/s*1000).toFixed(0)+' pictures/s, middle '+q(.5).toFixed(0)+' ms, slowest 5% over '+q(.95).toFixed(0)+' ms, worst '+q(1).toFixed(0)+' ms, busy script '+window.__long.length+'x '+window.__long.reduce((a,b)=>a+b,0).toFixed(0)+' ms, sharpness '+window.__dd.scale.toFixed(2)+', '+document.querySelector('#c').width+'x'+document.querySelector('#c').height`)); };
  await part('start screen', 5000); await ev('window.__dd.enter(true)'); await wait(1500); const L = 'window.__dd.locals[0]';
  const key = (k, d) => ev(`dispatchEvent(new KeyboardEvent('${d ? 'keydown' : 'keyup'}',{code:'${k}',bubbles:true}))`);
  await part('standing in the first room', 5000); await ev(`window.__spin=setInterval(()=>{const l=${L}; if(l) l.yaw+=.03},16)`); await part('looking around', 5000); await ev('clearInterval(window.__spin)');
  await ev(`const l=${L}; l.yaw=0; l.pitch=-.1; l.body.p=[6,.02,9]`); await key('KeyW', true); await part('walking to the slide', 2500); await part('riding the slide', 7000); await part('the room below', 5000); await key('KeyW', false);
  if (process.env.SHOT) await shot(process.env.SHOT);
};
