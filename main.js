'use strict';
// Backtest Lab – hlavní proces.
//
// READ-ONLY vůči deníku: zdroj dat (ai-export) se jen čte (fs.readFileSync,
// fs.readdirSync, fs.statSync, fs.watch). Zapisují jen dvě funkce: writeViews()
// – uživatelské pohledy ve vlastní složce Labu (assertLabWritable) a
// writeExportCsv() – CSV, které si uživatel uloží přes dialog, nikdy do složek
// deníku (assertExportTarget). tests/readonly.test.js to kontroluje nad zdrojákem.

const { app, BrowserWindow, ipcMain, dialog, net } = require('electron');
const fs = require('fs');
const path = require('path');
const P = require('./lib/paths');
const U = require('./lib/updates');
const MK = require('./lib/market');
const DF = require('./lib/day-files');
const LX = require('./lib/lta-xml');
const { Worker } = require('worker_threads');
const RP = require('./app/retest-params.js');
const RE = require('./app/retest-eval.js');
const RD = require('./app/retest-detect.js');
const ST = require('./app/st-core.js');

// Vlastní userData Labu (%APPDATA%\backtest-lab) – nastavuje se před 'ready',
// aby ani cache Chromia nevznikla jinde. Kdyby vyšla stejná jako u deníku,
// aplikace se nespustí.
const APP_DATA = app.getPath('appData');
const LAB_DIR = P.labUserDataDir(APP_DATA);
const JOURNAL_DIR = P.journalUserDataDir(APP_DATA);
if (P.isInside(LAB_DIR, JOURNAL_DIR) || P.isInside(JOURNAL_DIR, LAB_DIR)) {
  throw new Error('Složka Labu se nesmí překrývat se složkou deníku.');
}
app.setPath('userData', LAB_DIR);

const VIEWS_FILE = path.join(LAB_DIR, 'views.json');
// Co se o pohledu ukládá a jak se to čistí: app/views.js (sdílí ho i okno).
// Nic o obchodech.
const { sanitizeViews } = require('./app/views.js');

let mainWindow = null;
let watcher = null;
let watchTimer = null;

// ------------------------------------------------------------- pohledy

function readViews() {
  try {
    const data = JSON.parse(fs.readFileSync(VIEWS_FILE, 'utf8'));
    return data && typeof data === 'object' ? data : {};
  } catch {
    return {};
  }
}

function sourceInfo(views = readViews()) {
  return P.resolveSourceDir({
    appData: APP_DATA,
    override: views.sourceDir || null,
    readFile: f => fs.readFileSync(f, 'utf8'),
    exists: d => fs.existsSync(d)
  });
}

// Zápis pohledů – jediný soubor, který Lab píše sám od sebe.
function writeViews(views) {
  const clean = sanitizeViews(views);
  const { dir: src, origin } = sourceInfo(clean);
  // Rodič zdroje je datová složka deníku jen u jeho vlastního umístění. U volně zvolené
  // složky exportu to může být i celý disk – pak by neprošel ani zápis do složky Labu.
  const forbidden = [JOURNAL_DIR, src, origin === 'journal-custom' || origin === 'default' ? path.dirname(src) : null];
  P.assertLabWritable(VIEWS_FILE, { labDir: LAB_DIR, forbidden });
  const temp = VIEWS_FILE + '.tmp';
  P.assertLabWritable(temp, { labDir: LAB_DIR, forbidden });
  fs.mkdirSync(LAB_DIR, { recursive: true });
  fs.writeFileSync(temp, JSON.stringify(clean, null, 2), 'utf8');
  fs.renameSync(temp, VIEWS_FILE);
  return clean;
}

// ------------------------------------------------------------- M2 retest (průchod historií)
//
// Výpočet běží ve workeru, výsledek se drží jen v paměti podle parametrů a dat.

let retestWorker = null;
const retestCache = new Map();   // klíč → výsledek (posledních 6 běhů)

