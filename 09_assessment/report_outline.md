# SSADS Phase 5: Vulnerability Register & Technical Report Outline

## Part 1 — Vulnerability Register

| ID | Vulnerability | Severity | Evidence | Remediation | Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **VULN-01** | **Excessive Privileges** (Applications using superuser `postgres`, unrestricted `PUBLIC` schema rights, lack of row-level tenant isolation) | **Critical** | Verified in `04_test_access.sql`: `api_customer` (ID 1) sees only 2 own accounts and 0 rows for Customer 2; both `api_customer` and `api_staff` receive `permission denied for table customer_pii`. | Revoked `PUBLIC` defaults (`01_schema_v3_1.sql`, `03_rbac.sql`); segregated `NOLOGIN` roles (`api_customer`, `api_staff`, `api_auth`, `auditor_role`, `anchor_service`, `dba_role`); enforced per-request `SET ROLE` in `backend_api.py` and `dashboard.py`; enabled Row-Level Security (`RLS`) on `customers`, `accounts`, `transactions`. | **Mitigated & Verified** |
| **VULN-02** | **Plaintext PII & Weak Credential Storage** (Sensitive identity attributes, MFA secrets, and passwords exposed in tables or audit trails) | **Critical** | Verified in `02_seed_data.sql` (`pgp_sym_encrypt`, `hmac`, `crypt(..., gen_salt('bf', 12))`) and `04_test_access.sql` Test 4 (`audit.audit_logs` `new_data` omits `password_hash` and `mfa_secret_enc`). | Isolated sensitive fields into `bank.customer_pii` encrypted via `pgcrypto` (`pgp_sym_encrypt` + SHA-256 `hmac` lookup); hashed passwords with bcrypt (`bf`, cost 12) verified inside DB via `crypt()`; configured `audit.log_change()` trigger redaction lists for credentials and PII. | **Mitigated & Verified** |
| **VULN-03** | **SQL Injection (SQLi) & Verbose Error Leakage** (Dynamic SQL string concatenation and raw PostgreSQL error exposure) | **Critical** | Demonstrated in `06_sqli_lab/vulnerable_app.py` (port `5000`) vs. hardened `06_sqli_lab/secure_app.py` (port `5001`) and `backend_api.py` (port `5002`). | Replaced dynamic concatenation with `psycopg2` parameterized queries (`%s`), added strict input length/type/UUID validation, suppressed raw DB tracebacks/schema details in HTTP responses, and enforced `SET ROLE` least privilege on every connection. | **Mitigated & Verified** |
| **VULN-04** | **Malicious DBA / Insider Ledger Tampering** (Privileged user temporarily disabling `trg_tx_immutable` to alter historical transaction amounts) | **High** | Demonstrated in `05_tamper_test.sql` (`DISABLE TRIGGER trg_tx_immutable` -> `UPDATE bank.transactions` -> `ENABLE TRIGGER`); immediately flagged by `audit.verify_tx_chain()` and rendered as red **TAMPERED** alert in `dashboard.py` (port `5003`). | Enforced append-only triggers (`trg_tx_immutable`, `trg_tx_no_truncate`), Level 1 per-account SHA-256 hash chain (`trg_tx_chain` / `bank.compute_tx_hash()`), and Level 2 Merkle-root anchoring architecture (`audit.ledger_anchors`, `audit.compute_merkle_root()`, `audit.verify_root()`). | **Mitigated & Verified** |
| **VULN-05** | **Weak / Untested Backups & Cleartext Transport** (Unverified recovery, unencrypted DB traffic, exposed PostgreSQL port/files) | **High** | Binary custom dump verified via `backup_bank.dump` (`pg_dump -Fc` / `pg_restore` test); TLS & OS hardening documented in `hardening_guide.md`. | Implemented compressed binary backups (`pg_dump -Fc`) with documented `pg_restore` consistency checks; configured `postgresql.conf` (`ssl = on`, `TLSv1.2+`, `pgaudit`), `pg_hba.conf` (`hostnossl ... reject`, `hostssl ... scram-sha-256`), BitLocker FDE, Windows Firewall port `5432` rules, and NTFS ACL restrictions. | **Mitigated & Verified** |

---

## Part 2 — Technical Report Outline (M1 Cybersecurity — SSADS)

