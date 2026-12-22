'use strict';
// M2 retest – detektor (docs/ZADANI_LAB_M2_RETEST.md §2). Čisté funkce nad
// souborem dne verze 2 z deníku (svíčky 1 min s deltou a VPOC, 30min svíčky
// s profilem). Ceny se počítají v celých ticích. Short = zrcadlo: ceny a delta
// se otočí a běží TÝŽ kód jako long, takže pravidla jsou z definice stejná.
//
// ŽÁDNÁ DATA Z BUDOUCNOSTI: každá hodnota „k okamžiku i“ bere jen svíčky
// s indexem ≤ i a 30min svíčky, které do té doby skončily.

(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.LabRetestDetect = api;
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {

  const MIN = 60000;
  const TICKS = { ES: 0.25, MES: 0.25, NQ: 0.25, MNQ: 0.25 };

  // ------------------------------------------------------------- čas

  const fmtCache = new Map(), offCache = new Map();
  function localExact(ms, zone) {
    let f = fmtCache.get(zone);
    if (!f) {
      f = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
      fmtCache.set(zone, f);
    }
    const p = Object.fromEntries(f.formatToParts(ms).map(x => [x.type, Number(x.value)]));
    return Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute, p.second);
  }
  // Posun pásma se mění jen na celou hodinu UTC (letní čas), proto stačí jeden výpočet na hodinu. Výsledek je
  // stejný jako přímý převod (na celé sekundy dolů).
  function localMs(ms, zone) {
    const h = Math.floor(ms / 3600000), key = zone + h;
    let off = offCache.get(key);
    if (off === undefined) {
      if (offCache.size > 50000) offCache.clear();
      off = localExact(h * 3600000, zone) - h * 3600000;
      offCache.set(key, off);
    }
    return Math.floor(ms / 1000) * 1000 + off;
  }
  // Místní čas dne (YYYY-MM-DD, HH:MM) v pásmu → ms UTC.
  function zoned(day, hhmm, zone) {
    const noon = Date.parse(`${day}T12:00:00Z`);
    return Date.parse(`${day}T${hhmm}:00Z`) - (localMs(noon, zone) - noon);
  }
  const berlin = ms => new Date(localMs(ms, 'Europe/Berlin')).toISOString().slice(0, 16).replace('T', ' ');

  function windowOf(day, p) {
    if (p.window === 'fixed') return { from: zoned(day, p.winFrom, 'Europe/Berlin'), to: zoned(day, p.winTo, 'Europe/Berlin') };
    const open = zoned(day, '09:30', 'America/New_York');
    return { from: open, to: p.window === 'rth' ? zoned(day, '16:00', 'America/New_York') : open + p.openMinutes * MIN };
  }

  // ------------------------------------------------------------- profil

  // Profil = { base, vol } – objem na cenách od base (v ticích).
  function toProfile(rows) {
    let lo = Infinity, hi = -Infinity;
    for (const r of rows) { if (r[0] < lo) lo = r[0]; if (r[0] > hi) hi = r[0]; }
    if (!(hi >= lo)) return { base: 0, vol: new Float64Array(0) };
    const vol = new Float64Array(hi - lo + 1);
    for (const r of rows) vol[r[0] - lo] += r[1];
    return { base: lo, vol };
  }

  // Value area – stejné pravidlo jako deník (FJSnapshot.valueArea): VPOC = největší
  // objem (při shodě blíž středu), pak po jedné ceně na stranu s větším objemem.
  function valueArea(prof, pct) {
    const idx = [];
    let total = 0;
    for (let i = 0; i < prof.vol.length; i++) if (prof.vol[i] > 0) { idx.push(i); total += prof.vol[i]; }
    if (!idx.length) return null;
    const v = i => prof.vol[idx[i]];
    const mid = (idx.length - 1) / 2;
    let k = 0;
    for (let i = 1; i < idx.length; i++) if (v(i) > v(k) || (v(i) === v(k) && Math.abs(i - mid) < Math.abs(k - mid))) k = i;
    let lo = k, hi = k, sum = v(k);
    const target = total * pct / 100;
    while (sum < target) {
      const up = hi + 1 < idx.length ? v(hi + 1) : -1, down = lo > 0 ? v(lo - 1) : -1;
      if (up < 0 && down < 0) break;
      if (up >= down) { hi++; sum += up; } else { lo--; sum += down; }
    }
    return { vpoc: prof.base + idx[k], vah: prof.base + idx[hi], val: prof.base + idx[lo] };
  }

  // VA dne pro oba směry stejná: u zrcadla se počítá na skutečných cenách (shoda objemů
  // se jinak rozhodne opačně) a výsledek se otočí.
  function vaOf(d, prof, pct) {
    if (d.sign > 0) return valueArea(prof, pct);
    const va = valueArea({ base: -(prof.base + prof.vol.length - 1), vol: Float64Array.from(prof.vol).reverse() }, pct);
    return va && { vpoc: -va.vpoc, vah: -va.val, val: -va.vah };
  }

  function smooth(vol, width) {
    const half = Math.floor(width / 2), out = new Float64Array(vol.length);
    for (let i = 0; i < vol.length; i++) {
      let s = 0;
      for (let j = Math.max(0, i - half); j <= i + half && j < vol.length; j++) s += vol[j];
      out[i] = s / (2 * half + 1);
    }
    return out;
  }
  function medianOf(list) {
    if (!list.length) return null;
    const a = Float64Array.from(list).sort(), m = a.length >> 1;
    return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
  }

  // HVN = souvislé oblasti, kde vyhlazený objem ≥ k × medián cen s objemem.
  function hvnZones(prof, k, width) {
    const sm = smooth(prof.vol, width);
    const median = medianOf([...prof.vol].filter(v => v > 0));
    const zones = [];
    if (median > 0) {
      for (let i = 0; i < sm.length; i++) {
        if (sm[i] < k * median) continue;
        let j = i, max = sm[i];
        while (j + 1 < sm.length && sm[j + 1] >= k * median) { j++; if (sm[j] > max) max = sm[j]; }
        zones.push({ lo: prof.base + i, hi: prof.base + j, strength: max / median });
        i = j;
      }
    }
    return { zones, sm, median };
  }

  // LVN = souvislé oblasti s vyhlazeným objemem ≤ k × medián, které mají nad sebou i pod sebou ceny s objemem aspoň medián
  // (okraje profilu LVN nejsou).
  function lvnZones(prof, sm, median, k) {
    const zones = [];
    if (!(median > 0) || !(k > 0)) return zones;
    let first = 0, last = sm.length - 1;
    while (first <= last && sm[first] < median) first++;
    while (last >= first && sm[last] < median) last--;
    for (let i = first; i <= last; i++) {
      if (sm[i] > k * median) continue;
      let j = i;
      while (j + 1 <= last && sm[j + 1] <= k * median) j++;
      zones.push({ lo: prof.base + i, hi: prof.base + j, strength: null });
      i = j;
    }
    return zones;
  }

  // ------------------------------------------------------------- den

  const toTicks = (price, tick) => Math.round(price / tick);


  // Soubor dne → den v ticích. Vrací { ok:true, … } nebo { ok:false, reason }.
  function prepareDay(file, p) {
    const day = file && file.day;
    const bad = reason => ({ ok: false, day, reason });
    if (!file || !Array.isArray(file.bars) || !file.bars.length) return bad('bez svíček');
    const tick = Number(file.tickSize) > 0 ? Number(file.tickSize) : TICKS[file.root];
    if (!tick) return bad('neznámá velikost ticku');
    if (!(file.v >= 2)) return bad('bez delty a VPOC (starší soubor)');
    const n = file.bars.length;
    const F = () => new Float64Array(n), I = () => new Int32Array(n);
    const d = { ok: true, day, root: file.root, contract: file.instrumentFull || '', tick, n, sign: 1, end: F(), o: I(), h: I(), l: I(), c: I(), v: F(), delta: F(), vpHi: F(), vpLo: F() };
    file.bars.forEach((b, i) => {
      d.end[i] = Date.parse(b.t);
      d.o[i] = toTicks(b.o, tick); d.h[i] = toTicks(b.h, tick); d.l[i] = toTicks(b.l, tick); d.c[i] = toTicks(b.c, tick);
      d.v[i] = Number(b.v) || 0;
      const m = b.delta !== null && b.delta !== undefined && Array.isArray(b.vpoc) && b.vpoc.length > 0;
      d.delta[i] = m ? b.delta : NaN;
      d.vpHi[i] = m ? toTicks(Math.max(...b.vpoc), tick) : NaN;
      d.vpLo[i] = m ? toTicks(Math.min(...b.vpoc), tick) : NaN;
    });
    d.halves = (file.bars30m || []).filter(b => Array.isArray(b.profile) && b.profile.length)
      .map(b => ({ end: Date.parse(b.t), vpoc: (b.vpoc || []).map(x => toTicks(x, tick)), rows: b.profile.map(r => [toTicks(r[0], tick), r[1]]) }));

    const w = windowOf(day, p);
    let from = -1, to = -1, nulls = 0;
    for (let i = 0; i < n; i++) {
      if (d.end[i] - MIN < w.from || d.end[i] > w.to) continue;
      if (from < 0) from = i;
      to = i;
      if (Number.isNaN(d.delta[i])) nulls++;
    }
    // Strategy tester prochází celý den: zkrácená seance (svátky v USA) se měří jen do svého konce, jinak by den vypadl.
    const sessEnd = Date.parse(file.sessionEnd), until = p.needZone === false && sessEnd > w.from ? Math.min(w.to, sessEnd) : w.to;
    const count = from < 0 ? 0 : to - from + 1, expected = (until - w.from) / MIN;
    if (!count) return bad('v okně nejsou svíčky');
    if (nulls / count * 100 > p.maxNullPct) return bad(`bez delty ${nulls} z ${count} svíček v okně`);
    if (count < expected * 0.9) return bad(`v okně jen ${count} z ${expected} svíček`);
    const before = d.halves.filter(h => h.end <= w.from);
    if (!before.length) return bad('chybí 30min svíčky před oknem');
    // Která půlhodina s profilem minutu pokrývá (∞ = žádná, třeba kvůli díře v ticích).
    d.halfEnd = Float64Array.from(d.end, e => { const h = d.halves.find(x => e <= x.end && e > x.end - 30 * MIN); return h ? h.end : Infinity; });
    // Dopoledne s dírami by dalo špatné HVN: podíl objemu do začátku okna, který žádná půlhodina s profilem nepokrývá.
    let vEst = 0, vBars = 0;
    for (let i = 0; i < n && d.end[i] <= w.from; i++) { vBars += d.v[i]; if (!(d.halfEnd[i] <= w.from)) vEst += d.v[i]; }
    const estPct = vBars > 0 ? vEst / vBars * 100 : 0;
    if (estPct > p.maxEstPct + 1e-9) return bad(`profil před oknem by byl z ${Math.round(estPct)} % odhadnutý (chybí 30min svíčky)`);
    d.from = from; d.to = to; d.open = zoned(day, '09:30', 'America/New_York');
    d.prior = [];   // zóny minulých dnů (doplní LabRetestEval.prepareDays)
    // Bez LTA se den nevyřadí tady (musí dál sloužit jako včerejšek a ATR), jen označí – vyřadí ho prepareDays.
    if (p.zoneSource && p.zoneSource !== 'profile') {
      d.lta = ltaZones(file, tick, p);
      d.noLta = file.lta === 'unreadable' ? 'archiv LTA úrovní nejde přečíst'
        : !file.lta ? 'pro den není archiv LTA úrovní'
        : !d.lta.some(v => v.zones.length) ? `archiv nemá LTA úrovně kontraktu ${file.instrumentFull || file.root}`
        : !d.lta.some(v => v.from <= w.to && v.zones.length) ? 'LTA úrovně kontraktu dne vznikly až po okně' : null;
    }
    d.memo = new Map();
    return d;
  }

  // Zrcadlo pro short: cena → −cena, delta → −delta.
  function mirror(d) {
    const neg = a => Int32Array.from(a, x => -x), negF = a => Float64Array.from(a, x => -x);
    return {
      ...d, sign: -d.sign, o: neg(d.o), h: neg(d.l), l: neg(d.h), c: neg(d.c), delta: negF(d.delta), vpHi: negF(d.vpLo), vpLo: negF(d.vpHi),
      halves: d.halves.map(x => ({ end: x.end, vpoc: x.vpoc.map(v => -v), rows: x.rows.map(r => [-r[0], r[1]]) })),
      prior: (d.prior || []).map(z => ({ ...z, lo: -z.hi, hi: -z.lo })),
      lta: d.lta ? d.lta.map(v => ({ from: v.from, zones: v.zones.map(z => ({ ...z, lo: -z.hi, hi: -z.lo })) })) : d.lta, memo: new Map()
    };
  }

  // Stav trhu na konci svíčky i (jen z dat do té doby).
  // Rozběhnutá (nebo chybějící) půlhodina nemá v datech profil → objem jejích
  // minut se rozloží rovnoměrně mezi low a high svíčky (jediný odhad, jen do HVN / VA dne).
  function stateAt(d, i, p) {
    const hit = d.memo.get(i);
    if (hit) return hit;
    const T = d.end[i];
    const halves = d.halves.filter(h => h.end <= T);
    const rows = [];
    for (const h of halves) for (const r of h.rows) rows.push(r);
    for (let k = 0; k <= i; k++) {
      if (d.halfEnd[k] <= T) continue;
      const w = d.h[k] - d.l[k] + 1;
      for (let x = d.l[k]; x <= d.h[k]; x++) rows.push([x, d.v[k] / w]);
    }
    const prof = toProfile(rows);
    const { zones: hvn, sm, median } = hvnZones(prof, p.hvnK, p.hvnSmooth);
    // Síla zóny = největší vyhlazený objem uvnitř ÷ medián profilu dne.
    const strength = (lo, hi) => {
      let m = 0;
      for (let x = lo; x <= hi; x++) { const v = sm[x - prof.base]; if (v > m) m = v; }
      return median > 0 ? m / median : null;
    };
    // Obchodovalo se po čase `since` do svíčky `until` v pásmu [lo, hi]?
    const touched = (since, lo, hi, until) => {
      for (let k = until; k >= 0 && d.end[k] > since; k--) if (d.l[k] <= hi && d.h[k] >= lo) return true;
      return false;
    };
    const va30 = [], vpoc30 = [];
    for (const h of halves) {
      if (h.va === undefined) h.va = vaOf(d, toProfile(h.rows), p.vaPct);
      if (h.va) va30.push({ lo: h.va.val, hi: h.va.vah, end: h.end });
      for (const v of h.vpoc) vpoc30.push({ lo: v, hi: v, end: h.end });
    }
    let pv = 0, pv2 = 0, vol = 0, high = -Infinity, low = Infinity;
    for (let k = 0; k <= i; k++) {
      const tp = (d.h[k] + d.l[k] + d.c[k]) / 3;
      pv += tp * d.v[k]; pv2 += tp * tp * d.v[k]; vol += d.v[k];
      if (d.h[k] > high) high = d.h[k];
      if (d.l[k] < low) low = d.l[k];
    }
    const s = { i, hvn, lvn: p.needZone === false ? lvnZones(prof, sm, median, p.lvnK) : [], va30, vpoc30, day: vaOf(d, prof, p.vaPct), vwap: vol > 0 ? pv / vol : null, vwapSd: vol > 0 ? Math.sqrt(Math.max(0, pv2 / vol - (pv / vol) ** 2)) : null, high, low, strength, touched };
    d.memo.set(i, s);
    return s;
  }

  // ------------------------------------------------------------- zóny celého dne (pro další dny)

  // Celý den (i vyřazený oknem) → zóny pro DALŠÍ dny, ve skutečných cenách (ticky long):
  // VA, VPOC a HVN profilu dne a VPOC 30min svíček, na které se do konce dne nesáhlo.
  // Chybějící půlhodiny se doplní z minut stejně jako ve stateAt. Bez 30min svíček null.
  function dayLevels(file, p) {
    if (!file || !(file.v >= 2) || !Array.isArray(file.bars) || !file.bars.length) return null;
    const tick = Number(file.tickSize) > 0 ? Number(file.tickSize) : TICKS[file.root];
    const halves = (file.bars30m || []).filter(b => Array.isArray(b.profile) && b.profile.length);
    if (!tick || !halves.length) return null;
    // Useknutý den (třeba jen 20 minut) by dal falešné zóny a „nedotčené“ starší zóny → přeruší řetěz.
    const span = (Date.parse(file.sessionEnd) - Date.parse(file.sessionBegin)) / MIN;
    if (span > 0 && file.bars.length < span * 0.9) return null;
    const n = file.bars.length, end = new Float64Array(n), h = new Int32Array(n), l = new Int32Array(n);
    const rows = [], ends = halves.map(b => Date.parse(b.t));
    file.bars.forEach((b, i) => { end[i] = Date.parse(b.t); h[i] = toTicks(b.h, tick); l[i] = toTicks(b.l, tick); });
    for (const b of halves) for (const r of b.profile) rows.push([toTicks(r[0], tick), r[1]]);
    file.bars.forEach((b, i) => {
      if (ends.some(e => end[i] <= e && end[i] > e - 30 * MIN)) return;
      const w = h[i] - l[i] + 1, v = Number(b.v) || 0;
      for (let x = l[i]; x <= h[i]; x++) rows.push([x, v / w]);
    });
    const prof = toProfile(rows), { zones: hvn, sm, median } = hvnZones(prof, p.hvnK, p.hvnSmooth);
    const strength = (lo, hi) => { let m = 0; for (let x = lo; x <= hi; x++) { const v = sm[x - prof.base]; if (v > m) m = v; } return median > 0 ? m / median : null; };
    const zones = [], va = valueArea(prof, p.vaPct);
    if (va) {
      zones.push({ type: 'pVA', lo: va.val, hi: va.vah, strength: strength(va.val, va.vah) });
      zones.push({ type: 'pVPOC', lo: va.vpoc, hi: va.vpoc, strength: strength(va.vpoc, va.vpoc) });
    }
    for (const z of hvn) zones.push({ type: 'pHVN', lo: z.lo, hi: z.hi, strength: z.strength });
    if (p.needZone === false) for (const z of lvnZones(prof, sm, median, p.lvnK)) zones.push({ type: 'pLVN', lo: z.lo, hi: z.hi, strength: null });
    halves.forEach((b, k) => (b.vpoc || []).forEach(x => {
      const v = toTicks(x, tick);
      for (let i = 0; i < n; i++) if (end[i] - MIN >= ends[k] && l[i] <= v && h[i] >= v) return;
      zones.push({ type: 'pVPOC30', lo: v, hi: v, strength: strength(v, v) });
    }));
    return { ok: true, day: file.day, contract: file.instrumentFull || '', tick, h, l, zones };
  }

  // Dotkly se svíčky dne ceny zóny?
  const touchedDay = (L, lo, hi) => { for (let i = 0; i < L.h.length; i++) if (L.l[i] <= hi && L.h[i] >= lo) return true; return false; };

  // Zóny pro den z minulých dnů (chain = předchozí dny od včerejška, bez díry, stejný kontrakt):
  // zóna dne chain[k] platí, když na ni ve dnech chain[0 … k−1] nikdo nesáhl.
  function priorZones(chain) {
    const out = [];
    chain.forEach((L, k) => {
      for (const z of L.zones) if (!chain.slice(0, k).some(M => touchedDay(M, z.lo, z.hi))) out.push({ ...z, age: k + 1, from: L.day });
    });
    return out;
  }

  // ------------------------------------------------------------- LTA úrovně

  // Bez high / low dne a Asie (Adam 20. 12.). Skupina podle souboru úrovní.
  const LTA_SKIP = /^(ID HIGH|ID LOW)$|ASIE/i, LTA_SKIP_SRC = /ASvPOC/i;
  // Mikro a malé kontrakty mají stejné ceny jako velký → úrovně velkého.
  const LTA_ROOT = { MES: 'ES', MNQ: 'NQ', MYM: 'YM', M2K: 'RTY', MGC: 'GC', MCL: 'CL', FDXS: 'FDAX', FDXM: 'FDAX' };
  const ltaRoot = r => LTA_ROOT[r] || r;
  const LTA_GROUPS = [['LUDVIK', /LUDVIK/i], ['Gamma', /Gamma/i], ['ID', /IDYE/i], ['Y', /^(System|Local)\/Y/i], ['W', /^(System|Local)\/W/i], ['M', /^(System|Local)\/M(?!arket)/i],
    ['NS / LTL', /NS_LTL/i], ['ATR', /ATR/i], ['OPEN / SETT', /OPEN|SETT/i]];
  const ltaGroup = source => { const g = LTA_GROUPS.find(x => x[1].test(String(source || ''))); return g ? g[0] : 'jiné'; };

  // Verze úrovní dne → [{ from (ms), zones }] v ticích; jen kontrakt dne. Zóna LUDVIK: cena − zoneLower … cena + zoneUpper ticků,
  // úroveň bez zóny: cena ± ltaWidth ticků. Stejné úrovně ze dvou souborů (NS_LTL a NS_LTL50) jen jednou.
  function ltaZones(file, tick, p) {
    const lta = file.lta, out = [], root = ltaRoot(file.root), month = String(file.instrumentFull || '').split(/\s+/)[1] || null;
    if (!lta || !Array.isArray(lta.versions)) return out;
    // NT8 drží úrovně ve dvou složkách. Místní kopie (Local) se sama neobnovuje: když je tentýž soubor v System v kterékoli verzi dne,
    // platí jen System (Local/LUDVIK měl od 1. 11. 2026 stále stejných 13 starých zón; 19. 11. chyběl v jedné verzi System úplně).
    const system = new Set(lta.versions.flatMap(v => (v.levels || []).filter(l => l.root === root && /^System\//i.test(l.source || '')).map(l => l.source.slice(7).toUpperCase())));
    for (const v of lta.versions) {
      const from = Date.parse(v.from), seen = new Set(), zones = [];
      if (!Number.isFinite(from)) continue;
      for (const l of v.levels || []) {
        if (/^Local\//i.test(l.source || '') && system.has(l.source.slice(6).toUpperCase())) continue;
        if (l.root !== root || (month && String(l.instrument || '').split(/\s+/)[1] !== month) || LTA_SKIP.test(String(l.name || '').trim()) || LTA_SKIP_SRC.test(String(l.source || '')) || !Number.isFinite(l.price)) continue;
        const has = Number(l.zoneLower) > 0 || Number(l.zoneUpper) > 0, x = l.price / tick;
        const lo = Math.floor(x + 1e-9) - (has ? Number(l.zoneLower) || 0 : p.ltaWidth), hi = Math.ceil(x - 1e-9) + (has ? Number(l.zoneUpper) || 0 : p.ltaWidth);
        const name = /^\d+\/\d+ - /.test(l.name) ? 'Gamma (čas)' : String(l.name).trim(), k = name + '|' + lo + '|' + hi;
        if (seen.has(k)) continue;
        seen.add(k);
        zones.push({ type: 'LTA', name, group: ltaGroup(l.source), price: l.price, lo, hi });
      }
      out.push({ from, zones });   // i prázdná verze: přepíše starší
    }
    return out.sort((a, b) => a.from - b.from);
  }

  // ------------------------------------------------------------- M2, zóna, testy

  // Pravidla M2 z Adamova indikátoru M2_Zones (CW charts, 1.2.4), režim HH/LL/OB/GAP nebo všichni čekající:
  // kandidát = svíčka se zavřením pod 50 % rozpětí, čeká bez limitu, dokud nepřijde potvrzení (celá svíčka nad jejím high)
  // nebo zavření pod jejím low. Vítěz potvrzení: 123Gap (kandidát o 2 svíčky zpět) > čeká-li outside svíčka, jen ona
  // > nejnižší high (shoda = novější); ostatní čekající se zahodí. Běží od začátku dne, vrací M2 z okna.
  function findM2Zones(d, p) {
    const out = [], best = p.m2Mode === 'best';
    let wait = [];
    for (let j = 0; j <= d.to; j++) {
      const ok = wait.filter(x => d.l[j] > d.h[x.i]);
      if (ok.length) {
        const newest = ok[ok.length - 1];
        let win = newest;
        if (best) {
          const outside = wait.some(x => x.outside), pool = outside ? ok.filter(x => x.outside) : ok;
          win = ok.find(x => x.i === j - 2) || pool.reduce((a, x) => (!a || d.h[x.i] <= d.h[a.i] ? x : a), null);
        }
        if (win) {
          if (win.i >= d.from) out.push({ m2: win.i, confirm: j });
          wait = best ? [] : wait.filter(x => x.i > win.i);
        }
      }
      wait = wait.filter(x => !(d.c[j] < d.l[x.i]));
      if (2 * d.c[j] < d.h[j] + d.l[j]) wait.push({ i: j, outside: j > 0 && d.h[j] >= d.h[j - 1] && d.l[j] <= d.l[j - 1] && (d.h[j] > d.h[j - 1] || d.l[j] < d.l[j - 1]) });
    }
    return out;
  }

  // Původní pravidlo Labu (m2Mode last): M2 = poslední negativní svíčka před potvrzením; potvrzení = celá svíčka nad
  // jejím high, nejvýš K svíček po ní, a mezi nimi nikdo nezavřel pod M2.
  function findM2(d, p) {
    if (p.m2Mode !== 'last') return findM2Zones(d, p);
    const out = [];
    let last = -1;
    for (let j = d.from; j <= d.to; j++) {
      if (last >= 0 && j - last <= p.K && d.l[j] > d.h[last] && !(out.length && out[out.length - 1].m2 === last)) {
        let ok = true;
        for (let k = last + 1; k < j; k++) if (d.c[k] < d.l[last]) ok = false;
        if (ok) out.push({ m2: last, confirm: j });
      }
      if (d.c[j] < d.o[j]) last = j;
    }
    return out;
  }

  // Zóny, nad které potvrzující svíčka zavřela a které nezačínají až nad hranou
  // M2 (její high). Od nejbližší hraně, při shodě dřív blíž tělu M2, pak silnější.
  function zonesFor(d, m, p) {
    const s = stateAt(d, m.confirm, p), L = d.l[m.m2], H = d.h[m.m2], list = [];
    const add = (type, z) => {
      if (!(d.c[m.confirm] > z.hi) || z.lo > H) return;
      const overlap = z.hi >= L;
      if (!overlap && L - z.hi > (p.maxZoneGap == null ? Infinity : p.maxZoneGap)) return;
      list.push({
        type, lo: z.lo, hi: z.hi, strength: z.strength == null ? s.strength(z.lo, z.hi) : z.strength,
        tested: z.end == null ? null : s.touched(z.end, z.lo, z.hi, m.m2 - 1),
        overlap, edgeDist: Math.max(0, H - z.hi), gap: overlap ? 0 : L - z.hi, age: z.age || 0, from: z.from || null, name: z.name || null, group: z.group || null
      });
    };
    if (p.zoneSource !== 'lta') {
      s.va30.forEach(z => add('VA30', z));
      s.vpoc30.forEach(z => add('VPOC30', z));
      s.hvn.forEach(z => add('HVN', z));
      // Zóny minulých dnů: na začátku dne netestované; test dnes před M2 → tested.
      for (const z of d.prior || []) add(z.type, { ...z, end: -Infinity });
    }
    // LTA: verze platná při zavření potvrzující svíčky; dotyk dnes před M2 → tested.
    if (d.lta && d.lta.length) {
      let v = null;
      for (const x of d.lta) if (x.from <= d.end[m.confirm]) v = x;
      if (v) for (const z of v.zones) add('LTA', { ...z, end: -Infinity });
    }
    return list.sort((a, b) => a.edgeDist - b.edgeDist || a.gap - b.gap || (b.strength || 0) - (a.strength || 0));
  }

  // Strategy tester (p.needZone === false): M2 zónu nepotřebuje, hladiny jsou jen filtr. Hladina „u M2“ = M2 se jí
  // dotýká, nebo leží nejvýš maxZoneGap ticků pod low M2 (short zrcadlově nad high). Hladina celá nad M2 se nebere.
  function levelsNear(d, m, p) {
    const s = stateAt(d, m.confirm, p), L = d.l[m.m2], H = d.h[m.m2], list = [];
    const add = (type, z, since) => {
      const gap = Math.max(0, L - z.hi);
      if (z.lo > H || gap > p.maxZoneGap) return;
      // HVN se mění s každou svíčkou, „netestovaná“ u něj nedává smysl.
      list.push({ type, lo: z.lo, hi: z.hi, gap, tested: since === null ? null : s.touched(since, z.lo, z.hi, m.m2 - 1), age: z.age || 0, name: z.name || null, group: z.group || null });
    };
    s.va30.forEach(z => add('VA30', z, z.end));
    s.vpoc30.forEach(z => add('VPOC30', z, z.end));
    s.hvn.forEach(z => add('HVN', z, null));
    s.lvn.forEach(z => add('LVN', z, null));
    for (const z of d.prior || []) add(z.type, z, -Infinity);
    const v = ltaAt(d.lta, d.end[m.confirm]);
    if (v) for (const z of v.zones) add('LTA', z, -Infinity);
    return list.sort((a, b) => a.gap - b.gap || (a.hi - a.lo) - (b.hi - b.lo));
  }
  // Druhy hladin testeru; pořadí = číslo druhu v levelsUnder.
  const LEVEL_KINDS = [...LTA_GROUPS.map(g => 'lta:' + g[0]), 'lta:jiné', 'VPOC30', 'pVPOC30', 'pVPOC', 'VA30', 'pVA', 'HVN', 'pHVN', 'LVN', 'pLVN', 'VWAP', 'VWAP1', 'VWAP2', 'VWAP3'];
  // Všechny hladiny známé na konci svíčky i: { kind, type, name, group, lo, hi, age } v ticích.
  function levelsAt(d, i, p) {
    const s = stateAt(d, i, p), out = [];
    const add = (type, z) => out.push({ kind: type === 'LTA' ? 'lta:' + z.group : type, type, name: z.name || null, group: z.group || null, lo: z.lo, hi: z.hi, age: z.age || 0, end: z.end || null });
    // VWAP dne od začátku seance a odchylky ±1, 2, 3 σ (objemově vážená směrodatná odchylka typické ceny), zaokrouhleno na tick.
    if (s.vwap !== null) {
      const vw = (type, name, v) => add(type, { lo: Math.round(v), hi: Math.round(v), name });
      vw('VWAP', 'VWAP', s.vwap);
      for (const k of [1, 2, 3]) { vw('VWAP' + k, `VWAP +${k}σ`, s.vwap + k * s.vwapSd); vw('VWAP' + k, `VWAP −${k}σ`, s.vwap - k * s.vwapSd); }
    }
    s.va30.forEach(z => add('VA30', z)); s.vpoc30.forEach(z => add('VPOC30', z)); s.hvn.forEach(z => add('HVN', z)); s.lvn.forEach(z => add('LVN', z));
    for (const z of d.prior || []) add(z.type, z);
    const v = ltaAt(d.lta, d.end[i]);
    if (v) for (const z of v.zones) add('LTA', z);
    return out;
  }
  // Hladiny, za které jde dát SL vstupu na ceně price: dolní hrana pod vstupem, nejvýš UNDER_MAX ticků.
  // [druh, lo, hi, druh, lo, hi, …] – tisíce řádků, proto jedno pole čísel.
  const UNDER_MAX = 400;
  function levelsUnder(d, i, p, price) {
    const out = [];
    for (const z of levelsAt(d, i, p)) if (z.lo < price && price - z.lo <= UNDER_MAX) out.push(LEVEL_KINDS.indexOf(z.kind), z.lo, z.hi);
    return Int32Array.from(out);
  }
  // Verze LTA úrovní platná v čase t (null = žádná).
  function ltaAt(lta, t) { let v = null; for (const x of lta || []) if (x.from <= t) v = x; return v; }

  // Všechny výskyty dne v jednom směru: každý návrat k M2 = jeden výskyt.
  // Nový test až po opuštění (celá svíčka nad high M2) a novém dotyku.
  function detectSide(d, p) {
    const out = [], stats = { m2: 0, withZone: 0, noTest: 0 };
    for (const m of findM2(d, p)) {
      stats.m2++;
      const free = p.needZone === false, zones = free ? levelsNear(d, m, p) : zonesFor(d, m, p);
      if (!free && !zones.length) continue;
      stats.withZone++;
      const L = d.l[m.m2], H = d.h[m.m2], HT = H + (p.testTicks || 0);
      let outside = true, end = d.to, broken = false, since = m.confirm;
      const tests = [];
      for (let k = m.confirm + 1; k <= d.to; k++) {
        if (d.l[k] > HT) outside = true;
        else if (outside) {
          let top = -Infinity;
          for (let x = since; x < k; x++) top = Math.max(top, d.h[x]);
          tests.push({ test: k, pullback: top - d.l[k] });
          since = k + 1;
          outside = false;
        }
        if (d.c[k] < L) { end = k; broken = true; break; }
      }
      if (!tests.length) stats.noTest++;
      tests.forEach((t, i) => out.push({
        day: d.day, side: d.sign > 0 ? 'long' : 'short', m2: m.m2, confirm: m.confirm, test: t.test, testNo: i + 1, pullback: t.pullback,
        lo: L, hi: H, sigEnd: i + 1 < tests.length ? tests[i + 1].test - 1 : end, validEnd: end, broken, zone: free ? null : zones[0], zonesMore: free ? null : zones.length - 1, zones
      }));
    }
    return { occurrences: out, stats };
  }

  return { UNDER_MAX, ltaRoot, LTA_GROUPS: LTA_GROUPS.map(g => g[0]).concat('jiné'), ltaZones, prepareDay, dayLevels, priorZones, mirror, stateAt, findM2, zonesFor, levelsNear, levelsAt, levelsUnder, LEVEL_KINDS, ltaAt, lvnZones, detectSide, valueArea, hvnZones, toProfile, medianOf, windowOf, zoned, berlin, MIN };
}));
