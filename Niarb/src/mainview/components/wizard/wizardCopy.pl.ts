/** Polish version of wizardCopy.ts — same shape, same keys and values. */
import type { Lane, SkipReason, StepCopy, VerdictCopy } from './wizardCopy';

export const LANE_LABEL_PL: Record<Lane, string> = {
  structural: 'Ścieżka strukturalna',
  functional: 'Ścieżka funkcjonalna',
  denoising: 'Odszumianie',
};

export const STEP_COPY_PL: Record<string, StepCopy> = {
  s0: {
    short: 'Kontrola T1',
    about: 'Mierzy surowy skan anatomiczny i niczego nie zapisuje — to punkt odniesienia, z którym porównywany jest każdy kolejny krok.',
    cite: 'Esteban i in., 2017 (MRIQC)',
    shouldHappen: 'Nic się nie zmienia; otrzymujesz liczby i obrazy surowego skanu.',
    runVerb: 'Sprawdź T1',
    params: [],
    timeNote: '~5 s',
  },
  s1: {
    short: 'Niejednorodność pola',
    about: 'Usuwa powolne, wywołane przez skaner cieniowanie jasności, tak by ta sama tkanka była wszędzie równie jasna. Tkanki są później sortowane według jasności, dlatego ten krok idzie pierwszy.',
    cite: 'Zhang i in., 2001 (FAST)',
    shouldHappen: 'Obraz wygląda niemal tak samo, ale istota biała jest równie jasna z przodu i z tyłu. Mapa pola jest gładka, bez widocznej anatomii.',
    runVerb: 'Skoryguj niejednorodność pola',
    term: 'bias_field',
    params: [
      {
        key: 'sigma_mm', label: 'Gładkość pola', type: 'number', unit: 'mm', min: 10, max: 60, step: 5,
        help: 'Mniejsza wartość podąża za ostrzejszym cieniowaniem, ale może spłaszczyć rzeczywistą anatomię; większa usuwa tylko łagodne gradienty.',
      },
    ],
    timeNote: '~20 s',
  },
  s2: {
    short: 'Ekstrakcja mózgu',
    about: 'Zachowuje mózg, a usuwa czaszkę, skórę głowy, oczy i szyję. Błędy na tym etapie przenoszą się na wszystkie kolejne kroki, dlatego sprawdź maskę, zanim zostanie zastosowana.',
    cite: 'Poldrack i in., 2011',
    shouldHappen: 'Wszystko poza mózgiem jest czarne; kora na szczycie i móżdżek zostają zachowane.',
    runVerb: 'Wyodrębnij mózg tą maską',
    attest: 'Czy czerwony kontur ściśle obejmuje mózg, bez odciętej kory i bez pozostawionej czaszki?',
    term: 'brain_extraction',
    params: [],
    timeNote: '~15 s',
  },
  s3: {
    short: 'Segmentacja',
    about: 'Przypisuje każdemu wokselowi prawdopodobieństwo przynależności do istoty szarej, istoty białej lub płynu mózgowo-rdzeniowego (CSF). Odszumianie pobiera sygnały szumu z map istoty białej i CSF.',
    cite: 'Zhang i in., 2001; Ashburner i Friston, 2005',
    shouldHappen: 'Zielony rdzeń istoty białej, czerwona wstęga istoty szarej, niebieski CSF w komorach.',
    runVerb: 'Posegmentuj tkanki',
    attest: 'Czy kolory podążają za anatomią?',
    term: 'segmentation',
    params: [
      {
        key: 'use_priors', label: 'Użyj map a priori tkanek MNI', type: 'boolean', advanced: true,
        help: 'Włączone: mapy tkanek z szablonu prowadzą klasyfikację każdego woksela (podejście SPM). Wyłączone: decyduje wyłącznie jasność — wynik jest bardziej zaszumiony.',
      },
    ],
    timeNote: '~10 s',
  },
  s4: {
    short: 'Normalizacja T1',
    about: 'Przenosi mózg do przestrzeni MNI, aby atlasy i opublikowane współrzędne wskazywały właściwe miejsce. Przekształcenie liniowe (12 parametrów): wystarczające dla atlasów i dydaktyki.',
    cite: 'Whitfield-Gabrieli i Nieto-Castanon, 2012',
    shouldHappen: 'Przy przełączaniu się na szablon zewnętrzna krawędź mózgu i komory pozostają na miejscu.',
    runVerb: 'Znormalizuj T1',
    attest: 'Przełączaj między swoim mózgiem a szablonem. Czy komory i zewnętrzna krawędź pozostają na miejscu?',
    term: 'normalisation',
    params: [
      {
        key: 'target_resolution_mm', label: 'Rozmiar woksela wyjściowego', type: 'select', unit: 'mm',
        options: [{ value: 1, label: '1 mm' }, { value: 2, label: '2 mm' }, { value: 3, label: '3 mm' }],
        help: '2 mm odpowiada dołączonym atlasom; 1 mm jest ostrzejszy, ale plik jest 8× większy.',
      },
    ],
    timeNote: '~30 s',
  },
  f0: {
    short: 'Kontrola BOLD',
    about: 'Mierzy surową serię funkcjonalną i niczego nie zapisuje: stabilność sygnału, uszkodzone wolumeny oraz wykres dywanowy (carpet plot), względem którego oceniane jest odszumianie.',
    cite: 'Esteban i in., 2017; Power, 2017',
    shouldHappen: 'Nic się nie zmienia; otrzymujesz tSNR, wykres dywanowy i sygnał globalny.',
    runVerb: 'Sprawdź serię',
    term: 'carpet',
    params: [],
    timeNote: '~10 s',
  },
  f1: {
    short: 'Korekcja ruchu',
    about: 'Przesuwa każdy wolumen z powrotem na obraz referencyjny, aby cofnąć skutki ruchu głowy. Sześć parametrów ruchu dla każdego wolumenu jest zachowywanych do kontroli ruchu i do odszumiania.',
    cite: 'Jenkinson i in., 2002; Power i in., 2012',
    shouldHappen: 'Mapa szumu (czasowe SD) traci jasną obwódkę na krawędzi mózgu; wykresy ruchu pokazują, kiedy głowa się poruszyła.',
    runVerb: 'Wyrównaj wolumeny serii',
    term: 'realignment',
    params: [
      {
        key: 'reference_volume', label: 'Wyrównaj każdy wolumen do', type: 'select',
        options: [{ value: 'mean', label: 'wolumenu średniego' }, { value: 'first', label: 'pierwszego wolumenu' }, { value: 'middle', label: 'środkowego wolumenu' }],
        help: 'Wolumen średni jest najstabilniejszym celem; FSL MCFLIRT używa wolumenu środkowego.',
      },
      {
        key: 'interpolation_order', label: 'Interpolacja', type: 'select', advanced: true,
        options: [{ value: 1, label: 'liniowa' }, { value: 3, label: 'splajn sześcienny' }],
        help: 'Interpolacja sześcienna zachowuje więcej szczegółów; liniowa jest szybsza i nieco bardziej rozmywa.',
      },
    ],
    timeNote: '~1 min na 300 wolumenów',
  },
  f2: {
    short: 'Koregistracja',
    about: 'Dopasowuje serię do obrazu T1 tej samej osoby. Gdy T1 jest posegmentowane, dopasowanie jest doprecyzowywane na granicy istoty szarej i białej (BBR).',
    cite: 'Greve i Fischl, 2009',
    shouldHappen: 'Turkusowe krawędzie T1 leżą na krawędzi mózgu i na komorach serii.',
    runVerb: 'Dopasuj serię do T1',
    attest: 'Czy komory i krawędź mózgu pokrywają się na obu obrazach?',
    term: 'coregistration',
    params: [
      {
        key: 'bins', label: 'Przedziały histogramu (informacja wzajemna)', type: 'number', min: 16, max: 64, step: 8, advanced: true,
        help: 'Więcej przedziałów dokładniej opisuje intensywności, ale pierwsze dopasowanie jest wtedy bardziej zaszumione.',
      },
      {
        key: 'resample_output', label: 'Przepróbkuj woksele na siatkę T1', type: 'boolean', advanced: true,
        help: 'Wyłączone (domyślnie): zmienia się tylko nagłówek, żaden woksel nie jest interpolowany.',
      },
    ],
    timeNote: '~40 s',
  },
  f3: {
    short: 'Normalizacja BOLD',
    about: 'Przenosi serię do przestrzeni MNI za pomocą przekształcenia oszacowanego już dla T1 — bez nowej estymacji.',
    cite: 'Whitfield-Gabrieli i Nieto-Castanon, 2012',
    shouldHappen: 'Średni obraz serii mieści się w konturze MNI; wszystkie wolumeny zostają zachowane.',
    runVerb: 'Przenieś serię do przestrzeni MNI',
    attest: 'Czy seria mieści się w konturze MNI?',
    term: 'mni',
    params: [
      {
        key: 'target_resolution_mm', label: 'Rozmiar woksela wyjściowego', type: 'select', unit: 'mm',
        options: [{ value: 2, label: '2 mm' }, { value: 3, label: '3 mm' }, { value: 4, label: '4 mm' }],
        help: '3 mm jest zbliżone do rozdzielczości akwizycji; mniejsze woksele wymyślają szczegóły i powiększają pliki.',
      },
    ],
    timeNote: '~30 s',
  },
  f4: {
    short: 'Wygładzanie',
    about: 'Uśrednia każdy woksel z jego sąsiadami. Zwiększa stosunek sygnału do szumu; zbyt szerokie jądro zlewa ze sobą małe obszary.',
    cite: 'Poldrack i in., 2011',
    shouldHappen: 'Obraz wygląda łagodniej; zmierzona gładkość rośnie mniej więcej o szerokość jądra.',
    runVerb: 'Wygładź serię',
    term: 'fwhm',
    params: [
      {
        key: 'fwhm', label: 'Szerokość jądra (FWHM)', type: 'number', unit: 'mm', min: 2, max: 12, step: 1,
        help: 'Typowy wybór: 2–3× rozmiar woksela.',
      },
    ],
    timeNote: '~30 s',
  },
  d1: {
    short: 'Zmienne zakłócające',
    about: 'Usuwa z każdego woksela sygnał wyjaśniany ruchem głowy oraz sygnałem istoty białej i CSF, gdzie nie oczekuje się interesującego nas sygnału neuronalnego.',
    cite: 'Behzadi i in., 2007; Friston i in., 1996',
    shouldHappen: 'Mapa szumu ciemnieje, a korelacje między wokselami zbliżają się do zera.',
    runVerb: 'Usuń zmienne zakłócające regresją',
    term: 'confounds',
    params: [
      { key: 'motion', label: '6 parametrów ruchu', type: 'boolean', help: 'Przesunięcia i obroty z korekcji ruchu.' },
      { key: 'motion_derivatives', label: 'Ich pochodne (+6)', type: 'boolean', help: 'Jak szybko poruszała się głowa; kosztuje 6 kolejnych stopni swobody.' },
      { key: 'wm_csf', label: 'Sygnały istoty białej + CSF', type: 'boolean', help: 'Szum fizjologiczny z tkanek bez interesującego nas sygnału neuronalnego.' },
      { key: 'compcor_n', label: 'Składowe CompCor', type: 'number', min: 0, max: 10, step: 1, advanced: true, help: 'Składowe szumu wyznaczane z danych. Skuteczne, ale mogą usunąć sygnał.' },
      { key: 'global_signal', label: 'Regresja sygnału globalnego', type: 'boolean', advanced: true, help: 'Usuwa średnią z całego mózgu; wymusza ujemne wartości części korelacji (Murphy i in., 2009).' },
    ],
    timeNote: '~40 s',
  },
  d2: {
    short: 'Filtr pasmowy',
    about: 'Zachowuje wolne fluktuacje, w których zawarta jest łączność spoczynkowa (zwykle 0,01–0,1 Hz); usuwa dryf skanera i szybsze rytmy.',
    cite: 'Biswal i in., 1995; Lindquist i in., 2019',
    shouldHappen: 'Widmo mocy po filtracji jest płaskie poza zacieniowanym pasmem.',
    runVerb: 'Przefiltruj serię pasmowo',
    term: 'bandpass',
    params: [
      { key: 'enabled', label: 'Zastosuj filtr pasmowy', type: 'boolean', help: 'Wyłączony pozostawia wszystkie częstotliwości.' },
      { key: 'low_hz', label: 'Górnoprzepustowy (najniższa zachowana)', type: 'number', unit: 'Hz', min: 0.001, max: 0.05, step: 0.001, help: 'Poniżej tej wartości jest dryf. 0,01 Hz = jeden cykl na 100 s.' },
      { key: 'high_hz', label: 'Dolnoprzepustowy (najwyższa zachowana)', type: 'number', unit: 'Hz', min: 0.05, max: 0.25, step: 0.01, help: 'Powyżej tej wartości jest głównie aliasowany oddech i bicie serca. Musi pozostać poniżej 0,5 / TR.' },
      { key: 'detrend', label: 'Usuń trend liniowy', type: 'boolean', advanced: true, help: 'Najpierw usuwa powolny dryf liniowy.' },
    ],
    timeNote: '~40 s',
  },
  d3: {
    short: 'Scrubbing',
    about: 'Usuwa wolumeny zniszczone nagłym ruchem — tak jak odrzuca się poruszone klatki zamiast próbować je wyostrzyć.',
    cite: 'Power i in., 2012; 2014',
    shouldHappen: 'Oznaczone wolumeny to szczyty wykresów ruchu; ich pasy znikają z wykresu dywanowego.',
    runVerb: 'Przeprowadź scrubbing serii',
    term: 'scrubbing',
    params: [
      { key: 'fd_thresh_mm', label: 'Limit przemieszczenia między wolumenami (FD)', type: 'number', unit: 'mm', min: 0.1, max: 2, step: 0.05, nullable: true, help: 'Łagodny 0,5 mm, rygorystyczny 0,2 mm (Power i in., 2012; 2014).' },
      { key: 'std_dvars_thresh', label: 'Limit std-DVARS', type: 'number', min: 1.1, max: 3, step: 0.1, nullable: true, help: 'O ile zmiana może być większa od typowej zmiany między kolejnymi wolumenami.' },
      { key: 'gs_z_thresh', label: 'Limit z sygnału globalnego', type: 'number', min: 2, max: 6, step: 0.5, nullable: true, advanced: true, help: 'Wychwytuje nagłe skoki jasności całego mózgu. Domyślnie wyłączony.' },
      {
        key: 'policy', label: 'Oznaczone wolumeny', type: 'select',
        options: [{ value: 'censor', label: 'Usuń je (cenzurowanie)' }, { value: 'spike_regress', label: 'Osobny regresor dla każdego' }],
        help: 'Cenzurowanie odrzuca wolumeny; osobny regresor dla każdego zachowuje długość serii.',
      },
    ],
    timeNote: '~40 s',
  },
};

