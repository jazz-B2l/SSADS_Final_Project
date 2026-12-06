-- =====================================================================
-- Row-Level Security adjustments.
-- Customer SELECT policies from 01_schema.sql are kept.
-- Staff FOR ALL policies are removed: staff reads/writes go strictly
-- through SECURITY DEFINER masked functions in 02_sql_queries & 07_auditing.
-- =====================================================================

DROP POLICY IF EXISTS customers_staff ON bank.customers;
DROP POLICY IF EXISTS accounts_staff ON bank.accounts;
DROP POLICY IF EXISTS tx_staff ON bank.transactions;

ALTER TABLE bank.customer_pii ENABLE ROW LEVEL SECURITY;
ALTER TABLE bank.customer_credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE bank.employee_credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE bank.employees ENABLE ROW LEVEL SECURITY;
ALTER TABLE bank.login_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit.ledger_anchors ENABLE ROW LEVEL SECURITY;

CREATE POLICY login_events_auditor ON bank.login_events
    FOR SELECT TO auditor_role
    USING (true);

CREATE POLICY audit_logs_auditor ON audit.audit_logs
    FOR SELECT TO auditor_role
    USING (true);

CREATE POLICY anchors_auditor ON audit.ledger_anchors
    FOR SELECT TO auditor_role
    USING (true);

CREATE POLICY anchors_service_select ON audit.ledger_anchors
    FOR SELECT TO anchor_service
    USING (true);

CREATE POLICY anchors_service_insert ON audit.ledger_anchors
    FOR INSERT TO anchor_service
    WITH CHECK (true);

CREATE POLICY anchors_service_update ON audit.ledger_anchors
    FOR UPDATE TO anchor_service
    USING (true)
    WITH CHECK (status IN ('pending', 'anchored', 'failed'));
