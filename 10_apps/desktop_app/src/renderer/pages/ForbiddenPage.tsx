import { useEffect, useRef } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ShieldOff, ArrowLeft } from 'lucide-react';
import { bankApi } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { en } from '../i18n/en';

export function ForbiddenPage() {
  const { sessionToken } = useAuth();
  const location = useLocation();
  const loggedPathRef = useRef<string | null>(null);

  useEffect(() => {
    if (!sessionToken) return;
    if (loggedPathRef.current === location.pathname) return;
    loggedPathRef.current = location.pathname;
    void bankApi.logUnauthorizedAccess(sessionToken, location.pathname).catch(() => {});
  }, [sessionToken, location.pathname]);

  return (
    <div className="flex min-h-[420px] items-center justify-center p-6">
      <div
        role="alert"
        className="app-card max-w-lg border-[var(--color-red)]/40 p-8 text-center shadow-[var(--shadow-card)]"
      >
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-[var(--color-red-soft)] text-[var(--color-red)] dark:text-[#F29BA7]">
          <ShieldOff className="h-7 w-7" aria-hidden="true" />
        </div>
        <div className="mt-4 font-mono text-2xl font-bold text-[var(--color-red)] dark:text-[#F29BA7]">
          {en.forbidden.code}
        </div>
        <h1 className="mt-1 text-lg font-bold text-[var(--text-primary)]">
          {en.forbidden.title}
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-[var(--text-secondary)]">
          {en.forbidden.message}
        </p>
        <div className="mt-4 rounded-md bg-[var(--bg-surface-muted)] px-3 py-1.5 font-mono text-xs text-[var(--text-muted)]">
          Requested path: {location.pathname}
        </div>
        <Link
          to="/"
          className="mt-6 inline-flex items-center gap-2 rounded-md bg-[var(--color-navy)] px-4 py-2 text-sm font-semibold text-white hover:bg-[var(--color-navy-hover)]"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>{en.forbidden.returnHome}</span>
        </Link>
      </div>
    </div>
  );
}
