// The sound of the place: Harmony 0.7.0 Pure Blood 0.0.26 WASM Ray-Traced PBR Convolution Reverb,
// 8-Line Hadamard FDN Hall Acoustics, Multi-Band Wall Transmission Occlusion, 116-Feature Room/Water Ambience,
// Velocity-Coupled Surface Foley, Hydrostatic Minnaert Water Depth Acoustics,
// Head-Tracked Binaural Early Reflections, Spatial Co-op Pings, Loot Resonance Beacons,
// Automatic Weapon-Ducking Sidechain & Rare 3D Diegetic PA Speaker Music ONLY (ZERO background music!)
// (harmony-audio@0.7.0, music.ce-net.com).
import {
  createGameSfx,
  createMasterCeiling,
  computeSpatialFromListener,
} from 'harmony-audio/game-sfx';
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
  applyOcclusionToNodes,
  minnaertFrequency,
  minnaertRadiusMm,
  paHornEqGain,
  processHadamardLongHall,
  readyBloodDsp,
  isBloodDspReady,
  getBloodDspSync,
} from 'harmony-audio/pbr-acoustics';
import {
  createDiegeticSpeakerMusic,
  DIEGETIC_SPEAKER_DEFAULTS,
} from 'harmony-audio/game-music';

export {
  DUNGEON_PBR_MATERIAL_MAP,
  resolvePbrMaterial,
  solveRoomAcoustics,
  computeOcclusion,
  applyOcclusionToNodes,
  minnaertFrequency,
  minnaertRadiusMm,
  paHornEqGain,
  processHadamardLongHall,
  readyBloodDsp,
  isBloodDspReady,
  getBloodDspSync,
  createDiegeticSpeakerMusic,
  DIEGETIC_SPEAKER_DEFAULTS,
  AMBIENCE_FEATURES,
  evaluateAmbienceFeatures,
};

const clamp = (v, a = 0, b = 1) => (Number.isFinite(v) ? (v < a ? a : v > b ? b : v) : a);

let A, master, ceiling, hydroFilter, roomSpace, amb, ambDuck, ambMixGain, tones, music, musicDuck, musicGain;
let moodNow = {};
let manualSpace = false, wantedSpace = [10, 0];
let compactOverride = null;
let worldCellSampler = null;
let lastListenerPos = null;
let lastListenerRight = [1, 0];
let lastListenerYaw = 0;
let curSubmerged = 0;
let curWaterDepthM = 0;
let curHydroCutoffHz = 18000;
let lastSurfaceBreakAt = -9;
let surfaceBreakCount = 0;
let recentOccluded = 0;
let lastOcclusion = null;
let listenersBound = false;
let asked = false;
let footVariantRR = 0;
let lastPingAt = -9;
let lastBeaconAt = -9;
let lastSpeakerRoomId = null;

const mixState = {
  master: 1,
  weapons: 1,
  ambience: 1,
  reverb: 1,
};

const managedVoices = new Set();
const beaconVoices = new Set();

export let muted = false;
export const mood = { boss: 0, bossRage: 0, dark: 0, sky: 0 };

const LEGACY_SPACE = {
  pipe: [4, 0],
  room: [6, 0.05],
  hall: [18, 0],
  huge: [68, 0],
};

const WEAPON_CUES = new Set([
  'gun0', 'gun1', 'gun2', 'gun3', 'boom', 'slam',
  'melee_hit', 'ricochet', 'bullet_water', 'reload', 'shell', 'crit',
]);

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
  if (opts.mix && typeof opts.mix === 'object') setMix(opts.mix);
}

export function setWorldSampler(fn) {
  worldCellSampler = typeof fn === 'function' ? fn : null;
}

function nyquistOf(ctx) {
  const sr = Number(ctx?.sampleRate);
  const safeSr = Number.isFinite(sr) && sr >= 8000 ? sr : 44100;
  return Math.min(18000, safeSr * 0.44);
}

function safeParam(param, val, now, tau = 0.05) {
  if (!param || !Number.isFinite(val)) return;
  const t = Math.max(0, Number(now) || 0);
  if (param.setTargetAtTime) param.setTargetAtTime(val, t, Math.max(0.005, tau));
  else param.value = val;
}

function normalizeRightVec(rightVec) {
  if (!Array.isArray(rightVec) || rightVec.length < 2) return null;
  const rx = Number(rightVec[0]);
  const rz = Number(rightVec.length >= 3 ? rightVec[2] : rightVec[1]);
  if (!Number.isFinite(rx) || !Number.isFinite(rz)) return null;
  const len = Math.hypot(rx, rz);
  if (len < 1e-6) return null;
  return [rx / len, rz / len];
}

function yawToRightVec(yawRad) {
  const y = Number(yawRad);
  if (!Number.isFinite(y)) return [1, 0];
  // Matches Dungeon camera right vector: fwd = [sin(yaw), 0, cos(yaw)], right = [-cos(yaw), sin(yaw)]
  return [-Math.cos(y), Math.sin(y)];
}

function pruneManagedVoices(now) {
  const t = Math.max(0, Number(now) || 0);
  for (const v of managedVoices) {
    if (v.ended || t > v.endAt + 0.04) v.cleanup();
  }
}

function allocateManagedVoice(now, approxEnd, isBeacon = false) {
  pruneManagedVoices(now);
  const cap = isCompactBudget() ? 6 : 12;
  if (isBeacon && beaconVoices.size >= 1) {
    for (const old of beaconVoices) old.steal(now);
  }
  if (managedVoices.size >= cap) {
    let oldest = null;
    for (const v of managedVoices) {
      if (!oldest || v.startedAt < oldest.startedAt) oldest = v;
    }
    oldest?.steal(now);
  }
  const voice = {
    startedAt: now,
    endAt: approxEnd,
    ended: false,
    isBeacon,
    nodes: [],
    sources: [],
    steal(t) {
      if (this.ended) return;
      const stopAt = Math.max(0, Number(t) || 0) + 0.005;
      for (const s of this.sources) {
        try { s.stop?.(stopAt); } catch {}
      }
      this.cleanup();
    },
    cleanup() {
      if (this.ended) return;
      this.ended = true;
      managedVoices.delete(this);
      if (this.isBeacon) beaconVoices.delete(this);
      for (const n of this.nodes) {
        try { n.disconnect?.(); } catch {}
      }
      this.nodes.length = 0;
      this.sources.length = 0;
    },
    finish() {
      let left = this.sources.length;
      if (!left) { this.cleanup(); return; }
      const onEnd = () => { if (--left <= 0) this.cleanup(); };
      for (const s of this.sources) {
        s.onended = onEnd;
      }
    },
  };
  managedVoices.add(voice);
  if (isBeacon) beaconVoices.add(voice);
  return voice;
}

