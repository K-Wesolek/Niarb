# Code review — Niarb (stan na 2026-10-02)

Zakres: `Niarb/src/mainview` (React), `Niarb/backend` (FastAPI), pakowanie (`packaging/`,
`scripts/build_appimage.sh`, `niarb`, `run.sh`). Review dotyczy drzewa roboczego, czyli razem
z niezacommitowanym wizardem (`components/wizard/*`, `backend/workflow/*`, `api/workflow.py`).
W ramach review **niczego w kodzie nie zmieniałem**.

Ograniczenie zakresu: to praca magisterska. Proponuję tylko poprawki, które dają się zrobić
w godzinach albo w 1–2 dniach i nie zmieniają architektury. Większe pomysły są
w `optional_improvements.md`.

Priorytety: **P0** przed obroną/demo · **P1** warto zrobić · **P2** porządki.
Wysiłek: **S** < ½ dnia · **M** 1–2 dni.

---

## 0. Stan testów i buildu (zmierzony)

| Sprawdzenie | Wynik |
|---|---|
| `npx vitest run` | **116/116 zielone** (13 plików) |
| `npx tsc --noEmit` | **17 błędów**: 3 w `node_modules/electrobun`, 1 w `__tests__/app.test.ts`, 12 to typy ikon lucide (`Sidebar.tsx`, `ExportPage.tsx`), 1 w `niftiLoader.ts:18` (`ArrayBufferLike`). Żaden nie psuje działania aplikacji, ale `vite build` nie sprawdza typów, więc te błędy trafiają do paczki niezauważone. |
| `pytest backend/tests` | wynik w sekcji 6 |
| AppImage | `dist-appimage/Niarb-x86_64.AppImage` jest z **2026-09-25**, a wizard powstał 2026-10-01. **Paczka nie zawiera wizarda**, przed demo trzeba ją przebudować. Waży 306 MB (notatka z buildu mówiła o ~185 MB). |

---

## 1. Skąd napis „FSL”, skoro nigdzie go nie używamy

**Odpowiedź:** to wynik autodetekcji z czasów, gdy aplikacja miała opakowywać FSL/SPM.
Dziś niczego nie robi.

- `backend/api/system.py:69-70` sprawdza `os.path.exists(os.environ.get("FSLDIR", "/usr/local/fsl"))`.
- Na tej maszynie jest ustawione `FSLDIR=/home/krzysztof/fsl`, bo FSL jest zainstalowany
  niezależnie od Niarb. Health-check zwraca więc `fsl_available: true`.
- Frontend pokazuje to w dwóch miejscach:
  - `StatusBar.tsx:20` → „backend online **· FSL**”,
  - `Sidebar.tsx:125` → „**FSL available**”.
- Tak samo działają martwe flagi SPM (`import nipype.interfaces.spm`; nipype nie jest
  zainstalowany) i GPU (`import torch`; torch nie jest zainstalowany). Health-check co 10 s
  próbuje zaimportować oba pakiety.
- AppRun nie czyści zmiennej `FSLDIR`. Jeśli użytkownik ma ją w `~/.profile`, paczka też
  pokaże „FSL”.

**Dlaczego to problem:** napis wygląda jak informacja „Niarb używa FSL”. Przeczy temu
`preprocessing.py:3` („No external tools (FSL, SPM, ANTs) required”) i misja z CLAUDE.md.
Student wywnioskuje, że bez FSL coś nie zadziała.

**Poprawka (P0 · S):** usunąć `fsl_available`, `spm_available` i `gpu_available` z `/health`,
z `api.ts:135`, `types/index.ts:410`, `App.tsx:47-49`, `StatusBar.tsx:20-22` i
`Sidebar.tsx:124-128`. FSL zostaje tylko tam, gdzie jest uczciwym kontekstem edukacyjnym:
Resources, opisy kroków („FSL BET does X, Niarb does Y”) i Export („use the maps in FSL/SPM”).

---

## 2. Znaleziska P0

### CR-1 · Każda strona otwarta w przeglądarce może czytać pliki z dysku · P0 · S
- `server.py:120-126`: `CORSMiddleware(allow_origins=["*"], allow_credentials=True, ...)`.
- `api/workflow.py:72-99`: `POST /workflow/init` przyjmuje dowolny `work_dir` i robi na nim
  `expanduser()`. Działa więc nawet `"~"`. Potem wywołuje `_register_output_root(wd)`, który
  dopisuje ten katalog do listy dozwolonych ścieżek.
