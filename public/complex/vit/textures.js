// Surfaces, drawn from scratch. Each has a real size in metres, a relief in
// metres, a colour and a roughness, and repeats without a seam.

const seedless = (x, y) => {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}
const wrap = (v, n) => ((v % n) + n) % n
/** Value noise that repeats every `n` cells. */
const noise = (x, y, n, m = n, s = 0) => {
  x *= n
  y *= m
  const i = Math.floor(x), j = Math.floor(y)
  let u = x - i, v = y - j
  u = u * u * (3 - 2 * u)
  v = v * v * (3 - 2 * v)
  const a = wrap(i, n) + s * 131, b = wrap(i + 1, n) + s * 131, c = wrap(j, m), d = wrap(j + 1, m)
  const p = seedless(a, c), q = seedless(b, c), r = seedless(a, d), t = seedless(b, d)
  return p + (q - p) * u + (r - p) * v + (p - q - r + t) * u * v
}
const fbm = (x, y, n, m, s, o = 4) => {
  let sum = 0, k = 0.5, all = 0
  for (let i = 0; i < o; i++) {
    sum += k * noise(x, y, n << i, m << i, s + i)
    all += k
    k *= 0.5
  }
  return sum / all
}
const step = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}
const mix = (a, b, t) => a + (b - a) * t
/** Distance to the nearest and next cell centre, and the cell. */
const cells = (x, y, n, m, s, jitter = 0.8) => {
  x *= n
  y *= m
  let one = 9, two = 9, id = 0
  for (let j = Math.floor(y) - 1; j <= Math.floor(y) + 1; j++) {
    for (let i = Math.floor(x) - 1; i <= Math.floor(x) + 1; i++) {
      const a = wrap(i, n), b = wrap(j, m)
      const dx = i + 0.5 + jitter * (seedless(a + s * 17, b) - 0.5) - x
      const dy = j + 0.5 + jitter * (seedless(a, b + s * 29) - 0.5) - y
      const d = Math.hypot(dx, dy)
      if (d < one) (two = one), (one = d), (id = seedless(a + 5, b + s + 9))
      else if (d < two) two = d
    }
  }
  return [one, two, id]
}
/** Bricks in a bond: distance to the joint in metres, and a random number. */
const bond = (x, y, w, h, across, up, shift = 0.5, wobble = 0) => {
  const X = x * w, Y = y * h, bw = w / across, bh = h / up
  const wy = Y + wobble * (noise(x, y, 23, 23, 4) - 0.5)
  const row = Math.floor(wy / bh)
  const xx = X + wrap(row, 2) * shift * bw + wobble * (noise(x, y, 19, 19, 7) - 0.5)
  const col = Math.floor(xx / bw)
  const u = xx - col * bw, v = wy - row * bh
  return [Math.min(u, bw - u, v, bh - v), seedless(wrap(col, across) + 3, wrap(row, up) + 11), u / bw, v / bh]
}
const tone = (c, k) => [c[0] * k, c[1] * k, c[2] * k]
const blend = (a, b, t) => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)]

const grain = (x, y, s) => {
  // Along x: long streaks, with the rings of a flat-sawn board.
  const warp = fbm(x, y, 2, 6, s, 3)
  const ring = Math.sin((y * 9 + warp * 5) * Math.PI * 2) * 0.5 + 0.5
  return 0.45 * ring + 0.35 * noise(x, y, 6, 160, s + 9) + 0.2 * noise(x, y, 14, 420, s + 3)
}
const plain = (rough, bump, vary = 0.05) => (x, y, c) => {
  const big = fbm(x, y, 3, 3, 1), fine = fbm(x, y, 40, 40, 2, 3)
  return [bump * (0.6 * big + 0.4 * fine), tone(c, 1 - vary + 2 * vary * (0.7 * big + 0.3 * fine)), rough + 0.08 * (fine - 0.5)]
}
const weave = (n, m, relief, rough = 0.95) => (x, y, c) => {
  const a = Math.sin(x * n * Math.PI * 2), b = Math.sin(y * m * Math.PI * 2)
  const over = a * b > 0 ? Math.abs(a) : Math.abs(b)
  const mel = noise(x, y, 60, 60, 3)
  return [relief * over, tone(c, 0.78 + 0.16 * over + 0.12 * mel), rough]
}

