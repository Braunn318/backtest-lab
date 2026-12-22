# Backtest Lab — working notes

## Co to je
Samostatná Electron aplikace, která vyhodnocuje backtestová data
z Futures Journal PRO. Zadání: BACKTEST_TOOL_SPEC.md (čti revize
na začátku — mají přednost před zbytkem).

## Zdroj dat — READ ONLY
%APPDATA%\futures-journal-pro\ai-export\*.json
Deník ten soubor přepisuje při každém uložení, je vždy aktuální.

Lab do deníku ani do jeho datové složky NIKDY nezapisuje.
Nesahej na F:\Trading\Denik\DEV. Vlastní úložiště má Lab jen
na uživatelské pohledy (zvolený deník, filtry), nic o obchodech.

## Schéma se mění
Spec je psaný k 13. 9. 2026, schéma deníku se od té doby několikrát
měnilo. **Čti sekci 0 (Revize) v BACKTEST_TOOL_SPEC.md — má přednost
před zbytkem specu.** Tvar polí vždy ověř přímo v datech, ne podle specu.

Ověřeno proti exportu 3. 10. 2026, deník Backtest_1, 54 obchodů
(deník 4.7.2). Podrobně v revizi R2 specu, nejdůležitější:
- TRADE nemá recordType; SETUP_ONLY má. Ceny jsou u nových záznamů stringy.
- rMultiple je BEZ znaménka – znaménko nese exitTicks (R se znaménkem dělá normalize).
- Hladiny u cíle / SL: od deníku 4.8.5 jeden seznam nearLevels (viz Kontext v3 níže).
  entryLevels / ofConfirm mají „žádná" jako 'NONE'.
- Dopočítaná hodnota NENÍ měření: mfeTicksDerived / maeTicksDerived /
  slDerived / targetLevel1PriceDerived. Dopočítané MFE u targetu se rovná
  exitTicks, takže „kolik bylo nechané na stole" vyjde 0. Do §5.4 b, c, e, f
  jen naměřené (*Derived !== true). Tyhle příznaky patří VEN ze SYSTEM_FIELDS.
- targetLevel1 'MANUAL_EXIT' s dopočítanou cenou není plánovaná hladina.
  Reálně plánovaný cíl má ~10 z 54 obchodů – dnešní úzké hrdlo §5.4a/c.
- wouldSkipLive / wouldSkipReason deník už zapisuje (6 obchodů). Výchozí stav
  i přepínač zrcadli podle performanceRecords() v deníku: mimo výkon,
  ve fill rate zůstávají.
