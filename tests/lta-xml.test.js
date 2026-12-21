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

test('archiv: soubor dne platí celý svůj den, jiný den se nebere', () => {
  const fs = fakeFs({
    'Ludvik_NT8_11.9.2026.xml': xml(level('ES 09-26', 7000, '11 LUDVIK', 4, 4)),
    'Ludvik_NT8_14.9.2026.xml': xml(level('NQ 09-26', 1, '14 LUDVIK')),
    'NS_LTL50_NT8_14.9.2026.xml': xml(level('ES 09-26', 7100, '14 NS100')),
    'Ludvik_NT8_15.9.2026.xml': xml(level('ES 09-26', 9999, '15 LUDVIK')),
    'Ludvik_NT8_31.2.2026.xml': 'x', 'jiny.xml': 'x'
  });
  const a = LX.listArchive(fs, 'd');
  assert.deepEqual(a.map(x => x.family + ' ' + x.day), ['LUDVIK 2026-09-11', 'LUDVIK 2026-09-14', 'NS_LTL 2026-09-14', 'LUDVIK 2026-09-15']);
  const lta = LX.readLevels(fs, LX.filesFor(a, '2026-09-15'), 'ES', 'ES 09-26', '2026-09-14T22:00:00Z');
  assert.deepEqual(lta.versions.map(v => [v.from, v.levels.map(x => x.price).sort()]), [['2026-09-14T22:00:00Z', [9999]]]);
  assert.ok(!LX.filesFor(a, '2026-09-14').some(x => x.day > '2026-09-14'), 'pozdější soubor nikdy');
  assert.deepEqual(LX.filesFor(a, '2026-09-11').map(x => x.day), ['2026-09-11']);
  assert.equal(LX.filesFor(a, '2026-09-16').length, 0, 'den bez souboru nemá zóny, ani předchozí');
  assert.equal(LX.readLevels(fs, [], 'ES', 'ES 09-26', 'x'), null);
  const lta14 = LX.readLevels(fs, LX.filesFor(a, '2026-09-14'), 'ES', 'ES 09-26', '2026-09-13T22:00:00Z');
  const z = D.ltaZones({ root: 'MES', instrumentFull: 'MES 09-26', lta: lta14 }, 0.25, { ltaWidth: 4 })[0].zones;
  assert.deepEqual(z.map(x => x.group + ' ' + x.lo + ' ' + x.hi).sort(), ['NS / LTL 28396 28404']);
});

test('archiv: soubor jen s jiným kontraktem se přeskočí, NS_LTL a NS_LTL50 jsou jedna rodina', () => {
  const fs = fakeFs({
    'Ludvik_NT8_18.5.2026.xml': xml(level('ES 06-26', 7000, '18 LUDVIK')),
    'Ludvik_NT8_19.5.2026.xml': xml(level('ES 09-26', 7050, '19 LUDVIK')),
    'NS_LTL_NT8_18.5.2026.xml': xml(level('ES 06-26', 6000, '18 NS100')),
    'NS_LTL50_NT8_19.5.2026.xml': xml(level('ES 06-26', 6100, '19 NS100'))
  });
  const list = LX.listArchive(fs, 'd'), files = [...LX.filesFor(list, '2026-05-19'), ...LX.filesFor(list, '2026-05-18')];
  assert.deepEqual(LX.readLevels(fs, files, 'ES', 'ES 06-26', 'x').versions[0].levels.map(l => l.price).sort(), [6100, 7000]);
  assert.equal(LX.readLevels(fs, files, 'ES', 'ES 12-26', 'x'), null);
});

