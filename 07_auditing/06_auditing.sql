-- =====================================================================
-- Auditing extensions & masked SECURITY DEFINER staff workflows.
-- audit.log_change() stores app.client_ip when it is a valid inet value.
-- Passwords, MFA secrets, and encrypted PII stay redacted in audit logs.
-- audit.access_events records sensitive reads, PII reveals, integrity
-- verifications, and status changes as an append-only RLS-protected log.
-- =====================================================================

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
    a_ip    inet;
BEGIN
    BEGIN
        a_ip := NULLIF(current_setting('app.client_ip', true), '')::inet;
    EXCEPTION
        WHEN invalid_text_representation THEN
            a_ip := NULL;
    END;

    IF a_type NOT IN ('customer', 'employee', 'system') THEN
        a_type := 'system';
        a_id := NULL;
    END IF;

    INSERT INTO audit.audit_logs (
        actor_type, actor_id, client_ip, action, table_name, record_id, old_data, new_data
    )
    VALUES (
        a_type,
        a_id,
        a_ip,
        TG_OP,
        TG_TABLE_NAME,
        CASE WHEN TG_OP = 'DELETE' THEN to_jsonb(OLD) ->> pk ELSE to_jsonb(NEW) ->> pk END,
        CASE WHEN TG_OP IN ('UPDATE', 'DELETE') THEN to_jsonb(OLD) - redact END,
        CASE WHEN TG_OP IN ('INSERT', 'UPDATE') THEN to_jsonb(NEW) - redact END
    );
    RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION audit.log_change() FROM PUBLIC;

CREATE TABLE IF NOT EXISTS audit.access_events (
    event_id    bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    event_time  timestamptz NOT NULL DEFAULT now(),
    actor_type  text NOT NULL CHECK (actor_type IN ('customer', 'employee', 'system')),
    actor_id    bigint,
    action      text NOT NULL CHECK (action IN (
                    'customer_search',
                    'customer_view',
                    'account_view',
                    'transaction_view',
                    'chain_verify',
                    'pii_reveal',
                    'account_status_change',
                    'csv_export',
                    'unauthorized_access'
                )),
    object_type text NOT NULL,
    object_id   text,
    request_id  text
);

CREATE INDEX IF NOT EXISTS idx_access_events_time ON audit.access_events (event_time DESC);

DROP TRIGGER IF EXISTS trg_access_immutable ON audit.access_events;
CREATE TRIGGER trg_access_immutable
    BEFORE UPDATE OR DELETE ON audit.access_events
    FOR EACH ROW EXECUTE FUNCTION bank.block_change();

DROP TRIGGER IF EXISTS trg_access_no_truncate ON audit.access_events;
CREATE TRIGGER trg_access_no_truncate
    BEFORE TRUNCATE ON audit.access_events
    FOR EACH STATEMENT EXECUTE FUNCTION bank.block_change();

ALTER TABLE audit.access_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS access_events_auditor ON audit.access_events;
CREATE POLICY access_events_auditor ON audit.access_events
    FOR SELECT TO auditor_role
    USING (true);

REVOKE ALL ON audit.access_events FROM PUBLIC, api_login, api_customer, api_staff, api_auth, anchor_service;
GRANT SELECT ON audit.access_events TO auditor_role;

-- Masked staff search. Job role is read from bank.employees for app.actor_id.
CREATE OR REPLACE FUNCTION bank.staff_search_customers(
    p_query text,
    p_limit integer,
    p_offset integer
) RETURNS TABLE (
    customer_id bigint,
    display_name text,
    email text,
    phone text,
    status text,
    masking text
)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, bank, audit, public
AS $$
DECLARE
    v_role text;
    v_actor bigint := NULLIF(current_setting('app.actor_id', true), '')::bigint;
    v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 20), 1), 50);
    v_offset integer := LEAST(GREATEST(COALESCE(p_offset, 0), 0), 10000);
    v_raw text := left(COALESCE(p_query, ''), 80);
    v_pattern text;
    v_escape text := chr(92);
