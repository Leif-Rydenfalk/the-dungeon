export function makeTones(ctx, out) {
  const sr = ctx.sampleRate || 44100;
  const dest = out || ctx.destination;

  const r = (a, b) => a + Math.random() * (b - a);
  const jit = (v, pct = 0.08) => v * (1 + (Math.random() * 2 - 1) * pct);
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

  function makeNoiseBuffer(seconds, kind) {
    const len = Math.max(1, Math.floor(sr * seconds));
    const buf = ctx.createBuffer(1, len, sr);
    const d = buf.getChannelData(0);
    if (kind === 'white') {
      for (let i = 0; i < len; i++) {
        d[i] = (Math.random() * 2 - 1) * 0.55;
      }
    } else if (kind === 'pink') {
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + w * 0.0555179;
        b1 = 0.99332 * b1 + w * 0.0750759;
        b2 = 0.96900 * b2 + w * 0.1538520;
        b3 = 0.86650 * b3 + w * 0.3104856;
        b4 = 0.55000 * b4 + w * 0.5329522;
        b5 = -0.7616 * b5 - w * 0.0168980;
        d[i] = clamp((b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11, -1, 1);
        b6 = w * 0.115926;
      }
    } else if (kind === 'brown') {
      let last = 0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        last = (last + 0.02 * w) / 1.02;
        d[i] = clamp(last * 3.1, -1, 1);
      }
    } else {
      for (let i = 0; i < len; i++) {
        const p = Math.random();
        if (p < 0.011) {
          d[i] = (Math.random() * 2 - 1) * (0.45 + Math.random() * 0.55);
        } else if (p < 0.028) {
          d[i] = (Math.random() * 2 - 1) * 0.16;
        } else {
          d[i] = 0;
        }
      }
    }
    return buf;
  }

  function makeTiledHallIR() {
    const dur = 1.25;
    const len = Math.max(1, Math.floor(sr * dur));
    const buf = ctx.createBuffer(2, len, sr);
    const L = buf.getChannelData(0);
    const R = buf.getChannelData(1);

    const taps = [
      [0.007, 0.28, 1], [0.013, 0.24, -1], [0.021, 0.21, 1],
      [0.031, 0.18, -1], [0.043, 0.15, 1], [0.057, 0.12, -1],
      [0.072, 0.10, 1], [0.089, 0.08, -1]
    ];
    for (let i = 0; i < taps.length; i++) {
      const idxL = Math.min(len - 2, Math.floor(taps[i][0] * sr));
      const idxR = Math.min(len - 2, Math.floor((taps[i][0] + 0.0023) * sr));
      const amp = taps[i][1] * taps[i][2];
      L[idxL] += amp * 0.65;
      L[idxL + 1] += amp * 0.35;
      R[idxR] -= amp * 0.65;
      R[idxR + 1] -= amp * 0.35;
    }

    let lpL = 0;
    let lpR = 0;
    const fadeStart = Math.floor(0.018 * sr);
    const fadeSpan = Math.floor(0.045 * sr);
    for (let i = fadeStart; i < len; i++) {
      const t = i / sr;
      const env = Math.exp(-t / 0.36) * Math.min(1, (i - fadeStart) / fadeSpan);
      const cutoff = 3200 - 2450 * (t / dur);
      const alpha = clamp((2 * Math.PI * cutoff) / (2 * Math.PI * cutoff + sr), 0.02, 0.6);
      const nL = (Math.random() * 2 - 1) * env * 0.16;
      const nR = (Math.random() * 2 - 1) * env * 0.16;
      lpL += alpha * (nL - lpL);
      lpR += alpha * (nR - lpR);
      L[i] += lpL;
      R[i] += lpR;
    }
    return buf;
  }

  const whiteBuf = makeNoiseBuffer(2.6, 'white');
  const pinkBuf = makeNoiseBuffer(2.8, 'pink');
  const brownBuf = makeNoiseBuffer(2.8, 'brown');
  const crackleBuf = makeNoiseBuffer(1.6, 'crackle');

  const curveLen = 1024;
  const curve = new Float32Array(curveLen);
  const satK = 1.35;
  const satNorm = Math.tanh(satK);
  for (let i = 0; i < curveLen; i++) {
    const x = (i * 2) / (curveLen - 1) - 1;
    curve[i] = Math.tanh(x * satK) / satNorm;
  }

  const shaper = ctx.createWaveShaper();
  shaper.curve = curve;
  shaper.oversample = 'none';

  const master = ctx.createGain();
  master.gain.value = 0.44;
  shaper.connect(master);
  master.connect(dest);

  const dryBus = ctx.createGain();
  dryBus.gain.value = 1.0;
  dryBus.connect(shaper);

  const wetBus = ctx.createGain();
  wetBus.gain.value = 1.0;

  // the room adds the reverb (audio.js), once, for everything: nothing is connected here

  function envAR(g, t, atk, dec, peak, exp = true) {
    const a = Math.max(0.002, atk);
    const d = Math.max(0.008, dec);
    const p = Math.max(0.0002, peak);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(p, t + a);
    if (exp) {
      g.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
      g.gain.linearRampToValueAtTime(0, t + a + d + 0.004);
      return t + a + d + 0.005;
    }
    g.gain.linearRampToValueAtTime(0, t + a + d);
    return t + a + d + 0.002;
  }

  function envShape(g, t, pts) {
    g.gain.setValueAtTime(0, t);
    let last = 0;
    for (let i = 0; i < pts.length; i++) {
      const dt = pts[i][0];
      const val = Math.max(0, pts[i][1]);
      g.gain.linearRampToValueAtTime(val, t + dt);
      if (dt > last) last = dt;
    }
    g.gain.linearRampToValueAtTime(0, t + last + 0.005);
    return t + last + 0.006;
  }

  function autoCleanup(sources, nodes) {
    let left = sources.length;
    if (!left) return;
    const done = () => {
      if (--left <= 0) {
        for (let i = 0; i < nodes.length; i++) {
          try { nodes[i].disconnect(); } catch {}
        }
      }
    };
    for (let i = 0; i < sources.length; i++) {
      sources[i].onended = done;
    }
  }

  let at = null; // where a sound comes from: left to right, and how dull the way makes it
  function makeBus(t, vol, wetAmt, nodes) {
    const bus = ctx.createGain();
    bus.gain.setValueAtTime(vol, t);
    if (at) { const f = ctx.createBiquadFilter(), p = ctx.createStereoPanner(); f.type = 'lowpass'; f.frequency.value = at[1]; p.pan.value = at[0]; bus.connect(f); f.connect(p); p.connect(dryBus); nodes.push(f, p); } else bus.connect(dryBus);
    nodes.push(bus);
    if (wetAmt > 0) {
      const wg = ctx.createGain();
      wg.gain.setValueAtTime(wetAmt, t);
      bus.connect(wg);
      wg.connect(wetBus);
      nodes.push(wg);
    }
    return bus;
  }

  function playNoise(buf, t, opts, bus, nodes, sources) {
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.playbackRate.setValueAtTime(opts.rate || 1, t);

    const f = ctx.createBiquadFilter();
    f.type = opts.filter || 'bandpass';
    f.frequency.setValueAtTime(Math.max(20, opts.freq || 600), t);
    if (opts.freqEnd) {
      const fDur = opts.freqDur || (opts.atk || 0.004) + (opts.dec || 0.1);
      f.frequency.exponentialRampToValueAtTime(Math.max(20, opts.freqEnd), t + fDur);
    }
    if (opts.q != null) f.Q.setValueAtTime(opts.q, t);

    let tail = f;
    if (opts.filter2) {
      const f2 = ctx.createBiquadFilter();
      f2.type = opts.filter2;
      f2.frequency.setValueAtTime(Math.max(20, opts.freq2 || 1000), t);
      if (opts.q2 != null) f2.Q.setValueAtTime(opts.q2, t);
      f.connect(f2);
      nodes.push(f2);
      tail = f2;
    }

    const g = ctx.createGain();
    const end = opts.pts
      ? envShape(g, t, opts.pts)
      : envAR(g, t, opts.atk ?? 0.004, opts.dec ?? 0.1, opts.gain ?? 0.3, opts.exp !== false);

    src.connect(f);
    tail.connect(g);
    g.connect(bus);

    const off = Math.random() * Math.max(0.01, buf.duration - 0.15);
    src.start(t, off);
    src.stop(end + 0.015);
    nodes.push(src, f, g);
    sources.push(src);
    return end;
  }

  function playTone(t, opts, bus, nodes, sources) {
    const osc = ctx.createOscillator();
    osc.type = opts.type || 'sine';
    osc.frequency.setValueAtTime(Math.max(15, opts.freq || 120), t);
    if (opts.freqEnd) {
      const fDur = opts.freqDur || (opts.atk || 0.003) + (opts.dec || 0.08);
      osc.frequency.exponentialRampToValueAtTime(Math.max(15, opts.freqEnd), t + fDur);
    }

    const g = ctx.createGain();
    const end = opts.pts
      ? envShape(g, t, opts.pts)
      : envAR(g, t, opts.atk ?? 0.003, opts.dec ?? 0.08, opts.gain ?? 0.3, opts.exp !== false);

    osc.connect(g);
    g.connect(bus);
    osc.start(t);
    osc.stop(end + 0.015);
    nodes.push(osc, g);
    sources.push(osc);
    return end;
  }

  function playModal(t, modes, bus, nodes, sources) {
    let maxEnd = t;
    for (let i = 0; i < modes.length; i++) {
      const m = modes[i];
      const end = playTone(t, {
        type: m.type || 'sine',
        freq: m.f,
        freqEnd: m.fEnd,
        freqDur: m.fDur,
        atk: m.atk ?? 0.002,
        dec: m.dec,
        gain: m.g,
        exp: m.exp !== false
      }, bus, nodes, sources);
      if (end > maxEnd) maxEnd = end;
    }
    return maxEnd;
  }

  function playVoice(t, opts, bus, nodes, sources) {
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(Math.max(20, opts.f0), t);
    if (opts.f1) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, opts.f1), t + opts.dur);
    }

    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.setValueAtTime(opts.vibRate || 4.5, t);
    const lfoG = ctx.createGain();
    lfoG.gain.setValueAtTime(opts.vibDepth || 3, t);
    lfo.connect(lfoG);
    lfoG.connect(osc.frequency);

    const sawG = ctx.createGain();
    sawG.gain.setValueAtTime(opts.sawGain ?? 0.52, t);
    osc.connect(sawG);

    const breath = ctx.createBufferSource();
    breath.buffer = pinkBuf;
    breath.loop = true;
    const breathG = ctx.createGain();
    breathG.gain.setValueAtTime(opts.breath ?? 0.28, t);
    breath.connect(breathG);

    const f1 = ctx.createBiquadFilter();
    f1.type = 'bandpass';
    f1.frequency.setValueAtTime(opts.F1 || 360, t);
    if (opts.F1End) f1.frequency.exponentialRampToValueAtTime(opts.F1End, t + opts.dur);
    f1.Q.setValueAtTime(opts.Q1 || 4.2, t);

    const f2 = ctx.createBiquadFilter();
    f2.type = 'bandpass';
    f2.frequency.setValueAtTime(opts.F2 || 820, t);
    if (opts.F2End) f2.frequency.exponentialRampToValueAtTime(opts.F2End, t + opts.dur);
    f2.Q.setValueAtTime(opts.Q2 || 5.2, t);

    const f1G = ctx.createGain();
    f1G.gain.setValueAtTime(opts.g1 ?? 0.72, t);
    const f2G = ctx.createGain();
    f2G.gain.setValueAtTime(opts.g2 ?? 0.34, t);

    sawG.connect(f1);
    sawG.connect(f2);
    breathG.connect(f1);
    breathG.connect(f2);
    f1.connect(f1G);
    f2.connect(f2G);

    const vGain = ctx.createGain();
    const end = opts.pts
      ? envShape(vGain, t, opts.pts)
      : envAR(vGain, t, opts.atk ?? 0.04, opts.dec ?? opts.dur, opts.gain ?? 0.45, opts.exp !== false);

    f1G.connect(vGain);
    f2G.connect(vGain);
    vGain.connect(bus);

    if (opts.rattleDepth) {
      const rat = ctx.createOscillator();
      rat.type = 'sine';
      rat.frequency.setValueAtTime(opts.rattleRate || 22, t);
      const ratG = ctx.createGain();
      ratG.gain.setValueAtTime(opts.rattleDepth, t);
      rat.connect(ratG);
      ratG.connect(osc.frequency);
      rat.start(t);
      rat.stop(end + 0.015);
      nodes.push(rat, ratG);
      sources.push(rat);
    }

    osc.start(t);
    lfo.start(t);
    breath.start(t, Math.random() * 1.6);
    osc.stop(end + 0.015);
    lfo.stop(end + 0.015);
    breath.stop(end + 0.015);
    nodes.push(osc, lfo, lfoG, sawG, breath, breathG, f1, f2, f1G, f2G, vGain);
    sources.push(osc, lfo, breath);
    return end;
  }

  const sounds = {
    gun0(t, vol) {
      const nodes = [], sources = [];
      const bus = makeBus(t, vol, 0.55, nodes);
      playNoise(crackleBuf, t, { filter: 'bandpass', freq: jit(1450), q: 1.8, atk: 0.002, dec: 0.025, gain: 0.35 }, bus, nodes, sources);
      playTone(t + 0.002, { type: 'triangle', freq: jit(155), freqEnd: 46, freqDur: 0.06, atk: 0.002, dec: 0.075, gain: 0.55 }, bus, nodes, sources);
      playNoise(whiteBuf, t + 0.002, { filter: 'lowpass', freq: jit(1750), freqEnd: 320, freqDur: 0.11, atk: 0.002, dec: 0.12, gain: 0.62 }, bus, nodes, sources);
      playModal(t + 0.003, [
        { f: jit(430), dec: 0.065, g: 0.14 },
        { f: jit(960), dec: 0.045, g: 0.09 }
      ], bus, nodes, sources);
      autoCleanup(sources, nodes);
    },

    gun1(t, vol) {
      const nodes = [], sources = [];
      const bus = makeBus(t, vol, 0.68, nodes);
      playTone(t, { type: 'sine', freq: jit(118), freqEnd: 34, freqDur: 0.13, atk: 0.002, dec: 0.16, gain: 0.68 }, bus, nodes, sources);
      playNoise(pinkBuf, t, { filter: 'lowpass', freq: jit(2100), freqEnd: 240, freqDur: 0.25, atk: 0.003, dec: 0.28, gain: 0.78 }, bus, nodes, sources);
      playNoise(whiteBuf, t + 0.016, { filter: 'bandpass', freq: jit(860), freqEnd: 290, freqDur: 0.18, q: 0.8, atk: 0.003, dec: 0.21, gain: 0.42 }, bus, nodes, sources);
      playModal(t + 0.003, [
        { f: jit(265), dec: 0.095, g: 0.18 },
        { f: jit(585), dec: 0.065, g: 0.10 }
      ], bus, nodes, sources);
      autoCleanup(sources, nodes);
    },

    gun2(t, vol) {
      const nodes = [], sources = [];
      const bus = makeBus(t, vol, 0.52, nodes);
      playModal(t, [
        { f: jit(510), dec: 0.025, g: 0.16, type: 'triangle' }
      ], bus, nodes, sources);
      playModal(t + 0.019, [
        { f: jit(1080), dec: 0.028, g: 0.15 }
      ], bus, nodes, sources);
      playNoise(crackleBuf, t, { filter: 'bandpass', freq: jit(950), q: 1.5, atk: 0.002, dec: 0.036, gain: 0.22 }, bus, nodes, sources);
      const s = t + r(0.032, 0.039);
      playTone(s, { type: 'triangle', freq: jit(168), freqEnd: 52, freqDur: 0.06, atk: 0.002, dec: 0.075, gain: 0.54 }, bus, nodes, sources);
      playNoise(whiteBuf, s, { filter: 'bandpass', freq: jit(1250), freqEnd: 380, freqDur: 0.09, q: 0.9, atk: 0.002, dec: 0.1, gain: 0.58 }, bus, nodes, sources);
      playModal(s + 0.002, [{ f: jit(520), dec: 0.055, g: 0.12 }], bus, nodes, sources);
      autoCleanup(sources, nodes);
    },

    gun3(t, vol) {
      const nodes = [], sources = [];
      const bus = makeBus(t, vol, 0.72, nodes);
      playTone(t, { type: 'sine', freq: jit(92), freqEnd: 28, freqDur: 0.22, atk: 0.003, dec: 0.26, gain: 0.72 }, bus, nodes, sources);
      playNoise(brownBuf, t, { filter: 'lowpass', freq: jit(920), freqEnd: 150, freqDur: 0.36, atk: 0.004, dec: 0.42, gain: 0.85 }, bus, nodes, sources);
      playModal(t + 0.004, [
        { f: jit(182), dec: 0.18, g: 0.22 },
        { f: jit(386), dec: 0.12, g: 0.13 },
        { f: jit(695), dec: 0.08, g: 0.07 }
      ], bus, nodes, sources);
      playNoise(pinkBuf, t + 0.025, { filter: 'bandpass', freq: jit(660), freqEnd: 290, freqDur: 0.28, q: 1.7, atk: 0.015, dec: 0.32, gain: 0.32 }, bus, nodes, sources);
      autoCleanup(sources, nodes);
    },

    boom(t, vol) {
      const nodes = [], sources = [];
      const bus = makeBus(t, vol, 0.86, nodes);
      playTone(t, { type: 'sine', freq: jit(82), freqEnd: 24, freqDur: 0.32, atk: 0.004, dec: 0.38, gain: 0.74 }, bus, nodes, sources);
      playNoise(brownBuf, t, { filter: 'lowpass', freq: jit(1100), freqEnd: 135, freqDur: 0.65, atk: 0.004, dec: 0.78, gain: 0.9 }, bus, nodes, sources);
      playNoise(crackleBuf, t + 0.012, { filter: 'bandpass', freq: jit(1350), freqEnd: 420, freqDur: 0.35, q: 0.9, atk: 0.005, dec: 0.42, gain: 0.52 }, bus, nodes, sources);
      playNoise(pinkBuf, t + 0.085, { filter: 'lowpass', freq: jit(640), freqEnd: 190, freqDur: 0.5, atk: 0.02, dec: 0.55, gain: 0.38 }, bus, nodes, sources);
      autoCleanup(sources, nodes);
    },

    puff(t, vol) {
      const nodes = [], sources = [];
      const bus = makeBus(t, vol, 0.26, nodes);
      playTone(t, { type: 'sine', freq: jit(145), freqEnd: 62, freqDur: 0.05, atk: 0.003, dec: 0.06, gain: 0.38 }, bus, nodes, sources);
      playNoise(pinkBuf, t, { filter: 'bandpass', freq: jit(920), freqEnd: 330, freqDur: 0.085, q: 1.4, atk: 0.004, dec: 0.095, gain: 0.42 }, bus, nodes, sources);
      playNoise(crackleBuf, t + 0.008, { filter: 'bandpass', freq: jit(1380), q: 1.8, atk: 0.004, dec: 0.075, gain: 0.24 }, bus, nodes, sources);
      autoCleanup(sources, nodes);
    },

    hit(t, vol) {
      const nodes = [], sources = [];
      const bus = makeBus(t, vol, 0.2, nodes);
      playTone(t, { type: 'triangle', freq: jit(175), freqEnd: 52, freqDur: 0.05, atk: 0.002, dec: 0.065, gain: 0.48 }, bus, nodes, sources);
      playNoise(pinkBuf, t, { filter: 'lowpass', freq: jit(1050), freqEnd: 280, freqDur: 0.055, atk: 0.002, dec: 0.065, gain: 0.46 }, bus, nodes, sources);
      playNoise(whiteBuf, t, { filter: 'bandpass', freq: jit(1280), q: 1.6, atk: 0.002, dec: 0.022, gain: 0.28 }, bus, nodes, sources);
      autoCleanup(sources, nodes);
    },

    chip(t, vol) {
      const nodes = [], sources = [];
      const bus = makeBus(t, vol, 0.42, nodes);
      const base = jit(1080, 0.1);
      playModal(t, [
        { f: base, dec: 0.075, g: 0.24 },
        { f: base * 1.54, dec: 0.055, g: 0.16 },
        { f: Math.min(2050, base * 1.89), dec: 0.04, g: 0.11 }
      ], bus, nodes, sources);
      playNoise(crackleBuf, t, { filter: 'bandpass', freq: jit(1700), q: 1.2, atk: 0.002, dec: 0.065, gain: 0.34 }, bus, nodes, sources);
      playTone(t + r(0.038, 0.055), { f: jit(1320), freq: jit(1320), dec: 0.035, gain: 0.11, atk: 0.002 }, bus, nodes, sources);
      playTone(t + r(0.082, 0.11), { freq: jit(1580), dec: 0.03, gain: 0.08, atk: 0.002 }, bus, nodes, sources);
      autoCleanup(sources, nodes);
    },

    gold(t, vol) {
      const nodes = [], sources = [];
      const bus = makeBus(t, vol, 0.28, nodes);
      playNoise(pinkBuf, t, { filter: 'bandpass', freq: jit(520), q: 1.2, atk: 0.004, dec: 0.07, gain: 0.16 }, bus, nodes, sources);
      const offsets = [0, r(0.045, 0.062), r(0.098, 0.125)];
      for (let i = 0; i < offsets.length; i++) {
        const f = jit(560 + i * 65, 0.07);
        const dt = t + offsets[i];
        playModal(dt, [
          { f, dec: 0.09, g: 0.22 },
          { f: f * 1.83, dec: 0.06, g: 0.14 }
        ], bus, nodes, sources);
      }
      autoCleanup(sources, nodes);
    },

    emerald(t, vol) {
      const nodes = [], sources = [];
      const bus = makeBus(t, vol, 0.35, nodes);
      playNoise(crackleBuf, t, { filter: 'bandpass', freq: jit(1600), q: 1.5, atk: 0.003, dec: 0.05, gain: 0.14 }, bus, nodes, sources);
      const offsets = [0, r(0.038, 0.054), r(0.085, 0.11)];
      for (let i = 0; i < offsets.length; i++) {
        const f = jit(880 + i * 110, 0.08);
        const dt = t + offsets[i];
        playModal(dt, [
          { f, dec: 0.105, g: 0.20 },
          { f: Math.min(1980, f * 1.67), dec: 0.07, g: 0.12 }
        ], bus, nodes, sources);
      }
      autoCleanup(sources, nodes);
    },

    item(t, vol) {
      const nodes = [], sources = [];
      const bus = makeBus(t, vol, 0.22, nodes);
      playNoise(pinkBuf, t, { filter: 'bandpass', freq: jit(540), freqEnd: jit(760), freqDur: 0.09, q: 1.3, atk: 0.006, dec: 0.105, gain: 0.26 }, bus, nodes, sources);
      playModal(t + 0.008, [
        { f: jit(235), dec: 0.042, g: 0.20 },
        { f: jit(480), dec: 0.028, g: 0.10 }
      ], bus, nodes, sources);
      playModal(t + r(0.056, 0.072), [
        { f: jit(260), dec: 0.036, g: 0.15 },
        { f: jit(530), dec: 0.024, g: 0.07 }
      ], bus, nodes, sources);
      autoCleanup(sources, nodes);
    },

    hurt(t, vol) {
      const nodes = [], sources = [];
      const bus = makeBus(t, vol, 0.26, nodes);
      playTone(t, { type: 'sine', freq: jit(118), freqEnd: 44, freqDur: 0.075, atk: 0.002, dec: 0.09, gain: 0.56 }, bus, nodes, sources);
      playVoice(t + 0.01, {
        f0: jit(116), f1: jit(76), dur: 0.17,
        F1: 420, F2: 930, Q1: 4.5, Q2: 5.5,
        vibRate: 5.5, vibDepth: 4, breath: 0.36, sawGain: 0.50,
        pts: [[0.018, 0.42], [0.065, 0.30], [0.18, 0]]
      }, bus, nodes, sources);
      autoCleanup(sources, nodes);
    },

    die(t, vol) {
      const nodes = [], sources = [];
      const bus = makeBus(t, vol, 0.42, nodes);
      playTone(t, { type: 'sine', freq: jit(98), freqEnd: 44, freqDur: 0.065, atk: 0.003, dec: 0.08, gain: 0.36 }, bus, nodes, sources);
      playTone(t + 0.13, { type: 'sine', freq: jit(112), freqEnd: 34, freqDur: 0.11, atk: 0.003, dec: 0.135, gain: 0.56 }, bus, nodes, sources);
      playNoise(pinkBuf, t + 0.13, { filter: 'bandpass', freq: jit(680), freqEnd: 260, freqDur: 0.09, q: 1.4, atk: 0.004, dec: 0.10, gain: 0.30 }, bus, nodes, sources);
      playVoice(t + 0.03, {
        f0: jit(106), f1: jit(52), dur: 0.65,
        F1: 440, F1End: 280, F2: 900, F2End: 620,
        vibRate: 4.2, vibDepth: 3.5, breath: 0.48, sawGain: 0.42,
        pts: [[0.05, 0.38], [0.28, 0.25], [0.78, 0]]
      }, bus, nodes, sources);
      autoCleanup(sources, nodes);
    },

    mdie(t, vol) {
      const nodes = [], sources = [];
      const bus = makeBus(t, vol, 0.48, nodes);
      playModal(t, [{ f: jit(370), dec: 0.04, g: 0.24, type: 'triangle' }], bus, nodes, sources);
      playModal(t + r(0.08, 0.105), [{ f: jit(740), dec: 0.035, g: 0.18 }], bus, nodes, sources);
      playNoise(crackleBuf, t + 0.02, { filter: 'bandpass', freq: jit(920), freqEnd: 310, freqDur: 0.35, q: 1.8, atk: 0.015, dec: 0.38, gain: 0.42 }, bus, nodes, sources);
      playVoice(t + 0.015, {
        f0: jit(138), f1: jit(46), dur: 0.56,
        F1: 350, F1End: 230, F2: 790, F2End: 520,
        vibRate: 5, vibDepth: 4, rattleRate: 24, rattleDepth: 16,
        breath: 0.36, sawGain: 0.56,
        pts: [[0.04, 0.44], [0.26, 0.28], [0.58, 0]]
      }, bus, nodes, sources);
      autoCleanup(sources, nodes);
    },

    // the one that hunts: bare weight on tile and a drag of nails, breath through too narrow a throat, and a scream when it has you in sight
    hstep(t, vol) { const nodes = [], sources = [], bus = makeBus(t, vol, 0.7, nodes); playTone(t, { type: 'sine', freq: jit(74), freqEnd: 38, freqDur: 0.12, atk: 0.003, dec: 0.17, gain: 0.7 }, bus, nodes, sources); playNoise(pinkBuf, t, { filter: 'bandpass', freq: jit(330), q: 1.1, atk: 0.002, dec: 0.07, gain: 0.3 }, bus, nodes, sources); for (let i = 0; i < 3; i++) playNoise(crackleBuf, t+0.07+i*0.028, { filter: 'highpass', freq: jit(3100), q: 1.2, atk: 0.002, dec: 0.03, gain: 0.10 }, bus, nodes, sources); autoCleanup(sources, nodes); },
    hbreath(t, vol) { const nodes = [], sources = [], bus = makeBus(t, vol, 0.6, nodes); playNoise(pinkBuf, t, { filter: 'bandpass', freq: jit(720), freqEnd: 1350, freqDur: 0.8, q: 3.2, pts: [[0.35, 0.34], [0.78, 0.12], [0.95, 0]] }, bus, nodes, sources); playVoice(t+0.95, { f0: jit(41), f1: jit(33), dur: 1.0, F1: 300, F2: 690, Q1: 4, Q2: 5, vibRate: 3, vibDepth: 3, rattleRate: 21, rattleDepth: 14, breath: 0.7, sawGain: 0.34, pts: [[0.2, 0.34], [0.6, 0.3], [1.05, 0]] }, bus, nodes, sources); autoCleanup(sources, nodes); },
    hscream(t, vol) { const nodes = [], sources = [], bus = makeBus(t, vol, 0.85, nodes); playVoice(t, { f0: jit(410), f1: jit(690), dur: 1.25, F1: 900, F1End: 1300, F2: 2300, F2End: 2900, Q1: 3, Q2: 4, vibRate: 11, vibDepth: 38, rattleRate: 31, rattleDepth: 60, breath: 0.6, sawGain: 0.5, pts: [[0.09, 0.6], [0.7, 0.55], [1.3, 0]] }, bus, nodes, sources); playVoice(t+0.02, { f0: jit(97), f1: jit(61), dur: 1.3, F1: 420, F2: 900, Q1: 3, Q2: 4, vibRate: 6, vibDepth: 9, rattleRate: 26, rattleDepth: 18, breath: 0.5, sawGain: 0.6, pts: [[0.1, 0.5], [0.8, 0.4], [1.35, 0]] }, bus, nodes, sources); autoCleanup(sources, nodes); },
    beat(t, vol) { const nodes = [], sources = [], bus = makeBus(t, vol, 0, nodes); for (const [d, g] of [[0, 0.75], [0.17, 0.5]]) playTone(t+d, { type: 'sine', freq: 62, freqEnd: 40, freqDur: 0.09, atk: 0.006, dec: 0.12, gain: g }, bus, nodes, sources); autoCleanup(sources, nodes); },
    creak(t, vol) { const nodes = [], sources = [], bus = makeBus(t, vol, 0.65, nodes); playNoise(brownBuf, t, { filter: 'lowpass', freq: 520, freqEnd: 240, freqDur: 0.6, pts: [[0.05, 0.6], [0.5, 0.5], [0.72, 0]] }, bus, nodes, sources); playNoise(crackleBuf, t+0.02, { filter: 'bandpass', freq: jit(860), freqEnd: 1240, freqDur: 0.5, q: 3, pts: [[0.08, 0.24], [0.45, 0.2], [0.6, 0]] }, bus, nodes, sources); playModal(t+0.62, [{ f: jit(92), dec: 0.22, g: 0.42 }, { f: jit(238), dec: 0.14, g: 0.2 }, { f: jit(611), dec: 0.08, g: 0.1 }], bus, nodes, sources); autoCleanup(sources, nodes); },
    chest(t, vol) { const nodes = [], sources = [], bus = makeBus(t, vol, 0.5, nodes); playModal(t, [{ f: jit(310), dec: 0.06, g: 0.3 }, { f: jit(760), dec: 0.05, g: 0.16 }], bus, nodes, sources); playNoise(crackleBuf, t+0.05, { filter: 'bandpass', freq: jit(540), freqEnd: 900, freqDur: 0.4, q: 4, pts: [[0.06, 0.2], [0.34, 0.16], [0.46, 0]] }, bus, nodes, sources); [659, 988, 1319, 1976].forEach((f, i) => playModal(t+0.3+i*0.07, [{ f, dec: 0.5, g: 0.10, type: 'sine' }, { f: f*2.76, dec: 0.2, g: 0.03, type: 'sine' }], bus, nodes, sources)); autoCleanup(sources, nodes); },

    growl(t, vol) {
      const nodes = [], sources = [];
      const bus = makeBus(t, vol, 0.56, nodes);
      playVoice(t, {
        f0: jit(56), f1: jit(44), dur: 0.85,
        F1: 235, F2: 560, Q1: 3.8, Q2: 4.8,
        vibRate: 4.2, vibDepth: 2.8, rattleRate: 18, rattleDepth: 11,
        breath: 0.34, sawGain: 0.62,
        pts: [[0.14, 0.36], [0.45, 0.46], [0.88, 0]]
      }, bus, nodes, sources);
      playNoise(brownBuf, t, { filter: 'lowpass', freq: 380, pts: [[0.16, 0.28], [0.52, 0.32], [0.9, 0]] }, bus, nodes, sources);
      autoCleanup(sources, nodes);
    },

    roar(t, vol) {
      const nodes = [], sources = [];
      const bus = makeBus(t, vol, 0.76, nodes);
      playTone(t, { type: 'sine', freq: jit(46), freqEnd: 32, freqDur: 1.25, pts: [[0.15, 0.38], [0.75, 0.30], [1.35, 0]] }, bus, nodes, sources);
      playVoice(t + 0.02, {
        f0: jit(52), f1: jit(36), dur: 1.35,
        F1: 195, F1End: 155, F2: 470, F2End: 350, Q1: 3.6, Q2: 4.4,
        vibRate: 3.4, vibDepth: 3.2, rattleRate: 14, rattleDepth: 10,
        breath: 0.44, sawGain: 0.68,
        pts: [[0.16, 0.46], [0.52, 0.56], [1.38, 0]]
      }, bus, nodes, sources);
      playNoise(brownBuf, t, { filter: 'lowpass', freq: 680, freqEnd: 260, freqDur: 1.3, pts: [[0.14, 0.48], [0.65, 0.42], [1.4, 0]] }, bus, nodes, sources);
      autoCleanup(sources, nodes);
    },

    slam(t, vol) {
      const nodes = [], sources = [];
      const bus = makeBus(t, vol, 0.75, nodes);
      playTone(t, { type: 'sine', freq: jit(68), freqEnd: 22, freqDur: 0.32, atk: 0.003, dec: 0.38, gain: 0.72 }, bus, nodes, sources);
      playModal(t, [
        { f: jit(95), dec: 0.16, g: 0.24 },
        { f: jit(185), dec: 0.11, g: 0.15 },
        { f: jit(315), dec: 0.075, g: 0.09 }
      ], bus, nodes, sources);
      playNoise(pinkBuf, t, { filter: 'lowpass', freq: jit(1350), freqEnd: 240, freqDur: 0.24, atk: 0.004, dec: 0.28, gain: 0.52 }, bus, nodes, sources);
      autoCleanup(sources, nodes);
    },

    clunk(t, vol) {
      const nodes = [], sources = [];
      const bus = makeBus(t, vol, 0.46, nodes);
      playNoise(pinkBuf, t, { filter: 'bandpass', freq: jit(640), q: 1.8, atk: 0.003, dec: 0.042, gain: 0.26 }, bus, nodes, sources);
      const s = t + r(0.036, 0.048);
      playModal(s, [
        { f: jit(215), dec: 0.16, g: 0.28 },
        { f: jit(465), dec: 0.12, g: 0.20 },
        { f: jit(890), dec: 0.08, g: 0.12 },
        { f: jit(1340), dec: 0.055, g: 0.07 }
      ], bus, nodes, sources);
      autoCleanup(sources, nodes);
    },

    dark(t, vol) {
      const nodes = [], sources = [];
      const bus = makeBus(t, vol, 0.72, nodes);
      playModal(t, [
        { f: jit(158), dec: 0.09, g: 0.26 },
        { f: jit(385), dec: 0.06, g: 0.16 },
        { f: jit(770), dec: 0.04, g: 0.09 }
      ], bus, nodes, sources);
      playNoise(crackleBuf, t + 0.008, { filter: 'bandpass', freq: jit(1120), q: 2.0, atk: 0.003, dec: 0.085, gain: 0.28 }, bus, nodes, sources);
      playTone(t, { type: 'sawtooth', freq: 60, freqEnd: 24, freqDur: 1.05, pts: [[0.03, 0.18], [0.35, 0.14], [1.1, 0]] }, bus, nodes, sources);
      playTone(t, { type: 'sine', freq: 120, freqEnd: 46, freqDur: 0.95, pts: [[0.02, 0.16], [0.28, 0.11], [0.98, 0]] }, bus, nodes, sources);
      playTone(t, { type: 'sine', freq: 180, freqEnd: 68, freqDur: 0.75, pts: [[0.015, 0.09], [0.2, 0.05], [0.78, 0]] }, bus, nodes, sources);
      autoCleanup(sources, nodes);
    },

    jump(t, vol) {
      const nodes = [], sources = [];
      const bus = makeBus(t, vol, 0.25, nodes);
      playTone(t, { type: 'sine', freq: jit(128), freqEnd: 82, freqDur: 0.035, atk: 0.003, dec: 0.038, gain: 0.22 }, bus, nodes, sources);
      playNoise(pinkBuf, t, { filter: 'bandpass', freq: jit(620), freqEnd: jit(1080), freqDur: 0.055, q: 1.5, atk: 0.004, dec: 0.06, gain: 0.24 }, bus, nodes, sources);
      playNoise(pinkBuf, t + 0.012, { filter: 'bandpass', freq: jit(430), freqEnd: jit(680), freqDur: 0.09, q: 1.2, atk: 0.008, dec: 0.10, gain: 0.18 }, bus, nodes, sources);
      autoCleanup(sources, nodes);
    },

    land(t, vol) {
      const nodes = [], sources = [];
      const bus = makeBus(t, vol, 0.38, nodes);
      playTone(t, { type: 'sine', freq: jit(142), freqEnd: 46, freqDur: 0.065, atk: 0.002, dec: 0.075, gain: 0.48 }, bus, nodes, sources);
      playNoise(pinkBuf, t, { filter: 'bandpass', freq: jit(840), freqEnd: 360, freqDur: 0.055, q: 1.2, atk: 0.002, dec: 0.062, gain: 0.38 }, bus, nodes, sources);
      playNoise(crackleBuf, t + 0.005, { filter: 'bandpass', freq: jit(1480), q: 1.6, atk: 0.003, dec: 0.075, gain: 0.22 }, bus, nodes, sources);
      playNoise(pinkBuf, t + 0.012, { filter: 'bandpass', freq: jit(440), q: 1.2, atk: 0.006, dec: 0.085, gain: 0.16 }, bus, nodes, sources);
      autoCleanup(sources, nodes);
    },

    splash(t, vol) {
      const nodes = [], sources = [];
      const bus = makeBus(t, vol, 0.56, nodes);
      playTone(t, { type: 'sine', freq: jit(155), freqEnd: 52, freqDur: 0.11, atk: 0.004, dec: 0.14, gain: 0.48 }, bus, nodes, sources);
      playTone(t + 0.025, { type: 'sine', freq: jit(215), freqEnd: jit(410), freqDur: 0.15, atk: 0.012, dec: 0.16, gain: 0.18 }, bus, nodes, sources);
      playNoise(whiteBuf, t, { filter: 'bandpass', freq: jit(1850), freqEnd: 430, freqDur: 0.44, q: 0.85, atk: 0.008, dec: 0.48, gain: 0.56 }, bus, nodes, sources);
      playNoise(crackleBuf, t + 0.02, { filter: 'bandpass', freq: jit(1420), freqEnd: 620, freqDur: 0.48, q: 1.3, atk: 0.015, dec: 0.52, gain: 0.44 }, bus, nodes, sources);
      autoCleanup(sources, nodes);
    },

    sizzle(t, vol) {
      const nodes = [], sources = [];
      const bus = makeBus(t, vol, 0.28, nodes);
      playNoise(whiteBuf, t, { filter: 'bandpass', freq: jit(2350), freqEnd: jit(1350), freqDur: 0.30, q: 0.9, atk: 0.004, dec: 0.32, gain: 0.46 }, bus, nodes, sources);
      playNoise(crackleBuf, t, { filter: 'bandpass', freq: jit(1080), q: 1.2, rate: 0.82, atk: 0.005, dec: 0.34, gain: 0.48 }, bus, nodes, sources);
      playTone(t, { type: 'sine', freq: jit(105), freqEnd: 48, freqDur: 0.12, atk: 0.006, dec: 0.14, gain: 0.28 }, bus, nodes, sources);
      autoCleanup(sources, nodes);
    },

    lvl(t, vol) {
      const nodes = [], sources = [];
      const bus = makeBus(t, vol, 0.84, nodes);
      const f0 = jit(138, 0.03);
      playNoise(pinkBuf, t, { filter: 'lowpass', freq: 420, atk: 0.006, dec: 0.045, gain: 0.18 }, bus, nodes, sources);
      playModal(t, [
        { f: f0, atk: 0.014, dec: 2.15, g: 0.30 },
        { f: f0 * 1.20, atk: 0.016, dec: 1.65, g: 0.18 },
        { f: f0 * 1.50, atk: 0.014, dec: 1.25, g: 0.13 },
        { f: f0 * 2.02, atk: 0.012, dec: 0.85, g: 0.08 },
        { f: f0 * 2.41, atk: 0.010, dec: 0.55, g: 0.05 }
      ], bus, nodes, sources);
      autoCleanup(sources, nodes);
    },

    no(t, vol) {
      const nodes = [], sources = [];
      const bus = makeBus(t, vol, 0.24, nodes);
      playTone(t, { type: 'sine', freq: jit(115), freqEnd: 58, freqDur: 0.032, atk: 0.002, dec: 0.04, gain: 0.28 }, bus, nodes, sources);
      playModal(t, [
        { f: jit(178), dec: 0.048, g: 0.24 },
        { f: jit(345), dec: 0.032, g: 0.12 }
      ], bus, nodes, sources);
      autoCleanup(sources, nodes);
    },

    buy(t, vol) {
      const nodes = [], sources = [];
      const bus = makeBus(t, vol, 0.28, nodes);
      playModal(t, [
        { f: jit(188), dec: 0.055, g: 0.24 },
        { f: jit(372), dec: 0.035, g: 0.12 }
      ], bus, nodes, sources);
      const hits = [0.012, r(0.042, 0.054), r(0.078, 0.098)];
      for (let i = 0; i < hits.length; i++) {
        const f = jit(980 + i * 95, 0.07);
        playModal(t + hits[i], [
          { f, dec: 0.042, g: 0.16 },
          { f: Math.min(1960, f * 1.62), dec: 0.028, g: 0.10 }
        ], bus, nodes, sources);
      }
      autoCleanup(sources, nodes);
    },

    won(t, vol) {
      const nodes = [], sources = [];
      const bus = makeBus(t, vol, 0.62, nodes);
      playTone(t, { type: 'sine', freq: jit(68), freqEnd: 24, freqDur: 0.24, atk: 0.006, dec: 0.28, gain: 0.44 }, bus, nodes, sources);
      playNoise(brownBuf, t + 0.02, { filter: 'lowpass', freq: 210, pts: [[0.08, 0.42], [0.55, 0.36], [1.05, 0]] }, bus, nodes, sources);
      playNoise(pinkBuf, t + 0.04, { filter: 'bandpass', freq: 145, freqEnd: 225, freqDur: 0.85, q: 2.2, pts: [[0.12, 0.22], [0.55, 0.24], [0.95, 0]] }, bus, nodes, sources);
      playNoise(pinkBuf, t + 0.22, { filter: 'bandpass', freq: jit(540), freqEnd: jit(860), freqDur: 1.4, q: 1.3, pts: [[0.45, 0.28], [1.15, 0.34], [2.45, 0]] }, bus, nodes, sources);
      playNoise(brownBuf, t + 0.35, { filter: 'lowpass', freq: 330, pts: [[0.55, 0.32], [1.05, 0.18], [1.55, 0.34], [2.55, 0]] }, bus, nodes, sources);
      autoCleanup(sources, nodes);
    },

    step(t, vol) {
      const nodes = [], sources = [];
      const bus = makeBus(t, vol, 0.28, nodes);
      playTone(t, { type: 'sine', freq: jit(118, 0.1), freqEnd: 52, freqDur: 0.035, atk: 0.002, dec: 0.042, gain: 0.28 }, bus, nodes, sources);
      playNoise(pinkBuf, t, { filter: 'bandpass', freq: jit(880, 0.12), freqEnd: 460, freqDur: 0.03, q: 1.3, atk: 0.002, dec: 0.034, gain: 0.24 }, bus, nodes, sources);
      playNoise(crackleBuf, t + 0.003, { filter: 'bandpass', freq: jit(1450, 0.12), q: 1.6, atk: 0.002, dec: 0.034, gain: 0.14 }, bus, nodes, sources);
      autoCleanup(sources, nodes);
    },

    saw(t, vol) {
      const nodes = [], sources = [];
      const bus = makeBus(t, vol, 0.36, nodes);
      const src = ctx.createBufferSource();
      src.buffer = pinkBuf;
      src.loop = true;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.setValueAtTime(1.5, t);
      bp.frequency.setValueAtTime(jit(420), t);
      bp.frequency.exponentialRampToValueAtTime(jit(1380), t + 0.18);
      bp.frequency.exponentialRampToValueAtTime(jit(340), t + 0.44);

      const chopOsc = ctx.createOscillator();
      chopOsc.type = 'sine';
      chopOsc.frequency.setValueAtTime(jit(44, 0.08), t);
      const chopDepth = ctx.createGain();
      chopDepth.gain.setValueAtTime(0.32, t);
      const chopMod = ctx.createGain();
      chopMod.gain.setValueAtTime(0.65, t);
      chopOsc.connect(chopDepth);
      chopDepth.connect(chopMod.gain);

      const envG = ctx.createGain();
      const end = envShape(envG, t, [[0.14, 0.46], [0.22, 0.48], [0.46, 0]]);

      src.connect(bp);
      bp.connect(chopMod);
      chopMod.connect(envG);
      envG.connect(bus);

      src.start(t, Math.random() * 1.4);
      chopOsc.start(t);
      src.stop(end + 0.015);
      chopOsc.stop(end + 0.015);
      nodes.push(src, bp, chopOsc, chopDepth, chopMod, envG);
      sources.push(src, chopOsc);

      playTone(t, { type: 'sine', freq: jit(540), freqEnd: jit(440), freqDur: 0.44, pts: [[0.16, 0.07], [0.45, 0]] }, bus, nodes, sources);
      playTone(t, { type: 'sine', freq: jit(1160), freqEnd: jit(940), freqDur: 0.44, pts: [[0.16, 0.04], [0.45, 0]] }, bus, nodes, sources);
      autoCleanup(sources, nodes);
    }
  };

  return {
    play(name, volume = 1, from = null) {
      const fn = sounds[name];
      if (!fn || !ctx) return;
      const v = clamp(volume == null ? 1 : volume, 0, 1);
      if (v <= 0.0005) return;
      at = from; try { fn(ctx.currentTime, v); } finally { at = null; }
    }
  };
}
