-- Accounting: the audit log is append-only for the app. Even a bug or an attacker who gets the
-- app's database login can add entries but cannot change or remove what was recorded. Only the owner role
-- (used by migrations, the account-erasure job and restore-business.sh) can delete, as a whole business.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'arrow_app') THEN
    REVOKE UPDATE, DELETE, TRUNCATE ON audit_log FROM arrow_app;
  END IF;
END $$;
