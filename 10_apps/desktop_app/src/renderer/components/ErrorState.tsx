import { AlertTriangle, RotateCw } from 'lucide-react';
import { en } from '../i18n/en';

export interface ErrorStateProps {
  title?: string;
  description?: string;
  onRetry?: () => void;
}

export function ErrorState({
  title = en.common.genericErrorTitle,
  description = en.common.genericErrorDesc,
  onRetry,
}: ErrorStateProps) {
  return (
    <div
      role="alert"
      className="app-card flex flex-col items-center justify-center border-[var(--color-red)]/35 px-6 py-10 text-center"
    >
      <div className="flex h-12 w-12 items-center justify-center rounded-full bg-[var(--color-red-soft)] text-[var(--color-red)] dark:text-[#F29BA7]">
        <AlertTriangle className="h-6 w-6" aria-hidden="true" />
      </div>
      <h3 className="mt-4 text-sm font-semibold text-[var(--text-primary)]">{title}</h3>
      <p className="mt-1 max-w-md text-xs leading-relaxed text-[var(--text-secondary)]">
        {description}
      </p>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="mt-4 inline-flex items-center gap-1.5 rounded-md bg-[var(--color-navy)] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[var(--color-navy-hover)]"
        >
          <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{en.common.retry}</span>
        </button>
      )}
    </div>
  );
}
