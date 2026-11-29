# Opcjonalne usprawnienia — Niarb

To lista **po** pozycjach P0/P1 z `code_review.md` i `design_review.md`. Wszystko tutaj jest
opcjonalne i dobrane pod zakres magisterki:
- usprawnienia małe, budowane na tym, co już istnieje (komponenty, endpointy, dane),
- bez nowych modułów analitycznych i bez zmian architektury.

Każda pozycja ma szacunek wysiłku (**S** < ½ dnia · **M** 1–2 dni) i ocenę wartości dla
pracy: ★ zauważalne, ★★ dobre do rozdziału lub ryciny, ★★★ mocny argument na obronie.

---

## A. Usability i onboarding

| # | Usprawnienie | Dlaczego | Na czym bazuje | Wysiłek | Wartość |
|---|---|---|---|---|---|
| A-1 | **„Try the whole pipeline on a sample”**: jeden przycisk na pustym Setupie, który ładuje T1 + BOLD z ds000003 i otwiera Start screen z wypełnionymi polami | Zamienia pierwsze 5 minut („co mam kliknąć?”) w 1 kliknięcie. Najważniejszy moment dla nowego użytkownika. | `/samples`, `StartScreen` | S | ★★★ |
| A-2 | **Tour pierwszego uruchomienia** (3 dymki, „Skip” zawsze widoczne, pokazywany raz): 1) sidebar = kolejne etapy, 2) mapa pipeline'u, 3) stopka mówi, co dalej | Wizard jest samoopisowy, ale trzy główne idee warto nazwać od razu | `usePersistentState('tour.done')` | S | ★ |
| A-3 | **Słownik w tekście**: terminy FD, DVARS, carpet plot, tSNR, Dice podkreślone kropkami. Hover lub focus pokazuje definicję w 1–2 zdaniach plus źródło. | Edukacyjność bez wychodzenia z ekranu. Treść już istnieje. | `preprocessing/qcGlossary.ts`, `Tooltip` (po naprawie a11y) | S | ★★ |
| A-4 | **Popover „Keyboard shortcuts”** (`?`) w viewerze i wizardzie | Skróty istnieją (1, 2, C, B, strzałki na mapie), ale są ukryte w `title` | — | S | ★ |
| A-5 | **Motyw „System”** obok Light/Dark | Aplikacje desktopowe powinny domyślnie podążać za motywem systemu | `prefers-color-scheme`, `applyTheme.ts` | S | ★ |
| A-6 | **Tytuł okna z kontekstem**: „Niarb — sub-01 · Denoising” | Przy dwóch oknach lub alt-tabie użytkownik wie, gdzie jest | `document.title` (Electron go przejmuje) | S | ★ |
| A-7 | **ETA i czas trwania kroku** („Normalisation took 1 min 12 s last time”) | Długie kroki bez ETA wyglądają na zawieszone. Czas trafia też do notebooka. | `record.started/finished` w manifeście | S | ★★ |
| A-8 | **„Show in folder”** wszędzie tam, gdzie jest ścieżka (nagłówek wizarda, plik wyjściowy, raport) | Spełnia CLAUDE.md §2.2: użytkownik ma widzieć, gdzie leżą pliki | `/open-folder` już istnieje | S | ★★ |
| A-9 | **Undo zamiast confirm** przy usuwaniu jednego pliku z sesji albo ukrywaniu bloku w notebooku („Removed · Undo”, 8 s) | Szybciej niż dialog, a i tak zapobiega pomyłkom | `/session/events/{id}/restore` już istnieje | S | ★ |

## B. Edukacja i uczciwość naukowa (najmocniejsze dla tezy)

