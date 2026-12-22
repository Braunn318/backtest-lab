'use strict';
// Strategy tester (app/st-core.js): konfigurace, rozsahy, EMA bez pohledu do budoucna,
// filtry se scope, „co udělal každý filtr“, výběr kombinace jen podle výběru.

const test = require('node:test');
const assert = require('node:assert/strict');
const PR = require('../app/retest-params.js');
const ST = require('../app/st-core.js');
const V = require('../app/views.js');

const MIN = 60000;
const T0 = Date.UTC(2026, 10, 2, 14, 30);

// Řádek výskytu ve tvaru LabRetestEval.scan (jen pole, která tester čte).
function row(i, { di = i, side = 'long', r = 1, closePoc = 2, delta = 50, volK = 1, testNo = 1, t = T0 + i * MIN, close = 100, ctx = {}, at = '15:40' } = {}) {
  return { result: r, idx: i, di, day: '2026-11-' + String(2 + (di % 25)).padStart(2, '0'), side, testNo, ctx: { vwap: 0, ...ctx }, sig: { t, close, delta, closePoc, volK }, entries: { A: { filled: true, at, signalAt: at, price: close } } };
}
const opts = (dayCount, split) => ({ dayCount, split, tick: 0.25, seed: 7, simulate: x => ({ r: x.result, risk: x.risk || 3 }) });
const noEma = () => ({ ends: new Float64Array(0), ema: new Float64Array(0) });

