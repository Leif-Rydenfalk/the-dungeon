// The sound of the place: Harmony procedural adaptive music, spatial SFX & ambience (harmony-audio@0.5.0, music.ce-net.com),
// physically based PBR wall ray-traced 3D room-sound reverb, ducking buses, and console mastering ceiling.
import { createGameSfx, createMasterCeiling } from 'harmony-audio/game-sfx';
import { createGameAmbience, createBufferMaker } from 'harmony-audio/game-ambience';
import { analyzeRaytracedProbe } from 'harmony-audio/acoustics';
import { Room } from './room-sound/index.js';

const clamp = (v, a = 0, b = 1) => (Number.isFinite(v) ? (v < a ? a : v > b ? b : v) : a);

let A, master, ceiling, roomSpace, amb, ambDuck, tones, music, musicDuck, musicGain;
let moodNow = {};
let manualSpace = false, wantedSpace = [10, 0];

export let muted = false;
export const mood = { boss: 0, bossRage: 0, dark: 0, sky: 0 };

// Three pre-rendered room impulse responses: small dry room (3 m), tiled hall (~16 m), endless shaft (90 m).
const SPACES = [
  ['small', 0.38, 0.52],
  ['hall',  1.45, 0.85],
  ['shaft', 3.80, 1.05],
];
const LEGACY_SPACE = {
  pipe: [4, 0],
  room: [6, 0.05],
  hall: [18, 0],
  huge: [68, 0],
};

// Cache the 3 default IR buffer promises per AudioContext so they are pre-rendered at most once.
const irCache = new WeakMap();
const getIRs = (ctx, make, isDefault) => {
  if (isDefault && irCache.has(ctx)) return irCache.get(ctx);
  const ps = SPACES.map(([, decay]) => make('ir', decay, ctx.sampleRate));
  if (isDefault) irCache.set(ctx, ps);
  return ps;
};

