-- Developer API: API keys so a business's own software (AI voice agents, chatbots, websites)
-- can read and book through Arrow Fitness, and webhooks that tell that software when something happens.

CREATE TABLE api_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  -- Shown in Settings so people can tell keys apart, e.g. "arrow_live_Ab3x". The key itself is never stored.
  prefix text NOT NULL,
  -- SHA-256 of the full key. A database leak does not reveal usable keys.
  key_hash text NOT NULL UNIQUE,
  scopes text[] NOT NULL CHECK (scopes <@ ARRAY['read', 'write']::text[] AND cardinality(scopes) > 0),
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);
CREATE INDEX api_keys_business_idx ON api_keys (business_id);

CREATE TABLE webhooks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  url text NOT NULL CHECK (char_length(url) <= 500),
  -- Used to sign every delivery (HMAC-SHA256), so the receiver can check it came from Arrow Fitness.
  secret text NOT NULL,
  events text[] NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_attempt_at timestamptz,
  last_status text,
  failures_in_a_row int NOT NULL DEFAULT 0
);
-- One webhook address per business for now.
CREATE UNIQUE INDEX webhooks_business_idx ON webhooks (business_id);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['api_keys', 'webhooks'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I
         USING (business_id = NULLIF(current_setting(''app.business_id'', true), '''')::uuid)
         WITH CHECK (business_id = NULLIF(current_setting(''app.business_id'', true), '''')::uuid)',
      t);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'arrow_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON api_keys, webhooks TO arrow_app;
  END IF;
END $$;