// Physically based PBR Stereo Convolution IR Rig (`createPbrConvolverRig` + `solveRoomAcoustics`)
// paired with lightweight directional early-reflection taps for real-time head-tracked stereo binaural ERs.
export function makeSpace(ctx, makeOrOpts, maybeOpts) {
  const opts = (makeOrOpts && typeof makeOrOpts === 'object') ? makeOrOpts : (maybeOpts || {});
  const compact = opts.compact ?? isCompactBudget();
  const input = ctx.createGain();
  const output = ctx.createGain();
  const nyq = nyquistOf(ctx);

  // Bound synchronous synthesis and retained stereo samples on all devices:
  // 0.65s compact, 1.4s standard rooms, 1.8s max for cathedral-scale halls.
  const irOptionsCompact = { maxDurationSec: 0.65 };
  const irOptionsStandard = { maxDurationSec: 1.4 };
  const irOptionsCathedral = { maxDurationSec: 1.8 };
  const resolveIrOptions = (spec, sizeHint = 0) => {
    if (compact) return irOptionsCompact;
    const dims = Array.isArray(spec?.dims) ? spec.dims : null;
    const maxDim = dims ? Math.max(Number(dims[0]) || 0, Number(dims[1]) || 0, Number(dims[2]) || 0) : 0;
    if (spec?.cathedral || sizeHint >= 45 || maxDim >= 40) return irOptionsCathedral;
    return irOptionsStandard;
  };
  const rig = createPbrConvolverRig(ctx, output, {
    compact,
    maxEntries: opts.maxEntries ?? (compact ? 8 : 14),
    crossfadeSec: opts.crossfadeSec ?? (compact ? 0.28 : 0.22),
  });
  if (rig.input) input.connect(rig.input);
  else input.connect(output);

  // Directional early-reflection taps driven by live ray-traced walls for smooth head-tracked binaural panning
  const pbrScratch = { roomSize: 16, absorb: 0.1, enclosure: 0.7, open: 0, hfCutHz: 6200, metalRing: 0, brightness: 0.7, taps: [] };
  const pbrTaps = [];
  const tapStates = [];
  const tapCount = compact ? 3 : 6;
  if (ctx.createDelay) {
    for (let i = 0; i < tapCount; i++) {
      const d = ctx.createDelay(0.25);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = Math.min(6000, nyq);
      lp.Q.value = 0.7;
      const g = ctx.createGain();
      g.gain.value = 0;
      const pan = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
      input.connect(d).connect(lp).connect(g);
      if (pan) { g.connect(pan); pan.connect(output); }
      else g.connect(output);
      pbrTaps.push({ d, lp, g, pan });
      tapStates.push({ dt: 0, pan: 0, gain: 0, hfCut: 6000, metal: 0, active: false });
    }
  }

  let curSize = NaN, curSoft = NaN;
  let lastIrAt = -9;
  let lastIrRoomId = null;
  let lastIrPos = null;
  let lastIrSubmerged = null;
  let lastAcoustics = null;
  let lastProbeData = null;
  let lastRight = [1, 0];
  let reverbMix = clamp(opts.reverbMix ?? mixState.reverb, 0, 1);
  let irUpdateCount = 0;
  let headPanUpdates = 0;

  function applyTapsFromProbe(probeData, rightVec, now, panOnly = false) {
    if (!pbrTaps.length) return tapStates;
    if (!probeData || !Array.isArray(probeData.walls)) {
      for (let i = 0; i < pbrTaps.length; i++) {
        safeParam(pbrTaps[i].g.gain, 0, now, 0.22);
        tapStates[i].gain = 0;
        tapStates[i].active = false;
      }
      return tapStates;
    }
    const prof = analyzeRaytracedProbe(probeData, rightVec, pbrScratch);
    // Boost realistic 6-tap directional early reflections so chamber walls ring vividly around the listener
    const tapGainScale = (compact ? 0.24 : 0.34) * reverbMix;
    const panTau = panOnly ? 0.032 : 0.14;
    for (let i = 0; i < pbrTaps.length; i++) {
      const q = pbrTaps[i];
      const st = tapStates[i];
      const tap = prof.taps[i];
      if (tap && tap.gain > 0.01) {
        const dt = clamp(tap.dt, 0.004, 0.24);
        const hfCut = clamp(tap.hfCut, 800, Math.min(12500, nyq));
        const qVal = tap.metal > 0.25 ? 0.7 + tap.metal * 1.8 : 0.7;
        const gainVal = clamp(tap.gain * tapGainScale, 0, 0.46);
        const panVal = clamp(tap.pan, -0.92, 0.92);
        if (!panOnly) {
          safeParam(q.d.delayTime, dt, now, 0.16);
          safeParam(q.lp.frequency, hfCut, now, 0.18);
          safeParam(q.lp.Q, qVal, now, 0.18);
          safeParam(q.g.gain, gainVal, now, 0.18);
        } else {
          safeParam(q.g.gain, gainVal, now, 0.08);
        }
        if (q.pan) {
          safeParam(q.pan.pan, panVal, now, panTau);
        }
        st.dt = dt;
        st.hfCut = hfCut;
        st.gain = gainVal;
        st.pan = panVal;
        st.metal = tap.metal || 0;
        st.active = true;
      } else {
        safeParam(q.g.gain, 0, now, 0.18);
        st.gain = 0;
        st.active = false;
      }
    }
    return tapStates;
  }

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
    lastProbeData = null;

    const now = Math.max(0, ctx.currentTime || 0);
    for (let i = 0; i < pbrTaps.length; i++) {
      const q = pbrTaps[i];
      if (immediate && q.g.gain.setValueAtTime) q.g.gain.setValueAtTime(0, now);
      else safeParam(q.g.gain, 0, now, 0.28);
      tapStates[i].gain = 0;
      tapStates[i].active = false;
    }

    const mat = sf > 0.62 ? 'carpet_plush' : sf > 0.34 ? 'soil_moss' : sf > 0.18 ? 'wood_oak' : 'stone_ashlar';
    lastAcoustics = rig.update({
      dims: [sz, clamp(sz * 0.45, 2.4, 52), sz * 1.12],
      material: mat,
      open: sf > 0.55 ? clamp((sf - 0.55) * 0.5, 0, 0.35) : 0,
    }, resolveIrOptions(null, sz));
    irUpdateCount++;
    if (reverbMix < 0.999) rig.setWet((lastAcoustics?.wetMix ?? 0.42) * reverbMix);
    // Keep lastIrAt unset so the very next live ray-traced hear() always upgrades the IR immediately.
    lastIrAt = -9;
    lastIrRoomId = null;
    lastIrPos = null;
    lastIrSubmerged = null;
    return lastAcoustics;
  };

  const hear = (specOrProbe, right) => {
    if (!specOrProbe || typeof specOrProbe !== 'object') return null;
    const now = Math.max(0, ctx.currentTime || 0);
    const probeData = Array.isArray(specOrProbe.walls) ? specOrProbe : (specOrProbe.probe || null);
    const normR = normalizeRightVec(right || specOrProbe.right) || lastRight;
    lastRight = normR;
    curSize = NaN;

    const minGap = compact ? 1.4 : 0.9;
    const roomId = specOrProbe.roomId !== undefined && specOrProbe.roomId !== null ? String(specOrProbe.roomId) : null;
    const pos = Array.isArray(specOrProbe.pos) && specOrProbe.pos.length >= 3
      ? specOrProbe.pos
      : (Array.isArray(specOrProbe.listenerPos) && specOrProbe.listenerPos.length >= 3 ? specOrProbe.listenerPos : null);
    const submergedFlag = (Number(specOrProbe.submerged) || 0) >= 0.5;
    const roomChanged = roomId !== null && roomId !== lastIrRoomId;
    const submergedChanged = lastIrSubmerged !== null && submergedFlag !== lastIrSubmerged;
    let movedFar = false;
    if (pos) {
      if (!lastIrPos) {
        movedFar = true;
      } else {
        const dx = pos[0] - lastIrPos[0];
        const dy = pos[1] - lastIrPos[1];
        const dz = pos[2] - lastIrPos[2];
        movedFar = (dx * dx + dy * dy + dz * dz) > 16; // > 4m
      }
    }
    const hasSpatialKey = roomId !== null || pos !== null;
    const triggerChange = !hasSpatialKey || roomChanged || movedFar || submergedChanged;
    const timeReady = lastIrAt < 0 || now < lastIrAt || now - lastIrAt >= minGap;
    const shouldUpdateRig = lastIrAt < 0 || Boolean(specOrProbe.force) || submergedChanged || (triggerChange && timeReady);

    if (shouldUpdateRig) {
      lastAcoustics = rig.update(specOrProbe, resolveIrOptions(specOrProbe));
      irUpdateCount++;
      lastIrAt = now;
      lastIrRoomId = roomId;
      lastIrSubmerged = submergedFlag;
      if (pos) lastIrPos = [pos[0], pos[1], pos[2]];
      if (reverbMix < 0.999) rig.setWet((lastAcoustics?.wetMix ?? 0.42) * reverbMix);
    } else if (!lastAcoustics) {
      lastAcoustics = solveRoomAcoustics(specOrProbe);
    }

    if (probeData && Array.isArray(probeData.walls)) {
      lastProbeData = probeData;
      applyTapsFromProbe(probeData, normR, now, false);
    } else {
      lastProbeData = null;
      applyTapsFromProbe(null, normR, now, false);
    }
    return lastAcoustics;
  };

  // Smooth head-tracked binaural early-reflection panning with ZERO convolution IR re-synthesis!
  const updateHeadOrientation = (rightVec) => {
    const normR = normalizeRightVec(rightVec);
    if (!normR) return tapStates.map(t => ({ ...t }));
    lastRight = normR;
    headPanUpdates++;
    const now = Math.max(0, ctx.currentTime || 0);
    if (lastProbeData && pbrTaps.length) {
      applyTapsFromProbe(lastProbeData, normR, now, true);
    }
    return tapStates.map(t => ({ ...t }));
  };

  const setReverbMix = (v) => {
    reverbMix = clamp(Number(v), 0, 1);
    const now = Math.max(0, ctx.currentTime || 0);
    const baseWet = lastAcoustics?.wetMix ?? 0.42;
    rig.setWet(baseWet * reverbMix);
    if (lastProbeData && pbrTaps.length) {
      applyTapsFromProbe(lastProbeData, lastRight, now, true);
    } else {
      for (const q of pbrTaps) safeParam(q.g.gain, 0, now, 0.08);
    }
  };

  set(10, 0, true);
  return {
    input,
    wetInput: rig.wetInput || input,
    output,
    set,
    hear,
    updateHeadOrientation,
    setReverbMix,
    setWet: v => rig.setWet(clamp(Number(v), 0, 1) * reverbMix),
    getAcoustics: () => lastAcoustics || rig.getAcoustics(),
    bloodWasmActive: () => rig.bloodWasmActive?.() ?? isBloodDspReady(),
    getTapStates: () => tapStates.map(t => ({ ...t })),
    getIrUpdateCount: () => irUpdateCount,
    getHeadPanUpdates: () => headPanUpdates,
    cacheStats: () => {
      const base = rig.cacheStats?.() || null;
      return base ? { ...base, irUpdates: irUpdateCount, headPanUpdates } : null;
    },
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
  emerge:         [0.24, 0.14, 0.14, 0.30, 0],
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
  mantle:         [0.12, 0.08, 0.08, 0.22, 1],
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
    p.cancelScheduledValues?.(t);
    p.setValueAtTime?.(v, t);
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
  safeParam(node.gain, target, now, 0.014);
  safeParam(node.gain, st.base, end, rel);
}

