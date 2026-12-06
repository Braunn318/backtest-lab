'use strict';
// Diagnóza – „Kde ztrácím a kde vydělávám" (docs/ZADANI_LAB_PRESTAVBA.md §2).
//
// Katalog srovnání (§2.3) je JEDNO místo: COMPARISONS. Od 0.5.204
// (docs/ZADANI_LAB_SROZUMITELNOST.md) je karta = jedno srovnání se všemi
// skupinami v malé tabulce (n, targetů %, P/L celkem, průměr na obchod).
// Každá částka v $ na kartě je součet P/L obchodů, které jde pod kartou
// rozbalit – žádné vymyšlené („kdyby") částky. Věta pod tabulkou porovná
// největší skupinu s ostatními dohromady, jen když mají obě strany aspoň
// GREY obchodů; stav karty určuje menší strana. Řazení: „Kde ztrácím" =
// karty se skupinou v mínusu (n ≥ GREY), „Co funguje" = nejlepší skupina
// v plusu, která se od zbytku liší aspoň o polovinu průměru na obchod.
// Otázka, vysvětlení a nápověda [?] ke kartě jsou tady v katalogu.
//
// PRAVIDLA:
//  - Množina = LabSequence.sequenceBase (jako Denní risk a Co kdyby): výchozí
//    přepínače, legacy obchody VSTUPUJÍ do $ (rozhodnutí 3. 10.), do R a ticků ne.
//    Obchod bez pnlRaw vypadne a spočítá se.
//  - Pořadí v dni se počítá nad zvoleným výběrem (instrument, období) – stejně
//    jako simulátor dne, ne přes celý deník.
//  - Nevyplněno je vždy vlastní skupina (kind 'unknown') a nikdy nespadne do
//    „žádná / ne" (kind 'none'). Do vět ani do řazení nevstupuje.
//  - Skupina pod 10 obchodů (SAMPLE_GREY) kartu do seznamů nedostane,
//    10–29 = předběžně (weak). Prahy se nesnižují.
//  - Ruční prahy jen tady: koše pořadí, počtu SL, počtu obchodů za den a psychiky.
//  - Věty říkají fakt, nic nedoporučují.
//
// Čte jen výstup LabNormalize; karta „Vstup, SL nebo cíl?" bere čísla z LabSlTp.

