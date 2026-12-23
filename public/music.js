const LN1000 = 6.907755278982137;
const TWO_PI = Math.PI * 2;
const SPEED_OF_SOUND = 343.0;

function clamp(v, lo, hi) {
  const n = Number(v);
  if (!Number.isFinite(n)) return lo;
  return n < lo ? lo : n > hi ? hi : n;
}

function clamp01(v) {
  return clamp(v, 0, 1);
}

function makeRng(seed) {
  let s = (seed >>> 0) || 0x9e3779b9;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

function nowOf(ctx) {
  const t = ctx && Number.isFinite(ctx.currentTime) ? ctx.currentTime : 0;
  return t > 0 ? t : 0;
}

function makeTrack(param, initVal, now) {
  const t = now > 0 ? now : 0;
  try {
    param.value = initVal;
    param.setValueAtTime(initVal, t);
  } catch {
    // Ignore if context is closed.
  }
  return { param, v0: initVal, v1: initVal, t0: t, t1: t };
}

function evalTrack(tr, now) {
  if (now <= tr.t0 || tr.t1 <= tr.t0) return tr.v0;
  if (now >= tr.t1) return tr.v1;
  const u = (now - tr.t0) / (tr.t1 - tr.t0);
  return tr.v0 + (tr.v1 - tr.v0) * u;
}

function rampTrack(tr, target, now, dur) {
  if (!Number.isFinite(target)) return;
  if (Math.abs(target - tr.v1) < 1e-4) return;
  const t = now > 0 ? now : 0;
  const cur = evalTrack(tr, t);
  const d = dur > 0 ? dur : 0;
  tr.v0 = cur;
  tr.v1 = target;
  tr.t0 = t;
  tr.t1 = t + d;
  const p = tr.param;
  try {
    if (t > tr.t0 && typeof p.cancelAndHoldAtTime === 'function') {
      p.cancelAndHoldAtTime(t);
    } else {
      p.cancelScheduledValues(t);
      p.setValueAtTime(cur, t);
    }
    if (d <= 0.002) {
      p.setValueAtTime(target, t);
    } else {
      p.linearRampToValueAtTime(target, t + d);
    }
  } catch {
    // Ignore if context is closed.
  }
}

function makePanner(ctx, panValue) {
  if (typeof ctx.createStereoPanner === 'function') {
    const p = ctx.createStereoPanner();
    p.pan.value = clamp(panValue, -1, 1);
    return p;
  }
  const g = ctx.createGain();
  g.gain.value = 1;
  return g;
}

function safeStop(node, time) {
  if (!node) return;
  try {
    if (typeof time === 'number' && Number.isFinite(time)) {
      node.stop(time);
    } else {
      node.stop();
    }
  } catch {
    // Already stopped or not started.
  }
}

function safeDisconnect(node, target) {
  if (!node) return;
  try {
    if (target !== undefined) {
      node.disconnect(target);
    } else {
      node.disconnect();
    }
  } catch {
    // Already disconnected.
  }
}

function makeSoftCeilingCurve(threshold, ceiling, size) {
  const n = size | 1;
  const curve = new Float32Array(n);
  const headroom = Math.max(1e-4, ceiling - threshold);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    const ax = Math.abs(x);
    let y;
    if (ax <= threshold) {
      y = ax;
    } else {
      y = threshold + headroom * Math.tanh((ax - threshold) / headroom);
    }
    curve[i] = x < 0 ? -y : y;
  }
  return curve;
}

const ROOMS = {
  room: {
    duration: 1.75,
    rt60Low: 1.85,
    rt60Mid: 1.6,
    rt60Hi: 0.72,
    rt60Air: 0.28,
    dims: [5.6, 4.3, 3.1],
    src: [1.7, 1.5, 1.4],
    lis: [3.8, 2.8, 1.5],
    refl: [0.9, 0.9, 0.89, 0.89, 0.96, 0.86],
    ismOrder: 3,
    mixTime: 0.016,
    erGain: 0.56,
    tailGain: 0.65,
    lowCorr: 0.55,
    modeGain: 0.045,
    modes: [
      { f: 61.2, a: 0.3, t: 1.55 },
      { f: 79.8, a: 0.26, t: 1.4 },
      { f: 110.6, a: 0.22, t: 1.15 },
      { f: 158.0, a: 0.16, t: 0.85 }
    ],
    targetRms: 0.72,
    isPipe: false
  },
  hall: {
    duration: 3.85,
    rt60Low: 4.1,
    rt60Mid: 3.5,
    rt60Hi: 1.55,
    rt60Air: 0.52,
    dims: [18.4, 12.2, 6.7],
    src: [5.2, 4.1, 1.8],
    lis: [12.6, 8.3, 1.65],
    refl: [0.93, 0.93, 0.92, 0.92, 0.97, 0.88],
    ismOrder: 3,
    mixTime: 0.042,
    erGain: 0.5,
    tailGain: 0.75,
    lowCorr: 0.5,
    modeGain: 0.032,
    modes: [
      { f: 46.5, a: 0.22, t: 3.4 },
      { f: 70.2, a: 0.18, t: 2.9 },
      { f: 102.4, a: 0.14, t: 2.3 }
    ],
    targetRms: 0.76,
    isPipe: false
  },
  huge: {
    duration: 7.35,
    rt60Low: 7.9,
    rt60Mid: 7.0,
    rt60Hi: 2.8,
    rt60Air: 0.85,
    dims: [46.0, 33.5, 19.2],
    src: [14.0, 11.0, 3.2],
    lis: [31.5, 22.8, 2.0],
    refl: [0.94, 0.94, 0.93, 0.93, 0.96, 0.9],
    ismOrder: 2,
    mixTime: 0.095,
    erGain: 0.42,
    tailGain: 0.82,
    lowCorr: 0.45,
    modeGain: 0.025,
    modes: [
      { f: 38.0, a: 0.2, t: 6.5 },
      { f: 53.5, a: 0.16, t: 5.8 },
      { f: 76.0, a: 0.12, t: 4.5 }
    ],
    targetRms: 0.8,
    isPipe: false
  },
  pipe: {
    duration: 0.95,
    rt60Low: 0.78,
    rt60Mid: 0.68,
    rt60Hi: 0.34,
    rt60Air: 0.12,
    dims: [1.75, 1.75, 22.0],
    src: [0.75, 0.82, 4.0],
    lis: [0.98, 0.9, 9.5],
    refl: [0.89, 0.89, 0.89, 0.89, 0.92, 0.92],
    ismOrder: 2,
    mixTime: 0.012,
    erGain: 0.66,
    tailGain: 0.42,
    lowCorr: 0.35,
    modeGain: 0.24,
    modes: [
      { f: 118.0, a: 0.45, t: 0.62 },
      { f: 241.0, a: 0.55, t: 0.58 },
      { f: 382.0, a: 0.5, t: 0.5 },
      { f: 548.0, a: 0.42, t: 0.42 },
      { f: 768.0, a: 0.34, t: 0.33 },
      { f: 1085.0, a: 0.26, t: 0.25 },
      { f: 1470.0, a: 0.18, t: 0.18 }
    ],
    targetRms: 0.66,
    isPipe: true
  }
};

function depositFilteredTap(buf, len, delaySamples, amp, pole, kLen) {
  if (delaySamples < 0 || delaySamples >= len - 2) return;
  const i0 = Math.floor(delaySamples);
  const frac = delaySamples - i0;
  const invFrac = 1 - frac;
  let tap = amp * (1 - pole);
  const limit = Math.min(kLen, len - 1 - i0);
  for (let k = 0; k < limit; k++) {
    const idx = i0 + k;
    buf[idx] += tap * invFrac;
    buf[idx + 1] += tap * frac;
    tap *= pole;
  }
}

