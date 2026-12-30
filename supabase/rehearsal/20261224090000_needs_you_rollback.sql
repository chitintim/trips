BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
-- GUARD (round 4), before anything is changed: round 4 redefines something this file puts back. It refuses while that later definition is in place; run the round-4
-- rollbacks first, newest first. Judged by the database itself, not by the record of applied files.
DO $guard$
BEGIN
  IF (SELECT md5(replace(p.prosrc, E'\r', '')) FROM pg_proc p WHERE p.oid = to_regprocedure('public.my_dashboard()')) = 'c3253b1694cdb3ad7df0586cecc6103c' THEN
    RAISE EXCEPTION 'NOT RUN, nothing was changed: 20261230130200_dashboard_creator_column is still applied on top of this one (public.my_dashboard). Run 20261230130200_dashboard_creator_column_rollback.sql first.';
  END IF;
  IF (SELECT md5(replace(p.prosrc, E'\r', '')) FROM pg_proc p WHERE p.oid = to_regprocedure('public.my_dashboard()')) = '8a488169a2f2981256a6a1a7be210f0b' THEN
    RAISE EXCEPTION 'NOT RUN, nothing was changed: 20261230130100_dashboard_live_answers is still applied on top of this one (public.my_dashboard). Run 20261230130100_dashboard_live_answers_rollback.sql first.';
  END IF;
END
$guard$;

-- ROLLBACK of 20261224090000_needs_you: my_dashboard() exactly as 20261223110000_trip_lifecycle defines it (md5 67412c9d721dedd3b51d931650559fb7). The helper my_pay_held(), which only the newer my_dashboard() calls, is dropped. No table,
-- index or other function changed. The front end works with either version (without "attention_items" a card says only "Needs you"). RE-RUNNABLE.

CREATE OR REPLACE FUNCTION public.my_dashboard()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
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
$$;
DROP FUNCTION IF EXISTS public.my_pay_held(uuid);
REVOKE ALL ON FUNCTION public.my_dashboard() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_dashboard() TO authenticated, service_role;
COMMENT ON FUNCTION public.my_dashboard() IS 'The dashboard in one call: every trip the caller can see with their own place, head counts and a simplified "needs you" number (not the full to-do engine). Runs with the caller''s rights.';

NOTIFY pgrst, 'reload schema';
COMMIT;
