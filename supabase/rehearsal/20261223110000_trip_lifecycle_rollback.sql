-- ROLLBACK of 20261223110000_trip_lifecycle.sql. Puts the app back to "no archive / leave / delete". The new columns, the is_test flags, hidden choices and the file list stay (harmless).
-- An archived trip becomes an ordinary trip again. After this, re-run 20261222140000 (join_trip_via_link, guard) and 20261222130000 (my_dashboard) to restore those bodies.
-- The table-level DELETE on trips is given back as it was before. Safe to paste inside begin; ... commit;.
DO $$
DECLARE
  t text;
BEGIN
  FOR t IN SELECT c.relname FROM pg_trigger g JOIN pg_class c ON c.oid = g.tgrelid WHERE g.tgname = 'aa_guard_archived_trip' AND c.relnamespace = 'public'::regnamespace LOOP
    EXECUTE format('DROP TRIGGER aa_guard_archived_trip ON public.%I', t);
  END LOOP;
END
$$;
DROP TRIGGER IF EXISTS release_todos_of_former_member ON public.trip_participants;
DROP TRIGGER IF EXISTS guard_conditional_date ON public.trip_participants;
DROP TRIGGER IF EXISTS guard_removal_of_leaver ON public.trip_participants;
DROP FUNCTION IF EXISTS public.guard_conditional_date(), public.guard_removal_of_leaver();
-- the check live had. NOT VALID: rows whose date has passed since are not refused now (they are again when next updated, as before the migration)
ALTER TABLE public.trip_participants DROP CONSTRAINT IF EXISTS conditional_date_future;
ALTER TABLE public.trip_participants ADD CONSTRAINT conditional_date_future CHECK (conditional_date >= (CURRENT_DATE - 1)) NOT VALID;
DROP TRIGGER IF EXISTS guard_participant_lifecycle_columns ON public.trip_participants;
DROP TRIGGER IF EXISTS guard_user_test_flag ON public.users;
DROP FUNCTION IF EXISTS public.set_trip_archived(uuid, boolean), public.set_trip_hidden(uuid, boolean), public.trip_leave_check(uuid), public.leave_trip(uuid), public.leave_all_trips(uuid),
  public._do_leave(uuid, uuid), public._leave_blockers(uuid, uuid), public.trip_delete_check(uuid), public.delete_trip(uuid, text, boolean), public._trip_delete_rule(uuid, uuid),
  public.set_user_test_flag(uuid, boolean), public.guard_archived_trip(), public.release_todos_of_former_member(), public.guard_participant_lifecycle_columns(), public.guard_user_test_flag();
