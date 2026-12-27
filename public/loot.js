// One short receipt per local player. A shower of gold should never drown
// the instructions for a relic, nor play dozens of simultaneous sounds.
export function pickup(l, m, now, snd) {
  if (m.w >= 0) l.w = m.w;
  const money = m.k === 'g' || m.k === 'e';
  const sound = m.k === 'g' ? 'gold' : m.k === 'e' ? 'emerald' : 'item';
  const next = l.pickupSounds ??= {};
  if (!(now < next[sound])) {
    snd.sfx(sound, money ? .55 : .8);
    next[sound] = now + 150;
  }
  if (m.k === 'j' && !m.gold) snd.sfx('chest', .7);
  const recent = l.loot && now < l.loot.until && l.told === l.loot.line;
  const receipt = recent ? l.loot : { amount: 0, priority: 0, label: '' };
  if (money && m.gold > 0) receipt.amount += m.gold;
  else {
    const priority = m.gold ? 1 : m.k === 'j' ? 4 : 'wuk'.includes(m.k) ? 3 : 2;
    if (priority >= receipt.priority) {
      receipt.label = m.m.toLowerCase();
      receipt.priority = priority;
    }
  }
  receipt.line = [receipt.label, receipt.amount ? '+'+receipt.amount+' gold' : ''].filter(Boolean).join(' · ');
  receipt.until = now + 1100;
  l.loot = receipt;
  l.told = receipt.line;
  l.toast = Math.max(recent ? l.toast : 0, m.k === 'j' ? 7 : money ? 1.8 : 3);
}
