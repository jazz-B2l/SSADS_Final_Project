# SSADS Final Defense Presentation (10 Slides)

---

## Slide 1: Title & Team Members

# Secure Banking Database Infrastructure & Full-Stack Hardening (SSADS)
**Master 1 Cybersecurity — Integrated Security Assessment & Defense**

- **Project Repository:** `E:\study\SSADS_Final_Project`
- **Database Engine:** PostgreSQL 16 (`bank` + `audit` schemas)
- **Application Tier:** FastAPI Backend (Port `8000`) · Flutter Mobile App · Electron Desktop Platform
- **Team Members:**
  - `[Member 1 — Database Architecture & Integrity]`
  - `[Member 2 — RBAC, RLS & OS/TLS Hardening]`
  - `[Member 3 — FastAPI Backend, SQLi Lab & Pentest]`
  - `[Member 4 — Mobile / Desktop Clients & Technical Report]`
- **Date:** December 6, 2026

> **Speaker Notes:**
> Welcome to our final defense for the SSADS cybersecurity project. Our goal was to design, harden, attack-test, and verify a multi-tier retail banking platform where no single compromised layer—neither a client app, an API endpoint, nor even a rogue DBA—can silently steal PII or falsify the financial ledger.

---

## Slide 2: System Architecture (DB → API → Apps)

- **Presentation Layer (`10_apps/`):**
  - **Flutter Mobile App (`mobile_app/`):** Customer self-service via HTTPS + leaf-cert SHA-256 pinning (`FlutterSecureStorage` token vault).
  - **Electron Desktop App (`desktop_app/`):** Sandboxed React/TS staff & auditor workbench (`contextIsolation: true`, `nodeIntegration: false`, strict CSP, memory-only tokens).
- **Application Layer (`10_apps/backend_api/`, Port `8000`):**
  - Asynchronous **FastAPI + SQLAlchemy Async (`asyncpg`)** API.
  - Enforces **Argon2id + TOTP MFA**, HS256 JWT access/refresh rotation, rate limiting, and `X-Request-ID` tracing.
- **Data Layer (PostgreSQL 16):**
  - **`bank` schema:** `employees`, `customers`, `customer_pii`, `customer_credentials`, `employee_credentials`, `accounts`, `transactions`, `login_events`.
  - **`audit` schema:** `audit_logs`, `access_events`, `ledger_anchors`.
- **Integrity Anchoring Layer:**
  - `anchor_service` commits SHA-256 **Merkle roots** (never PII) to `audit.ledger_anchors` / private blockchain.

```text
[Flutter Mobile] ──HTTPS/Pinning──┐
                                  ▼
[Electron Desktop] ─────────► [FastAPI :8000] ──TLS + SET LOCAL ROLE (api_login)──► [PostgreSQL 16]
                                                                                          │
                                                                             [anchor_service] ──► Merkle Roots
```

> **Speaker Notes:**
> Every tier enforces independent controls. Mobile and desktop clients talk only to the FastAPI gateway on port 8000. The FastAPI backend connects to PostgreSQL 16 over TLS as a low-privilege `NOINHERIT` login role (`api_login`), never as `postgres`. Only cryptographic Merkle roots ever leave the database to the external anchoring layer.

---

## Slide 3: RBAC & Least Privilege (`SET LOCAL ROLE`)

- **Zero Superuser Connections:** FastAPI connects as `api_login` (`LOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS`) with **zero direct table privileges**.
- **Strict Role Segregation (`NOLOGIN`):**
  - `api_auth` → login lookups & `login_events` only.
  - `api_customer` → RLS-scoped `SELECT` + `bank.transfer_funds(...)`.
  - `api_staff` → masked `bank.staff_*` `SECURITY DEFINER` functions only (`customer_pii` completely denied).
  - `auditor_role` → read-only on `audit.*` & `login_events` + chain verification.
  - `dba_role` & `anchor_service` → **never granted** to `api_login`.
- **Transaction-Scoped Isolation (`app/db/transaction_context.py`):**

