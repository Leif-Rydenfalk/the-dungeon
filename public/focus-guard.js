// Browser effects for the Wave-5 Blood pause/lock FSM. Keep the Wave-4 API.
import { hud } from './blood-hud.js';

export const FOCUS_GUARD_VERSION = 'wave4-10-1.0.0';

export const DEFAULT_FIRE_GUARD_MS = 300;
export const DEFAULT_ESC_DEDUP_MS = 85;
export const DEFAULT_MAX_LOOK_DELTA = 240;

const GAME_PREVENT_DEFAULT_CODES = new Set([
  'Space',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Tab',
  'Quote',
  'Slash',
]);

function defaultNow() {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now();
  }
  return Date.now();
}

function isEditableTarget(el) {
  if (!el || typeof el !== 'object') return false;
  if (typeof el.closest === 'function') {
    try {
      if (el.closest('input,textarea,select,[contenteditable=""],[contenteditable="true"]')) {
        return true;
      }
    } catch {}
  }
  const tag = typeof el.tagName === 'string' ? el.tagName.toUpperCase() : '';
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (el.isContentEditable) return true;
  return false;
}


export function clampDelta(v, maxAbs = DEFAULT_MAX_LOOK_DELTA) {
  return hud.bh_look_delta(v, maxAbs);
}

const RESET = 0, OPEN = 1, RESUME = 2, ESC = 3, UNLOCK = 4, LOCK = 5, BLUR = 6,
  HIDE = 7, FOCUS = 8, SHOW = 9, RELEASE = 10, ABSORB = 11, FALLBACK = 12, NATIVE = 13;
const pressActions = ['not-in-game', 'paused', 'focus-recovered', 'reacquire-lock',
  'unlocked-look-drag', 'fire-suppressed', 'fire', 'aux-button'];

// PauseController and standalone/attached FocusGuard share this binding. No
// mirrored paused boolean. Browser effects run after the synchronous projection.
export class PauseBinding {
  constructor({ guardMs = DEFAULT_FIRE_GUARD_MS, escDedupMs = DEFAULT_ESC_DEDUP_MS, backdrop = null } = {}) {
    this.guardMs = guardMs;
    this.escDedupMs = escDedupMs;
    this.backdrop = backdrop;
    this.reset();
  }

  isPaused() {
    const paused = !!hud.bh_pause_is_paused(this.state);
    if (this.backdrop && this.backdrop.hidden !== !paused) this.backdrop.hidden = !paused;
    return paused;
  }
  get paused() { return this.isPaused(); }
  get suppressUntilMouseUp() { return !!(this.state & 2); }

