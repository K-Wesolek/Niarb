/**
 * Resources — the established tools, and where Niarb stops.
 *
 * Scrollable, expandable cards. Offline-first in the strict sense: the page
 * fetches nothing, embeds nothing remote, and shows every URL as plain text so
 * it can be read or copied even with no network at all. "Open" hands the link
 * to the user's own browser through `POST /open-url`, whose backend allow-list
 * contains exactly these hosts.
 */
import { useState } from 'react';
import {
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  Link2,
  WifiOff,
} from 'lucide-react';
import { PageLayout } from '../layout/PageLayout';
import { api } from '../../services/api';
import {
  niarbStackNote,
  NIARB_STACK_URL,
  RESOURCE_TOOLS,
  type ResourceTool,
} from './resourcesContent';
import { usePersistentState } from '../../stores/uiStateStore';
import { t as tr } from '../../i18n';

function LinkRow({ tool }: { tool: ResourceTool }) {
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(tool.url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setFailed(tr('Could not reach the clipboard — the address is written out above.'));
    }
  };

  const open = async () => {
    setFailed(null);
    try {
      await api.openUrl(tool.url);
    } catch (err) {
      setFailed(
        `${(err as Error).message}. ${tr('The address is written out here so you can copy it by hand.')}`,
      );
    }
  };

  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-2 flex-wrap">
        <Link2 size={13} className="text-ink-muted flex-shrink-0" />
        <code className="text-[11px] text-ink-muted break-all">{tool.url}</code>
      </div>
      <div className="flex items-center gap-2">
        <button
          onClick={open}
          className="flex items-center gap-1.5 px-2.5 py-1 text-xs rounded-lg bg-accent text-on-accent hover:opacity-90 transition-opacity"
        >
          <ExternalLink size={12} />
          {tr('Open {name}', { name: tool.urlLabel })}
        </button>
        <span className="text-[11px] text-ink-muted">{tr('opens in your browser · needs internet')}</span>
        <button
          onClick={copy}
          className="flex items-center gap-1.5 px-2.5 py-1 text-[11px] rounded-lg bg-surface-3 text-ink hover:bg-surface transition-colors"
        >
          {copied ? <Check size={12} /> : <Copy size={12} />}
          {copied ? tr('Copied') : tr('Copy link')}
        </button>
      </div>
      {failed && <p className="text-[11px] text-signal-warn">{failed}</p>}
    </div>
  );
}

function ToolCard({
  tool,
  expanded,
  onToggle,
}: {
  tool: ResourceTool;
  expanded: boolean;
  onToggle: () => void;
}) {
  return (
    <article className="bg-surface-2 border border-line rounded-xl overflow-hidden">
      <button
        onClick={onToggle}
        aria-expanded={expanded}
        className="w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-surface-3 transition-colors"
      >
        {expanded ? (
          <ChevronDown size={16} className="text-ink-muted flex-shrink-0" />
        ) : (
          <ChevronRight size={16} className="text-ink-muted flex-shrink-0" />
        )}
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-ink">{tool.name}</h3>
          <p className="text-xs text-ink-muted truncate">{tool.tagline}</p>
        </div>
      </button>

      {expanded && (
        <div className="px-4 pb-4 pt-1 space-y-3 border-t border-line-soft">
          <p className="text-xs leading-relaxed text-ink">{tool.what}</p>

          <div>
            <h4 className="text-[11px] uppercase tracking-wide text-ink-muted mb-1">
              {tr('What it is genuinely good at')}
            </h4>
            <ul className="space-y-1">
              {tool.goodAt.map((item) => (
                <li key={item} className="flex gap-2 text-xs text-ink">
                  <span className="text-accent-text">•</span>
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="rounded-lg bg-accent-soft/40 border border-line-soft p-2.5">
            <h4 className="text-[11px] uppercase tracking-wide text-ink-muted mb-1">
              {tr('How it relates to Niarb')}
            </h4>
            <p className="text-xs leading-relaxed text-ink">{tool.relationToNiarb}</p>
          </div>

          <div>
            <h4 className="text-[11px] uppercase tracking-wide text-ink-muted mb-1">
              {tr('Before you install it')}
            </h4>
            <p className="text-xs leading-relaxed text-ink-muted">{tool.practical}</p>
          </div>

          <LinkRow tool={tool} />
        </div>
      )}
    </article>
  );
}

export function ResourcesPage() {
  const [expanded, setExpanded] = usePersistentState<string[]>('resources.expanded', [RESOURCE_TOOLS[0].id]);

  const toggle = (id: string) =>
    setExpanded((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));

  const allOpen = expanded.length === RESOURCE_TOOLS.length;

  return (
    <PageLayout
      title={tr('Resources')}
      subtitle={tr('The established tools — what each is for, and where Niarb hands over to it.')}
      actions={
        <button
          onClick={() => setExpanded(allOpen ? [] : RESOURCE_TOOLS.map((t) => t.id))}
          className="px-3 py-1.5 text-xs rounded-lg bg-surface-3 text-ink hover:bg-surface-2 transition-colors"
        >
          {allOpen ? tr('Collapse all') : tr('Expand all')}
        </button>
      }
    >
      <div className="max-w-3xl mx-auto space-y-4 pb-8">
        <div className="flex gap-3 rounded-xl border border-line bg-surface-2 p-3">
          <WifiOff size={16} className="text-ink-muted flex-shrink-0 mt-0.5" />
          <p className="text-xs leading-relaxed text-ink-muted">
            {tr('Niarb never goes online. Nothing on this page is fetched — every address is written out so you can read or copy it offline, and')}{' '}<span className="text-ink">{tr('Open')}</span>{' '}
            {tr('simply hands the link to your own browser.')}
          </p>
        </div>

        {RESOURCE_TOOLS.map((tool) => (
          <ToolCard
            key={tool.id}
            tool={tool}
            expanded={expanded.includes(tool.id)}
            onToggle={() => toggle(tool.id)}
          />
        ))}

        <div className="flex gap-3 rounded-xl border border-line bg-surface-2 p-3">
          <BookOpen size={16} className="text-ink-muted flex-shrink-0 mt-0.5" />
          <div className="space-y-1">
            <h3 className="text-xs font-semibold text-ink">{tr('What Niarb itself runs on')}</h3>
            <p className="text-xs leading-relaxed text-ink-muted">{niarbStackNote()}</p>
            <code className="text-[11px] text-ink-muted break-all">{NIARB_STACK_URL}</code>
          </div>
        </div>
      </div>
    </PageLayout>
  );
}