// Starší LTA zóny: složka s XML a / nebo ZIP; co kde je.
function ltaArchiveInfo({ dir, zip }) {
  const info = list => ({ files: list.length, from: list.length ? list[0].day : null, to: list.length ? list[list.length - 1].day : null });
  let broken = null;
  if (zip) try { LX.zipEntries(fs.readFileSync(zip)); } catch (error) { broken = error.code === 'ENOENT' ? 'Soubor neexistuje.' : `ZIP nejde přečíst (${error.message})`; }
  return { dir: dir ? { path: dir, ...info(LX.listArchive(fs, dir)) } : null, zip: zip ? { path: zip, error: broken, ...info(LX.listArchive(fs, null, zip)) } : null };
}

function marketRoots() {
  const { dir, origin } = sourceInfo();
  return { dir, origin, roots: MK.listMarket(fs, dir) };
}

function retestPlan(params) {
  const p = RP.clean(params);
  const { dir, roots } = marketRoots();
  const root = roots.find(r => r.root === p.root);
  const all = root ? root.days : [];
  // Dny před začátkem se načtou jen kvůli včerejšku a ATR (20 dní + rezerva).
  const first = p.from ? Math.max(0, all.findIndex(d => d.day >= p.from) - 25) : 0;
  const start = p.from && !all.some(d => d.day >= p.from) ? all.length : first;
  let files = all.slice(start).filter(d => !p.to || d.day <= p.to);
  let ltaKey = '';
  if (p.zoneSource !== 'profile') {
    const lta = MK.ltaFor(fs, dir, files);
    // Den bez archivu deníku bere starší XML ze složky a ZIPu (views.ltaArchiveDir / ltaArchiveZip), když je uživatel zvolil.
    const { ltaArchiveDir: xmlDir, ltaArchiveZip: xmlZip } = readViews(), archive = xmlDir || xmlZip ? LX.listArchive(fs, xmlDir, xmlZip) : [];
    files = files.map((f, i) => ({ ...f, lta: lta[i], ltaPrev: lta.slice(Math.max(0, i - 3), i).filter(Boolean), ltaXml: archive.length ? LX.filesFor(archive, f.day) : null }));
    ltaKey = '|lta' + MK.signature(lta.filter(Boolean)) + (archive.length ? '|xml' + xmlDir + '|' + xmlZip + MK.signature(archive.map(x => ({ ...x, day: x.base + x.day }))) : '');
  }
  return { params: p, dir, files, key: RP.keyOf(p) + '|' + dir + '|' + MK.signature(files) + ltaKey, roots: roots.map(r => ({ root: r.root, days: r.days.length, from: r.days[0].day, to: r.days[r.days.length - 1].day })) };
}

function retestProgress(message) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('retest:progress', message);
}

function stopRetest() {
  const w = retestWorker;
  retestWorker = null;
  if (w) w.terminate();
}

function runRetest(params) {
  const plan = retestPlan(params);
  if (!plan.files.length) return Promise.resolve({ ok: false, error: `Pro ${plan.params.root} nejsou v exportu deníku žádné dny trhu.` });
  if (retestCache.has(plan.key)) return Promise.resolve({ ok: true, cached: true, key: plan.key, result: retestCache.get(plan.key) });
  stopRetest();
  return new Promise(resolve => {
    const worker = new Worker(path.join(__dirname, 'lib', 'retest-worker.js'), { workerData: { files: plan.files, params: plan.params }, resourceLimits: { maxOldGenerationSizeMb: 4096 } });
    retestWorker = worker;
    const finish = answer => { if (retestWorker === worker) retestWorker = null; resolve(answer); };
    worker.on('message', m => {
      if (retestWorker !== worker) return;
      if (m.type === 'progress') return retestProgress(m);
      if (m.type === 'error') return finish({ ok: false, error: m.error });
      retestCache.set(plan.key, m.result);
      if (retestCache.size > 6) retestCache.delete(retestCache.keys().next().value);
      finish({ ok: true, cached: false, key: plan.key, result: m.result });
    });
    worker.on('error', error => finish({ ok: false, error: error.message }));
    worker.on('exit', () => finish({ ok: false, cancelled: true, error: 'Výpočet byl zastaven.' }));
  });
}

// ------------------------------------------------------------- Strategy tester
//
// Worker jednou projde dny (detektor + simulace), řádky a minutové close zůstanou
// v paměti podle klíče dat; filtry a rozsahy se pak počítají tady (rychlé).

