// Works out changed room furnishings and unpacks binary block meshes off the main thread,
// computing exact bounds, aligned 4-component GPU attributes, and returning zero-copy Transferable ArrayBuffers.
import { model } from './gfx.js';
import { Layout } from './world.js';
import { World } from './physics.js';
import { Rooms, unpackBlockBuffer, estimateGeometryBytes } from './rooms.js';

function computeGeoBounds(geo) {
  const pos = geo?.attributes?.position;
  if (!pos || !pos.array || pos.count === 0) return null;
  const arr = pos.array, stride = pos.itemSize || 3;
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < pos.count; i++) {
    const o = i * stride;
    const x = arr[o], y = arr[o + 1], z = arr[o + 2];
    if (x < minX) minX = x; if (y < minY) minY = y; if (z < minZ) minZ = z;
    if (x > maxX) maxX = x; if (y > maxY) maxY = y; if (z > maxZ) maxZ = z;
  }
  const cx = (minX + maxX) * 0.5, cy = (minY + maxY) * 0.5, cz = (minZ + maxZ) * 0.5;
  return {
    min: [minX, minY, minZ],
    max: [maxX, maxY, maxZ],
    center: [cx, cy, cz],
    radius: Math.hypot(maxX - cx, maxY - cy, maxZ - cz),
  };
}

export function createWorkerHandler(postFn) {
  let R = null;
  const todo = [];
  const cancelledIds = new Set();

  function makeRoom(m) {
    const { i, t, id } = m;
    if (id !== undefined && cancelledIds.has(id)) {
      cancelledIds.delete(id);
      return;
    }
    R.turn.set(i, t);
    const p = R.plan(i);
    if (!p) {
      postFn({ type: 'room', id, i, t, r: null });
      return;
    }
    const g = model(p.P);
    const a = {};
    const transfer = new Set();
    for (const k in g.attributes) {
      const attr = g.attributes[k];
      a[k] = [attr.array, attr.itemSize];
      if (attr.array?.buffer) transfer.add(attr.array.buffer);
    }
    const bounds = computeGeoBounds(g);
    const gpuBytes = estimateGeometryBytes(g);
    g.dispose();
    postFn(
      { type: 'room', id, i, t, r: { S: p.S, at: p.at, a, bounds, gpuBytes } },
      [...transfer]
    );
  }

  function decodeOne(m) {
    const { id, key, b, buffer, turns, keepRaw } = m;
    if (id !== undefined && cancelledIds.has(id)) {
      cancelledIds.delete(id);
      return;
    }
    try {
      let dressFn = null;
      if (R && Array.isArray(turns) && turns.length) {
        for (let k = 0; k < turns.length; k++) R.turn.set(turns[k][0], turns[k][1]);
        dressFn = (bb, raw) => R.dress(bb, raw);
      } else if (R && R.turn.size > 0) {
        dressFn = (bb, raw) => R.dress(bb, raw);
      }
      const unpacked = unpackBlockBuffer(buffer, b, dressFn, { keepRaw });
      const { transferables, ...result } = unpacked;
      postFn({ type: 'blockDecoded', id, key, b, result }, transferables);
    } catch (err) {
      postFn({ type: 'blockDecoded', id, key, b, error: err?.message || String(err) });
    }
  }

  function decodeBatch(m) {
    const { id, items, keepRaw } = m;
    if (id !== undefined && cancelledIds.has(id)) {
      cancelledIds.delete(id);
      return;
    }
    try {
      const dressFn = R && R.turn.size > 0 ? (bb, raw) => R.dress(bb, raw) : null;
      const transfer = new Set();
      const results = [];
      for (let idx = 0; idx < items.length; idx++) {
        const it = items[idx];
        const unpacked = unpackBlockBuffer(it.buffer, it.b, dressFn, { keepRaw });
        for (let j = 0; j < unpacked.transferables.length; j++) transfer.add(unpacked.transferables[j]);
        const { transferables: _t, ...result } = unpacked;
        results.push({ key: it.key, b: it.b, result });
      }
      postFn({ type: 'batchDecoded', id, results }, [...transfer]);
    } catch (err) {
      postFn({ type: 'batchDecoded', id, error: err?.message || String(err) });
    }
  }

  return function handleMessage(m) {
    if (!m) return;
    if (m.type === 'cancel') {
      if (m.id !== undefined) cancelledIds.add(m.id);
      for (let k = todo.length - 1; k >= 0; k--) {
        if (todo[k].id === m.id) todo.splice(k, 1);
      }
      return;
    }
    if (m.type === 'cancelRoom') {
      for (let k = todo.length - 1; k >= 0; k--) {
        if (todo[k].i === m.i) todo.splice(k, 1);
      }
      return;
    }
    if (m.type === 'decodeBlock') {
      decodeOne(m);
      return;
    }
    if (m.type === 'decodeBatch') {
      decodeBatch(m);
      return;
    }
    if (m.w) {
      const L = new Layout(typeof m.w === 'string' ? JSON.parse(m.w) : m.w);
      if (m.compact) L.cacheLimit = 512;
      R = new Rooms({ L, world: new World(L), seed: m.seed, doors: m.doors || [], compact: !!m.compact });
      const pending = todo.splice(0);
      for (let k = 0; k < pending.length; k++) makeRoom(pending[k]);
      return;
    }
    if (R) makeRoom(m);
    else todo.push(m);
  };
}

if (typeof self !== 'undefined' && typeof self.postMessage === 'function' && typeof window === 'undefined') {
  const handle = createWorkerHandler((msg, transfer) => (transfer ? self.postMessage(msg, transfer) : self.postMessage(msg)));
  self.onmessage = e => handle(e.data);
}
