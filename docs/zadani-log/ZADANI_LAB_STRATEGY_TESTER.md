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
