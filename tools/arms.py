#!/usr/bin/env python3
"""Packs the weapons and the hands that hold them: python3 tools/arms.py <folder with the models> public/arms

The models are real ones: weapons from Poly Haven (CC0), hands from the WebXR input profiles (MIT). Nothing of them is redrawn.
Every weapon comes out in metres with its grip at the origin: +z where it points, +y up, -x to the right.
A hand has 25 joints. Here its fingers are bent round the grip once and for all, so the game has no skinning to do."""
import json, struct, sys, os, subprocess
import numpy as np
SRC, OUT = sys.argv[1], sys.argv[2]
os.makedirs(OUT, exist_ok=True)
KIND = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
WIDE = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT4': 16}

def rot(axis, deg):
    a = np.asarray(axis, float); a = a/np.linalg.norm(a); t = np.radians(deg); K = np.array([[0, -a[2], a[1]], [a[2], 0, -a[0]], [-a[1], a[0], 0]])
    return np.eye(3)+np.sin(t)*K+(1-np.cos(t))*K@K
def euler(x, y, z): return rot((0, 0, 1), z)@rot((0, 1, 0), y)@rot((1, 0, 0), x)

class Gltf:
    def __init__(s, path):
        b = open(path, 'rb').read(); s.dir = os.path.dirname(path)
        if b[:4] == b'glTF':
            n = struct.unpack('<I', b[12:16])[0]; s.j = json.loads(b[20:20+n]); s.buf = [b[28+n:]]
        else:
            s.j = json.loads(b); s.buf = [open(os.path.join(s.dir, q['uri']), 'rb').read() for q in s.j['buffers']]
    def acc(s, i):
        a = s.j['accessors'][i]; v = s.j['bufferViews'][a['bufferView']]; w = WIDE[a['type']]; t = np.dtype(KIND[a['componentType']]); at = v.get('byteOffset', 0)+a.get('byteOffset', 0); st = v.get('byteStride', 0) or t.itemsize*w
        raw = np.frombuffer(s.buf[v.get('buffer', 0)], np.uint8, count=st*(a['count']-1)+t.itemsize*w, offset=at)
        r = np.lib.stride_tricks.as_strided(raw, (a['count'], t.itemsize*w), (st, 1)).copy().view(t).reshape(a['count'], w)
        return r.astype(np.float64)/np.iinfo(t).max if a.get('normalized') else r
    def node(s, name): return next(n for n in s.j['nodes'] if n.get('name') == name)
    def parts(s, names):
        for name in names:
            n = s.node(name); q = n.get('rotation', [0, 0, 0, 1]); x, y, z, w = q
            R = np.array([[1-2*(y*y+z*z), 2*(x*y-z*w), 2*(x*z+y*w)], [2*(x*y+z*w), 1-2*(x*x+z*z), 2*(y*z-x*w)], [2*(x*z-y*w), 2*(y*z+x*w), 1-2*(x*x+y*y)]]); t = np.array(n.get('translation', [0, 0, 0]))
            for p in s.j['meshes'][n['mesh']]['primitives']:
                a = p['attributes']; yield name, p['material'], s.acc(a['POSITION'])@R.T+t, s.acc(a['NORMAL'])@R.T, s.acc(a['TEXCOORD_0']), s.acc(p['indices']).reshape(-1).astype(np.uint32)

# ---- the hand. At rest its fingers point along -y, its palm looks along -x and its thumb lies at -z (the left one is mirrored in x)
FING = {'index': 'index-finger', 'middle': 'middle-finger', 'ring': 'ring-finger', 'pinky': 'pinky-finger'}
def over(at, M, laid):
    """the thumb closes over the fingers: its tip lies on the outside of the bent index and middle finger, and no part of it goes through them"""
    w = lambda m, n: m[n][0]@at[n]+m[n][1]; bones = []
    for b in FING.values(): j = [w(M, f'{b}-phalanx-{k}') for k in ('proximal', 'intermediate', 'distal')]+[w(M, f'{b}-tip')]; bones += list(zip(j, j[1:]))
    mid = np.mean([w(M, f'{b}-phalanx-{k}') for b in ('index-finger', 'middle-finger') for k in ('intermediate', 'distal')], 0); palm = np.mean([at[f'{b}-phalanx-proximal'] for b in FING.values()], 0)*.55; out = mid-palm; aim = mid+out/np.linalg.norm(out)*.019
    def off(p, a, b): u = np.clip(np.dot(p-a, b-a)/np.dot(b-a, b-a), 0, 1); return np.linalg.norm(p-a-u*(b-a))
    def cost(q):
        m = laid(q); T = [w(m, n) for n in ('thumb-phalanx-proximal', 'thumb-phalanx-distal', 'thumb-tip')]; pts = T+[(T[0]+T[1])/2, (T[1]+T[2])/2]
        return np.sum((T[2]-aim)**2)*1e4+sum(max(0, .0175-off(p, a, b))**2 for p in pts for a, b in bones)*6e4+np.sum((np.array(q)/[90, 70, 60, 70])**2)*.02
    rng = np.random.default_rng(3); lo, hi = np.array([-10, -20, 0, 0]), np.array([110, 90, 70, 85]); best = min((lo+(hi-lo)*rng.random(4) for _ in range(1500)), key=cost); k = 14.
    for _ in range(1500):
        q = np.clip(best+rng.normal(0, k, 4), lo, hi); k = max(.3, k*.997)
        if cost(q) < cost(best): best = q
    print('thumb over the fingers', best.round(), 'cost', round(cost(best), 2)); return best
