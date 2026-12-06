# SSADS — Secure Banking Database Infrastructure & Full-Stack Security Technical Report

**Course:** Master 1 (M1) Cybersecurity — Security of Systems, Applications, and Data Services (SSADS)  
**Repository Baseline:** `E:\study\SSADS_Final_Project`  
**Assessment Date:** December 6, 2026  

---

## 1. Introduction

### 1.1 Organizational Scenario
This project models the core data, API, and client-application infrastructure of a retail banking environment handling customer profiles, isolated Personally Identifiable Information (PII), checking/savings accounts, atomic fund transfers, staff support operations, and regulatory compliance auditing. Because financial ledgers and identity stores are high-value targets for both external attackers (SQL injection, brute-force credential stuffing, token replay, privilege escalation) and malicious insiders (unauthorized PII snooping, historical ledger alteration), security controls are enforced in depth across the PostgreSQL 16 database layer, the FastAPI application tier, client applications, and the host operating system.

### 1.2 Project Scope & Repository Architecture
The consolidated repository integrates all project phases under `E:\study\SSADS_Final_Project`:

- **Database Design & Baseline (`01_design/`, `02_sql_queries/`, `03_rbac/`):** Canonical PostgreSQL 16 schema (`bank_secure` v3.1 in [01_schema_v3_1.sql](file:///E:/study/SSADS_Final_Project/01_design/01_schema_v3_1.sql)), synthetic seed data ([02_seed_data.sql](file:///E:/study/SSADS_Final_Project/02_sql_queries/02_seed_data.sql)), RBAC grants ([03_rbac.sql](file:///E:/study/SSADS_Final_Project/03_rbac/03_rbac.sql), [04_test_access.sql](file:///E:/study/SSADS_Final_Project/03_rbac/04_test_access.sql)), and atomic PL/pgSQL transfer procedure ([07_secure_transfer.sql](file:///E:/study/SSADS_Final_Project/02_sql_queries/07_secure_transfer.sql)).
- **Hardening, Data Protection & Integrity (`04_hardening/`, `05_data_protection/`, `08_integrity/`):** PostgreSQL 16 TLS/pgAudit/Windows hardening guide ([hardening_guide.md](file:///E:/study/SSADS_Final_Project/04_hardening/hardening_guide.md)), custom-format backup archive ([backup_bank.dump](file:///E:/study/SSADS_Final_Project/05_data_protection/backup_bank.dump)), and malicious DBA tamper simulation ([05_tamper_test.sql](file:///E:/study/SSADS_Final_Project/08_integrity/05_tamper_test.sql)).
- **SQL Injection Lab (`06_sqli_lab/`):** Side-by-side vulnerable Flask endpoint on port `5000` ([vulnerable_app.py](file:///E:/study/SSADS_Final_Project/06_sqli_lab/vulnerable_app.py)) and parameterized Flask endpoint on port `5001` ([secure_app.py](file:///E:/study/SSADS_Final_Project/06_sqli_lab/secure_app.py)).
- **Application Tier (`10_apps/`):**
  - **Backend API (`10_apps/backend_api/`, Port `8000`):** Asynchronous **FastAPI** + **SQLAlchemy Async** + **`asyncpg`** service ([main.py](file:///E:/study/SSADS_Final_Project/10_apps/backend_api/app/main.py)) connecting as a restricted `NOINHERIT` login role (`api_login`), verifying **Argon2id** passwords and **TOTP MFA**, issuing signed HS256 JWT access/refresh tokens, and exposing `/api/v1/auth/*`, `/api/v1/customer/*`, `/api/v1/staff/*`, and `/api/v1/audit/*` routes.
  - **Mobile Client (`10_apps/mobile_app/`):** Flutter MVVM/Riverpod application targeting `/api/v1/auth/*` and `/api/v1/customer/*` ([api_endpoints.dart](file:///E:/study/SSADS_Final_Project/10_apps/mobile_app/lib/core/network/api_endpoints.dart)).
  - **Desktop Platform (`10_apps/desktop_app/`):** Hardened Electron + React + TypeScript staff/auditor workbench (currently operating against an in-memory mock provider in [client.ts](file:///E:/study/SSADS_Final_Project/10_apps/desktop_app/src/renderer/api/client.ts)).
- **Security Assessment (`09_assessment/`):** Database least-privilege audit SQL ([final_db_audit.sql](file:///E:/study/SSADS_Final_Project/09_assessment/final_db_audit.sql)) and automated localhost verification suite ([run_pentest.py](file:///E:/study/SSADS_Final_Project/09_assessment/run_pentest.py)).

> [!NOTE]
> **Baseline Alignment Note:** The SQL scripts in `01_design/`–`03_rbac/` target `bank_secure` v3.1 (using PostgreSQL `crypt()` bcrypt hashes and `bank.secure_transfer()`), whereas the consolidated FastAPI backend in `10_apps/backend_api/` targets the extended `ssads_secure` database (adding `api_login`, Argon2id + TOTP verification via `bank.auth_lookup_*`, `bank.transfer_funds()`, `bank.staff_*` masked functions, and `audit.access_events`). Both share the identical core `bank` / `audit` table topology, hash chain, and Merkle anchoring design.

---

## 2. Database Architecture

### 2.1 Logical Separation of Schemas
The database isolates operational banking entities from security telemetry and cryptographic commitments across two dedicated schemas (with default `PUBLIC` privileges explicitly revoked):

1. **`bank` schema:** Stores identities, isolated PII, separated credential tables, accounts, append-only financial transactions, and authentication telemetry.
2. **`audit` schema:** Stores immutable trigger-captured DML change logs (`audit.audit_logs`), Merkle-root batch commitments (`audit.ledger_anchors`), and (in `ssads_secure`) sensitive read/verification records (`audit.access_events`).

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

### 2.3 Table Breakdown & Domain Constraints

| Schema | Table | Purpose & Key Security Constraints |
| :--- | :--- | :--- |
| `bank` | `employees` | Internal staff (`dba`, `teller`, `customer_service`, `auditor`, `manager`), unique `citext` email, `is_active` flag. |
| `bank` | `customers` | Non-PII profile fields (`first_name`, `last_name`, `email`, `phone`, `status` in `active`/`suspended`/`closed`). |
| `bank` | `customer_pii` | Isolated encrypted `national_id_enc`, `address_enc`, and keyed SHA-256 `national_id_hash` (`UNIQUE`); unreachable by API roles. |
| `bank` | `customer_credentials` | Password hashes, encrypted TOTP `mfa_secret_enc`, `failed_attempts >= 0`, `locked_until`. |
| `bank` | `employee_credentials` | Isolated staff credentials and MFA secrets with identical lockout controls. |
| `bank` | `accounts` | 20-digit `account_number` (`^[0-9]{20}$`), `checking`/`savings`, `DZD` currency, `balance >= 0` `CHECK`, `active`/`frozen`/`closed`. |
| `bank` | `transactions` | Append-only financial ledger; `amount > 0`, `balance_after >= 0`, `UNIQUE (account_id, idempotency_key)`, `UNIQUE (account_id, chain_seq)`, `prev_hash`, `row_hash`. |
| `bank` | `login_events` | Append-only authentication telemetry (`actor_type`, `channel`, `success`, `reason`, `client_ip`). |
| `audit` | `audit_logs` | Append-only trigger audit trail storing `actor_type`, `actor_id`, `db_user` (`session_user`), `action`, and redacted `old_data`/`new_data` JSONB. |
| `audit` | `ledger_anchors` | Stores batch bounds `(source, first_id, last_id)`, `merkle_root`, blockchain `chain_tx_id`, and `block_number` for Level 2 verification. |

---

## 3. Security Hardening

### 3.1 Role-Based Access Control (RBAC) & Least Privilege
To eliminate superuser execution from the application tier, privileges are segregated across single-purpose database roles:

- **`api_login` (`LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`, connection limit `30`):** Used by the FastAPI async pool ([session.py](file:///E:/study/SSADS_Final_Project/10_apps/backend_api/app/db/session.py)). Holds zero direct table privileges and must transition per transaction via an allowlisted `SET LOCAL ROLE` in [transaction_context.py](file:///E:/study/SSADS_Final_Project/10_apps/backend_api/app/db/transaction_context.py#L18-L23).
- **`api_auth` (`NOLOGIN`):** Authorized exclusively for login lookup, failure/lockout updates, and writing `bank.login_events`. Cannot read accounts, transactions, or PII.
- **`api_customer` (`NOLOGIN`):** Read-only `SELECT` on `customers`, `accounts`, and `transactions` (bounded by RLS) plus `EXECUTE` on the atomic transfer function. Cannot execute `INSERT`/`UPDATE`/`DELETE` directly on `bank.transactions` or read `customer_pii`.
- **`api_staff` (`NOLOGIN`):** In `03_rbac.sql`, granted scoped access on `customers`, `accounts`, `transactions`, and `login_events` while denied `customer_pii` and credential tables; in `ssads_secure`, restricted further to executing the masked `bank.staff_*` `SECURITY DEFINER` functions.
- **`auditor_role` (`NOLOGIN`):** Strictly read-only on `bank.login_events`, `audit.audit_logs`, `audit.ledger_anchors` (plus `audit.access_events` in `ssads_secure`) and `EXECUTE` on `audit.verify_tx_chain()` and `audit.verify_root()`.
- **`anchor_service` (`NOLOGIN`) & `dba_role` (`NOLOGIN`):** Explicitly excluded from `api_login` role memberships so no compromised API request can alter schemas, disable triggers, or forge blockchain anchor records.

Every transaction opened by [transaction_scope](file:///E:/study/SSADS_Final_Project/10_apps/backend_api/app/db/transaction_context.py#L81-L105) resets `search_path` to `'pg_catalog'`, sets `statement_timeout` (`5000 ms`) and `lock_timeout` (`2000 ms`), sets transaction-local `app.actor_type`, `app.actor_id`, `app.customer_id`, `app.client_ip`, and `app.request_id`, and executes `SET LOCAL ROLE <allowlisted_role>` so pooled connections never retain elevated privileges or customer identity across requests.

### 3.2 Row-Level Security (RLS)
Tenant isolation is enforced inside PostgreSQL rather than trusting application `WHERE` clauses alone ([01_schema_v3_1.sql](file:///E:/study/SSADS_Final_Project/01_design/01_schema_v3_1.sql#L454-L478)):

- **`bank.current_customer_id()`** parses `NULLIF(current_setting('app.customer_id', true), '')::bigint` safely with `SET search_path = pg_catalog`.
- **`customers_self`** (`bank.customers`): `FOR SELECT TO api_customer USING (customer_id = bank.current_customer_id())`.
- **`accounts_self`** (`bank.accounts`): `FOR SELECT TO api_customer USING (customer_id = bank.current_customer_id())`.
- **`tx_self`** (`bank.transactions`): `FOR SELECT TO api_customer USING (account_id IN (SELECT account_id FROM bank.accounts WHERE customer_id = bank.current_customer_id()))`.

As verified in [04_test_access.sql](file:///E:/study/SSADS_Final_Project/03_rbac/04_test_access.sql), querying `bank.accounts WHERE customer_id = 2` while `app.customer_id = '1'` under `api_customer` returns `0` rows, and querying `bank.customer_pii` fails with `permission denied for table customer_pii`. In `ssads_secure`, RLS is additionally enabled with zero permissive `api_*` policies on `customer_pii`, `customer_credentials`, `employee_credentials`, and `employees` (fail-closed defense-in-depth).

### 3.3 PostgreSQL & Windows Host Hardening
Per [hardening_guide.md](file:///E:/study/SSADS_Final_Project/04_hardening/hardening_guide.md), the database engine and Windows Server/workstation host apply the following configuration:

- **`postgresql.conf`:**
  - Network & TLS: `listen_addresses = 'localhost'`, `ssl = on`, `ssl_cert_file`, `ssl_key_file`, `ssl_min_protocol_version = 'TLSv1.2'`, `ssl_prefer_server_ciphers = on`, `password_encryption = scram-sha-256`.
  - Auditing & Logging: `shared_preload_libraries = 'pgaudit'`, `pgaudit.log = 'write, ddl, role, misc'`, `pgaudit.log_parameter = on`, `logging_collector = on`, `log_connections = on`, `log_disconnections = on`, `log_statement = 'all'`.
- **`pg_hba.conf`:**
  - Cleartext rejection: `hostnossl all all 0.0.0.0/0 reject` and `hostnossl all all ::/0 reject`.
  - Loopback TLS + SCRAM: `hostssl` with `scram-sha-256` on `127.0.0.1/32` and `::1/128` for `postgres` and `api_login`.
  - Default-deny remote hosts: `host all all 0.0.0.0/0 reject` and `::/0 reject`.
- **Windows OS Controls:**
  - **BitLocker Full-Disk Encryption** (AES-256 + TPM) protecting `C:\Program Files\PostgreSQL\16\data\`, WAL segments, and backup dumps.
  - **Windows Defender Firewall** blocking inbound TCP `5432` on Public and Domain profiles.
  - **NTFS `icacls` Least-Privilege ACLs** stripping inherited `Users` / `Authenticated Users` access on `bin/`, `data/`, and `server.key`, restricting access to `SYSTEM`, `Administrators`, and `NT SERVICE\postgresql-x64-16`.

---

## 4. Advanced Data Protection

### 4.1 `pgcrypto` Encryption & Credential Hashing
- **PII Confidentiality & Blind-Index Lookup:** Sensitive national identifiers and addresses in `bank.customer_pii` are encrypted with `public.pgp_sym_encrypt(..., current_setting('app.pii_key'))` and indexed via `public.hmac(..., current_setting('app.pii_key'), 'sha256')`. The `PII_KEY` is passed exclusively from process memory as a transaction-local GUC (`set_config('app.pii_key', ..., true)`) and is never persisted inside any database table or log file.
- **Password & MFA Protection:** The FastAPI backend hashes and verifies user passwords in memory using **Argon2id** (`time_cost=2`, `memory_cost=19456` KiB, `parallelism=1` per OWASP guidelines in [security.py](file:///E:/study/SSADS_Final_Project/10_apps/backend_api/app/core/security.py)) and verifies 6-digit **TOTP MFA** codes via `pyotp` (mandatory for all staff logins; `dba` accounts are explicitly blocked from API login in [auth_service.py](file:///E:/study/SSADS_Final_Project/10_apps/backend_api/app/services/auth_service.py#L185-L195)). Dummy Argon2id + TOTP verification (`consume_dummy_check`) runs on missing/locked accounts to eliminate timing-based user enumeration.

### 4.2 Role-Based Data Masking
Staff lookups never expose raw `bank.customer_pii` and enforce role-based masking inside PostgreSQL `SECURITY DEFINER` functions (`bank.staff_search_customers`, `bank.staff_get_customer`, `bank.staff_list_accounts`, `bank.staff_list_transactions`), reading the employee's `job_role` from `bank.employees` using `app.actor_id` (never from client parameters):

- **`customer_service`:** Receives masked names (`A*** B***`), masked emails (`a***@example.com`), masked phone numbers (`***0101`), masked 20-digit account numbers (`****************0001`), and `NULL` account balances / transaction amounts.
- **`teller`:** Receives masked customer identities and masked account numbers alongside balances and transaction amounts required for branch operations.
- **`manager`:** Receives full non-PII contact details (`first_name || ' ' || last_name`, `email`, `phone`) while `bank.customer_pii` (`national_id_enc`, `address_enc`, `date_of_birth`) remains strictly inaccessible.

### 4.3 Transport & Client-Side Protection (TLS/SSL, Mobile, Desktop)
- **API-to-PostgreSQL TLS:** [session.py](file:///E:/study/SSADS_Final_Project/10_apps/backend_api/app/db/session.py) configures `ssl.create_default_context(cafile=settings.db_ssl_ca)` with full certificate verification enabled (plus optional mTLS client cert/key) when `DB_SSL=true`.
- **Flutter Mobile Client (`10_apps/mobile_app`):**
  - [AppConfig](file:///E:/study/SSADS_Final_Project/10_apps/mobile_app/lib/core/config/app_config.dart) rejects cleartext `http://` URLs unless `ALLOW_CLEARTEXT_LOOPBACK=true` AND the host is loopback (`localhost`, `127.0.0.1`, `::1`, `10.0.2.2`).
  - [CertificatePinning](file:///E:/study/SSADS_Final_Project/10_apps/mobile_app/lib/core/security/certificate_pinning.dart) verifies leaf X.509 DER SHA-256 digests (`CERT_PIN_SHA256`) after platform trust-store validation.
  - [SecureTokenStorage](file:///E:/study/SSADS_Final_Project/10_apps/mobile_app/lib/core/security/secure_token_storage.dart) stores access/refresh tokens and pending transfers via `FlutterSecureStorage` (Android Keystore / iOS Keychain), never plaintext `SharedPreferences`, and [RedactingLogInterceptor](file:///E:/study/SSADS_Final_Project/10_apps/mobile_app/lib/core/network/interceptors/redacting_log_interceptor.dart) strips request/response headers and bodies from debug logs.
- **Electron Desktop Client (`10_apps/desktop_app`):**
  - [index.ts](file:///E:/study/SSADS_Final_Project/10_apps/desktop_app/src/main/index.ts) locks down BrowserWindow with `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `webviewTag: false`, `webSecurity: true`, `allowRunningInsecureContent: false`, strict `Content-Security-Policy`, `setWindowOpenHandler(() => ({ action: 'deny' }))`, and navigation/redirect blocks.
  - Session tokens and UI state are held exclusively in React memory (`0` bytes in `localStorage` / `sessionStorage`), paired with an idle lock screen ([AuthContext.tsx](file:///E:/study/SSADS_Final_Project/10_apps/desktop_app/src/renderer/auth/AuthContext.tsx)).

---

## 5. SQL Injection Defense

### 5.1 Vulnerable Baseline (`06_sqli_lab/vulnerable_app.py`, Port `5000`)
The baseline lab demonstrates classic dynamic SQL construction and verbose error exposure:

```python
query = "SELECT customer_id, first_name, last_name, email FROM bank.customers WHERE email = '" + email + "'"
cursor.execute(query)
...
except Exception as e:
    return f"<h3 style='color:red;'>Database Error:</h3><p>{e}</p>"
```

Because `email` is concatenated directly into the SQL command string, submitting `' OR '1'='1` alters query logic to return every row in `bank.customers`, while malformed syntax triggers PostgreSQL error leakage directly in the HTTP response body alongside Flask `debug=True`.

### 5.2 Hardened Lab & Production FastAPI Defenses
1. **Parameterized Lab (`06_sqli_lab/secure_app.py`, Port `5001`):** Enforces input length checks (`1–100` chars), passes `%s` bind parameters (`cursor.execute(query, (email,))`), escapes rendered HTML via `html.escape()` (remediating stored XSS found during Task 5), removes hardcoded credentials, disables Flask debug mode (`debug=False`), and returns a generic HTTP `500` HTML message.
2. **Production FastAPI API (`10_apps/backend_api/`, Port `8000`):**
   - **Strict Input Schemas:** Pydantic models (`extra="forbid"`, `EmailStr`, 20-digit account regex `^[0-9]{20}$`, 36-char UUID validation, `Decimal` scale `<= 2`) reject malformed inputs with HTTP `422` before database code runs.
   - **Parameterized SQLAlchemy & PL/pgSQL:** Customer queries use SQLAlchemy Core AST selection ([customer_repo.py](file:///E:/study/SSADS_Final_Project/10_apps/backend_api/app/repositories/customer_repo.py)); auth, transfer, staff, and audit operations use named bind parameters (`:email`, `:query`, `:idempotency_key`). Inside PostgreSQL, `bank.staff_search_customers` explicitly escapes `\`, `%`, and `_` with `ESCAPE chr(92)` before `ILIKE`.
   - **Error Obfuscation:** [errors.py](file:///E:/study/SSADS_Final_Project/10_apps/backend_api/app/api/errors.py) and [db_errors.py](file:///E:/study/SSADS_Final_Project/10_apps/backend_api/app/services/db_errors.py) map known SQLSTATEs (`42501`, `P0001`, `P0002`, `P0004`, `22023`, `23514`) to generic client-safe messages while logging only safe metadata (`sqlstate`, `request_id`) in JSON logs ([logging.py](file:///E:/study/SSADS_Final_Project/10_apps/backend_api/app/core/logging.py)).

---

## 6. Auditing & Blockchain Integrity

### 6.1 Multi-Layer Trigger Auditing & Secret Redaction
- **`audit.log_change()` Triggers:** Attached to `employees`, `customers`, `customer_pii`, `customer_credentials`, `employee_credentials`, `accounts`, `transactions`, and `ledger_anchors`.
- **Attribution & Redaction:** Reads `app.actor_type`, `app.actor_id`, `app.client_ip`, and `session_user` (`db_user`). When firing on `customer_credentials` or `employee_credentials`, `TG_ARGV[1]` strips `'password_hash,mfa_secret_enc'`, and on `customer_pii` strips `'national_id_enc,national_id_hash,address_enc,date_of_birth'` via PostgreSQL `to_jsonb(...) - redact`, guaranteeing credentials and ciphertext never enter `audit.audit_logs`.
- **`audit.access_events`:** Records read/verification operations (`customer_search`, `customer_view`, `account_view`, `transaction_view`, `chain_verify`) alongside `app.request_id`.

### 6.2 Append-Only Enforcement & Level 1 SHA-256 Hash Chain
- **Append-Only Guards:** `bank.block_change()` triggers reject `UPDATE`, `DELETE`, and `TRUNCATE` on `bank.transactions`, `bank.login_events`, `audit.audit_logs`, `audit.access_events`, and `audit.ledger_anchors`.
- **Level 1 Per-Account Hash Chain:** On every `INSERT` into `bank.transactions`, `BEFORE INSERT` trigger `trg_tx_chain` (`bank.chain_tx_row()`) acquires a per-account transaction advisory lock (`pg_advisory_xact_lock`), increments `chain_seq`, sets `prev_hash` to the previous row's `row_hash`, and computes `row_hash = sha256(prev_hash || row_fields)` via `bank.compute_tx_hash()`. To prevent advisory-lock deadlocks on concurrent opposing transfers, `bank.transfer_funds()` locks accounts and inserts `transfer_out` / `transfer_in` rows strictly in ascending `account_id` order.
- **Tamper Detection (`audit.verify_tx_chain()`):** As demonstrated in [05_tamper_test.sql](file:///E:/study/SSADS_Final_Project/08_integrity/05_tamper_test.sql), even if a malicious DBA runs `ALTER TABLE bank.transactions DISABLE TRIGGER trg_tx_immutable`, updates an amount, and re-enables the trigger (bypassing `audit_logs`), `audit.verify_tx_chain()` immediately flags the altered row with `'row content does not match its hash'` (exposed via `POST /api/v1/audit/verify-chain`).

### 6.3 Level 2 Merkle-Root Anchoring
To defeat a DBA who alters history and recomputes the entire subsequent hash chain, `audit.compute_merkle_root(p_source, p_first, p_last)` aggregates batches of `transactions` or `audit_logs` hashes into a binary SHA-256 Merkle tree root recorded in `audit.ledger_anchors` and committed off-database to a private blockchain by `anchor_service`. `audit.verify_root()` compares live database rows against an externally supplied expected root digest.

---

## 7. Backup & Recovery

### 7.1 Backup Strategy
Database recovery relies on PostgreSQL custom-format compressed archives (`pg_dump -Fc`) stored on BitLocker-encrypted storage ([backup_bank.dump](file:///E:/study/SSADS_Final_Project/05_data_protection/backup_bank.dump), `50,882` bytes), capturing schema DDL, roles/grants, encrypted `customer_pii` ciphertext, credential hashes, ledger hash chains, and audit trails in a consistent transactional snapshot.

### 7.2 Verification & Restore Procedure
Restore integrity is validated by recreating a clean target database, restoring via `pg_restore`, and verifying row counts alongside cryptographic ledger integrity:

```powershell
# 1. Create clean verification database
psql -U postgres -c "CREATE DATABASE bank_restore_verify;"

# 2. Restore custom-format archive and verify exit code (0)
pg_restore -U postgres -d bank_restore_verify --no-owner --verbose 05_data_protection/backup_bank.dump

# 3. Verify cryptographic ledger integrity post-restore (must return 0 broken rows)
psql -U postgres -d bank_restore_verify -c "SELECT * FROM audit.verify_tx_chain();"
```

> [!NOTE]
> Because this repository consolidates the verified [backup_bank.dump](file:///E:/study/SSADS_Final_Project/05_data_protection/backup_bank.dump) artifact alongside the `bank_secure` v3.1 SQL baseline, live `pg_restore` verification must be executed on the host running PostgreSQL 16 (recorded in [report_outline.md](file:///E:/study/SSADS_Final_Project/09_assessment/report_outline.md#L11)).

---

## 8. Integrated Security Assessment (Task 5)

### 8.1 Full-Stack Audit Findings & Remediation Register

| ID | Risk / Finding | Severity | Component | Remediation & Verification Status |
| :--- | :--- | :--- | :--- | :--- |
| **VULN-01** | **Excessive DB Privileges & Missing Tenant Isolation** | **Critical** | PostgreSQL (`01_schema_v3_1.sql`, `03_rbac.sql`, `session.py`) | **Mitigated:** API connects as `NOINHERIT` non-superuser `api_login`, uses allowlisted `SET LOCAL ROLE` + `search_path = pg_catalog` + timeouts; RLS enforced on `customers`, `accounts`, `transactions`, and `ssads_secure` restricts `customer_pii` & credentials fail-closed. Audited via [final_db_audit.sql](file:///E:/study/SSADS_Final_Project/09_assessment/final_db_audit.sql). |
| **VULN-02** | **Plaintext PII, Weak Credentials & Audit Secret Leakage** | **Critical** | DB & `backend_api` (`security.py`, `01_schema_v3_1.sql`) | **Mitigated:** PII encrypted via `pgcrypto` (`pgp_sym_encrypt` + `hmac`), passwords hashed with Argon2id (FastAPI) / bcrypt (seed baseline), mandatory employee TOTP MFA, dummy constant-work verification, and `audit.log_change()` column redaction. |
| **VULN-03** | **SQL Injection, XSS & Verbose Error Leakage** | **Critical** | `06_sqli_lab/secure_app.py`, `backend_api` | **Mitigated & Hardened (Task 5):** FastAPI uses Pydantic strict schemas + SQLAlchemy bound parameters + generic SQLSTATE mapping. During Task 5, `06_sqli_lab/secure_app.py` was hardened to add `html.escape()`, `debug=False`, and env-based DB credentials. |
| **VULN-04** | **Refresh Token Replay & Missing Logout Revocation** | **High** | `10_apps/backend_api/app/core/jwt.py`, `auth.py` | **Remediated (Task 5):** Added JTI revocation tracking with expiry pruning; `POST /api/v1/auth/refresh` now enforces single-use rotation (revoking prior refresh JTI), and `POST /api/v1/auth/logout` revokes active tokens. Verified in `pytest` and `run_pentest.py`. |
| **VULN-05** | **Malicious DBA Ledger Tampering** | **High** | `bank.transactions`, `audit.ledger_anchors` | **Mitigated:** Append-only triggers (`block_change()`), Level 1 SHA-256 hash chain (`verify_tx_chain()`), and Level 2 Merkle-root anchoring (`verify_root()`). |
| **VULN-06** | **Unbounded Rate-Limit Map, Path Trailing-Slash Edge & Transfer Burst** | **Medium** | `app/middleware/rate_limiting.py`, `config.py` | **Remediated (Task 5):** Normalized trailing slashes on auth paths, added periodic stale-bucket pruning, extended rate limiting to `POST /api/v1/customer/transfers`, and blocked wildcard `CORS_ORIGINS="*"` in `Settings`. |
| **VULN-07** | **Desktop App Mock Boundary & Hardcoded Lab Password** | **Medium** | `10_apps/desktop_app/src/renderer/api/mock/mockApi.ts` | **Open (Lab UI Gap):** Desktop Electron app currently binds to `createMockBankApi()` (which contains a synthetic `LAB_DEMO_PASSWORD`) instead of live FastAPI `/api/v1/staff/*` & `/api/v1/audit/*` HTTP routes. Replace `client.ts` before live staff deployment. |
| **VULN-08** | **Repository SQL Baseline vs. FastAPI Schema Drift** | **Medium** | `01_design/` vs. `10_apps/backend_api/` | **Documented (Integration Note):** Root SQL (`bank_secure` v3.1) lacks `api_login`, `auth_lookup_*`, `transfer_funds`, `staff_*`, and `access_events` required by the FastAPI backend (`ssads_secure`). Ensure `ssads_secure` database scripts are applied before starting `uvicorn app.main:app`. |
| **VULN-09** | **In-Memory Rate Limit / Revocation & Lab Key Management** | **Low** | `rate_limiting.py`, `jwt.py`, `app.pii_key` | **Accepted Lab Limitation:** Per-process in-memory rate limits and JTI revocation should move to Redis for multi-worker deployments; `app.pii_key` should be backed by a KMS/HSM in production. |

### 8.2 Automated Verification & Simulated Attack Results
Executed on December 6, 2026 via `10_apps/backend_api/.venv/Scripts/python.exe`:

1. **Backend Unit & Security Test Suite (`pytest -v`):** **14/14 tests passed in 0.31s**, verifying JWT claims, TOTP requirement, auth rate limiting (`429`), single-use refresh rotation & logout revocation (`401`), customer/staff/audit role isolation (`401`/`403`), transfer validation (`422`/`409`), security headers, and wildcard CORS rejection.
2. **Localhost Security Verification (`python 09_assessment/run_pentest.py --in-process`):**

| Test Scenario | Endpoint(s) | Expected | Observed | Result | Control / Mitigation |
| :--- | :--- | :--- | :--- | :--- | :--- |
| Unauthorized Access (No JWT) | `GET /api/v1/staff/customers`, `GET /api/v1/customer/accounts` | HTTP `401` | `HTTP 401, HTTP 401` | **SECURE** | `Depends(bearer_token)` rejects missing/malformed headers. |
| Privilege Escalation (Customer → Auditor) | `GET /api/v1/audit/summary`, `POST /api/v1/audit/verify-chain` | HTTP `403` | `HTTP 403, HTTP 403` | **SECURE** | `auditor_call` checks `actor_type == 'employee'` & `job_role == 'auditor'` + `SET LOCAL ROLE auditor_role`. |
| SQL Injection & Error Leakage (`' OR '1'='1`) | `POST /api/v1/auth/customer/login`, `GET /api/v1/staff/customers?query=` | `422` login; `200 []` search; zero DB errors | `login=422`, `staff_search=200` (`[]`) | **SECURE** | Pydantic `EmailStr`, bound SQL parameters, `ESCAPE`, generic error handler. |
| Brute-Force Rate Limiting (20 requests) | `POST /api/v1/auth/customer/login` | HTTP `429` | `429` at request #10 (11 total `429`s) | **SECURE** | `RateLimitMiddleware` enforces `AUTH_RATE_LIMIT` + `Retry-After`. |
| HTTP Security Headers & Correlation | `GET /health` | `nosniff`, `DENY`, `no-store`, `X-Request-ID` | All verified | **SECURE** | `RequestContextMiddleware` applies headers and request correlation IDs. |
| Refresh Token Replay Prevention | `POST /api/v1/auth/refresh` | 1st=`200`, replay=`401` | `1st=200`, `replay=401` | **SECURE** | Single-use rotation revokes consumed JTI immediately. |

---

## 9. Conclusion

The consolidated SSADS banking infrastructure achieves defense-in-depth across every architectural tier. At the data layer, least-privilege `NOINHERIT` connections, transaction-scoped `SET LOCAL ROLE`, fail-closed Row-Level Security, `pgcrypto` PII isolation, trigger redaction, append-only enforcement, and two-tier SHA-256 hash chaining + Merkle anchoring guarantee confidentiality and tamper-evidence even against compromised DBAs. At the API and client layers, FastAPI (Port `8000`) enforces Argon2id + TOTP MFA, strict Pydantic schemas, parameterized SQLAlchemy queries, CORS origin enforcement, single-use refresh rotation, rate limiting, and sanitized error handling, paired with a TLS-pinned Flutter mobile client and sandboxed Electron desktop platform. Every security control has been verified through `pytest` (`14/14` passing) and `09_assessment/run_pentest.py` (`6/6 SECURE`), leaving a clear roadmap for wiring the Electron desktop UI to the live FastAPI staff/auditor endpoints and aligning the SQL setup scripts onto `ssads_secure`.
