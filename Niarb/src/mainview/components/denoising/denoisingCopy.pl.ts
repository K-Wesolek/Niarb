/** Polish version of denoisingCopy.ts — same keys. */
import type { OutlierPolicy } from '../../types';
import type { PanelNotes, PolicyCopy } from './denoisingCopy';

export const POLICY_COPY_PL: Record<OutlierPolicy, PolicyCopy> = {
  flag: {
    label: 'Tylko oznacz',
    what: 'Nic nie jest usuwane. Złe wolumeny są wypisane i narysowane, a plik zachowuje je wszystkie.',
    when: 'Krótkie serie oraz pierwsze spojrzenie na nieznany jeszcze zbiór danych.',
    cost: 'Artefakty wciąż są w danych — każda późniejsza korelacja nadal je widzi.',
  },
  censor: {
    label: 'Cenzuruj (scrubbing)',
    what: 'Oznaczone wolumeny są wycinane z szeregu czasowego. Zapisany plik ma mniej wolumenów niż wejście.',
    when: 'Standardowa procedura scrubbingu w analizie łączności spoczynkowej.',
    cost: 'Zrywa się odpowiedniość 1:1 z czasem akwizycji, więc zadaniowy GLM wymaga listy zachowanych klatek.',
  },
  spike_regress: {
    label: 'Regresja szpilek',
    what: 'Jeden regresor na każdy oznaczony wolumen (1 w tym wolumenie, 0 w pozostałych). Wolumen zostaje w pliku, ale nic nie wnosi.',
    when: 'Gdy seria musi zachować długość — plany zadaniowe, modele zdarzeniowe.',
    cost: 'Jeden stopień swobody na każdy oznaczony wolumen.',
  },
};

export const MEASURE_COPY_PL: Record<string, { label: string; what: string }> = {
  fd_mm: {
    label: 'Przemieszczenie między wolumenami (FD)',
    what: 'Jak daleko przesunęła się głowa między jednym wolumenem a następnym, w milimetrach (Power i in. 2012, promień głowy 50 mm). Wymaga pliku ruchu zapisywanego przez krok Realign & unwarp.',
  },
  std_dvars: {
    label: 'Standaryzowany DVARS',
    what: 'Jak bardzo cały obraz zmienił się między jednym wolumenem a następnym, podzielone przez typową zmianę. 1,0 to norma; 5,0 oznacza, że ten wolumen zmienił się pięć razy bardziej niż zwykle.',
  },
  gs_z: {
    label: 'Sygnał globalny (odporne z)',
    what: 'Jak bardzo średnia jasność całego mózgu odskoczyła od zwykłego poziomu w serii, w odpornych odchyleniach standardowych. Wychwytuje usterki skanera, których nie widzi ani FD, ani DVARS.',
  },
};

export const PANEL_NOTES_PL: PanelNotes = {
  outliers:
    'Każdy wolumen jest sprawdzany na trzy sposoby: jak daleko przesunęła się głowa (FD), jak bardzo obraz zmienił się między kolejnymi wolumenami (DVARS) oraz czy cały mózg nagle pojaśniał lub pociemniał. Wolumen jest odrzucany, gdy którakolwiek z tych miar przekroczy swoją linię.',
  dvarsEcho:
    'DVARS porównuje wolumen t z wolumenem t−1, więc jeden zły wolumen zawsze daje dwie wysokie wartości DVARS — dla t i t+1. To kwestia arytmetyki, a nie dwa uszkodzone wolumeny.',
  bandpass:
    'Filtr pasmowy zachowuje tylko wolne fluktuacje, na których opiera się łączność spoczynkowa. Wszystko poniżej pasma to dryf skanera; wszystko powyżej to głównie oddech i bicie serca, które przy typowym TR ulegają aliasingowi i nie da się ich poprawnie oddzielić — dlatego są odrzucane, a nie modelowane.',
  confounds:
    'Regresja zmiennych zakłócających usuwa sygnały, które można zmierzyć, ale których nie chcemy: parametry ruchu głowy, średni sygnał istoty białej i CSF albo składowe CompCor wyznaczane z danych. Wszystkie trafiają do JEDNEJ regresji razem z filtrem, nigdy w drugim przebiegu.',
  globalSignal:
    'Regresja sygnału globalnego wyostrza kontrast przestrzenny, ale matematycznie wymusza ujemne wartości części korelacji (Murphy i in. 2009). Pozostaw ją wyłączoną, chyba że wiesz, dlaczego jej potrzebujesz.',
};
