-- =====================================================================================================================
-- REFERENCE ONLY. NEVER APPLY THIS FILE TO ANY DATABASE.
-- Every function in schema public (bodies, search_path, who may execute).
-- Status of this file: DUMPED from pg_get_functiondef (exact).
-- Captured from the live project on 2026-12-21 (read-only catalogue queries). Regenerate with: node supabase/baseline/build-baseline.mjs <rows-dir>
-- It is a description of what is live, so a person or a script can read it. The migrations in supabase/migrations/ stay the only things that are applied.
-- No data, no secrets, no emails, no user or trip ids are in here.
-- 158 functions. The comment above each one: secdef = SECURITY DEFINER, anon/auth = may anon / authenticated execute it, acl = raw privileges.
-- =====================================================================================================================

-- _chat_action_json(a chat_actions) secdef=false anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public._chat_action_json(a chat_actions)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT jsonb_build_object('id', a.id, 'trip_id', a.trip_id, 'turn_id', a.turn_id, 'kind', a.kind, 'params', a.params, 'preview', a.preview, 'basis', a.basis,
                            'requires', a.requires, 'status', a.status, 'result', a.result, 'error', a.error, 'edited', a.edited, 'created_at', a.created_at,
                            'expires_at', a.expires_at, 'started_at', a.started_at, 'finished_at', a.finished_at)
$function$;

-- _chat_action_own(p_id uuid) secdef=true anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public._chat_action_own(p_id uuid)
 RETURNS chat_actions
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_a public.chat_actions;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501', HINT = 'auth';
  END IF;
  SELECT * INTO v_a FROM public.chat_actions WHERE id = p_id AND user_id = v_uid FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Action not found' USING ERRCODE = 'P0002', HINT = 'not_found';
  END IF;
  RETURN v_a;
END
$function$;

-- _chat_admin_json() secdef=true anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public._chat_admin_json()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_mode text; v_scope text; v_at timestamptz; v_trips jsonb;
BEGIN
  SELECT s.mode, s.actions_scope, s.updated_at INTO v_mode, v_scope, v_at FROM public.chat_site_settings s LIMIT 1;
  v_mode := coalesce(v_mode, 'actions'); v_scope := coalesce(v_scope, 'upcoming');
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'trip_id', x.id, 'name', x.name, 'start_date', x.start_date, 'end_date', x.end_date, 'chat', x.chat, 'actions', x.actions,
           'effective_chat', (x.eff ->> 'chat')::boolean, 'effective_actions', (x.eff ->> 'actions')::boolean) ORDER BY x.created_at DESC NULLS LAST, x.id), '[]'::jsonb)
    INTO v_trips
  FROM (SELECT t.id, t.name, t.start_date, t.end_date, t.created_at, coalesce(c.chat, 'inherit') AS chat, coalesce(c.actions, 'inherit') AS actions,
               public._chat_effective(v_mode, v_scope, coalesce(c.chat, 'inherit'), coalesce(c.actions, 'inherit'), t.start_date, t.end_date) AS eff
        FROM public.trips t LEFT JOIN public.trip_chat_settings c ON c.trip_id = t.id) x;
  RETURN jsonb_build_object('mode', v_mode, 'actions_scope', v_scope, 'updated_at', v_at, 'trips', v_trips);
END
$function$;

-- _chat_availability_json(p_trip_id uuid, p_uid uuid) secdef=true anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public._chat_availability_json(p_trip_id uuid, p_uid uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_mode text; v_scope text; v_tchat text; v_tactions text; v_start date; v_end date; v_admin boolean; v_org boolean; v_eff jsonb;
BEGIN
  SELECT s.mode, s.actions_scope INTO v_mode, v_scope FROM public.chat_site_settings s LIMIT 1;
  v_mode := coalesce(v_mode, 'actions'); v_scope := coalesce(v_scope, 'upcoming');
  SELECT c.chat, c.actions INTO v_tchat, v_tactions FROM public.trip_chat_settings c WHERE c.trip_id = p_trip_id;
  v_tchat := coalesce(v_tchat, 'inherit'); v_tactions := coalesce(v_tactions, 'inherit');
  SELECT t.start_date, t.end_date INTO v_start, v_end FROM public.trips t WHERE t.id = p_trip_id;
  v_admin := public._chat_is_site_admin(p_uid);
  v_org := EXISTS (SELECT 1 FROM public.trip_participants o WHERE o.trip_id = p_trip_id AND o.user_id = p_uid AND o.role::text = 'organizer' AND o.active);
  v_eff := public._chat_effective(v_mode, v_scope, v_tchat, v_tactions, v_start, v_end);
  RETURN jsonb_build_object(
    'chat', (v_eff ->> 'chat')::boolean, 'actions', (v_eff ->> 'actions')::boolean,
    'can_manage', v_admin OR v_org, 'can_force_on', v_admin,
    'trip', jsonb_build_object('chat', v_tchat, 'actions', v_tactions),
    'site', jsonb_build_object('mode', v_mode, 'actions_scope', v_scope));
END
$function$;

-- _chat_effective(p_mode text, p_scope text, p_trip_chat text, p_trip_actions text, p_start date, p_end date) secdef=false anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public._chat_effective(p_mode text, p_scope text, p_trip_chat text, p_trip_actions text, p_start date, p_end date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT jsonb_build_object(
    'chat', x.chat,
    'actions', x.chat AND p_mode = 'actions' AND p_trip_actions <> 'off'
               AND (p_trip_actions = 'on' OR p_scope = 'all' OR public._chat_trip_upcoming(p_start, p_end)))
  FROM (SELECT p_mode <> 'off' AND p_trip_chat <> 'off' AS chat) x
$function$;

-- _chat_is_site_admin(p_uid uuid) secdef=true anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public._chat_is_site_admin(p_uid uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT p_uid IS NOT NULL AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_uid AND u.role::text = 'admin')
$function$;

-- _chat_trip_upcoming(p_start date, p_end date) secdef=false anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public._chat_trip_upcoming(p_start date, p_end date)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT coalesce(p_end, p_start) IS NULL OR coalesce(p_end, p_start) >= (now() AT TIME ZONE 'UTC')::date - 30
$function$;

-- _expense_frozen_for_write(p_expense_id uuid) secdef=true anon=false auth=true cfg=search_path=public, pg_temp acl={postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public._expense_frozen_for_write(p_expense_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_trip uuid;
BEGIN
  SELECT e.trip_id INTO v_trip FROM public.expenses e WHERE e.id = p_expense_id;
  IF v_trip IS NULL THEN
    RETURN false;
  END IF;
  RETURN public._trip_frozen_for_write(v_trip);
END
$function$;

-- _expense_trip_member(p_expense_id uuid, p_uid uuid) secdef=true anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public._expense_trip_member(p_expense_id uuid, p_uid uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT p_uid IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.expenses e
    JOIN public.trip_participants tp ON tp.trip_id = e.trip_id AND tp.user_id = p_uid
    WHERE e.id = p_expense_id)
$function$;

-- _log_client_direct_write(p_tbl text, p_op text) secdef=true anon=false auth=true cfg=search_path=public, pg_temp acl={postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public._log_client_direct_write(p_tbl text, p_op text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_build text;
BEGIN
  -- ONLY the statement triggers may log: a signed-in user calling this function through /rpc (trigger depth 0) gets a silent no-op, so the log cannot be filled by hand.
  -- (The trigger function runs as the CLIENT, so the client role needs EXECUTE for the trigger's PERFORM to work; the depth test is what protects the table.)
  IF pg_trigger_depth() = 0 THEN
    RETURN;
  END IF;
  BEGIN
    v_build := nullif(btrim(coalesce((nullif(current_setting('request.headers', true), '')::json) ->> 'x-client-info', '')), '');
  EXCEPTION WHEN OTHERS THEN
    v_build := NULL;   -- fail open
  END;
  BEGIN
    INSERT INTO public.client_direct_writes (tbl, op, build, user_id) VALUES (p_tbl, p_op, left(v_build, 120), auth.uid());
  EXCEPTION WHEN OTHERS THEN
    NULL;   -- never block the write because the counter failed
  END;
END
$function$;

-- _own_clean(p_text text) secdef=false anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public._own_clean(p_text text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT regexp_replace(COALESCE(p_text, ''), '^[[:space:]' || chr(160) || ']+|[[:space:]' || chr(160) || ']+$', '', 'g')
$function$;

-- _own_ctrl(p_text text, p_multiline boolean) secdef=false anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public._own_ctrl(p_text text, p_multiline boolean)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT CASE WHEN p_multiline THEN regexp_replace(COALESCE(p_text, ''), '[' || chr(10) || chr(13) || chr(9) || ']', '', 'g') ~ '[[:cntrl:]]' ELSE COALESCE(p_text, '') ~ '[[:cntrl:]]' END
$function$;

-- _own_is_travel(p_meta jsonb) secdef=false anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public._own_is_travel(p_meta jsonb)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT COALESCE(jsonb_typeof(p_meta -> 'travel_details') = 'boolean' AND (p_meta -> 'travel_details')::boolean, false)
$function$;

-- _own_travel_date(p_text text) secdef=false anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public._own_travel_date(p_text text)
 RETURNS date
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF p_text IS NULL OR p_text !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN
    RETURN NULL;
  END IF;
  RETURN p_text::date;
EXCEPTION WHEN OTHERS THEN
  RETURN NULL;
END
$function$;

-- _payment_token_check(p_hash text) secdef=true anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public._payment_token_check(p_hash text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  tok public.payment_confirm_tokens;
  s public.settlements;
  v_sid uuid;
  v_have_s boolean;
  v_cur text;
BEGIN
  SELECT settlement_id INTO v_sid FROM public.payment_confirm_tokens WHERE token_hash = p_hash;
  IF NOT FOUND THEN RETURN 'not_found'; END IF;
  SELECT * INTO s FROM public.settlements WHERE id = v_sid FOR UPDATE;
  v_have_s := FOUND;
  SELECT * INTO tok FROM public.payment_confirm_tokens WHERE token_hash = p_hash FOR UPDATE;
  IF NOT FOUND THEN RETURN 'not_found'; END IF;
  IF tok.used_at IS NOT NULL THEN
    IF v_have_s AND s.status = 'confirmed' THEN RETURN 'already_confirmed'; END IF;
    RETURN CASE WHEN tok.used_action = 'superseded' THEN 'expired' ELSE 'used' END;
  END IF;
  IF tok.expires_at <= now() THEN RETURN 'expired'; END IF;
  IF NOT v_have_s THEN RETURN 'changed'; END IF;
  SELECT COALESCE(s.currency, t.base_currency, 'GBP') INTO v_cur FROM public.trips t WHERE t.id = s.trip_id;
  v_cur := COALESCE(v_cur, s.currency, 'GBP');
  IF s.to_user_id IS DISTINCT FROM tok.receiver_id OR s.amount IS DISTINCT FROM tok.amount OR v_cur IS DISTINCT FROM tok.currency THEN
    RETURN 'changed';
  END IF;
  IF s.status = 'confirmed' THEN RETURN 'already_confirmed'; END IF;
  IF s.status IS DISTINCT FROM 'marked_paid' THEN RETURN 'changed'; END IF;
  RETURN 'ok';
END $function$;

-- _payment_token_name(p_user uuid) secdef=true anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public._payment_token_name(p_user uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT COALESCE(NULLIF(btrim(u.first_name), ''), NULLIF(split_part(btrim(COALESCE(u.full_name, '')), ' ', 1), ''), 'Someone')
  FROM public.users u WHERE u.id = p_user
$function$;

-- _payment_token_summary(tok payment_confirm_tokens, s settlements, res text) secdef=false anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public._payment_token_summary(tok payment_confirm_tokens, s settlements, res text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT jsonb_build_object('result', res, 'settlement_id', tok.settlement_id, 'trip_id', s.trip_id,
    'payer_id', s.from_user_id, 'receiver_id', tok.receiver_id, 'amount', tok.amount, 'currency', tok.currency,
    'used_action', tok.used_action)
$function$;

-- _receipt_after_tagged_change(p_expense_id uuid) secdef=true anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public._receipt_after_tagged_change(p_expense_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_exp public.expenses;
  v_old_sub text;
  v_old_claims text;
  v_old_role text;
  v_old_skip text;
BEGIN
  SELECT * INTO v_exp FROM public.expenses WHERE id = p_expense_id;
  IF NOT FOUND OR v_exp.claims_closed_at IS NOT NULL THEN
    RETURN;
  END IF;
  v_old_skip := current_setting('receipt.skip_done_clear', true);
  PERFORM set_config('receipt.skip_done_clear', 'on', true);
  PERFORM public._receipt_resplit_table_items(p_expense_id);
  IF v_exp.leftover_mode IS NOT NULL THEN
    -- share_receipt_leftovers needs a payer, a manager or the service role: act as the service role for this one call (the same transaction-local technique as the links)
    v_old_sub := current_setting('request.jwt.claim.sub', true);
    v_old_claims := current_setting('request.jwt.claims', true);
    v_old_role := current_setting('request.jwt.claim.role', true);
    PERFORM set_config('request.jwt.claim.sub', '', true);
    PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);
    PERFORM set_config('request.jwt.claim.role', 'service_role', true);
    PERFORM public.share_receipt_leftovers(p_expense_id, public._receipt_reshare_mode(p_expense_id));
    PERFORM set_config('request.jwt.claim.sub', coalesce(v_old_sub, ''), true);
    PERFORM set_config('request.jwt.claims', coalesce(v_old_claims, ''), true);
    PERFORM set_config('request.jwt.claim.role', coalesce(v_old_role, ''), true);
  END IF;
  PERFORM public._receipt_refresh_status(p_expense_id);
  PERFORM set_config('receipt.skip_done_clear', coalesce(v_old_skip, ''), true);
END
$function$;

-- _receipt_begin(p_expense_id uuid, p_manager_only boolean) secdef=true anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public._receipt_begin(p_expense_id uuid, p_manager_only boolean)
 RETURNS expenses
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_exp public.expenses;
  v_frozen boolean;
  v_service boolean := false;
BEGIN
  -- The future deadline job runs as the service role (no user): only for the manager-only RPC (share_receipt_leftovers).
  IF v_uid IS NULL AND p_manager_only AND coalesce(auth.role(), '') = 'service_role' THEN
    v_service := true;
  END IF;
  IF v_uid IS NULL AND NOT v_service THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501', HINT = 'auth';
  END IF;
  IF p_expense_id IS NULL THEN
    RAISE EXCEPTION 'Expense not found' USING ERRCODE = 'P0002', HINT = 'not_found';
  END IF;

  SELECT * INTO v_exp FROM public.expenses WHERE id = p_expense_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Expense not found' USING ERRCODE = 'P0002', HINT = 'not_found';
  END IF;
  IF NOT v_service AND NOT (v_exp.paid_by = v_uid OR public._settlement_can_manage(v_exp.trip_id, v_uid)) THEN
    -- Not the payer or a manager: only set_receipt_claims lets a tagged person in (p_manager_only = false), and it
    -- then restricts what they may do (see there).
    IF p_manager_only OR NOT (v_uid = ANY (public._receipt_tagged(p_expense_id))) THEN
      RAISE EXCEPTION 'Only the person who paid, or a trip organizer, can do this; people on the receipt can share their own items'
        USING ERRCODE = '42501', HINT = 'forbidden';
    END IF;
  END IF;

  -- Same lock freeze_settlements takes, then a per-expense lock (released at commit/rollback).
  PERFORM pg_advisory_xact_lock(hashtextextended('settlement_freeze:' || v_exp.trip_id::text, 0));
  PERFORM pg_advisory_xact_lock(hashtextextended('receipt_claims:' || p_expense_id::text, 0));

  -- Re-read after the locks: another session may have changed the row, or frozen the trip, while we waited.
  SELECT * INTO v_exp FROM public.expenses WHERE id = p_expense_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Expense not found' USING ERRCODE = 'P0002', HINT = 'not_found';
  END IF;
  SELECT t.settlement_snapshot IS NOT NULL INTO v_frozen FROM public.trips t WHERE t.id = v_exp.trip_id;
  IF coalesce(v_frozen, false) THEN
    RAISE EXCEPTION 'Balances are frozen for this trip. Ask an organizer to unfreeze before changing who had what.'
      USING ERRCODE = 'P0001', HINT = 'frozen';
  END IF;
  -- PHASE 2 (the only change to this phase-1 body): a CLOSED receipt (the leftovers were applied) is final for claim edits. set_receipt_claims (p_manager_only = false)
  -- refuses for everyone, managers included; a manager reopens it first (reopen_receipt_claims). The manager-only callers (share, send, extend, apply, reopen) are unaffected.
  IF NOT p_manager_only AND v_exp.claims_closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'The leftovers on this receipt have already been shared; ask the person who paid to reopen it' USING ERRCODE = 'P0001', HINT = 'claims_closed';
  END IF;
  IF NOT (coalesce(v_exp.ai_parsed, false) AND v_exp.status IS NOT NULL
          AND EXISTS (SELECT 1 FROM public.expense_line_items li WHERE li.expense_id = p_expense_id)) THEN
    RAISE EXCEPTION 'This expense isn''t itemised' USING ERRCODE = '22023', HINT = 'not_itemised';
  END IF;
  -- amount_owed is numeric(10,2): a currency with 3 decimals (KWD, BHD ...) could not be split exactly, so it is refused rather than rounded.
  IF public.currency_exponent(v_exp.currency) > 2 THEN
    RAISE EXCEPTION 'Receipts in % can''t be split between people here yet', v_exp.currency USING ERRCODE = '22023', HINT = 'currency_unsupported';
  END IF;
  RETURN v_exp;
END
$function$;

-- _receipt_can_toggle(p_line_item_id uuid, p_uid uuid) secdef=false anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public._receipt_can_toggle(p_line_item_id uuid, p_uid uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_li public.expense_line_items;
  v_pw numeric;
  v_existing uuid[];
  v_k integer;
  v_equal boolean;
BEGIN
  SELECT * INTO v_li FROM public.expense_line_items WHERE id = p_line_item_id;
  IF NOT FOUND OR v_li.shared_by_all THEN
    RETURN false;
  END IF;
  SELECT power(10::numeric, public.currency_exponent(e.currency)) INTO v_pw FROM public.expenses e WHERE e.id = v_li.expense_id;
  SELECT coalesce(array_agg(DISTINCT cl.user_id ORDER BY cl.user_id), ARRAY[]::uuid[]) INTO v_existing
  FROM public.expense_item_claims cl WHERE cl.line_item_id = p_line_item_id AND cl.quantity_claimed - cl.leftover_quantity > 0;
  IF NOT EXISTS (SELECT 1 FROM unnest(v_existing) AS x WHERE x <> p_uid) THEN
    RETURN true;
  END IF;
  v_k := cardinality(v_existing);
  SELECT count(*) = v_k
         AND coalesce(array_agg(round((cl.quantity_claimed - cl.leftover_quantity) * 100)::bigint ORDER BY cl.user_id), ARRAY[]::bigint[])
             = public._receipt_even_split(round(v_li.quantity * 100)::bigint, v_k)
         AND coalesce(array_agg(round((cl.amount_owed - cl.leftover_amount) * v_pw)::bigint ORDER BY cl.user_id), ARRAY[]::bigint[])
             = public._receipt_even_split(round(v_li.total_amount * v_pw)::bigint, v_k)
    INTO v_equal
  FROM public.expense_item_claims cl WHERE cl.line_item_id = p_line_item_id AND cl.quantity_claimed - cl.leftover_quantity > 0;
  RETURN coalesce(v_equal, false);
END
$function$;

-- _receipt_claim_view(p_expense_id uuid, p_uid uuid) secdef=true anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public._receipt_claim_view(p_expense_id uuid, p_uid uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
$function$;

-- _receipt_default_deadline() secdef=false anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public._receipt_default_deadline()
 RETURNS timestamp with time zone
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT (date_trunc('day', now() AT TIME ZONE 'UTC') + interval '3 days' + interval '18 hours') AT TIME ZONE 'UTC'
$function$;

-- _receipt_even_split(p_total bigint, p_n integer) secdef=false anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public._receipt_even_split(p_total bigint, p_n integer)
 RETURNS bigint[]
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_base bigint;
  v_rem integer;
  v_out bigint[] := ARRAY[]::bigint[];
  i integer;
BEGIN
  IF p_n IS NULL OR p_n <= 0 THEN
    RETURN ARRAY[]::bigint[];
  END IF;
  v_base := floor(p_total::numeric / p_n)::bigint;
  v_rem := (p_total - v_base * p_n)::integer;
  FOR i IN 1..p_n LOOP
    v_out := v_out || (v_base + CASE WHEN i <= v_rem THEN 1 ELSE 0 END);
  END LOOP;
  RETURN v_out;
END
$function$;

-- _receipt_leftover_confirmed(p_expense_id uuid) secdef=false anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public._receipt_leftover_confirmed(p_expense_id uuid)
 RETURNS uuid[]
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT CASE
    WHEN (SELECT e.claims_sent_at IS NULL FROM public.expenses e WHERE e.id = p_expense_id) THEN public._receipt_tagged(p_expense_id)
    -- SENT: the people who said "That's everything" PLUS THE PAYER (they assigned their own items when sending; unclaimed items must stop landing on them). So leftovers
    -- go to the people who have not replied; if everyone incl. the payer is confirmed the plan's step 2 splits equally across everyone. An explicit choice of the payer
    -- (share mode 'payer', or 'person' = the payer) does not use this function and still wins.
    ELSE coalesce((SELECT array_agg(s.uid ORDER BY s.uid)
                   FROM (SELECT r.user_id AS uid FROM public.expense_claim_responses r WHERE r.expense_id = p_expense_id AND r.response = 'done'
                         UNION
                         SELECT e.paid_by FROM public.expenses e WHERE e.id = p_expense_id) s
                   WHERE s.uid = ANY (public._receipt_tagged(p_expense_id))), ARRAY[]::uuid[])
  END
$function$;

-- _receipt_leftover_distribute(p_expense_id uuid, p_people uuid[], p_amounts bigint[]) secdef=false anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public._receipt_leftover_distribute(p_expense_id uuid, p_people uuid[], p_amounts bigint[])
 RETURNS TABLE(line_item_id uuid, user_id uuid, amount_minor bigint, qty_h bigint)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
#variable_conflict use_column
DECLARE
  v_k integer := coalesce(cardinality(p_people), 0);
  v_line record;
  v_n integer;
  v_j integer := 0;
  v_total bigint;
  v_cum bigint[];
  v_a bigint[];
  v_q bigint[];
  v_fr numeric[];
  v_picked boolean[];
  v_pen bigint;
  v_pq bigint;
  v_sum bigint;
  v_best integer;
  v_bestd bigint;
  v_bestfr numeric;
  u integer;
BEGIN
  IF v_k = 0 THEN
    RETURN;
  END IF;
  SELECT coalesce(sum(l.remaining_minor), 0), count(*) INTO v_total, v_n
  FROM public._receipt_lines(p_expense_id, false) l WHERE l.remaining_minor > 0;
  IF v_n = 0 THEN
    RETURN;
  END IF;
  IF (SELECT coalesce(sum(x), 0) FROM unnest(p_amounts) x) IS DISTINCT FROM v_total THEN
    RAISE EXCEPTION 'Leftover amounts do not add up to the unclaimed value' USING ERRCODE = 'XX000';
  END IF;
  v_cum := array_fill(0::bigint, ARRAY[v_k]);

  FOR v_line IN
    SELECT l.line_item_id AS lid, l.remaining_minor AS r, l.remaining_qh AS rq
    FROM public._receipt_lines(p_expense_id, false) l
    WHERE l.remaining_minor > 0
    ORDER BY l.line_number, l.line_item_id
  LOOP
    v_j := v_j + 1;
    v_a := array_fill(0::bigint, ARRAY[v_k]);
    IF v_j = v_n THEN
      FOR u IN 1..v_k LOOP
        v_a[u] := p_amounts[u] - v_cum[u];
        -- Tripwire: the capped floor below keeps v_cum[u] <= p_amounts[u], so this can never be negative. A negative share would be
        -- silently dropped by the caller (over-claimed receipt), so stop the whole statement instead.
        IF v_a[u] < 0 THEN
          RAISE EXCEPTION 'Leftover share went negative (person %, line %)', u, v_j USING ERRCODE = 'XX000';
        END IF;
      END LOOP;
    ELSE
      v_sum := 0;
      FOR u IN 1..v_k LOOP
        -- Capped at what the person still has to receive: earlier lines' pennies can already have taken them past their proportional share.
        v_a[u] := least(floor(v_line.r::numeric * p_amounts[u] / v_total)::bigint, p_amounts[u] - v_cum[u]);
        v_sum := v_sum + v_a[u];
      END LOOP;
      v_pen := v_line.r - v_sum;
      WHILE v_pen > 0 LOOP
        v_best := 0;
        v_bestd := 0;
        FOR u IN 1..v_k LOOP
          IF p_amounts[u] - v_cum[u] - v_a[u] > v_bestd THEN
            v_best := u;
            v_bestd := p_amounts[u] - v_cum[u] - v_a[u];
          END IF;
        END LOOP;
        IF v_best = 0 THEN
          RAISE EXCEPTION 'Could not place a leftover penny' USING ERRCODE = 'XX000';
        END IF;
        v_a[v_best] := v_a[v_best] + 1;
        v_pen := v_pen - 1;
      END LOOP;
    END IF;

    -- quantity (hundredths) in proportion to the line's amounts
    v_q := array_fill(0::bigint, ARRAY[v_k]);
    v_fr := array_fill(0::numeric, ARRAY[v_k]);
    v_picked := array_fill(false, ARRAY[v_k]);
    v_sum := 0;
    FOR u IN 1..v_k LOOP
      IF v_a[u] > 0 THEN
        v_q[u] := floor(v_line.rq::numeric * v_a[u] / v_line.r)::bigint;
        v_fr[u] := v_line.rq::numeric * v_a[u] - v_q[u] * v_line.r;
        v_sum := v_sum + v_q[u];
      END IF;
    END LOOP;
    v_pq := v_line.rq - v_sum;
    WHILE v_pq > 0 LOOP
      v_best := 0;
      v_bestfr := -1;
      FOR u IN 1..v_k LOOP
        IF v_a[u] > 0 AND NOT v_picked[u] AND v_fr[u] > v_bestfr THEN
          v_best := u;
          v_bestfr := v_fr[u];
        END IF;
      END LOOP;
      EXIT WHEN v_best = 0;
      v_q[v_best] := v_q[v_best] + 1;
      v_picked[v_best] := true;
      v_pq := v_pq - 1;
    END LOOP;

    FOR u IN 1..v_k LOOP
      v_cum[u] := v_cum[u] + v_a[u];
      IF v_a[u] > 0 THEN
        line_item_id := v_line.lid;
        user_id := p_people[u];
        amount_minor := v_a[u];
        qty_h := v_q[u];
        RETURN NEXT;
      END IF;
    END LOOP;
  END LOOP;
END
$function$;

-- _receipt_leftover_place(p_expense_id uuid, p_dist jsonb) secdef=false anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public._receipt_leftover_place(p_expense_id uuid, p_dist jsonb)
 RETURNS TABLE(line_item_id uuid, user_id uuid, amount_minor bigint, qty_h bigint, kind text)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
#variable_conflict use_column
DECLARE
  v_pw numeric;
  r record;
  t record;
  v_rows jsonb := '[]'::jsonb;
  v_dust jsonb := '[]'::jsonb;
  v_left jsonb := '[]'::jsonb;
  v_has boolean;
  v_target uuid;
  v_allow bigint;
BEGIN
  SELECT power(10::numeric, public.currency_exponent(e.currency)) INTO v_pw FROM public.expenses e WHERE e.id = p_expense_id;
  IF v_pw IS NULL THEN
    RAISE EXCEPTION 'Expense not found' USING ERRCODE = 'P0002', HINT = 'not_found';
  END IF;

  -- pass 1: shares that can be a row (quantity, or the person already has a row on the line)
  FOR r IN
    SELECT x.line_item_id AS lid, x.user_id AS uid, x.amount_minor AS amt, x.qty_h AS qh
    FROM jsonb_to_recordset(coalesce(p_dist, '[]'::jsonb)) AS x(line_item_id uuid, user_id uuid, amount_minor bigint, qty_h bigint)
    JOIN public.expense_line_items li ON li.id = x.line_item_id
    ORDER BY li.line_number, x.user_id
  LOOP
    SELECT EXISTS (SELECT 1 FROM public.expense_item_claims cl
                   WHERE cl.line_item_id = r.lid AND cl.user_id = r.uid AND cl.quantity_claimed - cl.leftover_quantity > 0) INTO v_has;
    IF v_has OR r.qh > 0 THEN
      v_rows := v_rows || jsonb_build_object('l', r.lid, 'u', r.uid, 'a', r.amt, 'q', r.qh);
    ELSE
      v_dust := v_dust || jsonb_build_object('l', r.lid, 'u', r.uid, 'a', r.amt);
    END IF;
  END LOOP;

  -- pass 2: money-only shares of people with no row on that line
  FOR r IN
    SELECT (d ->> 'l')::uuid AS lid, (d ->> 'u')::uuid AS uid, (d ->> 'a')::bigint AS amt
    FROM jsonb_array_elements(v_dust) AS d
  LOOP
    SELECT cl.line_item_id INTO v_target
    FROM public.expense_item_claims cl
    JOIN public.expense_line_items li ON li.id = cl.line_item_id
    WHERE cl.expense_id = p_expense_id AND cl.user_id = r.uid AND cl.line_item_id <> r.lid
      AND cl.quantity_claimed - cl.leftover_quantity > 0
    ORDER BY cl.amount_owed - cl.leftover_amount DESC, li.line_number, cl.line_item_id
    LIMIT 1;
    IF v_target IS NULL THEN
      SELECT (e ->> 'l')::uuid INTO v_target
      FROM jsonb_array_elements(v_rows) AS e
      WHERE (e ->> 'u')::uuid = r.uid AND (e ->> 'l')::uuid <> r.lid
      ORDER BY (e ->> 'a')::bigint DESC, e ->> 'l'
      LIMIT 1;
    END IF;
    IF v_target IS NOT NULL THEN
      v_rows := v_rows || jsonb_build_object('l', v_target, 'u', r.uid, 'a', r.amt, 'q', 0);
    ELSE
      SELECT greatest(1, (SELECT count(*) FROM public.expense_item_claims cl WHERE cl.line_item_id = r.lid))
             + ceil(abs(round(li.total_amount * v_pw)) * 0.011 / nullif(li.quantity, 0))
        INTO v_allow
      FROM public.expense_line_items li WHERE li.id = r.lid;
      IF r.amt <= coalesce(v_allow, 0) THEN
        v_left := v_left || jsonb_build_object('l', r.lid, 'u', r.uid, 'a', r.amt);
      ELSE
        v_rows := v_rows || jsonb_build_object('l', r.lid, 'u', r.uid, 'a', r.amt, 'q', 1);
      END IF;
    END IF;
  END LOOP;

  FOR t IN
    SELECT (e ->> 'l')::uuid AS lid, (e ->> 'u')::uuid AS uid, sum((e ->> 'a')::bigint)::bigint AS amt, sum((e ->> 'q')::bigint)::bigint AS qh
    FROM jsonb_array_elements(v_rows) AS e
    GROUP BY 1, 2
    ORDER BY 1, 2
  LOOP
    line_item_id := t.lid; user_id := t.uid; amount_minor := t.amt; qty_h := t.qh; kind := 'row';
    RETURN NEXT;
  END LOOP;
  FOR t IN
    SELECT (e ->> 'l')::uuid AS lid, (e ->> 'u')::uuid AS uid, (e ->> 'a')::bigint AS amt FROM jsonb_array_elements(v_left) AS e
  LOOP
    line_item_id := t.lid; user_id := t.uid; amount_minor := t.amt; qty_h := 0; kind := 'dust';
    RETURN NEXT;
  END LOOP;
END
$function$;

-- _receipt_leftover_plan(p_expense_id uuid, p_confirmed uuid[]) secdef=false anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public._receipt_leftover_plan(p_expense_id uuid, p_confirmed uuid[])
 RETURNS TABLE(user_id uuid, amount_minor bigint, claimed_minor bigint)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
#variable_conflict use_column
DECLARE
  v_exp public.expenses;
  v_tagged uuid[];
  n integer;
  v_pw numeric;
  v_total bigint;
  v_even bigint;
  v_left bigint;
  v_claimed bigint[];
  v_room bigint[];
  v_alloc bigint[];
  v_active boolean[];
  v_cnt integer;
  v_changed boolean;
  v_share bigint[];
  v_snapR bigint;
  v_snapC integer;
  v_tmp bigint;
  v_sat boolean[];
  i integer;
  k integer;
BEGIN
  SELECT * INTO v_exp FROM public.expenses WHERE id = p_expense_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Expense not found' USING ERRCODE = 'P0002', HINT = 'not_found';
  END IF;
  v_tagged := public._receipt_tagged(p_expense_id);
  n := coalesce(cardinality(v_tagged), 0);
  IF n = 0 THEN
    RAISE EXCEPTION 'Nobody is tagged on this receipt' USING ERRCODE = '22023', HINT = 'not_tagged';
  END IF;
  v_pw := power(10::numeric, public.currency_exponent(v_exp.currency));
  v_total := round(v_exp.amount * v_pw)::bigint;
  v_even := greatest(0, floor(v_total::numeric / n))::bigint;
  SELECT coalesce(sum(l.remaining_minor), 0) INTO v_left FROM public._receipt_lines(p_expense_id, false) l;

  v_claimed := array_fill(0::bigint, ARRAY[n]);
  v_room := array_fill(0::bigint, ARRAY[n]);
  v_alloc := array_fill(0::bigint, ARRAY[n]);
  v_active := array_fill(false, ARRAY[n]);
  v_cnt := 0;
  FOR i IN 1..n LOOP
    SELECT coalesce(sum(round(cl.amount_owed * v_pw) - round(cl.leftover_amount * v_pw)), 0)::bigint INTO v_tmp
    FROM public.expense_item_claims cl
    WHERE cl.expense_id = p_expense_id AND cl.user_id = v_tagged[i];
    v_claimed[i] := v_tmp;
    v_room[i] := greatest(0, v_even - v_claimed[i]);
    IF NOT (v_tagged[i] = ANY (coalesce(p_confirmed, ARRAY[]::uuid[]))) THEN
      v_active[i] := true;
      v_cnt := v_cnt + 1;
    END IF;
  END LOOP;

  -- Step 1: water-filling over U (the people who have not confirmed). Anyone whose room is at most the current
  -- equal share keeps exactly their room; the excess moves to the rest; repeat until nobody is capped.
  WHILE v_left > 0 AND v_cnt > 0 LOOP
    v_changed := false;
    v_snapR := v_left;
    v_snapC := v_cnt;
    v_sat := array_fill(false, ARRAY[n]);
    FOR i IN 1..n LOOP
      IF v_active[i] AND v_room[i]::numeric * v_snapC <= v_snapR THEN
        v_sat[i] := true;
      END IF;
    END LOOP;
    FOR i IN 1..n LOOP
      IF v_sat[i] THEN
        v_alloc[i] := v_alloc[i] + v_room[i];
        v_left := v_left - v_room[i];
        v_active[i] := false;
        v_cnt := v_cnt - 1;
        v_changed := true;
      END IF;
    END LOOP;
    IF NOT v_changed THEN
      -- nobody is capped: the rest of U splits what is left equally (largest remainder, lowest user_id first)
      v_share := public._receipt_even_split(v_left, v_cnt);
      k := 0;
      FOR i IN 1..n LOOP
        IF v_active[i] THEN
          k := k + 1;
          v_alloc[i] := v_alloc[i] + v_share[k];
        END IF;
      END LOOP;
      v_left := 0;
    END IF;
  END LOOP;

  -- Step 2: whatever is still left (U empty, or everyone in U was capped) is shared by everyone on the receipt.
  IF v_left > 0 THEN
    v_share := public._receipt_even_split(v_left, n);
    FOR i IN 1..n LOOP
      v_alloc[i] := v_alloc[i] + v_share[i];
    END LOOP;
    v_left := 0;
  END IF;

  FOR i IN 1..n LOOP
    IF v_alloc[i] > 0 THEN
      user_id := v_tagged[i];
      amount_minor := v_alloc[i];
      claimed_minor := v_claimed[i];
      RETURN NEXT;
    END IF;
  END LOOP;
END
$function$;

-- _receipt_lines(p_expense_id uuid, p_include_leftover boolean) secdef=false anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public._receipt_lines(p_expense_id uuid, p_include_leftover boolean)
 RETURNS TABLE(line_item_id uuid, line_number integer, total_minor bigint, qty_h bigint, claimed_minor bigint, claimed_qh bigint, remaining_minor bigint, remaining_qh bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT li.id, li.line_number, t.total_minor, t.qty_h,
         coalesce(c.m, 0)::bigint, coalesce(c.q, 0)::bigint,
         greatest(0, t.total_minor - coalesce(c.m, 0))::bigint,
         greatest(0, t.qty_h - coalesce(c.q, 0))::bigint
  FROM public.expenses e
  JOIN public.expense_line_items li ON li.expense_id = e.id
  CROSS JOIN LATERAL (SELECT power(10::numeric, public.currency_exponent(e.currency)) AS pw) p
  CROSS JOIN LATERAL (
    SELECT round(li.total_amount * p.pw)::bigint AS total_minor, round(li.quantity * 100)::bigint AS qty_h
  ) t
  LEFT JOIN LATERAL (
    SELECT sum(round(cl.amount_owed * p.pw) - CASE WHEN p_include_leftover THEN 0 ELSE round(cl.leftover_amount * p.pw) END) AS m,
           sum(round(cl.quantity_claimed * 100) - CASE WHEN p_include_leftover THEN 0 ELSE round(cl.leftover_quantity * 100) END) AS q
    FROM public.expense_item_claims cl
    WHERE cl.line_item_id = li.id
  ) c ON true
  WHERE e.id = p_expense_id
$function$;

-- _receipt_refresh_status(p_expense_id uuid) secdef=true anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public._receipt_refresh_status(p_expense_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_all boolean;
  v_any boolean;
  v_new public.expense_status;
  v_cur public.expense_status;
BEGIN
  SELECT e.status INTO v_cur FROM public.expenses e WHERE e.id = p_expense_id;
  IF v_cur IS NULL OR v_cur::text NOT IN ('unallocated', 'pending_allocation', 'allocated') THEN
    RETURN v_cur::text;
  END IF;
  SELECT EXISTS (SELECT 1 FROM public.expense_item_claims cl WHERE cl.expense_id = p_expense_id) INTO v_any;
  SELECT NOT EXISTS (
    SELECT 1 FROM public.expense_line_items li
    WHERE li.expense_id = p_expense_id AND li.total_amount > 0
      AND li.quantity - coalesce((SELECT sum(cl.quantity_claimed) FROM public.expense_item_claims cl WHERE cl.line_item_id = li.id), 0) > 0.011
  ) INTO v_all;
  v_new := CASE WHEN NOT v_any THEN 'unallocated'::public.expense_status
                WHEN v_all THEN 'allocated'::public.expense_status
                ELSE 'pending_allocation'::public.expense_status END;
  IF v_new IS DISTINCT FROM v_cur THEN
    UPDATE public.expenses SET status = v_new WHERE id = p_expense_id;
  END IF;
  RETURN v_new::text;
END
$function$;

-- _receipt_reshare_mode(p_expense_id uuid) secdef=false anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public._receipt_reshare_mode(p_expense_id uuid)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT CASE WHEN e.leftover_mode IS NULL THEN 'everyone'
              WHEN e.leftover_mode = 'person' AND NOT coalesce(e.leftover_user_id = ANY (public._receipt_tagged(e.id)), false) THEN 'everyone'
              ELSE 'same' END
  FROM public.expenses e WHERE e.id = p_expense_id
$function$;

-- _receipt_resplit_table_items(p_expense_id uuid) secdef=true anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public._receipt_resplit_table_items(p_expense_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_exp public.expenses;
  v_tagged uuid[];
  v_k integer;
  v_pw numeric;
  v_li public.expense_line_items;
  v_qs bigint[];
  v_as bigint[];
  v_prev jsonb;
  v_n integer := 0;
  v_old_skip text;
  v_exact boolean;
  v_prevamt jsonb;
  v_old numeric;
  i integer;
BEGIN
  SELECT * INTO v_exp FROM public.expenses WHERE id = p_expense_id;
  IF NOT FOUND OR NOT EXISTS (SELECT 1 FROM public.expense_line_items l WHERE l.expense_id = p_expense_id AND l.shared_by_all) THEN
    RETURN 0;
  END IF;
  v_tagged := public._receipt_tagged(p_expense_id);
  v_k := coalesce(cardinality(v_tagged), 0);
  IF v_k = 0 THEN
    RETURN 0;
  END IF;
  v_pw := power(10::numeric, public.currency_exponent(v_exp.currency));
  v_old_skip := current_setting('receipt.skip_done_clear', true);
  PERFORM set_config('receipt.skip_done_clear', 'on', true);
  FOR v_li IN SELECT * FROM public.expense_line_items l WHERE l.expense_id = p_expense_id AND l.shared_by_all ORDER BY l.line_number LOOP
    IF v_k > round(v_li.quantity * 100) THEN
      CONTINUE;
    END IF;
    v_qs := public._receipt_even_split(round(v_li.quantity * 100)::bigint, v_k);
    v_as := public._receipt_even_split(round(v_li.total_amount * v_pw)::bigint, v_k);
    SELECT (SELECT count(*) FROM public.expense_item_claims c WHERE c.line_item_id = v_li.id) = v_k
           AND NOT EXISTS (SELECT 1 FROM unnest(v_tagged) WITH ORDINALITY AS u(uid, ord)
                           LEFT JOIN public.expense_item_claims c ON c.line_item_id = v_li.id AND c.user_id = u.uid
                           WHERE c.id IS NULL OR round(c.quantity_claimed * 100) <> v_qs[u.ord] OR round(c.amount_owed * v_pw) <> v_as[u.ord]
                              OR c.leftover_quantity <> 0 OR c.leftover_amount <> 0)
      INTO v_exact;
    IF v_exact THEN
      CONTINUE;
    END IF;
    SELECT coalesce(jsonb_object_agg(c.user_id::text, to_jsonb(coalesce(c.created_by, c.user_id))), '{}'::jsonb) INTO v_prev
    FROM public.expense_item_claims c WHERE c.line_item_id = v_li.id AND c.quantity_claimed - c.leftover_quantity > 0;
    SELECT coalesce(jsonb_object_agg(c.user_id::text, to_jsonb(c.amount_owed - c.leftover_amount)), '{}'::jsonb) INTO v_prevamt FROM public.expense_item_claims c WHERE c.line_item_id = v_li.id;
    DELETE FROM public.expense_item_claims WHERE line_item_id = v_li.id;
    FOR i IN 1..v_k LOOP
      INSERT INTO public.expense_item_claims (line_item_id, user_id, expense_id, quantity_claimed, amount_owed, source, created_by)
      VALUES (v_li.id, v_tagged[i], p_expense_id, v_qs[i]::numeric / 100, v_as[i]::numeric / v_pw, 'shared',
              CASE WHEN v_prev ? v_tagged[i]::text THEN (v_prev ->> v_tagged[i]::text)::uuid ELSE v_exp.paid_by END);
      -- a person who already had a share of this table item and now pays MORE of it (someone was removed / said "I wasn't there"): an activity entry, no email
      v_old := (v_prevamt ->> v_tagged[i]::text)::numeric;
      IF v_old IS NOT NULL AND v_as[i]::numeric / v_pw > v_old THEN
        INSERT INTO public.activity_feed (trip_id, actor, verb, entity, metadata)
        VALUES (v_exp.trip_id, auth.uid(), 'receipt_table_share_changed',
                jsonb_build_object('type', 'expense', 'id', p_expense_id, 'label', v_exp.description),
                jsonb_build_object('line_item_id', v_li.id, 'line', v_li.name_original, 'user_id', v_tagged[i], 'from', v_old, 'to', v_as[i]::numeric / v_pw,
                                   'currency', v_exp.currency));
      END IF;
    END LOOP;
    v_n := v_n + 1;
  END LOOP;
  PERFORM set_config('receipt.skip_done_clear', coalesce(v_old_skip, ''), true);
  RETURN v_n;
END
$function$;

-- _receipt_response_state(p_expense_id uuid, p_user_id uuid) secdef=true anon=false auth=true cfg=search_path=public, pg_temp acl={postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public._receipt_response_state(p_expense_id uuid, p_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_exp public.expenses;
  v_frozen boolean;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public._expense_trip_member(p_expense_id, auth.uid()) THEN
    RETURN NULL;
  END IF;
  SELECT * INTO v_exp FROM public.expenses WHERE id = p_expense_id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  SELECT t.settlement_snapshot IS NOT NULL INTO v_frozen FROM public.trips t WHERE t.id = v_exp.trip_id;
  RETURN jsonb_build_object(
    'frozen', coalesce(v_frozen, false),
    'closed', v_exp.claims_closed_at IS NOT NULL,
    'deadline_passed', v_exp.claims_closed_at IS NULL AND v_exp.claims_sent_at IS NOT NULL AND v_exp.claim_deadline IS NOT NULL AND v_exp.claim_deadline <= now(),
    'is_payer', v_exp.paid_by = p_user_id,
    'has_own_claims', EXISTS (SELECT 1 FROM public.expense_item_claims cl JOIN public.expense_line_items li ON li.id = cl.line_item_id AND NOT li.shared_by_all
                              WHERE cl.expense_id = p_expense_id AND cl.user_id = p_user_id AND cl.quantity_claimed - cl.leftover_quantity > 0),
    'holds_chosen_leftover', v_exp.leftover_mode = 'person' AND v_exp.leftover_user_id = p_user_id
                             AND EXISTS (SELECT 1 FROM public.expense_item_claims cl WHERE cl.expense_id = p_expense_id AND cl.user_id = p_user_id
                                         AND (cl.leftover_quantity > 0 OR cl.leftover_amount > 0)));
END
$function$;

-- _receipt_strip_leftovers(p_expense_id uuid) secdef=false anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public._receipt_strip_leftovers(p_expense_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_deleted integer;
  v_updated integer;
BEGIN
  DELETE FROM public.expense_item_claims
   WHERE expense_id = p_expense_id AND (leftover_quantity > 0 OR leftover_amount > 0) AND quantity_claimed - leftover_quantity <= 0;
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  UPDATE public.expense_item_claims
     SET quantity_claimed = quantity_claimed - leftover_quantity,
         amount_owed = amount_owed - leftover_amount,
         leftover_quantity = 0,
         leftover_amount = 0
   WHERE expense_id = p_expense_id AND (leftover_quantity > 0 OR leftover_amount > 0);
  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_deleted + v_updated;
END
$function$;

-- _receipt_sync_token_expiry(p_expense_id uuid) secdef=true anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public._receipt_sync_token_expiry(p_expense_id uuid)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  UPDATE public.receipt_claim_tokens t
     SET expires_at = greatest(now() + interval '1 hour', coalesce((SELECT e.claim_deadline FROM public.expenses e WHERE e.id = p_expense_id), now()) + interval '7 days')
   WHERE t.expense_id = p_expense_id AND t.used_at IS NULL
$function$;

-- _receipt_tagged(p_expense_id uuid) secdef=false anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public._receipt_tagged(p_expense_id uuid)
 RETURNS uuid[]
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT coalesce(array_agg(s.uid ORDER BY s.uid), ARRAY[]::uuid[])
  FROM (
      SELECT x AS uid
      FROM public.expenses e, unnest(e.participant_ids) AS x
      WHERE e.id = p_expense_id AND coalesce(cardinality(e.participant_ids), 0) > 0
        AND EXISTS (SELECT 1 FROM public.trip_participants tp WHERE tp.trip_id = e.trip_id AND tp.user_id = x)
      UNION
      SELECT tp.user_id AS uid
      FROM public.expenses e
      JOIN public.trips t ON t.id = e.trip_id
      JOIN public.trip_participants tp ON tp.trip_id = e.trip_id AND coalesce(tp.active, true)
      WHERE e.id = p_expense_id AND coalesce(cardinality(e.participant_ids), 0) = 0
        AND (
          NOT coalesce(t.confirmation_enabled, false)
          OR (
            coalesce(tp.confirmation_status::text, '') NOT IN ('declined', 'cancelled')
            AND (
              tp.confirmation_status::text = 'confirmed'
              OR NOT EXISTS (
                SELECT 1 FROM public.trip_participants o
                WHERE o.trip_id = e.trip_id AND coalesce(o.active, true) AND o.confirmation_status::text = 'confirmed')
            )
          )
        )
      UNION
      -- Anyone who holds a claim of their OWN (quantity beyond the derived leftover part) on the receipt and has a trip_participants row is ALWAYS tagged, whether or not the receipt has an
      -- explicit list: a "No reply yet" person or someone who has since left must not be locked out of (or silently dropped from) their own claim.
      SELECT cl.user_id AS uid
      FROM public.expense_item_claims cl
      JOIN public.expense_line_items cli ON cli.id = cl.line_item_id
      JOIN public.expenses e ON e.id = cl.expense_id
      JOIN public.trip_participants tp ON tp.trip_id = e.trip_id AND tp.user_id = cl.user_id
      WHERE cl.expense_id = p_expense_id AND cl.quantity_claimed - cl.leftover_quantity > 0
        -- PHASE 2: a TABLE-item share (derived) keeps a person on the receipt only when the receipt has NO explicit list; with an explicit list, the list decides
        -- (the payer removing someone from the list is the explicit act that moves their table share). Not replying never changes anything.
        AND (NOT cli.shared_by_all OR coalesce(cardinality(e.participant_ids), 0) = 0)
      UNION
      -- The payer is always on a receipt that has no explicit list (with an explicit list, the list is exactly who the payer chose).
      SELECT e.paid_by AS uid
      FROM public.expenses e
      WHERE e.id = p_expense_id AND coalesce(cardinality(e.participant_ids), 0) = 0
  ) s
  WHERE NOT EXISTS (
    SELECT 1 FROM public.expense_claim_responses r
    WHERE r.expense_id = p_expense_id AND r.user_id = s.uid AND r.response = 'not_there'
      AND s.uid IS DISTINCT FROM (SELECT e2.paid_by FROM public.expenses e2 WHERE e2.id = p_expense_id)
      AND NOT EXISTS (SELECT 1 FROM public.expense_item_claims c2 JOIN public.expense_line_items l2 ON l2.id = c2.line_item_id AND NOT l2.shared_by_all
                      WHERE c2.expense_id = p_expense_id AND c2.user_id = s.uid AND c2.quantity_claimed - c2.leftover_quantity > 0))
$function$;

-- _receipt_token_lookup(p_hash text) secdef=true anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public._receipt_token_lookup(p_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  tok public.receipt_claim_tokens;
BEGIN
  IF p_hash IS NULL OR p_hash = '' THEN
    RETURN jsonb_build_object('result', 'not_found');
  END IF;
  SELECT * INTO tok FROM public.receipt_claim_tokens t WHERE t.token_hash = p_hash;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('result', 'not_found');
  END IF;
  RETURN jsonb_build_object(
    'result', CASE WHEN tok.used_at IS NOT NULL THEN 'revoked'
                   WHEN NOT EXISTS (SELECT 1 FROM public.expenses e JOIN public.trip_participants tp ON tp.trip_id = e.trip_id AND tp.user_id = tok.user_id
                                    WHERE e.id = tok.expense_id
                                      AND ((coalesce(tp.active, true) AND coalesce(tp.confirmation_status::text, '') NOT IN ('declined', 'cancelled'))
                                           OR tok.user_id = ANY (coalesce(e.participant_ids, ARRAY[]::uuid[])))) THEN 'revoked'   -- an explicit list wins
                   WHEN tok.expires_at <= now() THEN 'expired' ELSE 'ok' END,
    'expense_id', tok.expense_id, 'user_id', tok.user_id);
END
$function$;

-- _receipt_token_name(p_user uuid) secdef=true anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public._receipt_token_name(p_user uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT coalesce(nullif(btrim(u.first_name), ''), nullif(split_part(btrim(coalesce(u.full_name, '')), ' ', 1), ''), 'Someone')
  FROM public.users u WHERE u.id = p_user
$function$;

-- _reitemize_num(p_el jsonb, p_key text, p_scale integer, p_default numeric) secdef=false anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public._reitemize_num(p_el jsonb, p_key text, p_scale integer, p_default numeric)
 RETURNS numeric
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_raw jsonb := p_el -> p_key;
  x numeric;
BEGIN
  IF v_raw IS NULL OR jsonb_typeof(v_raw) = 'null' THEN
    IF p_default IS NULL THEN
      RAISE EXCEPTION 'Each line needs %', p_key USING ERRCODE = '22023', HINT = 'bad_line';
    END IF;
    RETURN p_default;
  END IF;
  IF jsonb_typeof(v_raw) NOT IN ('number', 'string') THEN
    RAISE EXCEPTION '% must be a number', p_key USING ERRCODE = '22023', HINT = 'bad_line';
  END IF;
  x := (p_el ->> p_key)::numeric;
  IF x < 0 OR x >= 100000000 OR round(x, p_scale) <> x THEN
    RAISE EXCEPTION '% is not a valid amount for this currency', p_key USING ERRCODE = '22023', HINT = 'bad_line';
  END IF;
  RETURN x;
END
$function$;

-- _settlement_can_manage(p_trip_id uuid, p_uid uuid) secdef=true anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public._settlement_can_manage(p_trip_id uuid, p_uid uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT p_uid IS NOT NULL AND (
    EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_uid AND u.role = 'admin')
    OR EXISTS (
      SELECT 1 FROM public.trip_participants o
      WHERE o.trip_id = p_trip_id AND o.user_id = p_uid
        AND o.role = 'organizer'::public.participant_role AND o.active
    )
    OR EXISTS (SELECT 1 FROM public.trips t WHERE t.id = p_trip_id AND t.created_by = p_uid)
  )
$function$;

-- _trip_frozen_for_write(p_trip_id uuid) secdef=true anon=false auth=true cfg=search_path=public, pg_temp acl={postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public._trip_frozen_for_write(p_trip_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_frozen boolean;
BEGIN
  SELECT t.settlement_snapshot IS NOT NULL INTO v_frozen FROM public.trips t WHERE t.id = p_trip_id FOR SHARE;
  RETURN coalesce(v_frozen, false);
END
$function$;

-- _trip_overclaimed_receipts(p_trip_id uuid) secdef=false anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public._trip_overclaimed_receipts(p_trip_id uuid)
 RETURNS TABLE(expense_id uuid, description text, overclaimed_minor bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH l AS (
    SELECT e.id AS eid, e.description, li.quantity,
           round(li.total_amount * power(10::numeric, public.currency_exponent(e.currency)))::bigint AS tot,
           coalesce(sum(round(c.amount_owed * power(10::numeric, public.currency_exponent(e.currency)))), 0)::bigint AS cm,
           coalesce(sum(c.quantity_claimed), 0) AS cq,
           count(c.id) AS nrows
    FROM public.expenses e
    JOIN public.expense_line_items li ON li.expense_id = e.id
    LEFT JOIN public.expense_item_claims c ON c.line_item_id = li.id
    WHERE e.trip_id = p_trip_id AND coalesce(e.ai_parsed, false) AND e.status IS NOT NULL
    GROUP BY e.id, e.description, e.currency, li.id, li.quantity, li.total_amount)
  SELECT l.eid, l.description, sum(l.cm - l.tot)::bigint
  FROM l
  WHERE l.quantity > 0 AND l.tot > 0 AND l.cq - l.quantity > 0.011
    AND l.cm - l.tot > greatest(1, l.nrows) + ceil(abs(l.tot) * 0.011 / nullif(l.quantity, 0))
  GROUP BY l.eid, l.description
$function$;

-- _trip_unclaimed_receipts(p_trip_id uuid) secdef=false anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public._trip_unclaimed_receipts(p_trip_id uuid)
 RETURNS TABLE(expense_id uuid, description text, unclaimed_minor bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH e AS (
    SELECT e.id, e.description, e.amount,
           power(10::numeric, public.currency_exponent(e.currency)) AS pw,
           CASE WHEN e.currency = t.base_currency OR e.fx_rate IS NULL THEN 1::numeric ELSE e.fx_rate END AS rate,
           power(10::numeric, public.currency_exponent(
             CASE WHEN e.currency = t.base_currency OR e.fx_rate IS NULL THEN e.currency ELSE t.base_currency END)) AS bpw,
           (e.currency = t.base_currency OR e.fx_rate IS NULL) AS same_unit
    FROM public.expenses e
    JOIN public.trips t ON t.id = e.trip_id
    WHERE e.trip_id = p_trip_id AND coalesce(e.ai_parsed, false) AND e.status IS NOT NULL
      AND EXISTS (SELECT 1 FROM public.expense_line_items li WHERE li.expense_id = e.id)),
  l AS (
    SELECT e.id AS eid, li.quantity,
           round(li.total_amount * e.pw)::bigint AS tot,
           coalesce(sum(round(c.amount_owed * e.pw)), 0)::bigint AS cm,
           coalesce(sum(round(c.amount_owed * e.rate * e.bpw)), 0)::bigint AS cb,
           coalesce(sum(c.quantity_claimed), 0) AS cq,
           count(c.id) AS nrows
    FROM e JOIN public.expense_line_items li ON li.expense_id = e.id
    LEFT JOIN public.expense_item_claims c ON c.line_item_id = li.id
    GROUP BY e.id, li.id, li.quantity, li.total_amount, e.pw, e.rate, e.bpw),
  r AS (
    SELECT eid,
           coalesce(sum(CASE WHEN tot - cm > 0 AND quantity > 0
                              AND (quantity - cq > 0.011
                                   OR tot - cm > greatest(1, nrows) + ceil(abs(tot) * 0.011 / nullif(quantity, 0)))
                             THEN tot - cm ELSE 0 END), 0)::bigint AS real_minor,
           coalesce(sum(cb), 0)::bigint AS claimed_base,
           coalesce(sum(cm), 0)::bigint AS claimed_own
    FROM l GROUP BY eid),
  n AS (
    SELECT e.id, e.description, r.real_minor,
           least(CASE WHEN e.same_unit THEN r.real_minor
                      ELSE round(greatest(0, least(r.real_minor, round(e.amount * e.pw)::bigint - r.claimed_own)) / e.pw * e.rate * e.bpw)::bigint END,
                 round(e.amount * e.rate * e.bpw)::bigint - r.claimed_base) AS net_base
    FROM e JOIN r ON r.eid = e.id)
  SELECT n.id, n.description, n.real_minor::bigint
  FROM n
  WHERE n.net_base > 0
$function$;

-- admin_ai_usage_summary(p_days integer) secdef=true anon=false auth=true cfg=search_path=public, pg_temp acl={postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.admin_ai_usage_summary(p_days integer DEFAULT 30)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_days integer := least(180, greatest(1, coalesce(p_days, 30)));
  v_from timestamptz;
  v_usage jsonb;
  v_actions jsonb;
BEGIN
  IF v_uid IS NULL OR NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = v_uid AND u.role::text = 'admin') THEN
    RAISE EXCEPTION 'Site admins only' USING ERRCODE = '42501', HINT = 'forbidden';
  END IF;
  v_from := date_trunc('day', now()) - make_interval(days => v_days - 1);
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'day', x.day, 'function_name', x.function_name, 'model', x.model, 'calls', x.calls,
           'input_tokens', x.i, 'output_tokens', x.o, 'cache_read_tokens', x.cr, 'cache_write_tokens', x.cw,
           'cache_read_share', CASE WHEN x.i + x.cr + x.cw > 0 THEN round(x.cr::numeric / (x.i + x.cr + x.cw), 4) ELSE 0 END,
           'cost_usd', round(x.cost, 4)) ORDER BY x.day DESC, x.cost DESC), '[]'::jsonb)
    INTO v_usage
  FROM (SELECT (u.created_at AT TIME ZONE 'UTC')::date AS day, u.function_name, u.model, count(*) AS calls,
               coalesce(sum(u.input_tokens), 0) AS i, coalesce(sum(u.output_tokens), 0) AS o,
               coalesce(sum(u.cache_read_tokens), 0) AS cr, coalesce(sum(u.cache_write_tokens), 0) AS cw, coalesce(sum(u.estimated_cost_usd), 0) AS cost
        FROM public.ai_usage u WHERE u.created_at >= v_from GROUP BY 1, 2, 3) x;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'kind', a.kind, 'proposed', a.n, 'started', a.started, 'done', a.done, 'failed', a.failed, 'dismissed', a.dismissed, 'expired', a.expired, 'edited', a.edited) ORDER BY a.n DESC, a.kind), '[]'::jsonb)
    INTO v_actions
  FROM (SELECT c.kind, count(*) AS n, count(*) FILTER (WHERE c.started_at IS NOT NULL) AS started, count(*) FILTER (WHERE c.status = 'done') AS done,
               count(*) FILTER (WHERE c.status = 'failed') AS failed, count(*) FILTER (WHERE c.status = 'dismissed') AS dismissed,
               count(*) FILTER (WHERE c.status = 'expired') AS expired, count(*) FILTER (WHERE c.status = 'edited_elsewhere' OR c.edited) AS edited
        FROM public.chat_actions c WHERE c.created_at >= v_from GROUP BY c.kind) a;
  RETURN jsonb_build_object('days', v_days, 'generated_at', now(), 'usage', v_usage, 'actions', v_actions);
END
$function$;

-- admin_get_chat_settings() secdef=true anon=false auth=true cfg=search_path=public, pg_temp acl={postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.admin_get_chat_settings()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF NOT public._chat_is_site_admin(auth.uid()) THEN
    RAISE EXCEPTION 'Site admins only' USING ERRCODE = '42501', HINT = 'forbidden';
  END IF;
  RETURN public._chat_admin_json();
END
$function$;

-- admin_set_chat_settings(p_mode text, p_actions_scope text) secdef=true anon=false auth=true cfg=search_path=public, pg_temp acl={postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.admin_set_chat_settings(p_mode text, p_actions_scope text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF NOT public._chat_is_site_admin(v_uid) THEN
    RAISE EXCEPTION 'Site admins only' USING ERRCODE = '42501', HINT = 'forbidden';
  END IF;
  IF p_mode IS NOT NULL AND p_mode NOT IN ('off', 'answers', 'actions') THEN
    RAISE EXCEPTION 'mode must be off, answers or actions' USING ERRCODE = '22023', HINT = 'invalid';
  END IF;
  IF p_actions_scope IS NOT NULL AND p_actions_scope NOT IN ('upcoming', 'all') THEN
    RAISE EXCEPTION 'actions_scope must be upcoming or all' USING ERRCODE = '22023', HINT = 'invalid';
  END IF;
  INSERT INTO public.chat_site_settings (id, mode, actions_scope, updated_by, updated_at) VALUES (true, coalesce(p_mode, 'actions'), coalesce(p_actions_scope, 'upcoming'), v_uid, now())
    ON CONFLICT (id) DO UPDATE SET mode = coalesce(p_mode, public.chat_site_settings.mode), actions_scope = coalesce(p_actions_scope, public.chat_site_settings.actions_scope), updated_by = v_uid, updated_at = now();
  RETURN public._chat_admin_json();
END
$function$;

-- after_claim_response() secdef=true anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres}
CREATE OR REPLACE FUNCTION public.after_claim_response()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  -- inside another trigger (an FK cascade from a deleted expense or user, the done-clearing trigger): nothing to do
  IF pg_trigger_depth() > 1 THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.response = OLD.response THEN
    RETURN NULL;
  END IF;
  IF (TG_OP <> 'DELETE' AND NEW.response = 'not_there') OR (TG_OP <> 'INSERT' AND OLD.response = 'not_there') THEN
    PERFORM public._receipt_after_tagged_change(CASE WHEN TG_OP = 'DELETE' THEN OLD.expense_id ELSE NEW.expense_id END);
  END IF;
  RETURN NULL;
END
$function$;

-- apply_receipt_deadline(p_expense_id uuid, p_preview boolean) secdef=true anon=false auth=true cfg=search_path=public, pg_temp acl={postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.apply_receipt_deadline(p_expense_id uuid, p_preview boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_service boolean := (auth.uid() IS NULL AND coalesce(auth.role(), '') = 'service_role');
  v_exp public.expenses;
  v_res jsonb;
  v_mode text;
  v_closed timestamptz;
  v_early boolean;
  v_notices boolean;
  v_notify jsonb;
  v_hint text;
  v_out jsonb;
  v_old_skip text;
BEGIN
  BEGIN
    v_exp := public._receipt_begin(p_expense_id, true);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_hint = PG_EXCEPTION_HINT;
    IF v_hint = 'not_itemised' THEN
      RETURN jsonb_build_object('applied', false, 'already_applied', false, 'skipped', 'not_itemised', 'expense_id', p_expense_id, 'preview', coalesce(p_preview, false));
    END IF;
    RAISE;
  END;
  SELECT coalesce(t.receipt_notices_enabled, true) INTO v_notices FROM public.trips t WHERE t.id = v_exp.trip_id;
  IF v_exp.claims_closed_at IS NOT NULL THEN
    RETURN jsonb_build_object(
      'applied', false, 'already_applied', true, 'expense_id', p_expense_id, 'trip_id', v_exp.trip_id, 'title', v_exp.description,
      'currency', v_exp.currency, 'closed_at', v_exp.claims_closed_at, 'notify_user_ids', '[]'::jsonb, 'notices_enabled', v_notices,
      'preview', coalesce(p_preview, false),
      'people', (SELECT coalesce(jsonb_agg(jsonb_build_object('user_id', x.uid, 'amount', x.amt) ORDER BY x.uid), '[]'::jsonb)
                 FROM (SELECT cl.user_id AS uid, sum(cl.leftover_amount) AS amt FROM public.expense_item_claims cl
                       WHERE cl.expense_id = p_expense_id GROUP BY cl.user_id HAVING sum(cl.leftover_amount) > 0) x));
  END IF;
  v_early := v_exp.claim_deadline IS NULL OR v_exp.claim_deadline > now();
  IF v_service AND (v_exp.claims_sent_at IS NULL OR v_early) THEN
    RETURN jsonb_build_object('applied', false, 'already_applied', false, 'expense_id', p_expense_id,
                              'reason', CASE WHEN v_exp.claims_sent_at IS NULL THEN 'not_sent' ELSE 'not_due' END,
                              'claim_deadline', v_exp.claim_deadline, 'preview', coalesce(p_preview, false));
  END IF;

  v_mode := public._receipt_reshare_mode(p_expense_id);
  BEGIN
    v_old_skip := current_setting('receipt.skip_done_clear', true);
    PERFORM set_config('receipt.skip_done_clear', 'on', true);
    PERFORM public._receipt_resplit_table_items(p_expense_id);
    v_res := public.share_receipt_leftovers(p_expense_id, v_mode);
    UPDATE public.expenses SET claims_closed_at = now() WHERE id = p_expense_id RETURNING claims_closed_at INTO v_closed;
    PERFORM set_config('receipt.skip_done_clear', coalesce(v_old_skip, ''), true);

    SELECT coalesce(jsonb_agg(p.value -> 'user_id'), '[]'::jsonb) INTO v_notify
    FROM jsonb_array_elements(coalesce(v_res -> 'people', '[]'::jsonb)) AS p(value)
    WHERE (p.value ->> 'amount')::numeric > 0 AND (p.value ->> 'user_id')::uuid IS DISTINCT FROM v_uid;

    INSERT INTO public.activity_feed (trip_id, actor, verb, entity, metadata)
    VALUES (v_exp.trip_id, v_uid, 'receipt_deadline_applied',
            jsonb_build_object('type', 'expense', 'id', p_expense_id, 'label', v_exp.description),
            jsonb_build_object('mode', v_res ->> 'mode', 'early', v_early, 'unclaimed_total', v_res -> 'unclaimed_total',
                               'people', v_res -> 'people', 'confirmed_user_ids', v_res -> 'confirmed_user_ids'));

    v_out := jsonb_build_object(
      'applied', true, 'already_applied', false, 'expense_id', p_expense_id, 'trip_id', v_exp.trip_id, 'title', v_exp.description,
      'currency', v_exp.currency, 'mode', v_res ->> 'mode', 'early', v_early, 'closed_at', v_closed, 'preview', coalesce(p_preview, false),
      'unclaimed_total', v_res -> 'unclaimed_total', 'kept_by_payer', v_res -> 'kept_by_payer', 'even_share', v_res -> 'even_share',
      'confirmed_user_ids', v_res -> 'confirmed_user_ids', 'people', v_res -> 'people',
      'leftover_user_id', (SELECT e.leftover_user_id FROM public.expenses e WHERE e.id = p_expense_id),
      'notices_enabled', v_notices, 'notify_user_ids', CASE WHEN v_notices THEN v_notify ELSE '[]'::jsonb END);
    IF coalesce(p_preview, false) THEN
      RAISE EXCEPTION 'preview rollback' USING ERRCODE = 'RB001';
    END IF;
  EXCEPTION WHEN SQLSTATE 'RB001' THEN
    NULL;   -- preview: everything above is rolled back (incl. the table-item re-split); v_out already holds the answer
  END;
  RETURN v_out;
END
$function$;

-- assert_can_manage_trip(p_trip_id uuid, p_user_id uuid) secdef=true anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.assert_can_manage_trip(p_trip_id uuid, p_user_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;
  IF NOT (
    public.is_admin(p_user_id)
    OR EXISTS (
      SELECT 1 FROM public.trip_participants o
      WHERE o.trip_id = p_trip_id AND o.user_id = p_user_id
        AND o.role = 'organizer'::public.participant_role AND o.active
    )
    OR EXISTS (SELECT 1 FROM public.trips t WHERE t.id = p_trip_id AND t.created_by = p_user_id)
  ) THEN
    RAISE EXCEPTION 'Only trip organizers and admins can do this'
      USING ERRCODE = '42501', HINT = 'not_organizer';
  END IF;
END;
$function$;

-- assign_user_to_trip(p_invitation_id uuid, p_user_id uuid) secdef=true anon=true auth=true cfg=search_path=public acl={=X/postgres,postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.assign_user_to_trip(p_invitation_id uuid, p_user_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_trip_id UUID;
BEGIN
  -- Get the trip_id from the invitation
  SELECT trip_id INTO v_trip_id
  FROM invitations
  WHERE id = p_invitation_id
    AND used_by = p_user_id;
  
  -- If invitation has a trip_id, add user as participant
  IF v_trip_id IS NOT NULL THEN
    INSERT INTO trip_participants (trip_id, user_id, role)
    VALUES (v_trip_id, p_user_id, 'participant')
    ON CONFLICT (trip_id, user_id) DO NOTHING;
    
    RETURN TRUE;
  END IF;
  
  RETURN FALSE;
END;
$function$;

-- auto_decide_question(p_section_id uuid) secdef=true anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.auto_decide_question(p_section_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_trip_id     uuid;
  v_title       text;
  v_status      public.section_status;
  v_meta        jsonb;
  v_deadline    timestamptz;
  v_trip_status text;
  v_cs          jsonb;
  v_top         integer;
  v_leaders     uuid[];
  v_nulls       integer;
  v_winner      uuid;
  v_win_title   text;
  v_answers     integer;
  v_base        jsonb;
  v_quorum      integer;
  v_in_scope    integer;
  v_needed      integer;
BEGIN
  -- Belt and braces on top of the grants: only the service role (the scheduled
  -- job) may run this; a signed-in user or the anon role never can.
  IF COALESCE(auth.role(), 'service_role') <> 'service_role' THEN
    RAISE EXCEPTION 'auto_decide_question is for the scheduled job only' USING ERRCODE = '42501';
  END IF;
  IF auth.uid() IS NOT NULL THEN
    RAISE EXCEPTION 'auto_decide_question is for the scheduled job only' USING ERRCODE = '42501';
  END IF;

  SELECT ps.trip_id, ps.title, ps.status, ps.metadata, ps.vote_deadline, ps.quorum
    INTO v_trip_id, v_title, v_status, v_meta, v_deadline, v_quorum
    FROM public.planning_sections ps
   WHERE ps.id = p_section_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('decided', false, 'skipped', 'not_found', 'section_id', p_section_id);
  END IF;

  v_base := jsonb_build_object('section_id', p_section_id, 'trip_id', v_trip_id, 'title', v_title);

  IF v_status = 'completed' THEN
    RETURN v_base || jsonb_build_object('decided', false, 'skipped', 'already_decided');
  END IF;

  SELECT t.status::text, t.chase_settings INTO v_trip_status, v_cs FROM public.trips t WHERE t.id = v_trip_id;
  IF v_trip_status = 'trip_completed' THEN
    RETURN v_base || jsonb_build_object('decided', false, 'skipped', 'trip_finished');
  END IF;

  IF jsonb_typeof(v_cs) = 'object'
     AND COALESCE(lower(v_cs ->> 'auto_decide') IN ('false', 'off', 'no', '0'), false) THEN
    RETURN v_base || jsonb_build_object('decided', false, 'skipped', 'auto_decide_off');
  END IF;

  IF jsonb_typeof(v_meta) = 'object' AND (v_meta ->> 'decision_shape') = 'personal' THEN
    RETURN v_base || jsonb_build_object('decided', false, 'skipped', 'own_choice');
  END IF;

  -- The Ideas list is a place to collect suggestions, never a decision.
  IF jsonb_typeof(v_meta) = 'object' AND (v_meta ->> 'ideas_bucket') = 'true' THEN
    RETURN v_base || jsonb_build_object('decided', false, 'skipped', 'ideas_bucket');
  END IF;

  -- An option already marked booked IS the outcome; never stamp another winner.
  IF EXISTS (SELECT 1 FROM public.options o WHERE o.section_id = p_section_id AND o.status = 'booked') THEN
    RETURN v_base || jsonb_build_object('decided', false, 'skipped', 'already_booked');
  END IF;

  IF v_deadline IS NULL THEN
    RETURN v_base || jsonb_build_object('decided', false, 'skipped', 'no_deadline');
  END IF;
  IF v_deadline > now() THEN
    RETURN v_base || jsonb_build_object('decided', false, 'skipped', 'deadline_not_passed');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.options o WHERE o.section_id = p_section_id AND o.status <> 'cancelled') THEN
    RETURN v_base || jsonb_build_object('decided', false, 'skipped', 'no_options');
  END IF;

  -- The "Trip dates" poll feeds the date-setting flow; an organizer decides it.
  IF lower(btrim(v_title)) = 'trip dates' OR EXISTS (
    SELECT 1 FROM public.options o
     WHERE o.section_id = p_section_id AND o.status <> 'cancelled'
       AND jsonb_typeof(o.metadata -> 'date_range') = 'object'
  ) THEN
    RETURN v_base || jsonb_build_object('decided', false, 'skipped', 'date_poll');
  END IF;

  -- Only answers from people still in scope (active, not declined/cancelled) count.
  SELECT max(t.score), max(t.null_rank_votes) INTO v_top, v_nulls FROM public.question_vote_tally(p_section_id, true) t;

  IF COALESCE(v_nulls, 0) > 0 THEN
    RETURN v_base || jsonb_build_object('decided', false, 'skipped', 'ranked_null_rank');
  END IF;
  IF COALESCE(v_top, 0) <= 0 THEN
    RETURN v_base || jsonb_build_object('decided', false, 'skipped', 'no_answers');
  END IF;

  SELECT count(DISTINCT v.user_id) INTO v_answers
    FROM public.option_votes v JOIN public.options o ON o.id = v.option_id
   WHERE o.section_id = p_section_id AND o.status <> 'cancelled'
     AND EXISTS (SELECT 1 FROM public.trip_participants tp
                  WHERE tp.trip_id = v_trip_id AND tp.user_id = v.user_id AND tp.active
                    AND COALESCE(tp.confirmation_status::text, '') NOT IN ('declined', 'cancelled'));
  SELECT count(*) INTO v_in_scope FROM public.trip_participants tp
   WHERE tp.trip_id = v_trip_id AND tp.active
     AND COALESCE(tp.confirmation_status::text, '') NOT IN ('declined', 'cancelled');

  -- Enough people must have answered: the question's own quorum when it has
  -- one, otherwise at least half of the people in scope (rounded up).
  v_needed := CASE WHEN COALESCE(v_quorum, 0) > 0 THEN v_quorum ELSE GREATEST(1, ceil(v_in_scope / 2.0)::integer) END;
  IF v_answers < v_needed THEN
    RETURN v_base || jsonb_build_object('decided', false, 'skipped', 'not_enough_answers',
                                        'answered', v_answers, 'needed', v_needed);
  END IF;

  SELECT array_agg(t.opt_id ORDER BY t.opt_id) INTO v_leaders
    FROM public.question_vote_tally(p_section_id, true) t WHERE t.score = v_top;

  IF array_length(v_leaders, 1) > 1 THEN
    RETURN v_base || jsonb_build_object('decided', false, 'tied', true, 'tied_option_ids', to_jsonb(v_leaders));
  END IF;

  v_winner := v_leaders[1];
  SELECT o.title INTO v_win_title FROM public.options o WHERE o.id = v_winner;

  UPDATE public.planning_sections
     SET status = 'completed',
         metadata = (CASE WHEN jsonb_typeof(v_meta) = 'object' THEN v_meta ELSE '{}'::jsonb END)
                    || jsonb_build_object('decided_option_id', v_winner)
   WHERE id = p_section_id;

  INSERT INTO public.activity_feed (trip_id, actor, verb, entity, metadata)
  VALUES (
    v_trip_id, NULL, 'poll_closed',
    jsonb_build_object('type', 'section', 'id', p_section_id, 'label', v_title),
    jsonb_build_object(
      'auto', true,
      'reason', 'deadline_passed',
      'deadline', v_deadline,
      'decided_option_id', v_winner,
      'decided_option_title', v_win_title,
      'answers', v_answers,
      'needed', v_needed,
      'in_scope', v_in_scope));

  RETURN v_base || jsonb_build_object(
    'decided', true, 'auto', true, 'option_id', v_winner, 'option_title', v_win_title, 'answers', v_answers);
END;
$function$;

-- auto_update_expense_status() secdef=true anon=true auth=true cfg=search_path=public, pg_temp acl={=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.auto_update_expense_status()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  -- When a claim is inserted or updated, check if all items are claimed
  IF check_all_items_claimed(NEW.expense_id) THEN
    UPDATE expenses
    SET status = 'allocated'
    WHERE id = NEW.expense_id AND status = 'pending_allocation';
  ELSE
    -- If not all items are claimed, set to pending_allocation
    UPDATE expenses
    SET status = 'pending_allocation'
    WHERE id = NEW.expense_id AND status = 'unallocated';
  END IF;

  RETURN NEW;
END;
$function$;

-- begin_chat_action(p_id uuid) secdef=true anon=false auth=true cfg=search_path=public, pg_temp acl={postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.begin_chat_action(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_a public.chat_actions;
  v_n integer;
BEGIN
  v_a := public._chat_action_own(p_id);
  IF v_a.status = 'executing' THEN
    RETURN jsonb_build_object('started', false, 'reason', 'already_started', 'action', public._chat_action_json(v_a));
  END IF;
  IF v_a.status <> 'proposed' THEN
    RETURN jsonb_build_object('started', false, 'reason', CASE WHEN v_a.status = 'expired' THEN 'expired' ELSE 'not_proposed' END, 'action', public._chat_action_json(v_a));
  END IF;
  IF v_a.expires_at <= now() THEN
    UPDATE public.chat_actions SET status = 'expired', finished_at = now() WHERE id = v_a.id RETURNING * INTO v_a;
    RETURN jsonb_build_object('started', false, 'reason', 'expired', 'action', public._chat_action_json(v_a));
  END IF;
  IF NOT public.is_trip_participant(v_a.trip_id, v_uid) THEN
    RAISE EXCEPTION 'You are no longer on this trip' USING ERRCODE = '42501', HINT = 'forbidden';
  END IF;
  IF NOT coalesce((public._chat_availability_json(v_a.trip_id, v_uid) ->> 'actions')::boolean, false) THEN
    RAISE EXCEPTION 'The assistant is not allowed to make changes on this trip any more, so this suggestion cannot be confirmed. You can dismiss it.' USING ERRCODE = 'P0001', HINT = 'actions_off';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('chat_cap:' || v_uid::text, 0));
  SELECT count(*) INTO v_n FROM public.chat_actions c WHERE c.user_id = v_uid AND c.started_at > now() - interval '24 hours';
  IF v_n >= 25 THEN
    RAISE EXCEPTION 'You have confirmed 25 assistant actions in the last 24 hours; try again later' USING ERRCODE = 'P0001', HINT = 'daily_cap';
  END IF;
  UPDATE public.chat_actions SET status = 'executing', started_at = now() WHERE id = v_a.id RETURNING * INTO v_a;
  RETURN jsonb_build_object('started', true, 'reason', NULL, 'action', public._chat_action_json(v_a));
END
$function$;

-- can_view_trip(p_trip_id uuid, p_user_id uuid) secdef=true anon=true auth=true cfg=search_path=public, pg_temp acl={=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}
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
    -- User is trip participant
    SELECT 1 FROM public.trip_participants WHERE trip_id = p_trip_id AND user_id = p_user_id
  ) OR EXISTS (
    -- Trip is public (any authenticated user can view)
    SELECT 1 FROM public.trips WHERE id = p_trip_id AND is_public = true
  );
$function$;

-- chat_actions_expire_stale() secdef=true anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.chat_actions_expire_stale()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_n integer;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service role only' USING ERRCODE = '42501';
  END IF;
  UPDATE public.chat_actions SET status = 'expired', finished_at = now() WHERE status = 'proposed' AND expires_at <= now();
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END
$function$;

-- check_all_items_claimed(p_expense_id uuid) secdef=true anon=true auth=true cfg=search_path=public, pg_temp acl={=X/postgres,postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.check_all_items_claimed(p_expense_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  total_items_quantity DECIMAL;
  total_claimed_quantity DECIMAL;
BEGIN
  -- Get total quantity from line items
  SELECT COALESCE(SUM(quantity), 0)
  INTO total_items_quantity
  FROM expense_line_items
  WHERE expense_id = p_expense_id;

  -- Get total claimed quantity
  SELECT COALESCE(SUM(quantity_claimed), 0)
  INTO total_claimed_quantity
  FROM expense_item_claims
  WHERE expense_id = p_expense_id;

  -- Return true if all items are claimed
  RETURN total_items_quantity <= total_claimed_quantity;
END;
$function$;

-- check_conditions_met(p_trip_id uuid, p_user_id uuid) secdef=true anon=true auth=true cfg=search_path=public, pg_temp acl={=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.check_conditions_met(p_trip_id uuid, p_user_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_conditional_type conditional_type;
  v_conditional_date DATE;
  v_conditional_user_ids UUID[];
  v_date_met BOOLEAN := FALSE;
  v_users_met BOOLEAN := FALSE;
BEGIN
  -- Get the participant's conditions
  SELECT conditional_type, conditional_date, conditional_user_ids
  INTO v_conditional_type, v_conditional_date, v_conditional_user_ids
  FROM trip_participants
  WHERE trip_id = p_trip_id AND user_id = p_user_id;

  -- If no record found or no conditions, return TRUE
  IF NOT FOUND OR v_conditional_type = 'none' THEN
    RETURN TRUE;
  END IF;

  -- Check date condition (date hasn't passed yet)
  IF v_conditional_type IN ('date', 'both') THEN
    v_date_met := (v_conditional_date IS NULL OR CURRENT_DATE <= v_conditional_date);
  END IF;

  -- Check users condition (all required users are confirmed)
  IF v_conditional_type IN ('users', 'both') THEN
    IF v_conditional_user_ids IS NULL OR array_length(v_conditional_user_ids, 1) = 0 THEN
      v_users_met := TRUE;
    ELSE
      -- All required users must be confirmed
      v_users_met := NOT EXISTS (
        SELECT 1
        FROM UNNEST(v_conditional_user_ids) AS required_user_id
        WHERE NOT EXISTS (
          SELECT 1
          FROM trip_participants
          WHERE trip_id = p_trip_id
            AND user_id = required_user_id
            AND confirmation_status = 'confirmed'
        )
      );
    END IF;
  END IF;

  -- Return based on condition type
  RETURN CASE v_conditional_type
    WHEN 'date' THEN v_date_met
    WHEN 'users' THEN v_users_met
    WHEN 'both' THEN v_date_met OR v_users_met  -- Either condition satisfies
    ELSE FALSE
  END;
END;
$function$;

-- claim_todo(p_source text, p_id uuid, p_action text) secdef=true anon=false auth=true cfg=search_path=public, pg_temp acl={postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.claim_todo(p_source text, p_id uuid, p_action text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_trip uuid;
  v_assigned uuid;
  v_done boolean;
  v_done_by uuid;
  v_who text;
  v_active boolean;
  v_privileged boolean;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501';
  END IF;
  IF p_action IS NULL OR p_action NOT IN ('claim', 'give_back', 'tick', 'untick') THEN
    RAISE EXCEPTION 'Unknown action' USING ERRCODE = 'P0001';
  END IF;

  -- Lock the row so two simultaneous claims resolve cleanly: the second sees the first's result.
  IF p_source = 'action' THEN
    SELECT a.trip_id, a.assigned_to, (a.completed_at IS NOT NULL), a.completed_by, a.who_mode
      INTO v_trip, v_assigned, v_done, v_done_by, v_who
      FROM public.trip_actions a WHERE a.id = p_id FOR UPDATE;
  ELSIF p_source = 'checklist' THEN
    SELECT c.trip_id, c.assigned_to, c.done, c.done_by, NULL::text
      INTO v_trip, v_assigned, v_done, v_done_by, v_who
      FROM public.trip_checklists c WHERE c.id = p_id FOR UPDATE;
  ELSE
    RAISE EXCEPTION 'Unknown to-do type' USING ERRCODE = 'P0001';
  END IF;

  IF v_trip IS NULL THEN
    RAISE EXCEPTION 'This to-do no longer exists' USING ERRCODE = 'P0001';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.trip_participants tp
    WHERE tp.trip_id = v_trip AND tp.user_id = v_uid AND tp.active
  ) INTO v_active;

  v_privileged := public.is_admin(v_uid)
    OR EXISTS (SELECT 1 FROM public.trips t WHERE t.id = v_trip AND t.created_by = v_uid)
    OR EXISTS (
      SELECT 1 FROM public.trip_participants tp
      WHERE tp.trip_id = v_trip AND tp.user_id = v_uid AND tp.active AND tp.role = 'organizer'
    );

  IF NOT v_active AND NOT v_privileged THEN
    RAISE EXCEPTION 'You are not on this trip' USING ERRCODE = '42501';
  END IF;

  IF p_source = 'action' AND v_who IS DISTINCT FROM 'anyone' THEN
    RAISE EXCEPTION 'This to-do is not up for grabs' USING ERRCODE = 'P0001';
  END IF;

  IF p_action = 'claim' THEN
    IF NOT v_active THEN
      RAISE EXCEPTION 'Only people on the trip can take this one' USING ERRCODE = '42501';
    END IF;
    IF v_assigned IS NOT NULL AND v_assigned = v_uid THEN
      -- Already yours (double tap, retry): succeed with the current state.
      RETURN jsonb_build_object('ok', true, 'assigned_to', v_assigned, 'done', v_done);
    END IF;
    IF v_assigned IS NOT NULL THEN
      RAISE EXCEPTION 'Someone else just took this one' USING ERRCODE = 'P0001';
    END IF;
    IF v_done THEN
      RAISE EXCEPTION 'This one is already done' USING ERRCODE = 'P0001';
    END IF;
    v_assigned := v_uid;

  ELSIF p_action = 'give_back' THEN
    IF v_assigned IS NULL THEN
      RAISE EXCEPTION 'Nobody has taken this one' USING ERRCODE = 'P0001';
    END IF;
    IF v_assigned <> v_uid AND NOT v_privileged THEN
      RAISE EXCEPTION 'Only the person who took this can give it back' USING ERRCODE = '42501';
    END IF;
    IF v_done THEN
      RAISE EXCEPTION 'This one is already done' USING ERRCODE = 'P0001';
    END IF;
    v_assigned := NULL;

  ELSIF p_action = 'tick' THEN
    IF v_assigned IS NULL THEN
      RAISE EXCEPTION 'Take this one first' USING ERRCODE = 'P0001';
    END IF;
    IF v_assigned <> v_uid AND NOT v_privileged THEN
      RAISE EXCEPTION 'Only the person who took this can tick it off' USING ERRCODE = '42501';
    END IF;
    v_done := true;
    v_done_by := v_uid;

  ELSE -- untick
    IF NOT (
      v_privileged
      OR (v_assigned IS NOT NULL AND v_assigned = v_uid)
      OR (v_done_by IS NOT NULL AND v_done_by = v_uid)
    ) THEN
      RAISE EXCEPTION 'Only the person who ticked this off can undo it' USING ERRCODE = '42501';
    END IF;
    v_done := false;
    v_done_by := NULL;
  END IF;

  IF p_source = 'action' THEN
    UPDATE public.trip_actions a
       SET assigned_to  = v_assigned,
           completed_at = CASE WHEN v_done THEN COALESCE(a.completed_at, now()) ELSE NULL END,
           completed_by = v_done_by
     WHERE a.id = p_id;
  ELSE
    UPDATE public.trip_checklists c
       SET assigned_to = v_assigned,
           done        = v_done,
           done_at     = CASE WHEN v_done THEN COALESCE(c.done_at, now()) ELSE NULL END,
           done_by     = v_done_by
     WHERE c.id = p_id;
  END IF;

  RETURN jsonb_build_object('ok', true, 'assigned_to', v_assigned, 'done', v_done);
END;
$function$;

-- cleanup_expired_invitations() secdef=true anon=true auth=true cfg=search_path=public acl={=X/postgres,postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.cleanup_expired_invitations()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  deleted_count integer;
BEGIN
  DELETE FROM public.invitations
  WHERE expires_at < now()
    AND used_by IS NULL;
  
  GET DIAGNOSTICS deleted_count = ROW_COUNT;
  RETURN deleted_count;
END;
$function$;

-- clear_confirmed_timestamp() secdef=false anon=true auth=true cfg=search_path=public, pg_temp acl={=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.clear_confirmed_timestamp()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  -- If moving away from confirmed status, clear the timestamp
  IF OLD.confirmation_status = 'confirmed' AND NEW.confirmation_status != 'confirmed' THEN
    NEW.confirmed_at := NULL;
  END IF;

  RETURN NEW;
END;
$function$;

-- clear_done_on_claim_change() secdef=true anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres}
CREATE OR REPLACE FUNCTION public.clear_done_on_claim_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_row public.expense_item_claims;
  v_changed boolean;
BEGIN
  IF pg_trigger_depth() > 1 OR v_uid IS NULL OR coalesce(current_setting('receipt.skip_done_clear', true), '') = 'on' THEN
    RETURN NULL;
  END IF;
  v_row := CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  IF v_row.user_id = v_uid THEN
    RETURN NULL;
  END IF;
  v_changed := CASE TG_OP
    WHEN 'INSERT' THEN NEW.quantity_claimed - NEW.leftover_quantity > 0
    WHEN 'DELETE' THEN OLD.quantity_claimed - OLD.leftover_quantity > 0
    ELSE (NEW.quantity_claimed - NEW.leftover_quantity) IS DISTINCT FROM (OLD.quantity_claimed - OLD.leftover_quantity)
         OR (NEW.amount_owed - NEW.leftover_amount) IS DISTINCT FROM (OLD.amount_owed - OLD.leftover_amount) END;
  IF v_changed THEN
    -- SKIP LOCKED: if that person is answering right now (their row is locked) we must not wait for it while holding the receipt locks (deadlock); their own
    -- concurrent answer wins
    DELETE FROM public.expense_claim_responses WHERE ctid IN (SELECT r.ctid FROM public.expense_claim_responses r
      WHERE r.expense_id = v_row.expense_id AND r.user_id = v_row.user_id AND r.response = 'done' FOR UPDATE SKIP LOCKED);
  END IF;
  RETURN NULL;
END
$function$;

-- clear_receipt_dispute(p_settlement_id uuid, p_token_hash text) secdef=true anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.clear_receipt_dispute(p_settlement_id uuid, p_token_hash text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  s public.settlements%ROWTYPE;
  v_old_sub text;
  v_old_claims text;
  v_old_role text;
  v_rows integer;
  v_issued jsonb;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service role only' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO s FROM public.settlements WHERE id = p_settlement_id FOR UPDATE;
  IF NOT FOUND OR s.status IS DISTINCT FROM 'marked_paid' THEN
    RETURN jsonb_build_object('result', 'not_marked_paid');
  END IF;
  IF s.receipt_disputed_at IS NULL THEN
    RETURN jsonb_build_object('result', 'not_disputed');
  END IF;
  IF p_token_hash IS NOT NULL THEN
    v_issued := public.issue_payment_confirm_token(s.id, p_token_hash);
    IF v_issued ->> 'result' IS DISTINCT FROM 'issued' THEN
      RETURN jsonb_build_object('result', 'token_failed');
    END IF;
  END IF;
  v_old_sub := current_setting('request.jwt.claim.sub', true);
  v_old_claims := current_setting('request.jwt.claims', true);
  v_old_role := current_setting('request.jwt.claim.role', true);
  PERFORM set_config('request.jwt.claim.sub', s.from_user_id::text, true);
  PERFORM set_config('request.jwt.claim.role', 'service_role', true);
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', s.from_user_id::text, 'role', 'service_role')::text, true);
  UPDATE public.settlements SET receipt_disputed_at = NULL
   WHERE id = s.id AND status = 'marked_paid' AND receipt_disputed_at IS NOT NULL;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  PERFORM set_config('request.jwt.claim.sub', COALESCE(v_old_sub, ''), true);
  PERFORM set_config('request.jwt.claim.role', COALESCE(v_old_role, ''), true);
  PERFORM set_config('request.jwt.claims', COALESCE(v_old_claims, ''), true);
  IF v_rows <> 1 THEN
    RAISE EXCEPTION 'could not clear the not-received flag'; -- rolls back the token issued above
  END IF;
  RETURN jsonb_build_object('result', 'cleared', 'token_issued', p_token_hash IS NOT NULL);
END $function$;

-- confirm_payment_by_token(p_token_hash text) secdef=true anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.confirm_payment_by_token(p_token_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  tok public.payment_confirm_tokens;
  s public.settlements;
  res text;
  v_old_sub text;
  v_old_claims text;
  v_rows integer;
  v_label text;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service role only' USING ERRCODE = '42501';
  END IF;
  res := public._payment_token_check(p_token_hash);
  SELECT * INTO tok FROM public.payment_confirm_tokens WHERE token_hash = p_token_hash;
  SELECT * INTO s FROM public.settlements WHERE id = tok.settlement_id;
  IF res = 'not_found' THEN RETURN jsonb_build_object('result', 'not_found'); END IF;
  IF res IS DISTINCT FROM 'ok' THEN
    IF tok.id IS NULL THEN RETURN jsonb_build_object('result', res); END IF;
    -- Paid and confirmed elsewhere: this link must never work again, even if the payment is
    -- later reverted to marked_paid.
    IF res = 'already_confirmed' THEN
      UPDATE public.payment_confirm_tokens SET used_at = now(), used_action = 'superseded' WHERE id = tok.id AND used_at IS NULL;
    END IF;
    RETURN public._payment_token_summary(tok, s, res);
  END IF;

  v_old_sub := current_setting('request.jwt.claim.sub', true);
  v_old_claims := current_setting('request.jwt.claims', true);
  PERFORM set_config('request.jwt.claim.sub', tok.receiver_id::text, true);
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', tok.receiver_id::text, 'role', 'authenticated')::text, true);
  UPDATE public.settlements SET status = 'confirmed'
   WHERE id = s.id AND status = 'marked_paid'
     AND to_user_id = tok.receiver_id AND amount = tok.amount AND COALESCE(currency, tok.currency) = tok.currency;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  PERFORM set_config('request.jwt.claim.sub', COALESCE(v_old_sub, ''), true);
  PERFORM set_config('request.jwt.claims', COALESCE(v_old_claims, ''), true);
  IF v_rows <> 1 THEN
    RETURN public._payment_token_summary(tok, s, 'changed');
  END IF;

  UPDATE public.payment_confirm_tokens SET used_at = now(), used_action = 'confirmed' WHERE id = tok.id
  RETURNING * INTO tok;
  v_label := public._payment_token_name(s.from_user_id) || ' → ' || public._payment_token_name(s.to_user_id);
  INSERT INTO public.activity_feed (trip_id, actor, verb, entity, metadata)
  VALUES (s.trip_id, tok.receiver_id, 'settlement_confirmed_by_email',
    jsonb_build_object('type', 'settlement', 'id', s.id, 'label', v_label),
    jsonb_build_object('payer_id', s.from_user_id, 'receiver_id', tok.receiver_id, 'amount', tok.amount, 'currency', tok.currency, 'via', 'email'));
  RETURN public._payment_token_summary(tok, s, 'confirmed');
END $function$;

-- consume_rate_limit(p_feature text, p_capacity integer, p_refill_per_day integer) secdef=true anon=true auth=true cfg=search_path=public acl={=X/postgres,postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.consume_rate_limit(p_feature text, p_capacity integer, p_refill_per_day integer)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_now timestamptz := now();
  v_row public.rate_limits%ROWTYPE;
  v_elapsed_days double precision;
  v_refilled_tokens numeric;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'consume_rate_limit requires an authenticated user';
  END IF;

  -- Lock (or create) this user+feature's bucket row for the duration of the
  -- transaction so concurrent requests serialize instead of racing.
  INSERT INTO public.rate_limits (user_id, feature, tokens, last_refill)
  VALUES (v_user_id, p_feature, p_capacity, v_now)
  ON CONFLICT (user_id, feature) DO NOTHING;

  SELECT * INTO v_row
  FROM public.rate_limits
  WHERE user_id = v_user_id AND feature = p_feature
  FOR UPDATE;

  -- Refill proportionally to elapsed time since last refill, capped at capacity.
  v_elapsed_days := GREATEST(EXTRACT(EPOCH FROM (v_now - v_row.last_refill)) / 86400.0, 0);
  v_refilled_tokens := LEAST(p_capacity, v_row.tokens + v_elapsed_days * p_refill_per_day);

  IF v_refilled_tokens < 1 THEN
    -- Not enough tokens: persist the refill amount (so partial refill isn't
    -- lost) but do not consume, and report failure.
    UPDATE public.rate_limits
    SET tokens = v_refilled_tokens, last_refill = v_now
    WHERE user_id = v_user_id AND feature = p_feature;
    RETURN false;
  END IF;

  UPDATE public.rate_limits
  SET tokens = v_refilled_tokens - 1, last_refill = v_now
  WHERE user_id = v_user_id AND feature = p_feature;

  RETURN true;
END;
$function$;

-- count_client_direct_write() secdef=false anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres}
CREATE OR REPLACE FUNCTION public.count_client_direct_write()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF current_user = 'authenticated' THEN
    PERFORM public._log_client_direct_write(TG_TABLE_NAME, TG_OP);
  END IF;
  RETURN NULL;
END
$function$;

-- create_invitation(p_trip_id uuid, p_expires_at timestamp with time zone) secdef=true anon=true auth=true cfg=search_path=public acl={=X/postgres,postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.create_invitation(p_trip_id uuid, p_expires_at timestamp with time zone)
 RETURNS TABLE(id uuid, code text, created_by uuid, trip_id uuid, expires_at timestamp with time zone, created_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_user_id uuid;
  v_is_admin boolean;
BEGIN
  -- Get current user
  v_user_id := auth.uid();
  
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  -- Check if user is admin
  SELECT role = 'admin' INTO v_is_admin
  FROM public.users
  WHERE users.id = v_user_id;

  IF NOT v_is_admin THEN
    RAISE EXCEPTION 'Only admins can create invitations';
  END IF;

  -- Insert and return the invitation
  RETURN QUERY
  INSERT INTO public.invitations (created_by, trip_id, expires_at)
  VALUES (v_user_id, p_trip_id, p_expires_at)
  RETURNING 
    invitations.id,
    invitations.code,
    invitations.created_by,
    invitations.trip_id,
    invitations.expires_at,
    invitations.created_at;
END;
$function$;

-- create_trip_with_participant(p_name text, p_location text, p_start_date date, p_end_date date, p_status trip_status, p_is_public boolean) secdef=true anon=true auth=true cfg=search_path=public, pg_temp acl={=X/postgres,postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.create_trip_with_participant(p_name text, p_location text, p_start_date date, p_end_date date, p_status trip_status, p_is_public boolean DEFAULT false)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_trip_id uuid;
  v_user_id uuid;
BEGIN
  -- Get the current user's ID
  v_user_id := auth.uid();
  
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  -- Create the trip
  INSERT INTO trips (name, location, start_date, end_date, status, is_public, created_by)
  VALUES (p_name, p_location, p_start_date, p_end_date, p_status, p_is_public, v_user_id)
  RETURNING id INTO v_trip_id;

  -- Add the creator as an organizer
  INSERT INTO trip_participants (trip_id, user_id, role)
  VALUES (v_trip_id, v_user_id, 'organizer');

  RETURN v_trip_id;
END;
$function$;

-- currency_exponent(p_currency text) secdef=false anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.currency_exponent(p_currency text)
 RETURNS integer
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT CASE upper(coalesce(p_currency, ''))
    WHEN 'BIF' THEN 0 WHEN 'CLP' THEN 0 WHEN 'DJF' THEN 0 WHEN 'GNF' THEN 0
    WHEN 'ISK' THEN 0 WHEN 'JPY' THEN 0 WHEN 'KMF' THEN 0 WHEN 'KRW' THEN 0
    WHEN 'PYG' THEN 0 WHEN 'RWF' THEN 0 WHEN 'UGX' THEN 0 WHEN 'UYI' THEN 0
    WHEN 'VND' THEN 0 WHEN 'VUV' THEN 0 WHEN 'XAF' THEN 0 WHEN 'XOF' THEN 0
    WHEN 'XPF' THEN 0
    WHEN 'BHD' THEN 3 WHEN 'IQD' THEN 3 WHEN 'JOD' THEN 3 WHEN 'KWD' THEN 3
    WHEN 'LYD' THEN 3 WHEN 'OMR' THEN 3 WHEN 'TND' THEN 3
    WHEN 'CLF' THEN 4 WHEN 'UYW' THEN 4
    ELSE 2
  END
$function$;

-- decide_question(p_section_id uuid, p_option_id uuid, p_put_on_plan jsonb, p_book_todo jsonb) secdef=true anon=false auth=true cfg=search_path=public, pg_temp acl={postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.decide_question(p_section_id uuid, p_option_id uuid DEFAULT NULL::uuid, p_put_on_plan jsonb DEFAULT NULL::jsonb, p_book_todo jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid           uuid := auth.uid();
  v_trip_id       uuid;
  v_title         text;
  v_status        public.section_status;
  v_meta          jsonb;
  v_section_type  text;
  v_own           boolean;
  v_stamp         text;
  v_opt_title     text;
  v_opt_desc      text;
  v_opt_place     uuid;
  v_opt_status    public.option_status;
  v_top           integer;
  v_top_n         integer;
  v_tied          boolean := false;
  v_event_id      uuid;
  v_event_reused  boolean := false;
  v_action_id     uuid;
  v_action_reused boolean := false;
  v_event_date    date;
  v_start         time;
  v_end           time;
  v_all_day       boolean;
  v_category      public.timeline_event_category;
  v_assignee      uuid;
  v_due           date;
  v_kind          text;
  v_todo_title    text;
  v_followup      text;
  v_new_meta      jsonb;
  v_already       boolean := false;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;

  -- Permission BEFORE the row lock, so a non-organizer can neither take the
  -- lock nor probe it.
  SELECT ps.trip_id INTO v_trip_id FROM public.planning_sections ps WHERE ps.id = p_section_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Question not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.assert_can_manage_trip(v_trip_id, v_uid);

  SELECT ps.trip_id, ps.title, ps.status, ps.metadata, ps.section_type::text
    INTO v_trip_id, v_title, v_status, v_meta, v_section_type
    FROM public.planning_sections ps
   WHERE ps.id = p_section_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Question not found' USING ERRCODE = 'P0002';
  END IF;

  IF jsonb_typeof(v_meta) IS DISTINCT FROM 'object' THEN
    v_meta := '{}'::jsonb;
  END IF;
  v_own := COALESCE((v_meta ->> 'decision_shape') = 'personal', false);
  v_stamp := v_meta ->> 'decided_option_id';

  -- Already closed: idempotent success only for the same outcome.
  IF v_status = 'completed' THEN
    IF v_own AND p_option_id IS NULL THEN
      RETURN jsonb_build_object(
        'section_id', p_section_id, 'option_id', NULL, 'event_id', NULL,
        'action_id', NULLIF(v_meta ->> 'followup_action_id', ''), 'tied', false, 'already_decided', true);
    END IF;
    IF NOT v_own AND p_option_id IS NOT NULL AND v_stamp = p_option_id::text THEN
      IF p_put_on_plan IS NULL AND p_book_todo IS NULL THEN
        SELECT e.id INTO v_event_id FROM public.trip_timeline_events e
         WHERE e.source_option_id = p_option_id ORDER BY e.created_at LIMIT 1;
        RETURN jsonb_build_object(
          'section_id', p_section_id, 'option_id', p_option_id, 'event_id', v_event_id,
          'action_id', NULLIF(v_meta ->> 'followup_action_id', ''), 'tied', false, 'already_decided', true);
      END IF;
      -- Same winner, but a plan event / Book: to-do was asked for: create what
      -- does not exist yet (an organizer and the job can race), decide nothing new.
      v_already := true;
    ELSE
      RAISE EXCEPTION 'This question has already been decided. Reopen it to change the answer.'
        USING ERRCODE = 'P0001', HINT = 'already_decided';
    END IF;
  END IF;

  -- ---- Own choice: just stop taking answers --------------------------------
  IF v_own THEN
    IF p_option_id IS NOT NULL OR p_put_on_plan IS NOT NULL OR p_book_todo IS NOT NULL THEN
      RAISE EXCEPTION 'An own-choice question has no single winner, so it cannot be put on the plan or booked from here'
        USING ERRCODE = 'P0001', HINT = 'own_choice';
    END IF;

    UPDATE public.planning_sections SET status = 'completed' WHERE id = p_section_id;

    INSERT INTO public.activity_feed (trip_id, actor, verb, entity, metadata)
    VALUES (v_trip_id, v_uid, 'poll_closed',
            jsonb_build_object('type', 'section', 'id', p_section_id, 'label', v_title),
            jsonb_build_object('own_choice', true));

    RETURN jsonb_build_object(
      'section_id', p_section_id, 'option_id', NULL, 'event_id', NULL, 'action_id', NULL,
      'tied', false, 'already_decided', false);
  END IF;

  -- ---- Group choice: validate the winner -----------------------------------
  IF p_option_id IS NULL THEN
    RAISE EXCEPTION 'Choose the winning option' USING ERRCODE = 'P0001', HINT = 'option_required';
  END IF;

  SELECT o.title, o.description, o.place_id, o.status
    INTO v_opt_title, v_opt_desc, v_opt_place, v_opt_status
    FROM public.options o
   WHERE o.id = p_option_id AND o.section_id = p_section_id;

  IF NOT FOUND OR (v_opt_status = 'cancelled' AND NOT v_already) THEN
    RAISE EXCEPTION 'That option is not on this question any more'
      USING ERRCODE = 'P0001', HINT = 'invalid_option';
  END IF;

  -- Informational: was the vote tied at the top? (the caller may still override)
  SELECT max(t.score) INTO v_top FROM public.question_vote_tally(p_section_id) t;
  IF COALESCE(v_top, 0) > 0 THEN
    SELECT count(*) INTO v_top_n FROM public.question_vote_tally(p_section_id) t WHERE t.score = v_top;
    v_tied := v_top_n > 1;
  END IF;

  -- ---- Optional: put it on the plan ----------------------------------------
  IF p_put_on_plan IS NOT NULL AND jsonb_typeof(p_put_on_plan) = 'object' THEN
    SELECT e.id INTO v_event_id
      FROM public.trip_timeline_events e
     WHERE e.source_option_id = p_option_id ORDER BY e.created_at LIMIT 1;

    IF FOUND THEN
      v_event_reused := true;
    ELSE
      BEGIN
        v_event_date := NULLIF(btrim(COALESCE(p_put_on_plan ->> 'date', '')), '')::date;
        v_start := NULLIF(btrim(COALESCE(p_put_on_plan ->> 'start_time', '')), '')::time;
        v_end := NULLIF(btrim(COALESCE(p_put_on_plan ->> 'end_time', '')), '')::time;
        v_all_day := COALESCE((p_put_on_plan ->> 'all_day')::boolean, v_start IS NULL);
      EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow OR invalid_text_representation THEN
        RAISE EXCEPTION 'The day or time for the plan is not valid' USING ERRCODE = 'P0001', HINT = 'invalid_plan_date';
      END;
      IF v_event_date IS NULL THEN
        RAISE EXCEPTION 'Pick a day to put this on the plan' USING ERRCODE = 'P0001', HINT = 'invalid_plan_date';
      END IF;

      v_category := (CASE v_section_type
        WHEN 'accommodation' THEN 'accommodation'
        WHEN 'flights'       THEN 'flight'
        WHEN 'transport'     THEN 'transport'
        WHEN 'activities'    THEN 'activity'
        WHEN 'lessons'       THEN 'activity'
        ELSE 'other'
      END)::public.timeline_event_category;

      INSERT INTO public.trip_timeline_events
        (trip_id, created_by, title, description, category, event_date, all_day, start_time, end_time, place_id, source_option_id)
      VALUES
        (v_trip_id, v_uid, left(v_opt_title, 200), v_opt_desc, v_category, v_event_date, v_all_day, v_start, v_end, v_opt_place, p_option_id)
      RETURNING id INTO v_event_id;
    END IF;
  END IF;

  -- ---- Optional: the "Book: <option>" to-do ----------------------------------
  v_followup := NULLIF(v_meta ->> 'followup_action_id', '');
  IF p_book_todo IS NOT NULL AND jsonb_typeof(p_book_todo) = 'object' THEN
    IF v_followup IS NOT NULL THEN
      SELECT a.id INTO v_action_id FROM public.trip_actions a
       WHERE a.id::text = v_followup AND a.trip_id = v_trip_id;
      IF FOUND THEN v_action_reused := true; END IF;
    END IF;

    IF NOT v_action_reused THEN
      BEGIN
        v_assignee := COALESCE(NULLIF(btrim(COALESCE(p_book_todo ->> 'assigned_to', '')), '')::uuid, v_uid);
        v_due := NULLIF(btrim(COALESCE(p_book_todo ->> 'due_date', '')), '')::date;
      EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow OR invalid_text_representation THEN
        RAISE EXCEPTION 'The person or due date for the to-do is not valid' USING ERRCODE = 'P0001', HINT = 'invalid_todo';
      END;

      IF NOT EXISTS (
        SELECT 1 FROM public.trip_participants tp
         WHERE tp.trip_id = v_trip_id AND tp.user_id = v_assignee AND tp.active
      ) THEN
        RAISE EXCEPTION 'The person doing the booking has to be on the trip'
          USING ERRCODE = 'P0001', HINT = 'assignee_not_on_trip';
      END IF;

      v_kind := 'fixed';
      IF v_due IS NULL AND EXISTS (
        SELECT 1 FROM pg_constraint
         WHERE conrelid = 'public.trip_actions'::regclass AND conname = 'trip_actions_due_when_fixed'
      ) THEN
        v_kind := 'before_trip';  -- old schema cannot store "fixed, no date"
      END IF;

      v_todo_title := left(COALESCE(NULLIF(btrim(COALESCE(p_book_todo ->> 'title', '')), ''), 'Book: ' || v_opt_title), 120);

      INSERT INTO public.trip_actions (trip_id, title, notes, created_by, assigned_to, deadline_kind, due_date, section_id)
      VALUES (
        v_trip_id, v_todo_title,
        left('From the question "' || v_title || '" - decided: ' || v_opt_title || '.', 400),
        v_uid, v_assignee, v_kind, v_due, NULL)
      RETURNING id INTO v_action_id;
    END IF;
  END IF;

  -- ---- Same winner as before: only the missing extras were created ---------------
  IF v_already THEN
    IF v_action_id IS NOT NULL AND v_action_id::text IS DISTINCT FROM v_followup THEN
      UPDATE public.planning_sections
         SET metadata = v_meta || jsonb_build_object('followup_action_id', v_action_id)
       WHERE id = p_section_id;
    END IF;
    IF v_event_id IS NULL THEN
      SELECT e.id INTO v_event_id FROM public.trip_timeline_events e
       WHERE e.source_option_id = p_option_id ORDER BY e.created_at LIMIT 1;
    END IF;
    IF v_action_id IS NULL AND v_followup IS NOT NULL THEN
      SELECT a.id INTO v_action_id FROM public.trip_actions a WHERE a.id::text = v_followup AND a.trip_id = v_trip_id;
    END IF;
    RETURN jsonb_build_object(
      'section_id', p_section_id, 'option_id', p_option_id, 'event_id', v_event_id,
      'action_id', v_action_id, 'tied', false, 'already_decided', true);
  END IF;

  -- ---- Close + stamp (merge, never overwrite) --------------------------------
  v_new_meta := v_meta || jsonb_build_object('decided_option_id', p_option_id);
  IF v_action_id IS NOT NULL THEN
    v_new_meta := v_new_meta || jsonb_build_object('followup_action_id', v_action_id);
  END IF;
  UPDATE public.planning_sections SET status = 'completed', metadata = v_new_meta WHERE id = p_section_id;

  INSERT INTO public.activity_feed (trip_id, actor, verb, entity, metadata)
  VALUES (
    v_trip_id, v_uid, 'poll_closed',
    jsonb_build_object('type', 'section', 'id', p_section_id, 'label', v_title),
    jsonb_build_object(
      'decided_option_id', p_option_id,
      'decided_option_title', v_opt_title,
      'tied', v_tied,
      'event_id', v_event_id,
      'event_reused', v_event_reused,
      'action_id', v_action_id,
      'action_reused', v_action_reused));

  RETURN jsonb_build_object(
    'section_id', p_section_id, 'option_id', p_option_id, 'event_id', v_event_id,
    'action_id', v_action_id, 'tied', v_tied, 'already_decided', false);
END;
$function$;

-- delete_question(p_section_id uuid) secdef=true anon=false auth=true cfg=search_path=public, pg_temp acl={postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.delete_question(p_section_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid          uuid := auth.uid();
  v_trip_id      uuid;
  v_title        text;
  v_option_ids   uuid[];
  v_options      integer := 0;
  v_votes        integer := 0;
  v_selections   integer := 0;
  v_passes       integer := 0;
  v_todo_ids     uuid[];
  v_todos_del    integer := 0;
  v_todos_kept   integer := 0;
  v_bookings     integer := 0;
  v_events       integer := 0;
  v_expenses     integer := 0;
  v_comment_ids  uuid[];
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;

  -- Find and lock the question.
  SELECT ps.trip_id, ps.title
    INTO v_trip_id, v_title
    FROM public.planning_sections ps
   WHERE ps.id = p_section_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Question not found' USING ERRCODE = 'P0002';
  END IF;

  IF NOT (
    public.is_admin(v_uid)
    -- Inline (not is_trip_organizer(), which has no active filter) so that
    -- removed/inactive organisers are excluded.
    OR EXISTS (
      SELECT 1 FROM public.trip_participants o
      WHERE o.trip_id = v_trip_id AND o.user_id = v_uid
        AND o.role = 'organizer'::public.participant_role AND o.active
    )
    OR EXISTS (SELECT 1 FROM public.trips t WHERE t.id = v_trip_id AND t.created_by = v_uid)
  ) THEN
    RAISE EXCEPTION 'Only trip organizers and admins can delete a question'
      USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(array_agg(o.id), '{}'::uuid[]) INTO v_option_ids
    FROM public.options o WHERE o.section_id = p_section_id;
  v_options := COALESCE(array_length(v_option_ids, 1), 0);

  -- Let the selections guard allow deleting answers of this one question.
  PERFORM set_config('app.deleting_question', p_section_id::text, true);

  -- Counts of what is kept / removed (before anything changes).
  SELECT count(*) INTO v_votes FROM public.option_votes WHERE option_id = ANY (v_option_ids);
  SELECT count(*) INTO v_selections FROM public.selections WHERE option_id = ANY (v_option_ids);
  SELECT count(*) INTO v_bookings FROM public.bookings WHERE option_id = ANY (v_option_ids);
  SELECT count(*) INTO v_events FROM public.trip_timeline_events WHERE source_option_id = ANY (v_option_ids);
  SELECT count(*) INTO v_expenses FROM public.expenses WHERE option_id = ANY (v_option_ids);
  IF to_regclass('public.question_passes') IS NOT NULL THEN
    EXECUTE 'SELECT count(*) FROM public.question_passes WHERE section_id = $1'
      INTO v_passes USING p_section_id;
  END IF;

  -- 1. "Answer this question" to-dos: every to-do linked to the section (see
  --    header). Completions and reminders go first (explicit, FK-agnostic).
  SELECT COALESCE(array_agg(a.id), '{}'::uuid[]) INTO v_todo_ids
    FROM public.trip_actions a WHERE a.section_id = p_section_id;
  v_todos_del := COALESCE(array_length(v_todo_ids, 1), 0);
  DELETE FROM public.trip_action_completions WHERE action_id = ANY (v_todo_ids);
  DELETE FROM public.trip_action_reminders WHERE action_id = ANY (v_todo_ids);
  DELETE FROM public.trip_actions WHERE id = ANY (v_todo_ids);
  -- Defensive: nothing should be left, but never leave a dangling link.
  UPDATE public.trip_actions SET section_id = NULL WHERE section_id = p_section_id;
  GET DIAGNOSTICS v_todos_kept = ROW_COUNT;

  -- 2. Things that are KEPT lose their link to the options (never deleted).
  UPDATE public.bookings SET option_id = NULL WHERE option_id = ANY (v_option_ids);
  UPDATE public.trip_timeline_events SET source_option_id = NULL WHERE source_option_id = ANY (v_option_ids);
  UPDATE public.expenses SET option_id = NULL WHERE option_id = ANY (v_option_ids);

  -- 3. Comments and reactions on the question or its options (reactions on
  --    those comments first).
  SELECT COALESCE(array_agg(c.id), '{}'::uuid[]) INTO v_comment_ids
    FROM public.comments c
   WHERE c.section_id = p_section_id OR c.option_id = ANY (v_option_ids);
  DELETE FROM public.reactions
   WHERE option_id = ANY (v_option_ids) OR comment_id = ANY (v_comment_ids);
  DELETE FROM public.comments WHERE id = ANY (v_comment_ids);

  -- 4. Answers. Selections first, while the options still exist (the flag
  --    above lets the guard through). Then the options: option_votes cascade
  --    from them, and their guard allows it because the option is gone.
  DELETE FROM public.selections WHERE option_id = ANY (v_option_ids);
  DELETE FROM public.options WHERE section_id = p_section_id;

  -- 5. The question. question_passes cascade from it (guard allows: section gone).
  DELETE FROM public.planning_sections WHERE id = p_section_id;

  INSERT INTO public.activity_feed (trip_id, actor, verb, entity, metadata)
  VALUES (
    v_trip_id,
    v_uid,
    'question_deleted',
    jsonb_build_object('type', 'question', 'label', v_title),
    jsonb_build_object(
      'title', v_title,
      'options', v_options,
      'votes', v_votes,
      'selections', v_selections,
      'passes', v_passes,
      'todos_deleted', v_todos_del,
      'todos_kept', v_todos_kept,
      'bookings_kept', v_bookings,
      'events_kept', v_events,
      'expenses_kept', v_expenses
    )
  );

  RETURN jsonb_build_object(
    'title', v_title,
    'options', v_options,
    'votes', v_votes,
    'selections', v_selections,
    'passes', v_passes,
    'todos_deleted', v_todos_del,
    'todos_kept', v_todos_kept,
    'bookings_kept', v_bookings,
    'events_kept', v_events,
    'expenses_kept', v_expenses
  );
END;
$function$;

-- dismiss_chat_action(p_id uuid) secdef=true anon=false auth=true cfg=search_path=public, pg_temp acl={postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.dismiss_chat_action(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_a public.chat_actions;
BEGIN
  v_a := public._chat_action_own(p_id);
  IF v_a.status = 'dismissed' THEN
    RETURN jsonb_build_object('dismissed', true, 'reason', NULL, 'action', public._chat_action_json(v_a));
  END IF;
  IF v_a.status = 'proposed' AND v_a.expires_at <= now() THEN
    UPDATE public.chat_actions SET status = 'expired', finished_at = now() WHERE id = v_a.id RETURNING * INTO v_a;
  END IF;
  IF v_a.status <> 'proposed' THEN
    RETURN jsonb_build_object('dismissed', false, 'reason', CASE WHEN v_a.status = 'expired' THEN 'expired' ELSE 'not_proposed' END, 'action', public._chat_action_json(v_a));
  END IF;
  UPDATE public.chat_actions SET status = 'dismissed', finished_at = now() WHERE id = v_a.id RETURNING * INTO v_a;
  RETURN jsonb_build_object('dismissed', true, 'reason', NULL, 'action', public._chat_action_json(v_a));
END
$function$;

-- dispute_payment_by_token(p_token_hash text) secdef=true anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.dispute_payment_by_token(p_token_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  tok public.payment_confirm_tokens;
  s public.settlements;
  res text;
  v_old_sub text;
  v_old_claims text;
  v_old_role text;
  v_rows integer;
  v_label text;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service role only' USING ERRCODE = '42501';
  END IF;
  res := public._payment_token_check(p_token_hash);
  SELECT * INTO tok FROM public.payment_confirm_tokens WHERE token_hash = p_token_hash;
  SELECT * INTO s FROM public.settlements WHERE id = tok.settlement_id;
  IF res = 'not_found' THEN RETURN jsonb_build_object('result', 'not_found'); END IF;
  IF res IS DISTINCT FROM 'ok' THEN
    IF tok.id IS NULL THEN RETURN jsonb_build_object('result', res); END IF;
    IF res = 'already_confirmed' THEN
      UPDATE public.payment_confirm_tokens SET used_at = now(), used_action = 'superseded' WHERE id = tok.id AND used_at IS NULL;
    END IF;
    RETURN public._payment_token_summary(tok, s, res);
  END IF;

  v_old_sub := current_setting('request.jwt.claim.sub', true);
  v_old_claims := current_setting('request.jwt.claims', true);
  v_old_role := current_setting('request.jwt.claim.role', true);
  PERFORM set_config('request.jwt.claim.sub', tok.receiver_id::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', tok.receiver_id::text, 'role', 'authenticated')::text, true);
  UPDATE public.settlements SET receipt_disputed_at = now()
   WHERE id = s.id AND status = 'marked_paid' AND receipt_disputed_at IS NULL
     AND to_user_id = tok.receiver_id AND amount = tok.amount;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  PERFORM set_config('request.jwt.claim.sub', COALESCE(v_old_sub, ''), true);
  PERFORM set_config('request.jwt.claim.role', COALESCE(v_old_role, ''), true);
  PERFORM set_config('request.jwt.claims', COALESCE(v_old_claims, ''), true);

  UPDATE public.payment_confirm_tokens SET used_at = now(), used_action = 'disputed' WHERE id = tok.id
  RETURNING * INTO tok;
  -- Log only when THIS call changed the flag (the receiver may already have said so in the app).
  IF v_rows = 1 THEN
    v_label := public._payment_token_name(s.from_user_id) || ' → ' || public._payment_token_name(s.to_user_id);
    INSERT INTO public.activity_feed (trip_id, actor, verb, entity, metadata)
    VALUES (s.trip_id, tok.receiver_id, 'settlement_receipt_disputed',
      jsonb_build_object('type', 'settlement', 'id', s.id, 'label', v_label),
      jsonb_build_object('payer_id', s.from_user_id, 'receiver_id', tok.receiver_id, 'amount', tok.amount, 'currency', tok.currency, 'via', 'email'));
  END IF;
  RETURN public._payment_token_summary(tok, s, 'disputed');
END $function$;

-- enforce_capacity_limit() secdef=false anon=true auth=true cfg=search_path=public, pg_temp acl={=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.enforce_capacity_limit()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_capacity INTEGER;
  v_confirmed_count INTEGER;
  v_confirmation_enabled BOOLEAN;
BEGIN
  -- Only enforce when confirming (not when updating other fields)
  IF NEW.confirmation_status = 'confirmed' AND 
     (OLD.confirmation_status IS NULL OR OLD.confirmation_status != 'confirmed') THEN

    -- Check if confirmation system is enabled for this trip
    SELECT confirmation_enabled, capacity_limit 
    INTO v_confirmation_enabled, v_capacity
    FROM trips
    WHERE id = NEW.trip_id;

    -- Only enforce if confirmation is enabled and capacity is set
    IF NOT v_confirmation_enabled OR v_capacity IS NULL THEN
      NEW.confirmed_at := NOW();
      RETURN NEW;
    END IF;

    -- Count currently confirmed participants (excluding this one)
    SELECT COUNT(*)::INTEGER INTO v_confirmed_count
    FROM trip_participants
    WHERE trip_id = NEW.trip_id
      AND confirmation_status = 'confirmed'
      AND user_id != NEW.user_id;

    -- If at capacity, move to waitlist instead
    IF v_confirmed_count >= v_capacity THEN
      NEW.confirmation_status := 'waitlist';
      NEW.confirmed_at := NULL;
      -- Add automatic note explaining what happened
      IF NEW.confirmation_note IS NULL OR NEW.confirmation_note = '' THEN
        NEW.confirmation_note := 'Automatically moved to waitlist - trip at capacity';
      END IF;
    ELSE
      -- Set confirmation timestamp for priority ordering
      NEW.confirmed_at := NOW();
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

-- extend_receipt_deadline(p_expense_id uuid, p_deadline timestamp with time zone) secdef=true anon=false auth=true cfg=search_path=public, pg_temp acl={postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.extend_receipt_deadline(p_expense_id uuid, p_deadline timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_exp public.expenses;
  v_old timestamptz;
  v_changed boolean;
  v_waiting uuid[];
  v_notices boolean;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501', HINT = 'auth';
  END IF;
  v_exp := public._receipt_begin(p_expense_id, true);
  IF v_exp.claims_closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'The leftovers on this receipt have already been shared' USING ERRCODE = 'P0001', HINT = 'claims_closed';
  END IF;
  IF v_exp.claims_sent_at IS NULL THEN
    RAISE EXCEPTION 'This receipt has not been sent to the table yet' USING ERRCODE = 'P0001', HINT = 'not_sent';
  END IF;
  IF p_deadline IS NULL OR p_deadline <= now() OR p_deadline > now() + interval '90 days' THEN
    RAISE EXCEPTION 'The deadline must be in the future, within 90 days' USING ERRCODE = '22023', HINT = 'bad_deadline';
  END IF;
  v_old := v_exp.claim_deadline;
  v_changed := v_old IS DISTINCT FROM p_deadline;
  IF v_changed THEN
    UPDATE public.expenses SET claim_deadline = p_deadline WHERE id = p_expense_id RETURNING * INTO v_exp;
    PERFORM public._receipt_sync_token_expiry(p_expense_id);
    INSERT INTO public.activity_feed (trip_id, actor, verb, entity, metadata)
    VALUES (v_exp.trip_id, v_uid,
            CASE WHEN v_old IS NULL OR p_deadline > v_old THEN 'receipt_deadline_extended' ELSE 'receipt_deadline_shortened' END,
            jsonb_build_object('type', 'expense', 'id', p_expense_id, 'label', v_exp.description),
            jsonb_build_object('claim_deadline', p_deadline, 'previous_deadline', v_old));
  END IF;
  SELECT coalesce(t.receipt_notices_enabled, true) INTO v_notices FROM public.trips t WHERE t.id = v_exp.trip_id;
  SELECT coalesce(array_agg(x ORDER BY x), ARRAY[]::uuid[]) INTO v_waiting
  FROM unnest(public._receipt_tagged(p_expense_id)) AS x
  WHERE x IS DISTINCT FROM v_uid
    AND NOT EXISTS (SELECT 1 FROM public.expense_claim_responses r WHERE r.expense_id = p_expense_id AND r.user_id = x);
  RETURN jsonb_build_object(
    'expense_id', p_expense_id,
    'trip_id', v_exp.trip_id,
    'title', v_exp.description,
    'changed', v_changed,
    'claim_deadline', v_exp.claim_deadline,
    'previous_deadline', v_old,
    'notices_enabled', v_notices,
    'waiting_user_ids', CASE WHEN v_notices THEN to_jsonb(v_waiting) ELSE '[]'::jsonb END);
END
$function$;

-- finish_chat_action(p_id uuid, p_ok boolean, p_result jsonb, p_error text) secdef=true anon=false auth=true cfg=search_path=public, pg_temp acl={postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.finish_chat_action(p_id uuid, p_ok boolean, p_result jsonb DEFAULT NULL::jsonb, p_error text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_a public.chat_actions;
BEGIN
  v_a := public._chat_action_own(p_id);
  IF p_result IS NOT NULL AND (jsonb_typeof(p_result) <> 'object' OR pg_column_size(p_result) > 16384) THEN
    RAISE EXCEPTION 'result must be an object under 16 KB' USING ERRCODE = '22023', HINT = 'bad_input';
  END IF;
  IF v_a.status IN ('done', 'failed') THEN
    RETURN jsonb_build_object('finished', false, 'reason', 'already_finished', 'action', public._chat_action_json(v_a));
  END IF;
  IF v_a.status <> 'executing' THEN
    RAISE EXCEPTION 'This action was not started' USING ERRCODE = 'P0001', HINT = 'not_started';
  END IF;
  UPDATE public.chat_actions
     SET status = CASE WHEN coalesce(p_ok, false) THEN 'done' ELSE 'failed' END, result = p_result, error = left(p_error, 500), finished_at = now()
   WHERE id = v_a.id RETURNING * INTO v_a;
  RETURN jsonb_build_object('finished', true, 'reason', NULL, 'action', public._chat_action_json(v_a));
END
$function$;

-- freeze_settlements(p_trip_id uuid, p_snapshot jsonb, p_suggestions jsonb, p_known_paid_ids uuid[]) secdef=true anon=false auth=true cfg=search_path=public, pg_temp acl={postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.freeze_settlements(p_trip_id uuid, p_snapshot jsonb, p_suggestions jsonb, p_known_paid_ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_base text;
  v_item jsonb;
  v_from uuid;
  v_to uuid;
  v_amount numeric;
  v_currency text;
  v_deleted integer;
  v_inserted integer := 0;
  v_skipped integer := 0;
  v_seen text[] := ARRAY[]::text[];
  v_key text;
  v_dup integer;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;
  IF p_trip_id IS NULL THEN
    RAISE EXCEPTION 'Trip is required' USING ERRCODE = '22023';
  END IF;

  SELECT t.base_currency INTO v_base FROM public.trips t WHERE t.id = p_trip_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Trip not found' USING ERRCODE = 'P0002';
  END IF;

  PERFORM public.settlement_assert_can_manage(p_trip_id, v_uid);

  IF p_snapshot IS NULL OR jsonb_typeof(p_snapshot) <> 'object'
     OR jsonb_typeof(p_snapshot -> 'transactions') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'The frozen snapshot must be an object with a transactions list' USING ERRCODE = '22023';
  END IF;
  IF p_suggestions IS NULL OR jsonb_typeof(p_suggestions) <> 'array' THEN
    RAISE EXCEPTION 'Suggested payments must be a list' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(p_suggestions) > 500 THEN
    RAISE EXCEPTION 'Too many suggested payments' USING ERRCODE = '22023';
  END IF;

  -- One freeze/removal per trip at a time (released at commit/rollback).
  PERFORM pg_advisory_xact_lock(hashtextextended('settlement_freeze:' || p_trip_id::text, 0));

  -- >>> unclaimed_receipts guard (receipt_claims_v2): never freeze over unclaimed value, or over-claimed lines, on an itemised receipt.
  --     DETAIL is a JSON array of {id, description, unclaimed_minor | overclaimed_minor} (up to 20) so the client can open its dialog from it.
  DECLARE
    v_unclaimed_receipts integer;
    v_overclaimed_receipts integer;
    v_receipt_detail text;
  BEGIN
    SELECT count(*) INTO v_unclaimed_receipts FROM public._trip_unclaimed_receipts(p_trip_id);
    IF v_unclaimed_receipts > 0 THEN
      SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.expense_id, 'description', r.description, 'unclaimed_minor', r.unclaimed_minor)
                                ORDER BY r.unclaimed_minor DESC, r.description, r.expense_id), '[]'::jsonb)::text
        INTO v_receipt_detail
      FROM (SELECT u.* FROM public._trip_unclaimed_receipts(p_trip_id) u ORDER BY u.unclaimed_minor DESC, u.description, u.expense_id LIMIT 20) r;
      RAISE EXCEPTION '% % still % unclaimed items. Share or assign the leftovers first, then freeze.',
        v_unclaimed_receipts,
        CASE WHEN v_unclaimed_receipts = 1 THEN 'receipt' ELSE 'receipts' END,
        CASE WHEN v_unclaimed_receipts = 1 THEN 'has' ELSE 'have' END
        USING ERRCODE = 'P0001', HINT = 'unclaimed_receipts', DETAIL = v_receipt_detail;
    END IF;
    SELECT count(*) INTO v_overclaimed_receipts FROM public._trip_overclaimed_receipts(p_trip_id);
    IF v_overclaimed_receipts > 0 THEN
      SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.expense_id, 'description', r.description, 'overclaimed_minor', r.overclaimed_minor)
                                ORDER BY r.overclaimed_minor DESC, r.description, r.expense_id), '[]'::jsonb)::text
        INTO v_receipt_detail
      FROM (SELECT o.* FROM public._trip_overclaimed_receipts(p_trip_id) o ORDER BY o.overclaimed_minor DESC, o.description, o.expense_id LIMIT 20) r;
      RAISE EXCEPTION '% % more claimed on an item than it is worth. Share the leftovers again or fix who had what on % first, then freeze.',
        v_overclaimed_receipts,
        CASE WHEN v_overclaimed_receipts = 1 THEN 'receipt has' ELSE 'receipts have' END,
        CASE WHEN v_overclaimed_receipts = 1 THEN 'it' ELSE 'them' END
        USING ERRCODE = 'P0001', HINT = 'overclaimed_receipts', DETAIL = v_receipt_detail;
    END IF;
  END;
  -- <<< unclaimed_receipts guard

  -- 0a. Never freeze over a payment that looks recorded twice: the amounts the
  --     client computed would rest on a payment that may not be real. Same rule
  --     as the app: two non-suggested rows, same pair / amount / currency, made
  --     within 24h of each other, at least one of them still marked_paid.
  SELECT count(*) INTO v_dup
  FROM public.settlements a
  JOIN public.settlements b
    ON b.trip_id = a.trip_id AND b.id > a.id
   AND b.from_user_id = a.from_user_id AND b.to_user_id = a.to_user_id
   AND b.amount = a.amount
   AND COALESCE(b.currency, v_base) = COALESCE(a.currency, v_base)
   AND abs(extract(epoch FROM (b.created_at - a.created_at))) < 86400
  WHERE a.trip_id = p_trip_id
    AND a.status <> 'suggested' AND b.status <> 'suggested'
    AND (a.status = 'marked_paid' OR b.status = 'marked_paid');
  IF v_dup > 0 THEN
    RAISE EXCEPTION 'Some payments look recorded twice. Sort those out first (see the notice on Settle up), then freeze.'
      USING ERRCODE = 'P0001', HINT = 'duplicate_payments';
  END IF;

  -- 0b. Optimistic check: the client subtracted the marked-paid rows it saw. If
  --     any other unconfirmed payment exists now, the suggestions are stale.
  IF EXISTS (
    SELECT 1 FROM public.settlements s
     WHERE s.trip_id = p_trip_id AND s.status NOT IN ('suggested', 'confirmed')
       AND s.id <> ALL (COALESCE(p_known_paid_ids, ARRAY[]::uuid[]))
  ) THEN
    RAISE EXCEPTION 'Payments changed while you were freezing — try again'
      USING ERRCODE = 'P0001', HINT = 'stale';
  END IF;

  -- 1. Validate every suggestion BEFORE writing anything.
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_suggestions) LOOP
    IF jsonb_typeof(v_item) <> 'object'
       OR NOT (v_item ? 'from' AND v_item ? 'to' AND v_item ? 'amount') THEN
      RAISE EXCEPTION 'Each suggested payment needs from, to, amount and currency' USING ERRCODE = '22023';
    END IF;
    BEGIN
      v_from := (v_item ->> 'from')::uuid;
      v_to := (v_item ->> 'to')::uuid;
      v_amount := (v_item ->> 'amount')::numeric;
    EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN
      RAISE EXCEPTION 'A suggested payment has an invalid person or amount' USING ERRCODE = '22023';
    END;
    v_currency := NULLIF(btrim(v_item ->> 'currency'), '');
    IF v_currency IS NULL THEN
      RAISE EXCEPTION 'A suggested payment is missing its currency' USING ERRCODE = '22023';
    END IF;
    IF v_amount IS NULL OR v_amount = 'NaN'::numeric OR v_amount IN ('Infinity'::numeric, '-Infinity'::numeric)
       OR v_amount <= 0 OR v_amount >= 1e9 OR round(v_amount, 2) <= 0 THEN
      RAISE EXCEPTION 'A suggested payment must have an amount above zero' USING ERRCODE = '22023';
    END IF;
    IF v_from = v_to THEN
      RAISE EXCEPTION 'A suggested payment cannot be from and to the same person' USING ERRCODE = '22023';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.trip_participants p WHERE p.trip_id = p_trip_id AND p.user_id = v_from)
       OR NOT EXISTS (SELECT 1 FROM public.trip_participants p WHERE p.trip_id = p_trip_id AND p.user_id = v_to) THEN
      RAISE EXCEPTION 'A suggested payment involves someone who is not on this trip' USING ERRCODE = '22023';
    END IF;
  END LOOP;

  -- 2. Snapshot: same columns the client wrote directly before.
  UPDATE public.trips
  SET settlement_snapshot = p_snapshot,
      settlement_snapshot_at = now(),
      settlement_snapshot_by = v_uid
  WHERE id = p_trip_id;

  -- 3. Replace stale proposals. ONLY 'suggested': marked_paid / confirmed rows
  --    are real payment history and are never touched.
  DELETE FROM public.settlements WHERE trip_id = p_trip_id AND status = 'suggested';
  GET DIAGNOSTICS v_deleted = ROW_COUNT;

  -- 4. Insert the new proposals, skipping only repeats WITHIN the list. An
  --    existing marked_paid row is NOT a reason to skip: the client has already
  --    subtracted it, so skipping would subtract it twice and drop a real
  --    remaining payment (stale cases are caught by p_known_paid_ids above).
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_suggestions) LOOP
    v_from := (v_item ->> 'from')::uuid;
    v_to := (v_item ->> 'to')::uuid;
    v_amount := round((v_item ->> 'amount')::numeric, 2);
    v_currency := btrim(v_item ->> 'currency');
    v_key := v_from::text || ':' || v_to::text || ':' || v_amount::text || ':' || v_currency;

    IF v_key = ANY (v_seen) THEN
      v_skipped := v_skipped + 1;
      CONTINUE;
    END IF;
    v_seen := v_seen || v_key;

    INSERT INTO public.settlements
      (trip_id, from_user_id, to_user_id, amount, currency, status, created_by, settled_at)
    VALUES
      (p_trip_id, v_from, v_to, v_amount, v_currency, 'suggested', v_uid, now());
    v_inserted := v_inserted + 1;
  END LOOP;

  INSERT INTO public.activity_feed (trip_id, actor, verb, entity, metadata)
  VALUES (
    p_trip_id, v_uid, 'froze_settlement',
    jsonb_build_object('trip_id', p_trip_id),
    jsonb_build_object('transaction_count', jsonb_array_length(p_snapshot -> 'transactions'))
  );

  RETURN jsonb_build_object(
    'deleted_suggested', v_deleted,
    'inserted', v_inserted,
    'skipped_duplicates', v_skipped
  );
END;
$function$;

-- generate_invitation_code() secdef=true anon=true auth=true cfg=search_path=public acl={=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.generate_invitation_code()
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  new_code text;
  code_exists boolean;
BEGIN
  LOOP
    -- Generate 20-character code using uppercase letters and numbers
    new_code := upper(substring(md5(random()::text || clock_timestamp()::text) from 1 for 10) || 
                  substring(md5(random()::text || clock_timestamp()::text) from 1 for 10));
    
    -- Check if code already exists (using new_code to avoid ambiguity)
    SELECT EXISTS(
      SELECT 1 FROM public.invitations WHERE invitations.code = new_code
    ) INTO code_exists;
    
    -- Exit loop if unique
    EXIT WHEN NOT code_exists;
  END LOOP;
  
  RETURN new_code;
END;
$function$;

-- get_chat_availability(p_trip_id uuid) secdef=true anon=false auth=true cfg=search_path=public, pg_temp acl={postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.get_chat_availability(p_trip_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501', HINT = 'auth';
  END IF;
  IF p_trip_id IS NULL OR NOT (public.is_trip_participant(p_trip_id, v_uid) OR public._chat_is_site_admin(v_uid)) THEN
    RAISE EXCEPTION 'Not on this trip' USING ERRCODE = '42501', HINT = 'forbidden';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.trips t WHERE t.id = p_trip_id) THEN
    RAISE EXCEPTION 'Trip not found' USING ERRCODE = 'P0002', HINT = 'not_found';
  END IF;
  RETURN public._chat_availability_json(p_trip_id, v_uid);
END
$function$;

-- get_confirmation_summary(p_trip_id uuid) secdef=true anon=true auth=true cfg=search_path=public, pg_temp acl={=X/postgres,postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.get_confirmation_summary(p_trip_id uuid)
 RETURNS TABLE(status confirmation_status, count bigint, user_ids uuid[])
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT
    confirmation_status as status,
    COUNT(*) as count,
    ARRAY_AGG(user_id ORDER BY 
      CASE 
        WHEN confirmed_at IS NOT NULL THEN confirmed_at 
        ELSE created_at 
      END
    ) as user_ids
  FROM trip_participants
  WHERE trip_id = p_trip_id
  GROUP BY confirmation_status
  ORDER BY 
    CASE confirmation_status
      WHEN 'confirmed' THEN 1
      WHEN 'interested' THEN 2
      WHEN 'conditional' THEN 3
      WHEN 'waitlist' THEN 4
      WHEN 'pending' THEN 5
      WHEN 'cancelled' THEN 6
      WHEN 'declined' THEN 7
    END;
$function$;

-- get_confirmed_count(p_trip_id uuid) secdef=true anon=true auth=true cfg=search_path=public, pg_temp acl={=X/postgres,postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.get_confirmed_count(p_trip_id uuid)
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT COUNT(*)::INTEGER
  FROM trip_participants
  WHERE trip_id = p_trip_id
    AND confirmation_status = 'confirmed';
$function$;

-- get_invitation_admin_details() secdef=true anon=true auth=true cfg=search_path=public, pg_temp acl={postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.get_invitation_admin_details()
 RETURNS TABLE(invitation_id uuid, code text, trip_id uuid, status invitation_status, max_uses integer, current_uses integer, expires_at timestamp with time zone, invitation_created_at timestamp with time zone, used_at timestamp with time zone, account_user_id uuid, account_full_name text, account_email text, account_created_at timestamp with time zone, account_email_confirmed_at timestamp with time zone, account_last_sign_in_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF NOT public.is_admin(auth.uid()) THEN
    RAISE EXCEPTION 'Only admins can view invitation account details';
  END IF;

  RETURN QUERY
  SELECT
    i.id,
    i.code,
    i.trip_id,
    i.status,
    i.max_uses,
    i.current_uses,
    i.expires_at,
    i.created_at,
    i.used_at,
    pu.id,
    pu.full_name,
    au.email::text,
    au.created_at,
    au.email_confirmed_at,
    au.last_sign_in_at
  FROM public.invitations i
  LEFT JOIN public.users pu ON pu.id = i.used_by
  LEFT JOIN auth.users au ON au.id = i.used_by
  ORDER BY i.created_at DESC;
END;
$function$;

-- get_invitation_preview(p_code text) secdef=true anon=true auth=true cfg=search_path=public, pg_temp acl={=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.get_invitation_preview(p_code text)
 RETURNS TABLE(trip_name text, location text, start_date date, end_date date, accent_seed text, estimated_cost numeric, cost_currency text, confirmed_count integer, organizer_first_name text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF public.invitation_code_locked_out(p_code) THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT
    t.name                                   AS trip_name,
    t.location                               AS location,
    t.start_date                             AS start_date,
    t.end_date                               AS end_date,
    t.id::text                               AS accent_seed,
    t.estimated_accommodation_cost::numeric  AS estimated_cost,
    t.accommodation_cost_currency            AS cost_currency,
    (
      SELECT count(*)::int
      FROM public.trip_participants tp
      WHERE tp.trip_id = t.id
        AND tp.confirmation_status = 'confirmed'
    )                                        AS confirmed_count,
    COALESCE(u.first_name, split_part(u.full_name, ' ', 1)) AS organizer_first_name
  FROM public.invitations i
  JOIN public.trips t ON t.id = i.trip_id
  LEFT JOIN public.users u ON u.id = t.created_by
  WHERE i.code = upper(p_code)
    AND i.used_by IS NULL
    AND (i.expires_at IS NULL OR i.expires_at > now())
    AND i.trip_id IS NOT NULL;

  IF NOT FOUND THEN
    PERFORM public.log_invitation_probe(p_code, false, 'get_invitation_preview');
  END IF;
END;
$function$;

-- get_recent_failed_attempts(hours_back integer) secdef=true anon=true auth=true cfg=search_path=public acl={=X/postgres,postgres=X/postgres,service_role=X/postgres,authenticated=X/postgres}
CREATE OR REPLACE FUNCTION public.get_recent_failed_attempts(hours_back integer DEFAULT 24)
 RETURNS TABLE(code_attempted text, attempt_count bigint, last_attempt timestamp with time zone, ip_addresses text[])
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_is_admin boolean;
BEGIN
  SELECT role = 'admin' INTO v_is_admin
  FROM public.users
  WHERE id = auth.uid();

  IF NOT COALESCE(v_is_admin, false) THEN
    RAISE EXCEPTION 'Only admins can view invitation attempt monitoring data';
  END IF;

  RETURN QUERY
  SELECT
    ia.code_attempted,
    COUNT(*) AS attempt_count,
    MAX(ia.created_at) AS last_attempt,
    ARRAY_AGG(DISTINCT ia.ip_address::text) AS ip_addresses
  FROM public.invitation_attempts ia
  WHERE ia.created_at > now() - (hours_back || ' hours')::interval
    AND ia.success = false
  GROUP BY ia.code_attempted
  HAVING COUNT(*) > 2
  ORDER BY attempt_count DESC, last_attempt DESC;
END;
$function$;

-- guard_chat_action_update() secdef=false anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres}
CREATE OR REPLACE FUNCTION public.guard_chat_action_update()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.trip_id IS DISTINCT FROM OLD.trip_id OR NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.turn_id IS DISTINCT FROM OLD.turn_id
     OR NEW.kind IS DISTINCT FROM OLD.kind OR NEW.params IS DISTINCT FROM OLD.params OR NEW.requires IS DISTINCT FROM OLD.requires OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'A proposed action cannot be changed' USING ERRCODE = 'P0001', HINT = 'immutable';
  END IF;
  RETURN NEW;
END
$function$;

-- guard_chat_site_settings_delete() secdef=false anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres}
CREATE OR REPLACE FUNCTION public.guard_chat_site_settings_delete()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  RAISE EXCEPTION 'The site chat settings row cannot be deleted; change it with admin_set_chat_settings()' USING ERRCODE = 'P0001', HINT = 'immutable';
END
$function$;

-- guard_claim_closed() secdef=false anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres}
CREATE OR REPLACE FUNCTION public.guard_claim_closed()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_closed timestamptz;
BEGIN
  IF current_user IN ('authenticated', 'anon') THEN
    SELECT e.claims_closed_at INTO v_closed FROM public.expenses e WHERE e.id = CASE WHEN TG_OP = 'DELETE' THEN OLD.expense_id ELSE NEW.expense_id END;
    IF v_closed IS NOT NULL THEN
      RAISE EXCEPTION 'The leftovers on this receipt have already been shared; ask the person who paid to reopen it' USING ERRCODE = 'P0001', HINT = 'claims_closed';
    END IF;
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END
$function$;

-- guard_claim_overclaim() secdef=false anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres}
CREATE OR REPLACE FUNCTION public.guard_claim_overclaim()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_qty numeric;
  v_expense uuid;
  v_sum numeric;
  v_rows bigint;
  v_frozen boolean;
BEGIN
  IF current_user IN ('authenticated', 'anon') THEN
    -- A write that changes nothing about WHAT is claimed (e.g. the confirmed flag) is not checked.
    IF TG_OP = 'UPDATE' AND NEW.quantity_claimed IS NOT DISTINCT FROM OLD.quantity_claimed AND NEW.line_item_id = OLD.line_item_id
       AND NEW.amount_owed IS NOT DISTINCT FROM OLD.amount_owed AND NEW.user_id = OLD.user_id AND NEW.expense_id = OLD.expense_id THEN
      RETURN NEW;
    END IF;
    SELECT li.quantity, li.expense_id INTO v_qty, v_expense FROM public.expense_line_items li WHERE li.id = NEW.line_item_id;
    IF FOUND THEN
      -- The claim's expense_id must be the line's own expense (the column is client-supplied; every guard below keys on the line's expense).
      IF NEW.expense_id IS DISTINCT FROM v_expense THEN
        RAISE EXCEPTION 'That item belongs to a different expense' USING ERRCODE = 'P0001', HINT = 'bad_expense';
      END IF;
      -- No claim changes while the trip's balances are frozen (the same test the RPCs use). The old front end already locks the claim page
      -- while frozen, so this only stops a stale page from desyncing claims from the frozen snapshot. Removing a claim stays possible (DELETE).
      SELECT t.settlement_snapshot IS NOT NULL INTO v_frozen
      FROM public.expenses e JOIN public.trips t ON t.id = e.trip_id WHERE e.id = v_expense;
      IF coalesce(v_frozen, false) THEN
        RAISE EXCEPTION 'Balances are frozen for this trip. Ask an organizer to unfreeze before changing who had what.'
          USING ERRCODE = 'P0001', HINT = 'frozen';
      END IF;
    END IF;
    IF FOUND AND v_qty > 0 THEN
      PERFORM pg_advisory_xact_lock(hashtextextended('receipt_claims:' || v_expense::text, 0));
      SELECT coalesce(sum(c.quantity_claimed), 0), count(*) INTO v_sum, v_rows
      FROM public.expense_item_claims c WHERE c.line_item_id = NEW.line_item_id AND c.id <> NEW.id;
      -- refuse only when the line was within its limit before this write and this write takes it over
      IF v_sum <= v_qty + 0.011 + 0.01 * v_rows
         AND v_sum + NEW.quantity_claimed > v_qty + 0.011 + 0.01 * v_rows THEN
        RAISE EXCEPTION 'There is not that much of this item left to claim' USING ERRCODE = 'P0001', HINT = 'overclaimed';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END
$function$;

-- guard_claim_provenance() secdef=false anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres}
CREATE OR REPLACE FUNCTION public.guard_claim_provenance()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF current_user IN ('authenticated', 'anon') THEN
    IF TG_OP = 'INSERT' THEN
      NEW.source := 'self';
      NEW.created_by := auth.uid();
      NEW.leftover_quantity := 0;
      NEW.leftover_amount := 0;
    ELSE
      NEW.source := OLD.source;
      NEW.created_by := OLD.created_by;
      NEW.leftover_quantity := least(OLD.leftover_quantity, NEW.quantity_claimed);
      NEW.leftover_amount := least(OLD.leftover_amount, NEW.amount_owed);
    END IF;
  END IF;
  RETURN NEW;
END
$function$;

-- guard_claim_response() secdef=false anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres}
CREATE OR REPLACE FUNCTION public.guard_claim_response()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_row public.expense_claim_responses;
  v_state jsonb;
  v_trip uuid;
  v_client boolean := current_user IN ('authenticated', 'anon');
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW.expense_id IS DISTINCT FROM OLD.expense_id OR NEW.user_id IS DISTINCT FROM OLD.user_id) THEN
    RAISE EXCEPTION 'A response cannot be moved to another receipt or person' USING ERRCODE = 'P0001', HINT = 'bad_response';
  END IF;
  v_row := CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  IF v_client THEN
    SELECT e.trip_id INTO v_trip FROM public.expenses e WHERE e.id = v_row.expense_id;
    IF v_trip IS NOT NULL THEN
      PERFORM pg_advisory_xact_lock(hashtextextended('settlement_freeze:' || v_trip::text, 0));
      PERFORM pg_advisory_xact_lock(hashtextextended('receipt_claims:' || v_row.expense_id::text, 0));
    END IF;
  END IF;
  v_state := public._receipt_response_state(v_row.expense_id, v_row.user_id);
  IF TG_OP <> 'DELETE' THEN
    IF NEW.response = 'not_there' THEN
      IF coalesce((v_state ->> 'is_payer')::boolean, false) THEN
        RAISE EXCEPTION 'The person who paid is always on the receipt' USING ERRCODE = 'P0001', HINT = 'payer_not_there';
      END IF;
      IF coalesce((v_state ->> 'has_own_claims')::boolean, false) THEN
        RAISE EXCEPTION 'Take yourself off your items first, then say you weren''t there' USING ERRCODE = 'P0001', HINT = 'has_claims';
      END IF;
      IF coalesce((v_state ->> 'holds_chosen_leftover')::boolean, false) THEN
        RAISE EXCEPTION 'The person who paid gave the rest of this receipt to you; ask them to change that first' USING ERRCODE = 'P0001', HINT = 'has_leftovers';
      END IF;
    END IF;
  END IF;
  IF v_client THEN
    IF coalesce((v_state ->> 'frozen')::boolean, false) THEN
      RAISE EXCEPTION 'Balances are frozen for this trip. Ask an organizer to unfreeze before changing who had what.'
        USING ERRCODE = 'P0001', HINT = 'frozen';
    END IF;
    IF coalesce((v_state ->> 'closed')::boolean, false) THEN
      RAISE EXCEPTION 'The leftovers on this receipt have already been shared' USING ERRCODE = 'P0001', HINT = 'claims_closed';
    END IF;
    IF coalesce((v_state ->> 'deadline_passed')::boolean, false) THEN
      RAISE EXCEPTION 'The deadline for this receipt has passed' USING ERRCODE = 'P0001', HINT = 'deadline_passed';
    END IF;
    IF TG_OP <> 'DELETE' THEN
      NEW.responded_at := now();
    END IF;
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END
$function$;

-- guard_expense_claim_state() secdef=false anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres}
CREATE OR REPLACE FUNCTION public.guard_expense_claim_state()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF current_user IN ('authenticated', 'anon') THEN
    -- A CLOSED receipt (the leftovers were applied) is immutable for clients: what the ledger is built from cannot move behind the claims. Only reopen_receipt_claims
    -- (then the normal edit paths) lifts this. Description, category, receipt_url, vendor, date etc. stay editable; the definer functions are not clients.
    IF TG_OP = 'UPDATE' AND OLD.claims_closed_at IS NOT NULL
       AND (NEW.amount IS DISTINCT FROM OLD.amount OR NEW.currency IS DISTINCT FROM OLD.currency OR NEW.paid_by IS DISTINCT FROM OLD.paid_by
            OR NEW.participant_ids IS DISTINCT FROM OLD.participant_ids OR NEW.fx_rate IS DISTINCT FROM OLD.fx_rate
            OR NEW.base_currency_amount IS DISTINCT FROM OLD.base_currency_amount
            OR (coalesce(OLD.ai_parsed, false) AND NOT coalesce(NEW.ai_parsed, false))) THEN
      RAISE EXCEPTION 'The leftovers on this receipt have already been shared; ask the person who paid to reopen it' USING ERRCODE = 'P0001', HINT = 'claims_closed';
    END IF;
    IF TG_OP = 'INSERT' THEN
      NEW.claim_deadline := NULL;
      NEW.claims_sent_at := NULL;
      NEW.claims_closed_at := NULL;
    ELSE
      NEW.claim_deadline := OLD.claim_deadline;
      NEW.claims_sent_at := OLD.claims_sent_at;
      NEW.claims_closed_at := OLD.claims_closed_at;
    END IF;
  END IF;
  -- A sent receipt that is converted back to a PLAIN expense (ai_parsed true -> false) is no longer claimable: the claim state goes with it, for every writer.
  IF TG_OP = 'UPDATE' AND coalesce(OLD.ai_parsed, false) AND NOT coalesce(NEW.ai_parsed, false) THEN
    NEW.claim_deadline := NULL;
    NEW.claims_sent_at := NULL;
    NEW.claims_closed_at := NULL;
  END IF;
  RETURN NEW;
END
$function$;

-- guard_expense_leftover_mode() secdef=false anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres}
CREATE OR REPLACE FUNCTION public.guard_expense_leftover_mode()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF current_user IN ('authenticated', 'anon') THEN
    IF TG_OP = 'INSERT' THEN
      NEW.leftover_mode := NULL;
      NEW.leftover_user_id := NULL;
    ELSE
      NEW.leftover_mode := OLD.leftover_mode;
      NEW.leftover_user_id := OLD.leftover_user_id;
    END IF;
  END IF;
  RETURN NEW;
END
$function$;

-- guard_frozen_expense() secdef=false anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres}
CREATE OR REPLACE FUNCTION public.guard_frozen_expense()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_trip uuid;
  -- cosmetic whitelist (see the header)
  w text[] := ARRAY['description', 'category', 'vendor_name', 'location', 'receipt_url', 'receipt_date', 'payment_date', 'place_id', 'option_id',
                    'booking_id', 'ai_parsed_data', 'parsing_error', 'updated_at'];
BEGIN
  IF current_user NOT IN ('authenticated', 'anon') THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  v_trip := CASE WHEN TG_OP = 'INSERT' THEN NEW.trip_id ELSE OLD.trip_id END;
  IF NOT public._trip_frozen_for_write(v_trip) THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  IF TG_OP = 'UPDATE' AND (to_jsonb(NEW) - w) IS NOT DISTINCT FROM (to_jsonb(OLD) - w) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Balances are frozen while people settle up, so expenses can''t be added or changed. An organizer can unfreeze them in Settle up.'
    USING ERRCODE = 'P0001', HINT = 'frozen';
END
$function$;

-- guard_frozen_expense_child() secdef=false anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres}
CREATE OR REPLACE FUNCTION public.guard_frozen_expense_child()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_id uuid;
BEGIN
  IF current_user NOT IN ('authenticated', 'anon') THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  -- both sides of an UPDATE that moves a row to another expense
  FOREACH v_id IN ARRAY ARRAY[CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE OLD.expense_id END, CASE WHEN TG_OP = 'DELETE' THEN NULL ELSE NEW.expense_id END] LOOP
    IF v_id IS NOT NULL THEN
      IF public._expense_frozen_for_write(v_id) THEN
        RAISE EXCEPTION 'Balances are frozen while people settle up, so expenses can''t be added or changed. An organizer can unfreeze them in Settle up.'
          USING ERRCODE = 'P0001', HINT = 'frozen';
      END IF;
    END IF;
  END LOOP;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END
$function$;

-- guard_immutable_keys() secdef=false anon=true auth=true cfg=search_path=public, pg_temp acl={=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.guard_immutable_keys()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF TG_TABLE_NAME = 'expenses' THEN
    IF NEW.trip_id IS DISTINCT FROM OLD.trip_id THEN
      RAISE EXCEPTION 'expenses.trip_id is immutable';
    END IF;
  ELSIF TG_TABLE_NAME = 'expense_splits' THEN
    IF NEW.expense_id IS DISTINCT FROM OLD.expense_id
       OR NEW.user_id IS DISTINCT FROM OLD.user_id THEN
      RAISE EXCEPTION 'expense_splits keys are immutable';
    END IF;
  ELSIF TG_TABLE_NAME = 'settlements' THEN
    IF NEW.trip_id IS DISTINCT FROM OLD.trip_id
       OR NEW.from_user_id IS DISTINCT FROM OLD.from_user_id
       OR NEW.to_user_id IS DISTINCT FROM OLD.to_user_id THEN
      RAISE EXCEPTION 'settlements keys are immutable';
    END IF;
  ELSIF TG_TABLE_NAME = 'trips' THEN
    IF NEW.created_by IS DISTINCT FROM OLD.created_by THEN
      RAISE EXCEPTION 'trips.created_by is immutable';
    END IF;
  ELSIF TG_TABLE_NAME = 'trip_participants' THEN
    IF NEW.trip_id IS DISTINCT FROM OLD.trip_id
       OR NEW.user_id IS DISTINCT FROM OLD.user_id THEN
      RAISE EXCEPTION 'trip_participants keys are immutable';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

-- guard_line_items_closed() secdef=false anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres}
CREATE OR REPLACE FUNCTION public.guard_line_items_closed()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_closed timestamptz;
BEGIN
  IF current_user IN ('authenticated', 'anon') THEN
    SELECT e.claims_closed_at INTO v_closed FROM public.expenses e WHERE e.id = CASE WHEN TG_OP = 'DELETE' THEN OLD.expense_id ELSE NEW.expense_id END;
    IF v_closed IS NOT NULL THEN
      RAISE EXCEPTION 'The leftovers on this receipt have already been shared; ask the person who paid to reopen it' USING ERRCODE = 'P0001', HINT = 'claims_closed';
    END IF;
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END
$function$;

-- guard_option_votes_closed_question() secdef=true anon=false auth=false cfg=search_path=public acl={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.guard_option_votes_closed_question()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_option_id uuid;
  v_status    public.section_status;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  FOR v_option_id IN
    SELECT DISTINCT x
    FROM unnest(ARRAY[
      CASE WHEN TG_OP IN ('UPDATE', 'DELETE') THEN OLD.option_id END,
      CASE WHEN TG_OP IN ('INSERT', 'UPDATE') THEN NEW.option_id END
    ]) AS x
    WHERE x IS NOT NULL
  LOOP
    SELECT ps.status
      INTO v_status
      FROM public.options o
      JOIN public.planning_sections ps ON ps.id = o.section_id
     WHERE o.id = v_option_id;

    IF FOUND AND v_status = 'completed' THEN
      RAISE EXCEPTION 'Voting is closed for this question'
        USING ERRCODE = 'P0001',
              HINT = 'voting_closed';
    END IF;
  END LOOP;

  RETURN COALESCE(NEW, OLD);
END;
$function$;

-- guard_participant_removal() secdef=true anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.guard_participant_removal()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_net numeric;
  v_unconv int;
BEGIN
  IF NOT (OLD.active IS TRUE AND NEW.active IS NOT TRUE) THEN
    RETURN NEW;
  END IF;
  -- System callers (service role, SQL editor, cron) are not blocked.
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.settlements st
    WHERE st.trip_id = OLD.trip_id
      AND (st.from_user_id = OLD.user_id OR st.to_user_id = OLD.user_id)
      AND coalesce(st.status, 'confirmed') <> 'confirmed'
  ) THEN
    RAISE EXCEPTION 'Cannot remove this person: a payment involving them is still in progress (suggested or marked paid). Let it finish first, or, if it is only an out-of-date suggestion, ask an organizer to unfreeze balances on the Settle up tab (and freeze again) to refresh the suggestions.'
      USING ERRCODE = '23514';
  END IF;

  SELECT b.net_minor, b.unconvertible_expenses INTO v_net, v_unconv
  FROM public.trip_participant_balance_minor(OLD.trip_id, OLD.user_id) b;

  IF v_unconv > 0 THEN
    RAISE EXCEPTION 'Cannot remove this person: % expense(s) involving them have no exchange rate yet, so their balance is unknown.', v_unconv
      USING ERRCODE = '23514';
  END IF;

  IF abs(v_net) > 1 THEN
    RAISE EXCEPTION 'Cannot remove this person: they still have an open balance. Settle up first.'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$function$;

-- guard_participant_role_change() secdef=true anon=true auth=true cfg=search_path=public acl={=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.guard_participant_role_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.role IS DISTINCT FROM OLD.role THEN
    IF NOT (
      public.is_trip_organizer(NEW.trip_id, auth.uid())
      OR EXISTS (
        SELECT 1 FROM public.users
        WHERE id = auth.uid() AND role = 'admin'::public.user_role
      )
    ) THEN
      RAISE EXCEPTION 'Only trip organizers may change participant roles';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

-- guard_question_passes_closed_question() secdef=true anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.guard_question_passes_closed_question()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_status public.section_status;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  SELECT ps.status
    INTO v_status
    FROM public.planning_sections ps
   WHERE ps.id = COALESCE(NEW.section_id, OLD.section_id);

  IF FOUND AND v_status = 'completed' THEN
    RAISE EXCEPTION 'Voting is closed for this question'
      USING ERRCODE = 'P0001',
            HINT = 'voting_closed';
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$function$;

-- guard_selections_closed_question() secdef=true anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.guard_selections_closed_question()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_option_id  uuid;
  v_section_id uuid;
  v_status     public.section_status;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  FOR v_option_id IN
    SELECT DISTINCT x
    FROM unnest(ARRAY[
      CASE WHEN TG_OP IN ('UPDATE', 'DELETE') THEN OLD.option_id END,
      CASE WHEN TG_OP IN ('INSERT', 'UPDATE') THEN NEW.option_id END
    ]) AS x
    WHERE x IS NOT NULL
  LOOP
    SELECT ps.id, ps.status
      INTO v_section_id, v_status
      FROM public.options o
      JOIN public.planning_sections ps ON ps.id = o.section_id
     WHERE o.id = v_option_id;

    IF FOUND AND v_status = 'completed' THEN
      -- delete_question() (SECURITY DEFINER, below) sets this for its own
      -- transaction only, naming the one section it is deleting.
      IF TG_OP = 'DELETE'
         AND COALESCE(current_setting('app.deleting_question', true), '') = v_section_id::text THEN
        CONTINUE;
      END IF;

      RAISE EXCEPTION 'Answers are closed for this question'
        USING ERRCODE = 'P0001',
              HINT = 'answers_closed';
    END IF;
  END LOOP;

  RETURN COALESCE(NEW, OLD);
END;
$function$;

-- guard_settlement_insert() secdef=true anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.guard_settlement_insert()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF NEW.amount IS NULL OR NOT (NEW.amount > 0 AND NEW.amount < 100000000) THEN
    RAISE EXCEPTION 'A payment must have an amount above zero' USING ERRCODE = '22023';
  END IF;
  IF v_uid IS NULL OR public._settlement_can_manage(NEW.trip_id, v_uid) THEN
    RETURN NEW; -- service role / maintenance, or someone who can manage the trip
  END IF;
  RAISE EXCEPTION 'Only organizers can record a payment directly' USING ERRCODE = '42501';
END $function$;

-- guard_settlement_party_update() secdef=true anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.guard_settlement_party_update()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  is_privileged boolean;
  v_uid uuid := auth.uid();
  v_rest_same boolean;
BEGIN
  is_privileged := (OLD.created_by = v_uid AND OLD.created_at > now() - interval '24 hours'
                      AND public._settlement_can_manage(OLD.trip_id, v_uid))
                    OR public.is_trip_organizer(OLD.trip_id, v_uid);

  -- Nobody sets last_retracted_at directly: whatever the client sent is discarded, then the guard itself stamps it
  -- when (and only when) the payment goes back from marked_paid to suggested.
  NEW.last_retracted_at := OLD.last_retracted_at;
  IF OLD.status = 'marked_paid' AND NEW.status = 'suggested' THEN
    NEW.last_retracted_at := now();
  END IF;

  -- The flag only exists while the payment is marked paid.
  IF NEW.status IS DISTINCT FROM 'marked_paid' THEN
    NEW.receipt_disputed_at := NULL;
  END IF;

  IF is_privileged THEN
    -- An organizer may edit a payment, but never into NaN / Infinity / zero / negative / absurd.
    IF NEW.amount IS DISTINCT FROM OLD.amount
       AND (NEW.amount IS NULL OR NOT (NEW.amount > 0 AND NEW.amount < 100000000)) THEN
      RAISE EXCEPTION 'A payment must have an amount above zero' USING ERRCODE = '22023';
    END IF;
    IF OLD.status = 'marked_paid' AND NEW.status = 'suggested' THEN
      -- Taking a payment back: the mark-paid details no longer apply. Only fields the organizer did NOT
      -- explicitly change in this same update are reset (a value they set on purpose is kept).
      IF NEW.payment_method IS NOT DISTINCT FROM OLD.payment_method THEN NEW.payment_method := NULL; END IF;
      IF NEW.notes IS NOT DISTINCT FROM OLD.notes THEN NEW.notes := NULL; END IF;
      IF NEW.settled_at IS NOT DISTINCT FROM OLD.settled_at THEN NEW.settled_at := COALESCE(OLD.created_at, now()); END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.created_by IS DISTINCT FROM OLD.created_by OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'May not change who created this settlement or when';
  END IF;

  IF v_uid = OLD.from_user_id THEN
    IF OLD.status = 'suggested' AND NEW.status = 'marked_paid' THEN
      IF NEW.amount IS DISTINCT FROM OLD.amount OR NEW.currency IS DISTINCT FROM OLD.currency THEN
        RAISE EXCEPTION 'Payer may not change the settlement amount or currency';
      END IF;
      NEW.receipt_disputed_at := NULL;
      RETURN NEW;
    ELSIF OLD.status = 'marked_paid' AND NEW.status = 'marked_paid' THEN
      -- "I've sent it - ask again": clear the receiver's "not received", nothing else. SERVER ONLY: a payer must not
      -- be able to erase the receiver's "no" with a direct client update. clear_receipt_dispute() (service role only,
      -- after payment-notice's own checks and caps) sets auth.role() = 'service_role' with auth.uid() = the payer.
      IF auth.role() IS DISTINCT FROM 'service_role' THEN
        RAISE EXCEPTION 'A not-received flag can only be cleared by asking the receiver again from the app';
      END IF;
      v_rest_same := (to_jsonb(NEW) - 'receipt_disputed_at' - 'updated_at') IS NOT DISTINCT FROM (to_jsonb(OLD) - 'receipt_disputed_at' - 'updated_at');
      IF OLD.receipt_disputed_at IS NULL OR NEW.receipt_disputed_at IS NOT NULL OR NOT v_rest_same THEN
        RAISE EXCEPTION 'Payer may only mark a suggested settlement as paid, clear a not-received flag, or take a payment back';
      END IF;
      RETURN NEW;
    ELSIF OLD.status = 'marked_paid' AND NEW.status = 'suggested' THEN
      -- "I haven't paid yet": retract. Only the mark-paid details, the flag and the guard-stamped boundary may differ.
      v_rest_same := (to_jsonb(NEW) - 'status' - 'payment_method' - 'notes' - 'settled_at' - 'receipt_disputed_at' - 'last_retracted_at' - 'updated_at')
                     IS NOT DISTINCT FROM (to_jsonb(OLD) - 'status' - 'payment_method' - 'notes' - 'settled_at' - 'receipt_disputed_at' - 'last_retracted_at' - 'updated_at');
      IF NOT v_rest_same THEN
        RAISE EXCEPTION 'Taking a payment back may not change the amount, currency or people';
      END IF;
      NEW.payment_method := NULL;
      NEW.notes := NULL;
      NEW.settled_at := COALESCE(OLD.created_at, now());
      NEW.receipt_disputed_at := NULL;
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Payer may only mark a suggested settlement as paid, clear a not-received flag, or take a payment back';
  ELSIF v_uid = OLD.to_user_id THEN
    IF OLD.status = 'marked_paid' AND NEW.status = 'marked_paid' THEN
      -- "It hasn't arrived": set the flag, nothing else.
      v_rest_same := (to_jsonb(NEW) - 'receipt_disputed_at' - 'updated_at') IS NOT DISTINCT FROM (to_jsonb(OLD) - 'receipt_disputed_at' - 'updated_at');
      IF OLD.receipt_disputed_at IS NOT NULL OR NEW.receipt_disputed_at IS NULL OR NOT v_rest_same THEN
        RAISE EXCEPTION 'Payee may only confirm a settlement already marked paid, or say it has not arrived';
      END IF;
      NEW.receipt_disputed_at := now();
      RETURN NEW;
    END IF;
    IF OLD.status IS DISTINCT FROM 'marked_paid' OR NEW.status IS DISTINCT FROM 'confirmed' THEN
      RAISE EXCEPTION 'Payee may only confirm a settlement already marked paid';
    END IF;
    IF NEW.amount IS DISTINCT FROM OLD.amount OR NEW.currency IS DISTINCT FROM OLD.currency
       OR NEW.payment_method IS DISTINCT FROM OLD.payment_method OR NEW.notes IS DISTINCT FROM OLD.notes
       OR NEW.settled_at IS DISTINCT FROM OLD.settled_at THEN
      RAISE EXCEPTION 'Confirming may not change the payer''s recorded payment details';
    END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Not permitted to update this settlement'; -- fail closed
END;
$function$;

-- guard_todo_update() secdef=true anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.guard_todo_update()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RETURN NEW;
  END IF;

  IF NEW.trip_id IS DISTINCT FROM OLD.trip_id OR NEW.created_by IS DISTINCT FROM OLD.created_by THEN
    RAISE EXCEPTION 'A to-do cannot be moved or re-owned' USING ERRCODE = '42501';
  END IF;

  IF NEW.assigned_to IS DISTINCT FROM OLD.assigned_to
     AND NEW.assigned_to IS NOT NULL
     AND NEW.assigned_to <> v_uid
     AND OLD.created_by IS DISTINCT FROM v_uid
     AND NOT public.is_admin(v_uid)
     AND NOT EXISTS (SELECT 1 FROM public.trips t WHERE t.id = OLD.trip_id AND t.created_by = v_uid)
     AND NOT EXISTS (
       SELECT 1 FROM public.trip_participants tp
       WHERE tp.trip_id = OLD.trip_id AND tp.user_id = v_uid AND tp.active AND tp.role = 'organizer'
     ) THEN
    RAISE EXCEPTION 'Only the creator or an organizer can assign this to someone else' USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$function$;

-- guard_trip_settlement_columns() secdef=false anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres}
CREATE OR REPLACE FUNCTION public.guard_trip_settlement_columns()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF current_user IN ('authenticated', 'anon') THEN
    IF TG_OP = 'INSERT' THEN
      NEW.settlement_snapshot := NULL;
      NEW.settlement_snapshot_at := NULL;
      NEW.settlement_snapshot_by := NULL;
    ELSIF NEW.settlement_snapshot IS DISTINCT FROM OLD.settlement_snapshot
          OR NEW.settlement_snapshot_at IS DISTINCT FROM OLD.settlement_snapshot_at
          OR NEW.settlement_snapshot_by IS DISTINCT FROM OLD.settlement_snapshot_by THEN
      RAISE EXCEPTION 'Freeze and unfreeze through Settle up (reload the app if this keeps happening).' USING ERRCODE = 'P0001', HINT = 'use_rpc';
    END IF;
  END IF;
  RETURN NEW;
END
$function$;

-- guard_user_role_change() secdef=true anon=true auth=true cfg=search_path=public acl={=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.guard_user_role_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.role IS DISTINCT FROM OLD.role THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.users
      WHERE id = auth.uid() AND role = 'admin'::public.user_role
    ) THEN
      RAISE EXCEPTION 'Only admins may change user roles';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

-- handle_new_user() secdef=true anon=true auth=true cfg=search_path=public acl={=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.handle_new_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  INSERT INTO public.users (
    id, 
    email, 
    first_name,
    last_name,
    full_name,
    avatar_data,
    avatar_url
  )
  VALUES (
    NEW.id,
    NEW.email,
    (NEW.raw_user_meta_data->>'first_name'::text),
    (NEW.raw_user_meta_data->>'last_name'::text),
    COALESCE(
      (NEW.raw_user_meta_data->>'full_name'::text),
      ((NEW.raw_user_meta_data->>'first_name'::text) || ' ' || (NEW.raw_user_meta_data->>'last_name'::text))
    ),
    (NEW.raw_user_meta_data->'avatar_data'),
    (NEW.raw_user_meta_data->>'avatar_url'::text)
  );
  RETURN NEW;
END;
$function$;

-- handle_updated_at() secdef=false anon=true auth=true cfg=search_path=public acl={=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.handle_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$function$;

-- handle_user_email_changed() secdef=true anon=true auth=true cfg=search_path=public acl={=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.handle_user_email_changed()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.email IS DISTINCT FROM OLD.email THEN
    UPDATE public.users
    SET email = NEW.email
    WHERE id = NEW.id
      AND email IS DISTINCT FROM NEW.email;
  END IF;
  RETURN NEW;
END;
$function$;

-- handle_user_email_confirmed() secdef=true anon=true auth=true cfg=search_path=public acl={=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.handle_user_email_confirmed()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  -- When email is confirmed, update invitation status
  IF NEW.email_confirmed_at IS NOT NULL AND OLD.email_confirmed_at IS NULL THEN
    UPDATE invitations
    SET status = 'completed'::invitation_status
    WHERE used_by = NEW.id
      AND status = 'pending_verification'::invitation_status;
  END IF;
  
  RETURN NEW;
END;
$function$;

-- invitation_code_locked_out(p_code text) secdef=true anon=true auth=true cfg=search_path=public, pg_temp acl={=X/postgres,postgres=X/postgres,service_role=X/postgres}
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

-- is_admin(p_user_id uuid) secdef=true anon=true auth=true cfg=search_path=public, pg_temp acl={=X/postgres,postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.is_admin(p_user_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.users
    WHERE id = p_user_id AND role = 'admin'::public.user_role
  );
$function$;

-- is_trip_organizer(p_trip_id uuid, p_user_id uuid) secdef=true anon=true auth=true cfg=search_path=public, pg_temp acl={=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.is_trip_organizer(p_trip_id uuid, p_user_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT EXISTS (
    SELECT 1 
    FROM public.trip_participants 
    WHERE trip_id = p_trip_id 
    AND user_id = p_user_id
    AND role = 'organizer'
  );
$function$;

-- is_trip_participant(p_trip_id uuid, p_user_id uuid) secdef=true anon=true auth=true cfg=search_path=public, pg_temp acl={=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.is_trip_participant(p_trip_id uuid, p_user_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT EXISTS (
    SELECT 1 
    FROM public.trip_participants 
    WHERE trip_id = p_trip_id 
    AND user_id = p_user_id
  );
$function$;

-- issue_payment_confirm_token(p_settlement_id uuid, p_token_hash text) secdef=true anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.issue_payment_confirm_token(p_settlement_id uuid, p_token_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  s public.settlements%ROWTYPE;
  v_cur text;
  v_exp timestamptz;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service role only' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO s FROM public.settlements WHERE id = p_settlement_id FOR UPDATE;
  IF NOT FOUND OR s.status IS DISTINCT FROM 'marked_paid' THEN
    RETURN jsonb_build_object('result', 'not_marked_paid');
  END IF;
  SELECT COALESCE(s.currency, t.base_currency, 'GBP') INTO v_cur FROM public.trips t WHERE t.id = s.trip_id;
  v_cur := COALESCE(v_cur, s.currency, 'GBP');
  UPDATE public.payment_confirm_tokens
     SET used_at = now(), used_action = 'superseded'
   WHERE settlement_id = s.id AND receiver_id = s.to_user_id AND used_at IS NULL;
  INSERT INTO public.payment_confirm_tokens (settlement_id, receiver_id, token_hash, amount, currency)
  VALUES (s.id, s.to_user_id, p_token_hash, s.amount, v_cur)
  RETURNING expires_at INTO v_exp;
  RETURN jsonb_build_object('result', 'issued', 'expires_at', v_exp);
END $function$;

-- issue_receipt_claim_token(p_expense_id uuid, p_user_id uuid, p_token_hash text) secdef=true anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.issue_receipt_claim_token(p_expense_id uuid, p_user_id uuid, p_token_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_exp public.expenses;
  v_frozen boolean;
  v_exp_at timestamptz;
  v_id uuid;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service role only' USING ERRCODE = '42501';
  END IF;
  IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' THEN
    RETURN jsonb_build_object('result', 'bad_hash');
  END IF;
  SELECT * INTO v_exp FROM public.expenses WHERE id = p_expense_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('result', 'not_found');
  END IF;
  IF v_exp.claims_sent_at IS NULL THEN
    RETURN jsonb_build_object('result', 'not_sent');
  END IF;
  IF v_exp.claims_closed_at IS NOT NULL THEN
    RETURN jsonb_build_object('result', 'claims_closed');
  END IF;
  SELECT t.settlement_snapshot IS NOT NULL INTO v_frozen FROM public.trips t WHERE t.id = v_exp.trip_id;
  IF coalesce(v_frozen, false) THEN
    RETURN jsonb_build_object('result', 'frozen');
  END IF;
  IF NOT (p_user_id = ANY (public._receipt_tagged(p_expense_id)))
     AND NOT EXISTS (SELECT 1 FROM public.expense_claim_responses r WHERE r.expense_id = p_expense_id AND r.user_id = p_user_id) THEN
    RETURN jsonb_build_object('result', 'not_on_receipt');
  END IF;
  v_exp_at := greatest(now() + interval '1 hour', coalesce(v_exp.claim_deadline, now()) + interval '7 days');
  INSERT INTO public.receipt_claim_tokens (expense_id, user_id, token_hash, expires_at)
  VALUES (p_expense_id, p_user_id, p_token_hash, v_exp_at)
  RETURNING id INTO v_id;
  UPDATE public.receipt_claim_tokens t SET used_at = now()
   WHERE t.expense_id = p_expense_id AND t.user_id = p_user_id AND t.used_at IS NULL
     AND t.id NOT IN (SELECT t2.id FROM public.receipt_claim_tokens t2
                      WHERE t2.expense_id = p_expense_id AND t2.user_id = p_user_id AND t2.used_at IS NULL
                      ORDER BY t2.created_at DESC, t2.id DESC LIMIT 5);
  RETURN jsonb_build_object('result', 'issued', 'token_id', v_id, 'expires_at', v_exp_at, 'claim_deadline', v_exp.claim_deadline);
END
$function$;

-- log_client_error(p_message text, p_stack text, p_context text, p_url text, p_user_agent text, p_app_version text) secdef=true anon=true auth=true cfg=search_path=public acl={=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.log_client_error(p_message text, p_stack text DEFAULT NULL::text, p_context text DEFAULT NULL::text, p_url text DEFAULT NULL::text, p_user_agent text DEFAULT NULL::text, p_app_version text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  INSERT INTO public.client_errors (
    message, stack, context, url, user_id, user_agent, app_version
  )
  VALUES (
    left(coalesce(p_message, ''), 4000),
    left(p_stack, 4000),
    left(p_context, 200),
    left(split_part(p_url, '?', 1), 500),
    auth.uid(),
    left(p_user_agent, 500),
    left(p_app_version, 100)
  );
EXCEPTION WHEN OTHERS THEN
  -- An error reporter that itself raises is worse than one that silently
  -- no-ops -- reportError.ts already never throws on the client side, and
  -- this mirrors that guarantee at the DB layer so a schema hiccup here
  -- can never surface as a new failure mode for callers.
  NULL;
END;
$function$;

-- log_invitation_attempt(p_code text, p_success boolean, p_user_agent text) secdef=true anon=true auth=true cfg=search_path=public, pg_temp acl={=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.log_invitation_attempt(p_code text, p_success boolean, p_user_agent text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_ip inet := inet_client_addr();
  v_recent bigint;
BEGIN
  SELECT count(*) INTO v_recent
  FROM public.invitation_attempts
  WHERE ip_address IS NOT DISTINCT FROM v_ip
    AND created_at > now() - interval '1 hour';

  IF v_recent > 20 THEN
    RETURN true;
  END IF;

  INSERT INTO public.invitation_attempts (code_attempted, success, user_agent)
  VALUES (left(p_code, 64), p_success, left(p_user_agent, 512));
  RETURN true;
END;
$function$;

-- log_invitation_probe(p_code text, p_success boolean, p_source text) secdef=true anon=true auth=true cfg=search_path=public, pg_temp acl={=X/postgres,postgres=X/postgres,service_role=X/postgres}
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

-- mark_booked(p_option_id uuid, p_booking jsonb) secdef=true anon=false auth=true cfg=search_path=public, pg_temp acl={postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.mark_booked(p_option_id uuid, p_booking jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid          uuid := auth.uid();
  v_section_id   uuid;
  v_trip_id      uuid;
  v_meta         jsonb;
  v_opt_title    text;
  v_opt_status   public.option_status;
  v_opt_cur      text;
  v_opt_place    uuid;
  v_base_cur     text;
  v_booking_id   uuid;
  v_created      boolean := false;
  v_action_id    uuid;
  v_followup     text;
  v_status       text;
  v_amount       numeric;
  v_booking_date date;
  v_cancel_dl    timestamptz;
  v_refundable   boolean;
  v_event_id     uuid;
  v_expense_id   uuid;
  v_place_id     uuid;
  v_title        text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;

  SELECT o.section_id, ps.trip_id, ps.metadata, o.title, o.status, o.currency, o.place_id
    INTO v_section_id, v_trip_id, v_meta, v_opt_title, v_opt_status, v_opt_cur, v_opt_place
    FROM public.options o JOIN public.planning_sections ps ON ps.id = o.section_id
   WHERE o.id = p_option_id
   FOR UPDATE OF o;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Option not found' USING ERRCODE = 'P0002';
  END IF;

  PERFORM public.assert_can_manage_trip(v_trip_id, v_uid);

  IF v_opt_status = 'cancelled' THEN
    RAISE EXCEPTION 'That option was cancelled, so it cannot be marked booked'
      USING ERRCODE = 'P0001', HINT = 'invalid_option';
  END IF;

  UPDATE public.options SET status = 'booked' WHERE id = p_option_id AND status <> 'booked';

  IF p_booking IS NOT NULL AND jsonb_typeof(p_booking) = 'object' THEN
    SELECT t.base_currency INTO v_base_cur FROM public.trips t WHERE t.id = v_trip_id;

    BEGIN
      v_status := NULLIF(btrim(COALESCE(p_booking ->> 'status', '')), '');
      v_amount := NULLIF(btrim(COALESCE(p_booking ->> 'amount', '')), '')::numeric;
      v_booking_date := NULLIF(btrim(COALESCE(p_booking ->> 'booking_date', '')), '')::date;
      v_cancel_dl := NULLIF(btrim(COALESCE(p_booking ->> 'cancellation_deadline', '')), '')::timestamptz;
      v_refundable := (p_booking ->> 'refundable')::boolean;
      v_event_id := NULLIF(btrim(COALESCE(p_booking ->> 'timeline_event_id', '')), '')::uuid;
      v_expense_id := NULLIF(btrim(COALESCE(p_booking ->> 'expense_id', '')), '')::uuid;
      v_place_id := NULLIF(btrim(COALESCE(p_booking ->> 'place_id', '')), '')::uuid;
    EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow OR invalid_text_representation OR numeric_value_out_of_range THEN
      RAISE EXCEPTION 'Some of the booking details are not valid' USING ERRCODE = 'P0001', HINT = 'invalid_booking';
    END;

    IF v_status IS NOT NULL AND v_status NOT IN ('reserved', 'paid') THEN
      RAISE EXCEPTION 'A booking is reserved or paid; use unmark_booked to cancel it'
        USING ERRCODE = 'P0001', HINT = 'invalid_booking';
    END IF;
    IF v_amount IS NOT NULL AND v_amount < 0 THEN
      RAISE EXCEPTION 'The amount cannot be negative' USING ERRCODE = 'P0001', HINT = 'invalid_booking';
    END IF;
    IF v_event_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.trip_timeline_events e WHERE e.id = v_event_id AND e.trip_id = v_trip_id) THEN
      RAISE EXCEPTION 'That plan item is not on this trip' USING ERRCODE = 'P0001', HINT = 'invalid_booking';
    END IF;
    IF v_expense_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.expenses x WHERE x.id = v_expense_id AND x.trip_id = v_trip_id) THEN
      RAISE EXCEPTION 'That expense is not on this trip' USING ERRCODE = 'P0001', HINT = 'invalid_booking';
    END IF;

    SELECT b.id INTO v_booking_id FROM public.bookings b
     WHERE b.option_id = p_option_id AND b.trip_id = v_trip_id AND b.status <> 'cancelled'
     ORDER BY b.created_at DESC LIMIT 1;

    IF FOUND THEN
      UPDATE public.bookings b SET
        title = CASE WHEN p_booking ? 'title' THEN COALESCE(left(NULLIF(btrim(p_booking ->> 'title'), ''), 200), b.title) ELSE b.title END,
        vendor = CASE WHEN p_booking ? 'vendor' THEN NULLIF(btrim(p_booking ->> 'vendor'), '') ELSE b.vendor END,
        confirmation_ref = CASE WHEN p_booking ? 'confirmation_ref' THEN NULLIF(btrim(p_booking ->> 'confirmation_ref'), '') ELSE b.confirmation_ref END,
        amount = CASE WHEN p_booking ? 'amount' THEN v_amount ELSE b.amount END,
        currency = CASE WHEN p_booking ? 'currency' THEN COALESCE(NULLIF(btrim(p_booking ->> 'currency'), ''), b.currency) ELSE b.currency END,
        booking_date = CASE WHEN p_booking ? 'booking_date' THEN v_booking_date ELSE b.booking_date END,
        cancellation_deadline = CASE WHEN p_booking ? 'cancellation_deadline' THEN v_cancel_dl ELSE b.cancellation_deadline END,
        refundable = CASE WHEN p_booking ? 'refundable' THEN COALESCE(v_refundable, b.refundable) ELSE b.refundable END,
        status = COALESCE(v_status, b.status),
        document_url = CASE WHEN p_booking ? 'document_url' THEN NULLIF(btrim(p_booking ->> 'document_url'), '') ELSE b.document_url END,
        notes = CASE WHEN p_booking ? 'notes' THEN NULLIF(btrim(p_booking ->> 'notes'), '') ELSE b.notes END,
        place_id = CASE WHEN p_booking ? 'place_id' THEN v_place_id ELSE b.place_id END,
        timeline_event_id = CASE WHEN p_booking ? 'timeline_event_id' THEN v_event_id ELSE b.timeline_event_id END,
        expense_id = CASE WHEN p_booking ? 'expense_id' THEN v_expense_id ELSE b.expense_id END,
        updated_at = now()
      WHERE b.id = v_booking_id;
    ELSE
      v_title := left(COALESCE(NULLIF(btrim(COALESCE(p_booking ->> 'title', '')), ''), v_opt_title), 200);
      IF v_event_id IS NULL AND NOT (p_booking ? 'timeline_event_id') THEN
        SELECT e.id INTO v_event_id FROM public.trip_timeline_events e
         WHERE e.source_option_id = p_option_id ORDER BY e.created_at LIMIT 1;
      END IF;
      INSERT INTO public.bookings
        (trip_id, option_id, title, vendor, confirmation_ref, booked_by, amount, currency, booking_date,
         cancellation_deadline, refundable, status, document_url, expense_id, timeline_event_id, place_id, notes)
      VALUES
        (v_trip_id, p_option_id, v_title,
         NULLIF(btrim(COALESCE(p_booking ->> 'vendor', '')), ''),
         NULLIF(btrim(COALESCE(p_booking ->> 'confirmation_ref', '')), ''),
         v_uid, v_amount,
         COALESCE(NULLIF(btrim(COALESCE(p_booking ->> 'currency', '')), ''), v_opt_cur, v_base_cur),
         v_booking_date, v_cancel_dl, COALESCE(v_refundable, false),
         COALESCE(v_status, 'reserved'),
         NULLIF(btrim(COALESCE(p_booking ->> 'document_url', '')), ''),
         v_expense_id, v_event_id,
         COALESCE(v_place_id, v_opt_place),
         NULLIF(btrim(COALESCE(p_booking ->> 'notes', '')), ''))
      RETURNING id INTO v_booking_id;
      v_created := true;
    END IF;
  END IF;

  -- Complete the "Book:" to-do made by decide_question (only for the decided option).
  IF jsonb_typeof(v_meta) = 'object' THEN
    v_followup := NULLIF(v_meta ->> 'followup_action_id', '');
    IF v_followup IS NOT NULL AND (v_meta ->> 'decided_option_id') = p_option_id::text THEN
      UPDATE public.trip_actions a
         SET completed_at = now(), completed_by = v_uid
       WHERE a.id::text = v_followup AND a.trip_id = v_trip_id AND a.completed_at IS NULL
      RETURNING a.id INTO v_action_id;

      -- A to-do for Everyone (no assignee) is done per person: record the caller's tick.
      IF v_action_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.trip_actions a WHERE a.id = v_action_id AND a.assigned_to IS NULL) THEN
        INSERT INTO public.trip_action_completions (action_id, user_id, trip_id)
        VALUES (v_action_id, v_uid, v_trip_id)
        ON CONFLICT (action_id, user_id) DO NOTHING;
      END IF;
    END IF;
  END IF;

  INSERT INTO public.activity_feed (trip_id, actor, verb, entity, metadata)
  VALUES (
    v_trip_id, v_uid,
    CASE WHEN v_booking_id IS NOT NULL AND NOT v_created THEN 'booking_updated' ELSE 'booking_added' END,
    jsonb_build_object('type', 'option', 'id', p_option_id, 'label', v_opt_title),
    jsonb_build_object('booking_id', v_booking_id, 'booking_created', v_created, 'todo_completed', v_action_id));

  RETURN jsonb_build_object(
    'option_id', p_option_id, 'section_id', v_section_id, 'booking_id', v_booking_id,
    'booking_created', v_created, 'action_id', v_action_id);
END;
$function$;

-- mark_chat_action_edited(p_id uuid, p_result jsonb) secdef=true anon=false auth=true cfg=search_path=public, pg_temp acl={postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.mark_chat_action_edited(p_id uuid, p_result jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_a public.chat_actions;
BEGIN
  v_a := public._chat_action_own(p_id);
  IF p_result IS NOT NULL AND (jsonb_typeof(p_result) <> 'object' OR pg_column_size(p_result) > 16384) THEN
    RAISE EXCEPTION 'result must be an object under 16 KB' USING ERRCODE = '22023', HINT = 'bad_input';
  END IF;
  IF v_a.status = 'proposed' AND v_a.expires_at <= now() THEN
    UPDATE public.chat_actions SET status = 'expired', finished_at = now() WHERE id = v_a.id RETURNING * INTO v_a;
  END IF;
  IF v_a.status = 'edited_elsewhere' THEN
    RETURN jsonb_build_object('marked', true, 'reason', NULL, 'action', public._chat_action_json(v_a));
  END IF;
  IF v_a.status <> 'proposed' THEN
    RETURN jsonb_build_object('marked', false, 'reason', CASE WHEN v_a.status = 'expired' THEN 'expired' ELSE 'not_proposed' END, 'action', public._chat_action_json(v_a));
  END IF;
  UPDATE public.chat_actions SET status = 'edited_elsewhere', edited = true, result = p_result, finished_at = now() WHERE id = v_a.id RETURNING * INTO v_a;
  RETURN jsonb_build_object('marked', true, 'reason', NULL, 'action', public._chat_action_json(v_a));
END
$function$;

-- mark_chat_action_undone(p_id uuid) secdef=true anon=false auth=true cfg=search_path=public, pg_temp acl={postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.mark_chat_action_undone(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_a public.chat_actions;
BEGIN
  v_a := public._chat_action_own(p_id);
  IF v_a.status <> 'done' THEN
    RETURN jsonb_build_object('undone', false, 'reason', 'not_done', 'action', public._chat_action_json(v_a));
  END IF;
  IF v_a.result IS NOT NULL AND v_a.result ? 'undone_at' THEN
    RETURN jsonb_build_object('undone', true, 'reason', NULL, 'action', public._chat_action_json(v_a));
  END IF;
  UPDATE public.chat_actions SET result = coalesce(result, '{}'::jsonb) || jsonb_build_object('undone_at', now()) WHERE id = v_a.id RETURNING * INTO v_a;
  RETURN jsonb_build_object('undone', true, 'reason', NULL, 'action', public._chat_action_json(v_a));
END
$function$;

-- mark_chat_seen(p_trip_id uuid) secdef=true anon=false auth=true cfg=search_path=public, pg_temp acl={postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.mark_chat_seen(p_trip_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_at timestamptz;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501', HINT = 'auth';
  END IF;
  IF NOT public.is_trip_participant(p_trip_id, v_uid) THEN
    RAISE EXCEPTION 'You are not on this trip' USING ERRCODE = '42501', HINT = 'forbidden';
  END IF;
  INSERT INTO public.trip_chat_threads (trip_id, user_id, last_seen_at) VALUES (p_trip_id, v_uid, now())
  ON CONFLICT (trip_id, user_id) DO UPDATE SET last_seen_at = now() RETURNING last_seen_at INTO v_at;
  RETURN jsonb_build_object('last_seen_at', v_at);
END
$function$;

-- mark_invitation_used(p_invitation_id uuid, p_user_id uuid) secdef=true anon=true auth=true cfg=search_path=public acl={=X/postgres,postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.mark_invitation_used(p_invitation_id uuid, p_user_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  -- Update the invitation
  UPDATE invitations
  SET 
    used_by = p_user_id,
    used_at = NOW(),
    current_uses = current_uses + 1,
    status = 'pending_verification'::invitation_status
  WHERE id = p_invitation_id
    AND (used_by IS NULL OR used_by = p_user_id) -- Allow same user to retry
    AND (max_uses IS NULL OR current_uses < max_uses)
    AND (expires_at IS NULL OR expires_at > NOW());
  
  -- Return true if a row was updated
  RETURN FOUND;
END;
$function$;

-- new_chat(p_trip_id uuid) secdef=true anon=false auth=true cfg=search_path=public, pg_temp acl={postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.new_chat(p_trip_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_at timestamptz;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501', HINT = 'auth';
  END IF;
  IF NOT public.is_trip_participant(p_trip_id, v_uid) THEN
    RAISE EXCEPTION 'You are not on this trip' USING ERRCODE = '42501', HINT = 'forbidden';
  END IF;
  INSERT INTO public.trip_chat_threads (trip_id, user_id, last_seen_at, cleared_at) VALUES (p_trip_id, v_uid, now(), now())
  ON CONFLICT (trip_id, user_id) DO UPDATE SET cleared_at = now(), last_seen_at = now() RETURNING cleared_at INTO v_at;
  RETURN jsonb_build_object('cleared_at', v_at);
END
$function$;

-- notify_conditional_users() secdef=false anon=true auth=true cfg=search_path=public, pg_temp acl={=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.notify_conditional_users()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_waiting_user RECORD;
  v_conditions_met BOOLEAN;
BEGIN
  -- Only proceed if status changed to 'confirmed'
  IF NEW.confirmation_status = 'confirmed' AND 
     (OLD.confirmation_status IS NULL OR OLD.confirmation_status != 'confirmed') THEN

    -- Find users waiting on this user
    FOR v_waiting_user IN
      SELECT user_id, trip_id, conditional_user_ids
      FROM trip_participants
      WHERE trip_id = NEW.trip_id
        AND confirmation_status = 'conditional'
        AND conditional_type IN ('users', 'both')
        AND NEW.user_id = ANY(conditional_user_ids)
    LOOP
      -- Check if their conditions are now met
      v_conditions_met := check_conditions_met(v_waiting_user.trip_id, v_waiting_user.user_id);
      
      -- Update their updated_at to signal a change (used for notifications)
      IF v_conditions_met THEN
        UPDATE trip_participants
        SET updated_at = NOW()
        WHERE trip_id = v_waiting_user.trip_id
          AND user_id = v_waiting_user.user_id;
      END IF;
    END LOOP;
  END IF;

  RETURN NEW;
END;
$function$;

-- payment_confirm_rate_hit(p_key text, p_limit integer, p_window_seconds integer) secdef=true anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.payment_confirm_rate_hit(p_key text, p_limit integer, p_window_seconds integer)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_hits integer;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service role only' USING ERRCODE = '42501';
  END IF;
  DELETE FROM public.payment_confirm_rate_limits WHERE window_start < now() - interval '1 day';
  INSERT INTO public.payment_confirm_rate_limits AS r (key, window_start, hits) VALUES (p_key, now(), 1)
  ON CONFLICT (key) DO UPDATE
    SET hits = CASE WHEN r.window_start < now() - make_interval(secs => p_window_seconds) THEN 1 ELSE r.hits + 1 END,
        window_start = CASE WHEN r.window_start < now() - make_interval(secs => p_window_seconds) THEN now() ELSE r.window_start END
  RETURNING hits INTO v_hits;
  RETURN v_hits <= p_limit;
END $function$;

-- question_pass_trip_id(p_section_id uuid) secdef=true anon=false auth=true cfg=search_path=public, pg_temp acl={postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.question_pass_trip_id(p_section_id uuid)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT ps.trip_id FROM public.planning_sections ps WHERE ps.id = p_section_id
$function$;

-- question_vote_tally(p_section_id uuid, p_in_scope_only boolean) secdef=true anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.question_vote_tally(p_section_id uuid, p_in_scope_only boolean DEFAULT false)
 RETURNS TABLE(opt_id uuid, score integer, first_places integer, null_rank_votes integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_method  text;
  v_trip_id uuid;
BEGIN
  SELECT ps.voting_method, ps.trip_id INTO v_method, v_trip_id FROM public.planning_sections ps WHERE ps.id = p_section_id;

  IF v_method = 'ranked' THEN
    RETURN QUERY
    WITH lv AS (
      SELECT v.option_id AS oid, v.user_id AS uid, v.rank AS rk
      FROM public.option_votes v
      JOIN public.options o ON o.id = v.option_id
      WHERE o.section_id = p_section_id AND o.status <> 'cancelled'
        AND (NOT p_in_scope_only OR EXISTS (
          SELECT 1 FROM public.trip_participants tp
           WHERE tp.trip_id = v_trip_id AND tp.user_id = v.user_id AND tp.active
             AND COALESCE(tp.confirmation_status::text, '') NOT IN ('declined', 'cancelled')))
    ),
    vm AS (
      SELECT lv.uid AS uid, max(lv.rk) AS mr FROM lv WHERE lv.rk IS NOT NULL GROUP BY lv.uid
    ),
    nul AS (
      SELECT count(*)::integer AS n FROM lv WHERE lv.rk IS NULL
    )
    SELECT o.id,
           COALESCE(sum(vm.mr - lv.rk + 1) FILTER (WHERE lv.rk IS NOT NULL), 0)::integer,
           (count(*) FILTER (WHERE lv.rk = 1))::integer,
           (SELECT nul.n FROM nul)
    FROM public.options o
    LEFT JOIN lv ON lv.oid = o.id
    LEFT JOIN vm ON vm.uid = lv.uid
    WHERE o.section_id = p_section_id AND o.status <> 'cancelled'
    GROUP BY o.id;
  ELSE
    RETURN QUERY
    SELECT o.id,
           count(v.id)::integer,
           0,
           0
    FROM public.options o
    LEFT JOIN public.option_votes v ON v.option_id = o.id
      AND (NOT p_in_scope_only OR EXISTS (
        SELECT 1 FROM public.trip_participants tp
         WHERE tp.trip_id = v_trip_id AND tp.user_id = v.user_id AND tp.active
           AND COALESCE(tp.confirmation_status::text, '') NOT IN ('declined', 'cancelled')))
    WHERE o.section_id = p_section_id AND o.status <> 'cancelled'
    GROUP BY o.id;
  END IF;
END;
$function$;

-- receipt_claim_act(p_token_hash text, p_action text, p_payload jsonb) secdef=true anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.receipt_claim_act(p_token_hash text, p_action text, p_payload jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_t jsonb;
  v_eid uuid;
  v_uid uuid;
  v_exp public.expenses;
  v_trip uuid;
  v_action text := lower(btrim(coalesce(p_action, '')));
  v_payload jsonb := coalesce(p_payload, '{}'::jsonb);
  v_reason text;
  v_cur text;
  v_changed boolean := false;
  v_line uuid;
  v_on boolean;
  v_existing uuid[];
  v_users uuid[];
  v_old_sub text;
  v_old_claims text;
  v_old_role text;
  v_hint text;
  v_msg text;
  v_state text;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service role only' USING ERRCODE = '42501';
  END IF;
  v_t := public._receipt_token_lookup(p_token_hash);
  IF v_t ->> 'result' <> 'ok' THEN
    RETURN jsonb_build_object('result', v_t ->> 'result');
  END IF;
  v_eid := (v_t ->> 'expense_id')::uuid;
  v_uid := (v_t ->> 'user_id')::uuid;
  IF v_action NOT IN ('done', 'not_there', 'undo_done', 'toggle') THEN
    RETURN jsonb_build_object('result', 'refused', 'reason', 'bad_action', 'message', 'Unknown action', 'state', public._receipt_claim_view(v_eid, v_uid));
  END IF;

  -- same lock order as the other writers: the trip's freeze lock, the expense lock, then rows
  SELECT e.trip_id INTO v_trip FROM public.expenses e WHERE e.id = v_eid;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('result', 'not_found');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('settlement_freeze:' || v_trip::text, 0));
  PERFORM pg_advisory_xact_lock(hashtextextended('receipt_claims:' || v_eid::text, 0));
  SELECT * INTO v_exp FROM public.expenses WHERE id = v_eid;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('result', 'not_found');
  END IF;

  v_reason := public._receipt_claim_view(v_eid, v_uid) ->> 'closed_reason';
  IF v_reason IS NOT NULL THEN
    RETURN jsonb_build_object('result', 'refused', 'reason', v_reason,
      'message', CASE v_reason
        WHEN 'frozen' THEN 'Balances are frozen for this trip'
        WHEN 'claims_closed' THEN 'The leftovers on this receipt have already been shared'
        WHEN 'deadline_passed' THEN 'The deadline for this receipt has passed'
        WHEN 'not_itemised' THEN 'This expense isn''t itemised'
        ELSE 'This receipt isn''t open for claims' END,
      'state', public._receipt_claim_view(v_eid, v_uid));
  END IF;

  SELECT r.response INTO v_cur FROM public.expense_claim_responses r WHERE r.expense_id = v_eid AND r.user_id = v_uid;

  IF v_action = 'done' THEN
    IF NOT (v_uid = ANY (public._receipt_tagged(v_eid))) AND v_cur IS DISTINCT FROM 'not_there' THEN
      RETURN jsonb_build_object('result', 'refused', 'reason', 'not_on_receipt', 'message', 'You are not on this receipt', 'state', public._receipt_claim_view(v_eid, v_uid));
    END IF;
    IF v_cur IS DISTINCT FROM 'done' THEN
      INSERT INTO public.expense_claim_responses (expense_id, user_id, response) VALUES (v_eid, v_uid, 'done')
      ON CONFLICT (expense_id, user_id) DO UPDATE SET response = 'done', responded_at = now();
      v_changed := true;
    END IF;

  ELSIF v_action = 'not_there' THEN
    IF v_exp.paid_by = v_uid THEN
      RETURN jsonb_build_object('result', 'refused', 'reason', 'payer', 'message', 'The person who paid is always on the receipt', 'state', public._receipt_claim_view(v_eid, v_uid));
    END IF;
    IF coalesce((public._receipt_response_state(v_eid, v_uid) ->> 'holds_chosen_leftover')::boolean, false) THEN
      RETURN jsonb_build_object('result', 'refused', 'reason', 'has_leftovers', 'message', 'The person who paid gave the rest of this receipt to you; ask them to change that first', 'state', public._receipt_claim_view(v_eid, v_uid));
    END IF;
    IF EXISTS (SELECT 1 FROM public.expense_item_claims cl JOIN public.expense_line_items li ON li.id = cl.line_item_id AND NOT li.shared_by_all
               WHERE cl.expense_id = v_eid AND cl.user_id = v_uid AND cl.quantity_claimed - cl.leftover_quantity > 0) THEN
      RETURN jsonb_build_object('result', 'refused', 'reason', 'has_claims', 'message', 'Take yourself off your items first, then say you weren''t there', 'state', public._receipt_claim_view(v_eid, v_uid));
    END IF;
    IF NOT (v_uid = ANY (public._receipt_tagged(v_eid))) AND v_cur IS NULL THEN
      RETURN jsonb_build_object('result', 'refused', 'reason', 'not_on_receipt', 'message', 'You are not on this receipt', 'state', public._receipt_claim_view(v_eid, v_uid));
    END IF;
    IF v_cur IS DISTINCT FROM 'not_there' THEN
      INSERT INTO public.expense_claim_responses (expense_id, user_id, response) VALUES (v_eid, v_uid, 'not_there')
      ON CONFLICT (expense_id, user_id) DO UPDATE SET response = 'not_there', responded_at = now();
      v_changed := true;
    END IF;

  ELSIF v_action = 'undo_done' THEN
    IF v_cur IS NOT NULL THEN
      DELETE FROM public.expense_claim_responses WHERE expense_id = v_eid AND user_id = v_uid;
      v_changed := true;
    END IF;

  ELSE  -- toggle
    IF jsonb_typeof(v_payload) <> 'object' OR NOT (v_payload ? 'line_item_id') THEN
      RETURN jsonb_build_object('result', 'refused', 'reason', 'bad_payload', 'message', 'line_item_id is required', 'state', public._receipt_claim_view(v_eid, v_uid));
    END IF;
    BEGIN
      v_line := (v_payload ->> 'line_item_id')::uuid;
    EXCEPTION WHEN invalid_text_representation THEN
      RETURN jsonb_build_object('result', 'refused', 'reason', 'bad_payload', 'message', 'line_item_id is not valid', 'state', public._receipt_claim_view(v_eid, v_uid));
    END;
    IF jsonb_typeof(v_payload -> 'on') IS NOT NULL AND jsonb_typeof(v_payload -> 'on') NOT IN ('boolean', 'null') THEN
      RETURN jsonb_build_object('result', 'refused', 'reason', 'bad_payload', 'message', 'on must be true or false', 'state', public._receipt_claim_view(v_eid, v_uid));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.expense_line_items li WHERE li.id = v_line AND li.expense_id = v_eid) THEN
      RETURN jsonb_build_object('result', 'refused', 'reason', 'bad_line', 'message', 'That item isn''t on this receipt', 'state', public._receipt_claim_view(v_eid, v_uid));
    END IF;
    IF NOT public._receipt_can_toggle(v_line, v_uid) THEN
      RETURN jsonb_build_object('result', 'refused', 'reason', 'forbidden',
        'message', 'You can''t change this item yourself. Ask the person who paid.', 'state', public._receipt_claim_view(v_eid, v_uid));
    END IF;
    IF NOT (v_uid = ANY (public._receipt_tagged(v_eid))) AND v_cur IS DISTINCT FROM 'not_there' THEN
      RETURN jsonb_build_object('result', 'refused', 'reason', 'not_on_receipt', 'message', 'You are not on this receipt', 'state', public._receipt_claim_view(v_eid, v_uid));
    END IF;
    SELECT coalesce(array_agg(DISTINCT cl.user_id ORDER BY cl.user_id), ARRAY[]::uuid[]) INTO v_existing
    FROM public.expense_item_claims cl WHERE cl.line_item_id = v_line AND cl.quantity_claimed - cl.leftover_quantity > 0;
    v_on := coalesce((v_payload ->> 'on')::boolean, NOT (v_uid = ANY (v_existing)));
    IF v_on = (v_uid = ANY (v_existing)) THEN
      NULL;   -- already in the requested state: nothing to do
    ELSE
      IF v_on THEN
        v_users := v_existing || v_uid;
      ELSE
        v_users := ARRAY(SELECT x FROM unnest(v_existing) AS x WHERE x <> v_uid);
      END IF;
      v_old_sub := current_setting('request.jwt.claim.sub', true);
      v_old_claims := current_setting('request.jwt.claims', true);
      v_old_role := current_setting('request.jwt.claim.role', true);
      BEGIN
        IF v_cur = 'not_there' AND v_on THEN
          DELETE FROM public.expense_claim_responses WHERE expense_id = v_eid AND user_id = v_uid;
        END IF;
        -- Run set_receipt_claims AS THE LINK'S PERSON (exactly how confirm_payment_by_token acts as the receiver): its own rules for an ordinary
        -- tagged person then apply. Only this service_role-only function sets these settings; PostgREST sets them from the verified JWT, so a
        -- client cannot. They are transaction-local and restored below (and rolled back with the sub-transaction on any error).
        PERFORM set_config('request.jwt.claim.sub', v_uid::text, true);
        PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', v_uid::text, 'role', 'authenticated')::text, true);
        PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
        PERFORM public.set_receipt_claims(v_eid, jsonb_build_array(jsonb_build_object('line_item_id', v_line, 'user_ids', to_jsonb(v_users))));
        PERFORM set_config('request.jwt.claim.sub', coalesce(v_old_sub, ''), true);
        PERFORM set_config('request.jwt.claims', coalesce(v_old_claims, ''), true);
        PERFORM set_config('request.jwt.claim.role', coalesce(v_old_role, ''), true);
        -- If the payer already shared the leftovers by hand, the line just re-split lost its leftover parts: share again the same way.
        IF v_exp.leftover_mode IS NOT NULL THEN
          PERFORM public.share_receipt_leftovers(v_eid, public._receipt_reshare_mode(v_eid));
        END IF;
        v_changed := true;
      EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_hint = PG_EXCEPTION_HINT, v_msg = MESSAGE_TEXT, v_state = RETURNED_SQLSTATE;
        PERFORM set_config('request.jwt.claim.sub', coalesce(v_old_sub, ''), true);
        PERFORM set_config('request.jwt.claims', coalesce(v_old_claims, ''), true);
        PERFORM set_config('request.jwt.claim.role', coalesce(v_old_role, ''), true);
        RETURN jsonb_build_object('result', 'refused',
          'reason', CASE WHEN v_hint IN ('frozen', 'forbidden', 'too_many_sharers', 'not_tagged', 'overclaimed') THEN v_hint ELSE 'error' END,
          'message', v_msg, 'state', public._receipt_claim_view(v_eid, v_uid));
      END;
    END IF;
  END IF;

  IF v_changed AND v_action <> 'toggle' THEN
    INSERT INTO public.activity_feed (trip_id, actor, verb, entity, metadata)
    VALUES (v_trip, v_uid,
            CASE v_action WHEN 'done' THEN 'receipt_claims_done' WHEN 'not_there' THEN 'receipt_claims_not_there' ELSE 'receipt_claims_undone' END,
            jsonb_build_object('type', 'expense', 'id', v_eid, 'label', v_exp.description),
            jsonb_build_object('via', 'email_link'));
  END IF;
  RETURN jsonb_build_object('result', 'ok', 'action', v_action, 'changed', v_changed, 'state', public._receipt_claim_view(v_eid, v_uid));
END
$function$;

-- receipt_claim_peek(p_token_hash text) secdef=true anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.receipt_claim_peek(p_token_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_t jsonb;
  v_view jsonb;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service role only' USING ERRCODE = '42501';
  END IF;
  v_t := public._receipt_token_lookup(p_token_hash);
  IF v_t ->> 'result' <> 'ok' THEN
    RETURN jsonb_build_object('result', v_t ->> 'result');
  END IF;
  v_view := public._receipt_claim_view((v_t ->> 'expense_id')::uuid, (v_t ->> 'user_id')::uuid);
  IF v_view IS NULL THEN
    RETURN jsonb_build_object('result', 'not_found');
  END IF;
  RETURN v_view;
END
$function$;

-- receipt_claim_rate_hit(p_key text, p_limit integer, p_window_seconds integer) secdef=true anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.receipt_claim_rate_hit(p_key text, p_limit integer, p_window_seconds integer)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_hits integer;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service role only' USING ERRCODE = '42501';
  END IF;
  DELETE FROM public.receipt_claim_rate_limits WHERE window_start < now() - interval '1 day';
  INSERT INTO public.receipt_claim_rate_limits AS r (key, window_start, hits) VALUES (p_key, now(), 1)
  ON CONFLICT (key) DO UPDATE
    SET hits = CASE WHEN r.window_start < now() - make_interval(secs => p_window_seconds) THEN 1 ELSE r.hits + 1 END,
        window_start = CASE WHEN r.window_start < now() - make_interval(secs => p_window_seconds) THEN now() ELSE r.window_start END
  RETURNING hits INTO v_hits;
  RETURN v_hits <= p_limit;
END
$function$;

-- refund_rate_limit(p_user_id uuid, p_feature text, p_capacity integer) secdef=true anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.refund_rate_limit(p_user_id uuid, p_feature text, p_capacity integer)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF p_user_id IS NULL OR p_feature IS NULL OR p_capacity IS NULL OR p_capacity < 1 THEN
    RETURN false;
  END IF;
  UPDATE public.rate_limits
     SET tokens = LEAST(p_capacity, tokens + 1)
   WHERE user_id = p_user_id AND feature = p_feature;
  RETURN FOUND;
END
$function$;

-- reitemize_expense(p_expense_id uuid, p_header jsonb, p_lines jsonb, p_preview boolean) secdef=true anon=false auth=true cfg=search_path=public, pg_temp acl={postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.reitemize_expense(p_expense_id uuid, p_header jsonb, p_lines jsonb, p_preview boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_exp public.expenses;
  v_hdr jsonb := CASE WHEN p_header IS NULL OR jsonb_typeof(p_header) = 'null' THEN '{}'::jsonb ELSE p_header END;
  v_frozen boolean;
  v_was_itemised boolean;
  v_cur text;
  v_digits integer;
  v_pw numeric;
  v_n integer;
  i integer;
  v_el jsonb;
  v_id uuid;
  v_old public.expense_line_items;
  v_name text;
  v_qty numeric; v_up numeric; v_sub numeric; v_tax numeric; v_svc numeric; v_disc numeric; v_tot numeric;
  v_seen uuid[] := ARRAY[]::uuid[];
  v_pos_id uuid[] := ARRAY[]::uuid[];
  v_pos_changed boolean[] := ARRAY[]::boolean[];
  v_pos_totchg boolean[] := ARRAY[]::boolean[];
  v_line_ids uuid[] := ARRAY[]::uuid[];
  v_amount numeric := 0;
  v_description text; v_vendor text; v_category public.expense_category; v_pdate date; v_paid_by uuid; v_pids uuid[]; v_receipt text;
  v_fx numeric; v_fxdate date; v_rsrc text;
  v_x uuid;
  v_removed uuid[];
  v_changed_ids uuid[] := ARRAY[]::uuid[];
  v_kept_unch uuid[] := ARRAY[]::uuid[];
  v_any_change boolean := false;
  v_line_change boolean := false;
  v_who_changed boolean := false;
  v_base text;
  v_reconfirm uuid[];
  v_needs_link boolean;
  v_old_skip text;
  v_has_leftover boolean;
  v_leftovers_cleared boolean := false;
  v_kept_claims integer;
  v_cleared_claims integer;
  v_cleared_users uuid[];
  v_status text;
  v_result jsonb;
  v_ids uuid[]; v_qs bigint[]; v_sumq bigint; v_bigq bigint; v_bigt bigint; v_target bigint; v_floor bigint[]; v_rem numeric[]; v_left bigint; v_best integer; v_bestrem numeric; k integer;
  v_picked boolean[];
  r record;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501', HINT = 'auth';
  END IF;
  IF p_expense_id IS NULL THEN
    RAISE EXCEPTION 'Expense not found' USING ERRCODE = 'P0002', HINT = 'not_found';
  END IF;
  SELECT * INTO v_exp FROM public.expenses WHERE id = p_expense_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Expense not found' USING ERRCODE = 'P0002', HINT = 'not_found';
  END IF;
  IF NOT (v_exp.paid_by = v_uid OR public._settlement_can_manage(v_exp.trip_id, v_uid)) THEN
    RAISE EXCEPTION 'Only the person who paid, or a trip organizer, can do this' USING ERRCODE = '42501', HINT = 'forbidden';
  END IF;
  IF jsonb_typeof(v_hdr) <> 'object' OR p_lines IS NULL OR jsonb_typeof(p_lines) <> 'array' THEN
    RAISE EXCEPTION 'Header must be an object and lines a list' USING ERRCODE = '22023', HINT = 'bad_input';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('settlement_freeze:' || v_exp.trip_id::text, 0));
  PERFORM pg_advisory_xact_lock(hashtextextended('receipt_claims:' || p_expense_id::text, 0));
  SELECT * INTO v_exp FROM public.expenses WHERE id = p_expense_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Expense not found' USING ERRCODE = 'P0002', HINT = 'not_found';
  END IF;
  SELECT t.settlement_snapshot IS NOT NULL INTO v_frozen FROM public.trips t WHERE t.id = v_exp.trip_id;
  IF coalesce(v_frozen, false) THEN
    RAISE EXCEPTION 'Balances are frozen for this trip. Ask an organizer to unfreeze before changing who had what.' USING ERRCODE = 'P0001', HINT = 'frozen';
  END IF;
  IF v_exp.claims_closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'The leftovers on this receipt have already been shared; it can no longer be re-itemised' USING ERRCODE = 'P0001', HINT = 'claims_closed';
  END IF;
  v_was_itemised := coalesce(v_exp.ai_parsed, false) AND EXISTS (SELECT 1 FROM public.expense_line_items li WHERE li.expense_id = p_expense_id);

  -- ---- header validation -------------------------------------------------------------------------------------------------------------
  BEGIN
    v_cur := CASE WHEN v_hdr ? 'currency' AND jsonb_typeof(v_hdr -> 'currency') = 'string' THEN upper(btrim(v_hdr ->> 'currency')) ELSE v_exp.currency END;
    IF v_cur !~ '^[A-Z]{3}$' THEN
      RAISE EXCEPTION 'currency must be a 3-letter code' USING ERRCODE = '22023', HINT = 'bad_header';
    END IF;
    IF public.currency_exponent(v_cur) > 2 THEN
      RAISE EXCEPTION 'Receipts in % can''t be split between people here yet', v_cur USING ERRCODE = '22023', HINT = 'currency_unsupported';
    END IF;
    v_description := CASE WHEN v_hdr ? 'description' THEN btrim(coalesce(v_hdr ->> 'description', '')) ELSE v_exp.description END;
    IF v_description = '' THEN
      RAISE EXCEPTION 'description is required' USING ERRCODE = '22023', HINT = 'bad_header';
    END IF;
    v_vendor := CASE WHEN v_hdr ? 'vendor_name' THEN nullif(btrim(coalesce(v_hdr ->> 'vendor_name', '')), '') ELSE v_exp.vendor_name END;
    v_category := CASE WHEN v_hdr ? 'category' AND jsonb_typeof(v_hdr -> 'category') = 'string' THEN (v_hdr ->> 'category')::public.expense_category ELSE v_exp.category END;
    v_pdate := CASE WHEN v_hdr ? 'payment_date' AND jsonb_typeof(v_hdr -> 'payment_date') = 'string' THEN (v_hdr ->> 'payment_date')::date ELSE v_exp.payment_date END;
    v_paid_by := CASE WHEN v_hdr ? 'paid_by' AND jsonb_typeof(v_hdr -> 'paid_by') = 'string' THEN (v_hdr ->> 'paid_by')::uuid ELSE v_exp.paid_by END;
    IF NOT EXISTS (SELECT 1 FROM public.trip_participants tp WHERE tp.trip_id = v_exp.trip_id AND tp.user_id = v_paid_by) THEN
      RAISE EXCEPTION 'The payer must be on this trip' USING ERRCODE = '22023', HINT = 'bad_header';
    END IF;
    IF v_hdr ? 'participant_ids' THEN
      IF jsonb_typeof(v_hdr -> 'participant_ids') = 'null' THEN
        v_pids := NULL;
      ELSIF jsonb_typeof(v_hdr -> 'participant_ids') = 'array' THEN
        SELECT coalesce(array_agg(DISTINCT x::uuid), ARRAY[]::uuid[]) INTO v_pids FROM jsonb_array_elements_text(v_hdr -> 'participant_ids') AS t(x);
        IF cardinality(v_pids) = 0 THEN
          v_pids := NULL;
        END IF;
        FOREACH v_x IN ARRAY coalesce(v_pids, ARRAY[]::uuid[]) LOOP
          IF NOT EXISTS (SELECT 1 FROM public.trip_participants tp WHERE tp.trip_id = v_exp.trip_id AND tp.user_id = v_x) THEN
            RAISE EXCEPTION 'Everyone on the receipt must be on this trip' USING ERRCODE = '22023', HINT = 'bad_header';
          END IF;
        END LOOP;
      ELSE
        RAISE EXCEPTION 'participant_ids must be a list or null' USING ERRCODE = '22023', HINT = 'bad_header';
      END IF;
    ELSE
      v_pids := v_exp.participant_ids;
    END IF;
    v_receipt := CASE WHEN v_hdr ? 'receipt_url' THEN nullif(btrim(coalesce(v_hdr ->> 'receipt_url', '')), '') ELSE v_exp.receipt_url END;
    v_rsrc := CASE WHEN v_hdr ? 'rate_source' THEN nullif(btrim(coalesce(v_hdr ->> 'rate_source', '')), '') ELSE v_exp.rate_source END;
    v_fxdate := CASE WHEN v_hdr ? 'fx_rate_date' THEN (v_hdr ->> 'fx_rate_date')::date ELSE v_exp.fx_rate_date END;
    IF v_hdr ? 'fx_rate' THEN
      v_fx := round((v_hdr ->> 'fx_rate')::numeric, 6);
      IF v_fx IS NOT NULL AND (v_fx <= 0 OR v_fx >= 10000) THEN
        RAISE EXCEPTION 'fx_rate must be above zero' USING ERRCODE = '22023', HINT = 'bad_header';
      END IF;
    ELSE
      v_fx := v_exp.fx_rate;
    END IF;
    -- A currency change must not keep the OLD rate: the new currency needs its own rate (none needed when it is the trip's base currency).
    IF v_cur <> v_exp.currency THEN
      SELECT t.base_currency INTO v_base FROM public.trips t WHERE t.id = v_exp.trip_id;
      IF NOT (v_hdr ? 'fx_rate') OR v_fx IS NULL THEN
        IF v_cur = coalesce(v_base, v_cur) THEN
          v_fx := NULL;
        ELSE
          RAISE EXCEPTION 'A new currency needs an exchange rate' USING ERRCODE = '22023', HINT = 'bad_header';
        END IF;
      END IF;
      IF NOT (v_hdr ? 'fx_rate_date') THEN v_fxdate := NULL; END IF;
      IF NOT (v_hdr ? 'rate_source') THEN v_rsrc := NULL; END IF;
    END IF;
  EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range OR invalid_datetime_format OR datetime_field_overflow THEN
    RAISE EXCEPTION 'A header value is not valid' USING ERRCODE = '22023', HINT = 'bad_header';
  END;
  v_digits := public.currency_exponent(v_cur);
  IF v_digits > 2 THEN
    RAISE EXCEPTION 'Receipts in % can''t be split between people here yet', v_cur USING ERRCODE = '22023', HINT = 'currency_unsupported';
  END IF;
  v_pw := power(10::numeric, v_digits);

  -- ---- lines validation + classification ---------------------------------------------------------------------------------------------
  v_n := jsonb_array_length(p_lines);
  IF v_n = 0 OR v_n > 500 THEN
    RAISE EXCEPTION 'A receipt needs between 1 and 500 lines' USING ERRCODE = '22023', HINT = 'bad_line';
  END IF;
  FOR i IN 1..v_n LOOP
    v_el := p_lines -> (i - 1);
    IF jsonb_typeof(v_el) <> 'object' THEN
      RAISE EXCEPTION 'Each line must be an object' USING ERRCODE = '22023', HINT = 'bad_line';
    END IF;
    BEGIN
      v_id := CASE WHEN jsonb_typeof(v_el -> 'id') = 'string' THEN (v_el ->> 'id')::uuid ELSE NULL END;
      v_name := btrim(coalesce(v_el ->> 'name_original', ''));
      IF v_name = '' THEN
        RAISE EXCEPTION 'Each line needs a name' USING ERRCODE = '22023', HINT = 'bad_line';
      END IF;
      IF jsonb_typeof(v_el -> 'quantity') NOT IN ('number', 'string') THEN
        RAISE EXCEPTION 'Each line needs a quantity' USING ERRCODE = '22023', HINT = 'bad_line';
      END IF;
      v_qty := round((v_el ->> 'quantity')::numeric, 2);
      IF v_qty <= 0 OR v_qty >= 100000000 THEN
        RAISE EXCEPTION 'A quantity must be above zero' USING ERRCODE = '22023', HINT = 'bad_line';
      END IF;
      v_up := public._reitemize_num(v_el, 'unit_price', 2, NULL);
      v_sub := public._reitemize_num(v_el, 'subtotal', v_digits, NULL);
      v_tax := public._reitemize_num(v_el, 'tax_amount', v_digits, 0);
      v_svc := public._reitemize_num(v_el, 'service_amount', v_digits, 0);
      v_disc := public._reitemize_num(v_el, 'line_discount_amount', v_digits, 0);
      v_tot := public._reitemize_num(v_el, 'total_amount', v_digits, NULL);
    EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN
      RAISE EXCEPTION 'A line value is not valid' USING ERRCODE = '22023', HINT = 'bad_line';
    END;
    v_amount := v_amount + v_tot;
    IF v_id IS NOT NULL THEN
      IF v_id = ANY (v_seen) THEN
        RAISE EXCEPTION 'A line is listed twice' USING ERRCODE = '22023', HINT = 'bad_line';
      END IF;
      v_seen := v_seen || v_id;
      SELECT * INTO v_old FROM public.expense_line_items li WHERE li.id = v_id AND li.expense_id = p_expense_id;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'A line doesn''t belong to this expense' USING ERRCODE = '22023', HINT = 'bad_line';
      END IF;
      v_pos_id := v_pos_id || v_id;
      v_pos_changed := v_pos_changed || (NOT (v_cur = v_exp.currency AND btrim(v_old.name_original) = v_name
                                              AND round(v_old.quantity * 100) = round(v_qty * 100)
                                              AND round(v_old.subtotal * v_pw) = round(v_sub * v_pw)));
      v_pos_totchg := v_pos_totchg || (round(v_old.total_amount * v_pw) <> round(v_tot * v_pw));
    ELSE
      v_pos_id := v_pos_id || NULL::uuid;
      v_pos_changed := v_pos_changed || true;
      v_pos_totchg := v_pos_totchg || true;
    END IF;
  END LOOP;
  IF v_amount >= 100000000 THEN
    RAISE EXCEPTION 'The total is too large' USING ERRCODE = '22023', HINT = 'bad_line';
  END IF;

  SELECT coalesce(array_agg(li.id), ARRAY[]::uuid[]) INTO v_removed FROM public.expense_line_items li WHERE li.expense_id = p_expense_id AND NOT (li.id = ANY (v_seen));
  FOR i IN 1..v_n LOOP
    IF v_pos_id[i] IS NOT NULL THEN
      IF v_pos_changed[i] THEN
        v_changed_ids := v_changed_ids || v_pos_id[i];
      ELSE
        v_kept_unch := v_kept_unch || v_pos_id[i];
      END IF;
    END IF;
    IF v_pos_changed[i] OR v_pos_totchg[i] THEN
      v_any_change := true;
    END IF;
  END LOOP;
  IF cardinality(v_removed) > 0 THEN
    v_any_change := true;
  END IF;
  -- adding, changing, removing a line or changing any total: everyone's "That's everything" no longer stands
  v_line_change := v_any_change;
  -- who is on the receipt changed (payer or explicit list): leftovers and table-item splits were computed over the OLD set
  v_who_changed := v_paid_by <> v_exp.paid_by
    OR (CASE WHEN v_pids IS NULL THEN NULL ELSE ARRAY(SELECT x FROM unnest(v_pids) AS x ORDER BY x) END)
       IS DISTINCT FROM (CASE WHEN v_exp.participant_ids IS NULL THEN NULL ELSE ARRAY(SELECT x FROM unnest(v_exp.participant_ids) AS x ORDER BY x) END);
  IF v_who_changed THEN
    v_any_change := true;
  END IF;

  -- counts and people BEFORE writing (the same code answers preview and real; they count OWN claim rows only)
  SELECT count(*) FILTER (WHERE cl.line_item_id = ANY (v_kept_unch)),
         count(*) FILTER (WHERE cl.line_item_id = ANY (v_changed_ids) OR cl.line_item_id = ANY (v_removed)),
         coalesce(array_agg(DISTINCT cl.user_id) FILTER (WHERE cl.line_item_id = ANY (v_changed_ids) OR cl.line_item_id = ANY (v_removed)), ARRAY[]::uuid[])
    INTO v_kept_claims, v_cleared_claims, v_cleared_users
  FROM public.expense_item_claims cl WHERE cl.expense_id = p_expense_id AND cl.quantity_claimed - cl.leftover_quantity > 0;
  SELECT coalesce(array_agg(x ORDER BY x), ARRAY[]::uuid[]) INTO v_cleared_users FROM unnest(v_cleared_users) AS x;
  SELECT EXISTS (SELECT 1 FROM public.expense_item_claims cl WHERE cl.expense_id = p_expense_id AND (cl.leftover_quantity > 0 OR cl.leftover_amount > 0)) INTO v_has_leftover;
  v_leftovers_cleared := v_has_leftover AND v_any_change;

  -- ---- the writes (a preview runs them for real inside a sub-transaction that is rolled back) ----------------------------------------------
  BEGIN
    v_old_skip := current_setting('receipt.skip_done_clear', true);
    PERFORM set_config('receipt.skip_done_clear', 'on', true);   -- the answers are handled explicitly below
    -- 1. leftover parts are derived: take them out when anything changes
    IF v_leftovers_cleared THEN
      PERFORM public._receipt_strip_leftovers(p_expense_id);
      UPDATE public.expenses SET leftover_mode = NULL, leftover_user_id = NULL WHERE id = p_expense_id;
    END IF;
    -- 2. claims on changed lines, then the removed lines
    DELETE FROM public.expense_item_claims WHERE expense_id = p_expense_id AND (line_item_id = ANY (v_changed_ids) OR line_item_id = ANY (v_removed));
    DELETE FROM public.expense_line_items WHERE expense_id = p_expense_id AND id = ANY (v_removed);
    -- 3. get the kept rows out of the way of the final numbering
    UPDATE public.expense_line_items SET line_number = line_number + 100000 WHERE expense_id = p_expense_id;
    -- 4 + 5. kept rows in place, new rows inserted, in p_lines order
    FOR i IN 1..v_n LOOP
      v_el := p_lines -> (i - 1);
      v_name := btrim(v_el ->> 'name_original');
      v_qty := round((v_el ->> 'quantity')::numeric, 2);
      v_up := coalesce((v_el ->> 'unit_price')::numeric, 0);
      v_sub := (v_el ->> 'subtotal')::numeric;
      v_tax := coalesce((v_el ->> 'tax_amount')::numeric, 0);
      v_svc := coalesce((v_el ->> 'service_amount')::numeric, 0);
      v_disc := coalesce((v_el ->> 'line_discount_amount')::numeric, 0);
      v_tot := (v_el ->> 'total_amount')::numeric;
      IF v_pos_id[i] IS NOT NULL THEN
        UPDATE public.expense_line_items
           SET name_original = v_name, name_english = nullif(btrim(coalesce(v_el ->> 'name_english', '')), ''), quantity = v_qty, unit_price = v_up, subtotal = v_sub,
               tax_amount = v_tax, service_amount = v_svc, line_discount_amount = v_disc, total_amount = v_tot, line_number = i,
               line_discount_percent = CASE WHEN v_pos_changed[i] THEN 0 ELSE line_discount_percent END,
               shared_by_all = CASE WHEN v_pos_changed[i] THEN false ELSE shared_by_all END
         WHERE id = v_pos_id[i];
        v_line_ids := v_line_ids || v_pos_id[i];
      ELSE
        INSERT INTO public.expense_line_items (expense_id, line_number, name_original, name_english, quantity, unit_price, subtotal, tax_amount, service_amount, line_discount_amount, total_amount)
        VALUES (p_expense_id, i, v_name, nullif(btrim(coalesce(v_el ->> 'name_english', '')), ''), v_qty, v_up, v_sub, v_tax, v_svc, v_disc, v_tot)
        RETURNING id INTO v_id;
        v_line_ids := v_line_ids || v_id;
      END IF;
    END LOOP;
    -- 6. header (an itemised expense owns its split through lines and claims, not expense_splits)
    DELETE FROM public.expense_splits WHERE expense_id = p_expense_id;
    UPDATE public.expenses
       SET description = v_description, vendor_name = v_vendor, category = v_category, payment_date = v_pdate, paid_by = v_paid_by, participant_ids = v_pids,
           receipt_url = v_receipt, currency = v_cur, fx_rate = v_fx, fx_rate_date = v_fxdate, rate_source = v_rsrc,
           amount = v_amount, base_currency_amount = CASE WHEN v_fx IS NULL THEN NULL ELSE round(v_amount * v_fx, 2) END,
           ai_parsed = true, status = CASE WHEN v_was_itemised THEN coalesce(status, 'unallocated'::public.expense_status) ELSE 'unallocated'::public.expense_status END
     WHERE id = p_expense_id;
    -- 7. money on unchanged lines whose total changed follows the new total (penny rule)
    FOR r IN
      SELECT li.id AS lid, li.quantity AS lq, round(li.total_amount * v_pw)::bigint AS t
      FROM public.expense_line_items li
      WHERE li.id = ANY (v_kept_unch) AND li.id = ANY (SELECT v_pos_id[g] FROM generate_subscripts(v_pos_id, 1) AS g WHERE v_pos_totchg[g])
      ORDER BY li.line_number
    LOOP
      SELECT array_agg(c.id ORDER BY c.user_id), array_agg(round(c.quantity_claimed * 100)::bigint ORDER BY c.user_id)
        INTO v_ids, v_qs FROM public.expense_item_claims c WHERE c.line_item_id = r.lid;
      CONTINUE WHEN v_ids IS NULL;
      SELECT sum(q) INTO v_sumq FROM unnest(v_qs) AS q;
      v_bigq := round(r.lq * 100)::bigint;
      v_bigt := r.t;
      v_target := CASE WHEN v_sumq >= v_bigq - 1 THEN v_bigt ELSE round(v_bigt::numeric * v_sumq / v_bigq)::bigint END;
      v_floor := ARRAY[]::bigint[];
      v_rem := ARRAY[]::numeric[];
      v_left := v_target;
      FOR k IN 1..cardinality(v_ids) LOOP
        v_floor := v_floor || floor(v_target::numeric * v_qs[k] / v_sumq)::bigint;
        v_rem := v_rem || (v_target::numeric * v_qs[k] - floor(v_target::numeric * v_qs[k] / v_sumq) * v_sumq);
        v_left := v_left - v_floor[k];
      END LOOP;
      v_picked := array_fill(false, ARRAY[cardinality(v_ids)]);
      WHILE v_left > 0 LOOP
        v_best := 0;
        v_bestrem := -1;
        FOR k IN 1..cardinality(v_ids) LOOP
          IF NOT v_picked[k] AND v_rem[k] > v_bestrem THEN
            v_best := k;
            v_bestrem := v_rem[k];
          END IF;
        END LOOP;
        EXIT WHEN v_best = 0;
        v_floor[v_best] := v_floor[v_best] + 1;
        v_picked[v_best] := true;
        v_left := v_left - 1;
      END LOOP;
      FOR k IN 1..cardinality(v_ids) LOOP
        UPDATE public.expense_item_claims SET amount_owed = v_floor[k]::numeric / v_pw WHERE id = v_ids[k];
      END LOOP;
    END LOOP;
    -- table items kept as they were are re-split over whoever is on the receipt NOW (a changed payer or list, or a changed total)
    IF v_any_change THEN
      PERFORM public._receipt_resplit_table_items(p_expense_id);
    END IF;
    -- answers: any line change means everybody must look again (their "That's everything" is deleted and they are returned in reconfirm_user_ids);
    -- a header-only change that moved the payer clears a stale "I wasn't there" of the new payer
    v_reconfirm := ARRAY[]::uuid[];
    IF v_line_change THEN
      SELECT coalesce(array_agg(rs.user_id ORDER BY rs.user_id), ARRAY[]::uuid[]) INTO v_reconfirm
      FROM public.expense_claim_responses rs WHERE rs.expense_id = p_expense_id AND rs.response = 'done';
      DELETE FROM public.expense_claim_responses WHERE ctid IN (SELECT rsp.ctid FROM public.expense_claim_responses rsp
        WHERE rsp.expense_id = p_expense_id AND rsp.response = 'done' FOR UPDATE SKIP LOCKED);   -- never wait on a row somebody is answering right now (deadlock)
    END IF;
    DELETE FROM public.expense_claim_responses WHERE expense_id = p_expense_id AND response = 'not_there' AND user_id = v_paid_by;
    PERFORM set_config('receipt.skip_done_clear', coalesce(v_old_skip, ''), true);
    v_needs_link := NOT EXISTS (SELECT 1 FROM public.expense_allocation_links l WHERE l.expense_id = p_expense_id);
    -- 8. LAST: the dust-tolerant status, after the live AFTER trigger fired for every claim write above
    v_status := public._receipt_refresh_status(p_expense_id);
    v_result := jsonb_build_object(
      'expense_id', p_expense_id, 'kept_claims', v_kept_claims, 'cleared_claims', v_cleared_claims, 'cleared_user_ids', to_jsonb(v_cleared_users),
      'leftovers_cleared', v_leftovers_cleared, 'line_ids', to_jsonb(v_line_ids), 'status', v_status, 'amount', v_amount, 'preview', coalesce(p_preview, false),
      'reconfirm_user_ids', to_jsonb(v_reconfirm), 'needs_link', v_needs_link);
    IF coalesce(p_preview, false) THEN
      RAISE EXCEPTION 'preview rollback' USING ERRCODE = 'RB001';
    END IF;
    INSERT INTO public.activity_feed (trip_id, actor, verb, entity, metadata)
    VALUES (v_exp.trip_id, v_uid, 'expense_reitemised',
            jsonb_build_object('type', 'expense', 'id', p_expense_id, 'label', v_description),
            jsonb_build_object('kept_claims', v_kept_claims, 'cleared_claims', v_cleared_claims, 'cleared_user_ids', to_jsonb(v_cleared_users),
                               'leftovers_cleared', v_leftovers_cleared, 'lines', v_n, 'was_itemised', v_was_itemised));
  EXCEPTION
    WHEN SQLSTATE 'RB001' THEN
      NULL;   -- preview: everything above is rolled back; v_result already holds the answer
    WHEN check_violation THEN
      RAISE EXCEPTION 'A line value breaks a rule of the receipt table (too long, or out of range)' USING ERRCODE = '22023', HINT = 'bad_line';
    WHEN numeric_value_out_of_range THEN
      RAISE EXCEPTION 'An amount is too large' USING ERRCODE = '22023', HINT = 'bad_input';
  END;
  RETURN v_result;
END
$function$;

-- remove_duplicate_settlement(p_settlement_id uuid) secdef=true anon=false auth=true cfg=search_path=public, pg_temp acl={postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.remove_duplicate_settlement(p_settlement_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_row public.settlements%ROWTYPE;
  v_base text;
  v_currency text;
  v_other public.settlements%ROWTYPE;
  v_from_name text;
  v_to_name text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_row FROM public.settlements WHERE id = p_settlement_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This payment no longer exists' USING ERRCODE = 'P0002';
  END IF;

  PERFORM public.settlement_assert_can_manage(v_row.trip_id, v_uid);

  -- Serialise with freezes and other removals on this trip, then re-read the
  -- row: another removal may have won while we waited.
  PERFORM pg_advisory_xact_lock(hashtextextended('settlement_freeze:' || v_row.trip_id::text, 0));
  SELECT * INTO v_row FROM public.settlements WHERE id = p_settlement_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This payment no longer exists' USING ERRCODE = 'P0002';
  END IF;

  IF v_row.status = 'confirmed' THEN
    RAISE EXCEPTION 'A confirmed payment cannot be removed this way' USING ERRCODE = '42501';
  END IF;

  SELECT t.base_currency INTO v_base FROM public.trips t WHERE t.id = v_row.trip_id;
  v_currency := COALESCE(v_row.currency, v_base);

  -- Proof of duplication: another NON-suggested payment, same pair, same
  -- amount and currency, created within 24 hours of this one (two payments
  -- days apart are separate instalments). The caller chooses WHICH of the two
  -- to remove by passing its id; the app defaults to the earlier. Both rows are
  -- locked so a concurrent edit cannot change what is being proved.
  SELECT * INTO v_other
  FROM public.settlements s
  WHERE s.trip_id = v_row.trip_id
    AND s.id <> v_row.id
    AND s.status <> 'suggested'
    AND s.from_user_id = v_row.from_user_id AND s.to_user_id = v_row.to_user_id
    AND s.amount = v_row.amount
    AND COALESCE(s.currency, v_base) = v_currency
    AND abs(extract(epoch FROM (s.created_at - v_row.created_at))) < 86400
  ORDER BY abs(extract(epoch FROM (s.created_at - v_row.created_at))), s.id
  LIMIT 1
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This payment has no duplicate recorded within 24 hours of it' USING ERRCODE = '22023';
  END IF;

  DELETE FROM public.settlements WHERE id = v_row.id;

  SELECT COALESCE(u.full_name, u.first_name, 'Someone') INTO v_from_name FROM public.users u WHERE u.id = v_row.from_user_id;
  SELECT COALESCE(u.full_name, u.first_name, 'Someone') INTO v_to_name FROM public.users u WHERE u.id = v_row.to_user_id;

  INSERT INTO public.activity_feed (trip_id, actor, verb, entity, metadata)
  VALUES (
    v_row.trip_id, v_uid, 'settlement_duplicate_removed',
    jsonb_build_object(
      'type', 'settlement',
      'id', v_row.id,
      'label', COALESCE(v_from_name, 'Someone') || ' to ' || COALESCE(v_to_name, 'Someone') || ', ' || v_row.amount::text || ' ' || COALESCE(v_currency, '')
    ),
    jsonb_build_object(
      'amount', v_row.amount,
      'currency', v_currency,
      'from_user_id', v_row.from_user_id,
      'to_user_id', v_row.to_user_id,
      'removed_id', v_row.id,
      'removed_status', v_row.status,
      'removed_created_at', v_row.created_at,
      'removed_row', to_jsonb(v_row),
      'kept_row', to_jsonb(v_other),
      'kept_id', v_other.id,
      'kept_status', v_other.status,
      'kept_created_at', v_other.created_at
    )
  );

  RETURN jsonb_build_object(
    'removed_id', v_row.id,
    'removed_status', v_row.status,
    'removed_created_at', v_row.created_at,
    'kept_id', v_other.id,
    'kept_status', v_other.status,
    'amount', v_row.amount,
    'currency', v_currency,
    'from_user_id', v_row.from_user_id,
    'to_user_id', v_row.to_user_id
  );
END;
$function$;

-- reopen_receipt_claims(p_expense_id uuid, p_deadline timestamp with time zone) secdef=true anon=false auth=true cfg=search_path=public, pg_temp acl={postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.reopen_receipt_claims(p_expense_id uuid, p_deadline timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_exp public.expenses;
  v_deadline timestamptz;
  v_people jsonb;
  v_waiting uuid[];
  v_notices boolean;
  v_status text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501', HINT = 'auth';
  END IF;
  v_exp := public._receipt_begin(p_expense_id, true);
  IF v_exp.claims_closed_at IS NULL THEN
    RAISE EXCEPTION 'This receipt is not closed' USING ERRCODE = 'P0001', HINT = 'not_closed';
  END IF;
  IF p_deadline IS NOT NULL AND (p_deadline <= now() OR p_deadline > now() + interval '90 days') THEN
    RAISE EXCEPTION 'The deadline must be in the future, within 90 days' USING ERRCODE = '22023', HINT = 'bad_deadline';
  END IF;
  v_deadline := coalesce(p_deadline, public._receipt_default_deadline());
  SELECT coalesce(jsonb_agg(jsonb_build_object('user_id', x.uid, 'amount', x.amt) ORDER BY x.uid), '[]'::jsonb) INTO v_people
  FROM (SELECT cl.user_id AS uid, sum(cl.leftover_amount) AS amt FROM public.expense_item_claims cl
        WHERE cl.expense_id = p_expense_id GROUP BY cl.user_id HAVING sum(cl.leftover_amount) > 0) x;
  PERFORM public._receipt_strip_leftovers(p_expense_id);
  UPDATE public.expenses SET leftover_mode = NULL, leftover_user_id = NULL, claims_closed_at = NULL, claim_deadline = v_deadline WHERE id = p_expense_id;
  PERFORM public._receipt_sync_token_expiry(p_expense_id);
  v_status := public._receipt_refresh_status(p_expense_id);
  SELECT coalesce(t.receipt_notices_enabled, true) INTO v_notices FROM public.trips t WHERE t.id = v_exp.trip_id;
  SELECT coalesce(array_agg(x ORDER BY x), ARRAY[]::uuid[]) INTO v_waiting
  FROM unnest(public._receipt_tagged(p_expense_id)) AS x
  WHERE x IS DISTINCT FROM v_uid AND NOT EXISTS (SELECT 1 FROM public.expense_claim_responses r WHERE r.expense_id = p_expense_id AND r.user_id = x);
  INSERT INTO public.activity_feed (trip_id, actor, verb, entity, metadata)
  VALUES (v_exp.trip_id, v_uid, 'receipt_reopened', jsonb_build_object('type', 'expense', 'id', p_expense_id, 'label', v_exp.description),
          jsonb_build_object('claim_deadline', v_deadline, 'was_charged', v_people));
  RETURN jsonb_build_object('expense_id', p_expense_id, 'trip_id', v_exp.trip_id, 'title', v_exp.description, 'reopened', true, 'claim_deadline', v_deadline,
                            'was_charged', v_people, 'status', v_status, 'notices_enabled', v_notices,
                            'waiting_user_ids', CASE WHEN v_notices THEN to_jsonb(v_waiting) ELSE '[]'::jsonb END);
END
$function$;

-- reset_action_reminders_on_action_due_change() secdef=true anon=false auth=false cfg=search_path=public acl={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.reset_action_reminders_on_action_due_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.due_date IS DISTINCT FROM OLD.due_date
     OR NEW.deadline_kind IS DISTINCT FROM OLD.deadline_kind THEN
    DELETE FROM public.trip_action_reminders WHERE action_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$function$;

-- reset_action_reminders_on_trip_start_change() secdef=true anon=false auth=false cfg=search_path=public acl={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.reset_action_reminders_on_trip_start_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.start_date IS DISTINCT FROM OLD.start_date THEN
    DELETE FROM public.trip_action_reminders r
    USING public.trip_actions a
    WHERE r.action_id = a.id
      AND a.trip_id = NEW.id
      AND a.deadline_kind = 'before_trip';
  END IF;
  RETURN NEW;
END;
$function$;

-- reset_trip_confirmations(p_trip_id uuid, p_include_declined boolean) secdef=true anon=false auth=true cfg=search_path=public, pg_temp acl={postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.reset_trip_confirmations(p_trip_id uuid, p_include_declined boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_statuses public.confirmation_status[] := ARRAY[
    'confirmed', 'interested', 'conditional', 'waitlist'
  ]::public.confirmation_status[];
  v_cleared integer;
  v_notifications_cleared integer;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;

  IF NOT (
    public.is_admin(v_uid)
    -- Inline (not is_trip_organizer(), whose live body is unverified) so that
    -- removed/inactive organisers are excluded.
    OR EXISTS (
      SELECT 1 FROM public.trip_participants o
      WHERE o.trip_id = p_trip_id AND o.user_id = v_uid
        AND o.role = 'organizer'::public.participant_role AND o.active
    )
    OR EXISTS (SELECT 1 FROM public.trips t WHERE t.id = p_trip_id AND t.created_by = v_uid)
  ) THEN
    RAISE EXCEPTION 'Only trip organizers and admins can reset confirmations'
      USING ERRCODE = '42501';
  END IF;

  IF p_include_declined THEN
    v_statuses := v_statuses || 'declined'::public.confirmation_status;
  END IF;

  UPDATE public.trip_participants
  SET confirmation_status = 'pending',
      confirmation_note = NULL,
      confirmed_at = NULL,
      conditional_type = 'none',
      conditional_date = NULL,
      conditional_user_ids = NULL,
      waitlist_offer_expires_at = NULL,
      updated_at = now()
  WHERE trip_id = p_trip_id
    AND active
    AND confirmation_status = ANY (v_statuses);
  GET DIAGNOSTICS v_cleared = ROW_COUNT;

  DELETE FROM public.notifications
  WHERE trip_id = p_trip_id
    AND kind IN ('pending_rsvp', 'conditional_date_arrived', 'waitlist_offer')
    -- Keep today's (UTC) rows: auto-chase's one-digest-per-user-per-day cap
    -- counts them, so wiping them would let a second run today email again.
    -- (notifications.sent_at is NOT NULL timestamptz, so no NULL handling.)
    AND sent_at < (date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC');
  GET DIAGNOSTICS v_notifications_cleared = ROW_COUNT;

  INSERT INTO public.activity_feed (trip_id, actor, verb, entity, metadata)
  VALUES (
    p_trip_id,
    v_uid,
    'confirmations_reset',
    jsonb_build_object(
      'type', 'confirmation',
      'label', v_cleared || CASE WHEN v_cleared = 1 THEN ' confirmation' ELSE ' confirmations' END
    ),
    jsonb_build_object(
      'cleared', v_cleared,
      'include_declined', p_include_declined,
      'reminder_history_cleared', v_notifications_cleared
    )
  );

  RETURN jsonb_build_object(
    'cleared', v_cleared,
    'reminder_history_cleared', v_notifications_cleared
  );
END;
$function$;

-- respond_to_receipt(p_expense_id uuid, p_response text) secdef=true anon=false auth=true cfg=search_path=public, pg_temp acl={postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.respond_to_receipt(p_expense_id uuid, p_response text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_trip uuid;
  v_state jsonb;
  v_resp text := lower(btrim(coalesce(p_response, '')));
  v_cur text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501', HINT = 'auth';
  END IF;
  IF v_resp NOT IN ('done', 'not_there', 'undo') THEN
    RAISE EXCEPTION 'Unknown answer' USING ERRCODE = '22023', HINT = 'bad_input';
  END IF;
  SELECT e.trip_id INTO v_trip FROM public.expenses e WHERE e.id = p_expense_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Expense not found' USING ERRCODE = 'P0002', HINT = 'not_found';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('settlement_freeze:' || v_trip::text, 0));
  PERFORM pg_advisory_xact_lock(hashtextextended('receipt_claims:' || p_expense_id::text, 0));
  v_state := public._receipt_response_state(p_expense_id, v_uid);
  IF v_state IS NULL THEN
    RAISE EXCEPTION 'You are not on this trip' USING ERRCODE = '42501', HINT = 'forbidden';
  END IF;
  IF coalesce((v_state ->> 'frozen')::boolean, false) THEN
    RAISE EXCEPTION 'Balances are frozen for this trip. Ask an organizer to unfreeze before changing who had what.' USING ERRCODE = 'P0001', HINT = 'frozen';
  END IF;
  IF coalesce((v_state ->> 'closed')::boolean, false) THEN
    RAISE EXCEPTION 'The leftovers on this receipt have already been shared' USING ERRCODE = 'P0001', HINT = 'claims_closed';
  END IF;
  IF coalesce((v_state ->> 'deadline_passed')::boolean, false) THEN
    RAISE EXCEPTION 'The deadline for this receipt has passed' USING ERRCODE = 'P0001', HINT = 'deadline_passed';
  END IF;
  SELECT r.response INTO v_cur FROM public.expense_claim_responses r WHERE r.expense_id = p_expense_id AND r.user_id = v_uid;
  IF v_resp = 'undo' THEN
    DELETE FROM public.expense_claim_responses WHERE expense_id = p_expense_id AND user_id = v_uid;
  ELSE
    INSERT INTO public.expense_claim_responses (expense_id, user_id, response) VALUES (p_expense_id, v_uid, v_resp)
    ON CONFLICT (expense_id, user_id) DO UPDATE SET response = excluded.response, responded_at = now();
  END IF;
  RETURN jsonb_build_object('expense_id', p_expense_id, 'response', CASE WHEN v_resp = 'undo' THEN NULL ELSE v_resp END, 'previous', v_cur, 'changed', v_cur IS DISTINCT FROM CASE WHEN v_resp = 'undo' THEN NULL ELSE v_resp END);
END
$function$;

-- restore_receipt_dispute(p_settlement_id uuid) secdef=true anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.restore_receipt_dispute(p_settlement_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  s public.settlements%ROWTYPE;
  v_old_sub text;
  v_old_claims text;
  v_old_role text;
  v_rows integer;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service role only' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO s FROM public.settlements WHERE id = p_settlement_id FOR UPDATE;
  IF NOT FOUND OR s.status IS DISTINCT FROM 'marked_paid' THEN
    RETURN jsonb_build_object('result', 'not_marked_paid');
  END IF;
  IF s.receipt_disputed_at IS NOT NULL THEN
    RETURN jsonb_build_object('result', 'already_disputed');
  END IF;
  v_old_sub := current_setting('request.jwt.claim.sub', true);
  v_old_claims := current_setting('request.jwt.claims', true);
  v_old_role := current_setting('request.jwt.claim.role', true);
  PERFORM set_config('request.jwt.claim.sub', s.to_user_id::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', s.to_user_id::text, 'role', 'authenticated')::text, true);
  UPDATE public.settlements SET receipt_disputed_at = now()
   WHERE id = s.id AND status = 'marked_paid' AND receipt_disputed_at IS NULL;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  PERFORM set_config('request.jwt.claim.sub', COALESCE(v_old_sub, ''), true);
  PERFORM set_config('request.jwt.claim.role', COALESCE(v_old_role, ''), true);
  PERFORM set_config('request.jwt.claims', COALESCE(v_old_claims, ''), true);
  IF v_rows <> 1 THEN
    RAISE EXCEPTION 'could not restore the not-received flag';
  END IF;
  UPDATE public.payment_confirm_tokens SET used_at = now(), used_action = 'superseded' WHERE settlement_id = s.id AND used_at IS NULL;
  RETURN jsonb_build_object('result', 'restored');
END $function$;

-- save_my_plan_item(p_trip_id uuid, p_id uuid, p_item jsonb) secdef=true anon=false auth=true cfg=search_path=public, pg_temp acl={postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.save_my_plan_item(p_trip_id uuid, p_id uuid, p_item jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid     uuid := auth.uid();
  v_anchor  date;
  v_allowed constant text[] := ARRAY['title', 'date', 'start_time', 'end_time', 'notes', 'category', 'place_id', 'location'];
  v_key     text;
  v_title   text;
  v_date    date;
  v_start   text;
  v_end     text;
  v_notes   text;
  v_cattxt  text;
  v_cat     public.timeline_event_category;
  v_placetx text;
  v_place   uuid;
  v_loc     text;
  v_found   uuid;
  v_new     uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501', HINT = 'not_authenticated';
  END IF;

  IF p_trip_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.trip_participants tp
     WHERE tp.trip_id = p_trip_id AND tp.user_id = v_uid AND tp.active IS DISTINCT FROM false
       AND COALESCE(tp.confirmation_status::text, '') NOT IN ('declined', 'cancelled')
  ) THEN
    RAISE EXCEPTION 'Only people who are coming on this trip can add their own plans.' USING ERRCODE = '42501', HINT = 'not_participant';
  END IF;

  -- same lock as set_my_travel: one writer per person and trip
  PERFORM pg_advisory_xact_lock(hashtextextended('set_my_travel:' || p_trip_id::text || ':' || v_uid::text, 0));

  -- delete: a JSON or SQL null item
  IF p_item IS NULL OR jsonb_typeof(p_item) = 'null' THEN
    IF p_id IS NULL THEN
      RAISE EXCEPTION 'There is nothing to save.' USING ERRCODE = '22023', HINT = 'bad_item';
    END IF;
    DELETE FROM public.trip_timeline_events e
     WHERE e.id = p_id AND e.trip_id = p_trip_id AND e.created_by = v_uid AND e.participant_ids = ARRAY[v_uid] AND e.source_option_id IS NULL
       AND NOT public._own_is_travel(e.metadata);
    IF NOT FOUND THEN
      RAISE EXCEPTION 'You can only change plans that you added for yourself.' USING ERRCODE = '42501', HINT = 'not_yours';
    END IF;
    RETURN jsonb_build_object('id', NULL::uuid);
  END IF;

  SELECT COALESCE(t.start_date, t.end_date, (now() AT TIME ZONE 'UTC')::date) INTO v_anchor FROM public.trips t WHERE t.id = p_trip_id;
  IF v_anchor IS NULL THEN v_anchor := (now() AT TIME ZONE 'UTC')::date; END IF;

  IF jsonb_typeof(p_item) <> 'object' THEN
    RAISE EXCEPTION 'That plan doesn''t look right. Check it and try again.' USING ERRCODE = '22023', HINT = 'bad_item';
  END IF;
  FOR v_key IN SELECT jsonb_object_keys(p_item) LOOP
    IF v_key <> ALL (v_allowed) OR jsonb_typeof(p_item -> v_key) NOT IN ('string', 'null') THEN
      RAISE EXCEPTION 'That plan doesn''t look right. Check it and try again.' USING ERRCODE = '22023', HINT = 'bad_item';
    END IF;
  END LOOP;

  v_title := public._own_clean(p_item ->> 'title');
  IF char_length(v_title) < 1 OR char_length(v_title) > 120 OR public._own_ctrl(v_title, false) THEN
    RAISE EXCEPTION 'Give it a short title (1 to 120 characters).' USING ERRCODE = '22023', HINT = 'bad_title';
  END IF;

  v_date := public._own_travel_date(public._own_clean(p_item ->> 'date'));
  IF v_date IS NULL OR abs(v_date - v_anchor) > 366 THEN
    RAISE EXCEPTION 'That date looks wrong. Check the year.' USING ERRCODE = '22023', HINT = 'bad_date';
  END IF;

  v_start := NULLIF(public._own_clean(p_item ->> 'start_time'), '');
  v_end := NULLIF(public._own_clean(p_item ->> 'end_time'), '');
  IF (v_start IS NOT NULL AND v_start !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$') OR (v_end IS NOT NULL AND v_end !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$') THEN
    RAISE EXCEPTION 'That time doesn''t look right. Use hours and minutes, like 21:30.' USING ERRCODE = '22023', HINT = 'bad_time';
  END IF;
  IF v_end IS NOT NULL AND v_start IS NULL THEN
    RAISE EXCEPTION 'Add a start time to go with the end time.' USING ERRCODE = '22023', HINT = 'bad_time';
  END IF;

  v_notes := NULLIF(public._own_clean(p_item ->> 'notes'), '');
  IF v_notes IS NOT NULL AND public._own_ctrl(v_notes, true) THEN
    RAISE EXCEPTION 'The notes have characters we can''t save.' USING ERRCODE = '22023', HINT = 'bad_item';
  END IF;
  IF v_notes IS NOT NULL AND char_length(v_notes) > 1000 THEN
    RAISE EXCEPTION 'The notes are too long (1000 characters at most).' USING ERRCODE = '22023', HINT = 'bad_item';
  END IF;
  v_loc := NULLIF(public._own_clean(p_item ->> 'location'), '');
  IF v_loc IS NOT NULL AND public._own_ctrl(v_loc, false) THEN
    RAISE EXCEPTION 'The location has characters we can''t save.' USING ERRCODE = '22023', HINT = 'bad_item';
  END IF;
  IF v_loc IS NOT NULL AND char_length(v_loc) > 200 THEN
    RAISE EXCEPTION 'The location is too long (200 characters at most).' USING ERRCODE = '22023', HINT = 'bad_item';
  END IF;

  v_cattxt := COALESCE(NULLIF(public._own_clean(p_item ->> 'category'), ''), 'other');
  IF NOT EXISTS (SELECT 1 FROM unnest(enum_range(NULL::public.timeline_event_category)) e WHERE e::text = v_cattxt) THEN
    RAISE EXCEPTION 'That kind of plan isn''t one we know. Pick another.' USING ERRCODE = '22023', HINT = 'bad_item';
  END IF;
  v_cat := v_cattxt::public.timeline_event_category;

  v_placetx := NULLIF(public._own_clean(p_item ->> 'place_id'), '');
  v_place := NULL;
  IF v_placetx IS NOT NULL THEN
    IF v_placetx !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      RAISE EXCEPTION 'That place isn''t on this trip.' USING ERRCODE = '22023', HINT = 'bad_place';
    END IF;
    SELECT pl.id INTO v_place FROM public.places pl WHERE pl.id = v_placetx::uuid AND pl.trip_id = p_trip_id;
    IF v_place IS NULL THEN
      RAISE EXCEPTION 'That place isn''t on this trip.' USING ERRCODE = '22023', HINT = 'bad_place';
    END IF;
  END IF;

  IF p_id IS NOT NULL THEN
    -- update: only the caller's own plan row (lock it so a parallel delete cannot interleave)
    SELECT e.id INTO v_found FROM public.trip_timeline_events e
     WHERE e.id = p_id AND e.trip_id = p_trip_id AND e.created_by = v_uid AND e.participant_ids = ARRAY[v_uid] AND e.source_option_id IS NULL
       AND NOT public._own_is_travel(e.metadata)
     FOR UPDATE;
    IF v_found IS NULL THEN
      RAISE EXCEPTION 'You can only change plans that you added for yourself.' USING ERRCODE = '42501', HINT = 'not_yours';
    END IF;
    UPDATE public.trip_timeline_events e
       SET title = v_title, event_date = v_date, start_time = v_start::time, end_time = v_end::time, all_day = v_start IS NULL, description = v_notes,
           category = v_cat, location = v_loc, place_id = v_place, participant_ids = ARRAY[v_uid], updated_at = now()
     WHERE e.id = v_found;
    RETURN jsonb_build_object('id', v_found);
  END IF;

  IF (SELECT count(*) FROM public.trip_timeline_events e WHERE e.trip_id = p_trip_id AND e.created_by = v_uid AND e.participant_ids = ARRAY[v_uid] AND e.source_option_id IS NULL AND NOT public._own_is_travel(e.metadata)) >= 100 THEN
    RAISE EXCEPTION 'You''ve added a lot of your own plans to this trip. Remove one before adding another.' USING ERRCODE = '22023', HINT = 'too_many';
  END IF;
  INSERT INTO public.trip_timeline_events (trip_id, event_date, start_time, end_time, all_day, title, description, category, location, participant_ids, metadata, created_by, place_id)
  VALUES (p_trip_id, v_date, v_start::time, v_end::time, v_start IS NULL, v_title, v_notes, v_cat, v_loc, ARRAY[v_uid], '{}'::jsonb, v_uid, v_place)
  RETURNING id INTO v_new;
  RETURN jsonb_build_object('id', v_new);
END
$function$;

-- send_receipt_to_table(p_expense_id uuid, p_deadline timestamp with time zone) secdef=true anon=false auth=true cfg=search_path=public, pg_temp acl={postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.send_receipt_to_table(p_expense_id uuid, p_deadline timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_exp public.expenses;
  v_first boolean;
  v_old timestamptz;
  v_deadline timestamptz;
  v_changed boolean;
  v_tagged uuid[];
  v_notify uuid[];
  v_already uuid[];
  v_notices boolean;
  v_people jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501', HINT = 'auth';
  END IF;
  v_exp := public._receipt_begin(p_expense_id, true);
  IF v_exp.claims_closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'The leftovers on this receipt have already been shared' USING ERRCODE = 'P0001', HINT = 'claims_closed';
  END IF;
  IF p_deadline IS NOT NULL AND (p_deadline <= now() OR p_deadline > now() + interval '90 days') THEN
    RAISE EXCEPTION 'The deadline must be in the future, within 90 days' USING ERRCODE = '22023', HINT = 'bad_deadline';
  END IF;
  v_first := v_exp.claims_sent_at IS NULL;
  v_old := v_exp.claim_deadline;
  IF v_first THEN
    v_deadline := coalesce(p_deadline, public._receipt_default_deadline());
  ELSIF p_deadline IS NOT NULL THEN
    v_deadline := p_deadline;
  ELSE
    v_deadline := v_old;
    IF v_deadline IS NOT NULL AND v_deadline <= now() THEN
      RAISE EXCEPTION 'The deadline has passed; choose a new one' USING ERRCODE = 'P0001', HINT = 'deadline_passed';
    END IF;
  END IF;
  v_changed := v_first OR v_deadline IS DISTINCT FROM v_old;
  IF v_changed THEN
    UPDATE public.expenses SET claims_sent_at = coalesce(claims_sent_at, now()), claim_deadline = v_deadline WHERE id = p_expense_id
    RETURNING * INTO v_exp;
    PERFORM public._receipt_sync_token_expiry(p_expense_id);
    INSERT INTO public.activity_feed (trip_id, actor, verb, entity, metadata)
    VALUES (v_exp.trip_id, v_uid, CASE WHEN v_first THEN 'receipt_sent_to_table' ELSE 'receipt_deadline_set' END,
            jsonb_build_object('type', 'expense', 'id', p_expense_id, 'label', v_exp.description),
            jsonb_build_object('claim_deadline', v_deadline, 'previous_deadline', v_old, 'first_send', v_first));
  END IF;

  SELECT coalesce(t.receipt_notices_enabled, true) INTO v_notices FROM public.trips t WHERE t.id = v_exp.trip_id;
  v_tagged := public._receipt_tagged(p_expense_id);
  SELECT coalesce(array_agg(x ORDER BY x), ARRAY[]::uuid[]) INTO v_notify
  FROM unnest(v_tagged) AS x
  WHERE x IS DISTINCT FROM v_uid
    AND NOT EXISTS (SELECT 1 FROM public.expense_claim_responses r WHERE r.expense_id = p_expense_id AND r.user_id = x AND r.response = 'done');
  IF NOT v_notices THEN
    v_notify := ARRAY[]::uuid[];
  END IF;
  SELECT coalesce(array_agg(n.user_id ORDER BY n.user_id), ARRAY[]::uuid[]) INTO v_already
  FROM public.notifications n
  WHERE n.dedupe_key IN (SELECT 'notice:receipt:' || p_expense_id::text || ':' || x::text || ':table' FROM unnest(v_tagged) AS x);
  SELECT coalesce(jsonb_agg(jsonb_build_object('user_id', u.uid, 'claimed', coalesce(c.m, 0), 'assigned_by_other', coalesce(c.ab, false)) ORDER BY u.uid), '[]'::jsonb)
    INTO v_people
  FROM unnest(v_notify) AS u(uid)
  LEFT JOIN LATERAL (
    SELECT sum(cl.amount_owed - cl.leftover_amount) AS m, bool_or(cl.created_by IS NOT NULL AND cl.created_by <> u.uid) AS ab
    FROM public.expense_item_claims cl
    WHERE cl.expense_id = p_expense_id AND cl.user_id = u.uid AND cl.quantity_claimed - cl.leftover_quantity > 0) c ON true;

  RETURN jsonb_build_object(
    'expense_id', p_expense_id,
    'trip_id', v_exp.trip_id,
    'title', v_exp.description,
    'currency', v_exp.currency,
    'amount', v_exp.amount,
    'payer_id', v_exp.paid_by,
    'first_send', v_first,
    'changed', v_changed,
    'claims_sent_at', v_exp.claims_sent_at,
    'claim_deadline', v_exp.claim_deadline,
    'notices_enabled', v_notices,
    'notify_user_ids', to_jsonb(v_notify),
    'already_notified_user_ids', to_jsonb(v_already),
    'people', v_people);
END
$function$;

-- set_my_receipt_claims(p_expense_id uuid, p_lines jsonb) secdef=true anon=false auth=true cfg=search_path=public, pg_temp acl={postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.set_my_receipt_claims(p_expense_id uuid, p_lines jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_exp public.expenses;
  v_pw numeric;
  v_digits integer;
  v_item jsonb;
  v_line uuid;
  v_q numeric;
  v_li public.expense_line_items;
  v_my public.expense_item_claims;
  v_seen uuid[] := ARRAY[]::uuid[];
  v_has_leftover boolean;
  v_others_q numeric;
  v_others_minor bigint;
  v_total_minor bigint;
  v_amt_minor bigint;
  v_rows integer := 0;
  v_status text;
  v_lines jsonb;
  v_unclaimed_lines jsonb;
  v_unclaimed_minor bigint;
BEGIN
  v_exp := public._receipt_begin(p_expense_id, false);
  v_pw := power(10::numeric, public.currency_exponent(v_exp.currency));
  v_digits := public.currency_exponent(v_exp.currency);
  IF p_lines IS NULL OR jsonb_typeof(p_lines) <> 'array' OR jsonb_array_length(p_lines) > 500 THEN
    RAISE EXCEPTION 'Lines must be a list of at most 500 entries' USING ERRCODE = '22023', HINT = 'bad_input';
  END IF;
  SELECT EXISTS (SELECT 1 FROM public.expense_item_claims cl WHERE cl.expense_id = p_expense_id AND (cl.leftover_quantity > 0 OR cl.leftover_amount > 0)) INTO v_has_leftover;
  IF v_has_leftover THEN
    PERFORM public._receipt_strip_leftovers(p_expense_id);   -- the amounts below are computed against OWN parts; the leftovers are rebuilt at the end
  END IF;

  FOR v_item IN SELECT e.value FROM jsonb_array_elements(p_lines) AS e(value) LOOP
    IF jsonb_typeof(v_item) <> 'object' OR NOT (v_item ? 'line_item_id') OR jsonb_typeof(v_item -> 'quantity') NOT IN ('number', 'string') THEN
      RAISE EXCEPTION 'Each entry needs a line_item_id and a quantity' USING ERRCODE = '22023', HINT = 'bad_input';
    END IF;
    BEGIN
      v_line := (v_item ->> 'line_item_id')::uuid;
      v_q := (v_item ->> 'quantity')::numeric;
    EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN
      RAISE EXCEPTION 'A line id or quantity is not valid' USING ERRCODE = '22023', HINT = 'bad_input';
    END;
    IF v_line IS NULL OR v_line = ANY (v_seen) OR v_q < 0 OR v_q >= 100000 OR round(v_q, 2) <> v_q THEN
      RAISE EXCEPTION 'A line is listed twice, or a quantity is negative or has more than 2 decimals' USING ERRCODE = '22023', HINT = 'bad_input';
    END IF;
    v_seen := v_seen || v_line;
    SELECT li.* INTO v_li FROM public.expense_line_items li WHERE li.id = v_line AND li.expense_id = p_expense_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'A line doesn''t belong to this expense' USING ERRCODE = '22023', HINT = 'bad_line';
    END IF;
    IF v_li.shared_by_all THEN
      RAISE EXCEPTION 'This item is shared by everyone; it is not claimed by hand' USING ERRCODE = '42501', HINT = 'table_item';
    END IF;
    SELECT cl.* INTO v_my FROM public.expense_item_claims cl WHERE cl.line_item_id = v_line AND cl.user_id = v_uid;
    IF FOUND THEN
      IF round(v_q * 100) = round(v_my.quantity_claimed * 100) THEN
        CONTINUE;   -- nothing to change on this line
      END IF;
      IF v_my.source = 'shared' OR abs(v_my.quantity_claimed - round(v_my.quantity_claimed)) >= 0.005 THEN
        RAISE EXCEPTION 'Your part of this item is a shared or fractional share; change it with the share picker' USING ERRCODE = '42501', HINT = 'fixed_share';
      END IF;
    ELSIF v_q = 0 THEN
      CONTINUE;
    END IF;
    SELECT coalesce(sum(cl.quantity_claimed), 0), coalesce(sum(round(cl.amount_owed * v_pw)), 0)::bigint INTO v_others_q, v_others_minor
    FROM public.expense_item_claims cl WHERE cl.line_item_id = v_line AND cl.user_id <> v_uid;
    IF v_q > v_li.quantity - v_others_q + 0.011 THEN
      RAISE EXCEPTION 'There is not that much of this item left to claim' USING ERRCODE = 'P0001', HINT = 'overclaimed';
    END IF;
    IF v_q = 0 THEN
      DELETE FROM public.expense_item_claims WHERE line_item_id = v_line AND user_id = v_uid;
      v_rows := v_rows + 1;
      CONTINUE;
    END IF;
    v_total_minor := round(v_li.total_amount * v_pw)::bigint;
    IF v_li.quantity - v_others_q - v_q < 0.001 THEN
      v_amt_minor := greatest(0, v_total_minor - v_others_minor);   -- takes the last of the line: exactly what the others left
    ELSE
      v_amt_minor := round(v_total_minor::numeric / v_li.quantity * v_q)::bigint;
    END IF;
    IF v_my.id IS NOT NULL THEN
      UPDATE public.expense_item_claims SET quantity_claimed = v_q, amount_owed = v_amt_minor::numeric / v_pw WHERE id = v_my.id;
    ELSE
      INSERT INTO public.expense_item_claims (line_item_id, user_id, expense_id, quantity_claimed, amount_owed, source, created_by)
      VALUES (v_line, v_uid, p_expense_id, v_q, v_amt_minor::numeric / v_pw, 'self', v_uid);
    END IF;
    v_rows := v_rows + 1;
  END LOOP;

  -- leftovers were stripped: rebuild them the way they were shared (this also re-splits table items and refreshes the status)
  IF v_has_leftover AND v_exp.leftover_mode IS NOT NULL THEN
    PERFORM public._receipt_after_tagged_change(p_expense_id);
  END IF;
  v_status := public._receipt_refresh_status(p_expense_id);

  INSERT INTO public.activity_feed (trip_id, actor, verb, entity, metadata)
  VALUES (v_exp.trip_id, v_uid, 'receipt_claims_set', jsonb_build_object('type', 'expense', 'id', p_expense_id, 'label', v_exp.description),
          jsonb_build_object('self', true, 'rows', v_rows, 'lines', jsonb_array_length(p_lines)));

  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'line_item_id', l.line_item_id, 'shared_by_all', li.shared_by_all,
           'total', round(l.total_minor::numeric / v_pw, v_digits), 'quantity', li.quantity,
           'claimed_total', round(l.claimed_minor::numeric / v_pw, v_digits), 'unclaimed', round(l.remaining_minor::numeric / v_pw, v_digits),
           'people', (SELECT coalesce(jsonb_agg(jsonb_build_object(
                         'user_id', cl.user_id, 'quantity', cl.quantity_claimed, 'amount', cl.amount_owed, 'source', cl.source,
                         'leftover_quantity', cl.leftover_quantity, 'leftover_amount', cl.leftover_amount) ORDER BY cl.user_id), '[]'::jsonb)
                      FROM public.expense_item_claims cl WHERE cl.line_item_id = l.line_item_id)
         ) ORDER BY l.line_number, l.line_item_id), '[]'::jsonb)
    INTO v_lines
  FROM public._receipt_lines(p_expense_id, true) l JOIN public.expense_line_items li ON li.id = l.line_item_id
  WHERE l.line_item_id = ANY (v_seen);
  SELECT coalesce(jsonb_agg(jsonb_build_object('line_item_id', l.line_item_id, 'unclaimed', round(l.remaining_minor::numeric / v_pw, v_digits)) ORDER BY l.line_number, l.line_item_id), '[]'::jsonb),
         coalesce(sum(l.remaining_minor), 0)
    INTO v_unclaimed_lines, v_unclaimed_minor
  FROM public._receipt_lines(p_expense_id, true) l WHERE l.remaining_minor > 0;

  RETURN jsonb_build_object('expense_id', p_expense_id, 'currency', v_exp.currency, 'status', v_status, 'lines', v_lines,
                            'unclaimed_total', round(v_unclaimed_minor::numeric / v_pw, v_digits), 'unclaimed_lines', v_unclaimed_lines, 'rows_written', v_rows);
END
$function$;

-- set_my_travel(p_trip_id uuid, p_legs jsonb, p_known_ids uuid[]) secdef=true anon=false auth=true cfg=search_path=public, pg_temp acl={postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.set_my_travel(p_trip_id uuid, p_legs jsonb, p_known_ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid     uuid := auth.uid();
  v_anchor  date;
  v_first   text;
  v_allowed constant text[] := ARRAY['id', 'direction', 'leg', 'title', 'date', 'time', 'flight_ref', 'airport_code', 'set_off_date', 'set_off_time', 'home_date', 'home_time'];
  v_n       integer;
  v_i       integer;
  v_item    jsonb;
  v_key     text;
  v_norm    jsonb := '[]'::jsonb;
  v_ids     uuid[] := '{}';
  v_own     uuid[];
  v_cnt     integer[] := ARRAY[0, 0, 0, 0];   -- arrival main, arrival extra, departure main, departure extra
  v_idtxt   text;
  v_id      uuid;
  v_dir     text;
  v_leg     text;
  v_title   text;
  v_date    date;
  v_time    text;
  v_flight  text;
  v_air     text;
  v_so_d    text;
  v_so_t    text;
  v_h_d     text;
  v_h_t     text;
  v_d2      date;
  v_meta    jsonb;
  v_cat     public.timeline_event_category;
  v_ttl     text;
  v_row     jsonb;
  v_out     jsonb := '[]'::jsonb;
  v_newid   uuid;
  v_cnt_upd integer;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501', HINT = 'not_authenticated';
  END IF;

  -- Caller: coming on THIS trip (same rule as isOut in trip-chat/context.ts and suggest_option).
  IF p_trip_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.trip_participants tp
     WHERE tp.trip_id = p_trip_id AND tp.user_id = v_uid AND tp.active IS DISTINCT FROM false
       AND COALESCE(tp.confirmation_status::text, '') NOT IN ('declined', 'cancelled')
  ) THEN
    RAISE EXCEPTION 'Only people who are coming on this trip can add travel.' USING ERRCODE = '42501', HINT = 'not_participant';
  END IF;

  SELECT COALESCE(t.start_date, t.end_date, (now() AT TIME ZONE 'UTC')::date) INTO v_anchor FROM public.trips t WHERE t.id = p_trip_id;
  IF v_anchor IS NULL THEN v_anchor := (now() AT TIME ZONE 'UTC')::date; END IF;

  -- Shape: nothing is read or written for bad input.
  IF p_legs IS NULL OR jsonb_typeof(p_legs) <> 'array' OR jsonb_array_length(p_legs) > 8 THEN
    RAISE EXCEPTION 'Those travel details don''t look right. Check them and try again.' USING ERRCODE = '22023', HINT = 'bad_legs';
  END IF;
  v_n := jsonb_array_length(p_legs);

  FOR v_i IN 0 .. v_n - 1 LOOP
    v_item := p_legs -> v_i;
    IF jsonb_typeof(v_item) <> 'object' THEN
      RAISE EXCEPTION 'Those travel details don''t look right. Check them and try again.' USING ERRCODE = '22023', HINT = 'bad_legs';
    END IF;
    -- unknown keys and non-text values are rejected (never silently dropped); every field is a string or null
    FOR v_key IN SELECT jsonb_object_keys(v_item) LOOP
      IF v_key <> ALL (v_allowed) OR jsonb_typeof(v_item -> v_key) NOT IN ('string', 'null') THEN
        RAISE EXCEPTION 'Those travel details don''t look right. Check them and try again.' USING ERRCODE = '22023', HINT = 'bad_legs';
      END IF;
    END LOOP;

    v_dir := NULLIF(public._own_clean(v_item ->> 'direction'), '');
    v_leg := COALESCE(NULLIF(public._own_clean(v_item ->> 'leg'), ''), 'main');
    IF v_dir IS NULL OR v_dir NOT IN ('arrival', 'departure') OR v_leg NOT IN ('main', 'extra') THEN
      RAISE EXCEPTION 'Those travel details don''t look right. Check them and try again.' USING ERRCODE = '22023', HINT = 'bad_legs';
    END IF;

    v_idtxt := NULLIF(public._own_clean(v_item ->> 'id'), '');
    v_id := NULL;
    IF v_idtxt IS NOT NULL THEN
      IF v_idtxt !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        RAISE EXCEPTION 'That travel entry isn''t yours to change. Close this and try again.' USING ERRCODE = '22023', HINT = 'bad_id';
      END IF;
      v_id := v_idtxt::uuid;
      IF v_id = ANY (v_ids) THEN
        RAISE EXCEPTION 'That travel entry isn''t yours to change. Close this and try again.' USING ERRCODE = '22023', HINT = 'bad_id';
      END IF;
      v_ids := v_ids || v_id;
    END IF;

    v_title := NULLIF(public._own_clean(v_item ->> 'title'), '');
    IF v_leg = 'main' AND v_title IS NOT NULL THEN
      RAISE EXCEPTION 'Arrivals and departures don''t take a name.' USING ERRCODE = '22023', HINT = 'bad_title';
    END IF;
    IF public._own_ctrl(v_title, false) THEN
      RAISE EXCEPTION 'Extra journeys need a name of 1 to 60 characters, like Flight to Tokyo.' USING ERRCODE = '22023', HINT = 'bad_title';
    END IF;
    IF v_leg = 'extra' AND (v_title IS NULL OR char_length(v_title) > 60) THEN
      RAISE EXCEPTION 'Extra journeys need a name of 1 to 60 characters, like Flight to Tokyo.' USING ERRCODE = '22023', HINT = 'bad_title';
    END IF;

    v_date := public._own_travel_date(public._own_clean(v_item ->> 'date'));
    IF v_date IS NULL OR abs(v_date - v_anchor) > 366 THEN
      RAISE EXCEPTION 'That date looks wrong. Check the year.' USING ERRCODE = '22023', HINT = 'bad_date';
    END IF;

    v_time := NULLIF(public._own_clean(v_item ->> 'time'), '');
    IF v_time IS NOT NULL AND v_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN
      RAISE EXCEPTION 'That time doesn''t look right. Use hours and minutes, like 21:30.' USING ERRCODE = '22023', HINT = 'bad_time';
    END IF;

    v_flight := NULLIF(public._own_clean(v_item ->> 'flight_ref'), '');
    IF v_flight IS NOT NULL AND (char_length(v_flight) > 12 OR public._own_ctrl(v_flight, false)) THEN
      RAISE EXCEPTION 'The flight or train number is too long (12 characters at most).' USING ERRCODE = '22023', HINT = 'bad_ref';
    END IF;

    v_air := upper(NULLIF(public._own_clean(v_item ->> 'airport_code'), ''));
    IF v_air IS NOT NULL AND (v_air !~ '^[A-Z]{3}$' OR public._own_ctrl(v_air, false)) THEN
      RAISE EXCEPTION 'The airport code should be three letters, like LHR.' USING ERRCODE = '22023', HINT = 'bad_airport';
    END IF;

    -- the "other end" belongs to the MAIN leg of its own direction only
    v_so_d := NULLIF(public._own_clean(v_item ->> 'set_off_date'), '');
    v_so_t := NULLIF(public._own_clean(v_item ->> 'set_off_time'), '');
    v_h_d := NULLIF(public._own_clean(v_item ->> 'home_date'), '');
    v_h_t := NULLIF(public._own_clean(v_item ->> 'home_time'), '');
    IF (v_so_d IS NOT NULL OR v_so_t IS NOT NULL) AND NOT (v_dir = 'arrival' AND v_leg = 'main') THEN
      RAISE EXCEPTION 'Those travel details don''t look right. Check them and try again.' USING ERRCODE = '22023', HINT = 'bad_legs';
    END IF;
    IF (v_h_d IS NOT NULL OR v_h_t IS NOT NULL) AND NOT (v_dir = 'departure' AND v_leg = 'main') THEN
      RAISE EXCEPTION 'Those travel details don''t look right. Check them and try again.' USING ERRCODE = '22023', HINT = 'bad_legs';
    END IF;
    IF v_so_d IS NOT NULL OR v_so_t IS NOT NULL THEN
      v_d2 := public._own_travel_date(v_so_d);
      IF v_d2 IS NULL OR v_date - v_d2 NOT BETWEEN 0 AND 3 THEN
        RAISE EXCEPTION 'Setting off must be on or up to 3 days before arriving.' USING ERRCODE = '22023', HINT = 'bad_set_off';
      END IF;
      IF v_so_t IS NOT NULL AND v_so_t !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN
        RAISE EXCEPTION 'That time doesn''t look right. Use hours and minutes, like 21:30.' USING ERRCODE = '22023', HINT = 'bad_time';
      END IF;
    END IF;
    IF v_h_d IS NOT NULL OR v_h_t IS NOT NULL THEN
      v_d2 := public._own_travel_date(v_h_d);
      IF v_d2 IS NULL OR v_d2 - v_date NOT BETWEEN 0 AND 3 THEN
        RAISE EXCEPTION 'Getting home must be on or up to 3 days after leaving.' USING ERRCODE = '22023', HINT = 'bad_home';
      END IF;
      IF v_h_t IS NOT NULL AND v_h_t !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN
        RAISE EXCEPTION 'That time doesn''t look right. Use hours and minutes, like 21:30.' USING ERRCODE = '22023', HINT = 'bad_time';
      END IF;
    END IF;

    v_cnt[(CASE WHEN v_dir = 'arrival' THEN 1 ELSE 3 END) + (CASE WHEN v_leg = 'main' THEN 0 ELSE 1 END)] := v_cnt[(CASE WHEN v_dir = 'arrival' THEN 1 ELSE 3 END) + (CASE WHEN v_leg = 'main' THEN 0 ELSE 1 END)] + 1;

    v_norm := v_norm || jsonb_build_array(jsonb_build_object(
      'id', v_id, 'direction', v_dir, 'leg', v_leg, 'title', v_title, 'date', v_date, 'time', v_time, 'flight_ref', v_flight, 'airport_code', v_air,
      'set_off_date', v_so_d, 'set_off_time', v_so_t, 'home_date', v_h_d, 'home_time', v_h_t));
  END LOOP;

  IF v_cnt[1] > 1 OR v_cnt[3] > 1 OR v_cnt[2] > 3 OR v_cnt[4] > 3 THEN
    RAISE EXCEPTION 'You can have one arrival, one departure and up to 3 extra journeys each way.' USING ERRCODE = '22023', HINT = 'too_many';
  END IF;

  -- One lock per person and trip: a double tap cannot create duplicates.
  PERFORM pg_advisory_xact_lock(hashtextextended('set_my_travel:' || p_trip_id::text || ':' || v_uid::text, 0));

  SELECT COALESCE(array_agg(e.id), '{}') INTO v_own FROM public.trip_timeline_events e
   WHERE e.trip_id = p_trip_id AND public._own_is_travel(e.metadata) AND e.source_option_id IS NULL AND e.participant_ids = ARRAY[v_uid];
  -- stale guard: every own row that exists now must be one the client had loaded; otherwise a form built from an incomplete set would silently delete it. Ids known but gone are ignored.
  IF EXISTS (SELECT 1 FROM unnest(v_own) x WHERE NOT (x = ANY (COALESCE(p_known_ids, '{}')))) THEN
    RAISE EXCEPTION 'Your travel has changed since you opened this. Close it, open it again and check.' USING ERRCODE = '55000', HINT = 'stale';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(v_ids) x WHERE NOT (x = ANY (v_own))) THEN
    RAISE EXCEPTION 'That travel entry isn''t yours to change. Close this and try again.' USING ERRCODE = '22023', HINT = 'bad_id';
  END IF;

  SELECT COALESCE(NULLIF(btrim(u.first_name), ''), NULLIF(split_part(btrim(COALESCE(u.full_name, '')), ' ', 1), '')) INTO v_first FROM public.users u WHERE u.id = v_uid;
  v_first := COALESCE(v_first, 'Someone');

  -- Replace the whole set: delete the caller's own rows that are not listed, update the listed ones, insert the rest.
  DELETE FROM public.trip_timeline_events e
   WHERE e.trip_id = p_trip_id AND public._own_is_travel(e.metadata) AND e.source_option_id IS NULL AND e.participant_ids = ARRAY[v_uid] AND e.id <> ALL (v_ids);

  FOR v_row IN SELECT x FROM jsonb_array_elements(v_norm) AS x LOOP
    v_ttl := CASE WHEN v_row ->> 'leg' = 'extra' THEN v_row ->> 'title'
                  WHEN v_row ->> 'direction' = 'arrival' THEN v_first || ' arrives' ELSE v_first || ' departs' END;
    v_cat := (CASE WHEN v_row ->> 'flight_ref' IS NOT NULL THEN 'flight' WHEN v_row ->> 'leg' = 'main' THEN 'transfer' ELSE 'transport' END)::public.timeline_event_category;
    v_meta := jsonb_strip_nulls(jsonb_build_object(
      'travel_details', true, 'direction', v_row ->> 'direction', 'leg', v_row ->> 'leg', 'flight_ref', v_row -> 'flight_ref', 'airport_code', v_row -> 'airport_code',
      'set_off_date', v_row -> 'set_off_date', 'set_off_time', v_row -> 'set_off_time', 'home_date', v_row -> 'home_date', 'home_time', v_row -> 'home_time'));
    IF v_row ->> 'id' IS NOT NULL THEN
      UPDATE public.trip_timeline_events e
         SET title = v_ttl, category = v_cat, event_date = (v_row ->> 'date')::date, start_time = (v_row ->> 'time')::time, end_time = NULL,
             all_day = (v_row ->> 'time') IS NULL, participant_ids = ARRAY[v_uid], metadata = v_meta, updated_at = now()
       WHERE e.id = (v_row ->> 'id')::uuid AND e.trip_id = p_trip_id AND public._own_is_travel(e.metadata) AND e.source_option_id IS NULL AND e.participant_ids = ARRAY[v_uid]
      RETURNING e.id INTO v_newid;
      GET DIAGNOSTICS v_cnt_upd = ROW_COUNT;
      IF v_cnt_upd <> 1 THEN
        RAISE EXCEPTION 'That travel entry isn''t yours to change. Close this and try again.' USING ERRCODE = '22023', HINT = 'bad_id';
      END IF;
    ELSE
      INSERT INTO public.trip_timeline_events (trip_id, event_date, start_time, end_time, all_day, title, category, participant_ids, metadata, created_by)
      VALUES (p_trip_id, (v_row ->> 'date')::date, (v_row ->> 'time')::time, NULL, (v_row ->> 'time') IS NULL, v_ttl, v_cat, ARRAY[v_uid], v_meta, v_uid)
      RETURNING id INTO v_newid;
    END IF;
    v_out := v_out || jsonb_build_array(jsonb_build_object('id', v_newid, 'direction', v_row ->> 'direction', 'leg', v_row ->> 'leg'));
  END LOOP;

  RETURN jsonb_build_object('legs', v_out);
END
$function$;

-- set_receipt_claims(p_expense_id uuid, p_claims jsonb) secdef=true anon=false auth=true cfg=search_path=public, pg_temp acl={postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.set_receipt_claims(p_expense_id uuid, p_claims jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_exp public.expenses;
  v_tagged uuid[];
  v_item jsonb;
  v_line uuid;
  v_seen uuid[] := ARRAY[]::uuid[];
  v_users uuid[];
  v_all boolean;
  v_bad integer;
  v_li public.expense_line_items;
  v_pw numeric;
  v_exp_digits integer;
  v_qs bigint[];
  v_as bigint[];
  v_k integer;
  i integer;
  v_rows integer := 0;
  v_assigned integer := 0;
  v_unassigned integer := 0;
  v_status text;
  v_lines jsonb;
  v_unclaimed_lines jsonb;
  v_unclaimed numeric;
  v_unclaimed_minor bigint;
  v_is_manager boolean;
  v_existing uuid[];
  v_equal boolean;
  v_prev_cb jsonb;
BEGIN
  v_exp := public._receipt_begin(p_expense_id, false);
  v_is_manager := v_exp.paid_by = v_uid OR public._settlement_can_manage(v_exp.trip_id, v_uid);
  v_tagged := public._receipt_tagged(p_expense_id);
  v_pw := power(10::numeric, public.currency_exponent(v_exp.currency));
  v_exp_digits := public.currency_exponent(v_exp.currency);

  IF p_claims IS NULL OR jsonb_typeof(p_claims) <> 'array' THEN
    RAISE EXCEPTION 'Claims must be a list' USING ERRCODE = '22023', HINT = 'bad_input';
  END IF;
  IF jsonb_array_length(p_claims) > 500 THEN
    RAISE EXCEPTION 'Too many lines in one request' USING ERRCODE = '22023', HINT = 'bad_input';
  END IF;

  FOR v_item IN SELECT e.value FROM jsonb_array_elements(p_claims) AS e(value) LOOP
    IF jsonb_typeof(v_item) <> 'object' OR NOT (v_item ? 'line_item_id') THEN
      RAISE EXCEPTION 'Each entry needs a line_item_id' USING ERRCODE = '22023', HINT = 'bad_input';
    END IF;
    BEGIN
      v_line := (v_item ->> 'line_item_id')::uuid;
    EXCEPTION WHEN invalid_text_representation THEN
      RAISE EXCEPTION 'A line id is not valid' USING ERRCODE = '22023', HINT = 'bad_input';
    END;
    IF v_line IS NULL OR v_line = ANY (v_seen) THEN
      RAISE EXCEPTION 'A line is listed twice or missing' USING ERRCODE = '22023', HINT = 'bad_input';
    END IF;
    v_seen := v_seen || v_line;

    SELECT li.* INTO v_li FROM public.expense_line_items li
    WHERE li.id = v_line AND li.expense_id = p_expense_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'A line doesn''t belong to this expense' USING ERRCODE = '22023', HINT = 'bad_line';
    END IF;

    IF v_item -> 'shared_by_all' IS NOT NULL AND jsonb_typeof(v_item -> 'shared_by_all') NOT IN ('boolean', 'null') THEN
      RAISE EXCEPTION 'shared_by_all must be true or false' USING ERRCODE = '22023', HINT = 'bad_input';
    END IF;
    v_all := coalesce((v_item -> 'shared_by_all') = 'true'::jsonb, false);

    IF v_all AND NOT v_is_manager THEN
      RAISE EXCEPTION 'Only the person who paid, or a trip organizer, can share a line between everyone'
        USING ERRCODE = '42501', HINT = 'forbidden';
    END IF;

    IF v_all THEN
      v_users := v_tagged;
      IF coalesce(cardinality(v_users), 0) = 0 THEN
        RAISE EXCEPTION 'Nobody is tagged on this receipt' USING ERRCODE = '22023', HINT = 'not_tagged';
      END IF;
    ELSIF jsonb_typeof(v_item -> 'user_ids') = 'array' THEN
      BEGIN
        SELECT coalesce(array_agg(DISTINCT x::uuid ORDER BY x::uuid), ARRAY[]::uuid[]) INTO v_users
        FROM jsonb_array_elements_text(v_item -> 'user_ids') AS t(x);
      EXCEPTION WHEN invalid_text_representation THEN
        RAISE EXCEPTION 'A person id is not valid' USING ERRCODE = '22023', HINT = 'bad_input';
      END;
      SELECT count(*) INTO v_bad FROM unnest(v_users) AS u(id) WHERE NOT (u.id = ANY (v_tagged));
      IF v_bad > 0 THEN
        RAISE EXCEPTION '% % on this receipt', v_bad, CASE WHEN v_bad = 1 THEN 'person isn''t' ELSE 'people aren''t' END
          USING ERRCODE = '22023', HINT = 'not_tagged';
      END IF;
    ELSE
      RAISE EXCEPTION 'Each entry needs user_ids (a list) or shared_by_all' USING ERRCODE = '22023', HINT = 'bad_input';
    END IF;

    IF NOT v_is_manager THEN
      -- A tagged person who is neither the payer nor a manager may only TOGGLE THEMSELVES on a line:
      --   add myself:        new people = old sharers + me (or unchanged when I am already on it);
      --   take myself off:   new people = old sharers - me (I must be on it; empty only when I was the sole claimer).
      -- Never anyone else, never shared_by_all, never a line where someone else holds a row that is not an exact equal split of the
      -- line (a direct "2 of 3 beers" or a legacy 0.33 share): re-splitting would rewrite their amount.
      IF v_li.shared_by_all THEN
        RAISE EXCEPTION 'This item is shared by everyone; only the person who paid or an organizer can change it'
          USING ERRCODE = '42501', HINT = 'forbidden';
      END IF;
      SELECT coalesce(array_agg(DISTINCT cl.user_id ORDER BY cl.user_id), ARRAY[]::uuid[]) INTO v_existing
      FROM public.expense_item_claims cl WHERE cl.line_item_id = v_line AND cl.quantity_claimed - cl.leftover_quantity > 0;
      IF NOT (
        (v_users <@ (v_existing || v_uid) AND (v_existing || v_uid) <@ v_users)
        OR (v_uid = ANY (v_existing) AND NOT (v_uid = ANY (v_users))
            AND v_users <@ v_existing AND ARRAY(SELECT x FROM unnest(v_existing) AS x WHERE x <> v_uid) <@ v_users)
      ) THEN
        RAISE EXCEPTION 'You can add yourself to an item or take yourself off it; only the person who paid or an organizer can change who else is on it'
          USING ERRCODE = '42501', HINT = 'forbidden';
      END IF;
      IF EXISTS (SELECT 1 FROM unnest(v_existing) AS x WHERE x <> v_uid) THEN
        v_k := cardinality(v_existing);
        SELECT count(*) = v_k
               AND coalesce(array_agg(round((cl.quantity_claimed - cl.leftover_quantity) * 100)::bigint ORDER BY cl.user_id), ARRAY[]::bigint[])
                   = public._receipt_even_split(round(v_li.quantity * 100)::bigint, v_k)
               AND coalesce(array_agg(round((cl.amount_owed - cl.leftover_amount) * v_pw)::bigint ORDER BY cl.user_id), ARRAY[]::bigint[])
                   = public._receipt_even_split(round(v_li.total_amount * v_pw)::bigint, v_k)
          INTO v_equal
        FROM public.expense_item_claims cl WHERE cl.line_item_id = v_line AND cl.quantity_claimed - cl.leftover_quantity > 0;
        IF NOT coalesce(v_equal, false) THEN
          RAISE EXCEPTION 'Someone has claimed part of this item on their own (for example 2 of 3). Ask the person who paid or an organizer to change it'
            USING ERRCODE = '42501', HINT = 'forbidden';
        END IF;
      END IF;
    END IF;

    -- Who recorded each person's current row (kept for people who stay on the line, so re-splitting never turns somebody's own
    -- claim into "put down by <someone else>"; a legacy row without a recorder counts as the person's own).
    SELECT coalesce(jsonb_object_agg(x.user_id::text, to_jsonb(coalesce(x.cb, x.user_id))), '{}'::jsonb) INTO v_prev_cb
    FROM (SELECT DISTINCT ON (cl.user_id) cl.user_id, cl.created_by AS cb
          FROM public.expense_item_claims cl WHERE cl.line_item_id = v_line AND cl.quantity_claimed - cl.leftover_quantity > 0
          ORDER BY cl.user_id, cl.claimed_at, cl.id) x;

    -- Replace every claim on this line (own, direct multi-unit rows, legacy fractions; the leftover parts inside them go too), then write the
    -- new split. The caller re-runs share_receipt_leftovers 'same' afterwards if leftovers had been shared.
    DELETE FROM public.expense_item_claims WHERE line_item_id = v_line;
    IF v_is_manager AND v_li.shared_by_all IS DISTINCT FROM v_all THEN
      UPDATE public.expense_line_items SET shared_by_all = v_all WHERE id = v_line;
    END IF;

    v_k := coalesce(cardinality(v_users), 0);
    IF v_k = 0 THEN
      v_unassigned := v_unassigned + 1;
      CONTINUE;
    END IF;
    v_assigned := v_assigned + 1;
    IF v_k > round(v_li.quantity * 100) THEN
      RAISE EXCEPTION 'This item is too small to share between that many people' USING ERRCODE = '22023', HINT = 'too_many_sharers';
    END IF;
    v_qs := public._receipt_even_split(round(v_li.quantity * 100)::bigint, v_k);
    v_as := public._receipt_even_split(round(v_li.total_amount * v_pw)::bigint, v_k);
    FOR i IN 1..v_k LOOP
      INSERT INTO public.expense_item_claims
        (line_item_id, user_id, expense_id, quantity_claimed, amount_owed, source, created_by)
      VALUES (
        v_line, v_users[i], p_expense_id,
        v_qs[i]::numeric / 100,
        v_as[i]::numeric / v_pw,
        CASE WHEN v_users[i] = v_uid THEN (CASE WHEN v_is_manager OR v_k = 1 THEN 'self' ELSE 'shared' END)
             WHEN v_k = 1 THEN 'on_behalf' ELSE 'shared' END,
        CASE WHEN v_prev_cb ? v_users[i]::text THEN (v_prev_cb ->> v_users[i]::text)::uuid ELSE v_uid END
      );
      v_rows := v_rows + 1;
    END LOOP;
  END LOOP;

  INSERT INTO public.activity_feed (trip_id, actor, verb, entity, metadata)
  VALUES (
    v_exp.trip_id, v_uid, 'receipt_claims_set',
    jsonb_build_object('type', 'expense', 'id', p_expense_id, 'label', v_exp.description),
    jsonb_build_object('lines_assigned', v_assigned, 'lines_unassigned', v_unassigned, 'rows', v_rows)
  );

  -- LAST WRITE: the dust-tolerant status, after the live exact-comparison trigger has fired for every row above.
  v_status := public._receipt_refresh_status(p_expense_id);

  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'line_item_id', l.line_item_id,
           'shared_by_all', li.shared_by_all,
           'total', round(l.total_minor::numeric / v_pw, v_exp_digits),
           'quantity', li.quantity,
           'claimed_total', round(l.claimed_minor::numeric / v_pw, v_exp_digits),
           'unclaimed', round(l.remaining_minor::numeric / v_pw, v_exp_digits),
           'people', (SELECT coalesce(jsonb_agg(jsonb_build_object(
                         'user_id', cl.user_id, 'quantity', cl.quantity_claimed,
                         'amount', cl.amount_owed, 'source', cl.source,
                         'leftover_quantity', cl.leftover_quantity, 'leftover_amount', cl.leftover_amount) ORDER BY cl.user_id), '[]'::jsonb)
                      FROM public.expense_item_claims cl WHERE cl.line_item_id = l.line_item_id)
         ) ORDER BY l.line_number, l.line_item_id), '[]'::jsonb)
    INTO v_lines
  FROM public._receipt_lines(p_expense_id, true) l
  JOIN public.expense_line_items li ON li.id = l.line_item_id
  WHERE l.line_item_id = ANY (v_seen);

  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'line_item_id', l.line_item_id,
           'unclaimed', round(l.remaining_minor::numeric / v_pw, v_exp_digits)
         ) ORDER BY l.line_number, l.line_item_id), '[]'::jsonb),
         coalesce(sum(l.remaining_minor), 0)
    INTO v_unclaimed_lines, v_unclaimed_minor
  FROM public._receipt_lines(p_expense_id, true) l
  WHERE l.remaining_minor > 0;
  v_unclaimed := round(v_unclaimed_minor::numeric / v_pw, v_exp_digits);

  RETURN jsonb_build_object(
    'expense_id', p_expense_id,
    'currency', v_exp.currency,
    'status', v_status,
    'lines', v_lines,
    'unclaimed_total', v_unclaimed,
    'unclaimed_lines', v_unclaimed_lines,
    'rows_written', v_rows
  );
END
$function$;

-- set_trip_chat_settings(p_trip_id uuid, p_chat text, p_actions text) secdef=true anon=false auth=true cfg=search_path=public, pg_temp acl={postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.set_trip_chat_settings(p_trip_id uuid, p_chat text, p_actions text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_admin boolean;
  v_cur_chat text; v_cur_actions text; v_chat text; v_actions text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501', HINT = 'auth';
  END IF;
  v_admin := public._chat_is_site_admin(v_uid);
  IF p_trip_id IS NULL OR NOT (v_admin OR EXISTS (SELECT 1 FROM public.trip_participants o WHERE o.trip_id = p_trip_id AND o.user_id = v_uid AND o.role::text = 'organizer' AND o.active)) THEN
    RAISE EXCEPTION 'Only a trip organiser or a site admin can change the assistant settings' USING ERRCODE = '42501', HINT = 'forbidden';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.trips t WHERE t.id = p_trip_id) THEN
    RAISE EXCEPTION 'Trip not found' USING ERRCODE = 'P0002', HINT = 'not_found';
  END IF;
  IF p_chat IS NOT NULL AND p_chat NOT IN ('inherit', 'off') THEN
    RAISE EXCEPTION 'chat must be inherit or off' USING ERRCODE = '22023', HINT = 'invalid';
  END IF;
  IF p_actions IS NOT NULL AND p_actions NOT IN ('inherit', 'off', 'on') THEN
    RAISE EXCEPTION 'actions must be inherit, off or on' USING ERRCODE = '22023', HINT = 'invalid';
  END IF;
  SELECT c.chat, c.actions INTO v_cur_chat, v_cur_actions FROM public.trip_chat_settings c WHERE c.trip_id = p_trip_id FOR UPDATE;
  v_cur_chat := coalesce(v_cur_chat, 'inherit'); v_cur_actions := coalesce(v_cur_actions, 'inherit');
  v_chat := coalesce(p_chat, v_cur_chat); v_actions := coalesce(p_actions, v_cur_actions);
  IF v_actions = 'on' AND v_cur_actions <> 'on' AND NOT v_admin THEN
    RAISE EXCEPTION 'Only a site admin can force the assistant''s actions on' USING ERRCODE = '42501', HINT = 'admin_only';
  END IF;
  INSERT INTO public.trip_chat_settings (trip_id, chat, actions, updated_by, updated_at) VALUES (p_trip_id, v_chat, v_actions, v_uid, now())
    ON CONFLICT (trip_id) DO UPDATE SET chat = EXCLUDED.chat, actions = EXCLUDED.actions, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  RETURN public._chat_availability_json(p_trip_id, v_uid);
END
$function$;

-- settlement_assert_can_manage(p_trip_id uuid, p_uid uuid) secdef=true anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.settlement_assert_can_manage(p_trip_id uuid, p_uid uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF p_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;
  IF NOT (
    EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_uid AND u.role = 'admin')
    OR EXISTS (
      SELECT 1 FROM public.trip_participants o
      WHERE o.trip_id = p_trip_id AND o.user_id = p_uid
        AND o.role = 'organizer'::public.participant_role AND o.active
    )
    OR EXISTS (SELECT 1 FROM public.trips t WHERE t.id = p_trip_id AND t.created_by = p_uid)
  ) THEN
    RAISE EXCEPTION 'Only trip organizers, the trip creator and admins can manage settlements'
      USING ERRCODE = '42501';
  END IF;
END;
$function$;

-- share_receipt_leftovers(p_expense_id uuid, p_mode text, p_user_id uuid, p_preview boolean) secdef=true anon=false auth=true cfg=search_path=public, pg_temp acl={postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.share_receipt_leftovers(p_expense_id uuid, p_mode text, p_user_id uuid DEFAULT NULL::uuid, p_preview boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_exp public.expenses;
  v_mode text := lower(btrim(coalesce(p_mode, '')));
  v_target uuid := p_user_id;
  v_tagged uuid[];
  v_conf uuid[] := ARRAY[]::uuid[];
  v_pw numeric;
  v_digits integer;
  v_left bigint;
  v_people uuid[] := ARRAY[]::uuid[];
  v_amts bigint[] := ARRAY[]::bigint[];
  v_dist jsonb := '[]'::jsonb;
  v_place jsonb := '[]'::jsonb;
  v_dust_minor bigint := 0;
  v_rows integer := 0;
  v_stale integer := 0;
  v_upd integer := 0;
  v_ins integer := 0;
  v_status text;
  v_lines jsonb;
  v_people_json jsonb;
  v_even bigint;
  v_preview boolean := coalesce(p_preview, false);
  v_has_rows boolean;
BEGIN
  v_exp := public._receipt_begin(p_expense_id, true);
  v_tagged := public._receipt_tagged(p_expense_id);
  v_pw := power(10::numeric, public.currency_exponent(v_exp.currency));
  v_digits := public.currency_exponent(v_exp.currency);

  IF v_mode = 'same' THEN
    -- The mode is stored on the expense by this function (expenses.leftover_mode / leftover_user_id; clients cannot write them).
    -- activity_feed is NOT trusted: any participant can insert rows there.
    IF v_exp.leftover_mode IS NULL THEN
      RAISE EXCEPTION 'Nothing to repeat: leftovers were never shared on this receipt' USING ERRCODE = '22023', HINT = 'no_history';
    END IF;
    v_mode := v_exp.leftover_mode;
    v_target := v_exp.leftover_user_id;
  END IF;
  IF v_mode = 'default' THEN
    v_mode := 'everyone';
  END IF;
  IF v_mode NOT IN ('everyone', 'person', 'payer') THEN
    RAISE EXCEPTION 'Unknown mode: use everyone, person, payer or same' USING ERRCODE = '22023', HINT = 'bad_input';
  END IF;
  IF v_mode = 'person' THEN
    IF v_target IS NULL THEN
      RAISE EXCEPTION 'Choose who covers the leftovers' USING ERRCODE = '22023', HINT = 'bad_input';
    END IF;
    IF NOT (v_target = ANY (v_tagged)) THEN
      RAISE EXCEPTION 'That person isn''t on this receipt' USING ERRCODE = '22023', HINT = 'not_tagged';
    END IF;
  END IF;

  -- Everything below is computed from each person's OWN parts (previous leftover parts excluded), so a preview and a write agree and a
  -- re-share never doubles.
  SELECT coalesce(sum(l.remaining_minor), 0) INTO v_left FROM public._receipt_lines(p_expense_id, false) l;
  v_even := CASE WHEN coalesce(cardinality(v_tagged), 0) > 0
                 THEN greatest(0, floor(round(v_exp.amount * v_pw) / cardinality(v_tagged)))::bigint ELSE 0 END;

  IF v_left > 0 THEN
    IF v_mode = 'everyone' THEN
      v_conf := public._receipt_leftover_confirmed(p_expense_id);
      SELECT array_agg(p.user_id ORDER BY p.user_id), array_agg(p.amount_minor ORDER BY p.user_id)
        INTO v_people, v_amts
      FROM public._receipt_leftover_plan(p_expense_id, v_conf) p;
    ELSIF v_mode = 'person' THEN
      v_people := ARRAY[v_target];
      v_amts := ARRAY[v_left];
    ELSE
      v_people := ARRAY[v_exp.paid_by];
      v_amts := ARRAY[v_left];
    END IF;
    SELECT coalesce(jsonb_agg(to_jsonb(d)), '[]'::jsonb) INTO v_dist
    FROM public._receipt_leftover_distribute(p_expense_id, v_people, v_amts) d;
    SELECT coalesce(jsonb_agg(jsonb_build_object('line_item_id', pl.line_item_id, 'user_id', pl.user_id,
                                                 'amount_minor', pl.amount_minor, 'qty_h', pl.qty_h) ORDER BY pl.line_item_id, pl.user_id)
                    FILTER (WHERE pl.kind = 'row'), '[]'::jsonb),
           coalesce(sum(pl.amount_minor) FILTER (WHERE pl.kind = 'dust'), 0)
      INTO v_place, v_dust_minor
    FROM public._receipt_leftover_place(p_expense_id, v_dist) pl;
  END IF;

  -- What the screens show: per person (after merging dust into their other rows) and per line (as planned). Own parts only, so it is the
  -- same before and after the write.
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'user_id', q.uid,
           'amount', round(q.amt::numeric / v_pw, v_digits),
           'already_claimed', round(coalesce(c.m, 0) / v_pw, v_digits),
           'total_after', round((coalesce(c.m, 0) + q.amt) / v_pw, v_digits)
         ) ORDER BY q.uid), '[]'::jsonb)
    INTO v_people_json
  FROM (
    SELECT x.user_id AS uid, sum(x.amount_minor) AS amt
    FROM jsonb_to_recordset(v_place) AS x(line_item_id uuid, user_id uuid, amount_minor bigint, qty_h bigint)
    GROUP BY x.user_id
  ) q
  LEFT JOIN LATERAL (
    SELECT sum(round(cl.amount_owed * v_pw) - round(cl.leftover_amount * v_pw)) AS m FROM public.expense_item_claims cl
    WHERE cl.expense_id = p_expense_id AND cl.user_id = q.uid
  ) c ON true;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'line_item_id', l.line_item_id,
           'unclaimed', round(l.remaining_minor::numeric / v_pw, v_digits),
           'allocations', (SELECT coalesce(jsonb_agg(jsonb_build_object(
                             'user_id', x.user_id, 'amount', round(x.amount_minor::numeric / v_pw, v_digits),
                             'quantity', x.qty_h::numeric / 100) ORDER BY x.user_id), '[]'::jsonb)
                           FROM jsonb_to_recordset(v_dist) AS x(line_item_id uuid, user_id uuid, amount_minor bigint, qty_h bigint)
                           WHERE x.line_item_id = l.line_item_id)
         ) ORDER BY l.line_number, l.line_item_id), '[]'::jsonb)
    INTO v_lines
  FROM public._receipt_lines(p_expense_id, false) l
  WHERE l.remaining_minor > 0;

  IF NOT v_preview THEN
    -- (i) take the previous leftover parts out of their rows (a row with nothing of the person's own is deleted) ...
    v_stale := public._receipt_strip_leftovers(p_expense_id);
    IF jsonb_array_length(v_place) > 0 THEN
      -- (iii) ... then add each share to the person's row on the line, or create the row. v_place has ONE entry per (line, person), so the
      -- unique key (line_item_id, user_id) is never at risk; every INSERT carries quantity_claimed > 0 (see _receipt_leftover_place).
      UPDATE public.expense_item_claims c
         SET quantity_claimed = c.quantity_claimed + x.qty_h::numeric / 100,
             amount_owed = c.amount_owed + x.amount_minor::numeric / v_pw,
             leftover_quantity = c.leftover_quantity + x.qty_h::numeric / 100,
             leftover_amount = c.leftover_amount + x.amount_minor::numeric / v_pw
        FROM jsonb_to_recordset(v_place) AS x(line_item_id uuid, user_id uuid, amount_minor bigint, qty_h bigint)
       WHERE c.line_item_id = x.line_item_id AND c.user_id = x.user_id;
      GET DIAGNOSTICS v_upd = ROW_COUNT;
      INSERT INTO public.expense_item_claims
        (line_item_id, user_id, expense_id, quantity_claimed, amount_owed, source, created_by, leftover_quantity, leftover_amount)
      SELECT x.line_item_id, x.user_id, p_expense_id, x.qty_h::numeric / 100, x.amount_minor::numeric / v_pw, 'leftover', v_uid,
             x.qty_h::numeric / 100, x.amount_minor::numeric / v_pw
      FROM jsonb_to_recordset(v_place) AS x(line_item_id uuid, user_id uuid, amount_minor bigint, qty_h bigint)
      WHERE NOT EXISTS (SELECT 1 FROM public.expense_item_claims c WHERE c.line_item_id = x.line_item_id AND c.user_id = x.user_id);
      GET DIAGNOSTICS v_ins = ROW_COUNT;
      v_rows := v_upd + v_ins;
    END IF;

    -- Remember how the leftovers were shared (read by mode 'same'); cleared when no leftover part remains on the receipt.
    SELECT EXISTS (SELECT 1 FROM public.expense_item_claims
                   WHERE expense_id = p_expense_id AND (leftover_quantity > 0 OR leftover_amount > 0)) INTO v_has_rows;
    UPDATE public.expenses
       SET leftover_mode = CASE WHEN v_has_rows THEN v_mode ELSE NULL END,
           leftover_user_id = CASE WHEN v_has_rows AND v_mode = 'person' THEN v_target ELSE NULL END
     WHERE id = p_expense_id
       AND (leftover_mode IS DISTINCT FROM CASE WHEN v_has_rows THEN v_mode ELSE NULL END
            OR leftover_user_id IS DISTINCT FROM CASE WHEN v_has_rows AND v_mode = 'person' THEN v_target ELSE NULL END);

    IF v_left > 0 OR v_stale > 0 THEN
      INSERT INTO public.activity_feed (trip_id, actor, verb, entity, metadata)
      VALUES (
        v_exp.trip_id, v_uid, 'receipt_leftovers_shared',
        jsonb_build_object('type', 'expense', 'id', p_expense_id, 'label', v_exp.description),
        jsonb_build_object(
          'mode', v_mode,
          'user_id', CASE WHEN v_mode = 'person' THEN v_target ELSE NULL END,
          'total', round(v_left::numeric / v_pw, v_digits),
          'people', v_people_json
        )
      );
    END IF;

    -- LAST WRITE: the dust-tolerant status, after the live exact-comparison trigger has fired for every row above.
    v_status := public._receipt_refresh_status(p_expense_id);
  ELSE
    v_status := v_exp.status::text;
  END IF;

  RETURN jsonb_build_object(
    'expense_id', p_expense_id,
    'mode', v_mode,
    'preview', v_preview,
    'currency', v_exp.currency,
    'unclaimed_total', round(v_left::numeric / v_pw, v_digits),
    'allocated_total', round(coalesce((SELECT sum(x.amount_minor) FROM jsonb_to_recordset(v_place)
                              AS x(line_item_id uuid, user_id uuid, amount_minor bigint, qty_h bigint)), 0)::numeric / v_pw, v_digits),
    'kept_by_payer', round(v_dust_minor::numeric / v_pw, v_digits),
    'even_share', round(v_even::numeric / v_pw, v_digits),
    'confirmed_user_ids', to_jsonb(v_conf),
    'people', v_people_json,
    'lines', v_lines,
    'rows_written', v_rows,
    'status', v_status
  );
END
$function$;

-- shares_trip_with(p_other_user uuid) secdef=true anon=true auth=true cfg=search_path=public, pg_temp acl={=X/postgres,postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.shares_trip_with(p_other_user uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.trip_participants mine
    JOIN public.trip_participants theirs
      ON theirs.trip_id = mine.trip_id
    WHERE mine.user_id = auth.uid()
      AND theirs.user_id = p_other_user
  );
$function$;

-- suggest_option(p_section_id uuid, p_title text, p_link text, p_note text, p_idea boolean, p_trip_id uuid) secdef=true anon=false auth=true cfg=search_path=public, pg_temp acl={postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.suggest_option(p_section_id uuid, p_title text, p_link text DEFAULT NULL::text, p_note text DEFAULT NULL::text, p_idea boolean DEFAULT false, p_trip_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid       uuid := auth.uid();
  v_title     text := btrim(COALESCE(p_title, ''));
  v_link      text := NULLIF(btrim(COALESCE(p_link, '')), '');
  v_note      text := NULLIF(btrim(COALESCE(p_note, '')), '');
  v_trip_id   uuid;
  v_trip_status text;
  v_section   public.planning_sections%ROWTYPE;
  v_created   boolean := false;
  v_meta      jsonb;
  v_next      integer;
  v_option_id uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;

  -- Input checks first: nothing is read or written for bad input.
  IF char_length(v_title) < 1 OR char_length(v_title) > 120 OR v_title ~ '^[[:space:]]*$' THEN
    RAISE EXCEPTION 'Give it a short title (1 to 120 characters)' USING ERRCODE = '22023', HINT = 'bad_title';
  END IF;
  IF v_link IS NOT NULL AND (char_length(v_link) > 2000 OR v_link !~* '^https?://[^[:space:]]+$') THEN
    RAISE EXCEPTION 'That link doesn''t look right. Use the full address starting with http:// or https://, or leave it empty'
      USING ERRCODE = '22023', HINT = 'bad_link';
  END IF;
  IF v_note IS NOT NULL AND char_length(v_note) > 500 THEN
    RAISE EXCEPTION 'The note is too long (500 characters at most)' USING ERRCODE = '22023', HINT = 'bad_note';
  END IF;

  -- Resolve the trip (and the question).
  IF p_section_id IS NOT NULL THEN
    SELECT * INTO v_section FROM public.planning_sections ps WHERE ps.id = p_section_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'That question no longer exists' USING ERRCODE = '22023', HINT = 'no_question';
    END IF;
    v_trip_id := v_section.trip_id;
  ELSE
    IF NOT COALESCE(p_idea, false) OR p_trip_id IS NULL THEN
      RAISE EXCEPTION 'Pick a question to add the option to' USING ERRCODE = '22023', HINT = 'no_question';
    END IF;
    v_trip_id := p_trip_id;
  END IF;

  SELECT t.status::text INTO v_trip_status FROM public.trips t WHERE t.id = v_trip_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'That trip no longer exists' USING ERRCODE = '22023', HINT = 'no_trip';
  END IF;

  -- Caller must be an active, not-out participant of THIS trip.
  IF NOT EXISTS (
    SELECT 1 FROM public.trip_participants tp
     WHERE tp.trip_id = v_trip_id AND tp.user_id = v_uid AND tp.active
       AND COALESCE(tp.confirmation_status::text, '') NOT IN ('declined', 'cancelled')
  ) THEN
    RAISE EXCEPTION 'Only people who are coming on this trip can suggest options'
      USING ERRCODE = '42501', HINT = 'not_participant';
  END IF;

  -- One per-trip lock makes the duplicate check, the limits and order_index
  -- race-safe (also covers the Ideas bucket find-or-create).
  PERFORM pg_advisory_xact_lock(hashtextextended('suggest_option:' || v_trip_id::text, 0));

  IF v_trip_status = 'trip_completed' THEN
    RAISE EXCEPTION 'This trip is finished' USING ERRCODE = '55000', HINT = 'trip_finished';
  END IF;

  -- Ideas bucket: find or create (only reachable with no section given).
  IF p_section_id IS NULL THEN
    SELECT * INTO v_section FROM public.planning_sections ps
     WHERE ps.trip_id = v_trip_id AND ps.status <> 'completed'
       AND jsonb_typeof(ps.metadata) = 'object' AND (ps.metadata -> 'ideas_bucket') = 'true'::jsonb
     ORDER BY ps.created_at, ps.id
     LIMIT 1;
    IF NOT FOUND THEN
      INSERT INTO public.planning_sections (
        trip_id, title, description, metadata, section_type, status,
        allow_multiple_selections, order_index, voting_method, hide_votes_until_close, vote_deadline, quorum
      ) VALUES (
        v_trip_id, 'Ideas', 'Things people have suggested. Tell us which you like.',
        '{"decision_shape":"vote","ideas_bucket":true}'::jsonb, 'activities', 'in_progress',
        true, 0, 'approval', false, NULL, NULL
      )
      RETURNING * INTO v_section;
      v_created := true;
    END IF;
  END IF;

  -- The question must be open, a group choice, and not a date poll.
  IF v_section.status = 'completed' THEN
    RAISE EXCEPTION 'This question is closed' USING ERRCODE = '55000', HINT = 'question_closed';
  END IF;
  IF jsonb_typeof(v_section.metadata) = 'object' AND (v_section.metadata ->> 'decision_shape') = 'personal' THEN
    RAISE EXCEPTION 'This question is an order form, so only the organizers add to it' USING ERRCODE = '55000', HINT = 'own_choice';
  END IF;
  IF lower(btrim(v_section.title)) = 'trip dates'
     OR EXISTS (SELECT 1 FROM public.options o
                 WHERE o.section_id = v_section.id AND jsonb_typeof(o.metadata) = 'object' AND o.metadata ? 'date_range') THEN
    RAISE EXCEPTION 'Dates are set by the organizers' USING ERRCODE = '55000', HINT = 'date_poll';
  END IF;

  -- Duplicates and limits.
  IF EXISTS (SELECT 1 FROM public.options o
              WHERE o.section_id = v_section.id AND o.status <> 'cancelled' AND lower(btrim(o.title)) = lower(v_title)) THEN
    RAISE EXCEPTION 'That option is already there' USING ERRCODE = '22023', HINT = 'duplicate';
  END IF;
  IF (SELECT count(*) FROM public.options o WHERE o.section_id = v_section.id) >= 60 THEN
    RAISE EXCEPTION 'This question has plenty of options already' USING ERRCODE = '54000', HINT = 'too_many_options';
  END IF;
  IF (SELECT count(*) FROM public.options o
       WHERE o.section_id = v_section.id AND jsonb_typeof(o.metadata) = 'object' AND (o.metadata ->> 'suggested_by') = v_uid::text) >= 5 THEN
    RAISE EXCEPTION 'You have already suggested 5 options here. Withdraw one or ask an organizer' USING ERRCODE = '54000', HINT = 'rate_limit_question';
  END IF;
  IF (SELECT count(*) FROM public.options o JOIN public.planning_sections ps ON ps.id = o.section_id
       WHERE ps.trip_id = v_trip_id AND jsonb_typeof(o.metadata) = 'object' AND (o.metadata ->> 'suggested_by') = v_uid::text) >= 20 THEN
    RAISE EXCEPTION 'You have suggested a lot already. Ask an organizer to add more' USING ERRCODE = '54000', HINT = 'rate_limit_trip';
  END IF;

  SELECT COALESCE(max(o.order_index), -1) + 1 INTO v_next FROM public.options o WHERE o.section_id = v_section.id;

  v_meta := jsonb_build_object('suggested_by', v_uid, 'suggested_at', to_jsonb(now()));
  IF v_link IS NOT NULL THEN
    v_meta := v_meta || jsonb_build_object('source_url', v_link);
  END IF;

  -- Safe defaults only: no price, default status / locked / price_type.
  INSERT INTO public.options (section_id, title, description, price, currency, order_index, metadata)
  VALUES (v_section.id, v_title, v_note, NULL, NULL, v_next, v_meta)
  RETURNING id INTO v_option_id;

  INSERT INTO public.activity_feed (trip_id, actor, verb, entity, metadata)
  VALUES (
    v_trip_id, v_uid, 'option_suggested',
    jsonb_build_object('type', 'section', 'id', v_section.id, 'label', v_title),
    jsonb_build_object('option_id', v_option_id, 'question', v_section.title, 'ideas_bucket', p_section_id IS NULL)
  );

  RETURN jsonb_build_object(
    'option_id', v_option_id,
    'section_id', v_section.id,
    'trip_id', v_trip_id,
    'created_section', v_created
  );
END;
$function$;

-- supersede_payment_tokens_on_status_change() secdef=true anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.supersede_payment_tokens_on_status_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  UPDATE public.payment_confirm_tokens
     SET used_at = now(), used_action = 'superseded'
   WHERE settlement_id = NEW.id AND used_at IS NULL;
  RETURN NULL;
END $function$;

-- trip_participant_balance_minor(p_trip_id uuid, p_user_id uuid) secdef=true anon=false auth=false cfg=search_path=public, pg_temp acl={postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.trip_participant_balance_minor(p_trip_id uuid, p_user_id uuid)
 RETURNS TABLE(net_minor numeric, unconvertible_expenses integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_base text;
  v_exp int;
  v_paid numeric := 0;
  v_owed numeric := 0;
  v_sp numeric := 0;
  v_sr numeric := 0;
  v_unconv int := 0;
BEGIN
  SELECT coalesce(t.base_currency, 'GBP') INTO v_base FROM public.trips t WHERE t.id = p_trip_id;
  IF v_base IS NULL THEN
    RETURN QUERY SELECT 0::numeric, 0;
    RETURN;
  END IF;
  v_exp := public.currency_exponent(v_base);

  WITH ex AS (
    SELECT e.id, e.paid_by, e.amount,
           CASE WHEN e.currency = v_base THEN 1::numeric ELSE e.fx_rate END AS rate,
           (coalesce(e.ai_parsed, false) AND e.status IS NOT NULL
             AND EXISTS (SELECT 1 FROM public.expense_line_items li WHERE li.expense_id = e.id)) AS itemised
    FROM public.expenses e
    WHERE e.trip_id = p_trip_id
  )
  SELECT
    coalesce(sum(CASE WHEN ex.rate IS NOT NULL AND ex.paid_by = p_user_id
                      THEN round(ex.amount * ex.rate * power(10::numeric, v_exp)) END), 0),
    coalesce(sum(CASE WHEN ex.rate IS NOT NULL THEN
        CASE WHEN ex.itemised THEN
          (SELECT coalesce(sum(round(c.amount_owed * ex.rate * power(10::numeric, v_exp))), 0)
             FROM public.expense_item_claims c WHERE c.expense_id = ex.id AND c.user_id = p_user_id)
        ELSE
          (SELECT coalesce(sum(round(s.amount * ex.rate * power(10::numeric, v_exp))), 0)
             FROM public.expense_splits s WHERE s.expense_id = ex.id AND s.user_id = p_user_id)
        END END), 0),
    count(*) FILTER (WHERE ex.rate IS NULL AND (
        ex.paid_by = p_user_id
        OR EXISTS (SELECT 1 FROM public.expense_splits s WHERE s.expense_id = ex.id AND s.user_id = p_user_id)
        OR EXISTS (SELECT 1 FROM public.expense_item_claims c WHERE c.expense_id = ex.id AND c.user_id = p_user_id)))
  INTO v_paid, v_owed, v_unconv
  FROM ex;

  SELECT
    coalesce(sum(CASE WHEN st.from_user_id = p_user_id
      THEN round(st.amount * power(10::numeric, public.currency_exponent(coalesce(st.currency, v_base)))) END), 0),
    coalesce(sum(CASE WHEN st.to_user_id = p_user_id
      THEN round(st.amount * power(10::numeric, public.currency_exponent(coalesce(st.currency, v_base)))) END), 0)
  INTO v_sp, v_sr
  FROM public.settlements st
  WHERE st.trip_id = p_trip_id
    AND coalesce(st.status, 'confirmed') NOT IN ('suggested', 'marked_paid');

  -- Carryovers behave like a settlement with from/to reversed (debtor loses).
  SELECT v_sp + coalesce(sum(CASE WHEN c.to_user_id = p_user_id
                                  THEN round(c.amount * power(10::numeric, v_exp)) END), 0),
         v_sr + coalesce(sum(CASE WHEN c.from_user_id = p_user_id
                                  THEN round(c.amount * power(10::numeric, v_exp)) END), 0)
  INTO v_sp, v_sr
  FROM public.settlement_carryovers c
  WHERE c.trip_id = p_trip_id AND c.currency = v_base;

  RETURN QUERY SELECT (v_paid - v_owed + v_sp - v_sr), v_unconv;
END;
$function$;

-- unfreeze_settlements(p_trip_id uuid) secdef=true anon=false auth=true cfg=search_path=public, pg_temp acl={postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.unfreeze_settlements(p_trip_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_deleted integer := 0;
  v_was_frozen boolean;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.trips t WHERE t.id = p_trip_id) THEN
    RAISE EXCEPTION 'Trip not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.settlement_assert_can_manage(p_trip_id, v_uid);

  PERFORM pg_advisory_xact_lock(hashtextextended('settlement_freeze:' || p_trip_id::text, 0));

  SELECT t.settlement_snapshot IS NOT NULL INTO v_was_frozen FROM public.trips t WHERE t.id = p_trip_id;

  -- Same as the client did: clear the snapshot, stamp who/when.
  UPDATE public.trips
  SET settlement_snapshot = NULL,
      settlement_snapshot_at = now(),
      settlement_snapshot_by = v_uid
  WHERE id = p_trip_id;

  -- NEW: the proposals of the frozen state are stale now. Never a payment someone acted on.
  IF coalesce(v_was_frozen, false) THEN
    DELETE FROM public.settlements s WHERE s.trip_id = p_trip_id AND s.status = 'suggested';
    GET DIAGNOSTICS v_deleted = ROW_COUNT;
  END IF;

  INSERT INTO public.activity_feed (trip_id, actor, verb, entity, metadata)
  VALUES (p_trip_id, v_uid, 'unfroze_settlement', jsonb_build_object('trip_id', p_trip_id), jsonb_build_object('deleted_suggested', v_deleted));

  RETURN jsonb_build_object('unfrozen', true, 'deleted_suggested', v_deleted);
END;
$function$;

-- unmark_booked(p_option_id uuid, p_cancel_booking boolean, p_reopen_question boolean) secdef=true anon=false auth=true cfg=search_path=public, pg_temp acl={postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.unmark_booked(p_option_id uuid, p_cancel_booking boolean DEFAULT true, p_reopen_question boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid         uuid := auth.uid();
  v_section_id  uuid;
  v_trip_id     uuid;
  v_title       text;
  v_status      public.section_status;
  v_meta        jsonb;
  v_opt_title   text;
  v_cancelled   integer := 0;
  v_reopened    boolean := false;
  v_followup    text;
  v_action_id   uuid;
  v_action_removed boolean := false;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;

  SELECT o.section_id, ps.trip_id, ps.title, ps.status, ps.metadata, o.title
    INTO v_section_id, v_trip_id, v_title, v_status, v_meta, v_opt_title
    FROM public.options o JOIN public.planning_sections ps ON ps.id = o.section_id
   WHERE o.id = p_option_id
   FOR UPDATE OF o;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Option not found' USING ERRCODE = 'P0002';
  END IF;

  PERFORM public.assert_can_manage_trip(v_trip_id, v_uid);

  UPDATE public.options SET status = 'available' WHERE id = p_option_id AND status = 'booked';

  IF p_cancel_booking THEN
    UPDATE public.bookings SET status = 'cancelled', updated_at = now()
     WHERE option_id = p_option_id AND trip_id = v_trip_id AND status <> 'cancelled';
    GET DIAGNOSTICS v_cancelled = ROW_COUNT;
  END IF;

  IF jsonb_typeof(v_meta) = 'object' THEN
    v_followup := NULLIF(v_meta ->> 'followup_action_id', '');
    IF v_followup IS NOT NULL AND (v_meta ->> 'decided_option_id') = p_option_id::text THEN
      IF p_reopen_question AND v_status = 'completed' THEN
        -- The question is open again, so the "Book:" to-do for the old winner no
        -- longer means anything: delete it (completions and reminders cascade)
        -- rather than leave an orphan that nothing links to.
        DELETE FROM public.trip_actions a
         WHERE a.id::text = v_followup AND a.trip_id = v_trip_id AND a.section_id IS NULL
        RETURNING a.id INTO v_action_id;
        v_action_removed := v_action_id IS NOT NULL;
        v_action_id := NULL;
      ELSE
        -- Only un-booking: the work is needed again. Re-open the to-do and keep it linked.
        UPDATE public.trip_actions a SET completed_at = NULL, completed_by = NULL
         WHERE a.id::text = v_followup AND a.trip_id = v_trip_id AND a.completed_at IS NOT NULL
        RETURNING a.id INTO v_action_id;
        IF v_action_id IS NOT NULL THEN
          DELETE FROM public.trip_action_completions WHERE action_id = v_action_id;
        END IF;
      END IF;
    END IF;
  END IF;

  IF p_reopen_question AND v_status = 'completed' THEN
    UPDATE public.planning_sections
       SET status = 'in_progress',
           metadata = (CASE WHEN jsonb_typeof(v_meta) = 'object' THEN v_meta ELSE '{}'::jsonb END)
                      - 'decided_option_id' - 'followup_action_id'
     WHERE id = v_section_id;
    v_reopened := true;
    INSERT INTO public.activity_feed (trip_id, actor, verb, entity, metadata)
    VALUES (v_trip_id, v_uid, 'decision_reopened',
            jsonb_build_object('type', 'section', 'id', v_section_id, 'label', v_title),
            jsonb_build_object('previous_option', v_opt_title, 'because', 'booking_cancelled'));
  END IF;

  INSERT INTO public.activity_feed (trip_id, actor, verb, entity, metadata)
  VALUES (v_trip_id, v_uid, 'booking_updated',
          jsonb_build_object('type', 'option', 'id', p_option_id, 'label', v_opt_title),
          jsonb_build_object('cancelled', true, 'bookings_cancelled', v_cancelled, 'reopened', v_reopened, 'action_removed', v_action_removed));

  RETURN jsonb_build_object(
    'option_id', p_option_id, 'section_id', v_section_id,
    'bookings_cancelled', v_cancelled, 'reopened', v_reopened, 'action_id', v_action_id,
    'action_removed', v_action_removed);
END;
$function$;

-- update_invitation_on_confirm(p_user_id uuid) secdef=true anon=true auth=true cfg=search_path=public acl={=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.update_invitation_on_confirm(p_user_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  -- Update invitation status from pending_verification to completed
  UPDATE invitations
  SET status = 'completed'::invitation_status
  WHERE used_by = p_user_id
    AND status = 'pending_verification'::invitation_status;
END;
$function$;

-- update_invitation_status_on_email_verify() secdef=true anon=true auth=true cfg=search_path=public acl={=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.update_invitation_status_on_email_verify()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  -- When a user verifies their email, update their invitation status
  IF NEW.email_confirmed_at IS NOT NULL AND OLD.email_confirmed_at IS NULL THEN
    UPDATE invitations
    SET status = 'completed'::invitation_status
    WHERE used_by = NEW.id
      AND status = 'pending_verification'::invitation_status;
  END IF;
  
  RETURN NEW;
END;
$function$;

-- update_trip_participants_updated_at() secdef=false anon=true auth=true cfg=search_path=public, pg_temp acl={=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.update_trip_participants_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$function$;

-- validate_invitation_code(p_code text) secdef=true anon=true auth=true cfg=search_path=public, pg_temp acl={=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.validate_invitation_code(p_code text)
 RETURNS TABLE(invitation_id uuid, is_valid boolean, reason text, trip_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_inv public.invitations%ROWTYPE;
BEGIN
  IF public.invitation_code_locked_out(p_code) THEN
    RETURN QUERY SELECT NULL::uuid, false, 'not_found'::text, NULL::uuid;
    RETURN;
  END IF;

  SELECT * INTO v_inv FROM public.invitations WHERE code = upper(p_code);

  IF NOT FOUND THEN
    PERFORM public.log_invitation_probe(p_code, false, 'validate_invitation_code');
    RETURN QUERY SELECT NULL::uuid, false, 'not_found'::text, NULL::uuid;
  ELSIF v_inv.used_by IS NOT NULL THEN
    PERFORM public.log_invitation_probe(p_code, false, 'validate_invitation_code');
    RETURN QUERY SELECT v_inv.id, false, 'already_used'::text, NULL::uuid;
  ELSIF v_inv.expires_at IS NOT NULL AND v_inv.expires_at < now() THEN
    PERFORM public.log_invitation_probe(p_code, false, 'validate_invitation_code');
    RETURN QUERY SELECT v_inv.id, false, 'expired'::text, NULL::uuid;
  ELSE
    RETURN QUERY SELECT v_inv.id, true, 'valid'::text, v_inv.trip_id;
  END IF;
END;
$function$;

-- withdraw_suggestion(p_option_id uuid) secdef=true anon=false auth=true cfg=search_path=public, pg_temp acl={postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.withdraw_suggestion(p_option_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid     uuid := auth.uid();
  v_opt     public.options%ROWTYPE;
  v_section public.planning_sections%ROWTYPE;
  v_trip_status text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_opt FROM public.options o WHERE o.id = p_option_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'That suggestion is already gone' USING ERRCODE = '22023', HINT = 'no_option';
  END IF;

  IF NOT COALESCE(jsonb_typeof(v_opt.metadata) = 'object' AND (v_opt.metadata ->> 'suggested_by') = v_uid::text, false) THEN
    RAISE EXCEPTION 'You can only withdraw your own suggestion' USING ERRCODE = '42501', HINT = 'not_suggester';
  END IF;

  SELECT * INTO v_section FROM public.planning_sections ps WHERE ps.id = v_opt.section_id;
  SELECT t.status::text INTO v_trip_status FROM public.trips t WHERE t.id = v_section.trip_id;

  IF NOT EXISTS (
    SELECT 1 FROM public.trip_participants tp
     WHERE tp.trip_id = v_section.trip_id AND tp.user_id = v_uid AND tp.active
  ) THEN
    RAISE EXCEPTION 'You are not on this trip' USING ERRCODE = '42501', HINT = 'not_participant';
  END IF;
  IF v_section.status = 'completed' OR v_trip_status = 'trip_completed' THEN
    RAISE EXCEPTION 'This question is closed' USING ERRCODE = '55000', HINT = 'question_closed';
  END IF;
  IF v_opt.status <> 'available' OR v_opt.locked THEN
    RAISE EXCEPTION 'An organizer has already acted on this option' USING ERRCODE = '55000', HINT = 'option_in_use';
  END IF;
  IF EXISTS (SELECT 1 FROM public.option_votes v WHERE v.option_id = p_option_id)
     OR EXISTS (SELECT 1 FROM public.selections s WHERE s.option_id = p_option_id) THEN
    RAISE EXCEPTION 'Someone has already answered with this, so it can''t be withdrawn' USING ERRCODE = '55000', HINT = 'has_answers';
  END IF;

  IF EXISTS (SELECT 1 FROM public.bookings b WHERE b.option_id = p_option_id)
     OR EXISTS (SELECT 1 FROM public.expenses e WHERE e.option_id = p_option_id)
     OR EXISTS (SELECT 1 FROM public.trip_timeline_events t WHERE t.source_option_id = p_option_id) THEN
    RAISE EXCEPTION 'An organizer has already acted on this option' USING ERRCODE = '55000', HINT = 'option_in_use';
  END IF;

  DELETE FROM public.options WHERE id = p_option_id;

  RETURN jsonb_build_object('option_id', p_option_id, 'section_id', v_section.id, 'withdrawn', true);
END;
$function$;