let testerWorker = null;
const testerData = new Map();   // klíč → { data, ema } (jen poslední: řádky se signály mají stovky MB)

function stopTester() {
  const w = testerWorker;
  testerWorker = null;
  if (w) w.terminate();
}

function prepareTester(params) {
  const plan = retestPlan(params);
  if (testerData.has(plan.key)) return Promise.resolve({ ok: true, key: plan.key, info: testerInfo(testerData.get(plan.key).data) });
  if (!plan.files.length) return Promise.resolve({ ok: false, error: `Pro ${plan.params.root} nejsou v exportu deníku žádné dny trhu.` });
  stopTester();
  return new Promise(resolve => {
    const worker = new Worker(path.join(__dirname, 'lib', 'tester-worker.js'), { workerData: { files: plan.files, params: plan.params }, resourceLimits: { maxOldGenerationSizeMb: 4096 } });
    testerWorker = worker;
    const finish = answer => { if (testerWorker === worker) testerWorker = null; resolve(answer); };
    worker.on('message', m => {
      if (testerWorker !== worker) return;
      if (m.type === 'progress') { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('tester:progress', m); return; }
      if (m.type === 'error') return finish({ ok: false, error: m.error });
      testerData.clear();   // stará sada pryč dřív, než se drží nová (stovky MB)
      testerData.set(plan.key, { data: m.result, ema: ST.emaStore(m.result.bars), simulate: ST.simulator(m.result.ohlc, m.result.params), cache: {}, files: plan.files });
      finish({ ok: true, key: plan.key, info: testerInfo(m.result) });
    });
    worker.on('error', error => finish({ ok: false, error: error.message }));
    worker.on('exit', () => finish({ ok: false, cancelled: true, error: 'Výpočet byl zastaven.' }));
  });
}

const testerInfo = d => ({ days: d.days, coverage: d.coverage, split: d.splitInfo, occurrences: d.found, tick: d.tick, ltaDays: d.ltaDays, hours: { from: d.params.winFrom, to: d.params.winTo } });

// Kombinace se počítají po kouscích, ať okno mezitím reaguje; nové nastavení starý běh zahodí.
let testerRunNo = 0;
async function runTester(key, cfg) {
  const no = ++testerRunNo;
  const held = testerData.get(key);
  if (!held) return { ok: false, error: 'Data testu už nejsou v paměti – načti je znovu.' };
  const d = held.data;
  try {
    const it = ST.runSteps(d.rows, held.ema, cfg, { split: d.dayCount ? d.split : 0, dayCount: d.dayCount, tick: d.tick || 1, seed: 7, simulate: held.simulate, cache: held.cache });
    for (let t = Date.now(); ;) {
      const x = it.next();
      if (x.done) return x.value;
      if (Date.now() - t < 60) continue;
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('tester:progress', { phase: 'run', ...x.value });
      await new Promise(r => setTimeout(r, 1));
      if (no !== testerRunNo) return { ok: false, cancelled: true, error: 'Nahradil ho novější výpočet.' };
      t = Date.now();
    }
  } catch (error) {
    return { ok: false, error: error.message };
  }
}

