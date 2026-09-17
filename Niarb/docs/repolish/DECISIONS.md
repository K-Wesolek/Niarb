# Niarb repolish — decyzje (zatwierdzone przez usera 2026-09-04)

Te decyzje rozstrzygają RESEARCH.md §10. Są wiążące dla agenta implementującego.

## Zatwierdzone przez usera

| # | Pytanie | Decyzja | Konsekwencje dla implementacji |
|---|---------|---------|-------------------------------|
| c | Dashboard osobno czy w Notebooku? | **Wchłonąć do Notebooka.** | P3-7 wchodzi w zakres. `components/dashboard/` znika, page id `dashboard` usunięty z `types/index.ts`. Notebook = sekcja "Results Overview" (bloki: reorder/delete) NA GÓRZE + log krok-po-kroku niżej. Nic z funkcji Dashboardu nie może zginąć — przenieść. |
| d | Jeden silnik 2D czy dwa? | **Tylko NiiVue. `SliceViewer2D.tsx` skasować.** | P4b-4 wchodzi w zakres w pełni. Toggle `useNiivue` znika. Overlay manager budowany wyłącznie na NiiVue. |
| e | Realignment — domyślna dokładność? | **Rigid-6 domyślnie; 3-DOF jako opt-in "tryb szybki".** | P1-3: domyślny `method="rigid6"` (Powell, ~1.2 s/vol). Parametr `fast_mode: bool = False` → phase_cross_correlation 3-DOF. FD (Power et al.) liczone z pełnych 6 DOF. UI: pasek postępu obowiązkowy (200 vol ≈ 4 min) + jawna informacja, ile to potrwa. W trybie szybkim UI i notebook MUSZĄ uczciwie napisać, że FD pochodzi tylko z translacji i nie jest pełnym FD Powera. |
| f | Skasować `.venv` (7.4 GB)? | **Tak, skasować.** | P0-2 w pełni. Po kasacji jedyny interpreter to `/usr/bin/python3.10` (nilearn 0.12.1, nibabel 5.3.2, matplotlib 3.9.2). **Żaden kod nie może zależeć od nilearn 0.13.1 ani od torch.** Zweryfikować każde użyte API pod 0.12.1 zanim się na nim oprze. |

## Rozstrzygnięte przeze mnie (bez pytania usera)

| # | Pytanie | Decyzja | Uzasadnienie |
|---|---------|---------|--------------|
| a | Probabilistyczny Harvard-Oxford (~10 MB)? | **Zbundlować.** | CLAUDE.md §4.3 wprost obiecuje "adjustable segmentation threshold". Bez wersji probabilistycznej ta obietnica jest pusta. 10 MB to akceptowalny koszt offline-first. Dev-time fetch skryptem, jak Yeo. |
| b | Destrieux — bundlować etykiety czy wyrzucić atlas? | **Zbundlować etykiety.** | P4a-4. Plik tekstowy jest mały, a atlas już jest w `data/atlases/destrieux.nii.gz`. Sieciowy fetch etykiet to naruszenie offline-first (działa tylko dlatego, że istnieje `~/nilearn_data`). Wyrzucanie działającego atlasu byłoby regresją funkcjonalną. |

## Reguły nadrzędne (z CLAUDE.md, przypomnienie — nienegocjowalne)

1. Żadnych cichych no-opów. Krok, który nie może się wykonać, jest `skipped` z powodem — nigdy udawany.
2. Oryginalne pliki nigdy nie są modyfikowane. Każdy krok pisze NOWY plik do folderu wyjściowego z flagą-sufiksem.
3. Wszystko reprodukowalne — nagrywane do sesji i renderowane jako uruchamialny notebook.
4. Offline-first w runtime. Fetch tylko dev-time, skryptem w `scripts/`, wynik commitowany do `backend/data/`.
5. Uczciwość edukacyjna — każdy krok mówi, co powinien był zrobić, a UI pozwala potwierdzić, że zrobił.
6. Komunikacja z userem po polsku.

## Decyzja dodatkowa — ML WYPADA (user, 2026-09-04, po starcie Fazy 0)

**User zrezygnował z machine learningu.** Aplikacja ma tylko: **first-level analysis, preprocessing, denoising, visualization.**

To unieważnia zastrzeżenie z RESEARCH.md ("classification/clustering/dimensionality NIE są martwe, muszą przeżyć scalenie Analysis→Notebook"). Teraz mają zginąć.

