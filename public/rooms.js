// Rooms that are not the same when you come back, plus Zero-Stutter Worker-Offloaded Streaming,
// Frustum/Look-Direction Priority Queueing, and the 2019 iPad VRAM/Block Memory Governor.
// Nothing changes while somebody is near enough to see it.
const mixup = (a, b, c) => { let h = 2166136261; for (const v of [a, b, c]) { h = Math.imul(h ^ v, 16777619); h ^= h >>> 15; } return h >>> 0; };
const hyp = Math.hypot, TAU = Math.PI * 2, SWAP = new Set([1, 2, 3, 4, 9, 12, 16, 19]), MAY = new Set(['pool', 'dark', 'tight', 'castle']), KEEP = { has: t => !MAY.has(t) };
const rng = s => { let a = Math.imul(s, 2654435761) + 7 >>> 0; const f = () => { a = a + 0x6D2B79F5 >>> 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; f.r = (a, b) => a + f() * (b - a); f.n = n => f() * n | 0; f.of = l => l[f() * l.length | 0]; f.is = p => f() < p; return f; };
// wall, floor, ceiling, the other wall. Mostly white tile and pool tile, because that is what the place is
const STYLE = [[16,16,1,2],[16,2,16,2],[2,2,16,16],[2,16,1,2],[16,16,16,16],[1,2,1,16],[1,1,1,1],[16,1,3,16],[19,19,9,19],[19,2,19,2],[12,16,12,2],[9,9,9,16],[4,19,4,19],[2,1,2,16],[1,9,9,1],[3,3,3,12],[16,9,16,9],[12,12,12,16]], TONE = [[1,1,1],[1,1,1],[1.06,1,.9],[.86,1,1.1],[.88,1.06,.96],[1.12,.92,.78],[.82,.92,1.14],[1.04,.9,1.06]];

// ================================================================ Tier Budgets & GPU Memory Accounting
const MB = 1024 * 1024;
export const MEMORY_TIERS = Object.freeze({
  compact:  Object.freeze({ name: 'compact',  maxVramBytes: 48 * MB,  maxBlocks: 100, maxRoomProps: 24,  maxConcurrent: 1, maxDist: 72,  cancelDist: 86 }),
  standard: Object.freeze({ name: 'standard', maxVramBytes: 140 * MB, maxBlocks: 280, maxRoomProps: 64,  maxConcurrent: 2, maxDist: 108, cancelDist: 132 }),
  high:     Object.freeze({ name: 'high',     maxVramBytes: 260 * MB, maxBlocks: 460, maxRoomProps: 128, maxConcurrent: 4, maxDist: 140, cancelDist: 175 }),
});

export function resolveMemoryTier(opts = {}) {
  if (typeof opts === 'string') return MEMORY_TIERS[opts] || MEMORY_TIERS.standard;
  if (opts?.tier && MEMORY_TIERS[opts.tier]) return MEMORY_TIERS[opts.tier];
  if (opts?.compact || (opts?.L && opts.L.cacheLimit <= 512)) return MEMORY_TIERS.compact;
  if (opts?.weak) return MEMORY_TIERS.standard;
  return MEMORY_TIERS.high;
}

// Keep resident and in-flight keys in the same budget as new requests. A
// camera gets one unique block per round, in breadth-first order. Only walk
// speculative viewpoints if the current cameras leave spare capacity.
export function planBlocks(wanted, limit, sides, cameras, visibleFrom, previews = []) {
  wanted.clear();
  function take(lists, inView) {
    const cursors = lists.map(m => m.keys());
    let more = true;
    while (more && wanted.size < limit) {
      more = false;
      for (let i = 0; i < cursors.length && wanted.size < limit; i++) {
        const view = inView && cameras[i][2];
        for (let item = cursors[i].next(); !item.done; item = cursors[i].next()) {
          const key = item.value;
          if (!sides.has(key) || wanted.has(key) || (view && !view.has(key))) continue;
          wanted.set(key, lists[i].get(key));
          more = true;
          break;
        }
      }
    }
  }
  const gather = ([p, r]) => visibleFrom(p, null, r);
  const primary = cameras.map(gather);
  take(primary, true);
  if (wanted.size < limit && cameras.some(c => c[2])) take(primary, false);
  if (wanted.size < limit && previews.length) take(previews.map(gather), false);
  return wanted;
}

export function estimateGeometryBytes(geo) {
  if (!geo || typeof geo !== 'object') return 0;
  let bytes = 0;
  const attrs = geo.attributes;
  if (attrs) {
    for (const k in attrs) {
      const a = attrs[k];
      if (!a) continue;
      if (a.array && typeof a.array.byteLength === 'number') bytes += a.array.byteLength;
      else if (a.count > 0 && a.itemSize > 0) bytes += a.count * a.itemSize * 4;
    }
  }
  const idx = geo.index;
  if (idx) {
    if (idx.array && typeof idx.array.byteLength === 'number') bytes += idx.array.byteLength;
    else if (idx.count > 0) bytes += idx.count * 4;
  }
  if (bytes === 0 && typeof geo.userData?.gpuBytes === 'number') return geo.userData.gpuBytes;
  return bytes;
}

export function estimateMeshBytes(meshOrList) {
  if (!meshOrList) return 0;
  const seen = new Set();
  let total = 0;
  const visit = obj => {
    if (!obj || typeof obj !== 'object') return;
    if (obj.geometry && typeof obj.geometry === 'object' && !seen.has(obj.geometry)) {
      seen.add(obj.geometry);
      const b = estimateGeometryBytes(obj.geometry);
      total += b > 0 ? b : (typeof obj.userData?.gpuBytes === 'number' ? obj.userData.gpuBytes : 0);
    } else if (!obj.geometry && typeof obj.userData?.gpuBytes === 'number') {
      total += obj.userData.gpuBytes;
    }
    if (Array.isArray(obj.children) && obj.children.length) {
      for (let i = 0; i < obj.children.length; i++) visit(obj.children[i]);
    }
  };
  if (Array.isArray(meshOrList)) {
    for (let i = 0; i < meshOrList.length; i++) visit(meshOrList[i]);
  } else {
    visit(meshOrList);
  }
  return total;
}

// ================================================================ Binary Block Mesh Unpacker (Worker & Main-Thread Fallback)
// Wire layout: [nv: u32, ni: u32, pos: Int16(nv*3), pad4, idx: Uint32(ni), col: Uint8(nv*4), nor: Int8(nv*3), mat: Uint8(nv), probe: Uint8(192)]
export function unpackBlockBuffer(buffer, b = [0, 0, 0], dressFn = null, opts = {}) {
  const ab = buffer instanceof ArrayBuffer ? buffer : (ArrayBuffer.isView(buffer) ? buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) : null);
  if (!ab || ab.byteLength < 8) throw new Error('Invalid block buffer: too small');
  const head = new Uint32Array(ab, 0, 2);
  const nv = head[0], ni = head[1];
  let o = 8;
  const posBytes = nv * 6;
  const idxOff = (o + posBytes + 3) & ~3;
  const colOff = idxOff + ni * 4;
  const norOff = colOff + nv * 4;
  const matOff = norOff + nv * 3;
  const probeOff = matOff + nv;
  if (probeOff + 192 > ab.byteLength) {
    throw new Error(`Truncated block buffer: need ${probeOff + 192} bytes, got ${ab.byteLength}`);
  }

  let pos = null, idx = null, col = null, nor = null, mat = null;
  let pos4 = null, nor4 = null, bounds = null, gpuBytes = 0;
  const transferSet = new Set();

  if (nv > 0) {
    // Copy raw arrays into standalone transferable buffers so the wire buffer can be detached/GC'd immediately
    pos = new Int16Array(nv * 3);
    pos.set(new Int16Array(ab, o, nv * 3));
    idx = new Uint32Array(ni);
    idx.set(new Uint32Array(ab, idxOff, ni));
    col = new Uint8Array(nv * 4);
    col.set(new Uint8Array(ab, colOff, nv * 4));
    nor = new Int8Array(nv * 3);
    nor.set(new Int8Array(ab, norOff, nv * 3));
    mat = new Uint8Array(nv);
    mat.set(new Uint8Array(ab, matOff, nv));

    if (typeof dressFn === 'function') {
      dressFn(b, { pos, nor, mat, col });
    }

    // 4-component aligned GPU attribute arrays (avoids main-thread driver re-packing & four() stall)
    pos4 = new Int16Array(nv * 4);
    nor4 = new Int8Array(nv * 4);
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (let i = 0, j = 0, k = 0; i < nv; i++) {
      const px = pos[j], py = pos[j + 1], pz = pos[j + 2];
      pos4[k] = px; pos4[k + 1] = py; pos4[k + 2] = pz; pos4[k + 3] = 0;
      nor4[k] = nor[j]; nor4[k + 1] = nor[j + 1]; nor4[k + 2] = nor[j + 2]; nor4[k + 3] = mat[i];
      const wx = px / 1024, wy = py / 1024, wz = pz / 1024;
      if (wx < minX) minX = wx; if (wy < minY) minY = wy; if (wz < minZ) minZ = wz;
      if (wx > maxX) maxX = wx; if (wy > maxY) maxY = wy; if (wz > maxZ) maxZ = wz;
      j += 3; k += 4;
    }
    const cx = (minX + maxX) * 0.5, cy = (minY + maxY) * 0.5, cz = (minZ + maxZ) * 0.5;
    const rad = hyp(maxX - cx, maxY - cy, maxZ - cz);
    const ox = b[0] * 12, oy = b[1] * 12, oz = b[2] * 12;
    bounds = {
      min: [minX, minY, minZ],
      max: [maxX, maxY, maxZ],
      center: [cx, cy, cz],
      radius: rad,
      worldBox: [ox + minX, ox + maxX, oy + minY, oy + maxY, oz + minZ, oz + maxZ],
    };
    gpuBytes = pos4.byteLength + nor4.byteLength + col.byteLength + idx.byteLength;
    transferSet.add(pos4.buffer);
    transferSet.add(nor4.buffer);
    transferSet.add(col.buffer);
    transferSet.add(idx.buffer);
    if (opts.keepRaw !== false) {
      transferSet.add(pos.buffer);
      transferSet.add(nor.buffer);
      transferSet.add(mat.buffer);
    } else {
      pos = nor = mat = null;
    }
  }

  const probe = new Float32Array(192);
  const pr = new Uint8Array(ab, probeOff, 192);
  for (let i = 0; i < 192; i++) {
    const u = pr[i] / 255;
    probe[i] = u * u * 6;
  }
  transferSet.add(probe.buffer);

  return {
    b, nv, ni, pos, nor, mat, pos4, nor4, col, idx, probe, bounds, gpuBytes,
    transferables: [...transferSet],
  };
}

