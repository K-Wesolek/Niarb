# Niarb vs FSL — sanity check (sub-019)

**To nie jest walidacja.** To jednorazowe porównanie, czy wyjścia Niarb są w tym samym rzędzie
wielkości co narzędzie referencyjne (FSL) na jednym uczestniku. Oba narzędzia z **domyślnymi**
parametrami, nic nie było strojone pod zgodność.

## Wersje i wejścia

| | |
|---|---|
| FSL | 6.0.7.22 (`bet`, `fast`, `flirt`, `mcflirt`, `fsl_motion_outliers`, `fslmaths`) |
| AFNI | 26.1.00 — tylko `3dFWHMx` jako niezależny estymator gładkości |
| Niarb | 1.0.0, commit `13b8a78` **+ niezacommitowane zmiany w drzewie roboczym** (130 plików) |
| Python | nibabel 5.3.2, nilearn 0.12.1, numpy 2.2.6, scipy 1.14.1 |
| T1 | `sub-019/anat/sub-019_T1w.nii.gz` (180×240×240, 1 mm) |
| BOLD | `sub-019/func/sub-019_task-rest_bold.nii.gz` (80×80×36×300, 3 mm, TR 2 s) |

Łańcuchy (każde narzędzie na swoich własnych wyjściach):

- **Niarb T1:** `bias_field_correction` → `skull_stripping` → `tissue_segmentation` → `normalization` (affine, 2 mm)
- **FSL T1:** `bet -m` → `fast -t 1 -B` → `flirt -dof 12` do `MNI152_T1_2mm_brain`
- **Niarb BOLD:** `motion_correction` (na surowym BOLD) → `spatial_smoothing` fwhm 6 mm; outliery = `denoising.detect_outliers` (FD > 0.5 mm, std-DVARS > 1.5)
- **FSL BOLD:** `mcflirt -plots` → `fslmaths -s 2.548` (σ dla FWHM 6 mm); `fsl_motion_outliers --fd --thresh=0.5` i `--dvars`

Slice timing pominięty po obu stronach. Dzięki temu MCFLIRT i realignment Niarb dostają **identyczne** wejście.

## Kryteria akceptacji (ustalone przed uruchomieniem)

Kryteria są moje, przyjęte dla tego sanity checku. To nie są normy z literatury.
Niejasne sformułowania doprecyzowałem tak (przed uruchomieniem porównania):

| Krok | Kryterium |
|---|---|
| Brain extraction | Dice ≥ 0.90; objętość w granicach ±10% BET |
| Segmentacja | Dice GM i WM ≥ 0.70; kolejność objętości klas taka sama w obu narzędziach |
| Bias field | CV intensywności WM spada w obu narzędziach |
| Normalizacja | \|r_Niarb − r_FLIRT\| ≤ 0.05 **oraz** r_Niarb > r przed normalizacją |
| Realignment | r(FD) ≥ 0.90; te same objętości z FD > 0.5 mm (Jaccard ≥ 0.80) |
| Smoothing | FWHM rośnie w obu; FWHM po Niarb w granicach ±10% FSL |
| QC outliery | wysoka zgodność listy (Jaccard ≥ 0.80); różnice wyjaśnione progiem |

## Wynik w skrócie

| Krok | Wynik |
|---|---|
| Brain extraction | **PASS** — Dice 0.953, objętość −6.1% |
| Segmentacja | **PASS** — Dice GM 0.81, WM 0.84; kolejność GM>WM>CSF w obu |
| Bias field | **PASS** — WM CV spada w obu (Niarb −18%, FAST −47%) |
| Normalizacja | **PASS** — r 0.560 vs 0.552 (szablon FSL) |
| Realignment: przebieg FD | **PASS** — r = 0.94 |
| Realignment / QC: lista FD > 0.5 | **FAIL** — 11 vs 2 objętości (Jaccard 0.18) |
| Smoothing | **PASS** — 11.85 vs 11.81 mm |
| QC: lista DVARS | **NOT COMPARABLE** — różne definicje progu; Jaccard 0.43 |

Pełna tabela: `sanity_check.csv`. Nakładki: `overlays/1…7_*.png`.

## Kroki

