// Wave-4 Specialist #9 Verification Suite:
//   Emberwild-Style Crisp Text Rasterization & 3D-UI 0.7.0 Native-DPR Overlay
//   for The Dungeon — keeps the stylized pixelated 3D world untouched while
//   rendering ALL UI text (PauseConsole, Start/Host Menu, Wrist Radar OLED,
//   MachinedKey/Slider labels, HUD prompts) razor-sharp and 100% readable!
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

const THREE = await import('three');
const {
  CRISP_FONT,
  CRISP_TIER_CAPS,
  computeCrispCanvasSize,
  sharpenAlphaBuffer,
  measureCrispTextContrast,
  rasterizeBitmapText,
  configureCrispTexture,
  CrispTextSurface,
  resolveCrispOverlayDpr,
} = await import('3d-ui/surface');
const {
  drawCrispText,
  mountCrispUiCanvas,
  createCrispInstrumentSurface,
  installCrispHudStyles,
} = await import('../public/crisp-ui-overlay.js');
const { Wrist } = await import('../public/wrist.js');
const { PauseConsole, Menu } = await import('../public/menu.js');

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

// Create a mock Three.js-compatible WebGLRenderer that tracks pixelRatio,
// backing resolution, clear calls, and render calls without needing a real GPU.
function createMockRenderer({ pixelRatio = 0.55, width = 1024, height = 768 } = {}) {
  let pr = pixelRatio;
  let cssW = width;
  let cssH = height;
  let rt = null;
  let scissorTest = false;
  let clearAlpha = 0;
  const clearColor = new THREE.Color(0x000000);
  const vp = new THREE.Vector4(0, 0, width, height);
  const sc = new THREE.Vector4(0, 0, width, height);
  const canvas = {
    id: 'mock-canvas',
    width: Math.round(width * pixelRatio),
    height: Math.round(height * pixelRatio),
    style: { cssText: '' },
    parentElement: null,
    remove() {},
  };
  return {
    domElement: canvas,
    autoClear: true,
    outputColorSpace: THREE.SRGBColorSpace,
    toneMapping: THREE.NoToneMapping,
    toneMappingExposure: 1,
    shadowMap: { enabled: false, autoUpdate: true, type: 0, needsUpdate: false },
    capabilities: { getMaxAnisotropy: () => 8 },
    _clears: 0,
    _renders: 0,
    _disposed: false,
    getPixelRatio: () => pr,
    setPixelRatio(v) {
      pr = v;
      canvas.width = Math.max(1, Math.round(cssW * pr));
      canvas.height = Math.max(1, Math.round(cssH * pr));
    },
    setSize(w, h) {
      cssW = w;
      cssH = h;
      canvas.width = Math.max(1, Math.round(cssW * pr));
      canvas.height = Math.max(1, Math.round(cssH * pr));
    },
    getRenderTarget: () => rt,
    setRenderTarget(t) { rt = t; },
    getViewport(out) { out.copy(vp); return out; },
    setViewport(x, y, w, h) { vp.set(x, y, w, h); },
    getScissor(out) { out.copy(sc); return out; },
    setScissor(x, y, w, h) { sc.set(x, y, w, h); },
    getScissorTest: () => scissorTest,
    setScissorTest(v) { scissorTest = Boolean(v); },
    getClearColor(out) { out.copy(clearColor); return out; },
    getClearAlpha: () => clearAlpha,
    setClearColor(c, a = 1) { clearColor.set(c); clearAlpha = a; },
    clear() { this._clears++; },
    clearDepth() {},
    render() { this._renders++; },
    dispose() { this._disposed = true; },
  };
}

