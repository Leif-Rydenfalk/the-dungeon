// Comprehensive verification suite for Wave-4 Specialist #3:
//  #5 Predictive Movement Feel (public/physics.js) & Tactile Spring Weapon Feel (public/arms.js)
//  #6 Zero-Jitter Netcode Engine (public/netcode.js)
import assert from 'node:assert/strict';
import {
  World, newBody, step, setSlides,
  G, JUMP, SPEED, TALL, CRAWL,
  COYOTE_TIME, JUMP_BUFFER_TIME, MANTLE_MIN, MANTLE_MAX,
} from '../public/physics.js';
import {
  WeaponSpring, createWeaponFeel, applyWeaponFeel, animateReload,
} from '../public/arms.js';
import {
  EntityInterpolator, ClientPredictor, ResilientSocket,
  DEFAULT_BACKOFF_MS, lerpAngle, wrapAngle, cubicHermite,
} from '../public/netcode.js';

let passed = 0, failed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`PASS  ${name}`);
  } catch (err) {
    failed++;
    console.error(`FAIL  ${name}\n  ${err && err.stack ? err.stack : err}`);
  }
}

const room = (cell, w = {}) => new World({ cell, w });
const ground = (x, y, z) => +(y < 0);
const tick = (b, w, input = {}, dt = 1 / 60) => step(b, { mx: 0, mz: 0, yaw: 0, ...input }, dt, w);

// Deterministic PRNG (Mulberry32) so jitter/loss benchmarks are 100% reproducible
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

setSlides([]);

// ============================================================================
// 1. Regression Guard: Exact explore.mjs Movement & Pit-Transfer Invariants
// ============================================================================
test('explore.mjs invariants: terminal landing, pit-transfer (v[1] < -6), crawl, auto-jump, ledge grab, air-kick, double-jump', () => {
  // Terminal speed landing without damage
  const b = newBody([0, 0.05, 0]);
  b.v[1] = -28;
  tick(b, room(ground));
  assert.ok(b.ground && !b.die && b.land > 0, 'terminal speed landing');

  // Pit transfer invariant strictly preserved at b.v[1] < -6
  const pools = room((x, y, z) => +(x > 24 && y < 0), {
    voids: [{ b: [-2, 2, -2, 2], y: 0 }],
    water: [{ k: 0, b: [18, 22, -2, 2], y: 0.4 }, { k: 0, b: [28, 32, -2, 2], y: 0.4, pitExit: true }],
  });
  const slowPit = newBody([0, -1, 0]);
  slowPit.v[1] = -5.5; // above -6 threshold (after 1/60s G=6.2 -> -5.603 > -6): must NOT transfer yet
  tick(slowPit, pools);
  assert.ok(!slowPit.transferred, 'must not pit-transfer when b.v[1] >= -6');

  const pit = newBody([0, -1, 0]);
  pit.v[1] = -12;
  tick(pit, pools);
  assert.ok(!pit.die && pit.transferred && pit.p[0] === 30, 'shaft exits into safe pool at b.v[1] < -6');

  // Crawl under low passage and stand after exiting
  const low = room((x, y, z) => +(y < 0 || (z === 1 && y >= 1)));
  const c = newBody([0, 0, 0.29]);
  c.ground = true; c.v[2] = 3;
  tick(c, low, { mz: 1, duck: true });
  assert.ok(c.h < 0.5, 'enter low passage');
  c.p[2] = 0.75;
  tick(c, low);
  assert.ok(c.duck && c.h < 0.5 && !low.hit(c.p, c.h), 'crawl under one voxel');
  c.p[2] = 1.4;
  tick(c, low);
  assert.ok(!c.duck && c.h === TALL, 'stand after exiting');

  // Auto-jump a running 1.5m obstacle
  const ledge15 = room((x, y, z) => +(y < 0 || (z >= 1 && y < 3)));
  const a = newBody([0, 0, 0.25]);
  a.ground = true; a.v[2] = 4;
  tick(a, ledge15, { mz: 1, run: true });
  assert.ok(a.hop && a.v[1] > 0, 'auto jump running obstacle');

  // Grab ledge at hand height
  const m = newBody([0, 0.4, 0.25]);
  m.v = [0, -1, 3];
  tick(m, ledge15, { mz: 1 });
  assert.ok(m.wall && m.v[1] > 0, 'grab ledge at hand height');

  // Air kick once, no free kick loop
  const air = room(ground);
  const j = newBody([0, 0, 0]); j.ground = true;
  tick(j, air, { jump: true });
  assert.equal(j.coyote, 0, 'ground jump clears coyote immediately');
  tick(j, air, { jump: true });
  assert.ok(j.kicked && j.v[2] > 7, 'air kick once');
  tick(j, air, { jump: true });
  assert.ok(!j.kicked, 'no free kick loop');

  // Pickup grants double jump before kicks
  const u = newBody([0, 0, 0]); u.ground = true;
  tick(u, air, { jump: true, abil: 1 });
  tick(u, air, { jump: true, abil: 1 });
  assert.ok(u.twice && u.kicks === 2, 'double jump before kicks');
});

