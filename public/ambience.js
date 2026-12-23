const bufferCache = new WeakMap();

function clamp(v, lo, hi) {
  return Number.isFinite(v) ? (v < lo ? lo : v > hi ? hi : v) : lo;
}

function makeRng(seed) {
  let x = (seed >>> 0) || 0x9e3779b9;
  return () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return ((x >>> 0) + 0.5) / 4294967296;
  };
}

function makeLimiterCurve(ceiling) {
  const n = 2049;
  const curve = new Float32Array(n);
  const mid = (n - 1) * 0.5;
  for (let i = 0; i < n; i++) {
    const x = (i - mid) / mid;
    curve[i] = ceiling * Math.tanh(x / ceiling);
  }
  return curve;
}

function lpCoeff(fc, sr) {
  const c = 1 - Math.exp((-2 * Math.PI * fc) / sr);
  return c < 0.0001 ? 0.0001 : c > 0.999 ? 0.999 : c;
}

function hpCoeff(fc, sr) {
  const a = Math.exp((-2 * Math.PI * fc) / sr);
  return a < 0.001 ? 0.001 : a > 0.9999 ? 0.9999 : a;
}

function normalizeBufferRms(buf, targetRms) {
  let sumSq = 0;
  let count = 0;
  for (let ch = 0; ch < buf.numberOfChannels; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < d.length; i++) sumSq += d[i] * d[i];
    count += d.length;
  }
  const rms = Math.sqrt(sumSq / Math.max(1, count));
  if (rms < 1e-8) return;
  const g = targetRms / rms;
  for (let ch = 0; ch < buf.numberOfChannels; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < d.length; i++) {
      const v = d[i] * g;
      d[i] = v > 0.95 ? 0.95 : v < -0.95 ? -0.95 : v;
    }
  }
}

function buildSeamlessStereo(ctx, durSec, rng, genChannel, targetRms) {
  const sr = ctx.sampleRate;
  const n = Math.max(64, Math.floor(sr * durSec));
  const fade = Math.min(Math.floor(sr * 0.65), Math.floor(n * 0.25));
  const warmup = Math.floor(sr * 0.25);
  const total = warmup + n + fade;
  const buf = ctx.createBuffer(2, n, sr);
  const temp = new Float32Array(n + fade);

  for (let ch = 0; ch < 2; ch++) {
    const out = buf.getChannelData(ch);
    genChannel(temp, n, fade, warmup, total, sr, ch, rng);
    for (let i = 0; i < n; i++) out[i] = temp[i];
    for (let i = 0; i < fade; i++) {
      const p = i / fade;
      const wHead = Math.sin(p * Math.PI * 0.5);
      const wTail = Math.cos(p * Math.PI * 0.5);
      out[i] = out[i] * wHead + temp[n + i] * wTail;
    }
  }
  normalizeBufferRms(buf, targetRms);
  return buf;
}

function buildLapBuffer(ctx, rng) {
  return buildSeamlessStereo(
    ctx,
    9.0,
    rng,
    (out, n, fade, warmup, total, sr, ch, r) => {
      const aLp1 = lpCoeff(440, sr);
      const aHp1 = hpCoeff(125, sr);
      const aLp2 = lpCoeff(1750, sr);
      const aHp2 = hpCoeff(620, sr);
      const p1 = r() * Math.PI * 2 + ch * 1.3;
      const p2 = r() * Math.PI * 2 + ch * 2.1;
      const p3 = r() * Math.PI * 2 + ch * 0.7;
      let lp1 = 0;
      let hp1 = 0;
      let prev1 = 0;
      let lp2 = 0;
      let hp2 = 0;
      let prev2 = 0;
      const invN = (Math.PI * 2) / n;

      for (let i = 0; i < total; i++) {
        const w = r() * 2 - 1;
        lp1 += aLp1 * (w - lp1);
        hp1 = aHp1 * (hp1 + lp1 - prev1);
        prev1 = lp1;

        lp2 += aLp2 * (w - lp2);
        hp2 = aHp2 * (hp2 + lp2 - prev2);
        prev2 = lp2;

        if (i >= warmup) {
          const idx = i - warmup;
          const ph = idx * invN;
          const s1 = 0.5 + 0.5 * Math.sin(ph * 2 + p1);
          const s2 = 0.5 + 0.5 * Math.sin(ph * 3 + p2);
          const s3 = 0.5 + 0.5 * Math.sin(ph * 5 + p3);
          const envLow = 0.28 + 0.72 * Math.pow(0.55 * s1 + 0.45 * s2, 1.7);
          const envHi = 0.14 + 0.86 * Math.pow(0.5 * s2 + 0.5 * s3, 2.3);
          out[idx] = hp1 * 1.15 * envLow + hp2 * 0.42 * envHi;
        }
      }
    },
    0.24
  );
}

function buildSlideBuffer(ctx, rng) {
  return buildSeamlessStereo(
    ctx,
    6.0,
    rng,
    (out, n, fade, warmup, total, sr, ch, r) => {
      const aHp = hpCoeff(85, sr);
      const aPink = lpCoeff(1350, sr);
      const aFlutter = lpCoeff(24, sr);
      const p1 = r() * Math.PI * 2 + ch * 1.1;
      const p2 = r() * Math.PI * 2 + ch * 2.4;
      let pink = 0;
      let hp = 0;
      let prev = 0;
      let flt = 0;
      const invN = (Math.PI * 2) / n;

      for (let i = 0; i < total; i++) {
        const w = r() * 2 - 1;
        pink += aPink * (w - pink);
        const body = pink * 0.72 + w * 0.28;
        hp = aHp * (hp + body - prev);
        prev = body;

        const m = r() * 2 - 1;
        flt += aFlutter * (m - flt);

        if (i >= warmup) {
          const idx = i - warmup;
          const ph = idx * invN;
          const surge =
            0.84 +
            0.1 * Math.sin(ph * 2 + p1) +
            0.06 * Math.sin(ph * 5 + p2) +
            flt * 0.28;
          out[idx] = hp * surge;
        }
      }
    },
    0.25
  );
}

