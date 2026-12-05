import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Users,
  Landmark,
  ArrowLeftRight,
  ShieldAlert,
  ShieldCheck,
  Search,
  Lock,
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from 'recharts';
import { bankApi } from '../api/client';
import type { DashboardSummaryResponse } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { ErrorState } from '../components/ErrorState';
import { KpiCard } from '../components/KpiCard';
import { LoadingSkeleton } from '../components/LoadingSkeleton';
import { StatusBadge } from '../components/StatusBadge';
import { en } from '../i18n/en';
import { formatDateTime } from '../utils/formatting';

export function DashboardPage() {
  const { sessionToken, employee } = useAuth();
  const [data, setData] = useState<DashboardSummaryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  const load = useCallback(async () => {
    if (!sessionToken) return;
    setLoading(true);
    setError(false);
    try {
      const summary = await bankApi.getDashboardSummary(sessionToken);
      setData(summary);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [sessionToken]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!employee) return null;

  const role = employee.job_role;
  const isCs = role === 'customer_service';
  const isManager = role === 'manager';
  const isAuditor = role === 'auditor';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-[var(--text-primary)]">
            {en.dashboard.title}
          </h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            {en.dashboard.subtitleRolePrefix}{' '}
            <span className="font-semibold text-[var(--text-primary)]">{en.roles[role]}</span>
          </p>
        </div>
      </div>

      {loading ? (
        <LoadingSkeleton cards={4} rows={4} />
      ) : error || !data ? (
        <ErrorState onRetry={() => void load()} />
      ) : (
        <>
          {/* Role-dependent KPI cards */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {!isAuditor && (
              <KpiCard
                label={en.dashboard.kpis.customers}
                value={data.totalCustomers}
                icon={<Users className="h-5 w-5" />}
                tone="navy"
              />
            )}

            <KpiCard
              label={en.dashboard.kpis.activeAccounts}
              value={data.activeAccounts}
              icon={<Landmark className="h-5 w-5" />}
              tone="teal"
            />

            {!isCs && (
              <KpiCard
                label={en.dashboard.kpis.transactionsToday}
                value={data.transactionsToday}
                icon={<ArrowLeftRight className="h-5 w-5" />}
                tone="navy"
              />
            )}

            {(isManager || isAuditor) && (
              <KpiCard
                label={en.dashboard.kpis.failedLogins24h}
                value={data.failedLogins24h}
                icon={<ShieldAlert className="h-5 w-5" />}
                tone={data.failedLogins24h >= 15 ? 'red' : 'amber'}
              />
            )}

            {isAuditor && (
              <Link to="/integrity" className="block rounded-lg transition hover:opacity-95">
                <KpiCard
                  label={en.dashboard.kpis.ledgerIntegrity}
                  value={
                    data.integrityHealthy
                      ? 'Healthy'
                      : `${data.integrityProblems} Issue${data.integrityProblems === 1 ? '' : 's'}`
                  }
                  icon={<ShieldCheck className="h-5 w-5" />}
                  tone={data.integrityHealthy ? 'teal' : 'red'}
                  helperText={
                    data.integrityHealthy
                      ? '0 chain or anchor anomalies'
                      : 'Inspection required on Ledger Integrity'
                  }
                />
              </Link>
            )}
          </div>

          {isCs && (
            <div className="app-card flex flex-col justify-between gap-4 border-s-4 border-s-[var(--color-navy)] p-5 sm:flex-row sm:items-center">
              <div className="flex items-start gap-3">
                <Lock
                  className="mt-0.5 h-5 w-5 shrink-0 text-[var(--color-navy)] dark:text-[#9EC4F5]"
                  aria-hidden="true"
                />
                <div>
                  <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                    {en.dashboard.csNoticeTitle}
                  </h2>
                  <p className="mt-1 max-w-2xl text-xs leading-relaxed text-[var(--text-secondary)]">
                    {en.dashboard.csNoticeBody}
                  </p>
                </div>
              </div>
              <Link
                to="/customers"
                className="inline-flex shrink-0 items-center gap-2 rounded-md bg-[var(--color-navy)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--color-navy-hover)]"
              >
                <Search className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{en.dashboard.quickSearchCta}</span>
              </Link>
            </div>
          )}

          {/* Charts */}
          {!isCs && (
            <div
              className={`grid grid-cols-1 gap-6 ${
                isManager || isAuditor ? 'xl:grid-cols-2' : ''
              }`}
            >
              <section className="app-card p-5">
                <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                  {en.dashboard.charts.txPerHourTitle}
                </h2>
                <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                  {en.dashboard.charts.txPerHourDesc}
                </p>
                <div className="mt-4 h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={data.transactionsPerHour}>
                      <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" />
                      <XAxis dataKey="hour" tick={{ fontSize: 11, fill: 'var(--text-muted)' }} />
                      <YAxis
                        allowDecimals={false}
                        tick={{ fontSize: 11, fill: 'var(--text-muted)' }}
                      />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: 'var(--bg-surface)',
                          borderColor: 'var(--border-strong)',
                          borderRadius: '8px',
                          fontSize: '12px',
                        }}
                      />
                      <Bar
                        dataKey="count"
                        name={en.dashboard.charts.txCountSeries}
                        fill="#1F3A5F"
                        radius={[4, 4, 0, 0]}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </section>

              {(isManager || isAuditor) && (
                <section className="app-card p-5">
                  <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                    {en.dashboard.charts.failedLoginsTitle}
                  </h2>
                  <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                    {en.dashboard.charts.failedLoginsDesc}
                  </p>
                  <div className="mt-4 h-64 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={data.failedLoginsPerHour}>
                        <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" />
                        <XAxis dataKey="hour" tick={{ fontSize: 11, fill: 'var(--text-muted)' }} />
                        <YAxis
                          allowDecimals={false}
                          tick={{ fontSize: 11, fill: 'var(--text-muted)' }}
                        />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: 'var(--bg-surface)',
                            borderColor: 'var(--border-strong)',
                            borderRadius: '8px',
                            fontSize: '12px',
                          }}
                        />
                        <Legend wrapperStyle={{ fontSize: '12px' }} />
                        <Bar
                          dataKey="mobile"
                          name={en.dashboard.charts.mobileSeries}
                          stackId="fail"
                          fill="#1D6F6A"
                        />
                        <Bar
                          dataKey="desktop"
                          name={en.dashboard.charts.desktopSeries}
                          stackId="fail"
                          fill="#8B2635"
                          radius={[4, 4, 0, 0]}
                        />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </section>
              )}
            </div>
          )}

          {/* Latest Open Alerts */}
          {(isManager || isAuditor) && (
            <section className="app-card p-5">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-3">
                <div className="flex items-center gap-2.5">
                  <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                    {en.dashboard.alertsPanelTitle}
                  </h2>
                  {isManager && (
                    <span className="rounded bg-[var(--bg-surface-muted)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]">
                      {en.dashboard.alertsReadOnlyNote}
                    </span>
                  )}
                </div>
                <Link
                  to="/monitoring"
                  className="text-xs font-semibold text-[var(--color-navy)] hover:underline dark:text-[#9EC4F5]"
                >
                  {en.dashboard.viewAllAlerts} →
                </Link>
              </div>

              {data.latestOpenAlerts.length === 0 ? (
                <p className="py-6 text-center text-xs text-[var(--text-muted)]">
                  No open security alerts at this time.
                </p>
              ) : (
                <ul className="divide-y divide-[var(--border-subtle)]">
                  {data.latestOpenAlerts.map((alert) => (
                    <li
                      key={alert.alert_id}
                      className="flex flex-wrap items-center justify-between gap-3 py-3"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs font-semibold text-[var(--text-muted)]">
                            {alert.alert_id}
                          </span>
                          <StatusBadge status={alert.severity} />
                          <StatusBadge status={alert.status} />
                          <span className="text-sm font-medium text-[var(--text-primary)]">
                            {alert.rule}
                          </span>
                        </div>
                        <div className="mt-1 text-xs text-[var(--text-secondary)]">
                          {formatDateTime(alert.created_at)} · Related:{' '}
                          <span className="font-mono">{alert.related_ids.join(', ')}</span>
                        </div>
                      </div>
                      <Link
                        to="/playbook#ledger-verification-failed"
                        className="rounded border border-[var(--border-strong)] px-2.5 py-1 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
                      >
                        {en.monitoring.alerts.openPlaybook}
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
}
