import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  PUBLIC_DUNGEON_BASE,
  CARD_SCHEMA,
  buildPublicJoinUrl,
  buildSeedCard,
  toTranaGroupPostPayload,
  captureSnapshotBlob,
  shareToTrana,
  encodePing,
  decodePing,
  PingTracker,
} from '../public/trana-share.js';
import { createWave4Bridge, BRIDGE_VERSION } from '../public/wave4-bridge.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

// -----------------------------------------------------------------------------
// 1. Static security & protocol hygiene assertions (zero loopback router leaks,
//    zero hardcoded secrets/tokens in client JS or ce-ci.toml).
// -----------------------------------------------------------------------------
{
  const tranaSrc = fs.readFileSync(path.join(repoRoot, 'public/trana-share.js'), 'utf8');
  const bridgeSrc = fs.readFileSync(path.join(repoRoot, 'public/wave4-bridge.js'), 'utf8');
  const ciToml = fs.readFileSync(path.join(repoRoot, 'ce-ci.toml'), 'utf8');

  // Ensure no static bearer tokens, hardcoded grants, or loopback router literals exist in client JS or ce-ci.toml.
  assert.doesNotMatch(tranaSrc, /g-trana-[a-z0-9-]+|Bearer\s+[A-Za-z0-9._-]{12,}/i);
  assert.doesNotMatch(tranaSrc, /127\.0\.0\.1:7780|localhost:7780/);
  assert.doesNotMatch(bridgeSrc, /127\.0\.0\.1:7780|localhost:7780/);
  assert.doesNotMatch(ciToml, /127\.0\.0\.1:7780|localhost:7780/);

  // Ensure ce-ci.toml wires every Wave-4 check and retains all legacy jobs.
  for (const needle of [
    'test-wave4-gfx-streaming.mjs',
    'test-wave4-physics-netcode.mjs',
    'test-wave4-audio-wrist.mjs',
    'test-wave4-trana-ci.mjs',
    'blood-kernel-ffi-parity',
    'netcode.js',
    'trana-share.js',
    'wave4-bridge.js',
    '[jobs.build]',
    '[jobs.wave4]',
    '[jobs.arm]',
    '[jobs.walk]',
    '[jobs.look]',
    '[jobs.scenes]',
    '[jobs.bundle]',
    '[jobs.designs_pack]',
    '[jobs.trip]',
  ]) {
    assert.ok(ciToml.includes(needle), `ce-ci.toml missing expected entry: ${needle}`);
  }
  console.log('1. Static security & ce-ci.toml structure checks passed');
}

