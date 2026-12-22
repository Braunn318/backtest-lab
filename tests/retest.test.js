'use strict';
// M2 retest – ručně spočítané dny (docs/ZADANI_LAB_M2_RETEST.md §9).
const test = require('node:test');
const assert = require('node:assert/strict');
const PR = require('../app/retest-params.js');
const D = require('../app/retest-detect.js');
const S = require('../app/retest-sim.js');
const E = require('../app/retest-eval.js');
const { marketDay, mirrorFile, px, FIRST: F } = require('./helpers/market-day.js');

// Ruční dny níže jsou spočítané podle původních pravidel M2; pravidla M2_Zones mají vlastní testy na konci.
const P = over => PR.clean({ feeUsd: 0, m2Mode: 'last', ...over });
const prep = (file, p) => { const d = D.prepareDay(file, p); assert.equal(d.ok, true, d.reason); return d; };
const longs = (file, p) => { const d = prep(file, p); return { d, ...D.detectSide(d, p) }; };

// Zóna −4…4 (VPOC 0). M2 = svíčka 0 [6, 12], potvrzení svíčka 1 (low 13), test svíčka 2.
const M2 = [12, 12, 6, 7, -50, 9];
const CONFIRM = [13, 24, 13, 22, 80, 18];
//           o   h   l  c   delta vpoc
const TEST = [22, 22, 8, 11, 10, 9];          // zavře 2 ticky nad VPOC → A market na 11 + skluz
const ZONE_A = [[-4, 50], [-3, 50], [-2, 100], [-1, 100], [0, 400], [1, 100], [2, 100], [3, 50], [4, 50]];

test('1: M2 = poslední negativní svíčka, potvrzení do K svíček, zavření pod M2 ji ruší', () => {
  const p = P();
  const { d } = longs(marketDay([M2, CONFIRM, TEST]), p);
  assert.deepEqual(D.findM2(d, p), [{ m2: F, confirm: F + 1 }]);
  // Potvrzení až 4. svíčkou: K 5 ano, K 3 ne.
  const slow = marketDay([M2, [7, 12, 7, 8, 5, 8], [8, 12, 8, 9, 5, 8], [9, 12, 8, 10, 5, 9], CONFIRM]);
  assert.deepEqual(D.findM2(prep(slow, p), p), [{ m2: F, confirm: F + 4 }]);
  assert.deepEqual(D.findM2(prep(slow, P({ K: 3 })), P({ K: 3 })), []);
  // Dvě negativní: platí poslední.
  const two = marketDay([[20, 20, 10, 12, -5, 12], M2, CONFIRM]);
  assert.deepEqual(D.findM2(prep(two, p), p).map(x => x.m2), [F + 1]);
  // Mezi M2 a potvrzením kladná svíčka zavřela pod low M2 → nic.
  const broken = marketDay([M2, [3, 6, 2, 5, 5, 4], CONFIRM]);
  assert.deepEqual(D.findM2(prep(broken, p), p), []);
  // Low potvrzení přesně na high M2 nestačí.
  assert.deepEqual(D.findM2(prep(marketDay([M2, [12, 24, 12, 22, 80, 18]], { rest: 12 }), p), p), []);
});

test('1: short je přesné zrcadlo longu – detekce i výsledky', () => {
  const p = P(), file = marketDay([M2, CONFIRM, TEST, [11, 14, 10, 13, 5, 12], [13, 40, 12, 38, 5, 20]]);
  const a = longs(file, p), m = D.mirror(prep(mirrorFile(file), p)), b = D.detectSide(m, p);
  assert.equal(a.occurrences.length, 1);
  assert.deepEqual(b.occurrences.map(o => ({ ...o, side: 0, zones: 0, lo: 0, hi: 0, zone: 0 })), a.occurrences.map(o => ({ ...o, side: 0, zones: 0, lo: 0, hi: 0, zone: 0 })));
  const ra = S.simulate(a.d, a.occurrences[0], p, S.entriesOf(a.d, a.occurrences[0], p).entries.A, 'S1');
  const rb = S.simulate(m, b.occurrences[0], p, S.entriesOf(m, b.occurrences[0], p).entries.A, 'S1');
  assert.deepEqual([...ra.R].slice(0, 11), [...rb.R].slice(0, 11));
  assert.equal(ra.risk, rb.risk);
});

test('2: VA a VPOC 30min svíčky, HVN podle násobku mediánu', () => {
  const prof = D.toProfile([[0, 10], [1, 20], [2, 40], [3, 20], [4, 10]]);
  assert.deepEqual(D.valueArea(prof, 70), { vpoc: 2, vah: 3, val: 1 });
  // Medián 10; vrchol 5 cen po 60 → k 1,5 širší než k 3, k 10 nic.
  const rows = []; for (let i = 0; i < 40; i++) rows.push([i, i >= 18 && i <= 22 ? 60 : 10]);
  const at = k => D.hvnZones(D.toProfile(rows), k, 5).zones;
  assert.equal(D.hvnZones(D.toProfile(rows), 2, 5).median, 10);
  const span = k => at(k).map(z => [z.lo, z.hi]);
  assert.deepEqual(span(5), [[19, 21]]);   // průměr 5 cen ≥ 50
  assert.deepEqual(span(3), [[17, 23]]);   // ≥ 30
  assert.deepEqual(span(2), [[16, 24]]);   // ≥ 20
  assert.deepEqual(at(10), []);
  assert.equal(at(3)[0].strength, 6);
});

test('2: nic z budoucnosti – svíčky po okamžiku nezmění zóny, VWAP ani high', () => {
  const p = P();
  const a = prep(marketDay([M2, CONFIRM, TEST, [11, 14, 10, 13, 5, 12]]), p);
  const b = prep(marketDay([M2, CONFIRM, [22, 90, 8, 80, 999, 70, 5000], [80, 120, 70, 100, 5, 90, 9000]]), p);
  const view = d => { const s = D.stateAt(d, F + 1, p); return JSON.stringify([s.hvn, s.va30, s.vpoc30, s.day, s.vwap, s.high, s.low]); };
  assert.equal(view(a), view(b));
  // Kontext výskytu (mimo hodnot testovací svíčky) také.
  const ctx = d => { const o = D.detectSide(d, p).occurrences[0], c = E.contextOf(d, o, p, { prev: null, atr: 100, open: null, openIdx: -1 }); for (const x of E.DIMS) if (x.test) delete c[x.key]; return c; };
  assert.deepEqual(ctx(a), ctx(b));
  // Půlhodina, která teprve běží, se v profilu bere z minut, ne z budoucího profilu.
  const file = marketDay([M2, CONFIRM, TEST]);
  file.bars30m.push({ t: new Date(Date.parse(file.bars30m[1].t) + 30 * 60000).toISOString(), vpoc: [px(500)], profile: [[px(500), 1e6]] });
  assert.equal(view(prep(file, p)), view(prep(marketDay([M2, CONFIRM, TEST]), p)));
});

test('2: setup jen nad zónou; zóna celá nad hranou M2 se nebere; nejbližší + počet dalších', () => {
  const p = P();
  const o = longs(marketDay([M2, CONFIRM, TEST]), p).occurrences[0];
  assert.ok(o.zone.hi <= o.hi && 22 > o.zone.hi - 20000);
  assert.equal(o.zonesMore, o.zones.length - 1);
  // Objem jen vysoko nad cenou → žádná zóna pod, výskyt nevznikne.
  const high = [[100, 400], [101, 100], [99, 100]];
  const r = longs(marketDay([M2, CONFIRM, TEST], { halves: [high, high] }), P({ hvnK: 10 }));
  assert.equal(r.stats.m2, 1);
  assert.equal(r.occurrences.length, 0);
});