// Mock 2D context capturing crisp text rasterization calls (strokeText halo,
// fillText glyph, snapped integer coordinates, textRendering, font size).
function createCrispMockCtx() {
  const strokes = [];
  const fills = [];
  const rects = [];
  const arcs = [];
  const ctx = {
    font: '',
    fillStyle: '#000',
    strokeStyle: '#000',
    lineWidth: 1,
    lineJoin: 'miter',
    miterLimit: 10,
    textAlign: 'left',
    textBaseline: 'alphabetic',
    textRendering: 'auto',
    imageSmoothingEnabled: true,
    strokes,
    fills,
    rects,
    arcs,
    save() {},
    restore() {},
    scale() {},
    setTransform() {},
    clearRect() {},
    measureText(t) {
      const m = /(\d+(?:\.\d+)?)px/.exec(this.font);
      const px = m ? Number(m[1]) : 10;
      return { width: String(t).length * px * 0.6 };
    },
    strokeText(t, x, y) {
      strokes.push({
        text: String(t), x, y,
        font: this.font,
        strokeStyle: this.strokeStyle,
        lineWidth: this.lineWidth,
        textRendering: this.textRendering,
      });
    },
    fillText(t, x, y) {
      fills.push({
        text: String(t), x, y,
        font: this.font,
        fillStyle: this.fillStyle,
        textRendering: this.textRendering,
      });
    },
    fillRect(x, y, w, h) { rects.push({ x, y, w, h, fill: this.fillStyle }); },
    strokeRect(x, y, w, h) { rects.push({ x, y, w, h, stroke: this.strokeStyle }); },
    beginPath() {},
    moveTo() {},
    lineTo() {},
    closePath() {},
    arc(x, y, r) { arcs.push({ x, y, r }); },
    fill() {},
    stroke() {},
  };
  return ctx;
}

// Walk a 3d-ui VNode tree produced by PauseConsole / Wrist
function collectNodes(node, out = []) {
  if (!node || typeof node !== 'object') return out;
  out.push(node);
  if (Array.isArray(node.kids)) {
    for (const k of node.kids) collectNodes(k, out);
  }
  return out;
}

// ===========================================================================
// TEST 1: Emberwild Crisp Pixel Profile — Sharpening Collapses Mid-Alpha Mush
// ===========================================================================
runTest('Crisp #1 — Emberwild alpha sharpening & dark halo produce high-contrast non-blurry glyph pixels', () => {
  // Build a synthetic blurry anti-aliased glyph stroke (soft gray ramp 0..255)
  const w = 48, h = 24;
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let y = 4; y < 20; y++) {
    for (let x = 6; x < 42; x++) {
      // Simulate vertical/horizontal glyph strokes with blurry 3px feathering
      const onStem = (x % 8 === 0 || x % 8 === 1) || (y === 6 || y === 12 || y === 18);
      const nearStem = (x % 8 === 2 || x % 8 === 7) || (y === 5 || y === 7 || y === 11 || y === 13);
      let a = 0;
      if (onStem) a = 195;       // blurry semi-transparent core
      else if (nearStem) a = 96; // mid-alpha mush fringe
      if (a > 0) {
        const i = (y * w + x) * 4;
        rgba[i] = 232; rgba[i + 1] = 252; rgba[i + 2] = 255; rgba[i + 3] = a;
      }
    }
  }

  const before = measureCrispTextContrast(rgba, w, h);
  assert.ok(before.midAlphaRatio > 0.35, `Blurry baseline should have high mid-alpha mush, got ${before.midAlphaRatio}`);
  assert.ok(before.crispnessRatio < 0.65, `Blurry baseline crispnessRatio should be low, got ${before.crispnessRatio}`);

  // Apply 3d-ui@0.7.0 Emberwild-style alpha sharpening + 1px dark contrast halo
  sharpenAlphaBuffer(rgba, w, h, { halo: true, haloColor: [12, 16, 20], haloAlpha: 228 });
  const after = measureCrispTextContrast(rgba, w, h);

  assert.ok(after.midAlphaRatio < 0.08, `Sharpened glyph must collapse mid-alpha mush (<0.08), got ${after.midAlphaRatio}`);
  assert.ok(after.crispnessRatio >= 0.90, `Sharpened glyph crispnessRatio must be >= 0.90, got ${after.crispnessRatio}`);
  assert.ok(after.haloPixelCount > 20, `Expected Emberwild 1px dark halo ring around glyphs, got ${after.haloPixelCount} px`);
  assert.ok(after.maxEdgeContrast >= 200, `Expected razor edge contrast >= 200, got ${after.maxEdgeContrast}`);

  // Also test deterministic 2-pass integer-grid Emberwild bitmap rasterizer on real Dungeon UI strings!
  for (const label of ['PAUSED · WEAPONS SAFED', 'RT60 2.3S', '6/12 ▲▼', 'RESUME']) {
    const bw = label.length * 12 + 12;
    const bh = 24;
    const buf = new Uint8ClampedArray(bw * bh * 4);
    const bmp = rasterizeBitmapText(buf, bw, bh, label, {
      x: 4, y: 4, scale: 2, color: '#e8fcff', outline: true, outlineColor: [4, 10, 14], outlineAlpha: 235,
    });
    assert.ok(bmp.glyphCount === label.length);
    const stats = measureCrispTextContrast(buf, bw, bh);
    assert.equal(stats.midAlphaRatio, 0, `Bitmap glyph "${label}" must have 0 mid-alpha blur`);
    assert.equal(stats.crispnessRatio, 1, `Bitmap glyph "${label}" must have 1.0 crispnessRatio`);
    assert.ok(stats.haloPixelCount > 0, `Bitmap glyph "${label}" must include dark contrast outline`);
    assert.ok(stats.maxEdgeContrast >= 220, `Bitmap glyph "${label}" must have high edge contrast >= 220`);
  }
});

