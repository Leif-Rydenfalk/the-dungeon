// Nintendo Switch controller & 4-player split-screen verification for The Dungeon.
// Run on Debian: HASH=#switch node tools/look.mjs <port> tools/switch.mjs
export default async ({ ev, wait, shot }) => {
  const O = process.env.OUT;
  for (let i = 0; i < 400 && !await ev('return !!window.__dd'); i++) await wait(250);
  await wait(800);

  const check = await ev(`
    const D = window.__dd;
    const mk = (id, axes=[0,0,0,0], pressed=[]) => ({
      id, connected: true, mapping: axes.length >= 4 ? 'standard' : '',
      axes, buttons: Array.from({length: 18}, (_, i) => ({ pressed: pressed.includes(i), value: pressed.includes(i) ? 1 : 0 }))
    });
    const pro = D.readPad(mk('Nintendo Switch Pro Controller (Vendor: 057e Product: 2009)', [0, -1, 0.5, 0], [1, 7]));
    const jcl = D.readPad(mk('Joy-Con (L) (Vendor: 057e Product: 2006)', [0, -1], [0, 5]));
    const jcr = D.readPad(mk('Joy-Con (R) (Vendor: 057e Product: 2007)', [0, 1], [1, 4]));
    const ps5 = D.readPad(mk('DualSense (Vendor: 054c)', [0, -1, 0, 0], [0]));
    return {
      sw: !!D.sw,
      lite: !!window.__warm?.lite,
      pro: { kind: pro.kind, join: pro.join, fire: pro.fire, mz: +pro.mz.toFixed(2) },
      jcl: { kind: jcl.kind, jump: jcl.jump, fire: jcl.fire, lx: +jcl.lx.toFixed(2) },
      jcr: { kind: jcr.kind, use: jcr.use, mx: +jcr.mx.toFixed(2), lx: +jcr.lx.toFixed(2) },
      ps5: { kind: ps5.kind, join: ps5.join, jump: ps5.jump }
    };
  `);
  console.log('SWITCH CHECK ', JSON.stringify(check));
  if (check.pro.kind !== 'switch' || !check.pro.join || !check.pro.fire) throw new Error('Pro Controller mapping failed');
  if (check.jcl.kind !== 'joy-l' || !check.jcl.jump || !check.jcl.fire || !(check.jcl.lx > 0.8)) throw new Error('Single Joy-Con L mapping failed');
  if (check.jcr.kind !== 'joy-r' || !check.jcr.use || !(check.jcr.mx > 0.8) || check.jcr.lx !== 0) throw new Error('Single Joy-Con R strafe mapping failed');
  if (check.ps5.kind !== 'std' || !check.ps5.join) throw new Error('Standard controller mapping failed');

  // Join 4 players: keyboard P1 + Switch Pro (pressing A = button 1) + Joy-Con L + Joy-Con R
  await ev(`
    window.__pads = [];
    navigator.getGamepads = () => [0,1,2,3].map(i => window.__pads[i] || null);
    window.__addPad = (i, id, nAxes=4) => window.__pads[i] = {
      index: i, connected: true, id, mapping: nAxes >= 4 ? 'standard' : '',
      axes: Array(nAxes).fill(0),
      buttons: Array.from({length: 18}, () => ({ pressed: false, value: 0, touched: false }))
    };
    window.__b = (i, b, v) => window.__pads[i].buttons[b] = { pressed: !!v, value: v ? 1 : 0, touched: !!v };
    window.__t = []; let a = performance.now();
    const f = () => { const n = performance.now(); window.__t.push(n - a); a = n; requestAnimationFrame(f); }; f();
    window.__m = () => {
      const t = window.__t.splice(0).sort((x, y) => x - y), D = window.__dd;
      return { frames: t.length, mid: t.length ? +t[t.length >> 1].toFixed(1) : -1, p95: t.length ? +t[(t.length * 0.95) | 0].toFixed(1) : -1, w: D.post.w, h: D.post.h, players: D.locals.length };
    };
    document.querySelector('#name').value = 'Leif';
    document.querySelector('#name').oninput();
    window.__dd.enter(true);
  `);
  for (let i = 0; i < 40 && !await ev('return !!window.__dd.locals[0]?.body'); i++) await wait(200);
  await wait(1200);
  await ev('window.__m()');
  await wait(2000);
  console.log('1P           ', JSON.stringify(await ev('return window.__m()')));

  // P2 joins with Switch Pro pressing A (button 1!), P3 Joy-Con L pressing bottom (0), P4 Joy-Con R pressing right (1)
  const pads = [
    [0, 'Nintendo Switch Pro Controller (Vendor: 057e Product: 2009)', 4, 1],
    [1, 'Joy-Con (L) (Vendor: 057e Product: 2006)', 2, 0],
    [2, 'Joy-Con (R) (Vendor: 057e Product: 2007)', 2, 1],
  ];
  for (let k = 0; k < pads.length; k++) {
    const [idx, id, na, btn] = pads[k];
    await ev(`window.__addPad(${idx}, ${JSON.stringify(id)}, ${na}); window.__b(${idx}, ${btn}, 1)`);
    for (let t = 0; t < 40 && await ev('return window.__dd.locals.length') < k + 2; t++) await wait(250);
    await ev(`window.__b(${idx}, ${btn}, 0)`);
    await wait(500);
  }
  await ev('window.__t.length = 0');
  for (let i = 0; i < 40 && await ev('return window.__t.length') < 3; i++) await wait(250);
  const m4 = await ev('return window.__m()');
  console.log('4P SPLIT     ', JSON.stringify(m4));
  if (m4.players !== 4) throw new Error('Expected 4 split-screen players, got ' + m4.players);
  if (O) await shot(`${O}/switch-4p.jpg`);
};
