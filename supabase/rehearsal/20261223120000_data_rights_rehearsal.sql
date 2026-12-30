-- DATA RIGHTS REHEARSAL (generated from supabase/rehearsal/rehearsal_data_rights.template.sql + the migration by scripts/build-rehearsal-data-rights.mjs; do not edit by hand).
-- ONE batch that applies 20261223120000_data_rights.sql, then deletes temporary accounts and ENDS WITH AN ERROR so that EVERYTHING ROLLS BACK.
-- The migration puts nothing on the sign-in tables. This file only reads their catalogue and, inside the rolled-back transaction, imitates what Auth's soft delete writes.
-- It holds brief locks on every public table (one trigger each): run it at a quiet hour.
-- Result: "REHEARSAL PASS [...]" or "REHEARSAL FAIL [...]". The people are created inside the transaction (auth.users -> handle_new_user). Only the test trip 17c173d4-... is touched.
-- No email is sent and no name or id is printed.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE TEMP TABLE _before ON COMMIT DROP AS
SELECT (SELECT count(*) FROM pg_trigger WHERE tgrelid = 'auth.users'::regclass) AS auth_triggers,
       (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'users_id_fkey' AND conrelid = 'public.users'::regclass) AS fk;

-- ===== BEGIN MIGRATION (verbatim copy of supabase/migrations/20261223120000_data_rights.sql) =====
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- Data rights (package T4): delete an account without changing anybody else's money, and two profile settings.
--
-- WHAT THIS CHANGES, IN PLAIN WORDS
--   1. THE SIGN-IN SCHEMA IS NOT TOUCHED. public.users keeps its foreign key to the sign-in table (users_id_fkey ... ON DELETE CASCADE) exactly as it is, and this file
--      creates, alters and drops NOTHING in that schema. The delete-account edge function closes the sign-in with Auth's own SOFT delete, which keeps the sign-in row
--      (so the key stays satisfied and the profile row stays) while it scrambles the address, clears the password and ends every session.
--   2. THE TOMBSTONE. The profile row stays as "Deleted member", so every expense, share and payment is exactly as it was. A guard on OUR table refuses a HARD delete
--      (the Supabase dashboard's "Delete user", through the cascade) of an account that has money history, made a trip others are on, or was anonymised.
--   3. A DELETION IS RECORDED BEFORE IT STARTS. account_deletions holds one row per account with the step it reached, so a half-finished one is visible to the site
--      admin and can be finished. begin_account_deletion() / delete_account() / note_account_deletion(): service role only; delete_account() is ONE transaction,
--      idempotent, and re-checks everything. It leaves every unfinished trip the way "Leave trip" does, deletes private things (assistant chats and cards, drafts,
--      notification history, tokens, calendar links, payment details, solo travel entries), releases to-dos, removes votes and answers on OPEN questions, switches off
--      invite links they made and scrubs the few stored copies of their name. Comments and trip notes are shared with the trip and stay, under the new name.
--      Refused (nothing changes) when: they are a site admin; they are the last active organiser of an unfinished trip other people are on; they owe or are owed money
--      on any trip (rounding within one minor unit ignored); an expense involving them has no exchange rate; a payment marked as paid waits to be confirmed; or a
--      receipt split is waiting for their answer and they can still give it (not past its deadline, not on a frozen or archived trip).
--      For an account flagged users.is_test whose trips hold only test accounts and site admins, a site admin may delete it without the organiser / money / receipt
--      checks.
--   4. A DELETED ACCOUNT CANNOT ACT. An access token issued before the deletion stays valid for up to an hour, so every write statement made with it is refused (one
--      statement-level guard per table; storage uploads by policy). NOTE: a migration that adds a table afterwards must run
--      SELECT public.attach_deleted_account_guards();
--   5. A DELETED ACCOUNT CANNOT BE CHARGED. Existing shares stay. It cannot be added as payer, sharer or receipt participant, an existing share of theirs cannot go up,
--      a payment can only move their balance towards zero, nothing can be carried between trips in their name, and receipt leftovers go to the people still here.
--   6. Nobody can create a profile row from the app (the unused INSERT policy on users is removed; the sign-up trigger makes profiles).
--   7. users.time_zone_manual: a time zone chosen in Profile is no longer overwritten by the device's zone at the next start.
--   8. A renamed person is renamed in trips.settlement_snapshot too.
--
-- BACKWARD COMPATIBLE with the second-release front end and functions: new columns have defaults, set_my_time_zone keeps its signature, list_addable_people keeps
--   its shape (it now leaves out deleted accounts).
-- DEPENDS ON: 20261221090000 (membership helpers), 20261221130000 (trip_participant_balance_minor), 20261222140000 (people), 20261222150000 (reminders_muted),
--   20261222180000 (expense_history) and 20261223110000 (archive / leave): users.is_test (its one definition, guard and setter set_user_test_flag), _do_leave(),
--   which takes the person off their unfinished trips, and the app.trip_lifecycle escape hatch of the archive guard. Roll this file back BEFORE rolling that one back.
-- ROLLBACK: supabase/rehearsal/20261223120000_data_rights_rollback.sql
-- RE-RUNNABLE.

DO $$
DECLARE
  v_missing text;
BEGIN
  SELECT string_agg(t, ', ') INTO v_missing
    FROM unnest(ARRAY['users', 'trips', 'trip_participants', 'expenses', 'expense_splits', 'settlements', 'activity_feed', 'invitations', 'notifications']) AS t
   WHERE to_regclass('public.' || t) IS NULL;
  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'data rights migration: these tables are missing, so this is not the expected database: %', v_missing;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'users_id_fkey' AND conrelid = 'public.users'::regclass AND contype = 'f' AND confdeltype = 'c') THEN
    RAISE EXCEPTION 'data rights migration: public.users has no cascading users_id_fkey; this is not the expected database';
  END IF;
  IF to_regprocedure('public.trip_participant_balance_minor(uuid,uuid)') IS NULL OR to_regprocedure('public.list_addable_people(uuid)') IS NULL
     OR to_regprocedure('public.set_my_time_zone(text)') IS NULL THEN
    RAISE EXCEPTION 'data rights migration: the earlier releases (ledger, people, time zones) are not applied';
  END IF;
  IF to_regclass('public.expense_history') IS NULL OR to_regprocedure('public._receipt_tagged(uuid)') IS NULL THEN
    RAISE EXCEPTION 'data rights migration: the receipt and money-history migrations are not applied';
  END IF;
  IF to_regprocedure('public._do_leave(uuid,uuid)') IS NULL OR to_regprocedure('public.set_user_test_flag(uuid,boolean)') IS NULL THEN
    RAISE EXCEPTION 'data rights migration: apply 20261223110000_trip_lifecycle.sql first';
  END IF;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. Columns, the audit table
