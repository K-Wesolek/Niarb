# Niarb beta — plan poprawek (2026-10-12)

Kolejność: własne uwagi (U) → code review (CR) → design review (D) → optional (O).
Punkt powtórzony później w review = pomijany tam (oznaczone „→ Ux”).

## Etap 1 — własne uwagi (U)

| # | Zadanie | Podzadania | Status |
|---|---|---|---|
| U1 | Sesja = projekt (working folder) | sesja notebooka per folder (C1/C2/CR9); otwarcie folderu odtwarza pipeline + notebook; snapshot notebook/script/report do `<work>/report/` | |
| U2 | Denoising krok po kroku | D1 confounds, D2 band-pass, D3 scrubbing jako osobne uruchamiane kroki z własnym wyjściem, QC i przed/po | |
| U3 | „Adjust and re-run” naprawdę uruchamia ponownie | przycisk ponownego uruchomienia z bieżącymi parametrami w każdym stanie done | |
| U4 | Wynik kroku od razu w viewerze | „Open output in viewer” (oko) przy wyniku, nie tylko input | |
| U5 | Postęp biegnącego kroku w sidebarze | status Preprocessing/Denoising (x/y, %) widoczny na każdej karcie | |
| U6 | Szare napisy na białym tle (dropdowny) | kontrast tokenów, `option` w selectach | |
| U7 | „Start a new pipeline” pyta o potwierdzenie | ConfirmDialog | |
| U8 | Setup (dawny Upload): zielony progress bar | token akcentu zamiast fioletu | |
| U9 | Preprocessing: mniej tekstu | skrócić copy wizarda, zwijane „More” | |
| U10 | Bias field słaby | nowy estymator (segmentacyjny, N4-like), walidacja vs FSL FAST | |
| U11 | BET: ręczne zaznaczanie myszką | rysowanie prostokąta na podglądzie zamiast suwaków | |
| U12 | Realignment słaby → coreg/norm | błąd brzegu FOV w estymatorze (ZROBIONE), coreg NMI, walidacja vs mcflirt/flirt | w toku |
| U13 | Raport: klik w plik otwiera folder; oko = open in viewer | `/open-folder` + przyciski | |
| U14 | Krótkie nazwy plików | koniec prefiksu UUID: `1_sub-019_…` | |
| U15 | 230 MB zamiast 60 | zapis skalowany int16 (ZROBIONE w `_base.save_nifti`) | w toku |
| U16 | Po denoisingu „szum” | dodać z powrotem średnią czasową (jak FSL), weryfikacja wariancji | |

## Etap 2 — code review
FSL out · CR2 seed-map w Visualize · CR3 komunikaty bez terminala · CR4 DICOM out (link do dcm2niix w Resources) ·
CR5 Export = eksport notebooka/raportu · CR6 → U5 (PipelineBar out) · CR7 WebSocket out · CR8 StartScreen ·
CR9 → U1. CR10+ pomijamy.

## Etap 3 — design review
wizard declutter (→U9), re-run (→U3), Visualize spójność + skalowanie, Edu3D copy, Notebook czytelność + kolorowanie kodu,
Setup struktura + sesje + modalność (D9), Export pod nowy pipeline, powłoka + dostępność,
D1 splash (AppImage/.deb, backend przed UI, restart przy błędzie), D2, D3 (ML out), D4 (→U5), D5–D7, D8 (DICOM),
D12 (dwie zakładki, bez auto-przełączania), D15, D18, D20 (mm ↔ voxel jak FSLeyes), D23 (→O-B1), słownik pojęć pod hoverami.

## Etap 4 — optional
A2 tour · A3 definicje pod hoverem (→słownik) · A6 tytuł okna · A8 Show in folder · B1 Compare in viewer · C1/C2 (→U1) · C4 wersje oprogramowania.
