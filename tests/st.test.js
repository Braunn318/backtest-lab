'use strict';
// Strategy tester (app/st-core.js): konfigurace, rozsahy, EMA bez pohledu do budoucna,
// filtry se scope, „co udělal každý filtr“, výběr kombinace jen podle výběru.

const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../app/retest-sim.js');
const ST = require('../app/st-core.js');
const V = require('../app/views.js');

const MIN = 60000;
const T0 = Date.UTC(2026, 10, 2, 14, 30);
const TI = S.TARGETS.findIndex(t => t.key === 'r2');

// Řádek výskytu ve tvaru LabRetestEval.scan (jen pole, která tester čte).
function row(i, { di = i, side = 'long', r = 1, closePoc = 2, delta = 50, volK = 1, testNo = 1, t = T0 + i * MIN, close = 100, ctx = {}, at = '15:40' } = {}) {
  const R = new Float64Array(S.TARGETS.length).fill(NaN);
  R[TI] = r;
  const sim = S.ENTRIES.map(() => S.STOPS.map(() => ({ R })));
  return { idx: i, di, day: '2026-11-' + String(2 + (di % 25)).padStart(2, '0'), side, testNo, ctx: { zoneTest: 0, ...ctx }, sig: { t, close, delta, closePoc, volK }, entries: { A: { filled: true, at, signalAt: at, price: close } }, sim };
}
const opts = (dayCount, split) => ({ dayCount, split, tick: 0.25, seed: 7 });
const noEma = () => ({ ends: new Float64Array(0), ema: new Float64Array(0) });

test('clean: výchozí M2 + OF, S1, 1:2, neznámé filtry pryč, rozsah se srovná', () => {
  const c = ST.clean({});
  assert.equal(c.strategy, 'm2of');
  assert.equal(c.stop, 'S1');
  assert.equal(c.target, 'r2');
  assert.deepEqual(c.sp, { closePoc: 1, delta: 'any', deltaMin: 0, volK: 0, testMax: 10 });
  const d = ST.clean({ sp: { closePoc: { from: 9, to: 2, step: 0 }, delta: 'xx' }, filters: [{ type: 'nope' }, { type: 'ema', period: '20', scope: 'short' }, { type: 'ctx', dim: 'zoneTest', bucket: 7 }] });
  assert.deepEqual(d.sp.closePoc, { from: 2, to: 9, step: 1 });
  assert.equal(d.sp.delta, 'any');
  assert.equal(d.filters.length, 2);
  assert.equal(d.filters[0].period, 20);
  assert.equal(d.filters[0].scope, 'short');
  assert.equal(d.filters[1].bucket, 0, 'neexistující hodnota kontextu = první');
});

test('combos: kartézský součin rozsahů a strop počtu kombinací', () => {
  const c = ST.clean({ sp: { closePoc: { from: 1, to: 3, step: 1 } }, filters: [{ type: 'ema', period: { from: 10, to: 30, step: 10 } }] });
  const cb = ST.combos(c);
  assert.equal(cb.list.length, 9);
  assert.deepEqual(cb.list[4].values, [2, 20]);
  assert.equal(cb.list[4].sp.closePoc, 2);
  assert.equal(cb.list[4].filters[0].period, 20);
  const big = ST.combos(ST.clean({ sp: { closePoc: { from: 1, to: 40, step: 1 }, volK: { from: 0, to: 20, step: 0.5 } } }));
  assert.ok(big.error && big.total > ST.MAX_COMBOS);
});

