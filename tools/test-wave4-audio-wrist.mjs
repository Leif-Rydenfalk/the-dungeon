// Wave-4 Specialist #4 Comprehensive Verification Suite:
//   #7 — Velocity-Coupled Surface Foley, Minnaert Water Depth Acoustics,
//        Spatial Co-op Pings, Loot Resonance Beacons, Head-Tracked Binaural ERs,
//        and Strict 44.1 kHz / 48 kHz ConvolverNode sampleRate Safety (compact & full).
//   #9 — Diegetic 3D-UI Wrist Computer (Live Rotating Radar, Vertical ▲/▼ Deltas,
//        Elevation/RT60/Dream-Nightmare/Ammo-Reload Bar, Zero-GC Dirty-Gated <=15Hz / <=6Hz / 0Hz Hidden)
//        and PauseConsole / PauseController (250ms & mouseup fire guard, Nightmare OFF default,
//        Audio Mix Sliders, Drop Co-op Ping (G), Share Seed to Trana, Compact/iPad Mode, >=48px touch).
import assert from 'node:assert/strict';
import * as nodeModule from 'node:module';

const threeUrl = new URL('../public/three.module.js', import.meta.url).href;
if (typeof nodeModule.registerHooks === 'function') {
  nodeModule.registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === 'three') return { url: threeUrl, shortCircuit: true };
      return nextResolve(specifier, context);
    },
  });
} else if (typeof nodeModule.register === 'function') {
  const hookSrc = `export async function resolve(s, c, next) { if (s === 'three') return { url: ${JSON.stringify(threeUrl)}, shortCircuit: true }; return next(s, c); }`;
  nodeModule.register('data:text/javascript,' + encodeURIComponent(hookSrc));
}

const audio = await import('../public/audio.js');
const { Wrist, projectRadarPoint } = await import('../public/wrist.js');
const { PauseController, PauseConsole, Menu, suit } = await import('../public/menu.js');

// ---------------------------------------------------------------------------
// Strict Mock Web Audio Context (enforces real browser ConvolverNode.buffer.sampleRate === ctx.sampleRate!)
// ---------------------------------------------------------------------------
function makeParam(initial = 0) {
  const p = {
    value: initial,
    events: [],
    setValueAtTime(v, t) {
      if (!Number.isFinite(v)) throw new RangeError('Non-finite AudioParam value');
      p.value = v;
      p.events.push(['set', v, t]);
      return p;
    },
    setTargetAtTime(v, t, tau) {
      if (!Number.isFinite(v)) throw new RangeError('Non-finite AudioParam target');
      p.value = v;
      p.events.push(['target', v, t, tau]);
      return p;
    },
    linearRampToValueAtTime(v, t) {
      if (!Number.isFinite(v)) throw new RangeError('Non-finite AudioParam linear ramp');
      p.value = v;
      p.events.push(['lin', v, t]);
      return p;
    },
    exponentialRampToValueAtTime(v, t) {
      if (!Number.isFinite(v) || v <= 0) throw new RangeError('Invalid exponential AudioParam value: ' + v);
      p.value = v;
      p.events.push(['exp', v, t]);
      return p;
    },
    cancelScheduledValues(t) { p.events.push(['cancel', t]); return p; },
    cancelAndHoldAtTime(t) { p.events.push(['hold', t]); return p; },
  };
  return p;
}

function createStrictMockAudioContext(sampleRate = 48000) {
  const nodes = {
    convolvers: [],
    panners: [],
    filters: [],
    oscillators: [],
    gains: [],
    buffers: [],
  };
  const connectLog = [];

  const mkNode = (kind, extra = {}) => {
    const node = {
      _kind: kind,
      _connected: [],
      _disconnected: false,
      connect(dest) {
        node._connected.push(dest);
        connectLog.push([node, dest]);
        return dest;
      },
      disconnect() {
        node._disconnected = true;
      },
      ...extra,
    };
    return node;
  };

  const ctx = {
    sampleRate,
    state: 'running',
    currentTime: 0,
    destination: mkNode('destination'),
    _nodes: nodes,
    _connectLog: connectLog,
    async resume() { ctx.state = 'running'; },
    async suspend() { ctx.state = 'suspended'; },
    createGain() {
      const n = mkNode('gain', { gain: makeParam(1) });
      nodes.gains.push(n);
      return n;
    },
    createBiquadFilter() {
      const n = mkNode('biquad', {
        type: 'lowpass',
        frequency: makeParam(350),
        Q: makeParam(1),
        gain: makeParam(0),
      });
      nodes.filters.push(n);
      return n;
    },
    createDelay(maxDelay = 1) {
      return mkNode('delay', { maxDelay, delayTime: makeParam(0) });
    },
    createStereoPanner() {
      const n = mkNode('panner', { pan: makeParam(0) });
      nodes.panners.push(n);
      return n;
    },
    createWaveShaper() {
      return mkNode('shaper', { curve: null, oversample: 'none' });
    },
    createDynamicsCompressor() {
      return mkNode('compressor', {
        threshold: makeParam(-24),
        knee: makeParam(30),
        ratio: makeParam(12),
        attack: makeParam(0.003),
        release: makeParam(0.25),
      });
    },
    createConvolver() {
      let _buf = null;
      const n = mkNode('convolver', {
        normalize: true,
        get buffer() { return _buf; },
        set buffer(b) {
          if (b && b.sampleRate !== ctx.sampleRate) {
            throw new DOMException(
              `ConvolverNode buffer sampleRate (${b.sampleRate}) != AudioContext sampleRate (${ctx.sampleRate})`,
              'NotSupportedError',
            );
          }
          _buf = b;
        },
      });
      nodes.convolvers.push(n);
      return n;
    },
    createBuffer(channels, length, sr) {
      const data = Array.from({ length: channels }, () => new Float32Array(length));
      const buf = {
        numberOfChannels: channels,
        length,
        sampleRate: sr,
        duration: length / sr,
        getChannelData: i => data[i],
        copyToChannel: (src, i) => data[i].set(src),
      };
      nodes.buffers.push(buf);
      return buf;
    },
    createBufferSource() {
      return mkNode('bufferSource', {
        buffer: null,
        loop: false,
        playbackRate: makeParam(1),
        onended: null,
        start() {},
        stop() { this.onended?.(); },
      });
    },
    createOscillator() {
      const n = mkNode('oscillator', {
        type: 'sine',
        frequency: makeParam(440),
        detune: makeParam(0),
        onended: null,
        _startedAt: null,
        _stoppedAt: null,
        start(t = 0) { n._startedAt = t; },
        stop(t = 0) { n._stoppedAt = t; },
      });
      nodes.oscillators.push(n);
      return n;
    },
  };
  return ctx;
}

