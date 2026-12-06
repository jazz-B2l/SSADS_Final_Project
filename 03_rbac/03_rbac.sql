-- =====================================================================
-- Roles and explicit privileges for the secure database.
-- The API connects as api_login (NOINHERIT) and uses SET LOCAL ROLE.
-- api_login has no table privileges of its own. dba_role is not granted
-- to api_login. Passwords are set by the setup script, not in this file.
-- =====================================================================

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'api_login') THEN
        CREATE ROLE api_login
            LOGIN
            NOINHERIT
            NOSUPERUSER
            NOCREATEDB
            NOCREATEROLE
            NOBYPASSRLS
            CONNECTION LIMIT 30;
    ELSE
        ALTER ROLE api_login
            NOINHERIT
            NOSUPERUSER
            NOCREATEDB
            NOCREATEROLE
            NOBYPASSRLS
            CONNECTION LIMIT 30;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'auditor_role') THEN
        CREATE ROLE auditor_role NOLOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dba_role') THEN
        CREATE ROLE dba_role NOLOGIN NOSUPERUSER BYPASSRLS NOINHERIT;
    END IF;
END $$;

ALTER ROLE api_customer NOLOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT;
ALTER ROLE api_staff NOLOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT;
ALTER ROLE api_auth NOLOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT;
ALTER ROLE anchor_service NOLOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT;

REVOKE ALL ON SCHEMA bank FROM PUBLIC;
REVOKE ALL ON SCHEMA audit FROM PUBLIC;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;

GRANT USAGE ON SCHEMA bank TO api_login, api_customer, api_staff, api_auth, auditor_role, anchor_service, dba_role;
GRANT USAGE ON SCHEMA audit TO auditor_role, anchor_service, dba_role;
GRANT USAGE ON SCHEMA public TO api_login, api_customer, api_staff, api_auth, auditor_role, anchor_service, dba_role;

GRANT api_customer TO api_login;
GRANT api_staff TO api_login;
GRANT api_auth TO api_login;
GRANT auditor_role TO api_login;
-- anchor_service and dba_role are deliberately not granted to api_login.

REVOKE ALL ON ALL TABLES IN SCHEMA bank FROM PUBLIC, api_login, api_customer, api_staff, api_auth, auditor_role, anchor_service;
REVOKE ALL ON ALL TABLES IN SCHEMA audit FROM PUBLIC, api_login, api_customer, api_staff, api_auth, auditor_role, anchor_service;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA bank FROM PUBLIC, api_login, api_customer, api_staff, api_auth, auditor_role, anchor_service;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA audit FROM PUBLIC, api_login, api_customer, api_staff, api_auth, auditor_role, anchor_service;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA bank FROM PUBLIC, api_login, api_customer, api_staff, api_auth, auditor_role, anchor_service;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA audit FROM PUBLIC, api_login, api_customer, api_staff, api_auth, auditor_role, anchor_service;

-- Customer: own rows only. RLS policies still apply.
GRANT SELECT ON bank.customers TO api_customer;
GRANT SELECT ON bank.accounts TO api_customer;
GRANT SELECT ON bank.transactions TO api_customer;
GRANT EXECUTE ON FUNCTION bank.current_customer_id() TO api_customer;
GRANT EXECUTE ON FUNCTION bank.transfer_funds(text, text, numeric, uuid) TO api_customer;

-- Authentication & registration: functions only. Zero direct table privileges.
GRANT EXECUTE ON FUNCTION bank.auth_lookup_customer(text) TO api_auth;
GRANT EXECUTE ON FUNCTION bank.auth_lookup_employee(text) TO api_auth;
GRANT EXECUTE ON FUNCTION bank.auth_lookup_employee_by_id(bigint) TO api_auth;
GRANT EXECUTE ON FUNCTION bank.auth_register_customer_failure(bigint) TO api_auth;
GRANT EXECUTE ON FUNCTION bank.auth_register_customer_success(bigint) TO api_auth;
GRANT EXECUTE ON FUNCTION bank.auth_register_employee_failure(bigint) TO api_auth;
GRANT EXECUTE ON FUNCTION bank.auth_register_employee_success(bigint) TO api_auth;
GRANT EXECUTE ON FUNCTION bank.auth_register_customer(text, text, text, text) TO api_auth;
GRANT EXECUTE ON FUNCTION bank.auth_register_employee(text, text, text, text, text, text) TO api_auth;
GRANT EXECUTE ON FUNCTION bank.auth_record_login(text, bigint, text, boolean, text, text) TO api_auth;

-- Staff: masked SECURITY DEFINER procedures & teller transfers only (zero direct table grants).
GRANT EXECUTE ON FUNCTION bank.staff_transfer_funds(bigint, bigint, numeric, uuid) TO api_staff;

-- Direct privilege of the login, used before SET LOCAL ROLE.
GRANT EXECUTE ON FUNCTION bank.current_employee_status() TO api_login;

-- Auditor: read monitoring tables and verification functions.
GRANT SELECT ON bank.login_events TO auditor_role;
GRANT SELECT ON audit.audit_logs TO auditor_role;
GRANT SELECT ON audit.ledger_anchors TO auditor_role;
GRANT EXECUTE ON FUNCTION audit.verify_tx_chain() TO auditor_role;
GRANT EXECUTE ON FUNCTION audit.compute_merkle_root(text, bigint, bigint) TO auditor_role;
GRANT EXECUTE ON FUNCTION audit.verify_root(text, bigint, bigint, bytea) TO auditor_role;

-- Future anchoring service. Not used by the core API login.
GRANT SELECT, INSERT, UPDATE ON audit.ledger_anchors TO anchor_service;
GRANT USAGE, SELECT ON SEQUENCE audit.ledger_anchors_anchor_id_seq TO anchor_service;
GRANT EXECUTE ON FUNCTION audit.compute_merkle_root(text, bigint, bigint) TO anchor_service;
GRANT EXECUTE ON FUNCTION audit.verify_root(text, bigint, bigint, bytea) TO anchor_service;

-- DBA: administration of these schemas, not an API path.
GRANT ALL ON SCHEMA bank, audit TO dba_role;
GRANT ALL ON ALL TABLES IN SCHEMA bank, audit TO dba_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA bank, audit TO dba_role;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA bank, audit TO dba_role;