-- ---------------------------------------------------------------------------------------------------------------------
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS time_zone_manual boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.users.deleted_at IS 'Set when the account was deleted. The row stays as "Deleted member" so other people''s money history is unchanged.';
COMMENT ON COLUMN public.users.time_zone_manual IS 'The person picked users.time_zone themselves; the device zone does not overwrite it.';

-- One row per account, written BEFORE anything is removed. No personal data: ids of rows that are (or are about to be) anonymous, who asked, and how far it got.
CREATE TABLE IF NOT EXISTS public.account_deletions (
  user_id          uuid        PRIMARY KEY,
  requested_by     text        NOT NULL CHECK (requested_by IN ('self', 'admin')),
  actor            uuid,
  started_at       timestamptz NOT NULL DEFAULT now(),
  data_removed_at  timestamptz,
  files_removed_at timestamptz,
  finished_at      timestamptz,
  attempts         integer     NOT NULL DEFAULT 1,
  failed_step      text        CHECK (failed_step IN ('data', 'files', 'sign_in'))
);
ALTER TABLE public.account_deletions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.account_deletions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.account_deletions TO authenticated;
GRANT ALL ON TABLE public.account_deletions TO service_role;
DROP POLICY IF EXISTS account_deletions_admin_read ON public.account_deletions;
CREATE POLICY account_deletions_admin_read ON public.account_deletions FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.role::text = 'admin'));

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. Guards
-- ---------------------------------------------------------------------------------------------------------------------
-- A signed-in person cannot set deleted_at (users.is_test has its own guard from the archive / leave migration), and a deleted account's old session cannot edit it. NOT security definer: current_user tells a direct
-- write (authenticated) from one made inside a definer function.
CREATE OR REPLACE FUNCTION public.guard_account_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF current_user NOT IN ('authenticated', 'anon') THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.deleted_at IS NOT NULL THEN
      RAISE EXCEPTION 'That cannot be set here.' USING ERRCODE = '42501', HINT = 'forbidden';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'This account has been deleted.' USING ERRCODE = '42501', HINT = 'account_deleted';
  END IF;
  IF NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN
    RAISE EXCEPTION 'That cannot be set here.' USING ERRCODE = '42501', HINT = 'forbidden';
  END IF;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS guard_account_columns ON public.users;
CREATE TRIGGER guard_account_columns BEFORE INSERT OR UPDATE ON public.users FOR EACH ROW EXECUTE FUNCTION public.guard_account_columns();

-- A deleted account cannot be added to (or brought back to) a trip, by any path.
CREATE OR REPLACE FUNCTION public.guard_deleted_participant()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.active IS TRUE AND (TG_OP = 'INSERT' OR OLD.active IS NOT TRUE)
     AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = NEW.user_id AND u.deleted_at IS NOT NULL) THEN
    RAISE EXCEPTION 'This account has been deleted, so it cannot be added to a trip.' USING ERRCODE = '23514', HINT = 'account_deleted';
  END IF;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS guard_deleted_participant ON public.trip_participants;
CREATE TRIGGER guard_deleted_participant BEFORE INSERT OR UPDATE OF active ON public.trip_participants FOR EACH ROW EXECUTE FUNCTION public.guard_deleted_participant();

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. A new name reaches the stored copy in a frozen trip's balance snapshot (shown for older snapshots)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sync_snapshot_names()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_name text := coalesce(nullif(btrim(NEW.full_name), ''), nullif(btrim(NEW.first_name), ''), 'Deleted member');
  v_id text := NEW.id::text;
  v_prev text := coalesce(current_setting('app.trip_lifecycle', true), '');
BEGIN
  IF NEW.full_name IS NOT DISTINCT FROM OLD.full_name AND NEW.first_name IS NOT DISTINCT FROM OLD.first_name THEN
    RETURN NEW;
  END IF;
  -- a name is not the trip's content: an archived trip's stored names may follow it (the archive guard would otherwise refuse the person's own rename)
  PERFORM set_config('app.trip_lifecycle', '1', true);
  UPDATE public.trips t SET settlement_snapshot = t.settlement_snapshot
    || CASE WHEN jsonb_typeof(t.settlement_snapshot -> 'transactions') = 'array' THEN jsonb_build_object('transactions',
         (SELECT coalesce(jsonb_agg(x.e
                   || CASE WHEN x.e ->> 'from' = v_id THEN jsonb_build_object('fromName', v_name) ELSE '{}'::jsonb END
                   || CASE WHEN x.e ->> 'to' = v_id THEN jsonb_build_object('toName', v_name) ELSE '{}'::jsonb END ORDER BY x.n), '[]'::jsonb)
            FROM jsonb_array_elements(t.settlement_snapshot -> 'transactions') WITH ORDINALITY AS x(e, n))) ELSE '{}'::jsonb END
    || CASE WHEN jsonb_typeof(t.settlement_snapshot -> 'balances') = 'array' THEN jsonb_build_object('balances',
         (SELECT coalesce(jsonb_agg(x.e || CASE WHEN x.e ->> 'userId' = v_id THEN jsonb_build_object('name', v_name) ELSE '{}'::jsonb END ORDER BY x.n), '[]'::jsonb)
            FROM jsonb_array_elements(t.settlement_snapshot -> 'balances') WITH ORDINALITY AS x(e, n))) ELSE '{}'::jsonb END
   WHERE jsonb_typeof(t.settlement_snapshot) = 'object' AND position(v_id IN t.settlement_snapshot::text) > 0;
  PERFORM set_config('app.trip_lifecycle', v_prev, true);
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS sync_snapshot_names ON public.users;
CREATE TRIGGER sync_snapshot_names AFTER UPDATE OF full_name, first_name ON public.users FOR EACH ROW EXECUTE FUNCTION public.sync_snapshot_names();

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. The profile row: who may remove it, what Auth's soft delete must not undo, and who may create one
-- ---------------------------------------------------------------------------------------------------------------------
-- users_id_fkey cascades a HARD delete of a sign-in account to the profile row, and from there to expenses, shares and trips. This refuses that whole delete when
-- other people's records would go with it. A refusal rolls the sign-in delete back too.
CREATE OR REPLACE FUNCTION public.guard_profile_delete()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF OLD.deleted_at IS NOT NULL
     OR EXISTS (SELECT 1 FROM public.expenses e WHERE e.paid_by = OLD.id)
     OR EXISTS (SELECT 1 FROM public.expense_splits s WHERE s.user_id = OLD.id)
     OR EXISTS (SELECT 1 FROM public.expense_item_claims c WHERE c.user_id = OLD.id)
     OR EXISTS (SELECT 1 FROM public.settlements s WHERE s.from_user_id = OLD.id OR s.to_user_id = OLD.id)
     OR EXISTS (SELECT 1 FROM public.settlement_carryovers k WHERE k.from_user_id = OLD.id OR k.to_user_id = OLD.id)
     OR EXISTS (SELECT 1 FROM public.trips t JOIN public.trip_participants p ON p.trip_id = t.id WHERE t.created_by = OLD.id AND p.user_id <> OLD.id) THEN
    RAISE EXCEPTION 'This account has money records or trips other people rely on. Use "Delete my account" or "Remove a test account" in the app; deleting it here would erase them.'
      USING ERRCODE = '23503';
  END IF;
  RETURN OLD;
END
$$;
DROP TRIGGER IF EXISTS guard_profile_delete ON public.users;
CREATE TRIGGER guard_profile_delete BEFORE DELETE ON public.users FOR EACH ROW EXECUTE FUNCTION public.guard_profile_delete();

-- Auth's soft delete replaces the sign-in address with a hash, and this (live) function copies address changes onto the profile. Not onto a deleted one.
CREATE OR REPLACE FUNCTION public.handle_user_email_changed()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.email IS DISTINCT FROM OLD.email THEN
    UPDATE public.users
    SET email = NEW.email
    WHERE id = NEW.id
      AND deleted_at IS NULL
      AND email IS DISTINCT FROM NEW.email;
  END IF;
  RETURN NEW;
END;
$$;

-- Profiles are made by the sign-up trigger (handle_new_user, definer) and by nothing else: no screen or function inserts one with the person's own token.
DROP POLICY IF EXISTS "Users can insert own profile" ON public.users;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4b. A deleted account's still-valid token cannot write
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_active_user()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT auth.uid() IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.deleted_at IS NOT NULL)
$$;

