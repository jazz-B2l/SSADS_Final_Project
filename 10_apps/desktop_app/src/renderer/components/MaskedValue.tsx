import { useEffect, useState } from 'react';
import { Eye, EyeOff, Lock, ShieldCheck } from 'lucide-react';
import { z } from 'zod';
import { ConfirmDialog } from './ConfirmDialog';
import { en } from '../i18n/en';

const reasonSchema = z
  .string()
  .trim()
  .min(10, 'Provide at least 10 characters explaining the business reason.');

export interface MaskedValueProps {
  label: string;
  maskedValue: string;
  canReveal: boolean;
  onReveal?: (reason: string) => Promise<string>;
  restrictedText?: string;
  autoHideSeconds?: number;
  resetKey?: string | number;
}

export function MaskedValue({
  label,
  maskedValue,
  canReveal,
  onReveal,
  restrictedText = en.customerDetail.revealRestrictedBadge,
  autoHideSeconds = 15,
  resetKey,
}: MaskedValueProps) {
  const [revealedValue, setRevealedValue] = useState<string | null>(null);
  const [secondsLeft, setSecondsLeft] = useState<number>(0);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Clear any revealed PII from memory whenever context changes or unmounts
  useEffect(() => {
    setRevealedValue(null);
    setSecondsLeft(0);
    setDialogOpen(false);
    setReason('');
    setReasonError(null);
  }, [resetKey]);

  useEffect(() => {
    return () => {
      setRevealedValue(null);
    };
  }, []);

  // Countdown timer that wipes revealed value from memory after 15 seconds
  useEffect(() => {
    if (revealedValue === null || secondsLeft <= 0) return;
    const timer = window.setTimeout(() => {
      if (secondsLeft <= 1) {
        setRevealedValue(null);
        setSecondsLeft(0);
      } else {
        setSecondsLeft((prev) => prev - 1);
      }
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [revealedValue, secondsLeft]);

  const handleConfirmReveal = async () => {
    if (!onReveal || isSubmitting) return;
    const parsed = reasonSchema.safeParse(reason);
    if (!parsed.success) {
      setReasonError(parsed.error.issues[0]?.message ?? 'Reason is required.');
      return;
    }

    setReasonError(null);
    setIsSubmitting(true);
    try {
      const value = await onReveal(parsed.data);
      setRevealedValue(value);
      setSecondsLeft(autoHideSeconds);
      setDialogOpen(false);
      setReason('');
    } catch {
      setReasonError(en.common.genericErrorDesc);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleHideNow = () => {
    setRevealedValue(null);
    setSecondsLeft(0);
  };

  return (
    <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-muted)]/60 p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
          {label}
        </span>
        {revealedValue !== null ? (
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded bg-[var(--color-amber-soft)] px-2 py-0.5 text-xs font-semibold text-[var(--color-amber)] tabular-nums dark:text-[#F6BA5C]">
              {en.customerDetail.revealTimerLabel(secondsLeft)}
            </span>
            <button
              type="button"
              onClick={handleHideNow}
              className="inline-flex items-center gap-1 rounded border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-0.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
            >
              <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{en.customerDetail.hideNowButton}</span>
            </button>
          </div>
        ) : canReveal && onReveal ? (
          <button
            type="button"
            onClick={() => {
              setReason('');
              setReasonError(null);
              setDialogOpen(true);
            }}
            className="inline-flex items-center gap-1.5 rounded border border-[var(--color-navy)]/35 bg-[var(--bg-surface)] px-2.5 py-1 text-xs font-semibold text-[var(--color-navy)] hover:bg-[#E8EFF7] dark:border-[#6CA0DC]/40 dark:text-[#9EC4F5] dark:hover:bg-[#1F3A5F]/40"
          >
            <Eye className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{en.customerDetail.revealButton}</span>
          </button>
        ) : (
          <span className="inline-flex items-center gap-1 text-xs text-[var(--text-muted)]">
            <Lock className="h-3 w-3" aria-hidden="true" />
            <span>{restrictedText}</span>
          </span>
        )}
      </div>

      <div className="mt-2 font-mono text-sm font-medium text-[var(--text-primary)]">
        {revealedValue !== null ? revealedValue : maskedValue}
      </div>

      {revealedValue !== null && (
        <div className="mt-2 flex items-center gap-1.5 text-xs font-medium text-[var(--color-teal-ink)]">
          <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{en.customerDetail.revealLoggedNotice}</span>
        </div>
      )}

      <ConfirmDialog
        open={dialogOpen}
        title={en.customerDetail.revealDialogTitle}
        description={en.customerDetail.revealDialogDesc}
        confirmLabel={en.customerDetail.revealConfirm}
        tone="danger"
        isLoading={isSubmitting}
        onConfirm={() => void handleConfirmReveal()}
        onCancel={() => {
          setDialogOpen(false);
          setReason('');
          setReasonError(null);
        }}
      >
        <div className="space-y-3">
          <div className="rounded-md border border-[var(--color-amber)]/35 bg-[var(--color-amber-soft)] px-3 py-2 text-xs font-medium text-[var(--color-amber)] dark:text-[#F6BA5C]">
            {en.customerDetail.revealLoggedNotice}
          </div>
          <div>
            <label
              htmlFor={`reveal-reason-${label.replace(/\s+/g, '-').toLowerCase()}`}
              className="block text-xs font-semibold text-[var(--text-secondary)]"
            >
              {en.customerDetail.revealReasonLabel}
            </label>
            <textarea
              id={`reveal-reason-${label.replace(/\s+/g, '-').toLowerCase()}`}
              rows={3}
              value={reason}
              onChange={(e) => {
                setReason(e.target.value);
                if (reasonError) setReasonError(null);
              }}
              placeholder={en.customerDetail.revealReasonPlaceholder}
              className="mt-1.5 w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-sm text-[var(--text-primary)]"
            />
            {reasonError && (
              <p className="mt-1 text-xs font-medium text-[var(--color-red)] dark:text-[#F29BA7]">
                {reasonError}
              </p>
            )}
          </div>
        </div>
      </ConfirmDialog>
    </div>
  );
}
