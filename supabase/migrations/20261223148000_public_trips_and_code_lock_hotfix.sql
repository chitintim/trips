-- Security hotfix, two holes. Applies on top of 20261223147000; changes no data.
--
-- 1. PUBLIC TRIPS. "is_public" let ANY signed-in account read a trip's row, roster, bookings (references, amounts, notes), places, notes, activity and
--    to-dos, write a note on it, and carry a balance out of it. From here a public trip is, to somebody who is not on it, ONLY the card the dashboard
--    draws: id, name, location, start_date, end_date, status, time_zone, confirmation_enabled, confirmation_deadline, is_public, and two head
--    counts (going, participant_count), for trips that have not started yet. They read no table of it and write nothing. Members are unaffected.
--
-- 2. INVITE CODE LOCK. More than 30 failed tries AT A CODE in 15 minutes locked that code for everybody, and anybody (signed out) could make the
--    failures. From here the lock is on the CALLER: more than 30 failed tries in 15 minutes FROM ONE NETWORK ADDRESS (the address Cloudflare
--    reports; with no such header there is no lock, and the codes' 80 random bits are what stops guessing). log_invitation_attempt, which nothing
--    calls and which wrote "failures" on request, is closed to clients.
--    The invite-signup edge function has its own per-code bucket; that is a separate function deploy.
SET LOCAL lock_timeout = '5s';

-- only replace what this was written from
DO $pre$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('public.can_view_trip(uuid,uuid)', 'c8a5ce71d06d0bcbe2e32861761b2558', 'public-trips:20261223148000'),
    ('public.my_dashboard()', '67412c9d721dedd3b51d931650559fb7', 'public-trip-cards:20261223148000'),
    ('public.invitation_code_locked_out(text)', '00cd229f992e77b106e36ac1bb037a56', 'caller-lock:20261223148000'),
    ('public.log_invitation_probe(text,boolean,text)', 'ad153544e830ffceb703f2119beb67d0', 'caller-lock:20261223148000')
  ) AS x(f, m, marker)
  LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid = to_regprocedure(r.f) AND (md5(p.prosrc) = r.m OR position(r.marker IN p.prosrc) > 0)) THEN
      RAISE EXCEPTION 'public and code lock hotfix: % is not the version this was written from; inspect it before applying. Nothing was changed.', r.f;
    END IF;
  END LOOP;
