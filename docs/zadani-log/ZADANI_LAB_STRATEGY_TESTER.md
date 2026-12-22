# Strategy tester – log zadání

Koncept: Claude Doc „Strategy tester – koncept“ (21. 12. 2026), schválený Adamem: „Přesně tak, do toho. Filtry pak
budeme přidávat postupně.“

## Zadání (Adam, 21. 12. 2026)
- „Udělá se Strategy tester, tam se vybere strategie, kterou naprogramujeme, v tomto případě nějaká ta M2 + OF jako
  modelový příklad. U každé takto přidané strategie se bude upravovat filtr. Bude se dát měnit parametr signální svíce,
  jako je delta, zavíračka vůči POC, volume atd.“
- „V základu je to testovací svíčka, co testuje M2 a zavře nad svým VPOC.“
- Filtry přidávat libovolně, obecně pro všechny obchody nebo zvlášť pro long a short; EMA na libovolném TF a její hodnota,
  „podobně jako to mívají strategie v NT8 strategy testeru“.
- Další požadavky (po fázi 1): Market Profile, zóny z XML záloh hodně dozadu, automatické rolování kontraktů,
  backtest na několik let, získání dat vč. order flow a delty.

## 0.5.209 (21. 12. 2026) – fáze 1
- Nová obrazovka „Strategy tester“ (app/ui-tester.js) nad jádrem app/st-core.js. Detektor M2 a simulace se nepočítají
  znovu: worker (lib/tester-worker.js) jednou projde dny přes LabRetestEval.prepareDays + scan, hlavní proces drží řádky
  a minutové close v paměti a filtry / rozsahy přepočítá hned (desítky ms).
- Strategie M2 + OF = vstup A. Parametry signální svíčky: zavření nad VPOC (ticků, aspoň), delta (libovolná / ve směru /
  proti, |delta| aspoň), objem × medián 20 svíček, nejvýš kolikátý test. Každé číslo jde zadat jako hodnota nebo rozsah
  od–do–krok (strop 300 kombinací). SL a cíl ze stávajících variant simulace.
- Filtry (každý zapnout / vypnout, platí pro všechny / jen long / jen short): EMA (perioda, TF v minutách, podmínka
  sklon ve směru za N svíček TF / cena na straně směru / obojí, max. vzdálenost od EMA), Kontext (kterýkoli koš z M2
  retestu), Čas signálu.
- Výsledek: verdikt jednou větou (drží / slabé / náhoda / ztrátové / málo obchodů), čísla, výběr × ověření, bootstrap dnů,
  equity v R, tabulka „Co udělal každý filtr“ (jen on / ostatní bez něj / ubral / změna průměru), mřížka rozsahů, seznam
  obchodů s grafem.
- Vlastní rozhodnutí:
  - Data (instrument, okno, zóny, detektor) bere tester z nastavení M2 retestu – jedno místo, žádné druhé nastavení.
  - EMA: TF svíčky končí na násobku TF od půlnoci UTC, hodnota platí až po uzavření TF svíčky (signál vidí jen uzavřené);
    při změně kontraktu se EMA rozbíhá znovu (cenový rozdíl mezi kontrakty by ji zkreslil). Minuty mimo seanci se do EMA
    nedostanou, protože soubory dnů je nenesou.
  - S rozsahem se detail ukazuje pro kombinaci s nejlepším průměrem VE VÝBĚRU (aspoň 30 obchodů); ověření do volby
    nevidí. Verdikt „drží“ = kladné ve výběru i v ověření a 5. percentil bootstrapu dnů > 0.
  - Konfigurace se ukládá do views.json (views.tester), tvar čistí LabStrategyTester.clean při každém čtení.
- Na reálných datech (ES, 100 dnů 8. 7.–18. 12., výchozí nastavení M2 retestu): základ 406 obchodů −0,08 R
  (výběr −0,21, ověření +0,13). EMA 50 (5 min) ve směru 261 obchodů −0,02 R. Zavření nad VPOC ≥ 4 ticky 203 obchodů
  +0,09 R, ale výběr −0,19 a ověření +0,50: rozdíl dělá období (od 21. 10.), ne parametr. Nic zatím nedrží.
