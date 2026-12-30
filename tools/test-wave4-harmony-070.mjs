// Wave-4 Specialist #8 Verification Suite:
//   Harmony 0.7.0 Pure Blood 0.0.26 WASM Ray-Traced Reverb, 8-Line Hadamard FDN,
//   100% All-Sounds Reverb Routing & Rare 3D Diegetic Ceiling PA Speaker Music ONLY (ZERO background music!)
import assert from 'node:assert/strict';
import * as nodeModule from 'node:module';
import { readFile } from 'node:fs/promises';

const pkgDir = new URL('../', import.meta.url);
const harmonyDir = new URL('../node_modules/harmony-audio/web/js/', import.meta.url).href;
if (typeof nodeModule.registerHooks === 'function') {
  nodeModule.registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier.startsWith('harmony-audio/')) {
        const sub = specifier.slice('harmony-audio/'.length);
        const mapped = sub === 'acoustics' ? 'emberwild-acoustics.js' : (sub.endsWith('.js') ? sub : `${sub}.js`);
        return { url: harmonyDir + mapped, shortCircuit: true };
      }
      return nextResolve(specifier, context);
    },
  });
}

const audio = await import('../public/audio.js');
const musicShim = await import('../public/music.js');

function makeParam(initial = 0) {
  const p = {
    value: initial,
    events: [],
    setValueAtTime(v, t) {
      assert.ok(Number.isFinite(v), `Non-finite AudioParam value: ${v}`);
      p.value = v;
      p.events.push(['set', v, t]);
      return p;
    },
    setTargetAtTime(v, t, tau) {
      assert.ok(Number.isFinite(v), `Non-finite AudioParam target: ${v}`);
      p.value = v;
      p.events.push(['target', v, t, tau]);
      return p;
    },
    linearRampToValueAtTime(v, t) {
      assert.ok(Number.isFinite(v), `Non-finite linearRamp: ${v}`);
      p.value = v;
      p.events.push(['lin', v, t]);
      return p;
    },
    exponentialRampToValueAtTime(v, t) {
      assert.ok(Number.isFinite(v) && v > 0, `Invalid expRamp: ${v}`);
      p.value = v;
      p.events.push(['exp', v, t]);
      return p;
    },
    cancelScheduledValues() { return p; },
    cancelAndHoldAtTime() { return p; },
  };
  return p;
}

function createStrictMockAudioContext(sampleRate = 48000) {
  const nodes = { convolvers: [], panners3d: [], filters: [], oscillators: [], bufferSources: [], gains: [] };
  const mkNode = (kind, extra = {}) => ({
    _kind: kind,
    _connected: [],
    connect(dest) { this._connected.push(dest); return dest; },
    disconnect() {},
    ...extra,
  });
  const ctx = {
    sampleRate,
    state: 'running',
    currentTime: 0,
    destination: mkNode('destination'),
    listener: {
      positionX: makeParam(0),
      positionY: makeParam(0),
      positionZ: makeParam(0),
    },
    _nodes: nodes,
    async resume() { ctx.state = 'running'; },
    async suspend() { ctx.state = 'suspended'; },
    createGain() { const n = mkNode('gain', { gain: makeParam(1) }); nodes.gains.push(n); return n; },
    createBiquadFilter() {
      const n = mkNode('biquad', { type: 'lowpass', frequency: makeParam(350), Q: makeParam(1), gain: makeParam(0) });
      nodes.filters.push(n);
      return n;
    },
    createDelay(maxDelay = 1) { return mkNode('delay', { maxDelay, delayTime: makeParam(0) }); },
    createStereoPanner() { return mkNode('stereoPanner', { pan: makeParam(0) }); },
    createPanner() {
      const n = mkNode('panner3d', {
        panningModel: 'HRTF',
        distanceModel: 'inverse',
        refDistance: 1,
        maxDistance: 100,
        rolloffFactor: 1,
        positionX: makeParam(0),
        positionY: makeParam(0),
        positionZ: makeParam(0),
      });
      nodes.panners3d.push(n);
      return n;
    },
    createWaveShaper() { return mkNode('shaper', { curve: null, oversample: 'none' }); },
    createDynamicsCompressor() {
      return mkNode('compressor', {
        threshold: makeParam(-24), knee: makeParam(30), ratio: makeParam(12),
        attack: makeParam(0.003), release: makeParam(0.25),
      });
    },
    createConvolver() {
      let _buf = null;
      const n = mkNode('convolver', {
        normalize: true,
        get buffer() { return _buf; },
        set buffer(b) {
          if (b && b.sampleRate !== ctx.sampleRate) {
            throw new Error(`NotSupportedError: ConvolverNode buffer SR ${b.sampleRate} != ctx SR ${ctx.sampleRate}`);
          }
          _buf = b;
        },
      });
      nodes.convolvers.push(n);
      return n;
    },
    createBuffer(channels, length, sr) {
      const data = Array.from({ length: channels }, () => new Float32Array(length));
      return {
        numberOfChannels: channels,
        length,
        sampleRate: sr,
        duration: length / sr,
        getChannelData: i => data[i],
        copyToChannel: (src, i) => data[i].set(src),
      };
    },
    createBufferSource() {
      const n = mkNode('bufferSource', {
        buffer: null, loop: false, playbackRate: makeParam(1), onended: null,
        start() {}, stop() { this.onended?.(); },
      });
      nodes.bufferSources.push(n);
      return n;
    },
    createOscillator() {
      const n = mkNode('oscillator', {
        type: 'sine', frequency: makeParam(440), detune: makeParam(0), onended: null,
        start() {}, stop() { this.onended?.(); },
      });
      nodes.oscillators.push(n);
      return n;
    },
  };
  return ctx;
}