function buildAirBuffer(ctx, rng) {
  return buildSeamlessStereo(
    ctx,
    11.0,
    rng,
    (out, n, fade, warmup, total, sr, ch, r) => {
      const aLp1 = lpCoeff(240, sr);
      const aLp2 = lpCoeff(78, sr);
      const aHp = hpCoeff(26, sr);
      const p1 = r() * Math.PI * 2 + ch * 1.55;
      const p2 = r() * Math.PI * 2 + ch * 0.85;
      let lp1 = 0;
      let lp2 = 0;
      let hp = 0;
      let prev = 0;
      const invN = (Math.PI * 2) / n;

      for (let i = 0; i < total; i++) {
        const w = r() * 2 - 1;
        lp1 += aLp1 * (w - lp1);
        lp2 += aLp2 * (lp1 - lp2);
        const mix = lp1 * 0.42 + lp2 * 1.25;
        hp = aHp * (hp + mix - prev);
        prev = mix;

        if (i >= warmup) {
          const idx = i - warmup;
          const ph = idx * invN;
          const breath =
            0.66 +
            0.22 * Math.sin(ph * 1 + p1) +
            0.12 * Math.sin(ph * 3 + p2);
          out[idx] = hp * breath;
        }
      }
    },
    0.25
  );
}

function buildLavaBuffer(ctx, rng) {
  return buildSeamlessStereo(
    ctx,
    8.0,
    rng,
    (out, n, fade, warmup, total, sr, ch, r) => {
      const aLp1 = lpCoeff(135, sr);
      const aLp2 = lpCoeff(52, sr);
      const aMidLp = lpCoeff(310, sr);
      const aHp = hpCoeff(24, sr);
      const p1 = r() * Math.PI * 2 + ch * 1.2;
      const p2 = r() * Math.PI * 2 + ch * 2.3;
      let lp1 = 0;
      let lp2 = 0;
      let mid = 0;
      let hp = 0;
      let prev = 0;
      const invN = (Math.PI * 2) / n;

      for (let i = 0; i < total; i++) {
        const w = r() * 2 - 1;
        lp1 += aLp1 * (w - lp1);
        lp2 += aLp2 * (lp1 - lp2);
        mid += aMidLp * (w - mid);
        const mix = lp2 * 1.45 + lp1 * 0.55 + (mid - lp1) * 0.16;
        hp = aHp * (hp + mix - prev);
        prev = mix;

        if (i >= warmup) {
          const idx = i - warmup;
          const ph = idx * invN;
          const churn =
            0.72 +
            0.18 * Math.sin(ph * 1 + p1) +
            0.1 * Math.sin(ph * 3 + p2);
          out[idx] = hp * churn;
        }
      }
    },
    0.25
  );
}

function buildFallBuffer(ctx, rng) {
  return buildSeamlessStereo(
    ctx,
    7.0,
    rng,
    (out, n, fade, warmup, total, sr, ch, r) => {
      const aLow = lpCoeff(320, sr);
      const aSpray = lpCoeff(2900, sr);
      const aHp = hpCoeff(48, sr);
      const aSurge = lpCoeff(6, sr);
      const p1 = r() * Math.PI * 2 + ch * 1.4;
      const p2 = r() * Math.PI * 2 + ch * 2.2;
      let low = 0;
      let spray = 0;
      let hp = 0;
      let prev = 0;
      let sNoise = 0;
      const invN = (Math.PI * 2) / n;

      for (let i = 0; i < total; i++) {
        const w = r() * 2 - 1;
        low += aLow * (w - low);
        spray += aSpray * (w - spray);
        const m = r() * 2 - 1;
        sNoise += aSurge * (m - sNoise);

        const body = low * 1.25 + (spray - low) * 0.58;
        hp = aHp * (hp + body - prev);
        prev = body;

        if (i >= warmup) {
          const idx = i - warmup;
          const ph = idx * invN;
          const env =
            0.85 +
            0.09 * Math.sin(ph * 2 + p1) +
            0.06 * Math.sin(ph * 3 + p2) +
            sNoise * 0.18;
          out[idx] = hp * env;
        }
      }
    },
    0.25
  );
}

function buildWindBuffer(ctx, rng) {
  return buildSeamlessStereo(
    ctx,
    12.0,
    rng,
    (out, n, fade, warmup, total, sr, ch, r) => {
      const aSurf = lpCoeff(220, sr);
      const aAir = lpCoeff(1350, sr);
      const aHp = hpCoeff(55, sr);
      const p1 = r() * Math.PI * 2 + ch * 1.6;
      const p2 = r() * Math.PI * 2 + ch * 0.9;
      const p3 = r() * Math.PI * 2 + ch * 2.5;
      let surf = 0;
      let air = 0;
      let hp = 0;
      let prev = 0;
      const invN = (Math.PI * 2) / n;

      for (let i = 0; i < total; i++) {
        const w = r() * 2 - 1;
        surf += aSurf * (w - surf);
        air += aAir * (w - air);
        const sig = surf * 0.95 + (air - surf) * 0.45;
        hp = aHp * (hp + sig - prev);
        prev = sig;

        if (i >= warmup) {
          const idx = i - warmup;
          const ph = idx * invN;
          const g1 = 0.5 + 0.5 * Math.sin(ph * 1 + p1);
          const g2 = 0.5 + 0.5 * Math.sin(ph * 2 + p2);
          const g3 = 0.5 + 0.5 * Math.sin(ph * 4 + p3);
          const gust = 0.42 + 0.58 * (0.5 * g1 + 0.35 * g2 + 0.15 * g3);
          out[idx] = hp * gust;
        }
      }
    },
    0.24
  );
}

function buildShortNoise(ctx, rng) {
  const sr = ctx.sampleRate;
  const n = Math.max(64, Math.floor(sr * 3.0));
  const fade = Math.min(Math.floor(sr * 0.12), Math.floor(n * 0.1));
  const buf = ctx.createBuffer(1, n, sr);
  const d = buf.getChannelData(0);
  const tail = new Float32Array(fade);
  for (let i = 0; i < n; i++) d[i] = rng() * 2 - 1;
  for (let i = 0; i < fade; i++) {
    tail[i] = rng() * 2 - 1;
    const p = i / fade;
    d[i] = d[i] * Math.sin(p * Math.PI * 0.5) + tail[i] * Math.cos(p * Math.PI * 0.5);
  }
  return buf;
}