// ============================================================================
// 2. Coyote Time (110 ms): fires at 90 ms off-ledge, rejects at 150 ms
// ============================================================================
test('coyote time: fires crisp jump at 90 ms off-ledge and rejects at 150 ms', () => {
  // Cliff: floor exists for z < 1 (z < 0.5m), open drop for z >= 0.5m
  const cliff = room((x, y, z) => +(y < 0 && z < 1));

  // Case A: Walk off ledge, fall 90 ms (9 x 10ms), press Space -> crisp coyote jump!
  const b90 = newBody([0, 0, 0.20]);
  b90.ground = true;
  // Step onto ground once to prime coyote
  tick(b90, cliff, { mz: 0 }, 0.01);
  assert.ok(b90.ground && b90.coyote === COYOTE_TIME);
  // Step past ledge edge (z = 0.80 -> no floor beneath feet)
  b90.p[2] = 0.80;
  b90.ground = false;
  for (let i = 0; i < 8; i++) tick(b90, cliff, {}, 0.01); // 80 ms elapsed airborne
  // Press jump at 90 ms elapsed (9th 10ms tick)
  tick(b90, cliff, { jump: true }, 0.01);
  assert.ok(b90.hop, 'coyote jump fired at 90 ms');
  assert.ok(b90.coyoteJump, 'flagged as coyoteJump');
  assert.ok(!b90.kicked, 'did not consume air-kick');
  assert.ok(b90.v[1] > JUMP - 0.15, `expected full jump velocity, got ${b90.v[1]}`);
  assert.equal(b90.coyote, 0, 'coyote consumed');

  // Case B: Walk off ledge, fall 150 ms (15 x 10ms), press Space -> coyote rejected!
  const b150 = newBody([0, 0, 0.20]);
  b150.ground = true;
  tick(b150, cliff, {}, 0.01);
  b150.p[2] = 0.80;
  b150.ground = false;
  b150.kicks = 0; // isolate coyote window without air-kick fallback
  for (let i = 0; i < 14; i++) tick(b150, cliff, {}, 0.01); // 140 ms airborne
  tick(b150, cliff, { jump: true }, 0.01); // 150 ms airborne
  assert.ok(!b150.hop, 'coyote jump must NOT fire at 150 ms');
  assert.ok(!b150.coyoteJump, 'coyoteJump must be false at 150 ms');
  assert.ok(b150.v[1] < 0, 'body remains falling');

  // Case C: Never grounded body cannot exploit coyote time
  const never = newBody([0, 5, 0]);
  never.kicks = 0;
  tick(never, room(ground), { jump: true }, 0.01);
  assert.ok(!never.hop && !never.coyoteJump, 'airborne spawn has no coyote grace');
});

// ============================================================================
// 3. Jump Input Buffering (120 ms): fires at 100 ms pre-landing, expires at 150 ms
// ============================================================================
test('jump buffer: fires on exact landing tick when pressed 100 ms early, expires after 150 ms', () => {
  const flat = room(ground);

  // Case A: Press Space 100 ms before landing (falling at vy = -4.0 m/s from y = 0.43 m)
  // Exact landing time: solve 4.0*t + 0.5*6.2*t^2 = 0.43 -> t ≈ 0.100 s (10 ticks of 10 ms)
  const b100 = newBody([0, 0.43, 0]);
  b100.ground = false;
  b100.v[1] = -4.0;
  b100.kicks = 1; // verify near-floor jump buffer does NOT accidentally fire an air-kick!
  tick(b100, flat, { jump: true }, 0.01); // t = 10ms, jump buffered
  assert.ok(!b100.kicked, 'pre-landing jump buffers instead of accidental air-kick');
  assert.ok(b100.jumpBuf > 0.10, `jumpBuf armed (${b100.jumpBuf})`);

  let landedAndJumpedTick = -1;
  for (let i = 1; i <= 12; i++) {
    tick(b100, flat, {}, 0.01);
    if (b100.hop && b100.bufferedJump) {
      landedAndJumpedTick = i;
      break;
    }
  }
  assert.ok(landedAndJumpedTick >= 8 && landedAndJumpedTick <= 11,
    `expected buffered jump on exact landing tick ~9-10, got tick ${landedAndJumpedTick}`);
  assert.equal(b100.v[1], JUMP, 'buffered jump launches with full JUMP velocity');
  assert.equal(b100.ground, false, 'body leaves ground on buffered jump');
  assert.equal(b100.jumpBuf, 0, 'jump buffer consumed');

  // Case B: Press Space 150 ms before landing -> buffer expires at 120 ms, lands cleanly without jumping
  // Distance for 150 ms at vy = -4.0: 4.0*0.15 + 0.5*6.2*0.15^2 = 0.66975 m -> use 0.68 m
  const b150 = newBody([0, 0.68, 0]);
  b150.ground = false;
  b150.v[1] = -4.0;
  b150.kicks = 0;
  tick(b150, flat, { jump: true }, 0.01); // t = 10ms, buffer = 0.12s
  let fired = false;
  for (let i = 1; i <= 20; i++) {
    tick(b150, flat, {}, 0.01);
    if (b150.hop) fired = true;
    if (b150.ground) break;
  }
  assert.ok(!fired, 'jump buffer must expire before 150 ms landing');
  assert.ok(b150.ground && b150.v[1] === 0, 'body lands normally without jumping');
});

