import * as THREE from 'three'

// What a material is, apart from its painted surface.
const LOOK = {
  steel: { metalness: 0.9, roughness: 1 }, bronze: { metalness: 0.9, roughness: 1 }, gold: { metalness: 1, roughness: 0.28 },
  titanium: { metalness: 0.62, roughness: 0.4 }, chrome: { metalness: 1, roughness: 0.07 }, mirror: { metalness: 1, roughness: 0.015 }, 'dark metal': { metalness: 0.6, roughness: 0.42 },
  screen: { roughness: 0.12 }, rubber: { roughness: 0.85 }, section: { roughness: 1 }, sign: { roughness: 0.45 }, snow: { roughness: 1 },
  'car paint': { roughness: 0.38, metalness: 0.3, clearcoat: 1, clearcoatRoughness: 0.04 },
  lamp: { glow: 9 }, 'red light': { glow: 8 }, 'amber light': { glow: 8 }, 'green light': { glow: 8 },
  water: { roughness: 0.04, metalness: 0 },
  // Gel-coated glass fibre: a hard, bright, faintly glossy shell.
  'aqua fibreglass': { roughness: 0.3, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.06 }, 'lagoon fibreglass': { roughness: 0.3, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.06 },
  'citrus fibreglass': { roughness: 0.3, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.06 }, 'coral fibreglass': { roughness: 0.3, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.06 },
  'violet fibreglass': { roughness: 0.3, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.06 }, 'lime fibreglass': { roughness: 0.3, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.06 },
  'wet fibreglass': { roughness: 0.12, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.04 }, 'white fibreglass': { roughness: 0.24, metalness: 0.02 }, 'pool tile': { roughness: 0.18, metalness: 0.02 }, 'wet deck': { roughness: 1 },
  'fair skin': { roughness: 0.55 }, 'tan skin': { roughness: 0.52 }, 'dark skin': { roughness: 0.48 },
  // Furniture. A window of a car is darker than the room behind it.
  baize: { roughness: 1 }, 'green bottle': { roughness: 0.08, clearcoat: 1 }, 'amber glass': { roughness: 0.06, clearcoat: 1 }, 'tinted window': { roughness: 0.04, clearcoat: 1 },
  headlight: { roughness: 0.05, metalness: 0.5, clearcoat: 1 }, 'tail light': { roughness: 0.12, clearcoat: 1 }, 'blue light': { glow: 1.15 }, 'violet light': { glow: 1.8 }, 'dusk light': { glow: 0.55 }, 'horizon light': { glow: 0.9 }, 'day light': { glow: 1.5 },
  'green car paint': { roughness: 0.36, metalness: 0.35, clearcoat: 1, clearcoatRoughness: 0.03 }, 'sand car paint': { roughness: 0.45, metalness: 0.05, clearcoat: 1, clearcoatRoughness: 0.05 }, 'wine car paint': { roughness: 0.34, metalness: 0.4, clearcoat: 1, clearcoatRoughness: 0.03 },
  // Molten rock gives light; wet stone keeps a sheen; moss takes both away.
  lava: { glow: 4.5, roughness: 0.62 }, 'wet stone': { roughness: 0.34, metalness: 0.04 }, moss: { roughness: 1 },
}
const canPaint = new Map()
const waiting = new Map()
let crew
let free = []
const queue = []

function assign() {
  while (free.length && queue.length) free.pop().postMessage(queue.shift())
}
/** Asks a worker for a painted surface. Each one is painted once. */
function painted(name, rgb) {
  crew ??= Array.from({ length: Math.min(4, Math.max(1, (navigator.hardwareConcurrency ?? 4) - 2)) }, () => {
    const w = new Worker(new URL('./painter.js', import.meta.url), { type: 'module' })
    w.onmessage = ({ data: [n, p] }) => {
      free.push(w)
      assign()
      waiting.get(n)(p)
    }
    free.push(w)
    return w
  })
  if (!canPaint.has(name)) {
    canPaint.set(name, new Promise(done => waiting.set(name, done)))
    queue.push([name, rgb])
    assign()
  }
  return canPaint.get(name)
}

