-- =====================================================================
-- SSADS project: secure schema v3.1
-- Architecture: mobile app (customers) + desktop platform (employees,
-- monitoring) -> backend API -> PostgreSQL -> anchoring service -> private
-- blockchain (Merkle roots only)
-- PostgreSQL 16+  |  lab use with SYNTHETIC data only
--
-- HOW TO RUN
--   pgAdmin : create an empty database, open the Query Tool on it,
--             open this file and press F5.
--   psql    : psql -U postgres -d bank_secure -f "C:\full\path\01_schema.sql"
--
-- The whole script is ONE transaction: it either builds everything or
-- nothing, so a failed run never leaves a half-built database.
-- To rebuild from scratch, run 00_reset.sql first.
-- The last query prints a summary: compare it with the expected column.
-- No psql-only commands are used, so it also works in pgAdmin.
-- GRANT / REVOKE rules are written separately (03_rbac).
-- =====================================================================

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;   -- encryption, hashing, HMAC
CREATE EXTENSION IF NOT EXISTS citext;     -- case-insensitive email

CREATE SCHEMA IF NOT EXISTS bank;          -- business data
CREATE SCHEMA IF NOT EXISTS audit;         -- append-only audit trail

REVOKE ALL ON SCHEMA public FROM PUBLIC;   -- nobody gets rights by default

-- Roles the backend API switches into per request (SET LOCAL ROLE ...)
--   api_customer : a mobile-app customer, limited by Row-Level Security
--   api_staff    : an employee request from the desktop platform
--   api_auth     : login checks (the only role that reads credentials)
--   anchor_service : the separate service that anchors Merkle roots
DO $$
DECLARE r text;
BEGIN
    FOREACH r IN ARRAY ARRAY['api_customer','api_staff','api_auth','anchor_service'] LOOP
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
            EXECUTE format('CREATE ROLE %I NOLOGIN', r);
        END IF;
    END LOOP;
END $$;

-- ---------------------------------------------------------------------
-- 1. EMPLOYEES  (db_username is only for staff with a direct database
--    login, such as the DBA and the auditor; other staff use the API)
-- ---------------------------------------------------------------------
CREATE TABLE bank.employees (
    employee_id  bigint  GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    full_name    text    NOT NULL,
    email        citext  NOT NULL UNIQUE,
    job_role     text    NOT NULL
                 CHECK (job_role IN ('dba','teller','customer_service','auditor','manager')),
    department   text    NOT NULL,
    db_username  text    UNIQUE,
    is_active    boolean NOT NULL DEFAULT true,
    hired_at     date    NOT NULL DEFAULT current_date
);