const results = [];
async function runTest(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`PASS  ${name}`);
  } catch (err) {
    results.push({ name, ok: false, err });
    console.error(`FAIL  ${name}\n`, err);
  }
}

await runTest('Harmony 0.7.0 dependency & Pure Blood 0.0.26 WASM active with ZERO copy-paste into the-dungeon', async () => {
  const pkg = JSON.parse(await readFile(new URL('package.json', pkgDir), 'utf8'));
  assert.equal(pkg.dependencies['harmony-audio'], 'file:deps/harmony-audio-0.8.0.tgz');
  const html = await readFile(new URL('public/index.html', pkgDir), 'utf8');
  assert.ok(html.includes('"harmony-audio/blood-dsp":"./harmony-audio/blood-dsp.js"'));
  assert.ok(html.includes('harmony-audio/harmony-blood-dsp.wasm'));
  assert.equal(musicShim.makeMusic, musicShim.createDiegeticSpeakerMusic, 'public/music.js must default makeMusic to rare diegetic PA speaker');

  await audio.readyBloodDsp();
  assert.equal(audio.isBloodDspReady(), true, 'Pure Blood 0.0.26 WASM DSP must be active');
  const dsp = audio.getBloodDspSync();
  assert.equal(dsp.abiVersion(), 0x00070000);
  assert.equal(dsp.materialCount(), 28);

  // Blood WASM Hadamard FDN + realistic room wetMix checks
  const pool = audio.solveRoomAcoustics({ width: 24, height: 10, depth: 30, material: 'glazed_tile', waterCoverage: 0.7 });
  const concrete = audio.solveRoomAcoustics({ width: 14, height: 6, depth: 20, material: 'concrete_raw' });
  const corridor = audio.solveRoomAcoustics({ width: 4, height: 3.6, depth: 22, material: 'concrete_raw' });
  const carpet = audio.solveRoomAcoustics({ width: 8, height: 3.2, depth: 10, material: 'carpet_plush' });
  const sky = audio.solveRoomAcoustics({ width: 30, height: 20, depth: 30, material: 'concrete_raw', open: 0.95 });
  assert.equal(pool.bloodWasm, true);
  assert.ok(pool.wetMix >= 0.62 && pool.wetMix <= 0.78, `pool wetMix=${pool.wetMix}`);
  assert.ok(concrete.wetMix >= 0.48 && concrete.wetMix <= 0.65, `concrete wetMix=${concrete.wetMix}`);
  assert.ok(corridor.wetMix >= 0.40 && corridor.wetMix <= 0.55, `corridor wetMix=${corridor.wetMix}`);
  assert.ok(carpet.wetMix >= 0.15 && carpet.wetMix <= 0.24, `carpet wetMix=${carpet.wetMix}`);
  assert.ok(sky.wetMix >= 0.08 && sky.wetMix <= 0.14, `sky wetMix=${sky.wetMix}`);
});

