# Final Comprehensive Technical Report
## Design, Hardening, Implementation, and Integrated Security Audit of the SSADS Banking Database Infrastructure

**Module:** Secure Systems Administration & Database Security (M1 Cybersecurity)  
**Target Environment:** PostgreSQL 16 (`ssads_secure`), Async FastAPI Middleware (`Port 8000`), Standalone Auditor Dashboard (`Port 5003`), Electron Staff Desktop App, Flutter Mobile App, and Isolated SQLi Lab (`ssads_baseline`, Ports `5000`/`5001`)  
**Repository Root:** `E:\study\SSADS_Final_Project`  
**Policy Compliance:** Strictly synthetic laboratory identities (`scripts/synthetic_identities.py`); isolated non-production test environments only.

---

## Executive Summary

Over the four-phase **SSADS** project lifecycle, a deliberately vulnerable baseline banking infrastructure (`ssads_baseline`—characterized by excessive `PUBLIC` and application privileges, plaintext national identification numbers and passwords, zero row-level isolation, SQL injection via string concatenation, missing audit telemetry, and mutable financial ledgers) was re-engineered from the ground up into a defense-in-depth platform anchored on **PostgreSQL 16 (`ssads_secure`)**.

The production-hardened target architecture eliminates direct database access by clients or overly permissive middleware roles. Every FastAPI API request and Auditor Dashboard session connects strictly as `api_login` (`LOGIN NOINHERIT NOBYPASSRLS`), switching inside each transaction to a task-specific `NOLOGIN` role (`api_auth`, `api_customer`, `api_staff`, or `auditor_role`) with transaction-local PostgreSQL GUCs (`SET LOCAL ROLE` and `set_config(..., true)`). Sensitive PII is isolated in `bank.customer_pii` and encrypted with `pgcrypto`, authentication relies on OWASP-tuned **Argon2id** (`19 MiB`) paired with **PyOTP TOTP MFA** and short-lived **HS256 JWTs**, and ledger immutability is guaranteed by append-only triggers plus a Level 1 per-account **SHA-256 hash chain** (`audit.verify_tx_chain()`) with Level 2 **Merkle-root anchoring** (`audit.ledger_anchors`). Integrated testing achieved **14 / 14 passing pytest cases** against live PostgreSQL (`ssads_test`), **8 / 8 `SECURE` outcomes** on the automated penetration test suite, **10 / 10 `FALSE` least-privilege proofs** on `ssads_secure`, and **23 / 23 passing Vitest checks** alongside clean Electron production builds.

---

## 1. Introduction

### 1.1 Project Context & Financial Institution Scenario

Modern retail banking systems process high-value transactions, personally identifiable information (PII), authentication secrets, and regulatory compliance logs concurrently across multiple channels. In the SSADS scenario, a regional financial institution operates:

1. **Customer Channel:** A Flutter mobile banking client enabling customers to register, sign in (with optional 6-digit TOTP MFA), view balances and masked account identifiers, inspect ledger history, and execute idempotent money transfers.
2. **Back-Office & Oversight Channel:** An Electron React/TypeScript Staff Desktop Platform tailored to scoped internal job roles (`customer_service`, `teller`, `manager`, and `auditor`) and a dedicated read-only web Auditor Monitoring Dashboard (`Port 5003`).
3. **Core Data Engine:** A PostgreSQL 16 relational database managing customer identities, encrypted KYC attributes, credentials, accounts, append-only transactions, authentication telemetry, and forensic audit trails.

### 1.2 Baseline Threats & Security Transformation Narrative

During Week 1 baseline analysis (preserved for controlled comparison in `06_sqli_lab/00_baseline_schema.sql` and `06_sqli_lab/01_baseline_seed.sql`), the legacy `ssads_baseline` system exhibited six systemic weaknesses highlighted in the SSADS Project Specification:

| Baseline Defect (`ssads_baseline`) | Concrete Technical Vulnerability | Hardened `ssads_secure` Transformation |
| :--- | :--- | :--- |
| **Excessive Privileges** | `baseline_app` granted `ALL PRIVILEGES` on all `public.*` tables & sequences (`00_baseline_schema.sql`). | Segregated `api_login` (`NOINHERIT`, zero direct tables) + `SET LOCAL ROLE` + RLS + `SECURITY DEFINER` encapsulation. |
| **Plaintext PII & Secrets** | `national_id`, `address`, and `password_text` stored unencrypted in `public.customers`, `customer_credentials`, and `employees`. | Isolated `bank.customer_pii` sealed via `pgp_sym_encrypt` + SHA-256 HMAC; credentials hashed via Argon2id + encrypted TOTP MFA. |
| **No Multi-Tenant Isolation** | Any session or query can enumerate every customer's balance and transactions (`0` RLS policies). | PostgreSQL Row-Level Security (`customers_self`, `accounts_self`, `tx_self`) binding queries to `bank.current_customer_id()`. |
| **SQL Injection & Error Leaks** | Dynamic string concatenation (`"... WHERE email = '" + email + "'"`) leaking raw PostgreSQL tracebacks. | Strict SQLAlchemy Core bound parameters (`:param`), Pydantic v2 `extra='forbid'`, `ESCAPE '\'` LIKE guards, generic JSON errors. |
| **Absence of Forensic Auditing** | No `pgAudit`, no DML trigger trail, and minimal login logs without IP/outcome attribution. | Native PostgreSQL logging + `pgAudit` + redacted `audit.log_change()` triggers + immutable `audit.access_events`. |
| **Mutable Financial Ledger** | Historical transactions and balances can be silently `UPDATE`d or `DELETE`d even by an insider. | `bank.block_change()` triggers + Level 1 SHA-256 hash chain (`trg_tx_chain`) + Level 2 Merkle roots (`audit.ledger_anchors`). |

### 1.3 Overarching Architectural Goal

The goal of this transformation is to establish a **zero-trust, tamper-evident, and auditable banking infrastructure** where no single compromised tier—mobile client, desktop UI, FastAPI application process, or even a privileged insider attempting to disable database triggers—can read unauthorized PII silently or rewrite historical ledger state undetected.

