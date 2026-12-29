// Native-DPR 3D-UI overlay compositor & Emberwild-style crisp text raster helper
// for The Dungeon. Built strictly on top of upstream 3d-ui@0.7.0 (zero code duplication).
//
// Keeps the 3D dungeon world canvas (#c) untouched at its stylized pixelated scale
// while rendering 3d-ui consoles (PauseConsole, Wrist, Deck), OLED readouts, and
// HUD/menu typography razor-sharp at native display DPR (capped <= 2.0 for 2019 iPad).
import {
  createSurface,
  createCrispOverlayRenderer,
  renderCrispOverlay,
  resolveCrispOverlayDpr,
  drawCrispText as upstreamDrawCrispText,
  configureCrispTexture,
  computeCrispCanvasSize,
  sharpenAlphaBuffer,
  measureCrispTextContrast,
  rasterizeBitmapText,
  CRISP_FONT,
} from '3d-ui/surface';
import { environment } from '3d-ui/environment';
import { detectTier, tierProfile } from '3d-ui/tier';

export {
  CRISP_FONT,
  resolveCrispOverlayDpr,
  configureCrispTexture,
  computeCrispCanvasSize,
  sharpenAlphaBuffer,
  measureCrispTextContrast,
  rasterizeBitmapText,
};

const sharedOverlays = new WeakMap();
let nextSlotSeq = 1;

// Emberwild-style crisp text helper: geometricPrecision + pixel-grid snapping +
// high-contrast dark halo behind light glyphs so text stays legible at any size.
export function drawCrispText(ctx, text, x, y, opts = {}) {
  return upstreamDrawCrispText(ctx, text, x, y, {
    font: CRISP_FONT,
    snap: true,
    halo: true,
    haloColor: 'rgba(4, 10, 14, 0.92)',
    ...opts,
  });
}

