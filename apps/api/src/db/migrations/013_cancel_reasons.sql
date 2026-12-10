-- Why an appointment was cancelled or missed, and when its status last changed.
-- Additive only: every existing appointment keeps working (no reason given).

ALTER TABLE appointments
  ADD COLUMN status_reason text CHECK (status_reason IN ('feeling_better', 'cost', 'time_clash', 'going_elsewhere', 'we_cancelled', 'other')),
  ADD COLUMN status_changed_at timestamptz;