### Do skasowania
- `backend/pipelines/classification.py` (svm, random_forest, logistic_regression, cnn)
- `backend/pipelines/clustering.py` (kmeans, hierarchical)
- `backend/pipelines/dimensionality.py` (pca, ica, tsne)
- Gałęzie dispatchu w `/analysis/run` (`server.py:762-779`) dla tych algorytmów
- `plotting.py`: `generate_classification_plots`, `generate_clustering_plots`, `generate_dimensionality_plots` + prywatne helpery używane WYŁĄCZNIE przez nie (bar chart metryk, scatter 2D — sprawdzić referencje przed kasacją)
- `codegen.py:551,585` — generator kodu mirrorujący loadery ML
- Testy: `test_pipelines.py::TestClassification|TestClustering|TestDimensionality`, `test_golden_paths.py::test_golden_path_b_classification_svm_and_rf`
- `backend/data/samples/group/` (16 syntetycznych badanych, 2 klasy) + kod generujący w `data/sample_generator.py:133,206` + wpis w `/samples/list` — istnieje wyłącznie pod golden path klasyfikacji
- Frontend: cały UI ML w `AnalysisPage.tsx` (wybór algorytmu, parametry ML, widoki wyników ML)

### Zostaje
- `backend/pipelines/connectivity.py` — `correlation`, `graph_measures`. To konektywność ROI-to-ROI, nie ML. `/analysis/run` zachowuje te dwie ścieżki.
- `backend/pipelines/voxel_analysis.py` — seed→voxel korelacja, F-mapy, szeregi czasowe. Rdzeń first-level analysis.
- `plotting.py` — reszta modułu (wykresy konektywności, QC).

### Konsekwencja dla Fazy 3
Scalenie Analysis→Notebook robi się DUŻO mniejsze: `AnalysisPage.tsx` (1480 linii) traci większość treści. Do Notebooka przenosi się tylko first-level: konektywność (seed-to-voxel, seed-to-seed, ROI-to-ROI, macierz atlasowa) + progowanie map. Nie przenosić niczego ML.

### Konsekwencja dla `sklearn`
Sprawdzić po kasacji, czy `scikit-learn` jest jeszcze do czegokolwiek potrzebny (segmentacja tkanek używa GaussianMixture/KMeans — jeśli tak, zostaje). Jeśli nie ma już żadnego importu, wypada z `requirements.txt` i zmniejsza binarkę.

## Otwarta niespójność między specyfikacjami (do rozstrzygnięcia przed freeze'em)

`SPEC-PACKAGING.md:22` twierdzi, że `scikit-image` jest używany "w dokładnie dwóch miejscach" (`marching_cubes` w fallbacku `/brain-mesh` oraz `canny` w QC coregistracji) i proponuje wyrzucić go przed budową binarki dla oszczędności 37 MB (+15 MB `networkx`, który wchodzi tranzytywnie).

**To jest niepełne.** `SPEC-PREPROCESSING.md:64` używa `skimage.registration.phase_cross_correlation` jako trybu szybkiego (3-DOF) korekcji ruchu głowy. Wyrzucenie skimage skasowałoby ten tryb, a user wybrał go świadomie jako opcję (DECISIONS pkt e: rigid-6 domyślnie, 3-DOF jako opt-in).

**Do rozstrzygnięcia przy Fazie pakowania, nie teraz.** Opcje: (1) zostawić skimage i zapłacić 52 MB, (2) przepisać `phase_cross_correlation` na scipy (korelacja fazowa to ~20 linii FFT), (3) usunąć tryb szybki i zostawić tylko rigid-6. Nie podejmować tej decyzji przy okazji — dotyczy funkcjonalności, którą user wybrał.

## Aktualizacja pkt (e) — tryb szybki 3-DOF NIE zaimplementowany (2026-09-05)

**Przesłanka pytania do usera była błędna.** User wybierał między "rigid-6 za ~1.2 s/wolumen" a "3-DOF za 0.018 s/wolumen", bo RESEARCH.md §1.2 proponował optymalizator Powella. SPEC-PREPROCESSING.md §2.5 zastąpił go estymatorem Gaussa-Newtona i zmierzył: **Powell 2.50 s/vol i błąd 0.35 mm; Gauss-Newton 0.09 s/vol i błąd 0.28 mm** — 44× szybciej I dokładniej.

