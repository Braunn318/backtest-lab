# Lab – automatický průchod historií: M2 na retestu volume zóny z M30

> Zadání pro Claude Code · 18. 12. 2026 · repozitář `BackTestLab DEV`, branch `test`.
> Data: `ai-export/market/<ROOT>/<den>.json` verze 2 (deník, `docs/ZADANI_HISTORIE_TRHU.md` v repu deníku).
> Rozhodnutí Adama 18. 12.: stroj projde historii a vypíše nejlepší konstelace, Adam z nich sestaví
> strategii a tu pak forward-testuje v replayi. Lab smí vybrat vítěze (rozhodnutí 10. 11.).

---

## 0. Cíl

Najít všechny výskyty setupu v historii, odsimulovat varianty vstupu, SL a cíle a vypsat konstelace
(kontext × vstup × SL × cíl), které mají nejvyšší expectancy v R **a drží i na datech, ze kterých nebyly
vybrané**. Odpovědět hlavně na:

- stačí zavření testovací svíčky nad VPOC, a co dělat, když ne (rotace uvnitř M2)?
- jaká volume zóna (HVN / VA / VPOC 30M) a jak silná dává nejlepší reakci?
- je RRR 1:2 moc, nebo málo? Pomůže částečný výstup?
- proč setup některé týdny funguje a jiné ne (např. týden 14.–18. 12.)?

Nový modul, nová obrazovka. Stávající obrazovky a analýzy obchodů z deníku se nemění.

## 1. Fáze 0 — discovery (zapiš do logu, pak pokračuj)

1. Kolik dnů verze 2 (s deltou a VPOC) je v exportu, za které kořeny, kolik svíček má `delta: null`.
2. Jak `lib/paths.js` najde složku exportu (vlastní složka dat `E:\FuturesJournalPRO-Data\ai-export`).
3. Dokud data verze 2 nejsou: fixture z jednoho reálného dne do `Claude files/` (gitignore), syntetické testy v repu.

## 2. Pravidla setupu (long; short zrcadlově)

Všechna čísla označená *param* jsou nastavitelná a Lab je umí projet v mřížce.

1. **Okno dne:** výchozí 15:30–17:00 Berlín (*param*, druhý běh celá RTH). Den bez delty u > 5 % svíček v okně → vyřadit a vypsat.
2. **M2:** negativní 1min svíčka (close < open). Potvrzení = pozdější svíčka celá nad jejím high (low > high M2)
   do *param* K svíček (výchozí 5). M2 = poslední negativní svíčka před potvrzením. Zóna M2 = [low, high], hrana = high.
3. **Volume zóny** (počítá Lab z dat dne do času potvrzení, nic z budoucnosti):
   - **VA** každé dokončené 30min svíčky (70 % z jejího `profile`), **VPOC** 30min svíček (test / netest),
   - **HVN** složeného profilu seance: lokální maximum vyhlazeného profilu s objemem ≥ *param* k × medián (k = 1,5 / 2 / 3),
   - u každé zóny: typ, síla (objem zóny / medián), test / netest, vzdálenost hrany M2 od zóny v ticích, překryv M2 se zónou.
   Setup platí, když potvrzující svíčka zavře nad horní hranou zóny („vyjedeme nad volume“). Když jich je víc,
   ukládá se nejbližší pod hranou M2 a počet dalších.
4. **Test:** po potvrzení první svíčka s low ≤ hrana M2 = testovací svíčka. Ukládá se hloubka pullbacku
   (od high po potvrzení k low testu, v ticích a ve výškách M2) a číslo testu (1., 2., …).
5. **Platnost:** setup končí první svíčkou, která zavře pod low M2, nebo koncem okna. Ukládá se počet svíček od testu do vstupu.

## 3. Varianty vstupu

| Kód | Spouštěč | Provedení |
|---|---|---|
| A | Testovací svíčka zavře **ostře nad** svým VPOC (na VPOC nebo pod = ne) | pravidlo exekuce |
| B | Ne A; pozdější svíčka uvnitř M2 zavře ostře nad svým VPOC | pravidlo exekuce |
| C | Uvnitř M2 se delta otočí z − na + (min. \|delta\| *param*) | market na zavření |
| D | Inside bar uvnitř M2, další svíčka prorazí jeho high a zavře nad svým VPOC | pravidlo exekuce; varianta stop 1 tick nad IB |
| E | Kombinace: B a C na stejné svíčce; první z B / C / D | podle spouštěče |
| P | Kontrola bez OF: limit na hranu M2 | limit |

**Pravidlo exekuce (Adamova praxe):** zavření > 3 ticky nad VPOC → limit VPOC + 3 ticky; zavření 1–3 ticky nad VPOC → market
na zavření. Limit se plní jen průchodem o 1 tick (*param*: dotek). Nenaplněný limit zaniká koncem platnosti setupu.
Market = zavření + skluz *param* (výchozí 1 tick).

## 4. SL, cíle, výsledek

- **SL:** S1 = 1 tick pod low M2 (výchozí). S2 = S1, ale max 4 body (zmenšený, jak to Adam dělá s TradingAss).
  S3 = 1 tick pod testovací svíčkou. Setup s S1 > *param* max → zvlášť označit, nevyhazovat.
