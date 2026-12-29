// The sound of the place: Harmony 0.6.0 Physically Based PBR Stereo Convolution Reverb,
// Multi-Band Wall Transmission Occlusion, 116-Feature Composable Room/Water Ambience,
// Automatic Weapon-Ducking Sidechain, Spatial SFX & Adaptive Music (harmony-audio@0.6.0, music.ce-net.com).
import { createGameSfx, createMasterCeiling } from 'harmony-audio/game-sfx';
import {
  createGameAmbience,
  createBufferMaker,
  AMBIENCE_FEATURES,
  evaluateAmbienceFeatures,
} from 'harmony-audio/game-ambience';
import { analyzeRaytracedProbe } from 'harmony-audio/acoustics';
import {
  DUNGEON_PBR_MATERIAL_MAP,
  resolvePbrMaterial,
  solveRoomAcoustics,
  createPbrConvolverRig,
  computeOcclusion,
} from 'harmony-audio/pbr-acoustics';

export {
  DUNGEON_PBR_MATERIAL_MAP,
  resolvePbrMaterial,
  solveRoomAcoustics,
  computeOcclusion,
  AMBIENCE_FEATURES,
  evaluateAmbienceFeatures,
};

const clamp = (v, a = 0, b = 1) => (Number.isFinite(v) ? (v < a ? a : v > b ? b : v) : a);

let A, master, ceiling, roomSpace, amb, ambDuck, tones, music, musicDuck, musicGain;
let moodNow = {};
let manualSpace = false, wantedSpace = [10, 0];
let compactOverride = null;
let worldCellSampler = null;
let lastListenerPos = null;
let lastListenerRight = [1, 0];
let curSubmerged = 0;
let recentOccluded = 0;
let lastOcclusion = null;
let listenersBound = false;
let asked = false;

export let muted = false;
export const mood = { boss: 0, bossRage: 0, dark: 0, sky: 0 };

const LEGACY_SPACE = {
  pipe: [4, 0],
  room: [6, 0.05],
  hall: [18, 0],
  huge: [68, 0],
};

function isMobileOrWeak() {
  if (typeof navigator === 'undefined') return false;
  const touch = typeof matchMedia === 'function' && (matchMedia('(pointer:coarse)').matches || navigator.maxTouchPoints > 1);
  const cores = navigator.hardwareConcurrency || 4;
  const lowMem = navigator.deviceMemory > 0 && navigator.deviceMemory <= 4;
  return touch || cores <= 4 || lowMem;
}

export function isCompactBudget() {
  return compactOverride !== null ? !!compactOverride : isMobileOrWeak();
}

export function configure(opts = {}) {
  if (!opts || typeof opts !== 'object') return;
  if (opts.compact !== undefined) compactOverride = opts.compact === null ? null : Boolean(opts.compact);
  if (typeof opts.worldSampler === 'function' || opts.worldSampler === null) worldCellSampler = opts.worldSampler;
}

export function setWorldSampler(fn) {
  worldCellSampler = typeof fn === 'function' ? fn : null;
}

