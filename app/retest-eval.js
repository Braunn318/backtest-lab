'use strict';
// M2 retest – kontext, vyhodnocení a ochrana proti náhodě
// (docs/ZADANI_LAB_M2_RETEST.md §5–6). Čisté funkce; běží v lib/retest-worker.js.
//
// Výběr konstelací vidí JEN první část dnů (výběr). Zbytek (ověření) se k hotovým
// konstelacím jen dopočítá a do pořadí nevstupuje.

(function (root, factory) {
  const isNode = typeof module !== 'undefined' && module.exports;
  const api = isNode ? factory(require('./retest-params.js'), require('./retest-detect.js'), require('./retest-sim.js'))
    : factory(root.LabRetestParams, root.LabRetestDetect, root.LabRetestSim);
  if (isNode) module.exports = api;
  if (root) root.LabRetestEval = api;
}(typeof globalThis !== 'undefined' ? globalThis : this, function (PR, D, S) {

  const NT = S.TARGETS.length;
  const TOP = 20, BOOT = 1000, SHORTLIST = 80, Z = 1.645, MIN_DAYS = 10, SE_FLOOR = 0.05;
  const BASE = { e: 'AF', s: 'S1', t: 'r2' };   // „základ“ pro odpovědi: A, jinak B / C / D, SL pod M2, cíl 1:2

  // ------------------------------------------------------------- kontext

  const CS_DAYS = ['ne', 'po', 'út', 'st', 'čt', 'pá', 'so'];
  const band = (x, limits) => { if (x == null || Number.isNaN(x)) return null; let i = 0; while (i < limits.length && x > limits[i]) i++; return i; };
  // test: hodnota zná až zavření (nebo low) testovací svíčky → nesmí filtrovat vstup P.
  const DIMS = [
    { key: 'side', label: 'Směr', buckets: ['long', 'short'] },
    { key: 'zoneType', label: 'Typ zóny', buckets: ['VA 30M', 'VPOC 30M', 'HVN', 'VA dne (dřív)', 'VPOC dne (dřív)', 'HVN (dřív)', 'VPOC 30M (dřív)', 'LTA'] },
    { key: 'ltaGroup', label: 'LTA úroveň (skupina)', buckets: D.LTA_GROUPS },
    { key: 'zoneAge', label: 'Zóna z', buckets: ['dneška', 'včerejška', 'starší'] },
    { key: 'hvnNear', label: 'HVN u M2 (do 8 ticků)', buckets: ['ne', 'ano'] },
    { key: 'vpocNear', label: 'VPOC 30M u M2 (do 8 ticků)', buckets: ['ne', 'ano'] },
    { key: 'zoneStrength', label: 'Síla zóny (× medián)', buckets: ['do 2', '2–3', 'nad 3'] },
    { key: 'zoneTest', label: 'Zóna před M2', buckets: ['netest', 'test'] },
    { key: 'zoneDist', label: 'M2 ↔ zóna', buckets: ['překryv', '1–8 ticků', '9–20 ticků', '21–40 ticků', 'nad 40 ticků'] },
    { key: 'zonesMore', label: 'Dalších zón pod M2', buckets: ['0', '1–2', '3 a víc'] },
    { key: 'height', label: 'Výška M2', buckets: ['do 8 ticků', '9–16 ticků', 'nad 16 ticků'] },
    { key: 'pullback', label: 'Hloubka návratu (× výška M2)', test: true, buckets: ['do 1', '1–2', '2–4', 'nad 4'] },
    { key: 'testNo', label: 'Číslo testu', buckets: ['1.', '2.', '3. a další'] },
    { key: 'testDelta', label: 'Delta testu', test: true, buckets: ['proti směru', 've směru'] },
    { key: 'testVol', label: 'Objem testu (× medián 20)', test: true, buckets: ['do 0,8', '0,8–1,5', 'nad 1,5'] },
    { key: 'testVpoc', label: 'Zavření testu od VPOC', test: true, buckets: ['na VPOC nebo za ním', '1–3 ticky', 'nad 3 ticky'] },
    { key: 'time', label: 'Čas testu', buckets: null },
    { key: 'weekday', label: 'Den v týdnu', buckets: CS_DAYS },
    { key: 'openVa', label: 'Otevření × VA včera', buckets: ['uvnitř VA', 'mimo VA ve směru', 'mimo VA proti směru', 'gap mimo rozpětí'] },
    { key: 'rangeAtr', label: 'Rozpětí dne × ATR 20', buckets: ['do 0,5', '0,5–1', 'nad 1'] },
    { key: 'vwap', label: 'Cena × VWAP', buckets: ['ve směru', 'proti směru'] },
    { key: 'open', label: 'Cena × otevření RTH', buckets: ['ve směru', 'proti směru'] },
    // Market Profile (mp) = jen filtry Strategy testeru. Do hledání konstelací M2 retestu nevstupují (víc pokusů = vyšší hranice náhody).
    { key: 'dayVa', label: 'Cena × dnešní VA', mp: true, buckets: ['uvnitř VA', 'mimo VA ve směru', 'mimo VA proti směru'] },
    { key: 'ib', label: 'Cena × Initial Balance', mp: true, buckets: ['uvnitř IB', 'mimo IB ve směru', 'mimo IB proti směru', 'IB ještě není hotová'] },
    { key: 'vaMove', label: 'Dnešní VA × včerejší', mp: true, buckets: ['posunutá ve směru', 'posunutá proti směru', 'bez posunu (jedna uvnitř druhé)'] }
  ];
  const DIM = Object.fromEntries(DIMS.map(d => [d.key, d]));
  const ZONE_LABEL = { VA30: 'VA 30M', VPOC30: 'VPOC 30M', HVN: 'HVN', pVA: 'VA dne (dřív)', pVPOC: 'VPOC dne (dřív)', pHVN: 'HVN (dřív)', pVPOC30: 'VPOC 30M (dřív)', LTA: 'LTA' };
  const ZONE_TYPES = { VA30: 0, VPOC30: 1, HVN: 2, pVA: 3, pVPOC: 4, pHVN: 5, pVPOC30: 6, LTA: 7 };
  const zoneLabel = z => (z.type === 'LTA' ? 'LTA ' + z.name : ZONE_LABEL[z.type]);
  // Archiv LTA dne zúžený na jeden instrument (worker ho tak drží v paměti).
  const ltaOfRoot = (lta, root) => ({ versions: (lta && Array.isArray(lta.versions) ? lta.versions : []).map(v => ({ from: v.from, levels: (v.levels || []).filter(l => l.root === D.ltaRoot(root)) })) });

  // Souhrn celého dne pro DALŠÍ dny: VA, rozpětí (nikdy se nepoužije pro den sám).
  function daySummary(d, p) {
    let hi = -Infinity, lo = Infinity;
    for (let i = 0; i < d.n; i++) { if (d.h[i] > hi) hi = d.h[i]; if (d.l[i] < lo) lo = d.l[i]; }
    const rows = [];
    for (const h of d.halves) for (const r of h.rows) rows.push(r);
    return { day: d.day, contract: d.contract, hi, lo, range: hi - lo, va: D.valueArea(D.toProfile(rows), p.vaPct) };
  }

  const prevWeekday = day => { const t = new Date(day + 'T12:00:00Z'); do t.setUTCDate(t.getUTCDate() - 1); while (t.getUTCDay() % 6 === 0); return t.toISOString().slice(0, 10); };
  // Celodenní zavření CME (index futures): Nový rok, Velký pátek, Vánoce – chybějící soubor není díra v datech.
  function closedDay(day) {
    const y = Number(day.slice(0, 4)), md = day.slice(5);
    if (md === '01-01' || md === '12-25') return true;
    const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
    const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
    const easter = new Date(Date.UTC(y, Math.floor((h + l - 7 * m + 114) / 31) - 1, ((h + l - 7 * m + 114) % 31) + 1));
    easter.setUTCDate(easter.getUTCDate() - 2);
    return easter.toISOString().slice(0, 10) === day;
  }

  // Co je o dni známé předem: včerejšek jen když je to opravdu předchozí pracovní den
  // (chybějící nebo vyřazený den = neznámé) a stejný kontrakt.
  function dayBackground(d, history) {
    const prev = history.length ? history[history.length - 1] : null;
    const last = history.slice(-20);
    const openAt = d.end.findIndex(e => e - D.MIN >= d.open);
    return {
      prev: prev && prev.contract === d.contract && prev.day === prevWeekday(d.day) ? prev : null,
      atr: last.length >= 5 ? last.reduce((a, x) => a + x.range, 0) / last.length : null,
      openIdx: openAt, open: openAt >= 0 && d.end[openAt] - D.MIN === d.open ? d.o[openAt] : null   // ve skutečných cenách (long)
    };
  }

  // Initial Balance (15:30–16:30 Berlín, mimo změny času posun s NY). Před otevřením a během první hodiny „ještě není“;
  // chybí-li v první hodině minuta, je neznámá.
  function ibOf(d, b, bg, side) {
    const end = d.open + 60 * D.MIN;
    if (d.end[b + 1] - D.MIN < end) return 3;   // začátek testovací svíčky
    let n = 0, hi = -Infinity, lo = Infinity;
    for (let i = Math.max(0, bg.openIdx); bg.openIdx >= 0 && i <= b && d.end[i] <= end; i++) { n++; if (d.h[i] > hi) hi = d.h[i]; if (d.l[i] < lo) lo = d.l[i]; }
    return n === 60 ? side(lo, hi) : null;
  }

  const ZONE_DIMS = ['zoneType', 'ltaGroup', 'zoneAge', 'hvnNear', 'vpocNear', 'zoneStrength', 'zoneTest', 'zoneDist', 'zonesMore'];
  function zoneContext(o, out) {
    out.zoneType = ZONE_TYPES[o.zone.type];
    out.zoneAge = o.zone.type === 'LTA' ? null : Math.min(2, o.zone.age || 0);
    out.ltaGroup = o.zone.type === 'LTA' ? D.LTA_GROUPS.indexOf(o.zone.group) : null;
    // Hlavní zóna je skoro vždy VA (je široká) – proto zvlášť, jestli u M2 leží i HVN / VPOC.
    const near = type => (o.zones.some(z => z.type === type && z.gap <= 8) ? 1 : 0);
    out.hvnNear = near('HVN');
    out.vpocNear = near('VPOC30');
    out.zoneStrength = band(o.zone.strength, [2, 3]);
    out.zoneTest = o.zone.tested === null ? null : o.zone.tested ? 1 : 0;
    out.zoneDist = o.zone.overlap ? 0 : 1 + band(o.zone.gap, [8, 20, 40]);
    out.zonesMore = band(o.zonesMore, [0, 2]);
  }

  // Koše jednoho výskytu. Vše krom test:true se bere k poslední svíčce PŘED testem.
  function contextOf(d, o, p, bg) {
    const b = o.test - 1, T = o.test, s = D.stateAt(d, b, p), sign = d.sign, out = {};
    out.side = sign > 0 ? 0 : 1;
    // Strategy tester zónu u M2 nevyžaduje (p.needZone === false): hladiny filtruje z row.lv, koše zóny jsou neznámé.
    if (o.zone) zoneContext(o, out);
    else for (const k of ZONE_DIMS) out[k] = null;
    const height = o.hi - o.lo;
    out.height = band(height, [8, 16]);
    out.pullback = band(o.pullback / Math.max(1, height), [1, 2, 4]);
    out.testNo = Math.min(3, o.testNo) - 1;
    out.testDelta = Number.isNaN(d.delta[T]) ? null : d.delta[T] > 0 ? 1 : 0;
    const vols = [];
    for (let k = Math.max(0, T - 20); k < T; k++) vols.push(d.v[k]);
    const med = D.medianOf(vols);
    out.testVol = med > 0 ? band(d.v[T] / med, [0.8, 1.5]) : null;
    out.testVpoc = Number.isNaN(d.vpHi[T]) ? null : band(d.c[T] - d.vpHi[T], [0, 3]);
    out.time = D.berlin(d.end[T] - D.MIN).slice(11, 14) + (Number(D.berlin(d.end[T] - D.MIN).slice(14)) < 30 ? '00' : '30');
    out.weekday = new Date(d.day + 'T12:00:00Z').getUTCDay();
    const openKnown = bg.open !== null && bg.openIdx <= b, open = openKnown ? bg.open * sign : null;
    out.openVa = null;
    if (openKnown && bg.prev && bg.vaPrev) {
      const y = { hi: bg.prev.hi, lo: bg.prev.lo, va: bg.vaPrev };
      if (bg.open > y.hi || bg.open < y.lo) out.openVa = 3;
      else if (bg.open >= y.va.val && bg.open <= y.va.vah) out.openVa = 0;
      else out.openVa = (bg.open > y.va.vah) === (sign > 0) ? 1 : 2;
    }
    out.rangeAtr = bg.atr ? band((s.high - s.low) / bg.atr, [0.5, 1]) : null;
    out.vwap = s.vwap === null ? null : d.c[b] >= s.vwap ? 0 : 1;
    out.open = open === null ? null : d.c[b] >= open ? 0 : 1;
    // Market Profile: dnešní VA = celý obchodní den (i noc) do svíčky b; IB = prvních 60 minut RTH.
    const c = d.c[b], va = s.day, y = bg.vaPrev;
    const side = (lo, hi) => (c > hi ? 1 : c < lo ? 2 : 0);
    out.dayVa = va ? side(va.val, va.vah) : null;
    out.ib = ibOf(d, b, bg, side);
    out.vaMove = null;
    if (va && y) {
      const up = Math.sign(va.vah - (sign > 0 ? y.vah : -y.val)), down = Math.sign(va.val - (sign > 0 ? y.val : -y.vah));
      out.vaMove = up > 0 && down > 0 ? 0 : up < 0 && down < 0 ? 1 : 2;
    }
    return out;
  }

  // ------------------------------------------------------------- průchod dny

  const hhmm = ms => D.berlin(ms).slice(11);

  // VA předchozího obchodního dne pro posun VA: stejný výpočet jako dnešní (chybějící půlhodiny z minut), jen celý den,
  // stejný kontrakt, svátek CME se přeskočí. Bere ji i openVa (od 0.5.212).
  function prevVaOf(levels, d) {
    let want = prevWeekday(d.day);
    while (closedDay(want)) want = prevWeekday(want);
    const L = levels.find(x => x.day === want);
    const z = L && L.ok && L.contract === d.contract ? L.zones.find(x => x.type === 'pVA') : null;
    return z ? { val: z.lo, vah: z.hi } : null;
  }

  // Dny (soubory) → připravené dny + pozadí; excluded = vyřazené s důvodem.
  function prepareDays(files, p) {
    const days = [], excluded = [], history = [], levels = [];
    let nullBars = 0, bars = 0;
    for (const file of files) {
      const d = D.prepareDay(file, p);
      // Zóny minulých dnů: předchozí pracovní dny bez díry v datech, stejný kontrakt (i dny vyřazené oknem).
      if (d.ok && p.prevDays > 0) {
        const chain = [];
        let want = prevWeekday(d.day);
        for (let k = levels.length - 1; k >= 0 && chain.length < p.prevDays; k--) {
          const L = levels[k];
          if (L.day > want) continue;
          while (L.day < want && closedDay(want)) want = prevWeekday(want);
          if (L.day !== want || !L.ok || L.contract !== d.contract) break;
          chain.push(L);
          want = prevWeekday(want);
        }
        d.prior = D.priorZones(chain);
      }
      if (file && file.day) levels.push(D.dayLevels(file, p) || { day: file.day, ok: false });
      if (file && Array.isArray(file.bars) && file.v >= 2) { bars += file.bars.length; nullBars += file.bars.filter(b => b.delta == null).length; }
      const inRange = (!p.from || (file && file.day >= p.from)) && (!p.to || (file && file.day <= p.to));
      if (!d.ok) { if (inRange) excluded.push({ day: d.day, reason: d.reason }); continue; }
      const bg = { ...dayBackground(d, history), vaPrev: prevVaOf(levels, d) };
      history.push(daySummary(d, p));
      if (d.noLta && p.needZone !== false) { if (inRange) excluded.push({ day: d.day, reason: d.noLta }); continue; }
      if (inRange) days.push({ d, bg });
    }
    return { days, excluded, bars, nullBars };
  }

  // Výskyty + výsledky všech variant.
  function scan(days, p, onDay) {
    const rows = [], stats = { m2: 0, withZone: 0, noTest: 0 };
    days.forEach(({ d, bg }, di) => {
      const sides = p.side === 'long' ? [d] : p.side === 'short' ? [D.mirror(d)] : [d, D.mirror(d)];
      const own = [];
      for (const x of sides) {
        x.memo.clear();
        x.lvTab = { bars: new Map(), keys: new Map(), list: [], uni: { arr: null }, med: new Map() };
        const { occurrences, stats: st } = D.detectSide(x, p);
        for (const k of Object.keys(stats)) stats[k] += st[k];
        for (const o of occurrences) own.push(rowOf(x, o, p, bg, di));
        x.memo.clear();
        x.lvTab.uni.arr = Int32Array.from(x.lvTab.list);
        x.lvTab = null;
      }
      own.sort((a, b) => a.testT - b.testT || (a.side < b.side ? -1 : 1));
      rows.push(...own);
      if (onDay) onDay(di + 1, days.length);
    });
    return { rows, stats };
  }

  function rowOf(d, o, p, bg, di) {
    const price = x => x * d.sign * d.tick;
    const { entries } = S.entriesOf(d, o, p);
    const sim = S.ENTRIES.map(e => (p.onlyEntry && e.key !== p.onlyEntry ? null : S.STOPS.map(s => S.simulate(d, o, p, entries[e.key], s.key))));
    const z = o.zone;
    const short = d.sign < 0;
    return {
      di, day: o.day, side: o.side, testNo: o.testNo, testT: d.end[o.test],
      // Konce svíček (ms UTC) pro graf výskytu.
      t: { m2: d.end[o.m2], confirm: d.end[o.confirm], test: d.end[o.test], end: d.end[o.validEnd] },
      ...(p.needZone === false ? { lv: o.zones.map(x => ({ type: x.type, group: x.group, name: x.name, age: x.age, gap: x.gap, tested: x.tested, lo: short ? price(x.hi) : price(x.lo), hi: short ? price(x.lo) : price(x.hi) })) } : null),
      zonesAll: o.zones.slice(0, 6).map(x => ({ type: x.type, name: x.name, age: x.age || 0, lo: short ? price(x.hi) : price(x.lo), hi: short ? price(x.lo) : price(x.hi) })),
      m2At: hhmm(d.end[o.m2]), confirmAt: hhmm(d.end[o.confirm]), testAt: hhmm(d.end[o.test]),
      m2Low: short ? price(o.hi) : price(o.lo), m2High: short ? price(o.lo) : price(o.hi),
      zone: z && { type: z.type, name: z.name, group: z.group, age: z.age || 0, from: z.from || null, lo: short ? price(z.hi) : price(z.lo), hi: short ? price(z.lo) : price(z.hi), strength: z.strength, tested: z.tested, overlap: z.overlap, gap: z.gap },
      testVpoc: Number.isNaN(d.vpHi[o.test]) ? null : d.c[o.test] - d.vpHi[o.test],
      pullback: o.pullback, height: o.hi - o.lo, bigS1: (o.hi - o.lo + 1) * d.tick > p.s1MaxPoints, zonesMore: o.zonesMore,
      ctx: contextOf(d, o, p, bg),
      // Signální svíčka vstupu A (Strategy tester): delta ve směru, zavření nad VPOC (ticky), objem × medián 20, čas a cena.
      sig: entries.A ? sigOf(d, entries.A.signal, price) : null,
      entries: Object.fromEntries(S.ENTRIES.map(e => {
        const en = entries[e.key];
        return [e.key, en ? { at: en.unfilled ? null : hhmm(d.end[en.fill]), t: en.unfilled ? null : d.end[en.fill], signalAt: e.key === 'P' ? null : hhmm(d.end[en.signal]), price: price(en.price), kind: en.kind, via: en.via || null, filled: !en.unfilled, bars: en.unfilled ? null : en.fill - o.test } : null];
      })),
      sim,
      // Strategy tester si SL a cíl počítá sám (LabStrategyTester.simulator): vstup A v ticích ve směru obchodu a hladiny pro cíl.
      ...(p.needZone === false && entries.A && !entries.A.unfilled ? { x: { kind: entries.A.kind, fill: entries.A.fill, price: entries.A.price, m2: o.lo, testLow: d.l[o.test], under: D.levelsUnder(d, entries.A.signal, p, entries.A.price), lv: S.levelsAbove(d, entries.A.signal, p, entries.A.price) } } : null),
      ...(p.needZone === false ? { c: candOf(d, o, p, price) } : null)
    };
  }

  // Kandidáti skládaného signálu (Strategy tester, LabRetestSim.candidatesOf) se vším, co tester k výběru a obchodu potřebuje:
  // statistiky signální svíčky, vstupy (ceny v ticích ve směru obchodu) a hladiny dne v tu chvíli. Hladiny jedné svíčky jsou
  // jeden sdílený objekt, cenu vstupu dosadí tester (LabStrategyTester.underOf).
  // Hladiny dne jsou jednou v d.lvTab.list ([druh, lo, hi] × n, po straně Int32Array v uni.arr), svíčka drží jen jejich pořadí (ix).
  function candOf(d, o, p, price) {
    const C = S.candidatesOf(d, o, p), L = d.lvTab;
    const tab = b => {
      let t = L.bars.get(b);
      if (!t) {
        const ix = [];
        for (const z of D.levelsAt(d, b, p)) {
          const kind = D.LEVEL_KINDS.indexOf(z.kind), k = (kind * 2097152 + z.lo + 1048576) * 2097152 + z.hi + 1048576;
          let j = L.keys.get(k);
          if (j === undefined) { j = L.list.length / 3; L.keys.set(k, j); L.list.push(kind, z.lo, z.hi); }
          ix.push(j);
        }
        const up = [];
        for (const a of S.aboveSources(d, b, p)) up.push(a.length, ...a);
        t = { u: L.uni, ix: L.list.length < 3 * 65536 ? Uint16Array.from(ix) : Uint32Array.from(ix), up: Int32Array.from(up) };
        L.bars.set(b, t);
      }
      return t;
    };
    // Časy jen v ms (konec svíčky); text „HH:MM“ si tester udělá až u obchodů, které ukazuje.
    const entry = en => (en ? { fill: en.fill, t: en.unfilled ? null : d.end[en.fill], p: en.price, price: price(en.price), kind: en.kind, filled: !en.unfilled, bars: en.unfilled ? null : en.fill - o.test, ...(en.beforeClose ? { beforeClose: true } : null) } : null);
    // Medián objemu a |delta| 20 svíček před b (jako sigOf).
    const med = b => {
      let m = L.med.get(b);
      if (!m) {
        const vols = [], dels = [];
        for (let k = Math.max(0, b - 20); k < b; k++) { vols.push(d.v[k]); if (!Number.isNaN(d.delta[k])) dels.push(Math.abs(d.delta[k])); }
        m = [D.medianOf(vols), dels.length ? D.medianOf(dels) : null];
        L.med.set(b, m);
      }
      return m;
    };
    const cand = x => {
      const b = x.b, nan = v => (Number.isNaN(v) ? null : v), [vm, dm] = med(b);
      const out = { b, t: d.end[b], close: price(d.c[b]), poc: Number.isNaN(d.vpHi[b]) ? null : d.c[b] - d.vpHi[b], delta: nan(d.delta[b]), prev: b > 0 ? nan(d.delta[b - 1]) : null,
        vol: d.v[b], vm, dm, tab: tab(b) };
      if (x.tOnly) out.tOnly = true;
      if (x.stop) out.stop = entry(x.stop);
      else { out.rule = entry(x.rule); out.market = x.rule && x.rule.kind === 'market' ? out.rule : entry(x.market); }
      return out;
    };
    // Limit na hranu M2: hladiny a „signál“ (EMA) ze svíčky před testem, stejně jako LabRetestSim.simulate.
    const edge = entry(C.edge);
    if (edge && o.test > 0) { edge.tab = tab(o.test - 1); edge.st = d.end[o.test - 1]; edge.cl = price(d.c[o.test - 1]); }
    return { T: o.test, lo: o.lo, hi: o.hi, tl: d.l[o.test], none: C.none.map(cand), ib: C.ib.map(cand), ibc: C.ibc.map(cand), edge };
  }

  function sigOf(d, b, price) {
    const vols = [];
    for (let k = Math.max(0, b - 20); k < b; k++) vols.push(d.v[k]);
    const med = D.medianOf(vols);
    return { t: d.end[b], close: price(d.c[b]), delta: Number.isNaN(d.delta[b]) ? null : d.delta[b], closePoc: Number.isNaN(d.vpHi[b]) ? null : d.c[b] - d.vpHi[b], volK: med > 0 ? d.v[b] / med : null };
  }

  const weekOf = day => { const t = new Date(day + 'T12:00:00Z'); if (Number.isNaN(t.getTime())) return day; t.setUTCDate(t.getUTCDate() - (t.getUTCDay() + 6) % 7); return t.toISOString().slice(0, 10); };

  // ------------------------------------------------------------- statistika

  function seeded(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  const quantile = (list, q) => { if (!list.length) return null; const a = [...list].sort((x, y) => x - y), i = (a.length - 1) * q, f = Math.floor(i); return a[f] + (a[Math.min(a.length - 1, f + 1)] - a[f]) * (i - f); };

  // list = [{ r, di }] v čase. daysTotal = počet použitelných dnů části.
  function statsOf(list, daysTotal) {
    const n = list.length;
    if (!n) return { n: 0, days: 0, mean: null, win: null, pf: null, maxDD: null, perDay: daysTotal ? 0 : null, sum: 0 };
    let sum = 0, win = 0, gain = 0, loss = 0, peak = 0, eq = 0, dd = 0;
    const ds = new Set();
    for (const x of list) { sum += x.r; ds.add(x.di); if (x.r > 0) { win++; gain += x.r; } else loss -= x.r; eq += x.r; if (eq > peak) peak = eq; if (peak - eq > dd) dd = peak - eq; }
    return { n, days: ds.size, mean: sum / n, win: win / n, pf: loss > 0 ? gain / loss : null, maxDD: dd, perDay: daysTotal ? n / daysTotal : null, sum };
  }

  // 5. percentil průměru při náhodném výběru celých dnů.
  function bootstrapLow(list, rnd, rounds = BOOT) {
    const by = new Map();
    for (const x of list) { const g = by.get(x.di) || [0, 0]; g[0] += x.r; g[1]++; by.set(x.di, g); }
    const g = [...by.values()], means = [];
    for (let b = 0; b < rounds; b++) { let s = 0, n = 0; for (let i = 0; i < g.length; i++) { const x = g[Math.floor(rnd() * g.length)]; s += x[0]; n += x[1]; } means.push(s / n); }
    return quantile(means, 0.05);
  }

  // Dělení dnů: prvních splitPct % = výběr. Vrací první index dne ověření.
  const splitAt = (count, pct) => (count < 2 ? count : Math.min(count - 1, Math.max(1, Math.round(count * pct / 100))));

  // Podmínky: žádná, jedna, dvojice z různých dimenzí. rows = indexy řádků výběru.
  function subsetsOf(rows, minN) {
    const conds = [];
    for (const dim of DIMS) {
      if (dim.mp) continue;
      const vals = [...new Set(rows.map(r => r.ctx[dim.key]).filter(v => v !== null && v !== undefined))].sort();
      for (const v of vals) {
        const idx = [];
        rows.forEach((r, i) => { if (r.ctx[dim.key] === v) idx.push(i); });
        if (idx.length >= minN && idx.length < rows.length) conds.push({ dim: dim.key, v, idx, test: !!dim.test });
      }
    }
    const out = [{ conds: [], idx: Int32Array.from(rows.keys()), test: false }];
    conds.forEach((a, i) => {
      out.push({ conds: [[a.dim, a.v]], idx: Int32Array.from(a.idx), test: a.test });
      for (let j = i + 1; j < conds.length; j++) {
        const b = conds[j];
        if (b.dim === a.dim) continue;
        const inB = new Set(b.idx), both = a.idx.filter(x => inB.has(x));
        if (both.length >= minN && both.length < a.idx.length && both.length < b.idx.length) out.push({ conds: [[a.dim, a.v], [b.dim, b.v]], idx: Int32Array.from(both), test: a.test || b.test });
      }
    });
    return out;
  }

  // Matice výsledků pro vstup × SL: R[řádek * NT + cíl], NaN = bez obchodu.
  function matrixOf(rows, ei, si) {
    const m = new Float64Array(rows.length * NT).fill(NaN), has = new Uint8Array(rows.length);
    rows.forEach((r, i) => { const x = r.sim[ei][si]; if (x) { has[i] = 1; m.set(x.R, i * NT); } });
    return { m, has };
  }

  // Projde všechny konstelace; visit(subset, ti, n, mean, low) jen pro N ≥ minN a ≥ 10 dnů.
  // map: který řádek výsledků patří ke kterému řádku kontextu (null = skutečnost), shift: odečtený průměr cíle.
  function sweep(mat, rowDay, subsets, minN, skipTest, map, shift, visit) {
    const { m, has } = mat;
    const n = new Int32Array(NT), sum = new Float64Array(NT), g = new Int32Array(NT), ss = new Float64Array(NT), sn = new Float64Array(NT), nn = new Float64Array(NT);
    const dS = new Float64Array(NT), dN = new Int32Array(NT);
    const flush = () => { for (let t = 0; t < NT; t++) if (dN[t]) { g[t]++; sum[t] += dS[t]; n[t] += dN[t]; ss[t] += dS[t] * dS[t]; sn[t] += dS[t] * dN[t]; nn[t] += dN[t] * dN[t]; dS[t] = 0; dN[t] = 0; } };
    for (const sub of subsets) {
      if (skipTest && sub.test) continue;
      n.fill(0); sum.fill(0); g.fill(0); ss.fill(0); sn.fill(0); nn.fill(0);
      let day = -1, left = sub.idx.length, seen = 0;
      for (const i of sub.idx) {
        const row = map ? map[i] : i;
        left--;
        if (!has[row]) { if (seen + left < minN) break; continue; }
        seen++;
        const rd = map ? rowDay[row] : rowDay[i];
        if (rd !== day) { flush(); day = rd; }
        for (let t = 0, k = row * NT; t < NT; t++, k++) { const r = m[k]; if (r === r) { dS[t] += r - shift[t]; dN[t]++; } }
      }
      flush();
      if (seen < minN) continue;
      for (let t = 0; t < NT; t++) {
        if (n[t] < minN || g[t] < MIN_DAYS) continue;
        const mean = sum[t] / n[t];
        // Rozptyl průměru po dnech (obchody jednoho dne nejsou nezávislé).
        const v = (ss[t] - 2 * mean * sn[t] + mean * mean * nn[t]) / (n[t] * n[t]) * g[t] / (g[t] - 1);
        const se = Math.sqrt(Math.max(0, v));
        // Síla = průměr ÷ nejistota (+ 0,05 R, ať série stejných výsledků nevypadá jako jistota).
        visit(sub, t, n[t], mean, mean - Z * se, mean / (se + SE_FLOOR));
      }
    }
  }

  // Hranice náhody je v síle, ne v R: vzdálený cíl s pár velkými zásahy by jinak
  // zvedl laťku i obyčejnému 1:2.
  // Náhoda: výsledky srovnané na průměr 0 se po celých dnech náhodně přiřadí ke
  // kontextu. Nejlepší konstelace z každého kola = co umí čistá náhoda.
  function chanceMap(rowDay, rnd) {
    const blocks = dayBlocks(rowDay);
    for (let i = blocks.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [blocks[i], blocks[j]] = [blocks[j], blocks[i]]; }
    return Int32Array.from(blocks.flat());
  }

  // Zamíchání samo drží celkový průměr přesně na nule, skutečný má ale nejistotu. Proto se
  // v každém kole posune o chybu, jakou má průměr z náhodně vybraných dnů (stejných pro vše).
  function noisyShift(x, blocksOf, rnd, picks) {
    const out = new Float64Array(NT), n = new Int32Array(NT);
    for (const b of picks) for (const i of blocksOf[b]) if (x.mat.has[i]) for (let t = 0, k = i * NT; t < NT; t++, k++) { const r = x.mat.m[k]; if (r === r) { out[t] += r; n[t]++; } }
    for (let t = 0; t < NT; t++) out[t] = n[t] ? 2 * x.mean[t] - out[t] / n[t] : x.mean[t];
    return out;
  }
  function dayBlocks(rowDay) {
    const blocks = [];
    for (let i = 0; i < rowDay.length; i++) { if (!i || rowDay[i] !== rowDay[i - 1]) blocks.push([]); blocks[blocks.length - 1].push(i); }
    return blocks;
  }

  const matches = (row, conds) => conds.every(([dim, v]) => row.ctx[dim] === v);
  const listFor = (rows, c) => { const out = []; for (const r of rows) { if (!matches(r, c.conds)) continue; const x = r.sim[c.ei][c.si]; if (x && x.R[c.ti] === x.R[c.ti]) out.push({ r: x.R[c.ti], di: r.di, row: r, sim: x }); } return out; };

  function labelOf(c, threshold) {
    if (c.oos.n && c.oos.mean <= 0) return { label: 'chance', why: 'v novějších dnech nevydělala' };
    if (threshold === null || c.power <= threshold) return { label: 'chance', why: 'tak dobrou najde i náhoda' };
    if (c.oos.n < 30) return { label: 'early', why: `v novějších dnech jen ${c.oos.n} obchodů` };
    return { label: 'holds', why: 'nad hranicí náhody a kladná i v novějších dnech' };
  }

  // Výběr + kontrola náhody + ověření. rows v čase, split = první den ověření.
  function search(rows, split, dayCount, p, onProgress) {
    const tick = onProgress || (() => {});
    const inS = rows.filter(r => r.di < split), outS = rows.filter(r => r.di >= split);
    const rowDay = Int32Array.from(inS, r => r.di);
    const subsets = inS.length >= p.minN ? subsetsOf(inS, p.minN) : [];
    const zero = new Float64Array(NT);
    const pool = [], strong = [], mats = [];
    let tested = 0;
    S.ENTRIES.forEach((e, ei) => S.STOPS.forEach((s, si) => {
      const mat = matrixOf(inS, ei, si), mean = new Float64Array(NT);
      for (let t = 0; t < NT; t++) { let a = 0, n = 0; for (let i = 0; i < inS.length; i++) { const r = mat.m[i * NT + t]; if (r === r) { a += r; n++; } } mean[t] = n ? a / n : 0; }
      mats.push({ mat, mean, skip: e.key === 'P' });
      const best = new Map();   // podmínky → nejlepší cíl (sousední cíle jsou tentýž nápad)
      sweep(mat, rowDay, subsets, p.minN, e.key === 'P', null, zero, (sub, ti, n, m, low, power) => {
        tested++;
        const c = { e: e.key, s: s.key, t: S.TARGETS[ti].key, ei, si, ti, conds: sub.conds, low, power };
        const b = best.get(sub);
        if (!b) best.set(sub, { low: c, power: c });
        else { if (low > b.low.low) b.low = c; if (power > b.power.power) b.power = c; }
      });
      const all = [...best.values()];
      pool.push(...all.map(x => x.low).sort((a, b) => b.low - a.low).slice(0, SHORTLIST));
      strong.push(...all.map(x => x.power).sort((a, b) => b.power - a.power).slice(0, SHORTLIST));
    }));
    // Hranice náhody = 95. percentil nejlepšího výsledku z náhodných kol.
    const maxima = [], rnd = seeded(20261218), blocksOf = dayBlocks(rowDay);
    if (tested) for (let k = 0; k < p.perms; k++) {
      const map = chanceMap(rowDay, rnd), picks = blocksOf.map(() => Math.floor(rnd() * blocksOf.length));
      let best = -Infinity;
      for (const x of mats) sweep(x.mat, rowDay, subsets, p.minN, x.skip, map, noisyShift(x, blocksOf, rnd, picks), (_s, _t, _n, _m, _low, power) => { if (power > best) best = power; });
      if (best > -Infinity) maxima.push(best);
      tick(k + 1, p.perms);
    }
    const threshold = maxima.length ? quantile(maxima, 0.95) : null;

    // Napřed konstelace nad hranicí náhody, pak ostatní; uvnitř podle spodní hranice.
    // Stejné obchody pod jiným názvem podmínky se ukážou jednou.
    const passes = c => threshold !== null && c.power > threshold;
    const order = [...strong.filter(passes).sort((a, b) => b.power - a.power).slice(0, SHORTLIST), ...pool.sort((a, b) => b.low - a.low)];
    const seen = new Set(), short = [];
    for (const c of order) {
      const list = listFor(inS, c);
      const idea = c.e + JSON.stringify(c.conds);   // jiný SL nebo cíl téhož nápadu ukáže detail
      if (seen.has(idea)) continue;
      const sig = list.map(x => `${x.row.day}${x.row.side}${x.row.m2At}${x.row.testAt}${x.r.toFixed(3)}`).join();
      if (seen.has(sig)) continue;
      seen.add(sig);
      seen.add(idea);
      short.push({ c, list });
      if (short.length >= 2 * SHORTLIST) break;
    }
    const top = short.map(({ c, list }) => ({ ...c, boot: bootstrapLow(list, seeded(7)), is: statsOf(list, split) }))
      .sort((a, b) => passes(b) - passes(a) || b.boot - a.boot).slice(0, TOP)
      .map(c => { const r = { e: c.e, s: c.s, t: c.t, ei: c.ei, si: c.si, ti: c.ti, conds: c.conds, low: c.low, power: c.power, boot: c.boot, is: c.is, oos: statsOf(listFor(outS, c), dayCount - split) }; return { ...r, ...labelOf(r, threshold) }; });
    return { top, tested, threshold, perms: maxima.length, inRows: inS.length, outRows: outS.length };
  }

  // ------------------------------------------------------------- detail

  const bucketLabel = (key, v) => (v === null || v === undefined ? 'neznámé' : DIM[key].buckets ? DIM[key].buckets[v] : v);
  const describe = c => c.conds.map(([k, v]) => `${DIM[k].label}: ${bucketLabel(k, v)}`);

  function groupBy(list, keyOf) {
    const by = new Map();
    for (const x of list) { const k = keyOf(x); if (!by.has(k)) by.set(k, []); by.get(k).push(x); }
    return [...by].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([key, l]) => ({ key, n: l.length, mean: l.reduce((a, x) => a + x.r, 0) / l.length, sum: l.reduce((a, x) => a + x.r, 0) }));
  }

  // Čím se liší kontext obchodů v ziskových a ztrátových týdnech (rozdíl podílů).
  function weekContrast(list, weeks) {
    const good = new Set(weeks.filter(w => w.sum > 0).map(w => w.key)), bad = new Set(weeks.filter(w => w.sum < 0).map(w => w.key));
    const a = list.filter(x => good.has(weekOf(x.row.day))), b = list.filter(x => bad.has(weekOf(x.row.day)));
    const out = [];
    if (a.length >= 10 && b.length >= 10) for (const dim of DIMS.filter(x => !x.mp)) {
      for (const v of new Set([...a, ...b].map(x => x.row.ctx[dim.key]).filter(v => v !== null))) {
        const pa = a.filter(x => x.row.ctx[dim.key] === v).length / a.length, pb = b.filter(x => x.row.ctx[dim.key] === v).length / b.length;
        out.push({ dim: dim.label, bucket: bucketLabel(dim.key, v), good: pa, bad: pb });
      }
    }
    return { good: good.size, bad: bad.size, goodN: a.length, badN: b.length, rows: out.sort((x, y) => Math.abs(y.good - y.bad) - Math.abs(x.good - x.bad)).slice(0, 6) };
  }

  function histogram(values, step, max) {
    const bins = Array.from({ length: Math.round(max / step) + 1 }, (_, i) => ({ from: i * step, n: 0 }));
    for (const v of values) bins[Math.min(bins.length - 1, Math.floor(v / step + 1e-9))].n++;
    return bins;
  }

  function detailOf(rows, c, split, dayCount) {
    const list = listFor(rows, c), weeks = groupBy(list, x => weekOf(x.row.day));
    let eq = 0;
    return {
      is: statsOf(list.filter(x => x.di < split), split), oos: statsOf(list.filter(x => x.di >= split), dayCount - split), all: statsOf(list, dayCount),
      equity: list.map(x => ({ y: +(eq += x.r).toFixed(3), oos: x.di >= split })),
      mfe: histogram(list.map(x => x.sim.mfeR), 0.5, 4), mae: histogram(list.map(x => x.sim.maeR), 0.1, 1),
      curve: S.TARGETS.map((t, ti) => {
        const l = listFor(rows, { ...c, ti }), a = l.filter(x => x.di < split), b = l.filter(x => x.di >= split);
        const mean = z => (z.length ? z.reduce((s, x) => s + x.r, 0) / z.length : null);
        return { key: t.key, label: t.label, r: t.kind === 'r' ? t.r : null, n: l.length, is: mean(a), oos: mean(b), win: l.length ? l.filter(x => x.r > 0).length / l.length : null };
      }),
      weeks, months: groupBy(list, x => x.row.day.slice(0, 7)), contrast: weekContrast(list, weeks),
      both: list.filter(x => x.sim.both).length,
      trades: list.map(x => { const en = x.row.entries[c.e]; return { occ: x.row.idx, day: x.row.day, side: x.row.side, m2At: x.row.m2At, testAt: x.row.testAt, testNo: x.row.testNo, bars: en.bars, at: en.at, price: en.price, kind: en.kind, via: en.via, r: x.r, how: x.sim.how[c.ti], mfe: x.sim.mfeR, mae: x.sim.maeR, oos: x.di >= split }; })
    };
  }

  // ------------------------------------------------------------- odpovědi na 4 otázky

  const strat = (e, s, t) => ({ e, s, t, ei: S.ENTRIES.findIndex(x => x.key === e), si: S.STOPS.findIndex(x => x.key === s), ti: S.TARGETS.findIndex(x => x.key === t), conds: [] });

  function answers(rows, split, dayCount) {
    const part = (c, f = () => true) => {
      const l = listFor(rows, c).filter(x => f(x.row));
      return { all: statsOf(l, dayCount), is: statsOf(l.filter(x => x.di < split), split), oos: statsOf(l.filter(x => x.di >= split), dayCount - split) };
    };
    const base = strat(BASE.e, BASE.s, BASE.t);
    const groups = key => {
      const vals = [...new Set(rows.map(r => r.ctx[key]).filter(v => v !== null))].sort();
      return vals.map(v => ({ dim: key, label: DIM[key].label, bucket: bucketLabel(key, v), ...part(base, r => r.ctx[key] === v) }));
    };
    return {
      entries: S.ENTRIES.map(e => ({ key: e.key, label: e.label, signals: rows.filter(r => r.entries[e.key]).length, filled: rows.filter(r => r.entries[e.key] && r.entries[e.key].filled).length, ...part(strat(e.key, BASE.s, BASE.t)) })),
      stops: S.STOPS.map(s => ({ key: s.key, label: s.label, ...part(strat(BASE.e, s.key, BASE.t)) })),
      zones: ['zoneType', 'ltaGroup', 'zoneAge', 'hvnNear', 'vpocNear', 'zoneStrength', 'zoneDist', 'zoneTest'].flatMap(groups),
      // Jednotlivé LTA úrovně jako hlavní zóna (jen přehled, do hledání konstelací nevstupují – bylo by to přes 40 košů).
      lta: [...new Set(rows.filter(r => r.zone.type === 'LTA').map(r => r.zone.name))].sort()
        .map(name => ({ name, ...part(base, r => r.zone.type === 'LTA' && r.zone.name === name) })).sort((a, b) => b.all.n - a.all.n)
    };
  }

  // ------------------------------------------------------------- citlivost

  const SENSITIVITY = [
    ['m2Mode', 'best'], ['m2Mode', 'all'], ['m2Mode', 'last'], ['maxZoneGap', 4], ['maxZoneGap', 8], ['maxZoneGap', 16], ['hvnK', 1.5], ['hvnK', 2], ['hvnK', 3], ['signalRule', 'touch'], ['signalRule', 'inside'],
    ['limitFill', 'through'], ['limitFill', 'touch'], ['slipTicks', 0], ['slipTicks', 1], ['slipTicks', 2]
  ];

  // Drží výsledek, když se parametr trochu změní? (Jen základ a první konstelace.)
  function sensitivity(days, p, files, split, best, baseRows, onProgress) {
    const list = p.zoneSource === 'profile' ? SENSITIVITY : SENSITIVITY.concat([['ltaWidth', 2], ['ltaWidth', 4], ['ltaWidth', 8]]);
    return list.map(([key, value], i) => {
      // Detekční parametr mění i přípravu dnů (zóny minulých dnů) → znovu od souborů.
      const q = { ...p, [key]: value }, field0 = PR.FIELDS.find(f => f.key === key);
      const rows = p[key] === value ? baseRows : scan(field0.detect ? prepareDays(files, q).days : days, q).rows;
      const base = listFor(rows, strat(BASE.e, BASE.s, BASE.t));
      const top = best ? listFor(rows, best) : [];
      if (onProgress) onProgress(i + 1, list.length);
      const field = PR.FIELDS.find(f => f.key === key);
      const label = field.type === 'choice' ? field.options.find(o => o[0] === value)[1] : String(value).replace('.', ',');
      return { label: field.label, value: label, current: p[key] === value, found: rows.length, base: statsOf(base, days.length), top: best ? statsOf(top, days.length) : null };
    });
  }

  // ------------------------------------------------------------- celý běh

  // files = soubory dnů seřazené podle data. onProgress({ phase, done, total }).
  function run(files, params, onProgress) {
    const p = PR.clean(params), say = (phase, done, total) => onProgress && onProgress({ phase, done, total });
    const prep = prepareDays(files, p), dayCount = prep.days.length;
    const { rows, stats } = scan(prep.days, p, (a, b) => say('scan', a, b));
    rows.forEach((x, i) => { x.idx = i; });
    const split = splitAt(dayCount, p.splitPct);
    const found = search(rows, split, dayCount, p, (a, b) => say('chance', a, b));
    const base = strat(BASE.e, BASE.s, BASE.t);
    const best = found.top[0] || null;
    const sens = sensitivity(prep.days, p, files, split, best, rows, (a, b) => say('sensitivity', a, b));
    const dayList = prep.days.map(x => x.d.day);
    return {
      params: p, detectorKey: PR.detectorKey(p),
      coverage: {
        root: p.root, files: files.length, days: dayCount, from: dayList[0] || null, to: dayList[dayCount - 1] || null, excluded: prep.excluded, bars: prep.bars, nullBars: prep.nullBars,
        contracts: [...new Set(prep.days.map(x => x.d.contract).filter(Boolean))], tick: prep.days.length ? prep.days[0].d.tick : null
      },
      split: { isDays: split, oosDays: dayCount - split, isTo: dayList[split - 1] || null, oosFrom: dayList[split] || null },
      stats: { ...stats, occurrences: rows.length, bigS1: rows.filter(r => r.bigS1).length },
      occurrences: rows.map(({ sim, ctx, di, testT, ...r }) => ({ ...r, oos: di >= split, ctx: Object.fromEntries(DIMS.map(x => [x.key, bucketLabel(x.key, ctx[x.key])])), r: Object.fromEntries(S.ENTRIES.map((e, ei) => { const x = sim[ei][0]; return [e.key, x ? x.R[base.ti] : null]; })) })),
      answers: answers(rows, split, dayCount),
      base: { ...base, detail: detailOf(rows, base, split, dayCount) },
      search: { tested: found.tested, threshold: found.threshold, perms: found.perms, inRows: found.inRows, outRows: found.outRows },
      top: found.top.map(c => ({ ...c, text: describe(c), detail: detailOf(rows, c, split, dayCount) })),
      sensitivity: sens
    };
  }

  // ------------------------------------------------------------- CSV (středník, desetinná čárka – Excel CZ)

  const cell = v => { const s = v === null || v === undefined || Number.isNaN(v) ? '' : typeof v === 'number' ? String(+v.toFixed(4)).replace('.', ',') : typeof v === 'boolean' ? (v ? 'ano' : 'ne') : String(v); return /[;"\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const csv = rows => '\uFEFF' + rows.map(r => r.map(cell).join(';')).join('\r\n') + '\r\n';
  const LABELS = { chance: 'náhoda', early: 'předběžně', holds: 'drží' };
  const labelText = key => LABELS[key] || '';
  const entryLabel = k => S.ENTRIES.find(x => x.key === k).label, stopLabel = k => S.STOPS.find(x => x.key === k).label, targetLabel = k => S.TARGETS.find(x => x.key === k).label;

  // „1:2“ by Excel přečetl jako čas.
  const csvTarget = k => { const t = S.TARGETS.find(x => x.key === k); return t.kind === 'r' ? String(t.r).replace('.', ',') + 'R' : t.label; };

  function occurrencesCsv(res) {
    const head = ['Den', 'Část', 'Směr', 'M2 (konec svíčky)', 'Potvrzení', 'Test', 'Číslo testu', 'M2 low', 'M2 high', 'Zóna', 'Zóna z (dnů zpět)', 'Zóna od', 'Zóna do', 'SL velký', 'Návrat (ticků)', 'Zavření testu − VPOC (ticků)', ...DIMS.filter(d => !d.mp).map(d => d.label),
      ...S.ENTRIES.flatMap(e => [`${e.key} vstup`, `${e.key} cena`, `${e.key} svíček od testu`, `${e.key} R (S1, 1:2)`]), ...DIMS.filter(d => d.mp).map(d => d.label)];
    return csv([head, ...res.occurrences.map(o => [o.day, o.oos ? 'novější dny' : 'starší dny', o.side, o.m2At, o.confirmAt, o.testAt, o.testNo, o.m2Low, o.m2High, zoneLabel(o.zone), o.zone.age || 0, o.zone.lo, o.zone.hi, o.bigS1, o.pullback, o.testVpoc, ...DIMS.filter(d => !d.mp).map(d => o.ctx[d.key]),
      ...S.ENTRIES.flatMap(e => { const x = o.entries[e.key]; return [x ? x.at || 'nenaplněno' : null, x && x.filled ? x.price : null, x ? x.bars : null, o.r[e.key]]; }), ...DIMS.filter(d => d.mp).map(d => o.ctx[d.key])])]);
  }
  function constellationsCsv(res) {
    const part = x => [x.n, x.mean, x.win === null ? null : x.win * 100, x.pf, x.maxDD, x.perDay];
    const names = t => ['N', 'průměr R na obchod', 'win %', 'PF', 'max. propad R', 'obchodů za den'].map(x => `${t}: ${x}`);
    return csv([['Pořadí', 'Štítek', 'Proč', 'Vstup', 'SL', 'Cíl', 'Podmínky', 'Spodní hranice R', 'Síla', ...names('starší dny'), ...names('novější dny')],
      ...res.top.map((c, i) => [i + 1, LABELS[c.label], c.why, entryLabel(c.e), stopLabel(c.s), csvTarget(c.t), c.text.join(' + ') || 'bez podmínky', c.boot, c.power, ...part(c.is), ...part(c.oos)])]);
  }

  return { groupBy, weekContrast, histogram, DIMS, ZONE_DIMS, BASE, ltaOfRoot, zoneLabel, contextOf, dayBackground, daySummary, prepareDays, scan, statsOf, bootstrapLow, splitAt, subsetsOf, search, labelOf, labelText, detailOf, run, weekOf, occurrencesCsv, constellationsCsv, entryLabel, stopLabel, targetLabel, strat, listFor, seeded };
}));