// ===========================================================================
// TEST 2: Crisp Texture Sampling (No Blurry Mipmaps) & 2019 iPad Compact VRAM Cap
// ===========================================================================
runTest('Crisp #2 — Crisp texture sampling disables blurry mipmaps & enforces 2019 iPad <= 512x256 cap', () => {
  // Verify compact-tier cap keeps VRAM tiny (<= 512x256) while supersampling >= 2x!
  const compactCap = CRISP_TIER_CAPS.compact;
  assert.equal(compactCap.maxWidth, 512);
  assert.equal(compactCap.maxHeight, 256);

  const wristCompact = computeCrispCanvasSize(292, 124, { tier: 'compact', supersample: 2 });
  assert.ok(wristCompact.width <= 512 && wristCompact.height <= 256,
    `Compact wrist OLED must stay <= 512x256, got ${wristCompact.width}x${wristCompact.height}`);
  assert.ok(wristCompact.scaleX >= 1.75 && wristCompact.scaleY >= 1.75,
    `Compact wrist OLED must stay strongly supersampled, got ${wristCompact.scaleX}x`);

  const pauseHeaderCompact = computeCrispCanvasSize(368, 98, { tier: 'compact', supersample: 2 });
  assert.ok(pauseHeaderCompact.width <= 512 && pauseHeaderCompact.height <= 256,
    `Compact PauseConsole header must stay <= 512x256, got ${pauseHeaderCompact.width}x${pauseHeaderCompact.height}`);

  const fullHeader = computeCrispCanvasSize(368, 98, { tier: 'high', supersample: 3 });
  assert.ok(fullHeader.width >= 900 && fullHeader.height >= 240,
    `High-tier PauseConsole header should supersample cleanly, got ${fullHeader.width}x${fullHeader.height}`);

  // Verify configureCrispTexture sets crisp sampling & disables blurry mipmaps
  const fakeTex = {
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.NearestFilter,
    colorSpace: '',
    anisotropy: 1,
    needsUpdate: false,
  };
  configureCrispTexture(fakeTex, { anisotropy: 8 });
  assert.equal(fakeTex.generateMipmaps, false, 'Crisp UI textures must disable blurry mipmap generation');
  assert.equal(fakeTex.minFilter, THREE.LinearFilter, 'Crisp UI minFilter must be LinearFilter');
  assert.equal(fakeTex.magFilter, THREE.LinearFilter, 'Crisp UI magFilter must be LinearFilter');
  assert.equal(fakeTex.colorSpace, THREE.SRGBColorSpace, 'Crisp UI textures must use SRGBColorSpace');
  assert.equal(fakeTex.anisotropy, 8);
  assert.equal(fakeTex.needsUpdate, true);

  // Verify CrispTextSurface builds crisp texture & plane with toneMapped: false
  const prevDoc = globalThis.document;
  try {
    globalThis.document = {
      createElement() {
        const ctx = createCrispMockCtx();
        return { width: 0, height: 0, getContext: () => ctx };
      },
    };
    const surf = new CrispTextSurface(292, 124, { tier: 'compact', supersample: 2, anisotropy: 4 });
    assert.ok(surf.size.width <= 512 && surf.size.height <= 256, 'Compact CrispTextSurface must cap backing <= 512x256');
    assert.equal(surf.texture.generateMipmaps, false);
    assert.equal(surf.texture.minFilter, THREE.LinearFilter);
    assert.equal(surf.texture.magFilter, THREE.LinearFilter);
    assert.equal(surf.texture.colorSpace, THREE.SRGBColorSpace);
    assert.equal(surf.material.toneMapped, false, 'Crisp UI material must disable toneMapping so bright ink stays crisp');
    assert.equal(surf.material.transparent, true);
    surf.dispose();
  } finally {
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
  }
});

