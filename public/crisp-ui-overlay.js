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
  const width = Math.max(1, Number(opts.width ?? win?.innerWidth ?? 960));
  const height = Math.max(1, Number(opts.height ?? win?.innerHeight ?? 540));
  const maxDpr = Math.min(2.0, Math.max(1.0, Number(opts.maxDpr ?? 2.0)));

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
    antialias: opts.antialias !== false,
    crispText: true,
    preferDedicatedWebGL: opts.preferDedicatedWebGL !== false,
  });

  const slots = new Map(); // slotId -> { visible, surface }
  let lastFrameNow = NaN;
  let resizeHandler = null;

  function syncSize(w = win?.innerWidth ?? overlay.width, h = win?.innerHeight ?? overlay.height, deviceDpr = opts.deviceDpr ?? win?.devicePixelRatio ?? 1) {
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

  function registerSlot(slotId, surface) {
    slots.set(slotId, { visible: false, surface });
  }

  function setSlotVisible(slotId, visible) {
    const entry = slots.get(slotId);
    if (!entry) return;
    const next = Boolean(visible);
    if (entry.visible === next) return;
    entry.visible = next;
    if (!next && !hasAnyVisibleSlot() && overlay._hasPixels) {
      overlay.clear();
      lastFrameNow = NaN;
    }
  }

  function unregisterSlot(slotId) {
    slots.delete(slotId);
    if (!hasAnyVisibleSlot() && overlay._hasPixels) {
      overlay.clear();
      lastFrameNow = NaN;
    }
  }

  function renderSlot(slotId, surface, nowMs, renderOpts = {}) {
    if (overlay.disposed || !surface) return false;
    const entry = slots.get(slotId);
    if (entry) entry.visible = true;
    else slots.set(slotId, { visible: true, surface });

    const firstInFrame = nowMs !== lastFrameNow;
    lastFrameNow = nowMs;
    const seconds = Number.isFinite(nowMs) ? nowMs / 1000 : 0;
    return renderCrispOverlay(overlay, [{ surface, ...renderOpts }], seconds, {
      clear: firstInFrame,
    });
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
    clear: () => { overlay.clear(); lastFrameNow = NaN; },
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
    maxDpr: opts.maxDpr ?? 2.0,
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
    maxDpr: opts.maxDpr ?? 2.0,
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
    onDemand: opts.onDemand === true,
    shadows: profile.shadows && !weak,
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
        const dpr = resolveCrispOverlayDpr(w, h, { tier: resolvedTier, maxDpr: opts.maxDpr ?? 2.0 });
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
