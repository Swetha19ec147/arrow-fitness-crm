-- Online booking and leads (27 Oct 2026): a public booking page per business, booking requests,
-- and the pop-up reminder that shows what is new since each person last looked.

-- The address of the business's public page, e.g. /b/sri-sai-clinic. Stays the same when the business is renamed.
ALTER TABLE businesses ADD COLUMN booking_slug text;
ALTER TABLE businesses ADD COLUMN booking_enabled boolean NOT NULL DEFAULT true;
-- A short note shown on the page, e.g. "Open Mon–Sat, 9 am – 7 pm".
ALTER TABLE businesses ADD COLUMN booking_note text CHECK (char_length(booking_note) <= 300);

-- Existing businesses get a page address from their name plus 4 characters of their id, so it is unique.
UPDATE businesses
   -- A name with no English letters or digits (e.g. written in Tamil) becomes "business-xxxx".
   SET booking_slug = COALESCE(NULLIF(trim(BOTH '-' FROM left(regexp_replace(lower(name), '[^a-z0-9]+', '-', 'g'), 40)), ''), 'business')
                      || '-' || substr(id::text, 1, 4)
 WHERE booking_slug IS NULL;
ALTER TABLE businesses ALTER COLUMN booking_slug SET NOT NULL;
-- Sign-up sets a readable one; anything else that creates a business (tests, scripts) still gets a valid, unique one.
ALTER TABLE businesses ALTER COLUMN booking_slug SET DEFAULT 'business-' || substr(md5(random()::text || clock_timestamp()::text), 1, 8);
ALTER TABLE businesses ADD CONSTRAINT businesses_booking_slug_key UNIQUE (booking_slug);
ALTER TABLE businesses ADD CONSTRAINT businesses_booking_slug_format CHECK (booking_slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length(booking_slug) BETWEEN 3 AND 60);

-- A time asked for on the booking page waits as 'requested' until staff confirm (booked) or decline (cancelled).
ALTER TABLE appointments DROP CONSTRAINT appointments_status_check;
ALTER TABLE appointments ADD CONSTRAINT appointments_status_check
  CHECK (status IN ('requested', 'booked', 'done', 'no_show', 'cancelled'));

-- When each person last closed the pop-up reminder; new enquiries after this are shown as new.
ALTER TABLE users ADD COLUMN alerts_seen_at timestamptz NOT NULL DEFAULT now();

-- "Leads by source this month" on the dashboard.
CREATE INDEX contacts_source_created_idx ON contacts (business_id, created_at) WHERE deleted_at IS NULL;
