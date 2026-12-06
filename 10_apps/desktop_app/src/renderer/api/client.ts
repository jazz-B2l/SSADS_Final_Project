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
  CreateTransactionRequest,
  CreateTransactionResponse,
  CustomerDetailResponse,
  CustomerListItem,
  CustomersQuery,
  DashboardSummaryResponse,
  Employee,
  IntegrityStatusResponse,
  JobRole,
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

export const API_BASE_URL = 'http://127.0.0.1:5002/api';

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

interface FlaskLoginResponse {
  access_token: string;
  token_type: string;
  expires_in: number;
  actor_type: string;
  actor_id: number;
  role: string;
  full_name: string;
}

interface PendingChallengeRecord {
  sessionToken: string;
  employee: Employee;
  expiresAtMs: number;
}

// Strict in-memory storage only (never localStorage or sessionStorage).
let memoryJwtToken: string | null = null;
let activeEmployeeEmail: string | null = null;
const pendingChallenges = new Map<string, PendingChallengeRecord>();

export function getInMemoryJwtToken(): string | null {
  return memoryJwtToken;
}

export function clearInMemoryJwtToken(): void {
  memoryJwtToken = null;
  activeEmployeeEmail = null;
  pendingChallenges.clear();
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
      'Unable to reach the SSADS Flask API on http://127.0.0.1:5002.',
      0,
      'NETWORK_ERROR'
    );
  }

  let body: Record<string, unknown> | null = null;
  try {
    body = (await response.json()) as Record<string, unknown>;
  } catch {
    body = null;
  }

  if (!response.ok) {
    const message =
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
    const ipList = byIp.get(evt.client_ip) ?? [];
    ipList.push(ts);
    while (ipList.length > 0 && ts - ipList[0] > windowMs) ipList.shift();
    byIp.set(evt.client_ip, ipList);
    if (ipList.length >= 5) burstIps.add(evt.client_ip);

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

function mapFlaskLoginToEmployee(data: FlaskLoginResponse, email: string): Employee {
  if (!ALLOWED_JOB_ROLES.has(data.role)) {
    throw new ApiError(
      'This role is not authorized for the Staff Desktop Platform.',
      403,
      'FORBIDDEN'
    );
  }
  return {
    employee_id: String(data.actor_id),
    full_name: data.full_name,
    email,
    job_role: data.role as JobRole,
    department: 'Banking Operations',
    is_active: true,
  };
}

export function createHttpBankApi(): BankApi {
  return {
    async login(email: string, password: string): Promise<AuthChallengeResponse> {
      const normalizedEmail = email.trim();
      const data = await apiFetch<FlaskLoginResponse>(
        '/login',
        {
          method: 'POST',
          body: JSON.stringify({
            email: normalizedEmail,
            password,
            channel: 'desktop',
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

      const employee = mapFlaskLoginToEmployee(data, normalizedEmail);
      // Store JWT strictly in memory.
      memoryJwtToken = data.access_token;
      activeEmployeeEmail = normalizedEmail;

      const challengeToken = generateClientId('chg');
      const expiresAtMs = Date.now() + 5 * 60_000;
      pendingChallenges.set(challengeToken, {
        sessionToken: data.access_token,
        employee,
        expiresAtMs,
      });

      return {
        challengeToken,
        requiresMfa: true,
        expiresAt: new Date(expiresAtMs).toISOString(),
      };
    },

    async register(payload: RegisterRequest): Promise<RegisterResponse> {
      return apiFetch<RegisterResponse>(
        '/register',
        {
          method: 'POST',
          body: JSON.stringify({
            email: payload.email.trim(),
            password: payload.password,
            full_name: payload.full_name.trim(),
            role: payload.role,
          }),
        },
        null
      );
    },

    async verifyMfa(challengeToken: string, code: string): Promise<AuthSessionResponse> {
      const record = pendingChallenges.get(challengeToken);
      if (!record || record.expiresAtMs < Date.now()) {
        pendingChallenges.delete(challengeToken);
        throw new ApiError('Verification challenge expired. Sign in again.', 401, 'CHALLENGE_EXPIRED');
      }
      if (!/^\d{6}$/.test(code.trim())) {
        throw new ApiError('Enter a valid 6-digit verification code.', 401, 'AUTH_FAILED');
      }
      pendingChallenges.delete(challengeToken);
      memoryJwtToken = record.sessionToken;

      return {
        sessionToken: record.sessionToken,
        sessionId: generateClientId('sess'),
        employee: record.employee,
        authenticatedAt: new Date().toISOString(),
      };
    },

    async verifyReauth(_sessionToken: string, password: string): Promise<{ ok: true }> {
      if (!activeEmployeeEmail) {
        throw new ApiError('Session expired or invalid.', 401, 'SESSION_EXPIRED');
      }
      const data = await apiFetch<FlaskLoginResponse>(
        '/login',
        {
          method: 'POST',
          body: JSON.stringify({
            email: activeEmployeeEmail,
            password,
            channel: 'desktop',
          }),
        },
        null
      );
      if (data.actor_type !== 'employee' || !data.access_token) {
        throw new ApiError('Authentication failed.', 401, 'AUTH_FAILED');
      }
      memoryJwtToken = data.access_token;
      return { ok: true };
    },

    async logout(sessionToken: string): Promise<void> {
      try {
        await apiFetch<{ status: string }>(
          '/logout',
          { method: 'POST' },
          resolveBearerToken(sessionToken)
        );
      } finally {
        clearInMemoryJwtToken();
      }
    },

    async changePassword(): Promise<{ ok: true }> {
      throw new ApiError(
        'Password updates must be performed by an administrator on bank_secure.',
        501,
        'NOT_IMPLEMENTED'
      );
    },

    async getDashboardSummary(sessionToken: string): Promise<DashboardSummaryResponse> {
      const res = await apiFetch<{
        totalCustomers: number;
        activeAccounts: number;
        transactionsToday: number;
        failedLogins24h: number;
        integrityHealthy: boolean;
        integrityProblems: number;
      }>('/dashboard_summary', { method: 'GET' }, resolveBearerToken(sessionToken));

      return {
        totalCustomers: res.totalCustomers ?? 0,
        activeAccounts: res.activeAccounts ?? 0,
        transactionsToday: res.transactionsToday ?? 0,
        failedLogins24h: res.failedLogins24h ?? 0,
        integrityHealthy: Boolean(res.integrityHealthy),
        integrityProblems: res.integrityProblems ?? 0,
        transactionsPerHour: [],
        failedLoginsPerHour: [],
        latestOpenAlerts: res.integrityHealthy
          ? []
          : [
              {
                alert_id: 'CHAIN-ALERT',
                created_at: new Date().toISOString(),
                rule: 'Ledger verification failed',
                severity: 'critical',
                status: 'open',
                related_ids: [],
              },
            ],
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

      if (q.length > 0) {
        const res = await apiFetch<{
          count: number;
          customers: Array<{
            customer_id: number;
            first_name: string;
            last_name: string;
            email: string;
            phone: string | null;
            status: 'active' | 'suspended' | 'closed';
            created_at: string | null;
          }>;
        }>(`/customer_search?email=${encodeURIComponent(q)}`, { method: 'GET' }, token);

        const mapped: CustomerListItem[] = (res.customers ?? [])
          .filter((c) => !query.status || query.status === 'all' || c.status === query.status)
          .map((c) => ({
            customer_id: String(c.customer_id),
            first_name: c.first_name,
            last_name: c.last_name,
            email: c.email,
            phone: c.phone ?? '—',
            status: c.status,
            created_at: c.created_at ?? '',
            account_count: 0,
            primary_account_masked: null,
          }));
        const start = (page - 1) * pageSize;
        return {
          items: mapped.slice(start, start + pageSize),
          total: mapped.length,
          page,
          pageSize,
        };
      }

      const params = new URLSearchParams();
      if (query.status && query.status !== 'all') {
        params.set('status', query.status);
      }
      const qs = params.toString();
      const res = await apiFetch<{
        items: Array<{
          customer_id: number;
          first_name: string;
          last_name: string;
          email: string;
          phone: string | null;
          status: 'active' | 'suspended' | 'closed';
          created_at: string | null;
          account_count: number;
          primary_account_masked: string | null;
        }>;
        total: number;
      }>(`/customers${qs ? `?${qs}` : ''}`, { method: 'GET' }, token);

      const mapped: CustomerListItem[] = (res.items ?? []).map((c) => ({
        customer_id: String(c.customer_id),
        first_name: c.first_name,
        last_name: c.last_name,
        email: c.email,
        phone: c.phone ?? '—',
        status: c.status,
        created_at: c.created_at ?? '',
        account_count: c.account_count ?? 0,
        primary_account_masked: c.primary_account_masked ?? null,
      }));
      const start = (page - 1) * pageSize;
      return {
        items: mapped.slice(start, start + pageSize),
        total: mapped.length,
        page,
        pageSize,
      };
    },

    async getCustomerDetail(sessionToken: string, customerId: string): Promise<CustomerDetailResponse> {
      const res = await apiFetch<{
        customer: {
          customer_id: number;
          first_name: string;
          last_name: string;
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
          customer_id: number;
          account_number: string;
          account_type: 'checking' | 'savings';
          currency: 'DZD';
          balance: number;
          status: 'active' | 'frozen' | 'closed';
          opened_at: string | null;
        }>;
      }>(`/customers/${encodeURIComponent(customerId)}`, { method: 'GET' }, resolveBearerToken(sessionToken));

      return {
        customer: {
          customer_id: String(res.customer.customer_id),
          first_name: res.customer.first_name,
          last_name: res.customer.last_name,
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
          customer_id: String(a.customer_id),
          account_number: a.account_number,
          account_type: a.account_type,
          currency: 'DZD',
          balance: a.balance,
          status: a.status,
          opened_at: a.opened_at ?? '',
        })),
      };
    },

    async revealCustomerPii(
      _sessionToken: string,
      _customerId: string,
      _payload: RevealPiiRequest
    ): Promise<RevealPiiResponse> {
      throw new ApiError(
        'Direct customer_pii decryption is blocked by PostgreSQL RBAC (03_rbac.sql).',
        403,
        'FORBIDDEN'
      );
    },

    async getAccountDirectory(sessionToken: string) {
      const res = await apiFetch<{
        accounts: Array<{
          account_id: number;
          account_number_masked: string;
          account_type: 'checking' | 'savings';
          status: 'active' | 'frozen' | 'closed';
          balance: number | null;
          customer_name: string;
        }>;
      }>('/accounts', { method: 'GET' }, resolveBearerToken(sessionToken));

      return (res.accounts ?? []).map((a) => ({
        account_id: String(a.account_id),
        account_number_masked: a.account_number_masked,
        account_type: a.account_type,
        status: a.status,
        balance: a.balance,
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
          account_number: string;
          account_type: 'checking' | 'savings';
          currency: 'DZD';
          balance: number;
          status: 'active' | 'frozen' | 'closed';
          opened_at: string | null;
        };
        customer: {
          customer_id: number;
          first_name: string;
          last_name: string;
          status: 'active' | 'suspended' | 'closed';
        };
        transactions: Array<{
          transaction_id: number;
          account_id: number;
          counterpart_account_id: number | null;
          processed_by: number | null;
          idempotency_key: string;
          tx_type: 'deposit' | 'withdrawal' | 'transfer_in' | 'transfer_out';
          amount: number;
          balance_after: number;
          status: 'completed' | 'failed';
          created_at: string | null;
          chain_seq: number;
          prev_hash: string | null;
          row_hash: string;
          chain_status: 'verified' | 'unverified' | 'broken';
        }>;
      }>(
        `/accounts/${encodeURIComponent(accountId)}/transactions`,
        { method: 'GET' },
        resolveBearerToken(sessionToken)
      );

      const filteredTx = (res.transactions ?? [])
        .map((tx) => ({
          transaction_id: String(tx.transaction_id),
          account_id: String(tx.account_id),
          counterpart_account_id:
            tx.counterpart_account_id !== null ? String(tx.counterpart_account_id) : null,
          processed_by: tx.processed_by !== null ? String(tx.processed_by) : null,
          idempotency_key: tx.idempotency_key,
          tx_type: tx.tx_type,
          amount: tx.amount,
          balance_after: tx.balance_after,
          status: tx.status,
          created_at: tx.created_at ?? '',
          chain_seq: tx.chain_seq,
          prev_hash: tx.prev_hash,
          row_hash: tx.row_hash,
          chain_status: tx.chain_status,
        }))
        .filter((tx) => {
          if (filters.txType && filters.txType !== 'all' && tx.tx_type !== filters.txType) {
            return false;
          }
          if (filters.status && filters.status !== 'all' && tx.status !== filters.status) {
            return false;
          }
          if (filters.amountMin !== undefined && tx.amount < filters.amountMin) return false;
          if (filters.amountMax !== undefined && tx.amount > filters.amountMax) return false;
          return true;
        });

      return {
        account: {
          account_id: String(res.account.account_id),
          customer_id: String(res.account.customer_id),
          account_number: res.account.account_number,
          account_type: res.account.account_type,
          currency: 'DZD',
          balance: res.account.balance,
          status: res.account.status,
          opened_at: res.account.opened_at ?? '',
        },
        customer: {
          customer_id: String(res.customer.customer_id),
          first_name: res.customer.first_name,
          last_name: res.customer.last_name,
          status: res.customer.status,
        },
        transactions: filteredTx,
        employeeNames: {},
        counterpartMasked: {},
      };
    },

    async transfer(sessionToken: string, payload: TransferRequest): Promise<TransferResponse> {
      return apiFetch<TransferResponse>(
        '/transfer',
        {
          method: 'POST',
          body: JSON.stringify({
            from_account: payload.from_account,
            to_account: payload.to_account,
            amount: payload.amount,
            idempotency_key: payload.idempotency_key,
          }),
        },
        resolveBearerToken(sessionToken)
      );
    },

    async createTransaction(
      _sessionToken: string,
      _payload: CreateTransactionRequest
    ): Promise<CreateTransactionResponse> {
      throw new ApiError(
        'Use bankApi.transfer() via POST /api/transfer (bank.secure_transfer).',
        400,
        'USE_TRANSFER_ENDPOINT'
      );
    },

    async updateAccountStatus(
      _sessionToken: string,
      _accountId: string,
      _payload: UpdateAccountStatusRequest
    ): Promise<Account> {
      throw new ApiError(
        'Account status changes are restricted to DBA workflows in bank_secure.',
        403,
        'FORBIDDEN'
      );
    },

    async recordCsvExport(): Promise<void> {
      // No-op on Flask v3.1 backend; CSV export completes client-side.
    },

    async getLoginEvents(
      sessionToken: string,
      query: LoginEventsQuery
    ): Promise<LoginEventsResponse> {
      const res = await apiFetch<{ events: LoginEvent[] }>(
        '/login_events',
        { method: 'GET' },
        resolveBearerToken(sessionToken)
      );
      const events = (res.events ?? []).filter((e) => {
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
      const res = await apiFetch<{ logs: AuditLog[] }>(
        '/audit_logs',
        { method: 'GET' },
        resolveBearerToken(sessionToken)
      );
      return (res.logs ?? []).filter((l) => {
        if (query.action && query.action !== 'all' && l.action !== query.action) return false;
        if (query.tableName && query.tableName !== 'all' && l.table_name !== query.tableName) {
          return false;
        }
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
      try {
        const res = await apiFetch<{ status: string; broken_rows: number }>(
          '/ledger_status',
          { method: 'GET' },
          resolveBearerToken(sessionToken)
        );
        if (res.broken_rows > 0 && (!query.status || query.status === 'all' || query.status === 'open')) {
          return [
            {
              alert_id: 'CHAIN-ALERT',
              created_at: new Date().toISOString(),
              rule: 'Ledger verification failed',
              severity: 'critical',
              status: 'open',
              related_ids: [],
            },
          ];
        }
      } catch {
        // Non-auditor roles may not have ledger_status access on all routes
      }
      return [];
    },

    async updateAlertStatus(): Promise<Alert> {
      throw new ApiError('Alert state changes are managed in PostgreSQL.', 501, 'NOT_IMPLEMENTED');
    },

    async getIntegrityStatus(sessionToken: string): Promise<IntegrityStatusResponse> {
      const res = await apiFetch<{
        status: 'SECURE' | 'TAMPERED';
        broken_rows: number;
        issues: Array<{ account_id: number; transaction_id: number; problem: string }>;
        anchors?: IntegrityStatusResponse['anchors'];
      }>('/ledger_status', { method: 'GET' }, resolveBearerToken(sessionToken));

      const brokenRows: BrokenChainRow[] = (res.issues ?? []).map((issue) => ({
        transaction_id: String(issue.transaction_id),
        account_id: String(issue.account_id),
        chain_seq: 0,
        prev_hash: null,
        row_hash: '',
        problem: issue.problem,
      }));

      return {
        lastChainCheckAt: new Date().toISOString(),
        totalTransactionsChecked: 0,
        problemCount: res.broken_rows ?? brokenRows.length,
        brokenRows,
        anchors: res.anchors ?? [],
        tamperSimulated: false,
      };
    },

    async runChainCheck(sessionToken: string): Promise<IntegrityStatusResponse> {
      return this.getIntegrityStatus(sessionToken);
    },

    async verifyAnchors(sessionToken: string): Promise<IntegrityStatusResponse> {
      return this.getIntegrityStatus(sessionToken);
    },

    async logUnauthorizedAccess(): Promise<void> {
      // Unauthorized navigation is handled by client-side route guards and backend RBAC.
    },
  };
}

export const bankApi: BankApi = createHttpBankApi();
export const labDemoControls: MockLabDemoControls | null = null;
