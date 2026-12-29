// Zero-dependency browser focus, pointer-lock, Esc recovery & anti-phantom-fire guard.
// Works identically across CE Browser (WKWebView), Safari, Chrome, Firefox, and iPadOS.
//
// Core invariants:
// 1. First-click-to-focus NEVER fires your weapon: returning from blur, tab switch,
//    window reactivation, or Pause Menu enforces BOTH `now >= suppressFireUntil` (300 ms)
//    AND `awaitingMouseUp === false` (mouse button must be released after focus/lock click).
// 2. Deterministic Esc -> Pause -> Resume loop with double-Esc / pointerlockchange
//    deduplication (no instant bounce back to play when a browser emits both
//    `pointerlockchange(unlocked)` and `keydown('Escape')` for one physical key press).
// 3. Zero stuck keys: every blur, visibility hidden, pause, or lock loss immediately
//    releases every held key and mouse button and notifies listeners.
// 4. Automatic `pointerlockerror` / unsupported-API unlocked mouselook fallback:
//    if any WebView refuses pointer lock, the game cleanly switches to relative
//    unlocked/drag mouselook with spike clamping instead of trapping the player.
// 5. Auto-focuses `canvas` (`tabIndex = 0`) on enter/resume/window-focus and prevents
//    browser chrome or stray focusable elements from stealing WASD/Space/R/Esc keys.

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
  if (!Number.isFinite(v)) return 0;
  if (v > maxAbs) return maxAbs;
  if (v < -maxAbs) return -maxAbs;
  return v;
}

/**
 * Pure, deterministic focus, pointer-lock, Esc, and fire-suppression state machine.
 */
export class FocusGuard {
  constructor(options = {}) {
    this.fireGuardMs = Number.isFinite(options.fireGuardMs)
      ? Math.max(0, Number(options.fireGuardMs))
      : DEFAULT_FIRE_GUARD_MS;
    this.escDedupMs = Number.isFinite(options.escDedupMs)
      ? Math.max(0, Number(options.escDedupMs))
      : DEFAULT_ESC_DEDUP_MS;
    this.maxLookDelta = Number.isFinite(options.maxLookDelta)
      ? Math.max(16, Number(options.maxLookDelta))
      : DEFAULT_MAX_LOOK_DELTA;
    this.nowFn = typeof options.now === 'function' ? options.now : defaultNow;

    // Optional hooks / callbacks
    this.onPause = typeof options.onPause === 'function' ? options.onPause : null;
    this.onResume = typeof options.onResume === 'function' ? options.onResume : null;
    this.onClearInputs = typeof options.onClearInputs === 'function' ? options.onClearInputs : null;
    this.onFallbackChange = typeof options.onFallbackChange === 'function' ? options.onFallbackChange : null;
    this.onFocusCanvas = typeof options.onFocusCanvas === 'function' ? options.onFocusCanvas : null;
    this.pauseCtrl = options.pauseCtrl || null;

    // Core state
    this.inGame = false;
    this.touch = Boolean(options.touch);
    this.modalOpen = false;
    this.paused = false;
    this.pauseReason = '';
    this.windowFocused = true;
    this.documentHidden = false;
    this.pointerLocked = false;
    this.hadPointerLock = false;
    this.pointerLockPending = false;
    this.pointerLockErrors = 0;

    // Unlocked mouselook fallback (activated on pointerlockerror or missing API)
    this.unlockedFallback = false;
    this.fallbackReason = '';
    this.lookAnchor = null; // { x, y } for clientX/Y fallback deltas
    this.draggingLook = false;

    // Strict anti-phantom-fire guard
    this.suppressFireUntil = 0;
    this.awaitingMouseUp = false;
    this.needsFocusClick = false;

    // Esc <-> pointerlockchange deduplication
    this.lastLockBreakPauseAt = -Infinity;
    this.lastEscapeAt = -Infinity;

    // Held inputs (for guaranteed zero stuck keys)
    this.heldKeys = new Set();
    this.heldButtons = new Set();
    this.clearCount = 0;
  }