function buildImpulseResponse(ctx, cfg, seed) {
  const sr = ctx.sampleRate;
  const len = Math.max(256, Math.floor(cfg.duration * sr));
  const buffer = ctx.createBuffer(2, len, sr);
  const outL = buffer.getChannelData(0);
  const outR = buffer.getChannelData(1);
  const rng = makeRng(seed);

  // 1. Image-source early reflections computed from room dimensions.
  const [Lx, Ly, Lz] = cfg.dims;
  const [sx, sy, sz] = cfg.src;
  const [lx, ly, lz] = cfg.lis;
  const [rXn, rXp, rYn, rYp, rZn, rZp] = cfg.refl;
  const earDx = 0.11;
  const dx0 = lx - sx;
  const dy0 = ly - sy;
  const dz0 = lz - sz;
  const d0 = Math.max(0.5, Math.sqrt(dx0 * dx0 + dy0 * dy0 + dz0 * dz0));
  const ordMax = cfg.ismOrder;

  for (let nx = -ordMax; nx <= ordMax; nx++) {
    const ix = (nx & 1) ? ((nx + 1) * Lx - sx) : (nx * Lx + sx);
    const cxp = nx > 0 ? Math.ceil(nx / 2) : Math.floor(-nx / 2);
    const cxn = nx < 0 ? Math.ceil(-nx / 2) : Math.floor(nx / 2);
    const attX = Math.pow(rXp, cxp) * Math.pow(rXn, cxn);

    for (let ny = -ordMax; ny <= ordMax; ny++) {
      const iy = (ny & 1) ? ((ny + 1) * Ly - sy) : (ny * Ly + sy);
      const cyp = ny > 0 ? Math.ceil(ny / 2) : Math.floor(-ny / 2);
      const cyn = ny < 0 ? Math.ceil(-ny / 2) : Math.floor(ny / 2);
      const attXY = attX * Math.pow(rYp, cyp) * Math.pow(rYn, cyn);

      for (let nz = -ordMax; nz <= ordMax; nz++) {
        if (nx === 0 && ny === 0 && nz === 0) continue;
        const order = Math.abs(nx) + Math.abs(ny) + Math.abs(nz);
        if (order > ordMax + 1) continue;

        const iz = (nz & 1) ? ((nz + 1) * Lz - sz) : (nz * Lz + sz);
        const czp = nz > 0 ? Math.ceil(nz / 2) : Math.floor(-nz / 2);
        const czn = nz < 0 ? Math.ceil(-nz / 2) : Math.floor(nz / 2);
        const att = attXY * Math.pow(rZp, czp) * Math.pow(rZn, czn);

        const dLx = ix - (lx - earDx);
        const dRx = ix - (lx + earDx);
        const dY = iy - ly;
        const dZ = iz - lz;
        const yz2 = dY * dY + dZ * dZ;
        const dL = Math.sqrt(dLx * dLx + yz2);
        const dR = Math.sqrt(dRx * dRx + yz2);

        const tL = Math.max(0.001, (dL - d0) / SPEED_OF_SOUND) + 0.002;
        const tR = Math.max(0.001, (dR - d0) / SPEED_OF_SOUND) + 0.002;
        const sign = rng() < 0.5 ? -1 : 1;
        const jitter = 0.85 + rng() * 0.3;
        const ampL = sign * cfg.erGain * att * jitter * (d0 / Math.max(1.0, dL));
        const ampR = sign * cfg.erGain * att * jitter * (d0 / Math.max(1.0, dR));

        const fc = Math.min(sr * 0.4, 4100 / (1 + 0.5 * order));
        const pole = Math.exp((-TWO_PI * fc) / sr);
        depositFilteredTap(outL, len, tL * sr, ampL, pole, 24);
        depositFilteredTap(outR, len, tR * sr, ampR, pole, 24);
      }
    }
  }

  // 2. Pipe flutter echo train (short metallic-hollow rapid cross-bounces).
  if (cfg.isPipe) {
    let tTap = 0.0085;
    let flip = 1;
    const maxFlutter = cfg.duration * 0.68;
    while (tTap < maxFlutter) {
      const env = Math.exp((-LN1000 * tTap) / 0.56);
      const lrShift = (0.00045 + rng() * 0.00035) * flip;
      const amp = cfg.erGain * 0.85 * env * (0.8 + rng() * 0.4) * flip;
      const fc = Math.min(sr * 0.38, 2300 / (1 + tTap * 5.2));
      const pole = Math.exp((-TWO_PI * fc) / sr);
      depositFilteredTap(outL, len, Math.max(0.002, tTap + lrShift) * sr, amp, pole, 26);
      depositFilteredTap(outR, len, Math.max(0.002, tTap - lrShift) * sr, amp * 0.94, pole, 26);
      tTap += 0.0096 + rng() * 0.0017;
      flip = -flip;
    }
  }

  // 3. Diffuse 4-band frequency-dependent stereo tail + room/pipe modal resonances.
  const a1 = 1 - Math.exp((-TWO_PI * Math.min(240, sr * 0.35)) / sr);
  const a2 = 1 - Math.exp((-TWO_PI * Math.min(1150, sr * 0.35)) / sr);
  const a3 = 1 - Math.exp((-TWO_PI * Math.min(2800, sr * 0.38)) / sr);
  const a4 = 1 - Math.exp((-TWO_PI * Math.min(5200, sr * 0.42)) / sr);

  const mulLow = Math.exp(-LN1000 / (cfg.rt60Low * sr));
  const mulMid = Math.exp(-LN1000 / (cfg.rt60Mid * sr));
  const mulHi = Math.exp(-LN1000 / (cfg.rt60Hi * sr));
  const mulAir = Math.exp(-LN1000 / (cfg.rt60Air * sr));
  const mixMul = Math.exp(-1 / (cfg.mixTime * sr));

  let envLow = 1.0;
  let envMid = 1.0;
  let envHi = 1.0;
  let envAir = 1.0;
  let mixEnv = 1.0;

  let lp1L = 0;
  let lp1uL = 0;
  let lp2L = 0;
  let lp3L = 0;
  let lp4L = 0;

  let lp1R = 0;
  let lp1uR = 0;
  let lp2R = 0;
  let lp3R = 0;
  let lp4R = 0;

  const numModes = cfg.modes.length;
  const mCr = new Float32Array(numModes);
  const mSr = new Float32Array(numModes);
  const mLx = new Float32Array(numModes);
  const mLy = new Float32Array(numModes);
  const mRx = new Float32Array(numModes);
  const mRy = new Float32Array(numModes);
  const mAmp = new Float32Array(numModes);

  for (let m = 0; m < numModes; m++) {
    const md = cfg.modes[m];
    const freq = Math.min(md.f * (0.985 + rng() * 0.03), sr * 0.35);
    const w = (TWO_PI * freq) / sr;
    const rad = Math.exp(-LN1000 / (md.t * sr));
    mCr[m] = rad * Math.cos(w);
    mSr[m] = rad * Math.sin(w);
    const phL = rng() * TWO_PI;
    const phR = rng() * TWO_PI;
    mLx[m] = Math.cos(phL);
    mLy[m] = Math.sin(phL);
    mRx[m] = Math.cos(phR);
    mRy[m] = Math.sin(phR);
    mAmp[m] = md.a * cfg.modeGain;
  }

  const lowCorr = cfg.lowCorr;
  const lowIndep = 1 - lowCorr;
  const tailScale = cfg.tailGain;
  const lowBandW = cfg.isPipe ? 0.65 : 1.15;
  const midBandW = cfg.isPipe ? 1.25 : 1.0;
  const hiBandW = cfg.isPipe ? 0.55 : 0.62;
  const airBandW = cfg.isPipe ? 0.14 : 0.22;

  for (let n = 0; n < len; n++) {
    const buildUp = 1 - mixEnv;
    mixEnv *= mixMul;

    const mNoise = rng() + rng() - 1;
    const lNoise = rng() + rng() - 1;
    const rNoise = rng() + rng() - 1;

    const inLowL = lowCorr * mNoise + lowIndep * lNoise;
    const inLowR = lowCorr * mNoise + lowIndep * rNoise;

    lp1L += a1 * (inLowL - lp1L);
    lp1uL += a1 * (lNoise - lp1uL);
    lp2L += a2 * (lNoise - lp2L);
    lp3L += a3 * (lNoise - lp3L);
    lp4L += a4 * (lNoise - lp4L);

    lp1R += a1 * (inLowR - lp1R);
    lp1uR += a1 * (rNoise - lp1uR);
    lp2R += a2 * (rNoise - lp2R);
    lp3R += a3 * (rNoise - lp3R);
    lp4R += a4 * (rNoise - lp4R);

    const tL =
      lp1L * envLow * lowBandW +
      (lp2L - lp1uL) * envMid * midBandW +
      (lp3L - lp2L) * envHi * hiBandW +
      (lp4L - lp3L) * envAir * airBandW;

    const tR =
      lp1R * envLow * lowBandW +
      (lp2R - lp1uR) * envMid * midBandW +
      (lp3R - lp2R) * envHi * hiBandW +
      (lp4R - lp3R) * envAir * airBandW;

    let modL = 0;
    let modR = 0;
    for (let m = 0; m < numModes; m++) {
      const cr = mCr[m];
      const si = mSr[m];
      const lx = mLx[m];
      const ly = mLy[m];
      const nlx = cr * lx - si * ly;
      const nly = si * lx + cr * ly;
      mLx[m] = nlx;
      mLy[m] = nly;
      modL += nlx * mAmp[m];

      const rx = mRx[m];
      const ry = mRy[m];
      const nrx = cr * rx - si * ry;
      const nry = si * rx + cr * ry;
      mRx[m] = nrx;
      mRy[m] = nry;
      modR += nrx * mAmp[m];
    }

    outL[n] += (tL * tailScale + modL) * buildUp;
    outR[n] += (tR * tailScale + modR) * buildUp;

    envLow *= mulLow;
    envMid *= mulMid;
    envHi *= mulHi;
    envAir *= mulAir;
  }

  // 4. DC-blocking HPF (~28 Hz), edge fades, RMS calibration, and peak protection.
  const dcR = 1 - (TWO_PI * 28) / sr;
  let pxL = 0;
  let pyL = 0;
  let pxR = 0;
  let pyR = 0;
  const fadeInLen = Math.max(16, Math.floor(0.0015 * sr));
  const fadeOutLen = Math.max(64, Math.floor(len * 0.08));
  const fadeOutStart = len - fadeOutLen;
  let sumSq = 0;

  for (let n = 0; n < len; n++) {
    const xL = outL[n];
    const xR = outR[n];
    let yL = xL - pxL + dcR * pyL;
    let yR = xR - pxR + dcR * pyR;
    pxL = xL;
    pyL = yL;
    pxR = xR;
    pyR = yR;

    if (n < fadeInLen) {
      const w = n / fadeInLen;
      yL *= w;
      yR *= w;
    } else if (n >= fadeOutStart) {
      const u = (n - fadeOutStart) / fadeOutLen;
      const w = 0.5 * (1 + Math.cos(Math.PI * u));
      yL *= w;
      yR *= w;
    }

    outL[n] = yL;
    outR[n] = yR;
    sumSq += yL * yL + yR * yR;
  }

  const rms = Math.sqrt(0.5 * sumSq);
  const scale = cfg.targetRms / Math.max(rms, 1e-6);
  const peakKnee = 0.36;
  const peakRange = 0.1;

  for (let n = 0; n < len; n++) {
    let l = outL[n] * scale;
    let r = outR[n] * scale;
    const al = Math.abs(l);
    if (al > peakKnee) {
      l = (l < 0 ? -1 : 1) * (peakKnee + peakRange * Math.tanh((al - peakKnee) / peakRange));
    }
    const ar = Math.abs(r);
    if (ar > peakKnee) {
      r = (r < 0 ? -1 : 1) * (peakKnee + peakRange * Math.tanh((ar - peakKnee) / peakRange));
    }
    outL[n] = l;
    outR[n] = r;
  }

  return buffer;
}