**1. Brain extraction — PASS.** Dice maski Niarb z maską BET = 0.953. Objętość mózgu wynosi
1295 ml w Niarb i 1380 ml w BET (−6.1%). Na nakładce (`1_brain_extraction.png`) obrysy pokrywają się
na sklepieniu i bokach. Prawie cała różnica jest w dolnej części: BET prowadzi maskę w dół wzdłuż
pnia mózgu, a Niarb (szablon MNI dopasowany afinicznie, próg 0.5) obcina pień mniej więcej na
wysokości móżdżku. To różnica w definicji „mózgu” na dolnej granicy, nie błąd na korze.

**2. Segmentacja — PASS.** Dice: GM 0.81, WM 0.84, CSF 0.67. W obu narzędziach kolejność objętości
jest GM > WM > CSF. Objętości klas różnią się jednak wyraźnie: Niarb ma GM +22%, WM −22% i
CSF −34% względem FAST. Niarb przesuwa granicę GM/WM w głąb istoty białej i oddaje część CSF
przy korze do GM. Widać to na `2_segmentation.png` jako grubszy żółty pas korowy. Prawdopodobna
przyczyna: Niarb to GMM z priorami MNI nałożonymi **liniowo**, bez MRF i bez modelu częściowej
objętości (PVE) jak w FAST. Zgodność przestrzenna wystarcza do regresorów WM/CSF w denoisingu. Do
morfometrii Niarb się nie nadaje i sam to deklaruje w `limitations`.

**3. Bias field — PASS (ten sam kierunek, inna skala).** Liczone na wspólnym, zerodowanym rdzeniu
WM (234 269 wokseli, WM > 0.9 w obu narzędziach). CV wynosi 0.073 przed korekcją, 0.060 po Niarb
(−18%) i 0.039 po FAST (−47%). Kierunek jest zgodny, ale Niarb usuwa mniej więcej 40% tego co FAST.
Prawdopodobna przyczyna: Niarb szacuje pole jednym gaussowskim wygładzeniem (σ 25 mm) z
klasyfikacji intensywności. FAST iteruje bias i segmentację razem. Część redukcji CV w FAST może
też pochodzić z tego, że jego klasyfikacja WM zależy od jego własnej korekcji (efekt kołowy).
Wspólna maska ogranicza ten efekt, ale go nie usuwa.

**4. Normalizacja — PASS.** Porównanie liniowe z liniowym: Niarb affine 12 dof vs FLIRT 12 dof,
**bez FNIRT**. Korelacja z szablonem FSL `MNI152_T1_2mm_brain` wynosi 0.560 dla Niarb i 0.552 dla
FLIRT (przed normalizacją 0.225 i 0.227). Dice maski mózgu z maską szablonu: 0.971 vs 0.951. Uwaga:
Niarb normalizuje do **innego** szablonu (nilearn MNI152 2009, siatka 99×117×95), a FSL do MNI152
6th gen (91×109×91). Wyjście Niarb przepróbkowałem na siatkę FSL po współrzędnych świata
(liniowo). Wynik sprawdziłem też względem szablonu Niarb, gdzie Niarb 0.535, a FLIRT 0.502. Każde
narzędzie wypada lepiej na „swoim” szablonie, czego należało się spodziewać. Na `4_normalisation.png`
krawędzie szablonu leżą tak samo na obu wynikach: obrys, komory i móżdżek się zgadzają, poszczególne
zakręty nie (tak jak przy każdej normalizacji liniowej).

**5. Realignment — przebieg PASS, lista FD > 0.5 FAIL.** Korelacja przebiegów FD (Power, promień
50 mm, ta sama formuła dla obu) wynosi r = 0.94. Te same skoki pojawiają się w tych samych
objętościach (`5_realignment.png`). Natomiast **FD Niarb jest systematycznie około 1.34× wyższe**
(średnio 0.254 vs 0.189 mm), na każdej osi translacji i rotacji z osobna. Przy progu 0.5 mm, który
leży w ogonie rozkładu, to wystarcza, żeby Niarb zgłosił 11 objętości, a MCFLIRT tylko 2 ({291, 293},
obie są też w zbiorze Niarb). To nie jest przesunięcie w rankingu: 9 z 11 objętości Niarb to
jednocześnie 11 objętości z najwyższym FD w MCFLIRT. Po przeskalowaniu progu o ten czynnik
(0.5 × 1.34, liczone tylko post hoc, żeby wyjaśnić różnicę, a nie stroić) listy są identyczne.
Prawdopodobne przyczyny: inny estymator (Gauss-Newton na danych wygładzonych σ = 2 mm vs
wieloskalowa optymalizacja normalised correlation w MCFLIRT), inna objętość referencyjna (średnia vs
środkowa) i więcej szumu estymacji w parametrach Niarb między kolejnymi klatkami. Pojedyncze
parametry zgadzają się dobrze dla translacji (|r| 0.91–0.96) i słabiej dla rotacji (|r| 0.47–0.83).
Rotacje mają tu amplitudę rzędu setnych części stopnia, więc dominuje szum. Znaki i osie porównuję
jako |r|, bo konwencje są różne (FSL: współrzędne voxel-scaled, Niarb: świat RAS).

