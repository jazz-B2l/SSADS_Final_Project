import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Search, User, ShieldAlert, ArrowRight, Lock, X } from 'lucide-react';
import { bankApi } from '../api/client';
import type { CustomerListItem } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { en } from '../i18n/en';
import { canAccessRouteKey, hasPermission } from '../permissions/matrix';
import { maskEmail } from '../utils/masking';
import { StatusBadge } from './StatusBadge';

export interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
}

export function CommandPalette({ open, onClose }: CommandPaletteProps) {
  const navigate = useNavigate();
  const { sessionToken, employee } = useAuth();
  const [query, setQuery] = useState('');
  const [customers, setCustomers] = useState<CustomerListItem[]>([]);
  const [loading, setLoading] = useState(false);

  const canSearchCustomers = hasPermission(employee?.job_role, 'search_customers');

  const navTargets = useMemo(() => {
    const role = employee?.job_role;
    const all = [
      { key: 'dashboard' as const, label: en.nav.dashboard, path: '/' },
      { key: 'customers' as const, label: en.nav.customers, path: '/customers' },
      { key: 'new_transaction' as const, label: en.nav.newTransaction, path: '/transactions/new' },
      { key: 'monitoring' as const, label: en.nav.monitoring, path: '/monitoring' },
      { key: 'integrity' as const, label: en.nav.integrity, path: '/integrity' },
      { key: 'playbook' as const, label: en.nav.playbook, path: '/playbook' },
      { key: 'settings' as const, label: en.nav.settings, path: '/settings' },
    ];
    return all.filter((item) => {
      if (!canAccessRouteKey(role, item.key)) return false;
      if (!query.trim()) return true;
      return item.label.toLowerCase().includes(query.trim().toLowerCase());
    });
  }, [employee?.job_role, query]);

  useEffect(() => {
    if (!open) {
      setQuery('');
      setCustomers([]);
      return;
    }
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  useEffect(() => {
    if (!open || !canSearchCustomers || !sessionToken) {
      setCustomers([]);
      return;
    }
    let cancelled = false;
    setLoading(true);
    const timer = window.setTimeout(() => {
      void bankApi
        .getCustomers(sessionToken, { q: query, page: 1, pageSize: 8 })
        .then((res) => {
          if (!cancelled) setCustomers(res.items);
        })
        .catch(() => {
          if (!cancelled) setCustomers([]);
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, 120);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, canSearchCustomers, sessionToken, query]);

  if (!open) return null;

  const go = (path: string) => {
    navigate(path);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 px-4 pt-20 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-label={en.commandPalette.title}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="app-card w-full max-w-2xl overflow-hidden border border-[var(--border-strong)] shadow-[var(--shadow-elevated)]">
        <div className="flex items-center gap-3 border-b border-[var(--border-subtle)] px-4 py-3">
          <Search className="h-4 w-4 text-[var(--text-muted)]" aria-hidden="true" />
          <input
            type="text"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              canSearchCustomers
                ? en.commandPalette.placeholderCustomer
                : en.commandPalette.placeholderNav
            }
            aria-label={en.commandPalette.title}
            className="w-full bg-transparent text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
          />
          <span className="shrink-0 rounded border border-[var(--border-subtle)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-muted)]">
            {en.commandPalette.closeEsc}
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label={en.common.close}
            className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="max-h-96 overflow-y-auto p-3 space-y-4">
          {!canSearchCustomers && (
            <div className="flex items-center gap-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface-muted)] px-3 py-2 text-xs text-[var(--text-secondary)]">
              <Lock className="h-3.5 w-3.5 shrink-0 text-[var(--color-navy)] dark:text-[#9EC4F5]" aria-hidden="true" />
              <span>{en.commandPalette.auditorRestrictionNotice}</span>
            </div>
          )}

          {canSearchCustomers && (
            <div>
              <div className="mb-1.5 px-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Customers {loading ? '· Searching...' : ''}
              </div>
              {customers.length === 0 ? (
                <p className="px-2 py-2 text-xs text-[var(--text-muted)]">
                  {en.commandPalette.noResults}
                </p>
              ) : (
                <div className="space-y-1">
                  {customers.map((cust) => (
                    <button
                      key={cust.customer_id}
                      type="button"
                      onClick={() => go(`/customers/${cust.customer_id}`)}
                      className="flex w-full items-center justify-between gap-3 rounded-md px-3 py-2 text-start text-sm hover:bg-[var(--bg-surface-hover)]"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <User className="h-4 w-4 shrink-0 text-[var(--color-navy)] dark:text-[#9EC4F5]" aria-hidden="true" />
                        <div className="min-w-0">
                          <div className="truncate font-medium text-[var(--text-primary)]">
                            {cust.first_name} {cust.last_name}{' '}
                            <span className="font-mono text-xs text-[var(--text-muted)]">
                              ({cust.customer_id})
                            </span>
                          </div>
                          <div className="truncate text-xs text-[var(--text-secondary)]">
                            {maskEmail(cust.email)}
                            {cust.primary_account_masked ? ` · ${cust.primary_account_masked}` : ''}
                          </div>
                        </div>
                      </div>
                      <StatusBadge status={cust.status} />
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          <div>
            <div className="mb-1.5 px-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Workspaces
            </div>
            {navTargets.length === 0 ? (
              <p className="px-2 py-2 text-xs text-[var(--text-muted)]">
                {en.commandPalette.noResults}
              </p>
            ) : (
              <div className="space-y-1">
                {navTargets.map((item) => (
                  <button
                    key={item.path}
                    type="button"
                    onClick={() => go(item.path)}
                    className="flex w-full items-center justify-between rounded-md px-3 py-2 text-start text-sm hover:bg-[var(--bg-surface-hover)]"
                  >
                    <span className="flex items-center gap-2.5 font-medium text-[var(--text-primary)]">
                      <ShieldAlert className="h-4 w-4 text-[var(--color-teal)]" aria-hidden="true" />
                      {item.label}
                    </span>
                    <ArrowRight className="h-3.5 w-3.5 text-[var(--text-muted)]" aria-hidden="true" />
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