// Mounts a dedicated transparent native-DPR 3D-UI overlay canvas above the
// stylized pixelated 3D world canvas (#c) and pause dimming backdrop (#pause-backdrop).
export function mountCrispUiCanvas(opts = {}) {
  const doc = opts.document ?? globalThis.document;
  const win = opts.window ?? globalThis.window ?? globalThis;
  const worldRenderer = opts.worldRenderer || null;
  const worldCanvas = opts.worldCanvas || worldRenderer?.domElement || doc?.querySelector?.('#c') || null;
  const insertAfter = opts.insertAfter ?? doc?.querySelector?.('#pause-backdrop') ?? worldCanvas ?? null;
  const tier = opts.tier || (opts.compact ? 'compact' : opts.weak ? 'standard' : detectTier());
  const isLight = Boolean(opts.compact || opts.weak || tier === 'compact');
  const width = Math.max(1, Number(opts.width ?? win?.innerWidth ?? 960));
  const height = Math.max(1, Number(opts.height ?? win?.innerHeight ?? 540));
  const maxDpr = Math.min(2.0, Math.max(1.0, Number(opts.maxDpr ?? 1.5)));
  const preferDedicatedWebGL = opts.preferDedicatedWebGL !== undefined
    ? Boolean(opts.preferDedicatedWebGL)
    : !isLight;
  const antialias = opts.antialias !== undefined
    ? Boolean(opts.antialias)
    : !isLight;

  const overlay = createCrispOverlayRenderer({
    worldRenderer,
    worldCanvas,
    canvas: opts.canvas || null,
    renderer: opts.renderer || null,
    insertAfter,
    container: opts.container || doc?.body || null,
    id: opts.id || 'crisp-ui-overlay',
    zIndex: opts.zIndex ?? 6,
    tier,
    width,
    height,
    deviceDpr: opts.deviceDpr ?? win?.devicePixelRatio ?? 1,
    maxDpr,
    antialias,
    crispText: true,
    preferDedicatedWebGL,
  });

  if (overlay.dedicated && overlay.canvas && !opts.canvas) {
    overlay.canvas.hidden = true;
  }

  const slots = new Map(); // slotId -> { visible, surface, renderedOnce, lastRect, lastClip }
  let lastFrameNow = NaN;
  let clearedThisFrame = false;
  const skippedThisFrame = [];
  let resizeHandler = null;

  function rectDiffers(prev, next) {
    if (!prev && !next) return false;
    if (!prev || !next) return true;
    return Math.abs(prev[0] - next[0]) > 0.5 ||
      Math.abs(prev[1] - next[1]) > 0.5 ||
      Math.abs(prev[2] - next[2]) > 0.5 ||
      Math.abs(prev[3] - next[3]) > 0.5;
  }

  function copyRect(dst, src) {
    if (!src) return null;
    const out = dst || [0, 0, 0, 0];
    out[0] = src[0]; out[1] = src[1]; out[2] = src[2]; out[3] = src[3];
    return out;
  }

  function resetAllRendered() {
    for (const s of slots.values()) s.renderedOnce = false;
  }

  function syncSize(w = win?.innerWidth ?? overlay.width, h = win?.innerHeight ?? overlay.height, deviceDpr = opts.deviceDpr ?? win?.devicePixelRatio ?? 1) {
    resetAllRendered();
    return overlay.resize(w, h, deviceDpr);
  }

  if (typeof win?.addEventListener === 'function' && opts.autoResize !== false) {
    resizeHandler = () => syncSize();
    win.addEventListener('resize', resizeHandler);
  }

  function hasAnyVisibleSlot() {
    for (const s of slots.values()) if (s.visible) return true;
    return false;
  }

  function clearIfEmpty() {
    if (!hasAnyVisibleSlot()) {
      if (overlay._hasPixels) overlay.clear();
      if (overlay.dedicated && overlay.canvas) overlay.canvas.hidden = true;
      resetAllRendered();
      lastFrameNow = NaN;
      clearedThisFrame = false;
      skippedThisFrame.length = 0;
    }
  }

  function registerSlot(slotId, surface) {
    slots.set(slotId, { visible: false, surface, renderedOnce: false, lastRect: null, lastClip: null });
  }

  function setSlotVisible(slotId, visible) {
    const entry = slots.get(slotId);
    if (!entry) return;
    const next = Boolean(visible);
    if (entry.visible === next) return;
    entry.visible = next;
    if (!next) {
      entry.renderedOnce = false;
      clearIfEmpty();
    }
  }

  function unregisterSlot(slotId) {
    slots.delete(slotId);
    clearIfEmpty();
  }

  function renderSlot(slotId, surface, nowMs, renderOpts = {}) {
    if (overlay.disposed || !surface) return false;
    let entry = slots.get(slotId);
    if (!entry) {
      entry = { visible: true, surface, renderedOnce: false, lastRect: null, lastClip: null };
      slots.set(slotId, entry);
    } else {
      entry.visible = true;
      entry.surface = surface;
    }

    if (nowMs !== lastFrameNow) {
      lastFrameNow = nowMs;
      clearedThisFrame = false;
      skippedThisFrame.length = 0;
    }

    const seconds = Number.isFinite(nowMs) ? nowMs / 1000 : 0;
    const rectChanged = rectDiffers(entry.lastRect, renderOpts?.rect) || rectDiffers(entry.lastClip, renderOpts?.clip);
    // Dedicated overlay preserves its previous frame when no WebGL commands run,
    // so only clear & draw when at least one visible panel is dirty/animating/moved.
    // Shared fallback draws over the freshly rendered world framebuffer every frame.
    const forceDraw = Boolean(renderOpts?.force) || !overlay.dedicated || !entry.renderedOnce || rectChanged || clearedThisFrame;
    const drew = renderCrispOverlay(
      overlay,
      [{ surface, ...renderOpts, force: forceDraw }],
      seconds,
      { clear: !clearedThisFrame },
    );

    if (drew) {
      entry.renderedOnce = true;
      entry.lastRect = copyRect(entry.lastRect, renderOpts?.rect);
      entry.lastClip = copyRect(entry.lastClip, renderOpts?.clip);
      if (overlay.dedicated && overlay.canvas && overlay.canvas.hidden) {
        overlay.canvas.hidden = false;
      }
      if (!clearedThisFrame) {
        clearedThisFrame = true;
        // If a sibling slot was skipped earlier in this frame before we cleared,
        // re-composite it onto the freshly cleared dedicated overlay.
        if (skippedThisFrame.length) {
          for (let i = 0; i < skippedThisFrame.length; i++) {
            const prev = skippedThisFrame[i];
            if (!prev.entry.visible || !prev.entry.surface) continue;
            renderCrispOverlay(
              overlay,
              [{ surface: prev.entry.surface, ...prev.renderOpts, force: true }],
              seconds,
              { clear: false },
            );
            prev.entry.renderedOnce = true;
          }
          skippedThisFrame.length = 0;
        }
      }
    } else if (!clearedThisFrame && overlay.dedicated) {
      skippedThisFrame.push({ entry, renderOpts });
    }
    return drew;
  }

  function getStats() {
    const base = overlay.getStats();
    let visibleSlots = 0;
    for (const s of slots.values()) if (s.visible) visibleSlots++;
    return {
      ...base,
      registeredSlots: slots.size,
      visibleSlots,
    };
  }

  function dispose() {
    if (resizeHandler && typeof win?.removeEventListener === 'function') {
      win.removeEventListener('resize', resizeHandler);
      resizeHandler = null;
    }
    slots.clear();
    overlay.dispose();
  }

  const handle = {
    overlay,
    get canvas() { return overlay.canvas; },
    get renderer() { return overlay.renderer; },
    get dpr() { return overlay.dpr; },
    get dedicated() { return overlay.dedicated; },
    get mode() { return overlay.mode; },
    resize: syncSize,
    clear: () => { overlay.clear(); resetAllRendered(); lastFrameNow = NaN; clearedThisFrame = false; skippedThisFrame.length = 0; },
    registerSlot,
    setSlotVisible,
    unregisterSlot,
    renderSlot,
    getStats,
    dispose,
  };

  if (win && typeof win === 'object') {
    try {
      win.__ddCrispUi = {
        handle,
        getStats,
      };
    } catch {}
  }

  return handle;
}

