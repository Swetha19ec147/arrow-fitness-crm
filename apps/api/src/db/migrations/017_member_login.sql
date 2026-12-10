-- Member login: a member can sign in and see only their own plan, payments, visits and plans.
-- A member login is a users row with role 'client' that points at the member's contact row.
ALTER TABLE users ADD COLUMN contact_id uuid REFERENCES contacts(id) ON DELETE CASCADE;
CREATE UNIQUE INDEX users_member_contact ON users (contact_id) WHERE contact_id IS NOT NULL AND removed_at IS NULL;

ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('owner', 'member', 'reception', 'trainer', 'client'));
-- Exactly the member logins carry a contact.
ALTER TABLE users ADD CONSTRAINT users_client_has_contact CHECK ((role = 'client') = (contact_id IS NOT NULL));

-- Database-level limit, like the trainer limit. When the server sets app.member_id (a member's request), these
-- RESTRICTIVE rules are added to the gym rule: only that member's own rows are visible, every other table is closed.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'member_profiles', 'memberships', 'attendance', 'workout_plans', 'diet_plans', 'fitness_goals',
    'member_progress', 'payment_transactions', 'trainer_assignments'
  ] LOOP
    EXECUTE format(
      'CREATE POLICY member_scope ON %I AS RESTRICTIVE
         USING (NULLIF(current_setting(''app.member_id'', true), '''') IS NULL
                OR contact_id = NULLIF(current_setting(''app.member_id'', true), '''')::uuid)', t);
  END LOOP;
END $$;

CREATE POLICY member_scope ON contacts AS RESTRICTIVE
  USING (NULLIF(current_setting('app.member_id', true), '') IS NULL
         OR id = NULLIF(current_setting('app.member_id', true), '')::uuid);

CREATE POLICY member_scope ON workout_exercises AS RESTRICTIVE
  USING (NULLIF(current_setting('app.member_id', true), '') IS NULL OR plan_id IN (SELECT id FROM workout_plans));

CREATE POLICY member_scope ON diet_plan_meals AS RESTRICTIVE
  USING (NULLIF(current_setting('app.member_id', true), '') IS NULL OR diet_plan_id IN (SELECT id FROM diet_plans));

-- Everything else that belongs to a gym (stock, bills, staff, reminders, devices, ...) is closed to a member request.
DO $$
DECLARE t text;
BEGIN
  FOR t IN
    SELECT c.relname
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
      JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'business_id' AND NOT a.attisdropped
     WHERE c.relkind = 'r' AND c.relrowsecurity
       AND c.relname NOT IN ('member_profiles', 'memberships', 'attendance', 'workout_plans', 'diet_plans', 'fitness_goals',
                             'member_progress', 'payment_transactions', 'trainer_assignments', 'contacts', 'workout_exercises', 'diet_plan_meals')
  LOOP
    EXECUTE format(
      'CREATE POLICY member_closed ON %I AS RESTRICTIVE USING (NULLIF(current_setting(''app.member_id'', true), '''') IS NULL)', t);
  END LOOP;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'arrow_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO arrow_app;
  END IF;
END $$;