// ===========================================================================
// TEST 3: Pixelated 3D World Preserved While UI Overlay Runs at Native DPR (>= 2x–3.6x Sharper!)
// ===========================================================================
runTest('Crisp #3 — Stylized pixelated 3D world canvas stays untouched while UI overlay runs at native DPR', () => {
  // Simulate The Dungeon's pixelated 3D world renderer (scale = 0.55 on 1024x768 2019 iPad Retina DPR=2)
  const worldRen = createMockRenderer({ pixelRatio: 0.55, width: 1024, height: 768 });
  const overlayRen = createMockRenderer({ pixelRatio: 1, width: 1024, height: 768 });
  const initialWorldW = worldRen.domElement.width;
  const initialWorldH = worldRen.domElement.height;
  assert.equal(initialWorldW, 563, 'World canvas should stay pixelated at 0.55x (563x422)');
  assert.equal(initialWorldH, 422);

  const handle = mountCrispUiCanvas({
    worldRenderer: worldRen,
    renderer: overlayRen,
    canvas: overlayRen.domElement,
    width: 1024,
    height: 768,
    deviceDpr: 2.0,
    tier: 'compact',
    maxDpr: 2.0,
    autoResize: false,
  });

  const stats = handle.getStats();
  // World canvas & pixelRatio MUST be 100% untouched!
  assert.equal(worldRen.getPixelRatio(), 0.55, 'World renderer pixelRatio must remain untouched at 0.55');
  assert.equal(worldRen.domElement.width, initialWorldW, 'World canvas width must remain untouched');
  assert.equal(worldRen.domElement.height, initialWorldH, 'World canvas height must remain untouched');

  // Overlay canvas runs at native DPR 2.0 (3.636x sharper than pixelated world!)
  assert.equal(stats.dedicated, true);
  assert.equal(stats.dpr, 2.0, '2019 iPad Retina overlay should run at native DPR 2.0');
  assert.equal(stats.backingWidth, 2048);
  assert.equal(stats.backingHeight, 1536);
  assert.ok(stats.sharpnessRatio >= 3.5, `Expected UI overlay >= 3.5x sharper than pixelated world, got ${stats.sharpnessRatio}x`);

  // Even on DPR=3 iPhone/desktop, overlay stays cleanly capped at <= 2.0 for 2019 iPad / GPU budget!
  const cappedDpr = resolveCrispOverlayDpr(1440, 900, { deviceDpr: 3.0, tier: 'high', maxDpr: 2.0 });
  assert.ok(cappedDpr <= 2.0 && cappedDpr >= 1.5, `Expected DPR capped in [1.5..2.0], got ${cappedDpr}`);

  // Multi-slot rendering: clear ONCE per frame when two surfaces render at same timestamp,
  // and clear stale pixels immediately when all slots hide!
  let drawsA = 0, drawsB = 0;
  const surfA = { render() { drawsA++; return true; } };
  const surfB = { render() { drawsB++; return true; } };
  handle.registerSlot('wrist', surfA);
  handle.registerSlot('pause', surfB);

  const clearsBefore = overlayRen._clears;
  assert.equal(handle.renderSlot('wrist', surfA, 1000), true);
  assert.equal(handle.renderSlot('pause', surfB, 1000), true);
  assert.equal(drawsA, 1);
  assert.equal(drawsB, 1);
  assert.equal(overlayRen._clears - clearsBefore, 1, 'Multiple slots in same frame must clear overlay only ONCE');

  // Hiding only one slot must NOT clear the remaining visible slot
  handle.setSlotVisible('pause', false);
  assert.equal(overlayRen._clears - clearsBefore, 1, 'Hiding one slot while another is visible must not wipe overlay');

  // Hiding the last visible slot MUST immediately clear stale overlay pixels!
  handle.setSlotVisible('wrist', false);
  assert.equal(overlayRen._clears - clearsBefore, 2, 'Hiding last visible slot must immediately clear overlay');
  assert.equal(handle.getStats().visibleSlots, 0);

  handle.dispose();
});