- `api/files.py:85-97`: `GET /file/nifti?path=…` serwuje **dowolny** plik spod dozwolonego
  katalogu jako `octet-stream`.
- `api/core.py:166`: dozwolone ścieżki są sprawdzane przez `str(resolved).startswith(root)`.
  Wtedy `/home/u/niarb-output-evil` przechodzi jako `/home/u/niarb-output`.
- **Scenariusz:** Niarb działa (port 8645 albo inny), a użytkownik w tej samej przeglądarce
  (tryb `--browser`) albo w dowolnej innej otwiera złośliwą stronę. Strona robi
  `POST /upload` z małym plikiem, potem `POST /workflow/init {work_dir:"~", t1_path:<upload>}`,
  a na końcu `GET /file/nifti?path=~/.ssh/id_rsa` i dostaje odpowiedź, bo CORS na to pozwala.
  Atak jest lokalny i wymaga zbiegu okoliczności, ale koszt naprawy to kilka linii.
- **Poprawka:**
  1. Lista `allow_origins` tylko z własnym originem (`http://127.0.0.1:<port>`), originem
     Electrobun (`views://`) i dev-originem Vite (`http://localhost:5173`,
     `http://127.0.0.1:5173`). W AppImage UI i API mają ten sam origin, więc CORS w ogóle
     nie jest tam potrzebny.
  2. W `_path_allowed` zamienić `startswith` na `resolved.is_relative_to(Path(root))`.
  3. `workflow/init`: odrzucać `work_dir` równy `$HOME`, `/` albo katalogowi nadrzędnemu
     wobec `$HOME`.

### CR-2 · Dwie różne implementacje mapy seed→voxel, jedna z niepoprawną statystyką · P0 · S–M
- Visualize → `FunctionalConnectivityPanel.tsx:115` → `POST /analysis/seed-correlation`
  (`voxel_analysis.py:60-120`):
  - seed to **jeden voxel**,
  - etykieta w UI to „**F-map**”, choć mapa przechowuje r (−1…+1),
  - „Peak F = r²(n−2)/(1−r²)” liczone z surowej liczby wolumenów, z opisem „Bigger = less
    likely to be chance” (`FunctionalConnectivityPanel.tsx:386`). Po band-passie i regresji
    efektywna liczba stopni swobody jest dużo mniejsza, więc ta statystyka jest zawyżona.
- Wizard → `PipelineReport.tsx:58` → `POST /analysis/seed-map` (`pipelines/seed_map.py`):
  seed to sfera w MNI mm, N_eff liczone metodą Bartletta, p<0.001 i FDR. To jest poprawne.
- **Skutek:** te same dane dają w dwóch miejscach aplikacji dwie różne „prawdy”. To łamie
  zasadę „Educational honesty” z CLAUDE.md §2 i bezpośrednio dotyczy rycin w pracy.
- **Poprawka:** panel w Visualize przełączyć na `/analysis/seed-map` (z promieniem i
  współrzędnymi MNI), usunąć „Peak F” i zmienić nazwę na „Seed correlation map (Pearson r)”.
  `/analysis/seed-correlation` może zostać do testów, ale UI nie powinien go używać.

### CR-3 · Komunikaty każą otworzyć terminal, a w paczce terminala nie ma · P0 · S
Teksty widoczne dla użytkownika z poleceniami, które w AppImage nie istnieją albo nie działają:

| Miejsce | Tekst |
|---|---|
| `services/api.ts:115` | „Check that the Python backend is running: **cd backend && python3 server.py**” |
| `visualization/BrainViewer3D.tsx:292` | „Start it with: **cd backend && python3 server.py**” |
| `denoising/DenoisingPage.tsx:407` | `./run_backend.sh` |
| `edu3d/Edu3DBrainPage.tsx:75` | „(./run_backend.sh on port 8645)” |
| `preprocessing/PreprocessingPage.tsx:451,558`, `services/workflowApi.ts:220` | „Restart Niarb with **./niarb**” |
| `App.tsx:63` | „Python backend not detected. Start the backend server…” |
| `packaging/electron/main.js:88` | „Start the AppImage **from a terminal** to see why.” |

