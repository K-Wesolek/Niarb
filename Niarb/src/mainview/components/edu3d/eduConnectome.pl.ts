/**
 * Polish text for eduConnectome.ts. Only the words: coordinates, colours and
 * strengths stay in the English source and are merged in there. Edge notes
 * are listed in the same order as the source edges.
 */
export interface NetworkTextPl {
  name: string;
  summary: string;
  caveat: string;
  hubs: Record<string, { name: string; role: string }>;
  edges: string[];
}

export const CONNECTOME_PROVENANCE_PL =
  'Typowe połączenia opisane w literaturze dotyczącej stanu spoczynkowego — ' +
  'niezmierzone w żadnym skanie. Grubość linii to waga rysunku, a nie korelacja. ' +
  'Rzeczywistą łączność z własnych danych zobaczysz na karcie Wizualizacja.';

export const NETWORK_TEXT_PL: Record<string, NetworkTextPl> = {
  dmn: {
    name: 'Sieć domyślna (DMN)',
    summary:
      'Najbardziej aktywna, gdy nic od Ciebie nie jest wymagane — błądzenie myślami, wspominanie, ' +
      'wyobrażanie sobie przyszłości, myślenie o sobie lub innych ludziach. To sieć, ' +
      'która cichnie w chwili rozpoczęcia zewnętrznego zadania.',
    caveat:
      'Definiuje ją to, co robi w spoczynku, a nie anatomia: „sieć” to zbiór ' +
      'obszarów rozsianych w trzech płatach, których przebiegi czasowe są skorelowane.',
    hubs: {
      pcc: { name: 'Tylna kora zakrętu obręczy', role: 'Najbardziej aktywny węzeł DMN; niemal każda mapa DMN ma tu maksimum.' },
      mpfc: { name: 'Przyśrodkowa kora przedczołowa', role: 'Myślenie autoreferencyjne i rozumowanie społeczne.' },
      pcun: { name: 'Przedklinek', role: 'Samoświadomość i wyobrażenia; leży tuż nad PCC.' },
      ipl_l: { name: 'Płacik ciemieniowy dolny (L)', role: 'Boczny węzeł DMN, obok zakrętu kątowego.' },
      ipl_r: { name: 'Płacik ciemieniowy dolny (P)', role: 'Prawopółkulowy odpowiednik IPL-L.' },
      hip_l: { name: 'Hipokamp (L)', role: 'Pamięciowy podsystem DMN.' },
      mtg_l: { name: 'Zakręt skroniowy środkowy (L)', role: 'Pamięć semantyczna; dołącza do DMN z płata skroniowego.' },
    },
    edges: [
      'Kręgosłup DMN — w większości zbiorów danych najsilniejsze pojedyncze połączenie spoczynkowe.',
      'Sąsiadujące węzły linii pośrodkowej; często traktowane jako jeden obszar.',
      'Druga połowa rdzenia linii pośrodkowej.',
      'Od rdzenia linii pośrodkowej do bocznego węzła ciemieniowego.',
      'To samo połączenie po prawej stronie.',
      'Podsystem pamięciowy zwisający z rdzenia.',
      'Szlak przedczołowo-hipokampalny pamięci autobiograficznej.',
      'Boczne przedłużenie skroniowe.',
    ],
  },
  motor: {
    name: 'Sieć somatomotoryczna',
    summary:
      'Pasmo, które planuje i wykonuje ruch, oraz leżące tuż za nim pasmo czuciowe. ' +
      'Ich lewa i prawa połowa są tak silnie sprzężone, że to obustronne połączenie ' +
      'jest podręcznikową demonstracją łączności spoczynkowej.',
    caveat:
      'Ruch głowy daje pozorną wersję tego wzorca — „sieć ruchowa” ' +
      'w skanie bez scrubbingu to często po prostu poruszająca się głowa.',
    hubs: {
      precg_l: { name: 'Zakręt przedśrodkowy (L)', role: 'Pierwszorzędowa kora ruchowa prawej strony ciała.' },
      precg_r: { name: 'Zakręt przedśrodkowy (P)', role: 'Pierwszorzędowa kora ruchowa lewej strony ciała.' },
      sma: { name: 'Dodatkowe pole ruchowe', role: 'Planowanie i sekwencjonowanie ruchu.' },
      tha_l: { name: 'Wzgórze (L)', role: 'Przekaźnik między korą, jądrami podstawy i móżdżkiem.' },
      tha_r: { name: 'Wzgórze (P)', role: 'Przekaźnik prawej półkuli.' },
      cbl_l: { name: 'Móżdżek (L)', role: 'Synchronizacja i koordynacja; łączy się z przeciwległą korą.' },
      cbl_r: { name: 'Móżdżek (P)', role: 'Prawa półkula móżdżku.' },
    },
    edges: [
      'Połączenie homotopowe przez ciało modzelowate — klasyczna demonstracja.',
      'Planowanie zasila wykonanie.',
      'To samo z prawej półkuli.',
      'Pętla korowo-wzgórzowa.',
      'Pętla prawej półkuli.',
      'Szlak korowo-móżdżkowy; zwróć uwagę, że przekracza linię pośrodkową.',
      'Półkule móżdżku są silnie sprzężone.',
    ],
  },
  language: {
    name: 'Sieć językowa',
    summary:
      'Ośrodek Broki (wytwarzanie mowy) i ośrodek Wernickego (jej rozumienie), ' +
      'połączone pęczkiem łukowatym. U większości ludzi silnie zlateralizowana do lewej półkuli.',
    caveat:
      'Lewostronna lateralizacja to tendencja populacyjna, a nie prawo — mniejszość ' +
      'osób, częściej leworęcznych, ma lateralizację prawostronną lub obustronną.',
    hubs: {
      ifg_l: { name: 'Zakręt czołowy dolny (ośrodek Broki)', role: 'Wytwarzanie mowy i składnia.' },
      stg_l: { name: 'Zakręt skroniowy górny (ośrodek Wernickego)', role: 'Rozumienie języka mówionego.' },
      mtg_l: { name: 'Zakręt skroniowy środkowy (L)', role: 'Znaczenie słów.' },
      tp_l: { name: 'Biegun skroniowy (L)', role: 'Węzeł semantyczny; łączy znaczenie z różnych zmysłów.' },
      ipl_l: { name: 'Płacik ciemieniowy dolny (L)', role: 'Czytanie i odwzorowanie dźwięku na znaczenie.' },
    },
    edges: [
      'Pęczek łukowaty — wytwarzanie mowy w komunikacji z jej rozumieniem.',
      'Od dźwięku do znaczenia, jeden zakręt niżej.',
      'Szlak grzbietowy, wykorzystywany przy czytaniu.',
      'Do węzła semantycznego.',
    ],
  },
  visual: {
    name: 'Sieć wzrokowa',
    summary:
      'Od V1 w bruździe ostrogowej na zewnątrz, przez otaczającą korę ' +
      'potyliczną. Najbardziej powtarzalna ze wszystkich sieci spoczynkowych — ' +
      'pojawia się nawet u osób śpiących i przy zamkniętych oczach.',
    caveat:
      'Ponieważ jest tak niezawodna, służy jako test poprawności: jeśli potok nie ' +
      'potrafi odtworzyć sieci wzrokowej, coś wcześniej jest zepsute.',
    hubs: {
      v1_l: { name: 'Bruzda ostrogowa (V1, L)', role: 'Pierwszorzędowa kora wzrokowa, reprezentacja lewego pola.' },
      v1_r: { name: 'Bruzda ostrogowa (V1, P)', role: 'Pierwszorzędowa kora wzrokowa, prawe pole.' },
      cun_l: { name: 'Klinek (L)', role: 'Wczesne obszary wzrokowe powyżej bruzdy ostrogowej.' },
      ling_l: { name: 'Zakręt językowaty (L)', role: 'Poniżej bruzdy ostrogowej; kolor i kształty słów.' },
      ffg_l: { name: 'Zakręt wrzecionowaty (L)', role: 'Twarze i wzrokowe formy słów — wyższa kora wzrokowa.' },
    },
    edges: [
      'Homotopowe połączenie V1.',
      'Od V1 na zewnątrz, do grzbietowych wczesnych obszarów.',
      'Od V1 na zewnątrz, do brzusznych wczesnych obszarów.',
      'Strumień brzuszny, w kierunku rozpoznawania obiektów.',
    ],
  },
  salience: {
    name: 'Sieć istotności (salience)',
    summary:
      'Przednia część wyspy oraz grzbietowa przednia część zakrętu obręczy. Zauważa, że coś ' +
      'ma znaczenie, i przekazuje kontrolę między siecią domyślną a ' +
      'zadaniową siecią czołowo-ciemieniową.',
    caveat:
      'Jej dwa węzły leżą blisko dużych żył i komór, więc jest jedną z sieci ' +
      'najłatwiej zanieczyszczanych szumem fizjologicznym.',
    hubs: {
      acc: { name: 'Grzbietowa przednia część zakrętu obręczy', role: 'Monitorowanie konfliktów i błędów.' },
      ins_l: { name: 'Przednia część wyspy (L)', role: 'Interocepcja — docieranie stanu ciała do świadomości.' },
      ins_r: { name: 'Przednia część wyspy (P)', role: 'Zwykle silniejszy z dwóch węzłów wyspowych.' },
      tha_l: { name: 'Wzgórze (L)', role: 'Wejście pobudzenia.' },
    },
    edges: [
      'Rdzeń sieci istotności.',
      'To samo połączenie po prawej stronie.',
      'Homotopowe połączenie wysp.',
      'Pobudzenie docierające do zakrętu obręczy.',
    ],
  },
  dorsal_attention: {
    name: 'Grzbietowa sieć uwagi',
    summary:
      'Czołowe pola okoruchowe i bruzda śródciemieniowa, współpracujące, gdy ' +
      'celowo kierujesz gdzieś uwagę — przeciwny biegun względem ' +
      'sieci domyślnej.',
    caveat:
      'W większości analiz jest antyskorelowana z DMN, ale to, jak silna wydaje się ta ' +
      'antykorelacja, w dużym stopniu zależy od tego, czy usunięto sygnał globalny.',
    hubs: {
      fef_l: { name: 'Czołowe pole okoruchowe (L)', role: 'Kieruje wzrokiem i ukrytą uwagą.' },
      fef_r: { name: 'Czołowe pole okoruchowe (P)', role: 'Pole okoruchowe prawej półkuli.' },
      ips_l: { name: 'Bruzda śródciemieniowa (L)', role: 'Przestrzenna mapa priorytetów.' },
      ips_r: { name: 'Bruzda śródciemieniowa (P)', role: 'Mapa priorytetów prawej półkuli.' },
    },
    edges: [
      'Czołowo-ciemieniowa oś uwagi, po lewej.',
      'Ta sama oś, po prawej.',
      'Homotopowe połączenie czołowe.',
      'Homotopowe połączenie ciemieniowe.',
    ],
  },
};