- Deník 4.7.3: TRADE (bez recordType) s fillStatus NO_FILL / MISSED / SKIPPED
  a s výstupem i P/L = hypotetický výsledek („co by to udělalo"), ne exekuce.
  normalize: hypotheticalGroup 'noFill' (NO_FILL, MISSED) / 'skipped' / null.
  Do výkonu rozhoduje JEN LabNormalize.inPerformance (health partition
  i sequenceBase) – výchozí stav mimo, includeNoFill / includeSkipped zvlášť,
  nezávisle na includeSkipLive. isLiveEligible zůstává jen !wouldSkipLive.
  V UI dva přepínače (views includeNoFill / includeSkipped); options pro
  obrazovky staví jen LabHealth.includeOf(views) → ctx.options.
- Úplnost polí ber podle FJTaxonomy.missingContextKeys v deníku.
  NEPŘEBÍREJ nastavení karet (FJ_tradeCards) – vypnutá karta je volba
  formuláře, pro analýzu chybí dál to, co chybí.
- 0 je platné měření (postExitFavorableTicks = 0 = „dál už nic nebylo"),
  prázdné = null / "".
- Export nenese příznaky deníku (backtest / hidden). Od deníku 4.7.4 nese `taxonomy`
  (úprava slovníků: vlastní volby CUSTOM_…, přejmenování) – viz R2.7.

Kontext v2 – ověřeno proti exportu 11. 10. 2026 (deník 4.8.2, Phidias 1; zadání
docs/ZADANI_KONTEXT.md část B):
- Ruční pole na obchodu: trendHtf, grade (+ gradeSetAt, gradeEdited), absLocation, entryTestNo.
- Kontext dne: `dayNotes[date].dayContext` (openVsValue, dayTypeExpected, dayTypeActual,
  valueMigration, newsEvent). Lab ho připojí ke každému záznamu dne.
- Každý obchod nese `derived` (dopočty deníku) – od 4.8.5 ve tvaru v3 (níže).
- `taxonomy` nenese `isLevel` → targetOnLevel jde jen převzít z exportu.
- Lab zrcadlí DENÍK (repo_clone/app/context.js), ne text zadání: missingContextKeys má navíc
  trendHtf, grade a pravidlo „hypotetický obchod s výstupní cenou se posuzuje jako naplněný“.
- Tick: deník bere i uživatelské šablony (FDXS), Lab jen vestavěnou tabulku. Bez ticku Lab
  dopočet nedělá (unknown) a neporovnává („nejde ověřit“).

Kontext v3 – ověřeno proti exportu 14. 10. 2026 (deník 4.8.5, Phidias 1; zadání
docs/ZADANI_KONTEXT_V3.md část B, docs/ZADANI_LAB_SOUHRN.md §1):
- Jeden seznam `nearLevels` { level, price, testState?, legacySide?, ticksFromEntry? } + `nearLevelsNone`.
  Řádek s cenou nikdy nenese legacySide ani ticky; řádek ze starých dat bez ceny nese stranu TG / SL
  (a v reálných datech ticky null → poloha nejde). testState = klíč TESTED / UNTESTED.
- `derived`: targetTicks, slTicks, targetOnLevel, nearestAheadTicks, nearestAheadR, stopBehindTicks,
  levelsStopToEntry, levelsEntryToTarget, tradeNoInDay, prevResultInDay, dayPnlBefore, session,
  gradeRetro + derived.nearLevels[i] = { fromEntry, fromStop, toTarget, position } (i = index po převodu).
- STARÝ TVAR se pořád vyskytuje (Backtest_1: srTarget / srStopLoss a staré klíče v `derived`). Lab ho
  převede V PAMĚTI jediným pravidlem – zrcadlo repo_clone/app/taxonomy.js (sanitizeLevelRows s group
  null, sanitizeNearLevels, nearLevelsFromLegacy, nearLevelsOf, nearLevelsNoneOf) a geometrie
  repo_clone/app/context.js (levelGeometry, nearLevelMetrics) v app/normalize.js. Ověřeno 14. 10.
  kódem deníku nad všemi reálnými exporty: 0 rozdílů. Při změně v deníku změnit tady stejně.
- Export se starými dopočty (pathState …, bez derived.nearLevels) = „starý tvar dopočtů": kontrola 17
  porovná jen klíče, které se nezměnily, a řekne kolik. Známý rozdíl „řádek NONE" z v2 zmizel
  (NONE se zahodí v Labu i v deníku): Phidias 1 0 nesouladů z 183, 8 FDXS nejde ověřit.
- Pryč pro vždy (i z dat, která je ještě nesou): liquiditySwept, pathProfile, entryLevelTests,
  pathState, firstObstacleTicks, freePathR, slBufferTicks, slZoneCount, beyondStop / beyondTarget /
  behindEntry, koše freePathR / slBufferTicks, tolerance hladin. Nevracet.

Deník 4.8.108 – ověřeno proti živým exportům 6. 12. 2026 (E:/FuturesJournalPRO-Data/ai-export,
customDataDir deníku; Lab 0.5.203):
- Swingový deník: `journalType: 'CFD_SWING'` v manifestu i hlavičce exportu (swing obchody deník do
  exportu zatím nedává). Lab ho PŘESKOČÍ (N.isSwingJournal, hláška N.SWING_NOTE) – ZADANI_SWING_CFD §9.3.
  Manifest nese u každého deníku journalType (FUTURES_INTRADAY / CFD_SWING), ltaLevels a market.
- targetLevelN = { type, types[], price }: víc typů (4.8.100), type = types[0]. Lab skupinuje podle type,
  neznámé klíče a úplnost podle types. targetLevel3+ existují (TP3+), Lab je nečte – plánovaný cíl = cíl 1.
- Psychika 1–8 (klíče '1'…'8'): psychBefore / psychDuring / psychAfter, den dayNotes[date].psych
  { before, during, after } → r.dayPsych. Diagnóza: psychBefore a psychDayBefore (rozhodnutí 6. 12.).
- nearLevels[] navíc source ('lta' / 'snapshot', jen s cenou) a testStateAuto; derived.signalBar,
  snapshotCoverage, entries; marketSnapshot, ltaMeta, customContext (+ customContextLabels v hlavičce),
  setupCode2, skippedReason(+Note). Lab je jen načte – nové analýzy z dat trhu (zdroj hladin, signální
  svíčka) NEZAČÍNAT bez zadání (rozhodnutí 6. 12.).
- taxonomy může nést __userGroups a `enabled` u skupin – Lab je ignoruje (vypnutý číselník = volba
  formuláře, jako FJ_tradeCards).
- Známé v datech Phidias 1 (6. 12.): kontroly 2 / 3 hlásí obchody se dvěma nohami 23. 10.–6. 11., kde
  exitTicks nesedí s výstupní cenou – chyba dat v deníku, Lab nic nepřepisuje.

## Struktura
- main.js – okno, IPC, fs.watch. Zápisy jen dva: writeViews() → %APPDATA%\backtest-lab\views.json
  a writeExportCsv() → CSV, které uživatel uloží přes dialog (nikdy do složek deníku).
  Automatické aktualizace (od 0.5.1, stejně jako deník): electron-updater jen tady; stahuje do vlastní
  cache %LOCALAPPDATA%\backtest-lab-updater a spouští instalátor Labu – do dat deníku nic. Jen
  nainstalovaná aplikace (app.isPackaged), autoDownload / autoInstallOnAppQuit vypnuté.
- lib/updates.js – čisté funkce aktualizací (UPDATE_REPO = backtest-lab, kanál podle tagu, verze);
  app/updates.js + ui-updates.js – nabídka (dialog) a skupina „Aktualizace“ v postranním panelu.
- app/views.js – co smí do views.json a jak se čistí (sanitizeViews, sdílí main.js i okno),
  rozbalené sekce openSections { obrazovka: [id] }, navDetailsClosed (sbalené Podrobnosti), levelBin
  (1 / 2 / 4), co se maže při změně deníku (JOURNAL_SCOPED), howToClosed (sbalené „Jak číst“, 0.5.204)
- app/glossary.js – Slovníček (GLOSSARY { term, aliases, text, formula }, find) a texty „Jak číst tuto
  obrazovku“ (HOW_TO diagnosis / whatif / health). Pojmy z dlaždic a hlaviček tabulek v něm musí být (test).
- lib/paths.js – cesta ke zdroji (přepis → aiExportDir → customDataDir deníku → výchozí), assertLabWritable,
  assertExportTarget
- lib/market.js, lib/retest-worker.js, app/retest-*.js, app/ui-retest.js – M2 retest (viz sekce níže)
- app/labels.js – vlastní mapa klíč → popisek z VÝCHOZÍCH slovníků deníku + overlay `taxonomy`
  z exportu (custom, labels; applyJournalTaxonomy volá normalizeExport) (R2.7)
- app/normalize.js – JEDINÉ předzpracování záznamu; analýzy čtou jen jeho výstup.
  Původ MFE/MAE (mfe/mae = {ticks, tier}), *Measured, maxFavorable/AdverseMeasured,
  slSweepAdverse, stav hladin none/present/unknown, plannedTarget, missingContext, unknownKeys,
  hypotheticalGroup / isExecuted; inPerformance() = jediné pravidlo výkonového vzorku.
  Kontext: registr CONTEXT_V2_FIELDS → out.ctx[pole] = { state: value | none | unknown, value };
  v3: out.nearLevels[] { level, price, testState, legacySide, ticksFromEntry, index, fromEntry,
  fromStop, toTarget, position }, nearLevelsNone, nearLevelsState (present / none / unknown),
  out.derived (přepočet Labu), out.exported, exportedOldShape, out.derivedMismatch, out.dataCheck, gradeOrigin.
  normalizeRecords(trades, dayNotes) = normalizeRecord + co jde jen přes celý deník (pořadí
  v dni, kontext dne); samotný normalizeRecord má obojí nevyplněné.
- app/health.js – zdraví dat (A–D, kontroly 1–17, úplnost polí, pokrytí kontextu, neznámé
  klíče, blok „naživo bych nevzal"). 14 / 15 cíl a SL na špatné straně, 16 hladiny za SL / za cílem
  (stav `info`, ne chyba), 17 dopočty deníku × přepočet Labu
- app/sltp.js – fáze 2 „SL a TP": verdikt po obchodech, MAE vítězů, MFE stopnutých, SL sweep, mřížka
- app/context.js – „Kontext": registr dimenzí (DIMENSIONS, 13 v 5 skupinách) a koše (BUCKETS – jen
  pořadí v dni), rozpad N / win % / průměr R / expectancy R (+ avgWinR / avgLossR, pnl), stav dimenze,
  compared (skupiny v porovnání od největší), řádky pro „Co vyplnit" (fillRows)
- app/strength.js – „Hladiny" (v3 B2): dotčena / nedotčena z dráhy [−MAE, +MFE], přesah, rozložení
  po `bin` ticích (distribution), podle typu a netest / test, stopBehind (stopnuté × přeživší),
  nearestAhead (cíl dosažen × nedosažen), kontrolní skupina podle nearLevelsState
- app/sequence.js – fáze 3 krok 1 „Denní risk": runs test, permutace nejdelší série ztrát,
  podmíněný win rate, verdikt jednou větou. sequenceBase = množina a pořadí obchodů pro celou fázi 3
- app/daysim.js – fáze 3 krok 2: simulátor dne (pravidla, jednotka R, souhrn variant, po dnech)
- app/variants.js – fáze 3 krok 3: mřížka variant (rodiny po jednom pravidle), leave-one-day-out,
  časové rozdělení, stabilní oblast / osamělá / nespolehlivá, náhodné vynechání
- app/overview.js – analyses(ctx): JEDINÉ místo, kde se pro render spouští analýzy (memo na ctx) –
  Souhrn i obrazovky čtou tentýž objekt. Stavy analýz (✓ / ~ / –, *State), computeOverview → bloky
  „Co vyplnit" a „Kdy to bude". NIC NEPOČÍTÁ: bere výsledky analýz a jejich prahy.
- app/summary.js – karty SL, TP, Hladiny, Denní risk, kontext, data (nahoře obrazovek v Pokročilých);
  NAV a START_SCREEN. Obrazovka Souhrn od 0.5 není. Nic nepočítá, jen skládá z analyses.
- app/diagnosis.js – Diagnóza (ZADANI_LAB_PRESTAVBA §2): JEDINÝ katalog srovnání COMPARISONS
  (when: before / after / day; question / explain / help), karta = srovnání se všemi skupinami, věta,
  odlehlé obchody, seznamy lists.loss / gain, hlavička, P/L po týdnech, „Vstup, SL nebo cíl?"
  (čísla z LabSlTp), slova v poznámce (DEFAULT_WORDS, views.diagWords). Množina = sequenceBase.
- app/whatif.js – Co kdyby (§3): předvolby, varianta A–D, tradeOutcome (§3.4, konzervativně),
  pravidla dne přes LabDaySim, souhrn, „stejné obchody", drží to? (VA.leaveOneDayOut / timeSplit),
  text do schránky. Tvar varianty čistí views.js (cleanWhatIfConfig – jeden tvar pro okno i views.json).
- app/ui.js (kostra, výběr nahoře, H.filtersOf = výchozí instrument) + ui-common/ui-summary/ui-diagnosis/
  ui-whatif/ui-health/ui-sltp/ui-levels/ui-context/ui-risk.js + index.html. Obrazovka může mít
  onClick / onChange(e, api, ctx) pro vlastní ovládání (Co kdyby, nastavení diagnózy v Datech).
  ui-summary.js kreslí karty (data-card … <!--/card-->) – obrazovky v Podrobnostech dávají nahoru tutéž.
  Obrazovka může vrátit screen.scope(ctx) → { n, note } pro hlavičku „Počítá se".
  Obrazovky skládají sekce přes LabUI.sections(screen, [{ id, title, state, headline, body, missing }], views).

## Pravidla analýz (fáze 2)
- Do výpočtů jen NAMĚŘENÉ MFE/MAE (tier nt8 / manual). Dopočtené se ukazují zvlášť.
- Maximum ve směru / proti je známé jen se známým průběhem BĚHEM obchodu (naměřené
  MFE/MAE, nebo fakt exekuce: target ve směru, stoploss proti) – samotný pohyb po
  výstupu by ho podhodnotil. Jinak null.
- SL sweep: u neztrátových rozhoduje MAE během obchodu, u stopnutých pohyb za stopkou;
  přežití stopnutého bez zapsaného pohybu po stopce = „nad pozorovaným rozsahem".
- Hladiny (v3 B2): nedotčená hladina (poloha mimo dráhu [−MAE, +MFE]) do reakce nevstupuje; poloha
  jen přesným přepočtem ceny přes velikost ticku (nebo ticky řádku ze starých dat se stranou).
  Žádná tolerance, koš ani role – rozložení po 1 ticku, sloučení je jen zobrazení.
- 'unknown' (nevyplněno) nikdy nespadne do kontrolní skupiny 'none'.

## Pravidla analýz (kontext v2 – docs/ZADANI_KONTEXT.md část B)
- Tři stavy, nikdy dva: hodnota / vědomě žádná (absLocation NONE, pathProfile UNKNOWN,
  dayType UNKNOWN, newsEvent NONE, žádná zóna u SL) / nevyplněno. Nevyplněno NIKDY nespadne
  do „žádná"; „vědomě žádná" je normální skupina (kontrolní), nevyplněno jen počet.
- Dopočty z cen a časů počítá Lab SÁM (i nad starším exportem). Hodnota z exportu slouží jen
  ke kontrole 17; při nesouladu Lab počítá se svým přepočtem (rozhodnutí uživatele 11. 10.)
  a nic nepřepisuje. targetOnLevel, gradeRetro a session se jen přebírají, nedomýšlí se.
- Stav dimenze = stávající prahy (10 / 30) nad DRUHOU největší skupinou – porovnání potřebuje
  dvě. Nevyplněno ani řádky „stranou" (známka změněná dodatečně / doplněná zpětně) do prahu
  ani do věty nevstupují.
- Koše jen v LabContext.BUCKETS: tradeNoInDay 1 / 2 / 3 / 4+ (koše hladin v3 zrušila).
- „Co vyplnit": pole kontextu se řadí ZA hrdla analýz fáze 2, fill rate zůstává poslední.

## Pravidla analýz (fáze 3 – PLAN_RISK_MANAGEMENT.md)
- **Legacy obchody do sérií a USD VSTUPUJÍ** (rozhodnutí uživatele 3. 10.): výsledek
  a pnlRaw u nich platí, nejistá je jen konvence bodů → do ničeho v R/bodech ne.
  Bez nich má Phidias 1 jen 9 dnů místo 35. Počet legacy vždy vidět na obrazovce.
- W = target, L = stoploss; breakeven / jiné ze sekvence vypadnou a jen se spočítají.
- Runs test a permutace přes celou chronologickou sekvenci (tak sedí čísla v plánu §7);
  podmíněný win rate uvnitř dne (série se na začátku dne nuluje).
- „Naživo bych nevzal" zrcadlí deník (výchozí mimo). Backtest_1 −1,64 z plánu je S nimi.
- `pnl` v exportu je ABSOLUTNÍ hodnota (vždy > 0) – znaménko nese jen `pnlRaw`.
- Simulátor: R obchodu = pnlRaw / (1 R v USD); 1 R = medián ztráty na SL (vč. komise),
  přepsatelný. rMultiple nejde – legacy ho nemají. Varianta bez pravidla = přesně P/L deníku.
- Phidias 1 míchá instrumenty (MES 134, FDXS 8, ES 1) – UI to hlásí, nic nefiltruje samo.
- Mřížka: Lab NEVYBÍRÁ vítěze (§8.2) – žádné doporučení, řazení podle metriky ani zvýrazněné
  maximum. Jen stabilní oblast (≥ 3 sousední hodnoty, projdou LOO, stejné znaménko), osamělá
  kladná = šum, neprojde LOO = nespolehlivá. Pod 20 dny nic z toho, jen popis.
- Při záporné expectancy každé ubírající pravidlo vyjde kladně → sloupec „Náhodné vynechání“.

## Přestavba 0.5 (docs/ZADANI_LAB_PRESTAVBA.md, 21. 10.)
- Navigace: Diagnóza (start) · Co kdyby · Data · Pokročilé ▸ (SL a TP, Hladiny, Kontext, Denní risk –
  beze změny, sbalené ve výchozím stavu, views.navAdvancedOpen). Souhrn zanikl.
- Výběr nahoře: deník · období · instrument (výchozí nejčastější, „Všechny" = H.ALL_INSTRUMENTS) · setup.
- Diagnóza a Co kdyby počítají nad sequenceBase (legacy do $ ano, do R a ticků ne), pořadí v dni nad
  výběrem. Nevyplněno = vlastní skupina, do řazení ani vět ne. „Dopad“ zrušen v 0.5.204 (viz Srozumitelnost).
  Věta smí říct fakt simulace („Kdyby…, P/L by bylo X místo Y"), ne doporučení.
- Co kdyby: nerozhodnuté mimo P/L + nejhorší případ; „rozdíl na stejných obchodech" (bez nerozhodnutých
  na obou stranách) – na něm stojí „Drží to?". Bez toho by vypadnutí nepřepočitatelných obchodů
  vypadalo jako účinek varianty (1:1 na Phidias 1: +121 $ proti skutečnosti, ale −92 $ na stejných).
- Kontrolní čísla §4 (tests/control-numbers.test.js) sedí 21. 10. všech 10. Fixtura z reálného exportu
  se do repa nekopíruje: LAB_FIXTURE=<cesta k exportu> npm test, nebo Claude files/phidias1-2026-10-21.json.
- postExitAdverseFirst se v Co kdyby NEPOUŽÍVÁ (deník ukládá „Ne" i bez odpovědi). Rozhodnutí
  uživatele 21. 10.: cena po výstupu došla na SL → SL, i když došla i na cíl; runner zpět na vstupu → BE.
- backToEntry (normalize.js) = touchedEntry deníku (jen výstup v zisku) + výstup na vstupu / pod ním
  = true. Potvrzeno uživatelem 21. 10.
- Co kdyby NEVYBÍRÁ optimální variantu – pravidlo „Lab nic nedoporučuje" potvrzeno uživatelem 21. 10.
  (dotaz na „optimální variantu" → zůstává jen porovnání variant vedle skutečnosti). Mřížka variant
  se stabilní oblastí byla nabídnuta jako alternativa, nezadána.
- BE celé pozice (cfg.be.afterR, whatif.beOutcome) vedle runner + BE (rozdělení). MAE > 0 při zapnutém
  BE = BE (pořadí neznáme) → výsledek je spodní odhad (2:1 + BE 1R na Phidias 1: −668 $ na stejných).

## Přehlednost (ZADANI_PREHLEDNOST.md, od 0.4 ZADANI_LAB_SOUHRN.md)
- Navigace do 0.4: Souhrn · Podrobnosti ▸ · Data. Od 0.5 viz Přestavba výše.
- Souhrn se otevírá po spuštění a musí se vejít na 1920 × 1080 bez scrollu: výsledek + equity v R,
  čtyři otázky (SL, TP, Hladiny, Denní risk), kontext – největší rozdíly, řádek dat. Žádné tabulky,
  žádné doporučení (test hlídá „doporuč", „nastav si", „optimální", „vyhýbej" na všech obrazovkách).
- Souhrn NIC NOVÉHO NEPOČÍTÁ: karty berou analyses(ctx); obrazovka v Podrobnostech má nahoře
  TUTÉŽ kartu (test porovnává HTML karty po značku <!--/card-->).
- Rozhodnutí uživatele 14. 10.: karta Hladiny = jen N dotčených (bod zlomu se nehledá – byl by to nový
  výpočet s rizikem šumu, doplní se, až ho uživatel definuje); kontext porovnává DVĚ NEJVĚTŠÍ skupiny
  dimenze (tytéž, na kterých stojí práh), ne extrémy. Verze 0.4.0 podle zadání.
- Tři stavy, nic mezi: ✓ ví se (projde prahem analýzy) · ~ zatím slabé (věta začíná „Předběžně")
  · – nejde (věta říká co chybí a kolik). Prahy = ty, které už ukazují obrazovky: pod SAMPLE_GREY 10
  nejde, pod SAMPLE_WARN 30 slabé (SL sweep a mřížka SL × TP 50); runs test platný = 10 zisků
  i 10 ztrát; mřížka variant 20 dnů; pravidlo ze simulátoru je ✓ jen nad 20 dny a když jeho
  varianta v mřížce projde bez jednoho dne, v čase a není osamělá. Prahy se kvůli plnějším
  obrazovkám NESNIŽUJÍ – prázdno je správná odpověď.
- „Co vyplnit" se odvozuje z řádků použitelnosti zdraví dat: jen pole, kterému někde chybí
  a jehož analýza není ✓ (bez vlastního stavu – R statistika, plánovaný cíl – pod cílem 50).
  Seskupené podle chybějícího pole, od nejmenšího N; fill rate na konci (do hrdla se nepočítá).
- „Kdy to bude" = prognóza zdraví dat (cíl 50, tempo použitelné ÷ obchodní dny), nepočítá se znovu.
- Na čtyřech obrazovkách je každá sekce sbalená, hlavička nese hlavní číslo / verdikt.
  Rozbalené se pamatují per obrazovka (views.json openSections) a přežijí změnu deníku.
  Analýza, která nemůže běžet, se nekreslí – jen „Zatím nejde — chybí …" a odkaz na „Co vyplnit" (Data).
  Pořadí: ✓, pak ~, pak –.

## Stav
- Fáze 1 (Zdraví dat) + opravy (kontrola 11, prognóza z hrdla, práh fill rate) a fáze 2
  (SL a TP, Síla hladin) hotové na větvi test (0.2.0), čekají na ověření uživatelem.
- Fáze 3 (PLAN_RISK_MANAGEMENT.md §9): krok 1 sekvenční analýza potvrzený a commitnutý;
  krok 2 simulátor dne, krok 3 mřížka variant a hypotetické obchody (deník 4.7.3, přepínače
  no fill / vynechané) na test, vydané 5. 10. jako pre-release v0.3.0 (test); čekají na
  ověření uživatelem, pak merge do main.
- Přehlednost (ZADANI_PREHLEDNOST.md, 6. 10.): úvodní obrazovka „Co teď vím" + sbalené sekce
  (0.3.1) a vlastní volby deníku z exportu `taxonomy` místo „Neznámých klíčů" (0.3.2, potřebuje
  deník 4.7.4) – na test, vydané 8. 10. jako pre-release v0.3.2 (test); čekají na ověření
  uživatelem, pak merge do main. Přehlednost měla přednost před krokem 4.
- Kontext v2 (docs/ZADANI_KONTEXT.md část B, 11. 10.): normalizace nových polí a dopočtů,
  kontroly 14–17 + pokrytí ve Zdraví dat, obrazovka „Kontext", zóny u SL v Síle hladin,
  řádky kontextu na „Co teď vím" (0.3.3, potřebuje deník 4.8.1+ kvůli `derived`; starší export
  projde jako nevyplněno). Vydáno až v rámci v0.4.0 (0.3.3 samostatně nevyšla).
  Stav dat 11. 10.: Phidias 1 má 5 z 18 dimenzí se vzorkem (vše „předběžně"), Backtest_1 2;
  ruční pole jsou skoro prázdná (trendHtf / grade 2 obchody). Kontrola 17: Phidias 1 4 z 171
  (řádek NONE, viz Schéma), 8 FDXS nejde ověřit.
- 0.4.0 (14. 10., docs/ZADANI_LAB_SOUHRN.md): kontext v3 dorovnaný na deník 4.8.5 + Souhrn
  a nové rozložení. Commitnuto na test spolu s 0.3.3 a vydáno 14. 10. jako pre-release v0.4.0 (test)
  s instalátorem – čeká na ověření uživatelem, pak merge do main. 209 testů. Stav dat 14. 10.: Phidias 1 – 44 dotčených hladin (✓),
  SL / TP předběžně, kontext 3 dimenze předběžně; úplnost kontextu 8 % (známka / trend 30m).
- 0.5.0 (21. 10., docs/ZADANI_LAB_PRESTAVBA.md): Diagnóza + Co kdyby, nová navigace a výběr nahoře.
  Commitnuto na test a vydáno 21. 10. jako pre-release v0.5.0 (test) s instalátorem – čeká na ověření
  uživatelem , pak merge do main. 240 testů.
- 0.5.1 (21. 10.): automatické aktualizace + úpravy z večera 21. 10. (postExitAdverseFirst, BE celé
  pozice). Vydáno 22. 10. jako pre-release v0.5.1-test s instalátorem a latest.yml – čeká na ověření. Lab zatím nemá žádné finální
  vydání a aktualizace sama nabízí jen finální → do prvního release_final jen tlačítkem Test verze.
- Tagy od 0.5.1: test = v<X.Y.Z>-test(.N) (pre-release, target test), finální = v<X.Y.Z> (Latest, main),
  vždy zip, .exe, .exe.blockmap a latest.yml.
- Vydání: skilly `.claude/skills/release_test` a `release_final` (gitignored, lokální).
- Další v řadě: fáze 3 krok 4 – dva deníky vedle sebe (§8.1, nikdy nesčítat). NEZAČÍNAT,
  čeká na rozhodnutí uživatele, až bude víc dnů.
  Výsledek kroku 1: Phidias 1 z = +0,47 (náhodné), Backtest_1 z = −0,83.
- Stav dat 6. 10. (Backtest_1, 52 obchodů / 6 dnů): hrdlo = plánovaný cíl s cenou (7 obchodů),
  SR řádky s místem 12/23 (proti TP) a 16/33 (proti SL). Phidias 1: 36 dnů, runs z = +0,57,
  mřížka variant bez stabilní oblasti, „2 SL za sebou" neprojde bez jednoho dne.
- Fixtury z reálných dat (kdyby byly potřeba) patří do „Claude files/" (gitignore), ne do repa.
- 0.5.201 (1. 11.): popisky LTA Levels u hladin v blízkosti (taxonomy.LTA_LEVELS z deníku 4.8.99+),
  vydané jako pre-release v0.5.201-test; čeká na ověření uživatelem, pak merge do main.
- 0.5.203 (6. 12.): dorovnání na deník 4.8.108 (swing pojistka, slovníky, cíl s víc typy, psychika dne
  v Diagnóze, nová pole jen načtená). 270 testů. Vydané 6. 12. jako pre-release v0.5.203-test; čeká na
  ověření uživatelem, pak merge do main. Potřebuje deník 4.8.101+ (journalType), jinak beze změny.
- 0.5.202 (2. 11.): přepínač jednotky vzdáleností ticky / body (app/units.js, LabUnits.context nad
  výběrem → ctx.units; pohled unitMode). Body jen při jedné společné známé velikosti ticku výběru, jinak
  ticky s poznámkou. Logika (sltp, overview, summary, whatif.describeConfig) bere jednotku volitelně,
  bez ní ticky. Zdraví dat zůstává v ticích. Vydané 2. 11. jako pre-release v0.5.202-test; čeká na ověření.
- 0.5.204 (6. 12.): srozumitelnost Diagnózy (viz sekce Srozumitelnost), Slovníček, „Jak číst“, legenda,
  nápovědy v Co kdyby. 279 testů (2 přeskočené bez LAB_FIXTURE). Vyšlo až v rámci v0.5.205-test.
- 0.5.205 (18. 12.): M2 retest (viz sekce níže) + oprava cesty k exportu (aiExportDir). 306 testů. Vydané 20. 12. jako
  pre-release v0.5.205-test; čeká na ověření uživatelem, pak merge do main. M2 retest potřebuje deník 4.8.111.
- 0.5.206 (20. 12.): zóny z minulých dnů, graf výskytu, odhad chybějícího profilu půlhodiny. 311 testů. Vydané 20. 12.
  jako pre-release v0.5.206-test (na Adamův pokyn k vydávání rovnou na test); čeká na ověření.
- 0.5.207 (20. 12.): LTA úrovně jako zdroj zón. 313 testů. Den bez LTA = d.noLta, vyřadí se až po history (ATR, včerejšek).
  Podpis detektoru bere zoneSource/ltaWidth jen mimo profil. Vydáno jako v0.5.207-test.
- 0.5.208 (20. 12.): maxZoneGap (výchozí 8 ticků) – zóna nejdál N ticků pod low M2 (zonesFor). 314 testů.
- 0.5.209 (21. 12.): Strategy tester fáze 1 (viz sekce níže). 324 testů. Vydáno 21. 12. jako v0.5.209-test (Adam „ano, vydat“); čeká na ověření.
- 0.5.210 (21. 12.): starší LTA zóny z XML archivu (lib/lta-xml.js, views.ltaArchiveDir, jen čtení). 327 testů. Vydáno 21. 12. jako v0.5.210-test (Adam „vydat ano“); čeká na ověření.
  Soubor dne D platí celý den D (od 0.5.212; Adam: „z archivu jsou zóny platné vždy pro daný den“; v 0.5.211 od 12:00, v 0.5.210 až od D+1), max 2 pracovní dny zpět, z každé rodiny nejnovější den s KONTRAKTEM dne (NS_LTL = NS_LTL50). Den s archivem deníku má přednost.
  Archiv nese jen LUDVIK a NS / LTL, deník od 1. 11. i Gamma, W, M… – výsledky „LTA“ obou období NEJSOU stejný soubor zón.
- 0.5.211 (21. 12.): filtr Market Profile (DIMS s mp: true – dayVa, ib, vaMove; + openVa). 330 testů. Vydáno 21. 12. jako v0.5.211-test (Adam: „ano, vždy vydat release test“ = trvalý souhlas pro test verze); čeká na ověření.
  mp dimenze NIKDY do subsetsOf / weekContrast (víc pokusů by zvedlo hranici náhody). VA dne = celý den i noc, IB = 60 min RTH.
  Včerejší VA pro vaMove = bg.vaPrev z D.dayLevels (s doplněnými půlhodinami); od 0.5.212 ji bere i openVa.
- 0.5.212 (21. 12.): tester celý den 8–22 h, tabulka po hodinách, filtr Hladiny (level), M2 bez zóny, pravidla M2 z indikátoru M2_Zones (m2Mode best). 340 testů. Vydáno 21. 12. jako v0.5.212-test; čeká na ověření.
- 0.5.213 (21. 12.): SL a cíl jako parametry testeru (hodnota / rozsah), filtr Velikost SL, rozpad výsledku podle zvolené vlastnosti. 342 testů. Vydáno 21. 12. jako v0.5.213-test; čeká na ověření.
  Adam: „Tady nic nechci ručně počítat. Chtěl bych vždy takovouto možnost zanést globálně do testeru.“ → nové nápady = parametr / filtr / rozpad, ne jednorázový výpočet.
- 0.5.214 (21. 12.): zóny a hladiny v grafu (karta dne i graf obchodu), SL vždy za hladinou + filtr SL za hladinou, LVN, starší zóny přímo ze ZIPu, oprava zastaralých Local zón, tabulka Co je k dispozici (pokrytí dat). 348 testů. Vydáno 21. 12. jako v0.5.214-test; čeká na ověření.
- 0.5.216 (21. 12.): složka zón rekurzivně + ZIPy v ní (lta-xml walk, MAX_DEPTH 4). Adam: zóny číst ze „Zóny Ludvík záloha“, ne ze ZonesArchive
  (ten je jen pro replay). LTL z ZonesArchive zkopírované do „Zóny Ludvík záloha\LTL ze ZonesArchive“. 350 testů. Vydáno 21. 12. jako v0.5.216-test; čeká na ověření.
- 0.5.215 (21. 12.): vydané zóny jen pro svůj den (LX.publishedForDay, MAX_BACK 0), VWAP ±1–3σ jako hladiny. 349 testů. Vydáno 21. 12. jako v0.5.215-test; čeká na ověření.
  Adam: „Zóny, které jsou vydané pro nějaký den, platí jen pro ten daný den.“ Profilové hladiny minulých dnů (pVPOC…) se toho netýkají.

- 0.5.217 (22. 12.): jeden tab Strategie (viz Strategy tester níž), signál z podmínek. 356 testů. Adam snímky schválil („Dobré to je.“), vydáno 22. 12. jako v0.5.217-test; čeká na ověření.

- 0.5.218 (22. 12.): kompaktní nastavení tabu Strategie (lišta skupin nad volbami, st.group), okno drží pozici po změně (ui.js lastStandalone).
  Adam: „Potřebuju kompaktnější menu. Nejlépe přímo nad volbami. Celé to zmenšit.“ + skákání okna po změně hodnoty.
- 0.5.219 (22. 12.): tabulka svíček pro ruční porovnání s NT8 (testerDay bars = [konec, O, H, L, C, v, delta, vpoc[]], ticksUntil).
  Delta v konektoru = tick rule jako LTA footprint, ne bid/ask Volumetric. Kvalita ES 22. 12.: 413 dnů, 371 použitých, díry hlavně 6–7/2026.
  Známé: „stav v“ v grafu dne se začátkem 23:00 předchozího večera (27. 3., 26. 10., 30. 10. 2026) neumí večerní minuty; tabulka ano.
- 0.5.220 (22. 12.): KULDA M2 (PRESETS 'K' s ex / stop / data, presetOf(sp, ex)); sled dne = ex.day 'kulda' → ST kuldaSeq nad obchody PO filtrech
  (cíl tr1, pak tr2 opačný směr, konec po SL / čase, dayMax, row.t.confirm ≥ m2From). Data: testTicks (detect) a edgeOff (limit edge / P).
  Adam: SL tick za M2, M2 potvrzená v US seanci (svíčka může být dřív), zavřít ve 22:00, ZS neřešit. ES 22. 12.: 579 obchodů, 38 %, −0,24 R/obchod.
- 0.5.221 (22. 12.): tester načítá data JEN tlačítkem (load), isStale = dataParams ≠ loadedWant nebo archiveStale → zešedne, compute nejede.
  Adam: „Potřebuju, aby to nenačítalo nic a až potvrdím, že jsem vybral, co chci testovat to teprve načetlo.“ NEVRACET automatické načítání.
- 0.5.222 (22. 12.): sp.entryMax (výchozí 4, volba koordinátora, ne Adama; 0 = staré chování) a sp.sigBars; C.hi z candOf. Obchod mimo se zahodí, další kandidát se nehledá.
  Adam: vstup „musí být už na testu M2, ne kdesi úplně mimo“. ES 15–21 h: A 8288 → 4690 obchodů, −0,19 → −0,23 R/obch.
- 0.5.223 (22. 12.): signál ze svíček jen testNo 1 (signalRow; testMax jen pattern edge, K má testMax 10, P 1); limit v candidatesOf do odchodu z M2 (leave(b)),
  M2 retest entriesOf beze změny. Adam: „A je první test M2 … B v rámci M2 jiná … nikdy, že … TESTOVANOU M2 otestuje jiná svíčka a tam je nějaký vstup.“
  Deník Phidias 1: 70 ze 73 M2_OF na entryTestNo 1. ES 15–21 h: A 4690 → 2139 obchodů, −0,23 → −0,27 R/obch.
- 0.5.224 (22. 12.): risk management v testeru: st-core RISK + riskSeq (pravidla = LabDaySim.triggerOf, stav dne jen ze zavřených
  obchodů podle t.at), daySeq = riskSeq(kulda), cfg.risk v clean/combos, skupina Risk v ui-tester. exitSingle/exitSplit vrací at.
  Adam: „Přidej Risk management, co už v Labu máme. Limit trades na den, max SL za sebou atd.“ Hledání/Citlivost jsou M2 retest, risk tam není.
- 0.5.225 (23. 12.): ui.js vrací posuvné boxy s data-scroll podle klíče (graf nad seznamem měnil počet boxů → seznam na 0);
  seznam obchodů testeru data-scroll="st-trades", st.last + tr.last zvýrazní poslední otevřený obchod. Adam: „vyscrolluje nahoru a já pak nevím, kde jsem skončil“.
- 0.5.226 (23. 12.): KULDA ex.m2Src us/eu/asia + euFrom/asiaFrom; kuldaOk (vstup ≥ m2From, M2 z EU/Asie jen s 1. testem v US podle
  firstTestOf = řádky testNo 1) běží v apply PŘED oneTrade. Rozpad u K: řádek P s testMax K. Data od 00:00 vyřadí dny (bez 30min svíček před oknem).
  ES: data 08–22 us 579 −0,24 / eu 539 −0,42 R/obch.; 00:30–22 us 558 −0,23 / eu 518 −0,42 / asia 512 −0,44.

## Srozumitelnost (docs/ZADANI_LAB_SROZUMITELNOST.md, 0.5.204, 6. 12.)
- „Dopad“ zrušen (nedával smysl: zisková skupina mezi ztrátami, číslo větší než celý výsledek). NEVRACET.
  Každá částka v $ na kartě = součet P/L obchodů v jejím rozbalení – jediné pravidlo pro $.
- Karta = jedno srovnání (cardOf): tabulka skupin, věta (sentenceOf) jen při n ≥ 10 na OBOU stranách,
  stav z menší strany; strany = největší vyplněná skupina × ostatní dohromady (u dvou skupin ta druhá).
  Odlehlé (outliersOf): 2 největší |P/L| > ½ P/L strany, n ≥ 3, stejné znaménko.
- Kde ztrácím = nejhorší skupina (n ≥ 10, ne nevyplněno) v mínusu; Co funguje = nejlepší v plusu a
  průměr − průměr zbytku ≥ ½ jejího průměru. Karta jen v seznamu s větší |částkou|, dedup podle množiny
  obchodů (TOP_LOSS 5, TOP_GAIN 3).
- Nesoulad v zadání §5 test 1: +164,3 a +142,3 ze součtu 1 238 $ / 8 obchodů nejsou nad polovinou –
  fixtura testu nese velké obchody (+650, +420), pravidlo zůstává podle textu zadání.
- Měna: export ji nenese → LabDiagnosis.CURRENCY = '$' (jedno místo, až ji deník začne posílat).

## M2 retest – průchod historií (docs/ZADANI_LAB_M2_RETEST.md, 0.5.205, log docs/zadani-log/)
- Data: ai-export/market/<KOŘEN>/<den>.json VERZE 2 (deník 4.8.111, Historie trhu, konektor v12): bars[] s delta a vpoc
  (null = nezměřeno), bars30m[] s profilem. Verze 1 se vyřadí s důvodem. Obchody z deníku sem nevstupují.
- app/retest-params.js = jediné místo parametrů (FIELDS, clean, detectorKey, sanitizeView); detect.js = M2, zóny, testy;
  sim.js = vstupy, SL, cíle; eval.js = kontext, výběr, náhoda, detail, CSV. Vše čisté, běží v lib/retest-worker.js
  (worker_threads, jen čtení), výsledek jen v paměti main.js podle parametrů + podpisu dat.
- Ceny v celých ticích; short = zrcadlo dne (D.mirror) a TÝŽ kód. Nikdy nepsat zvláštní větev pro short.
- Nic z budoucnosti: stateAt(d, i) bere jen svíčky ≤ i a skončené půlhodiny. Dimenze s test:true (zavření testu) nesmí
  podmínit vstup P. Včerejší VA jen u stejného kontraktu.
- Sporné pořadí ve svíčce vždy proti obchodu (SL před cílem, BE hned po TG1, cíl ve vstupní svíčce limitu jen zavřením).
- Výběr vidí jen prvních 60 % dnů; ověření se nikdy nesmí dostat do výběru ani pořadí (test 7). Náhoda = celé dny
  zamíchané, průměr srovnaný na 0, 95. percentil nejlepší síly. Zde Lab vítěze řadit SMÍ (rozhodnutí 10. 11.),
  jinde platí dál „Lab nic nedoporučuje“.
- Obrazovka má standalone: true (bez deníku), sidebar() → #retestParams, mount / refresh. Ověření detektoru =
  views.retest.verified = detectorKey; změna parametru s detect:true ho zneplatní.
- Zóny minulých dnů (0.5.206): D.dayLevels(soubor) pro KAŽDÝ soubor (i vyřazený oknem), řetěz předchozích pracovních dnů
  bez díry a se stejným kontraktem (prepareDays), D.priorZones = zóny, na které se v dalších dnech nesáhlo → d.prior (ticky long,
  mirror je otáčí). Dnešní dotyk před M2 = tested. Typy pVA / pVPOC / pHVN / pVPOC30, age = dnů zpět.
- Půlhodina bez profilu (konektor v12 ji zahodí kvůli jediné minutě bez ticků) se doplní z minut; den se vyřadí až nad
  maxEstPct (25 %) odhadnutého objemu před oknem. Lepší oprava patří do konektoru (posílat profil půlhodiny podle jejího objemu).
- Graf výskytu: IPC retest:day (jen čtení souboru dne), výskyt nese t (ms konců svíček) a zonesAll, obchod v detailu occ.
- LTA úrovně (0.5.207): p.zoneSource profile / lta / both. retestPlan přidá ke dnům archiv lta-levels (MK.ltaFor, podpis do klíče),
  worker ho zúží na kořen (E.ltaOfRoot), D.ltaZones → d.lta = verze [{from, zones}] v ticích; zonesFor bere verzi platnou při
  potvrzení. Bez ID HIGH/LOW a Asie (Adam). ZoneRangeLower/Upper = ticky (ověřeno jen podle velikostí, Adam: „zóna od–do“).
- Stav 20. 12.: Adam stáhl 120 dnů ES (100 použitelných); všechny konstelace „náhoda“, základ −0,06 R.

## Strategy tester (docs/zadani-log/ZADANI_LAB_STRATEGY_TESTER.md, 0.5.209)
- app/st-core.js (LabStrategyTester) = strategie (STRATEGIES, parametry hodnota / rozsah { from, to, step }), katalog filtrů
  (FILTERS: ema / ctx / time, scope all / long / short), clean, combos (strop MAX_COMBOS 300), emaSeries / closedAt, passes,
  evaluate, run. Čisté funkce nad řádky LabRetestEval.scan – detektor a simulaci NEPOČÍTÁ znovu.
- Řádek scan nese sig (signální svíčka vstupu A: t, close v ceně, delta, closePoc v ticích, volK). Nový parametr signálu =
  nové pole v sigOf (retest-eval.js) + pole strategie + signalOk.
- lib/tester-worker.js jen čte (test readonly), vrací lehké řádky + minutové close [t, c, kontrakt]; main.js drží 2 sady
  v paměti (testerData) a ST.run volá synchronně (IPC tester:prepare / run / stop / occurrence). Data = nastavení M2 retestu.
- EMA jen z uzavřených TF svíček (closedAt ≤ čas konce signální svíčky), při změně kontraktu znovu od nuly.
- Rozsah: detail = nejlepší průměr VE VÝBĚRU (≥ 30 obchodů), ověření do volby nevidí. Nový filtr = položka FILTERS + větev
  v passes + filterText + test.
- Texty (Adam 21. 12.): v UI, CSV i reportech NIKDY „výběr / ověření“, ale „starší dny / novější dny“ s daty; u každého R říct
  „průměr na obchod“, nebo „součet“. V kódu a komentářích is / oos (výběr / ověření) zůstává.
- Data testeru = ST.dataParams(nastavení M2 retestu, cfg): vlastní hodiny (cfg.hours), zoneSource both, maxZoneGap 40; worker přidá needZone: false
  (M2 bez zóny, hladiny v row.lv přes D.levelsNear, ZONE_DIMS null) a onlyEntry: 'none'. M2 retest needZone nemá.
- SL a cíl testeru: worker vrací svíčky dnů v ticích (ohlc) a vstup A v row.x; výsledek počítá ST.simulator(ohlc, params)(row, cfg) podle
  cfg.stop / cfg.target / cfg.ex (EXIT). Průběh = S.exitFast / S.exitSplit, musí dávat totéž co S.simulate (test v retest.test.js).
- Mřížka: ST.runSteps (generátor) → main ji počítá po kouscích, nový požadavek starý zahodí; held.cache drží hotovou mřížku při změně cfg.by.
- Nový rozpad = položka v BY + větev v breakdown(); řádek = přesně filtr, který z něj vznikne (addRowFilter).
- Hladiny testeru: D.levelsAt(d, i, p) = jediný zdroj pro graf, tabulku i SL (row.x.under = [druh, lo, hi, …] v ticích, index do D.LEVEL_KINDS).
  Nový druh hladiny = LEVEL_KINDS + levelsAt + KIND_LABEL + barva v zone-chart.js. LVN jen v testeru (needZone false), do M2 retestu nesmí.
- lib/day-files.js readDay = čtení dne pro oba workery i graf (main testerDay). cfg.show = jen zobrazení, nesmí spouštět přepočet.
- LTA: Local/X se vynechá, když existuje System/X (Local/LUDVIK byl od 1. 11. 2026 zastaralý). ZIP (views.ltaArchiveZip) jen doplňuje složku; LTL v ZIPu nejsou.
- p.m2Mode: best (výchozí) = Adamův indikátor M2_Zones 1.2.4, CW charts skript 62, režim HH/LL/OB/GAP; all = všichni čekající; last = staré pravidlo Labu.
  Změní-li se indikátor, změnit i findM2Zones. K platí jen pro last.
- Filtr level: den bez úrovně v row.known = neprojde ani „není u M2“. Časové filtry se mezi sebou sčítají (passesAll), ostatní musí platit všechny.
- Jedna signální svíčka přes víc M2 = jeden obchod (oneTrade, nejnovější M2), až PO filtrech.
- Konfigurace views.tester (views.js jen hrubá pojistka JSON ≤ 20 kB, tvar čistí ST.clean při čtení).

## Tab Strategie (0.5.217, 22. 12.)
- Obrazovka 'tester' (nav „Strategie“) = dřívější Strategy tester + M2 retest; screen 'retest' se přesměruje (ui.js currentScreen),
  LabScreens.retest zůstává jako knihovna: tabParts (Hledání kombinací, Citlivost, Kontrola detektoru), paramField, archiveBox, searchParams.
  Okno hledání = jedny zapnuté obchodní hodiny se scope all (tester.searchWindow), jinak cfg.hours.
- Signál: worker ukládá row.c = { T, lo, tl, none, ib, ibc, edge } (retest-sim candidatesOf + retest-eval candOf, do 30 kandidátů na vzor),
  ST.signalRow(row, sp) vybere prvního kandidáta (condOk / pickCand) a vrátí řádek dědící z výskytu (Object.create) s sig, en, x.
  Řádky bez c (testy, starý tvar) umí jen test / none / rule. Nová podmínka = pole v STRATEGIES + condOk (+ statistika v candOf).
- Předvolby PRESETS = dřívější vstupy; A–D, DS, P ověřené proti row.entries (0 neshod), E záměrně jen „další“ svíčky, F a AF nejsou.
  tOnly: testovací svíčka mimo pravidlo signální svíčky platí jen pro where 'test'. C nebere p.minDelta (parametr jen pro hledání).
- row.lv je ST.packLv (Int32Array čtveřice), čti ho jen přes ST.anyLevel. main drží jen 1 sadu dat (testerData.clear před novou).
- Parametry jen pro hledání (SEARCH_ONLY v ui-tester) jdou do dat testeru jako výchozí, aby nenačítaly znovu.

## Konvence
- Číslování verzí (pokyn uživatele 22. 10. 2026): po 0.5.1 jde 0.5.201, 0.5.202, 0.5.203 … (čte se
  „0.5.2.01, 0.5.2.02“; čtyřmístná verze ani úvodní nula technicky nejdou – electron-builder
  a aktualizace berou jen X.Y.Z). Nová dávka práce = +1 (0.5.201 → 0.5.202), nepřeskakovat.
  Jedno číslo platí pro všechny release_test buildy i release_final té verze – mění se jen tag
  (v0.5.201-test, v0.5.201-test.2 … → v0.5.201).
- Repozitář: github.com/Braunn318/backtest-lab (veřejný, jako deník). `main` = ověřený
  stav, `test` = rozpracované; merge do main až po ověření uživatelem.
- Kód na branchi test, merge do main až po ověření.
- Testy: vestavěný node:test, bez nových závislostí (`npm test`). Spuštění: `npm start`.
- Instalátor: `npm run dist` → dist\Backtest-Lab-Setup-<verze>.exe (electron-builder jen jako
  sestavovací devDependency). Ke každému vydání přiložit k GitHub release vedle zipu se zdrojáky.
- Tento soubor a CHANGELOG.txt jsou sdílený stav napříč chaty —
  po každé dávce změn je aktualizuj.
