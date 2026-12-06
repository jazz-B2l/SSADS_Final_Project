-- 03_rbac.sql
BEGIN;

-- 1. Create missing roles that the schema didn't create
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'auditor_role') THEN
        CREATE ROLE auditor_role NOLOGIN;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dba_role') THEN
        CREATE ROLE dba_role NOLOGIN;
    END IF;
END $$;

-- 2. Revoke default public schema access for safety
REVOKE ALL ON SCHEMA bank FROM PUBLIC;
REVOKE ALL ON SCHEMA audit FROM PUBLIC;

-- 3. Grant Schema Usage
GRANT USAGE ON SCHEMA bank TO api_customer, api_staff, api_auth, auditor_role, anchor_service, dba_role;
GRANT USAGE ON SCHEMA audit TO auditor_role, anchor_service, dba_role;

-- 4. Grant Table Permissions

-- api_auth: Handles login checks and new account registration
GRANT USAGE ON SCHEMA public TO api_auth;
GRANT SELECT (customer_id, first_name, last_name, email, status),
      INSERT (first_name, last_name, email) ON bank.customers TO api_auth;
GRANT SELECT (employee_id, full_name, email, job_role, is_active),
      INSERT (full_name, email, job_role, department) ON bank.employees TO api_auth;
GRANT SELECT, INSERT, UPDATE ON bank.customer_credentials TO api_auth;
GRANT SELECT, INSERT, UPDATE ON bank.employee_credentials TO api_auth;
GRANT INSERT ON bank.login_events TO api_auth;
GRANT USAGE, SELECT ON SEQUENCE bank.customers_customer_id_seq, bank.employees_employee_id_seq TO api_auth;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'bank' AND tablename = 'customers' AND policyname = 'customers_auth'
    ) THEN
        CREATE POLICY customers_auth ON bank.customers
            FOR SELECT TO api_auth USING (true);
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'bank' AND tablename = 'customers' AND policyname = 'customers_auth_insert'
    ) THEN
        CREATE POLICY customers_auth_insert ON bank.customers
            FOR INSERT TO api_auth WITH CHECK (true);
    END IF;
END $$;

-- api_customer: Can only read basic data (RLS restricts WHICH rows they see)
GRANT SELECT ON bank.customers TO api_customer;
GRANT SELECT ON bank.accounts TO api_customer;
GRANT SELECT ON bank.transactions TO api_customer;

-- api_staff: Desktop platform access
GRANT SELECT, INSERT, UPDATE ON bank.customers TO api_staff;
GRANT SELECT, INSERT, UPDATE ON bank.accounts TO api_staff;
GRANT SELECT, INSERT ON bank.transactions TO api_staff;
GRANT SELECT ON bank.login_events TO api_staff;

-- auditor_role: Read-only on audit logs and verification functions
GRANT SELECT ON audit.audit_logs TO auditor_role;
GRANT SELECT ON audit.ledger_anchors TO auditor_role;
GRANT SELECT ON bank.login_events TO auditor_role;
GRANT EXECUTE ON FUNCTION audit.verify_tx_chain() TO auditor_role;
GRANT EXECUTE ON FUNCTION audit.verify_root(text, bigint, bigint, bytea) TO auditor_role;

-- anchor_service: Only writes Merkle roots and checks them
GRANT SELECT, INSERT, UPDATE ON audit.ledger_anchors TO anchor_service;
GRANT EXECUTE ON FUNCTION audit.compute_merkle_root(text, bigint, bigint) TO anchor_service;

COMMIT;