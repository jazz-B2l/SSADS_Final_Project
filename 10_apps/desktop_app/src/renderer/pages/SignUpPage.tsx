import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Landmark, ShieldAlert, UserPlus } from 'lucide-react';
import { z } from 'zod';
import type { JobRole } from '../api/types';
import { ApiError, bankApi } from '../api/client';
import { EnvironmentBanner } from '../components/AppShell';
import { en } from '../i18n/en';

const signUpSchema = z.object({
  fullName: z.string().trim().min(2, 'Full name must be at least 2 characters.').max(120),
  email: z.string().trim().email(en.auth.validation.invalidEmail).max(120),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters.')
    .max(256, 'Password must be 256 characters or fewer.'),
  jobRole: z.enum(['teller', 'customer_service', 'manager', 'auditor']),
});

export function SignUpPage() {
  const navigate = useNavigate();

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [jobRole, setJobRole] = useState<JobRole>('teller');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;

    const parsed = signUpSchema.safeParse({ fullName, email, password, jobRole });
    if (!parsed.success) {
      setErrorMessage(parsed.error.issues[0]?.message ?? 'Please review your registration details.');
      return;
    }

    setErrorMessage(null);
    setSubmitting(true);
    try {
      const res = await bankApi.register({
        full_name: parsed.data.fullName,
        email: parsed.data.email,
        password: parsed.data.password,
        role: 'staff',
        job_role: parsed.data.jobRole,
      });
      setPassword('');
      const totpNote = res.totp_secret ? ` 2FA Secret: ${res.totp_secret}.` : '';
      navigate('/login', {
        replace: true,
        state: {
          registeredMessage: `${res.message} (${res.email}).${totpNote} Sign in below.`,
        },
      });
    } catch (err) {
      const message =
        err instanceof ApiError
          ? err.message
          : 'Unable to complete registration. Please try again.';
      setErrorMessage(message);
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
            <p className="mt-1 text-xs text-[var(--text-secondary)]">
              Create a synthetic staff account in ssads_secure
            </p>
          </div>

          <div className="app-card p-6 shadow-[var(--shadow-elevated)]">
            <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4" noValidate>
              <div className="flex items-center gap-2">
                <UserPlus className="h-4 w-4 text-[var(--color-teal)]" aria-hidden="true" />
                <h2 className="text-base font-semibold text-[var(--text-primary)]">
                  Create Staff Account
                </h2>
              </div>

              {errorMessage && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-md border border-[var(--color-red)]/40 bg-[var(--color-red-soft)] p-3 text-xs text-[var(--color-red)] dark:text-[#F29BA7]"
                >
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <div className="font-semibold">{errorMessage}</div>
                </div>
              )}

              <div>
                <label
                  htmlFor="signup-fullname"
                  className="block text-xs font-semibold text-[var(--text-secondary)]"
                >
                  Full Name
                </label>
                <input
                  id="signup-fullname"
                  type="text"
                  autoComplete="name"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Alice Smith"
                  disabled={submitting}
                  className="mt-1.5 w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-sm text-[var(--text-primary)] disabled:opacity-50"
                />
              </div>

              <div>
                <label
                  htmlFor="signup-email"
                  className="block text-xs font-semibold text-[var(--text-secondary)]"
                >
                  {en.auth.emailLabel}
                </label>
                <input
                  id="signup-email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="alice.smith@bank.com"
                  disabled={submitting}
                  className="mt-1.5 w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-sm text-[var(--text-primary)] disabled:opacity-50"
                />
              </div>

              <div>
                <label
                  htmlFor="signup-password"
                  className="block text-xs font-semibold text-[var(--text-secondary)]"
                >
                  {en.auth.passwordLabel}
                </label>
                <input
                  id="signup-password"
                  type="password"
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Minimum 8 characters"
                  disabled={submitting}
                  className="mt-1.5 w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-sm text-[var(--text-primary)] disabled:opacity-50"
                />
              </div>

              <div>
                <label
                  htmlFor="signup-job-role"
                  className="block text-xs font-semibold text-[var(--text-secondary)]"
                >
                  Staff Role
                </label>
                <select
                  id="signup-job-role"
                  value={jobRole}
                  onChange={(e) => setJobRole(e.target.value as JobRole)}
                  disabled={submitting}
                  className="mt-1.5 w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-sm text-[var(--text-primary)] disabled:opacity-50"
                >
                  <option value="teller">Teller</option>
                  <option value="customer_service">Customer Service</option>
                  <option value="manager">Manager</option>
                  <option value="auditor">Auditor</option>
                </select>
                <p className="mt-1 text-[11px] text-[var(--text-secondary)]">
                  Customer accounts sign up and log in using the Mobile App.
                </p>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full rounded-md bg-[var(--color-navy)] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[var(--color-navy-hover)] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {submitting ? 'Creating Account...' : 'Sign Up'}
              </button>

              <div className="pt-1 text-center text-xs text-[var(--text-secondary)]">
                Already have an account?{' '}
                <Link
                  to="/login"
                  className="font-semibold text-[var(--color-navy)] underline hover:opacity-80 dark:text-[#9EC4F5]"
                >
                  Back to Sign In
                </Link>
              </div>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}
