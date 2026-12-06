-- =====================================================================
-- 09_assessment/final_db_audit.sql
-- Integrated Security Assessment: PostgreSQL 16 Database Hardening Audit
-- Target Database: ssads_secure
--
-- HOW TO RUN:
--   psql -U postgres -d ssads_secure -f 09_assessment/final_db_audit.sql
-- =====================================================================

-- 1. ROLE & PRIVILEGE AUDIT (pg_roles)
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
-- Confirms dba_role and anchor_service are NOT granted to api_login.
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
SELECT
    n.nspname             AS schema_name,
    c.relname             AS table_name,
    c.relrowsecurity      AS rls_enabled,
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

-- 4. TABLE PRIVILEGE AUDIT (Zero PII / Credential / Audit Grants for API roles)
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

-- Specifically flag unexpected PII / credential / audit direct table grants (expected: 0 rows)
SELECT
    grantee,
    table_schema,
    table_name,
    privilege_type
FROM information_schema.table_privileges
WHERE table_schema IN ('bank', 'audit')
  AND table_name IN ('customer_pii', 'customer_credentials', 'employee_credentials', 'access_events', 'audit_logs')
  AND grantee IN ('PUBLIC', 'api_login', 'api_auth', 'api_customer', 'api_staff')
ORDER BY table_name, grantee;

-- 5. SECURITY DEFINER FUNCTION EXECUTION GRANTS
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

-- 7. RUNTIME LEAST-PRIVILEGE PROOF (expected: all FALSE)
SELECT
    has_table_privilege('api_login', 'bank.customers', 'SELECT')                AS api_login_can_read_customers,
    has_table_privilege('api_auth', 'bank.customer_credentials', 'SELECT')      AS api_auth_can_read_creds_directly,
    has_table_privilege('api_customer', 'bank.customer_pii', 'SELECT')          AS api_customer_can_read_pii,
    has_table_privilege('api_customer', 'bank.customer_credentials', 'SELECT')  AS api_customer_can_read_creds,
    has_table_privilege('api_customer', 'audit.audit_logs', 'SELECT')           AS api_customer_can_read_audit,
    has_table_privilege('api_staff', 'bank.customer_pii', 'SELECT')             AS api_staff_can_read_pii,
    has_table_privilege('api_staff', 'bank.employee_credentials', 'SELECT')     AS api_staff_can_read_emp_creds,
    has_table_privilege('api_staff', 'bank.accounts', 'UPDATE')                 AS api_staff_can_update_accounts_directly,
    has_table_privilege('auditor_role', 'bank.transactions', 'UPDATE')          AS auditor_can_update_tx,
    has_table_privilege('auditor_role', 'audit.audit_logs', 'DELETE')           AS auditor_can_delete_audit;
