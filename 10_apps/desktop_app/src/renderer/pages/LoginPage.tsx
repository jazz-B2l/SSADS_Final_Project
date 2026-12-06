import { useEffect, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { CheckCircle2, Landmark, ShieldAlert, Lock, KeyRound, Clock } from 'lucide-react';
import { z } from 'zod';
import { useAuth } from '../auth/AuthContext';
import { EnvironmentBanner } from '../components/AppShell';
import { en } from '../i18n/en';
import { formatCountdown } from '../utils/formatting';

const loginSchema = z.object({
  email: z.string().trim().email(en.auth.validation.invalidEmail),
  password: z.string().min(1, en.auth.validation.passwordRequired),
});

const mfaSchema = z.string().trim().regex(/^\d{6}$/, en.auth.validation.mfaDigits);

export function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const registeredMessage =
    (location.state as { registeredMessage?: string } | null)?.registeredMessage ?? null;
  const {
    isAuthenticated,
    hasPendingMfa,
    sessionExpired,
    attemptsRemaining,
    lockedUntilMs,
    authError,
    startLogin,
    verifyMfa,
    cancelMfa,
  } = useAuth();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [mfaCode, setMfaCode] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [lockSecondsLeft, setLockSecondsLeft] = useState(0);

  useEffect(() => {
    if (isAuthenticated) {
      navigate('/', { replace: true });
    }
  }, [isAuthenticated, navigate]);

  useEffect(() => {
    if (!lockedUntilMs) {
      setLockSecondsLeft(0);
      return;
    }
    const update = () => {
      const diff = Math.max(0, Math.ceil((lockedUntilMs - Date.now()) / 1000));
      setLockSecondsLeft(diff);
    };
    update();
    const timer = window.setInterval(update, 500);
    return () => window.clearInterval(timer);
  }, [lockedUntilMs]);

  const isLockedOut = lockSecondsLeft > 0;

  const handleLoginSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting || isLockedOut) return;

    const parsed = loginSchema.safeParse({ email, password });
    if (!parsed.success) {
      setValidationError(parsed.error.issues[0]?.message ?? en.auth.genericAuthFailure);
      return;
    }

    setValidationError(null);
    setSubmitting(true);
    try {
      const ok = await startLogin(parsed.data.email, parsed.data.password);
      if (ok) {
        setPassword('');
        setMfaCode('');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleMfaSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting || isLockedOut) return;

    const parsed = mfaSchema.safeParse(mfaCode);
    if (!parsed.success) {
      setValidationError(parsed.error.issues[0]?.message ?? en.auth.validation.mfaDigits);
      return;
    }

    setValidationError(null);
    setSubmitting(true);
    try {
      const ok = await verifyMfa(parsed.data);
      if (ok) {
        setMfaCode('');
        navigate('/', { replace: true });
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-[var(--bg-canvas)]">
      <EnvironmentBanner />

      <div className="flex flex-1 items-center justify-center p-6">
        <div className="w-full max-w-md space-y-4">
          <div className="text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-[var(--color-navy)] text-white shadow-sm">
              <Landmark className="h-6 w-6" aria-hidden="true" />
            </div>
            <h1 className="mt-4 text-xl font-bold tracking-tight text-[var(--text-primary)]">
              {en.app.title}
            </h1>
            <p className="mt-1 text-xs text-[var(--text-secondary)]">{en.app.subtitle}</p>
          </div>

          {registeredMessage && (
            <div
              role="status"
              className="app-card flex items-start gap-2.5 border-[var(--color-teal)]/45 bg-[var(--color-teal-soft)] p-3.5 text-xs font-medium text-[var(--color-teal)]"
            >
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{registeredMessage}</span>
            </div>
          )}

          {sessionExpired && (
            <div
              role="alert"
              className="app-card flex items-start gap-2.5 border-[var(--color-amber)]/40 bg-[var(--color-amber-soft)] p-3.5 text-xs font-medium text-[var(--color-amber)] dark:text-[#F6BA5C]"
            >
              <Clock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{en.auth.sessionExpiredBanner}</span>
            </div>
          )}

          {isLockedOut && (
            <div
              role="alert"
              className="app-card flex items-start gap-2.5 border-[var(--color-red)]/50 bg-[var(--color-red-soft)] p-4 text-xs text-[var(--color-red)] dark:text-[#F29BA7]"
            >
              <Lock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <div>
                <div className="font-bold">{en.auth.lockoutBannerTitle}</div>
                <p className="mt-0.5">{en.auth.lockoutBannerBody}</p>
                <p className="mt-1.5 font-mono font-bold tabular-nums">
                  {en.auth.lockoutCountdownPrefix}: {formatCountdown(lockSecondsLeft)}
                </p>
              </div>
            </div>
          )}

          <div className="app-card p-6 shadow-[var(--shadow-elevated)]">
            {!hasPendingMfa ? (
              <form onSubmit={(e) => void handleLoginSubmit(e)} className="space-y-4" noValidate>
                <div>
                  <h2 className="text-base font-semibold text-[var(--text-primary)]">
                    {en.auth.signInTitle}
                  </h2>
                  <p className="mt-1 text-xs text-[var(--text-secondary)]">
                    {en.auth.signInSubtitle}
                  </p>
                </div>

                {(validationError || authError) && !isLockedOut && (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-md border border-[var(--color-red)]/40 bg-[var(--color-red-soft)] p-3 text-xs text-[var(--color-red)] dark:text-[#F29BA7]"
                  >
                    <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    <div>
                      <div className="font-semibold">{validationError ?? authError}</div>
                      {attemptsRemaining !== null && attemptsRemaining > 0 && !validationError && (
                        <div className="mt-1 font-medium">
                          {en.auth.attemptsRemaining(attemptsRemaining)}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                <div>
                  <label
                    htmlFor="login-email"
                    className="block text-xs font-semibold text-[var(--text-secondary)]"
                  >
                    {en.auth.emailLabel}
                  </label>
                  <input
                    id="login-email"
                    type="email"
                    autoComplete="username"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder={en.auth.emailPlaceholder}
                    disabled={submitting || isLockedOut}
                    className="mt-1.5 w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-sm text-[var(--text-primary)] disabled:opacity-50"
                  />
                </div>

                <div>
                  <label
                    htmlFor="login-password"
                    className="block text-xs font-semibold text-[var(--text-secondary)]"
                  >
                    {en.auth.passwordLabel}
                  </label>
                  <input
                    id="login-password"
                    type="password"
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={en.auth.passwordPlaceholder}
                    disabled={submitting || isLockedOut}
                    className="mt-1.5 w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-sm text-[var(--text-primary)] disabled:opacity-50"
                  />
                </div>

                <button
                  type="submit"
                  disabled={submitting || isLockedOut}
                  className="w-full rounded-md bg-[var(--color-navy)] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[var(--color-navy-hover)] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {submitting ? 'Authenticating...' : en.auth.continueButton}
                </button>

                <div className="pt-1 text-center text-xs text-[var(--text-secondary)]">
                  Need an account?{' '}
                  <Link
                    to="/signup"
                    className="font-semibold text-[var(--color-navy)] underline hover:opacity-80 dark:text-[#9EC4F5]"
                  >
                    Sign Up
                  </Link>
                </div>
              </form>
            ) : (
              <form onSubmit={(e) => void handleMfaSubmit(e)} className="space-y-4" noValidate>
                <div className="flex items-start gap-3">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--color-teal-soft)] text-[var(--color-teal)]">
                    <KeyRound className="h-4 w-4" aria-hidden="true" />
                  </div>
                  <div>
                    <h2 className="text-base font-semibold text-[var(--text-primary)]">
                      {en.auth.mfaTitle}
                    </h2>
                    <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                      {en.auth.mfaSubtitle}
                    </p>
                  </div>
                </div>

                {(validationError || authError) && !isLockedOut && (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-md border border-[var(--color-red)]/40 bg-[var(--color-red-soft)] p-3 text-xs text-[var(--color-red)] dark:text-[#F29BA7]"
                  >
                    <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    <div>
                      <div className="font-semibold">{validationError ?? authError}</div>
                      {attemptsRemaining !== null && attemptsRemaining > 0 && !validationError && (
                        <div className="mt-1 font-medium">
                          {en.auth.attemptsRemaining(attemptsRemaining)}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                <div>
                  <label
                    htmlFor="mfa-code"
                    className="block text-xs font-semibold text-[var(--text-secondary)]"
                  >
                    {en.auth.mfaCodeLabel}
                  </label>
                  <input
                    id="mfa-code"
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    autoFocus
                    value={mfaCode}
                    onChange={(e) => setMfaCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="000000"
                    disabled={submitting || isLockedOut}
                    className="mt-1.5 w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2.5 text-center font-mono text-lg font-bold tracking-[0.4em] text-[var(--text-primary)] tabular-nums disabled:opacity-50"
                  />
                </div>

                <button
                  type="submit"
                  disabled={submitting || isLockedOut}
                  className="w-full rounded-md bg-[var(--color-teal)] px-4 py-2.5 text-sm font-semibold text-white transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {submitting ? 'Verifying...' : en.auth.mfaVerifyButton}
                </button>

                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => {
                    setValidationError(null);
                    setMfaCode('');
                    cancelMfa();
                  }}
                  className="w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 py-2 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
                >
                  {en.auth.backToLogin}
                </button>
              </form>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
