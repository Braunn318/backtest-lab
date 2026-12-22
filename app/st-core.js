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
  // Signál se skládá z podmínek: kde se hledá, vzor svíček, VPOC, delta a objem. Vezme se první svíčka, která je splní.
  const STRATEGIES = [{
    id: 'm2of', label: 'M2 + OF',
    desc: 'Návrat k M2 a signální svíčka podle podmínek. Vezme se první svíčka, která je všechny splní. Zóna pod M2 není podmínka, přidáš ji filtrem Hladiny u M2.',
    params: [
      { key: 'where', label: 'Kde signál hledat', type: 'choice', def: 'test', options: [['test', 'jen testovací svíčka'], ['after', 'testovací, jinak další svíčka v M2'], ['later', 'jen další svíčky v M2 (testovací podmínky nesplnila)']],
        hint: 'Další svíčky v M2 = do dalšího testu, svíčka se M2 dotkne a nezavře za ní (pravidlo signální svíčky je v nastavení M2).' },
      { key: 'pattern', label: 'Vzor', type: 'choice', def: 'none', options: [['none', 'libovolná svíčka'], ['ib', 'Break IB: stop 1 tick nad inside barem'], ['ibc', 'Break IB se zavřením průrazové svíčky'], ['edge', 'limit na hranu M2 bez order flow']],
        hint: 'Break IB: podmínky platí pro inside bar, vstupuje se stopem při průrazu, bez čekání na zavření. Se zavřením: podmínky platí pro průrazovou svíčku a vstupuje se na jejím zavření (spíš AVE pattern).' },
      { key: 'fill', label: 'Vstup na zavření', type: 'choice', def: 'rule', options: [['rule', 'market, daleko od VPOC limit nad VPOC'], ['market', 'vždy market']],
        hint: 'Když svíčka zavře víc než „Limit nad VPOC“ ticků nad svým VPOC (nastavení Vstup), čeká se limitem.' },
      { key: 'closePoc', label: 'Zavření nad VPOC (ticků, 0 = nehlídá)', type: 'num', def: 1, min: 0, max: 40, int: true },
      { key: 'delta', label: 'Delta svíčky', type: 'choice', def: 'any', options: [['any', 'libovolná'], ['with', 've směru obchodu'], ['flip', 'otočí se (předchozí svíčka proti směru)'], ['against', 'proti směru obchodu']] },
      { key: 'deltaUnit', label: 'Velikost delty v', type: 'choice', def: 'pct', options: [['pct', '% objemu svíčky'], ['abs', 'kontraktech'], ['med', 'násobcích běžné |delta| (medián 20 svíček)']] },
      { key: 'deltaMin', label: 'Velikost delty aspoň (0 = nehlídá)', type: 'num', def: 0, min: 0, max: 100000, hint: 'U otočení se hlídá velikost delty signální svíčky. 20 % objemu = převaha kupců (u shortu prodejců) o pětinu objemu svíčky.' },
      { key: 'volK', label: 'Objem × medián 20 svíček', type: 'num', def: 0, min: 0, max: 20 },
      { key: 'testMax', label: 'Nejvýš kolikátý test M2', type: 'num', def: 1, min: 1, max: 10, int: true,
        hint: 'Jen pro limit na hranu M2 (P, KULDA). Signál ze svíček bere vždy jen první test M2.' },
      // Adam 22. 12.: vstup „musí být už na testu M2, ne kdesi úplně mimo“ (limit pod VPOC odjeté svíčky 4 body od M2).
      { key: 'entryMax', label: 'Vstup nejdál od hrany M2 (ticků, 0 = nehlídá)', type: 'num', def: 4, min: 0, max: 200, int: true, range: { from: 0, to: 8, step: 2 },
        hint: 'Obchod, jehož vstup (market nebo limit) leží dál za hranou M2 ve směru obchodu, se nepočítá. Vstup uvnitř M2 projde vždy.' },
      { key: 'sigBars', label: 'Signál nejpozději svíček po testu (0 = nehlídá)', type: 'num', def: 0, min: 0, max: 30, int: true, range: { from: 1, to: 5, step: 1 } }
    ]
  }];
  // Dřívější varianty vstupu M2 retestu jako hotová nastavení podmínek.
  const PRESETS = [
    { key: 'A', label: 'A: testovací svíčka zavře nad VPOC', sp: { where: 'test', pattern: 'none', fill: 'rule', closePoc: 1, delta: 'any', volK: 0 } },
    { key: 'B', label: 'B: pozdější svíčka v M2 zavře nad VPOC', sp: { where: 'later', pattern: 'none', fill: 'rule', closePoc: 1, delta: 'any', volK: 0 } },
    { key: 'C', label: 'C: delta se v M2 otočí, bez velikosti delty', sp: { where: 'after', pattern: 'none', fill: 'market', closePoc: 0, delta: 'flip', deltaMin: 0, volK: 0 } },
    { key: 'D', label: 'D: Break IB se zavřením nad VPOC', sp: { where: 'after', pattern: 'ibc', fill: 'rule', closePoc: 1, delta: 'any', volK: 0 } },
    { key: 'DS', label: 'Break IB: stop nad inside barem', sp: { where: 'after', pattern: 'ib', closePoc: 0, delta: 'any', volK: 0 } },
    { key: 'E', label: 'E: pozdější svíčka zavře nad VPOC a otočí deltu', sp: { where: 'later', pattern: 'none', fill: 'rule', closePoc: 1, delta: 'flip', deltaMin: 0, volK: 0 } },
    { key: 'P', label: 'P: limit na hranu M2 bez order flow', sp: { pattern: 'edge', testMax: 1 } },
    // KULDA M2 (Adam 22. 12.): limit tick před M2, SL tick za M2, sled dne (1:1, pak opačný směr 2:1, konec po SL, nejvýš 3).
    { key: 'K', label: 'KULDA M2: limit tick před M2, střídání směru, konec po SL', sp: { pattern: 'edge', testMax: 10 }, stop: 'S1', ex: { day: 'kulda', slOff: 1 }, data: { testTicks: 1, edgeOff: 1 } }
  ];
  // Používá se parametr při tomhle nastavení? (Skrytý se nezkouší v rozsazích a v okně se neukazuje.)
  function spActive(sp, key) {
    if (sp.pattern === 'edge') return key === 'pattern' || key === 'testMax';
    if (key === 'testMax') return false;
    if (key === 'sigBars') return sp.where !== 'test';
    if (key === 'fill') return sp.pattern !== 'ib';
    if (key === 'deltaUnit' || key === 'deltaMin') return sp.delta !== 'any';
    return true;
  }
  // ex = nastavení SL a cíle: KULDA se od P liší jen sledem dne.
  const presetOf = (sp, ex) => (sp.pattern === 'edge' && ex && ex.day === 'kulda' ? PRESETS.find(x => x.key === 'K')
    : PRESETS.find(x => !x.ex && Object.entries(x.sp).every(([k, v]) => !spActive(sp, k) || sp[k] === v) && (x.key !== 'P' ? sp.pattern !== 'edge' : true)));
  const SIG_KEYS = STRATEGIES[0].params.map(f => f.key);
  // SL a cíl jako parametry; 0 u „nejmíň / nejvýš“ = vypnuto.
  const KINDS = D.LEVEL_KINDS, KIND_LABEL = Object.fromEntries(KINDS.map(k => [k, k.startsWith('lta:') ? 'LTA ' + k.slice(4) : { VPOC30: 'VPOC 30M', pVPOC30: 'VPOC 30M minulých dnů', pVPOC: 'VPOC minulých dnů', VA30: 'VA 30M', pVA: 'VA minulých dnů', HVN: 'HVN', pHVN: 'HVN minulých dnů', LVN: 'LVN', pLVN: 'LVN minulých dnů', VWAP: 'VWAP', VWAP1: 'VWAP ±1σ', VWAP2: 'VWAP ±2σ', VWAP3: 'VWAP ±3σ' }[k]]));
  const KIND_OPTIONS = KINDS.map(k => [k, KIND_LABEL[k]]), KIND_DEF = ['lta:LUDVIK', 'lta:NS / LTL', 'HVN', 'LVN'];
  const STOPS = [['S1', 'pod M2'], ['level', 'pod M2 a vždy za hladinou'], ['S3', 'pod testovací svíčkou'], ['fix', 'pevná vzdálenost od vstupu']];
  const TARGETS = [['r', 'násobek rizika (R)'], ...S.TARGETS.filter(t => t.kind !== 'r').map(t => [t.key, t.label])];
  const EXIT = [
    { key: 'slFix', label: 'SL: vzdálenost od vstupu (bodů)', type: 'num', def: 3, min: 0.25, max: 100, range: { from: 2, to: 6, step: 1 } },
    { key: 'slLevels', label: 'Za kterou hladinou', type: 'multi', def: KIND_DEF, options: KIND_OPTIONS, hint: 'Když mezi vstupem a SL pod M2 žádná z vybraných hladin není, SL se posune až za nejbližší nižší (u shortu vyšší). Není-li žádná, nebo by byl SL větší než „SL nejvýš“, obchod se nepočítá.' },
    { key: 'slOff', label: 'SL za hranou o (ticků)', type: 'num', def: 1, min: 0, max: 100, int: true, hint: 'Kolik ticků za M2 (nebo za testovací svíčkou) SL leží.' },
    { key: 'slMin', label: 'SL nejmíň (bodů, 0 = vypnuto)', type: 'num', def: 0, min: 0, max: 100, range: { from: 0, to: 6, step: 1 }, hint: 'Bližší SL se posune až sem. Obchod zůstane, jen má větší SL. Chceš-li obchody s malým SL vynechat, přidej filtr Velikost SL.' },
    { key: 'slMax', label: 'SL nejvýš (bodů, 0 = vypnuto)', type: 'num', def: 0, min: 0, max: 100, range: { from: 3, to: 8, step: 1 }, hint: 'Vzdálenější SL se zkrátí sem, může tedy ležet uvnitř M2.' },
    { key: 'tr', label: 'Cíl (násobek R)', type: 'num', def: 2, min: 0.1, max: 50, range: { from: 1, to: 3, step: 0.5 } },
    { key: 'day', label: 'Obchody za den', type: 'choice', def: 'all', options: [['all', 'každý signál zvlášť'], ['kulda', 'sled KULDA: střídat směr, konec po SL']],
      hint: 'Sled: první obchod dne s cílem 1, po zásahu cíle další jen v opačném směru s cílem 2, po prvním SL (nebo zavření v čase) den končí. Signál během otevřeného obchodu se přeskočí.' },
    { key: 'm2From', label: 'US seance od (Berlín)', type: 'time', def: '15:30', hint: 'Vstupy jen od tohoto času. M2 z US seance: potvrzení až od tohoto času, svíčka M2 může vzniknout dřív.' },
    // Adam 22. 12.: „přidal variantu brát i netestované M2 z EU a případně i z Asie“.
    { key: 'm2Src', label: 'Které M2 brát', type: 'choice', def: 'us', options: [['us', 'jen potvrzené v US seanci'], ['eu', 'i netestované z EU seance'], ['asia', 'i netestované z EU a Asie']],
      hint: 'Netestovaná = cena ji od potvrzení do začátku US seance neotestovala. Vstup je vždy až v US seanci. M2 tester hledá jen v načtených hodinách (skupina Data): pro EU načti od 08:00, pro Asii od 00:30 (od 00:00 nejsou před oknem 30min svíčky a dny vypadnou).' },
    { key: 'euFrom', label: 'EU seance od (Berlín)', type: 'time', def: '08:00' },
    { key: 'asiaFrom', label: 'Asie od (Berlín)', type: 'time', def: '00:00' },
    { key: 'tr1', label: 'Cíl 1. obchodu dne (R)', type: 'num', def: 1, min: 0.1, max: 50, range: { from: 1, to: 2, step: 0.5 } },
    { key: 'tr2', label: 'Cíl dalších obchodů (R)', type: 'num', def: 2, min: 0.1, max: 50, range: { from: 1, to: 3, step: 0.5 } },
    { key: 'dayMax', label: 'Nejvýš obchodů za den', type: 'num', def: 3, min: 1, max: 20, int: true, range: { from: 1, to: 4, step: 1 } }
  ];
  // Risk management dne (Adam 22. 12.: „Přidej Risk management, co už v Labu máme. Limit trades na den, max SL za sebou atd.“).
  // Stejná pravidla jako LabDaySim (Co kdyby), 0 = nepoužívá se. Pravidlo zabere po zavření obchodu; obchod otevřený dřív doběhne.
  const RISK = [
    { key: 'one', label: 'Najednou nejvýš 1 obchod', type: 'choice', def: 'no', options: [['no', 'ne, signály se překrývají'], ['yes', 'ano, signál při otevřeném obchodu se přeskočí']] },
    { key: 'maxTrades', label: 'Nejvýš obchodů za den', type: 'num', def: 0, min: 0, max: 50, int: true, range: { from: 1, to: 4, step: 1 } },
    { key: 'consecutiveSL', label: 'Konec po SL za sebou', type: 'num', def: 0, min: 0, max: 20, int: true, range: { from: 1, to: 3, step: 1 } },
    { key: 'dailySL', label: 'Konec po SL za den celkem', type: 'num', def: 0, min: 0, max: 20, int: true, range: { from: 1, to: 3, step: 1 } },
    { key: 'dailyLoss', label: 'Denní ztráta nejvýš (R)', type: 'num', def: 0, min: 0, max: 100, range: { from: 1, to: 3, step: 1 } },
    { key: 'dailyTarget', label: 'Konec po denním zisku (R)', type: 'num', def: 0, min: 0, max: 100, range: { from: 1, to: 4, step: 1 } },
    { key: 'giveBack', label: 'Konec po vrácení zisku z maxima dne (R)', type: 'num', def: 0, min: 0, max: 100, range: { from: 1, to: 3, step: 1 } },
    { key: 'afterTarget', label: 'Konec po cílech za den', type: 'num', def: 0, min: 0, max: 20, int: true, range: { from: 1, to: 3, step: 1 } }
  ];
  const RISK_RULES = RISK.filter(f => f.key !== 'one').map(f => f.key);
  const riskOn = rk => !!rk && (rk.one === 'yes' || RISK_RULES.some(k => rk[k] > 0));

  // Hladiny zapnuté v grafu (cfg.show); na výpočet nemají vliv.
  const SHOW_DEF = [...KINDS.filter(k => k.startsWith('lta:')), 'HVN', 'LVN', 'VWAP'];
  const SEQ_KEYS = ['m2From', 'm2Src', 'euFrom', 'asiaFrom', 'tr1', 'tr2', 'dayMax'];
  const exitActive = (cfg, key) => (key === 'slLevels' ? cfg.stop === 'level' : key === 'slFix' ? cfg.stop === 'fix' : key === 'slOff' ? cfg.stop !== 'fix'
    : key === 'tr' ? cfg.target === 'r' && cfg.ex.day !== 'kulda' : key === 'euFrom' ? cfg.ex.day === 'kulda' && cfg.ex.m2Src !== 'us'
    : key === 'asiaFrom' ? cfg.ex.day === 'kulda' && cfg.ex.m2Src === 'asia' : SEQ_KEYS.includes(key) ? cfg.ex.day === 'kulda' : true);
  // Podle čeho jde výsledek rozpadnout (rows v breakdown).
  const RISK_BANDS = [[0, 2], [2, 3], [3, 4], [4, 6], [6, 1000]];

  const strategyOf = id => STRATEGIES.find(s => s.id === id) || STRATEGIES[0];

  // Splní kandidát (LabRetestEval: statistiky signální svíčky) podmínky signálu v?
  function condOk(c, v) {
    if (v.closePoc > 0 && !(c.poc !== null && c.poc >= v.closePoc)) return false;
    if (v.delta !== 'any') {
      if (c.delta === null) return false;
      const x = v.delta === 'against' ? -c.delta : c.delta;
      if (!(x > 0)) return false;
      if (v.delta === 'flip' && !(c.prev !== null && c.prev < 0)) return false;
      if (v.deltaMin > 0) {
        const size = v.deltaUnit === 'abs' ? x : v.deltaUnit === 'pct' ? (c.vol > 0 ? x / c.vol * 100 : null) : c.dm > 0 ? x / c.dm : null;
        if (!(size !== null && size >= v.deltaMin - 1e-9)) return false;
      }
    }
    if (v.volK > 0 && !(c.vm > 0 && c.vol / c.vm >= v.volK)) return false;
    return true;
  }
  // První kandidát vzoru, který splní podmínky, podle toho, kde se signál hledá.
  function pickCand(C, v) {
    const list = C[v.pattern], T = C.T;
    if (!list || !list.length) return null;
    if (v.where === 'test') return list[0].b === T && condOk(list[0], v) ? list[0] : null;
    // „Jen další svíčky“: když podmínky splní už testovací svíčka, signál není (i u Break IB, jehož seznam ji nemá).
    const t0 = C.none && C.none[0];
    if (v.where === 'later' && t0 && t0.b === T && condOk(t0, v)) return null;
    for (const c of list) if ((v.where !== 'later' || c.b > T) && !c.tOnly && condOk(c, v)) return c;
    return null;
  }
  // Hladiny pod vstupem z tabulky svíčky (stejné pořadí a pravidlo jako LabRetestDetect.levelsUnder).
  function underOf(tab, price) {
    const a = tab.u.arr, out = [];
    for (const j of tab.ix) { const lo = a[3 * j + 1]; if (lo < price && price - lo <= D.UNDER_MAX) out.push(a[3 * j], lo, a[3 * j + 2]); }
    return Int32Array.from(out);
  }
  function upOf(tab) {
    const src = [];
    for (let i = 0; i < tab.up.length;) { const n = tab.up[i]; src.push(tab.up.subarray(i + 1, i + 1 + n)); i += n + 1; }
    return src;
  }
  // Vstup jako row.x simulátoru; hladiny pod a nad vstupem se spočítají, až je někdo potřebuje.
  function makeX(en, C, tab) {
    const x = { kind: en.kind, fill: en.fill, price: en.p, m2: C.lo, testLow: C.tl, beforeClose: !!en.beforeClose };
    let under = null, lv = null;
    Object.defineProperty(x, 'under', { get() { return under || (under = underOf(tab, en.p)); } });
    Object.defineProperty(x, 'lv', { get() { return lv || (lv = S.levelsAboveFrom(upOf(tab), en.p)); } });
    return x;
  }
  // Signál výskytu podle podmínek v → řádek pro filtry a simulaci (dědí z výskytu: den, kontext, hladiny u M2…), null = nevznikl.
  // Řádky v dřívějším tvaru (row.sig + vstup A, testy) umí jen testovací svíčku bez vzoru.
  // Adam 22. 12.: „nikdy, že za sto let tu TESTOVANOU M2 otestuje jiná svíčka a tam je nějaký vstup“ → signál ze svíček jen na 1. testu.
  function signalRow(row, v) {
    if (row.testNo > (v.pattern === 'edge' ? v.testMax : 1)) return null;
    const C = row.c;
    if (!C) return v.where === 'test' && v.pattern === 'none' && v.fill === 'rule' && v.delta !== 'flip' && row.entries && row.entries.A && row.entries.A.filled && signalOk(row, { ...v, deltaMin: v.deltaUnit === 'abs' ? v.deltaMin : 0 }) ? row : null;
    let cand = null, en;
    if (v.pattern === 'edge') en = C.edge;
    else {
      cand = pickCand(C, v);
      if (!cand) return null;
      if (v.sigBars > 0 && cand.b - C.T > v.sigBars) return null;
      en = v.pattern === 'ib' ? cand.stop : v.fill === 'market' ? cand.market : cand.rule;
    }
    if (!en || !en.filled) return null;
    if (v.entryMax > 0 && v.pattern !== 'edge' && C.hi !== undefined && en.p - C.hi > v.entryMax) return null;
    const out = Object.create(row);
    out.sig = cand ? { t: cand.t, close: cand.close } : { t: en.t - MIN, close: en.price };
    out.en = { t: en.t, minT: cand ? cand.t : en.t, price: en.price, kind: en.kind, bars: en.bars };
    out.x = makeX(en, C, cand ? cand.tab : en.tab);
    return out;
  }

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
    ['HVN', 'HVN (dnešní)', 'HVN'], ['pHVN', 'HVN minulých dnů', 'pHVN'], ['LVN', 'LVN (dnešní)', 'LVN'], ['pLVN', 'LVN minulých dnů', 'pLVN']
  ];
  const levelOf = key => LEVELS.find(l => l[0] === key) || LEVELS[0];
  const isLevel = (key, z) => { const l = levelOf(key); return z.type === l[2] && (!l[3] || z.group === l[3]); };
  const LEVEL_MAX = 40;   // ticků; dál worker hladiny k M2 nehledá
  // Hladina splní vzdálenost a stav filtru?
  const levelFits = (x, z) => isLevel(x.level, z) && z.gap <= x.dist && (x.state === 'any' || (z.tested !== null && z.tested === (x.state === 'tested')));
  // Hladiny u M2 z workeru jsou kvůli paměti jedno pole čísel: [typ, skupina LTA, vzdálenost, testovaná −1/0/1] × n.
  const LV_TYPES = [...new Set(LEVELS.map(l => l[2]))];
  const packLv = list => Int32Array.from((list || []).flatMap(z => [LV_TYPES.indexOf(z.type), z.group ? D.LTA_GROUPS.indexOf(z.group) : -1, z.gap, z.tested === null || z.tested === undefined ? -1 : z.tested ? 1 : 0]));
  function anyLevel(row, fits) {
    const lv = row.lv || [];
    if (!(lv instanceof Int32Array)) return lv.some(fits);
    const z = {};
    for (let i = 0; i < lv.length; i += 4) {
      z.type = LV_TYPES[lv[i]]; z.group = lv[i + 1] >= 0 ? D.LTA_GROUPS[lv[i + 1]] : null; z.gap = lv[i + 2]; z.tested = lv[i + 3] < 0 ? null : lv[i + 3] === 1;
      if (z.type !== undefined && fits(z)) return true;
    }
    return false;
  }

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
    { type: 'risk', label: 'Velikost SL', fields: [
      { key: 'from', label: 'SL víc než (bodů)', type: 'num', def: 0, min: 0, max: 1000, range: { from: 0, to: 4, step: 1 } },
      { key: 'to', label: 'SL nejvýš (bodů)', type: 'num', def: 1000, min: 0.25, max: 1000, range: { from: 3, to: 8, step: 1 }, hint: 'Obchody s jiným SL se vynechají. 1000 = bez omezení.' }
    ] },
    { type: 'behind', label: 'SL za hladinou', fields: [
      { key: 'levels', label: 'Stačí kterákoli z', type: 'multi', def: KIND_DEF, options: KIND_OPTIONS, hint: 'Projde obchod, kde mezi vstupem a SL leží vzdálenější hrana aspoň jedné z vybraných hladin.' },
      { key: 'min', label: 'SL za hladinou aspoň (ticků)', type: 'num', def: 1, min: 1, max: 100, int: true, range: { from: 1, to: 9, step: 2 } },
      { key: 'max', label: 'a nejvýš (ticků, 0 = jakkoli)', type: 'num', def: 0, min: 0, max: 400, int: true, range: { from: 4, to: 20, step: 4 } }
    ] },
    { type: 'level', label: 'Hladiny u M2', fields: [
      { key: 'level', label: 'Hladina', type: 'choice', def: 'lta', options: LEVELS.map(l => [l[0], l[1]]) },
      { key: 'has', label: 'Podmínka', type: 'choice', def: 'yes', options: [['yes', 'je u M2'], ['no', 'není u M2']] },
      { key: 'dist', label: 'Nejdál od M2 (ticků, 0 = dotyk)', type: 'num', def: 8, min: 0, max: LEVEL_MAX, int: true, hint: 'Hladina se M2 dotýká, nebo leží nejvýš tolik ticků pod ní (u shortu nad ní).' },
      { key: 'state', label: 'Hladina ten den před M2', type: 'choice', def: 'any', options: [['any', 'je to jedno'], ['fresh', 'netestovaná'], ['tested', 'už testovaná']] }
    ] },
    { type: 'ctx', label: 'Kontext', fields: [
      { key: 'dim', label: 'Co', type: 'choice', def: CTX_DIMS[0].key, options: CTX_DIMS.map(d => [d.key, d.label]), hint: 'Stav trhu před testovací svíčkou (u pozdějšího signálu tedy o pár svíček dřív). Čas a EMA jsou ze signální svíčky.' },
      { key: 'bucket', label: 'Hodnota', type: 'bucket', def: 0 }
    ] },
    { type: 'mp', label: 'Market Profile', fields: [
      { key: 'dim', label: 'Co', type: 'choice', def: MP_DIMS[MP_DIMS.length - 3].key, options: MP_DIMS.map(d => [d.key, d.label]) },
      { key: 'bucket', label: 'Hodnota', type: 'bucket', def: 0 }
    ] }
  ];
  const filterOf = type => FILTERS.find(f => f.type === type);
  const BY = [['entry', 'vstupu (předvolby A až P)'], ['stop', 'typu SL'], ['time', 'hodiny'], ['risk', 'velikosti SL'], ['side', 'směru'], ['level', 'hladiny u M2 (do 8 ticků)'], ['behind', 'hladiny, za kterou je SL'], ...[...CTX_DIMS, ...MP_DIMS].filter((d, i, a) => a.findIndex(x => x.key === d.key) === i).map(d => [d.key, d.label])];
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
    if (f.type === 'multi') { const a = Array.isArray(v) ? f.options.map(o => o[0]).filter(k => v.includes(k)) : []; return a.length ? a : [...f.def]; }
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
    const sp = {}, ex = {}, old = { ...(c.ex || {}) };
    // Uložené do 0.5.216: velikost delty byla v kontraktech.
    const oldSp = { ...(c.sp || {}) };
    if (oldSp.deltaMin !== undefined && oldSp.deltaUnit === undefined) oldSp.deltaUnit = 'abs';
    for (const f of st.params) sp[f.key] = cleanField(f, oldSp[f.key]);
    // Uložené do 0.5.212: S2 = pod M2 nejvýš 4 body, cíl „r2“ = násobek R.
    if (c.stop === 'S2' && old.slMax === undefined) old.slMax = 4;
    const oldR = /^r(\d+(?:\.\d+)?)$/.exec(String(c.target || ''));
    if (oldR) old.tr = Number(oldR[1]);
    for (const f of EXIT) ex[f.key] = cleanField(f, old[f.key]);
    return {
      v: 2, strategy: st.id, sp, hours: cleanHours(c.hours),
      stop: STOPS.some(s => s[0] === c.stop) ? c.stop : 'S1',
      target: TARGETS.some(t => t[0] === c.target) ? c.target : 'r',
      show: Array.isArray(c.show) ? KINDS.filter(k => c.show.includes(k)) : [...SHOW_DEF],
      ex, risk: Object.fromEntries(RISK.map(f => [f.key, cleanField(f, (c.risk || {})[f.key])])), by: BY.some(b => b[0] === c.by) ? c.by : 'time',
      // Nové nastavení začíná obchodními hodinami dřívějšího okna M2 retestu (15:30–17:00).
      filters: (Array.isArray(c.filters) ? c.filters : DEFAULT_FILTERS).slice(0, 20).map(cleanFilter).filter(Boolean)
    };
  }

  // ------------------------------------------------------------- rozsahy (mřížka)

  const DEFAULT_FILTERS = [{ type: 'time', from: '15:30', to: '17:00' }];
  const valuesOf = v => { if (!isRange(v)) return [v]; const out = []; for (let x = v.from; x <= v.to + 1e-9 && out.length < 1000; x += v.step) out.push(Math.round(x * 1e6) / 1e6); return out; };
  // Všechny kombinace hodnot; každá = { sp, filters } s čísly místo rozsahů.
  // Rozsah pole, které se teď nepoužije, se nezkouší (jen by násobil stejné kombinace).
  const fieldActive = (x, key) => x.on && !(x.type === 'ema' && ((key === 'bars' && x.mode === 'price') || (key === 'maxDist' && x.mode === 'slope')));
  function combos(cfgIn) {
    const cfg = { ...cfgIn, sp: { ...cfgIn.sp }, ex: { ...cfgIn.ex }, filters: cfgIn.filters.map(x => ({ ...x })) };
    for (const f of EXIT) if (isRange(cfg.ex[f.key]) && !exitActive(cfg, f.key)) cfg.ex[f.key] = cfg.ex[f.key].from;
    for (const k of Object.keys(cfg.sp)) if (isRange(cfg.sp[k]) && !spActive(cfg.sp, k)) cfg.sp[k] = cfg.sp[k].from;
    for (const x of cfg.filters) for (const f of filterOf(x.type).fields) if (isRange(x[f.key]) && !fieldActive(x, f.key)) x[f.key] = x[f.key].from;
    cfg.risk = { ...(cfg.risk || {}) };
    const dims = [];
    // SL a cíl první: mění se nejpomaleji, simulace se mezi kombinacemi se stejným SL a cílem neopakuje.
    for (const f of EXIT) if (isRange(cfg.ex[f.key])) dims.push({ at: ['ex', f.key], label: f.label, vals: valuesOf(cfg.ex[f.key]) });
    for (const k of Object.keys(cfg.sp)) if (isRange(cfg.sp[k])) dims.push({ at: ['sp', k], label: strategyOf(cfg.strategy).params.find(f => f.key === k).label, vals: valuesOf(cfg.sp[k]) });
    for (const f of RISK) if (isRange(cfg.risk[f.key])) dims.push({ at: ['risk', f.key], label: 'Risk: ' + f.label, vals: valuesOf(cfg.risk[f.key]) });
    cfg.filters.forEach((x, i) => { for (const f of filterOf(x.type).fields) if (isRange(x[f.key])) dims.push({ at: ['f', i, f.key], label: `${filterOf(x.type).label} ${i + 1}: ${f.label}`, vals: valuesOf(x[f.key]) }); });
    const total = dims.reduce((a, d) => a * d.vals.length, 1);
    if (total > MAX_COMBOS) return { error: `Rozsahy dávají ${total} kombinací, víc než ${MAX_COMBOS}. Zmenši rozsah nebo zvětši krok.`, dims, total };
    let list = [{ sp: { ...cfg.sp }, ex: { ...cfg.ex }, risk: { ...cfg.risk }, filters: cfg.filters.map(x => ({ ...x })), values: [] }];
    for (const d of dims) {
      const next = [];
      for (const c of list) for (const v of d.vals) {
        const n = { sp: { ...c.sp }, ex: { ...c.ex }, risk: { ...c.risk }, filters: c.filters.map(x => ({ ...x })), values: [...c.values, v] };
        if (d.at[0] === 'sp') n.sp[d.at[1]] = v; else if (d.at[0] === 'ex') n.ex[d.at[1]] = v; else if (d.at[0] === 'risk') n.risk[d.at[1]] = v; else n.filters[d.at[1]][d.at[2]] = v;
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
  function passes(x, row, ema, tick, trade) {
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
    if (x.type === 'behind') return isBehind(row, Math.round(trade.risk / tick), x);
    if (x.type === 'risk') return trade.risk > x.from + 1e-9 && trade.risk <= x.to + 1e-9;
    if (isDim(x)) return row.ctx[x.dim] === x.bucket;
    if (x.type === 'level') {
      // Den bez téhle hladiny v datech = neznámé, neprojde ani „není u M2“.
      if (!hasLevel(row, x.level)) return false;
      return anyLevel(row, z => levelFits(x, z)) === (x.has === 'yes');
    }
    if (x.type === 'time') { const m = signalMinute(row), a = minutesOf(x.from), b = minutesOf(x.to); return a > b ? m >= a || m < b : m >= a && m < b; }
    return true;
  }
  // Leží mezi vstupem a SL dolní hrana některé vybrané hladiny (row.x.under, short zrcadlově)? risk v ticích.
  function isBehind(row, risk, x) {
    const u = row.x.under, sl = row.x.price - risk;
    for (let i = 0; i < u.length; i += 3) { const gap = u[i + 1] - sl; if (gap >= x.min && (!x.max || gap <= x.max) && x.levels.includes(KINDS[u[i]])) return true; }
    return false;
  }
  // Pokrytí: které dny z `all` data mají → { days, from, to, gaps: [[od, do, počet]] } (díry jen uvnitř období).
  function periodsOf(all, have) {
    const set = new Set(have), idx = all.map((d, i) => (set.has(d) ? i : -1)).filter(i => i >= 0), gaps = [];
    if (!idx.length) return { days: 0, from: null, to: null, gaps };
    idx.forEach((i, k) => { if (k && i - idx[k - 1] > 1) gaps.push([all[idx[k - 1] + 1], all[i - 1], i - idx[k - 1] - 1]); });
    return { days: idx.length, from: all[idx[0]], to: all[idx[idx.length - 1]], gaps };
  }
  // Pracovní dny od–do včetně (pro díry ve svíčkách; svátky se tu neznají).
  function weekdays(from, to) {
    const out = [];
    for (const d = new Date(from + 'T12:00:00Z'); from && to && d.toISOString().slice(0, 10) <= to; d.setUTCDate(d.getUTCDate() + 1)) if (d.getUTCDay() % 6) out.push(d.toISOString().slice(0, 10));
    return out;
  }
  // Začátek signální svíčky v minutách dne (Berlín); u limitu na hranu M2 svíčky, ve které se naplnil.
  const berlinMinute = ms => minutesOf(D.berlin(ms).slice(11));
  const signalMinute = row => (row.en ? berlinMinute(row.en.minT - MIN) : (minutesOf(row.entries.A.signalAt || '00:00') + 1439) % 1440);
  const hhmmOf = ms => (ms ? D.berlin(ms).slice(11) : null);
  // row.known = skupiny LTA, které v okamžiku potvrzení M2 v archivu byly.
  function hasLevel(row, key) {
    const l = levelOf(key);
    if (l[2][0] === 'p') return row.prior !== false;   // hladiny minulých dnů (díra v datech, roll = neznámé)
    return l[2] !== 'LTA' || (l[3] ? (row.known || []).includes(l[3]) : (row.known || []).length > 0);
  }
  // Všechny filtry najednou: víc obchodních hodin se sčítá (stačí jedny z těch, které na obchod platí), ostatní musí platit všechny.
  function passesAll(filters, row, ema, tick, trade) {
    const times = filters.filter(x => x.type === 'time' && x.on && (x.scope === 'all' || x.scope === row.side));
    if (times.length && !times.some(x => passes(x, row, ema, tick))) return false;
    return filters.every(x => x.type === 'time' || passes(x, row, ema, tick, trade));
  }

  // ------------------------------------------------------------- SL, cíl a výsledek obchodu

  // days = { den: { o, h, l, c, to, tick } } v ticích, p = parametry (poplatek, skluzy, nejmenší SL). Pravidla průběhu jsou
  // stejná jako v LabRetestSim.simulate. Vrací simulate(row, cfg) → { r, risk (body), sl, target (ceny), how } nebo null.
  function simulator(days, p) {
    const mirrored = new Map();
    const neg = a => Int32Array.from(a, v => -v);
    const dayOf = row => {
      const d = days[row.day];
      if (row.side === 'long') return d;
      if (!mirrored.has(row.day)) mirrored.set(row.day, { o: neg(d.o), h: neg(d.l), l: neg(d.h), c: neg(d.c), to: d.to, tick: d.tick });
      return mirrored.get(row.day);
    };
    const simulate = (row, cfg) => {
      const en = row.x, ex = cfg.ex, d = dayOf(row), pts = v => Math.round(v / d.tick);
      // Limit na hranu M2 se plní uvnitř testovací svíčky: její low v tu chvíli ještě není známé.
      if (cfg.stop === 'S3' && en.beforeClose) return null;
      let risk = cfg.stop === 'fix' ? pts(ex.slFix) : en.price - ((cfg.stop === 'S3' ? en.testLow : en.m2) - ex.slOff);
      if (ex.slMin > 0) risk = Math.max(risk, pts(ex.slMin));
      if (cfg.stop === 'level') {
        const off = Math.max(1, ex.slOff), at = { levels: ex.slLevels, min: off, max: 0 };
        if (!isBehind(row, risk, at)) {
          let lo = null;
          for (let i = 0; i < en.under.length; i += 3) if (ex.slLevels.includes(KINDS[en.under[i]]) && (lo === null || en.under[i + 1] > lo)) lo = en.under[i + 1];
          if (lo === null) return null;
          risk = en.price - lo + off;
        }
        if (ex.slMax > 0 && risk > pts(ex.slMax)) return null;
      } else if (ex.slMax > 0) risk = Math.min(risk, pts(ex.slMax));
      if (risk < p.minRiskTicks) return null;
      const sl = en.price - risk, oneR = en.price + risk, key = cfg.target;
      let res = null, target = null;
      if (key === 'r') target = Math.ceil(en.price + ex.tr * risk - 1e-9);
      else if (key[0] === 'p') {
        const t1 = key === 'p:l-l' ? S.nextLevel(en.lv, en.price) : oneR;
        const t2 = key === 'p:1-2' ? en.price + 2 * risk : t1 === null ? null : S.nextLevel(en.lv, t1);
        if (t1 === null || t2 === null) return null;
        res = S.exitSplit(d, p, en, sl, S.pathOf(d, en, sl), t1, t2);
      } else {
        const lv = en.lv[key.slice(2)];
        if (lv === null || lv === undefined) return null;
        target = key[0] === 'm' ? Math.max(lv, oneR) : lv;
      }
      if (!res) res = S.exitFast(d, p, en, sl, target);
      const price = v => (v === null ? null : v * (row.side === 'long' ? 1 : -1) * d.tick);
      return { r: res.ticks / risk - p.feeUsd / (risk * d.tick * p.pointValue), risk: risk * d.tick, sl: price(sl), target: price(target), how: res.how, slT: sl, riskT: risk, at: res.at === undefined ? null : res.at };
    };
    // Největší pohyb ve směru a proti (v R) do SL nebo konce dne, stejně jako LabRetestSim.simulate.
    simulate.excursion = (row, t) => {
      const en = row.x, path = S.pathOf(dayOf(row), en, t.slT);
      let mfe = 0, mae = 0;
      for (let i = 0; i < path.n; i++) { if (i !== path.slAt) mfe = Math.max(mfe, path.hi[i] - en.price); mae = Math.max(mae, en.price - path.lo[i]); }
      return { mfe: mfe / t.riskT, mae: Math.min(1, mae / t.riskT) };
    };
    return simulate;
  }

  // ------------------------------------------------------------- vyhodnocení

  // Jedna signální svíčka může testovat víc M2 najednou: je to jeden obchod, platí nejnovější M2.
  function oneTrade(list) {
    const best = new Map(), key = t => t.row.day + t.row.side + t.row.sig.t, m2 = t => (t.row.t ? t.row.t.m2 : 0);
    for (const t of list) { const b = best.get(key(t)); if (!b || m2(t) > m2(b)) best.set(key(t), t); }
    return list.filter(t => best.get(key(t)) === t);
  }

  // Sled dne KULDA nad obchody po filtrech (cíl tr1) – tr2 = obchod téhož řádku s cílem tr2. Svíčky dne jsou indexy v ohlc dne
  // (row.x.fill = vstup, t.at = svíčka výstupu). Signál během otevřeného obchodu i ve stejném směru jako minulý obchod se přeskočí.
  // firstTest: den|směr|M2 → čas prvního testu M2 (ze všech řádků, ne jen po filtrech); M2 z EU / Asie se bere, jen když první test přišel až v US.
  // Smí signál do sledu KULDA? Vstup od začátku US; M2 potvrzená v US, nebo (eu / asia) dřív a s 1. testem až v US.
  function kuldaOk(row, ex, firstTest) {
    const from = minutesOf(ex.m2From), src = ex.m2Src || 'us', early = src === 'asia' ? minutesOf(ex.asiaFrom) : src === 'eu' ? minutesOf(ex.euFrom) : from;
    const c = row.t && row.t.confirm;
    if (!c || !row.x || !row.en || berlinMinute(row.en.t) < from) return false;
    const cm = berlinMinute(c);
    if (cm >= from) return true;
    if (cm < early || !firstTest) return false;
    const ft = firstTest.get(m2Key(row));
    return ft !== undefined && berlinMinute(ft) >= from;
  }
  function kuldaSeq(list, tr2, ex, firstTest) {
    const byDay = new Map(), out = [];
    for (const t of list) {
      if (!kuldaOk(t.row, ex, firstTest)) continue;
      if (!byDay.has(t.row.day)) byDay.set(t.row.day, []);
      byDay.get(t.row.day).push(t);
    }
    for (const day of [...byDay.keys()].sort()) {
      const ts = byDay.get(day).sort((a, b) => a.row.x.fill - b.row.x.fill || a.row.en.t - b.row.en.t);
      let busy = -1, last = null, n = 0;
      for (const t of ts) {
        if (n >= ex.dayMax) break;
        if (t.row.x.fill <= busy || t.row.side === last) continue;
        const x = n ? tr2(t.row) : t;
        if (!x) continue;
        out.push(n ? x : t);
        n++; busy = x.at === null ? Infinity : x.at; last = t.row.side;
        if (x.how !== 'target') break;
      }
    }
    return out.sort((a, b) => a.di - b.di || a.row.x.fill - b.row.x.fill);
  }

  // Pravidla dne nad obchody po filtrech (a po sledu KULDA). Den po dni v pořadí vstupu; stav dne (P/L v R, SL za sebou…)
  // obsahuje jen obchody zavřené před vstupem dalšího. Jakmile pravidlo zabere, další vstupy ten den nejsou.
  function riskSeq(list, rk) {
    if (!riskOn(rk)) return list;
    const byDay = new Map(), out = [];
    for (const t of list) { if (!byDay.has(t.row.day)) byDay.set(t.row.day, []); byDay.get(t.row.day).push(t); }
    const fill = t => (t.row.x ? t.row.x.fill : 0), exit = t => (t.at === null || t.at === undefined ? Infinity : t.at);
    for (const day of [...byDay.keys()].sort()) {
      const ts = byDay.get(day).sort((a, b) => fill(a) - fill(b));
      const s = { cum: 0, peak: 0, slStreak: 0, slCount: 0, targets: 0 }, open = [];
      let n = 0, stopped = false;
      const close = t => {
        s.cum += t.r; s.peak = Math.max(s.peak, s.cum);
        if (t.how === 'sl') { s.slStreak++; s.slCount++; } else s.slStreak = 0;
        if (t.how === 'target') s.targets++;
        const hit = (rk.dailyLoss > 0 && s.cum <= -rk.dailyLoss) || (rk.consecutiveSL > 0 && s.slStreak >= rk.consecutiveSL) || (rk.dailySL > 0 && s.slCount >= rk.dailySL)
          || (rk.dailyTarget > 0 && s.cum >= rk.dailyTarget) || (rk.giveBack > 0 && s.peak - s.cum >= rk.giveBack) || (rk.afterTarget > 0 && s.targets >= rk.afterTarget);
        if (hit) stopped = true;
      };
      for (const t of ts) {
        // Zavřít obchody, které skončily před tímto vstupem (v pořadí výstupu).
        open.sort((a, b) => exit(a) - exit(b));
        while (open.length && exit(open[0]) < fill(t)) close(open.shift());
        if (stopped || (rk.maxTrades > 0 && n >= rk.maxTrades)) break;
        if (rk.one === 'yes' && open.length) continue;
        out.push(t); open.push(t); n++;
      }
    }
    return out.sort((a, b) => a.di - b.di || fill(a) - fill(b));
  }

  // Výsledky pro poslední SL a cíl: kombinace, které mění jen signál nebo filtry, je nepočítají znovu.
  function tradeStore(simulate) {
    let key = null, memo = null;
    return cfg => {
      const k = JSON.stringify([cfg.stop, cfg.target, cfg.ex]);
      if (k !== key) { key = k; memo = new Map(); }
      const own = memo;
      return row => {
        if (!own.has(row)) { const x = simulate(row, cfg); own.set(row, x && { row, di: row.di, ...x }); }
        return own.get(row);
      };
    };
  }

  // rows = řádky scan (s idx), ema = emaStore, opts = { split, dayCount, tick, seed, simulate }.
  // finalOnly (mřížka): jen výsledek po filtrech, SL a cíl se počítají až u řádků, které jimi projdou.
  // Řádky signálu pro podmínky sp; posledních SIG_CACHE nastavení se drží (stejné objekty = simulace se neopakuje).
  const SIG_CACHE = 24;
  function signalsOf(rows, sp, cache) {
    const key = JSON.stringify(SIG_KEYS.map(k => sp[k]));
    let list = cache && cache.get(key);
    if (!list) {
      list = [];
      for (const r of rows) { const s = signalRow(r, sp); if (s) list.push(s); }
      if (cache) { cache.set(key, list); if (cache.size > SIG_CACHE) cache.delete(cache.keys().next().value); }
    } else if (cache) { cache.delete(key); cache.set(key, list); }
    return list;
  }

  const m2Key = r => r.day + '|' + r.side + '|' + r.t.m2;
  const FIRST = new WeakMap();
  function firstTestOf(rows) {
    if (FIRST.has(rows)) return FIRST.get(rows);
    const m = new Map();
    // Jen řádek 1. testu: když chybí (test byl před načtenými hodinami), M2 se jako netestovaná nebere.
    for (const r of rows) if (r.t && r.testNo === 1) m.set(m2Key(r), r.t.test);
    FIRST.set(rows, m);
    return m;
  }

  function evaluate(rows, ema, cfg, opts, finalOnly) {
    const seq = cfg.ex.day === 'kulda';
    const cfg1 = seq ? { ...cfg, target: 'r', ex: { ...cfg.ex, tr: cfg.ex.tr1 } } : cfg;
    const tradeOf = (opts.trades || tradeStore(opts.simulate))(cfg1);
    const tr2Of = seq ? (opts.trades2 || tradeStore(opts.simulate))({ ...cfg1, ex: { ...cfg1.ex, tr: cfg.ex.tr2 } }) : null;
    const firstTest = seq && cfg.ex.m2Src && cfg.ex.m2Src !== 'us' ? firstTestOf(rows) : null;
    const daySeq = list => riskSeq(seq ? kuldaSeq(list, tr2Of, cfg.ex, firstTest) : list, cfg.risk);
    const signals = signalsOf(rows, cfg.sp, opts.sigCache);
    const tradesOf = list => list.map(tradeOf).filter(Boolean);
    const statsOf = list => {
      const a = list.filter(x => x.di < opts.split), b = list.filter(x => x.di >= opts.split);
      return { all: E.statsOf(list, opts.dayCount), is: E.statsOf(a, opts.split), oos: E.statsOf(b, opts.dayCount - opts.split) };
    };
    // base zůstává se všemi M2 (filtr může vybrat jen jednu z nich), sloučení až po filtrech.
    // KULDA: zdroj M2 a netestovanost před sloučením M2 se stejnou signální svíčkou (jinak by novější testovaná M2 vytlačila platnou starší).
    const srcOk = seq ? t => kuldaOk(t.row, cfg.ex, firstTest) : () => true;
    const apply = (list, filters) => daySeq(oneTrade(list.filter(t => srcOk(t) && passesAll(filters, t.row, ema, opts.tick, t))));
    if (finalOnly) {
      const onTrade = x => x.type === 'risk' || x.type === 'behind', risk = cfg.filters.filter(onTrade), other = cfg.filters.filter(x => !onTrade(x));
      return { stats: statsOf(apply(tradesOf(signals.filter(row => passesAll(other, row, ema, opts.tick))), risk)) };
    }
    const base = tradesOf(signals);
    const final = apply(base, cfg.filters);
    return { base, final, tick: opts.tick, skipped: signals.length - base.length, stats: statsOf(final), baseStats: statsOf(daySeq(oneTrade(base.filter(srcOk)))), statsOf, apply };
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

  const sameKind = (x, by) => (['time', 'risk', 'level', 'behind'].includes(by) ? x.type === by : isDim(x) && x.dim === by);
  // Řádek rozpadu jako filtr: nahradí filtry na tutéž vlastnost, jen obchodní hodiny se sčítají.
  const addRowFilter = (filters, by, f) => [...filters.filter(x => by === 'time' || !sameKind(x, by)), { ...f }];
  // Rozpad výsledku podle jedné vlastnosti (cfg.by). Filtry na tutéž vlastnost se přitom vynechají, ať jsou vidět i ostatní
  // hodnoty; used = kolik obchodů řádku je i ve výsledku nahoře. filter = řádek jako filtr (null = nejde).
  function breakdown(ev, cfg, statsOf) {
    const by = cfg.by, final = new Set(ev.final), rows = [];
    const without = cfg.filters.filter(x => !sameKind(x, by));
    // Řádek se počítá přesně jako filtr, který z něj vznikne. Svíčka přes víc M2 tak může být ve víc řádcích.
    const viaFilter = (label, f) => add(label, ev.apply(ev.base, [...without, cleanFilter(f)]), f);
    const add = (label, list, filter) => { if (list.length) rows.push({ label, stats: statsOf(list), used: list.filter(t => final.has(t)).length, filter }); };
    if (by === 'level') {
      // Jeden obchod může mít u M2 víc hladin, řádky se proto překrývají.
      for (const [key, label] of LEVELS) viaFilter(label, { type: 'level', level: key });
      return { by, rows };
    }
    if (by === 'behind') {
      for (const [key, label] of KIND_OPTIONS) viaFilter(label, { type: 'behind', levels: [key] });
      const none = cleanFilter({ type: 'behind', levels: KINDS });
      add('za žádnou hladinou', ev.apply(ev.base, without).filter(t => !passes(none, t.row, null, ev.tick, t)), null);
      return { by, rows };
    }
    const list = ev.apply(ev.base, without);
    if (by === 'time') {
      // Hodiny od :30, ať první začíná otevřením New Yorku.
      const groups = new Map(), hhmm = m => { const x = (m + 1440) % 1440; return String(Math.floor(x / 60)).padStart(2, '0') + ':' + String(x % 60).padStart(2, '0'); };
      for (const t of list) { const h = Math.floor((signalMinute(t.row) - 30) / 60); if (!groups.has(h)) groups.set(h, []); groups.get(h).push(t); }
      for (const h of [...groups.keys()].sort((a, b) => a - b)) { const from = hhmm(h * 60 + 30), to = hhmm(h * 60 + 90); add(`${from}–${to}`, groups.get(h), { type: 'time', from, to }); }
    } else if (by === 'risk') {
      for (const [from, to] of RISK_BANDS) viaFilter(from === 0 ? `do ${to} bodů` : to === 1000 ? `nad ${from} bodů` : `nad ${from} do ${to} bodů`, { type: 'risk', from, to });
    } else if (by === 'side') {
      for (const side of ['long', 'short']) add(side, list.filter(t => t.row.side === side), null);
    } else {
      const type = CTX_DIMS.some(d => d.key === by) ? 'ctx' : 'mp';
      bucketsOf(by).forEach((label, bucket) => viaFilter(label, { type, dim: by, bucket }));
      add('neznámé (v datech dne chybí)', list.filter(t => t.row.ctx[by] === null || t.row.ctx[by] === undefined), null);
    }
    return { by, rows };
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
    if (x.type === 'risk' && x.from === 0 && x.to === 1000) return `Velikost SL: bez omezení${sc}`;
    if (x.type === 'risk') return `SL ${isRange(x.from) || x.from > 0 ? `nad ${ST_num(x.from)} ` : ''}${isRange(x.to) || x.to < 1000 ? `do ${ST_num(x.to)} ` : ''}bodů${sc}`;
    if (x.type === 'behind') return `SL za hladinou: ${x.levels.map(k => KIND_LABEL[k]).join(' / ')}${ST_num(x.min) !== '1' ? `, aspoň ${ST_num(x.min)} ticků` : ''}${isRange(x.max) || x.max > 0 ? `, nejvýš ${ST_num(x.max)} ticků` : ''}${sc}`;
    if (x.type === 'level') return `${levelOf(x.level)[1]} ${x.has === 'yes' ? 'je' : 'není'} u M2 ${x.dist ? `(do ${ST_num(x.dist)} ticků)` : '(dotyk)'}${x.state === 'any' ? '' : x.state === 'fresh' ? ', netestovaná' : ', už testovaná'}${sc}`;
    return x.type;
  };

  // Hlavní běh nad hotovými řádky: mřížka kombinací, pro vybranou (první / jedinou)
  // detail – verdikt, equity, co udělal každý filtr, obchody.
  function run(rows, ema, cfgIn, optsIn) {
    const it = runSteps(rows, ema, cfgIn, optsIn);
    for (;;) { const x = it.next(); if (x.done) return x.value; }
  }
  // Totéž po kombinacích (yield { done, total }), ať hlavní proces mezi nimi může reagovat nebo běh zahodit.
  // opts.cache = objekt pro tatáž data: hotová mřížka se při změně rozpadu nepočítá znovu.
  function* runSteps(rows, ema, cfgIn, optsIn) {
    const cache = optsIn.cache || {};
    if (!cache.sig) cache.sig = new Map();
    const cfg = clean(cfgIn), opts = { ...optsIn, trades: tradeStore(optsIn.simulate), trades2: tradeStore(optsIn.simulate), sigCache: cache.sig };
    const cb = combos(cfg);
    if (cb.error) return { ok: false, error: cb.error };
    const gridKey = JSON.stringify({ ...cfg, by: null, show: null });
    let grid = cache.key === gridKey ? cache.grid : null;
    if (!grid) {
      grid = [];
      for (const [i, c] of cb.list.entries()) {
        grid.push({ i, values: c.values, stats: evaluate(rows, ema, { ...cfg, sp: c.sp, ex: c.ex, risk: c.risk, filters: c.filters }, opts, true).stats });
        yield { done: i + 1, total: cb.list.length };
      }
      cache.key = gridKey; cache.grid = grid;
    }
    // Detail: bez rozsahu jediná kombinace; s rozsahem nejlepší podle VÝBĚRU (ověření se nedívá).
    const best = grid.length === 1 ? grid[0] : grid.filter(g => g.stats.is.n >= MIN_TRADES).sort((a, b) => b.stats.is.mean - a.stats.is.mean)[0];
    const pick = best ? best.i : 0;
    const chosen = cb.list[pick], dcfg = { ...cfg, sp: chosen.sp, ex: chosen.ex, risk: chosen.risk, filters: chosen.filters };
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
    if (!ev.base.length && ev.skipped) verdict.text = 'S tímhle SL a cílem se nedá počítat žádný obchod.';
    // Rozpad podle vstupu a typu SL: celé vyhodnocení s jinou předvolbou / jiným SL, ostatní nastavení i filtry zůstávají.
    let bd;
    if (dcfg.by === 'entry' || dcfg.by === 'stop') {
      const final = new Set(ev.final.map(t => t.row.idx + '|' + t.row.sig.t));
      const now = presetOf(dcfg.sp, dcfg.ex);
      const variants = dcfg.by === 'entry' ? PRESETS.filter(x => !x.ex).map(x => {
        // U KULDA je řádek P limit na hranu s testy podle K (testMax 10), ať se rovná výsledku a „Použít“ K nepřepne.
        const kp = !!now && now.key === 'K' && x.key === 'P', sp = kp ? { ...x.sp, testMax: dcfg.sp.testMax } : x.sp;
        return { label: x.label, cfg: { ...dcfg, sp: { ...dcfg.sp, ...sp } }, use: { sp }, current: !!now && (now.key === x.key || kp) };
      })
        : STOPS.map(([k, l]) => ({ label: l, cfg: { ...dcfg, stop: k }, use: { stop: k }, current: dcfg.stop === k }));
      bd = { by: dcfg.by, rows: variants.map(x => {
        const e = evaluate(rows, ema, x.cfg, opts);
        return { label: x.label, stats: e.stats, used: e.final.filter(t => final.has(t.row.idx + '|' + t.row.sig.t)).length, filter: null, use: x.use, current: x.current };
      }).filter(x => x.stats.all.n) };
    } else bd = breakdown(ev, dcfg, ev.statsOf);
    const weeks = E.groupBy(ev.final, t => E.weekOf(t.row.day)), exc = opts.simulate && opts.simulate.excursion ? ev.final.map(t => opts.simulate.excursion(t.row, t)) : [];
    const detail = {
      weeks, months: E.groupBy(ev.final, t => t.row.day.slice(0, 7)), contrast: E.weekContrast(ev.final, weeks),
      mfe: exc.length ? E.histogram(exc.map(x => x.mfe), 0.5, 4) : null, mae: exc.length ? E.histogram(exc.map(x => x.mae), 0.1, 1) : null
    };
    const preset = presetOf(dcfg.sp, dcfg.ex);
    return {
      ok: true, cfg, pick, pickFallback: !best, dims: cb.dims.map(d => ({ label: d.label, vals: d.vals })), grid, preset: preset ? preset.key : null,
      verdict, skipped: ev.skipped, stats: ev.stats, baseStats: ev.baseStats, steps, equity, breakdown: bd, detail,
      trades: ev.final.map(t => {
        const r = t.row, en = r.en;
        return { idx: r.idx, di: t.di, day: r.day, side: r.side, at: en ? hhmmOf(en.t) : r.entries.A.at, t: en ? en.t : r.entries.A.t, sigT: r.sig.t, kind: en ? en.kind : r.entries.A.kind, bars: en ? en.bars : null, price: en ? en.price : r.entries.A.price, r: t.r, risk: t.risk, sl: t.sl, target: t.target, how: t.how, oos: t.di >= opts.split };
      })
    };
  }

  return { RISK, riskOn, riskSeq, kuldaSeq, firstTestOf, PRESETS, presetOf, spActive, condOk, pickCand, signalRow, signalsOf, underOf, SIG_KEYS, DEFAULT_FILTERS, packLv, anyLevel, periodsOf, weekdays, KINDS, KIND_LABEL, STOPS, TARGETS, EXIT, BY, exitActive, simulator, LEVELS, LEVEL_MAX, HOURS, levelOf, isLevel, levelFits, hasLevel, dataParams, passesAll, STRATEGIES, FILTERS, SCOPES, CTX_DIMS, MP_DIMS, MAX_COMBOS, MIN_TRADES, strategyOf, filterOf, bucketsOf, clean, combos, fieldActive, valuesOf, isRange, signalOk, emaSeries, closedAt, emaStore, MAX_EMA, passes, evaluate, verdictOf, filterText, run, runSteps, addRowFilter };
}));