```python
ROLE_SQL = {
    "api_customer": "SET LOCAL ROLE api_customer",
    "api_staff": "SET LOCAL ROLE api_staff",
    "api_auth": "SET LOCAL ROLE api_auth",
    "auditor_role": "SET LOCAL ROLE auditor_role",
}
# Inside async with engine.connect() as conn, conn.begin():
await conn.execute(text("SELECT set_config('search_path', 'pg_catalog', true)"))
await conn.execute(text("SELECT set_config('app.actor_type', :value, true)"), {"value": actor_type})
await conn.execute(text("SELECT set_config('app.customer_id', :value, true)"), {"value": str(customer_id)})
await conn.execute(text(role_statement(role)))  # Allowlisted SET LOCAL ROLE
```

> **Speaker Notes:**
> A major security flaw in naive apps is connecting as `postgres` or letting connection pools leak session roles between requests. Here, `api_login` cannot read a single table directly. On every transaction, `transaction_scope` locks down `search_path` to `pg_catalog`, sets timeouts, binds transaction-local GUCs, and runs an allowlisted `SET LOCAL ROLE`, which PostgreSQL automatically clears on `COMMIT` or `ROLLBACK`. Verified by `09_assessment/final_db_audit.sql`.

---

## Slide 4: Row-Level Security (RLS) — Customer Isolation

- **Defense-in-Depth Beyond SQL `WHERE` Clauses:** Even if an API endpoint omits a `WHERE customer_id = ...` filter, PostgreSQL enforces tenant boundaries inside the engine.
- **RLS Policies (`01_schema_v3_1.sql` & `04_rls.sql`):**
  - `customers_self`: `customer_id = bank.current_customer_id()`
  - `accounts_self`: `customer_id = bank.current_customer_id()`
  - `tx_self`: `account_id IN (SELECT account_id FROM bank.accounts WHERE customer_id = bank.current_customer_id())`
  - Sensitive tables (`customer_pii`, `customer_credentials`, `employee_credentials`, `employees`) have RLS enabled with **zero `api_*` policies** (fail-closed).
- **Proof (`03_rbac/04_test_access.sql`):**

```sql
SET ROLE api_customer;
SET app.customer_id = '1';

SELECT account_id, customer_id, balance FROM bank.accounts;            -- Returns ONLY Customer 1's 2 accounts
SELECT * FROM bank.accounts WHERE customer_id = 2;                     -- Returns 0 rows!
SELECT * FROM bank.customer_pii;                                       -- ERROR: permission denied for table customer_pii
```

> **Speaker Notes:**
> Look at Test 1 and Test 2 from `04_test_access.sql`. When impersonating Customer 1 (`api_customer` with `app.customer_id = '1'`), attempting to query Customer 2's accounts directly returns zero rows—the database silently filters them out. Even attempting to query one's own `customer_pii` table fails with `permission denied`.

---

## Slide 5: Encryption, MFA & Role-Based Masking

- **Data at Rest & PII Isolation:**
  - `bank.customer_pii` encrypts `national_id_enc` and `address_enc` with `pgp_sym_encrypt(..., app.pii_key)` and indexes via keyed SHA-256 `hmac(...)`.
  - BitLocker AES-256 full-disk encryption protects PostgreSQL `data/`, WAL logs, and `backup_bank.dump`.
- **Passwords & MFA:**
  - **Argon2id** (`19 MiB`, 2 iterations) via `argon2-cffi` + **TOTP MFA** (`pyotp`, mandatory for employees; `dba` blocked from API login).
  - Constant-work `consume_dummy_check()` prevents username-enumeration timing attacks.
- **Transport & Client Security:**
  - PostgreSQL `pg_hba.conf` rejects non-SSL (`hostnossl ... reject`) and enforces `TLSv1.2+` + `scram-sha-256`.
  - Flutter enforces HTTPS + optional leaf `CERT_PIN_SHA256`; tokens stored in OS Keystore/Keychain (`FlutterSecureStorage`).
- **Role-Based Masking (`bank.staff_*`):**
  - `customer_service` → `A*** B***`, `a***@example.com`, `***0101`, account `****************0001`, balances `NULL`.
  - `teller` → masked customer PII + visible balances; `manager` → unmasked contact info (`customer_pii` still denied).

