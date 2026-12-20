# Log – ZADANI_LAB_M2_RETEST (0.5.205, větev test)

## Discovery (§1, 18. 12. 2026)
- Dny verze 2 v exportu: 0. Je tam 26 dnů ES a 1 den FDXS verze 1 (bez delty a VPOC svíček) – všechny se
  vyřadí s důvodem „bez delty a VPOC (starší soubor)“. Data verze 2 dodá deník 4.8.111 s konektorem v12.
- Cesta k exportu: deník má vlastní složku AI exportu (`aiExportDir` v data-location.json), Lab četl jen
  `customDataDir` → `…/ai-export`, kam deník od 17. 12. nepíše. Opraveno (`resolveSourceDir`), platí pro celý Lab.
- Fixture z reálného dne zatím nejde (žádný den verze 2). Testy jsou syntetické, zkouška celku na
  120 vygenerovaných dnech (náhodná procházka) a přes kód deníku (normalizeBarsPayload → stejné výskyty).

## Rozhodnutí Adama / autora zadání
- Každý návrat k M2 = vlastní výskyt (další až po opuštění M2 celou svíčkou a novém dotyku).
- Signální svíčka B / C / D: dotkne se M2 a nezavře za ní (přepínač „zavře uvnitř M2“).
- HVN: průměr přes 5 ticků, medián cen s objemem v profilu do potvrzení, souvislá oblast nad k × medián.
- Okno pevně 15:30–17:00 Berlín, přepínač podle otevření RTH a celá RTH.
- ES ceny, R s hodnotou bodu MES 5 $ a poplatkem 1,86 $.

## Vlastní rozhodnutí
- M2, potvrzení, test i vstup leží celé v okně. Zóna se počítá i z dat před oknem.
- Rozběhnutá půlhodina nemá v datech profil → objem jejích minut se rozloží rovnoměrně mezi low a high svíčky.
- Hlavní zóna = nejbližší hraně M2. Je to skoro vždy VA 30M (je široká), proto jsou navíc dimenze „HVN u M2“
  a „VPOC 30M u M2“ (do 8 ticků).
- Dvě ceny VPOC se stejným objemem: zavřít se musí nad vyšší z nich.
- Limit ve vstupní svíčce: SL platí dotykem, cíl jen když za ním svíčka zavřela. Po TG1 se BE bere jako zasažený
  i ve svíčce, která TG1 dosáhla. Otevření za SL = výstup na otevření.
- SL pod 4 ticky se neobchoduje (jinak R vychází nesmyslně velké).
- Vstup P nesmí mít podmínku ze zavření testovací svíčky (v okamžiku naplnění ji nezná).
- Navíc vstup „A, jinak první z B / C / D“ – základ pro čtyři odpovědi (S1, 1:2).
- Hranice náhody se měří v síle (průměr ÷ nejistota po dnech), ne v R; jinak ji zvednou vzdálené cíle. Konstelace
  nad hranicí jsou v tabulce první, uvnitř se řadí podle spodní hranice (zadání §6.3).
- Pro stejný vstup a podmínky je v tabulce jen nejlepší SL a cíl, ostatní cíle ukazuje detail.
- „Drží“ = nad hranicí náhody + kladné ověření s N ≥ 30.
- Den se vyřadí i při méně než 90 % svíček v okně nebo když 30min profil před oknem nepokrývá objem.
- Každý výskyt se počítá sám, souběžné obchody se nevylučují.

## Kontrola
- `npm test`: 306 ok, 0 chyb, 2 přeskočené (kontrolní čísla bez fixtury).
- Náhodná procházka 120 dnů, 2 různé řady: žádná konstelace neprošla jako „drží“ ani „předběžně“; průměr −0,1 až −0,3 R
  (= poplatek + skluz). 200 běhů na datech s průměrem 0: něco nad hranicí náhody v 15 (7,5 %), „drží“ ve 2 (1 %). Uměle vložený rozdíl test najde a označí „drží“.
- Doba: okno 15:30–17:00 asi 30 s, celá RTH asi 3 min (120 dnů).
- Electron s dočasnou složkou: běh, zastavení, ověření detektoru, uložení CSV, odmítnutí zápisu do zdroje, změna parametru.

## Nezávislá kontrola (kontrolor)
Opraveno, s testy „kontrola: …“:
1. Vstup P se SL S3 viděl konečné low svíčky, ve které se plní → kombinace se nepočítá.
2. Vlastní složka exportu na C: by zablokovala ukládání nastavení celého Labu → rodič zdroje se zakazuje jen u
   vlastního umístění deníku.
