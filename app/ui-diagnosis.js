'use strict';
// Obrazovka Diagnóza (docs/ZADANI_LAB_PRESTAVBA.md §2, od 0.5.204
// docs/ZADANI_LAB_SROZUMITELNOST.md). Jen vykresluje LabDiagnosis.computeDiagnosis –
// nic nepočítá. Karta = jedna otázka = malá tabulka skupin; každá částka v $ je
// součet obchodů, které jde pod kartou rozbalit (klik na řádek je zúží).

(function () {
  const DG = window.LabDiagnosis;
  const L = window.LabLabels;
  const G = window.LabGlossary;
  const { esc, pct, num, usd, signClass, czDate, shortDate, stateIcon, weeklyChart } = window.LabUI;

  // Znaménko až po zaokrouhlení – jinak „+0 R".
  const signedR = v => { if (v == null) return '—'; const x = Math.round(v * 100) / 100; return (x > 0 ? '+' : x < 0 ? '−' : '') + num(Math.abs(x)) + ' R'; };
  const plural = (n, one, few, many) => (n === 1 ? one : n >= 2 && n <= 4 ? few : many);
  const trades = n => `${n} ${plural(n, 'obchod', 'obchody', 'obchodů')}`;
  const NOTE_MAX = 70;
  const money = v => (v == null || !Number.isFinite(v) ? "—" : DG.money(v));

  // ------------------------------------------------------------- obchody

  function tradeRow(r, extra, group) {
    const note = DG.noteTextOf(r).replace(/\s+/g, ' ').trim();
    const short = note.length > NOTE_MAX ? note.slice(0, NOTE_MAX - 1) + '…' : note;
    const side = r.side ? `<span class="pill side ${esc(r.side)}">${esc(r.side)}</span>` : '—';
    const g = group != null ? ` data-dg-g="${esc(group)}"` : '';
    return `<tr${g}><td class="mono">${esc(czDate(r.date))}</td><td class="mono">${esc(r.entryTime || '—')}</td><td>${side}</td>
      <td>${esc(r.setupCode ? L.labelOf('SETUP', r.setupCode) : '—')}</td><td>${esc(r.result || '—')}</td>
      <td class="num ${signClass(r.pnlRaw)}">${esc(usd(r.pnlRaw, 1))}</td>${extra ? `<td class="num">${extra(r)}</td>` : ''}
      <td class="note" title="${esc(note)}">${esc(short)}</td></tr>`;
  }

  function tradesTable(records, extra) {
    if (!records.length) return '<p class="muted">Žádné obchody.</p>';
    const rows = records.map(r => tradeRow(r, extra)).join('');
    return `<div class="table-scroll"><table class="trade-list"><thead><tr><th>Datum</th><th>Čas</th><th>Směr</th><th>Setup</th><th>Výsledek</th><th class="num">P/L</th>${extra ? '<th class="num"></th>' : ''}<th>Poznámka</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  }

  function tradesDetails(records, label = 'Obchody', extra) {
    return `<details class="trades"><summary>${esc(label)} (${records.length}) ▾</summary>${tradesTable(records, extra)}</details>`;
  }

  // ------------------------------------------------------------- hlavička

  // Dlaždice: pod číslem jeden řádek, co znamená (§4); počty n jsou pod ním drobně.
  const TILE_MEANING = {
    'Obchodů': 'kolik obchodů s P/L je ve výběru',
    'P/L $': 'zisk / ztráta po odečtení poplatků',
    'z toho poplatky $': 'kolik stály komise a poplatky (v P/L už jsou)',
    'Win %': 'kolik obchodů skončilo na cíli z těch, které skončily na cíli nebo SL',
    'Průměrná výhra / ztráta': 'průměrný obchod na cíli / na SL, v R',
    'Win % potřebné na nulu': 'kolik obchodů musí skončit v zisku, aby ses při svých průměrech a poplatcích dostal na nulu',
    'Poplatek na obchod': 'kolik z rizika (1 R) sežerou poplatky jednoho obchodu'
  };
  const TILE_LABELS = Object.keys(TILE_MEANING);

  function tile(label, value, detail, cls = '') {
    return `<div class="sum-tile"><div class="sum-tile-label">${esc(label)}</div><div class="sum-tile-value ${cls}">${esc(value)}</div>
      <div class="sum-tile-note">${esc(TILE_MEANING[label])}</div>${detail ? `<div class="sum-tile-note dg-tile-n">${esc(detail)}</div>` : ''}</div>`;
  }

  function headerCard(res) {
    const h = res.header;
    const decided = h.targets + h.stops;
    const legacy = h.legacy ? `, z toho ${h.legacy} legacy (jen v $)` : '';
    return `<div class="card dg-header">
      <div class="dg-tiles">
        ${tile('Obchodů', String(h.n), `${h.days} ${plural(h.days, 'den', 'dny', 'dnů')}${legacy}`)}
        ${tile('P/L $', usd(h.pnl), '', signClass(h.pnl))}
        ${tile('z toho poplatky $', usd(-h.fees), trades(h.n))}
        ${tile('Win %', pct(h.winRate), `${h.targets} z ${decided}`)}
        ${tile('Průměrná výhra / ztráta', `${signedR(h.avgWinR)} / ${signedR(h.avgLossR)}`, `n ${h.winRN} / ${h.lossRN} obchodů s R`)}
        ${tile('Win % potřebné na nulu', pct(h.breakEvenWinRate), h.breakEvenWinRate == null ? 'chybí R nebo poplatek v R' : '')}
        ${tile('Poplatek na obchod', h.feeR == null ? '—' : `${num(Math.round(h.feeR * 100) / 100)} R`, `n ${h.feeN} obchodů s cenou SL a známým tickem`)}
      </div>
      <div class="sub-title">P/L po týdnech</div>
      ${weeklyChart([{ label: 'P/L', weeks: res.weekly }])}
    </div>`;
  }

  // ------------------------------------------------------------- 2.4 vstup, SL nebo cíl

  function line(label, state, text, missing, details) {
    return `<div class="dg-line">${stateIcon(state)}<b>${esc(label)}</b>
      <div class="dg-line-body">${state === 'na' ? `<span class="muted">Zatím nejde — chybí ${esc(missing)}.</span>` : `<span>${state === 'weak' ? 'Předběžně: ' : ''}${esc(text)}</span>`}${details || ''}</div></div>`;
  }

  function entryCard(res, U) {
    const e = res.entrySlTarget;
    const lack = n => Math.max(0, DG.GREY - n);
    const en = e.entry, sl = e.sl, tg = e.target;
    const entryText = `Z ${en.n} ztrát s naměřeným MFE se ${en.noRun} nepohnulo do zisku víc než ${U.d(e.noRunTicks)} (${en.zero} vůbec). Na 1R došlo ${en.oneR}${en.oneRN !== en.n ? ` (z ${en.oneRN} s cenou SL)` : ''}.`;
    const slText = `90 % ziskových obchodů šlo proti nejvýš ${U.d(sl.p90)}, tvůj medián SL je ${U.d(sl.medianSl)} (n ${sl.n} ziskových s naměřeným MAE).`;
    const tgText = `Po targetu cena v mediánu pokračovala ${U.d(tg.p50)}, u ${tg.oneR} z ${tg.oneRN} obchodů ještě o 1R a víc.`;
    const mfeCol = r => `MFE ${U.d(r.mfeMeasured)}`;
    return `<div class="card dg-entry">
      <div class="sum-head"><span class="sum-title">Vstup, SL nebo cíl?</span><span class="muted sum-sub">čísla ze stejných výpočtů jako Pokročilé → SL a TP</span></div>
      ${line('Vstup', en.state, entryText, `${lack(en.n)} stopnutých obchodů s naměřeným MFE do ${DG.GREY} (je ${en.n} z ${en.stopped})`,
        tradesDetails(en.records.noRun, `Nerozjeté ztráty (MFE ≤ ${U.d(e.noRunTicks)})`, mfeCol) + tradesDetails(en.records.oneR, 'Ztráty, které došly na 1R', mfeCol))}
      ${line('SL', sl.state, slText, `${lack(sl.n)} ziskových obchodů s naměřeným MAE do ${DG.GREY} (je ${sl.n} z ${sl.winners})`,
        tradesDetails(sl.records, 'Ziskové obchody s MAE', r => `MAE ${U.d(r.maeMeasured)} · SL ${U.d(r.slTicks)}`))}
      ${line('Cíl', tg.state, tgText, `${lack(tg.n)} obchodů na targetu se zapsaným pohybem po výstupu do ${DG.GREY} (je ${tg.n} z ${tg.targets})`,
        tradesDetails(tg.records.oneR, 'Pokračovaly o 1R a víc', r => `${U.d(r.postExitFavorableTicks, { signed: true })} · SL ${U.d(r.slTicks)}`))}
    </div>`;
  }

  // ------------------------------------------------------------- karta srovnání (§2)

  // Sloupce tabulky karty – každý pojem je ve slovníčku (LabGlossary).
  const TABLE_HEADERS = ['Skupina', 'Obchodů', 'Targetů', 'P/L celkem', 'Průměr na obchod'];
  const gloss = term => esc((G.find(term) || {}).text || '');

  // Lišta od nuly: zisk doprava zeleně, ztráta doleva červeně, stejné měřítko v celé kartě.
  function zeroBar(v, max) {
    if (v == null || !max) return '<div class="dg-zbar"><span></span><span></span></div>';
    const w = (Math.abs(v) / max * 100).toFixed(1);
    return `<div class="dg-zbar"><span>${v < 0 ? `<i class="neg" style="width:${w}%"></i>` : ''}</span><span>${v > 0 ? `<i class="pos" style="width:${w}%"></i>` : ''}</span></div>`;
  }

  function groupRows(c) {
    const max = Math.max(0, ...c.groups.filter(g => g.n).map(g => Math.abs(g.avg)));
    return c.groups.map(g => {
      const unknown = g.kind === 'unknown';
      const count = c.unit === 'day' && g.n ? `${g.days} ${plural(g.days, 'den', 'dny', 'dnů')} · ${g.n}` : String(g.n);
      const cells = g.n
        ? `<td class="num">${esc(count)}</td><td class="num">${esc(pct(g.targetPct))}</td><td class="num ${signClass(g.pnl)}">${esc(money(g.pnl))}</td>
           <td class="num ${signClass(g.avg)}">${esc(money(g.avg))}</td><td class="dg-barcell">${zeroBar(g.avg, max)}</td>`
        : '<td class="num">0</td><td class="num">—</td><td class="num">—</td><td class="num">—</td><td></td>';
      const cls = [unknown ? 'is-unknown' : '', g.n && g.n < DG.GREY ? 'is-small' : ''].filter(Boolean).join(' ');
      const clickable = g.n ? ` data-dg-row="${esc(g.key)}" title="Klikni: pod kartou jen obchody této skupiny"` : '';
      return `<tr class="dg-row ${cls}"${clickable}><td>${esc(g.label)}${unknown ? ' <span class="muted">(do vět nevstupuje)</span>' : ''}</td>${cells}</tr>`;
    }).join('');
  }

  function cardTable(c) {
    return `<div class="table-scroll"><table class="dg-table"><thead><tr><th title="${gloss('Skupina')}">${c.special ? 'Obchody' : 'Skupina'}</th>
      <th class="num" title="${gloss('n')}">Obchodů</th>
      <th class="num" title="${gloss('Targetů %')}">Targetů</th>
      <th class="num" title="${gloss('P/L')}">P/L celkem</th>
      <th class="num" title="${gloss('Průměr na obchod')}">Průměr na obchod</th>
      <th class="dg-barhead" title="${gloss('Průměr na obchod')}">← ztráta · zisk →</th></tr></thead>
      <tbody>${groupRows(c)}</tbody></table></div>`;
  }

  // Obchody karty; každý řádek nese skupinu, ať jde filtrovat klikem na řádek tabulky.
  function cardTrades(c) {
    const list = c.groups.flatMap(g => g.records.map(r => [g.key, r]));
    if (!list.length) return '';
    const rows = list.map(([key, r]) => tradeRow(r, null, key)).join('');
    return `<details class="trades dg-trades"><summary>Obchody (${list.length})<span class="dg-sel"></span> ▾</summary>
      <div class="table-scroll"><table class="trade-list"><thead><tr><th>Datum</th><th>Čas</th><th>Směr</th><th>Setup</th><th>Výsledek</th><th class="num">P/L</th><th>Poznámka</th></tr></thead><tbody>${rows}</tbody></table></div></details>`;
  }

  // Hlavní číslo karty v seznamu: nejhorší skupina pod „Kde ztrácím", nejlepší pod „Co funguje".
  function headline(c, list) {
    if (list === 'loss' && c.worst) return `<div class="dg-headline neg">nejhorší skupina: ${esc(c.worst.label)} ${esc(money(c.worst.pnl))}</div>`;
    if (list === 'gain' && c.best) return `<div class="dg-headline pos">nejlepší skupina: ${esc(c.best.label)} ${esc(money(c.best.pnl))}</div>`;
    return '';
  }

  function card(c, list) {
    const warnings = c.warnings.map(w => `<p class="dg-warn">⚠ ${esc(w.text)}</p>`).join('');
    const grey = c.ranked ? '' : ' is-grey';
    return `<div class="card dg-card is-${esc(c.state)}${grey}" data-dg-card="${esc(c.key)}">
      <div class="dg-head">${stateIcon(c.state)}<span class="dg-question">${esc(c.question)}</span>
        <details class="dg-help"><summary title="Jak číst tuto kartu">?</summary><div class="dg-help-body">${esc(c.help)}</div></details></div>
      ${headline(c, list)}
      <p class="dg-explain">${esc(c.explain)}</p>
      ${cardTable(c)}
      <p class="dg-text">${esc(c.sentence)}</p>
      ${warnings}
      ${cardTrades(c)}
    </div>`;
  }

  function allComparisons(res, views) {
    const open = window.LabViews.isOpen(views, 'diagnosis', 'all') ? ' open' : '';
    const grey = res.comparisons.filter(c => !c.ranked).length;
    return `<details class="card section dg-all" data-section="all" data-screen="diagnosis"${open}><summary><span class="section-title">Zobrazit všechna srovnání</span>
      <span class="section-headline">${res.comparisons.length} otázek · ${grey} zešedlých nemá skupinu s aspoň ${DG.GREY} obchody · nevyplněno je vždy vlastní řádek</span></summary>
      <div class="section-body"><div class="dg-grid">${res.comparisons.map(c => card(c)).join('')}</div></div></details>`;
  }

  // ------------------------------------------------------------- obrazovka

  function render(ctx) {
    const res = DG.computeDiagnosis(ctx.records, ctx.options, { words: DG.wordsOf(ctx.views) });
    if (!res.header.n) return '<div class="card empty-state">Ve výběru nejsou žádné obchody s P/L.</div>';
    const loss = res.lists.loss.length
      ? `<div class="dg-grid">${res.lists.loss.map(c => card(c, 'loss')).join('')}</div>`
      : `<p class="muted">Žádná skupina s aspoň ${DG.GREY} obchody není v mínusu.</p>`;
    const gain = res.lists.gain.length
      ? `<div class="dg-grid">${res.lists.gain.map(c => card(c, 'gain')).join('')}</div>`
      : `<p class="muted">Žádná skupina s aspoň ${DG.GREY} obchody není v plusu výrazně nad zbytkem.</p>`;
    const notes = [];
    if (res.base.missingPnl) notes.push(`${res.base.missingPnl} obchodů bez pnlRaw nevstupuje`);
    if (ctx.views.setupCode) notes.push('je zapnutý filtr setupu – pořadí v dni a dny počítají jen vybraný setup');
    return `${window.LabUI.howTo('diagnosis', ctx.views)}
      ${headerCard(res)}
      ${entryCard(res, window.LabUnits.of(ctx.units))}
      <h2 class="dg-h2">Kde ztrácím</h2>
      <p class="section-sub">Otázky, kde má některá skupina s aspoň ${DG.GREY} obchody P/L v mínusu – od nejhorší. Nevyplněno do řazení nevstupuje.</p>
      ${loss}
      <h2 class="dg-h2">Co funguje</h2>
      <p class="section-sub">Otázky, kde je nejlepší skupina (aspoň ${DG.GREY} obchodů) v plusu a na obchod dává aspoň o polovinu víc než zbytek.</p>
      ${gain}
      ${allComparisons(res, ctx.views)}
      ${notes.length ? `<p class="muted" style="font-size:12px">${esc(notes.join(' · '))}</p>` : ''}`;
  }

  // Klik na řádek tabulky karty: pod kartou jen obchody té skupiny (znovu = všechny).
  function onClick(e) {
    const row = e.target.closest && e.target.closest('tr[data-dg-row]');
    if (!row) return false;
    const cardEl = row.closest('[data-dg-card]');
    if (!cardEl) return false;
    const key = cardEl.dataset.dgSel === row.dataset.dgRow ? '' : row.dataset.dgRow;
    if (key) cardEl.dataset.dgSel = key; else delete cardEl.dataset.dgSel;
    cardEl.querySelectorAll('tr[data-dg-row]').forEach(tr => tr.classList.toggle('selected', tr.dataset.dgRow === key));
    let shown = 0;
    cardEl.querySelectorAll('tr[data-dg-g]').forEach(tr => {
      const on = !key || tr.dataset.dgG === key;
      tr.hidden = !on;
      if (on) shown++;
    });
    const sel = cardEl.querySelector('.dg-sel');
    const name = row.cells[0].textContent.replace('(do vět nevstupuje)', '').trim();
    if (sel) sel.textContent = key ? ` – jen „${name}" (${shown})` : '';
    const det = cardEl.querySelector('details.dg-trades');
    if (det && key) det.open = true;
    return true;
  }

  function scope(ctx) {
    const b = DG.baseOf(ctx.records, ctx.options);
    return { n: b.trades.length, note: `obchodů za ${b.days} ${plural(b.days, 'den', 'dny', 'dnů')}${b.legacy ? `, z toho ${b.legacy} legacy (jen v $)` : ''}` };
  }

  window.LabDiagnosisUI = { tradesTable, tradesDetails, shortDate, card, TILE_LABELS, TABLE_HEADERS };
  window.LabScreens = window.LabScreens || {};
  window.LabScreens.diagnosis = { title: 'Diagnóza', question: 'Kde ztrácím a kde vydělávám', render, scope, onClick };
})();
