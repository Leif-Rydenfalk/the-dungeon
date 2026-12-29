// Native Trana Playable World & Seed Card Sharing + Co-op 3D Ping Protocol.
// Zero-dependency ES module safe for desktop, mobile, iPadOS, locked iframes, and headless tests.
// Security & protocol invariants:
// - NEVER emits or leaks loopback router URLs (127.x / localhost / [::1] / ce://web/127...).
// - NEVER embeds static secrets, bearer tokens, or private capability grants.
// - Canonical URIs: `ce://trana/groups/the-dungeon` and `https://play.ce-net.com/play-api/dungeon/<code>/`.

export const PUBLIC_DUNGEON_BASE = 'https://play.ce-net.com/play-api/dungeon/';
export const DEFAULT_TRANA_GROUP = 'the-dungeon';
export const CARD_SCHEMA = 'ce.trana.playable-world/v1';

export const PING_KINDS = Object.freeze([
  'beacon',
  'chest',
  'stairs',
  'exit',
  'danger',
  'loot',
  'rally',
]);

const PING_COLORS = Object.freeze({
  beacon: '#78e6ff',
  chest: '#ffcb6b',
  stairs: '#7ef0b5',
  exit: '#64f59d',
  danger: '#ff6652',
  loot: '#ffd56e',
  rally: '#c9a6ff',
});

const LOOPBACK_ROUTER_RE = /(?:^|\/\/)(?:127\.\d+\.\d+\.\d+|localhost|\[::1\]|0\.0\.0\.0)(?::\d+)?(?:\/|$)|^ce:\/\/web\/(?:127\.|localhost|\[::1\])/i;
const SECRET_PARAM_RE = /^(?:token|grant|x-trana-grant|key|api_key|apikey|secret|password|auth|authorization|bearer)$/i;

const clamp = (v, lo, hi) => (Number.isFinite(v) ? (v < lo ? lo : v > hi ? hi : v) : lo);
const roundTo = (v, places = 2) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  const f = 10 ** places;
  return Math.round(n * f) / f;
};

function cleanText(v, fallback = '', maxLen = 80) {
  if (v === null || v === undefined) return fallback;
  const s = String(v).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!s) return fallback;
  return s.length > maxLen ? s.slice(0, maxLen).trim() : s;
}

function cleanSlug(v, fallback = DEFAULT_TRANA_GROUP) {
  const s = String(v ?? '').toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 48);
  return s || fallback;
}

function cleanRoomCode(v) {
  const raw = String(v ?? '').replace(/\s+/g, '').trim();
  const digits = raw.match(/^(\d{6})$/)?.[1];
  if (digits) return digits;
  return raw.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24);
}

function formatPrettyCode(code) {
  return /^\d{6}$/.test(code) ? `${code.slice(0, 3)} ${code.slice(3)}` : code;
}

function cleanPos3(pos) {
  if (!Array.isArray(pos) || pos.length < 3) return [0, 0, 0];
  return [
    clamp(roundTo(pos[0], 2), -1e5, 1e5),
    clamp(roundTo(pos[1], 2), -1e5, 1e5),
    clamp(roundTo(pos[2], 2), -1e5, 1e5),
  ];
}

/**
 * Canonicalizes a public playable join URL for The Dungeon.
 * Strictly strips loopback/internal router addresses (`127.x`, `localhost`, `[::1]`, etc.)
 * and secret-bearing query parameters, defaulting to `https://play.ce-net.com/play-api/dungeon/<code>/`.
 */
