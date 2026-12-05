import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { BookOpenCheck, RotateCcw, ShieldAlert, Lock } from 'lucide-react';
import { useAuth } from '../auth/AuthContext';
import { en } from '../i18n/en';
import { hasPermission } from '../permissions/matrix';

export function PlaybookPage() {
  const { employee } = useAuth();
  const canEdit = hasPermission(employee?.job_role, 'edit_playbook_checklist');
  const canViewIntegrity = hasPermission(employee?.job_role, 'view_ledger_integrity');

  const [checked, setChecked] = useState<Record<string, boolean>>({});

  const totalSteps = useMemo(() => {
    const phaseSteps = en.playbook.phases.reduce((sum, p) => sum + p.steps.length, 0);
    return phaseSteps + en.playbook.ledgerScenarioSteps.length;
  }, []);

  const doneSteps = useMemo(
    () => Object.values(checked).filter(Boolean).length,
    [checked]
  );

  const toggleStep = (id: string) => {
    if (!canEdit) return;
    setChecked((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-[var(--text-primary)]">
            {en.playbook.title}
          </h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">{en.playbook.subtitle}</p>
        </div>

        <div className="flex items-center gap-3">
          <span className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-semibold tabular-nums text-[var(--text-primary)]">
            {en.playbook.progressLabel(doneSteps, totalSteps)}
          </span>
          {canEdit ? (
            <button
              type="button"
              onClick={() => setChecked({})}
              className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{en.playbook.resetChecklist}</span>
            </button>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface-muted)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)]">
              <Lock className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{en.playbook.readOnlyNote}</span>
            </span>
          )}
        </div>
      </div>

      {/* Priority Scenario: Ledger Verification Failed */}
      <section
        id="ledger-verification-failed"
        className="app-card border-s-4 border-s-[var(--color-red)] p-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border-subtle)] pb-3">
          <div className="flex items-start gap-2.5">
            <ShieldAlert
              className="mt-0.5 h-5 w-5 shrink-0 text-[var(--color-red)] dark:text-[#F29BA7]"
              aria-hidden="true"
            />
            <div>
              <h2 className="text-base font-bold text-[var(--text-primary)]">
                {en.playbook.scenarioTitle}
              </h2>
              <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                {en.playbook.scenarioSubtitle}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {canViewIntegrity && (
              <Link
                to="/integrity"
                className="rounded-md bg-[var(--color-red)] px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90"
              >
                Open Ledger Integrity
              </Link>
            )}
            <Link
              to="/monitoring"
              className="rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
            >
              Open Monitoring
            </Link>
          </div>
        </div>

        <ul className="mt-4 space-y-2.5">
          {en.playbook.ledgerScenarioSteps.map((step, idx) => {
            const stepId = `scenario-ledger-${idx}`;
            const isChecked = Boolean(checked[stepId]);
            return (
              <li key={stepId}>
                <label className="flex cursor-pointer items-start gap-3 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface-muted)]/60 p-3 text-sm">
                  <input
                    type="checkbox"
                    checked={isChecked}
                    disabled={!canEdit}
                    onChange={() => toggleStep(stepId)}
                    className="mt-0.5 h-4 w-4 rounded border-[var(--border-strong)] accent-[var(--color-red)]"
                  />
                  <span
                    className={
                      isChecked
                        ? 'line-through text-[var(--text-muted)]'
                        : 'text-[var(--text-primary)]'
                    }
                  >
                    {step}
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      </section>

      {/* Six Incident Response Phases */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {en.playbook.phases.map((phase) => (
          <section key={phase.id} className="app-card p-5">
            <div className="flex items-center gap-2 border-b border-[var(--border-subtle)] pb-3">
              <BookOpenCheck
                className="h-4 w-4 text-[var(--color-navy)] dark:text-[#9EC4F5]"
                aria-hidden="true"
              />
              <h2 className="text-sm font-bold text-[var(--text-primary)]">{phase.title}</h2>
            </div>

            <ul className="mt-3 space-y-2.5">
              {phase.steps.map((step, idx) => {
                const stepId = `${phase.id}-${idx}`;
                const isChecked = Boolean(checked[stepId]);
                return (
                  <li key={stepId}>
                    <label className="flex cursor-pointer items-start gap-2.5 text-xs leading-relaxed">
                      <input
                        type="checkbox"
                        checked={isChecked}
                        disabled={!canEdit}
                        onChange={() => toggleStep(stepId)}
                        className="mt-0.5 h-4 w-4 rounded border-[var(--border-strong)] accent-[var(--color-teal)]"
                      />
                      <span
                        className={
                          isChecked
                            ? 'line-through text-[var(--text-muted)]'
                            : 'text-[var(--text-primary)]'
                        }
                      >
                        {step}
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
