import type { ReactNode } from 'react';
import {
  CheckCircle2,
  XCircle,
  Snowflake,
  Ban,
  Clock,
  Info,
  AlertCircle,
  AlertTriangle,
  ShieldAlert,
  Anchor,
  CheckCheck,
} from 'lucide-react';
import { en } from '../i18n/en';

export type BadgeVariant =
  | 'active'
  | 'suspended'
  | 'closed'
  | 'frozen'
  | 'completed'
  | 'failed'
  | 'pending'
  | 'anchored'
  | 'match'
  | 'mismatch'
  | 'not_checked'
  | 'open'
  | 'acknowledged'
  | 'resolved'
  | 'low'
  | 'medium'
  | 'high'
  | 'critical';

interface BadgeStyle {
  className: string;
  icon: ReactNode;
  label: string;
}

const BADGE_MAP: Record<BadgeVariant, BadgeStyle> = {
  active: {
    className:
      'bg-[var(--color-teal-soft)] text-[var(--color-teal-ink)] border-[var(--color-teal)]/35',
    icon: <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />,
    label: en.common.status.active,
  },
  completed: {
    className:
      'bg-[var(--color-teal-soft)] text-[var(--color-teal-ink)] border-[var(--color-teal)]/35',
    icon: <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />,
    label: en.common.status.completed,
  },
  match: {
    className:
      'bg-[var(--color-teal-soft)] text-[var(--color-teal-ink)] border-[var(--color-teal)]/35',
    icon: <CheckCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />,
    label: en.common.status.match,
  },
  resolved: {
    className:
      'bg-[var(--color-teal-soft)] text-[var(--color-teal-ink)] border-[var(--color-teal)]/35',
    icon: <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />,
    label: en.common.status.resolved,
  },
  anchored: {
    className:
      'bg-[var(--color-purple-soft)] text-[var(--color-purple)] border-[var(--color-purple)]/30 dark:text-[#C4B2F5]',
    icon: <Anchor className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />,
    label: en.common.status.anchored,
  },
  frozen: {
    className:
      'bg-[#E8F0FA] text-[#1F3A5F] border-[#1F3A5F]/30 dark:bg-[#1F3A5F]/35 dark:text-[#9EC4F5]',
    icon: <Snowflake className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />,
    label: en.common.status.frozen,
  },
  suspended: {
    className:
      'bg-[var(--color-amber-soft)] text-[var(--color-amber)] border-[var(--color-amber)]/30 dark:text-[#F6BA5C]',
    icon: <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />,
    label: en.common.status.suspended,
  },
  pending: {
    className:
      'bg-[var(--color-amber-soft)] text-[var(--color-amber)] border-[var(--color-amber)]/30 dark:text-[#F6BA5C]',
    icon: <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />,
    label: en.common.status.pending,
  },
  acknowledged: {
    className:
      'bg-[#E8F0FA] text-[#1F3A5F] border-[#1F3A5F]/30 dark:bg-[#1F3A5F]/35 dark:text-[#9EC4F5]',
    icon: <Info className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />,
    label: en.common.status.acknowledged,
  },
  open: {
    className:
      'bg-[var(--color-amber-soft)] text-[var(--color-amber)] border-[var(--color-amber)]/30 dark:text-[#F6BA5C]',
    icon: <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />,
    label: en.common.status.open,
  },
  closed: {
    className: 'bg-[var(--bg-surface-muted)] text-[var(--text-secondary)] border-[var(--border-strong)]',
    icon: <Ban className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />,
    label: en.common.status.closed,
  },
  not_checked: {
    className: 'bg-[var(--bg-surface-muted)] text-[var(--text-secondary)] border-[var(--border-strong)]',
    icon: <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />,
    label: en.common.status.not_checked,
  },
  failed: {
    className:
      'bg-[var(--color-red-soft)] text-[var(--color-red)] border-[var(--color-red)]/35 dark:text-[#F29BA7]',
    icon: <XCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />,
    label: en.common.status.failed,
  },
  mismatch: {
    className:
      'bg-[var(--color-red-soft)] text-[var(--color-red)] border-[var(--color-red)]/35 dark:text-[#F29BA7]',
    icon: <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />,
    label: en.common.status.mismatch,
  },
  low: {
    className: 'bg-[var(--bg-surface-muted)] text-[var(--text-secondary)] border-[var(--border-strong)]',
    icon: <Info className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />,
    label: en.common.status.low,
  },
  medium: {
    className:
      'bg-[#E8F0FA] text-[#1F3A5F] border-[#1F3A5F]/30 dark:bg-[#1F3A5F]/35 dark:text-[#9EC4F5]',
    icon: <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />,
    label: en.common.status.medium,
  },
  high: {
    className:
      'bg-[var(--color-amber-soft)] text-[var(--color-amber)] border-[var(--color-amber)]/35 dark:text-[#F6BA5C]',
    icon: <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />,
    label: en.common.status.high,
  },
  critical: {
    className:
      'bg-[var(--color-red-soft)] text-[var(--color-red)] border-[var(--color-red)]/40 dark:text-[#F29BA7]',
    icon: <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />,
    label: en.common.status.critical,
  },
};

export interface StatusBadgeProps {
  status: BadgeVariant;
  labelOverride?: string;
}

export function StatusBadge({ status, labelOverride }: StatusBadgeProps) {
  const cfg = BADGE_MAP[status];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 text-xs font-semibold leading-5 ${cfg.className}`}
    >
      {cfg.icon}
      <span>{labelOverride ?? cfg.label}</span>
    </span>
  );
}
