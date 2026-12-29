// Wave-4 Specialist #10 Verification Suite:
// Tests every focus, pointer-lock, Esc recovery, anti-phantom-fire, zero-stuck-keys,
// pointerlockerror unlocked-fallback, double-Esc deduplication, and DOM attachment
// invariant in `public/focus-guard.js` (zero dependencies, runs offline in Node).

import assert from 'node:assert/strict';
import {
  FocusGuard,
  bindGameMouse,
  readCrouch,
  createFocusGuard,
  attachFocusGuard,
  DEFAULT_FIRE_GUARD_MS,
  DEFAULT_ESC_DEDUP_MS,
  FOCUS_GUARD_VERSION,
} from '../public/focus-guard.js';

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`PASS [${passed}] ${name}`);
}

function makeFakeCanvas() {
  const c = {
    tabIndex: -1,
    focused: 0,
    lockCalls: 0,
    focusOpts: null,
    focus(opts) {
      c.focused += 1;
      c.focusOpts = opts || null;
    },
    requestPointerLock() {
      c.lockCalls += 1;
      return Promise.resolve();
    },
  };
  return c;
}

function makeEventTarget(extra = {}) {
  const map = new Map();
  return {
    ...extra,
    addEventListener(type, fn) {
      if (!map.has(type)) map.set(type, new Set());
      map.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      map.get(type)?.delete(fn);
    },
    dispatch(type, evt = {}) {
      const fns = map.get(type);
      if (!fns) return;
      for (const fn of [...fns]) fn(evt);
    },
    listenerCount(type) {
      return map.get(type)?.size || 0;
    },
  };
}

// 1. Default constants & initial idle state
test('initial idle state & constants', () => {
  assert.equal(DEFAULT_FIRE_GUARD_MS, 300);
  assert.equal(DEFAULT_ESC_DEDUP_MS, 85);
  assert.ok(FOCUS_GUARD_VERSION.startsWith('wave4-10-'));
  const fg = createFocusGuard();
  assert.equal(fg.mode, 'idle');
  assert.equal(fg.isPlaying(), false);
  assert.equal(fg.canFire({ now: 1000 }), false);
});

// 2. Enter game auto-focuses canvas (sets tabIndex=0) and suppresses fire for 300ms + mouseup
test('enterGame auto-focuses canvas and suppresses initial click fire until mouseup + 300ms', () => {
  let t = 1000;
  const canvas = makeFakeCanvas();
  let lockRequested = 0;
  const fg = new FocusGuard({ now: () => t });

  fg.enterGame({ canvas, requestLock: () => { lockRequested += 1; } });
  assert.equal(canvas.tabIndex, 0);
  assert.equal(canvas.focused, 1);
  assert.deepEqual(canvas.focusOpts, { preventScroll: true });
  assert.equal(lockRequested, 1);

  // Pointer lock granted at t=1020
  t = 1020;
  assert.equal(fg.onPointerLockChange({ locked: true }), 'locked');
  assert.equal(fg.mode, 'playing-locked');

  // Cannot fire while awaitingMouseUp even after 500ms!
  t = 1600;
  assert.equal(fg.canFire(), false);

  // Release mouseup at t=1050 — still within 300ms guard (until 1320)
  t = 1050;
  fg.onMouseUp({ button: 0 });
  assert.equal(fg.canFire(), false);

  // Click at t=1200 (still inside 300ms fire guard): strictly absorbed!
  t = 1200;
  const earlyClick = fg.onCanvasMouseDown({ button: 0, canvas, activeElement: canvas, hasFocus: true });
  assert.equal(earlyClick.consumed, true);
  assert.equal(earlyClick.allowFire, false);
  assert.equal(earlyClick.action, 'fire-suppressed');
  fg.onMouseUp({ button: 0 });

  // After 300ms window (t=1325) and mouseup released -> real click fires cleanly!
  t = 1325;
  assert.equal(fg.canFire(), true);
  const realShot = fg.onCanvasMouseDown({ button: 0, canvas, activeElement: canvas, hasFocus: true });
  assert.equal(realShot.consumed, false);
  assert.equal(realShot.allowFire, true);
  assert.equal(realShot.action, 'fire');
});

