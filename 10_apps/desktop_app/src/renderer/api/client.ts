import type {
  Account,
  AccountTransactionsResponse,
  Alert,
  AlertsQuery,
  AuditLog,
  AuditLogsQuery,
  AuthChallengeResponse,
  AuthSessionResponse,
  BankApi,
  BrokenChainRow,
  CreateTransactionResponse,
  CustomerDetailResponse,
  CustomerListItem,
  CustomersQuery,
  DashboardSummaryResponse,
  Employee,
  IntegrityStatusResponse,
  JobRole,
  LedgerAnchor,
  LoginEvent,
  LoginEventsQuery,
  LoginEventsResponse,
  MockLabDemoControls,
  PaginatedResult,
  RegisterRequest,
  RegisterResponse,
  RevealPiiRequest,
  RevealPiiResponse,
  TransferRequest,
  TransferResponse,
  TransactionsFilters,
  UpdateAccountStatusRequest,
} from './types';

export const API_BASE_URL = 'http://127.0.0.1:8000/api/v1';

const ALLOWED_JOB_ROLES: ReadonlySet<string> = new Set([
  'customer_service',
  'teller',
  'manager',
  'auditor',
]);

export class ApiError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly attemptsRemaining?: number;
  public readonly lockedUntilMs?: number;

  constructor(
    message: string,
    status: number,
    code: string,
    extra?: { attemptsRemaining?: number; lockedUntilMs?: number }
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.attemptsRemaining = extra?.attemptsRemaining;
    this.lockedUntilMs = extra?.lockedUntilMs;
  }
}

interface FastApiTokenResponse {
  access_token: string;
  refresh_token?: string | null;
  token_type: string;
  expires_in: number;
  actor_type: string;
  actor_id: number;
  job_role: string | null;
  full_name?: string | null;
  email?: string | null;
  department?: string | null;
}

// Strict in-memory token storage only (never localStorage or sessionStorage).
let memoryJwtToken: string | null = null;
let memoryRefreshToken: string | null = null;
let activeEmployeeEmail: string | null = null;
let activeEmployeeRole: JobRole | null = null;

export function getInMemoryJwtToken(): string | null {
  return memoryJwtToken;
}

export function clearInMemoryJwtToken(): void {
  memoryJwtToken = null;
  memoryRefreshToken = null;
  activeEmployeeEmail = null;
  activeEmployeeRole = null;
}

function generateClientId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function resolveBearerToken(sessionToken?: string | null): string | null {
  return memoryJwtToken ?? (sessionToken && sessionToken.trim() ? sessionToken.trim() : null);
}

function splitDisplayName(displayName: string): { firstName: string; lastName: string } {
  const trimmed = displayName.trim();
  const idx = trimmed.indexOf(' ');
  if (idx === -1) return { firstName: trimmed, lastName: '' };
  return {
    firstName: trimmed.slice(0, idx),
    lastName: trimmed.slice(idx + 1).trim(),
  };
}