function buildIceStickBuffer(ctx, rng) {
  const sr = ctx.sampleRate;
  const n = Math.max(64, Math.floor(sr * 3.0));
  const buf = ctx.createBuffer(1, n, sr);
  const d = buf.getChannelData(0);
  let pos = Math.floor(sr * 0.01);
  while (pos < n - 64) {
    const amp = (rng() < 0.5 ? -1 : 1) * (0.25 + 0.75 * Math.pow(rng(), 1.6));
    const len = Math.floor(sr * (0.0008 + rng() * 0.0028));
    for (let k = 0; k < len && pos + k < n; k++) {
      d[pos + k] += amp * Math.exp((-k / Math.max(1, len)) * 4.5) * (0.5 + 0.5 * (rng() * 2 - 1));
    }
    const bursty = rng() < 0.65;
    const gapSec = bursty ? 0.005 + rng() * 0.024 : 0.03 + rng() * 0.085;
    pos += Math.max(12, Math.floor(sr * gapSec));
  }
  normalizeBufferRms(buf, 0.28);
  return buf;
}

function buildReverbIR(ctx, durSec, erCount, erMinMs, erMaxMs, hiStartHz, hiEndHz, targetEnergy, rng) {
  const sr = ctx.sampleRate;
  const n = Math.max(256, Math.floor(sr * durSec));
  const buf = ctx.createBuffer(2, n, sr);
  const aHp = hpCoeff(68, sr);
  const erLp = lpCoeff(4200, sr);
  const onsetLen = Math.max(1, Math.floor(sr * (durSec > 1.5 ? 0.032 : 0.014)));

  for (let ch = 0; ch < 2; ch++) {
    const out = buf.getChannelData(ch);
    const erRaw = new Float32Array(n);

    for (let k = 0; k < erCount; k++) {
      const frac = (k + rng() * 0.85) / erCount;
      const ms = erMinMs + Math.pow(frac, 1.35) * (erMaxMs - erMinMs) + (ch === 1 ? rng() * 4.5 : 0);
      const idx = Math.floor((ms * 0.001) * sr);
      if (idx > 2 && idx < n - 4) {
        const sign = rng() < 0.5 ? -1 : 1;
        const amp = sign * (0.48 * Math.pow(1 - frac * 0.75, 1.4)) * (0.65 + 0.35 * rng());
        erRaw[idx] += amp;
        erRaw[idx + 1] += amp * 0.35;
      }
    }

    let erState = 0;
    let tailState = 0;
    let hpState = 0;
    let prev = 0;
    const decayFast = 5.4 / durSec;
    const decaySlow = 2.6 / durSec;

    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const p = i / n;
      erState += erLp * (erRaw[i] - erState);

      const fc = hiStartHz * Math.pow(hiEndHz / hiStartHz, Math.min(1, p * 1.15));
      const aLp = lpCoeff(fc, sr);
      const w = rng() * 2 - 1;
      tailState += aLp * (w - tailState);

      const onset = i < onsetLen ? Math.sin((i / onsetLen) * Math.PI * 0.5) : 1;
      const env = onset * (0.58 * Math.exp(-t * decayFast) + 0.42 * Math.exp(-t * decaySlow));
      const fadeOut = p > 0.9 ? (1 - p) / 0.1 : 1;

      const raw = (erState * 0.72 + tailState * env * 0.42) * fadeOut;
      hpState = aHp * (hpState + raw - prev);
      prev = raw;
      out[i] = hpState;
    }
  }

  let sumSq = 0;
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < d.length; i++) sumSq += d[i] * d[i];
  }
  const energy = Math.sqrt(sumSq * 0.5);
  if (energy > 1e-8) {
    const g = targetEnergy / energy;
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      for (let i = 0; i < d.length; i++) d[i] *= g;
    }
  }
  return buf;
}

function buildBallastWave(ctx) {
  const real = new Float32Array(13);
  const imag = new Float32Array(13);
  const amps = [0, 0.28, 1.0, 0.32, 0.48, 0.11, 0.24, 0.055, 0.11, 0.025, 0.048, 0.012, 0.02];
  for (let k = 1; k < amps.length; k++) {
    const ang = k * 1.17;
    real[k] = amps[k] * Math.cos(ang);
    imag[k] = amps[k] * Math.sin(ang);
  }
  return ctx.createPeriodicWave(real, imag);
}

function getSharedBuffers(ctx) {
  let cached = bufferCache.get(ctx);
  if (cached) return cached;
  const rng = makeRng(0x51a7c3d9 ^ (ctx.sampleRate >>> 0));
  cached = {
    limiterCurve: makeLimiterCurve(0.46),
    irSmall: buildReverbIR(ctx, 0.95, 16, 5, 42, 4600, 900, 0.62, rng),
    irBig: buildReverbIR(ctx, 2.75, 24, 16, 118, 3900, 440, 0.62, rng),
    lap: buildLapBuffer(ctx, rng),
    slide: buildSlideBuffer(ctx, rng),
    air: buildAirBuffer(ctx, rng),
    lava: buildLavaBuffer(ctx, rng),
    fall: buildFallBuffer(ctx, rng),
    wind: buildWindBuffer(ctx, rng),
    noise: buildShortNoise(ctx, rng),
    iceStick: buildIceStickBuffer(ctx, rng),
    ballastWave: buildBallastWave(ctx),
  };
  bufferCache.set(ctx, cached);
  return cached;
}

