'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const N = require('../app/normalize.js');

test('ceny ze stringů jsou čísla, staré číselné zůstávají', () => {
  const a = N.normalizeRecord({ entryPrice: '7554', exitPrice: '7550.5', slPrice: 7563 });
  assert.equal(a.entryPrice, 7554);
  assert.equal(a.exitPrice, 7550.5);
  assert.equal(a.slPrice, 7563);
  const b = N.normalizeRecord({ entryPrice: 7748.75, plannedEntryPrice: '7803,5' });
  assert.equal(b.entryPrice, 7748.75);
  assert.equal(b.plannedEntryPrice, 7803.5);
});

test('nula zůstává nulou, prázdné je null', () => {
  const r = N.normalizeRecord({ postExitFavorableTicks: 0, maxAdverseTicks: 0, maeTicks: '', mfeTicks: null, slTicks: 'x' });
  assert.equal(r.postExitFavorableTicks, 0);
  assert.equal(r.maxAdverseTicks, 0);
  assert.equal(r.maeTicks, null);
  assert.equal(r.mfeTicks, null);
  assert.equal(r.slTicks, null);
  assert.equal(r.observedMinutes, null, 'chybějící pole je null');
});

test('R se znaménkem: stoploss záporné, target kladné', () => {
  const sl = N.normalizeRecord({ result: 'stoploss', rMultiple: 1, exitTicks: -12 });
  assert.equal(sl.rSigned, -1);
  const tg = N.normalizeRecord({ result: 'target', rMultiple: 1.9, exitTicks: 19 });
  assert.equal(tg.rSigned, 1.9);
});

test('R u BE: exitTicks > 0 a pnlRaw < 0 (komise) ⇒ kladné R a ziskový podle ticků', () => {
  const be = N.normalizeRecord({ result: 'breakeven', rMultiple: 0.14, exitTicks: 1, pnlRaw: -1.3 });
  assert.equal(be.rSigned, 0.14);
  assert.equal(be.isProfitable, true);
});

test('R bez rMultiple nebo exitTicks je null; exitTicks 0 dává 0', () => {
  assert.equal(N.normalizeRecord({ rMultiple: null, exitTicks: 10 }).rSigned, null);
  assert.equal(N.normalizeRecord({ rMultiple: 1 }).rSigned, null);
  assert.equal(N.normalizeRecord({ rMultiple: 1, exitTicks: 0 }).rSigned, 0);
  assert.equal(N.normalizeRecord({ exitTicks: 0 }).isProfitable, false);
  assert.equal(N.normalizeRecord({}).isProfitable, null);
});

test('R: kdyby deník uložil rMultiple se znaménkem, výsledek je stejný', () => {
  assert.equal(N.normalizeRecord({ rMultiple: -1, exitTicks: -12 }).rSigned, -1);
});

// Základ řádku hladiny v blízkosti; geometrie a převod starého tvaru mají vlastní testy (normalize-context).
const core = rows => rows.map(({ level, price, ticksFromEntry, legacySide, fromEntry }) => ({ level, price, ticksFromEntry, legacySide, fromEntry }));

test('hladiny v blízkosti: starý tvar (klíče, srTarget / srStopLoss) i nový (nearLevels) → jeden seznam řádků', () => {
  const old = N.normalizeRecord({ srTarget: ['VPOC_1M', 'NONE'], srStopLoss: [] });
  assert.deepEqual(core(old.nearLevels), [{ level: 'VPOC_1M', price: null, ticksFromEntry: null, legacySide: 'TG', fromEntry: null }]);

  const neu = N.normalizeRecord({ instrument: 'ES', side: 'short', entryPrice: '7756.25', nearLevels: [{ level: 'VWAP', price: '7750.75' }, { level: 'VAH', price: null, ticksFromEntry: 8, legacySide: 'SL' }] });
  assert.deepEqual(core(neu.nearLevels), [
    { level: 'VWAP', price: 7750.75, ticksFromEntry: null, legacySide: null, fromEntry: 22 },
    { level: 'VAH', price: null, ticksFromEntry: 8, legacySide: 'SL', fromEntry: -8 }
  ]);
});