// ================================================================ Frustum + Distance + Look-Direction Priority Queue
function boxOf(item) {
  if (!item) return [0, 0, 0, 0, 0, 0];
  if (Array.isArray(item) && item.length >= 6) return item;
  if (Array.isArray(item.b) && item.b.length >= 6) return item.b;
  if (item.min && item.max) return [item.min[0], item.max[0], item.min[1], item.max[1], item.min[2], item.max[2]];
  if (Array.isArray(item) && item.length === 3) {
    return [item[0] * 12, item[0] * 12 + 12, item[1] * 12 - 2, item[1] * 12 + 10, item[2] * 12, item[2] * 12 + 12];
  }
  return [0, 0, 0, 0, 0, 0];
}

function normalizeCam(cam) {
  if (!cam) return null;
  if (Array.isArray(cam)) return { pos: cam, dir: null, vel: null, frustum: null };
  const pos = cam.pos || cam.p || (cam.position ? [cam.position.x, cam.position.y, cam.position.z] : null);
  if (!pos) return null;
  let dir = cam.dir || cam.forward || null;
  if (dir) {
    const l = hyp(dir[0], dir[1], dir[2]);
    dir = l > 1e-5 ? [dir[0] / l, dir[1] / l, dir[2] / l] : null;
  }
  return {
    pos,
    dir,
    vel: cam.vel || null,
    frustum: cam.frustum || null,
    fovCos: typeof cam.fovCos === 'number' ? cam.fovCos : 0.56,
    maxDist: typeof cam.maxDist === 'number' ? cam.maxDist : 120,
    cancelDist: typeof cam.cancelDist === 'number' ? cam.cancelDist : 145,
  };
}

export function scoreRoomPriority(boxIn, camIn) {
  const b = boxOf(boxIn);
  const cam = normalizeCam(camIn);
  if (!cam) return { score: 0, dist: 0, dot: 0, inFrustum: true, stale: false };

  const [x0, x1, y0, y1, z0, z1] = b;
  const px = cam.pos[0], py = cam.pos[1], pz = cam.pos[2];
  const clx = px < x0 ? x0 : px > x1 ? x1 : px;
  const cly = py < y0 ? y0 : py > y1 ? y1 : py;
  const clz = pz < z0 ? z0 : pz > z1 ? z1 : pz;
  const cx = (x0 + x1) * 0.5, cy = (y0 + y1) * 0.5, cz = (z0 + z1) * 0.5;
  const rad = 0.5 * hyp(x1 - x0, y1 - y0, z1 - z0);

  const dx = clx - px, dy = cly - py, dz = clz - pz;
  const fallingDown = cam.vel && cam.vel[1] < -2.0 && cy < py;
  const yWeight = fallingDown ? 0.72 : 1.55;
  const dist = hyp(dx, dy * yWeight, dz);
  const rawDist = hyp(dx, dy, dz);

  // Direction from camera to box (use center when inside or very close to the AABB face)
  const tx = rawDist > 0.25 ? dx : cx - px;
  const ty = rawDist > 0.25 ? dy : cy - py;
  const tz = rawDist > 0.25 ? dz : cz - pz;
  const tLen = hyp(tx, ty, tz);

  let dot = 0;
  let inFrustum = true;
  if (cam.dir) {
    dot = tLen > 1e-4 ? (tx * cam.dir[0] + ty * cam.dir[1] + tz * cam.dir[2]) / tLen : 1;
    if (dot < -1) dot = -1;
    else if (dot > 1) dot = 1;
  }

  // Zero-GC AABB-vs-6-plane frustum test (or angular view-cone approximation when planes are absent)
  if (cam.frustum && Array.isArray(cam.frustum.planes) && cam.frustum.planes.length) {
    const planes = cam.frustum.planes;
    for (let i = 0; i < planes.length; i++) {
      const pl = planes[i], n = pl.normal;
      const vx = n.x >= 0 ? x1 : x0;
      const vy = n.y >= 0 ? y1 : y0;
      const vz = n.z >= 0 ? z1 : z0;
      if (n.x * vx + n.y * vy + n.z * vz + pl.constant < 0) {
        inFrustum = false;
        break;
      }
    }
  } else if (cam.dir) {
    const angPad = rad / Math.max(tLen, 0.75);
    inFrustum = rawDist < 2.2 || (dot + angPad) >= cam.fovCos;
  }

  // Velocity look-ahead boost (sprinting down corridors or falling down shafts)
  let velBoost = 0;
  if (cam.vel) {
    const vMag = hyp(cam.vel[0], cam.vel[1], cam.vel[2]);
    if (vMag > 0.5 && tLen > 1e-4) {
      const vDot = (tx * cam.vel[0] + ty * cam.vel[1] + tz * cam.vel[2]) / (tLen * vMag);
      if (vDot > 0.20) {
        velBoost = vDot * Math.min(2.6, vMag * 0.24) * (210 / (1 + dist * 0.08));
      }
    }
  }

  const base = 1000 / (1 + dist * 0.14);
  let mult = 1.0;
  if (cam.dir) {
    if (inFrustum && dot > 0.15) mult = 1.70 + 0.95 * dot;
    else if (inFrustum) mult = 1.32 + 0.32 * Math.max(0, dot);
    else if (dist < 10) mult = 0.68;
    else mult = 0.18 + 0.10 * Math.max(0, 1 + dot);
  }
  const score = base * mult + velBoost;
  const stale = dist > cam.cancelDist || (dist > cam.maxDist * 0.85 && !inFrustum && dot < -0.15);
  return { score, dist, dot, inFrustum, stale };
}

export class StreamingPriorityQueue {
  constructor(opts = {}) {
    this.maxDist = opts.maxDist ?? 120;
    this.cancelDist = opts.cancelDist ?? 145;
    this.items = new Map();
    this.cancelledCount = 0;
  }

  get size() { return this.items.size; }

  has(key) { return this.items.has(key); }

  enqueue(key, box, payload = null, opts = {}) {
    const prev = this.items.get(key);
    if (prev) {
      prev.box = boxOf(box);
      if (payload !== undefined) prev.payload = payload;
      if (opts.abort) prev.abort = opts.abort;
      return prev;
    }
    const entry = {
      key,
      box: boxOf(box),
      payload,
      abort: opts.abort || null,
      score: 0,
      dist: Infinity,
      dot: 0,
      inFrustum: true,
      stale: false,
      addedAt: typeof performance !== 'undefined' ? performance.now() : Date.now(),
    };
    this.items.set(key, entry);
    return entry;
  }

  cancel(key) {
    const entry = this.items.get(key);
    if (!entry) return false;
    this.items.delete(key);
    this.cancelledCount++;
    try { entry.abort?.(); } catch {}
    return true;
  }

