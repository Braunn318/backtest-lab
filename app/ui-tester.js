'use strict';
// Obrazovka „Strategy tester“ (docs/zadani-log/ZADANI_LAB_STRATEGY_TESTER.md).
// Vybraná strategie + její parametry (hodnota nebo rozsah) + filtry, které si
// uživatel přidá. Data (detektor M2 a simulace) se načtou jednou ve workeru podle
// nastavení M2 retestu; filtry a rozsahy přepočítá hlavní proces hned (LabStrategyTester.run).

(function () {
  const UI = window.LabUI, ST = window.LabStrategyTester;
  const { esc, czDate } = UI;

  const st = { key: null, info: null, loading: false, progress: null, error: null, result: null, runKey: null, bound: false, chart: null, days: new Map() };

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

  const retestParams = views => window.LabScreens.retest.paramsOf(views);
  // Nastavení uložené s S2 (do 0.5.212) si vezme svůj strop z M2 retestu.
  const cfgOf = views => { const c = views && views.tester; return ST.clean(c && c.stop === 'S2' ? { ...c, ex: { slMax: retestParams(views).s2MaxPoints } } : c); };
  const dataParams = views => ST.dataParams(retestParams(views), cfgOf(views));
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
    if (f.type === 'bucket') return choiceField(f, v, path, ST.bucketsOf(x.dim).map((b, i) => [i, b]));
    if (f.type === 'time') return `<label class="st-field"><span class="st-label">${esc(f.label)}</span><input type="time" data-st="${path.join('|')}|v" value="${esc(v)}"></label>`;
    return '';
  }

  // ------------------------------------------------------------- karty nastavení

  function strategyCard(cfg) {
    const s = ST.strategyOf(cfg.strategy);
    const fields = s.params.filter(f => f.key !== 'deltaMin' || cfg.sp.delta !== 'any').map(f => field(f, cfg.sp[f.key], ['sp', f.key])).join('');
    const exit = keys => ST.EXIT.filter(f => keys.includes(f.key) && ST.exitActive(cfg, f.key)).map(f => field(f, cfg.ex[f.key], ['ex', f.key])).join('');
    const { slMin, slMax } = cfg.ex, clash = !ST.isRange(slMin) && !ST.isRange(slMax) && slMax > 0 && slMin > slMax;
    return `<div class="card"><div class="hero-head"><span class="hero-title">Strategie</span>
        <select data-st="strategy||v" class="st-strategy">${ST.STRATEGIES.map(x => `<option value="${x.id}"${x.id === s.id ? ' selected' : ''}>${esc(x.label)}</option>`).join('')}</select></div>
      <p class="hint">${esc(s.desc)}</p>
      <div class="st-grid">${fields}</div>
      <p class="st-sub"><b>Stop loss a cíl</b></p>
      <div class="st-grid">${choiceField({ label: 'Stop loss' }, cfg.stop, ['stop'], ST.STOPS)}${exit(['slFix', 'slOff', 'slMin', 'slMax'])}${choiceField({ label: 'Cíl' }, cfg.target, ['target'], ST.TARGETS)}${exit(['tr'])}</div>
      ${clash ? '<p class="hint"><b>SL nejmíň je větší než SL nejvýš, platí SL nejvýš.</b></p>' : ''}
      <p class="hint">U čísel můžeš přepnout na rozsah, tester pak projde všechny hodnoty a porovná je v tabulce Rozsahy.</p></div>`;
  }

  // Kolik obchodů filtr sám pustí a kolik dnů jeho hladinu vůbec má – ať je u nuly hned vidět proč.
  function filterNote(x, i, views) {
    const res = st.result, parts = [];
    if (x.type === 'level' && st.info && ST.levelOf(x.level)[2] === 'LTA') {
      const d = st.info.ltaDays[x.level];
      parts.push(d ? `Tahle úroveň je v datech ${d.days} z ${st.info.coverage.days} dnů (${esc(czDate(d.from))} – ${esc(czDate(d.to))}), jiné dny filtr vyřadí.` : `Tahle úroveň v načtených datech není v žádném dni.${views.ltaArchiveDir ? '' : ' Starší zóny přidáš dole v kartě Data.'}`);
    }
    if (x.type === 'time' && st.info && (x.from < st.info.hours.from || x.to > st.info.hours.to)) parts.push(`Data jsou načtená jen od ${esc(st.info.hours.from)} do ${esc(st.info.hours.to)}. Rozšíříš je v kartě Data.`);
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
    return `<div class="card"><div class="hero-head"><span class="hero-title">Filtry</span><span class="muted">obchod projde, jen když splní všechny zapnuté; z víc obchodních hodin stačí jedny</span>
        <span style="margin-left:auto"><select data-st-add title="Přidat filtr"><option value="">+ Přidat filtr</option>${ST.FILTERS.map(f => `<option value="${f.type}">${esc(f.label)}</option>`).join('')}</select></span></div>
      ${rows || '<p class="muted">Zatím žádný filtr – výsledek níž je strategie bez filtrů.</p>'}</div>`;
  }

  // ------------------------------------------------------------- data

  function dataCard(views) {
    const p = retestParams(views), i = st.info, h = cfgOf(views).hours, retest = window.LabScreens.retest;
    const hour = (k, label) => `<label class="st-field"><span class="st-label">${label}</span><input type="time" data-st="hours|${k}|v" value="${esc(h[k])}"></label>`;
    const prog = st.progress ? ` (${st.progress.phase === 'read' ? 'čtu dny' : 'hledám M2'} ${st.progress.done} / ${st.progress.total})` : '';
    const line = st.loading ? `Načítám data${prog}…` : i ? `${esc(i.coverage.root)} · ${i.coverage.days} dnů ${esc(czDate(i.coverage.from))} – ${esc(czDate(i.coverage.to))} · ${esc(i.hours.from)}–${esc(i.hours.to)} · ${i.occurrences} návratů k M2 ` : 'Data zatím nejsou načtená.';
    const btn = st.loading ? '<button class="btn" type="button" data-st-act="stop">Zastavit</button>' : `<button class="btn" type="button" data-st-act="load">${i ? 'Načíst data znovu' : 'Načíst data'}</button>`;
    return `<div class="card"><div class="hero-head"><span class="hero-title">Data</span><span class="muted">${esc(p.root)}</span><span style="margin-left:auto">${btn}</span></div>
      <p>${line}</p>${st.error ? `<div class="error">${esc(st.error)}</div>` : ''}
      <div class="st-grid">${hour('from', 'Projít den od (Berlín)')}${hour('to', 'Projít den do (Berlín)')}</div>
      <p class="hint">V téhle části dne se hledají M2 i vstupy a na jejím konci se otevřený obchod zavře. Kdy opravdu obchoduješ, nastav filtrem Obchodní hodiny. Čas potvrdíš Enterem nebo kliknutím jinam.</p>
      <p class="hint">Instrument a detekci M2 bere tester z obrazovky <a href="#" class="goto" data-goto="retest">M2 retest</a>. M2 tady nepotřebuje zónu, hladiny přidáš filtrem. Když jedna svíčka otestuje víc M2 najednou, počítá se jeden obchod (podle nejnovější M2, u které vstup platí).</p>
      ${retest.archiveBox ? retest.archiveBox(views, true) : ''}${i && !st.loading ? `<p class="hint">Historie je rozdělená podle data na dvě části: <b>starší dny</b> ${esc(periodOf('is'))} (${i.split.isDays} dnů) a <b>novější dny</b> ${esc(periodOf('oos'))} (${i.split.oosDays} dnů). Dobré nastavení má vydělávat v obou.</p>` : ''}</div>`;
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
      ${res.skipped ? `<p class="hint">${res.skipped} signálů se nepočítá: SL je menší než ${num(minSl)} b (Nejmenší SL v nastavení M2 retestu), nebo nad vstupem není zvolená cílová hladina.</p>` : ''}
      ${filtered ? `<p class="hint">Bez filtrů, průměr na obchod: ${r2(b.all.mean)} z ${b.all.n} obchodů (starší dny ${r2(b.is.mean)}, novější dny ${r2(b.oos.mean)}).</p>` : ''}
      ${res.verdict.low !== undefined ? `<p class="hint">Zkouška náhody: když se ${res.grid.length > 1 ? 'novější dny' : 'dny'} náhodně namíchají, průměr na obchod vyjde v 95 % případů aspoň ${r2(res.verdict.low)}. Nad nulou = výsledek nestojí na pár dnech. Neví ale, kolik filtrů jsi předtím vyzkoušel: čím víc jich zkusíš, tím spíš některý vyjde jen náhodou.${res.grid.length > 1 ? ` Nastavení je vybrané z ${res.grid.length} kombinací podle starších dnů, proto se zkouší jen na novějších.` : ''}</p>` : ''}
      ${equitySvg(res)}</div>`;
  }

  // Výsledek rozpadnutý podle zvolené vlastnosti; řádky, ze kterých je výsledek nahoře, jsou zvýrazněné.
  function breakdownCard(res, cfg) {
    if (!res || !res.ok) return '';
    const b = res.breakdown, name = (ST.BY.find(x => x[0] === b.by) || ['', ''])[1];
    const rows = b.rows.map((h, i) => `<tr class="${h.used ? 'hl' : ''}"><td>${esc(h.label)}</td><td class="num">${h.stats.all.n}</td>${rCell(h.stats.all.mean)}${rCell(h.stats.is.mean)}${rCell(h.stats.oos.mean)}<td class="num ${cls(h.stats.all.sum)}">${r2(h.stats.all.sum)}</td><td class="num">${pct(h.stats.all.win)}</td><td>${h.filter ? `<a href="#" class="goto" data-st-act="by-filter" data-i="${i}">přidat jako filtr</a>` : ''}</td></tr>`).join('');
    const note = b.by === 'time' ? 'Hodina = začátek signální svíčky v Berlíně. ' : b.by === 'level' ? 'U jedné M2 může být víc hladin, řádky se proto překrývají. ' : b.by === 'risk' ? 'Velikost SL = vzdálenost od vstupu, už po úpravě SL nejmíň / nejvýš. ' : '';
    const adds = b.by === 'time' ? 'Přidané hodiny se sčítají s těmi, které už ve filtrech jsou. ' : 'Přidaný řádek nahradí dosavadní filtr na tuhle vlastnost. ' + (b.by === 'level' ? '' : 'Svíčka, která testuje víc M2, může být ve víc řádcích. ');
    return `<div class="card"><div class="hero-head"><span class="hero-title">Kde setup funguje?</span><span class="muted">rozpad výsledku podle</span>
        <select data-st="by||v">${ST.BY.map(([k, l]) => `<option value="${esc(k)}"${k === cfg.by ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></div>
      ${rows ? '' : '<p class="muted">Není co rozpadnout, filtrům nevyhověl žádný obchod.</p>'}
      <div class="table-scroll"${rows ? '' : ' hidden'}><table class="items"><thead><tr><th>${esc(name)}</th><th class="num">Obchodů</th><th class="num" title="${PER_TRADE_TIP}">${PER_TRADE}</th><th class="num">Starší dny</th><th class="num">Novější dny</th><th class="num">Součet všech obchodů</th><th class="num">Ziskových</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
      <p class="hint">${note}${adds}Ostatní filtry platí, jen filtr na tuhle vlastnost ne. Zvýrazněné jsou řádky, ze kterých je výsledek nahoře. Řádku věř, jen když vydělává ve starších i novějších dnech a má aspoň ${ST.MIN_TRADES} obchodů: z mnoha řádků některý vyjde dobře i náhodou.</p></div>`;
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
    const rows = res.trades.map(t => `<tr class="rt-occ${st.chart && st.chart.idx === t.idx ? ' hl' : ''}" data-st-occ="${t.idx}" title="Klik = graf"><td class="mono">${esc(czDate(t.day))}</td><td><span class="pill side ${t.side}">${t.side}</span></td><td class="mono">${esc(t.at || '—')}</td><td class="num mono">${price(t.price)}</td><td class="num mono">${price(t.sl)}</td><td class="num">${num(t.risk)}</td><td class="num mono">${price(t.target)}</td>${rCell(t.r)}<td>${HOW[t.how] || '—'}</td><td class="muted">${t.oos ? 'novější dny' : 'starší dny'}</td></tr>`).join('');
    return `<details class="card" open><summary class="hero-title">Obchody (${res.trades.length})</summary>${chartPanel(res, views)}
      <div class="table-scroll rt-list"><table class="items"><thead><tr><th>Den</th><th>Směr</th><th>Vstup</th><th class="num">Cena</th><th class="num">SL</th><th class="num">Velikost SL (b)</th><th class="num">Cíl</th><th class="num">Výsledek obchodu</th><th>Konec</th><th>Období</th></tr></thead><tbody>${rows}</tbody></table></div></details>`;
  }

  const HOW = { sl: 'SL', target: 'cíl', be: 'půlka cíl, zbytek BE', time: 'konec dne' };
  function chartPanel(res, views) {
    const c = st.chart, tr = c && res.trades.find(t => t.idx === c.idx);
    const exit = tr && { sl: tr.sl, target: tr.target, text: `M2 + OF · SL ${num(tr.risk)} b · ${tr.how === 'time' ? 'zavřeno na konci dne' : 'konec: ' + HOW[tr.how]} · výsledek ${r2(tr.r)}` };
    if (!c) return '';
    const head = `<div class="rt-chart-head"><b>${c.o ? `${esc(czDate(c.o.day))} · ${c.o.side}` : 'Graf'}</b><a href="#" class="goto" data-st-act="chart-close">zavřít graf</a></div>`;
    if (c.loading) return `<div class="rt-chart">${head}<p class="muted">Načítám svíčky dne…</p></div>`;
    if (c.error) return `<div class="rt-chart">${head}<p class="error">${esc(c.error)}</p></div>`;
    return `<div class="rt-chart">${head}${window.LabScreens.retest.occChart({ ...c.o, levels: chartLevels(c.o, res), exit }, c.data, { e: 'A' }, retestParams(views))}</div>`;
  }

  // Hladiny do grafu: vybrané filtrem plně, ostatní u M2 obrysem. VA 30M a HVN jsou skoro všude, kreslí se jen vybrané.
  function chartLevels(o, res) {
    const want = res.cfg.filters.filter(x => x.type === 'level' && x.on && x.has === 'yes' && (x.scope === 'all' || x.scope === o.side)).map(x => ({ ...x, dist: ST.isRange(x.dist) ? x.dist.to : x.dist }));
    return (o.lv || []).map(z => ({ ...z, main: want.some(x => ST.levelFits(x, z)) })).filter(z => z.main || !['VA30', 'HVN', 'pHVN'].includes(z.type)).sort((a, b) => b.main - a.main);
  }

  function render(ctx) {
    const views = ctx.views, cfg = cfgOf(views);
    return dataCard(views) + strategyCard(cfg) + filterCard(cfg, views) + `<p class="hint" id="stRun">${esc(st.running || '')}</p><div id="stOut"${st.running ? ' class="st-stale"' : ''}>` + resultCard(st.result, retestParams(views).minRiskTicks * ((st.info && st.info.tick) || 0.25)) + breakdownCard(st.result, cfg) + stepsCard(st.result) + gridCard(st.result) + tradesCard(st.result, views) + '</div>';
  }

  // ------------------------------------------------------------- běh

  async function load(api, force) {
    if (!window.labAPI || !window.labAPI.testerPrepare) return;
    st.loading = true; st.error = null; st.progress = null;
    if (force) { st.info = null; st.result = null; st.runKey = null; }
    setRunning('');
    api.render();
    const res = await window.labAPI.testerPrepare(dataParams(api.views)).catch(() => null);
    st.loading = false;
    if (res && res.cancelled) st.paramsSeen = JSON.stringify(dataParams(api.views));   // Zastavit = nenačítat hned znovu
    if (res && res.ok) { if (res.key !== st.key) { st.chart = null; st.runKey = null; } st.key = res.key; st.info = res.info; }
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
    if (!st.key) return;
    const cfg = cfgOf(api.views), runKey = st.key + '|' + JSON.stringify(cfg);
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

  async function showChart(api, idx) {
    if (st.chart && st.chart.idx === idx) { st.chart = null; api.render(); return; }
    st.chart = { idx, loading: true };
    api.render();
    const o = await window.labAPI.testerOccurrence(st.key, idx);
    if (!o) { st.chart = { idx, error: 'Výskyt už není v paměti – načti data znovu.' }; api.render(); return; }
    const root = st.info.coverage.root, key = root + '|' + o.day;
    if (!st.days.has(key)) {
      const res = await window.labAPI.retestDay(root, o.day);
      if (!res || !res.ok) { if (st.chart && st.chart.idx === idx) st.chart = { idx, o, error: (res && res.error) || 'Den se nepodařilo načíst.' }; api.render(); return; }
      st.days.set(key, res);
      if (st.days.size > 20) st.days.delete(st.days.keys().next().value);
    }
    if (st.chart && st.chart.idx === idx) { st.chart = { idx, o, data: st.days.get(key) }; api.render(); }
  }

  // Data se načtou při prvním otevření a při každé změně nastavení M2 retestu (worker je má v paměti).
  function mount(api) {
    if (!window.labAPI || !window.labAPI.testerPrepare) return;
    if (!st.bound) {
      st.bound = true;
      window.labAPI.onTesterProgress(p => {
        if (p.phase === 'run') { if (st.running) setRunning(`Přepočítávám výsledek: ${p.done} z ${p.total} kombinací…`); return; }
        st.progress = p;
        if (st.loading) api.render();
      });
    }
    const want = JSON.stringify(dataParams(api.views));
    if (st.loading || want === st.paramsSeen) { compute(api); return; }
    st.paramsSeen = want;
    load(api, false);
  }

  // ------------------------------------------------------------- ovládání

  // data-st = "cesta|část": sp|klíč|v, sp|klíč|from, f|i|klíč|v, stop||v …
  function setAt(cfg, path, part, raw) {
    const [a, b, c] = path;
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
    else if (a === 'sp' || a === 'ex') cfg[a][b] = read(cfg[a], b);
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
    const cfg = cfgOf(api.views);
    setAt(cfg, parts, part, t.type === 'checkbox' ? t.checked : t.value);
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
    const lta = e.target.closest && e.target.closest('[data-rt="lta-dir"],[data-rt="lta-dir-off"]');
    if (lta) { const R = window.LabScreens.retest; (lta.dataset.rt === 'lta-dir' ? R.chooseArchive(api) : R.setArchive(api, null, null)); return; }
    const t = e.target.closest && e.target.closest('[data-st-act],[data-st-range],[data-st-occ]');
    if (!t) return;
    if (t.dataset.stOcc !== undefined) { showChart(api, Number(t.dataset.stOcc)); return; }
    e.preventDefault();
    if (t.dataset.stRange !== undefined) {
      const path = t.dataset.stRange.split('|'), cfg = cfgOf(api.views);
      const own = path[0] === 'sp' || path[0] === 'ex', holder = own ? cfg[path[0]] : cfg.filters[Number(path[1])], key = path[path.length - 1];
      if (!holder) return;
      const cur = holder[key];
      const def = path[0] === 'ex' ? ST.EXIT.find(f => f.key === key) : path[0] === 'sp' ? ST.strategyOf(cfg.strategy).params.find(f => f.key === key) : ST.filterOf(holder.type).fields.find(f => f.key === key);
      holder[key] = ST.isRange(cur) ? (def.range && cur.from === def.range.from ? def.def : cur.from) : def.range && cur === def.def ? { ...def.range } : { from: cur, to: Math.min(def.max, cur + (def.int ? 4 : 2) * (def.int ? 1 : 0.5)), step: def.int ? 1 : 0.5 };
      save(api, ST.clean(cfg));
      api.render(); compute(api);
      return;
    }
    const act = t.dataset.stAct;
    if (act === 'load') load(api, true);
    else if (act === 'stop') window.labAPI.testerStop();
    else if (act === 'chart-close') { st.chart = null; api.render(); }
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
  window.LabScreens.tester = { title: 'Strategy tester', question: 'Jak by strategie s mými filtry vyšla na celé historii trhu?', standalone: true, render, mount, onClick, onChange, _state: st, setAt };
})();