- Testy: 324.
- Nezávislá kontrola (21. 12.), opraveno: sklon EMA se po rollu počítal přes dva kontrakty; verdikt u rozsahu bral jistotu
  i z výběru, podle kterého se kombinace vybrala (teď jen z ověření, aspoň 30 obchodů); paměť EMA bez stropu (teď 20 řad);
  rozsah bez kombinace s 30 obchody to řekne; čas přes půlnoc; skryté a vypnuté rozsahy nenásobí kombinace; po zastaveném
  načtení nezůstane starý výsledek. EMA bez pohledu do budoucna a zrcadlení shortu ověřeno proti surovým svíčkám bez neshod.
- Adam (21. 12.): „Vůbec nevím co znamená výběr a ověření a ty hodnoty R v nich, jestli je to na obchod, celkově, nebo jak.“ →
  „starší dny / novější dny“ s daty, tabulka po obdobích s průměrem na obchod i součtem, vysvětlení R na místě (i v M2 retestu).

## Dávka 0.5.210 (21. 12. 2026) – starší LTA zóny
- Zadání (Adam): „zóny, které mám v XML zálohované hodně dozadu, takže ty data tam můžeme všechny nahrát.“
- Archiv: 366 souborů, 1. 1. – 28. 9. 2026 (LUDVIK 193, NS_LTL50 172, NS_LTL 1). Od 29. 9. do 31. 10. není ani archiv, ani deník.
- Platnost od dalšího dne (jen 0.5.210; od 0.5.211 platí od 12:00 téhož dne, viz níže): deník od listopadu zapisuje nové LUDVIK zóny zhruba mezi 16. a 18. hodinou, okno je
  15:30–17:00, takže soubor dne D v okně D ještě nemusel existovat. OTEVŘENÉ: přesný čas zveřejnění potvrdí Adam.
- Rolování kontraktů: deník 4.8.111 / konektor 12 už umí, nic se neprogramovalo.
- Nezávislá kontrola: žádný pohled do budoucna, parser shodný s deníkem nad všemi 366 soubory, čísla přepočítaná vlastním
  kódem seděla. Opraveno: kontrakt dne (soubor jen s jiným měsícem se přeskočí), NS_LTL + NS_LTL50 jedna rodina, stáří nejvýš
  2 pracovní dny (dřív 5 dnů), důvod vyřazení při jiném kontraktu, zmizelý soubor, neuložená cesta.
  Neopraveno (drobné): nečitelný den zůstane v paměti do restartu.
- Výsledek po opravách (ES, cíl 1:2, S1, R průměr na obchod): zdroj LTA 29 → 77 dnů, 195 obchodů −0,06; do 31. 10. 95 obchodů
  −0,46; od 1. 11. 100 obchodů +0,32. LUDVIK do 31. 10. −0,55 (67), od 1. 11. +0,50 (35). V obou obdobích nedrží nic.

## Dávka 0.5.211 (21. 12. 2026) – Market Profile
- Zadání (Adam): „do toho taky zakompponovat Market profile“. Výběr tří filtrů je návrh Claude, Adam ho zatím nepotvrdil.
- Pravidla: dnešní VA = profil celého obchodního dne (i noc) do svíčky před testem M2; IB = 60 minut od otevření RTH, dřív „ještě
  není hotová“, s chybějící minutou neznámá; posun VA = obě hrany výš / níž než včera (jen stejný kontrakt a předchozí pracovní den).
- Výsledek (ES, 100 dnů, zóny z profilu, cíl 1:2, S1, R průměr na obchod; starší dny do 20. 10. / novější od 21. 10.):
  cena mimo dnešní VA ve směru obchodu 31 obchodů +0,11 / 33 obchodů +0,57; VA posunutá ve směru 95 +0,15 / 76 +0,15 (po opravě včerejší VA; před ní 85 +0,02 / 75 +0,24);
  základ 248 −0,21 / 158 +0,13. Vyzkoušeno 14 hodnot filtru, takže obě jsou kandidáti k ověření na delší historii, ne závěr.
- Nezávislá kontrola: žádný pohled do budoucna, směr i short v pořádku, M2 retest shodný s předchozí verzí. Opraveno: včerejší VA
  se počítá stejně jako dnešní (doplněné půlhodiny), svátek CME se přeskočí, konec první hodiny podle začátku testovací svíčky,
  nové sloupce CSV na konci. OTEVŘENÉ: „Otevření × VA včera“ má stejnou nepřesnost včerejší VA už dřív; oprava změní čísla M2 retestu.
- Zóny z archivu: Adam 21. 12.: „Zvěřejňují se většinou dopoledne.“ → soubor dne platí od 12:00 Berlín téhož dne, dřív předchozí
  soubor (lib/lta-xml.js PUBLISHED). Pozor: deník od listopadu zachytil změnu LUDVIK zón většinou až mezi 16. a 18. h, tedy
  u Adama v NT8 byly často až během okna nebo po něm. Archiv tedy testuje zóny dřív, než je Adam reálně měl.