test('3: test, hloubka návratu, číslo testu, platnost do zavření pod M2', () => {
  const p = P();
  const bars = [M2, CONFIRM, TEST, [11, 14, 10, 13, 5, 12], [14, 30, 13, 28, 5, 20], [28, 28, 12, 20, 5, 22], [20, 20, 2, 4, -9, 10], [4, 9, 3, 8, 5, 6]];
  const { occurrences: o } = longs(marketDay(bars, { rest: 40 }), p);
  const mine = o.filter(x => x.m2 === F);
  // Druhý návrat měří high až od svíčky po prvním testu (high testu 22 se nepočítá).
  assert.deepEqual(mine.map(x => [x.test - F, x.testNo, x.pullback, x.sigEnd - F, x.validEnd - F, x.broken]), [
    [2, 1, 24 - 8, 4, 6, true],     // od high 24 k low 8; opuštění až svíčkou 4
    [5, 2, 30 - 12, 6, 6, true]     // druhý návrat po celé svíčce nad M2
  ]);
});

const only = (bars, over, opts) => { const p = P(over), r = longs(marketDay(bars, { rest: 60, ...opts }), p); const o = r.occurrences.find(x => x.m2 === F && x.testNo === 1); return { p, d: r.d, o, ...S.entriesOf(r.d, o, p) }; };
const rel = x => x && [x.fill === undefined ? null : x.fill - F, x.price - 20000, x.kind, !!x.unfilled];

test('4 + 5: varianta A a pravidlo exekuce', () => {
  assert.deepEqual(rel(only([M2, CONFIRM, TEST]).entries.A), [2, 12, 'market', false]);   // 11 + 1 skluz
  // Zavření přesně na VPOC = žádný vstup A.
  assert.equal(only([M2, CONFIRM, [22, 22, 8, 9, 10, 9]]).entries.A, null);
  // Dvě ceny VPOC: musí být nad oběma.
  assert.equal(only([M2, CONFIRM, [22, 22, 8, 11, 10, [9, 11]]]).entries.A, null);
  // 5 ticků nad VPOC → limit VPOC + 3 = 12; dotek nestačí, průchod ano.
  const far = [22, 22, 8, 14, 10, 9];
  const touch = [M2, CONFIRM, far, [14, 20, 12, 18, 5, 15]], thru = [M2, CONFIRM, far, [14, 20, 11, 18, 5, 15]];
  assert.deepEqual(rel(only(touch).entries.A), [null, 12, 'limit', true]);
  assert.deepEqual(rel(only(touch, { limitFill: 'touch' }).entries.A), [3, 12, 'limit', false]);
  assert.deepEqual(rel(only(thru).entries.A), [3, 12, 'limit', false]);
  // Přesně 3 ticky = ještě market.
  assert.equal(only([M2, CONFIRM, [22, 22, 8, 12, 10, 9]]).entries.A.kind, 'market');
  // Limit zaniká s platností: zavření pod M2 před naplněním… svíčka, která limit projde, ho plní.
  assert.equal(only([M2, CONFIRM, far, [14, 20, 13, 18, 5, 15]]).entries.A.unfilled, true);
});

test('4: varianty B, C, D, D stop, E a P', () => {
  const weak = [22, 22, 8, 9, -30, 12];                         // test zavře pod VPOC, delta −
  const b = only([M2, CONFIRM, weak, [9, 12, 7, 11, 20, 9]]);   // zavře 2 nad VPOC a delta se otočí
  assert.equal(b.entries.A, null);
  assert.deepEqual(rel(b.entries.B), [3, 12, 'market', false]);
  assert.deepEqual(rel(b.entries.C), [3, 12, 'market', false]);
  assert.deepEqual(rel(b.entries.BC), [3, 12, 'market', false]);
  assert.equal(b.entries.F.via, 'B');
  assert.equal(b.entries.AF.via, 'B');
  // Minimální delta pro C.
  assert.equal(only([M2, CONFIRM, weak, [9, 12, 7, 11, 20, 9]], { minDelta: 25 }).entries.C, null);
  // B nenastane, když test sám zavřel nad VPOC.
  assert.equal(only([M2, CONFIRM, TEST, [9, 12, 7, 11, 20, 9]]).entries.B, null);
  // Signál B: pravidlo „zavře uvnitř M2“ odmítne zavření nad high M2 (12).
  const above = [M2, CONFIRM, weak, [9, 15, 7, 14, 20, 12]];
  assert.equal(only(above).signals.B - F, 3);
  assert.equal(only(above, { signalRule: 'inside' }).signals.B, -1);
  // Inside bar (svíčka 3 uvnitř testu), průraz high 11 a zavření nad VPOC.
  const ib = only([M2, CONFIRM, weak, [10, 11, 9, 10, -5, 10], [10, 14, 9, 13, -5, 11]]);
  assert.deepEqual(rel(ib.entries.D), [4, 14, 'market', false]);
  assert.deepEqual(rel(ib.entries.DS), [4, 13, 'stop', false]);   // 11 + 1 tick + skluz
  // P: limit na hraně 12, plní se testem bez ohledu na OF.
  assert.deepEqual(rel(b.entries.P), [2, 12, 'limit', false]);
  assert.equal(only([M2, CONFIRM, [22, 22, 12, 20, 5, 18]]).entries.P.unfilled, true);
});

const T = k => S.TARGETS.findIndex(x => x.key === k);
test('6: SL S1–S3, cíl v R, SL i cíl v jedné svíčce = SL, časový stop, poplatek', () => {
  const x = only([M2, CONFIRM, TEST, [11, 20, 11, 19, 5, 15], [19, 30, 18, 29, 5, 25]]);
  const s1 = S.simulate(x.d, x.o, x.p, x.entries.A, 'S1');       // vstup 12, SL 5 → riziko 7
  assert.equal(s1.risk, 7);
  assert.equal(s1.R[T('r1')], 1);                                  // 19 ve svíčce 3 (high 20)
  assert.equal(s1.R[T('r2')], 2);                                  // 26 ve svíčce 4
  assert.equal(S.simulate(x.d, x.o, x.p, x.entries.A, 'S3').risk, 12 - 7);
  assert.equal(S.simulate(x.d, x.o, P({ s2MaxPoints: 1 }), x.entries.A, 'S2').risk, 4);
  // Svíčka s low 5 (SL) i high 30 (cíl) → SL.
  const both = only([M2, CONFIRM, TEST, [11, 30, 5, 28, 5, 20]]);
  const r = S.simulate(both.d, both.o, both.p, both.entries.A, 'S1');
  assert.equal(r.R[T('r2')], -1); assert.equal(r.both, true);
  // Otevření pod SL → horší než −1R.
  const gap = only([M2, CONFIRM, TEST, [-2, 0, -3, -1, 5, -1]]);
  assert.equal(S.simulate(gap.d, gap.o, gap.p, gap.entries.A, 'S1').R[T('r1')], -2);
  // Nic nezasaženo → konec okna za zavření − skluz.
  const flat = only([M2, CONFIRM, TEST, [12, 13, 11, 12, 5, 12]], {}, { rest: 14 });
  const f = S.simulate(flat.d, flat.o, flat.p, flat.entries.A, 'S1');
  assert.equal(f.how[T('r2')], 'time'); assert.equal(f.R[T('r2')], (14 - 1 - 12) / 7);
  // Poplatek 1,86 $ při riziku 7 ticků = 1,75 b × 5 $ = 8,75 $.
  const fee = S.simulate(x.d, x.o, P({ feeUsd: 1.86 }), x.entries.A, 'S1');
  assert.ok(Math.abs(fee.R[T('r1')] - (1 - 1.86 / 8.75)) < 1e-12);
  // Vstupní svíčka limitu: cíl se počítá jen zavřením, SL dotykem.
  const p = only([M2, CONFIRM, [22, 30, 8, 11, 10, 9]]);
  assert.notEqual(S.simulate(p.d, p.o, p.p, p.entries.P, 'S1').how[T('r0.5')], null);
  const deep = only([M2, CONFIRM, [22, 60, 5, 40, 10, 9]]);
  assert.equal(S.simulate(deep.d, deep.o, deep.p, deep.entries.P, 'S1').R[T('r2')], -1);
});