> **Speaker Notes:**
> Confidentiality is layered: PII sits in a separate encrypted table inaccessible to API roles; credentials use Argon2id plus TOTP MFA with timing-safe dummy checks; transit uses TLS 1.2+ end-to-end; and support staff only see masked columns computed inside `SECURITY DEFINER` PostgreSQL functions based on their `bank.employees.job_role`.

---

## Slide 6: SQL Injection Defense (Before & After)

- **BEFORE — Vulnerable Lab (`06_sqli_lab/vulnerable_app.py`, Port `5000`):**
  - Dynamic string concatenation:
    ```python
    query = "SELECT customer_id, first_name, last_name, email FROM bank.customers WHERE email = '" + email + "'"
    cursor.execute(query)
    ```
  - Probe `' OR '1'='1` dumps all rows; malformed input leaks raw PostgreSQL stack/syntax errors.
- **AFTER — Hardened Lab (`secure_app.py`, Port `5001`) & FastAPI (`10_apps/backend_api/`, Port `8000`):**
  - Strict Pydantic input schemas (`extra="forbid"`, `EmailStr`, regex `^[0-9]{20}$`, UUID & `Decimal` scale checks).
  - Parameterized SQLAlchemy Core & bound parameters (`:email`, `:query`) + `ESCAPE '\'` inside `bank.staff_search_customers`.
  - Generic HTTP JSON error handler (`errors.py` & `db_errors.py`) — zero SQLSTATEs or tracebacks exposed.
  - Task 5 hardening also added `html.escape()` and `debug=False` to `06_sqli_lab/secure_app.py`.

> **Speaker Notes:**
> In the SQLi lab on port 5000, concatenating `email` lets an attacker break out of string literals and view all customer rows or read PostgreSQL syntax errors. In our FastAPI service and hardened lab, strict Pydantic validation rejects malformed emails with HTTP 422 before SQL executes, bound parameters separate code from data, and `errors.py` suppresses all internal database details.

---

## Slide 7: Auditing & Secret Redaction

- **Three Complementary Audit Layers:**
  1. **PostgreSQL & `pgAudit` (`hardening_guide.md`):** `log_connections`, `log_disconnections`, `log_statement = 'all'`, `pgaudit.log = 'write, ddl, role, misc'`.
  2. **Trigger Audit Trail (`audit.log_change()`):** Captures every `INSERT`/`UPDATE`/`DELETE` across 8 sensitive tables, recording `app.actor_type`, `app.actor_id`, `session_user`, and `app.client_ip`.
  3. **Access & Verification Telemetry (`audit.access_events`):** Logs sensitive staff searches, views, and auditor chain checks alongside `X-Request-ID`.
- **Automated Secret Redaction:**
  - Credential & PII triggers pass redaction lists (`'password_hash,mfa_secret_enc'`, `'national_id_enc,national_id_hash,address_enc,date_of_birth'`) using `to_jsonb(NEW) - redact`.
  - FastAPI JSON logger (`app/core/logging.py`) strips `Bearer ...` tokens and `$argon2id$...` hashes.
- **Verified in `04_test_access.sql` Test 4:** `audit.audit_logs.new_data` records credential creation without exposing hashes or MFA secrets.

> **Speaker Notes:**
> An audit trail is dangerous if it leaks secrets. That is why `audit.log_change()` explicitly removes `password_hash`, `mfa_secret_enc`, and encrypted PII columns before writing `old_data` and `new_data` JSONB, and our FastAPI structured JSON logger scrubs bearer tokens and Argon2id hashes from stdout.

---

## Slide 8: The Hash Chain Tamper Test (`verify_tx_chain`)

- **Why Triggers Alone Aren't Enough:** A malicious superuser/DBA can temporarily disable triggers and bypass `audit.audit_logs`!
- **Level 1 Tamper-Evident Ledger (`bank.chain_tx_row()`):**
  - `BEFORE INSERT` trigger takes a per-account advisory lock (`pg_advisory_xact_lock`), increments `chain_seq`, links `prev_hash`, and computes SHA-256 `row_hash`.
- **Attack Simulation (`08_integrity/05_tamper_test.sql`):**