BEGIN
    SELECT e.job_role INTO v_role
      FROM bank.employees e
     WHERE e.employee_id = v_actor
       AND e.is_active;
    IF v_role IS NULL OR v_role NOT IN ('customer_service', 'teller', 'manager') THEN
        RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
    END IF;
    IF char_length(btrim(v_raw)) < 2 THEN
        RAISE EXCEPTION 'query is too short' USING ERRCODE = '22023';
    END IF;

    v_pattern := '%'
        || replace(replace(replace(v_raw, v_escape, v_escape || v_escape), '%', v_escape || '%'), '_', v_escape || '_')
        || '%';

    INSERT INTO audit.access_events (actor_type, actor_id, action, object_type, request_id)
    VALUES (
        'employee',
        v_actor,
        'customer_search',
        'customer',
        NULLIF(current_setting('app.request_id', true), '')
    );

    RETURN QUERY
    SELECT c.customer_id,
           CASE
               WHEN v_role = 'manager' THEN c.first_name || ' ' || c.last_name
               ELSE left(c.first_name, 1) || '*** ' || left(c.last_name, 1) || '***'
           END,
           CASE
               WHEN v_role = 'manager' THEN c.email::text
               ELSE regexp_replace(c.email::text, '^(.).*(@.*)$', '\1***\2')
           END,
           CASE
               WHEN c.phone IS NULL THEN NULL
               WHEN v_role = 'manager' THEN c.phone
               ELSE '***' || right(c.phone, 4)
           END,
           c.status,
           CASE WHEN v_role = 'manager' THEN 'contact' ELSE 'masked' END
      FROM bank.customers c
     WHERE c.last_name ILIKE v_pattern ESCAPE v_escape
        OR c.first_name ILIKE v_pattern ESCAPE v_escape
        OR c.email::text ILIKE v_pattern ESCAPE v_escape
     ORDER BY c.customer_id
     LIMIT v_limit OFFSET v_offset;
END;
$$;

-- Masked customer listing for Desktop CustomersPage directory (no empty-query rejection).
CREATE OR REPLACE FUNCTION bank.staff_list_customers(
    p_status text,
    p_limit integer,
    p_offset integer
) RETURNS TABLE (
    customer_id bigint,
    display_name text,
    email text,
    phone text,
    status text,
    masking text,
    created_at timestamptz,
    account_count bigint,
    primary_account_masked text,
    total_count bigint
)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, bank, audit, public
AS $$
DECLARE
    v_role text;
    v_actor bigint := NULLIF(current_setting('app.actor_id', true), '')::bigint;
    v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 20), 1), 100);
    v_offset integer := LEAST(GREATEST(COALESCE(p_offset, 0), 0), 10000);
    v_status text := NULLIF(btrim(COALESCE(p_status, '')), '');
BEGIN
    SELECT e.job_role INTO v_role
      FROM bank.employees e
     WHERE e.employee_id = v_actor
       AND e.is_active;
    IF v_role IS NULL OR v_role NOT IN ('customer_service', 'teller', 'manager') THEN
        RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
    END IF;
    IF v_status IS NOT NULL AND v_status NOT IN ('active', 'suspended', 'closed') THEN
        RAISE EXCEPTION 'invalid customer status filter' USING ERRCODE = '22023';
    END IF;

    INSERT INTO audit.access_events (actor_type, actor_id, action, object_type, request_id)
    VALUES (
        'employee',
        v_actor,
        'customer_search',
        'customer_list',
        NULLIF(current_setting('app.request_id', true), '')
    );

    RETURN QUERY
    SELECT c.customer_id,
           CASE
               WHEN v_role = 'manager' THEN c.first_name || ' ' || c.last_name
               ELSE left(c.first_name, 1) || '*** ' || left(c.last_name, 1) || '***'
           END,
           CASE
               WHEN v_role = 'manager' THEN c.email::text
               ELSE regexp_replace(c.email::text, '^(.).*(@.*)$', '\1***\2')
           END,
           CASE
               WHEN c.phone IS NULL THEN NULL
               WHEN v_role = 'manager' THEN c.phone
               ELSE '***' || right(c.phone, 4)
           END,
           c.status,
           CASE WHEN v_role = 'manager' THEN 'contact' ELSE 'masked' END,
           c.created_at,
           COUNT(a.account_id)::bigint AS account_count,
           MIN(repeat('*', 16) || right(a.account_number, 4)) AS primary_account_masked,
           COUNT(*) OVER()::bigint AS total_count
      FROM bank.customers c
      LEFT JOIN bank.accounts a ON a.customer_id = c.customer_id
     WHERE (v_status IS NULL OR c.status = v_status)
     GROUP BY c.customer_id, c.first_name, c.last_name, c.email, c.phone, c.status, c.created_at
     ORDER BY c.customer_id
     LIMIT v_limit OFFSET v_offset;