// Mock 2D / Relief-compatible drawing recorder for Wrist & PauseConsole OLED verification
function createMockPen() {
  const texts = [];
  const rects = [];
  const arcs = [];
  const paths = [];
  let curPath = [];
  return {
    font: '',
    fillStyle: '#000',
    strokeStyle: '#000',
    lineWidth: 1,
    textAlign: 'left',
    textBaseline: 'middle',
    texts,
    rects,
    arcs,
    paths,
    measureText(t) { return { width: String(t).length * 6 }; },
    fillRect(x, y, w, h) { rects.push({ x, y, w, h, fill: this.fillStyle }); },
    strokeRect(x, y, w, h) { rects.push({ x, y, w, h, stroke: this.strokeStyle }); },
    fillText(t, x, y) { texts.push({ text: String(t), x, y, fill: this.fillStyle }); },
    beginPath() { curPath = []; },
    moveTo(x, y) { curPath.push(['M', x, y]); },
    lineTo(x, y) { curPath.push(['L', x, y]); },
    closePath() { curPath.push(['Z']); },
    arc(x, y, r, a0, a1) { arcs.push({ x, y, r, a0, a1, fill: this.fillStyle, stroke: this.strokeStyle }); },
    fill() { paths.push({ op: 'fill', fill: this.fillStyle, cmds: curPath.slice() }); },
    stroke() { paths.push({ op: 'stroke', stroke: this.strokeStyle, cmds: curPath.slice() }); },
  };
}

// Helper to walk a 3d-ui VNode tree produced by PauseConsole.tree()
function collectNodes(node, out = []) {
  if (!node || typeof node !== 'object') return out;
  out.push(node);
  if (Array.isArray(node.kids)) {
    for (const k of node.kids) collectNodes(k, out);
  }
  return out;
}

const results = [];
function runTest(name, fn) {
  try {
    fn();
    results.push({ name, ok: true });
    console.log(`PASS  ${name}`);
  } catch (err) {
    results.push({ name, ok: false, err });
    console.error(`FAIL  ${name}\n`, err);
  }
}

function readyAudio(ctx, extra = {}) {
  const bufferMaker = () => Promise.resolve(ctx.createBuffer(2, 512, ctx.sampleRate));
  audio.ready({ ctx, worker: false, bufferMaker, ...extra });
}

// ===========================================================================
// TEST 1: Strict ConvolverNode ctx.sampleRate safety (44.1 kHz & 48 kHz, compact & full)
// ===========================================================================
runTest('Audio #7.1 — Strict ConvolverNode sampleRate safety (44.1kHz & 48kHz, compact & full)', () => {
  for (const sr of [44100, 48000]) {
    for (const compact of [false, true]) {
      audio.reset();
      const ctx = createStrictMockAudioContext(sr);
      readyAudio(ctx, { compact, seed: 42 });
      const space = audio.makeSpace(ctx, { compact });
      space.hear({
        dims: [18, 8, 22],
        material: 'glazed_tile',
        waterCoverage: 0.6,
        walls: [
          [4.0, 0.03, 1, 0, 0, 2],
          [6.0, 0.03, -1, 0, 0, 2],
          [5.0, 0.06, 0, 0, 1, 1],
          [7.0, 0.06, 0, 0, -1, 1],
        ],
      }, [1, 0]);
      assert.ok(ctx._nodes.convolvers.length >= 2, 'Expected dual crossfading ConvolverNodes');
      let checkedBuffers = 0;
      for (const conv of ctx._nodes.convolvers) {
        if (conv.buffer) {
          assert.equal(conv.buffer.sampleRate, sr, `ConvolverNode buffer sampleRate must match ctx.sampleRate (${sr})`);
          checkedBuffers++;
        }
      }
      assert.ok(checkedBuffers >= 1, `Expected at least one loaded IR buffer at ${sr}Hz compact=${compact}`);
      const diag = audio.getDiagnostics();
      assert.equal(diag.sampleRate, sr);
      assert.equal(diag.compact, compact);
      space.dispose();
    }
  }
  audio.reset();
});