```sql
ALTER TABLE bank.transactions DISABLE TRIGGER trg_tx_immutable;
UPDATE bank.transactions SET amount = 100000.00 WHERE transaction_id = 1;
ALTER TABLE bank.transactions ENABLE TRIGGER trg_tx_immutable;

SELECT * FROM audit.verify_tx_chain();
-- Returns: account_id=1, transaction_id=1, problem='row content does not match its hash'
```

- **Level 2 Defense (`audit.verify_root`):** External Merkle roots in `audit.ledger_anchors` catch even a DBA who recomputes the entire subsequent chain.

> **Speaker Notes:**
> In `05_tamper_test.sql`, we simulate a worst-case insider: a malicious DBA disables `trg_tx_immutable`, inflates Transaction 1 from 100.00 to 100,000.00, and re-enables the trigger. `audit_logs` sees nothing because the trigger was off. Yet running `audit.verify_tx_chain()` immediately catches the broken SHA-256 hash. And with Level 2 Merkle-root anchoring, even rewriting every subsequent row cannot match the off-database root.

---

## Slide 9: Security Verification & Auditor API Demo (Port `8000`)

- **Auditor Monitoring API (`10_apps/backend_api/app/api/routes/audit.py`):**
  - Replaces the earlier standalone Flask dashboard (`5003`) with RBAC-enforced (`auditor_role`) JSON endpoints on **Port `8000`**:
    - `GET /api/v1/audit/summary` (24h failed/successful logins, audit & access events)
    - `GET /api/v1/audit/login-events`, `GET /api/v1/audit/logs`, `GET /api/v1/audit/access-events`
    - `POST /api/v1/audit/verify-chain` → returns `{"intact": true/false, "breaks": [...]}`
    - `POST /api/v1/audit/verify-root` → verifies Merkle root commitment
- **Automated Security Verification (`python 09_assessment/run_pentest.py --in-process`):**
  - Unauthorized Access (no JWT) → `401` (**SECURE**)
  - Privilege Escalation (Customer → Auditor) → `403` (**SECURE**)
  - SQLi Probe (`' OR '1'='1`) → `422` login / `200 []` search (**SECURE**)
  - Brute-Force Rate Limit (20 requests) → `429` at request #10 (**SECURE**)
  - Refresh Token Replay Prevention → `1st=200`, `replay=401` (**SECURE**)
  - `pytest -v` unit/security suite → **14/14 PASSED**

> **Speaker Notes:**
> During Task 5, we consolidated onto the FastAPI backend on port 8000, added JTI refresh-token replay protection and `/api/v1/auth/logout`, hardened rate limiting and CORS validation, and verified all controls automatically. Both our 14-test `pytest` suite and `09_assessment/run_pentest.py` pass with 6/6 scenarios reporting SECURE, while `09_assessment/final_db_audit.sql` verifies database privileges and triggers.

---

## Slide 10: Conclusion & Q&A

- **Key Achievements:**
  - **Zero-Trust Database Design:** `NOINHERIT` `api_login` + `SET LOCAL ROLE` + fail-closed RLS + `pgcrypto` PII isolation.
  - **Hardened FastAPI & Client Stack:** Argon2id + TOTP MFA, single-use refresh rotation, rate limiting, TLS pinning (Flutter), sandboxed Electron CSP.
  - **Tamper-Evident Ledger:** Append-only triggers + SHA-256 per-account hash chains + Merkle-root anchoring.
  - **Verified Security Posture:** `14/14` `pytest` checks passing; `6/6` verification scenarios **SECURE**; backup archive (`backup_bank.dump`) & audit SQL ready.
- **Next Steps for Full Production Integration:**
  - Wire Electron desktop `client.ts` from mock data to live `/api/v1/staff/*` and `/api/v1/audit/*` endpoints.
  - Align root `01_design/` setup scripts with `ssads_secure` extended functions and migrate rate limits / JTI store to Redis + HSM/KMS key management.

### Thank You — Questions & Live Verification Demo?

> **Speaker Notes:**
> To summarize, every critical threat in our threat model—excessive privileges, PII exposure, SQL injection, credential brute-forcing, token replay, and malicious DBA tampering—is mitigated and verified by automated tests and audit scripts. Thank you for listening; we are ready for your questions.
