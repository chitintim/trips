SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';

-- Save an expense once, whole, and keep a history of every change (W1-E, "Expense save path").
--
--   public.save_expense(p_expense jsonb, p_splits jsonb, p_client_id uuid, p_expected_updated_at timestamptz DEFAULT NULL) RETURNS jsonb
--        -> { id, created, replayed, updated_at }
--   public.expense_history                        new table: who changed what on an expense, and when (read-only for trip members)
--   public.log_expense_change()                   trigger function: writes expense_history for EVERY writer (old direct writes too)
--   public.guard_expense_payer_change()           trigger function: who may change "who paid" on an existing expense
--   public._expense_creator(uuid), public._expense_may_change_payer(uuid, uuid)   small helpers (read-only)
--
-- WHY
--   * A double tap on "Add expense" saved two expenses on live (LIVE-UX-01) and a failed split write could leave a half-saved expense (BUG-MONEY-06). save_expense does the
--     expense row AND its splits in ONE transaction, and the expense id is chosen by the app (p_client_id), so the same request sent twice can only ever make one expense.
--   * An edit sent a null exchange rate whenever the rate lookup failed (BUG-MONEY-03). save_expense only touches the columns the app sends, and refuses to blank a stored
--     rate of a foreign-currency expense.
--   * Splits could be written that did not add up to the amount. save_expense checks the sum in the currency's minor units.
--   * Anyone on the trip could change who paid, and nothing recorded who changed an expense. Now the payer can be changed only by the current payer, the person who added the
--     expense, an organiser or a site admin, and every change to an expense is recorded in expense_history.
--
-- HOW save_expense BEHAVES
--   p_client_id   the expense id. No such expense yet = CREATE (id = p_client_id, INSERT ... ON CONFLICT DO NOTHING, so two parallel calls make one row).
--                 It exists and p_expected_updated_at is NULL = a REPLAY of a create: if the caller added that expense, { id, replayed: true } and nothing is written; if not, 'expense_exists'.
--                 It exists and p_expected_updated_at is given = UPDATE; refused with 'stale' when expenses.updated_at is not that value (someone else saved in between).
--   p_expense     object. Only the keys that are present are written (create: trip_id plus the details; update: only what changed). Allowed keys:
--                 trip_id (create only), paid_by, amount, currency, description, category, vendor_name, location, payment_date, receipt_url, receipt_date, place_id, option_id, booking_id,
--                 participant_ids, fx_rate, fx_rate_date, base_currency_amount, rate_source. Any other key is refused ('bad_expense'): nothing is silently dropped.
--   p_splits      NULL = leave the splits as they are (itemised receipts, details-only edits). Otherwise a non-empty array of { user_id, amount, split_type?, percentage?, shares?, base_currency_amount? }
--                 that REPLACES the expense's splits (people not listed are removed). Their total must equal the amount to within half a minor unit per person.
--   Checks: caller is on the trip (participant row); payer and every NEW split person are active people on the trip; 0 < amount < 100,000,000 (each split too) with no more decimals than
--           the currency has AND than the column keeps (LIVE: expenses.amount, expense_splits.amount and both base_currency_amount columns are numeric(10,2), fx_rate is numeric(10,6),
--           checked on live 2026-12-21: the largest amount is 99,999,999.99 and only 2 decimals survive, so a 3-decimal currency such as KWD is refused beyond 2 decimals instead of being rounded
--           silently; a rate must be under 10,000; no raw "numeric field overflow" can reach a person); a missing or blank currency or description is a plain "bad_expense" message, never a raw database error;
--           currency three capital letters; description 1..500 characters; the trip is not frozen (a frozen trip allows only the details-only columns below, no splits);
--           a CLOSED receipt keeps amount / currency / payer / people / rate as they are; only the payer, the person who added the expense, an organiser or a site admin may change the payer;
--           a stored fx_rate of a foreign-currency expense is never blanked, and a change of currency to a foreign one must bring its rate.
--   Details-only columns (still editable while a trip is frozen): description, category, vendor_name, location, receipt_url, receipt_date, payment_date, place_id, option_id, booking_id.
--
-- WHO MAY EDIT AN EXPENSE (unchanged, pending the owner's decision F-6): any person on the trip may edit any expense, as the table policies already allow. The ONE new rule is the payer rule.
--
-- HISTORY: expense_history(id, expense_id, trip_id, actor, action 'create'|'update'|'delete', before, after, at). The trigger writes the row for every writer: create = the whole new row in
--   "after"; update = only the columns that changed (before / after hold just those; updated_at, status and the receipt scan text are left out); delete = the whole old row in "before".
--   When save_expense changed the splits, the old and new splits travel in the same row under the key "splits". actor is auth.uid() (null for the service role / jobs).
--   Rows are put in order by seq (an identity column), NEVER by "at": at is the transaction's clock, so two rows written in one transaction (or in the same tick) share it.
--   There is no foreign key to expenses or trips: the history outlives a deleted expense (and an FK violation is raised after the trigger's own error handler, so it could not fail open).
--   A trip that is being deleted writes no "delete" rows for its expenses, and a second trigger on trips removes the history of a deleted trip, so no orphan copies stay behind.
--   Trip members and site admins may read it; nobody can write it from the app.
--
-- FAILS OPEN: the history triggers sit on EVERY expense write, including the deployed app's direct writes. A failure inside the LOGGING code (a bad value, a full disk, a future column) never blocks
--   a person saving or deleting an expense: the trigger catches it, writes a WARNING with the operation, expense, trip and error to the database log (look for "expense_history not written"),
--   and carries on. The PAYER GUARD (guard_expense_payer_change) is a separate trigger and stays enforcing.
--
-- OLD CLIENTS: the table policies on expenses / expense_splits are NOT changed. The deployed app keeps inserting and updating expenses and splits directly and keeps working, with two
--   differences: its changes are now recorded in expense_history, and it can no longer change the payer of an expense it did not add or pay for (error hint 'payer_locked').
--
-- ROLLBACK: supabase/rehearsal/20261221120000_save_expense_rollback.sql (drops the four triggers, save_expense and the helpers; the history table only if you uncomment its separately marked block).
-- REPLAY: sending the same create again returns the first answer without comparing the payload (a double tap); a retry with edited data keeps the first version.
-- RE-RUNNABLE: CREATE ... IF NOT EXISTS / CREATE OR REPLACE / DROP TRIGGER IF EXISTS. Safe to paste inside begin; ... commit;.

-- ---------------------------------------------------------------------------------------------------------------------
-- Pre-flight: fail LOUDLY if the live state is not what this migration was written for
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
DECLARE
  v_missing text;
BEGIN
  IF to_regclass('public.expenses') IS NULL OR to_regclass('public.expense_splits') IS NULL OR to_regclass('public.trips') IS NULL
     OR to_regclass('public.users') IS NULL OR to_regclass('public.trip_participants') IS NULL THEN
    RAISE EXCEPTION 'save_expense migration: expenses / expense_splits / trips / users / trip_participants are missing; this is not the expected database';
  END IF;
  SELECT string_agg(x.t || '.' || x.c, ', ') INTO v_missing FROM (VALUES
      ('expenses', 'id'), ('expenses', 'trip_id'), ('expenses', 'paid_by'), ('expenses', 'amount'), ('expenses', 'currency'), ('expenses', 'description'), ('expenses', 'category'),
      ('expenses', 'vendor_name'), ('expenses', 'location'), ('expenses', 'payment_date'), ('expenses', 'receipt_url'), ('expenses', 'receipt_date'), ('expenses', 'place_id'),
      ('expenses', 'option_id'), ('expenses', 'booking_id'), ('expenses', 'participant_ids'), ('expenses', 'fx_rate'), ('expenses', 'fx_rate_date'), ('expenses', 'base_currency_amount'),
      ('expenses', 'rate_source'), ('expenses', 'ai_parsed'), ('expenses', 'updated_at'), ('expenses', 'claims_closed_at'),
      ('expense_splits', 'expense_id'), ('expense_splits', 'user_id'), ('expense_splits', 'amount'), ('expense_splits', 'split_type'), ('expense_splits', 'percentage'),
      ('expense_splits', 'shares'), ('expense_splits', 'base_currency_amount'),
      ('trips', 'id'), ('trips', 'base_currency'), ('users', 'id'), ('users', 'role'),
      ('trip_participants', 'trip_id'), ('trip_participants', 'user_id'), ('trip_participants', 'active'), ('trip_participants', 'role')) AS x(t, c)
    WHERE NOT EXISTS (SELECT 1 FROM information_schema.columns k WHERE k.table_schema = 'public' AND k.table_name = x.t AND k.column_name = x.c);
  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'save_expense migration: expected columns are missing: %', v_missing;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'expenses' AND column_name = 'participant_ids' AND udt_name = '_uuid') THEN
    RAISE EXCEPTION 'save_expense migration: expenses.participant_ids must be uuid[]';
  END IF;
  IF to_regprocedure('public.is_trip_participant(uuid,uuid)') IS NULL OR to_regprocedure('public.is_trip_organizer(uuid,uuid)') IS NULL
     OR to_regprocedure('public._trip_frozen_for_write(uuid)') IS NULL OR to_regprocedure('public.currency_exponent(text)') IS NULL THEN
    RAISE EXCEPTION 'save_expense migration: is_trip_participant / is_trip_organizer / _trip_frozen_for_write / currency_exponent are missing (the freeze and receipt migrations must be applied first)';
  END IF;
  IF to_regprocedure('auth.uid()') IS NULL THEN
    RAISE EXCEPTION 'save_expense migration: auth.uid() is missing';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conrelid = 'public.expense_splits'::regclass AND c.contype IN ('u', 'p')
                   AND (SELECT array_agg(a.attname::text ORDER BY a.attname) FROM pg_attribute a WHERE a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)) = ARRAY['expense_id', 'user_id']) THEN
    RAISE EXCEPTION 'save_expense migration: expense_splits needs its unique (expense_id, user_id) constraint';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_class c WHERE c.oid = 'public.expenses'::regclass AND c.relrowsecurity) THEN
    RAISE EXCEPTION 'save_expense migration: row level security is OFF on public.expenses; this migration assumes the policies are in force';
  END IF;
  -- the names must be free or already ours (CREATE OR REPLACE with another signature would add a second overload)
  IF EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'save_expense' AND p.oid <> coalesce(to_regprocedure('public.save_expense(jsonb,jsonb,uuid,timestamptz)')::oid, 0::oid))
     OR EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'log_expense_change' AND p.oid <> coalesce(to_regprocedure('public.log_expense_change()')::oid, 0::oid))
     OR EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'guard_expense_payer_change' AND p.oid <> coalesce(to_regprocedure('public.guard_expense_payer_change()')::oid, 0::oid))
     OR EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'purge_expense_history_of_deleted_trip' AND p.oid <> coalesce(to_regprocedure('public.purge_expense_history_of_deleted_trip()')::oid, 0::oid))
     OR EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = '_expense_creator' AND p.oid <> coalesce(to_regprocedure('public._expense_creator(uuid)')::oid, 0::oid))
     OR EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = '_expense_may_change_payer' AND p.oid <> coalesce(to_regprocedure('public._expense_may_change_payer(uuid,uuid)')::oid, 0::oid)) THEN
    RAISE EXCEPTION 'save_expense migration: one of save_expense / log_expense_change / guard_expense_payer_change / _expense_creator / _expense_may_change_payer already exists with another signature; inspect it before applying';
  END IF;
  IF to_regclass('public.expense_history') IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'expense_history' AND column_name = 'before') THEN
    RAISE EXCEPTION 'save_expense migration: public.expense_history already exists with another shape; inspect it before applying';
  END IF;