// ===========================================================================
// TEST 2: Velocity-Coupled Footsteps, Floor PBR Material, Wetness & Minnaert Bubbles
// ===========================================================================
runTest('Audio #7.2 — Velocity-coupled footsteps scale gain, brightness & Minnaert wetness bubbles', () => {
  audio.reset();
  const ctx = createStrictMockAudioContext(48000);
      readyAudio(ctx, { compact: false, seed: 101 });

  const sneak = audio.footstepVelocity({ speed: 1.6, crouch: true, matId: 2, waterDepth: 0 });
  ctx.currentTime += 0.2;
  const walk = audio.footstepVelocity({ speed: 4.2, matId: 2, waterDepth: 0 });
  ctx.currentTime += 0.2;
  const sprint = audio.footstepVelocity({ speed: 8.2, sprint: true, matId: 2, waterDepth: 0 });

  assert.equal(sneak.played, true);
  assert.equal(walk.played, true);
  assert.equal(sprint.played, true);
  assert.equal(walk.cue, 'st_tile', 'Material ID 2 (glazed_tile) should map to st_tile');
  assert.ok(sneak.gain < walk.gain && walk.gain < sprint.gain,
    `Expected monotonic footstep gain sneak(${sneak.gain}) < walk(${walk.gain}) < sprint(${sprint.gain})`);
  assert.ok(sneak.brightnessHz < walk.brightnessHz && walk.brightnessHz < sprint.brightnessHz,
    `Expected monotonic brightness sneak(${sneak.brightnessHz}) < walk(${walk.brightnessHz}) < sprint(${sprint.brightnessHz})`);

  // PBR material contrast: plush carpet (32) vs glazed tile (2) vs metal (3)
  ctx.currentTime += 0.2;
  const carpetStep = audio.footstepVelocity({ speed: 4.2, matId: 32, waterDepth: 0 });
  ctx.currentTime += 0.2;
  const metalStep = audio.footstepVelocity({ speed: 4.2, matId: 3, waterDepth: 0 });
  assert.equal(carpetStep.cue, 'st_carpet');
  assert.equal(metalStep.cue, 'st_metal');
  assert.ok(carpetStep.brightnessHz < metalStep.brightnessHz, 'Carpet must be darker than steel plate');

  // Wetness layers st_wet + Minnaert bubble bursts scaled by immersion depth
  ctx.currentTime += 0.2;
  const shallowWet = audio.footstepVelocity({ speed: 4.5, matId: 4, waterDepth: 0.2 });
  ctx.currentTime += 0.2;
  const deepWet = audio.footstepVelocity({ speed: 4.5, matId: 4, waterDepth: 3.5 });
  assert.equal(shallowWet.cue, 'st_wet');
  assert.equal(deepWet.cue, 'st_wet');
  assert.ok(shallowWet.bubbleCount >= 2 && deepWet.bubbleCount >= shallowWet.bubbleCount);
  assert.ok(deepWet.minnaertBaseHz > shallowWet.minnaertBaseHz,
    `Minnaert bubble pitch should rise with hydrostatic pressure (${shallowWet.minnaertBaseHz} -> ${deepWet.minnaertBaseHz})`);

  // Impact-energy landing: dry vs into water
  ctx.currentTime += 0.3;
  const softLand = audio.landImpact(3.0, 4, 0);
  ctx.currentTime += 0.3;
  const hardLand = audio.landImpact(11.0, 3, 0);
  ctx.currentTime += 0.3;
  const splashLand = audio.landImpact(9.0, 4, 1.5);
  assert.ok(hardLand.gain > softLand.gain && hardLand.energy > softLand.energy);
  assert.equal(splashLand.intoWater, true);
  assert.ok(splashLand.bubbleCount >= 3);

  audio.reset();
});

// ===========================================================================
// TEST 3: Hydrostatic Depth Shift (0..6m), Water Plunge & Surface-Break Swell
// ===========================================================================
runTest('Audio #7.3 — Hydrostatic depth shift (0..6m), waterPlunge & surface-break gasp transient', () => {
  audio.reset();
  const ctx = createStrictMockAudioContext(48000);
  readyAudio(ctx, { compact: false, seed: 7 });

  const d0 = audio.setWaterDepth(0.0);
  const d1 = audio.setWaterDepth(1.0);
  const d3 = audio.setWaterDepth(3.0);
  const d6 = audio.setWaterDepth(6.0);

  assert.ok(d0.cutoffHz > d1.cutoffHz && d1.cutoffHz > d3.cutoffHz && d3.cutoffHz > d6.cutoffHz,
    `Expected strictly decreasing hydrostatic LP cutoff: ${d0.cutoffHz} > ${d1.cutoffHz} > ${d3.cutoffHz} > ${d6.cutoffHz}`);
  assert.ok(d6.cutoffHz >= 185 && d6.cutoffHz <= 320, `Deep 6m cutoff should be warm sub-320Hz, got ${d6.cutoffHz}`);
  assert.ok(d6.refBubble2mmHz > d0.refBubble2mmHz * 1.24,
    `Minnaert 2mm bubble at 6m (${d6.refBubble2mmHz}) should shift by sqrt(1+0.098*6) over surface (${d0.refBubble2mmHz})`);

  // Water plunge sets depth and emits Minnaert bubbles
  ctx.currentTime += 1.0;
  const plunge = audio.waterPlunge({ depthM: 2.5, speed: 9.0 });
  assert.equal(plunge.played, true);
  assert.equal(plunge.depthM, 2.5);
  assert.ok(plunge.bubbleCount >= 4 && plunge.minnaertHzRange[0] > 500);

  // Surfacing from 2.5m -> 0.0m triggers crisp surface-break gasp/drip swell
  ctx.currentTime += 1.0;
  const surf = audio.setWaterDepth(0.0);
  assert.equal(surf.surfaced, true, 'Surfacing from 2.5m to 0m must trigger surface-break swell');
  assert.equal(surf.surfaceBreakCount, 1);

  // Rapid waterline bobbing inside 0.55s cooldown must NOT spam surface-break
  ctx.currentTime += 0.1;
  audio.setWaterDepth(0.4);
  ctx.currentTime += 0.1;
  const bob = audio.setWaterDepth(0.0);
  assert.equal(bob.surfaced, false, 'Waterline bobbing inside cooldown should not spam surface-break');

  audio.reset();
});

