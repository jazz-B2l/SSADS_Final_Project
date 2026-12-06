import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, RefreshCw, ShieldAlert } from 'lucide-react';
import { z } from 'zod';
import { ApiError, bankApi } from '../api/client';
import type { AccountStatus, AccountType, TransferResponse } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { ErrorState } from '../components/ErrorState';
import { LoadingSkeleton } from '../components/LoadingSkeleton';
import { StatusBadge } from '../components/StatusBadge';
import { useToast } from '../components/ToastContainer';
import { en } from '../i18n/en';
import { formatDzd, generateIdempotencyKey } from '../utils/formatting';

interface AccountOption {
  account_id: string;
  account_number_masked: string;
  account_type: AccountType;
  status: AccountStatus;
  balance: number | null;
  customer_name: string;
}

const transferSchema = z
  .object({
    fromAccountId: z.string().min(1, en.newTransaction.validation.accountRequired),
    toAccountId: z.string().min(1, 'Select a destination account.'),
    amount: z
      .number({ invalid_type_error: en.newTransaction.validation.invalidAmount })
      .positive(en.newTransaction.validation.invalidAmount)
      .max(50_000_000, en.newTransaction.validation.invalidAmount)
      .refine((n) => Math.round(n * 100) === n * 100, en.newTransaction.validation.invalidAmount),
  })
  .refine((data) => data.fromAccountId !== data.toAccountId, {
    message: 'Source and destination accounts must differ.',
    path: ['toAccountId'],
  });

