-- Security hardening.
--
-- 1. Same-business references. Foreign keys only check that a row exists, not that it belongs to the
--    same business, and they ignore Row-Level Security. Without this, a crafted request could point a
--    contact's owner, a task's assignee or a file's contact at a row of another business.
--    This trigger refuses any reference to a row with a different business_id.
CREATE OR REPLACE FUNCTION check_same_business() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  i int := 0;
  col text;
  ref_table text;
  ref_id uuid;
  ok boolean;
BEGIN
  -- TG_ARGV holds pairs: column name, referenced table.
  WHILE i < TG_NARGS LOOP
    col := TG_ARGV[i];
    ref_table := TG_ARGV[i + 1];
    EXECUTE format('SELECT ($1).%I::uuid', col) INTO ref_id USING NEW;
    IF ref_id IS NOT NULL THEN
      EXECUTE format('SELECT EXISTS (SELECT 1 FROM %I WHERE id = $1 AND business_id = $2)', ref_table)
        INTO ok USING ref_id, NEW.business_id;
      IF NOT ok THEN
        RAISE EXCEPTION 'cross-business reference: %.% -> %', TG_TABLE_NAME, col, ref_table
          USING ERRCODE = '23503';
      END IF;
    END IF;
    i := i + 2;
  END LOOP;
  RETURN NEW;
END $$;

CREATE TRIGGER same_business BEFORE INSERT OR UPDATE ON contacts FOR EACH ROW
  EXECUTE FUNCTION check_same_business('stage_id', 'pipeline_stages', 'owner_user_id', 'users', 'created_by', 'users');
CREATE TRIGGER same_business BEFORE INSERT OR UPDATE ON appointments FOR EACH ROW
  EXECUTE FUNCTION check_same_business('contact_id', 'contacts', 'staff_user_id', 'users', 'created_by', 'users');
CREATE TRIGGER same_business BEFORE INSERT OR UPDATE ON renewals FOR EACH ROW
  EXECUTE FUNCTION check_same_business('contact_id', 'contacts', 'created_by', 'users');
CREATE TRIGGER same_business BEFORE INSERT OR UPDATE ON tasks FOR EACH ROW
  EXECUTE FUNCTION check_same_business('contact_id', 'contacts', 'assigned_user_id', 'users', 'created_by', 'users');
CREATE TRIGGER same_business BEFORE INSERT OR UPDATE ON activities FOR EACH ROW
  EXECUTE FUNCTION check_same_business('contact_id', 'contacts', 'user_id', 'users');
CREATE TRIGGER same_business BEFORE INSERT OR UPDATE ON payment_links FOR EACH ROW
  EXECUTE FUNCTION check_same_business('contact_id', 'contacts', 'renewal_id', 'renewals', 'created_by', 'users');
CREATE TRIGGER same_business BEFORE INSERT OR UPDATE ON files FOR EACH ROW
  EXECUTE FUNCTION check_same_business('contact_id', 'contacts', 'uploaded_by', 'users');
CREATE TRIGGER same_business BEFORE INSERT OR UPDATE ON devices FOR EACH ROW
  EXECUTE FUNCTION check_same_business('user_id', 'users');
CREATE TRIGGER same_business BEFORE INSERT OR UPDATE ON invites FOR EACH ROW
  EXECUTE FUNCTION check_same_business('invited_by', 'users');

-- 2. The activity/audit log is append-only for the app: nobody can quietly edit or delete history.
--    (Deleting a whole business still removes its log through ON DELETE CASCADE, run by the owner role.)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'arrow_app') THEN
    REVOKE UPDATE, DELETE ON audit_log FROM arrow_app;
    REVOKE ALL ON schema_migrations FROM arrow_app;
    REVOKE EXECUTE ON FUNCTION check_same_business() FROM PUBLIC;
  END IF;
END $$;
