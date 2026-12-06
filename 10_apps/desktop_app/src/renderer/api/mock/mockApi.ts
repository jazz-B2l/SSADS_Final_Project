import type {
  Account,
  AccountTransactionsResponse,
  Alert,
  AlertStatus,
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
  LoginEvent,
  LoginEventsQuery,
  LoginEventsResponse,
  MockLabDemoControls,
  PaginatedResult,
  RevealPiiRequest,
  RevealPiiResponse,
  Transaction,
  TransactionsFilters,
  UpdateAccountStatusRequest,
} from '../types';
import { hasPermission, type Permission } from '../../permissions/matrix';
import { generateIdempotencyKey } from '../../utils/formatting';
import { maskAccountNumber } from '../../utils/masking';
import {
  computeTransactionRowHash,
  createSeedDataset,
  LAB_REFERENCE_NOW_MS,
  type SeedDataset,
} from './seed';

const LAB_DEMO_PASSWORD = 'LabBank!2026';
const LAB_DEMO_MFA_CODE = '123456';
const MAX_AUTH_FAILURES = 5;
const LOCKOUT_DURATION_MS = 60_000;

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

interface SessionRecord {
  sessionToken: string;
  sessionId: string;
  employee: Employee;
  authenticatedAt: string;
}

interface ChallengeRecord {
  challengeToken: string;
  emailKey: string;
  employee: Employee | null;
  expiresAtMs: number;
}

interface FailureState {
  failures: number;
  lockedUntilMs: number | null;
}

interface TamperBackup {
  txIndex: number;
  originalTx: Transaction;
  anchorIndex: number;
  originalAnchorVerification: 'match' | 'mismatch' | 'not_checked';
  injectedAlertId: string;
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

  return {
    burstIps: Array.from(burstIps),
    burstActors: Array.from(burstActors),
  };
}