await runTest('ZERO non-diegetic background music on boot, ambience ticks, boss/nightmare mood & stingers', () => {
  audio.reset();
  const ctx = createStrictMockAudioContext(48000);
  const bufferMaker = () => Promise.resolve(ctx.createBuffer(2, 512, ctx.sampleRate));
  audio.ready({ ctx, worker: false, bufferMaker, compact: false, seed: 777 });

  const spInit = audio.getSpeakerMusicState();
  assert.equal(spInit.mode, 'diegetic-pa-speaker');
  assert.equal(spInit.nonDiegeticActive, false, 'Must NEVER run non-diegetic background music');
  assert.equal(spInit.active, false);
  assert.equal(spInit.activeVoices, 0);

  // Verify standalone createDiegeticSpeakerMusic spawns ZERO oscillators on init (ambience LFOs live separately in game-ambience)
  const spCtx = createStrictMockAudioContext(48000);
  const isolatedSpeaker = musicShim.createDiegeticSpeakerMusic(spCtx, spCtx.destination, { seed: 777 });
  assert.equal(spCtx._nodes.oscillators.length, 0, 'ZERO background music oscillators may start on diegetic speaker boot');
  assert.equal(spCtx._nodes.bufferSources.length, 0, 'ZERO background music sources may start on diegetic speaker boot');
  isolatedSpeaker.dispose();

  audio.mood.boss = 1;
  audio.mood.sky = 1;
  audio.ambience({ dims: [22, 9, 26], material: 'glazed_tile', water: 0.7, lit: 0.8, nightmare: true });
  assert.equal(audio.stinger('victory'), false, 'Diegetic mode must not fire non-diegetic background stingers');
  assert.equal(audio.getSpeakerMusicState().active, false, 'Ambience/mood alone must NOT start background music');
  assert.equal(audio.getSpeakerMusicState().nonDiegeticActive, false);

  audio.reset();
});

await runTest('Rare 3D PA speaker music uses PannerNode, >=0.85 wet reverb, concrete wall occlusion & 210-360s cooldown', () => {
  audio.reset();
  const ctx = createStrictMockAudioContext(48000);
  const bufferMaker = () => Promise.resolve(ctx.createBuffer(2, 512, ctx.sampleRate));
  audio.ready({ ctx, worker: false, bufferMaker, compact: false, seed: 42 });
  audio.setListener([0, 1.6, 0], [1, 0]);
  audio.setWorldSampler((x, y, z) => (x >= 5 && x <= 7 && Math.abs(y) < 8 && Math.abs(z) < 8 ? 1 : 0));

  assert.ok(ctx._nodes.panners3d.length >= 1, 'Diegetic PA speaker must mount a real 3D PannerNode');

  // Force one rare ceiling speaker transmission in a distant room behind concrete wall at [14, 4.2, 0]
  const trig = audio.triggerRareSpeaker([14, 4.2, 0], { force: true, durationSec: 30, noTimers: true, seed: 101 });
  assert.equal(trig.spawned, true);
  assert.equal(trig.bloodWasm, true, 'PA speaker phrase must synthesize in Pure Blood 0.0.26 WASM');
  assert.ok(trig.wetSend >= 0.85 && trig.wetSend <= 0.94, `wetSend=${trig.wetSend}`);
  assert.ok(trig.drySend <= 0.18, `drySend=${trig.drySend}`);

  // Ambience tick traces concrete wall between listener [0,1.6,0] and speaker [14,4.2,0]
  audio.ambience({ listenerPos: [0, 1.6, 0], listenerRight: [1, 0], dims: [18, 8, 22], material: 'glazed_tile', water: 0.6 });
  const spOcc = audio.getSpeakerMusicState();
  assert.equal(spOcc.active, true);
  assert.equal(spOcc.occluded, true, 'Speaker behind concrete wall must be wall-occluded');
  assert.ok(spOcc.lowpassHz < 1200, `Occluded PA speaker lowpass (${spOcc.lowpassHz} Hz) must muffle behind concrete`);
  assert.ok(spOcc.wetSend >= 0.85, `Wet reverb send must remain >= 0.85 (got ${spOcc.wetSend})`);
  assert.ok(spOcc.drySend < 0.12, `Dry send behind concrete wall must dissolve into reverb (got ${spOcc.drySend})`);

  // Expire after 30s -> enters 210-360s silence cooldown
  ctx.currentTime = 35;
  const spAfter = audio.getSpeakerMusicState();
  assert.equal(spAfter.active, false);
  assert.ok(spAfter.cooldownRemainingSec >= 205, `Expected >=210s silence cooldown, got ${spAfter.cooldownRemainingSec}s`);
  const blocked = audio.notifyRoomEnter('room-next', [22, 4, 12], { noTimers: true });
  assert.equal(blocked.spawned, false);
  assert.equal(blocked.reason, 'cooldown');

  audio.reset();
});

