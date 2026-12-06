'use strict';
// Dorovnání na deník 4.8.108 (Lab 0.5.203): swingový deník, nové klíče
// slovníků, cíl s víc typy, psychika (obchod i den), data trhu na řádcích
// hladin, nová systémová pole.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const N = require('../app/normalize.js');
const L = require('../app/labels.js');
const DG = require('../app/diagnosis.js');
const { trade } = require('./helpers/records.js');

const ROOT = path.join(__dirname, '..');

// ------------------------------------------------------------- swing deník

test('swing: CFD_SWING z manifestu i z hlavičky exportu = nepodporováno', () => {
  assert.equal(N.isSwingJournal({ journalType: 'CFD_SWING' }, null), true);
  assert.equal(N.isSwingJournal(null, { journalType: 'CFD_SWING', trades: [] }), true);
  assert.equal(N.isSwingJournal({ journalType: 'FUTURES_INTRADAY' }, { trades: [] }), false);
  assert.equal(N.isSwingJournal({}, {}), false);
  assert.equal(N.isSwingJournal(null, null), false);
  assert.match(N.SWING_NOTE, /Swingový deník — v Labu zatím nepodporováno/);
});

test('swing: okno ho nenormalizuje, výchozí volba ho přeskočí, main nese journalType', () => {
  const ui = fs.readFileSync(path.join(ROOT, 'app/ui.js'), 'utf8');
  assert.ok(/N\.isSwingJournal\(meta, res\.json\)/.test(ui), 'loadJournal kontroluje swing před normalizací');
  assert.ok(ui.indexOf('N.isSwingJournal(meta, res.json)') < ui.indexOf('N.normalizeExport(res.json)'));
  assert.ok(/list\.find\(j => !N\.isSwingJournal\(j\)\)/.test(ui), 'výchozí deník není swing');
  assert.ok(ui.includes('N.SWING_NOTE'), 'obrazovka ukáže hlášku');
  const main = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
  assert.ok(/journalType: types\.get\(id\)/.test(main), 'výpis deníků nese typ z manifestu');
});

// ------------------------------------------------------------- slovníky

test('slovníky 4.8.108: VPOC 30M aktuální, psychika 1–8, nové popisky', () => {
  assert.equal(L.isKnownField('nearLevels', 'VPOC_30M_CURRENT'), true);
  assert.equal(L.isKnownField('entryLevels', 'VPOC_30M_CURRENT'), true);
  assert.equal(L.labelOfField('nearLevels', 'VPOC_30M_CURRENT'), 'VPOC 30M aktuální');
  assert.equal(L.labelOf('ENTRY_LEVEL', 'HOD_LOD'), 'High / Low dne');
  assert.equal(L.labelOf('TARGET_LEVEL', 'HOD_LOD'), 'High / Low dne');
  assert.equal(L.labelOfField('trendHtf', 'DOWN'), 'Short / Dolů');
  for (const f of ['psychBefore', 'psychDuring', 'psychAfter']) assert.equal(L.isKnownField(f, '4'), true);
  assert.equal(L.labelOfField('psychBefore', '1'), '1 – nejhorší');
  assert.equal(L.labelOfField('psychAfter', '8'), '8 – nejlepší');
  assert.equal(L.isKnownField('psychBefore', '9'), false);
  assert.equal(L.isKnownField('skippedReason', 'TOO_LATE'), true);
});

test('taxonomy s vlastními číselníky a vypnutím (4.8.106) nespadne a nic nepřidá', () => {
  const j = L.applyJournalTaxonomy({
    __userGroups: [{ name: 'USER_X', label: 'Moje', cardinality: 'single' }],
    TREND: { enabled: false },
    ENTRY_LEVEL: { custom: { CUSTOM_A: 'Moje hladina' }, enabled: true }
  });
  assert.equal(j.__userGroups, undefined);
  assert.equal(L.labelOfField('entryLevels', 'CUSTOM_A'), 'Moje hladina');
  L.applyJournalTaxonomy(null);
});

// ------------------------------------------------------------- normalizace