export function createMockBankApi(): {
  api: BankApi;
  labDemoControls: MockLabDemoControls;
} {
  const db: SeedDataset = createSeedDataset();
  const passwords = new Map<string, string>();
  for (const emp of db.employees) {
    passwords.set(emp.email.toLowerCase(), LAB_DEMO_PASSWORD);
  }

  const sessions = new Map<string, SessionRecord>();
  const challenges = new Map<string, ChallengeRecord>();
  const authFailures = new Map<string, FailureState>();
  const idempotencyStore = new Map<string, CreateTransactionResponse>();

  let lastChainCheckAt = new Date(LAB_REFERENCE_NOW_MS - 15 * 60_000).toISOString();
  let tamperBackup: TamperBackup | null = null;
  let nextTxSeq = db.transactions.length + 1;
  let nextLogSeq = db.auditLogs.length + 1;
  let nextEvtSeq = db.loginEvents.length + 1;
  let nextAlertSeq = db.alerts.length + 1;

  function requireSession(sessionToken: string): SessionRecord {
    const session = sessions.get(sessionToken);
    if (!session) {
      throw new ApiError('Session expired or invalid.', 401, 'SESSION_EXPIRED');
    }
    return session;
  }

  function requirePermission(sessionToken: string, permission: Permission): SessionRecord {
    const session = requireSession(sessionToken);
    if (!hasPermission(session.employee.job_role, permission)) {
      throw new ApiError(
        'Access denied for your assigned role.',
        403,
        'FORBIDDEN'
      );
    }
    return session;
  }

  function appendAuditLog(params: {
    actor_type: 'customer' | 'employee' | 'system';
    actor_id: string | null;
    db_user: string;
    action: 'INSERT' | 'UPDATE' | 'DELETE';
    table_name: string;
    record_id: string;
    old_data: Record<string, unknown> | null;
    new_data: Record<string, unknown> | null;
  }): AuditLog {
    const log: AuditLog = {
      log_id: `LOG-${String(nextLogSeq++).padStart(4, '0')}`,
      event_time: new Date().toISOString(),
      actor_type: params.actor_type,
      actor_id: params.actor_id,
      db_user: params.db_user,
      client_ip: '10.24.12.15',
      action: params.action,
      table_name: params.table_name,
      record_id: params.record_id,
      old_data: params.old_data,
      new_data: params.new_data,
    };
    db.auditLogs.unshift(log);
    return log;
  }

  function recordLoginFailure(emailKey: string, actorId: string | null, reason: string): ApiError {
    const current = authFailures.get(emailKey) ?? { failures: 0, lockedUntilMs: null };
    const nextFailures = current.failures + 1;
    const now = Date.now();

    db.loginEvents.unshift({
      event_id: `EVT-${String(nextEvtSeq++).padStart(4, '0')}`,
      event_time: new Date(now).toISOString(),
      actor_type: 'employee',
      actor_id: actorId,
      channel: 'desktop',
      success: false,
      reason,
      client_ip: '10.24.12.15',
    });

    if (nextFailures >= MAX_AUTH_FAILURES) {
      const lockedUntilMs = now + LOCKOUT_DURATION_MS;
      authFailures.set(emailKey, { failures: nextFailures, lockedUntilMs });
      return new ApiError(
        'Authentication failed. Account temporarily locked.',
        429,
        'AUTH_LOCKED',
        { attemptsRemaining: 0, lockedUntilMs }
      );
    }

    authFailures.set(emailKey, { failures: nextFailures, lockedUntilMs: null });
    return new ApiError(
      'Authentication failed. Please check your credentials and try again.',
      401,
      'AUTH_FAILED',
      { attemptsRemaining: MAX_AUTH_FAILURES - nextFailures }
    );
  }

  function checkNotLocked(emailKey: string): void {
    const state = authFailures.get(emailKey);
    if (!state?.lockedUntilMs) return;
    if (Date.now() < state.lockedUntilMs) {
      throw new ApiError(
        'Authentication temporarily locked.',
        429,
        'AUTH_LOCKED',
        { attemptsRemaining: 0, lockedUntilMs: state.lockedUntilMs }
      );
    }
    authFailures.delete(emailKey);
  }

  function computeBrokenRows(): BrokenChainRow[] {
    const byAccount = new Map<string, Transaction[]>();
    for (const tx of db.transactions) {
      const list = byAccount.get(tx.account_id) ?? [];
      list.push(tx);
      byAccount.set(tx.account_id, list);
    }

    const broken: BrokenChainRow[] = [];
    for (const list of byAccount.values()) {
      list.sort((a, b) => a.chain_seq - b.chain_seq);
      let expectedPrev: string | null = null;
      for (const tx of list) {
        const expectedHash = computeTransactionRowHash({
          account_id: tx.account_id,
          chain_seq: tx.chain_seq,
          prev_hash: tx.prev_hash,
          tx_type: tx.tx_type,
          amount: tx.amount,
          balance_after: tx.balance_after,
          created_at: tx.created_at,
        });

        if (tx.chain_status === 'broken' || tx.row_hash !== expectedHash) {
          broken.push({
            transaction_id: tx.transaction_id,
            account_id: tx.account_id,
            chain_seq: tx.chain_seq,
            prev_hash: tx.prev_hash,
            row_hash: tx.row_hash,
            problem: 'Row hash mismatch — payload altered after chain commit',
          });
        } else if (tx.prev_hash !== expectedPrev) {
          broken.push({
            transaction_id: tx.transaction_id,
            account_id: tx.account_id,
            chain_seq: tx.chain_seq,
            prev_hash: tx.prev_hash,
            row_hash: tx.row_hash,
            problem: 'Previous hash pointer mismatch in account chain',
          });
        }
        expectedPrev = tx.row_hash;
      }
    }

    return broken;
  }

  function buildIntegrityStatus(): IntegrityStatusResponse {
    const brokenRows = computeBrokenRows();
    return {
      lastChainCheckAt,
      totalTransactionsChecked: db.transactions.length,
      problemCount: brokenRows.length,
      brokenRows,
      anchors: db.ledgerAnchors.map((a) => ({ ...a })),
      tamperSimulated: tamperBackup !== null,
    };
  }

  const api: BankApi = {
    async register(payload: {
      email: string;
      password: string;
      full_name: string;
      role: 'customer' | 'staff';
    }) {
      return {
        message: 'Account registered successfully',
        actor_type: payload.role === 'customer' ? 'customer' : 'employee',
        actor_id: 999,
        email: payload.email,
        role: payload.role === 'customer' ? 'customer' : 'teller',
      };
    },

    async login(email: string, password: string): Promise<AuthChallengeResponse> {
      const emailKey = email.trim().toLowerCase();
      checkNotLocked(emailKey);

      const employee = db.employees.find((e) => e.email.toLowerCase() === emailKey) ?? null;
      const expectedPwd = passwords.get(emailKey);

      if (!employee || !employee.is_active || !expectedPwd || password !== expectedPwd) {
        throw recordLoginFailure(emailKey, employee?.employee_id ?? null, 'Invalid credentials');
      }

      const challengeToken = generateIdempotencyKey();
      const expiresAtMs = Date.now() + 5 * 60_000;
      challenges.set(challengeToken, {
        challengeToken,
        emailKey,
        employee,
        expiresAtMs,
      });

      return {
        challengeToken,
        requiresMfa: true,
        expiresAt: new Date(expiresAtMs).toISOString(),
      };
    },

    async verifyMfa(challengeToken: string, code: string): Promise<AuthSessionResponse> {
      const challenge = challenges.get(challengeToken);
      if (!challenge || !challenge.employee || Date.now() > challenge.expiresAtMs) {
        throw new ApiError(
          'Authentication challenge expired. Please sign in again.',
          401,
          'CHALLENGE_EXPIRED'
        );
      }

      checkNotLocked(challenge.emailKey);

      if (code.trim() !== LAB_DEMO_MFA_CODE) {
        throw recordLoginFailure(
          challenge.emailKey,
          challenge.employee.employee_id,
          'MFA token mismatch'
        );
      }

      challenges.delete(challengeToken);
      authFailures.delete(challenge.emailKey);

      const sessionToken = generateIdempotencyKey();
      const sessionId = `SES-${generateIdempotencyKey().slice(0, 8).toUpperCase()}`;
      const authenticatedAt = new Date().toISOString();

      const record: SessionRecord = {
        sessionToken,
        sessionId,
        employee: { ...challenge.employee },
        authenticatedAt,
      };
      sessions.set(sessionToken, record);

      db.loginEvents.unshift({
        event_id: `EVT-${String(nextEvtSeq++).padStart(4, '0')}`,
        event_time: authenticatedAt,
        actor_type: 'employee',
        actor_id: challenge.employee.employee_id,
        channel: 'desktop',
        success: true,
        reason: null,
        client_ip: '10.24.12.15',
      });

      return {
        sessionToken,
        sessionId,
        employee: { ...challenge.employee },
        authenticatedAt,
      };
    },

    async verifyReauth(sessionToken: string, password: string): Promise<{ ok: true }> {
      const session = requireSession(sessionToken);
      const expectedPwd = passwords.get(session.employee.email.toLowerCase());
      if (!expectedPwd || password !== expectedPwd) {
        throw new ApiError('Authentication failed. Verify your password.', 401, 'AUTH_FAILED');
      }
      return { ok: true };
    },

    async logout(sessionToken: string): Promise<void> {
      sessions.delete(sessionToken);
    },

    async changePassword(
      sessionToken: string,
      currentPassword: string,
      newPassword: string
    ): Promise<{ ok: true }> {
      const session = requireSession(sessionToken);
      const emailKey = session.employee.email.toLowerCase();
      const expectedPwd = passwords.get(emailKey);
      if (!expectedPwd || currentPassword !== expectedPwd) {
        throw new ApiError('Current password verification failed.', 400, 'INVALID_PASSWORD');
      }
      passwords.set(emailKey, newPassword);
      appendAuditLog({
        actor_type: 'employee',
        actor_id: session.employee.employee_id,
        db_user: 'auth_service',
        action: 'UPDATE',
        table_name: 'employees',
        record_id: session.employee.employee_id,
        old_data: { credential_updated: false },
        new_data: { credential_updated: true, secret: '[STRIPPED_BY_BACKEND]' },
      });
      return { ok: true };
    },

    async getDashboardSummary(sessionToken: string): Promise<DashboardSummaryResponse> {
      const session = requirePermission(sessionToken, 'view_dashboard');
      const role = session.employee.job_role;
      const windowStartMs = LAB_REFERENCE_NOW_MS - 24 * 3_600_000;

      const recentTx = db.transactions.filter((t) => Date.parse(t.created_at) >= windowStartMs);
      const recentFailedLogins = db.loginEvents.filter(
        (e) => !e.success && Date.parse(e.event_time) >= windowStartMs
      );

      // Hourly buckets across last 24h (00:00..23:00 relative labels)
      const txBuckets: Array<{ hour: string; count: number }> = [];
      const loginBuckets: Array<{ hour: string; mobile: number; desktop: number }> = [];

      for (let h = 23; h >= 0; h--) {
        const bucketEnd = LAB_REFERENCE_NOW_MS - h * 3_600_000;
        const bucketStart = bucketEnd - 3_600_000;
        const date = new Date(bucketEnd);
        const hourLabel = `${String(date.getUTCHours()).padStart(2, '0')}:00`;

        const txCount = db.transactions.filter((t) => {
          const ts = Date.parse(t.created_at);
          return ts >= bucketStart && ts < bucketEnd;
        }).length;
        txBuckets.push({ hour: hourLabel, count: txCount });

        let mobile = 0;
        let desktop = 0;
        for (const evt of db.loginEvents) {
          if (evt.success) continue;
          const ts = Date.parse(evt.event_time);
          if (ts >= bucketStart && ts < bucketEnd) {
            if (evt.channel === 'mobile') mobile += 1;
            else desktop += 1;
          }
        }
        loginBuckets.push({ hour: hourLabel, mobile, desktop });
      }

      const brokenCount = computeBrokenRows().length;
      const anchorMismatchCount = db.ledgerAnchors.filter(
        (a) => a.verification === 'mismatch'
      ).length;
      const integrityProblems = brokenCount + anchorMismatchCount;

      const canSeeSecurity = role === 'manager' || role === 'auditor';
      const canSeeTransactions = role !== 'customer_service';

      return {
        totalCustomers: role === 'auditor' ? 0 : db.customers.length,
        activeAccounts: db.accounts.filter((a) => a.status === 'active').length,
        transactionsToday: canSeeTransactions ? recentTx.length : 0,
        failedLogins24h: canSeeSecurity ? recentFailedLogins.length : 0,
        integrityHealthy: integrityProblems === 0,
        integrityProblems,
        transactionsPerHour: canSeeTransactions ? txBuckets : [],
        failedLoginsPerHour: canSeeSecurity ? loginBuckets : [],
        latestOpenAlerts: canSeeSecurity
          ? db.alerts.filter((a) => a.status === 'open').slice(0, 5)
          : [],
      };
    },

    async getCustomers(
      sessionToken: string,
      query: CustomersQuery
    ): Promise<PaginatedResult<CustomerListItem>> {
      requirePermission(sessionToken, 'search_customers');

      const q = (query.q ?? '').trim().toLowerCase();
      const status = query.status ?? 'all';
      const page = Math.max(1, query.page ?? 1);
      const pageSize = Math.max(1, query.pageSize ?? 10);

      const accountsByCustomer = new Map<string, Account[]>();
      for (const acc of db.accounts) {
        const list = accountsByCustomer.get(acc.customer_id) ?? [];
        list.push(acc);
        accountsByCustomer.set(acc.customer_id, list);
      }

      const filtered = db.customers.filter((cust) => {
        if (status !== 'all' && cust.status !== status) return false;
        if (!q) return true;
        const custAccounts = accountsByCustomer.get(cust.customer_id) ?? [];
        const fullName = `${cust.first_name} ${cust.last_name}`.toLowerCase();
        const matchesCustomer =
          cust.customer_id.toLowerCase().includes(q) ||
          fullName.includes(q) ||
          cust.email.toLowerCase().includes(q);
        const matchesAccount = custAccounts.some(
          (a) =>
            a.account_number.toLowerCase().includes(q) ||
            a.account_id.toLowerCase().includes(q)
        );
        return matchesCustomer || matchesAccount;
      });

      const start = (page - 1) * pageSize;
      const slice = filtered.slice(start, start + pageSize);

      const items: CustomerListItem[] = slice.map((cust) => {
        const custAccounts = accountsByCustomer.get(cust.customer_id) ?? [];
        return {
          ...cust,
          account_count: custAccounts.length,
          primary_account_masked: custAccounts[0]
            ? maskAccountNumber(custAccounts[0].account_number)
            : null,
        };
      });

      return {
        items,
        total: filtered.length,
        page,
        pageSize,
      };
    },

    async getCustomerDetail(
      sessionToken: string,
      customerId: string
    ): Promise<CustomerDetailResponse> {
      const session = requirePermission(sessionToken, 'view_customer_profile');
      const customer = db.customers.find((c) => c.customer_id === customerId);
      const pii = db.customerPii.find((p) => p.customer_id === customerId);

      if (!customer || !pii) {
        throw new ApiError('Customer record not found.', 404, 'NOT_FOUND');
      }

      const canSeeBalances = hasPermission(session.employee.job_role, 'view_account_balances');
      const accounts = db.accounts
        .filter((a) => a.customer_id === customerId)
        .map((a) => ({
          ...a,
          balance: canSeeBalances ? a.balance : 0,
        }));

      return {
        customer: { ...customer },
        pii: { ...pii },
        accounts,
      };
    },

    async revealCustomerPii(
      sessionToken: string,
      customerId: string,
      payload: RevealPiiRequest
    ): Promise<RevealPiiResponse> {
      const perm: Permission =
        payload.field === 'national_id' ? 'reveal_pii_national_id' : 'reveal_pii_address';
      const session = requirePermission(sessionToken, perm);

      const secret = db.vaultSecrets[customerId];
      if (!secret) {
        throw new ApiError('Customer record not found.', 404, 'NOT_FOUND');
      }
      const trimmedReason = payload.reason.trim();
      if (trimmedReason.length < 10) {
        throw new ApiError('A valid business reason is required.', 400, 'INVALID_REASON');
      }

      const audit = appendAuditLog({
        actor_type: 'employee',
        actor_id: session.employee.employee_id,
        db_user: 'app_manager',
        action: 'INSERT',
        table_name: 'customer_pii',
        record_id: customerId,
        old_data: null,
        new_data: {
          revealed_field: payload.field,
          reason_recorded: true,
          justification: trimmedReason,
          value: '[REDACTED_IN_AUDIT_LOG]',
        },
      });

      return {
        customer_id: customerId,
        field: payload.field,
        value: payload.field === 'national_id' ? secret.nationalIdReveal : secret.addressReveal,
        expiresInSeconds: 15,
        auditLogId: audit.log_id,
      };
    },

    async getAccountDirectory(sessionToken: string) {
      const session = requirePermission(sessionToken, 'view_customer_profile');
      const canSeeBalances = hasPermission(session.employee.job_role, 'view_account_balances');
      const customerMap = new Map(db.customers.map((c) => [c.customer_id, c]));

      return db.accounts.map((acc) => {
        const cust = customerMap.get(acc.customer_id);
        return {
          account_id: acc.account_id,
          account_number_masked: maskAccountNumber(acc.account_number),
          account_type: acc.account_type,
          status: acc.status,
          balance: canSeeBalances ? acc.balance : null,
          customer_name: cust ? `${cust.first_name} ${cust.last_name}` : acc.customer_id,
        };
      });
    },

    async getAccountTransactions(
      sessionToken: string,
      accountId: string,
      filters: TransactionsFilters
    ): Promise<AccountTransactionsResponse> {
      const session = requirePermission(sessionToken, 'view_customer_profile');
      const account = db.accounts.find((a) => a.account_id === accountId);
      if (!account) {
        throw new ApiError('Account record not found.', 404, 'NOT_FOUND');
      }
      const customer = db.customers.find((c) => c.customer_id === account.customer_id);
      if (!customer) {
        throw new ApiError('Customer record not found.', 404, 'NOT_FOUND');
      }

      const canSeeBalances = hasPermission(session.employee.job_role, 'view_account_balances');
      const canSeeAmounts = hasPermission(session.employee.job_role, 'view_transaction_amounts');

      const filtered = db.transactions
        .filter((tx) => tx.account_id === accountId)
        .filter((tx) => {
          if (filters.txType && filters.txType !== 'all' && tx.tx_type !== filters.txType) {
            return false;
          }
          if (filters.status && filters.status !== 'all' && tx.status !== filters.status) {
            return false;
          }
          if (filters.dateFrom) {
            const fromMs = Date.parse(`${filters.dateFrom}T00:00:00.000Z`);
            if (Date.parse(tx.created_at) < fromMs) return false;
          }
          if (filters.dateTo) {
            const toMs = Date.parse(`${filters.dateTo}T23:59:59.999Z`);
            if (Date.parse(tx.created_at) > toMs) return false;
          }
          if (canSeeAmounts) {
            if (filters.amountMin !== undefined && tx.amount < filters.amountMin) return false;
            if (filters.amountMax !== undefined && tx.amount > filters.amountMax) return false;
          }
          return true;
        })
        .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
        .map((tx) => ({
          ...tx,
          amount: canSeeAmounts ? tx.amount : 0,
          balance_after: canSeeBalances ? tx.balance_after : 0,
        }));

      const employeeNames: Record<string, string> = {};
      for (const emp of db.employees) {
        employeeNames[emp.employee_id] = emp.full_name;
      }

      const counterpartMasked: Record<string, string> = {};
      for (const acc of db.accounts) {
        counterpartMasked[acc.account_id] = maskAccountNumber(acc.account_number);
      }

      return {
        account: {
          ...account,
          balance: canSeeBalances ? account.balance : 0,
        },
        customer: {
          customer_id: customer.customer_id,
          first_name: customer.first_name,
          last_name: customer.last_name,
          status: customer.status,
        },
        transactions: filtered,
        employeeNames,
        counterpartMasked,
      };
    },

    async transfer(
      sessionToken: string,
      payload: { from_account: number; to_account: number; amount: number; idempotency_key: string }
    ) {
      requirePermission(sessionToken, 'create_transaction');
      return {
        status: 'completed',
        from_account: payload.from_account,
        to_account: payload.to_account,
        amount: payload.amount.toFixed(2),
        idempotency_key: payload.idempotency_key,
      };
    },

    async createTransaction(
      sessionToken: string,
      payload: CreateTransactionRequest
    ): Promise<CreateTransactionResponse> {
      const session = requirePermission(sessionToken, 'create_transaction');

      // Idempotency deduplication check
      const existing = idempotencyStore.get(payload.idempotency_key);
      if (existing) {
        return {
          ...existing,
          deduplicated: true,
        };
      }

      const account = db.accounts.find((a) => a.account_id === payload.account_id);
      if (!account) {
        throw new ApiError('Target account not found.', 404, 'NOT_FOUND');
      }

      if (account.status === 'frozen' || account.status === 'closed') {
        throw new ApiError(
          `Transaction rejected: account is currently ${account.status}.`,
          422,
          'ACCOUNT_NOT_ACTIVE'
        );
      }

      if (!Number.isFinite(payload.amount) || payload.amount <= 0) {
        throw new ApiError('Transaction amount must be greater than zero.', 400, 'INVALID_AMOUNT');
      }

      if (payload.tx_type === 'withdrawal' && payload.amount > account.balance) {
        throw new ApiError(
          'Transaction rejected: insufficient funds available on the target account.',
          422,
          'INSUFFICIENT_FUNDS'
        );
      }

      const updatedBalance =
        payload.tx_type === 'deposit'
          ? Math.round((account.balance + payload.amount) * 100) / 100
          : Math.round((account.balance - payload.amount) * 100) / 100;

      const accountTxs = db.transactions
        .filter((t) => t.account_id === account.account_id)
        .sort((a, b) => a.chain_seq - b.chain_seq);
      const lastTx = accountTxs[accountTxs.length - 1] ?? null;
      const chainSeq = lastTx ? lastTx.chain_seq + 1 : 1;
      const prevHash = lastTx ? lastTx.row_hash : null;
      const createdAt = new Date().toISOString();

      const rowHash = computeTransactionRowHash({
        account_id: account.account_id,
        chain_seq: chainSeq,
        prev_hash: prevHash,
        tx_type: payload.tx_type,
        amount: payload.amount,
        balance_after: updatedBalance,
        created_at: createdAt,
      });

      const tx: Transaction = {
        transaction_id: `TX-${String(nextTxSeq++).padStart(6, '0')}`,
        account_id: account.account_id,
        counterpart_account_id: null,
        processed_by: session.employee.employee_id,
        idempotency_key: payload.idempotency_key,
        tx_type: payload.tx_type,
        amount: payload.amount,
        balance_after: updatedBalance,
        status: 'completed',
        created_at: createdAt,
        chain_seq: chainSeq,
        prev_hash: prevHash,
        row_hash: rowHash,
        chain_status: 'verified',
      };

      account.balance = updatedBalance;
      db.transactions.push(tx);

      appendAuditLog({
        actor_type: 'employee',
        actor_id: session.employee.employee_id,
        db_user: session.employee.job_role === 'manager' ? 'app_manager' : 'app_teller',
        action: 'INSERT',
        table_name: 'transactions',
        record_id: tx.transaction_id,
        old_data: null,
        new_data: {
          transaction_id: tx.transaction_id,
          account_id: tx.account_id,
          tx_type: tx.tx_type,
          status: tx.status,
          chain_seq: tx.chain_seq,
        },
      });

      const response: CreateTransactionResponse = {
        transaction: { ...tx },
        account: { ...account },
        deduplicated: false,
      };
      idempotencyStore.set(payload.idempotency_key, response);

      return response;
    },

    async updateAccountStatus(
      sessionToken: string,
      accountId: string,
      payload: UpdateAccountStatusRequest
    ): Promise<Account> {
      const session = requirePermission(sessionToken, 'freeze_account');
      const account = db.accounts.find((a) => a.account_id === accountId);
      if (!account) {
        throw new ApiError('Account record not found.', 404, 'NOT_FOUND');
      }
      if (account.status === 'closed') {
        throw new ApiError('Closed accounts cannot change freeze state.', 422, 'ACCOUNT_CLOSED');
      }

      const oldStatus = account.status;
      account.status = payload.status;

      appendAuditLog({
        actor_type: 'employee',
        actor_id: session.employee.employee_id,
        db_user: 'app_manager',
        action: 'UPDATE',
        table_name: 'accounts',
        record_id: account.account_id,
        old_data: { status: oldStatus },
        new_data: { status: payload.status, reason: payload.reason.trim() },
      });

      return { ...account };
    },

    async recordCsvExport(
      sessionToken: string,
      accountId: string,
      rowCount: number
    ): Promise<void> {
      const session = requirePermission(sessionToken, 'export_transactions_csv');
      appendAuditLog({
        actor_type: 'employee',
        actor_id: session.employee.employee_id,
        db_user: 'app_manager',
        action: 'INSERT',
        table_name: 'csv_exports',
        record_id: accountId,
        old_data: null,
        new_data: { account_id: accountId, exported_rows: rowCount },
      });
    },

    async getLoginEvents(
      sessionToken: string,
      query: LoginEventsQuery
    ): Promise<LoginEventsResponse> {
      requirePermission(sessionToken, 'view_monitoring');
      const { burstIps, burstActors } = detectBursts(db.loginEvents);
      const ipQuery = (query.ip ?? '').trim().toLowerCase();

      const events = db.loginEvents.filter((evt) => {
        if (query.channel && query.channel !== 'all' && evt.channel !== query.channel) {
          return false;
        }
        if (query.outcome && query.outcome !== 'all') {
          if (query.outcome === 'success' && !evt.success) return false;
          if (query.outcome === 'failure' && evt.success) return false;
        }
        if (query.actorType && query.actorType !== 'all' && evt.actor_type !== query.actorType) {
          return false;
        }
        if (ipQuery && !evt.client_ip.toLowerCase().includes(ipQuery)) {
          return false;
        }
        return true;
      });

      return {
        events,
        burstIps,
        burstActors,
      };
    },

    async getAuditLogs(sessionToken: string, query: AuditLogsQuery): Promise<AuditLog[]> {
      requirePermission(sessionToken, 'view_monitoring');
      const search = (query.search ?? '').trim().toLowerCase();
      const tableFilter = (query.tableName ?? 'all').toLowerCase();

      return db.auditLogs.filter((log) => {
        if (query.action && query.action !== 'all' && log.action !== query.action) return false;
        if (tableFilter !== 'all' && log.table_name.toLowerCase() !== tableFilter) return false;
        if (query.actorType && query.actorType !== 'all' && log.actor_type !== query.actorType) {
          return false;
        }
        if (search) {
          const matchesRecord = log.record_id.toLowerCase().includes(search);
          const matchesActor = (log.actor_id ?? '').toLowerCase().includes(search);
          const matchesLogId = log.log_id.toLowerCase().includes(search);
          if (!matchesRecord && !matchesActor && !matchesLogId) return false;
        }
        return true;
      });
    },

    async getAlerts(sessionToken: string, query: AlertsQuery): Promise<Alert[]> {
      requirePermission(sessionToken, 'view_monitoring');
      return db.alerts.filter((alert) => {
        if (query.severity && query.severity !== 'all' && alert.severity !== query.severity) {
          return false;
        }
        if (query.status && query.status !== 'all' && alert.status !== query.status) {
          return false;
        }
        return true;
      });
    },

    async updateAlertStatus(
      sessionToken: string,
      alertId: string,
      status: Exclude<AlertStatus, 'open'>
    ): Promise<Alert> {
      const session = requirePermission(sessionToken, 'manage_alerts');
      const alert = db.alerts.find((a) => a.alert_id === alertId);
      if (!alert) {
        throw new ApiError('Alert record not found.', 404, 'NOT_FOUND');
      }

      const prevStatus = alert.status;
      alert.status = status;

      appendAuditLog({
        actor_type: 'employee',
        actor_id: session.employee.employee_id,
        db_user: 'audit_service',
        action: 'UPDATE',
        table_name: 'alerts',
        record_id: alert.alert_id,
        old_data: { status: prevStatus },
        new_data: { status },
      });

      return { ...alert };
    },

    async getIntegrityStatus(sessionToken: string): Promise<IntegrityStatusResponse> {
      requirePermission(sessionToken, 'view_ledger_integrity');
      return buildIntegrityStatus();
    },

    async runChainCheck(sessionToken: string): Promise<IntegrityStatusResponse> {
      const session = requirePermission(sessionToken, 'run_integrity_checks');
      lastChainCheckAt = new Date().toISOString();
      const status = buildIntegrityStatus();

      appendAuditLog({
        actor_type: 'employee',
        actor_id: session.employee.employee_id,
        db_user: 'audit_service',
        action: 'INSERT',
        table_name: 'integrity_checks',
        record_id: `CHK-${Date.now()}`,
        old_data: null,
        new_data: {
          scope: 'level_1_hash_chain',
          problems: status.problemCount,
          rows_checked: status.totalTransactionsChecked,
        },
      });

      return status;
    },

    async verifyAnchors(sessionToken: string): Promise<IntegrityStatusResponse> {
      const session = requirePermission(sessionToken, 'run_integrity_checks');
      const anchor = db.ledgerAnchors.find((a) => a.anchor_id === 'ANC-0005');
      if (anchor) {
        anchor.verification = tamperBackup ? 'mismatch' : 'match';
      }

      appendAuditLog({
        actor_type: 'employee',
        actor_id: session.employee.employee_id,
        db_user: 'audit_service',
        action: 'INSERT',
        table_name: 'ledger_anchors',
        record_id: 'BATCH-VERIFY',
        old_data: null,
        new_data: {
          scope: 'level_2_merkle_anchors',
          mismatches: db.ledgerAnchors.filter((a) => a.verification === 'mismatch').length,
        },
      });

      return buildIntegrityStatus();
    },

    async logUnauthorizedAccess(sessionToken: string, routePath: string): Promise<void> {
      const session = requireSession(sessionToken);
      appendAuditLog({
        actor_type: 'employee',
        actor_id: session.employee.employee_id,
        db_user: 'app_rbac',
        action: 'INSERT',
        table_name: 'authorization_denials',
        record_id: routePath,
        old_data: null,
        new_data: {
          denied_route: routePath,
          role: session.employee.job_role,
          http_status: 403,
        },
      });
    },
  };

  const labDemoControls: MockLabDemoControls = {
    isTamperingSimulated(): boolean {
      return tamperBackup !== null;
    },

    setSimulateTampering(enabled: boolean): IntegrityStatusResponse {
      if (enabled && !tamperBackup) {
        const txIndex = db.transactions.findIndex((t) => t.transaction_id === 'TX-000390');
        const anchorIndex = db.ledgerAnchors.findIndex((a) => a.anchor_id === 'ANC-0005');
        if (txIndex >= 0 && anchorIndex >= 0) {
          const originalTx = { ...db.transactions[txIndex] };
          const originalAnchorVerification = db.ledgerAnchors[anchorIndex].verification;
          const injectedAlertId = `ALT-${String(nextAlertSeq++).padStart(4, '0')}`;

          tamperBackup = {
            txIndex,
            originalTx,
            anchorIndex,
            originalAnchorVerification,
            injectedAlertId,
          };

          db.transactions[txIndex] = {
            ...originalTx,
            amount: originalTx.amount + 250000,
            chain_status: 'broken',
          };

          db.ledgerAnchors[anchorIndex] = {
            ...db.ledgerAnchors[anchorIndex],
            verification: 'mismatch',
          };

          db.alerts.unshift({
            alert_id: injectedAlertId,
            created_at: new Date().toISOString(),
            rule: 'Ledger verification failed',
            severity: 'critical',
            status: 'open',
            related_ids: [originalTx.transaction_id, 'ANC-0005', 'LAB-TAMPER-DEMO'],
          });

          lastChainCheckAt = new Date().toISOString();
        }
      } else if (!enabled && tamperBackup) {
        const backup = tamperBackup;
        db.transactions[backup.txIndex] = { ...backup.originalTx };
        db.ledgerAnchors[backup.anchorIndex] = {
          ...db.ledgerAnchors[backup.anchorIndex],
          verification: backup.originalAnchorVerification,
        };
        const alertIdx = db.alerts.findIndex((a) => a.alert_id === backup.injectedAlertId);
        if (alertIdx >= 0) {
          db.alerts.splice(alertIdx, 1);
        }
        tamperBackup = null;
        lastChainCheckAt = new Date().toISOString();
      }

      return buildIntegrityStatus();
    },
  };

  return { api, labDemoControls };
}
