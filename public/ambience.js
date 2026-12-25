// What a big empty tiled building sounds like: lamps and air in lit rooms, deep low pressure in the dark,
// still water and drips near pools, and a speed-tracked water rush inside pipes and open slides.
// Beds are shaped once off-thread in shape.js, then looped with low-cost WebAudio filters and gains.
import { RECIPES } from './shape.js';

const clamp = (v, a = 0, b = 1) => (Number.isFinite(v) ? (v < a ? a : v > b ? b : v) : a);
const toNum = v => (typeof v === 'boolean' ? (v ? 1 : 0) : Number(v));

// Asks the worker for a sound and gets it back as an AudioBuffer. Without a worker (e.g. OfflineAudioContext tests) it runs inline.
let W, no = 0;
const wait = new Map();
export const maker = ctx => (k, ...a) => {
  const pack = ([d, sr]) => {
    const b = ctx.createBuffer(d.length, d[0].length, sr);
    d.forEach((v, c) => b.copyToChannel(v, c));
    return b;
  };
  if (ctx.startRendering || typeof Worker === 'undefined') return Promise.resolve(pack(RECIPES[k](...a)));
  if (!W) {
    W = new Worker(new URL('./shape.js', import.meta.url), { type: 'module' });
    W.onmessage = e => {
      wait.get(e.data[0])?.(e.data.slice(1));
      wait.delete(e.data[0]);
    };
  }
  return new Promise(r => {
    wait.set(++no, v => r(pack(v)));
    W.postMessage([no, k, ...a]);
  });
};