END;
$$;

CREATE OR REPLACE FUNCTION bank.staff_get_customer(p_customer_id bigint)
RETURNS TABLE (
    customer_id bigint,
    display_name text,
    email text,
    phone text,
    status text,
    masking text,
    created_at timestamptz,
    has_pii boolean
)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, bank, audit, public
AS $$
DECLARE
    v_role text;
    v_actor bigint := NULLIF(current_setting('app.actor_id', true), '')::bigint;
BEGIN
    SELECT e.job_role INTO v_role
      FROM bank.employees e
     WHERE e.employee_id = v_actor
       AND e.is_active;
    IF v_role IS NULL OR v_role NOT IN ('customer_service', 'teller', 'manager') THEN
        RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
    END IF;

    INSERT INTO audit.access_events (actor_type, actor_id, action, object_type, object_id, request_id)
    VALUES (
        'employee',
        v_actor,
        'customer_view',
        'customer',
        p_customer_id::text,
        NULLIF(current_setting('app.request_id', true), '')
    );

    RETURN QUERY
    SELECT c.customer_id,
           CASE
               WHEN v_role = 'manager' THEN c.first_name || ' ' || c.last_name
               ELSE left(c.first_name, 1) || '*** ' || left(c.last_name, 1) || '***'
           END,
           CASE
               WHEN v_role = 'manager' THEN c.email::text
               ELSE regexp_replace(c.email::text, '^(.).*(@.*)$', '\1***\2')
           END,
           CASE
               WHEN c.phone IS NULL THEN NULL
               WHEN v_role = 'manager' THEN c.phone
               ELSE '***' || right(c.phone, 4)
           END,
           c.status,
           CASE WHEN v_role = 'manager' THEN 'contact' ELSE 'masked' END,
           c.created_at,
           (p.customer_id IS NOT NULL) AS has_pii
      FROM bank.customers c
      LEFT JOIN bank.customer_pii p ON p.customer_id = c.customer_id
     WHERE c.customer_id = p_customer_id;
END;
$$;

CREATE OR REPLACE FUNCTION bank.staff_list_accounts(p_customer_id bigint)
RETURNS TABLE (
    account_id bigint,
    account_number_masked text,
    account_type text,
    currency char(3),
    balance numeric,
    status text,
    opened_at timestamptz
)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, bank, audit
AS $$
DECLARE
    v_role text;
    v_actor bigint := NULLIF(current_setting('app.actor_id', true), '')::bigint;
BEGIN
    SELECT e.job_role INTO v_role
      FROM bank.employees e
     WHERE e.employee_id = v_actor
       AND e.is_active;
    IF v_role IS NULL OR v_role NOT IN ('customer_service', 'teller', 'manager') THEN
        RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
    END IF;

    INSERT INTO audit.access_events (actor_type, actor_id, action, object_type, object_id, request_id)
    VALUES (
        'employee',
        v_actor,
        'account_view',
        'customer',
        p_customer_id::text,
        NULLIF(current_setting('app.request_id', true), '')
    );

    RETURN QUERY
    SELECT a.account_id,
           repeat('*', 16) || right(a.account_number, 4),
           a.account_type,
           a.currency,
           CASE WHEN v_role = 'customer_service' THEN NULL ELSE a.balance END,
           a.status,
           a.opened_at
      FROM bank.accounts a
     WHERE a.customer_id = p_customer_id
     ORDER BY a.account_id;
END;
$$;