-- ---------------------------------------------------------------------
-- 2. CUSTOMERS  (low-sensitivity profile data)
-- ---------------------------------------------------------------------
CREATE TABLE bank.customers (
    customer_id  bigint  GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    first_name   text    NOT NULL,
    last_name    text    NOT NULL,
    email        citext  NOT NULL UNIQUE,
    phone        text,
    status       text    NOT NULL DEFAULT 'active'
                 CHECK (status IN ('active','suspended','closed')),
    created_at   timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------
-- 3. CUSTOMER_PII  (highly confidential, isolated and encrypted)
--    national_id_enc  : pgp_sym_encrypt(...)  -> confidentiality
--    national_id_hash : hmac(...)             -> lookups + duplicate check
-- ---------------------------------------------------------------------
CREATE TABLE bank.customer_pii (
    customer_id       bigint PRIMARY KEY REFERENCES bank.customers(customer_id),
    national_id_enc   bytea  NOT NULL,
    national_id_hash  bytea  NOT NULL UNIQUE,
    date_of_birth     date   NOT NULL,
    address_enc       bytea
);

-- ---------------------------------------------------------------------
-- 4. CREDENTIALS  (login data, kept apart from profile data)
--    password_hash is computed by the API (argon2id or bcrypt)
-- ---------------------------------------------------------------------
CREATE TABLE bank.customer_credentials (
    customer_id          bigint  PRIMARY KEY REFERENCES bank.customers(customer_id),
    password_hash        text    NOT NULL,
    mfa_secret_enc       bytea,
    failed_attempts      integer NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0),
    locked_until         timestamptz,
    password_changed_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE bank.employee_credentials (
    employee_id          bigint  PRIMARY KEY REFERENCES bank.employees(employee_id),
    password_hash        text    NOT NULL,
    mfa_secret_enc       bytea,
    failed_attempts      integer NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0),
    locked_until         timestamptz,
    password_changed_at  timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------
-- 5. ACCOUNTS
-- ---------------------------------------------------------------------
CREATE TABLE bank.accounts (
    account_id      bigint        GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    customer_id     bigint        NOT NULL REFERENCES bank.customers(customer_id),
    account_number  text          NOT NULL UNIQUE
                    CHECK (account_number ~ '^[0-9]{20}$'),
    account_type    text          NOT NULL CHECK (account_type IN ('checking','savings')),
    currency        char(3)       NOT NULL DEFAULT 'DZD',
    balance         numeric(15,2) NOT NULL DEFAULT 0 CHECK (balance >= 0),
    status          text          NOT NULL DEFAULT 'active'
                    CHECK (status IN ('active','frozen','closed')),
    opened_at       timestamptz   NOT NULL DEFAULT now()
);
CREATE INDEX idx_accounts_customer ON bank.accounts(customer_id);

-- ---------------------------------------------------------------------
-- 6. TRANSACTIONS  (append-only ledger; corrections are new rows)
--    idempotency_key: a retry from the mobile app cannot pay twice
-- ---------------------------------------------------------------------
CREATE TABLE bank.transactions (
    transaction_id          bigint        GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    account_id              bigint        NOT NULL REFERENCES bank.accounts(account_id),
    counterpart_account_id  bigint        REFERENCES bank.accounts(account_id),
    processed_by            bigint        REFERENCES bank.employees(employee_id),
    idempotency_key         uuid          NOT NULL,
    tx_type                 text          NOT NULL
                            CHECK (tx_type IN ('deposit','withdrawal','transfer_in','transfer_out')),
    amount                  numeric(15,2) NOT NULL CHECK (amount > 0),
    balance_after           numeric(15,2) NOT NULL CHECK (balance_after >= 0),
    status                  text          NOT NULL DEFAULT 'completed'
                            CHECK (status IN ('completed','failed')),
    created_at              timestamptz   NOT NULL DEFAULT now(),
    chain_seq               bigint        NOT NULL,   -- set by trigger: 1, 2, 3 ... per account
    prev_hash               bytea,                    -- row_hash of the previous row of this account
    row_hash                bytea         NOT NULL,   -- sha256(prev_hash + this row), set by trigger
    CHECK (counterpart_account_id IS NULL OR counterpart_account_id <> account_id),
    UNIQUE (account_id, idempotency_key),
    UNIQUE (account_id, chain_seq)
);
CREATE INDEX idx_tx_account_date ON bank.transactions(account_id, created_at DESC);
CREATE INDEX idx_tx_processed_by ON bank.transactions(processed_by);

-- ---------------------------------------------------------------------
-- 7. LOGIN_EVENTS  (feeds the monitoring dashboard; append-only)
-- ---------------------------------------------------------------------
CREATE TABLE bank.login_events (
    event_id    bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    event_time  timestamptz NOT NULL DEFAULT now(),
    actor_type  text        NOT NULL CHECK (actor_type IN ('customer','employee')),
    actor_id    bigint,                      -- NULL when the login name is unknown
    channel     text        NOT NULL CHECK (channel IN ('mobile','desktop')),
    success     boolean     NOT NULL,
    reason      text,
    client_ip   inet
);
CREATE INDEX idx_login_time  ON bank.login_events(event_time DESC);
CREATE INDEX idx_login_actor ON bank.login_events(actor_type, actor_id, event_time DESC);

-- ---------------------------------------------------------------------
-- 8. AUDIT_LOGS  (append-only)
--    actor_type / actor_id : the real app user, set by the API per request
--    db_user               : the real database login (session_user)
-- ---------------------------------------------------------------------
CREATE TABLE audit.audit_logs (
    log_id      bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    event_time  timestamptz NOT NULL DEFAULT now(),
    actor_type  text        NOT NULL DEFAULT 'system'
                CHECK (actor_type IN ('customer','employee','system')),
    actor_id    bigint,
    db_user     text        NOT NULL DEFAULT session_user,
    client_ip   inet        DEFAULT inet_client_addr(),
    action      text        NOT NULL CHECK (action IN ('INSERT','UPDATE','DELETE')),
    table_name  text        NOT NULL,
    record_id   text,
    old_data    jsonb,
    new_data    jsonb
);
CREATE INDEX idx_audit_time       ON audit.audit_logs(event_time DESC);
CREATE INDEX idx_audit_table_user ON audit.audit_logs(table_name, db_user);
CREATE INDEX idx_audit_actor      ON audit.audit_logs(actor_type, actor_id);

-- ---------------------------------------------------------------------
-- 9. LEDGER_ANCHORS  (one row per batch anchored on the private blockchain)
--    Only the Merkle root leaves the database: no personal data, no balances.
-- ---------------------------------------------------------------------
CREATE TABLE audit.ledger_anchors (
    anchor_id    bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    source       text        NOT NULL CHECK (source IN ('transactions','audit_logs')),
    first_id     bigint      NOT NULL,
    last_id      bigint      NOT NULL,
    row_count    integer     NOT NULL CHECK (row_count > 0),
    merkle_root  bytea       NOT NULL,
    chain_tx_id  text,                        -- transaction id on the blockchain
    block_number bigint,
    status       text        NOT NULL DEFAULT 'pending'
                 CHECK (status IN ('pending','anchored','failed')),
    created_at   timestamptz NOT NULL DEFAULT now(),
    anchored_at  timestamptz,
    CHECK (last_id >= first_id),
    UNIQUE (source, first_id, last_id)
);

-- =====================================================================
-- TRIGGERS
-- =====================================================================

-- Generic audit trigger.
--   argument 1: primary-key column name
--   argument 2 (optional): comma-separated columns to REMOVE from the log,
--   so passwords, MFA secrets and ciphertext never reach the audit trail.
-- The API sets the actor at the start of each transaction:
--   SET LOCAL app.actor_type = 'employee';  SET LOCAL app.actor_id = '7';
CREATE OR REPLACE FUNCTION audit.log_change() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, audit
AS $$
DECLARE
    pk      text   := TG_ARGV[0];
    redact  text[] := COALESCE(string_to_array(TG_ARGV[1], ','), ARRAY[]::text[]);
    a_type  text   := COALESCE(NULLIF(current_setting('app.actor_type', true), ''), 'system');
    a_id    bigint := NULLIF(current_setting('app.actor_id', true), '')::bigint;
BEGIN
    INSERT INTO audit.audit_logs (actor_type, actor_id, action, table_name, record_id, old_data, new_data)
    VALUES (
        a_type,
        a_id,
        TG_OP,
        TG_TABLE_NAME,
        CASE WHEN TG_OP = 'DELETE' THEN to_jsonb(OLD) ->> pk ELSE to_jsonb(NEW) ->> pk END,
        CASE WHEN TG_OP IN ('UPDATE','DELETE') THEN to_jsonb(OLD) - redact END,
        CASE WHEN TG_OP IN ('INSERT','UPDATE') THEN to_jsonb(NEW) - redact END
    );
    RETURN NULL;
END;
$$;

-- Blocks UPDATE / DELETE / TRUNCATE on tables that must stay append-only
CREATE OR REPLACE FUNCTION bank.block_change() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
    RAISE EXCEPTION '% on %.% is not allowed (append-only table)',
        TG_OP, TG_TABLE_SCHEMA, TG_TABLE_NAME;
END;
$$;

CREATE TRIGGER trg_audit_employees
    AFTER INSERT OR UPDATE OR DELETE ON bank.employees
    FOR EACH ROW EXECUTE FUNCTION audit.log_change('employee_id');
CREATE TRIGGER trg_audit_customers
    AFTER INSERT OR UPDATE OR DELETE ON bank.customers
    FOR EACH ROW EXECUTE FUNCTION audit.log_change('customer_id');
CREATE TRIGGER trg_audit_customer_pii
    AFTER INSERT OR UPDATE OR DELETE ON bank.customer_pii
    FOR EACH ROW EXECUTE FUNCTION audit.log_change('customer_id',
        'national_id_enc,national_id_hash,address_enc,date_of_birth');
CREATE TRIGGER trg_audit_customer_credentials
    AFTER INSERT OR UPDATE OR DELETE ON bank.customer_credentials
    FOR EACH ROW EXECUTE FUNCTION audit.log_change('customer_id', 'password_hash,mfa_secret_enc');
CREATE TRIGGER trg_audit_employee_credentials
    AFTER INSERT OR UPDATE OR DELETE ON bank.employee_credentials
    FOR EACH ROW EXECUTE FUNCTION audit.log_change('employee_id', 'password_hash,mfa_secret_enc');
CREATE TRIGGER trg_audit_accounts
    AFTER INSERT OR UPDATE OR DELETE ON bank.accounts
    FOR EACH ROW EXECUTE FUNCTION audit.log_change('account_id');
CREATE TRIGGER trg_audit_transactions
    AFTER INSERT ON bank.transactions
    FOR EACH ROW EXECUTE FUNCTION audit.log_change('transaction_id');

CREATE TRIGGER trg_tx_immutable
    BEFORE UPDATE OR DELETE ON bank.transactions
    FOR EACH ROW EXECUTE FUNCTION bank.block_change();
CREATE TRIGGER trg_tx_no_truncate
    BEFORE TRUNCATE ON bank.transactions
    FOR EACH STATEMENT EXECUTE FUNCTION bank.block_change();
CREATE TRIGGER trg_login_immutable
    BEFORE UPDATE OR DELETE ON bank.login_events
    FOR EACH ROW EXECUTE FUNCTION bank.block_change();
CREATE TRIGGER trg_login_no_truncate
    BEFORE TRUNCATE ON bank.login_events
    FOR EACH STATEMENT EXECUTE FUNCTION bank.block_change();
CREATE TRIGGER trg_audit_immutable
    BEFORE UPDATE OR DELETE ON audit.audit_logs
    FOR EACH ROW EXECUTE FUNCTION bank.block_change();
CREATE TRIGGER trg_audit_no_truncate
    BEFORE TRUNCATE ON audit.audit_logs
    FOR EACH STATEMENT EXECUTE FUNCTION bank.block_change();

-- =====================================================================
-- HASH CHAIN AND BLOCKCHAIN ANCHORING
-- Level 1: every ledger row stores the hash of the previous row of the
--   same account, so an edit or a removed row in the middle breaks the chain.
-- Level 2: a SEPARATE anchoring service writes the Merkle root of each batch
--   to a private blockchain. A DBA who recomputes the whole chain after
--   tampering still cannot make the root match the on-chain copy.
-- Only hashes leave the database. Never put personal data on a chain.
-- RULE: insert ledger rows for several accounts in ascending account_id
--   order (the chain takes one advisory lock per account; a fixed order
--   avoids deadlocks between two opposite transfers).
-- =====================================================================

CREATE OR REPLACE FUNCTION bank.compute_tx_hash(prev bytea, r bank.transactions) RETURNS bytea
LANGUAGE sql STABLE
SET search_path = pg_catalog
AS $$
    SELECT public.digest(
        COALESCE(prev, ''::bytea) || convert_to(
            format('%s|%s|%s|%s|%s|%s|%s|%s|%s|%s|%s',
                   r.chain_seq, r.transaction_id, r.account_id, r.counterpart_account_id,
                   r.processed_by, r.idempotency_key, r.tx_type, r.amount, r.balance_after,
                   r.status,
                   to_char(r.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US')),
            'UTF8'),
        'sha256')
$$;

CREATE OR REPLACE FUNCTION bank.chain_tx_row() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
    last_seq bigint;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtextextended('ledger:' || NEW.account_id::text, 0));
    SELECT t.chain_seq, t.row_hash INTO last_seq, NEW.prev_hash
      FROM bank.transactions t
     WHERE t.account_id = NEW.account_id
     ORDER BY t.chain_seq DESC
     LIMIT 1;
    NEW.chain_seq := COALESCE(last_seq, 0) + 1;
    NEW.row_hash  := bank.compute_tx_hash(NEW.prev_hash, NEW);
    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_tx_chain
    BEFORE INSERT ON bank.transactions
    FOR EACH ROW EXECUTE FUNCTION bank.chain_tx_row();

-- Level 1 check: returns one row per broken ledger row (empty = chain intact)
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

-- Merkle root of a batch (source: 'transactions' or 'audit_logs')
CREATE OR REPLACE FUNCTION audit.compute_merkle_root(p_source text, p_first bigint, p_last bigint)
RETURNS bytea
LANGUAGE plpgsql STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
    leaves bytea[];
    nxt    bytea[];
    i      integer;
BEGIN
    IF p_source = 'transactions' THEN
        SELECT array_agg(t.row_hash ORDER BY t.transaction_id) INTO leaves
          FROM bank.transactions t
         WHERE t.transaction_id BETWEEN p_first AND p_last;
    ELSIF p_source = 'audit_logs' THEN
        SELECT array_agg(
                   public.digest(convert_to(
                       format('%s|%s|%s|%s|%s|%s|%s|%s|%s|%s|%s',
                              a.log_id,
                              to_char(a.event_time AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US'),
                              a.actor_type, a.actor_id, a.db_user, a.client_ip, a.action,
                              a.table_name, a.record_id, a.old_data, a.new_data),
                       'UTF8'), 'sha256')
                   ORDER BY a.log_id) INTO leaves
          FROM audit.audit_logs a
         WHERE a.log_id BETWEEN p_first AND p_last;
    ELSE
        RAISE EXCEPTION 'unknown source: %', p_source;
    END IF;

    IF leaves IS NULL THEN
        RETURN NULL;
    END IF;

    WHILE array_length(leaves, 1) > 1 LOOP
        nxt := ARRAY[]::bytea[];
        i := 1;
        WHILE i <= array_length(leaves, 1) LOOP
            nxt := nxt || public.digest(leaves[i] || COALESCE(leaves[i + 1], leaves[i]), 'sha256');
            i := i + 2;
        END LOOP;
        leaves := nxt;
    END LOOP;
    RETURN leaves[1];
END;
$$;

-- Level 2 check: the anchoring service passes the root it READ FROM THE
-- BLOCKCHAIN (never the copy stored in ledger_anchors).
CREATE OR REPLACE FUNCTION audit.verify_root(p_source text, p_first bigint, p_last bigint, p_expected bytea)
RETURNS boolean
LANGUAGE sql STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$ SELECT audit.compute_merkle_root(p_source, p_first, p_last) IS NOT DISTINCT FROM p_expected $$;

CREATE TRIGGER trg_audit_anchors
    AFTER INSERT OR UPDATE OR DELETE ON audit.ledger_anchors
    FOR EACH ROW EXECUTE FUNCTION audit.log_change('anchor_id');
CREATE TRIGGER trg_anchors_no_delete
    BEFORE DELETE ON audit.ledger_anchors
    FOR EACH ROW EXECUTE FUNCTION bank.block_change();
CREATE TRIGGER trg_anchors_no_truncate
    BEFORE TRUNCATE ON audit.ledger_anchors
    FOR EACH STATEMENT EXECUTE FUNCTION bank.block_change();

-- =====================================================================
-- ROW-LEVEL SECURITY
-- A customer request can only see that customer's rows, even if the API
-- has a bug. The API sets the customer per request:
--   SET LOCAL ROLE api_customer;  SET LOCAL app.customer_id = '42';
-- The table owner and superusers bypass RLS: never use them in the API.
-- =====================================================================
CREATE OR REPLACE FUNCTION bank.current_customer_id() RETURNS bigint
LANGUAGE sql STABLE
SET search_path = pg_catalog
AS $$ SELECT NULLIF(current_setting('app.customer_id', true), '')::bigint $$;

ALTER TABLE bank.customers    ENABLE ROW LEVEL SECURITY;
ALTER TABLE bank.accounts     ENABLE ROW LEVEL SECURITY;
ALTER TABLE bank.transactions ENABLE ROW LEVEL SECURITY;

CREATE POLICY customers_self ON bank.customers FOR SELECT TO api_customer
    USING (customer_id = bank.current_customer_id());
CREATE POLICY customers_staff ON bank.customers FOR ALL TO api_staff
    USING (true) WITH CHECK (true);

CREATE POLICY accounts_self ON bank.accounts FOR SELECT TO api_customer
    USING (customer_id = bank.current_customer_id());
CREATE POLICY accounts_staff ON bank.accounts FOR ALL TO api_staff
    USING (true) WITH CHECK (true);

CREATE POLICY tx_self ON bank.transactions FOR SELECT TO api_customer
    USING (account_id IN (SELECT account_id FROM bank.accounts
                          WHERE customer_id = bank.current_customer_id()));
CREATE POLICY tx_staff ON bank.transactions FOR ALL TO api_staff
    USING (true) WITH CHECK (true);

COMMIT;

-- =====================================================================
-- VERIFICATION SUMMARY (take a screenshot of this result as evidence)
-- Every row should show the same value in "found" and "expected".
-- =====================================================================
SELECT check_name, found, expected, CASE WHEN found = expected THEN 'OK' ELSE 'CHECK' END AS result
FROM (
    SELECT 1 AS n, 'tables in schema bank' AS check_name,
           (SELECT count(*) FROM pg_tables WHERE schemaname = 'bank') AS found, 8 AS expected
    UNION ALL
    SELECT 2, 'tables in schema audit',
           (SELECT count(*) FROM pg_tables WHERE schemaname = 'audit'), 2
    UNION ALL
    SELECT 3, 'tables with row-level security',
           (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
             WHERE n.nspname = 'bank' AND c.relkind = 'r' AND c.relrowsecurity), 3
    UNION ALL
    SELECT 4, 'row-level security policies',
           (SELECT count(*) FROM pg_policies WHERE schemaname = 'bank'), 6
    UNION ALL
    SELECT 5, 'triggers (audit, append-only, hash chain)',
           (SELECT count(*) FROM pg_trigger t
              JOIN pg_class c ON c.oid = t.tgrelid
              JOIN pg_namespace n ON n.oid = c.relnamespace
             WHERE NOT t.tgisinternal AND n.nspname IN ('bank', 'audit')), 17
    UNION ALL
    SELECT 6, 'functions in schemas bank and audit',
           (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
             WHERE n.nspname IN ('bank', 'audit')), 8
    UNION ALL
    SELECT 7, 'api roles created',
           (SELECT count(*) FROM pg_roles
             WHERE rolname IN ('api_customer','api_staff','api_auth','anchor_service')), 4
) v
ORDER BY n;

-- =====================================================================
-- EXAMPLE (synthetic): inserting encrypted PII
-- The key comes from a session setting, never hard-coded in the table
-- or the application source:   SET app.pii_key = '<lab-only-key>';
-- =====================================================================
-- INSERT INTO bank.customers (first_name, last_name, email)
--   VALUES ('Test', 'Customer', 'test.customer@example.com');
-- INSERT INTO bank.customer_pii (customer_id, national_id_enc, national_id_hash, date_of_birth)
--   VALUES (1,
--           pgp_sym_encrypt('1234567890123456', current_setting('app.pii_key')),
--           hmac('1234567890123456', current_setting('app.pii_key'), 'sha256'),
--           '1990-01-01');
