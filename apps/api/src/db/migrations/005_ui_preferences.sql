-- Front-end redesign (, 19): per-person dark mode and the "payment pending" notice.

-- Each person chooses Light, Dark or Automatic (follow the device). Saved to their login so it follows them across devices.
ALTER TABLE users ADD COLUMN theme text NOT NULL DEFAULT 'system' CHECK (theme IN ('light', 'dark', 'system'));

-- Set when a customer says they paid (UPI / bank) and we have not activated them yet; cleared on activation.
-- Shown as the blue "Payment pending" bar and badge. It does not change what the account may do.
ALTER TABLE businesses ADD COLUMN payment_pending_at timestamptz;