-- Staff directory of accounts for Desktop Transfer / Lookup flows (masked PAN, role-gated balance).
CREATE OR REPLACE FUNCTION bank.staff_account_directory(
    p_limit integer,
    p_offset integer
) RETURNS TABLE (
    account_id bigint,
    account_number_masked text,
    account_type text,
    currency char(3),
    status text,
    balance numeric,
    customer_name text
)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, bank, audit
AS $$
DECLARE
    v_role text;
    v_actor bigint := NULLIF(current_setting('app.actor_id', true), '')::bigint;
    v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 100), 1), 200);
    v_offset integer := LEAST(GREATEST(COALESCE(p_offset, 0), 0), 10000);
BEGIN
    SELECT e.job_role INTO v_role
      FROM bank.employees e
     WHERE e.employee_id = v_actor
       AND e.is_active;
    IF v_role IS NULL OR v_role NOT IN ('customer_service', 'teller', 'manager') THEN
        RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
    END IF;

    INSERT INTO audit.access_events (actor_type, actor_id, action, object_type, request_id)
    VALUES (
        'employee',
        v_actor,
        'account_view',
        'account_directory',
        NULLIF(current_setting('app.request_id', true), '')
    );

    RETURN QUERY
    SELECT a.account_id,
           repeat('*', 16) || right(a.account_number, 4),
           a.account_type,
           a.currency,
           a.status,
           CASE WHEN v_role = 'customer_service' THEN NULL ELSE a.balance END,
           CASE
               WHEN v_role = 'manager' THEN c.first_name || ' ' || c.last_name
               ELSE left(c.first_name, 1) || '*** ' || left(c.last_name, 1) || '***'
           END
      FROM bank.accounts a
      JOIN bank.customers c ON c.customer_id = a.customer_id
     ORDER BY a.account_id
     LIMIT v_limit OFFSET v_offset;
END;
$$;

-- Account context + transactions with inline cryptographic chain verification for Desktop AccountTransactionsPage.
CREATE OR REPLACE FUNCTION bank.staff_get_account_info(p_account_id bigint)
RETURNS TABLE (
    account_id bigint,
    customer_id bigint,
    account_number_masked text,
    account_type text,
    currency char(3),
    balance numeric,
    status text,
    opened_at timestamptz,
    customer_display_name text,
    customer_status text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, bank
AS $$
DECLARE
    v_role text;
    v_actor bigint := NULLIF(current_setting('app.actor_id', true), '')::bigint;
BEGIN
    SELECT e.job_role INTO v_role
      FROM bank.employees e
     WHERE e.employee_id = v_actor
       AND e.is_active;
    IF v_role IS NULL OR v_role NOT IN ('customer_service', 'teller', 'manager') THEN
        RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
    END IF;

    RETURN QUERY
    SELECT a.account_id,
           a.customer_id,
           repeat('*', 16) || right(a.account_number, 4),
           a.account_type,
           a.currency,
           CASE WHEN v_role = 'customer_service' THEN NULL ELSE a.balance END,
           a.status,
           a.opened_at,
           CASE
               WHEN v_role = 'manager' THEN c.first_name || ' ' || c.last_name
               ELSE left(c.first_name, 1) || '*** ' || left(c.last_name, 1) || '***'
           END,
           c.status
      FROM bank.accounts a
      JOIN bank.customers c ON c.customer_id = a.customer_id
     WHERE a.account_id = p_account_id;
END;
$$;

CREATE OR REPLACE FUNCTION bank.staff_list_transactions(
    p_account_id bigint,
    p_limit integer,
    p_offset integer
) RETURNS TABLE (
    transaction_id bigint,
    account_id bigint,
    account_number_masked text,
    counterpart_account_id bigint,
    counterpart_masked text,
    processed_by bigint,
    processed_by_name text,
    idempotency_key text,
    tx_type text,
    amount numeric,
    balance_after numeric,
    status text,
    created_at timestamptz,
    chain_seq bigint,
    prev_hash text,
    row_hash text,
    chain_status text
)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, bank, audit
AS $$
DECLARE
    v_role text;
    v_actor bigint := NULLIF(current_setting('app.actor_id', true), '')::bigint;
    v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 20), 1), 100);
    v_offset integer := LEAST(GREATEST(COALESCE(p_offset, 0), 0), 10000);
