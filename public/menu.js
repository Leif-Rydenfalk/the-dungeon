// The start screen is the place itself. This file only keeps the few words on top of it; the picture is made in main.js (dream()).
const suits = ['#50baff','#ff933f','#64e3bb','#d29cff','#ff7186','#ffdb62'];
export function suit(name) {
  let n = 0;
  for (const c of name.toLowerCase()) n = (n*31+c.codePointAt(0)) >>> 0;
  return suits[n % suits.length];
}
export class Menu {
  constructor(root) { this.scr = 'title'; this.page = 0; this.key = ''; this.root = root; this.q = k => root.querySelector(k); this.marks = [0,1,2,3].map(() => this.q('#marks').appendChild(document.createElement('i'))); this.tags = []; this.multiplayer = multiplayer(root); }
  // d: {max, best, people:[{n,l,on,me}], ready, sound}
  draw(d) { const k = JSON.stringify([d, this.scr, this.page]); if (k === this.key) return; this.key = k; this.multiplayer(d); const open = this.page < d.max; this.root.className = (this.root.classList.contains('decked') ? 'decked ' : '')+'s-'+this.scr+(d.ready ? '' : ' wait')+(open ? '' : ' shut'); this.q('#go').textContent = !d.ready ? 'Loading dungeon…' : this.scr === 'title' ? (d.max > 1 ? 'Choose level' : 'Play') : 'Enter level '+(this.page+1); this.marks.forEach((m, i) => m.className = (i === this.page ? 'on ' : '')+(i < d.max ? '' : 'no')); this.q('#snd').textContent = d.sound ? 'sound off' : 'sound on'; }
  // names under the figures: [{n, x, y, a}] in 0..1 of the screen
  names(list) { while (this.tags.length < list.length) { const e = document.createElement('span'); this.q('#names').append(e); this.tags.push(e); } this.tags.forEach((e, i) => { const t = list[i]; e.hidden = !t; if (!t) return; if (e.textContent !== t.n) e.textContent = t.n; e.style.transform = `translate(${(t.x*innerWidth).toFixed(1)}px,${(t.y*innerHeight).toFixed(1)}px) translateX(-50%)`; e.style.opacity = t.a.toFixed(2); }); }
}