  now(overrideNow) {
    return Number.isFinite(overrideNow) ? Number(overrideNow) : this.nowFn();
  }

  /**
   * Current high-level mode string for telemetry & HUD readouts.
   */
  get mode() {
    if (!this.inGame) return 'idle';
    if (this.paused) return 'paused';
    if (!this.windowFocused || this.documentHidden) return 'blurred';
    if (this.touch) return 'playing-touch';
    if (this.pointerLocked) return 'playing-locked';
    if (this.unlockedFallback) return 'playing-unlocked-fallback';
    return 'playing-unfocused';
  }

  /**
   * True when the player is actively controlling the avatar (not paused/blurred/modal).
   */
  isPlaying() {
    return Boolean(
      this.inGame &&
      !this.paused &&
      !this.modalOpen &&
      this.windowFocused &&
      !this.documentHidden,
    );
  }

  /**
   * Engage strict fire suppression for at least `fireGuardMs` (300 ms default)
   * AND until the mouse button is released (`mouseup` / `pointerup`).
   */
  armFireGuard(nowOverride, requireMouseUp = true) {
    const t = this.now(nowOverride);
    this.suppressFireUntil = Math.max(this.suppressFireUntil, t + this.fireGuardMs);
    if (requireMouseUp) {
      this.awaitingMouseUp = true;
    }
    return this.suppressFireUntil;
  }

  /**
   * Immediately release every held keyboard key, mouse button, and look anchor.
   */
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

  /**
   * Enter active play (e.g. leaving the title screen into the dungeon).
   */
  enterGame({ now, touch, canvas, requestLock } = {}) {
    const t = this.now(now);
    this.inGame = true;
    if (touch !== undefined) this.touch = Boolean(touch);
    this.paused = false;
    this.pauseReason = '';
    this.modalOpen = false;
    this.windowFocused = true;
    this.documentHidden = false;
    this.armFireGuard(t, true);
    this.focusCanvas(canvas);
    if (!this.touch && !this.unlockedFallback && typeof requestLock === 'function') {
      this._attemptPointerLock(requestLock, t);
    }
    return this.mode;
  }

  /**
   * Leave active play (return to lobby / title screen).
   */
  leaveGame({ exitLock } = {}) {
    this.clearHeldInputs('leave-game');
    this.inGame = false;
    this.paused = false;
    this.pauseReason = '';
    this.pointerLocked = false;
    this.pointerLockPending = false;
    this.awaitingMouseUp = false;
    this.suppressFireUntil = 0;
    this.needsFocusClick = false;
    this.pauseCtrl?.reset?.();
    if (typeof exitLock === 'function') {
      try { exitLock(); } catch {}
    }
    return this.mode;
  }

  /**
   * Full state reset.
   */
  reset() {
    this.clearHeldInputs('reset');
    this.inGame = false;
    this.modalOpen = false;
    this.paused = false;
    this.pauseReason = '';
    this.windowFocused = true;
    this.documentHidden = false;
    this.pointerLocked = false;
    this.hadPointerLock = false;
    this.pointerLockPending = false;
    this.pointerLockErrors = 0;
    this.unlockedFallback = false;
    this.fallbackReason = '';
    this.suppressFireUntil = 0;
    this.awaitingMouseUp = false;
    this.needsFocusClick = false;
    this.lastLockBreakPauseAt = -Infinity;
    this.lastEscapeAt = -Infinity;
    this.pauseCtrl?.reset?.();
  }

  setModalOpen(open, { now } = {}) {
    const next = Boolean(open);
    if (next === this.modalOpen) return;
    this.modalOpen = next;
    if (next) {
      this.clearHeldInputs('modal-open');
      this.armFireGuard(this.now(now), true);
    } else if (this.inGame && !this.paused) {
      this.armFireGuard(this.now(now), true);
    }
  }

