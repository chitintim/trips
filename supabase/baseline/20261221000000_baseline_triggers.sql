-- =====================================================================================================================
-- REFERENCE ONLY. NEVER APPLY THIS FILE TO ANY DATABASE.
-- Every non-internal trigger on public tables, on the storage tables, and on auth.users.
-- Status of this file: DUMPED from pg_get_triggerdef (exact). The trigger functions are in the functions file.
-- Captured from the live project on 2026-12-21 (read-only catalogue queries). Regenerate with: node supabase/baseline/build-baseline.mjs <rows-dir>
-- It is a description of what is live, so a person or a script can read it. The migrations in supabase/migrations/ stay the only things that are applied.
-- No data, no secrets, no emails, no user or trip ids are in here.
-- =====================================================================================================================

-- storage.buckets
CREATE TRIGGER enforce_bucket_name_length_trigger BEFORE INSERT OR UPDATE OF name ON storage.buckets FOR EACH ROW EXECUTE FUNCTION storage.enforce_bucket_name_length();

-- storage.buckets
CREATE TRIGGER enforce_versioning_status_transition BEFORE UPDATE OF versioning_status ON storage.buckets FOR EACH ROW EXECUTE FUNCTION storage.enforce_versioning_status_transition();

-- storage.buckets
CREATE TRIGGER protect_active_lifecycle_states BEFORE DELETE ON storage.buckets FOR EACH ROW EXECUTE FUNCTION storage.protect_active_lifecycle_states();

-- storage.buckets
CREATE TRIGGER protect_bucket_control_insert BEFORE INSERT ON storage.buckets FOR EACH ROW EXECUTE FUNCTION storage.protect_bucket_control_columns('service_role');

-- storage.buckets
CREATE TRIGGER protect_bucket_control_update BEFORE UPDATE OF lifecycle_configuration, lifecycle_configuration_generation ON storage.buckets FOR EACH ROW EXECUTE FUNCTION storage.protect_bucket_control_columns();

-- storage.buckets
CREATE TRIGGER protect_bucket_control_update_role AFTER UPDATE OF lifecycle_configuration, lifecycle_configuration_generation ON storage.buckets FOR EACH ROW EXECUTE FUNCTION storage.enforce_bucket_lifecycle_service_role('service_role');

-- storage.buckets
CREATE TRIGGER protect_buckets_delete BEFORE DELETE ON storage.buckets FOR EACH STATEMENT EXECUTE FUNCTION storage.protect_delete();

-- storage.buckets
CREATE TRIGGER wake_lifecycle_on_policy_write AFTER INSERT OR UPDATE OF lifecycle_configuration_generation ON storage.buckets FOR EACH ROW EXECUTE FUNCTION storage.wake_lifecycle_state();

-- storage.buckets
CREATE TRIGGER wake_lifecycle_on_versioning_enable AFTER UPDATE OF versioning_status ON storage.buckets FOR EACH ROW WHEN ((new.lifecycle_configuration IS NOT NULL)) EXECUTE FUNCTION storage.wake_lifecycle_state();

-- public.chat_actions
CREATE TRIGGER trg_guard_chat_action_update BEFORE UPDATE ON public.chat_actions FOR EACH ROW EXECUTE FUNCTION guard_chat_action_update();

-- public.chat_site_settings
CREATE TRIGGER trg_guard_chat_site_settings_delete BEFORE DELETE ON public.chat_site_settings FOR EACH ROW EXECUTE FUNCTION guard_chat_site_settings_delete();

-- public.comments
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.comments FOR EACH ROW EXECUTE FUNCTION handle_updated_at();

-- public.expense_claim_responses
CREATE TRIGGER trg_after_claim_response AFTER INSERT OR DELETE OR UPDATE ON public.expense_claim_responses FOR EACH ROW EXECUTE FUNCTION after_claim_response();

-- public.expense_claim_responses
CREATE TRIGGER trg_guard_claim_response BEFORE INSERT OR DELETE OR UPDATE ON public.expense_claim_responses FOR EACH ROW EXECUTE FUNCTION guard_claim_response();

-- public.expense_item_claims
CREATE TRIGGER trg_clear_done_on_claim_change AFTER INSERT OR DELETE OR UPDATE ON public.expense_item_claims FOR EACH ROW EXECUTE FUNCTION clear_done_on_claim_change();

-- public.expense_item_claims
CREATE TRIGGER trg_count_direct_claims AFTER INSERT OR DELETE OR UPDATE ON public.expense_item_claims FOR EACH STATEMENT EXECUTE FUNCTION count_client_direct_write();

-- public.expense_item_claims
CREATE TRIGGER trg_guard_claim_closed BEFORE INSERT OR DELETE OR UPDATE ON public.expense_item_claims FOR EACH ROW EXECUTE FUNCTION guard_claim_closed();

