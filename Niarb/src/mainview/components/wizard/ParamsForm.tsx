import { useState } from 'react';
import { ChevronDown, ChevronRight, RotateCcw } from 'lucide-react';
import type { ParamSpec } from './wizardCopy';
import { t } from '../../i18n';

interface Props {
  specs: ParamSpec[];
  values: Record<string, unknown>;
  defaults: Record<string, unknown>;
  onChange: (patch: Record<string, unknown>) => void;
  disabled?: boolean;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function Field({ spec, value, dflt, onChange, disabled }: {
  spec: ParamSpec; value: unknown; dflt: unknown; onChange: (v: unknown) => void; disabled?: boolean;
}) {
  const id = `param-${spec.key}`;
  const changed = dflt !== undefined && !same(value, dflt);
  const off = spec.nullable && (value === null || value === undefined);
  return (
    <div className="py-2.5 border-b border-line-soft last:border-b-0">
      <div className="flex items-center justify-between gap-3">
        <label htmlFor={id} className="text-sm text-ink">
          {spec.label}
          {spec.unit && <span className="text-ink-muted"> ({spec.unit})</span>}
        </label>
        <div className="flex items-center gap-2">
          {changed ? (
            <button
              type="button"
              onClick={() => onChange(dflt)}
              disabled={disabled}
              className="inline-flex items-center gap-1 text-[11px] text-accent-text hover:underline"
            >
              <RotateCcw size={11} /> {t('reset to default')}
            </button>
          ) : (
            dflt !== undefined && <span className="text-[11px] px-1.5 py-0.5 rounded-token bg-surface-3 text-ink-muted">{t('default')}</span>
          )}
          {spec.type === 'boolean' && (
            <input
              id={id}
              type="checkbox"
              checked={!!value}
              disabled={disabled}
              onChange={(e) => onChange(e.target.checked)}
              className="h-4 w-4 accent-accent"
            />
          )}
          {spec.type === 'select' && (
            <select
              id={id}
              value={String(value ?? '')}
              disabled={disabled}
              onChange={(e) => {
                const opt = spec.options?.find((o) => String(o.value) === e.target.value);
                onChange(opt ? opt.value : e.target.value);
              }}
              className="rounded-token border border-line bg-surface-2 px-2 py-1 text-sm text-ink focus-visible:ring-2 focus-visible:ring-accent"
            >
              {spec.options?.map((o) => (
                <option key={String(o.value)} value={String(o.value)}>{o.label}</option>
              ))}
            </select>
          )}
          {spec.type === 'number' && (
            <>
              {spec.nullable && (
                <label className="flex items-center gap-1 text-[11px] text-ink-muted">
                  <input
                    type="checkbox"
                    checked={!off}
                    disabled={disabled}
                    onChange={(e) => onChange(e.target.checked ? (dflt ?? spec.min ?? 1) : null)}
                    className="h-3.5 w-3.5 accent-accent"
                  />
                  {t('on')}
                </label>
              )}
              <input
                id={id}
                type="number"
                min={spec.min}
                max={spec.max}
                step={spec.step}
                value={off ? '' : Number(value ?? '')}
                disabled={disabled || off}
                onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))}
                className="w-24 rounded-token border border-line bg-surface-2 px-2 py-1 text-sm font-mono tabular-nums text-ink text-right focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50"
              />
            </>
          )}
        </div>
      </div>
      {spec.type === 'number' && spec.min !== undefined && spec.max !== undefined && !off && (
        <input
          type="range"
          aria-hidden
          tabIndex={-1}
          min={spec.min}
          max={spec.max}
          step={spec.step}
          value={Number(value ?? spec.min)}
          disabled={disabled}
          onChange={(e) => onChange(Number(e.target.value))}
          className="mt-1.5 w-full accent-accent"
        />
      )}
      <p className="mt-1 text-xs text-ink-muted leading-relaxed">{spec.help}</p>
    </div>
  );
}

/** Controls with a default marker, a reset link and the consequence of changing them. */
export function ParamsForm({ specs, values, defaults, onChange, disabled }: Props) {
  const [adv, setAdv] = useState(false);
  const basic = specs.filter((s) => !s.advanced);
  const advanced = specs.filter((s) => s.advanced);
  if (!specs.length) {
    return <p className="text-sm text-ink-muted">{t('This step has no settings to choose — it runs the same way on every scan.')}</p>;
  }
  return (
    <div>
      {basic.map((s) => (
        <Field key={s.key} spec={s} value={values[s.key]} dflt={defaults[s.key]} disabled={disabled}
          onChange={(v) => onChange({ [s.key]: v })} />
      ))}
      {advanced.length > 0 && (
        <div className="mt-1">
          <button
            type="button"
            onClick={() => setAdv(!adv)}
            aria-expanded={adv}
            className="flex items-center gap-1 py-1.5 text-xs text-ink-muted hover:text-ink"
          >
            {adv ? <ChevronDown size={13} /> : <ChevronRight size={13} />} {t('Advanced ({n})', { n: advanced.length })}
          </button>
          {adv && advanced.map((s) => (
            <Field key={s.key} spec={s} value={values[s.key]} dflt={defaults[s.key]} disabled={disabled}
              onChange={(v) => onChange({ [s.key]: v })} />
          ))}
        </div>
      )}
    </div>
  );
}
