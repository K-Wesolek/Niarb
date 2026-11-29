/** Classic denoising page and the outlier explanations. */
export const DENOISING: Record<string, string> = {
  // TR sources
  'user': 'użytkownik',
  'header': 'nagłówek',
  'pixdim': 'pixdim',
  'This file could not be inspected for denoising.': 'Nie udało się sprawdzić tego pliku pod kątem odszumiania.',
  'Choose a file first.': 'Najpierw wybierz plik.',
  'Denoising finished, but Niarb refused to scrub this run — read the note.': 'Odszumianie zakończone, ale Niarb odmówił scrubbingu tej serii — przeczytaj uwagę.',
  'Denoising complete.': 'Odszumianie zakończone.',
  'The quality check could not be loaded.': 'Nie udało się wczytać kontroli jakości.',
  'Denoising failed.': 'Odszumianie nie powiodło się.',
  'Lost connection to the analysis engine.': 'Utracono połączenie z silnikiem analitycznym.',
  'Failed to start denoising.': 'Nie udało się uruchomić odszumiania.',
  'Filter the frequencies you want, find the volumes an artefact ruined, decide what to do with them':
    'Odfiltruj wybrane częstotliwości, znajdź wolumeny zniszczone przez artefakt i zdecyduj, co z nimi zrobić',
  'What denoising does here': 'Co tutaj robi odszumianie',
  'Three things, and nothing else: it keeps only the frequency band resting-state connectivity uses, it finds the volumes that head motion or a scanner spike ruined, and it tells you — volume by volume — exactly why each one was thrown out.':
    'Trzy rzeczy i nic więcej: zachowuje tylko pasmo częstotliwości, z którego korzysta łączność spoczynkowa, znajduje wolumeny zniszczone przez ruch głowy lub szpilkę skanera i wyjaśnia — wolumen po wolumenie — dlaczego każdy z nich został odrzucony.',
  'File:': 'Plik:',
  'Nothing loaded yet. Open a 4D run in Setup, or preprocess one first.': 'Nic jeszcze nie wczytano. Otwórz serię 4D w Konfiguracji albo najpierw ją wstępnie przetwórz.',
  'Output folder (optional — leave empty for the default managed folder)': 'Folder wyników (opcjonalnie — pozostaw puste, aby użyć domyślnego folderu zarządzanego)',
  'Your input file is never modified. The result is written as a new': 'Plik wejściowy nigdy nie jest modyfikowany. Wynik zapisywany jest jako nowy plik',
  ' file next to the outlier report.': ' obok raportu o wartościach odstających.',
  '{n} volumes at TR {tr} s (from the {source}), so the run is {dur} s long and the fastest frequency it can represent is {nyq} Hz.':
    'Wolumeny: {n} przy TR {tr} s (źródło: {source}), więc seria trwa {dur} s, a najwyższa częstotliwość, jaką może odwzorować, to {nyq} Hz.',
  '{n} volumes — but the header carries no usable TR, so you must type one before filtering.':
    'Wolumeny: {n} — ale nagłówek nie zawiera użytecznego TR, więc przed filtracją musisz je wpisać.',
  'No motion file was found next to it, so framewise displacement is not part of the outlier check.':
    'Obok pliku nie znaleziono pliku ruchu, więc przemieszczenie między wolumenami (FD) nie jest częścią wykrywania wartości odstających.',
  'Band-pass filter': 'Filtr pasmowy',
  'High-pass (slow edge)': 'Górnoprzepustowy (wolna granica)',
  'Everything slower than this is scanner drift and is removed. 0.01 Hz is the standard resting-state choice.':
    'Wszystko wolniejsze to dryf skanera i jest usuwane. 0,01 Hz to standardowy wybór dla stanu spoczynkowego.',
  'Low-pass (fast edge)': 'Dolnoprzepustowy (szybka granica)',
  'Everything faster than this is mostly breathing and heartbeat and is removed. 0.10 Hz is the standard resting-state choice.':
    'Wszystko szybsze to głównie oddech i bicie serca i jest usuwane. 0,10 Hz to standardowy wybór dla stanu spoczynkowego.',
  'The time between two volumes, in seconds. A band-pass filter is meaningless without it, so Niarb refuses to guess.':
    'Czas między dwoma wolumenami w sekundach. Bez niego filtr pasmowy nie ma sensu, więc Niarb nie zgaduje tej wartości.',
  '(read from the {tr_source} — override it if your protocol says otherwise)': '(źródło: {tr_source} — zmień, jeśli protokół mówi inaczej)',
  '(type the value from your scanner protocol)': '(wpisz wartość z protokołu skanera)',
  'Remove the linear trend first': 'Najpierw usuń trend liniowy',
  'Scanners warm up and drift. Detrending before filtering stops that ramp leaking into the band you keep.':
    'Skanery się nagrzewają i dryfują. Usunięcie trendu przed filtracją zapobiega przenikaniu tego narastania do zachowywanego pasma.',
  'A {hi} Hz low-pass is impossible at TR {tr} s — the fastest frequency this data can represent is {nyq} Hz. Lower the cut-off.':
    'Filtr dolnoprzepustowy {hi} Hz jest niemożliwy przy TR {tr} s — najwyższa częstotliwość, jaką mogą odwzorować te dane, to {nyq} Hz. Obniż częstotliwość odcięcia.',
  'The high-pass edge must be below the low-pass edge, otherwise the band keeps nothing.':
    'Granica górnoprzepustowa musi być poniżej dolnoprzepustowej, w przeciwnym razie pasmo niczego nie zachowa.',
  'This run is {dur} s long, so the lowest frequency it can resolve is {lo} Hz. A high-pass below that removes the mean and little else.':
    'Ta seria trwa {dur} s, więc najniższa rozróżnialna częstotliwość to {lo} Hz. Filtr górnoprzepustowy poniżej tej wartości usuwa średnią i niewiele więcej.',
  'Find the ruined volumes': 'Znajdź zniszczone wolumeny',
  'Framewise displacement needs the motion file that Realign & unwarp writes. Run it first.':
    'Przemieszczenie między wolumenami wymaga pliku ruchu zapisywanego przez Realign & unwarp. Najpierw uruchom ten krok.',
  'Threshold': 'Próg',
  "0.5 mm is the Power et al. 2012 proposal and fMRIPrep's default; 0.2 mm is the stricter convention used for connectivity.":
    '0,5 mm to propozycja Power i in. (2012) i wartość domyślna fMRIPrep; 0,2 mm to bardziej rygorystyczna konwencja stosowana w analizie łączności.',
  "1.5 is fMRIPrep's default spike threshold (Power et al. 2014).": '1,5 to domyślny próg szpilek w fMRIPrep (Power i in. 2014).',
  '{what} Off by default.': '{what} Domyślnie wyłączone.',
  '3 robust standard deviations is the usual convention.': 'Zwykle przyjmuje się 3 odporne odchylenia standardowe.',
  'Also drop the neighbouring volumes (Power et al. 2014)': 'Odrzuć też sąsiednie wolumeny (Power i in. 2014)',
  'One volume before and two after each flagged volume. BOLD lags motion by a few seconds, so the damage does not stop at the volume where the head moved.':
    'Jeden wolumen przed i dwa po każdym oznaczonym wolumenie. Sygnał BOLD opóźnia się względem ruchu o kilka sekund, więc szkoda nie kończy się na wolumenie, w którym głowa się poruszyła.',
  'What to do with them': 'Co z nimi zrobić',
  'Three honest options. Each one costs something, and the cost is written next to it.': 'Trzy uczciwe opcje. Każda ma swój koszt i jest on wypisany obok.',
  'Use it for:': 'Zastosowanie:',
  'Costs:': 'Koszt:',
  'Censoring changes the sampling of your time series. Correlations computed afterwards are still valid; spectral measures (ALFF, coherence) are not, because those need evenly spaced data. If more than half the run would be dropped, Niarb refuses and tells you.':
    'Cenzurowanie zmienia próbkowanie szeregu czasowego. Obliczone później korelacje pozostają poprawne; miary widmowe (ALFF, koherencja) — nie, bo wymagają równomiernie rozmieszczonych danych. Gdyby trzeba było odrzucić ponad połowę serii, Niarb odmówi i poinformuje o tym.',
  'Confound regression (optional)': 'Regresja zmiennych zakłócających (opcjonalnie)',
  'CompCor components': 'Składowe CompCor',
  "Data-driven components from the highest-variance voxels (nilearn's high_variance_confounds). 0 switches it off; 5 was Niarb's previous default.":
    'Składowe wyznaczane z danych na podstawie wokseli o najwyższej wariancji (high_variance_confounds z nilearn). 0 wyłącza tę opcję; 5 było poprzednią wartością domyślną w Niarb.',
  'The 6 motion parameters': '6 parametrów ruchu',
  'Three translations and three rotations, straight from the realignment sidecar.': 'Trzy przesunięcia i trzy obroty, wprost z pliku towarzyszącego korekcji ruchu.',
  'Their derivatives': 'Ich pochodne',
  'How fast each parameter was changing — catches the moment of a movement, not just its size.': 'Jak szybko zmieniał się każdy parametr — wychwytuje moment ruchu, a nie tylko jego wielkość.',
  'Mean white-matter and CSF signal': 'Średni sygnał istoty białej i CSF',
  'Signal from tissue that should carry no BOLD response — whatever is in there is noise shared with the grey matter.':
    'Sygnał z tkanki, która nie powinna dawać odpowiedzi BOLD — cokolwiek tam jest, to szum wspólny z istotą szarą.',
  'Global signal': 'Sygnał globalny',
  'What will happen when you press Run': 'Co się stanie po naciśnięciu Uruchom',
  'All of it happens in ONE pass: detrend, interpolate over the flagged frames, filter the signal and the confounds with the same filter, censor, then regress. That order is the Power et al. (2014) recommendation and it is why Niarb does not hand-roll it.':
    'Wszystko odbywa się w JEDNYM przebiegu: usunięcie trendu, interpolacja oznaczonych klatek, filtracja sygnału i zmiennych zakłócających tym samym filtrem, cenzurowanie, a na końcu regresja. Taką kolejność zaleca Power i in. (2014) i dlatego Niarb nie implementuje jej samodzielnie.',
  'Niarb refused to run this ({code})': 'Niarb odmówił wykonania ({code})',
  'Denoising…': 'Odszumianie…',
  'Run denoising': 'Uruchom odszumianie',
  'Files written': 'Zapisane pliki',
  'Worth knowing about this run': 'Warto wiedzieć o tym przebiegu',
  'What denoising cannot do': 'Czego odszumianie nie potrafi',
  // OutlierExplanations
  'Why each volume was thrown out': 'Dlaczego odrzucono każdy wolumen',
  'No volume crossed a threshold': 'Żaden wolumen nie przekroczył progu',
  ' — all {nVolumes} were kept': ' — zachowano wszystkie ({nVolumes})',
  'Nothing needed scrubbing, so nothing was removed.': 'Nic nie wymagało scrubbingu, więc nic nie zostało usunięte.',
  'vol {n}': 'wol. {n}',
  'strongest signal: {name}': 'najsilniejszy sygnał: {name}',
};