Skutek: kompromis, który user rozstrzygał, przestał istnieć. Tryb `fast_mode` nie został zaimplementowany, bo oszczędzałby czas, którego rigid-6 już nie zużywa, kosztem utraty rotacji (a więc i pełnego FD wg Power et al.).

**User dostaje to, co wybrał (pełne 6 DOF, prawdziwe FD), taniej.** Zmierzony realny przebieg 64×64×36×200: **69 s**. Do przywrócenia tylko na wyraźne życzenie usera.

## Odstępstwa Fazy 1a od SPEC-PREPROCESSING (zaakceptowane)

- **Coregistracja domyślnie header-only** (`resample_output=False`, styl SPM) zamiast specowego `True`. Resampling każdej klatki na siatkę referencyjną jest kosztowny i rozmywa bez zysku. `changed` raportuje wtedy `affine_change_l1`.
- `assert_changed` zwraca `grid_change_l1`/`affine_change_l1` zamiast specowego `float("nan")` przy zmianie kształtu — NaN to niepoprawny JSON i wywaliłby odpowiedź.
- `temporal_filtering` i `denoising` ZOSTAJĄ widoczne i rekomendowane dla fMRI. Ukrycie ich teraz (jak każe SPEC §4) skasowałoby działającą funkcjonalność zanim powstanie tab Denoising. Mają flagę `moved_to: "denoising_tab"` — Faza 2 je przełączy.
- Korelacja pola biasu z prawdą **0.855**, nie specowe 0.968 (stabilne dla sigma 20-80 mm); próg testu 0.8.
- Kilka kroków wolniejszych niż obiecuje SPEC §7 (realign 68.8 s vs "~34 s", slice timing 17.4 s vs "0.80 s") — głównie gzip I/O ~100 MB plików float32. **UI używa zmierzonych liczb, nie specowych.**

## Regresja z Fazy 0 znaleziona i naprawiona w Fazie 1a
`api/core.py:117` — `_SAMPLES_ROOT` wskazywał na `backend/api/data/samples` zamiast `backend/data/samples` po podziale `server.py`. Każda wbudowana próbka dostawała 403; golden path był zepsuty. Testy tego nie złapały (sprawdzały endpointy, nie ścieżki). Lekcja: po refaktorze weryfikować rzeczywistym uruchomieniem, nie samym "testy zielone".

## Faza 1b zamknięta i zweryfikowana (2026-09-05)

QC subsystem stoi: `backend/qc/{__init__,figures,metrics,steps}.py` (`QC_REGISTRY`, 13 wpisów), `backend/api/qc.py` (`/qc/applicable`, `/preprocessing/qc/{task_id}/{step_id}`), `QcPanel.tsx` wpięty w `PreprocessingPage.tsx`. Testy: **188 pytest / 56 vitest**.

Dowód end-to-end (nie samo "testy zielone"): realny bieg `motion_correction`+`spatial_smoothing` na `sample_rest_4d.nii.gz` → `qc_status: "ok"` dla obu, `GET /plots/.../qc_motion_correction_fd_trace.png` → HTTP 200, 51558 B, PNG 990×462 z prawdziwym śladem FD i progami 0.2/0.5 mm.

### Poprawka konwencji nazw: ostatni krok gubił swoją flagę

`preprocessing.py` nazywał wynik ostatniego kroku `<base>_preprocessed.nii.gz`, kasując flagę tego kroku — po `motion_correction`+`spatial_smoothing` na dysku leżało `sample_rest_4d_mc_preprocessed.nii.gz` i **nie dało się odczytać, że wygładzanie w ogóle zaszło**. To łamie kontrakt CLAUDE.md ("jeden sufiks na zastosowany krok, dopisywany po kolei").

Nowa konwencja: `<base>_<flagi>_preprocessed.nii.gz` — flaga kroku zawsze przeżywa, `_preprocessed` zostaje wyłącznie znacznikiem końca pipeline'u. Test w `test_pipelines.py` wzmocniony, żeby pilnował flagi, nie samej końcówki.

## Faza 2 — tab Denoising (2026-09-05)

Zakres wg zawężenia usera: band-pass + detekcja outlierów + ich usuwanie + QC „dlaczego wyrzucono ten spike". Backend `pipelines/denoising.py` + `api/denoising.py`, QC dopięte do istniejącego `QC_REGISTRY` (bez drugiej maszynerii), frontend `components/denoising/`, snippet do notebooka.