async function apiFetch<T>(
  endpoint: string,
  options: RequestInit = {},
  explicitToken?: string | null
): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const token = explicitToken === undefined ? resolveBearerToken() : explicitToken;
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${endpoint}`, {
      ...options,
      headers,
    });
  } catch {
    throw new ApiError(
      'Unable to reach the SSADS FastAPI backend on http://127.0.0.1:8000.',
      0,
      'NETWORK_ERROR'
    );
  }

  if (response.status === 204) {
    return {} as T;
  }

  let body: Record<string, unknown> | null = null;
  try {
    body = (await response.json()) as Record<string, unknown>;
  } catch {
    body = null;
  }

  if (!response.ok) {
    const firstValidationMsg =
      body &&
      Array.isArray(body.errors) &&
      body.errors[0] &&
      typeof (body.errors[0] as { msg?: unknown }).msg === 'string'
        ? (body.errors[0] as { msg: string }).msg
        : null;
    const message =
      firstValidationMsg ||
      (body && typeof body.detail === 'string' && body.detail) ||
      (body && typeof body.error === 'string' && body.error) ||
      `Request failed (${response.status})`;
    const code =
      response.status === 401
        ? 'AUTH_FAILED'
        : response.status === 403
          ? 'FORBIDDEN'
          : response.status === 423 || response.status === 429
            ? 'AUTH_LOCKED'
            : response.status === 409
              ? 'IDEMPOTENCY_CONFLICT'
              : 'API_ERROR';
    throw new ApiError(message, response.status, code);
  }

  return (body ?? {}) as T;
}

function detectBursts(events: LoginEvent[]): { burstIps: string[]; burstActors: string[] } {
  const failures = events
    .filter((e) => !e.success)
    .sort((a, b) => Date.parse(a.event_time) - Date.parse(b.event_time));
  const windowMs = 10 * 60_000;
  const burstIps = new Set<string>();
  const burstActors = new Set<string>();
  const byIp = new Map<string, number[]>();
  const byActor = new Map<string, number[]>();

  for (const evt of failures) {
    const ts = Date.parse(evt.event_time);
    const ip = evt.client_ip || 'unknown';
    const ipList = byIp.get(ip) ?? [];
    ipList.push(ts);
    while (ipList.length > 0 && ts - ipList[0] > windowMs) ipList.shift();
    byIp.set(ip, ipList);
    if (ipList.length >= 5) burstIps.add(ip);

    if (evt.actor_id) {
      const actorList = byActor.get(evt.actor_id) ?? [];
      actorList.push(ts);
      while (actorList.length > 0 && ts - actorList[0] > windowMs) actorList.shift();
      byActor.set(evt.actor_id, actorList);
      if (actorList.length >= 5) burstActors.add(evt.actor_id);
    }
  }
  return { burstIps: Array.from(burstIps), burstActors: Array.from(burstActors) };
}

function mapTokenToEmployee(data: FastApiTokenResponse): Employee {
  const role = data.job_role ?? '';
  if (!ALLOWED_JOB_ROLES.has(role)) {
    throw new ApiError(
      'This role is not authorized for the Staff Desktop Platform.',
      403,
      'FORBIDDEN'
    );
  }
  return {
    employee_id: String(data.actor_id),
    full_name: data.full_name ?? activeEmployeeEmail ?? `Employee #${data.actor_id}`,
    email: data.email ?? activeEmployeeEmail ?? '',
    job_role: role as JobRole,
    department: data.department ?? 'Operations',
    is_active: true,
  };
}