// Equal-power 3-IR room reverb + 3D ray-traced room-sound Room that glides smoothly without clicks.
export function makeSpace(ctx, make) {
  const isDefault = !make;
  const build = make || createBufferMaker(ctx);
  const input = ctx.createGain();
  const output = ctx.createGain();
  // the room as the rays measured it: the sound itself, the first echoes from the walls, and a tail that fits
  let real = null; try { real = new Room(ctx); input.connect(real.input); real.output.connect(output); } catch { real = null; }
  if (!real) input.connect(output); // dry path

  // Shared wet conditioning: 55 Hz anti-mud highpass + soft/distance high-frequency absorption lowpass
  const wetSum = ctx.createGain();
  const wetHP = ctx.createBiquadFilter();
  wetHP.type = 'highpass';
  wetHP.frequency.value = 55;
  wetHP.Q.value = 0.7;

  const wetLP = ctx.createBiquadFilter();
  wetLP.type = 'lowpass';
  wetLP.frequency.value = 4600;
  wetLP.Q.value = 0.7;

  wetSum.connect(wetHP).connect(wetLP).connect(output);

  const irs = getIRs(ctx, build, isDefault);
  const taps = SPACES.map(([, , gain], i) => {
    const conv = ctx.createConvolver();
    const g = ctx.createGain();
    g.gain.value = 0;
    irs[i].then(b => { conv.buffer = b; }).catch(() => {});
    input.connect(conv).connect(g).connect(wetSum);
    return { g, base: gain };
  });

  let curSize = NaN, curSoft = NaN;

  const set = (sizeOrKey, soft = 0, immediate = false) => {
    let sz, sf;
    if (typeof sizeOrKey === 'string') {
      const m = LEGACY_SPACE[sizeOrKey] || LEGACY_SPACE.room;
      sz = m[0];
      sf = soft ? clamp(soft) : m[1];
    } else {
      sz = clamp(Number(sizeOrKey), 3, 90);
      sf = clamp(Number(soft), 0, 1);
    }

    if (!immediate && Math.abs(sz - curSize) < 0.08 && Math.abs(sf - curSoft) < 0.005) return;
    curSize = sz;
    curSoft = sf;

    const u = Math.log(sz / 3) / Math.log(30);
    const uEff = clamp(u * (1 - 0.55 * sf));
    const absorb = 1 - 0.72 * sf;

    let w0 = 0, w1 = 0, w2 = 0;
    if (uEff <= 0.5) {
      const p = uEff * 2;
      w0 = Math.cos(p * Math.PI * 0.5);
      w1 = Math.sin(p * Math.PI * 0.5);
    } else {
      const p = (uEff - 0.5) * 2;
      w1 = Math.cos(p * Math.PI * 0.5);
      w2 = Math.sin(p * Math.PI * 0.5);
    }

    const weights = [w0, w1, w2];
    const baseCut = 6200 * Math.pow(2800 / 6200, u);
    const cut = clamp(baseCut * Math.pow(0.16, sf), 520, 6800);
    const now = ctx.currentTime;
    const tau = 0.45;

    for (let i = 0; i < 3; i++) {
      const target = clamp(weights[i] * taps[i].base * absorb, 0, 1.2);
      if (immediate) taps[i].g.gain.setValueAtTime(target, now);
      else taps[i].g.gain.setTargetAtTime(target, now, tau);
    }
    if (immediate) wetLP.frequency.setValueAtTime(cut, now);
    else wetLP.frequency.setTargetAtTime(cut, now, tau);
  };

  // 6-tap physically based PBR early-reflection bank (per-wall ray-traced delay d/343, stereo pan, PBR HF cutoff & metallic Q)
  const pbrScratch = { roomSize: 16, absorb: 0.1, enclosure: 0.7, open: 0, hfCutHz: 6200, metalRing: 0, brightness: 0.7, taps: [] };
  const pbrTaps = [];
  if (ctx.createDelay) {
    for (let i = 0; i < 6; i++) {
      const d = ctx.createDelay(0.25);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 6000;
      lp.Q.value = 0.7;
      const g = ctx.createGain();
      g.gain.value = 0;
      const pan = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
      input.connect(d).connect(lp).connect(g);
      if (pan) { g.connect(pan); pan.connect(output); }
      else g.connect(output);
      pbrTaps.push({ d, lp, g, pan });
    }
  }

  set(10, 0, true);
  const hear = (p, right) => {
    if (!real) return false;
    const now = ctx.currentTime;
    for (const q of taps) q.g.gain.setTargetAtTime(0, now, 0.45);
    curSize = NaN;
    real.set(p, { right });
    // Drive per-wall PBR material early reflections from Harmony's ray-traced acoustics analyzer
    const prof = analyzeRaytracedProbe(p, right, pbrScratch);
    for (let i = 0; i < pbrTaps.length; i++) {
      const q = pbrTaps[i];
      const tap = prof.taps[i];
      if (tap && tap.gain > 0.01) {
        q.d.delayTime.setTargetAtTime(clamp(tap.dt, 0.004, 0.24), now, 0.18);
        q.lp.frequency.setTargetAtTime(clamp(tap.hfCut, 800, 12500), now, 0.20);
        q.lp.Q.setTargetAtTime(tap.metal > 0.25 ? 0.7 + tap.metal * 2.0 : 0.7, now, 0.20);
        q.g.gain.setTargetAtTime(clamp(tap.gain * 0.30, 0, 0.42), now, 0.22);
        if (q.pan) q.pan.pan.setTargetAtTime(clamp(tap.pan, -0.92, 0.92), now, 0.20);
      } else {
        q.g.gain.setTargetAtTime(0, now, 0.25);
      }
    }
    return true;
  };
  const guess = (...a) => {
    const n = ctx.currentTime;
    if (real) { real.wet.gain.setTargetAtTime(0, n, 0.45); for (const q of real.taps) q.g.gain.setTargetAtTime(0, n, 0.45); }
    for (const q of pbrTaps) q.g.gain.setTargetAtTime(0, n, 0.35);
    set(...a);
  };
  return { input, output, set: guess, hear };
}

// Public room reverb control: size in metres (3..90), soft (0..1) for carpet, hay, grass.
// Passing null releases manual override back to ambience()-driven automatic sizing.
export function space(size, soft = 0) {
  if (size == null) {
    manualSpace = false;
    return;
  }
  const sz = clamp(Number(size), 3, 90);
  const sf = clamp(Number(soft), 0, 1);
  manualSpace = true;
  wantedSpace = [sz, sf];
  roomSpace?.set(sz, sf);
}

