'use strict';
// Graf dne se zónami a hladinami pro Strategy tester: svíčky, zóny podle druhu, M2, vstup, SL a cíl.
// Čistá funkce → SVG. Hladiny dostává z LabRetestDetect.levelsAt (ty samé, se kterými počítá test).

(function (root, factory) {
  const isNode = typeof module !== 'undefined' && module.exports;
  const api = factory();
  if (isNode) module.exports = api;
  if (root) root.LabZoneChart = api;
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const BERLIN = new Intl.DateTimeFormat('cs-CZ', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' });
  const hhmm = ms => BERLIN.format(new Date(ms));
  const price = v => v.toFixed(2).replace('.', ',');
  // Třída barvy druhu hladiny.
  const cls = kind => (/^VWAP/.test(kind) ? 'vwap' : kind === 'lta:LUDVIK' ? 'ludvik' : kind === 'lta:NS / LTL' ? 'ltl' : kind === 'lta:Gamma' ? 'gamma' : kind.startsWith('lta:') ? 'other' : kind.replace(/^p/, '').replace(/30$/, '').toLowerCase());
  const SHORT = { VPOC30: 'VPOC 30M', pVPOC30: 'VPOC 30M', pVPOC: 'VPOC dne', VA30: 'VA 30M', pVA: 'VA dne', HVN: 'HVN', pHVN: 'HVN', LVN: 'LVN', pLVN: 'LVN' };
  const nameOf = z => (/^VWAP/.test(z.type) ? z.name : z.type === 'LTA' ? (z.group === 'NS / LTL' ? 'LTL ' : '') + (z.name || z.group) : SHORT[z.type]) + (z.age ? (z.age === 1 ? ' včera' : ` −${z.age} d`) : '');

  // o = { bars: [[konec ms, O, H, L, C]], tick, levels, show: [druhy], main: [druhy], zoom, trade?: { side, m2Low, m2High, t, entryT, entry, sl, target } }
  function svg(o) {
    const list = o.bars, tr = o.trade, tick = o.tick;
    if (!list.length) return '<p class="muted">Pro vybraný čas nejsou svíčky.</p>';
    let lo = Infinity, hi = -Infinity;
    const grow = v => { if (v !== null && v !== undefined) { lo = Math.min(lo, v); hi = Math.max(hi, v); } };
    for (const b of list) { grow(b[2]); grow(b[3]); }
    if (tr) for (const v of [tr.sl, tr.target, tr.entry, tr.m2Low, tr.m2High]) grow(v);
    const pad = Math.max((hi - lo) * 0.06, tick * 8);
    lo -= pad; hi += pad;
    const H = 460, L = 8, R = 168, T = 10, B = 24, W = Math.round(Math.max(1000, list.length * 1.3) * (o.zoom || 1)), cw = (W - L - R) / list.length, right = W - R;
    const y = v => T + (1 - (v - lo) / (hi - lo)) * (H - T - B), x = i => L + i * cw + cw / 2, f = v => v.toFixed(1), clip = v => Math.max(T, Math.min(H - B, v));
    const idx = t => list.findIndex(b => b[0] >= t);
    const seen = o.levels.filter(z => o.show.includes(z.kind)), inside = seen.filter(z => z.hi >= lo && z.lo <= hi).sort((a, b) => (b.hi - b.lo) - (a.hi - a.lo));
    const zones = inside.map(z => {
      const s = z.end ? idx(z.end) : 0, x0 = s < 0 ? right : s > 0 ? x(s) : L, a = clip(y(z.hi + tick / 2)), b = clip(y(z.lo - tick / 2));
      return `<rect x="${f(x0)}" y="${f(a)}" width="${f(Math.max(0, right - x0))}" height="${f(Math.max(1.5, b - a))}" class="zc-zone zc-${cls(z.kind)}${(o.main || []).includes(z.kind) ? ' main' : ''}"><title>${esc(nameOf(z))} ${price(z.lo)}${z.hi > z.lo ? ' – ' + price(z.hi) : ''}</title></rect>`;
    }).join('');
    // Popisky vpravo; co se nevejde blízko své ceny, zůstane v tabulce a po najetí myší.
    let last = -Infinity;
    const labels = [...inside].map(z => ({ z, y: (clip(y(z.hi)) + clip(y(z.lo))) / 2 + 3 })).sort((a, b) => a.y - b.y).map(({ z, y: at }) => {
      const yy = Math.max(at, last + 11);
      if (yy - at > 24 || yy > H - 4) return '';
      last = yy;
      return `<text x="${right + 6}" y="${f(yy)}" class="zc-label zc-${cls(z.kind)}">${esc(nameOf(z))} ${price(z.lo)}${z.hi > z.lo ? '–' + price(z.hi) : ''}</text>`;
    }).join('');
    const candles = list.map((b, i) => {
      const up = b[4] >= b[1], a = y(Math.max(b[1], b[4])), c = y(Math.min(b[1], b[4]));
      return `<g class="zc-bar ${up ? 'up' : 'down'}"><line x1="${f(x(i))}" x2="${f(x(i))}" y1="${f(y(b[2]))}" y2="${f(y(b[3]))}"/><rect x="${f(x(i) - cw * 0.35)}" y="${f(a)}" width="${f(cw * 0.7)}" height="${f(Math.max(1, c - a))}"/><title>${hhmm(b[0])} O ${price(b[1])} H ${price(b[2])} L ${price(b[3])} C ${price(b[4])}${b.length > 5 ? ` · objem ${b[5]} · delta ${b[6] === null ? 'bez ticků' : b[6]} · VPOC ${b[7] === null ? '—' : [].concat(b[7]).map(price).join(' / ')}` : ''}</title></g>`;
    }).join('');
    const every = [15, 30, 60, 120].find(m => m * cw >= 52) || 240;
    const times = list.map((b, i) => ((b[0] / 60000) % every === 0 ? `<text x="${f(x(i))}" y="${H - 6}" class="ch-lab">${hhmm(b[0])}</text>` : '')).join('');
    let trade = '';
    if (tr) {
      const mi = idx(tr.t.m2), ei = idx(tr.t.end), en = idx(tr.entryT);
      const mark = (t, text) => { const i = idx(t); return i < 0 ? '' : `<text x="${f(x(i))}" y="${f(clip(tr.side === 'long' ? y(list[i][3]) + 14 : y(list[i][2]) - 6))}" class="zc-mark">${text}</text>`; };
      const line = (v, text, c) => (v === null || v === undefined || en < 0 ? '' : `<line x1="${f(x(en))}" x2="${right}" y1="${f(y(v))}" y2="${f(y(v))}" class="zc-line ${c}"/><text x="${right - 4}" y="${f(y(v) - 3)}" class="zc-price ${c}">${text} ${price(v)}</text>`);
      trade = (mi < 0 ? '' : `<rect x="${f(x(mi) - cw / 2)}" y="${f(y(tr.m2High))}" width="${f(((ei < 0 ? list.length - 1 : ei) - mi + 1) * cw)}" height="${f(Math.max(1, y(tr.m2Low) - y(tr.m2High)))}" class="zc-m2"><title>M2 ${price(tr.m2Low)} – ${price(tr.m2High)}</title></rect>`)
        + mark(tr.t.m2, 'M2') + mark(tr.t.confirm, 'P') + mark(tr.t.test, 'T') + line(tr.entry, 'vstup', 'entry') + line(tr.sl, 'SL', 'sl') + line(tr.target, 'cíl', 'tg')
        + (en < 0 ? '' : `<circle cx="${f(x(en))}" cy="${f(y(tr.entry))}" r="4.5" class="zc-entry"/>`);
    }
    const out = seen.length - inside.length;
    return `<div class="ch-scroll"><svg class="chart zc" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Graf dne se zónami">${zones}${candles}${trade}${labels}${times}</svg></div>${out ? `<p class="hint">Dalších ${out} zapnutých hladin leží mimo ceny v grafu, najdeš je v tabulce.</p>` : ''}`;
  }

  return { svg, nameOf, cls };
}));