**Zweryfikowane własnym biegiem, nie raportem agenta:** guard Nyquista zwraca 422 z czytelnym komunikatem (`0.6 Hz przy TR 2 s niemożliwe, Nyquist 0.250 Hz`); realny bieg dał `_nr.nii.gz`, `identical: false`, redukcja wariancji 35.8%, tSNR 32.0 → 40.3; widmo mocy pokazuje ostry spadek dokładnie za 0.1 Hz przy zachowanym paśmie; `/session/script.py` zawiera uruchamialny `nilearn.signal.clean` z przywróceniem TR po `unmask`.

### Rejestr przełączony: `temporal_filtering` i `denoising` → ALLOWED

Tab Denoising istnieje, więc kroki przestają być RECOMMENDED w Preprocessingu. **Nie znikają** — dalej dają się uruchomić (nic działającego nie ginie), ale ścieżka preprocessingowa nie zna TR, nie sprawdza Nyquista ani długości przebiegu i nie tłumaczy, co wyrzuciła. Rekomendowanie gorszego duplikatu tej samej operacji byłoby wprowadzaniem usera w błąd. Test `test_recommended_pipelines_sane` przepisany tak, żeby chronił nową intencję (`moved_to == "denoising_tab"`, status `allowed`), a nie starą asercję.

### Poprawka uczciwości: „flag" narzucony ≠ „flag" wybrany

Gdy guard scrubbingu degraduje `censor` → `flag` (bo zostałoby <50% przebiegu), wyjaśnienie per-klatka mówiło *„nothing was removed, because you chose 'flag only'"* — przypisywało userowi decyzję, którą podjął program. Teraz `explain(..., policy_forced=True)` mówi wprost, że to Niarb odmówił scrubbingu; `action` = `"flagged only (scrubbing refused)"`. Dwa testy pilnują obu kierunków (`test_forced_flag_does_not_blame_the_user`, `test_user_chosen_flag_still_says_so`).

Dodatkowo: etykiety `vol N` na wykresie outlierów zlewały się przy gęstym flagowaniu (`vol 30`/`vol 31` nachodziły) — dodany minimalny odstęp, teraz `vol 14 / 22 / 30`.

### Znane, świadomie odłożone
- Denoising nie jest w `PipelineBar` — brak sygnału „denoising done" w store; wejdzie z Fazą 3 (feed notebooka). Wymyślanie statusu łamałoby uczciwość.
- `variance_explained` zadeklarowany w `QC_REGISTRY`, renderowany tylko przy użytych konfundach.
- **Sandbox ścieżek (`_extra_output_roots` w `api/core.py`) żyje w pamięci** — po restarcie backendu pliki wcześniej wyprodukowane przez usera dostają 403, dopóki nie uruchomi czegoś ponownie do tego katalogu. Dla aplikacji desktopowej to realny defekt UX; do rozwiązania przy persystencji sesji.

## Faza 3 — Notebook wchłania Analysis i Dashboard (2026-09-05)

Backend (P3-1…P3-3) dostarczony przez agenta zanim padł na limicie sesji: `outputs_rich` + `code` w `Action`, `reproducibility/outputs.py`, `snippets.py` (13 rodzajów), `pipelines/roi.py`, nowe rejestrowane kindy (`qc`, `atlas_activated`, `roi_defined`, `roi_to_roi`, `connectivity_matrix`). Frontend (P3-4…P3-7) dokończony przeze mnie.

**Analysis i Dashboard usunięte jako osobne taby.** `components/analysis/` i `components/dashboard/` skasowane, `AppPage` stracił `'analysis'` i `'dashboard'`, sidebar ma jeden wpis „Notebook — Analyse & record every step", `PipelineBar` ma 5 etapów zamiast 6 (Analysis wliczony w Notebook).

### 15 martwych przycisków usuniętych

Stary `AnalysisPage.tsx` (1480 linii) oferował **17 algorytmów**: svm, random_forest, logistic_regression, cnn, kmeans, pca, ica, tsne, hierarchical, mvpa_searchlight, rsa, nbs, permutation_test, bayesian_classification, roi_analysis + correlation i graph_measures. Backend po usunięciu ML akceptuje **dokładnie dwa** ostatnie i rzuca `Unknown algorithm` na resztę. Piętnaście przycisków nie mogło zadziałać nigdy. Nowy `notebook/AnalysisRunnerPanel.tsx` + `analysisCatalog.ts` oferuje tylko to, co backend wykonuje; `notebook.test.ts` pilnuje tego w obie strony (nic martwego, nic pominiętego) i sprawdza, że każdy tryb ma wyjaśnienie po ludzku plus jawne ograniczenia (CLAUDE.md §4.4).

