import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { ColumnDef } from '@tanstack/react-table';
import { Search, ChevronLeft, ChevronRight } from 'lucide-react';
import { bankApi } from '../api/client';
import type { CustomerListItem, CustomerStatus } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { DataTable } from '../components/DataTable';
import { ErrorState } from '../components/ErrorState';
import { FilterBar } from '../components/FilterBar';
import { StatusBadge } from '../components/StatusBadge';
import { en } from '../i18n/en';
import { formatDateOnly } from '../utils/formatting';
import { maskEmail, maskPhone } from '../utils/masking';

const PAGE_SIZE = 10;

export function CustomersPage() {
  const { sessionToken } = useAuth();
  const navigate = useNavigate();

  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<CustomerStatus | 'all'>('all');
  const [page, setPage] = useState(1);

  const [items, setItems] = useState<CustomerListItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  const load = useCallback(async () => {
    if (!sessionToken) return;
    setLoading(true);
    setError(false);
    try {
      const res = await bankApi.getCustomers(sessionToken, {
        q: query,
        status: statusFilter,
        page,
        pageSize: PAGE_SIZE,
      });
      setItems(res.items);
      setTotal(res.total);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [sessionToken, query, statusFilter, page]);

  useEffect(() => {
    void load();
  }, [load]);

  const columns = useMemo<ColumnDef<CustomerListItem, unknown>[]>(
    () => [
      {
        accessorKey: 'customer_id',
        header: en.customers.columns.customerId,
        cell: ({ row }) => (
          <span className="font-mono text-xs font-semibold text-[var(--color-navy)] dark:text-[#9EC4F5]">
            {row.original.customer_id}
          </span>
        ),
      },
      {
        id: 'full_name',
        accessorFn: (row) => `${row.first_name} ${row.last_name}`,
        header: en.customers.columns.fullName,
        cell: ({ row }) => (
          <div>
            <div className="font-medium text-[var(--text-primary)]">
              {row.original.first_name} {row.original.last_name}
            </div>
            {row.original.primary_account_masked && (
              <div className="font-mono text-[11px] text-[var(--text-muted)]">
                {row.original.primary_account_masked}
                {row.original.account_count > 1 ? ` (+${row.original.account_count - 1})` : ''}
              </div>
            )}
          </div>
        ),
      },
      {
        accessorKey: 'email',
        header: en.customers.columns.email,
        cell: ({ row }) => (
          <span className="font-mono text-xs text-[var(--text-secondary)]">
            {maskEmail(row.original.email)}
          </span>
        ),
      },
      {
        accessorKey: 'phone',
        header: en.customers.columns.phone,
        cell: ({ row }) => (
          <span className="font-mono text-xs text-[var(--text-secondary)]">
            {maskPhone(row.original.phone)}
          </span>
        ),
      },
      {
        accessorKey: 'status',
        header: en.customers.columns.status,
        cell: ({ row }) => <StatusBadge status={row.original.status} />,
      },
      {
        accessorKey: 'created_at',
        header: en.customers.columns.createdAt,
        cell: ({ row }) => (
          <span className="text-xs text-[var(--text-secondary)] tabular-nums">
            {formatDateOnly(row.original.created_at)}
          </span>
        ),
      },
      {
        id: 'actions',
        header: en.customers.columns.actions,
        enableSorting: false,
        cell: ({ row }) => (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              navigate(`/customers/${row.original.customer_id}`);
            }}
            className="rounded border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
          >
            {en.customers.viewDetails}
          </button>
        ),
      },
    ],
    [navigate]
  );

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const startItem = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const endItem = Math.min(total, page * PAGE_SIZE);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-[var(--text-primary)]">
          {en.customers.title}
        </h1>
        <p className="mt-1 text-sm text-[var(--text-secondary)]">{en.customers.subtitle}</p>
      </div>

      <FilterBar
        onReset={() => {
          setQuery('');
          setStatusFilter('all');
          setPage(1);
        }}
      >
        <div className="min-w-[340px] flex-1">
          <label
            htmlFor="customer-search-input"
            className="block text-xs font-semibold text-[var(--text-secondary)]"
          >
            Search
          </label>
          <div className="relative mt-1">
            <Search
              className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]"
              aria-hidden="true"
            />
            <input
              id="customer-search-input"
              type="text"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(1);
              }}
              placeholder={en.customers.searchPlaceholder}
              className="w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] py-1.5 ps-9 pe-3 text-sm text-[var(--text-primary)]"
            />
          </div>
        </div>

        <div>
          <label
            htmlFor="customer-status-filter"
            className="block text-xs font-semibold text-[var(--text-secondary)]"
          >
            {en.customers.statusFilterLabel}
          </label>
          <select
            id="customer-status-filter"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value as CustomerStatus | 'all');
              setPage(1);
            }}
            className="mt-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-sm text-[var(--text-primary)]"
          >
            <option value="all">{en.customers.allStatuses}</option>
            <option value="active">{en.common.status.active}</option>
            <option value="suspended">{en.common.status.suspended}</option>
            <option value="closed">{en.common.status.closed}</option>
          </select>
        </div>
      </FilterBar>

      {error ? (
        <ErrorState onRetry={() => void load()} />
      ) : (
        <>
          <DataTable
            data={items}
            columns={columns}
            ariaLabel={en.customers.title}
            isLoading={loading}
            onRowClick={(row) => navigate(`/customers/${row.customer_id}`)}
            emptyTitle={en.customers.emptyTitle}
            emptyDescription={en.customers.emptyDesc}
          />

          <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-[var(--text-secondary)]">
            <span className="tabular-nums">
              {en.customers.paginationSummary(startItem, endItem, total)}
            </span>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="inline-flex items-center gap-1 rounded border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] disabled:opacity-45"
              >
                <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{en.customers.paginationPrev}</span>
              </button>
              <span className="px-2 font-mono tabular-nums">
                {page} / {totalPages}
              </span>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="inline-flex items-center gap-1 rounded border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] disabled:opacity-45"
              >
                <span>{en.customers.paginationNext}</span>
                <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
