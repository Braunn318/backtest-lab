'use strict';
// Jeden den trhu ze souborů: svíčky + LTA úrovně (archiv deníku, jinak starší XML / ZIP). Jen čte.
// Používají ho oba workery i graf zón, takže graf ukazuje přesně to, s čím počítá test.

const E = require('../app/retest-eval.js');
const D = require('../app/retest-detect.js');
const LX = require('./lta-xml.js');

// f = { file, lta: { file } | null, ltaXml: [soubory archivu] | null }. Vyhodí chybu, když nejde přečíst den trhu.
function readDay(fs, f) {
  const day = JSON.parse(fs.readFileSync(f.file, 'utf8'));
  try {
    const xml = f.ltaXml && f.ltaXml.length ? LX.readLevels(fs, f.ltaXml, D.ltaRoot(day.root), day.instrumentFull, day.sessionBegin) : null;
    const prev = [];
    if (f.lta) for (const p of f.ltaPrev || []) try { prev.push(E.ltaOfRoot(JSON.parse(fs.readFileSync(p.file, 'utf8')), day.root)); } catch { /* bez předchozího dne */ }
    if (f.lta) day.lta = LX.publishedForDay(E.ltaOfRoot(JSON.parse(fs.readFileSync(f.lta.file, 'utf8')), day.root), xml, day.sessionBegin, prev);
    else if (xml) day.lta = xml;
  } catch { day.lta = 'unreadable'; }
  return day;
}

module.exports = { readDay };