BEGIN
    SELECT e.job_role INTO v_role
      FROM bank.employees e
     WHERE e.employee_id = v_actor
       AND e.is_active;
    IF v_role IS NULL OR v_role NOT IN ('customer_service', 'teller', 'manager') THEN
        RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
    END IF;

    INSERT INTO audit.access_events (actor_type, actor_id, action, object_type, object_id, request_id)
    VALUES (
        'employee',
        v_actor,
        'transaction_view',
        'account',
        p_account_id::text,
        NULLIF(current_setting('app.request_id', true), '')
    );

    RETURN QUERY
    WITH ordered AS (
        SELECT t AS rec,
               t.transaction_id,
               t.account_id,
               t.counterpart_account_id,
               t.processed_by,
               t.idempotency_key,
               t.tx_type,
               t.amount,
               t.balance_after,
               t.status,
               t.created_at,
               t.chain_seq,
               t.prev_hash,
               t.row_hash,
               lag(t.row_hash) OVER (PARTITION BY t.account_id ORDER BY t.chain_seq) AS expected_prev
          FROM bank.transactions t
         WHERE t.account_id = p_account_id
    )
    SELECT o.transaction_id,
           o.account_id,
           repeat('*', 16) || right(a.account_number, 4),
           o.counterpart_account_id,
           CASE
               WHEN ca.account_number IS NULL THEN NULL
               ELSE repeat('*', 16) || right(ca.account_number, 4)
           END,
           o.processed_by,
           emp.full_name,
           o.idempotency_key::text,
           o.tx_type,
           CASE WHEN v_role = 'customer_service' THEN NULL ELSE o.amount END,
           CASE WHEN v_role = 'customer_service' THEN NULL ELSE o.balance_after END,
           o.status,
           o.created_at,
           o.chain_seq,
           encode(o.prev_hash, 'hex'),
           encode(o.row_hash, 'hex'),
           CASE
               WHEN o.prev_hash IS DISTINCT FROM o.expected_prev
                    OR o.row_hash <> bank.compute_tx_hash(o.prev_hash, o.rec)
               THEN 'broken'
               ELSE 'verified'
           END
      FROM ordered o
      JOIN bank.accounts a ON a.account_id = o.account_id
      LEFT JOIN bank.accounts ca ON ca.account_id = o.counterpart_account_id
      LEFT JOIN bank.employees emp ON emp.employee_id = o.processed_by
     ORDER BY o.created_at DESC, o.transaction_id DESC
     LIMIT v_limit OFFSET v_offset;
END;
$$;

-- Manager-only decrypted PII reveal with mandatory reason & audit.access_events log.
-- app.pii_key must be set transaction-locally only for this call.
CREATE OR REPLACE FUNCTION bank.staff_reveal_pii(
    p_customer_id bigint,
    p_field text,
    p_reason text
) RETURNS TABLE (
    revealed_value text,
    audit_event_id bigint
)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, bank, audit, public
AS $$
DECLARE
    v_role text;
    v_actor bigint := NULLIF(current_setting('app.actor_id', true), '')::bigint;
    v_reason text := btrim(COALESCE(p_reason, ''));
    v_nat_enc bytea;
    v_addr_enc bytea;
    v_val text;
    v_event_id bigint;
BEGIN
    SELECT e.job_role INTO v_role
      FROM bank.employees e
     WHERE e.employee_id = v_actor
       AND e.is_active;
    IF v_role IS DISTINCT FROM 'manager' THEN
        RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
    END IF;
    IF p_field NOT IN ('national_id', 'address') OR char_length(v_reason) < 5 THEN
        RAISE EXCEPTION 'invalid pii reveal request' USING ERRCODE = '22023';
    END IF;

    SELECT p.national_id_enc, p.address_enc
      INTO v_nat_enc, v_addr_enc
      FROM bank.customer_pii p
     WHERE p.customer_id = p_customer_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'customer pii record not found' USING ERRCODE = 'P0002';
    END IF;

    IF p_field = 'national_id' THEN
        v_val := public.pgp_sym_decrypt(v_nat_enc, current_setting('app.pii_key'))::text;
    ELSE
        IF v_addr_enc IS NULL THEN
            RAISE EXCEPTION 'address not on file' USING ERRCODE = 'P0002';
        END IF;
        v_val := public.pgp_sym_decrypt(v_addr_enc, current_setting('app.pii_key'))::text;
    END IF;

    INSERT INTO audit.access_events (actor_type, actor_id, action, object_type, object_id, request_id)
    VALUES (
        'employee',
        v_actor,
        'pii_reveal',
        'customer_pii',
        p_customer_id::text || ':' || p_field,
        NULLIF(current_setting('app.request_id', true), '')
    )
    RETURNING event_id INTO v_event_id;

    revealed_value := v_val;
    audit_event_id := v_event_id;
    RETURN NEXT;
