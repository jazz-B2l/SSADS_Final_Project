# SSADS Final Defense Presentation (10 Slides)

---

## Slide 1: Title & Team Members

# Secure Banking Database Infrastructure & Full-Stack Hardening (SSADS)
**Master 1 Cybersecurity — Integrated Security Assessment & Defense**

- **Repository Baseline:** `E:\study\SSADS_Final_Project` (`bank_secure` v3.1)
- **Database Engine:** PostgreSQL 16 (`bank` + `audit` schemas)
- **Backend & Monitoring:** Flask API (Port `5002`) · Auditor Dashboard (Port `5003`)
- **Client Apps:** Electron Desktop App (wired to `127.0.0.1:5002/api`) · Flutter Mobile App
- **Team Members:**
  - `[Member 1 — Database Schema, RBAC & RLS]`
  - `[Member 2 — Encryption, Backup & OS Hardening]`
  - `[Member 3 — Flask API, SQLi Lab & Security Audit]`
  - `[Member 4 — Desktop / Mobile Clients & Report]`
- **Date:** December 6, 2026

> **Speaker Notes:**
> Welcome to our final defense for the SSADS cybersecurity project. We designed and hardened a multi-tier banking infrastructure anchored on PostgreSQL 16 (`bank_secure` v3.1), a Flask REST API on port 5002, a read-only Auditor Monitoring Dashboard on port 5003, and hardened Desktop and Mobile client applications.

---

## Slide 2: System Architecture (DB → API → Apps)

- **Presentation Layer (`10_apps/`):**
  - **Electron Desktop Platform (`desktop_app/`):** Sandboxed React/TS staff UI wired directly to `http://127.0.0.1:5002/api` with in-memory JWT storage (`0` bytes in `localStorage`).
  - **Flutter Mobile App (`mobile_app/`):** Customer self-service UI using `FlutterSecureStorage`, HTTPS validation, and leaf-cert SHA-256 pinning.
- **Application & Monitoring Layer (`10_apps/backend_api/`):**
  - **Flask API (`backend_api.py`, Port `5002`):** Parameterized `psycopg2` queries, `SET ROLE` per request, HS256 JWT auth, rate limiting, and strict CORS.
  - **Auditor Dashboard (`dashboard.py`, Port `5003`):** Dedicated `auditor_role` monitoring UI showing live hash-chain status and failed logins.
- **Data Layer (`PostgreSQL 16 — bank_secure`):**
  - `bank` schema (8 tables) + `audit` schema (2 tables) + `audit.ledger_anchors` for Merkle-root blockchain commitments.

```text
[Electron Desktop] ──HTTP + Bearer JWT──┐
[Flutter Mobile]  ──────────────────────┼─► [Flask API :5002] ──SET ROLE──► [PostgreSQL 16: bank_secure]
                                                                                     ▲
                                            [Auditor Dashboard :5003] ──auditor_role─┘
```

> **Speaker Notes:**
> All business logic flows through the Flask REST API on port 5002, which switches database roles per request before touching `bank_secure`. Meanwhile, the Auditor Dashboard on port 5003 connects strictly with read-only `auditor_role` permissions to inspect failed login telemetry and verify ledger integrity.

---

## Slide 3: RBAC & Least Privilege (`SET ROLE`)

- **Default Deny (`03_rbac.sql`):** `REVOKE ALL ON SCHEMA bank, audit FROM PUBLIC;`
- **Single-Purpose `NOLOGIN` Roles:**
  - `api_auth` → login checks (`customer_credentials`, `employee_credentials`, `login_events` insert) only.
  - `api_customer` → RLS-scoped `SELECT` on `customers`, `accounts`, `transactions`.
  - `api_staff` → `customers`, `accounts`, `transactions`, `login_events` + `EXECUTE` on `bank.secure_transfer()`; **zero access to `customer_pii`**.
  - `auditor_role` → read-only on `audit.audit_logs`, `audit.ledger_anchors`, `bank.login_events`, and `verify_tx_chain()`.
- **Per-Request Role Switching (`10_apps/backend_api/backend_api.py`):**

```python
ALLOWED_DB_ROLES = frozenset({"api_auth", "api_staff", "api_customer", "auditor_role"})

with conn.cursor() as cur:
    cur.execute(f"SET ROLE {role};")  # Validated strictly against ALLOWED_DB_ROLES
    if actor_type in ("customer", "employee", "system"):
        cur.execute("SELECT set_config('app.actor_type', %s, true);", (actor_type,))
    if actor_id is not None:
        cur.execute("SELECT set_config('app.actor_id', %s, true);", (str(actor_id),))
```

> **Speaker Notes:**
> Every database operation in `backend_api.py` opens a scoped session and executes an allowlist-validated `SET ROLE` before running SQL. Authentication uses `api_auth`, transfers and searches use `api_staff`, and integrity verification uses `auditor_role`—and our `09_assessment/final_db_audit.sql` proves neither `api_customer` nor `api_staff` can read `bank.customer_pii`.

---

## Slide 4: Row-Level Security (RLS) — Customer Isolation