**Poprawka:** jedna stała `ENGINE_DOWN_MESSAGE` w `services/`, np. „Niarb's analysis engine
is not responding. Close Niarb and open it again. If it keeps happening, the log is in
~/.niarb/logs/appimage.log.” Ekran błędu Electrona powinien pokazywać ścieżkę do logu
i przycisk „Open log folder” (`shell.openPath`).

### CR-4 · Obsługa DICOM jest deklarowana, ale nie istnieje · P0 · S
- `UploadPage.tsx:318,475,496` obiecuje „DICOM (.dcm)”, a `api/files.py:38` tylko ustawia
  `format="dicom"`.
- `pydicom` nie jest zainstalowany i nigdzie nie ma konwersji DICOM→NIfTI. Plik `.dcm` dojdzie
  do nibabel i wywali się dalej, z mylącym błędem.
- **Poprawka:** usunąć `.dcm/.dicom` z `accept` i z copy. Dodać wskazówkę: „DICOM? Convert
  it to NIfTI first with dcm2niix (one command), then load the .nii.gz.” To uczciwe i
  mieści się w zakresie pracy.

### CR-5 · Export działa na modelu danych z ery ML i na pamięci RAM · P0 · M
- `ExportPage.tsx` eksportuje `analysisResults`, czyli wyniki `/analysis/run` trzymane
  w słowniku `tasks` w RAM backendu (`api/export.py:12`). Restart silnika = nic do
  eksportu.
- Teksty dalej opisują produkt ML: „confusion matrix, ROC curve, feature importance”
  (`:54,105`), „% accuracy” (`:306`), „who to share with” (`:232`).
- Wyniki wizarda i całego notebooka (`/session/*`) **nie trafiają do Exportu**. Ostatni etap
  workflow z CLAUDE.md §4.5 („Export the results overview (HTML)”) faktycznie nie działa
  dla tego, co robi aplikacja.
- **Poprawka w zakresie pracy:** Export = „HTML report z sesji”. Backend ma już
  `session.py`, który renderuje `.md`/`.ipynb`. Wystarczy `/session/report.html` (markdown →
  HTML, obrazki QC wklejone jako base64, styl inline, w pełni offline) plus przycisk w
  Notebooku. PDF: „Print to PDF” z okna. Konkretną propozycję opisuje
  `design_review.md` §3.6.

---

## 3. Znaleziska P1

### CR-6 · PipelineBar nie wie o wizardzie ani o Denoisingu · P1 · S
- `services/pipeline.ts:21-27` ma 5 etapów **bez Denoisingu**, a Sidebar ma 6.
- `PipelineBar.tsx:29` liczy `preprocessingDone` z `preprocessingResults`, które wypełnia
  tylko klasyczna strona. Wizard ich nie aktualizuje (grep: zero zapisów w
  `components/wizard`), więc po przejściu całego wizarda „Preprocessing” nigdy nie dostaje ✓.
- Pasek co 5 s ściąga **całą** listę zdarzeń sesji (`api.sessionEvents()`), tylko po to, żeby
  sprawdzić `length > 0`.
- **Poprawka:** jedna lista `WORKFLOW_STAGES` używana przez Sidebar i PipelineBar. Status
  Preprocessing/Denoising brać z `view.steps` manifestu (np. „7/10”). Zamiast pełnej listy
  zdarzeń wystarczy endpoint z licznikiem albo `?limit=1`. Alternatywnie usunąć PipelineBar
  całkiem (`design_review.md` §2.1).

### CR-7 · WebSocket otwierany od nowa co 10 sekund, i to nieużywany · P1 · S
- `App.tsx:53` przy każdym udanym health-checku woła `api.connectWebSocket()`, a ta funkcja
  (`api.ts:144-150`) **zamyka istniejące gniazdo** i otwiera nowe.
- `api.onProgress()` nie ma ani jednego wywołującego, bo postęp jest pollowany HTTP. Cały kanał
  WS to martwy kod, który co 10 s zrywa połączenie.
- **Poprawka:** usunąć WS z frontendu i `/ws` z backendu. Alternatywa: łączyć tylko gdy
  `this.ws === null`.