export function buildPublicJoinUrl(roomCode = '', origin = '') {
  const code = cleanRoomCode(roomCode);
  let base = PUBLIC_DUNGEON_BASE;

  if (typeof origin === 'string' && origin.trim()) {
    const raw = origin.trim();
    if (!LOOPBACK_ROUTER_RE.test(raw)) {
      try {
        const u = new URL(raw);
        if ((u.protocol === 'https:' || u.protocol === 'http:') && !LOOPBACK_ROUTER_RE.test(u.host)) {
          // Strip credentials and any sensitive query params.
          u.username = '';
          u.password = '';
          u.hash = '';
          for (const k of [...u.searchParams.keys()]) {
            if (SECRET_PARAM_RE.test(k)) u.searchParams.delete(k);
          }
          const pathNoCode = u.pathname.replace(/\/\d{6}\/?$/, '/');
          if (pathNoCode === '/' || pathNoCode === '') {
            base = `${u.origin}/play-api/dungeon/`;
          } else if (/\/play-api\/dungeon\/?$/i.test(pathNoCode)) {
            base = `${u.origin}${pathNoCode.endsWith('/') ? pathNoCode : pathNoCode + '/'}`;
          } else {
            base = `${u.origin}${pathNoCode.endsWith('/') ? pathNoCode : pathNoCode + '/'}`;
          }
        }
      } catch {
        base = PUBLIC_DUNGEON_BASE;
      }
    }
  }

  // Final fail-closed guard against any loopback router leak.
  if (LOOPBACK_ROUTER_RE.test(base)) base = PUBLIC_DUNGEON_BASE;
  return code ? `${base}${encodeURIComponent(code)}/` : base;
}

/**
 * Builds a canonical, secret-free Trana Playable World & Seed Card.
 * @param {object} params
 */
export function buildSeedCard({
  roomCode = '',
  seed = '0',
  mode = 'dream',
  depthM,
  roomName = 'Dungeon Chamber',
  playerName = 'Explorer',
  pos = [0, 0, 0],
  buildSha = '',
  origin = '',
  groupSlug = DEFAULT_TRANA_GROUP,
  createdAt = '',
} = {}) {
  const code = cleanRoomCode(roomCode);
  const prettyCode = formatPrettyCode(code);
  const cleanSeed = cleanText(seed, '0', 64);
  const isNightmare = mode === true || /nightmare/i.test(String(mode ?? ''));
  const cleanMode = isNightmare ? 'nightmare' : 'dream';
  const modeBadge = isNightmare ? 'Nightmare · Monsters On' : 'Dream · Monsters Off';
  const cleanPos = cleanPos3(pos);
  const resolvedDepth = Number.isFinite(Number(depthM))
    ? roundTo(Number(depthM), 1)
    : roundTo(Math.max(0, -cleanPos[1]), 1);
  const cleanRoom = cleanText(roomName, 'Dungeon Chamber', 80);
  const cleanPlayer = cleanText(playerName, 'Explorer', 32);
  const cleanSha = String(buildSha ?? '').trim().replace(/[^a-fA-F0-9]/g, '').toLowerCase().slice(0, 40);
  const shortSha = cleanSha ? cleanSha.slice(0, 12) : 'dev';
  const slug = cleanSlug(groupSlug, DEFAULT_TRANA_GROUP);
  const tranaUri = `ce://trana/groups/${slug}`;
  const joinUrl = buildPublicJoinUrl(code, origin);
  const externalId = `dungeon-card:${code || 'local'}:${cleanSeed}`;
  const iso = cleanText(createdAt, '', 40) || new Date().toISOString();

  const depthLabel = `${resolvedDepth}m depth`;
  const posLabel = `${cleanPos[0]}, ${cleanPos[1]}, ${cleanPos[2]}`;
  const title = prettyCode
    ? `The Dungeon ${prettyCode} · ${cleanRoom} (${isNightmare ? 'Nightmare' : 'Dream'})`
    : `The Dungeon · ${cleanRoom} (${isNightmare ? 'Nightmare' : 'Dream'})`;

  const lines = [
    `${title}`,
    `Mode: ${modeBadge}`,
    `Explorer: ${cleanPlayer} · Depth: ${depthLabel} · Coords: (${posLabel})`,
    `Seed: ${cleanSeed} · Build: ${shortSha}`,
    `Join: ${joinUrl}`,
    `Trana: ${tranaUri}`,
  ];
  const summary = lines.join('\n');

  const tags = [
    'the-dungeon',
    'playable-world',
    cleanMode,
    ...(code ? [`room-${code}`] : []),
  ];
  const links = [joinUrl, tranaUri];

  return {
    schema: CARD_SCHEMA,
    version: 1,
    kind: 'playable_world',
    externalId,
    external_id: externalId,
    title,
    summary,
    roomCode: code,
    prettyCode,
    seed: cleanSeed,
    mode: cleanMode,
    modeBadge,
    depthM: resolvedDepth,
    roomName: cleanRoom,
    playerName: cleanPlayer,
    pos: cleanPos,
    buildSha: cleanSha,
    shortSha,
    joinUrl,
    tranaGroup: slug,
    tranaUri,
    tags,
    links,
    createdAt: iso,
  };
}

