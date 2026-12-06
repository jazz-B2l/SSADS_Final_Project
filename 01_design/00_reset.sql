-- =====================================================================
-- 00_reset.sql: wipes the bank and audit schemas so 01_schema.sql can be
-- run again from scratch. LAB USE ONLY: deletes all lab rows in
-- ssads_secure or ssads_test.
-- =====================================================================
DO $$
BEGIN
    IF current_database() NOT IN ('ssads_secure', 'ssads_test') THEN
        RAISE EXCEPTION
            'Refusing to reset schemas outside ssads_secure / ssads_test (current: %)',
            current_database();
    END IF;
END $$;

DROP SCHEMA IF EXISTS audit CASCADE;
DROP SCHEMA IF EXISTS bank CASCADE;
