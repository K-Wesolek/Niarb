/** Polish version of glossary.ts — same term ids. */
import type { GlossaryTerm } from './glossary';

export const GLOSSARY_PL: Record<string, GlossaryTerm> = {
  bold: {
    term: 'BOLD',
    definition: 'Sygnał zależny od poziomu utlenowania krwi (blood-oxygen-level-dependent): to właśnie mierzy fMRI. Aktywne neurony pobierają krew utlenowaną, co po kilku sekundach zmienia sygnał MRI.',
    source: 'Ogawa i in., 1990',
  },
  volume: {
    term: 'wolumen',
    definition: 'Jeden trójwymiarowy obraz całego mózgu. Seria funkcjonalna to ciąg wolumenów rejestrowanych co jeden TR.',
  },
  tr: {
    term: 'TR',
    definition: 'Czas repetycji: liczba sekund między początkami dwóch kolejnych wolumenów. Wyznacza najszybszy rytm, jaki mogą pokazać dane (częstotliwość Nyquista = 0,5 / TR).',
  },
  voxel: {
    term: 'woksel',
    definition: 'Trójwymiarowy piksel — najmniejszy element obrazu, zwykle o boku 1 mm (anatomia) lub 2–3 mm (fMRI).',
  },
  mni: {
    term: 'przestrzeń MNI',
    definition: 'Standardowy kształt mózgu (MNI152, średnia ze 152 dorosłych). Przeniesienie do niej mózgu sprawia, że atlasy i opublikowane współrzędne wskazują to samo miejsce.',
    source: 'Fonov i in., 2011',
  },
  bias_field: {
    term: 'niejednorodność pola (bias field)',
    definition: 'Powolne, łagodne cieniowanie jasności wywołane przez cewkę skanera, a nie przez tkankę. Sprawia, że ta sama tkanka wygląda w jednym miejscu jaśniej niż w innym.',
    source: 'Zhang i in., 2001',
  },
  brain_extraction: {
    term: 'ekstrakcja mózgu',
    definition: 'Usunięcie czaszki, skóry głowy, oczu i szyi, tak aby pozostała tylko tkanka mózgowa (zwana też skull stripping).',
  },
  segmentation: {
    term: 'segmentacja tkanek',
    definition: 'Przypisanie każdego woksela do istoty szarej, istoty białej lub płynu mózgowo-rdzeniowego (CSF), z prawdopodobieństwem dla każdej klasy.',
  },
  normalisation: {
    term: 'normalizacja',
    definition: 'Przekształcenie mózgu do przestrzeni MNI. Niarb używa 12-parametrowego przekształcenia afinicznego (przesunięcie, obrót, skalowanie, ścinanie).',
  },
  realignment: {
    term: 'korekcja ruchu (realignment)',
    definition: 'Korekcja ruchu głowy: każdy wolumen jest przesuwany z powrotem na obraz referencyjny za pomocą sześciu liczb (3 przesunięcia, 3 obroty), zachowywanych jako parametry ruchu.',
    source: 'Jenkinson i in., 2002',
  },
  coregistration: {
    term: 'koregistracja',
    definition: 'Dopasowanie serii funkcjonalnej do skanu anatomicznego tej samej osoby, aby aktywność można było umieścić na anatomii.',
  },
  bbr: {
    term: 'rejestracja oparta na granicy (BBR)',
    definition: 'Koregistracja, która dopasowuje granicę istoty szarej i białej obrazu funkcjonalnego do powierzchni istoty białej z T1. Niższy koszt = lepsze dopasowanie; powyżej 0,6 warto się przyjrzeć.',
    source: 'Greve i Fischl, 2009',
  },
  smoothing: {
    term: 'wygładzanie',
    definition: 'Uśrednianie każdego woksela z sąsiadami za pomocą jądra gaussowskiego. Jego szerokość podaje się jako FWHM w milimetrach.',
  },
  fwhm: {
    term: 'FWHM',
    definition: 'Szerokość połówkowa (full width at half maximum): jak szerokie jest jądro wygładzające. Typowy wybór to 2–3× rozmiar woksela.',
  },
  fd: {
    term: 'przemieszczenie między wolumenami (FD)',
    definition: 'Jak daleko przesunęła się głowa między dwoma kolejnymi wolumenami, w milimetrach (obroty przeliczone na promieniu 50 mm).',
    source: 'Power i in., 2012',
  },
  dvars: {
    term: 'DVARS',
    definition: 'Jak bardzo zmienił się cały obraz między kolejnymi wolumenami. Standaryzowany DVARS ≈ 1 to zwykła zmiana; szpilki wskazują nagłe artefakty.',
    source: 'Power i in., 2012; Afyouni i Nichols, 2018',
  },
  tsnr: {
    term: 'tSNR',
    definition: 'Czasowy stosunek sygnału do szumu: średnia woksela w czasie podzielona przez jego odchylenie standardowe w czasie. Wyżej = stabilniejszy sygnał.',
  },
  carpet: {
    term: 'wykres dywanowy (carpet plot)',
    definition: 'Każdy woksel mózgu to jeden wiersz, każdy wolumen to jedna kolumna. Moment, w którym cały mózg zmienił się jednocześnie, widać jako pionowy pas.',
    source: 'Power, 2017',
  },
  confounds: {
    term: 'regresja zmiennych zakłócających',
    definition: 'Usunięcie z każdego woksela tej części sygnału, którą wyjaśnia znany szum — ruch głowy, istota biała, CSF.',
    source: 'Behzadi i in., 2007',
  },
  bandpass: {
    term: 'filtr pasmowy',
    definition: 'Zachowanie tylko zakresu częstotliwości — dla łączności spoczynkowej zwykle 0,01–0,1 Hz — i odrzucenie wolniejszego dryfu oraz szybszych rytmów fizjologicznych.',
  },
  scrubbing: {
    term: 'scrubbing',
    definition: 'Odnalezienie wolumenów zniszczonych nagłym ruchem i ich usunięcie (cenzurowanie) zamiast prób naprawy.',
    source: 'Power i in., 2012; 2014',
  },
  tdof: {
    term: 'czasowe stopnie swobody',
    definition: 'Ile niezależnych próbek zostaje po filtracji, regresorach i scrubbingu. Mniej niż ~50 sprawia, że korelacje są niestabilne.',
    source: 'Pruim i in., 2015',
  },
  dice: {
    term: 'współczynnik Dice’a',
    definition: 'Pokrycie dwóch masek: 2 × wspólne woksele ÷ (woksele w A + woksele w B). 1 = identyczne, 0 = brak pokrycia.',
  },
  nmi: {
    term: 'znormalizowana informacja wzajemna',
    definition: 'Na ile intensywności jednego obrazu przewidują intensywności drugiego — działa między różnymi kontrastami (T1 i fMRI). Wyżej = lepsze dopasowanie.',
    source: 'Studholme i in., 1999',
  },
  pearson_r: {
    term: 'r Pearsona',
    definition: 'Korelacja dwóch przebiegów czasowych: od −1 (przeciwne), przez 0 (niezwiązane), do +1 (rosną i maleją razem). Korelacja nie oznacza przyczynowości.',
  },
  seed_map: {
    term: 'mapa korelacji z seedem',
    definition: 'Przebieg czasowy jednego obszaru (seeda) skorelowany z każdym wokselem. Mapa opisowa: pokazuje podobieństwo, a sama w sobie nie świadczy o istotności statystycznej.',
    source: 'Biswal i in., 1995',
  },
  threshold: {
    term: 'próg',
    definition: 'Reguła wyświetlania: woksele z |r| poniżej progu są ukryte. Zmiana progu zmienia obraz, a nie dane — zawsze podawaj go razem z mapą.',
  },
  fdr: {
    term: 'FDR',
    definition: 'Odsetek fałszywych odkryć (false discovery rate): korekta na testowanie wielu wokseli jednocześnie. q < 0,05 oznacza, że oczekuje się, iż co najwyżej 5% wokseli uznanych za istotne to fałszywe wyniki.',
    source: 'Benjamini i Hochberg, 1995',
  },
  atlas: {
    term: 'atlas',
    definition: 'Mapa obszarów mózgu z etykietami w przestrzeni MNI (np. Harvard-Oxford dla anatomii, Yeo dla sieci).',
  },
  probability_threshold: {
    term: 'próg prawdopodobieństwa',
    definition: 'W atlasie probabilistycznym: minimalne prawdopodobieństwo (%), przy którym woksel jest rysowany jako część obszaru. Wyżej = mniejsze, pewniejsze obszary.',
  },
  working_folder: {
    term: 'folder projektu',
    definition: 'Folder obejmujący jeden potok przetwarzania: input/ (kopie skanów tylko do odczytu), output/ (plik z każdego kroku), report/ (notatnik, skrypt, raport HTML) oraz manifest rejestrujący każde uruchomienie.',
  },
  analysis_engine: {
    term: 'silnik analityczny',
    definition: 'Część Niarb, która wykonuje obliczenia. Działa na tym komputerze — żadne dane go nie opuszczają.',
  },
};
