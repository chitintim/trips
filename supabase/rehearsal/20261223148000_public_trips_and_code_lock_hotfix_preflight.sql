-- Read-only pre-flight for 20261223148000_public_trips_and_code_lock_hotfix.sql. ONE statement, counts and flags only: no name, address, code or id is returned.
--
-- STATE. Before the first apply: roster_rule_is_public = true, clients_can_write_failures = true, card_function = false, and the four md5_ok = true.
--
-- HAS HOLE 1 (public trips) BEEN USED? A READ CANNOT BE COUNTED AFTER THE FACT: nothing records one. Only writes can be seen:
--   outsider_notes / outsider_reactions   on a public trip, by somebody with no row on it at all (the creator excluded)
--   outsider_carried                      a balance carried out of a public trip by somebody with no row on it
-- A trip that was public once and is private now is not counted.
-- HAS HOLE 2 (code lock) BEEN USED? The log is kept 7 days.
--   locked_now / locked_windows_7d        codes over the old limit of 30 failures, now / in any quarter hour of the last 7 days
--   client_written_failures               failures written through log_invitation_attempt, which the app never calls (the server marks its own "[server:")
SELECT
  (SELECT count(*) FROM public.trips WHERE is_public) AS public_trips,
  (SELECT count(*) FROM public.trips WHERE is_public AND start_date >= current_date) AS public_upcoming,
  (SELECT count(*) FROM public.trip_notes n JOIN public.trips t ON t.id = n.trip_id WHERE t.is_public AND n.user_id IS DISTINCT FROM t.created_by
     AND NOT EXISTS (SELECT 1 FROM public.trip_participants p WHERE p.trip_id = n.trip_id AND p.user_id = n.user_id)) AS outsider_notes,
  (SELECT count(*) FROM public.reactions r JOIN public.trips t ON t.id = r.trip_id WHERE t.is_public AND r.user_id IS DISTINCT FROM t.created_by
     AND NOT EXISTS (SELECT 1 FROM public.trip_participants p WHERE p.trip_id = r.trip_id AND p.user_id = r.user_id)) AS outsider_reactions,
  (SELECT count(*) FROM public.settlement_carryovers c JOIN public.trips t ON t.id = c.source_trip_id WHERE t.is_public AND c.created_by IS DISTINCT FROM t.created_by
     AND NOT EXISTS (SELECT 1 FROM public.trip_participants p WHERE p.trip_id = c.source_trip_id AND p.user_id = c.created_by)) AS outsider_carried,
  (SELECT count(*) FROM (SELECT upper(code_attempted) FROM public.invitation_attempts WHERE NOT success AND created_at > now() - interval '15 minutes' GROUP BY 1 HAVING count(*) > 30) x) AS locked_now,
  (SELECT count(*) FROM (SELECT upper(code_attempted) c, date_bin('15 minutes', created_at, timestamptz '2026-01-01') b FROM public.invitation_attempts WHERE NOT success GROUP BY 1, 2 HAVING count(*) > 30) x) AS locked_windows_7d,
  (SELECT count(*) FROM public.invitation_attempts WHERE NOT success) AS failures_logged,
  (SELECT count(*) FROM public.invitation_attempts WHERE NOT success AND coalesce(user_agent, '') NOT LIKE '[server:%') AS client_written_failures,
  (SELECT count(*) FROM public.invitation_attempts WHERE ip_address IS NOT NULL) AS failures_with_address,
  (SELECT count(*) FROM public.invitations WHERE (multi_use OR used_by IS NULL) AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > now())) AS live_codes,
  (SELECT min(length(code)) FROM public.invitations) AS shortest_code,
  EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'trip_participants' AND policyname = 'View trip participants' AND qual ~ 'is_public') AS roster_rule_is_public,
  has_function_privilege('anon', 'public.log_invitation_attempt(text,boolean,text)', 'EXECUTE') AS clients_can_write_failures,
  to_regprocedure('public._public_trip_cards()') IS NOT NULL AS card_function,
  (SELECT md5(prosrc) = 'c8a5ce71d06d0bcbe2e32861761b2558' FROM pg_proc WHERE oid = 'public.can_view_trip(uuid,uuid)'::regprocedure) AS md5_ok_can_view_trip,
  (SELECT md5(prosrc) = '67412c9d721dedd3b51d931650559fb7' FROM pg_proc WHERE oid = 'public.my_dashboard()'::regprocedure) AS md5_ok_my_dashboard,
  (SELECT md5(prosrc) = '00cd229f992e77b106e36ac1bb037a56' FROM pg_proc WHERE oid = 'public.invitation_code_locked_out(text)'::regprocedure) AS md5_ok_locked_out,
  (SELECT md5(prosrc) = 'ad153544e830ffceb703f2119beb67d0' FROM pg_proc WHERE oid = 'public.log_invitation_probe(text,boolean,text)'::regprocedure) AS md5_ok_log_probe;
