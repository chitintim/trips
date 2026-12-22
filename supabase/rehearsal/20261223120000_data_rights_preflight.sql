-- PRE-FLIGHT for 20261223120000_data_rights.sql. READ-ONLY: paste into the Supabase SQL editor (or `supabase db query --remote=<ref> --read-only`); nothing is written.

-- A. The earlier releases are there, the archive / leave migration (20261223110000) included (Safe: a_missing = 0)
SELECT (SELECT count(*) FROM unnest(ARRAY['public.trip_participant_balance_minor(uuid,uuid)', 'public.list_addable_people(uuid)', 'public.set_my_time_zone(text)', 'public.is_admin(uuid)', 'public._do_leave(uuid,uuid)', 'public.set_user_test_flag(uuid,boolean)', 'public._receipt_tagged(uuid)']) s
         WHERE to_regprocedure(s) IS NULL) AS a_missing;

-- B. The sign-in key that stays as it is, and nothing of this migration yet (Safe before the apply: b_fk_cascade = 1, b_new_functions = 0, b_insert_policy = 1,
--    b_unexpected_body = 0: the two replaced functions are the ones this file was written from)
SELECT (SELECT count(*) FROM pg_constraint WHERE conname = 'users_id_fkey' AND conrelid = 'public.users'::regclass AND confdeltype = 'c' AND convalidated) AS b_fk_cascade,
       (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname IN ('delete_account', 'begin_account_deletion', 'account_deletion_check', 'guard_profile_delete', '_account_blockers')) AS b_new_functions,
       (SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND tablename = 'users' AND cmd = 'INSERT') AS b_insert_policy,
       (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace
          AND ((proname = 'handle_user_email_changed' AND prosrc LIKE '%deleted_at%') OR (proname = '_receipt_tagged' AND prosrc LIKE '%deleted_at%'))) AS b_unexpected_body;

-- C. Every table the deletion touches exists (Safe: no rows)
SELECT t AS missing_table FROM unnest(ARRAY['activity_feed', 'admin_audit_log', 'ai_budget_reservations', 'ai_proposals', 'ai_usage', 'announcement_dismissals', 'bookings', 'chat_actions', 'client_errors',
  'expense_claim_responses', 'expense_history', 'expense_item_claims', 'invitations', 'notifications', 'option_votes', 'options', 'payment_confirm_tokens', 'planning_sections', 'question_passes', 'rate_limits',
  'receipt_claim_tokens', 'selections', 'settlement_carryovers', 'trip_action_reminders', 'trip_actions', 'trip_chat_messages', 'trip_chat_threads', 'trip_checklists', 'trip_timeline_events']) t
 WHERE to_regclass('public.' || t) IS NULL;

-- D. Counts only: admins, and profile rows without a sign-in row / sign-in rows without a profile (write both down: the same after the apply)
SELECT (SELECT count(*) FROM public.users WHERE role::text = 'admin') AS d_admins,
       (SELECT count(*) FROM public.users u WHERE NOT EXISTS (SELECT 1 FROM auth.users a WHERE a.id = u.id)) AS d_profiles_without_login,
       (SELECT count(*) FROM auth.users a WHERE NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = a.id)) AS d_logins_without_profile;