// ===========================================================================
// TEST 4: Mantle Cue & Spatial Co-op Ping (PBR Convolver + Wall Occlusion)
// ===========================================================================
runTest('Audio #7.4 — Mantle cue & spatial co-op ping through PBR convolver + wall occlusion', () => {
  audio.reset();
  const ctx = createStrictMockAudioContext(48000);
  readyAudio(ctx, { compact: false, seed: 19 });
  audio.setListener([0, 1.6, 0], [1, 0]);

  // Mantle cue on steel vs stone
  const mSteel = audio.mantle(3);
  ctx.currentTime += 0.25;
  const mCarpet = audio.mantleCue(32);
  assert.equal(mSteel.played, true);
  assert.equal(mSteel.scrapeCue, 'st_metal');
  assert.equal(mCarpet.scrapeCue, 'st_carpet');
  assert.ok(mSteel.brightnessHz > mCarpet.brightnessHz);

  // Spatial co-op ping: clear sightline vs occluded behind 1.5m concrete wall
  ctx.currentTime += 0.5;
  const clearPing = audio.ping([8, 1.6, 0], 'move');
  assert.equal(clearPing.played, true);
  assert.equal(clearPing.routedToConvolver, true, 'Spatial ping must route through PBR convolver');
  assert.equal(clearPing.occluded, false);
  assert.ok(clearPing.pan > 0.5, `Source at +X with right=[1,0] must pan right, got ${clearPing.pan}`);

  // Install concrete wall sampler at x in [3..4.5]
  audio.setWorldSampler((x, y, z) => (x >= 3.0 && x <= 4.5 && Math.abs(z) < 6 && Math.abs(y) < 6 ? 1 : 0));
  ctx.currentTime += 0.5;
  const occPing = audio.ping([8, 1.6, 0], 'danger');
  assert.equal(occPing.played, true);
  assert.equal(occPing.routedToConvolver, true);
  assert.equal(occPing.occluded, true, 'Ping behind 1.5m concrete wall must be wall-occluded');
  assert.ok(occPing.lowpassHz < clearPing.lowpassHz,
    `Occluded ping LP (${occPing.lowpassHz}) must be darker than clear ping (${clearPing.lowpassHz})`);
  assert.ok(occPing.gain < clearPing.gain,
    `Occluded ping gain (${occPing.gain}) must be lower than clear ping (${clearPing.gain})`);

  audio.reset();
});

// ===========================================================================
// TEST 5: Head-Tracked Binaural Early Reflections (180° Pan Flip, Zero IR Re-Synthesis)
// ===========================================================================
runTest('Audio #7.5 — Head-tracked binaural ERs flip pan on 180° rotation with ZERO IR re-synthesis', () => {
  audio.reset();
  const ctx = createStrictMockAudioContext(48000);
  readyAudio(ctx, { compact: false, seed: 33 });

  // Asymmetric room probe: walls predominantly on +X and +Z
  const probe = {
    enclosure: 0.9,
    free: 6.5,
    open: 0,
    absorb: 0.05,
    walls: [
      [3.0, 0.04, 1.0, 0, 0.0, 2],
      [4.5, 0.04, 0.85, 0, 0.52, 2],
      [5.5, 0.05, 0.70, 0, -0.71, 3],
      [8.0, 0.04, -0.95, 0, 0.31, 4],
      [6.0, 0.04, 0.92, 0, 0.39, 2],
      [9.0, 0.05, -0.88, 0, -0.47, 1],
    ],
  };

  audio.ambience({ probe, right: [1, 0], dims: [14, 6, 16], lit: 0.8, water: 0 });
  const diagBefore = audio.getDiagnostics();
  const irMissesBefore = diagBefore.irCache.misses;
  const irUpdatesBefore = diagBefore.irCache.irUpdates;
  const taps0 = diagBefore.taps.filter(t => t.active);
  assert.ok(taps0.length >= 4, `Expected >=4 active ER taps, got ${taps0.length}`);

  // Rotate head 180° in-place via updateHeadOrientation([-1, 0]) and sweep via setListenerYaw!
  const taps180 = audio.updateHeadOrientation([-1, 0]).filter(t => t.active);
  assert.equal(taps180.length, taps0.length);
  let flippedCount = 0;
  for (let i = 0; i < taps0.length; i++) {
    if (Math.abs(taps0[i].pan) > 0.1) {
      assert.ok(Math.abs(taps0[i].pan + taps180[i].pan) < 0.02,
        `Tap ${i} pan should cleanly invert on 180° rotation: ${taps0[i].pan} vs ${taps180[i].pan}`);
      flippedCount++;
    }
  }
  assert.ok(flippedCount >= 3, 'Expected multiple directional ER taps to cleanly flip sign on 180° rotation');

  // Sweep yaw rapidly 12 times in place using setListenerYaw()
  for (let k = 0; k < 12; k++) {
    audio.setListenerYaw((k / 12) * Math.PI * 2);
  }
  const diagAfter = audio.getDiagnostics();
  assert.equal(diagAfter.irCache.misses, irMissesBefore, 'Head rotation MUST NOT trigger IR cache misses');
  assert.equal(diagAfter.irCache.irUpdates, irUpdatesBefore, 'Head rotation MUST NOT re-synthesize convolution IR');
  assert.ok(diagAfter.irCache.headPanUpdates >= 13, 'Expected head-tracking pan updates to be recorded');

  audio.reset();
});

