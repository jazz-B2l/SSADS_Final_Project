export type JobRole = 'customer_service' | 'teller' | 'manager' | 'auditor';

export type CustomerStatus = 'active' | 'suspended' | 'closed';
export type AccountType = 'checking' | 'savings';
export type AccountStatus = 'active' | 'frozen' | 'closed';
export type TransactionType = 'deposit' | 'withdrawal' | 'transfer_in' | 'transfer_out';
export type TransactionStatus = 'completed' | 'failed';
export type ChainStatus = 'verified' | 'unverified' | 'broken';
export type LoginActorType = 'customer' | 'employee';
export type AuditActorType = 'customer' | 'employee' | 'system';
export type LoginChannel = 'mobile' | 'desktop';
export type AuditAction = 'INSERT' | 'UPDATE' | 'DELETE';
export type AlertSeverity = 'low' | 'medium' | 'high' | 'critical';
export type AlertStatus = 'open' | 'acknowledged' | 'resolved';
export type AnchorSource = 'transactions' | 'audit_logs';
export type AnchorStatus = 'pending' | 'anchored' | 'failed';
export type AnchorVerification = 'match' | 'mismatch' | 'not_checked';

export interface Customer {
  customer_id: string;
  first_name: string;
  last_name: string;
  email: string;
  phone: string;
  status: CustomerStatus;
  created_at: string;
}

export interface CustomerPII {
  customer_id: string;
  national_id_masked: string;
  date_of_birth_hidden: string;
  address_hidden: string;
}

export interface Account {
  account_id: string;
  customer_id: string;
  account_number: string;
  account_type: AccountType;
  currency: 'DZD';
  balance: number;
  status: AccountStatus;
  opened_at: string;
}

export interface Transaction {
  transaction_id: string;
  account_id: string;
  counterpart_account_id: string | null;
  processed_by: string | null;
  idempotency_key: string;
  tx_type: TransactionType;
  amount: number;
  balance_after: number;
  status: TransactionStatus;
  created_at: string;
  chain_seq: number;
  prev_hash: string | null;
  row_hash: string;
  chain_status: ChainStatus;
}

export interface Employee {
  employee_id: string;
  full_name: string;
  email: string;
  job_role: JobRole;
  department: string;
  is_active: boolean;
}

export interface LoginEvent {
  event_id: string;
  event_time: string;
  actor_type: LoginActorType;
  actor_id: string | null;
  channel: LoginChannel;
  success: boolean;
  reason: string | null;
  client_ip: string;
}

export interface AuditLog {
  log_id: string;
  event_time: string;
  actor_type: AuditActorType;
  actor_id: string | null;
  db_user: string;
  client_ip: string;
  action: AuditAction;
  table_name: string;
  record_id: string;
  old_data: Record<string, unknown> | null;
  new_data: Record<string, unknown> | null;
}

export interface Alert {
  alert_id: string;
  created_at: string;
  rule: string;
  severity: AlertSeverity;
  status: AlertStatus;
  related_ids: string[];
}

export interface LedgerAnchor {
  anchor_id: string;
  source: AnchorSource;
  first_id: string;
  last_id: string;
  row_count: number;
  merkle_root: string;
  chain_tx_id: string | null;
  block_number: number | null;
  status: AnchorStatus;
  created_at: string;
  anchored_at: string | null;
  verification: AnchorVerification;
}

export interface AuthChallengeResponse {
  challengeToken: string;
  requiresMfa: true;
  expiresAt: string;
}

export interface AuthSessionResponse {
  sessionToken: string;
  sessionId: string;
  employee: Employee;
  authenticatedAt: string;
}

export interface CustomerListItem extends Customer {
  account_count: number;
  primary_account_masked: string | null;
}

export interface CustomerDetailResponse {
  customer: Customer;
  pii: CustomerPII;
  accounts: Account[];
}

export type RevealablePiiField = 'national_id' | 'address';

export interface RevealPiiRequest {
  field: RevealablePiiField;
  reason: string;
}

export interface RevealPiiResponse {
  customer_id: string;
  field: RevealablePiiField;
  value: string;
  expiresInSeconds: number;
  auditLogId: string;
}

export interface CustomersQuery {
  q?: string;
  status?: CustomerStatus | 'all';
  page?: number;
  pageSize?: number;
}

export interface PaginatedResult<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface TransactionsFilters {
  dateFrom?: string;
  dateTo?: string;
  txType?: TransactionType | 'all';
  status?: TransactionStatus | 'all';
  amountMin?: number;
  amountMax?: number;
}

export interface AccountTransactionsResponse {
  account: Account;
  customer: Pick<Customer, 'customer_id' | 'first_name' | 'last_name' | 'status'>;
  transactions: Transaction[];
  employeeNames: Record<string, string>;
  counterpartMasked: Record<string, string>;
}

export interface CreateTransactionRequest {
  account_id: string;
  tx_type: 'deposit' | 'withdrawal';
  amount: number;
  idempotency_key: string;
}

export interface CreateTransactionResponse {
  transaction: Transaction;
  account: Account;
  deduplicated: boolean;
}