test('vzdálenost hladiny: z ceny jen se známým tickem a vstupem, z ticků jen u řádku ze starých dat', () => {
  const both = N.normalizeRecord({ instrument: 'ES', side: 'long', entryPrice: 7800, nearLevels: [{ level: 'VAL', price: 7805, ticksFromEntry: 21 }] });
  assert.deepEqual([both.nearLevels[0].fromEntry, both.nearLevels[0].ticksFromEntry], [20, null], 'řádek s cenou ticky nenese – rozhoduje cena');
  const unknownTick = N.normalizeRecord({ instrument: 'XYZ', side: 'long', entryPrice: 7800, nearLevels: [{ level: 'VAL', price: 7805 }] });
  assert.equal(unknownTick.nearLevels[0].fromEntry, null, 'bez velikosti ticku se nic neodhaduje');
  const noEntry = N.normalizeRecord({ instrument: 'ES', side: 'long', plannedEntryPrice: 7800, nearLevels: [{ level: 'VAL', price: 7805 }] });
  assert.equal(noEntry.nearLevels[0].fromEntry, null, 'jako v deníku: jen skutečný vstup');
});

test('stav hladin: none / present / unknown se nikdy neslijí – unknown není none', () => {
  const st = raw => N.normalizeRecord(raw).nearLevelsState;
  assert.equal(st({ nearLevelsNone: true, nearLevels: [] }), 'none');
  assert.equal(st({ srTargetNone: true, srStopLossNone: true }), 'none');
  assert.equal(st({ srTarget: ['NONE', 'NONE'], srStopLoss: [{ level: 'NONE', price: null, ticksFromEntry: null }] }), 'none');
  assert.equal(st({ nearLevels: [{ level: 'VAL', price: 1 }] }), 'present');
  assert.equal(st({ srTarget: ['NONE', 'VAL'] }), 'present');
  assert.equal(st({ nearLevels: [] }), 'unknown');
  assert.equal(st({}), 'unknown');
  assert.equal(st({ nearLevelsNone: false, nearLevels: [] }), 'unknown');
  assert.equal(st({ srStopLossNone: true }), 'unknown', 'jedna strana „žádná" nestačí');
  assert.equal(N.normalizeRecord({ entryLevels: ['NONE'] }).entryLevelsState, 'none');
  assert.equal(N.normalizeRecord({ ofConfirm: [] }).ofConfirmState, 'unknown');
});

test('MFE/MAE: původ nt8 / manual / derived; do *Measured jde jen naměřené', () => {
  const nt8 = N.normalizeRecord({ mfeTicks: 24, mfeTicksSource: 'nt8', maeTicks: 6, maeTicksSource: 'nt8' });
  assert.deepEqual(nt8.mfe, { ticks: 24, tier: 'nt8' });
  assert.equal(nt8.mfeMeasured, 24);
  assert.equal(nt8.maeMeasured, 6);
  const manual = N.normalizeRecord({ mfeTicks: 10, maeTicks: 0 });
  assert.equal(manual.mfe.tier, 'manual');
  assert.equal(manual.maeMeasured, 0, 'nula je měření');
  const derived = N.normalizeRecord({ result: 'target', exitTicks: 24, mfeTicks: 24, mfeTicksDerived: true, maeTicks: 12, maeTicksDerived: true });
  assert.deepEqual(derived.mfe, { ticks: 24, tier: 'derived' });
  assert.equal(derived.mfeMeasured, null);
  assert.equal(derived.maeMeasured, null);
  const missing = N.normalizeRecord({});
  assert.deepEqual(missing.mfe, { ticks: null, tier: null });
});

test('maxFavorable/maxAdverse z naměřeného: dopočtené MFE se nepoužije, pohyb po výstupu ano', () => {
  const r = N.normalizeRecord({ result: 'target', exitTicks: 24, mfeTicks: 24, mfeTicksDerived: true, postExitFavorableTicks: 21, maeTicks: 6, maeTicksSource: 'nt8', postExitAdverseTicks: 40 });
  assert.equal(r.maxFavorableMeasured, 45, 'exit 24 + po výstupu 21');
  assert.equal(r.maxAdverseMeasured, 16, '40 − 24');
  assert.equal(r.slSweepAdverse, 6, 'u targetu rozhoduje MAE během obchodu');
  const onlyDerived = N.normalizeRecord({ result: 'target', exitTicks: 24, mfeTicks: 24, mfeTicksDerived: true });
  assert.equal(onlyDerived.maxFavorableMeasured, null, 'dopočtené MFE samo nic nenaměřilo');
});