test('6: cíl hladinou, „aspoň 1R“, částečný výstup a BE', () => {
  // Vstup 12, SL 5, 1R = 19, 2R = 26. High dne při signálu = 24 (potvrzení).
  const run = only([M2, CONFIRM, TEST, [11, 18, 11, 17, 5, 15], [17, 25, 16, 24, 5, 22], [24, 30, 23, 29, 5, 26]]);
  const r = S.simulate(run.d, run.o, run.p, run.entries.A, 'S1');
  assert.equal(S.levelsAbove(run.d, F + 2, run.p, 20012).dhigh, 20024);
  assert.ok(Math.abs(r.R[T('l:dhigh')] - 12 / 7) < 1e-12);
  assert.equal(r.R[T('p:1-2')], 1.5);
  // Po 1R návrat na vstup → půlka 1R, zbytek 0.
  const be = only([M2, CONFIRM, TEST, [11, 20, 11, 19, 5, 15], [19, 19, 12, 13, 5, 15], [13, 40, 13, 39, 5, 30]]);
  const b = S.simulate(be.d, be.o, be.p, be.entries.A, 'S1');
  assert.equal(b.R[T('p:1-2')], 0.5); assert.equal(b.how[T('p:1-2')], 'be');
  // Svíčka dojde na 1R i zpět na vstup → pořadí neznáme → zbytek na BE.
  const same = only([M2, CONFIRM, TEST, [11, 20, 11, 19, 5, 15], [19, 40, 18, 39, 5, 22]]);
  assert.equal(S.simulate(same.d, same.o, same.p, same.entries.A, 'S1').R[T('p:1-2')], 0.5);
  // Bez 1R rovnou SL → −1, ne −0,5.
  const sl = only([M2, CONFIRM, TEST, [11, 13, 4, 5, 5, 8]]);
  assert.equal(S.simulate(sl.d, sl.o, sl.p, sl.entries.A, 'S1').R[T('p:1-2')], -1);
  for (const k of ['vpoc30', 'hvn', 'vah30', 'dvpoc', 'dvah', 'vwap', 'dhigh']) {
    const a = r.R[T('l:' + k)], m = r.R[T('m:' + k)];
    if (!Number.isNaN(a) && r.how[T('l:' + k)] === 'target') assert.ok(m >= a, k);
  }
});

test('9: den bez delty v okně je vyřazený a vypsaný s důvodem; starý soubor také', () => {
  const holes = marketDay([M2, CONFIRM, TEST], { day: '2026-11-11' });
  for (let i = F; i < F + 6; i++) { holes.bars[i].delta = null; holes.bars[i].vpoc = null; }   // 6 z 90 = 6,7 %
  const old = { ...marketDay([M2, CONFIRM, TEST], { day: '2026-11-12' }), v: 1 };
  const short = marketDay([M2, CONFIRM, TEST], { day: '2026-11-13', count: 40 });
  const r = E.prepareDays([marketDay([M2, CONFIRM, TEST]), holes, old, short], P());
  assert.deepEqual(r.days.map(x => x.d.day), ['2026-11-10']);
  assert.deepEqual(r.excluded.map(x => [x.day, x.reason]), [
    ['2026-11-11', 'bez delty 6 z 90 svíček v okně'], ['2026-11-12', 'bez delty a VPOC (starší soubor)'], ['2026-11-13', 'v okně jen 40 z 90 svíček']]);
  // 4 z 90 (4,4 %) projde.
  const few = marketDay([M2, CONFIRM, TEST]);
  for (let i = F + 10; i < F + 14; i++) { few.bars[i].delta = null; few.bars[i].vpoc = null; }
  assert.equal(E.prepareDays([few], P()).days.length, 1);
});

test('okno: pevný čas Berlín × podle otevření RTH v týdnu s posunem letního času', () => {
  const t = (day, over) => { const w = D.windowOf(day, P(over)); return [D.berlin(w.from).slice(11), D.berlin(w.to).slice(11)]; };
  assert.deepEqual(t('2026-11-10'), ['15:30', '17:00']);
  assert.deepEqual(t('2026-10-28', { window: 'open' }), ['14:30', '16:00']);   // Evropa už zimní, USA ještě letní
  assert.deepEqual(t('2026-10-28'), ['15:30', '17:00']);
  assert.deepEqual(t('2026-07-01', { window: 'rth' }), ['15:30', '22:00']);
});

// ------------------------------------------------------------- vyhodnocení

// Řádky s vymyšleným výsledkem: r(i, di) → R pro všechny vstupy / SL / cíle.
function fakeRows(days, perDay, r, ctxOf = () => ({})) {
  const rows = [];
  for (let di = 0; di < days; di++) for (let k = 0; k < perDay; k++) {
    const i = rows.length, ctx = Object.fromEntries(E.DIMS.map(x => [x.key, null]));
    Object.assign(ctx, ctxOf(i, di));
    const day = new Date(Date.UTC(2026, 0, 5 + di)).toISOString().slice(0, 10);
    const R = Float64Array.from(S.TARGETS, (_, t) => r(i, di, t, ctx));
    const sim = { R, how: [], mfeR: 1, maeR: 0.5, both: false, risk: 8 };
    rows.push({ di, day, side: 'long', m2At: String(k), testAt: String(k), testT: di * 1e6 + k, ctx, entries: Object.fromEntries(S.ENTRIES.map(e => [e.key, { at: '15:40', price: 1, kind: 'limit', filled: true }])), sim: S.ENTRIES.map(() => S.STOPS.map(() => sim)) });
  }
  return rows;
}

test('7: výběr a ověření bez překryvu, pod 30 obchodů ve výběru se nic neřadí, ověření pořadí nemění', () => {
  const rnd = E.seeded(1), p = P({ perms: 20 });
  const rows = fakeRows(40, 2, () => (rnd() < 0.6 ? 2 : -1), i => ({ side: i % 2, testNo: i % 3 }));
  const split = E.splitAt(40, 60);
  assert.equal(split, 24);
  const res = E.search(rows, split, 40, p);
  assert.equal(res.inRows + res.outRows, 80);
  assert.ok(res.top.length);
  for (const c of res.top) assert.ok(c.is.n >= 30 && c.is.days <= 24 && c.oos.days <= 16);
  // Přepsané ověření nezmění výběr ani pořadí.
  const other = rows.map(x => (x.di < split ? x : { ...x, sim: x.sim.map(a => a.map(b => ({ ...b, R: b.R.map(() => -1) }))) }));
  const again = E.search(other, split, 40, p);
  const ids = x => x.top.map(c => [c.e, c.s, c.t, JSON.stringify(c.conds), c.boot]);
  assert.deepEqual(ids(again), ids(res));
  assert.ok(again.top.every(c => c.label === 'chance'));
  // 14 dnů × 2 = 28 < 30 → nic.
  assert.equal(E.search(rows.filter(r => r.di < 14), 14, 14, p).top.length, 0);
});

test('8: na náhodných datech nic „nedrží“; skutečný rozdíl projde', () => {
  const p = P({ perms: 60 });
  let holds = 0;
  for (const seed of [3, 4, 5, 6]) {
    const rnd = E.seeded(seed);
    const rows = fakeRows(100, 4, () => { const x = rnd(); return x < 1 / 3 ? 2 : -1; }, () => ({ side: Math.floor(rnd() * 2), zoneType: Math.floor(rnd() * 3), testNo: Math.floor(rnd() * 3), weekday: Math.floor(rnd() * 5), height: Math.floor(rnd() * 3) }));
    const res = E.search(rows, 60, 100, p);
    assert.ok(res.tested > 100 && res.threshold > 0);
    holds += res.top.filter(c => c.label === 'holds').length;
  }
  assert.equal(holds, 0);
  const rnd = E.seeded(9);
  const real = fakeRows(100, 4, (_i, _d, _t, c) => (rnd() < (c.zoneType === 1 ? 0.65 : 0.3) ? 2 : -1), () => ({ zoneType: Math.floor(rnd() * 3), side: Math.floor(rnd() * 2) }));
  const res = E.search(real, 60, 100, p);
  assert.equal(res.top[0].label, 'holds');
  assert.ok(res.top[0].conds.some(([k, v]) => k === 'zoneType' && v === 1));
});