  reprioritize(camIn) {
    const cam = normalizeCam(camIn);
    if (!cam) return [];
    const effCam = {
      ...cam,
      maxDist: camIn?.maxDist ?? this.maxDist,
      cancelDist: camIn?.cancelDist ?? this.cancelDist,
    };
    const ordered = [];
    for (const [key, entry] of this.items) {
      const s = scoreRoomPriority(entry.box, effCam);
      entry.score = s.score;
      entry.dist = s.dist;
      entry.dot = s.dot;
      entry.inFrustum = s.inFrustum;
      entry.stale = s.stale;
      if (s.stale) {
        this.items.delete(key);
        this.cancelledCount++;
        try { entry.abort?.(); } catch {}
      } else {
        ordered.push(entry);
      }
    }
    ordered.sort((a, b) => b.score - a.score || a.dist - b.dist);
    return ordered;
  }

  cancelStale(camIn) {
    const before = this.cancelledCount;
    this.reprioritize(camIn);
    return this.cancelledCount - before;
  }

  peekOrdered(camIn) {
    if (camIn) return this.reprioritize(camIn);
    return [...this.items.values()].sort((a, b) => b.score - a.score || a.dist - b.dist);
  }

  popBest(camIn) {
    const ordered = this.peekOrdered(camIn);
    if (!ordered.length) return null;
    const best = ordered[0];
    this.items.delete(best.key);
    return best;
  }

  clear(invokeAbort = false) {
    if (invokeAbort) {
      for (const entry of this.items.values()) {
        this.cancelledCount++;
        try { entry.abort?.(); } catch {}
      }
    }
    this.items.clear();
  }
}

// ================================================================ Adaptive 2019 iPad VRAM/Block Memory Governor & Disposal Auditor
export class MemoryGovernor {
  constructor(opts = {}) {
    const base = resolveMemoryTier(opts);
    this.tier = base.name;
    this.limits = { ...base, ...(opts.limits || {}) };
    this.entries = new Map(); // Insertion order = exact LRU order (oldest first)
    this.vramBytes = 0;
    this.blockCount = 0;
    this.roomPropCount = 0;
    this.peakVramBytes = 0;
    this.peakBlockCount = 0;
    this.evictions = 0;
    this.evictedBlocks = 0;
    this.evictedRooms = 0;
    this.evictedBytes = 0;
    this.geometriesCreated = 0;
    this.geometriesDisposed = 0;
    this.materialsCreated = 0;
    this.materialsDisposed = 0;
    this._disposedGeos = new WeakSet();
    this._disposedMats = new WeakSet();
    this._trackedGeos = new WeakSet();
    this._trackedMats = new WeakSet();
  }

  setTier(tierOrOpts) {
    const base = resolveMemoryTier(tierOrOpts);
    this.tier = base.name;
    this.limits = { ...base };
    this.enforce();
  }

  _collectResources(meshes) {
    const geos = [];
    const mats = [];
    const seenG = new Set();
    const seenM = new Set();
    const visit = obj => {
      if (!obj || typeof obj !== 'object') return;
      if (obj.geometry && typeof obj.geometry === 'object' && !seenG.has(obj.geometry)) {
        seenG.add(obj.geometry);
        geos.push(obj.geometry);
      }
      const mList = Array.isArray(obj.material) ? obj.material : obj.material ? [obj.material] : [];
      for (let i = 0; i < mList.length; i++) {
        const mat = mList[i];
        if (mat && typeof mat === 'object' && !mat.userData?.shared && !seenM.has(mat)) {
          seenM.add(mat);
          mats.push(mat);
        }
      }
      if (Array.isArray(obj.children)) {
        for (let i = 0; i < obj.children.length; i++) visit(obj.children[i]);
      }
    };
    if (Array.isArray(meshes)) {
      for (let i = 0; i < meshes.length; i++) visit(meshes[i]);
    } else if (meshes) {
      visit(meshes);
    }
    return { geos, mats };
  }

  register(id, info = {}) {
    if (this.entries.has(id)) {
      this.disposeEntry(id, false);
    }
    const kind = info.kind === 'room' ? 'room' : 'block';
    const meshes = Array.isArray(info.meshes) ? info.meshes : info.meshes ? [info.meshes] : [];
    const { geos, mats } = this._collectResources(meshes);
    const bytes = Math.max(0, typeof info.bytes === 'number' ? info.bytes : estimateMeshBytes(meshes));

    for (let i = 0; i < geos.length; i++) {
      if (!this._trackedGeos.has(geos[i])) {
        this._trackedGeos.add(geos[i]);
        this.geometriesCreated++;
      }
    }
    for (let i = 0; i < mats.length; i++) {
      if (!this._trackedMats.has(mats[i])) {
        this._trackedMats.add(mats[i]);
        this.materialsCreated++;
      }
    }

    const entry = {
      id,
      kind,
      key: info.key ?? id,
      bytes,
      meshes,
      geometries: geos,
      materials: mats,
      onEvict: info.onEvict || null,
      box: info.box ? boxOf(info.box) : null,
      pinned: !!info.pinned,
      lastTouch: typeof performance !== 'undefined' ? performance.now() : Date.now(),
    };
    this.entries.set(id, entry);
    this.vramBytes += bytes;
    if (kind === 'block') this.blockCount++;
    else this.roomPropCount++;

    if (this.vramBytes > this.peakVramBytes) this.peakVramBytes = this.vramBytes;
    if (this.blockCount > this.peakBlockCount) this.peakBlockCount = this.blockCount;

    if (info.enforce !== false) this.enforce(info.activeIds || null, id);
    return entry;
  }

  touch(id) {
    const entry = this.entries.get(id);
    if (!entry) return false;
    entry.lastTouch = typeof performance !== 'undefined' ? performance.now() : Date.now();
    this.entries.delete(id);
    this.entries.set(id, entry);
    return true;
  }

  // Record an entry already removed & disposed externally (e.g. by main.js)
  forgetExternal(id) {
    const entry = this.entries.get(id);
    if (!entry) return false;
    this.entries.delete(id);
    this.vramBytes = Math.max(0, this.vramBytes - entry.bytes);
    if (entry.kind === 'block') this.blockCount = Math.max(0, this.blockCount - 1);
    else this.roomPropCount = Math.max(0, this.roomPropCount - 1);
    for (let i = 0; i < entry.geometries.length; i++) {
      const g = entry.geometries[i];
      if (!this._disposedGeos.has(g)) {
        this._disposedGeos.add(g);
        this.geometriesDisposed++;
      }
    }
    for (let i = 0; i < entry.materials.length; i++) {
      const m = entry.materials[i];
      if (!this._disposedMats.has(m)) {
        this._disposedMats.add(m);
        this.materialsDisposed++;
      }
    }
    return true;
  }

  disposeEntry(id, isEviction = false) {
    const entry = this.entries.get(id);
    if (!entry) return false;
    this.entries.delete(id);
    this.vramBytes = Math.max(0, this.vramBytes - entry.bytes);
    if (entry.kind === 'block') this.blockCount = Math.max(0, this.blockCount - 1);
    else this.roomPropCount = Math.max(0, this.roomPropCount - 1);

    if (entry.onEvict) {
      try { entry.onEvict(entry); } catch {}
    }

    for (let i = 0; i < entry.geometries.length; i++) {
      const g = entry.geometries[i];
      if (!this._disposedGeos.has(g)) {
        this._disposedGeos.add(g);
        if (typeof g.dispose === 'function') g.dispose();
        this.geometriesDisposed++;
      }
    }
    for (let i = 0; i < entry.materials.length; i++) {
      const m = entry.materials[i];
      if (!this._disposedMats.has(m)) {
        this._disposedMats.add(m);
        if (typeof m.dispose === 'function') m.dispose();
        this.materialsDisposed++;
      }
    }

    if (isEviction) {
      this.evictions++;
      this.evictedBytes += entry.bytes;
      if (entry.kind === 'block') this.evictedBlocks++;
      else this.evictedRooms++;
    }
    return true;
  }

  _pickVictim(wantKind, activeIds, protectId) {
    let fallback = null;
    for (const entry of this.entries.values()) {
      if (entry.id === protectId) continue;
      if (wantKind && entry.kind !== wantKind) continue;
      const isActive = entry.pinned || (activeIds && activeIds.has(entry.id));
      if (!isActive) return entry;
      if (!fallback) fallback = entry;
    }
    return fallback;
  }

  enforce(activeIds = null, protectId = null) {
    let guard = this.entries.size + 4;
    let evicted = 0;
    while (guard-- > 0) {
      const overBlocks = this.blockCount > this.limits.maxBlocks;
      const overRooms = this.roomPropCount > this.limits.maxRoomProps;
      const overVram = this.vramBytes > this.limits.maxVramBytes;
      if (!overBlocks && !overRooms && !overVram) break;
      let victim = null;
      if (overBlocks) victim = this._pickVictim('block', activeIds, protectId);
      if (!victim && overRooms) victim = this._pickVictim('room', activeIds, protectId);
      if (!victim && overVram) victim = this._pickVictim(null, activeIds, protectId);
      if (!victim) break;
      this.disposeEntry(victim.id, true);
      evicted++;
    }
    return evicted;
  }