// 3. Blur releases ALL held keys + mouse buttons immediately and opens Pause Menu
test('blur releases all held WASD/Space/fire keys and cleanly pauses', () => {
  let t = 2000;
  const cleared = [];
  const pausedEvents = [];
  let exitLockCount = 0;
  const fg = new FocusGuard({
    now: () => t,
    onClearInputs: (ev) => cleared.push(ev),
    onPause: (ev) => pausedEvents.push(ev),
  });

  fg.enterGame();
  fg.onPointerLockChange({ locked: true });
  fg.onMouseUp({ button: 0 });
  t = 2500;

  // Player holds W, ShiftLeft, Space and primary fire
  assert.equal(fg.onKeyDown({ code: 'KeyW' }).action, 'accepted');
  assert.equal(fg.onKeyDown({ code: 'ShiftLeft' }).action, 'accepted');
  const spaceRes = fg.onKeyDown({ code: 'Space' });
  assert.equal(spaceRes.action, 'accepted');
  assert.equal(spaceRes.preventDefault, true);
  assert.equal(fg.onCanvasMouseDown({ button: 0 }).allowFire, true);
  assert.equal(fg.heldKeys.size, 3);
  assert.equal(fg.heldButtons.size, 1);

  // User Cmd+Tabs away -> window.blur
  t = 2600;
  assert.equal(fg.onBlur({ exitLock: () => { exitLockCount += 1; } }), 'paused');
  assert.equal(fg.paused, true);
  assert.equal(fg.pauseReason, 'blur');
  assert.equal(fg.heldKeys.size, 0, 'all held keys MUST be cleared on blur');
  assert.equal(fg.heldButtons.size, 0, 'all held mouse buttons MUST be cleared on blur');
  assert.equal(exitLockCount, 1);
  assert.equal(pausedEvents.length, 1);
  assert.ok(cleared.some((e) => e.keys.includes('KeyW') && e.keys.includes('Space')));
  assert.equal(fg.canFire({ now: 3500 }), false);
});

// 4. Visibility hidden releases all keys and pauses
test('visibilitychange hidden releases all inputs and pauses cleanly', () => {
  let t = 3000;
  const fg = new FocusGuard({ now: () => t });
  fg.enterGame();
  fg.onPointerLockChange({ locked: true });
  fg.onMouseUp();
  t = 3400;
  fg.onKeyDown({ code: 'KeyA' });
  fg.onKeyDown({ code: 'KeyR' });

  t = 3500;
  assert.equal(fg.onVisibilityChange({ hidden: true }), 'paused');
  assert.equal(fg.paused, true);
  assert.equal(fg.pauseReason, 'hidden');
  assert.equal(fg.heldKeys.size, 0);
  assert.equal(fg.canFire({ now: 4000 }), false);
});

// 5. Click-to-resume NEVER fires weapon until mouseup + 300ms
test('click-to-resume suppresses fire until BOTH mouseup AND 300ms pass', () => {
  let t = 4000;
  const canvas = makeFakeCanvas();
  const fg = new FocusGuard({ now: () => t });

  fg.enterGame({ canvas });
  fg.onPointerLockChange({ locked: true });
  fg.onMouseUp();
  t = 4400;
  fg.onBlur();
  assert.equal(fg.paused, true);

  // User clicks Resume in Pause Menu at t=4500 (mouse still held down during resume click)
  t = 4500;
  let lockReqs = 0;
  assert.equal(fg.resume({ canvas, requestLock: () => { lockReqs += 1; } }), 'resumed');
  assert.equal(lockReqs, 1);
  assert.equal(fg.paused, false);
  assert.equal(canvas.focused, 2);

  // Pointer lock completes at t=4520
  t = 4520;
  fg.onPointerLockChange({ locked: true });

  // Mouse still held down at t=5000 (past 300ms) -> STILL cannot fire until mouseup!
  t = 5000;
  assert.equal(fg.canFire(), false, 'holding resume click past 300ms MUST NOT fire');

  // Mouse released at t=4560 -> still within 300ms of 4520 (until 4820)
  t = 4560;
  fg.onMouseUp({ button: 0 });
  assert.equal(fg.canFire({ now: 4700 }), false, 'within 300ms after lock MUST NOT fire');
  assert.equal(fg.canFire({ now: 4820 }), true, 'after mouseup + 300ms fire unlocks cleanly');
});