test('maximum bez průběhu během obchodu je neznámé, ne 0', () => {
  // vítěz bez naměřeného MAE: pohyb proti po výstupu (10 − 24 < 0) nesmí udělat „0 proti"
  const w = N.normalizeRecord({ result: 'target', exitTicks: 24, postExitAdverseTicks: 10, postExitFavorableTicks: 5 });
  assert.equal(w.maxAdverseMeasured, null);
  assert.equal(w.maxFavorableMeasured, 29, 'u targetu je výstup fakt, pokračování zapsané');
  // stopnutý bez naměřeného MFE: maximum ve směru během obchodu neznáme
  const s = N.normalizeRecord({ result: 'stoploss', exitTicks: -8, postExitFavorableTicks: 30 });
  assert.equal(s.maxFavorableMeasured, null);
  const s2 = N.normalizeRecord({ result: 'stoploss', exitTicks: -8, mfeTicks: 3, mfeTicksSource: 'nt8', postExitFavorableTicks: 30 });
  assert.equal(s2.maxFavorableMeasured, 22);
});

test('stopnutý obchod: protipohyb za stopkou jen ze zapsaného pohybu po výstupu', () => {
  const seen = N.normalizeRecord({ result: 'stoploss', exitTicks: -8, slTicks: 8, maeTicks: 8, maeTicksDerived: true, postExitAdverseTicks: 4 });
  assert.equal(seen.maeMeasured, null);
  assert.equal(seen.maxAdverseMeasured, 12);
  assert.equal(seen.adverseObservedAfterExit, true);
  assert.equal(seen.slSweepAdverse, 12);
  const unseen = N.normalizeRecord({ result: 'stoploss', exitTicks: -8, slTicks: 8 });
  assert.equal(unseen.maxAdverseMeasured, 8, 'výstup na SL je fakt exekuce');
  assert.equal(unseen.adverseObservedAfterExit, false);
});

test('plánovaný cíl: MANUAL_EXIT ani cena převzatá z výstupu nejsou plán', () => {
  const pt = raw => N.normalizeRecord(raw).plannedTarget;
  assert.deepEqual(pt({ targetLevel1: { type: 'VAL', price: '7744.75' } }), { type: 'VAL', price: 7744.75 });
  assert.equal(pt({ targetLevel1: { type: 'MANUAL_EXIT', price: 7744.75 } }), null);
  assert.equal(pt({ targetLevel1: { type: 'MANUAL_EXIT', price: 7744.75 }, targetLevel1PriceDerived: true }), null);
  assert.equal(pt({ targetLevel1: { type: 'LIQUIDITY', price: 7744.75 }, targetLevel1PriceDerived: true }), null);
  assert.deepEqual(pt({ targetLevel1: { type: 'VAH', price: null } }), { type: 'VAH', price: null });
  assert.equal(pt({}), null);
  const r = N.normalizeRecord({ instrument: 'ES', entryPrice: '7800', targetLevel1: { type: 'VAL', price: 7806 }, plannedRMultiple: 2 });
  assert.equal(r.plannedTargetTicks, 24);
  assert.equal(r.plannedRMultiple, 2);
});

test('missingContext: stejná definice jako missingContextKeys v deníku', () => {
  const full = {
    setupCode: 'M2_OF', fillStatus: 'FILLED', trend: 'LONG', trendHtf: 'UP', grade: 'A', entryLevels: ['M2_EDGE'], nearLevels: [{ level: 'VAL', price: 1 }], ofConfirm: ['NONE'], targetLevel1: { type: 'VAL', price: 7806 },
    slPrice: 7797, mfeTicks: 24, mfeTicksDerived: true, maeTicks: 0, postExitFavorableTicks: 0, postExitAdverseTicks: 3
  };
  assert.deepEqual(N.normalizeRecord(full).missingContext, [], 'nula i dopočtená hodnota jsou vyplněné');
  assert.deepEqual(N.normalizeRecord({ ...full, nearLevels: [], setupCode: '', targetLevel1: { type: 'VAL', price: null } }).missingContext, ['setupCode', 'nearLevels', 'targetLevel1']);
  assert.deepEqual(N.normalizeRecord({ ...full, fillStatus: 'NO_FILL', mfeTicks: null, slPrice: '' }).missingContext, [], 'u nenaplněného se průběh nekontroluje');
  assert.deepEqual(N.normalizeRecord({ recordType: 'SETUP_ONLY' }).missingContext, []);
});