// ============================================================================
// 4. Waist-High Ledge Mantle / Vault Assist (0.45 m .. 1.35 m) & Headroom Gate
// ============================================================================
test('ledge mantle: cleanly vaults 1.0 m ledge (open & 3.0 m ceiling) and rejects blocked ceiling', () => {
  // 1.0 m solid ledge for z >= 0.5 m (y = 0, 1 in half-meter cells -> 0..1.0 m)
  const openLedge = room((x, y, z) => +(y < 0 || (z >= 1 && y < 2)));
  const b = newBody([0, 0.05, 0.25]);
  b.ground = false;
  b.v = [0, -1.0, 3.0];

  let mantleCount = 0;
  let maxY = 0;
  for (let i = 0; i < 45; i++) {
    tick(b, openLedge, { mz: 1 }, 1 / 60);
    if (b.mantled) mantleCount++;
    if (b.p[1] > maxY) maxY = b.p[1];
  }
  assert.equal(mantleCount, 1, `mantled event emits once cleanly, got ${mantleCount}`);
  assert.ok(b.p[1] >= 0.99 && b.p[1] <= 1.05, `landed cleanly on 1.0m ledge, y=${b.p[1].toFixed(3)}`);
  assert.ok(b.p[2] > 0.65, `vaulted forward onto ledge, z=${b.p[2].toFixed(3)}`);
  assert.ok(b.ground, 'grounded on top of ledge after vault');
  assert.ok(maxY < 1.30, `no trampoline overshoot above 1.0m ledge (maxY=${maxY.toFixed(3)})`);

  // Same 1.0 m ledge under a standard 3.0 m ceiling (2.0 m headroom >= TALL 1.7 m -> MUST allow)
  const ceil3mLedge = room((x, y, z) => +(y < 0 || y >= 6 || (z >= 1 && y < 2)));
  const b3 = newBody([0, 0.05, 0.25]);
  b3.ground = false;
  b3.v = [0, -0.5, 3.0];
  let mantled3 = false;
  for (let i = 0; i < 45; i++) {
    tick(b3, ceil3mLedge, { mz: 1 }, 1 / 60);
    if (b3.mantled) mantled3 = true;
  }
  assert.ok(mantled3 && b3.ground && b3.p[1] >= 0.99 && b3.p[2] > 0.65,
    `3.0m room ceiling allows 1.0m ledge mantle (y=${b3.p[1].toFixed(2)}, z=${b3.p[2].toFixed(2)})`);

  // Same 1.0 m ledge with BLOCKED low ceiling at 2.5 m (1.5 m clearance < TALL 1.7 m -> MUST reject)
  const blockedLedge = room((x, y, z) => +(y < 0 || (z >= 1 && (y < 2 || y >= 5))));
  const bBlocked = newBody([0, 0.05, 0.25]);
  bBlocked.ground = false;
  bBlocked.v = [0, -0.5, 3.0];
  let everMantled = false, everWall = false;
  for (let i = 0; i < 30; i++) {
    tick(bBlocked, blockedLedge, { mz: 1 }, 1 / 60);
    if (bBlocked.mantled) everMantled = true;
    if (bBlocked.wall) everWall = true;
  }
  assert.ok(!everMantled && !everWall, 'must reject mantle when ceiling blocks headroom');
  assert.ok(bBlocked.p[1] < 0.2 && bBlocked.p[2] < 0.30, 'body stays in front of blocked ledge');

  // Grounded player pressing forward + jump into 1.0 m ledge vaults smoothly too
  const bJump = newBody([0, 0, 0.22]);
  bJump.ground = true;
  let jumpMantled = false;
  for (let i = 0; i < 45; i++) {
    tick(bJump, openLedge, { mz: 1, jump: i === 0 }, 1 / 60);
    if (bJump.mantled) jumpMantled = true;
  }
  assert.ok(jumpMantled && bJump.ground && bJump.p[1] >= 0.99 && bJump.p[2] > 0.65,
    `forward+jump into 1.0 m ledge vaults cleanly (y=${bJump.p[1].toFixed(2)}, z=${bJump.p[2].toFixed(2)})`);
});