test('vstup P nesmí mít podmínku z testovací svíčky (tu v okamžiku naplnění nezná)', () => {
  const rnd = E.seeded(2);
  const rows = fakeRows(60, 3, (_i, _d, _t, c) => (c.testDelta ? 2 : -1), () => ({ testDelta: rnd() < 0.5 ? 1 : 0, side: rnd() < 0.5 ? 1 : 0 }));
  const testDims = E.DIMS.filter(x => x.test).map(x => x.key);
  const res = E.search(rows, 36, 60, P({ perms: 20 }));
  assert.ok(res.top.some(c => c.conds.some(([k]) => testDims.includes(k))));
  assert.ok(res.top.filter(c => c.e === 'P').every(c => c.conds.every(([k]) => !testDims.includes(k))));
});

test('celý běh: pokrytí, výskyty s časy, odpovědi, citlivost a CSV', () => {
  const files = [];
  for (let i = 0; i < 12; i++) files.push(marketDay([M2, CONFIRM, TEST, [11, 20, 11, 19, 5, 15], [19, 30, 18, 29, 5, 25]], { day: `2026-11-${String(9 + i + (i > 4 ? 2 : 0) + (i > 9 ? 2 : 0)).padStart(2, '0')}`, rest: 29 }));
  const res = E.run(files, { perms: 20, feeUsd: 0 });
  assert.equal(res.coverage.days, 12);
  assert.equal(res.stats.occurrences, res.occurrences.length);
  const o = res.occurrences.find(x => x.side === 'long');
  assert.deepEqual([o.m2At, o.confirmAt, o.testAt, o.entries.A.at, o.entries.A.price], ['15:31', '15:32', '15:33', '15:33', px(12)]);
  assert.deepEqual([o.m2Low, o.m2High], [px(6), px(12)]);
  assert.equal(res.top.length, 0, 'pod 30 obchodů se neřadí');
  assert.equal(res.sensitivity.length, 16);
  assert.ok(res.answers.entries.find(x => x.key === 'A').all.n >= 12);
  const csv = E.occurrencesCsv(res).split('\r\n');
  assert.equal(csv.length, res.occurrences.length + 2);
  assert.equal(csv[0].split(';').length, csv[1].split(';').length);
  assert.ok(E.constellationsCsv(res).startsWith('\uFEFFPořadí;'));
  JSON.stringify(res);
});

test('pohledy: ukládají se jen odchylky parametrů a podpis ověřeného detektoru; změna detektoru ověření ruší', () => {
  const V = require('../app/views.js');
  const key = PR.detectorKey({});
  const saved = V.sanitizeViews({ retest: { params: { K: 8, root: 'es', feeUsd: 'x', junk: 1 }, verified: key, trades: [1] } });
  assert.deepEqual(saved.retest, { params: { K: 8 }, verified: key });
  assert.equal(V.sanitizeViews({ retest: { params: {} } }).retest, undefined);
  assert.notEqual(PR.detectorKey({ K: 8 }), key);
  assert.equal(PR.detectorKey({ slipTicks: 2 }), key);
  assert.deepEqual(V.sanitizeViews(V.forJournalChange(saved)).retest, saved.retest);
});

test('lib/market: dny podle kořene, podpis se změní s daty, cizí soubory se přeskočí', () => {
  const MK = require('../lib/market.js'), path = require('path');
  const tree = { market: ['ES', 'x y', 'NQ'], ES: ['2026-11-11.json', '2026-11-10.json', 'index.json', '2026-11-12.json.tmp'], NQ: [] };
  const fs = { existsSync: () => true, readdirSync: d => tree[path.basename(d)], statSync: f => ({ isDirectory: () => true, size: f.length, mtimeMs: 5 }) };
  const list = MK.listMarket(fs, path.join('X', 'ai'));
  assert.deepEqual(list.map(r => [r.root, r.days.map(d => d.day)]), [['ES', ['2026-11-10', '2026-11-11']]]);
  const sig = MK.signature(list[0].days);
  assert.notEqual(MK.signature([list[0].days[0], { ...list[0].days[1], mtime: 6 }]), sig);
  assert.deepEqual(MK.listMarket({ existsSync: () => false }, 'X'), []);
});

test('obrazovka: vykreslí se bez dat i s výsledkem, bez zakázaných slov, štítek detektoru podle ověření', () => {
  globalThis.window = globalThis;
  for (const f of ['labels', 'glossary', 'overview', 'ui-common', 'ui-retest']) require(`../app/${f}.js`);
  const scr = window.LabScreens.retest, FORBIDDEN = /doporuč|nastav si|optimáln|vyhýbej|undefined|NaN/i;
  scr._state.plan = { roots: [], files: 0 };
  assert.match(scr.render({ views: {} }), /Historie trhu/);
  const files = [];
  for (let i = 0; i < 40; i++) { const d = new Date(Date.UTC(2026, 5, 1 + i)); if (d.getUTCDay() % 6) files.push(marketDay([M2, CONFIRM, TEST, [11, 20, 11, 19, 5, 15], i % 3 ? [19, 30, 18, 29, 5, 25] : [19, 19, 2, 3, -5, 9]], { day: d.toISOString().slice(0, 10), rest: 40 })); }
  const res = E.run(files, { perms: 20, minN: 10, K: 3 });
  assert.ok(res.top.length);
  Object.assign(scr._state, { result: res, key: 'k', paramsKey: 'k', plan: { files: 28, roots: [{ root: 'ES', days: 28, from: '2026-06-01', to: '2026-07-10' }] } });
  for (const selected of [0, -1]) {
    scr._state.selected = selected;
    const html = scr.render({ views: {} });
    assert.equal(FORBIDDEN.test(html), false, (html.match(FORBIDDEN) || [])[0]);
    assert.match(html, /detektor neověřen/);
  }
  assert.match(scr.render({ views: { retest: { verified: res.detectorKey } } }), /detektor ověřen/);
  assert.equal(scr.answerList(res).length, 4);
  assert.match(scr.sidebar({}), /data-rt-param="m2Mode"/);
  // Výsledek bez jediného výskytu se také vykreslí.
  scr._state.result = E.run([marketDay([[0, 1, 0, 1, 5, 0]])], { perms: 20 });
  assert.equal(FORBIDDEN.test(scr.render({ views: {} })), false);
});

// ------------------------------------------------------------- nálezy nezávislé kontroly

test('kontrola: P se SL pod testovací svíčkou se nepočítá (low svíčky v okamžiku plnění nezná)', () => {
  const x = only([M2, CONFIRM, [22, 22, 3, 8, 10, 9], [8, 40, 8, 39, 5, 20]]);
  assert.ok(S.simulate(x.d, x.o, x.p, x.entries.P, 'S1'));
  assert.equal(S.simulate(x.d, x.o, x.p, x.entries.P, 'S3'), null);
});

test('kontrola: po částečném výstupu otevření pod vstupem zhorší druhou půlku; skluz na SL', () => {
  const x = only([M2, CONFIRM, TEST, [12, 20, 13, 19, 5, 15], [4, 6, 3, 5, -5, 4]]);
  const at = (p, k) => S.simulate(x.d, x.o, p, x.entries.A, 'S1').R[T(k)];
  assert.ok(Math.abs(at(x.p, 'p:1-2') - (7 - 8) / 2 / 7) < 1e-12);
  const sl = only([M2, CONFIRM, TEST, [11, 13, 4, 5, 5, 8]]);
  assert.equal(S.simulate(sl.d, sl.o, P({ slSlipTicks: 7 }), sl.entries.A, 'S1').R[T('r2')], -2);
});