- Výsledek zdroje LTA po změně: 78 dnů, 208 obchodů −0,03; do 31. 10. 108 obchodů −0,36 (dřív 95 / −0,46); od 1. 11. beze změny
  100 obchodů +0,32. LUDVIK do 31. 10. −0,48 (62). Závěr stejný: v obou obdobích nedrží nic.
- Market Profile filtry: Adam „To ještě nevím. Necháme otevřené.“ – další zatím nepřidávat.
- Starší zóny má Adam na Discordu, stažení řeší samostatné vlákno.
- Nezávislá kontrola: pravidlo 12:00 bez chyby, čísla sedí. Čas zveřejnění data nedokazují → ověřit podle časů zpráv na Discordu.
- Adam 21. 12.: „Z archivu jsou zóny platné vždy pro daný den.“ Čas zveřejnění se neověřuje. Hranice 12:00 v kódu zůstává, na okno 15:30–17:00 nemá vliv; pro okno před 12:00 by se musela zrušit.

## Dlouhá historie ES (21. 12. 2026)
- Adam stáhl 413 dnů (19. 5. 2025 – 18. 12. 2026), 367 použitelných, jen 25. 12. a 1. 1. chybí. 37 dnů má deltu neúplnou (hlavně
  červen a červenec 2026), proto většina ze 46 vyřazených.
- 267 dnů před 8. 7. 2026 při volbě filtrů nikdo neviděl = poctivá zkouška. Cíl 1:2, S1, R průměr na obchod:
  základ 1026 obchodů −0,17; cena mimo dnešní VA ve směru 195 −0,04; VA posunutá ve směru 413 −0,19; EMA 50/5 sklon 658 −0,16;
  zavření ≥ 4 ticky nad VPOC 437 −0,06. Nic z dřívějších kandidátů neobstálo.
- Celá historie: základ 1432 −0,14; bez poplatku −0,05; bez poplatku i skluzu −0,01 → hrubá výhoda nula, ztráta = náklady.
- LTA zóny (od 1. 1. 2026, 193 dnů): 466 obchodů −0,13; leden – 7. 7. 258 obchodů −0,21.
- M2 retest, 755 809 konstelací: všech 20 nejlepších má štítek náhoda.

## Dávka 0.5.212 (21. 12. 2026) – hodiny a hladiny
- Zadání (Adam 21. 12.): „Jako daalší filtr potřebuju přidat časy obchodování: Chceme vědět, jestli setup fungujei v jiných hodinách.“
  „Co se týká kontextu a hladin, tam tomu teda vůbec nerozumim. Nevybere to žádné obchody, jsou zóny opravdu správně zaneseny do
  cenových hladin? Vidím na grafu všude jenom VA 30M.“ A k pěti obchodům, kde stroj M2 neviděl: „Tyto obchody vidím a jsou tam správně.“
- Příčina 1: detektor zahodil M2 bez zóny pod sebou. Ze 5 obchodů měly M2 v datech 4; 10. 12. 18:30 short 7110,50 M2 podle pravidel nemá.
- Příčina 2: tester bral zdroj zón z M2 retestu, výchozí je jen profil → filtr LTA dal vždy nulu; hlavní zóna byla skoro vždy VA 30M.
- Ceny LTA: ID HIGH = high předchozího dne přesně (±1 bod) ve 25 z 32 dnů. Zbylé dny mají v archivu starší ID hodnoty
  (3.–5. 11., 11. 11., 24.–27. 11.: úrovně se v NT8 neobnovily) nebo jiný začátek dne. Ceny a kontrakt sedí, problém je čerstvost dat.
- Mimo zadání, rozhodl Claude: výchozí den 8:00–22:00, hodiny od :30, vzdálenost hladiny výchozí 8 ticků, jeden obchod na signální svíčku.
- Adam 21. 12. k 10. 12. 18:30: „Byla to svíčka v 18:17, to je M2.“ (snímek CW charts s indikátorem M2_Zones) → Lab měl jinou definici:
  barva svíčky místo 50 % rozpětí a potvrzení do 5 svíček (tahle M2 se potvrdila za 10). Ze tří režimů indikátoru dává přesně boxy
  ze snímku jen HH/LL/OB/GAP → výchozí. Port × indikátor: 413 dnů, 165 615 M2 (best + all), žádná neshoda. M2 před začátkem okna se dál nebere.
