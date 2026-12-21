-- PRE-FLIGHT for 20261222130000_dashboard_rpc.sql. READ-ONLY: paste into the Supabase SQL editor (or run with `supabase db query --remote=<ref> --read-only`); nothing is written.
-- Each group has a "Safe" line saying what result means it is fine to apply.

-- A. The function: absent (a = 0) before the apply, present once (a = 1) after. Safe: a is 0 or 1, and b (any function of that name with another signature) is 0.
SELECT
  (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'my_dashboard' AND pg_get_function_identity_arguments(oid) = '') AS a_my_dashboard,
  (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'my_dashboard' AND pg_get_function_identity_arguments(oid) <> '') AS b_other_signature;

-- B. The columns the function reads (must be 0 missing). Safe: missing = 0. If it lists anything, an earlier migration is not applied (trips.time_zone comes from 20261221110000).
SELECT x.t AS table_name, x.c AS missing_column
FROM (VALUES
  ('trips', 'status'), ('trips', 'capacity_limit'), ('trips', 'confirmation_enabled'), ('trips', 'confirmation_deadline'), ('trips', 'time_zone'), ('trips', 'settlement_snapshot'),
  ('planning_sections', 'vote_deadline'), ('planning_sections', 'metadata'), ('expenses', 'claims_sent_at'), ('expenses', 'claims_closed_at'), ('expenses', 'claim_deadline'),
  ('expenses', 'participant_ids'), ('trip_actions', 'due_date'), ('trip_actions', 'deadline_kind'), ('trip_actions', 'assigned_to')
) AS x(t, c)
WHERE NOT EXISTS (SELECT 1 FROM information_schema.columns k WHERE k.table_schema = 'public' AND k.table_name = x.t AND k.column_name = x.c);

-- C. The tables it reads exist (must be 0 missing). Safe: no rows.
SELECT t AS missing_table
FROM unnest(ARRAY['question_passes', 'expense_claim_responses', 'selections', 'option_votes', 'options', 'planning_sections', 'trip_actions']) AS t
WHERE to_regclass('public.' || t) IS NULL;

-- D. The two indexes (separate script, run one statement at a time): which exist, and whether each is valid. Safe either way; an INVALID one must be dropped and rebuilt (see that script).
SELECT x.n AS index_name, (c.oid IS NOT NULL) AS exists, i.indisvalid
FROM (VALUES ('idx_notifications_user_id'), ('idx_trip_chat_messages_user_id')) AS x(n)
LEFT JOIN pg_class c ON c.relname = x.n AND c.relnamespace = 'public'::regnamespace
LEFT JOIN pg_index i ON i.indexrelid = c.oid
ORDER BY x.n;

-- E. Table sizes (information only: how long the index builds take; both are small today). Safe: any numbers.
SELECT (SELECT count(*) FROM public.notifications) AS notifications_rows, (SELECT count(*) FROM public.trip_chat_messages) AS trip_chat_messages_rows;
