import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard,
  Users,
  ArrowLeftRight,
  Activity,
  ShieldCheck,
  BookOpenCheck,
  Settings,
  LogOut,
  Lock,
  Search,
  Landmark,
  AlertTriangle,
} from 'lucide-react';
import { useAuth } from '../auth/AuthContext';
import { en } from '../i18n/en';
import { formatCountdown } from '../utils/formatting';
import { canAccessRouteKey, type AppRouteKey } from '../permissions/matrix';
import { CommandPalette } from './CommandPalette';
import { useToast } from './ToastContainer';

interface NavConfig {
  key: AppRouteKey;
  to: string;
  label: string;
  icon: ReactNode;
}

const NAV_ITEMS: NavConfig[] = [
  {
    key: 'dashboard',
    to: '/',
    label: en.nav.dashboard,
    icon: <LayoutDashboard className="h-4 w-4 shrink-0" aria-hidden="true" />,
  },
  {
    key: 'customers',
    to: '/customers',
    label: en.nav.customers,
    icon: <Users className="h-4 w-4 shrink-0" aria-hidden="true" />,
  },
  {
    key: 'new_transaction',
    to: '/transactions/new',
    label: en.nav.newTransaction,
    icon: <ArrowLeftRight className="h-4 w-4 shrink-0" aria-hidden="true" />,
  },
  {
    key: 'monitoring',
    to: '/monitoring',
    label: en.nav.monitoring,
    icon: <Activity className="h-4 w-4 shrink-0" aria-hidden="true" />,
  },
  {
    key: 'integrity',
    to: '/integrity',
    label: en.nav.integrity,
    icon: <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />,
  },
  {
    key: 'playbook',
    to: '/playbook',
    label: en.nav.playbook,
    icon: <BookOpenCheck className="h-4 w-4 shrink-0" aria-hidden="true" />,
  },
  {
    key: 'settings',
    to: '/settings',
    label: en.nav.settings,
    icon: <Settings className="h-4 w-4 shrink-0" aria-hidden="true" />,
  },
];