def hand(side, bend, thumb, spread=0):
    """bend: per finger the angles of its three joints, in degrees. thumb: laid down forwards, turned in over the palm, then its two joints"""
    g = Gltf(f'{SRC}/hand/{side}.glb'); sk = g.j['skins'][0]; names = [g.j['nodes'][k]['name'] for k in sk['joints']]; at = {n['name']: np.array(n.get('translation', [0, 0, 0]), float) for n in g.j['nodes'] if 'name' in n}
    p = g.j['meshes'][0]['primitives'][0]; P, N, UV = (g.acc(p['attributes'][k]).astype(float) for k in ('POSITION', 'NORMAL', 'TEXCOORD_0')); J, Wt, I = g.acc(p['attributes']['JOINTS_0']).astype(int), g.acc(p['attributes']['WEIGHTS_0']).astype(float), g.acc(p['indices']).reshape(-1).astype(np.uint32)
    s = 1 if side == 'right' else -1
    M = {n: (np.eye(3), np.zeros(3)) for n in names}
    def turn(up, name, R):  # the joint `name` turns by R about its own place, after everything before it in the finger has moved
        A, t = up; c = at[name]; return A@R, t+A@(c-R@c)
    for k, base in FING.items():
        m = M['wrist']; bs = bend[k]; ax = at[f'{base}-phalanx-intermediate']-at[f'{base}-phalanx-proximal']; side_ax = np.cross(ax, [1, 0, 0]); side_ax /= np.linalg.norm(side_ax); side_ax = side_ax if side_ax[2] > 0 else -side_ax
        M[f'{base}-metacarpal'] = m
        for jn, deg in zip(('proximal', 'intermediate', 'distal'), bs):
            nm = f'{base}-phalanx-{jn}'; m = turn(m, nm, rot(side_ax, -deg*s)); M[nm] = m
        M[f'{base}-tip'] = m
    def laid(q):
        z, a, b, c = q; out = {}; m = turn(M['wrist'], 'thumb-metacarpal', rot([0, 1, 0], -a*s)@rot([1, 0, 0], -z)); out['thumb-metacarpal'] = m; d = at['thumb-phalanx-distal']-at['thumb-phalanx-proximal']; ax = np.cross(d, [1, 0, 0]); ax /= np.linalg.norm(ax)
        for nm, deg in (('thumb-phalanx-proximal', b), ('thumb-phalanx-distal', c)): m = turn(m, nm, rot(ax, -deg*s)); out[nm] = m
        out['thumb-tip'] = m; return out
    if thumb == 'over': thumb = over(at, M, laid)
    M.update(laid(thumb))
    Rm = np.array([M[n][0] for n in names]); Tm = np.array([M[n][1] for n in names]); Wt = Wt/Wt.sum(1, keepdims=True)
    Q = np.einsum('vk,vkij,vj->vi', Wt, Rm[J], P)+np.einsum('vk,vkj->vj', Wt, Tm[J]); K = np.einsum('vk,vkij,vj->vi', Wt, Rm[J], N)
    return Q, K, UV, I
def sleeve(side, arm):
    """a jacket's sleeve, from just over the wrist backwards: an oval that widens and creases, and lies in folds where it is pushed up"""
    rng = np.random.default_rng(7 if side == 'right' else 8); n, m = 90, 56; rows = []; L = .66; s = 1 if side == 'right' else -1; c0 = np.array([.036*s, .066, .008])
    # folds: a few slanting ridges, each round only part of the arm, closer together at the wrist
    F = [(L*rng.random()**1.7, rng.uniform(0, 6.28), rng.uniform(.7, 1.5), rng.uniform(-.018, .018), rng.uniform(.006, .013), rng.uniform(.0025, .0060)) for _ in range(26)]
    for i in range(n+1):
        t = i/n; y = t*L; f = np.exp(-y/.10); r = .034+.052*min(1, t*1.4)**.8+.004*np.exp(-((y-.004)/.006)**2); row = []
        for k in range(m+1):
            a = k/m*2*np.pi; d = [(a-q0+np.pi)%(2*np.pi)-np.pi for _, q0, *_ in F]; fold = sum(h*np.exp(-((y-y0-sl*u)/w)**2-(u/wd)**2) for (y0, _, wd, sl, w, h), u in zip(F, d))-.003; fold *= min(1, max(0, (y-.014)/.02)); q = r+fold
            row.append(c0+np.array([np.cos(a)*q*.86, y, np.sin(a)*q])+np.asarray(arm)*y*np.array([s, 0, 1]))
        rows.append(row)
    # the hem turns inwards, so that one looks into the sleeve and not past it
    hem = [[c0+(p-c0)*np.array([.86, 1, .86])+np.array([0, d, 0]) for p in rows[0]] for d in (.022, .004)]; rows = hem+rows; V = np.array(rows); h, w = V.shape[:2]; P = V.reshape(-1, 3); idx = []
    for i in range(h-1):
        for k in range(w-1): a = i*w+k; idx += [a, a+w, a+1, a+1, a+w, a+w+1]
    I = np.array(idx, np.uint32); N = np.zeros_like(P); T = P[I].reshape(-1, 3, 3); fn = np.cross(T[:, 1]-T[:, 0], T[:, 2]-T[:, 0]); [np.add.at(N, I.reshape(-1, 3)[:, k], fn) for k in range(3)]
    N = N.reshape(h, w, 3); e = N[:, 0]+N[:, -1]; N[:, 0] = N[:, -1] = e; N = N.reshape(-1, 3); N /= np.linalg.norm(N, axis=1, keepdims=True)+1e-9
    mid = P-(c0+np.array([0, 1, 0])*(P[:, 1:2]-c0[1])); 
    if np.sum(N*mid*[1, 0, 1]) < 0: N = -N; I = I.reshape(-1, 3)[:, ::-1].reshape(-1)
    UV = np.array([[k/(w-1)*3, i/(h-1)*8] for i in range(h) for k in range(w)]); return P, N, UV, I

