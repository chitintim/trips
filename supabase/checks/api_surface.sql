-- API SURFACE: the live check (read-only, run it in the SQL editor after the migration 20261221090000 is applied; safe to run any time).
-- One result row per check, failing ones first. Every "ok" must be true. Nothing is written.
-- On a database that does not have all the functions (the test database), run  SET api_surface.expect_all = 'off';  first so a missing function is not a failure.
WITH
want(name, a, u, s) AS (VALUES
    ('validate_invitation_code', true, true, true),
    ('get_invitation_preview', true, true, true),
    ('log_invitation_attempt', true, true, true),
    ('log_client_error', true, true, true),
    ('_expense_frozen_for_write', false, true, true),
    ('_log_client_direct_write', false, true, true),
    ('_receipt_response_state', false, true, true),
    ('_trip_frozen_for_write', false, true, true),
    ('admin_ai_usage_summary', false, true, true),
    ('admin_get_chat_settings', false, true, true),
    ('admin_set_chat_settings', false, true, true),
    ('apply_receipt_deadline', false, true, true),
    ('assign_user_to_trip', false, true, true),
    ('begin_chat_action', false, true, true),
    ('can_view_trip', false, true, true),
    ('check_conditions_met', false, true, true),
    ('claim_todo', false, true, true),
    ('consume_rate_limit', false, true, true),
    ('create_invitation', false, true, true),
    ('create_trip_with_participant', false, true, true),
    ('decide_question', false, true, true),
    ('delete_question', false, true, true),
    ('dismiss_chat_action', false, true, true),
    ('extend_receipt_deadline', false, true, true),
    ('finish_chat_action', false, true, true),
    ('freeze_settlements', false, true, true),
    ('get_chat_availability', false, true, true),
    ('get_invitation_admin_details', false, true, true),
    ('is_admin', false, true, true),
    ('is_trip_organizer', false, true, true),
    ('is_trip_participant', false, true, true),
    ('mark_booked', false, true, true),
    ('mark_chat_action_edited', false, true, true),
    ('mark_chat_action_undone', false, true, true),
    ('mark_chat_seen', false, true, true),
    ('mark_invitation_used', false, true, true),
    ('new_chat', false, true, true),
    ('question_pass_trip_id', false, true, true),
    ('reitemize_expense', false, true, true),
    ('remove_duplicate_settlement', false, true, true),
    ('reopen_receipt_claims', false, true, true),
    ('reset_trip_confirmations', false, true, true),
    ('respond_to_receipt', false, true, true),
    ('save_my_plan_item', false, true, true),
    ('send_receipt_to_table', false, true, true),
    ('set_my_receipt_claims', false, true, true),
    ('set_my_travel', false, true, true),
    ('set_receipt_claims', false, true, true),
    ('set_trip_chat_settings', false, true, true),
    ('share_receipt_leftovers', false, true, true),
    ('shares_trip_with', false, true, true),
    ('suggest_option', false, true, true),
    ('unfreeze_settlements', false, true, true),
    ('unmark_booked', false, true, true),
    ('withdraw_suggestion', false, true, true),
    ('_assert_participant_removable', false, false, true),
    ('_caller_related_to_trip', false, false, true),
    ('_chat_action_json', false, false, true),
    ('_chat_action_own', false, false, true),
    ('_chat_admin_json', false, false, true),
    ('_chat_availability_json', false, false, true),
    ('_chat_effective', false, false, true),
    ('_chat_is_site_admin', false, false, true),
    ('_chat_trip_upcoming', false, false, true),
    ('_expense_trip_member', false, false, true),
    ('_own_clean', false, false, true),
    ('_own_ctrl', false, false, true),
    ('_own_is_travel', false, false, true),
    ('_own_travel_date', false, false, true),
    ('_payment_token_check', false, false, true),
    ('_payment_token_name', false, false, true),
    ('_payment_token_summary', false, false, true),
    ('_receipt_after_tagged_change', false, false, true),
    ('_receipt_begin', false, false, true),
    ('_receipt_can_toggle', false, false, true),
    ('_receipt_claim_view', false, false, true),
    ('_receipt_default_deadline', false, false, true),
    ('_receipt_even_split', false, false, true),
    ('_receipt_leftover_confirmed', false, false, true),
    ('_receipt_leftover_distribute', false, false, true),
    ('_receipt_leftover_place', false, false, true),
    ('_receipt_leftover_plan', false, false, true),
    ('_receipt_lines', false, false, true),
    ('_receipt_refresh_status', false, false, true),
    ('_receipt_reshare_mode', false, false, true),
    ('_receipt_resplit_table_items', false, false, true),
    ('_receipt_strip_leftovers', false, false, true),
    ('_receipt_sync_token_expiry', false, false, true),
    ('_receipt_tagged', false, false, true),
    ('_receipt_token_lookup', false, false, true),
    ('_receipt_token_name', false, false, true),
    ('_reitemize_num', false, false, true),
    ('_settlement_can_manage', false, false, true),
    ('_trip_frozen_raw', false, false, true),
    ('_trip_overclaimed_receipts', false, false, true),
    ('_trip_unclaimed_receipts', false, false, true),
    ('assert_can_manage_trip', false, false, true),
    ('auto_decide_question', false, false, true),
    ('chat_actions_expire_stale', false, false, true),
    ('check_all_items_claimed', false, false, true),
    ('cleanup_expired_invitations', false, false, true),
    ('clear_receipt_dispute', false, false, true),
    ('confirm_payment_by_token', false, false, true),
    ('currency_exponent', false, false, true),
    ('dispute_payment_by_token', false, false, true),
    ('generate_invitation_code', false, false, true),
    ('get_confirmation_summary', false, false, true),
    ('get_confirmed_count', false, false, true),
    ('get_recent_failed_attempts', false, false, true),
    ('invitation_code_locked_out', false, false, true),
    ('issue_payment_confirm_token', false, false, true),
    ('issue_receipt_claim_token', false, false, true),
    ('log_invitation_probe', false, false, true),
    ('payment_confirm_rate_hit', false, false, true),
    ('purge_old_logs', false, false, true),
    ('question_vote_tally', false, false, true),
    ('receipt_claim_act', false, false, true),
    ('receipt_claim_peek', false, false, true),
    ('receipt_claim_rate_hit', false, false, true),
    ('refund_rate_limit', false, false, true),
    ('restore_receipt_dispute', false, false, true),
    ('settlement_assert_can_manage', false, false, true),
    ('trip_participant_balance_minor', false, false, true),
    ('update_invitation_on_confirm', false, false, true),
    ('after_claim_response', false, false, NULL::boolean),
    ('auto_update_expense_status', false, false, NULL::boolean),
    ('clear_confirmed_timestamp', false, false, NULL::boolean),
    ('clear_done_on_claim_change', false, false, NULL::boolean),
    ('count_client_direct_write', false, false, NULL::boolean),
    ('enforce_capacity_limit', false, false, NULL::boolean),
    ('guard_chat_action_update', false, false, NULL::boolean),
    ('guard_chat_site_settings_delete', false, false, NULL::boolean),
    ('guard_claim_closed', false, false, NULL::boolean),
    ('guard_claim_overclaim', false, false, NULL::boolean),
    ('guard_claim_provenance', false, false, NULL::boolean),
    ('guard_claim_response', false, false, NULL::boolean),
    ('guard_expense_claim_state', false, false, NULL::boolean),
    ('guard_expense_leftover_mode', false, false, NULL::boolean),
    ('guard_frozen_expense', false, false, NULL::boolean),
    ('guard_frozen_expense_child', false, false, NULL::boolean),
    ('guard_immutable_keys', false, false, NULL::boolean),
    ('guard_line_items_closed', false, false, NULL::boolean),
    ('guard_option_votes_closed_question', false, false, NULL::boolean),
    ('guard_participant_delete', false, false, NULL::boolean),
    ('guard_participant_removal', false, false, NULL::boolean),
    ('guard_participant_role_change', false, false, NULL::boolean),
    ('guard_participant_self_update', false, false, NULL::boolean),
    ('guard_question_passes_closed_question', false, false, NULL::boolean),
    ('guard_selections_closed_question', false, false, NULL::boolean),
    ('guard_settlement_insert', false, false, NULL::boolean),
    ('guard_settlement_party_update', false, false, NULL::boolean),
    ('guard_todo_update', false, false, NULL::boolean),
    ('guard_trip_settlement_columns', false, false, NULL::boolean),
    ('guard_user_role_change', false, false, NULL::boolean),
    ('handle_new_user', false, false, NULL::boolean),
    ('handle_updated_at', false, false, NULL::boolean),
    ('handle_user_email_changed', false, false, NULL::boolean),
    ('handle_user_email_confirmed', false, false, NULL::boolean),
    ('notify_conditional_users', false, false, NULL::boolean),
    ('reset_action_reminders_on_action_due_change', false, false, NULL::boolean),
    ('reset_action_reminders_on_trip_start_change', false, false, NULL::boolean),
    ('supersede_payment_tokens_on_status_change', false, false, NULL::boolean),
    ('update_invitation_status_on_email_verify', false, false, NULL::boolean),
    ('update_trip_participants_updated_at', false, false, NULL::boolean)
),
fn AS (
  SELECT p.proname, bool_and(has_function_privilege('anon', p.oid, 'EXECUTE')) a, bool_and(has_function_privilege('authenticated', p.oid, 'EXECUTE')) u, bool_and(has_function_privilege('service_role', p.oid, 'EXECUTE')) s,
         bool_or(EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x WHERE x.grantee = 0 AND x.privilege_type = 'EXECUTE')) pub
    FROM pg_proc p
   WHERE p.pronamespace = 'public'::regnamespace AND p.prokind = 'f' AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
   GROUP BY p.proname
),
strict AS (SELECT coalesce(current_setting('api_surface.expect_all', true), 'on') <> 'off' AS on_)
-- health_ping (the uptime check, migration 20261222100000) is the one later addition: allowed once it exists, never required by this file
SELECT 'anon can execute exactly the four sign-up functions (and health_ping once it exists)' AS check_name,
       (SELECT string_agg(proname, ',' ORDER BY proname) FROM fn WHERE a AND proname <> 'health_ping') = 'get_invitation_preview,log_client_error,log_invitation_attempt,validate_invitation_code' AS ok,
       (SELECT string_agg(proname, ',' ORDER BY proname) FROM fn WHERE a) AS detail