export function NewTransactionPage() {
  const { sessionToken } = useAuth();
  const { pushToast } = useToast();
  const [searchParams] = useSearchParams();

  const [accounts, setAccounts] = useState<AccountOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);

  const [fromAccountId, setFromAccountId] = useState(searchParams.get('accountId') ?? '');
  const [toAccountId, setToAccountId] = useState('');
  const [amountInput, setAmountInput] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState(() => generateIdempotencyKey());

  const [validationError, setValidationError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [lastReceipt, setLastReceipt] = useState<TransferResponse | null>(null);

  const loadAccounts = useCallback(async () => {
    if (!sessionToken) return;
    setLoading(true);
    setLoadError(false);
    try {
      const list = await bankApi.getAccountDirectory(sessionToken);
      setAccounts(list);
      const paramAcc = searchParams.get('accountId');
      const initialFrom =
        paramAcc && list.some((a) => a.account_id === paramAcc)
          ? paramAcc
          : list[0]?.account_id ?? '';
      setFromAccountId((prev) => prev || initialFrom);
      const defaultTo = list.find((a) => a.account_id !== initialFrom)?.account_id ?? '';
      setToAccountId((prev) => prev || defaultTo);
    } catch {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, [sessionToken, searchParams]);

  useEffect(() => {
    void loadAccounts();
  }, [loadAccounts]);

  const fromAccount = useMemo(
    () => accounts.find((a) => a.account_id === fromAccountId) ?? null,
    [accounts, fromAccountId]
  );
  const toAccount = useMemo(
    () => accounts.find((a) => a.account_id === toAccountId) ?? null,
    [accounts, toAccountId]
  );

  const handleFormSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;

    setSubmitError(null);
    const parsedAmount = Number(amountInput);
    const parsed = transferSchema.safeParse({
      fromAccountId,
      toAccountId,
      amount: parsedAmount,
    });

    if (!parsed.success) {
      setValidationError(parsed.error.issues[0]?.message ?? en.newTransaction.validation.invalidAmount);
      return;
    }

    setValidationError(null);
    setConfirmOpen(true);
  };

  const handleConfirmCommit = async () => {
    if (!sessionToken || isSubmitting || !fromAccount || !toAccount) return;
    setIsSubmitting(true);
    setSubmitError(null);
    try {
      const res = await bankApi.transfer(sessionToken, {
        from_account: Number(fromAccount.account_id),
        to_account: Number(toAccount.account_id),
        amount: Number(amountInput),
        idempotency_key: idempotencyKey,
      });

      setConfirmOpen(false);
      setLastReceipt(res);
      setAmountInput('');
      setIdempotencyKey(generateIdempotencyKey());
      await loadAccounts();

      pushToast({
        tone: 'success',
        title: 'Transfer Committed',
        description: `Transfer of ${formatDzd(Number(res.amount))} from #${res.from_account} to #${res.to_account} completed.`,
      });
    } catch (err) {
      setConfirmOpen(false);
      const message =
        err instanceof ApiError ? err.message : en.common.genericErrorDesc;
      setSubmitError(message);
      pushToast({
        tone: 'error',
        title: 'Transfer Rejected',
        description: message,
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-[var(--text-primary)]">
          Secure Account Transfer
        </h1>
        <p className="mt-1 text-sm text-[var(--text-secondary)]">
          Execute an atomic, idempotent transfer via POST /api/v1/staff/transfers (bank.staff_transfer_funds).
        </p>
      </div>

      {loading ? (
        <LoadingSkeleton cards={0} rows={5} />
      ) : loadError ? (
        <ErrorState onRetry={() => void loadAccounts()} />
      ) : (
        <div className="space-y-4">
          {lastReceipt && (
            <div
              role="status"
              className="app-card flex flex-wrap items-center justify-between gap-3 border-[var(--color-teal)]/45 bg-[var(--color-teal-soft)]/70 p-4 text-xs"
            >
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[var(--color-teal)]" aria-hidden="true" />
                <div>
                  <div className="font-bold text-[var(--text-primary)]">
                    Transfer Committed ({lastReceipt.status})
                  </div>
                  <div className="mt-0.5 text-[var(--text-secondary)]">
                    Sent {formatDzd(Number(lastReceipt.amount))} from Account #{lastReceipt.from_account} to #{lastReceipt.to_account}.
                  </div>
                </div>
              </div>
              <Link
                to={`/accounts/${lastReceipt.from_account}`}
                className="rounded border border-[var(--color-teal)]/40 bg-[var(--bg-surface)] px-3 py-1.5 font-semibold text-[var(--color-teal)] hover:bg-[var(--bg-surface-hover)]"
              >
                {en.newTransaction.viewAccountLink}
              </Link>
            </div>
          )}

          <form onSubmit={handleFormSubmit} className="app-card space-y-5 p-6" noValidate>
            {(validationError || submitError) && (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-md border border-[var(--color-red)]/45 bg-[var(--color-red-soft)] p-3.5 text-xs font-medium text-[var(--color-red)] dark:text-[#F29BA7]"
              >
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{validationError ?? submitError}</span>
              </div>
            )}

            <div>
              <label
                htmlFor="tx-from-account"
                className="block text-xs font-semibold text-[var(--text-secondary)]"
              >
                Source Account (From)
              </label>
              <select
                id="tx-from-account"
                value={fromAccountId}
                onChange={(e) => {
                  setFromAccountId(e.target.value);
                  setSubmitError(null);
                }}
                disabled={isSubmitting}
                className="mt-1.5 w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-sm text-[var(--text-primary)]"
              >
                <option value="">{en.newTransaction.accountPlaceholder}</option>
                {accounts.map((acc) => (
                  <option key={acc.account_id} value={acc.account_id}>
                    {acc.account_id} · {acc.account_number_masked} · {acc.customer_name} (
                    {acc.status.toUpperCase()}) — {formatDzd(acc.balance)}
                  </option>
                ))}
              </select>

              {fromAccount && (
                <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface-muted)] px-3 py-2 text-xs">
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-semibold">{fromAccount.account_number_masked}</span>
                    <StatusBadge status={fromAccount.status} />
                  </div>
                  <span className="font-mono font-semibold tabular-nums">
                    Balance: {formatDzd(fromAccount.balance)}
                  </span>
                </div>
              )}

              {fromAccount && fromAccount.status !== 'active' && (
                <div className="mt-2 flex items-start gap-2 rounded-md border border-[var(--color-amber)]/40 bg-[var(--color-amber-soft)] px-3 py-2 text-xs font-medium text-[var(--color-amber)] dark:text-[#F6BA5C]">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{en.newTransaction.frozenWarning}</span>
                </div>
              )}
            </div>

            <div>
              <label
                htmlFor="tx-to-account"
                className="block text-xs font-semibold text-[var(--text-secondary)]"
              >
                Destination Account (To)
              </label>
              <select
                id="tx-to-account"
                value={toAccountId}
                onChange={(e) => {
                  setToAccountId(e.target.value);
                  setSubmitError(null);
                }}
                disabled={isSubmitting}
                className="mt-1.5 w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-sm text-[var(--text-primary)]"
              >
                <option value="">Select destination account...</option>
                {accounts.map((acc) => (
                  <option key={acc.account_id} value={acc.account_id}>
                    {acc.account_id} · {acc.account_number_masked} · {acc.customer_name} (
                    {acc.status.toUpperCase()})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="tx-amount-input"
                className="block text-xs font-semibold text-[var(--text-secondary)]"
              >
                {en.newTransaction.amountLabel}
              </label>
              <input
                id="tx-amount-input"
                type="number"
                step="0.01"
                min="0.01"
                value={amountInput}
                onChange={(e) => {
                  setAmountInput(e.target.value);
                  setValidationError(null);
                  setSubmitError(null);
                }}
                placeholder={en.newTransaction.amountPlaceholder}
                disabled={isSubmitting}
                className="mt-1.5 w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 font-mono text-sm tabular-nums text-[var(--text-primary)]"
              />
            </div>

            <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface-muted)] p-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[var(--text-secondary)]">
                  {en.newTransaction.idempotencyLabel}
                </span>
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => setIdempotencyKey(generateIdempotencyKey())}
                  className="inline-flex items-center gap-1 rounded border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] disabled:opacity-50"
                >
                  <RefreshCw className="h-3 w-3" aria-hidden="true" />
                  <span>{en.newTransaction.regenerateKey}</span>
                </button>
              </div>
              <div className="mt-1.5 break-all font-mono text-xs font-semibold text-[var(--text-primary)]">
                {idempotencyKey}
              </div>
            </div>

            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full rounded-md bg-[var(--color-navy)] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[var(--color-navy-hover)] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isSubmitting ? en.newTransaction.submittingButton : 'Review & Execute Transfer'}
            </button>
          </form>
        </div>
      )}

      <ConfirmDialog
        open={confirmOpen}
        title="Confirm Secure Transfer"
        description={en.newTransaction.confirmDesc}
        confirmLabel="Execute Transfer"
        tone="navy"
        isLoading={isSubmitting}
        onConfirm={() => void handleConfirmCommit()}
        onCancel={() => setConfirmOpen(false)}
      >
        {fromAccount && toAccount && (
          <dl className="space-y-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface-muted)] p-3.5 text-xs">
            <div className="flex justify-between gap-4">
              <dt className="text-[var(--text-muted)]">From Account</dt>
              <dd className="font-mono font-semibold">
                #{fromAccount.account_id} ({fromAccount.account_number_masked})
              </dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-[var(--text-muted)]">To Account</dt>
              <dd className="font-mono font-semibold">
                #{toAccount.account_id} ({toAccount.account_number_masked})
              </dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-[var(--text-muted)]">Amount</dt>
              <dd className="font-mono font-bold tabular-nums">
                {formatDzd(Number(amountInput))}
              </dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-[var(--text-muted)]">Idempotency Key</dt>
              <dd className="font-mono text-[11px]">{idempotencyKey}</dd>
            </div>
          </dl>
        )}
      </ConfirmDialog>
    </div>
  );
}