- Živé M2_OF obchody (112): stejný vstup 45 → 58, bez odpovídající M2 20 → 8 (náhoda: stejný vstup 11 %). Všech pět sporných se našlo.
- Výsledek (ES, 371 dnů, 19. 5. 2025 – 18. 12. 2026, S1, 1:2, R průměr na obchod): bez filtrů 20 364 obchodů −0,26; 15:30–17:00 2 663
  obchodů −0,21. Žádná hodina nevydělává, nejméně špatná 18:30–19:30 (−0,16) a 16:30–17:30 (−0,17). LTA u M2 v 15:30–17:00: 881 obchodů
  −0,17, LUDVIK 692 −0,19. ID a W jsou jen od 3. 11., příliš málo obchodů na závěr.
- Nezávislá kontrola: vlastní přepočet ze surových souborů přes 12 000 řádků bez neshody, žádný pohled do budoucna, M2 retest se starými
  pravidly shodný (až na openVa). Opraveno: psaní času z klávesnice, zkrácené dny, „není u M2“ bez předchozího dne, dvoje hodiny v tabulce
  filtrů, pozdní limit v grafu, Zastavit, hláška u špatných hodin.
  Neopraveno (vědomě): „je“ a „není u M2“ se můžou o pár obchodů překrývat (svíčka přes dvě M2); signál před koncem hodin může vstoupit
  limitem až po nich (59 z 2 614); ráno test zná LTA zóny z XML, které mohly vyjít až během dopoledne (Adam: platí pro celý den).

## Dávka 0.5.213 (21. 12. 2026) – SL, cíl a rozpad jako trvalé volby
- Adam 21. 12. (na nabídku spočítat širší SL): „Tady nic nechci ručně počítat. Chtěl bych vždy takovouto možnostzanést globálně do testeru.“
- Hotovo: SL a cíl jako parametry i rozsahy, filtr Velikost SL, rozpad výsledku podle zvolené vlastnosti, SL / cíl / konec u obchodů.
- Mimo zadání, rozhodl Claude: pásma velikosti SL v rozpadu (do 2, 2–3, 3–4, 4–6, nad 6 bodů), „SL nejmíň“ obchod nechá a SL posune,
  filtr Velikost SL obchod vynechá; je-li nejmíň > nejvýš, platí nejvýš.
- Kontrola: nový výpočet × M2 retest na celé historii ES, 24 639 vstupů × 87 kombinací SL a cíle = 2 069 676 porovnání, 0 neshod.
- 285 kombinací na 371 dnech bez filtru asi 10 s, okno mezitím reaguje.
- Nezávislá kontrola: vlastní simulace ze surových svíček 4 743 300 porovnání bez neshody, žádný pohled do budoucna, M2 retest beze změny.
  Opraveno: Načíst data znovu mazalo výsledek, „Přepočítávám“ po Zastavit, řádek rozpadu ≠ filtr z něj, řádek „neznámé“, vysvětlení
  nepočítaných signálů, zešednutí starého výsledku, strop S2 z nastavení M2 retestu.

## Dávka 0.5.214 (21. 12. 2026) – zóny v grafu, SL za hladinou, ZIP
- Adam 21. 12.: „Nejsem si jist, jestli jsou hladiny a zóny správně načteny. Chtěl bych je vidět znázorněné v grafu. Dále bych chtěl vidět
  možnost, že SL musí být vždy za nějakou hladinou, jedno jestli LTL, LUDVIK nebo HVN, LVN apod. Toto taky přidat do filtru, ověřit ovšem
  funkčnost a že jsou zóny správně načteny. Stačí, když jsou ty zóny v zip souboru?“
- Hotovo: karta Zóny a hladiny v grafu (den, čas, tabulka cen, zdrojový soubor), stejné zóny v grafu obchodu, Stop loss „pod M2 a vždy za
  hladinou“, filtr SL za hladinou, rozpad podle hladiny za SL, LVN, čtení ZIPu bez rozbalení.
- Adam 21. 12. (projektový chat): „Zatím v tom mám trošku guláš. Které zóny za které období tedy máme k dispozici? Bez toho těžko budu něco
  backtestovat.“ → karta Data má tabulku Co je k dispozici (období, dnů, díry). LTL chybí před 7. 1. 2026 a 1.–30. 10. 2026.