### 1. Introduction & Project Context
- **1.1 Organizational Scenario**: Financial institution database infrastructure (`bank_secure`) handling customer profiles, PII, accounts, transfers, and compliance logs.
- **1.2 Problem Statement & Threat Model**: Summary of baseline weaknesses (excessive privileges, plaintext PII, SQL injection, insider DBA tampering, weak backups, missing audit visibility).
- **1.3 Scope, Objectives & Lab Constraints**: Synthetic dataset policy, PostgreSQL 16 environment on Windows, Flutter Mobile & Desktop frontends, Flask middleware (`5002`) & Auditor Dashboard (`5003`).

### 2. System & Database Architecture
- **2.1 Multi-Tier Security Architecture**:
  - Presentation Layer: Flutter Mobile App (customers) & Desktop Platform (staff/monitoring).
  - Application Layer: Flask REST API (`backend_api.py`, port `5002`) + Auditor Monitoring Dashboard (`dashboard.py`, port `5003`).
  - Data Layer: PostgreSQL 16 (`bank` schema + `audit` schema).
  - Integrity Anchoring Layer: `audit.ledger_anchors` Merkle-root commitment design for private blockchain anchoring.
- **2.2 Relational Schema & Entity-Relationship Design (`01_schema_v3_1.sql`)**:
  - `bank` schema (8 tables): `employees`, `customers`, `customer_pii`, `customer_credentials`, `employee_credentials`, `accounts`, `transactions`, `login_events`.
  - `audit` schema (2 tables): `audit_logs`, `ledger_anchors`.
  - Referential integrity, domain `CHECK` constraints (20-digit account numbers, non-negative balances, positive amounts), and `citext` case-insensitive emails.
- **2.3 Atomic Operations & Concurrency (`07_secure_transfer.sql`)**:
  - PL/pgSQL `bank.secure_transfer()` design: `idempotency_key` deduplication, ascending `account_id` `FOR UPDATE` row locking, active status & balance validation, and ordered `transfer_out` / `transfer_in` inserts compatible with `trg_tx_chain`.

### 3. System, Network & OS Hardening (`hardening_guide.md`)
- **3.1 Transport Security (TLS/SSL)**:
  - `postgresql.conf` (`ssl = on`, `ssl_cert_file`, `ssl_key_file`, `ssl_min_protocol_version = 'TLSv1.2'`, `password_encryption = scram-sha-256`).
  - `pg_hba.conf` (`hostnossl ... reject`, `hostssl ... scram-sha-256` on loopback, default-deny remote hosts).
- **3.2 Windows Host Hardening**:
  - BitLocker full-disk encryption (protecting `data/` files, WAL segments, and `backup_bank.dump` at rest).
  - Windows Defender Firewall isolation for TCP port `5432`.
  - NTFS `icacls` least-privilege ACLs on `bin/`, `data/`, and `server.key` (`NT SERVICE\postgresql-x64-16`).

### 4. Access Control (RBAC) & Data Protection (`02_seed_data.sql`, `03_rbac.sql`, `04_test_access.sql`)
- **4.1 Principle of Least Privilege & Role Segregation**:
  - Revoking `PUBLIC` privileges; creating `NOLOGIN` functional roles (`api_auth`, `api_customer`, `api_staff`, `auditor_role`, `anchor_service`, `dba_role`).
  - Why applications connect and execute `SET ROLE ...` per request rather than operating as `postgres`.
- **4.2 Row-Level Security (RLS)**:
  - Policies `customers_self`, `accounts_self`, `tx_self` binding `api_customer` to `bank.current_customer_id()`.
  - Evidence screenshots from `04_test_access.sql` (Customer 1 isolated from Customer 2).
- **4.3 Cryptography & Data Masking**:
  - `pgcrypto` symmetric encryption (`pgp_sym_encrypt`) and salted/keyed `hmac(..., 'sha256')` lookups in `bank.customer_pii`.
  - Password hashing with bcrypt (`crypt(..., gen_salt('bf', 12))`) and account lockout (`failed_attempts`, `locked_until`).
  - Role-based API masking in `GET /api/customer_search` (`customer_service` masked output vs. `teller`/`manager` base output; `customer_pii` completely inaccessible to both).

