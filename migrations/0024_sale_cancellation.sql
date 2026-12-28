-- Keep the invoice, item history, request ID and original amounts for audit.
ALTER TABLE sales ADD COLUMN IF NOT EXISTS cancelled_at timestamp;
