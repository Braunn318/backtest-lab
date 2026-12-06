'use strict';
// Srozumitelnost Diagnózy – oprava „dopadu" (docs/ZADANI_LAB_SROZUMITELNOST.md, testy §5).
// Test 7 (kontrolní čísla) je tests/control-numbers.test.js – běží nad reálným exportem (LAB_FIXTURE).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const H = require('../app/health.js');
const V = require('../app/views.js');
const L = require('../app/labels.js');
const DG = require('../app/diagnosis.js');
const G = require('../app/glossary.js');
const { trade, stop, normAll, many } = require('./helpers/records.js');

globalThis.window = globalThis;
require('../app/units.js');
require('../app/overview.js');
require('../app/ui-common.js');
require('../app/ui-summary.js');
require('../app/ui-diagnosis.js');

const APP = path.join(__dirname, '..', 'app');
const day = d => `2026-09-${String(d).padStart(2, '0')}`;
let dayNo = 0;
// Jeden obchod za den (pořadí v dni skupiny nemíchá); target / stop podle znaménka.
function pnlTrade(pnl, type, over = {}) {
  dayNo = dayNo % 28 + 1;
  const make = pnl >= 0 ? trade : stop;
  return make({ pnlRaw: pnl, date: day(dayNo), entryTime: '15:00', targetLevel1: type ? { type, price: '7810' } : null, ...over });
}

// Fixtura ze zpětné vazby (§0, test 1): „Cíl Fix 1:1" 26 obchodů +340 $, ostatní typy 8 obchodů
// +1 238 $, z toho dva velké zisky. Čísla ze zadání (+164,3 a +142,3) by součet 1 238 $ z 8 obchodů
// dát nemohla a nebyla by ani nad polovinou – fixtura proto nese dva skutečně velké obchody.
function feedbackFixture() {
  dayNo = 0;
  L.applyJournalTaxonomy({ TARGET_LEVEL: { custom: { CUSTOM_FIX_1_1: 'Fix 1:1' } } });
  return normAll([
    ...many(12, () => pnlTrade(60, 'CUSTOM_FIX_1_1')),
    ...many(10, () => pnlTrade(-30, 'CUSTOM_FIX_1_1')),
    ...many(4, () => pnlTrade(-20, 'CUSTOM_FIX_1_1')),
    pnlTrade(650, 'LIQUIDITY'), pnlTrade(50, 'LIQUIDITY'), pnlTrade(50, 'LIQUIDITY'), pnlTrade(50, 'LIQUIDITY'), pnlTrade(42, 'LIQUIDITY'),
    pnlTrade(420, 'VPOC_DAY'), pnlTrade(20, 'VPOC_DAY'), pnlTrade(-44, 'VPOC_DAY')
  ]);
}
const sum = list => list.reduce((a, r) => a + r.pnlRaw, 0);

test('1: fixtura ze zpětné vazby – karta Typ cíle není pod „Kde ztrácím", věta řekne „málo obchodů" a upozorní na 2 obchody', () => {
  const records = feedbackFixture();
  const res = DG.computeDiagnosis(records, {});
  const card = res.comparisons.find(c => c.key === 'targetType');
  assert.equal(card.question, 'Jaký typ cíle se ti vyplácí?');
  const fix = card.groups.find(g => g.key === 'CUSTOM_FIX_1_1');
  assert.equal(fix.label, 'Cíl Fix 1:1');
  assert.equal(fix.n, 26);
  assert.equal(Math.round(fix.pnl), 340);
  assert.ok(card.groups.some(g => g.kind === 'unknown' && g.n === 0), 'nevyplněno je vidět i s nulou');
  assert.equal(res.lists.loss.some(c => c.key === 'targetType'), false, 'zisková skupina mezi ztrátami není');
  assert.equal(card.worst, null);
  assert.equal(card.sides.b.n, 8);
  assert.equal(Math.round(card.sides.b.pnl), 1238);
  assert.equal(card.state, 'na', 'menší strana má 8 obchodů');
  assert.match(card.sentence, /^Na srovnání je zatím málo obchodů \(ostatní dohromady má n = 8\)\.$/);
  assert.equal(card.warnings.length, 1);
  assert.match(card.warnings[0].text, /stojí hlavně na 2 obchodech \(\+650 \$ a \+420 \$\)/);
  const html = window.LabDiagnosisUI.card(card);
  assert.doesNotMatch(html, /3 ?683/);
  assert.doesNotMatch(JSON.stringify(res.comparisons.map(c => [c.sentence, c.warnings.map(w => w.text)])), /3 ?683/);
  const screen = window.LabScreens.diagnosis.render({ records, options: {}, views: {} });
  assert.doesNotMatch(screen, /3 ?683/);
  L.applyJournalTaxonomy(null);
});

test('2: každá částka v $ na kartě = součet P/L obchodů v jejím rozbalení (všechny karty fixtury)', () => {
  const records = feedbackFixture();
  const res = DG.computeDiagnosis(records, {});
  for (const c of res.comparisons) {
    const html = window.LabDiagnosisUI.card(c);
    for (const g of c.groups) {
      assert.equal(g.pnl, sum(g.records), `${c.key}/${g.key}`);
      const rows = (html.match(new RegExp(`<tr data-dg-g="${g.key}"`, 'g')) || []).length;
      assert.equal(rows, g.n, `${c.key}/${g.key}: v rozbalení přesně obchody skupiny`);
      if (g.n) assert.ok(html.includes(DG.money(g.pnl)), `${c.key}/${g.key}: P/L celkem v tabulce`);
    }
    if (c.sides && c.sides.b.n) {
      assert.equal(c.sides.b.pnl, sum(c.sides.b.records), `${c.key}: druhá strana věty`);
    }
    for (const w of c.warnings) assert.deepEqual(w.pnl, w.records.map(r => r.pnlRaw));
  }
  L.applyJournalTaxonomy(null);
});

