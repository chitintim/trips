SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- Editing and deleting an expense show in the activity feed.
--
-- WHAT THIS CHANGES, IN PLAIN WORDS
--   1. When a person edits or deletes an expense, one activity_feed line is written ("expense_edited" / "expense_deleted") with the expense's name and nothing else about
--      it: no amount, no people, no old or new values. It is written from expense_history, so every way of changing an expense is covered, the deployed app's included.
--      Nothing is written for: the system's own changes (no person signed in), the save that creates the expense, changes to fields a person does not edit (receipt
--      bookkeeping, links to a booking or a place), and a change that already writes its own line (items changed, "I wasn't there").
--      Putting a deleted expense back already writes a line (restore_expense).
--   2. Lines about an expense are read only by people who can read expenses: active members of the trip. Before, somebody who could open the trip without being on it
--      (its creator after leaving, a site admin) could read the names of expenses in the feed, though not the expenses.
--   3. Older lines for a newly asked question, stored like "added an option", are marked so that they read "asked the question".
--
-- BACKWARD COMPATIBLE: the deployed front end shows the two new kinds as "Something changed on the trip" and ignores the mark. The new front end works without this
-- migration (no edit or delete lines until it is applied). DEPENDS ON: 20261221120000 (expense_history). NOT on either lockdown.
-- ROLLBACK: supabase/rehearsal/20261230120000_expense_changes_in_activity_rollback.sql. RE-RUNNABLE.

DO $$
BEGIN
  IF to_regclass('public.expense_history') IS NULL OR to_regclass('public.activity_feed') IS NULL OR to_regprocedure('public.is_trip_participant(uuid,uuid)') IS NULL THEN
    RAISE EXCEPTION 'expense activity migration: expense_history, activity_feed or is_trip_participant() is missing; apply 20261221120000 first';
  END IF;
END
$$;

CREATE OR REPLACE FUNCTION public.log_expense_activity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  -- what a person can change on an expense. Everything else that moves on the row is bookkeeping.
  v_fields constant text[] := ARRAY['amount', 'currency', 'description', 'category', 'paid_by', 'payment_date', 'vendor_name', 'location', 'participant_ids', 'splits', 'fx_rate', 'receipt_url', 'receipt_date'];
  v_label text;
BEGIN
  -- fails open, as the history does: a lost line in the feed never stops somebody's change
  BEGIN
    IF NEW.actor IS NULL OR NEW.action NOT IN ('update', 'delete') OR NOT EXISTS (SELECT 1 FROM public.trips t WHERE t.id = NEW.trip_id) THEN
      RETURN NULL;
    END IF;
    IF NEW.action = 'delete' THEN
      v_label := NEW.before ->> 'description';
    ELSE
      IF NOT (coalesce(NEW.after, '{}'::jsonb) ?| v_fields) THEN
        RETURN NULL;
      END IF;
      -- "at" and "created_at" are both the transaction's time: rows that share it were written by one action
      IF EXISTS (SELECT 1 FROM public.expense_history h WHERE h.expense_id = NEW.expense_id AND h.action = 'create' AND h.at = NEW.at)
         OR EXISTS (SELECT 1 FROM public.activity_feed a WHERE a.trip_id = NEW.trip_id AND a.created_at = NEW.at AND a.entity ->> 'id' = NEW.expense_id::text
                    AND a.verb <> 'receipt_table_share_changed') THEN
        RETURN NULL;
      END IF;
      SELECT e.description INTO v_label FROM public.expenses e WHERE e.id = NEW.expense_id;
      IF NOT FOUND THEN
        RETURN NULL;
      END IF;
    END IF;
    INSERT INTO public.activity_feed (trip_id, actor, verb, entity, metadata)
    VALUES (NEW.trip_id, NEW.actor, CASE NEW.action WHEN 'delete' THEN 'expense_deleted' ELSE 'expense_edited' END,
            jsonb_build_object('type', 'expense', 'id', NEW.expense_id, 'label', v_label), '{}'::jsonb);
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'activity line not written (expense %, trip %): % [%]; the expense write was NOT blocked', NEW.expense_id, NEW.trip_id, SQLERRM, SQLSTATE;
  END;
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION public.log_expense_activity() FROM PUBLIC, anon, authenticated;

-- DEFERRED to the end of the transaction, so that a function which writes its own line after changing the expense has written it by now.
DROP TRIGGER IF EXISTS zz_log_expense_activity ON public.expense_history;
CREATE CONSTRAINT TRIGGER zz_log_expense_activity AFTER INSERT ON public.expense_history
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.log_expense_activity();

-- RESTRICTIVE: it only narrows what the existing "can view the trip" rule lets through.
DROP POLICY IF EXISTS "Expense lines are for those on the trip" ON public.activity_feed;
CREATE POLICY "Expense lines are for those on the trip" ON public.activity_feed AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((entity ->> 'type') IS DISTINCT FROM 'expense' OR public.is_trip_participant(trip_id, (SELECT auth.uid())));

-- A new question's line carries the question's own title; an idea added to it carries the idea's.
UPDATE public.activity_feed a SET metadata = coalesce(a.metadata, '{}'::jsonb) || '{"question": true}'::jsonb
  FROM public.planning_sections s
 WHERE a.verb = 'option_added' AND a.entity ->> 'type' = 'section' AND a.entity ->> 'id' = s.id::text AND a.trip_id = s.trip_id
   AND a.entity ->> 'label' = btrim(s.title) AND NOT coalesce(a.metadata ? 'question', false);
