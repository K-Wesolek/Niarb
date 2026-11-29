/** Polish version of stepCatalog.ts — same steps, same parameters, same values. */
import type { StepConfig } from './stepCatalog';

export const PREPROCESSING_STEPS_PL: StepConfig[] = [
  {
    id: 'quality_check',
    name: 'Kontrola jakości',
    description: 'Ocena jakości danych (SNR, tSNR, DVARS, artefakty)',
    whyExplanation:
      'Po co? Zanim cokolwiek zrobisz z danymi, trzeba sprawdzić, jak dobre one są. Jeśli skan zawiera zbyt dużo szumu lub ruchu, wyniki analizy nie będą wiarygodne — żadne przetwarzanie nie naprawi zasadniczo złego skanu. Ten krok mówi, czy z danymi warto pracować. Jest opcjonalny, ale gorąco zalecany jako pierwszy. NIE zmienia danych i nie zapisuje żadnego nowego pliku.',
    whatHappened:
      'Zmierzyliśmy skan — stosunek sygnału do szumu, czasowy SNR, DVARS oraz liczbę wolumenów z nietypowym sygnałem globalnym. Niczego nie zmieniono i nie zapisano żadnego pliku. To punkt odniesienia przed jakimkolwiek przetwarzaniem.',
    timeNote: 'Natychmiast dla skanu strukturalnego; kilka sekund dla długiej serii fMRI.',
    limitations: [
      'Raportowany tu SNR to przybliżenie oparte na porównaniu wnętrza i otoczenia mózgu, a nie SNR wg fBIRN.',
    ],
    parameters: [],
  },
  {
    id: 'bias_field_correction',
    name: 'Korekcja niejednorodności pola (bias field)',
    description: 'Usunięcie łagodnego cieniowania intensywności w obrazie',
    whyExplanation:
      'Po co? Cewki odbiorcze MRI są bliżej jednych części głowy niż innych, więc ta sama tkanka może wyglądać jasno po jednej stronie obrazu i ciemno po drugiej. To łagodne cieniowanie myli każdy kolejny krok oparty na intensywności — ekstrakcję mózgu, segmentację tkanek, rejestrację. Ten krok szacuje cieniowanie wewnątrz mózgu i je usuwa (dzieli przez nie obraz). Największy efekt daje na skanach strukturalnych; działa też na fMRI (pole szacowane jest na wolumenie średnim i stosowane do każdej klatki).',
    whatHappened:
      'Oszacowaliśmy łagodne, multiplikatywne cieniowanie wewnątrz mózgu i podzieliliśmy przez nie obraz, więc ta sama tkanka ma teraz wszędzie tę samą intensywność. Raportowany „zysk jednorodności” to spadek współczynnika zmienności wewnątrz maski mózgu. Oszacowane pole zapisano obok pliku wynikowego, aby można było je obejrzeć.',
    timeNote: 'Kilka sekund dla skanu strukturalnego; około 20 s dla serii fMRI z 200 wolumenami.',
    limitations: [
      'To przybliżenie dolnoprzepustowe (w stylu N3), a nie ITK N4.',
      'Usuwa wyłącznie łagodne cieniowanie — nie naprawi ostrych artefaktów intensywności.',
    ],
    parameters: [
      {
        key: 'sigma_mm',
        label: 'Gładkość pola (mm)',
        type: 'number',
        default: 40,
        min: 20,
        max: 60,
        step: 5,
        tooltip:
          'Jak gładkie ma być zakładane pole niejednorodności. Większa wartość = gładsze pole, mniejsze ryzyko spłaszczenia rzeczywistej anatomii. Domyślnie 40 mm.',
      },
    ],
  },
  {
    id: 'slice_timing',
    name: 'Korekcja czasu akwizycji warstw (4D)',
    description: 'Wyrównanie warstw zarejestrowanych w różnych momentach w obrębie TR',
    whyExplanation:
      'Po co? Wolumen fMRI nie jest „fotografowany” naraz — skaner zbiera po jednej warstwie, więc dół i góra mózgu są próbkowane w odstępie sięgającym całego TR. Bez korekcji to samo zdarzenie wygląda, jakby wystąpiło w nieco innym czasie, zależnie od miejsca w mózgu. Ten krok przesuwa przebieg czasowy każdej warstwy na jeden wspólny moment. Dotyczy wyłącznie fMRI 4D; skany strukturalne pomijają go automatycznie.',
    whatHappened:
      'Przebieg czasowy każdej warstwy przesunięto w fazie (w dziedzinie Fouriera, z odbiciem lustrzanym na brzegach, by końce serii pozostały czyste) na jeden moment referencyjny w obrębie TR. Każdy woksel wolumenu reprezentuje teraz ten sam moment w czasie.',
    timeNote: 'Poniżej sekundy dla dołączonej próbki; około 17 s dla serii 64×64×36×200 (zmierzone), głównie na zapis nowego pliku.',
    limitations: [
      'Niarb nie odczyta rzeczywistego czasu akwizycji warstw z samego pliku NIfTI, więc ufa wybranej przez Ciebie kolejności warstw.',
      'Jeśli akwizycja była wielopasmowa (multiband) lub miała niestandardową kolejność, ten krok przesunie dane w ZŁĄ stronę — najpierw sprawdź protokół skanera.',
    ],
    parameters: [
      {
        key: 'slice_order',
        label: 'Kolejność warstw',
        type: 'select',
        default: 'interleaved',
        options: [
          { value: 'interleaved', label: 'Przeplatana (najpierw nieparzyste, rosnąco)' },
          { value: 'interleaved_down', label: 'Przeplatana malejąco' },
          { value: 'sequential_up', label: 'Sekwencyjna rosnąco' },
          { value: 'sequential_down', label: 'Sekwencyjna malejąco' },
        ],
        tooltip:
          'Kolejność, w jakiej skaner rejestrował warstwy. Błędny wybór jest gorszy niż całkowite pominięcie tego kroku.',
      },
      {
        key: 'ref_slice',
        label: 'Odniesienie',
        type: 'select',
        default: 'middle',
        options: [
          { value: 'middle', label: 'Środek TR' },
          { value: 'first', label: 'Pierwsza zarejestrowana warstwa' },
        ],
        tooltip: 'Na który moment w obrębie TR przesuwane są wszystkie warstwy.',
      },
    ],
  },
  {
    id: 'motion_correction',
    name: 'Realign & Unwarp — ruch głowy (4D)',
    description: 'Wyrównanie bryły sztywnej + parametry ruchu i przemieszczenie między wolumenami',
    whyExplanation:
      'Po co? Podczas serii fMRI badani zawsze trochę poruszają głową. Nawet przesunięcie o 1–2 mm przenosi woksel z jednego obszaru do innego, co objawia się jako fałszywa aktywacja. Ten krok szacuje sześć parametrów bryły sztywnej (trzy przesunięcia w mm, trzy obroty) dla każdego wolumenu i przepróbkowuje każdy wolumen z powrotem na wspólne odniesienie. Zapisuje też te parametry oraz przemieszczenie między wolumenami (FD) do pliku, co później pozwala oznaczyć i usunąć złe wolumeny. Kluczowy w każdej analizie fMRI; automatycznie pomijany dla skanów strukturalnych.',
    whatHappened:
      'Każdy wolumen wyrównano do wolumenu referencyjnego przekształceniem bryły sztywnej o 6 parametrach, więc mózg pozostaje teraz nieruchomy w całej serii. Parametry ruchu i przemieszczenie między wolumenami zapisano obok wyniku jako plik .tsv, który można narysować lub wykorzystać ponownie.',
    timeNote:
      'Zmierzone: 0,06 s na wolumen dla dołączonej próbki i 0,34 s na wolumen dla serii 64×64×36 — więc 200 wolumenów zajmuje nieco ponad minutę. Postęp raportowany jest dla każdego wolumenu, więc widać, że praca trwa.',
    limitations: [
      '„Realign & unwarp” w Niarb wykonuje tylko połowę „realign”. Prawdziwe „unwarp” usuwa interakcję ruchu z podatnością magnetyczną, a do tego potrzebna jest mapa pola (fieldmap) lub para obrazów z odwróconym kierunkiem kodowania fazy, aby wiedzieć, jak zniekształcony jest obraz EPI. Bez niej żadne narzędzie — Niarb, SPM ani FSL — nie wykona „unwarp” na Twoich danych.',
      'Unwarp w SPM dodatkowo szacuje model zniekształceń zależnych od ruchu, którego Niarb nie implementuje.',
      'Otrzymujesz wyrównanie bryły sztywnej o 6 parametrach oraz parametry ruchu i przemieszczenie między wolumenami, które pozwalają ocenić, ile było ruchu.',
    ],
    parameters: [
      {
        key: 'reference_volume',
        label: 'Odniesienie',
        type: 'select',
        default: 'mean',
        options: [
          { value: 'mean', label: 'Wolumen średni' },
          { value: 'first', label: 'Pierwszy wolumen' },
          { value: 'middle', label: 'Środkowy wolumen' },
        ],
        tooltip: 'Do którego wolumenu wyrównywane są wszystkie pozostałe.',
      },
      {
        key: 'interpolation_order',
        label: 'Interpolacja',
        type: 'select',
        default: 3,
        options: [
          { value: '1', label: 'Liniowa (szybsza)' },
          { value: '3', label: 'Splajn sześcienny (domyślnie)' },
        ],
        tooltip:
          'Jak przepróbkowywane są skorygowane wolumeny. Splajn sześcienny jest dokładniejszy; interpolacja liniowa jest szybsza przy bardzo długich seriach.',
      },
    ],
  },
  {
    id: 'skull_stripping',
    name: 'Ekstrakcja mózgu',
    description: 'Usunięcie tkanek niebędących mózgiem i zapis maski mózgu',
    whyExplanation:
      'Po co? Skaner rejestruje całą głowę — czaszkę, skórę głowy, oczy, szyję. Dla analizy mózgu wszystko to jest szumem, który myli algorytmy; szczególnie rejestracja zawodzi, gdy jeden obraz ma czaszkę, a drugi nie. Ten krok szacuje, które woksele należą do mózgu, zeruje wszystkie pozostałe i zapisuje maskę jako osobny plik, aby przeglądarka, odszumianie i każda kontrola jakości używały dokładnie tej samej definicji „mózgu”.',
    whatHappened:
      'Oszacowaliśmy maskę mózgu i wyzerowaliśmy wszystko poza nią — jak obranie jajka, by dostać się do środka. Samą maskę zapisano obok wyniku (…_bet_mask.nii.gz); można ją wczytać jako nakładkę.',
    timeNote: 'Znacznie poniżej sekundy dla skanu strukturalnego; około 10 s dla serii fMRI z 200 wolumenami.',
    limitations: [
      'Maska nilearn to oszacowanie oparte na progu i morfologii, a nie deformowalny model powierzchni jak FSL BET.',
      'Na T1 obejmującym całą głowę część opony lub szyi może pozostać — obejrzyj kontur maski, zanim zaufasz kolejnym wolumenom.',
    ],
    parameters: [
      {
        key: 'mask_type',
        label: 'Metoda wyznaczania maski',
        type: 'select',
        default: '',
        options: [
          { value: '', label: 'Automatycznie (wg modalności)' },
          { value: 'whole-brain', label: 'Cały mózg (strukturalny)' },
          { value: 'epi', label: 'EPI (funkcjonalny)' },
          { value: 'gm', label: 'Tylko istota szara' },
          { value: 'manual', label: 'Ręczny prostopadłościan (ustaw w edytorze maski poniżej)' },
        ],
        tooltip:
          'Tryb automatyczny wybiera metodę EPI dla serii 4D i metodę T1 dla skanów strukturalnych.',
      },
      {
        key: 'dilate_voxels',
        label: 'Dylatacja (woksele)',
        type: 'number',
        default: 0,
        min: 0,
        max: 5,
        step: 1,
        tooltip: 'Powiększ maskę na zewnątrz o tyle wokseli, jeśli obcina korę.',
      },
    ],
  },
  {
    id: 'temporal_filtering',
    name: 'Filtracja czasowa (4D)',
    description: 'Usunięcie wolnego dryfu skanera z przebiegu czasowego BOLD',
    whyExplanation:
      'Po co? Sygnał fMRI powoli dryfuje w trakcie serii, gdy skaner się nagrzewa, a ten dryf jest znacznie silniejszy niż jakakolwiek odpowiedź mózgu. Jego odfiltrowanie jest standardem przed analizą łączności. Interesująca nas aktywność mózgu mieści się około 0,01–0,1 Hz, więc filtr górnoprzepustowy 128 s ją zachowuje, a usuwa resztę. Nie dotyczy skanów strukturalnych. (Ten krok zostanie przeniesiony do osobnej karty Odszumianie).',
    whatHappened:
      'Wolny dryf poniżej częstotliwości odcięcia usunięto z przebiegu czasowego każdego woksela zerofazowym filtrem górnoprzepustowym Butterwortha — jak odstrojenie stacji, która zagłuszała sygnał.',
    timeNote: 'Poniżej sekundy dla próbki; około 20 s dla serii z 200 wolumenami.',
    limitations: [
      'Tylko filtr górnoprzepustowy — szum fizjologiczny powyżej pasma BOLD nie jest tu usuwany.',
      'Filtracja po regresji zmiennych zakłócających może przywrócić szum; pamiętaj o kolejności kroków.',
    ],
    parameters: [
      {
        key: 'highpass_cutoff',
        label: 'Górnoprzepustowy (s)',
        type: 'number',
        default: 128,
        min: 10,
        max: 500,
        step: 10,
        tooltip: 'Częstotliwość odcięcia filtru górnoprzepustowego w sekundach. 128 s to standard SPM/FSL.',
      },
    ],
  },
  {
    id: 'denoising',
    name: 'Odszumianie (4D)',
    description: 'Usunięcie sygnału zakłócającego przez regresję zmiennych zakłócających',
    whyExplanation:
      'Po co? Nawet po korekcji ruchu i filtracji przebieg czasowy BOLD wciąż zawiera sygnał zakłócający — globalne dryfy i dominujące składowe szumu, które nie mają pochodzenia neuronalnego. Odszumianie usuwa je regresją (liniowe usunięcie trendu + składowe zakłócające o wysokiej wariancji w stylu CompCor), tak aby obliczona łączność czy korelacja odzwierciedlała rzeczywisty sygnał mózgu, a nie wspólny szum. Zalecane przed analizą łączności funkcjonalnej; pomijane dla skanów strukturalnych. (Ten krok zostanie przeniesiony do osobnej karty Odszumianie).',
    whatHappened:
      'Usunęliśmy wariancję zakłócającą z przebiegu czasowego BOLD — usuwając trend i regresując dominujące składowe zakłócające. Wariancja czasowa wyraźnie spada, więc korelacje między wokselami odzwierciedlają teraz rzeczywistą współaktywację, a nie wspólny szum.',
    timeNote: 'Około sekundy dla próbki; około 20 s dla serii z 200 wolumenami.',
    limitations: [
      'Wyłącznie zmienne zakłócające wyznaczane z danych — na razie bez regresorów ruchu, sygnałów WM/CSF ani klasyfikacji ICA.',
    ],
    parameters: [
      {
        key: 'n_confounds',
        label: 'Składowe zakłócające',
        type: 'number',
        default: 5,
        min: 1,
        max: 20,
        step: 1,
        tooltip:
          'Ile składowych zakłócających o wysokiej wariancji (w stylu CompCor) usunąć regresją. 5 to rozsądna wartość domyślna.',
      },
    ],
  },
  {
    id: 'tissue_segmentation',
    name: 'Segmentacja tkanek (CSF / GM / WM)',
    description: 'Podział mózgu na płyn mózgowo-rdzeniowy, istotę szarą i istotę białą',
    whyExplanation:
      'Po co? Wiedza, które woksele to istota szara, istota biała czy płyn mózgowo-rdzeniowy, przydaje się podwójnie: mapę istoty szarej można wczytać jako nakładkę, aby zobaczyć, co algorytm uznaje za korę, a mapy istoty białej i CSF można użyć jako regresorów zakłócających przy odszumianiu. Ten krok dopasowuje trójskładnikowy model mieszanin gaussowskich do intensywności wewnątrz mózgu i nazywa klasy na podstawie dołączonych map a priori tkanek MNI. Działa najlepiej na skanie strukturalnym po korekcji niejednorodności pola; dla serii 4D segmentuje wolumen średni.',
    whatHappened:
      'Mózg podzielono na trzy klasy tkanek. Otrzymujesz mapę etykiet (1 = CSF, 2 = GM, 3 = WM) oraz trzy mapy prawdopodobieństwa zapisane jako osobne pliki — …_seg_gm.nii.gz, …_seg_wm.nii.gz i …_seg_csf.nii.gz — każdą z nich można wczytać jako nakładkę w przeglądarce.',
    timeNote: 'Poniżej sekundy dla dołączonej próbki; około 15 s dla T1 w pełnej rozdzielczości 1 mm (zmierzone).',
    limitations: [
      'Grupowanie wyłącznie według intensywności; mapa a priori z szablonu służy tylko do nazwania klas.',
      'Brak członu gładkości przestrzennej i własnego modelu niejednorodności pola — najpierw uruchom korekcję niejednorodności.',
      'Wynik bardziej zaszumiony niż ujednolicona segmentacja SPM czy FSL FAST. Dobry do regresorów WM/CSF i do obejrzenia klas tkanek, nie do morfometrii.',
    ],
    parameters: [
      {
        key: 'mask_percentile',
        label: 'Próg mózgu (%)',
        type: 'number',
        default: 5,
        min: 0,
        max: 40,
        step: 1,
        tooltip:
          'Woksele poniżej tego percentyla intensywności traktowane są jako tło i pozostają bez etykiety.',
      },
    ],
  },
  {
    id: 'distortion_correction',
    name: 'Korekcja zniekształceń',
    description: 'Korekcja zniekształceń geometrycznych EPI (wymaga mapy pola)',
    whyExplanation:
      'Po co? Obrazy EPI są rozciągane i ściskane tam, gdzie pole magnetyczne jest niejednorodne — zwykle mocno zniekształcone są kora oczodołowo-czołowa i bieguny skroniowe. Korekcja wymaga pomiaru pola: skanu mapy pola (fieldmap) albo pary obrazów z przeciwnymi kierunkami kodowania fazy. Niarb pokazuje ten krok, bo istnieje i ma znaczenie, ale bez takiego pomiaru odmówi działania, zamiast udawać, że naprawia dane.',
    whatHappened:
      'Nic — ten krok nie może działać bez mapy pola i poinformował o tym, zamiast po cichu skopiować dane.',
    timeNote: 'Natychmiast (bez mapy pola odmawia działania).',
    limitations: [
      'Korekcja oparta na mapie pola nie jest zaimplementowana w Niarb. Do rzeczywistej korekcji zniekształceń użyj FSL topup/fugue lub SPM FieldMap.',
    ],
    parameters: [],
  },
  {
    id: 'coregistration',
    name: 'Koregistracja',
    description: 'Dopasowanie tego obrazu do skanu strukturalnego uczestnika (lub do szablonu)',
    whyExplanation:
      'Po co? Seria funkcjonalna ma niską rozdzielczość i jest rozmyta; skan strukturalny jest ostry, ale nie ma sygnału zmiennego w czasie. Aby nanieść wyniki na anatomię — i przejść od serii do standardowego atlasu — oba obrazy muszą być w tej samej przestrzeni. Ten krok znajduje 6-parametrowe przekształcenie bryły sztywnej, które najlepiej je dopasowuje, używając informacji wzajemnej, dzięki czemu działa mimo całkowicie różnego kontrastu obu obrazów. Domyślnie aktualizuje tylko nagłówek obrazu (tak jak SPM), więc żaden woksel nie jest przepróbkowany i nic nie zostaje rozmyte.',
    whatHappened:
      'Znaleźliśmy obrót i przesunięcie bryły sztywnej, które najlepiej dopasowują ten obraz do odniesienia, i je zastosowaliśmy. Macierz przekształcenia 4×4 zapisano obok wyniku (…_coreg_xfm.txt), a przyrost informacji wzajemnej mówi, o ile poprawiło się dopasowanie.',
    timeNote: 'Około 5–30 sekund, zależnie od tego, jak daleko od siebie startują oba obrazy.',
    limitations: [
      'Sztywne dopasowanie o 6 parametrach koryguje wyłącznie położenie i orientację.',
      'Nie koryguje zniekształceń EPI.',
      'Zawiedzie, jeśli obrazy pochodzą z różnych mózgów albo jeśli jeden ma czaszkę, a drugi nie — najpierw wyodrębnij mózg z obu.',
    ],
    parameters: [
      {
        key: 'fixed_path',
        label: 'Dopasuj do',
        type: 'text',
        default: 'template',
        tooltip:
          'Ścieżka bezwzględna do obrazu referencyjnego (zwykle własnego skanu strukturalnego uczestnika) albo słowo „template”, aby użyć dołączonego szablonu MNI152.',
      },
      {
        key: 'resample_output',
        label: 'Przepróbkuj woksele',
        type: 'boolean',
        default: false,
        tooltip:
          'Wyłączone (domyślnie): aktualizowany jest tylko nagłówek, bez przepróbkowania, nic nie jest rozmyte. Włączone: obraz jest fizycznie przepróbkowany na siatkę odniesienia.',
      },
    ],
  },
  {
    id: 'normalization',
    name: 'Normalizacja do MNI',
    description: 'Przeniesienie mózgu do standardowej przestrzeni MNI152',
    whyExplanation:
      'Po co? Każdy mózg ma inny kształt i rozmiar. Aby porównywać ludzi, sprawdzić, do którego obszaru należy współrzędna, lub porównać wyniki z publikacjami, wszyscy muszą być w tym samym układzie współrzędnych. Dla skanów strukturalnych domyślnie szacowane jest 12-parametrowe dopasowanie afiniczne do szablonu MNI152; dla serii 4D domyślnie wykonywane jest samo przepróbkowanie na siatkę MNI, które zachowuje cały przebieg czasowy. Niezbędne w badaniach grupowych i do odczytu z atlasów.',
    whatHappened:
      'Obraz jest teraz na siatce MNI152, więc każda współrzędna odpowiada tej samej lokalizacji anatomicznej co w mózgu każdej innej osoby. W seriach 4D przeniesiono każdy punkt czasowy — przebieg czasowy nie został spłaszczony.',
    timeNote:
      'Zmierzone: przepróbkowanie 4D trwa ~2 s dla próbki i ~15 s dla serii z 200 wolumenami; dopasowanie afiniczne skanu strukturalnego ~20 s dla próbki i ~35 s dla T1 1 mm.',
    limitations: [
      'Niarb normalizuje wyłącznie przekształceniem liniowym (co najwyżej 12-parametrowym afinicznym).',
      'Prawdziwe potoki (ujednolicona segmentacja SPM, FSL FNIRT, ANTs SyN) deformują mózg także nieliniowo — dzięki temu małe struktury pokrywają się między osobami. Niarb nie może tego zrobić bez dołączenia ANTs.',
      'Używaj tych znormalizowanych obrazów do odczytu z atlasów i dydaktyki, a nie do grupowych analiz statystycznych na poziomie publikacji.',
    ],
    parameters: [
      {
        key: 'mode',
        label: 'Tryb',
        type: 'select',
        default: '',
        options: [
          { value: '', label: 'Automatycznie (afiniczne dla 3D, przepróbkowanie dla 4D)' },
          { value: 'reslice', label: 'Tylko przepróbkowanie (zachowuje przebieg czasowy)' },
          { value: 'affine', label: 'Oszacuj 12-parametrowe przekształcenie afiniczne' },
        ],
        tooltip:
          'Przepróbkowanie zmienia tylko siatkę próbkowania. Tryb afiniczny dodatkowo dopasowuje mózg do szablonu — wolniej, ale warto dla skanów strukturalnych.',
      },
      {
        key: 'target_resolution_mm',
        label: 'Rozdzielczość wyjściowa (mm)',
        type: 'select',
        default: 0,
        options: [
          { value: '0', label: 'Automatycznie (3 mm dla fMRI, 2 mm dla strukturalnych)' },
          { value: '2', label: '2 mm — największe pliki' },
          { value: '3', label: '3 mm' },
          { value: '4', label: '4 mm — najmniejsze pliki' },
        ],
        tooltip:
          'Rozmiar woksela wyjściowego na siatce MNI. Mniejsze woksele oznaczają znacznie większe pliki — dwukrotne zmniejszenie woksela zwiększa rozmiar pliku około 8-krotnie. Dokładny rozmiar zapisanego pliku podawany jest po wykonaniu kroku jako output_mb.',
      },
    ],
  },
  {
    id: 'spatial_smoothing',
    name: 'Wygładzanie przestrzenne',
    description: 'Redukcja szumu przez rozmycie gaussowskie',
    whyExplanation:
      'Po co? Obrazy mózgu są zaszumione — wartość każdego woksela losowo się waha. Wygładzanie uśrednia sąsiednie woksele, co zmniejsza ten losowy szum i uwydatnia rzeczywiste wzorce aktywacji. Pomaga też w nakładaniu się mózgów różnych osób w analizach grupowych. Standard w fMRI; pomiń, jeśli potrzebujesz maksymalnej precyzji przestrzennej. Zwykle wykonywane na końcu, po normalizacji, aby rozmiar jądra był określony w przestrzeni szablonu.',
    whatHappened:
      'Rozmyliśmy obraz jądrem gaussowskim, więc losowy szum się uśrednił, a rzeczywiste wzorce stały się wyraźniejsze. Odchylenie standardowe intensywności spadło — to ustępujący szum. W zamian tracisz część drobnych szczegółów przestrzennych.',
    timeNote: 'Poniżej sekundy dla próbki; około 10 s dla serii z 200 wolumenami.',
    limitations: [
      'Wygładzanie wymienia rozdzielczość przestrzenną na stosunek sygnału do szumu.',
      'Wygładzanie większe niż mniej więcej dwukrotność rozmiaru woksela zaczyna zlewać sąsiednie obszary.',
    ],
    parameters: [
      {
        key: 'fwhm',
        label: 'Wygładzanie (mm)',
        type: 'number',
        default: 6,
        min: 1,
        max: 20,
        step: 1,
        tooltip: 'Szerokość połówkowa (FWHM) jądra gaussowskiego w mm. Typowo 6 mm.',
      },
    ],
  },
];
