-- Gym core: member profiles, packages, memberships, trainers, assignments, payments, attendance,
-- workout and diet plans, goals, progress, products and stock, staff, reminders.
-- A "member" is a row in contacts (the same person that was an enquiry); member_profiles adds the gym details.
-- History is kept: memberships, assignments, plans and progress are only ever added to or closed, never overwritten.

-- Trainer is a third kind of login. Row-level rules below limit a trainer to assigned members.
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('owner', 'member', 'trainer'));

-- Per-gym counters (member codes GYM0001, receipt numbers, invoice numbers).
CREATE TABLE counters (
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  key text NOT NULL,
  value int NOT NULL DEFAULT 0,
  PRIMARY KEY (business_id, key)
);

CREATE FUNCTION next_counter(p_business uuid, p_key text) RETURNS int
LANGUAGE sql AS $$
  INSERT INTO counters (business_id, key, value) VALUES (p_business, p_key, 1)
  ON CONFLICT (business_id, key) DO UPDATE SET value = counters.value + 1
  RETURNING value
$$;

CREATE TABLE member_profiles (
  contact_id uuid PRIMARY KEY REFERENCES contacts(id) ON DELETE CASCADE,
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  member_code text NOT NULL,
  gender text CHECK (gender IN ('female', 'male', 'other')),
  date_of_birth date CHECK (date_of_birth IS NULL OR date_of_birth < CURRENT_DATE),
  whatsapp text,
  address text,
  emergency_name text,
  emergency_phone text,
  registered_on date NOT NULL DEFAULT CURRENT_DATE,
  photo_file_id uuid REFERENCES files(id) ON DELETE SET NULL,
  medical_notes text,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  biometric_ref text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (business_id, member_code)
);
CREATE INDEX member_profiles_biometric ON member_profiles (business_id, biometric_ref) WHERE biometric_ref IS NOT NULL;

CREATE TABLE trainers (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  phone text,
  specialisation text,
  joined_on date NOT NULL DEFAULT CURRENT_DATE,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE trainer_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  contact_id uuid NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  trainer_user_id uuid NOT NULL REFERENCES trainers(user_id) ON DELETE RESTRICT,
  assigned_on date NOT NULL DEFAULT CURRENT_DATE,
  ended_on date,
  assigned_by uuid REFERENCES users(id) ON DELETE SET NULL,
  note text,
  CHECK (ended_on IS NULL OR ended_on >= assigned_on)
);
-- One current trainer per member; a reassignment closes the old row first.
CREATE UNIQUE INDEX trainer_assignments_current ON trainer_assignments (contact_id) WHERE ended_on IS NULL;
CREATE INDEX trainer_assignments_trainer ON trainer_assignments (trainer_user_id) WHERE ended_on IS NULL;

CREATE TABLE membership_packages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  name text NOT NULL,
  months int CHECK (months IS NULL OR months BETWEEN 1 AND 60),
  days int CHECK (days IS NULL OR days BETWEEN 1 AND 1830),
  price_paise int NOT NULL CHECK (price_paise >= 0),
  active boolean NOT NULL DEFAULT true,
  sort int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (months IS NOT NULL OR days IS NOT NULL)
);

CREATE TABLE memberships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  contact_id uuid NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  package_id uuid REFERENCES membership_packages(id) ON DELETE SET NULL,
  package_name text NOT NULL,
  start_date date NOT NULL,
  expiry_date date NOT NULL,
  package_amount_paise int NOT NULL CHECK (package_amount_paise >= 0),
  discount_paise int NOT NULL DEFAULT 0 CHECK (discount_paise >= 0),
  final_amount_paise int NOT NULL CHECK (final_amount_paise >= 0),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'cancelled')),
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (expiry_date >= start_date),
  CHECK (discount_paise <= package_amount_paise),
  CHECK (final_amount_paise = package_amount_paise - discount_paise)
);
CREATE INDEX memberships_contact ON memberships (contact_id, expiry_date DESC);
CREATE INDEX memberships_expiry ON memberships (business_id, expiry_date) WHERE status = 'active';

-- Products sold at the front desk (supplements, water, merchandise) and their stock.
CREATE TABLE product_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  name text NOT NULL,
  UNIQUE (business_id, name)
);