  // Synchronize with an external live Map of world blocks (such as main.js's `blocks`)
  syncExternalBlocks(blocks, scene, wallsSet, activePositions = [], wanted = null) {
    if (!(blocks instanceof Map)) return 0;
    // 1. Clean up governor entries that were removed externally
    for (const entry of [...this.entries.values()]) {
      if (entry.kind === 'block' && !blocks.has(entry.key)) {
        this.forgetExternal(entry.id);
      }
    }
    // 2. Register newly loaded blocks & touch visible/active ones
    const activeIds = new Set();
    for (const [k, e] of blocks) {
      if (!e || !e.done) continue;
      const id = 'block:' + k;
      const parts = Array.isArray(e.parts) ? e.parts : [];
      let vis = wanted ? wanted.has(k) : false;
      if (!wanted) for (let i = 0; i < parts.length; i++) if (parts[i]?.visible) { vis = true; break; }
      if (!wanted && !vis && activePositions.length && e.b) {
        const bx = e.b[0] * 12 + 6, by = e.b[1] * 12 + 4, bz = e.b[2] * 12 + 6;
        for (let i = 0; i < activePositions.length; i++) {
          const p = activePositions[i];
          const pp = Array.isArray(p) ? p : (p?.pos || p?.p);
          if (pp && hyp(bx - pp[0], by - pp[1], bz - pp[2]) < 24) { vis = true; break; }
        }
      }
      if (!this.entries.has(id)) {
        this.register(id, {
          kind: 'block',
          key: k,
          meshes: parts,
          box: e.b,
          enforce: false,
          onEvict: () => {
            wallsSet?.delete(e);
            for (let i = 0; i < parts.length; i++) scene?.remove?.(parts[i]);
            if (blocks.get(k) === e) blocks.delete(k);
          },
        });
      }
      // Prefer the complete camera plan over the last split-screen render pass.
      if (vis) {
        activeIds.add(id);
        this.touch(id);
      }
    }
    return this.enforce(activeIds);
  }

  disposeAll() {
    for (const id of [...this.entries.keys()]) {
      this.disposeEntry(id, false);
    }
  }

  stats() {
    let liveGeos = 0, liveMats = 0;
    for (const entry of this.entries.values()) {
      liveGeos += entry.geometries.length;
      liveMats += entry.materials.length;
    }
    const activeGeometries = this.geometriesCreated - this.geometriesDisposed;
    const activeMaterials = this.materialsCreated - this.materialsDisposed;
    return {
      tier: this.tier,
      vramBytes: this.vramBytes,
      vramMB: +(this.vramBytes / MB).toFixed(2),
      vramLimitBytes: this.limits.maxVramBytes,
      vramLimitMB: +(this.limits.maxVramBytes / MB).toFixed(2),
      blockCount: this.blockCount,
      blockLimit: this.limits.maxBlocks,
      roomPropCount: this.roomPropCount,
      roomPropLimit: this.limits.maxRoomProps,
      peakVramBytes: this.peakVramBytes,
      peakVramMB: +(this.peakVramBytes / MB).toFixed(2),
      peakBlockCount: this.peakBlockCount,
      evictions: this.evictions,
      evictedBlocks: this.evictedBlocks,
      evictedRooms: this.evictedRooms,
      evictedBytes: this.evictedBytes,
      geometriesCreated: this.geometriesCreated,
      geometriesDisposed: this.geometriesDisposed,
      activeGeometries,
      materialsCreated: this.materialsCreated,
      materialsDisposed: this.materialsDisposed,
      activeMaterials,
      leakedGeometries: Math.max(0, activeGeometries - liveGeos),
      leakedMaterials: Math.max(0, activeMaterials - liveMats),
    };
  }
}

// ================================================================ Rooms (Dynamic Furnishing + Off-Thread Streaming + Memory Governor)
export class Rooms {
  constructor(g) {
    this.g = g;
    this.turn = new Map();
    this.things = new Map();
    this.rooms = g.L.w.rooms;
    this.box = this.rooms.map(r => r.b);
    this.by = new Map();
    this.rooms.forEach((r, i) => {
      const b = r.b;
      if (KEEP.has(r.th)) return;
      for (let x = Math.floor((b[0] - 1) / 12); x <= Math.floor((b[1] + 1) / 12); x++)
        for (let y = Math.floor((b[2] - 1) / 12); y <= Math.floor((b[3] + 1) / 12); y++)
          for (let z = Math.floor((b[4] - 1) / 12); z <= Math.floor((b[5] + 1) / 12); z++) {
            const k = x + ',' + y + ',' + z;
            (this.by.get(k) || this.by.set(k, []).get(k)).push(i);
          }
    });
    this.q = [];
    this.walls = new Set();
    this.out = 0;

    // Wave-4 streaming & memory governance state
    const tierCfg = resolveMemoryTier(g);
    this.tier = tierCfg.name;
    this.governor = new MemoryGovernor({ tier: this.tier, limits: g.memoryLimits });
    this.roomQueue = new StreamingPriorityQueue({ maxDist: this.governor.limits.maxDist, cancelDist: this.governor.limits.cancelDist });
    this.blockQueue = new StreamingPriorityQueue({ maxDist: this.governor.limits.maxDist, cancelDist: this.governor.limits.cancelDist });
    this._pendingDecodes = new Map();
    this._jobSeq = 0;
    this._workerDecodes = 0;
    this._fallbackDecodes = 0;
    this._cancelledFetches = 0;
    this._prevCamPos = null;
    this._prevCamAt = 0;
    this._inferredDir = null;
    this._inferredVel = [0, 0, 0];
    this._camHint = null;
    this._govTick = 0;

    if (g.worker) {
      g.worker.onmessage = e => this._onWorkerMessage(e.data);
      g.worker.onerror = e => {
        console.warn('rooms', e?.message || 'worker error');
        this.out = 0;
        this.g.worker = null;
        this._drainPendingToFallback();
      };
    }
  }

  _onWorkerMessage(m) {
    if (!m) return;
    if (m.type === 'blockDecoded') {
      const job = this._pendingDecodes.get(m.id);
      if (!job) return;
      this._pendingDecodes.delete(m.id);
      if (job.cancelled) return;
      if (m.error) job.reject(new Error(m.error));
      else {
        this._workerDecodes++;
        job.resolve(m.result);
      }
      return;
    }
    if (m.type === 'batchDecoded') {
      const job = this._pendingDecodes.get(m.id);
      if (!job) return;
      this._pendingDecodes.delete(m.id);
      if (job.cancelled) return;
      if (m.error) job.reject(new Error(m.error));
      else {
        this._workerDecodes += Array.isArray(m.results) ? m.results.length : 1;
        job.resolve(m.results);
      }
      return;
    }
    // Room furnishing reply (compatible with legacy { i, t, r } and typed { type: 'room', i, t, r })
    this.out = 0;
    if (this.turn.get(m.i) === m.t) {
      this._workerDecodes++;
      this.put(m.i, m.r);
    }
  }

  _drainPendingToFallback() {
    for (const [id, job] of this._pendingDecodes) {
      this._pendingDecodes.delete(id);
      if (job.cancelled) continue;
      try {
        if (job.kind === 'batch') {
          const out = job.items.map(it => ({
            key: it.key,
            b: it.b,
            result: unpackBlockBuffer(it.buffer, it.b, (b, raw) => this.dress(b, raw), { keepRaw: job.keepRaw }),
          }));
          this._fallbackDecodes += out.length;
          job.resolve(out);
        } else if (job.fallbackBuffer) {
          const res = unpackBlockBuffer(job.fallbackBuffer, job.b, (b, raw) => this.dress(b, raw), { keepRaw: job.keepRaw });
          this._fallbackDecodes++;
          job.resolve(res);
        } else {
          job.reject(new Error('Worker failed after transferring buffer'));
        }
      } catch (err) {
        job.reject(err);
      }
    }
  }

  setTier(tierOrOpts) {
    this.governor.setTier(tierOrOpts);
    this.tier = this.governor.tier;
    this.roomQueue.maxDist = this.blockQueue.maxDist = this.governor.limits.maxDist;
    this.roomQueue.cancelDist = this.blockQueue.cancelDist = this.governor.limits.cancelDist;
  }

  setCameraHint(cam) {
    this._camHint = normalizeCam(cam);
  }

