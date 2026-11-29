import { useMemo, useState } from 'react';
import { Check, ChevronDown, ChevronRight, Copy } from 'lucide-react';
import { t as tr, tn } from '../../i18n';

const KEYWORDS = new Set([
  'False', 'None', 'True', 'and', 'as', 'assert', 'async', 'await', 'break', 'class', 'continue', 'def', 'del',
  'elif', 'else', 'except', 'finally', 'for', 'from', 'global', 'if', 'import', 'in', 'is', 'lambda', 'nonlocal',
  'not', 'or', 'pass', 'raise', 'return', 'try', 'while', 'with', 'yield',
]);
const TOKEN =
  /(#[^\n]*)|('''[\s\S]*?'''|"""[\s\S]*?"""|'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*")|(\b\d+(?:\.\d+)?(?:e[-+]?\d+)?\b)|(\b[A-Za-z_][A-Za-z0-9_]*\b)/g;

type Tok = { text: string; cls?: string };

/** Minimal Python highlighting — the same token rules as the HTML report. */
export function tokenizePython(src: string): Tok[] {
  const out: Tok[] = [];
  let last = 0;
  for (const m of src.matchAll(TOKEN)) {
    const i = m.index ?? 0;
    if (i > last) out.push({ text: src.slice(last, i) });
    const [whole, comment, str, num, name] = m;
    if (comment) out.push({ text: whole, cls: 'text-ink-muted italic' });
    else if (str) out.push({ text: whole, cls: 'text-[color:var(--code-string)]' });
    else if (num) out.push({ text: whole, cls: 'text-[color:var(--code-number)]' });
    else if (name && KEYWORDS.has(name)) out.push({ text: whole, cls: 'text-[color:var(--code-keyword)] font-medium' });
    else if (name && src[i + whole.length] === '(') out.push({ text: whole, cls: 'text-[color:var(--code-call)]' });
    else out.push({ text: whole });
    last = i + whole.length;
  }
  if (last < src.length) out.push({ text: src.slice(last) });
  return out;
}

export function CodeBlock({ code, collapsible = true, label = tr('Code that reproduces this step') }: {
  code: string;
  collapsible?: boolean;
  label?: string;
}) {
  const [open, setOpen] = useState(!collapsible);
  const [copied, setCopied] = useState(false);
  const toks = useMemo(() => (open ? tokenizePython(code) : []), [code, open]);
  const lines = code.split('\n').length;
  return (
    <div className="mt-2">
      <div className="flex items-center justify-between gap-2">
        {collapsible ? (
          <button onClick={() => setOpen(!open)} aria-expanded={open}
            className="inline-flex items-center gap-1 text-xs text-accent-text hover:underline">
            {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />} {label} · {tn(lines, ['{n} line', '{n} lines'], ['{n} wiersz', '{n} wiersze', '{n} wierszy'])}
          </button>
        ) : <span className="text-xs text-ink-muted">{label}</span>}
        {open && (
          <button onClick={() => { navigator.clipboard?.writeText(code); setCopied(true); setTimeout(() => setCopied(false), 1200); }}
            className="inline-flex items-center gap-1 text-xs text-ink-muted hover:text-ink" aria-label={tr('Copy the code')}>
            {copied ? <Check size={12} /> : <Copy size={12} />} {copied ? tr('Copied') : tr('Copy')}
          </button>
        )}
      </div>
      {open && (
        <pre className="mt-1.5 overflow-x-auto rounded-lg border border-line bg-surface-3 px-3 py-2.5 font-mono text-xs leading-relaxed text-ink">
          <code>{toks.map((t, i) => (t.cls ? <span key={i} className={t.cls}>{t.text}</span> : t.text))}</code>
        </pre>
      )}
    </div>
  );
}
