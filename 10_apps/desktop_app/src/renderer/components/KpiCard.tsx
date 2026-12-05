import type { ReactNode } from 'react';

export interface KpiCardProps {
  label: string;
  value: string | number;
  icon: ReactNode;
  tone?: 'navy' | 'teal' | 'red' | 'purple' | 'amber';
  helperText?: string;
}

const TONE_MAP: Record<NonNullable<KpiCardProps['tone']>, string> = {
  navy: 'bg-[#E8EFF7] text-[#1F3A5F] dark:bg-[#1F3A5F]/40 dark:text-[#9EC4F5]',
  teal: 'bg-[var(--color-teal-soft)] text-[var(--color-teal-ink)]',
  red: 'bg-[var(--color-red-soft)] text-[var(--color-red)] dark:text-[#F29BA7]',
  purple: 'bg-[var(--color-purple-soft)] text-[var(--color-purple)] dark:text-[#C4B2F5]',
  amber: 'bg-[var(--color-amber-soft)] text-[var(--color-amber)] dark:text-[#F6BA5C]',
};

export function KpiCard({ label, value, icon, tone = 'navy', helperText }: KpiCardProps) {
  return (
    <div className="app-card flex items-start justify-between gap-4 p-4">
      <div className="min-w-0">
        <p className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
          {label}
        </p>
        <p className="mt-2 text-2xl font-bold tracking-tight text-[var(--text-primary)] tabular-nums">
          {value}
        </p>
        {helperText && (
          <p className="mt-1 text-xs text-[var(--text-secondary)]">{helperText}</p>
        )}
      </div>
      <div
        className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${TONE_MAP[tone]}`}
        aria-hidden="true"
      >
        {icon}
      </div>
    </div>
  );
}