// ============================================================================
// 4b. Slide Physics & Explore.mjs Export Surface Verification
// ============================================================================
test('slide physics & explore.mjs contract: slide capture, ride, open-pipe jump & exact exports preserved', () => {
  // Build a straight open wet slide descending along +Z
  const nPts = 40;
  const C = [], T = [], B = [], N = [], open = [];
  const slope = -0.35;
  const ty = slope / Math.hypot(1, slope), tz = 1 / Math.hypot(1, slope);
  const ny = tz, nz = -ty;
  for (let i = 0; i < nPts; i++) {
    const s = i * 0.5;
    C.push([0, 10 + ty * s, s * tz]);
    T.push([0, ty, tz]);
    B.push([1, 0, 0]);
    N.push([0, ny, nz]);
    open.push(true);
  }
  const slide = {
    id: 'test-main', kind: 'wet', n: nPts, len: (nPts - 1) * 0.5,
    C, T, B, N, open, obs: [],
    bb: [[-3, 3], [-5, 15], [-2, 30]],
  };
  setSlides([slide]);
  const emptyW = room(() => 0);
  const r = newBody([0, 10 - 0.95, 0.2]);
  r.v = [0, -0.5, 3.0];
  let rode = 0;
  for (let i = 0; i < 60; i++) {
    tick(r, emptyW, { mz: 1 }, 1 / 60);
    if (r.sl) rode++;
  }
  assert.ok(rode > 20 && r.sl !== null, `captured and rode slide cleanly (${rode} ticks)`);
  assert.equal(r.coyote, 0);
  assert.equal(r.stepSmooth, 0);
  // Jump off open slide
  tick(r, emptyW, { mx: 1, jump: true }, 1 / 60);
  assert.ok(r.hop && r.sl === null && r.v[1] > 1.5, 'open-slide jump launches off pipe');
  setSlides([]);
});

// ============================================================================
// 5. Smooth Stair / Curb Step-Up Camera Interpolation (b.stepSmooth)
// ============================================================================
test('smooth step-up: records continuous b.stepSmooth on 0.5 m stair and decays exponentially to 0', () => {
  // Single 0.5 m stair at z >= 0.5 m
  const stair = room((x, y, z) => +(y < 0 || (z >= 1 && y < 1)));
  const b = newBody([0, 0, 0.24]);
  b.ground = true;
  b.v = [0, 0, 3.2];

  let stepped = false;
  let peakOffset = 0;
  for (let i = 0; i < 10; i++) {
    const prevVisualY = b.p[1] + b.stepSmooth;
    tick(b, stair, { mz: 1 }, 1 / 60);
    if (b.p[1] >= 0.45 && !stepped) {
      stepped = true;
      peakOffset = b.stepSmooth;
      const newVisualY = b.p[1] + b.stepSmooth;
      assert.ok(peakOffset < -0.35 && peakOffset >= -0.65, `stepSmooth recorded negative delta (${peakOffset.toFixed(3)})`);
      assert.ok(Math.abs(newVisualY - prevVisualY) < 0.12,
        `visual camera height continuous across step (prev=${prevVisualY.toFixed(3)}, new=${newVisualY.toFixed(3)})`);
    }
  }
  assert.ok(stepped, 'stepped onto 0.5 m stair');

  // Let stepSmooth decay over 0.5 s -> monotonically converges to 0
  let prevAbs = Math.abs(b.stepSmooth);
  for (let i = 0; i < 30; i++) {
    tick(b, stair, {}, 1 / 60);
    const curAbs = Math.abs(b.stepSmooth);
    assert.ok(curAbs <= prevAbs + 1e-9, 'stepSmooth decays monotonically');
    prevAbs = curAbs;
  }
  assert.ok(Math.abs(b.stepSmooth) < 0.01, `stepSmooth decayed near 0 (${b.stepSmooth})`);
});

