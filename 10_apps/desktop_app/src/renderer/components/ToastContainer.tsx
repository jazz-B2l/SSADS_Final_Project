import { CheckCircle2, Info, ShieldAlert, X } from 'lucide-react';
import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';

export type ToastTone = 'success' | 'error' | 'info';

export interface ToastItem {
  id: string;
  tone: ToastTone;
  title: string;
  description?: string;
}

interface ToastContextValue {
  pushToast: (toast: Omit<ToastItem, 'id'>) => void;
  clearToasts: () => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const dismiss = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const clearToasts = useCallback(() => {
    setToasts([]);
  }, []);

  const pushToast = useCallback(
    (toast: Omit<ToastItem, 'id'>) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      setToasts((prev) => [...prev.slice(-1), { ...toast, id }]);
      window.setTimeout(() => {
        dismiss(id);
      }, 4000);
    },
    [dismiss]
  );

  return (
    <ToastContext.Provider value={{ pushToast, clearToasts }}>
      {children}
      <div
        aria-live="polite"
        aria-atomic="false"
        className="pointer-events-none fixed bottom-4 end-4 z-[60] flex w-full max-w-sm flex-col gap-2"
      >
        {toasts.map((toast) => {
          const isError = toast.tone === 'error';
          const isSuccess = toast.tone === 'success';
          return (
            <div
              key={toast.id}
              role={isError ? 'alert' : 'status'}
              className={`pointer-events-auto app-card flex items-start gap-3 border p-3.5 shadow-[var(--shadow-elevated)] ${
                isError
                  ? 'border-[var(--color-red)]/50'
                  : isSuccess
                    ? 'border-[var(--color-teal)]/50'
                    : 'border-[var(--color-navy)]/40'
              }`}
            >
              <div className="mt-0.5 shrink-0">
                {isError ? (
                  <ShieldAlert
                    className="h-4 w-4 text-[var(--color-red)] dark:text-[#F29BA7]"
                    aria-hidden="true"
                  />
                ) : isSuccess ? (
                  <CheckCircle2 className="h-4 w-4 text-[var(--color-teal-ink)]" aria-hidden="true" />
                ) : (
                  <Info
                    className="h-4 w-4 text-[var(--color-navy)] dark:text-[#9EC4F5]"
                    aria-hidden="true"
                  />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold text-[var(--text-primary)]">{toast.title}</p>
                {toast.description && (
                  <p className="mt-0.5 text-xs text-[var(--text-secondary)]">{toast.description}</p>
                )}
              </div>
              <button
                type="button"
                onClick={() => dismiss(toast.id)}
                aria-label="Dismiss notification"
                className="rounded p-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)]"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error('useToast must be used within ToastProvider');
  }
  return ctx;
}
