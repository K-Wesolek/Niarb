import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, X } from 'lucide-react';
import { useAppStore } from '../../stores/appStore';
import { usePersistentState, useUiStateStore } from '../../stores/uiStateStore';
import { PAGE_LABEL, TOUR } from './tourSteps';
import { t as tr } from '../../i18n';

const W = 360;
const GAP = 14;
const EDGE = 12;

/** Open the tour from its first step (the "Tour" button in the sidebar). */
export function startTour() {
  const s = useUiStateStore.getState();
  s.setValue('tour.step', 0);
  s.setValue('tour.done', false);
}

type Box = { top: number; left: number; width: number; height: number };
const sameBox = (a: Box | null, b: Box | null) =>
  a === b || (!!a && !!b && a.top === b.top && a.left === b.left && a.width === b.width && a.height === b.height);

/** Where the card goes: beside the highlighted element if there is room, else below/above, else in a corner. */
function place(box: Box | null, h: number): { top: number; left: number } {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const clampTop = (t: number) => Math.max(EDGE, Math.min(t, vh - h - EDGE));
  const clampLeft = (l: number) => Math.max(EDGE, Math.min(l, vw - W - EDGE));
  if (!box) return { top: clampTop((vh - h) / 2), left: clampLeft((vw - W) / 2) };
  const right = box.left + box.width;
  const bottom = box.top + box.height;
  if (box.width < vw * 0.5 && right + GAP + W <= vw - EDGE) return { top: clampTop(box.top), left: right + GAP };
  if (box.width < vw * 0.5 && box.left - GAP - W >= EDGE) return { top: clampTop(box.top), left: box.left - GAP - W };
  if (bottom + GAP + h <= vh - EDGE) return { top: bottom + GAP, left: clampLeft(box.left) };
  if (box.top - GAP - h >= EDGE) return { top: box.top - GAP - h, left: clampLeft(box.left) };
  return { top: vh - h - 24, left: vw - W - 24 };
}

/**
 * Guided tour of every page (optional improvements A-2). It switches to the
 * page each step talks about, highlights the part it explains, and can be
 * walked back and forth. Shown once on first start; restart from the sidebar.
 */