export interface TransferRequest {
  from_account: number;
  to_account: number;
  amount: number;
  idempotency_key: string;
}

export interface TransferResponse {
  status: string;
  from_account: number;
  to_account: number;
  amount: string;
  idempotency_key: string;
}

export interface RegisterRequest {
  email: string;
  password: string;
  full_name: string;
  role: 'customer' | 'staff';
  job_role?: JobRole;
}

export interface RegisterResponse {
  message: string;
  actor_type: string;
  actor_id: number;
  email: string;
  role: string;
  account_number?: string | null;
  totp_secret?: string | null;
  totp_uri?: string | null;
}

export interface UpdateAccountStatusRequest {
  status: 'active' | 'frozen';
  reason: string;
}

export interface LoginEventsQuery {
  channel?: LoginChannel | 'all';
  outcome?: 'success' | 'failure' | 'all';
  actorType?: LoginActorType | 'all';
  ip?: string;
}

export interface LoginEventsResponse {
  events: LoginEvent[];
  burstIps: string[];
  burstActors: string[];
}

export interface AuditLogsQuery {
  action?: AuditAction | 'all';
  tableName?: string;
  actorType?: AuditActorType | 'all';
  search?: string;
}

export interface AlertsQuery {
  severity?: AlertSeverity | 'all';
  status?: AlertStatus | 'all';
}

export interface BrokenChainRow {
  transaction_id: string;
  account_id: string;
  chain_seq: number;
  prev_hash: string | null;
  row_hash: string;
  problem: string;
}

export interface IntegrityStatusResponse {
  lastChainCheckAt: string;
  totalTransactionsChecked: number;
  problemCount: number;
  brokenRows: BrokenChainRow[];
  anchors: LedgerAnchor[];
  tamperSimulated?: boolean;
}

export interface DashboardSummaryResponse {
  totalCustomers: number;
  activeAccounts: number;
  transactionsToday: number;
  failedLogins24h: number;
  integrityHealthy: boolean;
  integrityProblems: number;
  transactionsPerHour: Array<{ hour: string; count: number }>;
  failedLoginsPerHour: Array<{ hour: string; mobile: number; desktop: number }>;
  latestOpenAlerts: Alert[];
}

export interface BankApi {
  login(email: string, password: string): Promise<AuthChallengeResponse>;
  register(payload: RegisterRequest): Promise<RegisterResponse>;
  verifyMfa(challengeToken: string, code: string): Promise<AuthSessionResponse>;
  verifyReauth(sessionToken: string, password: string): Promise<{ ok: true }>;
  logout(sessionToken: string): Promise<void>;
  changePassword(
    sessionToken: string,
    currentPassword: string,
    newPassword: string
  ): Promise<{ ok: true }>;

  getDashboardSummary(sessionToken: string): Promise<DashboardSummaryResponse>;

  getCustomers(
    sessionToken: string,
    query: CustomersQuery
  ): Promise<PaginatedResult<CustomerListItem>>;
  getCustomerDetail(sessionToken: string, customerId: string): Promise<CustomerDetailResponse>;
  revealCustomerPii(
    sessionToken: string,
    customerId: string,
    payload: RevealPiiRequest
  ): Promise<RevealPiiResponse>;

  getAccountDirectory(sessionToken: string): Promise<
    Array<{
      account_id: string;
      account_number_masked: string;
      account_type: AccountType;
      status: AccountStatus;
      balance: number | null;
      customer_name: string;
    }>
  >;
  getAccountTransactions(
    sessionToken: string,
    accountId: string,
    filters: TransactionsFilters
  ): Promise<AccountTransactionsResponse>;
  createTransaction(
    sessionToken: string,
    payload: CreateTransactionRequest
  ): Promise<CreateTransactionResponse>;
  transfer(
    sessionToken: string,
    payload: TransferRequest
  ): Promise<TransferResponse>;
  updateAccountStatus(
    sessionToken: string,
    accountId: string,
    payload: UpdateAccountStatusRequest
  ): Promise<Account>;
  recordCsvExport(sessionToken: string, accountId: string, rowCount: number): Promise<void>;

  getLoginEvents(sessionToken: string, query: LoginEventsQuery): Promise<LoginEventsResponse>;
  getAuditLogs(sessionToken: string, query: AuditLogsQuery): Promise<AuditLog[]>;
  getAlerts(sessionToken: string, query: AlertsQuery): Promise<Alert[]>;
  updateAlertStatus(
    sessionToken: string,
    alertId: string,
    status: Exclude<AlertStatus, 'open'>
  ): Promise<Alert>;

  getIntegrityStatus(sessionToken: string): Promise<IntegrityStatusResponse>;
  runChainCheck(sessionToken: string): Promise<IntegrityStatusResponse>;
  verifyAnchors(sessionToken: string): Promise<IntegrityStatusResponse>;

  logUnauthorizedAccess(sessionToken: string, routePath: string): Promise<void>;
}

export interface MockLabDemoControls {
  isTamperingSimulated(): boolean;
  setSimulateTampering(enabled: boolean): IntegrityStatusResponse;
}
