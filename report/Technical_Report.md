# SSADS — Secure Banking Database Infrastructure & Full-Stack Security Technical Report

**Course:** Master 1 (M1) Cybersecurity — Security of Systems, Applications, and Data Services (SSADS)  
**Repository Baseline:** `E:\study\SSADS_Final_Project` (`bank_secure` v3.1)  
**Assessment Date:** December 6, 2026  

---

## 1. Introduction

### 1.1 Organizational Scenario
This project implements the database, application API, security monitoring, and client infrastructure of a retail banking platform handling customer profiles, isolated Personally Identifiable Information (PII), checking/savings accounts, atomic fund transfers, staff support workflows, and compliance auditing. Because financial ledgers and identity records face threats from both external attackers (SQL injection, brute-force credential stuffing, JWT manipulation, unauthorized API calls) and malicious insiders (unauthorized PII access, historical ledger modification), security controls are enforced in depth across PostgreSQL 16 (`bank_secure`), the Flask API and Auditor Dashboard, client applications, and the Windows host OS.

### 1.2 Project Scope & Repository Architecture
The consolidated repository organizes every milestone under `E:\study\SSADS_Final_Project`:

- **Database Design & Baseline (`01_design/`, `02_sql_queries/`, `03_rbac/`):** Canonical PostgreSQL 16 schema (`bank_secure` v3.1 in [01_schema_v3_1.sql](file:///E:/study/SSADS_Final_Project/01_design/01_schema_v3_1.sql)), database reset script ([00_reset.sql](file:///E:/study/SSADS_Final_Project/01_design/00_reset.sql)), synthetic seed dataset ([02_seed_data.sql](file:///E:/study/SSADS_Final_Project/02_sql_queries/02_seed_data.sql)), least-privilege RBAC grants ([03_rbac.sql](file:///E:/study/SSADS_Final_Project/03_rbac/03_rbac.sql), [04_test_access.sql](file:///E:/study/SSADS_Final_Project/03_rbac/04_test_access.sql)), and atomic PL/pgSQL transfer procedure ([07_secure_transfer.sql](file:///E:/study/SSADS_Final_Project/02_sql_queries/07_secure_transfer.sql)).
- **Hardening, Data Protection & Integrity (`04_hardening/`, `05_data_protection/`, `08_integrity/`):** PostgreSQL 16 TLS/`pgAudit`/Windows hardening directives ([hardening_guide.md](file:///E:/study/SSADS_Final_Project/04_hardening/hardening_guide.md)), binary backup archive ([backup_bank.dump](file:///E:/study/SSADS_Final_Project/05_data_protection/backup_bank.dump)), and malicious DBA tamper simulation ([05_tamper_test.sql](file:///E:/study/SSADS_Final_Project/08_integrity/05_tamper_test.sql)).
- **SQL Injection Lab (`06_sqli_lab/`):** Side-by-side vulnerable Flask search app on Port `5000` ([vulnerable_app.py](file:///E:/study/SSADS_Final_Project/06_sqli_lab/vulnerable_app.py)) and parameterized hardened Flask search app on Port `5001` ([secure_app.py](file:///E:/study/SSADS_Final_Project/06_sqli_lab/secure_app.py)).
- **Application Tier (`10_apps/`):**
  - **Backend API (`10_apps/backend_api/backend_api.py`, Port `5002`):** Synchronous **Flask** + **`psycopg2`** REST API executing parameterized queries, per-request least-privilege role switching (`SET ROLE ...`), strict CORS, sliding-window rate limiting, and HS256 JWT authentication.
  - **Auditor Monitoring Dashboard (`10_apps/backend_api/dashboard.py`, Port `5003`):** Live Flask web dashboard connecting strictly as `auditor_role` to display `audit.verify_tx_chain()` integrity status (`SECURE` vs `TAMPERED`) and recent failed login attempts.
  - **Desktop Platform (`10_apps/desktop_app/`):** Sandboxed Electron + React + TypeScript staff/auditor application wired directly to `http://127.0.0.1:5002/api` ([client.ts](file:///E:/study/SSADS_Final_Project/10_apps/desktop_app/src/renderer/api/client.ts)) with in-memory JWT storage.
  - **Mobile Client (`10_apps/mobile_app/`):** Flutter customer application with `FlutterSecureStorage`, HTTPS validation, leaf certificate pinning, and log redaction.
- **Integrated Security Assessment (`09_assessment/`):** Database privilege audit SQL ([final_db_audit.sql](file:///E:/study/SSADS_Final_Project/09_assessment/final_db_audit.sql)) and automated Port `5002` security verification script ([run_pentest.py](file:///E:/study/SSADS_Final_Project/09_assessment/run_pentest.py)).

---

## 2. Database Architecture

### 2.1 Logical Separation of Schemas
The `bank_secure` database isolates business data from immutable security logs and cryptographic anchors across two schemas (`PUBLIC` privileges revoked):

1. **`bank` schema (8 tables):** `employees`, `customers`, `customer_pii`, `customer_credentials`, `employee_credentials`, `accounts`, `transactions`, and `login_events`.
2. **`audit` schema (2 tables):** `audit_logs` and `ledger_anchors`.

### 2.2 Entity-Relationship Diagram

```mermaid
erDiagram
    EMPLOYEES ||--|| EMPLOYEE_CREDENTIALS : "has credentials"
    EMPLOYEES ||--o{ TRANSACTIONS : "processed_by"
    CUSTOMERS ||--|| CUSTOMER_PII : "isolated encrypted PII"
    CUSTOMERS ||--|| CUSTOMER_CREDENTIALS : "has credentials"
    CUSTOMERS ||--o{ ACCOUNTS : "owns"
    ACCOUNTS ||--o{ TRANSACTIONS : "account_id / counterpart"

    CUSTOMERS {
        bigint customer_id PK
        text first_name
        text last_name
        citext email UK
        text phone
        text status
        timestamptz created_at
    }
    CUSTOMER_PII {
        bigint customer_id PK,FK
        bytea national_id_enc
        bytea national_id_hash UK
        date date_of_birth
        bytea address_enc
    }
    CUSTOMER_CREDENTIALS {
        bigint customer_id PK,FK
        text password_hash
        bytea mfa_secret_enc
        integer failed_attempts
        timestamptz locked_until
        timestamptz password_changed_at
    }
    EMPLOYEES {
        bigint employee_id PK
        text full_name
        citext email UK
        text job_role
        text department
        text db_username UK
        boolean is_active
        date hired_at
    }
    EMPLOYEE_CREDENTIALS {
        bigint employee_id PK,FK
        text password_hash
        bytea mfa_secret_enc
        integer failed_attempts
        timestamptz locked_until
        timestamptz password_changed_at
    }
    ACCOUNTS {
        bigint account_id PK
        bigint customer_id FK
        text account_number UK
        text account_type
        char currency
        numeric balance
        text status
        timestamptz opened_at
    }
    TRANSACTIONS {
        bigint transaction_id PK
        bigint account_id FK
        bigint counterpart_account_id FK
        bigint processed_by FK
        uuid idempotency_key
        text tx_type
        numeric amount
        numeric balance_after
        text status
        timestamptz created_at
        bigint chain_seq
        bytea prev_hash
        bytea row_hash
    }
    LOGIN_EVENTS {
        bigint event_id PK
        timestamptz event_time
        text actor_type
        bigint actor_id
        text channel
        boolean success
        text reason
        inet client_ip
    }
    AUDIT_LOGS {
        bigint log_id PK
        timestamptz event_time
        text actor_type
        bigint actor_id
        text db_user
        inet client_ip
        text action
        text table_name
        text record_id
        jsonb old_data
        jsonb new_data
    }
    LEDGER_ANCHORS {
        bigint anchor_id PK
        text source
        bigint first_id
        bigint last_id
        integer row_count
        bytea merkle_root
        text chain_tx_id
        bigint block_number
        text status
        timestamptz created_at
        timestamptz anchored_at
    }
```

### 2.3 Table Breakdown & Atomic Transfers
- **`bank.customers` & `bank.customer_pii`:** Separates non-sensitive contact/profile attributes from high-sensitivity national ID, date of birth, and address ciphertext (`national_id_enc`, `address_enc`, `national_id_hash`).
- **`bank.customer_credentials` & `bank.employee_credentials`:** Stores `bcrypt` password hashes (`crypt(..., gen_salt('bf', 12))`), encrypted MFA secrets, `failed_attempts >= 0`, and `locked_until` lockout timestamps (`15 minutes` after `5` failed attempts).
- **`bank.accounts`:** Enforces 20-digit account numbers (`CHECK (account_number ~ '^[0-9]{20}$')`), `checking`/`savings` types, `DZD` currency, `balance >= 0`, and `active`/`frozen`/`closed` statuses.
- **`bank.transactions`:** Append-only financial ledger with `amount > 0`, `balance_after >= 0`, `UNIQUE (account_id, idempotency_key)`, `UNIQUE (account_id, chain_seq)`, `prev_hash`, and `row_hash`.
- **Atomic PL/pgSQL Transfers ([07_secure_transfer.sql](file:///E:/study/SSADS_Final_Project/02_sql_queries/07_secure_transfer.sql)):** `bank.secure_transfer(p_from_account, p_to_account, p_amount, p_idempotency_key)` runs as `SECURITY DEFINER` with `SET search_path = pg_catalog, bank`, validates inputs and idempotency keys, locks accounts (`FOR UPDATE`) and inserts `transfer_out` / `transfer_in` rows strictly in ascending `account_id` order to prevent advisory-lock deadlocks.

---

## 3. Security Hardening

### 3.1 Role-Based Access Control (RBAC) & Least Privilege
Per [01_schema_v3_1.sql](file:///E:/study/SSADS_Final_Project/01_design/01_schema_v3_1.sql) and [03_rbac.sql](file:///E:/study/SSADS_Final_Project/03_rbac/03_rbac.sql), default `PUBLIC` access on schemas `bank`, `audit`, and `public` is revoked, and all operations run under dedicated `NOLOGIN` functional roles:

- **`api_auth`:** `SELECT, UPDATE` on `bank.customer_credentials` and `bank.employee_credentials`, plus `INSERT` on `bank.login_events`. Cannot read accounts, transactions, or `customer_pii`.
- **`api_customer`:** Read-only `SELECT` on `bank.customers`, `bank.accounts`, and `bank.transactions` (restricted by RLS). Cannot read `bank.customer_pii` or write to `bank.transactions`.
- **`api_staff`:** `SELECT, INSERT, UPDATE` on `bank.customers` and `bank.accounts`, `SELECT, INSERT` on `bank.transactions`, `SELECT` on `bank.login_events`, and `EXECUTE` on `bank.secure_transfer()`. Explicitly denied all access to `bank.customer_pii`, credential tables, and `audit.*`.
- **`auditor_role`:** Strictly read-only `SELECT` on `audit.audit_logs`, `audit.ledger_anchors`, and `bank.login_events`, plus `EXECUTE` on `audit.verify_tx_chain()` and `audit.verify_root()`.
- **`anchor_service` & `dba_role`:** Segregated roles for Merkle-root anchoring and database administration.

In [backend_api.py](file:///E:/study/SSADS_Final_Project/10_apps/backend_api/backend_api.py), `db_session(role)` validates `role` against `ALLOWED_DB_ROLES = {"api_auth", "api_staff", "api_customer", "auditor_role"}`, opens a fresh connection, executes `SET ROLE <role>;`, binds transaction-local `app.actor_type`, `app.actor_id`, and `app.client_ip` via `set_config(..., true)`, and commits or rolls back cleanly on exit. In [dashboard.py](file:///E:/study/SSADS_Final_Project/10_apps/backend_api/dashboard.py), every monitoring query runs strictly under `SET ROLE auditor_role;`.

### 3.2 Row-Level Security (RLS)
Tenant isolation is enforced directly inside PostgreSQL ([01_schema_v3_1.sql](file:///E:/study/SSADS_Final_Project/01_design/01_schema_v3_1.sql#L454-L478)):

- **`bank.current_customer_id()`:** Safely parses `NULLIF(current_setting('app.customer_id', true), '')::bigint` with `SET search_path = pg_catalog`.
- **`customers_self`:** `FOR SELECT TO api_customer USING (customer_id = bank.current_customer_id())`.
- **`accounts_self`:** `FOR SELECT TO api_customer USING (customer_id = bank.current_customer_id())`.
- **`tx_self`:** `FOR SELECT TO api_customer USING (account_id IN (SELECT account_id FROM bank.accounts WHERE customer_id = bank.current_customer_id()))`.
- **`customers_staff`, `accounts_staff`, `tx_staff`:** Grant scoped policy access to `api_staff`.

As verified in [04_test_access.sql](file:///E:/study/SSADS_Final_Project/03_rbac/04_test_access.sql), when `SET ROLE api_customer; SET app.customer_id = '1';` is active, querying `bank.accounts WHERE customer_id = 2` returns `0` rows, and querying `bank.customer_pii` fails with `permission denied for table customer_pii` for both `api_customer` and `api_staff`.

### 3.3 PostgreSQL & Windows Host Configuration
Per [hardening_guide.md](file:///E:/study/SSADS_Final_Project/04_hardening/hardening_guide.md):

- **`postgresql.conf`:**
  - `listen_addresses = 'localhost'`, `ssl = on`, `ssl_cert_file`, `ssl_key_file`, `ssl_min_protocol_version = 'TLSv1.2'`, `ssl_prefer_server_ciphers = on`, `password_encryption = scram-sha-256`.
  - `shared_preload_libraries = 'pgaudit'`, `pgaudit.log = 'write, ddl, role, misc'`, `pgaudit.log_parameter = on`, `logging_collector = on`, `log_connections = on`, `log_disconnections = on`, `log_statement = 'all'`.
- **`pg_hba.conf`:**
  - Rejects all cleartext TCP connections (`hostnossl all all 0.0.0.0/0 reject` and `::/0 reject`).
  - Enforces TLS + SCRAM-SHA-256 on loopback (`hostssl ... 127.0.0.1/32 scram-sha-256`, `::1/128 scram-sha-256`).
  - Default-denies all remote hosts (`host all all 0.0.0.0/0 reject`).
- **Windows OS Hardening:**
  - **BitLocker Full-Disk Encryption** (AES-256 + TPM) protecting `C:\Program Files\PostgreSQL\16\data\`, WAL segments, and `backup_bank.dump`.
  - **Windows Defender Firewall** blocking inbound TCP `5432` on Public/Domain profiles.
  - **NTFS `icacls` Least-Privilege ACLs** restricting `bin/`, `data/`, and `server.key` exclusively to `SYSTEM`, `Administrators`, and `NT SERVICE\postgresql-x64-16`.

---

## 4. Advanced Data Protection

### 4.1 `pgcrypto` Encryption & Password Hashing
- **Encrypted PII & Blind Index:** [02_seed_data.sql](file:///E:/study/SSADS_Final_Project/02_sql_queries/02_seed_data.sql) encrypts `national_id_enc` via `pgp_sym_encrypt(..., current_setting('app.pii_key'))` and computes deterministic lookup digests via `hmac(..., current_setting('app.pii_key'), 'sha256')`. The `app.pii_key` setting is supplied transiently per session/transaction and is never stored in tables or logs.
- **Credential Hashing (`bcrypt`):** Customer and employee passwords in `bank_secure` are hashed with `pgcrypto` bcrypt (`crypt(..., gen_salt('bf', 12))`) and verified inside PostgreSQL by `api_auth` using `password_hash = public.crypt(%s, password_hash)` inside [backend_api.py](file:///E:/study/SSADS_Final_Project/10_apps/backend_api/backend_api.py#L258).

### 4.2 Role-Based Data Masking
API endpoints enforce least-privilege display masking without touching `bank.customer_pii`:

- **`GET /api/customer_search` & `GET /api/customers`:** When `role == "customer_service"`, `backend_api.py` masks `first_name` (`J***`), `last_name` (`D***`), `email` (`j***@example.com`), and `phone` (`***7890`, `data_tier: "masked"`), and returns `balance: null` on `GET /api/accounts` and `0` amounts/balances on `GET /api/accounts/<id>/transactions`.
- **`teller` & `manager`:** Receive unmasked `bank.customers` contact fields (`data_tier: "base"`) and balances needed for branch transfers (`POST /api/transfer`), while `bank.customer_pii` remains completely restricted (`RESTRICTED (RBAC)`).

### 4.3 Transport & Client Protection
- **PostgreSQL & API TLS:** `DB_CONFIG["sslmode"]` supports `require`/`verify-full` (`PGSSLMODE`), paired with `hostssl` enforcement in `pg_hba.conf`.
- **Electron Desktop App (`10_apps/desktop_app`):** [client.ts](file:///E:/study/SSADS_Final_Project/10_apps/desktop_app/src/renderer/api/client.ts) communicates with `http://127.0.0.1:5002/api`, stores the Flask JWT strictly in JavaScript memory (`memoryJwtToken`, zero `localStorage`/`sessionStorage`), attaches `Authorization: Bearer <token>`, and runs inside a locked-down Electron sandbox ([index.ts](file:///E:/study/SSADS_Final_Project/10_apps/desktop_app/src/main/index.ts): `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, strict CSP `connect-src`).
- **Flutter Mobile App (`10_apps/mobile_app`):** Stores no plaintext passwords, persists tokens in `FlutterSecureStorage`, rejects cleartext `http://` outside explicit `ALLOW_CLEARTEXT_LOOPBACK`, supports leaf DER SHA-256 `CertificatePinning`, and strips headers/bodies in `RedactingLogInterceptor`.

---

## 5. SQL Injection Defense

### 5.1 Vulnerable Lab (`06_sqli_lab/vulnerable_app.py`, Port `5000`)
The baseline lab demonstrates classic string concatenation and error leakage:

```python
query = "SELECT customer_id, first_name, last_name, email FROM bank.customers WHERE email = '" + email + "'"
cursor.execute(query)
...
except Exception as e:
    return f"<h3 style='color:red;'>Database Error:</h3><p>{e}</p>"
```

Submitting `' OR '1'='1` alters query semantics to dump all customer rows, while malformed syntax leaks raw `psycopg2` exceptions over Flask `debug=True`.

### 5.2 Hardened Lab & Production Flask API Defenses
1. **Parameterized Lab (`06_sqli_lab/secure_app.py`, Port `5001`):** Validates input length (`1–100` chars), executes `cursor.execute("SELECT ... WHERE email = %s", (email,))`, and (hardened during Task 5) reads credentials from environment variables, escapes rendered HTML via `html.escape()`, disables `debug=False`, and returns generic `500` error text.
2. **Production Flask API (`10_apps/backend_api/backend_api.py`, Port `5002`):**
   - Validates email regex (`EMAIL_PATTERN`), positive integer account IDs, `Decimal` amounts (`<= 2` decimal places), and `uuid.UUID` idempotency keys.
   - Executes strictly parameterized `%s` queries (`ILIKE %s ESCAPE '\\'` with `_escape_like()` in `customer_search`, and `SELECT bank.secure_transfer(%s::bigint, %s::bigint, %s::numeric, %s::uuid)` in `transfer`).
   - Maps controlled business exceptions (`NoDataFound`, `UniqueViolation`, `RaiseException`) to safe JSON messages while returning generic `404`/`405`/`500` handlers so stack traces or SQL text never reach clients.

---

## 6. Auditing & Blockchain Integrity

### 6.1 Trigger-Based Auditing & Secret Redaction
- **`audit.log_change()` Triggers:** Attached to `employees`, `customers`, `customer_pii`, `customer_credentials`, `employee_credentials`, `accounts`, `transactions`, and `ledger_anchors`.
- **Attribution & Redaction:** Captures `app.actor_type`, `app.actor_id`, `session_user` (`db_user`), and `inet_client_addr()`. Triggers on `customer_credentials` and `employee_credentials` pass `'password_hash,mfa_secret_enc'`, and `customer_pii` passes `'national_id_enc,national_id_hash,address_enc,date_of_birth'` to `to_jsonb(...) - redact`, ensuring hashes, MFA secrets, and ciphertext never appear in `audit.audit_logs` (verified in [04_test_access.sql](file:///E:/study/SSADS_Final_Project/03_rbac/04_test_access.sql) Test 4).

### 6.2 Append-Only Enforcement & Hash Chain (`verify_tx_chain`)
- **Immutability Triggers:** `bank.block_change()` blocks `UPDATE`, `DELETE`, and `TRUNCATE` on `bank.transactions`, `bank.login_events`, `audit.audit_logs`, and `audit.ledger_anchors`.
- **Level 1 Per-Account SHA-256 Hash Chain:** `trg_tx_chain` (`bank.chain_tx_row()`) acquires a per-account advisory lock (`pg_advisory_xact_lock`), increments `chain_seq`, copies `prev_hash`, and computes `row_hash = sha256(prev_hash || row_fields)` via `bank.compute_tx_hash()`.
- **Tamper Detection ([05_tamper_test.sql](file:///E:/study/SSADS_Final_Project/08_integrity/05_tamper_test.sql)):** When a malicious DBA runs `ALTER TABLE bank.transactions DISABLE TRIGGER trg_tx_immutable`, modifies `amount`, and re-enables the trigger, `audit_logs` records nothing—but `audit.verify_tx_chain()` immediately flags `'row content does not match its hash'`, which surfaces as a red **TAMPERED** alert in [dashboard.py](file:///E:/study/SSADS_Final_Project/10_apps/backend_api/dashboard.py) (Port `5003`) and `GET /api/ledger_status` (Port `5002`).
- **Level 2 Merkle-Root Anchoring:** `audit.compute_merkle_root()` and `audit.verify_root()` detect even full-chain recomputation attacks against roots committed off-database in `audit.ledger_anchors`.

---

## 7. Backup & Recovery

### 7.1 Encrypted Backup Strategy
Recovery relies on PostgreSQL custom-format compressed archives (`pg_dump -Fc`) saved as [backup_bank.dump](file:///E:/study/SSADS_Final_Project/05_data_protection/backup_bank.dump) (`50,882` bytes) on a BitLocker AES-256 encrypted Windows volume, preserving schema DDL, roles, encrypted `customer_pii`, bcrypt hashes, `audit_logs`, and `transactions` hash chains.

### 7.2 Restore Verification Procedure
Database recovery is verified by restoring the dump into a clean database and confirming both exit status and cryptographic ledger integrity:

```powershell
psql -U postgres -c "CREATE DATABASE bank_restore_verify;"
pg_restore -U postgres -d bank_restore_verify --no-owner --verbose 05_data_protection/backup_bank.dump
psql -U postgres -d bank_restore_verify -c "SELECT * FROM audit.verify_tx_chain();"
```

*(As recorded in [report_outline.md](file:///E:/study/SSADS_Final_Project/09_assessment/report_outline.md#L11), the `pg_dump -Fc` / `pg_restore` verification test is performed against the local PostgreSQL 16 host hosting `bank_secure`.)*

---

## 8. Integrated Security Assessment (Task 5)

### 8.1 Vulnerability Register

| ID | Vulnerability / Audit Finding | Severity | Component | Remediation & Status |
| :--- | :--- | :--- | :--- | :--- |
| **VULN-01** | **Excessive Privileges & Missing Tenant Isolation** | **Critical** | `01_schema_v3_1.sql`, `03_rbac.sql`, `backend_api.py` | **Mitigated:** Revoked `PUBLIC` rights; segregated `NOLOGIN` roles (`api_auth`, `api_customer`, `api_staff`, `auditor_role`); enforced per-request `SET ROLE` and RLS (`customers_self`, `accounts_self`, `tx_self`). Verified via [final_db_audit.sql](file:///E:/study/SSADS_Final_Project/09_assessment/final_db_audit.sql). *(Residual note: `DB_CONFIG` defaults `PGUSER` to `postgres` for lab convenience; set `PGUSER` to a dedicated restricted `NOINHERIT` login in production.)* |
| **VULN-02** | **Plaintext PII & Weak Credential Storage** | **Critical** | `bank_secure`, `02_seed_data.sql` | **Mitigated:** Sensitive attributes isolated in `bank.customer_pii` with `pgp_sym_encrypt` + SHA-256 `hmac`; passwords hashed with `bcrypt` (`bf`, cost 12); `audit.log_change()` strips credentials/ciphertext from audit logs. |
| **VULN-03** | **SQL Injection, XSS & Verbose Error Leakage** | **Critical** | `06_sqli_lab/`, `backend_api.py` | **Mitigated & Hardened (Task 5):** Parameterized `%s` queries and generic HTTP JSON error handlers in `backend_api.py`; hardened [secure_app.py](file:///E:/study/SSADS_Final_Project/06_sqli_lab/secure_app.py) with `html.escape()`, `debug=False`, and env credentials. |
| **VULN-04** | **Missing Rate Limiting, CORS Policy & JWT `alg`/Revocation Hardening** | **High** | `10_apps/backend_api/backend_api.py` | **Remediated (Task 5):** Added sliding-window rate limiting (`429` + `Retry-After`) on `/api/login` and `/api/transfer`, strict allowlist CORS + security headers (`nosniff`, `DENY`, `no-store`), `alg == HS256` JWT header verification, and JTI revocation via `POST /api/logout`. |
| **VULN-05** | **Malicious DBA Ledger Tampering** | **High** | `bank.transactions`, `dashboard.py` | **Mitigated:** Append-only triggers (`block_change()`), Level 1 SHA-256 hash chain (`verify_tx_chain()`), Level 2 Merkle roots (`verify_root()`), and live red `TAMPERED` alert in `dashboard.py` (Port `5003`). |
| **VULN-06** | **Desktop App Mock Boundary & Missing Backend CSP Origin** | **Medium** | `10_apps/desktop_app/` | **Remediated (Task 5):** Replaced the in-memory stub inside [client.ts](file:///E:/study/SSADS_Final_Project/10_apps/desktop_app/src/renderer/api/client.ts) with real HTTP requests to `http://127.0.0.1:5002/api` (`/api/login`, `/api/transfer`, `/api/customer_search`, `/api/ledger_status`) using in-memory JWT storage, and updated Electron CSP `connect-src` in [index.ts](file:///E:/study/SSADS_Final_Project/10_apps/desktop_app/src/main/index.ts). |
| **VULN-07** | **Mobile App Endpoint Path Alignment** | **Medium** | `10_apps/mobile_app/lib/core/network/api_endpoints.dart` | **Open (Client Integration):** Flutter mobile app currently targets `/api/v1/auth/customer/login` and `/api/v1/customer/*`, whereas the canonical Flask API on Port `5002` exposes `/api/login` and `/api/transfer`. Align `api_endpoints.dart` or add customer Flask routes before live mobile pairing. |
| **VULN-08** | **Academic Lab Cryptography & Single-Process State** | **Low** | `backend_api.py`, `app.pii_key` | **Accepted Lab Limitation:** Self-signed local TLS (`hardening_guide.md`), session `app.pii_key` (instead of KMS/HSM), and in-memory rate-limit/JTI stores (instead of Redis) are scoped for single-node academic lab deployment. |

### 8.2 Automated Verification Results
Executed on December 6, 2026:

1. **Desktop App Build & Vitest (`10_apps/desktop_app`):** `npm run build` (`tsc -p tsconfig.main.json`, `tsc --noEmit`, `vite build`) and `npm test` (`vitest run`) executed against the rewired Flask HTTP client ([httpClient.test.ts](file:///E:/study/SSADS_Final_Project/10_apps/desktop_app/src/renderer/tests/httpClient.test.ts) + existing test suites).
2. **Localhost Security Verification (`python 09_assessment/run_pentest.py --in-process`):**

| Test Scenario | Endpoint(s) | Expected | Observed | Result | Control / Mitigation |
| :--- | :--- | :--- | :--- | :--- | :--- |
| Unauthorized Access (No JWT) | `GET /api/customer_search`, `GET /api/ledger_status` | HTTP `401` | `HTTP 401, HTTP 401` | **SECURE** | `@require_roles` rejects missing Bearer tokens. |
| Privilege Escalation (Customer → Auditor) | `GET /api/ledger_status` | HTTP `403` | `HTTP 403` | **SECURE** | `@require_roles('auditor', 'manager', 'teller')` blocks customer tokens. |
| SQL Injection (`' OR '1'='1`) | `GET /api/customer_search?query=` | `200` (`count=0`), zero DB leaks | `HTTP 200 (leak=False)` | **SECURE** | Parameterized `ILIKE %s` + `ESCAPE '\\'` + generic error handlers. |
| Rate Limiting (20 rapid `/api/login`) | `POST /api/login` | HTTP `429` | `429` at request #11 (10 total `429`s) | **SECURE** | Sliding-window rate limiter + `Retry-After` header. |
| Strict CORS & Security Headers | `GET /api/health` | Allow `127.0.0.1:5173`, block evil origin | `allowed=http://127.0.0.1:5173, evil=None` | **SECURE** | Explicit origin allowlist + `nosniff`/`DENY`/`no-store`. |
| JWT `alg:none` & Logout Revocation | `GET /api/ledger_status`, `POST /api/logout` | `401` on `alg:none` & revoked token | `alg_none=401, logout_revoked=True` | **SECURE** | `verify_mock_jwt` pins `alg == HS256` and checks JTI denylist. |

---

## 9. Conclusion

The consolidated `bank_secure` v3.1 infrastructure delivers full-stack defense-in-depth across PostgreSQL 16, the Flask REST API (Port `5002`), the Auditor Monitoring Dashboard (Port `5003`), and the Electron Desktop and Flutter Mobile clients. Least-privilege `SET ROLE` enforcement, Row-Level Security, `pgcrypto` PII encryption, `bcrypt` password hashing, `bank.secure_transfer()` atomic concurrency control, redacted trigger auditing, and two-tier SHA-256 hash chaining + Merkle anchoring work together to resist both external exploitation and insider ledger tampering. Through Task 5, the Electron desktop client has been rewired directly to `http://127.0.0.1:5002/api` with strict in-memory JWT handling, and the Flask backend has been hardened with strict CORS, login/transfer rate limiting, `alg:none` prevention, and JTI logout revocation, all verified via [run_pentest.py](file:///E:/study/SSADS_Final_Project/09_assessment/run_pentest.py) (`6/6 SECURE`) and [final_db_audit.sql](file:///E:/study/SSADS_Final_Project/09_assessment/final_db_audit.sql).