  reset() {
    this.lockRequest = null;
    this.state = hud.bh_pause_transition(0, RESET, 0, 0, 0);
    this.focusGuardUntil = 0;
    this.reason = '';
    this.hadPointerLock = false;
    this.lastLoss = this.lastKey = -Infinity;
    this.isPaused();
  }
  arm(now) {
    this.focusGuardUntil = hud.bh_guard_until(this.focusGuardUntil, now, this.guardMs);
    return this.focusGuardUntil;
  }
  step(event, now, { inGame = true, touch = false, modalOpen = false } = {}) {
    this.state = hud.bh_pause_transition(this.state, event, inGame, touch, modalOpen);
    if (now !== undefined) this.arm(now);
    return this.isPaused();
  }
  open(reason = 'manual', now = 0) {
    this.reason = reason;
    return this.step(OPEN, now);
  }
  request(requestLock) {
    if (!requestLock) return;
    const failed = () => {
      if (this.lockRequest === failed) this.step(FALLBACK);
    };
    this.lockRequest = failed;
    try { requestLock?.()?.catch?.(failed); } catch { failed(); }
  }
  resume(now = 0, requestLock) {
    if (this.step(RESUME, now)) return false;
    this.reason = '';
    this.lastLoss = -Infinity;
    this.request(requestLock);
    return true;
  }
  onEscape(opts = {}) {
    const { now = 0, inGame, modalOpen, repeat, requestLock } = opts;
    const action = hud.bh_escape_action(this.state, now, this.lastKey, this.lastLoss,
      this.escDedupMs, inGame, modalOpen, repeat);
    if (action === 0) return 'ignored';
    if (action === 3) return 'deduped';
    this.lastKey = now;
    if (action === 2) return 'deduped-pause';
    if (this.step(ESC, now, opts)) {
      this.reason = 'escape';
      return 'paused';
    }
    this.reason = '';
    this.lastLoss = -Infinity;
    this.request(requestLock);
    return 'resumed';
  }
  lose(event, reason, opts) {
    const before = this.paused;
    const after = this.step(event, opts.now ?? 0, opts);
    if (before || !after) return 'ignored';
    this.reason = reason;
    if (event === UNLOCK) this.lastLoss = opts.now ?? 0;
    return 'paused';
  }
  onPointerLockChange(opts = {}) {
    this.lockRequest = null;
    if (!opts.locked) return this.lose(UNLOCK, 'pointerlock', opts) === 'paused' ? 'paused' : 'unlocked';
    this.hadPointerLock = true;
    this.step(LOCK, opts.now ?? 0);
    return 'locked';
  }
  restoreFocus(now) { this.step(FOCUS, now); }
  restoreVisibility(now) { this.step(SHOW, now); }
  onBlur(opts = {}) { return this.lose(BLUR, 'blur', opts); }
  onVisibilityHidden(opts = {}) { return this.lose(HIDE, 'hidden', opts); }
  onMouseUp({ button = 0 } = {}) { if (button === 0) this.step(RELEASE); }
  canFire({ now = 0, inGame = true, touch = false, locked = true, modalOpen = false } = {}) {
    return !!hud.bh_fire_allowed(this.state, now, this.focusGuardUntil, inGame, touch, locked, modalOpen);
  }
  onCanvasMouseDown({ now = 0, inGame, touch, locked, modalOpen, focused = true, button = 0, requestLock } = {}) {
    const code = hud.bh_press_action(this.state, now, this.focusGuardUntil, inGame, touch,
      locked, modalOpen, focused, button);
    if (code === 2) this.step(FOCUS);
    if (code === 2 || code === 3) {
      this.step(ABSORB, now);
      this.request(requestLock);
    } else if (code === 5 && button === 0) this.step(ABSORB);
    return { consumed: code > 0 && code < 6, allowFire: code === 6, action: pressActions[code] };
  }
}

export class FocusGuard {
  constructor(options = {}) {
    this.pauseCtrl = options.pauseCtrl ?? new PauseBinding({
      guardMs: options.fireGuardMs, escDedupMs: options.escDedupMs, backdrop: options.backdrop,
    });
    this.fireGuardMs = this.pauseCtrl.guardMs;
    this.escDedupMs = this.pauseCtrl.escDedupMs;
    this.maxLookDelta = Math.max(16, options.maxLookDelta ?? DEFAULT_MAX_LOOK_DELTA);
    this.nowFn = options.now ?? defaultNow;
    this.touch = !!options.touch;
    for (const name of ['onPause', 'onResume', 'onClearInputs', 'onFallbackChange', 'onFocusCanvas']) {
      this[name] = options[name];
    }
    this.inGame = this.modalOpen = this.pointerLockPending = this.needsFocusClick = false;
    this.fallbackReason = '';
    this.lookAnchor = null;
    this.draggingLook = false;
    this.heldKeys = new Set();
    this.heldButtons = new Set();
    this.clearCount = this.pointerLockErrors = 0;
  }
  get paused() { return this.pauseCtrl.isPaused(); }
  get pauseReason() { return this.pauseCtrl.reason; }
  get awaitingMouseUp() { return this.pauseCtrl.suppressUntilMouseUp; }
  get suppressFireUntil() { return this.pauseCtrl.focusGuardUntil; }
  get hadPointerLock() { return this.pauseCtrl.hadPointerLock; }
  get windowFocused() { return !(this.pauseCtrl.state & 4); }
  get documentHidden() { return !!(this.pauseCtrl.state & 8); }
  get pointerLocked() { return !!(this.pauseCtrl.state & 16); }
  get unlockedFallback() { return !!(this.pauseCtrl.state & 32); }
  now(override) { return override ?? this.nowFn(); }

  get mode() {
    if (!this.inGame) return 'idle';
    if (this.paused) return 'paused';
    if (!this.windowFocused || this.documentHidden) return 'blurred';
    if (this.touch) return 'playing-touch';
    if (this.pointerLocked) return 'playing-locked';
    if (this.unlockedFallback) return 'playing-unlocked-fallback';
    return 'playing-unfocused';
  }


  isPlaying() { return !!hud.bh_playing(this.pauseCtrl.state, this.inGame, this.modalOpen); }

