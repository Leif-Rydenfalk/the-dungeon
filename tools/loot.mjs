import assert from 'node:assert/strict';
import { pickup } from '../public/loot.js';

const a = {}, b = {}, sounds = [];
const snd = { sfx: name => sounds.push(name) };
const coin = { w:-1, k:'g', gold:3, m:'+3' };
for (let i=0; i<24; i++) pickup(a, coin, i, snd);
assert.equal(a.told, '+72 gold');
assert.deepEqual(sounds, ['gold']);
pickup(a, { k:'j', w:4, m:'A FIRE AXE' }, 100, snd);
pickup(a, { k:'a', w:-1, m:'+ammo' }, 101, snd);
pickup(a, coin, 110, snd);
assert.equal(a.told, 'a fire axe · +75 gold');
assert.equal(a.toast, 7);
assert.equal(a.w, 4);
pickup(b, coin, 110, snd);
assert.equal(b.told, '+3 gold');
pickup(a, { k:'r', w:-1, m:'+25 armor' }, 9000, snd);
assert.equal(a.told, '+25 armor');
assert.equal(a.toast, 3);
console.log('Loot receipts passed');
const cues = [];
for (const k of ['a','r','h','k','u','w','j','e']) {
  const local = {};
  for (let t=0; t<100; t+=10) pickup(local, { k, w:-1, m:'item', gold:0 }, t, {sfx:n=>cues.push(n)});
}
assert.deepEqual(cues, ['ammo','armor','heal','heal','upgrade','upgrade','relic','emerald']);
pickup({}, {k:'j', w:-1, m:'+30', gold:30}, 0, {sfx:n=>cues.push(n)});
assert.equal(cues.at(-1),'gold');
console.log('Pickup material cues and cooldowns passed');