-- public.expense_item_claims
CREATE TRIGGER trg_guard_claim_overclaim BEFORE INSERT OR UPDATE ON public.expense_item_claims FOR EACH ROW EXECUTE FUNCTION guard_claim_overclaim();

-- public.expense_item_claims
CREATE TRIGGER trg_guard_claim_provenance BEFORE INSERT OR UPDATE ON public.expense_item_claims FOR EACH ROW EXECUTE FUNCTION guard_claim_provenance();

-- public.expense_item_claims
CREATE TRIGGER trg_guard_frozen_claim_delete BEFORE DELETE ON public.expense_item_claims FOR EACH ROW EXECUTE FUNCTION guard_frozen_expense_child();

-- public.expense_item_claims
CREATE TRIGGER trigger_auto_update_expense_status AFTER INSERT OR UPDATE ON public.expense_item_claims FOR EACH ROW EXECUTE FUNCTION auto_update_expense_status();

-- public.expense_line_items
CREATE TRIGGER trg_count_direct_lines AFTER INSERT OR DELETE OR UPDATE ON public.expense_line_items FOR EACH STATEMENT EXECUTE FUNCTION count_client_direct_write();

-- public.expense_line_items
CREATE TRIGGER trg_guard_frozen_line BEFORE INSERT OR DELETE OR UPDATE ON public.expense_line_items FOR EACH ROW EXECUTE FUNCTION guard_frozen_expense_child();

-- public.expense_line_items
CREATE TRIGGER trg_guard_line_items_closed BEFORE INSERT OR DELETE OR UPDATE ON public.expense_line_items FOR EACH ROW EXECUTE FUNCTION guard_line_items_closed();

-- public.expense_splits
CREATE TRIGGER trg_count_direct_splits AFTER INSERT OR DELETE OR UPDATE ON public.expense_splits FOR EACH STATEMENT EXECUTE FUNCTION count_client_direct_write();

-- public.expense_splits
CREATE TRIGGER trg_guard_frozen_split BEFORE INSERT OR DELETE OR UPDATE ON public.expense_splits FOR EACH ROW EXECUTE FUNCTION guard_frozen_expense_child();

-- public.expense_splits
CREATE TRIGGER trigger_guard_immutable_keys BEFORE UPDATE ON public.expense_splits FOR EACH ROW EXECUTE FUNCTION guard_immutable_keys();

-- public.expenses
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.expenses FOR EACH ROW EXECUTE FUNCTION handle_updated_at();

-- public.expenses
CREATE TRIGGER trg_guard_expense_claim_state BEFORE INSERT OR UPDATE ON public.expenses FOR EACH ROW EXECUTE FUNCTION guard_expense_claim_state();

-- public.expenses
CREATE TRIGGER trg_guard_expense_leftover_mode BEFORE INSERT OR UPDATE ON public.expenses FOR EACH ROW EXECUTE FUNCTION guard_expense_leftover_mode();

-- public.expenses
CREATE TRIGGER trg_guard_frozen_expense BEFORE INSERT OR DELETE OR UPDATE ON public.expenses FOR EACH ROW EXECUTE FUNCTION guard_frozen_expense();

-- public.expenses
CREATE TRIGGER trigger_guard_immutable_keys BEFORE UPDATE ON public.expenses FOR EACH ROW EXECUTE FUNCTION guard_immutable_keys();

-- storage.objects
CREATE TRIGGER protect_objects_delete BEFORE DELETE ON storage.objects FOR EACH STATEMENT EXECUTE FUNCTION storage.protect_delete();

-- storage.objects
CREATE TRIGGER update_objects_updated_at BEFORE UPDATE ON storage.objects FOR EACH ROW EXECUTE FUNCTION storage.update_updated_at_column();

-- public.option_votes
CREATE TRIGGER option_votes_guard_closed_question BEFORE INSERT OR DELETE OR UPDATE ON public.option_votes FOR EACH ROW EXECUTE FUNCTION guard_option_votes_closed_question();

-- public.options
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.options FOR EACH ROW EXECUTE FUNCTION handle_updated_at();

-- public.planning_sections
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.planning_sections FOR EACH ROW EXECUTE FUNCTION handle_updated_at();

-- public.question_passes
CREATE TRIGGER question_passes_guard_closed_question BEFORE INSERT OR DELETE ON public.question_passes FOR EACH ROW EXECUTE FUNCTION guard_question_passes_closed_question();

-- public.selections
CREATE TRIGGER selections_guard_closed_question BEFORE INSERT OR DELETE OR UPDATE ON public.selections FOR EACH ROW EXECUTE FUNCTION guard_selections_closed_question();

-- public.settlements
CREATE TRIGGER trigger_guard_immutable_keys BEFORE UPDATE ON public.settlements FOR EACH ROW EXECUTE FUNCTION guard_immutable_keys();