### CR-8 · Start screen wizarda nadpisuje wybór użytkownika · P1 · S
- `StartScreen.tsx:46-53`: efekt „auto-pick” ustawia T1/BOLD, gdy wartość jest pusta. Ale
  pusta wartość to **także świadomy wybór „None — functional-only pipeline”**. Kiedy później
  zmieni się `candidates` (asynchronicznie dojdą sample, użytkownik doładuje plik), wybór
  „None” zostaje nadpisany. To łamie regułę z pamięci projektu: „nie zaznaczaj/odznaczaj
  niczego, co wybrał użytkownik”.
- `:39` rozpoznaje 4D po nazwie (`/bold|func|rest/i`), choć backend ma do tego
  `preprocessing_meta/detect.py`, który rozpoznaje modalność po wymiarach.
- Zapamiętane `wizard.start.t1/bold` mogą wskazywać plik, którego już nie ma na liście. Wtedy
  żaden radio nie jest zaznaczony, a `init` dostaje nieaktualną ścieżkę.
- **Poprawka:** osobna wartość „none” (np. `'__none__'`) dla świadomego wyboru. Auto-pick tylko
  przy `undefined`, czyli gdy użytkownik niczego jeszcze nie wybrał. Modalność brać z
  `/file/info`. Nieaktualną ścieżkę wyczyścić po załadowaniu listy kandydatów.

### CR-9 · Trzy niezależne „katalogi wyjściowe” · P1 · S–M
- `DATA_DIR = ~/niarb-output` (`api/core.py:101`) zawiera `uploads/`, `preprocessed/`,
  `plots/`, `sessions/` i `recent_pipelines.json`.
- Wizard domyślnie używa `~/niarb-pipelines/sub-01` (`StartScreen.tsx:27`) i kopiuje
  oryginały do `input/`.
- Upload z przeglądarki **kopiuje cały plik przez HTTP** do `uploads/`
  (`api/files.py:32-34`, `await file.read()`, czyli cały plik w RAM). Jeden BOLD może więc
  leżeć na dysku 3 razy: oryginał, uploads i input.
- Notebook (sesja) jest globalny i niepowiązany z working folderem. Po „Start a new pipeline”
  wpisy dwóch pipeline'ów mieszają się w jednym notebooku.
- **Poprawka w zakresie pracy:**
  - domyślny working folder wizarda pod `$NIARB_DATA_DIR/pipelines/<sub>`,
  - przy „Start a new pipeline” proponować zarchiwizowanie sesji (`/session/reset` już
    archiwizuje),
  - przy każdym ukończonym kroku dopisywać `notebook.ipynb`/`report.html` do
    `<work_dir>/` (snapshot), żeby folder pipeline'u był kompletnym, przenośnym artefaktem.

### CR-10 · `fetchWithTimeout` ponawia także POST-y · P1 · S
`api.ts:84-108`: po błędzie sieci zapytanie jest powtarzane (`retries` domyślnie 1) bez
względu na metodę. Przy chwilowym zerwaniu połączenia `POST /preprocessing/run` albo
`/workflow/run` może się wykonać dwa razy. Dla wizarda backend ma blokadę 409, dla klasycznego
preprocessingu nie ma. **Poprawka:** ponawiać tylko `GET`.

### CR-11 · Ciche `except: pass` w ścieżce reprodukowalności · P1 · S
- `workflow/runner.py:355,418` (`_record_to_notebook`, `record_event`) połykają wyjątki
  z `# pragma: no cover`. Jeśli zapis do notebooka się nie uda, krok jest „done”, a
  w notebooku nie ma po nim śladu. To łamie CLAUDE.md §2.3.
- W `api/`, `pipelines/`, `workflow/` i `qc/` jest 12 bloków `except Exception: pass`.
- **Poprawka:** minimum to `logger.exception(...)`. Dla zapisu do notebooka dodatkowo flaga
  `notebook_write_failed` w rekordzie kroku, żeby UI mógł to pokazać.