// Physically based PBR Stereo Convolution IR Rig (`createPbrConvolverRig` + `solveRoomAcoustics`)
// paired with lightweight directional early-reflection taps for instant head-turn stereo tracking.
export function makeSpace(ctx, makeOrOpts, maybeOpts) {
  const opts = (makeOrOpts && typeof makeOrOpts === 'object') ? makeOrOpts : (maybeOpts || {});
  const compact = opts.compact ?? isCompactBudget();
  const input = ctx.createGain();
  const output = ctx.createGain();

  const rig = createPbrConvolverRig(ctx, output, {
    compact,
    maxEntries: opts.maxEntries ?? (compact ? 8 : 14),
    crossfadeSec: opts.crossfadeSec ?? (compact ? 0.28 : 0.22),
  });
  if (rig.input) input.connect(rig.input);
  else input.connect(output);

  // Directional early-reflection taps driven by live ray-traced walls for responsive head rotation
  const pbrScratch = { roomSize: 16, absorb: 0.1, enclosure: 0.7, open: 0, hfCutHz: 6200, metalRing: 0, brightness: 0.7, taps: [] };
  const pbrTaps = [];
  const tapCount = compact ? 3 : 6;
  if (ctx.createDelay) {
    for (let i = 0; i < tapCount; i++) {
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

  let curSize = NaN, curSoft = NaN;
  let lastIrAt = -9;
  let lastAcoustics = null;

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

    if (!immediate && Math.abs(sz - curSize) < 0.18 && Math.abs(sf - curSoft) < 0.015) return lastAcoustics;
    curSize = sz;
    curSoft = sf;

    const now = Math.max(0, ctx.currentTime || 0);
    for (const q of pbrTaps) {
      if (immediate) q.g.gain.setValueAtTime(0, now);
      else q.g.gain.setTargetAtTime(0, now, 0.28);
    }

    const mat = sf > 0.62 ? 'carpet_plush' : sf > 0.34 ? 'soil_moss' : sf > 0.18 ? 'wood_oak' : 'stone_ashlar';
    lastAcoustics = rig.update({
      dims: [sz, clamp(sz * 0.45, 2.4, 52), sz * 1.12],
      material: mat,
      open: sf > 0.55 ? clamp((sf - 0.55) * 0.5, 0, 0.35) : 0,
    });
    // Keep lastIrAt unset so the very next live ray-traced hear() always upgrades the IR immediately.
    lastIrAt = -9;
    return lastAcoustics;
  };

  const hear = (specOrProbe, right) => {
    if (!specOrProbe || typeof specOrProbe !== 'object') return null;
    const now = Math.max(0, ctx.currentTime || 0);
    const probeData = Array.isArray(specOrProbe.walls) ? specOrProbe : (specOrProbe.probe || null);
    const rVec = right || specOrProbe.right || [1, 0];
    curSize = NaN;

    const minGap = compact ? 0.32 : 0.14;
    if (lastIrAt < 0 || specOrProbe.force || now < lastIrAt || now - lastIrAt >= minGap) {
      lastAcoustics = rig.update(specOrProbe);
      lastIrAt = now;
    } else {
      lastAcoustics = solveRoomAcoustics(specOrProbe);
    }

    if (probeData && pbrTaps.length) {
      const prof = analyzeRaytracedProbe(probeData, rVec, pbrScratch);
      const tapGainScale = compact ? 0.14 : 0.18;
      for (let i = 0; i < pbrTaps.length; i++) {
        const q = pbrTaps[i];
        const tap = prof.taps[i];
        if (tap && tap.gain > 0.01) {
          q.d.delayTime.setTargetAtTime(clamp(tap.dt, 0.004, 0.24), now, 0.16);
          q.lp.frequency.setTargetAtTime(clamp(tap.hfCut, 800, 12500), now, 0.18);
          q.lp.Q.setTargetAtTime(tap.metal > 0.25 ? 0.7 + tap.metal * 1.8 : 0.7, now, 0.18);
          q.g.gain.setTargetAtTime(clamp(tap.gain * tapGainScale, 0, 0.26), now, 0.20);
          if (q.pan) q.pan.pan.setTargetAtTime(clamp(tap.pan, -0.92, 0.92), now, 0.18);
        } else {
          q.g.gain.setTargetAtTime(0, now, 0.22);
        }
      }
    } else {
      for (const q of pbrTaps) q.g.gain.setTargetAtTime(0, now, 0.25);
    }
    return lastAcoustics;
  };

  set(10, 0, true);
  return {
    input,
    output,
    set,
    hear,
    setWet: v => rig.setWet(v),
    getAcoustics: () => lastAcoustics || rig.getAcoustics(),
    cacheStats: () => rig.cacheStats?.() || null,
    dispose: () => {
      rig.dispose?.();
      for (const q of pbrTaps) {
        try { q.d.disconnect(); q.lp.disconnect(); q.g.disconnect(); q.pan?.disconnect(); } catch {}
      }
      try { input.disconnect(); output.disconnect(); } catch {}
    },
    compact,
  };
}

// Public room reverb control: size in metres (3..90), soft (0..1) for carpet, hay, grass.
// Passing null releases manual override back to ambience()-driven automatic PBR room solving.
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

// Trace real Dungeon PBR walls between listener & source and solve multi-band wall transmission
// + Fresnel edge diffraction + underwater impedance occlusion via Harmony's `computeOcclusion`.
export function traceOcclusion(fromPos, toPos, opts = {}) {
  const sampler = typeof opts.sampler === 'function' ? opts.sampler : worldCellSampler;
  const submerged = clamp(opts.submerged ?? curSubmerged, 0, 1);
  if (!Array.isArray(fromPos) || !Array.isArray(toPos) || fromPos.length < 3 || toPos.length < 3) {
    return computeOcclusion({ submerged });
  }
  const dx = toPos[0] - fromPos[0];
  const dy = toPos[1] - fromPos[1];
  const dz = toPos[2] - fromPos[2];
  const distM = Math.hypot(dx, dy, dz);
  if (!sampler || distM < 0.75 || (fromPos[1] > 100 && toPos[1] > 100)) {
    return computeOcclusion({ submerged, distanceM: distM });
  }

  const maxDist = clamp(Number(opts.maxDist ?? 66), 2, 120);
  const step = 0.5;
  const endT = Math.min(distM - 0.35, maxDist);
  const invD = 1 / distM;
  const ux = dx * invD, uy = dy * invD, uz = dz * invD;
  const walls = [];
  let curWall = null;
  let totalThick = 0;

  for (let t = step; t < endT; t += step) {
    const c = sampler(fromPos[0] + ux * t, fromPos[1] + uy * t, fromPos[2] + uz * t);
    if (c && c !== 255) {
      const matKey = DUNGEON_PBR_MATERIAL_MAP[c | 0] || 'stone_ashlar';
      if (curWall && curWall.material === matKey) {
        curWall.thicknessM = Number((curWall.thicknessM + step).toFixed(3));
      } else {
        if (walls.length >= 6) break;
        curWall = { material: matKey, thicknessM: step };
        walls.push(curWall);
      }
      totalThick += step;
      if (totalThick >= 4.0) break;
    } else {
      curWall = null;
    }
  }

  let diffraction = clamp(Number(opts.diffractionMin ?? 0), 0, 1);
  if (walls.length > 0 && !opts.skipDiffraction) {
    // Quick 3-probe Fresnel doorway/pillar flank check (left/right horizontal ±1.35 m + overhead +1.25 m)
    const hLen = Math.hypot(ux, uz) || 1;
    const px = -uz / hLen, pz = ux / hLen;
    const flankOffsets = [
      [px * 1.35, 0, pz * 1.35],
      [-px * 1.35, 0, -pz * 1.35],
      [0, 1.25, 0],
    ];
    let clearFlanks = 0;
    const flankStep = 1.0;
    const flankLimit = Math.min(endT, 28);
    for (let f = 0; f < flankOffsets.length; f++) {
      const [ox, oy, oz] = flankOffsets[f];
      let hits = 0;
      for (let t = 1.0; t < flankLimit; t += flankStep) {
        const c = sampler(fromPos[0] + ox + ux * t, fromPos[1] + oy + uy * t, fromPos[2] + oz + uz * t);
        if (c && c !== 255 && ++hits >= 2) break;
      }
      if (hits === 0) clearFlanks++;
    }
    const flankDiff = clearFlanks >= 2 ? 0.44 : clearFlanks === 1 ? 0.24 : 0.04;
    if (flankDiff > diffraction) diffraction = flankDiff;
  }

  const occ = computeOcclusion({ walls, diffraction, submerged, distanceM: distM });
  lastOcclusion = occ;
  if (occ.occluded) {
    recentOccluded = Math.max(recentOccluded, clamp(1 - occ.transmissionLinear.high, 0.15, 1));
  }
  return occ;
}

// Cues handled automatically by Harmony 0.6.0's `tones.setDuckTarget` weapon-ducking sidechain
const AUTO_SIDECHAIN = new Set(['boom', 'roar', 'slam', 'gun0', 'gun1', 'gun2', 'gun3']);

// Non-weapon ducking rules: [ambienceDip, musicDip, holdSec, releaseTau, sqrtCurveForQuietCues]
const DUCK = {
  dark:           [0.64, 0.50, 0.55, 0.85, 0],
  boss_telegraph: [0.38, 0.30, 0.42, 0.52, 0],
  hscream:        [0.62, 0.50, 0.52, 0.72, 0],
  die:            [0.56, 0.46, 0.40, 0.70, 0],
  won:            [0.42, 0.24, 0.40, 0.70, 0],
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
  const now = Math.max(0, A.currentTime || 0);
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
  const now = Math.max(0, A.currentTime || 0);
  if (now >= ambDuckState.until) {
    ambDuck.gain.setTargetAtTime(base, now, 0.85);
  } else {
    ambDuck.gain.setTargetAtTime(base, ambDuckState.until, 0.65);
  }
}

// ready() sets everything up in silence behind the start screen; start() only opens the door
export function start() {
  ready();
  resumeAudio();
}
function resumeAudio() {
  if (!A || muted || A.state === 'running' || A.state === 'closed') return;
  A.resume?.().catch?.(() => {}); // iOS / Safari may require another gesture after interruption.
}

export function ready(opts = {}) {
  if (A) return;
  if (opts && opts.compact !== undefined) compactOverride = Boolean(opts.compact);
  if (opts && typeof opts.worldSampler === 'function') worldCellSampler = opts.worldSampler;

  const customCtx = opts && opts.ctx ? opts.ctx : null;
  if (customCtx) {
    A = customCtx;
  } else {
    const C = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!C) return;
    try { A = new C({ latencyHint: 'interactive' }); }
    catch { try { A = new C(); } catch { return; } }
    if (!listenersBound) {
      listenersBound = true;
      if (typeof addEventListener === 'function') {
        addEventListener('pageshow', resumeAudio);
        addEventListener('pointerdown', resumeAudio, { passive: true });
        addEventListener('keydown', resumeAudio);
      }
      if (typeof document !== 'undefined' && document.addEventListener) {
        document.addEventListener('visibilitychange', () => { if (!document.hidden) resumeAudio(); });
      }
    }
  }

  const compact = isCompactBudget();
  const useWorker = opts?.worker !== undefined ? Boolean(opts.worker) : !customCtx;
  const bufMaker = createBufferMaker(A, { worker: useWorker });

  // Harmony studio console mastering + safety ceiling chain
  ceiling = createMasterCeiling(A, { gain: muted ? 0 : 0.88 });
  master = ceiling.input;
  ceiling.output.connect(A.destination);

  // Room reverb bus (SFX + spatial drips): Harmony 0.6.0 PBR Stereo Convolution IR Rig
  roomSpace = makeSpace(A, { compact });
  if (manualSpace) roomSpace.set(wantedSpace[0], wantedSpace[1], true);
  roomSpace.output.connect(master);

  // Ambience bus (base mood balance + non-weapon cues; weapons duck via amb.duck() sidechain!)
  ambDuck = A.createGain();
  ambDuck.gain.value = 1;
  ambDuck.connect(master);

  try {
    amb = createGameAmbience(A, ambDuck, roomSpace.input, bufMaker, {
      compact,
      maxEventVoices: compact ? 4 : 8,
    });
  } catch (e) { console.warn('ambience', e); }

  try {
    tones = createGameSfx(A, roomSpace.input, master, {
      maxVoices: compact ? 14 : 24,
      seed: opts?.seed,
    });
    // Automatic weapon-ducking sidechain (`setDuckTarget`): gunshots/booms/roars/slams duck ambience & music cleanly!
    if (tones && amb) {
      tones.setDuckTarget((depth, rel) => {
        amb?.duck?.(depth, rel);
        applyDuck(musicDuck, musDuckState, depth * 0.72, 0.16, rel);
      });
    }
  } catch (e) { console.warn('tones', e); }
}