3. Změna parametru během běhu → výsledek nese varování, že je z předchozího nastavení.
4. Půlhodina bez profilu uprostřed dne chyběla v profilu dne → doplní se z minut.
5. Hranice náhody propouštěla 11,5 % místo 5 % → započítaná i nejistota celkového průměru (teď 7,5 %).
6. CSV: cíl „1:2“ by Excel změnil na čas → píše se „2R“.
7. Druhá půlka po částečném výstupu při otevření pod vstupem končí na otevření, ne na BE.
8. Včerejšek jen skutečný předchozí pracovní den. 9. Hloubka 2. a dalšího návratu bez high předchozího testu.
10. CSV nejde uložit ani do aiExportDir při ručním přepisu zdroje. 11. VA při shodě objemů stejná pro oba směry.
12. Vyhlazení HVN jen liché, hodnota bodu podle instrumentu (NQ 2 $), instrument v podpisu detektoru, nový parametr
    „Skluz na SL“ (výchozí 0), v CSV návrat v ticích, zavření − VPOC a počet svíček od testu do vstupu.

K potvrzení Adamem: pořadí tabulky (nad hranicí náhody první), nejmenší SL 4 ticky, SL bez skluzu ve výchozím stavu.

## 0.5.206 (20. 12. 2026) – po prvním průchodu reálných dat
- Data: 120 dnů ES verze 2 (6. 7.–18. 12.). Použitelných bylo jen 62: konektor v12 zahodí profil celé půlhodiny, když jediná
  minuta nemá ticky, a Lab pak den vyřadil. Teď se chybějící profil odhadne z minut (maxEstPct 25) → 103 dnů.
- Adam chtěl „obojí“: zóny z minulých dnů a graf výskytu. Vlastní rozhodnutí: výchozí 3 dny zpět; „netestované“ = na začátku
  dneška nedotčené (dnešní dotyk před M2 jen tested, jako u dnešních zón); jen stejný kontrakt a řetěz bez díry (svátek ho přeruší);
  VA / VPOC / HVN dne a VPOC 30M, na které do konce svého dne nikdo nesáhl.
- Nezávislá kontrola 0.5.206, opraveno: useknutý den (11-18: 21 minut) dával zóny a „nedotčené“ starší zóny → dayLevels ho odmítne;
  odhad profilu se nepočítal do začátku okna (12-16 prošel s 86 % odhadu); citlivost u HVN nepřepočítala zóny minulých dnů;
  graf: SL S2 a cíl zaokrouhlené jako simulace, čáry se nekreslí, kde simulace obchod nemá; IPC odmítne kořen „..“;
  svátky CME (Nový rok, Velký pátek, Vánoce) řetěz nepřeruší. Ponecháno: HVN / VPOC „u M2“ jen z dneška, síla zóny
  z minulého dne vůči mediánu toho dne.
- Výsledek na 100 dnech: všechny konstelace „náhoda“ (nejsilnější 2,8, hranice 5,2), základ −0,06 R na 1 100 obchodech.

## 0.5.207 (20. 12. 2026) – LTA úrovně jako zóny
- Adam: „zónami myslím LTA zóny a levels, mám je archivované“. Odpovědi: všechny úrovně kromě high / low dne a Asie;
  „zóna bývá od–do v rozmezí“, Put Wall apod. ± 4 ticky; „Návrh na konci implementuj“ (volba Zdroj zón + rozpad podle úrovně).
- Vlastní rozhodnutí: ZoneRangeLower/Upper beru jako ticky od ceny (LUDVIK ES 12–62, 6E 15 – v bodech by to nedávalo smysl);
  jen úrovně s kontraktem dne (lokální LUDVIK na starém kontraktu po rolování vypadne); verze úrovní platná při zavření
  potvrzující svíčky; LTA zóna „test“ = dotyk dnes od začátku seance před M2; jednotlivé úrovně jen přehled, do hledání
  konstelací jdou skupiny (40+ košů by zvedlo hranici náhody); výchozí zdroj zůstává profil (ověřený detektor platí dál).
- Výsledek (31 dnů 2. 11.–18. 12.): LTA základ +0,12 R na 342 obchodech, profil ve stejném období +0,18 R na 384. Skupina
  LUDVIK +0,37 R (98), NS / LTL −0,54 R (49). Nic nad hranicí náhody; na víc je potřeba delší archiv.
- Nezávislá kontrola, opraveno: den bez LTA rozbíjel ATR a včerejšek dalších dnů; den s úrovněmi až po okně se počítal jako
  použitý s 0 obchody (teď vyřazen, 29 dnů); prázdná verze nepřepsala starší; Asie i podle souboru ASvPOC; MES → úrovně ES;
  citlivost zkouší ltaWidth; podpis detektoru v profilu se nemění; LTA zóny mimo koš „Zóna z“.

## 0.5.208 (20. 12. 2026) – zóna jen blízko M2
- Adam „ano“ na návrh omezit vzdálenost zóny od M2 (výchozí 8 ticků). Platí pro všechny zdroje zón (profil i LTA).
- Výsledek: profil 100 dnů −0,07 R (998 obchodů), od 2. 11. profil +0,19 R (355), LTA +0,14 R (229, dřív 338 bez omezení),
  obojí +0,16 R (343). Nic nad hranicí náhody.