- Chyba, kterou Adam tušil: archiv deníku má od 1. 11. LUDVIK dvakrát. Local/LUDVIK_NT8.xml = 13 zón beze změny od 1. 11. do 21. 12.,
  brát se nemají. Platí System. Změní i výsledky M2 retestu se zdrojem LTA od 1. 11.
- Ověření zón: 329 dnů do 31. 10. 2026, 6 723 zón LUDVIK pro ES proti XML ze ZIPu, 0 neshod. ZIP × složka: 193 společných dnů shodných.
- Mimo zadání, rozhodl Claude: definice LVN (vyhlazený objem nejvýš 0,5 × medián, uvnitř profilu), SL se posouvá za nejbližší vybranou hladinu,
  obchod bez hladiny (do 400 ticků) nebo s SL nad „SL nejvýš“ se nepočítá, výchozí hladiny LUDVIK, NS / LTL, HVN, LVN.
- Výsledek (ES, 371 dnů, bez filtrů, 1:2, průměr na obchod): SL pod M2 −0,26 R, vždy za hladinou −0,14 R; pořád ztrátové v obou obdobích.
- Nezávislá kontrola: ceny 52 443 LTA zón proti surovým XML a deníku 0 neshod, graf × test 376 obchodů 0 neshod, stop „za hladinou“
  63 600 porovnání a filtr 48 nastavení bez neshody, M2 retest se zdrojem profil beze změny, žádný pohled do budoucna.
  Opraveno: Local/LUDVIK se bral, když v jedné verzi dne chyběl System (19. 11.), poškozený ZIP hlásí chybu, v grafu obchodu nejde
  vypnout hladina, kterou používá SL nebo filtr, popisek času před první svíčkou, slovo „výběr“.
  Neopraveno (Adam: „Z archivu jsou zóny platné vždy pro daný den.“): soubory na Discordu mají čas 14:00 nebo 16:30, 55 % signálů je dřív.

## Dávka 0.5.215 (21. 12. 2026) – zóny jen pro svůj den, VWAP
- Adam 21. 12.: „Zóny, které jsou vydané pro nějaký den, platí jen pro ten daný den. Počítá s tím tester? Přijde mi, že to nehodnotí uplně
  správně. Dále mi v zónách, za které lze schovat SL chybí VWAP a jeho odchylky.“
- Nalezeno: XML bralo až 2 pracovní dny starý soubor (20 dnů, hlavně NS_LTL50); deník od 1. 11. měl ráno včerejší LUDVIK / LTL, nové až po
  stažení v NT8 (12:27–19:39). Oprava: LUDVIK a NS / LTL = soubor dne z XML, jinak poslední verze dne v deníku, platí od začátku seance.
- Dopad (ES, 371 dnů): jiné LUDVIK / LTL u 1 927 obchodů ve 44 dnech; bez filtru beze změny, SL vždy za hladinou −0,138 → −0,137 R na obchod,
  filtr SL za LTL −0,062 → −0,044 R na obchod.
- Mimo zadání, rozhodl Claude (Adamovi položena otázka): VWAP od začátku obchodního dne (0:00 Berlín), odchylky = objemově vážená σ
  typické ceny, ±1, 2, 3. Ověřeno proti surovým svíčkám na 255 obchodech, 0 neshod.
- Nezávislá kontrola: LUDVIK / LTL v testeru = vydané zóny dne ve všech 24 639 řádcích, graf 252 obchodů, VWAP 10 778 řádků, stop 295 500
  porovnání, vše bez neshody; ostatní LTA a M2 retest se zdrojem profil beze změny. LUDVIK 359 dnů (dřív 364), NS / LTL 174 (dřív 186).
  Opraveno: čas „ostatní LTA“ u umělé verze od začátku seance. Nález: v 5 dnech jen s deníkem (18., 20., 24., 26., 27. 11.) je LUDVIK
  stejný jako předchozí den. V XML archivu je to u ~15 % dnů běžné nezměněné vydání, takže se den nevyřazuje, jen označí v grafu a v
  tabulce Co je k dispozici. Pomůže XML archiv po 13. 11. 2026.

## Dávka 0.5.216 (21. 12. 2026) – zóny z jedné složky
- Adam 21. 12.: „Zóny se nemají číst odtam, tam jsem je vkládal jenom kvůli replayi. F:\Claude workspace\Trading\Data others\Zóny Ludvík
  záloha zip je tady. Zatím jsou dostahované zóny ve složce ,,chybejici". Tak jak to zkompletovat?“
