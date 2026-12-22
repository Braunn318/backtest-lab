'use strict';
// M2 retest – varianty vstupu, SL, cíle a výsledek (docs/ZADANI_LAB_M2_RETEST.md
// §3–4). Vše v ticích ve směru obchodu (short je zrcadlo z LabRetestDetect).
// Sporné pořadí uvnitř svíčky se vždy bere proti obchodu.

(function (root, factory) {
  const isNode = typeof module !== 'undefined' && module.exports;
  const api = factory(isNode ? require('./retest-detect.js') : root.LabRetestDetect);
  if (isNode) module.exports = api;
  if (root) root.LabRetestSim = api;
}(typeof globalThis !== 'undefined' ? globalThis : this, function (D) {

  const ENTRIES = [
    { key: 'A', label: 'A – test zavře nad svým VPOC' },
    { key: 'B', label: 'B – pozdější svíčka v M2 zavře nad svým VPOC' },
    { key: 'C', label: 'C – delta se v M2 otočí' },
    { key: 'D', label: 'D – inside bar, průraz a zavření nad VPOC' },
    { key: 'DS', label: 'D stop – stop 1 tick nad inside bar' },
    { key: 'BC', label: 'E – B a C na stejné svíčce' },
    { key: 'F', label: 'E – první z B / C / D' },
    { key: 'AF', label: 'A, jinak první z B / C / D' },
    { key: 'P', label: 'P – limit na hranu M2 bez order flow' }
  ];
  const STOPS = [{ key: 'S1', label: 'S1 pod M2' }, { key: 'S2', label: 'S2 pod M2, max. body' }, { key: 'S3', label: 'S3 pod testovací svíčkou' }];
  const R_LEVELS = [0.5, 1, 1.25, 1.5, 1.75, 2, 2.25, 2.5, 2.75, 3, 4];
  const LEVELS = [['vpoc30', 'netest VPOC 30M'], ['hvn', 'nejbližší HVN'], ['vah30', 'nejbližší VAH 30M'], ['dvpoc', 'VPOC dne'], ['dvah', 'VAH dne'], ['vwap', 'VWAP dne'], ['dhigh', 'high dne']];
  const TARGETS = [
    ...R_LEVELS.map(r => ({ key: 'r' + r, kind: 'r', r, label: `1:${String(r).replace('.', ',')}` })),
    ...LEVELS.map(([k, l]) => ({ key: 'l:' + k, kind: 'level', level: k, label: l })),
    ...LEVELS.map(([k, l]) => ({ key: 'm:' + k, kind: 'level', level: k, min1R: true, label: l + ', aspoň 1R' })),
    { key: 'p:1-2', kind: 'split', label: '½ na 1R, zbytek 2R (SL na BE)' },
    { key: 'p:1-l', kind: 'split', label: '½ na 1R, zbytek další hladina (SL na BE)' },
    { key: 'p:l-l', kind: 'split', label: '½ na první hladině, zbytek další hladina (SL na BE)' }
  ];
  const STRATEGIES = [];
  ENTRIES.forEach((e, ei) => STOPS.forEach((s, si) => TARGETS.forEach((t, ti) => STRATEGIES.push({ e: e.key, s: s.key, t: t.key, ei, si, ti }))));
  const strategyIndex = (e, s, t) => STRATEGIES.findIndex(x => x.e === e && x.s === s && x.t === t);

  // ------------------------------------------------------------- signály

  // Index signální svíčky každé varianty, −1 = nenastal. Hledá se od testovací
  // svíčky do dalšího testu nebo konce platnosti (o.sigEnd).
  function signals(d, o, p) {
    const { test: T, lo: L, hi: H, sigEnd: E } = o;
    const above = b => d.c[b] > d.vpHi[b];   // NaN = nezměřeno → ne
    const at = b => d.l[b] <= H && d.c[b] >= L && (p.signalRule !== 'inside' || d.c[b] <= H);
    const flip = b => b > 0 && d.delta[b - 1] < 0 && d.delta[b] > 0 && -d.delta[b - 1] >= p.minDelta && d.delta[b] >= p.minDelta;
    const s = { A: -1, B: -1, C: -1, D: -1, DS: -1, BC: -1 };
    if (d.c[T] >= L && above(T)) s.A = T;
    for (let b = T; b <= E; b++) {
      if (s.C < 0 && at(b) && flip(b)) s.C = b;
      if (b === T) continue;
      if (s.A < 0 && s.B < 0 && at(b) && above(b)) s.B = b;
      if (s.A < 0 && s.BC < 0 && at(b) && above(b) && flip(b)) s.BC = b;
      const inside = d.h[b] <= d.h[b - 1] && d.l[b] >= d.l[b - 1] && at(b);
      if (inside && b + 1 <= E) {
        if (s.DS < 0 && d.h[b + 1] >= d.h[b] + 1) s.DS = b;
        if (s.D < 0 && at(b + 1) && d.h[b + 1] > d.h[b] && above(b + 1)) s.D = b + 1;
      }
    }
    return s;
  }

  // ------------------------------------------------------------- provedení vstupu

  // { signal, fill, price, kind } nebo { signal, unfilled:true, … }.
  function limitEntry(d, p, signal, price, from, until) {
    const need = price - (p.limitFill === 'touch' ? 0 : 1);
    for (let x = from; x <= until; x++) if (d.l[x] <= need) return { signal, fill: x, price, kind: 'limit' };
    return { signal, unfilled: true, price, kind: 'limit' };
  }
  // Market na zavření poslední svíčky okna už nemá kam běžet.
  const marketEntry = (d, p, signal) => (signal >= d.to ? null : { signal, fill: signal, price: d.c[signal] + p.slipTicks, kind: 'market' });
  // Pravidlo exekuce: > N ticků nad VPOC → limit VPOC + N, jinak market na zavření.
  // until = poslední svíčka, ve které limit ještě čeká (výchozí do konce platnosti M2).
  function ruleEntry(d, o, p, signal, until = o.validEnd) {
    const vp = d.vpHi[signal];
    return d.c[signal] - vp > p.limitOffset ? limitEntry(d, p, signal, vp + p.limitOffset, signal + 1, until) : marketEntry(d, p, signal);
  }

  function entriesOf(d, o, p) {
    const s = signals(d, o, p), out = {};
    const rule = b => (b < 0 ? null : ruleEntry(d, o, p, b)), market = b => (b < 0 ? null : marketEntry(d, p, b));
    out.A = rule(s.A); out.B = rule(s.B); out.C = market(s.C); out.D = rule(s.D); out.BC = rule(s.BC);
    out.DS = s.DS < 0 ? null : { signal: s.DS, fill: s.DS + 1, price: Math.max(d.o[s.DS + 1], d.h[s.DS] + 1) + p.slipTicks, kind: 'stop' };
    const first = [['B', s.B], ['C', s.C], ['D', s.D]].filter(x => x[1] >= 0).sort((a, b) => a[1] - b[1])[0];
    // „První z B / C / D“ je cesta, když testovací svíčka nezavřela nad VPOC.
    out.F = s.A < 0 && first && out[first[0]] ? { ...out[first[0]], via: first[0] } : null;
    out.AF = s.A >= 0 ? (out.A ? { ...out.A, via: 'A' } : null) : out.F;
    // Limit čeká od potvrzení; naplní se testem. Další návrat je vlastní výskyt.
    // Plní se uvnitř testovací svíčky → její konečné low ještě nezná (SL S3 nejde).
    out.P = { ...limitEntry(d, p, o.test - 1, o.hi + (p.edgeOff || 0), o.test, o.sigEnd), beforeClose: true };
    return { entries: out, signals: s };
  }

  // ------------------------------------------------------------- SL a hladiny

  function stopFor(key, d, o, p, price) {
    const s1 = o.lo - 1;
    if (key === 'S1') return s1;
    if (key === 'S2') return Math.max(s1, price - Math.round(p.s2MaxPoints / d.tick));
    return d.l[o.test] - 1;
  }

  // Hladiny nad vstupem známé na konci signální svíčky i: kandidáti každého druhu (v ticích, zaokrouhlení nahoru),
  // nejbližší nad cenou vybere levelsAboveFrom. Strategy tester si zdroje drží a cenu dosadí až u vybraného vstupu.
  const LEVEL_KEYS = LEVELS.map(l => l[0]);
  function aboveSources(d, i, p) {
    const s = D.stateAt(d, i, p), up = list => Int32Array.from(list.filter(x => x != null).map(x => Math.ceil(x - 1e-9)));
    return [up(s.vpoc30.filter(z => !s.touched(z.end, z.lo, z.hi, i)).map(z => z.lo)), up(s.hvn.map(z => z.lo)), up(s.va30.map(z => z.hi)),
      up([s.day && s.day.vpoc]), up([s.day && s.day.vah]), up([s.vwap]), up([s.high])];
  }
  function levelsAboveFrom(src, price) {
    const out = {};
    LEVEL_KEYS.forEach((k, j) => { let m = null; for (const y of src[j]) if (y > price && (m === null || y < m)) m = y; out[k] = m; });
    return out;
  }
  const levelsAbove = (d, i, p, price) => levelsAboveFrom(aboveSources(d, i, p), price);

  // ------------------------------------------------------------- skládaný signál (Strategy tester)

  // Kandidáti signální svíčky výskytu po vzorech, v čase, nejvýš CAND_MAX na vzor. Podmínky (VPOC, delta, objem)
  // vybírá až tester: vezme prvního kandidáta, který je splní. Svíčky v ticích, směr obchodu nahoru.
  //   none = testovací svíčka (zavře aspoň na low M2) a každá další, která se M2 dotkne a nezavře za ní,
  //   ib   = inside bar v M2, který další svíčka prorazí o tick (vstup stopem, podmínky platí pro inside bar),
  //   ibc  = průrazová svíčka inside baru, která se M2 dotkne (vstup na zavření, podmínky platí pro ni).
  const CAND_MAX = 30;
  function candidatesOf(d, o, p) {
    const { test: T, lo: L, hi: H, sigEnd: E } = o;
    const at = b => d.l[b] <= H && d.c[b] >= L && (p.signalRule !== 'inside' || d.c[b] <= H);
    const none = [], ib = [], ibc = [];
    for (let b = T; b <= E; b++) {
      if (none.length < CAND_MAX && (b === T ? d.c[T] >= L : at(b))) none.push(b);
      if (b > T && b + 1 <= E && d.h[b] <= d.h[b - 1] && d.l[b] >= d.l[b - 1] && at(b)) {
        if (ib.length < CAND_MAX && d.h[b + 1] >= d.h[b] + 1) ib.push(b);
        if (ibc.length < CAND_MAX && at(b + 1) && d.h[b + 1] > d.h[b]) ibc.push(b + 1);
      }
    }
    // Tester (Adam 22. 12.: „Pokud je M2 již testovaná, po prvním testu nesplní podmínky, tak už prostě neexistuje“):
    // limit signální svíčky čeká jen do odchodu ceny z M2 (první celá svíčka nad M2 ho zruší), ne do konce platnosti M2.
    const leave = b => { let k = b + 1; while (k <= o.validEnd && d.l[k] <= H) k++; return Math.min(o.validEnd, k - 1); };
    const stop = b => ({ signal: b, fill: b + 1, price: Math.max(d.o[b + 1], d.h[b] + 1) + p.slipTicks, kind: 'stop' });
    return {
      // tOnly = testovací svíčka nesplní pravidlo signální svíčky (at): platí jen pro „jen testovací svíčka“ (vstup A).
      none: none.map(b => ({ b, tOnly: b === T && !at(T), rule: ruleEntry(d, o, p, b, leave(b)), market: marketEntry(d, p, b) })),
      ib: ib.map(b => ({ b, stop: stop(b) })),
      ibc: ibc.map(b => ({ b, rule: ruleEntry(d, o, p, b, leave(b)), market: marketEntry(d, p, b) })),
      edge: { ...limitEntry(d, p, o.test - 1, o.hi + (p.edgeOff || 0), o.test, o.sigEnd), beforeClose: true }
    };
  }
  function nextLevel(lv, above) {
    let m = null;
    for (const x of Object.values(lv)) if (x !== null && x > above && (m === null || x < m)) m = x;
    return m;
  }

  // ------------------------------------------------------------- průběh obchodu

  // Svíčky po vstupu do SL nebo konce okna. Ve vstupní svíčce limitu / stopu je
  // SL zasažený, kdykoli na něj low dosáhlo; cíl jen když za ním svíčka zavřela.
  function pathOf(d, en, sl) {
    const start = en.kind === 'market' ? en.fill + 1 : en.fill;
    const path = { start, hi: [], lo: [], open: [], slAt: -1, n: 0 };
    for (let x = start; x <= d.to; x++) {
      const own = x === en.fill;
      path.hi.push(own ? Math.max(d.c[x], en.price) : d.h[x]);
      path.lo.push(d.l[x]);
      path.open.push(own ? en.price : d.o[x]);
      path.n++;
      if (d.l[x] <= sl) { path.slAt = path.n - 1; break; }
    }
    return path;
  }
  const hitAt = (path, target) => { for (let i = 0; i < path.n; i++) if (path.hi[i] >= target) return i; return -1; };

  // Výsledek v ticích bez poplatku: { ticks, how, both? } – both = SL i cíl v jedné svíčce.
  function exitSingle(d, p, en, sl, path, target) {
    const t = hitAt(path, target);
    if (t >= 0 && (path.slAt < 0 || t < path.slAt)) return { ticks: target - en.price, how: 'target', at: path.start + t };
    if (path.slAt >= 0) return { ticks: Math.min(sl, path.open[path.slAt]) - p.slSlipTicks - en.price, how: 'sl', both: t === path.slAt, at: path.start + path.slAt };
    return { ticks: d.c[d.to] - p.slipTicks - en.price, how: 'time', at: d.to };
  }

  // pathOf + exitSingle jedním průchodem bez polí (Strategy tester počítá tisíce obchodů × stovky kombinací).
  function exitFast(d, p, en, sl, target) {
    for (let x = en.kind === 'market' ? en.fill + 1 : en.fill; x <= d.to; x++) {
      const own = x === en.fill;
      if (d.l[x] <= sl) return { ticks: Math.min(sl, own ? en.price : d.o[x]) - p.slSlipTicks - en.price, how: 'sl', at: x };
      if ((own ? Math.max(d.c[x], en.price) : d.h[x]) >= target) return { ticks: target - en.price, how: 'target', at: x };
    }
    return { ticks: d.c[d.to] - p.slipTicks - en.price, how: 'time', at: d.to };
  }

  // Půlka na T1, zbytek na T2; po T1 je SL na vstupu.
  function exitSplit(d, p, en, sl, path, t1, t2) {
    const a = hitAt(path, t1);
    if (a < 0 || (path.slAt >= 0 && a >= path.slAt)) return exitSingle(d, p, en, sl, path, t1);
    const first = t1 - en.price;
    for (let i = a, x = path.start + a; x <= d.to; x++, i++) {
      const hi = i === a ? path.hi[a] : d.h[x];
      // Otevření pod vstupem = druhá půlka skončí až tam, ne na vstupu.
      if (d.l[x] <= en.price) return { ticks: (first + (i === a ? 0 : Math.min(0, d.o[x] - en.price)) - p.slSlipTicks) / 2, how: 'be', both: hi >= t2, at: x };
      if (hi >= t2) return { ticks: (first + t2 - en.price) / 2, how: 'target', at: x };
    }
    return { ticks: (first + d.c[d.to] - p.slipTicks - en.price) / 2, how: 'time', at: d.to };
  }

  // Všechny cíle pro jeden vstup a SL. null = bez vstupu nebo příliš malý SL.
  function simulate(d, o, p, en, stopKey) {
    if (!en || en.unfilled || (en.beforeClose && stopKey === 'S3')) return null;
    const sl = stopFor(stopKey, d, o, p, en.price), risk = en.price - sl;
    if (risk < p.minRiskTicks) return null;
    const path = pathOf(d, en, sl), fee = p.feeUsd / (risk * d.tick * p.pointValue);
    const lv = levelsAbove(d, en.signal, p, en.price);
    const oneR = en.price + risk;
    const R = new Float64Array(TARGETS.length).fill(NaN), how = new Array(TARGETS.length).fill(null);
    let both = false;
    TARGETS.forEach((t, i) => {
      let res = null;
      if (t.kind === 'r') res = exitSingle(d, p, en, sl, path, Math.ceil(en.price + t.r * risk - 1e-9));
      else if (t.kind === 'level') {
        const x = lv[t.level];
        if (x !== null) res = exitSingle(d, p, en, sl, path, t.min1R ? Math.max(x, oneR) : x);
      } else {
        const t1 = t.key === 'p:l-l' ? nextLevel(lv, en.price) : oneR;
        const t2 = t.key === 'p:1-2' ? en.price + 2 * risk : t1 === null ? null : nextLevel(lv, t1);
        if (t1 !== null && t2 !== null) res = exitSplit(d, p, en, sl, path, t1, t2);
      }
      if (!res) return;
      R[i] = res.ticks / risk - fee;
      how[i] = res.how;
      if (res.both && t.key === 'r2') both = true;
    });
    // MFE / MAE do SL nebo konce okna; svíčka se zásahem SL do MFE nevstupuje.
    let mfe = 0, mae = 0;
    for (let i = 0; i < path.n; i++) {
      if (i !== path.slAt) mfe = Math.max(mfe, path.hi[i] - en.price);
      mae = Math.max(mae, en.price - path.lo[i]);
    }
    return { risk, fee, sl, R, how, both, mfeR: mfe / risk, maeR: Math.min(1, mae / risk) };
  }

  return { ENTRIES, STOPS, TARGETS, R_LEVELS, LEVELS, STRATEGIES, strategyIndex, signals, entriesOf, candidatesOf, CAND_MAX, stopFor, levelsAbove, aboveSources, levelsAboveFrom, simulate, pathOf, exitSingle, exitFast, nextLevel, exitSplit };
}));
