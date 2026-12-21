'use strict';
// Starší LTA úrovně z ručního archivu XML (např. Ludvik_NT8_14.9.2026.xml) – jen čtení.
// Tvar výstupu = archiv deníku (ai-export/lta-levels): { versions: [{ from, levels }] }.
// Soubor dne D platí pro celý den D (Adam 21. 12. 2026: „Z archivu jsou zóny platné vždy pro daný den.“).

const path = require('path');
const zlib = require('zlib');

// Export z Discordu přidává za datum otisk: Ludvik_NT8_12.11.2026-9976c5feaa4f438e.xml.
const FILE_RE = /^(.+?)_NT8_(\d{1,2})\.(\d{1,2})\.(\d{4})(?:-[0-9a-f]+)?\.xml$/i;
// Adam 21. 12.: „Zóny, které jsou vydané pro nějaký den, platí jen pro ten daný den.“ Chybí-li soubor dne, den zóny nemá.
const MAX_BACK = 0;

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

// Název → { name, base, family, day }, nebo null.
function parseName(n) {
  const m = FILE_RE.exec(n);
  if (!m) return null;
  const day = `${m[4]}-${m[3].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  const at = new Date(day + 'T12:00:00Z');
  if (Number.isNaN(at.getTime()) || at.toISOString().slice(0, 10) !== day) return null;
  // NS_LTL a NS_LTL50 jsou tytéž úrovně – jedna rodina, ať vedle nových nezůstanou zastaralé.
  return { name: n, base: m[1].toUpperCase(), family: m[1].toUpperCase().replace(/^NS_LTL\d*$/, 'NS_LTL'), day };
}

// ZIP: seznam souborů z centrálního adresáře (bez ZIP64, šifrování a jiných metod než 0 / 8).
function zipEntries(buf) {
  let e = buf.length - 22;
  while (e >= 0 && buf.readUInt32LE(e) !== 0x06054b50) e--;
  if (e < 0) throw new Error('Soubor není ZIP.');
  const out = [];
  for (let i = 0, at = buf.readUInt32LE(e + 16), n = buf.readUInt16LE(e + 10); i < n; i++) {
    if (buf.readUInt32LE(at) !== 0x02014b50) throw new Error('ZIP je poškozený.');
    const nameLen = buf.readUInt16LE(at + 28), flags = buf.readUInt16LE(at + 8);
    out.push({ name: buf.toString('utf8', at + 46, at + 46 + nameLen), method: buf.readUInt16LE(at + 10), csize: buf.readUInt32LE(at + 20), size: buf.readUInt32LE(at + 24), at: buf.readUInt32LE(at + 42), locked: !!(flags & 1) });
    at += 46 + nameLen + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
  }
  return out;
}
// Poslední ZIP zůstává v paměti (má jednotky MB a čte se z něj stovky souborů).
const zipHeld = new Map();   // cesta → { key, buf, mtime, entries }, nejvýš 4 ZIPy
function zipOf(fs, file) {
  const st = fs.statSync(file), key = file + '|' + st.size + '|' + st.mtimeMs;
  let z = zipHeld.get(file);
  if (!z || z.key !== key) {
    const buf = fs.readFileSync(file);
    z = { key, buf, mtime: Math.round(st.mtimeMs), entries: zipEntries(buf) };
    zipHeld.delete(file); zipHeld.set(file, z);
    if (zipHeld.size > 4) zipHeld.delete(zipHeld.keys().next().value);
  }
  return z;
}
function readText(fs, f) {
  if (!f.zip) return fs.readFileSync(f.file, 'utf8');
  const { buf } = zipOf(fs, f.file), z = f.zip, from = z.at + 30 + buf.readUInt16LE(z.at + 26) + buf.readUInt16LE(z.at + 28), raw = buf.subarray(from, from + z.csize);
  return (z.method === 8 ? zlib.inflateRawSync(raw) : raw).toString('utf8');
}

// Soubory archivu: [{ family, base, name, day, file, size, mtime, zip? }] podle dne. Složka a ZIP se doplňují, při shodě
// jména a dne platí složka. Nečitelná složka nebo ZIP = jako by nebyly.
// Složka se prochází i s podsložkami (nejvýš 4 úrovně) a ZIPy v ní se čtou jako další soubory. Samostatný XML má přednost před tím
// v ZIPu; mezi dvěma ZIPy nebo dvěma XML pro tentýž den vyhraje ten dál v abecedě cesty.
const MAX_DEPTH = 4;
function walk(fs, dir, depth, out) {
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return; }   // složka chybí
  for (const n of names.sort()) {
    const file = path.join(dir, n);
    let st;
    try { st = fs.statSync(file); } catch { continue; }   // soubor mezitím zmizel
    if (st.isDirectory && st.isDirectory()) { if (depth < MAX_DEPTH) walk(fs, file, depth + 1, out); }
    else if (/\.zip$/i.test(n)) out.zips.push(file);
    else { const m = parseName(n); if (m && st.size > 0) out.xml.push({ ...m, file, size: st.size, mtime: Math.round(st.mtimeMs) }); }
  }
}
function listArchive(fs, dir, zip) {
  const found = new Map(), got = { zips: zip ? [zip] : [], xml: [] };
  if (dir) walk(fs, dir, 0, got);
  for (const file of got.zips) try {
    const z = zipOf(fs, file);
    for (const e of z.entries) { const m = parseName(path.posix.basename(e.name)); if (m && e.size > 0 && !e.locked && (e.method === 0 || e.method === 8)) found.set(m.base + m.day, { ...m, file, size: e.size, mtime: z.mtime, zip: { at: e.at, csize: e.csize, method: e.method } }); }
  } catch { /* nečitelný ZIP */ }
  for (const x of got.xml) found.set(x.base + x.day, x);
  return [...found.values()].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : a.base < b.base ? -1 : 1));
}

// Kandidáti pro den trhu: soubor dne a předchozích dnů (nikdy pozdější), nejnovější první.
function filesFor(archive, day) {
  const at = new Date(day + 'T12:00:00Z');
  for (let left = MAX_BACK; left > 0;) { at.setUTCDate(at.getUTCDate() - 1); if (at.getUTCDay() % 6) left--; }
  const min = at.toISOString().slice(0, 10);
  return archive.filter(x => x.day <= day && x.day >= min).reverse();
}

// Rodina vydaných zón podle zdroje úrovně (System/LUDVIK_NT8.xml, Archiv/NS_LTL_NT8.xml…); null = úroveň se nevydává po dnech.
const familyOf = source => (/LUDVIK/i.test(source || '') ? 'LUDVIK' : /NS_LTL/i.test(source || '') ? 'NS_LTL' : null);

// Vydané zóny (LUDVIK, NS / LTL) platí celý svůj den. Archiv deníku je má po verzích: ráno ještě včerejší, nové až když je NT8
// během dne stáhne. Pro každou rodinu se proto vezme soubor dne z XML archivu, jinak poslední verze dne z deníku, a platí od začátku
// seance. Ostatní úrovně (Gamma, ID…) zůstávají po verzích. lta = { versions } jednoho rootu, xml = výsledek readLevels pro den.
// prev = [{ versions }] deníku předchozích dnů (nejnovější poslední): když má poslední verze dne stejné zóny rodiny jako poslední
// předchozí den s nimi, je to buď nezměněné vydání (v XML archivu asi 15 % dnů), nebo NT8 nový soubor nestáhl (3.–5. 11. 2026).
// Rozlišit to bez XML nejde: zóny se berou a den se jen označí (published = 'same').
function publishedForDay(lta, xml, from, prev) {
  const sorted = x => (x && Array.isArray(x.versions) ? x.versions.filter(v => Number.isFinite(Date.parse(v.from))).sort((a, b) => Date.parse(a.from) - Date.parse(b.from)) : []);
  const versions = sorted(lta), before = (prev || []).map(sorted);
  const lastOf = list => (list.length ? list[list.length - 1].levels || [] : []), last = lastOf(versions), fixed = [], src = {};
  const key = (levels, fam) => levels.filter(l => familyOf(l.source) === fam && !/^Local\//i.test(l.source || '')).map(l => l.source + '|' + l.instrument + '|' + l.price + '|' + (l.zoneLower || 0) + '|' + (l.zoneUpper || 0)).sort().join();
  for (const fam of ['LUDVIK', 'NS_LTL']) {
    const own = xml ? xml.versions[0].levels.filter(l => familyOf(l.source) === fam) : [];
    const list = own.length ? own : last.filter(l => familyOf(l.source) === fam), was = [...before].reverse().map(lastOf).find(x => key(x, fam));
    if (list.length) { fixed.push(...list); src[fam] = own.length ? 'xml' : was && key(list, fam) === key(was, fam) ? 'same' : 'journal'; }
  }
  const out = versions.map(v => ({ ...v, levels: [...(v.levels || []).filter(l => !familyOf(l.source)), ...fixed] }));
  if (!out.length || Date.parse(out[0].from) > Date.parse(from)) out.unshift({ from, levels: [...fixed], fill: true });
  return out.some(v => v.levels.length) ? { versions: out, published: src, from: xml ? xml.from : [] } : null;
}

// Jedna verze od začátku seance: z každé rodiny (LUDVIK, NS_LTL) nejnovější den, který má úrovně kontraktu dne trhu. null = nic.
// contract = instrumentFull dne („ES 06-26“); jiný měsíc se nebere (při rollu má jiné ceny).
function readLevels(fs, files, root, contract, from) {
  const month = String(contract || '').split(/\s+/)[1] || null;
  const read = files.map(f => ({ ...f, own: parseLevels(readText(fs, f), `Archiv/${f.family}_NT8.xml`).filter(l => l.root === root && (!month || l.instrument.split(/\s+/)[1] === month)) })).filter(f => f.own.length);
  const newest = new Map();
  for (const f of read) if (!newest.has(f.family)) newest.set(f.family, f.day);
  const used = read.filter(f => newest.get(f.family) === f.day), levels = used.flatMap(f => f.own);
  return levels.length ? { from: used.map(f => f.name), versions: [{ from, levels }] } : null;
}

module.exports = { parseLevels, listArchive, filesFor, readLevels, zipEntries, publishedForDay, familyOf, MAX_BACK };