- Hotovo: složka zón se prochází s podsložkami a ZIPy v ní. Claude zkopíroval 173 souborů NS_LTL z ZonesArchive do podsložky
  „LTL ze ZonesArchive“ (jinak by LTL leden–září 2026 zmizely); LUDVIK v ZonesArchive je celý i v ZIPu.
- Nezávislá kontrola: složka záloha = 0.5.215 (ZonesArchive + ZIP) ve všech 413 dnech, 0 rozdílů, navíc LUDVIK 16.–27. 11. (10 dnů,
  ES 12-26). Odolnost (přednost XML, víc ZIPů, poškozený ZIP, prázdné soubory, smyčka) v pořádku. Drobnosti neopraveny: nad 4 ZIPy se ZIP
  čte znovu, smyčka přes junction najde soubor pod delší cestou.

## Dávka 0.5.217 (22. 12. 2026) – jeden tab Strategie, signál z podmínek
- Adam 21. 12.: „Mám tam 2 taby: M2 retest a Strategy tester. Mělo by to být sjednoceno do jednoho, kde bude například M2+OF a tam budou
  integrovány všechny ty možnosti, co mám v tabu M2 retest. Než cokoli vydáš, tak to musíme promyslet.“ Návrh (artefakt) schválený 21. 12.
  („Ano.“): hodiny místo pevného okna (výchozí filtr Obchodní hodiny 15:30–17:00), čtyři odpovědi nahoře nahrazuje Kde to funguje,
  hledání kombinací zůstává na tlačítko, jeden tab Strategie místo dvou, vydání až po schválení snímků.
- Adam: „zkoumám tam hlavně ty konstelace: Jestli funguje natupo M2 + OF nebo jestli například Break IB uvnitř M2, který zavře nad VPOC
  a změní deltu, chybí mi tam ale pak další nastavení, například jaká delta.“ Break IB = průraz inside baru, průrazová svíčka už je vstupní
  (stop 1 tick nad IB); čekání na zavření jen jako volba („AVE pattern“). Otočení i velikost delty volitelné. Jednotka velikosti: Adam
  „nevím“ → výchozí % objemu svíčky, přepínatelné na kontrakty a násobek mediánu |delta| 20 svíček.
- Signál M2 + OF = podmínky: kde hledat (testovací / testovací, jinak další v M2 / jen další), vzor (libovolná, Break IB stopem, Break IB
  se zavřením, limit na hranu M2), vstup na zavření (pravidlo limitu nad VPOC / market), zavření nad VPOC, delta (ve směru, otočení,
  proti) a její velikost, objem, kolikátý test. Předvolby A, B, C, D, Break IB, E, P = dřívější vstupy M2 retestu. F a AF nejdou složit
  z podmínek, vypadly.
- Worker ukládá ke každému výskytu kandidáty (do 30 svíček na vzor) se statistikami a vstupy; hladiny sdílené tabulkou na svíčku.
  Ověření: vstup A dává na bit stejné statistiky jako 0.5.216 (20 364 obchodů); vstupy B, C, D, Break IB a P se shodují se vstupy
  M2 retestu ve všech 23 215 výskytech 120 dnů (do 10. testu), hladiny pod i nad vstupem 0 neshod. E se liší záměrně: dřív „zavře nad VPOC
  a otočí deltu“ hledalo i v testovací svíčce, teď jen „další“ svíčky.
- Načtení dat 68 s → 45 s, paměť 2,7 → 1,9 GB (lv v Int32Array, hladiny sdílené, čas Berlína s mezipamětí po hodinách, medián v typovém poli).
  V paměti hlavního procesu jen poslední sada dat.
- Mimo zadání, rozhodl Claude: rozpad Kde to funguje navíc podle vstupu (předvolby) a typu SL s tlačítkem Použít; záložka Výsledek má
  týdny, měsíce, kontext ziskových týdnů a MFE / MAE. Okno hledání kombinací = jedny zapnuté obchodní hodiny pro všechny obchody, jinak
  načtené hodiny. Parametry jen pro hledání (S1, S2, C: delta, N, zamíchání) data testeru nenačítají znovu.
- Nezávislá kontrola: kandidáti bez pohledu do budoucna (11 039 kandidátů a 2 892 limitů na hranu při pozměněné budoucnosti beze změny),
  předvolba A = 0.5.216 v 8 konfiguracích a 3 obdobích (0 rozdílů statistik i obchodů), B, D, Break IB a P shodné i s jinými parametry M2.
  Opraveno: C se signální svíčkou „zavře uvnitř M2“ brala testovací svíčku zavřenou nad M2 (2 488 neshod, teď 0); „jen další svíčky“ u Break IB
  nehlídalo testovací svíčku; stará sada dat se v paměti držela při načítání nové; upozornění na Break IB s „jen testovací svíčka“;
  popis filtru Kontext (stav před testovací svíčkou). Neopraveno, jen řečeno v popisku: předvolba C nebere parametr „C: nejmenší |delta|“
  (u signální i předchozí svíčky), velikost delty se nastavuje v signálu. Výchozí 0 = beze změny.

