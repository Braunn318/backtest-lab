# Backtest Lab — srozumitelnost Diagnózy (oprava „dopadu")

> Zadání pro Claude Code · 2. 11. 2026 · repozitář `F:\Trading\Denik\BackTestLab DEV`, branch `test`.
> Opravuje `ZADANI_LAB_PRESTAVBA.md` §2.2 a §5.2. **Chyba je v zadání, ne v implementaci** — kód
> „dopad" spočítal přesně podle definice, jen ta definice nedává smysl.
> Merge do `main` až po ověření uživatelem.

## 0. Co je špatně (zpětná vazba z reálného použití, 30 plně vyplněných obchodů)

Karta „Typ cíle" pod nadpisem **Kde ztrácím** ukazuje **„dopad −3 683 $"**, přitom:

- skupina „Cíl Fix 1:1" je **v zisku** (26 obchodů, +340 $),
- celý výběr je v zisku (+1 578 $),
- „zbytek" má jen **8 obchodů**, jejichž průměr (+155 $/obchod) táhnou dva velké zisky.

`dopad = P/L skupiny − n × průměr zbytku` = 340 − 26 × 154,7 = −3 683 $. Číslo je větší než celý
výsledek, zisková skupina skončí mezi ztrátami a srovnání s 8 obchody je šum.
Uživatel: *„Proč typ cíle Fix 1:1 je odpovědný za −3 683 USD? Už jen to číslo mi přijde nesmyslné."*
A k celému Labu: *„chtělo by to popisky a lépe vysvětlit, co který údaj dělá."*

---

## 1. Pryč s „dopadem"