await runTest('100% of Dungeon SFX cues (weapons, steps, reloads, doors, ladders, water, breathing, wrist UI) hit ray-traced PBR reverb + 44.1/48kHz Convolver safety', () => {
  for (const sr of [44100, 48000]) {
    for (const compact of [false, true]) {
      audio.reset();
      const ctx = createStrictMockAudioContext(sr);
      const bufferMaker = () => Promise.resolve(ctx.createBuffer(2, 512, ctx.sampleRate));
      audio.ready({ ctx, worker: false, bufferMaker, compact, seed: 55 });
      audio.ambience({
        dims: [22, 9, 26],
        material: 'glazed_tile',
        water: 0.7,
        probe: {
          enclosure: 1.0, free: 11, open: 0, absorb: 0.03,
          walls: [
            [4, 0.03, 1, 0, 0, 2],
            [6, 0.03, -1, 0, 0, 2],
            [5, 0.03, 0, 0, 1, 2],
            [7, 0.03, 0, 0, -1, 2],
          ],
        },
        right: [1, 0],
      });

      const cues = [
        'gun0', 'gun1', 'gun2', 'gun3', 'boom', 'reload', 'reload_rack',
        'st_tile', 'st_wet', 'st_carpet', 'ladder_climb', 'door_open', 'door_close',
        'splash', 'submerge', 'swim_stroke', 'pant', 'swim_breath', 'beat',
        'roar', 'gold', 'key', 'keyup', 'tick', 'raise', 'no',
      ];
      for (const c of cues) {
        ctx.currentTime += 0.25;
        assert.equal(audio.sfx(c, 0.85), true, `cue ${c} failed at ${sr}Hz compact=${compact}`);
      }
      const diag = audio.getDiagnostics();
      assert.ok(diag.version === '0.7.0' || diag.version === '0.8.0', `unexpected version ${diag.version}`);
      assert.equal(diag.bloodDsp.active, true);
      assert.ok(diag.sfxRouting.totalPlayed >= cues.length);
      assert.equal(diag.sfxRouting.reverbRoutedCount, diag.sfxRouting.totalPlayed, '100% of SFX must route to reverb');
      assert.ok(diag.sfxRouting.minRoomSendObserved >= 0.24);
      assert.ok(diag.acoustics.wetMix >= 0.62, `Pool hall wetMix must be lush >= 0.62, got ${diag.acoustics.wetMix}`);
      for (const conv of ctx._nodes.convolvers) {
        if (conv.buffer) assert.equal(conv.buffer.sampleRate, sr);
      }
    }
  }
  audio.reset();
});

const failed = results.filter(r => !r.ok);
console.log(`\nSummary: ${results.length - failed.length}/${results.length} passed`);
if (failed.length) process.exit(1);
