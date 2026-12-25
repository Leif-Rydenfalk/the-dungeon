// 3d-ui/skin: what a device is made of. Pass a name, or your own object with the same fields.
//  face, rough, metal  the front plate      base   the frame behind it      edge  corner radius
//  ink                 text on the plate    trim   screws and rings         grip  ribs on the sides
import { C } from './geo.js';
export const COL = { cream: C.cream, dark: [0.05, 0.054, 0.062], or: C.orange, gun: C.gun, blue: C.blue, red: C.crimson, white: C.white, olive: [0.16, 0.17, 0.10], brass: C.brass, wood: [0.16, 0.075, 0.03], teal: [0.05, 0.27, 0.27], cassette: [0.055, 0.14, 0.14], yellow: [0.86, 0.53, 0.04], green: [0.10, 0.30, 0.12], flesh: C.flesh, violet: [0.16, 0.08, 0.30], ivory: [0.80, 0.70, 0.50], char: [0.055, 0.052, 0.045], navy: [0.022, 0.025, 0.034], stone: [0.40, 0.38, 0.36], slate: [0.045, 0.075, 0.08], sand: [0.62, 0.57, 0.33], coral: [0.95, 0.24, 0.16], aqua: [0.02, 0.38, 0.38], ink: [0.01, 0.01, 0.012] };
// a colour by name, or three numbers; an unknown name is dark
export const rgb = c => Array.isArray(c) ? c : COL[c] || C[c] || COL.dark;
export const inkOn = c => { const k = rgb(c); return typeof c === 'string' && INK[c] || (k[0] * 0.3 + k[1] * 0.59 + k[2] * 0.11 > 0.2 ? '#1b1512' : '#efe4cd'); };
export const INK = { cream: '#231a12', dark: '#f0dfc0', or: '#2a0d02', gun: '#f0dfc0', blue: '#eef6ff', red: '#ffe9da', white: '#231a12', olive: '#f0e3c4', brass: '#2a1a04', wood: '#f3dcae', teal: '#e2fff8', yellow: '#241600', green: '#e8ffe2', flesh: '#ffe0f2', violet: '#eee2ff', ivory: '#2a1c0c', char: '#c9c3b2', navy: '#e6dcc4', stone: '#24201e', slate: '#ffd9cc', sand: '#15130a', coral: '#2a0803', aqua: '#021a1a', ink: '#e8e4d8' };
const D = COL.dark;
export const SKINS = {
  field: { face: COL.cream, rough: 0.52, metal: 0.02, base: D, edge: 14, ink: '#2b211a', trim: C.steel, grip: true, key: 'cream', wear: [0.42, 0.5, 0.7, 0.45] },
  dark: { face: COL.dark, rough: 0.55, metal: 0.25, base: [0.02, 0.02, 0.024], edge: 10, ink: '#e8d8ba', trim: C.steel, grip: true, key: 'gun' },
  brass: { face: COL.wood, rough: 0.34, metal: 0, base: C.brass, baseMetal: 0.95, baseRough: 0.28, edge: 22, ink: '#f3dcae', trim: C.brass, grip: false, key: 'ivory', wear: 0 },
  lab: { face: C.white, rough: 0.28, metal: 0, base: [0.52, 0.55, 0.58], edge: 26, ink: '#36414a', trim: [0.6, 0.64, 0.68], grip: false, key: 'white', wear: 0 },
  olive: { face: COL.olive, rough: 0.7, metal: 0.05, base: [0.05, 0.055, 0.035], edge: 8, ink: '#efe2bf', trim: C.steel, grip: true, key: 'olive' },
  hazard: { face: COL.yellow, rough: 0.5, metal: 0.02, base: D, edge: 12, ink: '#241600', trim: C.steel, grip: true, key: 'dark' },
  steel: { face: [0.42, 0.43, 0.45], rough: 0.32, metal: 0.92, base: D, edge: 6, ink: '#15171a', trim: C.brass, grip: false, key: 'dark' },
  recorder: { face: [0.075, 0.07, 0.058], rough: 0.62, metal: 0.15, base: [0.02, 0.02, 0.018], edge: 12, ink: '#8d887a', trim: C.steel, grip: false, key: 'char', wear: 0.04 },
  camera: { face: [0.016, 0.018, 0.024], rough: 0.7, metal: 0.05, base: C.brass, baseMetal: 0.95, baseRough: 0.35, edge: 7, ink: '#e6dcc4', trim: C.brass, grip: false, key: 'navy', wear: 0.05 },
  slab: { face: [0.80, 0.83, 0.88], rough: 0.22, metal: 0, base: [0.5, 0.53, 0.58], edge: 5, ink: '#1b1d22', trim: [0.6, 0.62, 0.66], grip: false, key: 'white', wear: 0 },
  warning: { face: [0.020, 0.020, 0.022], rough: 0.62, metal: 0.25, base: [0.55, 0.24, 0.03], baseRough: 0.6, edge: 6, ink: '#d9892e', trim: C.steel, grip: false, key: 'dark', wear: [0.62, 0.7, 0.5, 0.8] },
  bay: { face: [0.018, 0.020, 0.026], rough: 0.5, metal: 0.1, base: [0.012, 0.012, 0.015], edge: 5, ink: '#efeee8', trim: C.steel, grip: false, key: 'dark', wear: [0.6, 0.9, 0, 0.3] },
  comm: { face: [0.42, 0.085, 0.035], rough: 0.55, metal: 0.05, base: [0.045, 0.055, 0.06], edge: 18, ink: '#f0dfca', trim: C.steel, grip: true, key: 'gun', wear: [0.45, 0.8, 0.15, 0.5] },
  cassette: { face: [0.045, 0.115, 0.115], rough: 0.55, metal: 0.1, base: [0.014, 0.032, 0.034], edge: 5, ink: '#cfe9e0', trim: [0.10, 0.17, 0.17], grip: false, key: 'ivory', wear: [0.18, 0.5, 0, 0.5] },
  sampler: { face: [0.205, 0.185, 0.17], rough: 0.55, metal: 0.1, base: [0.02, 0.02, 0.022], edge: 26, ink: '#2b2624', trim: [0.12, 0.11, 0.10], grip: false, key: 'stone', wear: 0.03 },
  kit: { face: [0.10, 0.12, 0.12], rough: 0.5, metal: 0.05, base: [0.02, 0.035, 0.038], edge: 8, ink: '#ffd9cc', trim: [0.3, 0.16, 0.13], grip: false, key: 'slate', wear: 0 },
  matrix: { face: [0.006, 0.006, 0.005], rough: 0.5, metal: 0.1, base: [0.5, 0.45, 0.28], baseRough: 0.6, edge: 16, ink: '#d6cd9c', trim: [0.2, 0.18, 0.12], grip: false, key: 'sand', wear: 0 },
  clear: { face: [0.46, 0.52, 0.52], rough: 0.12, metal: 0, base: [0.30, 0.36, 0.37], edge: 22, ink: '#1c1f22', trim: [0.6, 0.66, 0.66], grip: false, key: 'white', wear: 0 },
  hifi: { face: [0.27, 0.31, 0.28], rough: 0.7, metal: 0.05, base: [0.10, 0.12, 0.11], edge: 20, ink: '#20261f', trim: C.steel, grip: false, key: 'white', wear: 0.03 },
  terrazzo: { face: [0.66, 0.63, 0.59], rough: 0.6, metal: 0, base: [0.10, 0.10, 0.105], edge: 24, ink: '#2a2a2b', trim: C.brass, grip: false, key: 'dark', wear: 0, speck: 1 },
  telemetry: { face: [0.004, 0.004, 0.005], rough: 0.4, metal: 0.1, base: [0.02, 0.02, 0.022], edge: 3, ink: '#ff7a1c', trim: [0.2, 0.2, 0.2], grip: false, key: 'or', wear: 0 },
  inventory: { face: [0.075, 0.10, 0.065], rough: 0.6, metal: 0.15, base: [0.24, 0.17, 0.07], baseMetal: 0.7, baseRough: 0.45, edge: 10, ink: '#e4d3a0', trim: C.brass, grip: false, key: 'olive', wear: [0.3, 0.4, 0.2, 0.5] },
  hive: { face: C.flesh, rough: 0.26, metal: 0, base: C.chitin, edge: 34, ink: '#ffd9f2', trim: C.bile, grip: false, key: 'flesh', wear: 0 },
};
export const FONT = '"JetBrains Mono",ui-monospace,Menlo,monospace';