/**
 * Formats a seed card into the exact `trana-blood` v2.2.0 `PostGroupItemApiReq` JSON payload.
 * Leaves `grant_id` empty so caller capability stays strictly in the `X-Trana-Grant` HTTP header.
 */
export function toTranaGroupPostPayload(card, opts = {}) {
  const c = card?.schema === CARD_SCHEMA ? card : buildSeedCard(card || {});
  return {
    grant_id: '',
    external_id: c.externalId,
    kind: cleanText(opts.kind, 'playable_world', 32),
    author: cleanText(opts.author, c.playerName, 64),
    recipient: cleanText(opts.recipient, '', 64),
    title: c.title,
    text: c.summary,
    reply_to: cleanText(opts.replyTo, '', 96),
    media_cid: cleanText(opts.mediaCid, '', 128),
    links: [...c.links],
    tags: [...c.tags],
    source_node: cleanText(opts.sourceNode, 'play-web', 48),
    source_seq: Number.isInteger(opts.sourceSeq) && opts.sourceSeq >= 0 ? opts.sourceSeq : 0,
    at_iso: c.createdAt,
  };
}

/**
 * Safely captures a compact JPEG thumbnail (`<= 640px`, quality `0.75`, timeout-guarded).
 * Always resolves to `Blob | null`; never throws on headless, zero-sized, or tainted canvases.
 */
export async function captureSnapshotBlob(canvas, opts = {}) {
  if (!canvas || typeof canvas !== 'object') return null;
  const srcW = Number(canvas.width) || 0;
  const srcH = Number(canvas.height) || 0;
  if (srcW <= 0 || srcH <= 0) return null;

  const maxDim = clamp(Number(opts.maxDim ?? opts.maxWidth ?? 640), 64, 640);
  const quality = clamp(Number(opts.quality ?? 0.75), 0.1, 0.95);
  const timeoutMs = clamp(Number(opts.timeoutMs ?? 1800), 25, 10000);

  let target = canvas;
  const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
  const tw = Math.max(1, Math.round(srcW * scale));
  const th = Math.max(1, Math.round(srcH * scale));

  if (scale < 1) {
    try {
      let scratch = null;
      if (typeof globalThis.document?.createElement === 'function') {
        scratch = globalThis.document.createElement('canvas');
        scratch.width = tw;
        scratch.height = th;
      } else if (typeof globalThis.OffscreenCanvas === 'function') {
        scratch = new globalThis.OffscreenCanvas(tw, th);
      }
      if (scratch && typeof scratch.getContext === 'function') {
        const ctx = scratch.getContext('2d');
        if (ctx && typeof ctx.drawImage === 'function') {
          ctx.drawImage(canvas, 0, 0, tw, th);
          target = scratch;
        }
      }
    } catch {
      return null;
    }
  }

  return new Promise(resolve => {
    let settled = false;
    const finish = val => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(val || null);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    try {
      if (typeof target.convertToBlob === 'function') {
        Promise.resolve(target.convertToBlob({ type: 'image/jpeg', quality }))
          .then(b => finish(b))
          .catch(() => finish(null));
      } else if (typeof target.toBlob === 'function') {
        target.toBlob(b => finish(b), 'image/jpeg', quality);
      } else {
        finish(null);
      }
    } catch {
      finish(null);
    }
  });
}

let activeToastTimer = null;

/**
 * Displays a crisp, non-blocking, safe-area-aware toast with the shared Seed Card and join link.
 * Safe no-op in headless / non-DOM environments. Never uses innerHTML.
 */
