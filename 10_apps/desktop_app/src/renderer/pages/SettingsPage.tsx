import { useMemo, useState, type FormEvent } from 'react';
import { ShieldCheck, KeyRound, Monitor, Sun, Moon, UserCheck } from 'lucide-react';
import { z } from 'zod';
import { bankApi } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { useTheme } from '../hooks/useTheme';
import { useToast } from '../components/ToastContainer';
import { en } from '../i18n/en';
import { formatDateTime } from '../utils/formatting';

const passwordSchema = z.object({
  currentPassword: z.string().min(1, 'Current password is required.'),
  newPassword: z.string().min(12, 'New password must be at least 12 characters.'),
  confirmPassword: z.string().min(1, 'Confirm your new password.'),
});

function computePasswordStrength(pwd: string): number {
  if (!pwd) return 0;
  let score = 0;
  if (pwd.length >= 12) score += 1;
  if (/[A-Z]/.test(pwd)) score += 1;
  if (/[a-z]/.test(pwd)) score += 1;
  if (/\d/.test(pwd)) score += 1;
  if (/[^A-Za-z0-9]/.test(pwd)) score += 1;
  return Math.min(4, Math.max(0, score - 1));
}

export function SettingsPage() {
  const { employee, sessionToken, sessionId, authenticatedAt } = useAuth();
  const { theme, setTheme } = useTheme();
  const { pushToast } = useToast();

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const strengthIndex = useMemo(() => computePasswordStrength(newPassword), [newPassword]);
  const strengthLabel = en.settings.strengthLevels[strengthIndex];

  if (!employee || !sessionToken) return null;

  const handlePasswordSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;

    const parsed = passwordSchema.safeParse({
      currentPassword,
      newPassword,
      confirmPassword,
    });
    if (!parsed.success) {
      setFormError(parsed.error.issues[0]?.message ?? en.common.genericErrorDesc);
      return;
    }
    if (parsed.data.newPassword !== parsed.data.confirmPassword) {
      setFormError(en.settings.passwordMismatch);
      return;
    }

    setFormError(null);
    setSubmitting(true);
    try {
      await bankApi.changePassword(
        sessionToken,
        parsed.data.currentPassword,
        parsed.data.newPassword
      );
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      pushToast({
        tone: 'success',
        title: en.settings.passwordSuccess,
      });
    } catch {
      setFormError(en.auth.genericAuthFailure);
    } finally {
      setSubmitting(false);
    }
  };

  const strengthColor =
    strengthIndex <= 1
      ? 'bg-[var(--color-red)]'
      : strengthIndex === 2
        ? 'bg-amber-500'
        : 'bg-[var(--color-teal)]';

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-[var(--text-primary)]">
          {en.settings.title}
        </h1>
        <p className="mt-1 text-sm text-[var(--text-secondary)]">{en.settings.subtitle}</p>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Profile Card */}
        <section className="app-card p-5">
          <div className="flex items-center gap-2.5 border-b border-[var(--border-subtle)] pb-3">
            <UserCheck className="h-4 w-4 text-[var(--color-navy)] dark:text-[#9EC4F5]" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">
              {en.settings.profileTitle}
            </h2>
          </div>

          <dl className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 text-sm">
            <div>
              <dt className="text-xs text-[var(--text-muted)]">{en.settings.employeeIdLabel}</dt>
              <dd className="mt-0.5 font-mono font-semibold text-[var(--text-primary)]">
                {employee.employee_id}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-[var(--text-muted)]">{en.settings.fullNameLabel}</dt>
              <dd className="mt-0.5 font-semibold text-[var(--text-primary)]">
                {employee.full_name}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-[var(--text-muted)]">{en.settings.emailLabel}</dt>
              <dd className="mt-0.5 text-[var(--text-primary)]">{employee.email}</dd>
            </div>
            <div>
              <dt className="text-xs text-[var(--text-muted)]">{en.settings.departmentLabel}</dt>
              <dd className="mt-0.5 text-[var(--text-primary)]">{employee.department}</dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-xs text-[var(--text-muted)]">{en.settings.roleLabel}</dt>
              <dd className="mt-1">
                <span className="inline-flex rounded-md border border-[var(--color-navy)]/30 bg-[#E8EFF7] px-2.5 py-1 text-xs font-semibold text-[var(--color-navy)] dark:bg-[#1F3A5F]/40 dark:text-[#9EC4F5]">
                  {en.roles[employee.job_role]}
                </span>
              </dd>
            </div>
          </dl>
        </section>

        {/* Active Session & MFA */}
        <section className="space-y-6">
          <div className="app-card p-5">
            <div className="flex items-center gap-2.5 border-b border-[var(--border-subtle)] pb-3">
              <ShieldCheck className="h-4 w-4 text-[var(--color-teal)]" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                {en.settings.mfaTitle}
              </h2>
            </div>
            <div className="mt-3">
              <span className="inline-flex items-center gap-1.5 rounded border border-[var(--color-teal)]/35 bg-[var(--color-teal-soft)] px-2.5 py-1 text-xs font-semibold text-[var(--color-teal-ink)]">
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                {en.settings.mfaEnforcedBadge}
              </span>
              <p className="mt-2.5 text-xs leading-relaxed text-[var(--text-secondary)]">
                {en.settings.mfaDesc}
              </p>
            </div>
          </div>

          <div className="app-card p-5">
            <div className="flex items-center gap-2.5 border-b border-[var(--border-subtle)] pb-3">
              <Monitor className="h-4 w-4 text-[var(--color-navy)] dark:text-[#9EC4F5]" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                {en.settings.sessionTitle}
              </h2>
            </div>
            <dl className="mt-3 space-y-2 text-xs">
              <div className="flex items-center justify-between gap-4">
                <dt className="text-[var(--text-muted)]">{en.settings.sessionIdLabel}</dt>
                <dd className="font-mono font-semibold text-[var(--text-primary)]">{sessionId}</dd>
              </div>
              <div className="flex items-center justify-between gap-4">
                <dt className="text-[var(--text-muted)]">{en.settings.sessionStartedLabel}</dt>
                <dd className="font-mono text-[var(--text-primary)]">
                  {formatDateTime(authenticatedAt)}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-4">
                <dt className="text-[var(--text-muted)]">{en.settings.autoLockTimeoutLabel}</dt>
                <dd className="font-semibold text-[var(--text-primary)]">
                  {en.settings.autoLockTimeoutValue}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-4">
                <dt className="text-[var(--text-muted)]">{en.settings.storagePolicyLabel}</dt>
                <dd className="font-semibold text-[var(--color-teal-ink)]">
                  {en.settings.storagePolicyValue}
                </dd>
              </div>
            </dl>
          </div>
        </section>

        {/* Change Password */}
        <section className="app-card p-5">
          <div className="flex items-center gap-2.5 border-b border-[var(--border-subtle)] pb-3">
            <KeyRound className="h-4 w-4 text-[var(--color-navy)] dark:text-[#9EC4F5]" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">
              {en.settings.passwordTitle}
            </h2>
          </div>

          <form onSubmit={(e) => void handlePasswordSubmit(e)} className="mt-4 space-y-3" noValidate>
            {formError && (
              <div
                role="alert"
                className="rounded-md border border-[var(--color-red)]/40 bg-[var(--color-red-soft)] px-3 py-2 text-xs font-medium text-[var(--color-red)] dark:text-[#F29BA7]"
              >
                {formError}
              </div>
            )}

            <div>
              <label
                htmlFor="settings-current-pwd"
                className="block text-xs font-semibold text-[var(--text-secondary)]"
              >
                {en.settings.currentPasswordLabel}
              </label>
              <input
                id="settings-current-pwd"
                type="password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                disabled={submitting}
                className="mt-1 w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-sm text-[var(--text-primary)]"
              />
            </div>

            <div>
              <label
                htmlFor="settings-new-pwd"
                className="block text-xs font-semibold text-[var(--text-secondary)]"
              >
                {en.settings.newPasswordLabel}
              </label>
              <input
                id="settings-new-pwd"
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                disabled={submitting}
                className="mt-1 w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-sm text-[var(--text-primary)]"
              />

              <div className="mt-2 space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[var(--text-muted)]">{en.settings.strengthLabel}</span>
                  <span className="font-semibold text-[var(--text-primary)]">{strengthLabel}</span>
                </div>
                <div className="grid grid-cols-4 gap-1.5">
                  {[0, 1, 2, 3].map((step) => (
                    <div
                      key={step}
                      className={`h-1.5 rounded-full ${
                        newPassword && step <= strengthIndex
                          ? strengthColor
                          : 'bg-[var(--bg-surface-muted)]'
                      }`}
                    />
                  ))}
                </div>
              </div>
            </div>

            <div>
              <label
                htmlFor="settings-confirm-pwd"
                className="block text-xs font-semibold text-[var(--text-secondary)]"
              >
                {en.settings.confirmPasswordLabel}
              </label>
              <input
                id="settings-confirm-pwd"
                type="password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                disabled={submitting}
                className="mt-1 w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-sm text-[var(--text-primary)]"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="rounded-md bg-[var(--color-navy)] px-4 py-2 text-sm font-semibold text-white hover:bg-[var(--color-navy-hover)] disabled:opacity-50"
            >
              {submitting ? 'Updating...' : en.settings.updatePasswordButton}
            </button>
          </form>
        </section>

        {/* Theme Toggle */}
        <section className="app-card p-5">
          <div className="flex items-center gap-2.5 border-b border-[var(--border-subtle)] pb-3">
            {theme === 'light' ? (
              <Sun className="h-4 w-4 text-amber-600" aria-hidden="true" />
            ) : (
              <Moon className="h-4 w-4 text-[#9EC4F5]" aria-hidden="true" />
            )}
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">
              {en.settings.appearanceTitle}
            </h2>
          </div>

          <div className="mt-4">
            <p className="text-xs font-semibold text-[var(--text-secondary)]">
              {en.settings.themeLabel}
            </p>
            <div className="mt-2.5 flex items-center gap-3">
              <button
                type="button"
                aria-pressed={theme === 'light'}
                onClick={() => setTheme('light')}
                className={`inline-flex items-center gap-2 rounded-md border px-4 py-2 text-sm font-semibold transition ${
                  theme === 'light'
                    ? 'border-[var(--color-navy)] bg-[#E8EFF7] text-[var(--color-navy)]'
                    : 'border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]'
                }`}
              >
                <Sun className="h-4 w-4" aria-hidden="true" />
                <span>{en.settings.lightMode}</span>
              </button>

              <button
                type="button"
                aria-pressed={theme === 'dark'}
                onClick={() => setTheme('dark')}
                className={`inline-flex items-center gap-2 rounded-md border px-4 py-2 text-sm font-semibold transition ${
                  theme === 'dark'
                    ? 'border-[#6CA0DC] bg-[#1F3A5F] text-white'
                    : 'border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]'
                }`}
              >
                <Moon className="h-4 w-4" aria-hidden="true" />
                <span>{en.settings.darkMode}</span>
              </button>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
