-- PRE-FLIGHT for 20261222140000_people_waitlist_invites.sql. READ-ONLY: paste into the Supabase SQL editor (or run with `supabase db query --remote=<ref> --read-only`); nothing is written.
-- Groups A to E say whether the migration can be applied and what it will change; each has a "Safe" line.

-- A. The API-surface migration (20261221090000) is applied: is_trip_organizer looks at "active" (Safe: a_organizer_checks_active = true), and the helper functions this migration calls exist (Safe: b_missing = 0)
SELECT
  pg_get_functiondef('public.is_trip_organizer(uuid,uuid)'::regprocedure) ~* 'active' AS a_organizer_checks_active,
  (SELECT count(*) FROM unnest(ARRAY['public.is_admin(uuid)', 'public.assert_can_manage_trip(uuid,uuid)', 'public.generate_invitation_code()', 'public.invitation_code_locked_out(text)',
    'public.log_invitation_probe(text,boolean,text)', 'public.guard_participant_self_update()', 'public.guard_participant_delete()', 'public.enforce_capacity_limit()', 'public.get_confirmed_count(uuid)']) s
    WHERE to_regprocedure(s) IS NULL) AS b_missing;

-- B. Nothing of this migration is there yet (Safe before the apply: all four are 0; after it they are 5, 1, 17 functions and 5 triggers)
SELECT
  (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND ((table_name = 'trip_participants' AND column_name IN ('waitlisted_at', 'waitlist_offer_lapsed_at'))
     OR (table_name = 'invitations' AND column_name IN ('multi_use', 'revoked_at', 'revoked_by')))) AS b_new_columns,
  (SELECT count(*) FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relname = 'invitation_redemptions') AS b_redemption_table,
  (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname IN ('_capacity_check', 'guard_participant_waitlist_columns', 'guard_last_organiser', 'guard_link_invitation_update', 'offer_waitlist_place',
     'withdraw_waitlist_offer', 'lapse_expired_waitlist_offers', 'next_waitlist_candidate', 'set_participant_role', 'list_addable_people', 'add_trip_participant', 'create_trip_invitation', 'revoke_invitation',
     'list_trip_invitations', 'join_trip_via_link', '_assert_active_manager', 'revoke_links_of_former_organiser')) AS b_new_functions,
  (SELECT count(*) FROM pg_trigger WHERE NOT tgisinternal AND tgname IN ('guard_last_organiser', 'guard_last_organiser_delete', 'guard_participant_waitlist_columns', 'guard_link_invitation_update', 'revoke_links_of_former_organiser')) AS b_new_triggers;

-- C. The capacity trigger is the one the migration replaces: one trigger, on INSERT and UPDATE OF confirmation_status (Safe: one row, and its definition does not yet mention "active")
SELECT t.tgname, pg_get_triggerdef(t.oid) AS definition
FROM pg_trigger t WHERE t.tgrelid = 'public.trip_participants'::regclass AND t.tgname = 'trigger_enforce_capacity' AND NOT t.tgisinternal;

-- D. People who will get a queue time from the backfill: everyone on a waitlist today (Informational: nobody is changed except these rows' new waitlisted_at; no other column)
SELECT t.name AS trip, count(*) AS waitlisted_people, count(*) FILTER (WHERE tp.active) AS still_on_the_trip
FROM public.trip_participants tp JOIN public.trips t ON t.id = tp.trip_id
WHERE tp.confirmation_status = 'waitlist'
GROUP BY t.id, t.name ORDER BY waitlisted_people DESC;

-- E. Trips that are over their places TODAY by the new rule (informational: nobody is moved by the migration; these trips simply stop letting anyone else in). Includes removed people that the old count wrongly included.
SELECT t.name AS trip, t.capacity_limit,
  count(*) FILTER (WHERE tp.confirmation_status = 'confirmed' AND tp.active) AS going_active,
  count(*) FILTER (WHERE tp.confirmation_status = 'confirmed' AND NOT tp.active) AS confirmed_but_removed
FROM public.trips t JOIN public.trip_participants tp ON tp.trip_id = t.id
WHERE t.confirmation_enabled AND t.capacity_limit IS NOT NULL AND t.capacity_limit > 0
GROUP BY t.id, t.name, t.capacity_limit
HAVING count(*) FILTER (WHERE tp.confirmation_status = 'confirmed' AND tp.active) > t.capacity_limit
    OR count(*) FILTER (WHERE tp.confirmation_status = 'confirmed' AND NOT tp.active) > 0;

-- F. Who could be locked out by the last-organiser rule: trips whose only active organiser is also the one most likely to be removed (informational: trips with no active organiser at all, which stay as they are)
SELECT t.name AS trip, count(*) FILTER (WHERE tp.role::text = 'organizer' AND tp.active) AS active_organisers
FROM public.trips t LEFT JOIN public.trip_participants tp ON tp.trip_id = t.id
GROUP BY t.id, t.name
HAVING count(*) FILTER (WHERE tp.role::text = 'organizer' AND tp.active) = 0;
