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
DROP TRIGGER IF EXISTS guard_participant_lifecycle_columns ON public.trip_participants;
DROP TRIGGER IF EXISTS guard_user_test_flag ON public.users;
DROP FUNCTION IF EXISTS public.set_trip_archived(uuid, boolean), public.set_trip_hidden(uuid, boolean), public.trip_leave_check(uuid), public.leave_trip(uuid), public.leave_all_trips(uuid),
  public._do_leave(uuid, uuid), public._leave_blockers(uuid, uuid), public.trip_delete_check(uuid), public.delete_trip(uuid, text, boolean), public._trip_delete_rule(uuid, uuid),
  public.set_user_test_flag(uuid, boolean), public.guard_archived_trip(), public.release_todos_of_former_member(), public.guard_participant_lifecycle_columns(), public.guard_user_test_flag();
UPDATE public.trips SET archived_at = NULL, archived_by = NULL WHERE archived_at IS NOT NULL;
DROP POLICY IF EXISTS "Trip creators can delete their trips" ON public.trips;
CREATE POLICY "Trip creators can delete their trips" ON public.trips FOR DELETE
  USING (EXISTS (SELECT 1 FROM public.users WHERE users.id = auth.uid() AND users.role::text = 'admin') OR auth.uid() = created_by);
GRANT DELETE ON public.trips TO authenticated;
NOTIFY pgrst, 'reload schema';