  armFireGuard(now, requireMouseUp = true) {
    if (requireMouseUp) this.pauseCtrl.step(ABSORB);
    return this.pauseCtrl.arm(this.now(now));
  }

  clearHeldInputs(reason = 'guard') {
    const releasedKeys = Array.from(this.heldKeys);
    const releasedButtons = Array.from(this.heldButtons);
    this.heldKeys.clear();
    this.heldButtons.clear();
    this.draggingLook = false;
    this.lookAnchor = null;
    this.clearCount += 1;
    if (this.onClearInputs) {
      try {
        this.onClearInputs({ reason, keys: releasedKeys, buttons: releasedButtons });
      } catch {}
    }
    return { reason, keys: releasedKeys, buttons: releasedButtons };
  }

  /**
   * Ensure a canvas element is keyboard-focusable (`tabIndex = 0`) and focused
   * without scrolling or synthesizing mouse clicks.
   */
  focusCanvas(canvas, doc = null) {
    if (canvas && typeof canvas === 'object') {
      if (typeof canvas.tabIndex !== 'number' || canvas.tabIndex < 0) {
        try { canvas.tabIndex = 0; } catch {}
      }
      const d = doc || (typeof document !== 'undefined' ? document : null);
      if (d && d.activeElement && d.activeElement !== canvas && !isEditableTarget(d.activeElement)) {
        try { d.activeElement.blur?.(); } catch {}
      }
      if (typeof canvas.focus === 'function') {
        try { canvas.focus({ preventScroll: true }); } catch {
          try { canvas.focus(); } catch {}
        }
      }
    }
    if (this.onFocusCanvas) {
      try { this.onFocusCanvas(canvas); } catch {}
    }
  }

  enterGame({ now, touch = this.touch, canvas, requestLock } = {}) {
    this.inGame = true;
    this.touch = touch;
    this.modalOpen = false;
    this.pauseCtrl.resume(this.now(now));
    this.focusCanvas(canvas);
    if (!touch && !this.unlockedFallback && requestLock) this._attemptPointerLock(requestLock, this.now(now));
    return this.mode;
  }
  leaveGame({ exitLock } = {}) {
    this.reset('leave-game');
    exitLock?.();
    return this.mode;
  }
  reset(reason = 'reset') {
    this.clearHeldInputs(reason);
    this.inGame = this.modalOpen = this.pointerLockPending = this.needsFocusClick = false;
    this.pointerLockErrors = 0;
    this.lockRequest = null;
    this.fallbackReason = '';
    this.pauseCtrl.reset();
  }
  setModalOpen(open, { now } = {}) {
    if (this.modalOpen === !!open) return;
    this.modalOpen = !!open;
    if (open) this.clearHeldInputs('modal-open');
    this.armFireGuard(now);
  }
  _paused(now, exitLock, reason) {
    this.pointerLockPending = false;
    this.clearHeldInputs(reason ?? 'pause:' + this.pauseReason);
    if (this.pointerLocked) exitLock?.();
    this.onPause?.({ reason: this.pauseReason, now });
    return 'paused';
  }
  pause(reason = 'manual', { now, exitLock } = {}) {
    const t = this.now(now), before = this.paused;
    this.pauseCtrl.open(reason, t);
    return before ? 'already-paused' : this._paused(t, exitLock);
  }
  _resumed(now, canvas, requestLock) {
    this.needsFocusClick = this.draggingLook = false;
    this.lookAnchor = null;
    this.focusCanvas(canvas);
    if (!this.touch && !this.unlockedFallback && requestLock) this._attemptPointerLock(requestLock, now);
    this.onResume?.({ now, fallback: this.unlockedFallback });
    return 'resumed';
  }
  resume({ now, canvas, requestLock } = {}) {
    if (!this.inGame || this.modalOpen) return 'ignored';
    const t = this.now(now);
    if (!this.pauseCtrl.resume(t)) return 'ignored';
    return this._resumed(t, canvas, requestLock);
  }
  setUnlockedFallback(enabled, reason = 'pointerlockerror') {
    const changed = this.unlockedFallback !== enabled || (enabled && this.fallbackReason !== reason);
    this.pauseCtrl.step(enabled ? FALLBACK : NATIVE);
    this.fallbackReason = enabled ? reason : '';
    this.pointerLockPending = this.draggingLook = false;
    this.lookAnchor = null;
    if (changed) this.onFallbackChange?.({ enabled, reason: this.fallbackReason });
    return this.unlockedFallback;
  }