// Adaptive Harmony procedural music (Dream, Deep, Nightmare, Boss rage, and Sky).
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
      maxVoices: isCompactBudget() ? 10 : 18,
    });
    if (muted) music.setMuted?.(true);
    moodNow = {};
  } catch (e) { console.warn('music', e); }
}

export function setListener(pos, right) {
  if (Array.isArray(pos) && pos.length >= 3) lastListenerPos = pos;
  if (Array.isArray(right) && right.length >= 2) lastListenerRight = right;
  tones?.setListener?.(pos, right);
}

export function stinger(kind, opts) {
  if (A?.state !== 'running' || muted) return false;
  return music?.triggerStinger?.(kind, opts) || false;
}

export const mute = () => {
  muted = !muted;
  if (!muted) resumeAudio();
  if (master && A) master.gain.setTargetAtTime(muted ? 0 : 0.88, Math.max(0, A.currentTime || 0), 0.05);
  music?.setMuted?.(muted);
  return muted;
};

export const sfx = (n, v = 1, from) => {
  const vol = clamp(v, 0, 1);
  if (A?.state !== 'running' || muted || vol <= 0.012) return false;

  // Non-weapon cues use local bus ducking; weapons/booms/roars/slams auto-sidechain via `tones.setDuckTarget`
  if (!AUTO_SIDECHAIN.has(n)) {
    const d = DUCK[n];
    if (d) {
      const scale = d[4] ? Math.sqrt(vol) : vol;
      applyDuck(ambDuck, ambDuckState, d[0] * scale, d[2], d[3]);
      applyDuck(musicDuck, musDuckState, d[1] * scale, d[2], d[3]);
    }
  }
  if (n === 'won') music?.triggerStinger?.('victory', { volume: vol });
  else if (n === 'lvl') music?.triggerStinger?.('level_unlock', { volume: vol });
  else if (n === 'relic' || n === 'ability_unlock') music?.triggerStinger?.('discovery', { volume: vol * 0.85 });

  // Automatically compute multi-band concrete/wall transmission occlusion for any 3D spatial cue
  let targetFrom = from;
  if (worldCellSampler && lastListenerPos) {
    if (Array.isArray(from) && from.length >= 3) {
      const occ = traceOcclusion(lastListenerPos, from, { submerged: curSubmerged });
      targetFrom = occ.occluded ? { pos: from, occlusion: occ } : from;
    } else if (from && typeof from === 'object' && !Array.isArray(from) && Array.isArray(from.pos) && from.pos.length >= 3 && !from.occlusion) {
      const occ = traceOcclusion(lastListenerPos, from.pos, {
        submerged: curSubmerged,
        maxDist: from.maxDist,
      });
      if (occ.occluded) targetFrom = { ...from, occlusion: occ };
    }
  }

  try { return !!tones?.play(n, vol, targetFrom); } catch { return false; }
};