END
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- The history table
-- ---------------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.expense_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seq bigint GENERATED ALWAYS AS IDENTITY,   -- strictly increasing: THE order of the rows ("at" is the transaction clock and can tie)
  expense_id uuid NOT NULL,
  trip_id uuid NOT NULL,
  actor uuid,
  action text NOT NULL CHECK (action IN ('create', 'update', 'delete')),
  before jsonb,
  after jsonb,
  at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.expense_history ADD COLUMN IF NOT EXISTS seq bigint GENERATED ALWAYS AS IDENTITY;
CREATE INDEX IF NOT EXISTS expense_history_expense_idx ON public.expense_history (expense_id, seq);
CREATE INDEX IF NOT EXISTS expense_history_trip_idx ON public.expense_history (trip_id, seq);
ALTER TABLE public.expense_history ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Trip members can read expense history" ON public.expense_history;
CREATE POLICY "Trip members can read expense history" ON public.expense_history FOR SELECT TO authenticated
  USING (public.is_trip_participant(trip_id, (SELECT auth.uid())) OR EXISTS (SELECT 1 FROM public.users u WHERE u.id = (SELECT auth.uid()) AND u.role::text = 'admin'));
REVOKE ALL ON TABLE public.expense_history FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.expense_history TO authenticated;
GRANT ALL ON TABLE public.expense_history TO service_role;
COMMENT ON COLUMN public.expense_history.seq IS 'Strictly increasing row order. Order by seq, not by at (at is the transaction time and two rows of one transaction share it).';
COMMENT ON TABLE public.expense_history IS 'One row per change to an expense (create / update / delete), written by the trigger public.log_expense_change for every writer. update rows hold only the changed columns; "splits" appears in before / after when save_expense changed the splits. Not writable from the app.';

