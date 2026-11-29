/** Polish version of resourcesContent.ts — same tools, same ids and URLs. */
import type { ResourceTool } from './resourcesContent';

export const RESOURCE_TOOLS_PL: ResourceTool[] = [
  {
    id: 'fsl',
    name: 'FSL',
    tagline: 'FMRIB Software Library — Oksford',
    what:
      'Najczęściej używany ogólny pakiet do analizy fMRI/MRI. Zbiór programów wiersza poleceń ' +
      '(FEAT, FLIRT, FNIRT, MELODIC, BET, FSLeyes), które razem obejmują przetwarzanie wstępne, ' +
      'rejestrację, statystykę i obrazowanie dyfuzyjne.',
    goodAt: [
      'Analiza zadaniowa GLM na poziomie osoby, serii i grupy (FEAT)',
      'Liniowa i nieliniowa rejestracja do szablonu (FLIRT / FNIRT)',
      'Odszumianie oparte na ICA (MELODIC, FIX, ICA-AROMA)',
      'Dyfuzyjne MRI i traktografia (FDT, TBSS)',
    ],
    relationToNiarb:
      'Niarb przejmuje konwencje FSL — dołączony do Niarb atlas Harvard-Oxford to ten sam, ' +
      'który jest dostarczany z FSL, z tym samym domyślnym progiem 25%. Gdy potrzebujesz ' +
      'prawdziwej statystyki grupowej lub nieliniowej normalizacji, to jest kolejny krok. Zadaniem ' +
      'Niarb jest pomóc zrozumieć każdy krok, zanim zapiszesz go jako polecenie FSL.',
    practical:
      'Tylko Linux i macOS (Windows wymaga WSL). Bezpłatny do użytku akademickiego; do użytku ' +
      'komercyjnego wymagana jest licencja. Duża instalacja (~10 GB).',
    url: 'https://fsl.fmrib.ox.ac.uk/fsl/docs/',
    urlLabel: 'fsl.fmrib.ox.ac.uk',
  },
  {
    id: 'spm',
    name: 'SPM',
    tagline: 'Statistical Parametric Mapping — UCL',
    what:
      'Najstarszy z głównych pakietów i ten, który ukształtował słownictwo dziedziny — ' +
      '„statystyczna mapa parametryczna”, „teoria pól losowych”, „kanoniczna funkcja HRF” ' +
      'pochodzą właśnie stąd. Działa w środowisku MATLAB, z graficznym edytorem wsadowym.',
    goodAt: [
      'Analiza zadaniowa GLM z dobrze udokumentowanym modelem statystycznym',
      'Ujednolicona segmentacja i normalizacja do przestrzeni MNI',
      'Dynamiczne modelowanie przyczynowe (DCM) — łączność efektywna',
      'Ogromny ekosystem napisanych dla niego toolboksów',
    ],
    relationToNiarb:
      'SPM to dobry następny krok, gdy potrzebujesz modelowania, którego Niarb nie oferuje — DCM ' +
      'albo poprawnie wyspecyfikowanego planu zdarzeniowego. Jego system wsadowy jest też ' +
      'najczytelniejszym przykładem idei, którą realizuje odtwarzalny notatnik Niarb: analiza ' +
      'jako zapisany, możliwy do ponownego uruchomienia przepis, a nie ciąg kliknięć.',
    practical:
      'Wymaga MATLAB-a (SPM jest bezpłatny, MATLAB nie). Obsługa Octave istnieje, ale jest ' +
      'częściowa. Wieloplatformowy.',
    url: 'https://www.fil.ion.ucl.ac.uk/spm/',
    urlLabel: 'fil.ion.ucl.ac.uk/spm',
  },
  {
    id: 'fmriprep',
    name: 'fMRIPrep',
    tagline: 'Potok przetwarzania wstępnego, który sam podejmuje decyzje',
    what:
      'Nie toolbox, lecz gotowy potok: przekazujesz mu zbiór danych w formacie BIDS, a on zwraca ' +
      'wstępnie przetworzone dane oraz raport HTML z kontrolą jakości dla każdej osoby. ' +
      'Wewnętrznie dobiera najlepsze narzędzie do każdego kroku spośród FSL, ANTs, FreeSurfer i AFNI.',
    goodAt: [
      'Solidne, łatwe do uzasadnienia przetwarzanie wstępne prawie bez parametrów do wyboru',
      'Gotowe regresory zakłócające (ruch, aCompCor, FD, DVARS, sygnał globalny)',
      'Wizualne raporty kontroli jakości, których oczekują dziś recenzenci',
      'Odtwarzalność — dostarczany jako kontener, z przypiętymi wersjami',
    ],
    relationToNiarb:
      'To najbliższy odpowiednik karty przetwarzania wstępnego w Niarb, a różnica jest kluczowa: ' +
      'fMRIPrep celowo ukrywa wybory, by nie dało się ich zrobić źle, a Niarb pokazuje każdy krok ' +
      'i to, co zrobił z danymi. Ucz się z Niarb, a potem uruchom fMRIPrep na badaniu, które ' +
      'publikujesz. Nazwy zmiennych zakłócających używane w Odszumianiu (framewise displacement, ' +
      'DVARS, aCompCor) celowo są nazwami z fMRIPrep.',
    practical:
      'Wymaga Dockera lub Singularity/Apptainer oraz zbioru danych w formacie BIDS. Godziny na ' +
      'osobę; wymagany jest też plik licencji FreeSurfer (bezpłatny).',
    url: 'https://fmriprep.org/en/stable/',
    urlLabel: 'fmriprep.org',
  },
  {
    id: 'conn',
    name: 'CONN',
    tagline: 'Toolbox do łączności funkcjonalnej',
    what:
      'Toolbox MATLAB/SPM stworzony specjalnie do łączności funkcjonalnej i efektywnej: ' +
      'seed–woksel, ROI–ROI, ICA i miary teoriografowe, z odszumianiem wbudowanym w przebieg ' +
      'pracy, a nie doklejonym z boku.',
    goodAt: [
      'Łączność seed–woksel i ROI–ROI na poziomie grupy',
      'Odszumianie aCompCor i towarzyszące mu wykresy kontroli jakości',
      'Modele drugiego poziomu porównujące grupy lub warunki',
      'Gotowe do publikacji ryciny łączności i pierścienie konektomu',
    ],
    relationToNiarb:
      'CONN to dojrzała wersja tego, co karta Wizualizacja w Niarb robi w skali jednej osoby: ' +
      'parcelacja atlasem, macierz obszar × obszar, mapa seeda. Niarb analizuje jeden skan naraz ' +
      'i otwarcie to komunikuje; gdy masz grupę do porównania, uczciwym następnym narzędziem ' +
      'jest CONN (albo skrypty nilearn).',
    practical:
      'Bezpłatny, ale wymaga zainstalowanych MATLAB-a i SPM. Istnieje samodzielna wersja skompilowana.',
    url: 'https://web.conn-toolbox.org/',
    urlLabel: 'web.conn-toolbox.org',
  },
  {
    id: 'mricrogl',
    name: 'MRIcroGL',
    tagline: 'Szybka przeglądarka i renderer wolumenów',
    what:
      'Lekka, samodzielna przeglądarka autorstwa Chrisa Rordena do oglądania wolumenów NIfTI: ' +
      'prostopadłe przekroje, nakładki, rendering wolumetryczny 3D i konsola skryptowa. To również ' +
      'źródło dcm2niix — konwertera DICOM, którego używają niemal wszyscy.',
    goodAt: [
      'Otwarcie wolumenu w kilka sekund, bez projektu czy potoku wokół',
      'Rendery 3D i mozaiki przekrojów w jakości publikacyjnej',
      'Sprawdzenie, czy nakładka jest rzeczywiście tam, gdzie myślisz',
      'Konwersja DICOM → NIfTI (dcm2niix)',
    ],
    relationToNiarb:
      'Przeglądarka 2D w Niarb celowo przypomina MRIcroGL i działa na NiiVue — silniku WebGL ' +
      'tego samego autora. Jeśli podoba Ci się karta Wizualizacja, MRIcroGL jest narzędziem ' +
      'desktopowym, na którym ją wzorowano, i otworzy dokładnie te same pliki, które zapisuje Niarb.',
    practical:
      'Bezpłatny, otwartoźródłowy, Windows/macOS/Linux, niewielka instalacja. Bez potoku, bez ' +
      'statystyki — celowo tylko przeglądarka.',
    url: 'https://www.nitrc.org/projects/mricrogl',
    urlLabel: 'nitrc.org/projects/mricrogl',
  },
  {
    id: 'dcm2niix',
    name: 'dcm2niix',
    tagline: 'Konwerter DICOM → NIfTI',
    what:
      'Niewielki program wiersza poleceń autorstwa Chrisa Rordena, który zamienia pliki DICOM ' +
      'eksportowane przez skaner na NIfTI (.nii.gz) wraz z plikiem JSON zawierającym szczegóły ' +
      'akwizycji (TR, czas akwizycji warstw, kierunek kodowania fazy). Korzystają z niego ' +
      'konwertery BIDS.',
    goodAt: [
      'Konwersja eksportu ze skanera na pliki, które otworzy Niarb (i każde inne narzędzie)',
      'Zachowanie parametrów akwizycji w czytelnym pliku JSON obok każdego obrazu',
      'Poprawna obsługa wielu wariantów DICOM różnych producentów',
    ],
    relationToNiarb:
      'Niarb otwiera wyłącznie pliki NIfTI. Jeśli Twoje dane są w formacie DICOM, przekonwertuj je ' +
      'raz za pomocą dcm2niix — na przykład `dcm2niix -z y -o out/ dicom_folder/` — i otwórz ' +
      'pliki .nii.gz w Konfiguracji.',
    practical:
      'Bezpłatny i otwartoźródłowy, Windows/macOS/Linux; dołączony też do MRIcroGL (Import → ' +
      'Convert DICOM to NIfTI), jeśli wolisz okno od terminala.',
    url: 'https://github.com/rordenlab/dcm2niix',
    urlLabel: 'github.com/rordenlab/dcm2niix',
  },
  {
    id: 'afni',
    name: 'AFNI',
    tagline: 'Analysis of Functional NeuroImages — NIMH',
    what:
      'Bardzo duży zestaw programów wiersza poleceń wraz z interaktywną przeglądarką, rozwijany ' +
      'w amerykańskim National Institute of Mental Health. Skrypt `afni_proc.py` generuje ' +
      'kompletny, udokumentowany potok przetwarzania i analizy jednym poleceniem.',
    goodAt: [
      'Niezwykle elastyczne modelowanie szeregów czasowych pojedynczej osoby (3dDeconvolve)',
      'Potoki, które można przeczytać: afni_proc.py zapisuje skrypt, który zaraz uruchomi',
      'Szybkie, skryptowalne operacje na wolumenach (3dcalc, 3dTproject, 3dmerge)',
      'Rzetelna, wyrazista dokumentacja i aktywne forum dyskusyjne',
    ],
    relationToNiarb:
      'AFNI to przeciwny biegun względem Niarb: maksimum kontroli, maksimum wiersza poleceń. ' +
      'Mimo to warto poznać je wcześnie, bo `afni_proc.py`, który zapisuje własny skrypt, to ' +
      'dokładnie idea stojąca za odtwarzalnym notatnikiem Niarb — analiza powinna istnieć jako ' +
      'tekst, który można przeczytać, zachować i uruchomić ponownie.',
    practical:
      'Linux i macOS (Windows przez WSL). Bezpłatny i otwartoźródłowy. Stroma krzywa uczenia, ' +
      'ale materiały z kursów (bootcamp) są znakomite.',
    url: 'https://afni.nimh.nih.gov/',
    urlLabel: 'afni.nimh.nih.gov',
  },
];

export const NIARB_STACK_NOTE_PL =
  'Własne przetwarzanie wstępne, odszumianie i analiza łączności w Niarb opierają się na ' +
  'bibliotekach nilearn, nibabel, numpy i scipy — tych samych, które notatnik eksportuje jako ' +
  'uruchamialny kod Pythona. Nic w Niarb nie jest czarną skrzynką, której nie można samodzielnie ' +
  'uruchomić ponownie.';
