-- Lead inboxes: a private web address per channel (Facebook, Google Ads, IndiaMART, a website form...) that
-- other services post new leads to. Each lead becomes a customer, with a call-back task, tagged with the channel.

CREATE TABLE lead_inboxes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  -- The lead source (LEAD_SOURCES key) written on every customer that arrives here.
  source text NOT NULL CHECK (char_length(source) BETWEEN 1 AND 30),
  -- First characters of the secret, so the owner can tell inboxes apart. The secret itself is never stored.
  prefix text NOT NULL,
  -- SHA-256 of the secret that is part of the address. A database leak does not reveal working addresses.
  token_hash text NOT NULL UNIQUE,
  enabled boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_received_at timestamptz,
  received_count int NOT NULL DEFAULT 0
);
CREATE INDEX lead_inboxes_business_idx ON lead_inboxes (business_id);

-- What happened to each delivery, so the owner can see it worked and why one did not. Only the last 50 per inbox are kept.
-- "payload" is stored only when a delivery could not be read (so the owner can see what the sender actually sent); it is cut to 4,000 characters.
CREATE TABLE lead_inbox_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  inbox_id uuid NOT NULL REFERENCES lead_inboxes(id) ON DELETE CASCADE,
  received_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL CHECK (status IN ('created', 'existing', 'duplicate', 'unmapped', 'test')),
  reason text CHECK (char_length(reason) <= 300),
  format text,
  -- The sender's own id for the lead; a repeat of the same id is ignored (senders retry).
  external_id text CHECK (char_length(external_id) <= 100),
  contact_id uuid REFERENCES contacts(id) ON DELETE SET NULL,
  payload text CHECK (char_length(payload) <= 4000)
);
CREATE INDEX lead_inbox_log_inbox_idx ON lead_inbox_log (inbox_id, received_at DESC);
CREATE UNIQUE INDEX lead_inbox_log_external_idx ON lead_inbox_log (inbox_id, external_id) WHERE external_id IS NOT NULL AND status IN ('created', 'existing');

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['lead_inboxes', 'lead_inbox_log'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I
         USING (business_id = NULLIF(current_setting(''app.business_id'', true), '''')::uuid)
         WITH CHECK (business_id = NULLIF(current_setting(''app.business_id'', true), '''')::uuid)',
      t);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'arrow_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON lead_inboxes, lead_inbox_log TO arrow_app;
  END IF;
END $$;

CREATE TRIGGER same_business BEFORE INSERT OR UPDATE ON lead_inboxes FOR EACH ROW
  EXECUTE FUNCTION check_same_business('created_by', 'users');
CREATE TRIGGER same_business BEFORE INSERT OR UPDATE ON lead_inbox_log FOR EACH ROW
  EXECUTE FUNCTION check_same_business('inbox_id', 'lead_inboxes', 'contact_id', 'contacts');
