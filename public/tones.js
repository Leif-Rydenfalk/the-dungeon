export function makeTones(ctx, out, direct = null) {
  const sr = ctx.sampleRate || 44100;
  const nyq = Math.min(20000, sr * 0.44);
  const dest = out || ctx.destination;

  const r = (a, b) => a + Math.random() * (b - a);
  const jit = (v, pct = 0.08) => v * (1 + (Math.random() * 2 - 1) * pct);
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const safeF = (f) => clamp(Number.isFinite(f) ? f : 200, 18, nyq);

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

  const whiteBuf = makeNoiseBuffer(2.6, 'white');
  const pinkBuf = makeNoiseBuffer(2.8, 'pink');
  const brownBuf = makeNoiseBuffer(2.8, 'brown');
  const crackleBuf = makeNoiseBuffer(1.6, 'crackle');

  const curveLen = 1024;
  const curve = new Float32Array(curveLen);
  const satK = 1.4;
  const satNorm = Math.tanh(satK);
  for (let i = 0; i < curveLen; i++) {
    const x = (i * 2) / (curveLen - 1) - 1;
    curve[i] = Math.tanh(x * satK) / satNorm;
  }

  // Keep the gun transients out of the shaper used for quiet environmental cues.
  function conditionedBus(target, highpass, lowpass, gain) {
    const input = ctx.createGain();
    const dc = ctx.createBiquadFilter(), lp = ctx.createBiquadFilter();
    dc.type = 'highpass';
    dc.frequency.value = highpass;
    dc.Q.value = 0.7;
    lp.type = 'lowpass';
    lp.frequency.value = Math.min(lowpass, nyq);
    lp.Q.value = 0.65;
    const shaper = ctx.createWaveShaper();
    shaper.curve = curve;
    shaper.oversample = 'none';
    const level = ctx.createGain();
    level.gain.value = gain;
    input.connect(dc).connect(lp).connect(shaper).connect(level).connect(target);
    return input;
  }

  const dryBus = conditionedBus(dest, 24, 7600, 0.46);
  const closeBus = direct ? conditionedBus(direct, 54, 6800, 0.49) : dryBus;
  // The room includes a unity dry path. Split close sounds after distance
  // filtering and panning so the two shares sum to one direct sound.
  function routeClose(node, send, nodes) {
    if (!direct) { node.connect(dryBus); return; }
    const local = ctx.createGain(), room = ctx.createGain();
    local.gain.value = 1 - send;
    room.gain.value = send;
    node.connect(local).connect(closeBus);
    node.connect(room).connect(dryBus);
    nodes.push(local, room);
  }

  function envAR(g, t, atk, dec, peak, exp = true) {
    const a = Math.max(0.002, atk);
    const d = Math.max(0.008, dec);
    const p = clamp(peak, 0.0002, 1.5);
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
      const dt = Math.max(last + 0.001, pts[i][0]);
      const val = clamp(pts[i][1], 0, 1.5);
      g.gain.linearRampToValueAtTime(val, t + dt);
      last = dt;
    }
    g.gain.linearRampToValueAtTime(0, t + last + 0.005);
    return t + last + 0.006;
  }

  function rampFreq(param, t, baseF, opts, fallbackDur) {
    param.setValueAtTime(safeF(baseF), t);
    if (opts.freqPts && opts.freqPts.length) {
      let last = 0;
      for (let i = 0; i < opts.freqPts.length; i++) {
        const dt = Math.max(last + 0.002, opts.freqPts[i][0]);
        param.exponentialRampToValueAtTime(safeF(opts.freqPts[i][1]), t + dt);
        last = dt;
      }
    } else if (opts.freqEnd) {
      const fDur = Math.max(0.005, opts.freqDur || fallbackDur);
      param.exponentialRampToValueAtTime(safeF(opts.freqEnd), t + fDur);
    }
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

  let at = null; // where a sound comes from: [pan, lowpassCutoff]
  function makeBus(t, vol, _wet, nodes, roomSend = null) {
    const bus = ctx.createGain();
    bus.gain.setValueAtTime(clamp(vol, 0, 1), t);
    let tail = bus;
    if (at) {
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.setValueAtTime(safeF(at[1] == null ? nyq : at[1]), t);
      tail.connect(f);
      tail = f;
      nodes.push(f);
      if (ctx.createStereoPanner) {
        const p = ctx.createStereoPanner();
        p.pan.setValueAtTime(clamp(at[0] || 0, -1, 1), t);
        tail.connect(p);
        tail = p;
        nodes.push(p);
      }
    }
    if (roomSend == null) tail.connect(dryBus);
    else routeClose(tail, roomSend, nodes);
    nodes.push(bus);
    return bus;
  }

  function playNoise(buf, t, opts, bus, nodes, sources) {
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.playbackRate.setValueAtTime(clamp(opts.rate || 1, 0.25, 4), t);

    const g = ctx.createGain();
    const end = opts.pts
      ? envShape(g, t, opts.pts)
      : envAR(g, t, opts.atk ?? 0.004, opts.dec ?? 0.1, opts.gain ?? 0.3, opts.exp !== false);

    const f = ctx.createBiquadFilter();
    f.type = opts.filter || 'bandpass';
    rampFreq(f.frequency, t, opts.freq || 600, opts, Math.max(0.01, end - t));
    if (opts.q != null) f.Q.setValueAtTime(clamp(opts.q, 0.2, 20), t);

    let tail = f;
    if (opts.filter2) {
      const f2 = ctx.createBiquadFilter();
      f2.type = opts.filter2;
      f2.frequency.setValueAtTime(safeF(opts.freq2 || 1000), t);
      if (opts.q2 != null) f2.Q.setValueAtTime(clamp(opts.q2, 0.2, 20), t);
      f.connect(f2);
      nodes.push(f2);
      tail = f2;
    }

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

    const g = ctx.createGain();
    const end = opts.pts
      ? envShape(g, t, opts.pts)
      : envAR(g, t, opts.atk ?? 0.003, opts.dec ?? 0.08, opts.gain ?? 0.3, opts.exp !== false);

    rampFreq(osc.frequency, t, opts.freq || 120, opts, Math.max(0.01, end - t));

    if (opts.filter) {
      const f = ctx.createBiquadFilter();
      f.type = opts.filter;
      f.frequency.setValueAtTime(safeF(opts.filterFreq || 900), t);
      if (opts.filterFreqEnd) {
        f.frequency.exponentialRampToValueAtTime(safeF(opts.filterFreqEnd), t + Math.max(0.01, opts.filterDur || (end - t)));
      }
      if (opts.filterQ != null) f.Q.setValueAtTime(clamp(opts.filterQ, 0.2, 20), t);
      osc.connect(f);
      f.connect(g);
      nodes.push(f);
    } else {
      osc.connect(g);
    }

    g.connect(bus);
    osc.start(t);
    osc.stop(end + 0.015);
    nodes.push(osc, g);
    sources.push(osc);
    return end;
  }

  // Two-oscillator inharmonic FM percussion/metal resonator (4 nodes total).
  function playFM(t, opts, bus, nodes, sources) {
    const car = ctx.createOscillator();
    car.type = opts.type || 'sine';
    const mod = ctx.createOscillator();
    mod.type = 'sine';

    const g = ctx.createGain();
    const end = opts.pts
      ? envShape(g, t, opts.pts)
      : envAR(g, t, opts.atk ?? 0.002, opts.dec ?? 0.14, opts.gain ?? 0.28, opts.exp !== false);

    const dur = Math.max(0.01, end - t);
    const cFreq = safeF(opts.freq || 240);
    rampFreq(car.frequency, t, cFreq, opts, dur);

    const mFreq = safeF(opts.modFreq || cFreq * (opts.ratio || 2.76));
    mod.frequency.setValueAtTime(mFreq, t);
    if (opts.modFreqEnd) {
      mod.frequency.exponentialRampToValueAtTime(safeF(opts.modFreqEnd), t + dur);
    }

    const modG = ctx.createGain();
    const idx = Math.max(1, opts.index ?? cFreq * 1.4);
    const idxEnd = Math.max(0.1, opts.indexEnd ?? 1);
    const idxDur = Math.max(0.008, opts.indexDur ?? Math.min(dur, (opts.dec || 0.14) * 0.42));
    modG.gain.setValueAtTime(idx, t);
    modG.gain.exponentialRampToValueAtTime(idxEnd, t + idxDur);

    mod.connect(modG);
    modG.connect(car.frequency);
    car.connect(g);
    g.connect(bus);

    car.start(t);
    mod.start(t);
    car.stop(end + 0.015);
    mod.stop(end + 0.015);
    nodes.push(car, mod, modG, g);
    sources.push(car, mod);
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
    const dur = Math.max(0.05, opts.dur || 0.5);
    if (opts.fPts && opts.fPts.length) {
      osc.frequency.setValueAtTime(safeF(opts.f0), t);
      let last = 0;
      for (let i = 0; i < opts.fPts.length; i++) {
        const dt = Math.max(last + 0.005, opts.fPts[i][0]);
        osc.frequency.exponentialRampToValueAtTime(safeF(opts.fPts[i][1]), t + dt);
        last = dt;
      }
    } else {
      osc.frequency.setValueAtTime(safeF(opts.f0), t);
      if (opts.f1) {
        osc.frequency.exponentialRampToValueAtTime(safeF(opts.f1), t + dur);
      }
    }

    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.setValueAtTime(Math.max(0.2, opts.vibRate || 4.5), t);
    const lfoG = ctx.createGain();
    lfoG.gain.setValueAtTime(opts.vibDepth || 3, t);
    lfo.connect(lfoG);
    lfoG.connect(osc.frequency);

    const sawG = ctx.createGain();
    sawG.gain.setValueAtTime(clamp(opts.sawGain ?? 0.52, 0, 1.2), t);
    osc.connect(sawG);

    const breath = ctx.createBufferSource();
    breath.buffer = pinkBuf;
    breath.loop = true;
    const breathG = ctx.createGain();
    breathG.gain.setValueAtTime(clamp(opts.breath ?? 0.28, 0, 1.2), t);
    breath.connect(breathG);

    const f1 = ctx.createBiquadFilter();
    f1.type = 'bandpass';
    rampFreq(f1.frequency, t, opts.F1 || 360, { freqPts: opts.F1Pts, freqEnd: opts.F1End, freqDur: dur }, dur);
    f1.Q.setValueAtTime(clamp(opts.Q1 || 4.2, 0.5, 16), t);

    const f2 = ctx.createBiquadFilter();
    f2.type = 'bandpass';
    rampFreq(f2.frequency, t, opts.F2 || 820, { freqPts: opts.F2Pts, freqEnd: opts.F2End, freqDur: dur }, dur);
    f2.Q.setValueAtTime(clamp(opts.Q2 || 5.2, 0.5, 16), t);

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
      : envAR(vGain, t, opts.atk ?? 0.04, opts.dec ?? dur, opts.gain ?? 0.45, opts.exp !== false);

    f1G.connect(vGain);
    f2G.connect(vGain);
    vGain.connect(bus);

    if (opts.rattleDepth) {
      const rat = ctx.createOscillator();
      rat.type = 'sine';
      rat.frequency.setValueAtTime(Math.max(4, opts.rattleRate || 22), t);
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

  // Two contacts with the ground, heel then forefoot. A running foot rolls
  // sooner, a crouching foot brushes longer. Reuse one filtered noise voice.
  function sole(t, vol, buf, freq, q, gain, roll, bus, nodes, sources) {
    const pace = clamp((vol - 0.15) / 0.31, 0, 1);
    const toe = r(0.055, 0.079) * (1.22 - 0.55 * pace);
    const peak = gain * r(0.85, 1.05);
    const f = jit(freq, 0.13) * (0.78 + pace * 0.30);
    playNoise(buf, t, {
      filter: 'bandpass', freq: f, q,
      freqPts: [[toe * 0.68, f * 0.58], [toe, f * r(0.86, 1.32)], [toe + roll, f * 0.42]],
      pts: [[0.003, peak], [0.012, peak * 0.28], [toe * 0.8, peak * 0.05],
            [toe, peak * r(0.28, 0.58)], [toe + roll * 0.38, peak * 0.12], [toe + roll, 0]]
    }, bus, nodes, sources);
  }

  // Each bounce loses velocity, so the flight time and impact level fall
  // together. Keep the same resonances as the object spins on the floor.
  function scatter(t, freq, gain, bus, nodes, sources) {
    const pts = [];
    let dt = 0, flight = r(0.068, 0.103), level = gain;
    const rebound = r(0.54, 0.71);
    for (let i = 0; i < 4; i++) {
      const end = dt + Math.min(0.045, flight * 0.94);
      pts.push([dt + 0.002, level], [dt + 0.008, level * 0.32], [end, 0]);
      dt += flight;
      flight *= rebound;
      level *= rebound * r(0.8, 1.02);
    }
    playNoise(whiteBuf, t, { filter: 'bandpass', freq, q: 2.4, pts }, bus, nodes, sources);
    playTone(t, { freq: freq * r(0.66, 0.81), pts: pts.map(([s, g]) => [s, g * 0.24]) }, bus, nodes, sources);
  }

  let nextBrass = 0;
  function casing(t, vol, bus, nodes, sources) {
    // Keep rapid fire and split-screen volleys from stacking long tails.
    if (vol < 0.75 || t < nextBrass) return;
    nextBrass = t + 0.24;
    scatter(t + r(0.27, 0.40), jit(3550, 0.14), 0.095, bus, nodes, sources);
  }

  // Crack centre, pressure band, body length, cycle delay, room share.
  // Leave the 85 ms automatic shot enough silence before the next cycle.
  const shots = [
    [2850, 580, 0.105, 0.043, 0.14],
    [2250, 370, 0.175, 0.083, 0.18],
    [3200, 760, 0.060, 0.032, 0.08],
    [1250, 240, 0.206, 0.074, 0.16]
  ];
  let lastShot = -Infinity;
  function discharge(t, vol, kind) {
    const [crack, body, length, cycle, room] = shots[kind];
    const rapid = t - lastShot < 0.135;
    lastShot = t;
    const nodes = [], sources = [];
    const bus = makeBus(t, vol * (rapid ? 0.82 : 1), 0, nodes, room * (rapid ? 0.48 : 1));
    const duration = jit(length, 0.06);
    const heavy = kind === 1 || kind === 3;
    // A brief, bright gas jet. The blast loses high frequencies much
    // faster than it loses energy in the low-mid pressure band.
    playNoise(whiteBuf, t, {
      filter: 'bandpass', freq: jit(crack), q: 0.68,
      freqPts: [[0.008, crack * 0.62], [duration * 0.6, body]],
      pts: [[0.001, kind === 3 ? 0.62 : 1.16], [0.005, 0.64],
            [0.014, 0.24], [duration * 0.6, 0]]
    }, bus, nodes, sources);
    playNoise(pinkBuf, t + 0.001, {
      filter: 'bandpass', freq: jit(body * 1.55), freqEnd: body * 0.43,
      freqDur: duration, q: 0.76,
      pts: [[0.003, 1.18], [duration * 0.22, 0.73], [duration * 0.52, 0.24], [duration, 0]]
    }, bus, nodes, sources);
    // A few cycles only. A long downward pitch glide reads as a drum hit.
    playTone(t + 0.001, {
      freq: jit([152, 108, 183, 92][kind]), freqEnd: [115, 78, 140, 62][kind],
      freqDur: heavy ? 0.036 : 0.018, atk: 0.002, dec: heavy ? 0.084 : 0.048,
      gain: heavy ? 0.49 : 0.33
    }, bus, nodes, sources);
    // The bolt strikes twice at slightly different angles. Use a single
    // noise source for both stops to avoid ringing after rapid fire.
    playNoise(whiteBuf, t + jit(cycle), {
      filter: 'bandpass', freq: jit(kind === 3 ? 690 : 1750), q: 2.8,
      freqEnd: jit(840), freqDur: 0.024,
      pts: [[0.001, 0.35], [0.007, 0.02], [0.013, 0.21], [0.027, 0]]
    }, bus, nodes, sources);
    if (kind === 3) {
      playNoise(brownBuf, t + 0.008, {
        filter: 'lowpass', freq: jit(640), freqEnd: 180, freqDur: 0.21,
        pts: [[0.012, 0.76], [0.062, 0.35], [0.23, 0]]
      }, bus, nodes, sources);
    } else if (!rapid) casing(t, vol, bus, nodes, sources);
    autoCleanup(sources, nodes);
  }

  const sounds = {
    gun0(t, vol) { discharge(t, vol, 0); },
    gun1(t, vol) { discharge(t, vol, 1); },
    gun2(t, vol) { discharge(t, vol, 2); },
    gun3(t, vol) { discharge(t, vol, 3); },

    boom(t, vol) {
      const nodes = [], sources = [];
      const bus = makeBus(t, vol, 0.86, nodes);
      playTone(t, { type: 'sine', freq: jit(82), freqEnd: 24, freqDur: 0.32, atk: 0.004, dec: 0.38, gain: 0.74 }, bus, nodes, sources);
      playNoise(brownBuf, t, { filter: 'lowpass', freq: jit(1100), freqEnd: 135, freqDur: 0.65, atk: 0.004, dec: 0.78, gain: 0.9 }, bus, nodes, sources);
      playNoise(crackleBuf, t + 0.012, { filter: 'bandpass', freq: jit(1350), freqEnd: 420, freqDur: 0.35, q: 0.9, atk: 0.005, dec: 0.42, gain: 0.52 }, bus, nodes, sources);
      playNoise(pinkBuf, t + 0.085, { filter: 'lowpass', freq: jit(640), freqEnd: 190, freqDur: 0.5, atk: 0.02, dec: 0.55, gain: 0.38 }, bus, nodes, sources);
      if (vol > 0.32) scatter(t + r(0.21, 0.37), jit(1140, 0.25), 0.38, bus, nodes, sources);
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
      scatter(t + r(0.045, 0.095), jit(2100, 0.2), 0.32, bus, nodes, sources);
      autoCleanup(sources, nodes);
    },

    // --- loot & interaction: tactile, dense, physical (no cartoon chimes) ---
    gold(t, vol) {
      // Heavy dense gold coins clinking together into hand/pouch
      const nodes = [], sources = [];
      const bus = makeBus(t, vol, 0.28, nodes, 0.12);
      playNoise(pinkBuf, t, { filter: 'bandpass', freq: jit(620, 0.1), q: 1.3, atk: 0.004, dec: 0.075, gain: 0.16 }, bus, nodes, sources);
      const hits = [0, r(0.04, 0.06), r(0.092, 0.125)];
      const base = r(1080, 1280);
      for (let i = 0; i < hits.length; i++) {
        const dt = t + hits[i];
        const f = jit(base + i * r(90, 150), 0.06);
        playFM(dt, {
          freq: f, ratio: 1.73 + i * 0.04,
          index: f * 0.65, indexEnd: 2, indexDur: 0.025,
          atk: 0.002, dec: 0.095 + i * 0.022, gain: 0.24 - i * 0.02
        }, bus, nodes, sources);
      }
      playNoise(crackleBuf, t + 0.002, { filter: 'bandpass', freq: jit(2250, 0.08), q: 2.0, atk: 0.002, dec: 0.055, gain: 0.14 }, bus, nodes, sources);
      autoCleanup(sources, nodes);
    },

    emerald(t, vol) {
      // Cut crystal / beryl facets clinking: glassy tap + clean singing stone ring
      const nodes = [], sources = [];
      const bus = makeBus(t, vol, 0.35, nodes, 0.12);
      playNoise(whiteBuf, t, { filter: 'bandpass', freq: jit(2650, 0.08), q: 2.6, atk: 0.002, dec: 0.012, gain: 0.20 }, bus, nodes, sources);
      const hits = [0, r(0.036, 0.056)];
      const root = r(1480, 1780);
      for (let i = 0; i < hits.length; i++) {
        const dt = t + hits[i];
        const f = jit(root * (i === 0 ? 1 : r(1.12, 1.24)), 0.05);
        playModal(dt, [
          { f, atk: 0.002, dec: 0.19 + i * 0.05, g: 0.21 - i * 0.03 },
          { f: f + r(6, 11), atk: 0.003, dec: 0.17 + i * 0.04, g: 0.10 },
          { f: Math.min(3600, f * 1.618), atk: 0.002, dec: 0.09, g: 0.09 }
        ], bus, nodes, sources);
      }
      autoCleanup(sources, nodes);
    },

    ammo(t, vol) {
      // Loose cartridges rattle, then the magazine catches.
      const nodes = [], sources = [], bus = makeBus(t, vol, 0, nodes, 0.09);
      const seat = r(0.06, 0.085);
      playNoise(whiteBuf, t, {
        freq: jit(2680), freqEnd: 1520, freqDur: seat, q: 2.2,
        pts: [[0.002, 0.51], [0.012, 0.03], [0.019, 0.34],
              [seat * 0.8, 0.04], [seat, 0.63], [seat + 0.012, 0]]
      }, bus, nodes, sources);
      playFM(t, { freq: jit(1230), ratio: 2.71, index: 940, indexDur: 0.012, dec: 0.051, gain: 0.15 }, bus, nodes, sources);
      playTone(t + seat, { freq: jit(295), freqEnd: 119, freqDur: 0.02, dec: 0.059, gain: 0.32 }, bus, nodes, sources);
      autoCleanup(sources, nodes);
    },

    armor(t, vol) {
      // Two heavy plates meet through a layer of leather.
      const nodes = [], sources = [], bus = makeBus(t, vol, 0, nodes, 0.15);
      const lock = t + r(0.048, 0.068);
      playNoise(pinkBuf, t, { freq: jit(490), q: 0.8, atk: 0.007, dec: 0.15, gain: 0.44 }, bus, nodes, sources);
      playTone(t, { freq: jit(134), freqEnd: 71, freqDur: 0.05, dec: 0.102, gain: 0.38 }, bus, nodes, sources);
      playFM(lock, { freq: jit(347), ratio: 2.83, index: 590, indexDur: 0.033, dec: 0.154, gain: 0.26 }, bus, nodes, sources);
      playNoise(whiteBuf, lock, { freq: jit(1450), q: 1.3, atk: 0.002, dec: 0.036, gain: 0.36 }, bus, nodes, sources);
      autoCleanup(sources, nodes);
    },

    heal(t, vol) {
      // A soft seal breaking and liquid moving in a small bottle.
      const nodes = [], sources = [], bus = makeBus(t, vol, 0, nodes, 0.11);
      playNoise(pinkBuf, t, { freq: jit(1420), freqEnd: 410, freqDur: 0.14, q: 0.95,
        pts: [[0.004, 0.47], [0.026, 0.08], [0.066, 0.26], [0.17, 0]]
      }, bus, nodes, sources);
      playTone(t, { freq: jit(285), freqEnd: 170, freqDur: 0.018, dec: 0.056, gain: 0.24 }, bus, nodes, sources);
      const bubble = jit(429, 0.18);
      playTone(t + r(0.05, 0.077), { freq: bubble, freqEnd: bubble * 1.6, freqDur: 0.045, dec: 0.084, gain: 0.16 }, bus, nodes, sources);
      autoCleanup(sources, nodes);
    },

    relic(t, vol) {
      // Stone lifting free, with the irregular resonances of a hollow casting.
      const nodes = [], sources = [], bus = makeBus(t, vol, 0, nodes, 0.24);
      const f = jit(234, 0.055);
      playNoise(crackleBuf, t, { freq: jit(720), freqEnd: 1910, freqDur: 0.16, q: 1.2,
        pts: [[0.018, 0.41], [0.07, 0.28], [0.14, 0]]
      }, bus, nodes, sources);
      playModal(t + 0.034, [
        { f, atk: 0.006, dec: 0.32, g: 0.27 },
        { f: f * 2.67, dec: 0.46, g: 0.15 },
        { f: f * 4.18, dec: 0.23, g: 0.08 }
      ], bus, nodes, sources);
      autoCleanup(sources, nodes);
    },

    upgrade(t, vol) {
      // A ratchet advances along the receiver and locks against its stop.
      const nodes = [], sources = [], bus = makeBus(t, vol, 0, nodes, 0.13);
      const end = r(0.103, 0.132);
      playNoise(whiteBuf, t, {
        freq: jit(1100), freqEnd: 2350, freqDur: end, q: 2.1,
        pts: [[0.003, 0.36], [0.026, 0.02], [0.036, 0.41], [0.052, 0.04],
              [0.068, 0.43], [end - 0.01, 0.07], [end, 0.62], [end + 0.019, 0]]
      }, bus, nodes, sources);
      playFM(t, { freq: jit(510), ratio: 2.45, index: 440, indexDur: 0.014, dec: 0.057, gain: 0.15 }, bus, nodes, sources);
      playTone(t + end, { freq: jit(208), freqEnd: 92, freqDur: 0.032, dec: 0.086, gain: 0.34 }, bus, nodes, sources);
      playFM(t + end, { freq: jit(790), ratio: 2.86, index: 520, indexDur: 0.024, dec: 0.14, gain: 0.18 }, bus, nodes, sources);
      autoCleanup(sources, nodes);
    },

    item(t, vol) {
      // Hefting solid gear: cloth/leather grab, weighted body thump, metallic seat click-clack
      const nodes = [], sources = [];
      const bus = makeBus(t, vol, 0.22, nodes, 0.12);
      playNoise(pinkBuf, t, { filter: 'bandpass', freq: jit(520, 0.1), freqEnd: jit(860, 0.1), freqDur: 0.085, q: 1.3, atk: 0.005, dec: 0.095, gain: 0.26 }, bus, nodes, sources);
      playTone(t + 0.008, { type: 'sine', freq: jit(148, 0.08), freqEnd: 62, freqDur: 0.05, atk: 0.002, dec: 0.06, gain: 0.34 }, bus, nodes, sources);
      playFM(t + r(0.014, 0.022), { freq: jit(410, 0.08), ratio: 2.58, index: 420, indexDur: 0.016, atk: 0.002, dec: 0.036, gain: 0.17 }, bus, nodes, sources);
      playFM(t + r(0.062, 0.082), { freq: jit(315, 0.07), ratio: 2.34, index: 460, indexDur: 0.022, atk: 0.002, dec: 0.062, gain: 0.24 }, bus, nodes, sources);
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

    // --- the hunter: towering bare weight + bone claws, constricted wet breath, split-throat shriek, and your pulse ---
    hstep(t, vol) {
      const nodes = [], sources = [];
      const bus = makeBus(t, vol, 0.7, nodes);
      // Heavy bare-flesh/bone heel impact carried through the floor slab
      playTone(t, { type: 'sine', freq: jit(66, 0.08), freqEnd: 27, freqDur: 0.135, atk: 0.003, dec: 0.21, gain: 0.78 }, bus, nodes, sources);
      // Weight slap onto cold tile
      playNoise(pinkBuf, t, { filter: 'bandpass', freq: jit(275, 0.1), freqEnd: 112, freqDur: 0.08, q: 1.1, atk: 0.002, dec: 0.088, gain: 0.38 }, bus, nodes, sources);
      // Subtle slab/tendon low body thump
      playTone(t + 0.004, { type: 'triangle', freq: jit(108, 0.09), freqEnd: 48, freqDur: 0.07, atk: 0.003, dec: 0.095, gain: 0.20 }, bus, nodes, sources);
      // Delayed horn-like nails clicking/dragging against hard tile (2–3 uneven ticks via one noise node)
      const claws = Math.random() < 0.45 ? 3 : 2;
      const cPts = [];
      let dt = r(0.052, 0.082);
      for (let i = 0; i < claws; i++) {
        cPts.push([dt, 0], [dt + 0.003, r(0.13, 0.19)], [dt + r(0.020, 0.028), 0]);
        dt += r(0.028, 0.044);
      }
      playNoise(crackleBuf, t, {
        filter: 'bandpass', freq: jit(2250, 0.12), freqEnd: jit(2750, 0.12), freqDur: dt, q: 3.1, pts: cPts
      }, bus, nodes, sources);
      autoCleanup(sources, nodes);
    },

    // your own lungs after running: a quick open-mouthed breath in, and a longer one out
    pant(t, vol) {
      const nodes = [], sources = [];
      const bus = makeBus(t, vol, 0.12, nodes);
      const a = r(0.20, 0.27), b = t + a + 0.05, c = r(0.30, 0.40);
      playNoise(pinkBuf, t, { filter: 'bandpass', freq: jit(1250, 0.08), freqEnd: jit(1900, 0.08), freqDur: a, q: 1.5, pts: [[a * 0.4, 0.30], [a * 0.8, 0.22], [a, 0]] }, bus, nodes, sources);
      playNoise(pinkBuf, b, { filter: 'bandpass', freq: jit(980, 0.08), freqEnd: jit(520, 0.08), freqDur: c, q: 1.3, pts: [[c * 0.18, 0.46], [c * 0.5, 0.26], [c, 0]] }, bus, nodes, sources);
      playNoise(brownBuf, b, { filter: 'lowpass', freq: 420, q: 0.8, pts: [[c * 0.2, 0.20], [c, 0]] }, bus, nodes, sources);
      autoCleanup(sources, nodes);
    },
    hbreath(t, vol) {
      const nodes = [], sources = [];
      const bus = makeBus(t, vol, 0.6, nodes);
      const inDur = r(0.72, 0.94);
      const pause = r(0.08, 0.16);
      const exStart = t + inDur + pause;
      const exDur = r(0.95, 1.24);

      // Phase 1: constricted, ragged tracheal inhale (two vocal-tract air formants + wet rattle)
      playNoise(pinkBuf, t, {
        filter: 'bandpass', freq: jit(430, 0.09), freqEnd: jit(710, 0.09), freqDur: inDur, q: 4.8,
        pts: [[inDur * 0.18, 0.20], [inDur * 0.48, 0.36], [inDur * 0.72, 0.28], [inDur * 0.92, 0.10], [inDur, 0]]
      }, bus, nodes, sources);
      playNoise(pinkBuf, t + 0.04, {
        filter: 'bandpass', freq: jit(1180, 0.1), freqEnd: jit(1680, 0.1), freqDur: inDur * 0.9, q: 6.2,
        pts: [[inDur * 0.24, 0.14], [inDur * 0.54, 0.24], [inDur * 0.88, 0]]
      }, bus, nodes, sources);
      playNoise(crackleBuf, t + 0.08, {
        filter: 'bandpass', freq: jit(1480, 0.12), q: 2.8,
        pts: [[inDur * 0.3, 0.10], [inDur * 0.65, 0.14], [inDur * 0.9, 0]]
      }, bus, nodes, sources);

      // Phase 2: hollow, collapsing false-cord exhale through a too-narrow throat
      playVoice(exStart, {
        f0: jit(46, 0.08), f1: jit(29, 0.08), dur: exDur,
        F1: jit(275, 0.08), F1End: jit(205, 0.08),
        F2: jit(680, 0.09), F2End: jit(490, 0.09),
        Q1: 4.4, Q2: 5.6,
        vibRate: r(2.4, 3.8), vibDepth: r(2.5, 4.5),
        rattleRate: r(17, 24), rattleDepth: r(12, 18),
        breath: 0.68, sawGain: 0.36,
        pts: [[0.14, 0.40], [exDur * 0.45, 0.36], [exDur * 0.78, 0.20], [exDur, 0]]
      }, bus, nodes, sources);
      autoCleanup(sources, nodes);
    },

    hscream(t, vol) {
      const nodes = [], sources = [];
      const bus = makeBus(t, vol, 0.85, nodes);
      const dur = r(1.25, 1.48);

      // Visceral onset: chest-hitting sub shock + violent glottal snap
      playTone(t, { type: 'sine', freq: jit(86, 0.07), freqEnd: 34, freqDur: 0.24, atk: 0.004, dec: 0.32, gain: 0.62 }, bus, nodes, sources);
      playNoise(pinkBuf, t, {
        filter: 'bandpass', freq: jit(420, 0.1),
        freqPts: [[0.08, jit(1720, 0.08)], [dur * 0.6, jit(1450, 0.08)], [dur, jit(620, 0.08)]],
        q: 1.9, pts: [[0.055, 0.46], [0.22, 0.50], [dur * 0.68, 0.34], [dur, 0]]
      }, bus, nodes, sources);

      // Upper torn vocal-cord shriek with inhuman pitch break (kept <= 2.35 kHz so it terrifies without piercing)
      const peakF = jit(660, 0.09);
      playVoice(t + 0.02, {
        f0: jit(310, 0.08), dur,
        fPts: [
          [0.12, peakF],
          [0.34, peakF * r(1.06, 1.16)],
          [0.52, peakF * r(0.76, 0.86)],
          [0.78, peakF * r(0.95, 1.08)],
          [dur, jit(340, 0.1)]
        ],
        F1: jit(740, 0.08), F1Pts: [[0.18, jit(1140, 0.08)], [dur, jit(760, 0.08)]],
        F2: jit(1620, 0.08), F2Pts: [[0.22, jit(2240, 0.06)], [dur, jit(1420, 0.08)]],
        Q1: 3.4, Q2: 4.2,
        vibRate: r(9.5, 13.5), vibDepth: r(26, 42),
        rattleRate: r(28, 39), rattleDepth: r(44, 66),
        breath: 0.72, sawGain: 0.54, g1: 0.74, g2: 0.38,
        pts: [[0.07, 0.62], [0.42, 0.58], [0.85, 0.46], [dur, 0]]
      }, bus, nodes, sources);

      // Deep cavernous chest-roar undertone (carries monstrously even through occluded walls)
      playVoice(t + 0.015, {
        f0: jit(108, 0.08), f1: jit(52, 0.08), dur: dur + 0.08,
        F1: jit(340, 0.08), F1End: jit(210, 0.08),
        F2: jit(780, 0.08), F2End: jit(480, 0.08),
        Q1: 3.2, Q2: 4.0,
        vibRate: r(5, 7.5), vibDepth: r(7, 12),
        rattleRate: r(19, 26), rattleDepth: r(16, 24),
        breath: 0.52, sawGain: 0.64,
        pts: [[0.09, 0.56], [0.55, 0.48], [dur + 0.06, 0]]
      }, bus, nodes, sources);
      autoCleanup(sources, nodes);
    },

    beat(t, vol) {
      // Lub-dub cardiac cycle + muffled arterial rush in the ears
      const nodes = [], sources = [];
      const bus = makeBus(t, vol, 0, nodes);
      const gap = r(0.175, 0.215);

      // S1 "lub": deeper, heavier valve closure
      playTone(t, { type: 'sine', freq: jit(58, 0.05), freqEnd: 30, freqDur: 0.085, atk: 0.008, dec: 0.135, gain: 0.78 }, bus, nodes, sources);
      playNoise(brownBuf, t, { filter: 'lowpass', freq: jit(135, 0.08), freqEnd: 62, freqDur: 0.095, atk: 0.006, dec: 0.10, gain: 0.42 }, bus, nodes, sources);

      // S2 "dub": slightly higher, tighter closure
      playTone(t + gap, { type: 'sine', freq: jit(70, 0.05), freqEnd: 37, freqDur: 0.065, atk: 0.005, dec: 0.095, gain: 0.56 }, bus, nodes, sources);
      playNoise(brownBuf, t + gap, { filter: 'lowpass', freq: jit(165, 0.08), freqEnd: 74, freqDur: 0.068, atk: 0.004, dec: 0.072, gain: 0.30 }, bus, nodes, sources);

      // Faint inner-ear blood pressure surge
      playNoise(pinkBuf, t + 0.03, { filter: 'lowpass', freq: 210, pts: [[0.06, 0.08], [0.16, 0.05], [0.28, 0]] }, bus, nodes, sources);
      autoCleanup(sources, nodes);
    },

    creak(t, vol) {
      // Heavy ribbed steel facility door driven up or down in vertical steel rails
      const nodes = [], sources = [];
      const bus = makeBus(t, vol, 0.65, nodes);
      const travel = r(0.58, 0.72);

      // 1. Heavy steel latch release
      playFM(t, { freq: jit(235, 0.08), ratio: 2.82, index: 420, indexDur: 0.025, atk: 0.002, dec: 0.055, gain: 0.30 }, bus, nodes, sources);

      // 2. Massive slab moving in guide tracks: deep structural rumble + rail scrape + steel sheet groan
      playNoise(brownBuf, t + 0.02, {
        filter: 'lowpass', freq: jit(340, 0.08), freqEnd: jit(175, 0.08), freqDur: travel,
        pts: [[0.06, 0.58], [travel * 0.55, 0.54], [travel * 0.88, 0.38], [travel, 0]]
      }, bus, nodes, sources);
      playNoise(pinkBuf, t + 0.025, {
        filter: 'bandpass', freq: jit(540, 0.09),
        freqPts: [[travel * 0.45, jit(820, 0.09)], [travel, jit(440, 0.09)]],
        q: 2.6, pts: [[0.07, 0.24], [travel * 0.6, 0.22], [travel * 0.95, 0]]
      }, bus, nodes, sources);
      playNoise(crackleBuf, t + 0.03, {
        filter: 'bandpass', freq: jit(980, 0.1), freqEnd: jit(1320, 0.1), freqDur: travel * 0.85, q: 3.4,
        pts: [[0.08, 0.18], [travel * 0.55, 0.16], [travel * 0.9, 0]]
      }, bus, nodes, sources);
      playTone(t + 0.04, {
        type: 'sawtooth', freq: jit(138, 0.09),
        freqPts: [[travel * 0.5, jit(116, 0.08)], [travel * 0.92, jit(128, 0.08)]],
        filter: 'bandpass', filterFreq: jit(390, 0.1), filterQ: 3.8,
        pts: [[0.09, 0.14], [travel * 0.55, 0.15], [travel * 0.92, 0]]
      }, bus, nodes, sources);

      // 3. Heavy mechanical stop / seating impact + secondary bolt catch
      const seat = t + travel * 0.92;
      playTone(seat, { type: 'sine', freq: jit(82, 0.07), freqEnd: 28, freqDur: 0.18, atk: 0.003, dec: 0.24, gain: 0.62 }, bus, nodes, sources);
      playFM(seat, { freq: jit(112, 0.08), ratio: 2.58, index: 260, indexDur: 0.07, atk: 0.003, dec: 0.22, gain: 0.34 }, bus, nodes, sources);
      playTone(seat + r(0.048, 0.068), { type: 'triangle', freq: jit(340, 0.09), freqEnd: jit(210, 0.09), freqDur: 0.045, atk: 0.002, dec: 0.055, gain: 0.16 }, bus, nodes, sources);
      autoCleanup(sources, nodes);
    },

    chest(t, vol) {
      // Heavy wood & gold-banded chest: brass hasp unlatch, stiff hinge lift, wooden stop thud, shifting brass/gold
      const nodes = [], sources = [];
      const bus = makeBus(t, vol, 0.5, nodes);
      const lift = r(0.36, 0.44);

      // 1. Brass hasp release & wooden body knock
      playFM(t, { freq: jit(330, 0.08), ratio: 2.74, index: 480, indexDur: 0.025, atk: 0.002, dec: 0.062, gain: 0.30 }, bus, nodes, sources);
      playTone(t + 0.005, { type: 'sine', freq: jit(142, 0.07), freqEnd: 64, freqDur: 0.045, atk: 0.002, dec: 0.055, gain: 0.28 }, bus, nodes, sources);

      // 2. Stiff iron hinge & heavy lid creaking open
      playTone(t + 0.045, {
        type: 'sawtooth', freq: jit(185, 0.09),
        freqPts: [[lift * 0.45, jit(258, 0.09)], [lift * 0.88, jit(205, 0.09)]],
        filter: 'bandpass', filterFreq: jit(680, 0.1), filterFreqEnd: jit(940, 0.1), filterDur: lift, filterQ: 4.5,
        pts: [[0.06, 0.16], [lift * 0.5, 0.18], [lift * 0.9, 0]]
      }, bus, nodes, sources);
      playNoise(crackleBuf, t + 0.05, {
        filter: 'bandpass', freq: jit(740, 0.1), freqEnd: jit(1120, 0.1), freqDur: lift, q: 3.2,
        pts: [[0.05, 0.18], [lift * 0.65, 0.15], [lift, 0]]
      }, bus, nodes, sources);

      // 3. Lid settles against wooden stop
      const stopT = t + lift;
      playTone(stopT, { type: 'sine', freq: jit(118, 0.07), freqEnd: 52, freqDur: 0.065, atk: 0.003, dec: 0.088, gain: 0.42 }, bus, nodes, sources);
      playNoise(pinkBuf, stopT, { filter: 'bandpass', freq: jit(320, 0.1), q: 1.5, atk: 0.003, dec: 0.075, gain: 0.24 }, bus, nodes, sources);

      // 4. Physical weight of gold/brass shifting inside the wooden box (warm metallic clinks, no cartoon arpeggio)
      const shiftBase = stopT + 0.015;
      const fA = jit(1020, 0.09), fB = jit(1290, 0.09);
      playFM(shiftBase, { freq: fA, ratio: 1.76, index: fA * 0.55, indexEnd: 2, indexDur: 0.028, atk: 0.002, dec: 0.15, gain: 0.15 }, bus, nodes, sources);
      playFM(shiftBase + r(0.055, 0.088), { freq: fB, ratio: 1.84, index: fB * 0.5, indexEnd: 2, indexDur: 0.028, atk: 0.002, dec: 0.19, gain: 0.13 }, bus, nodes, sources);
      autoCleanup(sources, nodes);
    },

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
      playTone(t, { type: 'sawtooth', freq: 60, freqEnd: 24, freqDur: 1.05, filter: 'lowpass', filterFreq: 380, pts: [[0.03, 0.18], [0.35, 0.14], [1.1, 0]] }, bus, nodes, sources);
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
      sole(t + 0.012, vol, pinkBuf, 540, 1.2, 0.31, 0.095, bus, nodes, sources);
      autoCleanup(sources, nodes);
    },

    splash(t, vol) {
      const nodes = [], sources = [];
      const bus = makeBus(t, vol, 0.56, nodes);
      playTone(t, { type: 'sine', freq: jit(155), freqEnd: 52, freqDur: 0.11, atk: 0.004, dec: 0.14, gain: 0.48 }, bus, nodes, sources);
      playTone(t + 0.025, { type: 'sine', freq: jit(215), freqEnd: jit(410), freqDur: 0.15, atk: 0.012, dec: 0.16, gain: 0.18 }, bus, nodes, sources);
      playNoise(whiteBuf, t, { filter: 'bandpass', freq: jit(1850), freqEnd: 430, freqDur: 0.44, q: 0.85, atk: 0.008, dec: 0.48, gain: 0.56 }, bus, nodes, sources);
      // The spray falls back over a much longer interval than the initial slap.
      const fall = r(0.16, 0.25);
      playNoise(crackleBuf, t + 0.02, {
        filter: 'bandpass', freq: jit(1420), q: 1.3,
        freqPts: [[0.08, 620], [fall, jit(2500)], [fall + 0.35, 930]],
        pts: [[0.015, 0.44], [0.11, 0.09], [fall, 0.49], [fall + 0.12, 0.24], [fall + 0.4, 0]]
      }, bus, nodes, sources);
      const bubble = r(340, 620);
      playTone(t + fall, { freq: bubble, freqEnd: bubble * 1.6, freqDur: 0.034, atk: 0.003, dec: 0.061, gain: 0.075 }, bus, nodes, sources);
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

    // a sprung key on the bracelet goes down, and comes up again
    key(t, vol) { const nodes = [], sources = [], bus = makeBus(t, vol, 0.12, nodes); playTone(t, { type: 'sine', freq: jit(210), freqEnd: 90, freqDur: 0.02, atk: 0.001, dec: 0.05, gain: 0.42 }, bus, nodes, sources); playModal(t, [{ f: jit(1480), dec: 0.03, g: 0.20 }, { f: jit(2710), dec: 0.016, g: 0.12 }, { f: jit(620), dec: 0.05, g: 0.14 }], bus, nodes, sources); autoCleanup(sources, nodes); },
    keyup(t, vol) { const nodes = [], sources = [], bus = makeBus(t, vol, 0.10, nodes); playModal(t, [{ f: jit(1980), dec: 0.022, g: 0.15 }, { f: jit(3350), dec: 0.012, g: 0.08 }, { f: jit(880), dec: 0.03, g: 0.08 }], bus, nodes, sources); autoCleanup(sources, nodes); },
    // the console writes a letter
    tick(t, vol) { const nodes = [], sources = [], bus = makeBus(t, vol, 0.04, nodes); playModal(t, [{ f: jit(2350, 0.06), dec: 0.010, g: 0.12 }, { f: jit(1210, 0.06), dec: 0.014, g: 0.07 }], bus, nodes, sources); autoCleanup(sources, nodes); },
    // cloth and a strap, when the arm comes up
    raise(t, vol) { const nodes = [], sources = [], bus = makeBus(t, vol, 0.25, nodes); playTone(t, { type: 'sine', freq: jit(130), freqEnd: 190, freqDur: 0.16, atk: 0.05, dec: 0.16, gain: 0.16 }, bus, nodes, sources); playModal(t+0.11, [{ f: jit(960), dec: 0.05, g: 0.07 }, { f: jit(2140), dec: 0.03, g: 0.04 }], bus, nodes, sources); autoCleanup(sources, nodes); },

    // somebody shakes a heavy door that is bolted on the other side
    locked(t, vol) {
      const nodes = [], sources = [];
      const bus = makeBus(t, vol, 0.7, nodes);
      for (const [d, g] of [[0, 1], [0.13, 0.62], [0.29, 0.85], [0.41, 0.4]]) {
        playTone(t+d, { type: 'sine', freq: jit(92), freqEnd: 46, freqDur: 0.05, atk: 0.002, dec: 0.16, gain: 0.5*g }, bus, nodes, sources);
        playModal(t+d, [
          { f: jit(143), dec: 0.34, g: 0.30*g }, { f: jit(311), dec: 0.22, g: 0.16*g },
          { f: jit(742), dec: 0.12, g: 0.08*g }, { f: jit(1630), dec: 0.05, g: 0.05*g }
        ], bus, nodes, sources);
      }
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
      bp.frequency.setValueAtTime(safeF(jit(420)), t);
      bp.frequency.exponentialRampToValueAtTime(safeF(jit(1380)), t + 0.18);
      bp.frequency.exponentialRampToValueAtTime(safeF(jit(340)), t + 0.44);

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
    },

    // --- distant facility events (far1..far6): low-passed by distance, structural, unhurried ---
    far1(t, vol) {
      // A heavy door slamming floors above
      const nodes = [], sources = [];
      const bus = makeBus(t, vol, 0.8, nodes);
      playTone(t, { type: 'sine', freq: jit(64, 0.09), freqEnd: 23, freqDur: 0.34, atk: 0.008, dec: 0.44, gain: 0.70 }, bus, nodes, sources);
      playNoise(brownBuf, t, { filter: 'lowpass', freq: jit(460, 0.12), freqEnd: 105, freqDur: 0.42, atk: 0.007, dec: 0.48, gain: 0.72 }, bus, nodes, sources);
      playFM(t + 0.006, { freq: jit(112, 0.1), ratio: 2.48, index: 160, indexDur: 0.06, atk: 0.006, dec: 0.24, gain: 0.16 }, bus, nodes, sources);
      // Faint muffled bounce down the concrete shaft
      playNoise(pinkBuf, t + r(0.11, 0.18), { filter: 'lowpass', freq: jit(290, 0.12), atk: 0.022, dec: 0.56, gain: 0.25 }, bus, nodes, sources);
      autoCleanup(sources, nodes);
    },

    far2(t, vol) {
      // Metal cooling: thermal contraction ping/tick in distant steel beams or ducts
      const nodes = [], sources = [];
      const bus = makeBus(t, vol, 0.7, nodes);
      const f = r(390, 680);
      playFM(t, {
        freq: f, freqEnd: f * r(0.985, 0.996), freqDur: 0.36,
        ratio: r(2.68, 2.86), index: f * 0.9, indexEnd: 2, indexDur: 0.038,
        atk: 0.003, dec: r(0.32, 0.52), gain: 0.24
      }, bus, nodes, sources);
      playTone(t, { type: 'sine', freq: f * r(0.42, 0.52), atk: 0.004, dec: r(0.34, 0.48), gain: 0.16 }, bus, nodes, sources);
      playNoise(pinkBuf, t, { filter: 'bandpass', freq: jit(940, 0.12), q: 3.4, atk: 0.003, dec: 0.024, gain: 0.16 }, bus, nodes, sources);
      // Occasional secondary thermal tick on a neighboring bracket
      if (Math.random() < 0.62) {
        const dt = r(0.14, 0.38);
        const f2 = r(460, 820);
        playFM(t + dt, { freq: f2, ratio: 2.74, index: f2 * 0.6, indexDur: 0.022, atk: 0.003, dec: r(0.16, 0.28), gain: 0.13 }, bus, nodes, sources);
      }
      autoCleanup(sources, nodes);
    },

    far3(t, vol) {
      // Pipe knocking: water hammer through thick iron plumbing
      const nodes = [], sources = [];
      const bus = makeBus(t, vol, 0.72, nodes);
      const base = r(155, 225);
      const knocks = Math.random() < 0.55 ? 3 : 2;
      const thumpPts = [];
      let dt = 0;
      for (let i = 0; i < knocks; i++) {
        const g = 1 - i * 0.22;
        const kt = t + dt;
        playFM(kt, {
          freq: jit(base, 0.04), ratio: 2.18,
          index: base * 1.1, indexEnd: 2, indexDur: 0.032,
          atk: 0.003, dec: r(0.14, 0.21), gain: 0.28 * g
        }, bus, nodes, sources);
        thumpPts.push([dt + 0.004, 0.34 * g], [dt + 0.09, 0.10 * g]);
        dt += r(0.22, 0.35);
      }
      thumpPts.push([dt + 0.32, 0]);
      // Hydraulic thumps + pressurized water column shudder in one shared low-band noise node
      playNoise(brownBuf, t, { filter: 'lowpass', freq: jit(260, 0.1), freqEnd: 155, freqDur: dt + 0.3, pts: thumpPts }, bus, nodes, sources);
      autoCleanup(sources, nodes);
    },

    far4(t, vol) {
      // Something heavy dragged slowly across concrete/tile far away
      const nodes = [], sources = [];
      const bus = makeBus(t, vol, 0.74, nodes);
      const dur = r(1.15, 1.65);
      const m1 = dur * r(0.25, 0.34);
      const dip = dur * r(0.46, 0.56);
      const m2 = dur * r(0.72, 0.82);

      playNoise(brownBuf, t, {
        filter: 'lowpass', freq: jit(245, 0.1), freqEnd: jit(155, 0.1), freqDur: dur,
        pts: [[0.09, 0.36], [m1, 0.44], [dip, 0.22], [m2, 0.42], [dur, 0]]
      }, bus, nodes, sources);
      playNoise(pinkBuf, t + 0.02, {
        filter: 'bandpass', freq: jit(430, 0.1),
        freqPts: [[m1, jit(660, 0.1)], [dip, jit(390, 0.1)], [m2, jit(580, 0.1)], [dur, jit(330, 0.1)]],
        q: 2.7, pts: [[0.08, 0.24], [m1, 0.34], [dip, 0.14], [m2, 0.31], [dur, 0]]
      }, bus, nodes, sources);
      playNoise(crackleBuf, t + 0.04, {
        filter: 'bandpass', freq: jit(790, 0.12), q: 3.0,
        pts: [[m1, 0.16], [dip, 0.06], [m2, 0.15], [dur * 0.95, 0]]
      }, bus, nodes, sources);
      // Muffled settle thump when it stops
      playTone(t + dur * 0.94, { type: 'sine', freq: jit(68, 0.09), freqEnd: 34, freqDur: 0.09, atk: 0.005, dec: 0.12, gain: 0.26 }, bus, nodes, sources);
      autoCleanup(sources, nodes);
    },

    far5(t, vol) {
      // Distant voice-like moan: half-corridor draft, half-hollow vocal tract
      const nodes = [], sources = [];
      const bus = makeBus(t, vol, 0.82, nodes);
      const dur = r(1.85, 2.45);
      const f0 = r(96, 146);

      playVoice(t, {
        f0, dur,
        fPts: [[dur * 0.34, f0 * r(1.06, 1.15)], [dur * 0.72, f0 * r(0.84, 0.92)], [dur, f0 * r(0.70, 0.80)]],
        F1: jit(290, 0.09), F1Pts: [[dur * 0.42, jit(385, 0.09)], [dur, jit(225, 0.09)]],
        F2: jit(630, 0.09), F2Pts: [[dur * 0.42, jit(840, 0.09)], [dur, jit(490, 0.09)]],
        Q1: 5.5, Q2: 6.4,
        vibRate: r(2.6, 4.1), vibDepth: r(2.5, 5.0),
        breath: 0.66, sawGain: 0.28, g1: 0.74, g2: 0.30,
        pts: [[dur * 0.26, 0.28], [dur * 0.52, 0.36], [dur * 0.82, 0.18], [dur, 0]]
      }, bus, nodes, sources);
      playNoise(pinkBuf, t + 0.08, {
        filter: 'bandpass', freq: jit(320, 0.1), q: 3.1,
        pts: [[dur * 0.35, 0.14], [dur * 0.68, 0.12], [dur, 0]]
      }, bus, nodes, sources);
      autoCleanup(sources, nodes);
    },

    far6(t, vol) {
      // Lift cable: taut steel wire groaning/strumming in a deep shaft + pulley ticks
      const nodes = [], sources = [];
      const bus = makeBus(t, vol, 0.78, nodes);
      const dur = r(1.25, 1.65);
      const f0 = r(78, 118);
      const drift = Math.random() < 0.5 ? r(1.06, 1.14) : r(0.88, 0.94);

      playFM(t, {
        freq: f0, freqEnd: f0 * drift, freqDur: dur,
        ratio: r(2.38, 2.54), index: f0 * 1.1, indexEnd: 3, indexDur: dur * 0.55,
        pts: [[0.05, 0.26], [dur * 0.35, 0.24], [dur, 0]]
      }, bus, nodes, sources);
      // Stiff wire second harmonic (slightly sharp -> organic beating)
      playTone(t + 0.01, {
        type: 'sine', freq: f0 * 2.018, freqEnd: f0 * 2.018 * drift, freqDur: dur,
        pts: [[0.06, 0.13], [dur * 0.45, 0.10], [dur * 0.9, 0]]
      }, bus, nodes, sources);
      // Faint sheave friction & steel tension ticks
      playNoise(pinkBuf, t + 0.04, {
        filter: 'bandpass', freq: jit(390, 0.1), freqEnd: jit(540, 0.1), freqDur: 0.48, q: 4.8,
        pts: [[0.12, 0.13], [0.48, 0]]
      }, bus, nodes, sources);
      playNoise(crackleBuf, t + r(0.02, 0.09), { filter: 'bandpass', freq: jit(1120, 0.1), q: 3.6, atk: 0.003, dec: 0.04, gain: 0.16 }, bus, nodes, sources);
      autoCleanup(sources, nodes);
    },

    // --- environmental one-shots ---
    drip(t, vol) {
      // Single water drop in a big tiled hall: micro-impact + upward Minnaert bubble + early tile echoes
      const nodes = [], sources = [];
      const bus = makeBus(t, vol, 0.78, nodes);
      const f0 = r(560, 1180);
      const fUp = Math.min(2600, f0 * r(1.38, 1.68));
      const d = r(0.026, 0.044);

      // Subliminal surface impact click
      playNoise(whiteBuf, t, { filter: 'bandpass', freq: jit(1750, 0.12), q: 2.2, atk: 0.002, dec: 0.009, gain: 0.11 }, bus, nodes, sources);
      // Primary bubble chirp
      playTone(t + 0.003, { type: 'sine', freq: f0, freqEnd: fUp, freqDur: d * 1.4, atk: 0.002, dec: d, gain: 0.34 }, bus, nodes, sources);
      // Subtle early reflections off distant wet tile walls
      const e1 = r(0.032, 0.048);
      const e2 = e1 + r(0.044, 0.068);
      const e3 = e2 + r(0.056, 0.088);
      playTone(t + e1, { type: 'sine', freq: f0 * 1.04, freqEnd: fUp * 0.98, freqDur: d * 1.4, atk: 0.004, dec: d * 1.3, gain: 0.13 }, bus, nodes, sources);
      playTone(t + e2, { type: 'sine', freq: f0 * 1.08, freqEnd: fUp * 0.94, freqDur: d * 1.5, atk: 0.006, dec: d * 1.6, gain: 0.07 }, bus, nodes, sources);
      playTone(t + e3, { type: 'sine', freq: f0 * 1.10, freqEnd: fUp * 0.90, freqDur: d * 1.6, atk: 0.008, dec: d * 1.9, gain: 0.035 }, bus, nodes, sources);
      autoCleanup(sources, nodes);
    },

    tube(t, vol) {
      // Fluorescent ceiling tube flickering on (~0.55s): bimetallic starter ticks + stuttering 100 Hz ballast hum
      const nodes = [], sources = [];
      const bus = makeBus(t, vol, 0.45, nodes);
      const humBase = Math.random() < 0.7 ? 100 : 120; // 50Hz or 60Hz mains double
      const k1 = r(0.015, 0.035);
      const k2 = k1 + r(0.095, 0.145);
      const k3 = k2 + r(0.085, 0.135);
      const endT = Math.max(0.50, k3 + r(0.22, 0.28));

      const humPts = [
        [k1, 0.02], [k1 + 0.01, 0.24], [k1 + 0.06, 0.20], [k1 + 0.075, 0.01],
        [k2, 0.01], [k2 + 0.01, 0.28], [k2 + 0.055, 0.18], [k2 + 0.07, 0.02],
        [k3, 0.03], [k3 + 0.012, 0.34], [endT - 0.04, 0.26], [endT, 0]
      ];
      // Warm magnetic ballast hum (low-passed so it buzzes physically without harshness)
      playTone(t, { type: 'sawtooth', freq: jit(humBase, 0.01), filter: 'lowpass', filterFreq: 560, filterQ: 1.2, pts: humPts }, bus, nodes, sources);
      playTone(t, { type: 'sine', freq: jit(humBase * 2, 0.01), pts: humPts.map(([dt, v]) => [dt, v * 0.45]) }, bus, nodes, sources);

      // Starter relay / arc strike snaps at each flicker (single shared crackle node)
      const snapPts = [];
      for (const kt of [k1, k2, k3]) {
        snapPts.push([kt, 0], [kt + 0.003, 0.26], [kt + 0.022, 0]);
      }
      playNoise(crackleBuf, t, { filter: 'bandpass', freq: jit(2250, 0.1), q: 2.2, pts: snapPts }, bus, nodes, sources);
      // Subtle glass/housing ping when the arc finally catches
      playTone(t + k3, { type: 'sine', freq: jit(1420, 0.08), atk: 0.002, dec: 0.045, gain: 0.09 }, bus, nodes, sources);
      autoCleanup(sources, nodes);
    },

    wind(t, vol) {
      // A breath of cold air rising from a deep shaft (~2.0s)
      const nodes = [], sources = [];
      const bus = makeBus(t, vol, 0.72, nodes);
      const dur = r(1.95, 2.20);
      const pk = dur * r(0.38, 0.48);

      // Deep shaft air pressure
      playNoise(brownBuf, t, {
        filter: 'lowpass', freq: jit(155, 0.1),
        freqPts: [[pk, jit(320, 0.1)], [dur, jit(125, 0.1)]],
        pts: [[pk * 0.55, 0.26], [pk, 0.46], [dur * 0.76, 0.24], [dur, 0]]
      }, bus, nodes, sources);
      // Hollow concrete column airflow resonance
      playNoise(pinkBuf, t + 0.04, {
        filter: 'bandpass', freq: jit(215, 0.1),
        freqPts: [[pk, jit(365, 0.1)], [dur * 0.95, jit(185, 0.1)]],
        q: r(3.0, 4.2),
        pts: [[pk * 0.6, 0.18], [pk * 1.05, 0.30], [dur * 0.78, 0.15], [dur * 0.96, 0]]
      }, bus, nodes, sources);
      // Soft upper air rush past the ears
      playNoise(pinkBuf, t + 0.10, {
        filter: 'bandpass', freq: jit(660, 0.1),
        freqPts: [[pk * 1.08, jit(940, 0.1)], [dur * 0.92, jit(510, 0.1)]],
        q: 1.4,
        pts: [[pk * 0.65, 0.09], [pk * 1.1, 0.16], [dur * 0.8, 0.07], [dur * 0.92, 0]]
      }, bus, nodes, sources);
      autoCleanup(sources, nodes);
    },

    // --- surface-specific footsteps (lean, dry-recorded, micro-varied every step) ---
    st_tile(t, vol) {
      // Glazed poolroom tile: compact heel tap, crisp ceramic clack, micro toe-tap
      const nodes = [], sources = [];
      const bus = makeBus(t, vol, 0.36, nodes);
      playTone(t, { type: 'sine', freq: jit(148, 0.1), freqEnd: 62, freqDur: 0.026, atk: 0.002, dec: 0.032, gain: 0.28 }, bus, nodes, sources);
      sole(t, vol, pinkBuf, 1380, 1.8, 0.34, 0.038, bus, nodes, sources);
      playNoise(crackleBuf, t + 0.002, { filter: 'bandpass', freq: jit(2350, 0.12), q: 2.2, atk: 0.002, dec: 0.018, gain: 0.22 }, bus, nodes, sources);
      playTone(t + r(0.022, 0.034), { type: 'sine', freq: jit(1080, 0.1), atk: 0.002, dec: 0.020, gain: 0.08 }, bus, nodes, sources);
      autoCleanup(sources, nodes);
    },

    st_wet(t, vol) {
      // Shallow water on hard floor: damp thud, sideways water slap, droplet fizz, tiny bubble bloop
      const nodes = [], sources = [];
      const bus = makeBus(t, vol, 0.44, nodes);
      playTone(t, { type: 'sine', freq: jit(122, 0.1), freqEnd: 48, freqDur: 0.036, atk: 0.003, dec: 0.044, gain: 0.25 }, bus, nodes, sources);
      sole(t, vol, whiteBuf, 1920, 1.1, 0.38, 0.115, bus, nodes, sources);
      playNoise(crackleBuf, t + 0.006, { filter: 'bandpass', freq: jit(1620, 0.12), freqEnd: 920, freqDur: 0.095, q: 1.4, atk: 0.006, dec: 0.105, gain: 0.28 }, bus, nodes, sources);
      playTone(t + r(0.012, 0.022), { type: 'sine', freq: jit(540, 0.14), freqEnd: jit(880, 0.14), freqDur: 0.032, atk: 0.003, dec: 0.034, gain: 0.08 }, bus, nodes, sources);
      autoCleanup(sources, nodes);
    },

    st_metal(t, vol) {
      // Steel grate / catwalk plating: firm boot strike + hollow damped steel plate ring
      const nodes = [], sources = [];
      const bus = makeBus(t, vol, 0.42, nodes);
      playTone(t, { type: 'sine', freq: jit(124, 0.09), freqEnd: 48, freqDur: 0.04, atk: 0.002, dec: 0.048, gain: 0.34 }, bus, nodes, sources);
      playFM(t + 0.002, {
        freq: jit(345, 0.12), ratio: 2.38,
        index: 360, indexEnd: 2, indexDur: 0.034,
        atk: 0.002, dec: r(0.088, 0.128), gain: 0.24
      }, bus, nodes, sources);
      sole(t, vol, pinkBuf, 1450, 1.6, 0.26, 0.054, bus, nodes, sources);
      autoCleanup(sources, nodes);
    },

    st_carpet(t, vol) {
      // Liminal office/hall carpet: muted sub-thump + soft muffled fabric compression
      const nodes = [], sources = [];
      const bus = makeBus(t, vol, 0.12, nodes);
      playTone(t, { type: 'sine', freq: jit(86, 0.09), freqEnd: 38, freqDur: 0.046, atk: 0.006, dec: 0.056, gain: 0.28 }, bus, nodes, sources);
      playNoise(pinkBuf, t, { filter: 'lowpass', freq: jit(460, 0.12), freqEnd: 210, freqDur: 0.06, atk: 0.008, dec: 0.068, gain: 0.30 }, bus, nodes, sources);
      sole(t, vol, pinkBuf, 760, 1.1, 0.17, 0.09, bus, nodes, sources);
      autoCleanup(sources, nodes);
    },

    st_stone(t, vol) {
      // Raw concrete / stone: solid weight + dry mineral grit under the sole
      const nodes = [], sources = [];
      const bus = makeBus(t, vol, 0.32, nodes);
      playTone(t, { type: 'sine', freq: jit(112, 0.1), freqEnd: 44, freqDur: 0.042, atk: 0.002, dec: 0.048, gain: 0.36 }, bus, nodes, sources);
      sole(t, vol, pinkBuf, 760, 1.1, 0.34, 0.067, bus, nodes, sources);
      playNoise(crackleBuf, t + 0.004, { filter: 'bandpass', freq: jit(1720, 0.12), q: 1.5, atk: 0.004, dec: 0.050, gain: 0.24 }, bus, nodes, sources);
      autoCleanup(sources, nodes);
    },

    st_wood(t, vol) {
      // Wooden floorboards: warm hollow plank knock + dry contact + occasional faint creak
      const nodes = [], sources = [];
      const bus = makeBus(t, vol, 0.28, nodes);
      playTone(t, { type: 'sine', freq: jit(146, 0.09), freqEnd: 76, freqDur: 0.042, atk: 0.002, dec: 0.056, gain: 0.36 }, bus, nodes, sources);
      playTone(t + 0.002, { type: 'sine', freq: jit(295, 0.1), atk: 0.002, dec: 0.040, gain: 0.20 }, bus, nodes, sources);
      sole(t, vol, pinkBuf, 680, 1.4, 0.26, 0.06, bus, nodes, sources);
      if (Math.random() < 0.35) {
        playNoise(pinkBuf, t + r(0.018, 0.036), { filter: 'bandpass', freq: jit(520, 0.12), freqEnd: jit(680, 0.12), freqDur: 0.058, q: 5.0, atk: 0.008, dec: 0.058, gain: 0.09 }, bus, nodes, sources);
      }
      autoCleanup(sources, nodes);
    },

    st_grass(t, vol) {
      // Soft earth + swishing grass blades (gentler onset, leafy brush tail)
      const nodes = [], sources = [];
      const bus = makeBus(t, vol, 0.18, nodes);
      playTone(t, { type: 'sine', freq: jit(78, 0.1), freqEnd: 36, freqDur: 0.044, atk: 0.007, dec: 0.052, gain: 0.24 }, bus, nodes, sources);
      sole(t, vol, whiteBuf, 1820, 1.1, 0.23, 0.11, bus, nodes, sources);
      playNoise(crackleBuf, t + 0.006, { filter: 'bandpass', freq: jit(2180, 0.12), q: 1.4, atk: 0.008, dec: 0.082, gain: 0.20 }, bus, nodes, sources);
      autoCleanup(sources, nodes);
    }
  };

  return {
    play(name, volume = 1, from = null) {
      const fn = sounds[name];
      if (!fn || !ctx) return;
      const v = clamp(Number.isFinite(volume) ? volume : 1, 0, 1);
      if (v <= 0.0005) return;
      const now = Math.max(0, ctx.currentTime || 0);
      at = from;
      try { fn(now, v); } finally { at = null; }
    }
  };
}
