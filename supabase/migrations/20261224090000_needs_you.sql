SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- "Needs you" that agrees with the trip (P13).
--
-- WHAT THIS CHANGES, IN PLAIN WORDS
--   my_dashboard() keeps every field it had. Each element gains "attention_items": an array of { "kind", "n" }, only kinds with n > 0, always in this order:
--     offer, reply, confirm_payment, respond_payment, pay, questions, receipts, todos, offer_place
--   and "attention" is the sum of the n, so a client that reads only the number keeps working.
--   The rules now follow the app's to-do engine (src/lib/todos/computeTodos.ts) and what the app holds back until somebody has said they are coming
--   (src/lib/todos/heldTodos.ts). supabase/tests/contract/cases/needsYou.ts compares the two trip by trip and lists every difference left on purpose.
--
--   offer            I am on the waitlist, a place offered to me has not run out.
--   reply            replies are on and I have not answered (no reply, not sure with a reply-by date, or a condition whose date has come). Not when the trip is full,
--                    not once bookings have started, never while I am on the waitlist.
--   confirm_payment  a payment marked as paid to me, not flagged as not arrived; payments that look like the same one count once. Any trip, frozen or not, archived too.
--   respond_payment  a payment I marked as sent that the receiver says has not arrived. Frozen or not, finished and declined trips too; never an archived one.
--   pay              a payment I still have to make, on a frozen trip.
--   questions        open questions I have not answered (a passed answer-by date still counts). Held back while I have not replied and the trip has not started.
--   receipts         receipts sent to the table, claims not closed, balances not frozen, that I am on and have not replied to.
--   todos            overdue to-dos: mine, or for everyone and not ticked by me. Held back while I have not replied (all of them), and while I am on the waitlist or
--                    not sure (those for everyone), until the trip starts.
--   offer_place      I organise the trip, replies are on, fewer are going than the trip holds, somebody is waiting and nobody holds a live offer.
--   An archived trip asks only for confirm_payment. A finished trip, and a person who is not going, are asked only about money (confirm_payment, respond_payment, pay, receipts).
--   A trip I hid, or am not on, asks nothing.
--
-- STILL DELIBERATELY NOT COUNTED (the trip's own to-do list has them): "Settle up: you owe" on a finished frozen trip with no payment row (needs the ledger), the payer's own receipt chores, old claim links never sent to the table, travel details, and the organiser's other jobs.
--
-- REPLACES my_dashboard() as defined by 20261223110000_trip_lifecycle (md5 of its body: 67412c9d721dedd3b51d931650559fb7). It stays SECURITY INVOKER and STABLE:
-- row security decides what it reads, and it reads nothing the caller could not read directly. A deleted account's left-over sign-in gets an empty list. No table changes, no new function, no new index.
-- BACKWARD COMPATIBLE: the deployed front end ignores the new field. DEPENDS ON: the 20261222 and 20261223 migrations up to 150000; NOT on the money lockdown.
-- ROLLBACK: supabase/rehearsal/20261224090000_needs_you_rollback.sql. RE-RUNNABLE. Safe to paste inside begin; ... commit;.

DO $$
DECLARE
  v_missing text;
  v_md5 text;
BEGIN
  IF to_regprocedure('public.my_dashboard()') IS NULL THEN
    RAISE EXCEPTION 'needs-you migration: my_dashboard() is missing; apply 20261222130000 and 20261223110000 first';
  END IF;
  IF to_regprocedure('public.is_active_user()') IS NULL THEN
    RAISE EXCEPTION 'needs-you migration: is_active_user() is missing; apply 20261223120000 first';
  END IF;
  SELECT md5(p.prosrc) INTO v_md5 FROM pg_proc p WHERE p.oid = 'public.my_dashboard()'::regprocedure;
  -- the body of 20261223110000, or this migration's own (a second run)
  IF v_md5 NOT IN ('67412c9d721dedd3b51d931650559fb7', '0f5910a0af912c67720d0934f9aa6a18') AND NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid = 'public.my_dashboard()'::regprocedure AND p.prosrc LIKE '%needs-you:20261224090000%') THEN
    RAISE EXCEPTION 'needs-you migration: my_dashboard() is not the version this was written from (md5 %); inspect it before applying', v_md5;
  END IF;

  SELECT string_agg(x.t || '.' || x.c, ', ' ORDER BY x.t, x.c) INTO v_missing
  FROM (VALUES
    ('trips', 'archived_at'), ('trips', 'end_date'), ('trips', 'created_by'), ('trip_participants', 'hidden_at'), ('trip_participants', 'left_at'),
    ('trip_participants', 'waitlist_offer_expires_at'), ('trip_participants', 'conditional_type'), ('trip_participants', 'conditional_date'),
    ('settlements', 'receipt_disputed_at'), ('question_passes', 'kind'), ('trip_actions', 'who_mode'), ('trip_actions', 'section_id'),
    ('trip_action_completions', 'action_id'), ('trip_action_completions', 'user_id'),
    ('expense_item_claims', 'quantity_claimed'), ('expense_item_claims', 'leftover_quantity'), ('expense_item_claims', 'line_item_id'), ('expense_line_items', 'shared_by_all')
  ) AS x(t, c)
  WHERE NOT EXISTS (SELECT 1 FROM information_schema.columns k WHERE k.table_schema = 'public' AND k.table_name = x.t AND k.column_name = x.c);
  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'needs-you migration: these columns are missing (%); the earlier migrations must be applied first', v_missing;
  END IF;
