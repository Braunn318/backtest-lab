'use strict';
// Tab „Strategie“ (docs/zadani-log/ZADANI_LAB_STRATEGY_TESTER.md, od 0.5.217 i dřívější M2 retest).
// Nahoře kompaktní nastavení (lišta skupin: data, M2, signál z podmínek, SL a cíl, filtry, náklady), pod ním výsledky v záložkách.
// Data (detektor M2 a kandidáti signálu) se načtou jednou ve workeru; signál, filtry a rozsahy přepočítá hlavní
// proces hned (LabStrategyTester.run). Hledání kombinací, citlivost a kontrolu detektoru dává ui-retest.js (tabParts).

(function () {
  const UI = window.LabUI, ST = window.LabStrategyTester, ZC = window.LabZoneChart, RD = window.LabRetestDetect;
  const { esc, czDate } = UI;

  const st = { tab: 'result', group: 'signal', key: null, info: null, loading: false, progress: null, error: null, result: null, runKey: null, bound: false, chart: null, zones: null, zoom: 1 };

  // ------------------------------------------------------------- formát

  const r2 = v => (v === null || v === undefined || Number.isNaN(v) ? '—' : (Math.round(v * 100) > 0 ? '+' : Math.round(v * 100) < 0 ? '−' : '') + Math.abs(v).toFixed(2).replace('.', ',') + ' R');
  const n1 = v => (v === null || v === undefined ? '—' : v.toFixed(2).replace('.', ','));
  const pct = v => (v === null || v === undefined ? '—' : Math.round(v * 100) + ' %');
  const cls = v => (v > 0.005 ? 'pos' : v < -0.005 ? 'neg' : '');
  const rCell = v => `<td class="num ${cls(v)}">${r2(v)}</td>`;
  const price = v => (v === null || v === undefined ? '—' : v.toFixed(2).replace('.', ','));
  const num = v => String(v).replace('.', ',');
  const VERDICT = { holds: ['info', 'drží'], weak: ['warn', 'slabé'], fails: ['na', 'náhoda'], loss: ['na', 'nedrží'], few: ['na', 'málo obchodů'] };

  // ------------------------------------------------------------- konfigurace

  const R = () => window.LabScreens.retest;
  const retestParams = views => R().paramsOf(views);
  // Parametry jen pro hledání kombinací data testeru nemění (jinak by se kvůli nim načítalo znovu).
  const SEARCH_ONLY = ['s2MaxPoints', 's1MaxPoints', 'minDelta', 'minN', 'perms'];
  const dataBase = views => { const p = { ...retestParams(views) }, d = window.LabRetestParams.DEFAULTS; for (const k of SEARCH_ONLY) p[k] = d[k]; return p; };
  // Nastavení uložené s S2 (do 0.5.212) si vezme svůj strop z M2 retestu.
  const cfgOf = views => { const c = views && views.tester; return ST.clean(c && c.stop === 'S2' ? { ...c, ex: { slMax: retestParams(views).s2MaxPoints } } : c); };
  const dataParams = views => ST.dataParams(dataBase(views), cfgOf(views));
  // Okno hledání kombinací: jedny zapnuté obchodní hodiny pro všechny obchody, jinak načtené hodiny dne.
  function searchWindow(views) {
    const cfg = cfgOf(views), t = cfg.filters.filter(x => x.on && x.type === 'time' && x.scope === 'all');
    return t.length === 1 && t[0].to > t[0].from ? { from: t[0].from, to: t[0].to } : { from: cfg.hours.from, to: cfg.hours.to };
  }
  function save(api, cfg) { api.setView('tester', cfg); }

  // ------------------------------------------------------------- pole

  // Číselné pole: hodnota, nebo rozsah od–do–krok (přepínač ↔).
  function numField(f, v, path) {
    const range = ST.isRange(v), id = `st-${path.join('-')}`;
    const inp = (part, val) => `<input type="number" data-st="${path.join('|')}|${part}" min="${f.min}" max="${f.max}" step="${f.int ? 1 : 'any'}" value="${val}"${part !== 'v' ? ` title="${part === 'from' ? 'od' : part === 'to' ? 'do' : 'krok'}"` : ''}>`;
    const body = range ? `<span class="st-range">${inp('from', v.from)}<span>až</span>${inp('to', v.to)}<span>krok</span>${inp('step', v.step)}</span>` : inp('v', v);
    return `<label class="st-field" for="${id}"${f.hint ? ` title="${esc(f.hint)}"` : ''}><span class="st-label">${esc(f.label)} <a href="#" class="goto st-toggle" data-st-range="${path.join('|')}" title="${range ? 'Zpět na jednu hodnotu' : 'Projít víc hodnot (rozsah)'}">${range ? 'jedna hodnota' : 'rozsah'}</a></span>${body}</label>`;
  }
  function choiceField(f, v, path, options) {
    return `<label class="st-field"><span class="st-label">${esc(f.label)}</span><select data-st="${path.join('|')}|v">${(options || f.options).map(([k, l]) => `<option value="${esc(k)}"${String(k) === String(v) ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></label>`;
  }
  function field(f, v, path, x) {
    if (f.type === 'num') return numField(f, v, path);
    if (f.type === 'choice') return choiceField(f, v, path);
    if (f.type === 'multi') return `<div class="st-field wide"${f.hint ? ` title="${esc(f.hint)}"` : ''}><span class="st-label">${esc(f.label)}</span><div class="st-multi">${f.options.map(([k, l]) => `<label><input type="checkbox" data-st="${path.join('|')}|m" data-key="${esc(k)}"${v.includes(k) ? ' checked' : ''}> ${esc(l)}</label>`).join('')}</div></div>`;
    if (f.type === 'bucket') return choiceField(f, v, path, ST.bucketsOf(x.dim).map((b, i) => [i, b]));
    if (f.type === 'time') return `<label class="st-field"><span class="st-label">${esc(f.label)}</span><input type="time" data-st="${path.join('|')}|v" value="${esc(v)}"></label>`;
    return '';
  }

  // ------------------------------------------------------------- nastavení (levý sloupec)

  // Skupina nastavení: záložka v liště nad volbami, vidět jsou volby jen vybrané skupiny (Adam 22. 12.: kompaktní menu přímo nad volbami).
  const group = (id, title, note, body) => ({ id, title, note, body });
  function settings(views, cfg) {
    const gs = [dataGroup(views), m2Group(views), signalGroup(views, cfg), exitGroup(views, cfg), riskGroup(cfg), filterCard(cfg, views), costsGroup(views)];
    const cur = gs.find(g => g.id === st.group) || gs[2];
    const bar = gs.map(g => `<button type="button" class="sg-gtab${g.id === cur.id ? ' active' : ''}" data-st-gtab="${g.id}">${esc(g.title)}${g.note ? ` <span class="muted">${g.note}</span>` : ''}</button>`).join('');
    return `<div class="sg-panel"><div class="sg-bar">${bar}${statusLine(views)}</div>${st.error ? `<div class="error">${esc(st.error)}</div>` : ''}<div class="sg-body">${cur.body}</div></div>`;
  }
  // Data se načítají jen tlačítkem (Adam 22. 12.: „až potvrdím, že jsem vybral, co chci testovat, to teprve načetlo“).
  // stale = nastavení dat se od načtení změnilo; výsledek se pak nepřepočítává, dokud se data nenačtou znovu.
  const isStale = views => !!st.key && !st.loading && (JSON.stringify(dataParams(views)) !== st.loadedWant || !!st.archiveStale);
  function statusLine(views) {
    const i = st.info, stale = views && isStale(views), prog = st.progress ? ` (${st.progress.phase === 'read' ? 'čtu dny' : 'hledám M2'} ${st.progress.done} / ${st.progress.total})` : '';
    const line = st.loading ? `Načítám data${prog}…` : i ? `${esc(i.coverage.root)} · ${i.coverage.days} dnů ${esc(czDate(i.coverage.from))} – ${esc(czDate(i.coverage.to))} · ${i.occurrences} návratů k M2` : 'Data zatím nejsou načtená.';
    const btn = st.loading ? '<button class="btn sg-small" type="button" data-st-act="stop">Zastavit</button>'
      : !i || stale ? `<button class="btn primary sg-small" type="button" data-st-act="load">${i ? 'Načíst podle nastavení' : 'Načíst a spočítat'}</button>`
      : '<button class="btn sg-small" type="button" data-st-act="load">Načíst data znovu</button>';
    const note = stale ? '<b>Nastavení dat se změnilo, výsledek platí pro předchozí načtení.</b> ' : !i && !st.loading ? '<b>Vyber, co chceš testovat, a pak načti.</b> ' : '';
    return `<span class="sg-status"><span class="muted">${note}${line}</span>${btn}</span>`;
  }
  const rtFields = (views, keys) => keys.map(k => R().paramField(views, k)).join('');

  function dataGroup(views) {
    const p = retestParams(views), h = cfgOf(views).hours;
    const hour = (k, label) => `<label class="st-field"><span class="st-label">${label}</span><input type="time" data-st="hours|${k}|v" value="${esc(h[k])}"></label>`;
    return group('data', 'Data', `${esc(p.root)} · ${esc(h.from)}–${esc(h.to)}`, `<div class="st-grid">${rtFields(views, ['root', 'side', 'from', 'to'])}${hour('from', 'Načíst den od (Berlín)')}${hour('to', 'Načíst den do (Berlín)')}${rtFields(views, ['splitPct', 'maxNullPct', 'maxEstPct'])}</div>
      <p class="hint">V načtené části dne se hledají M2 i signály a na jejím konci se otevřený obchod zavře. Kdy opravdu obchoduješ, určuje filtr Obchodní hodiny. Změna v téhle skupině načte data znovu (asi minutu). Čas potvrdíš Enterem nebo kliknutím jinam.</p>
      ${R().archiveBox ? `<details class="sg-sub"><summary>Starší LTA zóny (složka se zónami)</summary>${R().archiveBox(views, true)}</details>` : ''}`);
  }

  function m2Group(views) {
    return group('m2', 'M2 a hladiny', '', `<div class="st-grid">${rtFields(views, ['m2Mode', 'K', 'prevDays', 'vaPct', 'hvnK', 'hvnSmooth', 'lvnK', 'ltaWidth'])}</div>
      <p class="hint">M2 tady nepotřebuje zónu, hladiny u M2 přidáš filtrem Hladiny u M2. Když jedna svíčka otestuje víc M2 najednou, počítá se jeden obchod (podle nejnovější M2, u které signál platí). Změna načte data znovu.</p>
      <button class="btn" type="button" data-rt="defaults"${R().changedCount(views) ? '' : ' disabled'}>Výchozí hodnoty M2, dat a nákladů</button>`);
  }

  function signalGroup(views, cfg) {
    const s = ST.strategyOf(cfg.strategy), preset = ST.presetOf(cfg.sp, cfg.ex);
    const fields = s.params.filter(f => ST.spActive(cfg.sp, f.key)).map(f => field(f, cfg.sp[f.key], ['sp', f.key])).join('');
    const presets = `<label class="st-field wide"><span class="st-label">Předvolba (dřívější vstupy M2 retestu)</span><select data-st-preset>${preset ? '' : '<option value="" selected>vlastní podmínky</option>'}${ST.PRESETS.map(x => `<option value="${x.key}"${preset && preset.key === x.key ? ' selected' : ''}>${esc(x.label)}</option>`).join('')}</select></label>`;
    return group('signal', 'Signál', esc(preset ? preset.label.split(':')[0] : 'vlastní'), `<div class="st-grid">${presets}${fields}</div>
      ${cfg.sp.where === 'test' && (cfg.sp.pattern === 'ib' || cfg.sp.pattern === 'ibc') ? '<p class="hint"><b>Break IB nikdy není testovací svíčka: s „jen testovací svíčka“ nevznikne žádný signál.</b></p>' : ''}${cfg.sp.pattern === 'edge' ? `<div class="st-grid">${rtFields(views, ['edgeOff', 'testTicks', 'limitFill'])}</div>` : `<div class="st-grid">${rtFields(views, ['signalRule', ...(cfg.sp.pattern !== 'ib' && cfg.sp.fill === 'rule' ? ['limitOffset', 'limitFill'] : [])])}</div>`}
      <p class="hint">${esc(s.desc)} U čísel můžeš přepnout na rozsah, tester pak projde všechny hodnoty (záložka Rozsahy).</p>`);
  }

  function exitGroup(views, cfg) {
    const exit = keys => ST.EXIT.filter(f => keys.includes(f.key) && ST.exitActive(cfg, f.key)).map(f => field(f, cfg.ex[f.key], ['ex', f.key])).join('');
    const { slMin, slMax } = cfg.ex, clash = !ST.isRange(slMin) && !ST.isRange(slMax) && slMax > 0 && slMin > slMax;
    return group('exit', 'SL a cíl', '', `<div class="st-grid">${choiceField({ label: 'Stop loss' }, cfg.stop, ['stop'], ST.STOPS)}${exit(['slLevels', 'slFix', 'slOff', 'slMin', 'slMax'])}${cfg.ex.day === 'kulda' ? '' : choiceField({ label: 'Cíl' }, cfg.target, ['target'], ST.TARGETS)}${exit(['tr', 'day', 'm2From', 'm2Src', 'euFrom', 'asiaFrom', 'tr1', 'tr2', 'dayMax'])}${rtFields(views, ['minRiskTicks'])}</div>
      ${clash ? '<p class="hint"><b>SL nejmíň je větší než SL nejvýš, platí SL nejvýš.</b></p>' : ''}${cfg.stop === 'S3' && cfg.sp.pattern === 'edge' ? '<p class="hint"><b>Limit na hranu M2 se naplní uvnitř testovací svíčky, SL pod její low proto nejde.</b></p>' : ''}`);
  }

  // Risk management dne (stejná pravidla jako Co kdyby), počítá se nad obchody po filtrech.
  function riskGroup(cfg) {
    const on = ST.RISK.filter(f => f.key !== 'one' && (ST.isRange(cfg.risk[f.key]) || cfg.risk[f.key] > 0)).length + (cfg.risk.one === 'yes' ? 1 : 0);
    return group('risk', 'Risk', on ? String(on) : '', `<div class="st-grid">${ST.RISK.map(f => field(f, cfg.risk[f.key], ['risk', f.key])).join('')}</div>
      <p class="hint">0 = pravidlo se nepoužívá. R je výsledek obchodu v R (součet za den). Pravidlo zabere po zavření obchodu, další vstupy ten den už nejsou; obchod otevřený dřív doběhne. Platí po filtrech.</p>`);
  }

  function costsGroup(views) {
    return group('costs', 'Náklady', '', `<div class="st-grid">${rtFields(views, ['slipTicks', 'slSlipTicks', 'feeUsd', 'pointValue'])}</div><p class="hint">Změna načte data znovu.</p>`);
  }

  // Kolik obchodů filtr sám pustí a kolik dnů jeho hladinu vůbec má – ať je u nuly hned vidět proč.
  function filterNote(x, i, views) {
    const res = st.result, parts = [];
    if (x.type === 'level' && st.info && ST.levelOf(x.level)[2] === 'LTA') {
      const d = st.info.ltaDays[x.level];
      parts.push(d ? `Tahle úroveň je v datech ${d.days} z ${st.info.coverage.days} dnů (${esc(czDate(d.from))} – ${esc(czDate(d.to))}), jiné dny filtr vyřadí.` : `Tahle úroveň v načtených datech není v žádném dni.${views.ltaArchiveDir || views.ltaArchiveZip ? '' : ' Starší zóny přidáš ve skupině Data.'}`);
    }
    if (x.type === 'time' && st.info && (x.from < st.info.hours.from || x.to > st.info.hours.to)) parts.push(`Data jsou načtená jen od ${esc(st.info.hours.from)} do ${esc(st.info.hours.to)}. Rozšíříš je ve skupině Data.`);
    const s = res && res.ok && res.steps.find(z => z.i === i);
    if (s) parts.push(`${s.alone.all.n ? '' : '<b>'}Sám pustí ${s.alone.all.n} z ${res.baseStats.all.n} obchodů.${s.alone.all.n ? '' : '</b>'}`);
    return parts.length ? `<p class="hint">${parts.join(' ')}</p>` : '';
  }

  function filterCard(cfg, views) {
    const rows = cfg.filters.map((x, i) => {
      const def = ST.filterOf(x.type);
      const fields = def.fields.filter(f => ST.fieldActive({ ...x, on: true }, f.key)).map(f => field(f, x[f.key], ['f', i, f.key], x)).join('');
      return `<div class="st-filter${x.on ? '' : ' off'}"><div class="st-filter-head">
          <label class="st-on"><input type="checkbox" data-st="f|${i}|on|v"${x.on ? ' checked' : ''}> <b>${esc(def.label)}</b></label>
          <select data-st="f|${i}|scope|v" title="Na které obchody filtr platí">${ST.SCOPES.map(([k, l]) => `<option value="${k}"${k === x.scope ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>
          <span class="muted st-ftext">${esc(ST.filterText(x))}</span>
          <a href="#" class="goto" data-st-act="remove" data-i="${i}">odebrat</a></div>
        <div class="st-grid">${fields}</div>${filterNote(x, i, views)}</div>`;
    }).join('');
    return group('filters', 'Filtry', `${cfg.filters.filter(x => x.on).length}`, `<p class="hint">Obchod projde, jen když splní všechny zapnuté filtry; z víc obchodních hodin stačí jedny.</p>
      ${rows || '<p class="muted">Zatím žádný filtr, výsledek je signál bez filtrů.</p>'}
      <select data-st-add title="Přidat filtr"><option value="">+ Přidat filtr</option>${ST.FILTERS.map(f => `<option value="${f.type}">${esc(f.label)}</option>`).join('')}</select>`);
  }

  // ------------------------------------------------------------- data

  // Záložka Data: rozdělení historie a co je za které období k dispozici.
  function dataTab() {
    const i = st.info;
    if (!i) return '<div class="card"><p class="muted">Data zatím nejsou načtená.</p></div>';
    return `<div class="card"><div class="hero-head"><span class="hero-title">Data a pokrytí</span></div><p class="hint">Historie je rozdělená podle data na dvě části: <b>starší dny</b> ${esc(periodOf('is'))} (${i.split.isDays} dnů) a <b>novější dny</b> ${esc(periodOf('oos'))} (${i.split.oosDays} dnů). Dobré nastavení má vydělávat v obou.</p>${coverageTable(i)}</div>`;
  }

  // Která data a zóny jsou k dispozici za které období.
  function coverageTable(i) {
    const gap = ([a, b, n]) => (n === 1 ? czDate(a) : `${czDate(a)} – ${czDate(b)} (${n} dnů)`);
    const row = (label, c) => {
      const big = c.gaps.filter(g => g[2] >= 3), small = c.gaps.filter(g => g[2] < 3), n = small.reduce((s, g) => s + g[2], 0);
      const text = [...big.map(gap), n ? `${big.length ? 'k tomu ' : ''}${n === 1 ? '1 jednotlivý den' : n < 5 ? `${n} jednotlivé dny` : `${n} jednotlivých dnů`}` : ''].filter(Boolean).join(', ');
      return `<tr><td>${esc(label)}</td><td>${esc(czDate(c.from))} – ${esc(czDate(c.to))}</td><td class="num">${c.days} z ${i.coverage.days}</td><td style="white-space:normal"${c.gaps.length ? ` title="${esc(c.gaps.map(gap).join(', '))}"` : ''}>${esc(text || 'nic')}</td></tr>`;
    };
    const lta = ST.KINDS.filter(k => k.startsWith('lta:') && i.ltaDays[k]).map(k => row(ST.KIND_LABEL[k], i.ltaDays[k])).join('');
    const none = ST.KINDS.filter(k => k.startsWith('lta:') && k !== 'lta:jiné' && !i.ltaDays[k]).map(k => ST.KIND_LABEL[k]);
    return `<h3>Co je k dispozici</h3><div class="table-scroll"><table class="items"><thead><tr><th>Data</th><th>Období</th><th class="num">Dnů</th><th>Uvnitř období chybí</th></tr></thead><tbody>${row('Svíčky, objem, delta', i.coverage.bars)}${row('HVN, LVN, VPOC, VA (počítá Lab z objemu)', { ...i.coverage.bars, gaps: [] })}${lta}</tbody></table></div>
      <p class="hint">U svíček chybí i svátky${i.coverage.excluded.length ? ` a ${i.coverage.excluded.length} dnů, které tester vynechal, protože v nich chybí svíčky nebo delta (<span title="${esc(i.coverage.excluded.map(x => `${czDate(x.day)}: ${x.reason}`).join('\n'))}" style="text-decoration:underline dotted;cursor:help">seznam po najetí myší</span>)` : ''}. Zóny se počítají jen ve dnech, pro které jsou svíčky.${none.length ? ` Úplně chybí: ${esc(none.join(', '))}.` : ''} Den bez zóny filtrem ani SL za touhle zónou neprojde, porovnávej proto jen stejné období.</p>${Object.keys(i.coverage.same || {}).length ? `<p class="hint">Bez XML souboru dne jsou v deníku stejné zóny jako předchozí den (nezměněné vydání, nebo si NT8 nový soubor nestáhl): ${Object.entries(i.coverage.same).map(([k, v]) => `${k === 'NS_LTL' ? 'NS / LTL' : k} ${v.map(czDate).join(', ')}`).map(esc).join('; ')}. Pomůže XML archiv za tyto dny.</p>` : ''}`;
  }

  // ------------------------------------------------------------- zóny v grafu

  // Přepínače druhů hladin, které v daném dni jsou.
  // locked = druhy, které používá SL nebo filtr: v grafu obchodu jsou vždy.
  function legend(levels, show, locked = []) {
    const n = {};
    for (const z of levels) n[z.kind] = (n[z.kind] || 0) + 1;
    return `<div class="zc-legend">${ST.KINDS.filter(k => n[k]).map(k => `<label class="zc-${ZC.cls(k)}"${locked.includes(k) ? ' title="Používá ji SL nebo filtr, v grafu obchodu zůstává."' : ''}><input type="checkbox" data-st="show|m" data-key="${esc(k)}"${show.includes(k) ? ' checked' : ''}${locked.includes(k) ? ' disabled' : ''}><i></i>${esc(ST.KIND_LABEL[k])} (${n[k]})</label>`).join('')}</div>`;
  }
  const zoomBox = () => `<select data-st="zoom|v" title="Šířka grafu">${[[1, 'graf 1×'], [2, 'graf 2×'], [4, 'graf 4×']].map(([k, l]) => `<option value="${k}"${k === st.zoom ? ' selected' : ''}>${l}</option>`).join('')}</select>`;
  function ltaSource(z) {
    if (!z.ltaFrom) return 'LTA úrovně pro tenhle den v datech nejsou.';
    const f = z.ltaFrom, pub = f.published || {}, when = t => new Date(t).toLocaleString('cs-CZ', { timeZone: 'Europe/Berlin', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });
    const parts = [];
    if (f.files.length) parts.push(`ze souboru ${f.files.join(', ')}`);
    if (Object.values(pub).includes('journal')) parts.push(`${Object.keys(pub).filter(k => pub[k] === 'journal').map(k => (k === 'NS_LTL' ? 'NS / LTL' : k)).join(' a ')} z poslední verze dne v deníku`);
    if (Object.values(pub).includes('same')) parts.push(`pozor, ${Object.keys(pub).filter(k => pub[k] === 'same').map(k => (k === 'NS_LTL' ? 'NS / LTL' : k)).join(' a ')} jsou stejné jako předchozí den (nezměněné vydání, nebo si NT8 nový soubor nestáhl, bez XML archivu to nejde poznat)`);
    if (f.journal) parts.push(`ostatní LTA z verze deníku uložené ${when(f.journal)}`);
    return `LTA: ${esc(parts.join(', '))}. Vydané zóny (LUDVIK, NS / LTL) platí celý svůj den, jiný den se nikdy nebere.`;
  }
  function levelTable(z, show) {
    const rows = z.levels.filter(x => show.includes(x.kind)).sort((a, b) => b.hi - a.hi).map(x => `<tr><td class="zc-${ZC.cls(x.kind)}"><span class="zc-legend" style="display:inline;margin:0"><i></i></span>${esc(ST.KIND_LABEL[x.kind])}</td><td>${esc(ZC.nameOf(x))}</td><td class="num mono">${price(x.lo)}</td><td class="num mono">${price(x.hi)}</td><td class="num">${num(Math.round((x.hi - x.lo) * 100) / 100)}</td></tr>`).join('');
    return `<details><summary>Tabulka hladin s cenami</summary><div class="table-scroll rt-list"><table class="items"><thead><tr><th>Druh</th><th>Název</th><th class="num">Od</th><th class="num">Do</th><th class="num">Šířka (b)</th></tr></thead><tbody>${rows}</tbody></table></div></details>`;
  }
  // Svíčky kolem zvoleného času s objemem, deltou a VPOC: přesně čísla ze souboru dne, k porovnání se stejnou minutou v NT8.
  function candleTable(d, at) {
    const [h, m] = at.split(':').map(Number);
    let dayMs = RD.zoned(d.day, at, 'Europe/Berlin');
    // Seance začíná večer předchozího dne: čas za koncem dne patří k předchozímu večeru.
    if (d.bars.length && dayMs > d.bars[d.bars.length - 1][0]) dayMs -= 86400000;
    const list = d.bars.filter(b => b[0] > dayMs - 10 * 60000 && b[0] <= dayMs + 10 * 60000);
    if (!list.length || Number.isNaN(h + m)) return '';
    const hhmm = t => new Date(t).toLocaleTimeString('cs-CZ', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' });
    const rows = list.map(b => `<tr class="${b[0] === dayMs ? 'hl' : ''}"><td class="mono">${hhmm(b[0])}</td><td class="num mono">${price(b[1])}</td><td class="num mono">${price(b[2])}</td><td class="num mono">${price(b[3])}</td><td class="num mono">${price(b[4])}</td><td class="num">${b[5] === undefined ? '—' : b[5]}</td><td class="num ${b[6] > 0 ? 'pos' : b[6] < 0 ? 'neg' : ''}">${b[6] === null || b[6] === undefined ? '<span class="muted">bez ticků</span>' : b[6]}</td><td class="num mono">${b[7] === null || b[7] === undefined ? '—' : [].concat(b[7]).map(price).join(' / ')}</td></tr>`).join('');
    const miss = list.filter(b => b[6] === null).length;
    return `<details class="sg-sub" open><summary>Svíčky ${esc(hhmm(list[0][0]))}–${esc(hhmm(list[list.length - 1][0]))} pro porovnání s NT8 (${esc(d.instrument || d.contract)}, 1 minuta)</summary><div class="table-scroll rt-list"><table class="items"><thead><tr><th>Konec svíčky</th><th class="num">Open</th><th class="num">High</th><th class="num">Low</th><th class="num">Close</th><th class="num">Objem</th><th class="num">Delta</th><th class="num">VPOC</th></tr></thead><tbody>${rows}</tbody></table></div>
      <p class="hint">Čas je konec svíčky v Berlíně, stejně jako u svíčky v NT8. Objem, delta a VPOC jsou přesně jak je konektor spočítal z ticků NT8, VPOC = cena s největším objemem ve svíčce; při shodě objemu je cen víc a long bere vyšší, short nižší.${miss ? ` ${miss} svíček nemá ticky, delta a VPOC u nich nejsou a podmínky na ně nikdy neprojdou.` : ''} Čas „stav v“ v hlavičce posune výřez.</p></details>`;
  }

  // Den v grafu se vším, s čím test počítá.
  function zonesCard(cfg) {
    const z = st.zones, days = st.info && st.info.days;
    if (!days || !days.length) return '';
    if (!z) return `<div class="card"><div class="hero-head"><span class="hero-title">Zóny a hladiny v grafu</span><span class="muted">zkontroluj, že leží tam, kde je máš v NT8</span><span style="margin-left:auto"><button class="btn" type="button" data-st-act="zones-open">Ukázat</button></span></div></div>`;
    const i = days.indexOf(z.day), d = z.data;
    const step = (k, label) => `<button class="btn" type="button" data-st-act="zones-day" data-day="${days[i + k] || ''}"${days[i + k] ? '' : ' disabled'}>${label}</button>`;
    const from = d ? RD.zoned(z.day, cfg.hours.from, 'Europe/Berlin') : 0, to = d ? RD.zoned(z.day, cfg.hours.to, 'Europe/Berlin') : 0;
    return `<div class="card"><div class="hero-head"><span class="hero-title">Zóny a hladiny v grafu</span>${step(-1, '‹')}
        <select data-st="zday|v">${[...days].reverse().map(x => `<option value="${x}"${x === z.day ? ' selected' : ''}>${esc(czDate(x))}</option>`).join('')}</select>${step(1, '›')}
        <label>stav v <input type="time" data-st="zat|v" value="${esc(z.at)}"></label>${zoomBox()}<span style="margin-left:auto"><a href="#" class="goto" data-st-act="zones-close">zavřít</a></span></div>
      ${z.error ? `<p class="error">${esc(z.error)}</p>` : !d ? '<p class="muted">Načítám den…</p>' : `${legend(d.levels, cfg.show)}${ZC.svg({ bars: d.bars.filter(b => b[0] > from && b[0] <= to), tick: d.tick, levels: d.levels, show: cfg.show, zoom: st.zoom })}
      ${candleTable(d, z.at)}
      <p class="hint">${ltaSource(d)} Kontrakt ${esc(d.instrument || d.contract)}.${d.ticksComplete ? '' : ` <b>Konektor u tohoto dne hlásí neúplná ticková data${d.ticksUntil ? `, ticky jen do ${new Date(d.ticksUntil).toLocaleTimeString('cs-CZ', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' })} (Berlín)` : ''}.</b>`} HVN, LVN, VPOC a VA jsou spočítané z objemu do konce svíčky ${esc(new Date(d.at).toLocaleTimeString('cs-CZ', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' }))}, stejně je v tu chvíli zná test. Čára bez rozsahu (Gamma, LTL…) je nakreslená s tolerancí LTA čáry ze skupiny M2 a hladiny.</p>${levelTable(d, cfg.show)}`}</div>`;
  }

  // ------------------------------------------------------------- výsledek

  function periodOf(part) {
    const c = st.info && st.info.coverage, s = st.info && st.info.split;
    if (!c) return '';
    const [a, b] = part === 'is' ? [c.from, s.isTo] : part === 'oos' ? [s.oosFrom, c.to] : [c.from, c.to];
    return a && b ? `${czDate(a)} – ${czDate(b)}` : '';
  }
  const PER_TRADE = 'Průměr na obchod', PER_TRADE_TIP = 'Kolik R v průměru přinesl jeden obchod po poplatcích. 1 R = riziko obchodu, tedy ztráta na SL.';
  // Jeden řádek = jedno období; průměr na obchod i součet jsou vedle sebe, ať je jasné, co je co.
  function periodTable(s) {
    const line = (label, part, x) => `<tr${part === 'all' ? ' class="hl"' : ''}><td><b>${label}</b> <span class="muted">${esc(periodOf(part))}</span></td><td class="num">${x.n}</td>${rCell(x.mean)}<td class="num ${cls(x.sum)}">${x.n ? r2(x.sum) : '—'}</td><td class="num">${pct(x.win)}</td><td class="num">${n1(x.pf)}</td><td class="num">${x.n ? `${n1(x.maxDD)} R` : '—'}</td></tr>`;
    return `<div class="table-scroll"><table class="items st-periods"><thead><tr><th>Období</th><th class="num">Obchodů</th><th class="num" title="${PER_TRADE_TIP}">${PER_TRADE}</th><th class="num" title="Všechny obchody období sečtené.">Součet všech obchodů</th><th class="num" title="Kolik obchodů skončilo v plusu.">Ziskových</th><th class="num" title="Profit factor: součet zisků dělený součtem ztrát. Nad 1 vydělává.">PF</th><th class="num" title="Největší pokles součtu R z vrcholu.">Největší propad</th></tr></thead><tbody>
      ${line('Celá historie', 'all', s.all)}${line('Starší dny', 'is', s.is)}${line('Novější dny', 'oos', s.oos)}</tbody></table></div>`;
  }

  function equitySvg(res) {
    const eq = res.equity;
    if (!eq.length) return '';
    const pts = [0, ...eq], min = Math.min(0, ...pts), max = Math.max(0, ...pts), span = max - min || 1;
    const W = 720, H = 150, pad = 8, x = i => (pad + i / Math.max(1, pts.length - 1) * (W - 2 * pad)).toFixed(1), y = v => (pad + (1 - (v - min) / span) * (H - 2 * pad)).toFixed(1);
    const cut = res.trades.findIndex(t => t.oos);
    const split = cut > 0 ? `<line x1="${x(cut)}" x2="${x(cut)}" y1="0" y2="${H}" class="st-split"><title>Začátek novějších dnů</title></line>` : '';
    return `<svg class="chart wide" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Součet R obchod po obchodu"><line x1="0" x2="${W}" y1="${y(0)}" y2="${y(0)}" class="ch-zero"/>${split}<polyline points="${pts.map((v, i) => `${x(i)},${y(v)}`).join(' ')}" class="ch-line"/></svg>
      <div class="ch-axis"><span>první obchod</span><span>součet R obchod po obchodu${cut > 0 ? ' · svislá čára = začátek novějších dnů' : ''}</span><span>celkem ${r2(eq[eq.length - 1])}</span></div>`;
  }

  function resultCard(res, minSl) {
    if (!res) return '';
    if (!res.ok) return `<div class="card"><div class="error">${esc(res.error)}</div></div>`;
    const v = VERDICT[res.verdict.key], s = res.stats, b = res.baseStats;
    const filtered = res.cfg.filters.some(x => x.on);
    return `<div class="card"><div class="hero-head"><span class="hero-title">Výsledek</span><span class="pill ${v[0]}">${v[1]}</span></div>
      <p class="st-verdict"><b>${esc(res.verdict.text)}</b></p>
      ${periodTable(s)}
      <p class="hint">1 R = riziko jednoho obchodu, tedy ztráta na SL. Poplatky jsou odečtené.</p>
      ${res.skipped ? `<p class="hint">${res.skipped} signálů se nepočítá: SL je menší než ${num(minSl)} b (Nejmenší SL ve skupině SL a cíl)${res.cfg.stop === 'level' ? ', není za čím SL schovat (nebo by byl větší než „SL nejvýš“)' : ''}, nebo ve směru obchodu není zvolená cílová hladina.</p>` : ''}
      ${filtered ? `<p class="hint">Bez filtrů, průměr na obchod: ${r2(b.all.mean)} z ${b.all.n} obchodů (starší dny ${r2(b.is.mean)}, novější dny ${r2(b.oos.mean)}).</p>` : ''}
      ${res.verdict.low !== undefined ? `<p class="hint">Zkouška náhody: když se ${res.grid.length > 1 ? 'novější dny' : 'dny'} náhodně namíchají, průměr na obchod vyjde v 95 % případů aspoň ${r2(res.verdict.low)}. Nad nulou = výsledek nestojí na pár dnech. Neví ale, kolik filtrů jsi předtím vyzkoušel: čím víc jich zkusíš, tím spíš některý vyjde jen náhodou.${res.grid.length > 1 ? ` Nastavení je vybrané z ${res.grid.length} kombinací podle starších dnů, proto se zkouší jen na novějších.` : ''}</p>` : ''}
      ${equitySvg(res)}</div>`;
  }

  // Výsledek rozpadnutý podle zvolené vlastnosti; řádky, ze kterých je výsledek nahoře, jsou zvýrazněné.
  function breakdownCard(res, cfg) {
    if (!res || !res.ok) return '';
    const b = res.breakdown, name = (ST.BY.find(x => x[0] === b.by) || ['', ''])[1];
    const rows = b.rows.map((h, i) => `<tr class="${h.used && (!h.use || h.current) ? 'hl' : ''}"><td>${esc(h.label)}</td><td class="num">${h.stats.all.n}</td>${rCell(h.stats.all.mean)}${rCell(h.stats.is.mean)}${rCell(h.stats.oos.mean)}<td class="num ${cls(h.stats.all.sum)}">${r2(h.stats.all.sum)}</td><td class="num">${pct(h.stats.all.win)}</td><td>${h.filter ? `<a href="#" class="goto" data-st-act="by-filter" data-i="${i}">přidat jako filtr</a>` : h.use ? (h.current ? '<span class="muted">teď</span>' : `<a href="#" class="goto" data-st-act="by-use" data-i="${i}">použít</a>`) : ''}</td></tr>`).join('');
    const variant = b.by === 'entry' || b.by === 'stop';
    const note = variant ? `Každý řádek je celé vyhodnocení ${b.by === 'entry' ? 's jinou předvolbou signálu' : 's jiným SL'}, ostatní nastavení i filtry zůstávají. ` : b.by === 'time' ? 'Hodina = začátek signální svíčky v Berlíně. ' : b.by === 'level' ? 'U jedné M2 může být víc hladin, řádky se proto překrývají. ' : b.by === 'risk' ? 'Velikost SL = vzdálenost od vstupu, už po úpravě SL nejmíň / nejvýš. ' : '';
    const adds = variant ? 'Použít = přepnout nastavení na tenhle řádek. ' : b.by === 'time' ? 'Přidané hodiny se sčítají s těmi, které už ve filtrech jsou. ' : 'Přidaný řádek nahradí dosavadní filtr na tuhle vlastnost. ' + (b.by === 'level' ? '' : 'Svíčka, která testuje víc M2, může být ve víc řádcích. ');
    return `<div class="card"><div class="hero-head"><span class="hero-title">Kde to funguje?</span><span class="muted">rozpad výsledku podle</span>
        <select data-st="by||v">${ST.BY.map(([k, l]) => `<option value="${esc(k)}"${k === cfg.by ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></div>
      ${rows ? '' : '<p class="muted">Není co rozpadnout, filtrům nevyhověl žádný obchod.</p>'}
      <div class="table-scroll"${rows ? '' : ' hidden'}><table class="items"><thead><tr><th>${esc(name)}</th><th class="num">Obchodů</th><th class="num" title="${PER_TRADE_TIP}">${PER_TRADE}</th><th class="num">Starší dny</th><th class="num">Novější dny</th><th class="num">Součet všech obchodů</th><th class="num">Ziskových</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
      <p class="hint">${note}${adds}Ostatní filtry platí, jen filtr na tuhle vlastnost ne. ${variant ? 'Zvýrazněný je řádek, který odpovídá tvému nastavení.' : 'Zvýrazněné jsou řádky, ze kterých je výsledek nahoře.'} Řádku věř, jen když vydělává ve starších i novějších dnech a má aspoň ${ST.MIN_TRADES} obchodů: z mnoha řádků některý vyjde dobře i náhodou.</p></div>`;
  }

  function stepsCard(res) {
    if (!res || !res.ok || !res.steps.length) return '';
    const f = res.stats.all;
    const rows = res.steps.map(x => {
      const w = x.without.all, removed = w.n - f.n;
      const diff = w.mean === null || f.mean === null ? null : f.mean - w.mean;
      return `<tr><td>${esc(x.text)}</td><td class="num">${x.alone.all.n}</td>${rCell(x.alone.all.mean)}${rCell(x.alone.is.mean)}${rCell(x.alone.oos.mean)}${x.summed ? '<td class="num muted" colspan="4">hodiny se sčítají</td>' : `<td class="num">${removed}</td>${rCell(w.mean)}${rCell(f.mean)}${rCell(diff)}`}</tr>`;
    }).join('');
    return `<div class="card"><div class="hero-head"><span class="hero-title">Co udělal každý filtr</span></div>
      <div class="table-scroll"><table class="items"><thead><tr><th>Filtr</th><th class="num">Jen tento filtr: obchodů</th><th class="num">Jen tento filtr</th><th class="num">Jen tento: starší dny</th><th class="num">Jen tento: novější dny</th><th class="num">Ubral obchodů</th><th class="num">Bez něj</th><th class="num">S ním</th><th class="num">Změna</th></tr></thead><tbody>${rows}</tbody></table></div>
      <p class="hint">Všechna R jsou průměr na jeden obchod. „Bez něj“ = ostatní zapnuté filtry bez tohoto, „S ním“ = všechny zapnuté filtry. Filtr, který pomáhá jen ve starších, nebo jen v novějších dnech, je nejspíš náhoda.</p></div>`;
  }

  function gridCard(res) {
    if (!res || !res.ok || res.grid.length < 2) return '';
    const head = res.dims.map(d => `<th class="num">${esc(d.label)}</th>`).join('');
    const rows = res.grid.map(g => `<tr class="${g.i === res.pick ? 'hl' : ''}">${g.values.map(v => `<td class="num">${num(v)}</td>`).join('')}<td class="num">${g.stats.all.n}</td>${rCell(g.stats.all.mean)}<td class="num ${cls(g.stats.is.mean)}">${r2(g.stats.is.mean)}</td><td class="num ${cls(g.stats.oos.mean)}">${r2(g.stats.oos.mean)}</td></tr>`).join('');
    return `<details class="card st-gridcard" open><summary class="hero-title">Rozsahy: ${res.grid.length} kombinací</summary>
      <div class="table-scroll rt-list"><table class="items"><thead><tr>${head}<th class="num">Obchodů</th><th class="num" title="${PER_TRADE_TIP}">${PER_TRADE}</th><th class="num">Starší dny</th><th class="num">Novější dny</th></tr></thead><tbody>${rows}</tbody></table></div>
      <p class="hint">${res.pickFallback ? `Žádná kombinace nemá ve starších dnech ${ST.MIN_TRADES} obchodů, nahoře je jen první z nich.</p><p class="hint">` : ''}Všechna R jsou průměr na jeden obchod. Zvýrazněná kombinace vyšla nejlíp ve starších dnech (aspoň ${ST.MIN_TRADES} obchodů) a výsledek nahoře patří jí. Novější dny do volby nevstupují, takže ukazují, jestli by fungovala i dál. Spolehlivější je oblast sousedních hodnot se stejným znaménkem než jedna nejlepší.</p></details>`;
  }

  function tradesCard(res, views) {
    if (!res || !res.ok || !res.trades.length) return '';
    const rows = res.trades.map(t => `<tr class="rt-occ${st.chart && st.chart.idx === t.idx ? ' hl' : st.last === t.idx ? ' last' : ''}" data-st-occ="${t.idx}" title="Klik = graf"><td class="mono">${esc(czDate(t.day))}</td><td><span class="pill side ${t.side}">${t.side}</span></td><td class="mono">${esc(t.at || '—')} <span class="muted">${KIND[t.kind] || ''}</span></td><td class="num mono">${price(t.price)}</td><td class="num mono">${price(t.sl)}</td><td class="num">${num(t.risk)}</td><td class="num mono">${price(t.target)}</td>${rCell(t.r)}<td>${HOW[t.how] || '—'}</td><td class="muted">${t.oos ? 'novější dny' : 'starší dny'}</td></tr>`).join('');
    return `<details class="card" open><summary class="hero-title">Obchody (${res.trades.length})</summary>${chartPanel(res, views)}
      <div class="table-scroll rt-list" data-scroll="st-trades"><table class="items"><thead><tr><th>Den</th><th>Směr</th><th>Vstup</th><th class="num">Cena</th><th class="num">SL</th><th class="num">Velikost SL (b)</th><th class="num">Cíl</th><th class="num">Výsledek obchodu</th><th>Konec</th><th>Období</th></tr></thead><tbody>${rows}</tbody></table></div></details>`;
  }

  const KIND = { market: 'market', limit: 'limit', stop: 'stop' };
  const HOW = { sl: 'SL', target: 'cíl', be: 'půlka cíl, zbytek BE', time: 'konec dne' };
  function chartPanel(res, views) {
    const c = st.chart, tr = c && res.trades.find(t => t.idx === c.idx);

    if (!c) return '';
    const head = `<div class="rt-chart-head"><b>${c.o ? `${esc(czDate(c.o.day))} · ${c.o.side}` : 'Graf'}</b><a href="#" class="goto" data-st-act="chart-close">zavřít graf</a></div>`;
    if (c.loading) return `<div class="rt-chart">${head}<p class="muted">Načítám svíčky dne…</p></div>`;
    if (c.error) return `<div class="rt-chart">${head}<p class="error">${esc(c.error)}</p></div>`;
    const o = c.o, d = c.data, cfg = cfgOf(views), show = [...new Set([...cfg.show, ...usedKinds(res.cfg)])];
    // Od M2 do 90 minut po testu (vstup vždy vidět), nebo celý den.
    const at = t => d.bars.findIndex(b => b[0] >= t), a = Math.max(0, at(o.t.m2) - 30), b = Math.max(at(o.t.test) + 90, at(tr ? tr.t : o.t.test) + 45);
    const bars = c.full ? d.bars : d.bars.slice(a, b + 1);
    const trade = tr && { side: o.side, m2Low: o.m2Low, m2High: o.m2High, t: o.t, entryT: tr.t, entry: tr.price, sl: tr.sl, target: tr.target };
    return `<div class="rt-chart">${head}<div class="hero-head">${zoomBox()}<label><input type="checkbox" data-st="full|v"${c.full ? ' checked' : ''}> celý den</label></div>${legend(d.levels, show, usedKinds(res.cfg))}${ZC.svg({ bars, tick: d.tick, levels: d.levels, show, main: usedKinds(res.cfg), zoom: st.zoom, trade })}
      ${tr ? `<p class="hint">SL ${num(tr.risk)} b · ${tr.how === 'time' ? 'zavřeno na konci dne' : 'konec: ' + HOW[tr.how]} · výsledek ${r2(tr.r)}${tr.target === null ? ' · dělený cíl se v grafu nekreslí' : ''}. M2 = obdélník, P = potvrzení, T = test, tečka = vstup. Hladiny jsou ve stavu při signálu. ${ltaSource(d)}</p>` : ''}${levelTable(d, show)}</div>`;
  }
  // Druhy hladin, které používá SL nebo filtr – v grafu jsou vždy a výrazně.
  function usedKinds(cfg) {
    const out = cfg.stop === 'level' ? [...cfg.ex.slLevels] : [];
    for (const x of cfg.filters) if (x.on) { if (x.type === 'behind') out.push(...x.levels); if (x.type === 'level') out.push(...ST.KINDS.filter(k => (x.level === 'lta' ? k.startsWith('lta:') : k === x.level))); }
    return out;
  }

  // Týdny, měsíce, kontext ziskových týdnů a MFE / MAE obchodů výsledku (dřív detail M2 retestu).
  function detailCard(res) {
    if (!res || !res.ok || !res.trades.length || !res.detail) return '';
    const d = res.detail, k = d.contrast, C = R().charts, sd = UI.shortDate;
    const weeks = d.weeks.map(w => ({ ...w, name: `týden od ${sd(w.key)}`, short: sd(w.key) }));
    const months = d.months.map(m => ({ ...m, name: m.key, short: `${Number(m.key.slice(5))}/${m.key.slice(2, 4)}` }));
    return `<div class="card"><div class="hero-head"><span class="hero-title">V čase a v pohybu</span></div>
      <div class="sub-title">Po týdnech (součet R)</div>${C.bars(weeks, 'Výsledek po týdnech v R')}
      <div class="sub-title">Po měsících (součet R)</div>${C.bars(months, 'Výsledek po měsících v R')}
      <div class="sub-title">Čím se lišily ziskové týdny od ztrátových</div>
      ${k.rows.length ? `<table class="items"><thead><tr><th>Kontext</th><th class="num">V ziskových týdnech (${k.good})</th><th class="num">Ve ztrátových (${k.bad})</th></tr></thead><tbody>${k.rows.map(x => `<tr><td>${esc(x.dim)}: <b>${esc(x.bucket)}</b></td><td class="num">${pct(x.good)}</td><td class="num">${pct(x.bad)}</td></tr>`).join('')}</tbody></table><p class="hint">Podíl obchodů s daným kontextem. Šest největších rozdílů z mnoha porovnání, může jít o shodu okolností.</p>` : '<p class="muted">Potřebuje aspoň 10 obchodů v ziskových i ztrátových týdnech.</p>'}
      ${d.mfe ? `<div class="two-col even"><div><div class="sub-title">Největší pohyb ve směru (MFE)</div>${C.histogram(d.mfe, 'R')}</div><div><div class="sub-title">Největší pohyb proti (MAE)</div>${C.histogram(d.mae, 'R')}</div></div><p class="hint">Počet obchodů podle největšího pohybu od vstupu do SL nebo konce načtené části dne, v násobcích SL obchodu.</p>` : ''}</div>`;
  }

  const TABS = [['result', 'Výsledek'], ['where', 'Kde to funguje'], ['ranges', 'Rozsahy'], ['trades', 'Obchody a graf'], ['zones', 'Zóny v grafu'], ['search', 'Hledání kombinací'], ['sens', 'Citlivost'], ['detector', 'Kontrola detektoru'], ['data', 'Data']];
  function tabBody(views, cfg) {
    const res = st.result, minSl = retestParams(views).minRiskTicks * ((st.info && st.info.tick) || 0.25);
    const wrap = html => `<p class="hint" id="stRun">${esc(st.running || '')}</p><div id="stOut"${st.running || st.loading || isStale(views) ? ' class="st-stale"' : ''}>${html || (st.loading || !res ? `<div class="card"><p class="muted">${st.loading ? 'Načítám data…' : 'Výsledek se ukáže po načtení dat.'}</p></div>` : '')}</div>`;
    if (st.tab === 'result') return wrap(res && resultCard(res, minSl) + stepsCard(res) + detailCard(res));
    if (st.tab === 'where') return wrap(res && breakdownCard(res, cfg));
    if (st.tab === 'ranges') return wrap(res && (gridCard(res) || '<div class="card"><p class="muted">Zatím žádný rozsah. U čísla v nastavení přepni na „rozsah“ a tester projde všechny hodnoty a porovná je tady.</p></div>'));
    if (st.tab === 'trades') return wrap(res && (tradesCard(res, views) || '<div class="card"><p class="muted">Žádný obchod.</p></div>'));
    if (st.tab === 'zones') return zonesCard(cfg) || '<div class="card"><p class="muted">Graf dne se ukáže po načtení dat.</p></div>';
    if (st.tab === 'data') return dataTab();
    const parts = R().tabParts(views);
    return st.tab === 'search' ? parts.search : st.tab === 'sens' ? parts.sensitivity : parts.detector;
  }

  function render(ctx) {
    const views = ctx.views, cfg = cfgOf(views), res = st.result && st.result.ok ? st.result : null;
    const badge = k => (k === 'ranges' && res && res.grid.length > 1 ? ` <span class="muted">${res.grid.length}</span>` : k === 'trades' && res ? ` <span class="muted">${res.trades.length}</span>` : '');
    return `<div class="sg-layout">${settings(views, cfg)}<section class="sg-results">
      <nav class="sg-tabs">${TABS.map(([k, l]) => `<button type="button" class="sg-tab${k === st.tab ? ' active' : ''}" data-st-tab="${k}">${esc(l)}${badge(k)}</button>`).join('')}</nav>
      ${tabBody(views, cfg)}</section></div>`;
  }

  // ------------------------------------------------------------- běh

  async function load(api, force) {
    if (!window.labAPI || !window.labAPI.testerPrepare) return;
    st.loading = true; st.error = null; st.progress = null;
    if (force) { st.info = null; st.result = null; st.runKey = null; }
    st.loadedWant = JSON.stringify(dataParams(api.views)); st.archiveStale = false;
    setRunning('');
    api.render();
    const res = await window.labAPI.testerPrepare(dataParams(api.views)).catch(() => null);
    st.loading = false;
    if (res && res.ok) { if (res.key !== st.key) { st.chart = null; st.last = null; st.zones = null; st.runKey = null; } st.key = res.key; st.info = res.info; }
    else { st.error = (res && res.error) || 'Data se nepodařilo načíst.'; st.key = null; st.info = null; st.result = null; st.runKey = null; st.chart = null; setRunning(''); }
    api.render();
    if (st.key) compute(api);
  }

  // Jen text, bez překreslení obrazovky (nesebere rozepsané pole).
  function setRunning(text) {
    st.running = text;
    if (typeof document === 'undefined') return;
    const el = document.getElementById('stRun'), out = document.getElementById('stOut');
    if (el) el.textContent = text;
    if (out) out.classList.toggle('st-stale', !!text);   // starý výsledek k novému nastavení zešedne
  }

  async function compute(api) {
    if (!st.key || isStale(api.views)) return;
    const cfg = cfgOf(api.views), runKey = st.key + '|' + JSON.stringify({ ...cfg, show: null });
    if (runKey === st.runKey) return;
    st.runKey = runKey;
    setRunning('Přepočítávám výsledek…');
    const res = await window.labAPI.testerRun(st.key, cfg).catch(() => ({ ok: false, error: 'Výpočet se nepovedl.' }));
    if (st.runKey !== runKey) return;
    setRunning('');
    st.result = res;
    if (st.chart && !(res && res.ok && res.trades.some(t => t.idx === st.chart.idx))) st.chart = null;
    api.render();
  }

  // Po zavření grafu zůstane otevřený obchod zvýrazněný (st.last) a ve výhledu, ať je jasné, kde se skončilo.
  function backToRow(idx) {
    if (idx === null || idx === undefined) return;
    st.last = idx;
    const row = document.querySelector(`[data-st-occ="${idx}"]`);
    if (!row) return;
    row.classList.add('last');
    const r = row.getBoundingClientRect();
    if (r.top < 0 || r.bottom > window.innerHeight) row.scrollIntoView({ block: 'center' });
  }
  async function showChart(api, idx) {
    if (st.chart && st.chart.idx === idx) { st.chart = null; api.render(); backToRow(idx); return; }
    st.last = idx;
    st.chart = { idx, loading: true };
    api.render();
    const o = await window.labAPI.testerOccurrence(st.key, idx), tr = st.result && st.result.ok && st.result.trades.find(t => t.idx === idx);
    const res = o && await window.labAPI.testerDay(st.key, o.day, tr ? tr.sigT : o.t.test);
    if (!st.chart || st.chart.idx !== idx) return;
    st.chart = !o ? { idx, error: 'Výskyt už není v paměti – načti data znovu.' } : !res || !res.ok ? { idx, o, error: (res && res.error) || 'Den se nepodařilo načíst.' } : { idx, o, data: res };
    api.render();
    // Graf je nad seznamem: když je jeho začátek nad oknem, posune se na něj; seznam si drží svou pozici (data-scroll).
    const box = document.querySelector('.rt-chart');
    if (box && box.getBoundingClientRect().top < 0) box.scrollIntoView({ block: 'start' });
  }

  async function showZones(api, day, at) {
    const mine = st.zones = { day, at, data: null };
    api.render();
    const res = await window.labAPI.testerDay(st.key, day, RD.zoned(day, at, 'Europe/Berlin'));
    if (st.zones !== mine) return;
    st.zones = { day, at, data: res && res.ok ? res : null, error: res && res.ok ? null : (res && res.error) || 'Den se nepodařilo načíst.' };
    api.render();
  }

  // Otevření tabu nic nenačítá; data jen tlačítkem (load). Načtená data se přepočítají hned po změně signálu, SL, cíle nebo filtrů.
  function mount(api) {
    if (!window.labAPI || !window.labAPI.testerPrepare) return;
    R().mount(api);
    if (!st.bound) {
      st.bound = true;
      window.labAPI.onTesterProgress(p => {
        if (p.phase === 'run') { if (st.running) setRunning(`Přepočítávám výsledek: ${p.done} z ${p.total} kombinací…`); return; }
        st.progress = p;
        if (st.loading) api.render();
      });
    }
    if (!st.loading) compute(api);
  }

  // ------------------------------------------------------------- ovládání

  // data-st = "cesta|část": sp|klíč|v, sp|klíč|from, f|i|klíč|v, stop||v …
  function setAt(cfg, path, part, raw) {
    const [a, b, c] = path;
    if (part === 'm') {
      const holder = a === 'f' ? cfg.filters[Number(b)] : a === 'show' ? cfg : cfg[a], key = a === 'f' ? c : a === 'show' ? 'show' : b;
      if (!holder) return;
      const next = holder[key].filter(k => k !== raw.key).concat(raw.on ? [raw.key] : []);
      if (next.length || a === 'show') holder[key] = next;   // poslední hladinu SL a filtru odškrtnout nejde
      return;
    }
    const read = (holder, key) => {
      const cur = holder[key];
      if (part === 'v') return raw;
      const r = ST.isRange(cur) ? { ...cur } : { from: cur, to: cur, step: 1 };
      r[part] = raw;
      return r;
    };
    if (a === 'strategy') cfg.strategy = raw;
    else if (a === 'hours') cfg.hours = { ...cfg.hours, [b]: raw };
    else if (a === 'stop') cfg.stop = raw;
    else if (a === 'target') cfg.target = raw;
    else if (a === 'by') cfg.by = raw;
    else if (a === 'sp' || a === 'ex' || a === 'risk') cfg[a][b] = read(cfg[a], b);
    else if (a === 'f') { const x = cfg.filters[Number(b)]; if (!x) return; x[c] = c === 'on' ? raw === true : read(x, c); if (c === 'dim') x.bucket = 0; }
  }

  // Pole času hlásí změnu po každé číslici; uloží se až po Enteru nebo opuštění pole, jinak by překreslení sebralo psaní.
  function onChange(e, api) {
    const t = e.target;
    if (t.type === 'time' && t.dataset && t.dataset.st && document.activeElement === t) {
      if (!t.stWait) {
        t.stWait = true;
        t.addEventListener('blur', () => setTimeout(() => apply(t, api), 150), { once: true });
        t.addEventListener('keydown', k => { if (k.key === 'Enter') t.blur(); });
      }
      return true;
    }
    return apply(t, api);
  }

  function apply(t, api) {
    if (t.dataset && t.dataset.rtParam) return R().onChange({ target: t }, api);
    if (t.dataset && t.dataset.stPreset !== undefined) {
      const x = ST.PRESETS.find(p => p.key === t.value);
      if (!x) return true;
      const cfg = cfgOf(api.views), was = ST.presetOf(cfg.sp, cfg.ex), wasK = !!was && was.key === 'K';
      cfg.sp = { ...cfg.sp, ...x.sp };
      cfg.ex = { ...cfg.ex, day: 'all', ...(x.ex || {}) };
      if (x.stop) cfg.stop = x.stop;
      // KULDA obchoduje celou US seanci: obchodní hodiny 15:30–22:00 (dají se změnit ve Filtrech).
      if (x.key === 'K') for (const f of cfg.filters) if (f.type === 'time' && f.from === '15:30') f.to = '22:00';
      if (wasK && x.key !== 'K') for (const f of cfg.filters) if (f.type === 'time' && f.from === '15:30' && f.to === '22:00') f.to = '17:00';
      save(api, ST.clean(cfg));
      // Data: KULDA bere test už tick nad M2 a limit tick před ní, ostatní předvolby hranu M2.
      // Hodnoty KULDA se vrátí na 0 jen při odchodu z KULDA, ručně nastavené jinak zůstanou.
      const p = retestParams(api.views), want = x.data || (wasK ? { testTicks: 0, edgeOff: 0 } : {});
      const patch = Object.fromEntries(Object.entries(want).filter(([k, v]) => Number(p[k] || 0) !== v));
      if (Object.keys(patch).length) R().setParams(api, patch);
      else { api.render(); compute(api); }
      return true;
    }
    if (t.dataset && t.dataset.stAdd !== undefined) {
      if (!t.value) return true;
      const cfg = cfgOf(api.views);
      cfg.filters.push({ type: t.value });
      save(api, ST.clean(cfg));
      api.render(); compute(api);
      return true;
    }
    const spec = t.dataset && t.dataset.st;
    if (!spec) return false;
    const parts = spec.split('|'), part = parts.pop();
    if (parts[0] === 'zoom') { st.zoom = Number(t.value); api.render(); return true; }
    if (parts[0] === 'full') { if (st.chart) st.chart.full = t.checked; api.render(); return true; }
    if (parts[0] === 'zday' || parts[0] === 'zat') { const z = st.zones; if (z && t.value) showZones(api, parts[0] === 'zday' ? t.value : z.day, parts[0] === 'zat' ? t.value : z.at); return true; }
    const cfg = cfgOf(api.views);
    setAt(cfg, parts, part, part === 'm' ? { key: t.dataset.key, on: t.checked } : t.type === 'checkbox' ? t.checked : t.value);
    if (parts[0] === 'strategy') cfg.sp = {};
    if (parts[0] === 'hours') {
      const ok = ST.clean(cfg).hours;
      st.error = ok.from === cfg.hours.from && ok.to === cfg.hours.to ? null : 'Čas „do“ musí být aspoň 30 minut po „od“, obojí mezi 1:00 a 23:00.';
      if (st.error) { api.render(); return true; }
    }
    save(api, ST.clean(cfg));
    api.render(); compute(api);
    return true;
  }

  function onClick(e, api) {
    const gtab = e.target.closest && e.target.closest('[data-st-gtab]');
    if (gtab) { st.group = gtab.dataset.stGtab; api.render(); return; }
    const tab = e.target.closest && e.target.closest('[data-st-tab]');
    if (tab) { st.tab = tab.dataset.stTab; api.render(); if (st.tab === 'zones' && !st.zones && st.info && st.info.days.length) showZones(api, st.info.days[st.info.days.length - 1], cfgOf(api.views).hours.to); return; }
    // Hledání kombinací, kontrola detektoru, starší zóny a výchozí hodnoty M2 vyřídí ui-retest.js.
    if (e.target.closest && e.target.closest('[data-rt],[data-rt-row],[data-rt-occ]')) { R().onClick(e, api); return; }
    const t = e.target.closest && e.target.closest('[data-st-act],[data-st-range],[data-st-occ]');
    if (!t) return;
    if (t.dataset.stOcc !== undefined) { showChart(api, Number(t.dataset.stOcc)); return; }
    e.preventDefault();
    if (t.dataset.stRange !== undefined) {
      const path = t.dataset.stRange.split('|'), cfg = cfgOf(api.views);
      const own = path[0] === 'sp' || path[0] === 'ex' || path[0] === 'risk', holder = own ? cfg[path[0]] : cfg.filters[Number(path[1])], key = path[path.length - 1];
      if (!holder) return;
      const cur = holder[key];
      const def = path[0] === 'risk' ? ST.RISK.find(f => f.key === key) : path[0] === 'ex' ? ST.EXIT.find(f => f.key === key) : path[0] === 'sp' ? ST.strategyOf(cfg.strategy).params.find(f => f.key === key) : ST.filterOf(holder.type).fields.find(f => f.key === key);
      holder[key] = ST.isRange(cur) ? (def.range && cur.from === def.range.from ? def.def : cur.from) : def.range && cur === def.def ? { ...def.range } : { from: cur, to: Math.min(def.max, cur + (def.int ? 4 : 2) * (def.int ? 1 : 0.5)), step: def.int ? 1 : 0.5 };
      save(api, ST.clean(cfg));
      api.render(); compute(api);
      return;
    }
    const act = t.dataset.stAct;
    if (act === 'load') load(api, true);
    else if (act === 'stop') window.labAPI.testerStop();
    else if (act === 'zones-open') { const d = st.info.days; showZones(api, d[d.length - 1], cfgOf(api.views).hours.to); }
    else if (act === 'zones-day') { if (t.dataset.day) showZones(api, t.dataset.day, st.zones.at); }
    else if (act === 'zones-close') { st.zones = null; api.render(); }
    else if (act === 'chart-close') { const idx = st.chart && st.chart.idx; st.chart = null; api.render(); backToRow(idx); }
    else if (act === 'by-use') {
      const cfg = cfgOf(api.views), row = st.result && st.result.ok && st.result.breakdown.rows[Number(t.dataset.i)];
      if (!row || !row.use) return;
      if (row.use.sp) cfg.sp = { ...cfg.sp, ...row.use.sp };
      if (row.use.stop) cfg.stop = row.use.stop;
      save(api, ST.clean(cfg));
      api.render(); compute(api);
    }
    else if (act === 'by-filter') {
      const cfg = cfgOf(api.views), row = st.result && st.result.ok && st.result.breakdown.rows[Number(t.dataset.i)];
      if (!row || !row.filter) return;
      cfg.filters = ST.addRowFilter(cfg.filters, st.result.breakdown.by, row.filter);
      save(api, ST.clean(cfg));
      api.render(); compute(api);
    }
    else if (act === 'remove') {
      const cfg = cfgOf(api.views);
      cfg.filters.splice(Number(t.dataset.i), 1);
      save(api, ST.clean(cfg));
      api.render(); compute(api);
    }
  }

  window.LabScreens = window.LabScreens || {};
  window.LabScreens.tester = { title: 'Strategie', question: 'Jak by signál s mými podmínkami a filtry vyšel na celé historii trhu?', standalone: true, render, mount, onClick, onChange, _state: st, setAt, searchWindow };
})();
