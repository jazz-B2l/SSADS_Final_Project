import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { ColumnDef } from '@tanstack/react-table';
import { ArrowLeft, Download, Lock, ArrowLeftRight } from 'lucide-react';
import { bankApi } from '../api/client';
import type {
  AccountTransactionsResponse,
  Transaction,
  TransactionStatus,
  TransactionType,
} from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { ChainBadge } from '../components/ChainBadge';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { DataTable } from '../components/DataTable';
import { Drawer } from '../components/Drawer';
import { ErrorState } from '../components/ErrorState';
import { FilterBar } from '../components/FilterBar';
import { LoadingSkeleton } from '../components/LoadingSkeleton';
import { PermissionGate } from '../components/PermissionGate';
import { StatusBadge } from '../components/StatusBadge';
import { useToast } from '../components/ToastContainer';
import { en } from '../i18n/en';
import { hasPermission } from '../permissions/matrix';
import { formatDateTime, formatDateTimeCompact, formatDzd } from '../utils/formatting';
import { maskAccountNumber, sanitizeCsvCell, shortHash } from '../utils/masking';

export function AccountTransactionsPage() {
  const { accountId } = useParams<{ accountId: string }>();
  const { sessionToken, employee } = useAuth();
  const { pushToast } = useToast();

  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [txType, setTxType] = useState<TransactionType | 'all'>('all');
  const [statusFilter, setStatusFilter] = useState<TransactionStatus | 'all'>('all');
  const [amountMin, setAmountMin] = useState('');
  const [amountMax, setAmountMax] = useState('');

  const [data, setData] = useState<AccountTransactionsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  const [selectedTx, setSelectedTx] = useState<Transaction | null>(null);
  const [exportDialogOpen, setExportDialogOpen] = useState(false);
  const [exporting, setExporting] = useState(false);

  const role = employee?.job_role;
  const canSeeBalances = hasPermission(role, 'view_account_balances');
  const canSeeAmounts = hasPermission(role, 'view_transaction_amounts');

  const load = useCallback(async () => {
    if (!sessionToken || !accountId) return;
    setLoading(true);
    setError(false);
    try {
      const parsedMin = amountMin.trim() !== '' ? Number(amountMin) : undefined;
      const parsedMax = amountMax.trim() !== '' ? Number(amountMax) : undefined;
      const res = await bankApi.getAccountTransactions(sessionToken, accountId, {
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
        txType,
        status: statusFilter,
        amountMin: canSeeAmounts && parsedMin !== undefined && !Number.isNaN(parsedMin) ? parsedMin : undefined,
        amountMax: canSeeAmounts && parsedMax !== undefined && !Number.isNaN(parsedMax) ? parsedMax : undefined,
      });
      setData(res);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [sessionToken, accountId, dateFrom, dateTo, txType, statusFilter, amountMin, amountMax, canSeeAmounts]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleConfirmExport = async () => {
    if (!data || !sessionToken || !accountId || exporting) return;
    setExporting(true);
    try {
      await bankApi.recordCsvExport(sessionToken, accountId, data.transactions.length);

      const headers = [
        'transaction_id',
        'created_at',
        'tx_type',
        'status',
        'amount_dzd',
        'balance_after_dzd',
        'counterpart_masked',
        'processed_by',
        'chain_seq',
        'chain_status',
      ];
      const lines = [
        headers.join(','),
        ...data.transactions.map((tx) => {
          const actor = tx.processed_by
            ? data.employeeNames[tx.processed_by] ?? tx.processed_by
            : en.accountTransactions.mobileAppActor;
          const counterpart = tx.counterpart_account_id
            ? data.counterpartMasked[tx.counterpart_account_id] ?? '••••'
            : '';
          return [
            tx.transaction_id,
            tx.created_at,
            tx.tx_type,
            tx.status,
            tx.amount.toFixed(2),
            tx.balance_after.toFixed(2),
            counterpart,
            actor,
            tx.chain_seq,
            tx.chain_status,
          ]
            .map(sanitizeCsvCell)
            .join(',');
        }),
      ];

      const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${accountId}-transactions.csv`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      setExportDialogOpen(false);
      pushToast({
        tone: 'success',
        title: en.accountTransactions.exportSuccess,
        description: `${data.transactions.length} rows exported for ${accountId}.`,
      });
    } catch {
      pushToast({
        tone: 'error',
        title: en.common.genericErrorTitle,
        description: en.common.genericErrorDesc,
      });
    } finally {
      setExporting(false);
    }
  };

  const columns = useMemo<ColumnDef<Transaction, unknown>[]>(
    () => [
      {
        accessorKey: 'transaction_id',
        header: en.accountTransactions.columns.id,
        cell: ({ row }) => (
          <span className="font-mono text-xs font-semibold text-[var(--color-navy)] dark:text-[#9EC4F5]">
            {row.original.transaction_id}
          </span>
        ),
      },
      {
        accessorKey: 'created_at',
        header: en.accountTransactions.columns.date,
        cell: ({ row }) => (
          <span
            title={formatDateTime(row.original.created_at)}
            className="text-xs text-[var(--text-secondary)] tabular-nums"
          >
            {formatDateTimeCompact(row.original.created_at)}
          </span>
        ),
      },
      {
        accessorKey: 'tx_type',
        header: en.accountTransactions.columns.type,
        cell: ({ row }) => (
          <div className="flex items-center gap-2">
            <span className="text-xs font-medium text-[var(--text-primary)]">
              {en.common.status[row.original.tx_type]}
            </span>
            <StatusBadge status={row.original.status} />
          </div>
        ),
      },
      {
        accessorKey: 'amount',
        header: en.accountTransactions.columns.amount,
        cell: ({ row }) =>
          canSeeAmounts ? (
            <span className="font-mono text-xs font-semibold text-[var(--text-primary)] tabular-nums">
              {formatDzd(row.original.amount)}
            </span>
          ) : (
            <span className="rounded bg-[var(--bg-surface-muted)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-muted)]">
              {en.accountTransactions.restrictedValue}
            </span>
          ),
      },
      {
        accessorKey: 'balance_after',
        header: en.accountTransactions.columns.balanceAfter,
        cell: ({ row }) =>
          canSeeBalances ? (
            <span className="font-mono text-xs text-[var(--text-secondary)] tabular-nums">
              {formatDzd(row.original.balance_after)}
            </span>
          ) : (
            <span className="rounded bg-[var(--bg-surface-muted)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-muted)]">
              {en.accountTransactions.restrictedValue}
            </span>
          ),
      },
      {
        id: 'counterpart',
        header: en.accountTransactions.columns.counterpart,
        enableSorting: false,
        cell: ({ row }) => {
          const id = row.original.counterpart_account_id;
          return (
            <span className="font-mono text-xs text-[var(--text-secondary)]">
              {id && data ? data.counterpartMasked[id] ?? '••••' : '—'}
            </span>
          );
        },
      },
      {
        id: 'processed_by',
        header: en.accountTransactions.columns.processedBy,
        enableSorting: false,
        cell: ({ row }) => {
          const empId = row.original.processed_by;
          return (
            <span className="text-xs text-[var(--text-primary)]">
              {empId && data ? data.employeeNames[empId] ?? empId : en.accountTransactions.mobileAppActor}
            </span>
          );
        },
      },
      {
        accessorKey: 'chain_status',
        header: en.accountTransactions.columns.chain,
        cell: ({ row }) => <ChainBadge status={row.original.chain_status} />,
      },
    ],
    [canSeeAmounts, canSeeBalances, data]
  );

  const resetFilters = () => {
    setDateFrom('');
    setDateTo('');
    setTxType('all');
    setStatusFilter('all');
    setAmountMin('');
    setAmountMax('');
  };

  return (
    <div className="space-y-5">
      {loading && !data ? (
        <LoadingSkeleton cards={2} rows={6} />
      ) : error || !data ? (
        <ErrorState onRetry={() => void load()} />
      ) : (
        <>
          <div>
            <Link
              to={`/customers/${data.customer.customer_id}`}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--color-navy)] hover:underline dark:text-[#9EC4F5]"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {en.accountTransactions.backToCustomer}: {data.customer.first_name}{' '}
                {data.customer.last_name}
              </span>
            </Link>
          </div>

          <section className="app-card flex flex-wrap items-center justify-between gap-4 p-5">
            <div>
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="text-xl font-bold text-[var(--text-primary)]">
                  {en.accountTransactions.title}
                </h1>
                <StatusBadge status={data.account.status} />
              </div>
              <p className="mt-1 font-mono text-xs text-[var(--text-secondary)]">
                {data.account.account_id} · {en.accountTransactions.maskedAccountLabel}:{' '}
                {maskAccountNumber(data.account.account_number)} ·{' '}
                <span className="capitalize">{data.account.account_type}</span>
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-4">
              <div className="text-end">
                <div className="text-xs text-[var(--text-muted)]">
                  {en.accountTransactions.balanceLabel}
                </div>
                <div className="mt-0.5 font-mono text-lg font-bold tabular-nums text-[var(--text-primary)]">
                  {canSeeBalances ? formatDzd(data.account.balance) : en.accountTransactions.restrictedValue}
                </div>
              </div>

              <PermissionGate permission="create_transaction">
                {data.account.status === 'active' && (
                  <Link
                    to={`/transactions/new?accountId=${data.account.account_id}`}
                    className="inline-flex items-center gap-1.5 rounded-md bg-[var(--color-navy)] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[var(--color-navy-hover)]"
                  >
                    <ArrowLeftRight className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{en.customerDetail.newTransaction}</span>
                  </Link>
                )}
              </PermissionGate>

              <PermissionGate permission="export_transactions_csv">
                <button
                  type="button"
                  onClick={() => setExportDialogOpen(true)}
                  disabled={data.transactions.length === 0}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 py-2 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] disabled:opacity-45"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{en.accountTransactions.exportCsvButton}</span>
                </button>
              </PermissionGate>
            </div>
          </section>

          {!canSeeAmounts && (
            <div className="app-card flex items-center gap-2.5 border-s-4 border-s-[var(--color-amber)] bg-[var(--color-amber-soft)]/50 px-4 py-3 text-xs font-medium text-[var(--text-primary)]">
              <Lock className="h-4 w-4 shrink-0 text-[var(--color-amber)]" aria-hidden="true" />
              <span>{en.accountTransactions.restrictedBanner}</span>
            </div>
          )}

          <FilterBar onReset={resetFilters}>
            <div>
              <label
                htmlFor="tx-filter-from"
                className="block text-xs font-semibold text-[var(--text-secondary)]"
              >
                {en.accountTransactions.filters.dateFrom}
              </label>
              <input
                id="tx-filter-from"
                type="date"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                className="mt-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
              />
            </div>

            <div>
              <label
                htmlFor="tx-filter-to"
                className="block text-xs font-semibold text-[var(--text-secondary)]"
              >
                {en.accountTransactions.filters.dateTo}
              </label>
              <input
                id="tx-filter-to"
                type="date"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
                className="mt-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
              />
            </div>

            <div>
              <label
                htmlFor="tx-filter-type"
                className="block text-xs font-semibold text-[var(--text-secondary)]"
              >
                {en.accountTransactions.filters.txType}
              </label>
              <select
                id="tx-filter-type"
                value={txType}
                onChange={(e) => setTxType(e.target.value as TransactionType | 'all')}
                className="mt-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
              >
                <option value="all">{en.accountTransactions.filters.allTypes}</option>
                <option value="deposit">{en.common.status.deposit}</option>
                <option value="withdrawal">{en.common.status.withdrawal}</option>
                <option value="transfer_in">{en.common.status.transfer_in}</option>
                <option value="transfer_out">{en.common.status.transfer_out}</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="tx-filter-status"
                className="block text-xs font-semibold text-[var(--text-secondary)]"
              >
                {en.accountTransactions.filters.status}
              </label>
              <select
                id="tx-filter-status"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as TransactionStatus | 'all')}
                className="mt-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
              >
                <option value="all">{en.accountTransactions.filters.allStatuses}</option>
                <option value="completed">{en.common.status.completed}</option>
                <option value="failed">{en.common.status.failed}</option>
              </select>
            </div>

            {canSeeAmounts && (
              <>
                <div>
                  <label
                    htmlFor="tx-filter-min"
                    className="block text-xs font-semibold text-[var(--text-secondary)]"
                  >
                    {en.accountTransactions.filters.amountMin}
                  </label>
                  <input
                    id="tx-filter-min"
                    type="number"
                    min={0}
                    value={amountMin}
                    onChange={(e) => setAmountMin(e.target.value)}
                    placeholder="0"
                    className="mt-1 w-28 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs tabular-nums text-[var(--text-primary)]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="tx-filter-max"
                    className="block text-xs font-semibold text-[var(--text-secondary)]"
                  >
                    {en.accountTransactions.filters.amountMax}
                  </label>
                  <input
                    id="tx-filter-max"
                    type="number"
                    min={0}
                    value={amountMax}
                    onChange={(e) => setAmountMax(e.target.value)}
                    placeholder="Max"
                    className="mt-1 w-28 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs tabular-nums text-[var(--text-primary)]"
                  />
                </div>
              </>
            )}
          </FilterBar>

          <DataTable
            data={data.transactions}
            columns={columns}
            ariaLabel={en.accountTransactions.title}
            stickyHeader
            isLoading={loading}
            onRowClick={(tx) => setSelectedTx(tx)}
            emptyTitle={en.accountTransactions.emptyTitle}
            emptyDescription={en.accountTransactions.emptyDesc}
          />
        </>
      )}

      {/* Transaction Cryptographic Details Drawer */}
      <Drawer
        open={selectedTx !== null}
        title={en.accountTransactions.drawerTitle}
        subtitle={selectedTx?.transaction_id}
        onClose={() => setSelectedTx(null)}
      >
        {selectedTx && data && (
          <dl className="space-y-4 text-sm">
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-3">
              <dt className="text-xs font-semibold text-[var(--text-muted)]">
                {en.accountTransactions.drawerFields.chainStatus}
              </dt>
              <dd>
                <ChainBadge status={selectedTx.chain_status} />
              </dd>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <dt className="text-xs text-[var(--text-muted)]">
                  {en.accountTransactions.drawerFields.txId}
                </dt>
                <dd className="mt-0.5 font-mono text-xs font-semibold">
                  {selectedTx.transaction_id}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[var(--text-muted)]">
                  {en.accountTransactions.drawerFields.status}
                </dt>
                <dd className="mt-0.5">
                  <StatusBadge status={selectedTx.status} />
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[var(--text-muted)]">
                  {en.accountTransactions.drawerFields.type}
                </dt>
                <dd className="mt-0.5 text-xs font-medium">
                  {en.common.status[selectedTx.tx_type]}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[var(--text-muted)]">
                  {en.accountTransactions.drawerFields.createdAt}
                </dt>
                <dd className="mt-0.5 text-xs tabular-nums">
                  {formatDateTime(selectedTx.created_at)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[var(--text-muted)]">
                  {en.accountTransactions.drawerFields.amount}
                </dt>
                <dd className="mt-0.5 font-mono text-xs font-semibold tabular-nums">
                  {canSeeAmounts
                    ? formatDzd(selectedTx.amount)
                    : en.accountTransactions.restrictedValue}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[var(--text-muted)]">
                  {en.accountTransactions.drawerFields.balanceAfter}
                </dt>
                <dd className="mt-0.5 font-mono text-xs tabular-nums">
                  {canSeeBalances
                    ? formatDzd(selectedTx.balance_after)
                    : en.accountTransactions.restrictedValue}
                </dd>
              </div>
            </div>

            <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-muted)] p-4 space-y-3">
              <div>
                <dt className="text-xs text-[var(--text-muted)]">
                  {en.accountTransactions.drawerFields.idempotencyKey}
                </dt>
                <dd className="mt-1 break-all font-mono text-xs font-semibold text-[var(--text-primary)]">
                  {selectedTx.idempotency_key}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[var(--text-muted)]">
                  {en.accountTransactions.drawerFields.chainSeq}
                </dt>
                <dd className="mt-1 font-mono text-xs font-semibold tabular-nums">
                  #{selectedTx.chain_seq}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[var(--text-muted)]">
                  {en.accountTransactions.drawerFields.prevHash}
                </dt>
                <dd className="mt-1 font-mono text-xs font-semibold text-[var(--color-purple)] dark:text-[#C4B2F5]">
                  {shortHash(selectedTx.prev_hash, 12, 'GENESIS')}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[var(--text-muted)]">
                  {en.accountTransactions.drawerFields.rowHash}
                </dt>
                <dd className="mt-1 font-mono text-xs font-semibold text-[var(--color-teal-ink)]">
                  {shortHash(selectedTx.row_hash, 12)}
                </dd>
              </div>
            </div>
          </dl>
        )}
      </Drawer>

      <ConfirmDialog
        open={exportDialogOpen}
        title={en.accountTransactions.exportConfirmTitle}
        description={en.accountTransactions.exportConfirmDesc}
        confirmLabel={en.accountTransactions.exportConfirmButton}
        tone="navy"
        isLoading={exporting}
        onConfirm={() => void handleConfirmExport()}
        onCancel={() => setExportDialogOpen(false)}
      />
    </div>
  );
}