UNION ALL
SELECT 'PUBLIC (everyone) holds no EXECUTE on any function in public', NOT EXISTS (SELECT 1 FROM fn WHERE pub), (SELECT string_agg(proname, ',') FROM fn WHERE pub)
UNION ALL
SELECT 'every listed function has the intended grants (anon / signed-in / service role)',
       NOT EXISTS (SELECT 1 FROM want w JOIN fn f ON f.proname = w.name WHERE f.a IS DISTINCT FROM w.a OR f.u IS DISTINCT FROM w.u OR (w.s IS NOT NULL AND f.s IS DISTINCT FROM w.s)),
       (SELECT string_agg(w.name || ' anon=' || f.a || ' auth=' || f.u || ' svc=' || f.s, '; ') FROM want w JOIN fn f ON f.proname = w.name WHERE f.a IS DISTINCT FROM w.a OR f.u IS DISTINCT FROM w.u OR (w.s IS NOT NULL AND f.s IS DISTINCT FROM w.s))
UNION ALL
SELECT 'every function on the lists exists (a typo in a list would silently skip it)', NOT EXISTS (SELECT 1 FROM want w, strict WHERE strict.on_ AND NOT EXISTS (SELECT 1 FROM fn WHERE fn.proname = w.name)),
       (SELECT string_agg(w.name, ',') FROM want w, strict WHERE strict.on_ AND NOT EXISTS (SELECT 1 FROM fn WHERE fn.proname = w.name))