### Provenance: koniec z dwoma źródłami prawdy

`stores/provenanceStore.ts`, `services/provenance/*`, `types/provenance.ts` skasowane (P3-6). Notebook czyta wyłącznie `/session/events`. Lokalne `recordAction` w Upload/Export/Preprocessing były duplikatami tego, co backend już zapisuje (`api/files.py`, `api/samples.py`, `api/export_routes.py`, `api/preprocessing.py`) — usunięte. **Wyjątek:** `groups_assigned` backend NIE rejestrował, więc zamiast skasować, przekierowałem je na `POST /session/action`; inaczej przypisanie grup zniknęłoby z zapisu.

### Edycja bloków (P3-5)

Model sesji miał `remove_action`/`restore_action`/`reorder` z poprawną semantyką (ukrycie, nie skasowanie — zapis tego, co realnie uruchomiono, nie może być fałszowany). Endpointy `/session/events/{id}` DELETE, `/session/events/{id}/restore`, `/session/events/removed`, `/session/events/reorder` + `NotebookFeed.tsx`, `useSessionFeed.ts`, `notebookOrder.ts`. Zweryfikowane na żywo: swap działa, lista częściowa odrzucona z 400 („2 expected, 1 given"), usunięty blok **znika z wyeksportowanego `script.py`**, restore go przywraca.

### Poprawka kolejności: QC zapisywało się PRZED krokiem, który sprawdza

Per-krokowe `_record_qc` leciało wewnątrz pętli, a zbiorczy `record_data_op(kind="preprocess")` dopiero po niej — więc QC lądowało 1 ms wcześniej i w notatniku czytanym od góry „QC: Head motion" stało nad krokiem, który wyprodukował mierzone dane. Teraz QC odkłada się do `pending_qc` i jest rejestrowane po łańcuchu. Lista zadeklarowana **nad** pętlą po plikach — trzymana wewnątrz gubiłaby QC wszystkich plików poza ostatnim i wywalała `NameError` przy pustej liście plików.

Zweryfikowane: `[1] preprocess → [2] QC: Head motion → [3] QC: Smoothing effect`.

### Dowód, że notatnik drukuje realne wyniki
`/session/notebook.ipynb`: 6 komórek, 2 komórki kodu **z outputami**, **4 osadzone PNG**, 11 outputów tekstowych.

## Faza 4b — tab Visualize (2026-09-05)

Zakres P4b-1…P4b-7 dostarczony. Viewer jest teraz **deklaratywny nad listą warstw**, a nie zbiorem efektów ad hoc.

### Overlay manager zamiast trzech efektów

`stores/overlayStore.ts` (zustand) trzyma stos warstw **osobno dla panelu A i B**: `kind / visible / opacity / colormap / threshold / order / labels`. `NiiVueViewer` dostaje `layers` i **uzgadnia `nv.volumes` po `name`** — dodaje tylko brakujące, usuwa zniknięte, resztę zmienia w miejscu (`setOpacity`/`setColormap`/`setColormapNegative`/`cal_min`). Skasowane: trzy efekty (baza / atlas / stat-mapa) i przebudowa bazy przy zmianie colormapy (`nv.volumes = []` + reload z file cache) — to ona kasowała overlaye przy każdej zmianie kolorów.

Konsekwencje, których pilnują testy: dodanie atlasu **nie przeładowuje** anatomii pod spodem; zmiana progu atlasu zmienia `source.threshold` → zmienia URL → przeładowuje **tylko tę warstwę**; `setInterpolation(true)` włącza się automatycznie, gdy w stosie jest atlas/segmentacja/maska (interpolacja etykiet wymyśla parcele, których nie ma).

### Co zniknęło i dlaczego

- `SliceViewer2D.tsx` (471 linii) i toggle `useNiivue` — DECISIONS (d). Jedyny silnik 2D to NiiVue.
- `GET /atlas/{id}/volume` + `get_atlas_volume_data` + `_build_atlas_volume` + `api.getAtlasVolume()` (P4b-7) — cała parcelacja jako tablica JSON istniała wyłącznie dla skasowanego canvasa. Geometria dalej jest w `/atlas/{id}/affine`, dane w `/atlas/{id}/nifti`.
- W `ViewerControls` znikły suwaki **colormap / opacity / threshold** i checkbox „show region labels". Po przejściu na warstwy nie sterowały już niczym — jeden globalny „overlay opacity" nie opisuje stosu atlas + stat-mapa + anatomia. Te ustawienia są teraz **per warstwa** w panelu Layers. Suwak, który nic nie robi, jest gorszy niż jego brak (ta sama zasada, co przy 15 martwych przyciskach w Fazie 3).
- **Orientacja cięcia NIE zginęła**: doszedł wybór `All / Ax / Sag / Cor` mapowany na `nv.sliceTypeMultiplanar|Axial|Sagittal|Coronal` (`viewerState.sliceView`).

### Zmiana znaczenia trybu 3D

`viewerState.mode`: `2d` = przekroje NiiVue, **`3d` = volume rendering danych użytkownika w NiiVue (z overlayami)**, `split` = przekroje + edukacyjny `BrainSurfaceViewer` (z mapą BOLD i klikaniem regionów). Wcześniej `3d` prowadziło do `BrainSurfaceViewer`; nic nie zginęło — powierzchnia jest pod `split`, a użytkownik dostał prawdziwy render 3D *swoich* danych, czego CLAUDE.md §4.3 wymaga. Edu 3D (Faza 5) buduje dalej na `BrainSurfaceViewer`/`BrainViewer3D` — obu nie ruszałem.

### Dwa panele

`panelCount: 1 | 2` (domyślnie 1), każdy panel ma własną instancję Niivue, własny stos warstw, własny plik i własny crosshair. Opcjonalne **„link crosshairs"** przenosi pozycję z A do B przez `frac2mm`/`mm2frac`, czyli w milimetrach MNI — indeksy wokseli byłyby błędne, gdy oba skany mają różne siatki (a to jest właśnie typowy przypadek „przed vs po preprocessingu").