function setAmbBase(base) {
  if (!ambDuck || !A || Math.abs(base - ambDuckState.base) < 0.005) return;
  ambDuckState.base = base;
  const now = Math.max(0, A.currentTime || 0);
  if (now >= ambDuckState.until) {
    safeParam(ambDuck.gain, base, now, 0.85);
  } else {
    safeParam(ambDuck.gain, base, ambDuckState.until, 0.65);
  }
}

function applyMixNodes() {
  if (!A) return;
  const now = Math.max(0, A.currentTime || 0);
  if (master) safeParam(master.gain, muted ? 0 : 0.88 * mixState.master, now, 0.04);
  if (ambMixGain) safeParam(ambMixGain.gain, mixState.ambience, now, 0.05);
  roomSpace?.setReverbMix?.(mixState.reverb);
}

export function setMix(partial = {}) {
  if (!partial || typeof partial !== 'object') return getMix();
  if (partial.master !== undefined) mixState.master = clamp(Number(partial.master), 0, 1);
  if (partial.weapons !== undefined) mixState.weapons = clamp(Number(partial.weapons), 0, 1);
  if (partial.ambience !== undefined) mixState.ambience = clamp(Number(partial.ambience), 0, 1);
  if (partial.reverb !== undefined) mixState.reverb = clamp(Number(partial.reverb), 0, 1);
  applyMixNodes();
  return getMix();
}

export function getMix() {
  return { ...mixState };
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
  readyBloodDsp();
  const useWorker = opts?.worker !== undefined ? Boolean(opts.worker) : !customCtx;
  const bufMaker = typeof opts?.bufferMaker === 'function'
    ? opts.bufferMaker
    : createBufferMaker(A, { worker: useWorker });
  const nyq = nyquistOf(A);

  // Harmony studio console mastering + safety ceiling chain
  ceiling = createMasterCeiling(A, { gain: muted ? 0 : 0.88 * mixState.master });
  master = ceiling.input;
  ceiling.output.connect(A.destination);

  // Continuous hydrostatic water-depth lowpass filter (0.0 m .. 6.0 m) feeding master
  hydroFilter = A.createBiquadFilter();
  hydroFilter.type = 'lowpass';
  hydroFilter.frequency.value = nyq;
  hydroFilter.Q.value = 0.707;
  hydroFilter.connect(master);
  curHydroCutoffHz = nyq;

  // Room reverb bus (100% of SFX + drips + pings + rare PA speaker): Harmony 0.7.0 Pure Blood WASM PBR Convolver Rig
  roomSpace = makeSpace(A, { compact, reverbMix: mixState.reverb });
  if (manualSpace) roomSpace.set(wantedSpace[0], wantedSpace[1], true);
  roomSpace.output.connect(hydroFilter);

  // Ambience bus (pure chamber ambience dominates 90%+ of gameplay; weapons duck via amb.duck() sidechain!)
  ambDuck = A.createGain();
  ambDuck.gain.value = 1;
  ambMixGain = A.createGain();
  ambMixGain.gain.value = mixState.ambience;
  ambDuck.connect(ambMixGain);
  ambMixGain.connect(hydroFilter);

  try {
    amb = createGameAmbience(A, ambDuck, roomSpace.input, bufMaker, {
      compact,
      maxEventVoices: compact ? 4 : 8,
    });
  } catch (e) { console.warn('ambience', e); }

  // Rare Diegetic 3D In-World PA Speaker Music ONLY (ZERO dry non-diegetic background soundtrack EVER!)
  try {
    musicDuck = A.createGain();
    musicDuck.gain.value = 1;
    musicDuck.connect(roomSpace.wetInput || roomSpace.input);
    musicGain = A.createGain();
    musicGain.gain.value = 1;
    musicGain.connect(hydroFilter);
    music = createDiegeticSpeakerMusic(A, musicDuck, {
      dryOut: musicGain,
      compact,
      seed: opts?.seed,
    });
    asked = true;
    if (muted) music.setMuted?.(true);
  } catch (e) { console.warn('diegetic-speaker-music', e); }

  try {
    tones = createGameSfx(A, roomSpace.input, hydroFilter, {
      maxVoices: compact ? 14 : 24,
      seed: opts?.seed,
    });
    // Automatic weapon-ducking sidechain (`setDuckTarget`): gunshots/booms/roars/slams duck ambience & PA speaker cleanly!
    if (tones && amb) {
      tones.setDuckTarget((depth, rel) => {
        amb?.duck?.(depth, rel);
        applyDuck(musicDuck, musDuckState, depth * 0.72, 0.16, rel);
      });
    }
  } catch (e) { console.warn('tones', e); }

  if (curWaterDepthM > 0) setWaterDepth(curWaterDepthM, { silent: true });
}

