/** Polish version of eduAtlasCopy.ts — same atlas ids, same LUT-name keys. */
import type { AtlasOption } from './eduAtlasCopy';

export const EDU_ATLASES_PL: AtlasOption[] = [
  {
    id: 'yeo_7',
    label: 'Yeo — 7 sieci',
    kind: 'networks',
    blurb:
      'Siedem sieci spoczynkowych wyznaczonych na podstawie danych 1000 osób (Yeo i in., 2011). ' +
      'To nie anatomia — to grupy obszarów kory, których aktywność rośnie i maleje razem.',
  },
  {
    id: 'yeo_17',
    label: 'Yeo — 17 sieci',
    kind: 'networks',
    blurb:
      'Drobniejszy podział tej samej parcelacji: siedem sieci rozbitych na ' +
      'siedemnaście podsieci. Użyj go, gdy siedem sieci wyda się zbyt zgrubnym podziałem.',
  },
  {
    id: 'harvard_oxford',
    label: 'Harvard-Oxford (48 obszarów korowych)',
    kind: 'regions',
    blurb:
      'Anatomiczne obszary kory w wersji używanej w FSL — zakręty i płaty, nazwane tak, ' +
      'jak nazywa je podręcznik neuroanatomii.',
  },
  {
    id: 'aal',
    label: 'AAL (116 obszarów)',
    kind: 'regions',
    blurb:
      'Atlas Automated Anatomical Labeling. Starszy i bardziej zgrubny niż ' +
      'Harvard-Oxford, ale nieustannie spotkasz go w sekcjach metod publikacji.',
  },
  {
    id: 'destrieux',
    label: 'Destrieux (148 obszarów)',
    kind: 'regions',
    blurb:
      'Szczegółowa parcelacja, która oddziela zakręty od leżących między nimi bruzd ' +
      '— poziom szczegółowości, na którym pracuje FreeSurfer.',
  },
];

export const NETWORK_NOTES_PL: Record<string, string> = {
  // Yeo 7
  Visual:
    'Kora potyliczna wokół bruzdy ostrogowej. Najbardziej powtarzalna sieć ' +
    'w spoczynkowym fMRI — jeśli Twój potok jej nie znajduje, szukaj problemu wcześniej.',
  Somatomotor:
    'Pasma ruchowe i czuciowe po obu stronach bruzdy środkowej oraz kora ' +
    'słuchowa. Sprzężenie jej lewej i prawej strony to klasyczna demonstracja ' +
    'łączności spoczynkowej.',
  'Dorsal Attention':
    'Czołowe pola okoruchowe i bruzda śródciemieniowa — system, którego używasz, ' +
    'gdy celowo kierujesz uwagę na coś.',
  'Ventral Attention':
    'Nazywana też siecią istotności (salience): przednia wyspa i zakręt obręczy — system, ' +
    'który zauważa coś nieoczekiwanego i przekierowuje uwagę.',
  Limbic:
    'Kora oczodołowo-czołowa i biegun skroniowy. Sieć najtrudniejsza do dobrego zobrazowania — ' +
    'oba obszary leżą przy wypełnionych powietrzem zatokach, które niszczą sygnał.',
  Frontoparietal:
    'Sieć kontrolna: boczna kora przedczołowa i kora ciemieniowa, ' +
    'angażowane zawsze, gdy zadanie wymaga utrzymania czegoś w umyśle i korygowania działania.',
  Default:
    'Sieć domyślna (default mode) — aktywna w spoczynku, wyciszona podczas wymagających zadań. ' +
    'Jej węzły to tylna część zakrętu obręczy, przyśrodkowa kora przedczołowa i ' +
    'zakręty kątowe.',
  // Yeo 17
  'Visual Central': 'Część sieci wzrokowej związana z centralnym polem widzenia, wokół bieguna potylicznego.',
  'Visual Peripheral': 'Część związana z obwodowym polem widzenia, położona dalej ku przodowi wzdłuż bruzdy ostrogowej.',
  'Temporal Parietal': 'Złącze skroniowo-ciemieniowe — miejsce, w którym nakładają się uwaga i poznanie społeczne.',
};
