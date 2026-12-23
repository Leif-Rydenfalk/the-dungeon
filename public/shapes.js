// A box with soft edges, split into cells about `cell` metres wide so baked light can vary across it.
export function softBox(w, h, d, r = 0.1, cell = 1, seg = 2) {
  r = Math.min(r, w/2, h/2, d/2); const S = [w, h, d], pos = [], nor = [], idx = [];
  const ticks = L => { const t = []; for (let i = 0; i <= seg; i++) t.push(-L/2 + r*(1-Math.cos(i/seg*Math.PI/2))); const n = Math.max(1, Math.round((L-2*r)/cell)); for (let i = 1; i < n; i++) t.push(-L/2+r+(L-2*r)*i/n); for (let i = seg; i >= 0; i--) t.push(L/2 - r*(1-Math.cos(i/seg*Math.PI/2))); return t; };
  for (let ax = 0; ax < 3; ax++) for (const sg of [1, -1]) { const u = (ax+1)%3, v = (ax+2)%3, A = ticks(S[u]), B = ticks(S[v]), base = pos.length/3;
    for (const b of B) for (const a of A) { const p = [0,0,0]; p[ax] = sg*S[ax]/2; p[u] = a; p[v] = b; const c = p.map((q, i) => Math.max(-S[i]/2+r, Math.min(S[i]/2-r, q))), n = p.map((q, i) => q-c[i]), l = Math.hypot(...n) || 1; for (let i = 0; i < 3; i++) { nor.push(n[i]/l); pos.push(c[i]+n[i]/l*r); } }
    for (let j = 0; j < B.length-1; j++) for (let i = 0; i < A.length-1; i++) { const a = base+j*A.length+i, b = a+1, c = a+A.length, e = c+1; sg > 0 ? idx.push(a,b,e,a,e,c) : idx.push(a,e,b,a,c,e); } }
  return { pos, nor, idx };
}