function buildPbrRoomSpec(s, isOpen) {
  const slideSpeed = Math.max(0, Number(s.slide) || 0);
  const right = s.right || s.listenerRight || lastListenerRight;
  const submerged = s.submerged ? 1 : 0;
  const deep = clamp(Number(s.depth) || 0, 0, 1);
  const waterCoverage = clamp(Number(s.waterCoverage ?? (clamp(s.water) * 0.65)), 0, 1);

  if (slideSpeed > 0.02 && isOpen < 0.5) {
    return {
      dims: [2.4, 2.4, 8.0],
      material: 'fiberglass_tube',
      waterCoverage: 0.45,
      open: 0,
      submerged,
      deep,
      right,
    };
  }

  const probe = s.probe && typeof s.probe === 'object' ? s.probe : null;
  const open = clamp(Math.max(Number(probe?.open) || 0, isOpen, clamp(s.wind) > 0.7 ? clamp(s.wind) : 0), 0, 1);
  const hasWalls = !!(probe && Array.isArray(probe.walls) && probe.walls.length >= 4);

  if (hasWalls) {
    const spec = {
      ...probe,
      right,
      waterCoverage,
      open,
      submerged,
      deep,
    };
    if (Array.isArray(s.dims) && s.dims.length >= 3) spec.dims = s.dims;
    return spec;
  }

  const sz = s.size !== undefined ? clamp(Number(s.size), 3, 90) : 3 * Math.pow(30, clamp(s.big));
  const dims = Array.isArray(s.dims) && s.dims.length >= 3
    ? s.dims
    : [sz, clamp(sz * 0.45, 2.6, 52), sz * 1.12];
  const spec = {
    dims,
    waterCoverage,
    open,
    submerged,
    deep,
    right,
  };
  if (s.roomMaterials && typeof s.roomMaterials === 'object') {
    spec.materials = s.roomMaterials;
  } else {
    const sf = s.soft !== undefined ? clamp(s.soft) : clamp(s.wind) * 0.65;
    spec.material = sf > 0.62 ? 'carpet_plush'
      : s.canopy > 0.5 ? 'foliage_canopy'
      : s.ice > 0.5 ? 'ice_glacial'
      : s.lava > 0.5 ? 'basalt_lava'
      : s.water > 0.5 ? 'glazed_tile'
      : sf > 0.25 ? 'wood_oak'
      : 'stone_ashlar';
  }
  return spec;
}