| # | Usprawnienie | Dlaczego | Na czym bazuje | Wysiłek | Wartość |
|---|---|---|---|---|---|
| B-1 | **„Compare in viewer”** z sekcji Output kroku: panel A = input, panel B = output, połączone crosshairy | Teza mówi „QC to obraz, a obraz musi być jedno kliknięcie dalej”. Ten przycisk to zamyka. | `viewerBridge.ts`, tryb 2 paneli | S | ★★★ |
| B-2 | **Suwak progu z podglądem trzech stanów** przy mapie seed: „no threshold / moderate / strict” jako trzy miniatury obok siebie | To dokładnie rycina 9 z pracy, ale wygenerowana na danych użytkownika. Student widzi, że próg to decyzja wyświetlania. | `/analysis/seed-map` (3 wywołania albo 1 mapa i 3 progi po stronie klienta) | M | ★★★ |
| B-3 | **Przed/po denoisingu dla tej samej mapy seed**: dwie mapy z tym samym seedem i progiem, na `_mc_coreg_norm` i na `_nr` | Pokazuje główny argument rozdziału o denoisingu („motion can add connectivity that looks like the pattern you hope to find”) | `seed_map.py`, oba pliki są w manifeście | S | ★★★ |
| B-4 | **Rozkład intensywności przed/po** jako mały histogram w sekcji Quality każdego kroku (np. bias field, normalizacja) | Wymagane w CLAUDE.md §4.4. Tani i bardzo czytelny dowód, że krok coś zmienił. | `qc/metrics.py` | S | ★★ |
| B-5 | **„Why this verdict?”** przy werdykcie warn/fail: rozwinięcie pokazuje metrykę, próg, źródło progu i co z tym zrobić | Werdykty już mają progi z `qc/thresholds.py`. Brakuje uzasadnienia w jednym miejscu. | `qc/thresholds.public_table()` | S | ★★ |
| B-6 | **Tabela „Niarb step ↔ narzędzie w FSL/SPM/fMRIPrep”** w Resources (S2 ↔ BET, S3 ↔ FAST, F1 ↔ MCFLIRT, D1–D4 ↔ CONN denoising) | Przenosi wiedzę na narzędzia, których student użyje później. To uczciwe miejsce na nazwę „FSL”. | `resourcesContent.ts`, `workflow/graph.py` | S | ★★ |
| B-7 | **Ostrzeżenie o rozdzielczości atlasu** („23 of 116 AAL regions survive at 4 mm”) | Patrz `code_review.md` CR-24. Pokazuje ukryty kompromis. | `/analysis/atlas-connectivity` | S | ★★ |

## C. Reprodukowalność i artefakty

| # | Usprawnienie | Dlaczego | Na czym bazuje | Wysiłek | Wartość |
|---|---|---|---|---|---|
| C-1 | **Working folder = kompletny artefakt**: po każdym kroku zapis `notebook.ipynb`, `script.py` i `report.html` do `<work_dir>/report/` | Folder można spakować i oddać promotorowi; nic nie zostaje w `~/niarb-output/sessions` | `/session/notebook.ipynb`, `/session/script.py` | S | ★★★ |
| C-2 | **Sesja per pipeline**: otwarcie innego working folderu przełącza sesję notebooka na tę z tego folderu | Dziś notebook miesza pipeline'y (`code_review.md` CR-9) | `session.py` (archiwizacja już jest) | M | ★★ |
| C-3 | **Weryfikacja reprodukcji**: przycisk „Re-run the script and compare hashes”, który odpala wygenerowany `script.py` bundlowanym Pythonem i porównuje sha256 wyjść z manifestem | Dowód, że „reproducible” to nie tylko etykieta. Świetny akapit w rozdziale ewaluacji. | `AppRun --python`, `niarb_pipeline.json` (hashe już są) | M | ★★★ |
| C-4 | **Wersje oprogramowania w raporcie** (Niarb, Python, numpy, scipy, nibabel, nilearn) | Standard sekcji metod. Manifest już ma `software`. | `manifest.software_versions()` | S | ★★ |
| C-5 | **„Copy methods paragraph” z cytowaniami w BibTeX** obok gotowego akapitu | Akapit i przycisk kopiowania już są. Brakuje bibliografii. | `PipelineReport.methodsText` | S | ★ |

## D. Pakowanie i dystrybucja

