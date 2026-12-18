'use strict';
// Syntetický den verze 2 (tvar souboru z deníku). Ceny se zadávají v ticích
// od základu 20 000 (= 5 000,00), ať jde výsledek spočítat v hlavě.
const D = require('../../app/retest-detect.js');
const BASE = 20000, TICK = 0.25, MIN = 60000;
const px = t => (BASE + t) * TICK;

// Půlhodiny před oknem: [[cena, objem], …]. Výchozí = zóna kolem 0 s VPOC 0.
const ZONE = [[-4, 50], [-3, 50], [-2, 100], [-1, 100], [0, 400], [1, 100], [2, 100], [3, 50], [4, 50]];

// bars = [[o, h, l, c, delta, vpoc, v?], …] od 15:30; zbytek okna doplní klid na ceně `rest`.
function marketDay(bars, opts = {}) {
  const day = opts.day || '2026-11-10', halves = opts.halves || [ZONE, ZONE];
  const open = D.zoned(day, '15:30', 'Europe/Berlin');
  const out = [], bars30m = [];
  halves.forEach((prof, k) => {
    const end = open - (halves.length - 1 - k) * 30 * MIN, vol = prof.reduce((a, r) => a + r[1], 0);
    const lo = Math.min(...prof.map(r => r[0])), hi = Math.max(...prof.map(r => r[0])), top = Math.max(...prof.map(r => r[1]));
    bars30m.push({ t: new Date(end).toISOString(), o: px(lo), h: px(hi), l: px(lo), c: px(hi), v: vol, delta: 0, vpoc: prof.filter(r => r[1] === top).map(r => px(r[0])), profile: prof.map(r => [px(r[0]), r[1]]) });
    for (let m = 29; m >= 0; m--) out.push({ t: new Date(end - m * MIN).toISOString(), o: px(lo), h: px(hi), l: px(lo), c: px(hi), v: vol / 30, delta: 0, vpoc: [px(0)] });
  });
  const rest = opts.rest === undefined ? bars[bars.length - 1][3] : opts.rest;
  const all = [...bars];
  while (all.length < (opts.count || 90)) all.push([rest, rest, rest, rest, 0, rest]);
  all.forEach(([o, h, l, c, delta, vpoc, v], i) => out.push({ t: new Date(open + (i + 1) * MIN).toISOString(), o: px(o), h: px(h), l: px(l), c: px(c), v: v || 100, delta, vpoc: delta === null ? null : [].concat(vpoc).map(px) }));
  return { v: 2, root: 'ES', instrumentFull: opts.contract || 'ES 12-26', day, tickSize: TICK, ticksComplete: true, bars: out, bars30m };
}

// Zrcadlový den (short): každá cena x → −x, delta → −delta.
function mirrorFile(f) {
  const m = p => -(p / TICK - BASE), q = p => px(m(p));
  const bar = b => ({ ...b, o: q(b.o), h: q(b.l), l: q(b.h), c: q(b.c), delta: b.delta === null ? null : -b.delta, vpoc: b.vpoc && b.vpoc.map(q) });
  return { ...f, bars: f.bars.map(bar), bars30m: f.bars30m.map(b => ({ ...bar(b), profile: b.profile.map(r => [q(r[0]), r[1]]).sort((a, c) => a[0] - c[0]) })) };
}

module.exports = { marketDay, mirrorFile, px, ZONE, FIRST: 60 };