// Returns ONE shared native-DPR crisp overlay per world renderer so Wrist and
// PauseConsole share a single lightweight WebGL context (safe on 2019 iPad!).
export function getSharedCrispOverlay(worldRen, opts = {}) {
  if (!worldRen || typeof worldRen !== 'object') return null;
  let handle = sharedOverlays.get(worldRen);
  if (handle && !handle.overlay.disposed) return handle;
  handle = mountCrispUiCanvas({
    worldRenderer: worldRen,
    worldCanvas: worldRen.domElement || null,
    compact: opts.compact,
    weak: opts.weak,
    tier: opts.tier,
    width: opts.width,
    height: opts.height,
    deviceDpr: opts.deviceDpr,
    maxDpr: opts.maxDpr ?? 1.5,
    zIndex: opts.zIndex ?? 6,
    renderer: opts.overlayRenderer || null,
    canvas: opts.overlayCanvas || null,
    preferDedicatedWebGL: opts.preferDedicatedWebGL,
  });
  sharedOverlays.set(worldRen, handle);
  return handle;
}

// Drop-in crisp replacement for instrumentSurface() using 3d-ui@0.7.0 crisp text
// planes and the shared native-DPR overlay renderer.
export function createCrispInstrumentSurface(worldRen, snd, weak, opts = {}) {
  const compact = Boolean(opts.compact);
  const resolvedTier = opts.tier || (compact ? 'compact' : weak ? 'standard' : 'high');
  const profile = tierProfile(resolvedTier);
  const overlayHandle = opts.useOverlay === false ? null : getSharedCrispOverlay(worldRen, {
    compact,
    weak,
    tier: resolvedTier,
    width: opts.width,
    height: opts.height,
    deviceDpr: opts.deviceDpr,
    maxDpr: opts.maxDpr ?? 1.5,
    overlayRenderer: opts.overlayRenderer,
    overlayCanvas: opts.overlayCanvas,
    preferDedicatedWebGL: opts.preferDedicatedWebGL,
  });
  const targetRen = overlayHandle?.renderer || worldRen || null;
  const cues = {
    down: ['key', opts.down ?? 0.8],
    clack: ['key', 1],
    rocker: ['key', 0.75],
    up: ['keyup', opts.up ?? 0.55],
    touch: ['tick', 0.5],
    dead: ['no', 0.5],
    detent: ['tick', 0.45],
    turn: ['tick', 0.22],
  };

  let env = null;
  if (targetRen) {
    try { env = environment(targetRen, { compact: resolvedTier === 'compact' }); } catch {}
  }

  const ui = createSurface(targetRen, {
    tier: resolvedTier,
    env,
    screenDim: 0.04,
    light: [-0.85, 0.45, 0.64],
    direct: opts.direct !== false,
    onDemand: opts.onDemand !== false,
    shadows: opts.shadows === true,
    motion: true,
    quality: profile.quality,
    crispText: opts.crispText !== false,
    crispOptions: {
      halo: true,
      sharpen: true,
      supersample: compact ? 2 : 3,
      ...(opts.crispOptions || {}),
    },
    sound: {
      play(event, gain = 1) {
        const cue = cues[event];
        if (cue) snd?.sfx?.(cue[0], cue[1] * gain);
      },
    },
  });

  const slotId = `${opts.slotId || 'ui'}-${nextSlotSeq++}`;
  overlayHandle?.registerSlot(slotId, ui);

  return {
    ...ui,
    crisp: true,
    overlay: overlayHandle,
    slotId,
    resize(w, h) {
      if (overlayHandle?.dedicated) {
        const winW = globalThis.innerWidth || overlayHandle.overlay.width || w;
        const winH = globalThis.innerHeight || overlayHandle.overlay.height || h;
        overlayHandle.resize(winW, winH);
        ui.resize(w, h, overlayHandle.dpr);
      } else {
        const dpr = resolveCrispOverlayDpr(w, h, { tier: resolvedTier, maxDpr: opts.maxDpr ?? 1.5 });
        ui.resize(w, h, dpr);
      }
    },
    renderOverlay(nowMs, renderOpts) {
      if (overlayHandle) {
        return overlayHandle.renderSlot(slotId, ui, nowMs, renderOpts);
      }
      return ui.render((Number.isFinite(nowMs) ? nowMs : 0) / 1000, renderOpts);
    },
    setVisible(visible) {
      overlayHandle?.setSlotVisible(slotId, visible);
    },
    getOverlayStats() {
      return overlayHandle?.getStats?.() || null;
    },
    dispose() {
      overlayHandle?.unregisterSlot(slotId);
      ui.dispose();
    },
  };
}