// 6. First-click-to-focus when unfocused (not paused) absorbs click and reacquires lock
test('first click on unfocused or unlocked desktop canvas absorbs click without firing', () => {
  let t = 6000;
  const canvas = makeFakeCanvas();
  const otherEl = { tagName: 'BUTTON', blurCalled: 0, blur() { this.blurCalled += 1; } };
  let lockReqs = 0;
  const fg = new FocusGuard({ now: () => t });

  fg.enterGame({ canvas });
  fg.onMouseUp();
  t = 6500;

  // Suppose activeElement drifted to a non-canvas button and pointer is unlocked
  const res = fg.onCanvasMouseDown({
    button: 0,
    canvas,
    activeElement: otherEl,
    hasFocus: true,
    locked: false,
    requestLock: () => { lockReqs += 1; },
  });
  assert.equal(res.consumed, true);
  assert.equal(res.allowFire, false);
  assert.equal(res.action, 'focus-recovered');
  assert.equal(lockReqs, 1);
  assert.equal(fg.canFire({ now: 6600, locked: true }), false);
});

// 7. Esc -> Pause -> Esc -> Resume loop + browser pointerlockchange + Esc deduplication!
test('Esc pauses cleanly, deduplicates simultaneous pointerlockchange+Esc, and second Esc resumes', () => {
  let t = 7000;
  const canvas = makeFakeCanvas();
  let lockReqs = 0;
  const fg = new FocusGuard({ now: () => t });

  fg.enterGame({ canvas });
  fg.onPointerLockChange({ locked: true });
  fg.onMouseUp();
  t = 7500;
  fg.onKeyDown({ code: 'KeyW' });

  // Browser breaks pointer lock on physical Esc -> fires pointerlockchange(false) at t=7600
  t = 7600;
  assert.equal(fg.onPointerLockChange({ locked: false }), 'paused');
  assert.equal(fg.paused, true);
  assert.equal(fg.pauseReason, 'pointerlock');
  assert.equal(fg.heldKeys.size, 0);

  // Same physical Esc also delivers keydown('Escape') 15ms later -> MUST dedupe, NOT bounce!
  t = 7615;
  assert.equal(fg.onEscape({ canvas, requestLock: () => { lockReqs += 1; } }), 'deduped-pause');
  assert.equal(fg.paused, true, 'single Esc must NOT bounce immediately back to unpaused');
  assert.equal(lockReqs, 0);

  // Key repeat while holding Esc -> ignored
  t = 7750;
  assert.equal(fg.onEscape({ repeat: true }), 'ignored');
  assert.equal(fg.paused, true);

  // Intentional second Esc press (t=7800, > 85ms later) -> cleanly resumes!
  t = 7800;
  assert.equal(fg.onEscape({ canvas, requestLock: () => { lockReqs += 1; } }), 'resumed');
  assert.equal(fg.paused, false);
  assert.equal(lockReqs, 1);
  assert.equal(fg.canFire({ now: 7900, locked: true }), false);

  // Third Esc press (t=7950) -> cleanly pauses again (no stuck state!)
  t = 7950;
  assert.equal(fg.onEscape({ canvas }), 'paused');
  assert.equal(fg.paused, true);
  assert.equal(fg.pauseReason, 'escape');

  // Rapid double-Esc within 20ms -> deduped cleanly, never gets stuck
  t = 7965;
  assert.equal(fg.onEscape({ canvas }), 'deduped');
  assert.equal(fg.paused, true);

  // Fourth Esc after dedup window -> resumes cleanly again
  t = 8100;
  assert.equal(fg.onEscape({ canvas }), 'resumed');
  assert.equal(fg.paused, false);
});