// ============================================================================
// 6. Tactile Spring-Damped Weapon Feel (public/arms.js)
// ============================================================================
test('WeaponSpring: zero alloc, exact critical damping (zero overshoot) & stability across dt 0.001..0.25s', () => {
  const spring = createWeaponFeel();

  // Zero-allocation reference check
  const ref0 = spring.update(1 / 60, { yaw: 0, pitch: 0, speed: 3.4, ground: true });
  const ref1 = spring.update(1 / 60, { yaw: 0.05, pitch: -0.02, speed: 3.4, ground: true });
  assert.strictEqual(ref0, ref1, 'WeaponSpring.update mutates pre-allocated output object (zero alloc)');
  assert.strictEqual(ref0, spring.out);

  // Extreme dt stability torture test across 0.001s .. 0.25s + NaN/Infinity input resilience
  const dts = [0.001, 0.004, 1 / 120, 1 / 60, 0.033, 0.05, 0.1, 0.25];
  for (const dt of dts) {
    spring.reset();
    spring.impulseLand(14);
    spring.impulseRecoil(1, 1.5);
    spring.impulseVault(1.2);
    for (let i = 0; i < 80; i++) {
      const o = spring.update(dt, {
        turnYaw: i < 10 ? 6.0 : 0,
        turnPitch: i < 10 ? -4.0 : 0,
        speed: i < 20 ? 6.2 : 0,
        strafe: i < 10 ? 1 : 0,
        vy: i < 10 ? -5 : 0,
        ground: i >= 10,
        sprint: i < 15 ? 1 : 0,
      });
      for (const k of ['px', 'py', 'pz', 'rx', 'ry', 'rz']) {
        assert.ok(Number.isFinite(o[k]), `finite ${k} at dt=${dt}`);
        assert.ok(Math.abs(o[k]) < 2.0, `bounded ${k}=${o[k]} at dt=${dt}`);
      }
    }
  }

  // Zero-overshoot proof on landing dip impulse: landY goes strictly <= 0 and returns monotonically to 0 without overshooting > 0
  spring.reset();
  spring.impulseLand(10);
  let minY = 0;
  for (let i = 0; i < 180; i++) {
    spring.update(1 / 120, { speed: 0, ground: true });
    const ly = spring._s[18]; // landY axis directly (independent of idle breathing)
    assert.ok(ly <= 1e-12, `landing spring must never overshoot positive (got ${ly})`);
    if (ly < minY) minY = ly;
  }
  assert.ok(minY < -0.015, `tactile landing dip occurred (minY=${minY.toFixed(4)}m)`);
  assert.ok(Math.abs(spring._s[18]) < 1e-4, `landing spring converged cleanly to 0 (${spring._s[18]})`);

  // Zero-overshoot proof on recoil kick (recZ stays <= 0 and returns to 0)
  spring.reset();
  spring.impulseRecoil(1, 1.0);
  let minZ = 0;
  for (let i = 0; i < 180; i++) {
    spring.update(1 / 120, { speed: 0, ground: true });
    const rz = spring._s[22];
    assert.ok(rz <= 1e-12, `recoil Z spring must not overshoot forward (got ${rz})`);
    if (rz < minZ) minZ = rz;
  }
  assert.ok(minZ < -0.025, `rifle recoil Z kick felt (minZ=${minZ.toFixed(4)}m)`);
  assert.ok(Math.abs(spring._s[22]) < 1e-4, 'recoil Z recovered to rest');

  // Zero-overshoot proof on vault hand-dip (vltY stays <= 0 and returns to 0)
  spring.reset();
  spring.impulseVault(1.0);
  let minVltY = 0;
  for (let i = 0; i < 240; i++) {
    spring.update(1 / 120, { speed: 0, ground: true });
    const vy = spring._s[28];
    assert.ok(vy <= 1e-12, `vault dip must not overshoot positive (got ${vy})`);
    if (vy < minVltY) minVltY = vy;
  }
  assert.ok(minVltY < -0.06, `tactile vault hand-dip occurred (minVltY=${minVltY.toFixed(4)}m)`);
  assert.ok(Math.abs(spring._s[28]) < 1e-4, 'vault dip recovered to rest');

  // applyWeaponFeel applies cleanly onto mock Three.js Group (and preserves animateReload)
  const g = { position: { x: -0.12, y: -0.15, z: 0.34 }, rotation: { x: 0, y: 0, z: 0 }, userData: { j: {} } };
  spring.reset();
  spring.impulseRecoil(0, 1);
  spring.update(0.03, { turnYaw: 2.0, speed: 3.4, ground: true });
  applyWeaponFeel(g, spring, 0, false);
  assert.ok(g.position.z < 0.34 && g.rotation.x < 0, 'applyWeaponFeel shifts pose in camera-local convention');
  animateReload(g, 0, 0.55);
  assert.ok(Number.isFinite(g.position.x) && Number.isFinite(g.rotation.z), 'animateReload intact');
});