CREATE TABLE products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  category_id uuid REFERENCES product_categories(id) ON DELETE SET NULL,
  name text NOT NULL,
  sku text,
  price_paise int NOT NULL CHECK (price_paise >= 0),
  cost_paise int CHECK (cost_paise IS NULL OR cost_paise >= 0),
  gst_percent numeric(4, 1) NOT NULL DEFAULT 0 CHECK (gst_percent BETWEEN 0 AND 40),
  reorder_level int NOT NULL DEFAULT 0 CHECK (reorder_level >= 0),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (business_id, sku)
);

-- Stock is never edited, only moved: the quantity on hand is the sum of movements.
CREATE TABLE stock_movements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  quantity int NOT NULL CHECK (quantity <> 0),
  reason text NOT NULL CHECK (reason IN ('purchase', 'sale', 'return', 'adjustment', 'damaged')),
  invoice_id uuid,
  note text,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX stock_movements_product ON stock_movements (product_id);

CREATE TABLE invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  invoice_no text NOT NULL,
  contact_id uuid REFERENCES contacts(id) ON DELETE SET NULL,
  customer_name text,
  total_paise int NOT NULL CHECK (total_paise >= 0),
  discount_paise int NOT NULL DEFAULT 0 CHECK (discount_paise >= 0),
  tax_paise int NOT NULL DEFAULT 0 CHECK (tax_paise >= 0),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'void')),
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (business_id, invoice_no)
);

CREATE TABLE invoice_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  invoice_id uuid NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  product_id uuid REFERENCES products(id) ON DELETE SET NULL,
  description text NOT NULL,
  quantity int NOT NULL CHECK (quantity > 0),
  unit_price_paise int NOT NULL CHECK (unit_price_paise >= 0),
  gst_percent numeric(4, 1) NOT NULL DEFAULT 0
);
ALTER TABLE stock_movements ADD CONSTRAINT stock_movements_invoice_fk FOREIGN KEY (invoice_id) REFERENCES invoices(id) ON DELETE SET NULL;

-- Every rupee received. One membership or one invoice can be paid in several parts.
CREATE TABLE payment_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  contact_id uuid REFERENCES contacts(id) ON DELETE SET NULL,
  membership_id uuid REFERENCES memberships(id) ON DELETE RESTRICT,
  invoice_id uuid REFERENCES invoices(id) ON DELETE RESTRICT,
  amount_paise int NOT NULL CHECK (amount_paise > 0),
  method text NOT NULL CHECK (method IN ('cash', 'upi', 'card', 'bank_transfer')),
  reference text,
  receipt_no text NOT NULL,
  received_on date NOT NULL DEFAULT CURRENT_DATE,
  received_by uuid REFERENCES users(id) ON DELETE SET NULL,
  voided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(membership_id, invoice_id) = 1),
  UNIQUE (business_id, receipt_no)
);
CREATE INDEX payment_transactions_day ON payment_transactions (business_id, received_on);
CREATE INDEX payment_transactions_membership ON payment_transactions (membership_id);

CREATE TABLE biometric_devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  name text NOT NULL,
  adapter text NOT NULL DEFAULT 'mock',
  config jsonb NOT NULL DEFAULT '{}',
  secret_hash text,
  active boolean NOT NULL DEFAULT true,
  last_seen_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE attendance (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  contact_id uuid NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  device_id uuid REFERENCES biometric_devices(id) ON DELETE SET NULL,
  attended_on date NOT NULL,
  entry_at timestamptz NOT NULL,
  exit_at timestamptz,
  source text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'biometric', 'mock')),
  device_event_id text,
  CHECK (exit_at IS NULL OR exit_at >= entry_at)
);
-- A device that resends the same punch cannot create a second visit.
CREATE UNIQUE INDEX attendance_device_event ON attendance (device_id, device_event_id) WHERE device_event_id IS NOT NULL;
CREATE INDEX attendance_member_day ON attendance (contact_id, attended_on DESC);
CREATE INDEX attendance_day ON attendance (business_id, attended_on);