// -----------------------------------------------------------------------------
// 2. buildSeedCard: canonical schema, Dream vs Nightmare badges, zero 127.0.0.1:7780 leaks
// -----------------------------------------------------------------------------
{
  const card = buildSeedCard({
    roomCode: '482 913',
    seed: 'seed-991',
    mode: 'nightmare',
    depthM: 47.34,
    roomName: 'Flooded Cistern',
    playerName: 'Leif',
    pos: [12.345, -47.341, -8.999],
    buildSha: '209a3df7258fab34ed81cb647940100c246955db',
    origin: 'http://127.0.0.1:7780/ce/the-dungeon/482913/?token=should-never-leak',
  });

  assert.equal(card.schema, CARD_SCHEMA);
  assert.equal(card.roomCode, '482913');
  assert.equal(card.prettyCode, '482 913');
  assert.equal(card.externalId, 'dungeon-card:482913:seed-991');
  assert.equal(card.external_id, 'dungeon-card:482913:seed-991');
  assert.equal(card.mode, 'nightmare');
  assert.match(card.modeBadge, /Nightmare/i);
  assert.equal(card.depthM, 47.3);
  assert.deepEqual(card.pos, [12.35, -47.34, -9]);
  assert.equal(card.shortSha, '209a3df7258f');
  assert.equal(card.joinUrl, 'https://play.ce-net.com/play-api/dungeon/482913/');
  assert.equal(card.tranaUri, 'ce://trana/groups/the-dungeon');

  const serialized = JSON.stringify(card);
  assert.doesNotMatch(serialized, /127\.0\.0\.1:7780|localhost:7780|should-never-leak/i);
  assert.ok(card.summary.includes('https://play.ce-net.com/play-api/dungeon/482913/'));
  assert.ok(card.summary.includes('ce://trana/groups/the-dungeon'));

  // Dream mode + alternate loopback origins must also normalize cleanly.
  for (const badOrigin of [
    'http://127.0.0.1:7780/ce/the-dungeon/',
    'http://localhost:7780/ce/the-dungeon/112233/',
    'ce://web/127.0.0.1:7780/ce/the-dungeon/',
    'https://play.ce-net.com',
  ]) {
    assert.equal(
      buildPublicJoinUrl('112233', badOrigin),
      `${PUBLIC_DUNGEON_BASE}112233/`,
      `Unexpected join URL for origin ${badOrigin}`,
    );
  }

  const dreamCard = buildSeedCard({
    roomCode: '112233',
    seed: '77',
    mode: false,
    pos: [0, -14.2, 3],
  });
  assert.equal(dreamCard.mode, 'dream');
  assert.match(dreamCard.modeBadge, /Dream/i);
  assert.equal(dreamCard.depthM, 14.2);

  // Verify Trana v2.2.0 PostGroupItemApiReq payload completeness.
  const payload = toTranaGroupPostPayload(card);
  for (const k of [
    'grant_id', 'external_id', 'kind', 'author', 'recipient', 'title', 'text',
    'reply_to', 'media_cid', 'links', 'tags', 'source_node', 'source_seq', 'at_iso',
  ]) {
    assert.ok(Object.prototype.hasOwnProperty.call(payload, k), `Missing PostGroupItemApiReq field: ${k}`);
  }
  assert.equal(payload.grant_id, '', 'grant_id must remain empty in body when header auth is used');
  assert.equal(payload.external_id, 'dungeon-card:482913:seed-991');
  console.log('2. buildSeedCard & protocol leak-prevention checks passed');
}

// -----------------------------------------------------------------------------
// 3. captureSnapshotBlob: graceful handling on null/tainted/stalled/valid canvases
// -----------------------------------------------------------------------------
{
  assert.equal(await captureSnapshotBlob(null), null);
  assert.equal(await captureSnapshotBlob({ width: 0, height: 0 }), null);

  const taintedCanvas = {
    width: 320,
    height: 180,
    toBlob() { throw new Error('SecurityError: tainted canvas'); },
  };
  assert.equal(await captureSnapshotBlob(taintedCanvas), null);

  const stalledCanvas = {
    width: 320,
    height: 180,
    toBlob() { /* never invokes callback */ },
  };
  assert.equal(await captureSnapshotBlob(stalledCanvas, { timeoutMs: 40 }), null);

  let seenMime = '', seenQuality = 0;
  const goodCanvas = {
    width: 512,
    height: 288,
    toBlob(cb, mime, q) {
      seenMime = mime;
      seenQuality = q;
      cb({ size: 2048, type: mime });
    },
  };
  const blob = await captureSnapshotBlob(goodCanvas);
  assert.ok(blob && blob.size === 2048);
  assert.equal(seenMime, 'image/jpeg');
  assert.equal(seenQuality, 0.75);

  // Large 1920x1080 canvas downscales cleanly to <= 640px via scratch canvas.
  let scaledDims = null;
  const origDoc = globalThis.document;
  try {
    globalThis.document = {
      createElement(tag) {
        assert.equal(tag, 'canvas');
        return {
          width: 0,
          height: 0,
          getContext() {
            return {
              drawImage(_src, _x, _y, w, h) { scaledDims = [w, h]; },
            };
          },
          toBlob(cb, mime, q) { cb({ size: 1024, type: mime, quality: q }); },
        };
      },
    };
    const bigBlob = await captureSnapshotBlob({ width: 1920, height: 1080 });
    assert.ok(bigBlob && bigBlob.size === 1024);
    assert.deepEqual(scaledDims, [640, 360]);
  } finally {
    globalThis.document = origDoc;
  }
  console.log('3. captureSnapshotBlob resilience checks passed');
}