// ===========================================================================
// TEST 6: Acoustic Loot & Portal Resonance Pulse (Rate-Limited, Nightmare Mute, Zero Voice Leaks)
// ===========================================================================
runTest('Audio #7.6 — pulseBeacon rate-limits, respects Nightmare stealth & leaks zero voices', () => {
  audio.reset();
  const ctx = createStrictMockAudioContext(48000);
  readyAudio(ctx, { compact: false, seed: 55 });
  audio.setListener([0, 1.6, 0], [1, 0]);

  // Muted in Nightmare stealth
  const nmBlocked = audio.pulseBeacon({ pos: [4, 1.6, 2], kind: 'chest', aimDot: 0.95, nightmare: true, muteInNightmare: true });
  assert.equal(nmBlocked.played, false);
  assert.equal(nmBlocked.reason, 'nightmare-stealth');

  // Off-axis rejected
  const offAxis = audio.pulseBeacon({ pos: [4, 1.6, 2], kind: 'chest', aimDot: 0.3, nightmare: false });
  assert.equal(offAxis.played, false);
  assert.equal(offAxis.reason, 'off-axis');

  // Aimed at nearby portal -> plays cleanly
  ctx.currentTime = 2.0;
  const hit1 = audio.pulseBeacon({ pos: [6, 1.6, 0], kind: 'portal', aimDot: 0.96, nightmare: false });
  assert.equal(hit1.played, true);
  assert.equal(hit1.activeBeaconVoices, 1);

  // Immediate re-trigger inside 0.75s cooldown -> strictly rate-limited
  ctx.currentTime = 2.2;
  const spam = audio.pulseBeacon({ pos: [6, 1.6, 0], kind: 'portal', aimDot: 0.96, nightmare: false });
  assert.equal(spam.played, false);
  assert.equal(spam.reason, 'rate-limited');

  // After voice duration expires, active voices drop cleanly to 0 (ZERO leaks!)
  ctx.currentTime = 4.0;
  const diag = audio.getDiagnostics();
  assert.equal(diag.activeBeaconVoices, 0, 'Expired beacon voice must clean up with zero leaks');
  assert.equal(diag.activeManagedVoices, 0, 'All expired managed voices must clean up with zero leaks');

  // Mix bus test
  const mix = audio.setMix({ master: 0.8, weapons: 0.5, ambience: 0.4, reverb: 0.3 });
  assert.deepEqual(mix, { master: 0.8, weapons: 0.5, ambience: 0.4, reverb: 0.3 });
  assert.deepEqual(audio.getMix(), mix);

  audio.reset();
});

// ===========================================================================
// TEST 7: Diegetic Wrist Radar Dirty-Gating (0 Redraws Hidden, <=6Hz Compact, <=15Hz Full)
// ===========================================================================
runTest('Wrist #9.1 — Dirty-gating: 0 redraws hidden, <=6Hz compact (iPad), <=15Hz full, 0 static redraws', () => {
  const mockSnd = { sfx() {}, getAcoustics: () => ({ rt60Mid: 1.65 }) };

  // 1) Hidden wrist MUST trigger 0 redraws even when radar state updates every frame
  const hiddenWrist = new Wrist(mockSnd, null, false, false, {});
  let hiddenPaints = 0;
  hiddenWrist.scr.current = { paint() { hiddenPaints++; } };
  for (let i = 0; i < 60; i++) {
    hiddenWrist.setRadarState({
      pos: [i * 0.5, -6, 0],
      yaw: i * 0.1,
      teammates: [{ pos: [5, -2, 10] }],
      pings: [{ pos: [8, -6, 4], kind: 'loot' }],
    });
    hiddenWrist.update(0.016, i * 16, { show: false, p: [i * 0.5, -6, 0], gold: 10, view: [0, 0, 960, 540] });
  }
  assert.equal(hiddenPaints, 0, `Hidden wrist must perform 0 redraws, got ${hiddenPaints}`);

  // 2) Compact (2019 iPad) tier: continuous motion over 2000ms MUST throttle to <= 6 Hz (<= 12 redraws in 2s)
  const ipadWrist = new Wrist(mockSnd, null, true, true, {});
  let ipadPaints = 0;
  ipadWrist.scr.current = { paint() { ipadPaints++; } };
  ipadWrist.on = 1;
  ipadWrist.out = 1;
  for (let ms = 0; ms <= 2000; ms += 16) {
    ipadWrist.setRadarState({
      pos: [ms * 0.01, -12, 0],
      yaw: ms * 0.002,
      teammates: [{ pos: [10, -4, 12] }],
      depthM: -12,
      rt60: 1.4,
      ammo: 8,
      magSize: 12,
    });
    ipadWrist.update(0.016, ms, { show: true, p: [ms * 0.01, -12, 0], gold: 25, view: [0, 0, 1024, 768] });
  }
  const ipadHz = ipadPaints / 2.0;
  assert.ok(ipadPaints >= 8 && ipadHz <= 6.0,
    `Compact iPad wrist must redraw at <= 6 Hz during continuous change, got ${ipadPaints} redraws (${ipadHz} Hz)`);

  // 3) Full tier: continuous motion over 1000ms MUST throttle to <= 15 Hz, and static frames MUST trigger 0 extra redraws
  const fullWrist = new Wrist(mockSnd, null, false, false, {});
  let fullPaints = 0;
  fullWrist.scr.current = { paint() { fullPaints++; } };
  fullWrist.on = 1;
  fullWrist.out = 1;
  for (let ms = 0; ms <= 1000; ms += 10) {
    fullWrist.setRadarState({
      pos: [ms * 0.02, -4, 0],
      yaw: ms * 0.003,
      teammates: [{ pos: [4, -4, 8] }],
      ammo: 12,
      magSize: 16,
    });
    fullWrist.update(0.010, ms, { show: true, p: [ms * 0.02, -4, 0], gold: 50, view: [0, 0, 1280, 720] });
  }
  assert.ok(fullPaints >= 10 && fullPaints <= 15,
    `Full-tier wrist must redraw at <= 15 Hz, got ${fullPaints} redraws in 1000ms`);

  // Flush final in-flight state once, then hold completely stationary for 1000ms -> ZERO additional redraws!
  fullWrist.update(0.020, 1100, { show: true, p: [20, -4, 0], gold: 50, view: [0, 0, 1280, 720] });
  const beforeStatic = fullPaints;
  for (let ms = 1120; ms <= 2100; ms += 20) {
    fullWrist.update(0.020, ms, { show: true, p: [20, -4, 0], gold: 50, view: [0, 0, 1280, 720] });
  }
  assert.equal(fullPaints, beforeStatic, 'Stationary visible wrist must trigger 0 redundant redraws');

  // Auto-lowered wrist (out <= 0.01, up <= 0.02) MUST also trigger 0 redraws even if radar changes!
  fullWrist.out = 0;
  fullWrist.up = 0;
  fullWrist.quiet = 5;
  const beforeLowered = fullPaints;
  for (let ms = 2200; ms <= 2800; ms += 50) {
    fullWrist.setRadarState({ pos: [ms * 0.05, -4, 0], yaw: ms * 0.01 });
    fullWrist.out = 0;
    fullWrist.update(0.050, ms, { show: true, p: [ms * 0.05, -4, 0], gold: 50, view: [0, 0, 1280, 720] });
  }
  assert.equal(fullPaints, beforeLowered, 'Lowered wrist must perform 0 redraws');
});

