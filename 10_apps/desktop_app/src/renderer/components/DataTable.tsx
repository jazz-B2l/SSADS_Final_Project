import {
  flexRender,
  getCoreRowModel,
  getSortedRowModel,
  type ColumnDef,
  type SortingState,
  useReactTable,
} from '@tanstack/react-table';
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { EmptyState } from './EmptyState';

export interface DataTableProps<TData> {
  data: TData[];
  columns: ColumnDef<TData, unknown>[];
  ariaLabel: string;
  stickyHeader?: boolean;
  onRowClick?: (row: TData) => void;
  getRowClassName?: (row: TData) => string;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyAction?: ReactNode;
  isLoading?: boolean;
}

export function DataTable<TData>({
  data,
  columns,
  ariaLabel,
  stickyHeader = false,
  onRowClick,
  getRowClassName,
  emptyTitle = 'No records available',
  emptyDescription = 'No entries match your current criteria.',
  emptyAction,
  isLoading = false,
}: DataTableProps<TData>) {
  const [sorting, setSorting] = useState<SortingState>([]);

  const table = useReactTable({
    data,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  if (isLoading) {
    return (
      <div className="app-card overflow-hidden">
        <div className="divide-y divide-[var(--border-subtle)] p-4">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div key={idx} className="flex items-center gap-4 py-3">
              <div className="h-4 w-24 animate-pulse rounded bg-[var(--bg-surface-muted)]" />
              <div className="h-4 flex-1 animate-pulse rounded bg-[var(--bg-surface-muted)]" />
              <div className="h-4 w-32 animate-pulse rounded bg-[var(--bg-surface-muted)]" />
              <div className="h-5 w-20 animate-pulse rounded bg-[var(--bg-surface-muted)]" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (data.length === 0) {
    return <EmptyState title={emptyTitle} description={emptyDescription} action={emptyAction} />;
  }

  return (
    <div
      className={`app-card overflow-hidden ${
        stickyHeader ? 'sticky-table-container' : 'overflow-x-auto'
      }`}
    >
      <table className="w-full border-collapse text-start text-sm" aria-label={ariaLabel}>
        <thead
          className={`border-b border-[var(--border-subtle)] bg-[var(--bg-surface-muted)] text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)] ${
            stickyHeader ? 'sticky-table-header' : ''
          }`}
        >
          {table.getHeaderGroups().map((headerGroup) => (
            <tr key={headerGroup.id}>
              {headerGroup.headers.map((header) => {
                const canSort = header.column.getCanSort();
                const sorted = header.column.getIsSorted();
                return (
                  <th
                    key={header.id}
                    scope="col"
                    className="whitespace-nowrap px-3 py-2.5 text-start font-semibold"
                  >
                    {header.isPlaceholder ? null : canSort ? (
                      <button
                        type="button"
                        onClick={header.column.getToggleSortingHandler()}
                        className="inline-flex items-center gap-1 rounded py-0.5 text-start font-semibold hover:text-[var(--text-primary)]"
                      >
                        {flexRender(header.column.columnDef.header, header.getContext())}
                        {sorted === 'asc' ? (
                          <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : sorted === 'desc' ? (
                          <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : (
                          <ArrowUpDown className="h-3.5 w-3.5 opacity-50" aria-hidden="true" />
                        )}
                      </button>
                    ) : (
                      flexRender(header.column.columnDef.header, header.getContext())
                    )}
                  </th>
                );
              })}
            </tr>
          ))}
        </thead>
        <tbody className="divide-y divide-[var(--border-subtle)]">
          {table.getRowModel().rows.map((row) => {
            const customRowClass = getRowClassName ? getRowClassName(row.original) : '';
            const clickable = Boolean(onRowClick);
            return (
              <tr
                key={row.id}
                onClick={clickable ? () => onRowClick?.(row.original) : undefined}
                onKeyDown={
                  clickable
                    ? (e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onRowClick?.(row.original);
                        }
                      }
                    : undefined
                }
                tabIndex={clickable ? 0 : undefined}
                className={`transition-colors ${
                  clickable
                    ? 'cursor-pointer hover:bg-[var(--bg-surface-hover)] focus-visible:bg-[var(--bg-surface-hover)]'
                    : 'hover:bg-[var(--bg-surface-hover)]/60'
                } ${customRowClass}`}
              >
                {row.getVisibleCells().map((cell) => (
                  <td
                    key={cell.id}
                    className="whitespace-nowrap px-3 py-2.5 text-xs text-[var(--text-primary)]"
                  >
                    {flexRender(cell.column.columnDef.cell, cell.getContext())}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
