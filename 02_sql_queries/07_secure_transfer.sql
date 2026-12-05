-- =====================================================================
-- 07_secure_transfer.sql
-- Phase 3: Secure Atomic Transfer Procedure + Supporting Auth Grants
-- Database: bank_secure (PostgreSQL 16)
--
-- HOW TO RUN:
--   pgAdmin : Open Query Tool on bank_secure -> open this file -> F5
--   psql    : psql -U postgres -d bank_secure -f 07_secure_transfer.sql
-- =====================================================================

BEGIN;

-- ---------------------------------------------------------------------
-- 1. SECURE TRANSFER FUNCTION
--    Transfers funds atomically between two active accounts.
--
--    Security & Concurrency Guarantees:
--      a) Input validation rejects NULLs, self-transfers, non-positive
--         amounts, and sub-cent precision (> 2 decimal places).
--      b) Idempotency check prevents duplicate execution on client retries
--         and rejects reuse of an idempotency_key for different parameters.
--      c) Deadlock prevention: both account row locks (FOR UPDATE) AND
--         ledger inserts (which trigger trg_tx_chain's per-account
--         advisory locks) occur strictly in ascending account_id order.
--      d) SECURITY DEFINER + fixed search_path prevents search_path
--         hijacking, and EXECUTE is revoked from PUBLIC and granted only
--         to api_staff.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION bank.secure_transfer(
    p_from_account    bigint,
    p_to_account      bigint,
    p_amount          numeric,
    p_idempotency_key uuid
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, bank
AS $$
DECLARE
    v_first_id          bigint;
    v_second_id         bigint;
    v_first_acc         bank.accounts%ROWTYPE;
    v_second_acc        bank.accounts%ROWTYPE;
    v_from_acc          bank.accounts%ROWTYPE;
    v_to_acc            bank.accounts%ROWTYPE;
    v_from_new_balance  numeric(15,2);
    v_to_new_balance    numeric(15,2);
    v_existing_type     text;
    v_existing_cp       bigint;
    v_existing_amount   numeric(15,2);
    v_processed_by      bigint := NULL;
    v_actor_id_text     text;
BEGIN
    -- 1. Validate input parameters
    IF p_from_account IS NULL OR p_to_account IS NULL OR p_idempotency_key IS NULL THEN
        RAISE EXCEPTION 'Source account, destination account, and idempotency key are required'
            USING ERRCODE = '22023';
    END IF;

    IF p_from_account = p_to_account THEN
        RAISE EXCEPTION 'Source and destination accounts must be different'
            USING ERRCODE = '22023';
    END IF;

    IF p_amount IS NULL OR p_amount <= 0 OR p_amount <> round(p_amount, 2) THEN
        RAISE EXCEPTION 'Amount must be positive with at most 2 decimal places'
            USING ERRCODE = '22023';
    END IF;

    -- 2. Fast-path idempotency check before acquiring locks
    SELECT t.tx_type, t.counterpart_account_id, t.amount
      INTO v_existing_type, v_existing_cp, v_existing_amount
      FROM bank.transactions t
     WHERE t.account_id = p_from_account
       AND t.idempotency_key = p_idempotency_key;

    IF FOUND THEN
        IF v_existing_type = 'transfer_out'
           AND v_existing_cp IS NOT DISTINCT FROM p_to_account
           AND v_existing_amount IS NOT DISTINCT FROM p_amount THEN
            RETURN true;
        END IF;
        RAISE EXCEPTION 'Idempotency key already used for a different operation'
            USING ERRCODE = '23505';
    END IF;

    -- 3. Lock accounts in strictly ascending account_id order (FOR UPDATE)
    --    to eliminate A->B vs. B->A circular wait deadlocks.
    v_first_id  := LEAST(p_from_account, p_to_account);
    v_second_id := GREATEST(p_from_account, p_to_account);

    SELECT * INTO v_first_acc
      FROM bank.accounts
     WHERE account_id = v_first_id
       FOR UPDATE;

    SELECT * INTO v_second_acc
      FROM bank.accounts
     WHERE account_id = v_second_id
       FOR UPDATE;

    IF p_from_account < p_to_account THEN
        v_from_acc := v_first_acc;
        v_to_acc   := v_second_acc;
    ELSE
        v_from_acc := v_second_acc;
        v_to_acc   := v_first_acc;
    END IF;

    IF v_from_acc.account_id IS NULL THEN
        RAISE EXCEPTION 'Source account does not exist'
            USING ERRCODE = 'P0002';
    END IF;

    IF v_to_acc.account_id IS NULL THEN
        RAISE EXCEPTION 'Destination account does not exist'
            USING ERRCODE = 'P0002';
    END IF;

    -- 4. Re-check idempotency AFTER locking to prevent race conditions
    --    when two identical requests arrive concurrently.
    SELECT t.tx_type, t.counterpart_account_id, t.amount
      INTO v_existing_type, v_existing_cp, v_existing_amount
      FROM bank.transactions t
     WHERE t.account_id = p_from_account
       AND t.idempotency_key = p_idempotency_key;

    IF FOUND THEN
        IF v_existing_type = 'transfer_out'
           AND v_existing_cp IS NOT DISTINCT FROM p_to_account
           AND v_existing_amount IS NOT DISTINCT FROM p_amount THEN
            RETURN true;
        END IF;
        RAISE EXCEPTION 'Idempotency key already used for a different operation'
            USING ERRCODE = '23505';
    END IF;

    -- Also guard against idempotency_key collision on the destination account
    SELECT t.tx_type, t.counterpart_account_id, t.amount
      INTO v_existing_type, v_existing_cp, v_existing_amount
      FROM bank.transactions t
     WHERE t.account_id = p_to_account
       AND t.idempotency_key = p_idempotency_key;

    IF FOUND THEN
        RAISE EXCEPTION 'Idempotency key already used on destination account'
            USING ERRCODE = '23505';
    END IF;

    -- 5. Verify account status, matching currency, and sufficient balance
    IF v_from_acc.status <> 'active' THEN
        RAISE EXCEPTION 'Source account is not active'
            USING ERRCODE = 'P0001';
    END IF;

    IF v_to_acc.status <> 'active' THEN
        RAISE EXCEPTION 'Destination account is not active'
            USING ERRCODE = 'P0001';
    END IF;

    IF v_from_acc.currency <> v_to_acc.currency THEN
        RAISE EXCEPTION 'Currency mismatch between accounts'
            USING ERRCODE = '22023';
    END IF;

    IF v_from_acc.balance < p_amount THEN
        RAISE EXCEPTION 'Insufficient balance'
            USING ERRCODE = 'P0001';
    END IF;

    -- Optionally record the staff actor from session context if valid
    IF current_setting('app.actor_type', true) = 'employee' THEN
        v_actor_id_text := NULLIF(current_setting('app.actor_id', true), '');
        IF v_actor_id_text ~ '^[0-9]+$' THEN
            SELECT e.employee_id INTO v_processed_by
              FROM bank.employees e
             WHERE e.employee_id = v_actor_id_text::bigint
               AND e.is_active;
        END IF;
    END IF;

    -- 6. Compute new balances and update bank.accounts in ascending order
    v_from_new_balance := v_from_acc.balance - p_amount;
    v_to_new_balance   := v_to_acc.balance + p_amount;

    IF p_from_account < p_to_account THEN
        UPDATE bank.accounts
           SET balance = v_from_new_balance
         WHERE account_id = p_from_account;

        UPDATE bank.accounts
           SET balance = v_to_new_balance
         WHERE account_id = p_to_account;
    ELSE
        UPDATE bank.accounts
           SET balance = v_to_new_balance
         WHERE account_id = p_to_account;

        UPDATE bank.accounts
           SET balance = v_from_new_balance
         WHERE account_id = p_from_account;
    END IF;

    -- 7. CRUCIAL: Insert ledger rows in strictly ascending account_id order.
    --    BEFORE INSERT trigger trg_tx_chain acquires a per-account advisory
    --    lock (`pg_advisory_xact_lock`) and computes chain_seq, prev_hash,
    --    and row_hash. Inserting in ascending account_id order guarantees
    --    deadlock-free chain updates even under concurrent opposite transfers.
    IF p_from_account < p_to_account THEN
        INSERT INTO bank.transactions (
            account_id, counterpart_account_id, processed_by,
            idempotency_key, tx_type, amount, balance_after, status
        ) VALUES (
            p_from_account, p_to_account, v_processed_by,
            p_idempotency_key, 'transfer_out', p_amount, v_from_new_balance, 'completed'
        );

        INSERT INTO bank.transactions (
            account_id, counterpart_account_id, processed_by,
            idempotency_key, tx_type, amount, balance_after, status
        ) VALUES (
            p_to_account, p_from_account, v_processed_by,
            p_idempotency_key, 'transfer_in', p_amount, v_to_new_balance, 'completed'
        );
    ELSE
        INSERT INTO bank.transactions (
            account_id, counterpart_account_id, processed_by,
            idempotency_key, tx_type, amount, balance_after, status
        ) VALUES (
            p_to_account, p_from_account, v_processed_by,
            p_idempotency_key, 'transfer_in', p_amount, v_to_new_balance, 'completed'
        );

        INSERT INTO bank.transactions (
            account_id, counterpart_account_id, processed_by,
            idempotency_key, tx_type, amount, balance_after, status
        ) VALUES (
            p_from_account, p_to_account, v_processed_by,
            p_idempotency_key, 'transfer_out', p_amount, v_from_new_balance, 'completed'
        );
    END IF;

    RETURN true;
END;
$$;

-- Restrict function execution strictly to api_staff
REVOKE ALL ON FUNCTION bank.secure_transfer(bigint, bigint, numeric, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION bank.secure_transfer(bigint, bigint, numeric, uuid) TO api_staff;

-- ---------------------------------------------------------------------
-- 2. SUPPORTING RBAC GRANTS FOR API AUTHENTICATION (api_auth)
--    01_schema_v3_1.sql revoked ALL on schema public, and 03_rbac.sql
--    did not yet grant api_auth USAGE on public (for pgcrypto crypt())
--    or column-scoped email lookup on customers/employees.
-- ---------------------------------------------------------------------
GRANT USAGE ON SCHEMA public TO api_auth, api_staff, api_customer, auditor_role;

GRANT SELECT (customer_id, first_name, last_name, email, status)
    ON bank.customers TO api_auth;

GRANT SELECT (employee_id, full_name, email, job_role, is_active)
    ON bank.employees TO api_auth;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'bank'
          AND tablename = 'customers'
          AND policyname = 'customers_auth'
    ) THEN
        CREATE POLICY customers_auth ON bank.customers
            FOR SELECT TO api_auth USING (true);
    END IF;
END $$;

-- Seed lab credentials for the 4 employees from 02_seed_data.sql if absent
-- so staff endpoints (/api/transfer, /api/customer_search) can be tested
-- end-to-end via POST /api/login. (Passwords are hashed with bcrypt via crypt)
INSERT INTO bank.employee_credentials (employee_id, password_hash)
SELECT e.employee_id, public.crypt('StaffPass123!', public.gen_salt('bf', 12))
  FROM bank.employees e
 WHERE e.email IN (
     'alice.smith@bank.com',
     'bob.jones@bank.com',
     'charlie.brown@bank.com',
     'diana.prince@bank.com'
 )
ON CONFLICT (employee_id) DO NOTHING;

COMMIT;

-- ---------------------------------------------------------------------
-- VERIFICATION CHECK
-- ---------------------------------------------------------------------
SELECT p.proname,
       pg_get_function_identity_arguments(p.oid) AS args,
       p.prosecdef AS security_definer
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'bank'
   AND p.proname = 'secure_transfer';