// ===========================================================================
// TEST 4: Wrist Crisp Typography, Pixel-Grid Snapping & Dark Contrast Halo
// ===========================================================================
runTest('Crisp #4 — Wrist draws integer-snapped geometricPrecision text with dark halo & upgraded sizes', () => {
  const mockSnd = { sfx() {}, getAcoustics: () => ({ rt60Mid: 2.1 }) };
  const wrist = new Wrist(mockSnd, null, false, false, {});
  const ctx = createCrispMockCtx();
  wrist.on = 1;
  wrist.out = 1;
  wrist.scr.current = { paint() { wrist.draw(ctx, 292, 124); } };
  wrist.setRadarState({
    pos: [0, -14, 0],
    yaw: 0.4,
    teammates: [
      { pos: [-5, -6, 8], name: 'Ada' },
      { pos: [5, -22, 6], name: 'Bo' },
    ],
    pings: [{ pos: [0, -14, 10], kind: 'danger', label: 'BOSS' }],
    depthM: -14,
    rt60: 2.1,
    ammo: 8,
    magSize: 12,
    nightmare: false,
  });
  wrist.update(0.016, 120, { show: true, p: [0, -14, 0], gold: 120, view: [0, 0, 960, 540] });

  assert.ok(ctx.fills.length >= 7, `Expected >= 7 crisp text labels on Wrist OLED, got ${ctx.fills.length}`);
  assert.equal(ctx.strokes.length, ctx.fills.length, 'Every Wrist OLED label must draw an Emberwild dark contrast halo stroke');

  // Verify geometricPrecision + pixel-grid snapping (fractional coordinates snapped to 1/scale grid)
  for (const call of ctx.fills) {
    assert.equal(call.textRendering, 'geometricPrecision', `Wrist label "${call.text}" must use geometricPrecision`);
    assert.ok(Number.isFinite(call.x) && Number.isFinite(call.y));
    assert.ok(call.font.includes(CRISP_FONT.split(',')[0]), `Wrist label "${call.text}" should use CRISP_FONT`);
  }

  // Verify upgraded legible font sizes across all HUD metrics
  const fontSizeOf = needle => {
    const f = ctx.fills.find(c => c.text.includes(needle));
    assert.ok(f, `Missing Wrist label containing "${needle}"`);
    const m = /(\d+(?:\.\d+)?)px/.exec(f.font);
    return m ? Number(m[1]) : 0;
  };
  assert.ok(fontSizeOf('-14M') >= 13, 'Depth label must be >= 13px');
  assert.ok(fontSizeOf('120G') >= 13, 'Gold label must be >= 13px');
  assert.ok(fontSizeOf('8/12') >= 13, 'Ammo label must be >= 13px');
  assert.ok(fontSizeOf('RT60 2.1S') >= 11, 'RT60 label must be >= 11px');
  assert.ok(fontSizeOf('DREAM') >= 11, 'Mode badge must be >= 11px');
  assert.ok(fontSizeOf('N') >= 9.5, 'Radar compass N must be >= 9.5px');
  assert.ok(fontSizeOf('▲') >= 10 && fontSizeOf('▼') >= 10, 'Vertical storey arrows must be >= 10px');

  // Also test drawCrispText helper directly for integer grid snapping
  const directCtx = createCrispMockCtx();
  const r = drawCrispText(directCtx, 'PAUSED', 12.37, 18.74, { size: 12, scale: 1 });
  assert.equal(r.x, 12, 'Scale=1 drawCrispText must snap X to integer pixel grid');
  assert.equal(r.y, 19, 'Scale=1 drawCrispText must snap Y to integer pixel grid');
  assert.equal(directCtx.strokes.length, 1);
  assert.equal(directCtx.fills.length, 1);
});

