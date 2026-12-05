export interface LoadingSkeletonProps {
  cards?: number;
  rows?: number;
}

export function LoadingSkeleton({ cards = 4, rows = 5 }: LoadingSkeletonProps) {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading content">
      {cards > 0 && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: cards }).map((_, i) => (
            <div key={i} className="app-card p-4">
              <div className="h-3 w-28 animate-pulse rounded bg-[var(--bg-surface-muted)]" />
              <div className="mt-3 h-7 w-20 animate-pulse rounded bg-[var(--bg-surface-muted)]" />
            </div>
          ))}
        </div>
      )}
      {rows > 0 && (
        <div className="app-card divide-y divide-[var(--border-subtle)] p-4">
          {Array.from({ length: rows }).map((_, i) => (
            <div key={i} className="flex items-center gap-4 py-3">
              <div className="h-4 w-24 animate-pulse rounded bg-[var(--bg-surface-muted)]" />
              <div className="h-4 flex-1 animate-pulse rounded bg-[var(--bg-surface-muted)]" />
              <div className="h-4 w-32 animate-pulse rounded bg-[var(--bg-surface-muted)]" />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
