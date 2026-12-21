'use strict';
// Strategy tester (docs/zadani-log/ZADANI_LAB_STRATEGY_TESTER.md): strategie, jejich
// parametry, katalog filtrů a vyhodnocení. Čisté funkce nad řádky z LabRetestEval.scan
// – detektor a simulace se tu nepočítají znovu, jen se vybírá a filtruje.

(function (root, factory) {
  const isNode = typeof module !== 'undefined' && module.exports;
  const api = isNode ? factory(require('./retest-sim.js'), require('./retest-eval.js'), require('./retest-detect.js')) : factory(root.LabRetestSim, root.LabRetestEval, root.LabRetestDetect);
  if (isNode) module.exports = api;
  if (root) root.LabStrategyTester = api;
}(typeof globalThis !== 'undefined' ? globalThis : this, function (S, E, D) {

  const MAX_COMBOS = 300, MIN_TRADES = 30, MAX_EMA = 20;
  const MIN = 60000;

  // ------------------------------------------------------------- strategie

  // Číselné parametry jdou zadat jako hodnota, nebo rozsah { from, to, step }.
  const STRATEGIES = [{
    id: 'm2of', label: 'M2 + OF',
    desc: 'Návrat k M2; testovací svíčka otestuje M2 a zavře nad svým VPOC (vstup A). Zóna pod M2 není podmínka, přidáš ji filtrem Hladiny. Vstup marketem na zavření, nad limitem z nastavení limitem nad VPOC.',
    entry: 'A',
    params: [
      { key: 'closePoc', label: 'Zavření nad VPOC svíčky (ticků, aspoň)', type: 'num', def: 1, min: 1, max: 40, int: true },
      { key: 'delta', label: 'Delta svíčky', type: 'choice', def: 'any', options: [['any', 'libovolná'], ['with', 've směru obchodu'], ['against', 'proti směru obchodu']] },
      { key: 'deltaMin', label: '|Delta| aspoň', type: 'num', def: 0, min: 0, max: 100000, int: true, hint: 'Platí, když delta není „libovolná“.' },
      { key: 'volK', label: 'Objem × medián 20 svíček (aspoň)', type: 'num', def: 0, min: 0, max: 20 },
      { key: 'testMax', label: 'Nejvýš kolikátý test M2', type: 'num', def: 10, min: 1, max: 10, int: true }
    ]
  }];
  const strategyOf = id => STRATEGIES.find(s => s.id === id) || STRATEGIES[0];

  // Signál strategie m2of z řádku výskytu; vrací false = signál nevznikl.
  function signalOk(row, v) {
    const g = row.sig;
    if (!g || g.closePoc === null || g.closePoc < v.closePoc) return false;
    if (row.testNo > v.testMax) return false;
    if (v.delta !== 'any') {
      if (g.delta === null) return false;
      const x = v.delta === 'with' ? g.delta : -g.delta;
      if (!(x > 0 && x >= v.deltaMin)) return false;
    }
    if (v.volK > 0 && !(g.volK !== null && g.volK >= v.volK)) return false;
    return true;
  }

  // ------------------------------------------------------------- filtry

  // Zóny a hladiny mají vlastní filtr (level), v Kontextu nejsou.
  const CTX_DIMS = E.DIMS.filter(d => d.buckets && d.key !== 'side' && !d.mp && !E.ZONE_DIMS.includes(d.key));
  const MP_DIMS = E.DIMS.filter(d => d.mp || d.key === 'openVa');
  const isDim = x => x.type === 'ctx' || x.type === 'mp';
  // Hladiny filtru: [klíč, popis, typ v row.lv, skupina LTA].
  const LTA_NOTE = { ID: 'ID (včerejšek)', Y: 'Y (rok)', W: 'W (týden)', M: 'M (měsíc)', Gamma: 'Gamma (Put Wall, Call Wall, L…)' };
  const LEVELS = [
    ['lta', 'LTA: jakákoli úroveň', 'LTA', null],
    ...D.LTA_GROUPS.map(g => ['lta:' + g, 'LTA: ' + (LTA_NOTE[g] || g), 'LTA', g]),
    ['VPOC30', 'VPOC 30M (dnešní)', 'VPOC30'], ['pVPOC30', 'VPOC 30M z minulých dnů (netest)', 'pVPOC30'],
    ['pVPOC', 'VPOC minulých dnů', 'pVPOC'], ['pVA', 'VA minulých dnů', 'pVA'], ['VA30', 'VA 30M (dnešní, skoro vždy)', 'VA30'],
    ['HVN', 'HVN (dnešní)', 'HVN'], ['pHVN', 'HVN minulých dnů', 'pHVN']
  ];
  const levelOf = key => LEVELS.find(l => l[0] === key) || LEVELS[0];
  const isLevel = (key, z) => { const l = levelOf(key); return z.type === l[2] && (!l[3] || z.group === l[3]); };
  const LEVEL_MAX = 40;   // ticků; dál worker hladiny k M2 nehledá
  // Hladina splní vzdálenost a stav filtru?
  const levelFits = (x, z) => isLevel(x.level, z) && z.gap <= x.dist && (x.state === 'any' || (z.tested !== null && z.tested === (x.state === 'tested')));

  const SCOPES = [['all', 'všechny obchody'], ['long', 'jen long'], ['short', 'jen short']];
  const FILTERS = [
    { type: 'ema', label: 'EMA', fields: [
      { key: 'period', label: 'Perioda', type: 'num', def: 50, min: 2, max: 1000, int: true },
      { key: 'tf', label: 'Timeframe (min)', type: 'num', def: 5, min: 1, max: 1440, int: true },
      { key: 'mode', label: 'Podmínka', type: 'choice', def: 'slope', options: [['slope', 'EMA jde ve směru obchodu'], ['price', 'cena je na straně směru obchodu'], ['both', 'obojí']] },
      { key: 'bars', label: 'Směr za posledních (svíček TF)', type: 'num', def: 3, min: 1, max: 100, int: true },
      { key: 'maxDist', label: 'Cena nejvýš od EMA (ticků, 0 = bez limitu)', type: 'num', def: 0, min: 0, max: 10000, int: true }
    ] },
    { type: 'time', label: 'Obchodní hodiny', fields: [
      { key: 'from', label: 'Signál od (Berlín)', type: 'time', def: '15:30' },
      { key: 'to', label: 'Signál do (Berlín)', type: 'time', def: '17:00' }
    ] },
    { type: 'level', label: 'Hladiny u M2', fields: [
      { key: 'level', label: 'Hladina', type: 'choice', def: 'lta', options: LEVELS.map(l => [l[0], l[1]]) },
      { key: 'has', label: 'Podmínka', type: 'choice', def: 'yes', options: [['yes', 'je u M2'], ['no', 'není u M2']] },
      { key: 'dist', label: 'Nejdál od M2 (ticků, 0 = dotyk)', type: 'num', def: 8, min: 0, max: LEVEL_MAX, int: true, hint: 'Hladina se M2 dotýká, nebo leží nejvýš tolik ticků pod ní (u shortu nad ní).' },
      { key: 'state', label: 'Hladina ten den před M2', type: 'choice', def: 'any', options: [['any', 'je to jedno'], ['fresh', 'netestovaná'], ['tested', 'už testovaná']] }
    ] },
    { type: 'ctx', label: 'Kontext', fields: [
      { key: 'dim', label: 'Co', type: 'choice', def: CTX_DIMS[0].key, options: CTX_DIMS.map(d => [d.key, d.label]) },
      { key: 'bucket', label: 'Hodnota', type: 'bucket', def: 0 }
    ] },
    { type: 'mp', label: 'Market Profile', fields: [
      { key: 'dim', label: 'Co', type: 'choice', def: MP_DIMS[MP_DIMS.length - 3].key, options: MP_DIMS.map(d => [d.key, d.label]) },
      { key: 'bucket', label: 'Hodnota', type: 'bucket', def: 0 }
    ] }
  ];
  const filterOf = type => FILTERS.find(f => f.type === type);
  const bucketsOf = dim => { const d = E.DIMS.find(x => x.key === dim); return d && d.buckets ? d.buckets : []; };

  // ------------------------------------------------------------- čištění konfigurace

  const isRange = v => v && typeof v === 'object' && 'from' in v;
  function cleanNum(f, v) {
    const one = x => {
      let n = typeof x === 'string' ? Number(x.replace(',', '.')) : Number(x);
      if (!Number.isFinite(n)) return f.def;
      if (f.int) n = Math.round(n);
      return Math.min(f.max, Math.max(f.min, n));
    };
    if (isRange(v)) {
      const from = one(v.from), to = one(v.to), step = Math.abs(Number(String(v.step).replace(',', '.'))) || (f.int ? 1 : 0.5);
      return { from: Math.min(from, to), to: Math.max(from, to), step: f.int ? Math.max(1, Math.round(step)) : step };
    }
    return one(v);
  }
  function cleanField(f, v) {
    if (f.type === 'num') return cleanNum(f, v === undefined || v === null || v === '' ? f.def : v);
    if (f.type === 'choice') return f.options.some(o => o[0] === v) ? v : f.def;
    if (f.type === 'time') return /^([01]\d|2[0-3]):[0-5]\d$/.test(String(v || '')) ? v : f.def;
    if (f.type === 'bucket') { const n = Number(v); return Number.isInteger(n) && n >= 0 ? n : f.def; }
    return f.def;
  }
  // Filtry zón uložené do 0.5.211 v Kontextu → filtr Hladiny; co převést nejde, vypadne.
  const OLD_ZONE = ['VA30', 'VPOC30', 'HVN', 'pVA', 'pVPOC', 'pHVN', 'pVPOC30', 'lta'];
  function migrate(x) {
    if (!x || x.type !== 'ctx' || !E.ZONE_DIMS.includes(x.dim)) return x;
    const b = Number(x.bucket), level = o => ({ type: 'level', on: x.on, scope: x.scope, ...o });
    if (x.dim === 'zoneType' && OLD_ZONE[b]) return level({ level: OLD_ZONE[b] });
    if (x.dim === 'ltaGroup' && D.LTA_GROUPS[b]) return level({ level: 'lta:' + D.LTA_GROUPS[b] });
    if (x.dim === 'vpocNear' || x.dim === 'hvnNear') return level({ level: x.dim === 'vpocNear' ? 'VPOC30' : 'HVN', has: b ? 'yes' : 'no' });
    return null;
  }
  function cleanFilter(raw) {
    const x = migrate(raw), def = filterOf(x && x.type);
    if (!def) return null;
    const out = { type: def.type, on: x.on !== false, scope: SCOPES.some(s => s[0] === x.scope) ? x.scope : 'all' };
    for (const f of def.fields) out[f.key] = cleanField(f, x[f.key]);
    if (isDim(def) && out.bucket >= bucketsOf(out.dim).length) out.bucket = 0;
    return out;
  }
  // Část dne, kterou worker projde (Berlín). Seance je 0:00–23:00; hodinu na začátku potřebuje profil před oknem.
  const HOURS = { from: '08:00', to: '22:00' };
  function cleanHours(h) {
    const ok = v => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(v || ''));
    return h && ok(h.from) && ok(h.to) && h.from >= '01:00' && h.to <= '23:00' && minutesOf(h.to) - minutesOf(h.from) >= 30 ? { from: h.from, to: h.to } : { ...HOURS };
  }
  // Parametry dat testeru = nastavení M2 retestu, ale vlastní hodiny a všechny hladiny jako volitelný filtr.
  const dataParams = (retest, cfg) => ({ ...retest, window: 'fixed', winFrom: clean(cfg).hours.from, winTo: clean(cfg).hours.to, zoneSource: 'both', maxZoneGap: LEVEL_MAX });

  function clean(cfg) {
    const c = cfg && typeof cfg === 'object' ? cfg : {};
    const st = strategyOf(c.strategy);
    const sp = {};
    for (const f of st.params) sp[f.key] = cleanField(f, c.sp && c.sp[f.key]);
    return {
      strategy: st.id, sp, hours: cleanHours(c.hours),
      stop: S.STOPS.some(s => s.key === c.stop) ? c.stop : 'S1',
      target: S.TARGETS.some(t => t.key === c.target) ? c.target : 'r2',
      filters: (Array.isArray(c.filters) ? c.filters : []).slice(0, 20).map(cleanFilter).filter(Boolean)
    };
  }

  // ------------------------------------------------------------- rozsahy (mřížka)

  const valuesOf = v => { if (!isRange(v)) return [v]; const out = []; for (let x = v.from; x <= v.to + 1e-9 && out.length < 1000; x += v.step) out.push(Math.round(x * 1e6) / 1e6); return out; };
  // Všechny kombinace hodnot; každá = { sp, filters } s čísly místo rozsahů.
  // Rozsah pole, které se teď nepoužije, se nezkouší (jen by násobil stejné kombinace).
  const fieldActive = (x, key) => x.on && !(x.type === 'ema' && ((key === 'bars' && x.mode === 'price') || (key === 'maxDist' && x.mode === 'slope')));
  function combos(cfgIn) {
    const cfg = { ...cfgIn, sp: { ...cfgIn.sp }, filters: cfgIn.filters.map(x => ({ ...x })) };
    if (cfg.sp.delta === 'any' && isRange(cfg.sp.deltaMin)) cfg.sp.deltaMin = cfg.sp.deltaMin.from;
    for (const x of cfg.filters) for (const f of filterOf(x.type).fields) if (isRange(x[f.key]) && !fieldActive(x, f.key)) x[f.key] = x[f.key].from;
    const dims = [];
    for (const k of Object.keys(cfg.sp)) if (isRange(cfg.sp[k])) dims.push({ at: ['sp', k], label: strategyOf(cfg.strategy).params.find(f => f.key === k).label, vals: valuesOf(cfg.sp[k]) });
    cfg.filters.forEach((x, i) => { for (const f of filterOf(x.type).fields) if (isRange(x[f.key])) dims.push({ at: ['f', i, f.key], label: `${filterOf(x.type).label} ${i + 1}: ${f.label}`, vals: valuesOf(x[f.key]) }); });
    const total = dims.reduce((a, d) => a * d.vals.length, 1);
    if (total > MAX_COMBOS) return { error: `Rozsahy dávají ${total} kombinací, víc než ${MAX_COMBOS}. Zmenši rozsah nebo zvětši krok.`, dims, total };
    let list = [{ sp: { ...cfg.sp }, filters: cfg.filters.map(x => ({ ...x })), values: [] }];
    for (const d of dims) {
      const next = [];
      for (const c of list) for (const v of d.vals) {
        const n = { sp: { ...c.sp }, filters: c.filters.map(x => ({ ...x })), values: [...c.values, v] };
        if (d.at[0] === 'sp') n.sp[d.at[1]] = v; else n.filters[d.at[1]][d.at[2]] = v;
        next.push(n);
      }
      list = next;
    }
    return { dims, total, list };
  }

  // ------------------------------------------------------------- EMA

  // bars = [[konec svíčky ms, close, kontrakt], …] chronologicky (všechny načtené dny).
  // Svíčka TF končí na násobku TF od epochy (u TF, který dělí den, od půlnoci UTC); EMA z close TF svíček. Jiný kontrakt
  // = EMA začíná znovu (rozdíl cen mezi kontrakty by ji zkreslil).
  function emaSeries(bars, period, tf) {
    const ms = tf * MIN, ends = [], ema = [], seg = [];   // seg = index první svíčky TF téhož kontraktu
    const k = 2 / (period + 1);
    let cur = null, close = null, e = null, n = 0, contract = null, first = 0;
    const push = () => { n++; e = e === null ? close : close * k + e * (1 - k); ends.push(cur); ema.push(n >= period ? e : NaN); seg.push(first); };
    for (const [t, c, ct] of bars) {
      const end = Math.ceil(t / ms) * ms;
      if (cur !== null && (end !== cur || ct !== contract)) push();
      if (ct !== contract) { e = null; n = 0; contract = ct; first = ends.length; }
      cur = end; close = c;
    }
    if (cur !== null) push();
    return { ends: Float64Array.from(ends), ema: Float64Array.from(ema), seg: Int32Array.from(seg) };
  }
  // Index poslední TF svíčky uzavřené nejpozději v čase t (−1 = žádná).
  function closedAt(series, t) {
    let lo = 0, hi = series.ends.length - 1, ans = -1;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (series.ends[m] <= t) { ans = m; lo = m + 1; } else hi = m - 1; }
    return ans;
  }
  function emaStore(bars) {
    const memo = new Map();
    // Nejdéle nepoužitá řada vypadne – jinak by rozsah period držel stovky MB.
    const get = (period, tf) => {
      const key = period + '/' + tf, hit = memo.get(key) || emaSeries(bars, period, tf);
      memo.delete(key); memo.set(key, hit);
      if (memo.size > MAX_EMA) memo.delete(memo.keys().next().value);
      return hit;
    };
    get.memo = memo;
    return get;
  }

  // ------------------------------------------------------------- filtr nad řádkem

  const minutesOf = hhmm => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));
  function passes(x, row, ema, tick) {
    if (!x.on) return true;
    if (x.scope !== 'all' && x.scope !== row.side) return true;
    const dir = row.side === 'long' ? 1 : -1;
    if (x.type === 'ema') {
      const s = ema(x.period, x.tf), i = closedAt(s, row.sig.t);
      if (i < 0 || Number.isNaN(s.ema[i])) return false;
      if (x.mode !== 'price') { const j = i - x.bars; if (j < (s.seg ? s.seg[i] : 0) || Number.isNaN(s.ema[j]) || !((s.ema[i] - s.ema[j]) * dir > 0)) return false; }
      if (x.mode !== 'slope') {
        const dist = (row.sig.close - s.ema[i]) * dir;
        if (!(dist > 0)) return false;
        if (x.maxDist > 0 && dist / tick > x.maxDist + 1e-9) return false;
      }
      return true;
    }
    if (isDim(x)) return row.ctx[x.dim] === x.bucket;
    if (x.type === 'level') {
      // Den bez téhle hladiny v datech = neznámé, neprojde ani „není u M2“.
      if (!hasLevel(row, x.level)) return false;
      return (row.lv || []).some(z => levelFits(x, z)) === (x.has === 'yes');
    }
    if (x.type === 'time') { const m = signalMinute(row), a = minutesOf(x.from), b = minutesOf(x.to); return a > b ? m >= a || m < b : m >= a && m < b; }
    return true;
  }
  // Začátek signální svíčky v minutách dne (Berlín).
  const signalMinute = row => (minutesOf(row.entries.A.signalAt || '00:00') + 1439) % 1440;
  // row.known = skupiny LTA, které v okamžiku potvrzení M2 v archivu byly.
  function hasLevel(row, key) {
    const l = levelOf(key);
    if (l[2][0] === 'p') return row.prior !== false;   // hladiny minulých dnů (díra v datech, roll = neznámé)
    return l[2] !== 'LTA' || (l[3] ? (row.known || []).includes(l[3]) : (row.known || []).length > 0);
  }
  // Všechny filtry najednou: víc obchodních hodin se sčítá (stačí jedny z těch, které na obchod platí), ostatní musí platit všechny.
  function passesAll(filters, row, ema, tick) {
    const times = filters.filter(x => x.type === 'time' && x.on && (x.scope === 'all' || x.scope === row.side));
    if (times.length && !times.some(x => passes(x, row, ema, tick))) return false;
    return filters.every(x => x.type === 'time' || passes(x, row, ema, tick));
  }

  // ------------------------------------------------------------- vyhodnocení

  // Jedna signální svíčka může testovat víc M2 najednou: je to jeden obchod, platí nejnovější M2.
  function oneTrade(list) {
    const best = new Map(), key = t => t.row.day + t.row.side + t.row.sig.t, m2 = t => (t.row.t ? t.row.t.m2 : 0);
    for (const t of list) { const b = best.get(key(t)); if (!b || m2(t) > m2(b)) best.set(key(t), t); }
    return list.filter(t => best.get(key(t)) === t);
  }

  // rows = řádky scan (s idx), ema = emaStore, opts = { split, dayCount, tick, seed }.
  function evaluate(rows, ema, cfg, opts) {
    const st = strategyOf(cfg.strategy), ei = S.ENTRIES.findIndex(e => e.key === st.entry);
    const si = S.STOPS.findIndex(s => s.key === cfg.stop), ti = S.TARGETS.findIndex(t => t.key === cfg.target);
    const tradeOf = row => { const sim = row.sim[ei] && row.sim[ei][si]; const r = sim ? sim.R[ti] : NaN; return r === r ? { row, di: row.di, r } : null; };
    const base = [];
    for (const row of rows) if (row.entries[st.entry] && row.entries[st.entry].filled && signalOk(row, cfg.sp)) { const t = tradeOf(row); if (t) base.push(t); }
    const statsOf = list => {
      const a = list.filter(x => x.di < opts.split), b = list.filter(x => x.di >= opts.split);
      return { all: E.statsOf(list, opts.dayCount), is: E.statsOf(a, opts.split), oos: E.statsOf(b, opts.dayCount - opts.split) };
    };
    // base zůstává se všemi M2 (filtr může vybrat jen jednu z nich), sloučení až po filtrech.
    const apply = (list, filters) => oneTrade(list.filter(t => passesAll(filters, t.row, ema, opts.tick)));
    const final = apply(base, cfg.filters);
    return { base, final, stats: statsOf(final), baseStats: statsOf(oneTrade(base)), statsOf, apply };
  }

  // tried > 1 = kombinace je vybraná podle výběru, jeho čísla jsou tedy nadsazená:
  // jistota se počítá jen z ověření a to musí mít samo dost obchodů.
  function verdictOf(s, list, seed, tried = 1) {
    if (!s.all.n) return { key: 'few', text: 'Filtrům nevyhověl žádný obchod.' };
    if (s.all.n < MIN_TRADES) return { key: 'few', text: `Jen ${s.all.n} obchodů – na závěr je potřeba aspoň ${MIN_TRADES}.` };
    if (!s.is.n) return { key: 'few', text: 'Ve starších dnech není žádný obchod, není co porovnat.' };
    if (tried > 1 && s.is.mean > 0 && s.oos.n < MIN_TRADES) return { key: 'few', text: `Vybráno z ${tried} kombinací a v novějších dnech je jen ${s.oos.n} obchodů – na závěr je potřeba aspoň ${MIN_TRADES}.` };
    const low = E.bootstrapLow(tried > 1 && s.oos.n ? list.slice(-s.oos.n) : list, E.seeded(seed || 7));
    const isOk = s.is.mean > 0, oosOk = s.oos.n > 0 && s.oos.mean > 0;
    if (isOk && oosOk && low > 0) return { key: 'holds', low, text: 'Vydělává ve starších i v novějších dnech a nestojí to jen na pár dnech.' };
    if (isOk && oosOk) return { key: 'weak', low, text: 'Vydělává ve starších i v novějších dnech, ale málo přesvědčivě: může to být i náhoda.' };
    if (isOk) return { key: 'fails', low, text: 'Vydělává jen ve starších dnech, v novějších ne – nejspíš náhoda.' };
    return { key: 'loss', low, text: s.oos.n && s.oos.mean > 0 ? 'Ve starších dnech prodělává, v novějších vydělává – spolehnout se na to zatím nedá.' : s.oos.n ? 'Nevydělává ve starších ani v novějších dnech.' : 'Ve starších dnech nevydělává, v novějších není žádný obchod.' };
  }

  // Výsledek po hodinách (od :30, ať první hodina začíná otevřením New Yorku) nad obchody bez filtru Obchodní hodiny.
  function hoursOf(ev, cfg, dayStats) {
    const list = ev.apply(ev.base, cfg.filters.filter(x => x.type !== 'time')), by = new Map();
    for (const t of list) { const h = Math.floor((signalMinute(t.row) - 30) / 60); if (!by.has(h)) by.set(h, []); by.get(h).push(t); }
    const hhmm = m => { const x = (m + 1440) % 1440; return String(Math.floor(x / 60)).padStart(2, '0') + ':' + String(x % 60).padStart(2, '0'); };
    const final = new Set(ev.final);
    return [...by.keys()].sort((a, b) => a - b).map(h => ({ from: hhmm(h * 60 + 30), to: hhmm(h * 60 + 90), stats: dayStats(by.get(h)), used: by.get(h).filter(t => final.has(t)).length }));
  }

  const ST_num = v => (isRange(v) ? `${v.from}–${v.to}` : String(v));
  const filterText = x => {
    const sc = x.scope === 'all' ? '' : x.scope === 'long' ? ' (long)' : ' (short)';
    if (x.type === 'ema') {
      const what = x.mode === 'slope' ? `jde ve směru (${x.bars} sv.)` : x.mode === 'price' ? 'cena na straně směru' : `jde ve směru (${x.bars} sv.) a cena na jeho straně`;
      return `EMA ${x.period} (${x.tf} min) ${what}${x.mode !== 'slope' && x.maxDist > 0 ? `, nejvýš ${x.maxDist} ticků` : ''}${sc}`;
    }
    if (isDim(x)) { const d = E.DIMS.find(z => z.key === x.dim); return `${d ? d.label : x.dim}: ${bucketsOf(x.dim)[x.bucket]}${sc}`; }
    if (x.type === 'time') return `Obchodní hodiny ${x.from}–${x.to}${sc}`;
    if (x.type === 'level') return `${levelOf(x.level)[1]} ${x.has === 'yes' ? 'je' : 'není'} u M2 ${x.dist ? `(do ${ST_num(x.dist)} ticků)` : '(dotyk)'}${x.state === 'any' ? '' : x.state === 'fresh' ? ', netestovaná' : ', už testovaná'}${sc}`;
    return x.type;
  };

  // Hlavní běh nad hotovými řádky: mřížka kombinací, pro vybranou (první / jedinou)
  // detail – verdikt, equity, co udělal každý filtr, obchody.
  function run(rows, ema, cfgIn, opts) {
    const cfg = clean(cfgIn);
    const cb = combos(cfg);
    if (cb.error) return { ok: false, error: cb.error };
    const grid = cb.list.map((c, i) => {
      const ev = evaluate(rows, ema, { ...cfg, sp: c.sp, filters: c.filters }, opts);
      return { i, values: c.values, stats: ev.stats };
    });
    // Detail: bez rozsahu jediná kombinace; s rozsahem nejlepší podle VÝBĚRU (ověření se nedívá).
    const best = grid.length === 1 ? grid[0] : grid.filter(g => g.stats.is.n >= MIN_TRADES).sort((a, b) => b.stats.is.mean - a.stats.is.mean)[0];
    const pick = best ? best.i : 0;
    const chosen = cb.list[pick], dcfg = { ...cfg, sp: chosen.sp, filters: chosen.filters };
    const ev = evaluate(rows, ema, dcfg, opts);
    // Co udělal každý filtr: všechny filtry bez něj → se všemi.
    const active = dcfg.filters.map((x, i) => ({ x, i })).filter(z => z.x.on);
    const steps = active.map(({ x, i }) => {
      const without = ev.apply(ev.base, dcfg.filters.filter((_, k) => k !== i));
      const alone = ev.apply(ev.base, [x]);
      // Víc obchodních hodin se sčítá, „bez něj“ by tedy ukazovalo něco jiného než u ostatních filtrů.
      const summed = x.type === 'time' && active.filter(z => z.x.type === 'time').length > 1;
      return { i, summed, text: filterText(x), without: ev.statsOf(without), alone: ev.statsOf(alone) };
    });
    let eq = 0;
    const equity = ev.final.map(t => { eq += t.r; return Math.round(eq * 100) / 100; });
    const verdict = verdictOf(ev.stats, ev.final, opts.seed, grid.length);
    return {
      ok: true, cfg, pick, pickFallback: !best, dims: cb.dims.map(d => ({ label: d.label, vals: d.vals })), grid,
      verdict, stats: ev.stats, baseStats: ev.baseStats, steps, equity, hours: hoursOf(ev, dcfg, ev.statsOf),
      trades: ev.final.map(t => ({ idx: t.row.idx, di: t.di, day: t.row.day, side: t.row.side, at: t.row.entries.A.at, price: t.row.entries.A.price, r: t.r, oos: t.di >= opts.split }))
    };
  }

  return { LEVELS, LEVEL_MAX, HOURS, levelOf, isLevel, levelFits, hasLevel, dataParams, passesAll, STRATEGIES, FILTERS, SCOPES, CTX_DIMS, MP_DIMS, MAX_COMBOS, MIN_TRADES, strategyOf, filterOf, bucketsOf, clean, combos, fieldActive, valuesOf, isRange, signalOk, emaSeries, closedAt, emaStore, MAX_EMA, passes, evaluate, verdictOf, filterText, run };
}));
