'use strict';
// Slovníček pojmů (docs/ZADANI_LAB_SROZUMITELNOST.md §4) a texty „Jak číst
// tuto obrazovku". Jedno místo pro vysvětlení – obrazovky ho jen ukazují.
// Každý pojem jedna až dvě věty bez vzorců; vzorec (formula) je zvlášť
// a ukazuje se pod textem šedě.

(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.LabGlossary = api;
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {

  const GLOSSARY = [
    { term: 'P/L', aliases: ['P/L $', 'P/L celkem'], text: 'Zisk nebo ztráta v dolarech po odečtení poplatků, přesně jak ji zapsal deník. Na kartě je to vždy součet obchodů, které jde pod kartou rozbalit.', formula: 'součet pnlRaw obchodů' },
    { term: 'n', aliases: ['Obchodů'], text: 'Kolik obchodů (nebo dnů) číslo počítá. Pod 10 se z něj nedá nic vyvodit, pod 30 je výsledek jen předběžný.' },
    { term: 'Targetů %', aliases: ['Targetů'], text: 'Kolik obchodů ze skupiny skončilo na cíli (target).', formula: 'targety ÷ všechny obchody skupiny' },
    { term: 'Průměr na obchod', text: 'Kolik skupina vydělá nebo ztratí v průměru na jeden obchod. Dovolí porovnat skupiny s různým počtem obchodů. Lišta ukazuje zisk doprava zeleně, ztrátu doleva červeně, stejné měřítko v celé kartě.', formula: 'P/L celkem ÷ počet obchodů' },
    { term: 'Win %', text: 'Kolik obchodů skončilo na cíli z těch, které skončily na cíli nebo na SL. BE a jiné výstupy se nepočítají.', formula: 'targety ÷ (targety + SL)' },
    { term: 'R', text: 'Velikost rizika obchodu: 1 R je to, co bys ztratil na SL. +2 R znamená zisk dvojnásobku rizika.', formula: 'R = výsledek v ticích ÷ SL v ticích' },
    { term: 'Průměrná výhra / ztráta', text: 'Průměrný výsledek obchodů na cíli a obchodů na SL, v R. Legacy obchody R nemají a nepočítají se.' },
    { term: 'Expectancy', text: 'Kolik R v průměru přinese jeden obchod, když započítáš výhry i ztráty.', formula: 'součet R ÷ počet obchodů' },
    { term: 'Win % potřebné na nulu', text: 'Kolik obchodů musí skončit v zisku, aby ses při svých průměrných výhrách, ztrátách a poplatcích dostal na nulu.', formula: '(průměrná ztráta + poplatek) ÷ (průměrná výhra + průměrná ztráta), vše v R' },
    { term: 'Poplatky', aliases: ['z toho poplatky $', 'Poplatky $'], text: 'Komise a poplatky obchodů ze zápisu deníku. V P/L už jsou odečtené.' },
    { term: 'Poplatek na obchod', text: 'Kolik průměrně stojí poplatky jednoho obchodu v R – tedy kolik z rizika sežerou.', formula: 'komise ÷ riziko obchodu (SL × hodnota ticku × kontrakty)' },
    { term: 'MFE', text: 'Největší pohyb ve směru obchodu během obchodu (maximum favorable excursion), v ticích nebo bodech.' },
    { term: 'MAE', text: 'Největší pohyb proti obchodu během obchodu (maximum adverse excursion), v ticích nebo bodech.' },
    { term: '✓ / ~ / –', aliases: ['✓', '~', '–'], text: '✓ ví se: vzorek projde prahem analýzy. ~ zatím slabé: dá se spočítat, ale vzorek je malý. – nejde: chybí data, věta řekne co.' },
    { term: 'Předběžně', text: 'Věta začíná „Předběžně", když má menší z porovnávaných stran 10–29 obchodů. Může se změnit s dalšími obchody.' },
    { term: 'Nevyplněno', text: 'Obchody, které dané pole v deníku nemají vyplněné. Mají vlastní řádek a nikdy se nepočítají jako „žádná / ne". Do vět ani do řazení nevstupují.' },
    { term: 'Naměřené × dopočítané', text: 'Naměřená hodnota je z NinjaTraderu nebo zapsaná ručně. Dopočítanou deník odvodil z výstupu (např. MFE u targetu se rovná výsledku). Do analýz vstupuje jen naměřené.' },
    { term: 'Ostatní dohromady', text: 'Všechny vyplněné skupiny karty kromě té největší, sečtené dohromady. S nimi věta porovnává největší skupinu.' },
    { term: 'Skupina', text: 'Část obchodů se stejnou hodnotou pole (např. stejný setup). Kliknutím na řádek tabulky se pod kartou ukážou jen její obchody.' },
    { term: 'Nerozhodnuto', text: 'Obchod, u kterého z dat nejde říct, jak by skončil s jiným SL nebo cílem (chybí MFE, MAE nebo pohyb po výstupu). Do P/L varianty nevstupuje.' },
    { term: 'Nejhorší případ', text: 'P/L varianty, kdyby všechny nerozhodnuté obchody skončily na SL (−1 R). Spodní hranice toho, co varianta mohla udělat.' },
    { term: 'Legacy', text: 'Starší obchody s nejistou konvencí ticků. Do P/L v $ vstupují, do R a ticků ne.' },
    { term: 'Konstelace', text: 'Jedna kombinace vstupu, SL, cíle a nejvýš dvou podmínek kontextu (např. typ zóny a čas). M2 retest jich projde stovky tisíc.' },
    { term: 'Starší a novější dny', aliases: ['Starší dny', 'Novější dny'], text: 'Stažená historie rozdělená podle data, běžně prvních 60 % dnů a zbylých 40 %. Nastavení se hledá jen ve starších dnech, novější ukážou, jestli by fungovalo i dál.' },
    { term: 'Spodní hranice', text: 'Opatrný odhad průměru: kdyby se dny namíchaly jinak, v 95 % případů by vyšel lepší. Malý vzorek má hranici nízko, i když průměr vypadá dobře.', formula: '5. percentil průměru z 1 000 náhodných výběrů dnů' },
    { term: 'Síla', text: 'Jak daleko je průměr od nuly vzhledem k nejistotě. Porovnává se s tím, co nejlepší konstelace dokáže na zamíchaných výsledcích.', formula: 'průměr R ÷ (chyba průměru po dnech + 0,05)' },
    { term: 'Náhoda / předběžně / drží', aliases: ['Štítek', 'Náhoda', 'Drží'], text: 'Náhoda: stejně dobrou konstelaci najde stroj i v zamíchaných datech, nebo v novějších dnech nevydělala. Předběžně: nad hranicí náhody, ale v novějších dnech je pod 30 obchodů. Drží: nad hranicí náhody a kladná i v novějších dnech s aspoň 30 obchody.' },
    { term: 'Initial Balance', aliases: ['IB', 'Cena × Initial Balance'], text: 'Rozpětí první hodiny po otevření v New Yorku (obvykle 15:30–16:30). Dokud hodina neskončí, je IB „ještě není hotová“.', formula: 'IB = nejvyšší a nejnižší cena prvních 60 minut' },
    { term: 'Dnešní VA', aliases: ['Cena × dnešní VA', 'Dnešní VA × včerejší'], text: 'Value area celého obchodního dne včetně noci, jak vypadala před testem M2. Posunutá znamená, že horní i dolní hrana jsou obě výš (nebo obě níž) než včera. Ve směru se bere podle směru obchodu.', formula: 'VA = ceny kolem VPOC, na kterých se udělalo 70 % objemu (podíl jde změnit)' },
    { term: 'PF', aliases: ['Profit factor'], text: 'Kolik vydělané R připadá na jedno ztracené. Pod 1 je výsledek ztrátový.', formula: 'součet zisků ÷ součet ztrát' },
    { term: 'Propad', aliases: ['Největší propad'], text: 'Největší pokles equity z vrcholu na dno, v R.' }
  ];

  // Najde pojem podle názvu nebo aliasu (bez ohledu na velikost písmen).
  function find(name) {
    const k = String(name || '').trim().toLowerCase();
    return GLOSSARY.find(g => g.term.toLowerCase() === k || (g.aliases || []).some(a => a.toLowerCase() === k)) || null;
  }

  // „Jak číst tuto obrazovku" – 3–5 vět na obrazovku.
  const HOW_TO = {
    diagnosis: [
      'Nahoře je souhrn výběru: počet obchodů, P/L, poplatky a co je potřeba na nulu. Pod každým číslem je řádek, co znamená.',
      'Každá karta odpovídá na jednu otázku a v tabulce porovná skupiny obchodů (např. podle typu cíle). Částka v $ je vždy součet obchodů, které rozbalíš pod kartou; klik na řádek ukáže jen obchody té skupiny.',
      'Věta pod tabulkou porovná největší skupinu s ostatními – jen když mají obě strany aspoň 10 obchodů. Do 30 začíná „Předběžně".',
      '„Kde ztrácím" jsou karty se skupinou v mínusu, „Co funguje" karty, kde se nejlepší skupina výrazně liší od zbytku. Lab jen ukazuje, co v datech je – co s tím, je na tobě.'
    ],
    whatif: [
      'Nahoře nastavíš variantu: pravidla dne (A), které obchody brát (B), jiný SL (C) a jiný cíl (D). Předvolby jen vyplní tyto volby.',
      'Výsledek je hned pod nimi vedle skutečnosti. Najetím myší na řádek tabulky nebo na volbu uvidíš, co dělá a jak se počítá.',
      'Když z dat nejde říct, jak by obchod s jiným SL nebo cílem skončil, je „nerozhodnuto" a do P/L nevstupuje – vedle je nejhorší případ.',
      '„Drží to?" zkouší variantu bez jednoho dne a v čase. Nastavení na stejných datech vypadá vždy líp, než bude dál.'
    ],
    health: [
      'Data ukazují, jak úplný je deník pro analýzy a co z toho plyne.',
      '„Co vyplnit" řadí pole podle toho, která analýza na ně čeká nejvíc; „Kdy to bude" odhaduje, kdy bude vzorek stačit.',
      'Kontroly 1–17 hledají v datech rozpory (SL na špatné straně, duplicity, nesoulad s dopočty deníku). Lab nic nepřepisuje – opravuje se v deníku.',
      'Dole je nastavení slov, podle kterých Diagnóza hledá emoce a technické chyby v poznámkách.'
    ],
    retest: [
      'Stroj projde všechny stažené dny trhu, najde každý návrat k M2 nad volume zónou a odehraje na něm všechny varianty vstupu, SL a cíle. Tvoje obchody z deníku sem nevstupují.',
      'Nejdřív porovnej 20 výskytů v „Kontrole detektoru“ se svým grafem. Dokud to nepotvrdíš, svítí „detektor neověřen“.',
      'Čtyři odpovědi nahoře mluví o jednom pevném základu. Tabulka konstelací pod nimi ukazuje nejlepší kombinace ze starších dnů a vedle, co tytéž kombinace udělaly v novějších dnech. Všechna R jsou průměr na jeden obchod.',
      'Štítek „náhoda“ = stejně dobrou kombinaci najde stroj i v zamíchaných výsledcích, nebo v novějších dnech nevydělala. „Předběžně“ = v novějších dnech je pod 30 obchodů. „Drží“ = prošla obojím; i tak ji ověř v replayi.',
      'Parametry vlevo mění, co stroj hledá a jak obchod vyhodnotí. Po změně spusť průchod znovu.'
    ]
  };

  return { GLOSSARY, HOW_TO, find };
}));
