-- Read-only. Run before applying 20261230100300_money_decimals_refused.sql. Every column must be true.
SELECT
  to_regprocedure('public.currency_exponent(text)') IS NOT NULL AS currency_rule_applied,
  (SELECT count(*) = 3 FROM information_schema.columns WHERE table_schema = 'public' AND data_type = 'numeric'
     AND (table_name, column_name) IN (('bookings', 'amount'), ('options', 'price'), ('trips', 'estimated_accommodation_cost'))) AS three_amount_columns,
  NOT EXISTS (SELECT 1 FROM pg_depend d JOIN pg_rewrite w ON w.oid = d.objid JOIN pg_attribute a ON a.attrelid = d.refobjid AND a.attnum = d.refobjsubid
     WHERE d.classid = 'pg_rewrite'::regclass AND (a.attrelid::regclass::text, a.attname) IN (('bookings', 'amount'), ('options', 'price'), ('trips', 'estimated_accommodation_cost'))) AS no_view_holds_a_column;