  // Decode a binary block mesh off the main thread using zero-copy Transferable ArrayBuffers,
  // with seamless synchronous/microtask main-thread fallback if Workers are unavailable.
  decodeBlock(key, b, buffer, opts = {}) {
    const keepRaw = opts.keepRaw !== false;
    if (!this.g.worker || opts.forceMainThread) {
      try {
        const res = unpackBlockBuffer(buffer, b, opts.dress === false ? null : (bb, raw) => this.dress(bb, raw), { keepRaw });
        this._fallbackDecodes++;
        return Promise.resolve(res);
      } catch (err) {
        return Promise.reject(err);
      }
    }
    const id = ++this._jobSeq;
    const ab = buffer instanceof ArrayBuffer ? buffer : buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
    // Optional turns snapshot for blocks intersecting turned rooms
    const blockRooms = this.by.get(b.join(','));
    let turns = null;
    if (blockRooms && opts.dress !== false) {
      for (let i = 0; i < blockRooms.length; i++) {
        const ri = blockRooms[i], t = this.turn.get(ri);
        if (t) (turns ||= []).push([ri, t]);
      }
    }
    return new Promise((resolve, reject) => {
      const job = { id, kind: 'block', key, b, keepRaw, cancelled: false, resolve, reject, fallbackBuffer: null };
      this._pendingDecodes.set(id, job);
      if (opts.signal) {
        const onAbort = () => this.cancelDecode(id);
        if (opts.signal.aborted) { onAbort(); return; }
        opts.signal.addEventListener('abort', onAbort, { once: true });
      }
      try {
        this.g.worker.postMessage({ type: 'decodeBlock', id, key, b, buffer: ab, turns, keepRaw }, [ab]);
      } catch {
        // Fallback if postMessage fails (e.g. detached or worker closed)
        this._pendingDecodes.delete(id);
        this.g.worker = null;
        try {
          const res = unpackBlockBuffer(ab, b, opts.dress === false ? null : (bb, raw) => this.dress(bb, raw), { keepRaw });
          this._fallbackDecodes++;
          resolve(res);
        } catch (err) {
          reject(err);
        }
      }
    });
  }

  decodeBatch(items, opts = {}) {
    const keepRaw = opts.keepRaw !== false;
    if (!this.g.worker || opts.forceMainThread) {
      try {
        const out = items.map(it => ({
          key: it.key,
          b: it.b,
          result: unpackBlockBuffer(it.buffer, it.b, opts.dress === false ? null : (bb, raw) => this.dress(bb, raw), { keepRaw }),
        }));
        this._fallbackDecodes += out.length;
        return Promise.resolve(out);
      } catch (err) {
        return Promise.reject(err);
      }
    }
    const id = ++this._jobSeq;
    const transfer = new Set();
    const wire = items.map(it => {
      const ab = it.buffer instanceof ArrayBuffer ? it.buffer : it.buffer.buffer.slice(it.buffer.byteOffset, it.buffer.byteOffset + it.buffer.byteLength);
      transfer.add(ab);
      return { key: it.key, b: it.b, buffer: ab };
    });
    return new Promise((resolve, reject) => {
      this._pendingDecodes.set(id, { id, kind: 'batch', items: wire, keepRaw, cancelled: false, resolve, reject });
      try {
        this.g.worker.postMessage({ type: 'decodeBatch', id, items: wire, keepRaw }, [...transfer]);
      } catch {
        this._pendingDecodes.delete(id);
        this.g.worker = null;
        try {
          const out = wire.map(it => ({
            key: it.key,
            b: it.b,
            result: unpackBlockBuffer(it.buffer, it.b, opts.dress === false ? null : (bb, raw) => this.dress(bb, raw), { keepRaw }),
          }));
          this._fallbackDecodes += out.length;
          resolve(out);
        } catch (err) {
          reject(err);
        }
      }
    });
  }

  cancelDecode(id) {
    const job = this._pendingDecodes.get(id);
    if (!job) return false;
    job.cancelled = true;
    this._pendingDecodes.delete(id);
    this._cancelledFetches++;
    try { this.g.worker?.postMessage({ type: 'cancel', id }); } catch {}
    return true;
  }

  prioritize(candidates, cam) {
    const norm = normalizeCam(cam) || this._camHint;
    if (!norm) return candidates.slice();
    return candidates
      .map(item => ({ item, meta: scoreRoomPriority(item.box || item.b || item, norm) }))
      .sort((a, b) => b.meta.score - a.meta.score || a.meta.dist - b.meta.dist)
      .map(x => x.item);
  }

  trackBlock(key, entry, activeIds = null) {
    if (!entry) return null;
    const parts = Array.isArray(entry.parts) ? entry.parts : entry.mesh ? [entry.mesh] : [];
    return this.governor.register('block:' + key, {
      kind: 'block',
      key,
      meshes: parts,
      bytes: entry.gpuBytes,
      box: entry.b || entry.box,
      activeIds,
      onEvict: entry.onEvict || (() => {
        this.walls.delete(entry);
        for (let i = 0; i < parts.length; i++) this.g.scene?.remove?.(parts[i]);
      }),
    });
  }

  evictToBudget(blocks = null, activePositions = []) {
    if (blocks instanceof Map) {
      return this.governor.syncExternalBlocks(blocks, this.g.scene, this.walls, activePositions);
    }
    return this.governor.enforce();
  }

  disposeAll(blocks = null) {
    for (const i of [...this.things.keys()]) this.clear(i);
    this.governor.disposeAll();
    if (blocks instanceof Map) blocks.clear();
    this.roomQueue.clear(true);
    this.blockQueue.clear(true);
    this.q.length = 0;
  }

  getStreamingStats() {
    const mem = this.governor.stats();
    return {
      ...mem,
      workerActive: !!this.g.worker,
      workerDecodes: this._workerDecodes,
      fallbackDecodes: this._fallbackDecodes,
      queuedRooms: this.q.length,
      queuedBlocks: this.blockQueue.size,
      inFlightJobs: this._pendingDecodes.size + (this.out ? 1 : 0),
      cancelledFetches: this._cancelledFetches + this.roomQueue.cancelledCount + this.blockQueue.cancelledCount,
    };
  }

  look(i) {
    const t = this.turn.get(i);
    if (!t || KEEP.has(this.rooms[i].th)) return null;
    const R = rng(mixup(Number(BigInt(this.g.seed) % 4294967291n), i + 1000, t)), l = this.rooms[i].l, s = R.of(l === 1 ? STYLE.slice(0, 11) : STYLE), c = R.of(TONE), k = R.r(.85, 1.5);
    return { s, c: c.map(v => v * k), alt: R.is(.35), R };
  }

  // the walls of one 12 m block, as they are now. What the server sent is kept beside it
  dress(b, d, geo) {
    const l = this.by.get(b.join(','));
    if (!l || !l.some(i => this.turn.has(i)) && !d.was) return;
    const looks = l.map(i => [this.box[i], this.look(i)]);
    if (!d.was) { d.was = { m: d.mat.slice(), c: d.col.slice() }; }
    const n = d.mat.length, { pos, nor, mat, col, was } = d, ox = b[0] * 12, oy = b[1] * 12, oz = b[2] * 12;
    for (let i = 0; i < n; i++) {
      const a = i * 3, x = ox + pos[a] / 1024 + nor[a] / 127 * .3, y = oy + pos[a + 1] / 1024 + nor[a + 1] / 127 * .3, z = oz + pos[a + 2] / 1024 + nor[a + 2] / 127 * .3;
      let k = null;
      for (const [q, s] of looks) if (x > q[0] - .1 && x < q[1] + .1 && y > q[2] - .1 && y < q[3] + .1 && z > q[4] - .1 && z < q[5] + .1) { k = s; break; }
      const o = was.m[i], j = i * 4;
      if (!k) { mat[i] = o; col[j] = was.c[j]; col[j + 1] = was.c[j + 1]; col[j + 2] = was.c[j + 2]; continue; }
      if (SWAP.has(o)) { const u = nor[a + 1]; mat[i] = u > 90 ? k.s[1] : u < -90 ? k.s[2] : k.alt && y - looks[0][0][2] < 1.4 ? k.s[3] : k.s[0]; } else mat[i] = o;
      for (let e = 0; e < 3; e++) col[j + e] = Math.min(255, was.c[j + e] * Math.sqrt(k.c[e]));
    }
    if (geo) this.g.rewall(geo, mat);
  }

  // ---- what stands in it now
  clear(i) {
    const id = 'room:' + i;
    if (this.governor.entries.has(id)) {
      this.governor.disposeEntry(id, false);
      return;
    }
    const t = this.things.get(i);
    if (!t) return;
    for (const m of t.m) {
      this.g.scene?.remove?.(m);
      m.geometry?.dispose?.();
      if (m.material && !m.material.userData?.shared) m.material.dispose?.();
      this.g.unplace?.(m);
    }
    this.g.L2?.solidsOut?.(t.s);
    this.things.delete(i);
  }

  fill(i) {
    this.clear(i);
    const r = this.plan(i);
    if (r) {
      this._fallbackDecodes++;
      this.put(i, { ...r, geo: this.g.model(r.P) });
    }
  }