  _attemptPointerLock(requestLock, t) {
    this.pointerLockPending = true;
    const failed = error => {
      if (this.lockRequest === failed) this.onPointerLockError({ now: this.now(), error });
    };
    this.lockRequest = failed;
    try {
      requestLock()?.catch?.(failed);
      return true;
    } catch (err) {
      this.onPointerLockError({ now: t, error: err });
      return false;
    }
  }


  onEscape({ now, repeat, canvas, requestLock, exitLock } = {}) {
    const t = this.now(now);
    const res = this.pauseCtrl.onEscape({ now: t, repeat, inGame: this.inGame, modalOpen: this.modalOpen });
    if (res === 'paused') return this._paused(t, exitLock);
    if (res === 'resumed') return this._resumed(t, canvas, requestLock);
    return res;
  }
  onPointerLockChange({ locked, now } = {}) {
    const t = this.now(now);
    this.lockRequest = null;
    this.pointerLockPending = false;
    const res = this.pauseCtrl.onPointerLockChange({
      now: t, locked, inGame: this.inGame, touch: this.touch, modalOpen: this.modalOpen,
    });
    if (locked) {
      this.fallbackReason = '';
      this.needsFocusClick = this.draggingLook = false;
      this.lookAnchor = null;
    } else if (res === 'paused') this._paused(t);
    else this.clearHeldInputs('pointerlock-lost');
    return res;
  }
  onPointerLockError({ now, error } = {}) {
    this.lockRequest = null;
    this.needsFocusClick = false;
    this.setUnlockedFallback(true, error?.name || 'pointerlockerror');
    this.armFireGuard(now, false);
    return { action: 'fallback-unlocked', errors: ++this.pointerLockErrors, reason: this.fallbackReason };
  }
  _lost(event, reason, now, exitLock) {
    this.needsFocusClick = true;
    const res = this.pauseCtrl.lose(event, reason, { now, inGame: this.inGame, modalOpen: this.modalOpen });
    if (res === 'paused') return this._paused(now, exitLock, reason);
    this.clearHeldInputs(reason);
    return event === BLUR ? 'blurred' : 'hidden';
  }
  onBlur({ now, exitLock } = {}) { return this._lost(BLUR, 'blur', this.now(now), exitLock); }
  onWindowFocus({ now, canvas } = {}) {
    this.pauseCtrl.step(FOCUS, this.now(now));
    if (this.isPlaying()) this.focusCanvas(canvas);
    return this.mode;
  }
  onVisibilityChange({ hidden, now, exitLock } = {}) {
    if (hidden) return this._lost(HIDE, 'hidden', this.now(now), exitLock);
    this.pauseCtrl.step(SHOW, this.now(now));
    return 'visible';
  }

  onKeyDown({ code, repeat = false, target = null, now, canvas, requestLock, exitLock } = {}) {
    if (!code) return { action: 'ignored', preventDefault: false };
    if (isEditableTarget(target)) return { action: 'editable', preventDefault: false };
    if (code === 'Escape') {
      const esc = this.onEscape({ now, repeat, canvas, requestLock, exitLock });
      return { action: esc, preventDefault: esc !== 'ignored' };
    }
    if (!this.isPlaying()) return { action: 'ignored', preventDefault: false };
    this.heldKeys.add(code);
    return {
      action: 'accepted',
      preventDefault: GAME_PREVENT_DEFAULT_CODES.has(code),
    };
  }

  /**
   * Handle keyboard `keyup`.
   */
  onKeyUp({ code } = {}) {
    if (code) this.heldKeys.delete(code);
  }

  onCanvasMouseDown({ button = 0, clientX = 0, clientY = 0, now, canvas, activeElement,
    hasFocus = true, locked = this.pointerLocked, requestLock } = {}) {
    const t = this.now(now);
    const focused = hasFocus && !this.needsFocusClick && (!canvas || !activeElement || activeElement === canvas);
    const res = this.pauseCtrl.onCanvasMouseDown({ now: t, button, inGame: this.inGame,
      touch: this.touch, modalOpen: this.modalOpen, locked, focused });
    if (res.action === 'focus-recovered' || res.action === 'reacquire-lock') {
      this.needsFocusClick = false;
      this.focusCanvas(canvas);
      if (!this.touch && !locked && !this.unlockedFallback && requestLock) this._attemptPointerLock(requestLock, t);
    }
    if (this.unlockedFallback && this.isPlaying()) {
      this.lookAnchor = { x: clientX, y: clientY };
      if (res.action === 'unlocked-look-drag') this.draggingLook = true;
    }
    if (!res.consumed && this.isPlaying()) this.heldButtons.add(button);
    return res;
  }
  onMouseUp({ button = 0 } = {}) {
    this.heldButtons.delete(button);
    if (button === 2) this.draggingLook = false;
    this.pauseCtrl.onMouseUp({ button });
  }