test('neznámé klíče: sbírají se, nic se neskrývá ani nepřepisuje', () => {
  const r = N.normalizeRecord({ setupCode: 'MY_SETUP', srStopLoss: [{ level: 'GONE', price: 1, ticksFromEntry: null }], entryLevels: ['VWAP_DEV'], targetLevel1: { type: 'VAL', price: 1 } });
  assert.deepEqual(r.unknownKeys, [{ field: 'setupCode', key: 'MY_SETUP' }, { field: 'nearLevels', key: 'GONE' }]);
  assert.equal(r.setupCode, 'MY_SETUP');
  assert.equal(r.nearLevels[0].level, 'GONE');
});

test('příznaky původu hodnoty nejsou systémová pole', () => {
  for (const key of ['mfeTicksSource', 'maeTicksSource', 'mfeTicksDerived', 'maeTicksDerived', 'slDerived', 'targetLevel1PriceDerived']) {
    assert.equal(N.SYSTEM_FIELDS.has(key), false, key);
  }
});

test('hladiny v blízkosti: chybějící nebo nesmyslné pole → prázdný seznam', () => {
  assert.deepEqual(N.normalizeRecord({}).nearLevels, []);
  assert.deepEqual(N.normalizeRecord({ nearLevels: 'VAH' }).nearLevels, []);
  assert.deepEqual(N.normalizeRecord({ nearLevels: [null, '', {}, { level: 3 }] }).nearLevels, []);
  assert.deepEqual(N.normalizeRecord({ srTarget: 'VAH' }).nearLevels, []);
  assert.deepEqual(N.normalizeRecord({ srTarget: [null, '', {}] }).nearLevels, []);
});

test('wouldSkipLive: chybí ⇒ live-eligible; true ⇒ ne', () => {
  const missing = N.normalizeRecord({ result: 'target' });
  assert.equal(missing.isLiveEligible, true);
  assert.equal(missing.hasWouldSkipLiveField, false);
  const skip = N.normalizeRecord({ wouldSkipLive: true, wouldSkipReason: 'jen měření' });
  assert.equal(skip.isLiveEligible, false);
  assert.equal(skip.wouldSkipReason, 'jen měření');
  assert.equal(skip.hasWouldSkipLiveField, true);
  assert.equal(N.normalizeRecord({ wouldSkipLive: false }).isLiveEligible, true);
});

test('SETUP_ONLY ⇒ isTrade false; bez recordType ⇒ TRADE', () => {
  const s = N.normalizeRecord({ recordType: 'SETUP_ONLY', fillStatus: 'NO_FILL' });
  assert.equal(s.isTrade, false);
  assert.equal(s.isSetupOnly, true);
  const t = N.normalizeRecord({ result: 'target' });
  assert.equal(t.isTrade, true);
  assert.equal(t.isSetupOnly, false);
});

// Deník 4.7.3: nenaplněná limitka / vynechaný setup uložený jako celý obchod
// s výstupem a P/L = „co by to udělalo". Hypotetický výsledek, ne exekuce.
const hypo = over => N.normalizeRecord({
  result: 'target', entryPrice: '7800', exitPrice: '7806', exitTicks: 24, rMultiple: 2, pnlRaw: 588.48, ...over
});

test('hypotetický obchod: NO_FILL a MISSED ⇒ noFill, SKIPPED ⇒ skipped', () => {
  for (const [fillStatus, group] of [['NO_FILL', 'noFill'], ['MISSED', 'noFill'], ['SKIPPED', 'skipped']]) {
    const r = hypo({ fillStatus });
    assert.equal(r.hypotheticalGroup, group, fillStatus);
    assert.equal(r.isHypothetical, true, fillStatus);
    assert.equal(r.isTrade, true, `${fillStatus}: pořád TRADE (žádný recordType)`);
    assert.equal(r.isExecuted, false, fillStatus);
    assert.equal(r.pnlRaw, 588.48, `${fillStatus}: P/L se nezahodí, jen se neplete s exekucí`);
    assert.equal(r.rSigned, 2);
  }
});

