import type {
  Account,
  Alert,
  AuditLog,
  Customer,
  CustomerPII,
  Employee,
  LedgerAnchor,
  LoginEvent,
  Transaction,
  TransactionType,
} from '../types';
import { maskNationalId } from '../../utils/masking';

export const LAB_REFERENCE_NOW_MS = Date.parse('2026-11-29T18:30:00.000Z');

/**
 * Mulberry32 deterministic PRNG so seeded synthetic data never varies between runs.
 */
function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Deterministic 64-char hex digest simulation for synchronous seed & mock chain checks.
 */
export function deterministicHex64(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  let h3 = 0x243f6a88;
  let h4 = 0xb7e15162;

  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b) >>> 0;
    h3 = Math.imul(h3 ^ (c * 31), 0xc2b2ae35) >>> 0;
    h4 = Math.imul(h4 ^ (c + (i << 2)), 0x27d4eb2f) >>> 0;
  }

  const words = [
    h1,
    h2,
    h3,
    h4,
    (h1 ^ h3) >>> 0,
    (h2 ^ h4) >>> 0,
    (h1 + h4) >>> 0,
    (h2 + h3) >>> 0,
  ];

  return words.map((w) => w.toString(16).padStart(8, '0')).join('');
}

export function computeTransactionRowHash(tx: {
  account_id: string;
  chain_seq: number;
  prev_hash: string | null;
  tx_type: TransactionType;
  amount: number;
  balance_after: number;
  created_at: string;
}): string {
  const payload = [
    tx.account_id,
    tx.chain_seq,
    tx.prev_hash ?? 'GENESIS',
    tx.tx_type,
    tx.amount.toFixed(2),
    tx.balance_after.toFixed(2),
    tx.created_at,
  ].join('|');
  return deterministicHex64(payload);
}

const FIRST_NAMES = [
  'Amina',
  'Youssef',
  'Kenza',
  'Mehdi',
  'Lina',
  'Sofiane',
  'Nour',
  'Rami',
  'Ines',
  'Tarek',
  'Samira',
  'Adel',
  'Meriem',
  'Walid',
  'Sarah',
  'Bilal',
  'Rym',
  'Nabil',
  'Dounia',
  'Hicham',
];

const LAST_NAMES = [
  'Brahimi',
  'Khelifi',
  'Benali',
  'Bouchama',
  'Toumi',
  'Mebarki',
  'Cherif',
  'Saadi',
  'Belkacem',
  'Amrani',
  'Haddouche',
  'Ziani',
  'Rahmani',
  'Ferhat',
  'Ouali',
  'Mansour',
  'Djelloul',
  'Ait-Ali',
  'Bouzid',
  'Meziane',
];

const STREETS = [
  'Rue Didouche Mourad',
  'Avenue Hassiba Ben Bouali',
  'Boulevard Mohamed V',
  'Rue Larbi Ben Mhidi',
  'Avenue de l’ALN',
  'Rue des Freres Bouadou',
  'Boulevard Colonel Amirouche',
  'Cite El Mouradia',
];

const CITIES = ['Algiers 16000', 'Oran 31000', 'Constantine 25000', 'Annaba 23000', 'Blida 09000'];

export interface SeedDataset {
  employees: Employee[];
  customers: Customer[];
  customerPii: CustomerPII[];
  vaultSecrets: Record<string, { nationalIdReveal: string; addressReveal: string }>;
  accounts: Account[];
  transactions: Transaction[];
  loginEvents: LoginEvent[];
  auditLogs: AuditLog[];
  ledgerAnchors: LedgerAnchor[];
  alerts: Alert[];
}