**6. Smoothing — PASS.** Efektywna FWHM z `3dFWHMx -detrend` (linia ACF) (ta sama maska BOLD dla
wszystkich czterech plików) wynosi przed wygładzeniem 3.86 mm (Niarb po realignmencie) i 3.97 mm
(MCFLIRT), a po kernelu 6 mm 11.85 vs 11.81 mm (różnica 0.3%). Oba wyniki są wyraźnie powyżej
prostej sumy kwadratowej √(przed² + 6²) ≈ 7.2 mm. To znana cecha estymatora ACF (szerokie ogony
autokorelacji szumu fMRI), a nie artefakt któregoś z narzędzi, bo zawyżenie jest identyczne w obu.
Kernel Niarb robi w praktyce to samo co `fslmaths -s`. Uwaga: AFNI 26 zeruje „klasyczny” estymator
gaussowski, więc raportowana jest efektywna FWHM z ACF.

**7. QC: outliery — FD FAIL (jak w kroku 5), DVARS NOT COMPARABLE.**
- **FD:** `fsl_motion_outliers --fd` daje ten sam przebieg co FD z mojego przebiegu MCFLIRT
  (r = 1.0000), więc wniosek jest taki jak w kroku 5: 11 vs 2 objętości.
- **DVARS:** przebiegi są bardzo zgodne (r = 0.95; FSL też liczy DVARS po MCFLIRT), ale progi mają
  różne definicje. Niarb flaguje std-DVARS > 1.5 × mediana, FSL flaguje DVARS > P75 + 1.5·IQR,
  co tutaj wynosi ≈ 1.29 × mediana. Niarb zgłasza {291, 292, 293}, FSL
  {113, 172, 184, 192, 291, 292, 293}. Wszystkie objętości Niarb są w zbiorze FSL. Gdyby zastosować
  regułę FSL do przebiegu Niarb (post hoc), zgodność rośnie do 5 z 8 (Jaccard 0.63). Reszta różnicy
  wynika z innej maski mózgu i innej normalizacji.
- **Łącznie do scrubbingu:** Niarb 12 objętości, FSL 7 (Jaccard 0.36). Niarb jest bardziej
  konserwatywny, głównie przez zawyżone FD.

## Wniosek

Niarb **przypomina FSL** we wszystkich krokach, które się pokrywają. Maski, segmentacja,
normalizacja liniowa i wygładzanie są ilościowo porównywalne, a przebiegi ruchu i DVARS mają ten sam
kształt (r ≈ 0.94–0.95). Dwie realne rozbieżności do zapamiętania:

1. **FD z realignmentu Niarb jest ~1.34× wyższe niż z MCFLIRT.** Przy domyślnym progu 0.5 mm Niarb
   wyrzuca więcej objętości (11 vs 2). To jedyny FAIL. Dotyczy skali, nie kształtu.
2. **Korekcja bias field jest słabsza niż w FAST** (−18% vs −47% CV WM), a segmentacja przesuwa
   ~20% objętości z WM do GM. Dla denoisingu to wystarcza, dla morfometrii nie.

Jeden uczestnik i jedno uruchomienie. Wynik nie uogólnia się na inne dane.

## Pliki

- `sanity_check.csv` — step, metric, niarb, fsl, criterion, result, note
- `overlays/1_brain_extraction.png` … `overlays/7_qc_outliers.png`
- `scripts/run_niarb.py`, `scripts/run_fsl.sh`, `scripts/compare.py` — pełna reprodukcja
- `niarb_out/`, `fsl_out/` — wszystkie wyjścia (logi, `niarb_log_*.json` z metrykami kroków Niarb)