export function showShareToast(card, message = 'Seed Card ready to share', opts = {}) {
  const doc = opts.document ?? globalThis.document;
  if (!doc || !doc.body || typeof doc.createElement !== 'function') return null;
  try {
    const prev = doc.getElementById?.('dd-trana-share-toast');
    if (prev) prev.remove();
    if (activeToastTimer) {
      clearTimeout(activeToastTimer);
      activeToastTimer = null;
    }

    const box = doc.createElement('div');
    box.id = 'dd-trana-share-toast';
    box.setAttribute('role', 'status');
    box.setAttribute('aria-live', 'polite');
    box.style.cssText = [
      'position:fixed',
      'left:50%',
      'bottom:calc(18px + env(safe-area-inset-bottom))',
      'transform:translateX(-50%)',
      'z-index:30',
      'max-width:min(92vw,390px)',
      'width:max-content',
      'padding:12px 15px',
      'border-radius:10px',
      'border:1px solid rgba(120,230,255,0.45)',
      'background:rgba(7,20,24,0.94)',
      'color:#e6f6f8',
      'box-shadow:0 10px 28px rgba(0,0,0,0.55)',
      'font:500 13px/1.38 ui-sans-serif,system-ui,-apple-system,sans-serif',
      'cursor:pointer',
      'pointer-events:auto',
    ].join(';');

    const head = doc.createElement('div');
    head.style.cssText = 'font-weight:700;color:#78e6ff;margin-bottom:3px';
    head.textContent = message;

    const meta = doc.createElement('div');
    meta.style.cssText = 'color:#d7eef1;margin-bottom:3px';
    meta.textContent = `${card.roomName} · ${card.modeBadge} · Seed ${card.seed}`;

    const link = doc.createElement('div');
    link.style.cssText = 'font:600 11.5px/1.3 ui-monospace,monospace;color:#ffc874;word-break:break-all';
    link.textContent = card.joinUrl;

    box.append(head, meta, link);
    box.onclick = () => {
      if (activeToastTimer) { clearTimeout(activeToastTimer); activeToastTimer = null; }
      box.remove();
    };
    doc.body.append(box);
    const durationMs = clamp(Number(opts.toastMs ?? 4500), 500, 15000);
    activeToastTimer = setTimeout(() => {
      activeToastTimer = null;
      try { box.remove(); } catch {}
    }, durationMs);
    return box;
  } catch {
    return null;
  }
}

/**
 * Shares a Playable World Seed Card:
 * 1. If explicit session-scoped `opts.tranaEndpoint` & `opts.tranaGrant` are supplied, posts idempotently
 *    to `POST /api/groups/:slug/post` (`trana-blood` v2.2.0) with `X-Trana-Grant` + `external_id`.
 * 2. Otherwise falls back cleanly to `navigator.share` (iOS/iPadOS/Android) or `navigator.clipboard.writeText`
 *    plus a non-blocking Seed Card toast. Never throws in locked iframes or headless environments.
 */