  onMouseMove({ movementX = 0, movementY = 0, clientX = 0, clientY = 0, buttons = 0 } = {}) {
    if (!this.isPlaying() || this.touch || this.needsFocusClick) {
      return { dx: 0, dy: 0, mode: 'ignored' };
    }
    if (this.pointerLocked) {
      return {
        dx: clampDelta(Number(movementX) || 0, this.maxLookDelta),
        dy: clampDelta(Number(movementY) || 0, this.maxLookDelta),
        mode: 'pointer-lock',
      };
    }
    if (this.unlockedFallback) {
      const prev = this.lookAnchor;
      this.lookAnchor = { x: Number(clientX) || 0, y: Number(clientY) || 0 };
      if (!prev) return { dx: 0, dy: 0, mode: 'unlocked-anchor' };
      const rawDx = Number.isFinite(movementX) && movementX !== 0 ? movementX : (this.lookAnchor.x - prev.x);
      const rawDy = Number.isFinite(movementY) && movementY !== 0 ? movementY : (this.lookAnchor.y - prev.y);
      const dragActive = this.draggingLook || (buttons & 2) !== 0 || (buttons & 1) !== 0;
      return {
        dx: clampDelta(rawDx, this.maxLookDelta),
        dy: clampDelta(rawDy, this.maxLookDelta),
        mode: dragActive ? 'unlocked-drag' : 'unlocked-hover',
      };
    }
    return { dx: 0, dy: 0, mode: 'unfocused' };
  }


  canFire({ now, locked = this.pointerLocked } = {}) {
    return this.pauseCtrl.canFire({ now: this.now(now), locked, touch: this.touch,
      inGame: this.inGame, modalOpen: this.modalOpen });
  }

  snapshot(nowOverride) {
    const t = this.now(nowOverride);
    return {
      version: FOCUS_GUARD_VERSION,
      mode: this.mode,
      inGame: this.inGame,
      paused: this.paused,
      pauseReason: this.pauseReason,
      windowFocused: this.windowFocused,
      documentHidden: this.documentHidden,
      pointerLocked: this.pointerLocked,
      unlockedFallback: this.unlockedFallback,
      fallbackReason: this.fallbackReason,
      pointerLockErrors: this.pointerLockErrors,
      awaitingMouseUp: this.awaitingMouseUp,
      fireGuardRemainingMs: Math.max(0, Math.round(this.suppressFireUntil - t)),
      heldKeys: Array.from(this.heldKeys),
      heldButtons: Array.from(this.heldButtons),
      clearCount: this.clearCount,
    };
  }
}

export function createFocusGuard(options = {}) {
  return new FocusGuard(options);
}

/**
 * Attach a FocusGuard directly to browser `window`, `document`, and `canvas` events
 * (including CE Browser's native `ce-browser-focus` / `ce-browser-blur` bridge events).
 * Returns `{ guard, detach, requestLock, exitLock }`.
 */
