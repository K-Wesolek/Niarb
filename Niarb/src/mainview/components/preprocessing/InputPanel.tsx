import { ArrowDownToLine, FileInput, FolderOpen, GitBranch } from 'lucide-react';
import type { DatasetFile } from '../../types';
import { t } from '../../i18n';

interface Props {
  files: DatasetFile[];
  /** Files a batch run would process: the user's scans, not intermediate outputs. */
  batchFiles: DatasetFile[];
  batchMode: boolean;
  effectiveFileId: string | null;
  disabled: boolean;
  onSelectFile: (id: string) => void;
  onBatch: () => void;
  outputDir: string;
  onOutputDir: (dir: string) => void;
  onPickFolder: () => void;
  feedOutput: boolean;
  onFeedOutput: (v: boolean) => void;
}

const sizeLabel = (f: DatasetFile) => (f.size > 0 ? ` (${(f.size / 1024 / 1024).toFixed(1)} MB)` : '');

/**
 * What goes in and where it comes out — the top of the Preprocessing page.
 *
 * Preprocessing outputs are session files like any other, so they are always
 * offered here as inputs. "Feed the output forward" only decides whether the
 * page switches to the newest output automatically after a run.
 */
export function InputPanel({
  files,
  batchFiles,
  batchMode,
  effectiveFileId,
  disabled,
  onSelectFile,
  onBatch,
  outputDir,
  onOutputDir,
  onPickFolder,
  feedOutput,
  onFeedOutput,
}: Props) {
  const scans = files.filter((f) => f.origin !== 'preprocessed');
  const outputs = files.filter((f) => f.origin === 'preprocessed');
  const current = files.find((f) => f.id === effectiveFileId);
  const parent = current?.derivedFromId ? files.find((f) => f.id === current.derivedFromId) : null;

  return (
    <div className="bg-surface-2 rounded-xl border border-line p-4 space-y-3">
      {/* Input file */}
      <div className="space-y-1.5">
        <label htmlFor="prep-input" className="flex items-center gap-1.5 text-sm font-medium text-ink">
          <FileInput size={15} className="text-accent" /> {t('Input file')}
        </label>
        {files.length > 0 ? (
          <select
            id="prep-input"
            value={batchMode ? '__all__' : effectiveFileId || ''}
            onChange={(e) => (e.target.value === '__all__' ? onBatch() : onSelectFile(e.target.value))}
            disabled={disabled}
            className="w-full px-3 py-2 text-sm border border-line rounded-lg bg-surface text-ink focus:ring-2 focus:ring-accent"
          >
            {batchFiles.length > 1 && (
              <option value="__all__">{t('All loaded scans — batch ({n})', { n: batchFiles.length })}</option>
            )}
            <optgroup label={t('Loaded scans')}>
              {scans.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                  {sizeLabel(f)}
                </option>
              ))}
            </optgroup>
            {outputs.length > 0 && (
              <optgroup label={t('Preprocessed outputs (this session)')}>
                {outputs.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                    {f.sourceStep ? `  ← ${f.sourceStep}` : ''}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        ) : (
          <p className="text-sm text-ink-muted">{t('No files loaded yet — load a scan on the Setup page.')}</p>
        )}
        {!batchMode && current?.origin === 'preprocessed' && (
          <p className="flex items-center gap-1.5 text-[11px] text-ink-muted">
            <GitBranch size={12} className="text-accent" />
            {t('Output of')}{' '}<strong className="text-ink">{current.sourceStep}</strong>
            {parent && (
              <>
                {' '}{t('run on')}{' '}<span className="text-ink">{parent.name}</span>
              </>
            )}
          </p>
        )}
      </div>

      {/* Output folder */}
      <div className="space-y-1.5">
        <label htmlFor="output-dir" className="text-xs font-medium text-ink">
          {t('Output folder')}{' '}
          <span className="font-normal text-ink-muted">{t('(optional — empty = Niarb\'s managed folder)')}</span>
        </label>
        <div className="flex gap-2">
          <input
            id="output-dir"
            type="text"
            value={outputDir}
            onChange={(e) => onOutputDir(e.target.value)}
            placeholder={t('/absolute/path/to/save/preprocessed/files')}
            spellCheck={false}
            disabled={disabled}
            className="flex-1 px-3 py-2 bg-surface border border-line rounded-lg text-sm text-ink font-mono placeholder:text-ink-muted focus:outline-none focus:border-accent"
          />
          <button
            type="button"
            onClick={onPickFolder}
            disabled={disabled}
            className="flex items-center gap-1.5 px-3 py-2 bg-surface border border-line text-ink rounded-lg hover:bg-surface-3 transition-colors text-sm font-medium whitespace-nowrap disabled:opacity-50"
          >
            <FolderOpen size={15} /> {t('Choose…')}
          </button>
        </div>
      </div>

      {/* Feed the output forward */}
      <label
        className={`flex items-start gap-3 rounded-lg border px-3 py-2.5 transition-colors ${
          feedOutput ? 'border-accent bg-accent-soft' : 'border-line bg-surface'
        } ${disabled || batchMode ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'}`}
      >
        <input
          type="checkbox"
          checked={feedOutput}
          disabled={disabled || batchMode}
          onChange={(e) => onFeedOutput(e.target.checked)}
          className="w-4 h-4 mt-0.5 text-accent rounded"
        />
        <span className="flex-1">
          <span className="flex items-center gap-1.5 text-sm font-medium text-ink">
            <ArrowDownToLine size={14} className="text-accent" />
            {t('Feed the output into the next preprocessing stages')}
          </span>
          <span className="block text-xs text-ink-muted leading-relaxed mt-0.5">
            {batchMode
              ? t('Not available in batch mode — each file keeps its own chain.')
              : feedOutput
                ? t('After a run, the newest output becomes the input file — e.g. run brain extraction, and denoising will start from the brain-extracted scan.')
                : t('The input stays as it is after a run. Outputs are still added to the list above, so you can pick any of them yourself.')}
          </span>
        </span>
      </label>
    </div>
  );
}