-- public.settlements
CREATE TRIGGER trigger_guard_settlement_insert BEFORE INSERT ON public.settlements FOR EACH ROW EXECUTE FUNCTION guard_settlement_insert();

-- public.settlements
CREATE TRIGGER trigger_guard_settlement_party_update BEFORE UPDATE ON public.settlements FOR EACH ROW EXECUTE FUNCTION guard_settlement_party_update();

-- public.settlements
CREATE TRIGGER trigger_supersede_payment_tokens AFTER UPDATE OF status ON public.settlements FOR EACH ROW WHEN (((old.status = 'marked_paid'::text) AND (new.status IS DISTINCT FROM 'marked_paid'::text))) EXECUTE FUNCTION supersede_payment_tokens_on_status_change();

-- public.trip_actions
CREATE TRIGGER trg_reset_action_reminders_on_due_change AFTER UPDATE OF due_date, deadline_kind ON public.trip_actions FOR EACH ROW EXECUTE FUNCTION reset_action_reminders_on_action_due_change();

-- public.trip_actions
CREATE TRIGGER trip_actions_guard_update BEFORE UPDATE ON public.trip_actions FOR EACH ROW EXECUTE FUNCTION guard_todo_update();

-- public.trip_checklists
CREATE TRIGGER trip_checklists_guard_update BEFORE UPDATE ON public.trip_checklists FOR EACH ROW EXECUTE FUNCTION guard_todo_update();

-- public.trip_notes
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.trip_notes FOR EACH ROW EXECUTE FUNCTION handle_updated_at();

-- public.trip_participants
CREATE TRIGGER guard_participant_removal BEFORE UPDATE OF active ON public.trip_participants FOR EACH ROW EXECUTE FUNCTION guard_participant_removal();

-- public.trip_participants
CREATE TRIGGER trigger_clear_confirmed_timestamp BEFORE UPDATE OF confirmation_status ON public.trip_participants FOR EACH ROW WHEN ((old.confirmation_status IS DISTINCT FROM new.confirmation_status)) EXECUTE FUNCTION clear_confirmed_timestamp();

-- public.trip_participants
CREATE TRIGGER trigger_enforce_capacity BEFORE INSERT OR UPDATE OF confirmation_status ON public.trip_participants FOR EACH ROW EXECUTE FUNCTION enforce_capacity_limit();

-- public.trip_participants
CREATE TRIGGER trigger_guard_immutable_keys BEFORE UPDATE ON public.trip_participants FOR EACH ROW EXECUTE FUNCTION guard_immutable_keys();

-- public.trip_participants
CREATE TRIGGER trigger_guard_participant_role_change BEFORE UPDATE OF role ON public.trip_participants FOR EACH ROW EXECUTE FUNCTION guard_participant_role_change();

-- public.trip_participants
CREATE TRIGGER trigger_notify_conditional_users AFTER INSERT OR UPDATE OF confirmation_status ON public.trip_participants FOR EACH ROW EXECUTE FUNCTION notify_conditional_users();

-- public.trip_participants
CREATE TRIGGER trigger_trip_participants_updated_at BEFORE UPDATE ON public.trip_participants FOR EACH ROW EXECUTE FUNCTION update_trip_participants_updated_at();

-- public.trips
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.trips FOR EACH ROW EXECUTE FUNCTION handle_updated_at();

-- public.trips
CREATE TRIGGER trg_guard_trip_settlement_columns BEFORE INSERT OR UPDATE ON public.trips FOR EACH ROW EXECUTE FUNCTION guard_trip_settlement_columns();

-- public.trips
CREATE TRIGGER trg_reset_action_reminders_on_trip_start_change AFTER UPDATE OF start_date ON public.trips FOR EACH ROW EXECUTE FUNCTION reset_action_reminders_on_trip_start_change();

-- public.trips
CREATE TRIGGER trigger_guard_immutable_keys BEFORE UPDATE ON public.trips FOR EACH ROW EXECUTE FUNCTION guard_immutable_keys();

-- auth.users
CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION handle_new_user();

-- auth.users
CREATE TRIGGER on_user_email_changed AFTER UPDATE ON auth.users FOR EACH ROW WHEN (((new.email)::text IS DISTINCT FROM (old.email)::text)) EXECUTE FUNCTION handle_user_email_changed();

-- auth.users
CREATE TRIGGER on_user_email_confirmed AFTER UPDATE ON auth.users FOR EACH ROW WHEN (((new.email_confirmed_at IS NOT NULL) AND (old.email_confirmed_at IS NULL))) EXECUTE FUNCTION handle_user_email_confirmed();

-- public.users
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.users FOR EACH ROW EXECUTE FUNCTION handle_updated_at();

-- public.users
CREATE TRIGGER trigger_guard_user_role_change BEFORE UPDATE OF role ON public.users FOR EACH ROW EXECUTE FUNCTION guard_user_role_change();