// Ducking rules: [ambienceDip, musicDip, holdSec, releaseTau, sqrtCurveForQuietCues]
const DUCK = {
  boom:           [0.68, 0.56, 0.36, 0.65, 0],
  slam:           [0.58, 0.46, 0.28, 0.56, 0],
  dark:           [0.64, 0.50, 0.55, 0.85, 0],
  roar:           [0.54, 0.42, 0.48, 0.68, 0],
  boss_telegraph: [0.38, 0.30, 0.42, 0.52, 0],
  hscream:        [0.62, 0.50, 0.52, 0.72, 0],
  die:            [0.56, 0.46, 0.40, 0.70, 0],
  won:            [0.42, 0.24, 0.40, 0.70, 0],
  gun1:           [0.54, 0.40, 0.20, 0.46, 0],
  gun3:           [0.56, 0.42, 0.22, 0.48, 0],
  gun0:           [0.36, 0.26, 0.14, 0.36, 0],
  gun2:           [0.34, 0.24, 0.12, 0.32, 0],
  splash:         [0.38, 0.24, 0.18, 0.42, 0],
  slide_enter:    [0.34, 0.22, 0.18, 0.38, 0],
  slide_exit:     [0.44, 0.28, 0.24, 0.48, 0],
  submerge:       [0.36, 0.24, 0.22, 0.42, 0],
  swim_stroke:    [0.14, 0.08, 0.10, 0.26, 0],
  swim_breath:    [0.24, 0.14, 0.16, 0.32, 0],
  melee_hit:      [0.32, 0.22, 0.12, 0.32, 0],
  crit:           [0.26, 0.18, 0.10, 0.28, 0],
  hurt:           [0.28, 0.20, 0.12, 0.34, 0],
  sizzle:         [0.26, 0.18, 0.16, 0.36, 0],
  lava_hiss:      [0.20, 0.14, 0.18, 0.36, 0],
  steam_burst:    [0.26, 0.18, 0.22, 0.42, 0],
  ricochet:       [0.16, 0.10, 0.08, 0.24, 0],
  bullet_water:   [0.18, 0.12, 0.10, 0.26, 0],
  dash:           [0.16, 0.12, 0.08, 0.24, 0],
  portal_hum:     [0.24, 0.18, 0.30, 0.48, 0],
  ability_unlock: [0.34, 0.26, 0.35, 0.55, 0],
  mdie:           [0.24, 0.16, 0.12, 0.32, 0],
  growl:          [0.30, 0.22, 0.22, 0.40, 0],
  saw:            [0.24, 0.18, 0.14, 0.32, 0],
  land:           [0.18, 0.12, 0.08, 0.26, 0],
  hbreath:        [0.34, 0.30, 0.65, 0.55, 1],
  hstep:          [0.28, 0.22, 0.18, 0.35, 1],
  beat:           [0.18, 0.16, 0.14, 0.28, 1],
  creak:          [0.22, 0.16, 0.24, 0.38, 1],
  door_open:      [0.22, 0.16, 0.24, 0.38, 1],
  door_close:     [0.26, 0.18, 0.24, 0.40, 1],
  distant_door_thud: [0.18, 0.12, 0.18, 0.36, 1],
  chest:          [0.18, 0.14, 0.22, 0.35, 1],
  door:           [0.22, 0.16, 0.24, 0.38, 1],
};

const ambDuckState = { target: 1, until: 0, base: 1 };
const musDuckState = { target: 1, until: 0, base: 1 };

function holdParam(p, t) {
  if (p.cancelAndHoldAtTime) p.cancelAndHoldAtTime(t);
  else {
    const v = p.value;
    p.cancelScheduledValues(t);
    p.setValueAtTime(v, t);
  }
}

function applyDuck(node, st, dip, hold, rel) {
  if (!node || !A || dip <= 0.005) return;
  const now = A.currentTime;
  let target = clamp(st.base * (1 - dip), 0.14, 1);
  let end = now + hold;
  if (now < st.until) {
    target = Math.min(st.target, target);
    end = Math.max(st.until, end);
  }
  st.target = target;
  st.until = end;
  holdParam(node.gain, now);
  node.gain.setTargetAtTime(target, now, 0.014);
  node.gain.setTargetAtTime(st.base, end, rel);
}