END;
$$;

-- Manager-only account freeze / unfreeze with audit trigger + access log.
CREATE OR REPLACE FUNCTION bank.staff_set_account_status(
    p_account_id bigint,
    p_status text,
    p_reason text
) RETURNS TABLE (
    account_id bigint,
    customer_id bigint,
    account_number_masked text,
    account_type text,
    currency char(3),
    balance numeric,
    status text,
    opened_at timestamptz
)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, bank, audit
AS $$
DECLARE
    v_role text;
    v_actor bigint := NULLIF(current_setting('app.actor_id', true), '')::bigint;
    v_current_status text;
BEGIN
    SELECT e.job_role INTO v_role
      FROM bank.employees e
     WHERE e.employee_id = v_actor
       AND e.is_active;
    IF v_role IS DISTINCT FROM 'manager' THEN
        RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
    END IF;
    IF p_status NOT IN ('active', 'frozen') OR char_length(btrim(COALESCE(p_reason, ''))) < 5 THEN
        RAISE EXCEPTION 'invalid status transition' USING ERRCODE = '22023';
    END IF;

    SELECT a.status INTO v_current_status
      FROM bank.accounts a
     WHERE a.account_id = p_account_id
       FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'account not found' USING ERRCODE = 'P0002';
    END IF;
    IF v_current_status = 'closed' THEN
        RAISE EXCEPTION 'closed accounts cannot be changed' USING ERRCODE = '22023';
    END IF;

    UPDATE bank.accounts a
       SET status = p_status
     WHERE a.account_id = p_account_id;

    INSERT INTO audit.access_events (actor_type, actor_id, action, object_type, object_id, request_id)
    VALUES (
        'employee',
        v_actor,
        'account_status_change',
        'account',
        p_account_id::text || ':' || p_status,
        NULLIF(current_setting('app.request_id', true), '')
    );

    RETURN QUERY
    SELECT a.account_id,
           a.customer_id,
           repeat('*', 16) || right(a.account_number, 4),
           a.account_type,
           a.currency,
           a.balance,
           a.status,
           a.opened_at
      FROM bank.accounts a
     WHERE a.account_id = p_account_id;
END;
$$;