// Both the rendered JOIN key and the plain HTML menu open #others. Keep the
// existing QR, URL and controller name inputs so the game still owns them.
function multiplayer(root) {
  const panel = root.querySelector('#others');
  const code = location.pathname.match(/\/(\d{6})\/$/)?.[1];
  const pretty = code ? code.slice(0,3)+' '+code.slice(3) : '';
  const open = document.createElement('button');
  open.id = 'multiplayer';
  open.textContent = 'Multiplayer'+(code ? ' · '+pretty : '');
  open.setAttribute('aria-controls', 'others');
  open.setAttribute('aria-haspopup', 'dialog');
  open.setAttribute('aria-expanded', 'false');
  root.append(open);
  const css = document.createElement('style');
  css.textContent = `
    #title #multiplayer,#title #others button {
      font:500 16px/1.3 Optima,Candara,"Segoe UI",sans-serif;
      border:1px solid #cae4dc66;border-radius:6px;min-height:44px;
      padding:9px 14px;color:#edf9f5;background:#0a1819ec;cursor:pointer
    }
    #title #multiplayer{position:absolute;top:calc(12px + env(safe-area-inset-top));
      right:calc(12px + env(safe-area-inset-right));z-index:2;font-variant-numeric:tabular-nums}
    #title #multiplayer:hover,#title #others button:hover{background:#204238}
    #title #multiplayer:focus-visible,#title #others :focus-visible{outline:2px solid #ffc874;outline-offset:3px}
    #title #others{display:flex;align-items:flex-start;justify-content:center;touch-action:pan-y;
      padding:max(18px,env(safe-area-inset-top)) 14px max(18px,env(safe-area-inset-bottom));text-align:center}
    #party{width:min(100%,420px);margin:auto;display:grid;gap:14px;min-width:0}
    #party h2{color:#f3f5ef;font-size:1.55em;font-weight:400}
    #party>div,#party section{display:grid;gap:12px}
    #party .modes{grid-template-columns:1fr 1fr;gap:8px}
    #title #others button[aria-pressed=true]{color:#ffcb80;border-color:#ffc874;background:#352b1e}
    #party .qr{width:min(42vw,30vh,180px);min-width:120px;justify-self:center;margin:0}
    #title #party .url{font-size:16px;overflow-wrap:anywhere;line-height:1.3}
    #title #party .url.digits{font-size:clamp(34px,6vh,60px);font-variant-numeric:tabular-nums;letter-spacing:.07em;color:#ffcb80}
    #party p,#party #how{font-size:15px;line-height:1.4;color:#c7d7d2}
    #title #others .pn{width:100%;padding:10px 6px;font-size:16px;border:1px solid #cae4dc66;border-radius:5px;background:#0a1819ec}
    #party .pads{display:grid;gap:8px;grid-template-columns:repeat(2,minmax(0,1fr))}
    #title #others #done{background:#efc384;color:#14231f;border-color:#efc384}
    #title #others #done:hover{background:#ffd8a4}
    #party a{color:inherit;text-underline-offset:4px;padding:8px;font-size:15px}
    @media(max-width:380px){#title #multiplayer{font-size:14px;padding:7px 10px}}
  `;
  document.head.append(css);
  const box = document.createElement('div');
  box.id = 'party';
  box.innerHTML = `
    <h2 id="partyTitle">Multiplayer</h2>
    <div class="modes" role="group" aria-label="How to play together">
      <button id="invite" aria-controls="remotePlayers">Invite players</button>
      <button id="local" aria-controls="localPlayers">Split screen</button>
    </div>
    <section id="remotePlayers" aria-labelledby="invite"></section>
    <section id="localPlayers" aria-labelledby="local">
      <p>Connect up to four controllers. Give each player a name, then press ✕ or A on each controller to join.</p>
      <div class="pads"></div>
      <p>Choose a level with ↑ or ↓. Press ✕ or A again to play. Switch Pro and Joy-Con are supported.</p>
    </section>
    <p id="online" role="status"></p>
    <button id="done">Done</button>
  `;
  const q = s => box.querySelector(s);
  const remote = q('#remotePlayers'), local = q('#localPlayers');
  const qr = panel.querySelector('.qr'), url = panel.querySelector('.url'), how = panel.querySelector('#how');
  if (code) url.classList.add('digits');
  remote.append(qr, url, how);
  if (code) {
    const copy = document.createElement('button');
    copy.textContent = 'Copy invite link';
    copy.onclick = async () => {
      try {
        await navigator.clipboard.writeText(new URL('./', location.href).href);
        copy.textContent = 'Link copied';
      } catch {
        copy.textContent = 'Share code '+pretty+' instead';
      }
      setTimeout(() => { copy.textContent = 'Copy invite link'; }, 3000);
    };
    remote.append(copy);
    const other = document.createElement('a');
    other.href = '../';
    other.textContent = 'Join a different game';
    box.append(other);
  }
  panel.querySelectorAll('.pn').forEach((input, i) => {
    input.placeholder = 'Player '+(i+1);
    input.setAttribute('aria-label', 'Controller '+(i+1)+' name');
    q('.pads').append(input);
  });
  panel.replaceChildren(box);
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'true');
  panel.setAttribute('aria-labelledby', 'partyTitle');
  function choose(split) {
    local.hidden = !split;
    remote.hidden = split;
    q('#local').setAttribute('aria-pressed', String(split));
    q('#invite').setAttribute('aria-pressed', String(!split));
  }
  function show(split) {
    choose(split);
    panel.hidden = false;
  }
  function close() { panel.hidden = true; }
  q('#local').onclick = () => choose(true);
  q('#invite').onclick = () => choose(false);
  q('#done').onclick = close;
  open.onclick = e => { e.stopPropagation(); show(false); };
  open.onpointerdown = e => e.stopPropagation();
  open.onkeydown = e => { if (['Enter','Space'].includes(e.code)) e.stopPropagation(); };
  panel.onclick = e => { e.stopPropagation(); if (e.target === panel) close(); };
  panel.addEventListener('touchend', e => e.stopPropagation());
  panel.onkeydown = e => {
    if (e.ctrlKey || e.metaKey) return;
    e.stopPropagation();
    if (e.key === 'Escape') close();
    if (e.key === 'Tab') {
      const first = q('#invite'), last = q('a') || q('#done');
      if (e.shiftKey && e.target === first) { e.preventDefault(); last.focus(); }
      if (!e.shiftKey && e.target === last) { e.preventDefault(); first.focus(); }
    }
  };
  choose(false);
  new MutationObserver(() => {
    open.setAttribute('aria-expanded', String(!panel.hidden));
    if (panel.hidden) {
      choose(false);
      if (!root.hidden) open.focus({ preventScroll: true });
    } else {
      (local.hidden ? q('#invite') : q('#local')).focus({ preventScroll: true });
      panel.scrollTop = 0;
    }
  }).observe(panel, { attributes: true, attributeFilter: ['hidden'] });
  // A new room is still the same multiplayer world whether entered alone,
  // by invitation, or with a controller. Setup is only shown on first entry.
  let started = false, previousPads = 0;
  return d => {
    if (!d.ready) return;
    if (!started) {
      started = true;
      if (code) {
        how.textContent = 'Scan the QR code or enter these six digits on another screen.';
        try {
          const setup = sessionStorage.getItem('dd.setup');
          if (setup === 'host:'+code || setup === 'split:'+code) {
            sessionStorage.removeItem('dd.setup');
            show(setup === 'split:'+code);
          }
        } catch {}
      } else how.textContent = 'Scan the QR code or open this address on another screen.';
    }
    const people = d.people.filter(p => p.on);
    const roster = root.querySelector('#roster');
    roster.textContent = '';
    for (const p of people) {
      const row = document.createElement('span'), avatar = document.createElement('i');
      avatar.style.color = suit(p.n);
      row.append(avatar, p.n+(p.me ? ' (you)' : ''));
      roster.append(row);
    }
    const pads = d.pads ?? 0;
    if (pads > previousPads && !panel.hidden) close();
    previousPads = pads;
    const names = people.map(p => p.n).join(', ');
    q('#online').textContent = names ? 'In this game · '+names : '';
  };
}