DROP TABLE IF EXISTS public.archive_guard_switch;
DROP FUNCTION IF EXISTS public.my_past_trips();
-- the claim-link view as 20261126090000 left it
CREATE OR REPLACE FUNCTION public._receipt_claim_view(p_expense_id uuid, p_uid uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_exp public.expenses;
  v_trip_name text;
  v_frozen boolean;
  v_notices boolean;
  v_pw numeric;
  v_digits integer;
  v_tagged uuid[];
  v_resp text;
  v_reason text;
  v_mine jsonb;
  v_avail jsonb;
  v_my_total numeric;
  v_my_left numeric;
  v_unclaimed_minor bigint;
BEGIN
  SELECT * INTO v_exp FROM public.expenses WHERE id = p_expense_id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  SELECT t.name, t.settlement_snapshot IS NOT NULL, t.receipt_notices_enabled INTO v_trip_name, v_frozen, v_notices FROM public.trips t WHERE t.id = v_exp.trip_id;
  v_pw := power(10::numeric, public.currency_exponent(v_exp.currency));
  v_digits := public.currency_exponent(v_exp.currency);
  v_tagged := public._receipt_tagged(p_expense_id);
  SELECT r.response INTO v_resp FROM public.expense_claim_responses r WHERE r.expense_id = p_expense_id AND r.user_id = p_uid;
  v_reason := CASE
    WHEN NOT (coalesce(v_exp.ai_parsed, false) AND v_exp.status IS NOT NULL
              AND EXISTS (SELECT 1 FROM public.expense_line_items li WHERE li.expense_id = p_expense_id)) THEN 'not_itemised'
    WHEN coalesce(v_frozen, false) THEN 'frozen'
    WHEN v_exp.claims_closed_at IS NOT NULL THEN 'claims_closed'
    WHEN v_exp.claims_sent_at IS NULL THEN 'not_open'
    WHEN v_exp.claim_deadline IS NOT NULL AND v_exp.claim_deadline <= now() THEN 'deadline_passed'
    ELSE NULL END;

  SELECT coalesce(jsonb_agg(x.j ORDER BY x.ln, x.id), '[]'::jsonb) INTO v_mine
  FROM (
    SELECT li.line_number AS ln, li.id,
           jsonb_build_object(
             'line_item_id', li.id, 'line_number', li.line_number, 'name', li.name_original, 'name_english', li.name_english,
             'quantity', li.quantity, 'total', li.total_amount, 'shared_by_all', li.shared_by_all,
             'my_quantity', cl.quantity_claimed - cl.leftover_quantity, 'my_amount', cl.amount_owed - cl.leftover_amount,
             'leftover_amount', cl.leftover_amount,
             'others', CASE WHEN li.shared_by_all THEN '[]'::jsonb ELSE
                         (SELECT coalesce(jsonb_agg(public._receipt_token_name(o.user_id) ORDER BY o.user_id), '[]'::jsonb)
                          FROM public.expense_item_claims o
                          WHERE o.line_item_id = li.id AND o.user_id <> p_uid AND o.quantity_claimed - o.leftover_quantity > 0) END,
             'can_toggle', public._receipt_can_toggle(li.id, p_uid)) AS j
    FROM public.expense_line_items li
    JOIN public.expense_item_claims cl ON cl.line_item_id = li.id AND cl.user_id = p_uid
    WHERE li.expense_id = p_expense_id AND (cl.quantity_claimed - cl.leftover_quantity > 0 OR cl.leftover_amount > 0)
  ) x;

  SELECT coalesce(jsonb_agg(x.j ORDER BY x.ln, x.id), '[]'::jsonb) INTO v_avail
  FROM (
    SELECT li.line_number AS ln, li.id,
           jsonb_build_object(
             'line_item_id', li.id, 'line_number', li.line_number, 'name', li.name_original, 'name_english', li.name_english,
             'quantity', li.quantity, 'total', li.total_amount,
             'others', (SELECT coalesce(jsonb_agg(public._receipt_token_name(o.user_id) ORDER BY o.user_id), '[]'::jsonb)
                        FROM public.expense_item_claims o
                        WHERE o.line_item_id = li.id AND o.user_id <> p_uid AND o.quantity_claimed - o.leftover_quantity > 0)) AS j
    FROM public.expense_line_items li
    WHERE li.expense_id = p_expense_id AND li.total_amount > 0 AND NOT li.shared_by_all
      AND NOT EXISTS (SELECT 1 FROM public.expense_item_claims m
                      WHERE m.line_item_id = li.id AND m.user_id = p_uid AND m.quantity_claimed - m.leftover_quantity > 0)
      AND public._receipt_can_toggle(li.id, p_uid)
  ) x;

  SELECT coalesce(sum(cl.amount_owed), 0), coalesce(sum(cl.leftover_amount), 0) INTO v_my_total, v_my_left
  FROM public.expense_item_claims cl WHERE cl.expense_id = p_expense_id AND cl.user_id = p_uid;
  SELECT coalesce(sum(l.remaining_minor), 0) INTO v_unclaimed_minor FROM public._receipt_lines(p_expense_id, true) l;

  RETURN jsonb_build_object(
    'result', 'ok',
    'expense', jsonb_build_object(
      'id', v_exp.id, 'title', v_exp.description, 'currency', v_exp.currency, 'amount', v_exp.amount,
      'payer_id', v_exp.paid_by, 'payer_first_name', public._receipt_token_name(v_exp.paid_by),
      'trip_id', v_exp.trip_id, 'trip_name', v_trip_name),
    'me', jsonb_build_object('user_id', p_uid, 'first_name', public._receipt_token_name(p_uid), 'is_payer', v_exp.paid_by = p_uid),
    'on_receipt', p_uid = ANY (v_tagged),
    'response', v_resp,
    'deadline', v_exp.claim_deadline,
    'sent_at', v_exp.claims_sent_at,
    'closed_at', v_exp.claims_closed_at,
    'frozen', coalesce(v_frozen, false),
    'editable', v_reason IS NULL,
    'closed_reason', v_reason,
    'my_items', v_mine,
    'available_items', v_avail,
    'my_total', round(v_my_total, v_digits),
    'my_leftover_total', round(v_my_left, v_digits),
    'unclaimed_total', round(v_unclaimed_minor::numeric / v_pw, v_digits),
    'notices_enabled', coalesce(v_notices, true));
END
$$;
DROP INDEX IF EXISTS public.trips_archived_idx;
UPDATE public.trips SET archived_at = NULL, archived_by = NULL WHERE archived_at IS NOT NULL;
DROP POLICY IF EXISTS "Trip creators can delete their trips" ON public.trips;
CREATE POLICY "Trip creators can delete their trips" ON public.trips FOR DELETE
  USING (EXISTS (SELECT 1 FROM public.users WHERE users.id = auth.uid() AND users.role::text = 'admin') OR auth.uid() = created_by);
GRANT DELETE ON public.trips TO authenticated;
NOTIFY pgrst, 'reload schema';