test('EMA: z close TF svíček, hodnota až po uzavření svíčky TF, nový kontrakt začíná znovu', () => {
  // 1min svíčky 100, 101, … ; TF 2 min → close 101, 103, 105 …
  const bars = [];
  for (let i = 1; i <= 10; i++) bars.push([T0 + i * MIN, 99 + i, 'ES 12-26']);
  const s = ST.emaSeries(bars, 2, 2);
  assert.equal(s.ends.length, 5);
  assert.ok(Number.isNaN(s.ema[0]), 'méně svíček než perioda = neznámá');
  const k = 2 / 3;
  assert.ok(Math.abs(s.ema[1] - (103 * k + 101 * (1 - k))) < 1e-9);
  // Signál v 3. minutě: svíčka TF 2–4 min ještě není uzavřená → bere se ta do 2. minuty.
  assert.equal(ST.closedAt(s, T0 + 3 * MIN), 0);
  assert.equal(ST.closedAt(s, T0 + 4 * MIN), 1);
  assert.equal(ST.closedAt(s, T0), -1);
  const roll = [...bars.slice(0, 4), ...bars.slice(4).map(b => [b[0], b[1] + 500, 'ES 03-27'])];
  const r = ST.emaSeries(roll, 2, 2);
  assert.ok(Number.isNaN(r.ema[2]), 'po změně kontraktu se EMA znovu rozbíhá');
  assert.ok(r.ema[3] > 500);
});

test('filtr EMA: sklon a cena ve směru obchodu, short zrcadlově, scope', () => {
  const series = { ends: Float64Array.from([T0, T0 + 5 * MIN, T0 + 10 * MIN]), ema: Float64Array.from([98, 99, 100]) };
  const ema = () => series;
  const up = { type: 'ema', on: true, scope: 'all', period: 2, tf: 5, mode: 'slope', bars: 2, maxDist: 0 };
  const L = row(0, { t: T0 + 10 * MIN, close: 101 }), Sh = row(1, { side: 'short', t: T0 + 10 * MIN, close: 99 });
  assert.equal(ST.passes(up, L, ema, 0.25), true);
  assert.equal(ST.passes(up, Sh, ema, 0.25), false, 'rostoucí EMA není směr shortu');
  assert.equal(ST.passes({ ...up, scope: 'long' }, Sh, ema, 0.25), true, 'filtr jen pro long short nepouští mimo');
  assert.equal(ST.passes({ ...up, bars: 3 }, L, ema, 0.25), false, 'málo svíček TF = neprojde');
  const pr = { ...up, mode: 'price' };
  assert.equal(ST.passes(pr, L, ema, 0.25), true);
  assert.equal(ST.passes(pr, row(2, { t: T0 + 10 * MIN, close: 99.75 }), ema, 0.25), false);
  assert.equal(ST.passes({ ...pr, maxDist: 3 }, L, ema, 0.25), false, '4 ticky od EMA > limit 3');
  assert.equal(ST.passes({ ...pr, maxDist: 4 }, L, ema, 0.25), true);
  // Signál před uzavřením svíčky TF vidí jen předchozí hodnotu.
  assert.equal(ST.passes({ ...up, bars: 1 }, row(3, { t: T0 + 9 * MIN, close: 101 }), ema, 0.25), true);
  assert.equal(ST.passes({ ...pr }, row(4, { t: T0 + 9 * MIN, close: 99.5 }), ema, 0.25), true, 'v 9. min platí EMA 99, ne 100');
});

test('filtr kontextu a času, vypnutý filtr nic nedělá', () => {
  const r = row(0, { ctx: { zoneTest: 1 }, at: '15:41' });
  assert.equal(ST.passes({ type: 'ctx', on: true, scope: 'all', dim: 'zoneTest', bucket: 1 }, r), true);
  assert.equal(ST.passes({ type: 'ctx', on: true, scope: 'all', dim: 'zoneTest', bucket: 0 }, r), false);
  assert.equal(ST.passes({ type: 'ctx', on: false, scope: 'all', dim: 'zoneTest', bucket: 0 }, r), true);
  assert.equal(ST.passes({ type: 'time', on: true, scope: 'all', from: '15:40', to: '16:00' }, r), true, 'svíčka končící 15:41 začala 15:40');
  assert.equal(ST.passes({ type: 'time', on: true, scope: 'all', from: '15:41', to: '16:00' }, r), false);
});