// ===========================================================================
// TEST 8: Wrist Radar Projection, Vertical ▲/▼ Teammate Deltas, Pings, RT60, Ammo Bar
// ===========================================================================
runTest('Wrist #9.2 — Heading-up radar projection, ▲/▼ vertical arrows, pings, RT60 & ammo bar', () => {
  // Verify exact heading-up projection math
  const out = [0, 0, 0, 0];
  // Player at (0,0), yaw=0 (facing +Z, right=-X):
  projectRadarPoint(0, 0, 0, 0, 14, 28, 40, out); // directly ahead (+Z)
  assert.ok(Math.abs(out[0]) < 1e-6 && out[1] < -19, `Target ahead should project UP (-y), got [${out[0]}, ${out[1]}]`);
  projectRadarPoint(0, 0, 0, -14, 0, 28, 40, out); // directly to right (-X)
  assert.ok(out[0] > 19 && Math.abs(out[1]) < 1e-6, `Target right should project RIGHT (+x), got [${out[0]}, ${out[1]}]`);
  // Rotate yaw = PI/2 (facing +X, right = +Z):
  projectRadarPoint(0, 0, Math.PI / 2, 14, 0, 28, 40, out); // ahead (+X)
  assert.ok(Math.abs(out[0]) < 1e-6 && out[1] < -19, `Yaw PI/2 ahead (+X) should project UP, got [${out[0]}, ${out[1]}]`);

  // Render full wrist OLED frame with mock pen and inspect drawn telemetry & radar symbols
  const mockSnd = { sfx() {}, getAcoustics: () => ({ rt60Mid: 2.3 }) };
  const wrist = new Wrist(mockSnd, null, false, false, {});
  const pen = createMockPen();
  wrist.on = 1;
  wrist.out = 1;
  wrist.scr.current = { paint() { wrist.draw(pen, 292, 124); } };
  wrist.setRadarState({
    pos: [0, -10, 0],
    yaw: 0,
    bounds: [-10, 10, -10, 10],
    doors: [{ x: 0, y: -10, z: 10, open: true }],
    teammates: [
      { pos: [-6, -4, 8], name: 'Ada', color: '#50baff' },   // +6m ABOVE -> ▲
      { pos: [6, -18, 6], name: 'Bo', color: '#ff933f' },    // -8m BELOW -> ▼
    ],
    pings: [
      { pos: [0, -10, 12], kind: 'loot', label: 'CHEST' },
    ],
    depthM: -10,
    rt60: 2.3,
    ammo: 6,
    magSize: 12,
    reloading: false,
    nightmare: false,
  });
  wrist.update(0.016, 100, { show: true, p: [0, -10, 0], gold: 88, view: [0, 0, 960, 540] });

  const labels = pen.texts.map(t => t.text);
  assert.ok(labels.includes('▲'), `Expected ▲ vertical arrow for upper-storey teammate, got ${JSON.stringify(labels)}`);
  assert.ok(labels.includes('▼'), `Expected ▼ vertical arrow for lower-storey teammate, got ${JSON.stringify(labels)}`);
  assert.ok(labels.some(t => t.includes('RT60 2.3S')), `Expected RT60 readout, got ${JSON.stringify(labels)}`);
  assert.ok(labels.some(t => t.includes('DREAM')), `Expected DREAM mode indicator, got ${JSON.stringify(labels)}`);
  assert.ok(labels.some(t => t.includes('-10M')), `Expected depth readout -10M, got ${JSON.stringify(labels)}`);
  assert.ok(labels.some(t => t.includes('6/12')), `Expected magazine ammo readout 6/12, got ${JSON.stringify(labels)}`);
  assert.ok(labels.includes('N'), 'Expected rotating North compass indicator on radar bezel');
  assert.ok(pen.rects.some(r => r.h === 3 && Math.abs(r.w - 292 * 0.50 * 0.5) < 1),
    'Expected 50% filled live magazine ammo bar');
});

