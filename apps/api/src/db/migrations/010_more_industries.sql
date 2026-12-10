-- More industries: Clinic becomes Hospital, and Retail and Real Estate join.
-- Adds purchases / deals, a property list, WhatsApp offers to chosen customers, and the customer's consent to get offers.

-- 1. "Clinic" is now "Hospital" (owner's decision, 28 Oct 2026). Same template under a new key; businesses move with it.
--    The new template text is written right after this by migrate.ts.
INSERT INTO industry_templates (key, version, data)
  SELECT 'hospital', version, jsonb_set(data, '{key}', '"hospital"') FROM industry_templates WHERE key = 'clinic'
  ON CONFLICT (key) DO NOTHING;
UPDATE businesses SET industry = 'hospital' WHERE industry = 'clinic';
DELETE FROM industry_templates WHERE key = 'clinic';

-- 2. Consent to get offers (promotional messages). Separate from agreeing to be contacted about an enquiry:
--    only customers with offers_ok = true are put in an offer list. Every change is also written to the
--    customer's history, so the business can show when and how consent was given or withdrawn.
ALTER TABLE contacts
  ADD COLUMN offers_ok boolean NOT NULL DEFAULT false,
  ADD COLUMN offers_ok_at timestamptz;

-- 3. Properties (real estate): what an agent has for sale or rent, matched against what each client is looking for.
CREATE TABLE properties (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
  deal text NOT NULL CHECK (deal IN ('sale', 'rent')),
  kind text NOT NULL CHECK (char_length(kind) BETWEEN 1 AND 60),
  bhk text CHECK (char_length(bhk) <= 20),
  location text CHECK (char_length(location) <= 200),
  -- Sale price, or monthly rent.
  price_paise bigint CHECK (price_paise >= 0 AND price_paise < 10000000000000),
  area_sqft int CHECK (area_sqft > 0 AND area_sqft < 100000000),
  status text NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'on_hold', 'sold', 'rented')),
  -- The seller or landlord, when they are a client in the CRM.
  owner_contact_id uuid REFERENCES contacts(id) ON DELETE SET NULL,
  -- The project's RERA registration number, shown when the property is shared.
  rera_no text CHECK (char_length(rera_no) <= 60),
  notes text CHECK (char_length(notes) <= 2000),
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX properties_business_idx ON properties (business_id, status, updated_at DESC);

-- 4. Purchases (retail) and closed deals (real estate): amount and date per customer.
CREATE TABLE sales (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  contact_id uuid NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  property_id uuid REFERENCES properties(id) ON DELETE SET NULL,
  amount_paise bigint NOT NULL CHECK (amount_paise >= 0 AND amount_paise < 10000000000000),
  -- What the agent earns on a deal (real estate).
  commission_paise bigint CHECK (commission_paise >= 0 AND commission_paise < 10000000000000),
  sold_on date NOT NULL,
  items text CHECK (char_length(items) <= 500),
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sales_contact_idx ON sales (contact_id, sold_on DESC);
CREATE INDEX sales_business_day_idx ON sales (business_id, sold_on);

-- 5. Offers: a message for a chosen group of customers (who agreed to get offers), sent one by one on WhatsApp.
CREATE TABLE campaigns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  message text NOT NULL CHECK (char_length(message) BETWEEN 1 AND 1000),
  -- The filters used to pick the customers, kept to show "who got this".
  audience jsonb NOT NULL DEFAULT '{}',
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX campaigns_business_idx ON campaigns (business_id, created_at DESC);

-- One row per customer picked for an offer; sent_at is filled when staff send it.
CREATE TABLE campaign_sends (
  campaign_id uuid NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  contact_id uuid NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  sent_at timestamptz,
  sent_by uuid REFERENCES users(id) ON DELETE SET NULL,
  PRIMARY KEY (campaign_id, contact_id)
);
CREATE INDEX campaign_sends_contact_idx ON campaign_sends (contact_id);

-- Same protections as every other business table: Row-Level Security and same-business references.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['properties', 'sales', 'campaigns', 'campaign_sends'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I
         USING (business_id = NULLIF(current_setting(''app.business_id'', true), '''')::uuid)
         WITH CHECK (business_id = NULLIF(current_setting(''app.business_id'', true), '''')::uuid)',
      t);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'arrow_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON properties, sales, campaigns, campaign_sends TO arrow_app;
  END IF;
END $$;

CREATE TRIGGER same_business BEFORE INSERT OR UPDATE ON properties FOR EACH ROW
  EXECUTE FUNCTION check_same_business('owner_contact_id', 'contacts', 'created_by', 'users');
CREATE TRIGGER same_business BEFORE INSERT OR UPDATE ON sales FOR EACH ROW
  EXECUTE FUNCTION check_same_business('contact_id', 'contacts', 'property_id', 'properties', 'created_by', 'users');
CREATE TRIGGER same_business BEFORE INSERT OR UPDATE ON campaigns FOR EACH ROW
  EXECUTE FUNCTION check_same_business('created_by', 'users');
CREATE TRIGGER same_business BEFORE INSERT OR UPDATE ON campaign_sends FOR EACH ROW
  EXECUTE FUNCTION check_same_business('campaign_id', 'campaigns', 'contact_id', 'contacts', 'sent_by', 'users');
