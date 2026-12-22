'use strict';
// Signál z podmínek (0.5.217): kandidáti výskytu (row.c), výběr podle kde / vzor / VPOC / delta, předvolby, migrace.

const test = require('node:test');
const assert = require('node:assert/strict');
const ST = require('../app/st-core.js');

const MIN = 60000, T0 = Date.UTC(2026, 10, 2, 14, 30);
const tab = { u: { arr: Int32Array.from([0, 90, 92]) }, ix: Uint16Array.from([0]), up: Int32Array.from([0, 0, 0, 0, 0, 0, 0]) };
const en = (b, p, kind = 'market') => ({ fill: b, t: T0 + (b + 1) * MIN, p, price: p / 4, kind, filled: true, bars: 0 });
// Kandidát = statistiky signální svíčky b a vstupy.
const cand = (b, o = {}) => ({ b, t: T0 + b * MIN, close: 100, poc: 2, delta: 40, prev: -10, vol: 200, vm: 100, dm: 20, tab, rule: en(b, 400), market: en(b, 401), stop: en(b + 1, 402, 'stop'), ...o });
function row(c, extra = {}) {
  return { idx: 0, di: 0, day: '2026-11-02', side: 'long', testNo: 1, t: { m2: T0 - 10 * MIN, test: T0 + 5 * MIN }, lv: ST.packLv([]), known: [], prior: [], ctx: {}, c: { T: 5, lo: 396, tl: 395, none: [], ib: [], ibc: [], edge: null, ...c }, ...extra };
}
const base = ST.clean({ filters: [] }).sp;
const v = sp => ({ ...base, ...sp });

test('podmínky: VPOC, delta ve směru / otočení / proti, velikost v % objemu, kontraktech a násobku mediánu, objem', () => {
  const c = cand(5);
  assert.equal(ST.condOk(c, v({ closePoc: 2 })), true);
  assert.equal(ST.condOk(c, v({ closePoc: 3 })), false);
  assert.equal(ST.condOk({ ...c, poc: null }, v({ closePoc: 1 })), false, 'neznámý VPOC neprojde');
  assert.equal(ST.condOk({ ...c, poc: null }, v({ closePoc: 0 })), true, '0 = nehlídá');
  assert.equal(ST.condOk(c, v({ delta: 'with' })), true);
  assert.equal(ST.condOk(c, v({ delta: 'against' })), false);
  assert.equal(ST.condOk(c, v({ delta: 'flip' })), true);
  assert.equal(ST.condOk({ ...c, prev: 5 }, v({ delta: 'flip' })), false, 'otočení potřebuje předchozí deltu proti');
  assert.equal(ST.condOk(c, v({ delta: 'with', deltaUnit: 'pct', deltaMin: 20 })), true, '40 z 200 = 20 %');
  assert.equal(ST.condOk(c, v({ delta: 'with', deltaUnit: 'pct', deltaMin: 21 })), false);
  assert.equal(ST.condOk(c, v({ delta: 'with', deltaUnit: 'abs', deltaMin: 40 })), true);
  assert.equal(ST.condOk(c, v({ delta: 'with', deltaUnit: 'med', deltaMin: 2.5 })), false, '40 / 20 = 2×');
  assert.equal(ST.condOk(c, v({ volK: 2 })), true);
  assert.equal(ST.condOk(c, v({ volK: 2.1 })), false);
});

test('kde hledat: jen testovací, testovací jinak další, jen další (když testovací podmínky splní, signál není)', () => {
  const T = cand(5, { poc: 0 }), L = cand(7), C = { none: [T, L] };
  const pick = (sp, list = C) => ST.signalRow(row(list), v(sp));
  assert.equal(pick({ where: 'test' }), null);
  assert.equal(pick({ where: 'after' }).en.t, L.rule.t);
  assert.equal(pick({ where: 'later' }).en.t, L.rule.t);
  const C2 = { none: [cand(5), L] };
  assert.equal(pick({ where: 'test' }, C2).en.t, C2.none[0].rule.t);
  assert.equal(pick({ where: 'later' }, C2), null, 'testovací splnila = žádný pozdější signál');
  assert.equal(pick({ where: 'after', fill: 'market' }, C2).en.price, C2.none[0].market.price);
  assert.equal(pick({ where: 'after', testMax: 1 }, C2) !== null, true);
  assert.equal(ST.signalRow(row(C2, { testNo: 3 }), v({ testMax: 2 })), null);
});