test('signál M2 + OF: zavření nad VPOC, delta ve směru / proti, objem, číslo testu', () => {
  const v = ST.clean({}).sp;
  assert.equal(ST.signalOk(row(0, { closePoc: 1 }), v), true);
  assert.equal(ST.signalOk(row(0, { closePoc: 1 }), { ...v, closePoc: 2 }), false);
  assert.equal(ST.signalOk(row(0, { delta: -30 }), { ...v, delta: 'with' }), false);
  assert.equal(ST.signalOk(row(0, { delta: -30 }), { ...v, delta: 'against', deltaMin: 30 }), true);
  assert.equal(ST.signalOk(row(0, { delta: 20 }), { ...v, delta: 'with', deltaMin: 30 }), false);
  assert.equal(ST.signalOk(row(0, { delta: null }), { ...v, delta: 'with' }), false, 'delta nezměřená = neprojde');
  assert.equal(ST.signalOk(row(0, { volK: 1.2 }), { ...v, volK: 1.5 }), false);
  assert.equal(ST.signalOk(row(0, { testNo: 2 }), { ...v, testMax: 1 }), false);
});

test('run: verdikt, výběr × ověření, co udělal každý filtr', () => {
  // 60 dnů, v každém 1 long (+1 R, na netestované zóně) a 1 short (−1 R, na testované).
  const rows = [];
  for (let d = 0; d < 60; d++) { rows.push(row(rows.length, { di: d, r: 1, ctx: { zoneTest: 0 } })); rows.push(row(rows.length, { di: d, side: 'short', r: -1, ctx: { zoneTest: 1 } })); }
  const base = ST.run(rows, noEma, {}, opts(60, 36));
  assert.equal(base.stats.all.n, 120);
  assert.equal(base.stats.all.mean, 0);
  const f = ST.run(rows, noEma, { filters: [{ type: 'ctx', dim: 'zoneTest', bucket: 0 }, { type: 'time', from: '00:00', to: '23:59' }] }, opts(60, 36));
  assert.equal(f.stats.all.n, 60);
  assert.equal(f.stats.is.n, 36);
  assert.equal(f.stats.oos.n, 24);
  assert.equal(f.verdict.key, 'holds');
  assert.equal(f.steps.length, 2);
  assert.equal(f.steps[0].without.all.n, 120, 'bez filtru kontextu zbydou všechny');
  assert.equal(f.steps[1].without.all.n, 60, 'čas nic neubral');
  assert.equal(f.trades.length, 60);
  assert.equal(f.equity[f.equity.length - 1], 60);
  const few = ST.run(rows.slice(0, 20), noEma, {}, opts(10, 6));
  assert.equal(few.verdict.key, 'few');
});

test('rozsah: detail podle nejlepšího VÝBĚRU, ověření do volby nevidí', () => {
  // closePoc 1 = všechny; 2 = jen ty se zavřením ≥ 2. Ve výběru je lepší 2, v ověření horší.
  const rows = [];
  for (let d = 0; d < 80; d++) {
    const oos = d >= 30;
    rows.push(row(rows.length, { di: d, closePoc: 2, r: oos ? -1 : 1 }));
    rows.push(row(rows.length, { di: d, closePoc: 1, r: oos ? 1 : -0.5 }));
  }
  const res = ST.run(rows, noEma, { sp: { closePoc: { from: 1, to: 2, step: 1 } } }, opts(80, 30));
  assert.equal(res.grid.length, 2);
  assert.equal(res.pick, 1, 'vybraná podle výběru je closePoc 2');
  assert.equal(res.cfg.sp.closePoc.from, 1, 'konfigurace zůstává s rozsahem');
  assert.ok(res.stats.oos.mean < 0, 'ověření ukáže, že to nedrží');
  assert.equal(res.verdict.key, 'fails');
  const over = ST.run(rows, noEma, { sp: { closePoc: { from: 1, to: 40, step: 1 }, volK: { from: 0, to: 20, step: 0.5 } } }, opts(80, 30));
  assert.equal(over.ok, false);
});