export function attachFocusGuard({
  canvas,
  win = typeof window !== 'undefined' ? window : null,
  doc = typeof document !== 'undefined' ? document : null,
  guard = null,
  ignoreSelector = '.pr,.sh,#menu,#pause-backdrop',
  ...guardOptions
} = {}) {
  const fg = guard instanceof FocusGuard ? guard : new FocusGuard(guardOptions);

  if (canvas && (typeof canvas.tabIndex !== 'number' || canvas.tabIndex < 0)) {
    try { canvas.tabIndex = 0; } catch {}
  }

  const requestLock = () => {
    fg.focusCanvas(canvas, doc);
    if (!canvas || typeof canvas.requestPointerLock !== 'function') {
      fg.onPointerLockError({ error: { name: 'NotSupportedError' } });
      return null;
    }
    if (doc && doc.pointerLockElement === canvas) return null;
    return canvas.requestPointerLock();
  };

  const exitLock = () => {
    if (doc && doc.pointerLockElement && typeof doc.exitPointerLock === 'function') {
      try { doc.exitPointerLock(); } catch {}
    }
  };

  const listeners = [];
  const on = (target, type, fn, opts) => {
    if (!target || typeof target.addEventListener !== 'function') return;
    target.addEventListener(type, fn, opts);
    listeners.push([target, type, fn, opts]);
  };

  on(win, 'keydown', (e) => {
    const res = fg.onKeyDown({
      code: e.code,
      repeat: Boolean(e.repeat),
      target: e.target,
      canvas,
      requestLock,
      exitLock,
    });
    if (res.preventDefault && typeof e.preventDefault === 'function') {
      e.preventDefault();
    }
  });

  on(win, 'keyup', (e) => {
    fg.onKeyUp({ code: e.code });
  });

  on(win, 'blur', () => {
    fg.onBlur({ exitLock });
  });

  on(win, 'focus', () => {
    fg.onWindowFocus({ canvas });
  });

  // Native CE Browser focus/blur bridge events (zero phantom clicks)
  on(win, 'ce-browser-focus', () => {
    fg.onWindowFocus({ canvas });
  });
  on(win, 'ce-browser-blur', () => {
    fg.onBlur({ exitLock });
  });

  on(doc, 'visibilitychange', () => {
    fg.onVisibilityChange({ hidden: Boolean(doc?.hidden), exitLock });
  });

  on(doc, 'pointerlockchange', () => {
    fg.onPointerLockChange({ locked: Boolean(doc && canvas && doc.pointerLockElement === canvas) });
  });

  on(doc, 'pointerlockerror', (e) => {
    fg.onPointerLockError({ error: e });
  });

  on(win, 'mousedown', (e) => {
    if (ignoreSelector && e.target && typeof e.target.closest === 'function') {
      try {
        if (e.target.closest(ignoreSelector)) return;
      } catch {}
    }
    const res = fg.onCanvasMouseDown({
      button: e.button ?? 0,
      clientX: e.clientX ?? 0,
      clientY: e.clientY ?? 0,
      canvas,
      activeElement: doc?.activeElement || null,
      hasFocus: typeof doc?.hasFocus === 'function' ? doc.hasFocus() : fg.windowFocused,
      locked: Boolean(doc && canvas && doc.pointerLockElement === canvas),
      requestLock,
    });
    if (res.consumed && typeof e.preventDefault === 'function') {
      e.preventDefault();
    }
  });

  on(win, 'mouseup', (e) => {
    fg.onMouseUp({ button: e.button ?? 0 });
  });

  on(win, 'pointerup', (e) => {
    fg.onMouseUp({ button: e.button ?? 0 });
  });

  on(doc, 'mouseleave', () => {
    fg.lookAnchor = null;
  });

  const detach = () => {
    for (const [target, type, fn, opts] of listeners) {
      try { target.removeEventListener(type, fn, opts); } catch {}
    }
    listeners.length = 0;
    fg.clearHeldInputs('detach');
  };

  return { guard: fg, detach, requestLock, exitLock };
}


// On hybrids a tap can emit a complete compatibility mouse sequence. Only
// accept actual mouse pointers there. Keep native relative motion under lock.
export function bindGameMouse(win, hybrid, locked, down, move, up) {
  if (!hybrid) {
    win.addEventListener('mousedown', down);
    win.addEventListener('mousemove', move);
    win.addEventListener('mouseup', up);
    return;
  }
  const mouseOnly = fn => e => {
    if (e.pointerType === 'mouse' && !e.sourceCapabilities?.firesTouchEvents) fn(e);
  };
  win.addEventListener('pointerdown', mouseOnly(down));
  win.addEventListener('pointermove', mouseOnly(e => {
    // A chorded mouse reports intermediate button releases as pointermove.
    if (e.button === 0 && !(e.buttons & 1)) up(e);
    if (!locked()) move(e);
  }));
  win.addEventListener('mousemove', e => { if (locked() && !e.sourceCapabilities?.firesTouchEvents) move(e); });
  win.addEventListener('pointerup', mouseOnly(up));
  win.addEventListener('pointercancel', mouseOnly(up));
}

// A held crouch is posture. Only a new press dismisses a shop, including
// the second tap of a touch toggle that would otherwise stand the player up.
export function readCrouch(input, prev, held, taps) {
  input.duck = !!(held || taps?.duck);
  input.dismissShop = !!((held && !prev.duckHeld) || taps?.duckTap);
  prev.duckHeld = !!held;
  if (taps) taps.duckTap = false;
}