// ============================================================================
// 7. EntityInterpolator: < 2 cm error under ±35 ms jitter + packet loss + teleport snap
// ============================================================================
test('EntityInterpolator: < 2 cm error under ±35 ms jitter + 10% packet loss, yaw slerp, capped dead-reckon & > 6 m teleport snap', () => {
  const rng = mulberry32(42029);
  const interp = new EntityInterpolator({ baseDelayMs: 100, minDelayMs: 50, maxDelayMs: 220 });

  // Ground-truth curved trajectory: player running + weaving smoothly at ~4.5 m/s
  const truth = tMs => {
    const t = tMs * 0.001;
    const x = 4.2 * t + 0.65 * Math.sin(1.4 * t);
    const y = 0.25 * Math.sin(1.1 * t);
    const z = 1.8 * Math.cos(0.9 * t);
    const vx = 4.2 + 0.65 * 1.4 * Math.cos(1.4 * t);
    const vz = -1.8 * 0.9 * Math.sin(0.9 * t);
    const yaw = Math.atan2(vx, vz);
    return { p: [x, y, z], yaw, pitch: 0.1 * Math.sin(t) };
  };

  // Generate 20 Hz server snapshots (every 50 ms) over 8 seconds with ±35 ms network jitter & 10% packet loss
  const baseLatency = 45;
  const packets = [];
  for (let t = 0; t <= 8000; t += 50) {
    // 10% packet loss (keep first 6 packets for initial clock lock)
    if (t >= 300 && rng() < 0.10) continue;
    const jitter = (rng() * 2 - 1) * 35; // ±35 ms uniform jitter
    const recvAt = t + baseLatency + jitter;
    const tr = truth(t);
    packets.push({ serverT: t, recvAt, ...tr });
  }
  // Sort by actual arrival time (simulating real network reordering under ±35 ms jitter!)
  packets.sort((a, b) => a.recvAt - b.recvAt);

  // Step local render clock at 60 Hz, delivering arrived packets and measuring error vs truth at renderTime
  let pktIdx = 0;
  const out = { p: [0, 0, 0], v: [0, 0, 0], yaw: 0, pitch: 0, speed: 0, meta: null, teleported: false, extrapolating: false, holding: false };
  const errors = [];
  for (let localNow = 0; localNow <= 7800; localNow += 1000 / 60) {
    while (pktIdx < packets.length && packets[pktIdx].recvAt <= localNow) {
      const pk = packets[pktIdx++];
      interp.push('p1', { t: pk.serverT, p: pk.p, yaw: pk.yaw, pitch: pk.pitch }, pk.recvAt);
    }
    if (localNow < 500) continue; // skip initial 0.5s buffer warmup
    const renderServerT = interp.estimateServerTime(localNow) - interp.renderDelayMs;
    const s = interp.sample('p1', localNow, out);
    assert.ok(s !== null);
    const gt = truth(renderServerT);
    const err = Math.hypot(s.p[0] - gt.p[0], s.p[1] - gt.p[1], s.p[2] - gt.p[2]);
    errors.push(err);
  }
  errors.sort((a, b) => a - b);
  const rms = Math.sqrt(errors.reduce((a, e) => a + e * e, 0) / errors.length);
  const p95 = errors[Math.floor(errors.length * 0.95)];
  const maxErr = errors[errors.length - 1];
  const m = interp.getMetrics();
  console.log(`      [interp ±35ms + 10% loss] RMS=${(rms * 100).toFixed(2)} cm, p95=${(p95 * 100).toFixed(2)} cm, max=${(maxErr * 100).toFixed(2)} cm, adaptiveDelay=${m.renderDelayMs.toFixed(1)} ms`);
  assert.ok(rms < 0.02, `RMS error must be < 2 cm, got ${(rms * 100).toFixed(2)} cm`);
  assert.ok(p95 < 0.02, `p95 error must be < 2 cm, got ${(p95 * 100).toFixed(2)} cm`);
  assert.ok(m.renderDelayMs >= 50 && m.renderDelayMs <= 220, `adaptive buffer clamped [50,220], got ${m.renderDelayMs}`);

  // Shortest-arc yaw slerp across ±PI boundary
  const ang = lerpAngle(3.10, -3.10, 0.5);
  assert.ok(Math.abs(Math.abs(wrapAngle(ang)) - Math.PI) < 1e-6, `shortest-arc slerp crossed PI, got ${ang}`);

  // Teleport snap (> 6 m) with zero pre-teleport pull and zero post-teleport rubber-band
  const tpInterp = new EntityInterpolator();
  tpInterp.push('tp', { t: 1000, p: [0, 0, 0], yaw: 0 }, 1020);
  tpInterp.push('tp', { t: 1050, p: [0.5, 0, 0], yaw: 0 }, 1070);
  tpInterp.push('tp', { t: 1100, p: [30.0, 2.0, -15.0], yaw: 1.5 }, 1120); // > 6 m portal!
  tpInterp.push('tp', { t: 1150, p: [30.5, 2.0, -15.0], yaw: 1.5 }, 1170);

  const pre = tpInterp.sampleAt('tp', 1025);
  assert.ok(Math.abs(pre.p[0] - 0.25) < 0.01 && !pre.teleported, `no pre-teleport pull (x=${pre.p[0]})`);
  const mid = tpInterp.sampleAt('tp', 1075);
  assert.ok(mid.teleported && mid.p[0] === 30.0 && mid.p[1] === 2.0 && mid.p[2] === -15.0, 'instant snap on > 6m portal');
  const post = tpInterp.sampleAt('tp', 1125);
  assert.ok(Math.abs(post.p[0] - 30.25) < 0.01 && !post.teleported, `no post-teleport rubber-band (x=${post.p[0]})`);

  // Velocity-capped dead-reckoning: smoothly holds after 180 ms cap (both explicit v and speed-capped v)
  const exInterp = new EntityInterpolator({ maxExtrapolationMs: 180, maxExtrapSpeed: 22 });
  exInterp.push('ex', { t: 1000, p: [0, 0, 0], v: [10, 0, 0], yaw: 0 }, 1010);
  const ex50 = exInterp.sampleAt('ex', 1050);
  assert.ok(ex50.extrapolating && !ex50.holding && Math.abs(ex50.p[0] - 0.5) < 0.02, 'dead-reckoning tracks velocity at 50ms');
  const ex250 = exInterp.sampleAt('ex', 1250);
  const ex500 = exInterp.sampleAt('ex', 1500);
  assert.ok(ex250.extrapolating && ex250.holding && ex250.speed === 0, 'smoothly holds after 180 ms');
  assert.equal(ex250.p[0], ex500.p[0], 'held position does not drift past 180 ms cap');

  // Speed cap enforcement during dead-reckoning (50 m/s input capped to 22 m/s)
  exInterp.push('fast', { t: 1000, p: [0, 0, 0], v: [50, 0, 0], yaw: 0 }, 1010);
  const fast50 = exInterp.sampleAt('fast', 1050);
  assert.ok(fast50.p[0] <= 22 * 0.05 + 1e-6, `dead-reckoning speed capped at 22 m/s (dx=${fast50.p[0]})`);

  // Derived velocity dead-reckoning (2 snapshots without explicit v)
  exInterp.push('der', { t: 1000, p: [0, 0, 0], yaw: 0 }, 1010);
  exInterp.push('der', { t: 1050, p: [0.3, 0, 0], yaw: 0 }, 1060);
  const der100 = exInterp.sampleAt('der', 1100);
  assert.ok(der100.extrapolating && Math.abs(der100.p[0] - 0.6) < 0.02, `derived-v dead-reckoning works (x=${der100.p[0]})`);

  // Adaptive delay drops low on clean LAN (<= 2 ms jitter)
  const lanInterp = new EntityInterpolator({ baseDelayMs: 100, minDelayMs: 50, maxDelayMs: 220 });
  for (let t = 0; t <= 5000; t += 50) lanInterp.push('lan', { t, p: [t * 0.003, 0, 0], yaw: 0 }, t + 10);
  assert.ok(lanInterp.renderDelayMs < 85 && lanInterp.renderDelayMs >= 50,
    `adaptive buffer shrinks cleanly on low-jitter LAN (${lanInterp.renderDelayMs.toFixed(1)} ms)`);
});