export async function shareToTrana(cardInput, opts = {}) {
  const card = cardInput?.schema === CARD_SCHEMA ? cardInput : buildSeedCard(cardInput || {});
  const slug = cleanSlug(opts.groupSlug ?? card.tranaGroup, DEFAULT_TRANA_GROUP);
  const nav = opts.navigator !== undefined ? opts.navigator : globalThis.navigator;
  const fetchImpl = opts.fetch !== undefined ? opts.fetch : globalThis.fetch;
  const silent = !!opts.silent;

  let tranaStatus = null;
  let tranaError = null;

  // Lane 1: Explicit session-scoped Trana Headless Feed API (`trana-blood` v2.2.0).
  const endpoint = typeof opts.tranaEndpoint === 'string' ? opts.tranaEndpoint.trim() : '';
  const grant = typeof opts.tranaGrant === 'string' ? opts.tranaGrant.trim() : '';

  if (endpoint && grant && typeof fetchImpl === 'function') {
    const postUrl = `${endpoint.replace(/\/+$/, '')}/api/groups/${encodeURIComponent(slug)}/post`;
    const payload = toTranaGroupPostPayload(card, opts);
    const timeoutMs = clamp(Number(opts.timeoutMs ?? 6000), 100, 30000);
    const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
    try {
      const res = await fetchImpl(postUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Trana-Grant': grant,
        },
        body: JSON.stringify(payload),
        ...(ctrl ? { signal: ctrl.signal } : {}),
      });
      tranaStatus = res?.status ?? 0;
      let data = null;
      try { data = typeof res?.json === 'function' ? await res.json() : null; } catch {}
      if (res && res.ok) {
        if (!silent) {
          showShareToast(
            card,
            data?.deduplicated ? 'Already shared on Trana' : `Shared to ${card.tranaUri}`,
            opts,
          );
        }
        return {
          ok: true,
          channel: 'trana',
          status: tranaStatus,
          externalId: card.externalId,
          deduplicated: !!data?.deduplicated,
          itemId: data?.item?.item_id ?? data?.item_id ?? null,
          card,
          response: data,
        };
      }
      tranaError = data?.error || data?.detail || `HTTP ${tranaStatus}`;
      if (opts.strictTrana) {
        return {
          ok: false,
          channel: 'trana',
          status: tranaStatus,
          error: tranaError,
          externalId: card.externalId,
          card,
          response: data,
        };
      }
    } catch (err) {
      tranaError = err?.message || 'trana-network-error';
      if (opts.strictTrana) {
        return {
          ok: false,
          channel: 'trana',
          status: 0,
          error: tranaError,
          externalId: card.externalId,
          card,
        };
      }
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  // Optional thumbnail capture for Web Share attachments (non-blocking, guarded).
  let snapshotBlob = null;
  if (opts.canvas && opts.includeSnapshot !== false) {
    snapshotBlob = await captureSnapshotBlob(opts.canvas, opts.snapshotOptions);
  }

  // Lane 2: Native Web Share API (iOS / iPadOS / Android / Safari).
  if (nav && typeof nav.share === 'function') {
    const shareData = {
      title: card.title,
      text: card.summary,
      url: card.joinUrl,
    };
    if (snapshotBlob && typeof globalThis.File === 'function' && typeof nav.canShare === 'function') {
      try {
        const file = new globalThis.File([snapshotBlob], `dungeon-${card.roomCode || 'world'}.jpg`, {
          type: 'image/jpeg',
        });
        const withFiles = { ...shareData, files: [file] };
        if (nav.canShare(withFiles)) shareData.files = [file];
      } catch {}
    }
    try {
      await nav.share(shareData);
      if (!silent) showShareToast(card, 'Shared Playable World Card', opts);
      return {
        ok: true,
        channel: 'web-share',
        card,
        hasSnapshot: !!shareData.files,
        ...(tranaStatus !== null ? { tranaStatus } : {}),
        ...(tranaError ? { tranaError } : {}),
      };
    } catch (err) {
      if (err?.name === 'AbortError') {
        return {
          ok: false,
          cancelled: true,
          channel: 'web-share',
          card,
        };
      }
      // Locked iframe or gesture error: fall through cleanly to clipboard.
    }
  }

  // Lane 3: Clipboard API fallback.
  if (nav?.clipboard && typeof nav.clipboard.writeText === 'function') {
    try {
      await nav.clipboard.writeText(card.summary);
      if (!silent) showShareToast(card, 'Seed Card & invite link copied', opts);
      return {
        ok: true,
        channel: 'clipboard',
        copied: true,
        card,
        hasSnapshot: !!snapshotBlob,
        ...(tranaStatus !== null ? { tranaStatus } : {}),
        ...(tranaError ? { tranaError } : {}),
      };
    } catch {
      // Clipboard blocked in sandboxed iframe / headless context: fall through cleanly.
    }
  }

  // Lane 4: Graceful headless / locked-iframe toast-only fallback (never throws).
  if (!silent) showShareToast(card, 'Seed Card ready · copy invite link', opts);
  return {
    ok: true,
    channel: 'card-only',
    copied: false,
    card,
    hasSnapshot: !!snapshotBlob,
    ...(tranaStatus !== null ? { tranaStatus } : {}),
    ...(tranaError ? { tranaError } : {}),
  };
}

// -----------------------------------------------------------------------------
// Co-op 3D Ping Protocol (`encodePing` / `decodePing` / `PingTracker`)
// -----------------------------------------------------------------------------

let pingSeq = 0;

function makePingId(by, at) {
  pingSeq = (pingSeq + 1) & 0xffff;
  const tag = cleanText(by, 'p', 12).toLowerCase().replace(/[^a-z0-9]/g, '') || 'p';
  return `pg-${tag}-${Math.floor(at).toString(36)}-${pingSeq.toString(36)}`;
}