-- Per statement, so it costs one primary-key look-up whatever the number of rows. It covers direct writes and every definer function alike (auth.uid() is the caller's
-- in both). The system (no signed-in person) is never affected.
CREATE OR REPLACE FUNCTION public.refuse_deleted_account()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.deleted_at IS NOT NULL) THEN
    RAISE EXCEPTION 'This account has been deleted.' USING ERRCODE = '42501', HINT = 'account_deleted';
  END IF;
  RETURN NULL;
END
$$;

-- Owner only. Puts the guard on every table of the public schema that does not have it yet; returns how many it added. Run it again after adding a table.
CREATE OR REPLACE FUNCTION public.attach_deleted_account_guards()
RETURNS integer
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  r record;
  v_n integer := 0;
BEGIN
  FOR r IN
    SELECT c.oid, c.relname FROM pg_class c
     WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p') AND NOT c.relispartition
       AND NOT EXISTS (SELECT 1 FROM pg_trigger g WHERE g.tgrelid = c.oid AND g.tgname = 'aa_refuse_deleted_account')
     ORDER BY c.relname
  LOOP
    EXECUTE format('CREATE TRIGGER aa_refuse_deleted_account BEFORE INSERT OR UPDATE OR DELETE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION public.refuse_deleted_account()', r.relname);
    v_n := v_n + 1;
  END LOOP;
  RETURN v_n;
END
$$;

-- receipt and avatar uploads go straight to storage, which has its own tables
DO $$
BEGIN
  IF to_regclass('storage.objects') IS NOT NULL THEN
    DROP POLICY IF EXISTS deleted_account_no_upload ON storage.objects;
    CREATE POLICY deleted_account_no_upload ON storage.objects AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (public.is_active_user());
    DROP POLICY IF EXISTS deleted_account_no_overwrite ON storage.objects;
    CREATE POLICY deleted_account_no_overwrite ON storage.objects AS RESTRICTIVE FOR UPDATE TO authenticated USING (public.is_active_user());
  END IF;
END
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4c. A deleted account cannot be charged: its existing shares stay, nothing new is put on it
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._account_is_deleted(p_user uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_user AND u.deleted_at IS NOT NULL)
$$;

-- "Undo" of a deleted expense puts back exactly what was there: the delete's history row is what allows it.
CREATE OR REPLACE FUNCTION public.guard_deleted_money()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_new jsonb := to_jsonb(NEW);
  v_old jsonb := CASE WHEN TG_OP = 'UPDATE' THEN to_jsonb(OLD) END;
  v_who uuid;
  v_had numeric;
  v_net bigint;
  v_base text;
  v_refused boolean := false;
BEGIN
  IF TG_TABLE_NAME = 'expenses' THEN
    FOR v_who IN
      SELECT x.u FROM (
        SELECT (v_new ->> 'paid_by')::uuid AS u WHERE v_old IS NULL OR v_new ->> 'paid_by' IS DISTINCT FROM v_old ->> 'paid_by'
        UNION
        SELECT p::uuid FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(v_new -> 'participant_ids') = 'array' THEN v_new -> 'participant_ids' ELSE '[]'::jsonb END) p
         WHERE v_old IS NULL OR NOT coalesce(v_old -> 'participant_ids' @> to_jsonb(p), false)
      ) x
    LOOP
      IF public._account_is_deleted(v_who) AND NOT (v_old IS NULL AND EXISTS (
           SELECT 1 FROM public.expense_history h WHERE h.expense_id = (v_new ->> 'id')::uuid AND h.action = 'delete'
              AND (h.before ->> 'paid_by' = v_who::text OR coalesce(h.before -> 'participant_ids' @> to_jsonb(v_who::text), false)))) THEN
        v_refused := true;
      END IF;
    END LOOP;
  ELSIF TG_TABLE_NAME = 'expense_splits' THEN
    v_who := (v_new ->> 'user_id')::uuid;
    IF public._account_is_deleted(v_who) THEN
      SELECT s.amount INTO v_had FROM public.expense_splits s WHERE s.expense_id = (v_new ->> 'expense_id')::uuid AND s.user_id = v_who;
      IF v_had IS NULL THEN
        SELECT (x ->> 'amount')::numeric INTO v_had FROM public.expense_history h, jsonb_array_elements(coalesce(h.before -> 'splits', '[]'::jsonb)) x
         WHERE h.expense_id = (v_new ->> 'expense_id')::uuid AND h.action = 'delete' AND x ->> 'user_id' = v_who::text ORDER BY h.at DESC LIMIT 1;
      END IF;
      -- one penny of room: an equal split saved again may move the odd penny
      v_refused := v_had IS NULL OR (v_new ->> 'amount')::numeric > v_had + 0.01;
    END IF;
  ELSIF TG_TABLE_NAME = 'settlements' THEN
    -- a payment is allowed only where it moves a deleted account's balance towards zero (settling what is left), never where it puts something on it
    FOREACH v_who IN ARRAY ARRAY[(v_new ->> 'from_user_id')::uuid, (v_new ->> 'to_user_id')::uuid] LOOP
      IF public._account_is_deleted(v_who) THEN
        SELECT b.net_minor INTO v_net FROM public.trip_participant_balance_minor((v_new ->> 'trip_id')::uuid, v_who) b;
        SELECT coalesce(t.base_currency, 'GBP') INTO v_base FROM public.trips t WHERE t.id = (v_new ->> 'trip_id')::uuid;
        IF v_who = (v_new ->> 'from_user_id')::uuid THEN
          v_net := -v_net;   -- what they still owe
        END IF;
        IF coalesce(v_net, 0) <= 0 OR (coalesce(v_new ->> 'currency', v_base) = v_base
             AND (v_new ->> 'amount')::numeric * power(10::numeric, public.currency_exponent(v_base)) > v_net + 1) THEN
          v_refused := true;
        END IF;
      END IF;
    END LOOP;
  ELSE   -- settlement_carryovers: a new line between two trips
    v_refused := public._account_is_deleted((v_new ->> 'from_user_id')::uuid) OR public._account_is_deleted((v_new ->> 'to_user_id')::uuid);
  END IF;
  IF v_refused THEN
    RAISE EXCEPTION 'That person has deleted their account, so nothing new can be put on them. What they already had stays as it is: leave them out, or keep their share the same.'
      USING ERRCODE = 'P0001', HINT = 'account_deleted';
  END IF;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS guard_deleted_money ON public.expenses;