// Rare Diegetic 3D PA Speaker Music ONLY (no continuous background soundtrack ever!)
async function needMusic() {
  if (asked || !A || music) return;
  asked = true;
  const context = A;
  try {
    const m = await import('./music.js');
    if (context !== A || !asked || music) return;
    musicDuck = A.createGain();
    musicDuck.gain.value = 1;
    musicDuck.connect(roomSpace?.wetInput || roomSpace?.input || master);
    musicGain = A.createGain();
    musicGain.gain.value = 1;
    musicGain.connect(hydroFilter || master);
    const factory = m.createDiegeticSpeakerMusic || m.makeMusic;
    music = factory(A, musicDuck, {
      dryOut: musicGain,
      compact: isCompactBudget(),
    });
    if (muted) music.setMuted?.(true);
    moodNow = {};
  } catch (e) { console.warn('music', e); }
}

export function getSpeakerMusicState() {
  return music?.getState?.() || {
    mode: 'diegetic-pa-speaker',
    nonDiegeticActive: false,
    active: false,
    activeVoices: 0,
    wetSend: DIEGETIC_SPEAKER_DEFAULTS.wetSendDefault,
    drySend: DIEGETIC_SPEAKER_DEFAULTS.drySendDefault,
  };
}

export function notifyRoomEnter(roomId, speakerPos = null, opts = {}) {
  if (!music || !A) return { spawned: false, reason: 'inactive' };
  const pos = Array.isArray(speakerPos) && speakerPos.length >= 3
    ? speakerPos
    : (lastListenerPos ? [lastListenerPos[0] + 10, lastListenerPos[1] + 2.4, lastListenerPos[2] + 8] : [10, 3.8, 8]);
  lastSpeakerRoomId = String(roomId ?? '');
  return music.onRoomEnter(lastSpeakerRoomId, pos, opts);
}

export function triggerRareSpeaker(speakerPos = null, opts = {}) {
  if (!music || !A) return { spawned: false, reason: 'inactive' };
  const pos = Array.isArray(speakerPos) && speakerPos.length >= 3
    ? speakerPos
    : (lastListenerPos ? [lastListenerPos[0] + 10, lastListenerPos[1] + 2.4, lastListenerPos[2] + 8] : [10, 3.8, 8]);
  return music.triggerSpeaker(pos, opts);
}

export function updateHeadOrientation(rightVec) {
  const normR = normalizeRightVec(rightVec);
  if (!normR) return roomSpace?.getTapStates?.() || [];
  lastListenerRight = normR;
  tones?.setListener?.(lastListenerPos, normR);
  return roomSpace?.updateHeadOrientation?.(normR) || [];
}

export function setListenerYaw(yawRad) {
  const y = Number(yawRad);
  if (!Number.isFinite(y)) return roomSpace?.getTapStates?.() || [];
  lastListenerYaw = y;
  return updateHeadOrientation(yawToRightVec(y));
}

export function setListener(pos, right) {
  if (Array.isArray(pos) && pos.length >= 3) lastListenerPos = pos;
  const normR = normalizeRightVec(right);
  let rightChanged = false;
  if (normR) {
    rightChanged = Math.hypot(normR[0] - lastListenerRight[0], normR[1] - lastListenerRight[1]) > 1e-4;
    lastListenerRight = normR;
  }
  tones?.setListener?.(pos, normR || right);
  if (rightChanged) roomSpace?.updateHeadOrientation?.(lastListenerRight);
}

export function stinger(kind, opts) {
  if (A?.state !== 'running' || muted) return false;
  return music?.triggerStinger?.(kind, opts) || false;
}

export const mute = (force) => {
  muted = typeof force === 'boolean' ? force : !muted;
  if (!muted) resumeAudio();
  if (master && A) safeParam(master.gain, muted ? 0 : 0.88 * mixState.master, Math.max(0, A.currentTime || 0), 0.05);
  music?.setMuted?.(muted);
  return muted;
};

// Synthesize a bounded, physically exact Minnaert bubble burst (uses upstream `minnaertFrequency`)
function triggerMinnaertBurst(depthM, intensity = 0.5, count = 3, pos = null) {
  const d = clamp(Number(depthM) || 0, 0, 6.0);
  const compact = isCompactBudget();
  const n = Math.max(1, Math.min(compact ? 3 : 6, Math.round(count)));
  const radiiMm = [3.4, 2.5, 1.9, 1.45, 1.1, 0.85];
  const nyq = A ? nyquistOf(A) : 18000;
  const freqs = [];
  for (let i = 0; i < n; i++) {
    const rMm = radiiMm[i % radiiMm.length] * (1 + 0.08 * Math.sin((footVariantRR + i) * 2.1));
    freqs.push(clamp(minnaertFrequency(rMm, d), 140, nyq * 0.92));
  }
  if (!A || A.state !== 'running' || muted || !A.createOscillator) {
    return { played: false, count: n, freqs, minHz: Math.min(...freqs), maxHz: Math.max(...freqs) };
  }

  const now = Math.max(0, A.currentTime || 0);
  const dur = 0.09 + n * 0.032;
  const voice = allocateManagedVoice(now, now + dur + 0.06, false);
  const bus = A.createGain();
  const spatial = Array.isArray(pos) && pos.length >= 3 && lastListenerPos
    ? computeSpatialFromListener(pos, lastListenerPos, lastListenerRight, { maxDist: 42 })
    : { pan: 0, gain: 1, lp: null };
  const gain = clamp(intensity * 0.24 * spatial.gain, 0.02, 0.34);
  bus.gain.setValueAtTime ? bus.gain.setValueAtTime(gain, now) : (bus.gain.value = gain);

  const lp = A.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = Math.min(curHydroCutoffHz, spatial.lp || nyq, clamp(3200 / (1 + d * 0.35), 420, nyq));
  lp.Q.value = 0.85;
  bus.connect(lp);
  const pan = A.createStereoPanner ? A.createStereoPanner() : null;
  if (pan) {
    pan.pan.value = clamp(spatial.pan, -0.9, 0.9);
    lp.connect(pan);
    pan.connect(roomSpace?.input || hydroFilter || master);
    voice.nodes.push(pan);
  } else {
    lp.connect(roomSpace?.input || hydroFilter || master);
  }
  voice.nodes.push(bus, lp);

  for (let i = 0; i < n; i++) {
    const osc = A.createOscillator();
    const eg = A.createGain();
    const t0 = now + i * 0.024;
    const f0 = freqs[i];
    const fEnd = clamp(f0 * (1.14 + 0.04 * (i % 3)), 140, nyq * 0.95);
    osc.type = 'sine';
    osc.frequency.setValueAtTime?.(f0, t0);
    osc.frequency.exponentialRampToValueAtTime?.(fEnd, t0 + 0.048);
    eg.gain.setValueAtTime?.(0.0001, t0);
    eg.gain.linearRampToValueAtTime?.(0.32 / Math.sqrt(n), t0 + 0.006);
    eg.gain.exponentialRampToValueAtTime?.(0.0004, t0 + 0.056);
    osc.connect(eg);
    eg.connect(bus);
    voice.nodes.push(osc, eg);
    voice.sources.push(osc);
    try {
      osc.start?.(t0);
      osc.stop?.(t0 + 0.062);
    } catch {}
  }
  voice.finish();
  return { played: true, count: n, freqs, minHz: Math.min(...freqs), maxHz: Math.max(...freqs) };
}

