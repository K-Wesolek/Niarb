import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Code2,
  Eye,
  Info,
  XCircle,
} from 'lucide-react';
import { QcPlotModal, formatMetric } from '../preprocessing/QcPanel';
import { QC_METRIC_GLOSSARY, metricLabel } from '../preprocessing/qcGlossary';
import { workflowApi, type QcVerdict, type StepView, type Verdict, type VerdictReason } from '../../services/workflowApi';
import { STEP_COPY } from './wizardCopy';
import { N_, getLang, t, tb } from '../../i18n';

const RANK = { pass: 1, warn: 2, fail: 3 } as const;

/**
 * The verdict headline in the current language. The engine writes it in
 * English from the same reasons (qc/thresholds.py `evaluate`), so in Polish it
 * is rebuilt from them rather than pattern-matched.
 */
export function verdictHeadline(v: QcVerdict | null | undefined): string {
  if (!v) return '';
  const rs = v.reasons ?? [];
  if (getLang() !== 'pl' || !rs.length) return tb(v.headline);
  if (v.level === 'pass') {
    return t('All measured values are within the expected ranges: {list}.', {
      list: rs.slice(0, 3).map((r) => `${tb(r.label).toLowerCase()} ${tb(r.display)}`).join('; '),
    });
  }
  const worst = rs.reduce((a, b) => (RANK[b.level] > RANK[a.level] ? b : a));
  const basis = worst.basis === 'H' && !/heuristic/i.test(worst.source) ? ` — ${t('Niarb heuristic')}` : '';
  return `${tb(worst.label)} ${tb(worst.display)} (${tb(worst.expected)}; ${tb(worst.source)}${basis}).`;
}

const LEVEL = {
  pass: { icon: CheckCircle2, text: N_('Pass'), box: 'border-signal-pos bg-signal-pos-soft', ic: 'text-signal-pos' },
  warn: { icon: AlertTriangle, text: N_('Warning — look closer'), box: 'border-signal-warn bg-signal-warn-soft', ic: 'text-signal-warn' },
  fail: { icon: XCircle, text: N_('Fail'), box: 'border-signal-neg bg-signal-neg-soft', ic: 'text-signal-neg' },
  review: { icon: Eye, text: N_('Check the overlay'), box: 'border-accent bg-accent-soft', ic: 'text-accent' },
  none: { icon: Info, text: N_('No verdict'), box: 'border-line bg-surface-3', ic: 'text-ink-muted' },
} as const;

const DOT: Record<string, string> = { pass: 'bg-signal-pos', warn: 'bg-signal-warn', fail: 'bg-signal-neg' };

function ReasonRow({ r }: { r: VerdictReason }) {
  const [open, setOpen] = useState(false);
  const g = QC_METRIC_GLOSSARY[r.metric];
  return (
    <>
      <tr className="border-b border-line-soft">
        <td className="py-1.5 pr-2">
          <button onClick={() => setOpen(!open)} className="flex items-center gap-1 text-left text-ink hover:text-accent-text" aria-expanded={open}>
            {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />} {tb(r.label)}
          </button>
        </td>
        <td className="py-1.5 pr-2 font-mono tabular-nums text-ink">{tb(r.display)}</td>
        <td className="py-1.5 pr-2 text-ink-muted">{tb(r.expected.replace('expected ', ''))}</td>
        <td className="py-1.5 pr-2 text-ink-muted">
          {tb(r.source)}
          {r.basis === 'H' && !/heuristic/i.test(r.source) && <span className="ml-1 rounded-token bg-surface-3 px-1 text-[11px]">{t('Niarb heuristic')}</span>}
        </td>
        <td className="py-1.5">
          <span className="inline-flex items-center gap-1.5">
            <span className={`h-2 w-2 rounded-full ${DOT[r.level]}`} aria-hidden />
            <span className="text-ink-muted">{t(r.level)}</span>
          </span>
        </td>
      </tr>
      {open && (
        <tr className="border-b border-line-soft bg-surface-3">
          <td colSpan={5} className="px-3 py-2 text-ink-muted leading-relaxed">
            {g ? <><b className="text-ink">{t('What it is.')}</b> {g.meaning} {g.reading && <><b className="text-ink"> {t('How to read it.')}</b> {g.reading}</>}</> : null}
            {r.cause && r.level !== 'pass' && <p className="mt-1"><b className="text-ink">{t('Likely cause.')}</b> {tb(r.cause)}</p>}
          </td>
        </tr>
      )}
    </>
  );
}