test('cíl s víc typy: type = první, types celé, neznámé z obou, úplnost podle types', () => {
  const r = N.normalizeRecord(trade({ targetLevel1: { type: 'VAH', types: ['VAH', 'XX_UNKNOWN'], price: '7830' } }));
  assert.deepEqual(r.targetLevel1, { type: 'VAH', types: ['VAH', 'XX_UNKNOWN'], price: 7830 });
  assert.ok(r.unknownKeys.some(u => u.field === 'targetLevel1' && u.key === 'XX_UNKNOWN'));
  assert.ok(!r.missingContext.includes('targetLevel1'));
  // Prázdné types = chybí typ (jako missingContextKeys v deníku 4.8.100).
  const empty = N.normalizeRecord(trade({ targetLevel1: { type: '', types: [], price: '7830' } }));
  assert.ok(empty.missingContext.includes('targetLevel1'));
  // Starý tvar bez types.
  assert.deepEqual(N.normalizeRecord(trade({ targetLevel1: { type: 'VAH', price: '7830' } })).targetLevel1.types, ['VAH']);
});

test('nová pole obchodu: psychika v průběhu / po, sekundární setup, důvod vynechání', () => {
  const r = N.normalizeRecord(trade({ psychDuring: '3', psychAfter: '7', setupCode2: 'M2_OF', skippedReason: 'TOO_LATE', skippedReasonNote: 'pozdě' }));
  assert.equal(r.psychDuring, '3');
  assert.equal(r.psychAfter, '7');
  assert.equal(r.setupCode2, 'M2_OF');
  assert.equal(r.skippedReason, 'TOO_LATE');
  assert.equal(r.skippedReasonNote, 'pozdě');
  assert.deepEqual(r.unknownKeys, []);
});

test('data trhu na řádcích hladin: source a testStateAuto se přenesou, ruční řádek je nemá', () => {
  const r = N.normalizeRecord(trade({
    nearLevels: [
      { level: 'VPOC_30M_CURRENT', price: '7803', testState: 'UNTESTED', testStateAuto: true, source: 'snapshot' },
      { level: 'VAH', price: '7810', testState: 'TESTED', source: 'lta' },
      { level: 'VAL', price: '7790', source: 'cokoli' }
    ]
  }));
  const [a, b, c] = r.nearLevels;
  assert.equal(a.source, 'snapshot');
  assert.equal(a.testStateAuto, true);
  assert.equal(b.source, 'lta');
  assert.equal(b.testStateAuto, false);
  assert.equal(c.source, null);
  assert.deepEqual(r.unknownKeys, []);
});

test('systémová pole 4.8.97–4.8.102 nejsou kontext', () => {
  for (const k of ['imageAfterCount', 'marketSnapshot', 'marketLevelsApplied', 'ltaMeta', 'exitExecutionId', 'signalBarOffset', 'customContext']) {
    assert.ok(N.SYSTEM_FIELDS.has(k), k);
  }
});

test('psychika dne z dayNotes[date].psych; bez deníku nevyplněno', () => {
  const recs = N.normalizeRecords([trade({ date: '2026-08-05' }), trade({ date: '2026-08-06' })], {
    '2026-08-05': { psych: { before: '2', during: '5', after: 'x' } }
  });
  assert.deepEqual(recs[0].dayPsych, { before: '2', during: '5', after: null });
  assert.deepEqual(recs[1].dayPsych, { before: null, during: null, after: null });
  assert.deepEqual(N.normalizeRecord(trade()).dayPsych, { before: null, during: null, after: null });
});

// ------------------------------------------------------------- Diagnóza

test('Diagnóza: psychika dne před seancí – koše 1–3 / 4–5 / 6–8, nevyplněno zvlášť', () => {
  const comp = DG.COMPARISONS.find(c => c.key === 'psychDayBefore');
  assert.ok(comp, 'srovnání existuje');
  assert.equal(comp.when, 'day');
  const raws = [
    trade({ date: '2026-08-05' }), trade({ date: '2026-08-05' }),
    trade({ date: '2026-08-06' }), trade({ date: '2026-08-07' })
  ];
  const recs = N.normalizeRecords(raws, {
    '2026-08-05': { psych: { before: '2' } },
    '2026-08-06': { psych: { before: '7' } }
  });
  const res = DG.computeDiagnosis(recs, {});
  const groups = res.comparisons.find(c => c.key === 'psychDayBefore').groups;
  const n = key => (groups.find(g => g.key === key) || { n: 0 }).n;
  assert.equal(n('1-3'), 2);
  assert.equal(n('6-8'), 1);
  const unknown = groups.find(g => g.kind === 'unknown');
  assert.ok(unknown && unknown.n === 1, 'den bez psychiky = nevyplněno');
});
