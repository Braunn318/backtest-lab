'use strict';
// Strategy tester na pozadí: přečte dny trhu, jednou projde detektor a simulaci
// (LabRetestEval.prepareDays + scan) a vrátí řádky výskytů a minutové close pro EMA.
// Filtry se pak počítají v hlavním procesu nad těmito řádky. Nic nezapisuje.
// M2 tu zónu nevyžaduje (needZone: false) – zóny a hladiny jsou filtr nad row.lv. SL a cíl se tu nepočítají:
// vrací svíčky dnů v ticích a kandidáty signálu (row.c, od 0.5.217), signál podle podmínek vybere a obchod spočítá
// LabStrategyTester (signalRow + simulator).

const { parentPort, workerData } = require('worker_threads');
const fs = require('fs');
const PR = require('../app/retest-params.js');
const E = require('../app/retest-eval.js');
const D = require('../app/retest-detect.js');
const DF = require('./day-files.js');
const ST = require('../app/st-core.js');

try {
  const { files, params } = workerData;
  const p = { ...PR.clean(params), needZone: false, onlyEntry: 'none' };
  const raw = [], broken = [], bars = [];
  files.forEach((f, i) => {
    try {
      const day = DF.readDay(fs, f);
      raw.push(day);
      for (const b of day.bars || []) if (b && Number.isFinite(b.c)) bars.push([Date.parse(b.t), b.c, day.instrumentFull || '']);
    } catch { broken.push({ day: f.day, reason: 'soubor nejde přečíst' }); }
    if (i % 5 === 4 || i === files.length - 1) parentPort.postMessage({ type: 'progress', phase: 'read', done: i + 1, total: files.length });
  });
  bars.sort((a, b) => a[0] - b[0]);
  // Dny, kdy deník nese stejné vydané zóny jako předchozí den (bez XML nejde poznat, jestli je to nové vydání).
  const same = {};
  for (const day of raw) for (const [fam, how] of Object.entries((day.lta && day.lta.published) || {})) if (how === 'same') (same[fam] = same[fam] || []).push(day.day);
  const prep = E.prepareDays(raw, p);
  const { rows } = E.scan(prep.days, p, (done, total) => parentPort.postMessage({ type: 'progress', phase: 'scan', done, total }));
  // Výskyt bez jediného kandidáta signálu (ani limitu na hranu M2) tester nikdy nepoužije.
  const used = rows.filter(r => r.c && (r.c.none.length || r.c.ib.length || r.c.ibc.length || (r.c.edge && r.c.edge.filled)));
  used.forEach((x, i) => { x.idx = i; });
  // LTA úrovně dne (skutečné ceny) pro graf a počty dnů, ve kterých jednotlivé skupiny jsou.
  const lta = {}, daysOf = {}, tick = prep.days.length ? prep.days[0].d.tick : null;
  for (const { d } of prep.days) {
    const list = (d.lta || []).map(v => ({ from: v.from, groups: [...new Set(v.zones.map(z => z.group))], zones: v.zones.map(z => ({ type: 'LTA', name: z.name, group: z.group, lo: z.lo * d.tick, hi: z.hi * d.tick })) }));
    if (!list.some(v => v.zones.length)) continue;
    lta[d.day] = list;
    for (const g of [null, ...new Set(list.flatMap(v => v.groups))]) { const k = g ? 'lta:' + g : 'lta'; (daysOf[k] = daysOf[k] || []).push(d.day); }
  }
  const known = r => { const v = D.ltaAt(lta[r.day], r.t.confirm); return v ? v.groups : []; };
  const dayList = prep.days.map(x => x.d.day), dayCount = dayList.length;
  const ltaDays = Object.fromEntries(Object.entries(daysOf).map(([k, v]) => [k, ST.periodsOf(dayList, v)]));
  const split = E.splitAt(dayCount, p.splitPct);
  const lean = used.map(r => ({ idx: r.idx, di: r.di, day: r.day, side: r.side, testNo: r.testNo, t: r.t, lv: ST.packLv(r.lv), known: known(r), prior: prep.days[r.di].d.prior.length > 0, m2Low: r.m2Low, m2High: r.m2High, ctx: r.ctx, c: r.c }));
  const ohlc = Object.fromEntries(prep.days.map(({ d }) => [d.day, { o: d.o, h: d.h, l: d.l, c: d.c, to: d.to, tick: d.tick }]));
  parentPort.postMessage({ type: 'done', result: {
    params: p, rows: lean, ohlc, lta, ltaDays, found: rows.length, bars, dayCount, split, days: dayList, tick,
    coverage: { root: p.root, files: files.length, days: dayCount, from: dayList[0] || null, to: dayList[dayCount - 1] || null, bars: ST.periodsOf(ST.weekdays(dayList[0], dayList[dayCount - 1]), dayList), same, excluded: [...prep.excluded, ...broken], contracts: [...new Set(prep.days.map(x => x.d.contract).filter(Boolean))] },
    splitInfo: { isDays: split, oosDays: dayCount - split, isTo: dayList[split - 1] || null, oosFrom: dayList[split] || null }
  } });
} catch (error) {
  parentPort.postMessage({ type: 'error', error: String(error && error.message || error) });
}
