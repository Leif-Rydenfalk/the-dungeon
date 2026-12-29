// Standalone verification suite for Wave-4 Specialist #2:
//   #4: Unified Multi-Tier Spatial Lighting, Multi-Bounce GI, Contact AO, Wet Specular & Volumetric Light Shafts
//   #8: Zero-Stutter Worker-Offloaded Room Streaming, Priority Queueing & 2019 iPad Memory Governor
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';

import * as GFX from '../public/gfx.js';
import * as ROOMS from '../public/rooms.js';
import { createWorkerHandler } from '../public/rooms-worker.js';
import { Vfx, poolBudgets, getVfxShaderSources } from '../public/vfx.js';
import { Layout } from '../public/world.js';
import { World } from '../public/physics.js';

const { T, U, PU, blockMesh, computeRoomGI, setSpatialGI, getShaderSources } = GFX;
const {
  Rooms,
  MEMORY_TIERS,
  resolveMemoryTier,
  estimateGeometryBytes,
  unpackBlockBuffer,
  scoreRoomPriority,
  StreamingPriorityQueue,
  MemoryGovernor,
} = ROOMS;

const results = [];
function check(name, fn) {
  const t0 = performance.now();
  const detail = fn();
  const ms = (performance.now() - t0).toFixed(2);
  results.push({ name, ms, detail });
  console.log(`PASS [${ms} ms] ${name}${detail ? ' — ' + detail : ''}`);
}

async function checkAsync(name, fn) {
  const t0 = performance.now();
  const detail = await fn();
  const ms = (performance.now() - t0).toFixed(2);
  results.push({ name, ms, detail });
  console.log(`PASS [${ms} ms] ${name}${detail ? ' — ' + detail : ''}`);
}

// ================================================================
// Helper: GLSL Preprocessor & Static Validator (WebGL2 + WebGL1/SwiftShader)
// ================================================================
function preprocessGLSL(src, defines = {}) {
  const lines = src.split('\n');
  const stack = [];
  const out = [];
  const active = () => stack.every(Boolean);
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const tr = raw.trim();
    if (tr.startsWith('#ifdef ')) {
      const sym = tr.slice(7).trim();
      stack.push(active() && Boolean(defines[sym]));
    } else if (tr.startsWith('#ifndef ')) {
      const sym = tr.slice(8).trim();
      stack.push(active() && !defines[sym]);
    } else if (tr.startsWith('#else')) {
      assert.ok(stack.length > 0, `Unmatched #else on line ${i + 1}`);
      const parentActive = stack.slice(0, -1).every(Boolean);
      stack[stack.length - 1] = parentActive && !stack[stack.length - 1];
    } else if (tr.startsWith('#endif')) {
      assert.ok(stack.length > 0, `Unmatched #endif on line ${i + 1}`);
      stack.pop();
    } else if (active()) {
      out.push(raw);
    }
  }
  assert.equal(stack.length, 0, 'Unclosed #ifdef/#ifndef block in GLSL');
  return out.join('\n');
}

function stripComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
}

function checkBalancedDelimiters(code, label) {
  const pairs = { '{': '}', '(': ')', '[': ']' };
  const closeToOpen = { '}': '{', ')': '(', ']': '[' };
  const stack = [];
  for (let i = 0; i < code.length; i++) {
    const ch = code[i];
    if (pairs[ch]) stack.push(ch);
    else if (closeToOpen[ch]) {
      assert.equal(stack.pop(), closeToOpen[ch], `Unbalanced '${ch}' in ${label}`);
    }
  }
  assert.equal(stack.length, 0, `Unclosed '${stack[stack.length - 1]}' in ${label}`);
}

function parseDecls(code, keyword) {
  const map = new Map();
  const re = new RegExp(`\\b${keyword}\\s+(?:(?:highp|mediump|lowp|flat)\\s+)*([a-zA-Z0-9_]+)\\s+([^;]+);`, 'g');
  let m;
  while ((m = re.exec(code)) !== null) {
    const type = m[1];
    for (const part of m[2].split(',')) {
      const name = part.trim().replace(/\[[^\]]*\]/, '').replace(/=.*$/, '').trim();
      if (name) map.set(name, type);
    }
  }
  return map;
}