END
$$;

-- Am I asked to pay on this trip, or do I owe only through money not yet confirmed (heldPayers, src/lib/money/position.ts)? About the signed-in person only.
-- True = held: below zero now, and not below zero with the waiting payments made TO me (money somebody says they sent me, which I have not confirmed) left out;
-- my own sent payments still count. The position rule (_trip_position_minor) arrives with 20261224140000; until it is applied this answers false and the badge is
-- as before. False at once for somebody with no place on the trip, so nothing is worked out for an id a stranger picked.
CREATE OR REPLACE FUNCTION public.my_pay_held(p_trip_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_now numeric;
  v_before numeric;
BEGIN
  IF v_uid IS NULL OR to_regprocedure('public._trip_position_minor(uuid,uuid)') IS NULL
     OR NOT EXISTS (SELECT 1 FROM public.trip_participants tp WHERE tp.trip_id = p_trip_id AND tp.user_id = v_uid) THEN
    RETURN false;
  END IF;
  SELECT coalesce(sum(p.minor), 0) INTO v_now FROM public._trip_position_minor(p_trip_id) p WHERE p.user_id = v_uid;
  IF v_now >= 0 THEN
    RETURN false;
  END IF;
  SELECT coalesce(sum(p.minor), 0) INTO v_before FROM public._trip_position_minor(p_trip_id, v_uid) p WHERE p.user_id = v_uid;
  RETURN v_before >= 0;
END
$$;
REVOKE ALL ON FUNCTION public.my_pay_held(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_pay_held(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.my_dashboard()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  -- needs-you:20261224090000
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
           (count(*) FILTER (WHERE tp.confirmation_status::text = 'pending'))::int AS invited,
           (count(*) FILTER (WHERE tp.confirmation_status::text = 'waitlist'))::int AS waitlisted,
           coalesce(bool_or(tp.confirmation_status::text = 'waitlist' AND tp.waitlist_offer_expires_at > now()), false) AS live_offer
    FROM public.trip_participants tp
    JOIN vis ON vis.id = tp.trip_id
    WHERE tp.active
    GROUP BY tp.trip_id
  ),
  mine AS (
    SELECT tp.trip_id, tp.role::text AS role, tp.confirmation_status::text AS cs, tp.hidden_at,
           tp.conditional_type::text AS conditional_type, tp.conditional_date, tp.waitlist_offer_expires_at AS offer_until
    FROM public.trip_participants tp
    JOIN me ON tp.user_id = me.uid
    WHERE tp.active
  ),
  -- the trips that may ask me something, with what decides which things they ask. The stage is the stored one, moved on by the dates (never back), on the trip's own clock.
  my AS (
    SELECT t.id AS trip_id, m.role, m.cs, m.conditional_type, m.conditional_date, m.offer_until,
           vis.today, t.start_date, t.confirmation_deadline, t.capacity_limit, t.created_by,
           coalesce(t.confirmation_enabled, false) AS replies,
           t.settlement_snapshot IS NOT NULL AS frozen,
           t.archived_at IS NOT NULL AS archived,
           coalesce(t.status::text = 'trip_completed' OR vis.today > t.end_date, false) AS finished,
           coalesce(t.status::text IN ('trip_ongoing', 'trip_completed') OR vis.today >= t.start_date, false) AS underway,
           coalesce(t.status::text IN ('booked_awaiting_departure', 'trip_ongoing', 'trip_completed') OR vis.today >= t.start_date, false) AS booked,
           coalesce(m.cs, '') IN ('declined', 'cancelled') AS not_going
    FROM public.trips t
    JOIN mine m ON m.trip_id = t.id
    JOIN vis ON vis.id = t.id
    WHERE m.hidden_at IS NULL
  ),
  -- everything but money is asked only of somebody who may still come, on a trip that is neither archived nor finished
  asked AS (
    SELECT my.*,
           my.replies AND my.cs = 'pending' AND NOT my.underway AS not_replied,
           my.replies AND coalesce(my.cs, '') IN ('waitlist', 'interested', 'conditional') AND NOT my.underway AS may_not_come
    FROM my
    WHERE NOT my.archived AND NOT my.finished AND NOT my.not_going
  ),
  a_offer AS (
    SELECT k.trip_id, 1 AS n
    FROM asked k
    WHERE k.replies AND k.cs = 'waitlist' AND k.offer_until > now()
  ),
  a_reply AS (
    SELECT k.trip_id, 1 AS n
    FROM asked k
    LEFT JOIN cnt c ON c.trip_id = k.trip_id
    WHERE k.replies AND NOT k.booked
      AND (k.cs = 'pending'
           OR (k.cs = 'interested' AND k.confirmation_deadline IS NOT NULL)
           OR (k.cs = 'conditional' AND k.conditional_type IS DISTINCT FROM 'users' AND k.conditional_date <= k.today))
      AND NOT coalesce(k.capacity_limit > 0 AND k.capacity_limit - c.going - c.waitlisted <= 0, false)
  ),
  -- payments that look like the same one (same payer, receiver, amount and currency, each within 24 hours of the one before; a proposal is not a payment) are one thing to
  -- answer, as in the to-do list (findDuplicatePayments): the groups that still hold a waiting, unflagged payment to me are counted, not the payments
  sent_to_me AS (
    SELECT st.id, st.trip_id, st.from_user_id, st.amount, coalesce(st.currency, t.base_currency, 'GBP') AS currency, st.status, st.receipt_disputed_at, st.created_at
    FROM public.settlements st
    JOIN my ON my.trip_id = st.trip_id
    JOIN public.trips t ON t.id = st.trip_id
    CROSS JOIN me
    WHERE st.to_user_id = me.uid AND coalesce(st.status, 'confirmed') <> 'suggested'
  ),
  sent_starts AS (
    SELECT p.*, CASE WHEN row_number() OVER w = 1 OR p.created_at - lag(p.created_at) OVER w >= interval '24 hours' THEN 1 ELSE 0 END AS opens
    FROM sent_to_me p
    WINDOW w AS (PARTITION BY p.trip_id, p.from_user_id, p.amount, p.currency ORDER BY p.created_at NULLS FIRST, p.id::text COLLATE "C")
  ),
  sent_grouped AS (
    SELECT p.*, sum(p.opens) OVER (PARTITION BY p.trip_id, p.from_user_id, p.amount, p.currency ORDER BY p.created_at NULLS FIRST, p.id::text COLLATE "C") AS grp
    FROM sent_starts p
  ),
  a_confirm AS (
    SELECT g.trip_id, count(DISTINCT (g.from_user_id, g.amount, g.currency, g.grp))::int AS n
    FROM sent_grouped g
    WHERE g.status = 'marked_paid' AND g.receipt_disputed_at IS NULL
    GROUP BY g.trip_id
  ),
  a_respond AS (
    SELECT st.trip_id, count(*)::int AS n
    FROM public.settlements st
    JOIN my ON my.trip_id = st.trip_id AND NOT my.archived
    CROSS JOIN me
    WHERE st.from_user_id = me.uid AND st.status = 'marked_paid' AND st.receipt_disputed_at IS NOT NULL
    GROUP BY st.trip_id
  ),
  -- not while what I owe is only money waiting to be confirmed (my_pay_held): the list asks nothing then, and neither does this
  a_pay AS (
    SELECT p.trip_id, p.n
    FROM (
      SELECT st.trip_id, count(*)::int AS n
      FROM public.settlements st
      JOIN my ON my.trip_id = st.trip_id AND my.frozen AND NOT my.archived
      CROSS JOIN me
      WHERE st.from_user_id = me.uid AND st.status = 'suggested'
      GROUP BY st.trip_id
    ) p
    WHERE NOT public.my_pay_held(p.trip_id)
  ),
  -- every question on those trips, and whether I have answered it: a choice or a vote (votes do not count on an own choice), or the pass that fits its kind
  sec AS (
    SELECT s.id, s.trip_id, s.status::text AS status, s.vote_deadline,
           coalesce(s.metadata ->> 'ideas_bucket', '') = 'true' AS ideas,
           coalesce(s.metadata ->> 'decision_shape', '') = 'personal' AS own,
           (EXISTS (SELECT 1 FROM public.options o JOIN public.selections x ON x.option_id = o.id WHERE o.section_id = s.id AND x.user_id = me.uid)
            OR (coalesce(s.metadata ->> 'decision_shape', '') <> 'personal'
                AND EXISTS (SELECT 1 FROM public.options o JOIN public.option_votes v ON v.option_id = o.id WHERE o.section_id = s.id AND v.user_id = me.uid))
            OR EXISTS (SELECT 1 FROM public.question_passes qp WHERE qp.section_id = s.id AND qp.user_id = me.uid
                       AND qp.kind = CASE WHEN coalesce(s.metadata ->> 'decision_shape', '') = 'personal' THEN 'none_for_me' ELSE 'no_preference' END)) AS answered
    FROM public.planning_sections s
    JOIN asked k ON k.trip_id = s.trip_id
    CROSS JOIN me
  ),
  a_questions AS (
    SELECT s.trip_id, count(*)::int AS n
    FROM sec s
    JOIN asked k ON k.trip_id = s.trip_id
    WHERE NOT k.not_replied AND NOT s.ideas AND s.status <> 'completed' AND NOT s.answered
      -- at least one live option; a group question with a booked option is decided, an own choice never is
      AND EXISTS (SELECT 1 FROM public.options o WHERE o.section_id = s.id AND o.status::text <> 'cancelled')
      AND (s.own OR NOT EXISTS (SELECT 1 FROM public.options o WHERE o.section_id = s.id AND o.status::text = 'booked'))
    GROUP BY s.trip_id
  ),
  a_receipts AS (
    SELECT e.trip_id, count(*)::int AS n
    FROM public.expenses e
    JOIN my ON my.trip_id = e.trip_id AND NOT my.archived AND NOT my.frozen
    LEFT JOIN cnt c ON c.trip_id = e.trip_id
    CROSS JOIN me
    WHERE e.ai_parsed IS TRUE
      AND e.status IS NOT NULL
      AND e.claims_sent_at IS NOT NULL
      AND e.claims_closed_at IS NULL
      AND e.paid_by <> me.uid
      AND NOT EXISTS (SELECT 1 FROM public.expense_claim_responses r WHERE r.expense_id = e.id AND r.user_id = me.uid)
      -- who is on the receipt (receiptPeopleIds): the list; without one, everybody, or with replies on those still in (only those going, once somebody is);
      -- and anybody holding a claim of their own (a share of a table item or of the leftovers is not one)
      AND (me.uid = ANY (e.participant_ids)
           OR (coalesce(cardinality(e.participant_ids), 0) = 0
               AND (NOT my.replies OR (NOT my.not_going AND (my.cs = 'confirmed' OR coalesce(c.going, 0) = 0))))
           OR EXISTS (SELECT 1 FROM public.expense_item_claims x
                      WHERE x.expense_id = e.id AND x.user_id = me.uid AND round((x.quantity_claimed - coalesce(x.leftover_quantity, 0)) * 100) > 0
                        AND NOT EXISTS (SELECT 1 FROM public.expense_line_items l WHERE l.id = x.line_item_id AND l.shared_by_all)))
    GROUP BY e.trip_id
  ),
  a_todos AS (
    SELECT a.trip_id, count(*)::int AS n
    FROM public.trip_actions a
    JOIN asked k ON k.trip_id = a.trip_id
    CROSS JOIN me
    WHERE CASE WHEN a.deadline_kind = 'before_trip' THEN k.start_date < k.today ELSE a.due_date < k.today END
      AND NOT k.not_replied
      AND CASE
            WHEN a.assigned_to IS NOT NULL THEN a.assigned_to = me.uid AND a.completed_at IS NULL
            ELSE a.who_mode IS DISTINCT FROM 'anyone' AND NOT k.may_not_come
                 AND NOT EXISTS (SELECT 1 FROM public.trip_action_completions d WHERE d.action_id = a.id AND d.user_id = me.uid)
          END
      -- a to-do tied to a question ticks itself once I have answered it, or once it is closed
      -- (the list is read once and looked up: searching the questions again for every to-do is what made a big account slow. s.id cannot be null.)
      AND (a.section_id IS NULL OR a.section_id NOT IN (SELECT s.id FROM sec s WHERE NOT s.ideas AND (s.status = 'completed' OR s.answered)))
    GROUP BY a.trip_id
  ),
  a_offer_place AS (
    SELECT k.trip_id, 1 AS n
    FROM asked k
    JOIN cnt c ON c.trip_id = k.trip_id
    CROSS JOIN me
    WHERE k.replies AND (k.role = 'organizer' OR k.created_by = me.uid)
      AND k.capacity_limit > 0 AND c.going < k.capacity_limit AND c.waitlisted > 0 AND NOT c.live_offer
  ),
  attn AS (
    SELECT u.trip_id, sum(u.n)::int AS n, jsonb_agg(jsonb_build_object('kind', u.kind, 'n', u.n) ORDER BY u.ord) AS items
    FROM (
      SELECT trip_id, 1 AS ord, 'offer' AS kind, n FROM a_offer
      UNION ALL SELECT trip_id, 2, 'reply', n FROM a_reply
      UNION ALL SELECT trip_id, 3, 'confirm_payment', n FROM a_confirm
      UNION ALL SELECT trip_id, 4, 'respond_payment', n FROM a_respond
      UNION ALL SELECT trip_id, 5, 'pay', n FROM a_pay
      UNION ALL SELECT trip_id, 6, 'questions', n FROM a_questions
      UNION ALL SELECT trip_id, 7, 'receipts', n FROM a_receipts
      UNION ALL SELECT trip_id, 8, 'todos', n FROM a_todos
      UNION ALL SELECT trip_id, 9, 'offer_place', n FROM a_offer_place
    ) u
    GROUP BY u.trip_id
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
        'attention', coalesce(attn.n, 0),
        'attention_items', coalesce(attn.items, '[]'::jsonb)
      )
      ORDER BY t.start_date DESC, t.id
    ),
    '[]'::jsonb
  ) || public._public_trip_cards()
  FROM public.trips t
  LEFT JOIN cnt c ON c.trip_id = t.id
  LEFT JOIN mine m ON m.trip_id = t.id
  LEFT JOIN attn ON attn.trip_id = t.id
  -- a trip I left is gone from my list even when I made it (the creator can still open the row); a site admin keeps seeing every trip
  WHERE NOT EXISTS (SELECT 1 FROM public.trip_participants x, me WHERE x.trip_id = t.id AND x.user_id = me.uid AND NOT x.active AND x.left_at IS NOT NULL AND NOT coalesce(public.is_admin(me.uid), false))
    -- a deleted account's left-over sign-in is told nothing (review 115, ruling a)
    AND (auth.uid() IS NULL OR (SELECT public.is_active_user()))
$$;

COMMENT ON FUNCTION public.my_dashboard() IS 'The dashboard in one call: every trip the caller can see with their own place, head counts and what needs them (attention, attention_items), by the to-do engine''s rules. Runs with the caller''s rights.';

REVOKE ALL ON FUNCTION public.my_dashboard() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_dashboard() TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
