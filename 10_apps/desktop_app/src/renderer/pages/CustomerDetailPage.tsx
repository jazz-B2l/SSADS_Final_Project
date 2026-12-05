import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Shield, Snowflake, CheckCircle2, ArrowLeftRight } from 'lucide-react';
import { bankApi } from '../api/client';
import type { Account, CustomerDetailResponse } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { ErrorState } from '../components/ErrorState';
import { LoadingSkeleton } from '../components/LoadingSkeleton';
import { MaskedValue } from '../components/MaskedValue';
import { StatusBadge } from '../components/StatusBadge';
import { useToast } from '../components/ToastContainer';
import { en } from '../i18n/en';
import { hasPermission } from '../permissions/matrix';
import { formatDateOnly, formatDzd } from '../utils/formatting';
import { maskAccountNumber, maskEmail, maskPhone } from '../utils/masking';

export function CustomerDetailPage() {
  const { customerId } = useParams<{ customerId: string }>();
  const { sessionToken, employee } = useAuth();
  const { pushToast } = useToast();

  const [detail, setDetail] = useState<CustomerDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  const [freezeTarget, setFreezeTarget] = useState<Account | null>(null);
  const [freezeReason, setFreezeReason] = useState('');
  const [freezeError, setFreezeError] = useState<string | null>(null);
  const [freezeSubmitting, setFreezeSubmitting] = useState(false);

  const load = useCallback(async () => {
    if (!sessionToken || !customerId) return;
    setLoading(true);
    setError(false);
    try {
      const res = await bankApi.getCustomerDetail(sessionToken, customerId);
      setDetail(res);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [sessionToken, customerId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!employee || !sessionToken || !customerId) return null;

  const role = employee.job_role;
  const canSeeBalances = hasPermission(role, 'view_account_balances');
  const canCreateTx = hasPermission(role, 'create_transaction');
  const canRevealNationalId = hasPermission(role, 'reveal_pii_national_id');
  const canRevealAddress = hasPermission(role, 'reveal_pii_address');
  const canFreezeAccount = hasPermission(role, 'freeze_account');

  const handleReveal = async (field: 'national_id' | 'address', reason: string) => {
    const res = await bankApi.revealCustomerPii(sessionToken, customerId, { field, reason });
    pushToast({
      tone: 'info',
      title: en.customerDetail.revealLoggedNotice,
      description: `Audit record ${res.auditLogId} created (auto-hide in ${res.expiresInSeconds}s).`,
    });
    return res.value;
  };

  const handleToggleFreeze = async () => {
    if (!freezeTarget || freezeSubmitting) return;
    const trimmed = freezeReason.trim();
    if (trimmed.length < 5) {
      setFreezeError('Provide a reason (minimum 5 characters) for the audit log.');
      return;
    }

    const nextStatus = freezeTarget.status === 'frozen' ? 'active' : 'frozen';
    setFreezeSubmitting(true);
    setFreezeError(null);
    try {
      const updated = await bankApi.updateAccountStatus(sessionToken, freezeTarget.account_id, {
        status: nextStatus,
        reason: trimmed,
      });
      setDetail((prev) =>
        prev
          ? {
              ...prev,
              accounts: prev.accounts.map((a) =>
                a.account_id === updated.account_id ? updated : a
              ),
            }
          : prev
      );
      setFreezeTarget(null);
      setFreezeReason('');
      pushToast({
        tone: 'success',
        title: en.customerDetail.freezeSuccess,
        description: `${updated.account_id} is now ${updated.status}.`,
      });
    } catch {
      setFreezeError(en.common.genericErrorDesc);
    } finally {
      setFreezeSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <Link
          to="/customers"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--color-navy)] hover:underline dark:text-[#9EC4F5]"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{en.customerDetail.backToCustomers}</span>
        </Link>
      </div>

      {loading ? (
        <LoadingSkeleton cards={3} rows={4} />
      ) : error || !detail ? (
        <ErrorState onRetry={() => void load()} />
      ) : (
        <>
          {/* Profile Summary */}
          <section className="app-card p-5">
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--border-subtle)] pb-4">
              <div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <h1 className="text-xl font-bold text-[var(--text-primary)]">
                    {detail.customer.first_name} {detail.customer.last_name}
                  </h1>
                  <StatusBadge status={detail.customer.status} />
                </div>
                <p className="mt-1 font-mono text-xs text-[var(--text-muted)]">
                  {detail.customer.customer_id} · Created {formatDateOnly(detail.customer.created_at)}
                </p>
              </div>
            </div>

            <dl className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-3 text-sm">
              <div>
                <dt className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                  {en.customers.columns.email}
                </dt>
                <dd className="mt-1 font-mono text-xs text-[var(--text-primary)]">
                  {maskEmail(detail.customer.email)}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                  {en.customers.columns.phone}
                </dt>
                <dd className="mt-1 font-mono text-xs text-[var(--text-primary)]">
                  {maskPhone(detail.customer.phone)}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                  {en.customerDetail.profileTitle}
                </dt>
                <dd className="mt-1 text-xs text-[var(--text-secondary)]">
                  Default masking active
                </dd>
              </div>
            </dl>
          </section>

          {/* Masked PII Section */}
          <section className="app-card p-5">
            <div className="flex items-start gap-2.5 border-b border-[var(--border-subtle)] pb-3">
              <Shield className="mt-0.5 h-4 w-4 text-[var(--color-red)] dark:text-[#F29BA7]" aria-hidden="true" />
              <div>
                <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                  {en.customerDetail.piiSectionTitle}
                </h2>
                <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                  {en.customerDetail.piiPolicyNote}
                </p>
              </div>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-3">
              <MaskedValue
                label={en.customerDetail.nationalIdLabel}
                maskedValue={detail.pii.national_id_masked}
                canReveal={canRevealNationalId}
                onReveal={(reason) => handleReveal('national_id', reason)}
                resetKey={customerId}
              />

              <MaskedValue
                label={en.customerDetail.dobLabel}
                maskedValue={detail.pii.date_of_birth_hidden}
                canReveal={false}
                restrictedText={en.customerDetail.dobPolicyValue}
                resetKey={customerId}
              />

              <MaskedValue
                label={en.customerDetail.addressLabel}
                maskedValue={detail.pii.address_hidden}
                canReveal={canRevealAddress}
                onReveal={(reason) => handleReveal('address', reason)}
                resetKey={customerId}
              />
            </div>
          </section>

          {/* Linked Accounts */}
          <section className="app-card overflow-hidden">
            <div className="border-b border-[var(--border-subtle)] px-5 py-4">
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                {en.customerDetail.accountsTitle} ({detail.accounts.length})
              </h2>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-start text-sm">
                <thead className="bg-[var(--bg-surface-muted)] text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                  <tr>
                    <th className="px-4 py-2.5 text-start">{en.customerDetail.accountColumns.accountId}</th>
                    <th className="px-4 py-2.5 text-start">{en.customerDetail.accountColumns.accountNumber}</th>
                    <th className="px-4 py-2.5 text-start">{en.customerDetail.accountColumns.type}</th>
                    <th className="px-4 py-2.5 text-start">{en.customerDetail.accountColumns.balance}</th>
                    <th className="px-4 py-2.5 text-start">{en.customerDetail.accountColumns.status}</th>
                    <th className="px-4 py-2.5 text-start">{en.customerDetail.accountColumns.openedAt}</th>
                    <th className="px-4 py-2.5 text-start">{en.customerDetail.accountColumns.actions}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {detail.accounts.map((acc) => (
                    <tr key={acc.account_id} className="hover:bg-[var(--bg-surface-hover)]/60">
                      <td className="px-4 py-3 font-mono text-xs font-semibold text-[var(--text-primary)]">
                        {acc.account_id}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-[var(--text-secondary)]">
                        {maskAccountNumber(acc.account_number)}
                      </td>
                      <td className="px-4 py-3 capitalize text-xs font-medium text-[var(--text-primary)]">
                        {acc.account_type}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs font-semibold tabular-nums">
                        {canSeeBalances ? (
                          <span className="text-[var(--text-primary)]">{formatDzd(acc.balance)}</span>
                        ) : (
                          <span className="rounded bg-[var(--bg-surface-muted)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-muted)]">
                            {en.customerDetail.balanceRestricted}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge status={acc.status} />
                      </td>
                      <td className="px-4 py-3 text-xs text-[var(--text-secondary)] tabular-nums">
                        {formatDateOnly(acc.opened_at)}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-2">
                          <Link
                            to={`/accounts/${acc.account_id}`}
                            className="rounded border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
                          >
                            {en.customerDetail.viewTransactions}
                          </Link>

                          {canCreateTx && acc.status === 'active' && (
                            <Link
                              to={`/transactions/new?accountId=${acc.account_id}`}
                              className="inline-flex items-center gap-1 rounded bg-[var(--color-navy)] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[var(--color-navy-hover)]"
                            >
                              <ArrowLeftRight className="h-3 w-3" aria-hidden="true" />
                              <span>{en.customerDetail.newTransaction}</span>
                            </Link>
                          )}

                          {canFreezeAccount && acc.status !== 'closed' && (
                            <button
                              type="button"
                              onClick={() => {
                                setFreezeTarget(acc);
                                setFreezeReason('');
                                setFreezeError(null);
                              }}
                              className={`inline-flex items-center gap-1 rounded border px-2.5 py-1 text-xs font-semibold ${
                                acc.status === 'frozen'
                                  ? 'border-[var(--color-teal)]/40 bg-[var(--color-teal-soft)] text-[var(--color-teal)]'
                                  : 'border-[var(--color-red)]/40 bg-[var(--color-red-soft)] text-[var(--color-red)] dark:text-[#F29BA7]'
                              }`}
                            >
                              {acc.status === 'frozen' ? (
                                <>
                                  <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                                  <span>{en.customerDetail.unfreezeAccount}</span>
                                </>
                              ) : (
                                <>
                                  <Snowflake className="h-3 w-3" aria-hidden="true" />
                                  <span>{en.customerDetail.freezeAccount}</span>
                                </>
                              )}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      <ConfirmDialog
        open={freezeTarget !== null}
        title={
          freezeTarget?.status === 'frozen'
            ? en.customerDetail.unfreezeConfirmTitle
            : en.customerDetail.freezeConfirmTitle
        }
        description={
          freezeTarget?.status === 'frozen'
            ? en.customerDetail.unfreezeConfirmDesc
            : en.customerDetail.freezeConfirmDesc
        }
        tone={freezeTarget?.status === 'frozen' ? 'teal' : 'danger'}
        confirmLabel={
          freezeTarget?.status === 'frozen'
            ? en.customerDetail.unfreezeAccount
            : en.customerDetail.freezeAccount
        }
        isLoading={freezeSubmitting}
        onConfirm={() => void handleToggleFreeze()}
        onCancel={() => {
          setFreezeTarget(null);
          setFreezeReason('');
          setFreezeError(null);
        }}
      >
        <div>
          <label
            htmlFor="freeze-reason-input"
            className="block text-xs font-semibold text-[var(--text-secondary)]"
          >
            Audit Reason
          </label>
          <input
            id="freeze-reason-input"
            type="text"
            value={freezeReason}
            onChange={(e) => {
              setFreezeReason(e.target.value);
              if (freezeError) setFreezeError(null);
            }}
            placeholder="e.g., Suspicious login burst investigation"
            className="mt-1.5 w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-sm text-[var(--text-primary)]"
          />
          {freezeError && (
            <p className="mt-1 text-xs font-medium text-[var(--color-red)] dark:text-[#F29BA7]">
              {freezeError}
            </p>
          )}
        </div>
      </ConfirmDialog>
    </div>
  );
}