interface Props {
  step: StepView;
  onAttest: (answer: 'match' | 'mismatch') => void;
  onAcknowledge: (reason: string) => void;
  onAdjust: () => void;
}

export function QcSection({ step, onAttest, onAcknowledge, onAdjust }: Props) {
  const rec = step.record;
  const qc = rec?.qc;
  const [zoom, setZoom] = useState<{ url: string; title: string; caption: string } | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [showCode, setShowCode] = useState(false);
  const [reason, setReason] = useState('');
  if (!rec) return null;
  if (!qc) return <p className="text-sm text-ink-muted">{t('This step has no quality check.')}</p>;
  if (qc.status === 'failed') {
    return (
      <p className="text-sm text-ink">
        {t('The step succeeded — only the quality check failed ({error}), so the output file is fine.', { error: tb(qc.error) })}
      </p>
    );
  }
  const v = qc.verdict;
  const display: Verdict = (step.verdict ?? v?.level ?? 'none') as Verdict;
  const L = LEVEL[display];
  const Icon = L.icon;
  const numeric = v?.level ?? 'none';
  const attested = rec.attestation;
  const ack = rec.acknowledged;
  const reasonsSet = new Set((v?.reasons ?? []).map((r) => r.metric));
  const other = Object.entries(qc.metrics || {}).filter(([k]) => !reasonsSet.has(k));

  return (
    <div className="space-y-4">
      {/* ---- verdict first */}
      <div className={`rounded-xl border-l-4 border ${L.box} p-4`} role="status">
        <div className="flex items-start gap-3">
          <Icon size={20} className={`${L.ic} mt-0.5 shrink-0`} aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-ink">{t(L.text)}</p>
            <p className="mt-0.5 text-sm text-ink leading-relaxed">{verdictHeadline(v)}</p>
            {v?.cause && numeric !== 'pass' && (
              <p className="mt-1 text-sm text-ink-muted leading-relaxed"><b className="text-ink">{t('Likely cause.')}</b> {tb(v.cause)}</p>
            )}
            {step.visual && (
              <div className="mt-3 rounded-lg bg-surface-2 border border-line p-3">
                <p className="text-sm text-ink">{STEP_COPY[step.id]?.attest}</p>
                <p className="mt-0.5 text-xs text-ink-muted">
                  {t('The numbers above inform this, but only you can look. Your answer is recorded in the notebook.')}
                </p>
                {attested ? (
                  <p className="mt-2 text-sm text-ink">
                    {t('You answered')}{' '}<b>{attested.answer === 'match' ? t('yes, it matches') : t('no, it does not match')}</b>.{' '}
                    <button onClick={() => onAttest(attested.answer === 'match' ? 'mismatch' : 'match')} className="text-accent-text hover:underline text-xs">
                      {t('change answer')}
                    </button>
                  </p>
                ) : (
                  <div className="mt-2 flex flex-wrap gap-2">
                    <button onClick={() => onAttest('match')} className="rounded-lg bg-accent px-3 py-1.5 text-sm text-on-accent hover:opacity-90 focus-visible:ring-2 focus-visible:ring-accent">
                      {t('Yes, it matches')}
                    </button>
                    <button onClick={() => { onAttest('mismatch'); onAdjust(); }} className="rounded-lg border border-line px-3 py-1.5 text-sm text-ink hover:bg-surface-3">
                      {t('No — adjust the settings')}
                    </button>
                  </div>
                )}
              </div>
            )}
            {(numeric === 'warn' || numeric === 'fail') && (
              <div className="mt-3">
                {ack ? (
                  <p className="text-xs text-ink-muted">
                    {t('You chose to continue')}{ack.reason ? `: “${ack.reason}”` : ''}. {t('This is recorded in the notebook.')}
                  </p>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      placeholder={numeric === 'fail' ? t('Why continue anyway? (required, goes into your methods)') : t('Note for the notebook (optional)')}
                      className="min-w-[16rem] flex-1 rounded-token border border-line bg-surface-2 px-2 py-1.5 text-sm text-ink placeholder:text-ink-muted"
                      aria-label={t('Reason for continuing')}
                    />
                    <button
                      disabled={numeric === 'fail' && !reason.trim()}
                      onClick={() => onAcknowledge(reason.trim())}
                      className="rounded-lg border border-line px-3 py-1.5 text-sm text-ink hover:bg-surface-3 disabled:opacity-40"
                    >
                      {t('Continue anyway')}
                    </button>
                    <button onClick={onAdjust} className="rounded-lg border border-line px-3 py-1.5 text-sm text-ink hover:bg-surface-3">
                      {t('Change the settings')}
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ---- the pictures */}
      {qc.plots?.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {qc.plots.map((p) => {
            const url = workflowApi.plotUrl(p.url);
            return (
              <figure key={p.name} className="rounded-lg border border-viewer-line bg-viewer-bg p-1.5">
                <button className="block w-full" onClick={() => setZoom({ url, title: tb(p.title), caption: tb(p.caption) })} aria-label={t('Enlarge: {title}', { title: tb(p.title) })}>
                  <img src={url} alt={`${tb(p.title)}. ${tb(p.caption)}`} className="w-full rounded" loading="lazy" />
                </button>
                <figcaption className="px-1 pt-1.5 pb-0.5">
                  <span className="block text-xs font-medium text-viewer-text">{tb(p.title)}</span>
                  <span className="block text-[11px] text-viewer-text-muted leading-snug">{tb(p.caption)}</span>
                </figcaption>
              </figure>
            );
          })}
        </div>
      )}

      {/* ---- the numbers, each against its threshold */}
      {v && v.reasons.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <caption className="text-left text-xs font-semibold text-ink mb-1">{t('What was measured, against what')}</caption>
            <thead>
              <tr className="text-left text-ink-muted border-b border-line">
                <th scope="col" className="py-1 pr-2 font-medium">{t('Measure')}</th>
                <th scope="col" className="py-1 pr-2 font-medium">{t('Value')}</th>
                <th scope="col" className="py-1 pr-2 font-medium">{t('Expected')}</th>
                <th scope="col" className="py-1 pr-2 font-medium">{t('Source')}</th>
                <th scope="col" className="py-1 font-medium">{t('Verdict')}</th>
              </tr>
            </thead>
            <tbody>{v.reasons.map((r) => <ReasonRow key={r.metric + r.label} r={r} />)}</tbody>
          </table>
        </div>
      )}

      {qc.interpretation && <p className="text-sm text-ink leading-relaxed">{tb(qc.interpretation)}</p>}

      <div className="flex flex-wrap gap-4 text-xs">
        {other.length > 0 && (
          <button onClick={() => setShowAll(!showAll)} className="flex items-center gap-1 text-ink-muted hover:text-ink" aria-expanded={showAll}>
            {showAll ? <ChevronDown size={12} /> : <ChevronRight size={12} />} {t('All measurements ({n})', { n: other.length })}
          </button>
        )}
        {qc.code && (
          <button onClick={() => setShowCode(!showCode)} className="flex items-center gap-1 text-ink-muted hover:text-ink" aria-expanded={showCode}>
            <Code2 size={12} /> {t('Show the code that made this')}
          </button>
        )}
        {qc.package && <span className="text-ink-muted">{t('made with {pkg}', { pkg: qc.package })}</span>}
      </div>
      {showAll && (
        <table className="text-xs">
          <tbody>
            {other.map(([k, val]) => (
              <tr key={k} className="border-b border-line-soft">
                <td className="py-1 pr-4 text-ink-muted" title={QC_METRIC_GLOSSARY[k]?.meaning}>{metricLabel(k)}</td>
                <td className="py-1 font-mono tabular-nums text-ink">{formatMetric(val)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {showCode && (
        <pre className="overflow-x-auto rounded-lg bg-viewer-bg p-3 text-[11px] leading-relaxed text-viewer-text">{qc.code}</pre>
      )}
      {qc.references?.length > 0 && (
        <p className="text-[11px] text-ink-muted">{t('References:')}{' '}{qc.references.join(' · ')}</p>
      )}
      {zoom && <QcPlotModal plot={zoom} onClose={() => setZoom(null)} />}
    </div>
  );
}