test('hypotetický obchod: FILLED a prázdný fillStatus = skutečná exekuce', () => {
  for (const fillStatus of ['FILLED', '', null, undefined]) {
    const r = hypo({ fillStatus });
    assert.equal(r.hypotheticalGroup, null, String(fillStatus));
    assert.equal(r.isHypothetical, false);
    assert.equal(r.isExecuted, true);
  }
});

test('hypotetický obchod: isLiveEligible se nemění – „naživo bych nevzal" je jiná skupina', () => {
  assert.equal(hypo({ fillStatus: 'NO_FILL' }).isLiveEligible, true);
  const both = hypo({ fillStatus: 'SKIPPED', wouldSkipLive: true });
  assert.equal(both.isLiveEligible, false);
  assert.equal(both.hypotheticalGroup, 'skipped');
});

test('SETUP_ONLY s NO_FILL / SKIPPED zůstává setupem, ne hypotetickým obchodem', () => {
  for (const fillStatus of ['NO_FILL', 'MISSED', 'SKIPPED']) {
    const s = N.normalizeRecord({ recordType: 'SETUP_ONLY', fillStatus });
    assert.equal(s.isSetupOnly, true);
    assert.equal(s.isTrade, false);
    assert.equal(s.hypotheticalGroup, null);
    assert.equal(s.isHypothetical, false);
    assert.equal(s.isExecuted, false);
  }
});

test('inPerformance: hypotetické a „naživo bych nevzal" mimo, každá skupina se zapíná zvlášť', () => {
  const filled = hypo({ fillStatus: 'FILLED' });
  const noFill = hypo({ fillStatus: 'NO_FILL' });
  const missed = hypo({ fillStatus: 'MISSED' });
  const skipped = hypo({ fillStatus: 'SKIPPED' });
  const skipLive = hypo({ fillStatus: 'FILLED', wouldSkipLive: true });
  const setupRec = N.normalizeRecord({ recordType: 'SETUP_ONLY', fillStatus: 'NO_FILL' });
  const inPerf = opts => [filled, noFill, missed, skipped, skipLive, setupRec].map(r => N.inPerformance(r, opts));
  assert.deepEqual(inPerf(), [true, false, false, false, false, false]);
  assert.deepEqual(inPerf({ includeNoFill: true }), [true, true, true, false, false, false]);
  assert.deepEqual(inPerf({ includeSkipped: true }), [true, false, false, true, false, false]);
  assert.deepEqual(inPerf({ includeSkipLive: true }), [true, false, false, false, true, false],
    'přepínač „naživo bych nevzal" nevrátí hypotetické');
  assert.deepEqual(inPerf({ includeSkipLive: true, includeNoFill: true, includeSkipped: true }), [true, true, true, true, true, false],
    'SETUP_ONLY nikdy');
  const bothFlags = hypo({ fillStatus: 'SKIPPED', wouldSkipLive: true });
  assert.equal(N.inPerformance(bothFlags, { includeSkipped: true }), false, 'v obou skupinách ⇒ musí být zapnuté obě');
  assert.equal(N.inPerformance(bothFlags, { includeSkipped: true, includeSkipLive: true }), true);
});

test('legacyPointsConvention se převezme jako isLegacy', () => {
  assert.equal(N.normalizeRecord({ legacyPointsConvention: true }).isLegacy, true);
  assert.equal(N.normalizeRecord({}).isLegacy, false);
});

test('prázdné řetězce v textových polích jsou null', () => {
  const r = N.normalizeRecord({ setupCode: '', fillStatus: '', trend: '  ', side: 'long' });
  assert.equal(r.setupCode, null);
  assert.equal(r.fillStatus, null);
  assert.equal(r.trend, null);
  assert.equal(r.side, 'long');
});

test('targetLevel: typ a cena, prázdný objekt ⇒ null', () => {
  assert.deepEqual(N.normalizeRecord({ targetLevel1: { type: 'VAL', price: '7744.75' } }).targetLevel1, { type: 'VAL', types: ['VAL'], price: 7744.75 });
  assert.deepEqual(N.normalizeRecord({ targetLevel1: { type: 'MANUAL_EXIT', price: null } }).targetLevel1, { type: 'MANUAL_EXIT', types: ['MANUAL_EXIT'], price: null });
  assert.equal(N.normalizeRecord({ targetLevel1: { type: null, price: null } }).targetLevel1, null);
  assert.equal(N.normalizeRecord({}).targetLevel2, null);
});