test('Break IB stopem, se zavřením a limit na hranu M2; řádek dědí výskyt a nese vstup', () => {
  const ib = cand(6), ibc = cand(7), edge = { ...en(5, 397, 'limit'), beforeClose: true, tab };
  const r = row({ ib: [ib], ibc: [ibc], edge });
  const s = ST.signalRow(r, v({ where: 'after', pattern: 'ib' }));
  assert.deepEqual([s.en.kind, s.en.price, s.x.price, s.x.m2, s.day, s.ctx], ['stop', ib.stop.price, 402, 396, r.day, r.ctx]);
  assert.equal(ST.signalRow(r, v({ where: 'after', pattern: 'ibc' })).en.price, ibc.rule.price);
  const p = ST.signalRow(r, v({ pattern: 'edge', closePoc: 9, delta: 'against' }));
  assert.deepEqual([p.en.kind, p.x.beforeClose, p.sig.t], ['limit', true, edge.t - MIN], 'limit na hranu podmínky order flow nehlídá');
  assert.deepEqual([...s.x.under], [0, 90, 92], 'hladiny pod vstupem z tabulky svíčky');
  assert.equal(ST.signalRow(row({ edge: { ...edge, filled: false } }), v({ pattern: 'edge' })), null, 'nenaplněný limit');
});

test('předvolby a aktivní parametry; uložená delta bez jednotky = kontrakty; nové nastavení má obchodní hodiny 15:30–17:00', () => {
  assert.deepEqual(ST.PRESETS.map(x => x.key), ['A', 'B', 'C', 'D', 'DS', 'E', 'P', 'K']);
  assert.equal(ST.presetOf(base).key, 'A');
  assert.equal(ST.presetOf(v({ pattern: 'edge', closePoc: 5 })).key, 'P');
  assert.equal(ST.presetOf(v({ closePoc: 3 })), undefined);
  assert.equal(ST.spActive(v({ pattern: 'ib' }), 'fill'), false);
  assert.equal(ST.spActive(v({ delta: 'any' }), 'deltaMin'), false);
  assert.equal(ST.spActive(v({ pattern: 'edge' }), 'closePoc'), false);
  assert.equal(ST.clean({ sp: { delta: 'with', deltaMin: 30 } }).sp.deltaUnit, 'abs');
  assert.equal(ST.clean({ sp: { delta: 'with', deltaMin: 30, deltaUnit: 'pct' } }).sp.deltaUnit, 'pct');
  assert.deepEqual(ST.clean({}).filters.map(x => [x.type, x.from, x.to, x.on]), [['time', '15:30', '17:00', true]]);
  assert.deepEqual(ST.clean({ filters: [] }).filters, []);
  // Skrytý parametr se rozsahem nezkouší.
  const c = ST.clean({ sp: { pattern: 'ib', fill: 'market', delta: 'any', deltaMin: { from: 0, to: 30, step: 10 } } });
  assert.equal(ST.combos(c).dims.length, 0, 'rozsah u nepoužité velikosti delty se nezkouší');
});

test('rozpad podle vstupu: řádek na předvolbu se signály, zvýrazněná ta nastavená, výsledek nese vstup obchodu', () => {
  const rows = Array.from({ length: 40 }, (_, i) => ({ ...row({ none: [cand(5, { poc: i % 2 ? 0 : 2 }), cand(7)], ib: [cand(6)] }), idx: i, di: i, day: '2026-11-' + String(2 + (i % 25)).padStart(2, '0') }));
  const o = { dayCount: 40, split: 24, tick: 0.25, seed: 7, simulate: () => ({ r: 1, risk: 3 }) };
  const ema = { ends: new Float64Array(0), ema: new Float64Array(0) };
  const res = ST.run(rows, ema, { filters: [], by: 'entry' }, o);
  assert.equal(res.ok, true);
  assert.equal(res.preset, 'A');
  assert.equal(res.stats.all.n, 20);
  const by = Object.fromEntries(res.breakdown.rows.map(x => [x.label.split(':')[0], x]));
  assert.equal(by.A.used, 20);
  assert.deepEqual(res.breakdown.rows.filter(x => x.current).map(x => x.label[0]), ['A']);
  assert.equal(by.B.stats.all.n, 20, 'jen další svíčka, když testovací nesplnila');
  assert.ok(by['Break IB'].use.sp.pattern === 'ib');
  assert.deepEqual([res.trades[0].kind, res.trades[0].t], ['market', rows[0].c.none[0].rule.t]);
  assert.ok(res.detail && res.detail.weeks.length >= 1);
});

test('kontrola 0.5.217: testovací svíčka mimo pravidlo signální svíčky jen pro vstup A; „jen další“ u Break IB hlídá testovací svíčku', () => {
  const T = cand(5, { tOnly: true }), L = cand(7);
  assert.equal(ST.signalRow(row({ none: [T, L] }), v({ where: 'test' })).en.t, T.rule.t);
  assert.equal(ST.signalRow(row({ none: [T, L] }), v({ where: 'after' })).en.t, L.rule.t);
  const ib = cand(8);
  assert.equal(ST.signalRow(row({ none: [cand(5)], ib: [ib] }), v({ where: 'later', pattern: 'ib' })), null);
  assert.equal(ST.signalRow(row({ none: [cand(5, { poc: 0 })], ib: [ib] }), v({ where: 'later', pattern: 'ib' })).en.t, ib.stop.t);
});