export function createHttpBankApi(): BankApi {
  return {
    async login(email: string, password: string): Promise<AuthChallengeResponse> {
      const normalizedEmail = email.trim();
      const res = await apiFetch<{
        challenge_token: string;
        requires_mfa: boolean;
        expires_at: string;
      }>(
        '/auth/employee/login-challenge',
        {
          method: 'POST',
          body: JSON.stringify({
            email: normalizedEmail,
            password,
          }),
        },
        null
      );

      activeEmployeeEmail = normalizedEmail;
      return {
        challengeToken: res.challenge_token,
        requiresMfa: true,
        expiresAt: res.expires_at,
      };
    },

    async register(payload: RegisterRequest): Promise<RegisterResponse> {
      return apiFetch<RegisterResponse>(
        '/auth/register',
        {
          method: 'POST',
          body: JSON.stringify({
            email: payload.email.trim(),
            password: payload.password,
            full_name: payload.full_name.trim(),
            role: payload.role,
            ...(payload.role === 'staff' && payload.job_role ? { job_role: payload.job_role } : {}),
          }),
        },
        null
      );
    },

    async verifyMfa(challengeToken: string, code: string): Promise<AuthSessionResponse> {
      const data = await apiFetch<FastApiTokenResponse>(
        '/auth/employee/verify-mfa',
        {
          method: 'POST',
          body: JSON.stringify({
            challenge_token: challengeToken,
            totp_code: code.trim(),
          }),
        },
        null
      );

      if (data.actor_type !== 'employee' || !data.access_token) {
        throw new ApiError(
          'Desktop access is restricted to authenticated bank employees.',
          403,
          'FORBIDDEN'
        );
      }

      const employee = mapTokenToEmployee(data);
      memoryJwtToken = data.access_token;
      memoryRefreshToken = data.refresh_token ?? null;
      activeEmployeeRole = employee.job_role;

      return {
        sessionToken: data.access_token,
        sessionId: generateClientId('sess'),
        employee,
        authenticatedAt: new Date().toISOString(),
      };
    },

    async verifyReauth(sessionToken: string, password: string): Promise<{ ok: true }> {
      return apiFetch<{ ok: true }>(
        '/auth/reauth',
        {
          method: 'POST',
          body: JSON.stringify({ password }),
        },
        resolveBearerToken(sessionToken)
      );
    },

    async logout(sessionToken: string): Promise<void> {
      try {
        await apiFetch<{ status: string }>(
          '/auth/logout',
          {
            method: 'POST',
            body: memoryRefreshToken ? JSON.stringify({ refresh_token: memoryRefreshToken }) : undefined,
          },
          resolveBearerToken(sessionToken)
        );
      } finally {
        clearInMemoryJwtToken();
      }
    },

    async changePassword(): Promise<{ ok: true }> {
      throw new ApiError(
        'Password rotations must be executed by an administrator on ssads_secure.',
        501,
        'NOT_IMPLEMENTED'
      );
    },

    async getDashboardSummary(sessionToken: string): Promise<DashboardSummaryResponse> {
      const token = resolveBearerToken(sessionToken);

      if (activeEmployeeRole === 'auditor') {
        const [auditSummary, chainStatus] = await Promise.all([
          apiFetch<{
            failed_logins_24h: number;
            successful_logins_24h: number;
            audit_events_24h: number;
            access_events_24h: number;
          }>('/audit/summary', { method: 'GET' }, token),
          apiFetch<{
            intact: boolean;
            breaks: Array<{ account_id: number; transaction_id: number; problem: string }>;
          }>('/audit/verify-chain', { method: 'POST' }, token),
        ]);
        const problemCount = chainStatus.breaks?.length ?? 0;
        return {
          totalCustomers: 0,
          activeAccounts: 0,
          transactionsToday: 0,
          failedLogins24h: auditSummary.failed_logins_24h ?? 0,
          integrityHealthy: Boolean(chainStatus.intact),
          integrityProblems: problemCount,
          transactionsPerHour: [],
          failedLoginsPerHour: [],
          latestOpenAlerts: chainStatus.intact
            ? []
            : [
                {
                  alert_id: 'CHAIN-ALERT',
                  created_at: new Date().toISOString(),
                  rule: 'Ledger verification failed',
                  severity: 'critical',
                  status: 'open',
                  related_ids: chainStatus.breaks.map((b) => String(b.transaction_id)),
                },
              ],
        };
      }

      const res = await apiFetch<{
        total_customers: number;
        active_accounts: number;
        transactions_today: number;
      }>('/staff/dashboard-summary', { method: 'GET' }, token);

      return {
        totalCustomers: res.total_customers ?? 0,
        activeAccounts: res.active_accounts ?? 0,
        transactionsToday: res.transactions_today ?? 0,
        failedLogins24h: 0,
        integrityHealthy: true,
        integrityProblems: 0,
        transactionsPerHour: [],
        failedLoginsPerHour: [],
        latestOpenAlerts: [],
      };
    },

    async getCustomers(
      sessionToken: string,
      query: CustomersQuery
    ): Promise<PaginatedResult<CustomerListItem>> {
      const token = resolveBearerToken(sessionToken);
      const q = (query.q ?? '').trim();
      const page = query.page ?? 1;
      const pageSize = query.pageSize ?? 10;

      if (q.length >= 2) {
        const res = await apiFetch<
          Array<{
            customer_id: number;
            display_name: string;
            email: string;
            phone: string | null;
            status: 'active' | 'suspended' | 'closed';
            masking: string;
          }>
        >(
          `/staff/customers?query=${encodeURIComponent(q)}&limit=50&offset=0`,
          { method: 'GET' },
          token
        );

        const mapped: CustomerListItem[] = (Array.isArray(res) ? res : [])
          .filter((c) => !query.status || query.status === 'all' || c.status === query.status)
          .map((c) => {
            const { firstName, lastName } = splitDisplayName(c.display_name);
            return {
              customer_id: String(c.customer_id),
              first_name: firstName,
              last_name: lastName,
              email: c.email,
              phone: c.phone ?? '—',
              status: c.status,
              created_at: '',
              account_count: 0,
              primary_account_masked: null,
            };
          });
        const start = (page - 1) * pageSize;
        return {
          items: mapped.slice(start, start + pageSize),
          total: mapped.length,
          page,
          pageSize,
        };
      }

      const params = new URLSearchParams({
        page: String(page),
        page_size: String(pageSize),
      });
      if (query.status && query.status !== 'all') {
        params.set('status', query.status);
      }

      const res = await apiFetch<{
        items: Array<{
          customer_id: number;
          display_name: string;
          email: string;
          phone: string | null;
          status: 'active' | 'suspended' | 'closed';
          created_at: string | null;
          account_count: number;
          primary_account_masked: string | null;
        }>;
        total: number;
        page: number;
        page_size: number;
      }>(`/staff/customers/directory?${params.toString()}`, { method: 'GET' }, token);

      const mapped: CustomerListItem[] = (res.items ?? [])
        .map((c) => {
          const { firstName, lastName } = splitDisplayName(c.display_name);
          return {
            customer_id: String(c.customer_id),
            first_name: firstName,
            last_name: lastName,
            email: c.email,
            phone: c.phone ?? '—',
            status: c.status,
            created_at: c.created_at ?? '',
            account_count: c.account_count ?? 0,
            primary_account_masked: c.primary_account_masked ?? null,
          };
        })
        .filter((c) => {
          if (!q) return true;
          const needle = q.toLowerCase();
          return (
            `${c.first_name} ${c.last_name}`.toLowerCase().includes(needle) ||
            c.email.toLowerCase().includes(needle)
          );
        });

      return {
        items: mapped,
        total: q ? mapped.length : res.total ?? mapped.length,
        page: res.page ?? page,
        pageSize: res.page_size ?? pageSize,
      };
    },

    async getCustomerDetail(sessionToken: string, customerId: string): Promise<CustomerDetailResponse> {
      const res = await apiFetch<{
        customer: {
          customer_id: number;
          display_name: string;
          email: string;
          phone: string | null;
          status: 'active' | 'suspended' | 'closed';
          created_at: string | null;
        };
        pii: {
          customer_id: number;
          national_id_masked: string;
          date_of_birth_hidden: string;
          address_hidden: string;
        };
        accounts: Array<{
          account_id: number;
          account_number_masked: string;
          account_type: 'checking' | 'savings';
          currency: 'DZD';
          balance: number | string | null;
          status: 'active' | 'frozen' | 'closed';
          opened_at: string | null;
        }>;
      }>(`/staff/customers/${encodeURIComponent(customerId)}/detail`, { method: 'GET' }, resolveBearerToken(sessionToken));

      const { firstName, lastName } = splitDisplayName(res.customer.display_name);
      return {
        customer: {
          customer_id: String(res.customer.customer_id),
          first_name: firstName,
          last_name: lastName,
          email: res.customer.email,
          phone: res.customer.phone ?? '—',
          status: res.customer.status,
          created_at: res.customer.created_at ?? '',
        },
        pii: {
          customer_id: String(res.pii.customer_id),
          national_id_masked: res.pii.national_id_masked,
          date_of_birth_hidden: res.pii.date_of_birth_hidden,
          address_hidden: res.pii.address_hidden,
        },
        accounts: (res.accounts ?? []).map((a) => ({
          account_id: String(a.account_id),
          customer_id: String(res.customer.customer_id),
          account_number: a.account_number_masked,
          account_type: a.account_type,
          currency: 'DZD',
          balance: a.balance === null ? 0 : Number(a.balance),
          status: a.status,
          opened_at: a.opened_at ?? '',
        })),
      };
    },

    async revealCustomerPii(
      sessionToken: string,
      customerId: string,
      payload: RevealPiiRequest
    ): Promise<RevealPiiResponse> {
      const res = await apiFetch<{
        customer_id: number;
        field: 'national_id' | 'address';
        value: string;
        expires_in_seconds: number;
        audit_log_id: number;
      }>(
        `/staff/customers/${encodeURIComponent(customerId)}/pii/reveal`,
        {
          method: 'POST',
          body: JSON.stringify(payload),
        },
        resolveBearerToken(sessionToken)
      );
      return {
        customer_id: String(res.customer_id),
        field: res.field,
        value: res.value,
        expiresInSeconds: res.expires_in_seconds ?? 15,
        auditLogId: String(res.audit_log_id),
      };
    },

    async getAccountDirectory(sessionToken: string) {
      const res = await apiFetch<
        Array<{
          account_id: number;
          account_number_masked: string;
          account_type: 'checking' | 'savings';
          status: 'active' | 'frozen' | 'closed';
          balance: number | string | null;
          customer_name: string;
        }>
      >('/staff/accounts', { method: 'GET' }, resolveBearerToken(sessionToken));

      return (Array.isArray(res) ? res : []).map((a) => ({
        account_id: String(a.account_id),
        account_number_masked: a.account_number_masked,
        account_type: a.account_type,
        status: a.status,
        balance: a.balance === null ? null : Number(a.balance),
        customer_name: a.customer_name,
      }));
    },

    async getAccountTransactions(
      sessionToken: string,
      accountId: string,
      filters: TransactionsFilters
    ): Promise<AccountTransactionsResponse> {
      const res = await apiFetch<{
        account: {
          account_id: number;
          customer_id: number;
          account_number_masked: string;
          account_type: 'checking' | 'savings';
          currency: 'DZD';
          balance: number | string | null;
          status: 'active' | 'frozen' | 'closed';
          opened_at: string | null;
          customer_display_name: string;
          customer_status: 'active' | 'suspended' | 'closed';
        };
        transactions: Array<{
          transaction_id: number;
          account_id: number;
          counterpart_account_id: number | null;
          counterpart_masked: string | null;
          processed_by: number | null;
          processed_by_name: string | null;
          idempotency_key: string;
          tx_type: 'deposit' | 'withdrawal' | 'transfer_in' | 'transfer_out';
          amount: number | string | null;
          balance_after: number | string | null;
          status: 'completed' | 'failed';
          created_at: string;
          chain_seq: number;
          prev_hash: string | null;
          row_hash: string;
          chain_status: 'verified' | 'unverified' | 'broken';
        }>;
      }>(
        `/staff/accounts/${encodeURIComponent(accountId)}/ledger`,
        { method: 'GET' },
        resolveBearerToken(sessionToken)
      );

      const employeeNames: Record<string, string> = {};
      const counterpartMasked: Record<string, string> = {};

      const mapped = (res.transactions ?? []).map((tx) => {
        if (tx.processed_by !== null && tx.processed_by_name) {
          employeeNames[String(tx.processed_by)] = tx.processed_by_name;
        }
        if (tx.counterpart_account_id !== null && tx.counterpart_masked) {
          counterpartMasked[String(tx.counterpart_account_id)] = tx.counterpart_masked;
        }
        return {
          transaction_id: String(tx.transaction_id),
          account_id: String(tx.account_id),
          counterpart_account_id:
            tx.counterpart_account_id !== null ? String(tx.counterpart_account_id) : null,
          processed_by: tx.processed_by !== null ? String(tx.processed_by) : null,
          idempotency_key: tx.idempotency_key,
          tx_type: tx.tx_type,
          amount: tx.amount === null ? 0 : Number(tx.amount),
          balance_after: tx.balance_after === null ? 0 : Number(tx.balance_after),
          status: tx.status,
          created_at: tx.created_at ?? '',
          chain_seq: tx.chain_seq,
          prev_hash: tx.prev_hash,
          row_hash: tx.row_hash,
          chain_status: tx.chain_status,
        };
      });

      const filteredTx = mapped.filter((tx) => {
        if (filters.txType && filters.txType !== 'all' && tx.tx_type !== filters.txType) {
          return false;
        }
        if (filters.status && filters.status !== 'all' && tx.status !== filters.status) {
          return false;
        }
        if (filters.amountMin !== undefined && tx.amount < filters.amountMin) return false;
        if (filters.amountMax !== undefined && tx.amount > filters.amountMax) return false;
        if (filters.dateFrom && tx.created_at < filters.dateFrom) return false;
        if (filters.dateTo && tx.created_at > `${filters.dateTo}T23:59:59Z`) return false;
        return true;
      });

      const { firstName, lastName } = splitDisplayName(res.account.customer_display_name);
      return {
        account: {
          account_id: String(res.account.account_id),
          customer_id: String(res.account.customer_id),
          account_number: res.account.account_number_masked,
          account_type: res.account.account_type,
          currency: 'DZD',
          balance: res.account.balance === null ? 0 : Number(res.account.balance),
          status: res.account.status,
          opened_at: res.account.opened_at ?? '',
        },
        customer: {
          customer_id: String(res.account.customer_id),
          first_name: firstName,
          last_name: lastName,
          status: res.account.customer_status,
        },
        transactions: filteredTx,
        employeeNames,
        counterpartMasked,
      };
    },

    async transfer(sessionToken: string, payload: TransferRequest): Promise<TransferResponse> {
      return apiFetch<TransferResponse>(
        '/staff/transfers',
        {
          method: 'POST',
          body: JSON.stringify({
            from_account: payload.from_account,
            to_account: payload.to_account,
            amount: payload.amount.toFixed(2),
            idempotency_key: payload.idempotency_key,
          }),
        },
        resolveBearerToken(sessionToken)
      );
    },

    async createTransaction(): Promise<CreateTransactionResponse> {
      throw new ApiError(
        'Use bankApi.transfer() via POST /api/v1/staff/transfers.',
        400,
        'USE_TRANSFER_ENDPOINT'
      );
    },

    async updateAccountStatus(
      sessionToken: string,
      accountId: string,
      payload: UpdateAccountStatusRequest
    ): Promise<Account> {
      const res = await apiFetch<{
        account_id: number;
        customer_id: number;
        account_number_masked: string;
        account_type: 'checking' | 'savings';
        currency: 'DZD';
        balance: number | string | null;
        status: 'active' | 'frozen' | 'closed';
        opened_at: string | null;
      }>(
        `/staff/accounts/${encodeURIComponent(accountId)}/status`,
        {
          method: 'POST',
          body: JSON.stringify(payload),
        },
        resolveBearerToken(sessionToken)
      );
      return {
        account_id: String(res.account_id),
        customer_id: String(res.customer_id),
        account_number: res.account_number_masked,
        account_type: res.account_type,
        currency: 'DZD',
        balance: res.balance === null ? 0 : Number(res.balance),
        status: res.status,
        opened_at: res.opened_at ?? '',
      };
    },

    async recordCsvExport(sessionToken: string, accountId: string, rowCount: number): Promise<void> {
      try {
        await apiFetch<void>(
          '/staff/access-events',
          {
            method: 'POST',
            body: JSON.stringify({
              action: 'csv_export',
              object_type: 'account',
              object_id: `${accountId}:${rowCount}`,
            }),
          },
          resolveBearerToken(sessionToken)
        );
      } catch {
        // Best-effort audit note; do not block local download if network hiccups
      }
    },

    async getLoginEvents(
      sessionToken: string,
      query: LoginEventsQuery
    ): Promise<LoginEventsResponse> {
      const raw = await apiFetch<
        Array<{
          event_id: number;
          event_time: string;
          actor_type: 'customer' | 'employee';
          actor_id: number | null;
          channel: 'mobile' | 'desktop';
          success: boolean;
          reason: string | null;
          client_ip: string | null;
        }>
      >('/audit/login-events?limit=200', { method: 'GET' }, resolveBearerToken(sessionToken));

      const events: LoginEvent[] = (Array.isArray(raw) ? raw : [])
        .map((e) => ({
          event_id: String(e.event_id),
          event_time: e.event_time,
          actor_type: e.actor_type,
          actor_id: e.actor_id !== null ? String(e.actor_id) : null,
          channel: e.channel,
          success: e.success,
          reason: e.reason,
          client_ip: e.client_ip ?? '—',
        }))
        .filter((e) => {
          if (query.channel && query.channel !== 'all' && e.channel !== query.channel) return false;
          if (query.outcome === 'success' && !e.success) return false;
          if (query.outcome === 'failure' && e.success) return false;
          if (query.actorType && query.actorType !== 'all' && e.actor_type !== query.actorType) {
            return false;
          }
          if (query.ip && !e.client_ip.includes(query.ip.trim())) return false;
          return true;
        });

      return { events, ...detectBursts(events) };
    },

    async getAuditLogs(sessionToken: string, query: AuditLogsQuery): Promise<AuditLog[]> {
      const params = new URLSearchParams({ limit: '200' });
      if (query.action && query.action !== 'all') {
        params.set('action', query.action);
      }
      if (query.tableName && query.tableName !== 'all') {
        params.set('table_name', query.tableName);
      }
      const raw = await apiFetch<
        Array<{
          log_id: number;
          event_time: string;
          actor_type: 'customer' | 'employee' | 'system';
          actor_id: number | null;
          db_user: string;
          client_ip: string | null;
          action: 'INSERT' | 'UPDATE' | 'DELETE';
          table_name: string;
          record_id: string | null;
          old_data: Record<string, unknown> | null;
          new_data: Record<string, unknown> | null;
        }>
      >(`/audit/logs?${params.toString()}`, { method: 'GET' }, resolveBearerToken(sessionToken));

      return (Array.isArray(raw) ? raw : [])
        .map((l) => ({
          log_id: String(l.log_id),
          event_time: l.event_time,
          actor_type: l.actor_type,
          actor_id: l.actor_id !== null ? String(l.actor_id) : null,
          db_user: l.db_user,
          client_ip: l.client_ip ?? '—',
          action: l.action,
          table_name: l.table_name,
          record_id: l.record_id ?? '',
          old_data: l.old_data ?? null,
          new_data: l.new_data ?? null,
        }))
        .filter((l) => {
          if (query.actorType && query.actorType !== 'all' && l.actor_type !== query.actorType) {
            return false;
          }
          if (query.search) {
            const s = query.search.toLowerCase();
            return (
              l.table_name.toLowerCase().includes(s) ||
              l.record_id.toLowerCase().includes(s) ||
              l.db_user.toLowerCase().includes(s)
            );
          }
          return true;
        });
    },

    async getAlerts(sessionToken: string, query: AlertsQuery): Promise<Alert[]> {
      if (activeEmployeeRole !== 'auditor') {
        return [];
      }
      const token = resolveBearerToken(sessionToken);
      const alerts: Alert[] = [];

      const [chainRes, loginRes, accessRes] = await Promise.all([
        apiFetch<{
          intact: boolean;
          breaks: Array<{ account_id: number; transaction_id: number; problem: string }>;
        }>('/audit/verify-chain', { method: 'POST' }, token),
        this.getLoginEvents(sessionToken, {}),
        apiFetch<
          Array<{
            event_id: number;
            event_time: string;
            action: string;
            object_id: string | null;
          }>
        >('/audit/access-events?limit=50', { method: 'GET' }, token),
      ]);

      if (!chainRes.intact) {
        alerts.push({
          alert_id: 'CHAIN-ALERT',
          created_at: new Date().toISOString(),
          rule: 'Ledger verification failed',
          severity: 'critical',
          status: 'open',
          related_ids: chainRes.breaks.map((b) => String(b.transaction_id)),
        });
      }
      if (loginRes.burstIps.length > 0) {
        alerts.push({
          alert_id: 'LOGIN-BURST',
          created_at: new Date().toISOString(),
          rule: 'Repeated failed login burst detected',
          severity: 'high',
          status: 'open',
          related_ids: loginRes.burstIps,
        });
      }
      for (const evt of Array.isArray(accessRes) ? accessRes : []) {
        if (evt.action === 'unauthorized_access' || evt.action === 'pii_reveal') {
          alerts.push({
            alert_id: `ACC-${evt.event_id}`,
            created_at: evt.event_time,
            rule: evt.action === 'pii_reveal' ? 'Customer PII Revealed' : 'Unauthorized Route Access',
            severity: evt.action === 'unauthorized_access' ? 'high' : 'medium',
            status: 'open',
            related_ids: evt.object_id ? [evt.object_id] : [],
          });
        }
      }

      return alerts.filter((a) => {
        if (query.severity && query.severity !== 'all' && a.severity !== query.severity) return false;
        if (query.status && query.status !== 'all' && a.status !== query.status) return false;
        return true;
      });
    },

    async updateAlertStatus(): Promise<Alert> {
      throw new ApiError('Alerts reflect immutable PostgreSQL audit/access logs.', 501, 'NOT_IMPLEMENTED');
    },

    async getIntegrityStatus(sessionToken: string): Promise<IntegrityStatusResponse> {
      const token = resolveBearerToken(sessionToken);
      const [chainRes, anchorsRaw] = await Promise.all([
        apiFetch<{
          intact: boolean;
          breaks: Array<{ account_id: number; transaction_id: number; problem: string }>;
        }>('/audit/verify-chain', { method: 'POST' }, token),
        apiFetch<
          Array<{
            anchor_id: number;
            source: 'transactions' | 'audit_logs';
            first_id: number;
            last_id: number;
            row_count: number;
            merkle_root: string;
            chain_tx_id: string | null;
            block_number: number | null;
            status: 'pending' | 'anchored' | 'failed';
            created_at: string;
            anchored_at: string | null;
          }>
        >('/audit/anchors?limit=50', { method: 'GET' }, token),
      ]);

      const brokenRows: BrokenChainRow[] = (chainRes.breaks ?? []).map((issue) => ({
        transaction_id: String(issue.transaction_id),
        account_id: String(issue.account_id),
        chain_seq: 0,
        prev_hash: null,
        row_hash: '',
        problem: issue.problem,
      }));

      const anchors: LedgerAnchor[] = (Array.isArray(anchorsRaw) ? anchorsRaw : []).map((a) => ({
        anchor_id: String(a.anchor_id),
        source: a.source,
        first_id: String(a.first_id),
        last_id: String(a.last_id),
        row_count: a.row_count,
        merkle_root: a.merkle_root,
        chain_tx_id: a.chain_tx_id,
        block_number: a.block_number,
        status: a.status,
        created_at: a.created_at,
        anchored_at: a.anchored_at,
        verification: 'not_checked',
      }));

      return {
        lastChainCheckAt: new Date().toISOString(),
        totalTransactionsChecked: 0,
        problemCount: brokenRows.length,
        brokenRows,
        anchors,
        tamperSimulated: false,
      };
    },

    async runChainCheck(sessionToken: string): Promise<IntegrityStatusResponse> {
      return this.getIntegrityStatus(sessionToken);
    },

    async verifyAnchors(sessionToken: string): Promise<IntegrityStatusResponse> {
      const token = resolveBearerToken(sessionToken);
      const status = await this.getIntegrityStatus(sessionToken);
      const verifiedAnchors = await Promise.all(
        status.anchors.map(async (anchor) => {
          if (!anchor.merkle_root) return anchor;
          try {
            const check = await apiFetch<{ matches: boolean }>(
              '/audit/verify-root',
              {
                method: 'POST',
                body: JSON.stringify({
                  source: anchor.source,
                  first_id: Number(anchor.first_id),
                  last_id: Number(anchor.last_id),
                  expected_root_hex: anchor.merkle_root,
                }),
              },
              token
            );
            return {
              ...anchor,
              verification: check.matches ? ('match' as const) : ('mismatch' as const),
            };
          } catch {
            return { ...anchor, verification: 'mismatch' as const };
          }
        })
      );
      return { ...status, anchors: verifiedAnchors };
    },

    async logUnauthorizedAccess(sessionToken: string, routePath: string): Promise<void> {
      try {
        await apiFetch<void>(
          '/staff/access-events',
          {
            method: 'POST',
            body: JSON.stringify({
              action: 'unauthorized_access',
              object_type: 'route',
              object_id: routePath,
            }),
          },
          resolveBearerToken(sessionToken)
        );
      } catch {
        // Silently ignore if caller session is expired
      }
    },
  };
}

export const bankApi: BankApi = createHttpBankApi();
export const labDemoControls: MockLabDemoControls | null = null;
