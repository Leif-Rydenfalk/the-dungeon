const cues = { g:'gold', e:'emerald', a:'ammo', r:'armor', h:'heal', k:'heal',
  w:'upgrade', u:'upgrade', j:'relic' };
const tint = { gold:'#ffd97d', emerald:'#76efbf', ammo:'#f1ca97', armor:'#a5d6ff',
  heal:'#ffaaa5', upgrade:'#f5c46e', relic:'#dfb6ff' };

// Each viewport reuses one small glint. Never animate the wrist or the reticle.
function glint(l, cue) {
  if (!l.el || !l.el.animate || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  if (!l.glint) {
    const el = document.createElement('span');
    el.setAttribute('aria-hidden', 'true');
    el.style.cssText = 'position:absolute;left:50%;top:68%;width:min(35%,130px);height:2px;pointer-events:none;opacity:0;background:linear-gradient(90deg,transparent,currentColor,transparent);filter:drop-shadow(0 0 4px currentColor)';
    l.el.append(el);
    l.glint = el;
  }
  l.glint.style.color = tint[cue] || '#ffecc3';
  l.spark?.cancel();
  l.spark = l.glint.animate([
    {opacity:0, transform:'translate(-50%,8px) scaleX(.1)'},
    {opacity:1, transform:'translate(-50%,0) scaleX(1)', offset:.24},
    {opacity:0, transform:'translate(-50%,-6px) scaleX(.6)'}
  ], {duration:cue === 'relic' ? 680 : 360, easing:'ease-out'});
}

// One short receipt per local player. A shower of gold should never drown
// the instructions for a relic, nor play dozens of simultaneous sounds.
export function pickup(l, m, now, snd) {
  if (m.w >= 0) l.w = m.w;
  const money = m.k === 'g' || m.k === 'e';
  const sound = !money && m.gold > 0 ? 'gold' : cues[m.k] || 'item';
  const next = l.pickupSounds ??= {};
  if (!(now < next[sound])) {
    snd.sfx(sound, money ? .55 : .8);
    next[sound] = now + (sound === 'relic' ? 500 : 150);
    glint(l, sound);
  }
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