CREATE TABLE workout_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  contact_id uuid NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  trainer_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  title text NOT NULL,
  goal text,
  notes text,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  replaced_at timestamptz
);
CREATE INDEX workout_plans_member ON workout_plans (contact_id, created_at DESC);

CREATE TABLE workout_exercises (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  plan_id uuid NOT NULL REFERENCES workout_plans(id) ON DELETE CASCADE,
  weekday int NOT NULL CHECK (weekday BETWEEN 1 AND 7),
  position int NOT NULL DEFAULT 0,
  exercise text NOT NULL,
  sets int CHECK (sets IS NULL OR sets > 0),
  reps int CHECK (reps IS NULL OR reps > 0),
  duration_minutes int CHECK (duration_minutes IS NULL OR duration_minutes > 0),
  notes text
);
CREATE INDEX workout_exercises_plan ON workout_exercises (plan_id, weekday, position);

CREATE TABLE diet_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  contact_id uuid NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  trainer_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  calorie_target int CHECK (calorie_target IS NULL OR calorie_target BETWEEN 500 AND 10000),
  restrictions text,
  notes text,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  replaced_at timestamptz
);
CREATE INDEX diet_plans_member ON diet_plans (contact_id, created_at DESC);

CREATE TABLE diet_plan_meals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  diet_plan_id uuid NOT NULL REFERENCES diet_plans(id) ON DELETE CASCADE,
  meal text NOT NULL CHECK (meal IN ('breakfast', 'mid_morning', 'lunch', 'evening_snack', 'dinner')),
  description text NOT NULL,
  UNIQUE (diet_plan_id, meal)
);

CREATE TABLE fitness_goals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  contact_id uuid NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  goal text NOT NULL,
  target_weight_kg numeric(5, 1) CHECK (target_weight_kg IS NULL OR target_weight_kg BETWEEN 20 AND 400),
  target_date date,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'achieved', 'dropped')),
  set_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- One row per assessment; earlier ones stay so progress can be compared.