  // the shapes and the solid boxes of one room, worked out from its number alone. Runs in a worker (rooms-worker.js), because a big room takes a while
  plan(i) {
    const k = this.look(i), r = this.rooms[i], b = r.b;
    if (!k) return null;
    const R = k.R, W = b[1] - b[0], D = b[5] - b[4], H = b[3] - b[2], w = this.g.L.w;
    if (Math.min(W, D) < 4.2 || R.is(.15)) return null;
    const y = b[2], world = this.g.world, hit = [], P = [], S = [];
    const wet = w.water.filter(q => q.b[1] > b[0] && q.b[0] < b[1] && q.b[3] > b[4] && q.b[2] < b[5]), near = [...w.uses.map(u => [u.p, 2.6]), ...(w.loot || []).map(u => [u.p || u, 1.6]), ...w.spawns.map(u => [u.p, 5]), ...(this.g.doors || []).map(d => [d.p, 4]), ...(w.lifts || []).map(u => [[(u.x?.[0] + u.x?.[1]) / 2, y, (u.z?.[0] + u.z?.[1]) / 2], 5])].filter(([p, e]) => Array.isArray(p) && p[0] > b[0] - e && p[0] < b[1] + e && p[2] > b[4] - e && p[2] < b[5] + e), cuts = w.cuts.filter(c => c.b[1] > b[0] - 1 && c.b[0] < b[1] + 1 && c.b[5] > b[4] - 1 && c.b[4] < b[5] + 1 && c.b[2] < b[3] && c.b[3] > b[2] - 1), sl = this.g.L.slides.filter(q => q.bb[0][0] < b[1] + 3 && q.bb[0][1] > b[0] - 3 && q.bb[2][0] < b[5] + 3 && q.bb[2][1] > b[4] - 3);
    // free floor all round it: people walk past, never into a doorway that is shut
    const free = (x, z, e, h) => { if (x - e < b[0] + 1.7 || x + e > b[1] - 1.7 || z - e < b[4] + 1.7 || z + e > b[5] - 1.7) return false; for (const q of wet) if (x + e > q.b[0] - .6 && x - e < q.b[1] + .6 && z + e > q.b[2] - .6 && z - e < q.b[3] + .6) return false; for (const [p, f] of near) if (hyp(p[0] - x, p[2] - z) < e + f) return false; for (const c of cuts) { const dx = Math.max(c.b[0] - x, x - c.b[1], 0), dz = Math.max(c.b[4] - z, z - c.b[5], 0); if (hyp(dx, dz) < e + 2) return false; } for (const [a, c, f] of hit) if (Math.max(Math.abs(a - x), Math.abs(c - z)) < e + f + 1.7) return false; for (const q of sl) for (let i = 0; i < q.C.length; i += 3) if (hyp(q.C[i][0] - x, q.C[i][2] - z) < e + 3 && Math.abs(q.C[i][1] - y) < H + 4) return false; for (const u of [-1, -.5, 0, .5, 1]) for (const v of [-1, -.5, 0, .5, 1]) { const px = x + u * (e + .5), pz = z + v * (e + .5); if (!world.at(px, y - .3, pz)) return false; for (let q = .4; q < Math.min(h, H - .3); q += 1) if (world.at(px, y + q, pz)) return false; } return true; };
    const PAL = [['#d9dedc','#aab4b3'],['#6fa9ad','#d5dddb'],['#8b8f8e','#5e6463'],['#c9bda6','#8c7f69'],['#3a4245','#7e8b8d'],['#8f3a2c','#d6d2c8'],['#6b4b33','#a58563']], [c1, c2] = R.of(PAL), col = R.is(.5) ? c1 : c2, at = (x, z, e) => hit.push([x, z, e]), solid = (x0, x1, y0, y1, z0, z1) => S.push({ t: 'b', b: [x0, x1, y0, y1, z0, z1], m: 1 }), bx = (x, yy, z, a, h, d, c = c1, e = 0, r) => P.push(['b', [x, yy + h / 2, z], [a, h, d], c, e, r]), box = (x, yy, z, a, h, d, c, e) => { bx(x, yy, z, a, h, d, c, e); if (yy < y + 2.2) solid(x - a / 2, x + a / 2, yy, yy + h, z - d / 2, z + d / 2); };
    const cx = (b[0] + b[1]) / 2, cz = (b[4] + b[5]) / 2, many = (n, e, h, f) => { let c = 0; for (let t = 0; t < n * 9 && c < n; t++) { const x = R.r(b[0] + 1.7 + e, b[1] - 1.7 - e), z = R.r(b[4] + 1.7 + e, b[5] - 1.7 - e); if (!free(x, z, e, h)) continue; at(x, z, e); f(x, z, c++); } return c; }, grid = (g, e, h, f) => { const nx = Math.floor((W - 4) / g), nz = Math.floor((D - 4) / g); for (let i = 0; i <= nx; i++) for (let j = 0; j <= nz; j++) { const x = cx + (i - nx / 2) * g, z = cz + (j - nz / 2) * g; if (free(x, z, e, h)) f(x, z, i, j); } }, area = W * D, few = Math.max(1, Math.min(9, area / 45 | 0));
    const door = (x, z, s, a) => { const w = 1.0 * s, h = 2.1 * s, X = a ? 0 : 1, Z = a ? 1 : 0; for (const e of [-1, 1]) box(x + X * e * (w / 2 + .08 * s), y, z + Z * e * (w / 2 + .08 * s), a ? .2 * s : .16 * s, h, a ? .16 * s : .2 * s, c1); bx(x, y + h, z, a ? .2 * s : w + .32 * s, .16 * s, a ? w + .32 * s : .2 * s, c1); return [w, h, X, Z]; };
    void door;
    const T = {
      pillars: () => { const g = R.r(3.6, 6.5), e = R.r(.25, .6), rnd = R.is(.4); grid(g, e, H, (x, z) => { if (rnd) { P.push(['s', [x, y + H / 2, z], [e * 2, H, e * 2], c1]); solid(x - e * .7, x + e * .7, y, y + H, z - e * .7, z + e * .7); bx(x, y, z, e * 2.5, .3, e * 2.5, c1); } else box(x, y, z, e * 2, H, e * 2, c1); }); },
      chairs: () => { const o = R.n(4), f = (x, z) => { const d = [[0, 1], [1, 0], [0, -1], [-1, 0]][o]; bx(x, y + .42, z, .44, .06, .44, col); solid(x - .22, x + .22, y, y + .48, z - .22, z + .22); bx(x - d[0] * .2, y + .48, z - d[1] * .2, d[0] ? .05 : .44, .5, d[0] ? .44 : .05, col); for (const u of [-1, 1]) for (const v of [-1, 1]) bx(x + u * .19, y, z + v * .19, .045, .42, .045, '#4b5252'); }; R.is(.5) ? grid(R.r(1.9, 2.6), .3, 1.2, f) : many(1, .3, 1, f); },
      lamps: () => many(few, .4, 2.5, (x, z) => { const h = R.r(1.2, 2.1); bx(x, y, z, .3, .05, .3, '#3c4243'); box(x, y, z, .05, h, .05, '#3c4243'); P.push(['s', [x, y + h + .12, z], [.34, .34, .34], '#ffe0b0', 1.5]); }),
      hang: () => { for (let i = 0; i < few * 3; i++) { const l = R.r(.3, Math.max(.4, H - 2.7)), x = R.r(b[0] + 1, b[1] - 1), z = R.r(b[4] + 1, b[5] - 1); if (H - l < 2.4) continue; bx(x, y + H - l, z, .025, l, .025, '#2b3031'); R.is(.5) ? P.push(['s', [x, y + H - l, z], [.22, .22, .22], c1, R.is(.4) ? 1.1 : 0]) : bx(x, y + H - l - .4, z, .5, .4, .06, c2); } },
      shelves: () => many(few, 1.0, 2.4, (x, z) => { const a = R.is(.5); solid(x - (a ? .2 : .9), x + (a ? .2 : .9), y, y + 2.1, z - (a ? .9 : .2), z + (a ? .9 : .2)); for (const e of [-1, 1]) bx(x + (a ? 0 : e * .9), y, z + (a ? e * .9 : 0), a ? .4 : .06, 2.1, a ? .06 : .4, c1); for (let j = 0; j < 5; j++) { bx(x, y + .05 + j * .5, z, a ? .4 : 1.8, .05, a ? 1.8 : .4, c1); for (let q = 0; q < 5 && j < 4; q++) if (R.is(.6)) { const u = -.7 + q * .34, hh = R.r(.18, .4); bx(x + (a ? 0 : u), y + .1 + j * .5, z + (a ? u : 0), a ? .26 : R.r(.08, .28), hh, a ? R.r(.08, .28) : .26, R.of(['#7a3a2e', '#c9bda6', '#40565c', '#d5dddb', '#8c7f69'])); } } }),
      sofas: () => many(Math.min(3, few), 1.9, 1.2, (x, z) => { const o = R.n(4), [X, Z] = [[1, 0], [0, 1], [-1, 0], [0, -1]][o], fab = R.of(['#5b6b5a', '#7a4a36', '#8c8576', '#394a5c', '#a3925f']), leg = '#2a1d14', seat = (u, v, w, d) => { const a = Z ? [w, d] : [d, w], px = x + X * v + Z * u, pz = z + Z * v + X * u; return [px, pz, a]; }, put3 = (u, v, yy, w, h, d, c) => { const [px, pz, a] = seat(u, v, w, d); bx(px, y + yy, pz, a[0], h, a[1], c); };
        put3(0, -.75, .16, 2.1, .26, .86, fab); for (const u of [-.5, .5]) { put3(u, -.70, .40, .94, .17, .74, fab); put3(u, -1.06, .52, .92, .46, .20, fab); } for (const u of [-1.12, 1.12]) put3(u, -.75, .16, .20, .50, .90, fab); put3(0, -1.16, .16, 2.4, .66, .14, fab); for (const u of [-1, 1]) for (const v of [-.42, -1.08]) put3(u, v, 0, .06, .16, .06, leg); put3(R.r(-.7, .7), -.86, .56, .40, .36, .16, R.of(['#c9a13a', '#b5533c', '#d8d2c2']));
        put3(0, .45, .36, 1.15, .05, .62, '#5a3d28'); put3(0, .45, .16, .98, .03, .50, '#5a3d28'); for (const u of [-.52, .52]) for (const v of [.19, .71]) put3(u, v, 0, .05, .36, .05, leg); put3(-.2, .42, .41, .30, .03, .22, '#8f3a2c'); put3(0, .1, .002, 3.0, .014, 2.3, R.of(['#6d3b32', '#33495a', '#8f8568']));
        const [ax, az, aa] = seat(0, -.78, 2.4, .95), [tx, tz, ta] = seat(0, .45, 1.15, .62); solid(ax - aa[0] / 2, ax + aa[0] / 2, y, y + .55, az - aa[1] / 2, az + aa[1] / 2); solid(tx - ta[0] / 2, tx + ta[0] / 2, y, y + .41, tz - ta[1] / 2, tz + ta[1] / 2); }),
      dining: () => many(Math.min(4, few), 1.5, 1.2, (x, z) => { const top = R.of(['#6f4a2e', '#8a6844', '#d9d4c8']), leg = '#3a2718', q = R.r(1.3, 1.7), a = R.is(.5), w = a ? q : .85, d = a ? .85 : q; bx(x, y + .71, z, w, .045, d, top); bx(x, y + .62, z, w - .16, .09, d - .16, top); for (const u of [-1, 1]) for (const v of [-1, 1]) bx(x + u * (w / 2 - .08), y, z + v * (d / 2 - .08), .06, .71, .06, leg); solid(x - w / 2, x + w / 2, y, y + .755, z - d / 2, z + d / 2);
        for (const s2 of [-1, 1]) for (const u of [-.36, .36]) { const px = x + (a ? u : s2 * .78), pz = z + (a ? s2 * .78 : u), bxx = a ? 0 : s2 * .19, bz = a ? s2 * .19 : 0; bx(px, y + .43, pz, .42, .04, .42, top); for (const e of [-1, 1]) { bx(px + (a ? e * .18 : bxx), y, pz + (a ? bz : e * .18), .035, .90, .035, leg); bx(px + (a ? e * .18 : -bxx), y, pz + (a ? -bz : e * .18), .035, .43, .035, leg); } for (const h of [.62, .78]) bx(px + bxx, y + h, pz + bz, a ? .36 : .03, .07, a ? .03 : .36, leg); solid(px - .2, px + .2, y, y + .47, pz - .2, pz + .2); } for (const u of [-.3, .3]) { P.push(['y', [x + (a ? u : 0), y + .765, z + (a ? 0 : u)], [.24, .018, .24], '#eceae2']); P.push(['y', [x + (a ? u + .17 : .17), y + .81, z + (a ? .1 : u)], [.07, .10, .07], '#bcd0d2']); } }),
      bathroom: () => many(Math.min(3, few), 1.7, 1.3, (x, z) => { const W1 = '#eef0ee', S1 = '#a9b1b4';
        bx(x - .5, y + .14, z, .82, .10, 1.72, W1); for (const e of [-1, 1]) { bx(x - .5 + e * .37, y + .20, z, .10, .42, 1.72, W1); bx(x - .5, y + .20, z + e * .82, .82, .42, .10, W1); } bx(x - .5, y + .46, z, .66, .012, 1.56, '#8fc3cc'); for (const u of [-1, 1]) for (const v of [-1, 1]) P.push(['s', [x - .5 + u * .3, y + .07, z + v * .68], [.11, .15, .11], S1, -.9]); P.push(['y', [x - .5, y + .78, z - .80], [.04, .34, .04], S1, -.9], ['y', [x - .5, y + .94, z - .70], [.035, .22, .035], S1, -.9, [1.5708, 0, 0]]); solid(x - .92, x - .08, y, y + .62, z - .87, z + .87);
        P.push(['y', [x + .75, y + .36, z - .45], [.16, .72, .16], W1], ['s', [x + .75, y + .80, z - .45], [.58, .24, .46], W1], ['s', [x + .75, y + .86, z - .45], [.44, .14, .33], '#c9d3d3'], ['y', [x + .75, y + .98, z - .64], [.03, .20, .03], S1, -.9]); bx(x + .75, y, z - .72, .66, 1.95, .05, '#6b7a7c'); bx(x + .75, y + 1.18, z - .69, .52, .68, .02, '#dfe9ea', 0); solid(x + .42, x + 1.08, y, y + .88, z - .75, z - .2);
        P.push(['y', [x + .75, y + .17, z + .55], [.24, .34, .30], W1], ['s', [x + .75, y + .38, z + .52], [.40, .16, .52], W1], ['s', [x + .75, y + .44, z + .52], [.38, .05, .50], '#f6f6f2']); bx(x + .75, y + .36, z + .86, .42, .42, .18, W1); solid(x + .55, x + .95, y, y + .44, z + .28, z + .95); }),
      beds: () => many(Math.min(5, few), 1.35, 1.2, (x, z) => { const f = R.of(['#5d4430', '#d6d8d6', '#3c4346']), c = R.of(['#7f93a0', '#a34a3b', '#6f7f5e', '#d8cda8']); bx(x, y + .22, z, .98, .10, 2.02, f); bx(x, y + .30, z, .92, .20, 1.94, '#efece2'); bx(x, y + .36, z + .30, .98, .18, 1.36, c); bx(x, y + .49, z - .72, .62, .12, .38, '#f7f5ee'); bx(x, y, z - 1.02, 1.0, .95, .05, f); bx(x, y, z + 1.02, 1.0, .55, .05, f); for (const e of [-1, 1]) for (const v of [-1, 1]) bx(x + e * .44, y, z + v * .96, .06, .22, .06, f); bx(x + .82, y, z - .80, .42, .48, .38, f); P.push(['y', [x + .82, y + .60, z - .80], [.05, .24, .05], '#8d9396', -.7], ['k', [x + .82, y + .80, z - .80], [.28, .22, .28], '#ffe2b4', .9]); solid(x - .5, x + .5, y, y + .52, z - 1.05, z + 1.05); solid(x + .6, x + 1.04, y, y + .48, z - 1, z - .6); }),
      loungers: () => many(Math.min(6, few + 1), 1.25, 1.0, (x, z) => { const c = R.of(['#e9e6da', '#3f8f9c', '#d9a441']), fr = '#dfe3e2'; for (const e of [-1, 1]) { bx(x + e * .31, y + .27, z + .05, .05, .05, 1.9, fr); for (const v of [-.75, .8]) bx(x + e * .31, y, z + v, .05, .27, .05, fr); } for (let i = 0; i < 8; i++) bx(x, y + .31, z - .10 + i * .145, .60, .035, .115, c); for (let i = 0; i < 5; i++) bx(x, y + .35 + i * .105, z - .22 - i * .10, .60, .035, .12, c, 0, [.82, 0, 0]); solid(x - .34, x + .34, y, y + .36, z - .7, z + 1); if (R.is(.6)) { bx(x + .72, y + .40, z - .2, .40, .03, .40, fr); P.push(['y', [x + .72, y + .2, z - .2], [.05, .40, .05], fr], ['y', [x + .72, y + .49, z - .2], [.07, .13, .07], '#e7b45a']); } }),
      lockers: () => many(few, 1.1, 2.1, (x, z) => { const a = R.is(.5), c = R.of(['#4f7480', '#8a4436', '#7d8784', '#b08a3a']), n = 5; for (let i = 0; i < n; i++) { const u = (i - (n - 1) / 2) * .40, px = x + (a ? 0 : u), pz = z + (a ? u : 0); bx(px, y + .08, pz, a ? .46 : .385, 1.86, a ? .385 : .46, c); for (const f of [-1, 1]) { for (let k = 0; k < 4; k++) bx(px + (a ? f * .232 : 0), y + 1.55 + k * .055, pz + (a ? 0 : f * .232), a ? .01 : .20, .018, a ? .20 : .01, '#1d2224'); bx(px + (a ? f * .24 : .12), y + 1.0, pz + (a ? .12 : f * .24), .03, .13, .03, '#c4cacb', -.8); } } bx(x, y, z, a ? .42 : n * .40 - .04, .08, a ? n * .40 - .04 : .42, '#23282a'); solid(x - (a ? .23 : n * .2), x + (a ? .23 : n * .2), y, y + 1.94, z - (a ? n * .2 : .23), z + (a ? n * .2 : .23)); }),
      plants: () => many(few + 1, .5, 2, (x, z) => { const h = R.r(.7, 1.5), n = 9; P.push(['y', [x, y + .2, z], [.44, .40, .44], R.of(['#b0603c', '#e4e2da', '#4a5052'])], ['y', [x, y + .40, z], [.39, .02, .39], '#33241a'], ['y', [x, y + .4 + h * .25, z], [.05, h * .5, .05], '#5b4630']); for (let i = 0; i < n; i++) { const t = i / n * TAU * 1.6, l = R.r(.35, .62) * h * .8; P.push(['s', [x + Math.sin(t) * l * .42, y + .5 + h * (.35 + .5 * i / n), z + Math.cos(t) * l * .42], [.15, .035, l], R.of(['#3f6d33', '#557f3a', '#2f5a35']), 0, [-.45, t, 0]]); } solid(x - .2, x + .2, y, y + .45, z - .2, z + .2); }),
      desks: () => many(Math.min(5, few), 1.2, 1.2, (x, z) => { const t = R.of(['#8a6844', '#cfd3d2']); bx(x, y + .70, z, 1.45, .04, .72, t); for (const e of [-1, 1]) bx(x + e * .69, y, z, .05, .70, .66, '#6d7476'); bx(x + .45, y + .1, z + .03, .40, .58, .58, '#8f9698'); for (let k = 0; k < 3; k++) bx(x + .45, y + .24 + k * .18, z + .33, .14, .02, .03, '#2b2f31'); bx(x - .15, y + .74, z - .12, .46, .36, .38, '#c9c3ad'); bx(x - .15, y + .79, z + .078, .36, .26, .02, '#1b2a26'); bx(x - .15, y + .74, z + .24, .46, .03, .16, '#d6d0bc'); P.push(['y', [x - .1, y + .24, z + .85], [.06, .40, .06], '#2b2f31'], ['y', [x - .1, y + .03, z + .85], [.52, .05, .52], '#2b2f31']); bx(x - .1, y + .44, z + .85, .46, .08, .44, '#3d4a58'); bx(x - .1, y + .58, z + 1.07, .42, .42, .06, '#3d4a58'); solid(x - .73, x + .73, y, y + .74, z - .36, z + .36); solid(x - .35, x + .15, y, y + .5, z + .62, z + 1.1); }),
    };
    const names = Object.keys(T);
    for (let j = 0; j < (area > 220 ? 3 : R.is(.4) ? 2 : 1); j++) {
      const n = R.of({ pool: ['loungers', 'loungers', 'bathroom', 'plants', 'lockers'], tight: ['lockers', 'shelves', 'desks'], castle: ['beds', 'dining', 'shelves', 'lamps'] }[r.th] || names);
      T[n]();
    }
    return P.length ? { P: P.slice(0, 900), S, at: [cx, y + Math.min(1, H * .3), cz] } : null;
  }

