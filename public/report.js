// Ctrl+B: a picture of what you see, a red pen, a few words, send. What has not arrived yet waits in the browser and is tried again until it has.
const DB = 'dungeon-reports'; const open = () => new Promise((ok, no) => { const q = indexedDB.open(DB, 1); q.onupgradeneeded = () => q.result.createObjectStore('out', { keyPath: 'id' }); q.onblocked = () => no(new Error('storage busy')); q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error); });
const box = async (how, f) => { const d = await open(); try { return await new Promise((ok, no) => { const t = d.transaction('out', how), r = f(t.objectStore('out')); t.oncomplete = () => ok(r?.result); t.onerror = t.onabort = () => no(t.error); }); } finally { d.close(); } };
const CSS = `#rep{position:fixed;inset:0;z-index:21;overflow:auto;touch-action:pan-y;display:flex;flex-direction:column;align-items:center;justify-items:center;gap:14px;background:#030505ee;font:400 17px/1.4 Optima,Candara,"Segoe UI",sans-serif;color:#dbe6e4;padding:18px}#rep canvas{max-width:min(92vw,1100px);max-height:39vh;flex:none;width:auto;height:auto;border-radius:6px;box-shadow:0 0 0 7px #17181b,0 0 0 8px #55585e,0 14px 40px #000;cursor:crosshair;touch-action:none;background:#000}#rep>*{flex-shrink:0}#rep textarea{box-sizing:border-box;touch-action:auto;width:min(92vw,1100px);height:74px;resize:none;background:#0c1213;color:#eef4f3;border:0;outline:1px solid #dbe6e433;padding:11px 13px;font:inherit;-webkit-user-select:text;user-select:text}#rep textarea:focus{outline-color:#dbe6e4aa}#rep div{display:flex;gap:14px;align-items:center;flex-wrap:wrap;justify-content:center}#rep button{background:linear-gradient(#e6dfce,#cfc7b3);color:#1a1b1e;border:0;border-radius:7px;box-shadow:inset 0 1px #fffbe9,inset 0 -2px #a39a83,0 4px #4a4538,0 6px 12px #000c;transition:transform .06s,box-shadow .06s;font:inherit;padding:9px 16px}#rep button:hover,#rep button:focus-visible{filter:brightness(1.07);outline:2px solid #ffae3b;outline-offset:3px}#rep button:active,#rep .on{transform:translateY(3px);box-shadow:inset 0 1px #fffbe966,inset 0 -1px #a39a83,0 1px #4a4538,0 2px 4px #000c}#rep .on{background:linear-gradient(#ffc46b,#f2a02c)}#rep .go{background:linear-gradient(#ff7a45,#ef4b0d);color:#160700;box-shadow:inset 0 1px #ffc3a8,inset 0 -2px #a83206,0 4px #571a04,0 6px 12px #000c;font-size:19px;padding:9px 34px}#sent{position:fixed;left:50%;top:26px;transform:translateX(-50%);z-index:22;color:#dbe6e4;font:400 17px Optima,Candara,"Segoe UI",sans-serif;text-shadow:0 0 8px #000,0 0 3px #000;pointer-events:none}`;
export class Reports { constructor(g) { this.g = g; this.el = null; this.wait = 2000; const s = document.createElement('style'); s.textContent = CSS; document.head.append(s); setTimeout(() => this.flush(), 6000); addEventListener('online', () => this.flush()); }
  get up() { return !!this.el; }
  say(t) { document.querySelector('#sent')?.remove(); const e = document.createElement('div'); e.id = 'sent'; e.setAttribute('role', 'status'); e.textContent = t; document.body.append(e); setTimeout(() => e.remove(), 3600); }
  close() { this.release?.(); this.release = null; this.el?.remove(); this.el = null; this.g.closed(); }
  async open() { if (this.el || this.busy) return; this.busy = true; let bmp = null; try { if (this.g.picture && typeof createImageBitmap === "function") bmp = await createImageBitmap(await this.g.picture()); } catch (e) { console.warn('picture', e); } this.busy = false; let meta = {};
    try { meta = this.g.meta(); } catch { meta.phase = 'partial'; }
    meta.build = document.querySelector('#build')?.textContent;
    this.release = () => bmp?.close?.(); this.g.opened(); let kind = 'bug';
    const el = this.el = document.createElement('section'); el.id = 'rep'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'Send a report'); const cv = document.createElement('canvas'), x = cv.getContext('2d'), k = bmp && x ? Math.min(1, 1280/Math.max(bmp.width,bmp.height)) : 1; cv.width = bmp ? bmp.width*k | 0 : 2; cv.height = bmp ? bmp.height*k | 0 : 2; cv.hidden = !bmp || !x; const lines = []; const paint = () => { if (!x) return; if (bmp) x.drawImage(bmp, 0, 0, cv.width, cv.height); x.strokeStyle = '#ff3b30'; x.lineWidth = Math.max(3, cv.width/300); x.lineCap = x.lineJoin = 'round'; for (const l of lines) { x.beginPath(); l.forEach((p, i) => i ? x.lineTo(...p) : x.moveTo(...p)); if (l.length === 1) x.lineTo(l[0][0]+.1, l[0][1]); x.stroke(); } }; paint();
    const at = e => { const r = cv.getBoundingClientRect(); return [(e.clientX-r.left)/r.width*cv.width, (e.clientY-r.top)/r.height*cv.height]; }; let on = false; cv.onpointerdown = e => { on = true; cv.setPointerCapture(e.pointerId); lines.push([at(e)]); paint(); }; cv.onpointermove = e => { if (on) { lines.at(-1).push(at(e)); paint(); } }; cv.onpointerup = cv.onpointercancel = () => { on = false; };
    const tx = document.createElement('textarea'); tx.placeholder = 'What is wrong, or what should be here? Draw on the picture to point at it.'; tx.maxLength = 3000; tx.setAttribute('aria-label', 'What you want to say'); try { tx.value = sessionStorage.repDraft || ''; } catch {} tx.maxLength = 4000; tx.oninput = () => { try { sessionStorage.repDraft = tx.value; } catch {} };
    const row = document.createElement('div'), kinds = [['bug','Something is wrong'],['idea','An idea'],['like','I like this']].map(([id, t]) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = t; b.onclick = () => { kind = id; for (const [q, i] of kinds) { q.classList.toggle('on', i === id); q.setAttribute('aria-pressed', i === id); } }; return [b, id]; }); row.append(...kinds.map(q => q[0])); kinds[0][0].click();
    const act = document.createElement('div'), mk = (t, c, f) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = t; if (c) b.className = c; b.onclick = f; act.append(b); }; mk('Send', 'go', () => send()); mk('Undo the last line', '', () => { lines.pop(); paint(); }); mk('Cancel', '', () => this.close());
    const send = async () => {
      if (this.sending) return;
      this.sending = true;
      const text = tx.value.trim();
      try {
        const pic = !cv.hidden ? await new Promise(resolve => {
          const timer = setTimeout(() => resolve(null), 2000);
          try { cv.toBlob(b => { clearTimeout(timer); resolve(b); }, 'image/jpeg', .8); }
          catch { clearTimeout(timer); resolve(null); }
        }) : null;
        if (!pic && !text) { this.say('Add a message before sending.'); return; }
        const id = Array.from(crypto.getRandomValues(new Uint8Array(10)), b => b.toString(36).padStart(2, '0')).join('');
        const item = { id, meta: { ...meta, id, kind, text, marked: lines.length }, pic, t: Date.now() };
        try { await box('readwrite', s => s.put(item)); }
        catch { (this.kept ||= []).push(item); }
        if (this.el === el) {
          try { if (!this.kept?.includes(item) && tx.value.trim() === text) sessionStorage.repDraft = ''; } catch {}
          this.close();
        }
        this.say('Sending…');
        this.wait = 2000;
        this.flush(id);
      } catch { this.say('Could not send. Your message is still here.'); }
      finally { this.sending = false; }
    };
    el.onkeydown = e => { e.stopPropagation(); if (e.code === 'Escape') this.close(); else if (e.code === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); send(); } }; el.addEventListener('keyup', e => e.stopPropagation()); for (const n of ['mousedown','pointerdown','wheel','touchstart']) el.addEventListener(n, e => e.stopPropagation()); el.append(cv, tx, row, act); document.body.append(el); tx.focus(); act.scrollIntoView?.({block:"nearest"}); }
  async deliver(q) {
    for (const withImage of q.pic ? [true, false] : [false]) {
      const meta = withImage || !q.pic ? q.meta : { id: q.id, kind: q.meta.kind, text: q.meta.text, build: q.meta.build, marked: 0 };
      if (!withImage && q.pic && !meta.text) break;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 12000);
      try {
        const body = new Blob([JSON.stringify(meta)+'\n', ...(withImage ? [q.pic] : [])]);
        const r = await fetch('report', { method: 'POST', body, signal: controller.signal });
        if (r.ok && (await r.text()).trim() === q.id) return withImage || !q.pic ? 'sent' : 'text';
        if (![400,413,415].includes(r.status)) return 'retry';
      } finally { clearTimeout(timer); }
    }
    return 'rejected';
  }
  async flush(id) {
    if (id) (this.notify ||= new Set()).add(id);
    if (this.going) { this.again = true; return; }
    clearTimeout(this.timer);
    this.going = true;
    let left = false;
    try {
      let all = [];
      try { all = await box('readonly', s => s.getAll()) || []; } catch { left = true; }
      all.push(...this.kept || []);
      all.sort((a,b) => Number(this.notify?.has(b.id) || 0)-Number(this.notify?.has(a.id) || 0) || a.t-b.t);
      for (const q of all) {
        const status = await this.deliver(q).catch(() => 'retry');
        const tell = this.notify?.delete(q.id);
        if (status === 'sent' || status === 'text') {
          try { await box('readwrite', s => s.delete(q.id)); } catch {}
          if (this.kept?.includes(q)) {
            this.kept = this.kept.filter(k => k !== q);
            try { if (sessionStorage.repDraft?.trim() === q.meta.text) sessionStorage.repDraft = ''; } catch {}
          }
          if (tell) this.say(status === 'sent' ? 'Sent. Thank you.' : 'Message sent without the picture.');
        } else {
          if (status === 'retry') left = true;
          if (tell) this.say(status === 'rejected' ? 'Report rejected. Try a short message without a picture.' :
            this.kept?.includes(q) ? 'Offline. Keep this tab open to retry.' : 'Saved on this device. Retrying automatically.');
        }
        if (this.again) break;
        if (q !== all[all.length-1]) await new Promise(r => setTimeout(r, 800));
      }
    } finally {
      this.going = false;
      if (this.again) { this.again = false; this.timer = setTimeout(() => this.flush(), 800); }
      else if (left) { this.wait = Math.min(60000, this.wait*2); this.timer = setTimeout(() => this.flush(), this.wait); }
    }
  }
}