export function EnvironmentBanner() {
  return (
    <div
      role="status"
      className="flex items-center justify-center gap-2 border-b border-amber-500/30 bg-[#FEF3C7] px-4 py-1 text-xs font-bold tracking-wider text-[#78350F] dark:bg-[#3B2608] dark:text-[#FCD34D]"
    >
      <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{en.app.envBanner}</span>
    </div>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const {
    employee,
    isLocked,
    secondsUntilAutoLock,
    unlockSession,
    lockSessionNow,
    logout,
  } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const { clearToasts } = useToast();

  const [paletteOpen, setPaletteOpen] = useState(false);
  const [unlockPassword, setUnlockPassword] = useState('');
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [unlockSubmitting, setUnlockSubmitting] = useState(false);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (!isLocked) {
          setPaletteOpen((prev) => !prev);
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isLocked]);

  useEffect(() => {
    if (isLocked) {
      setPaletteOpen(false);
      clearToasts();
    }
  }, [isLocked, clearToasts]);

  if (!employee) return null;

  const allowedNavItems = NAV_ITEMS.filter((item) =>
    canAccessRouteKey(employee.job_role, item.key)
  );

  const handleUnlockSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (unlockSubmitting) return;
    setUnlockError(null);
    setUnlockSubmitting(true);
    try {
      const ok = await unlockSession(unlockPassword);
      setUnlockPassword('');
      if (!ok) {
        setUnlockError(en.auth.genericAuthFailure);
      }
    } finally {
      setUnlockSubmitting(false);
    }
  };

  const handleSignOut = async () => {
    clearToasts();
    await logout();
    navigate('/login');
  };

  const timerWarning = secondsUntilAutoLock <= 60;

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[var(--bg-canvas)]">
      <EnvironmentBanner />

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Dark Navy Sidebar (240px) */}
        <aside
          aria-label="Primary Sidebar"
          className="app-sidebar flex flex-col justify-between text-white"
        >
          <div>
            <div className="flex items-center gap-3 border-b border-white/10 px-5 py-4">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white/10 text-white">
                <Landmark className="h-5 w-5" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <div className="truncate text-sm font-bold tracking-tight text-white">
                  SynthBank Core
                </div>
                <div className="truncate text-[11px] text-slate-300">
                  Staff Security Console
                </div>
              </div>
            </div>

            <nav aria-label="Role Navigation" className="space-y-1 p-3">
              {allowedNavItems.map((item) => {
                const isActive =
                  item.to === '/'
                    ? location.pathname === '/'
                    : location.pathname === item.to ||
                      (item.to === '/customers' &&
                        (location.pathname.startsWith('/customers') ||
                          location.pathname.startsWith('/accounts')));

                return (
                  <NavLink
                    key={item.key}
                    to={item.to}
                    className={`flex items-center gap-3 rounded-md px-3 py-2.5 text-sm font-medium transition-colors ${
                      isActive
                        ? 'bg-[var(--color-navy-sidebar-active)] text-white shadow-sm'
                        : 'text-slate-300 hover:bg-white/10 hover:text-white'
                    }`}
                  >
                    {item.icon}
                    <span className="truncate">{item.label}</span>
                  </NavLink>
                );
              })}
            </nav>
          </div>

          <div className="border-t border-white/10 p-4 text-[11px] text-slate-300">
            <div className="font-semibold text-white">{en.app.versionLabel}</div>
            <div className="mt-0.5 text-slate-400">Zero-persistence memory session</div>
          </div>
        </aside>

        {/* Main Workspace */}
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          {/* Top Bar */}
          <header className="flex h-16 shrink-0 items-center justify-between gap-4 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-6">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setPaletteOpen(true)}
                className="inline-flex items-center gap-2.5 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface-muted)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
              >
                <Search className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{en.nav.commandPaletteHint}</span>
              </button>
            </div>

            <div className="flex items-center gap-3">
              <div
                className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-semibold tabular-nums ${
                  timerWarning
                    ? 'border-[var(--color-red)]/40 bg-[var(--color-red-soft)] text-[var(--color-red)] dark:text-[#F29BA7]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-surface-muted)] text-[var(--text-secondary)]'
                }`}
                title="Inactivity auto-lock countdown"
              >
                <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {en.nav.autoLockLabel} {formatCountdown(secondsUntilAutoLock)}
                </span>
              </div>

              <div className="hidden h-6 w-px bg-[var(--border-subtle)] sm:block" />

              <div className="flex items-center gap-2.5">
                <div className="text-end">
                  <div className="text-xs font-semibold text-[var(--text-primary)]">
                    {employee.full_name}
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)]">{employee.employee_id}</div>
                </div>
                <span className="rounded-md border border-[var(--color-navy)]/30 bg-[#E8EFF7] px-2.5 py-1 text-xs font-semibold text-[var(--color-navy)] dark:border-[#6CA0DC]/35 dark:bg-[#1F3A5F]/40 dark:text-[#9EC4F5]">
                  {en.roles[employee.job_role]}
                </span>
              </div>

              <button
                type="button"
                onClick={lockSessionNow}
                title={en.nav.lockNow}
                className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
              >
                <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden xl:inline">{en.nav.lockNow}</span>
              </button>

              <button
                type="button"
                onClick={() => void handleSignOut()}
                className="inline-flex items-center gap-1.5 rounded-md border border-[var(--color-red)]/35 bg-[var(--color-red-soft)] px-3 py-1.5 text-xs font-semibold text-[var(--color-red)] hover:opacity-90 dark:text-[#F29BA7]"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{en.nav.logout}</span>
              </button>
            </div>
          </header>

          {/* Content Area — unmounted when session is locked so PII cannot linger in DOM */}
          <main className="flex-1 overflow-y-auto p-6">
            {isLocked ? (
              <div
                className="flex h-full items-center justify-center"
                role="dialog"
                aria-modal="true"
                aria-labelledby="lock-modal-title"
              >
                <form
                  onSubmit={(e) => void handleUnlockSubmit(e)}
                  className="app-card w-full max-w-md border border-[var(--border-strong)] p-6 shadow-[var(--shadow-elevated)]"
                >
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#E8EFF7] text-[var(--color-navy)] dark:bg-[#1F3A5F]/40 dark:text-[#9EC4F5]">
                      <Lock className="h-5 w-5" aria-hidden="true" />
                    </div>
                    <div>
                      <h1 id="lock-modal-title" className="text-base font-bold text-[var(--text-primary)]">
                        {en.auth.lockModalTitle}
                      </h1>
                      <p className="text-xs text-[var(--text-secondary)]">
                        {employee.full_name} · {en.roles[employee.job_role]}
                      </p>
                    </div>
                  </div>

                  <p className="mt-3 text-xs leading-relaxed text-[var(--text-secondary)]">
                    {en.auth.lockModalSubtitle}
                  </p>

                  {unlockError && (
                    <div
                      role="alert"
                      className="mt-3 rounded-md border border-[var(--color-red)]/40 bg-[var(--color-red-soft)] px-3 py-2 text-xs font-medium text-[var(--color-red)] dark:text-[#F29BA7]"
                    >
                      {unlockError}
                    </div>
                  )}

                  <div className="mt-4">
                    <label
                      htmlFor="reauth-password"
                      className="block text-xs font-semibold text-[var(--text-secondary)]"
                    >
                      {en.auth.passwordLabel}
                    </label>
                    <input
                      id="reauth-password"
                      type="password"
                      autoFocus
                      required
                      value={unlockPassword}
                      onChange={(e) => setUnlockPassword(e.target.value)}
                      placeholder={en.auth.passwordPlaceholder}
                      className="mt-1.5 w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-sm text-[var(--text-primary)]"
                    />
                  </div>

                  <div className="mt-5 flex items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => void handleSignOut()}
                      className="text-xs font-medium text-[var(--text-secondary)] underline hover:text-[var(--text-primary)]"
                    >
                      {en.auth.signOutInstead}
                    </button>
                    <button
                      type="submit"
                      disabled={unlockSubmitting}
                      className="rounded-md bg-[var(--color-navy)] px-4 py-2 text-sm font-semibold text-white hover:bg-[var(--color-navy-hover)] disabled:opacity-50"
                    >
                      {unlockSubmitting ? 'Verifying...' : en.auth.unlockButton}
                    </button>
                  </div>
                </form>
              </div>
            ) : (
              children
            )}
          </main>
        </div>
      </div>

      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
    </div>
  );
}