- **Enforced Inside PostgreSQL (`01_schema_v3_1.sql`):**
  - `customers_self`: `customer_id = bank.current_customer_id()`
  - `accounts_self`: `customer_id = bank.current_customer_id()`
  - `tx_self`: `account_id IN (SELECT account_id FROM bank.accounts WHERE customer_id = bank.current_customer_id())`
- **Verification (`03_rbac/04_test_access.sql`):**

```sql
-- TEST 1: Impersonating Customer 1 (John Doe)
SET ROLE api_customer;
SET app.customer_id = '1';

SELECT account_id, customer_id, account_number, balance FROM bank.accounts;  -- 2 own rows
SELECT * FROM bank.accounts WHERE customer_id = 2;                           -- 0 rows (blocked!)

-- TEST 2 & 3: Least Privilege on PII
SELECT * FROM bank.customer_pii;  -- ERROR: permission denied for table customer_pii
```

> **Speaker Notes:**
> Even if an API endpoint had a missing `WHERE` clause, Row-Level Security guarantees Customer 1 can only ever read Customer 1's rows. Querying Customer 2's ID explicitly returns zero rows, and any attempt by either `api_customer` or `api_staff` to select from `bank.customer_pii` is blocked with `permission denied`.

---

## Slide 5: Encryption (`pgcrypto` / `bcrypt`) & Data Masking

- **Data at Rest & PII Protection (`02_seed_data.sql`):**
  - `bank.customer_pii`: `pgp_sym_encrypt(national_id, app.pii_key)` for confidentiality + `hmac(..., app.pii_key, 'sha256')` for duplicate checks.
  - Passwords hashed via PostgreSQL `pgcrypto` **bcrypt** (`crypt(..., gen_salt('bf', 12))`) and verified via `public.crypt(%s, password_hash)`.
  - Windows BitLocker AES-256 protects PostgreSQL `data/` files and `backup_bank.dump`.
- **Transport & OS Hardening (`hardening_guide.md`):**
  - `pg_hba.conf` rejects non-SSL (`hostnossl ... reject`) and enforces `TLSv1.2+` + `scram-sha-256`.
- **Role-Based API Masking (`backend_api.py`):**
  - `customer_service` receives masked names (`J***`), emails (`j***@example.com`), phones (`***7890`), masked account numbers (`****************0001`), and `null` balances (`data_tier: "masked"`).
  - `teller` / `manager` receive unmasked `bank.customers` contact fields (`data_tier: "base"`) while `bank.customer_pii` stays completely inaccessible.

> **Speaker Notes:**
> Encryption and masking protect data at multiple levels: `customer_pii` is encrypted symmetrically with `pgcrypto` and indexed via keyed HMAC, user credentials use salted bcrypt cost 12, PostgreSQL enforces TLS 1.2+ via `pg_hba.conf`, and `backend_api.py` dynamically masks customer contact data and hides balances for `customer_service` staff.

---

## Slide 6: SQL Injection Defense (Before & After)

- **BEFORE — Vulnerable Lab (`06_sqli_lab/vulnerable_app.py`, Port `5000`):**
  - String concatenation + verbose error leakage:
    ```python
    query = "SELECT customer_id, first_name, last_name, email FROM bank.customers WHERE email = '" + email + "'"
    cursor.execute(query)
    # Probe: ' OR '1'='1 -> dumps all rows; syntax error leaks raw psycopg2 exception!
    ```
- **AFTER — Secure Lab (`secure_app.py`, Port `5001`) & Production Flask API (`backend_api.py`, Port `5002`):**
  - Strict input validation (`EMAIL_PATTERN`, `Decimal` scale, `uuid.UUID`).
  - Parameterized `%s` queries (`ILIKE %s ESCAPE '\\'` + `bank.secure_transfer(%s::bigint, ...)`).
  - Generic HTTP JSON error handlers (`400`/`401`/`403`/`404`/`409`/`500`) + `html.escape()` & `debug=False` in `secure_app.py`.

> **Speaker Notes:**
> On port 5000, concatenating user input directly into SQL lets `' OR '1'='1` bypass email filtering and exposes raw PostgreSQL exceptions. On port 5001 and in our production Flask API on port 5002, every query uses `%s` bind parameters, LIKE wildcards are escaped, inputs are strictly validated, and all error responses are sanitized.

---

## Slide 7: Auditing & Secret Redaction

- **Three-Layer Audit Architecture:**
  1. **Native PostgreSQL & `pgAudit`:** `log_connections`, `log_disconnections`, `log_statement = 'all'`, `pgaudit.log = 'write, ddl, role, misc'`.
  2. **Authentication Telemetry (`bank.login_events`):** Logs every success, `wrong_password`, `account_locked`, and `unknown_identity` with `channel` and `client_ip`.
  3. **Trigger Audit Trail (`audit.log_change()`):** Captures `INSERT`/`UPDATE`/`DELETE` across all critical tables with `app.actor_type`, `app.actor_id`, and `session_user`.
