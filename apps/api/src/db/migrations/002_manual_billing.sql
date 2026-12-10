-- Phase 1 (no Razorpay yet): plans are paid by UPI / bank transfer and activated by hand
-- with `npm run activate`. paid_until is when that manual payment runs out.
-- Razorpay subscriptions (phase 2) leave it NULL and are managed by webhooks instead.
ALTER TABLE businesses ADD COLUMN paid_until timestamptz;
