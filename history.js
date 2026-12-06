// Rate history chart for the Convert pair, plus "is any day better" stats.
// Daily files from the fawazahmed0 currency-api (one small file per day, never changes),
// downloaded only when the card is opened and kept on the phone.
// Uses globals from app.js: $, store, data, sel, fmt, parseAmount.
'use strict';
(() => {
  const RANGES = { '1M': 30, '3M': 91, '6M': 182, '1Y': 365 };
  const KEEP_DAYS = 400;
  const urls = d => [
    `https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@${d}/v1/currencies/usd.min.json`,
    `https://${d}.currency-api.pages.dev/v1/currencies/usd.min.json`,
  ];
  const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const WEEKDAYS_LONG = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

  let hist = store.get('hist', {});      // { 'YYYY-MM-DD': { AUD: 1.51, VUV: 122, ... } } per 1 USD
  let miss = store.get('histMiss', {});  // { 'YYYY-MM-DD': checkedAt } days the source doesn't have
  let open = store.get('histOpen', false);
  let range = store.get('histRange', '3M');
  let loading = false, status = '', pts = [];
  const card = $('histCard');

  const sig = v => v.toLocaleString('en-AU', { maximumSignificantDigits: 4 });
  const isoDay = d => d.toISOString().slice(0, 10);
  const parseDay = s => new Date(s + 'T00:00:00Z');
  const longDate = s => parseDay(s).toLocaleDateString('en-AU', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' });
  const shortDate = s => parseDay(s).toLocaleDateString('en-AU', { day: '2-digit', month: '2-digit', timeZone: 'UTC' });
  const weekdayIdx = s => (parseDay(s).getUTCDay() + 6) % 7;   // Mon = 0

  function dayList(n) {
    const today = new Date(); today.setUTCHours(0, 0, 0, 0);
    const out = [];
    for (let i = n; i >= 0; i--) { const d = new Date(today); d.setUTCDate(today.getUTCDate() - i); out.push(isoDay(d)); }
    return out;
  }

  function wanted(d) {
    if (hist[d]) return false;
    if (!miss[d]) return true;
    const ageDays = (Date.now() - parseDay(d)) / 864e5;
    return ageDays < 4 && Date.now() - miss[d] > 6 * 3600e3;   // recent gaps may still be published
  }

  async function fetchDay(d) {
    let notFound = 0;
    for (const u of urls(d)) {
      try {
        const res = await fetch(u);
        if (res.status === 404) { notFound++; break; }
        if (!res.ok) continue;
        const j = await res.json();
        const known = data ? data.rates : null;
        const day = {};
        for (const [k, v] of Object.entries(j.usd || {})) {
          const c = k.toUpperCase();
          if (/^[A-Z]{3}$/.test(c) && typeof v === 'number' && v > 0 && (!known || known[c])) day[c] = v;
        }
        if (!day.VUV || !day.AUD) throw new Error('bad file');
        hist[d] = day;
        return;
      } catch { /* try the mirror */ }
    }
    // The main source said "no file for this day" (the mirror can't be read cross-site on a 404).
    if (notFound) { miss[d] = Date.now(); return; }
    throw new Error('offline');
  }

  function saveCache() {
    const cutoff = isoDay(new Date(Date.now() - KEEP_DAYS * 864e5));
    for (const d of Object.keys(hist)) if (d < cutoff) delete hist[d];
    for (const d of Object.keys(miss)) if (d < cutoff) delete miss[d];
    store.set('hist', hist); store.set('histMiss', miss);
  }

  async function load() {
    if (loading) return;
    const need = dayList(RANGES[range]).filter(wanted);
    if (!need.length) { status = ''; return; }
    loading = true;
    let done = 0, failed = 0;
    const queue = need.slice().reverse();   // newest first, so the chart fills from today back
    const worker = async () => {
      while (queue.length) {
        const d = queue.shift();
        try { await fetchDay(d); } catch { failed++; }
        done++;
        status = `Downloading ${done}/${need.length} days…`;
        if (done % 15 === 0) draw();
      }
    };
    status = `Downloading ${need.length} days…`; draw();
    await Promise.all(Array.from({ length: 6 }, worker));
    saveCache();
    loading = false;
    status = failed ? `${failed} day${failed > 1 ? 's' : ''} couldn't download (no internet?) - showing the saved days. Open again later to fill in.` : '';
    draw();
  }

  function series() {
    return dayList(RANGES[range])
      .filter(d => hist[d] && hist[d][sel.from] && hist[d][sel.to])
      .map(d => ({ d, v: hist[d][sel.to] / hist[d][sel.from] }));
  }

  // Each day's rate vs the average of its own Mon-Sun week (removes the overall trend),
  // averaged per weekday. Only weeks with at least 5 days count.
  function weekdayEffect(p) {
    const weeks = {};
    for (const x of p) {
      const dt = parseDay(x.d); dt.setUTCDate(dt.getUTCDate() - weekdayIdx(x.d));
      (weeks[isoDay(dt)] = weeks[isoDay(dt)] || []).push(x);
    }
    const sum = Array(7).fill(0), n = Array(7).fill(0);
    let full = 0;
    for (const w of Object.values(weeks)) {
      if (w.length < 5) continue;
      full++;
      const mean = w.reduce((s, x) => s + x.v, 0) / w.length;
      for (const x of w) { const i = weekdayIdx(x.d); sum[i] += (x.v / mean - 1) * 100; n[i]++; }
    }
    return { full, avg: sum.map((s, i) => n[i] ? s / n[i] : null) };
  }

  function chartSvg(p) {
    const W = 340, H = 160, L = 4, R = 4, T = 14, B = 20;
    const vs = p.map(x => x.v);
    let lo = Math.min(...vs), hi = Math.max(...vs);
    const padY = (hi - lo) * 0.08 || hi * 0.001;
    const y0 = lo - padY, y1 = hi + padY;
    const X = i => L + (p.length === 1 ? (W - L - R) / 2 : i * (W - L - R) / (p.length - 1));
    const Y = v => T + (1 - (v - y0) / (y1 - y0)) * (H - T - B);
    const line = p.map((x, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)},${Y(x.v).toFixed(1)}`).join('');
    const area = `${line}L${X(p.length - 1).toFixed(1)},${H - B}L${X(0).toFixed(1)},${H - B}Z`;
    const avg = vs.reduce((s, v) => s + v, 0) / vs.length;
    const iHi = vs.indexOf(hi), iLo = vs.indexOf(lo);
    return `
      <svg id="histSvg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Rate history chart">
        <defs><linearGradient id="hg" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stop-color="var(--accent)" stop-opacity=".35"/><stop offset="1" stop-color="var(--accent)" stop-opacity="0"/></linearGradient></defs>
        <path d="${area}" fill="url(#hg)"/>
        <line x1="${L}" x2="${W - R}" y1="${Y(avg)}" y2="${Y(avg)}" stroke="var(--dim)" stroke-dasharray="3 4" stroke-width="1"/>
        <path d="${line}" fill="none" stroke="var(--accent)" stroke-width="2" vector-effect="non-scaling-stroke" stroke-linejoin="round"/>
        <circle cx="${X(iHi)}" cy="${Y(hi)}" r="4" fill="var(--accent)" stroke="var(--panel)" stroke-width="2"/>
        <circle cx="${X(iLo)}" cy="${Y(lo)}" r="4" fill="var(--bad)" stroke="var(--panel)" stroke-width="2"/>
        <line id="histCursor" x1="0" x2="0" y1="${T}" y2="${H - B}" stroke="var(--text)" stroke-width="1" opacity="0"/>
        <circle id="histDot" r="4" fill="var(--text)" opacity="0"/>
        <text x="${L}" y="${H - 5}" class="ax">${shortDate(p[0].d)}</text>
        <text x="${W - R}" y="${H - 5}" class="ax" text-anchor="end">${shortDate(p[p.length - 1].d)}</text>
        <text x="${W - R}" y="${T - 3}" class="ax" text-anchor="end">high ${sig(hi)}</text>
        <text x="${L}" y="${T - 3}" class="ax">avg ${sig(avg)} - - -</text>
      </svg>`;
  }

  function draw() {
    if (!card) return;
    const head = `<button class="histHead" data-h="toggle"><span>📈 Rate history &amp; best day</span><span>${open ? '▾' : '▸'}</span></button>`;
    if (!open) { card.innerHTML = head; return; }
    pts = series();
    const chips = Object.keys(RANGES).map(r => `<button class="${r === range ? 'on' : ''}" data-h="range" data-r="${r}">${r}</button>`).join('');
    let body;
    if (pts.length < 2) {
      body = `<div class="note">${loading ? '' : 'No history saved for this range yet. It needs internet the first time.'}</div>`;
    } else {
      const vs = pts.map(x => x.v);
      const avg = vs.reduce((s, v) => s + v, 0) / vs.length;
      const hi = Math.max(...vs), lo = Math.min(...vs);
      const best = pts[vs.indexOf(hi)], worst = pts[vs.indexOf(lo)];
      const live = data && !data.seed && data.rates[sel.from] && data.rates[sel.to] ? data.rates[sel.to] / data.rates[sel.from] : pts[pts.length - 1].v;
      const pct = (live / avg - 1) * 100;
      const amt = parseAmount(sel.amount) > 0 ? parseAmount(sel.amount) : 1000;
      const gap = amt * (hi - lo);
      const cmp = Math.abs(pct) < 0.1 ? 'about the same as' : `<b class="${pct > 0 ? 'pos' : 'neg'}">${Math.abs(pct).toFixed(1)}% ${pct > 0 ? 'better' : 'worse'}</b> than`;
      const wk = weekdayEffect(pts);
      let wkHtml = '';
      if (wk.full >= 3) {
        const vals = wk.avg.filter(v => v !== null);
        const maxAbs = Math.max(...vals.map(Math.abs), 0.0001);
        const bestI = wk.avg.indexOf(Math.max(...vals));
        const spread = Math.max(...vals) - Math.min(...vals);
        const order = wk.avg.map((v, i) => [v, i]).filter(x => x[0] !== null).sort((a, c) => a[0] - c[0]).map(x => x[1]);
        const weekendLow = order.length === 7 && [5, 6].includes(order[0]) && [5, 6].includes(order[1]);
        wkHtml = `
          <div class="lbl" style="margin-top:16px">Best day of the week? <span>${wk.full} weeks</span></div>
          <div class="wk">${wk.avg.map((v, i) => v === null ? '' : `
            <div class="wkrow${i === bestI && spread >= 0.1 ? ' best' : ''}"><span>${WEEKDAYS[i]}</span>
              <div class="wkbar"><i style="${v >= 0 ? 'left:50%' : `right:50%`};width:${(Math.abs(v) / maxAbs * 50).toFixed(1)}%" class="${v >= 0 ? 'p' : 'n'}"></i></div>
              <span class="${v >= 0 ? 'pos' : 'neg'}">${v >= 0 ? '+' : ''}${v.toFixed(2)}%</span></div>`).join('')}
          </div>
          <div class="note">${spread < 0.1
            ? 'No day of the week is reliably better here - the differences are tiny.'
            : `On average <b>${WEEKDAYS_LONG[bestI]}</b> was best, but only by ${spread.toFixed(2)}% between best and worst day - about ${money(amt * live * spread / 100, sel.to)} on ${money(amt, sel.from)}.`}
            ${weekendLow ? 'Saturday and Sunday came out lowest. Currency markets are closed at weekends, and many transfer services also add a bigger margin then.' : 'Currency markets are closed at weekends, so weekend figures are less reliable.'}</div>`;
      }
      body = `
        ${chartSvg(pts)}
        <div class="histTip" id="histTip"></div>
        <div class="hstats">
          <div>Today's rate (${sig(live)}) is ${cmp} the ${range} average (${sig(avg)}).</div>
          <div><span class="pos">▲ Best</span> ${longDate(best.d)}: ${sig(hi)} &nbsp; <span class="neg">▼ Worst</span> ${longDate(worst.d)}: ${sig(lo)}</div>
          <div>Best vs worst day on ${money(amt, sel.from)}: <b>${money(gap, sel.to)}</b> (${((hi / lo - 1) * 100).toFixed(1)}%).</div>
        </div>
        ${wkHtml}
        <div class="note">Higher line = more ${sel.to} for your ${sel.from}. Past rates don't predict future ones, and your bank's or transfer service's fees and margin (often 1-5%) usually matter more than the day you send.</div>`;
    }
    card.innerHTML = `${head}
      <div class="chips hchips">${chips}<span class="pair">${sel.from} → ${sel.to}</span></div>
      ${body}
      <div class="note" id="histStatus">${status}</div>`;
    showTip(pts.length - 1, false);
  }

  const money = (v, cur) => fmt(v, cur) + ' ' + cur;

  function showTip(i, cursor) {
    const tip = $('histTip'), svg = $('histSvg');
    if (!tip || !svg || !pts[i]) return;
    tip.textContent = `${longDate(pts[i].d)}: 1 ${sel.from} = ${sig(pts[i].v)} ${sel.to}`;
    const cur = $('histCursor'), dot = $('histDot');
    if (!cursor) { cur.setAttribute('opacity', 0); dot.setAttribute('opacity', 0); return; }
    const W = 340, H = 160, L = 4, R = 4, T = 14, B = 20;
    const vs = pts.map(x => x.v), lo = Math.min(...vs), hi = Math.max(...vs);
    const padY = (hi - lo) * 0.08 || hi * 0.001;
    const x = L + i * (W - L - R) / (pts.length - 1);
    const y = T + (1 - (pts[i].v - (lo - padY)) / ((hi + padY) - (lo - padY))) * (H - T - B);
    cur.setAttribute('x1', x); cur.setAttribute('x2', x); cur.setAttribute('opacity', .5);
    dot.setAttribute('cx', x); dot.setAttribute('cy', y); dot.setAttribute('opacity', 1);
  }

  function scrub(e) {
    const svg = $('histSvg');
    if (!svg || pts.length < 2) return;
    const r = svg.getBoundingClientRect();
    const f = Math.min(1, Math.max(0, (e.clientX - r.left - r.width * 4 / 340) / (r.width * (332 / 340))));
    showTip(Math.round(f * (pts.length - 1)), true);
  }

  card.addEventListener('click', e => {
    const b = e.target.closest('[data-h]');
    if (!b) return;
    if (b.dataset.h === 'toggle') { open = !open; store.set('histOpen', open); draw(); if (open) load(); }
    if (b.dataset.h === 'range') { range = b.dataset.r; store.set('histRange', range); draw(); load(); }
  });
  card.addEventListener('pointermove', e => { if (e.target.closest('#histSvg')) scrub(e); });
  card.addEventListener('pointerdown', e => { if (e.target.closest('#histSvg')) scrub(e); });
  card.addEventListener('pointerleave', () => showTip(pts.length - 1, false));

  // app.js calls this whenever the pair or amount changes.
  let pending = false;
  window.__histRender = () => {
    if (!open || pending) return;
    pending = true;
    requestAnimationFrame(() => { pending = false; draw(); load(); });
  };
  window.addEventListener('online', () => { if (open) load(); });

  draw();
  if (open) load();
  window.__hist = { weekdayEffect, series: () => series(), get hist() { return hist; } };
})();