// -----------------------------------------------------------------------------
// 4. shareToTrana: mock Trana v2.2.0 server, idempotency, auth failure,
//    Web Share fallback, Clipboard fallback, and headless no-throw fallback
// -----------------------------------------------------------------------------
{
  const seenExternalIds = new Map();
  const receivedRequests = [];
  const SESSION_GRANT = 'ephemeral-test-session-grant-001';

  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', chunk => { raw += chunk; });
    req.on('end', () => {
      const grantHdr = req.headers['x-trana-grant'] || '';
      receivedRequests.push({
        method: req.method,
        url: req.url,
        grantHdr,
        body: raw,
      });

      if (req.method !== 'POST' || req.url !== '/api/groups/the-dungeon/post') {
        res.writeHead(404, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'NotFound' }));
        return;
      }
      if (grantHdr !== SESSION_GRANT) {
        res.writeHead(401, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'MissingGrant' }));
        return;
      }
      const body = JSON.parse(raw);
      const ext = body.external_id;
      const existing = seenExternalIds.get(ext);
      if (existing) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: true, deduplicated: true, item: existing }));
        return;
      }
      const item = { item_id: `fi-the-dungeon-${seenExternalIds.size + 1}`, external_id: ext };
      seenExternalIds.set(ext, item);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, deduplicated: false, item }));
    });
  });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const mockEndpoint = `http://127.0.0.1:${port}`;

  try {
    const card = buildSeedCard({
      roomCode: '654321',
      seed: '88001',
      mode: 'dream',
      depthM: 12,
      roomName: 'Glass Atrium',
      playerName: 'Nova',
      pos: [4, -12, 9],
      buildSha: '209a3df7258f',
    });

    // 4a. Authenticated idempotent publish to mock Trana v2.2.0 server.
    const r1 = await shareToTrana(card, {
      tranaEndpoint: mockEndpoint,
      tranaGrant: SESSION_GRANT,
      silent: true,
    });
    assert.equal(r1.ok, true);
    assert.equal(r1.channel, 'trana');
    assert.equal(r1.status, 200);
    assert.equal(r1.deduplicated, false);
    assert.equal(r1.externalId, 'dungeon-card:654321:88001');
    assert.equal(r1.itemId, 'fi-the-dungeon-1');

    // Verify exact X-Trana-Grant header and exact body schema.
    assert.equal(receivedRequests.length, 1);
    assert.equal(receivedRequests[0].grantHdr, SESSION_GRANT);
    const parsedReq = JSON.parse(receivedRequests[0].body);
    assert.equal(parsedReq.external_id, 'dungeon-card:654321:88001');
    assert.equal(parsedReq.grant_id, '');
    assert.ok(parsedReq.links.includes('https://play.ce-net.com/play-api/dungeon/654321/'));
    assert.ok(parsedReq.links.includes('ce://trana/groups/the-dungeon'));

    // 4b. Second identical post deduplicates cleanly via external_id.
    const r2 = await shareToTrana(card, {
      tranaEndpoint: mockEndpoint,
      tranaGrant: SESSION_GRANT,
      silent: true,
    });
    assert.equal(r2.ok, true);
    assert.equal(r2.deduplicated, true);
    assert.equal(r2.itemId, 'fi-the-dungeon-1');

    // 4c. Bad grant fails closed under strictTrana, and falls back smoothly otherwise.
    const rDenied = await shareToTrana(card, {
      tranaEndpoint: mockEndpoint,
      tranaGrant: 'wrong-grant',
      strictTrana: true,
      silent: true,
    });
    assert.equal(rDenied.ok, false);
    assert.equal(rDenied.status, 401);

    // 4d. Endpoint set WITHOUT grant must NEVER call fetch and must fall back cleanly!
    let fetchCalledWithoutGrant = false;
    const rNoGrant = await shareToTrana(card, {
      tranaEndpoint: mockEndpoint,
      tranaGrant: '',
      fetch: async () => { fetchCalledWithoutGrant = true; throw new Error('must not call'); },
      navigator: { clipboard: { async writeText() {} } },
      silent: true,
    });
    assert.equal(fetchCalledWithoutGrant, false);
    assert.equal(rNoGrant.ok, true);
    assert.equal(rNoGrant.channel, 'clipboard');

    // 4e. Unauthenticated Web Share fallback (iOS/iPadOS/Android).
    let sharedPayload = null;
    const rShare = await shareToTrana(card, {
      navigator: {
        async share(data) { sharedPayload = data; },
      },
      silent: true,
    });
    assert.equal(rShare.ok, true);
    assert.equal(rShare.channel, 'web-share');
    assert.equal(sharedPayload.url, 'https://play.ce-net.com/play-api/dungeon/654321/');
    assert.ok(sharedPayload.text.includes('Seed: 88001'));

    // 4e. Web Share AbortError returns cancelled cleanly without throwing.
    const rCancel = await shareToTrana(card, {
      navigator: {
        async share() {
          const e = new Error('cancelled');
          e.name = 'AbortError';
          throw e;
        },
      },
      silent: true,
    });
    assert.equal(rCancel.ok, false);
    assert.equal(rCancel.cancelled, true);

    // 4f. Clipboard fallback when Web Share is unavailable.
    let copiedText = '';
    const rClip = await shareToTrana(card, {
      navigator: {
        clipboard: {
          async writeText(t) { copiedText = t; },
        },
      },
      silent: true,
    });
    assert.equal(rClip.ok, true);
    assert.equal(rClip.channel, 'clipboard');
    assert.equal(rClip.copied, true);
    assert.ok(copiedText.includes('https://play.ce-net.com/play-api/dungeon/654321/'));

    // 4g. Headless / locked iframe fallback (clipboard throws NotAllowedError, no DOM) never throws!
    const rHeadless = await shareToTrana(card, {
      navigator: {
        clipboard: {
          async writeText() { throw new Error('NotAllowedError'); },
        },
      },
      document: null,
      silent: false,
    });
    assert.equal(rHeadless.ok, true);
    assert.equal(rHeadless.channel, 'card-only');
    assert.equal(rHeadless.copied, false);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
  console.log('4. shareToTrana (mock Trana v2.2.0 + WebShare + Clipboard + headless) checks passed');
}

