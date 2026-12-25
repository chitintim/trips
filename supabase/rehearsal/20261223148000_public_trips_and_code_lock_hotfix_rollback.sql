-- ROLLBACK of 20261223148000_public_trips_and_code_lock_hotfix.sql. It REOPENS BOTH HOLES (any signed-in account reads a public trip and writes notes on it;
-- anybody can lock a real invite code). Use only if the hotfix broke something that cannot be fixed forward. The functions are live's, verbatim.
-- Afterwards delete the row 20261223148000 from supabase_migrations.schema_migrations.
--
-- IT REFUSES, changing nothing, once the fourth batch is in: when 20261224090000 or any later migration is on record, or when my_dashboard() is no longer the
-- hotfix's own. It writes the OLDER my_dashboard(), so on top of the batch it would throw that release away and reopen both holes. Roll the later steps back
-- first (newest first, deleting each one's row), or fix forward. For the same reason it does not run a second time (there is nothing left to roll back).
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $guard$
DECLARE v_later text;
BEGIN
  IF to_regclass('supabase_migrations.schema_migrations') IS NOT NULL THEN
    EXECUTE 'SELECT string_agg(version, '', '' ORDER BY version) FROM supabase_migrations.schema_migrations WHERE version >= ''20261224090000''' INTO v_later;
  END IF;
  IF v_later IS NOT NULL THEN
    RAISE EXCEPTION 'hotfix rollback REFUSED: 20261224090000 or later is recorded as applied (%). Running it now would reopen the public-trip and invite-code holes. Nothing was changed.', v_later;
  END IF;
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = to_regprocedure('public.my_dashboard()')) IS DISTINCT FROM '0f5910a0af912c67720d0934f9aa6a18' THEN
    RAISE EXCEPTION 'hotfix rollback REFUSED: my_dashboard() is not the body this hotfix left, so something later has replaced it (or the hotfix is not applied). Nothing was changed.';
  END IF;
END
$guard$;

CREATE OR REPLACE FUNCTION public.can_view_trip(p_trip_id uuid, p_user_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT EXISTS (
    -- User is admin
    SELECT 1 FROM public.users WHERE id = p_user_id AND role = 'admin'
  ) OR EXISTS (
    -- User is trip creator
    SELECT 1 FROM public.trips WHERE id = p_trip_id AND created_by = p_user_id
  ) OR EXISTS (
    -- User is an active trip participant
    SELECT 1 FROM public.trip_participants WHERE trip_id = p_trip_id AND user_id = p_user_id AND active
  ) OR EXISTS (
    -- Trip is public (any authenticated user can view)
    SELECT 1 FROM public.trips WHERE id = p_trip_id AND is_public = true
  );
$function$;

ALTER POLICY "View trip participants" ON public.trip_participants
  USING (((SELECT users.role FROM public.users WHERE users.id = auth.uid()) = 'admin'::public.user_role) OR (user_id = auth.uid()) OR public.is_trip_participant(trip_id, auth.uid())
    OR ((SELECT trips.is_public FROM public.trips WHERE trips.id = trip_participants.trip_id) = true));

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
  )
  FROM public.trips t
  LEFT JOIN cnt c ON c.trip_id = t.id
  LEFT JOIN mine m ON m.trip_id = t.id
  LEFT JOIN attn ON attn.trip_id = t.id
  -- a trip I left is gone from my list even when I made it (the creator can still open the row); a site admin keeps seeing every trip
  WHERE NOT EXISTS (SELECT 1 FROM public.trip_participants x, me WHERE x.trip_id = t.id AND x.user_id = me.uid AND NOT x.active AND x.left_at IS NOT NULL AND NOT coalesce(public.is_admin(me.uid), false))
$function$;

DROP FUNCTION IF EXISTS public._public_trip_cards();

CREATE OR REPLACE FUNCTION public.invitation_code_locked_out(p_code text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT count(*) > 30
  FROM public.invitation_attempts
  WHERE upper(code_attempted) = upper(left(p_code, 64))
    AND success = false
    AND created_at > now() - interval '15 minutes';
$function$;
COMMENT ON FUNCTION public.invitation_code_locked_out(text) IS 'Global-per-code brute-force lockout for the anon invitation RPCs (> 30 failed attempts / 15 min). Per-IP was rejected because the pooler masks client IPs.';

CREATE OR REPLACE FUNCTION public.log_invitation_probe(p_code text, p_success boolean, p_source text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  INSERT INTO public.invitation_attempts (code_attempted, success, user_agent)
  VALUES (left(p_code, 64), p_success, left('[server:' || p_source || ']', 512));
EXCEPTION WHEN OTHERS THEN
  NULL;
END;
$function$;

DROP FUNCTION IF EXISTS public._request_ip();
GRANT EXECUTE ON FUNCTION public.log_invitation_attempt(text, boolean, text) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