// ============================================================================
// 8. ClientPredictor: bounded ring <= 64, replay, micro smoothing & snap + RTT metrics
// ============================================================================
test('ClientPredictor: ring <= 64, replay reconciliation, < 0.15m smooth blend (120ms), > 2.5m snap & RTT metrics', () => {
  const pred = new ClientPredictor({ capacity: 64, microThreshold: 0.15, snapThreshold: 2.5, microBlendMs: 120 });

  // Bounded ring <= 64 even after 120 inputs
  const pos = [0, 0, 0];
  const replay = (st, inp, dt) => { st.p[0] += (inp?.vx || 0) * dt; };
  for (let i = 1; i <= 120; i++) {
    const inp = { vx: 4.0 };
    pos[0] += inp.vx * (1 / 60);
    pred.record({ seq: i, timeMs: i * 16, dt: 1 / 60, input: inp, p: pos, v: [4.0, 0, 0] });
  }
  assert.equal(pred.getMetrics().pendingInputs, 64, 'ring strictly bounded to 64');

  // Micro error (< 0.15 m): authoritative pos differs by +0.08 m at seq 115 -> replays 5 inputs, blends over 120 ms
  const seq115TrueX = 115 * (4.0 / 60) + 0.08;
  const rMicro = pred.reconcile(
    { seq: 115, p: [seq115TrueX, 0, 0], v: [4.0, 0, 0], receivedAtMs: 115 * 16 + 48 },
    pos,
    replay
  );
  assert.equal(rMicro.mode, 'micro');
  assert.equal(rMicro.replayed, 5);
  assert.ok(Math.abs(rMicro.error - 0.08) < 1e-6);

  // Immediately after micro correction, visual position matches old pos (zero single-frame pop!)
  const vis0 = pred.applyVisual(rMicro.correctedPos);
  assert.ok(Math.abs(vis0[0] - pos[0]) < 1e-6, 'zero single-frame pop on micro reconciliation');

  // Step visual smoothing for 120 ms -> >= 94% converged to authoritative position
  for (let i = 0; i < 12; i++) pred.stepVisual(0.01);
  const vis120 = pred.applyVisual(rMicro.correctedPos);
  const remErr = Math.abs(vis120[0] - rMicro.correctedPos[0]);
  assert.ok(remErr < 0.08 * 0.06, `micro error blended >= 94% in 120 ms (remaining=${remErr.toFixed(5)}m)`);

  // Large error (> 2.5 m) snaps cleanly with zero visual offset
  const rSnap = pred.reconcile(
    { seq: 118, p: [50.0, 3.0, -10.0], receivedAtMs: 118 * 16 + 62 },
    rMicro.correctedPos
  );
  assert.equal(rSnap.mode, 'snap');
  assert.equal(pred.getMetrics().visualOffsetMeters, 0, 'snap clears visual offset immediately');

  // Live RTT + jitter + correction counters reported
  const pm = pred.getMetrics();
  assert.ok(pm.rttMs > 40 && pm.rttMs < 65, `live RTT tracked (${pm.rttMs.toFixed(1)}ms)`);
  assert.ok(pm.rttJitterMs > 0, `live RTT jitter tracked (${pm.rttJitterMs.toFixed(2)}ms)`);
  assert.equal(pm.microCorrections, 1);
  assert.equal(pm.snaps, 1);
});