function setAmbBase(base) {
  if (!ambDuck || !A || Math.abs(base - ambDuckState.base) < 0.005) return;
  ambDuckState.base = base;
  const now = A.currentTime;
  if (now >= ambDuckState.until) {
    ambDuck.gain.setTargetAtTime(base, now, 0.85);
  } else {
    ambDuck.gain.setTargetAtTime(base, ambDuckState.until, 0.65);
  }
}

function isMobileOrWeak() {
  if (typeof navigator === 'undefined') return false;
  const touch = typeof matchMedia === 'function' && (matchMedia('(pointer:coarse)').matches || navigator.maxTouchPoints > 1);
  const cores = navigator.hardwareConcurrency || 4;
  return touch || cores <= 4;
}

// ready() sets everything up in silence behind the start screen; start() only opens the door
export function start() {
  ready();
  resumeAudio();
}
function resumeAudio() {
  if (!A || muted || A.state === 'running' || A.state === 'closed') return;
  A.resume().catch(() => {}); // iOS / Safari may require another gesture after interruption.
}

export function ready() {
  if (A) return;
  const C = globalThis.AudioContext || globalThis.webkitAudioContext;
  if (!C) return;
  try { A = new C({ latencyHint: 'interactive' }); }
  catch { try { A = new C(); } catch { return; } }
  if (typeof addEventListener === 'function') {
    addEventListener('pageshow', resumeAudio);
    addEventListener('pointerdown', resumeAudio, { passive: true });
    addEventListener('keydown', resumeAudio);
  }
  if (typeof document !== 'undefined' && document.addEventListener) {
    document.addEventListener('visibilitychange', () => { if (!document.hidden) resumeAudio(); });
  }

  // Harmony studio console mastering + safety ceiling chain
  ceiling = createMasterCeiling(A, { gain: muted ? 0 : 0.88 });
  master = ceiling.input;
  ceiling.output.connect(A.destination);

  // Room reverb bus (SFX + spatial drips): routed through 3D ray-traced room-sound Room
  roomSpace = makeSpace(A);
  if (manualSpace) roomSpace.set(wantedSpace[0], wantedSpace[1], true);
  roomSpace.output.connect(master);

  // Ambience ducking bus
  ambDuck = A.createGain();
  ambDuck.gain.value = 1;
  ambDuck.connect(master);

  try { amb = createGameAmbience(A, ambDuck, roomSpace.input); } catch (e) { console.warn('ambience', e); }
  try {
    tones = createGameSfx(A, roomSpace.input, master, {
      maxVoices: isMobileOrWeak() ? 14 : 24,
    });
  } catch (e) { console.warn('tones', e); }
}

// Adaptive Harmony procedural music (Dream, Deep, Nightmare, Boss rage, and Sky).
let asked = false;
async function needMusic() {
  if (asked || !A) return;
  asked = true;
  try {
    const m = await import('./music.js');
    musicDuck = A.createGain();
    musicDuck.gain.value = 1;
    musicGain = A.createGain();
    musicGain.gain.value = 0.22;
    musicGain.connect(musicDuck).connect(master);
    music = m.createGameMusic(A, musicGain, {
      maxVoices: isMobileOrWeak() ? 10 : 18,
    });
    if (muted) music.setMuted?.(true);
    moodNow = {};
  } catch (e) { console.warn('music', e); }
}

export function setListener(pos, right) {
  tones?.setListener?.(pos, right);
}

export function stinger(kind, opts) {
  if (A?.state !== 'running' || muted) return false;
  return music?.triggerStinger?.(kind, opts) || false;
}

export const mute = () => {
  muted = !muted;
  if (!muted) resumeAudio();
  if (master && A) master.gain.setTargetAtTime(muted ? 0 : 0.88, A.currentTime, 0.05);
  music?.setMuted?.(muted);
  return muted;
};

export const sfx = (n, v = 1, from) => {
  const vol = clamp(v, 0, 1);
  if (A?.state !== 'running' || muted || vol <= 0.012) return;
  const d = DUCK[n];
  if (d) {
    const scale = d[4] ? Math.sqrt(vol) : vol;
    applyDuck(ambDuck, ambDuckState, d[0] * scale, d[2], d[3]);
    applyDuck(musicDuck, musDuckState, d[1] * scale, d[2], d[3]);
  }
  if (n === 'won') music?.triggerStinger?.('victory', { volume: vol });
  else if (n === 'lvl') music?.triggerStinger?.('level_unlock', { volume: vol });
  else if (n === 'relic' || n === 'ability_unlock') music?.triggerStinger?.('discovery', { volume: vol * 0.85 });
  try { tones?.play(n, vol, from); } catch {}
};