// -----------------------------------------------------------------------------
// 5. encodePing / decodePing / PingTracker: rate limiting, 20s TTL, max-16 cap,
//    vertical delta (above / below / level) & bearing accuracy
// -----------------------------------------------------------------------------
{
  const wire = encodePing({
    id: 'p-1',
    kind: 'chest',
    pos: [10.126, 4.5, -3.444],
    by: 'Alice',
    label: 'Gold Chest',
    createdAt: 10_000,
  });
  assert.equal(wire.t, 'ping');
  assert.equal(wire.k, 'chest');
  assert.deepEqual(wire.p, [10.13, 4.5, -3.44]);

  const decoded = decodePing(JSON.stringify(wire), { now: 10_000 });
  assert.equal(decoded.id, 'p-1');
  assert.equal(decoded.kind, 'chest');
  assert.equal(decoded.by, 'Alice');
  assert.equal(decoded.label, 'Gold Chest');
  assert.deepEqual(decoded.pos, [10.13, 4.5, -3.44]);

  // Malformed/NaN pings rejected cleanly.
  assert.equal(encodePing({ pos: [NaN, 0, 0] }), null);
  assert.equal(decodePing('{bad json'), null);
  assert.equal(decodePing({ t: 'other', p: [1, 2, 3] }), null);
  assert.equal(decodePing({ t: 'ping', p: [Infinity, 0, 0] }), null);

  const tracker = new PingTracker(); // default: max 16, 20s TTL, 1.5s rate limit

  // Rate limit: 1 / 1.5s per sender.
  const first = tracker.add({ kind: 'chest', pos: [0, 5, 10], by: 'Alice' }, { now: 10_000 });
  assert.equal(first.accepted, true);

  const spam1 = tracker.add({ kind: 'exit', pos: [1, 0, 2], by: 'Alice' }, { now: 10_500 });
  assert.equal(spam1.accepted, false);
  assert.equal(spam1.reason, 'rate-limited');
  assert.ok(spam1.retryAfterMs >= 999);

  const spam2 = tracker.add({ kind: 'exit', pos: [1, 0, 2], by: 'Alice' }, { now: 11_499 });
  assert.equal(spam2.accepted, false);

  // Different teammate is NOT blocked by Alice's rate limit.
  const bob = tracker.add({ kind: 'stairs', pos: [0, -5, 6], by: 'Bob' }, { now: 10_600 });
  assert.equal(bob.accepted, true);

  // Alice allowed again at exact +1500ms.
  const alice2 = tracker.add({ kind: 'exit', pos: [3, 0.4, 4], by: 'Alice' }, { now: 11_500 });
  assert.equal(alice2.accepted, true);

  // Vertical delta classification: above, below, level.
  const described = tracker.describeFor([0, 0, 0], { yaw: 0, now: 12_000 });
  assert.equal(described.length, 3);
  const byKind = Object.fromEntries(described.map(p => [p.kind, p]));
  assert.equal(byKind.chest.verticalRelation, 'above');
  assert.equal(byKind.chest.verticalDelta, 5);
  assert.equal(byKind.chest.horizDist, 10);
  assert.equal(byKind.stairs.verticalRelation, 'below');
  assert.equal(byKind.stairs.verticalDelta, -5);
  assert.equal(byKind.exit.verticalRelation, 'level');
  assert.equal(byKind.exit.horizDist, 5);
  assert.equal(byKind.exit.verticalDelta, 0.4);

  // 20s TTL expiry.
  assert.equal(tracker.active(29_999).length, 3);
  assert.equal(tracker.active(30_000).length, 2, 'first ping created at 10_000 must expire at 30_000');
  assert.equal(tracker.active(31_500).length, 0, 'all three pings must expire by 31_500');

  // Max-16 active cap evicts oldest pings cleanly.
  const capTracker = new PingTracker();
  for (let i = 0; i < 20; i++) {
    const r = capTracker.add(
      { id: `cap-${i}`, kind: 'beacon', pos: [i, 0, 0], by: `Player${i}` },
      { now: 50_000 + i * 10 },
    );
    assert.equal(r.accepted, true);
  }
  const activeCap = capTracker.active(51_000);
  assert.equal(activeCap.length, 16);
  const capIds = new Set(activeCap.map(p => p.id));
  for (let i = 0; i < 4; i++) assert.equal(capIds.has(`cap-${i}`), false, `oldest cap-${i} should be evicted`);
  for (let i = 4; i < 20; i++) assert.equal(capIds.has(`cap-${i}`), true, `newer cap-${i} should remain`);
  console.log('5. PingTracker (rate limit, 20s TTL, max-16 cap, vertical delta) checks passed');
}