// Idempotent Emberwild-style crisp DOM typography stylesheet for prompts,
// subtitles, ammo HUD, pause hint, and start/host menus over the pixelated world.
export function installCrispHudStyles(doc = globalThis.document) {
  if (!doc || !doc.head || typeof doc.createElement !== 'function') return null;
  if (typeof doc.getElementById === 'function' && doc.getElementById('dd-crisp-ui-css')) {
    return doc.getElementById('dd-crisp-ui-css');
  }
  const style = doc.createElement('style');
  style.id = 'dd-crisp-ui-css';
  style.textContent = `
    #hud .am,#hud .pr,#hud .hi,#pause-hint,#title,#title button,#title input,#names span,#build,#menu button {
      -webkit-font-smoothing:antialiased;
      -moz-osx-font-smoothing:grayscale;
      text-rendering:geometricPrecision;
      font-variant-numeric:tabular-nums;
    }
    #hud .pr:not(:empty),#hud .hi,#pause-hint,#names span {
      text-shadow:1px 1px 0 #000,-1px 1px 0 #000,1px -1px 0 #000,-1px -1px 0 #000,0 2px 6px rgba(0,0,0,.85);
      letter-spacing:.02em;
    }
    #hud .am {
      text-shadow:1px 1px 0 #000;
      box-shadow:0 2px 10px rgba(0,0,0,.72),inset 0 1px 0 rgba(255,255,255,.12);
    }
    #title #word,#title #party {
      text-shadow:1px 1px 0 rgba(0,0,0,.92);
    }
  `;
  if (typeof doc.head.append === 'function') doc.head.append(style);
  else if (typeof doc.head.appendChild === 'function') doc.head.appendChild(style);
  return style;
}

import { hud } from './blood-hud.js';

