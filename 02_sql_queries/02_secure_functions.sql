-- =====================================================================
-- Security-definer functions for authentication, registration, and
-- atomic fund transfers / teller transactions.
-- Fixed search_path, zero dynamic SQL, EXECUTE granted only in
-- 03_rbac/03_rbac.sql.
-- =====================================================================

ALTER DEFAULT PRIVILEGES IN SCHEMA bank REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA audit REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

-- Identity of the employee in app.actor_id. Granted only to api_login so the
-- API can choose a restricted role before SET LOCAL ROLE. Returns no secrets.
CREATE OR REPLACE FUNCTION bank.current_employee_status()
RETURNS TABLE (employee_id bigint, job_role text, is_active boolean)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, bank
AS $$
    SELECT e.employee_id, e.job_role, e.is_active
      FROM bank.employees e
     WHERE e.employee_id = NULLIF(current_setting('app.actor_id', true), '')::bigint
$$;

-- Login lookup. Argon2id is verified in the API because pgcrypto has no
-- Argon2id (OWASP Password Storage Cheat Sheet). The hash and decrypted MFA
-- secret are returned only to api_auth.
CREATE OR REPLACE FUNCTION bank.auth_lookup_customer(p_email text)
RETURNS TABLE (
    customer_id bigint,
    password_hash text,
    mfa_secret text,
    failed_attempts integer,
    locked_until timestamptz,
    status text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, bank, public
AS $$
    SELECT c.customer_id,
           cred.password_hash,
           CASE
               WHEN cred.mfa_secret_enc IS NULL THEN NULL::text
               ELSE public.pgp_sym_decrypt(
                        cred.mfa_secret_enc,
                        current_setting('app.pii_key')
                    )::text
           END,
           cred.failed_attempts,
           cred.locked_until,
           c.status
      FROM bank.customers c
      JOIN bank.customer_credentials cred ON cred.customer_id = c.customer_id
     WHERE c.email = p_email
$$;

CREATE OR REPLACE FUNCTION bank.auth_lookup_employee(p_email text)
RETURNS TABLE (
    employee_id bigint,
    full_name text,
    department text,
    password_hash text,
    mfa_secret text,
    failed_attempts integer,
    locked_until timestamptz,
    job_role text,
    is_active boolean
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, bank, public
AS $$
    SELECT e.employee_id,
           e.full_name,
           e.department,
           cred.password_hash,
           CASE
               WHEN cred.mfa_secret_enc IS NULL THEN NULL::text
               ELSE public.pgp_sym_decrypt(
                        cred.mfa_secret_enc,
                        current_setting('app.pii_key')
                    )::text
           END,
           cred.failed_attempts,
           cred.locked_until,
           e.job_role,
           e.is_active
      FROM bank.employees e
      JOIN bank.employee_credentials cred ON cred.employee_id = e.employee_id
     WHERE e.email = p_email
$$;

CREATE OR REPLACE FUNCTION bank.auth_lookup_employee_by_id(p_employee_id bigint)
RETURNS TABLE (
    employee_id bigint,
    full_name text,
    email text,
    department text,
    password_hash text,
    mfa_secret text,
    failed_attempts integer,
    locked_until timestamptz,
    job_role text,
    is_active boolean
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, bank, public
AS $$
    SELECT e.employee_id,
           e.full_name,
           e.email::text,
           e.department,
           cred.password_hash,
           CASE
               WHEN cred.mfa_secret_enc IS NULL THEN NULL::text
               ELSE public.pgp_sym_decrypt(
                        cred.mfa_secret_enc,
                        current_setting('app.pii_key')
                    )::text
           END,
           cred.failed_attempts,
           cred.locked_until,
           e.job_role,
           e.is_active
      FROM bank.employees e
      JOIN bank.employee_credentials cred ON cred.employee_id = e.employee_id
     WHERE e.employee_id = p_employee_id
$$;

CREATE OR REPLACE FUNCTION bank.auth_register_customer_failure(p_customer_id bigint)
RETURNS timestamptz
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, bank
AS $$
DECLARE
    v_locked timestamptz;
BEGIN
    UPDATE bank.customer_credentials
       SET failed_attempts = failed_attempts + 1,
           locked_until = CASE
               WHEN failed_attempts + 1 >= 5 THEN now() + interval '15 minutes'
               ELSE locked_until
           END
     WHERE customer_id = p_customer_id
     RETURNING locked_until INTO v_locked;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'account is not available' USING ERRCODE = '42501';
    END IF;
    RETURN v_locked;
END;
$$;

CREATE OR REPLACE FUNCTION bank.auth_register_customer_success(p_customer_id bigint)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, bank
AS $$
BEGIN
    UPDATE bank.customer_credentials
       SET failed_attempts = 0,
           locked_until = NULL
     WHERE customer_id = p_customer_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'account is not available' USING ERRCODE = '42501';
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION bank.auth_register_employee_failure(p_employee_id bigint)
RETURNS timestamptz
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, bank
AS $$
DECLARE
    v_locked timestamptz;
BEGIN
    UPDATE bank.employee_credentials
       SET failed_attempts = failed_attempts + 1,
           locked_until = CASE
               WHEN failed_attempts + 1 >= 5 THEN now() + interval '15 minutes'
               ELSE locked_until
           END
     WHERE employee_id = p_employee_id
     RETURNING locked_until INTO v_locked;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'account is not available' USING ERRCODE = '42501';
    END IF;
    RETURN v_locked;
END;
$$;

CREATE OR REPLACE FUNCTION bank.auth_register_employee_success(p_employee_id bigint)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, bank
AS $$
BEGIN
    UPDATE bank.employee_credentials
       SET failed_attempts = 0,
           locked_until = NULL
     WHERE employee_id = p_employee_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'account is not available' USING ERRCODE = '42501';
    END IF;
END;
$$;

-- Self-registration helpers granted ONLY to api_auth (keeping zero table grants on api_auth).
CREATE OR REPLACE FUNCTION bank.auth_register_customer(
    p_first_name text,
    p_last_name text,
    p_email text,
    p_password_hash text
) RETURNS TABLE (
    customer_id bigint,
    account_id bigint,
    account_number text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, bank, public
AS $$
DECLARE
    v_cust_id bigint;
    v_acct_id bigint;
    v_acct_num text;
BEGIN
    IF btrim(COALESCE(p_first_name, '')) = ''
       OR btrim(COALESCE(p_last_name, '')) = ''
       OR btrim(COALESCE(p_email, '')) = ''
       OR btrim(COALESCE(p_password_hash, '')) = '' THEN
        RAISE EXCEPTION 'invalid registration fields' USING ERRCODE = '22023';
    END IF;

    INSERT INTO bank.customers (first_name, last_name, email)
    VALUES (left(btrim(p_first_name), 60), left(btrim(p_last_name), 60), left(btrim(p_email), 120))
    RETURNING bank.customers.customer_id INTO v_cust_id;

    INSERT INTO bank.customer_credentials (customer_id, password_hash)
    VALUES (v_cust_id, p_password_hash);

    v_acct_num := '4000' || lpad(v_cust_id::text, 16, '0');
    INSERT INTO bank.accounts (customer_id, account_number, account_type, currency, balance, status)
    VALUES (v_cust_id, v_acct_num, 'checking', 'DZD', 0.00, 'active')
    RETURNING bank.accounts.account_id INTO v_acct_id;

    customer_id := v_cust_id;
    account_id := v_acct_id;
    account_number := v_acct_num;
    RETURN NEXT;
END;
$$;

CREATE OR REPLACE FUNCTION bank.auth_register_employee(
    p_full_name text,
    p_email text,
    p_job_role text,
    p_department text,
    p_password_hash text,
    p_totp_secret text
) RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, bank, public
AS $$
DECLARE
    v_emp_id bigint;
BEGIN
    IF p_job_role NOT IN ('customer_service', 'teller', 'manager', 'auditor') THEN
        RAISE EXCEPTION 'role is not permitted for self-registration' USING ERRCODE = '42501';
    END IF;
    IF btrim(COALESCE(p_full_name, '')) = ''
       OR btrim(COALESCE(p_email, '')) = ''
       OR btrim(COALESCE(p_password_hash, '')) = ''
       OR btrim(COALESCE(p_totp_secret, '')) = '' THEN
        RAISE EXCEPTION 'invalid employee registration fields' USING ERRCODE = '22023';
    END IF;

    INSERT INTO bank.employees (full_name, email, job_role, department)
    VALUES (
        left(btrim(p_full_name), 120),
        left(btrim(p_email), 120),
        p_job_role,
        COALESCE(NULLIF(btrim(p_department), ''), 'Retail')
    )
    RETURNING employee_id INTO v_emp_id;

    INSERT INTO bank.employee_credentials (employee_id, password_hash, mfa_secret_enc)
    VALUES (
        v_emp_id,
        p_password_hash,
        public.pgp_sym_encrypt(p_totp_secret, current_setting('app.pii_key'))
    );

    RETURN v_emp_id;
END;
$$;

CREATE OR REPLACE FUNCTION bank.auth_record_login(
    p_actor_type text,
    p_actor_id bigint,
    p_channel text,
    p_success boolean,
    p_reason text,
    p_client_ip text
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, bank
AS $$
DECLARE
    v_ip inet;
BEGIN
    IF p_actor_type NOT IN ('customer', 'employee') THEN
        RAISE EXCEPTION 'invalid actor' USING ERRCODE = '22023';
    END IF;
    IF p_channel NOT IN ('mobile', 'desktop') THEN
        RAISE EXCEPTION 'invalid channel' USING ERRCODE = '22023';
    END IF;
    BEGIN
        v_ip := NULLIF(p_client_ip, '')::inet;
    EXCEPTION
        WHEN invalid_text_representation THEN
            v_ip := NULL;
    END;
    INSERT INTO bank.login_events (actor_type, actor_id, channel, success, reason, client_ip)
    VALUES (p_actor_type, p_actor_id, p_channel, p_success, left(p_reason, 80), v_ip);
END;
$$;

-- Customer money transfer. Locks accounts in account_id order, writes the
-- ledger in that same order, and treats an idempotency key as a replay.
CREATE OR REPLACE FUNCTION bank.transfer_funds(
    p_source_account_number text,
    p_destination_account_number text,
    p_amount numeric,
    p_idempotency_key uuid
) RETURNS TABLE (
    transfer_out_id bigint,
    transfer_in_id bigint,
    currency char(3),
    source_balance numeric,
    replayed boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, bank
AS $$
DECLARE
    v_customer bigint := bank.current_customer_id();
    v_src_id bigint;
    v_dst_id bigint;
    v_src bank.accounts%ROWTYPE;
    v_dst bank.accounts%ROWTYPE;
    v_locked bank.accounts%ROWTYPE;
    v_existing_id bigint;
    v_existing_cp bigint;
    v_existing_amount numeric;
    v_existing_balance numeric;
    v_existing_in bigint;
BEGIN
    IF v_customer IS NULL THEN
        RAISE EXCEPTION 'customer context is not set' USING ERRCODE = '42501';
    END IF;
    IF p_idempotency_key IS NULL
       OR p_source_account_number IS NULL
       OR p_destination_account_number IS NULL
       OR p_source_account_number !~ '^[0-9]{20}$'
       OR p_destination_account_number !~ '^[0-9]{20}$'
    THEN
        RAISE EXCEPTION 'accounts must differ' USING ERRCODE = '22023';
    END IF;
    IF p_amount IS NULL OR p_amount <= 0 OR p_amount <> round(p_amount, 2) THEN
        RAISE EXCEPTION 'amount must be a positive amount with at most 2 decimal places'
            USING ERRCODE = '22023';
    END IF;
    IF p_source_account_number = p_destination_account_number THEN
        RAISE EXCEPTION 'accounts must differ' USING ERRCODE = '22023';
    END IF;

    SELECT a.account_id INTO v_src_id
      FROM bank.accounts a
     WHERE a.account_number = p_source_account_number;
    SELECT a.account_id INTO v_dst_id
      FROM bank.accounts a
     WHERE a.account_number = p_destination_account_number;

    IF v_src_id IS NULL OR v_src_id = v_dst_id THEN
        RAISE EXCEPTION 'source account is not available' USING ERRCODE = '42501';
    END IF;
    IF v_dst_id IS NULL THEN
        RAISE EXCEPTION 'destination account is not available' USING ERRCODE = 'P0002';
    END IF;

    IF v_src_id < v_dst_id THEN
        SELECT * INTO v_src FROM bank.accounts WHERE account_id = v_src_id FOR UPDATE;
        SELECT * INTO v_dst FROM bank.accounts WHERE account_id = v_dst_id FOR UPDATE;
    ELSE
        SELECT * INTO v_locked FROM bank.accounts WHERE account_id = v_dst_id FOR UPDATE;
        SELECT * INTO v_src FROM bank.accounts WHERE account_id = v_src_id FOR UPDATE;
        v_dst := v_locked;
    END IF;

    IF v_src.account_id IS NULL OR v_src.customer_id <> v_customer THEN
        RAISE EXCEPTION 'source account is not available' USING ERRCODE = '42501';
    END IF;
    IF v_dst.account_id IS NULL THEN
        RAISE EXCEPTION 'destination account is not available' USING ERRCODE = 'P0002';
    END IF;
    IF v_src.status <> 'active' OR v_dst.status <> 'active' THEN
        RAISE EXCEPTION 'account is not active' USING ERRCODE = '22023';
    END IF;
    IF v_src.currency <> v_dst.currency THEN
        RAISE EXCEPTION 'currency mismatch' USING ERRCODE = '22023';
    END IF;

    SELECT t.transaction_id, t.counterpart_account_id, t.amount, t.balance_after
      INTO v_existing_id, v_existing_cp, v_existing_amount, v_existing_balance
      FROM bank.transactions t
     WHERE t.account_id = v_src.account_id
       AND t.idempotency_key = p_idempotency_key
       AND t.tx_type = 'transfer_out';
    IF FOUND THEN
        IF v_existing_cp IS DISTINCT FROM v_dst.account_id
           OR v_existing_amount IS DISTINCT FROM p_amount
        THEN
            RAISE EXCEPTION 'idempotency key already used' USING ERRCODE = 'P0004';
        END IF;
        SELECT t.transaction_id INTO v_existing_in
          FROM bank.transactions t
         WHERE t.account_id = v_dst.account_id
           AND t.idempotency_key = p_idempotency_key
           AND t.tx_type = 'transfer_in';
        transfer_out_id := v_existing_id;
        transfer_in_id := v_existing_in;
        currency := v_src.currency;
        source_balance := v_existing_balance;
        replayed := true;
        RETURN NEXT;
        RETURN;
    END IF;

    IF v_src.balance < p_amount THEN
        RAISE EXCEPTION 'insufficient balance' USING ERRCODE = 'P0001';
    END IF;

    BEGIN
        UPDATE bank.accounts
           SET balance = balance - p_amount
         WHERE account_id = v_src.account_id;
        UPDATE bank.accounts
           SET balance = balance + p_amount
         WHERE account_id = v_dst.account_id;

        IF v_src.account_id < v_dst.account_id THEN
            INSERT INTO bank.transactions (
                account_id, counterpart_account_id, idempotency_key, tx_type,
                amount, balance_after, status, chain_seq, row_hash
            ) VALUES (
                v_src.account_id, v_dst.account_id, p_idempotency_key, 'transfer_out',
                p_amount, v_src.balance - p_amount, 'completed', 0, '\x00'::bytea
            ) RETURNING transaction_id INTO transfer_out_id;
            INSERT INTO bank.transactions (
                account_id, counterpart_account_id, idempotency_key, tx_type,
                amount, balance_after, status, chain_seq, row_hash
            ) VALUES (
                v_dst.account_id, v_src.account_id, p_idempotency_key, 'transfer_in',
                p_amount, v_dst.balance + p_amount, 'completed', 0, '\x00'::bytea
            ) RETURNING transaction_id INTO transfer_in_id;
        ELSE
            INSERT INTO bank.transactions (
                account_id, counterpart_account_id, idempotency_key, tx_type,
                amount, balance_after, status, chain_seq, row_hash
            ) VALUES (
                v_dst.account_id, v_src.account_id, p_idempotency_key, 'transfer_in',
                p_amount, v_dst.balance + p_amount, 'completed', 0, '\x00'::bytea
            ) RETURNING transaction_id INTO transfer_in_id;
            INSERT INTO bank.transactions (
                account_id, counterpart_account_id, idempotency_key, tx_type,
                amount, balance_after, status, chain_seq, row_hash
            ) VALUES (
                v_src.account_id, v_dst.account_id, p_idempotency_key, 'transfer_out',
                p_amount, v_src.balance - p_amount, 'completed', 0, '\x00'::bytea
            ) RETURNING transaction_id INTO transfer_out_id;
        END IF;

        currency := v_src.currency;
        source_balance := v_src.balance - p_amount;
        replayed := false;
        RETURN NEXT;
    EXCEPTION
        WHEN unique_violation THEN
            SELECT t.transaction_id, t.counterpart_account_id, t.amount, t.balance_after
              INTO v_existing_id, v_existing_cp, v_existing_amount, v_existing_balance
              FROM bank.transactions t
             WHERE t.account_id = v_src.account_id
               AND t.idempotency_key = p_idempotency_key
               AND t.tx_type = 'transfer_out';
            IF NOT FOUND
               OR v_existing_cp IS DISTINCT FROM v_dst.account_id
               OR v_existing_amount IS DISTINCT FROM p_amount
            THEN
                RAISE EXCEPTION 'idempotency key already used' USING ERRCODE = 'P0004';
            END IF;
            SELECT t.transaction_id INTO transfer_in_id
              FROM bank.transactions t
             WHERE t.account_id = v_dst.account_id
               AND t.idempotency_key = p_idempotency_key
               AND t.tx_type = 'transfer_in';
            transfer_out_id := v_existing_id;
            currency := v_src.currency;
            source_balance := v_existing_balance;
            replayed := true;
            RETURN NEXT;
    END;
END;
$$;

-- Staff money transfer for teller / manager desktop workflows.
-- Enforces role check inside PostgreSQL, ascending account_id locking,
-- processed_by attribution, and idempotency.
CREATE OR REPLACE FUNCTION bank.staff_transfer_funds(
    p_from_account_id bigint,
    p_to_account_id bigint,
    p_amount numeric,
    p_idempotency_key uuid
) RETURNS TABLE (
    transfer_out_id bigint,
    transfer_in_id bigint,
    currency char(3),
    source_balance numeric,
    replayed boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, bank
AS $$
DECLARE
    v_actor bigint := NULLIF(current_setting('app.actor_id', true), '')::bigint;
    v_role text;
    v_src bank.accounts%ROWTYPE;
    v_dst bank.accounts%ROWTYPE;
    v_locked bank.accounts%ROWTYPE;
    v_existing_id bigint;
    v_existing_cp bigint;
    v_existing_amount numeric;
    v_existing_balance numeric;
    v_existing_in bigint;
BEGIN
    SELECT e.job_role INTO v_role
      FROM bank.employees e
     WHERE e.employee_id = v_actor
       AND e.is_active;
    IF v_role IS NULL OR v_role NOT IN ('teller', 'manager') THEN
        RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
    END IF;

    IF p_from_account_id IS NULL OR p_to_account_id IS NULL OR p_idempotency_key IS NULL THEN
        RAISE EXCEPTION 'accounts and idempotency key are required' USING ERRCODE = '22023';
    END IF;
    IF p_from_account_id = p_to_account_id THEN
        RAISE EXCEPTION 'accounts must differ' USING ERRCODE = '22023';
    END IF;
    IF p_amount IS NULL OR p_amount <= 0 OR p_amount <> round(p_amount, 2) THEN
        RAISE EXCEPTION 'amount must be positive with at most 2 decimal places' USING ERRCODE = '22023';
    END IF;

    IF p_from_account_id < p_to_account_id THEN
        SELECT * INTO v_src FROM bank.accounts WHERE account_id = p_from_account_id FOR UPDATE;
        SELECT * INTO v_dst FROM bank.accounts WHERE account_id = p_to_account_id FOR UPDATE;
    ELSE
        SELECT * INTO v_locked FROM bank.accounts WHERE account_id = p_to_account_id FOR UPDATE;
        SELECT * INTO v_src FROM bank.accounts WHERE account_id = p_from_account_id FOR UPDATE;
        v_dst := v_locked;
    END IF;

    IF v_src.account_id IS NULL THEN
        RAISE EXCEPTION 'source account not found' USING ERRCODE = 'P0002';
    END IF;
    IF v_dst.account_id IS NULL THEN
        RAISE EXCEPTION 'destination account not found' USING ERRCODE = 'P0002';
    END IF;
    IF v_src.status <> 'active' OR v_dst.status <> 'active' THEN
        RAISE EXCEPTION 'account is not active' USING ERRCODE = '22023';
    END IF;
    IF v_src.currency <> v_dst.currency THEN
        RAISE EXCEPTION 'currency mismatch' USING ERRCODE = '22023';
    END IF;

    SELECT t.transaction_id, t.counterpart_account_id, t.amount, t.balance_after
      INTO v_existing_id, v_existing_cp, v_existing_amount, v_existing_balance
      FROM bank.transactions t
     WHERE t.account_id = v_src.account_id
       AND t.idempotency_key = p_idempotency_key
       AND t.tx_type = 'transfer_out';
    IF FOUND THEN
        IF v_existing_cp IS DISTINCT FROM v_dst.account_id
           OR v_existing_amount IS DISTINCT FROM p_amount
        THEN
            RAISE EXCEPTION 'idempotency key already used' USING ERRCODE = 'P0004';
        END IF;
        SELECT t.transaction_id INTO v_existing_in
          FROM bank.transactions t
         WHERE t.account_id = v_dst.account_id
           AND t.idempotency_key = p_idempotency_key
           AND t.tx_type = 'transfer_in';
        transfer_out_id := v_existing_id;
        transfer_in_id := v_existing_in;
        currency := v_src.currency;
        source_balance := v_existing_balance;
        replayed := true;
        RETURN NEXT;
        RETURN;
    END IF;

    IF v_src.balance < p_amount THEN
        RAISE EXCEPTION 'insufficient balance' USING ERRCODE = 'P0001';
    END IF;

    UPDATE bank.accounts SET balance = balance - p_amount WHERE account_id = v_src.account_id;
    UPDATE bank.accounts SET balance = balance + p_amount WHERE account_id = v_dst.account_id;

    IF v_src.account_id < v_dst.account_id THEN
        INSERT INTO bank.transactions (
            account_id, counterpart_account_id, processed_by, idempotency_key, tx_type,
            amount, balance_after, status, chain_seq, row_hash
        ) VALUES (
            v_src.account_id, v_dst.account_id, v_actor, p_idempotency_key, 'transfer_out',
            p_amount, v_src.balance - p_amount, 'completed', 0, '\x00'::bytea
        ) RETURNING transaction_id INTO transfer_out_id;
        INSERT INTO bank.transactions (
            account_id, counterpart_account_id, processed_by, idempotency_key, tx_type,
            amount, balance_after, status, chain_seq, row_hash
        ) VALUES (
            v_dst.account_id, v_src.account_id, v_actor, p_idempotency_key, 'transfer_in',
            p_amount, v_dst.balance + p_amount, 'completed', 0, '\x00'::bytea
        ) RETURNING transaction_id INTO transfer_in_id;
    ELSE
        INSERT INTO bank.transactions (
            account_id, counterpart_account_id, processed_by, idempotency_key, tx_type,
            amount, balance_after, status, chain_seq, row_hash
        ) VALUES (
            v_dst.account_id, v_src.account_id, v_actor, p_idempotency_key, 'transfer_in',
            p_amount, v_dst.balance + p_amount, 'completed', 0, '\x00'::bytea
        ) RETURNING transaction_id INTO transfer_in_id;
        INSERT INTO bank.transactions (
            account_id, counterpart_account_id, processed_by, idempotency_key, tx_type,
            amount, balance_after, status, chain_seq, row_hash
        ) VALUES (
            v_src.account_id, v_dst.account_id, v_actor, p_idempotency_key, 'transfer_out',
            p_amount, v_src.balance - p_amount, 'completed', 0, '\x00'::bytea
        ) RETURNING transaction_id INTO transfer_out_id;
    END IF;

    currency := v_src.currency;
    source_balance := v_src.balance - p_amount;
    replayed := false;
    RETURN NEXT;
END;
$$;
