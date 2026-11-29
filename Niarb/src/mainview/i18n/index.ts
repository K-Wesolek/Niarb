import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { PL } from './pl';
import { PL_BACKEND_TEMPLATES } from './pl/backend';

/**
 * Two interface languages: Polish (default) and English.
 *
 * The English text in the source *is* the key: `t('Run step')` returns the
 * Polish entry from `./pl` when Polish is on, and the English text itself
 * otherwise — so a missing entry falls back to readable English, never to a
 * key. `{name}` placeholders are filled from `vars` in both languages.
 *
 * Changing the language remounts the page tree (see App.tsx), so plain calls
 * to `t()` during render are enough — no hook per component.
 *
 * Long structured copy (glossaries, tour steps, step catalogues) is written
 * as a parallel Polish object and exposed through `bilingual()`.
 */
export type Lang = 'pl' | 'en';

interface LangStore {
  lang: Lang;
  setLang: (lang: Lang) => void;
}

export const useLangStore = create<LangStore>()(
  persist(
    (set) => ({
      lang: 'pl',
      setLang: (lang) => set({ lang }),
    }),
    { name: 'niarb-lang', version: 1 },
  ),
);

export const getLang = (): Lang => useLangStore.getState().lang;
export const useLang = (): Lang => useLangStore((s) => s.lang);

type Vars = Record<string, string | number | null | undefined>;

function fill(text: string, vars?: Vars): string {
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k] ?? '') : m));
}

/** Translate an English UI string (the key) into the current language. */
export function t(en: string, vars?: Vars): string {
  const text = getLang() === 'pl' ? PL[en] ?? en : en;
  return fill(text, vars);
}

interface Rule { re: RegExp; names: string[]; pl: string }

const escapeRe = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * 'Median DVARS is {v}.' -> /^Median DVARS is (…)\.$/ with slot names. A slot
 * matches within one sentence, except a slot that is itself a sentence (it
 * ends the template, or the template goes on with a new sentence after it) —
 * so a leading number can never swallow the sentence before it.
 */
const IN_SENTENCE = '((?:(?![.!?:;]\\s+[A-Z0-9“"(\\[])[\\s\\S])+?)';
const ANY = '([\\s\\S]+?)';
function compile([en, pl]: readonly [string, string]): Rule {
  const names: string[] = [];
  const parts = en.split(/(\{\w+\})/);
  const body = parts.map((part, i) => {
    const m = part.match(/^\{(\w+)\}$/);
    if (!m) return escapeRe(part);
    names.push(m[1]);
    const next = parts[i + 1] ?? '';
    const sentence = i === parts.length - 2 && next === '' ? true : /^ [A-Z“"(]/.test(next);
    return sentence ? ANY : IN_SENTENCE;
  }).join('');
  return { re: new RegExp(`^${body}$`), names, pl };
}

let rules: Rule[] | null = null;

function lookup(text: string): string | null {
  const hit = PL[text];
  if (hit !== undefined) return hit;
  rules ??= PL_BACKEND_TEMPLATES.map(compile);
  for (const r of rules) {
    const m = text.match(r.re);
    if (!m) continue;
    const vals: Record<string, string> = {};
    r.names.forEach((n, i) => { vals[n] = m[i + 1]; });
    // {name|t} in the Polish template: the captured words are themselves translated.
    return r.pl.replace(/\{(\w+)(\|t)?\}/g, (all, n, tr) => (n in vals ? (tr ? tb(vals[n]) : vals[n]) : all));
  }
  return null;
}

/** A sentence or clause, also when it ends in punctuation its entry does not have. */
function backendOne(text: string): string | null {
  const hit = lookup(text);
  if (hit !== null) return hit;
  const m = text.match(/^([\s\S]*?)([.;:,])$/);
  if (m) {
    const core = lookup(m[1]);
    if (core !== null) return core.replace(/[.;:,]$/, '') + m[2];
  }
  return null;
}

/** Clauses joined by '; ' (the engine assembles some notes that way). */
function clauses(text: string): string | null {
  const bits = text.split('; ');
  if (bits.length < 2) return null;
  const out = bits.map((b) => backendOne(b));
  if (out.every((x) => x === null)) return null;
  return out.map((x, i) => x ?? bits[i]).join('; ');
}

/**
 * Translate text the analysis engine wrote (step titles, notes, warnings,
 * quality-check verdicts). Exact entries first, then the templates in
 * `./pl/backend` for sentences with numbers in them. A paragraph with no
 * entry as a whole is cut into sentences and the longest run of sentences
 * that has an entry is translated at each position; a sentence without one
 * is tried clause by clause. Anything unknown stays as the engine wrote it.
 */
export function tb(text: string | null | undefined): string {
  if (!text) return text ?? '';
  if (getLang() !== 'pl') return text;
  const trimmed = text.trim();
  const whole = backendOne(trimmed) ?? clauses(trimmed);
  if (whole !== null) return whole;
  const parts = trimmed.split(/(?<=[.!?:;])\s+(?=[A-Z0-9“"(\[])/);
  if (parts.length < 2) return text;
  const out: string[] = [];
  for (let i = 0; i < parts.length; ) {
    let k = parts.length;
    let hit: string | null = null;
    for (; k > i; k--) {
      if (k - i === parts.length) continue;
      hit = backendOne(parts.slice(i, k).join(' '));
      if (hit !== null) break;
    }
    if (hit !== null) { out.push(hit); i = k; } else { out.push(clauses(parts[i]) ?? parts[i]); i += 1; }
  }
  return out.join(' ');
}

/** Marks a string for translation without translating it (for module-level
 *  constants that are passed through `t()` later, at render time). */
export const N_ = (en: string): string => en;

/**
 * Pick the right form for a count. English: one / other. Polish: one (1),
 * few (2–4, 22–24 …), many (everything else).
 *   tn(n, ['{n} file', '{n} files'], ['{n} plik', '{n} pliki', '{n} plików'])
 */
export function tn(n: number, en: [string, string], pl: [string, string, string]): string {
  let form: string;
  if (getLang() === 'pl') {
    const m10 = n % 10;
    const m100 = n % 100;
    form = n === 1 ? pl[0] : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? pl[1] : pl[2];
  } else {
    form = n === 1 ? en[0] : en[1];
  }
  return fill(form, { n });
}

/**
 * One object, two languages: property reads go to the Polish or English
 * version depending on the current language. `pl` must have the same shape
 * as `en` (the type checker enforces it), so existing call sites keep working.
 */
export function bilingual<T extends object>(en: T, pl: T): T {
  return new Proxy(en, {
    get(_target, prop) {
      const src = getLang() === 'pl' ? pl : en;
      const value = Reflect.get(src, prop, src);
      return typeof value === 'function' ? value.bind(src) : value;
    },
    has(_target, prop) {
      return Reflect.has(getLang() === 'pl' ? pl : en, prop);
    },
    ownKeys() {
      return Reflect.ownKeys(getLang() === 'pl' ? pl : en);
    },
    getOwnPropertyDescriptor(target, prop) {
      const d = Reflect.getOwnPropertyDescriptor(getLang() === 'pl' ? pl : en, prop);
      // Proxy invariant: a non-configurable property of the target (an
      // array's `length`) must be reported as such.
      const own = Reflect.getOwnPropertyDescriptor(target, prop);
      return d ? { ...d, configurable: own ? own.configurable : true } : d;
    },
  });
}