// Minimální ZIP (metoda 0 nebo 8) pro testy.
function zipOf(files) {
  const zlib = require('zlib'), local = [], central = [];
  let at = 0;
  for (const [name, text, method] of files) {
    const n = Buffer.from(name), raw = Buffer.from(text), data = method === 8 ? zlib.deflateRawSync(raw) : raw, h = Buffer.alloc(30), c = Buffer.alloc(46);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(method, 8); h.writeUInt32LE(data.length, 18); h.writeUInt32LE(raw.length, 22); h.writeUInt16LE(n.length, 26); h.writeUInt16LE(3, 28);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(method, 10); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(raw.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(at, 42);
    local.push(h, n, Buffer.from('xyz'), data); central.push(c, n);
    at += 33 + n.length + data.length;
  }
  const dir = Buffer.concat(central), e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(files.length, 10); e.writeUInt32LE(dir.length, 12); e.writeUInt32LE(at, 16);
  return Buffer.concat([...local, dir, e]);
}

test('ZIP z Discordu: otisk v názvu, podsložka, doplní složku, prázdný soubor složky nahradí', () => {
  const zip = zipOf([['export/a_Files/Ludvik_NT8_14.9.2026-9976c5feaa4f438e.xml', xml(level('ES 09-26', 7000, '14 LUDVIK', 2, 2)), 8], ['export/Ludvik_NT8_15.9.2026-ab.xml', xml(level('ES 09-26', 7050, '15 LUDVIK')), 0], ['export/obr.png', 'x', 0], ['LUDVIK_NT8-effa.xml', 'x', 0]]);
  const dir = { 'Ludvik_NT8_15.9.2026.xml': '', 'NS_LTL50_NT8_14.9.2026.xml': xml(level('ES 09-26', 7100, '14 NS100')) };
  const fs = { readdirSync: () => Object.keys(dir), statSync: f => ({ size: f === 'z.zip' ? zip.length : dir[path.basename(f)].length, mtimeMs: 1 }), readFileSync: f => (f === 'z.zip' ? zip : dir[path.basename(f)]) };
  const a = LX.listArchive(fs, 'd', 'z.zip');
  assert.deepEqual(a.map(x => [x.family, x.day, !!x.zip]), [['LUDVIK', '2026-09-14', true], ['NS_LTL', '2026-09-14', false], ['LUDVIK', '2026-09-15', true]]);
  const lta = LX.readLevels(fs, [...LX.filesFor(a, '2026-09-15'), ...LX.filesFor(a, '2026-09-14')], 'ES', 'ES 09-26', 'x');
  assert.deepEqual(lta.versions[0].levels.map(l => l.price).sort(), [7050, 7100]);
  assert.deepEqual(lta.from, ['Ludvik_NT8_15.9.2026-ab.xml', 'NS_LTL50_NT8_14.9.2026.xml']);
  assert.deepEqual(LX.listArchive({ statSync: () => ({ size: 3, mtimeMs: 2 }), readFileSync: () => Buffer.from('abc') }, null, 'spatny.zip'), []);
});

test('místní kopie úrovní NT8 (Local) se nebere, když je tentýž soubor i v System', () => {
  const l = (source, price) => ({ source, instrument: 'ES 12-26', root: 'ES', name: 'LUDVIK', price });
  const z = (...levels) => D.ltaZones({ root: 'ES', instrumentFull: 'ES 12-26', lta: { versions: [{ from: '2026-11-12T08:00:00Z', levels }] } }, 0.25, { ltaWidth: 0 })[0].zones.map(x => x.price);
  assert.deepEqual(z(l('System/LUDVIK_NT8.xml', 7000), l('Local/LUDVIK_NT8.xml', 6000)), [7000]);
  assert.deepEqual(z(l('System/WVA_NT8.xml', 7000), l('Local/LUDVIK_NT8.xml', 6000)), [7000, 6000], 'jen místní = platí');
  const two = D.ltaZones({ root: 'ES', instrumentFull: 'ES 12-26', lta: { versions: [{ from: '2026-11-19T08:00:00Z', levels: [l('System/LUDVIK_NT8.xml', 7000)] }, { from: '2026-11-19T12:00:00Z', levels: [l('Local/LUDVIK_NT8.xml', 6000)] }] } }, 0.25, { ltaWidth: 0 });
  assert.deepEqual(two.map(v => v.zones.map(x => x.price)), [[7000], []], 'System v jiné verzi dne stačí');
});

test('vydané zóny platí celý svůj den: soubor dne, jinak poslední verze deníku; ostatní úrovně po verzích', () => {
  const l = (source, price) => ({ source, instrument: 'ES 12-26', root: 'ES', name: 'X', price });
  const journal = { versions: [
    { from: '2026-12-10T07:46:00Z', levels: [l('System/LUDVIK_NT8.xml', 1), l('System/NS_LTL50_NT8.xml', 2), l('System/Gamma_NT8.xml', 3)] },
    { from: '2026-12-10T17:31:00Z', levels: [l('System/LUDVIK_NT8.xml', 11), l('System/NS_LTL50_NT8.xml', 12), l('System/Gamma_NT8.xml', 13)] }] };
  const day = '2026-12-09T23:00:00Z', P = r => r.versions.map(v => [v.from, v.levels.map(x => x.price).sort((a, b) => a - b)]);
  const a = LX.publishedForDay(journal, null, day);
  assert.deepEqual(P(a), [[day, [11, 12]], ['2026-12-10T07:46:00Z', [3, 11, 12]], ['2026-12-10T17:31:00Z', [11, 12, 13]]]);
  assert.deepEqual(a.published, { LUDVIK: 'journal', NS_LTL: 'journal' });
  const xml = { from: ['Ludvik_NT8_10.12.2026.xml'], versions: [{ from: day, levels: [l('Archiv/LUDVIK_NT8.xml', 21)] }] };
  const b = LX.publishedForDay(journal, xml, day);
  assert.deepEqual(P(b)[2], ['2026-12-10T17:31:00Z', [12, 13, 21]]);
  assert.deepEqual(b.published, { LUDVIK: 'xml', NS_LTL: 'journal' });
  assert.equal(LX.publishedForDay({ versions: [] }, null, day), null);
  assert.equal(a.versions[0].fill, true, 'umělá verze od začátku seance je označená');
  const prev = { versions: [{ from: '2026-12-09T15:00:00Z', levels: [l('System/LUDVIK_NT8.xml', 11), l('System/NS_LTL50_NT8.xml', 99)] }] };
  const c = LX.publishedForDay(journal, null, day, [prev, { versions: [{ from: '2026-12-09T20:00:00Z', levels: [] }] }]);
  assert.deepEqual(c.published, { LUDVIK: 'same', NS_LTL: 'journal' }, 'stejné zóny jako poslední předchozí den s nimi se označí');
  assert.deepEqual(P(c)[0], [day, [11, 12]], 'a dál platí');
  assert.deepEqual(LX.publishedForDay(journal, xml, day, [prev]).published.LUDVIK, 'xml', 'soubor dne má přednost');
});

test('složka i s podsložkami a ZIPy v ní; samostatný XML má přednost před ZIPem', () => {
  const zip = zipOf([['export/Ludvik_NT8_16.11.2026-aa.xml', xml(level('ES 12-26', 7000, '16 LUDVIK')), 8], ['export/Ludvik_NT8_13.11.2026-bb.xml', xml(level('ES 12-26', 6900, '13 LUDVIK')), 0]]);
  const tree = { root: ['zalohy.zip', 'chybejici', 'poznamka.txt'], 'root/chybejici': ['Ludvik_NT8_16.11.2026.xml', 'Ludvik_NT8_17.11.2026.xml', 'hluboko'], 'root/chybejici/hluboko': ['NS_LTL50_NT8_17.11.2026.xml'] };
  const files = { 'root/zalohy.zip': zip, 'root/poznamka.txt': 'x', 'root/chybejici/Ludvik_NT8_16.11.2026.xml': xml(level('ES 12-26', 7016, '16 LUDVIK')), 'root/chybejici/Ludvik_NT8_17.11.2026.xml': xml(level('ES 12-26', 7017, '17 LUDVIK')), 'root/chybejici/hluboko/NS_LTL50_NT8_17.11.2026.xml': xml(level('ES 12-26', 7117, '17 NS100')) };
  const norm = f => f.replace(/\\/g, '/');
  const fs = { readdirSync: d => { const k = norm(d); if (!tree[k]) throw new Error('ENOTDIR'); return tree[k]; }, statSync: f => { const k = norm(f); return tree[k] ? { isDirectory: () => true, size: 0, mtimeMs: 1 } : { isDirectory: () => false, size: files[k].length, mtimeMs: 1 }; }, readFileSync: f => files[norm(f)] };
  const a = LX.listArchive(fs, 'root');
  assert.deepEqual(a.map(x => [x.base, x.day, !!x.zip]), [['LUDVIK', '2026-11-13', true], ['LUDVIK', '2026-11-16', false], ['LUDVIK', '2026-11-17', false], ['NS_LTL50', '2026-11-17', false]]);
  assert.deepEqual(LX.readLevels(fs, LX.filesFor(a, '2026-11-16'), 'ES', 'ES 12-26', 'x').versions[0].levels.map(l => l.price), [7016]);
});