/** name: [width, height, pixels, draw(x, y, colour) -> [relief, colour, roughness]] */
const RECIPES = {
  brick: [0.9, 0.6, 1024, (x, y, c) => {
    const [d, id] = bond(x, y, 0.9, 0.6, 4, 8, 0.5, 0.006)
    const n = fbm(x, y, 24, 16, 1), e = step(0.004, 0.0085, d + 0.004 * (n - 0.5))
    const hue = [c, tone(c, 0.72), [c[0] * 1.08, c[1] * 1.12, c[2] * 1.08], [c[0] * 0.82, c[1] * 0.9, c[2] * 1.02]][Math.floor(id * 4)]
    return [e * (0.006 + 0.0016 * (id - 0.5)) + 0.0022 * n, blend(tone([178, 170, 157], 0.85 + 0.25 * n), tone(hue, 0.78 + 0.42 * n), e), 0.93]
  }],
  stone: [2.4, 1.8, 1024, (x, y, c) => {
    const wx = x + 0.012 * (fbm(x, y, 9, 9, 5) - 0.5), wy = y + 0.012 * (fbm(x, y, 9, 9, 6) - 0.5)
    const [a, b, id] = cells(wx, wy, 7, 11, 1, 0.72), n = fbm(x, y, 20, 15, 2, 5)
    const e = step(0.03, 0.2, b - a)
    const hue = blend(c, [172, 152, 122], id * 0.55)
    return [e * 0.026 * (0.75 + 0.5 * id) + 0.011 * n, blend([150, 141, 125], tone(hue, 0.6 + 0.35 * id + 0.35 * n), e), 0.95]
  }],
  limestone: [2.4, 1.2, 1024, (x, y, c) => {
    const [d, id] = bond(x, y, 2.4, 1.2, 3, 3), n = fbm(x, y, 12, 26, 3, 5)
    const pit = step(0.66, 0.8, noise(x, y, 170, 90, 8))
    const e = step(0.001, 0.004, d)
    return [e * 0.004 - pit * 0.0011 + 0.0012 * n, tone(c, (0.8 + 0.12 * id + 0.17 * n - 0.1 * pit) * mix(0.62, 1, e)), 0.86]
  }],
  marble: [1.8, 1.8, 1024, (x, y, c) => {
    const w = fbm(x, y, 3, 3, 2, 5)
    const v = Math.pow(1 - Math.abs(Math.sin((x * 2 + y + w * 2.6) * Math.PI)), 9), t = Math.pow(1 - Math.abs(Math.sin((x - y * 2 + w * 4.2) * Math.PI * 2)), 14)
    return [0, blend(tone(c, 0.94 + 0.08 * w), [128, 127, 128], Math.min(0.75, 0.5 * v + 0.3 * t)), 0.13 + 0.08 * w]
  }],
  plaster: [2, 2, 512, plain(0.93, 0.0016, 0.05)],
  whitewash: [2, 2, 512, (x, y, c) => {
    const n = fbm(x, y, 5, 5, 3, 5), f = fbm(x, y, 30, 30, 4)
    return [0.006 * n + 0.0012 * f, tone(c, 0.88 + 0.13 * n), 0.95]
  }],
  partition: [2, 2, 512, plain(0.9, 0.00035, 0.012)],
  ceiling: [2, 2, 256, plain(0.92, 0.0002, 0.008)],
  'core wall': [2, 2, 512, plain(0.9, 0.0008, 0.03)],
  mudbrick: [2, 2, 512, (x, y, c) => {
    const n = fbm(x, y, 5, 5, 3, 5), s = step(0.73, 0.8, noise(x, y, 40, 190, 4))
    return [0.011 * n + s * 0.0014, blend(tone(c, 0.78 + 0.34 * n), [205, 178, 118], s * 0.55), 1]
  }],
  concrete: [2.4, 2.4, 1024, (x, y, c) => {
    const n = fbm(x, y, 4, 4, 1, 5), p = step(0.86, 0.93, noise(x, y, 150, 150, 2)), streak = fbm(x, y, 26, 2, 5)
    const j = Math.min(wrap(x * 2.4, 1.2), 1.2 - wrap(x * 2.4, 1.2), wrap(y * 2.4, 1.2), 1.2 - wrap(y * 2.4, 1.2))
    const e = step(0.002, 0.006, j)
    return [e * 0.003 - 0.0016 * p + 0.0009 * n, tone(c, (0.76 + 0.26 * n + 0.09 * streak - 0.2 * p) * mix(0.68, 1, e)), 0.86 + 0.08 * n]
  }],
  timber: [2.4, 0.6, 1024, (x, y, c) => {
    const board = Math.floor(y * 4), v = y * 4 - board, id = seedless(board, 5), g = grain(wrap(x + id, 1), y, 1)
    const e = step(0, 0.03, v) * step(1, 0.97, v)
    return [e * 0.004 + 0.0004 * g, tone(blend(c, [196, 148, 96], 0.3 * id), (0.7 + 0.42 * g) * mix(0.35, 1, e)), 0.74]
  }],
  'dark timber': [2, 0.5, 512, (x, y, c) => {
    const g = grain(x, y, 2), crack = step(0.8, 0.86, noise(x, y, 5, 70, 8))
    return [0.0015 * g - 0.003 * crack, tone(c, (0.68 + 0.62 * g) * (1 - 0.45 * crack)), 0.8]
  }],
  oak: [2, 0.7, 1024, (x, y, c) => {
    const g = grain(x, y, 4)
    return [0.00015 * g, tone(c, 0.8 + 0.3 * g), 0.46 + 0.1 * g]
  }],
  door: [2, 0.7, 512, (x, y, c) => {
    const g = grain(x, y, 6)
    return [0.00015 * g, tone(c, 0.78 + 0.4 * g), 0.42]
  }],
  'wood floor': [2.4, 1.28, 1024, (x, y, c) => {
    const row = Math.floor(y * 8), v = y * 8 - row, off = seedless(row, 77), xx = wrap(x + off, 1) * 2, col = Math.floor(xx), u = xx - col
    const id = seedless(col + 31, row), g = grain(wrap(x + id, 1), wrap(y + id * 3, 1), 3)
    const e = Math.min(step(0, 0.018, v) * step(1, 0.982, v), step(0, 0.0025, u) * step(1, 0.9975, u))
    return [e * 0.0012 + 0.00012 * g, tone(blend(c, [150, 104, 62], id * 0.5), (0.74 + 0.26 * g + 0.12 * id) * mix(0.3, 1, e)), 0.38 + 0.14 * g]
  }],
  thatch: [1.2, 1.2, 512, (x, y, c) => {
    const s = noise(x, y, 150, 7, 1), t = noise(x, y, 260, 14, 2), layer = wrap(y * 3, 1)
    return [0.014 * s + 0.007 * t + 0.02 * layer, tone(c, 0.42 + 0.42 * s + 0.25 * t + 0.12 * layer), 1]
  }],
  'clay tile': [1.32, 1.2, 1024, (x, y, c) => {
    const row = Math.floor(y * 4), v = y * 4 - row, col = Math.floor(x * 6), u = x * 6 - col, id = seedless(col, row), n = fbm(x, y, 18, 18, 2)
    const arch = Math.sin(u * Math.PI)
    return [0.034 * arch + 0.016 * (1 - v) + 0.002 * n, tone(blend(c, [196, 128, 84], id * 0.5), (0.62 + 0.28 * n + 0.2 * id) * (0.5 + 0.5 * Math.pow(arch, 0.35)) * mix(0.6, 1, step(0, 0.08, 1 - v))), 0.88]
  }],
  'glazed tile': [1.32, 1.2, 512, (x, y, c) => {
    const row = Math.floor(y * 4), v = y * 4 - row, col = Math.floor(x * 6), u = x * 6 - col, id = seedless(col, row)
    const arch = Math.sin(u * Math.PI)
    return [0.03 * arch + 0.014 * (1 - v), tone(c, (0.74 + 0.32 * id) * (0.45 + 0.55 * Math.pow(arch, 0.4))), 0.2]
  }],
  slate: [1.68, 1.44, 1024, (x, y, c) => {
    const [d, id, , v] = bond(x, y, 1.68, 1.44, 6, 6), n = fbm(x, y, 14, 14, 2)
    const e = step(0.0005, 0.004, d)
    return [e * 0.003 + 0.009 * (1 - v) + 0.002 * n, tone(blend(c, [98, 92, 104], id * 0.5), (0.66 + 0.3 * n + 0.28 * id) * mix(0.35, 1, e)), 0.62]
  }],
  'stone floor': [2.4, 2.4, 1024, (x, y, c) => {
    const [d, id] = bond(x, y, 2.4, 2.4, 4, 4, 0.5), n = fbm(x, y, 8, 8, 2, 5)
    const e = step(0.0015, 0.004, d)
    return [e * 0.002 + 0.0006 * n, tone(c, (0.8 + 0.13 * id + 0.16 * n) * mix(0.55, 1, e)), 0.42 + 0.2 * n]
  }],
  paving: [2.4, 1.6, 1024, (x, y, c) => {
    const [d, id] = bond(x, y, 2.4, 1.6, 4, 4, 0.5, 0.002), n = fbm(x, y, 14, 10, 2, 5)
    const e = step(0.002, 0.007, d)
    return [e * 0.006 + 0.0016 * n, tone(c, (0.68 + 0.18 * id + 0.24 * n) * mix(0.42, 1, e)), 0.92]
  }],
  // Ribbed deck tiles, 300 by 300, as they are laid round a pool.
  'wet deck': [1.2, 1.2, 1024, (x, y, c) => {
    const [d, id] = bond(x, y, 1.2, 1.2, 4, 4, 0), e = step(0.0012, 0.0034, d), n = fbm(x, y, 10, 10, 3, 4)
    const rib = 0.5 + 0.5 * Math.cos(x * 2 * Math.PI * 80)
    return [e * (0.0016 + 0.0006 * rib), tone(c, (0.66 + 0.1 * id + 0.12 * n + 0.04 * rib) * mix(0.62, 1, e)), mix(0.9, 0.5, e)]
  }],
  'wall tile': [0.8, 0.8, 512, (x, y, c) => {
    const [d, id] = bond(x, y, 0.8, 0.8, 4, 4, 0), e = step(0.001, 0.0028, d)
    return [e * 0.002, tone(c, (0.95 + 0.05 * id) * mix(0.7, 1, e)), mix(0.9, 0.1, e)]
  }],
  mosaic: [0.8, 0.8, 1024, (x, y, c) => {
    const [d, id] = bond(x, y, 0.8, 0.8, 44, 44, 0.3, 0.002), e = step(0.0007, 0.002, d)
    const cx = Math.abs(wrap(x * 2, 1) - 0.5), cy = Math.abs(wrap(y * 2, 1) - 0.5), k = cx + cy
    const hue = k > 0.44 && k < 0.5 ? [52, 48, 50] : k < 0.1 ? [150, 62, 44] : c
    return [e * 0.0014, blend([150, 140, 122], tone(hue, 0.78 + 0.3 * id), e), 0.5]
  }],
  granite: [0.8, 0.8, 512, (x, y, c) => {
    const n = noise(x, y, 130, 130, 1), k = noise(x, y, 70, 70, 2)
    return [0, tone(c, 0.55 + 0.5 * n + 0.35 * k * k), 0.4]
  }],
  worktop: [1, 1, 512, (x, y, c) => {
    const n = noise(x, y, 170, 170, 1)
    return [0, tone(c, 0.93 + 0.08 * n - 0.16 * step(0.9, 0.96, noise(x, y, 120, 120, 5))), 0.2]
  }],
  fabric: [0.24, 0.24, 512, weave(44, 44, 0.0005)],
  linen: [0.2, 0.2, 512, weave(60, 60, 0.00022)],
  curtain: [0.24, 0.24, 512, weave(70, 50, 0.0003)],
  felt: [1, 1, 512, plain(1, 0.002, 0.07)],
  rug: [0.5, 0.5, 512, (x, y, c) => {
    const [a, , id] = cells(x, y, 60, 60, 1)
    return [0.004 * (1 - a), tone(c, 0.66 + 0.26 * (1 - a) + 0.2 * id), 1]
  }],
  // Cloth with a pile, brushed one way here and another way there.
  velvet: [0.8, 0.8, 512, (x, y, c) => {
    const n = fbm(x, y, 5, 3, 1, 4), k = noise(x, y, 240, 240, 2)
    return [0.0008 * k, tone(c, 0.55 + 0.75 * n + 0.14 * k), 0.92 - 0.2 * n]
  }],
  // A knotted carpet: diamonds in a lattice, a rosette in each, and vines
  // with buds between them, all drawn in knots.
  carpet: [1.6, 1.6, 1024, (x, y, c) => {
    const K = 200, i = Math.floor(x * K), j = Math.floor(y * K), px = (i + 0.5) / K, py = (j + 0.5) / K
    const navy = [26, 34, 66], cream = [206, 184, 142], gold = [178, 128, 56], rust = [146, 66, 36], green = [58, 78, 58]
    // Everything is mirrored, as on a loom.
    const u = Math.abs(wrap(px * 2, 1) - 0.5) * 2, v = Math.abs(wrap(py * 2, 1) - 0.5) * 2
    const d = u + v, away = d > 1, p = away ? 1 - u : u, q = away ? 1 - v : v, r = Math.hypot(p, q), t = Math.atan2(q, p)
    let hue = away ? navy : c
    const rose = 0.3 + 0.07 * Math.cos(t * 8)
    if (r < 0.09) hue = gold
    else if (r < 0.15) hue = away ? c : navy
    else if (r < rose - 0.05) hue = cream
    else if (r < rose) hue = away ? gold : rust
    else {
      const vine = Math.abs(r - 0.52 - 0.05 * Math.sin(t * 12))
      if (vine < 0.014) hue = away ? cream : gold
      const bud = Math.hypot(wrap(t * 12 / Math.PI, 1) - 0.5, (r - 0.62) * 7)
      if (bud < 0.32) hue = bud < 0.16 ? cream : away ? rust : green
    }
    const edge = Math.abs(d - 1)
    if (edge < 0.05) hue = edge < 0.018 ? cream : gold
    const id = seedless(i, j), pile = Math.sin(wrap(x * K, 1) * Math.PI) * Math.sin(wrap(y * K, 1) * Math.PI)
    return [0.0022 * pile, tone(hue, 0.7 + 0.22 * id + 0.16 * pile + 0.12 * fbm(x, y, 4, 9, 3)), 1]
  }],
  leather: [0.4, 0.4, 512, (x, y, c) => {
    const [a, b] = cells(x, y, 60, 60, 1), n = fbm(x, y, 4, 4, 2)
    return [0.0005 * step(0, 0.3, b - a), tone(c, 0.74 + 0.36 * n), 0.46]
  }],
  tatami: [0.4, 0.9, 512, (x, y, c) => {
    const r = Math.abs(Math.sin(y * 90 * Math.PI)), n = noise(x, y, 60, 90, 1)
    return [0.0012 * r, tone(c, 0.72 + 0.2 * r + 0.14 * n), 0.85]
  }],
  steel: [1, 1, 256, (x, y, c) => [0, tone(c, 0.92 + 0.12 * noise(x, y, 3, 120, 1)), 0.3 + 0.1 * noise(x, y, 3, 120, 2)]],
  grass: [4, 4, 1024, (x, y, c) => {
    const n = fbm(x, y, 5, 5, 1, 5), b = noise(x, y, 260, 260, 2), d = noise(x, y, 120, 120, 5)
    return [0.03 * b + 0.02 * n, blend(tone(c, 0.42 + 0.5 * b + 0.28 * n), [138, 126, 74], 0.4 * step(0.5, 0.9, d * n * 1.7)), 1]
  }],
  earth: [4, 4, 1024, (x, y, c) => {
    const n = fbm(x, y, 6, 6, 1, 6), s = step(0.8, 0.88, noise(x, y, 80, 80, 3))
    return [0.03 * n + 0.012 * s, blend(tone(c, 0.62 + 0.6 * n), [150, 142, 130], s * 0.6), 1]
  }],
  asphalt: [2, 2, 1024, (x, y, c) => {
    const [a, , id] = cells(x, y, 130, 130, 1), n = fbm(x, y, 4, 4, 2)
    return [0.003 * (1 - a), tone(c, 0.62 + 0.4 * id * (1 - a) + 0.36 * n), 0.93]
  }],
  crop: [2, 2, 512, (x, y, c) => {
    const s = noise(x, y, 120, 20, 1)
    return [0.03 * s, tone(c, 0.5 + 0.6 * s), 1]
  }],
  snow: [3, 3, 512, plain(0.75, 0.02, 0.02)],
  // Sand that many feet have walked over: soft hollows, and grain.
  sand: [2.6, 2.6, 1024, (x, y, c) => {
    const n = fbm(x, y, 5, 5, 3, 5), g = noise(x, y, 300, 300, 7)
    return [0.045 * n + 0.002 * g, tone(c, 0.82 + 0.2 * n + 0.1 * g), 0.98]
  }],
  'pool water': [3, 3, 512, (x, y, c) => [0.03 * fbm(x, y, 9, 9, 1, 4) + 0.006 * noise(x, y, 40, 40, 4), tone(c, 0.92 + 0.16 * fbm(x, y, 5, 5, 2)), 0.16]],
  water: [6, 6, 512, (x, y, c) => [0.05 * fbm(x, y, 7, 7, 1, 4) + 0.008 * noise(x, y, 60, 60, 4), c, 0.03]],
  leaf: [0.5, 0.5, 256, (x, y, c) => [0, tone(c, 0.72 + 0.5 * fbm(x, y, 9, 9, 1)), 0.6]],
  blossom: [0.5, 0.5, 256, plain(0.7, 0, 0.12)],
  books: [1.2, 0.6, 1024, (x, y, c) => {
    // Spines of many widths, in the colours that book cloth comes in.
    const row = Math.floor(y * 2), n = 34, k = Math.floor(x * n), u = x * n - k, id = seedless(k + 7, row), two = seedless(k + 51, row)
    const hue = [c, [58, 72, 88], [196, 184, 160], [122, 44, 36], [52, 74, 58], [214, 206, 192], [40, 38, 40], [168, 128, 62]][Math.floor(id * 8)]
    const v = y * 2 - row, band = step(0.02, 0, Math.abs(v - 0.2 - 0.1 * two)) + step(0.012, 0, Math.abs(v - 0.7))
    return [0.006 * Math.sin(u * Math.PI), blend(tone(hue, (0.5 + 0.5 * Math.sqrt(Math.sin(u * Math.PI))) * (0.8 + 0.3 * two)), [205, 176, 110], 0.6 * Math.min(1, band)), 0.7]
  }],
  ceramic: [1, 1, 64, (x, y, c) => [0, c, 0.12]],
  // Furniture: pile that lies this way and that, loops, hides, end grain.
  'charcoal velvet': [0.6, 0.6, 512, (x, y, c) => { const n = fbm(x, y, 5, 5, 3, 4), g = noise(x, y, 190, 190, 5); return [0.0006 * g, tone(c, 0.6 + 0.75 * n + 0.12 * g), 0.95] }],
  'olive cloth': [0.24, 0.24, 512, weave(52, 52, 0.0004)],
  'cream boucle': [0.3, 0.3, 512, (x, y, c) => { const [a, b, id] = cells(x, y, 42, 42, 3, 1); return [0.0035 * (1 - a) , tone(c, 0.72 + 0.26 * (1 - a) + 0.1 * id), 1] }],
  'black leather': [0.4, 0.4, 512, (x, y, c) => { const [a, b] = cells(x, y, 64, 64, 4), n = fbm(x, y, 4, 4, 7); return [0.0004 * step(0, 0.3, b - a), tone(c, 0.7 + 0.6 * n), 0.34 + 0.14 * n] }],
  'red clay': [1.6, 1.6, 1024, (x, y, c) => { const n = fbm(x, y, 4, 4, 2, 6), k = fbm(x, y, 18, 18, 9, 3); return [0.0016 * k, tone(c, 0.6 + 0.62 * n + 0.14 * k), 0.42 + 0.35 * n] }],
  baize: [0.3, 0.3, 256, plain(0.94, 0.0003, 0.05)],
  jute: [0.12, 0.12, 256, weave(9, 9, 0.002)],
  'woven carpet': [0.6, 0.6, 512, (x, y, c) => { const [a, , id] = cells(x, y, 90, 90, 6, 1), n = fbm(x, y, 4, 4, 8); return [0.003 * (1 - a), tone(c, 0.62 + 0.24 * (1 - a) + 0.12 * id + 0.18 * n), 1] }],
  'rough stone': [0.9, 0.9, 1024, (x, y, c) => { const n = fbm(x, y, 5, 5, 4, 6), k = fbm(x, y, 22, 22, 6, 4); return [0.016 * n + 0.004 * k, blend(tone(c, 0.5 + 0.85 * n), [134, 112, 84], 0.45 * step(0.5, 0.75, k)), 0.92] }],
  'plant leaf': [0.12, 0.12, 256, (x, y, c) => { const v = Math.abs(wrap(y * 9 + Math.abs(x - 0.5) * 5, 1) - 0.5); return [0.0004 * v, tone(c, 0.78 + 0.3 * fbm(x, y, 5, 5, 1) + 0.12 * step(0.44, 0.5, v)), 0.42] }],
  // A crust of cooled plates, drawn out along the flow, with the fire still
  // showing in the cracks between them and at the thinnest places.
  lava: [3.2, 3.2, 1024, (x, y, c) => {
    const flow = fbm(x, y, 3, 9, 1, 5)
    const [a, b, id] = cells(x + 0.06 * flow, y, 9, 7, 2, 0.9)
    const crack = 1 - step(0, 0.1, b - a)
    const thin = step(0.62, 0.9, fbm(x, y, 6, 14, 3, 4))
    const hot = Math.min(1, crack + thin * 0.7)
    const crust = tone([26, 21, 20], 0.5 + 1.1 * id + 0.5 * flow)
    return [-0.02 * crack + 0.012 * flow + 0.004 * id, blend(crust, [c[0], mix(60, 230, hot), mix(10, 110, hot * hot)], hot), 0.95 - 0.55 * hot]
  }],
  // Ashlar that the weather never dries: dark, streaked downward, with moss
  // in the joints and a sheen where the water still runs.
  'wet stone': [2.4, 1.8, 1024, (x, y, c) => {
    const wx = x + 0.012 * (fbm(x, y, 9, 9, 5) - 0.5), wy = y + 0.012 * (fbm(x, y, 9, 9, 6) - 0.5)
    const [a, b, id] = cells(wx, wy, 7, 11, 1, 0.72)
    const n = fbm(x, y, 20, 15, 2, 5), run = fbm(x, y, 22, 2, 7, 4)
    const e = step(0.03, 0.2, b - a)
    const damp = step(0.42, 0.95, run * (0.6 + 0.6 * n))
    const weed = step(0.6, 0.95, (1 - e) * (0.5 + noise(x, y, 11, 9, 12)))
    const dry = blend([58, 58, 62], tone(c, 0.55 + 0.6 * id + 0.4 * n), e)
    return [e * 0.026 * (0.75 + 0.5 * id) + 0.011 * n, blend(blend(dry, tone(dry, 0.52), damp), [48, 66, 40], weed * 0.7), mix(0.92, 0.17, damp) - 0.3 * weed]
  }],
  moss: [1.2, 1.2, 512, (x, y, c) => {
    const [a, , id] = cells(x, y, 26, 26, 1, 0.9), n = fbm(x, y, 8, 8, 2, 5)
    return [0.02 * (1 - a) + 0.006 * n, tone(blend(c, [104, 120, 62], id * 0.6), 0.5 + 0.7 * (1 - a) * (0.5 + 0.8 * n)), 1]
  }],
  // Leaded lights: small quarries of blown glass, each its own colour, held
  // in cames of lead with iron saddle bars across them.
  'stained glass': [1.6, 1.6, 1024, (x, y, c) => {
    const [d, id, , v] = bond(x, y, 1.6, 1.6, 11, 13, 0.5, 0.004)
    const n = fbm(x, y, 40, 40, 3, 3)
    const glass = [c, [152, 28, 30], [30, 72, 140], [196, 150, 40], [36, 104, 74], [120, 44, 128], [206, 196, 170], [148, 60, 24]][Math.floor(id * 8)]
    const lead = step(0.004, 0.012, d)
    const bar = step(0.012, 0.004, Math.abs(wrap(y * 4, 1) - 0.5) * 0.4)
    const hue = tone(glass, 0.6 + 0.85 * n)
    const _ = v
    return [-0.0012 * (1 - lead), blend([24, 22, 26], hue, lead * (1 - bar * 0.85)), 0.12]
  }],
}
for (const [a, b] of [['bronze', 'steel'], ['red paint', 'plaster'], ['red wool', 'rug'], ['navy wool', 'rug'], ['cream wool', 'rug'], ['walnut', 'oak'], ['black marble', 'marble']]) RECIPES[a] = RECIPES[b]
RECIPES['red paint'] = [2.4, 0.6, 512, (x, y, c) => {
  const board = Math.floor(y * 4), v = y * 4 - board, e = step(0, 0.03, v) * step(1, 0.97, v), g = grain(x, y, 1)
  return [e * 0.004 + 0.0005 * g, tone(c, (0.8 + 0.25 * g) * mix(0.4, 1, e)), 0.75]
}]

