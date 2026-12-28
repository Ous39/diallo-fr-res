-- Apply only to the dedicated Diallo & Frères database after a backup.
ALTER TABLE sales ADD COLUMN IF NOT EXISTS checkout_request_id text;
CREATE UNIQUE INDEX IF NOT EXISTS sales_checkout_request_id_idx ON sales(checkout_request_id);
ALTER TABLE sale_items ALTER COLUMN sales_method_factor TYPE numeric(14,6);
