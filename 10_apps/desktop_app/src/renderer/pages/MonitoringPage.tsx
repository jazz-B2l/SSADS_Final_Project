import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import type { ColumnDef } from '@tanstack/react-table';
import {
  Activity,
  FileSearch,
  BellRing,
  ShieldAlert,
  CheckCircle2,
  XCircle,
  Lock,
  ExternalLink,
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
import type {
  Alert,
  AlertSeverity,
  AlertStatus,
  AuditAction,
  AuditActorType,
  AuditLog,
  LoginActorType,
  LoginChannel,
  LoginEvent,
} from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { DataTable } from '../components/DataTable';
import { Drawer } from '../components/Drawer';
import { EmptyState } from '../components/EmptyState';
import { ErrorState } from '../components/ErrorState';
import { FilterBar } from '../components/FilterBar';
import { JsonDiff } from '../components/JsonDiff';
import { LoadingSkeleton } from '../components/LoadingSkeleton';
import { StatusBadge } from '../components/StatusBadge';
import { useToast } from '../components/ToastContainer';
import { en } from '../i18n/en';
import { hasPermission } from '../permissions/matrix';
import { formatDateTime, formatDateTimeCompact } from '../utils/formatting';

type MonitoringTab = 'login_events' | 'audit_logs' | 'alerts';

export function MonitoringPage() {
  const { sessionToken, employee } = useAuth();
  const { pushToast } = useToast();

  const [activeTab, setActiveTab] = useState<MonitoringTab>('login_events');

  // Tab 1: Login events state
  const [channelFilter, setChannelFilter] = useState<LoginChannel | 'all'>('all');
  const [outcomeFilter, setOutcomeFilter] = useState<'all' | 'success' | 'failure'>('all');
  const [actorTypeFilter, setActorTypeFilter] = useState<LoginActorType | 'all'>('all');
  const [ipSearch, setIpSearch] = useState('');
  const [loginEvents, setLoginEvents] = useState<LoginEvent[]>([]);
  const [burstIps, setBurstIps] = useState<string[]>([]);
  const [burstActors, setBurstActors] = useState<string[]>([]);

  // Tab 2: Audit logs state
  const [auditAction, setAuditAction] = useState<AuditAction | 'all'>('all');
  const [auditTable, setAuditTable] = useState<string>('all');
  const [auditActorType, setAuditActorType] = useState<AuditActorType | 'all'>('all');
  const [auditSearch, setAuditSearch] = useState('');
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [selectedAudit, setSelectedAudit] = useState<AuditLog | null>(null);

  // Tab 3: Alerts state
  const [alertSeverity, setAlertSeverity] = useState<AlertSeverity | 'all'>('all');
  const [alertStatus, setAlertStatus] = useState<AlertStatus | 'all'>('all');
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [updatingAlertId, setUpdatingAlertId] = useState<string | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  const canManageAlerts = hasPermission(employee?.job_role, 'manage_alerts');

  const loadLoginEvents = useCallback(async () => {
    if (!sessionToken) return;
    const res = await bankApi.getLoginEvents(sessionToken, {
      channel: channelFilter,
      outcome: outcomeFilter,
      actorType: actorTypeFilter,
      ip: ipSearch,
    });
    setLoginEvents(res.events);
    setBurstIps(res.burstIps);
    setBurstActors(res.burstActors);
  }, [sessionToken, channelFilter, outcomeFilter, actorTypeFilter, ipSearch]);

  const loadAuditLogs = useCallback(async () => {
    if (!sessionToken) return;
    const logs = await bankApi.getAuditLogs(sessionToken, {
      action: auditAction,
      tableName: auditTable,
      actorType: auditActorType,
      search: auditSearch,
    });
    setAuditLogs(logs);
  }, [sessionToken, auditAction, auditTable, auditActorType, auditSearch]);

  const loadAlerts = useCallback(async () => {
    if (!sessionToken) return;
    const items = await bankApi.getAlerts(sessionToken, {
      severity: alertSeverity,
      status: alertStatus,
    });
    setAlerts(items);
  }, [sessionToken, alertSeverity, alertStatus]);

  const loadActiveTab = useCallback(async () => {
    setLoading(true);
    setError(false);
    try {
      if (activeTab === 'login_events') await loadLoginEvents();
      else if (activeTab === 'audit_logs') await loadAuditLogs();
      else await loadAlerts();
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [activeTab, loadLoginEvents, loadAuditLogs, loadAlerts]);

  useEffect(() => {
    void loadActiveTab();
  }, [loadActiveTab]);

  const loginChartData = useMemo(() => {
    const buckets = new Map<
      string,
      { hour: string; mobileFail: number; desktopFail: number; successCount: number }
    >();
    const chronological = [...loginEvents].sort(
      (a, b) => Date.parse(a.event_time) - Date.parse(b.event_time)
    );
    for (const evt of chronological) {
      const d = new Date(evt.event_time);
      const key = `${String(d.getUTCHours()).padStart(2, '0')}:00`;
      const existing = buckets.get(key) ?? {
        hour: key,
        mobileFail: 0,
        desktopFail: 0,
        successCount: 0,
      };
      if (evt.success) {
        existing.successCount += 1;
      } else if (evt.channel === 'mobile') {
        existing.mobileFail += 1;
      } else {
        existing.desktopFail += 1;
      }
      buckets.set(key, existing);
    }
    return Array.from(buckets.values());
  }, [loginEvents]);

  const burstSetIps = useMemo(() => new Set(burstIps), [burstIps]);
  const burstSetActors = useMemo(() => new Set(burstActors), [burstActors]);

  const isBurstEvent = useCallback(
    (evt: LoginEvent) =>
      !evt.success &&
      (burstSetIps.has(evt.client_ip) || (evt.actor_id ? burstSetActors.has(evt.actor_id) : false)),
    [burstSetIps, burstSetActors]
  );

  const loginColumns = useMemo<ColumnDef<LoginEvent, unknown>[]>(
    () => [
      {
        accessorKey: 'event_id',
        header: en.monitoring.loginEvents.columns.eventId,
        cell: ({ row }) => (
          <div className="flex items-center gap-2">
            <span className="font-mono text-xs font-semibold">{row.original.event_id}</span>
            {isBurstEvent(row.original) && (
              <span className="inline-flex items-center gap-1 rounded border border-[var(--color-red)]/40 bg-[var(--color-red-soft)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--color-red)] dark:text-[#F29BA7]">
                <ShieldAlert className="h-3 w-3" aria-hidden="true" />
                {en.monitoring.loginEvents.burstBadge}
              </span>
            )}
          </div>
        ),
      },
      {
        accessorKey: 'event_time',
        header: en.monitoring.loginEvents.columns.time,
        cell: ({ row }) => (
          <span
            title={formatDateTime(row.original.event_time)}
            className="text-xs text-[var(--text-secondary)] tabular-nums"
          >
            {formatDateTimeCompact(row.original.event_time)}
          </span>
        ),
      },
      {
        accessorKey: 'actor_type',
        header: en.monitoring.loginEvents.columns.actorType,
        cell: ({ row }) => <span className="capitalize text-xs">{row.original.actor_type}</span>,
      },
      {
        accessorKey: 'actor_id',
        header: en.monitoring.loginEvents.columns.actorId,
        cell: ({ row }) => (
          <span className="font-mono text-xs">{row.original.actor_id ?? '—'}</span>
        ),
      },
      {
        accessorKey: 'channel',
        header: en.monitoring.loginEvents.columns.channel,
        cell: ({ row }) => (
          <span className="capitalize rounded bg-[var(--bg-surface-muted)] px-2 py-0.5 text-xs font-medium">
            {row.original.channel}
          </span>
        ),
      },
      {
        accessorKey: 'success',
        header: en.monitoring.loginEvents.columns.outcome,
        cell: ({ row }) =>
          row.original.success ? (
            <span className="inline-flex items-center gap-1 rounded border border-[var(--color-teal)]/35 bg-[var(--color-teal-soft)] px-2 py-0.5 text-xs font-semibold text-[var(--color-teal-ink)]">
              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
              Success
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 rounded border border-[var(--color-red)]/35 bg-[var(--color-red-soft)] px-2 py-0.5 text-xs font-semibold text-[var(--color-red)] dark:text-[#F29BA7]">
              <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
              Failed
            </span>
          ),
      },
      {
        accessorKey: 'reason',
        header: en.monitoring.loginEvents.columns.reason,
        cell: ({ row }) => (
          <span className="text-xs text-[var(--text-secondary)]">
            {row.original.reason ?? '—'}
          </span>
        ),
      },
      {
        accessorKey: 'client_ip',
        header: en.monitoring.loginEvents.columns.clientIp,
        cell: ({ row }) => (
          <span className="font-mono text-xs font-medium">{row.original.client_ip}</span>
        ),
      },
    ],
    [isBurstEvent]
  );

  const auditColumns = useMemo<ColumnDef<AuditLog, unknown>[]>(
    () => [
      {
        accessorKey: 'log_id',
        header: en.monitoring.auditLogs.columns.logId,
        cell: ({ row }) => (
          <span className="font-mono text-xs font-semibold text-[var(--color-navy)] dark:text-[#9EC4F5]">
            {row.original.log_id}
          </span>
        ),
      },
      {
        accessorKey: 'event_time',
        header: en.monitoring.auditLogs.columns.time,
        cell: ({ row }) => (
          <span
            title={formatDateTime(row.original.event_time)}
            className="text-xs text-[var(--text-secondary)] tabular-nums"
          >
            {formatDateTimeCompact(row.original.event_time)}
          </span>
        ),
      },
      {
        id: 'actor',
        header: en.monitoring.auditLogs.columns.actor,
        cell: ({ row }) => (
          <span className="text-xs">
            <span className="capitalize font-medium">{row.original.actor_type}</span>{' '}
            <span className="font-mono text-[var(--text-muted)]">
              {row.original.actor_id ?? 'system'}
            </span>
          </span>
        ),
      },
      {
        accessorKey: 'db_user',
        header: en.monitoring.auditLogs.columns.dbUser,
        cell: ({ row }) => <span className="font-mono text-xs">{row.original.db_user}</span>,
      },
      {
        accessorKey: 'action',
        header: en.monitoring.auditLogs.columns.action,
        cell: ({ row }) => {
          const action = row.original.action;
          const cls =
            action === 'DELETE'
              ? 'border-[var(--color-red)]/35 bg-[var(--color-red-soft)] text-[var(--color-red)] dark:text-[#F29BA7]'
              : action === 'UPDATE'
                ? 'border-[var(--color-amber)]/35 bg-[var(--color-amber-soft)] text-[var(--color-amber)] dark:text-[#F6BA5C]'
                : 'border-[var(--color-teal)]/35 bg-[var(--color-teal-soft)] text-[var(--color-teal)]';
          return (
            <span className={`rounded border px-2 py-0.5 font-mono text-[11px] font-bold ${cls}`}>
              {action}
            </span>
          );
        },
      },
      {
        accessorKey: 'table_name',
        header: en.monitoring.auditLogs.columns.tableName,
        cell: ({ row }) => <span className="font-mono text-xs">{row.original.table_name}</span>,
      },
      {
        accessorKey: 'record_id',
        header: en.monitoring.auditLogs.columns.recordId,
        cell: ({ row }) => (
          <span className="font-mono text-xs font-semibold">{row.original.record_id}</span>
        ),
      },
      {
        accessorKey: 'client_ip',
        header: en.monitoring.auditLogs.columns.clientIp,
        cell: ({ row }) => (
          <span className="font-mono text-xs text-[var(--text-secondary)]">
            {row.original.client_ip}
          </span>
        ),
      },
    ],
    []
  );

  const handleAlertStatusChange = async (
    alertId: string,
    status: Exclude<AlertStatus, 'open'>
  ) => {
    if (!sessionToken || !canManageAlerts || updatingAlertId) return;
    setUpdatingAlertId(alertId);
    try {
      const updated = await bankApi.updateAlertStatus(sessionToken, alertId, status);
      setAlerts((prev) => prev.map((a) => (a.alert_id === updated.alert_id ? updated : a)));
      pushToast({
        tone: 'success',
        title: en.monitoring.alerts.updateSuccess,
        description: `${updated.alert_id} → ${updated.status}`,
      });
    } catch {
      pushToast({
        tone: 'error',
        title: en.common.genericErrorTitle,
        description: en.common.genericErrorDesc,
      });
    } finally {
      setUpdatingAlertId(null);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-[var(--text-primary)]">
            {en.monitoring.title}
          </h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">{en.monitoring.subtitle}</p>
        </div>

        {!canManageAlerts && (
          <span className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface-muted)] px-3 py-1.5 text-xs font-semibold text-[var(--text-secondary)]">
            <Lock className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{en.monitoring.readOnlyBadge}</span>
          </span>
        )}
      </div>

      {/* Tabs */}
      <div
        role="tablist"
        aria-label="Monitoring Sections"
        className="flex flex-wrap gap-2 border-b border-[var(--border-subtle)] pb-2"
      >
        {(
          [
            {
              id: 'login_events' as const,
              label: en.monitoring.tabs.loginEvents,
              icon: <Activity className="h-4 w-4" aria-hidden="true" />,
            },
            {
              id: 'audit_logs' as const,
              label: en.monitoring.tabs.auditLogs,
              icon: <FileSearch className="h-4 w-4" aria-hidden="true" />,
            },
            {
              id: 'alerts' as const,
              label: en.monitoring.tabs.alerts,
              icon: <BellRing className="h-4 w-4" aria-hidden="true" />,
            },
          ] as const
        ).map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-2 rounded-md px-3.5 py-2 text-sm font-semibold transition ${
                active
                  ? 'bg-[var(--color-navy)] text-white'
                  : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]'
              }`}
            >
              {tab.icon}
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {error ? (
        <ErrorState onRetry={() => void loadActiveTab()} />
      ) : activeTab === 'login_events' ? (
        <div className="space-y-4">
          {(burstIps.length > 0 || burstActors.length > 0) && (
            <div
              role="alert"
              className="app-card flex items-start gap-3 border-[var(--color-red)]/45 bg-[var(--color-red-soft)] p-4 text-xs text-[var(--color-red)] dark:text-[#F29BA7]"
            >
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <div>
                <div className="font-bold">{en.monitoring.loginEvents.burstAlertTitle}</div>
                <p className="mt-0.5">
                  {en.monitoring.loginEvents.burstAlertBody(burstIps.length)} Bursts detected on IP:{' '}
                  <span className="font-mono font-bold">{burstIps.join(', ')}</span>
                  {burstActors.length > 0 ? ` · Actor: ${burstActors.join(', ')}` : ''}
                </p>
              </div>
            </div>
          )}

          {!loading && (
            <section className="app-card p-5">
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                {en.monitoring.loginEvents.chartTitle}
              </h2>
              <div className="mt-3 h-56 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={loginChartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" />
                    <XAxis dataKey="hour" tick={{ fontSize: 11, fill: 'var(--text-muted)' }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: 'var(--text-muted)' }} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: 'var(--bg-surface)',
                        borderColor: 'var(--border-strong)',
                        borderRadius: '8px',
                        fontSize: '12px',
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: '12px' }} />
                    <Bar dataKey="successCount" name="Successful" fill="#1D6F6A" />
                    <Bar dataKey="mobileFail" name="Mobile Failed" fill="#D97706" />
                    <Bar dataKey="desktopFail" name="Desktop Failed" fill="#8B2635" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </section>
          )}

          <FilterBar
            onReset={() => {
              setChannelFilter('all');
              setOutcomeFilter('all');
              setActorTypeFilter('all');
              setIpSearch('');
            }}
          >
            <div>
              <label
                htmlFor="login-channel-filter"
                className="block text-xs font-semibold text-[var(--text-secondary)]"
              >
                {en.monitoring.loginEvents.filters.channel}
              </label>
              <select
                id="login-channel-filter"
                value={channelFilter}
                onChange={(e) => setChannelFilter(e.target.value as LoginChannel | 'all')}
                className="mt-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
              >
                <option value="all">{en.monitoring.loginEvents.filters.all}</option>
                <option value="mobile">{en.monitoring.loginEvents.filters.mobile}</option>
                <option value="desktop">{en.monitoring.loginEvents.filters.desktop}</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="login-outcome-filter"
                className="block text-xs font-semibold text-[var(--text-secondary)]"
              >
                {en.monitoring.loginEvents.filters.outcome}
              </label>
              <select
                id="login-outcome-filter"
                value={outcomeFilter}
                onChange={(e) =>
                  setOutcomeFilter(e.target.value as 'all' | 'success' | 'failure')
                }
                className="mt-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
              >
                <option value="all">{en.monitoring.loginEvents.filters.all}</option>
                <option value="success">{en.monitoring.loginEvents.filters.success}</option>
                <option value="failure">{en.monitoring.loginEvents.filters.failure}</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="login-actor-filter"
                className="block text-xs font-semibold text-[var(--text-secondary)]"
              >
                {en.monitoring.loginEvents.filters.actorType}
              </label>
              <select
                id="login-actor-filter"
                value={actorTypeFilter}
                onChange={(e) => setActorTypeFilter(e.target.value as LoginActorType | 'all')}
                className="mt-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
              >
                <option value="all">{en.monitoring.loginEvents.filters.all}</option>
                <option value="customer">{en.monitoring.loginEvents.filters.customer}</option>
                <option value="employee">{en.monitoring.loginEvents.filters.employee}</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="login-ip-filter"
                className="block text-xs font-semibold text-[var(--text-secondary)]"
              >
                {en.monitoring.loginEvents.filters.ipSearch}
              </label>
              <input
                id="login-ip-filter"
                type="text"
                value={ipSearch}
                onChange={(e) => setIpSearch(e.target.value)}
                placeholder="e.g. 198.51.100.77"
                className="mt-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)]"
              />
            </div>
          </FilterBar>

          <DataTable
            data={loginEvents.slice(0, 120)}
            columns={loginColumns}
            ariaLabel={en.monitoring.tabs.loginEvents}
            stickyHeader
            isLoading={loading}
            getRowClassName={(evt) =>
              isBurstEvent(evt) ? 'bg-[var(--color-red-soft)]/35' : ''
            }
          />
        </div>
      ) : activeTab === 'audit_logs' ? (
        <div className="space-y-4">
          <FilterBar
            onReset={() => {
              setAuditAction('all');
              setAuditTable('all');
              setAuditActorType('all');
              setAuditSearch('');
            }}
          >
            <div>
              <label
                htmlFor="audit-action-filter"
                className="block text-xs font-semibold text-[var(--text-secondary)]"
              >
                {en.monitoring.auditLogs.filters.action}
              </label>
              <select
                id="audit-action-filter"
                value={auditAction}
                onChange={(e) => setAuditAction(e.target.value as AuditAction | 'all')}
                className="mt-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
              >
                <option value="all">{en.monitoring.auditLogs.filters.all}</option>
                <option value="INSERT">INSERT</option>
                <option value="UPDATE">UPDATE</option>
                <option value="DELETE">DELETE</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="audit-table-filter"
                className="block text-xs font-semibold text-[var(--text-secondary)]"
              >
                {en.monitoring.auditLogs.filters.tableName}
              </label>
              <select
                id="audit-table-filter"
                value={auditTable}
                onChange={(e) => setAuditTable(e.target.value)}
                className="mt-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
              >
                <option value="all">{en.monitoring.auditLogs.filters.all}</option>
                <option value="transactions">transactions</option>
                <option value="accounts">accounts</option>
                <option value="customers">customers</option>
                <option value="customer_pii">customer_pii</option>
                <option value="ledger_anchors">ledger_anchors</option>
                <option value="alerts">alerts</option>
                <option value="integrity_checks">integrity_checks</option>
                <option value="authorization_denials">authorization_denials</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="audit-actor-filter"
                className="block text-xs font-semibold text-[var(--text-secondary)]"
              >
                {en.monitoring.auditLogs.filters.actorType}
              </label>
              <select
                id="audit-actor-filter"
                value={auditActorType}
                onChange={(e) => setAuditActorType(e.target.value as AuditActorType | 'all')}
                className="mt-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
              >
                <option value="all">{en.monitoring.auditLogs.filters.all}</option>
                <option value="employee">employee</option>
                <option value="customer">customer</option>
                <option value="system">system</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="audit-search-input"
                className="block text-xs font-semibold text-[var(--text-secondary)]"
              >
                {en.monitoring.auditLogs.filters.search}
              </label>
              <input
                id="audit-search-input"
                type="text"
                value={auditSearch}
                onChange={(e) => setAuditSearch(e.target.value)}
                placeholder="ID (e.g. EMP-003, TX-...)"
                className="mt-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)]"
              />
            </div>
          </FilterBar>

          <DataTable
            data={auditLogs.slice(0, 120)}
            columns={auditColumns}
            ariaLabel={en.monitoring.tabs.auditLogs}
            stickyHeader
            isLoading={loading}
            onRowClick={(log) => setSelectedAudit(log)}
          />
        </div>
      ) : (
        <div className="space-y-4">
          <FilterBar
            onReset={() => {
              setAlertSeverity('all');
              setAlertStatus('all');
            }}
          >
            <div>
              <label
                htmlFor="alert-severity-filter"
                className="block text-xs font-semibold text-[var(--text-secondary)]"
              >
                {en.monitoring.alerts.filters.severity}
              </label>
              <select
                id="alert-severity-filter"
                value={alertSeverity}
                onChange={(e) => setAlertSeverity(e.target.value as AlertSeverity | 'all')}
                className="mt-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
              >
                <option value="all">{en.monitoring.alerts.filters.all}</option>
                <option value="critical">{en.common.status.critical}</option>
                <option value="high">{en.common.status.high}</option>
                <option value="medium">{en.common.status.medium}</option>
                <option value="low">{en.common.status.low}</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="alert-status-filter"
                className="block text-xs font-semibold text-[var(--text-secondary)]"
              >
                {en.monitoring.alerts.filters.status}
              </label>
              <select
                id="alert-status-filter"
                value={alertStatus}
                onChange={(e) => setAlertStatus(e.target.value as AlertStatus | 'all')}
                className="mt-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
              >
                <option value="all">{en.monitoring.alerts.filters.all}</option>
                <option value="open">{en.common.status.open}</option>
                <option value="acknowledged">{en.common.status.acknowledged}</option>
                <option value="resolved">{en.common.status.resolved}</option>
              </select>
            </div>
          </FilterBar>

          {loading ? (
            <LoadingSkeleton cards={0} rows={5} />
          ) : alerts.length === 0 ? (
            <EmptyState
              title="No matching alerts"
              description="Adjust severity or status filters to view other security alerts."
            />
          ) : (
            <div className="space-y-3">
              {alerts.map((alert) => {
                const isBusy = updatingAlertId === alert.alert_id;
                return (
                  <article
                    key={alert.alert_id}
                    className="app-card flex flex-col justify-between gap-4 p-4 sm:flex-row sm:items-center"
                  >
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-bold text-[var(--text-muted)]">
                          {alert.alert_id}
                        </span>
                        <StatusBadge status={alert.severity} />
                        <StatusBadge status={alert.status} />
                        <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                          {alert.rule}
                        </h3>
                      </div>
                      <div className="text-xs text-[var(--text-secondary)]">
                        Detected {formatDateTime(alert.created_at)} ·{' '}
                        {en.monitoring.alerts.relatedIds}:{' '}
                        <span className="font-mono font-medium">
                          {alert.related_ids.join(', ')}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {canManageAlerts && alert.status === 'open' && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleAlertStatusChange(alert.alert_id, 'acknowledged')}
                          className="rounded-md border border-[var(--color-navy)]/40 bg-[#E8EFF7] px-3 py-1.5 text-xs font-semibold text-[var(--color-navy)] hover:opacity-90 disabled:opacity-50 dark:bg-[#1F3A5F]/40 dark:text-[#9EC4F5]"
                        >
                          {en.monitoring.alerts.acknowledge}
                        </button>
                      )}
                      {canManageAlerts && alert.status !== 'resolved' && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleAlertStatusChange(alert.alert_id, 'resolved')}
                          className="rounded-md border border-[var(--color-teal)]/40 bg-[var(--color-teal-soft)] px-3 py-1.5 text-xs font-semibold text-[var(--color-teal-ink)] hover:opacity-90 disabled:opacity-50"
                        >
                          {en.monitoring.alerts.resolve}
                        </button>
                      )}
                      <Link
                        to="/playbook#ledger-verification-failed"
                        className="inline-flex items-center gap-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
                      >
                        <span>{en.monitoring.alerts.openPlaybook}</span>
                        <ExternalLink className="h-3 w-3" aria-hidden="true" />
                      </Link>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Audit Log Diff Drawer */}
      <Drawer
        open={selectedAudit !== null}
        title={en.monitoring.auditLogs.drawerTitle}
        subtitle={
          selectedAudit
            ? `${selectedAudit.log_id} · ${selectedAudit.action} on ${selectedAudit.table_name} (${selectedAudit.record_id})`
            : undefined
        }
        onClose={() => setSelectedAudit(null)}
      >
        {selectedAudit && (
          <div className="space-y-4">
            <div className="rounded-md border border-[var(--color-teal)]/35 bg-[var(--color-teal-soft)]/70 px-3 py-2 text-xs font-medium text-[var(--color-teal-ink)]">
              {en.monitoring.auditLogs.redactionNote}
            </div>

            <dl className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <dt className="text-[var(--text-muted)]">Timestamp</dt>
                <dd className="font-mono font-semibold">{formatDateTime(selectedAudit.event_time)}</dd>
              </div>
              <div>
                <dt className="text-[var(--text-muted)]">Actor</dt>
                <dd className="font-mono font-semibold">
                  {selectedAudit.actor_type} ({selectedAudit.actor_id ?? 'system'})
                </dd>
              </div>
              <div>
                <dt className="text-[var(--text-muted)]">DB User</dt>
                <dd className="font-mono font-semibold">{selectedAudit.db_user}</dd>
              </div>
              <div>
                <dt className="text-[var(--text-muted)]">Client IP</dt>
                <dd className="font-mono font-semibold">{selectedAudit.client_ip}</dd>
              </div>
            </dl>

            <JsonDiff
              oldData={selectedAudit.old_data}
              newData={selectedAudit.new_data}
              oldTitle={en.monitoring.auditLogs.oldDataTitle}
              newTitle={en.monitoring.auditLogs.newDataTitle}
            />
          </div>
        )}
      </Drawer>
    </div>
  );
}