// ============================================================================
// 9. ResilientSocket: backoff ladder, state callbacks, auto-reconnect, online/visibility & reliable queue flush
// ============================================================================
test('ResilientSocket: jittered exponential backoff (0.4..8s), auto-reconnect, online/visibility triggers & reliable flush', () => {
  const sockets = [];
  class MockWebSocket {
    constructor(url) {
      this.url = url;
      this.readyState = 0; // CONNECTING
      this.sent = [];
      sockets.push(this);
    }
    open() { this.readyState = 1; this.onopen?.({}); }
    drop() { this.readyState = 3; this.onclose?.({ code: 1006 }); }
    close() { this.readyState = 3; }
    send(data) {
      if (this.readyState !== 1) throw new Error('not open');
      this.sent.push(data);
    }
  }

  // Deterministic virtual timer + browser event harness
  let now = 1000;
  let nextTimerId = 1;
  const timers = new Map();
  const scheduledDelays = [];
  const setTimer = (fn, ms) => {
    const id = nextTimerId++;
    timers.set(id, { fn, at: now + ms, ms });
    scheduledDelays.push(ms);
    return id;
  };
  const clearTimer = id => timers.delete(id);
  const flushNextTimer = () => {
    let bestId = null, bestAt = Infinity;
    for (const [id, t] of timers) if (t.at < bestAt) { bestAt = t.at; bestId = id; }
    if (bestId === null) return false;
    const t = timers.get(bestId);
    timers.delete(bestId);
    now = t.at;
    t.fn();
    return true;
  };

  const listeners = { win: new Map(), doc: new Map() };
  const mockWin = {
    addEventListener: (k, fn) => listeners.win.set(k, fn),
    removeEventListener: k => listeners.win.delete(k),
  };
  const mockDoc = {
    visibilityState: 'hidden',
    addEventListener: (k, fn) => listeners.doc.set(k, fn),
    removeEventListener: k => listeners.doc.delete(k),
  };
  const mockNav = { onLine: true };

  const states = [];
  const rs = new ResilientSocket('wss://play.ce-net.com/ws', {
    WebSocket: MockWebSocket,
    random: () => 0.5, // zero jitter -> exact ladder values [400, 1000, 2000, 4000, 8000]
    setTimer,
    clearTimer,
    now: () => now,
    window: mockWin,
    document: mockDoc,
    navigator: mockNav,
    onstatechange: next => states.push(next),
  });

  assert.equal(rs.state, 'connecting');
  assert.equal(sockets.length, 1);
  sockets[0].open();
  assert.equal(rs.state, 'open');

  // Drop connection and queue reliable control messages while disconnected
  sockets[0].drop();
  assert.equal(rs.state, 'reconnecting');

  rs.sendReliable({ t: 'join', slot: 's1', name: 'Leif' }, { key: 'join:s1' });
  rs.sendReliable({ t: 'join', slot: 's1', name: 'Leif2' }, { key: 'join:s1' }); // coalesced by key!
  rs.sendReliable({ t: 'ping', seq: 7 });
  rs.sendReliable({ t: 'report', id: 'r1' });
  assert.equal(rs.queueLength, 3, 'reliable queue stores 3 coalesced control messages');

  // Verify full exponential backoff ladder: 400 -> 1000 -> 2000 -> 4000 -> 8000 -> 8000
  for (let i = 0; i < 6; i++) {
    assert.ok(flushNextTimer(), `timer ${i} fired`);
    sockets[sockets.length - 1].drop();
  }
  assert.deepEqual(scheduledDelays.slice(0, 6), [400, 1000, 2000, 4000, 8000, 8000],
    `exact backoff ladder: ${scheduledDelays.slice(0, 6)}`);

  // Simulate iPad tab wake-up (visibilitychange -> visible): instant reconnect without waiting 8s!
  assert.equal(timers.size, 1, '8s timer pending before wake');
  mockDoc.visibilityState = 'visible';
  listeners.doc.get('visibilitychange')();
  assert.equal(timers.size, 0, 'visibilitychange cancelled 8s backoff timer');
  const wakeSock = sockets[sockets.length - 1];
  wakeSock.open();
  assert.equal(rs.state, 'open');
  assert.equal(rs.queueLength, 0, 'all queued reliable control messages flushed on reconnect');
  assert.deepEqual(wakeSock.sent.map(s => JSON.parse(s)), [
    { t: 'join', slot: 's1', name: 'Leif2' },
    { t: 'ping', seq: 7 },
    { t: 'report', id: 'r1' },
  ], 'FIFO order & key coalescing preserved on flush');

  // Simulate Wi-Fi -> offline -> 5G online handoff
  mockNav.onLine = false;
  listeners.win.get('offline')();
  wakeSock.drop();
  assert.equal(rs.state, 'offline');
  assert.equal(timers.size, 0, 'no wasted backoff timers while offline');
  rs.sendReliable({ t: 'join', slot: 's1', name: '5G' });

  mockNav.onLine = true;
  listeners.win.get('online')();
  const handoffSock = sockets[sockets.length - 1];
  handoffSock.open();
  assert.equal(rs.state, 'open');
  assert.deepEqual(handoffSock.sent.map(s => JSON.parse(s)), [{ t: 'join', slot: 's1', name: '5G' }]);

  // Verify metrics and clean permanent close
  const sm = rs.getMetrics();
  assert.equal(sm.reconnects, 2);
  assert.equal(sm.flushedCount, 4);
  rs.close();
  assert.equal(rs.state, 'offline');
  assert.equal(listeners.win.size, 0, 'window listeners cleaned up on close');
  assert.equal(listeners.doc.size, 0, 'document listeners cleaned up on close');
  assert.ok(states.includes('connecting') && states.includes('open') && states.includes('reconnecting') && states.includes('offline'),
    `all 4 states observed: ${states.join(' -> ')}`);
});

console.log(`\nWave-4 Physics & Netcode Verification: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