// ===========================================================================
// TEST 9: PauseController 250ms & mouseup Fire-Suppression Guard
// ===========================================================================
runTest('Menu #9.3 — PauseController preserves 250ms & mouseup fire-suppression guard', () => {
  const events = new Map();
  const pc = new PauseController({ guardMs: 250, window: {
    addEventListener(name, fn) { events.set(name, fn); },
    removeEventListener(name) { events.delete(name); },
  } });
  assert.equal(pc.guardMs, 250);
  assert.equal(pc.paused, false);

  // Escape pauses and arms suppression
  assert.equal(pc.onEscape({ inGame: true, now: 1000 }), 'paused');
  assert.equal(pc.paused, true);
  assert.equal(pc.canFire({ now: 1050, inGame: true, locked: true }), false);

  // Resume sets 250ms focus guard + suppressUntilMouseUp
  let lockRequested = false;
  assert.equal(pc.onEscape({ inGame: true, now: 1500, requestLock: () => { lockRequested = true; } }), 'resumed');
  assert.equal(lockRequested, true);
  assert.equal(pc.canFire({ now: 1600, inGame: true, locked: true }), false, 'Must suppress fire inside 250ms guard');
  // Even after 250ms, mouseup MUST happen first!
  assert.equal(pc.canFire({ now: 1600, touch: true, locked: false }), false);
  assert.equal(pc.canFire({ now: 1900, touch: true, locked: false }), true, 'Touch resumes without a synthetic mouseup');
  assert.equal(pc.canFire({ now: 1900, inGame: true, locked: true }), false, 'Must suppress fire until mouseup');
  events.get('pointerdown')({ pointerType: 'mouse', buttons: 1 });
  for (const pointerType of ['touch', 'pen']) {
    events.get('pointerup')({ pointerType, buttons: 0, button: 0 });
    assert.equal(pc.canFire({ now: 1900, locked: true }), false, 'Only mouse release can clear the held primary');
  }
  events.get('pointerup')({ pointerType: 'mouse', buttons: 0, button: 0 });
  assert.equal(pc.canFire({ now: 1900, inGame: true, locked: true }), true, 'Fire allowed after guard + mouseup + locked');

  // Re-acquiring pointer lock on click must consume click & never fire
  const click = pc.onCanvasMouseDown({ inGame: true, touch: false, locked: false, now: 2000, requestLock: () => {} });
  assert.equal(click.consumed, true);
  assert.equal(click.allowFire, false);
  assert.equal(click.action, 'reacquire-lock');
  pc.dispose();
  assert.equal(events.size, 0);
});

// ===========================================================================
// TEST 10: PauseConsole Nightmare OFF Default, Mix Sliders, Ping & Trana Callbacks, >=48px Touch Targets
// ===========================================================================
runTest('Menu #9.4 — PauseConsole: Nightmare OFF default, mix sliders, onDropPing/onShareTrana, >=48px buttons', () => {
  audio.reset();
  const ctx = createStrictMockAudioContext(48000);
  readyAudio(ctx, { compact: true, seed: 88 });

  const calls = { ping: null, trana: null, mix: [], compact: 0, nightmare: 0, resume: 0 };
  const pc = new PauseConsole(null, audio, {
    resume: () => { calls.resume++; },
    nightmare: () => { calls.nightmare++; },
    compact: () => { calls.compact++; },
    onDropPing: p => { calls.ping = p; },
    onShareTrana: p => { calls.trana = p; },
    onMixChange: (m, ch, v) => { calls.mix.push({ m, ch, v }); },
  }, true, true);

  // Omitting `nightmare` MUST default strictly to OFF (Dream Safe)
  const tree = pc.show({ sound: true, compact: true, sens: 1.0, code: '123 456', seed: 90210 });
  assert.equal(pc.s.nightmare, false, 'PauseConsole must default to Nightmare OFF');

  // Header OLED shows DREAM MODE, IPAD/COMPACT indicator & mix summary
  const pen = createMockPen();
  pc.drawHeader(pen, 368, 98);
  const hdrText = pen.texts.map(t => t.text).join(' | ');
  assert.ok(hdrText.includes('DREAM MODE · NO MONSTERS'), `Expected DREAM MODE default in header, got: ${hdrText}`);
  assert.ok(hdrText.includes('IPAD / COMPACT'), `Expected IPAD / COMPACT perf indicator, got: ${hdrText}`);
  assert.ok(hdrText.includes('MIX M:100 W:100 A:100 R:100'), `Expected mix telemetry, got: ${hdrText}`);

  // Inspect real 3d-ui VNode tree: sliders, quick actions, and >=48px button heights!
  const allNodes = collectNodes(tree);
  const byKey = new Map(allNodes.filter(n => n.key).map(n => [n.key, n]));

  for (const k of ['mix_master', 'mix_weapons', 'mix_ambience', 'mix_reverb']) {
    assert.ok(byKey.has(k), `Expected real 3d-ui Slider with key ${k}`);
  }
  for (const k of ['resume', 'ping', 'trana', 'full', 'rep', 'giveup', 'leave']) {
    const btn = byKey.get(k);
    assert.ok(btn, `Expected real 3d-ui MachinedKey ${k}`);
    assert.ok((btn.p.h || 0) >= 48, `Button ${k} height must be >= 48px for phone/iPad touch, got ${btn.p.h}`);
  }
  for (const k of ['nm', 'aud', 'gfx']) {
    const rkr = byKey.get(k);
    assert.ok(rkr, `Expected real 3d-ui SafetyRocker ${k}`);
    assert.ok((rkr.p.w || 0) >= 48 && (rkr.p.h || 0) >= 48, `Rocker ${k} must be >= 48x48px`);
  }

  // Trigger callbacks directly through the 3d-ui VNode props!
  byKey.get('ping').p.onPress();
  assert.ok(calls.ping && calls.ping.code === '123 456', 'Drop Co-op Ping button must fire onDropPing');

  byKey.get('trana').p.onPress();
  assert.ok(calls.trana && calls.trana.seed === 90210 && calls.trana.nightmare === false,
    'Share Seed to Trana button must fire onShareTrana with seed & state');

  byKey.get('mix_weapons').p.onChange(0.35);
  byKey.get('mix_reverb').p.onChange(0.25);
  assert.equal(audio.getMix().weapons, 0.35, 'Weapons mix slider must drive audio.setMix');
  assert.equal(audio.getMix().reverb, 0.25, 'Reverb mix slider must drive audio.setMix');
  assert.equal(calls.mix.length, 2, 'Mix changes must emit onMixChange callbacks');

  byKey.get('gfx').p.onChange();
  assert.equal(calls.compact, 1, 'Compact/iPad Performance Mode rocker must fire compact callback');

  assert.equal(typeof suit('Ada'), 'string');
  assert.equal(typeof Menu, 'function');

  audio.reset();
});