export function Tour() {
  const [done, setDone] = usePersistentState('tour.done', false);
  const [stored, setStep] = usePersistentState('tour.step', 0);
  const i = Math.max(0, Math.min(stored, TOUR.length - 1));
  const step = TOUR[i];
  const dir = useRef<1 | -1>(1);
  const [box, setBox] = useState<Box | null>(null);
  const [h, setH] = useState(220);
  const [ready, setReady] = useState(false);
  const [missing, setMissing] = useState(false);
  const card = useRef<HTMLDivElement>(null);

  const go = (d: 1 | -1) => {
    dir.current = d;
    const n = i + d;
    if (n < 0) return;
    if (n >= TOUR.length) return finish();
    setStep(n);
  };
  const finish = () => {
    setDone(true);
    setStep(0);
  };

  // Go to the page this step is about.
  useEffect(() => {
    if (done || !step.page) return;
    const app = useAppStore.getState();
    if (app.currentPage !== step.page) app.setCurrentPage(step.page);
  }, [done, i, step.page]);

  // Follow the highlighted element (pages mount and lay out after a moment).
  useEffect(() => {
    if (done) return;
    setReady(!step.anchor);
    setMissing(false);
    setBox(null);
    const t0 = Date.now();
    let scrolled = false;
    let last: Box | null = null;
    const show = (el: HTMLElement | null, isMissing: boolean) => {
      const r = el?.getBoundingClientRect();
      const next = el && r && r.width > 0 && r.height > 0 ? { top: r.top, left: r.left, width: r.width, height: r.height } : null;
      if (!sameBox(last, next)) setBox((last = next));
      setMissing(isMissing);
      setReady(true);
    };
    const tick = () => {
      if (!step.anchor) return;
      const el = document.querySelector(step.anchor) as HTMLElement | null;
      const r = el?.getBoundingClientRect();
      if (el && r && r.width > 0 && r.height > 0) {
        if (!scrolled) {
          scrolled = true;
          el.scrollIntoView({ block: 'nearest' });
        }
        return show(el, false);
      }
      if (Date.now() - t0 < 700) return; // the page is still mounting
      if (step.missing && step.page) {
        return show(document.querySelector(`[data-tour="nav-${step.page}"]`) as HTMLElement | null, true);
      }
      if (step.optional) {
        // Not part of the app in its current state (e.g. no project yet): move on.
        const n = i + dir.current;
        setStep(n >= 0 && n < TOUR.length ? n : i - dir.current);
        return;
      }
      show(null, false);
    };
    tick();
    const id = window.setInterval(tick, 150);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [done, i]);

  useLayoutEffect(() => {
    const ch = card.current?.offsetHeight;
    if (ch && ch !== h) setH(ch);
  });

  useEffect(() => {
    if (done) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;
      if (e.key === 'Escape') finish();
      else if (e.key === 'ArrowRight') go(1);
      else if (e.key === 'ArrowLeft') go(-1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (done) return null;
  const pos = place(box, h);
  const last = i === TOUR.length - 1;
  const section = step.page ? PAGE_LABEL[step.page] : null;

  return (
    <>
      {/* Dim everything except the part being explained; clicks pass through. */}
      <div
        aria-hidden
        className="pointer-events-none fixed z-[59] rounded-lg motion-safe:transition-all motion-safe:duration-200"
        style={
          box
            ? {
                top: box.top - 4, left: box.left - 4, width: box.width + 8, height: box.height + 8,
                boxShadow: '0 0 0 2px var(--accent), 0 0 0 9999px rgb(0 0 0 / 0.45)',
              }
            : { inset: 0, background: 'rgb(0 0 0 / 0.45)' }
        }
      />
      <div
        ref={card}
        role="dialog"
        aria-modal="false"
        aria-labelledby="tour-title"
        aria-describedby="tour-body"
        className={`fixed z-[60] rounded-xl border border-accent bg-surface-2 p-4 shadow-2xl ${ready ? '' : 'invisible'}`}
        style={{ top: pos.top, left: pos.left, width: W }}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            {section && <p className="text-[11px] font-medium uppercase tracking-wide text-accent-text">{section}</p>}
            <h2 id="tour-title" className="text-sm font-semibold text-ink">{step.title}</h2>
          </div>
          <button onClick={finish} aria-label={tr('Close the tour')} title={tr('Close (Esc)')} className="text-ink-muted hover:text-ink"><X size={15} /></button>
        </div>
        <div id="tour-body" className="mt-1.5 text-sm leading-relaxed text-ink">
          <p>{step.body}</p>
          {step.points && (
            <ul className="mt-1.5 list-disc space-y-1 pl-4 text-[13px] text-ink">
              {step.points.map((p) => <li key={p}>{p}</li>)}
            </ul>
          )}
          {missing && step.missing && (
            <p className="mt-2 rounded-lg bg-surface-3 px-2.5 py-1.5 text-xs text-ink-muted">{step.missing}</p>
          )}
        </div>
        <div className="mt-3 h-1 overflow-hidden rounded-full bg-line" aria-hidden>
          <div className="h-full bg-accent motion-safe:transition-all" style={{ width: `${((i + 1) / TOUR.length) * 100}%` }} />
        </div>
        <div className="mt-2.5 flex items-center justify-between">
          <span className="text-xs tabular-nums text-ink-muted">{i + 1} / {TOUR.length}</span>
          <span className="flex items-center gap-2">
            <button onClick={() => go(-1)} disabled={i === 0}
              className="inline-flex items-center gap-1 rounded-lg border border-line px-2.5 py-1.5 text-xs text-ink hover:bg-surface-3 disabled:opacity-40">
              <ArrowLeft size={12} /> {tr('Back')}
            </button>
            <button autoFocus onClick={() => go(1)}
              className="inline-flex items-center gap-1 rounded-lg bg-accent px-3 py-1.5 text-xs font-medium text-on-accent">
              {last ? tr('Finish') : <>{tr('Next')}{' '}<ArrowRight size={12} /></>}
            </button>
          </span>
        </div>
      </div>
    </>
  );
}