test('kontrola: chybějící profil půlhodiny uvnitř okna se doplní z minut', () => {
  const p = P(), bars = [M2, CONFIRM, TEST];
  while (bars.length < 60) bars.push([100, 100, 100, 100, 0, 100, 500]);
  const file = marketDay(bars, { rest: 100 });
  const later = new Date(Date.parse(file.bars30m[1].t) + 60 * 60000).toISOString();
  file.bars30m.push({ t: later, vpoc: [px(100)], profile: [[px(100), 10]] });   // 16:00–16:30 profil má, 15:30–16:00 ne
  assert.equal(D.stateAt(prep(file, p), F + 60, p).day.vpoc, 20100);
});

test('kontrola: VA při shodě objemů stejná pro long i short', () => {
  const p = P(), tie = [[0, 10], [1, 40], [2, 40], [3, 10]];
  const d = prep(marketDay([M2, CONFIRM, TEST], { halves: [tie, tie] }), p);
  const a = D.stateAt(d, F, p).day, b = D.stateAt(D.mirror(d), F, p).day;
  assert.deepEqual([b.vpoc, b.vah, b.val], [-a.vpoc, -a.val, -a.vah]);
});

test('kontrola: včerejšek jen předchozí pracovní den', () => {
  const mk = day => marketDay([M2, CONFIRM, TEST], { day });
  const prevOf = days => E.prepareDays(days.map(mk), P()).days.map(x => x.bg.prev && x.bg.prev.day);
  assert.deepEqual(prevOf(['2026-11-09', '2026-11-11']), [null, null]);
  assert.deepEqual(prevOf(['2026-11-13', '2026-11-16', '2026-11-17']), [null, '2026-11-13', '2026-11-16']);
});

test('kontrola: CSV konstelací nepíše cíl jako čas, podpis detektoru zná instrument, vyhlazení je liché', () => {
  const rnd = E.seeded(5), p = P({ perms: 20 });
  const res = E.search(fakeRows(40, 2, () => (rnd() < 0.6 ? 2 : -1)), 24, 40, p);
  const csv = E.constellationsCsv({ top: res.top.map(c => ({ ...c, t: 'r1.5', text: [] })) });
  assert.match(csv, /;1,5R;/);
  assert.equal(/;1:\d/.test(csv), false);
  assert.notEqual(PR.detectorKey({ root: 'NQ' }), PR.detectorKey({}));
  assert.equal(PR.clean({ hvnSmooth: 4 }).hvnSmooth, 5);
});

test('kontrola: změna parametru během běhu → výsledek je označený jako z předchozího nastavení', async () => {
  const scr = window.LabScreens.retest, st = scr._state, res = st.result;
  let finish;
  const views = { retest: { params: { K: 5 } } };
  const api = { views, setView: (k, v) => { views[k] = v; }, render: () => {} };
  window.labAPI = { retestPlan: async q => ({ ok: true, key: 'K' + q.K, roots: [], files: 1, result: null }), retestRun: () => new Promise(r => { finish = r; }) };
  scr.onClick({ target: { closest: () => ({ dataset: { rt: 'run' } }) } }, api);
  scr.onChange({ target: { dataset: { rtParam: 'K' }, value: '8' } }, api);
  finish({ ok: true, key: 'K5', result: res });
  await new Promise(r => setTimeout(r, 10));
  assert.match(scr.render({ views }), /je z předchozího běhu/);
  delete window.labAPI;
});

// ------------------------------------------------------------- 0.5.206: zóny minulých dnů, odhad profilu, graf

test('zóny minulých dnů: VA / VPOC / HVN dne a nedotčené VPOC 30M; dotčené dalším dnem vypadnou', () => {
  const p = P();
  // Den 1: dvě půlhodiny s profilem kolem 0 a kolem 40 (VPOC 30M 40 zůstane nedotčený, svíčky ho nepřekročí).
  const y = marketDay([M2, CONFIRM, TEST], { day: '2026-11-09', halves: [[[0, 50], [1, 400], [2, 50]], [[39, 50], [40, 400], [41, 50]]] });
  const L = D.dayLevels(y, p);
  const vpoc30 = file => D.dayLevels(file, p).zones.filter(z => z.type === 'pVPOC30').map(z => z.lo);
  assert.deepEqual(vpoc30(y), [20001, 20040]);
  const y2 = marketDay([M2, CONFIRM, TEST, [2, 2, 0, 1, 0, 1]], { day: '2026-11-09', halves: [[[0, 50], [1, 400], [2, 50]], [[39, 50], [40, 400], [41, 50]]] });
  assert.deepEqual(vpoc30(y2), [20040], 'VPOC 30M, na který den později sáhl, nezůstane');
  assert.ok(L.zones.some(z => z.type === 'pVA') && L.zones.some(z => z.type === 'pVPOC') && L.zones.some(z => z.type === 'pHVN'));
  // Řetěz: zóna předvčerejška, které se včerejšek dotkl, vypadne.
  const z = { type: 'pVPOC30', lo: 100, hi: 100, strength: 1 };
  const old = { day: '2026-11-06', h: Int32Array.of(110), l: Int32Array.of(105), zones: [z] };
  const hit = { day: '2026-11-09', h: Int32Array.of(101), l: Int32Array.of(95), zones: [] };
  const miss = { day: '2026-11-09', h: Int32Array.of(99), l: Int32Array.of(95), zones: [] };
  assert.equal(D.priorZones([hit, old]).length, 0);
  assert.deepEqual(D.priorZones([miss, old]).map(x => [x.type, x.age, x.from]), [['pVPOC30', 2, '2026-11-06']]);
});

test('zóny minulých dnů: jen předchozí pracovní dny bez díry a se stejným kontraktem; short je zrcadlo', () => {
  const mk = (day, contract) => marketDay([M2, CONFIRM, TEST], { day, contract });
  const prior = (files, over) => E.prepareDays(files, P(over)).days.map(x => x.d.prior.length);
  const [a] = prior([mk('2026-11-10')]);
  assert.equal(a, 0);
  const [, b] = prior([mk('2026-11-09'), mk('2026-11-10')]);
  assert.ok(b > 0);
  assert.deepEqual(prior([mk('2026-11-06'), mk('2026-11-10')]), [0, 0]);                 // chybí pondělí → nic
  assert.deepEqual(prior([mk('2026-11-09', 'ES 09-26'), mk('2026-11-10')]), [0, 0]);     // jiný kontrakt
  assert.deepEqual(prior([mk('2026-11-09'), mk('2026-11-10')], { prevDays: 0 }), [0, 0]);
  const d = E.prepareDays([mk('2026-11-09'), mk('2026-11-10')], P()).days[1].d, m = D.mirror(d);
  assert.deepEqual(m.prior.map(z => [z.lo, z.hi]), d.prior.map(z => [-z.hi, -z.lo]));
  assert.notEqual(PR.detectorKey({ prevDays: 1 }), PR.detectorKey({}));
});

test('odhad profilu: chybějící půlhodina před oknem den nevyřadí do limitu, nad ním ano', () => {
  const f = marketDay([M2, CONFIRM, TEST], { halves: [ZONE_A, ZONE_A, ZONE_A, ZONE_A] });
  f.bars30m.splice(1, 1);   // 1 ze 4 půlhodin = 25 % objemu se odhadne
  assert.equal(D.prepareDay(f, P()).ok, true);
  const r = D.prepareDay(f, P({ maxEstPct: 20 }));
  assert.equal(r.ok, false);
  assert.match(r.reason, /z 25 % odhadnutý/);
});

test('výskyt nese časy a zóny pro graf; obchod v detailu odkazuje na výskyt', () => {
  const r = E.run([marketDay([M2, CONFIRM, TEST])], { perms: 20, minN: 5 });
  const o = r.occurrences[0];
  assert.equal(o.idx, 0);
  assert.ok(o.t.m2 < o.t.confirm && o.t.confirm < o.t.test && o.t.test <= o.t.end);
  assert.ok(o.zonesAll.length >= 1 && o.zonesAll[0].type === o.zone.type);
  assert.ok(r.base.detail.trades.every(t => r.occurrences[t.occ].day === t.day));
  assert.match(E.occurrencesCsv(r), /;(VA 30M|VPOC 30M|HVN);0;/);
});

