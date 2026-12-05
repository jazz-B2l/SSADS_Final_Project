export interface JsonDiffProps {
  oldData: Record<string, unknown> | null;
  newData: Record<string, unknown> | null;
  oldTitle?: string;
  newTitle?: string;
}

type DiffStatus = 'added' | 'removed' | 'changed' | 'unchanged';

function formatValue(val: unknown): string {
  if (val === undefined) return '—';
  if (val === null) return 'null';
  if (typeof val === 'string') return `"${val}"`;
  if (typeof val === 'object') return JSON.stringify(val);
  return String(val);
}

export function JsonDiff({
  oldData,
  newData,
  oldTitle = 'old_data',
  newTitle = 'new_data',
}: JsonDiffProps) {
  const keys = Array.from(
    new Set([...Object.keys(oldData ?? {}), ...Object.keys(newData ?? {})])
  ).sort();

  if (keys.length === 0) {
    return (
      <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface-muted)] p-4 text-xs text-[var(--text-muted)]">
        No structured JSON payload recorded for this event.
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface-muted)] p-3">
          <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
            {oldTitle}
          </div>
          <pre className="overflow-x-auto font-mono text-xs leading-5 text-[var(--text-primary)]">
            {oldData ? JSON.stringify(oldData, null, 2) : 'null'}
          </pre>
        </div>
        <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface-muted)] p-3">
          <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
            {newTitle}
          </div>
          <pre className="overflow-x-auto font-mono text-xs leading-5 text-[var(--text-primary)]">
            {newData ? JSON.stringify(newData, null, 2) : 'null'}
          </pre>
        </div>
      </div>

      <div className="overflow-hidden rounded-md border border-[var(--border-subtle)]">
        <table className="w-full border-collapse text-start text-xs">
          <thead className="bg-[var(--bg-surface-muted)] text-[var(--text-secondary)]">
            <tr>
              <th className="px-3 py-2 text-start font-semibold">Field</th>
              <th className="px-3 py-2 text-start font-semibold">Diff</th>
              <th className="px-3 py-2 text-start font-semibold">Before</th>
              <th className="px-3 py-2 text-start font-semibold">After</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-subtle)]">
            {keys.map((key) => {
              const hasOld = oldData !== null && key in oldData;
              const hasNew = newData !== null && key in newData;
              const oldVal = hasOld ? oldData?.[key] : undefined;
              const newVal = hasNew ? newData?.[key] : undefined;

              let status: DiffStatus = 'unchanged';
              if (!hasOld && hasNew) status = 'added';
              else if (hasOld && !hasNew) status = 'removed';
              else if (JSON.stringify(oldVal) !== JSON.stringify(newVal)) status = 'changed';

              const rowBg =
                status === 'added'
                  ? 'bg-[var(--color-teal-soft)]/60'
                  : status === 'removed'
                    ? 'bg-[var(--color-red-soft)]/60'
                    : status === 'changed'
                      ? 'bg-[var(--color-amber-soft)]/60'
                      : '';

              return (
                <tr key={key} className={rowBg}>
                  <td className="px-3 py-1.5 font-mono font-semibold text-[var(--text-primary)]">
                    {key}
                  </td>
                  <td className="px-3 py-1.5 uppercase tracking-wider text-[10px] font-bold">
                    {status}
                  </td>
                  <td className="px-3 py-1.5 font-mono text-[var(--text-secondary)]">
                    {formatValue(oldVal)}
                  </td>
                  <td className="px-3 py-1.5 font-mono text-[var(--text-primary)]">
                    {formatValue(newVal)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
