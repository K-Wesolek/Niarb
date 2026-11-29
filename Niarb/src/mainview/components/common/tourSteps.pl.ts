/** Polish version of tourSteps.ts — same steps, same anchors, same order. */
import type { AppPage } from '../../types';
import type { TourStep } from './tourSteps';

export const PAGE_LABEL_PL: Partial<Record<AppPage, string>> = {
  upload: 'Konfiguracja',
  preprocessing: 'Przetwarzanie wstępne',
  denoising: 'Odszumianie',
  visualization: 'Wizualizacja',
  notebook: 'Notatnik',
  export: 'Eksport',
  edu3d: 'Mózg 3D',
  resources: 'Materiały',
};

export const TOUR_PL: TourStep[] = [
  {
    title: 'Witaj w Niarb',
    body: 'Ten przewodnik omawia każdą stronę z paska bocznego i przeznaczenie każdej jej części. Zajmuje około dwóch minut.',
    points: [
      'Dalej / Wstecz — albo klawisze → i ← — przechodzą między krokami przewodnika; Esc go zamyka.',
      'Możesz go uruchomić ponownie w dowolnej chwili przyciskiem „Przewodnik” na dole paska bocznego.',
    ],
  },
  {
    anchor: '[data-tour="nav"]',
    title: 'Pasek boczny to przebieg pracy',
    body: 'Górna grupa to analiza, od góry do dołu: Konfiguracja → Przetwarzanie wstępne → Odszumianie → Wizualizacja → Notatnik → Eksport. Grupa „Nauka” poniżej nie dotyka danych.',
    points: [
      'Przetwarzanie wstępne i Odszumianie pokazują, ile kroków wykonano (np. „4/9”), i zmieniają kolor na bursztynowy lub czerwony, gdy kontrola jakości prosi o uwagę.',
      'Trwający krok pokazuje tutaj swój postęp, niezależnie od tego, na której stronie jesteś.',
    ],
  },

  // ── Konfiguracja ───────────────────────────────────────────────────────
  {
    page: 'upload',
    anchor: '[data-tour="nav-upload"]',
    title: 'Konfiguracja — zacznij tutaj',
    body: 'Projekt to jeden folder na dysku. W Konfiguracji otwierasz skany, wskazujesz, który jest anatomiczny (T1), a który jest serią funkcjonalną, i tworzysz ten folder.',
  },
  {
    page: 'upload',
    anchor: 'section[aria-labelledby="proj-h"]',
    optional: true,
    title: 'Otwarty projekt',
    body: 'Projekt, nad którym pracujesz. Wszystko, co zapisuje Niarb, trafia do jego folderu: input/ (kopie skanów), output/ (wynik każdego kroku) i report/ (notatnik i raport).',
  },
  {
    page: 'upload',
    anchor: 'section[aria-labelledby="scans-h"]',
    title: 'Skany',
    body: 'Otwórz pliki NIfTI (.nii, .nii.gz). Niarb odczytuje nagłówek i informuje, czy każdy z nich jest trójwymiarowym skanem anatomicznym, czy czterowymiarową serią funkcjonalną.',
    points: [
      '„Otwórz skany…” otwiera pliki tam, gdzie leżą — niczego nie kopiuje ani nie zmienia.',
      '„Wypróbuj przykład” wczytuje jednego uczestnika z OpenNeuro ds000003 (T1 + seria spoczynkowa).',
      'Ikona oka otwiera skan w przeglądarce; ikona folderu pokazuje go w menedżerze plików.',
    ],
  },
  {
    page: 'upload',
    anchor: 'section[aria-labelledby="new-h"]',
    optional: true,
    title: 'Nowy projekt',
    body: 'Wybierz, który skan pełni jaką rolę i gdzie ma powstać folder projektu, a potem zacznij. Każda z ról może mieć wartość „Brak” — sam T1 albo sama seria funkcjonalna też wystarczą.',
  },
  {
    page: 'upload',
    anchor: 'section[aria-labelledby="recent-h"]',
    optional: true,
    title: 'Ostatnie projekty',
    body: 'Otwórz ponownie wcześniejszy projekt: jego kroki, kontrole jakości, pliki i notatnik wracają dokładnie w takim stanie, w jakim je zostawiono.',
  },

  // ── Przetwarzanie wstępne ──────────────────────────────────────────────
  {
    page: 'preprocessing',
    anchor: '[data-tour="nav-preprocessing"]',
    title: 'Przetwarzanie wstępne',
    body: 'Przygotowuje skany do analizy, krok po kroku, z kontrolą każdego kroku. Dwie ścieżki biegną równolegle:',
    points: [
      'Strukturalna (T1): S0 kontrola · S1 korekcja niejednorodności pola · S2 ekstrakcja mózgu · S3 segmentacja tkanek · S4 normalizacja do MNI.',
      'Funkcjonalna (BOLD): F0 kontrola · F1 korekcja ruchu · F2 dopasowanie do T1 · F3 normalizacja do MNI · F4 wygładzanie.',
      'Każdy krok zapisuje nowy plik z przyrostkiem; oryginały nigdy nie są modyfikowane.',
    ],
  },
  {
    page: 'preprocessing',
    anchor: '[data-tour="wizard-map"]',
    missing: 'Zobaczysz to po otwarciu projektu — rozpocznij go w Konfiguracji.',
    title: 'Mapa potoku',
    body: 'Każdy krok i jego stan: wykonany, wymaga przejrzenia, nieudany, nieaktualny albo czeka na wcześniejszy krok. Kliknij krok, aby go otworzyć.',
  },
  {
    page: 'preprocessing',
    anchor: '[data-tour="wizard-step"]',
    missing: 'Zobaczysz to po otwarciu projektu — rozpocznij go w Konfiguracji.',
    title: 'Panel kroku',
    body: 'Dla wybranego kroku: co powinien zrobić, jego ustawienia, wejście obok wyniku oraz kontrola jakości z oceną.',
    points: [
      '„Otwórz wynik w przeglądarce” i „Porównaj w przeglądarce” przesyłają pliki do Wizualizacji.',
      'Zmiana ustawienia oznacza krok do ponownego uruchomienia; późniejsze kroki zostają oznaczone jako nieaktualne.',
    ],
  },
  {
    page: 'preprocessing',
    anchor: '[data-tour="wizard-proceed"]',
    missing: 'Zobaczysz to po otwarciu projektu — rozpocznij go w Konfiguracji.',
    title: 'Pasek na dole',
    body: 'Zawsze mówi, co zrobi następne kliknięcie — Uruchom, Uruchom ponownie, Przejrzyj kontrolę jakości, Pomiń albo przejdź do następnego kroku.',
  },
  {
    page: 'preprocessing',
    anchor: '[data-tour="wizard-classic"]',
    optional: true,
    title: 'Tryb klasyczny',
    body: 'Bez prowadzenia: uruchamiaj dowolny krok na dowolnym pliku, w dowolnej kolejności. Przydatny, gdy już wiesz, co robisz.',
  },

  // ── Odszumianie ────────────────────────────────────────────────────────
  {
    page: 'denoising',
    anchor: '[data-tour="nav-denoising"]',
    title: 'Odszumianie',
    body: 'Oczyszcza wstępnie przetworzoną serię funkcjonalną, w tym samym układzie krok po kroku. Opcje się sumują — każdy krok startuje z tego samego wejścia i obejmuje wcześniejsze:',
    points: [
      'D1 regresja zmiennych zakłócających — usuwa ruch oraz sygnały istoty białej i CSF (_cr).',
      'D2 filtr pasmowy — zachowuje wolne fluktuacje aktywności spoczynkowej (_cr_bp).',
      'D3 scrubbing — pomija klatki ze zbyt dużym ruchem głowy (_cr_bp_sc).',
      'Podsumowanie stopni swobody pokazuje, ile danych zostaje po oczyszczeniu.',
    ],
  },

  // ── Wizualizacja ───────────────────────────────────────────────────────
  {
    page: 'visualization',
    anchor: '[data-tour="nav-visualization"]',
    title: 'Wizualizacja',
    body: 'Przeglądarka: dowolny skan — surowy, pośredni lub końcowy — jako przekroje, w 3D, z atlasami, nakładkami i łącznością.',
  },
  {
    page: 'visualization',
    anchor: '[data-tour="viz-layout"]',
    missing: 'Pojawia się po otwarciu skanu w przeglądarce — np. ikoną oka w Konfiguracji.',
    title: 'Układ',
    body: 'Jeden panel albo dwa obok siebie, aby porównać dwa pliki (przed i po, dwóch uczestników). Przycisk łącza sprawia, że panel B podąża za celownikiem panelu A.',
  },
  {
    page: 'visualization',
    anchor: '[data-tour="viz-view"]',
    missing: 'Pojawia się po otwarciu skanu w przeglądarce — np. ikoną oka w Konfiguracji.',
    title: 'Widok',
    body: '2D pokazuje trzy prostopadłe przekroje; 2D + 3D dodaje trójwymiarowy render tych samych warstw.',
  },
  {
    page: 'visualization',
    anchor: '[data-tour="viz-tools"]',
    missing: 'Pojawia się po otwarciu skanu w przeglądarce — np. ikoną oka w Konfiguracji.',
    title: 'Narzędzia',
    body: 'Łączność otwiera mapy korelacji opartych na seedzie i korelacji woksel–woksel dla serii 4D. Koło zębate pokazuje lub ukrywa panel boczny; ostatni przycisk to pełny ekran.',
  },
  {
    page: 'visualization',
    anchor: '[data-tour="viz-side"]',
    missing: 'Pojawia się po otwarciu skanu w przeglądarce — np. ikoną oka w Konfiguracji.',
    title: 'Panel boczny',
    body: 'Wszystko o tym, co jest rysowane, od góry do dołu:',
    points: [
      'Położenie — celownik w milimetrach i w wokselach; wpisz dowolne z nich, aby tam przejść.',
      'Warstwy — nakładki na skan (wyniki kroków, mapy, szablon MNI) z kolorem i przezroczystością.',
      'Atlas — Harvard-Oxford (próg prawdopodobieństwa), sieci Yeo i inne; pokazuje obszar pod celownikiem.',
      'ROI — obszar z parceli atlasu, wpisanego woksela lub koła wokół celownika.',
      'Łączność atlasu — macierz korelacji między obszarami.',
    ],
  },

  // ── Notatnik ───────────────────────────────────────────────────────────
  {
    page: 'notebook',
    anchor: '[data-tour="nav-notebook"]',
    title: 'Notatnik',
    body: 'Zapis wszystkiego, co zrobiono z danymi — każdy krok z ustawieniami, kodem, który go odtwarza, oraz informacją, jakim narzędziem powstał każdy wykres.',
    points: [
      'Filtry u góry: tylko konfiguracja, przetwarzanie wstępne, odszumianie, kontrole jakości lub analizy.',
      'Notatnik jest też na bieżąco aktualizowany w folderze report/ projektu.',
    ],
  },
  {
    page: 'notebook',
    anchor: '[data-tour="nb-download"]',
    missing: 'Pojawia się, gdy notatnik ma pierwszy wpis.',
    title: 'Pobierz',
    body: 'Zapisz notatnik jako notatnik Jupyter (.ipynb), skrypt Pythona, skrypt powłoki lub dziennik Markdown — wszystkie działają bez Niarb.',
  },

  // ── Eksport ────────────────────────────────────────────────────────────
  {
    page: 'export',
    anchor: '[data-tour="nav-export"]',
    title: 'Eksport',
    body: 'Na koniec: zapisz raport wyników i zbierz pliki.',
    points: [
      'Raport wyników — jedna strona HTML z akapitem metod, kontrolą jakości każdego kroku i rycinami.',
      'Mapy i pliki — wyniki i mapy z analiz, pokazane w ich folderze.',
    ],
  },

  // ── Nauka ──────────────────────────────────────────────────────────────
  {
    page: 'edu3d',
    anchor: '[data-tour="nav-edu3d"]',
    title: 'Mózg 3D',
    body: 'Edukacyjny trójwymiarowy model kory: klikaj obszary, pokazuj wielkoskalowe sieci i ich typowe połączenia. Nie używa żadnych danych i niczego nie zapisuje.',
  },
  {
    page: 'edu3d',
    anchor: '[data-tour="edu-controls"]',
    optional: true,
    title: 'Co pokazać',
    body: 'Wybierz obszary lub sieci, przezroczystość kory i to, czy rysować połączenia. Panel po prawej wyjaśnia, co kliknięto.',
  },
  {
    page: 'resources',
    anchor: '[data-tour="nav-resources"]',
    title: 'Materiały',
    body: 'Uznane narzędzia (FSL, SPM, fMRIPrep, CONN, AFNI, MRIcroGL, dcm2niix) — do czego służy każde z nich i w którym miejscu Niarb im przekazuje pracę. Linki wymagające internetu są oznaczone.',
  },

  // ── Koniec ─────────────────────────────────────────────────────────────
  {
    anchor: '[data-tour="sidebar-footer"]',
    title: 'Stan i ustawienia',
    body: 'Stan silnika analitycznego (działa na tym komputerze), przewodnik, język interfejsu (PL/EN), jasny/ciemny motyw oraz zwijanie paska bocznego.',
  },
  {
    page: 'upload',
    anchor: 'section[aria-labelledby="scans-h"]',
    title: 'Gotowe',
    body: 'Dobry pierwszy przebieg: „Wypróbuj przykład”, rozpocznij projekt, a potem podążaj za paskiem na dole Przetwarzania wstępnego i Odszumiania. Najedź na dowolny podkreślony termin, aby zobaczyć krótką definicję.',
  },
];
