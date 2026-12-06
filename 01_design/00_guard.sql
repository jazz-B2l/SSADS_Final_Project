-- Refuse to apply the secure SSADS scripts in an unexpected database.
-- 01_schema.sql is the agreed design and does not contain this guard.
-- scripts/apply_schema.py runs this file first.
-- https://www.postgresql.org/docs/16/sql-createdatabase.html

DO $$
BEGIN
    IF current_database() NOT IN ('ssads_secure', 'ssads_test') THEN
        RAISE EXCEPTION
            'Refusing to apply the secure SSADS schema in database %',
            current_database();
    END IF;
END $$;