CREATE TABLE member_progress (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  contact_id uuid NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  measured_on date NOT NULL DEFAULT CURRENT_DATE,
  weight_kg numeric(5, 1) CHECK (weight_kg IS NULL OR weight_kg BETWEEN 20 AND 400),
  height_cm numeric(4, 1) CHECK (height_cm IS NULL OR height_cm BETWEEN 80 AND 260),
  chest_cm numeric(4, 1),
  waist_cm numeric(4, 1),
  hips_cm numeric(4, 1),
  arms_cm numeric(4, 1),
  thighs_cm numeric(4, 1),
  notes text,
  recorded_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX member_progress_member ON member_progress (contact_id, measured_on DESC);

-- Gym staff who are not trainers (front desk, cleaners, managers).
CREATE TABLE employees (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  name text NOT NULL,
  role_title text NOT NULL,
  phone text,
  email text,
  address text,
  joined_on date NOT NULL DEFAULT CURRENT_DATE,
  salary_paise int CHECK (salary_paise IS NULL OR salary_paise >= 0),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE employee_attendance (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  employee_id uuid REFERENCES employees(id) ON DELETE CASCADE,
  trainer_user_id uuid REFERENCES trainers(user_id) ON DELETE CASCADE,
  work_date date NOT NULL,
  check_in timestamptz,
  check_out timestamptz,
  status text NOT NULL DEFAULT 'present' CHECK (status IN ('present', 'absent', 'half_day', 'leave')),
  CHECK (num_nonnulls(employee_id, trainer_user_id) = 1),
  CHECK (check_out IS NULL OR check_in IS NULL OR check_out >= check_in)
);
CREATE UNIQUE INDEX employee_attendance_day_e ON employee_attendance (employee_id, work_date) WHERE employee_id IS NOT NULL;
CREATE UNIQUE INDEX employee_attendance_day_t ON employee_attendance (trainer_user_id, work_date) WHERE trainer_user_id IS NOT NULL;

-- WhatsApp renewal alerts to the owner. The unique key is what stops a duplicate message.
CREATE TABLE notification_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  membership_id uuid NOT NULL REFERENCES memberships(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('renewal_7', 'renewal_3', 'renewal_1', 'manual')),
  dedupe_key text NOT NULL,
  to_number text NOT NULL,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sent', 'failed')),
  attempts int NOT NULL DEFAULT 0,
  provider_message_id text,
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  next_attempt_at timestamptz,
  UNIQUE (business_id, dedupe_key)
);
CREATE INDEX notification_logs_retry ON notification_logs (next_attempt_at) WHERE status = 'failed';

-- Gym-wide settings (reminder number, WhatsApp sender id, opening hours) live in businesses.settings;
-- the WhatsApp access token is only ever read from the server environment, never stored here or sent to a browser.

-- Row-level rules: every gym sees only its own rows.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'counters', 'member_profiles', 'trainers', 'trainer_assignments', 'membership_packages', 'memberships',
    'product_categories', 'products', 'stock_movements', 'invoices', 'invoice_items', 'payment_transactions',
    'biometric_devices', 'attendance', 'workout_plans', 'workout_exercises', 'diet_plans', 'diet_plan_meals',
    'fitness_goals', 'member_progress', 'employees', 'employee_attendance', 'notification_logs'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I
         USING (business_id = NULLIF(current_setting(''app.business_id'', true), '''')::uuid)
         WITH CHECK (business_id = NULLIF(current_setting(''app.business_id'', true), '''')::uuid)', t);
  END LOOP;
END $$;

-- Trainer limit, enforced by the database. When the server sets app.trainer_id (a trainer's request), these
-- RESTRICTIVE rules are added to the gym rule above, so a bug in a screen or an API route still cannot show another trainer's members.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'member_profiles', 'memberships', 'attendance', 'workout_plans', 'diet_plans', 'fitness_goals', 'member_progress'
  ] LOOP
    EXECUTE format(
      'CREATE POLICY trainer_scope ON %I AS RESTRICTIVE
         USING (NULLIF(current_setting(''app.trainer_id'', true), '''') IS NULL
                OR %s IN (SELECT a.contact_id FROM trainer_assignments a
                           WHERE a.trainer_user_id = NULLIF(current_setting(''app.trainer_id'', true), '''')::uuid AND a.ended_on IS NULL))',
      t, CASE WHEN t = 'member_profiles' THEN 'contact_id' ELSE 'contact_id' END);
  END LOOP;
END $$;

CREATE POLICY trainer_scope ON trainer_assignments AS RESTRICTIVE
  USING (NULLIF(current_setting('app.trainer_id', true), '') IS NULL
         OR trainer_user_id = NULLIF(current_setting('app.trainer_id', true), '')::uuid);

CREATE POLICY trainer_scope ON contacts AS RESTRICTIVE
  USING (NULLIF(current_setting('app.trainer_id', true), '') IS NULL
         OR id IN (SELECT a.contact_id FROM trainer_assignments a
                    WHERE a.trainer_user_id = NULLIF(current_setting('app.trainer_id', true), '')::uuid AND a.ended_on IS NULL));

CREATE POLICY trainer_scope ON workout_exercises AS RESTRICTIVE
  USING (NULLIF(current_setting('app.trainer_id', true), '') IS NULL
         OR plan_id IN (SELECT id FROM workout_plans));

CREATE POLICY trainer_scope ON diet_plan_meals AS RESTRICTIVE
  USING (NULLIF(current_setting('app.trainer_id', true), '') IS NULL
         OR diet_plan_id IN (SELECT id FROM diet_plans));

-- Money, stock, staff pay and reminders are owner-only: a trainer request sees none of these rows.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'payment_transactions', 'invoices', 'invoice_items', 'products', 'stock_movements', 'product_categories',
    'employees', 'notification_logs', 'biometric_devices', 'membership_packages'
  ] LOOP
    EXECUTE format(
      'CREATE POLICY owner_only ON %I AS RESTRICTIVE USING (NULLIF(current_setting(''app.trainer_id'', true), '''') IS NULL)', t);
  END LOOP;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'arrow_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO arrow_app;
    REVOKE INSERT, UPDATE, DELETE ON industry_templates, webhook_events FROM arrow_app;
    REVOKE SELECT ON webhook_events FROM arrow_app;
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO arrow_app;
    GRANT EXECUTE ON FUNCTION next_counter(uuid, text) TO arrow_app;
  END IF;
END $$;
