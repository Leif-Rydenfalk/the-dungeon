// The start screen is the place itself. This file only keeps the few words on top of it; the picture is made in main.js (dream()).
export class Menu {
  constructor(root) { this.scr = 'title'; this.page = 0; this.key = ''; this.root = root; this.q = k => root.querySelector(k); this.marks = [0,1,2,3].map(() => this.q('#marks').appendChild(document.createElement('i'))); this.tags = []; }
  // d: {max, best, people:[{n,l,on,me}], ready, sound}
  draw(d) { const k = JSON.stringify([d, this.scr, this.page]); if (k === this.key) return; this.key = k; const open = this.page < d.max; this.root.className = (this.root.classList.contains('decked') ? 'decked ' : '')+'s-'+this.scr+(d.ready ? '' : ' wait')+(open ? '' : ' shut'); this.q('#go').textContent = this.scr === 'title' ? 'press start' : 'level '+(this.page+1); this.marks.forEach((m, i) => m.className = (i === this.page ? 'on ' : '')+(i < d.max ? '' : 'no')); this.q('#snd').textContent = d.sound ? 'sound off' : 'sound on'; }
  // names under the figures: [{n, x, y, a}] in 0..1 of the screen
  names(list) { while (this.tags.length < list.length) { const e = document.createElement('span'); this.q('#names').append(e); this.tags.push(e); } this.tags.forEach((e, i) => { const t = list[i]; e.hidden = !t; if (!t) return; if (e.textContent !== t.n) e.textContent = t.n; e.style.transform = `translate(${(t.x*innerWidth).toFixed(1)}px,${(t.y*innerHeight).toFixed(1)}px) translateX(-50%)`; e.style.opacity = t.a.toFixed(2); }); }
}
