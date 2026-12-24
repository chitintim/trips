-- Read-only. Run before applying 20261224120000_invites_and_replies_for_someone.sql. Expected: preview_is_expected = true, guard_is_expected = true, columns_free = true,
-- set_reply_for_free = true, own_replies_free = true, deleted_guards_present = true, trigger_name_free = true. Counts only. The last figure is information: those messages STAY HIDDEN from link holders until an organiser
-- ticks the box, so nothing existing becomes visible.
SELECT
  (SELECT md5(prosrc) FROM pg_proc WHERE oid = to_regprocedure('public.get_invitation_preview(text)')) = '741ecde3f6dbf825a88f8ab6c4bfd6b6' AS preview_is_expected,
  (SELECT md5(prosrc) FROM pg_proc WHERE oid = to_regprocedure('public.guard_participant_self_update()')) = '26ef7b658a537f3c950325b93599fadc' AS guard_is_expected,
  NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'trip_participants' AND column_name IN ('reply_set_by', 'reply_set_at'))
    AND NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'trips' AND column_name = 'message_on_invite') AS columns_free,
  to_regprocedure('public.set_reply_for(uuid,uuid,text,text)') IS NULL AS set_reply_for_free,
  to_regclass('public.trip_own_replies') IS NULL AND to_regprocedure('public.keep_own_reply()') IS NULL AS own_replies_free,
  to_regprocedure('public.attach_deleted_account_guards()') IS NOT NULL AS deleted_guards_present,
  (SELECT count(*) FROM public.trip_participants WHERE confirmation_status::text IN ('confirmed', 'interested', 'conditional', 'declined', 'waitlist')
     OR (confirmation_status::text = 'cancelled' AND left_at IS NOT NULL)) AS answers_to_be_remembered_as_their_own,
  NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.trip_participants'::regclass AND tgname IN ('zz_clear_participant_reply_mark', 'zz_own_reply')) AS trigger_name_free,
  (SELECT count(*) FROM public.trips WHERE confirmation_enabled AND nullif(btrim(confirmation_message), '') IS NOT NULL) AS trips_with_a_message_all_stay_hidden_until_ticked;