test('kontrola 0.5.206: useknutý den přeruší řetěz, svátek ne; odhad profilu do začátku okna; citlivost přepočítá zóny', () => {
  const mk = day => marketDay([M2, CONFIRM, TEST], { day });
  const cut = { ...mk('2026-11-09'), sessionBegin: '2026-11-09T13:00:00.000Z', sessionEnd: '2026-11-09T15:30:00.000Z' };
  assert.ok(D.dayLevels(cut, P()));   // 150 svíček na 150 minut
  cut.bars = cut.bars.slice(0, 20);
  assert.equal(D.dayLevels(cut, P()), null);
  const prior = files => E.prepareDays(files, P()).days.map(x => x.d.prior.length);
  assert.equal(prior([mk('2026-12-24'), mk('2026-12-28')])[1] > 0, true, 'Vánoce nejsou díra');
  assert.deepEqual(prior([mk('2026-12-22'), mk('2026-12-28')]), [0, 0]);
  // Půlhodina těsně před oknem chybí → její objem se počítá jako odhad.
  const f = marketDay([M2, CONFIRM, TEST], { halves: [ZONE_A, ZONE_A, ZONE_A, ZONE_A] });
  f.bars30m.pop();
  assert.match(D.prepareDay(f, P({ maxEstPct: 20 })).reason, /z 25 % odhadnutý/);
  const r = E.run([mk('2026-11-09'), mk('2026-11-10')], { perms: 20, minN: 5 });
  assert.ok(r.sensitivity.some(x => /HVN/.test(x.label)));
});

test('LTA úrovně: zóna LUDVIK od–do, čára ± ticky, bez high / low dne a Asie, jen kontrakt dne a verze platná při potvrzení', () => {
  const at = (hhmm) => new Date(D.zoned('2026-11-10', hhmm, 'Europe/Berlin')).toISOString();
  const lv = (name, t, extra = {}) => ({ source: extra.source || 'System/GammaEsNq.xml', instrument: extra.instrument || 'ES 12-26', root: 'ES', name, price: px(t), ...extra });
  const lta = { versions: [
    { from: at('09:00'), levels: [lv('Put Wall', 2), lv('LUDVIK', 0, { source: 'System/LUDVIK_NT8.xml', zoneLower: 3, zoneUpper: 2 }), lv('ID HIGH', 5, { source: 'System/IDYE_NT8.xml' }),
      lv('vPOC ASIE', 1), lv('L1', 3, { instrument: 'ES 03-27' }), lv('NS0', 4, { source: 'System/NS_LTL_NT8.xml' }), lv('NS0', 4, { source: 'System/NS_LTL50_NT8.xml' }), { ...lv('X', 0), root: 'NQ' }] },
    { from: at('15:45'), levels: [lv('Call Wall', 1)] }
  ] };
  const file = { ...marketDay([M2, CONFIRM, TEST]), lta };
  const p = P({ zoneSource: 'lta' });
  const d = prep(file, p);
  assert.deepEqual(d.lta[0].zones.map(z => [z.name, z.group, z.lo, z.hi]),
    [['Put Wall', 'Gamma', 20002 - 4, 20002 + 4], ['LUDVIK', 'LUDVIK', 20000 - 3, 20000 + 2], ['NS0', 'NS / LTL', 20000, 20008]]);
  const o = D.detectSide(d, p).occurrences[0];
  assert.deepEqual(o.zones.map(z => [z.type, z.name]), [['LTA', 'NS0'], ['LTA', 'Put Wall'], ['LTA', 'LUDVIK']]);   // nejblíž hraně M2; Call Wall až od 15:45
  // obojí: profil i LTA; profil: LTA se nečte vůbec.
  assert.ok(D.detectSide(prep(file, P({ zoneSource: 'both' })), P({ zoneSource: 'both' })).occurrences[0].zones.some(z => z.type === 'VA30'));
  assert.equal(prep(file, P()).lta, undefined);
  assert.match(D.prepareDay(marketDay([M2, CONFIRM, TEST]), p).noLta, /není archiv LTA/);
  // Short: zrcadlo otočí zóny.
  const m = D.mirror(d);
  assert.deepEqual([m.lta[0].zones[0].lo, m.lta[0].zones[0].hi], [-20006, -19998]);
  // Celý běh: přehled úrovní, koš skupiny, CSV.
  const r = E.run([file, { ...marketDay([M2, CONFIRM, TEST], { day: '2026-11-11' }), lta: { versions: lta.versions.map(v => ({ ...v, from: v.from.replace('11-10', '11-11') })) } }], { zoneSource: 'lta', perms: 20, minN: 5 });
  assert.ok(r.answers.lta.some(x => x.name === 'NS0' && x.all.n > 0));
  assert.ok(r.occurrences.every(x => x.ctx.ltaGroup === 'NS / LTL'));
  assert.match(E.occurrencesCsv(r), /;LTA NS0;/);
  assert.deepEqual(E.ltaOfRoot(lta, 'NQ').versions[0].levels.map(l => l.name), ['X']);
});

test('kontrola 0.5.207: den bez LTA zůstane včerejškem, verze po okně den vyřadí, prázdná verze přepíše starší, Asie podle zdroje, MES bere ES', () => {
  const at = (day, hhmm) => new Date(D.zoned(day, hhmm, 'Europe/Berlin')).toISOString();
  const lv = (name, t, extra = {}) => ({ source: 'System/GammaEsNq.xml', instrument: 'ES 12-26', root: 'ES', name, price: px(t), ...extra });
  const day = (d, versions) => ({ ...marketDay([M2, CONFIRM, TEST], { day: d }), lta: versions && { versions } });
  const p = P({ zoneSource: 'lta' });
  const r = E.prepareDays([day('2026-11-09'), day('2026-11-10', [{ from: at('2026-11-10', '18:00'), levels: [lv('Put Wall', 2)] }]),
    day('2026-11-11', [{ from: at('2026-11-11', '09:00'), levels: [lv('Put Wall', 2)] }])], p);
  assert.deepEqual(r.excluded.map(x => x.reason), ['pro den není archiv LTA úrovní', 'LTA úrovně kontraktu dne vznikly až po okně']);
  assert.equal(r.days.length, 1);
  assert.ok(r.days[0].bg.yesterday || r.days[0].bg.prevVa || Object.keys(r.days[0].bg).length);
  // Prázdná verze (jiný kontrakt) přepíše starší → žádná zóna.
  const f2 = day('2026-11-10', [{ from: at('2026-11-10', '09:00'), levels: [lv('Put Wall', 2)] }, { from: at('2026-11-10', '10:00'), levels: [lv('Put Wall', 2, { instrument: 'ES 03-27' })] }]);
  assert.equal(D.detectSide(prep(f2, p), p).occurrences.length, 0);
  // Asie vyřazená podle souboru, MES čte úrovně ES.
  const f3 = { ...day('2026-11-10', [{ from: at('2026-11-10', '09:00'), levels: [lv('ASIE MID', 2, { source: 'System/ASvPOC_NT8.xml' }), lv('Put Wall', 2)] }]), root: 'MES', instrumentFull: 'MES 12-26' };
  assert.deepEqual(prep(f3, p).lta[0].zones.map(z => z.name), ['Put Wall']);
  // Podpis detektoru v režimu profil nezávisí na LTA polích.
  assert.equal(PR.detectorKey({ ltaWidth: 8 }), PR.detectorKey({}));
  assert.notEqual(PR.detectorKey({ zoneSource: 'lta', ltaWidth: 8 }), PR.detectorKey({ zoneSource: 'lta' }));
});

