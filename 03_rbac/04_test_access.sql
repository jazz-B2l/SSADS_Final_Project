-- 04_test_access.sql
-- Least-privilege, RLS, redaction, and hash-chain verification checks for ssads_secure.

-- ==========================================
-- TEST 1: Row-Level Security (RLS)
-- ==========================================
SET LOCAL ROLE api_customer;
SELECT set_config('app.customer_id', '1', true);

-- Only shows Customer 1's own accounts
SELECT account_id, customer_id, account_number, balance FROM bank.accounts;

-- Attempting to filter for Customer 2 returns 0 rows
SELECT * FROM bank.accounts WHERE customer_id = 2;

RESET app.customer_id;
RESET ROLE;

-- ==========================================
-- TEST 2: Least Privilege (PII & Credentials)
-- ==========================================
-- Expected: permission denied for table customer_pii (both false via has_table_privilege)
SELECT has_table_privilege('api_customer', 'bank.customer_pii', 'SELECT') AS api_customer_pii_select,
       has_table_privilege('api_staff', 'bank.customer_pii', 'SELECT') AS api_staff_pii_select,
       has_table_privilege('api_staff', 'bank.customer_credentials', 'SELECT') AS api_staff_creds_select;

-- ==========================================
-- TEST 3: Auditing (Sensitive Columns Redacted)
-- ==========================================
SELECT log_id, action, table_name, record_id, new_data
FROM audit.audit_logs
WHERE table_name = 'customer_credentials'
ORDER BY log_id DESC
LIMIT 3;

-- ==========================================
-- TEST 4: Hash Chain Integrity (Level 1)
-- ==========================================
SELECT * FROM audit.verify_tx_chain();
