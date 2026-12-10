-- Plan lengths, reminder points and snooze for renewals and follow-ups.
-- Additive only: every existing row keeps working (no length, no reminder points, never snoozed).

ALTER TABLE renewals
  ADD COLUMN plan_length int CHECK (plan_length BETWEEN 1 AND 999),
  ADD COLUMN plan_unit text CHECK (plan_unit IN ('days', 'months')),
  -- Days before the due date to remind (positive) or after it (negative, -1 = one day after). Empty = no automatic reminders.
  ADD COLUMN remind_days int[] NOT NULL DEFAULT '{}',
  -- The points already sent, so none is sent twice.
  ADD COLUMN reminded_days int[] NOT NULL DEFAULT '{}',
  ADD COLUMN snoozed_until date,
  ADD CONSTRAINT renewals_plan_both_or_none CHECK ((plan_length IS NULL) = (plan_unit IS NULL));