test('maxZoneGap: zóna dál než N ticků pod low M2 se nepočítá (short zrcadlově)', () => {
  const f = marketDay([M2, CONFIRM, TEST]);
  const zs = (over, side) => { const p = P({ side: side || 'long', ...over }); const d = side === 'short' ? D.mirror(prep(mirrorFile(f), p)) : prep(f, p); return D.detectSide(d, p).occurrences.flatMap(o => o.zones.map(z => [z.type, z.gap])); };
  const all = zs({ maxZoneGap: 1000 });
  assert.ok(all.some(z => z[1] > 0) && all.some(z => z[1] === 0));
  const allS = zs({ maxZoneGap: 1000 }, 'short');   // VA při shodě objemů může být o tick jinde (vaOf) → short proti sobě
  for (const g of [0, 2, 4, 8]) {
    assert.deepEqual(zs({ maxZoneGap: g }), all.filter(z => z[1] <= g));
    assert.deepEqual(zs({ maxZoneGap: g }, 'short'), allS.filter(z => z[1] <= g));
  }
  assert.notEqual(PR.detectorKey({ maxZoneGap: 20 }), PR.detectorKey({}));
});

test('Market Profile: IB až po první hodině, dnešní VA a posun VA, short zrcadlově, do konstelací M2 retestu nevstupuje', () => {
  const p = P(), quiet = Array.from({ length: 60 }, (_, i) => (i === 5 ? [12, 30, 12, 12, 0, 12] : [12, 12, 12, 12, 0, 12]));
  const at = (d, b, bg) => E.contextOf(d, { test: b + 1, zone: { type: 'HVN', gap: 0 }, zones: [], hi: 1, lo: 0, pullback: 1, testNo: 1, zonesMore: 0 }, p, { ...E.dayBackground(d.sign > 0 ? d : { ...d, sign: 1 }, []), ...bg });
  const file = marketDay([...quiet, [12, 32, 12, 32, 0, 32], [12, 12, 5, 5, 0, 5], [12, 12, 12, 12, 0, 12]]), d = prep(file, p), m = D.mirror(d);
  const vaPrev = { vah: 19990, val: 19980 };
  assert.equal(at(d, F + 58).ib, 3, 'test v 60. minutě ještě není');
  assert.deepEqual([59, 60, 61].map(k => at(d, F + k).ib), [0, 1, 2]);
  assert.deepEqual([60, 61].map(k => at(m, F + k).ib), [2, 1]);
  assert.equal(at(d, F + 60).dayVa, 1);
  assert.equal(at(m, F + 60).dayVa, 2);
  assert.equal(at(d, F + 60, { vaPrev }).vaMove, 0);
  assert.equal(at(m, F + 60, { vaPrev }).vaMove, 1);
  assert.equal(at(d, F + 60, { vaPrev: { vah: 30000, val: 0 } }).vaMove, 2);
  assert.equal(at(d, F + 60).vaMove, null);
  // Svíčky po okamžiku nic nezmění; chybějící minuta první hodiny = neznámá IB.
  const cut = prep(marketDay([...quiet, [12, 32, 12, 32, 0, 32], [500, 900, 500, 900, 0, 900]]), p);
  for (const k of ['ib', 'dayVa']) assert.equal(at(cut, F + 60)[k], at(d, F + 60)[k]);
  const hole = { ...file, bars: file.bars.filter((_, i) => i !== F + 20) };
  assert.equal(at(prep(hole, p), F + 60).ib, null);
  const rows = [0, 1, 2, 3].map(i => ({ ctx: { ...Object.fromEntries(E.DIMS.map(x => [x.key, null])), ib: i % 2 } }));
  assert.equal(E.subsetsOf(rows, 1).length, 1);
});

test('posun VA: včerejšek přes svátek CME ano, díra v datech a jiný kontrakt ne', () => {
  const f = (day, contract) => marketDay([M2, CONFIRM, TEST], { day, contract });
  const va = files => E.prepareDays(files, P()).days.at(-1).bg.vaPrev;
  const y = D.dayLevels(f('2026-11-09'), P());
  assert.ok(y && y.ok, 'syntetický den musí mít zóny dne');
  assert.deepEqual(va([f('2026-11-09'), f('2026-11-10')]), { val: y.zones.find(z => z.type === 'pVA').lo, vah: y.zones.find(z => z.type === 'pVA').hi });
  assert.ok(va([f('2026-12-24'), f('2026-12-28')]));
  assert.equal(va([f('2026-11-06'), f('2026-11-10')]), null);
  assert.equal(va([f('2026-11-09', 'ES 09-26'), f('2026-11-10')]), null);
});

test('Strategy tester: M2 bez zóny se najde (needZone false), hladiny u M2 i uvnitř široké zóny, short zrcadlově', () => {
  const t0 = new Date(D.zoned('2026-11-10', '00:00', 'Europe/Berlin')).toISOString();
  const lv = (name, t, extra = {}) => ({ source: 'System/LUDVIK_NT8.xml', instrument: 'ES 12-26', root: 'ES', name, price: px(t), ...extra });
  // M2 [6, 12]: široká zóna přes M2 i potvrzení, zóna 5 ticků pod M2, zóna celá nad M2.
  const levels = [lv('široká', 10, { zoneLower: 30, zoneUpper: 30 }), lv('pod', 0, { zoneLower: 1, zoneUpper: 1 }), lv('nad', 20, { zoneLower: 2, zoneUpper: 2 })];
  const file = { ...marketDay([M2, CONFIRM, TEST]), lta: { versions: [{ from: t0, levels }] } };
  const base = P({ zoneSource: 'both', maxZoneGap: 40 }), free = { ...base, needZone: false, onlyEntry: 'A' };
  const lta = o => o.zones.filter(z => z.type === 'LTA').map(z => [z.name, z.gap]);
  const d = prep(file, free), o = D.detectSide(d, free).occurrences[0];
  assert.deepEqual(lta(o), [['široká', 0], ['pod', 5]]);
  assert.equal(o.zone, null);
  assert.ok(!lta(D.detectSide(d, base).occurrences[0]).some(z => z[0] === 'široká'), 'M2 retest beze změny: potvrzení musí zavřít nad zónou');
  // Bez jediné hladiny: tester M2 má, M2 retest ne.
  const none = { ...free, maxZoneGap: 0, prevDays: 0 }, far = { ...marketDay([M2, CONFIRM, TEST]), lta: { versions: [] } };
  const x = E.prepareDays([far], none);
  assert.equal(x.days.length, 1, 'den bez LTA se v testeru nevyřadí');
  const { rows } = E.scan(x.days, none);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].ctx.zoneType, null);
  assert.ok(rows[0].sim[0][0].R.length && rows[0].sim[1] === null, 'počítá se jen vstup A');
  // SL a cíl počítané v testeru dávají totéž co M2 retest.
  const ST = require('../app/st-core.js'), day = x.days[0].d, sim = ST.simulator({ [day.day]: day }, none);
  for (const [i, t] of S.TARGETS.entries()) for (const [j, stop] of ['S1', 'S2', 'S3'].entries()) {
    const old = rows[0].sim[0][j] ? rows[0].sim[0][j].R[i] : NaN, now = sim(rows[0], ST.clean({ stop, target: t.key }));
    assert.equal(now ? now.r : NaN, old, stop + ' ' + t.key);
  }
  assert.equal(E.prepareDays([far], base).days.length, 0);
  // Short.
  const m = D.mirror(prep({ ...mirrorFile(marketDay([M2, CONFIRM, TEST])), lta: { versions: [{ from: t0, levels: levels.map(l => ({ ...l, price: 2 * px(0) - l.price })) }] } }, free));
  assert.deepEqual(lta(D.detectSide(m, free).occurrences[0]), [['široká', 0], ['pod', 5]]);
});

// Svíčky [h, l, c] → den jen pro findM2.
const barsOf = list => ({ from: 0, to: list.length - 1, h: Int32Array.from(list, x => x[0]), l: Int32Array.from(list, x => x[1]), c: Int32Array.from(list, x => x[2]) });
const find = (list, m2Mode = 'best', from = 0) => D.findM2({ ...barsOf(list), from }, { m2Mode }).map(x => [x.m2, x.confirm]);