// s: what is around the player, a few times a second
export function ambience(s) {
  if (A?.state !== 'running' || !s || typeof s !== 'object') return;
  try {
    if (s.listenerPos) {
      tones?.setListener?.(s.listenerPos, s.listenerRight || s.right);
    }
    const levelDark = clamp(mood.dark);
    const inDark = s.dark !== undefined ? Math.max(clamp(s.dark), levelDark * (1 - clamp(s.lit))) : levelDark;
    const state = inDark !== s.dark ? { ...s, dark: inDark } : s;
    amb?.set(state);
    tones?.setUnderwater?.(state.submerged ? 1 : 0);

    if (!manualSpace && roomSpace) {
      const slideSpeed = Math.max(0, Number(s.slide) || 0);
      const isOpen = s.open !== undefined
        ? clamp(typeof s.open === 'boolean' ? (s.open ? 1 : 0) : Number(s.open))
        : s.slideOpen !== undefined
          ? clamp(typeof s.slideOpen === 'boolean' ? (s.slideOpen ? 1 : 0) : Number(s.slideOpen))
          : s.closed !== undefined
            ? 1 - clamp(typeof s.closed === 'boolean' ? (s.closed ? 1 : 0) : Number(s.closed))
            : s.pipe !== undefined
              ? 1 - clamp(typeof s.pipe === 'boolean' ? (s.pipe ? 1 : 0) : Number(s.pipe))
              : clamp(s.wind);

      if (s.probe && roomSpace.hear(s.probe, s.right)) {
        // physically based PBR wall ray-traced acoustics fed to both room-sound Room & Harmony SFX chamber echoes!
        tones?.setAcousticProfile?.(s.probe, s.right);
      } else if (s.size !== undefined) {
        roomSpace.set(s.size, s.soft ?? 0);
        tones?.setAcousticProfile?.(null);
        tones?.setRoomSize?.(s.size, s.soft ?? 0);
      } else if (slideSpeed > 0.02 && isOpen < 0.5) {
        roomSpace.set(4, 0);
        tones?.setAcousticProfile?.(null);
        tones?.setRoomSize?.(4, 0);
      } else {
        const sz = 3 * Math.pow(30, clamp(s.big));
        const sf = s.soft !== undefined ? clamp(s.soft) : clamp(s.wind) * 0.65;
        roomSpace.set(sz, sf);
        tones?.setAcousticProfile?.(null);
        tones?.setRoomSize?.(sz, sf);
      }
    }

    const dramatic = mood.boss > 0.05 || mood.sky > 0.05;
    setAmbBase(dramatic ? 0.78 : 0.94);
    needMusic();
    if (musicGain && A) {
      const targetMusicGain = mood.boss > 0.05 ? 0.30 : mood.sky > 0.05 ? 0.28 : 0.19;
      musicGain.gain.setTargetAtTime(targetMusicGain, A.currentTime, 0.9);
    }
    const m = {
      lit: Math.round(clamp(s.lit ?? 0.5) * 20) / 20,
      dark: Math.round(clamp(inDark) * 20) / 20,
      ice: Math.round(clamp(s.ice ?? 0) * 20) / 20,
      lava: Math.round(clamp(s.lava ?? 0) * 20) / 20,
      boss: Math.round(clamp(mood.boss) * 20) / 20,
      bossRage: Math.round(clamp(mood.bossRage ?? mood.boss) * 20) / 20,
      sky: Math.round(clamp(mood.sky) * 20) / 20,
      nightmare: s.nightmare ? 1 : 0,
      roomSize: Math.round(clamp(s.big ?? 0.5) * 20) / 20,
      depth: Math.round(clamp(s.depth ?? 0) * 20) / 20,
    };
    const k = JSON.stringify(m);
    if (music && moodNow.k !== k) {
      moodNow.k = k;
      music.setMood(m);
    }
  } catch {}
}