END
$pre$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. public trips
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.can_view_trip(p_trip_id uuid, p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
  -- public-trips:20261223148000: "public" no longer opens a trip. See _public_trip_cards().
  SELECT EXISTS (
    -- User is admin
    SELECT 1 FROM public.users WHERE id = p_user_id AND role = 'admin'
  ) OR EXISTS (
    -- User is trip creator
    SELECT 1 FROM public.trips WHERE id = p_trip_id AND created_by = p_user_id
  ) OR EXISTS (
    -- User is an active trip participant
    SELECT 1 FROM public.trip_participants WHERE trip_id = p_trip_id AND user_id = p_user_id AND active
  );
$$;

-- The roster rule had its own "is public" branch. The site admin is asked through is_admin() (not by reading users here), so that the later users
-- column lockdown, which rewrites the rules that read users and knows the old text of this one, leaves it alone.
ALTER POLICY "View trip participants" ON public.trip_participants
  USING (public.is_admin((SELECT auth.uid())) OR user_id = auth.uid() OR public.is_trip_participant(trip_id, auth.uid()));

-- What the dashboard's "Other public trips" card shows, and nothing else. In my_dashboard()'s own element shape. Only the signed-in caller's own view:
-- it takes no argument.
CREATE OR REPLACE FUNCTION public._public_trip_cards()
RETURNS jsonb
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT coalesce(jsonb_agg(
      jsonb_build_object(
        'trip', jsonb_build_object('id', t.id, 'name', t.name, 'location', t.location, 'start_date', t.start_date, 'end_date', t.end_date, 'status', t.status,
          'time_zone', t.time_zone, 'confirmation_enabled', t.confirmation_enabled, 'confirmation_deadline', t.confirmation_deadline, 'is_public', true),
        'is_member', false, 'my_role', NULL, 'hidden', false,
        'going', c.going, 'invited', 0, 'participant_count', c.participant_count, 'capacity', NULL, 'attention', 0
      ) ORDER BY t.start_date DESC, t.id), '[]'::jsonb)
  FROM public.trips t
  CROSS JOIN LATERAL (
    SELECT count(*)::int AS participant_count, (count(*) FILTER (WHERE tp.confirmation_status::text = 'confirmed'))::int AS going
    FROM public.trip_participants tp WHERE tp.trip_id = t.id AND tp.active
  ) c
  WHERE t.is_public
    AND public.is_active_user()
    AND t.start_date >= (now() AT TIME ZONE coalesce(t.time_zone, 'Europe/London'))::date
    AND NOT public.can_view_trip(t.id, auth.uid())
    AND NOT EXISTS (SELECT 1 FROM public.trip_participants x WHERE x.trip_id = t.id AND x.user_id = auth.uid() AND NOT x.active AND x.left_at IS NOT NULL)
$$;
REVOKE ALL ON FUNCTION public._public_trip_cards() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._public_trip_cards() TO authenticated, service_role;

-- my_dashboard() as 20261223110000 left it, plus the cards: its own reads now see only the trips the caller is on.
CREATE OR REPLACE FUNCTION public.my_dashboard()
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH me AS (
    SELECT auth.uid() AS uid
  ),
  vis AS (
    SELECT t.id, (now() AT TIME ZONE coalesce(t.time_zone, 'Europe/London'))::date AS today
    FROM public.trips t
  ),
  cnt AS (
    SELECT tp.trip_id,
           count(*)::int AS participant_count,
           (count(*) FILTER (WHERE tp.confirmation_status::text = 'confirmed'))::int AS going,
           (count(*) FILTER (WHERE tp.confirmation_status::text = 'pending'))::int AS invited
    FROM public.trip_participants tp
    JOIN vis ON vis.id = tp.trip_id
    WHERE tp.active
    GROUP BY tp.trip_id
  ),
  mine AS (
    SELECT tp.trip_id, tp.role::text AS role, tp.confirmation_status::text AS cs, tp.hidden_at
    FROM public.trip_participants tp
    JOIN me ON tp.user_id = me.uid
    WHERE tp.active
  ),
  a_rsvp AS (
    SELECT t.id AS trip_id, 1 AS n
    FROM public.trips t
    JOIN mine m ON m.trip_id = t.id
    WHERE t.archived_at IS NULL
      AND t.confirmation_enabled IS TRUE
      AND (m.cs = 'pending' OR (m.cs = 'interested' AND t.confirmation_deadline IS NOT NULL))
      AND t.status::text NOT IN ('booked_awaiting_departure', 'trip_ongoing', 'trip_completed')
  ),
  b_questions AS (
    SELECT s.trip_id, count(*)::int AS n
    FROM public.planning_sections s
    JOIN public.trips t ON t.id = s.trip_id
    JOIN mine m ON m.trip_id = s.trip_id
    CROSS JOIN me
    WHERE t.archived_at IS NULL
      AND coalesce(s.metadata ->> 'ideas_bucket', '') <> 'true'
      AND s.status::text <> 'completed'
      AND t.status::text <> 'trip_completed'
      AND coalesce(m.cs, '') NOT IN ('declined', 'cancelled')
      AND (s.vote_deadline IS NULL OR s.vote_deadline > now())
      AND EXISTS (SELECT 1 FROM public.options o WHERE o.section_id = s.id AND o.status::text <> 'cancelled')
      AND (coalesce(s.metadata ->> 'decision_shape', 'vote') = 'personal'
           OR NOT EXISTS (SELECT 1 FROM public.options o WHERE o.section_id = s.id AND o.status::text = 'booked'))
      AND NOT EXISTS (SELECT 1 FROM public.options o JOIN public.selections x ON x.option_id = o.id WHERE o.section_id = s.id AND x.user_id = me.uid)
      AND NOT EXISTS (SELECT 1 FROM public.options o JOIN public.option_votes v ON v.option_id = o.id WHERE o.section_id = s.id AND v.user_id = me.uid)
      AND NOT EXISTS (SELECT 1 FROM public.question_passes qp WHERE qp.section_id = s.id AND qp.user_id = me.uid)
    GROUP BY s.trip_id
  ),
  c_payments AS (
    SELECT st.trip_id, count(*)::int AS n
    FROM public.settlements st
    JOIN public.trips t ON t.id = st.trip_id AND t.settlement_snapshot IS NOT NULL
    JOIN mine m ON m.trip_id = st.trip_id
    CROSS JOIN me
    WHERE (st.from_user_id = me.uid AND st.status = 'suggested' AND t.archived_at IS NULL)
       OR (st.to_user_id = me.uid AND st.status = 'marked_paid')
    GROUP BY st.trip_id
  ),
  d_receipts AS (
    SELECT e.trip_id, count(*)::int AS n
    FROM public.expenses e
    JOIN mine m ON m.trip_id = e.trip_id
    JOIN public.trips t ON t.id = e.trip_id AND t.archived_at IS NULL
    CROSS JOIN me
    WHERE e.ai_parsed IS TRUE
      AND e.status IS NOT NULL
      AND e.status::text <> 'allocated'
      AND e.claims_sent_at IS NOT NULL
      AND e.claims_closed_at IS NULL
      AND (e.claim_deadline IS NULL OR e.claim_deadline > now())
      AND e.paid_by <> me.uid
      AND (e.participant_ids IS NULL OR cardinality(e.participant_ids) = 0 OR me.uid = ANY (e.participant_ids))
      AND NOT EXISTS (SELECT 1 FROM public.expense_item_claims c WHERE c.expense_id = e.id AND c.user_id = me.uid)
      AND NOT EXISTS (SELECT 1 FROM public.expense_claim_responses r WHERE r.expense_id = e.id AND r.user_id = me.uid)
    GROUP BY e.trip_id
  ),
  e_todos AS (
    SELECT a.trip_id, count(*)::int AS n
    FROM public.trip_actions a
    JOIN public.trips t ON t.id = a.trip_id
    JOIN vis ON vis.id = a.trip_id
    JOIN mine m ON m.trip_id = a.trip_id
    CROSS JOIN me
    WHERE t.archived_at IS NULL
      AND a.assigned_to = me.uid
      AND a.completed_at IS NULL
      AND CASE WHEN a.deadline_kind = 'before_trip' THEN t.start_date < vis.today ELSE a.due_date < vis.today END
    GROUP BY a.trip_id
  ),
  attn AS (
    SELECT trip_id, sum(n)::int AS n
    FROM (
      SELECT trip_id, n FROM a_rsvp
      UNION ALL SELECT trip_id, n FROM b_questions
      UNION ALL SELECT trip_id, n FROM c_payments
      UNION ALL SELECT trip_id, n FROM d_receipts
      UNION ALL SELECT trip_id, n FROM e_todos
    ) u
    GROUP BY trip_id
  )
  SELECT coalesce(
    jsonb_agg(
      jsonb_build_object(
        'trip', to_jsonb(t),
        'is_member', (m.trip_id IS NOT NULL),
        'my_role', m.role,
        'hidden', (m.hidden_at IS NOT NULL),
        'going', coalesce(c.going, 0),
        'invited', coalesce(c.invited, 0),
        'participant_count', coalesce(c.participant_count, 0),
        'capacity', t.capacity_limit,
        'attention', CASE WHEN m.trip_id IS NULL OR m.hidden_at IS NOT NULL THEN 0 ELSE coalesce(attn.n, 0) END
      )
      ORDER BY t.start_date DESC, t.id
    ),
    '[]'::jsonb
  ) || public._public_trip_cards()   -- public-trip-cards:20261223148000 (public trips I am not on: the card only)
  FROM public.trips t
  LEFT JOIN cnt c ON c.trip_id = t.id
  LEFT JOIN mine m ON m.trip_id = t.id
  LEFT JOIN attn ON attn.trip_id = t.id
  -- a trip I left is gone from my list even when I made it (the creator can still open the row); a site admin keeps seeing every trip
  WHERE NOT EXISTS (SELECT 1 FROM public.trip_participants x, me WHERE x.trip_id = t.id AND x.user_id = me.uid AND NOT x.active AND x.left_at IS NOT NULL AND NOT coalesce(public.is_admin(me.uid), false))
$function$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. the invite code lock is on the caller, not on the code
-- ---------------------------------------------------------------------------------------------------------------------
-- The caller's network address as the edge in front of the API reports it. Only cf-connecting-ip, which that edge sets itself: a header the caller can
-- write (x-forwarded-for) would let a stranger lock somebody else's address. NULL for the service role (its address is one shared server).
CREATE OR REPLACE FUNCTION public._request_ip()
RETURNS inet
LANGUAGE plpgsql
STABLE
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.role() = 'service_role' THEN
    RETURN NULL;
  END IF;
  RETURN nullif(btrim(nullif(current_setting('request.headers', true), '')::json ->> 'cf-connecting-ip'), '')::inet;
EXCEPTION WHEN OTHERS THEN
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION public._request_ip() FROM PUBLIC, anon, authenticated;

-- Same name and signature, so every caller (preview, validate, both join functions, invite-signup) follows. The code is no longer looked at.
CREATE OR REPLACE FUNCTION public.invitation_code_locked_out(p_code text)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
  -- caller-lock:20261223148000
  SELECT count(*) > 30
  FROM public.invitation_attempts
  WHERE ip_address = public._request_ip()
    AND success = false
    AND created_at > now() - interval '15 minutes';
$$;
COMMENT ON FUNCTION public.invitation_code_locked_out(text) IS 'True when THIS CALLER (network address) has more than 30 failed code lookups in 15 minutes. The argument is ignored: a lock on a code let a stranger disable it.';

CREATE OR REPLACE FUNCTION public.log_invitation_probe(p_code text, p_success boolean, p_source text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  -- caller-lock:20261223148000 (purge_old_logs removes these rows after 7 days)
  INSERT INTO public.invitation_attempts (code_attempted, success, user_agent, ip_address)
  VALUES (left(p_code, 64), p_success, left('[server:' || p_source || ']', 512), public._request_ip());
EXCEPTION WHEN OTHERS THEN
  NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.log_invitation_attempt(text, boolean, text) FROM PUBLIC, anon, authenticated;

DO $post$
BEGIN
  IF has_function_privilege('anon', 'public.log_invitation_attempt(text,boolean,text)', 'EXECUTE') OR has_function_privilege('authenticated', 'public.log_invitation_attempt(text,boolean,text)', 'EXECUTE')
     OR has_function_privilege('anon', 'public._public_trip_cards()', 'EXECUTE') OR has_function_privilege('authenticated', 'public._request_ip()', 'EXECUTE') THEN
    RAISE EXCEPTION 'public and code lock hotfix: a client role can still execute a function it must not';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND coalesce(qual, '') || coalesce(with_check, '') ~ 'is_public') THEN
    RAISE EXCEPTION 'public and code lock hotfix: a row rule still reads is_public';
  END IF;
END
$post$;

NOTIFY pgrst, 'reload schema';