## Dávka 0.5.218 (22. 12. 2026) – kompaktní nastavení
- Adam 22. 12. (projektový chat): „Tak teď je to úplně rozbitý. Na levé straně to vypadá dost strašně. Potřebuju kompaktnější menu. Nejlépe
  přímo nad volbami. Celé to zmenšit. Další věc, co mě nesmírně rozčilovala, že když změním nějakou hodnotu, abych se podíval co to udělá
  s obchody, tak se celý okno vyscrolluje někam do pryč.“
- Hotovo: levý sloupec pryč, nahoře panel s lištou skupin a volbami jen vybrané skupiny (výchozí Signál), menší pole. Překreslení téže
  obrazovky drží pozici okna i tabulek; dřív levý sloupec s vlastním posuvníkem po každé změně skočil nahoru.
- Ověřeno v aplikaci: 1600 × 1000 a 1280 × 800 se zoomem 125 %, změna cíle při posunutém okně 600 → 600 px, tabulka obchodů 300 → 300 px.
- Nezávislá kontrola: pozice drží u čísel, výběrů, předvoleb, času, filtrů, rozpadu i „použít“, přechod z jiné obrazovky začíná nahoře,
  1280 × 800 se zoomem 125 % i 1920 × 1080 bez přetečení. Opraveno: změna parametru, který znovu načítá data (i Limit nad VPOC ve Signálu),
  odscrollovala nahoru (teď se výsledek při načítání jen zešedne a pozice se vrátí, ověřeno 700 → 700 px); dvě tlačítka „Načíst znovu“
  (panel teď „Načíst data znovu“); uříznuté texty voleb. Přepnutí na kratší záložku výsledků okno přirozeně zkrátí, to zůstává.

## Dávka 0.5.219 (22. 12. 2026) – ruční ověření svíček proti NT8
- Adam 22. 12.: „U starších dnů mi nepřijde, že je to spolehlivé. … Potřebuju to nějak manuálně ověřit. Jde to nějak jednoduše?“
- Hotovo: tabulka svíček ±10 min v Zónách v grafu (čísla přímo ze souboru dne), kontrakt, do kdy sahají ticky.
- Kontrola: čísla bez přepočtu, čas v Berlíně přes změny času OK. Opraveno: VPOC při shodě všechny ceny, ticksUntil v upozornění,
  večerní minuty u dnů se začátkem 23:00 v tabulce. Graf „stav v“ pro ně zůstává (známé, CLAUDE.md).

## Dávka 0.5.220 (22. 12. 2026) – setup KULDA M2
- Adam 22. 12.: „Prosím přidej do testu Setup ,,KULDA M2“ … Po openu hledejte první testovanou M2 long nebo short … 1:1 … až dají TG 1:1,
  hledáme následující testovanou LONG. Tu už beru 2:1 … jen do prvního SL … Vždy se vstupuje na testu M2, ale tick nad nebo pod M2 … max 3 M2.“
  Doplnění: SL 1 tick za opačnou hranou M2 = ano; M2, co se potvrdí během US seance (svíčka může vzniknout dřív); zavřít ve 22:00 = ano; ZS neřešit.
- Výchozí stav (můj): signál během otevřeného obchodu se přeskočí; obchodní hodiny 15:30–22:00; limit se plní podle „Limit se naplní“ (průchodem).
- Nezávislá kontrola: sled zopakovaný vlastním skriptem 579 = 579, testTicks 0 / edgeOff 0 beze změny (84 konfigurací, 0 rozdílů), mřížka = run.
  Opraveno: předvolba ukládá data jedním uložením, odchod z KULDA vrací hodiny 17:00 a testTicks / edgeOff 0, P označený v rozpadu.
  Známé: v týdnech posunu letního času (open 14:30) začíná 15:30 až hodinu po openu; filtr na obchod mění sled dne (vyřazený obchod den neukončí).

