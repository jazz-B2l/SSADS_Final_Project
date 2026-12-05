import type { ReactNode } from 'react';
import { RotateCcw } from 'lucide-react';
import { en } from '../i18n/en';

export interface FilterBarProps {
  children: ReactNode;
  onReset?: () => void;
  resetLabel?: string;
  actions?: ReactNode;
}

export function FilterBar({ children, onReset, resetLabel, actions }: FilterBarProps) {
  return (
    <div className="app-card flex flex-wrap items-end justify-between gap-3 p-4">
      <div className="flex flex-wrap items-end gap-3">{children}</div>
      <div className="flex items-center gap-2">
        {onReset && (
          <button
            type="button"
            onClick={onReset}
            className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)]"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{resetLabel ?? en.accountTransactions.filters.reset}</span>
          </button>
        )}
        {actions}
      </div>
    </div>
  );
}