// Continuous Hydrostatic Water-Depth Immersion (0.0 m .. 6.0 m) + Surface-Break Swell & Gasp/Drip
export function setWaterDepth(depthM = 0, opts = {}) {
  const prevDepth = curWaterDepthM;
  const d = clamp(Number(depthM) || 0, 0, 6.0);
  curWaterDepthM = d;

  const nyq = A ? nyquistOf(A) : 18000;
  const norm = clamp(d / 6.0, 0, 1);
  const targetCutoff = d <= 0.001
    ? nyq
    : Math.round(clamp(1680 * Math.pow(0.125, Math.pow(norm, 0.78)), 185, Math.min(1680, nyq)));
  const targetQ = d <= 0.001 ? 0.707 : Number(clamp(0.74 + 0.85 * norm, 0.707, 1.7).toFixed(3));
  const uwNorm = d <= 0.001 ? 0 : clamp(0.24 + 0.76 * norm, 0, 1);
  curSubmerged = uwNorm;
  curHydroCutoffHz = targetCutoff;

  const now = A ? Math.max(0, A.currentTime || 0) : 0;
  if (hydroFilter && A) {
    const tau = d < prevDepth ? 0.06 : 0.11;
    safeParam(hydroFilter.frequency, targetCutoff, now, tau);
    safeParam(hydroFilter.Q, targetQ, now, tau);
  }
  tones?.setUnderwater?.(uwNorm);

  // Crisp water-exit surface-break gasp + drip transient when rising from submerged to air
  let surfaced = false;
  if (!opts.silent && prevDepth > 0.15 && d <= 0.05 && A?.state === 'running' && !muted) {
    if (now - lastSurfaceBreakAt >= 0.55 || now < lastSurfaceBreakAt) {
      lastSurfaceBreakAt = now;
      surfaceBreakCount++;
      surfaced = true;
      const depthBoost = clamp(0.55 + prevDepth * 0.08, 0.55, 0.96);
      sfx('emerge', depthBoost);
      sfx('swim_breath', clamp(depthBoost * 0.92, 0.5, 0.92));
      sfx('drip', 0.36);
    }
  }

  return {
    depthM: d,
    underwaterNorm: uwNorm,
    cutoffHz: targetCutoff,
    minnaertShiftRatio: Number(Math.sqrt(1 + 0.098 * d).toFixed(4)),
    refBubble2mmHz: Number(minnaertFrequency(2.0, d).toFixed(2)),
    surfaced,
    surfaceBreakCount,
  };
}

function surfaceCueForMaterial(mat, waterDepth = 0) {
  if (waterDepth >= 0.05) return 'st_wet';
  const fam = mat?.impactTimbre?.family || 'stone';
  if (fam === 'wet_tile' || fam === 'water') return 'st_wet';
  if (fam === 'tile' || fam === 'glass' || fam === 'crystal' || fam === 'ice') return 'st_tile';
  if (fam === 'metal') return 'st_metal';
  if (fam === 'wood') return 'st_wood';
  if (fam === 'carpet' || fam === 'wool' || fam === 'snow') return 'st_carpet';
  if (fam === 'foliage' || fam === 'soil' || fam === 'gravel') return 'st_grass';
  return 'st_stone';
}

// Velocity- & PBR-Surface-Coupled Footstep Foley with Wetness + Minnaert Bubble Layering
export function footstepVelocity(speedOrOpts, matId = 4, waterDepth = 0, extraOpts = {}) {
  const opts = (speedOrOpts && typeof speedOrOpts === 'object')
    ? speedOrOpts
    : { speed: speedOrOpts, matId, waterDepth, ...(extraOpts || {}) };

  const speed = clamp(Number(opts.speed ?? 4.0), 0, 14);
  const crouch = opts.crouch !== undefined ? Boolean(opts.crouch) : speed < 2.2;
  const sprint = opts.sprint !== undefined ? Boolean(opts.sprint) : speed > 5.8;
  const mat = resolvePbrMaterial(opts.matId ?? opts.material ?? 4);
  const depth = clamp(Number(opts.waterDepth ?? opts.waterDepthM ?? 0), 0, 6.0);

  const speedNorm = clamp(speed / 8.5, 0.06, 1.0);
  const stanceScale = crouch ? 0.42 : sprint ? 1.18 : 1.0;
  const hardnessScale = 0.72 + 0.28 * (mat.impactTimbre?.hardness ?? 0.8);
  const gain = Number(clamp((0.12 + 0.76 * Math.pow(speedNorm, 1.15)) * stanceScale * hardnessScale, 0.08, 1.0).toFixed(4));

  const nyq = A ? nyquistOf(A) : 18000;
  const variant = footVariantRR;
  footVariantRR = (footVariantRR + 1) % 6;
  const rrTimbre = [0.91, 0.97, 1.04, 0.94, 1.08, 1.00][variant];
  const speedBright = crouch ? 0.48 : sprint ? 1.08 : (0.64 + 0.36 * speedNorm);
  const brightnessHz = Math.round(clamp(mat.hfCutHz * speedBright * rrTimbre, 480, nyq));

  const cue = surfaceCueForMaterial(mat, depth);
  const fromArg = opts.pos && Array.isArray(opts.pos)
    ? { pos: opts.pos, lp: brightnessHz }
    : { lp: brightnessHz, pan: (variant & 1 ? 0.08 : -0.08) };

  const played = sfx(cue, gain, fromArg);
  let bubbleInfo = { played: false, count: 0, minHz: 0, maxHz: 0 };

  // Wetness / water depth layers splash/wade + depth-scaled Minnaert bubbles
  if (depth > 0.015) {
    const splashGain = clamp(gain * (0.38 + Math.min(1, depth / 1.2) * 0.52), 0.12, 0.85);
    if (depth > 0.26) sfx('wade', splashGain, opts.pos || null);
    const bCount = depth > 0.45 ? (isCompactBudget() ? 3 : 5) : (isCompactBudget() ? 2 : 3);
    bubbleInfo = triggerMinnaertBurst(depth, splashGain, bCount, opts.pos || null);
  }

  return {
    played,
    cue,
    stance: crouch ? 'crouch' : sprint ? 'sprint' : 'walk',
    speed,
    material: mat.name,
    family: mat.impactTimbre?.family || 'stone',
    gain,
    brightnessHz,
    variant,
    waterDepth: depth,
    bubbleCount: bubbleInfo.count,
    minnaertBaseHz: bubbleInfo.minHz ? Number(bubbleInfo.minHz.toFixed(1)) : 0,
  };
}