  /**
   * Open the Pause Menu cleanly, release all held inputs, exit pointer lock if held,
   * and arm fire suppression.
   */
  pause(reason = 'manual', { now, exitLock } = {}) {
    const t = this.now(now);
    const wasPaused = this.paused;
    this.paused = true;
    this.pauseReason = reason;
    this.pointerLockPending = false;
    this.clearHeldInputs(`pause:${reason}`);
    this.armFireGuard(t, true);
    if (this.pointerLocked && typeof exitLock === 'function') {
      try { exitLock(); } catch {}
    }
    this.pauseCtrl?.open?.(reason, t);
    if (!wasPaused && this.onPause) {
      try { this.onPause({ reason, now: t }); } catch {}
    }
    return !wasPaused ? 'paused' : 'already-paused';
  }

  /**
   * Resume from Pause Menu: auto-focus canvas, arm 300ms + mouseup fire guard,
   * and re-acquire pointer lock (unless touch or unlocked fallback).
   */
  resume({ now, canvas, requestLock } = {}) {
    const t = this.now(now);
    if (!this.inGame || this.modalOpen) return 'ignored';
    this.paused = false;
    this.pauseReason = '';
    this.windowFocused = true;
    this.documentHidden = false;
    this.needsFocusClick = false;
    this.lookAnchor = null;
    this.draggingLook = false;
    this.armFireGuard(t, true);
    this.focusCanvas(canvas);
    this.pauseCtrl?.resume?.(t, null);
    if (!this.touch && !this.unlockedFallback && typeof requestLock === 'function') {
      this._attemptPointerLock(requestLock, t);
    }
    if (this.onResume) {
      try { this.onResume({ now: t, fallback: this.unlockedFallback }); } catch {}
    }
    return 'resumed';
  }

  /**
   * Enable or disable the unlocked mouselook fallback (for WebViews that reject pointer lock).
   */
  setUnlockedFallback(enabled, reason = 'pointerlockerror') {
    const next = Boolean(enabled);
    const changed = next !== this.unlockedFallback || (next && this.fallbackReason !== reason);
    this.unlockedFallback = next;
    this.fallbackReason = next ? reason : '';
    this.pointerLockPending = false;
    this.lookAnchor = null;
    this.draggingLook = false;
    if (changed && this.onFallbackChange) {
      try {
        this.onFallbackChange({ enabled: this.unlockedFallback, reason: this.fallbackReason });
      } catch {}
    }
    return this.unlockedFallback;
  }

  _attemptPointerLock(requestLock, t) {
    this.pointerLockPending = true;
    try {
      const maybePromise = requestLock();
      if (maybePromise && typeof maybePromise.catch === 'function') {
        maybePromise.catch((err) => {
          this.onPointerLockError({ now: this.now(), error: err });
        });
      }
      return true;
    } catch (err) {
      this.onPointerLockError({ now: t, error: err });
      return false;
    }
  }

  /**
   * Handle `Escape` keydown deterministically:
   * - Deduplicates an `Escape` arriving right after `pointerlockchange` already paused us.
   * - Ignores key repeats (`repeat === true`).
   * - Cleanly toggles Pause <-> Resume with zero stuck keys and armed fire guard.
   */
  onEscape({ now, repeat = false, canvas, requestLock, exitLock } = {}) {
    if (repeat || !this.inGame || this.modalOpen) return 'ignored';
    const t = this.now(now);

    // If pointerlockchange(unlocked) JUST paused us from the exact same physical Esc press,
    // keep the Pause Menu open instead of bouncing straight back to gameplay!
    if (this.paused && this.pauseReason === 'pointerlock' && (t - this.lastLockBreakPauseAt) <= this.escDedupMs) {
      this.lastEscapeAt = t;
      return 'deduped-pause';
    }

    // Also protect against double-delivered Escape events within the dedup window
    if ((t - this.lastEscapeAt) <= Math.min(40, this.escDedupMs)) {
      return 'deduped';
    }
    this.lastEscapeAt = t;

    if (this.paused) {
      return this.resume({ now: t, canvas, requestLock });
    }
    this.pause('escape', { now: t, exitLock });
    return 'paused';
  }

