'use strict';
// Soubory dnů trhu z deníku (ai-export/market/<KOŘEN>/<den>.json) – jen čtení.
// Čisté funkce: fs se předává zvenku, aby šly testovat.

const path = require('path');

const ROOT_RE = /^[A-Z0-9_.-]{1,20}$/;
const DAY_RE = /^(\d{4}-\d{2}-\d{2})\.json$/;

const marketDir = sourceDir => path.join(sourceDir, 'market');

// Kořeny a dny s velikostí a časem změny; podpis = co se musí změnit, aby výsledek přestal platit.
function listMarket(fs, sourceDir) {
  const base = marketDir(sourceDir);
  if (!fs.existsSync(base)) return [];
  return fs.readdirSync(base).filter(r => ROOT_RE.test(r) && fs.statSync(path.join(base, r)).isDirectory()).map(root => {
    const days = fs.readdirSync(path.join(base, root)).map(f => DAY_RE.exec(f)).filter(Boolean).map(m => {
      const st = fs.statSync(path.join(base, root, m[0]));
      return { day: m[1], file: path.join(base, root, m[0]), size: st.size, mtime: Math.round(st.mtimeMs) };
    }).sort((a, b) => (a.day < b.day ? -1 : 1));
    return { root, days };
  }).filter(x => x.days.length).sort((a, b) => b.days.length - a.days.length || (a.root < b.root ? -1 : 1));
}

function signature(days) {
  let h = 2166136261;
  for (const d of days) for (const ch of `${d.day}:${d.size}:${d.mtime};`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  return `${days.length}-${h.toString(16)}`;
}

// Archiv LTA úrovní z deníku (ai-export/lta-levels/<den>.json) ke dnům trhu; chybějící den = null.
function ltaFor(fs, sourceDir, days) {
  const base = path.join(sourceDir, 'lta-levels');
  return days.map(d => {
    const file = path.join(base, d.day + '.json');
    try { const st = fs.statSync(file); return { day: d.day, file, size: st.size, mtime: Math.round(st.mtimeMs) }; } catch { return null; }
  });
}

module.exports = { marketDir, listMarket, ltaFor, signature, ROOT_RE };
