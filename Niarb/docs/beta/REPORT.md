# Niarb beta — raport (2026-10-12)

## Zrobione (zweryfikowane)
- U12 Realignment: błąd brzegu FOV w estymatorze (zero-padding) + maska EPI → FD 0.25 mm vs mcflirt 0.23 (było 0.54), >0.5 mm: 11 vol (było 149), 2.3× szybciej.
- U12 Coreg: dwa starty (nagłówki / wyszukiwanie) + BBR na mapie WM z S3 (odrzucany przy skoku >6 mm) → 1.4 mm od FSL BBR (było ~5 mm). QC: koszt BBR (≤0.6 pass).
- U10 Bias field: estymator FAST/Wells (GMM + gładkie residuum) → zakres pola 1.24× (było 2.79×), CV istoty białej −18%. QC liczone w mózgu, wykres pola tylko w mózgu.
- U15 Rozmiar: zapis skalowany int16 (błąd ~0.01 przy SD 150) → ~3–4× mniejsze pliki 4D.
- U16 Denoising dodaje średnią czasową (jak FSL) — wynik wygląda jak mózg.
- U2 Denoising krok po kroku: D1 confounds (_cr), D2 band-pass (_cr_bp), D3 scrubbing (_cr_bp_sc), każdy z plikiem, before/after (mapa tSD) i własnym QC; liczone jednym clean() (Power 2014/Lindquist 2019); staleness między krokami.
- U14 Nazwy: koniec UUID; uploady `1_name`, input/ bez prefiksu; sample otwierane w miejscu.
- U1/C1/C2/CR9 Projekt = folder: sesja notebooka w `<folder>/niarb_session.json`, otwarcie folderu odtwarza pipeline+notebook (+ import historii starych sesji), snapshot `report/` (notebook.ipynb, script.py, log.md, report.html).
- CR1 CORS zawężony, `is_relative_to`, zakaz folderu = ~/; CR2 seed map w Visualize na /analysis/seed-map (bez „F-map”); CR3 jeden komunikat silnika; CR4 DICOM out (+ dcm2niix w Resources); CR5 Export = raport HTML + notebook/skrypty + lista map; CR6/D4 PipelineBar out, status w sidebarze; CR7 WebSocket out; CR8 role T1/BOLD w Setup z jawnym „None”; §1 FSL/SPM/GPU out.
- Frontend: Setup (projekt/ostatnie/nowy, Open scans natywnie, modalność z nagłówka, sample), workflowStore (postęp w sidebarze z każdej karty), re-run naprawdę uruchamia, „Open output in viewer” + „Compare in viewer”, oko/folder przy plikach, zamknięcie projektu z potwierdzeniem, rysowanie boxa maski myszką, krótszy copy, mapa pipeline'u per zakładka (bez auto-przełączania), Notebook (kategorie/filtry, kolorowanie kodu, menu Download z opisami, Clear w ⋯ z potwierdzeniem), Visualize (grupy toolbaru, Location mm↔voxel, Connectivity dla 3D z podpowiedzią), słownik pojęć `<Term>` (hover+focus), tour, tytuł okna, toasty, focus ring, kontrast, min. 11 px, text-on-accent.
- Pakowanie: Electron startuje od razu ze splashem, sam uruchamia silnik, restart do 3×, ekran błędu z logiem, single instance; `scripts/build_deb.sh` (sandbox włączony w .deb).

## Testy
- pytest: 296 passed (po wszystkich zmianach); vitest 111/111; tsc 0 błędów; vite build OK.
- e2e ds000003 (NIARB_E2E=1): pierwszy bieg wykrył regresję coreg (Dice 0.10, nagłówki T1/BOLD ~60 mm od siebie) → poprawione (dwa starty); ponowny bieg PASSED (S0→D3, BBR, pliki _cr/_cr_bp/_cr_bp_sc, średnia dodana, stale po re-runie D1, snapshot raportu, seed map).

## Do zrobienia / niezweryfikowane
- Ręczny przegląd UI (nie było podglądu przeglądarki); przebudować AppImage + zbudować .deb i przejść test „bez terminala” (code_review §5.4).
- Strony Classic (Preprocessing/Denoising) nie były przerabiane poza komunikatami.

## Runda 2 (2026-10-13) — pakowanie i przegląd UI
- AppImage przebudowany (292 MB) i `.deb` zbudowany (243 MB, /opt/niarb, wpis w menu, sandbox Chromium włączony przez postinst).
- Smoke test paczki: silnik wstaje, przechodzi na wolny port gdy domyślny zajęty, UI serwowany, obca strona nie dostaje CORS, `/ws` usunięty, ścieżki spoza dozwolonych odrzucane.
- Tryb okna: Electron startuje silnik sam (splash), druga instancja tylko aktywuje pierwszą, SIGTERM zatrzymuje silnik, a po `kill -9` okna silnik sam się wyłącza (watchdog `NIARB_PARENT_PID`).
- Przegląd UI zrzutami (offscreen Electron) na projekcie `10october`; znalezione i naprawione:
  - pliki projektu nie trafiały do listy skanów po ponownym uruchomieniu → Visualize „No data loaded”/wieczne „Restoring” → teraz synchronizacja przy każdym otwarciu i przyciski skanów projektu w pustym stanie Visualize;
  - notebook: zdublowany tekst i puste tabele;
  - sidebar: „8/8 · 1 fail” zamiast czerwonego „done”.
- Stare projekty (sprzed zmian) otwierają się poprawnie: D1–D3 jako „ready”, historia notebooka zaimportowana ze starych sesji (23 kroki).
- Niezweryfikowane: instalacja `.deb` (wymaga sudo), przejście pełnego pipeline'u klikając w UI.

## Runda 3 (2026-10-13) — crash Setup + tutorial

- **Crash „Minified React error #185”** (Maximum update depth): `NewProjectForm` wybierał `s.dataset?.files ?? []` — w zustand v5 nowa tablica przy każdym odczycie = nieskończona pętla renderów, gdy lista skanów jest pusta (czysty start). Stała `NO_FILES`. Test regresyjny `__tests__/tour.test.ts` (na starym kodzie odtwarza błąd).
- **Ekran błędu „przyklejał się”** do wszystkich zakładek po jednym crashu (ten sam ErrorBoundary przy zmianie strony) — `<main key={currentPage}>`.
- Edu 3D bez WebGL: komunikat zamiast crasha.
- **Tutorial od nowa** (`common/Tour.tsx`, `common/tourSteps.ts`): 26 kroków, przechodzi przez każdą stronę sidebaru i jej części (Setup: skany/projekt/ostatnie; Preprocessing: mapa, panel kroku, pasek, Classic; Denoising D1–D3; Visualize: Layout/View/Tools/panel boczny; Notebook + Download; Export; Edu 3D; Resources; status). Sam przełącza strony, podświetla omawiany element, **Back/Next** (też ←/→), Esc zamyka. Elementy wymagające projektu/skanu są i tak wyjaśniane z notką „pojawi się, gdy…”. Przycisk **Tour** w stopce sidebaru uruchamia go ponownie.
- Sprawdzone klikaniem w Electronie (offscreen, czysty profil): wszystkie strony bez projektu, sample → nowy projekt → wszystkie strony, cały tutorial w przód i w tył — 0 crashy. vitest 114/114.