  /**
   * Handle `document` `pointerlockchange` event.
   */
  onPointerLockChange({ locked, now } = {}) {
    const t = this.now(now);
    const isLocked = Boolean(locked);
    this.pointerLockPending = false;
    this.pointerLocked = isLocked;

    if (isLocked) {
      this.hadPointerLock = true;
      this.unlockedFallback = false;
      this.fallbackReason = '';
      this.needsFocusClick = false;
      this.lookAnchor = null;
      this.draggingLook = false;
      // Arm fire suppression so the click that granted pointer lock can never fire!
      this.armFireGuard(t, true);
      this.pauseCtrl?.onPointerLockChange?.({
        locked: true,
        inGame: this.inGame,
        touch: this.touch,
        modalOpen: this.modalOpen,
        now: t,
      });
      return 'locked';
    }

    // Pointer lock was released (Esc, blur, exitPointerLock, or OS interruption).
    this.clearHeldInputs('pointerlock-lost');
    if (this.inGame && !this.touch && !this.modalOpen && !this.paused && !this.unlockedFallback) {
      this.lastLockBreakPauseAt = t;
      this.pause('pointerlock', { now: t });
      return 'paused';
    }
    return 'unlocked';
  }

  /**
   * Handle `document` `pointerlockerror` or rejected `requestPointerLock()` promise.
   * Automatically engages clean unlocked mouselook fallback so gameplay never locks up!
   */
  onPointerLockError({ now, error = null } = {}) {
    const t = this.now(now);
    this.pointerLocked = false;
    this.pointerLockPending = false;
    this.pointerLockErrors += 1;
    this.needsFocusClick = false;
    this.setUnlockedFallback(true, error?.name || 'pointerlockerror');
    // Keep fire suppressed across the failed-lock click until mouseup + 300ms
    this.armFireGuard(t, true);
    return {
      action: 'fallback-unlocked',
      errors: this.pointerLockErrors,
      reason: this.fallbackReason,
    };
  }

  /**
   * Handle `window.blur` (Cmd+Tab away, clicking another app, or clicking CE Browser chrome).
   */
  onBlur({ now, exitLock } = {}) {
    const t = this.now(now);
    this.windowFocused = false;
    this.needsFocusClick = true;
    this.clearHeldInputs('blur');
    this.armFireGuard(t, true);
    if (this.inGame && !this.modalOpen && !this.paused) {
      this.pause('blur', { now: t, exitLock });
      return 'paused';
    }
    return 'blurred';
  }

  /**
   * Handle `window.focus` (returning to CE Browser via Cmd+Tab or clicking window).
   * Restores canvas focus cleanly WITHOUT synthesizing a click or firing a weapon!
   */
  onWindowFocus({ now, canvas } = {}) {
    const t = this.now(now);
    this.windowFocused = true;
    this.documentHidden = false;
    // Arm 300ms fire guard on window reactivation (does NOT require mouseup if user Cmd+Tabbed
    // cleanly, but still guards against any activation click for 300ms!).
    this.suppressFireUntil = Math.max(this.suppressFireUntil, t + this.fireGuardMs);
    if (this.inGame && !this.paused && !this.modalOpen) {
      this.focusCanvas(canvas);
    }
    return this.mode;
  }

  /**
   * Handle `document` `visibilitychange` event.
   */
  onVisibilityChange({ hidden, now, exitLock } = {}) {
    const t = this.now(now);
    const isHidden = Boolean(hidden);
    this.documentHidden = isHidden;
    if (isHidden) {
      this.needsFocusClick = true;
      this.clearHeldInputs('hidden');
      this.armFireGuard(t, true);
      if (this.inGame && !this.modalOpen && !this.paused) {
        this.pause('hidden', { now: t, exitLock });
        return 'paused';
      }
      return 'hidden';
    }
    this.suppressFireUntil = Math.max(this.suppressFireUntil, t + this.fireGuardMs);
    return 'visible';
  }

  /**
   * Handle keyboard `keydown`: tracks held keys cleanly so blur/pause can zero all of them.
   */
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