-- ---------------------------------------------------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------------------------------------------------
-- The person who ADDED the expense: the actor of its first 'create' history row (expenses has no created_by column). NULL for expenses older than this migration.
CREATE OR REPLACE FUNCTION public._expense_creator(p_expense_id uuid)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT h.actor FROM public.expense_history h WHERE h.expense_id = p_expense_id AND h.action = 'create' ORDER BY h.seq LIMIT 1
$$;
REVOKE ALL ON FUNCTION public._expense_creator(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._expense_creator(uuid) TO authenticated, service_role;

-- May p_uid change who paid for this expense? The current payer, the person who added it, an organiser of the trip, or a site admin.
CREATE OR REPLACE FUNCTION public._expense_may_change_payer(p_expense_id uuid, p_uid uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT p_uid IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.expenses e
     WHERE e.id = p_expense_id
       AND (e.paid_by = p_uid
            OR public._expense_creator(e.id) = p_uid
            OR public.is_trip_organizer(e.trip_id, p_uid)
            OR EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_uid AND u.role::text = 'admin')))
$$;
REVOKE ALL ON FUNCTION public._expense_may_change_payer(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._expense_may_change_payer(uuid, uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- History trigger (all writers)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.log_expense_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_skip text[] := ARRAY['updated_at', 'status', 'ai_parsed_data'];
  v_old jsonb;
  v_new jsonb;
  v_before jsonb;
  v_after jsonb;
  v_splits jsonb;
  v_raw text;
BEGIN
  -- THE WHOLE LOGGING BODY FAILS OPEN: whatever goes wrong in here is reported as a warning and the person's write goes ahead (see the header).
  BEGIN
    v_raw := nullif(current_setting('app.save_expense_splits', true), '');
    -- save_expense hands the old / new splits over in a transaction-local setting; the first row written for that expense in this transaction carries them
    v_splits := CASE WHEN v_raw IS NULL THEN NULL ELSE v_raw::jsonb END;

    IF TG_OP = 'INSERT' THEN
      v_after := to_jsonb(NEW) - 'ai_parsed_data';
      IF v_splits IS NOT NULL THEN
        v_after := v_after || jsonb_build_object('splits', v_splits -> 'after');
        PERFORM set_config('app.save_expense_splits', '', true);
      END IF;
      INSERT INTO public.expense_history (expense_id, trip_id, actor, action, before, after) VALUES (NEW.id, NEW.trip_id, auth.uid(), 'create', NULL, v_after);
    ELSIF TG_OP = 'UPDATE' THEN
      v_old := to_jsonb(OLD) - v_skip;
      v_new := to_jsonb(NEW) - v_skip;
      SELECT jsonb_object_agg(k, v_old -> k), jsonb_object_agg(k, v_new -> k) INTO v_before, v_after
        FROM jsonb_object_keys(v_new) AS k WHERE (v_old -> k) IS DISTINCT FROM (v_new -> k);
      IF v_before IS NULL AND v_splits IS NULL THEN
        RETURN NEW;   -- only updated_at / status moved (a claim changed the receipt status): nothing worth a history row
      END IF;
      IF v_splits IS NOT NULL THEN
        v_before := coalesce(v_before, '{}'::jsonb) || jsonb_build_object('splits', v_splits -> 'before');
        v_after := coalesce(v_after, '{}'::jsonb) || jsonb_build_object('splits', v_splits -> 'after');
        PERFORM set_config('app.save_expense_splits', '', true);
      END IF;
      INSERT INTO public.expense_history (expense_id, trip_id, actor, action, before, after) VALUES (NEW.id, NEW.trip_id, auth.uid(), 'update', v_before, v_after);
    ELSE
      -- BEFORE DELETE, so the splits are still there. A trip that is being deleted (its row is already gone, this is the cascade) writes nothing; so does a user deleted with their expenses
      -- only when the trip itself is gone. Otherwise a 'delete' row is written (actor NULL when no person is signed in).
      IF EXISTS (SELECT 1 FROM public.trips t WHERE t.id = OLD.trip_id) THEN
        SELECT coalesce(jsonb_agg(jsonb_build_object('user_id', s.user_id, 'amount', s.amount, 'split_type', s.split_type, 'percentage', s.percentage, 'shares', s.shares) ORDER BY s.user_id), '[]'::jsonb)
          INTO v_splits FROM public.expense_splits s WHERE s.expense_id = OLD.id;
        v_before := (to_jsonb(OLD) - 'ai_parsed_data') || jsonb_build_object('splits', v_splits);
        INSERT INTO public.expense_history (expense_id, trip_id, actor, action, before, after) VALUES (OLD.id, OLD.trip_id, auth.uid(), 'delete', v_before, NULL);
      END IF;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'expense_history not written (% on expenses, expense %, trip %): % [%]; the expense write was NOT blocked',
      TG_OP, CASE WHEN TG_OP = 'DELETE' THEN OLD.id ELSE NEW.id END, CASE WHEN TG_OP = 'DELETE' THEN OLD.trip_id ELSE NEW.trip_id END, SQLERRM, SQLSTATE;
    PERFORM set_config('app.save_expense_splits', '', true);
  END;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION public.log_expense_change() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_log_expense_change ON public.expenses;
CREATE TRIGGER trg_log_expense_change AFTER INSERT OR UPDATE ON public.expenses FOR EACH ROW EXECUTE FUNCTION public.log_expense_change();
DROP TRIGGER IF EXISTS trg_log_expense_delete ON public.expenses;
CREATE TRIGGER trg_log_expense_delete BEFORE DELETE ON public.expenses FOR EACH ROW EXECUTE FUNCTION public.log_expense_change();

-- A deleted trip takes its expense history with it (the history has no foreign key, so nothing else would). Fails open too: a trip can always be deleted.
CREATE OR REPLACE FUNCTION public.purge_expense_history_of_deleted_trip()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  BEGIN
    DELETE FROM public.expense_history h WHERE h.trip_id = OLD.id;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'expense_history of deleted trip % not removed: % [%]; the trip delete was NOT blocked', OLD.id, SQLERRM, SQLSTATE;
  END;
  RETURN OLD;
END
$$;
REVOKE ALL ON FUNCTION public.purge_expense_history_of_deleted_trip() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_purge_expense_history ON public.trips;
CREATE TRIGGER trg_purge_expense_history AFTER DELETE ON public.trips FOR EACH ROW EXECUTE FUNCTION public.purge_expense_history_of_deleted_trip();

-- ---------------------------------------------------------------------------------------------------------------------
-- Payer guard (client roles only; the database's own functions and the service role are not clients)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_expense_payer_change()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF current_user IN ('authenticated', 'anon') AND NEW.paid_by IS DISTINCT FROM OLD.paid_by
     AND NOT public._expense_may_change_payer(OLD.id, auth.uid()) THEN
    RAISE EXCEPTION 'Only the person who paid, the person who added the expense or an organiser can change who paid.' USING ERRCODE = '42501', HINT = 'payer_locked';
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION public.guard_expense_payer_change() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_guard_expense_payer_change ON public.expenses;
CREATE TRIGGER trg_guard_expense_payer_change BEFORE UPDATE ON public.expenses FOR EACH ROW EXECUTE FUNCTION public.guard_expense_payer_change();

-- ---------------------------------------------------------------------------------------------------------------------
-- save_expense
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.save_expense(p_expense jsonb, p_splits jsonb, p_client_id uuid, p_expected_updated_at timestamptz DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_allowed constant text[] := ARRAY['trip_id', 'paid_by', 'amount', 'currency', 'description', 'category', 'vendor_name', 'location', 'payment_date', 'receipt_url', 'receipt_date',
                                     'place_id', 'option_id', 'booking_id', 'participant_ids', 'fx_rate', 'fx_rate_date', 'base_currency_amount', 'rate_source'];
  -- what a frozen trip still lets people fix: wording, category, receipt, date, links (never money, people or splits)
  v_cosmetic constant text[] := ARRAY['description', 'category', 'vendor_name', 'location', 'receipt_url', 'receipt_date', 'payment_date', 'place_id', 'option_id', 'booking_id'];
  v_unknown text;
  v_old public.expenses%ROWTYPE;
  v_new public.expenses%ROWTYPE;
  v_exists boolean := false;
  v_trip uuid;
  v_base text;
  v_exp integer;
  v_is_admin boolean;
  v_n integer;
  v_sum numeric;
  v_item jsonb;
  v_norm jsonb := '[]'::jsonb;
  v_before jsonb;
  v_user uuid;
  v_amt numeric;
  v_type text;
  v_have_splits boolean := false;
  v_seen uuid[] := ARRAY[]::uuid[];
  v_changed_money boolean;
  v_in_amount numeric;    -- the amount / rate / base amount exactly as sent: jsonb_populate_record squeezes them into the columns' numeric(10,2) / (10,6) and would hide an overflow or a lost decimal
  v_in_fx numeric;
  v_in_base numeric;
BEGIN
  -- ---- who / what
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in to save an expense.' USING ERRCODE = '42501', HINT = 'not_signed_in';
  END IF;
  IF p_client_id IS NULL THEN
    RAISE EXCEPTION 'This expense has no id. Reload the page and try again.' USING ERRCODE = '22023', HINT = 'bad_expense';
  END IF;
  IF p_expense IS NULL OR jsonb_typeof(p_expense) <> 'object' THEN
    RAISE EXCEPTION 'That expense could not be read. Reload the page and try again.' USING ERRCODE = '22023', HINT = 'bad_expense';
  END IF;
  IF p_splits IS NOT NULL AND jsonb_typeof(p_splits) <> 'array' THEN
    RAISE EXCEPTION 'The split could not be read. Reload the page and try again.' USING ERRCODE = '22023', HINT = 'bad_splits';
  END IF;
  SELECT k INTO v_unknown FROM jsonb_object_keys(p_expense) AS k WHERE k <> ALL (v_allowed) LIMIT 1;
  IF v_unknown IS NOT NULL THEN
    RAISE EXCEPTION 'That expense has a field this version cannot save (%). Reload the page and try again.', v_unknown USING ERRCODE = '22023', HINT = 'bad_expense';
  END IF;
  v_is_admin := EXISTS (SELECT 1 FROM public.users u WHERE u.id = v_uid AND u.role::text = 'admin');

  -- ---- the numbers as sent, checked against what the live columns can hold (numeric(10,2): under 100,000,000; fx_rate numeric(10,6): under 10,000) BEFORE they are squeezed into a row
  BEGIN
    IF jsonb_typeof(p_expense -> 'amount') IN ('number', 'string') THEN v_in_amount := (p_expense ->> 'amount')::numeric; END IF;
    IF jsonb_typeof(p_expense -> 'fx_rate') IN ('number', 'string') THEN v_in_fx := (p_expense ->> 'fx_rate')::numeric; END IF;
    IF jsonb_typeof(p_expense -> 'base_currency_amount') IN ('number', 'string') THEN v_in_base := (p_expense ->> 'base_currency_amount')::numeric; END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE EXCEPTION 'Something in that expense could not be read (a date, a number or a list). Check it and try again.' USING ERRCODE = '22023', HINT = 'bad_expense';
  END;
  IF v_in_amount IS NOT NULL AND (v_in_amount <= 0 OR v_in_amount >= 100000000) THEN
    RAISE EXCEPTION 'Enter an amount greater than 0 and under 100,000,000.' USING ERRCODE = '22023', HINT = 'bad_amount';
  END IF;
  IF v_in_fx IS NOT NULL AND (v_in_fx <= 0 OR v_in_fx >= 10000) THEN
    RAISE EXCEPTION 'The exchange rate must be greater than 0 and under 10,000.' USING ERRCODE = '22023', HINT = 'bad_fx';
  END IF;
  IF v_in_base IS NOT NULL AND (v_in_base < 0 OR v_in_base >= 100000000) THEN
    RAISE EXCEPTION 'That amount in the trip''s currency is out of range. Check the amount and the exchange rate.' USING ERRCODE = '22023', HINT = 'bad_fx';
  END IF;

  -- ---- replay: the expense exists and no edit stamp was sent = the same create sent again (a retry or a double tap)
  SELECT * INTO v_old FROM public.expenses e WHERE e.id = p_client_id;
  v_exists := FOUND;
  IF v_exists AND p_expected_updated_at IS NULL THEN
    IF public._expense_creator(p_client_id) = v_uid AND (NOT (p_expense ? 'trip_id') OR (p_expense ->> 'trip_id') = v_old.trip_id::text) THEN
      RETURN jsonb_build_object('id', v_old.id, 'created', false, 'replayed', true, 'updated_at', v_old.updated_at);
    END IF;
    RAISE EXCEPTION 'That expense already exists. Reload the page to see it.' USING ERRCODE = 'P0001', HINT = 'expense_exists';
  END IF;

  IF v_exists THEN
    -- ---- UPDATE: lock the row, then work on the locked copy
    SELECT * INTO v_old FROM public.expenses e WHERE e.id = p_client_id FOR UPDATE;
    v_trip := v_old.trip_id;
    IF p_expense ? 'trip_id' AND (p_expense ->> 'trip_id') IS DISTINCT FROM v_trip::text THEN
      RAISE EXCEPTION 'An expense cannot be moved to another trip.' USING ERRCODE = '22023', HINT = 'bad_expense';
    END IF;
    IF NOT (public.is_trip_participant(v_trip, v_uid) OR v_is_admin) THEN
      RAISE EXCEPTION 'You are not on this trip, so you cannot change its expenses.' USING ERRCODE = '42501', HINT = 'not_member';
    END IF;
    IF v_old.updated_at IS DISTINCT FROM p_expected_updated_at THEN
      RAISE EXCEPTION 'Someone else changed this expense while you were editing it. Reload it and make your change again.' USING ERRCODE = 'P0001', HINT = 'stale';
    END IF;
    BEGIN
      v_new := jsonb_populate_record(v_old, p_expense - 'trip_id');
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'Something in that expense could not be read (a date, a number or a list). Check it and try again.' USING ERRCODE = '22023', HINT = 'bad_expense';
    END;
    v_new.id := v_old.id; v_new.trip_id := v_old.trip_id;
  ELSE
    -- ---- CREATE
    BEGIN
      v_trip := (p_expense ->> 'trip_id')::uuid;
      v_new := jsonb_populate_record(NULL::public.expenses, p_expense);
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'Something in that expense could not be read (a date, a number or a list). Check it and try again.' USING ERRCODE = '22023', HINT = 'bad_expense';
    END;
    IF v_trip IS NULL THEN
      RAISE EXCEPTION 'That expense is not linked to a trip. Reload the page and try again.' USING ERRCODE = '22023', HINT = 'bad_expense';
    END IF;
    IF NOT public.is_trip_participant(v_trip, v_uid) THEN
      RAISE EXCEPTION 'You are not on this trip, so you cannot add expenses to it.' USING ERRCODE = '42501', HINT = 'not_member';
    END IF;
    v_new.id := p_client_id; v_new.trip_id := v_trip;
    v_new.category := coalesce(v_new.category, 'other');
    IF v_new.paid_by IS NULL OR v_new.payment_date IS NULL OR v_new.currency IS NULL OR v_new.amount IS NULL OR v_new.description IS NULL THEN
      RAISE EXCEPTION 'An expense needs an amount, a currency, a description, a date and who paid.' USING ERRCODE = '22023', HINT = 'bad_expense';
    END IF;
  END IF;

  SELECT t.base_currency INTO v_base FROM public.trips t WHERE t.id = v_trip;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'That trip no longer exists.' USING ERRCODE = '22023', HINT = 'bad_expense';
  END IF;

  -- ---- values (a missing or blank value is a plain message with a hint, never a raw database error)
  IF v_new.description IS NULL OR btrim(v_new.description) = '' THEN
    RAISE EXCEPTION 'Say what the expense was for, in 500 characters or fewer.' USING ERRCODE = '22023', HINT = 'bad_expense';
  END IF;
  IF v_new.currency IS NULL OR btrim(v_new.currency) = '' OR v_new.paid_by IS NULL OR v_new.payment_date IS NULL OR v_new.category IS NULL THEN
    RAISE EXCEPTION 'An expense needs an amount, a currency, a description, a date and who paid.' USING ERRCODE = '22023', HINT = 'bad_expense';
  END IF;
  v_new.description := btrim(v_new.description);
  IF char_length(v_new.description) > 500 THEN
    RAISE EXCEPTION 'Say what the expense was for, in 500 characters or fewer.' USING ERRCODE = '22023', HINT = 'bad_expense';
  END IF;
  IF char_length(coalesce(v_new.vendor_name, '')) > 200 OR char_length(coalesce(v_new.location, '')) > 200 THEN
    RAISE EXCEPTION 'The shop name or the place is too long (200 characters at most).' USING ERRCODE = '22023', HINT = 'bad_expense';
  END IF;
  IF v_new.currency !~ '^[A-Z]{3}$' THEN
    RAISE EXCEPTION 'The currency must be a three-letter code such as GBP.' USING ERRCODE = '22023', HINT = 'bad_expense';
  END IF;
  v_exp := public.currency_exponent(v_new.currency);
  IF v_new.amount IS NULL OR v_new.amount <= 0 OR v_new.amount >= 100000000 THEN
    RAISE EXCEPTION 'Enter an amount greater than 0 and under 100,000,000.' USING ERRCODE = '22023', HINT = 'bad_amount';
  END IF;
  -- the decimals that can be kept: the currency's own, but never more than the column holds (numeric(10,2): two)
  IF scale(coalesce(v_in_amount, v_new.amount)) > least(v_exp, 2) AND coalesce(v_in_amount, v_new.amount) <> round(coalesce(v_in_amount, v_new.amount), least(v_exp, 2)) THEN
    RAISE EXCEPTION '% amounts can be saved with at most % decimal places, so that amount cannot be saved as it is.', v_new.currency, least(v_exp, 2) USING ERRCODE = '22023', HINT = 'bad_amount';
  END IF;
  IF v_new.fx_rate IS NOT NULL AND (v_new.fx_rate <= 0 OR v_new.fx_rate >= 10000) THEN
    RAISE EXCEPTION 'The exchange rate must be greater than 0 and under 10,000.' USING ERRCODE = '22023', HINT = 'bad_fx';
  END IF;
  IF v_new.base_currency_amount IS NOT NULL AND (v_new.base_currency_amount < 0 OR v_new.base_currency_amount >= 100000000) THEN
    RAISE EXCEPTION 'That amount in the trip''s currency is out of range. Check the amount and the exchange rate.' USING ERRCODE = '22023', HINT = 'bad_fx';
  END IF;

  -- ---- the exchange rate: never blanked, and a new foreign currency must bring its own rate
  IF v_exists AND v_new.currency <> v_base AND v_new.fx_rate IS NULL AND (v_old.fx_rate IS NOT NULL OR v_new.currency <> v_old.currency) THEN
    RAISE EXCEPTION 'Couldn''t get the exchange rate. Check your connection or enter the rate yourself.' USING ERRCODE = '22023', HINT = 'fx_rate_required';
  END IF;
  IF v_exists AND v_new.currency <> v_old.currency AND v_new.currency <> v_base AND NOT (p_expense ? 'fx_rate') THEN
    RAISE EXCEPTION 'Couldn''t get the exchange rate. Check your connection or enter the rate yourself.' USING ERRCODE = '22023', HINT = 'fx_rate_required';
  END IF;

  -- ---- frozen trip: create refused; an edit may change only the details columns, and never the splits
  IF public._trip_frozen_for_write(v_trip) THEN
    IF NOT v_exists THEN
      RAISE EXCEPTION 'Balances are frozen while people settle up, so expenses can''t be added or changed. An organizer can unfreeze them in Settle up.' USING ERRCODE = 'P0001', HINT = 'frozen';
    END IF;
    IF p_splits IS NOT NULL OR (to_jsonb(v_new) - v_cosmetic - 'updated_at') IS DISTINCT FROM (to_jsonb(v_old) - v_cosmetic - 'updated_at') THEN
      RAISE EXCEPTION 'Balances are frozen while people settle up, so expenses can''t be added or changed. An organizer can unfreeze them in Settle up.' USING ERRCODE = 'P0001', HINT = 'frozen';
    END IF;
  END IF;

  -- ---- closed receipt: the money, payer, people and rate are final until the payer reopens it
  IF v_exists AND v_old.claims_closed_at IS NOT NULL THEN
    v_changed_money := v_new.amount IS DISTINCT FROM v_old.amount OR v_new.currency IS DISTINCT FROM v_old.currency OR v_new.paid_by IS DISTINCT FROM v_old.paid_by
                       OR v_new.participant_ids IS DISTINCT FROM v_old.participant_ids OR v_new.fx_rate IS DISTINCT FROM v_old.fx_rate
                       OR v_new.base_currency_amount IS DISTINCT FROM v_old.base_currency_amount OR p_splits IS NOT NULL;
    IF v_changed_money THEN
      RAISE EXCEPTION 'The leftovers on this receipt have already been shared; ask the person who paid to reopen it' USING ERRCODE = 'P0001', HINT = 'claims_closed';
    END IF;
  END IF;

  -- ---- payer
  IF v_exists AND v_new.paid_by IS DISTINCT FROM v_old.paid_by AND NOT (public._expense_may_change_payer(v_old.id, v_uid)) THEN
    RAISE EXCEPTION 'Only the person who paid, the person who added the expense or an organiser can change who paid.' USING ERRCODE = '42501', HINT = 'payer_locked';
  END IF;
  IF (NOT v_exists OR v_new.paid_by IS DISTINCT FROM v_old.paid_by)
     AND NOT EXISTS (SELECT 1 FROM public.trip_participants tp WHERE tp.trip_id = v_trip AND tp.user_id = v_new.paid_by AND coalesce(tp.active, true)) THEN
    RAISE EXCEPTION 'The person who paid must be someone on this trip.' USING ERRCODE = '22023', HINT = 'not_member';
  END IF;

  -- ---- splits: normalise, check people, check the sum in minor units
  IF p_splits IS NOT NULL THEN
    v_have_splits := true;
    IF jsonb_array_length(p_splits) = 0 OR jsonb_array_length(p_splits) > 200 THEN
      RAISE EXCEPTION 'Pick at least one person to split the expense between.' USING ERRCODE = '22023', HINT = 'bad_splits';
    END IF;
    FOR v_item IN SELECT value FROM jsonb_array_elements(p_splits) LOOP
      BEGIN
        v_user := (v_item ->> 'user_id')::uuid;
        v_amt := (v_item ->> 'amount')::numeric;
        v_type := coalesce(nullif(v_item ->> 'split_type', ''), 'equal');
        PERFORM v_type::public.split_type;
      EXCEPTION WHEN OTHERS THEN
        RAISE EXCEPTION 'The split could not be read. Reload the page and try again.' USING ERRCODE = '22023', HINT = 'bad_splits';
      END;
      IF v_user IS NULL OR v_amt IS NULL OR v_amt <= 0 OR v_amt >= 100000000 THEN
        RAISE EXCEPTION 'Everyone in a split needs an amount greater than 0 and under 100,000,000.' USING ERRCODE = '22023', HINT = 'bad_splits';
      END IF;
      IF v_user = ANY (v_seen) THEN
        RAISE EXCEPTION 'The same person is in the split twice.' USING ERRCODE = '22023', HINT = 'bad_splits';
      END IF;
      v_seen := v_seen || v_user;
      IF NOT EXISTS (SELECT 1 FROM public.trip_participants tp WHERE tp.trip_id = v_trip AND tp.user_id = v_user AND coalesce(tp.active, true))
         AND NOT (v_exists AND EXISTS (SELECT 1 FROM public.expense_splits s WHERE s.expense_id = v_old.id AND s.user_id = v_user)) THEN
        RAISE EXCEPTION 'Everyone in the split must be someone on this trip.' USING ERRCODE = '22023', HINT = 'not_member';
      END IF;
      v_norm := v_norm || jsonb_build_array(jsonb_build_object('user_id', v_user, 'amount', v_amt, 'split_type', v_type,
                                                                'percentage', nullif(v_item ->> 'percentage', '')::numeric, 'shares', nullif(v_item ->> 'shares', '')::numeric,
                                                                'base_currency_amount', nullif(v_item ->> 'base_currency_amount', '')::numeric));
    END LOOP;
    SELECT coalesce(jsonb_agg(x ORDER BY x ->> 'user_id'), '[]'::jsonb), coalesce(sum((x ->> 'amount')::numeric), 0), count(*)
      INTO v_norm, v_sum, v_n FROM jsonb_array_elements(v_norm) x;
  ELSIF v_exists AND NOT coalesce(v_new.ai_parsed, false) AND (v_new.amount IS DISTINCT FROM v_old.amount OR v_new.currency IS DISTINCT FROM v_old.currency) THEN
    -- the amount of a plain expense moved but no new split came with it: the old split would no longer add up
    RAISE EXCEPTION 'The amount changed, so the split has to be sent with it. Reload the page and try again.' USING ERRCODE = '22023', HINT = 'bad_splits';
  ELSIF NOT v_exists AND NOT coalesce(v_new.ai_parsed, false) THEN
    RAISE EXCEPTION 'Pick at least one person to split the expense between.' USING ERRCODE = '22023', HINT = 'bad_splits';
  END IF;
  IF v_have_splits AND abs(v_sum - v_new.amount) > 0.5 * power(10::numeric, -v_exp) * v_n THEN
    RAISE EXCEPTION 'The split adds up to % but the expense is %. Adjust the split so it matches.', v_sum, v_new.amount USING ERRCODE = '22023', HINT = 'splits_dont_add_up';
  END IF;

  -- ---- hand the old / new splits to the history trigger (only when they really changed)
  IF v_have_splits THEN
    IF v_exists THEN
      SELECT coalesce(jsonb_agg(jsonb_build_object('user_id', s.user_id, 'amount', s.amount, 'split_type', s.split_type::text, 'percentage', s.percentage, 'shares', s.shares,
                                                   'base_currency_amount', s.base_currency_amount) ORDER BY s.user_id::text), '[]'::jsonb)
        INTO v_before FROM public.expense_splits s WHERE s.expense_id = v_old.id;
    ELSE
      v_before := '[]'::jsonb;
    END IF;
    IF v_before IS DISTINCT FROM v_norm THEN
      PERFORM set_config('app.save_expense_splits', jsonb_build_object('before', v_before, 'after', v_norm)::text, true);
    END IF;
  END IF;

  -- ---- write
  IF NOT v_exists THEN
    INSERT INTO public.expenses (id, trip_id, paid_by, amount, currency, description, category, vendor_name, location, payment_date, receipt_url, receipt_date, place_id, option_id,
                                 booking_id, participant_ids, fx_rate, fx_rate_date, base_currency_amount, rate_source)
    VALUES (v_new.id, v_new.trip_id, v_new.paid_by, v_new.amount, v_new.currency, v_new.description, v_new.category, v_new.vendor_name, v_new.location, v_new.payment_date, v_new.receipt_url,
            v_new.receipt_date, v_new.place_id, v_new.option_id, v_new.booking_id, v_new.participant_ids, v_new.fx_rate, v_new.fx_rate_date, v_new.base_currency_amount, v_new.rate_source)
    ON CONFLICT (id) DO NOTHING;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    IF v_n = 0 THEN
      -- a parallel call with the same id won the race: this is the replay
      PERFORM set_config('app.save_expense_splits', '', true);
      SELECT * INTO v_old FROM public.expenses e WHERE e.id = p_client_id;
      IF FOUND AND v_old.trip_id = v_trip AND public._expense_creator(p_client_id) = v_uid THEN
        RETURN jsonb_build_object('id', v_old.id, 'created', false, 'replayed', true, 'updated_at', v_old.updated_at);
      END IF;
      RAISE EXCEPTION 'That expense already exists. Reload the page to see it.' USING ERRCODE = 'P0001', HINT = 'expense_exists';
    END IF;
  ELSE
    UPDATE public.expenses e SET
      paid_by = v_new.paid_by, amount = v_new.amount, currency = v_new.currency, description = v_new.description, category = v_new.category, vendor_name = v_new.vendor_name,
      location = v_new.location, payment_date = v_new.payment_date, receipt_url = v_new.receipt_url, receipt_date = v_new.receipt_date, place_id = v_new.place_id,
      option_id = v_new.option_id, booking_id = v_new.booking_id, participant_ids = v_new.participant_ids, fx_rate = v_new.fx_rate, fx_rate_date = v_new.fx_rate_date,
      base_currency_amount = v_new.base_currency_amount, rate_source = v_new.rate_source
    WHERE e.id = v_old.id;
  END IF;

  IF v_have_splits THEN
    DELETE FROM public.expense_splits s WHERE s.expense_id = v_new.id AND NOT (s.user_id = ANY (v_seen));
    INSERT INTO public.expense_splits (expense_id, user_id, amount, split_type, percentage, shares, base_currency_amount)
    SELECT v_new.id, (x ->> 'user_id')::uuid, (x ->> 'amount')::numeric, (x ->> 'split_type')::public.split_type, nullif(x ->> 'percentage', '')::numeric,
           nullif(x ->> 'shares', '')::numeric, nullif(x ->> 'base_currency_amount', '')::numeric
      FROM jsonb_array_elements(v_norm) x
    ON CONFLICT (expense_id, user_id) DO UPDATE SET amount = EXCLUDED.amount, split_type = EXCLUDED.split_type, percentage = EXCLUDED.percentage, shares = EXCLUDED.shares,
                                                    base_currency_amount = EXCLUDED.base_currency_amount;
  END IF;

  -- the trigger carries the split change when the expense row itself changed; if it did not (a split-only edit), record it here
  -- (a failure here is only a lost history row: it is reported as a warning and the save still goes through, like the trigger's)
  IF nullif(current_setting('app.save_expense_splits', true), '') IS NOT NULL THEN
    BEGIN
      INSERT INTO public.expense_history (expense_id, trip_id, actor, action, before, after)
      VALUES (v_new.id, v_trip, v_uid, 'update', jsonb_build_object('splits', (current_setting('app.save_expense_splits', true)::jsonb) -> 'before'),
              jsonb_build_object('splits', (current_setting('app.save_expense_splits', true)::jsonb) -> 'after'));
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'expense_history not written (split-only edit, expense %, trip %): % [%]; the save was NOT blocked', v_new.id, v_trip, SQLERRM, SQLSTATE;
    END;
    PERFORM set_config('app.save_expense_splits', '', true);
  END IF;

  SELECT e.updated_at INTO v_new.updated_at FROM public.expenses e WHERE e.id = v_new.id;
  RETURN jsonb_build_object('id', v_new.id, 'created', NOT v_exists, 'replayed', false, 'updated_at', v_new.updated_at);
END
$$;
REVOKE ALL ON FUNCTION public.save_expense(jsonb, jsonb, uuid, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_expense(jsonb, jsonb, uuid, timestamptz) TO authenticated;

COMMENT ON FUNCTION public.save_expense(jsonb, jsonb, uuid, timestamptz) IS 'Creates (p_client_id = the new expense id; a repeat is a harmless replay) or edits (p_expected_updated_at = the stamp the editor loaded) an expense and, when p_splits is given, replaces its splits, all in one transaction. Checks the split sum in minor units, membership, the freeze and closed-receipt rules, the payer rule, and never blanks a stored exchange rate. History is written by trg_log_expense_change.';
COMMENT ON FUNCTION public._expense_may_change_payer(uuid, uuid) IS 'True for the current payer, the person who added the expense (first create row in expense_history), an organiser of the trip and a site admin.';

NOTIFY pgrst, 'reload schema';