### CR-12 · Pamięć przy mapach korelacji · P1 · S
`voxel_analysis.py:69-70` robi `data.reshape(-1, nt).astype(np.float64)`, a potem
`flat_c = flat - mean`. Dla BOLD w MNI 2 mm (91×109×91×200) to ~2×1,4 GB plus oryginał.
`_analysis_semaphore = Semaphore(2)` (`api/core.py:114`) pozwala odpalić dwa takie zadania
naraz. Na laptopie studenta z 8 GB kończy się to OOM-killerem, a użytkownik widzi tylko
„engine not responding”. **Poprawka:** `float32`, maskowanie przed reshape (tylko voxele
mózgu) i `Semaphore(1)` dla ciężkich zadań.

### CR-13 · Słownik `tasks` rośnie bez końca · P1 · S
`api/core.py:111`: każdy run zostaje w RAM razem z `record` i metrykami. Przy długiej sesji
to powolny wyciek pamięci. **Poprawka:** usuwać zakończone zadania starsze niż np. 1 h
albo trzymać maksymalnie N ostatnich.

### CR-14 · 17 błędów `tsc` · P1 · S
- 12 z nich to `icon: React.ComponentType<{size?: number}>`. Rozwiązanie: typ `LucideIcon`
  z `lucide-react`.
- `niftiLoader.ts:18`: zwracać `ArrayBuffer` przez `.slice().buffer`.
- `app.test.ts:206`: krotka zamiast spreada.
- Błędy w `electrobun` wyłączyć przez `skipLibCheck` albo `exclude`.
- Następnie dodać `tsc --noEmit` do `npm test` (albo `build`), żeby regresje typów
  zatrzymywały build.

---

## 4. Znaleziska P2 (porządki)

| ID | Gdzie | Co |
|---|---|---|
| CR-15 | `WizardShell.tsx:62-69` | Efekt uboczny (`setTimeout` + `saveParams`) **wewnątrz** updatera `setDrafts`. W StrictMode updater wykona się dwa razy. Dziś ratuje to `clearTimeout`, ale to anty-wzorzec. Lepiej liczyć `next` poza updaterem albo użyć `useEffect` na `drafts`. Brakuje też czyszczenia timerów przy unmount. |
| CR-16 | `api/workflow.py` + `runner.py:311-324` | Manifest robi read-modify-write z dwóch wątków: event loop (`/params`, `/attest`) i wątek kroku. Zapis jest atomowy (`os.replace`), ale „last writer wins”. Jeśli użytkownik zapisze parametry dokładnie w chwili, gdy krok kończy pracę, zmiana przepadnie. Wystarczy `threading.Lock` per `work_dir` w `MF.save/load`. |
| CR-17 | rozmiary plików | `qc/steps.py` 1685 linii, `pipelines/denoising.py` 1191, `api/analysis.py` 842, `api.ts` 1046, `DenoisingPage.tsx` 916, `PreprocessingPage.tsx` 850. Według CLAUDE.md §7 to sygnał do podziału. Klasyczne strony to teraz tryb „Classic / batch”. Proponuję je **zamrozić** (bez nowych funkcji) zamiast refaktoryzować, a podzielić tylko `qc/steps.py` (per krok). |
| CR-18 | `backend/requirements.txt` | Do paczki trafia `pytest`. Komentarz odwołuje się do skasowanego `classification.py`/torch. Dla runtime bez sensu jest też `requests` (sprawdzić, czy coś go jeszcze używa). Rozdzielić `requirements.txt` i `requirements-dev.txt`. |
| CR-19 | `UploadPage.tsx:398,411` | Spinner `border-accent border-t-accent` nie kręci się wizualnie. Pasek postępu ma gradient `#6366f1→#ec4899`, którego nie ma w tokenach (z DESIGN-PROPOSALS, wciąż otwarte). |
| CR-20 | `UploadPage.tsx:511`, `NotebookPage.tsx:47` | Natywne `window.confirm()` mimo istniejącego `ConfirmDialog`. W Electronie wygląda to obco. |
| CR-21 | 37× `text-white` na tle `bg-accent` vs 8× `text-on-accent` | Token `on-accent` już istnieje, ale używa go tylko wizard. Kontrast białego na `#2bb6a3` (dark) to 2.5:1. |
| CR-22 | `index.css` | Brak globalnego `:focus-visible`. Fokus z klawiatury widać tylko w wizardzie. |
| CR-23 | `api/system.py:64-92` | `/health` przy każdym wywołaniu importuje `nipype` i `torch` (`try/except`). Jest szybkie, bo moduły nie istnieją, ale to martwy kod (patrz §1). |

