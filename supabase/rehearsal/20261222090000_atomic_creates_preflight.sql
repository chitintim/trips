-- PRE-FLIGHT for 20261222090000_atomic_creates.sql. READ-ONLY: paste into the Supabase SQL editor (or run with `supabase db query --remote=<ref> --read-only`); nothing is written.
-- Groups A to D say whether the migration can be applied; group E is a worksheet. Apply order on live: the five wave-1 migrations first (api surface, AI budget, time zones, save expense, ledger), then this one.

-- A. Nothing of this migration is there yet (must be 0 before the apply; 6 afterwards)
SELECT count(*) AS a_new_functions
FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname IN ('redeem_invitation', 'create_trip_v2', 'save_booking', 'save_question', 'put_on_plan', '_can_manage_trip');

-- B. What the migration builds on is there (every number must be 1, and b_missing_columns must be 0)
SELECT
  (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'save_expense') AS b_save_expense,
  (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'is_trip_organizer') AS b_is_trip_organizer,
  (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = '_is_valid_time_zone') AS b_time_zone_check,
  (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'invitation_code_locked_out') AS b_invitation_lockout,
  (SELECT count(*) FROM (VALUES ('trips', 'time_zone'), ('trips', 'chase_settings'), ('bookings', 'expense_id'), ('bookings', 'timeline_event_id'), ('bookings', 'updated_at'), ('expenses', 'booking_id'),
      ('planning_sections', 'updated_at'), ('options', 'updated_at'), ('trip_timeline_events', 'source_option_id'), ('invitations', 'max_uses'), ('invitations', 'current_uses')) AS x(t, c)
    WHERE NOT EXISTS (SELECT 1 FROM information_schema.columns k WHERE k.table_schema = 'public' AND k.table_name = x.t AND k.column_name = x.c)) AS b_missing_columns;

-- C. The old functions that old browser tabs still call stay as they are (all three must be 1; the migration touches none of them)
SELECT
  (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'mark_invitation_used') AS c_mark_invitation_used,
  (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'assign_user_to_trip') AS c_assign_user_to_trip,
  (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'create_trip_with_participant') AS c_create_trip_with_participant;

-- D. Data the new rules would treat differently from today (all four are information, none blocks the apply)
SELECT
  (SELECT count(*) FROM public.invitations WHERE used_by IS NULL AND current_uses >= coalesce(max_uses, 1) AND current_uses > 0) AS d_spent_but_unused_codes,        -- redeem_invitation refuses these; old validate said "valid"
  (SELECT count(*) FROM public.invitations WHERE used_by IS NULL AND (expires_at IS NULL OR expires_at > now())) AS d_codes_still_open,
  (SELECT count(*) FROM (SELECT source_option_id FROM public.trip_timeline_events WHERE source_option_id IS NOT NULL GROUP BY source_option_id HAVING count(*) > 1) d) AS d_options_on_the_plan_twice,   -- the double "Put it on the plan" of LIVE-UX-01; put_on_plan returns the OLDEST entry for these
  (SELECT count(*) FROM public.bookings WHERE char_length(title) > 200) AS d_long_booking_titles;

-- E. WORKSHEET (not a check): the options that are on the plan more than once, with their entries, so the duplicates can be removed by hand (the migration removes nothing).
SELECT t.source_option_id, t.id AS plan_entry, t.title, t.event_date, t.created_at
FROM public.trip_timeline_events t
WHERE t.source_option_id IN (SELECT source_option_id FROM public.trip_timeline_events WHERE source_option_id IS NOT NULL GROUP BY source_option_id HAVING count(*) > 1)
ORDER BY t.source_option_id, t.created_at;
