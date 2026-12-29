// Exercise the game dispatcher and visibility queues without a WebGL context.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../public/main.js', import.meta.url), 'utf8');
function section(start, end) {
  const a = source.indexOf(start), b = source.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, 'Missing game code starting at ' + start);
  return source.slice(a, b);
}
const meshes = new Set();
let created = 0, disposed = 0, kind;
const S = {};
const game = runInNewContext(`
  const lazy = [], NONE = new Map(), sides = new Map([['1', 1], ['2', 1]]);
  const blocks = new Map(), panelsIn = new Map(), lampsOf = new Map(), statics = [];
  const water = {}, ready = false, rooms = null, bkeyAt = p => String(p[0]);
  let stamp = 0;
  const touched = () => stamp++, relight = () => {}, $ = () => ({});
  ${section('const crateEntries =', 'function prepare()')}
  ${section('const saws =', 'const showIn =')}
  ${section('const showIn =', '\n')}
  const H1 = {
    ${section('  crateBreak(m) {', '  ping(m) {')}
    ${section('  w(m) {', '    mode.hidden')}
    }
  };
  ({ H1, ensure, showIn, blocks, lazy, lazyBuilt });
`, {
  S,
  wave4: { onCrateBreak(m) { kind ??= S.w.crates.find(c => c.id === m.id)?.kind; } },
  scene: { add(mesh) { meshes.add(mesh); } },
  crateMesh(p, id) {
    created++;
    return { id, dispose() { assert.ok(meshes.delete(this)); disposed++; } };
  },
});
const first = () => ({ id: 101, p: [1, 0, 0], kind: 'ammo' });
const second = () => ({ id: 102, p: [2, 0, 0], kind: 'gold' });
const snapshot = (...crates) => game.H1.w({ seed: 7, crates });
const view = key => new Map([[key, [Number(key), 0, 0]]]);
const left = view('1'), right = view('2');
snapshot(first(), second());
assert.equal(game.ensure(left), 0);
game.blocks.set('1', { done: true, parts: [] });
game.blocks.set('2', { done: true, parts: [] });
assert.equal(game.ensure(left), 1);
assert.equal(created, 1);
const [mesh] = meshes;
game.showIn(left);
assert.equal(mesh.visible, true);
game.showIn(right);
assert.equal(mesh.visible, false);
snapshot(first(), second());
game.ensure(left);
assert.equal(created, 1);
game.H1.crateBreak({ id: 101 });
game.H1.crateBreak({ id: 101 });
assert.equal(kind, 'ammo');
assert.equal(S.w.crates.length, 1);
assert.equal(disposed, 1);
game.H1.crateBreak({ id: 102 });
assert.equal(game.ensure(right), 0);
assert.equal(game.lazy.length, 0);
assert.equal(game.lazyBuilt.length, 0);
snapshot(second());
game.ensure(right);
assert.equal(created, 2);
snapshot({ ...second(), p: [1, 0, 0] });
assert.equal(disposed, 2);
game.ensure(left);
assert.equal(created, 3);
snapshot();
assert.equal(meshes.size, 0);
assert.equal(disposed, created);
assert.equal(game.lazy.length, 0);
assert.equal(game.lazyBuilt.length, 0);
console.log('Crate lifecycle passed');