export function makeAmbience(ctx, out, room = out, make = maker(ctx)) {
  const lay = {};
  let want = null;

  const glide = (param, prev, next, tau, eps = 0.003) => {
    if (!param || !Number.isFinite(next) || Math.abs(prev - next) < eps) return prev;
    param.setTargetAtTime(next, ctx.currentTime, Math.max(0.01, tau));
    return next;
  };
  const to = (k, v, tau) => {
    const l = lay[k];
    if (!l) return;
    l.v = glide(l.g.gain, l.v, clamp(v, 0, 1), tau, 0.003);
  };

  // --- Lit rooms: fluorescent / ballast lamp hum (two slightly detuned 100 Hz banks + soft 200 Hz harmonic)
  {
    const g = ctx.createGain();
    g.gain.value = 0;
    for (const [f, a] of [[100, 0.62], [100.23, 0.38], [200.05, 0.24]]) {
      const o = ctx.createOscillator(), q = ctx.createGain();
      o.type = 'sine';
      o.frequency.value = f;
      q.gain.value = a;
      o.connect(q).connect(g);
      o.start();
    }
    g.connect(out);
    lay.hum = { g, v: 0 };
  }

  // --- Dark levels: near-silence deep low pressure (subtle beating sub-floor + 70 Hz filtered air tap)
  const pressGain = ctx.createGain();
  pressGain.gain.value = 0;
  for (const [f, a] of [[36, 0.55], [36.14, 0.45]]) {
    const o = ctx.createOscillator(), q = ctx.createGain();
    o.type = 'sine';
    o.frequency.value = f;
    q.gain.value = a;
    o.connect(q).connect(pressGain);
    o.start();
  }
  pressGain.connect(out);
  lay.pressure = { g: pressGain, v: 0 };

  // --- Ventilation ('air'): lit-room airflow that drops to a damped hush in dark levels, plus dark pressure air tap
  let airLP = null, airCut = 1200;
  make('air').then(b => {
    const s = ctx.createBufferSource();
    s.buffer = b;
    s.loop = true;

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = airCut;
    lp.Q.value = 0.7;
    const g = ctx.createGain();
    g.gain.value = 0;
    s.connect(lp).connect(g).connect(out);

    // Subtle sub-70 Hz air pressure texture shared into dark low pressure bus
    const plp = ctx.createBiquadFilter();
    plp.type = 'lowpass';
    plp.frequency.value = 72;
    plp.Q.value = 0.85;
    const pg = ctx.createGain();
    pg.gain.value = 0.48;
    s.connect(plp).connect(pg).connect(pressGain);

    s.start(0, Math.random() * b.duration);
    airLP = lp;
    lay.air = { g, v: 0 };
    if (want) set(want);
  });

  // --- Simple looped beds: pool water lapping, lava melt, distant works machinery
  for (const k of ['lap', 'melt', 'works']) {
    make(k).then(b => {
      const s = ctx.createBufferSource(), g = ctx.createGain();
      s.buffer = b;
      s.loop = true;
      g.gain.value = 0;
      s.connect(g).connect(out);
      s.start(0, Math.random() * b.duration);
      lay[k] = { g, v: 0 };
      if (want) set(want);
    });
  }

  // --- Wind bed + open-slide rushing wind tap (shares one 'wind' BufferSource)
  let slideWind = null;
  make('wind').then(b => {
    const s = ctx.createBufferSource(), g = ctx.createGain();
    s.buffer = b;
    s.loop = true;
    g.gain.value = 0;
    s.connect(g).connect(out);

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 360;
    bp.Q.value = 0.9;
    const swg = ctx.createGain();
    swg.gain.value = 0;
    s.connect(bp).connect(swg).connect(out);

    s.start(0, Math.random() * b.duration);
    lay.wind = { g, v: 0 };
    slideWind = { bp, g: swg, f: 360, v: 0 };
    if (want) set(want);
  });

  // --- Slide water-rush (0..14 m/s) + closed-pipe hollow resonance + separate outfall waterfall ('fall')
  let slideRig = null;
  make('rush').then(b => {
    // 1) Continuous speed-tracked slide water-rush + closed-pipe cavity resonance
    const s = ctx.createBufferSource();
    s.buffer = b;
    s.loop = true;
    s.playbackRate.value = 0.72;

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 500;
    lp.Q.value = 0.7;
    const wg = ctx.createGain();
    wg.gain.value = 0;
    s.connect(lp).connect(wg).connect(out);

    // Closed-pipe dual hollow resonances (wet fiberglass/concrete cylinder modes)
    const p1 = ctx.createBiquadFilter();
    p1.type = 'bandpass';
    p1.frequency.value = 165;
    p1.Q.value = 3.6;
    const p2 = ctx.createBiquadFilter();
    p2.type = 'bandpass';
    p2.frequency.value = 350;
    p2.Q.value = 4.2;
    const pg = ctx.createGain();
    pg.gain.value = 0;
    s.connect(p1).connect(pg);
    s.connect(p2).connect(pg);
    pg.connect(out);

    s.start(0, Math.random() * b.duration);
    slideRig = { s, lp, wg, p1, p2, pg, rate: 0.72, cut: 500, wv: 0, f1: 165, f2: 350, pv: 0 };

    // 2) Nearby slide outfall / waterfall bed (decoupled from slide playbackRate)
    const fs = ctx.createBufferSource();
    fs.buffer = b;
    fs.loop = true;
    fs.playbackRate.value = 0.86;
    const flp = ctx.createBiquadFilter();
    flp.type = 'lowpass';
    flp.frequency.value = 980;
    flp.Q.value = 0.7;
    const fg = ctx.createGain();
    fg.gain.value = 0;
    fs.connect(flp).connect(fg).connect(out);
    fs.start(0, Math.random() * b.duration);
    lay.fall = { g: fg, v: 0 };

    if (want) set(want);
  });

  // --- Far off in the dark: sparse distant structure/creature sounds, never near, never twice alike
  const far = [];
  for (const [k, n] of [['beast', 4], ['strain', 2], ['blow', 2]]) {
    for (let i = 0; i < n; i++) make(k, i).then(b => far.push([k, b]));
  }
  let hour = ctx.currentTime + 16, was = null;
  const distant = s => {
    const o = far.filter(q => q !== was && (q[0] !== 'strain' || clamp(s.works) > 0.3 || Math.random() < 0.3));
    if (!o.length) return;
    const q = was = o[(Math.random() * o.length) | 0];
    const a = ctx.createBufferSource(), g = ctx.createGain(), p = ctx.createStereoPanner();
    a.buffer = q[1];
    a.playbackRate.value = 0.82 + Math.random() * 0.3;
    g.gain.value = clamp((0.14 + 0.24 * Math.random()) * (q[0] === 'blow' ? 1.12 : 1), 0, 0.45);
    p.pan.value = Math.random() * 1.4 - 0.7;
    a.connect(g).connect(p).connect(out);
    a.start();
    a.onended = () => {
      try { a.disconnect(); g.disconnect(); p.disconnect(); } catch {}
    };
  };

  // --- Water drip into a pool: Minnaert bubble chirp rising gently into the room reverb
  const drip = wet => {
    const t = ctx.currentTime + 0.02;
    const o = ctx.createOscillator(), g = ctx.createGain(), p = ctx.createStereoPanner();
    const f = 430 + Math.random() * 440;
    const d = 0.024 + Math.random() * 0.028;
    const v = clamp((0.015 + Math.random() * 0.026) * (0.35 + 0.65 * wet), 0.004, 0.05);
    o.type = 'sine';
    o.frequency.setValueAtTime(f, t);
    o.frequency.exponentialRampToValueAtTime(f * (1.32 + Math.random() * 0.16), t + d * 3);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(v, t + 0.003);
    g.gain.setTargetAtTime(0, t + 0.004, d);
    p.pan.value = Math.random() * 1.6 - 0.8;
    o.connect(g).connect(p).connect(room);
    o.start(t);
    o.stop(t + 0.45);
    o.onended = () => {
      try { o.disconnect(); g.disconnect(); p.disconnect(); } catch {}
    };
  };

  let nextDrip = ctx.currentTime + 4;
  let wasSliding = false, ridePitch = 1, rideTone = 1;

  function set(s) {
    if (!s || typeof s !== 'object') return;
    want = s;

    // Slide state: real speed in m/s (0 to ~14 m/s, gracefully handling faster ice drops)
    const rawSpeed = Math.max(0, Number(s.slide) || 0);
    const sliding = rawSpeed > 0.02;
    const sp = clamp(rawSpeed / 14);
    const spHi = clamp(rawSpeed / 14, 0, 1.25);

    if (sliding && !wasSliding) {
      // Subtle per-ride variation so every pipe entry sounds physical and distinct
      ridePitch = 0.96 + Math.random() * 0.08;
      rideTone = 0.93 + Math.random() * 0.14;
    }
    wasSliding = sliding;

    // Open trough vs closed pipe detection (supports s.open, s.slideOpen, s.closed, s.pipe, fallback to s.wind)
    const w = clamp(s.wind);
    const open = s.open !== undefined
      ? clamp(toNum(s.open))
      : s.slideOpen !== undefined
        ? clamp(toNum(s.slideOpen))
        : s.closed !== undefined
          ? 1 - clamp(toNum(s.closed))
          : s.pipe !== undefined
            ? 1 - clamp(toNum(s.pipe))
            : w;
    const closed = 1 - open;

    const wet = clamp(s.water);
    const big = clamp(s.big);
    const lit = clamp(s.lit);
    const dark = clamp(s.dark);
    const ice = clamp(s.ice);
    const works = clamp(s.works);
    const lava = clamp(s.lava);
    const fall = clamp(s.fall);

    // Darkness index: 0 in lit rooms or outdoors, rising to 1 when a level has gone dark
    const darkness = clamp((dark - 0.35) / 0.65) * (1 - lit * 0.85) * (1 - 0.85 * w);
    // Slide rush smoothly ducks stationary room beds
    const quiet = sliding ? 1 - 0.78 * Math.min(1, 0.25 + sp * 0.95) : 1;

    // 1) Slide water rush, closed-pipe hollow resonance, and open-pipe wind
    if (slideRig) {
      if (sliding) {
        const rate = (0.68 + 0.68 * spHi) * ridePitch;
        const cut = clamp((320 + 1850 * Math.pow(sp, 1.15)) * (0.84 + 0.16 * open) * (1 + 0.14 * ice), 260, 2800);
        const wGain = (0.05 + 0.42 * Math.pow(sp, 0.82)) * (1 - 0.12 * ice);
        const pGain = (0.06 + 0.34 * Math.pow(sp, 0.90)) * closed * (1 - 0.25 * ice);
        const f1 = (148 + 52 * sp) * rideTone;
        const f2 = (310 + 115 * sp) * rideTone;

        slideRig.rate = glide(slideRig.s.playbackRate, slideRig.rate, rate, 0.15, 0.005);
        slideRig.cut = glide(slideRig.lp.frequency, slideRig.cut, cut, 0.14, 6);
        slideRig.wv = glide(slideRig.wg.gain, slideRig.wv, wGain, 0.15, 0.002);
        slideRig.f1 = glide(slideRig.p1.frequency, slideRig.f1, f1, 0.16, 2);
        slideRig.f2 = glide(slideRig.p2.frequency, slideRig.f2, f2, 0.16, 4);
        slideRig.pv = glide(slideRig.pg.gain, slideRig.pv, pGain, 0.16, 0.002);
      } else {
        // Clean, natural fade out when leaving the slide
        slideRig.wv = glide(slideRig.wg.gain, slideRig.wv, 0, 0.17, 0.001);
        slideRig.pv = glide(slideRig.pg.gain, slideRig.pv, 0, 0.15, 0.001);
      }
    }
    if (slideWind) {
      if (sliding && open > 0.01) {
        const wf = clamp((190 + 760 * Math.pow(sp, 1.15)) * (0.95 + 0.1 * rideTone), 160, 1400);
        const wg = (0.03 + 0.48 * Math.pow(sp, 1.35)) * open;
        slideWind.f = glide(slideWind.bp.frequency, slideWind.f, wf, 0.15, 5);
        slideWind.v = glide(slideWind.g.gain, slideWind.v, wg, 0.15, 0.002);
      } else {
        slideWind.v = glide(slideWind.g.gain, slideWind.v, 0, 0.16, 0.001);
      }
    }

    // 2) Lit rooms: ventilation airflow + humming ballast lamps; Dark levels: near silence + deep low pressure
    const airLevel = (0.26 + 0.10 * big) * (0.16 + 0.84 * lit) * quiet * (1 - 0.85 * w);
    to('air', airLevel, darkness > 0.5 ? 1.6 : 2.0);
    if (airLP) {
      const targetCut = 300 + 1150 * lit;
      airCut = glide(airLP.frequency, airCut, targetCut, 1.4, 8);
    }

    const humLevel = 0.015 * Math.pow(lit, 0.85) * quiet * (1 - 0.85 * w) * (1 - 0.35 * ice);
    to('hum', humLevel, lit < 0.05 ? 0.45 : 1.0);

    const pressLevel = 0.055 * darkness * (0.72 + 0.28 * big) * quiet;
    to('pressure', pressLevel, 2.2);

    // 3) Water near pools + nearby slide outfall + lava + outdoor wind + machinery
    to('lap', 0.30 * Math.pow(wet, 0.85) * (1 - 0.18 * darkness) * quiet, 1.5);
    to('fall', 0.18 * fall * quiet, 0.65);
    to('melt', 0.48 * lava * quiet, 1.8);
    to('wind', 0.62 * w * (sliding ? 0.55 : 1), 1.4);
    to('works', 0.44 * works * (1 - 0.55 * darkness) * quiet, 2.2);

    // 4) Occasional distant sounds in deep dark spaces
    const deep = dark * (0.35 + 0.65 * big);
    if (deep > 0.35 && !sliding && !s.boss && ctx.currentTime > hour) {
      hour = ctx.currentTime + (24 + Math.random() * 48) / (0.5 + deep * 0.6);
      distant(s);
    }

    // 5) Occasional pool water drips echoing through the room reverb
    if (wet > 0.08 && !sliding && ctx.currentTime > nextDrip) {
      nextDrip = ctx.currentTime + (4.5 + Math.random() * 14) / (0.4 + 0.6 * wet);
      drip(wet);
    }
  }

  return { set };
}