- **Automated Secret Redaction (`01_schema_v3_1.sql`):**
  - Credential triggers pass `'password_hash,mfa_secret_enc'`; PII trigger passes `'national_id_enc,national_id_hash,address_enc,date_of_birth'`.
  - `to_jsonb(NEW) - redact` strips sensitive fields **before** inserting into `audit.audit_logs` (verified by Test 4 in `04_test_access.sql`).

> **Speaker Notes:**
> Every sensitive DML change is automatically recorded in `audit.audit_logs` along with the real application actor and database user. Crucially, `audit.log_change()` strips password hashes, MFA secrets, and encrypted PII columns via JSONB subtraction so audit logs themselves never become a credential leak vector.

---

## Slide 8: The Hash Chain Tamper Test (`verify_tx_chain`)

- **Why Audit Triggers Alone Are Not Enough:** A rogue DBA can temporarily disable `trg_tx_immutable` and hide from `audit.audit_logs`!
- **Level 1 Per-Account Hash Chain (`bank.chain_tx_row()`):**
  - Acquires `pg_advisory_xact_lock` per account; computes `row_hash = sha256(prev_hash || row_fields)`.
  - `bank.secure_transfer()` locks and inserts accounts in ascending `account_id` order to prevent deadlocks.
- **Tamper Simulation (`08_integrity/05_tamper_test.sql`):**

```sql
ALTER TABLE bank.transactions DISABLE TRIGGER trg_tx_immutable;
UPDATE bank.transactions SET amount = 100000.00 WHERE transaction_id = 1;
ALTER TABLE bank.transactions ENABLE TRIGGER trg_tx_immutable;

SELECT * FROM audit.verify_tx_chain();
-- Returns: (account_id=1, transaction_id=1, problem='row content does not match its hash')
```

- **Level 2 Merkle Anchoring (`audit.verify_root`):** Compares live batches against off-database roots in `audit.ledger_anchors`.

> **Speaker Notes:**
> In `05_tamper_test.sql`, we simulate a malicious DBA disabling the append-only trigger, inflating Transaction 1 from 100 to 100,000, and re-enabling the trigger. Even though `audit_logs` missed the update, `audit.verify_tx_chain()` immediately detects the SHA-256 hash mismatch on Transaction 1.

---

## Slide 9: Live Auditor Dashboard Demo (Port `5003`) & Pentest Results

- **Auditor Monitoring Dashboard (`10_apps/backend_api/dashboard.py`, Port `5003`):**
  - Connects strictly via `SET ROLE auditor_role;` (read-only).
  - Runs `audit.verify_tx_chain()` on refresh: displays green **SECURE** badge (`0` broken rows) or red **TAMPERED** alert table listing altered `account_id`, `transaction_id`, and anomaly.
  - Displays the latest 5 failed login attempts from `bank.login_events` (actor, channel, reason, IP).
- **Port `5002` Security Verification (`python 09_assessment/run_pentest.py --in-process`):**
  - Unauthorized `/api/customer_search` & `/api/ledger_status` (no JWT) → `401` (**SECURE**)
  - Privilege Escalation (Customer JWT → `/api/ledger_status`) → `403` (**SECURE**)
  - SQL Injection (`' OR '1'='1` on `/api/customer_search?query=`) → `200`, `0` rows, zero DB leaks (**SECURE**)
  - Rate Limiting (20 rapid `/api/login` requests) → `429` at request #11 (**SECURE**)
  - Strict CORS + `alg:none` JWT rejection + `/api/logout` JTI revocation → (**SECURE**)

> **Speaker Notes:**
> On port 5003, our live Auditor Dashboard gives compliance teams immediate visibility into failed logins and cryptographic tamper detection under `auditor_role`. On port 5002, our Task 5 automated verification script confirms all six security checks—auth, RBAC, SQLi parameterization, rate limiting, CORS, and JWT hardening—report SECURE.

---

## Slide 10: Conclusion & Q&A

- **Completed Security Controls:**
  - **Database Layer (`bank_secure` v3.1):** Least-privilege `SET ROLE`, Row-Level Security, `pgcrypto` PII encryption, `bcrypt` credentials, `bank.secure_transfer()` idempotency & deadlock prevention, redacted triggers, Level 1/2 hash integrity, and verified `pg_dump -Fc` backup (`backup_bank.dump`).
  - **Application & Client Layer:** Hardened Flask API (Port `5002`) with strict CORS, sliding-window rate limiting, and HS256/JTI controls; Auditor Dashboard (Port `5003`); Electron Desktop App wired directly to `http://127.0.0.1:5002/api` with in-memory JWT storage; Flutter mobile app with secure storage & TLS pinning.
  - **Verification Artifacts:** `09_assessment/final_db_audit.sql`, `09_assessment/run_pentest.py` (`6/6 SECURE`), `report/Technical_Report.md`.

### Thank You — Questions & Live Demo?

> **Speaker Notes:**
> To conclude, our layered security architecture ensures that neither external injection/brute-force attacks nor privileged insider modifications can go undetected. We have consolidated the entire codebase, rewired the Electron desktop platform onto the canonical Port 5002 Flask API, and verified every defense. Thank you—we welcome your questions.
