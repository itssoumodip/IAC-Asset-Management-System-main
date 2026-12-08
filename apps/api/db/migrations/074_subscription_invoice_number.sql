-- The invoice number of a subscription invoice, as the IT team typed it (optional; when empty the
-- page shows the number the invoice reader found in the file, if any).
-- (074, not 073: 073 is planned for the Finance dashboard's tables.)
ALTER TABLE subscription_invoices
  ADD COLUMN invoice_number text CHECK (invoice_number IS NULL OR length(btrim(invoice_number)) BETWEEN 1 AND 100);