CREATE TRIGGER guard_deleted_money BEFORE INSERT OR UPDATE OF paid_by, participant_ids ON public.expenses FOR EACH ROW EXECUTE FUNCTION public.guard_deleted_money();
DROP TRIGGER IF EXISTS guard_deleted_money ON public.expense_splits;
CREATE TRIGGER guard_deleted_money BEFORE INSERT OR UPDATE OF amount, user_id ON public.expense_splits FOR EACH ROW EXECUTE FUNCTION public.guard_deleted_money();
DROP TRIGGER IF EXISTS guard_deleted_money ON public.settlements;
CREATE TRIGGER guard_deleted_money BEFORE INSERT ON public.settlements FOR EACH ROW EXECUTE FUNCTION public.guard_deleted_money();
DROP TRIGGER IF EXISTS guard_deleted_money ON public.settlement_carryovers;
CREATE TRIGGER guard_deleted_money BEFORE INSERT ON public.settlement_carryovers FOR EACH ROW EXECUTE FUNCTION public.guard_deleted_money();

-- Receipt claims are limited to the people "tagged" on a receipt, and leftovers are shared among them. Body of 20261126090000 plus the last condition.
CREATE OR REPLACE FUNCTION public._receipt_tagged(p_expense_id uuid)
RETURNS uuid[]
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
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
    -- a deleted account takes no NEW share of a receipt: it stays on it only as the payer, or where it already holds a claim
    AND NOT EXISTS (
      SELECT 1 FROM public.users gone
      WHERE gone.id = s.uid AND gone.deleted_at IS NOT NULL
        AND s.uid IS DISTINCT FROM (SELECT e3.paid_by FROM public.expenses e3 WHERE e3.id = p_expense_id)
        AND NOT EXISTS (SELECT 1 FROM public.expense_item_claims c3 WHERE c3.expense_id = p_expense_id AND c3.user_id = s.uid))
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. Why an account cannot be deleted yet
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._account_trip_ids(p_user uuid)
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT x.trip_id FROM (
    SELECT trip_id FROM public.trip_participants WHERE user_id = p_user
    UNION SELECT trip_id FROM public.expenses WHERE paid_by = p_user
    UNION SELECT e.trip_id FROM public.expense_splits s JOIN public.expenses e ON e.id = s.expense_id WHERE s.user_id = p_user
    UNION SELECT e.trip_id FROM public.expense_item_claims c JOIN public.expenses e ON e.id = c.expense_id WHERE c.user_id = p_user
    UNION SELECT trip_id FROM public.settlements WHERE from_user_id = p_user OR to_user_id = p_user
    UNION SELECT trip_id FROM public.settlement_carryovers WHERE from_user_id = p_user OR to_user_id = p_user
  ) x WHERE x.trip_id IS NOT NULL
$$;