const texture = (data, n, colour) => {
  const t = new THREE.DataTexture(data, n, n, THREE.RGBAFormat, THREE.UnsignedByteType)
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.magFilter = THREE.LinearFilter
  t.minFilter = THREE.LinearMipmapLinearFilter
  t.generateMipmaps = true
  t.anisotropy = 8
  if (colour) t.colorSpace = THREE.SRGBColorSpace
  t.needsUpdate = true
  return t
}

/**
 * Water that moves: small waves that bend the light, and the net of bright
 * lines that sunlight draws through them on the floor of a shallow pool. It is
 * worked out from where a point is, so no two metres of a pool look the same.
 */
const ripple = shader => {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vSpot;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSpot = (modelMatrix * vec4(transformed, 1.0)).xyz;')
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>
      varying vec3 vSpot;
      float swell(vec2 p) {
        float h = 0.0, a = 0.5;
        for (int i = 0; i < 5; i++) {
          h += a * sin(p.x + 1.3 * sin(p.y * 0.9 + float(i)));
          p = mat2(0.8, 0.6, -0.6, 0.8) * p * 1.75 + 2.1;
          a *= 0.55;
        }
        return h;
      }
      float net(vec2 q) {
        vec2 p = mod(q * 6.2832, 6.2832) - 250.0, i = p;
        float c = 1.0;
        for (int n = 0; n < 5; n++) {
          float t = 3.0 * (1.0 - 3.5 / float(n + 1));
          i = p + vec2(cos(t - i.x) + sin(t + i.y), sin(t - i.y) + cos(t + i.x));
          c += 1.0 / length(vec2(p.x / (sin(i.x + t) / 0.005), p.y / (cos(i.y + t) / 0.005)));
        }
        return pow(abs(1.17 - pow(c / 5.0, 1.4)), 8.0);
      }`)
    .replace('#include <color_fragment>', `#include <color_fragment>
      vec2 bent = vSpot.xz + 0.25 * vec2(swell(vSpot.zx * 0.7), swell(vSpot.xz * 0.6));
      float away = 1.0 / (1.0 + 0.012 * length(vSpot - cameraPosition));
      float shine = clamp(net(bent * 0.23) + 0.6 * net(bent.yx * 0.11 + 0.4), 0.0, 1.0) * away;
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.62, 0.95, 0.96), 0.5 * shine);
      diffuseColor.rgb *= 0.92 + 0.16 * swell(vSpot.xz * 0.21);
      diffuseColor.a = clamp(diffuseColor.a + 0.12 * shine, 0.0, 1.0);`)
    .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
      {
        vec2 q = vSpot.xz * 1.7;
        float e = 0.08, h0 = swell(q), flat_ = 1.0 / (1.0 + 0.03 * length(vSpot - cameraPosition));
        vec2 slope = vec2(swell(q + vec2(e, 0.0)) - h0, swell(q + vec2(0.0, e)) - h0) / e;
        normal = normalize(normal + (viewMatrix * vec4(-slope.x, 0.0, -slope.y, 0.0)).xyz * 0.13 * flat_);
      }`)
}

/**
 * Light that the model worked out itself, at every corner of every triangle.
 * A model without it has no such attribute, which then reads as nothing.
 */
