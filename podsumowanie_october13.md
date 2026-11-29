# Niarb — podsumowanie przeglądu, 13 października 2026

Przegląd tylko do odczytu: w kodzie nic nie zmieniałem. Robiłem to tak:

- uruchomiłem testy;
- puściłem linter na backend;
- przejrzałem kod ręcznie;
- przeklikałem aplikację w Electronie: czysty profil, nowy projekt z sample, kroki S0, S1 i F1 puszczone z UI, wszystkie strony, tryb ciemny, okno 1100×700.

Zrzuty ekranu leżą w scratchpadzie sesji (`ux/`, `ux2/`, `ux3/`).

Priorytety:

- **P1**: realny błąd, który widzi użytkownik;
- **P2**: myli albo utrudnia pracę;
- **P3**: kosmetyka albo porządki.

---

## 0. TL;DR

| Obszar | Stan |
|---|---|
| Testy backendu | **296 passed, 1 skipped** (6 min 41 s). e2e (`NIARB_E2E=1`, ok. 15 min) nie był puszczany w tej rundzie; ostatnio PASSED, a backend od tamtej pory się nie zmienił |
| Testy frontendu | **vitest 114/114**, `tsc` bez błędów (poza `node_modules/electrobun`), `vite build` OK |
| Crash przy czystym starcie | naprawiony wczoraj (React #185); 0 crashy w całym przeklikaniu |
| Najważniejsze nowe błędy | (1) obrazki before/after w Notebooku się nie ładują (`file://`); (2) licznik „Regressors 0” w Denoising przy zaznaczonych regresorach; (3) Visualize nie proponuje wyjść pipeline'u (`_bf`, `_mc`, `_cr`…); (4) brak przycisku „Stop” dla kroku w wizardzie |
| Największa luka w testach | brak testów HTTP (TestClient): CORS, guardy ścieżek i walidacja requestów nie są testowane wcale; we frontendzie brak testów interakcji i e2e UI |

---

## 1. Code review

### 1.1 Błędy funkcjonalne

**CR-1 (P1): Notebook — obrazki before/after kroków wizarda się nie wyświetlają.**
- `src/mainview/components/notebook/NotebookFeed.tsx:56`:
  `const src = out.url ? qcPlotUrl(out.url) : \`file://${out.path}\``.
- Wyjścia kroków wizarda (`output/qc/<step>/…/before.png`, `after.png`) nie mają `url`. UI dostaje więc `file://…`, a okno (origin http) blokuje taki adres.
- W konsoli widać: `Not allowed to load local resource: file:///…/output/qc/s1/…/before.png` (to samo dla f1).
- Poprawka: dla `out.path` użyć istniejącego endpointu `/workflow/image?path=` (jest za `_path_allowed`) albo dopisywać `url` przy zapisie wyjścia w runnerze.

**CR-2 (P1): Denoising — panel „Regressors / Degrees of freedom left” pokazuje 0 regresorów, choć w ustawieniach są zaznaczone.**
- `WizardShell` przekazuje do `DofSummary` `drafts.d1 ?? {}`.
- `drafts` zawiera tylko pola zmienione ręcznie. Dopóki użytkownik niczego nie ruszy, `d1 = {}`. Skutek: „Regressors 0”, „Band kept 100%”, choć na ekranie zaznaczone są 6 parametrów ruchu i WM/CSF.
- `StepPanel` dostaje poprawnie `drafts[step.id] ?? step.params`, więc te dwa widoki się rozjeżdżają.
- Do tego `DofSummary` liczy `wm_csf` (+2) także wtedy, gdy WM/CSF nie są dostępne (brak S3/S4/F3; UI sam to pisze pod ustawieniami).
- Pliki: `components/wizard/WizardShell.tsx` (props `drafts`), `components/wizard/DenoisePanels.tsx:28-35`.

**CR-3 (P2): Visualize nie zna większości wyjść pipeline'u.**
- `VisualizationPage.tsx:339`: pusty stan proponuje tylko `bold_nr, bold_sm, bold_mni, t1_mni, t1_brain, bold, t1`.
- Po S1 i F1 lista pokazywała tylko oryginały (zrzut `ux2/r_vis_running.png`), mimo że istniały `raw_T1w_bf` i `raw_bold_mc`.
- `bestRun` (`:400`) do Connectivity pomija `bold_cr`/`bold_bp`. Kto zrobił tylko D1 albo D1+D2, dostaje propozycję run-u bez denoisingu.
- Oba miejsca czytają `useWorkflowStore.getState()` zamiast subskrypcji, więc nie odświeżą się, gdy krok skończy się przy otwartej stronie.
- Dobrze byłoby mieć jedną wspólną listę priorytetów artefaktów (jest już `SCAN_ARTIFACTS` w `services/projectFiles.ts`).

**CR-4 (P2): Nie da się zatrzymać kroku wizarda.**
- Brak `cancel` w `services/workflowApi.ts` i w `api/workflow.py`. Classic mode ma `/preprocessing/cancel`.
- Normalizacja i realignment na prawdziwych danych trwają minuty (F1 na danych usera ok. 70 s). Jedyne wyjście to czekać albo zabić aplikację.
- Backend chroni się przed drugim runem (409), więc pomyłka blokuje pracę do końca kroku.

**CR-5 (P2): Pierwszy krok na świeżej instalacji trwa ok. 30 s, a UI obiecuje „~5 s”.**
- W logu silnika: `matplotlib.font_manager: generated new fontManager`. Matplotlib buduje cache fontów przy pierwszym wykresie. S0 utknął na „Checking quality… 82%” na ok. 25 s.
- `AppRun` ustawia `MPLCONFIGDIR=~/.cache/niarb/matplotlib`, więc dotyczy to każdego nowego użytkownika AppImage/.deb.
- Poprawka: rozgrzać matplotlib w wątku tła przy starcie silnika (`server.py`) albo dołączyć gotowy `fontlist-*.json` do paczki.

**CR-6 (P3): Pipeline report — „Needs attention” wypisuje wszystkie kroki.**
- Na liście są też te w stanie `ready` i `locked` (zrzut `ux/n_dark_pre.png`), a uwagi wymagała tylko ostrzeżenie S0.
- Lista `attention` w `PipelineReport.tsx` powinna brać tylko `fail`/`warn`/`review`/`stale`/`failed`.
- Przy okazji: „1 warnings” (liczba mnoga na sztywno, linia 136).

**CR-7 (P3): S0 (T1, 3D) pokazuje proweniencję i referencje dla BOLD.**
- Linia „made with”: `qc.steps.qc_quality_check (numpy tSNR/DVARS, nilearn.plotting.plot_carpet)`.
- Referencje: Power 2012 (DVARS), Friedman & Glover 2006 (fBIRN).
- Dla obrazu 3D te narzędzia nie były użyte. To sprzeczne z zasadą „educational honesty”: notebook ma mówić, czym naprawdę zrobiono wykres.

**CR-8 (P3): Bundlowany sample od razu dostaje „Warning” w S0.**
- Powód: voxel 1.33 mm > 1.20 mm (heurystyka Niarb).
- Pierwsze, co widzi student na oficjalnym przykładzie, to żółte ostrzeżenie i decyzja „Continue anyway / Change the settings”.
- Do rozważenia: próg 1.5 mm albo werdykt `info` dla ≤ 1.5 mm.

### 1.2 Bezpieczeństwo i odporność (backend)

**SEC-1 (P2): `_open()` w `api/workflow.py` rejestruje jako dozwolony root każdy folder z `niarb_pipeline.json`, bez `check_project_folder`.**
- `/workflow/init` sprawdza, że folder nie jest `~` ani `/`, ale `/workflow/state` i `/workflow/open` już nie.
- Manifest podłożony w `~` odblokowałby cały katalog domowy do odczytu przez API.
- Ryzyko jest niskie (loopback + CORS), ale sprawdzenie to jedna linijka i powinno być spójne.

**SEC-2 (P3): GET `/workflow/state` ma efekt uboczny: podpina sesję notebooka (`_bind_session`).**
- Zapytanie o stan innego folderu przełącza notebook na ten projekt.
- Dziś UI pyta tylko o otwarty projekt, ale to pułapka na przyszłość. Wiązanie sesji powinno zostać tylko w `open`/`init`.

**SEC-3 (P3): `allowed_paths.json` jest przycinany przez `sorted(...)[-2000:]`.**
- Usuwane są wpisy najwcześniejsze alfabetycznie, a nie najstarsze.
- `_allowed_roots()` przechodzi liniowo przez całą listę przy każdym odczycie pliku. Przy 2000 wpisach to jeszcze nie problem.

**SEC-4 (P3): sample'e w notebooku zapisane są z absolutną ścieżką wewnątrz paczki.**
- W dev to `…/Niarb/backend/data/samples/real/raw_T1w.nii.gz`, w AppImage `/tmp/.mount_XXXX/…`, czyli ścieżka znika po zamknięciu aplikacji.
- Kod „reproduces this step” dla wpisu „Loaded bundled sample” nie zadziała poza sesją.
- Kroki pipeline'u używają kopii z `input/`, więc problem dotyczy tylko wpisów Setup.

### 1.3 Jakość kodu — lint backendu (ruff, tylko odczyt)

`ruff check backend --exclude tests` z regułami F, B, BLE, S: **217 uwag**.

- **104 × `except Exception` (BLE001)**. Część jest celowa (nagrywanie nie może zepsuć pipeline'u), ale 13 to `try/except: pass` (S110), które gubią błędy po cichu.
- **22 nieużywane importy, 13 nieużywanych zmiennych, 2 redefinicje.** Przykłady:
  - `api/preprocessing.py:255` `overall` liczone i porzucone;
  - `reproducibility/codegen.py:343-345` `groups`, `labels`, `files_expr`;
  - `qc/steps.py:1590` `iu`;
  - `api/workflow.py:192` `step`;
  - podwójny `import shutil` w `api/preprocessing.py` i `api/samples.py`.
- **27 × `raise … ` w `except` bez `from`** (B904): traceback gubi przyczynę.
- **9 × B023** (closure łapie zmienną pętli): `api/preprocessing.py:237-255`, `pipelines/register.py:364`. Sprawdziłem: wszystkie closures wywoływane są w tej samej iteracji, więc dziś to nie jest błąd, tylko krucha konstrukcja.
- Linter nie jest skonfigurowany w repo: brak `ruff`/`eslint` w zależnościach i w CI.

### 1.4 Jakość kodu — frontend

- `console.log`: 0, `TODO/FIXME`: 0. Dobrze.
- `any`: 21 miejsc, `eslint-disable exhaustive-deps`: 19. Część uzasadniona (klucz `join('\n')`), ale nikt tego automatycznie nie pilnuje, bo nie ma ESLinta.
- **Selektory zustand v5:** wczorajszy crash wziął się z `useStore(s => s.x ?? [])`. Grep nie znajduje dziś kolejnych, ale nic nie chroni przed regresją. Pomógłby lint (`no-restricted-syntax`) albo konwencja `useShallow`.
- Dwa ręczne `fetch` omijają timeout i komunikaty błędów z `api.ts`: `PreprocessingPage.tsx:401` (`/open-folder`) i `:430` (`/preprocessing/clear-cache`).

### 1.5 Rozmiar plików (sygnał „podziel”, wg CLAUDE.md)

| Plik | Linie | Uwaga |
|---|---|---|
| `backend/qc/steps.py` | 1735 | jeden moduł na wszystkie kroki; naturalny podział: struktura / funkcja / denoising |
| `backend/pipelines/denoising.py` | 1209 | |
| `src/mainview/services/api.ts` | 1049 | klient wszystkich domen; podział per domena jak `workflowApi.ts` |
| `DenoisingPage.tsx` / `PreprocessingPage.tsx` | 911 / 850 | to strony Classic. Jeśli zostają tylko jako „tryb zaawansowany”, warto je odchudzić albo zamrozić |
| `backend/api/analysis.py` | 838 | |

---

## 2. UX review (przeklikane, zrzuty w scratchpadzie)

### 2.1 Działa dobrze

- **Setup:** po „Try the sample” role T1/BOLD wypełniają się same, nazwa projektu jest podpowiedziana, pod spodem widać strukturę folderu (`input/ output/ report/`). Jasne.
- **Wizard:** mapa kroków z zależnościami („brain-extracted T1 → F2”), dolny pasek mówiący, co robi następne kliknięcie, sekcje About / Settings / Input / Result / Quality, tabela „What was measured, against what” ze źródłami. To mocna strona aplikacji.
- **QC S1 i F1:** przekonujące wykresy (pole biasu, FD z liniami 0.2/0.5 mm, parametry ruchu) i opisy „co powinno być widać”.
- **Sidebar:** postęp działającego kroku (np. „F1 running 49%”) widać z każdej strony.
- **Tryb ciemny:** spójny, bez nieczytelnych elementów.
- **Okno 1100×700:** brak poziomego scrolla na żadnej stronie.

### 2.2 Problemy

**UX-1 (P2): Porównanie before/after w S1 i F1 wygląda na „nic się nie zmieniło”.**
- S1: dwa obrazy są wizualnie identyczne. Pole biasu ma kilka procent, a oko tego nie widzi.
- F1: obrazy wyglądają jak mapa tSD, ale podpis mówi tylko „Before — the step's input”.
- Student nie wie, na co patrzy.
- Propozycje:
  - podpis „temporal SD (wariancja w czasie)” dla F1/D*;
  - trzeci panel „różnica” (after − before) dla S1;
  - tryb Flicker podpowiadany jako domyślny przy małych zmianach.

**UX-2 (P2): Kolory na wykresach QC są nie do odróżnienia.**
- Histogram S1 „before/after”: dwa odcienie fioletu nakładają się na siebie.
- F1 „Translation parameters”: x, y i z w trzech podobnych fioletach. Wykres rotacji obok ma dobrą, kontrastową paletę.
- Propozycja: jedna paleta kategoryczna dla wszystkich wykresów QC (np. Okabe-Ito, przyjazna daltonistom) i before = szary kontur, after = kolor.

**UX-3 (P2): Visualize — pusty stan.**
- Brak nagłówka strony. Wszystkie inne strony mają tytuł i podtytuł, tu jest tylko ikona.
- Główny przycisk to „Go to Setup” nawet przy otwartym projekcie z wynikami.
- Lista skanów nie pokazuje wyjść kroków (patrz CR-3).
- Propozycja:
  - nagłówek;
  - lista „Wyniki projektu” pogrupowana: oryginały / preprocessing / denoising;
  - „Open file…” zamiast odsyłania do Setup.

**UX-4 (P2): Denoising da się uruchomić przy preprocessingu 2/8.**
- D1 jest „ready” i pokazuje tylko małe ostrzeżenie „preferred input does not exist yet, so this runs on the realigned run”.
- Dla ucznia to pułapka: zrobi denoising w przestrzeni natywnej bez WM/CSF i nie zauważy.
- Propozycja: wyraźny baner na górze strony Denoising: „Preprocessing nie jest skończony (2/8). Denoising zadziała, ale bez X i Y”, z linkiem do brakujących kroków.

**UX-5 (P2): Edu 3D przy oknie < 1280 px chowa panel kontrolny pod canvasem.**
- Układ `xl:grid-cols` przy węższym oknie stawia kontrolki pod spodem (zrzut `ux3/w_edu.png`).
- Użytkownik widzi tylko mózg i nie wie, że niżej są regiony i sieci.
- Propozycja: od `lg` układ dwukolumnowy albo zwijany panel boczny.

**UX-6 (P3): Notebook — pierwsze trzy wpisy to techniczne „Loaded bundled sample” z tabelą ścieżek.**
- Przy czytaniu jak raportu to szum.
- Propozycja: zwijać wpisy Setup do jednej linii albo grupować („Setup — 3 kroki”).

**UX-7 (P3): Pusty Notebook nie ma żadnej akcji.**
- Jest tylko tekst. Brakuje przycisku „Zacznij od Setup” albo „Otwórz projekt”, który ma Visualize.

**UX-8 (P3): Export pokazuje w podtytule pełną absolutną ścieżkę projektu.**
- Przy dłuższych ścieżkach to dwie linie monospace.
- Wystarczy nazwa projektu + „Show in folder”, jak w nagłówku wizarda.

**UX-9 (P3): Wizard przy 1100 px.**
- Dolny pasek łamie etykiety na dwie linie („Back: S1 Bias field”, „Extract the brain with this mask”). Działa, ale wygląda ciasno.
- Przy węższym oknie wystarczy krótsza etykieta („Back”, „Run S2”).

**UX-10 (P3): Licznik w sidebarze i mapie („0/8”) nie liczy kroków kontrolnych S0/F0.**
- Po wykonaniu S0 dalej jest 0/8, choć krok jest „done · warning”. Pierwsze kliknięcie nie daje żadnego widocznego postępu.
- Do rozważenia: liczyć S0/F0 albo pokazać je osobno („checks 1/2”).

**UX-11 (P3): Wiadomość S0 dla obrazu 3D.**
- Tekst „temporal SNR, DVARS and the global-signal trace do not exist for it” jest poprawny, ale tłumaczy, czego nie ma, zamiast tego, co jest.
- Wystarczy jedno zdanie o tym, co zmierzono.

### 2.3 Czego nie dało się sprawdzić

- **Viewer 2D/3D (NiiVue, Three.js) i Edu 3D.** Środowisko testowe nie ma GPU (WebGL), więc widać tylko komunikat zastępczy. Interakcje viewera (crosshair, atlas, ROI, seed map, compare in viewer) trzeba sprawdzić ręcznie na prawdziwym oknie.
- **Instalacja `.deb`** (wymaga sudo) i **pełny pipeline S2→F4→D3 klikany w UI.** S2 (maska) i normalizacje nie były puszczane w tej rundzie. Backendowy e2e je pokrywa.

---

## 3. Testy

### 3.1 Stan

| Zestaw | Wynik |
|---|---|
| pytest (backend) | 296 passed, 1 skipped, 275 ostrzeżeń (głównie `PyparsingDeprecationWarning` z zależności) |
| e2e `NIARB_E2E=1 -k full_pipeline` | ostatni przebieg PASSED (12.10); nie powtarzany |
| vitest (frontend) | 114/114, 13 plików |
| tsc / vite build | OK |

### 3.2 Luki

**T-1 (P1): zero testów na poziomie HTTP.**
- Testy wołają funkcje handlerów bezpośrednio, nigdzie nie ma `TestClient`.
- Nieprzetestowane:
  - CORS (tylko 5173 i `views://`);
  - `_path_allowed` (traversal, `niarb-output-evil`);
  - `check_project_folder` (`~`, `/`);
  - kody 403/404/409/422;
  - serializacja odpowiedzi.
- To dokładnie te miejsca, które poprawiały CR1–CR9. Kilka testów `TestClient(app)` dałoby tu duży zysk.

**T-2 (P1): frontend nie ma testów interakcji ani e2e UI.**
- Testy vitest to głównie `renderToStaticMarkup`. Nie wykryłyby wczorajszego #185 (pętla działa tylko przy renderze klienckim). Test regresyjny `tour.test.ts` jest pierwszym z `createRoot`.
- Propozycja: przenieść skrypt przeklikania z tej sesji do Playwright for Electron. Scenariusze:
  1. czysty start → wszystkie strony bez crasha;
  2. sample → projekt → S0;
  3. tutorial w przód i w tył;
  4. brak błędów w konsoli (to złapałoby CR-1 `file://`).

**T-3 (P2): brak testu spójności „co pokazuje UI = co policzy backend”.**
- Np. `DofSummary` (CR-2) liczy regresory po swojemu.
- Test: dla domyślnych `params` z `/workflow/defaults` liczba regresorów we froncie = liczba kolumn confounds w backendzie.

**T-4 (P2): brak testu „pierwszego uruchomienia” paczki.**
- Czysty `HOME`, AppImage, pierwszy krok w czasie rozsądnym względem estymaty. Złapałby CR-5.
- Smoke test AppImage jest dziś ręczny; warto go zapisać jako skrypt.

**T-5 (P3): brak pomiaru pokrycia.**
- Brak `pytest-cov` i `vitest --coverage`. Bez tego nie wiadomo, które moduły (`qc/steps.py`, `api/analysis.py`) są pokryte poza ścieżkami e2e.

**T-6 (P3): wizualne testy regresji wykresów QC.**
- Wystarczą snapshoty PNG z tolerancją albo przynajmniej sprawdzenie, że plik powstał i ma niezerową wariancję. Wykresy są głównym „dowodem” dla ucznia.

---

## 4. Potencjalne usprawnienia (poza błędami)

1. **„Run to here” / kolejka kroków.** Teraz każdy krok to osobne kliknięcie plus czekanie. Opcja „uruchom S1–S4 po kolei, zatrzymaj się na pierwszym warn/fail” zachowuje edukacyjność (zatrzymuje się, gdy trzeba patrzeć) i oszczędza klikanie.
2. **Szacowanie czasu z historii.** „~5 s” i „~15 s” są stałe. Lepiej zapamiętać czas wykonania kroku na tym komputerze i pokazywać „ostatnio 28 s”.
3. **Mapa różnicy jako standardowy panel QC** dla każdego kroku, który zmienia intensywności (S1, F1, D1–D3). Najprostszy dowód, że krok coś zrobił (zasada nr 1 z CLAUDE.md).
4. **Wspólny rejestr artefaktów we froncie** (nazwa → etykieta, kolejność, „najlepszy run do analizy”). Usuwa trzy rozjechane listy (CR-3) i daje jeden punkt do rozbudowy.
5. **Linter w repo:**
   - `ruff` (F, B, E9) i `eslint` z `react-hooks` plus regułą na selektory zustand;
   - lokalny skrypt `scripts/check.sh` (pytest + vitest + tsc + ruff + eslint) uruchamiany przed budową paczki.
6. **Rozgrzewka silnika przy starcie:** import matplotlib i nilearn oraz załadowanie atlasu w tle. Splash Electrona i tak czeka na `/health`, więc użytkownik tego nie odczuje, a pierwszy krok będzie szybki.
7. **Tutorial kontekstowy:**
   - mała ikonka „?” na każdej stronie uruchamiająca tylko jej fragment tutorialu (kroki z `page === currentPage`);
   - po pierwszym zakończonym kroku jednorazowa podpowiedź „Tak czyta się wynik QC”.
8. **Werdykt `info`** obok pass/warn/fail dla rzeczy, które warto wiedzieć, ale nie trzeba nic z nimi robić (CR-8: voxel 1.33 mm).
9. **Notebook: widok „raport” vs „log”.** Raport pokazuje kroki pipeline'u i analizy, log wszystko. Wpisy Setup tylko w logu.
10. **Paleta i typografia wykresów** w jednym module (`pipelines/plotting.py`): wspólne kolory, rozmiary fontów, ciemne/jasne tło zgodne z motywem UI. Dziś wykresy QC są zawsze ciemne, także w jasnym motywie.
11. **Classic mode:** zdecydować, czy zostaje. Jeśli tak, to jako „Advanced” z tym samym QC co wizard. Jeśli nie, usunąć ok. 1800 linii (`PreprocessingPage` + `DenoisingPage`) i powiązane endpointy `/preprocessing/*`, `/denoising/*`.

---

## 5. Proponowana kolejność

1. CR-1 (obrazki w Notebooku), CR-2 (DOF), CR-3 (Visualize zna wyjścia): krótkie i widoczne od razu.
2. CR-4 (Stop kroku), CR-5 (rozgrzewka matplotlib), UX-4 (baner w Denoising).
3. T-1 (testy HTTP) i T-2 (Playwright: przeklikanie + brak błędów konsoli) jako siatka bezpieczeństwa przed kolejną paczką.
4. UX-1/UX-2 (porównania i paleta wykresów QC), CR-6/7/8 (uczciwość i ton QC).
5. Porządki: ruff/eslint, podział `qc/steps.py` i `api.ts`, decyzja o Classic mode.