CREATE OR REPLACE FUNCTION bank.staff_dashboard_summary()
RETURNS TABLE (
    total_customers bigint,
    active_accounts bigint,
    transactions_today bigint
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, bank
AS $$
DECLARE
    v_role text;
    v_actor bigint := NULLIF(current_setting('app.actor_id', true), '')::bigint;
BEGIN
    SELECT e.job_role INTO v_role
      FROM bank.employees e
     WHERE e.employee_id = v_actor
       AND e.is_active;
    IF v_role IS NULL OR v_role NOT IN ('customer_service', 'teller', 'manager') THEN
        RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
    END IF;

    RETURN QUERY
    SELECT (SELECT count(*)::bigint FROM bank.customers),
           (SELECT count(*)::bigint FROM bank.accounts WHERE status = 'active'),
           CASE
               WHEN v_role = 'customer_service' THEN 0::bigint
               ELSE (SELECT count(*)::bigint FROM bank.transactions WHERE created_at >= date_trunc('day', now()))
           END;
END;
$$;

CREATE OR REPLACE FUNCTION bank.staff_record_access(
    p_action text,
    p_object_type text,
    p_object_id text
) RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, bank, audit
AS $$
DECLARE
    v_role text;
    v_actor bigint := NULLIF(current_setting('app.actor_id', true), '')::bigint;
BEGIN
    SELECT e.job_role INTO v_role
      FROM bank.employees e
     WHERE e.employee_id = v_actor
       AND e.is_active;
    IF v_role IS NULL OR v_role NOT IN ('customer_service', 'teller', 'manager', 'auditor') THEN
        RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
    END IF;
    IF p_action NOT IN ('csv_export', 'unauthorized_access') THEN
        RAISE EXCEPTION 'invalid access action' USING ERRCODE = '22023';
    END IF;

    INSERT INTO audit.access_events (actor_type, actor_id, action, object_type, object_id, request_id)
    VALUES (
        'employee',
        v_actor,
        p_action,
        left(COALESCE(p_object_type, 'route'), 60),
        left(COALESCE(p_object_id, ''), 120),
        NULLIF(current_setting('app.request_id', true), '')
    );
END;
$$;

CREATE OR REPLACE FUNCTION audit.note_verification(p_object_id text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, audit, bank
AS $$
DECLARE
    v_actor bigint := NULLIF(current_setting('app.actor_id', true), '')::bigint;
    v_role text;
BEGIN
    SELECT e.job_role INTO v_role
      FROM bank.employees e
     WHERE e.employee_id = v_actor
       AND e.is_active;
    IF v_role IS DISTINCT FROM 'auditor' THEN
        RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
    END IF;
    INSERT INTO audit.access_events (actor_type, actor_id, action, object_type, object_id, request_id)
    VALUES (
        'employee',
        v_actor,
        'chain_verify',
        'ledger',
        left(COALESCE(p_object_id, ''), 120),
        NULLIF(current_setting('app.request_id', true), '')
    );
END;
$$;

REVOKE ALL ON FUNCTION bank.staff_search_customers(text, integer, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION bank.staff_list_customers(text, integer, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION bank.staff_get_customer(bigint) FROM PUBLIC;
REVOKE ALL ON FUNCTION bank.staff_list_accounts(bigint) FROM PUBLIC;
REVOKE ALL ON FUNCTION bank.staff_account_directory(integer, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION bank.staff_get_account_info(bigint) FROM PUBLIC;
REVOKE ALL ON FUNCTION bank.staff_list_transactions(bigint, integer, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION bank.staff_reveal_pii(bigint, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION bank.staff_set_account_status(bigint, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION bank.staff_dashboard_summary() FROM PUBLIC;
REVOKE ALL ON FUNCTION bank.staff_record_access(text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION audit.note_verification(text) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION bank.staff_search_customers(text, integer, integer) TO api_staff, dba_role;
GRANT EXECUTE ON FUNCTION bank.staff_list_customers(text, integer, integer) TO api_staff, dba_role;
GRANT EXECUTE ON FUNCTION bank.staff_get_customer(bigint) TO api_staff, dba_role;
GRANT EXECUTE ON FUNCTION bank.staff_list_accounts(bigint) TO api_staff, dba_role;
GRANT EXECUTE ON FUNCTION bank.staff_account_directory(integer, integer) TO api_staff, dba_role;
GRANT EXECUTE ON FUNCTION bank.staff_get_account_info(bigint) TO api_staff, dba_role;
GRANT EXECUTE ON FUNCTION bank.staff_list_transactions(bigint, integer, integer) TO api_staff, dba_role;
GRANT EXECUTE ON FUNCTION bank.staff_reveal_pii(bigint, text, text) TO api_staff, dba_role;
GRANT EXECUTE ON FUNCTION bank.staff_set_account_status(bigint, text, text) TO api_staff, dba_role;
GRANT EXECUTE ON FUNCTION bank.staff_dashboard_summary() TO api_staff, dba_role;
GRANT EXECUTE ON FUNCTION bank.staff_record_access(text, text, text) TO api_staff, auditor_role, dba_role;
GRANT EXECUTE ON FUNCTION audit.note_verification(text) TO auditor_role, dba_role;
GRANT ALL ON audit.access_events TO dba_role;
GRANT USAGE, SELECT ON SEQUENCE audit.access_events_event_id_seq TO dba_role;
