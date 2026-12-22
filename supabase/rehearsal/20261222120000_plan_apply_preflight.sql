-- PRE-FLIGHT for 20261222120000_plan_apply.sql. READ-ONLY: paste into the Supabase SQL editor (or run with `supabase db query --remote=<ref> --read-only`); nothing is written.
-- Groups A and B say whether the migration can be applied; group C is information.

-- A. Nothing of this migration is there yet (all must be 0 before the apply; after it: columns 2, functions 4, index 1)
SELECT
  (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND ((table_name = 'ai_proposals' AND column_name = 'applied_keys') OR (table_name = 'bookings' AND column_name = 'end_date'))) AS a_columns,
  (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname IN ('claim_proposal_action', 'release_proposal_action', 'record_proposal_created', '_assert_proposal_editor')) AS a_functions,
  (SELECT count(*) FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'trip_timeline_events_source_option_uidx') AS a_index;

-- B. Decided options that already have MORE THAN ONE plan event (must be 0 rows: the unique index cannot be built otherwise, and the migration refuses).
--    Look at each pair on the plan, keep the right one, delete the other by hand. The migration never deletes anything.
SELECT e.source_option_id, count(*) AS events, array_agg(e.id ORDER BY e.created_at) AS event_ids, array_agg(e.event_date ORDER BY e.created_at) AS dates, min(e.title) AS title
FROM public.trip_timeline_events e
WHERE e.source_option_id IS NOT NULL
GROUP BY e.trip_id, e.source_option_id
HAVING count(*) > 1;

-- B2. Plan events that point at an option of ANOTHER trip (informational: left as they are; the migration only refuses new ones). Expected 0.
SELECT count(*) AS b2_cross_trip_events
FROM public.trip_timeline_events e JOIN public.options o ON o.id = e.source_option_id JOIN public.planning_sections s ON s.id = o.section_id
WHERE s.trip_id <> e.trip_id;

-- C. Information: how many proposals exist (applied_keys starts empty on all of them), and how many bookings could use a check-out date
SELECT
  (SELECT count(*) FROM public.ai_proposals) AS c_proposals,
  (SELECT count(*) FROM public.ai_proposals WHERE status = 'pending') AS c_pending_proposals,
  (SELECT count(*) FROM public.bookings WHERE status <> 'cancelled' AND booking_date IS NOT NULL) AS c_bookings_with_a_date;