  put(i, r) {
    this.clear(i);
    if (!r) return;
    const { stuffMat, entMat, T } = this.g;
    if (r.a) {
      r.geo = new T.BufferGeometry();
      for (const k in r.a) r.geo.setAttribute(k, new T.BufferAttribute(...r.a[k]));
      if (r.bounds && T.Box3 && T.Vector3 && T.Sphere) {
        r.geo.boundingBox = new T.Box3(new T.Vector3(...r.bounds.min), new T.Vector3(...r.bounds.max));
        r.geo.boundingSphere = new T.Sphere(new T.Vector3(...r.bounds.center), r.bounds.radius);
      }
    }
    const matFn = stuffMat || entMat;
    const e = new T.Mesh(r.geo, typeof matFn === 'function' ? matFn() : null);
    this.g.place(e, r.at, .3);
    this.g.L2.solidsIn(r.S);
    const rec = { m: [e], s: r.S };
    this.things.set(i, rec);

    // Register with MemoryGovernor so evicted room props always dispose geometry + material cleanly
    const bytes = typeof r.gpuBytes === 'number' ? r.gpuBytes : estimateMeshBytes(e);
    this.governor.register('room:' + i, {
      kind: 'room',
      key: i,
      meshes: [e],
      bytes,
      box: this.box[i],
      onEvict: () => {
        const cur = this.things.get(i);
        if (!cur) return;
        for (const m of cur.m) {
          this.g.scene?.remove?.(m);
          this.g.unplace?.(m);
        }
        this.g.L2?.solidsOut?.(cur.s);
        this.things.delete(i);
      },
    });
  }

