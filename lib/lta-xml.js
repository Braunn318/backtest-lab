'use strict';
// Starší LTA úrovně z ručního archivu XML (např. Ludvik_NT8_14.9.2026.xml) – jen čtení.
// Tvar výstupu = archiv deníku (ai-export/lta-levels): { versions: [{ from, levels }] }.
// Zóny dne D se zveřejňují většinou dopoledne dne D (Adam 21. 12. 2026), proto soubor platí od PUBLISHED téhož dne;
// do té doby platí předchozí soubor. Nic dřívějšího z něj test nevidí.

const path = require('path');
const { zoned } = require('../app/retest-detect.js');

const PUBLISHED = '12:00';   // Berlín

const FILE_RE = /^(.+?)_NT8_(\d{1,2})\.(\d{1,2})\.(\d{4})\.xml$/i;
const MAX_BACK = 2;   // nejvýš 2 pracovní dny zpět (prázdný soubor, roll); delší díra = den bez úrovní

const attr = (s, name) => { const m = new RegExp(`\\b${name}="([^"]*)"`).exec(s); return m ? m[1] : ''; };
const child = (s, name) => { const m = new RegExp(`<${name}>([^<]*)</${name}>`).exec(s); return m ? Number(m[1]) : NaN; };
const unescapeXml = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

function parseLevels(text, source) {
  const out = [], re = /<Level\b([^>]*)>([\s\S]*?)<\/Level>/g;
  for (let m; (m = re.exec(String(text || '')));) {
    const instrument = attr(m[1], 'Instrument').trim(), priceText = attr(m[1], 'Price'), price = Number(priceText);
    const cap = /<Caption\b([^>]*)>/.exec(m[2]);
    // Název začíná číslem dne („14 LUDVIK“).
    const name = unescapeXml(cap ? attr(cap[1], 'Text') : '').trim().replace(/^\d+\s+/, '') || attr(m[1], 'LevelId').trim();
    if (!instrument || !name || !priceText || !Number.isFinite(price)) continue;
    const level = { source, instrument, root: instrument.toUpperCase().replace(/^@/, '').split(/\s+/)[0], name, price };
    const lower = child(m[2], 'ZoneRangeLower'), upper = child(m[2], 'ZoneRangeUpper');
    if (lower) level.zoneLower = lower;
    if (upper) level.zoneUpper = upper;
    out.push(level);
  }
  return out;
}

// Soubory archivu: [{ family, day, file, size, mtime }] podle dne.
function listArchive(fs, dir) {
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return []; }
  return names.map(n => {
    const m = FILE_RE.exec(n);
    if (!m) return null;
    const day = `${m[4]}-${m[3].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
    const at = new Date(day + 'T12:00:00Z');
    if (Number.isNaN(at.getTime()) || at.toISOString().slice(0, 10) !== day) return null;
    const file = path.join(dir, n);
    let st;
    try { st = fs.statSync(file); } catch { return null; }   // soubor mezitím zmizel
    // NS_LTL a NS_LTL50 jsou tytéž úrovně – jedna rodina, ať vedle nových nezůstanou zastaralé.
    return { family: m[1].toUpperCase().replace(/^NS_LTL\d*$/, 'NS_LTL'), day, file, size: st.size, mtime: Math.round(st.mtimeMs) };
  }).filter(Boolean).sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : a.family < b.family ? -1 : 1));
}

// Kandidáti pro den trhu: soubor dne a předchozích dnů (nikdy pozdější), nejnovější první.
function filesFor(archive, day) {
  const at = new Date(day + 'T12:00:00Z');
  for (let left = MAX_BACK; left > 0;) { at.setUTCDate(at.getUTCDate() - 1); if (at.getUTCDay() % 6) left--; }
  const min = at.toISOString().slice(0, 10);
  return archive.filter(x => x.day <= day && x.day >= min).reverse();
}

// Dvě verze: od začátku seance (jen starší soubory) a od PUBLISHED (i soubor dne). V každé z každé rodiny (LUDVIK, NS_LTL)
// nejnovější den, který má úrovně kontraktu dne trhu. null = nic.
// contract = instrumentFull dne („ES 06-26“); jiný měsíc se nebere (při rollu má jiné ceny).
function readLevels(fs, files, root, contract, from, day) {
  const month = String(contract || '').split(/\s+/)[1] || null;
  const read = files.map(f => ({ ...f, own: parseLevels(fs.readFileSync(f.file, 'utf8'), `Archiv/${f.family}_NT8.xml`).filter(l => l.root === root && (!month || l.instrument.split(/\s+/)[1] === month)) })).filter(f => f.own.length);
  const pick = list => {
    const newest = new Map();
    for (const f of list) if (!newest.has(f.family)) newest.set(f.family, f.day);
    return list.filter(f => newest.get(f.family) === f.day).flatMap(f => f.own);
  };
  const versions = [], old = pick(read.filter(f => f.day < day));
  if (old.length) versions.push({ from, levels: old });
  if (read.some(f => f.day === day)) versions.push({ from: new Date(zoned(day, PUBLISHED, 'Europe/Berlin')).toISOString(), levels: pick(read) });
  return versions.length ? { versions } : null;
}

module.exports = { parseLevels, listArchive, filesFor, readLevels, MAX_BACK, PUBLISHED };
