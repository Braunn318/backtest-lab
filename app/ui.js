'use strict';
// Kostra okna: stav, postranní panel, navigace mezi obrazovkami a hlavička
// „který deník, kolik záznamů, jaký rozsah dat" (zadání fáze 2 §0.4).
// Data načítá hlavní proces, předzpracování dělá LabNormalize, výpočty
// LabOverview.analyses (jednou za render), vykreslení obrazovky LabScreens.*.

(function () {
  const N = window.LabNormalize;
  const H = window.LabHealth;
  const V = window.LabViews;
  const UI = window.LabUI;
  const { esc, czDate } = UI;
  const api = window.labAPI;
  const $ = id => document.getElementById(id);
  const SM = window.LabSummary;
  // Navigace (ZADANI_LAB_PRESTAVBA §1): Diagnóza · Co kdyby · Data · Pokročilé ▸.
  const SCREENS = SM.NAV.flatMap(x => x.screen ? [x.screen] : x.screens);

  const state = {
    views: {},
    sourceDir: '',
    sourceOrigin: '',
    journals: [],
    journal: null,       // { id, name, updatedAt, records }
    error: null
  };

  // ------------------------------------------------------------- pohledy

  let saveTimer = null;
  let lastCtx = null;   // ctx posledního renderu – pro události obrazovky (kopírování textu)
  function saveViews() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      const res = await api.saveViews(state.views);
      if (res && res.ok) state.views = res.views;
    }, 250);
  }
  function setView(key, value) {
    if (value === '' || value === null || value === undefined || value === false || Number.isNaN(value)) delete state.views[key];
    else state.views[key] = value;
    saveViews();
  }

  function applyTheme() {
    const theme = state.views.theme || (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
    document.documentElement.dataset.theme = theme;
  }

  function currentScreen() {
    // M2 retest je od 0.5.217 součástí tabu Strategie (záložka Hledání kombinací).
    const s = state.views.screen === 'retest' ? 'tester' : state.views.screen;
    return SCREENS.includes(s) ? s : SM.START_SCREEN;
  }

  function goTo(screen, anchor) {
    setView('screen', screen);
    render();
    const el = anchor && document.getElementById(anchor);
    if (el) el.scrollIntoView({ block: 'start' });
    else window.scrollTo(0, 0);
  }

  // ------------------------------------------------------------- načtení

  async function loadState() {
    const s = await api.getState();
    state.views = s.views || {};
    state.sourceDir = s.sourceDir;
    state.sourceOrigin = s.sourceOrigin;
    applyTheme();
  }

  async function loadJournals() {
    const res = await api.listJournals();
    state.error = null;
    if (!res || !res.ok) {
      state.journals = [];
      state.error = (res && res.error) || 'Seznam deníků nejde načíst.';
      if (res && res.dir) state.sourceDir = res.dir;
      return;
    }
    state.sourceDir = res.dir;
    state.sourceOrigin = res.origin;
    state.journals = res.journals;
  }

  function visibleJournals() {
    const all = state.journals;
    const shown = state.views.showOutsideIndex ? all : all.filter(j => j.inIndex);
    return shown.length ? shown : all;
  }

  function pickJournalId() {
    const list = visibleJournals();
    const wanted = state.views.journalId;
    if (wanted && list.some(j => j.id === wanted)) return wanted;
    // Výchozí volba přeskočí swingový deník (Lab ho neumí); jen swing = ukáže hlášku.
    const first = list.find(j => !N.isSwingJournal(j)) || list[0];
    return first ? first.id : null;
  }

  async function loadJournal() {
    const id = pickJournalId();
    if (!id) { state.journal = null; return; }
    const res = await api.readJournal(id);
    if (!res || !res.ok) {
      state.journal = null;
      state.error = `Deník ${id} nejde přečíst: ${(res && res.error) || 'neznámá chyba'}`;
      return;
    }
    const meta = state.journals.find(j => j.id === id) || { name: id, inIndex: false };
    if (N.isSwingJournal(meta, res.json)) {
      state.journal = { id, name: meta.name, inIndex: meta.inIndex, swing: true, updatedAt: res.json && res.json.updatedAt, records: [] };
      return;
    }
    const data = N.normalizeExport(res.json);
    state.journal = { id, name: meta.name, inIndex: meta.inIndex, updatedAt: data.updatedAt, records: data.records };
  }

  // Samostatná obrazovka si po změně zdroje nebo ručním načtení zjistí data znovu.
  function refreshScreen() {
    const screen = window.LabScreens[currentScreen()];
    if (screen.refresh) screen.refresh(screenApi());
  }

  async function reloadAll() {
    await loadJournals();
    await loadJournal();
    render();
  }

  // ------------------------------------------------------------- postranní panel

  function fillSelect(el, options, value) {
    el.innerHTML = options.map(o => `<option value="${esc(o.value)}">${esc(o.label)}</option>`).join('');
    el.value = options.some(o => o.value === value) ? value : (options[0] ? options[0].value : '');
  }

  function renderSidebar() {
    const screen = currentScreen();
    // Samostatná obrazovka (M2 retest) na deníku nezávisí – výběr deníku se schová, parametry má v panelu.
    const own = window.LabScreens[screen];
    $('filters').hidden = !!own.standalone;
    $('unitToggle').hidden = !!own.standalone;
    document.querySelectorAll('[data-journal-only]').forEach(el => { el.hidden = !!own.standalone; });
    $('retestParams').hidden = !own.sidebar;
    if (own.sidebar) $('retestParams').innerHTML = own.sidebar(state.views);
    document.querySelectorAll('#nav button[data-screen]').forEach(b => b.classList.toggle('active', b.dataset.screen === screen));
    // Skupina Pokročilé: ve výchozím stavu sbalená, rozbalení se pamatuje
    // (views.navAdvancedOpen). Sbalená nechá vidět jen právě otevřenou obrazovku.
    const closed = !state.views.navAdvancedOpen;
    $('navAdvanced').setAttribute('aria-expanded', String(!closed));
    $('navAdvancedList').classList.toggle('collapsed', closed);

    const journals = visibleJournals();
    fillSelect($('journalSelect'),
      journals.map(j => ({ value: j.id, label: (j.inIndex ? j.name : `${j.name} (mimo index)`) + (N.isSwingJournal(j) ? ' (swing – nepodporováno)' : '') })),
      state.journal ? state.journal.id : '');
    $('journalSelect').disabled = !journals.length;
    $('showOutsideIndex').checked = !!state.views.showOutsideIndex;

    const records = state.journal ? state.journal.records : [];
    const instruments = [...new Set(records.map(r => r.instrument).filter(Boolean))].sort();
    // Výchozí = nejčastější instrument v deníku; „Všechny" je vědomá volba.
    const instrument = state.views.instrument || H.defaultInstrument(records) || H.ALL_INSTRUMENTS;
    fillSelect($('instrumentSelect'), [{ value: H.ALL_INSTRUMENTS, label: 'Všechny' }, ...instruments.map(i => ({ value: i, label: i }))], instrument);
    const setups = [...new Set(records.map(r => r.setupCode).filter(Boolean))].sort();
    const noSetup = records.filter(r => r.isTrade && !r.setupCode).length;
    fillSelect($('setupSelect'), [
      { value: '', label: 'Všechny' },
      ...setups.map(s => ({ value: s, label: window.LabLabels.labelOf('SETUP', s) })),
      { value: '__none__', label: `— bez setupu (${noSetup}) —` }
    ], state.views.setupCode || '');

    $('dateFrom').value = state.views.dateFrom || '';
    $('dateTo').value = state.views.dateTo || '';

    const hasField = records.some(r => r.hasWouldSkipLiveField);
    $('includeSkipLive').checked = !!state.views.includeSkipLive;
    $('includeSkipLive').disabled = !hasField;
    $('skipLiveToggle').classList.toggle('disabled', !hasField);
    $('skipLiveHint').textContent = hasField
      ? 'Jako v deníku: ve výchozím stavu mimo výkon, ve fill rate zůstávají vždy.'
      : 'Pole wouldSkipLive v datech není.';

    // Hypotetické výsledky (deník 4.7.3) – každá skupina svůj přepínač jako v deníku.
    // Počty z celého deníku bez filtrů pohledu, legacy se nepočítá (do výkonu nevstupuje).
    const hypoCount = group => records.filter(r => !r.isLegacy && r.hypotheticalGroup === group).length;
    const hypo = { noFill: hypoCount('noFill'), skipped: hypoCount('skipped') };
    for (const [group, key] of [['noFill', 'includeNoFill'], ['skipped', 'includeSkipped']]) {
      $(key).checked = !!state.views[key];
      $(key).disabled = !hypo[group];
      $(group + 'Toggle').classList.toggle('disabled', !hypo[group]);
      $(group + 'Label').textContent = (group === 'noFill' ? 'Včetně no fill obchodů' : 'Včetně vědomě vynechaných') + ` (${hypo[group]})`;
    }
    $('hypotheticalHint').textContent = hypo.noFill || hypo.skipped
      ? 'Hypotetický výsledek („co by to udělalo“), ne exekuce – jako v deníku ve výchozím stavu mimo výkon. No fill zůstávají ve fill rate vždy.'
      : 'V deníku nejsou žádné no fill ani vědomě vynechané obchody vyplněné jako obchod.';

    $('sweepTargetR').value = state.views.sweepTargetR != null ? state.views.sweepTargetR : 1;
    $('settingTargetR').style.display = screen === 'sltp' ? '' : 'none';

    $('sourcePath').textContent = state.sourceDir || '—';
    $('sourceOrigin').textContent = {
      override: 'Nastaveno ručně v Labu.',
      'journal-export': 'Vlastní složka AI exportu (z nastavení deníku).',
      'journal-custom': 'Vlastní datová složka deníku (z jeho nastavení).',
      default: 'Výchozí umístění deníku.'
    }[state.sourceOrigin] || '';
    $('sourceDefault').disabled = !state.views.sourceDir;
  }

  // ------------------------------------------------------------- hlavička

  function formatUpdated(iso) {
    if (!iso) return 'neznámo';
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? iso : d.toLocaleString('cs-CZ');
  }

  // Vždy: který deník, kolik záznamů a jaký rozsah dat se počítá.
  // Obrazovka, která počítá jinou množinu než výkonový vzorek (Denní risk
  // bere i legacy obchody), ji vrátí ze screen.scope(ctx) → { n, note }.
  function headerStrip(filtered, sample, scope) {
    const j = state.journal;
    const range = sample.range ? `${czDate(sample.range.from)} – ${czDate(sample.range.to)}` : 'bez dat';
    const filtersOn = filtered.length !== j.records.length;
    const group = (n, label, on) => (n ? ` · ${n} ${label} ${on ? 'započítáno' : 'mimo výkon'}` : '');
    const skip = group(sample.skipLive, '„naživo bych nevzal“', state.views.includeSkipLive)
      + group(sample.noFill, 'no fill (hypotetické)', state.views.includeNoFill)
      + group(sample.skipped, 'vědomě vynechaných (hypotetické)', state.views.includeSkipped);
    return `<div class="scope">
      <div><span class="scope-label">Deník</span><b>${esc(j.name)}</b>${j.inIndex ? '' : ' <span class="pill warn">mimo index</span>'}</div>
      <div><span class="scope-label">Záznamů</span><b>${filtered.length}</b> <span class="muted">(${sample.trades} obchodů, ${sample.setups} setupů${filtersOn ? ` · filtr z ${j.records.length}` : ''})</span></div>
      <div><span class="scope-label">Rozsah dat</span><b>${esc(range)}</b></div>
      <div><span class="scope-label">Počítá se</span>${scope
        ? `<b>${scope.n}</b> <span class="muted">${esc(scope.note)}</span>`
        : `<b>${sample.perf}</b> <span class="muted">obchodů${esc(skip)}</span>`}</div>
      <div class="muted scope-updated">export ${esc(formatUpdated(j.updatedAt))} · sleduje změny</div>
    </div>`;
  }

  // ------------------------------------------------------------- obsah

  // Tlačítko jednotky ukazuje, co je zvolené (body i tehdy, když výběr spadl na ticky).
  function renderUnitToggle(units) {
    const b = $('unitToggle');
    if (!b) return;
    const pts = units.requested === 'points';
    b.textContent = pts ? '📏 Body' : '📏 Ticky';
    b.classList.toggle('active', pts);
  }

  let lastStandalone = null, wantY = null;
  for (const ev of ['wheel', 'keydown', 'mousedown', 'touchstart']) window.addEventListener(ev, () => { wantY = null; }, { passive: true, capture: true });
  function render() {
    renderSidebar();
    const screen = window.LabScreens[currentScreen()];
    $('screenTitle').textContent = screen.title;
    $('screenQuestion').textContent = screen.question;
    const content = $('content');
    const errorBox = state.error ? `<div class="error">${esc(state.error)}</div>` : '';
    if (screen.standalone) {
      let body;
      try { body = screen.render({ views: state.views }); } catch (err) { body = `<div class="error">Obrazovku nejde vykreslit: ${esc(err && err.message)}</div>`; }
      // Překreslení po změně hodnoty nesmí odscrollovat okno (Adam 22. 12.): stejná obrazovka = stejná pozice.
      // Posuvné boxy s data-scroll se vrací podle klíče (graf nad seznamem obchodů přidá jiné boxy, Adam 22. 12.), ostatní podle pořadí.
      const boxes = () => [...content.querySelectorAll('.table-scroll, .ch-scroll')];
      const keep = lastStandalone === currentScreen() ? { y: window.scrollY, inner: boxes().filter(el => !el.dataset.scroll).map(el => [el.scrollTop, el.scrollLeft]), keyed: new Map(boxes().filter(el => el.dataset.scroll).map(el => [el.dataset.scroll, [el.scrollTop, el.scrollLeft]])) } : null;
      content.innerHTML = (body.includes('class="st st-') ? window.LabUI.stateLegend() : '') + body;
      if (keep) {
        const inner = boxes().filter(el => !el.dataset.scroll);
        if (inner.length === keep.inner.length) inner.forEach((el, i) => { [el.scrollTop, el.scrollLeft] = keep.inner[i]; });
        for (const el of boxes().filter(el => el.dataset.scroll && keep.keyed.has(el.dataset.scroll))) [el.scrollTop, el.scrollLeft] = keep.keyed.get(el.dataset.scroll);
        // Stránka může být chvíli kratší (načítání dat): pozice se vrátí, až zase naroste, pokud mezitím uživatel sám neposunul.
        const want = Math.max(keep.y, wantY || 0);
        window.scrollTo(0, want);
        wantY = window.scrollY < want - 1 ? want : null;
      } else wantY = null;
      lastStandalone = currentScreen();
      screen.mount(screenApi());
      if (window.LabUpdatesUI) window.LabUpdatesUI.ready();
      return;
    }
    lastStandalone = null;
    if (!state.journal) {
      content.innerHTML = errorBox + '<div class="card empty-state">Žádný deník k zobrazení. Zkontroluj zdroj dat vlevo.</div>';
      return;
    }
    if (state.journal.swing) {
      content.innerHTML = errorBox + `<div class="card empty-state">${esc(N.SWING_NOTE)} Vyber vlevo futures deník.</div>`;
      return;
    }
    const filtered = H.filterRecords(state.journal.records, H.filtersOf(state.journal.records, state.views));
    const options = H.includeOf(state.views);
    const health = H.computeHealth(filtered, options);
    const perf = H.partition(filtered, options).perf;
    // Jednotka vzdáleností (ticky / body) pro celý výběr – LabUnits.
    const units = window.LabUnits.context(filtered, state.views.unitMode);
    const ctx = { records: filtered, perf, health, views: state.views, options, units };
    renderUnitToggle(units);
    lastCtx = ctx;
    let body, scope = null;
    try {
      body = screen.render(ctx);
      if (screen.scope) scope = screen.scope(ctx);
    } catch (err) {
      body = `<div class="error">Obrazovku nejde vykreslit: ${esc(err && err.message)}</div>`;
    }
    const unitNote = units.fallback ? `<div class="hint unit-note">${esc(window.LabUnits.FALLBACK_NOTE)}</div>` : '';
    // Legenda ✓ / ~ / – nahoře na každé obrazovce, kde se značky objeví (SROZUMITELNOST §4).
    const legend = body.includes('class="st st-') ? window.LabUI.stateLegend() : '';
    content.innerHTML = errorBox + headerStrip(filtered, health.sample, scope) + unitNote + legend + body;
    // Nabídka aktualizace až po prvním vykreslení obrazovky.
    if (window.LabUpdatesUI) window.LabUpdatesUI.ready();
  }

  // ------------------------------------------------------------- události

  const screenApi = () => ({ get views() { return state.views; }, setView, render });

  function bind() {
    document.querySelectorAll('#nav button[data-screen]').forEach(b => b.addEventListener('click', () => goTo(b.dataset.screen)));
    $('navAdvanced').addEventListener('click', () => { setView('navAdvancedOpen', !state.views.navAdvancedOpen); renderSidebar(); });
    // Ovládání uvnitř obrazovky (Co kdyby, nastavení diagnózy): obrazovka si událost
    // vyřídí sama přes onClick / onChange a vrátí true.
    $('content').addEventListener('click', e => {
      const screen = window.LabScreens[currentScreen()];
      if (screen.onClick) screen.onClick(e, screenApi(), lastCtx);
    });
    // Parametry samostatné obrazovky v postranním panelu.
    for (const [type, fn] of [['click', 'onClick'], ['change', 'onChange']]) $('retestParams').addEventListener(type, e => {
      const screen = window.LabScreens[currentScreen()];
      if (screen[fn]) screen[fn](e, screenApi(), lastCtx);
    });
    $('retestParams').addEventListener('toggle', e => { const s = window.LabScreens[currentScreen()]; if (s.onToggle) s.onToggle(e); }, true);
    // Odkazy uvnitř obrazovek: „Podrobnosti →“, „Co vyplnit → Data“.
    $('content').addEventListener('click', e => {
      const link = e.target.closest && e.target.closest('a[data-goto]');
      if (!link) return;
      e.preventDefault();
      goTo(link.dataset.goto, link.dataset.anchor);
    });
    // Rozbalené sekce se pamatují per obrazovka (views.json). 'toggle' nebublá → capture.
    $('content').addEventListener('toggle', e => {
      const d = e.target;
      if (!d.matches || !d.matches('details.section[data-screen]')) return;
      const { screen, section } = d.dataset;
      if (V.isOpen(state.views, screen, section) === d.open) return;
      setView('openSections', V.withSection(state.views, screen, section, d.open));
    }, true);
    // Vlastní sbalitelné části obrazovky (skupiny nastavení tabu Strategie).
    $('content').addEventListener('toggle', e => { const s = window.LabScreens[currentScreen()]; if (s.onToggle) s.onToggle(e); }, true);
    // Rámeček „Jak číst tuto obrazovku“ – sbalení se pamatuje (views.howToClosed).
    $('content').addEventListener('toggle', e => {
      const d = e.target;
      if (!d.matches || !d.matches('details.howto[data-howto]')) return;
      const screen = d.dataset.howto;
      if (V.isHowToOpen(state.views, screen) === d.open) return;
      setView('howToClosed', V.withHowTo(state.views, screen, d.open));
    }, true);
    // Slovníček (LabGlossary) – dialog z postranního panelu.
    $('glossaryOpen').addEventListener('click', () => {
      $('glossaryList').innerHTML = window.LabGlossary.GLOSSARY.map(g => `<dt>${esc(g.term)}</dt><dd>${esc(g.text)}${g.formula ? `<div class="formula">${esc(g.formula)}</div>` : ''}</dd>`).join('');
      $('glossaryDialog').showModal();
    });
    $('glossaryClose').addEventListener('click', () => $('glossaryDialog').close());
    $('journalSelect').addEventListener('change', async e => {
      // Jednotka R a velikost pozice patří k deníku – u jiného by byly nesmysl.
      // Rozbalené sekce zůstávají.
      state.views = V.forJournalChange(state.views);
      setView('journalId', e.target.value);
      await loadJournal(); render();
    });
    $('showOutsideIndex').addEventListener('change', async e => {
      setView('showOutsideIndex', e.target.checked);
      await loadJournal(); render();
    });
    $('dateFrom').addEventListener('change', e => { setView('dateFrom', e.target.value); render(); });
    $('dateTo').addEventListener('change', e => { setView('dateTo', e.target.value); render(); });
    $('dateReset').addEventListener('click', () => { setView('dateFrom', ''); setView('dateTo', ''); render(); });
    $('instrumentSelect').addEventListener('change', e => { setView('instrument', e.target.value); render(); });
    $('setupSelect').addEventListener('change', e => { setView('setupCode', e.target.value); render(); });
    for (const key of ['includeSkipLive', 'includeNoFill', 'includeSkipped']) {
      $(key).addEventListener('change', e => { setView(key, e.target.checked); render(); });
    }
    $('sweepTargetR').addEventListener('change', e => {
      const v = Number(e.target.value);
      setView('sweepTargetR', Number.isFinite(v) && v >= 0.25 && v <= 10 ? v : undefined); render();
    });
    // Číselná pole uvnitř obrazovky (data-view="klíč"): prázdné = vypnuto.
    // Rozsah hlídá i hlavní proces při ukládání.
    $('content').addEventListener('change', e => {
      const screen = window.LabScreens[currentScreen()];
      if (screen.onChange && screen.onChange(e, screenApi(), lastCtx)) return;
      const key = e.target.dataset && e.target.dataset.view;
      if (!key) return;
      const v = e.target.value.trim() === '' ? NaN : Number(e.target.value.replace(',', '.'));
      setView(key, Number.isFinite(v) && v > 0 ? v : undefined);
      render();
    });
    $('themeToggle').addEventListener('click', () => {
      setView('theme', document.documentElement.dataset.theme === 'light' ? 'dark' : 'light');
      applyTheme();
    });
    $('unitToggle').addEventListener('click', () => {
      setView('unitMode', state.views.unitMode === 'points' ? '' : 'points');
      render();
    });
    $('reload').addEventListener('click', async () => { await reloadAll(); refreshScreen(); });
    $('sourceChoose').addEventListener('click', async () => {
      const dir = await api.chooseSourceDir();
      if (!dir) return;
      state.views.sourceDir = dir;
      const res = await api.saveViews(state.views);
      if (res && res.ok) state.views = res.views;
      else state.error = (res && res.error) || 'Cestu nejde uložit.';
      await reloadAll(); refreshScreen();
    });
    $('sourceDefault').addEventListener('click', async () => {
      delete state.views.sourceDir;
      const res = await api.saveViews(state.views);
      if (res && res.ok) state.views = res.views;
      await reloadAll(); refreshScreen();
    });
    api.onSourceChanged(async () => {
      const y = window.scrollY;
      await reloadAll();
      window.scrollTo(0, y);
    });
  }

  async function init() {
    bind();
    await loadState();
    if (window.LabUpdatesUI) window.LabUpdatesUI.init({ get: () => state.views, set: setView });
    // Po spuštění se vždy otevře Diagnóza.
    state.views.screen = SM.START_SCREEN;
    await reloadAll();
  }

  init().catch(err => {
    $('content').innerHTML = `<div class="error">Chyba při startu: ${esc(err && err.message)}</div>`;
  });
})();