### 5. SQL Injection Defense & Secure API Design (`06_sqli_lab/`, `backend_api.py`)
- **5.1 Vulnerability Demonstration (`vulnerable_app.py`, port `5000`)**:
  - Root cause analysis of string concatenation and verbose database error messages (error-based & boolean/time-based blind SQLi mechanics).
- **5.2 Countermeasures (`secure_app.py`, port `5001` & `backend_api.py`, port `5002`)**:
  - `psycopg2` parameterized queries (`%s` bind variables separating code from data).
  - Strict input validation (email regex, positive numeric/Decimal scale checks, UUID validation).
  - Generic error handling (HTTP 400/401/403/404/409/500 JSON responses with zero SQL/schema leakage) and explicit `commit()`/`rollback()` management.
  - Mock HS256 JWT authentication and endpoint RBAC enforcement.

### 6. Database Auditing, Monitoring & Incident Response (`dashboard.py`)
- **6.1 Multi-Layer Audit Architecture**:
  - Native PostgreSQL logging (`log_connections`, `log_disconnections`, `log_statement = 'all'`).
  - `pgAudit` configuration (`shared_preload_libraries = 'pgaudit'`, `pgaudit.log = 'write, ddl, role, misc'`).
  - Trigger-based `audit.audit_logs` via `audit.log_change()` with automated column redaction (`password_hash`, `mfa_secret_enc`, encrypted PII columns) and `app.actor_type` / `app.actor_id` attribution.
- **6.2 Auditor Monitoring Dashboard (`dashboard.py`, port `5003`)**:
  - Read-only `auditor_role` session displaying failed login attempts (`bank.login_events`) and real-time ledger integrity status (`SECURE` vs. `TAMPERED`).
- **6.3 Incident Response Procedure**:
  - Detection (`dashboard.py` alert / `login_events` brute-force spike / `pgaudit` DDL alert) -> Containment (revoke/lock account, freeze compromised accounts, isolate host) -> Eradication & Recovery (`pg_restore` from verified `backup_bank.dump`) -> Post-Incident Forensic Review.

### 7. Cryptographic Integrity & Blockchain Layer (`01_schema_v3_1.sql`, `05_tamper_test.sql`)
- **7.1 Append-Only Enforcement**:
  - `bank.block_change()` triggers preventing `UPDATE`, `DELETE`, and `TRUNCATE` on `bank.transactions`, `bank.login_events`, `audit.audit_logs`, and `audit.ledger_anchors`.
- **7.2 Level 1 Per-Account Hash Chain**:
  - How `trg_tx_chain` (`bank.chain_tx_row()`) uses `pg_advisory_xact_lock` per account to assign `chain_seq`, link `prev_hash`, and compute SHA-256 `row_hash`.
  - Why ascending `account_id` insert order in `07_secure_transfer.sql` is mandatory to prevent advisory lock deadlocks.
  - Tamper simulation (`05_tamper_test.sql`): proving why hash chaining catches a malicious DBA even after disabling `trg_tx_immutable` and bypassing `audit_logs`.
- **7.3 Level 2 Merkle-Root Blockchain Anchoring**:
  - Batch aggregation via `audit.compute_merkle_root()` and out-of-band comparison via `audit.verify_root()`, preventing even full-chain recomputation attacks by a compromised DBA.

### 8. Backup, Recovery & Integrated Security Assessment
- **8.1 Backup & Recovery Verification (`backup_bank.dump`)**:
  - Custom format `pg_dump -Fc` backup strategy, offline encrypted storage, and `pg_restore` consistency verification.
- **8.2 Vulnerability Register & Residual Risk**:
  - Complete Vulnerability Register summary (VULN-01 through VULN-05) and academic lab limitations (e.g., session `app.pii_key` vs. hardware HSM/KMS, self-signed TLS vs. enterprise PKI, mock HS256 JWT vs. RS256 OAuth/OIDC).

### 9. Conclusion & References
- **9.1 Summary of Implemented Controls & Verification Outcomes**.
- **9.2 References**: PostgreSQL 16 Documentation (`pgcrypto`, Row Security Policies, `pg_hba.conf`, `pgAudit`), OWASP SQL Injection Prevention & Password Storage Cheat Sheets, NIST SP 800-53 / CIS PostgreSQL Benchmark.