// 8. pointerlockerror -> automatic clean unlocked mouselook fallback + spike clamping
test('pointerlockerror engages unlocked mouselook fallback cleanly without trapping player', () => {
  let t = 9000;
  const fallbackEvents = [];
  const canvas = makeFakeCanvas();
  const fg = new FocusGuard({
    now: () => t,
    onFallbackChange: (e) => fallbackEvents.push(e),
  });

  fg.enterGame({ canvas, requestLock: () => { throw new Error('WKWebView denied'); } });
  assert.equal(fg.unlockedFallback, true);
  assert.equal(fg.mode, 'playing-unlocked-fallback');
  assert.equal(fg.pointerLockErrors, 1);
  assert.equal(fallbackEvents.length, 1);

  // Mousemove produces anchored smooth relative deltas and clamps absurd spikes
  const a1 = fg.onMouseMove({ clientX: 500, clientY: 300 });
  assert.equal(a1.mode, 'unlocked-anchor');
  assert.deepEqual([a1.dx, a1.dy], [0, 0]);

  const m1 = fg.onMouseMove({ clientX: 525, clientY: 290, buttons: 2 });
  assert.equal(m1.mode, 'unlocked-drag');
  assert.deepEqual([m1.dx, m1.dy], [25, -10]);

  const spike = fg.onMouseMove({ movementX: 9999, movementY: -5000, clientX: 525, clientY: 290, buttons: 2 });
  assert.deepEqual([spike.dx, spike.dy], [240, -240], 'warp spikes MUST be clamped');

  // Right-drag in unlocked fallback does NOT fire weapon
  t = 9500;
  fg.onMouseUp({ button: 0 });
  const rDrag = fg.onCanvasMouseDown({ button: 2, clientX: 525, clientY: 290, canvas, activeElement: canvas, hasFocus: true });
  assert.equal(rDrag.consumed, true);
  assert.equal(rDrag.allowFire, false);
  assert.equal(rDrag.action, 'unlocked-look-drag');

  // Left-click after mouseup + 300ms CAN fire cleanly even in unlocked fallback mode!
  assert.equal(fg.canFire({ now: 9500, locked: false }), true);
  const lClick = fg.onCanvasMouseDown({ button: 0, clientX: 525, clientY: 290, canvas, activeElement: canvas, hasFocus: true });
  assert.equal(lClick.allowFire, true);
  assert.equal(lClick.action, 'fire');
});

// 9. Window focus restoration (Cmd+Tab back) restores canvas focus without phantom clicks
test('window focus (Cmd+Tab return) restores canvas focus with 300ms fire guard and zero phantom clicks', () => {
  let t = 11000;
  const canvas = makeFakeCanvas();
  const fg = new FocusGuard({ now: () => t });

  fg.enterGame({ canvas });
  fg.onPointerLockChange({ locked: true });
  fg.onMouseUp();
  const focusBefore = canvas.focused;

  // Simulate focus reactivation while playing
  t = 11500;
  fg.onWindowFocus({ canvas });
  assert.equal(canvas.focused, focusBefore + 1);
  assert.equal(fg.canFire({ now: 11600 }), false, '300ms guard active right after window focus');
  assert.equal(fg.canFire({ now: 11805 }), true, 'fire allowed cleanly 300ms after window focus');
});

// 10. Typing in an input/textarea is never stolen by game key handling
test('editable inputs (name/chat fields) are ignored by game keyDown', () => {
  const fg = new FocusGuard();
  fg.enterGame();
  const fakeInput = { tagName: 'INPUT', closest: () => true };
  assert.equal(fg.onKeyDown({ code: 'KeyW', target: fakeInput }).action, 'editable');
  assert.equal(fg.onKeyDown({ code: 'Escape', target: fakeInput }).action, 'editable');
  assert.equal(fg.heldKeys.size, 0);
});

// 11. attachFocusGuard DOM & CE Browser native event bridge integration + clean detach
test('attachFocusGuard binds DOM + ce-browser-focus/blur bridge and detaches cleanly', () => {
  let t = 15000;
  const canvas = makeFakeCanvas();
  const win = makeEventTarget();
  const doc = makeEventTarget({
    hidden: false,
    pointerLockElement: null,
    activeElement: null,
    hasFocus: () => true,
    exitCalls: 0,
    exitPointerLock() {
      doc.exitCalls += 1;
      doc.pointerLockElement = null;
    },
  });

  const { guard, detach } = attachFocusGuard({
    canvas,
    win,
    doc,
    now: () => t,
  });

  assert.equal(canvas.tabIndex, 0);
  guard.enterGame({ canvas });
  doc.pointerLockElement = canvas;
  doc.dispatch('pointerlockchange');
  win.dispatch('mouseup', { button: 0 });
  t = 15400;
  assert.equal(guard.canFire(), true);

  // CE Browser native blur bridge pauses & clears keys
  win.dispatch('keydown', { code: 'KeyD', repeat: false, target: canvas, preventDefault() {} });
  assert.equal(guard.heldKeys.has('KeyD'), true);
  t = 15500;
  win.dispatch('ce-browser-blur');
  assert.equal(guard.paused, true);
  assert.equal(guard.heldKeys.size, 0);
  assert.equal(doc.exitCalls, 1);

  // Resume + CE Browser native focus bridge restores canvas focus
  t = 15600;
  guard.resume({ canvas });
  const beforeFoc = canvas.focused;
  win.dispatch('ce-browser-focus');
  assert.equal(canvas.focused, beforeFoc + 1);

  // pointerlockerror via DOM activates unlocked fallback
  t = 15700;
  doc.dispatch('pointerlockerror', { name: 'SecurityError' });
  assert.equal(guard.unlockedFallback, true);

  // Clean detach removes all listeners
  detach();
  assert.equal(win.listenerCount('keydown'), 0);
  assert.equal(doc.listenerCount('pointerlockchange'), 0);
  assert.equal(win.listenerCount('ce-browser-focus'), 0);
});