// Všechny zóny a hladiny dne, jak je zná test na konci svíčky `at` (ms), a svíčky dne pro graf. Počítá je tentýž kód jako test.
function testerDay(key, day, at) {
  const held = testerData.get(key), i = held ? held.files.findIndex(f => f.day === day) : -1;
  if (i < 0) return { ok: false, error: 'Den není v načtených datech.' };
  try {
    const p = { ...held.data.params, needZone: false, from: '', to: '' }, back = p.prevDays ? p.prevDays + 5 : 0;
    const raw = held.files.slice(Math.max(0, i - back), i + 1).map((f, k, a) => { try { return DF.readDay(fs, f); } catch (e) { if (k === a.length - 1) throw e; return { day: f.day }; } });
    const prep = RE.prepareDays(raw, p), hit = prep.days.find(x => x.d.day === day);
    if (!hit) return { ok: false, error: `Den test nepoužívá: ${(prep.excluded.find(x => x.day === day) || {}).reason || 'chybí data'}.` };
    const d = hit.d, file = raw[raw.length - 1];
    let n = d.end.findIndex(e => e > at);
    n = n < 0 ? d.n - 1 : Math.max(0, n - 1);
    const v = RD.ltaAt(d.lta, d.end[n]);
    return {
      // Svíčka = [konec, O, H, L, C, objem, delta, VPOC] přesně jak je v souboru dne (null = minuta bez ticků), pro ruční srovnání s NT8.
      ok: true, day, tick: d.tick, contract: d.contract, instrument: file.instrumentFull || d.contract, ticksComplete: file.ticksComplete !== false, at: d.end[n],
      bars: file.bars.map(b => [Date.parse(b.t), b.o, b.h, b.l, b.c, b.v, b.delta === undefined ? null : b.delta, b.vpoc && b.vpoc.length ? b.vpoc : null]),
      ticksUntil: file.ticksComplete === false && file.ticksUntil ? Date.parse(file.ticksUntil) : null,
      levels: RD.levelsAt(d, n, p).map(z => ({ ...z, lo: z.lo * d.tick, hi: z.hi * d.tick })),
      ltaFrom: !v ? null : { journal: held.files[i].lta && !(file.lta.versions.filter(x => Date.parse(x.from) <= d.end[n]).pop() || {}).fill ? v.from : null, files: file.lta.from || [], published: file.lta.published || null }
    };
  } catch (error) { return { ok: false, error: `Den se nepodařilo načíst (${error.message}).` }; }
}

// Jeden výskyt z dat testu pro graf (bez simulace).
function testerOccurrence(key, idx) {
  const held = testerData.get(key), row = held && held.data.rows[idx];
  if (!row) return null;
  // Bez kandidátů signálu a hladin (sdílené tabulky by se kopírovaly celé).
  return { idx: row.idx, day: row.day, side: row.side, testNo: row.testNo, t: row.t, m2Low: row.m2Low, m2High: row.m2High };
}

// Druhý a poslední zápis: CSV, které uživatel ukládá přes dialog.
function writeExportCsv(target, text) {
  const src = sourceInfo().dir;
  let cfg = null;
  try { cfg = JSON.parse(fs.readFileSync(path.join(JOURNAL_DIR, 'data-location.json'), 'utf8')); } catch { /* výchozí složka deníku */ }
  P.assertExportTarget(target, { forbidden: [JOURNAL_DIR, cfg && cfg.customDataDir, cfg && cfg.aiExportDir, src, LAB_DIR, readViews().ltaArchiveDir] });
  fs.writeFileSync(target, text, 'utf8');
}

async function exportRetest(key, kind) {
  const result = retestCache.get(key);
  if (!result) return { ok: false, error: 'Výsledek už není v paměti – spusť průchod znovu.' };
  const name = kind === 'constellations' ? 'konstelace' : 'vyskyty';
  const choice = await dialog.showSaveDialog(mainWindow, { title: 'Uložit CSV', defaultPath: path.join(app.getPath('documents'), `m2-retest-${name}-${result.params.root}-${result.coverage.to}.csv`), filters: [{ name: 'CSV', extensions: ['csv'] }] });
  if (choice.canceled || !choice.filePath) return { ok: false, cancelled: true };
  try {
    writeExportCsv(choice.filePath, kind === 'constellations' ? RE.constellationsCsv(result) : RE.occurrencesCsv(result));
    return { ok: true, file: choice.filePath };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}

// ------------------------------------------------------------- zdroj dat

function listJournals() {
  const { dir, origin } = sourceInfo();
  if (!fs.existsSync(dir)) return { ok: false, dir, origin, error: 'Složka ai-exportu neexistuje. Zapni v deníku odlehčený export, nebo nastav cestu ručně.' };
  let index = [];
  try {
    const data = JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8'));
    index = Array.isArray(data?.journals) ? data.journals : [];
  } catch { /* bez indexu se ukážou soubory */ }
  const valid = index.filter(j => P.isValidJournalId(j?.id));
  const names = new Map(valid.map(j => [j.id, String(j.name || j.id)]));
  // Typ deníku z manifestu (deník 4.8.101+): swingový Lab přeskočí (N.isSwingJournal).
  const types = new Map(valid.filter(j => typeof j.journalType === 'string').map(j => [j.id, j.journalType]));
  const journals = [];
  for (const file of fs.readdirSync(dir)) {
    if (!file.endsWith('.json') || file === 'index.json') continue;
    const id = file.slice(0, -5);
    if (!P.isValidJournalId(id)) continue;
    const stat = fs.statSync(path.join(dir, file));
    journals.push({ id, name: names.get(id) || id, inIndex: names.has(id), journalType: types.get(id) || null, mtime: stat.mtimeMs, size: stat.size });
  }
  journals.sort((a, b) => (b.inIndex - a.inIndex) || a.name.localeCompare(b.name));
  return { ok: true, dir, origin, journals };
}

const delay = ms => new Promise(r => setTimeout(r, ms));

// Deník píše atomicky (.tmp + rename), ale při přesunu složky nebo ručním
// zásahu může soubor chvíli být rozepsaný – proto pár pokusů.
async function readJournal(id) {
  if (!P.isValidJournalId(id)) return { ok: false, error: 'Neplatný identifikátor deníku.' };
  const { dir } = sourceInfo();
  const file = path.join(dir, id + '.json');
  let lastError = null;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const text = fs.readFileSync(file, 'utf8');
      const json = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
      return { ok: true, json, mtime: fs.statSync(file).mtimeMs };
    } catch (error) {
      lastError = error;
      if (error.code === 'ENOENT') break;
      await delay(200);
    }
  }
  return { ok: false, error: lastError ? lastError.message : 'Soubor nejde přečíst.' };
}

