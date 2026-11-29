import { useState, useRef, useEffect } from 'react';
import { HelpCircle } from 'lucide-react';
import { t } from '../../i18n';

interface TooltipProps {
  content: string;
  children?: React.ReactNode;
  position?: 'top' | 'bottom' | 'left' | 'right';
}

export function Tooltip({ content, children, position = 'top' }: TooltipProps) {
  const [visible, setVisible] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  const positionClasses = {
    top: 'bottom-full left-1/2 -translate-x-1/2 mb-2',
    bottom: 'top-full left-1/2 -translate-x-1/2 mt-2',
    left: 'right-full top-1/2 -translate-y-1/2 mr-2',
    right: 'left-full top-1/2 -translate-y-1/2 ml-2',
  };

  return (
    <div
      className="relative inline-flex"
      ref={ref}
      onMouseEnter={() => setVisible(true)}
      onMouseLeave={() => setVisible(false)}
      onFocus={() => setVisible(true)}
      onBlur={() => setVisible(false)}
    >
      {children || (
        <span tabIndex={0} role="button" aria-label={content} className="inline-flex rounded-full">
          <HelpCircle size={16} className="text-ink-muted cursor-help" />
        </span>
      )}
      {visible && (
        <div
          role="tooltip"
          className={`absolute z-50 w-max px-3 py-2 text-sm text-white bg-viewer-bg rounded-lg shadow-lg max-w-xs whitespace-normal ${positionClasses[position]}`}
        >
          {content}
          <div
            className={`absolute w-2 h-2 bg-viewer-bg transform rotate-45 ${
              position === 'top' ? 'top-full left-1/2 -translate-x-1/2 -mt-1' :
              position === 'bottom' ? 'bottom-full left-1/2 -translate-x-1/2 mb-0 -mb-1' :
              position === 'left' ? 'left-full top-1/2 -translate-y-1/2 -ml-1' :
              'right-full top-1/2 -translate-y-1/2 -mr-1'
            }`}
          />
        </div>
      )}
    </div>
  );
}

interface InfoCardProps {
  title: string;
  description: string;
  learnMore?: string;
}

export function InfoCard({ title, description, learnMore }: InfoCardProps) {
  const [expanded, setExpanded] = useState(false);

  return (
    <div className="bg-accent-soft border border-accent rounded-lg p-4">
      <div className="flex items-start gap-3">
        <HelpCircle size={20} className="text-accent flex-shrink-0 mt-0.5" />
        <div>
          <h4 className="font-medium text-ink">{title}</h4>
          <p className="text-sm text-ink-muted mt-1">{description}</p>
          {learnMore && (
            <>
              <button
                onClick={() => setExpanded(!expanded)}
                className="text-sm text-accent hover:text-accent mt-2 font-medium"
              >
                {expanded ? t('Show less') : t('Learn more')}
              </button>
              {expanded && (
                <p className="text-sm text-accent mt-2 bg-surface-3 p-3 rounded">
                  {learnMore}
                </p>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