  turns(l) {
    for (const [i, t] of l) {
      if (this.turn.get(i) === t || !this.rooms[i]) continue;
      this.turn.set(i, t);
      if (!this.q.includes(i)) this.q.push(i);
      this.roomQueue.enqueue(i, this.box[i], { i, t });
    }
  }

  _buildCameraFromAt(at, camOpts) {
    if (camOpts) return normalizeCam(camOpts);
    if (this._camHint) return this._camHint;
    if (!at || !at.length) return null;
    const first = at[0];
    if (!Array.isArray(first)) return normalizeCam(first);
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (this._prevCamPos) {
      const dt = Math.max(0.016, (now - this._prevCamAt) / 1000);
      const dx = first[0] - this._prevCamPos[0], dy = first[1] - this._prevCamPos[1], dz = first[2] - this._prevCamPos[2];
      const moved = hyp(dx, dy, dz);
      if (moved > 0.04 && moved < 25) {
        this._inferredVel[0] = dx / dt;
        this._inferredVel[1] = dy / dt;
        this._inferredVel[2] = dz / dt;
        this._inferredDir = [dx / moved, dy / moved, dz / moved];
      } else if (moved >= 25) {
        this._inferredVel[0] = this._inferredVel[1] = this._inferredVel[2] = 0;
        this._inferredDir = null;
      }
    }
    this._prevCamPos = [first[0], first[1], first[2]];
    this._prevCamAt = now;
    return {
      pos: first,
      dir: this._inferredDir,
      vel: this._inferredVel,
      frustum: null,
      maxDist: this.governor.limits.maxDist,
      cancelDist: this.governor.limits.cancelDist,
    };
  }

  // a little each picture, so nobody feels it: one wall repainted, one prioritized room requested, and periodic VRAM governance
  update(blocks, at = [], camOpts = null) {
    if (this.walls.size) {
      const e = this.walls.values().next().value;
      this.walls.delete(e);
      if (e.d) this.dress(e.b, e.d, e.geo);
    }

    // Periodic adaptive VRAM & block LRU governance (every ~12 frames on compact, ~30 frames on high)
    const govEvery = this.tier === 'compact' ? 12 : 30;
    if (blocks instanceof Map && (++this._govTick % govEvery === 0)) {
      this.governor.syncExternalBlocks(blocks, this.g.scene, this.walls, at, this.wantedBlocks);
    }

    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (!this.q.length || (this.out && now - this.out < 8000)) return;

    let bi = -1;
    if (!at.length && !camOpts && !this._camHint) {
      bi = 0;
    } else {
      const primaryCam = this._buildCameraFromAt(at, camOpts);
      const maxD = this.governor.limits.maxDist;
      let bestScore = -1;
      for (let j = 0; j < this.q.length; j++) {
        const i = this.q[j], b = this.box[i];
        let roomBest = -1;
        if (primaryCam) {
          const s = scoreRoomPriority(b, primaryCam);
          if (s.dist <= maxD && s.score > roomBest) roomBest = s.score;
        }
        for (let k = 1; k < at.length; k++) {
          const s = scoreRoomPriority(b, at[k]);
          if (s.dist <= maxD && s.score > roomBest) roomBest = s.score;
        }
        if (roomBest > bestScore) {
          bestScore = roomBest;
          bi = j;
        }
      }
    }
    if (bi < 0) return;

    const [i] = this.q.splice(bi, 1), b = this.box[i];
    this.roomQueue.items.delete(i);
    if (this.g.worker) {
      this.out = now;
      this.g.worker.postMessage({ type: 'room', i, t: this.turn.get(i) });
    } else {
      this.fill(i);
    }

    if (blocks instanceof Map) {
      for (const e of blocks.values()) {
        if (e.d && b[0] < e.b[0] * 12 + 13 && b[1] > e.b[0] * 12 - 1 && b[2] < e.b[1] * 12 + 13 && b[3] > e.b[1] * 12 - 1 && b[4] < e.b[2] * 12 + 13 && b[5] > e.b[2] * 12 - 1) {
          this.walls.add(e);
        }
      }
    }
  }
}