---

## 5. Pakowanie: jeden plik `.AppImage` albo `.deb`, uruchamiany bez terminala

### 5.1 Co już jest (i działa dobrze)
`scripts/build_appimage.sh` składa **samowystarczalny** AppImage: relokowalny CPython 3.10,
site-packages z `.venv`, `backend/`, zbudowane `dist/` jako `ui/` i Electron jako okno.
`AppRun` startuje backend na wolnym porcie loopback, czeka na `/health` i otwiera okno.
Zamknięcie okna zatrzymuje backend. Runtime to **static type2-runtime**
(`--appimage-version` → `AppImage/type2-runtime@75849dc`), więc **nie potrzebuje libfuse2**,
a jedynie `fusermount3`, który Ubuntu 22.04/24.04 ma domyślnie.
To znaczy, że 90% pracy jest zrobione. Brakuje wykończenia pierwszego uruchomienia.

### 5.2 Co dziś blokuje „podwójne kliknięcie i działa”

| # | Problem | Efekt dla użytkownika | Poprawka |
|---|---|---|---|
| PK-1 | Plik pobrany z sieci/pendrive'a **nie ma bitu `+x`** | Podwójne kliknięcie w Nautilusie nic nie robi albo otwiera menedżer archiwów | Dla AppImage: instrukcja w README („Right-click → Properties → Allow executing as program”). Prawdziwe rozwiązanie to `.deb` (5.3). |
| PK-2 | Przez 5–30 s po kliknięciu **nic się nie pokazuje**: AppRun czeka na backend (importy nilearn/scipy ~2 s, pierwszy start z squashfs dłużej), a okno Electrona startuje dopiero potem | Użytkownik klika drugi raz i odpalają się **dwie instancje**, które dzielą `~/niarb-output` i mylą sesję (znana pułapka z pamięci projektu) | Odwrócić kolejność: Electron startuje **od razu** z lokalnym splashem (`data:` HTML z logo i „Starting Niarb's analysis engine…”), a potem ładuje URL backendu, gdy `/health` odpowie. Do tego blokada pojedynczej instancji: `flock` na `~/.niarb/instance.lock` w AppRun. Druga instancja tylko pokazuje komunikat albo aktywuje okno pierwszej. |
| PK-3 | Gdy backend nie wstanie, AppRun robi `exit 1` z komunikatem **na stdout** | Uruchomione z menu: nic się nie dzieje, zero informacji | Przy błędzie startu i tak otworzyć okno Electrona z ekranem błędu: ostatnie 30 linii logu, ścieżka logu i „Open log folder” (CR-3). |
| PK-4 | AppImage nie dodaje się do menu aplikacji | Po pierwszym uruchomieniu trzeba szukać pliku w Pobranych | Przy pierwszym uruchomieniu zaproponować w oknie „Add Niarb to the applications menu” (zapis `.desktop` do `~/.local/share/applications` i ikony do `~/.local/share/icons`, tak jak robi to już `./niarb --install`). Alternatywa: polecić Gear Lever / AppImageLauncher. |
| PK-5 | `--no-sandbox` | Działa, ale to obejście | Przy `.deb` można ustawić `chrome-sandbox` jako setuid w `postinst` i sandbox zostaje włączony. |
| PK-6 | Paczka jest nieaktualna i ma 306 MB | Demo pokaże stary UI bez wizarda | Przebudować. Wyciąć `pytest`, testy w site-packages (`*/tests/`), `*.pyi` i dane matplotlib, których nie używamy (np. `mpl-data/sample_data`). Realnie da się zejść o 20–40 MB. Nie jest to krytyczne. |

### 5.3 Rekomendacja: zbudować **oba** formaty z tego samego AppDir
To mała zmiana: nowy skrypt `scripts/build_deb.sh` (~60 linii), który używa katalogu
`build/appimage/AppDir` już złożonego przez `build_appimage.sh`.

```
niarb_1.0.0_amd64.deb
├── /opt/niarb/                 ← zawartość AppDir/usr/lib/* (python, electron, niarb/)
├── /usr/bin/niarb              ← AppRun bez części AppImage-specyficznej
├── /usr/share/applications/niarb.desktop   (Exec=/usr/bin/niarb, Terminal=false)
├── /usr/share/icons/hicolor/256x256/apps/niarb.png
└── DEBIAN/control              (Package, Version, Architecture: amd64,
                                 Depends: libgtk-3-0, libnss3, libasound2 | libasound2t64,
                                 libxss1, libgbm1 — biblioteki, których wymaga Electron)
    DEBIAN/postinst             (chmod 4755 /opt/niarb/electron/chrome-sandbox)
```
Budowanie: `dpkg-deb --build --root-owner-group pkgroot dist/niarb_1.0.0_amd64.deb`.

**Dlaczego `.deb` jest lepszy dla studentów na Ubuntu:**
- podwójne kliknięcie otwiera App Center z przyciskiem „Install”; w Ubuntu 24.04 ta funkcja
  wróciła w aktualizacji App Center
  ([linuxiac](https://linuxiac.com/ubuntu-24-04-finally-fixed-an-annoying-app-center-issue/),
  [ubuntu-mate.community](https://ubuntu-mate.community/t/ubuntu-24-04-lts-users-can-finally-install-locally-downloaded-deb-files-via-the-app-center-heres-how-to-apply-the-needed-update/28012)),
- nie trzeba ustawiać `+x` ani mieć FUSE, wpis w menu pojawia się sam i można włączyć
  sandbox Chromium,
- odinstalowanie przez App Center.

**Dlaczego zostawić też AppImage:** działa bez uprawnień administratora (sala komputerowa na
uczelni) i na innych dystrybucjach. Recent AppImages nie wymagają już libfuse2, ale starsze
tak ([docs.appimage.org — FUSE](https://docs.appimage.org/user-guide/troubleshooting/fuse.html)).
Nasz runtime jest nowy, więc ten problem nas nie dotyczy.

**Do pracy (rozdział o wdrożeniu):** „Niarb is distributed as a single file in two forms: a
`.deb` package for Ubuntu (double-click → Install) and a portable AppImage for machines
without administrator rights. Both contain the Python interpreter, all libraries, atlases
and sample data; no network access is needed at any point.”

### 5.4 Test akceptacyjny „bez terminala” (do zrobienia ręcznie przed obroną)
1. Czysta maszyna wirtualna Ubuntu 24.04 (i 22.04), **bez** Pythona/venv/FSL.
2. Skopiować `.deb` z pendrive'a i kliknąć dwukrotnie → Install → otworzyć Niarb z menu.
3. Okno ze splashem pojawia się w ciągu < 2 s, a UI w < 30 s.
4. Wyłączyć sieć i przejść: Setup → sample → wizard S0–S4, F0–F4, D1–D4 → report → Export HTML.
5. Zamknąć okno i sprawdzić, że `ps aux | grep server.py` jest puste.
6. Kliknąć ikonę dwa razy szybko: ma powstać jedna instancja.

---

## 6. Wynik testów backendu

`pytest backend/tests` (bez e2e `NIARB_E2E`): **291 passed, 1 skipped, 240 warnings, 5 min 08 s.**
Stan zgodny z baseline'em z notatek projektu.

Jedno ostrzeżenie zasługuje na osobny punkt:

### CR-24 · Atlas po resamplingu do danych traci większość regionów, a UI o tym nie mówi · P1 · S
`nilearn` ostrzega: „After resampling the label image to the data image, the following labels
were removed: {1, 3, 5, … 116}. Label image only contains 23 labels.” Przy AAL (116 regionów)
na danych w niskiej rozdzielczości macierz łączności z regionów atlasu ma w rzeczywistości
23 regiony. Użytkownik dostaje mniejszą macierz bez wyjaśnienia, dlaczego. To ostrzeżenie
trafia tylko do logu.

**Poprawka:** w `/analysis/atlas-connectivity` policzyć regiony przed i po resamplingu i
zwrócić `dropped_labels`. W UI pokazać „23 of 116 regions survive at 4 mm voxels — small
regions vanish. Use a coarser atlas (Yeo-7/17, Harvard-Oxford) for low-resolution data.”
Zapisać to też w notebooku. Ostrzeżenia pytest dobrze by było przejrzeć raz w całości,
bo 240 to dużo szumu, który może zasłaniać ostrzeżenia ważne.
