'use strict';
// Výpočet M2 retestu na pozadí (worker_threads) – okno zůstává živé.
// Jen čte soubory dnů a posílá průběh a výsledek; nic nezapisuje.

const { parentPort, workerData } = require('worker_threads');
const fs = require('fs');
const E = require('../app/retest-eval.js');
const D = require('../app/retest-detect.js');
const LX = require('./lta-xml.js');

try {
  const { files, params } = workerData;
  const days = [], broken = [];
  files.forEach((f, i) => {
    try {
      const day = JSON.parse(fs.readFileSync(f.file, 'utf8'));
      // LTA úrovně dne (jen tento instrument); nečitelný archiv = den bez LTA.
      if (f.lta) try { day.lta = E.ltaOfRoot(JSON.parse(fs.readFileSync(f.lta.file, 'utf8')), day.root); } catch { day.lta = 'unreadable'; }
      else if (f.ltaXml) try { day.lta = LX.readLevels(fs, f.ltaXml, D.ltaRoot(day.root), day.instrumentFull, day.sessionBegin, day.day); } catch { day.lta = 'unreadable'; }
      days.push(day);
    } catch { broken.push({ day: f.day, reason: 'soubor nejde přečíst' }); }
    if (i % 5 === 4 || i === files.length - 1) parentPort.postMessage({ type: 'progress', phase: 'read', done: i + 1, total: files.length });
  });
  const result = E.run(days, params, p => parentPort.postMessage({ type: 'progress', ...p }));
  result.coverage.excluded.push(...broken);
  parentPort.postMessage({ type: 'done', result });
} catch (error) {
  parentPort.postMessage({ type: 'error', error: String(error && error.message || error) });
}
