'use strict';
// M2 retest (docs/ZADANI_LAB_M2_RETEST.md) – parametry průchodu historií:
// výchozí hodnoty, povolené rozsahy a čištění. Jediné místo; sdílí ho okno,
// views.js (uložení) i výpočet na pozadí.

(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.LabRetestParams = api;
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {

  const DATE = /^\d{4}-\d{2}-\d{2}$/;
  const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

  // detect: mění, co detektor najde (ověření detektoru platí jen pro stejné hodnoty).
  const FIELDS = [
    { key: 'root', group: 'data', label: 'Instrument', type: 'text', def: 'ES', re: /^[A-Z0-9_.-]{1,20}$/, upper: true, detect: true },
    { key: 'from', group: 'data', label: 'Od', type: 'date', def: '', re: DATE, empty: true },
    { key: 'to', group: 'data', label: 'Do', type: 'date', def: '', re: DATE, empty: true },
    { key: 'side', group: 'data', label: 'Směr', type: 'choice', def: 'both', options: [['both', 'long i short'], ['long', 'jen long'], ['short', 'jen short']] },

    { key: 'window', group: 'window', label: 'Okno dne', type: 'choice', def: 'fixed', detect: true, options: [['fixed', 'pevné (čas Berlín)'], ['open', 'podle otevření RTH'], ['rth', 'celá RTH']],
      hint: 'Otevření RTH = 9:30 New York. V týdnech, kdy se USA a Evropa liší v letním čase, otevírá trh ve 14:30.' },
    { key: 'winFrom', group: 'window', label: 'Pevné okno od', type: 'time', def: '15:30', re: TIME, detect: true },
    { key: 'winTo', group: 'window', label: 'Pevné okno do', type: 'time', def: '17:00', re: TIME, detect: true },
    { key: 'openMinutes', group: 'window', label: 'Délka od otevření (min)', type: 'num', def: 90, min: 5, max: 390, int: true, detect: true },

    { key: 'm2Mode', group: 'setup', label: 'Pravidla M2', type: 'choice', def: 'best', detect: true,
      options: [['best', 'M2_Zones: HH/LL/OB/GAP'], ['all', 'M2_Zones: všichni čekající'], ['last', 'původní Lab (poslední svíčka podle barvy)']],
      hint: 'M2_Zones = stejná pravidla jako tvůj indikátor v CW charts: zavření pod 50 % rozpětí svíčky, potvrzení bez časového limitu.' },
    { key: 'K', group: 'setup', label: 'Potvrzení M2 do (svíček)', type: 'num', def: 5, min: 1, max: 30, int: true, detect: true, hint: 'Platí jen pro původní pravidla Labu.' },
    { key: 'hvnK', group: 'setup', label: 'HVN: násobek mediánu', type: 'num', def: 2, min: 1, max: 10, detect: true,
      hint: 'Cena patří do HVN, když má vyhlazený objem aspoň tolikrát větší než medián profilu dne.' },
    { key: 'hvnSmooth', group: 'setup', label: 'HVN: vyhlazení (ticků)', type: 'num', def: 5, min: 1, max: 41, int: true, odd: true, detect: true, hint: 'Jen lichý počet (cena uprostřed).' },
    { key: 'lvnK', group: 'setup', label: 'LVN: podíl mediánu', type: 'num', def: 0.5, min: 0.05, max: 1,
      hint: 'Jen Strategy tester. Cena patří do LVN, když má vyhlazený objem nejvýš tuhle část mediánu profilu dne a nad i pod ní se obchodovalo víc.' },
    { key: 'prevDays', group: 'setup', label: 'Zóny z minulých dnů (dnů zpět)', type: 'num', def: 3, min: 0, max: 10, int: true, detect: true,
      hint: 'VA, VPOC a HVN celých předchozích dnů a VPOC jejich 30min svíček, které do začátku dne nikdo netestoval. 0 = jen zóny dne.' },
    { key: 'maxZoneGap', group: 'setup', label: 'Zóna nejdál (ticků pod M2)', type: 'num', def: 8, min: 0, max: 100000, int: true, detect: true,
      hint: 'Zóna se počítá, jen když její horní hrana leží nejvýš tolik ticků pod low M2 (u shortu nad high). 0 = jen zóna, která se s M2 překrývá, 100000 = bez omezení.' },
    { key: 'zoneSource', group: 'setup', label: 'Zdroj zón', type: 'choice', def: 'profile', detect: true,
      options: [['profile', 'profil objemu (VA, VPOC, HVN)'], ['lta', 'LTA úrovně'], ['both', 'obojí']],
      hint: 'LTA úrovně z archivu deníku (od 1. 11. 2026) a ze staršího XML archivu, když ho dole vybereš. Bez high / low dne a Asie. Platí verze úrovní z okamžiku potvrzení M2. Dny bez úrovní se s LTA vyřadí.' },
    { key: 'ltaWidth', group: 'setup', label: 'LTA čára bez zóny: ± ticků', type: 'num', def: 4, min: 0, max: 40, int: true, detect: true,
      hint: 'Úroveň bez rozsahu zóny (Put Wall, YvPOC…) se bere jako cena ± tolik ticků. LUDVIK zóny mají svůj rozsah od–do.' },
    { key: 'vaPct', group: 'setup', label: 'Value area (%)', type: 'num', def: 70, min: 1, max: 100, detect: true },
    { key: 'signalRule', group: 'setup', label: 'Signální svíčka B / C / D', type: 'choice', def: 'touch', options: [['touch', 'dotkne se M2 a nezavře za ní'], ['inside', 'zavře uvnitř M2']] },
    { key: 'testTicks', group: 'setup', label: 'Test M2 = cena přijde nejdál (ticků nad M2)', type: 'num', def: 0, min: 0, max: 8, int: true, detect: true,
      hint: '0 = svíčka se M2 dotkne. 1 = stačí přijít tick nad M2 (KULDA: limit tick před M2).' },
    { key: 'minDelta', group: 'setup', label: 'C: nejmenší |delta|', type: 'num', def: 0, min: 0, max: 1000000 },

    { key: 'limitOffset', group: 'exec', label: 'Limit nad VPOC (ticků)', type: 'num', def: 3, min: 0, max: 40, int: true },
    { key: 'limitFill', group: 'exec', label: 'Limit se naplní', type: 'choice', def: 'through', options: [['through', 'průchodem o 1 tick'], ['touch', 'dotykem']] },
    { key: 'edgeOff', group: 'exec', label: 'Limit na hranu M2 + (ticků)', type: 'num', def: 0, min: 0, max: 8, int: true, hint: 'Jen pro vstup limitem na hranu M2: o kolik ticků před M2 limit leží (KULDA 1).' },
    { key: 'slipTicks', group: 'exec', label: 'Skluz marketu (ticků)', type: 'num', def: 1, min: 0, max: 20, int: true },
    { key: 'slSlipTicks', group: 'exec', label: 'Skluz na SL (ticků)', type: 'num', def: 0, min: 0, max: 20, int: true, hint: 'Výchozí 0 = SL přesně na ceně. Zkus 1, ať vidíš, kolik ze zisku skluz sebere.' },
    { key: 'feeUsd', group: 'exec', label: 'Poplatek RT ($ / kontrakt)', type: 'num', def: 1.86, min: 0, max: 100 },
    { key: 'pointValue', group: 'exec', label: 'Hodnota bodu ($)', type: 'num', def: 5, min: 0.01, max: 10000, hint: 'Jen pro poplatek v R. MES = 5 $ (ceny se berou z ES, obchoduje se MES).' },
    { key: 's2MaxPoints', group: 'exec', label: 'S2: nejvýš bodů', type: 'num', def: 4, min: 0.25, max: 200 },
    { key: 's1MaxPoints', group: 'exec', label: 'S1 „velký“ nad (bodů)', type: 'num', def: 4, min: 0.25, max: 200, hint: 'Setup se nevyřadí, jen označí.' },
    { key: 'minRiskTicks', group: 'exec', label: 'Nejmenší SL (ticků)', type: 'num', def: 4, min: 1, max: 100, int: true, hint: 'Menší riziko by dalo nesmyslně velké R – takový vstup se nepočítá.' },

    { key: 'maxNullPct', group: 'eval', label: 'Vyřadit den nad (% svíček bez delty v okně)', type: 'num', def: 5, min: 0, max: 100 },
    { key: 'maxEstPct', group: 'eval', label: 'Vyřadit den nad (% odhadnutého profilu)', type: 'num', def: 25, min: 0, max: 100,
      hint: 'Půlhodina, ve které jediná minuta nemá ticky, nemá profil. Její objem se odhadne z minutových svíček. Nad tento podíl objemu před oknem se den vyřadí.' },
    { key: 'splitPct', group: 'eval', label: 'Starší dny = prvních (% dnů)', type: 'num', def: 60, min: 20, max: 90 },
    { key: 'minN', group: 'eval', label: 'Nejmíň obchodů ve starších dnech', type: 'num', def: 30, min: 5, max: 1000, int: true },
    { key: 'perms', group: 'eval', label: 'Kontrola náhody (zamíchání)', type: 'num', def: 100, min: 20, max: 1000, int: true }
  ];
  const GROUPS = [['data', 'Data'], ['window', 'Okno dne'], ['setup', 'Setup'], ['exec', 'Vstup, SL, poplatky'], ['eval', 'Vyhodnocení']];
  const DEFAULTS = Object.fromEntries(FIELDS.map(f => [f.key, f.def]));

  function cleanValue(f, v) {
    if (f.type === 'num') {
      const n = typeof v === 'string' ? Number(v.trim() === '' ? NaN : v.replace(',', '.')) : Number(v == null ? NaN : v);
      if (!Number.isFinite(n) || n < f.min || n > f.max) return f.def;
      const k = f.int ? Math.round(n) : n;
      return f.odd && k % 2 === 0 ? k + 1 : k;
    }
    if (f.type === 'choice') return f.options.some(o => o[0] === v) ? v : f.def;
    const s = String(v == null ? '' : v).trim();
    const t = f.upper ? s.toUpperCase() : s;
    if (t === '' && f.empty) return '';
    return f.re.test(t) ? t : f.def;
  }

  function clean(input) {
    const src = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
    const out = {};
    for (const f of FIELDS) out[f.key] = f.key in src ? cleanValue(f, src[f.key]) : f.def;
    if (out.winTo <= out.winFrom) { out.winFrom = DEFAULTS.winFrom; out.winTo = DEFAULTS.winTo; }
    return out;
  }

  // Jen odchylky od výchozích – to se ukládá do views.json.
  function changed(params) {
    const p = clean(params), out = {};
    for (const f of FIELDS) if (p[f.key] !== f.def) out[f.key] = p[f.key];
    return out;
  }

  // Hodnota bodu micro kontraktu (ceny z ES / NQ, obchoduje se MES / MNQ).
  const MICRO_POINT = { ES: 5, MES: 5, NQ: 2, MNQ: 2 };

  const keyOf = (params, only = () => true) => { const p = clean(params); return FIELDS.filter(only).map(f => f.key + '=' + p[f.key]).join(';'); };
  // Podpis nastavení, které mění, co detektor najde.
  // Zdroj zón a šířka LTA čáry v režimu profil nic nemění → podpis (a ověření) jako dřív.
  const LTA_KEYS = ['zoneSource', 'ltaWidth'];
  const detectorKey = params => { const prof = clean(params).zoneSource === 'profile'; return keyOf(params, f => f.detect && !(prof && LTA_KEYS.includes(f.key))); };

  // views.json: { params: odchylky, verified: podpis detektoru, který uživatel potvrdil }
  function sanitizeView(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
    const out = {};
    const params = changed(input.params);
    if (Object.keys(params).length) out.params = params;
    if (typeof input.verified === 'string' && input.verified && input.verified.length <= 400) out.verified = input.verified;
    return Object.keys(out).length ? out : null;
  }

  return { MICRO_POINT, FIELDS, GROUPS, DEFAULTS, clean, changed, keyOf, detectorKey, sanitizeView };
}));