export const SKIP_REASONS_PL: SkipReason[] = [
  { code: 'done_elsewhere', label: 'Wykonane już w innym narzędziu' },
  { code: 'not_needed', label: 'Niepotrzebne dla mojego pytania badawczego' },
  { code: 'already_in_data', label: 'Dane już to zawierają (np. pochodne BIDS)' },
  { code: 'exploring', label: 'Testuję / eksploruję' },
  { code: 'other', label: 'Inne' },
];

export const VERDICT_COPY_PL: VerdictCopy = {
  pass: { label: 'Zaliczone', tone: 'signal-pos' },
  warn: { label: 'Ostrzeżenie — przyjrzyj się', tone: 'signal-warn' },
  fail: { label: 'Niezaliczone', tone: 'signal-neg' },
  review: { label: 'Sprawdź nakładkę', tone: 'accent' },
  none: { label: 'Brak oceny', tone: 'ink-muted' },
};

export const STATE_LABEL_PL: Record<string, string> = {
  locked: 'wymaga wcześniejszego kroku',
  ready: 'gotowy',
  running: 'w toku',
  done: 'wykonany',
  failed: 'błąd',
  skipped: 'pominięty',
  not_applicable: 'nie dotyczy',
  stale: 'z nieaktualnych danych wejściowych',
  configured: 'skonfigurowany',
};