test('entryMinutes z času vstupu', () => {
  assert.equal(N.normalizeRecord({ entryTime: '15:30' }).entryMinutes, 930);
  assert.equal(N.normalizeRecord({ entryTime: '09:05:30' }).entryMinutes, 545.5);
  assert.equal(N.normalizeRecord({ entryTime: '' }).entryMinutes, null);
});

test('isEmpty: 0 a false nejsou prázdné, [] a prázdný objekt ano', () => {
  assert.equal(N.isEmpty(0), false);
  assert.equal(N.isEmpty(false), false);
  assert.equal(N.isEmpty(''), true);
  assert.equal(N.isEmpty('  '), true);
  assert.equal(N.isEmpty([]), true);
  assert.equal(N.isEmpty(['NONE']), false);
  assert.equal(N.isEmpty({ type: null, price: null }), true);
  assert.equal(N.isEmpty({ type: 'VAL', price: null }), false);
  assert.equal(N.isEmpty(null), true);
});

test('filled: vyplněnost surových polí bez systémových', () => {
  const r = N.normalizeRecord({ id: 'x', createdAt: 1, setupCode: '', maeTicks: 0, targetLevel1: { type: null, price: null }, entryLevels: ['M2_EDGE'] });
  assert.deepEqual(r.filled, { setupCode: false, maeTicks: true, targetLevel1: false, entryLevels: true });
});

test('normalizeExport: celý soubor', () => {
  const e = N.normalizeExport({ journalId: 'journal_1', updatedAt: '2026-09-29T15:13:55Z', trades: [{ id: 'a' }, { id: 'b', recordType: 'SETUP_ONLY' }], dayNotes: { '2026-09-01': { notes: 'x' } } });
  assert.equal(e.journalId, 'journal_1');
  assert.equal(e.records.length, 2);
  assert.equal(e.records[1].isSetupOnly, true);
  assert.equal(e.dayNotes['2026-09-01'].notes, 'x');
  assert.deepEqual(N.normalizeExport(null).records, []);
});

test('normalizeExport: vlastní volby z taxonomie deníku nejsou neznámé klíče', () => {
  const L = require('../app/labels.js');
  const trade = {
    id: 'a',
    targetLevel1: { type: 'CUSTOM_FIX_RRR', price: '7700' },
    nearLevels: [{ level: 'CUSTOM_LVN_DAY', price: '7710' }],
    entryLevels: ['VAH', 'GONE']
  };
  const taxonomy = {
    ENTRY_LEVEL: { custom: { CUSTOM_LVN_DAY: 'LVN Day' }, labels: { VAH: 'Horní hrana VA', GONE: 'x' }, hidden: ['VWAP_DEV'] },
    SR_TARGET: { hidden: ['IB_EDGE'] },
    TARGET_LEVEL: { custom: { CUSTOM_FIX_RRR: 'Fix RRR', 'bad key': 'x' } }
  };

  const e = N.normalizeExport({ journalId: 'j', taxonomy, trades: [trade] });
  // GONE není nikde – přejmenování ho platným klíčem neudělá.
  assert.deepEqual(e.records[0].unknownKeys, [{ field: 'entryLevels', key: 'GONE' }]);
  assert.equal(L.labelOfField('targetLevel1', 'CUSTOM_FIX_RRR'), 'Fix RRR');
  assert.equal(L.labelOfField('nearLevels', 'CUSTOM_LVN_DAY'), 'LVN Day', 'ENTRY_LEVEL platí i pro hladiny v blízkosti (NEAR_LEVEL bere volby z ENTRY_LEVEL)');
  assert.equal(L.labelOfField('entryLevels', 'VAH'), 'Horní hrana VA');
  assert.equal(L.labelOfField('entryLevels', 'GONE'), 'GONE');
  assert.equal(L.isKnown('TARGET_LEVEL', 'bad key'), false);

  // Další deník bez taxonomie (starší export) overlay vyčistí.
  const old = N.normalizeExport({ journalId: 'k', trades: [trade] });
  assert.deepEqual(old.records[0].unknownKeys.map(u => u.key), ['GONE', 'CUSTOM_LVN_DAY', 'CUSTOM_FIX_RRR']);
  assert.equal(L.labelOfField('targetLevel1', 'CUSTOM_FIX_RRR'), 'CUSTOM_FIX_RRR');
  assert.equal(L.labelOfField('entryLevels', 'VAH'), 'VAH');
});