- **Cíle:** pevné R 1,0–3,0 po 0,25 (+0,5 a 4); hladinou: nejbližší netest VPOC 30M, nejbližší HVN / VAH nad vstupem,
  VPOC / VAH dne, VWAP dne (z 1min dat), high dne; varianta „hladina, ale aspoň 1R“.
  Částečný výstup: 50 % na 1R (nebo první hladině), zbytek 2R / další hladina, po TG1 SL na BE.
- **Časový stop:** konec okna.
- **Výsledek** v R po poplatcích (MES 1,86 USD RT na kontrakt, *param*). SL i cíl ve stejné svíčce = SL (konzervativně),
  počet takových případů vypsat.
- **MFE / MAE** v R do SL nebo časového stopu → rozložení a z něj expectancy pro každý pevný cíl.

## 5. Kontext ukládaný ke každému výskytu

Typ a síla zóny, vzdálenost M2 ↔ zóna, výška M2, hloubka pullbacku, číslo testu, delta a objem testovací svíčky
(vůči mediánu 20), zavření − VPOC v ticích, čas (koše po 30 min), den v týdnu, týden, typ dne automaticky
(otevření vůči VA předchozího dne: uvnitř / nad / pod / gap; rozsah dne do vstupu vůči ATR 20; cena vůči VWAP
a open dne).

## 6. Vyhodnocení a ochrana proti náhodě

1. **Rozdělení dat:** chronologicky prvních 60 % dnů = výběr (in-sample), zbytek = ověření (out-of-sample) (*param*).
   Konstelace se vybírají jen na in-sample, out-of-sample se ukazuje vedle a do výběru nevstupuje.
2. **Konstelace:** varianta vstupu × SL × cíl × až 2 kontextové podmínky (koše). Minimum N ≥ 30 in-sample.
3. **Řazení:** podle dolní hranice expectancy (bootstrap po dnech, 5. percentil) in-sample; vedle OOS expectancy,
   win %, PF, max drawdown v R, obchodů za den.
4. **Kontrola náhody:** počet otestovaných konstelací + permutační test (zamíchané výsledky) – jak dobrá je
   „nejlepší“ konstelace čistě náhodou. Konstelace pod touto hranicí se označí.
5. **Stabilita:** expectancy po týdnech a měsících pro vybranou konstelaci; srovnání dobrých a špatných týdnů
   podle kontextu (co bylo jinak).

## 7. Obrazovka „M2 retest – průchod historií“

- Pokrytí dat (dny, kořen, vyřazené dny), počet výskytů setupu, kolik by se vstoupilo podle variant.
- Odpovědi na 4 otázky z §0, každá jednou větou s čísly (jako „Co teď vím“).
- Tabulka top 20 konstelací (IS a OOS vedle sebe, štítek předběžně / drží / náhoda).
- Detail konstelace: equity v R, rozložení MFE / MAE, křivka expectancy vs. cíl, **seznam výskytů s datem a časem**
  (pro kontrolu v NT8 replayi).
- **Kontrola detektoru:** prvních 20 výskytů s časem M2, testu a vstupu, aby si Adam ověřil v grafu, že stroj vidí
  stejné M2 jako on. Dokud to nepotvrdí, obrazovka ukazuje štítek „detektor neověřen“ (stav ve views.json).
- Parametry v postranním panelu; běh na pozadí (worker), průběh, výsledek se cachuje podle parametrů a dat.
- Export výsledku tlačítkem do CSV (výskyty, konstelace) přes dialog uložení – jediný zápis mimo views.json,
  nikdy do složky deníku.

## 8. Guardrails

- Lab do deníku ani jeho datové složky nezapisuje. Stávající analýzy beze změny.
- Žádná data z budoucnosti v detekci: zóny, VA, HVN, VWAP, typ dne jen z dat do daného času.
- Žádné `alert` / `confirm` / `prompt`.

## 9. Testy (`npm test`, syntetické dny v repu)

1. Detekce M2 a potvrzení (vč. K), short zrcadlově.
2. Zóny: VA 30min svíčky ze známého profilu, HVN s prahem k, nic z budoucnosti (svíčka po potvrzení zónu nemění).
3. Test, hloubka pullbacku, platnost do zavření pod M2.
4. Varianty A–E a P na ručně spočítaných dnech; zavření přesně na VPOC = žádný vstup.
5. Pravidlo exekuce: > 3 ticky → limit VPOC + 3, 1–3 ticky → market; plnění průchodem vs. dotekem.
6. SL S1–S3, cíl R i hladinou, částečný výstup s BE, SL i cíl v jedné svíčce = SL, poplatky v R.
7. In-sample / out-of-sample bez překryvu; konstelace s N < 30 se neřadí.
8. Permutační test na náhodných datech nevrací „drží“.
9. Den s `delta: null` v okně vyřazen a vypsán.

## 10. Pořadí

| Krok | Obsah |
|---|---|
| 1 | Discovery §1 (kontrolní bod) |
| 2 | Detektor §2 + kontrola detektoru (seznam výskytů) + testy 1–3, 9 |
| 3 | Simulace §3–4 + testy 4–6 |
| 4 | Kontext §5, vyhodnocení §6 + testy 7–8 |
| 5 | Obrazovka §7, export, CLAUDE.md, CHANGELOG, test build |

## Po dokončení
Napiš Adamovi česky a stručně: kde obrazovku najde, jak zkontrolovat detektor na 20 výskytech a co znamenají štítky.