-- A test account no real person depends on: flagged, and every trip it is on holds only test accounts and site admins (or is itself flagged as a test trip).
CREATE OR REPLACE FUNCTION public._account_is_test_only(p_user uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT coalesce((SELECT u.is_test FROM public.users u WHERE u.id = p_user), false)
     AND NOT EXISTS (
       SELECT 1 FROM public._account_trip_ids(p_user) AS a(trip_id) JOIN public.trips t ON t.id = a.trip_id
        WHERE coalesce((to_jsonb(t) ->> 'is_test')::boolean, false) IS NOT TRUE
          AND EXISTS (SELECT 1 FROM public.trip_participants o JOIN public.users u ON u.id = o.user_id
                       WHERE o.trip_id = t.id AND o.user_id <> p_user AND NOT u.is_test AND u.role::text <> 'admin' AND u.deleted_at IS NULL))
$$;

CREATE OR REPLACE FUNCTION public._account_blockers(p_user uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_out jsonb := '[]'::jsonb;
  r record;
  b record;
BEGIN
  IF public.is_admin(p_user) THEN
    IF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.role::text = 'admin' AND u.id <> p_user AND u.deleted_at IS NULL) THEN
      v_out := v_out || jsonb_build_object('kind', 'only_admin');
    ELSE
      v_out := v_out || jsonb_build_object('kind', 'admin_role');
    END IF;
  END IF;

  IF public._account_is_test_only(p_user) THEN
    RETURN v_out;
  END IF;

  FOR r IN
    SELECT t.id, t.name, t.base_currency, t.end_date, t.status::text AS status, to_jsonb(t) ->> 'archived_at' AS archived_at, t.settlement_snapshot IS NOT NULL AS frozen
      FROM public.trips t WHERE t.id IN (SELECT public._account_trip_ids(p_user)) ORDER BY t.start_date, t.id
  LOOP
    IF r.status IS DISTINCT FROM 'trip_completed' AND r.end_date >= CURRENT_DATE AND r.archived_at IS NULL
       AND EXISTS (SELECT 1 FROM public.trip_participants p WHERE p.trip_id = r.id AND p.user_id = p_user AND p.active AND p.role::text = 'organizer')
       AND NOT EXISTS (SELECT 1 FROM public.trip_participants o WHERE o.trip_id = r.id AND o.user_id <> p_user AND o.active AND o.role::text = 'organizer')
       AND EXISTS (SELECT 1 FROM public.trip_participants o WHERE o.trip_id = r.id AND o.user_id <> p_user AND o.active) THEN
      v_out := v_out || jsonb_build_object('kind', 'last_organiser', 'trip_id', r.id, 'trip_name', r.name);
    END IF;

    SELECT * INTO b FROM public.trip_participant_balance_minor(r.id, p_user);
    IF coalesce(b.unconvertible_expenses, 0) > 0 THEN
      v_out := v_out || jsonb_build_object('kind', 'balance_unknown', 'trip_id', r.id, 'trip_name', r.name, 'archived', r.archived_at IS NOT NULL);
    ELSIF abs(coalesce(b.net_minor, 0)) > 1 THEN
      v_out := v_out || jsonb_build_object('kind', 'balance', 'trip_id', r.id, 'trip_name', r.name, 'amount_minor', b.net_minor, 'currency', coalesce(r.base_currency, 'GBP'),
                                           'archived', r.archived_at IS NOT NULL);
    END IF;

    -- money on its way: somebody said they paid and nobody has confirmed it (confirming works on frozen and archived trips too)
    IF EXISTS (SELECT 1 FROM public.settlements x WHERE x.trip_id = r.id AND (x.from_user_id = p_user OR x.to_user_id = p_user) AND x.status = 'marked_paid') THEN
      v_out := v_out || jsonb_build_object('kind', 'open_payment', 'trip_id', r.id, 'trip_name', r.name);
    END IF;

    -- a receipt they can still answer. Past its deadline, or on a frozen or archived trip, answering is refused, so it must not stand in the way for good.
    IF r.archived_at IS NULL AND NOT r.frozen AND EXISTS (SELECT 1 FROM public.expenses e
                WHERE e.trip_id = r.id AND e.paid_by <> p_user AND e.claims_sent_at IS NOT NULL AND e.claims_closed_at IS NULL AND p_user = ANY (e.participant_ids)
                  AND (e.claim_deadline IS NULL OR e.claim_deadline > now())
                  AND NOT EXISTS (SELECT 1 FROM public.expense_claim_responses x WHERE x.expense_id = e.id AND x.user_id = p_user)) THEN
      v_out := v_out || jsonb_build_object('kind', 'open_receipt', 'trip_id', r.id, 'trip_name', r.name);
    END IF;
  END LOOP;
  RETURN v_out;
END
$$;

CREATE OR REPLACE FUNCTION public.account_deletion_check()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_deleted timestamptz;
  v_started boolean;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;
  SELECT u.deleted_at INTO v_deleted FROM public.users u WHERE u.id = v_uid;
  v_started := EXISTS (SELECT 1 FROM public.account_deletions d WHERE d.user_id = v_uid AND d.finished_at IS NULL);
  IF v_deleted IS NOT NULL THEN
    RETURN jsonb_build_object('deleted', true, 'in_progress', v_started, 'blockers', '[]'::jsonb);   -- anonymised, but the sign-in account is still open: finish it
  END IF;
  RETURN jsonb_build_object('deleted', false, 'in_progress', v_started, 'blockers', public._account_blockers(v_uid));
END
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. Delete (anonymise) an account. Service role only: the delete-account edge function has verified who is asking.
-- ---------------------------------------------------------------------------------------------------------------------
-- Receipt files this person uploaded that must stay: an expense, booking or restorable (30 days) deleted expense still points at them.
CREATE OR REPLACE FUNCTION public._account_kept_receipts(p_user uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT coalesce(jsonb_agg(DISTINCT x.u), '[]'::jsonb) FROM (
    SELECT e.receipt_url AS u FROM public.expenses e WHERE position(p_user::text || '/' IN e.receipt_url) > 0
    UNION ALL SELECT b.document_url FROM public.bookings b WHERE position(p_user::text || '/' IN b.document_url) > 0
    UNION ALL SELECT h.before ->> 'receipt_url' FROM public.expense_history h
      WHERE h.action = 'delete' AND h.at > now() - interval '30 days' AND position(p_user::text || '/' IN h.before ->> 'receipt_url') > 0
  ) x
$$;

-- May p_actor delete p_user? The person themself; or a site admin, for a test account or to finish a deletion whose data is already gone. NULL = yes. Internal.
CREATE OR REPLACE FUNCTION public._account_refusal(p_user uuid, p_actor uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_row public.users%ROWTYPE;
BEGIN
  IF p_user IS NULL OR p_actor IS NULL THEN
    RAISE EXCEPTION 'Who to delete and who is asking are required' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_row FROM public.users u WHERE u.id = p_user;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'blockers', jsonb_build_array(jsonb_build_object('kind', 'not_found')));
  END IF;
  IF p_actor <> p_user THEN
    IF NOT coalesce(public.is_admin(p_actor), false) THEN
      RAISE EXCEPTION 'Only the site admin can delete another account' USING ERRCODE = '42501', HINT = 'forbidden';
    END IF;
    IF v_row.deleted_at IS NULL AND NOT v_row.is_test THEN
      RETURN jsonb_build_object('ok', false, 'blockers', jsonb_build_array(jsonb_build_object('kind', 'not_test_account')));
    END IF;
  END IF;
  RETURN NULL;
END
$$;

-- Step 1 of a deletion: check, and record that it has started BEFORE anything is removed. Refused = no record (and a record of an attempt that removed nothing is
-- cleared). Service role only.
CREATE OR REPLACE FUNCTION public.begin_account_deletion(p_user uuid, p_actor uuid)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_refusal jsonb := public._account_refusal(p_user, p_actor);
  v_deleted timestamptz;
  v_blockers jsonb;
BEGIN
  IF v_refusal IS NOT NULL THEN
    RETURN v_refusal;
  END IF;
  SELECT u.deleted_at INTO v_deleted FROM public.users u WHERE u.id = p_user;
  IF v_deleted IS NULL THEN
    v_blockers := public._account_blockers(p_user);
    IF jsonb_array_length(v_blockers) > 0 THEN
      DELETE FROM public.account_deletions d WHERE d.user_id = p_user AND d.data_removed_at IS NULL;
      RETURN jsonb_build_object('ok', false, 'blockers', v_blockers);
    END IF;
  END IF;
  INSERT INTO public.account_deletions AS d (user_id, requested_by, actor) VALUES (p_user, CASE WHEN p_actor = p_user THEN 'self' ELSE 'admin' END, p_actor)
  ON CONFLICT (user_id) DO UPDATE SET attempts = d.attempts + 1, failed_step = NULL;
  RETURN jsonb_build_object('ok', true);
END
$$;

-- What happened to a later step: 'data', 'files' or 'sign_in'. A successful 'sign_in' closes the record. Service role only.
CREATE OR REPLACE FUNCTION public.note_account_deletion(p_user uuid, p_step text, p_ok boolean)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF p_step IS NULL OR p_step NOT IN ('data', 'files', 'sign_in') OR p_ok IS NULL THEN
    RAISE EXCEPTION 'Unknown step' USING ERRCODE = '22023';
  END IF;
  UPDATE public.account_deletions d SET
      failed_step = CASE WHEN p_ok THEN NULL ELSE p_step END,
      files_removed_at = CASE WHEN p_ok AND p_step = 'files' THEN now() ELSE d.files_removed_at END,
      finished_at = CASE WHEN p_ok AND p_step = 'sign_in' AND d.data_removed_at IS NOT NULL THEN now() ELSE d.finished_at END
   WHERE d.user_id = p_user;
END
$$;

CREATE OR REPLACE FUNCTION public.delete_account(p_user uuid, p_actor uuid)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_row public.users%ROWTYPE;
  v_refusal jsonb := public._account_refusal(p_user, p_actor);
  v_blockers jsonb;
  v_trips uuid[];
  v_trip uuid;
  v_old_full text;
  v_gone constant text := 'Deleted member';
BEGIN
  IF v_refusal IS NOT NULL THEN
    RETURN v_refusal;
  END IF;

  SELECT coalesce(array_agg(x.id ORDER BY x.id), ARRAY[]::uuid[]) INTO v_trips FROM public._account_trip_ids(p_user) AS x(id);
  -- the lock every money write takes, then the trip rows (the last-organiser guard's lock), always in trip order, and only then the person's row: the same order
  -- as saving an expense (trip, then the payer's key)
  FOREACH v_trip IN ARRAY v_trips LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended('settlement_freeze:' || v_trip::text, 0));
  END LOOP;
  PERFORM 1 FROM public.trips t WHERE t.id = ANY (v_trips) ORDER BY t.id FOR NO KEY UPDATE;
  SELECT * INTO v_row FROM public.users u WHERE u.id = p_user FOR UPDATE;

  IF v_row.deleted_at IS NOT NULL THEN
    INSERT INTO public.account_deletions AS d (user_id, requested_by, actor, data_removed_at)
    VALUES (p_user, CASE WHEN p_actor = p_user THEN 'self' ELSE 'admin' END, p_actor, v_row.deleted_at)
    ON CONFLICT (user_id) DO UPDATE SET data_removed_at = coalesce(d.data_removed_at, excluded.data_removed_at);
    RETURN jsonb_build_object('ok', true, 'already', true, 'kept_receipts', public._account_kept_receipts(p_user));
  END IF;

  v_blockers := public._account_blockers(p_user);
  IF jsonb_array_length(v_blockers) > 0 THEN
    RETURN jsonb_build_object('ok', false, 'blockers', v_blockers);
  END IF;

  -- archived trips are read-only to people; this is the system taking one person off them (the archive guard's own escape hatch, for this transaction only)
  PERFORM set_config('app.trip_lifecycle', '1', true);

  v_old_full := nullif(btrim(v_row.full_name), '');

  -- stored copies of the name in payment activity lines
  UPDATE public.activity_feed a SET
      entity = CASE WHEN v_old_full IS NOT NULL AND a.entity ? 'label'
                    THEN jsonb_set(a.entity, '{label}', to_jsonb(replace(a.entity ->> 'label', v_old_full, v_gone))) ELSE a.entity END,
      metadata = a.metadata
        || CASE WHEN a.metadata ->> 'payer_id' = p_user::text AND a.metadata ? 'payer_name' THEN jsonb_build_object('payer_name', v_gone) ELSE '{}'::jsonb END
        || CASE WHEN a.metadata ->> 'receiver_id' = p_user::text AND a.metadata ? 'receiver_name' THEN jsonb_build_object('receiver_name', v_gone) ELSE '{}'::jsonb END
   WHERE a.trip_id = ANY (v_trips) AND a.entity ->> 'type' = 'settlement'
     AND (a.metadata ->> 'payer_id' = p_user::text OR a.metadata ->> 'receiver_id' = p_user::text
          OR EXISTS (SELECT 1 FROM public.settlements s WHERE s.id::text = a.entity ->> 'id' AND (s.from_user_id = p_user OR s.to_user_id = p_user)));

  -- answers and votes on questions that are still open stop counting; decided questions keep their history
  DELETE FROM public.option_votes v USING public.options o, public.planning_sections s
   WHERE v.user_id = p_user AND o.id = v.option_id AND s.id = o.section_id AND s.status::text <> 'completed';
  DELETE FROM public.selections v USING public.options o, public.planning_sections s
   WHERE v.user_id = p_user AND o.id = v.option_id AND s.id = o.section_id AND s.status::text <> 'completed';
  DELETE FROM public.question_passes q USING public.planning_sections s WHERE q.user_id = p_user AND s.id = q.section_id AND s.status::text <> 'completed';

  -- to-dos go back to "anyone"
  UPDATE public.trip_actions SET assigned_to = NULL, who_mode = 'anyone' WHERE assigned_to = p_user AND completed_at IS NULL;
  UPDATE public.trip_checklists SET assigned_to = NULL WHERE assigned_to = p_user AND done IS NOT TRUE;
  DELETE FROM public.trip_action_reminders WHERE user_id = p_user;

  -- travel and plans that were theirs alone; on shared ones they are taken off the list
  DELETE FROM public.trip_timeline_events WHERE participant_ids = ARRAY[p_user];
  UPDATE public.trip_timeline_events SET participant_ids = array_remove(participant_ids, p_user) WHERE p_user = ANY (participant_ids);

  -- private things
  DELETE FROM public.chat_actions WHERE user_id = p_user;
  DELETE FROM public.trip_chat_messages WHERE thread_user_id = p_user OR user_id = p_user;
  DELETE FROM public.trip_chat_threads WHERE user_id = p_user;
  DELETE FROM public.ai_proposals WHERE created_by = p_user AND status = 'pending';
  UPDATE public.ai_proposals SET source_text = NULL WHERE created_by = p_user;
  UPDATE public.ai_usage SET user_id = NULL WHERE user_id = p_user;
  UPDATE public.client_errors SET user_id = NULL WHERE user_id = p_user;
  DELETE FROM public.ai_budget_reservations WHERE user_id = p_user;
  DELETE FROM public.rate_limits WHERE user_id = p_user;
  DELETE FROM public.announcement_dismissals WHERE user_id = p_user;
  DELETE FROM public.notifications WHERE user_id = p_user;
  DELETE FROM public.payment_confirm_tokens WHERE receiver_id = p_user;
  DELETE FROM public.receipt_claim_tokens WHERE user_id = p_user;
  UPDATE public.admin_audit_log SET detail = NULL WHERE target_user_id = p_user;

  -- tables of other packages in the same release, which may or may not be there: private calendar links and structured payment details
  IF to_regclass('public.calendar_feed_links') IS NOT NULL THEN
    EXECUTE 'DELETE FROM public.calendar_feed_links WHERE user_id = $1' USING p_user;
  END IF;

  -- invite links they made are switched off
  UPDATE public.invitations SET status = 'expired', revoked_at = now(), revoked_by = p_actor, expires_at = least(coalesce(expires_at, now()), now())
   WHERE created_by = p_user AND revoked_at IS NULL AND status::text <> 'completed';

  -- off every unfinished trip the way "Leave trip" does it (places freed, to-dos released, the activity line). Where leaving refuses (the only organiser of a trip
  -- nobody else is on, or a test account removed with money on it) the update below still takes the place away. Finished trips keep the place.
  FOR v_trip IN
    SELECT p.trip_id FROM public.trip_participants p JOIN public.trips t ON t.id = p.trip_id
     WHERE p.user_id = p_user AND p.active AND t.status::text <> 'trip_completed' AND t.end_date >= CURRENT_DATE ORDER BY p.trip_id
  LOOP
    PERFORM public._do_leave(v_trip, p_user);
  END LOOP;
  PERFORM set_config('app.trip_lifecycle', '1', true);   -- _do_leave switches it off again

  -- memberships: off every unfinished trip; finished trips keep the place (the history reads as it was, under the new name). The role is left alone: an inactive
  -- place carries no rights, and the role guard refuses changes made without a signed-in organiser.
  UPDATE public.trip_participants p SET
      active = CASE WHEN t.status::text = 'trip_completed' OR t.end_date < CURRENT_DATE THEN p.active ELSE false END,
      confirmation_note = NULL, conditional_type = 'none', conditional_date = NULL, conditional_user_ids = NULL,
      waitlist_offer_expires_at = NULL, reminders_muted = true
    FROM public.trips t WHERE t.id = p.trip_id AND p.user_id = p_user;

  -- the row everybody else reads (the name trigger above updates frozen balance snapshots)
  UPDATE public.users SET
      full_name = v_gone, first_name = v_gone, last_name = NULL, email = 'deleted-' || id::text || '@deleted.invalid',
      avatar_url = NULL, avatar_data = jsonb_build_object('emoji', '👤', 'accessory', NULL, 'bgColor', '#9ca3af'),
      payment_details = NULL, email_notifications_enabled = false, time_zone = NULL, time_zone_manual = false, deleted_at = now()
   WHERE id = p_user;

  -- after the row above on purpose: emptying payment_details fires the payment package's "details changed" trigger, which would put a row straight back
  IF to_regclass('public.payment_handles') IS NOT NULL THEN
    EXECUTE 'DELETE FROM public.payment_handles WHERE user_id = $1' USING p_user;
  END IF;

  INSERT INTO public.account_deletions AS d (user_id, requested_by, actor, data_removed_at)
  VALUES (p_user, CASE WHEN p_actor = p_user THEN 'self' ELSE 'admin' END, p_actor, now())
  ON CONFLICT (user_id) DO UPDATE SET data_removed_at = now(), failed_step = NULL;

  PERFORM set_config('app.trip_lifecycle', '', true);
  RETURN jsonb_build_object('ok', true, 'already', false, 'kept_receipts', public._account_kept_receipts(p_user));
END
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 7. People to add: not deleted accounts (body of 20261222140000 plus one condition)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.list_addable_people(p_trip_id uuid)
 RETURNS TABLE(id uuid, full_name text, first_name text, last_name text, avatar_url text, avatar_data jsonb, was_removed boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $$
#variable_conflict use_column
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;
  PERFORM public._assert_active_manager(p_trip_id, v_uid);
  RETURN QUERY
  SELECT u.id, u.full_name, u.first_name, u.last_name, u.avatar_url, u.avatar_data,
         EXISTS (SELECT 1 FROM public.trip_participants r WHERE r.trip_id = p_trip_id AND r.user_id = u.id AND NOT r.active)
  FROM public.users u
  WHERE u.deleted_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM public.trip_participants a WHERE a.trip_id = p_trip_id AND a.user_id = u.id AND a.active)
    AND (
      public.is_admin(v_uid)
      OR EXISTS (
        SELECT 1 FROM public.trip_participants mine
        JOIN public.trip_participants theirs ON theirs.trip_id = mine.trip_id
        WHERE mine.user_id = v_uid AND mine.active AND theirs.user_id = u.id AND theirs.active
      )
    )
  ORDER BY lower(coalesce(nullif(btrim(u.full_name), ''), nullif(btrim(u.first_name), ''), 'zzz')), u.id;
END
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 8. The device's time zone does not overwrite one the person chose (body of 20261221110000 plus the manual check)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_my_time_zone(p_tz text)
RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_tz text := nullif(btrim(p_tz), '');
  v_old text;
  v_manual boolean;
  v_deleted timestamptz;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'You need to be signed in.' USING ERRCODE = '42501', HINT = 'not_signed_in';
  END IF;
  IF v_tz IS NOT NULL AND NOT public._is_valid_time_zone(v_tz) THEN
    RAISE EXCEPTION 'That time zone is not one we know. Pick it from the list (for example Europe/London or Asia/Tokyo).' USING ERRCODE = '22023', HINT = 'bad_time_zone';
  END IF;
  SELECT u.time_zone, u.time_zone_manual, u.deleted_at INTO v_old, v_manual, v_deleted FROM public.users u WHERE u.id = v_uid;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Your profile could not be found.' USING ERRCODE = '42501', HINT = 'no_profile';
  END IF;
  IF v_manual OR v_deleted IS NOT NULL THEN
    RETURN v_old;
  END IF;
  IF v_old IS DISTINCT FROM v_tz THEN
    UPDATE public.users u SET time_zone = v_tz WHERE u.id = v_uid;
  END IF;
  RETURN v_tz;
END
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Grants (explicit)
-- ---------------------------------------------------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.guard_account_columns() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.guard_deleted_participant() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sync_snapshot_names() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.guard_profile_delete() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.handle_user_email_changed() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.refuse_deleted_account() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.attach_deleted_account_guards() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.guard_deleted_money() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._account_is_deleted(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._receipt_tagged(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._account_refusal(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.is_active_user() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_active_user() TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.begin_account_deletion(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.begin_account_deletion(uuid, uuid) TO service_role;
REVOKE ALL ON FUNCTION public.note_account_deletion(uuid, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.note_account_deletion(uuid, text, boolean) TO service_role;
REVOKE ALL ON FUNCTION public._account_trip_ids(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._account_is_test_only(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._account_blockers(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._account_kept_receipts(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.delete_account(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_account(uuid, uuid) TO service_role;
REVOKE ALL ON FUNCTION public.account_deletion_check() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.account_deletion_check() TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.list_addable_people(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_addable_people(uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.set_my_time_zone(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_my_time_zone(text) TO authenticated, service_role;

-- last, so every table this file makes has it
SELECT public.attach_deleted_account_guards();

NOTIFY pgrst, 'reload schema';
-- ===== END MIGRATION =====

DO $rh$
DECLARE
  v_trip constant uuid := '17c173d4-4200-461c-bd1c-c34d995e2210';
  a uuid := gen_random_uuid();
  b uuid := gen_random_uuid();
  c uuid := gen_random_uuid();
  v_exp uuid;
  v_base text;
  v_before text;
  v_after text;
  v_r jsonb;
  v_out jsonb := '[]'::jsonb;
  v_ok boolean;
  v_fail boolean := false;
  v_msg text;
  p uuid;
BEGIN
  BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.trips WHERE id = v_trip) THEN
      RAISE EXCEPTION 'test trip not found';
    END IF;
    SELECT base_currency INTO v_base FROM public.trips WHERE id = v_trip;
    v_out := v_out || jsonb_build_object(
      'sign_in_key_unchanged', (SELECT fk FROM _before) = (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'users_id_fkey' AND conrelid = 'public.users'::regclass),
      'nothing_added_to_sign_in_table', (SELECT auth_triggers FROM _before) = (SELECT count(*) FROM pg_trigger WHERE tgrelid = 'auth.users'::regclass),
      'every_table_guarded', NOT EXISTS (SELECT 1 FROM pg_class k WHERE k.relnamespace = 'public'::regnamespace AND k.relkind IN ('r', 'p') AND NOT k.relispartition
                                          AND NOT EXISTS (SELECT 1 FROM pg_trigger g WHERE g.tgrelid = k.oid AND g.tgname = 'aa_refuse_deleted_account')));

    FOREACH p IN ARRAY ARRAY[a, b, c] LOOP
      INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES (p, 'rehearsal-' || p::text || '@example.invalid', '{"full_name":"Re Hearsal","first_name":"Re"}');
    END LOOP;
    INSERT INTO public.trip_participants (trip_id, user_id, role, active) VALUES (v_trip, a, 'participant', true), (v_trip, b, 'participant', true);
    INSERT INTO public.expenses (trip_id, paid_by, amount, currency, description) VALUES (v_trip, b, 20, v_base, 'rehearsal') RETURNING id INTO v_exp;
    INSERT INTO public.expense_splits (expense_id, user_id, amount) VALUES (v_exp, a, 10), (v_exp, b, 10);

    v_r := public.begin_account_deletion(a, a);
    v_out := v_out || jsonb_build_object('refused_while_owing', (v_r ->> 'ok') = 'false' AND v_r -> 'blockers' @> '[{"kind":"balance"}]',
      'refusal_records_nothing', NOT EXISTS (SELECT 1 FROM public.account_deletions WHERE user_id = a));
    INSERT INTO public.settlements (trip_id, from_user_id, to_user_id, amount, currency, status, created_by, settled_at) VALUES (v_trip, a, b, 10, v_base, 'confirmed', a, now());
    SELECT coalesce(jsonb_agg(to_jsonb(l) ORDER BY l.user_id), '[]')::text INTO v_before FROM public.trip_ledger_minor(v_trip) l;
    v_r := public.begin_account_deletion(a, a);
    v_out := v_out || jsonb_build_object('recorded_before_anything', (v_r ->> 'ok') = 'true' AND EXISTS (SELECT 1 FROM public.account_deletions WHERE user_id = a AND data_removed_at IS NULL));
    v_r := public.delete_account(a, a);
    SELECT coalesce(jsonb_agg(to_jsonb(l) ORDER BY l.user_id), '[]')::text INTO v_after FROM public.trip_ledger_minor(v_trip) l;
    v_out := v_out || jsonb_build_object('deleted', (v_r ->> 'ok') = 'true', 'balances_unchanged', v_before <> '[]' AND v_before = v_after,
      'anonymous', EXISTS (SELECT 1 FROM public.users WHERE id = a AND full_name = 'Deleted member' AND deleted_at IS NOT NULL),
      'data_step_recorded', EXISTS (SELECT 1 FROM public.account_deletions WHERE user_id = a AND data_removed_at IS NOT NULL AND finished_at IS NULL));

    -- what Auth's soft delete writes: the row stays, the address is replaced, deleted_at is set
    UPDATE auth.users SET email = 'rehearsal-hash-' || a::text, deleted_at = now() WHERE id = a;
    v_out := v_out || jsonb_build_object('soft_delete_leaves_profile_alone',
      EXISTS (SELECT 1 FROM public.users WHERE id = a AND email = 'deleted-' || a::text || '@deleted.invalid')
      AND EXISTS (SELECT 1 FROM public.expense_splits WHERE expense_id = v_exp AND user_id = a));
    PERFORM public.note_account_deletion(a, 'sign_in', true);
    v_out := v_out || jsonb_build_object('record_closed', EXISTS (SELECT 1 FROM public.account_deletions WHERE user_id = a AND finished_at IS NOT NULL));

    FOREACH p IN ARRAY ARRAY[a, b] LOOP
      v_ok := false;
      BEGIN
        DELETE FROM auth.users WHERE id = p;
      EXCEPTION WHEN foreign_key_violation THEN
        v_ok := EXISTS (SELECT 1 FROM public.users WHERE id = p) AND EXISTS (SELECT 1 FROM public.expenses WHERE id = v_exp);
      END;
      v_out := v_out || jsonb_build_object(CASE WHEN p = a THEN 'hard_delete_of_deleted_refused' ELSE 'hard_delete_of_payer_refused' END, v_ok);
    END LOOP;

    v_ok := false;
    BEGIN
      INSERT INTO public.expenses (trip_id, paid_by, amount, currency, description) VALUES (v_trip, a, 5, v_base, 'rehearsal 2');
    EXCEPTION WHEN OTHERS THEN
      v_ok := SQLERRM LIKE '%deleted their account%';
    END;
    v_out := v_out || jsonb_build_object('deleted_cannot_be_charged', v_ok);

    -- the deleted account's old token
    PERFORM set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', a::text, true);
    v_ok := false;
    BEGIN
      SET LOCAL ROLE authenticated;
      UPDATE public.users SET full_name = 'Back' WHERE id = a;
    EXCEPTION WHEN insufficient_privilege THEN
      v_ok := true;
    END;
    RESET ROLE;
    v_out := v_out || jsonb_build_object('old_token_cannot_write', v_ok);

    -- a signed-in person whose profile is missing cannot make one (let alone an admin one)
    PERFORM set_config('request.jwt.claims', '', true);
    PERFORM set_config('request.jwt.claim.sub', '', true);
    DELETE FROM public.users WHERE id = c;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', c, 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', c::text, true);
    v_ok := false;
    BEGIN
      SET LOCAL ROLE authenticated;
      INSERT INTO public.users (id, email, role) VALUES (c, 'rehearsal-probe@example.invalid', 'admin');
    EXCEPTION WHEN insufficient_privilege THEN
      v_ok := true;
    END;
    RESET ROLE;
    v_out := v_out || jsonb_build_object('no_client_profile_insert', v_ok AND NOT EXISTS (SELECT 1 FROM public.users WHERE id = c));
    PERFORM set_config('request.jwt.claims', '', true);
    PERFORM set_config('request.jwt.claim.sub', '', true);
  EXCEPTION WHEN OTHERS THEN
    v_msg := SQLSTATE || ' ' || left(SQLERRM, 200);
    v_out := v_out || jsonb_build_object('error', v_msg);
  END;
  -- every recorded check must be exactly true (a NULL is a failure), and all 17 must have run; the words in an error message are never searched
  v_fail := v_msg IS NOT NULL
    OR EXISTS (SELECT 1 FROM jsonb_array_elements(v_out) o, jsonb_each(o.value) kv WHERE kv.value IS DISTINCT FROM 'true'::jsonb)
    OR (SELECT count(*) FROM jsonb_array_elements(v_out) o, jsonb_each(o.value)) <> 17;
  RAISE EXCEPTION 'REHEARSAL % %', CASE WHEN v_fail THEN 'FAIL' ELSE 'PASS' END, v_out::text;
END
$rh$;

ROLLBACK;