// -----------------------------------------------------------------------------
// 6. wave4-bridge.js: duck-typed zero-throw partial mocks + full integration
// -----------------------------------------------------------------------------
{
  // 6a. Completely empty / partial subsystems NEVER throw under STRICT_BROWSER=1.
  const fakeWinPartial = {};
  const minimalBridge = createWave4Bridge({ windowObj: fakeWinPartial });
  assert.equal(minimalBridge.version, BRIDGE_VERSION);
  assert.ok(fakeWinPartial.__ddWave4);
  minimalBridge.onPhysicsStep({ body: { p: [0, 0, 0], v: [0, -8, 0], ground: false, mantled: true, stepSmooth: 0.25 } }, 0.016);
  minimalBridge.onPhysicsStep({ body: { p: [0, 0, 0], v: [0, 0, 0], ground: true, landImpact: 9.2 } }, 0.016);
  minimalBridge.tick(0.016, 1000);
  const minDrop = minimalBridge.dropPing({ pos: [1, 2, 3], now: 1000 });
  assert.equal(minDrop.accepted, true);
  const minShare = await minimalBridge.shareCurrentWorld({ navigator: null, document: null, silent: true });
  assert.equal(minShare.ok, true);
  const minSnap = fakeWinPartial.__ddWave4.snapshot(1000);
  assert.equal(minSnap.activePings.length, 1);
  assert.ok(minSnap.lastSharedCard);
  minimalBridge.dispose();
  assert.equal(fakeWinPartial.__ddWave4, undefined);

  // 6b. Full mock subsystems verify every hook between #2, #3, #4, and #5.
  let clock = 100_000;
  const sentMessages = [];
  const audioCalls = [];
  const radarFrames = [];
  const armEvents = [];
  const gunGroup = { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, userData: { on: true } };

  const localPlayer = {
    pid: 1,
    name: 'Leif',
    yaw: 0.5,
    pitch: 0,
    w: 0,
    dip: 0,
    guns: [gunGroup],
    body: { p: [2, -10, 4], v: [0, -6.5, 0], ground: false, swim: false, duck: false },
    wr: {
      said: [],
      say(t, c) { this.said.push([t, c]); },
      setRadarState(st) { radarFrames.push(st); },
    },
  };

  const mockMenu = { act: {} };
  const fakeWin = {};

  const bridge = createWave4Bridge({
    windowObj: fakeWin,
    now: () => clock,
    S: {
      w: { seed: 'w4-seed', nightmare: true },
      pl: new Map([[1, { pid: 1, name: 'Leif', p: [2, -10, 4], dead: 0 }], [2, { pid: 2, name: 'Mira', p: [10, -4, 12], dead: 0 }]]),
      mo: new Map([[9, { id: 9, k: 'n', p: [5, -10, 8] }]]),
      bo: new Map(),
      got: new Set(),
      off: 14.5,
    },
    L: {
      w: {
        rooms: [{ th: 'cistern', name: 'Cistern Vault', b: [-5, 15, -15, 0, -5, 15] }],
        uses: [{ id: 'ch1', kind: 'chest', p: [6, -10, 4] }],
      },
    },
    locals: [localPlayer],
    blocks: new Map([['0.0.0', {}], ['0.0.1', {}]]),
    send: msg => sentMessages.push(msg),
    snd: {
      setListenerYaw(y, p) { audioCalls.push(['yaw', y, p]); },
      mantle(intensity, pos) { audioCalls.push(['mantle', intensity, pos]); },
      footstepVelocity(vel, meta) { audioCalls.push(['footstep', vel, meta.kind]); },
      waterPlunge(vel, pos) { audioCalls.push(['plunge', vel, pos]); },
      sfx(name, vol) { audioCalls.push(['sfx', name, vol]); },
    },
    arms: {
      vaultDip(l, intensity) { armEvents.push(['vaultDip', intensity]); },
      recoil(l, strength, reason) { armEvents.push(['recoil', strength, reason]); },
    },
    menu: mockMenu,
    netcode: { getStats: () => ({ rttMs: 24.3, jitterMs: 3.1, packetLoss: 0.01, interpDelayMs: 85 }) },
    streaming: { getStats: () => ({ inFlight: 2, queued: 5, cacheHits: 41 }) },
    getRoomCode: () => '909808',
    getBuildSha: () => '209a3df7258fab34ed81cb647940100c246955db',
  });

  // Menu hooks wired automatically!
  assert.equal(typeof mockMenu.onDropPing, 'function');
  assert.equal(typeof mockMenu.onShareTrana, 'function');
  assert.equal(typeof mockMenu.act.onDropPing, 'function');
  assert.equal(typeof mockMenu.act.onShareTrana, 'function');

  // Drop a ping via menu hook.
  const pingRes = mockMenu.onDropPing({ kind: 'chest', pos: [8, -4, 10] });
  assert.equal(pingRes.accepted, true);
  assert.equal(sentMessages.length, 1);
  assert.equal(sentMessages[0].t, 'ping');
  assert.equal(sentMessages[0].k, 'chest');

  // Share world via menu hook (clipboard mock).
  const shareRes = await mockMenu.onShareTrana({
    navigator: { clipboard: { async writeText() {} } },
    silent: true,
  });
  assert.equal(shareRes.ok, true);
  assert.equal(shareRes.card.roomCode, '909808');
  assert.equal(shareRes.card.roomName, 'Cistern Vault');
  assert.equal(shareRes.card.mode, 'nightmare');

  // Physics -> Audio + Arms events:
  // Step 1: airborne mantle + stepSmooth.
  localPlayer.body.mantled = true;
  localPlayer.body.stepSmooth = 0.22;
  bridge.onPhysicsStep(localPlayer, 0.016);
  assert.equal(localPlayer.body.mantled, false, 'mantled flag consumed once');
  assert.ok(audioCalls.some(c => c[0] === 'yaw'));
  assert.ok(audioCalls.some(c => c[0] === 'mantle'));
  assert.ok(audioCalls.some(c => c[0] === 'footstep' && c[2] === 'step'));
  assert.ok(armEvents.some(e => e[0] === 'vaultDip'));
  assert.ok(gunGroup.position.y < 0, 'arms vault dip applied to held gun');

  // Step 2: landing impact velocity.
  clock += 200;
  localPlayer.body.ground = true;
  localPlayer.body.landImpact = 8.4;
  localPlayer.body.v = [0, 0, 0];
  bridge.onPhysicsStep(localPlayer, 0.016);
  assert.ok(audioCalls.some(c => c[0] === 'footstep' && c[2] === 'land' && c[1] === 8.4));
  assert.ok(armEvents.some(e => e[0] === 'recoil' && e[2] === 'land'));

  // Step 3: water plunge from high fall.
  clock += 200;
  localPlayer.body.ground = false;
  localPlayer.body.swim = false;
  localPlayer.body.v = [0, -7.2, 0];
  bridge.onPhysicsStep(localPlayer, 0.016);
  clock += 50;
  localPlayer.body.swim = true;
  bridge.onPhysicsStep(localPlayer, 0.016);
  assert.ok(audioCalls.some(c => c[0] === 'plunge' && c[1] === 7.2));

  // Wrist radar update.
  bridge.tick(0.016, clock);
  assert.equal(radarFrames.length, 1);
  assert.equal(radarFrames[0].pings.length, 1);
  assert.equal(radarFrames[0].pings[0].verticalRelation, 'above');
  assert.equal(radarFrames[0].teammates.length, 1);
  assert.equal(radarFrames[0].threats.length, 1);
  assert.equal(radarFrames[0].pois.length, 1);

  // window.__ddWave4 diagnostics handle.
  const diag = fakeWin.__ddWave4.snapshot(clock);
  assert.equal(diag.streaming.loadedBlocks, 2);
  assert.equal(diag.streaming.cacheHits, 41);
  assert.equal(diag.netcode.rttMs, 24.3);
  assert.equal(diag.netcode.jitterMs, 3.1);
  assert.equal(diag.activePings.length, 1);
  assert.equal(diag.lastSharedCard.roomCode, '909808');
  assert.equal(diag.telemetry.mantles, 1);
  assert.equal(diag.telemetry.landings, 1);
  assert.equal(diag.telemetry.waterPlunges, 1);
  assert.equal(diag.telemetry.radarUpdates, 1);

  bridge.dispose();
  console.log('6. wave4-bridge.js partial & full subsystem integration checks passed');
}

console.log('ALL WAVE-4 TRANA SHARE, BRIDGE & CE-CI TESTS PASSED');