const PROMPTS = ['', 'OPEN GATE', 'CLOSE GATE', 'CLIMB LADDER', 'RELOAD', 'SMASH CRATE', 'FLASHLIGHT', 'PING'];
const ACTION_BITS = { open: 1, close: 2, climb: 4, reload: 8, smash: 16, flashlight: 32, ping: 64 };
const PIP_COLORS = ['#244254', '#92fbd1', '#ff995b'];
const ARROWS = ['▼', '', '▲'];
const ICONS = { look: '◉', loot: '◆', chest: '◆', danger: '!', enemy: '!', rally: '⚑', help: '⚑' };
export const pingIcon = kind => ICONS[kind] ?? '◉';

// One transparent Canvas2D per viewport. Render from the existing game tick,
// including while the wrist is lowered. No additional frame loop or GL context.
export function createCrispHudLayer(opts = {}) {
  const doc = opts.document ?? globalThis.document;
  const win = opts.window ?? globalThis.window;
  const canvas = opts.canvas ?? doc.createElement('canvas');
  const c = canvas.getContext('2d');
  if (!c) throw new Error('Canvas2D unavailable for Dungeon HUD');
  canvas.className = 'dd-crisp-hud';
  canvas.setAttribute?.('aria-hidden', 'true');
  Object.assign(canvas.style, { position: 'fixed', pointerEvents: 'none', zIndex: '5' });
  if (!opts.canvas) (opts.container ?? doc.body).appendChild(canvas);

  let width, height, dpr, dirty = true, draws = 0, disposed = false;
  const previous = [];
  const layout = id => hud.bh_layout(id, width, height, dpr);
  function resize(w = opts.width ?? win?.innerWidth, h = opts.height ?? win?.innerHeight,
    device = opts.deviceDpr ?? win?.devicePixelRatio ?? 1, left = 0, top = 0) {
    const scale = hud.bh_hud_dpr(device, opts.compact);
    if (canvas.style.left !== left + 'px') canvas.style.left = left + 'px';
    if (canvas.style.top !== top + 'px') canvas.style.top = top + 'px';
    if (width === w && height === h && dpr === scale) return;
    width = w;
    height = h;
    dpr = scale;
    canvas.width = layout(10);
    canvas.height = hud.bh_layout(10, height, width, dpr);
    canvas.style.width = w + 'px';
    canvas.style.height = h + 'px';
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.imageSmoothingEnabled = false;
    dirty = true;
  }
  const label = (text, x, y, size, color) => drawCrispText(c, text, x, y, {
    color, size, weight: 700, scale: dpr, baseline: 'middle', align: 'center', maxWidth: layout(9),
  });
  function track(i, value) {
    if (previous[i] !== value) {
      previous[i] = value;
      dirty = true;
    }
  }

  // s carries the wrist sample. Discovery and optional prompt bits come from
  // the co-op bridge. Project mutable contacts before testing dirtiness.
  function render(s = {}, now = performance.now(), radar = s, bridge = s, local = null) {
    if (disposed) return false;
    const view = s.view;
    if (view) resize(view[2], view[3], undefined, view[0], view[1]);
    else if (!width) resize();
    const hidden = !!(s.hidden || s.menu || s.shop || local?.dead || local?.lost || doc?.hidden ||
      doc?.querySelector?.('#menu')?.hidden === false || globalThis.__dd?.reports?.up);
    if (canvas.hidden !== hidden) canvas.hidden = hidden;
    if (hidden) return false;

    const mag = s.mag ?? local?.data?.mag?.[local.w] ?? radar.ammo ?? 0;
    const ammoHidden = local?.q?.am?.hidden;
    const cap = ammoHidden ? 0 : s.magSize ?? (local ? hud.bh_mag_capacity(local.w) : radar.magSize ?? 0);
    // Quantize animated HUD values so macOS/iOS doesn't redraw a full-screen Retina canvas at 60Hz:
    // pulse @ 12Hz, reload arc @ 24 steps, banner alpha @ 20 steps, compass x @ 2px.
    const pulseNow = Math.floor(now * 12 / 1000) * (1000 / 12);
    const pulse = hud.bh_low_ammo_pulse(mag, cap, pulseNow);
    const arc = !ammoHidden && s.reloading ? hud.bh_reload_arc_rad(s.reloadProgress) : 0;
    const arcKey = arc > 0 ? Math.max(1, Math.round((arc / (Math.PI * 2)) * 24)) : 0;
    const title = s.chamber ?? bridge.chamber ?? '';
    const alpha = title ? hud.bh_banner_alpha(now - (s.discoveryAt ?? bridge.discoveryAt)) : 0;
    const alphaKey = alpha > 0 ? Math.max(1, Math.round(alpha * 20)) : 0;
    const action = s.prompt?.replace(/^\[E\] /, '') ?? '';
    // Keep native use verbs for chests, shops, levers and sealed doors.
    const bits = action ? ACTION_BITS[action] ?? 0 : s.prompts ?? bridge.prompts ?? 0;
    const code = hud.bh_select_prompt(bits);
    const prompt = PROMPTS[code] || s.prompt || '';
    const p = radar.pings?.[0];
    const pos = radar.pos ?? s.p;
    const count = radar.pingCount ?? radar.pings?.length ?? 0;
    const target = count && p && pos ? p : null;
    let x = 0, arrow = 0, meters = 0;
    if (target) {
      const dx = (p.x ?? p.pos?.[0]) - pos[0], dy = (p.y ?? p.pos?.[1]) - pos[1], dz = (p.z ?? p.pos?.[2]) - pos[2];
      x = hud.bh_snap(hud.bh_compass_screen_x(dx, dz, radar.yaw, width), dpr);
      arrow = hud.bh_compass_vert_arrow(dy);
      meters = hud.bh_snap(hud.bh_compass_dist_m(dx, dy, dz), 1);
    }
    const xKey = target ? Math.round(x / 2) : 0;
    const hasContent = cap > 0 || arc > 0 || alpha > 0 || Boolean(prompt) || Boolean(target);
    if (!hasContent) {
      if (!canvas.hidden) {
        c.clearRect(0, 0, width, height);
        canvas.hidden = true;
      }
      dirty = true;
      return false;
    }
    if (canvas.hidden) {
      canvas.hidden = false;
      dirty = true;
    }
    track(0, mag); track(1, cap); track(2, pulse); track(3, arcKey); track(4, alphaKey);
    track(5, title); track(6, prompt); track(7, xKey); track(8, arrow); track(9, meters);
    track(10, target?.kind); track(11, !!target);
    if (!dirty) return false;
    c.clearRect(0, 0, width, height);
    const cx = layout(0), cy = layout(1);
    const y = layout(5), w = layout(6), h = layout(7);
    c.globalAlpha = pulse;
    for (let i = 0; i < cap; i++) {
      const state = hud.bh_ammo_pip_state(i, mag, cap);
      if (state < 0) break;
      c.fillStyle = PIP_COLORS[state];
      c.fillRect(hud.bh_ammo_pip_x(i, dpr), y, w, h);
    }
    c.globalAlpha = 1;
    if (arc) {
      c.strokeStyle = '#84ecff';
      c.lineWidth = 3;
      c.beginPath();
      c.arc(cx, cy, layout(8), -Math.PI / 2, arc - Math.PI / 2);
      c.stroke();
    }
    if (alpha) {
      c.globalAlpha = alpha;
      label(title, cx, layout(3), 19, '#ffdc9a');
      c.globalAlpha = 1;
    }
    if (prompt) label(prompt, cx, layout(4), 15, '#f7e9c2');
    if (target) label(`${pingIcon(p.kind)} ${meters}m ${ARROWS[arrow + 1]}`, x, layout(2), 14, '#98f4ff');
    dirty = false;
    draws++;
    return true;
  }
  const sync = () => resize();
  if (opts.autoResize !== false) win?.addEventListener?.('resize', sync);
  if (opts.width || opts.autoResize !== false) sync();
  return {
    canvas, resize, render, invalidate() { dirty = true; },
    get dpr() { return dpr; }, get redrawCount() { return draws; },
    dispose() {
      disposed = true;
      win?.removeEventListener?.('resize', sync);
      if (!opts.canvas) canvas.remove();
    },
  };
}