export function makeSpace(ctx) {
  const isOffline = typeof ctx.startRendering === 'function';
  const input = ctx.createGain();
  const output = ctx.createGain();
  const dryGain = ctx.createGain();
  const wetGain = ctx.createGain();

  input.connect(dryGain);
  dryGain.connect(output);
  wetGain.connect(output);

  const now0 = nowOf(ctx);
  let activeKind = 'hall';
  let currentWet = 0.45;

  const dryTrack = makeTrack(dryGain.gain, Math.cos(currentWet * Math.PI * 0.5), now0);
  const wetTrack = makeTrack(wetGain.gain, Math.sin(currentWet * Math.PI * 0.5), now0);

  const baseSeed = ((Math.random() * 0x7fffffff) | 0) ^ 0x4f1bbcdc;
  const kinds = ['room', 'hall', 'huge', 'pipe'];
  const slots = {};

  for (let i = 0; i < kinds.length; i++) {
    const k = kinds[i];
    const conv = ctx.createConvolver();
    conv.normalize = false;
    conv.buffer = buildImpulseResponse(ctx, ROOMS[k], baseSeed + i * 7919);
    const gain = ctx.createGain();
    conv.connect(gain);

    const isInitial = k === activeKind;
    const track = makeTrack(gain.gain, isInitial ? 1 : 0, now0);
    const slot = {
      kind: k,
      conv,
      gain,
      track,
      connected: false,
      disconnectAfter: 0,
      disconnectTimer: null
    };

    if (isInitial || isOffline) {
      input.connect(conv);
      gain.connect(wetGain);
      slot.connected = true;
    }
    slots[k] = slot;
  }

  function scheduleIdleDisconnect(slot) {
    if (isOffline) return;
    if (slot.disconnectTimer !== null) {
      clearTimeout(slot.disconnectTimer);
      slot.disconnectTimer = null;
    }
    const check = () => {
      slot.disconnectTimer = null;
      if (!slot.connected || slot.track.v1 > 1e-4) return;
      if (ctx.state === 'closed') return;
      const curT = nowOf(ctx);
      if (ctx.state === 'suspended' || curT < slot.disconnectAfter) {
        const waitMs = Math.max(150, Math.ceil((slot.disconnectAfter - curT) * 1000) + 60);
        slot.disconnectTimer = setTimeout(check, Math.min(waitMs, 1000));
        return;
      }
      safeDisconnect(input, slot.conv);
      safeDisconnect(slot.gain, wetGain);
      slot.connected = false;
    };
    slot.disconnectTimer = setTimeout(check, 720);
  }

  function set(room) {
    if (room === null || room === undefined) return;
    const spec = typeof room === 'string' ? { kind: room } : room;
    const nextKind =
      typeof spec.kind === 'string' && Object.prototype.hasOwnProperty.call(slots, spec.kind)
        ? spec.kind
        : activeKind;
    const nextWet =
      spec.wet !== undefined ? clamp01(spec.wet) : currentWet;

    const kindChanged = nextKind !== activeKind;
    const wetChanged = Math.abs(nextWet - currentWet) >= 0.002;
    if (!kindChanged && !wetChanged) return;

    const t = nowOf(ctx);
    const fadeDur = 0.6;

    if (wetChanged) {
      currentWet = nextWet;
      const dryTarget = Math.cos(currentWet * Math.PI * 0.5);
      const wetTarget = Math.sin(currentWet * Math.PI * 0.5);
      rampTrack(dryTrack, dryTarget, t, fadeDur);
      rampTrack(wetTrack, wetTarget, t, fadeDur);
    }

    if (kindChanged) {
      activeKind = nextKind;
      for (let i = 0; i < kinds.length; i++) {
        const k = kinds[i];
        const slot = slots[k];
        if (k === activeKind) {
          if (slot.disconnectTimer !== null) {
            clearTimeout(slot.disconnectTimer);
            slot.disconnectTimer = null;
          }
          if (!slot.connected) {
            slot.track = makeTrack(slot.gain.gain, 0, t);
            input.connect(slot.conv);
            slot.gain.connect(wetGain);
            slot.connected = true;
          }
          rampTrack(slot.track, 1, t, fadeDur);
        } else if (slot.connected) {
          rampTrack(slot.track, 0, t, fadeDur);
          slot.disconnectAfter = t + fadeDur + 0.08;
          scheduleIdleDisconnect(slot);
        }
      }
    }
  }

  return { input, output, set };
}

function buildNoiseBuffer(ctx, seconds, mode, seed) {
  const sr = ctx.sampleRate;
  const len = Math.max(1024, Math.floor(seconds * sr));
  const fadeLen = Math.min(Math.floor(0.28 * sr), Math.floor(len * 0.2));
  const warmup = 1024;
  const total = warmup + len + fadeLen;
  const buffer = ctx.createBuffer(2, len, sr);
  const rng = makeRng(seed);

  const dcR = 1 - (TWO_PI * 26) / sr;
  const lpA = 1 - Math.exp((-TWO_PI * Math.min(mode === 'brown' ? 520 : 3200, sr * 0.4)) / sr);

  for (let ch = 0; ch < 2; ch++) {
    const out = buffer.getChannelData(ch);
    const tail = new Float32Array(fadeLen);
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    let b3 = 0;
    let b4 = 0;
    let b5 = 0;
    let b6 = 0;
    let brown = 0;
    let px = 0;
    let py = 0;
    let lp = 0;
    let peak = 1e-6;

    for (let i = 0; i < total; i++) {
      const white = rng() * 2 - 1;
      let sample;
      if (mode === 'brown') {
        brown = (brown + 0.028 * white) / 1.028;
        sample = brown * 3.4;
      } else {
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.96900 * b2 + white * 0.1538520;
        b3 = 0.86650 * b3 + white * 0.3104856;
        b4 = 0.55000 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.0168980;
        sample = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
        b6 = white * 0.115926;
      }

      const hp = sample - px + dcR * py;
      px = sample;
      py = hp;
      lp += lpA * (hp - lp);

      if (i >= warmup) {
        const idx = i - warmup;
        if (idx < len) {
          out[idx] = lp;
        } else {
          tail[idx - len] = lp;
        }
      }
    }

    for (let i = 0; i < fadeLen; i++) {
      const u = i / fadeLen;
      const wIn = Math.sin(u * Math.PI * 0.5);
      const wOut = Math.cos(u * Math.PI * 0.5);
      out[i] = out[i] * wIn + tail[i] * wOut;
    }

    for (let i = 0; i < len; i++) {
      const a = Math.abs(out[i]);
      if (a > peak) peak = a;
    }

    const norm = 0.55 / peak;
    for (let i = 0; i < len; i++) {
      out[i] *= norm;
    }
  }

  return buffer;
}

