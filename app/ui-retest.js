'use strict';
// Hledání kombinací (dřív obrazovka „M2 retest – průchod historií“, docs/ZADANI_LAB_M2_RETEST.md §7).
// Od 0.5.217 je to záložka tabu Strategie (ui-tester.js): tabParts() dá hledání, kontrolu detektoru a citlivost.
// Nic nepočítá: výsledek dává LabRetestEval.run ve workeru, tady se jen kreslí. Okno dne bere z obchodních hodin
// tabu Strategie (searchParams). Na deníku nezávisí – bere jen soubory dnů trhu z exportu.

(function () {
  const UI = window.LabUI, PR = window.LabRetestParams, S = window.LabRetestSim, E = window.LabRetestEval;
  const { esc, czDate, shortDate } = UI;

  const st = { paramsKey: null, plan: null, result: null, key: null, running: false, progress: null, error: null, note: null, selected: 0, lastRows: false, bound: false };

  // ------------------------------------------------------------- formát

  const r2 = (v, d = 2) => (v === null || v === undefined || Number.isNaN(v) ? '—' : (Math.round(v * 100) > 0 ? '+' : Math.round(v * 100) < 0 ? '−' : '') + Math.abs(v).toFixed(d).replace('.', ',') + ' R');
  const n1 = (v, d = 1) => (v === null || v === undefined ? '—' : v.toFixed(d).replace('.', ',').replace('-', '−'));
  const pct = v => (v === null || v === undefined ? '—' : Math.round(v * 100) + ' %');
  const cls = v => (v > 0.005 ? 'pos' : v < -0.005 ? 'neg' : '');
  const price = v => (v === null || v === undefined ? '—' : v.toFixed(2).replace('.', ','));
  const rCell = v => `<td class="num ${cls(v)}">${r2(v)}</td>`;
  const count = (n, one, few, many) => `${n} ${n === 1 ? one : n >= 2 && n <= 4 ? few : many}`;
  const days = n => count(n, 'den', 'dny', 'dnů');
  const PILL = { chance: 'na', early: 'warn', holds: 'info' };
  const pill = c => `<span class="pill ${PILL[c.label]}" title="${esc(c.why)}">${esc(E.labelText(c.label))}</span>`;
  const HOW = { target: 'cíl', sl: 'SL', time: 'konec okna', be: '½ cíl, ½ BE' };
  const ZONE = { VA30: 'VA 30M', VPOC30: 'VPOC 30M', HVN: 'HVN', pVA: 'VA dne', pVPOC: 'VPOC dne', pHVN: 'HVN', pVPOC30: 'VPOC 30M' };
  const zoneName = z => (z.type === 'LTA' ? 'LTA ' + (z.name || '') : ZONE[z.type]) + (z.age ? (z.age === 1 ? ' včera' : ` před ${z.age} dny`) : '');
  const KIND = { market: 'market', limit: 'limit', stop: 'stop' };
  const PHASE = { read: 'Načítám dny', scan: 'Hledám M2 a simuluji vstupy', chance: 'Zkouším, co umí náhoda', sensitivity: 'Zkouším jiné parametry' };

  // ------------------------------------------------------------- grafy

  function bars(items, label) {
    if (!items.length) return '<p class="muted">Bez obchodů.</p>';
    const max = Math.max(0.5, ...items.map(x => Math.abs(x.sum))), neg = items.some(x => x.sum < 0), pos = items.some(x => x.sum > 0);
    const gw = 46, W = Math.max(320, items.length * gw), H = 170, top = 18, bottom = 36, span = H - top - bottom;
    const zero = top + (pos ? (neg ? span / 2 : span) : 0), k = (pos && neg ? span / 2 : span) / max;
    const body = items.map((x, i) => {
      const h = Math.max(1, Math.abs(x.sum) * k), y = x.sum >= 0 ? zero - h : zero, cx = i * gw + gw / 2;
      return `<rect x="${cx - 14}" y="${y.toFixed(1)}" width="28" height="${h.toFixed(1)}" class="ch-bar ${x.sum >= 0 ? 'pos' : 'neg'}"><title>${esc(x.name)}: ${esc(r2(x.sum, 1))}, ${x.n} obchodů</title></rect>`
        + `<text x="${cx}" y="${(x.sum >= 0 ? y - 4 : y + h + 11).toFixed(1)}" class="ch-val">${esc(n1(x.sum))}</text><text x="${cx}" y="${H - 6}" class="ch-lab">${esc(x.short)}</text>`;
    }).join('');
    return `<div class="ch-scroll"><svg class="chart" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(label)}"><line x1="0" y1="${zero}" x2="${W}" y2="${zero}" class="ch-zero"/>${body}</svg></div>`;
  }

  // Equity v R; ověření modře, výběr šedě.
  function equity(points) {
    if (points.length < 2) return '<p class="muted">Na křivku je málo obchodů.</p>';
    const ys = [0, ...points.map(p => p.y)], min = Math.min(...ys), max = Math.max(...ys), span = max - min || 1, W = 720, H = 180, pad = 10;
    const x = i => (i / points.length * (W - 2 * pad) + pad).toFixed(1), y = v => (pad + (1 - (v - min) / span) * (H - 2 * pad)).toFixed(1);
    const cut = points.findIndex(p => p.oos), end = cut < 0 ? points.length : cut;
    const line = (a, b, c) => `<polyline points="${ys.slice(a, b + 1).map((v, i) => `${x(a + i)},${y(v)}`).join(' ')}" class="ch-line ${c}"/>`;
    return `<svg class="chart wide" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Equity v R"><line x1="0" y1="${y(0)}" x2="${W}" y2="${y(0)}" class="ch-zero"/>${end ? line(0, end, 's-actual') : ''}${cut >= 0 ? line(end, points.length, 's-variant') : ''}</svg>
      <div class="ch-legend"><span class="s-actual"><i></i>starší dny <b>${esc(r2(ys[end], 1))}</b></span>${cut >= 0 ? `<span class="s-variant"><i></i>novější dny <b>${esc(r2(ys[ys.length - 1] - ys[end], 1))}</b></span>` : ''}</div>`;
  }

  // Průměr R podle pevného cíle: výběr a ověření.
  function curveChart(curve) {
    const pts = curve.filter(c => c.r !== null && c.is !== null).sort((a, b) => a.r - b.r);
    if (pts.length < 2) return '';
    const vals = [0, ...pts.flatMap(p => [p.is, p.oos]).filter(v => v !== null)], min = Math.min(...vals), max = Math.max(...vals), span = max - min || 1;
    const W = 560, H = 190, L = 46, B = 24, T = 10, rMax = pts[pts.length - 1].r;
    const x = r => (L + r / rMax * (W - L - 14)).toFixed(1), y = v => (T + (1 - (v - min) / span) * (H - T - B)).toFixed(1);
    const line = (k, c, name) => {
      const p = pts.filter(q => q[k] !== null);
      return `<polyline points="${p.map(q => `${x(q.r)},${y(q[k])}`).join(' ')}" class="ch-line ${c}"/>` + p.map(q => `<circle cx="${x(q.r)}" cy="${y(q[k])}" r="3.5" class="rt-dot ${c}"><title>cíl ${esc(q.label)} · ${name}: ${esc(r2(q[k]))}</title></circle>`).join('');
    };
    const lab = v => `<text x="${L - 6}" y="${(Number(y(v)) + 3).toFixed(1)}" class="ch-lab rt-ylab">${esc(v.toFixed(2).replace('.', ','))}</text>`;
    return `<svg class="chart" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Průměr R podle cíle"><line x1="${L}" y1="${y(0)}" x2="${W}" y2="${y(0)}" class="ch-zero"/>
      ${[...new Set([min, 0, max])].map(lab).join('')}${pts.filter(p => [0.5, 1, 1.5, 2, 2.5, 3, 4].includes(p.r)).map(p => `<text x="${x(p.r)}" y="${H - 6}" class="ch-lab">${esc(p.label)}</text>`).join('')}
      ${line('is', 's-actual', 'starší dny')}${line('oos', 's-variant', 'novější dny')}</svg>
      <div class="ch-legend"><span class="s-actual"><i></i>starší dny</span><span class="s-variant"><i></i>novější dny</span></div>`;
  }

  function histogram(bins, unit) {
    const max = Math.max(1, ...bins.map(b => b.n));
    return `<div class="histogram">${bins.map((b, i) => `<div class="hbar"><span class="hlabel">${esc(n1(b.from))}${i === bins.length - 1 ? '+' : ''} ${unit}</span><span class="htrack"><i style="width:${(b.n / max * 100).toFixed(0)}%"></i></span><span class="hval">${b.n}</span></div>`).join('')}</div>`;
  }

  // ------------------------------------------------------------- graf výskytu

  const BERLIN = new Intl.DateTimeFormat('cs-CZ', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' });
  const berlinTime = ms => BERLIN.format(new Date(ms));   // konec svíčky, jako osa NT8

  // Klik na řádek výskytu: svíčky dne se načtou jednou (jen čtení přes main).
  async function showChart(api, idx, where) {
    if (st.chart && st.chart.idx === idx && st.chart.where === where) { st.chart = null; api.render(); return; }
    const o = st.result && st.result.occurrences[idx];
    if (!o) return;
    st.chart = { idx, where, loading: true };
    api.render();
    const key = st.result.params.root + '|' + o.day;
    st.days = st.days || new Map();
    if (!st.days.has(key)) {
      const res = window.labAPI && window.labAPI.retestDay ? await window.labAPI.retestDay(st.result.params.root, o.day) : { ok: false, error: 'Bez přístupu k datům.' };
      if (!res || !res.ok) { if (st.chart && st.chart.idx === idx) st.chart = { idx, where, error: (res && res.error) || 'Den se nepodařilo načíst.' }; api.render(); return; }
      st.days.set(key, res);
      if (st.days.size > 20) st.days.delete(st.days.keys().next().value);
    }
    if (st.chart && st.chart.idx === idx && st.chart.where === where) {
      st.chart = { idx, where, data: st.days.get(key) };
      api.render();
      const el = document.querySelector('.rt-chart');
      if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' });
    }
  }

  function chartPanel(where) {
    const c = st.chart;
    if (!c || c.where !== where || !st.result) return '';
    const o = st.result.occurrences[c.idx];
    const head = `<div class="rt-chart-head"><b>${esc(czDate(o.day))} · ${o.side} · test ${o.testAt}${o.testNo > 1 ? ` (${o.testNo}.)` : ''}</b><a href="#" class="goto" data-rt="chart-close">zavřít graf</a></div>`;
    if (c.loading) return `<div class="rt-chart">${head}<p class="muted">Načítám svíčky dne…</p></div>`;
    if (c.error) return `<div class="rt-chart">${head}<p class="error">${esc(c.error)}</p></div>`;
    const chosen = where === 'detail' && st.selected >= 0 ? st.result.top[st.selected] : null;
    const strat = chosen || { e: 'AF', s: 'S1', t: 'r2' };
    return `<div class="rt-chart">${head}${occChart(o, c.data, strat, st.result.params)}</div>`;
  }

  // Svíčky od 30 min před M2 do 15 min po konci platnosti; zóny, M2, test, vstup, SL a pevný cíl.
  function occChart(o, data, strat, p) {
    const tick = data.tick || (st.result && st.result.coverage.tick) || 0.25, long = o.side === 'long';
    const all = data.bars, i0 = Math.max(0, all.findIndex(b => b[0] >= o.t.m2) - 30), i1e = all.findIndex(b => b[0] >= o.t.end);
    const list = all.slice(i0, Math.min(all.length, (i1e < 0 ? all.length - 1 : i1e) + 16));
    if (!list.length) return '<p class="muted">V datech dne nejsou svíčky výskytu.</p>';
    const en = o.entries[strat.e], idxOf = t => list.findIndex(b => b[0] >= t);
    const testBar = list[idxOf(o.t.test)];
    // SL a cíl stejně jako LabRetestSim: v ticích, short zrcadlově (x = cena × směr ÷ tick).
    const sg = long ? 1 : -1, tk = v => Math.round(sg * v / tick), back = x => sg * x * tick;
    const tg = S.TARGETS.find(x => x.key === strat.t);
    let sl = null, target = null, why = '';
    if (en && en.filled) {
      const ent = tk(en.price);
      let s = tk(long ? o.m2Low : o.m2High) - 1;
      if (strat.s === 'S3') s = testBar ? tk(long ? testBar[3] : testBar[2]) - 1 : null;
      if (strat.s === 'S2') s = Math.max(s, ent - Math.round(p.s2MaxPoints / tick));
      if (strat.e === 'P' && strat.s === 'S3') why = ' · S3 se u vstupu P nepočítá (low testu v okamžiku plnění není známé)';
      else if (s !== null && ent - s < p.minRiskTicks) why = ` · SL pod ${p.minRiskTicks} ticky – obchod se nepočítá`;
      else if (s !== null) {
        sl = back(s);
        if (tg && tg.kind === 'r') target = back(Math.ceil(ent + tg.r * (ent - s) - 1e-9));
        else why = ' · cíl na hladině nebo dělený se v grafu nekreslí';
      }
    }
    const isMain = (z, k) => !k, zones = o.zonesAll || [o.zone];
    let lo = Math.min(...list.map(b => b[3])), hi = Math.max(...list.map(b => b[2]));
    for (const v of [sl, target, en && en.filled ? en.price : null]) if (v !== null && v !== undefined) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    for (const z of zones) { if (z.hi >= lo - 40 * tick && z.lo <= hi + 40 * tick) { lo = Math.min(lo, Math.max(z.lo, lo - 40 * tick)); hi = Math.max(hi, Math.min(z.hi, hi + 40 * tick)); } }
    const W = 900, H = 340, L = 8, R = 62, T = 10, B = 24, cw = (W - L - R) / list.length;
    const pad = (hi - lo) * 0.04 || tick * 4, y = v => (T + (1 - (v - lo + pad) / (hi - lo + 2 * pad)) * (H - T - B)), x = i => L + i * cw + cw / 2;
    const yy = v => y(v).toFixed(1);
    const clip = v => Math.max(T, Math.min(H - B, v));
    const used = [];   // popisky přes sebe se vynechají (zůstanou v seznamu a po najetí myší)
    const label = (z, k, yv) => { if (!isMain(z, k)) return ''; if (used.some(u => Math.abs(u - yv) < 11)) return ''; used.push(yv); return `<text x="${L + 4}" y="${yv.toFixed(1)}" class="rt-ctext${isMain(z, k) ? ' main' : ''}">${esc(zoneName(z))}</text>`; };
    const zoneSvg = zones.map((z, k) => {
      const a = clip(y(z.hi + tick / 2)), b = clip(y(z.lo - tick / 2));
      return `<rect x="${L}" y="${Math.min(a, b).toFixed(1)}" width="${(W - L - R).toFixed(1)}" height="${Math.max(1.5, Math.abs(b - a)).toFixed(1)}" class="rt-zone${isMain(z, k) ? ' main' : ''}"><title>${esc(zoneName(z))} ${price(z.lo)}${z.hi !== z.lo ? ' – ' + price(z.hi) : ''}</title></rect>`
        + label(z, k, Math.min(a, b) + 11);
    }).reverse().join('');
    const zoneList = zones.map((z, k) => `${isMain(z, k) ? '<b>' : ''}${esc(zoneName(z))} ${price(z.lo)}${z.hi !== z.lo ? '–' + price(z.hi) : ''}${isMain(z, k) ? '</b>' : ''}`).join(' · ');
    const m2i = idxOf(o.t.m2), ci = idxOf(o.t.confirm), ei = idxOf(o.t.end);
    const box = m2i >= 0 ? `<rect x="${(x(m2i) - cw / 2).toFixed(1)}" y="${yy(o.m2High)}" width="${(((ei < 0 ? list.length - 1 : ei) - m2i + 1) * cw).toFixed(1)}" height="${Math.max(1, y(o.m2Low) - y(o.m2High)).toFixed(1)}" class="rt-m2"><title>M2 ${price(o.m2Low)} – ${price(o.m2High)}</title></rect>` : '';
    const candles = list.map((b, i) => {
      const up = b[4] >= b[1], top = y(Math.max(b[1], b[4])), bot = y(Math.min(b[1], b[4]));
      return `<line x1="${x(i).toFixed(1)}" x2="${x(i).toFixed(1)}" y1="${yy(b[2])}" y2="${yy(b[3])}" class="rt-wick"/><rect x="${(x(i) - cw * 0.35).toFixed(1)}" y="${top.toFixed(1)}" width="${(cw * 0.7).toFixed(1)}" height="${Math.max(1, bot - top).toFixed(1)}" class="rt-candle ${up ? 'up' : 'down'}"><title>${berlinTime(b[0])} O ${price(b[1])} H ${price(b[2])} L ${price(b[3])} C ${price(b[4])}</title></rect>`;
    }).join('');
    const mark = (t, label, cls) => { const i = idxOf(t); if (i < 0) return ''; const b = list[i], yv = long ? y(b[3]) + 14 : y(b[2]) - 6; return `<text x="${x(i).toFixed(1)}" y="${clip(yv).toFixed(1)}" class="rt-mark ${cls}">${label}</text>`; };
    const hline = (v, label, cls, from) => (v === null || v === undefined ? '' : `<line x1="${(from === undefined ? L : x(from)).toFixed(1)}" x2="${W - R}" y1="${yy(v)}" y2="${yy(v)}" class="rt-hl ${cls}"/><text x="${W - R + 4}" y="${(y(v) + 3).toFixed(1)}" class="rt-ctext ${cls}">${label} ${price(v)}</text>`);
    const fillI = en && en.filled ? idxOf(en.t) : -1;
    const times = list.map((b, i) => (i % 15 === 0 ? `<text x="${x(i).toFixed(1)}" y="${H - 6}" class="ch-lab">${berlinTime(b[0])}</text>` : '')).join('');
    const stratText = `${E.entryLabel ? E.entryLabel(strat.e) : strat.e} · ${E.stopLabel ? E.stopLabel(strat.s) : strat.s} · cíl ${tg ? tg.label : strat.t}`;
    return `<div class="ch-scroll"><svg class="chart rt-occ-chart" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Graf výskytu">${zoneSvg}${box}${candles}
      ${mark(o.t.m2, 'M2', 'm2')}${mark(o.t.confirm, 'P', 'conf')}${mark(o.t.test, 'T', 'test')}${fillI >= 0 ? `<circle cx="${x(fillI).toFixed(1)}" cy="${yy(en.price)}" r="4.5" class="rt-entry"><title>vstup ${en.via || strat.e} ${en.at} za ${price(en.price)}</title></circle>` : ''}
      ${fillI >= 0 ? hline(en.price, 'vstup', 'entry', fillI) + hline(sl, 'SL', 'sl', fillI) + hline(target, 'cíl', 'tg', fillI) : ''}${times}</svg></div>
      <p class="hint">Zóny u M2 (hlavní tučně, ostatní jen obrys): ${zoneList || 'žádné'}</p><p class="hint">${esc(stratText)}${en && !en.filled ? ' · limit se nenaplnil' : !en ? ' · tahle varianta tu vstup nedala' : esc(why)}. Časy jsou konec svíčky v Berlíně. M2 = obdélník, P = potvrzení, T = test, tečka = vstup. </p>`;
  }

  // ------------------------------------------------------------- odpovědi

  // ✓ jen když má výběr i ověření ≥ 30 a stejné znaménko; pod 10 celkem nejde.
  function stateOf(p) {
    if (!p || p.all.n < 10) return 'na';
    return p.is.n >= 30 && p.oos.n >= 30 && Math.sign(p.is.mean) === Math.sign(p.oos.mean) ? 'ok' : 'weak';
  }
  const say = p => `${r2(p.all.mean)} na obchod z ${p.all.n} obchodů (starší dny ${r2(p.is.mean)}, novější dny ${r2(p.oos.mean)})`;

  function answerList(res) {
    const A = Object.fromEntries(res.answers.entries.map(e => [e.key, e])), base = res.base.detail, out = [];
    const pre = s => (s === 'weak' ? 'Předběžně: ' : '');
    const basePart = { all: base.all, is: base.is, oos: base.oos };

    const s1 = stateOf(A.A);
    out.push({ title: 'Stačí zavření testu nad VPOC? A co když ne?', state: s1, text: s1 === 'na' ? `Zatím jen ${A.A.all.n} obchodů s variantou A.`
      : `${pre(s1)}Vstup A ${say(A.A)}. ${A.F.all.n ? `Když test nad VPOC nezavřel, první z B / C / D ${say(A.F)}.` : 'Vstup po nezavření nad VPOC nemá žádný obchod.'} Limit na hranu M2 bez order flow ${say(A.P)}.` });

    const groups = res.answers.zones.filter(z => z.all.n >= 10), best = dim => {
      const g = groups.filter(z => z.dim === dim).sort((a, b) => b.all.mean - a.all.mean);
      return g.length > 1 ? `${/^[TS]/.test(g[0].label) ? g[0].label.charAt(0).toLowerCase() + g[0].label.slice(1) : g[0].label}: ${g[0].bucket} ${r2(g[0].all.mean)} (N ${g[0].all.n}) × ${g[g.length - 1].bucket} ${r2(g[g.length - 1].all.mean)} (N ${g[g.length - 1].all.n})` : null;
    };
    const zs = ['zoneType', 'hvnNear', 'vpocNear', 'zoneStrength'].map(best).filter(Boolean);
    // Stav podle menší z krajních skupin typu zóny.
    const types = groups.filter(z => z.dim === 'zoneType').sort((a, b) => a.all.n - b.all.n), s2 = !zs.length ? 'na' : types.length > 1 && types[0].is.n >= 30 && types[0].oos.n >= 30 ? 'ok' : 'weak';
    out.push({ title: 'Jaká zóna a jak silná?', state: s2, text: zs.length ? `${pre(s2)}Nejlepší × nejhorší skupina – ${zs.join('; ')}.` : 'Na srovnání zón je málo obchodů (každá skupina potřebuje aspoň 10).' });

    const c = Object.fromEntries(base.curve.map(x => [x.key, x])), mean = k => { const x = c[k]; const a = base.is.n, b = base.oos.n; return x.is === null ? x.oos : x.oos === null ? x.is : (x.is * a + x.oos * b) / (a + b); };
    const s3 = stateOf(basePart);
    if (s3 === 'na') out.push({ title: 'Je 1:2 moc, nebo málo?', state: 'na', text: `Zatím jen ${base.all.n} obchodů.` });
    else {
      const fixed = base.curve.filter(x => x.r !== null), top = fixed.reduce((a, b) => (mean(b.key) > mean(a.key) ? b : a)), diff = mean(top.key) - mean('r2');
      out.push({ title: 'Je 1:2 moc, nebo málo?', state: s3, text: `${pre(s3)}Cíl 1:2 dal ${r2(mean('r2'))} na obchod. ${top.key === 'r2' ? 'Z pevných cílů žádný nedal víc.' : `Z pevných cílů dal nejvíc ${top.label} (${r2(mean(top.key))})${diff < 0.05 ? ' – rozdíl je pod 0,05 R, tedy žádný' : ''}.`} Půlka na 1R a zbytek 2R dala ${r2(mean('p:1-2'))}.` });
    }

    const k = base.contrast, w = base.weeks, d = k.rows[0], s4 = k.good + k.bad < 4 ? 'na' : k.goodN >= 30 && k.badN >= 30 && w.length >= 12 ? 'ok' : 'weak';
    const last = w[w.length - 1];
    out.push({ title: 'Proč to některé týdny funguje a jiné ne?', state: s4, text: s4 === 'na' ? `Zatím jen ${count(w.length, 'týden', 'týdny', 'týdnů')} s obchodem.`
      : `${pre(s4)}Ziskových týdnů ${k.good}, ztrátových ${k.bad}. ${d ? `Nejvíc se liší „${d.dim}: ${d.bucket}“ – ${pct(d.good)} obchodů v ziskových a ${pct(d.bad)} ve ztrátových týdnech.` : 'Na srovnání kontextu je málo obchodů.'} Poslední týden (od ${shortDate(last.key)}) ${r2(last.sum, 1)} z ${last.n} obchodů.` });
    return out;
  }

  // ------------------------------------------------------------- tabulky

  const nameOf = c => `${E.entryLabel(c.e)} · ${E.stopLabel(c.s)} · cíl ${E.targetLabel(c.t)}`;

  function topTable(res) {
    if (!res.top.length) return `<p class="muted">Žádná konstelace nemá ve starších dnech aspoň ${res.params.minN} obchodů v 10 různých dnech.</p>`;
    return `<div class="table-scroll"><table class="rt-top"><thead><tr><th></th><th>Štítek</th><th>Vstup · SL · cíl</th><th>Podmínky</th>
      <th class="num" title="Opatrný odhad průměru R na obchod ve starších dnech: v 95 % náhodně namíchaných dnů vyšel lepší. Podle ní se řadí.">Spodní hranice</th>
      <th class="num">Starší dny</th><th class="num">N</th><th class="num">Novější dny</th><th class="num">N</th><th class="num">Win %</th><th class="num" title="Profit factor: součet zisků ÷ součet ztrát (starší / novější dny).">PF</th><th class="num" title="Největší propad equity v R (starší / novější dny).">Propad</th><th class="num" title="Obchodů na den (starší dny)">Za den</th></tr></thead><tbody>
      ${res.top.map((c, i) => `<tr class="rt-row${i === st.selected ? ' hl' : ''}${c.label === 'chance' ? ' grey' : ''}" data-rt-row="${i}"><td class="num">${i + 1}</td><td>${pill(c)}<div class="hint">${esc(c.why)}</div></td><td>${esc(nameOf(c))}</td><td>${c.text.length ? c.text.map(esc).join('<br>') : '<span class="muted">bez podmínky</span>'}</td>
        ${rCell(c.boot)}${rCell(c.is.mean)}<td class="num">${c.is.n}</td>${rCell(c.oos.mean)}<td class="num">${c.oos.n}</td><td class="num">${pct(c.is.win)} / ${pct(c.oos.win)}</td><td class="num">${n1(c.is.pf)} / ${n1(c.oos.pf)}</td><td class="num">${n1(c.is.maxDD)} / ${n1(c.oos.maxDD)}</td><td class="num">${n1(c.is.perDay)}</td></tr>`).join('')}
      </tbody></table></div>`;
  }

  function tradesTable(list) {
    return `<div class="table-scroll rt-list"><table class="items"><thead><tr><th>Den</th><th>Směr</th><th>M2</th><th>Test</th><th>Vstup</th><th class="num" title="Svíček od testu do vstupu">Svíček</th><th class="num">Cena</th><th>Typ</th><th>Konec</th><th class="num">Výsledek</th><th class="num">MFE</th><th class="num">MAE</th><th>Část</th></tr></thead><tbody>
      ${list.map(t => `<tr class="rt-occ${st.chart && st.chart.idx === t.occ && st.chart.where === 'detail' ? ' hl' : ''}" data-rt-occ="${t.occ}" data-rt-where="detail" title="Klik = graf výskytu"><td class="mono">${esc(czDate(t.day))}</td><td><span class="pill side ${t.side}">${t.side}</span></td><td class="mono">${t.m2At}</td><td class="mono">${t.testAt}${t.testNo > 1 ? ` (${t.testNo}.)` : ''}</td><td class="mono">${t.at}${t.via ? ` <span class="muted">${t.via}</span>` : ''}</td><td class="num">${t.bars}</td><td class="num mono">${price(t.price)}</td><td>${KIND[t.kind]}</td><td>${HOW[t.how]}</td>${rCell(t.r)}<td class="num">${n1(t.mfe)}</td><td class="num">${n1(t.mae)}</td><td class="muted">${t.oos ? 'novější dny' : 'starší dny'}</td></tr>`).join('')}
      </tbody></table></div>${chartPanel('detail')}`;
  }

  function detailBody(c) {
    const d = c.detail, k = d.contrast;
    const weeks = d.weeks.map(w => ({ ...w, name: `týden od ${shortDate(w.key)}`, short: shortDate(w.key) }));
    const levels = d.curve.filter(x => x.r === null && x.n);
    return `<div class="metrics">${UI.metric('Průměr na obchod', r2(d.all.mean), `starší dny ${r2(d.is.mean)} · novější dny ${r2(d.oos.mean)}`)}${UI.metric('Obchodů', d.all.n, `starší dny ${d.is.n} · novější dny ${d.oos.n}`)}${UI.metric('Win %', pct(d.all.win), 'kolik obchodů skončilo v plusu')}${UI.metric('Největší propad', n1(d.all.maxDD) + ' R', 'z vrcholu equity')}${UI.metric('SL i cíl v jedné svíčce', d.both, 'u cíle 1:2; vždy počítáno jako SL')}</div>
      <div class="two-col even"><div><div class="sub-title">Equity v R</div>${equity(d.equity)}</div><div><div class="sub-title">Průměr R podle pevného cíle</div>${curveChart(d.curve)}</div></div>
      <div class="sub-title">Po týdnech (součet R)</div>${bars(weeks, 'Výsledek po týdnech v R')}
      <div class="sub-title">Po měsících (součet R)</div>${bars(d.months.map(m => ({ ...m, name: m.key, short: `${Number(m.key.slice(5))}/${m.key.slice(2, 4)}` })), 'Výsledek po měsících v R')}
      <div class="sub-title">Čím se lišily ziskové týdny od ztrátových</div>
      ${k.rows.length ? `<table class="items"><thead><tr><th>Kontext</th><th class="num">V ziskových týdnech (${k.good})</th><th class="num">Ve ztrátových (${k.bad})</th></tr></thead><tbody>${k.rows.map(x => `<tr><td>${esc(x.dim)}: <b>${esc(x.bucket)}</b></td><td class="num">${pct(x.good)}</td><td class="num">${pct(x.bad)}</td></tr>`).join('')}</tbody></table><p class="hint">Podíl obchodů s daným kontextem. Šest největších rozdílů z mnoha porovnání – může jít o shodu okolností.</p>` : '<p class="muted">Potřebuje aspoň 10 obchodů v ziskových i ztrátových týdnech.</p>'}
      <div class="two-col even"><div><div class="sub-title">Největší pohyb ve směru (MFE)</div>${histogram(d.mfe, 'R')}</div><div><div class="sub-title">Největší pohyb proti (MAE)</div>${histogram(d.mae, 'R')}</div></div>
      <div class="sub-title">Cíl na hladině a částečný výstup</div>
      <div class="table-scroll"><table class="items"><thead><tr><th>Cíl</th><th class="num">N</th><th class="num">Win %</th><th class="num">Starší dny</th><th class="num">Novější dny</th></tr></thead><tbody>${levels.map(x => `<tr><td>${esc(x.label)}</td><td class="num">${x.n}</td><td class="num">${pct(x.win)}</td>${rCell(x.is)}${rCell(x.oos)}</tr>`).join('')}</tbody></table></div>
      <details class="trades"${st.chart && st.chart.where === 'detail' ? ' open' : ''}><summary>Obchody (${d.trades.length}) s časy pro kontrolu v replayi</summary>${tradesTable(d.trades)}</details>`;
  }

  function partRows(list) {
    return list.map(x => `<tr><td>${esc(x.label)}</td>${x.signals === undefined ? '' : `<td class="num">${x.signals}</td><td class="num">${x.filled}</td>`}<td class="num">${x.all.n}</td>${rCell(x.all.mean)}${rCell(x.is.mean)}${rCell(x.oos.mean)}<td class="num">${pct(x.all.win)}</td></tr>`).join('');
  }
  const SIGNAL_HEAD = '<th class="num" title="Kolikrát varianta dala signál">Signálů</th><th class="num" title="Kolik vstupů se naplnilo">Naplněno</th>';
  const PART_HEAD = '<th class="num" title="Vstupy s dost velkým SL">Obchodů</th><th class="num">Průměr na obchod</th><th class="num">Starší dny</th><th class="num">Novější dny</th><th class="num">Win %</th>';

  function checkTable(res) {
    const list = st.lastRows ? res.occurrences.slice(-20) : res.occurrences.slice(0, 20);
    return `<div class="table-scroll"><table class="items"><thead><tr><th>Den</th><th>Směr</th><th>M2</th><th>M2 low – high</th><th>Potvrzení</th><th>Test</th><th>Zóna</th><th>Vstup (A, jinak B / C / D)</th></tr></thead><tbody>
      ${list.map(o => { const en = o.entries.AF; return `<tr class="rt-occ${st.chart && st.chart.idx === o.idx && st.chart.where === 'check' ? ' hl' : ''}" data-rt-occ="${o.idx}" title="Klik = graf výskytu"><td class="mono">${esc(czDate(o.day))}</td><td><span class="pill side ${o.side}">${o.side}</span></td><td class="mono">${o.m2At}</td><td class="mono">${price(o.m2Low)} – ${price(o.m2High)}</td><td class="mono">${o.confirmAt}</td><td class="mono">${o.testAt} (${o.testNo}.)</td><td>${esc(zoneName(o.zone))} <span class="mono">${price(o.zone.lo)}${o.zone.hi !== o.zone.lo ? ' – ' + price(o.zone.hi) : ''}</span></td><td class="mono">${en ? (en.filled ? `${en.via} ${en.at} za ${price(en.price)}` : `${en.via} limit ${price(en.price)} nenaplněn`) : '—'}</td></tr>`; }).join('')}
      </tbody></table></div>${chartPanel('check')}`;
  }

  // ------------------------------------------------------------- obrazovka

  const viewOf = views => (views && views.retest) || {};
  const paramsOf = views => PR.clean(viewOf(views).params);
  // Parametry hledání: okno dne = obchodní hodiny z tabu Strategie (jedny zapnuté pro všechny obchody, jinak načtené hodiny).
  function searchParams(views) {
    const t = window.LabScreens && window.LabScreens.tester, w = t && t.searchWindow ? t.searchWindow(views) : null;
    return w ? PR.clean({ ...paramsOf(views), window: 'fixed', winFrom: w.from, winTo: w.to }) : paramsOf(views);
  }

  function progressText() {
    const p = st.progress;
    return p ? `${PHASE[p.phase] || 'Počítám'}: ${p.done} z ${p.total}` : 'Spouštím…';
  }

  function headCard(views) {
    const res = st.result, plan = st.plan, p = searchParams(views);
    const root = plan && plan.roots.find(r => r.root === p.root);
    const run = st.running ? `<button class="btn" type="button" data-rt="stop">Zastavit</button>` : `<button class="btn primary" type="button" data-rt="run"${plan && !plan.files ? ' disabled' : ''}>${res ? 'Spustit hledání znovu' : 'Spustit hledání'}</button>`;
    let info;
    if (st.running) info = `<p class="hero-message" id="rtProgress">${esc(progressText())}</p>`;
    else if (!plan) info = '<p class="hero-message muted">Zjišťuji, jaké dny jsou v exportu…</p>';
    else if (!root) info = `<p class="hero-message">V exportu deníku nejsou dny trhu pro <b>${esc(p.root)}</b>${plan.roots.length ? ` (jsou: ${plan.roots.map(r => `${esc(r.root)} ${days(r.days)}`).join(', ')})` : ''}. Stáhneš je v deníku: Nastavení → Hladiny a data trhu → Data z NinjaTraderu → Historie trhu.</p>`;
    else if (!res) info = `<p class="hero-message">V exportu je <b>${days(root.days)}</b> pro ${esc(p.root)} (${esc(czDate(root.from))} – ${esc(czDate(root.to))}). Hledání projde ${esc(p.winFrom)}–${esc(p.winTo)} a trvá obvykle do minuty, s delším oknem několik minut.</p>`;
    else {
      const c = res.coverage, s = res.stats;
      info = `<div class="hero-stats"><span>Použitých dnů <b>${c.days}</b></span><span>vyřazených <b>${c.excluded.length}</b></span><span>M2 <b>${s.m2}</b></span><span>z toho nad zónou <b>${s.withZone}</b></span><span>návratů k M2 <b>${s.occurrences}</b></span><span>SL nad ${n1(res.params.s1MaxPoints, 0)} body <b>${s.bigS1}</b></span><span>otestovaných konstelací <b>${res.search.tested.toLocaleString('cs-CZ')}</b></span></div>
        <p class="hint">${esc(c.root)} ${esc(czDate(c.from))} – ${esc(czDate(c.to))} · starší dny ${days(res.split.isDays)} do ${esc(czDate(res.split.isTo))} · novější dny ${days(res.split.oosDays)} od ${esc(czDate(res.split.oosFrom))}${c.contracts.length ? ` · ${c.contracts.map(esc).join(', ')}` : ''}</p>`;
    }
    const verified = res && viewOf(views).verified === res.detectorKey;
    const stale = res && st.paramsKey !== st.key;
    return `<div class="card"><div class="hero-head"><span class="hero-title">Hledání kombinací</span>${res ? (verified ? '<span class="pill info">detektor ověřen</span>' : '<span class="pill warn">detektor neověřen</span>') : ''}<span style="margin-left:auto" class="btn-row rt-buttons">${run}${res && !st.running ? '<button class="btn" type="button" data-rt="csv-occ">CSV výskyty</button><button class="btn" type="button" data-rt="csv-top">CSV konstelace</button>' : ''}</span></div>
      ${info}${st.error ? `<div class="error" style="margin:10px 0 0">${esc(st.error)}</div>` : ''}${st.note ? `<p class="hint">${esc(st.note)}</p>` : ''}${stale && !st.running ? '<p class="dg-warn">Parametry nebo data se změnily – výsledek níž je z předchozího běhu.</p>' : ''}</div>`;
  }

  function render(ctx) {
    const views = ctx.views, res = st.result, howTo = UI.howTo('retest', views);
    if (!res) return howTo + headCard(views);
    const verified = viewOf(views).verified === res.detectorKey, chosen = res.top[st.selected] || null, shown = chosen || { ...res.base, text: [] };
    const holds = res.top.filter(c => c.label === 'holds').length, early = res.top.filter(c => c.label === 'early').length;
    const sec = (id, title, state, headline, body) => UI.section('retest', { id, title, state, headline, body }, views);
    const answers = answerList(res);
    const topHead = !res.top.length ? `žádná s N ≥ ${res.params.minN}` : holds || early ? `${holds} drží · ${early} předběžně · ${res.top.length - holds - early} na úrovni náhody` : 'žádná není lepší než náhoda';
    const s = res.search;
    return howTo + headCard(views)
      + (verified ? '' : '<div class="obs-warning">Detektor zatím není ověřený v grafu. Než z čísel níž cokoli vyvodíš, porovnej 20 výskytů v sekci „Kontrola detektoru“ se svým NT8.</div>')
      + `<div class="rt-answers">${answers.map(a => `<div class="card sum-q${a.state === 'na' ? ' is-na' : ''}"><div class="sum-head">${UI.stateIcon(a.state)}<span class="sum-title">${esc(a.title)}</span></div><p class="sum-text">${esc(a.text)}</p></div>`).join('')}</div>
      <p class="hint" style="margin:-6px 0 14px">Odpovědi počítají se základem: vstup A, jinak první z B / C / D · SL 1 tick pod M2 · cíl 1:2 · po poplatcích. Každý návrat se počítá sám, souběžné obchody se nevylučují.</p>`
      + `<div class="card"><h2>Konstelace</h2><p class="section-sub">${esc(topHead)}. Hledají se jen ve starších dnech. Novější dny vedle ukazují, jestli by fungovaly i dál, a do pořadí nevstupují. Všechna R jsou průměr na jeden obchod.${s.threshold !== null ? ` Nejlepší z ${s.tested.toLocaleString('cs-CZ')} konstelací by na zamíchaných výsledcích měla sílu do ${n1(s.threshold)}${res.top.length ? `; nejsilnější skutečná má ${n1(Math.max(...res.top.map(c => c.power)))}` : ''}.` : ''}</p>${topTable(res)}</div>`
      + `<div class="card" id="rtDetail"><h2>${chosen ? `Detail konstelace ${st.selected + 1} ${pill(chosen)}` : 'Detail základu'}</h2><p class="section-sub">${esc(nameOf(shown))}${shown.text.length ? ' · ' + esc(shown.text.join(' + ')) : ''}${chosen ? ' · <a href="#" class="goto" data-rt="base">ukázat základ</a>' : res.top.length ? ' · konstelaci vybereš kliknutím na řádek tabulky' : ''}</p>${detailBody(shown)}</div>`
      + sec('detector', 'Kontrola detektoru', verified ? 'ok' : 'weak', verified ? 'ověřeno v grafu pro tohle nastavení' : 'porovnej 20 výskytů s NT8',
        `<p class="statement">Časy jsou konec svíčky v Berlíně, stejně jako osa v NT8. Vidíš v grafu stejné M2, potvrzení a test?</p>
         <div class="section-tools"><button class="btn" type="button" data-rt="rows">${st.lastRows ? 'Ukázat prvních 20' : 'Ukázat posledních 20'}</button>${verified ? '<button class="btn" type="button" data-rt="unverify">Zrušit ověření</button>' : '<button class="btn primary" type="button" data-rt="verify">Sedí, detektor je ověřený</button>'}</div>${checkTable(res)}`)
      + sec('variants', 'Varianty vstupu, SL a zóny', stateOf(res.answers.entries.find(e => e.key === 'AF')), `${res.stats.occurrences} návratů k M2`,
        `<div class="sub-title">Vstupy (SL S1, cíl 1:2)</div><div class="table-scroll"><table class="items"><thead><tr><th>Vstup</th>${SIGNAL_HEAD}${PART_HEAD}</tr></thead><tbody>${partRows(res.answers.entries)}</tbody></table></div>
         <div class="sub-title">SL (vstup A, jinak B / C / D; cíl 1:2)</div><div class="table-scroll"><table class="items"><thead><tr><th>SL</th>${PART_HEAD}</tr></thead><tbody>${partRows(res.answers.stops)}</tbody></table></div>
         <div class="sub-title">Zóny (stejný základ)</div><div class="table-scroll"><table class="items"><thead><tr><th>Zóna</th>${PART_HEAD}</tr></thead><tbody>${partRows(res.answers.zones.map(z => ({ ...z, label: `${z.label}: ${z.bucket}` })))}</tbody></table></div>`
         + (res.answers.lta && res.answers.lta.length ? `<div class="sub-title">LTA úrovně jako hlavní zóna (stejný základ)</div><p class="hint">Jen přehled: jednotlivé úrovně do hledání konstelací nevstupují (bylo by jich přes 40), hledá se podle skupin. Málo obchodů = náhoda.</p><div class="table-scroll"><table class="items"><thead><tr><th>Úroveň</th>${PART_HEAD}</tr></thead><tbody>${partRows(res.answers.lta.map(x => ({ ...x, label: x.name })))}</tbody></table></div>` : ''))
      + sec('sensitivity', 'Co když se parametr trochu změní?', 'ok', 'výsledek, který stojí na jednom přesném čísle, je podezřelý',
        `<div class="table-scroll"><table class="items"><thead><tr><th>Parametr</th><th class="num">Návratů</th><th class="num">Základ N</th><th class="num">Základ na obchod</th><th class="num">1. konstelace N</th><th class="num">1. konstelace na obchod</th></tr></thead><tbody>${res.sensitivity.map(x => `<tr class="${x.current ? 'hl' : ''}"><td>${esc(x.label)}: <b>${esc(x.value)}</b>${x.current ? ' <span class="muted">(teď)</span>' : ''}</td><td class="num">${x.found}</td><td class="num">${x.base.n}</td>${rCell(x.base.mean)}<td class="num">${x.top ? x.top.n : '—'}</td>${x.top ? rCell(x.top.mean) : '<td class="num">—</td>'}</tr>`).join('')}</tbody></table></div><p class="hint">Počítá se přes všechny dny dohromady (starší i novější). R je průměr na jeden obchod.</p>`)
      + sec('excluded', 'Vyřazené dny', 'ok', res.coverage.excluded.length ? days(res.coverage.excluded.length) : 'žádný',
        `${res.coverage.excluded.length ? `<ul class="fill-list">${res.coverage.excluded.map(x => `<li>${esc(czDate(x.day))} – ${esc(x.reason)}</li>`).join('')}</ul>` : '<p class="muted">Všechny dny prošly.</p>'}<p class="hint">Svíček bez delty celkem ${res.coverage.nullBars.toLocaleString('cs-CZ')} z ${res.coverage.bars.toLocaleString('cs-CZ')}.</p>`);
  }

  // ------------------------------------------------------------- části tabu Strategie

  // Parametry jen pro hledání (M2 tu potřebuje zónu, SL S1–S3 a vyhodnocení konstelací).
  const SEARCH_KEYS = ['zoneSource', 'maxZoneGap', 's2MaxPoints', 's1MaxPoints', 'minDelta', 'minN', 'perms'];
  // Pole parametru pro okno tabu Strategie (stejné data-rt-param jako dřív v panelu, změnu vyřídí onChange).
  function paramField(views, key) {
    const p = paramsOf(views), f = PR.FIELDS.find(x => x.key === key);
    if (!f || (key === 'K' && p.m2Mode !== 'last')) return '';
    const attrs = `data-rt-param="${f.key}"`;
    const input = f.type === 'choice' ? `<select ${attrs}>${f.options.map(([k, l]) => `<option value="${k}"${k === p[f.key] ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>`
      : f.type === 'num' ? `<input type="number" ${attrs} min="${f.min}" max="${f.max}" step="${f.int ? 1 : 'any'}" value="${p[f.key]}">`
        : `<input type="${f.type}" ${attrs} value="${esc(p[f.key])}">`;
    return `<label class="st-field"${f.hint ? ` title="${esc(f.hint)}"` : ''}><span class="st-label">${esc(f.label)}${p[f.key] !== f.def ? ' <b class="rt-changed" title="Jiné než výchozí">●</b>' : ''}</span>${input}</label>`;
  }
  const changedCount = views => Object.keys(PR.changed(viewOf(views).params)).length;

  function searchSettings(views) {
    const p = searchParams(views);
    return `<div class="card"><div class="hero-head"><span class="hero-title">Jak hledání počítá</span></div>
      <p class="hint">Hledání projde všechny vstupy A až P, SL S1 až S3 a cíle a k nim podmínky z kontextu (čas, VWAP, otevření, týden…). Hledá jen ve starších dnech, novější dny ukáží, jestli kombinace drží. Okno dne je <b>${esc(p.winFrom)}–${esc(p.winTo)}</b> z filtru Obchodní hodiny (při víc hodinách nebo žádných celé načtené hodiny), obchod se na jeho konci zavře. M2 tady na rozdíl od záložky Výsledek potřebuje zónu.</p>
      <div class="st-grid">${SEARCH_KEYS.map(k => paramField(views, k)).join('')}</div>
      <p class="hint">Nalezenou kombinaci si přeneseš do nastavení nahoře: vstup jako předvolbu, SL a cíl, podmínky jako filtry Kontext.</p></div>`;
  }

  const needRun = what => `<div class="card"><p class="muted">${what} se ukáže po spuštění hledání v záložce Hledání kombinací.</p></div>`;
  function tabParts(views) {
    const res = st.result, head = headCard(views) + searchSettings(views);
    if (!res) return { search: head, detector: needRun('Kontrola detektoru'), sensitivity: needRun('Citlivost'), verified: null };
    const verified = viewOf(views).verified === res.detectorKey, chosen = res.top[st.selected] || null, shown = chosen || { ...res.base, text: [] };
    const holds = res.top.filter(c => c.label === 'holds').length, early = res.top.filter(c => c.label === 'early').length;
    const topHead = !res.top.length ? `žádná s N ≥ ${res.params.minN}` : holds || early ? `${holds} drží · ${early} předběžně · ${res.top.length - holds - early} na úrovni náhody` : 'žádná není lepší než náhoda';
    const s = res.search;
    const search = head + (verified ? '' : '<div class="obs-warning">Detektor zatím není ověřený v grafu. Než z čísel níž cokoli vyvodíš, porovnej 20 výskytů v záložce Kontrola detektoru se svým NT8.</div>')
      + `<div class="card"><h2>Konstelace</h2><p class="section-sub">${esc(topHead)}. Všechna R jsou průměr na jeden obchod.${s.threshold !== null ? ` Nejlepší z ${s.tested.toLocaleString('cs-CZ')} konstelací by na zamíchaných výsledcích měla sílu do ${n1(s.threshold)}${res.top.length ? `; nejsilnější skutečná má ${n1(Math.max(...res.top.map(c => c.power)))}` : ''}.` : ''}</p>${topTable(res)}</div>`
      + `<div class="card" id="rtDetail"><h2>${chosen ? `Detail konstelace ${st.selected + 1} ${pill(chosen)}` : 'Detail základu'}</h2><p class="section-sub">${esc(nameOf(shown))}${shown.text.length ? ' · ' + esc(shown.text.join(' + ')) : ''}${chosen ? ' · <a href="#" class="goto" data-rt="base">ukázat základ</a>' : res.top.length ? ' · konstelaci vybereš kliknutím na řádek tabulky' : ''}</p>${detailBody(shown)}</div>`;
    const detector = `<div class="card"><div class="hero-head"><span class="hero-title">Kontrola detektoru</span>${verified ? '<span class="pill info">ověřeno v grafu pro tohle nastavení</span>' : '<span class="pill warn">porovnej 20 výskytů s NT8</span>'}</div>
      <p class="statement">Časy jsou konec svíčky v Berlíně, stejně jako osa v NT8. Vidíš v grafu stejné M2, potvrzení a test? Výskyty jsou z posledního hledání (okno ${esc(res.params.winFrom)}–${esc(res.params.winTo)}, M2 nad zónou).</p>
      <div class="section-tools"><button class="btn" type="button" data-rt="rows">${st.lastRows ? 'Ukázat prvních 20' : 'Ukázat posledních 20'}</button>${verified ? '<button class="btn" type="button" data-rt="unverify">Zrušit ověření</button>' : '<button class="btn primary" type="button" data-rt="verify">Sedí, detektor je ověřený</button>'}</div>${checkTable(res)}</div>`;
    const sensitivity = `<div class="card"><div class="hero-head"><span class="hero-title">Co když se parametr trochu změní?</span><span class="muted">výsledek, který stojí na jednom přesném čísle, je podezřelý</span></div>
      <div class="table-scroll"><table class="items"><thead><tr><th>Parametr</th><th class="num">Návratů</th><th class="num">Základ N</th><th class="num">Základ na obchod</th><th class="num">1. konstelace N</th><th class="num">1. konstelace na obchod</th></tr></thead><tbody>${res.sensitivity.map(x => `<tr class="${x.current ? 'hl' : ''}"><td>${esc(x.label)}: <b>${esc(x.value)}</b>${x.current ? ' <span class="muted">(teď)</span>' : ''}</td><td class="num">${x.found}</td><td class="num">${x.base.n}</td>${rCell(x.base.mean)}<td class="num">${x.top ? x.top.n : '—'}</td>${x.top ? rCell(x.top.mean) : '<td class="num">—</td>'}</tr>`).join('')}</tbody></table></div>
      <p class="hint">Z posledního hledání, přes všechny dny dohromady (starší i novější). Základ = vstup A, jinak první z B / C / D, SL pod M2, cíl 1:2. R je průměr na jeden obchod.</p></div>`;
    return { search, detector, sensitivity, verified };
  }

  // Parametry v postranním panelu (#retestParams).
  function sidebar(views) {
    const p = paramsOf(views), v = viewOf(views), changed = Object.keys(PR.changed(v.params)).length;
    const field = f => {
      if (f.key === 'winFrom' || f.key === 'winTo') { if (p.window !== 'fixed') return ''; }
      if (f.key === 'openMinutes' && p.window !== 'open') return '';
      if (f.key === 'K' && p.m2Mode !== 'last') return '';
      const id = `rt-${f.key}`, attrs = `id="${id}" data-rt-param="${f.key}"`;
      const input = f.type === 'choice' ? `<select ${attrs}>${f.options.map(([k, l]) => `<option value="${k}"${k === p[f.key] ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>`
        : f.type === 'num' ? `<input type="number" ${attrs} min="${f.min}" max="${f.max}" step="${f.int ? 1 : 'any'}" value="${p[f.key]}">`
          : `<input type="${f.type}" ${attrs} value="${esc(p[f.key])}">`;
      return `<label class="rt-field" for="${id}"${f.hint ? ` title="${esc(f.hint)}"` : ''}><span>${esc(f.label)}${p[f.key] !== f.def ? ' <b class="rt-changed" title="Jiné než výchozí">●</b>' : ''}</span>${input}</label>`;
    };
    return `<span class="side-label">Parametry průchodu</span>${PR.GROUPS.map(([g, label], i) => `<details class="rt-group"${st.groups && st.groups[g] !== undefined ? (st.groups[g] ? ' open' : '') : i < 2 ? ' open' : ''} data-rt-group="${g}"><summary>${esc(label)}</summary>${PR.FIELDS.filter(f => f.group === g).map(field).join('')}</details>`).join('')}${archiveBox(views)}
      <button class="btn" type="button" data-rt="defaults"${changed ? '' : ' disabled'}>Výchozí hodnoty</button>`;
  }

  // Starší LTA úrovně z ručního XML archivu (jen čtení).
  function archiveBox(views, always) {
    if (!always && paramsOf(views).zoneSource === 'profile') return '';
    const line = (key, kind, label, pick) => {
      const file = views[key], a = st.archive && st.archive[kind], own = a && a.path === file ? a : null;
      return `<p class="hint" style="overflow-wrap:anywhere"><b>${label}:</b> ${file ? `${esc(file)}${own ? `<br>${own.error ? `<span class="error">${esc(own.error)}</span>` : own.files ? `${own.files} souborů, ${esc(czDate(own.from))} – ${esc(czDate(own.to))}` : 'Nejsou tu soubory typu Ludvik_NT8_14.9.2026.xml.'}` : ''}` : 'nevybráno'}</p>
      <button class="btn" type="button" data-rt="lta-pick" data-kind="${kind}">${file ? 'Změnit' : 'Vybrat'} ${pick}…</button>${file ? ` <button class="btn" type="button" data-rt="lta-off" data-kind="${kind}">Nepoužívat</button>` : ''}`;
    };
    return `<div class="rt-group"><span class="side-label">Starší LTA zóny</span>
      <p class="hint">Deník ukládá úrovně až od 1. 11. 2026. Starší dny se berou ze složky se zónami: XML soubory i ZIPy v ní, i v podsložkách (stačí dát nové soubory vedle ZIPu nebo do podsložky).</p>
      ${line('ltaArchiveDir', 'dir', 'Složka se zónami', 'složku')}${line('ltaArchiveZip', 'zip', 'ZIP mimo tu složku (nepovinné)', 'ZIP')}
      <p class="hint">Soubor platí celý svůj den a jen pro něj. Den bez souboru zóny té rodiny nemá. Má-li den soubor i záznam v deníku, platí soubor.</p></div>`;
  }

  // ------------------------------------------------------------- ovládání

  // kind = dir (složka XML) | zip
  const chooseArchive = (api, kind) => window.labAPI.ltaArchiveChoose(kind).then(file => (file ? setArchive(api, kind, file) : null));
  async function setArchive(api, kind, file) {
    const key = kind === 'zip' ? 'ltaArchiveZip' : 'ltaArchiveDir', old = api.views[key];
    api.setView(key, file || undefined);
    // Uložit hned: hlavní proces bere složku z views.json při plánu.
    const res = await window.labAPI.saveViews(api.views);
    if (!res || !res.ok) { st.error = (res && res.error) || 'Nastavení nejde uložit.'; api.setView(key, old); api.render(); return; }
    st.archive = await window.labAPI.ltaArchiveInfo();
    const tester = window.LabScreens.tester;
    if (tester) tester._state.archiveStale = true;   // data testeru se načtou až tlačítkem
    api.render();
    refresh(api);
  }

  function saveRetest(api, patch) {
    const next = PR.sanitizeView({ ...viewOf(api.views), ...patch });
    api.setView('retest', next || undefined);
  }

  // Otevře se první konstelace nad hranicí náhody; když žádná není, základ.
  const firstGood = res => res.top.findIndex(c => c.label !== 'chance');

  // Zjistí dny v exportu a vezme hotový výsledek z paměti (parametry + data).
  async function refresh(api) {
    const params = searchParams(api.views);
    const plan = await window.labAPI.retestPlan(params);
    if (PR.keyOf(params) !== PR.keyOf(searchParams(api.views))) return;
    st.plan = plan && plan.ok ? plan : { roots: [], files: 0 };
    st.error = plan && !plan.ok ? plan.error : null;
    st.paramsKey = plan && plan.key;
    if (plan && plan.result && plan.key !== st.key) { st.result = plan.result; st.key = plan.key; st.selected = firstGood(st.result); st.chart = null; }
    api.render();
  }

  async function run(api) {
    st.running = true; st.progress = null; st.error = null; st.note = null;
    api.render();
    const res = await window.labAPI.retestRun(searchParams(api.views));
    st.running = false;
    if (res && res.ok) { st.result = res.result; st.key = res.key; st.selected = firstGood(st.result); st.chart = null; }
    else if (res && res.cancelled) st.note = 'Výpočet byl zastaven.';
    else st.error = (res && res.error) || 'Průchod se nepovedl.';
    api.render();
    if (res && res.ok) refresh(api);   // parametry se během běhu mohly změnit
  }

  // Volá kostra při každém vykreslení; jednou připojí průběh a načte, co je k dispozici.
  function mount(api) {
    if (!window.labAPI || st.bound) return;
    st.bound = true;
    window.labAPI.onRetestProgress(p => { st.progress = p; const el = document.getElementById('rtProgress'); if (el) el.textContent = progressText(); });
    if (window.labAPI.ltaArchiveInfo) window.labAPI.ltaArchiveInfo().then(a => { st.archive = a; if (a) api.render(); });
    refresh(api);
  }

  async function exportCsv(api, kind) {
    const res = await window.labAPI.retestExport(st.key, kind);
    st.error = res && !res.ok && !res.cancelled ? res.error : null;
    st.note = res && res.ok ? `Uloženo: ${res.file}` : null;
    api.render();
  }

  function onClick(e, api) {
    const t = e.target.closest && e.target.closest('[data-rt],[data-rt-row],[data-rt-occ]');
    if (!t) return;
    if (t.dataset.rtOcc !== undefined) { showChart(api, Number(t.dataset.rtOcc), t.dataset.rtWhere || 'check'); return; }
    if (t.dataset.rtRow !== undefined) { st.selected = Number(t.dataset.rtRow); if (st.chart && st.chart.where === 'detail') st.chart = null; api.render(); const el = document.getElementById('rtDetail'); if (el) el.scrollIntoView({ block: 'start' }); return; }
    if (t.tagName === 'A') e.preventDefault();
    const act = t.dataset.rt;
    if (act === 'run') run(api);
    else if (act === 'lta-pick') chooseArchive(api, e.target.closest('[data-kind]').dataset.kind);
    else if (act === 'lta-off') setArchive(api, e.target.closest('[data-kind]').dataset.kind, null);
    else if (act === 'stop') window.labAPI.retestStop();
    else if (act === 'csv-occ') exportCsv(api, 'occurrences');
    else if (act === 'csv-top') exportCsv(api, 'constellations');
    else if (act === 'base') { st.selected = -1; if (st.chart && st.chart.where === 'detail') st.chart = null; api.render(); }
    else if (act === 'chart-close') { st.chart = null; api.render(); }
    else if (act === 'rows') { st.lastRows = !st.lastRows; api.render(); }
    else if (act === 'verify') { saveRetest(api, { verified: st.result.detectorKey }); api.render(); }
    else if (act === 'unverify') { saveRetest(api, { verified: undefined }); api.render(); }
    else if (act === 'defaults') { saveRetest(api, { params: {} }); api.render(); refresh(api); }
  }

  function onChange(e, api) {
    const key = e.target.dataset && e.target.dataset.rtParam;
    if (!key) return false;
    const next = { ...paramsOf(api.views), [key]: e.target.value };
    // Jiný instrument = jiná hodnota bodu micro kontraktu (poplatek v R).
    const point = key === 'root' && PR.MICRO_POINT[String(e.target.value).trim().toUpperCase()];
    if (point) next.pointValue = point;
    saveRetest(api, { params: next });
    api.render();
    refresh(api);
    return true;
  }

  // Víc parametrů najednou (předvolba testeru): jedno uložení = jedno načtení dat.
  function setParams(api, patch) {
    saveRetest(api, { params: { ...paramsOf(api.views), ...patch } });
    api.render();
    refresh(api);
  }

  function onToggle(e) {
    const g = e.target.dataset && e.target.dataset.rtGroup;
    if (g) st.groups = { ...(st.groups || {}), [g]: e.target.open };
  }

  window.LabScreens = window.LabScreens || {};
  window.LabScreens.retest = { title: 'M2 retest – průchod historií', question: 'Co by M2 na retestu volume zóny udělal na všech dnech v historii?', standalone: true, render, sidebar, mount, refresh, onClick, onChange, onToggle, setParams, _state: st, answerList, occChart, paramsOf, searchParams, archiveBox, chooseArchive, setArchive, tabParts, paramField, changedCount, SEARCH_KEYS, charts: { bars, histogram } };
})();