// Impact-Energy-Coupled Landing Foley (routes to hydrostatic waterPlunge when landing in water)
export function landImpact(speedOrOpts, matId = 4, waterDepth = 0, extraOpts = {}) {
  const opts = (speedOrOpts && typeof speedOrOpts === 'object')
    ? speedOrOpts
    : { speed: speedOrOpts, matId, waterDepth, ...(extraOpts || {}) };

  const speed = clamp(Number(opts.speed ?? opts.impactSpeed ?? 6.0), 0.5, 24);
  const depth = clamp(Number(opts.waterDepth ?? opts.waterDepthM ?? 0), 0, 6.0);
  if (depth > 0.15) {
    const plunge = waterPlunge({ depthM: depth, speed, pos: opts.pos });
    return { ...plunge, intoWater: true, energy: clamp(Math.pow(speed / 12, 1.3), 0.15, 1.0) };
  }

  const mat = resolvePbrMaterial(opts.matId ?? opts.material ?? 4);
  const energy = Number(clamp(Math.pow(speed / 12, 1.32), 0.12, 1.0).toFixed(4));
  const hardness = mat.impactTimbre?.hardness ?? 0.85;
  const gain = Number(clamp(energy * (0.68 + 0.32 * hardness), 0.14, 1.0).toFixed(4));
  const nyq = A ? nyquistOf(A) : 18000;
  const brightnessHz = Math.round(clamp(mat.hfCutHz * (0.50 + 0.56 * energy), 520, nyq));
  const fromArg = opts.pos && Array.isArray(opts.pos)
    ? { pos: opts.pos, lp: brightnessHz }
    : { lp: brightnessHz };

  const played = sfx('land', gain, fromArg);
  const surfaceCue = surfaceCueForMaterial(mat, depth);
  if (energy > 0.35 && surfaceCue !== 'st_stone') {
    sfx(surfaceCue, clamp(gain * 0.62, 0.12, 0.68), fromArg);
  }
  return {
    played,
    intoWater: false,
    energy,
    gain,
    brightnessHz,
    material: mat.name,
    family: mat.impactTimbre?.family || 'stone',
  };
}

// Ledge-Mantle Foley Cue (cloth/palm grip + PBR surface-colored boot scrape) for Specialist #3
export function mantle(matId = 4, opts = {}) {
  const cfg = (matId && typeof matId === 'object') ? matId : { matId, ...(opts || {}) };
  const mat = resolvePbrMaterial(cfg.matId ?? cfg.material ?? 4);
  const nyq = A ? nyquistOf(A) : 18000;
  const gain = clamp(Number(cfg.volume ?? 0.72), 0.15, 1.0);
  const brightnessHz = Math.round(clamp(mat.hfCutHz * 0.88, 680, nyq));
  const fromArg = cfg.pos && Array.isArray(cfg.pos)
    ? { pos: cfg.pos, lp: brightnessHz }
    : { lp: brightnessHz };

  const played = sfx('mantle', gain, fromArg);
  const scrapeCue = surfaceCueForMaterial(mat, 0);
  const scrapePlayed = sfx(scrapeCue, clamp(gain * 0.52, 0.12, 0.55), fromArg);

  return {
    played: played || scrapePlayed,
    material: mat.name,
    family: mat.impactTimbre?.family || 'stone',
    scrapeCue,
    brightnessHz,
    gain,
  };
}
export const mantleCue = mantle;

// Hydrostatic Water Plunge: buoyant splash + depth-coupled Minnaert bubble chorus + immersion cutoff
export function waterPlunge(depthOrOpts = 1.0, speed = 6.0, extraOpts = {}) {
  const opts = (depthOrOpts && typeof depthOrOpts === 'object')
    ? depthOrOpts
    : { depthM: depthOrOpts, speed, ...(extraOpts || {}) };

  const depth = clamp(Number(opts.depthM ?? opts.waterDepth ?? 1.0), 0.05, 6.0);
  const vel = clamp(Number(opts.speed ?? 6.0), 0.5, 22.0);
  const gain = Number(clamp(0.28 + (vel / 14) * 0.68, 0.24, 1.0).toFixed(4));
  const pos = Array.isArray(opts.pos) && opts.pos.length >= 3 ? opts.pos : null;

  const splashPlayed = sfx('splash', gain, pos);
  if (depth >= 1.1 || opts.submerged) {
    sfx('submerge', clamp(gain * 0.92, 0.3, 0.95), pos);
  }
  const hydro = opts.applyImmersion === false ? null : setWaterDepth(depth, { silent: true });
  const bubbleCount = isCompactBudget() ? 3 : 6;
  const bubbles = triggerMinnaertBurst(depth, gain, bubbleCount, pos);

  return {
    played: splashPlayed || bubbles.played,
    depthM: depth,
    speed: vel,
    gain,
    bubbleCount: bubbles.count,
    minnaertHzRange: [Number(bubbles.minHz.toFixed(1)), Number(bubbles.maxHz.toFixed(1))],
    hydro,
  };
}

// Spatial Co-op Beacon Chime passing through PBR Convolution Reverb + Wall Transmission Occlusion
const PING_TONES = Object.freeze({
  move:     { freqs: [587.33, 880.0], type: 'sine',     dur: 0.19, gap: 0.075 }, // D5 -> A5 (clear waypoint)
  waypoint: { freqs: [587.33, 880.0], type: 'sine',     dur: 0.19, gap: 0.075 },
  danger:   { freqs: [440.0, 466.16], type: 'triangle', dur: 0.15, gap: 0.090 }, // A4 -> Bb4 (urgent alert)
  enemy:    { freqs: [440.0, 466.16], type: 'triangle', dur: 0.15, gap: 0.090 },
  loot:     { freqs: [587.33, 739.99, 880.0], type: 'sine', dur: 0.22, gap: 0.055 }, // D5-F#5-A5 Lydian chime
  chest:    { freqs: [587.33, 739.99, 880.0], type: 'sine', dur: 0.22, gap: 0.055 },
  rally:    { freqs: [293.66, 440.0, 587.33], type: 'sine', dur: 0.24, gap: 0.070 }, // D4-A4-D5 rally beacon
  help:     { freqs: [293.66, 440.0, 587.33], type: 'sine', dur: 0.24, gap: 0.070 },
});