function buildWaves(ctx) {
  const warmImag = new Float32Array([0, 1.0, 0.34, 0.15, 0.07, 0.03, 0.012, 0.005]);
  const warmReal = new Float32Array(warmImag.length);
  const hollowImag = new Float32Array([0, 1.0, 0.07, 0.28, 0.04, 0.11, 0.02, 0.04, 0.008]);
  const hollowReal = new Float32Array(hollowImag.length);
  const bowImag = new Float32Array([0, 1.0, 0.46, 0.28, 0.17, 0.1, 0.055, 0.028]);
  const bowReal = new Float32Array(bowImag.length);

  return {
    warm: ctx.createPeriodicWave(warmReal, warmImag),
    hollow: ctx.createPeriodicWave(hollowReal, hollowImag),
    bow: ctx.createPeriodicWave(bowReal, bowImag)
  };
}

function scheduleTwoStageEnvelope(param, t0, atk, hold, rel, peak) {
  const a = Math.max(0.01, atk);
  const h = Math.max(0, hold);
  const r = Math.max(0.02, rel);
  const tAtkMid = t0 + a * 0.42;
  const tPeak = t0 + a;
  const tHoldEnd = tPeak + h;
  const tRelMid = tHoldEnd + r * 0.42;
  const tEnd = tHoldEnd + r;

  param.setValueAtTime(0, t0);
  param.linearRampToValueAtTime(peak * 0.24, tAtkMid);
  param.linearRampToValueAtTime(peak, tPeak);
  if (h > 0.001) {
    param.linearRampToValueAtTime(peak * 0.92, tHoldEnd);
  }
  param.linearRampToValueAtTime(peak * 0.24, tRelMid);
  param.linearRampToValueAtTime(0, tEnd);
  return tEnd;
}