function startWatcher() {
  if (watcher) { try { watcher.close(); } catch {} watcher = null; }
  const { dir } = sourceInfo();
  if (!fs.existsSync(dir)) return;
  try {
    watcher = fs.watch(dir, (_event, name) => {
      if (name && String(name).endsWith('.tmp')) return;
      clearTimeout(watchTimer);
      watchTimer = setTimeout(() => {
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('source:changed');
      }, 400);
    });
  } catch { watcher = null; }
}

// ------------------------------------------------------------- automatické aktualizace
//
// Stejně jako Futures Journal PRO: Lab si na GitHubu (jen repozitář backtest-lab)
// sám zjistí novou FINÁLNÍ verzi (release „Latest“) a nabídne ji. Bez potvrzení se
// nic nestahuje ani neinstaluje. Testovací pre-release se hledá jen ručně – tlačítko,
// které si uživatel musí zapnout. electron-updater si instalátor stáhne do své
// cache (%LOCALAPPDATA%acktest-lab-updater) – do dat deníku nesahá nic.

let autoUpdater = null;
let updateNoInstallerLogged = false;
// status: unsupported (spuštěno ze zdrojů) | idle | checking | none | available |
// downloading | downloaded | error; channel: 'stable' | 'test' (co se našlo)
let updateState = { status: 'unsupported', currentVersion: app.getVersion(), version: null, percent: 0, error: null, notes: '', channel: 'stable' };

function setUpdateState(patch) {
  updateState = { ...updateState, ...patch };
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('update:state', updateState);
}

