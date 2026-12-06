-- =====================================================================
-- 09_assessment/final_db_audit.sql
-- Integrated Security Assessment (Task 5): Database Hardening Verification
-- Compatible with PostgreSQL 16 (bank_secure v3.1 & ssads_secure)
--
-- HOW TO RUN:
--   psql -U postgres -d bank_secure -f 09_assessment/final_db_audit.sql
--   (or against ssads_secure: psql -U ssads_admin -d ssads_secure -f ...)
-- =====================================================================

-- 1. ROLE & PRIVILEGE AUDIT (pg_roles)
-- Proves service/API roles cannot log in directly (NOLOGIN), have no
-- superuser privileges, and do not bypass RLS (except documented dba_role).
SELECT
    rolname,
    rolsuper       AS is_superuser,
    rolcanlogin    AS can_login,
    rolinherit     AS inherits_privileges,
    rolcreaterole  AS can_create_role,
    rolcreatedb    AS can_create_db,
    rolbypassrls   AS bypasses_rls,
    rolconnlimit   AS connection_limit
FROM pg_roles
WHERE rolname IN (
    'api_login',
    'api_auth',
    'api_customer',
    'api_staff',
    'auditor_role',
    'anchor_service',
    'dba_role'
)
ORDER BY rolname;

-- 2. ROLE MEMBERSHIP AUDIT (pg_auth_members)
-- Verifies which roles api_login can SET ROLE / SET LOCAL ROLE into,
-- and confirms dba_role / anchor_service are NOT granted to api_login.
SELECT
    r_parent.rolname AS parent_role,
    r_member.rolname AS member_role,
    m.admin_option
FROM pg_auth_members m
JOIN pg_roles r_parent ON r_parent.oid = m.roleid
JOIN pg_roles r_member ON r_member.oid = m.member
WHERE r_member.rolname IN ('api_login', 'postgres')
   OR r_parent.rolname IN (
       'api_auth', 'api_customer', 'api_staff',
       'auditor_role', 'anchor_service', 'dba_role'
   )
ORDER BY r_member.rolname, r_parent.rolname;

-- 3. ROW-LEVEL SECURITY (RLS) TABLE & POLICY AUDIT
-- Proves RLS is active on sensitive tables and lists every active policy.
SELECT
    n.nspname        AS schema_name,
    c.relname        AS table_name,
    c.relrowsecurity AS rls_enabled,
    c.relforcerowsecurity AS force_rls
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname IN ('bank', 'audit')
  AND c.relkind = 'r'
ORDER BY n.nspname, c.relname;

SELECT
    schemaname,
    tablename,
    policyname,
    permissive,
    roles,
    cmd,
    qual       AS using_expression,
    with_check AS with_check_expression
FROM pg_policies
WHERE schemaname IN ('bank', 'audit')
ORDER BY schemaname, tablename, policyname;

-- 4. TABLE PRIVILEGE AUDIT (information_schema.table_privileges)
-- Proves PUBLIC has zero rights and api_customer / api_staff have NO
-- access to bank.customer_pii, credentials, or audit logs.
SELECT
    grantee,
    table_schema,
    table_name,
    string_agg(privilege_type, ', ' ORDER BY privilege_type) AS privileges
FROM information_schema.table_privileges
WHERE table_schema IN ('bank', 'audit')
  AND grantee IN (
      'PUBLIC', 'api_login', 'api_auth', 'api_customer',
      'api_staff', 'auditor_role', 'anchor_service'
  )
GROUP BY grantee, table_schema, table_name
ORDER BY grantee, table_schema, table_name;

-- Specifically flag any unexpected PII or credential grants (expected: 0 rows)
SELECT
    grantee,
    table_schema,
    table_name,
    privilege_type
FROM information_schema.table_privileges
WHERE table_schema IN ('bank', 'audit')
  AND table_name IN ('customer_pii', 'customer_credentials', 'employee_credentials')
  AND grantee IN ('PUBLIC', 'api_login', 'api_customer', 'api_staff', 'auditor_role')
ORDER BY table_name, grantee;

-- 5. FUNCTION / ROUTINE EXECUTION GRANTS (information_schema.routine_privileges)
-- Proves SECURITY DEFINER functions are locked down from PUBLIC.
SELECT
    grantee,
    routine_schema,
    routine_name,
    privilege_type
FROM information_schema.routine_privileges
WHERE routine_schema IN ('bank', 'audit')
  AND grantee IN (
      'PUBLIC', 'api_login', 'api_auth', 'api_customer',
      'api_staff', 'auditor_role', 'anchor_service'
  )
ORDER BY routine_schema, routine_name, grantee;

-- 6. TRIGGER INTEGRITY AUDIT (pg_trigger)
-- Proves append-only immutability, audit logging, and hash-chain triggers
-- are enabled ('O' = origin enabled, NOT 'D' = disabled).
SELECT
    n.nspname  AS schema_name,
    c.relname  AS table_name,
    t.tgname   AS trigger_name,
    CASE t.tgenabled
        WHEN 'O' THEN 'ENABLED'
        WHEN 'D' THEN 'DISABLED (ALERT!)'
        WHEN 'R' THEN 'REPLICA_ONLY'
        WHEN 'A' THEN 'ALWAYS'
        ELSE t.tgenabled::text
    END AS trigger_state
FROM pg_trigger t
JOIN pg_class c ON c.oid = t.tgrelid
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE NOT t.tgisinternal
  AND n.nspname IN ('bank', 'audit')
ORDER BY n.nspname, c.relname, t.tgname;

-- 7. RUNTIME LEAST-PRIVILEGE ENFORCEMENT CHECK (has_table_privilege)
-- Computes boolean proof without triggering an aborting SQL error:
-- api_customer_can_read_pii MUST be false; api_staff_can_read_pii MUST be false.
SELECT
    has_table_privilege('api_customer', 'bank.customer_pii', 'SELECT')         AS api_customer_can_read_pii,
    has_table_privilege('api_customer', 'bank.customer_credentials', 'SELECT') AS api_customer_can_read_creds,
    has_table_privilege('api_customer', 'audit.audit_logs', 'SELECT')          AS api_customer_can_read_audit,
    has_table_privilege('api_staff', 'bank.customer_pii', 'SELECT')            AS api_staff_can_read_pii,
    has_table_privilege('api_staff', 'bank.employee_credentials', 'SELECT')    AS api_staff_can_read_emp_creds,
    has_table_privilege('auditor_role', 'bank.transactions', 'UPDATE')         AS auditor_can_update_tx,
    has_table_privilege('auditor_role', 'audit.audit_logs', 'DELETE')          AS auditor_can_delete_audit;