export function makeMusic(ctx, out) {
  const dest = out || ctx.destination;
  const isOffline = typeof ctx.startRendering === 'function';
  const sr = ctx.sampleRate;
  const maxFreq = Math.min(2050, sr * 0.4);
  const rng = makeRng(((Math.random() * 0x7fffffff) | 0) ^ 0x2c1b3c6d);

  // Build reusable audio buffers and wavetables once.
  const pinkBuf = buildNoiseBuffer(ctx, 7.1, 'pink', 0x51a7f31b ^ ((Math.random() * 0xffff) | 0));
  const brownBuf = buildNoiseBuffer(ctx, 6.3, 'brown', 0x3b8c9d45 ^ ((Math.random() * 0xffff) | 0));
  const waves = buildWaves(ctx);

  // Master bus: smooth ceiling LP (< 2 kHz tonal), transparent C1 soft limiter (< -6 dBFS), master gain.
  const masterLP = ctx.createBiquadFilter();
  masterLP.type = 'lowpass';
  masterLP.frequency.value = maxFreq;
  masterLP.Q.value = 0.55;

  const softClip = ctx.createWaveShaper();
  softClip.curve = makeSoftCeilingCurve(0.32, 0.48, 2049);
  softClip.oversample = 'none';

  const masterGain = ctx.createGain();
  masterLP.connect(softClip);
  softClip.connect(masterGain);
  masterGain.connect(dest);

  const tInit = nowOf(ctx);
  const masterTrack = makeTrack(masterGain.gain, 0, tInit);
  rampTrack(masterTrack, 1, tInit, 1.1);

  // Continuous Layer 1: detuned low sub tones + dark/boss dread pressure.
  const subLP = ctx.createBiquadFilter();
  subLP.type = 'lowpass';
  subLP.Q.value = 0.7;
  subLP.connect(masterLP);

  const subA = ctx.createOscillator();
  subA.type = 'sine';
  const subAGain = ctx.createGain();
  subA.connect(subAGain);
  subAGain.connect(subLP);

  const subB = ctx.createOscillator();
  subB.setPeriodicWave(waves.hollow);
  const subBGain = ctx.createGain();
  subB.connect(subBGain);
  subBGain.connect(subLP);

  const dreadOsc = ctx.createOscillator();
  dreadOsc.type = 'sine';
  const dreadGain = ctx.createGain();
  dreadOsc.connect(dreadGain);
  dreadGain.connect(masterLP);

  const breathLfo = ctx.createOscillator();
  breathLfo.type = 'sine';
  breathLfo.frequency.value = 0.043 + rng() * 0.014;
  const breathDepth = ctx.createGain();
  breathDepth.gain.value = 18;
  breathLfo.connect(breathDepth);
  breathDepth.connect(subLP.frequency);

  // Continuous Layer 2: subtle architectural air & deep subterranean rumble.
  const brownSrc = ctx.createBufferSource();
  brownSrc.buffer = brownBuf;
  brownSrc.loop = true;
  const rumbleLP = ctx.createBiquadFilter();
  rumbleLP.type = 'lowpass';
  rumbleLP.Q.value = 0.8;
  const rumbleGain = ctx.createGain();
  brownSrc.connect(rumbleLP);
  rumbleLP.connect(rumbleGain);
  rumbleGain.connect(masterLP);

  const pinkSrc = ctx.createBufferSource();
  pinkSrc.buffer = pinkBuf;
  pinkSrc.loop = true;
  const airBP = ctx.createBiquadFilter();
  airBP.type = 'bandpass';
  airBP.Q.value = 3.2;
  const airGain = ctx.createGain();
  pinkSrc.connect(airBP);
  airBP.connect(airGain);
  airGain.connect(masterLP);

  const persistentNodes = [
    masterLP, softClip, masterGain,
    subLP, subA, subAGain, subB, subBGain, dreadOsc, dreadGain, breathLfo, breathDepth,
    brownSrc, rumbleLP, rumbleGain, pinkSrc, airBP, airGain
  ];
  const persistentSources = [subA, subB, dreadOsc, breathLfo, brownSrc, pinkSrc];

  const subAFreqTr = makeTrack(subA.frequency, 55.0, tInit);
  const subBFreqTr = makeTrack(subB.frequency, 55.14, tInit);
  const dreadFreqTr = makeTrack(dreadOsc.frequency, 77.78, tInit);
  const subLPTr = makeTrack(subLP.frequency, 120, tInit);
  const subAGainTr = makeTrack(subAGain.gain, 0.018, tInit);
  const subBGainTr = makeTrack(subBGain.gain, 0.014, tInit);
  const dreadGainTr = makeTrack(dreadGain.gain, 0, tInit);

  const rumbleLPTr = makeTrack(rumbleLP.frequency, 80, tInit);
  const rumbleGainTr = makeTrack(rumbleGain.gain, 0.012, tInit);
  const airBPFreqTr = makeTrack(airBP.frequency, 480, tInit);
  const airBPQTr = makeTrack(airBP.Q, 3.2, tInit);
  const airGainTr = makeTrack(airGain.gain, 0.012, tInit);

  subA.start(tInit);
  subB.start(tInit);
  dreadOsc.start(tInit);
  breathLfo.start(tInit);
  brownSrc.start(tInit, rng() * 3.0);
  pinkSrc.start(tInit, rng() * 3.5);

  const mood = { lit: 0.7, dark: 0, ice: 0, lava: 0, boss: 0, sky: 0 };
  const activeVoices = new Set();
  const timers = new Set();
  let stopped = false;
  let lastPitch = 0;
  let activeSwellCount = 0;

  let swellTimer = null;
  let bossActive = false;
  let bossBreathTimer = null;
  let bossStrikeTimer = null;
  let skyVoice = null;
  let offlineBossScheduled = false;
  let offlineSwellScheduled = false;

  function setTrackedTimeout(fn, ms) {
    const id = setTimeout(() => {
      timers.delete(id);
      if (!stopped) fn();
    }, ms);
    timers.add(id);
    return id;
  }

  function clearTrackedTimeout(id) {
    if (id === null || id === undefined) return;
    clearTimeout(id);
    timers.delete(id);
  }

  function registerVoice(sources, nodes, endTime, onCleanup) {
    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      activeVoices.delete(handle);
      for (let i = 0; i < sources.length; i++) {
        safeStop(sources[i]);
      }
      for (let i = 0; i < nodes.length; i++) {
        safeDisconnect(nodes[i]);
      }
      if (onCleanup) onCleanup();
    };
    const handle = { cleanup };
    activeVoices.add(handle);

    const stopAt = endTime + 0.06;
    for (let i = 0; i < sources.length; i++) {
      safeStop(sources[i], stopAt);
    }
    if (sources.length > 0) {
      sources[0].onended = cleanup;
    }
    if (!isOffline) {
      const waitMs = Math.max(250, Math.ceil((stopAt - nowOf(ctx)) * 1000) + 250);
      setTrackedTimeout(() => {
        if (ctx.state === 'suspended') {
          setTrackedTimeout(cleanup, 1500);
        } else {
          cleanup();
        }
      }, waitMs);
    }
    return handle;
  }

  function pickPitch(pool) {
    let f = pool[Math.floor(rng() * pool.length)];
    if (pool.length > 1 && Math.abs(f - lastPitch) < 1) {
      f = pool[(pool.indexOf(f) + 1 + Math.floor(rng() * (pool.length - 1))) % pool.length];
    }
    lastPitch = f;
    return f * (0.996 + rng() * 0.008);
  }

  // Layer 3: One plain warm chord opening up only when sky is 1.
  function ensureSkyChord(t) {
    if (skyVoice) {
      if (skyVoice.teardownTimer !== null) {
        clearTrackedTimeout(skyVoice.teardownTimer);
        skyVoice.teardownTimer = null;
      }
      return skyVoice;
    }

    // Open D-major triad with pure just-intonation major third (5/4 above D3).
    const freqs = [
      73.416 * (0.999 + rng() * 0.002),
      110.0 * (0.999 + rng() * 0.002),
      146.832 * (0.999 + rng() * 0.002),
      183.54 * (0.999 + rng() * 0.002)
    ];
    const gains = [0.27, 0.25, 0.22, 0.18];

    const skyLP = ctx.createBiquadFilter();
    skyLP.type = 'lowpass';
    skyLP.Q.value = 0.62;

    const skyGain = ctx.createGain();
    skyLP.connect(skyGain);
    skyGain.connect(masterLP);

    const panL = makePanner(ctx, -0.22);
    const panR = makePanner(ctx, 0.22);
    panL.connect(skyLP);
    panR.connect(skyLP);

    const oscs = [];
    const voiceGains = [];
    for (let i = 0; i < freqs.length; i++) {
      const osc = ctx.createOscillator();
      osc.setPeriodicWave(waves.warm);
      osc.frequency.setValueAtTime(freqs[i], t);
      const vg = ctx.createGain();
      // Let the major third bloom gently behind the open fifth.
      if (i === 3) {
        vg.gain.setValueAtTime(0, t);
        vg.gain.linearRampToValueAtTime(gains[i], t + 5.2);
      } else {
        vg.gain.setValueAtTime(gains[i], t);
      }
      osc.connect(vg);
      vg.connect(i === 0 || i === 2 ? panL : panR);
      osc.start(t);
      oscs.push(osc);
      voiceGains.push(vg);
    }

    const skyLfo = ctx.createOscillator();
    skyLfo.type = 'sine';
    skyLfo.frequency.value = 0.062 + rng() * 0.015;
    const skyLfoDepth = ctx.createGain();
    skyLfoDepth.gain.value = 42;
    skyLfo.connect(skyLfoDepth);
    skyLfoDepth.connect(skyLP.frequency);
    skyLfo.start(t);

    const gainTr = makeTrack(skyGain.gain, 0, t);
    const lpTr = makeTrack(skyLP.frequency, 210, t);

    const nodes = [skyLP, skyGain, panL, panR, skyLfo, skyLfoDepth, ...oscs, ...voiceGains];
    const sources = [...oscs, skyLfo];

    const voice = {
      gainTr,
      lpTr,
      nodes,
      sources,
      teardownTimer: null,
      teardownAt: 0,
      destroy() {
        clearTrackedTimeout(this.teardownTimer);
        this.teardownTimer = null;
        for (let i = 0; i < this.sources.length; i++) safeStop(this.sources[i]);
        for (let i = 0; i < this.nodes.length; i++) safeDisconnect(this.nodes[i]);
        if (skyVoice === this) skyVoice = null;
      }
    };
    skyVoice = voice;
    return voice;
  }

  function updateSkyChord(t) {
    if (mood.sky > 0.01) {
      const v = ensureSkyChord(t);
      const skyLevel = 0.165 * mood.sky;
      const skyCutoff = Math.min(maxFreq, 220 + 540 * mood.sky);
      rampTrack(v.gainTr, skyLevel, t, 4.4);
      rampTrack(v.lpTr, skyCutoff, t, 5.0);
    } else if (skyVoice) {
      const v = skyVoice;
      const closeDur = 3.2;
      rampTrack(v.gainTr, 0, t, closeDur);
      rampTrack(v.lpTr, 190, t, closeDur);
      if (!isOffline) {
        v.teardownAt = t + closeDur + 0.15;
        if (v.teardownTimer === null) {
          const checkDestroy = () => {
            v.teardownTimer = null;
            if (stopped || skyVoice !== v || mood.sky > 0.01) return;
            if (ctx.state === 'suspended' || nowOf(ctx) < v.teardownAt) {
              v.teardownTimer = setTrackedTimeout(checkDestroy, 500);
              return;
            }
            v.destroy();
          };
          v.teardownTimer = setTrackedTimeout(checkDestroy, Math.ceil((closeDur + 0.25) * 1000));
        }
      }
    }
  }

  // Layer 4: Sparse long swells (minutes apart).
  function spawnBowedMetal(t0) {
    const isDark = mood.dark > 0.4 || mood.boss > 0.5;
    const pool = isDark
      ? [65.41, 73.42, 77.78, 82.41, 98.0]
      : mood.ice > 0.4
        ? [110.0, 130.81, 146.83, 164.81]
        : [82.41, 98.0, 110.0, 130.81, 146.83];
    const f0 = pickPitch(pool);
    const atk = 6.5 + rng() * 5.5;
    const hold = 4.0 + rng() * 5.5;
    const rel = 10.5 + rng() * 6.5;
    const total = atk + hold + rel;

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(Math.min(maxFreq, 420 + rng() * 240), t0);
    lp.frequency.linearRampToValueAtTime(
      Math.min(maxFreq, (isDark ? 760 : 1180) + rng() * 220),
      t0 + atk * 1.1
    );
    lp.frequency.linearRampToValueAtTime(340, t0 + total);
    lp.Q.value = 0.7;

    const pan = makePanner(ctx, (rng() * 2 - 1) * 0.58);
    if (pan.pan) {
      pan.pan.setValueAtTime(pan.pan.value, t0);
      pan.pan.linearRampToValueAtTime(clamp(pan.pan.value + (rng() - 0.5) * 0.3, -0.7, 0.7), t0 + total);
    }
    lp.connect(pan);
    pan.connect(masterLP);

    const presence = (0.058 + mood.dark * 0.025 + mood.boss * 0.02) * (1 - mood.sky * 0.45);
    const amp = presence * (0.8 + rng() * 0.35);

    const o1 = ctx.createOscillator();
    o1.setPeriodicWave(waves.bow);
    o1.frequency.setValueAtTime(f0, t0);
    o1.frequency.linearRampToValueAtTime(f0 * (0.993 + rng() * 0.012), t0 + total);
    const g1 = ctx.createGain();
    const end1 = scheduleTwoStageEnvelope(g1.gain, t0, atk, hold, rel, amp * 0.65);
    o1.connect(g1);
    g1.connect(lp);

    // Metallic inharmonic partial blooming slightly later.
    const ratio2 = isDark ? (1.414 + rng() * 0.03) : (2.71 + rng() * 0.14);
    const f2 = Math.min(920, f0 * ratio2);
    const o2 = ctx.createOscillator();
    o2.type = 'sine';
    o2.frequency.setValueAtTime(f2, t0);
    o2.frequency.linearRampToValueAtTime(f2 * (0.992 + rng() * 0.015), t0 + total);
    const g2 = ctx.createGain();
    g2.gain.setValueAtTime(0, t0);
    const end2 = scheduleTwoStageEnvelope(g2.gain, t0 + 1.8, atk * 0.9, hold * 0.85, rel * 0.9, amp * 0.28);
    o2.connect(g2);
    g2.connect(lp);

    // Subtle third harmonic / detuned ghost.
    const ratio3 = isDark ? (1.06 + rng() * 0.02) : (1.498 + (rng() - 0.5) * 0.012);
    const f3 = Math.min(680, f0 * ratio3);
    const o3 = ctx.createOscillator();
    o3.setPeriodicWave(waves.hollow);
    o3.frequency.setValueAtTime(f3, t0);
    const g3 = ctx.createGain();
    const end3 = scheduleTwoStageEnvelope(g3.gain, t0 + 0.7, atk * 1.05, hold * 0.8, rel, amp * 0.25);
    o3.connect(g3);
    g3.connect(lp);

    // Resonant bow-friction air.
    const bowNoise = ctx.createBufferSource();
    bowNoise.buffer = pinkBuf;
    bowNoise.loop = true;
    const bowBP = ctx.createBiquadFilter();
    bowBP.type = 'bandpass';
    bowBP.frequency.value = Math.min(1050, f0 * 2.5);
    bowBP.Q.value = 11;
    const gBow = ctx.createGain();
    const end4 = scheduleTwoStageEnvelope(gBow.gain, t0, atk * 0.95, hold * 0.85, rel * 0.85, amp * 0.36);
    bowNoise.connect(bowBP);
    bowBP.connect(gBow);
    gBow.connect(lp);

    o1.start(t0);
    o2.start(t0);
    o3.start(t0);
    bowNoise.start(t0, rng() * 4.5);

    activeSwellCount++;
    const endTime = Math.max(end1, end2, end3, end4);
    registerVoice(
      [o1, o2, o3, bowNoise],
      [o1, o2, o3, bowNoise, g1, g2, g3, bowBP, gBow, lp, pan],
      endTime,
      () => { activeSwellCount = Math.max(0, activeSwellCount - 1); }
    );
  }

  function spawnDistantChoir(t0) {
    const isDark = mood.dark > 0.35 || mood.boss > 0.5;
    const pool = isDark
      ? [73.42, 82.41, 87.31, 98.0]
      : [82.41, 98.0, 110.0, 123.47, 130.81];
    const f0 = pickPitch(pool);
    const interval = isDark ? 1.1892 : 1.4983; // minor third in dark, open fifth otherwise
    const atk = 7.5 + rng() * 5.0;
    const hold = 4.5 + rng() * 5.0;
    const rel = 11.0 + rng() * 6.5;
    const total = atk + hold + rel;

    const sumLP = ctx.createBiquadFilter();
    sumLP.type = 'lowpass';
    sumLP.frequency.value = Math.min(maxFreq, 1250);
    sumLP.Q.value = 0.6;

    const pan = makePanner(ctx, (rng() * 2 - 1) * 0.52);
    sumLP.connect(pan);
    pan.connect(masterLP);

    // Dark "oo" / "oh" vocal formants well under 1.2 kHz.
    const f1Start = 290 + rng() * 70;
    const f1End = 340 + rng() * 85;
    const f2Start = 660 + rng() * 140;
    const f2End = 740 + rng() * 170;

    const form1 = ctx.createBiquadFilter();
    form1.type = 'bandpass';
    form1.Q.value = 4.5;
    form1.frequency.setValueAtTime(f1Start, t0);
    form1.frequency.linearRampToValueAtTime(f1End, t0 + atk + hold * 0.6);
    form1.frequency.linearRampToValueAtTime(f1Start * 0.92, t0 + total);

    const form2 = ctx.createBiquadFilter();
    form2.type = 'bandpass';
    form2.Q.value = 5.4;
    form2.frequency.setValueAtTime(f2Start, t0);
    form2.frequency.linearRampToValueAtTime(f2End, t0 + atk + hold * 0.6);
    form2.frequency.linearRampToValueAtTime(f2Start * 0.9, t0 + total);

    const form1G = ctx.createGain();
    form1G.gain.value = 1.0;
    const form2G = ctx.createGain();
    form2G.gain.value = 0.45;
    form1.connect(form1G);
    form2.connect(form2G);
    form1G.connect(sumLP);
    form2G.connect(sumLP);

    const amp = (0.068 + mood.dark * 0.022) * (1 - mood.sky * 0.4) * (0.82 + rng() * 0.32);

    const o1 = ctx.createOscillator();
    o1.setPeriodicWave(waves.warm);
    o1.frequency.setValueAtTime(f0, t0);
    o1.frequency.linearRampToValueAtTime(f0 * (0.996 + rng() * 0.008), t0 + total);

    const o2 = ctx.createOscillator();
    o2.setPeriodicWave(waves.warm);
    o2.frequency.setValueAtTime(f0 * interval + (rng() - 0.5) * 0.5, t0);
    o2.frequency.linearRampToValueAtTime(f0 * interval * (0.996 + rng() * 0.008), t0 + total);

    const breath = ctx.createBufferSource();
    breath.buffer = pinkBuf;
    breath.loop = true;

    const voiceBus = ctx.createGain();
    const end1 = scheduleTwoStageEnvelope(voiceBus.gain, t0, atk, hold, rel, amp);
    const breathG = ctx.createGain();
    breathG.gain.value = 0.22;

    o1.connect(voiceBus);
    o2.connect(voiceBus);
    breath.connect(breathG);
    breathG.connect(voiceBus);
    voiceBus.connect(form1);
    voiceBus.connect(form2);

    o1.start(t0);
    o2.start(t0);
    breath.start(t0, rng() * 4.5);

    activeSwellCount++;
    registerVoice(
      [o1, o2, breath],
      [o1, o2, breath, breathG, voiceBus, form1, form2, form1G, form2G, sumLP, pan],
      end1,
      () => { activeSwellCount = Math.max(0, activeSwellCount - 1); }
    );
  }

  function spawnMoltenGroan(t0) {
    const pool = [43.65, 49.0, 55.0, 61.74, 65.41];
    const f0 = pickPitch(pool);
    const atk = 5.5 + rng() * 4.5;
    const hold = 3.5 + rng() * 4.5;
    const rel = 10.0 + rng() * 6.0;
    const total = atk + hold + rel;

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(220 + rng() * 110, t0);
    lp.frequency.linearRampToValueAtTime(110, t0 + total);
    lp.Q.value = 1.1;

    const pan = makePanner(ctx, (rng() * 2 - 1) * 0.38);
    lp.connect(pan);
    pan.connect(masterLP);

    const amp = (0.075 + mood.lava * 0.03 + mood.boss * 0.02) * (0.82 + rng() * 0.3);

    const o1 = ctx.createOscillator();
    o1.setPeriodicWave(waves.hollow);
    o1.frequency.setValueAtTime(f0, t0);
    o1.frequency.linearRampToValueAtTime(f0 * (0.87 + rng() * 0.06), t0 + total);

    const o2 = ctx.createOscillator();
    o2.type = 'sine';
    o2.frequency.setValueAtTime(f0 * 1.505, t0);
    o2.frequency.linearRampToValueAtTime(f0 * 1.42, t0 + total);

    const gOsc = ctx.createGain();
    const end1 = scheduleTwoStageEnvelope(gOsc.gain, t0, atk, hold, rel, amp * 0.65);
    o1.connect(gOsc);
    o2.connect(gOsc);
    gOsc.connect(lp);

    const grit = ctx.createBufferSource();
    grit.buffer = brownBuf;
    grit.loop = true;
    const gritBP = ctx.createBiquadFilter();
    gritBP.type = 'bandpass';
    gritBP.Q.value = 2.8;
    gritBP.frequency.setValueAtTime(165 + rng() * 55, t0);
    gritBP.frequency.linearRampToValueAtTime(68, t0 + total);
    const gGrit = ctx.createGain();
    const end2 = scheduleTwoStageEnvelope(gGrit.gain, t0, atk * 0.85, hold, rel, amp * 0.72);
    grit.connect(gritBP);
    gritBP.connect(gGrit);
    gGrit.connect(pan);

    o1.start(t0);
    o2.start(t0);
    grit.start(t0, rng() * 4.0);

    activeSwellCount++;
    registerVoice(
      [o1, o2, grit],
      [o1, o2, gOsc, lp, grit, gritBP, gGrit, pan],
      Math.max(end1, end2),
      () => { activeSwellCount = Math.max(0, activeSwellCount - 1); }
    );
  }

  function spawnIceHollow(t0) {
    const pool = [110.0, 130.81, 146.83, 164.81];
    const f0 = pickPitch(pool);
    const atk = 6.0 + rng() * 4.5;
    const hold = 4.0 + rng() * 5.0;
    const rel = 11.5 + rng() * 6.5;
    const total = atk + hold + rel;

    const pan = makePanner(ctx, (rng() * 2 - 1) * 0.6);
    pan.connect(masterLP);

    const amp = (0.056 + mood.ice * 0.025) * (0.85 + rng() * 0.3);

    const o1 = ctx.createOscillator();
    o1.type = 'sine';
    o1.frequency.setValueAtTime(f0, t0);
    const g1 = ctx.createGain();
    const end1 = scheduleTwoStageEnvelope(g1.gain, t0, atk, hold, rel, amp * 0.58);
    o1.connect(g1);
    g1.connect(pan);

    const o2 = ctx.createOscillator();
    o2.setPeriodicWave(waves.hollow);
    o2.frequency.setValueAtTime(f0 * 1.498 + 0.14, t0);
    const g2 = ctx.createGain();
    g2.gain.setValueAtTime(0, t0);
    const end2 = scheduleTwoStageEnvelope(g2.gain, t0 + 1.4, atk * 0.9, hold * 0.85, rel, amp * 0.3);
    o2.connect(g2);
    g2.connect(pan);

    // Distant low lake-ice stress groan bending slowly down.
    const o3 = ctx.createOscillator();
    o3.type = 'sine';
    o3.frequency.setValueAtTime(f0 * 0.92, t0 + 2.5);
    o3.frequency.linearRampToValueAtTime(f0 * 0.58, t0 + 2.5 + 8.5);
    const g3 = ctx.createGain();
    g3.gain.setValueAtTime(0, t0);
    const end3 = scheduleTwoStageEnvelope(g3.gain, t0 + 2.5, 2.2, 1.8, 5.5, amp * 0.34);
    o3.connect(g3);
    g3.connect(pan);

    const coldAir = ctx.createBufferSource();
    coldAir.buffer = pinkBuf;
    coldAir.loop = true;
    const coldBP = ctx.createBiquadFilter();
    coldBP.type = 'bandpass';
    coldBP.frequency.value = 920 + rng() * 340;
    coldBP.Q.value = 6.2;
    const gAir = ctx.createGain();
    const end4 = scheduleTwoStageEnvelope(gAir.gain, t0, atk, hold * 0.7, rel * 0.9, amp * 0.24);
    coldAir.connect(coldBP);
    coldBP.connect(gAir);
    gAir.connect(pan);

    o1.start(t0);
    o2.start(t0);
    o3.start(t0);
    coldAir.start(t0, rng() * 4.5);

    activeSwellCount++;
    registerVoice(
      [o1, o2, o3, coldAir],
      [o1, o2, o3, coldAir, g1, g2, g3, coldBP, gAir, pan],
      Math.max(end1, end2, end3, end4),
      () => { activeSwellCount = Math.max(0, activeSwellCount - 1); }
    );
  }

  function spawnMoodSwell(t0) {
    if (activeSwellCount >= 2) return;
    const wMetal = 0.45 + mood.lit * 0.35 + mood.dark * 0.45 + mood.boss * 0.35;
    const wChoir = 0.3 + mood.lit * 0.4 + mood.dark * 0.3 + mood.sky * 0.25;
    const wMolten = 0.05 + mood.lava * 0.95 + mood.boss * 0.35 + mood.dark * 0.2;
    const wIce = 0.05 + mood.ice * 0.95 + mood.lit * 0.1;
    const sum = wMetal + wChoir + wMolten + wIce;
    let r = rng() * sum;

    if ((r -= wMetal) < 0) {
      spawnBowedMetal(t0);
    } else if ((r -= wChoir) < 0) {
      spawnDistantChoir(t0);
    } else if ((r -= wMolten) < 0) {
      spawnMoltenGroan(t0);
    } else {
      spawnIceHollow(t0);
    }
  }

  function scheduleNextSwell(isFirst) {
    if (stopped || isOffline) return;
    clearTrackedTimeout(swellTimer);
    let delaySec;
    if (isFirst) {
      delaySec = 8 + rng() * 8;
    } else if (mood.sky > 0.5) {
      delaySec = 80 + rng() * 100;
    } else if (mood.dark > 0.5 || mood.boss > 0.5) {
      delaySec = 48 + rng() * 78;
    } else {
      delaySec = 60 + rng() * 95;
    }

    swellTimer = setTrackedTimeout(() => {
      swellTimer = null;
      if (stopped) return;
      if (ctx.state === 'suspended') {
        swellTimer = setTrackedTimeout(() => scheduleNextSwell(isFirst), 750);
        return;
      }
      spawnMoodSwell(nowOf(ctx) + 0.05);
      scheduleNextSwell(false);
    }, Math.floor(delaySec * 1000));
  }

  // Layer 5: Boss — heavy irregular low breathing and stone strikes.
  function spawnBossBreath(t0) {
    const inDur = 1.9 + rng() * 1.3;
    const pauseDur = 0.45 + rng() * 1.05;
    const outDur = 2.4 + rng() * 1.8;
    const tOutStart = t0 + inDur + pauseDur;
    const tEnd = tOutStart + outDur;

    const pan = makePanner(ctx, (rng() * 2 - 1) * 0.28);
    pan.connect(masterLP);

    const airSrc = ctx.createBufferSource();
    airSrc.buffer = pinkBuf;
    airSrc.loop = true;
    airSrc.playbackRate.value = 0.65 + rng() * 0.24;

    const airBP = ctx.createBiquadFilter();
    airBP.type = 'bandpass';
    airBP.Q.value = 2.6 + rng() * 1.2;
    airBP.frequency.setValueAtTime(92, t0);
    airBP.frequency.linearRampToValueAtTime(225 + rng() * 45, t0 + inDur * 0.85);
    airBP.frequency.setValueAtTime(215, tOutStart);
    airBP.frequency.linearRampToValueAtTime(76 + rng() * 18, tEnd);

    const airG = ctx.createGain();
    const inPeak = 0.042 + rng() * 0.018;
    const outPeak = 0.068 + rng() * 0.025;
    airG.gain.setValueAtTime(0, t0);
    airG.gain.linearRampToValueAtTime(inPeak, t0 + inDur * 0.65);
    airG.gain.linearRampToValueAtTime(0.004, t0 + inDur);
    airG.gain.setValueAtTime(0.004, tOutStart);
    airG.gain.linearRampToValueAtTime(outPeak, tOutStart + outDur * 0.28);
    airG.gain.linearRampToValueAtTime(outPeak * 0.3, tOutStart + outDur * 0.72);
    airG.gain.linearRampToValueAtTime(0, tEnd);

    airSrc.connect(airBP);
    airBP.connect(airG);
    airG.connect(pan);

    // Massive chest resonance during exhale.
    const chestF = 41 + rng() * 10;
    const chestOsc = ctx.createOscillator();
    chestOsc.type = 'sine';
    chestOsc.frequency.setValueAtTime(chestF, tOutStart);
    chestOsc.frequency.linearRampToValueAtTime(chestF * 0.88, tEnd);

    const chestG = ctx.createGain();
    chestG.gain.setValueAtTime(0, t0);
    chestG.gain.setValueAtTime(0, tOutStart);
    chestG.gain.linearRampToValueAtTime(0.055 + rng() * 0.022, tOutStart + outDur * 0.3);
    chestG.gain.linearRampToValueAtTime(0.016, tOutStart + outDur * 0.75);
    chestG.gain.linearRampToValueAtTime(0, tEnd);

    chestOsc.connect(chestG);
    chestG.connect(pan);

    airSrc.start(t0, rng() * 4.5);
    chestOsc.start(t0);

    registerVoice(
      [airSrc, chestOsc],
      [airSrc, airBP, airG, chestOsc, chestG, pan],
      tEnd
    );
    return tEnd - t0;
  }

  function spawnBossStrike(t0, intensityScale) {
    const vel = (0.68 + rng() * 0.42) * intensityScale;
    const baseF = 35 + rng() * 12;
    const stoneF = 112 + rng() * 54;
    const subDec = 1.15 + rng() * 0.65;
    const stoneDec = 0.28 + rng() * 0.22;
    const gritDec = 0.14 + rng() * 0.14;
    const tEnd = t0 + subDec + 0.08;

    const pan = makePanner(ctx, (rng() * 2 - 1) * 0.38);
    pan.connect(masterLP);

    // 1. Sub-seismic floor weight thud (soft heavy onset, no drum-machine snap).
    const subOsc = ctx.createOscillator();
    subOsc.type = 'sine';
    subOsc.frequency.setValueAtTime(baseF * (2.05 + rng() * 0.25), t0);
    subOsc.frequency.linearRampToValueAtTime(baseF, t0 + 0.15 + rng() * 0.08);
    subOsc.frequency.linearRampToValueAtTime(baseF * 0.9, tEnd);

    const subG = ctx.createGain();
    const subAtk = 0.016 + rng() * 0.012;
    const subPeak = 0.2 * vel;
    subG.gain.setValueAtTime(0, t0);
    subG.gain.linearRampToValueAtTime(subPeak, t0 + subAtk);
    subG.gain.linearRampToValueAtTime(subPeak * 0.26, t0 + subAtk + subDec * 0.38);
    subG.gain.linearRampToValueAtTime(0, t0 + subAtk + subDec);
    subOsc.connect(subG);
    subG.connect(pan);

    // 2. Damped stone-slab body mode.
    const stoneOsc = ctx.createOscillator();
    stoneOsc.setPeriodicWave(waves.hollow);
    stoneOsc.frequency.setValueAtTime(stoneF, t0);
    stoneOsc.frequency.linearRampToValueAtTime(stoneF * 0.94, t0 + stoneDec);

    const stoneLP = ctx.createBiquadFilter();
    stoneLP.type = 'lowpass';
    stoneLP.frequency.value = 460;
    stoneLP.Q.value = 0.8;

    const stoneG = ctx.createGain();
    const stonePeak = 0.062 * vel;
    stoneG.gain.setValueAtTime(0, t0);
    stoneG.gain.linearRampToValueAtTime(stonePeak, t0 + 0.012);
    stoneG.gain.linearRampToValueAtTime(stonePeak * 0.2, t0 + 0.012 + stoneDec * 0.4);
    stoneG.gain.linearRampToValueAtTime(0, t0 + 0.012 + stoneDec);
    stoneOsc.connect(stoneLP);
    stoneLP.connect(stoneG);
    stoneG.connect(pan);

    // 3. Low-mid mineral impact burst.
    const gritSrc = ctx.createBufferSource();
    gritSrc.buffer = brownBuf;
    gritSrc.loop = true;
    const gritBP = ctx.createBiquadFilter();
    gritBP.type = 'bandpass';
    gritBP.frequency.value = 260 + rng() * 340;
    gritBP.Q.value = 1.1;

    const gritG = ctx.createGain();
    const gritPeak = 0.135 * vel;
    gritG.gain.setValueAtTime(0, t0);
    gritG.gain.linearRampToValueAtTime(gritPeak, t0 + 0.011);
    gritG.gain.linearRampToValueAtTime(gritPeak * 0.22, t0 + 0.011 + gritDec * 0.4);
    gritG.gain.linearRampToValueAtTime(0, t0 + 0.011 + gritDec);
    gritSrc.connect(gritBP);
    gritBP.connect(gritG);
    gritG.connect(pan);

    subOsc.start(t0);
    stoneOsc.start(t0);
    gritSrc.start(t0, rng() * 4.5);

    registerVoice(
      [subOsc, stoneOsc, gritSrc],
      [subOsc, subG, stoneOsc, stoneLP, stoneG, gritSrc, gritBP, gritG, pan],
      tEnd
    );
  }

  function scheduleBossBreath(initialDelaySec) {
    if (stopped || !bossActive || isOffline) return;
    clearTrackedTimeout(bossBreathTimer);
    bossBreathTimer = setTrackedTimeout(() => {
      bossBreathTimer = null;
      if (stopped || !bossActive) return;
      if (ctx.state === 'suspended') {
        scheduleBossBreath(0.6);
        return;
      }
      const dur = spawnBossBreath(nowOf(ctx) + 0.05);
      const gap = 1.7 + rng() * 4.3;
      scheduleBossBreath(dur + gap);
    }, Math.floor(initialDelaySec * 1000));
  }

  function scheduleBossStrike(initialDelaySec) {
    if (stopped || !bossActive || isOffline) return;
    clearTrackedTimeout(bossStrikeTimer);
    bossStrikeTimer = setTrackedTimeout(() => {
      bossStrikeTimer = null;
      if (stopped || !bossActive) return;
      if (ctx.state === 'suspended') {
        scheduleBossStrike(0.6);
        return;
      }
      const tNow = nowOf(ctx) + 0.04;
      spawnBossStrike(tNow, 1.0);
      // Occasional uneven secondary shift/drag on stone.
      if (rng() < 0.3) {
        const echoGap = 0.85 + rng() * 0.9;
        spawnBossStrike(tNow + echoGap, 0.45 + rng() * 0.2);
        scheduleBossStrike(echoGap + 2.6 + rng() * 5.2);
      } else {
        scheduleBossStrike(2.3 + rng() * 5.6);
      }
    }, Math.floor(initialDelaySec * 1000));
  }

  function updateBossEngine(t) {
    const wantBoss = mood.boss > 0.5;
    if (wantBoss && !bossActive) {
      bossActive = true;
      if (isOffline) {
        if (!offlineBossScheduled) {
          offlineBossScheduled = true;
          const totalDur = (ctx.length || 0) / sr;
          if (totalDur > 4) {
            spawnBossBreath(t + 1.0);
            if (totalDur > 13) spawnBossBreath(t + 8.6);
            spawnBossStrike(t + 1.9, 1.0);
            if (totalDur > 7.5) spawnBossStrike(t + 5.2, 0.85);
            if (totalDur > 9.0) spawnBossStrike(t + 6.4, 0.52);
            if (totalDur > 14.5) spawnBossStrike(t + 11.7, 1.0);
          }
        }
      } else {
        scheduleBossBreath(0.8 + rng() * 1.4);
        scheduleBossStrike(1.8 + rng() * 2.1);
      }
    } else if (!wantBoss && bossActive) {
      bossActive = false;
      clearTrackedTimeout(bossBreathTimer);
      clearTrackedTimeout(bossStrikeTimer);
      bossBreathTimer = null;
      bossStrikeTimer = null;
    }
  }

  function applyMood(t, rampDur) {
    const lit = mood.lit;
    const dark = mood.dark;
    const ice = mood.ice;
    const lava = mood.lava;
    const boss = mood.boss;
    const sky = mood.sky;

    const dread = clamp01(dark * 0.7 + boss * 0.85) * (1 - sky * 0.92);
    const quietOpen = 1 - sky * 0.65;

    // Slow slight pitch sag in deep lava / boss arenas, clean anchor elsewhere.
    const rootFreq = 55.0 * (1 - lava * 0.045 - boss * 0.03);
    const detuneHz = 0.13 + dark * 0.42 + boss * 0.36 + lava * 0.18;
    const subBTargetFreq = rootFreq + detuneHz * (1 - sky * 0.75);
    const dreadFreq = rootFreq * 1.4142 + (boss * 0.35 - dark * 0.2);

    const subATarget = (0.014 + lit * 0.012 + dark * 0.034 + lava * 0.026 + boss * 0.03) * quietOpen;
    const subBTarget = (0.01 + lit * 0.008 + dark * 0.028 + ice * 0.01 + lava * 0.02 + boss * 0.025) * quietOpen;
    const dreadTarget = dread * 0.048;
    const subLPCut = Math.min(maxFreq, 108 + dark * 68 + lava * 48 + boss * 55 - ice * 15);

    rampTrack(subAFreqTr, rootFreq, t, Math.max(rampDur, 4.5));
    rampTrack(subBFreqTr, subBTargetFreq, t, Math.max(rampDur, 3.8));
    rampTrack(dreadFreqTr, dreadFreq, t, Math.max(rampDur, 4.5));
    rampTrack(subLPTr, subLPCut, t, rampDur);
    rampTrack(subAGainTr, Math.min(0.078, subATarget), t, rampDur);
    rampTrack(subBGainTr, Math.min(0.068, subBTarget), t, rampDur);
    rampTrack(dreadGainTr, Math.min(0.055, dreadTarget), t, rampDur);

    // Deep subterranean rumble (lava, dark, boss).
    const rumbleTarget = (0.008 + dark * 0.045 + lava * 0.095 + boss * 0.055) * (1 - sky * 0.85);
    const rumbleLPCut = 74 + lava * 32 + boss * 24;
    rampTrack(rumbleGainTr, Math.min(0.135, rumbleTarget), t, rampDur);
    rampTrack(rumbleLPTr, rumbleLPCut, t, rampDur);

    // Cold hollow room air (shifts higher & sparser in ice, darker in dark/lava).
    const airWeight = Math.max(0.001, lit + dark + ice + lava + sky * 0.5);
    const airFreq =
      (lit * 490 + dark * 255 + ice * 840 + lava * 310 + sky * 560) / airWeight;
    const airQ = 2.6 + ice * 2.2 + dark * 0.8 - lava * 0.7;
    const airTarget = 0.009 + lit * 0.007 + ice * 0.032 + dark * 0.018 + lava * 0.014 + sky * 0.012;
    rampTrack(airBPFreqTr, clamp(airFreq, 180, Math.min(1350, maxFreq)), t, rampDur);
    rampTrack(airBPQTr, clamp(airQ, 1.4, 5.5), t, rampDur);
    rampTrack(airGainTr, Math.min(0.055, airTarget), t, rampDur);

    updateSkyChord(t);
    updateBossEngine(t);

    if (isOffline && !offlineSwellScheduled) {
      offlineSwellScheduled = true;
      const totalDur = (ctx.length || 0) / sr;
      if (totalDur >= 10) {
        spawnMoodSwell(t + 3.5);
      }
    }
  }

  function set(nextMood) {
    if (stopped || !nextMood || typeof nextMood !== 'object') return;
    mood.lit = clamp01(nextMood.lit);
    mood.dark = clamp01(nextMood.dark);
    mood.ice = clamp01(nextMood.ice);
    mood.lava = clamp01(nextMood.lava);
    mood.boss = clamp01(nextMood.boss);
    mood.sky = clamp01(nextMood.sky);
    applyMood(nowOf(ctx), 2.2);
  }

  function stop() {
    if (stopped) return;
    stopped = true;
    bossActive = false;

    for (const id of timers) {
      clearTimeout(id);
    }
    timers.clear();
    swellTimer = null;
    bossBreathTimer = null;
    bossStrikeTimer = null;

    const t = nowOf(ctx);
    const fadeOut = 0.35;
    rampTrack(masterTrack, 0, t, fadeOut);

    const tearDown = () => {
      if (skyVoice) {
        skyVoice.destroy();
      }
      for (const voice of Array.from(activeVoices)) {
        voice.cleanup();
      }
      activeVoices.clear();
      for (let i = 0; i < persistentSources.length; i++) {
        safeStop(persistentSources[i]);
      }
      for (let i = 0; i < persistentNodes.length; i++) {
        safeDisconnect(persistentNodes[i]);
      }
    };

    if (isOffline) {
      const stopAt = t + fadeOut + 0.05;
      for (let i = 0; i < persistentSources.length; i++) {
        safeStop(persistentSources[i], stopAt);
      }
    } else {
      setTimeout(tearDown, Math.ceil((fadeOut + 0.08) * 1000));
    }
  }

  applyMood(tInit, 1.5);
  scheduleNextSwell(true);

  return { set, stop };
}