// s: what is around the player, a few times a second
export function ambience(s) {
  if (A?.state !== 'running' || !s || typeof s !== 'object') return null;
  try {
    if (s.listenerPos) {
      setListener(s.listenerPos, s.listenerRight || s.right);
    }
    curSubmerged = s.submerged ? 1 : 0;
    recentOccluded = Math.max(0, recentOccluded * 0.88);

    const levelDark = clamp(mood.dark);
    const inDark = s.dark !== undefined ? Math.max(clamp(s.dark), levelDark * (1 - clamp(s.lit))) : levelDark;
    const isOpen = s.open !== undefined
      ? clamp(typeof s.open === 'boolean' ? (s.open ? 1 : 0) : Number(s.open))
      : s.slideOpen !== undefined
        ? clamp(typeof s.slideOpen === 'boolean' ? (s.slideOpen ? 1 : 0) : Number(s.slideOpen))
        : s.closed !== undefined
          ? 1 - clamp(typeof s.closed === 'boolean' ? (s.closed ? 1 : 0) : Number(s.closed))
          : s.pipe !== undefined
            ? 1 - clamp(typeof s.pipe === 'boolean' ? (s.pipe ? 1 : 0) : Number(s.pipe))
            : clamp(s.wind);

    const pbrSpec = buildPbrRoomSpec(s, isOpen);
    let solvedAcoustics = null;
    if (!manualSpace && roomSpace) {
      solvedAcoustics = roomSpace.hear(pbrSpec, pbrSpec.right);
      tones?.setAcousticProfile?.(pbrSpec, pbrSpec.right);
    } else if (roomSpace) {
      solvedAcoustics = roomSpace.getAcoustics?.() || solveRoomAcoustics(pbrSpec);
    }

    // Couple live PBR room eigenmodes & material brightness directly into Harmony's 116-feature ambience engine
    if (amb) {
      amb.setAcoustics?.(pbrSpec);
      const depthMeters = s.depthM !== undefined ? Math.max(0, Number(s.depthM) || 0) : clamp(s.depth) * 30;
      const altitudeMeters = s.altitude !== undefined
        ? Math.max(0, Number(s.altitude) || 0)
        : (Array.isArray(s.dims) && s.dims.length >= 2 ? Math.max(0, Number(s.dims[1]) - 3) : 0);
      amb.set({
        ...s,
        dark: inDark,
        open: isOpen,
        depth: depthMeters,
        altitude: altitudeMeters,
        occluded: clamp(Math.max(Number(s.occluded) || 0, recentOccluded), 0, 1),
        compact: s.compact ?? isCompactBudget(),
      });
    }
    tones?.setUnderwater?.(curSubmerged);

    const dramatic = mood.boss > 0.05 || mood.sky > 0.05;
    setAmbBase(dramatic ? 0.78 : 0.94);
    if (!A.startRendering && typeof window !== 'undefined') needMusic();
    if (musicGain && A) {
      const targetMusicGain = mood.boss > 0.05 ? 0.30 : mood.sky > 0.05 ? 0.28 : 0.19;
      musicGain.gain.setTargetAtTime(targetMusicGain, Math.max(0, A.currentTime || 0), 0.9);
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
    return solvedAcoustics;
  } catch { return null; }
}

export function getAcoustics() {
  return roomSpace?.getAcoustics?.() || null;
}

export function getDiagnostics() {
  return {
    version: '0.6.0',
    compact: isCompactBudget(),
    muted,
    acoustics: roomSpace?.getAcoustics?.() || null,
    irCache: roomSpace?.cacheStats?.() || null,
    ambience: amb?.getDiagnostics?.() || null,
    activeSfxVoices: tones?.getActiveVoices?.() ?? 0,
    lastOcclusion,
  };
}

export function reset() {
  try { tones?.dispose?.(); } catch {}
  try { amb?.dispose?.(); } catch {}
  try { music?.dispose?.(); } catch {}
  try { roomSpace?.dispose?.(); } catch {}
  try { ceiling?.dispose?.(); } catch {}
  try { ambDuck?.disconnect?.(); } catch {}
  try { musicDuck?.disconnect?.(); } catch {}
  try { musicGain?.disconnect?.(); } catch {}
  A = master = ceiling = roomSpace = amb = ambDuck = tones = music = musicDuck = musicGain = null;
  moodNow = {};
  manualSpace = false;
  wantedSpace = [10, 0];
  compactOverride = null;
  worldCellSampler = null;
  lastListenerPos = null;
  lastListenerRight = [1, 0];
  curSubmerged = 0;
  recentOccluded = 0;
  lastOcclusion = null;
  asked = false;
  muted = false;
  mood.boss = mood.bossRage = mood.dark = mood.sky = 0;
  ambDuckState.target = ambDuckState.base = 1; ambDuckState.until = 0;
  musDuckState.target = musDuckState.base = 1; musDuckState.until = 0;
}
