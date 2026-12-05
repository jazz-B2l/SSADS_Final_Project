-- 05_tamper_test.sql
-- SIMULATING A MALICIOUS DBA TAMPERING WITH THE LEDGER

-- 1. Check the current transaction (Transaction ID 1, amount 100.00)
SELECT transaction_id, amount, balance_after, row_hash FROM bank.transactions WHERE transaction_id = 1;

-- 2. The malicious DBA disables the append-only trigger to avoid detection
ALTER TABLE bank.transactions DISABLE TRIGGER trg_tx_immutable;

-- 3. The DBA changes the amount from 100.00 to 100,000.00 to steal money
UPDATE bank.transactions SET amount = 100000.00 WHERE transaction_id = 1;

-- 4. The DBA turns the trigger back on to hide their tracks
ALTER TABLE bank.transactions ENABLE TRIGGER trg_tx_immutable;

-- 5. Look at the ledger now (it looks "normal" to the naked eye)
SELECT transaction_id, amount, balance_after, row_hash FROM bank.transactions WHERE transaction_id = 1;

-- 6. RUN THE INTEGRITY CHECK (Level 1 Hash Chain)
-- This should flag the transaction as BROKEN!
SELECT * FROM audit.verify_tx_chain();

-- 7. Check the Audit Logs (Did the system record the UPDATE?)
-- Note: Our trigger only logs INSERT/UPDATE/DELETE, but because the DBA disabled the trigger, the UPDATE wasn't logged.
-- This is exactly why the Hash Chain is needed! It catches what the audit log misses.
SELECT log_id, action, table_name, record_id, new_data 
FROM audit.audit_logs 
WHERE table_name = 'transactions' 
ORDER BY log_id DESC LIMIT 2;