UNION ALL
SELECT 'a function on no list (made by a later migration) is never open to anon or PUBLIC', NOT EXISTS (SELECT 1 FROM fn WHERE fn.proname NOT IN (SELECT name FROM want) AND (fn.pub OR (fn.a AND fn.proname <> 'health_ping'))), (SELECT string_agg(proname, ',') FROM fn WHERE fn.proname NOT IN (SELECT name FROM want) AND (fn.pub OR (fn.a AND fn.proname <> 'health_ping')))
UNION ALL
SELECT 'info: functions on no list (each later migration grants its own)', true, (SELECT string_agg(proname, ',') FROM fn WHERE fn.proname NOT IN (SELECT name FROM want))
UNION ALL
SELECT 'no policy calls a function that signed-in people cannot execute',
       NOT EXISTS (SELECT 1 FROM fn JOIN pg_policies pol ON pol.schemaname = 'public' AND (coalesce(pol.qual, '') || ' ' || coalesce(pol.with_check, '')) ~ ('\m' || fn.proname || '\s*\(') WHERE NOT fn.u),
       (SELECT string_agg(DISTINCT fn.proname, ',') FROM fn JOIN pg_policies pol ON pol.schemaname = 'public' AND (coalesce(pol.qual, '') || ' ' || coalesce(pol.with_check, '')) ~ ('\m' || fn.proname || '\s*\(') WHERE NOT fn.u)
UNION ALL
SELECT 'no invoker trigger function calls a function that signed-in people cannot execute',
       NOT EXISTS (SELECT 1 FROM pg_proc t JOIN fn ON fn.proname <> t.proname AND NOT fn.u AND t.prosrc ~ ('\m' || fn.proname || '\s*\(')
                    WHERE t.pronamespace = 'public'::regnamespace AND t.prorettype = 'trigger'::regtype AND NOT t.prosecdef),
       (SELECT string_agg(t.proname || ' -> ' || fn.proname, ', ') FROM pg_proc t JOIN fn ON fn.proname <> t.proname AND NOT fn.u AND t.prosrc ~ ('\m' || fn.proname || '\s*\(')
         WHERE t.pronamespace = 'public'::regnamespace AND t.prorettype = 'trigger'::regtype AND NOT t.prosecdef)
