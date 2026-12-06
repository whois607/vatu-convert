// Bill splitter: trips -> people -> items (one payer, equal or custom split).
// Each item locks the exchange rates of the day it was added (stored in trip.rates).
// Uses globals from app.js: $, store, data, codes, nameOf, fmt, auDate.
'use strict';
(() => {
  let trips = store.get('trips', []);
  let activeId = store.get('activeTrip', null);
  let draft = null;      // the add/edit item form
  let personMenuFor = null;

  // ---------- helpers ----------
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const trip = () => trips.find(t => t.id === activeId) || null;
  const pname = (t, id) => (t.people.find(p => p.id === id) || { name: '?' }).name;
  const save = () => { store.set('trips', trips); store.set('activeTrip', activeId); };
  const num = s => { const n = parseFloat(String(s).replace(/[,\s]/g, '')); return isFinite(n) ? n : NaN; };
  function digits(cur) {
    try { return new Intl.NumberFormat('en-AU', { style: 'currency', currency: cur }).resolvedOptions().maximumFractionDigits; }
    catch { return 2; }
  }
  const unit = cur => 1 / 10 ** digits(cur);
  const round = (v, cur) => { const f = 10 ** digits(cur); return Math.round(v * f) / f; };
  const money = (v, cur) => fmt(v, cur) + ' ' + cur;
  const ddmm = ms => new Date(ms).toLocaleDateString('en-AU', { day: '2-digit', month: '2-digit' });

  function currencyOptions(selected) {
    const { favs, rest } = codes();
    const opt = c => `<option value="${c}"${c === selected ? ' selected' : ''}>${c}</option>`;
    return `<optgroup label="Common">${favs.map(opt).join('')}</optgroup><optgroup label="All">${rest.map(opt).join('')}</optgroup>`;
  }

  // Lock today's rates into the trip; returns the key the item points at.
  function lockRates(t) {
    const key = String(data.ratesTime);
    t.rates = t.rates || {};
    if (!t.rates[key]) t.rates[key] = { ...data.rates };
    return key;
  }
  function pruneRates(t) {
    const used = new Set(t.items.map(i => i.rk));
    for (const k of Object.keys(t.rates || {})) if (!used.has(k)) delete t.rates[k];
  }
  function conv(t, it, v, to) {
    const r = t.rates[it.rk] || data.rates;
    const toRate = r[to] || data.rates[to];
    return v / r[it.cur] * toRate;
  }
  function shares(it) {
    if (it.custom) return it.shares;
    const o = {};
    for (const id of it.ids) o[id] = it.amount / it.ids.length;
    return o;
  }
  function balances(t) {
    const to = t.settle;
    const b = {};
    for (const p of t.people) b[p.id] = { paid: 0, share: 0 };
    let spent = 0;
    for (const it of t.items) {
      const total = conv(t, it, it.amount, to);
      spent += total;
      if (b[it.paidBy]) b[it.paidBy].paid += total;
      for (const [id, a] of Object.entries(shares(it))) if (b[id]) b[id].share += conv(t, it, a, to);
    }
    return { b, spent };
  }
  function transfers(t, b) {
    const cur = t.settle, u = unit(cur);
    const net = t.people.map(p => ({ id: p.id, v: round(b[p.id].paid - b[p.id].share, cur) }));
    const cred = net.filter(x => x.v > 0).sort((a, c) => c.v - a.v);
    const debt = net.filter(x => x.v < 0).map(x => ({ id: x.id, v: -x.v })).sort((a, c) => c.v - a.v);
    const out = [];
    let i = 0, j = 0;
    while (i < debt.length && j < cred.length) {
      const amt = round(Math.min(debt[i].v, cred[j].v), cur);
      if (amt >= u) out.push({ from: debt[i].id, to: cred[j].id, amt });
      debt[i].v = round(debt[i].v - amt, cur);
      cred[j].v = round(cred[j].v - amt, cur);
      if (debt[i].v < u) i++;
      if (cred[j].v < u) j++;
    }
    return out;
  }

  // ---------- form state ----------
  function newDraft(t) {
    return { editing: null, desc: '', amount: '', cur: store.get('splitCur', 'VUV'),
      paidBy: store.get('splitPayer', null), ids: t.people.map(p => p.id), custom: false, shares: {}, err: '' };
  }
  function draftFromItem(it) {
    const sh = {};
    if (it.custom) for (const [id, a] of Object.entries(it.shares)) sh[id] = String(a);
    return { editing: it.id, desc: it.desc, amount: String(it.amount), cur: it.cur, paidBy: it.paidBy,
      ids: [...it.ids], custom: !!it.custom, shares: sh, err: '' };
  }

  // ---------- rendering ----------
  const view = $('splitView');

  function render() {
    const t = trip();
    if (!t) {
      view.innerHTML = `
        <div class="card" style="text-align:center">
          <div style="font-size:40px">🧾</div>
          <h2 style="margin:6px 0">Split bills on a trip</h2>
          <div class="note">Add the people, add what you spend in any currency, and see who owes who in AUD.</div>
          <button class="btn go big" data-a="newTrip">Start a trip</button>
          <button class="btn big" data-a="import">Import a trip someone sent you</button>
        </div>`;
      return;
    }
    if (!draft) draft = newDraft(t);
    view.innerHTML = `
      <div class="tripbar">
        <select id="tripSel" aria-label="Trip">
          ${trips.map(x => `<option value="${x.id}"${x.id === t.id ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}
          <option value="__new">＋ New trip…</option>
        </select>
        <button class="btn" data-a="tripMenu" aria-label="Trip options">⋯</button>
      </div>
      <div class="card" id="peopleCard"></div>
      <div class="card" id="formCard"></div>
      <div class="card" id="totalsCard"></div>
      <div class="card" id="itemsCard"></div>`;
    renderPeople(); renderForm(); renderTotals(); renderItems();
  }

  function renderPeople() {
    const t = trip();
    $('peopleCard').innerHTML = `
      <label>People (${t.people.length})</label>
      <div class="chips" style="margin-top:8px">
        ${t.people.map(p => `<button data-a="person" data-id="${p.id}">${esc(p.name)}</button>`).join('') ||
          '<span class="note" style="margin:0">Add everyone on the trip first.</span>'}
      </div>
      <div class="addp">
        <input class="txt" id="newPerson" placeholder="Name" maxlength="30" enterkeyhint="done" autocomplete="off">
        <button class="btn go" data-a="addPerson">Add</button>
      </div>`;
    $('newPerson').addEventListener('keydown', e => { if (e.key === 'Enter') addPerson(); });
  }

  function renderForm() {
    const t = trip(), d = draft, el = $('formCard');
    if (!t.people.length) { el.hidden = true; return; }
    el.hidden = false;
    const allOn = d.ids.length === t.people.length;
    el.innerHTML = `
      <label>${d.editing ? 'Edit item' : 'Add item'}</label>
      <input class="txt" id="fDesc" style="margin-top:8px" placeholder="What for? (e.g. Dinner)" maxlength="60" value="${esc(d.desc)}" autocomplete="off">
      <div class="amtrow">
        <input class="txt" id="fAmt" inputmode="decimal" placeholder="Total" value="${esc(d.amount)}" autocomplete="off">
        <select id="fCur">${currencyOptions(d.cur)}</select>
      </div>
      <div class="lbl">Who paid?</div>
      <div class="chips">${t.people.map(p => `<button class="pay${d.paidBy === p.id ? ' on' : ''}" data-a="payer" data-id="${p.id}">${esc(p.name)}</button>`).join('')}</div>
      <div class="lbl">Shared by <button class="btn small${allOn ? ' go' : ''}" data-a="all">All</button></div>
      <div class="chips">${t.people.map(p => `<button class="${d.ids.includes(p.id) ? 'on' : ''}" data-a="sharer" data-id="${p.id}">${esc(p.name)}</button>`).join('')}</div>
      <label class="tog"><input type="checkbox" id="fCustom"${d.custom ? ' checked' : ''}> Custom amounts (not an even split)</label>
      <div id="fShares"></div>
      <div class="err" id="fErr">${esc(d.err)}</div>
      <div class="formbtns">
        ${d.editing ? '<button class="btn" data-a="cancelEdit">Cancel</button><button class="btn danger" data-a="deleteItem">Delete</button>' : ''}
        <button class="btn go" data-a="saveItem">${d.editing ? 'Save' : 'Add item'}</button>
      </div>`;
    $('fDesc').addEventListener('input', e => { d.desc = e.target.value; });
    $('fAmt').addEventListener('input', e => { d.amount = e.target.value; updateLeft(); });
    $('fCur').addEventListener('change', e => { d.cur = e.target.value; renderShares(); });
    $('fCustom').addEventListener('change', e => { d.custom = e.target.checked; renderShares(); });
    renderShares();
  }

  function renderShares() {
    const t = trip(), d = draft, el = $('fShares');
    if (!el) return;
    if (!d.custom) { el.innerHTML = ''; return; }
    el.innerHTML = d.ids.map(id => `
      <div class="share"><span>${esc(pname(t, id))}</span>
        <input class="txt" data-share="${id}" inputmode="decimal" placeholder="0" value="${esc(d.shares[id] || '')}" autocomplete="off"></div>`).join('') +
      '<div class="note" id="fLeft"></div>';
    el.querySelectorAll('[data-share]').forEach(inp => inp.addEventListener('input', e => {
      d.shares[e.target.dataset.share] = e.target.value; updateLeft();
    }));
    updateLeft();
  }

  function updateLeft() {
    const d = draft, el = $('fLeft');
    if (!el || !d.custom) return;
    const total = num(d.amount);
    const sum = d.ids.reduce((s, id) => s + (num(d.shares[id]) || 0), 0);
    if (isNaN(total)) { el.textContent = 'Enter the total first.'; return; }
    const left = round(total - sum, d.cur);
    el.textContent = Math.abs(left) < unit(d.cur) / 2 ? '✓ Adds up to the total'
      : left > 0 ? `${money(left, d.cur)} still to assign` : `${money(-left, d.cur)} too much`;
    el.style.color = Math.abs(left) < unit(d.cur) / 2 ? 'var(--accent)' : 'var(--warn)';
  }

  function renderTotals() {
    const t = trip(), el = $('totalsCard');
    if (!t.items.length) { el.hidden = true; return; }
    el.hidden = false;
    const { b, spent } = balances(t);
    const tr = transfers(t, b);
    const cur = t.settle;
    el.innerHTML = `
      <div class="row" style="justify-content:space-between">
        <label>Who owes who</label>
        <select id="settleCur" aria-label="Totals currency">${currencyOptions(cur)}</select>
      </div>
      ${tr.length ? tr.map(x => `<div class="owe"><span>${esc(pname(t, x.from))} → ${esc(pname(t, x.to))}</span><b>${money(x.amt, cur)}</b></div>`).join('')
        : '<div class="owe"><span>Everyone is square 👍</span></div>'}
      <table class="bal">
        <tr><th>Person</th><th>Paid</th><th>Their share</th><th>Balance</th></tr>
        ${t.people.map(p => {
          const bal = round(b[p.id].paid - b[p.id].share, cur);
          return `<tr><td>${esc(p.name)}</td><td>${fmt(b[p.id].paid, cur)}</td><td>${fmt(b[p.id].share, cur)}</td>
            <td class="${bal > 0 ? 'pos' : bal < 0 ? 'neg' : ''}">${bal > 0 ? '+' : ''}${fmt(bal, cur)}</td></tr>`;
        }).join('')}
      </table>
      <div class="note">Trip total: <b>${money(spent, cur)}</b> · each item uses the rate from the day it was added.</div>
      <button class="btn big" data-a="shareSummary">📤 Share who owes who</button>`;
    $('settleCur').addEventListener('change', e => { t.settle = e.target.value; save(); renderTotals(); renderItems(); });
  }

  function renderItems() {
    const t = trip(), el = $('itemsCard');
    if (!t.items.length) { el.innerHTML = '<label>Items</label><div class="note">Nothing added yet.</div>'; return; }
    const items = [...t.items].sort((a, c) => c.date - a.date);
    el.innerHTML = `<label>Items (${items.length}) · tap to edit</label>` + items.map(it => {
      const who = it.custom ? 'custom split' : it.ids.length === t.people.length ? 'split all' : 'split ' + it.ids.map(id => pname(t, id)).join(', ');
      const approx = it.cur === t.settle ? '' : ` · ≈ ${money(conv(t, it, it.amount, t.settle), t.settle)}`;
      return `<div class="item" data-a="editItem" data-id="${it.id}">
        <div class="top"><b>${esc(it.desc || 'Item')}</b><span>${money(it.amount, it.cur)}</span></div>
        <div class="sub">${ddmm(it.date)} · ${esc(pname(t, it.paidBy))} paid · ${esc(who)}${approx}</div></div>`;
    }).join('');
  }

  // ---------- actions ----------
  async function newTrip() {
    const name = await askText('Name this trip', 'Vanuatu ' + new Date().getFullYear(), 40);
    if (!name) { render(); return; }
    const t = { id: uid(), name, people: [], items: [], rates: {}, settle: 'AUD', created: Date.now() };
    trips.push(t); activeId = t.id; draft = null; save(); render();
    setTimeout(() => $('newPerson') && $('newPerson').focus(), 50);
  }

  function addPerson() {
    const t = trip(), inp = $('newPerson');
    const name = inp.value.trim().slice(0, 30);
    if (!name) return;
    if (t.people.some(p => p.name.toLowerCase() === name.toLowerCase())) { alert(name + ' is already on this trip.'); return; }
    const p = { id: uid(), name };
    t.people.push(p);
    if (draft && !draft.editing) draft.ids.push(p.id);
    save(); renderPeople(); renderForm(); renderTotals();
    $('newPerson').focus();
  }

  function saveItem() {
    const t = trip(), d = draft;
    const amount = num(d.amount);
    const fail = msg => { d.err = msg; $('fErr').textContent = msg; };
    if (!(amount > 0)) return fail('Enter the total price.');
    if (!d.paidBy) return fail('Tap who paid.');
    if (!d.ids.length) return fail('Tap who shared it (or All).');
    if (!data || !data.rates[d.cur]) return fail('No rate for ' + d.cur + ' yet.');
    let sh;
    if (d.custom) {
      sh = {};
      for (const id of d.ids) {
        const v = num(d.shares[id] || 0);
        if (isNaN(v) || v < 0) return fail('Check the amount for ' + pname(t, id) + '.');
        sh[id] = v;
      }
      const sum = Object.values(sh).reduce((a, c) => a + c, 0);
      if (Math.abs(sum - amount) >= unit(d.cur) / 2) return fail(`Custom amounts add up to ${money(sum, d.cur)}, not ${money(amount, d.cur)}.`);
    }
    const old = d.editing && t.items.find(i => i.id === d.editing);
    const item = {
      id: old ? old.id : uid(),
      desc: d.desc.trim().slice(0, 60),
      amount, cur: d.cur, paidBy: d.paidBy, ids: [...d.ids],
      custom: d.custom, shares: d.custom ? sh : undefined,
      date: old ? old.date : Date.now(),
      rk: old && old.cur === d.cur && t.rates[old.rk] ? old.rk : lockRates(t),
    };
    if (old) t.items[t.items.indexOf(old)] = item; else t.items.push(item);
    pruneRates(t);
    store.set('splitCur', d.cur); store.set('splitPayer', d.paidBy);
    draft = newDraft(t);
    save(); renderForm(); renderTotals(); renderItems();
  }

  function deleteItem() {
    const t = trip(), it = t.items.find(i => i.id === draft.editing);
    if (!it || !confirm(`Delete "${it.desc || 'Item'}" (${money(it.amount, it.cur)})?`)) return;
    t.items = t.items.filter(i => i !== it);
    pruneRates(t); draft = newDraft(t); save(); renderForm(); renderTotals(); renderItems();
  }

  function summaryText(t) {
    const { b, spent } = balances(t);
    const tr = transfers(t, b);
    const lines = [`${t.name} - who owes who (${t.settle})`, ''];
    lines.push(...(tr.length ? tr.map(x => `${pname(t, x.from)} pays ${pname(t, x.to)} ${money(x.amt, t.settle)}`) : ['Everyone is square.']));
    lines.push('', `Trip total: ${money(spent, t.settle)}`);
    for (const p of t.people) lines.push(`${p.name}: paid ${money(b[p.id].paid, t.settle)}, share ${money(b[p.id].share, t.settle)}`);
    return lines.join('\n');
  }

  async function shareSummary() {
    const text = summaryText(trip());
    try { if (navigator.share) { await navigator.share({ title: trip().name, text }); return; } } catch (e) { if (e.name === 'AbortError') return; }
    try { await navigator.clipboard.writeText(text); alert('Copied - paste it into a message.'); }
    catch { askText('Copy this and paste it into a message', text.replace(/\n/g, ' · '), 2000); }
  }

  async function exportTrip() {
    const t = trip();
    const json = JSON.stringify({ app: 'vatu-convert', kind: 'trip', version: 1, trip: t });
    const name = 'trip-' + t.name.replace(/[^\w-]+/g, '-').slice(0, 30) + '.json';
    const file = new File([json], name, { type: 'application/json' });
    try {
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: t.name, text: 'Trip for Vatu Convert - open the app, Split bills, ⋯, Import a trip.' });
        return;
      }
    } catch (e) { if (e.name === 'AbortError') return; }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file); a.download = name;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    alert('Saved ' + name + ' to Downloads. Send it to the others; they open Vatu, Split bills, ⋯, Import a trip.');
  }

  // Imported files come from other people: check every field before using it.
  function cleanTrip(o) {
    const t = o && o.kind === 'trip' ? o.trip : null;
    if (!t || typeof t.name !== 'string' || !Array.isArray(t.people) || !Array.isArray(t.items)) throw 0;
    const isId = v => typeof v === 'string' && /^[\w-]{1,40}$/.test(v);
    const isCur = v => typeof v === 'string' && /^[A-Z]{3}$/.test(v);
    const people = t.people.map(p => { if (!isId(p.id) || typeof p.name !== 'string') throw 0; return { id: p.id, name: p.name.slice(0, 30) }; });
    const pids = new Set(people.map(p => p.id));
    const rates = {};
    for (const [k, r] of Object.entries(t.rates || {})) {
      if (!/^\d{1,15}$/.test(k) || typeof r !== 'object') throw 0;
      rates[k] = {};
      for (const [c, v] of Object.entries(r)) if (isCur(c) && typeof v === 'number' && v > 0 && isFinite(v)) rates[k][c] = v;
    }
    const items = t.items.map(it => {
      if (!isId(it.id) || !(typeof it.amount === 'number' && it.amount > 0 && isFinite(it.amount)) || !isCur(it.cur)
        || !pids.has(it.paidBy) || !Array.isArray(it.ids) || !it.ids.length || !it.ids.every(id => pids.has(id))
        || !rates[it.rk] || !rates[it.rk][it.cur]) throw 0;
      const out = { id: it.id, desc: String(it.desc || '').slice(0, 60), amount: it.amount, cur: it.cur, paidBy: it.paidBy,
        ids: [...new Set(it.ids)], custom: !!it.custom, date: Number(it.date) || Date.now(), rk: it.rk };
      if (out.custom) {
        out.shares = {};
        for (const id of out.ids) { const v = it.shares && it.shares[id]; if (typeof v !== 'number' || v < 0 || !isFinite(v)) throw 0; out.shares[id] = v; }
      }
      return out;
    });
    return { id: isId(t.id) ? t.id : uid(), name: t.name.slice(0, 40) || 'Trip', people, items, rates,
      settle: isCur(t.settle) ? t.settle : 'AUD', created: Number(t.created) || Date.now() };
  }

  $('importFile').addEventListener('change', async e => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    let t;
    try { t = cleanTrip(JSON.parse(await f.text())); }
    catch { alert("That file isn't a Vatu Convert trip."); return; }
    const existing = trips.find(x => x.id === t.id);
    if (existing) {
      if (confirm(`You already have "${existing.name}". Replace your copy with the one from the file?\n\nOK = replace, Cancel = keep both`)) {
        trips[trips.indexOf(existing)] = t;
      } else { t.id = uid(); t.name += ' (imported)'; trips.push(t); }
    } else trips.push(t);
    activeId = t.id; draft = null; save(); render();
    alert(`Imported "${t.name}": ${t.people.length} people, ${t.items.length} items.`);
  });

  // ---------- bottom-sheet menu ----------
  const menu = $('menu');
  function showMenu(title, opts) {
    $('menuBox').innerHTML = `<h2>${esc(title)}</h2>` +
      opts.map((o, i) => `<button class="btn${o.danger ? ' danger' : ''}" data-m="${i}">${o.label}</button>`).join('') +
      '<button class="btn" data-m="close" style="text-align:center">Close</button>';
    menu._opts = opts;
    menu.classList.add('open');
  }
  menu.addEventListener('click', e => {
    if (menu._ask) {
      const a = e.target.closest('[data-ask]');
      if (a) menu._ask(a.dataset.ask === '1'); else if (e.target === menu) menu._ask(false);
      return;
    }
    const b = e.target.closest('[data-m]');
    if (e.target === menu || (b && b.dataset.m === 'close')) { menu.classList.remove('open'); return; }
    if (b) { menu.classList.remove('open'); menu._opts[+b.dataset.m].fn(); }
  });

  // In-app text box (some browsers block prompt()).
  function askText(title, value, maxLen) {
    return new Promise(resolve => {
      $('menuBox').innerHTML = `<h2>${esc(title)}</h2>
        <input class="txt" id="askInput" maxlength="${maxLen}" value="${esc(value || '')}" autocomplete="off" enterkeyhint="done">
        <div class="formbtns"><button class="btn" data-ask="0">Cancel</button><button class="btn go" data-ask="1">OK</button></div>`;
      menu._ask = ok => {
        const v = ok ? $('askInput').value.trim().slice(0, maxLen) : '';
        menu._ask = null; menu.classList.remove('open'); resolve(v);
      };
      menu.classList.add('open');
      const inp = $('askInput');
      inp.addEventListener('keydown', e => { if (e.key === 'Enter') menu._ask(true); });
      setTimeout(() => { inp.focus(); inp.select(); }, 50);
    });
  }

  function tripMenu() {
    const t = trip();
    showMenu(t.name, [
      { label: '📤 Send whole trip to someone', fn: exportTrip },
      { label: '📥 Import a trip', fn: () => $('importFile').click() },
      { label: '✏️ Rename trip', fn: async () => {
        const n = await askText('Rename trip', t.name, 40);
        if (n) { t.name = n; save(); render(); }
      } },
      { label: '🗑️ Delete trip', danger: true, fn: () => {
        if (!confirm(`Delete "${t.name}" and all its items from this phone? This can't be undone.`)) return;
        trips = trips.filter(x => x !== t); activeId = trips.length ? trips[0].id : null; draft = null; save(); render();
      } },
    ]);
  }

  function personMenu(id) {
    const t = trip(), p = t.people.find(x => x.id === id);
    const used = t.items.some(it => it.paidBy === id || it.ids.includes(id));
    showMenu(p.name, [
      { label: '✏️ Rename', fn: async () => {
        const n = await askText('Rename ' + p.name, p.name, 30);
        if (n) { p.name = n; save(); render(); }
      } },
      { label: used ? '🗑️ Remove (used in items - edit those first)' : '🗑️ Remove from trip', danger: true, fn: () => {
        if (used) { alert(p.name + ' is in some items. Edit or delete those items first.'); return; }
        t.people = t.people.filter(x => x !== p);
        if (draft) { draft.ids = draft.ids.filter(x => x !== id); if (draft.paidBy === id) draft.paidBy = null; }
        save(); render();
      } },
    ]);
  }

  // ---------- events ----------
  view.addEventListener('click', e => {
    const el = e.target.closest('[data-a]');
    if (!el) return;
    const a = el.dataset.a, id = el.dataset.id, t = trip(), d = draft;
    if (a === 'newTrip') newTrip();
    else if (a === 'import') $('importFile').click();
    else if (a === 'tripMenu') tripMenu();
    else if (a === 'addPerson') addPerson();
    else if (a === 'person') personMenu(id);
    else if (a === 'payer') { d.paidBy = id; d.err = ''; renderForm(); }
    else if (a === 'sharer') {
      d.ids = d.ids.includes(id) ? d.ids.filter(x => x !== id) : t.people.map(p => p.id).filter(x => x === id || d.ids.includes(x));
      renderForm();
    }
    else if (a === 'all') { d.ids = d.ids.length === t.people.length ? [] : t.people.map(p => p.id); renderForm(); }
    else if (a === 'saveItem') saveItem();
    else if (a === 'cancelEdit') { draft = newDraft(t); renderForm(); }
    else if (a === 'deleteItem') deleteItem();
    else if (a === 'editItem') {
      draft = draftFromItem(t.items.find(i => i.id === id));
      renderForm();
      $('formCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    else if (a === 'shareSummary') shareSummary();
  });
  view.addEventListener('change', e => {
    if (e.target.id !== 'tripSel') return;
    if (e.target.value === '__new') newTrip();
    else { activeId = e.target.value; draft = null; save(); render(); }
  });

  // ---------- tabs ----------
  function showTab(tab) {
    const split = tab === 'split';
    $('splitView').hidden = !split;
    $('convertView').hidden = split;
    $('tabSplit').classList.toggle('on', split);
    $('tabConvert').classList.toggle('on', !split);
    store.set('tab', tab);
    if (split) render();
  }
  $('tabConvert').addEventListener('click', () => showTab('convert'));
  $('tabSplit').addEventListener('click', () => showTab('split'));
  showTab(store.get('tab', 'convert'));

  // app.js calls this when the first rates arrive (currency lists were empty before).
  window.__splitRender = () => { if (!$('splitView').hidden && !view.contains(document.activeElement)) render(); };

  // Exposed for testing.
  window.__split = { balances, transfers, cleanTrip, summaryText, get trips() { return trips; } };
})();
