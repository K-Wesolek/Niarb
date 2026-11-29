# Design / UX review — Niarb (stan na 2026-10-02)

Perspektywa: UX engineer oceniający oprogramowanie naukowo-edukacyjne dla studentów
neuronauki. Zakres: magisterka. Iterujemy na tym, co istnieje: bez nowych modułów, bez
przebudowy architektury.

**Metoda**
1. Ewaluacja heurystyczna według 10 heurystyk Nielsena (oznaczenia H1–H10, jak
   w `Niarb/docs/wizard/DESIGN-PROPOSALS.md`).
2. Cognitive walkthrough ścieżki studenta: pierwsze uruchomienie → Setup → Preprocessing
   (wizard) → Denoising → Visualize/analiza → Notebook → Export.
3. Porównanie z narzędziami, które student zna albo pozna:
   - fMRIPrep/MRIQC: raport wizualny per uczestnik jako podstawa QC; Provins et al., 2023,
     [PMC10406249](https://pmc.ncbi.nlm.nih.gov/articles/PMC10406249/),
   - CONN: QC denoisingu przez histogramy FC i carpet plot,
   - FSLeyes/MRIcroGL: overlay stack,
   - instalatory „krok po kroku”: wzorzec wizarda.
4. Weryfikacja w kodzie, które z 60+ propozycji z `docs/wizard/DESIGN-PROPOSALS.md`
   (2026-10-01) zostały wdrożone.

> Ograniczenie: oceniam z kodu i specyfikacji, **UI nie był uruchomiony w tej sesji**. Punkty
> o wyglądzie (kontrast, gęstość) wynikają z tokenów i klas Tailwind. Warto je potwierdzić
> zrzutami ekranu.

---

## 1. Ogólna ocena

| Obszar | Ocena | Komentarz |
|---|---|---|
| Wizard Preprocessing/Denoising | **mocny** | Spełnia rdzeń tezy: widoczny pipeline (mapa z dwiema ścieżkami i „meeting points”), stały wzorzec input → output → QC → decyzja, stopka zawsze mówi, co zrobi następne kliknięcie. Skip i override wymagają powodu, który trafia do notebooka. Atestacja wizualna, `aria-live`. To najlepiej zaprojektowana część aplikacji. |
| Edu 3D Brain | dobry | Uczciwe ramowanie („This is not your scan”). Do poprawy drobne kwestie czytelności. |
| Visualize | średni | Mocny model warstw (FSLeyes-like). Słabe: etykieta „F-map”, współrzędne bez jednostek, analiza rozproszona po panelach. |
| Notebook | średni | Funkcjonalnie kompletny. Brakuje struktury i wyjaśnienia formatów pobierania. |
| Setup | słaby | Słowo „Upload” w aplikacji offline, fałszywa obietnica DICOM, brak widocznej modalności. Dubluje wybór plików z wizarda. |
| Export | **zepsuty** | Opisuje produkt ML. Nie eksportuje tego, co aplikacja robi (sesji/wizarda). |
| Powłoka (sidebar, status, toasty) | słaby | Trzy różne listy etapów, dwa slogany, „ML”, „FSL”, żargon „backend”, toasty znikają po 5 s. |
| Dostępność | słaby | 23 `aria-label` w całym UI, brak globalnego focus ring, 81 użyć tekstu 8–10 px. |

**Status poprzedniego audytu:** z 10 „quick wins” w `DESIGN-PROPOSALS.md` **wdrożono 0**.
Wizard wprowadził `text-on-accent` i focus ringi, ale tylko we własnych komponentach.
Ten dokument nie powtarza całego audytu. Wybiera z niego to, co realnie podnosi odbiór
aplikacji w pracy i na obronie, i dodaje nowe znaleziska.

---

## 2. Ścieżka studenta — znaleziska w kolejności, w jakiej je napotka

### 2.1 Pierwsze uruchomienie i powłoka aplikacji

| ID | Problem | Heurystyka | Propozycja | P |
|---|---|---|---|---|
| D-1 | Po kliknięciu ikony przez kilka–kilkanaście sekund **nic się nie dzieje** (okno startuje dopiero, gdy backend odpowie) | H1 | Splash w oknie natychmiast: logo + „Starting Niarb's analysis engine… (first start can take ~20 s)”. Szczegóły w `code_review.md` §5, PK-2. | P0 |
| D-2 | „· FSL”, „FSL available”, „SPM”, „GPU” w status barze i sidebarze, choć Niarb ich nie używa | H2 | Usunąć (`code_review.md` §1). Status silnika pokazywać **raz**: w stopce sidebara, „Engine: running”. | P0 |
| D-3 | Dwa slogany: „fMRI & MRI Visualization **& ML**” (sidebar) i „NIARB · neuroimaging workstation” (status bar) | H4 | Jeden: **„Niarb · learn and run fMRI preprocessing”**. Bez „ML”, bo ML zostało usunięte z produktu. | P0 |
| D-4 | Trzy listy etapów: Sidebar (6, z Denoising), PipelineBar (5, **bez Denoising**), CLAUDE.md (5). PipelineBar nie odhacza Preprocessing po wizardzie. | H4, H1 | Usunąć PipelineBar i zostawić tylko Sidebar ze statusem przy pozycji („Preprocessing · 7/10”, „Denoising · ✓”). Odzyskuje to ~36 px dla viewera. Jeśli pasek ma zostać, to tylko z jednej listy `WORKFLOW_STAGES`. | P0 |
| D-5 | „backend online/offline”, „Python backend not detected” | H2 | Słowo użytkownika to **„analysis engine”** (wizard już go używa). „backend” zostaje w logach. | P1 |
| D-6 | Toasty znikają po 5 s, są obcięte do jednej linii (`truncate`), warning to biały tekst na bursztynowym tle (3.6:1 w light) | H1, H9 | Błędy zostają do zamknięcia, tekst zawija się (max 4 linie + „Copy details”). Tło `signal-*-soft`, tekst `ink`. Kontener `aria-live`. | P1 |

### 2.2 Setup

| ID | Problem | Heurystyka | Propozycja | P |
|---|---|---|---|---|
| D-7 | **„Upload” / „Upload Data”** w aplikacji, która działa w 100% lokalnie. „Upload” sugeruje wysyłanie danych do chmury, co przy danych pacjentów budzi uzasadniony niepokój. | H2 | Nazwa strony **„Setup”** (zgodnie z CLAUDE.md), akcja **„Open scans”**. W InfoCard jedno zdanie: „Your scans stay on this computer — Niarb never sends data anywhere.” To mocny argument zaufania w pracy. | P0 |
| D-8 | Obietnica „DICOM (.dcm)” bez implementacji | H2, H5 | Usunąć i dać wskazówkę dcm2niix (`code_review.md` CR-4). | P0 |
| D-9 | Lista plików nie pokazuje **wykrytej modalności** („Structural vs functional is detected automatically” — ale gdzie?) | H1, H6 | Odznaka przy pliku: `T1 · 3D · 1 mm` / `BOLD · 4D · 120 vol · TR 2 s`. Dane są w `file.volume`. Bez dodatkowego selecta „Role”, bo rolę i tak wybiera Start screen wizarda. | P1 |
| D-10 | Setup i Start screen wizarda wybierają pliki niezależnie. Główny CTA Setup to „Continue to Preprocessing” ×2 plus „Skip to Visualization”. | H8 | Jeden główny CTA: **„Start the guided pipeline”**, który przekazuje załadowane T1/BOLD do Start screenu. Drugorzędny: „Open in the viewer”. Usunąć zdublowany przycisk w nagłówku. Sample „ds000003 — T1 + BOLD” jako jeden kafelek **„Try the whole pipeline on a sample”**. | P1 |
| D-11 | „Delete All … cannot be undone” robi tylko usunięcie z sesji, i to natywnym `confirm()` | H2, H4 | `ConfirmDialog`: „Remove all scans from this session? Files on disk are not touched.” Przycisk „Remove all”. | P1 |

### 2.3 Preprocessing i Denoising (wizard)

Wizard jest dobry. Uwagi dotyczą szlifu, nie przebudowy.

| ID | Problem | Heurystyka | Propozycja | P |
|---|---|---|---|---|
| D-12 | Klik w krok D* na mapie w zakładce Preprocessing **przełącza zakładkę w sidebarze** (`WizardShell.tsx onFocus`). Mapa jest wspólna, zakładki dwie, więc użytkownik może się zgubić: „kliknąłem w krok, a zmieniła się strona”. | H3, H4 | Opcja A (zalecana, mała): jedna pozycja w sidebarze **„Preprocessing & denoising”** z podpozycjami albo z jedną stroną. Mapa i tak pokazuje oba segmenty. Opcja B: zostawić dwie zakładki, ale bez auto-przełączania. Kroki drugiego segmentu na mapie są wtedy wyszarzone i opisane „Open in Denoising →”. | P1 |
| D-13 | „Start a new pipeline” z ikoną **X** w nagłówku, obok „Classic / batch” | H3, H5 | Ikona X sugeruje „zamknij/usuń”. Lepiej **„Switch pipeline…”**: menu z listą ostatnich (`/workflow/recent`) i „New pipeline”. Dodać informację, że bieżący folder zostaje na dysku. | P1 |
| D-14 | „Classic / batch” to przełącznik do zupełnie innego UI z innymi regułami (output folder per zakładka, inne nazwy kroków) | H4 | Zostawić, ale opisać: „Classic step list — run any step on any file, no guidance”. Na klasycznej stronie dać baner „You are in the classic mode. Results here are not part of the guided pipeline report.” | P2 |
| D-15 | Default working folder `~/niarb-pipelines/sub-01`, a reszta aplikacji pisze do `~/niarb-output` | H4 | Jeden korzeń: `~/niarb-output/pipelines/sub-01`. Ścieżka bieżącego folderu jest już w nagłówku wizarda. Dodać przycisk **„Show in folder”** (endpoint `/open-folder` istnieje). | P1 |
| D-16 | Obrazy QC z matplotlib to białe prostokąty w ciemnym motywie | H4 | Na obrazkach QC zawsze jasne tło z obramowaniem „karty” (uczciwiej niż przerabianie kolorów wykresów naukowych). Alternatywnie `facecolor` zależny od motywu przy generowaniu. | P2 |
| D-17 | Brak czasu trwania kroku w UI | H1 | „Running… 42 %” → „Running… 42 % · about 1 min left” (ETA z poprzednich biegów albo przynajmniej czas, który upłynął). Dla studenta wolne kroki (normalizacja) bez ETA wyglądają na zawieszone. | P2 |

### 2.4 Visualize i analiza

| ID | Problem | Heurystyka | Propozycja | P |
|---|---|---|---|---|
| D-18 | **„F-map”** dla mapy korelacji r, a do tego „Peak F … bigger = less likely to be chance” | H2 (uczciwość naukowa) | „Seed correlation map (Pearson r)”. Statystyki takie jak w raporcie wizarda (N_eff, FDR) albo wcale (`code_review.md` CR-2). | P0 |
| D-19 | „Sub-threshold voxels are transparent — the map shows only where there's a **real connection**” | H2 | „Voxels with \|r\| below {t} are hidden. The threshold is a display choice — move it and the map changes.” Próg zawsze w legendzie mapy i w notebooku. To jest dokładnie argument z rozdziału teoretycznego pracy (rycina 9). | P0 |
| D-20 | Współrzędne bez jednostek i przestrzeni: „(x, y, z)”. Raz voxel, raz mm. | H2, H5 | Odczyt crosshaira: `MNI (−2, −52, 26) mm · vox (45, 54, 45) · value 812`. Pola wpisywania z przełącznikiem [MNI mm \| voxel], domyślnie MNI, gdy obraz jest w MNI. | P0 |
| D-21 | Przycisk Connectivity jest wyłączony dla 3D, a powód widać tylko w `title` (hover) | H1, H10 | Przycisk aktywny, a po kliknięciu panel z wyjaśnieniem: „Connectivity needs a 4D functional run. Open one in panel A — e.g. the denoised output of your pipeline.” plus przycisk otwierający go. | P1 |
| D-22 | Toolbar: 7 kontrolek bez etykiet, skróty tylko w `title`, a primary button „Notebook →” stoi między narzędziami viewera | H6, H8 | Grupy z etykietami: *Layout* (1/2 panels, link) · *View* (2D / 2D+3D) · *Tools* (Connectivity, Side panel) · Fullscreen. „Notebook” jako link tekstowy. Popover „⌨ Shortcuts”. | P1 |
| D-23 | Brak gotowego „porównaj przed/po”, choć to najczęstsze porównanie edukacyjne | H7 | Przycisk **„Compare in viewer”** w sekcji Output wizarda: panel A = input kroku, panel B = output, połączone crosshairy. Most `viewerBridge.ts` już istnieje. | P1 |
| D-24 | „Segmentation threshold” dla atlasu probabilistycznego. Kolizja z krokiem *segmentacji tkanek*. | H2 | „Probability threshold (%)”. | P1 |

### 2.5 Notebook

| ID | Problem | Heurystyka | Propozycja | P |
|---|---|---|---|---|
| D-25 | Pobieranie opisane tylko jako „.md .py .ipynb .sh” | H6, H10 | Menu „Download ▾” z opisami: „Jupyter notebook — rerun cell by cell” · „Python script” · „Shell script — reruns the whole session” · „Readable log (Markdown)” · **„HTML report”** (§3.6). | P0 |
| D-26 | „Clear” (nieodwracalne) obok przycisków pobierania, potwierdzane natywnym `confirm()` | H5 | Przenieść do menu „⋯”. `ConfirmDialog danger` z drugą akcją „Download first”. | P0 |
| D-27 | Płaski feed bez struktury | H6, H8 | Na górze tabela podsumowania pipeline'u (kroki, werdykty, overrides; dane są już w `PipelineReport`), pod nią filtry: *Preprocessing · Denoising · Analyses · Figures*. Bez drag-and-drop, wystarczą strzałki, które już są. | P1 |
| D-28 | Opis w sidebarze „Analyse & record every step”, a notebook niczego nie analizuje | H2 | „Reproducible record of every step”. | P1 |

### 2.6 Export

| ID | Problem | Propozycja | P |
|---|---|---|---|
| D-29 | Strona opisuje ML (confusion matrix, ROC, feature importance, accuracy) i eksportuje tylko wyniki z RAM | **Przebudowa w minimalnym zakresie:** Export to jedna karta „**Results report (HTML)**”: checkboxy sekcji z notebooka (Pipeline summary, QC figures, Analyses, Methods paragraph) i przycisk „Write report”. Wynik: `<work_dir>/report/niarb-report-YYYY-MM-DD.html` z przyciskami *Open* i *Show in folder*. Druga karta: „**Maps (NIfTI/CSV)**” — lista plików wynikowych z sesji. PDF wypada („Print → Save as PDF” z otwartego raportu). Akapit metod z `PipelineReport` już istnieje, więc jest co ponownie użyć. | P0 |
| D-30 | „Export Ready!”, „Download File” | „Report written: niarb-report-2026-10-02.html (4.2 MB)” · [Open] [Show in folder]. | P1 |

### 2.7 Edu 3D Brain i Resources

| ID | Problem | Propozycja | P |
|---|---|---|---|
| D-31 | Etykiety hubów 8–9 px, tło canvasu na sztywno `#0f172a` | Min. 11 px, `var(--viewer-bg)`. | P2 |
| D-32 | „Canonical wiring” to żargon | „Typical network connections (from literature)”. | P2 |
| D-33 | Linki w Resources wymagają sieci, ale nic o tym nie mówi | Ikona ↗ i „opens in your browser (needs internet)”. | P2 |

---

## 3. Wzorce przekrojowe (raz zrobione, poprawiają wszystko)

### 3.1 Słownik pojęć (UX writing w oprogramowaniu naukowym)
W oprogramowaniu naukowym każde słowo jest twierdzeniem. Proponuję jeden plik
`src/mainview/copy/glossary.ts` z kanonicznymi terminami i test vitest, który wyszukuje
zakazane warianty. Ten sam wzorzec ma już `denoisingCopy.ts`.

| Pojęcie | Używać | Nie używać |
|---|---|---|
| strona 1 | Setup / Open scans | Upload, Upload Data |
| silnik | analysis engine | backend, Python backend, server |
| mapa korelacji | seed correlation map (r) | F-map |
| ruch głowy | Realignment (head motion) | Realign & Unwarp (unwarp nie jest robiony) |
| usunięcie z listy | Remove from session | Delete (sugeruje dysk) |
| próg atlasu | probability threshold | segmentation threshold |
| liczba obrazów w czasie | volumes | timepoints, `t`, frames |
| pisownia | British: normalisation, visualisation (praca jest po brytyjsku) | mieszanie z US |

Zasady: liczba zawsze z jednostką i porównaniem („FD 0.31 mm, threshold 0.5 mm”), źródło
progu podane („Power et al., 2012”), czasownik na przycisku, sentence case, bez wykrzykników
(„Export Ready!”, „Preprocessing completed!”). Wizard już tak pisze, więc wystarczy
przenieść jego ton na resztę aplikacji.

### 3.2 Komponenty bazowe (zamiast 5 ręcznie składanych wariantów)
- **`Banner`** (info/success/warn/error): zastępuje 5 ręcznie pisanych banerów.
- **`Button`** (primary/secondary/ghost/danger × sm/md): naprawia też 13× `hover:bg-accent`
  na `bg-accent` (hover bez efektu) i biały tekst na akcencie (2.5:1 w dark).
- **`Modal`** (focus trap, `aria-labelledby`, Esc): dla `ConfirmDialog`, `QcPlotModal`,
  `BeforeAfterModal`.

### 3.3 Dostępność — minimum, które warto opisać w pracy
1. Globalny `:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px }`.
2. `aria-label` na każdym przycisku z samą ikoną i `aria-pressed` na przełącznikach
   (toolbar viewera, sidebar collapse, zamykanie toastów).
3. Tooltip otwierany także focusem (`common/Tooltip.tsx` dziś działa tylko na hover). Treść
   edukacyjna aplikacji jest w tooltipach, więc użytkownik klawiatury jej nie zobaczy.
4. Minimalny rozmiar tekstu: 11 px dla etykiet, 12 px dla zdań. Dziś jest 81 wystąpień
   `text-[8–10px]`.
5. `--text-muted` w light ciemniejsze (#5d6773), żeby na `surface` było ≥ 4.5:1.

### 3.4 Stany puste, ładowania i błędu
Każdy ekran ma mieć trzy jawne stany. Wzór zdania błędu: **co się nie udało · dlaczego
(jeśli wiadomo) · co zostało zachowane · co zrobić**. Wizard robi to wzorowo („Outputs
already written are kept in output/”). Do poprawy:
- Notebook podczas ładowania nic nie renderuje,
- Setup przy niedziałającym silniku ukrywa sample bez słowa,
- ErrorBoundary: „Something went wrong”.

### 3.5 Gęstość powłoki
StatusBar (~36 px), PipelineBar (~36 px) i nagłówek strony `text-2xl` z podtytułem (~76 px)
zajmują razem ~150 px, zanim zacznie się viewer. Na laptopie 900 px wysokości to 1/6 ekranu
w module, który jest MVP. Propozycja: usunąć PipelineBar (D-4), wchłonąć StatusBar do
stopki sidebara (marka, silnik, motyw) i dać zwarty nagłówek na Visualize.

### 3.6 Raport HTML jako „produkt końcowy” pracy
fMRIPrep i MRIQC uczyniły **raport wizualny** podstawą QC. Badacz przegląda raport, a nie
pliki ([Provins et al., 2023](https://pmc.ncbi.nlm.nih.gov/articles/PMC10406249/)). Niarb ma
wszystkie składniki: manifest, werdykty, obrazy QC i akapit metod. Brakuje tylko ich
**złożenia w jeden samowystarczalny plik HTML** w working folderze. To jednocześnie:
- naprawia Export (D-29),
- spełnia CLAUDE.md §4.5,
- daje gotową rycinę i artefakt do rozdziału ewaluacji („the student hands in one HTML file
  that documents every step and every check”).

---

## 4. Plan prac (realistycznie, ~5 dni roboczych)

| Dzień | Zakres | ID |
|---|---|---|
| 1 | Szczerość i spójność: usunąć FSL/SPM/GPU, slogan, „Upload” → Setup/Open scans, DICOM, komunikaty z terminalem, F-map → r map, „real connection”, jednostki współrzędnych w odczycie | D-2, D-3, D-7, D-8, D-18, D-19, D-20 (odczyt), CR-3 |
| 2 | Powłoka: usunąć PipelineBar i dodać status w sidebarze; toasty; global focus ring; `aria-label` w toolbarze viewera | D-4, D-5, D-6, §3.3 pkt 1–2 |
| 3 | Export jako raport HTML z sesji i menu Download w Notebooku; Clear do „⋯” | D-25, D-26, D-29, D-30 |
| 4 | Pakowanie: splash, single-instance, ekran błędu z logiem, `.deb` | `code_review.md` §5 |
| 5 | Mostek wizard → viewer („Compare in viewer”), D-12 (jedna strona albo brak auto-przełączania), słownik i test copy | D-12, D-23, §3.1 |

Wszystko poza dniem 4 to zmiany w istniejących plikach. Nie powstaje żaden nowy moduł
funkcjonalny.

---

## 5. Jak zweryfikować UX w pracy (mały, wykonalny protokół)
- **Uczestnicy:** 5–6 studentów neuronauki/psychologii. Według Nielsena 5 osób wykrywa
  większość problemów użyteczności.
- **Zadania:**
  1. przeprowadź sample przez wizard do raportu,
  2. znajdź krok z ostrzeżeniem i powiedz, dlaczego je dostał,
  3. zrób mapę seed z PCC i wyjaśnij, co zmienia próg,
  4. wyeksportuj raport.
- **Miary:**
  - sukces zadania (tak / z pomocą / nie),
  - czas,
  - SUS (System Usability Scale, 10 pytań),
  - think-aloud: notować momenty „nie wiem, co teraz” — dokładnie to ma eliminować
    ProceedBar.
- **Dane do pracy:** tabela zadań × uczestników, średni SUS z rozkładem i 3–5 cytatów
  ilustrujących.

Źródła:
- [Provins et al., 2023 — Quality control in fMRI studies with MRIQC and fMRIPrep (PMC10406249)](https://pmc.ncbi.nlm.nih.gov/articles/PMC10406249/)
- `Niarb/docs/wizard/DESIGN-PROPOSALS.md`, `Niarb/docs/wizard/WIZARD-UX-SPEC.md` (wcześniejszy audyt; wszystkie numery linii zweryfikowane 2026-10-02)