UNION ALL
SELECT 'fx_rates has no INSERT policy and the sanity check is in place',
       NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'fx_rates' AND cmd IN ('INSERT', 'ALL')) AND EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.fx_rates'::regclass AND conname = 'fx_rates_rate_sane'),
       NULL
UNION ALL
SELECT 'activity_feed insert: actor is the caller or empty, and the caller is an active member',
       EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'activity_feed' AND cmd = 'INSERT' AND with_check LIKE '%actor = auth.uid()%' AND with_check LIKE '%is_trip_participant%'), NULL
UNION ALL
SELECT 'trip_participants has the self-update and delete guards, ai_proposals the immutable-key guard',
       (SELECT count(*) FROM pg_trigger WHERE NOT tgisinternal AND tgname IN ('guard_participant_self_update', 'guard_participant_delete')) = 2
       AND EXISTS (SELECT 1 FROM pg_trigger WHERE NOT tgisinternal AND tgrelid = 'public.ai_proposals'::regclass AND tgname = 'trigger_guard_immutable_keys'), NULL
UNION ALL
SELECT 'is_trip_participant / is_trip_organizer / shares_trip_with only count active people',
       (SELECT bool_and(prosrc ~ '\mactive\M') FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname IN ('is_trip_participant', 'is_trip_organizer', 'shares_trip_with')), NULL
UNION ALL
SELECT 'the money tables only trust active members (expenses, splits, line items, claims, settlements, claim links)',
       NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename IN ('expenses', 'expense_splits', 'expense_line_items', 'expense_item_claims', 'expense_allocation_links', 'settlements')
                     AND (coalesce(qual, '') || coalesce(with_check, '')) ~ 'trip_participants|\mtp\M' AND (coalesce(qual, '') || coalesce(with_check, '')) !~ '\.active'),
       (SELECT string_agg(tablename || ': ' || policyname, '; ') FROM pg_policies WHERE schemaname = 'public' AND tablename IN ('expenses', 'expense_splits', 'expense_line_items', 'expense_item_claims', 'expense_allocation_links', 'settlements')
           AND (coalesce(qual, '') || coalesce(with_check, '')) ~ 'trip_participants|\mtp\M' AND (coalesce(qual, '') || coalesce(with_check, '')) !~ '\.active')
UNION ALL
SELECT 'the purge-logs job is scheduled daily at 03:00 UTC', CASE WHEN to_regnamespace('cron') IS NULL THEN true ELSE (SELECT count(*) FROM cron.job WHERE jobname = 'purge-logs' AND schedule = '0 3 * * *') = 1 END, NULL
UNION ALL
SELECT 'every RPC the web app calls (supabase/tests/lib/client-rpcs.json) is executable by signed-in people',
       NOT EXISTS (SELECT 1 FROM unnest(ARRAY['admin_ai_usage_summary', 'admin_get_chat_settings', 'admin_set_chat_settings', 'apply_receipt_deadline', 'assign_user_to_trip', 'begin_chat_action', 'claim_todo', 'create_invitation', 'create_trip_with_participant', 'decide_question', 'delete_question', 'dismiss_chat_action', 'extend_receipt_deadline', 'finish_chat_action', 'freeze_settlements', 'get_chat_availability', 'get_invitation_admin_details', 'get_invitation_preview', 'log_client_error', 'log_invitation_attempt', 'mark_booked', 'mark_chat_action_edited', 'mark_chat_action_undone', 'mark_chat_seen', 'mark_invitation_used', 'new_chat', 'reitemize_expense', 'remove_duplicate_settlement', 'reopen_receipt_claims', 'reset_trip_confirmations', 'respond_to_receipt', 'save_my_plan_item', 'set_my_receipt_claims', 'set_my_travel', 'set_receipt_claims', 'set_trip_chat_settings', 'share_receipt_leftovers', 'suggest_option', 'unfreeze_settlements', 'unmark_booked', 'validate_invitation_code', 'withdraw_suggestion']) AS r(name) CROSS JOIN strict
                    WHERE (strict.on_ AND NOT EXISTS (SELECT 1 FROM fn WHERE fn.proname = r.name)) OR EXISTS (SELECT 1 FROM fn WHERE fn.proname = r.name AND NOT fn.u)), NULL
ORDER BY 2, 1;