```mermaid
flowchart LR
    Mobile["Flutter Mobile App<br/>(Customers — HTTPS / Pinning / Secure Storage)"] -->|Bearer JWT / HTTPS| FastAPI["FastAPI Backend (:8000)<br/>Argon2id + PyOTP + HS256 JWT + RateLimit"]
    Desktop["Electron Desktop Platform<br/>(Staff / Auditor — Strict CSP / In-Memory JWT)"] -->|Bearer JWT / 2-Step MFA| FastAPI
    Monitor["Auditor Dashboard (:5003)<br/>Read-Only Compliance UI"] -->|SET LOCAL ROLE auditor_role| DB[("PostgreSQL 16<br/>ssads_secure :5432")]
    FastAPI -->|"api_login (NOINHERIT)<br/>SET LOCAL ROLE + set_config(..., true)"| DB
    DB -->|"Batch Merkle Root Only"| Anchor["Anchor Service Role (Isolated)<br/>audit.ledger_anchors -> Private Blockchain"]
```

---

## 2. Database Architecture (Task 1)

### 2.1 Logical Schema Segregation (`bank` vs. `audit`)

To enforce clear separation of duties between operational banking data and forensic compliance evidence, `01_design/01_schema.sql` removes all default permissions on `public` (`REVOKE ALL ON SCHEMA public FROM PUBLIC`) and organizes objects into two dedicated schemas, later expanded with fine-grained staff access telemetry in `07_auditing/06_auditing.sql`:

- **`bank` Schema (8 Core Operational Tables):**
  1. `bank.employees`: Staff metadata (`employee_id`, `full_name`, case-insensitive `citext` `email`, `job_role CHECK (job_role IN ('dba','teller','customer_service','auditor','manager'))`, `department`, `db_username`, `is_active`, `hired_at`).
  2. `bank.customers`: Low-sensitivity profile fields (`customer_id`, `first_name`, `last_name`, `email`, `phone`, `status CHECK (status IN ('active','suspended','closed'))`, `created_at`).
  3. `bank.customer_pii`: High-sensitivity identity records strictly separated by 1:1 foreign key from `bank.customers` (`national_id_enc bytea`, `national_id_hash bytea UNIQUE`, `date_of_birth date`, `address_enc bytea`).
  4. `bank.customer_credentials`: Customer authentication store (`password_hash text` computed via Argon2id, `mfa_secret_enc bytea`, brute-force tracking `failed_attempts >= 0`, `locked_until`, `password_changed_at`).
  5. `bank.employee_credentials`: Separate employee authentication store with identical lockout and encrypted TOTP fields.
  6. `bank.accounts`: Customer financial accounts enforcing 20-digit formatting `CHECK (account_number ~ '^[0-9]{20}$')`, non-negative `balance numeric(15,2) CHECK (balance >= 0)`, `account_type IN ('checking','savings')`, `currency char(3)`, and `status IN ('active','frozen','closed')`.
  7. `bank.transactions`: Append-only financial ledger containing `transaction_id`, `account_id`, `counterpart_account_id`, `processed_by`, `idempotency_key uuid`, `tx_type`, positive `amount`, `balance_after`, `chain_seq`, `prev_hash bytea`, and `row_hash bytea`, with composite uniqueness `UNIQUE (account_id, idempotency_key)` and `UNIQUE (account_id, chain_seq)`.
  8. `bank.login_events`: Append-only authentication telemetry capturing `actor_type`, `actor_id`, `channel IN ('mobile','desktop')`, `success`, `reason`, and `client_ip inet`.
- **`audit` Schema (2 Core Schema Tables + 1 Access-Monitoring Extension = 3 Tables Total):**
  9. `audit.audit_logs` (`01_schema.sql`): Append-only forensic DML log recording `actor_type`, `actor_id`, `db_user`, `client_ip`, `action`, `table_name`, `record_id`, redacted `old_data jsonb`, and `new_data jsonb`.
  10. `audit.ledger_anchors` (`01_schema.sql`): Batch commitment table tracking `source IN ('transactions','audit_logs')`, ID range (`first_id`, `last_id`), `row_count`, `merkle_root bytea`, `chain_tx_id`, `block_number`, and `status`.
  11. `audit.access_events` (`07_auditing/06_auditing.sql`): Append-only record of sensitive back-office actions (`customer_search`, `customer_view`, `transaction_view`, `chain_verify`, `pii_reveal`, `account_status_change`, `csv_export`, `unauthorized_access`) linked to `request_id`.

*(Note: `01_schema.sql` establishes the 10 core domain and audit tables, while `06_auditing.sql` adds `audit.access_events` as the 11th RLS-protected table for sensitive read auditing.)*

### 2.2 Entity-Relationship Diagram

```mermaid
erDiagram
    EMPLOYEES ||--o| EMPLOYEE_CREDENTIALS : "authenticates via"
    EMPLOYEES ||--o{ TRANSACTIONS : "processed_by"
    CUSTOMERS ||--o| CUSTOMER_PII : "isolates encrypted KYC"
    CUSTOMERS ||--o| CUSTOMER_CREDENTIALS : "authenticates via"
    CUSTOMERS ||--o{ ACCOUNTS : "owns"
    ACCOUNTS ||--o{ TRANSACTIONS : "account_id / counterpart"
    TRANSACTIONS }o..|| LEDGER_ANCHORS : "merkle batch commitment"
    AUDIT_LOGS }o..|| LEDGER_ANCHORS : "merkle batch commitment"

    EMPLOYEES {
        bigint employee_id PK
        citext email UK
        text job_role
        boolean is_active
    }
    CUSTOMERS {
        bigint customer_id PK
        text first_name
        text last_name
        citext email UK
        text status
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
        int failed_attempts
        timestamptz locked_until
    }
    EMPLOYEE_CREDENTIALS {
        bigint employee_id PK,FK
        text password_hash
        bytea mfa_secret_enc
        int failed_attempts
        timestamptz locked_until
    }
    ACCOUNTS {
        bigint account_id PK
        bigint customer_id FK
        text account_number UK
        numeric balance
        text status
    }
    TRANSACTIONS {
        bigint transaction_id PK
        bigint account_id FK
        uuid idempotency_key
        numeric amount
        bigint chain_seq
        bytea prev_hash
        bytea row_hash
    }
    LOGIN_EVENTS {
        bigint event_id PK
        text actor_type
        bigint actor_id
        text channel
        boolean success
    }
    AUDIT_LOGS {
        bigint log_id PK
        text actor_type
        text db_user
        text action
        jsonb new_data
    }
    ACCESS_EVENTS {
        bigint event_id PK
        bigint actor_id
        text action
        text object_type
    }
    LEDGER_ANCHORS {
        bigint anchor_id PK
        text source
        bytea merkle_root
        text status
    }
```