  /**
   * Handle mouse/pointer down on the game canvas.
   * STRICTLY guarantees the click that focuses the canvas, resumes play, or acquires
   * pointer lock is absorbed and NEVER fires the player's weapon!
   */
  onCanvasMouseDown({
    button = 0,
    clientX = 0,
    clientY = 0,
    now,
    canvas = null,
    activeElement = null,
    hasFocus = true,
    locked = null,
    requestLock = null,
  } = {}) {
    const t = this.now(now);
    const isLocked = locked !== null ? Boolean(locked) : this.pointerLocked;

    if (!this.inGame || this.modalOpen) {
      return { consumed: false, allowFire: false, action: 'not-in-game' };
    }
    if (this.paused) {
      this.armFireGuard(t, true);
      return { consumed: true, allowFire: false, action: 'paused' };
    }

    const canvasFocused = !canvas || !activeElement || activeElement === canvas;
    const recoveringFocus = !this.windowFocused || !hasFocus || this.needsFocusClick || !canvasFocused;

    // 1. Returning from blur / unfocused canvas: absorb click, focus canvas, acquire lock if desktop.
    if (recoveringFocus) {
      this.windowFocused = true;
      this.needsFocusClick = false;
      this.focusCanvas(canvas);
      this.armFireGuard(t, true);
      if (!this.touch && !isLocked && !this.unlockedFallback && typeof requestLock === 'function') {
        this._attemptPointerLock(requestLock, t);
      }
      return { consumed: true, allowFire: false, action: 'focus-recovered' };
    }

    // 2. Desktop not yet pointer-locked and not in unlocked fallback: absorb click to lock!
    if (!this.touch && !isLocked && !this.unlockedFallback) {
      this.focusCanvas(canvas);
      this.armFireGuard(t, true);
      if (typeof requestLock === 'function') {
        this._attemptPointerLock(requestLock, t);
      }
      return { consumed: true, allowFire: false, action: 'reacquire-lock' };
    }

    // 3. Unlocked mouselook fallback: right-button drag looks smoothly without firing;
    //    left-button honors the 300ms + mouseup fire guard before allowing fire!
    if (!this.touch && this.unlockedFallback) {
      this.focusCanvas(canvas);
      this.lookAnchor = { x: clientX, y: clientY };
      if (button === 2) {
        this.draggingLook = true;
        return { consumed: true, allowFire: false, action: 'unlocked-look-drag' };
      }
    }

    // 4. Inside active fire-guard window or still awaiting mouseup release -> absorb!
    if (this.awaitingMouseUp || t < this.suppressFireUntil) {
      this.awaitingMouseUp = true;
      return { consumed: true, allowFire: false, action: 'fire-suppressed' };
    }

    // 5. All guards clear — weapon fire permitted for primary button.
    this.heldButtons.add(button);
    if (button === 0) {
      return { consumed: false, allowFire: true, action: 'fire' };
    }
    return { consumed: false, allowFire: false, action: 'aux-button' };
  }

  /**
   * Handle mouse/pointer up: unlocks `awaitingMouseUp` so the NEXT click (once
   * `now >= suppressFireUntil`) can fire cleanly.
   */
  onMouseUp({ button = 0 } = {}) {
    this.heldButtons.delete(button);
    if (button === 2) this.draggingLook = false;
    this.awaitingMouseUp = false;
    this.pauseCtrl?.onMouseUp?.();
  }

  /**
   * Compute safe relative look deltas (`{ dx, dy, mode }`) for both native pointer lock
   * and unlocked/drag fallback mode, with spike clamping for WebKit/Chrome warp jumps.
   */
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

  /**
   * Query whether primary weapon firing is currently allowed.
   * Requires ALL invariants: inGame, !paused, !modalOpen, focused, !hidden,
   * !awaitingMouseUp, `now >= suppressFireUntil`, and (locked || touch || unlockedFallback).
   */
  canFire({ now, locked = null } = {}) {
    const t = this.now(now);
    const isLocked = locked !== null ? Boolean(locked) : this.pointerLocked;
    if (!this.isPlaying()) return false;
    if (this.awaitingMouseUp || t < this.suppressFireUntil) return false;
    if (!this.touch && !isLocked && !this.unlockedFallback) return false;
    return true;
  }

  /**
   * Snapshot for diagnostics / HUD / automated verification.
   */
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