test('3: žádný „dopad" / impact v kódu UI ani ve výstupu computeDiagnosis', () => {
  const files = fs.readdirSync(APP).filter(f => /^ui.*\.js$|^diagnosis\.js$|^glossary\.js$|^index\.html$/.test(f));
  assert.ok(files.includes('ui-diagnosis.js') && files.includes('diagnosis.js'));
  for (const f of files) assert.doesNotMatch(fs.readFileSync(path.join(APP, f), 'utf8'), /dopad|impact/i, f);
  assert.equal('impactOf' in DG, false);
  const res = DG.computeDiagnosis(feedbackFixture(), {});
  const { dayInfo, ...rest } = res;
  assert.doesNotMatch(JSON.stringify(rest), /dopad|impact/i);
  L.applyJournalTaxonomy(null);
});

test('4: stav karty určuje menší porovnávaná strana (prahy 10 / 30)', () => {
  const stateFor = (a, b) => {
    dayNo = 0;
    const res = DG.computeDiagnosis(normAll([
      ...many(a, () => pnlTrade(10, null, { side: 'long' })),
      ...many(b, () => pnlTrade(-10, null, { side: 'short' }))
    ]), {});
    return res.comparisons.find(c => c.key === 'side');
  };
  assert.equal(stateFor(40, 35).state, 'ok');
  assert.equal(stateFor(40, 12).state, 'weak');
  assert.match(stateFor(40, 12).sentence, /^Předběžně: /);
  const few = stateFor(40, 5);
  assert.equal(few.state, 'na', 'větší strana nic nezachrání');
  assert.match(few.sentence, /málo obchodů .*n = 5/);
});

test('5: každá položka katalogu má neprázdné question, explain a help', () => {
  assert.ok(DG.COMPARISONS.length >= 17);
  for (const c of DG.COMPARISONS) {
    for (const k of ['question', 'explain', 'help']) {
      assert.equal(typeof c[k], 'string', `${c.key}.${k}`);
      assert.ok(c[k].trim().length > 10, `${c.key}.${k}`);
    }
    assert.match(c.question, /\?$/, `${c.key}: otázka`);
  }
});

test('6: slovníček obsahuje pojmy z §4 a všechny pojmy z dlaždic a tabulek', () => {
  const terms = ['P/L', 'n', 'Targetů %', 'Průměr na obchod', 'R', 'Expectancy', 'MFE', 'MAE', 'Poplatky',
    '✓ / ~ / –', 'Předběžně', 'Nevyplněno', 'Naměřené × dopočítané'];
  for (const t of [...terms, ...window.LabDiagnosisUI.TILE_LABELS, ...window.LabDiagnosisUI.TABLE_HEADERS.filter(h => h !== 'Skupina'), 'Skupina']) {
    const g = G.find(t);
    assert.ok(g, `chybí pojem „${t}"`);
    assert.ok(g.text.length > 10);
  }
  // Bez vzorců v textu – vzorec je zvlášť (šedě pod tím).
  for (const g of G.GLOSSARY) assert.doesNotMatch(g.text, /[=÷×]/, g.term);
  for (const screen of ['diagnosis', 'whatif', 'health']) {
    assert.ok(G.HOW_TO[screen].length >= 3 && G.HOW_TO[screen].length <= 5, screen);
  }
});

test('„Jak číst tuto obrazovku": rozbalené při prvním spuštění, sbalení se pamatuje ve views.json', () => {
  assert.match(window.LabUI.howTo('diagnosis', {}), /<details class="card howto" data-howto="diagnosis" open>/);
  const closed = V.withHowTo({}, 'diagnosis', false);
  assert.deepEqual(closed, ['diagnosis']);
  const views = V.sanitizeViews({ howToClosed: [...closed, 'whatif', 'nesmysl', 7] });
  assert.deepEqual(views.howToClosed, ['diagnosis', 'whatif']);
  assert.doesNotMatch(window.LabUI.howTo('diagnosis', views), / open>/);
  assert.deepEqual(V.withHowTo(views, 'diagnosis', true), ['whatif']);
  assert.equal(V.JOURNAL_SCOPED.includes('howToClosed'), false, 'přežije změnu deníku');
});

test('8: read-only – slovníček a obrazovky nic nezapisují, jediný zápis zůstává views.json', () => {
  for (const f of ['glossary.js', 'ui-diagnosis.js', 'ui-common.js', 'diagnosis.js']) {
    const src = fs.readFileSync(path.join(APP, f), 'utf8');
    assert.doesNotMatch(src, /require\(['"](fs|node:fs)['"]\)|writeFile|ipcRenderer/, f);
  }
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  const writes = main.match(/fs\.(writeFileSync|writeFile|appendFile\w*|renameSync|unlinkSync|rmSync|mkdirSync)\(/g) || [];
  assert.ok(writes.length > 0 && main.includes('assertLabWritable'), 'zápis jen přes assertLabWritable');
});

test('dlaždice nesou pod číslem řádek, co znamenají; částky se znaménkem a mezerou po tisících', () => {
  const records = feedbackFixture();
  const html = window.LabScreens.diagnosis.render({ records, options: {}, views: {} });
  assert.match(html, /kolik obchodů musí skončit v zisku, aby ses při svých průměrech a poplatcích dostal na nulu/);
  assert.equal(DG.money(1238), '+1 238 $');
  assert.equal(DG.money(-300), '−300 $');
  assert.equal(DG.money(0), '0 $');
  L.applyJournalTaxonomy(null);
});