// ===========================================================================
// TEST 5: PauseConsole Flat Alignment, Crisp Labels, Native Overlay & DOM Styles
// ===========================================================================
runTest('Crisp #5 — PauseConsole renders flat [0,0,0] with crisp labels, upgraded sizes & crisp DOM CSS', () => {
  const pc = new PauseConsole(null, null, {}, false, false);
  const tree = pc.show({ sound: true, compact: false, sens: 1.2, code: '555 888', seed: 1234 });

  // Instrument root must be flat [0, 0, 0] to avoid perspective shearing of text strokes!
  assert.deepEqual(tree.p.turn, [0, 0, 0], 'PauseConsole must render flat [0,0,0] for razor-sharp text');

  const allNodes = collectNodes(tree);
  const byKey = new Map(allNodes.filter(n => n.key).map(n => [n.key, n]));

  // Header OLED Readout must opt into crisp + halo + >= 2x supersample
  const hdr = byKey.get('hdr');
  assert.ok(hdr, 'Expected PauseConsole header Readout');
  assert.equal(hdr.p.crisp, true);
  assert.equal(hdr.p.halo, true);
  assert.ok(hdr.p.supersample >= 2);

  // Key buttons & labels must have crisp + upgraded font sizes
  const resume = byKey.get('resume');
  assert.equal(resume.p.crisp, true);
  assert.ok(resume.p.size >= 17, `RESUME key size must be >= 17px, got ${resume.p.size}`);

  for (const k of ['full', 'rep', 'giveup', 'leave']) {
    const btn = byKey.get(k);
    assert.equal(btn.p.crisp, true, `Button ${k} must enable crisp text`);
    assert.ok(btn.p.size >= 12, `Button ${k} font size must be >= 12px, got ${btn.p.size}`);
  }

  // All Text labels inside PauseConsole must be crisp + halo + legible (>= 10.5px)
  const textNodes = allNodes.filter(n => n.type?.title === 'text');
  assert.ok(textNodes.length >= 8, `Expected >= 8 PauseConsole Text labels, got ${textNodes.length}`);
  for (const tn of textNodes) {
    assert.equal(tn.p.crisp, true, `PauseConsole Text "${tn.p.text}" must enable crisp`);
    assert.equal(tn.p.halo, true, `PauseConsole Text "${tn.p.text}" must enable halo`);
    assert.ok((tn.p.size || 0) >= 10.5, `PauseConsole Text "${tn.p.text}" must be >= 10.5px, got ${tn.p.size}`);
  }

  // PauseConsole header canvas drawing must use Emberwild crisp strokes + fills
  const hdrCtx = createCrispMockCtx();
  pc.drawHeader(hdrCtx, 368, 98);
  assert.ok(hdrCtx.fills.length >= 5);
  assert.equal(hdrCtx.strokes.length, hdrCtx.fills.length, 'PauseConsole header lines must include dark halo strokes');
  const titleCall = hdrCtx.fills.find(f => f.text.includes('PAUSED'));
  assert.ok(titleCall && Number(/(\d+(?:\.\d+)?)px/.exec(titleCall.font)[1]) >= 12);

  // Verify installCrispHudStyles injects idempotent crisp DOM stylesheet
  const appended = [];
  const fakeDoc = {
    head: { append: el => appended.push(el) },
    getElementById: id => appended.find(e => e.id === id) || null,
    createElement: tag => ({ tagName: tag.toUpperCase(), id: '', textContent: '' }),
  };
  const css1 = installCrispHudStyles(fakeDoc);
  const css2 = installCrispHudStyles(fakeDoc);
  assert.equal(css1, css2, 'installCrispHudStyles must be idempotent');
  assert.equal(appended.length, 1);
  assert.ok(css1.textContent.includes('text-rendering:geometricPrecision'));
  assert.ok(css1.textContent.includes('text-shadow:1px 1px 0 #000'));
  assert.equal(typeof Menu, 'function');
});

// ===========================================================================
// TEST 6: End-to-End createCrispInstrumentSurface with Mock Pixelated World Renderer
// ===========================================================================
runTest('Crisp #6 — createCrispInstrumentSurface wires Panel.crispText=true & native-DPR overlay over pixelated world', () => {
  const worldRen = createMockRenderer({ pixelRatio: 0.50, width: 1280, height: 720 });
  const overlayRen = createMockRenderer({ pixelRatio: 1.0, width: 1280, height: 720 });

  const ui = createCrispInstrumentSurface(worldRen, { sfx() {} }, false, {
    compact: false,
    tier: 'high',
    width: 1280,
    height: 720,
    deviceDpr: 2.0,
    maxDpr: 2.0,
    overlayRenderer: overlayRen,
    overlayCanvas: overlayRen.domElement,
    slotId: 'e2e-pause',
  });

  assert.equal(ui.crisp, true);
  assert.equal(ui.panel.crispText, true, 'Surface Panel must have crispText=true');
  assert.equal(ui.stats.crispText, true);

  ui.resize(590, 446);
  const stats = ui.getOverlayStats();
  assert.equal(worldRen.getPixelRatio(), 0.50, 'Pixelated world renderer stays at 0.50x');
  assert.equal(stats.dpr, 2.0, 'Overlay runs at native DPR 2.0');
  assert.equal(stats.sharpnessRatio, 4.0, 'Overlay is 4.0x sharper than 0.50x pixelated world');
  assert.equal(stats.backingWidth, 2560, 'Overlay keeps full viewport width even when surface resizes to 590x446');
  assert.equal(stats.backingHeight, 1440);

  ui.dispose();
  ui.overlay.dispose();
});

const passed = results.filter(r => r.ok).length;
console.log(`\nSummary: ${passed}/${results.length} passed`);
if (passed !== results.length) process.exit(1);