test('M2_Zones: ES 10. 12. 2026 dává stejné boxy jako Adamův graf (HH/LL/OB/GAP, short 18:17 až 18:27)', () => {
  // Skutečné svíčky 18:00–18:33 v ticích od 7100 (h, l, c); short = zrcadlo.
  const t = x => Math.round((x - 7100) * 4);
  const raw = [[7117, 7113.75, 7114], [7115.25, 7110.5, 7111.5], [7116, 7110, 7113], [7116, 7111.5, 7114.5], [7117, 7113.25, 7113.75], [7116, 7113.5, 7113.75], [7114.25, 7110, 7113], [7113.5, 7109.75, 7111], [7112.25, 7109.25, 7111.25], [7113, 7107.25, 7107.25]];
  const before = [[7117.25, 7113.25, 7116.25], [7117.75, 7112.5, 7117.5], [7118.25, 7115.5, 7116.5]];
  const list = [...before, ...raw].map(([h, l, c]) => [-t(l), -t(h), -t(c)]);
  assert.deepEqual(find(list), [[1, 11]], 'M2 18:17, potvrzení 18:27 po 10 svíčkách');
  assert.deepEqual(find(list, 'all')[0], [1, 11]);
});

test('M2_Zones: 50 % rozpětí, čekání bez limitu, zrušení, gap, outside, nejnižší high', () => {
  assert.deepEqual(find([[10, 0, 4], [20, 11, 18]]), [[0, 1]], 'zavření pod polovinou, barva nerozhoduje');
  assert.deepEqual(find([[10, 0, 5], [20, 11, 18]]), [], 'přesně 50 % není M2');
  assert.deepEqual(find([[10, 0, 4], [12, -5, -1], [20, 13, 18]]), [[1, 2]], 'zavření pod low M2 ji zruší');
  const slow = [[10, 0, 4], ...Array.from({ length: 12 }, () => [10, 4, 8]), [20, 11, 18]];
  assert.deepEqual(find(slow), [[0, 13]]);
  // Dva kandidáti: vyhrává nižší high, v režimu „všichni“ novější.
  const two = [[10, 0, 4], [12, 3, 5], [12, 5, 11], [12, 5, 11], [20, 13, 18]];
  assert.deepEqual([find(two), find(two, 'all')], [[[0, 4]], [[1, 4]]]);
  // 123Gap (kandidát o 2 zpět) má přednost před nižším high.
  assert.deepEqual(find([[10, 0, 4], [12, 3, 5], [12, 5, 11], [20, 13, 18]]), [[1, 3]]);
  // Čeká outside svíčka: jiný kandidát se nepotvrdí, čeká se na ni.
  const ob = [[10, 2, 9], [14, 1, 5], [9, 3, 4], [13, 9, 12], [13, 9, 12], [13, 10, 12], [20, 15, 18]];
  assert.deepEqual(find(ob), [[1, 6]]);
  assert.deepEqual(find([[10, 0, 4], [20, 11, 18]], 'best', 1), [], 'M2 před oknem se nebere');
});

test('Strategy tester: zkrácená seance se měří do svého konce, useknutý soubor vypadne dál', () => {
  const full = marketDay([M2, CONFIRM, TEST]), end = D.zoned('2026-11-10', '16:00', 'Europe/Berlin');
  const cut = { ...full, bars: full.bars.filter(b => Date.parse(b.t) <= end) };
  const free = { ...P({ zoneSource: 'both' }), needZone: false };
  assert.equal(D.prepareDay({ ...cut, sessionEnd: new Date(end).toISOString() }, free).ok, true);
  assert.equal(D.prepareDay({ ...cut, sessionEnd: new Date(D.zoned('2026-11-10', '23:00', 'Europe/Berlin')).toISOString() }, free).ok, false);
  assert.equal(D.prepareDay({ ...cut, sessionEnd: new Date(end).toISOString() }, P()).ok, false, 'M2 retest beze změny');
});

test('LVN: slabé místo mezi silnými cenami, okraje profilu ne', () => {
  const vol = [1, 1, 10, 10, 10, 3, 2, 3, 10, 10, 10, 1], prof = { base: 100, vol };
  assert.deepEqual(D.lvnZones(prof, vol, 10, 0.3).map(z => [z.lo, z.hi]), [[105, 107]]);
  assert.deepEqual(D.lvnZones(prof, vol, 10, 0.2).map(z => [z.lo, z.hi]), [[106, 106]]);
  assert.deepEqual(D.lvnZones(prof, [1, 1, 1, 10], 10, 0.5), []);
});

test('graf zón: hladiny na svých cenách, jen zapnuté druhy, obchod', () => {
  const Z = require('../app/zone-chart.js'), t0 = Date.UTC(2026, 10, 10, 14, 30), bars = [0, 1, 2, 3].map(i => [t0 + i * 60000, 100, 110, 90, 105]);
  const levels = [{ kind: 'lta:LUDVIK', type: 'LTA', group: 'LUDVIK', name: 'LUDVIK', lo: 95, hi: 97, age: 0 }, { kind: 'HVN', type: 'HVN', lo: 101, hi: 103, age: 0 }, { kind: 'lta:LUDVIK', type: 'LTA', group: 'LUDVIK', name: 'LUDVIK', lo: 500, hi: 501, age: 0 }];
  const s = Z.svg({ bars, tick: 0.25, levels, show: ['lta:LUDVIK'], trade: { side: 'long', m2Low: 95, m2High: 99, t: { m2: t0, confirm: t0 + 60000, test: t0 + 120000, end: t0 + 180000 }, entryT: t0 + 120000, entry: 100, sl: 94, target: 112 } });
  assert.match(s, /LUDVIK 95,00 – 97,00/);
  assert.doesNotMatch(s, /HVN/);
  assert.match(s, /Dalších 1 zapnutých hladin/);
  // Poloha obdélníku odpovídá cenám: stejné měřítko jako čára SL a cíle.
  const y = c => Number(new RegExp(`y1="([\\d.]+)" y2="[\\d.]+" class="zc-line ${c}"`).exec(s)[1]), per = (y('sl') - y('tg')) / 18, rect = /<rect x="[\d.]+" y="([\d.]+)" width="[\d.]+" height="([\d.]+)" class="zc-zone/.exec(s);
  assert.ok(Math.abs(Number(rect[1]) - (y('tg') + (112 - 97.125) * per)) < 0.3);
  assert.ok(Math.abs(Number(rect[2]) - 2.25 * per) < 0.3);
});

test('0.5.223: limit signální svíčky v testeru čeká jen do odchodu ceny z M2', () => {
  const S = require('../app/retest-sim.js');
  // M2 lo 10, hi 12. Test 3 zavře daleko nad VPOC → limit VPOC + 1 = 13. Svíčka 4 celá nad M2 (odchod), svíčka 5 sáhne na limit.
  const n = 8, d = { l: [], h: [], c: [], o: [], vpHi: [], v: [], delta: [], end: [], to: n - 1 };
  const bars = [[11, 14, 13], [12, 15, 14], [13, 16, 15], [11, 20, 19], [14, 22, 21], [12, 21, 15], [15, 22, 20], [16, 23, 22]];
  bars.forEach(([l, h, c], i) => { d.l.push(l); d.h.push(h); d.c.push(c); d.o.push(c); d.vpHi.push(i === 3 ? 12 : c); d.v.push(100); d.delta.push(0); d.end.push(i); });
  const o = { test: 3, lo: 10, hi: 12, sigEnd: 7, validEnd: 7 };
  const p = { limitOffset: 1, limitFill: 'touch', slipTicks: 1, signalRule: 'touch', edgeOff: 0 };
  const C = S.candidatesOf(d, o, p);
  assert.equal(C.none[0].b, 3);
  assert.equal(C.none[0].rule.unfilled, true, 'cena odešla ze M2 ve svíčce 4, pozdější dotek limitu se nepočítá');
  assert.equal(S.entriesOf ? S.candidatesOf(d, { ...o }, p).none[0].rule.price : 13, 13);
});
