// every composed room there is: from the corner that sees most, lit, dark, and with the lamp
export default async ({ ev, shot, wait, lit, send }) => { const O = process.env.OUT; for (let i = 0; i < 240 && !await ev('return !!window.__dd?.enter'); i++) await wait(250);
  // Keep the title actions usable together before joining. Never submit feedback here.
  const checkTitle = async width => {
    const visible = await ev(`
      await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
      const buttons = ['#feedback', '#multiplayer', '#name', '#go'].map(id => document.querySelector(id));
      const boxes = buttons.map(button => button?.getBoundingClientRect());
      return boxes.every((b, i) => b && b.width > 0 && b.height > 0 &&
        b.left >= 0 && b.top >= 0 && b.right <= innerWidth && b.bottom <= innerHeight &&
        document.elementFromPoint(b.x + b.width/2, b.y + b.height/2) === buttons[i] &&
        boxes.every((other, j) => i === j || (other && (b.right <= other.left || other.right <= b.left ||
          b.bottom <= other.top || other.bottom <= b.top)))) &&
        (!${width} || innerWidth === ${width});
    `);
    if (!visible) throw Error('Title controls missing or overlapping at ' + (width || 'default width'));
  };
  await checkTitle(0);
  try {
    for (const [width, height] of [[375, 667], [768, 1024]]) {
      const result = await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      if (result.error) throw Error(result.error.message);
      await checkTitle(width);
      await shot(O + '/title-' + width + '.jpg');
    }
  } finally {
    const result = await send('Emulation.clearDeviceMetricsOverride');
    if (result.error) throw Error(result.error.message);
  }
  await checkTitle(0);
  if (!await ev(`
    const title = document.querySelector('#title');
    let escaped = false;
    const observe = () => { escaped = true; };
    title.addEventListener('click', observe);
    try {
      document.querySelector('#feedback').click();
      for (let i = 0; i < 80 && !document.querySelector('#rep textarea'); i++)
        await new Promise(done => setTimeout(done, 100));
      const input = document.querySelector('#rep textarea');
      if (!input) return false;
      input.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', bubbles: true }));
      return !escaped && !document.querySelector('#rep') && !title.hidden &&
        title.classList.contains('s-title') && window.__dd.locals.length === 0;
    } finally { title.removeEventListener('click', observe); }
  `)) throw Error('Feedback did not open and close independently of Play');
  // A new solo player skips levels. Exercise the returning player's menu first.
  for (let pass = 0; pass < 2; pass++) {
    if (!await ev(`
      const title = document.querySelector('#title');
      const frame = () => new Promise(done => requestAnimationFrame(done));
      const until = async predicate => {
        const end = performance.now() + 30000;
        do { await frame(); if (predicate()) return true; } while (performance.now() < end);
        return false;
      };
      const full = location.hash.includes('full');
      const proto = full && (await import(new URL('./deck.js', location.href).href)).Deck.prototype;
      const render = proto && proto.render;
      let panel;
      try {
        if (proto) proto.render = function (...args) {
          render.apply(this, args);
          panel = this.panel;
        };
        window.__dd.menu.scr = 'levels';
        if (!await until(() => title.classList.contains('s-levels') &&
          (!full || (panel && title.classList.contains('decked'))))) return false;
        if (full) {
          // Project the centre of the physical BACK key into the real title overlay.
          const device = panel.devs[0];
          const key = device.items.find(item => item.key && item.w === 88 && item.h === 38);
          if (!key) return false;
          const [clientX, clientY] = panel.spot(device, key.x+key.w/2, key.y+key.h/2, key.z);
          const target = document.elementFromPoint(clientX, clientY);
          if (!title.contains(target)) return false;
          const fire = type => target.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX, clientY }));
          fire('pointerdown');
          if (panel.held?.it !== key || window.__dd.menu.scr !== 'title') return false;
          fire(${pass} === 0 ? 'pointercancel' : 'pointerup');
          if (panel.held || key.press) return false;
        } else document.querySelector('#back').click();
        return await until(() => title.classList.contains('s-title') && !title.classList.contains('decked') &&
          !title.style.cursor && !title.hidden && window.__dd.locals.length === 0);
      } finally { if (proto) proto.render = render; }
    `)) throw Error('Back did not restore the title on pass ' + (pass + 1));
    await checkTitle(0);
  }
  const point = await ev(`
    const name = document.querySelector('#name'), go = document.querySelector('#go');
    name.value = 'Tess';
    name.dispatchEvent(new Event('input', { bubbles: true }));
    name.blur();
    const rect = go.getBoundingClientRect(), x = rect.x + rect.width/2, y = rect.y + rect.height/2;
    return !go.disabled && document.elementFromPoint(x,y) === go ? { x, y } : null;
  `);
  if (!point) throw Error('Solo start button is unavailable or covered');
  for (const type of ['mousePressed','mouseReleased'])
    await send('Input.dispatchMouseEvent', { type, button: 'left', clickCount: 1, ...point });
  let joined = false;
  for (let i = 0; i < 120; i++) {
    joined = await ev(`
      const players = window.__dd.locals, player = players[0];
      return players.length === 1 && player?.pid && player.body && player.name === 'Tess' && document.querySelector('#title').hidden;
    `);
    if (joined) break;
    await wait(250);
  }
  if (!joined) throw Error('One click did not join the server as Tess');
  await wait(5000);
  const put=(p,y,x,t)=>ev(`clearInterval(window.__h); window.__h=setInterval(()=>{const l=window.__dd.locals[0]; if(!l) return; l.body.p=[${p}]; l.body.v=[0,0,0]; l.body.sl=null; l.dead=false; l.yaw=${y}; l.pitch=${x}; l.torch=${t};},4); return 1`);
  const want=(process.env.TH||'hotel-pool,pool-hall,infinity-pool,pool-palace,metro-vault,bunker-metro,endless-frames,enfilade,hotel-corridor,school-corridor,subway-flooded,mall-atrium,hotel-lobby,motel-court,sky-lobby,columbarium,platform,tram-depot').split(',');
  const all=await ev(`const c={}; for (const r of window.__dd.L.w.rooms) c[r.th]=(c[r.th]||0)+1; return c`); console.log('rooms', JSON.stringify(all));
  const R=await ev(`const w=${JSON.stringify(want)}; const out=[]; for (const th of w) { const a=window.__dd.L.w.rooms.filter(q=>q.th===th).sort((a,b)=>(b.b[1]-b.b[0])*(b.b[5]-b.b[4])-(a.b[1]-a.b[0])*(a.b[5]-a.b[4])); for (const q of a.slice(0,${process.env.EACH||1})) out.push([th,q.b,q.l]); } return out`);
  let n=0; for (const [th,b,l] of R) {
    // where can you stand and see far? every spot of a grid is tried, sixteen ways round
    const best=await ev(`const w=window.__dd.world,b=${JSON.stringify(b)}; let best=null; for (let i=0;i<9;i++) for (let j=0;j<9;j++) { const mx=Math.min(3,(b[1]-b[0])/4), mz=Math.min(3,(b[5]-b[4])/4), x=b[0]+mx+(b[1]-b[0]-2*mx)*i/8,z=b[4]+mz+(b[5]-b[4]-2*mz)*j/8; let y=b[2]+.02; if (w.hit([x,y,z],1.8)) continue; for (let a=0;a<16;a++) { const t=a*Math.PI/8; let s=0,near=99; for (let k=-3;k<=3;k++) for (const e of [-.15,.1]) { const q=t+k*.16, d=[Math.sin(q)*Math.cos(e),Math.sin(e),Math.cos(q)*Math.cos(e)], h=w.ray([x,y+1.62,z],d,60).t; s+=Math.min(h,40); near=Math.min(near,h); } if (near<2.4) s*=.3; if (!best||s>best.s) best={s,p:[x,y,z],y:t}; } } return best`);
    if (!best) { console.log('nowhere to stand', th, b.join()); continue; }
    await lit(1); await put(best.p,best.y,-.06,false); await wait(700); for (let i=0;i<120;i++) { if (await ev('return window.__dd.locals[0]?.fade')===0) break; await wait(250); } await lit(1); await wait(7000); const k=String(n++).padStart(2,'0');
    await shot(`${O}/${k}-${th}-1lit.jpg`); await lit(.016); await wait(400); await put(best.p,best.y,-.06,true); await wait(900); await shot(`${O}/${k}-${th}-2dark.jpg`); console.log(k, th, b.map(v=>Math.round(v)).join(), 'level', l, 'yaw', best.y.toFixed(2)); } };
