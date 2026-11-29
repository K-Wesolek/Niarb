import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { afterEach, describe, expect, it } from 'vitest';
import { t, tb, tn, useLangStore } from '../i18n';
import { PL } from '../i18n/pl';
import { STEP_COPY, SKIP_REASONS, VERDICT_COPY, STATE_LABEL, LANE_LABEL } from '../components/wizard/wizardCopy';
import { PREPROCESSING_STEPS } from '../components/preprocessing/stepCatalog';
import { QC_METRIC_GLOSSARY, QC_PLOT_GLOSSARY } from '../components/preprocessing/qcGlossary';
import { GLOSSARY } from '../copy/glossary';
import { PAGE_LABEL, TOUR } from '../components/common/tourSteps';
import { RESOURCE_TOOLS } from '../components/resources/resourcesContent';
import { EDU_ATLASES, NETWORK_NOTES } from '../components/edu3d/eduAtlasCopy';
import { EDU_NETWORKS } from '../components/edu3d/eduConnectome';
import { MEASURE_COPY, PANEL_NOTES, POLICY_COPY } from '../components/denoising/denoisingCopy';

const ROOT = join(__dirname, '..');
const T_FNS = new Set(['t', 'tr', 'tt', 'N_']);

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return name === '__tests__' || name === 'i18n' ? [] : sources(p);
    return /\.tsx?$/.test(name) && !name.endsWith('.pl.ts') ? [p] : [];
  });
}

/** Every static string an expression can evaluate to (literals, ternaries, concatenation). */
function statics(e: ts.Expression): string[] | null {
  if (ts.isParenthesizedExpression(e)) return statics(e.expression);
  if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return [e.text];
  if (ts.isConditionalExpression(e)) {
    const a = statics(e.whenTrue);
    const b = statics(e.whenFalse);
    return a && b ? [...a, ...b] : null;
  }
  if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const a = statics(e.left);
    const b = statics(e.right);
    return a && b && a.length === 1 && b.length === 1 ? [a[0] + b[0]] : null;
  }
  return null;
}