| # | Usprawnienie | Dlaczego | Wysiłek | Wartość |
|---|---|---|---|---|
| D-1 | **`.deb` budowany z tego samego AppDir** (`scripts/build_deb.sh`, `dpkg-deb`) | Podwójne kliknięcie → App Center → Install. Bez `chmod +x`, z wpisem w menu. Szczegóły w `code_review.md` §5.3. | S–M | ★★★ |
| D-2 | **Splash w oknie i blokada pojedynczej instancji** | Usuwa „klikam i nic”, a z nim podwójne instancje | S | ★★★ |
| D-3 | **Ekran błędu startu z logiem** zamiast „start from a terminal” | Aplikacja bez terminala musi umieć powiedzieć, co poszło nie tak | S | ★★ |
| D-4 | **„Add to applications menu”** przy pierwszym uruchomieniu AppImage | Portable plik też dostaje ikonę w menu | S | ★ |
| D-5 | **Odchudzenie paczki** (pytest, testy w site-packages, nieużywane dane matplotlib, `*.pyi`) | 306 MB → ~270 MB. Miłe, ale nie krytyczne. | S | ★ |
| D-6 | **Smoke test paczki w buildzie**: uruchomić AppImage z `--no-browser`, odpytać `/health` i `/workflow/defaults`, zatrzymać | Wyłapuje zepsutą paczkę przed rozdaniem | S | ★★ |
| D-7 | **Strona „About Niarb”** (menu Electrona): wersja, data buildu, licencje (OpenNeuro ds000003 PDDL, atlasy, MNI152), ścieżka danych i logów | Wymóg przy dystrybucji danych i atlasów, a przy okazji pomoc w zgłaszaniu błędów | S | ★★ |

## E. Jakość kodu (niewidoczne dla użytkownika, ale ułatwia dalszą pracę)

| # | Usprawnienie | Wysiłek |
|---|---|---|
| E-1 | `tsc --noEmit` w `npm test` (po naprawie 17 błędów) | S |
| E-2 | Test copy: vitest szuka zakazanych słów w komponentach (`F-map`, `Upload Data`, `backend`, `ML`, `./run_backend.sh`) | S |
| E-3 | Jedna stała `WORKFLOW_STAGES` dla Sidebar/PipelineBar oraz testy | S |
| E-4 | Podział `qc/steps.py` (1685 linii) na moduły per krok. Strony „Classic” zamrozić zamiast refaktoryzować. | M |
| E-5 | `requirements.txt` i `requirements-dev.txt` | S |
| E-6 | Usunięcie martwego kanału WebSocket (frontend i `/ws`) | S |

---

## F. Świadomie poza zakresem (żeby nie rozlewać pracy)

Poniższe pomysły pojawiają się naturalnie, ale **nie** pasują do zakresu magisterki ani do
obecnej architektury. Dobrze je wymienić w pracy jako „future work”:

- analiza grupowa (second level), ML i klasyfikacja (świadomie usunięte),
- rejestracja nieliniowa (ANTs SyN / FNIRT) i unwarping z fieldmapy,
- wbudowana konwersja DICOM (wystarczy wskazówka dcm2niix),
- wersje na Windows i macOS, auto-update (sprzeczny z offline-first), Flatpak/Snap,
- aCompCor, ICA-AROMA, global signal regression (zakres denoisingu zawężony decyzją projektu),
- praca wieloosobowa i chmura,
- drag-and-drop w notebooku (strzałki wystarczą).

---

## G. Rekomendowany wybór, jeśli czasu starczy tylko na kilka rzeczy

1. **A-1** — sample jednym kliknięciem.
2. **B-1** — Compare in viewer.
3. **B-3** — mapa seed przed/po denoisingu.
4. **C-1** — working folder jako kompletny artefakt.
5. **D-1 + D-2** — `.deb`, splash i single instance.

Te pięć pozycji razem zajmuje ~3–4 dni. Każda daje rycinę albo akapit do pracy, a na
obronie pozwala pokazać pełną ścieżkę: dwuklik → sample → pipeline z QC → wpływ denoisingu
na mapę → jeden folder z raportem.