- Smaž `impactOf`, pole `impact`, text „dopad" a vysvětlivku vzorce **všude** (Diagnóza, karty, testy, CLAUDE.md).
- Žádné vymyšlené („kdyby") částky na Diagnóze. **Každá částka v $ na kartě je součet P/L obchodů,
  které jde pod kartou rozbalit.** To je jediné pravidlo pro čísla v $.

## 2. Nový tvar karty: jedna otázka = jedna karta = malá tabulka

Karta už není „jedna skupina", ale **jedno srovnání z katalogu** se všemi jeho skupinami:

```
Jaký typ cíle se ti vyplácí?                                         [?]
Porovnává obchody podle typu cíle, který jsi zadal v deníku (Cíl 1 typ).

  Typ cíle         Obchodů   Targetů   P/L celkem   Průměr na obchod
  Fix 1:1             26       46 %      +340 $         +13 $   ▏▌
  Likvidita            5       60 %      +842 $        +168 $   ▏██████
  VPOC dne             3       67 %      +396 $        +132 $   ▏█████
  nevyplněno           0

  ~ Předběžně: Fix 1:1 je v plusu, ale vydělává méně na obchod (+13 $) než ostatní typy
    dohromady (+155 $). Ostatních je jen 8 obchodů – na spolehlivé srovnání je to málo.
  ⚠ Výsledek „ostatních" stojí hlavně na 2 obchodech (+164 $ a +142 $).

  [Obchody ▾]
```

- **Sloupec „Průměr na obchod"** s vodorovnou lištou od nuly: zisk doprava zeleně, ztráta doleva
  červeně, stejné měřítko v celé kartě. Hlavička sloupce říká, co lišta znamená.
- Řádek **nevyplněno** je vždy vidět (i s 0), do vět nevstupuje.
- **[Obchody ▾]** rozbalí obchody, filtrované podle kliknutého řádku tabulky (výchozí: všechny řádky karty).
- **Věta pod tabulkou** — generovaná, jedna až dvě, jen fakta:
  - porovnává **dvě největší skupiny**, nebo skupinu proti „ostatním dohromady" u dvojic typu ano / ne,
  - **srovnání se smí vyslovit, jen když mají obě porovnávané strany aspoň 10 obchodů.**
    Jinak: „Na srovnání je zatím málo obchodů (X má n = 8)." Stavy ✓ / ~ / – se určují z **menší**
    z obou stran (prahy 10 / 30 beze změny),
  - **varování o odlehlých obchodech:** když 2 největší obchody (podle |P/L|) tvoří víc než polovinu
    P/L skupiny, věta to řekne a vypíše je. Platí pro každou skupinu, o které věta mluví.

## 3. Řazení: „Kde ztrácím" a „Co funguje"

- **Kde ztrácím** = karty, které mají **aspoň jednu skupinu se záporným P/L** (n ≥ 10).
  Řadí se podle nejhoršího P/L takové skupiny (nejzápornější nahoře). V hlavičce karty
  je to jedno číslo: „nejhorší skupina: Po 2 SL v dni −300 $".
- **Co funguje** = karty, jejichž nejlepší skupina (n ≥ 10) má kladné P/L a liší se od zbytku
  aspoň o polovinu průměru na obchod. Řazení podle P/L té skupiny.
- Karta může být v obou seznamech jen jednou: tam, kde má větší absolutní částku.
- Karty bez skupiny s n ≥ 10: jen pod „Zobrazit všechna srovnání", zešedlé.
- Zisková skupina **nikdy** nesmí být hlavním číslem karty pod „Kde ztrácím".

## 4. Vysvětlení všude — v katalogu, ne natvrdo v UI

Každá položka katalogu (`COMPARISONS` v `diagnosis.js`) dostane:

| pole | co to je | příklad |
|---|---|---|
| `question` | titulek karty jako otázka | „Jaký typ cíle se ti vyplácí?" |
| `explain` | 1–2 věty: co se porovnává a odkud to Lab bere | „Porovnává obchody podle typu cíle, který jsi zadal v deníku (Cíl 1 typ)." |
| `help` | obsah [?]: jak číst, na co si dát pozor | „Typ cíle zadáváš ručně. Když ho vyplňuješ až po výstupu, může zkreslovat (ziskové obchody pak dostanou ‚ruční výstup')." |

Otázky pro katalog (doladit slovně, smysl zachovat):

1. Kolikátý obchod dne ti vydělává? · 2. Jak obchoduješ po ztrátě a po zisku? ·
3. Co se děje, když už máš ten den SL? · 4. Vyplácejí se dny s hodně obchody? ·
5. Kolik vracíš z denního zisku? · 6. Co stojí obchody s emocí v poznámce? ·
7. Kolik stojí technické chyby? · 8. Který setup vydělává? · 9. Pomáhá potvrzení z order flow? ·
10. Jaký typ cíle se ti vyplácí? · 11. Odpovídá výsledek známce A/B/C? · 12. Long, nebo short? ·
13. Ve které seanci se ti daří? · 14. Obchoduješ po trendu 30m? · 15. Kde byla absorpce? ·
16. Jak se ti daří podle psychiky před vstupem? · 17. Jaký byl den?

**Navíc v celé aplikaci:**

- **„Jak číst tuto obrazovku"** — sbalitelný box nahoře na Diagnóze, v Co kdyby a v Datech, 3–5 vět.
  Při prvním spuštění rozbalený, pak se pamatuje (views.json).
- **Slovníček** (odkaz v patičce navigace, panel): P/L, n, targetů %, průměr na obchod, R, expectancy,
  MFE, MAE, poplatky, ✓ / ~ / –, „předběžně", „nevyplněno", „naměřené × dopočítané".
  Každý pojem jedna až dvě věty bez vzorců, vzorec až pod tím šedě.
- **Dlaždice v hlavičce Diagnózy** — každá má pod číslem jeden řádek, co znamená
  (např. „Win % potřebné na nulu: kolik obchodů musí skončit v zisku, aby ses při svých průměrech
  a poplatcích dostal na nulu").
- **Co kdyby** — každá volba a každý řádek výsledku má tooltip (co dělá, jak se počítá v jedné větě).
  U „nerozhodnuto" a „nejhorší případ" plná věta, ne zkratka.
- **Legenda ✓ / ~ / –** u prvního výskytu na každé obrazovce, ne jen ikonka.
- Částky vždy se znaménkem a mezerou po tisících (`+1 238 $`, `−300 $`), měna z dat
  (deník může být v USD i jinde), procenta celá.

## 5. Testy (`node --test`, napsané předem, bez opravy musí selhat)

1. **Fixtura ze zpětné vazby:** skupina A 26 obchodů +340 $, zbytek 8 obchodů +1 238 $ (z toho
   +164,3 a +142,3) → karta **není** pod „Kde ztrácím", věta řekne „na srovnání málo obchodů" a
   upozorní na 2 obchody. Nikde se neobjeví −3 683.
2. Každá částka v $ na kartě = součet P/L obchodů v jejím rozbalení (pro všechny karty fixtury).
3. Žádný text ani pole „dopad" / `impact` v kódu UI ani ve výstupu `computeDiagnosis`.
4. Stav karty se určuje z menší porovnávané strany.
5. Každá položka katalogu má neprázdné `question`, `explain`, `help`.
6. Slovníček obsahuje všechny pojmy z §4; každý pojem z dlaždic a tabulek v něm je.
7. Kontrolní čísla z `ZADANI_LAB_PRESTAVBA.md` §4 platí dál (jsou to P/L skupin, ne dopady).
8. Read-only pojistka drží.

## 6. Po dokončení

Aktualizuj `CLAUDE.md` a `CHANGELOG.txt`. Uživateli napiš česky a krátce, co se změnilo na kartách
a kde najde slovníček. **Přilož screenshot karty „Jaký typ cíle se ti vyplácí?" nad fixturou z testu 1.**