### 2.3 Role-Based Access Control (RBAC) & Ephemeral Privilege Switching

Implemented across `03_rbac/03_rbac.sql` and `10_apps/backend_api/app/db/transaction_context.py`, the RBAC design obeys strict **Separation of Duties** and **Zero Ambient Privilege**:

1. **`api_login` (`LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS CONNECTION LIMIT 30`):** The sole database login credential held by the FastAPI connection pool and Auditor Dashboard. Because `NOINHERIT` is active and direct table `SELECT`/`INSERT`/`UPDATE`/`DELETE` privileges are revoked from `api_login` and `PUBLIC`, a compromised idle connection cannot read or alter any business table.
2. **`api_auth` (`NOLOGIN`):** Granted `EXECUTE` strictly on authentication and self-registration functions (`bank.auth_lookup_*`, `bank.auth_register_*`, `bank.auth_record_login`). Zero table permissions exist.
3. **`api_customer` (`NOLOGIN`):** Granted `SELECT` on `bank.customers`, `bank.accounts`, and `bank.transactions` (all gated by Row-Level Security) plus `EXECUTE` on `bank.current_customer_id()` and `bank.transfer_funds(...)`. Denied all access to `bank.customer_pii`, credential tables, `bank.employees`, and `audit.*`.
4. **`api_staff` (`NOLOGIN`):** Holds **zero direct table privileges**. In `03_rbac/04_rls.sql`, permissive direct-table staff policies (`customers_staff`, `accounts_staff`, `tx_staff`) are explicitly dropped so staff reads, status changes, teller transfers, and manager PII reveals execute solely via masked `SECURITY DEFINER` procedures.
5. **`auditor_role` (`NOLOGIN`):** Granted read-only `SELECT` on `bank.login_events`, `audit.audit_logs`, `audit.access_events`, and `audit.ledger_anchors`, plus `EXECUTE` on `audit.verify_tx_chain()`, `audit.compute_merkle_root()`, and `audit.verify_root()`.
6. **Isolated Roles (`dba_role` and `anchor_service`):** Deliberately **never granted** to `api_login`, preventing privilege escalation from the application layer to `BYPASSRLS` or blockchain anchor tampering.

Every FastAPI transaction enforces an allowlisted `SET LOCAL ROLE` statement alongside transaction-scoped `set_config(..., true)` settings (which PostgreSQL automatically resets on `COMMIT` or `ROLLBACK` before returning the pooled connection):

```python
# Excerpt from 10_apps/backend_api/app/db/transaction_context.py
await conn.execute(text("SELECT set_config('search_path', 'pg_catalog', true)"))
await conn.execute(text("SELECT set_config('app.actor_type', :value, true)"), {"value": actor_type})
await conn.execute(text("SELECT set_config('app.actor_id', :value, true)"), {"value": str(actor_id or "")})
await conn.execute(text("SELECT set_config('app.customer_id', :value, true)"), {"value": str(customer_id or "")})
await conn.execute(text("SET LOCAL ROLE api_customer"))
```

### 2.4 Row-Level Security (RLS) for Customer Tenant Isolation

Every customer table enables PostgreSQL Row-Level Security (`01_design/01_schema.sql`), while `03_rbac/04_rls.sql` extends RLS to all PII, credential, employee, login, and audit tables (denying direct reads cleanly unless an explicit policy grants access):

```sql
-- From 01_design/01_schema.sql: Binding api_customer queries to app.customer_id
CREATE OR REPLACE FUNCTION bank.current_customer_id() RETURNS bigint
LANGUAGE sql STABLE
SET search_path = pg_catalog
AS $$ SELECT NULLIF(current_setting('app.customer_id', true), '')::bigint $$;

ALTER TABLE bank.customers    ENABLE ROW LEVEL SECURITY;
ALTER TABLE bank.accounts     ENABLE ROW LEVEL SECURITY;
ALTER TABLE bank.transactions ENABLE ROW LEVEL SECURITY;

CREATE POLICY customers_self ON bank.customers FOR SELECT TO api_customer
    USING (customer_id = bank.current_customer_id());

CREATE POLICY accounts_self ON bank.accounts FOR SELECT TO api_customer
    USING (customer_id = bank.current_customer_id());

CREATE POLICY tx_self ON bank.transactions FOR SELECT TO api_customer
    USING (account_id IN (SELECT account_id FROM bank.accounts
                          WHERE customer_id = bank.current_customer_id()));
```

When `04_test_access.sql` switches role to `api_customer` with `app.customer_id = '1'` and queries `bank.accounts WHERE customer_id = 2`, PostgreSQL filters the foreign tenant's rows invisibly (`0 rows`), while direct queries to `bank.customer_pii` raise `ERROR: permission denied for table customer_pii`. Note that the evidence capture below reflects the earlier `bank_secure` validation run covering `04_test_access.sql` before repository consolidation onto `ssads_secure`:

![RBAC, RLS, Redaction, and Hash Chain Verification in psql](../evidence/Screenshot%202026-12-05%20235947.png)

---

## 3. Security Hardening (Task 1)

### 3.1 Evolution from Baseline Excessive Privileges to Least Privilege

In the baseline database (`06_sqli_lab/00_baseline_schema.sql`), the application role `baseline_app` received blanket `GRANT USAGE, CREATE ON SCHEMA public` and `GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public`. Any SQL injection or application flaw automatically inherited unrestricted read/write/truncate power across all customer PII, balances, and credentials.

In `ssads_secure`:
- `PUBLIC` schema `CREATE` and `bank`/`audit` schema access are stripped (`REVOKE ALL`).
- All `SECURITY DEFINER` routines pin deterministic `SET search_path = pg_catalog, ...` (neutralizing schema-shadowing / search-path hijacking attacks) and have `EXECUTE` revoked from `PUBLIC`.
- `scripts/apply_schema.py` supports `--lock-connect`, executing `REVOKE CONNECT ON DATABASE ssads_secure FROM PUBLIC` and `GRANT CONNECT ON DATABASE ssads_secure TO api_login`.
- Pooled FastAPI sessions enforce strict timeouts (`STATEMENT_TIMEOUT_MS=5000`, `LOCK_TIMEOUT_MS=2000`) per transaction.