test('clean: výchozí M2 + OF, S1, 1:2, neznámé filtry pryč, rozsah se srovná', () => {
  const c = ST.clean({});
  assert.equal(c.strategy, 'm2of');
  assert.equal(c.stop, 'S1');
  assert.equal(c.target, 'r');
  assert.deepEqual(c.ex, { slFix: 3, slOff: 1, slMin: 0, slMax: 0, tr: 2, day: 'all', m2From: '15:30', m2Src: 'us', euFrom: '08:00', asiaFrom: '00:00', tr1: 1, tr2: 2, dayMax: 3, slLevels: ['lta:LUDVIK', 'lta:NS / LTL', 'HVN', 'LVN'] });
  const old = ST.clean({ stop: 'S2', target: 'r1.5' });
  assert.deepEqual([old.stop, old.target, old.ex.slMax, old.ex.tr], ['S1', 'r', 4, 1.5], 'uložené z 0.5.212');
  assert.deepEqual(c.sp, { where: 'test', pattern: 'none', fill: 'rule', closePoc: 1, delta: 'any', deltaUnit: 'pct', deltaMin: 0, volK: 0, testMax: 1, entryMax: 4, sigBars: 0 });
  const d = ST.clean({ sp: { closePoc: { from: 9, to: 2, step: 0 }, delta: 'xx' }, filters: [{ type: 'nope' }, { type: 'ema', period: '20', scope: 'short' }, { type: 'ctx', dim: 'vwap', bucket: 7 }] });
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
  const r = row(0, { ctx: { vwap: 1 }, at: '15:41' });
  assert.equal(ST.passes({ type: 'ctx', on: true, scope: 'all', dim: 'vwap', bucket: 1 }, r), true);
  assert.equal(ST.passes({ type: 'ctx', on: true, scope: 'all', dim: 'vwap', bucket: 0 }, r), false);
  assert.equal(ST.passes({ type: 'ctx', on: false, scope: 'all', dim: 'vwap', bucket: 0 }, r), true);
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
  for (let d = 0; d < 60; d++) { rows.push(row(rows.length, { di: d, r: 1, ctx: { vwap: 0 } })); rows.push(row(rows.length, { di: d, side: 'short', r: -1, ctx: { vwap: 1 } })); }
  const base = ST.run(rows, noEma, {}, opts(60, 36));
  assert.equal(base.stats.all.n, 120);
  assert.equal(base.stats.all.mean, 0);
  const f = ST.run(rows, noEma, { filters: [{ type: 'ctx', dim: 'vwap', bucket: 0 }, { type: 'time', from: '00:00', to: '23:59' }] }, opts(60, 36));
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

// ------------------------------------------------------------- 0.5.212: hodiny a hladiny

const lvRow = (i, lv, over = {}) => ({ ...row(i, over), lv, known: over.known || ['LUDVIK', 'Gamma'] });

test('filtr Hladiny: skupina, vzdálenost, stav, „není u M2“ a den bez úrovní', () => {
  const f = over => ST.clean({ filters: [{ type: 'level', ...over }] }).filters[0];
  const r = lvRow(0, [{ type: 'LTA', group: 'LUDVIK', gap: 5, tested: false }, { type: 'VPOC30', gap: 0, tested: true }, { type: 'HVN', gap: 0, tested: null }]);
  const pass = (over, x = r) => ST.passes(f(over), x);
  assert.equal(pass({ level: 'lta' }), true);
  assert.equal(pass({ level: 'lta:LUDVIK', dist: 4 }), false, 'dál než 4 ticky');
  assert.equal(pass({ level: 'lta:LUDVIK', dist: 5 }), true);
  assert.equal(pass({ level: 'lta:LUDVIK', state: 'tested' }), false);
  assert.equal(pass({ level: 'lta:LUDVIK', state: 'fresh' }), true);
  assert.equal(pass({ level: 'lta:Gamma' }), false);
  assert.equal(pass({ level: 'lta:Gamma', has: 'no' }), true, 'gamma v datech je, jen není u M2');
  assert.equal(pass({ level: 'lta:W', has: 'no' }), false, 'úroveň v datech dne není = neznámé');
  assert.equal(pass({ level: 'lta', has: 'no' }, lvRow(1, [], { known: [] })), false);
  assert.equal(pass({ level: 'VPOC30', state: 'tested' }), true);
  assert.equal(pass({ level: 'HVN', state: 'fresh' }), false, 'stav HVN je neznámý');
  assert.equal(f({ level: 'xx', dist: 999 }).dist, ST.LEVEL_MAX);
});

test('staré filtry zón z Kontextu se převedou na Hladiny, ostatní zónové vypadnou', () => {
  const c = ST.clean({ filters: [{ type: 'ctx', dim: 'zoneType', bucket: 7, scope: 'long' }, { type: 'ctx', dim: 'ltaGroup', bucket: 0, on: false }, { type: 'ctx', dim: 'vpocNear', bucket: 0 }, { type: 'ctx', dim: 'zoneAge', bucket: 1 }, { type: 'ctx', dim: 'vwap', bucket: 1 }] });
  assert.deepEqual(c.filters.map(x => [x.type, x.level || x.dim, x.has || null, x.scope, x.on]), [['level', 'lta', 'yes', 'long', true], ['level', 'lta:LUDVIK', 'yes', 'all', false], ['level', 'VPOC30', 'no', 'all', true], ['ctx', 'vwap', null, 'all', true]]);
  assert.ok(!ST.CTX_DIMS.some(d => d.key === 'zoneType'));
});

test('víc obchodních hodin se sčítá, podle směru; tabulka po hodinách filtr hodin ignoruje', () => {
  const rows = [row(0, { at: '15:31' }), row(1, { at: '16:30' }), row(2, { at: '16:31', r: -1 }), row(3, { at: '19:00' }), row(4, { at: '19:00', side: 'short' })];
  const cfg = { filters: [{ type: 'time', from: '15:30', to: '16:30' }, { type: 'time', from: '18:30', to: '19:30', scope: 'long' }] };
  const x = ST.run(rows, noEma, cfg, opts(5, 3));
  assert.deepEqual(x.trades.map(t => t.idx), [0, 1, 3], 'signál 16:30 = svíčka začala 16:29; short druhé hodiny nemá');
  const hours = x.breakdown.rows;
  assert.deepEqual(hours.map(h => [h.label, h.stats.all.n, h.used]), [['15:30–16:30', 2, 2], ['16:30–17:30', 1, 0], ['18:30–19:30', 2, 1]]);
  assert.equal(hours[1].stats.all.mean, -1);
  assert.deepEqual(hours[0].filter, { type: 'time', from: '15:30', to: '16:30' });
});

test('žádný obchod = jasná věta; hodiny dat a parametry workeru', () => {
  const x = ST.run([lvRow(0, [])], noEma, { filters: [{ type: 'level', level: 'lta' }] }, opts(1, 1));
  assert.match(x.verdict.text, /nevyhověl žádný/);
  assert.equal(x.steps[0].alone.all.n, 0);
  assert.deepEqual(ST.clean({ hours: { from: '15:30', to: '15:40' } }).hours, ST.HOURS);
  assert.deepEqual(ST.clean({ hours: { from: '14:00', to: '21:00' } }).hours, { from: '14:00', to: '21:00' });
  const p = ST.dataParams({ root: 'ES', window: 'rth', zoneSource: 'profile', maxZoneGap: 8 }, {});
  assert.deepEqual([p.root, p.window, p.winFrom, p.winTo, p.zoneSource, p.maxZoneGap], ['ES', 'fixed', '08:00', '22:00', 'both', 40]);
});

test('jedna signální svíčka přes víc M2 = jeden obchod podle nejnovější M2, která projde filtry', () => {
  const at = T0, near = [{ type: 'VPOC30', gap: 0, tested: false }];
  const rows = [{ ...lvRow(0, near, { t: at, r: -1 }), t: { m2: 1 }, di: 0, day: 'd' }, { ...lvRow(1, [], { t: at, r: 2 }), t: { m2: 5 }, di: 0, day: 'd' }, { ...lvRow(2, [], { t: at, side: 'short' }), t: { m2: 3 }, di: 0, day: 'd' }];
  assert.deepEqual(ST.run(rows, noEma, {}, opts(1, 1)).trades.map(t => t.idx), [1, 2]);
  const f = ST.run(rows, noEma, { filters: [{ type: 'level', level: 'VPOC30' }] }, opts(1, 1));
  assert.deepEqual(f.trades.map(t => t.idx), [0], 'nejnovější M2 bez hladiny nesmí obchod s hladinou schovat');
  assert.equal(f.baseStats.all.n, 2);
});

test('hladiny minulých dnů: bez předchozího dne neznámé; dvoje hodiny jsou v krocích označené', () => {
  const f = ST.clean({ filters: [{ type: 'level', level: 'pVPOC', has: 'no' }] }).filters[0];
  assert.equal(ST.passes(f, { ...lvRow(0, []), prior: false }), false);
  assert.equal(ST.passes(f, { ...lvRow(0, []), prior: true }), true);
  const x = ST.run([row(0)], noEma, { filters: [{ type: 'time' }, { type: 'time', from: '18:00', to: '19:00' }] }, opts(1, 1));
  assert.deepEqual(x.steps.map(s => s.summed), [true, true]);
});

// ------------------------------------------------------------- 0.5.213: SL a cíl jako parametry

// Den v ticích: vstup 100 na svíčce 1, M2 low 94, low testu 97; svíčka 2 jde na 92, svíčka 4 na 130.
const simDay = (sign = 1) => {
  const bars = [[100, 101, 97, 100], [100, 101, 98, 100], [100, 103, 92, 101], [101, 110, 100, 109], [109, 130, 108, 128]].map(b => (sign > 0 ? b : [-b[0], -b[2], -b[1], -b[3]]));
  const col = k => Int32Array.from(bars, b => b[k]);
  return { o: col(0), h: col(1), l: col(2), c: col(3), to: 4, tick: 0.25 };
};
const simP = PR.clean({ feeUsd: 0, slipTicks: 0, slSlipTicks: 0, minRiskTicks: 2 });
const simRow = side => ({ day: 'd', side, x: { kind: 'market', fill: 1, price: 100, m2: 94, testLow: 97, under: Int32Array.of(K('HVN'), 88, 90, K('LVN'), 97, 98, K('pVA'), 80, 200), lv: { vwap: 103, dhigh: null, hvn: 120 } } });
const K = k => ST.KINDS.indexOf(k);
const simOf = (cfg, side = 'long') => ST.simulator({ d: simDay(side === 'long' ? 1 : -1) }, simP)(simRow(side), ST.clean(cfg));

test('simulátor: SL pod M2 / testem / pevný, nejmíň a nejvýš, cíl R i hladina, short zrcadlově', () => {
  const pick = r => r && [r.r, r.risk, r.sl, r.target, r.how];
  assert.deepEqual(pick(simOf({})), [-1, 1.75, 23.25, 28.5, 'sl'], 'pod M2 o 1 tick');
  assert.deepEqual(pick(simOf({ ex: { slOff: 4 } })), [2, 2.5, 22.5, 30, 'target'], 'o 4 ticky už SL přežije');
  assert.deepEqual(pick(simOf({ stop: 'S3' })), [-1, 1, 24, 27, 'sl']);
  assert.deepEqual(pick(simOf({ stop: 'fix', ex: { slFix: 3, tr: 1 } })), [1, 3, 22, 28, 'target']);
  assert.deepEqual(pick(simOf({ ex: { slMin: 3 } })), [2, 3, 22, 31, 'target']);
  assert.equal(simOf({ ex: { slMax: 1 } }).risk, 1);
  assert.equal(simOf({ ex: { slMax: 0.25 } }), null, 'menší než nejmenší povolený SL = obchod se nepočítá');
  assert.deepEqual(pick(simOf({ target: 'l:hvn', ex: { slMin: 2.5 } })), [2, 2.5, 22.5, 30, 'target']);
  assert.equal(simOf({ target: 'l:dhigh' }), null, 'hladina nad vstupem není');
  assert.deepEqual(pick(simOf({ ex: { slMin: 3 } }, 'short')), [2, 3, -22, -31, 'target']);
});

test('rozsah SL a cíle, filtr velikosti SL, rozpad podle SL a kontextu', () => {
  const sim = (x, cfg) => ({ r: cfg.ex.tr === 2 ? x.result : -1, risk: x.risk });
  const rows = [];
  for (let d = 0; d < 60; d++) rows.push({ ...row(rows.length, { di: d, r: 1, ctx: { vwap: 0 } }), risk: 2 }, { ...row(rows.length + 1, { di: d, side: 'short', r: -1, ctx: { vwap: 1 } }), risk: 5 });
  rows.forEach(r => { r.x = { price: 100, under: Int32Array.of(r.risk === 2 ? K('HVN') : K('LVN'), 96, 97) }; });   // risk 2 b = SL 92, 5 b = SL 80
  const o = { ...opts(60, 36), simulate: sim };
  const x = ST.run(rows, noEma, { by: 'risk', ex: { tr: { from: 1, to: 2, step: 1 } }, filters: [{ type: 'risk', from: 0, to: 3 }] }, o);
  assert.deepEqual(x.grid.map(g => [g.values[0], g.stats.all.n, g.stats.all.mean]), [[1, 60, -1], [2, 60, 1]]);
  assert.equal(x.pick, 1);
  assert.deepEqual(x.grid[1].stats, x.stats, 'mřížka a detail počítají totéž');
  assert.deepEqual(x.breakdown.rows.map(b => [b.label, b.stats.all.n, b.used, b.filter]), [['do 2 bodů', 60, 60, { type: 'risk', from: 0, to: 2 }], ['nad 4 do 6 bodů', 60, 0, { type: 'risk', from: 4, to: 6 }]]);
  const c = ST.run(rows, noEma, { by: 'vwap', filters: [{ type: 'ctx', dim: 'vwap', bucket: 0 }] }, o).breakdown.rows;
  assert.deepEqual(c.map(b => [b.label, b.stats.all.mean, b.used]), [['ve směru', 1, 60], ['proti směru', -1, 0]]);
  // Řádek rozpadu a filtr z něj dávají totéž, i když jedna svíčka testuje dvě M2 s jiným SL.
  const two = [0, 1].map(i => ({ ...row(i, { di: 0, t: T0, r: 1 }), day: 'd', t: { m2: i }, risk: i ? 5 : 2, x: rows[0].x }));
  const cfg = { by: 'risk', filters: [{ type: 'risk', from: 0, to: 2 }, { type: 'time' }] }, b = ST.run(two, noEma, cfg, o).breakdown.rows;
  assert.deepEqual(b.map(z => z.stats.all.n), [1, 1]);
  for (const z of b) { const f = ST.addRowFilter(cfg.filters, 'risk', z.filter); assert.equal(f.length, 2); assert.equal(ST.run(two, noEma, { filters: f }, o).stats.all.n, z.stats.all.n); }
  assert.equal(ST.addRowFilter([{ type: 'time' }], 'time', { type: 'time' }).length, 2, 'hodiny se sčítají');
  const none = ST.run(rows, noEma, {}, { ...o, simulate: () => null });
  assert.deepEqual([none.skipped, none.verdict.text], [120, 'S tímhle SL a cílem se nedá počítat žádný obchod.']);
  assert.equal(ST.clean({ by: 'xx' }).by, 'time');
  assert.equal(ST.combos(ST.clean({ stop: 'S1', ex: { slFix: { from: 1, to: 5, step: 1 } } })).total, 1, 'skrytý parametr kombinace nenásobí');
  for (const [k] of ST.BY) assert.ok(ST.run(rows, noEma, { by: k }, o).ok, k);
});

test('pokrytí dat: období a díry uvnitř, pracovní dny', () => {
  const all = ST.weekdays('2026-11-05', '2026-11-12');
  assert.deepEqual(all, ['2026-11-05', '2026-11-06', '2026-11-09', '2026-11-10', '2026-11-11', '2026-11-12']);
  assert.deepEqual(ST.periodsOf(all, ['2026-11-06', '2026-11-11']), { days: 2, from: '2026-11-06', to: '2026-11-11', gaps: [['2026-11-09', '2026-11-10', 2]] });
  assert.deepEqual(ST.periodsOf(all, []), { days: 0, from: null, to: null, gaps: [] });
  assert.deepEqual(ST.weekdays(null, null), []);
});

test('SL vždy za hladinou a filtr SL za hladinou', () => {
  // Vstup 100, M2 94 → SL pod M2 = 93. LVN 97–98 je mezi, HVN 88–90 až pod ním.
  const risk = (levels, ex = {}) => { const r = simOf({ stop: 'level', ex: { slLevels: levels, ...ex } }); return r && r.risk * 4; };
  assert.equal(risk(['LVN']), 7, 'hladina už mezi vstupem a SL je, SL zůstane pod M2');
  assert.equal(risk(['HVN']), 13, 'posune se tick pod HVN 88');
  assert.equal(risk(['HVN'], { slOff: 4 }), 16);
  assert.equal(risk(['HVN'], { slMax: 3 }), null, 'větší než SL nejvýš = nepočítá se');
  assert.equal(risk(['pHVN']), null, 'žádná taková hladina');
  assert.equal(risk(['HVN', 'pVA']), 13, 'nejbližší z vybraných');
  const f = over => ST.clean({ filters: [{ type: 'behind', ...over }] }).filters[0], row = { side: 'long', ...simRow('long') };
  const pass = (over, ticks) => ST.passes(f(over), row, null, 0.25, { risk: ticks / 4 });
  assert.equal(pass({ levels: ['LVN'] }, 3), false, 'SL přesně na hraně není za hladinou');
  assert.equal(pass({ levels: ['LVN'] }, 4), true);
  assert.equal(pass({ levels: ['LVN'], min: 3 }, 5), false);
  assert.equal(pass({ levels: ['LVN'], max: 4 }, 8), false);
  assert.equal(pass({ levels: ['HVN'] }, 8), false);
  assert.deepEqual(f({ levels: ['x'] }).levels, ['lta:LUDVIK', 'lta:NS / LTL', 'HVN', 'LVN']);
});

test('0.5.224: risk management dne v testeru', () => {
  const T = (day, fill, at, r, how) => ({ di: 0, row: { day, x: { fill } }, at, r, how });
  const day = [T('d1', 1, 3, -1, 'sl'), T('d1', 5, 7, -1, 'sl'), T('d1', 9, 11, 2, 'target'), T('d1', 13, 15, -1, 'sl'), T('d2', 1, 2, -1, 'sl')];
  const n = rk => ST.riskSeq(day, { one: 'no', ...rk }).length;
  assert.equal(n({}), 5, 'bez pravidel beze změny');
  assert.equal(n({ maxTrades: 2 }), 3);
  assert.equal(n({ consecutiveSL: 2 }), 3, 'po 2 SL za sebou den končí, druhý den znovu');
  assert.equal(n({ dailySL: 3 }), 5);
  assert.equal(n({ dailyLoss: 1 }), 2);
  assert.equal(n({ dailyTarget: 0.5 }), 5);
  assert.equal(n({ afterTarget: 1 }), 4);
  assert.equal(n({ giveBack: 1 }), 2, 'maximum dne začíná na 0 jako v Co kdyby');
  // Obchod, který ještě běží, do stavu dne nevstupuje: 2. vstup v 2 (1. končí v 3) se vezme i při consecutiveSL 1.
  const ov = [T('d', 1, 3, -1, 'sl'), T('d', 2, 4, -1, 'sl'), T('d', 5, 6, 1, 'target')];
  assert.equal(ST.riskSeq(ov, { consecutiveSL: 1 }).length, 2);
  assert.equal(ST.riskSeq(ov, { one: 'yes' }).length, 2, 'najednou 1 obchod přeskočí překrývající se');
  const c = ST.clean({ risk: { maxTrades: 3, dailyLoss: -2 } });
  assert.equal(c.risk.maxTrades, 3); assert.equal(c.risk.dailyLoss, 0); assert.equal(c.risk.one, 'no');
  const cb = ST.combos(ST.clean({ risk: { maxTrades: { from: 1, to: 3, step: 1 } } }));
  assert.equal(cb.total, 3); assert.deepEqual(cb.list.map(x => x.risk.maxTrades), [1, 2, 3]);
});

test('0.5.226: KULDA bere i netestované M2 z EU / Asie, vstup jen v US', () => {
  const D = require('../app/retest-detect.js');
  const at = hm => D.zoned('2026-03-02', hm, 'Europe/Berlin');
  // M2 potvrzená v 10:00 (EU), 1. test 15:40 → netestovaná; druhá M2 z 10:00 testovaná už ve 12:00 (1. test), další test 15:45.
  const row = (side, m2, conf, test, testNo, fill) => ({ day: '2026-03-02', side, testNo, t: { m2: at(m2), confirm: at(conf), test: at(test) }, x: { fill }, en: { t: at(fill === 1 ? '15:41' : '15:46') } });
  const a = row('long', '09:55', '10:00', '15:40', 1, 1), b = row('short', '09:50', '10:00', '15:45', 2, 2), b1 = row('short', '09:50', '10:00', '12:00', 1, 0);
  const T = r => ({ di: 0, row: r, r: 1, how: 'target', at: 99 });
  const ft = ST.firstTestOf([a, b, b1]);
  const ex = m2Src => ({ m2From: '15:30', m2Src, euFrom: '08:00', asiaFrom: '00:00', dayMax: 3 });
  assert.equal(ST.kuldaSeq([T(a), T(b)], r => T(r), ex('us'), ft).length, 0, 'US: obě potvrzené před 15:30 → nic');
  const eu = ST.kuldaSeq([T(a), T(b)], r => T(r), ex('eu'), ft);
  assert.equal(eu.length, 1); assert.equal(eu[0].row.side, 'long', 'short M2 byla otestovaná ve 12:00');
  assert.equal(ST.kuldaSeq([T(row('long', '03:00', '03:05', '15:40', 1, 1))], r => T(r), ex('eu'), ft).length, 0, 'Asie jen ve variantě asia');
  assert.equal(ST.kuldaSeq([T(row('long', '03:00', '03:05', '15:40', 1, 1))], r => T(r), ex('asia'), ST.firstTestOf([row('long', '03:00', '03:05', '15:40', 1, 1)])).length, 1);
});