export function ping(pos, kind = 'move', opts = {}) {
  const k = String(kind || 'move').toLowerCase();
  const profile = PING_TONES[k] || PING_TONES.move;
  const hasPos = Array.isArray(pos) && pos.length >= 3;
  const spatial = hasPos && lastListenerPos
    ? computeSpatialFromListener(pos, lastListenerPos, lastListenerRight, { maxDist: opts.maxDist ?? 80 })
    : { pan: clamp(Number(opts.pan) || 0, -1, 1), lp: null, gain: 1, dist: 0, roomBoost: 0.2 };

  const occ = opts.occlusion
    ? (opts.occlusion.transmissionDb ? opts.occlusion : computeOcclusion(opts.occlusion))
    : (hasPos && lastListenerPos && worldCellSampler
      ? traceOcclusion(lastListenerPos, pos, { submerged: curSubmerged, maxDist: opts.maxDist ?? 80 })
      : computeOcclusion({ submerged: curSubmerged, distanceM: spatial.dist }));

  const baseVol = clamp(Number(opts.volume ?? 0.68), 0.05, 1.0);
  const finalGain = Number(clamp(baseVol * spatial.gain * occ.gain, 0.02, 0.92).toFixed(4));

  if (!A || A.state !== 'running' || muted || !A.createOscillator) {
    return {
      played: false,
      kind: k,
      pos: hasPos ? [...pos] : null,
      pan: Number(spatial.pan.toFixed(4)),
      dist: Number((spatial.dist || 0).toFixed(2)),
      occluded: !!occ.occluded,
      lowpassHz: occ.lowpassHz,
      gain: finalGain,
      routedToConvolver: false,
    };
  }

  const now = Math.max(0, A.currentTime || 0);
  if (!opts.force && now >= lastPingAt && now - lastPingAt < 0.14) {
    return {
      played: false,
      reason: 'rate-limited',
      kind: k,
      pan: Number(spatial.pan.toFixed(4)),
      occluded: !!occ.occluded,
      lowpassHz: occ.lowpassHz,
      gain: finalGain,
      routedToConvolver: false,
    };
  }
  lastPingAt = now;

  const nyq = nyquistOf(A);
  const totalDur = profile.dur + profile.gap * profile.freqs.length + 0.08;
  const voice = allocateManagedVoice(now, now + totalDur, false);

  const srcBus = A.createGain();
  srcBus.gain.value = 1;
  const lp = A.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = Math.min(nyq, occ.lowpassHz);
  const lowShelf = A.createBiquadFilter();
  lowShelf.type = 'lowshelf';
  const occGain = A.createGain();
  applyOcclusionToNodes(occ, { lowpass: lp, lowShelf, gain: occGain }, now, 0.01);
  if (spatial.lp != null) {
    const mergedCut = Math.min(occ.lowpassHz, spatial.lp, nyq);
    safeParam(lp.frequency, mergedCut, now, 0.01);
  }

  const panNode = A.createStereoPanner ? A.createStereoPanner() : null;
  const drySend = A.createGain();
  const wetSend = A.createGain();
  drySend.gain.value = clamp(baseVol * spatial.gain * (1 - occ.wetLeak * 0.45), 0.06, 0.85);
  wetSend.gain.value = clamp(baseVol * spatial.gain * (0.48 + occ.wetLeak * 0.45 + (spatial.roomBoost || 0) * 0.25), 0.12, 0.95);

  srcBus.connect(lp);
  lp.connect(lowShelf);
  lowShelf.connect(occGain);
  let tail = occGain;
  if (panNode) {
    panNode.pan.value = clamp(spatial.pan, -0.95, 0.95);
    occGain.connect(panNode);
    tail = panNode;
    voice.nodes.push(panNode);
  }
  tail.connect(drySend);
  drySend.connect(hydroFilter || master);
  const routedToConvolver = !!roomSpace?.input;
  if (routedToConvolver) {
    tail.connect(wetSend);
    wetSend.connect(roomSpace.input);
  }
  voice.nodes.push(srcBus, lp, lowShelf, occGain, drySend, wetSend);

  for (let i = 0; i < profile.freqs.length; i++) {
    const osc = A.createOscillator();
    const eg = A.createGain();
    const t0 = now + i * profile.gap;
    const f = clamp(profile.freqs[i], 80, nyq * 0.92);
    osc.type = profile.type;
    osc.frequency.setValueAtTime?.(f, t0);
    eg.gain.setValueAtTime?.(0.0001, t0);
    eg.gain.linearRampToValueAtTime?.(0.28, t0 + 0.008);
    eg.gain.exponentialRampToValueAtTime?.(0.0004, t0 + profile.dur);
    osc.connect(eg);
    eg.connect(srcBus);
    voice.nodes.push(osc, eg);
    voice.sources.push(osc);
    try {
      osc.start?.(t0);
      osc.stop?.(t0 + profile.dur + 0.015);
    } catch {}
  }
  voice.finish();

  return {
    played: true,
    kind: k,
    pos: hasPos ? [...pos] : null,
    pan: Number(spatial.pan.toFixed(4)),
    dist: Number((spatial.dist || 0).toFixed(2)),
    occluded: !!occ.occluded,
    lowpassHz: occ.lowpassHz,
    gain: finalGain,
    routedToConvolver,
  };
}

// Acoustic Loot & Portal Resonance Pulse: subtle, rate-limited spatial harmonic shimmer (zero voice leaks)
const BEACON_CHORDS = Object.freeze({
  portal: [146.83, 220.0, 329.63],   // D3-A3-E4 liminal resonance
  relic:  [587.33, 880.0, 1479.98],  // D5-A5-F#6 crystalline shimmer
  chest:  [587.33, 783.99, 1174.66], // D5-G5-D6 warm treasure chime
  loot:   [587.33, 783.99, 1174.66],
});

export function pulseBeacon(opts = {}) {
  const cfg = opts && typeof opts === 'object' ? opts : {};
  const kind = String(cfg.kind || 'loot').toLowerCase();
  const nightmare = Boolean(cfg.nightmare);
  const muteInNightmare = cfg.muteInNightmare !== false;
  const now = A ? Math.max(0, A.currentTime || 0) : 0;
  pruneManagedVoices(now);

  if (nightmare && muteInNightmare) {
    return { played: false, reason: 'nightmare-stealth', kind, activeBeaconVoices: beaconVoices.size };
  }
  const aimDot = clamp(Number(cfg.aimDot ?? 1), -1, 1);
  if (aimDot < 0.65) {
    return { played: false, reason: 'off-axis', kind, activeBeaconVoices: beaconVoices.size };
  }
  const hasPos = Array.isArray(cfg.pos) && cfg.pos.length >= 3;
  const maxRange = kind === 'portal' ? 24 : kind === 'relic' ? 18 : 15;
  const spatial = hasPos && lastListenerPos
    ? computeSpatialFromListener(cfg.pos, lastListenerPos, lastListenerRight, { maxDist: maxRange })
    : { pan: clamp(Number(cfg.pan) || 0, -1, 1), lp: null, gain: 1, dist: Number(cfg.distanceM ?? 4) || 0, roomBoost: 0.3 };
  const dist = cfg.distanceM !== undefined ? Math.max(0, Number(cfg.distanceM) || 0) : spatial.dist;
  if (dist > maxRange) {
    return { played: false, reason: 'out-of-range', kind, dist, activeBeaconVoices: beaconVoices.size };
  }

  const minGap = isCompactBudget() ? 1.15 : 0.75;
  if (now >= lastBeaconAt && now - lastBeaconAt < minGap) {
    return { played: false, reason: 'rate-limited', kind, activeBeaconVoices: beaconVoices.size };
  }

  const occ = hasPos && lastListenerPos && worldCellSampler
    ? traceOcclusion(lastListenerPos, cfg.pos, { submerged: curSubmerged, maxDist: maxRange })
    : computeOcclusion({ submerged: curSubmerged, distanceM: dist });

  const focus = clamp((aimDot - 0.65) / 0.35, 0.15, 1.0);
  const prox = clamp(1 - dist / maxRange, 0.08, 1.0);
  const gain = Number(clamp(0.18 * focus * prox * clamp(Number(cfg.strength ?? 1), 0.1, 1.5) * occ.gain, 0.015, 0.28).toFixed(4));

  if (!A || A.state !== 'running' || muted || !A.createOscillator) {
    return {
      played: false,
      reason: muted ? 'muted' : 'inactive',
      kind,
      pan: Number(spatial.pan.toFixed(4)),
      occluded: !!occ.occluded,
      lowpassHz: occ.lowpassHz,
      gain,
      activeBeaconVoices: beaconVoices.size,
    };
  }

  lastBeaconAt = now;
  const nyq = nyquistOf(A);
  const chord = BEACON_CHORDS[kind] || BEACON_CHORDS.loot;
  const notes = isCompactBudget() ? chord.slice(0, 2) : chord;
  const dur = isCompactBudget() ? 0.34 : 0.46;
  const voice = allocateManagedVoice(now, now + dur + 0.06, true);

  const bus = A.createGain();
  bus.gain.value = 1;
  const lp = A.createBiquadFilter();
  lp.type = 'lowpass';
  const occGain = A.createGain();
  applyOcclusionToNodes(occ, { lowpass: lp, gain: occGain }, now, 0.01);

  const panNode = A.createStereoPanner ? A.createStereoPanner() : null;
  bus.connect(lp);
  lp.connect(occGain);
  if (panNode) {
    panNode.pan.value = clamp(spatial.pan, -0.92, 0.92);
    occGain.connect(panNode);
    panNode.connect(roomSpace?.input || hydroFilter || master);
    voice.nodes.push(panNode);
  } else {
    occGain.connect(roomSpace?.input || hydroFilter || master);
  }
  voice.nodes.push(bus, lp, occGain);

  for (let i = 0; i < notes.length; i++) {
    const osc = A.createOscillator();
    const eg = A.createGain();
    const t0 = now + i * 0.045;
    osc.type = i === 0 ? 'sine' : 'triangle';
    osc.frequency.setValueAtTime?.(clamp(notes[i], 80, nyq * 0.9), t0);
    eg.gain.setValueAtTime?.(0.0001, t0);
    eg.gain.linearRampToValueAtTime?.(gain / notes.length, t0 + 0.055);
    eg.gain.exponentialRampToValueAtTime?.(0.0004, t0 + dur);
    osc.connect(eg);
    eg.connect(bus);
    voice.nodes.push(osc, eg);
    voice.sources.push(osc);
    try {
      osc.start?.(t0);
      osc.stop?.(t0 + dur + 0.015);
    } catch {}
  }
  voice.finish();

  return {
    played: true,
    kind,
    pan: Number(spatial.pan.toFixed(4)),
    dist: Number(dist.toFixed(2)),
    occluded: !!occ.occluded,
    lowpassHz: occ.lowpassHz,
    gain,
    activeBeaconVoices: beaconVoices.size,
  };
}