### 3.2 Database Transport & Authentication Hardening (`postgresql.conf` & `pg_hba.conf`)

Documented in [hardening_guide.md](file:///E:/study/SSADS_Final_Project/04_hardening/hardening_guide.md), PostgreSQL 16 host hardening eliminates weak `md5`/`trust` rules and unencrypted TCP traffic:

1. **TLS 1.2+ & SCRAM-SHA-256 (`postgresql.conf`):**
   ```ini
   listen_addresses = 'localhost'
   ssl = on
   ssl_cert_file = 'C:/Program Files/PostgreSQL/16/data/server.crt'
   ssl_key_file = 'C:/Program Files/PostgreSQL/16/data/server.key'
   ssl_min_protocol_version = 'TLSv1.2'
   ssl_prefer_server_ciphers = on
   password_encryption = scram-sha-256
   ```
   FastAPI natively supports mutual/verified TLS (`DB_SSL=true`, `DB_SSL_CA`, `DB_SSL_CERT`, `DB_SSL_KEY` inside `10_apps/backend_api/app/db/session.py`), while loopback lab development can run locally over `localhost`.

2. **Host-Based Access Control (`pg_hba.conf`):** Rejects non-SSL connections first (`hostnossl ... reject`), restricts `ssads_secure` exclusively to `127.0.0.1/32` and `::1/128` via `hostssl` + `scram-sha-256` for `postgres` and `api_login`, and drops all external origins:
   ```text
   hostnossl all           all             0.0.0.0/0               reject
   hostnossl all           all             ::/0                    reject
   hostssl ssads_secure    postgres        127.0.0.1/32            scram-sha-256
   hostssl ssads_secure    api_login       127.0.0.1/32            scram-sha-256
   host    all             all             0.0.0.0/0               reject
   ```

### 3.3 Windows Operating System & Service Hardening

- **Full-Disk Encryption (Data at Rest):** Windows BitLocker Drive Encryption (`AES-256` with TPM protector) safeguards raw table files under `C:\Program Files\PostgreSQL\16\data\`, WAL logs, and binary backup archives (`backup_bank.dump`).
- **Windows Defender Firewall Isolation:** Explicit inbound block rule on TCP port `5432` across Public and Domain profiles (`New-NetFirewallRule -DisplayName "PostgreSQL Restrict 5432" ...`) limits exposure strictly to loopback.
- **NTFS ACL Least Privilege (`icacls`):** Removes inherited `Users` and `Authenticated Users` permissions on PostgreSQL `bin/`, `data/`, and private key `server.key`, granting read/control exclusively to `NT SERVICE\postgresql-x64-16`, `Administrators`, and `SYSTEM`.

### 3.4 Application & Frontend Security Controls

- **FastAPI Middleware (`10_apps/backend_api`):** Wildcard CORS `*` is rejected by `Settings.cors_origin_list`; HTTP responses attach `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, and `Cache-Control: no-store` (`RequestContextMiddleware`); auth/transfer endpoints apply sliding-window throttling (`RateLimitMiddleware`, HTTP `429 Retry-After`); and HS256 JWT tokens include short access expiry (`15m`), refresh token rotation (`8h`), single-use `5m` MFA challenge tokens, `alg:none` rejection, and `jti` denylisting on logout/refresh.
- **Desktop & Mobile Client Hardening:** Electron executes with `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, strict CSP headers (`connect-src 'self' http://127.0.0.1:8000 http://localhost:8000`), and module-memory-only JWT storage (`client.ts`). Flutter enforces HTTPS by default (requiring explicit `--dart-define=ALLOW_CLEARTEXT_LOOPBACK=true` only for loopback lab hosts), leaf certificate SHA-256 pinning (`CertificatePinning`), and `FlutterSecureStorage` token persistence.

---

## 4. Advanced Data Protection (Task 2)

### 4.1 Column-Level PII Encryption & Key Governance (`pgcrypto`)

Inside `05_data_protection/05_data_protection.sql`, raw `pgcrypto` encryption/decryption functions (`pgp_sym_encrypt`, `pgp_sym_decrypt`, `hmac`, etc.) are explicitly revoked from `PUBLIC`. Access occurs strictly through encapsulated `SECURITY DEFINER` helpers `bank.seal_text(text)` and `bank.hmac_text(text)`, keyed by the transaction-local parameter `current_setting('app.pii_key')` supplied dynamically by FastAPI per transaction—never stored inside any database table:

```sql
CREATE OR REPLACE FUNCTION bank.seal_text(p_plain text)
RETURNS bytea
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
    SELECT public.pgp_sym_encrypt(p_plain, current_setting('app.pii_key'))
$$;
```

Thus, national ID numbers and physical addresses in `bank.customer_pii` are stored exclusively as PGP symmetric ciphertext (`bytea`) alongside a keyed SHA-256 HMAC digest (`national_id_hash`) supporting indexed uniqueness without exposing plaintext. Even an administrator inspecting raw storage sees only opaque binary blobs:

![Encrypted National ID in pgAdmin on ssads_secure](../evidence/Screenshot%202026-12-06%20051748.png)

### 4.2 Argon2id Password Storage & TOTP Multi-Factor Authentication

To mitigate GPU/ASIC brute-force attacks, `10_apps/backend_api/app/core/security.py` implements **Argon2id** tuned to the OWASP Password Storage Cheat Sheet profile (`time_cost=2`, `memory_cost=19456` [19 MiB], `parallelism=1`, `hash_len=32`, `salt_len=16`, `type=Type.ID`), combined with:

- **Constant-Work Timing Countermeasure:** Missing or locked accounts trigger `consume_dummy_check()`, running an Argon2id check and dummy TOTP verify (`DUMMY_TOTP_SECRET`) to neutralize username-enumeration timing differences.
- **Brute-Force Lockout:** Five consecutive failures increment `failed_attempts` and lock credentials for 15 minutes (`bank.auth_register_*_failure`).
- **2-Step Desktop MFA:** Employee registration (`POST /api/v1/auth/register`) provisions a base32 TOTP secret sealed in `mfa_secret_enc`. Signing into the Desktop App validates password credentials via `/api/v1/auth/employee/login-challenge` (issuing a 5-minute single-use `mfa_challenge` JWT) followed by 6-digit `pyotp.TOTP(...).verify(code, valid_window=1)` in `/api/v1/auth/employee/verify-mfa`.

![Desktop Staff Sign-Up and Two-Factor Authentication Flow](../evidence/Screenshot%202026-12-06%20050233.png)

![Desktop Staff Customer Directory (Branch Manager)](../evidence/desktop_manager_customers.png)

### 4.3 Dynamic Data Masking & Reason-Tracked Manager PII Reveal

In `07_auditing/06_auditing.sql`, `api_staff` has zero direct privileges on `bank.customers`, `bank.accounts`, or `bank.customer_pii`. All employee workflows run inside `SECURITY DEFINER` database functions that read the employee's active `job_role` directly from `bank.employees`:

- **`customer_service`:** Names masked to initials (`A*** B***`), emails redacted (`a***@example.com`), phones masked (`***0001`), account numbers masked (`****************0001`), and monetary balances/amounts returned strictly as `NULL`.
- **`teller`:** Retains masked identity/account strings while viewing balances (`48,250.00 DZD`) and executing idempotent atomic account transfers (`bank.staff_transfer_funds` locking rows in ascending `account_id` order).
- **`manager`:** Views customer detail summaries cleanly while keeping default UI masking active (`a***@example.com`, `•••• •••• 0001`) and may invoke `bank.staff_reveal_pii(p_customer_id, p_field, p_reason)` (minimum 10-character UI / 5-character DB justification required), decrypting `national_id_enc` or `address_enc` for 15 seconds while writing a permanent `pii_reveal` event (`Audit record 21`) to `audit.access_events`:

![Desktop Manager PII Reveal with Auto-Hide Timer and Immutable Audit Trail](../evidence/desktop_manager_pii_reveal.png)

*(Note: Interactive Flutter Mobile screenshots remain pending execution on a workstation with the Flutter SDK installed; all mobile REST/RLS endpoints were verified live against FastAPI `:8000` and PostgreSQL `ssads_secure`.)*

### 4.4 Backup Encryption & Recovery Verification

Logical disaster recovery relies on PostgreSQL custom compressed dumps (`pg_dump -Fc`) stored on BitLocker-encrypted volumes (`05_data_protection/backup_bank.dump`). During Phase 2 recovery testing, the database was dropped (`DROP DATABASE ... WITH (FORCE)`), recreated, decrypted/renamed from `.dump.enc`, and restored cleanly via `pg_restore`, followed by verifying row counts and transaction hash-chain integrity:

![Transaction Count and Hash-Chain Check Before Recovery](../evidence/Screenshot%202026-12-06%20001811.png)

![pg_restore Recovery Test Workflow](../evidence/Screenshot%202026-12-06%20001832.png)

---

## 5. SQL Injection Analysis & Defense (Task 3)

### 5.1 Root Cause & Exploitation Mechanics (`06_sqli_lab/vulnerable_app.py`)

To demonstrate SQL injection safely using only synthetic records inside `ssads_baseline` (`LAB_ACK=local-synthetic-only` guardrail enforced at startup), `06_sqli_lab/vulnerable_app.py` (Port `5000`) constructs an unsanitized query via direct string concatenation and exposes raw database exceptions in HTTP responses:

```python
# Deliberately vulnerable baseline code (06_sqli_lab/vulnerable_app.py)
query = "SELECT customer_id, first_name, last_name, email FROM public.customers WHERE email = '" + email + "'"
cursor.execute(query)
```

1. **Normal Lookup (`email=john.doe@example.com`):** Returns a single authorized matching customer record:

   ![Vulnerable App Normal Query Behavior](../evidence/Screenshot%202026-12-06%20000644.png)

2. **Error-Based SQL Injection (`email='`):** An unbalanced single quote closes the SQL string literal early, leaking raw PostgreSQL syntax internals and underlying schema/table identifiers (`LINE 1: ... FROM bank.customers WHERE email = '''`):

   ![Vulnerable App Single-Quote Error Leakage](../evidence/Screenshot%202026-12-06%20000709.png)

3. **Tautology Data Exfiltration (`email=' OR '1'='1`):** Rewrites the `WHERE` predicate into an always-true condition, dumping all stored customer records in one unauthenticated HTTP request:

   ![Vulnerable App Tautology Injection Dump](../evidence/Screenshot%202026-12-06%20000732.png)

4. **Time-Based Blind / Stacked Query Probe (`email='; SELECT pg_sleep(5); --`):** Injecting statement delimiters and delay primitives causes the query interpreter to execute secondary statements or trigger unhandled tuple unpack exceptions revealing application internals:

   ![Vulnerable App Stacked / Blind SQLi Error](../evidence/Screenshot%202026-12-06%20000802.png)

### 5.2 Defense Architecture (`secure_app.py` & FastAPI Backend)

Replacing concatenation with bound parameters, strict validation, and database privilege separation completely neutralizes both error-based and boolean/time-based injections across `06_sqli_lab/secure_app.py` (Port `5001`) and `10_apps/backend_api`:

1. **Bound Parameterization + `LIKE` Metacharacter Escaping:** In `secure_app.py`, queries connect as `api_login`, issue `SET LOCAL ROLE api_staff;`, and pass user strings strictly as `%s` bind parameters into `bank.staff_search_customers(%s, 20, 0)`. Inside PL/pgSQL (`07_auditing/06_auditing.sql`), wildcards `%`, `_`, and `\` are explicitly escaped before `ILIKE ... ESCAPE v_escape`.
2. **FastAPI Pydantic v2 Validation:** Every request body uses `ConfigDict(extra="forbid")` rejecting unexpected properties (HTTP `422`), strict regex/range constraints (`pattern=r"^[0-9]{20}$"` for account numbers, `EmailStr`, bounded `limit`/`offset`), and SQLAlchemy Core `:named` bind parameters across every repository module.
3. **Zero Information Leakage:** FastAPI's `install_error_handlers` (`10_apps/backend_api/app/api/errors.py`) logs `sqlstate` internally while returning generic JSON messages (`"Internal server error."`, `"Invalid request."`) with a correlation `request_id`.

Verified in the hardened SQLi lab (`Port 5001`), submitting both `' OR '1'='1` and `'` treats the entire payload strictly as a literal data value, returning `No customer found.` with zero syntax leakage:

![Hardened App Blocking Tautology Injection](../evidence/Screenshot%202026-12-06%20001007.png)

![Hardened App Blocking Quote Probe Without Error Leak](../evidence/Screenshot%202026-12-06%20001014.png)

---

## 6. Auditing, Monitoring & The Blockchain Layer (Task 4)

### 6.1 Multi-Layer Logging & Trigger-Based Audit Redaction

Comprehensive observability spans database engine logging, object auditing, trigger forensics, and API access tracking:

- **Native PostgreSQL & `pgAudit` Configuration (`hardening_guide.md`):** Enables `log_connections = on`, `log_disconnections = on`, `log_statement = 'all'`, detailed prefix `%m [%p] %q%u@%d/%a `, and `pgAudit` directives (`shared_preload_libraries = 'pgaudit'`, `pgaudit.log = 'write, ddl, role, misc'`, `pgaudit.log_parameter = on`, `pgaudit.log_relation = on`) to capture DDL changes such as `ALTER TABLE ... DISABLE TRIGGER`.
- **Forensic DML Triggers (`audit.log_change()`):** Attached to `employees`, `customers`, `customer_pii`, `customer_credentials`, `employee_credentials`, `accounts`, `transactions`, and `ledger_anchors`. Triggers read `app.actor_type`, `app.actor_id`, and `app.client_ip` (`inet`) while subtracting confidential columns (`password_hash,mfa_secret_enc` and `national_id_enc,national_id_hash,address_enc,date_of_birth`) via JSONB `-` subtraction (`to_jsonb(NEW) - redact`). As verified live in pgAdmin on `ssads_secure`, credential events omit all password hashes and MFA secrets:

  ![Redacted Credential Audit Trail in pgAdmin (ssads_secure)](../evidence/Screenshot%202026-12-06%20051808.png)

- **Sensitive Read Telemetry (`audit.access_events`):** Records staff searches, customer views, ledger reads, manager PII reveals, and account status freezes in an immutable `auditor_role`-only table.

### 6.2 Blockchain Integrity Layer (Append-Only Triggers + SHA-256 Hash Chain + Merkle Roots)

Audit triggers alone cannot stop a compromised superuser/DBA from temporarily executing `ALTER TABLE bank.transactions DISABLE TRIGGER ...` to rewrite financial history. `ssads_secure` defeats this threat using two cryptographic defense layers (`01_design/01_schema.sql`):

1. **Append-Only Enforcement:** `bank.block_change()` prevents `UPDATE`, `DELETE`, and `TRUNCATE` on `bank.transactions`, `bank.login_events`, `audit.audit_logs`, `audit.access_events`, and `audit.ledger_anchors`.
2. **Level 1 Per-Account SHA-256 Hash Chain (`trg_tx_chain`):** On every transaction insert, `bank.chain_tx_row()` acquires `pg_advisory_xact_lock(hashtextextended('ledger:' || NEW.account_id::text, 0))` (matching the ascending `account_id` lock order inside `bank.transfer_funds` and `bank.staff_transfer_funds` to eliminate deadlocks), assigns sequential `chain_seq`, sets `prev_hash` to the account's previous `row_hash`, and computes a canonical SHA-256 digest `row_hash` covering all immutable transaction attributes and UTC microsecond timestamp.

   ![Linked SHA-256 Transaction Chain in ssads_secure](../evidence/Screenshot%202026-12-06%20052054.png)

3. **Integrity Verification Function (`audit.verify_tx_chain()`):**

   ```sql
   -- Verbatim integrity verifier from 01_design/01_schema.sql
   CREATE OR REPLACE FUNCTION audit.verify_tx_chain()
   RETURNS TABLE (account_id bigint, transaction_id bigint, problem text)
   LANGUAGE sql STABLE
   SECURITY DEFINER
   SET search_path = pg_catalog
   AS $$
       WITH ordered AS (
           SELECT t AS r,
                  lag(t.row_hash) OVER (PARTITION BY t.account_id ORDER BY t.chain_seq) AS expected_prev
           FROM bank.transactions t
       )
       SELECT (o.r).account_id, (o.r).transaction_id,
              CASE WHEN (o.r).prev_hash IS DISTINCT FROM o.expected_prev
                       THEN 'chain link broken (row changed, removed or inserted)'
                   WHEN (o.r).row_hash <> bank.compute_tx_hash((o.r).prev_hash, o.r)
                       THEN 'row content does not match its hash'
              END
       FROM ordered o
       WHERE (o.r).prev_hash IS DISTINCT FROM o.expected_prev
          OR (o.r).row_hash <> bank.compute_tx_hash((o.r).prev_hash, o.r)
       ORDER BY 1, 2
   $$;
   ```

   Under normal operation, `SELECT * FROM audit.verify_tx_chain();` returns `0` rows (`ssads_secure`):

   ![Clean Hash Chain Output in pgAdmin (ssads_secure)](../evidence/Screenshot%202026-12-06%20051826.png)

4. **Level 2 Merkle-Root Anchoring:** `audit.compute_merkle_root(source, first_id, last_id)` builds binary SHA-256 Merkle commitments into `audit.ledger_anchors` (`anchor_service`), verified out-of-band via `audit.verify_root()` so that even a superuser recomputing an entire Level 1 chain cannot match previously anchored blockchain roots.

### 6.3 Malicious DBA Tamper Simulation & Auditor Dashboard (`Port 5003`)

In [05_tamper_test.sql](file:///E:/study/SSADS_Final_Project/08_integrity/05_tamper_test.sql) and live tampering verification on `ssads_secure`, a rogue DBA disables `trg_tx_immutable`, updates `transaction_id = 1` (`amount = 999999.00` live on `ssads_secure`, or `100000.00` in the script template), and re-enables the trigger. Although `audit.audit_logs` records zero `UPDATE` entry because the trigger was bypassed, `audit.verify_tx_chain()` immediately detects **`row content does not match its hash`** on `account_id = 1, transaction_id = 1`, while any `row_hash` alteration without downstream re-linking flags `chain link broken`.

Both the **Auditor Console in the Electron Desktop App** (`/api/v1/audit/verify-chain`) and the standalone **Auditor Monitoring Dashboard (`10_apps/backend_api/dashboard.py`, Port `5003`)** query `bank.login_events` and `audit.verify_tx_chain()` strictly under `SET LOCAL ROLE auditor_role;`. As captured live against `ssads_secure` after altering `transaction_id = 1` to `999999.00`, the dashboard renders the red **`TAMPERED`** badge and isolates the exact tampered row:

![Auditor Dashboard Port 5003 Detecting Ledger Tamper (999,999.00)](../evidence/auditor_dashboard_5003.png)

![Desktop Auditor Console Detecting Level 1 Hash Chain Tampering](../evidence/desktop_auditor_integrity.png)

---

## 7. Incident Response Procedure (Ledger Tampering Scenario)

Aligned with NIST SP 800-61r2 and tailored to the SSADS PostgreSQL architecture when `audit.verify_tx_chain()` flags a broken/altered row (`999,999` amount tampering alert on `Port 5003` or Desktop Auditor Console):

| Phase | Trigger / Actionable Procedure Using SSADS Controls |
| :--- | :--- |
| **1. Detection** | Continuous verification in `dashboard.py` (`Port 5003`), FastAPI `POST /api/v1/audit/verify-chain`, or PostgreSQL `pgAudit` logs (`pgaudit.log = 'write, ddl, role'`) flags `audit.verify_tx_chain()` returning >= 1 row or an unauthorized `ALTER TABLE ... DISABLE TRIGGER` DDL event. |
| **2. Analysis** | Incident lead inspects `pgAudit` / `postgresql-%Y-%m-%d.log` logs using `log_line_prefix` (`%m [%p] %q%u@%d/%a`) to identify the session user, PID, source IP, and exact timestamp of `DISABLE TRIGGER`; cross-references `audit.ledger_anchors` (`audit.verify_root()`) to pinpoint the earliest unanchored vs. anchored tampered batch and inspects `audit.audit_logs` / `bank.login_events` for credential compromise. |
| **3. Containment** | Immediately revoke suspect database sessions (`pg_terminate_backend(pid)`), lock compromised employee/DBA accounts (`ALTER ROLE ... NOLOGIN`, update `bank.employees SET is_active = false`), freeze affected customer accounts via Manager control (`staff_set_account_status(..., 'frozen', 'Ledger tamper containment')`) or FastAPI `/logout` + key rotation (`JWT_SECRET`), and restrict `pg_hba.conf` to Incident Response consoles only. |
| **4. Eradication** | Audit `pg_trigger` (`final_db_audit.sql` Section 6) to ensure all immutable/hash-chain triggers (`tgenabled = 'O'`) and RLS policies are intact, audit all database role memberships (`pg_auth_members`), rotate compromised PostgreSQL passwords (`SCRAM-SHA-256`) and API secrets (`PII_KEY`, `JWT_SECRET`), and close the intrusion vector (e.g., rogue workstation credentials or elevated local service account). |
| **5. Recovery** | Provision a verified recovery database from the last integrity-verified BitLocker-protected backup (`05_data_protection/backup_bank.dump` via `pg_restore`) + validated WAL Point-in-Time Recovery (PITR) prior to the tamper timestamp, replay legitimate post-backup transactions verified against upstream signed client idempotency logs, confirm `SELECT * FROM audit.verify_tx_chain();` returns `0` rows and `audit.verify_root()` matches anchored blockchain roots, then restore service. |
| **6. Lessons Learned** | Produce a post-incident forensic report within 48 hours; tighten change-control alerts for `DISABLE TRIGGER` (`pgAudit` real-time SIEM webhook), shorten Merkle-root anchoring intervals (`audit.ledger_anchors`), enforce external HSM/KMS secret injection, and conduct tabletop tamper drills with the security team. |

---

## 8. Integrated Security Assessment (Task 5)

### 8.1 Vulnerability Register

| ID | Vulnerability Description | Severity | Evidence & Verification Scope | Remediation Implemented | Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **VULN-01** | **Excessive Database Privileges & Cross-Tenant Reads** | **Critical** | `final_db_audit.sql` live on `ssads_secure`: `0` direct grants on `customer_pii`/credentials/audit; all `10` `has_table_privilege` checks `FALSE`; cross-tenant `/customer/accounts/3` HTTP `404`. | `api_login` (`NOINHERIT`, zero table grants) + per-transaction `SET LOCAL ROLE` + RLS (`customers_self`, `accounts_self`, `tx_self`) + dropped `*_staff` direct policies. | **Mitigated & Verified (Live DB)** |
| **VULN-02** | **Plaintext PII, Weak Credential Hashing & Audit Exposure** | **Critical** | pgAdmin capture (`051748.png`: `[binary data]` ciphertext; `051808.png`: redacted `audit_logs`); live `ssads_secure` TOTP & Argon2id auth tests (`pytest` + `verify_mobile_live`). | Isolated `bank.customer_pii` (`pgcrypto` sealed + `PUBLIC` revoked), OWASP Argon2id (`19 MiB`), `pyotp` MFA, and trigger column redaction. | **Mitigated & Verified (Live DB)** |
| **VULN-03** | **SQL Injection & Verbose Error Leakage** | **Critical** | Lab captures (`000709.png`–`001014.png`), `run_pentest.py` (`leak=False`), and live `ssads_test` integration tests. | Parameterized SQLAlchemy Core `:param` & `%s` queries, `ESCAPE '\'` LIKE sanitization, Pydantic validation, generic JSON error handlers. | **Mitigated & Verified** |
| **VULN-04** | **Insider / Malicious DBA Ledger Modification** | **High** | `08_integrity/05_tamper_test.sql`, pgAdmin (`051826.png`, `052054.png`), live `ssads_secure` trigger audit (`19` triggers `ENABLED`, `0` broken chain rows). | Append-only `block_change()` triggers, advisory-locked Level 1 SHA-256 chain (`trg_tx_chain`), and Level 2 Merkle roots (`audit.ledger_anchors`). | **Mitigated & Verified (Live DB)** |
| **VULN-05** | **Broken Authentication, Mass Assignment, Weak CORS & Brute Force** | **High** | `run_pentest.py` (`8/8 SECURE`: `alg:none` `401`, logout `jti` replay `401`, `extra='forbid'` `422`, CORS allowlist, `429` at request `#11`); live HTTP refresh rotation check (`401` on replay). | HS256 JWT pinning + `jti` revocation, 2-step employee login challenge, Pydantic `extra='forbid'`, strict CORS allowlist, `RateLimitMiddleware`. | **Mitigated & Verified** |
| **VULN-06** | **Privileged `dba` Self-Registration Escalation** | **Critical** | `run_pentest.py` (`POST /api/v1/auth/register` with `job_role=dba` -> HTTP `422`); SQL guard inside `bank.auth_register_employee`. | Pydantic `Literal` allowlist + PostgreSQL `SECURITY DEFINER` role allowlist rejecting `dba` self-signup. | **Mitigated & Verified** |
| **VULN-07** | **Missing Sensitive-Read Accountability & Role Leakage** | **Medium** | Live staff/audit tests (`test_staff_and_audit_routes.py`), `07_auditing/06_auditing.sql` review. | Replaced direct staff reads with masked `SECURITY DEFINER` routines logging `audit.access_events` (`customer_search`, `pii_reveal`, `account_status_change`). | **Mitigated & Verified** |
| **VULN-08** | **Seeded Invalid 17-Char TOTP Secrets & Client Role Divergence** | **Medium** | Discovered during live `ssads_secure` verification (`leila` TOTP `binascii.Error`) and Desktop `SignUpPage` review; both fixed and re-verified (`BUILD=0`, `TEST=0`). | Fixed 3 synthetic secrets to valid 16-char Base32 in `synthetic_identities.py` & live DB; restricted Desktop `SignUpPage.tsx` strictly to staff roles. | **Mitigated & Verified** |
| **VULN-09** | **In-Memory Rate Limit / Revocation State & Lab HTTP Loopback** | **Low** | Architecture review of `rate_limiting.py`, `jwt.py`, `app_config.dart`, and `.env.example` key handling. | Acceptable for single-node local academic lab; production roadmap requires distributed Redis/DB store, KMS key injection, and mandatory HTTPS pinning. | **Accepted Residual Risk (Lab)** |

### 8.2 Automated Penetration Test & Verification Summary

1. **Automated Security Pentest Suite (`09_assessment/run_pentest.py --in-process`):** **8 / 8 Scenarios `SECURE`**

| Scenario | Target Endpoint(s) | Expected Outcome | Observed Result |
| :--- | :--- | :--- | :--- |
| Unauthorized Access (No JWT) | `GET /customer/profile`, `/staff/customers`, `/audit/summary` | HTTP `401` on all 3 | HTTP `401, 401, 401` (**SECURE**) |
| Cross-Actor Privilege Escalation | Customer -> Staff/Audit & Teller -> Customer | HTTP `403` on all 3 | HTTP `403, 403, 403` (**SECURE**) |
| DBA Privilege Escalation on Registration | `POST /api/v1/auth/register (job_role=dba)` | HTTP `422` or `403` | HTTP `422` (**SECURE**) |
| Mass Assignment Defense (`extra='forbid'`) | `POST /api/v1/auth/customer/login` (`is_admin: true`) | HTTP `422` | HTTP `422` (**SECURE**) |
| SQL Injection Defense (`' OR '1'='1`) | `GET /api/v1/staff/customers?query=` | Parameterized, zero tracebacks | HTTP `200`, `leak=False` (**SECURE**) |
| Strict CORS & HTTP Security Headers | `OPTIONS /customer/login`, `GET /health` | Allow `127.0.0.1:5173`, block evil, `nosniff`/`DENY`/`no-store` | `allowed=http://127.0.0.1:5173`, `evil=None` (**SECURE**) |
| JWT `alg:none` & Logout `jti` Revocation | `POST /auth/logout` -> replay `GET /customer/profile` | HTTP `401` on forged & revoked tokens | `alg_none=401, logout=200, replay=401` (**SECURE**) |
| Auth Rate Limiting (15 rapid attempts) | `POST /api/v1/auth/customer/login` | HTTP `429 Too Many Requests` | `429 count=5` (first at `#11`) (**SECURE**) |

2. **Full-Stack Test Coverage Observed:**
   - **Backend Unit & API Contract Suite (`pytest -m "not integration"`):** **13 passed**, `1` integration test cleanly deselected under default config.
   - **Live PostgreSQL Integration Suite (`ssads_test`, all tests including `test_postgres_integration.py`):** **14 / 14 passed**, verifying live customer RLS, self/over-balance transfer errors, idempotent transfers (`replayed=True`), customer self-signup, and `audit.verify_tx_chain() == []`.
   - **Live Mobile API Contract Walkthrough (`uvicorn` on `:8000` <-> `ssads_secure`):** **11 / 11 scenarios passed**, validating customer login, MFA, profile, RLS account isolation, transactions, idempotent replay, refresh rotation, and logout JTI revocation. *(Note: Local `flutter test` execution remains pending on a workstation with the Flutter SDK installed.)*
   - **Electron Desktop Build & Unit Suite (`10_apps/desktop_app`):** TypeScript main + renderer builds and Vite bundle exited `0`; Vitest passed **5 test files / 23 tests**.

---

## 9. Conclusion

The SSADS project successfully transformed an insecure, flat-privilege baseline database (`ssads_baseline`) into a layered, zero-trust, cryptographically verifiable banking system (`ssads_secure`). Every trust boundary—from Flutter `FlutterSecureStorage` and Electron CSP/in-memory JWT handling, through FastAPI schema validation, rate limiting, Argon2id/PyOTP identity verification, and `api_login NOINHERIT` ephemeral role switching, down to PostgreSQL RLS, `pgcrypto` PII isolation, redacted DML/access audit triggers, and Level 1/Level 2 SHA-256 hash chaining—works cohesively and was verified empirically through live database privilege audits, real HTTP end-to-end integration tests, and automated penetration testing.

---

## References

1. PostgreSQL Global Development Group. *PostgreSQL 16 Documentation — Row Security Policies, `pgcrypto`, `pg_hba.conf`, and `SET ROLE`*. https://www.postgresql.org/docs/16/
2. OWASP Foundation. *SQL Injection Prevention Cheat Sheet*, *Password Storage Cheat Sheet (Argon2id)*, and *JSON Web Token for Java / Python Cheat Sheet*. https://cheatsheetseries.owasp.org/
3. pgAudit Project. *PostgreSQL Audit Extension (`pgaudit`) Documentation*. https://www.pgaudit.org/
4. National Institute of Standards and Technology (NIST). *SP 800-61 Rev. 2: Computer Security Incident Handling Guide* & *SP 800-53 Rev. 5 Security and Privacy Controls*.