// ===========================================================================
// TEST 11: Start/Host Menu Nightmare OFF Default, Share Seed to Trana, Compact Toggle & >=48px CSS
// ===========================================================================
runTest('Menu #9.5 — Start/Host Menu Nightmare OFF default, Share Trana, Compact toggle & >=48px touch CSS', () => {
  const mkEl = (tag, id = '') => {
    const attrs = new Map();
    const classes = new Set();
    const el = {
      tagName: tag.toUpperCase(),
      id,
      hidden: false,
      textContent: '',
      innerHTML: '',
      className: '',
      dataset: {},
      style: {},
      children: [],
      classList: {
        add: c => classes.add(c),
        remove: c => classes.delete(c),
        contains: c => classes.has(c),
      },
      setAttribute: (k, v) => attrs.set(k, String(v)),
      getAttribute: k => attrs.get(k) ?? null,
      append(...kids) { for (const k of kids) if (k && typeof k === 'object') el.children.push(k); },
      appendChild(k) { el.children.push(k); return k; },
      replaceChildren(...kids) { el.children = [...kids]; },
      addEventListener() {},
      focus() {},
      querySelector(sel) {
        const find = node => {
          if (!node || typeof node !== 'object') return null;
          if (sel.startsWith('#') && node.id === sel.slice(1)) return node;
          if (sel.startsWith('.') && node.classList?.contains(sel.slice(1))) return node;
          if (node.tagName?.toLowerCase() === sel.toLowerCase()) return node;
          for (const ch of node.children || []) {
            const r = find(ch);
            if (r) return r;
          }
          return null;
        };
        return find(el);
      },
      querySelectorAll(sel) {
        const out = [];
        const walk = node => {
          if (!node || typeof node !== 'object') return;
          if (sel.startsWith('.') && node.classList?.contains(sel.slice(1))) out.push(node);
          for (const ch of node.children || []) walk(ch);
        };
        walk(el);
        return out;
      },
    };
    return el;
  };

  // Minimal DOM environment for Menu constructor & multiplayer drawer
  const headStyles = [];
  const origDoc = globalThis.document;
  const origLoc = globalThis.location;
  const origMO = globalThis.MutationObserver;
  const origInnerW = globalThis.innerWidth;
  const origInnerH = globalThis.innerHeight;
  try {
    globalThis.innerWidth = 1024;
    globalThis.innerHeight = 768;
    globalThis.location = { pathname: '/123456/', href: 'https://play.ce-net.com/123456/', hash: '' };
    globalThis.MutationObserver = class { observe() {} };
    globalThis.document = {
      head: { append(s) { headStyles.push(s); } },
      createElement(tag) {
        const el = mkEl(tag);
        // Parse the minimal sub-elements referenced by multiplayer(root) when box.innerHTML is assigned
        let _html = '';
        Object.defineProperty(el, 'innerHTML', {
          get: () => _html,
          set(v) {
            _html = String(v);
            if (el.id === 'party') {
              const pads = mkEl('div'); pads.classList.add('pads');
              el.children = [
                mkEl('button', 'invite'),
                mkEl('button', 'local'),
                mkEl('section', 'remotePlayers'),
                mkEl('section', 'localPlayers'),
                pads,
                mkEl('button', 'shareTrana'),
                mkEl('button', 'compactModeToggle'),
                mkEl('p', 'online'),
                mkEl('button', 'done'),
              ];
            }
          },
        });
        return el;
      },
    };

    const root = mkEl('div', 'title');
    const others = mkEl('div', 'others');
    const qr = mkEl('img'); qr.classList.add('qr');
    const url = mkEl('div'); url.classList.add('url');
    const how = mkEl('div', 'how');
    others.append(qr, url, how);
    root.append(
      mkEl('div', 'marks'),
      mkEl('button', 'go'),
      mkEl('button', 'snd'),
      mkEl('button', 'titleNightmare'),
      mkEl('div', 'names'),
      mkEl('div', 'roster'),
      others,
    );

    let sharedPayload = null;
    let toggledCompact = null;
    const mn = new Menu(root, {
      onShareTrana: p => { sharedPayload = p; },
      onCompactToggle: v => { toggledCompact = v; },
    });

    // Nightmare omitted -> strictly defaults to OFF
    mn.draw({ ready: true, max: 2, best: 2, people: [{ n: 'Ada', l: 1, on: true, me: true }], sound: true, seed: 4242, compact: false });
    const nmBtn = root.querySelector('#titleNightmare');
    assert.equal(nmBtn.getAttribute('aria-pressed'), 'false');
    assert.equal(nmBtn.dataset.on, '0');
    assert.ok(nmBtn.textContent.includes('Nightmare mode · Off'));

    // Host drawer callbacks: Share Seed to Trana + Compact/iPad toggle
    others.querySelector('#shareTrana').onclick();
    assert.ok(sharedPayload && sharedPayload.seed === 4242 && sharedPayload.code === '123 456',
      'Host menu Share Seed to Trana button must emit seed & room code');
    others.querySelector('#compactModeToggle').onclick();
    assert.equal(toggledCompact, true, 'Host menu compact toggle must flip compact mode cleanly');

    // Touch CSS enforces >= 48px height on phones/iPads
    assert.ok(headStyles.some(s => String(s.textContent).includes('min-height:48px')),
      'Menu styles must enforce >= 48px touch targets');
  } finally {
    globalThis.document = origDoc;
    globalThis.location = origLoc;
    globalThis.MutationObserver = origMO;
    globalThis.innerWidth = origInnerW;
    globalThis.innerHeight = origInnerH;
  }
});

audio.reset();
const failed = results.filter(r => !r.ok);
console.log(`\nSummary: ${results.length - failed.length}/${results.length} passed`);
if (failed.length) process.exit(1);