## Dávka 0.5.221 (22. 12. 2026) – načítání až po potvrzení
- Adam 22. 12.: „Při kliknutí na strategie mi to okamžitě načítá M2. Když chci změnit strategii, načítá to znovu. Potřebuju, aby to nenačítalo nic
  a až potvrdím, že jsem vybral, co chci testovat to teprve načetlo.“
- Hotovo: data jen tlačítkem, zastaralý výsledek zešedne. Přepočet bez načítání (signál, SL, cíl, filtry) zůstává okamžitý (koordinátor se Adama doptává).
- Kontrola: load jen z tlačítka, stale nemůže viset, Zastavit OK. Známé: nové soubory na disku stav nezašedí (tlačítko „Načíst data znovu“).

## Dávka 0.5.222 (22. 12. 2026) – vstup u M2
- Adam 22. 12. (graf 17. 12. short): „naprosto mimo ten vstup, ten musí být už na testu M2, ne kdesi úplně mimo, uprostřed ničeho.“
- Příčina: signální svíčka 20:01 (6 po testu 19:55) zavřela 10 ticků od VPOC, limit VPOC − offset naplněný 20:03 na 7241,50, 4 body za M2.
- Hotovo: entryMax (výchozí 4 ticky, zvolil koordinátor podle mého návrhu) a sigBars (vypnuto). Kontrola: 0 = beze změny proti 0.5.221 u všech předvoleb,
  znaménka long / short ověřena v cenách. Dopad (15–21 h, bez filtrů): A 8288 → 4690, B 9714 → 7703, C 15027 → 9624, D 2396 → 1634, DS 6129 → 3268, E 7887 → 5828.
  Otevřené: hledat při zahození další kandidát? DS má vstup přirozeně dál od M2.

## Dávka 0.5.223 (22. 12. 2026) – jen první test M2
- Adam 22. 12.: „Pokud je M2 již testovaná, po prvním testu nesplní podmínky, tak už prostě neexistuje a vstup se bere pouze na netestované!!“
  a „Možnost A, je první test M2 … B. V rámci M2 se vytvoří jiná, která zavře nad VPOC … Ale nikdy, že za sto let tu TESTOVANOU M2 otestuje jiná svíčka.“
- Graf 18. 12.: obchod byl na 4. testu M2 19:17 (Adam měl testMax 10 a vstup nejdál 12 ticků). Limit navíc čekal až do konce platnosti M2.
- Hotovo: signál ze svíček jen na 1. testu, limit do odchodu z M2. Kontrola: M2 retest beze změny (0 rozdílných dnů), K 579 obchodů jako dřív,
  long / short symetricky. Známé: limit nad M2 se ruší i na první svíčce celé nad M2, i kdyby ji naplnila (187 obchodů A při testech 1–10).

## Dávka 0.5.224 (22. 12. 2026) – risk management
- Adam 22. 12.: „Přidej Risk management, co už v Labu máme. Limit trades na den, max SL za sebou atd.“ (porovnání s deníkem zatím ne).
- Hotovo: skupina Risk s pravidly z Co kdyby. Kontrola: nezávislý výpočet 9 sad 0 rozdílů, bez pravidel 16/16 shodně s 0.5.223, Electron OK.
- ES 15–21 h, A: bez 2139 obch. −0,27 R/obch.; nejvýš 2 za den 720 −0,25; konec po 2 SL za sebou 1145 −0,25.

## Dávka 0.5.225 (23. 12. 2026) – seznam obchodů drží místo
- Adam 22. 12.: „Když otevřu obchod a graf z výběru, tak se to vyscrolluje nahoru a já pak nevím, kde jsem skončil.“
- Příčina: graf přidá nad seznam další posuvné boxy, obnova pozice v ui.js párovala boxy podle pořadí a při jiném počtu je vynechala.
- Electron, ES červen–září: stará verze seznam 1500 → 0 po otevření grafu, nová 1500 → 1500 po otevření i zavření.

## Dávka 0.5.226 (23. 12. 2026) – KULDA M2 z EU a Asie
- Adam 22. 12.: „přidal variantu brát i netestované M2 z EU a případně i z Asie. Brát je v potaz.“ Hranice seancí navrhl koordinátor (EU 08:00, Asie 00:00), měnitelné.
- Kontrola: us beze změny (579), nález „oneTrade před výběrem zdroje ztrácí platné starší M2“ opraven, nezávislý výpočet sedí (eu 539, 00:30: eu 518, asia 512).
- Výsledek ES: EU a Asie KULDU zhoršují (−0,42 až −0,44 proti −0,23 až −0,24 R/obch.), ve starších i novějších dnech.