test('KULDA: 1. obchod cíl tr1, pak jen opačný směr s cílem tr2, konec po SL a po dayMax, M2 potvrzená od 15:30, signál v otevřeném obchodu se přeskočí', () => {
  // Výsledek podle cíle a řádku: how a at (svíčka výstupu) určuje fixní tabulka; tr = cíl v R.
  const plan = {};
  const sim = (r, cfg) => { const p = plan[r.idx]; const hit = p.hit <= cfg.ex.tr; return { r: hit ? cfg.ex.tr : -1, risk: 2, how: hit ? 'target' : 'sl', at: p.at }; };
  const conf = h => Date.UTC(2026, 10, 2, h - 1, 0); // zima: Berlín = UTC + 1
  const mk = (idx, side, fill, at, hit, confH = 16, day = '2026-11-02') => {
    plan[idx] = { at, hit };
    const r = row({ edge: { fill, t: T0 + fill * MIN, p: 400, price: 100, kind: 'limit', filled: true, bars: 0, tab } }, { idx, di: day === '2026-11-02' ? 0 : 1, day, side, t: { m2: conf(confH) - 5 * MIN, confirm: conf(confH), test: T0 } });
    return r;
  };
  const rows = [
    mk(0, 'short', 10, 14, 1),        // 1. obchod: short, cíl 1R dosažen
    mk(1, 'short', 20, 25, 1),        // stejný směr → přeskočit
    mk(2, 'long', 12, 13, 1),         // během otevřeného obchodu → přeskočit
    mk(3, 'long', 30, 40, 2),         // 2. obchod: long, cíl 2R dosažen
    mk(4, 'long', 45, 46, 2, 15),     // M2 potvrzená 15:00 → nebere se
    mk(5, 'short', 50, 55, 9),        // 3. obchod: SL → konec dne
    mk(6, 'long', 60, 70, 1),         // po SL už nic
    mk(7, 'long', 5, 9, 1, 16, '2026-11-03'), mk(8, 'short', 10, 12, 1, 16, '2026-11-03'), mk(9, 'long', 13, 14, 1, 16, '2026-11-03'), mk(10, 'short', 15, 16, 1, 16, '2026-11-03')
  ];
  const ema = { ends: new Float64Array(0), ema: new Float64Array(0) };
  const res = ST.run(rows, ema, { filters: [], sp: { pattern: 'edge' }, ex: { day: 'kulda' } }, { dayCount: 2, split: 1, tick: 0.25, seed: 7, simulate: sim });
  assert.equal(res.preset, 'K');
  assert.deepEqual(res.trades.map(t => [t.idx, t.r, t.how]), [[0, 1, 'target'], [3, 2, 'target'], [5, -1, 'sl'], [7, 1, 'target'], [8, 2, 'target'], [9, 2, 'target']], 'druhý den končí po 3 obchodech');
  assert.equal(ST.exitActive(ST.clean({ ex: { day: 'kulda' } }), 'tr'), false);
  assert.equal(ST.presetOf(ST.clean({ sp: { pattern: 'edge' } }).sp, ST.clean({}).ex).key, 'P');
});

test('vstup nejdál od hrany M2 a signál nejpozději N svíček po testu (Adam 22. 12.: vstup musí být na testu M2)', () => {
  // M2 lo 396, výška 4 → hrana 400. Testovací svíčka 5 nesplní VPOC, svíčka 9 (4 po testu) ano a limit je 5 ticků nad M2.
  const far = cand(9, { rule: en(9, 405, 'limit') }), test5 = cand(5, { poc: 0, rule: en(5, 402) });
  const r = row({ none: [test5, far], hi: 400 });
  assert.equal(ST.signalRow(r, v({ where: 'after', entryMax: 4 })), null, '5 ticků za hranou > 4');
  assert.equal(ST.signalRow(r, v({ where: 'after', entryMax: 5 })).x.price, 405);
  assert.equal(ST.signalRow(r, v({ where: 'after', entryMax: 0 })).x.price, 405, '0 = nehlídá');
  assert.equal(ST.signalRow(r, v({ where: 'after', entryMax: 0, sigBars: 3 })), null, 'signál 4 svíčky po testu');
  assert.equal(ST.signalRow(r, v({ where: 'after', entryMax: 0, sigBars: 4 })).x.price, 405);
  assert.equal(ST.signalRow(row({ none: [cand(5, { rule: en(5, 399) })], hi: 400 }), v({ entryMax: 1 })).x.price, 399, 'vstup uvnitř M2 projde vždy');
  assert.equal(ST.spActive(v({ where: 'test' }), 'sigBars'), false);
});

test('0.5.223: signál ze svíček jen na 1. testu M2, testMax jen pro limit na hranu', () => {
  assert.equal(ST.clean({}).sp.testMax, 1);
  const c = cand(5);
  assert.equal(ST.signalRow(row({ none: [c] }, { testNo: 2 }), v({ testMax: 10 })), null, 'druhý test se nikdy nebere');
  assert.ok(ST.signalRow(row({ none: [c] }, { testNo: 1 }), v({ testMax: 10 })));
  assert.equal(ST.spActive(v({}), 'testMax'), false);
  assert.equal(ST.spActive(v({ pattern: 'edge' }), 'testMax'), true);
  assert.equal(ST.PRESETS.find(x => x.key === 'K').sp.testMax, 10);
});
