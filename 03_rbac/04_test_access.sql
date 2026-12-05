-- 04_test_access.sql
-- Take screenshots of the output of these tests for your report!

-- ==========================================
-- TEST 1: Row-Level Security (RLS)
-- ==========================================
-- We switch to the API Customer role and identify as Customer 1 (John Doe)
SET ROLE api_customer;
SET app.customer_id = '1';

-- This should only show 2 accounts (John's checking and savings)
SELECT account_id, customer_id, account_number, balance FROM bank.accounts;

-- This should show 0 rows. John cannot see Jane's (Customer 2) accounts, even if he guesses the ID.
SELECT * FROM bank.accounts WHERE customer_id = 2;

-- Reset the session
RESET app.customer_id;
RESET ROLE;

-- ==========================================
-- TEST 2: Least Privilege (PII Protection)
-- ==========================================
SET ROLE api_customer;
-- This should FAIL with "permission denied for table customer_pii"
-- A customer should never be able to read their own encrypted National ID directly.
SELECT * FROM bank.customer_pii;
RESET ROLE;

-- ==========================================
-- TEST 3: Staff Access Limits
-- ==========================================
SET ROLE api_staff;
-- This should ALSO FAIL with "permission denied" because we didn't grant PII access to staff in 03_rbac.sql
SELECT * FROM bank.customer_pii;
RESET ROLE;

-- ==========================================
-- TEST 4: Auditing (Redaction Check)
-- ==========================================
-- Look at the audit logs. We inserted credentials earlier.
-- Notice how the password and MFA secrets are NOT in the new_data column (they were redacted by the trigger).
SELECT log_id, action, table_name, record_id, new_data 
FROM audit.audit_logs 
WHERE table_name = 'customer_credentials' 
ORDER BY log_id DESC LIMIT 3;

-- ==========================================
-- TEST 5: Hash Chain Integrity
-- ==========================================
-- This runs the Level 1 tamper check. It should return 0 rows (empty), meaning the ledger is intact.
SELECT * FROM audit.verify_tx_chain();