const baked = shader => {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nattribute vec3 lit;\nvarying vec3 vLit;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLit = lit * lit * 4.0;')
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vLit;')
    // The grain of a surface still catches the light.
    .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      totalEmissiveRadiance += diffuseColor.rgb * vLit * (0.45 + 0.55 * pow(clamp(dot(normal, normalize(vNormal) * faceDirection), 0.0, 1.0), 3.0));`)
}

/** Two sets: `live` for the quick view and `photo` for the path tracer. */
export function makeMaterials(table) {
  const live = table.map(([name, rgb]) => {
    const { glow, ...look } = LOOK[name] ?? { roughness: 0.85 }
    const m = new (look.clearcoat ? THREE.MeshPhysicalMaterial : THREE.MeshStandardMaterial)({ name, color: rgb, vertexColors: true, side: THREE.DoubleSide, ...look })
    m.userData.rgb = rgb
    m.onBeforeCompile = baked
    if (glow) (m.emissive = new THREE.Color(rgb)), (m.emissiveIntensity = glow * 0.5)
    if (name === 'glass') Object.assign(m, { color: new THREE.Color(0x9fb4b4), roughness: 0.02, metalness: 0.1, transparent: true, opacity: 0.24, depthWrite: false, envMapIntensity: 1.5 })
    if (name === 'coated glass') Object.assign(m, { roughness: 0.06, metalness: 0.85, transparent: true, opacity: 0.88, envMapIntensity: 1.9 })
    // Pool water: blue where it is deep, the tiles seen through it, and no more
    // than a little of the sky on top.
    if (name === 'pool water') {
      const w = new THREE.MeshPhysicalMaterial({ name, color: rgb, vertexColors: true, side: THREE.DoubleSide, roughness: 0.07, metalness: 0, specularIntensity: 0.55, transparent: true, opacity: 0.6, depthWrite: false })
      w.onBeforeCompile = s => (ripple(s), baked(s))
      w.userData.rgb = rgb
      return w
    }
    // Leaded lights are dark from without and alight from within, so they
    // carry a little of their own colour whichever side you stand on.
    if (name === 'stained glass') Object.assign(m, { roughness: 0.14, metalness: 0, transparent: true, opacity: 0.78, emissive: new THREE.Color(rgb), emissiveIntensity: 1.7, envMapIntensity: 1.2 })
    return m
  })
  const photo = live.map(m => {
    if (m.name === 'glass') return new THREE.MeshStandardMaterial({ name: 'glass', color: 0xf0f6f4, roughness: 0, metalness: 1, transparent: true, opacity: 0.11, side: THREE.DoubleSide })
    if (m.name === 'water' || m.name === 'pool water') return new THREE.MeshPhysicalMaterial({ name: m.name, color: 0xc8ecec, roughness: 0.01, transmission: 1, ior: 1.33, thickness: 0, side: THREE.DoubleSide })
    const c = m.clone()
    if (m.emissiveIntensity && LOOK[m.name]?.glow) c.emissiveIntensity = LOOK[m.name].glow * 3
    return c
  })
  /** Dresses the materials with these numbers. Resolves when they are done. */
  const dress = (ids, each) => Promise.all(ids.map(async i => {
    const m = live[i]
    if (m.userData.done || m.name === 'glass' || m.name === 'coated glass') return
    const p = await painted(m.name, m.userData.rgb)
    if (m.userData.done) return
    m.userData.done = true
    if (!p) return
    const maps = { map: texture(p.colour, p.n, true), roughnessMap: texture(p.rough, p.n), normalMap: p.normal && texture(p.normal, p.n) }
    for (const x of [m, photo[i]]) {
      if (x.transmission) (x.normalMap = maps.normalMap), x.normalScale.set(0.25, 0.25), (x.needsUpdate = true)
      if (x.transmission) continue
      // Glass stays smooth however it is painted.
      Object.assign(x, maps, { roughness: m.name === 'stained glass' ? 0.14 : 1 })
      x.color.set(0xffffff)
      // What glows, glows by its own picture: the crust of lava stays dark
      // and only the cracks in it give light.
      if (maps.map && (m.name === 'stained glass' || LOOK[m.name]?.glow)) x.emissiveMap = maps.map
      x.needsUpdate = true
    }
    each()
  }))
  return { live, photo, dress }
}
