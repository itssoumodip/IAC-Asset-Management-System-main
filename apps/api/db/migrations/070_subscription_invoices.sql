-- Subscription invoices: the IT team attaches each bill to its subscription; Finance approves it
-- or sends it back with a reason (the same chain as asset invoices). The file itself is stored
-- once in invoices (and read by the same invoice reader); this table links it and records the
-- decision. Rows are never deleted: a sent-back invoice stays as history.
CREATE TABLE subscription_invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subscription_id uuid NOT NULL REFERENCES subscriptions(id),
  invoice_id uuid NOT NULL REFERENCES invoices(id),
  amount numeric(14,2) CHECK (amount IS NULL OR amount >= 0),
  currency text NOT NULL DEFAULT 'INR' CHECK (currency ~ '^[A-Z]{3}$'),
  period_start date,
  period_end date CHECK (period_end IS NULL OR period_start IS NULL OR period_end >= period_start),
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','APPROVED','REJECTED')),
  decision_note text CHECK (decision_note IS NULL OR length(btrim(decision_note)) BETWEEN 1 AND 1000),
  decided_by uuid REFERENCES users(id),
  decided_at timestamptz,
  uploaded_by uuid NOT NULL REFERENCES users(id),
  uploaded_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1,
  UNIQUE (subscription_id, invoice_id)
);
CREATE INDEX subscription_invoices_queue ON subscription_invoices(status, uploaded_at);
CREATE INDEX subscription_invoices_subscription ON subscription_invoices(subscription_id, uploaded_at DESC);