function validateShaderPair(name, vsRaw, fsRaw, knownUniforms, defines) {
  const mode = defines.LITE ? 'LITE' : 'FULL';
  const label = `${name}[${mode}]`;
  for (const [stage, raw] of [['VS', vsRaw], ['FS', fsRaw]]) {
    assert.ok(typeof raw === 'string' && raw.length > 20, `${label} ${stage} empty`);
    assert.ok(!/\bundefined\b|\bNaN\b|\[object Object\]/.test(raw), `${label} ${stage} contains bad interpolation`);
    const pp = stripComments(preprocessGLSL(raw, defines));
    checkBalancedDelimiters(pp, `${label} ${stage}`);
    assert.ok(/\bvoid\s+main\s*\(\s*\)/.test(pp), `${label} ${stage} missing void main()`);
    // Guard against unsupported ES3-only built-ins in our code
    assert.ok(!/\b(isnan|isinf|tanh|atanh|round|texelFetch)\s*\(/.test(pp), `${label} ${stage} uses non-WebGL1/SwiftShader intrinsic`);
  }
  const vsPP = stripComments(preprocessGLSL(vsRaw, defines));
  const fsPP = stripComments(preprocessGLSL(fsRaw, defines));
  const vsVaryings = parseDecls(vsPP, 'varying');
  const fsVaryings = parseDecls(fsPP, 'varying');
  for (const [vName, fsType] of fsVaryings) {
    assert.ok(vsVaryings.has(vName), `${label} FS varying '${vName}' missing in VS`);
    assert.equal(vsVaryings.get(vName), fsType, `${label} varying '${vName}' type mismatch (${vsVaryings.get(vName)} vs ${fsType})`);
  }
  const builtInUniforms = new Set(['modelMatrix', 'modelViewMatrix', 'projectionMatrix', 'viewMatrix', 'normalMatrix', 'cameraPosition']);
  const allUniforms = new Map([...parseDecls(vsPP, 'uniform'), ...parseDecls(fsPP, 'uniform')]);
  for (const uName of allUniforms.keys()) {
    if (builtInUniforms.has(uName)) continue;
    assert.ok(knownUniforms.has(uName), `${label} declares unknown uniform '${uName}'`);
  }
}

// Helper: synthesize binary block wire buffer matching server format
function makeBinaryBlock(nv = 600, ni = 1200, seed = 1) {
  const posBytes = nv * 6;
  const idxOff = (8 + posBytes + 3) & ~3;
  const colOff = idxOff + ni * 4;
  const norOff = colOff + nv * 4;
  const matOff = norOff + nv * 3;
  const probeOff = matOff + nv;
  const total = probeOff + 192;
  const ab = new ArrayBuffer(total);
  const head = new Uint32Array(ab, 0, 2);
  head[0] = nv; head[1] = ni;
  const pos = new Int16Array(ab, 8, nv * 3);
  for (let i = 0; i < nv; i++) {
    pos[i * 3]     = ((i * 37 + seed * 13) % 12000);
    pos[i * 3 + 1] = ((i * 29 + seed * 7) % 10000);
    pos[i * 3 + 2] = ((i * 41 + seed * 19) % 12000);
  }
  const idx = new Uint32Array(ab, idxOff, ni);
  for (let i = 0; i < ni; i++) idx[i] = i % nv;
  const col = new Uint8Array(ab, colOff, nv * 4);
  for (let i = 0; i < nv * 4; i++) col[i] = (i * 17 + seed) & 255;
  const nor = new Int8Array(ab, norOff, nv * 3);
  for (let i = 0; i < nv; i++) { nor[i * 3] = 0; nor[i * 3 + 1] = 127; nor[i * 3 + 2] = 0; }
  const mat = new Uint8Array(ab, matOff, nv);
  mat.fill(16);
  const probe = new Uint8Array(ab, probeOff, 192);
  for (let i = 0; i < 192; i++) probe[i] = (80 + (i + seed) % 120);
  return ab;
}

// ================================================================
// 1. Export & API Backward-Compatibility Verification
// ================================================================
check('All legacy exports preserved across gfx.js, rooms.js, vfx.js', () => {
  const reqGfx = [
    'T', 'NL', 'U', 'LD', 'setLite', 'mk', 'LAYERS', 'loadSurfaces', 'SURF', 'PU',
    'four', 'rewall', 'blockMesh', 'panelMesh', 'pool', 'ribbon', 'fall', 'slideWater',
    'lavaPool', 'paneMesh', 'slidePipe', 'obstacle', 'entMat', 'stuffMat', 'paint',
    'loft', 'model', 'rig', 'relicMesh', 'setCreatures', 'playerRig', 'mobRig',
    'bossRig', 'Cubes', 'Soft', 'text', 'buildSky', 'settle', 'Post',
    'computeRoomGI', 'setSpatialGI', 'getShaderSources',
  ];
  for (const k of reqGfx) assert.ok(k in GFX, `Missing gfx.js export: ${k}`);
  for (const k of ['uGiSky', 'uGiGround', 'uGiMeta', 'uGiRoom']) assert.ok(k in U, `Missing GI uniform: ${k}`);
  const reqRooms = [
    'Rooms', 'MEMORY_TIERS', 'resolveMemoryTier', 'estimateGeometryBytes',
    'estimateMeshBytes', 'unpackBlockBuffer', 'scoreRoomPriority',
    'StreamingPriorityQueue', 'MemoryGovernor',
  ];
  for (const k of reqRooms) assert.ok(k in ROOMS, `Missing rooms.js export: ${k}`);
  return `${reqGfx.length} gfx exports, ${reqRooms.length} rooms exports`;
});

// ================================================================
// 2. Shader Static Validation (FULL + LITE, WebGL2 + WebGL1/SwiftShader)
// ================================================================
check('GLSL shader static validation (FULL & LITE across all world/water/entity/VFX shaders)', () => {
  const sources = getShaderSources();
  const baseUniforms = new Set([
    ...Object.keys(U), ...Object.keys(PU),
    'uTint', 'uFlash', 'uRough', 'uAura', 'uHeld', 'uKind', 'uFall', 'uCol', 'uConeK', 'uFlashK',
  ]);
  let validated = 0;
  for (const key of ['wall', 'entity', 'stuff', 'pool', 'flow']) {
    const sh = sources[key];
    validateShaderPair(`gfx.${key}`, sh.vs, sh.fs, baseUniforms, { FRAG: 1 });
    validateShaderPair(`gfx.${key}`, sh.vs, sh.fs, baseUniforms, { FRAG: 1, LITE: 1 });
    validated += 2;
  }
  // Verify upgraded shader features exist in wall FS
  assert.ok(sources.surf.includes('giBounce('), 'Missing giBounce() in SURF');
  assert.ok(sources.surf.includes('contactAO('), 'Missing contactAO() in SURF');
  assert.ok(sources.surf.includes('multiBounceAO('), 'Missing multiBounceAO() in SURF');
  assert.ok(sources.surf.includes('poolWet('), 'Missing poolWet() in SURF');
  assert.ok(sources.surf.includes('causticN('), 'Missing causticN() in SURF');

  // Instantiate Vfx with real Three.js scenes to validate every compiled ShaderMaterial in vfx.js
  const s = new T.Scene(), w = new T.Scene(), g = new T.Scene();
  const vfx = new Vfx(s, w, g, { compact: false });
  const vfxMats = [
    ['vfx.tracer', vfx.tracerMesh.material],
    ['vfx.ring', vfx.ringMesh.material],
    ['vfx.cone', vfx.coneMesh.material],
    ['vfx.shaft', vfx.shaftMesh.material],
    ['vfx.muzzle', vfx.muzzleMesh.material],
  ];
  for (const [label, mat] of vfxMats) {
    const uSet = new Set([...baseUniforms, ...Object.keys(mat.uniforms || {})]);
    validateShaderPair(label, mat.vertexShader, mat.fragmentShader, uSet, { FRAG: 1 });
    validateShaderPair(label, mat.vertexShader, mat.fragmentShader, uSet, { FRAG: 1, LITE: 1 });
    validated += 2;
  }
  const vfxSrc = getVfxShaderSources();
  assert.ok(vfxSrc.shaft?.fs.includes('#ifdef LITE'), 'Shaft shader must include LITE fast path');

  // Bonus: If Khronos glslangValidator is installed, run REAL GLSL ES 3.00 WebGL2 compilation on every VS & FS (FULL + LITE)!
  let glslCompiled = 0;
  let hasGlslang = false;
  try {
    execFileSync('glslangValidator', ['--version'], { stdio: 'ignore' });
    hasGlslang = true;
  } catch {}
  if (hasGlslang) {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dungeon-w4-glsl-'));
    try {
      const files = [];
      const emitStage = (id, stage, body, isLite, isInstanced) => {
        const ext = stage === 'vs' ? 'vert' : 'frag';
        const pre = stage === 'vs'
          ? `#version 300 es
#define attribute in
#define varying out
#define texture2D texture
${isLite ? '#define LITE 1' : ''}
precision highp float;
precision highp int;
precision highp sampler2DArray;
uniform mat4 modelMatrix;
uniform mat4 modelViewMatrix;
uniform mat4 projectionMatrix;
uniform mat4 viewMatrix;
uniform mat3 normalMatrix;
uniform vec3 cameraPosition;
in vec3 position;
in vec3 normal;
in vec2 uv;
${isInstanced ? 'in mat4 instanceMatrix;' : ''}
`
          : `#version 300 es
#define varying in
layout(location = 0) out highp vec4 pc_fragColor;
#define gl_FragColor pc_fragColor
#define texture2D texture
${isLite ? '#define LITE 1' : ''}
precision highp float;
precision highp int;
precision highp sampler2DArray;
uniform mat4 viewMatrix;
uniform vec3 cameraPosition;
`;
        const file = path.join(tmpDir, `${id}-${isLite ? 'lite' : 'full'}.${ext}`);
        fs.writeFileSync(file, pre + body);
        files.push(file);
      };
      for (const key of ['wall', 'entity', 'stuff', 'pool', 'flow']) {
        const sh = sources[key];
        for (const isLite of [false, true]) {
          emitStage(`gfx-${key}`, 'vs', sh.vs, isLite, false);
          emitStage(`gfx-${key}`, 'fs', sh.fs, isLite, false);
        }
      }
      const instancedSet = new Set(['vfx.tracer', 'vfx.ring', 'vfx.shaft']);
      for (const [label, mat] of vfxMats) {
        const id = label.replace('.', '-');
        const inst = instancedSet.has(label);
        for (const isLite of [false, true]) {
          emitStage(id, 'vs', mat.vertexShader, isLite, inst);
          emitStage(id, 'fs', mat.fragmentShader, isLite, inst);
        }
      }
      try {
        execFileSync('glslangValidator', files, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
      } catch (err) {
        throw new Error(`glslangValidator batch compile failed:\n${err.stdout || ''}\n${err.stderr || ''}`);
      }
      glslCompiled = files.length;
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }
  return `${validated} shader pairs statically verified` + (hasGlslang ? ` + ${glslCompiled}/${glslCompiled} real glslangValidator GLSL ES 3.00 compiles clean!` : '');
});

// ================================================================
// 3. Spatial Multi-Bounce GI Palette Differentiation
// ================================================================
check('Multi-Bounce GI responds accurately to Gardens, Pool Halls, Lava Calderas & Brutalist Concrete', () => {
  const garden = computeRoomGI({ th: 'inner-court', garden: true, b: [0, 30, 0, 26, 0, 30], m: [43, 45, 20], l: 1 }, { camY: 2, mood: 0 });
  const pool = computeRoomGI({ th: 'pool-hall', b: [0, 24, 0, 10, 0, 24], m: [2, 16, 16], l: 1 }, { camY: 2, mood: 0, waterNear: 0.9 });
  const lava = computeRoomGI({ th: 'lava', b: [0, 24, -120, -104, 0, 24], m: [4, 4, 4], l: 3 }, { camY: -118, mood: 0, lavaNear: 0.95 });
  const concrete = computeRoomGI({ th: 'bunker-metro', b: [0, 20, -60, -52, 0, 20], m: [1, 1, 1], l: 2 }, { camY: -58, mood: 0 });

  assert.ok(garden.openness >= 0.85 && garden.ground[1] > garden.ground[2], 'Garden must have high openness & foliage bounce');
  assert.ok(pool.ground[2] > pool.ground[0] * 1.5 && pool.waterBounce >= 0.85 && pool.wetness >= 0.8, 'Pool hall must bounce turquoise light & wetness');
  assert.ok(lava.ground[0] > 1.25 && lava.ground[0] > lava.ground[2] * 4 && lava.lavaBounce >= 0.9, 'Lava caldera must emit molten ember underglow');
  assert.ok(concrete.sky[2] > concrete.sky[0] && concrete.ground[0] > concrete.ground[2], 'Brutalist concrete needs cool-top/warm-bottom 3D separation');

  setSpatialGI(pool, 1.0);
  assert.ok(Math.abs(U.uGiMeta.value.z - pool.waterBounce) < 1e-4, 'setSpatialGI updates U.uGiMeta');
  // NaN / bad input safety
  const bad = computeRoomGI(null, { camY: NaN, mood: Infinity, waterNear: -5, lavaNear: NaN });
  for (const v of [...bad.sky, ...bad.ground, bad.openness, bad.height, bad.waterBounce, bad.lavaBounce]) {
    assert.ok(Number.isFinite(v), 'computeRoomGI must never produce NaN/Infinity');
  }
  return `garden(open=${garden.openness.toFixed(2)}), pool(gndB=${pool.ground[2].toFixed(2)}), lava(gndR=${lava.ground[0].toFixed(2)}), concrete(3D contrast OK)`;
});

// ================================================================
// 4. Worker-Offloaded Binary Decoding with Zero-Copy Transferables + Fallback
// ================================================================
await checkAsync('Worker-offloaded zero-copy Transferable decoding, bounds, cancellation & main-thread fallback', async () => {
  const worldData = {
    seed: 42,
    sea: 140,
    zones: [-93, -1e5],
    rooms: [{ b: [0, 12, 0, 8, 0, 12], m: [16, 16, 1], l: 1, th: 'pool' }],
    cuts: [],
    solids: [],
    water: [],
    uses: [],
    spawns: [{ p: [6, 0, 6] }],
    slides: [],
    panels: [],
    points: [],
  };
  const L = new Layout(worldData);
  const world = new World(L);

  // Wire up the real rooms-worker.js handler behind an in-process Worker shim that verifies Transferable lists
  let transferCalls = 0;
  let totalTransferredBuffers = 0;
  const workerShim = {
    onmessage: null,
    onerror: null,
    postMessage(msg, transfer) {
      if (transfer) {
        const uniq = new Set(transfer);
        assert.equal(uniq.size, transfer.length, 'Duplicate ArrayBuffer in main->worker transfer list');
      }
      queueMicrotask(() => handle(msg));
    },
  };
  const handle = createWorkerHandler((msg, transfer) => {
    if (transfer) {
      transferCalls++;
      totalTransferredBuffers += transfer.length;
      const uniq = new Set(transfer);
      assert.equal(uniq.size, transfer.length, 'Duplicate ArrayBuffer in worker->main transfer list (would throw DataCloneError)');
      for (const buf of transfer) assert.ok(buf instanceof ArrayBuffer, 'Transferable must be ArrayBuffer');
    }
    workerShim.onmessage?.({ data: msg });
  });
  workerShim.postMessage({ w: JSON.stringify(worldData), seed: 42, doors: [], compact: true });

  const rooms = new Rooms({
    worker: workerShim,
    T,
    L,
    L2: L,
    world,
    seed: 42,
    scene: new T.Scene(),
    model: GFX.model,
    stuffMat: GFX.stuffMat,
    place: () => {},
    unplace: () => {},
    rewall: GFX.rewall,
    doors: [],
    tier: 'compact',
  });

  // Single block worker decode
  const rawBuf = makeBinaryBlock(600, 1200, 7);
  const decoded = await rooms.decodeBlock('0,0,0', [0, 0, 0], rawBuf);
  assert.equal(decoded.nv, 600);
  assert.equal(decoded.ni, 1200);
  assert.ok(decoded.pos4 instanceof Int16Array && decoded.pos4.length === 2400);
  assert.ok(decoded.nor4 instanceof Int8Array && decoded.nor4.length === 2400);
  assert.ok(decoded.probe instanceof Float32Array && decoded.probe.length === 192);
  assert.ok(decoded.bounds && decoded.bounds.radius > 0 && decoded.bounds.worldBox.length === 6);
  const expectedBytes = 2400 * 2 + 2400 * 1 + 2400 * 1 + 1200 * 4;
  assert.equal(decoded.gpuBytes, expectedBytes);

  // Build Three.js mesh directly from pre-packed worker buffers (zero main-thread four())
  const mesh = blockMesh([0, 0, 0], decoded);
  assert.equal(mesh.geometry.attributes.position.array, decoded.pos4, 'blockMesh must reuse pre-packed pos4 without copying');
  assert.equal(mesh.geometry.attributes.aN.array, decoded.nor4, 'blockMesh must reuse pre-packed nor4 without copying');
  assert.ok(mesh.geometry.boundingSphere && mesh.geometry.boundingSphere.radius > 0);
  assert.equal(estimateGeometryBytes(mesh.geometry), expectedBytes);
  mesh.geometry.dispose();

  // Also test worker room furnishing ({ i, t }) with zero-copy Transferable attribute buffers & bounds
  const furnished = await new Promise((resolve, reject) => {
    const origPut = rooms.put.bind(rooms);
    rooms.put = (i, r) => {
      origPut(i, r);
      resolve({ i, r });
    };
    rooms.turns([[0, 1]]);
    rooms.update(new Map(), [[6, 1.7, 6]]);
    setTimeout(() => reject(new Error('Room furnishing timed out')), 2000);
  });
  assert.equal(furnished.i, 0);
  if (furnished.r) {
    assert.ok(furnished.r.bounds && furnished.r.bounds.radius > 0, 'Worker furnished room must include bounds');
    assert.ok(furnished.r.gpuBytes > 0, 'Worker furnished room must report gpuBytes');
    assert.ok(rooms.things.has(0), 'Furnished room must be tracked in rooms.things');
    rooms.clear(0);
    assert.ok(!rooms.things.has(0), 'Cleared room must be removed from rooms.things');
  }

  // Batch decode off-thread
  const batch = await rooms.decodeBatch([
    { key: '1,0,0', b: [1, 0, 0], buffer: makeBinaryBlock(120, 240, 11) },
    { key: '2,0,0', b: [2, 0, 0], buffer: makeBinaryBlock(150, 300, 13) },
  ]);
  assert.equal(batch.length, 2);
  assert.equal(batch[0].result.nv, 120);
  assert.equal(batch[1].result.nv, 150);

  // Truncated buffer fail-closed
  await assert.rejects(() => rooms.decodeBlock('bad', [0, 0, 0], new ArrayBuffer(12)), /Truncated|Invalid/);

  // Main-thread fallback when worker is unavailable
  rooms.g.worker = null;
  const fb = await rooms.decodeBlock('3,0,0', [3, 0, 0], makeBinaryBlock(90, 180, 19));
  assert.equal(fb.nv, 90);
  const st = rooms.getStreamingStats();
  assert.ok(st.workerDecodes >= 3, `Expected >= 3 worker decodes, got ${st.workerDecodes}`);
  assert.equal(st.fallbackDecodes, 1, 'Expected 1 main-thread fallback decode');
  assert.ok(transferCalls >= 2 && totalTransferredBuffers >= 16);
  return `workerDecodes=${st.workerDecodes}, fallbackDecodes=${st.fallbackDecodes}, transferables=${totalTransferredBuffers} ArrayBuffers`;
});

// ================================================================
// 5. Frustum + Distance + Look-Direction Priority Queue & Stale Cancellation
// ================================================================
check('Priority streaming queue strictly prioritizes look-ahead/frustum/fall-ahead rooms & cancels stale fetches', () => {
  const q = new StreamingPriorityQueue({ maxDist: 90, cancelDist: 105 });
  // Build real Three.js perspective camera & frustum looking down +Z from origin
  const cam3 = new T.PerspectiveCamera(74, 16 / 9, 0.1, 200);
  cam3.position.set(0, 2, 0);
  cam3.lookAt(0, 2, 10);
  cam3.updateMatrixWorld();
  const frustum = new T.Frustum();
  frustum.setFromProjectionMatrix(new T.Matrix4().multiplyMatrices(cam3.projectionMatrix, cam3.matrixWorldInverse));

  let abortedKeys = [];
  const addRoom = (key, box) => q.enqueue(key, box, { key }, { abort: () => abortedKeys.push(key) });

  // Equal distance (24m) in 4 directions + farther ahead (36m) + distant behind (115m stale)
  addRoom('ahead_near',  [-4, 4, 0, 8, 24, 32]);
  addRoom('ahead_far',   [-4, 4, 0, 8, 36, 44]);
  addRoom('side_left',   [24, 32, 0, 8, -4, 4]);
  addRoom('behind_near', [-4, 4, 0, 8, -32, -24]);
  addRoom('behind_stale',[-4, 4, 0, 8, -125, -115]);

  const camState = { pos: [0, 2, 0], dir: [0, 0, 1], vel: [0, 0, 5], frustum };
  const ordered = q.peekOrdered(camState);
  const keys = ordered.map(e => e.key);

  assert.equal(keys[0], 'ahead_near', `Expected ahead_near first, got ${keys.join(',')}`);
  assert.equal(keys[1], 'ahead_far', `Expected ahead_far ahead of side/behind, got ${keys.join(',')}`);
  assert.ok(keys.indexOf('ahead_far') < keys.indexOf('behind_near'), 'Look-ahead room must strictly outrank behind-camera room');
  assert.ok(!keys.includes('behind_stale'), 'Stale distant behind-camera room must be cancelled');
  assert.deepEqual(abortedKeys, ['behind_stale'], 'Stale fetch abort() must fire');
  assert.equal(q.cancelledCount, 1);

  const sAhead = scoreRoomPriority([-4, 4, 0, 8, 24, 32], camState);
  const sBehind = scoreRoomPriority([-4, 4, 0, 8, -32, -24], camState);
  assert.ok(sAhead.inFrustum && !sBehind.inFrustum);
  assert.ok(sAhead.score > sBehind.score * 6, `Ahead (${sAhead.score.toFixed(1)}) should vastly outrank behind (${sBehind.score.toFixed(1)})`);

  // Shaft-fall look-ahead test: falling fast downward prioritizes room below over equidistant room above
  const fallCam = { pos: [0, 20, 0], dir: [0, -0.4, 0.9], vel: [0, -14, 0] };
  const below = scoreRoomPriority([-4, 4, -8, 0, -4, 4], fallCam);
  const above = scoreRoomPriority([-4, 4, 40, 48, -4, 4], fallCam);
  assert.ok(below.score > above.score * 2, `Falling shaft below (${below.score.toFixed(1)}) must outrank above (${above.score.toFixed(1)})`);

  return `order=[${keys.join(' > ')}], ahead/behind ratio=${(sAhead.score / sBehind.score).toFixed(1)}x, cancelled=${q.cancelledCount}`;
});

// ================================================================
// 6. 2019 iPad Memory Governor & 100% Geometry Disposal Audit (200 Transitions!)
// ================================================================
check('2019 iPad Memory Governor enforces <=48MB / <=100 blocks with 0 leaks across 200 room transitions', () => {
  const scene = new T.Scene();
  const sharedWallMat = new T.ShaderMaterial();
  sharedWallMat.userData = { shared: true };
  let sharedMatDisposes = 0;
  sharedWallMat.dispose = () => { sharedMatDisposes++; };

  const worldData = {
    seed: 99, sea: 140, zones: [-93, -1e5],
    rooms: Array.from({ length: 200 }, (_, i) => ({
      b: [i * 12, i * 12 + 12, 0, 8, 0, 12], m: [16, 16, 1], l: 1, th: 'pool',
    })),
    cuts: [], solids: [], water: [], uses: [], spawns: [{ p: [6, 0, 6] }], slides: [], panels: [], points: [],
  };
  const L = new Layout(worldData);
  const rooms = new Rooms({
    worker: null, T, L, L2: L, world: new World(L), seed: 99,
    scene, model: GFX.model, stuffMat: GFX.stuffMat,
    place: () => {}, unplace: () => {}, rewall: GFX.rewall, doors: [],
    tier: 'compact',
  });

  // Track exact real .dispose() calls on every created BufferGeometry and private Material
  let realGeoCreated = 0, realGeoDisposed = 0;
  let realMatCreated = 0, realMatDisposed = 0;
  function makeTrackedGeo(bytesTarget) {
    // 1 vertex = pos(8) + nor(4) + col(4) + uv(8) + idx(4) = 28 bytes/vertex
    const nv = Math.max(100, Math.floor(bytesTarget / 28));
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.BufferAttribute(new Int16Array(nv * 4), 4));
    g.setAttribute('aN', new T.BufferAttribute(new Int8Array(nv * 4), 4, true));
    g.setAttribute('aC', new T.BufferAttribute(new Uint8Array(nv * 4), 4, true));
    g.setAttribute('uv', new T.BufferAttribute(new Float32Array(nv * 2), 2));
    g.setIndex(new T.BufferAttribute(new Uint32Array(nv), 1));
    realGeoCreated++;
    const orig = g.dispose.bind(g);
    g.dispose = () => { realGeoDisposed++; orig(); };
    return g;
  }
  function makeTrackedMat() {
    const m = new T.ShaderMaterial();
    realMatCreated++;
    const orig = m.dispose.bind(m);
    m.dispose = () => { realMatDisposed++; orig(); };
    return m;
  }

  const blocks = new Map();
  let maxObservedVram = 0;
  let maxObservedBlocks = 0;
  const compactCap = MEMORY_TIERS.compact.maxVramBytes; // 48 MB
  const compactBlockCap = MEMORY_TIERS.compact.maxBlocks; // 100 blocks

  // Simulate 200 room transitions (4 distinct blocks + 1 room prop mesh per transition = 800 blocks + 200 rooms!)
  for (let step = 0; step < 200; step++) {
    const px = step * 12 + 6;
    for (let j = 0; j < 4; j++) {
      const key = `${step},0,${j}`;
      if (blocks.has(key)) continue;
      // ~680 KB per block so 100 blocks = ~68 MB (> 48 MB cap!) forcing strict VRAM-cap LRU eviction
      const geo = makeTrackedGeo(680 * 1024);
      const mesh = new T.Mesh(geo, sharedWallMat);
      mesh.visible = j === 0; // only current block visible
      scene.add(mesh);
      blocks.set(key, { b: [step, 0, j], at: step, parts: [mesh], geo, done: 1 });
    }
    // Also add room furnishings with private material
    const pGeo = makeTrackedGeo(96 * 1024);
    const pMat = makeTrackedMat();
    const pMesh = new T.Mesh(pGeo, pMat);
    scene.add(pMesh);
    rooms.governor.register('room:' + step, {
      kind: 'room', key: step, meshes: [pMesh],
      onEvict: () => { scene.remove(pMesh); },
    });

    // Run memory governor sync every transition
    rooms.evictToBudget(blocks, [[px, 2, 6]]);
    const st = rooms.getStreamingStats();
    if (st.vramBytes > maxObservedVram) maxObservedVram = st.vramBytes;
    if (st.blockCount > maxObservedBlocks) maxObservedBlocks = st.blockCount;

    assert.ok(st.vramBytes <= compactCap, `Step ${step}: VRAM ${st.vramMB} MB exceeded 48 MB compact cap!`);
    assert.ok(st.blockCount <= compactBlockCap, `Step ${step}: blocks ${st.blockCount} exceeded 100 compact cap!`);
    assert.ok(st.roomPropCount <= MEMORY_TIERS.compact.maxRoomProps, `Step ${step}: roomProps exceeded cap`);
    assert.equal(st.leakedGeometries, 0, `Step ${step}: leaked geometries detected`);
    assert.equal(st.leakedMaterials, 0, `Step ${step}: leaked materials detected`);
  }

  const mid = rooms.getStreamingStats();
  assert.ok(mid.evictions >= 850, `Expected >= 850 LRU evictions over 200 transitions (800 blocks + 200 rooms), got ${mid.evictions}`);
  assert.equal(realGeoDisposed, mid.geometriesDisposed, 'Real BufferGeometry.dispose() count must match governor audit');
  assert.equal(realMatDisposed, mid.materialsDisposed, 'Real Material.dispose() count must match governor audit');
  assert.equal(sharedMatDisposes, 0, 'Shared wallM material must NEVER be disposed');

  // Final cleanup check: 100% disposal with 0 leaks
  rooms.disposeAll(blocks);
  const end = rooms.getStreamingStats();
  assert.equal(end.vramBytes, 0);
  assert.equal(end.blockCount, 0);
  assert.equal(end.activeGeometries, 0);
  assert.equal(end.activeMaterials, 0);
  assert.equal(realGeoCreated, realGeoDisposed, `Geometry leak! created=${realGeoCreated} disposed=${realGeoDisposed}`);
  assert.equal(realMatCreated, realMatDisposed, `Material leak! created=${realMatCreated} disposed=${realMatDisposed}`);

  // Also test the <= 100 block cap directly with small 40 KB blocks (well under 48 MB VRAM)
  const smallGov = new MemoryGovernor({ tier: 'compact' });
  let smallDisposed = 0;
  for (let i = 0; i < 180; i++) {
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.BufferAttribute(new Int16Array(1200 * 4), 4));
    const orig = g.dispose.bind(g);
    g.dispose = () => { smallDisposed++; orig(); };
    smallGov.register('block:s' + i, { kind: 'block', key: 's' + i, meshes: [new T.Mesh(g, sharedWallMat)] });
    const s = smallGov.stats();
    assert.ok(s.blockCount <= 100, `Small block count ${s.blockCount} exceeded 100 cap`);
  }
  assert.equal(smallDisposed, 80, 'Exactly 80 oldest blocks must be LRU-evicted and disposed');
  smallGov.disposeAll();
  assert.equal(smallDisposed, 180, 'All 180 small block geometries must be disposed with 0 leaks');

  // A stationary camera in a chamber larger than the compact cache must
  // stop requesting blocks. Count unfinished requests as resident too.
  const chamber = new Map(Array.from({ length: 130 }, (_, i) => ['cell' + i, [i, 0, 0]]));
  const live = new Map(), wanted = new Map();
  let requests = 0, previews = 0;
  const gather = p => { if (p === 'preview') previews++; return chamber; };
  function streamTick(view) {
    ROOMS.planBlocks(wanted, smallGov.limits.maxBlocks, chamber,
      [['player', 54, view]], gather, [['preview', 26]]);
    let sent = 0;
    for (const [k, b] of wanted) {
      if (live.has(k)) continue;
      if (sent++ === 12) break;
      live.set(k, { b, done: false, parts: [{ visible: true }] });
      requests++;
    }
    smallGov.syncExternalBlocks(live, null, null, [], wanted);
  }
  for (let i = 0; i < 32; i++) {
    streamTick(null);
    if (i % 2) for (const e of live.values()) e.done = true;
  }
  assert.equal(requests, 100);
  assert.equal(live.size, 100);
  assert.equal(previews, 0);
  // A changed frustum should replace a speculative block only once.
  const turn = new Set(['cell0', 'cell129']);
  streamTick(turn);
  live.get('cell129').done = true;
  streamTick(turn);
  streamTick(turn);
  assert.equal(requests, 101);
  assert.equal(live.size, 100);
  assert.ok(live.has('cell0') && live.has('cell129') && !live.has('cell99'));
  smallGov.disposeAll();

  // Two overlapping cameras share keys and alternate unique picks.
  ROOMS.planBlocks(wanted, 4, chamber, [
    ['first', 48, new Set(['cell0', 'cell1', 'cell2'])],
    ['second', 48, new Set(['cell0', 'cell8', 'cell9'])],
  ], gather);
  assert.deepEqual([...wanted.keys()], ['cell0', 'cell8', 'cell1', 'cell9']);
  ROOMS.planBlocks(wanted, 2, chamber, [['first', 48]],
    p => p === 'first' ? new Map([['cell42', [42, 0, 0]]]) : chamber, [['preview', 26]]);
  assert.deepEqual([...wanted.keys()], ['cell42', 'cell0']);

  // Also verify standard (140 MB) & high (260 MB) tier presets
  assert.equal(resolveMemoryTier('standard').maxVramBytes, 140 * 1024 * 1024);
  assert.equal(resolveMemoryTier('high').maxVramBytes, 260 * 1024 * 1024);

  return `200 transitions (800 blocks + 200 rooms), peakVRAM=${(maxObservedVram / 1048576).toFixed(2)}/48MB, peakBlocks=${maxObservedBlocks}/100, evicted=${mid.evictions}, disposed=${realGeoDisposed}/${realGeoCreated} geos (0 leaks)`;
});

// ================================================================
// 7. VFX Compact Budget, Volumetric Light Shafts & Zero-Alloc Steady-State
// ================================================================
check('vfx.js compact budget bounded (<0.2 ms/frame CPU, zero per-frame allocations after warmup)', () => {
  const scene = new T.Scene(), water = new T.Scene(), gun = new T.Scene();
  const vfxCompact = new Vfx(scene, water, gun, { compact: true });
  const vfxFull = new Vfx(new T.Scene(), new T.Scene(), new T.Scene(), { compact: false });
  const cb = poolBudgets({ compact: true });
  const fb = poolBudgets({ compact: false });
  assert.ok(cb.shafts <= 6 && fb.shafts > cb.shafts, 'Compact shaft budget must be strictly bounded below full');

  // Build synthetic world with 60 bright ceiling panels & lava pools
  const panels = Array.from({ length: 60 }, (_, i) => [
    (i % 10) * 4, 9.5, Math.floor(i / 10) * 4, 1.8, 1.8, 1.4, i % 8, 0,
  ]);
  const fakeWorld = {
    at: () => false,
    l: { w: { panels, uses: [{ kind: 'idol', p: [8, 1, 8] }] } },
  };
  const room = { th: 'pool-hall', garden: true, b: [-4, 44, 0, 14, -4, 44], m: [2, 16, 20], l: 1 };
  const lavaPools = [{ b: [0, 12, 0, 12], y: -2, k: 1 }];
  const camPos = [12, 2, 12];
  const cubesStub = { add() {} };
  const softStub = { add() {} };

  // Heavy burst stress test to saturate all pools
  for (let i = 0; i < 40; i++) {
    vfxCompact.explosion([10 + i * 0.2, 1, 10], 1.5);
    vfxCompact.spawnTracer(0, 1, 0, 10, 1, 10);
    vfxCompact.splash(12, 0, 12, 1.6);
  }
  vfxCompact.emitAtmosphere(0.016, camPos, room, 0, 0.4, fakeWorld);
  const stStress = vfxCompact.stats();
  assert.ok(stStress.soft <= cb.soft, `soft ${stStress.soft} > ${cb.soft}`);
  assert.ok(stStress.sparks <= cb.sparks, `sparks ${stStress.sparks} > ${cb.sparks}`);
  assert.ok(stStress.tracers <= cb.tracers, `tracers ${stStress.tracers} > ${cb.tracers}`);
  assert.ok(stStress.rings <= cb.rings, `rings ${stStress.rings} > ${cb.rings}`);
  assert.ok(stStress.shafts > 0 && stStress.shafts <= cb.shafts, `shafts ${stStress.shafts} must be in 1..${cb.shafts}`);

  // Warmup 240 frames so V8 JIT optimizes the hot loops cleanly
  const stepFrame = () => {
    vfxCompact.emitLava(0.016, lavaPools, camPos);
    vfxCompact.emitAtmosphere(0.016, camPos, room, 0, 0.35, fakeWorld);
    vfxCompact.update(0.016, fakeWorld);
    vfxCompact.drawCubesInto(cubesStub);
    vfxCompact.drawSoftInto(softStub);
    vfxCompact.syncMeshes();
  };
  for (let f = 0; f < 240; f++) stepFrame();

  // Pass 1: Clean steady-state timing benchmark (3 trials × 1000 frames, median, no globalThis monkey-patching!)
  const N = 1000;
  const trials = [];
  for (let tr = 0; tr < 3; tr++) {
    const t0 = performance.now();
    for (let f = 0; f < N; f++) stepFrame();
    trials.push((performance.now() - t0) / N);
  }
  trials.sort((a, b) => a - b);
  const msPerFrame = trials[1];
  assert.ok(msPerFrame < 0.2, `Compact VFX CPU ${msPerFrame.toFixed(4)} ms/frame exceeded 0.2 ms budget! (trials=${trials.map(v => v.toFixed(4)).join('/')})`);

  // Pass 2: Separate zero-allocation verification (verifies zero TypedArray/pool allocations after warmup)
  const poolRefsBefore = [vfxCompact.spx, vfxCompact.kpx, vfxCompact.tax, vfxCompact.rpx, vfxCompact.shpx, vfxCompact._giTmp, vfxCompact._giOpts];
  const origFloat32 = globalThis.Float32Array;
  let typedArrayAllocs = 0;
  globalThis.Float32Array = function (...args) { typedArrayAllocs++; return new origFloat32(...args); };
  try {
    for (let f = 0; f < 200; f++) stepFrame();
  } finally {
    globalThis.Float32Array = origFloat32;
  }
  const poolRefsAfter = [vfxCompact.spx, vfxCompact.kpx, vfxCompact.tax, vfxCompact.rpx, vfxCompact.shpx, vfxCompact._giTmp, vfxCompact._giOpts];
  for (let i = 0; i < poolRefsBefore.length; i++) {
    assert.strictEqual(poolRefsBefore[i], poolRefsAfter[i], 'Pool buffers/scratch objects must never reallocate');
  }
  assert.equal(typedArrayAllocs, 0, `Expected 0 TypedArray allocations in 200 steady frames, got ${typedArrayAllocs}`);

  // Verify full tier also spawns shafts within its higher cap
  vfxFull.emitAtmosphere(0.016, camPos, room, 0, 0.4, fakeWorld);
  assert.ok(vfxFull.stats().shafts <= fb.shafts && vfxFull.stats().shafts > cb.shafts, 'Full tier uses higher shaft budget than compact');

  return `compact median=${msPerFrame.toFixed(4)} ms/frame (<0.2 ms), 0 TypedArray allocs/200 frames, shafts=${stStress.shafts}/${cb.shafts} (full=${vfxFull.stats().shafts}/${fb.shafts})`;
});

console.log(`\nALL ${results.length} WAVE-4 GFX & STREAMING CHECKS PASSED!`);
