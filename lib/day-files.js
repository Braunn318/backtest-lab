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
    if (f.lta) day.lta = E.ltaOfRoot(JSON.parse(fs.readFileSync(f.lta.file, 'utf8')), day.root);
    else if (f.ltaXml) day.lta = LX.readLevels(fs, f.ltaXml, D.ltaRoot(day.root), day.instrumentFull, day.sessionBegin);
  } catch { day.lta = 'unreadable'; }
  return day;
}

module.exports = { readDay };