export function createSeedDataset(): SeedDataset {
  const rng = createRng(20261129);

  // 12 employees across the 4 roles
  const employees: Employee[] = [
    {
      employee_id: 'EMP-001',
      full_name: 'Nadia Mansouri',
      email: 'cs@synthbank.local',
      job_role: 'customer_service',
      department: 'Client Support Operations',
      is_active: true,
    },
    {
      employee_id: 'EMP-002',
      full_name: 'Yacine Haddad',
      email: 'teller@synthbank.local',
      job_role: 'teller',
      department: 'Retail Teller Desk',
      is_active: true,
    },
    {
      employee_id: 'EMP-003',
      full_name: 'Salima Benali',
      email: 'manager@synthbank.local',
      job_role: 'manager',
      department: 'Algiers Central Branch',
      is_active: true,
    },
    {
      employee_id: 'EMP-004',
      full_name: 'Karim Zerhouni',
      email: 'auditor@synthbank.local',
      job_role: 'auditor',
      department: 'Cybersecurity & Internal Audit',
      is_active: true,
    },
    {
      employee_id: 'EMP-005',
      full_name: 'Imane Boudiaf',
      email: 'imane.boudiaf@synthbank.local',
      job_role: 'customer_service',
      department: 'Client Support Operations',
      is_active: true,
    },
    {
      employee_id: 'EMP-006',
      full_name: 'Farid Mokhtari',
      email: 'farid.mokhtari@synthbank.local',
      job_role: 'teller',
      department: 'Retail Teller Desk',
      is_active: true,
    },
    {
      employee_id: 'EMP-007',
      full_name: 'Houda Kaci',
      email: 'houda.kaci@synthbank.local',
      job_role: 'teller',
      department: 'Corporate Counter',
      is_active: true,
    },
    {
      employee_id: 'EMP-008',
      full_name: 'Mourad Taleb',
      email: 'mourad.taleb@synthbank.local',
      job_role: 'manager',
      department: 'Oran Regional Branch',
      is_active: true,
    },
    {
      employee_id: 'EMP-009',
      full_name: 'Sonia Hamdi',
      email: 'sonia.hamdi@synthbank.local',
      job_role: 'auditor',
      department: 'Cybersecurity & Internal Audit',
      is_active: true,
    },
    {
      employee_id: 'EMP-010',
      full_name: 'Rachid Bensaid',
      email: 'rachid.bensaid@synthbank.local',
      job_role: 'customer_service',
      department: 'Digital Onboarding Support',
      is_active: true,
    },
    {
      employee_id: 'EMP-011',
      full_name: 'Leila Charef',
      email: 'leila.charef@synthbank.local',
      job_role: 'manager',
      department: 'Constantine Regional Branch',
      is_active: true,
    },
    {
      employee_id: 'EMP-012',
      full_name: 'Omar Guendouz',
      email: 'omar.guendouz@synthbank.local',
      job_role: 'auditor',
      department: 'Ledger Compliance Unit',
      is_active: false,
    },
  ];

  // 40 synthetic customers
  const customers: Customer[] = [];
  const customerPii: CustomerPII[] = [];
  const vaultSecrets: Record<string, { nationalIdReveal: string; addressReveal: string }> = {};

  for (let i = 1; i <= 40; i++) {
    const customerId = `CUST-${String(i).padStart(4, '0')}`;
    const first = FIRST_NAMES[(i - 1) % FIRST_NAMES.length];
    const last = LAST_NAMES[((i - 1) * 3) % LAST_NAMES.length];
    const status = i <= 34 ? 'active' : i <= 38 ? 'suspended' : 'closed';
    const createdMs = LAB_REFERENCE_NOW_MS - (400 - i * 7) * 86_400_000;
    const slug = `${first.toLowerCase()}.${last.toLowerCase().replace(/[^a-z]/g, '')}${i}`;

    customers.push({
      customer_id: customerId,
      first_name: first,
      last_name: last,
      email: `${slug}@synthmail.test`,
      phone: `+213 55${i % 10} ${String(10 + ((i * 7) % 89)).padStart(2, '0')} ${String(10 + ((i * 13) % 89)).padStart(2, '0')} ${String(10 + ((i * 19) % 89)).padStart(2, '0')}`,
      status,
      created_at: new Date(createdMs).toISOString(),
    });

    const nidLast4 = String(1000 + ((i * 317) % 8999));
    const nidMid4 = String(2000 + ((i * 491) % 7999));
    const streetNo = 4 + ((i * 11) % 140);
    const street = STREETS[i % STREETS.length];
    const city = CITIES[i % CITIES.length];

    customerPii.push({
      customer_id: customerId,
      national_id_masked: maskNationalId(`SYNTH${nidMid4}${nidLast4}`),
      date_of_birth_hidden: 'Hidden per policy',
      address_hidden: 'Hidden — authorization required',
    });

    vaultSecrets[customerId] = {
      nationalIdReveal: `SYNTH-ID-${nidMid4}-${nidLast4}`,
      addressReveal: `${streetNo} ${street}, ${city} (Synthetic)`,
    };
  }

  // 60 accounts across 40 customers
  const accounts: Account[] = [];
  for (let i = 1; i <= 60; i++) {
    const accountId = `ACC-${String(i).padStart(4, '0')}`;
    const customerIdx = i <= 40 ? i : ((i - 41) * 2 + 1);
    const customerId = `CUST-${String(customerIdx).padStart(4, '0')}`;
    const accountType = i % 3 === 0 ? 'savings' : 'checking';
    const status = i === 4 || i === 12 || i === 25 || i === 37 || i === 48
      ? 'frozen'
      : i === 55 || i === 58 || i === 60
        ? 'closed'
        : 'active';
    const openedMs = LAB_REFERENCE_NOW_MS - (320 - i * 4) * 86_400_000;
    const acctDigits = String(100000000000 + i * 7919).padStart(14, '0');

    accounts.push({
      account_id: accountId,
      customer_id: customerId,
      account_number: `DZ580010${acctDigits}`,
      account_type: accountType,
      currency: 'DZD',
      balance: Math.round((45000 + rng() * 1_850_000) * 100) / 100,
      status,
      opened_at: new Date(openedMs).toISOString(),
    });
  }

  // 400 transactions distributed across the 60 accounts with valid per-account hash chains
  const transactions: Transaction[] = [];
  const tellerAndManagerIds = employees
    .filter((e) => e.job_role === 'teller' || e.job_role === 'manager')
    .map((e) => e.employee_id);

  // Allocate ~6-7 transactions per account summing to exactly 400
  const perAccountCounts: number[] = accounts.map((_, idx) => (idx < 40 ? 7 : 6));
  // 40*7 + 20*6 = 280 + 120 = 400 exact!
  let globalTxIdx = 1;

  for (let aIdx = 0; aIdx < accounts.length; aIdx++) {
    const account = accounts[aIdx];
    const txCount = perAccountCounts[aIdx];
    let runningBalance = Math.round((120000 + rng() * 300000) * 100) / 100;
    let prevHash: string | null = null;

    for (let seq = 1; seq <= txCount; seq++) {
      const txId = `TX-${String(globalTxIdx).padStart(6, '0')}`;
      const isRecent24h = globalTxIdx > 364; // last 36 transactions occurred within the last 24h
      const offsetMs = isRecent24h
        ? ((400 - globalTxIdx) * 34 + Math.floor(rng() * 18)) * 60_000
        : ((400 - globalTxIdx) * 4 + 26) * 3_600_000;

      const createdAt = new Date(LAB_REFERENCE_NOW_MS - offsetMs).toISOString();

      const roll = rng();
      const txType: TransactionType =
        seq === 1
          ? 'deposit'
          : roll < 0.34
            ? 'deposit'
            : roll < 0.65
              ? 'withdrawal'
              : roll < 0.83
                ? 'transfer_in'
                : 'transfer_out';

      const rawAmount = Math.round((1500 + rng() * 95000) * 100) / 100;
      let status: 'completed' | 'failed' = 'completed';

      if ((txType === 'withdrawal' || txType === 'transfer_out') && rawAmount > runningBalance) {
        status = 'failed';
      } else if (globalTxIdx % 57 === 0 && (txType === 'withdrawal' || txType === 'transfer_out')) {
        status = 'failed';
      }

      if (status === 'completed') {
        if (txType === 'deposit' || txType === 'transfer_in') {
          runningBalance = Math.round((runningBalance + rawAmount) * 100) / 100;
        } else {
          runningBalance = Math.round((runningBalance - rawAmount) * 100) / 100;
        }
      }

      const counterpartIdx = (aIdx + 7 + seq) % accounts.length;
      const counterpartId =
        txType === 'transfer_in' || txType === 'transfer_out'
          ? accounts[counterpartIdx === aIdx ? (aIdx + 1) % accounts.length : counterpartIdx].account_id
          : null;

      const processedBy =
        txType === 'transfer_in' || txType === 'transfer_out' || rng() < 0.28
          ? null
          : tellerAndManagerIds[(globalTxIdx + seq) % tellerAndManagerIds.length];

      const idempotencyHex = deterministicHex64(`idem|${txId}|${account.account_id}`);
      const idempotencyKey = `${idempotencyHex.slice(0, 8)}-${idempotencyHex.slice(8, 12)}-4${idempotencyHex.slice(13, 16)}-a${idempotencyHex.slice(17, 20)}-${idempotencyHex.slice(20, 32)}`;

      const rowHash = computeTransactionRowHash({
        account_id: account.account_id,
        chain_seq: seq,
        prev_hash: prevHash,
        tx_type: txType,
        amount: rawAmount,
        balance_after: runningBalance,
        created_at: createdAt,
      });

      transactions.push({
        transaction_id: txId,
        account_id: account.account_id,
        counterpart_account_id: counterpartId,
        processed_by: processedBy,
        idempotency_key: idempotencyKey,
        tx_type: txType,
        amount: rawAmount,
        balance_after: runningBalance,
        status,
        created_at: createdAt,
        chain_seq: seq,
        prev_hash: prevHash,
        row_hash: rowHash,
        chain_status: globalTxIdx > 395 ? 'unverified' : 'verified',
      });

      prevHash = rowHash;
      globalTxIdx += 1;
    }

    // Align final account balance with its ledger chain tip
    account.balance = runningBalance;
  }

  // 300 login events including 1 clear brute-force burst (10 failures in 4 mins from 198.51.100.77)
  const loginEvents: LoginEvent[] = [];
  const benignIps = ['10.24.12.18', '10.24.12.22', '10.24.14.9', '172.16.8.41', '192.0.2.15', '192.0.2.84'];

  for (let i = 1; i <= 290; i++) {
    const minutesAgo = Math.floor(((290 - i) / 290) * 23 * 60 + rng() * 35);
    const eventTime = new Date(LAB_REFERENCE_NOW_MS - minutesAgo * 60_000).toISOString();
    const actorType = i % 3 === 0 ? 'employee' : 'customer';
    const actorId =
      actorType === 'employee'
        ? employees[i % employees.length].employee_id
        : customers[i % customers.length].customer_id;
    const channel = actorType === 'employee' ? 'desktop' : i % 4 === 0 ? 'desktop' : 'mobile';
    const success = i % 7 !== 0;
    const reason = success
      ? null
      : i % 14 === 0
        ? 'MFA token mismatch'
        : 'Invalid credentials';

    loginEvents.push({
      event_id: `EVT-${String(i).padStart(4, '0')}`,
      event_time: eventTime,
      actor_type: actorType,
      actor_id: actorId,
      channel,
      success,
      reason,
      client_ip:
        channel === 'desktop' && actorType === 'employee'
          ? benignIps[i % 4]
          : benignIps[4 + (i % 2)],
    });
  }

  // 10-event brute-force burst (EVT-0291 .. EVT-0300) targeting EMP-003 from 198.51.100.77 within 4 minutes
  for (let b = 1; b <= 10; b++) {
    const eventTime = new Date(LAB_REFERENCE_NOW_MS - (25 * 60_000 - b * 22_000)).toISOString();
    loginEvents.push({
      event_id: `EVT-${String(290 + b).padStart(4, '0')}`,
      event_time: eventTime,
      actor_type: 'employee',
      actor_id: 'EMP-003',
      channel: b <= 6 ? 'desktop' : 'mobile',
      success: false,
      reason: 'Invalid credentials',
      client_ip: '198.51.100.77',
    });
  }

  // Sort login events newest first
  loginEvents.sort((a, b) => Date.parse(b.event_time) - Date.parse(a.event_time));

  // 200 audit logs (secrets already stripped at database/API boundary)
  const auditLogs: AuditLog[] = [];
  const auditTables = ['transactions', 'accounts', 'customers', 'customer_pii', 'ledger_anchors'];
  const dbUsers = ['app_teller', 'app_manager', 'app_cs', 'ledger_worker', 'audit_service'];

  for (let i = 1; i <= 200; i++) {
    const minutesAgo = (200 - i) * 14;
    const eventTime = new Date(LAB_REFERENCE_NOW_MS - minutesAgo * 60_000).toISOString();
    const tableName = auditTables[i % auditTables.length];
    const action = i % 5 === 0 ? 'UPDATE' : i % 19 === 0 ? 'DELETE' : 'INSERT';
    const actorType = i % 9 === 0 ? 'system' : 'employee';
    const actorId = actorType === 'system' ? null : employees[i % 10].employee_id;
    const dbUser = actorType === 'system' ? 'ledger_worker' : dbUsers[i % 3];

    let recordId = `REC-${i}`;
    let oldData: Record<string, unknown> | null = null;
    let newData: Record<string, unknown> | null = null;

    if (tableName === 'transactions') {
      const tx = transactions[(i * 2) % transactions.length];
      recordId = tx.transaction_id;
      oldData = null;
      newData = {
        transaction_id: tx.transaction_id,
        account_id: tx.account_id,
        tx_type: tx.tx_type,
        status: tx.status,
        chain_seq: tx.chain_seq,
        redacted_credentials: '[STRIPPED_BY_BACKEND]',
      };
    } else if (tableName === 'accounts') {
      const acc = accounts[i % accounts.length];
      recordId = acc.account_id;
      oldData = { status: action === 'UPDATE' ? 'active' : null, account_type: acc.account_type };
      newData =
        action === 'DELETE'
          ? null
          : { status: acc.status, account_type: acc.account_type, currency: 'DZD' };
    } else if (tableName === 'customers') {
      const cust = customers[i % customers.length];
      recordId = cust.customer_id;
      oldData = action === 'INSERT' ? null : { status: 'active' };
      newData = action === 'DELETE' ? null : { status: cust.status };
    } else if (tableName === 'customer_pii') {
      const cust = customers[i % customers.length];
      recordId = cust.customer_id;
      oldData = null;
      newData = {
        field_accessed: i % 2 === 0 ? 'national_id' : 'address',
        justification_logged: true,
        pii_value: '[REDACTED_IN_AUDIT_LOG]',
      };
    } else {
      recordId = `ANC-${String((i % 6) + 1).padStart(4, '0')}`;
      oldData = { status: 'pending', verification: 'not_checked' };
      newData = { status: 'anchored', verification: 'match', block_number: 1842100 + i };
    }

    auditLogs.push({
      log_id: `LOG-${String(i).padStart(4, '0')}`,
      event_time: eventTime,
      actor_type: actorType,
      actor_id: actorId,
      db_user: dbUser,
      client_ip: actorType === 'system' ? '10.24.0.10' : benignIps[i % 4],
      action,
      table_name: tableName,
      record_id: recordId,
      old_data: oldData,
      new_data: newData,
    });
  }

  auditLogs.sort((a, b) => Date.parse(b.event_time) - Date.parse(a.event_time));

  // 6 ledger anchors
  const ledgerAnchors: LedgerAnchor[] = [
    {
      anchor_id: 'ANC-0001',
      source: 'transactions',
      first_id: 'TX-000001',
      last_id: 'TX-000100',
      row_count: 100,
      merkle_root: `0x${deterministicHex64('merkle|tx|1|100')}`,
      chain_tx_id: `0x${deterministicHex64('chaintx|1')}`,
      block_number: 1842014,
      status: 'anchored',
      created_at: new Date(LAB_REFERENCE_NOW_MS - 72 * 3_600_000).toISOString(),
      anchored_at: new Date(LAB_REFERENCE_NOW_MS - 71.8 * 3_600_000).toISOString(),
      verification: 'match',
    },
    {
      anchor_id: 'ANC-0002',
      source: 'audit_logs',
      first_id: 'LOG-0001',
      last_id: 'LOG-0080',
      row_count: 80,
      merkle_root: `0x${deterministicHex64('merkle|audit|1|80')}`,
      chain_tx_id: `0x${deterministicHex64('chaintx|2')}`,
      block_number: 1842188,
      status: 'anchored',
      created_at: new Date(LAB_REFERENCE_NOW_MS - 48 * 3_600_000).toISOString(),
      anchored_at: new Date(LAB_REFERENCE_NOW_MS - 47.9 * 3_600_000).toISOString(),
      verification: 'match',
    },
    {
      anchor_id: 'ANC-0003',
      source: 'transactions',
      first_id: 'TX-000101',
      last_id: 'TX-000250',
      row_count: 150,
      merkle_root: `0x${deterministicHex64('merkle|tx|101|250')}`,
      chain_tx_id: `0x${deterministicHex64('chaintx|3')}`,
      block_number: 1842390,
      status: 'anchored',
      created_at: new Date(LAB_REFERENCE_NOW_MS - 24 * 3_600_000).toISOString(),
      anchored_at: new Date(LAB_REFERENCE_NOW_MS - 23.9 * 3_600_000).toISOString(),
      verification: 'match',
    },
    {
      anchor_id: 'ANC-0004',
      source: 'audit_logs',
      first_id: 'LOG-0081',
      last_id: 'LOG-0160',
      row_count: 80,
      merkle_root: `0x${deterministicHex64('merkle|audit|81|160')}`,
      chain_tx_id: `0x${deterministicHex64('chaintx|4')}`,
      block_number: 1842512,
      status: 'anchored',
      created_at: new Date(LAB_REFERENCE_NOW_MS - 12 * 3_600_000).toISOString(),
      anchored_at: new Date(LAB_REFERENCE_NOW_MS - 11.9 * 3_600_000).toISOString(),
      verification: 'match',
    },
    {
      anchor_id: 'ANC-0005',
      source: 'transactions',
      first_id: 'TX-000251',
      last_id: 'TX-000395',
      row_count: 145,
      merkle_root: `0x${deterministicHex64('merkle|tx|251|395')}`,
      chain_tx_id: `0x${deterministicHex64('chaintx|5')}`,
      block_number: 1842645,
      status: 'anchored',
      created_at: new Date(LAB_REFERENCE_NOW_MS - 3 * 3_600_000).toISOString(),
      anchored_at: new Date(LAB_REFERENCE_NOW_MS - 2.9 * 3_600_000).toISOString(),
      verification: 'match',
    },
    {
      anchor_id: 'ANC-0006',
      source: 'transactions',
      first_id: 'TX-000396',
      last_id: 'TX-000400',
      row_count: 5,
      merkle_root: `0x${deterministicHex64('merkle|tx|396|400')}`,
      chain_tx_id: null,
      block_number: null,
      status: 'pending',
      created_at: new Date(LAB_REFERENCE_NOW_MS - 20 * 60_000).toISOString(),
      anchored_at: null,
      verification: 'not_checked',
    },
  ];

  // 8 alerts of mixed severity & status
  const alerts: Alert[] = [
    {
      alert_id: 'ALT-0008',
      created_at: new Date(LAB_REFERENCE_NOW_MS - 21 * 60_000).toISOString(),
      rule: '5 or more failed logins in 10 minutes for the same actor or IP',
      severity: 'critical',
      status: 'open',
      related_ids: ['198.51.100.77', 'EMP-003', 'EVT-0291', 'EVT-0300'],
    },
    {
      alert_id: 'ALT-0007',
      created_at: new Date(LAB_REFERENCE_NOW_MS - 95 * 60_000).toISOString(),
      rule: 'Access outside working hours',
      severity: 'medium',
      status: 'open',
      related_ids: ['EMP-006', '10.24.12.22', 'LOG-0194'],
    },
    {
      alert_id: 'ALT-0006',
      created_at: new Date(LAB_REFERENCE_NOW_MS - 3.5 * 3_600_000).toISOString(),
      rule: 'Unusually large read',
      severity: 'high',
      status: 'open',
      related_ids: ['EMP-008', 'LOG-0182', 'CUST-0001'],
    },
    {
      alert_id: 'ALT-0005',
      created_at: new Date(LAB_REFERENCE_NOW_MS - 6 * 3_600_000).toISOString(),
      rule: 'Privilege change',
      severity: 'high',
      status: 'acknowledged',
      related_ids: ['EMP-011', 'LOG-0169'],
    },
    {
      alert_id: 'ALT-0004',
      created_at: new Date(LAB_REFERENCE_NOW_MS - 11 * 3_600_000).toISOString(),
      rule: '5 or more failed logins in 10 minutes for the same actor or IP',
      severity: 'medium',
      status: 'acknowledged',
      related_ids: ['192.0.2.84', 'CUST-0019', 'EVT-0162'],
    },
    {
      alert_id: 'ALT-0003',
      created_at: new Date(LAB_REFERENCE_NOW_MS - 19 * 3_600_000).toISOString(),
      rule: 'Access outside working hours',
      severity: 'low',
      status: 'resolved',
      related_ids: ['EMP-005', 'LOG-0112'],
    },
    {
      alert_id: 'ALT-0002',
      created_at: new Date(LAB_REFERENCE_NOW_MS - 34 * 3_600_000).toISOString(),
      rule: 'Unusually large read',
      severity: 'low',
      status: 'resolved',
      related_ids: ['EMP-010', 'LOG-0074'],
    },
    {
      alert_id: 'ALT-0001',
      created_at: new Date(LAB_REFERENCE_NOW_MS - 52 * 3_600_000).toISOString(),
      rule: 'Ledger verification failed',
      severity: 'critical',
      status: 'resolved',
      related_ids: ['ANC-0001', 'TX-000014', 'DRILL-TEST'],
    },
  ];

  return {
    employees,
    customers,
    customerPii,
    vaultSecrets,
    accounts,
    transactions,
    loginEvents,
    auditLogs,
    ledgerAnchors,
    alerts,
  };
}
