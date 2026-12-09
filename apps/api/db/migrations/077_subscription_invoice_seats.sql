-- Optionally identify the assigned seat covered by an individual subscription invoice.
-- NULL preserves existing invoices and invoices billed for the whole subscription.
ALTER TABLE subscription_invoices
  ADD COLUMN seat_assignment_id uuid REFERENCES subscription_assignments(id) ON DELETE RESTRICT;

CREATE INDEX subscription_invoices_seat
  ON subscription_invoices(seat_assignment_id)
  WHERE seat_assignment_id IS NOT NULL;
