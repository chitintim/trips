-- PRE-FLIGHT of 20261224090000_needs_you (read only; run before applying). Expected before the release:
--   a: version = 'from 20261223110000' (after it: 'already applied'; anything else: stop and inspect)
--   b: no rows (every column the function reads is there)
--   c: invoker, stable, anon_may_call = false
SELECT 'a' AS check, CASE WHEN p.prosrc LIKE '%needs-you:20261224090000%' THEN 'already applied' WHEN md5(p.prosrc) IN ('67412c9d721dedd3b51d931650559fb7', '0f5910a0af912c67720d0934f9aa6a18') THEN 'from 20261223110000' ELSE 'UNEXPECTED ' || md5(p.prosrc) END AS version
FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'my_dashboard';

SELECT x.t || '.' || x.c AS b_missing_column
FROM (VALUES ('trips', 'archived_at'), ('trip_participants', 'hidden_at'), ('trip_participants', 'left_at'), ('trip_participants', 'waitlist_offer_expires_at'), ('settlements', 'receipt_disputed_at'),
             ('question_passes', 'kind'), ('trip_actions', 'who_mode'), ('trip_action_completions', 'action_id'), ('expense_item_claims', 'leftover_quantity'), ('expense_line_items', 'shared_by_all')) AS x(t, c)
WHERE NOT EXISTS (SELECT 1 FROM information_schema.columns k WHERE k.table_schema = 'public' AND k.table_name = x.t AND k.column_name = x.c);

SELECT NOT p.prosecdef AS c_invoker, p.provolatile = 's' AS c_stable, has_function_privilege('anon', p.oid, 'EXECUTE') AS c_anon_may_call
FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'my_dashboard';