function usedKeys(): Map<string, string> {
  const keys = new Map<string, string>();
  for (const file of sources(ROOT)) {
    const sf = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true,
      file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const visit = (n: ts.Node) => {
      if (ts.isCallExpression(n) && T_FNS.has(n.expression.getText()) && n.arguments.length) {
        for (const k of statics(n.arguments[0]) ?? []) keys.set(k, file);
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }
  return keys;
}

const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

afterEach(() => useLangStore.getState().setLang('en'));

describe('Polish translation coverage', () => {
  const keys = usedKeys();

  it('finds the UI strings in the source', () => {
    expect(keys.size).toBeGreaterThan(800);
  });

  it('has a Polish entry for every string passed through t() / N_()', () => {
    const missing = [...keys].filter(([k]) => !(k in PL)).map(([k, f]) => `${f.replace(ROOT, '')}: ${k}`);
    expect(missing).toEqual([]);
  });

  it('keeps the same {placeholders} in every Polish entry', () => {
    const bad = Object.entries(PL)
      .filter(([en, pl]) => placeholders(en).join() !== placeholders(pl).join())
      .map(([en]) => en);
    expect(bad).toEqual([]);
  });
});

describe('t / tn / tb', () => {
  it('returns English by default in tests and Polish when switched', () => {
    expect(t('Run denoising')).toBe('Run denoising');
    useLangStore.getState().setLang('pl');
    expect(t('Run denoising')).toBe('Uruchom odszumianie');
    expect(t('step {i} of {n}', { i: 2, n: 5 })).toBe('krok 2 z 5');
  });

  it('falls back to the English text for an unknown string', () => {
    useLangStore.getState().setLang('pl');
    expect(t('Not a key anywhere')).toBe('Not a key anywhere');
  });

  it('picks Polish plural forms', () => {
    useLangStore.getState().setLang('pl');
    const f = (n: number) => tn(n, ['{n} file', '{n} files'], ['{n} plik', '{n} pliki', '{n} plików']);
    expect([1, 2, 4, 5, 12, 22, 25].map(f)).toEqual(['1 plik', '2 pliki', '4 pliki', '5 plików', '12 plików', '22 pliki', '25 plików']);
  });

  it('translates engine text exactly or sentence by sentence, and leaves the unknown alone', () => {
    useLangStore.getState().setLang('pl');
    expect(tb('Run denoising')).toBe('Uruchom odszumianie');
    expect(tb('Denoising complete. Denoising failed.')).toBe('Odszumianie zakończone. Odszumianie nie powiodło się.');
    expect(tb('Something the dictionary has never seen.')).toBe('Something the dictionary has never seen.');
    expect(tb(null)).toBe('');
  });

  it('translates a quality-check paragraph assembled from several engine sentences', () => {
    useLangStore.getState().setLang('pl');
    const en = 'Band-pass 0.01–0.1 Hz at TR 2 s (Nyquist 0.250 Hz). 12 of 200 volumes (6.0%) crossed a threshold, '
      + 'the worst at volume 45 (std-DVARS 3.21). They were removed, leaving 188 volumes. '
      + 'Mean framewise displacement 0.12 mm, peaking at 0.50 mm. Temporal variance inside the brain fell by 40.0%.';
    expect(tb(en)).toBe('Filtr pasmowy 0.01–0.1 Hz przy TR 2 s (Nyquist 0.250 Hz). Próg przekroczyło 12 z 200 wolumenów (6.0%), '
      + 'najgorszy był wolumen 45 (std-DVARS 3.21). Zostały usunięte; pozostało 188 wolumenów. '
      + 'Średnie przemieszczenie między wolumenami 0.12 mm, maksymalnie 0.50 mm. Wariancja czasowa wewnątrz mózgu spadła o 40.0%.');
    const motion = 'Mean framewise displacement 0.31 mm (moderate), peaking at 1.20 mm. 3 of 150 volumes crossed 0.5 mm and 20 crossed 0.2 mm. '
      + 'Scrub or censor them in the Denoising tab. The largest single translation was 1.10 mm and the largest rotation 0.80°.';
    expect(tb(motion)).toBe('Średnie przemieszczenie między wolumenami 0.31 mm (umiarkowane), maksymalnie 1.20 mm. Próg 0,5 mm przekroczyło 3 z 150 wolumenów, a próg 0,2 mm — 20. '
      + 'Usuń je scrubbingiem lub ocenzuruj na karcie Odszumianie. Największe pojedyncze przesunięcie wyniosło 1.10 mm, a największy obrót 0.80°.');
  });
});

/** Structure of a value with the words blanked out: what must not differ between languages. */
const ID_FIELDS = new Set(['key', 'id', 'code', 'value', 'type', 'unit', 'tone', 'anchor', 'page', 'color',
  'abbreviation', 'url', 'urlLabel', 'kind', 'from', 'to', 'hemisphere', 'optional', 'default', 'advanced', 'nullable']);
function shape(v: unknown, field = ''): unknown {
  if (Array.isArray(v)) return v.map((x) => shape(x, field));
  if (v && typeof v === 'object') {
    return Object.fromEntries(Object.keys(v).sort().map((k) => [k, shape((v as Record<string, unknown>)[k], k)]));
  }
  if (typeof v === 'string') return ID_FIELDS.has(field) ? v : '·';
  return v;
}

describe('bilingual copy objects', () => {
  const objects: Record<string, unknown> = {
    STEP_COPY, SKIP_REASONS, VERDICT_COPY, STATE_LABEL, LANE_LABEL, PREPROCESSING_STEPS, QC_METRIC_GLOSSARY,
    QC_PLOT_GLOSSARY, GLOSSARY, PAGE_LABEL, TOUR, RESOURCE_TOOLS, EDU_ATLASES, NETWORK_NOTES, EDU_NETWORKS,
    MEASURE_COPY, PANEL_NOTES, POLICY_COPY,
  };
  for (const [name, obj] of Object.entries(objects)) {
    it(`${name}: Polish has the same keys, ids and numbers as English, and different words`, () => {
      useLangStore.getState().setLang('en');
      const en = JSON.parse(JSON.stringify(obj));
      useLangStore.getState().setLang('pl');
      const pl = JSON.parse(JSON.stringify(obj));
      expect(shape(pl)).toEqual(shape(en));
      expect(JSON.stringify(pl)).not.toEqual(JSON.stringify(en));
    });
  }

  it('array copy behaves like an array in both languages', () => {
    useLangStore.getState().setLang('pl');
    expect(Array.isArray(TOUR)).toBe(true);
    expect(TOUR.map((s) => s.title)[0]).toBe('Witaj w Niarb');
    expect([...SKIP_REASONS].length).toBe(SKIP_REASONS.length);
  });
});