function validPos3(p) {
  return Array.isArray(p) && p.length >= 3
    && Number.isFinite(Number(p[0]))
    && Number.isFinite(Number(p[1]))
    && Number.isFinite(Number(p[2]));
}

/**
 * Encodes a co-op 3D beacon ping into a compact, validated WebSocket wire object.
 * Returns `null` if coordinates are missing or non-finite.
 */
export function encodePing(input) {
  if (!input || typeof input !== 'object') return null;
  const rawPos = input.pos ?? input.p;
  if (!validPos3(rawPos)) return null;

  const rawKind = String(input.kind ?? input.k ?? 'beacon').toLowerCase().trim();
  const kind = PING_KINDS.includes(rawKind) ? rawKind : 'beacon';
  const by = cleanText(input.by ?? input.from, 'Explorer', 24);
  const label = cleanText(input.label ?? input.l, '', 40);
  const at = Number.isFinite(Number(input.createdAt ?? input.at))
    ? Math.floor(Number(input.createdAt ?? input.at))
    : Date.now();
  const id = cleanText(input.id, '', 48) || makePingId(by, at);
  const color = cleanText(input.color ?? input.c, '', 16) || PING_COLORS[kind];

  return {
    t: 'ping',
    id,
    k: kind,
    p: cleanPos3(rawPos),
    by,
    ...(label ? { l: label } : {}),
    c: color,
    at,
  };
}

/**
 * Decodes and validates a wire ping (object or JSON string) into canonical ping state.
 * Returns `null` on malformed or non-finite input; never throws.
 */
export function decodePing(raw, { defaultTtlMs = 20_000, now } = {}) {
  let obj = raw;
  if (typeof raw === 'string') {
    try { obj = JSON.parse(raw); } catch { return null; }
  }
  if (!obj || typeof obj !== 'object') return null;
  if (obj.t !== undefined && obj.t !== 'ping') return null;

  const rawPos = obj.p ?? obj.pos;
  if (!validPos3(rawPos)) return null;

  const rawKind = String(obj.k ?? obj.kind ?? 'beacon').toLowerCase().trim();
  const kind = PING_KINDS.includes(rawKind) ? rawKind : 'beacon';
  const by = cleanText(obj.by ?? obj.from, 'Explorer', 24);
  const label = cleanText(obj.l ?? obj.label, '', 40);
  const ts = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  const createdAt = Number.isFinite(Number(obj.createdAt ?? obj.at))
    ? Number(obj.createdAt ?? obj.at)
    : ts;
  const ttl = clamp(Number(defaultTtlMs), 1000, 120_000);
  const expiresAt = Number.isFinite(Number(obj.expiresAt)) ? Number(obj.expiresAt) : createdAt + ttl;
  const id = cleanText(obj.id, '', 48) || makePingId(by, createdAt);
  const color = cleanText(obj.c ?? obj.color, '', 16) || PING_COLORS[kind];

  return {
    id,
    kind,
    pos: cleanPos3(rawPos),
    by,
    label,
    color,
    createdAt,
    expiresAt,
  };
}