export const sfx = (n, v = 1, from) => {
  const mixScale = WEAPON_CUES.has(n) ? mixState.weapons : 1;
  const vol = clamp(v * mixScale, 0, 1);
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
  if (n === 'emerge' && A) lastSurfaceBreakAt = Math.max(0, A.currentTime || 0);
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
  const pos = s.listenerPos || s.pos || lastListenerPos;
  const roomId = s.roomId !== undefined && s.roomId !== null ? s.roomId : undefined;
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
      ...(pos ? { pos } : null),
      ...(roomId !== undefined ? { roomId } : null),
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
      ...(pos ? { pos } : null),
      ...(roomId !== undefined ? { roomId } : null),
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
    ...(pos ? { pos } : null),
    ...(roomId !== undefined ? { roomId } : null),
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
    } else if (s.listenerYaw !== undefined) {
      setListenerYaw(s.listenerYaw);
    } else if (s.right) {
      updateHeadOrientation(s.right);
    }

    const immersionM = s.waterDepth !== undefined
      ? Number(s.waterDepth)
      : s.waterDepthM !== undefined
        ? Number(s.waterDepthM)
        : (s.submerged ? Math.max(0.6, Number(s.submergedDepth ?? s.submerged) || 1.0) : 0);
    setWaterDepth(immersionM);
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
        submerged: curSubmerged,
        occluded: clamp(Math.max(Number(s.occluded) || 0, recentOccluded), 0, 1),
        compact: s.compact ?? isCompactBudget(),
      });
    }

    const dramatic = mood.boss > 0.05 || mood.sky > 0.05;
    setAmbBase(dramatic ? 0.86 : 0.96);
    if (!music && !A.startRendering && typeof window !== 'undefined') needMusic();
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
    // Rare diegetic ceiling PA speaker roll on room transition + real-time 3D distance/wall occlusion tracking!
    if (music) {
      if (s.roomId != null && String(s.roomId) !== lastSpeakerRoomId) {
        const ceilH = Array.isArray(s.dims) && s.dims.length >= 2 ? Number(s.dims[1]) : 4.2;
        const spPos = Array.isArray(s.speakerPos) && s.speakerPos.length >= 3
          ? s.speakerPos
          : (lastListenerPos
            ? [lastListenerPos[0] + 10, lastListenerPos[1] + Math.max(1.8, ceilH - 1.8), lastListenerPos[2] + 9]
            : [10, Math.max(3.2, ceilH - 0.35), 9]);
        notifyRoomEnter(s.roomId, spPos);
      }
      const spState = music.getState?.();
      if (spState?.active && spState.speakerPos && lastListenerPos) {
        const occ = worldCellSampler
          ? traceOcclusion(lastListenerPos, spState.speakerPos, { submerged: curSubmerged, maxDist: 56 })
          : computeOcclusion({ submerged: curSubmerged });
        music.updateListener?.(lastListenerPos, lastListenerRight, occ);
      }
      music.tick?.();
    }
    return solvedAcoustics;
  } catch { return null; }
}

export function getAcoustics() {
  return roomSpace?.getAcoustics?.() || null;
}

export function getDiagnostics() {
  const now = A ? Math.max(0, A.currentTime || 0) : 0;
  pruneManagedVoices(now);
  return {
    version: '0.8.0',
    compact: isCompactBudget(),
    muted,
    sampleRate: A?.sampleRate ?? null,
    mix: getMix(),
    waterDepthM: curWaterDepthM,
    hydroCutoffHz: curHydroCutoffHz,
    surfaceBreakCount,
    listenerYaw: lastListenerYaw,
    listenerRight: [...lastListenerRight],
    acoustics: roomSpace?.getAcoustics?.() || null,
    irCache: roomSpace?.cacheStats?.() || null,
    taps: roomSpace?.getTapStates?.() || [],
    ambience: amb?.getDiagnostics?.() || null,
    activeSfxVoices: tones?.getActiveVoices?.() ?? 0,
    sfxRouting: tones?.getRoutingStats?.() || null,
    speakerMusic: music?.getState?.() || null,
    bloodDsp: getBloodDspSync()?.stats?.() || { active: false },
    activeManagedVoices: managedVoices.size,
    activeBeaconVoices: beaconVoices.size,
    lastOcclusion,
  };
}

export function reset() {
  for (const v of [...managedVoices]) v.cleanup();
  managedVoices.clear();
  beaconVoices.clear();
  try { tones?.dispose?.(); } catch {}
  try { amb?.dispose?.(); } catch {}
  try { music?.dispose?.(); } catch {}
  try { roomSpace?.dispose?.(); } catch {}
  try { ceiling?.dispose?.(); } catch {}
  try { hydroFilter?.disconnect?.(); } catch {}
  try { ambDuck?.disconnect?.(); } catch {}
  try { ambMixGain?.disconnect?.(); } catch {}
  try { musicDuck?.disconnect?.(); } catch {}
  try { musicGain?.disconnect?.(); } catch {}
  A = master = ceiling = hydroFilter = roomSpace = amb = ambDuck = ambMixGain = tones = music = musicDuck = musicGain = null;
  moodNow = {};
  manualSpace = false;
  wantedSpace = [10, 0];
  compactOverride = null;
  worldCellSampler = null;
  lastListenerPos = null;
  lastListenerRight = [1, 0];
  lastListenerYaw = 0;
  curSubmerged = 0;
  curWaterDepthM = 0;
  curHydroCutoffHz = 18000;
  lastSurfaceBreakAt = -9;
  surfaceBreakCount = 0;
  recentOccluded = 0;
  lastOcclusion = null;
  asked = false;
  muted = false;
  footVariantRR = 0;
  lastPingAt = -9;
  lastBeaconAt = -9;
  lastSpeakerRoomId = null;
  mixState.master = mixState.weapons = mixState.ambience = mixState.reverb = 1;
  mood.boss = mood.bossRage = mood.dark = mood.sky = 0;
  ambDuckState.target = ambDuckState.base = 1; ambDuckState.until = 0;
  musDuckState.target = musDuckState.base = 1; musDuckState.until = 0;
}