export function makeAmbience(ctx, out) {
  const dest = out || ctx.destination;
  const sr = ctx.sampleRate;
  const maxFreq = Math.min(18000, sr * 0.45);
  const rng = makeRng(((Math.random() * 0xffffffff) >>> 0) || 0x2468ace1);
  const rand = (lo, hi) => lo + rng() * (hi - lo);
  const freqClamp = (f) => clamp(f, 22, maxFreq);
  const bufs = getSharedBuffers(ctx);

  let stopped = false;
  const timers = new Set();
  const activeCleanups = new Set();

  const st = {
    water: 0,
    slide: 0,
    lit: 0,
    dark: 0,
    ice: 0,
    lava: 0,
    fall: 0,
    big: 0,
    wind: 0,
  };

  let humDipUntil = 0;
  let humDipFactor = 1;

  const now0 = ctx.currentTime;

  const limiter = ctx.createWaveShaper();
  limiter.curve = bufs.limiterCurve;
  limiter.oversample = 'none';

  const masterGain = ctx.createGain();
  masterGain.gain.setValueAtTime(0, now0);
  masterGain.gain.linearRampToValueAtTime(1, now0 + 0.16);
  limiter.connect(masterGain);
  masterGain.connect(dest);

  const revSend = ctx.createGain();
  revSend.gain.setValueAtTime(0.56, now0);

  const revSmall = ctx.createConvolver();
  revSmall.normalize = false;
  revSmall.buffer = bufs.irSmall;
  const revSmallGain = ctx.createGain();
  revSmallGain.gain.setValueAtTime(0.42, now0);

  const revBig = ctx.createConvolver();
  revBig.normalize = false;
  revBig.buffer = bufs.irBig;
  const revBigGain = ctx.createGain();
  revBigGain.gain.setValueAtTime(0.0, now0);

  revSend.connect(revSmall);
  revSend.connect(revBig);
  revSmall.connect(revSmallGain);
  revSmallGain.connect(limiter);
  revBig.connect(revBigGain);
  revBigGain.connect(limiter);

  function startLoop(buf, rate, offset) {
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.playbackRate.setValueAtTime(rate, now0);
    src.start(now0, offset % buf.duration);
    return src;
  }

  const lapSrc = startLoop(bufs.lap, rand(0.96, 1.04), rand(0, bufs.lap.duration));
  const lapGain = ctx.createGain();
  lapGain.gain.setValueAtTime(0, now0);
  lapSrc.connect(lapGain);
  lapGain.connect(limiter);
  lapGain.connect(revSend);

  const slideSrc = startLoop(bufs.slide, rand(0.97, 1.03), rand(0, bufs.slide.duration));
  const slidePipeFilt = ctx.createBiquadFilter();
  slidePipeFilt.type = 'peaking';
  slidePipeFilt.frequency.setValueAtTime(160, now0);
  slidePipeFilt.Q.setValueAtTime(2.6, now0);
  slidePipeFilt.gain.setValueAtTime(8, now0);
  const slideToneFilt = ctx.createBiquadFilter();
  slideToneFilt.type = 'lowpass';
  slideToneFilt.frequency.setValueAtTime(340, now0);
  slideToneFilt.Q.setValueAtTime(0.7, now0);
  const slideGain = ctx.createGain();
  slideGain.gain.setValueAtTime(0, now0);
  slideSrc.connect(slidePipeFilt);
  slidePipeFilt.connect(slideToneFilt);
  slideToneFilt.connect(slideGain);
  slideGain.connect(limiter);
  slideGain.connect(revSend);

  const humOsc = ctx.createOscillator();
  humOsc.setPeriodicWave(bufs.ballastWave);
  humOsc.frequency.setValueAtTime(50 + rand(-0.12, 0.12), now0);
  const humGain = ctx.createGain();
  humGain.gain.setValueAtTime(0, now0);
  humOsc.connect(humGain);
  humGain.connect(limiter);
  humOsc.start(now0);

  const airSrc = startLoop(bufs.air, rand(0.95, 1.05), rand(0, bufs.air.duration));
  const airFilt = ctx.createBiquadFilter();
  airFilt.type = 'lowpass';
  airFilt.frequency.setValueAtTime(195, now0);
  airFilt.Q.setValueAtTime(1.0, now0);
  const airGain = ctx.createGain();
  airGain.gain.setValueAtTime(0.03, now0);
  airSrc.connect(airFilt);
  airFilt.connect(airGain);
  airGain.connect(limiter);
  airGain.connect(revSend);

  const lavaSrc = startLoop(bufs.lava, rand(0.94, 1.06), rand(0, bufs.lava.duration));
  const lavaGain = ctx.createGain();
  lavaGain.gain.setValueAtTime(0, now0);
  lavaSrc.connect(lavaGain);
  lavaGain.connect(limiter);

  const fallSrc = startLoop(bufs.fall, rand(0.95, 1.05), rand(0, bufs.fall.duration));
  const fallFilt = ctx.createBiquadFilter();
  fallFilt.type = 'lowpass';
  fallFilt.frequency.setValueAtTime(600, now0);
  fallFilt.Q.setValueAtTime(0.65, now0);
  const fallGain = ctx.createGain();
  fallGain.gain.setValueAtTime(0, now0);
  fallSrc.connect(fallFilt);
  fallFilt.connect(fallGain);
  fallGain.connect(limiter);
  fallGain.connect(revSend);

  const windSrc = startLoop(bufs.wind, rand(0.96, 1.04), rand(0, bufs.wind.duration));
  const windFilt = ctx.createBiquadFilter();
  windFilt.type = 'lowpass';
  windFilt.frequency.setValueAtTime(520, now0);
  windFilt.Q.setValueAtTime(0.85, now0);
  const windGain = ctx.createGain();
  windGain.gain.setValueAtTime(0, now0);
  windSrc.connect(windFilt);
  windFilt.connect(windGain);
  windGain.connect(limiter);

  const permSources = [lapSrc, slideSrc, humOsc, airSrc, lavaSrc, fallSrc, windSrc];
  const permNodes = [
    limiter,
    masterGain,
    revSend,
    revSmall,
    revSmallGain,
    revBig,
    revBigGain,
    lapSrc,
    lapGain,
    slideSrc,
    slidePipeFilt,
    slideToneFilt,
    slideGain,
    humOsc,
    humGain,
    airSrc,
    airFilt,
    airGain,
    lavaSrc,
    lavaGain,
    fallSrc,
    fallFilt,
    fallGain,
    windSrc,
    windFilt,
    windGain,
  ];

  function makePanner(pan) {
    if (typeof ctx.createStereoPanner === 'function') {
      const p = ctx.createStereoPanner();
      p.pan.setValueAtTime(clamp(pan, -1, 1), ctx.currentTime);
      return p;
    }
    return ctx.createGain();
  }

  function trackOneShot(nodes, sources, endTime) {
    let done = false;
    let tid = 0;
    const cleanup = () => {
      if (done) return;
      done = true;
      if (tid) {
        clearTimeout(tid);
        timers.delete(tid);
        tid = 0;
      }
      activeCleanups.delete(cleanup);
      for (let i = 0; i < sources.length; i++) {
        try {
          sources[i].stop();
        } catch (_) {}
      }
      for (let i = 0; i < nodes.length; i++) {
        try {
          nodes[i].disconnect();
        } catch (_) {}
      }
    };
    activeCleanups.add(cleanup);
    const ms = Math.max(40, Math.ceil((endTime - ctx.currentTime) * 1000) + 90);
    tid = setTimeout(cleanup, ms);
    timers.add(tid);
    if (sources.length > 0) sources[0].onended = cleanup;
    return cleanup;
  }

  function applyParams() {
    if (stopped) return;
    const now = ctx.currentTime;
    const tau = 0.14;

    const slideNorm = clamp(st.slide / 24, 0, 1);
    const indoorWet = 1 - 0.68 * st.wind;
    const roomBig = clamp(st.big * (1 - 0.65 * slideNorm), 0, 1);
    const ang = roomBig * Math.PI * 0.5;

    revSmallGain.gain.setTargetAtTime(Math.cos(ang) * 0.48 * indoorWet, now, 0.22);
    revBigGain.gain.setTargetAtTime(Math.sin(ang) * 0.74 * indoorWet, now, 0.22);

    lapGain.gain.setTargetAtTime(0.14 * Math.pow(st.water, 1.15), now, tau);

    const slideActive = st.slide > 0.15 ? 0.34 * Math.pow(slideNorm, 0.85) : 0;
    slideGain.gain.setTargetAtTime(slideActive, now, 0.11);
    slidePipeFilt.frequency.setTargetAtTime(freqClamp(145 + slideNorm * 245), now, 0.12);
    slidePipeFilt.Q.setTargetAtTime(2.4 + slideNorm * 0.9, now, 0.15);
    slidePipeFilt.gain.setTargetAtTime(7.5 + slideNorm * 3.5, now, 0.15);
    slideToneFilt.frequency.setTargetAtTime(freqClamp(320 * Math.pow(11.8, slideNorm)), now, 0.11);

    const dip = now < humDipUntil ? humDipFactor : 1;
    humGain.gain.setTargetAtTime(0.026 * st.lit * dip, now, 0.045);

    const baseAir = 0.032 * (1 - 0.65 * st.wind);
    const darkAir = 0.17 * Math.pow(st.dark, 1.05);
    const bigAir = 0.055 * st.big * (1 - 0.6 * st.wind);
    const iceAir = 0.024 * st.ice;
    airGain.gain.setTargetAtTime(Math.min(0.24, baseAir + darkAir + bigAir + iceAir), now, 0.2);
    airFilt.frequency.setTargetAtTime(
      freqClamp(215 * Math.pow(0.36, st.dark) * (1 + 0.18 * st.ice)),
      now,
      0.22
    );
    airFilt.Q.setTargetAtTime(0.9 + st.dark * 1.15, now, 0.22);

    lavaGain.gain.setTargetAtTime(0.26 * Math.pow(st.lava, 1.1), now, 0.18);

    fallGain.gain.setTargetAtTime(0.32 * Math.pow(st.fall, 1.08), now, tau);
    fallFilt.frequency.setTargetAtTime(freqClamp(520 * Math.pow(6.6, st.fall)), now, 0.16);

    const gustDrift = 1 + 0.16 * Math.sin(now * 0.23) + 0.09 * Math.sin(now * 0.51);
    windGain.gain.setTargetAtTime(0.29 * Math.pow(st.wind, 1.05), now, 0.18);
    windFilt.frequency.setTargetAtTime(
      freqClamp((380 + 820 * st.wind) * gustDrift),
      now,
      0.2
    );
  }

  function spawnDrip(forcedPan, ampScale) {
    const t0 = ctx.currentTime + 0.008;
    const fStart = rand(560, 1260);
    const fEnd = fStart * rand(0.62, 0.78);
    const dur = rand(0.028, 0.052);
    const amp = rand(0.035, 0.09) * (0.35 + 0.65 * st.water) * (ampScale || 1);
    const end = t0 + dur + 0.045;

    const pan = makePanner(forcedPan !== undefined ? forcedPan : rand(-0.85, 0.85));
    pan.connect(limiter);
    pan.connect(revSend);

    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freqClamp(fStart), t0);
    osc.frequency.exponentialRampToValueAtTime(freqClamp(fEnd), t0 + dur);

    const oGain = ctx.createGain();
    oGain.gain.setValueAtTime(0.0001, t0);
    oGain.gain.linearRampToValueAtTime(amp, t0 + 0.0025);
    oGain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur + 0.018);
    oGain.gain.linearRampToValueAtTime(0, t0 + dur + 0.03);
    osc.connect(oGain);
    oGain.connect(pan);

    const clickSrc = ctx.createBufferSource();
    clickSrc.buffer = bufs.noise;
    const clickFilt = ctx.createBiquadFilter();
    clickFilt.type = 'bandpass';
    clickFilt.frequency.setValueAtTime(freqClamp(rand(1050, 2150)), t0);
    clickFilt.Q.setValueAtTime(2.2, t0);
    const cGain = ctx.createGain();
    cGain.gain.setValueAtTime(0.0001, t0);
    cGain.gain.linearRampToValueAtTime(amp * 0.45, t0 + 0.0018);
    cGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.016);
    cGain.gain.linearRampToValueAtTime(0, t0 + 0.022);
    clickSrc.connect(clickFilt);
    clickFilt.connect(cGain);
    cGain.connect(pan);

    osc.start(t0);
    osc.stop(end);
    clickSrc.start(t0, rand(0, bufs.noise.duration - 0.1));
    clickSrc.stop(end);

    trackOneShot([osc, oGain, clickSrc, clickFilt, cGain, pan], [osc, clickSrc], end);
  }

  function spawnLapSwell() {
    const t0 = ctx.currentTime + 0.01;
    const rise = rand(0.28, 0.58);
    const fall = rand(0.38, 0.78);
    const end = t0 + rise + fall + 0.03;
    const amp = rand(0.028, 0.068) * st.water;

    const src = ctx.createBufferSource();
    src.buffer = bufs.noise;
    src.loop = true;

    const filt = ctx.createBiquadFilter();
    filt.type = 'bandpass';
    const fLow = rand(165, 260);
    const fPeak = rand(310, 560);
    filt.frequency.setValueAtTime(freqClamp(fLow), t0);
    filt.frequency.exponentialRampToValueAtTime(freqClamp(fPeak), t0 + rise);
    filt.frequency.exponentialRampToValueAtTime(freqClamp(fLow * 0.85), t0 + rise + fall);
    filt.Q.setValueAtTime(rand(2.0, 3.0), t0);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(amp, t0 + rise);
    g.gain.linearRampToValueAtTime(0, t0 + rise + fall);

    const pan = makePanner(rand(-0.8, 0.8));
    src.connect(filt);
    filt.connect(g);
    g.connect(pan);
    pan.connect(limiter);
    pan.connect(revSend);

    src.start(t0, rand(0, bufs.noise.duration - 0.2));
    src.stop(end);

    trackOneShot([src, filt, g, pan], [src], end);
  }

  function spawnBallastFlicker() {
    const t0 = ctx.currentTime + 0.01;
    const pulses = Math.floor(rand(2, 5.5));
    const amp = rand(0.012, 0.026) * st.lit;

    const src = ctx.createBufferSource();
    src.buffer = bufs.noise;
    src.loop = true;

    const filt = ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.frequency.setValueAtTime(freqClamp(rand(320, 760)), t0);
    filt.Q.setValueAtTime(3.2, t0);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t0);
    let t = t0;
    for (let i = 0; i < pulses; i++) {
      const onDur = rand(0.014, 0.042);
      const offDur = rand(0.016, 0.055);
      g.gain.linearRampToValueAtTime(amp * rand(0.55, 1.0), t + 0.004);
      g.gain.linearRampToValueAtTime(0, t + onDur);
      t += onDur + offDur;
    }
    const end = t + 0.03;

    humDipUntil = t;
    humDipFactor = rand(0.28, 0.58);
    humGain.gain.setTargetAtTime(0.026 * st.lit * humDipFactor, t0, 0.012);

    const pan = makePanner(rand(-0.45, 0.45));
    src.connect(filt);
    filt.connect(g);
    g.connect(pan);
    pan.connect(limiter);
    pan.connect(revSend);

    src.start(t0, rand(0, bufs.noise.duration - 0.2));
    src.stop(end);

    trackOneShot([src, filt, g, pan], [src], end);
  }

  function spawnStructKnock(forcedPan, ampScale) {
    const t0 = ctx.currentTime + 0.01;
    const scale = (0.45 + 0.45 * st.big + 0.35 * st.dark) * (ampScale || 1);
    const f1 = rand(46, 92) * (1 - 0.2 * st.big);
    const f2 = f1 * rand(2.12, 2.75);
    const d1 = rand(0.2, 0.36);
    const d2 = rand(0.08, 0.15);
    const end = t0 + d1 + 0.06;
    const amp = rand(0.045, 0.095) * scale;

    const pan = makePanner(forcedPan !== undefined ? forcedPan : rand(-0.9, 0.9));
    const dryBleed = ctx.createGain();
    dryBleed.gain.setValueAtTime(0.18, t0);
    pan.connect(revSend);
    pan.connect(dryBleed);
    dryBleed.connect(limiter);

    const o1 = ctx.createOscillator();
    o1.type = 'sine';
    o1.frequency.setValueAtTime(freqClamp(f1 * 1.08), t0);
    o1.frequency.exponentialRampToValueAtTime(freqClamp(f1), t0 + 0.04);
    const g1 = ctx.createGain();
    g1.gain.setValueAtTime(0.0001, t0);
    g1.gain.linearRampToValueAtTime(amp, t0 + 0.005);
    g1.gain.exponentialRampToValueAtTime(0.0001, t0 + d1);
    g1.gain.linearRampToValueAtTime(0, t0 + d1 + 0.02);
    o1.connect(g1);
    g1.connect(pan);

    const o2 = ctx.createOscillator();
    o2.type = 'sine';
    o2.frequency.setValueAtTime(freqClamp(f2), t0);
    const g2 = ctx.createGain();
    g2.gain.setValueAtTime(0.0001, t0);
    g2.gain.linearRampToValueAtTime(amp * 0.42, t0 + 0.004);
    g2.gain.exponentialRampToValueAtTime(0.0001, t0 + d2);
    g2.gain.linearRampToValueAtTime(0, t0 + d2 + 0.02);
    o2.connect(g2);
    g2.connect(pan);

    const thudSrc = ctx.createBufferSource();
    thudSrc.buffer = bufs.noise;
    const thudFilt = ctx.createBiquadFilter();
    thudFilt.type = 'lowpass';
    thudFilt.frequency.setValueAtTime(freqClamp(rand(190, 340)), t0);
    const tg = ctx.createGain();
    tg.gain.setValueAtTime(0.0001, t0);
    tg.gain.linearRampToValueAtTime(amp * 0.75, t0 + 0.004);
    tg.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.035);
    tg.gain.linearRampToValueAtTime(0, t0 + 0.045);
    thudSrc.connect(thudFilt);
    thudFilt.connect(tg);
    tg.connect(pan);

    o1.start(t0);
    o1.stop(end);
    o2.start(t0);
    o2.stop(end);
    thudSrc.start(t0, rand(0, bufs.noise.duration - 0.1));
    thudSrc.stop(end);

    trackOneShot([o1, g1, o2, g2, thudSrc, thudFilt, tg, pan, dryBleed], [o1, o2, thudSrc], end);
  }

  function spawnStructGroan() {
    const t0 = ctx.currentTime + 0.01;
    const rise = rand(0.75, 1.45);
    const fall = rand(1.3, 2.55);
    const dur = rise + fall;
    const end = t0 + dur + 0.04;
    const scale = 0.4 + 0.5 * st.big + 0.45 * st.dark;
    const amp = rand(0.055, 0.11) * scale;

    const src = ctx.createBufferSource();
    src.buffer = bufs.noise;
    src.loop = true;

    const f1 = rand(56, 118) * (1 - 0.18 * st.big);
    const f2 = f1 * rand(1.68, 2.32);

    const bp1 = ctx.createBiquadFilter();
    bp1.type = 'bandpass';
    bp1.frequency.setValueAtTime(freqClamp(f1), t0);
    bp1.frequency.exponentialRampToValueAtTime(freqClamp(f1 * rand(0.84, 0.94)), t0 + dur);
    bp1.Q.setValueAtTime(rand(15, 22), t0);

    const bp2 = ctx.createBiquadFilter();
    bp2.type = 'bandpass';
    bp2.frequency.setValueAtTime(freqClamp(f2), t0);
    bp2.frequency.exponentialRampToValueAtTime(freqClamp(f2 * rand(0.82, 0.93)), t0 + dur);
    bp2.Q.setValueAtTime(rand(16, 24), t0);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(amp, t0 + rise);
    g.gain.linearRampToValueAtTime(0, t0 + dur);

    const pan = makePanner(rand(-0.85, 0.85));
    const dryBleed = ctx.createGain();
    dryBleed.gain.setValueAtTime(0.14, t0);

    src.connect(bp1);
    src.connect(bp2);
    bp1.connect(g);
    bp2.connect(g);
    g.connect(pan);
    pan.connect(revSend);
    pan.connect(dryBleed);
    dryBleed.connect(limiter);

    src.start(t0, rand(0, bufs.noise.duration - 0.2));
    src.stop(end);

    trackOneShot([src, bp1, bp2, g, pan, dryBleed], [src], end);
  }

  function spawnIceCreak() {
    const t0 = ctx.currentTime + 0.01;
    const rise = rand(0.14, 0.42);
    const fall = rand(0.28, 0.82);
    const dur = rise + fall;
    const end = t0 + dur + 0.03;
    const amp = rand(0.055, 0.13) * st.ice;

    const src = ctx.createBufferSource();
    src.buffer = bufs.iceStick;
    src.loop = true;
    src.playbackRate.setValueAtTime(rand(0.58, 1.32), t0);

    const filt = ctx.createBiquadFilter();
    filt.type = 'bandpass';
    const f0 = rand(210, 560);
    filt.frequency.setValueAtTime(freqClamp(f0), t0);
    filt.frequency.exponentialRampToValueAtTime(freqClamp(f0 * rand(0.68, 1.18)), t0 + dur);
    filt.Q.setValueAtTime(rand(6.5, 13.0), t0);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(amp, t0 + rise);
    g.gain.linearRampToValueAtTime(0, t0 + dur);

    const pan = makePanner(rand(-0.85, 0.85));
    src.connect(filt);
    filt.connect(g);
    g.connect(pan);
    pan.connect(limiter);
    pan.connect(revSend);

    src.start(t0, rand(0, bufs.iceStick.duration - 0.2));
    src.stop(end);

    trackOneShot([src, filt, g, pan], [src], end);
  }

  function spawnIceCrack() {
    const t0 = ctx.currentTime + 0.01;
    const boomDur = rand(0.16, 0.26);
    const end = t0 + boomDur + 0.05;
    const amp = rand(0.06, 0.125) * st.ice;

    const pan = makePanner(rand(-0.85, 0.85));
    pan.connect(limiter);
    pan.connect(revSend);

    const boom = ctx.createOscillator();
    boom.type = 'sine';
    boom.frequency.setValueAtTime(freqClamp(rand(115, 175)), t0);
    boom.frequency.exponentialRampToValueAtTime(freqClamp(rand(42, 64)), t0 + boomDur);
    const bg = ctx.createGain();
    bg.gain.setValueAtTime(0.0001, t0);
    bg.gain.linearRampToValueAtTime(amp * 0.85, t0 + 0.003);
    bg.gain.exponentialRampToValueAtTime(0.0001, t0 + boomDur);
    bg.gain.linearRampToValueAtTime(0, t0 + boomDur + 0.02);
    boom.connect(bg);
    bg.connect(pan);

    const snapSrc = ctx.createBufferSource();
    snapSrc.buffer = bufs.noise;
    const snapFilt = ctx.createBiquadFilter();
    snapFilt.type = 'bandpass';
    snapFilt.frequency.setValueAtTime(freqClamp(rand(650, 1750)), t0);
    snapFilt.Q.setValueAtTime(1.4, t0);
    const sg = ctx.createGain();
    sg.gain.setValueAtTime(0.0001, t0);
    sg.gain.linearRampToValueAtTime(amp * 0.72, t0 + 0.002);
    sg.gain.exponentialRampToValueAtTime(0.0001, t0 + rand(0.028, 0.055));
    const tickAt = t0 + rand(0.065, 0.11);
    sg.gain.setValueAtTime(0.0001, tickAt);
    sg.gain.linearRampToValueAtTime(amp * 0.28, tickAt + 0.002);
    sg.gain.exponentialRampToValueAtTime(0.0001, tickAt + 0.022);
    sg.gain.linearRampToValueAtTime(0, tickAt + 0.03);
    snapSrc.connect(snapFilt);
    snapFilt.connect(sg);
    sg.connect(pan);

    boom.start(t0);
    boom.stop(end);
    snapSrc.start(t0, rand(0, bufs.noise.duration - 0.3));
    snapSrc.stop(end);

    trackOneShot([boom, bg, snapSrc, snapFilt, sg, pan], [boom, snapSrc], end);
  }

  function spawnLavaBubble() {
    const t0 = ctx.currentTime + 0.01;
    const swell = rand(0.055, 0.095);
    const pop = rand(0.085, 0.155);
    const dur = swell + pop;
    const end = t0 + dur + 0.04;
    const amp = rand(0.055, 0.115) * st.lava;

    const pan = makePanner(rand(-0.85, 0.85));
    pan.connect(limiter);
    pan.connect(revSend);

    const fBase = rand(66, 126);
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freqClamp(fBase), t0);
    osc.frequency.exponentialRampToValueAtTime(freqClamp(fBase * rand(1.18, 1.38)), t0 + swell);
    osc.frequency.exponentialRampToValueAtTime(freqClamp(fBase * rand(0.55, 0.72)), t0 + dur);

    const og = ctx.createGain();
    og.gain.setValueAtTime(0.0001, t0);
    og.gain.linearRampToValueAtTime(amp, t0 + swell * 0.85);
    og.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    og.gain.linearRampToValueAtTime(0, t0 + dur + 0.02);
    osc.connect(og);
    og.connect(pan);

    const burstSrc = ctx.createBufferSource();
    burstSrc.buffer = bufs.noise;
    const burstFilt = ctx.createBiquadFilter();
    burstFilt.type = 'bandpass';
    burstFilt.frequency.setValueAtTime(freqClamp(rand(220, 560)), t0);
    burstFilt.Q.setValueAtTime(2.2, t0);

    const bg = ctx.createGain();
    bg.gain.setValueAtTime(0, t0);
    bg.gain.setValueAtTime(0.0001, t0 + swell * 0.6);
    bg.gain.linearRampToValueAtTime(amp * 0.55, t0 + swell + 0.012);
    bg.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    bg.gain.linearRampToValueAtTime(0, t0 + dur + 0.02);
    burstSrc.connect(burstFilt);
    burstFilt.connect(bg);
    bg.connect(pan);

    osc.start(t0);
    osc.stop(end);
    burstSrc.start(t0, rand(0, bufs.noise.duration - 0.3));
    burstSrc.stop(end);

    trackOneShot([osc, og, burstSrc, burstFilt, bg, pan], [osc, burstSrc], end);
  }

  function spawnLavaCrackle() {
    const t0 = ctx.currentTime + 0.008;
    const decay = rand(0.007, 0.018);
    const end = t0 + decay + 0.02;
    const amp = rand(0.016, 0.044) * st.lava;

    const src = ctx.createBufferSource();
    src.buffer = bufs.noise;
    const filt = ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.frequency.setValueAtTime(freqClamp(rand(1450, 3400)), t0);
    filt.Q.setValueAtTime(1.8, t0);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(amp, t0 + 0.0012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + decay);
    g.gain.linearRampToValueAtTime(0, t0 + decay + 0.006);

    const pan = makePanner(rand(-0.9, 0.9));
    src.connect(filt);
    filt.connect(g);
    g.connect(pan);
    pan.connect(limiter);
    pan.connect(revSend);

    src.start(t0, rand(0, bufs.noise.duration - 0.1));
    src.stop(end);

    trackOneShot([src, filt, g, pan], [src], end);
  }

  function startStream(initialMs, stepFn) {
    let tid = 0;
    const tick = () => {
      timers.delete(tid);
      if (stopped) return;
      let delayMs = 600;
      if (ctx.state === 'running') {
        delayMs = stepFn();
      }
      if (stopped) return;
      tid = setTimeout(tick, Math.max(80, Math.round(delayMs)));
      timers.add(tid);
    };
    tid = setTimeout(tick, Math.max(80, Math.round(initialMs)));
    timers.add(tid);
  }

  function expDelay(meanSec, minSec, maxSec) {
    const d = -Math.log(Math.max(0.04, rng())) * meanSec;
    return clamp(d, minSec, maxSec) * 1000;
  }

  let dripFollowPan = 0;
  let dripFollowPending = false;
  startStream(rand(350, 1100), () => {
    if (st.water < 0.04) {
      dripFollowPending = false;
      return rand(400, 750);
    }
    if (dripFollowPending) {
      dripFollowPending = false;
      spawnDrip(dripFollowPan + rand(-0.06, 0.06), rand(0.55, 0.85));
      const mean = 2.5 - st.water * 1.65;
      return expDelay(mean, 0.35, 4.4);
    }
    const p = rand(-0.85, 0.85);
    spawnDrip(p, 1);
    if (rng() < 0.22) {
      dripFollowPan = p;
      dripFollowPending = true;
      return rand(130, 290);
    }
    const mean = 2.5 - st.water * 1.65;
    return expDelay(mean, 0.28, 4.4);
  });

  startStream(rand(600, 1600), () => {
    if (st.water < 0.08) return rand(450, 800);
    spawnLapSwell();
    return expDelay(3.4 - st.water * 1.5, 1.2, 5.2);
  });

  startStream(rand(1200, 3500), () => {
    if (st.lit < 0.12) return rand(500, 900);
    spawnBallastFlicker();
    return expDelay(8.5 - st.lit * 2.5, 2.8, 16.0);
  });

  let knockFollowPan = 0;
  let knockFollowPending = false;
  startStream(rand(4000, 11000), () => {
    const presence = (1 - st.wind) * (0.35 + 0.45 * st.big + 0.45 * st.dark);
    if (presence < 0.16) {
      knockFollowPending = false;
      return rand(900, 1500);
    }
    if (knockFollowPending) {
      knockFollowPending = false;
      spawnStructKnock(knockFollowPan + rand(-0.08, 0.08), rand(0.48, 0.78));
      return expDelay(18.5 - presence * 6.5, 7.0, 28.0);
    }
    if (rng() < 0.5) {
      const p = rand(-0.85, 0.85);
      spawnStructKnock(p, 1);
      if (rng() < 0.3) {
        knockFollowPan = p;
        knockFollowPending = true;
        return rand(360, 860);
      }
    } else {
      spawnStructGroan();
    }
    return expDelay(18.5 - presence * 6.5, 7.5, 28.0);
  });

  startStream(rand(500, 1500), () => {
    if (st.ice < 0.06) return rand(400, 750);
    if (rng() < 0.66) {
      spawnIceCreak();
    } else {
      spawnIceCrack();
    }
    return expDelay(5.2 - st.ice * 2.8, 1.1, 8.5);
  });

  startStream(rand(450, 1200), () => {
    if (st.lava < 0.06) return rand(400, 750);
    spawnLavaBubble();
    return expDelay(2.4 - st.lava * 1.25, 0.55, 3.8);
  });

  startStream(rand(300, 850), () => {
    if (st.lava < 0.08) return rand(400, 750);
    spawnLavaCrackle();
    return expDelay(0.95 - st.lava * 0.55, 0.14, 1.8);
  });

  applyParams();

  return {
    set(s) {
      if (stopped || !s || typeof s !== 'object') return;
      if (s.water !== undefined) st.water = clamp(Number(s.water), 0, 1);
      if (s.slide !== undefined) st.slide = clamp(Number(s.slide), 0, 24);
      if (s.lit !== undefined) st.lit = clamp(Number(s.lit), 0, 1);
      if (s.dark !== undefined) st.dark = clamp(Number(s.dark), 0, 1);
      if (s.ice !== undefined) st.ice = clamp(Number(s.ice), 0, 1);
      if (s.lava !== undefined) st.lava = clamp(Number(s.lava), 0, 1);
      if (s.fall !== undefined) st.fall = clamp(Number(s.fall), 0, 1);
      if (s.big !== undefined) st.big = clamp(Number(s.big), 0, 1);
      if (s.wind !== undefined) st.wind = clamp(Number(s.wind), 0, 1);
      applyParams();
    },
    stop() {
      if (stopped) return;
      stopped = true;
      for (const id of timers) clearTimeout(id);
      timers.clear();

      const now = ctx.currentTime;
      try {
        masterGain.gain.cancelScheduledValues(now);
        masterGain.gain.setValueAtTime(masterGain.gain.value, now);
        masterGain.gain.linearRampToValueAtTime(0, now + 0.075);
      } catch (_) {}

      setTimeout(() => {
        for (const fn of Array.from(activeCleanups)) fn();
        activeCleanups.clear();
        for (let i = 0; i < permSources.length; i++) {
          try {
            permSources[i].stop();
          } catch (_) {}
        }
        for (let i = 0; i < permNodes.length; i++) {
          try {
            permNodes[i].disconnect();
          } catch (_) {}
        }
      }, 95);
    },
  };
}