(function (root, factory) {
  const isNode = typeof module !== 'undefined' && module.exports;
  const deps = isNode
    ? ['./sequence.js', './sltp.js', './context.js', './labels.js', './views.js'].map(f => require(f))
    : [root.LabSequence, root.LabSlTp, root.LabContext, root.LabLabels, root.LabViews];
  const api = factory(...deps);
  if (isNode) module.exports = api;
  if (root) root.LabDiagnosis = api;
}(typeof globalThis !== 'undefined' ? globalThis : this, function (SQ, S, CX, L, V) {

  const GREY = S.SAMPLE_GREY;
  const WARN = S.SAMPLE_WARN;
  const TOP_LOSS = 5;
  const TOP_GAIN = 3;
  // Měna částek. Export deníku měnu nenese (futures deníky jsou v USD).
  const CURRENCY = '$';
  const has = v => v !== null && v !== undefined;
  const sum = list => list.reduce((a, v) => a + v, 0);
  const mean = list => (list.length ? sum(list) / list.length : null);

  // Výchozí seznamy slov (§2.3) – upravitelné v Data → Nastavení diagnózy.
  const DEFAULT_WORDS = {
    emotion: ['fomo', 'nasran', 'vztek', 'unaven', 'revenge', 'netrpěliv', 'nervy', 'strach'],
    technical: ['chyba', 'technical', 'easytrade', 'easy trade', 'špatně naplněn', 'zmrvená limitka']
  };

  // Bez diakritiky a velikosti písmen.
  function fold(text) {
    return String(text == null ? '' : text).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  }

  function wordsOf(views = {}) {
    const saved = V.sanitizeWords(views.diagWords) || {};
    return { emotion: saved.emotion || DEFAULT_WORDS.emotion, technical: saved.technical || DEFAULT_WORDS.technical };
  }

  // Poznámka obchodu a plán dne (setup / psychika / poznámka), který deník kopíruje k obchodu.
  function noteTextOf(r) {
    const p = r.dailyPlan || {};
    return [r.comment, p.setup, p.psychology, p.note].filter(Boolean).join('\n');
  }

  function matchedWords(r, words) {
    const text = fold(noteTextOf(r));
    if (!text) return [];
    return [...new Set((words || []).map(w => String(w).trim().toLowerCase()).filter(w => w && text.includes(fold(w))))];
  }

  function stateOf(n) {
    return n < GREY ? 'na' : n < WARN ? 'weak' : 'ok';
  }

  // ------------------------------------------------------------- množina a dny

  function baseOf(records, options = {}) {
    const b = SQ.sequenceBase(records, options);
    const trades = b.ordered.filter(r => has(r.pnlRaw));
    return {
      trades,
      missingPnl: b.ordered.length - trades.length,
      legacy: trades.filter(r => r.isLegacy).length,
      days: new Set(trades.map(r => r.date).filter(Boolean)).size
    };
  }

  // Pořadí v dni, výsledek předchozího obchodu a kolik SL ten den už bylo – nad
  // seřazenou množinou (datum, čas vstupu). Plus průběh dne v $ (maximum, konec).
  function dayInfoOf(trades) {
    const info = new Map();
    const days = [];
    let current = null;
    for (const r of trades) {
      if (!current || current.date !== r.date) {
        current = { date: r.date, trades: [], cum: 0, peak: 0, sl: 0 };
        days.push(current);
      }
      const prev = current.trades[current.trades.length - 1];
      info.set(r, {
        no: current.trades.length + 1,
        prev: prev ? (prev.result === 'target' || prev.result === 'stoploss' || prev.result === 'breakeven' ? prev.result : 'other') : 'FIRST',
        slBefore: current.sl
      });
      current.trades.push(r);
      if (r.result === 'stoploss') current.sl++;
      current.cum += r.pnlRaw;
      current.peak = Math.max(current.peak, current.cum);
    }
    for (const d of days) {
      d.pnl = d.cum;
      d.count = d.trades.length;
      for (const r of d.trades) info.get(r).dayCount = d.count;
    }
    return { info, days };
  }

  // ------------------------------------------------------------- katalog srovnání

  const UNKNOWN = 'UNKNOWN';
  const dim = key => CX.DIMENSIONS.find(d => d.key === key);
  // Dimenze Kontextu (tři stavy) → klíč skupiny; nevyplněno = UNKNOWN. Vědomé
  // „nevím" typu dne (hodnota UNKNOWN deníku) je jiná skupina: DAY_UNKNOWN.
  const VOCAB_UNKNOWN = 'DAY_UNKNOWN';
  const fromDim = key => r => {
    const v = dim(key).valueOf(r);
    if (v.kind === 'unknown') return UNKNOWN;
    return v.key === UNKNOWN ? VOCAB_UNKNOWN : v.key;
  };
  const kindOfKeys = noneKeys => k => (k === UNKNOWN ? 'unknown' : noneKeys.includes(k) ? 'none' : 'value');
  const labelFromDim = (key, prefix) => k => (k === UNKNOWN ? `${prefix}: nevyplněno`
    : `${prefix}: ${dim(key).labelOf(k === VOCAB_UNKNOWN ? UNKNOWN : k)}`);

  const ABS_RE = /^ABS_/;
  function orderFlowOf(r) {
    if (r.ofConfirmState === 'unknown') return UNKNOWN;
    if (r.ofConfirmState === 'none') return 'NONE';
    return r.ofConfirm.some(k => ABS_RE.test(k)) ? 'ABS' : 'OTHER';
  }

  // Koše psychiky 1–8 – stejné pro obchod i den.
  function psychBin(value) {
    const n = Number(String(value == null ? '' : value).replace(',', '.'));
    if (value == null || String(value).trim() === '' || !Number.isFinite(n)) return UNKNOWN;
    return n <= 3 ? '1-3' : n <= 5 ? '4-5' : '6-8';
  }
  const psychOf = r => psychBin(r.psychBefore);
  // Psychika dne před seancí (deník 4.8.7, dayNotes[date].psych.before – normalize → r.dayPsych).
  const dayPsychOf = r => psychBin(r.dayPsych ? r.dayPsych.before : null);

  const fixed = groups => ({ groups });
  // when: 'before' = známé před vstupem (smí do filtrů Co kdyby), 'after' = zapsané
  // až po obchodu, 'day' = průběh dne (pravidla dne v Co kdyby).
  const COMPARISONS = [
    {
      key: 'order', title: 'Pořadí obchodu v dni',
      question: "Kolikátý obchod dne ti vydělává?",
      explain: "Porovnává obchody podle toho, kolikátý byl ten den (1., 2., 3., 4. a další). Pořadí Lab počítá z času vstupu ve vybraném období a instrumentu.",
      help: "Pořadí se počítá jen z obchodů ve výběru – se zapnutým filtrem setupu vyjde jinak. Pozdější obchody dne bývají ovlivněné tím, co se stalo předtím; podívej se i na kartu „Co se děje, když už máš ten den SL?“.", when: 'day',
      ...fixed([['1', '1. obchod dne'], ['2', '2. obchod dne'], ['3', '3. obchod dne'], ['4', '4. a další obchod dne']]),
      groupOf: (r, i) => (i.no >= 4 ? '4' : String(i.no))
    },
    {
      key: 'prev', title: 'Po čem obchod přišel',
      question: "Jak obchoduješ po ztrátě a po zisku?",
      explain: "Porovnává obchody podle výsledku předchozího obchodu téhož dne. První obchod dne má vlastní řádek.",
      help: "Předchozí obchod = předchozí obchod ve výběru, seřazeno podle času vstupu. BE a jiné výsledky mají vlastní řádek.", when: 'day',
      ...fixed([['FIRST', 'První obchod dne'], ['stoploss', 'Obchod po SL'], ['target', 'Obchod po targetu'], ['breakeven', 'Obchod po BE'], ['other', 'Obchod po jiném výsledku']]),
      groupOf: (r, i) => i.prev
    },
    {
      key: 'slBefore', title: 'Kolik SL už ten den bylo',
      question: "Co se děje, když už máš ten den SL?",
      explain: "Porovnává obchody podle toho, kolik stoplossů ten den už před nimi bylo.",
      help: "Počítají se jen SL ze stejného dne ve výběru. Co by udělalo pravidlo „konec po N SL“, vyzkoušíš v Co kdyby.", when: 'day',
      ...fixed([['0', 'Před prvním SL dne'], ['1', 'Po jednom SL ve stejný den'], ['2', 'Po dvou a více SL ve stejný den']]),
      groupOf: (r, i) => (i.slBefore >= 2 ? '2' : String(i.slBefore))
    },
    {
      key: 'dayCount', title: 'Dny podle počtu obchodů',
      question: "Vyplácejí se dny s hodně obchody?",
      explain: "Porovnává celé dny podle počtu obchodů (nejvýš 2, 3–4, 5 a víc). Sloupec Obchodů ukazuje dny i obchody.",
      help: "Den s mnoha obchody může být důsledek ztrát (dorovnávání), ne jejich příčina. P/L celkem je součet všech obchodů těch dnů.", when: 'day', unit: 'day',
      ...fixed([['2', 'Dny s nejvýš 2 obchody'], ['3', 'Dny se 3–4 obchody'], ['5', 'Dny s 5 a více obchody']]),
      groupOf: (r, i) => (i.dayCount <= 2 ? '2' : i.dayCount <= 4 ? '3' : '5')
    },
    { key: 'giveBack', title: 'Vrácený zisk',
      question: "Kolik vracíš z denního zisku?",
      explain: "Bere dny, které byly během dne v plusu, a sčítá obchody po denním maximu – tedy kolik z nejvyššího zisku dne se vrátilo.",
      help: "Denní maximum je nejvyšší průběžný součet P/L dne. Obchody po něm dohromady dávají přesně to, o kolik den z maxima spadl. Pravidlo „vrácení zisku z maxima“ vyzkoušíš v Co kdyby.", when: 'day', special: true },
    {
      key: 'emotion', title: 'Emoce v poznámce',
      question: "Co stojí obchody s emocí v poznámce?",
      explain: "Porovnává obchody, v jejichž poznámce nebo plánu dne je slovo ze seznamu emocí (FOMO, vztek …), s ostatními.",
      help: "Seznam slov upravíš v Datech → Nastavení diagnózy. Hledá se bez diakritiky a stačí začátek slova. Poznámku píšeš po obchodu, takže to nejde použít jako filtr před vstupem.", when: 'after',
      groups: [['MATCH', 'Obchody s emocí v poznámce'], ['REST', 'Obchody bez emoce v poznámce', 'rest']],
      groupOf: (r, i, ctx) => (matchedWords(r, ctx.words.emotion).length ? 'MATCH' : 'REST')
    },
    {
      key: 'technical', title: 'Technická chyba v poznámce',
      question: "Kolik stojí technické chyby?",
      explain: "Porovnává obchody, v jejichž poznámce nebo plánu dne je slovo ze seznamu technických chyb (chyba, špatně naplněn …), s ostatními.",
      help: "Seznam slov upravíš v Datech → Nastavení diagnózy. Obchod bez poznámky spadne mezi „bez chyby“ – nezapsaná chyba se nepozná.", when: 'after',
      groups: [['MATCH', 'Obchody s technickou chybou v poznámce'], ['REST', 'Obchody bez technické chyby v poznámce', 'rest']],
      groupOf: (r, i, ctx) => (matchedWords(r, ctx.words.technical).length ? 'MATCH' : 'REST')
    },
    {
      key: 'setup', title: 'Setup',
      question: "Který setup vydělává?",
      explain: "Porovnává obchody podle setupu zadaného v deníku.",
      help: "Počítá se jen hlavní setup, sekundární ne – stejně jako statistiky deníku. Bez setupu = nevyplněno.", when: 'before', dynamic: true,
      labelOf: k => (k === UNKNOWN ? 'Bez setupu' : `Setup ${L.labelOf('SETUP', k)}`),
      groupOf: r => r.setupCode || UNKNOWN
    },
    {
      key: 'orderFlow', title: 'Order flow',
      question: "Pomáhá potvrzení z order flow?",
      explain: "Porovnává obchody s absorpcí (ABS), s jiným potvrzením z order flow a vědomě bez potvrzení.",
      help: "„Žádné“ je vědomě zadaná volba v deníku. Nevyplněné pole je samostatný řádek a do vět nevstupuje.", when: 'before',
      groups: [['ABS', 'S absorpcí (ABS) v order flow'], ['OTHER', 'Jiné potvrzení order flow bez ABS'], ['NONE', 'Order flow „žádné"', 'none'], [UNKNOWN, 'Order flow nevyplněno', 'unknown']],
      groupOf: orderFlowOf
    },
    {
      key: 'targetType', title: 'Typ cíle',
      question: "Jaký typ cíle se ti vyplácí?",
      explain: "Porovnává obchody podle typu cíle, který jsi zadal v deníku (Cíl 1 typ).",
      help: "Typ cíle zadáváš ručně. Když ho vyplňuješ až po výstupu, může zkreslovat (ziskové obchody pak dostanou „ruční výstup“). Má-li cíl víc typů, počítá se první.", when: 'before', dynamic: true,
      labelOf: k => (k === UNKNOWN ? 'Typ cíle nevyplněn' : `Cíl ${L.labelOf('TARGET_LEVEL', k)}`),
      groupOf: r => (r.targetLevel1 && r.targetLevel1.type) || UNKNOWN
    },
    {
      key: 'grade', title: 'Známka',
      question: "Odpovídá výsledek známce A/B/C?",
      explain: "Porovnává obchody podle známky, kterou jsi obchodu dal v deníku.",
      help: "Známka daná až po výsledku zkresluje – deník ji pozná jako „doplněnou zpětně“. Bez známky = nevyplněno.", when: 'before',
      groups: [['A', 'Známka A'], ['B', 'Známka B'], ['C', 'Známka C'], [UNKNOWN, 'Bez známky', 'unknown']],
      groupOf: r => (['A', 'B', 'C'].includes(r.grade) ? r.grade : UNKNOWN)
    },
    {
      key: 'side', title: 'Směr',
      question: "Long, nebo short?",
      explain: "Porovnává obchody podle směru.",
      help: "Rozdíl mezi longy a shorty často jen kopíruje trh v daném období – porovnej s trendem.", when: 'before',
      groups: [['long', 'Long'], ['short', 'Short'], [UNKNOWN, 'Směr nevyplněn', 'unknown']],
      groupOf: r => (r.side === 'long' || r.side === 'short' ? r.side : UNKNOWN)
    },
    {
      key: 'session', title: 'Seance',
      question: "Ve které seanci se ti daří?",
      explain: "Porovnává obchody podle seance, do které spadá čas vstupu.",
      help: "Seanci dopočítává deník z času vstupu (berlínský čas); Lab ji jen přebírá. Seance neznámá = deník ji nespočítal.", when: 'before', dynamic: true,
      labelOf: k => (k === UNKNOWN ? 'Seance neznámá' : `Seance ${L.labelOf('SESSION', k)}`),
      groupOf: r => (r.ctx.session.state === 'value' ? r.ctx.session.value : UNKNOWN)
    },
    {
      key: 'trendHtf', title: 'Trend 30m vůči směru',
      question: "Obchoduješ po trendu 30m?",
      explain: "Porovnává obchody po trendu 30m, proti němu a v range – podle trendu 30m zadaného v deníku a směru obchodu.",
      help: "Trend 30m zadáváš ručně před vstupem. Range má vlastní řádek, nevyplněno do vět nevstupuje.", when: 'before',
      groups: [['WITH', 'Po trendu 30m'], ['AGAINST', 'Proti trendu 30m'], ['RANGE', 'Trend 30m range'], [UNKNOWN, 'Trend 30m nevyplněn', 'unknown']],
      groupOf: fromDim('trendHtfAlign')
    },
    {
      key: 'absLocation', title: 'Absorpce – kde',
      question: "Kde byla absorpce?",
      explain: "Porovnává obchody podle toho, kde byla absorpce: na extrému, uprostřed, nebo vědomě žádná.",
      help: "„Bez absorpce“ je vědomě zadaná volba, nevyplněné pole je samostatný řádek.", when: 'before',
      groups: [['EXTREME', 'Absorpce na extrému'], ['MIDDLE', 'Absorpce uprostřed'], ['NONE', 'Bez absorpce', 'none'], [UNKNOWN, 'Absorpce nevyplněna', 'unknown']],
      groupOf: fromDim('absLocation')
    },
    {
      key: 'psychBefore', title: 'Psychika před vstupem',
      question: "Jak se ti daří podle psychiky před vstupem?",
      explain: "Porovnává obchody podle psychiky před vstupem (škála 1–8, 1 nejhorší) ve skupinách 1–3, 4–5 a 6–8.",
      help: "Psychiku před vstupem zadáváš v deníku u obchodu. Skupiny jsou pevné, aby měly dost obchodů.", when: 'before',
      groups: [['1-3', 'Psychika před vstupem 1–3'], ['4-5', 'Psychika před vstupem 4–5'], ['6-8', 'Psychika před vstupem 6–8'], [UNKNOWN, 'Psychika nevyplněna', 'unknown']],
      groupOf: psychOf
    },
    {
      key: 'psychDayBefore', title: 'Psychika dne před seancí',
      question: "Jak se ti daří podle psychiky dne?",
      explain: "Porovnává obchody podle psychiky dne před seancí (škála 1–8, 1 nejhorší) ve skupinách 1–3, 4–5 a 6–8.",
      help: "Psychiku dne zadáváš v okně Kontext dne. Všechny obchody dne dostanou stejnou hodnotu.", when: 'day',
      groups: [['1-3', 'Psychika dne 1–3'], ['4-5', 'Psychika dne 4–5'], ['6-8', 'Psychika dne 6–8'], [UNKNOWN, 'Psychika dne nevyplněna', 'unknown']],
      groupOf: dayPsychOf
    },
    {
      key: 'openVsValue', title: 'Kontext dne – open vůči value',
      question: "Kde den otevřel vůči value?",
      explain: "Porovnává obchody podle toho, kde trh ten den otevřel vůči value předchozího dne (kontext dne).",
      help: "Kontext dne zadáváš ráno v okně Kontext dne. Den bez něj = nevyplněno.", when: 'day', dynamic: true,
      labelOf: labelFromDim('openVsValue', 'Open'), kindOf: kindOfKeys([]), groupOf: fromDim('openVsValue')
    },
    {
      key: 'dayTypeActual', title: 'Kontext dne – typ dne skutečný',
      question: "Jaký byl den?",
      explain: "Porovnává obchody podle skutečného typu dne, který jsi zapsal večer (trend, balance, P / b profil …).",
      help: "Typ dne zapisuješ až po seanci, takže to není podmínka před vstupem. „Nevím“ je vědomá volba, nevyplněno je samostatný řádek.", when: 'day', dynamic: true,
      labelOf: labelFromDim('dayTypeActual', 'Typ dne'), kindOf: kindOfKeys([VOCAB_UNKNOWN]), groupOf: fromDim('dayTypeActual')
    },
    {
      key: 'newsEvent', title: 'Kontext dne – zprávy',
      question: "Jak obchoduješ ve dnech se zprávami?",
      explain: "Porovnává obchody podle zpráv toho dne (CPI, FOMC, NFP, jiné, bez zpráv).",
      help: "Zprávy zadáváš v kontextu dne; deník je umí předvyplnit z ekonomického kalendáře, do exportu ale jde jen to, co je uložené.", when: 'day', dynamic: true,
      labelOf: labelFromDim('newsEvent', 'Zprávy'), kindOf: kindOfKeys(['NONE']), groupOf: fromDim('newsEvent')
    }
  ];

  // Klíče skupin, podle kterých jde obchod vyřadit (filtry B v Co kdyby).
  function filterKeysOf(r) {
    const out = {};
    for (const c of COMPARISONS) if (c.when === 'before' && c.groupOf) out[c.key] = c.groupOf(r, {}, {});
    return out;
  }

  // Skupiny srovnání, které jde vybrat ve filtrech (z dat + pevné).
  function groupChoices(trades, key) {
    const c = COMPARISONS.find(x => x.key === key);
    const keys = c.dynamic ? [...new Set(trades.map(r => c.groupOf(r, {}, {})))] : c.groups.map(g => g[0]);
    return keys.map(k => ({ key: k, label: groupLabel(c, k), kind: groupKind(c, k) }));
  }

  function groupLabel(c, key) {
    if (c.dynamic) return c.labelOf(key);
    const g = c.groups.find(x => x[0] === key);
    return g ? g[1] : key;
  }

  function groupKind(c, key) {
    if (c.kindOf) return c.kindOf(key);
    if (c.dynamic) return key === UNKNOWN ? 'unknown' : 'value';
    const g = c.groups.find(x => x[0] === key);
    return (g && g[2]) || (key === UNKNOWN ? 'unknown' : 'value');
  }

  // ------------------------------------------------------------- čísla skupiny

  function statsOf(list) {
    const pnl = sum(list.map(r => r.pnlRaw));
    const targets = list.filter(r => r.result === 'target').length;
    return {
      n: list.length,
      pnl,
      targets,
      stops: list.filter(r => r.result === 'stoploss').length,
      targetPct: list.length ? targets / list.length : null,
      avg: list.length ? pnl / list.length : null,
      days: new Set(list.map(r => r.date).filter(Boolean)).size
    };
  }

  function compareGroups(c, trades, info, ctx) {
    const buckets = new Map();
    if (!c.dynamic) for (const [key] of c.groups) buckets.set(key, []);
    for (const r of trades) {
      const key = c.groupOf(r, info.get(r), ctx);
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(r);
    }
    // Řádek „nevyplněno" je vždy vidět, i s nulou (§2) – u dynamických srovnání ho přidat.
    if (c.dynamic && !buckets.has(UNKNOWN)) buckets.set(UNKNOWN, []);
    let keys = [...buckets.keys()];
    // Dynamické skupiny od největší, nevyplněno na konec.
    if (c.dynamic) keys = keys.sort((a, b) => (a === UNKNOWN) - (b === UNKNOWN) || buckets.get(b).length - buckets.get(a).length || String(a).localeCompare(String(b)));
    return keys.map(key => {
      const list = buckets.get(key);
      return {
        id: `${c.key}:${key}`, comparison: c.key, key, label: groupLabel(c, key), kind: groupKind(c, key),
        ...statsOf(list), state: stateOf(list.length), records: list
      };
    });
  }

  // ------------------------------------------------------------- věta karty (§2)

  // Varování o odlehlých obchodech: 2 největší obchody (podle |P/L|) tvoří víc
  // než polovinu P/L strany. Platí pro každou stranu, o které věta mluví.
  function outliersOf(side) {
    if (!side || side.n < 3 || !side.pnl) return null;
    const top = [...side.records].sort((a, b) => Math.abs(b.pnlRaw) - Math.abs(a.pnlRaw)).slice(0, 2);
    const topSum = sum(top.map(r => r.pnlRaw));
    if (Math.sign(topSum) !== Math.sign(side.pnl) || Math.abs(topSum) <= Math.abs(side.pnl) / 2) return null;
    return { name: side.name, records: top, pnl: top.map(r => r.pnlRaw) };
  }

  // Strany srovnání: největší skupina proti ostatním dohromady (u dvou skupin
  // = proti té druhé). Nevyplněno do vět nevstupuje.
  function sidesOf(groups) {
    const value = groups.filter(g => g.kind !== 'unknown' && g.n > 0).sort((a, b) => b.n - a.n);
    if (!value.length) return null;
    const a = value[0];
    const others = value.slice(1);
    const records = others.flatMap(g => g.records);
    const b = others.length === 1
      ? { ...others[0], name: others[0].label, combined: false }
      : { ...statsOf(records), records, label: 'Ostatní dohromady', name: 'ostatní dohromady', combined: true };
    return { a: { ...a, name: a.label }, b };
  }

  // Částka se znaménkem a mezerou po tisících: „+1 238 $", „−300 $".
  function money(v) {
    const x = Math.round(v);
    const abs = String(Math.abs(x)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
    return (x > 0 ? '+' : x < 0 ? '−' : '') + abs + ' ' + CURRENCY;
  }

  // Jedna až dvě věty, jen fakta. Srovnání se vysloví, jen když mají obě
  // strany aspoň GREY obchodů; stav karty určuje MENŠÍ strana.
  function sentenceOf(sides) {
    if (!sides) return { state: 'na', text: 'Ve výběru nejsou žádné obchody s vyplněnou hodnotou.', warnings: [] };
    const { a, b } = sides;
    const warnings = [a, b].filter(s => s && s.n).map(outliersOf).filter(Boolean)
      .map(o => ({ ...o, text: `Výsledek „${o.name}" stojí hlavně na 2 obchodech (${o.pnl.map(money).join(' a ')}).` }));
    if (!b.n) return { state: 'na', text: `Na srovnání chybí druhá skupina – všechny obchody s vyplněnou hodnotou jsou „${a.name}".`, warnings };
    const small = a.n <= b.n ? a : b;
    const minN = Math.min(a.n, b.n);
    const state = stateOf(minN);
    if (minN < GREY) return { state, minN, text: `Na srovnání je zatím málo obchodů (${small.name} má n = ${small.n}).`, warnings };
    const where = a.pnl > 0 ? 'je v plusu' : a.pnl < 0 ? 'je v mínusu' : 'je na nule';
    const diff = a.avg - b.avg;
    const how = Math.abs(diff) < 0.5 ? 'stejně' : diff > 0 ? 'víc' : 'méně';
    const text = `${state === 'weak' ? 'Předběžně: ' : ''}${a.name} ${where} (${money(a.pnl)}) a na obchod dává ${how} (${money(a.avg)}) než ${b.name} (${money(b.avg)}).`;
    return { state, minN, text, warnings };
  }

  // ------------------------------------------------------------- vrácený zisk

  // Dny, které byly během dne v plusu (maximum dne > 0): obchody PO denním
  // maximu dohromady dávají přesně to, o kolik den z maxima spadl – částka na
  // kartě je tak součet P/L obchodů, které jde rozbalit (§1).
  function giveBackOf(days) {
    const list = days.filter(d => d.peak > 0).map(d => {
      let cum = 0, peakAt = -1, peak = 0;
      d.trades.forEach((r, i) => { cum += r.pnlRaw; if (cum > peak) { peak = cum; peakAt = i; } });
      const after = d.trades.slice(peakAt + 1);
      return { date: d.date, peak, end: d.pnl, givenBack: -sum(after.map(r => r.pnlRaw)), after, trades: d.trades };
    });
    const records = list.flatMap(d => d.after);
    return {
      days: list.length,
      givenBack: sum(list.map(d => d.givenBack)),
      endedNegative: list.filter(d => d.end < 0).length,
      dayList: list,
      group: {
        id: 'giveBack:AFTER_PEAK', comparison: 'giveBack', key: 'AFTER_PEAK', kind: 'value',
        label: 'Obchody po denním maximu', ...statsOf(records), state: stateOf(records.length), records
      }
    };
  }

  // ------------------------------------------------------------- karta = jedno srovnání

  const isRanked = g => g.kind !== 'unknown' && g.n >= GREY;

  function cardOf(c, groups, extra = {}) {
    const sides = c.special ? null : sidesOf(groups);
    const s = c.special ? specialSentence(extra.giveBack) : sentenceOf(sides);
    const ranked = groups.filter(isRanked);
    const worst = ranked.filter(g => g.pnl < 0).sort((x, y) => x.pnl - y.pnl)[0] || null;
    // Co funguje: nejlepší skupina v plusu, která se od zbytku liší aspoň o polovinu
    // svého průměru na obchod (zbytek = ostatní vyplněné skupiny srovnání).
    let best = null;
    const pos = ranked.filter(g => g.pnl > 0).sort((x, y) => y.pnl - x.pnl)[0];
    if (pos) {
      const rest = statsOf(groups.filter(g => g !== pos && g.kind !== 'unknown').flatMap(g => g.records));
      if (rest.n && pos.avg - rest.avg >= pos.avg / 2) best = { ...pos, restAvg: rest.avg };
    }
    return {
      key: c.key, title: c.title, question: c.question, explain: c.explain, help: c.help,
      when: c.when, unit: c.unit || 'trade', special: !!c.special,
      groups, sides, state: s.state, sentence: s.text, warnings: s.warnings,
      worst, best, ranked: ranked.length > 0,
      records: groups.flatMap(g => g.records),
      ...extra
    };
  }

  function specialSentence(gb) {
    const g = gb.group;
    const state = stateOf(g.n);
    if (!gb.days) return { state: 'na', text: 'Ve výběru není den, který by byl během dne v plusu.', warnings: [] };
    const text = `${state === 'weak' ? 'Předběžně: ' : ''}${gb.days} ${gb.days === 1 ? 'den byl' : gb.days <= 4 ? 'dny byly' : 'dnů bylo'} během dne v plusu; ${g.n} obchodů po denním maximu dohromady dalo ${money(g.pnl)}. ${gb.endedNegative} z těch dnů ${gb.endedNegative === 1 ? 'skončil' : 'skončilo'} v mínusu.`;
    const o = outliersOf({ ...g, name: g.label });
    return { state, text, warnings: o ? [{ ...o, text: `Výsledek „${o.name}" stojí hlavně na 2 obchodech (${o.pnl.map(money).join(' a ')}).` }] : [] };
  }

  // Kde ztrácím / Co funguje (§3). Karta je jen v jednom seznamu – tam, kde má
  // větší absolutní částku. Stejná množina obchodů (1. obchod dne = první v dni)
  // jen jednou. Karty bez skupiny s n ≥ GREY jen ve „všech".
  function listsOf(cards, index) {
    const sig = g => g.records.map(r => index.get(r)).sort((a, b) => a - b).join(',');
    const loss = [], gain = [];
    for (const c of cards) {
      const l = c.worst ? Math.abs(c.worst.pnl) : 0;
      const g = c.best ? c.best.pnl : 0;
      if (!l && !g) continue;
      if (l >= g) loss.push(c); else gain.push(c);
    }
    const pick = (list, by, count) => {
      const seen = new Set(), out = [];
      for (const c of list) {
        const s = sig(by(c));
        if (seen.has(s)) continue;
        seen.add(s);
        out.push(c);
        if (out.length === count) break;
      }
      return out;
    };
    return {
      loss: pick(loss.sort((a, b) => a.worst.pnl - b.worst.pnl), c => c.worst, TOP_LOSS),
      gain: pick(gain.sort((a, b) => b.best.pnl - a.best.pnl), c => c.best, TOP_GAIN)
    };
  }

  // ------------------------------------------------------------- hlavička

  function mondayOf(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
    if (!m) return null;
    const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
    d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
    return d.toISOString().slice(0, 10);
  }

  // P/L po týdnech (týden od pondělí). pnlOf umí i jiný P/L než pnlRaw (Co kdyby).
  function weeklyOf(items, pnlOf = r => r.pnlRaw, dateOf = r => r.date) {
    const weeks = new Map();
    for (const x of items) {
      const w = mondayOf(dateOf(x));
      if (!w) continue;
      if (!weeks.has(w)) weeks.set(w, { week: w, pnl: 0, n: 0 });
      const row = weeks.get(w);
      row.pnl += pnlOf(x);
      row.n++;
    }
    return [...weeks.values()].sort((a, b) => a.week.localeCompare(b.week));
  }

  // Win % = targety z rozhodnutých (target + SL), R jen u obchodů, které ho mají
  // (legacy ne). Poplatek v R = komise ÷ riziko obchodu (SL × tick × kontrakty).
  // Win % potřebné na nulu: p × výhra = (1 − p) × ztráta + poplatek → p = (ztráta + poplatek) ÷ (výhra + ztráta).
  function headerOf(trades) {
    const st = statsOf(trades);
    const wins = trades.filter(r => r.result === 'target');
    const losses = trades.filter(r => r.result === 'stoploss');
    const winR = wins.map(r => r.rSigned).filter(has);
    const lossR = losses.map(r => r.rSigned).filter(has);
    const feeRs = trades.filter(r => r.riskUSD > 0).map(r => (r.commission || 0) / r.riskUSD);
    const avgWinR = mean(winR), avgLossR = mean(lossR), feeR = mean(feeRs);
    const W = avgWinR, Lo = has(avgLossR) ? Math.abs(avgLossR) : null;
    return {
      n: st.n,
      pnl: st.pnl,
      fees: sum(trades.map(r => r.commission || 0)),
      targets: wins.length,
      stops: losses.length,
      winRate: wins.length + losses.length ? wins.length / (wins.length + losses.length) : null,
      avgWinR, avgLossR, winRN: winR.length, lossRN: lossR.length,
      feeR, feeN: feeRs.length,
      breakEvenWinRate: has(W) && has(Lo) && has(feeR) && W + Lo > 0 ? (Lo + feeR) / (W + Lo) : null,
      days: st.days,
      legacy: trades.filter(r => r.isLegacy).length
    };
  }

  // ------------------------------------------------------------- 2.4 vstup, SL nebo cíl

  // Všechna čísla z LabSlTp (stejné funkce jako obrazovka SL a TP), nad obchody
  // s ticky – legacy do ticků nevstupují.
  function entrySlTargetOf(trades) {
    const perf = trades.filter(r => !r.isLegacy);
    const m = S.mfeStopped(perf);
    const w = S.maeWinners(perf);
    const tp = S.tpAfter(perf);
    const oneR = m.byR.find(x => x.r === 1);
    return {
      noRunTicks: S.ENTRY_NO_RUN_TICKS,
      entry: {
        n: m.n, stopped: m.stopped, noRun: m.noRun.length, zero: m.zero.length,
        oneR: oneR ? oneR.reach : 0, oneRN: oneR ? oneR.n : 0, state: stateOf(m.n),
        records: { measured: m.measured, noRun: m.noRun, zero: m.zero, oneR: m.reachOneR }
      },
      sl: { n: w.n, winners: w.winners, p90: w.p90, medianSl: S.slMedian(perf), slN: perf.filter(r => has(r.slTicks)).length, state: stateOf(w.n), records: w.records },
      target: { n: tp.n, targets: tp.targets, p50: tp.p50, oneR: tp.oneR.records.length, oneRN: tp.oneR.n, state: stateOf(tp.n), records: { observed: tp.observed, oneR: tp.oneR.records } }
    };
  }

  // ------------------------------------------------------------- celek

  function computeDiagnosis(records, options = {}, opts = {}) {
    const base = baseOf(records, options);
    const trades = base.trades;
    const { info, days } = dayInfoOf(trades);
    const ctx = { words: opts.words || DEFAULT_WORDS };
    const index = new Map(trades.map((r, i) => [r, i]));
    const giveBack = giveBackOf(days);
    // Karta = jedno srovnání se všemi skupinami (§2).
    const comparisons = COMPARISONS.map(c => (c.special
      ? cardOf(c, [giveBack.group], { giveBack })
      : cardOf(c, compareGroups(c, trades, info, ctx))));
    return {
      base,
      header: headerOf(trades),
      weekly: weeklyOf(trades),
      comparisons,
      lists: listsOf(comparisons, index),
      giveBack: { days: giveBack.days, givenBack: giveBack.givenBack, endedNegative: giveBack.endedNegative, dayList: giveBack.dayList },
      entrySlTarget: entrySlTargetOf(trades),
      words: ctx.words,
      dayInfo: info
    };
  }

  return {
    GREY, WARN, TOP_LOSS, TOP_GAIN, DEFAULT_WORDS, COMPARISONS, UNKNOWN, CURRENCY,
    fold, wordsOf, noteTextOf, matchedWords, stateOf, baseOf, dayInfoOf, statsOf, money, outliersOf, sidesOf, sentenceOf,
    filterKeysOf, groupChoices, groupLabel, mondayOf, weeklyOf, headerOf, entrySlTargetOf, computeDiagnosis
  };
}));
