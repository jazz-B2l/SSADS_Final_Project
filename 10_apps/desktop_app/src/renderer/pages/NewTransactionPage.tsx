import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, RefreshCw, ShieldAlert } from 'lucide-react';
import { z } from 'zod';
import { bankApi } from '../api/client';
import { ApiError } from '../api/mock/mockApi';
import type { AccountStatus, AccountType, CreateTransactionResponse } from '../api/types';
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

const txSchema = z.object({
  accountId: z.string().min(1, en.newTransaction.validation.accountRequired),
  txType: z.enum(['deposit', 'withdrawal']),
  amount: z
    .number({ invalid_type_error: en.newTransaction.validation.invalidAmount })
    .positive(en.newTransaction.validation.invalidAmount)
    .max(50_000_000, en.newTransaction.validation.invalidAmount)
    .refine((n) => Math.round(n * 100) === n * 100, en.newTransaction.validation.invalidAmount),
});

export function NewTransactionPage() {
  const { sessionToken } = useAuth();
  const { pushToast } = useToast();
  const [searchParams] = useSearchParams();

  const [accounts, setAccounts] = useState<AccountOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);

  const [accountId, setAccountId] = useState(searchParams.get('accountId') ?? '');
  const [txType, setTxType] = useState<'deposit' | 'withdrawal'>('deposit');
  const [amountInput, setAmountInput] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState(() => generateIdempotencyKey());

  const [validationError, setValidationError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [lastReceipt, setLastReceipt] = useState<CreateTransactionResponse | null>(null);

  const loadAccounts = useCallback(async () => {
    if (!sessionToken) return;
    setLoading(true);
    setLoadError(false);
    try {
      const list = await bankApi.getAccountDirectory(sessionToken);
      setAccounts(list);
      const paramAcc = searchParams.get('accountId');
      if (paramAcc && list.some((a) => a.account_id === paramAcc)) {
        setAccountId(paramAcc);
      } else if (!accountId && list[0]) {
        setAccountId(list[0].account_id);
      }
    } catch {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, [sessionToken, searchParams]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    void loadAccounts();
  }, [loadAccounts]);

  const selectedAccount = useMemo(
    () => accounts.find((a) => a.account_id === accountId) ?? null,
    [accounts, accountId]
  );

  const handleFormSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;

    setSubmitError(null);
    const parsedAmount = Number(amountInput);
    const parsed = txSchema.safeParse({
      accountId,
      txType,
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
    if (!sessionToken || isSubmitting || !selectedAccount) return;
    setIsSubmitting(true);
    setSubmitError(null);
    try {
      const res = await bankApi.createTransaction(sessionToken, {
        account_id: selectedAccount.account_id,
        tx_type: txType,
        amount: Number(amountInput),
        idempotency_key: idempotencyKey,
      });

      setConfirmOpen(false);
      setLastReceipt(res);
      setAmountInput('');
      // Update local account balance immediately and rotate idempotency key for next transaction
      setAccounts((prev) =>
        prev.map((a) =>
          a.account_id === res.account.account_id ? { ...a, balance: res.account.balance } : a
        )
      );
      setIdempotencyKey(generateIdempotencyKey());

      pushToast({
        tone: 'success',
        title: en.newTransaction.successTitle,
        description: en.newTransaction.successBody(
          res.transaction.transaction_id,
          formatDzd(res.account.balance)
        ),
      });
    } catch (err) {
      setConfirmOpen(false);
      const message =
        err instanceof ApiError ? err.message : en.common.genericErrorDesc;
      setSubmitError(message);
      pushToast({
        tone: 'error',
        title: 'Transaction Rejected',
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
          {en.newTransaction.title}
        </h1>
        <p className="mt-1 text-sm text-[var(--text-secondary)]">{en.newTransaction.subtitle}</p>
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
                    {en.newTransaction.successTitle}
                  </div>
                  <div className="mt-0.5 text-[var(--text-secondary)]">
                    {en.newTransaction.successBody(
                      lastReceipt.transaction.transaction_id,
                      formatDzd(lastReceipt.account.balance)
                    )}
                  </div>
                </div>
              </div>
              <Link
                to={`/accounts/${lastReceipt.account.account_id}`}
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
                htmlFor="tx-account-select"
                className="block text-xs font-semibold text-[var(--text-secondary)]"
              >
                {en.newTransaction.accountLabel}
              </label>
              <select
                id="tx-account-select"
                value={accountId}
                onChange={(e) => {
                  setAccountId(e.target.value);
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

              {selectedAccount && (
                <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface-muted)] px-3 py-2 text-xs">
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-semibold">{selectedAccount.account_number_masked}</span>
                    <StatusBadge status={selectedAccount.status} />
                  </div>
                  <span className="font-mono font-semibold tabular-nums">
                    Balance: {formatDzd(selectedAccount.balance)}
                  </span>
                </div>
              )}

              {selectedAccount && selectedAccount.status !== 'active' && (
                <div className="mt-2 flex items-start gap-2 rounded-md border border-[var(--color-amber)]/40 bg-[var(--color-amber-soft)] px-3 py-2 text-xs font-medium text-[var(--color-amber)] dark:text-[#F6BA5C]">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{en.newTransaction.frozenWarning}</span>
                </div>
              )}
            </div>

            <div>
              <span className="block text-xs font-semibold text-[var(--text-secondary)]">
                {en.newTransaction.txTypeLabel}
              </span>
              <div className="mt-1.5 grid grid-cols-2 gap-3">
                {(['deposit', 'withdrawal'] as const).map((type) => (
                  <button
                    key={type}
                    type="button"
                    disabled={isSubmitting}
                    aria-pressed={txType === type}
                    onClick={() => {
                      setTxType(type);
                      setSubmitError(null);
                    }}
                    className={`rounded-md border px-4 py-2.5 text-sm font-semibold transition ${
                      txType === type
                        ? 'border-[var(--color-navy)] bg-[#E8EFF7] text-[var(--color-navy)] dark:border-[#6CA0DC] dark:bg-[#1F3A5F] dark:text-white'
                        : 'border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]'
                    }`}
                  >
                    {type === 'deposit'
                      ? en.newTransaction.depositOption
                      : en.newTransaction.withdrawalOption}
                  </button>
                ))}
              </div>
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
              {isSubmitting ? en.newTransaction.submittingButton : en.newTransaction.submitButton}
            </button>
          </form>
        </div>
      )}

      <ConfirmDialog
        open={confirmOpen}
        title={en.newTransaction.confirmTitle}
        description={en.newTransaction.confirmDesc}
        confirmLabel={en.newTransaction.confirmButton}
        tone="navy"
        isLoading={isSubmitting}
        onConfirm={() => void handleConfirmCommit()}
        onCancel={() => setConfirmOpen(false)}
      >
        {selectedAccount && (
          <dl className="space-y-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface-muted)] p-3.5 text-xs">
            <div className="flex justify-between gap-4">
              <dt className="text-[var(--text-muted)]">Target Account</dt>
              <dd className="font-mono font-semibold">
                {selectedAccount.account_id} ({selectedAccount.account_number_masked})
              </dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-[var(--text-muted)]">Type</dt>
              <dd className="font-semibold uppercase">{txType}</dd>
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