function normalizeAngle(rad) {
  let a = rad;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

/**
 * Manages active 3D co-op beacon pings with:
 * - Hard cap of 16 active pings (oldest evicted first)
 * - 20-second TTL automatic expiry
 * - Per-sender 1 / 1.5s anti-spam rate limiting
 * - Accurate 3D distance, horizontal distance, bearing, and vertical delta (`above` / `below` / `level`)
 */
export class PingTracker {
  constructor({
    maxActive = 16,
    ttlMs = 20_000,
    rateLimitMs = 1500,
    levelThresholdM = 1.75,
  } = {}) {
    this.maxActive = Math.max(1, Math.floor(maxActive));
    this.ttlMs = Math.max(500, Math.floor(ttlMs));
    this.rateLimitMs = Math.max(0, Math.floor(rateLimitMs));
    this.levelThresholdM = Math.max(0.1, Number(levelThresholdM) || 1.75);
    this._pings = [];
    this._lastBySender = new Map();
    this._droppedRateLimited = 0;
    this._totalCreated = 0;
  }

  canPing(by, now = Date.now()) {
    const key = cleanText(by, 'explorer', 24).toLowerCase();
    const last = this._lastBySender.get(key);
    if (last === undefined) return true;
    return now - last >= this.rateLimitMs;
  }

  prune(now = Date.now()) {
    const before = this._pings.length;
    if (!before) return 0;
    let write = 0;
    for (let i = 0; i < before; i++) {
      if (this._pings[i].expiresAt > now) {
        this._pings[write++] = this._pings[i];
      }
    }
    this._pings.length = write;
    return before - write;
  }

  add(pingInput, opts = {}) {
    const now = Number.isFinite(Number(opts.now)) ? Number(opts.now) : Date.now();
    this.prune(now);

    const decoded = decodePing(pingInput, { defaultTtlMs: this.ttlMs, now });
    if (!decoded) {
      return { accepted: false, reason: 'invalid', ping: null, wire: null };
    }

    const senderKey = decoded.by.toLowerCase();
    if (!opts.bypassRateLimit && this.rateLimitMs > 0) {
      const last = this._lastBySender.get(senderKey);
      if (last !== undefined && now - last < this.rateLimitMs) {
        this._droppedRateLimited++;
        return {
          accepted: false,
          reason: 'rate-limited',
          retryAfterMs: Math.ceil(this.rateLimitMs - (now - last)),
          ping: null,
          wire: null,
        };
      }
    }

    this._lastBySender.set(senderKey, now);
    const entry = {
      ...decoded,
      createdAt: now,
      expiresAt: now + this.ttlMs,
    };

    const existingIdx = this._pings.findIndex(p => p.id === entry.id);
    if (existingIdx >= 0) {
      this._pings[existingIdx] = entry;
    } else {
      while (this._pings.length >= this.maxActive) {
        // Evict the oldest ping (earliest createdAt / expiresAt).
        let oldestIdx = 0;
        for (let i = 1; i < this._pings.length; i++) {
          if (this._pings[i].createdAt < this._pings[oldestIdx].createdAt) oldestIdx = i;
        }
        this._pings.splice(oldestIdx, 1);
      }
      this._pings.push(entry);
      this._totalCreated++;
    }

    return {
      accepted: true,
      reason: 'ok',
      ping: entry,
      wire: encodePing(entry),
    };
  }

  active(now = Date.now()) {
    this.prune(now);
    return this._pings.map(p => ({ ...p, pos: [...p.pos] }));
  }

  describeFor(originPos, { yaw = 0, now = Date.now() } = {}) {
    this.prune(now);
    const origin = validPos3(originPos) ? originPos : [0, 0, 0];
    const out = this._pings.map(p => {
      const dx = p.pos[0] - origin[0];
      const dy = p.pos[1] - origin[1];
      const dz = p.pos[2] - origin[2];
      const horizDist = Math.hypot(dx, dz);
      const distance = Math.hypot(dx, dy, dz);
      const verticalRelation = dy > this.levelThresholdM
        ? 'above'
        : dy < -this.levelThresholdM
          ? 'below'
          : 'level';
      const bearingRad = normalizeAngle(Math.atan2(dx, dz) - (Number(yaw) || 0));
      const remainingMs = Math.max(0, p.expiresAt - now);
      return {
        ...p,
        pos: [...p.pos],
        dx: roundTo(dx, 2),
        dy: roundTo(dy, 2),
        dz: roundTo(dz, 2),
        horizDist: roundTo(horizDist, 2),
        distance: roundTo(distance, 2),
        verticalDelta: roundTo(dy, 2),
        verticalRelation,
        bearingRad: roundTo(bearingRad, 4),
        remainingMs,
        ttlFrac: roundTo(remainingMs / this.ttlMs, 3),
      };
    });
    out.sort((a, b) => a.distance - b.distance);
    return out;
  }

  clear() {
    this._pings.length = 0;
    this._lastBySender.clear();
  }

  stats(now = Date.now()) {
    this.prune(now);
    return {
      active: this._pings.length,
      maxActive: this.maxActive,
      ttlMs: this.ttlMs,
      rateLimitMs: this.rateLimitMs,
      droppedRateLimited: this._droppedRateLimited,
      totalCreated: this._totalCreated,
    };
  }
}