// 12. iPadOS / touch mode works without requiring pointer lock
test('iPadOS touch mode works without pointer lock while preserving blur & pause guards', () => {
  let t = 20000;
  const fg = new FocusGuard({ now: () => t, touch: true });
  fg.enterGame({ touch: true });
  assert.equal(fg.mode, 'playing-touch');
  fg.onMouseUp();
  assert.equal(fg.canFire({ now: 20100, locked: false }), false);
  assert.equal(fg.canFire({ now: 20310, locked: false }), true);
  fg.onBlur({ now: 20400 });
  assert.equal(fg.paused, true);
  assert.equal(fg.canFire({ now: 21000, locked: false }), false);
});

test('hybrid ignores touch-generated mouse events and counts relative motion once', () => {
  const win = makeEventTarget(), seen = [];
  let locked = false;
  bindGameMouse(win, true, () => locked, () => seen.push('down'), e => seen.push(e.movementX), () => seen.push('up'));
  const mouse = { pointerType: 'mouse', movementX: 4 };
  for (const kind of ['down', 'move', 'up']) {
    win.dispatch('pointer' + kind, { pointerType: 'touch' });
    win.dispatch('pointer' + kind, { ...mouse, sourceCapabilities: { firesTouchEvents: true } });
    win.dispatch('mouse' + kind, {});
  }
  assert.deepEqual(seen, []);
  win.dispatch('pointerdown', mouse);
  win.dispatch('pointermove', mouse);
  win.dispatch('mousemove', mouse);
  locked = true;
  win.dispatch('pointermove', mouse);
  win.dispatch('mousemove', { movementX: 10 });
  win.dispatch('pointermove', { ...mouse, button: 0, buttons: 2 });
  assert.deepEqual(seen, ['down', 4, 10, 'up']);
  win.dispatch('pointercancel', mouse);
  assert.deepEqual(seen, ['down', 4, 10, 'up', 'up']);
});

test('desktop keeps native mouse events', () => {
  const win = makeEventTarget(), seen = [];
  bindGameMouse(win, false, () => false, () => seen.push('down'), () => seen.push('move'), () => seen.push('up'));
  for (const kind of ['down', 'move', 'up']) win.dispatch('mouse' + kind);
  assert.deepEqual(seen, ['down', 'move', 'up']);
});

test('crouching before trade keeps the shop open until another duck press', () => {
  const input = {}, prev = {}, taps = { duck: true, duckTap: true };
  readCrouch(input, prev, false, taps);
  assert.equal(taps.duckTap, false);
  readCrouch(input, prev, false, taps);
  assert.equal(input.duck, true);
  assert.equal(input.dismissShop, false);
  taps.duckTap = true;
  readCrouch(input, prev, false, taps);
  assert.equal(input.dismissShop, true);
  assert.equal(input.duck, true);
  readCrouch(input, prev, true);
  readCrouch(input, prev, true);
  assert.equal(input.dismissShop, false);
  readCrouch(input, prev, false);
  readCrouch(input, prev, true);
  assert.equal(input.dismissShop, true);
});

console.log(`\nALL ${passed} WAVE-4 FOCUS GUARD TESTS PASSED (${FOCUS_GUARD_VERSION})`);
