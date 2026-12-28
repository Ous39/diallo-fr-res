-- Existing installations only. Back up first. This preserves the eight integer digits.
ALTER TABLE order_items ALTER COLUMN sales_method_factor TYPE numeric(14,6);
