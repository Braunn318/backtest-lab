'use strict';
// Starší LTA úrovně z XML archivu: čtení, výběr souborů bez pohledu do budoucna, náhrada prázdného souboru.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const LX = require('../lib/lta-xml.js');
const D = require('../app/retest-detect.js');

const level = (inst, price, cap, lo = 0, hi = 0) => `<Level LevelId="X1" Price="${price}" Instrument="${inst}" Workspace=""><Caption Text="${cap}" Position="Right" /><ZoneRangeLower>${lo}</ZoneRangeLower><ZoneRangeUpper>${hi}</ZoneRangeUpper></Level>`;
const xml = (...l) => '\uFEFF<?xml version="1.0"?><ArrayOfLevel>' + l.join('') + '</ArrayOfLevel>';
function fakeFs(files) {
  return { readdirSync: () => Object.keys(files), statSync: f => ({ size: files[path.basename(f)].length, mtimeMs: 1 }), readFileSync: f => files[path.basename(f)] };
}

test('parseLevels: název bez čísla dne, zóna v ticích, pořadí atributů nevadí', () => {
  const l = LX.parseLevels(xml(level('ES 09-26', '7288.05', '14 LUDVIK', 16, 17), '<Level Workspace="S" Instrument="@XAUUSD" Price="4000" LevelId="NS100"><Caption Text="14 NS100" /></Level>', '<Level Instrument="ES 09-26" LevelId="a"></Level>'), 's');
  assert.deepEqual(l, [{ source: 's', instrument: 'ES 09-26', root: 'ES', name: 'LUDVIK', price: 7288.05, zoneLower: 16, zoneUpper: 17 }, { source: 's', instrument: '@XAUUSD', root: 'XAUUSD', name: 'NS100', price: 4000 }]);
});

test('archiv: soubor dne platí od 12:00, dřív předchozí, nejvýš 2 pracovní dny zpět, prázdný soubor nahradí předchozí', () => {
  const fs = fakeFs({
    'Ludvik_NT8_11.9.2026.xml': xml(level('ES 09-26', 7000, '11 LUDVIK', 4, 4)),
    'Ludvik_NT8_14.9.2026.xml': xml(level('NQ 09-26', 1, '14 LUDVIK')),
    'NS_LTL50_NT8_14.9.2026.xml': xml(level('ES 09-26', 7100, '14 NS100')),
    'Ludvik_NT8_15.9.2026.xml': xml(level('ES 09-26', 9999, '15 LUDVIK')),
    'Ludvik_NT8_31.2.2026.xml': 'x', 'jiny.xml': 'x'
  });
  const a = LX.listArchive(fs, 'd');
  assert.deepEqual(a.map(x => x.family + ' ' + x.day), ['LUDVIK 2026-09-11', 'LUDVIK 2026-09-14', 'NS_LTL 2026-09-14', 'LUDVIK 2026-09-15']);
  const lta = LX.readLevels(fs, LX.filesFor(a, '2026-09-15'), 'ES', 'ES 09-26', '2026-09-14T22:00:00Z', '2026-09-15');
  assert.deepEqual(lta.versions.map(v => [v.from, v.levels.map(x => x.price).sort()]), [['2026-09-14T22:00:00Z', [7000, 7100]], ['2026-09-15T10:00:00.000Z', [7100, 9999]]]);
  assert.ok(!LX.filesFor(a, '2026-09-14').some(x => x.day > '2026-09-14'), 'pozdější soubor nikdy');
  assert.deepEqual(LX.filesFor(a, '2026-09-11').map(x => x.day), ['2026-09-11']);
  assert.equal(LX.filesFor(a, '2026-09-25').length, 0);
  assert.equal(LX.readLevels(fs, [], 'ES', 'ES 09-26', 'x', '2026-09-15'), null);
  const z = D.ltaZones({ root: 'MES', instrumentFull: 'MES 09-26', lta }, 0.25, { ltaWidth: 4 })[0].zones;
  assert.deepEqual(z.map(x => x.group + ' ' + x.lo + ' ' + x.hi).sort(), ['LUDVIK 27996 28004', 'NS / LTL 28396 28404']);
});

test('archiv: soubor jen s jiným kontraktem se přeskočí, NS_LTL a NS_LTL50 jsou jedna rodina', () => {
  const fs = fakeFs({
    'Ludvik_NT8_18.5.2026.xml': xml(level('ES 06-26', 7000, '18 LUDVIK')),
    'Ludvik_NT8_19.5.2026.xml': xml(level('ES 09-26', 7050, '19 LUDVIK')),
    'NS_LTL_NT8_18.5.2026.xml': xml(level('ES 06-26', 6000, '18 NS100')),
    'NS_LTL50_NT8_19.5.2026.xml': xml(level('ES 06-26', 6100, '19 NS100'))
  });
  const files = LX.filesFor(LX.listArchive(fs, 'd'), '2026-05-20');
  assert.deepEqual(LX.readLevels(fs, files, 'ES', 'ES 06-26', 'x', '2026-05-20').versions[0].levels.map(l => l.price).sort(), [6100, 7000]);
  assert.equal(LX.readLevels(fs, files, 'ES', 'ES 12-26', 'x', '2026-05-20'), null);
});