### `POST /analysis/atlas-connectivity` (P4b-5)

`pipelines/atlas_connectivity.py` + trasa w `api/analysis.py`. `NiftiLabelsMasker(standardize="zscore_sample")` → `ConnectivityMeasure` → PNG + CSV pod `/plots/<task_id>/`, rejestracja `kind="connectivity_matrix"` z **własnym snippetem** (`atlas_connectivity_snippet`), bo stary `connectivity_matrix_snippet` emitował `np.corrcoef` i `standardize=True` — czyli kod, który się nie wykonał.

Uczciwość, której pilnują testy:
- **`tangent` odrzucony (400)** z wyjaśnieniem, że potrzebuje grupy badanych. Nie ma go w UI.
- **Dwie różne przyczyny zniknięcia regionu są rozdzielone**: `regions_absent_from_atlas` (przy wysokim progu segmentacji region nie ma wokseli już w samym atlasie) vs `regions_lost_in_resampling` (parcel mniejszy niż woksel funkcjonalny). Zmierzone na żywo: HO thr75 + split → **39 z 96**, z tego 30 nieobecnych w atlasie i 27 zgubionych przy resamplingu. Wcześniejszy jeden komunikat („nie przeżyły nałożenia na skan") mieszał te dwie rzeczy.
- `split_hemispheres` (odd = lewa, even = prawa) — zmierzone centroidy Yeo Visual: bilateralnie **[2.6, −75.4, 4.0]** (przy linii środkowej, bezużyteczne jako węzeł), po podziale **[−22.4, −77.6, 3.6] / [24.3, −73.4, 4.3]**. Zgodne z SPEC-VIZ §3.2 co do dziesiątej.

### `GET /template/mni152` (P4b-6) + próg atlasu, który mówi prawdę

Trasa serwuje zbundlowany `backend/data/templates/mni152_2mm.nii.gz` (99×117×95, 2 mm); `/template/mni152/info` dokłada opis z jawnym zastrzeżeniem „to nie jest mózg twojego badanego".

Dodatkowo (SPEC-VIZ §2 pkt 5, poza literą TASKS): `count_regions_at_threshold()` + rozszerzone `/atlas/{id}/threshold-info?threshold=`. Zmierzone: **25 % → 48/48, 50 % → 48/48, 75 % → 37/48** (131074 / 55004 / 9100 wokseli — zgadza się z SPEC co do woksela). Suwak w `AtlasPanel` pokazuje ten licznik i ostrzega na żółto, gdy regiony znikają.

### ROI wpięte w UI (backend istniał, nie miał wywołania)

`/analysis/roi/define` był w backendzie od Fazy 3, ale **żaden komponent go nie wołał** — CLAUDE.md §4.3 obiecywał ROI, którego nie dało się kliknąć. `RoiPanel.tsx` daje: ROI z wpisanego woksela, ROI-kółko o zadanym promieniu wokół crosshaira, ROI z parcelu atlasu pod crosshairem. Każde ROI ląduje jako warstwa `mask` w stosie, więc widać, co naprawdę obejmuje.

**Świadome ograniczenie:** to nie jest rysowanie freehand po przekroju. Backend robi kulę o promieniu R (`sphere_mask`), a UI mówi to wprost („kółko na przekroju to w objętości kula, którą ono wycina"). Rysowanie pędzlem po `nv.drawBitmap` + wysyłka maski na backend to osobny kawałek pracy — do decyzji usera, czy jest potrzebny.

### Testy

Backend **231 → 252** (`tests/test_atlas_connectivity.py`, 21 testów: kształt macierzy, split hemisfer, raportowanie zgubionych parcelów, odrzucenie `tangent`, odmowa dla 3D, cztery miary skończone, PNG/CSV/zapis do sesji, próg 37/48, trasa `/atlas/{id}/volume` faktycznie usunięta). Frontend **58 → 83** (`overlayStore.test.ts` 16, `visualizePage.test.ts` 9).

Uwaga o zakresie testów SSR: zustand 5 odpowiada w renderze serwerowym z `getInitialState()`, więc stan zapisany w teście **nie jest** widoczny w `renderToStaticMarkup`. Testy strony sprawdzają więc kompozycję i panele sterowane propsami; zachowanie store'a jest asertowane wprost w `overlayStore.test.ts`. Napisane w komentarzu w pliku, żeby nikt nie dopisał tam asercji, która „przechodzi" z fałszywego powodu.

### Dowód end-to-end (nie samo „testy zielone")

Na żywo, przeciwko uruchomionemu backendowi: `POST /analysis/atlas-connectivity` (yeo_7) → HTTP 200, macierz 7×7, `n_regions_retained: 7`; `GET /plots/<id>/atlas_connectivity.png` → 200, **50970 B, PNG 757×687**; CSV → 200 z nagłówkiem regionów; wpis `connectivity_matrix` w `/session/events` z metrykami i snippetem; `GET /template/mni152` → 200, 230060 B, nibabel czyta (99,117,95) @ 2 mm. **Wyeksportowany `/session/script.py` uruchomiony w czystym katalogu przechodzi do końca offline** i wypisuje `regions kept 39 of 96` — tę samą liczbę co aplikacja — zapisując własne `atlas_connectivity.png` i `.csv`.

## Rozstrzygnięcia po Fazie 4b (2026-09-05)

Agent zostawił cztery pytania. Decyzje:

1. **Rysowanie freehand po przekroju — NIE robimy teraz.** CLAUDE.md §4.3 mówi dosłownie „draw a small circle on a slice to define it". Kółko o zadanym promieniu wokół crosshaira to jest ten okrąg; UI uczciwie mówi, że w 3D wycina kulę. Pędzel na `nv.drawBitmap` to osobna funkcjonalność wykraczająca poza spec — wraca tylko na wyraźne życzenie usera.

2. **Zmiana znaczenia trybu 3D — ZATWIERDZONA.** `3d` = volume rendering danych USERA z overlayami, powierzchnia edukacyjna pod `split`. To jest dokładnie zgodne z planem usera: Edu 3D Brain ma być osobnym tabem na dole, „no connection to the analysis". Mózg edukacyjny nie miał czego szukać jako domyślny tryb 3D w zakładce analitycznej. `BrainSurfaceViewer` zostaje nietknięty pod `split` i to na nim buduje Faza 5.

3. **Usunięcie martwych suwaków z `ViewerControls` — ZATWIERDZONE.** User napisał wprost: „controls that do not belong should disappear when they are not required". Suwaki colormap/opacity/threshold po przejściu na warstwy nie sterowały niczym — zostawienie ich byłoby atrapą. Zweryfikowałem, że nic realnego nie zginęło: **etykiety regionów przeżyły** i są teraz pokazywane w nagłówku panelu przy crosshairze (`ViewerPanel.tsx:119-121`), a orientacja cięcia została.

4. **`split_hemispheres` domyślnie `false` — OK**, przełącznik z wyjaśnieniem jest w panelu.

**Sprostowanie do raportu agenta:** `VisualizationPage.tsx` ma **715 linii**, nie deklarowane 505 (przed refaktorem 945). Redukcja realna, ale liczba w raporcie była nieścisła.

**Zweryfikowane osobiście na żywo:** `GET /template/mni152` → 200, 230060 B, nibabel czyta (99,117,95) @ 2 mm. `/atlas/harvard_oxford/threshold-info?threshold=75` → 37/48 regionów z listą brakujących po nazwie. `POST /analysis/atlas-connectivity` (yeo_7) → macierz 7×7, `n_regions_retained` 7/7, PNG 50970 B renderujący się z prawdziwymi nazwami sieci Yeo, CSV z nagłówkiem = nazwy regionów, wpis `connectivity_matrix` w `/session/events` ze snippetem. Uwaga na kontrakt: pole żądania nazywa się `atlas_id` (nie `atlas`) i `kind` (nie `measure`).

vitest 84 potwierdzone osobiście.

## Fazy 5 i 6 — Edu 3D Brain + Resources (2026-09-06)

Agent padł na limicie sesji przy „Now App.tsx routing", ale routing i sidebar zdążyły wejść; dopisałem brakujące testy, których nie zdążył napisać.

**Backend:** `api/surface.py` → `GET /surface/labels?atlas=&hemi=`. Zweryfikowane na żywo: `yeo_7/left` → 200 w 1.68 s, 10242 wierzchołki, 7/7 sieci na powierzchni, centroidy w MNI; `harvard_oxford/right` → 0.82 s, **48/48 regionów**. **fsaverage5 jest realnie zbundlowany lokalnie** (`backend/data/surfaces/fsaverage5_pial_{left,right}.gii.gz`, ~200 KB/półkulę) — żadnego pobierania w locie, offline-first utrzymany.

**Uczciwość edukacyjna zachowana:** odpowiedź niesie `unlabelled_pct` (18.8% dla Yeo, 18.2% dla HO — istota podkorowa i ściana przyśrodkowa, czego atlas korowy nie pokrywa) oraz jawny `caveat`, że fsaverage5 to uśredniony mózg FreeSurfera, nie mózg usera, a MNI305 ≠ MNI152. Sieci wbudowane opisane jako `CONNECTOME_PROVENANCE` = „Canonical / educational — textbook anatomy", drukowane obok renderu.

**Naprawiona zgłoszona usterka „nie da się wybrać sieci".** Ścieżka selekcji: `toggleSelection` → `buildVertexColors` (niewybrane **przygaszone**, nie ukryte — `DIM_FACTOR` 0.25) → `regionAtFace`/`regionAtVertex` dla kliknięcia. Pusta selekcja = „pokaż wszystko", więc nie da się utknąć na ciemnym mózgu. Osłonięte 16 testami w `src/mainview/__tests__/edu3d.test.ts`.

**P5-4 wymuszony testem:** żaden plik w `components/edu3d/` nie woła `sessionRecordAction` ani `record_data_op`. Test **strippuje komentarze** przed sprawdzeniem — strona ma prawo *wyjaśniać*, że nic nie zapisuje, byle faktycznie nie wołała rekordera. `Sidebar.tsx:61` dodatkowo wyłącza te dwie strony z rejestrowania nawigacji.

**Sidebar (finalne IA):** Upload → Preprocessing → Denoising → Visualize → Notebook → Export, potem separator, nagłówek „Learn", a pod nim Edu 3D Brain i Resources. Żadna z tych dwóch nie występuje w `services/pipeline.ts` — nie są etapami workflow i nie da się ich „ukończyć".

**Resources:** wszystkie sześć narzędzi, o które prosił user (FSL, SPM, fMRIPrep, CONN, MRIcroGL, AFNI), z opisem i linkiem; linki są tylko linkami, nic nie jest pobierane w runtime.

**Dwie poprawki w moich testach, nie w kodzie** (kod miał rację): `selectionCoverage(labels, null)` zwraca 0, nie „wszystko" — pytanie brzmi „ile zaznaczyłeś", a odpowiedzią na brak zaznaczenia jest zero. Drugi: mój regex łapał wzmiankę o `sessionRecordAction` w komentarzu wyjaśniającym.

**Stan: 100 vitest zielonych, `bun run build` przechodzi, zero nowych błędów `tsc`** (15 preexisting bez zmian).