test('kontrola 0.5.209: roll, půlnoc, strop EMA, skryté rozsahy, verdikt z rozsahu', () => {
  // Sklon přes roll: ema[j] starého kontraktu je platná, ale nesmí se použít (bars ≥ perioda).
  const bars = [];
  for (let i = 1; i <= 20; i++) bars.push([T0 + i * MIN, i <= 10 ? 100 : 600 - i, i <= 10 ? 'ES 12-26' : 'ES 03-27']);
  const store = ST.emaStore(bars);
  const f = { type: 'ema', on: true, scope: 'all', period: 2, tf: 1, mode: 'slope', bars: 6, maxDist: 0 };
  assert.equal(ST.passes(f, row(0, { t: T0 + 14 * MIN, close: 590 }), store, 0.25), false);
  assert.equal(ST.passes(f, row(0, { t: T0 + 20 * MIN, close: 580, side: 'short' }), store, 0.25), true, 'uvnitř nového kontraktu platí');
  for (let p = 2; p < 60; p++) store(p, 1);
  assert.equal(store.memo.size, ST.MAX_EMA);
  // Půlnoc a rozsah přes půlnoc.
  const time = (from, to, at) => ST.passes({ type: 'time', on: true, scope: 'all', from, to }, row(0, { at }));
  assert.equal(time('23:00', '01:00', '00:00'), true);
  assert.equal(time('23:00', '01:00', '00:30'), true);
  assert.equal(time('23:00', '01:00', '12:00'), false);
  // Skryté a vypnuté rozsahy kombinace nenásobí.
  const r = { from: 0, to: 5, step: 1 };
  assert.equal(ST.combos(ST.clean({ sp: { deltaMin: r }, filters: [{ type: 'ema', mode: 'slope', maxDist: r }, { type: 'ema', on: false, period: { from: 10, to: 20, step: 1 } }] })).total, 1);
  assert.equal(ST.combos(ST.clean({ sp: { delta: 'with', deltaMin: r } })).total, 6);
  // Rozsah: silný výběr sám o sobě „drží“ nedá, rozhoduje ověření.
  const rows = [];
  for (let d = 0; d < 100; d++) rows.push(row(d, { di: d, r: d < 60 ? 2 : d % 2 ? 1.1 : -1 }));
  const one = ST.run(rows, noEma, {}, opts(100, 60)), many = ST.run(rows, noEma, { sp: { closePoc: { from: 1, to: 2, step: 1 } } }, opts(100, 60));
  assert.equal(one.verdict.key, 'holds');
  assert.equal(many.verdict.key, 'weak');
  const none = ST.run(rows, noEma, { sp: { closePoc: { from: 30, to: 40, step: 5 } } }, opts(100, 60));
  assert.equal(none.pickFallback, true);
});

test('views: konfigurace testeru se uloží jen jako čisté JSON rozumné velikosti', () => {
  const v = V.sanitizeViews({ tester: { strategy: 'm2of', filters: [{ type: 'ema' }] } });
  assert.deepEqual(v.tester, { strategy: 'm2of', filters: [{ type: 'ema' }] });
  assert.equal(V.sanitizeViews({ tester: [1, 2] }).tester, undefined);
  assert.equal(V.sanitizeViews({ tester: { x: 'a'.repeat(30000) } }).tester, undefined);
});

test('filtr Market Profile: hodnoty, neznámé neprojde, text', () => {
  const c = ST.clean({ filters: [{ type: 'mp', dim: 'ib', bucket: 1, scope: 'long' }, { type: 'mp', dim: 'zoneTest', bucket: 9 }] });
  assert.equal(c.filters[0].dim, 'ib');
  assert.deepEqual([c.filters[1].dim, c.filters[1].bucket], ['dayVa', 0]);
  assert.deepEqual([1, 0, null].map(v => ST.passes(c.filters[0], row(0, { ctx: { ib: v } }))), [true, false, false]);
  assert.equal(ST.passes(c.filters[0], row(0, { side: 'short', ctx: { ib: 0 } })), true);
  assert.match(ST.filterText(c.filters[0]), /Initial Balance: mimo IB ve směru/);
  assert.ok(ST.CTX_DIMS.every(d => !d.mp));
});