/** Size in metres for texture coordinates. */
export const span = name => (RECIPES[name] ? [RECIPES[name][0], RECIPES[name][1]] : [1, 1])

/** Colour, normal and roughness of a material, or null if it is even. */
export function paint(name, rgb) {
  if (!RECIPES[name]) return null
  const [w, h, n, draw] = RECIPES[name]
  const c = [(rgb >> 16) & 255, (rgb >> 8) & 255, rgb & 255]
  const colour = new Uint8Array(n * n * 4), normal = new Uint8Array(n * n * 4), rough = new Uint8Array(n * n * 4)
  const relief = new Float32Array(n * n)
  let flat = true
  for (let j = 0, k = 0; j < n; j++) {
    for (let i = 0; i < n; i++, k++) {
      const [z, t, r] = draw((i + 0.5) / n, (j + 0.5) / n, c)
      relief[k] = z
      flat &&= z === 0
      colour[k * 4] = Math.max(0, Math.min(255, t[0]))
      colour[k * 4 + 1] = Math.max(0, Math.min(255, t[1]))
      colour[k * 4 + 2] = Math.max(0, Math.min(255, t[2]))
      rough[k * 4 + 1] = Math.max(8, Math.min(255, r * 255))
      colour[k * 4 + 3] = rough[k * 4 + 3] = normal[k * 4 + 3] = 255
    }
  }
  if (!flat) {
    const sx = n / w / 2, sy = n / h / 2
    for (let j = 0, k = 0; j < n; j++) {
      const up = ((j + 1) % n) * n, dn = ((j + n - 1) % n) * n
      for (let i = 0; i < n; i++, k++) {
        const dx = Math.max(-1.6, Math.min(1.6, (relief[j * n + ((i + 1) % n)] - relief[j * n + ((i + n - 1) % n)]) * sx))
        const dy = Math.max(-1.6, Math.min(1.6, (relief[up + i] - relief[dn + i]) * sy))
        const l = 127.5 / Math.hypot(dx, dy, 1)
        normal[k * 4] = 127.5 - dx * l
        normal[k * 4 + 1] = 127.5 - dy * l
        normal[k * 4 + 2] = 127.5 + l
      }
    }
  }
  return { n, colour, normal: flat ? null : normal, rough }
}