async function fetchReleaseNotes(tag) {
  try {
    const response = await net.fetch(U.releaseNotesUrl(tag), { headers: { Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(8000) });
    if (!response.ok) return '';
    return U.cleanReleaseNotes((await response.json())?.body);
  } catch (error) {
    console.error('Auto-update release notes', error && error.message);
    return '';
  }
}

async function onUpdateAvailable(info) {
  const version = String(info?.version || '');
  // Kontrola testovacích verzí bere nejnovější vydání vůbec – kanál říká, co se našlo.
  const tag = String(info?.tag || `v${version}`);
  const notes = await fetchReleaseNotes(tag);
  setUpdateState({ status: 'available', version, percent: 0, error: null, notes, channel: U.releaseChannelFromTag(tag) });
}

function initAutoUpdate() {
  // Ze zdrojových souborů (npm start) není co aktualizovat. Chyba aktualizací
  // nesmí nikdy zabránit startu.
  if (!app.isPackaged || process.platform !== 'win32') return false;
  try {
    ({ autoUpdater } = require('electron-updater'));
  } catch (error) {
    console.error('Auto-update init', error && error.message);
    return false;
  }
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.logger = null;
  autoUpdater.on('error', error => {
    if (U.releaseVersionFromUpdateError(error)) return;
    console.error('Auto-update', String(error?.message || error).split(/\r?\n/)[0].slice(0, 300));
  });
  autoUpdater.on('checking-for-update', () => setUpdateState({ status: 'checking', error: null }));
  autoUpdater.on('update-available', info => onUpdateAvailable(info));
  autoUpdater.on('update-not-available', () => setUpdateState({ status: 'none', version: null, percent: 0, notes: '', channel: 'stable' }));
  autoUpdater.on('download-progress', progress => setUpdateState({ status: 'downloading', percent: Math.round(progress?.percent || 0) }));
  autoUpdater.on('update-downloaded', () => setUpdateState({ status: 'downloaded', percent: 100, error: null }));
  setUpdateState({ status: 'idle' });
  setTimeout(() => checkForUpdates(false), U.UPDATE_FIRST_CHECK_MS);
  setInterval(() => checkForUpdates(false), U.UPDATE_CHECK_INTERVAL_MS);
  return true;
}

// test = true: i testovací pre-release (jen ručně). Automatická kontrola jen finální.
async function checkForUpdates(manual, test = false) {
  if (!autoUpdater) return { ok: false, unsupported: true };
  if (['checking', 'downloading', 'downloaded'].includes(updateState.status)) return { ok: true };
  // Automatická kontrola nesmí přepsat testovací nabídku, kterou si uživatel vyžádal.
  if (!manual && updateState.status === 'available' && updateState.channel === 'test') return { ok: true };
  const before = updateState.status;
  try {
    autoUpdater.allowPrerelease = !!test;
    await autoUpdater.checkForUpdates();
    return { ok: true };
  } catch (error) {
    const releaseVersion = U.releaseVersionFromUpdateError(error);
    if (releaseVersion) {
      if (!updateNoInstallerLogged) {
        updateNoInstallerLogged = true;
        console.error('Auto-update', `Vydání ${releaseVersion} nenese instalátor pro automatickou aktualizaci (nainstalovaná verze ${updateState.currentVersion}).`);
      }
      if (U.compareVersions(releaseVersion, updateState.currentVersion) <= 0) {
        setUpdateState({ status: 'none', version: null, percent: 0, error: null, notes: '', channel: 'stable' });
        return { ok: true };
      }
      const message = U.updateWithoutInstallerMessage(releaseVersion);
      setUpdateState({ status: 'error', version: null, percent: 0, error: message, notes: '', channel: 'stable' });
      return { ok: false, error: message };
    }
    // Automatická kontrola selhává tiše; ruční chybu ukáže.
    if (manual) setUpdateState({ status: 'error', error: U.UPDATE_CHECK_FAILED });
    else setUpdateState({ status: before === 'available' ? 'available' : 'idle', error: null });
    return { ok: false, error: U.UPDATE_CHECK_FAILED };
  }
}

async function downloadUpdate() {
  if (!autoUpdater || updateState.status !== 'available') return { ok: false, error: 'Žádná aktualizace ke stažení.' };
  setUpdateState({ status: 'downloading', percent: 0, error: null });
  try {
    await autoUpdater.downloadUpdate();
    if (updateState.status !== 'downloaded') setUpdateState({ status: 'downloaded', percent: 100, error: null });
    return { ok: true };
  } catch (error) {
    setUpdateState({ status: 'available', percent: 0, error: U.UPDATE_DOWNLOAD_FAILED });
    return { ok: false, error: U.UPDATE_DOWNLOAD_FAILED };
  }
}

function installUpdate() {
  if (!autoUpdater || updateState.status !== 'downloaded') return { ok: false, error: 'Aktualizace ještě není stažená.' };
  // Tichá instalace do stávající složky, po ní se Lab sám spustí.
  setImmediate(() => autoUpdater.quitAndInstall(true, true));
  return { ok: true };
}

// ------------------------------------------------------------- IPC

ipcMain.handle('lab:getState', () => {
  const views = readViews();
  const src = sourceInfo(views);
  return { views, sourceDir: src.dir, sourceOrigin: src.origin, labDir: LAB_DIR };
});
ipcMain.handle('source:list', () => {
  try { return listJournals(); } catch (error) { return { ok: false, error: error.message }; }
});
ipcMain.handle('source:read', (_e, id) => readJournal(id));
ipcMain.handle('views:set', (_e, views) => {
  try {
    const before = sourceInfo().dir;
    const saved = writeViews(views);
    if (sourceInfo(saved).dir !== before) startWatcher();
    return { ok: true, views: saved };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});
ipcMain.handle('retest:plan', (_e, params) => {
  try { const { files, ...plan } = retestPlan(params); return { ok: true, ...plan, files: files.length, cached: retestCache.has(plan.key), result: retestCache.get(plan.key) || null }; } catch (error) { return { ok: false, error: error.message }; }
});
ipcMain.handle('retest:run', async (_e, params) => {
  try { return await runRetest(params); } catch (error) { return { ok: false, error: error.message }; }
});
ipcMain.handle('retest:stop', () => { stopRetest(); return { ok: true }; });
// Svíčky jednoho dne pro graf výskytu (jen čtení).
ipcMain.handle('retest:day', (_e, arg) => {
  try {
    const { root, day } = arg || {};
    if (!MK.ROOT_RE.test(String(root || '')) || /^\.+$/.test(String(root)) || !/^\d{4}-\d{2}-\d{2}$/.test(String(day || ''))) return { ok: false, error: 'Neplatný den.' };
    const file = JSON.parse(fs.readFileSync(path.join(MK.marketDir(sourceInfo().dir), root, `${day}.json`), 'utf8'));
    return { ok: true, tick: Number(file.tickSize) || null, bars: (file.bars || []).map(b => [Date.parse(b.t), b.o, b.h, b.l, b.c]) };
  } catch (error) { return { ok: false, error: `Den ${day} se nepodařilo načíst.` }; }
});
ipcMain.handle('lta:choose', async (_e, kind) => {
  const zip = kind === 'zip';
  const result = await dialog.showOpenDialog(mainWindow, zip
    ? { title: 'ZIP se staršími LTA zónami (třeba export z Discordu)', properties: ['openFile'], filters: [{ name: 'ZIP', extensions: ['zip'] }] }
    : { title: 'Složka se staršími LTA zónami (XML)', properties: ['openDirectory'] });
  return result.canceled ? null : result.filePaths[0] || null;
});
ipcMain.handle('lta:info', () => { const v = readViews(); return ltaArchiveInfo({ dir: v.ltaArchiveDir, zip: v.ltaArchiveZip }); });
ipcMain.handle('tester:prepare', (_e, params) => prepareTester(params));
ipcMain.handle('tester:run', (_e, { key, cfg } = {}) => runTester(String(key || ''), cfg));
ipcMain.handle('tester:stop', () => { stopTester(); return { ok: true }; });
ipcMain.handle('tester:day', (_e, { key, day, at } = {}) => testerDay(String(key || ''), String(day || ''), Number(at)));
ipcMain.handle('tester:occurrence', (_e, { key, idx } = {}) => testerOccurrence(String(key || ''), Number(idx)));
ipcMain.handle('retest:export', (_e, { key, kind } = {}) => exportRetest(String(key || ''), kind));
ipcMain.handle('update:getState', () => updateState);
ipcMain.handle('update:check', (_e, options) => checkForUpdates(true, !!(options && options.test)));
ipcMain.handle('update:download', () => downloadUpdate());
ipcMain.handle('update:install', () => installUpdate());
ipcMain.handle('source:choose', async () => {
  const result = await dialog.showOpenDialog(mainWindow, { title: 'Složka ai-exportu deníku', properties: ['openDirectory'] });
  return result.canceled || !result.filePaths[0] ? null : result.filePaths[0];
});

// ------------------------------------------------------------- okno

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 920,
    minWidth: 900,
    minHeight: 600,
    title: 'Backtest Lab',
    backgroundColor: '#07070a',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  mainWindow.loadFile(path.join(__dirname, 'app', 'index.html'));
  mainWindow.on('closed', () => { mainWindow = null; });
}

app.whenReady().then(() => {
  createWindow();
  startWatcher();
  initAutoUpdate();
});
app.on('window-all-closed', () => {
  if (watcher) { try { watcher.close(); } catch {} }
  stopRetest();
  app.quit();
});
