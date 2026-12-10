-- Data retention and consent (, gaps G1–G3 and G6).

-- G1: the owner asked to delete the whole account; it is erased after a grace period unless cancelled.
ALTER TABLE businesses ADD COLUMN deletion_requested_at timestamptz;

-- G3: when a Razorpay plan was cancelled or expired (trial and manual plans already have an end date).
ALTER TABLE businesses ADD COLUMN plan_ended_at timestamptz;

-- G3: which erasure date the owner was warned about, and how far the warnings got (1 = first, 2 = 48 hours).
-- If the account is renewed the erasure date moves, so old warnings no longer count.
ALTER TABLE businesses ADD COLUMN retention_warned_for timestamptz;
ALTER TABLE businesses ADD COLUMN retention_warning_stage smallint NOT NULL DEFAULT 0;
-- When the last warning went out: erasure never happens less than 48 hours after it, even if the email was late.
ALTER TABLE businesses ADD COLUMN retention_final_warning_at timestamptz;

-- G6: which version of the Terms / Privacy Policy / Data Processing Agreement each person agreed to, and when.
ALTER TABLE users ADD COLUMN terms_version text;
ALTER TABLE users ADD COLUMN terms_accepted_at timestamptz;

-- G2: purge job looks up contacts deleted long ago.
CREATE INDEX contacts_deleted_at_idx ON contacts (deleted_at) WHERE deleted_at IS NOT NULL;

-- A record that an account was erased, without any personal data, kept as evidence for one year.
CREATE TABLE erased_businesses (
  business_id uuid PRIMARY KEY,
  erased_at timestamptz NOT NULL DEFAULT now(),
  reason text NOT NULL CHECK (reason IN ('owner_request', 'lapsed')),
  users_count int NOT NULL,
  contacts_count int NOT NULL,
  files_count int NOT NULL
);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'arrow_app') THEN
    REVOKE ALL ON erased_businesses FROM arrow_app;
  END IF;
END $$;
