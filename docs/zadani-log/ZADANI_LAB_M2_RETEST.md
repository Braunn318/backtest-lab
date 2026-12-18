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
- `npm test`: 298 ok, 0 chyb, 2 přeskočené (kontrolní čísla bez fixtury).
- Náhodná procházka 120 dnů, 2 různé řady: žádná konstelace neprošla jako „drží“ ani „předběžně“; průměr −0,1 až −0,3 R
  (= poplatek + skluz). Uměle vložený rozdíl test najde a označí „drží“.
- Doba: okno 15:30–17:00 asi 30 s, celá RTH asi 3 min (120 dnů).
- Electron s dočasnou složkou: běh, zastavení, ověření detektoru, uložení CSV, odmítnutí zápisu do zdroje, změna parametru.