# from the hand's own axes to those of a weapon, for a fist round a grip that stands up: fingers forward, thumb on top, palm towards the grip
STAND = {'right': np.array([[-1, 0, 0], [0, 0, -1], [0, -1, 0.]]), 'left': np.array([[-1, 0, 0], [0, 0, -1], [0, -1, 0.]])}
FIST = {'index': (58, 78, 48), 'middle': (66, 84, 52), 'ring': (68, 86, 54), 'pinky': (66, 84, 52)}
TRIG = {'index': (24, 50, 30), 'middle': (60, 82, 50), 'ring': (64, 84, 52), 'pinky': (64, 84, 52)}
CRADLE = {'index': (34, 48, 32), 'middle': (38, 50, 32), 'ring': (40, 50, 32), 'pinky': (40, 50, 34)}
AXES = {'x': np.array([[0, 0, -1], [0, 1, 0], [1, 0, 0.]]), 'z': np.eye(3), 'up': np.eye(3)}  # which way the model points: +x forward, +z forward, or standing on its end
# a hold: which hand, its fingers, its thumb, how the whole hand is turned (degrees) and where the middle of its fist goes, then how the arm leaves
exec(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'holds.py')).read())

blob, index, tex = bytearray(), {}, {}
def put(P, N, UV, I):
    V = np.concatenate([P, N/(np.linalg.norm(N, axis=1, keepdims=True)+1e-9), UV], 1).astype('<f4'); o = len(blob); blob.extend(V.tobytes()); oi = len(blob); blob.extend(I.astype('<u4').tobytes()); return {'v': o, 'nv': len(V), 'i': oi, 'ni': len(I)}
for name, w in WEAPONS.items():
    g = Gltf(f"{SRC}/{w['from']}/{w['from']}.gltf"); A = AXES[w['axis']]; grip = np.array(w['grip']); turn = euler(*w.get('turn', (0, 0, 0))); parts = []
    for part, mat, P, N, UV, I in g.parts(w['parts']):
        m = g.j['materials'][mat]; pb = m.get('pbrMetallicRoughness', {}); uri = lambda t: g.j['images'][g.j['textures'][t['index']]['source']]['uri'] if t else None
        key = f"{w['from']}{mat}"
        if key not in tex: tex[key] = [uri(pb.get('baseColorTexture')), uri(pb.get('metallicRoughnessTexture')), uri(m.get('normalTexture'))]; tex[key] = [t and os.path.join(g.dir, t) for t in tex[key]]
        parts.append({'n': w.get('move', {}).get(part, ''), 'm': key, **put((P-grip)@A.T@turn.T, N@A.T@turn.T, UV, I)})
    for side, bend, thumb, ang, at, arm in w['hands']:
        R = euler(*ang)@STAND[side]; s = 1 if side == 'right' else -1; mid = np.array([.004*s, -.040, .016])
        for kind, (P, N, UV, I) in (('glove', hand(side, bend, thumb)), ('sleeve', sleeve(side, arm))): parts.append({'n': 'hand', 'm': kind, **put((P-mid)@R.T+at, N@R.T, UV, I)})
    index[name] = parts
for key, t in tex.items():
    for k, src in zip('dan', t):
        if src: subprocess.run(['magick', src, '-resize', '1024x1024>', '-quality', '86' if k == 'n' else '80', f'{OUT}/{key}_{k}.webp'], check=True)
open(f'{OUT}/arms.bin', 'wb').write(blob); json.dump({'parts': index, 'tex': {k: ''.join(c for c, q in zip('dan', t) if q) for k, t in tex.items()}}, open(f'{OUT}/arms.json', 'w'), separators=(',', ':'))
print({k: sum(p['ni'] for p in v)//3 for k, v in index.items()}, len(blob)//1024, 'KB')
