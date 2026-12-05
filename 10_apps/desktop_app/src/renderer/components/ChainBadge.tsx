import { ShieldCheck, Clock, ShieldAlert } from 'lucide-react';
import type { ChainStatus } from '../api/types';
import { en } from '../i18n/en';

export interface ChainBadgeProps {
  status: ChainStatus;
}

export function ChainBadge({ status }: ChainBadgeProps) {
  if (status === 'verified') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded border border-[var(--color-teal)]/35 bg-[var(--color-teal-soft)] px-2 py-0.5 text-xs font-semibold text-[var(--color-teal-ink)]">
        <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>{en.common.status.verified}</span>
      </span>
    );
  }

  if (status === 'unverified') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded border border-[var(--color-amber)]/30 bg-[var(--color-amber-soft)] px-2 py-0.5 text-xs font-semibold text-[var(--color-amber)] dark:text-[#F6BA5C]">
        <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>{en.common.status.unverified}</span>
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-1.5 rounded border border-[var(--color-red)]/40 bg-[var(--color-red-soft)] px-2 py-0.5 text-xs font-semibold text-[var(--color-red)] dark:text-[#F29BA7]">
      <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{en.common.status.broken}</span>
    </span>
  );
}
