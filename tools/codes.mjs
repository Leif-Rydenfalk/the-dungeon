// Do games with a join code work, and stay apart? node tools/codes.mjs http://127.0.0.1:8667/dungeon/ [--flood] [--guess]
// Makes two new games (given back after two days unless somebody plays). --guess tries wrong codes until the server says stop: only on a spare server.
import { readFileSync } from 'node:fs';
const cargoVersion = readFileSync(new URL('../server/Cargo.toml', import.meta.url), 'utf8').match(/^version\s*=\s*"([^"]+)"/m)?.[1] || '0.5.1';
const base = new URL(process.argv[2]), has = f => process.argv.includes(f); let bad = 0; const ok = (n, v, x = '') => { console.log(v ? 'ok  ' : 'FAIL', n, x); if (!v) bad++; }, wait = ms => new Promise(r => setTimeout(r, ms)), until = async (f, ms = 15000) => { const t = Date.now(); while (Date.now()-t < ms) { if (f()) return true; await wait(50); } return false; };
const get = (p, o) => fetch(new URL(p, base), o);
const open = async code => { const ws = new WebSocket(new URL(code+'/ws', base).href.replace(/^http/, 'ws')), c = { ws, n: 0, joined: 0, all: [], send: m => ws.readyState === 1 && ws.send(typeof m === 'string' ? m : JSON.stringify(m)) }; ws.onmessage = e => { const m = JSON.parse(e.data); if (m.t === 'w') c.w = m; else if (m.t === 's') { c.s = m; c.n++; } else { if (m.t === 'joined') c.joined = m.pid; c.all.push(m); } }; ws.onclose = () => c.closed = true; ws.onerror = () => c.closed = true; await until(() => c.w || c.closed); return c; };
const join = async (c, name, dev) => { c.joined = 0; c.send({ t: 'join', slot: 0, key: 'n:'+name.toLowerCase(), name, color: '#777777', dev }); await until(() => c.joined); return c.joined; };
const people = c => c.s?.pl.length ?? -1;

const first = await get(''), lobby = await first.text(); ok('lobby offers solo, host, split screen and join by code', first.ok && ['new','host','split','in'].every(id => lobby.includes('id="'+id+'"')) && lobby.includes('v'+cargoVersion), first.status);
const A = (await (await get('new?make=1')).text()).trim(), B = (await (await get('new?make=1')).text()).trim(); ok('a new game gets six digits', /^\d{6}$/.test(A) && /^\d{6}$/.test(B) && A !== B, A+' '+B);
ok('its code is found', (await get('find/'+A)).status === 200); ok('a wrong code is not', (await get('find/000000')).status === 404); ok('nonsense is not', (await get('find/abcdef')).status === 404);
await Promise.all(['', 'main.js', 'world.json', 'map.bin', 'creatures.bin', 'url', 'qr.svg'].map(async p => { const r = await get(A+'/'+p), t = await r.text(); ok('serves '+(p || 'the game page'), r.ok, r.status); if (p === 'url') ok('the join code points at this game', t.endsWith('/'+A+'/'), t); }));
{ const r = await get(A, { redirect: 'manual' }); ok('without the last slash it still finds the game', r.status === 307 && r.headers.get('location')?.endsWith(A+'/'), r.headers.get('location')); }
for (const p of ['../save.json', '%2e%2e/save.json', '..%2fgames%2f'+A+'.json', A+'.json', A+'/../'+A+'.json', A+'/..%2f..%2fgames%2f'+A+'.json']) { const t = await (await fetch(base.href+p)).text(); ok('keeps the saves private: '+p, !/"players"/.test(t)); }
const a = await open(A), b = await open(A), z = await open(B); ok('live connection', a.w && b.w && z.w);
await join(a, 'Mira', 'one'); await join(b, 'Olle', 'two'); await join(z, 'Mira', 'three'); await until(() => people(a) === 2 && people(z) === 1);
ok('two people with the same code are together', people(a) === 2, people(a)); ok('another code is another world', people(z) === 1, people(z));
const seed = z.w.seed; b.send({ t: 'opt', pvp: true }); ok('a group sets its own rules', await until(() => a.w.pvp === true)); ok('and only its own', z.w.pvp === false);
{ const old = a.w.seed; a.send({ t: 'reset' }); ok('a group can start its dungeon over', await until(() => a.w.seed !== old), old+' to '+a.w.seed); ok('the other group keeps theirs', z.w.seed === seed); }
for (const m of ['nonsense', '[]', '7', 'null', '{"t":5}', '{"t":"i"}', '{"t":"join"}', { t: 'i', pid: a.joined, p: [1e30, -1e30, 1e308], v: [1e30, 0, 0], yaw: 1e300, pitch: 'x' }, { t: 'fire', pid: a.joined, w: 99, o: [1e30, 1e30, 1e30], d: [1e30, 0, 0], e: Array(5000).fill([1e30, 1, 1]), h: [] }, { t: 'fire', pid: a.joined, w: -1, o: null, d: null, e: 5, h: 5 }, ...['take', 'pick', 'use', 'lever', 'door', 'chip', 'buy', 'level', 'lift', 'lobby', 'dead', 'hurt'].flatMap(t => [{ t, pid: a.joined, i: 1e15, id: -5, n: 1e18 }, { t, pid: a.joined, i: 'x', id: null, lvl: 999 }])]) a.send(m);
{ const c = await open(A), n = c.n; await wait(1500); ok('the world still runs after nonsense', c.n-n > 15, c.n-n+' updates in 1.5 s'); c.ws.close(); }
if (has('--flood')) { for (let i = 0; i < 20000; i++) a.send({ t: 'i', pid: a.joined, p: [0, 2, 5], v: [0, 0, 0] }); const n = z.n; await wait(2000); ok('a flood in one game does not slow another', z.n-n > 28, z.n-n+' updates in 2 s'); }
for (const x of [a, b, z]) x.ws.close();
if (has('--guess')) { let s = 0, n = 0; while (s !== 429 && n < 40) { s = (await get('find/'+(200000+n))).status; n++; } ok('guessing codes is stopped', s === 429, 'after '+n+' tries'); }
console.log(bad ? bad+' FAILED' : 'ALL PASSED', 'made', A, B); process.exit(bad ? 1 : 0);
