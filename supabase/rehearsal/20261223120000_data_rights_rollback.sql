-- ROLLBACK for 20261223120000_data_rights.sql (package T4). Paste as ONE batch in the SQL editor.
-- There is nothing to undo in the sign-in schema: the migration never touched it, and users_id_fkey is as it always was.
-- Turn the delete-account function off (or delete it) FIRST: without these functions it only returns an error. Finish any deletion that is half done before that
-- (select count(*) from public.account_deletions where finished_at is null and data_removed_at is not null; should be 0).
-- KEPT on purpose: the columns (deleted_at, is_test, time_zone_manual), the account_deletions table, every anonymised row, and the two things that protect those
-- rows for as long as they exist: guard_profile_delete (without it, a hard delete of a deleted account's sign-in would cascade through other people's money) and
-- the "deleted_at IS NULL" condition in handle_user_email_changed.
-- A deleted account whose old token has not expired yet (at most an hour) can write again once the guards are gone.
-- list_addable_people and set_my_time_zone keep their new bodies (they behave the same as before for accounts that are not deleted or chosen by hand).
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $$
DECLARE
  r record;
BEGIN
  FOR r IN SELECT c.relname FROM pg_trigger g JOIN pg_class c ON c.oid = g.tgrelid WHERE g.tgname = 'aa_refuse_deleted_account' AND c.relnamespace = 'public'::regnamespace LOOP
    EXECUTE format('DROP TRIGGER aa_refuse_deleted_account ON public.%I', r.relname);
  END LOOP;
  IF to_regclass('storage.objects') IS NOT NULL THEN
    DROP POLICY IF EXISTS deleted_account_no_upload ON storage.objects;
    DROP POLICY IF EXISTS deleted_account_no_overwrite ON storage.objects;
  END IF;
END
$$;
DROP TRIGGER IF EXISTS guard_deleted_money ON public.expenses;
DROP TRIGGER IF EXISTS guard_deleted_money ON public.expense_splits;
DROP TRIGGER IF EXISTS guard_deleted_money ON public.settlements;
DROP TRIGGER IF EXISTS guard_deleted_money ON public.settlement_carryovers;
DROP TRIGGER IF EXISTS guard_account_columns ON public.users;
DROP TRIGGER IF EXISTS sync_snapshot_names ON public.users;
DROP TRIGGER IF EXISTS guard_deleted_participant ON public.trip_participants;

-- the receipt "tagged" list as 20261126090000 wrote it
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
$$;
REVOKE ALL ON FUNCTION public._receipt_tagged(uuid) FROM PUBLIC, anon, authenticated;

-- the live policy that was removed
DROP POLICY IF EXISTS "Users can insert own profile" ON public.users;
CREATE POLICY "Users can insert own profile" ON public.users FOR INSERT WITH CHECK (auth.uid() = id);

DROP FUNCTION IF EXISTS public.delete_account(uuid, uuid);
DROP FUNCTION IF EXISTS public.begin_account_deletion(uuid, uuid);
DROP FUNCTION IF EXISTS public.note_account_deletion(uuid, text, boolean);
DROP FUNCTION IF EXISTS public._account_refusal(uuid, uuid);
DROP FUNCTION IF EXISTS public.account_deletion_check();
DROP FUNCTION IF EXISTS public._account_blockers(uuid);
DROP FUNCTION IF EXISTS public._account_is_test_only(uuid);
DROP FUNCTION IF EXISTS public._account_kept_receipts(uuid);
DROP FUNCTION IF EXISTS public._account_trip_ids(uuid);
DROP FUNCTION IF EXISTS public.guard_deleted_money();
DROP FUNCTION IF EXISTS public._account_is_deleted(uuid);
DROP FUNCTION IF EXISTS public.refuse_deleted_account();
DROP FUNCTION IF EXISTS public.attach_deleted_account_guards();
DROP FUNCTION IF EXISTS public.is_active_user();
DROP FUNCTION IF EXISTS public.guard_account_columns();
DROP FUNCTION IF EXISTS public.sync_snapshot_names();
DROP FUNCTION IF EXISTS public.guard_deleted_participant();
NOTIFY pgrst, 'reload schema';
COMMIT;
