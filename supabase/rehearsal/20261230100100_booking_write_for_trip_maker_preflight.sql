-- Read-only. Run before applying 20261230100100_booking_write_for_trip_maker.sql (after 20261230100000). Every column must be true.
SELECT
  to_regprocedure('public._can_manage_trip(uuid,uuid)') IS NOT NULL AND to_regprocedure('public._can_edit_plan(uuid,uuid)') IS NOT NULL AS rule_functions_applied,
  EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid = to_regprocedure('public.save_booking(jsonb,jsonb,jsonb,uuid,timestamptz,jsonb)')
          AND md5(replace(p.prosrc, E'\r', '')) IN ('0f955e9a835c4236a2139d5ca82fe5cf', '722dd50665ca581e341ea3ed5e4c3857')) AS save_booking_is_the_expected_one,
  (SELECT count(*) = 3 AND bool_and(policyname ~ '^(Organizers|Trip managers) can (create|update|delete) bookings$')
     FROM pg_policies WHERE schemaname = 'public' AND tablename = 'bookings' AND cmd <> 'SELECT') AS three_write_rules_as_expected,
  has_table_privilege('authenticated', 'public.bookings', 'INSERT') AND has_table_privilege('authenticated', 'public.bookings', 'UPDATE') AS signed_in_may_write;
