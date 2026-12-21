-- =====================================================================================================================
-- REFERENCE ONLY. NEVER APPLY THIS FILE TO ANY DATABASE.
-- Primary keys, foreign keys, unique and check constraints, and every index on public tables.
-- Status of this file: Foreign keys, unique, check constraints and indexes are DUMPED (exact). Primary keys are RECONSTRUCTED from the table list (the primary key index itself is in the index list below, exact).
-- Captured from the live project on 2026-12-21 (read-only catalogue queries). Regenerate with: node supabase/baseline/build-baseline.mjs <rows-dir>
-- It is a description of what is live, so a person or a script can read it. The migrations in supabase/migrations/ stay the only things that are applied.
-- No data, no secrets, no emails, no user or trip ids are in here.
-- =====================================================================================================================

-- Primary keys (reconstructed from list_tables primary_keys; the unique index named <table>_pkey below is the exact record):
ALTER TABLE public.activity_feed ADD PRIMARY KEY (id);
ALTER TABLE public.admin_audit_log ADD PRIMARY KEY (id);
ALTER TABLE public.ai_proposals ADD PRIMARY KEY (id);
ALTER TABLE public.ai_usage ADD PRIMARY KEY (id);
ALTER TABLE public.announcement_dismissals ADD PRIMARY KEY (announcement_id, user_id);
ALTER TABLE public.app_secrets ADD PRIMARY KEY (name);
ALTER TABLE public.bookings ADD PRIMARY KEY (id);
ALTER TABLE public.chat_actions ADD PRIMARY KEY (id);
ALTER TABLE public.chat_site_settings ADD PRIMARY KEY (id);
ALTER TABLE public.client_errors ADD PRIMARY KEY (id);
ALTER TABLE public.comments ADD PRIMARY KEY (id);
ALTER TABLE public.expense_allocation_links ADD PRIMARY KEY (id);
ALTER TABLE public.expense_claim_responses ADD PRIMARY KEY (expense_id, user_id);
ALTER TABLE public.expense_item_claims ADD PRIMARY KEY (id);
ALTER TABLE public.expense_line_items ADD PRIMARY KEY (id);
ALTER TABLE public.expense_splits ADD PRIMARY KEY (id);
ALTER TABLE public.expenses ADD PRIMARY KEY (id);
ALTER TABLE public.fx_rates ADD PRIMARY KEY (id);
ALTER TABLE public.invitation_attempts ADD PRIMARY KEY (id);
ALTER TABLE public.invitations ADD PRIMARY KEY (id);
ALTER TABLE public.notifications ADD PRIMARY KEY (id);
ALTER TABLE public.option_votes ADD PRIMARY KEY (id);
ALTER TABLE public.options ADD PRIMARY KEY (id);
ALTER TABLE public.payment_confirm_rate_limits ADD PRIMARY KEY (key);
ALTER TABLE public.payment_confirm_tokens ADD PRIMARY KEY (id);
ALTER TABLE public.places ADD PRIMARY KEY (id);
ALTER TABLE public.planning_sections ADD PRIMARY KEY (id);
ALTER TABLE public.question_passes ADD PRIMARY KEY (section_id, user_id);
ALTER TABLE public.rate_limits ADD PRIMARY KEY (id);
ALTER TABLE public.reactions ADD PRIMARY KEY (id);
ALTER TABLE public.receipt_claim_rate_limits ADD PRIMARY KEY (key);
ALTER TABLE public.receipt_claim_tokens ADD PRIMARY KEY (id);
ALTER TABLE public.selections ADD PRIMARY KEY (id);
ALTER TABLE public.settlement_carryovers ADD PRIMARY KEY (id);
ALTER TABLE public.settlements ADD PRIMARY KEY (id);
ALTER TABLE public.site_announcements ADD PRIMARY KEY (id);
ALTER TABLE public.trip_action_completions ADD PRIMARY KEY (action_id, user_id);
ALTER TABLE public.trip_action_reminders ADD PRIMARY KEY (action_id, user_id, stage);
ALTER TABLE public.trip_actions ADD PRIMARY KEY (id);
ALTER TABLE public.trip_chat_messages ADD PRIMARY KEY (id);
ALTER TABLE public.trip_chat_settings ADD PRIMARY KEY (trip_id);
ALTER TABLE public.trip_chat_threads ADD PRIMARY KEY (trip_id, user_id);
ALTER TABLE public.trip_checklists ADD PRIMARY KEY (id);
ALTER TABLE public.trip_notes ADD PRIMARY KEY (id);
ALTER TABLE public.trip_participants ADD PRIMARY KEY (trip_id, user_id);
ALTER TABLE public.trip_timeline_events ADD PRIMARY KEY (id);
ALTER TABLE public.trips ADD PRIMARY KEY (id);
ALTER TABLE public.users ADD PRIMARY KEY (id);

-- Unique constraints (14):
ALTER TABLE public.expense_allocation_links ADD CONSTRAINT expense_allocation_links_code_key UNIQUE (code);
ALTER TABLE public.expense_item_claims ADD CONSTRAINT unique_user_claim_per_item UNIQUE (line_item_id, user_id);
ALTER TABLE public.expense_line_items ADD CONSTRAINT unique_line_per_expense UNIQUE (expense_id, line_number);
ALTER TABLE public.expense_splits ADD CONSTRAINT expense_splits_expense_id_user_id_key UNIQUE (expense_id, user_id);
ALTER TABLE public.fx_rates ADD CONSTRAINT fx_rates_rate_date_from_currency_to_currency_key UNIQUE (rate_date, from_currency, to_currency);
ALTER TABLE public.invitations ADD CONSTRAINT invitations_code_key UNIQUE (code);
ALTER TABLE public.notifications ADD CONSTRAINT notifications_dedupe_key_unique UNIQUE (dedupe_key);
ALTER TABLE public.option_votes ADD CONSTRAINT option_votes_unique UNIQUE (option_id, user_id);
ALTER TABLE public.payment_confirm_tokens ADD CONSTRAINT payment_confirm_tokens_token_hash_key UNIQUE (token_hash);
ALTER TABLE public.rate_limits ADD CONSTRAINT rate_limits_unique UNIQUE (user_id, feature);
ALTER TABLE public.reactions ADD CONSTRAINT reactions_unique UNIQUE (user_id, option_id, comment_id, emoji);
ALTER TABLE public.receipt_claim_tokens ADD CONSTRAINT receipt_claim_tokens_token_hash_key UNIQUE (token_hash);
ALTER TABLE public.selections ADD CONSTRAINT selections_option_id_user_id_key UNIQUE (option_id, user_id);
ALTER TABLE public.users ADD CONSTRAINT users_email_key UNIQUE (email);

-- Check constraints (81):
ALTER TABLE public.ai_proposals ADD CONSTRAINT ai_proposals_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text, 'partially_applied'::text])));
ALTER TABLE public.bookings ADD CONSTRAINT bookings_status_check CHECK ((status = ANY (ARRAY['reserved'::text, 'paid'::text, 'cancelled'::text])));
ALTER TABLE public.bookings ADD CONSTRAINT bookings_title_length CHECK ((char_length(title) <= 200));
ALTER TABLE public.chat_actions ADD CONSTRAINT chat_actions_kind_check CHECK ((kind ~ '^[a-z][a-z0-9_]{1,39}$'::text));
ALTER TABLE public.chat_actions ADD CONSTRAINT chat_actions_requires_check CHECK ((requires = ANY (ARRAY['tap'::text, 'review'::text])));
ALTER TABLE public.chat_actions ADD CONSTRAINT chat_actions_status_check CHECK ((status = ANY (ARRAY['proposed'::text, 'executing'::text, 'done'::text, 'failed'::text, 'dismissed'::text, 'expired'::text, 'edited_elsewhere'::text])));
ALTER TABLE public.chat_site_settings ADD CONSTRAINT chat_site_settings_actions_scope_check CHECK ((actions_scope = ANY (ARRAY['upcoming'::text, 'all'::text])));
ALTER TABLE public.chat_site_settings ADD CONSTRAINT chat_site_settings_id_check CHECK (id);
ALTER TABLE public.chat_site_settings ADD CONSTRAINT chat_site_settings_mode_check CHECK ((mode = ANY (ARRAY['off'::text, 'answers'::text, 'actions'::text])));
ALTER TABLE public.comments ADD CONSTRAINT comment_has_parent CHECK ((((section_id IS NOT NULL) AND (option_id IS NULL)) OR ((section_id IS NULL) AND (option_id IS NOT NULL))));
ALTER TABLE public.comments ADD CONSTRAINT comments_content_length CHECK ((char_length(content) <= 2000));
ALTER TABLE public.expense_allocation_links ADD CONSTRAINT expense_allocation_links_code_check CHECK ((char_length(code) = 8));
ALTER TABLE public.expense_claim_responses ADD CONSTRAINT expense_claim_responses_response_check CHECK ((response = ANY (ARRAY['done'::text, 'not_there'::text])));
ALTER TABLE public.expense_item_claims ADD CONSTRAINT expense_item_claims_amount_owed_check CHECK ((amount_owed >= (0)::numeric));
ALTER TABLE public.expense_item_claims ADD CONSTRAINT expense_item_claims_leftover_parts_check CHECK (((leftover_quantity >= (0)::numeric) AND (leftover_amount >= (0)::numeric) AND (leftover_quantity <= quantity_claimed) AND (leftover_amount <= amount_owed)));
ALTER TABLE public.expense_item_claims ADD CONSTRAINT expense_item_claims_quantity_claimed_check CHECK ((quantity_claimed > (0)::numeric));
ALTER TABLE public.expense_item_claims ADD CONSTRAINT expense_item_claims_source_check CHECK ((source = ANY (ARRAY['self'::text, 'on_behalf'::text, 'shared'::text, 'leftover'::text])));
ALTER TABLE public.expense_line_items ADD CONSTRAINT expense_line_items_line_discount_amount_check CHECK ((line_discount_amount >= (0)::numeric));
ALTER TABLE public.expense_line_items ADD CONSTRAINT expense_line_items_line_discount_percent_check CHECK (((line_discount_percent >= (0)::numeric) AND (line_discount_percent <= (100)::numeric)));
ALTER TABLE public.expense_line_items ADD CONSTRAINT expense_line_items_line_number_check CHECK ((line_number > 0));
ALTER TABLE public.expense_line_items ADD CONSTRAINT expense_line_items_name_english_check CHECK ((char_length(name_english) <= 200));
ALTER TABLE public.expense_line_items ADD CONSTRAINT expense_line_items_name_original_check CHECK ((char_length(name_original) <= 200));
ALTER TABLE public.expense_line_items ADD CONSTRAINT expense_line_items_notes_check CHECK ((char_length(notes) <= 500));
ALTER TABLE public.expense_line_items ADD CONSTRAINT expense_line_items_quantity_check CHECK ((quantity > (0)::numeric));
ALTER TABLE public.expense_line_items ADD CONSTRAINT expense_line_items_service_amount_check CHECK ((service_amount >= (0)::numeric));
ALTER TABLE public.expense_line_items ADD CONSTRAINT expense_line_items_subtotal_check CHECK ((subtotal >= (0)::numeric));
ALTER TABLE public.expense_line_items ADD CONSTRAINT expense_line_items_tax_amount_check CHECK ((tax_amount >= (0)::numeric));
ALTER TABLE public.expense_line_items ADD CONSTRAINT expense_line_items_total_amount_check CHECK ((total_amount >= (0)::numeric));
ALTER TABLE public.expense_line_items ADD CONSTRAINT expense_line_items_unit_price_check CHECK ((unit_price >= (0)::numeric));
ALTER TABLE public.expense_splits ADD CONSTRAINT expense_splits_amount_check CHECK ((amount > (0)::numeric));
ALTER TABLE public.expense_splits ADD CONSTRAINT expense_splits_percentage_check CHECK (((percentage >= (0)::numeric) AND (percentage <= (100)::numeric)));
ALTER TABLE public.expenses ADD CONSTRAINT description_length CHECK ((char_length(description) <= 500));
ALTER TABLE public.expenses ADD CONSTRAINT expenses_amount_check CHECK ((amount > (0)::numeric));
ALTER TABLE public.expenses ADD CONSTRAINT expenses_currency_length CHECK ((char_length(currency) <= 10));
ALTER TABLE public.expenses ADD CONSTRAINT expenses_description_length CHECK ((char_length(description) <= 500));
ALTER TABLE public.expenses ADD CONSTRAINT expenses_leftover_mode_check CHECK (((leftover_mode IS NULL) OR (leftover_mode = ANY (ARRAY['everyone'::text, 'person'::text, 'payer'::text]))));
ALTER TABLE public.expenses ADD CONSTRAINT expenses_location_check CHECK ((char_length(location) <= 200));
ALTER TABLE public.expenses ADD CONSTRAINT expenses_vendor_name_check CHECK ((char_length(vendor_name) <= 200));
ALTER TABLE public.expenses ADD CONSTRAINT parsing_error_length CHECK ((char_length(parsing_error) <= 1000));
ALTER TABLE public.fx_rates ADD CONSTRAINT fx_rates_rate_positive CHECK ((rate > (0)::numeric));
ALTER TABLE public.options ADD CONSTRAINT options_currency_length CHECK ((char_length(currency) <= 10));
ALTER TABLE public.options ADD CONSTRAINT options_description_length CHECK ((char_length(description) <= 10000));
ALTER TABLE public.options ADD CONSTRAINT options_title_length CHECK ((char_length(title) <= 200));
ALTER TABLE public.places ADD CONSTRAINT places_name_length CHECK ((char_length(name) <= 200));
ALTER TABLE public.places ADD CONSTRAINT places_source_check CHECK ((source = ANY (ARRAY['manual'::text, 'link_parse'::text, 'receipt'::text, 'ai'::text])));
ALTER TABLE public.planning_sections ADD CONSTRAINT planning_sections_description_length CHECK ((char_length(description) <= 1000));
ALTER TABLE public.planning_sections ADD CONSTRAINT planning_sections_title_length CHECK ((char_length(title) <= 200));
ALTER TABLE public.question_passes ADD CONSTRAINT question_passes_kind_check CHECK ((kind = ANY (ARRAY['no_preference'::text, 'none_for_me'::text])));
ALTER TABLE public.reactions ADD CONSTRAINT reactions_emoji_length CHECK ((char_length(emoji) <= 16));
ALTER TABLE public.reactions ADD CONSTRAINT reactions_target_check CHECK ((((option_id IS NOT NULL) AND (comment_id IS NULL)) OR ((option_id IS NULL) AND (comment_id IS NOT NULL))));
ALTER TABLE public.settlement_carryovers ADD CONSTRAINT settlement_carryovers_amount_check CHECK ((amount > (0)::numeric));
ALTER TABLE public.settlement_carryovers ADD CONSTRAINT settlement_carryovers_different_trips CHECK ((trip_id <> source_trip_id));
ALTER TABLE public.settlement_carryovers ADD CONSTRAINT settlement_carryovers_different_users CHECK ((from_user_id <> to_user_id));
ALTER TABLE public.settlements ADD CONSTRAINT different_users CHECK ((from_user_id <> to_user_id));
ALTER TABLE public.settlements ADD CONSTRAINT settlements_amount_check CHECK ((amount > (0)::numeric));
ALTER TABLE public.settlements ADD CONSTRAINT settlements_notes_check CHECK ((char_length(notes) <= 500));
ALTER TABLE public.settlements ADD CONSTRAINT settlements_payment_method_check CHECK ((char_length(payment_method) <= 100));
ALTER TABLE public.settlements ADD CONSTRAINT settlements_receipt_disputed_only_when_marked_paid CHECK (((receipt_disputed_at IS NULL) OR (status = 'marked_paid'::text)));
ALTER TABLE public.settlements ADD CONSTRAINT settlements_status_check CHECK ((status = ANY (ARRAY['suggested'::text, 'marked_paid'::text, 'confirmed'::text])));
ALTER TABLE public.site_announcements ADD CONSTRAINT site_announcements_body_md_check CHECK ((char_length(body_md) <= 5000));
ALTER TABLE public.site_announcements ADD CONSTRAINT site_announcements_title_check CHECK ((char_length(title) <= 200));
ALTER TABLE public.site_announcements ADD CONSTRAINT site_announcements_window CHECK ((ends_at > starts_at));
ALTER TABLE public.trip_action_reminders ADD CONSTRAINT trip_action_reminders_stage_check CHECK ((stage = ANY (ARRAY['d7'::text, 'd1'::text, 'overdue'::text])));
ALTER TABLE public.trip_actions ADD CONSTRAINT trip_actions_deadline_kind_check CHECK ((deadline_kind = ANY (ARRAY['fixed'::text, 'before_trip'::text])));
ALTER TABLE public.trip_actions ADD CONSTRAINT trip_actions_notes_check CHECK ((char_length(notes) <= 2000));
ALTER TABLE public.trip_actions ADD CONSTRAINT trip_actions_title_check CHECK ((char_length(title) <= 300));
ALTER TABLE public.trip_actions ADD CONSTRAINT trip_actions_who_mode_check CHECK (((who_mode IS NULL) OR (who_mode = ANY (ARRAY['everyone'::text, 'person'::text, 'anyone'::text]))));
ALTER TABLE public.trip_chat_settings ADD CONSTRAINT trip_chat_settings_actions_check CHECK ((actions = ANY (ARRAY['inherit'::text, 'off'::text, 'on'::text])));
ALTER TABLE public.trip_chat_settings ADD CONSTRAINT trip_chat_settings_chat_check CHECK ((chat = ANY (ARRAY['inherit'::text, 'off'::text])));
ALTER TABLE public.trip_checklists ADD CONSTRAINT trip_checklists_title_length CHECK ((char_length(title) <= 300));
ALTER TABLE public.trip_notes ADD CONSTRAINT trip_notes_content_length CHECK ((char_length(content) <= 5000));
ALTER TABLE public.trip_participants ADD CONSTRAINT conditional_date_future CHECK (((conditional_date IS NULL) OR (conditional_date >= (CURRENT_DATE - '1 day'::interval))));
ALTER TABLE public.trip_participants ADD CONSTRAINT confirmation_note_length CHECK ((char_length(confirmation_note) <= 500));
ALTER TABLE public.trip_participants ADD CONSTRAINT confirmed_at_only_when_confirmed CHECK ((((confirmation_status = 'confirmed'::confirmation_status) AND (confirmed_at IS NOT NULL)) OR ((confirmation_status <> 'confirmed'::confirmation_status) AND (confirmed_at IS NULL))));
ALTER TABLE public.trips ADD CONSTRAINT accommodation_cost_positive CHECK (((estimated_accommodation_cost IS NULL) OR (estimated_accommodation_cost > (0)::numeric)));
ALTER TABLE public.trips ADD CONSTRAINT capacity_limit_positive CHECK (((capacity_limit IS NULL) OR (capacity_limit > 0)));
ALTER TABLE public.trips ADD CONSTRAINT confirmation_message_length CHECK ((char_length(confirmation_message) <= 1000));
ALTER TABLE public.trips ADD CONSTRAINT full_cost_link_length CHECK ((char_length(full_cost_link) <= 500));
ALTER TABLE public.trips ADD CONSTRAINT trips_location_length CHECK ((char_length(location) <= 200));
ALTER TABLE public.trips ADD CONSTRAINT trips_name_length CHECK ((char_length(name) <= 200));
ALTER TABLE public.trips ADD CONSTRAINT valid_date_range CHECK ((end_date >= start_date));

-- Foreign keys (110):
ALTER TABLE public.activity_feed ADD CONSTRAINT activity_feed_actor_fkey FOREIGN KEY (actor) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE public.activity_feed ADD CONSTRAINT activity_feed_trip_id_fkey FOREIGN KEY (trip_id) REFERENCES trips(id) ON DELETE CASCADE;
ALTER TABLE public.admin_audit_log ADD CONSTRAINT admin_audit_log_admin_id_fkey FOREIGN KEY (admin_id) REFERENCES users(id);
ALTER TABLE public.admin_audit_log ADD CONSTRAINT admin_audit_log_target_invitation_id_fkey FOREIGN KEY (target_invitation_id) REFERENCES invitations(id) ON DELETE SET NULL;
ALTER TABLE public.admin_audit_log ADD CONSTRAINT admin_audit_log_target_user_id_fkey FOREIGN KEY (target_user_id) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE public.ai_proposals ADD CONSTRAINT ai_proposals_created_by_fkey FOREIGN KEY (created_by) REFERENCES users(id);
ALTER TABLE public.ai_proposals ADD CONSTRAINT ai_proposals_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES users(id);
ALTER TABLE public.ai_proposals ADD CONSTRAINT ai_proposals_trip_id_fkey FOREIGN KEY (trip_id) REFERENCES trips(id) ON DELETE CASCADE;
ALTER TABLE public.ai_usage ADD CONSTRAINT ai_usage_trip_id_fkey FOREIGN KEY (trip_id) REFERENCES trips(id) ON DELETE SET NULL;
ALTER TABLE public.ai_usage ADD CONSTRAINT ai_usage_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE public.announcement_dismissals ADD CONSTRAINT announcement_dismissals_announcement_id_fkey FOREIGN KEY (announcement_id) REFERENCES site_announcements(id) ON DELETE CASCADE;
ALTER TABLE public.announcement_dismissals ADD CONSTRAINT announcement_dismissals_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE public.bookings ADD CONSTRAINT bookings_booked_by_fkey FOREIGN KEY (booked_by) REFERENCES users(id);
ALTER TABLE public.bookings ADD CONSTRAINT bookings_expense_id_fkey FOREIGN KEY (expense_id) REFERENCES expenses(id) ON DELETE SET NULL;
ALTER TABLE public.bookings ADD CONSTRAINT bookings_option_id_fkey FOREIGN KEY (option_id) REFERENCES options(id) ON DELETE SET NULL;
ALTER TABLE public.bookings ADD CONSTRAINT bookings_place_id_fkey FOREIGN KEY (place_id) REFERENCES places(id) ON DELETE SET NULL;
ALTER TABLE public.bookings ADD CONSTRAINT bookings_timeline_event_id_fkey FOREIGN KEY (timeline_event_id) REFERENCES trip_timeline_events(id) ON DELETE SET NULL;
ALTER TABLE public.bookings ADD CONSTRAINT bookings_trip_id_fkey FOREIGN KEY (trip_id) REFERENCES trips(id) ON DELETE CASCADE;
ALTER TABLE public.chat_actions ADD CONSTRAINT chat_actions_message_id_fkey FOREIGN KEY (message_id) REFERENCES trip_chat_messages(id) ON DELETE SET NULL;
ALTER TABLE public.chat_actions ADD CONSTRAINT chat_actions_trip_id_fkey FOREIGN KEY (trip_id) REFERENCES trips(id) ON DELETE CASCADE;
ALTER TABLE public.chat_actions ADD CONSTRAINT chat_actions_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE public.chat_site_settings ADD CONSTRAINT chat_site_settings_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE public.comments ADD CONSTRAINT comments_option_id_fkey FOREIGN KEY (option_id) REFERENCES options(id) ON DELETE CASCADE;
ALTER TABLE public.comments ADD CONSTRAINT comments_section_id_fkey FOREIGN KEY (section_id) REFERENCES planning_sections(id) ON DELETE CASCADE;
ALTER TABLE public.comments ADD CONSTRAINT comments_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE public.expense_allocation_links ADD CONSTRAINT expense_allocation_links_created_by_fkey FOREIGN KEY (created_by) REFERENCES users(id);
ALTER TABLE public.expense_allocation_links ADD CONSTRAINT expense_allocation_links_expense_id_fkey FOREIGN KEY (expense_id) REFERENCES expenses(id) ON DELETE CASCADE;
ALTER TABLE public.expense_allocation_links ADD CONSTRAINT expense_allocation_links_trip_id_fkey FOREIGN KEY (trip_id) REFERENCES trips(id) ON DELETE CASCADE;
ALTER TABLE public.expense_claim_responses ADD CONSTRAINT expense_claim_responses_expense_id_fkey FOREIGN KEY (expense_id) REFERENCES expenses(id) ON DELETE CASCADE;
ALTER TABLE public.expense_claim_responses ADD CONSTRAINT expense_claim_responses_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE public.expense_item_claims ADD CONSTRAINT expense_item_claims_created_by_fkey FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE public.expense_item_claims ADD CONSTRAINT expense_item_claims_expense_id_fkey FOREIGN KEY (expense_id) REFERENCES expenses(id) ON DELETE CASCADE;
ALTER TABLE public.expense_item_claims ADD CONSTRAINT expense_item_claims_line_item_id_fkey FOREIGN KEY (line_item_id) REFERENCES expense_line_items(id) ON DELETE CASCADE;
ALTER TABLE public.expense_item_claims ADD CONSTRAINT expense_item_claims_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE public.expense_line_items ADD CONSTRAINT expense_line_items_expense_id_fkey FOREIGN KEY (expense_id) REFERENCES expenses(id) ON DELETE CASCADE;
ALTER TABLE public.expense_splits ADD CONSTRAINT expense_splits_expense_id_fkey FOREIGN KEY (expense_id) REFERENCES expenses(id) ON DELETE CASCADE;
ALTER TABLE public.expense_splits ADD CONSTRAINT expense_splits_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE public.expenses ADD CONSTRAINT expenses_booking_id_fkey FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE SET NULL;
ALTER TABLE public.expenses ADD CONSTRAINT expenses_leftover_user_id_fkey FOREIGN KEY (leftover_user_id) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE public.expenses ADD CONSTRAINT expenses_option_id_fkey FOREIGN KEY (option_id) REFERENCES options(id) ON DELETE SET NULL;
ALTER TABLE public.expenses ADD CONSTRAINT expenses_paid_by_fkey FOREIGN KEY (paid_by) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE public.expenses ADD CONSTRAINT expenses_place_id_fkey FOREIGN KEY (place_id) REFERENCES places(id) ON DELETE SET NULL;
ALTER TABLE public.expenses ADD CONSTRAINT expenses_trip_id_fkey FOREIGN KEY (trip_id) REFERENCES trips(id) ON DELETE CASCADE;
ALTER TABLE public.invitations ADD CONSTRAINT invitations_created_by_fkey FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE public.invitations ADD CONSTRAINT invitations_trip_id_fkey FOREIGN KEY (trip_id) REFERENCES trips(id) ON DELETE CASCADE;
ALTER TABLE public.invitations ADD CONSTRAINT invitations_used_by_fkey FOREIGN KEY (used_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE public.notifications ADD CONSTRAINT notifications_trip_id_fkey FOREIGN KEY (trip_id) REFERENCES trips(id) ON DELETE CASCADE;
ALTER TABLE public.notifications ADD CONSTRAINT notifications_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE public.option_votes ADD CONSTRAINT option_votes_option_id_fkey FOREIGN KEY (option_id) REFERENCES options(id) ON DELETE CASCADE;
ALTER TABLE public.option_votes ADD CONSTRAINT option_votes_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE public.options ADD CONSTRAINT options_place_id_fkey FOREIGN KEY (place_id) REFERENCES places(id) ON DELETE SET NULL;
ALTER TABLE public.options ADD CONSTRAINT options_section_id_fkey FOREIGN KEY (section_id) REFERENCES planning_sections(id) ON DELETE CASCADE;
ALTER TABLE public.payment_confirm_tokens ADD CONSTRAINT payment_confirm_tokens_receiver_id_fkey FOREIGN KEY (receiver_id) REFERENCES users(id);
ALTER TABLE public.payment_confirm_tokens ADD CONSTRAINT payment_confirm_tokens_settlement_id_fkey FOREIGN KEY (settlement_id) REFERENCES settlements(id) ON DELETE CASCADE;
ALTER TABLE public.places ADD CONSTRAINT places_trip_id_fkey FOREIGN KEY (trip_id) REFERENCES trips(id) ON DELETE CASCADE;
ALTER TABLE public.planning_sections ADD CONSTRAINT planning_sections_trip_id_fkey FOREIGN KEY (trip_id) REFERENCES trips(id) ON DELETE CASCADE;
ALTER TABLE public.question_passes ADD CONSTRAINT question_passes_section_id_fkey FOREIGN KEY (section_id) REFERENCES planning_sections(id) ON DELETE CASCADE;
ALTER TABLE public.question_passes ADD CONSTRAINT question_passes_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE public.rate_limits ADD CONSTRAINT rate_limits_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE public.reactions ADD CONSTRAINT reactions_comment_id_fkey FOREIGN KEY (comment_id) REFERENCES comments(id) ON DELETE CASCADE;
ALTER TABLE public.reactions ADD CONSTRAINT reactions_option_id_fkey FOREIGN KEY (option_id) REFERENCES options(id) ON DELETE CASCADE;
ALTER TABLE public.reactions ADD CONSTRAINT reactions_trip_id_fkey FOREIGN KEY (trip_id) REFERENCES trips(id) ON DELETE CASCADE;
ALTER TABLE public.reactions ADD CONSTRAINT reactions_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE public.receipt_claim_tokens ADD CONSTRAINT receipt_claim_tokens_expense_id_fkey FOREIGN KEY (expense_id) REFERENCES expenses(id) ON DELETE CASCADE;
ALTER TABLE public.receipt_claim_tokens ADD CONSTRAINT receipt_claim_tokens_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE public.selections ADD CONSTRAINT selections_option_id_fkey FOREIGN KEY (option_id) REFERENCES options(id) ON DELETE CASCADE;
ALTER TABLE public.selections ADD CONSTRAINT selections_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE public.settlement_carryovers ADD CONSTRAINT settlement_carryovers_created_by_fkey FOREIGN KEY (created_by) REFERENCES users(id);
ALTER TABLE public.settlement_carryovers ADD CONSTRAINT settlement_carryovers_from_user_id_fkey FOREIGN KEY (from_user_id) REFERENCES users(id);
ALTER TABLE public.settlement_carryovers ADD CONSTRAINT settlement_carryovers_source_trip_id_fkey FOREIGN KEY (source_trip_id) REFERENCES trips(id) ON DELETE CASCADE;
ALTER TABLE public.settlement_carryovers ADD CONSTRAINT settlement_carryovers_to_user_id_fkey FOREIGN KEY (to_user_id) REFERENCES users(id);
ALTER TABLE public.settlement_carryovers ADD CONSTRAINT settlement_carryovers_trip_id_fkey FOREIGN KEY (trip_id) REFERENCES trips(id) ON DELETE CASCADE;
ALTER TABLE public.settlements ADD CONSTRAINT settlements_created_by_fkey FOREIGN KEY (created_by) REFERENCES users(id);
ALTER TABLE public.settlements ADD CONSTRAINT settlements_from_user_id_fkey FOREIGN KEY (from_user_id) REFERENCES users(id);
ALTER TABLE public.settlements ADD CONSTRAINT settlements_to_user_id_fkey FOREIGN KEY (to_user_id) REFERENCES users(id);
ALTER TABLE public.settlements ADD CONSTRAINT settlements_trip_id_fkey FOREIGN KEY (trip_id) REFERENCES trips(id) ON DELETE CASCADE;
ALTER TABLE public.site_announcements ADD CONSTRAINT site_announcements_created_by_fkey FOREIGN KEY (created_by) REFERENCES users(id);
ALTER TABLE public.trip_action_completions ADD CONSTRAINT trip_action_completions_action_id_fkey FOREIGN KEY (action_id) REFERENCES trip_actions(id) ON DELETE CASCADE;
ALTER TABLE public.trip_action_completions ADD CONSTRAINT trip_action_completions_trip_id_fkey FOREIGN KEY (trip_id) REFERENCES trips(id) ON DELETE CASCADE;
ALTER TABLE public.trip_action_completions ADD CONSTRAINT trip_action_completions_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE public.trip_action_reminders ADD CONSTRAINT trip_action_reminders_action_id_fkey FOREIGN KEY (action_id) REFERENCES trip_actions(id) ON DELETE CASCADE;
ALTER TABLE public.trip_action_reminders ADD CONSTRAINT trip_action_reminders_trip_id_fkey FOREIGN KEY (trip_id) REFERENCES trips(id) ON DELETE CASCADE;
ALTER TABLE public.trip_action_reminders ADD CONSTRAINT trip_action_reminders_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE public.trip_actions ADD CONSTRAINT trip_actions_assigned_to_fkey FOREIGN KEY (assigned_to) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE public.trip_actions ADD CONSTRAINT trip_actions_completed_by_fkey FOREIGN KEY (completed_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE public.trip_actions ADD CONSTRAINT trip_actions_created_by_fkey FOREIGN KEY (created_by) REFERENCES users(id);
ALTER TABLE public.trip_actions ADD CONSTRAINT trip_actions_section_id_fkey FOREIGN KEY (section_id) REFERENCES planning_sections(id) ON DELETE SET NULL;
ALTER TABLE public.trip_actions ADD CONSTRAINT trip_actions_trip_id_fkey FOREIGN KEY (trip_id) REFERENCES trips(id) ON DELETE CASCADE;
ALTER TABLE public.trip_chat_messages ADD CONSTRAINT trip_chat_messages_thread_user_id_fkey FOREIGN KEY (thread_user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE public.trip_chat_messages ADD CONSTRAINT trip_chat_messages_trip_id_fkey FOREIGN KEY (trip_id) REFERENCES trips(id) ON DELETE CASCADE;
ALTER TABLE public.trip_chat_messages ADD CONSTRAINT trip_chat_messages_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id);
ALTER TABLE public.trip_chat_settings ADD CONSTRAINT trip_chat_settings_trip_id_fkey FOREIGN KEY (trip_id) REFERENCES trips(id) ON DELETE CASCADE;
ALTER TABLE public.trip_chat_settings ADD CONSTRAINT trip_chat_settings_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE public.trip_chat_threads ADD CONSTRAINT trip_chat_threads_trip_id_fkey FOREIGN KEY (trip_id) REFERENCES trips(id) ON DELETE CASCADE;
ALTER TABLE public.trip_chat_threads ADD CONSTRAINT trip_chat_threads_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE public.trip_checklists ADD CONSTRAINT trip_checklists_assigned_to_fkey FOREIGN KEY (assigned_to) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE public.trip_checklists ADD CONSTRAINT trip_checklists_created_by_fkey FOREIGN KEY (created_by) REFERENCES users(id);
ALTER TABLE public.trip_checklists ADD CONSTRAINT trip_checklists_done_by_fkey FOREIGN KEY (done_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE public.trip_checklists ADD CONSTRAINT trip_checklists_trip_id_fkey FOREIGN KEY (trip_id) REFERENCES trips(id) ON DELETE CASCADE;
ALTER TABLE public.trip_notes ADD CONSTRAINT trip_notes_trip_id_fkey FOREIGN KEY (trip_id) REFERENCES trips(id) ON DELETE CASCADE;
ALTER TABLE public.trip_notes ADD CONSTRAINT trip_notes_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE public.trip_participants ADD CONSTRAINT trip_participants_trip_id_fkey FOREIGN KEY (trip_id) REFERENCES trips(id) ON DELETE CASCADE;
ALTER TABLE public.trip_participants ADD CONSTRAINT trip_participants_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE public.trip_timeline_events ADD CONSTRAINT trip_timeline_events_created_by_fkey FOREIGN KEY (created_by) REFERENCES users(id);
ALTER TABLE public.trip_timeline_events ADD CONSTRAINT trip_timeline_events_place_id_fkey FOREIGN KEY (place_id) REFERENCES places(id) ON DELETE SET NULL;
ALTER TABLE public.trip_timeline_events ADD CONSTRAINT trip_timeline_events_source_option_id_fkey FOREIGN KEY (source_option_id) REFERENCES options(id) ON DELETE SET NULL;
ALTER TABLE public.trip_timeline_events ADD CONSTRAINT trip_timeline_events_trip_id_fkey FOREIGN KEY (trip_id) REFERENCES trips(id) ON DELETE CASCADE;
ALTER TABLE public.trips ADD CONSTRAINT trips_created_by_fkey FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE public.trips ADD CONSTRAINT trips_settlement_snapshot_by_fkey FOREIGN KEY (settlement_snapshot_by) REFERENCES users(id);
ALTER TABLE public.users ADD CONSTRAINT users_id_fkey FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE;

-- Indexes (164):
CREATE INDEX activity_feed_created_at_idx ON public.activity_feed USING btree (trip_id, created_at DESC);
CREATE UNIQUE INDEX activity_feed_pkey ON public.activity_feed USING btree (id);
CREATE INDEX activity_feed_trip_id_idx ON public.activity_feed USING btree (trip_id);
CREATE INDEX admin_audit_log_created_at_idx ON public.admin_audit_log USING btree (created_at DESC);
CREATE UNIQUE INDEX admin_audit_log_pkey ON public.admin_audit_log USING btree (id);
CREATE INDEX admin_audit_log_target_user_id_idx ON public.admin_audit_log USING btree (target_user_id);
CREATE UNIQUE INDEX ai_proposals_pkey ON public.ai_proposals USING btree (id);
CREATE INDEX ai_proposals_trip_id_idx ON public.ai_proposals USING btree (trip_id);
CREATE INDEX ai_usage_created_at_idx ON public.ai_usage USING btree (created_at);
CREATE UNIQUE INDEX ai_usage_pkey ON public.ai_usage USING btree (id);
CREATE INDEX ai_usage_trip_id_idx ON public.ai_usage USING btree (trip_id);
CREATE INDEX ai_usage_user_id_idx ON public.ai_usage USING btree (user_id);
CREATE UNIQUE INDEX announcement_dismissals_pkey ON public.announcement_dismissals USING btree (announcement_id, user_id);
CREATE INDEX announcement_dismissals_user_id_idx ON public.announcement_dismissals USING btree (user_id);
CREATE UNIQUE INDEX app_secrets_pkey ON public.app_secrets USING btree (name);
CREATE INDEX bookings_expense_id_idx ON public.bookings USING btree (expense_id);
CREATE INDEX bookings_option_id_idx ON public.bookings USING btree (option_id);
CREATE UNIQUE INDEX bookings_pkey ON public.bookings USING btree (id);
CREATE INDEX bookings_trip_id_idx ON public.bookings USING btree (trip_id);
CREATE UNIQUE INDEX chat_actions_pkey ON public.chat_actions USING btree (id);
CREATE INDEX chat_actions_started_idx ON public.chat_actions USING btree (user_id, started_at) WHERE (started_at IS NOT NULL);
CREATE INDEX chat_actions_trip_user_created_idx ON public.chat_actions USING btree (trip_id, user_id, created_at);
CREATE UNIQUE INDEX chat_actions_turn_dedupe_uidx ON public.chat_actions USING btree (trip_id, user_id, turn_id, kind, md5((params)::text));
CREATE INDEX chat_actions_user_turn_idx ON public.chat_actions USING btree (user_id, turn_id);
CREATE UNIQUE INDEX chat_site_settings_pkey ON public.chat_site_settings USING btree (id);
CREATE INDEX client_direct_writes_at_idx ON public.client_direct_writes USING btree (at);
CREATE UNIQUE INDEX client_errors_pkey ON public.client_errors USING btree (id);
CREATE UNIQUE INDEX comments_pkey ON public.comments USING btree (id);
CREATE INDEX idx_comments_created ON public.comments USING btree (created_at DESC);
CREATE INDEX idx_comments_option ON public.comments USING btree (option_id) WHERE (option_id IS NOT NULL);
CREATE INDEX idx_comments_section ON public.comments USING btree (section_id) WHERE (section_id IS NOT NULL);
CREATE INDEX idx_comments_user ON public.comments USING btree (user_id);
CREATE UNIQUE INDEX expense_allocation_links_code_key ON public.expense_allocation_links USING btree (code);
CREATE UNIQUE INDEX expense_allocation_links_pkey ON public.expense_allocation_links USING btree (id);
CREATE INDEX idx_allocation_links_code ON public.expense_allocation_links USING btree (code);
CREATE INDEX idx_allocation_links_expense ON public.expense_allocation_links USING btree (expense_id);
CREATE INDEX idx_allocation_links_trip ON public.expense_allocation_links USING btree (trip_id);
CREATE UNIQUE INDEX expense_claim_responses_pkey ON public.expense_claim_responses USING btree (expense_id, user_id);
CREATE INDEX expense_claim_responses_user_idx ON public.expense_claim_responses USING btree (user_id);
CREATE UNIQUE INDEX expense_item_claims_pkey ON public.expense_item_claims USING btree (id);
CREATE INDEX idx_expense_item_claims_expense ON public.expense_item_claims USING btree (expense_id);
CREATE INDEX idx_expense_item_claims_line ON public.expense_item_claims USING btree (line_item_id);
CREATE INDEX idx_expense_item_claims_user ON public.expense_item_claims USING btree (user_id);
CREATE UNIQUE INDEX unique_user_claim_per_item ON public.expense_item_claims USING btree (line_item_id, user_id);
CREATE UNIQUE INDEX expense_line_items_pkey ON public.expense_line_items USING btree (id);
CREATE INDEX idx_expense_line_items_expense ON public.expense_line_items USING btree (expense_id);
CREATE UNIQUE INDEX unique_line_per_expense ON public.expense_line_items USING btree (expense_id, line_number);
CREATE UNIQUE INDEX expense_splits_expense_id_user_id_key ON public.expense_splits USING btree (expense_id, user_id);
CREATE UNIQUE INDEX expense_splits_pkey ON public.expense_splits USING btree (id);
CREATE INDEX idx_expense_splits_expense ON public.expense_splits USING btree (expense_id);
CREATE INDEX idx_expense_splits_user ON public.expense_splits USING btree (user_id);
CREATE INDEX expenses_booking_id_idx ON public.expenses USING btree (booking_id);
CREATE UNIQUE INDEX expenses_pkey ON public.expenses USING btree (id);
CREATE INDEX expenses_place_id_idx ON public.expenses USING btree (place_id);
CREATE INDEX idx_expenses_ai_data ON public.expenses USING gin (ai_parsed_data);
CREATE INDEX idx_expenses_amount ON public.expenses USING btree (amount);
CREATE INDEX idx_expenses_created ON public.expenses USING btree (created_at DESC);
CREATE INDEX idx_expenses_paid_by ON public.expenses USING btree (paid_by);
CREATE INDEX idx_expenses_trip ON public.expenses USING btree (trip_id);
CREATE UNIQUE INDEX fx_rates_pkey ON public.fx_rates USING btree (id);
CREATE UNIQUE INDEX fx_rates_rate_date_from_currency_to_currency_key ON public.fx_rates USING btree (rate_date, from_currency, to_currency);
CREATE INDEX idx_fx_rates_lookup ON public.fx_rates USING btree (rate_date, from_currency, to_currency);
CREATE INDEX idx_invitation_attempts_code ON public.invitation_attempts USING btree (code_attempted, created_at DESC);
CREATE INDEX idx_invitation_attempts_ip_created ON public.invitation_attempts USING btree (ip_address, created_at DESC);
CREATE UNIQUE INDEX invitation_attempts_pkey ON public.invitation_attempts USING btree (id);
CREATE INDEX idx_invitations_code ON public.invitations USING btree (code);
CREATE INDEX idx_invitations_created_by ON public.invitations USING btree (created_by);
CREATE INDEX idx_invitations_expires ON public.invitations USING btree (expires_at) WHERE (expires_at IS NOT NULL);
CREATE INDEX idx_invitations_trip ON public.invitations USING btree (trip_id);
CREATE INDEX idx_invitations_used_by ON public.invitations USING btree (used_by);
CREATE UNIQUE INDEX invitations_code_key ON public.invitations USING btree (code);
CREATE UNIQUE INDEX invitations_pkey ON public.invitations USING btree (id);
CREATE UNIQUE INDEX notifications_dedupe_key_unique ON public.notifications USING btree (dedupe_key);
CREATE UNIQUE INDEX notifications_pkey ON public.notifications USING btree (id);
CREATE INDEX notifications_trip_user_sent_idx ON public.notifications USING btree (trip_id, user_id, sent_at);
CREATE INDEX option_votes_option_id_idx ON public.option_votes USING btree (option_id);
CREATE UNIQUE INDEX option_votes_pkey ON public.option_votes USING btree (id);
CREATE UNIQUE INDEX option_votes_unique ON public.option_votes USING btree (option_id, user_id);
CREATE INDEX option_votes_user_id_idx ON public.option_votes USING btree (user_id);
CREATE INDEX idx_options_metadata ON public.options USING gin (metadata);
CREATE INDEX idx_options_price ON public.options USING btree (price);
CREATE INDEX idx_options_section ON public.options USING btree (section_id);
CREATE INDEX idx_options_status ON public.options USING btree (status) WHERE (status <> 'cancelled'::option_status);
CREATE UNIQUE INDEX options_pkey ON public.options USING btree (id);
CREATE INDEX options_place_id_idx ON public.options USING btree (place_id);
CREATE UNIQUE INDEX payment_confirm_rate_limits_pkey ON public.payment_confirm_rate_limits USING btree (key);
CREATE INDEX payment_confirm_tokens_live_idx ON public.payment_confirm_tokens USING btree (settlement_id, receiver_id) WHERE (used_at IS NULL);
CREATE UNIQUE INDEX payment_confirm_tokens_pkey ON public.payment_confirm_tokens USING btree (id);
CREATE INDEX payment_confirm_tokens_settlement_idx ON public.payment_confirm_tokens USING btree (settlement_id);
CREATE UNIQUE INDEX payment_confirm_tokens_token_hash_key ON public.payment_confirm_tokens USING btree (token_hash);
CREATE UNIQUE INDEX places_pkey ON public.places USING btree (id);
CREATE INDEX places_trip_id_idx ON public.places USING btree (trip_id);
CREATE INDEX idx_planning_sections_multi_select ON public.planning_sections USING btree (allow_multiple_selections);
CREATE INDEX idx_planning_sections_order ON public.planning_sections USING btree (trip_id, order_index);
CREATE INDEX idx_planning_sections_status ON public.planning_sections USING btree (status);
CREATE INDEX idx_planning_sections_trip ON public.planning_sections USING btree (trip_id);
CREATE INDEX idx_planning_sections_type ON public.planning_sections USING btree (section_type);
CREATE UNIQUE INDEX planning_sections_pkey ON public.planning_sections USING btree (id);
CREATE UNIQUE INDEX question_passes_pkey ON public.question_passes USING btree (section_id, user_id);
CREATE INDEX question_passes_user_id_idx ON public.question_passes USING btree (user_id);
CREATE UNIQUE INDEX rate_limits_pkey ON public.rate_limits USING btree (id);
CREATE UNIQUE INDEX rate_limits_unique ON public.rate_limits USING btree (user_id, feature);
CREATE INDEX rate_limits_user_id_idx ON public.rate_limits USING btree (user_id);
CREATE INDEX reactions_comment_id_idx ON public.reactions USING btree (comment_id);
CREATE INDEX reactions_option_id_idx ON public.reactions USING btree (option_id);
CREATE UNIQUE INDEX reactions_pkey ON public.reactions USING btree (id);
CREATE INDEX reactions_trip_id_idx ON public.reactions USING btree (trip_id);
CREATE UNIQUE INDEX reactions_unique ON public.reactions USING btree (user_id, option_id, comment_id, emoji);
CREATE UNIQUE INDEX receipt_claim_rate_limits_pkey ON public.receipt_claim_rate_limits USING btree (key);
CREATE INDEX receipt_claim_tokens_expense_user_idx ON public.receipt_claim_tokens USING btree (expense_id, user_id);
CREATE UNIQUE INDEX receipt_claim_tokens_pkey ON public.receipt_claim_tokens USING btree (id);
CREATE UNIQUE INDEX receipt_claim_tokens_token_hash_key ON public.receipt_claim_tokens USING btree (token_hash);
CREATE INDEX receipt_claim_tokens_user_idx ON public.receipt_claim_tokens USING btree (user_id);
CREATE INDEX idx_selections_metadata ON public.selections USING gin (metadata);
CREATE INDEX idx_selections_option ON public.selections USING btree (option_id);
CREATE INDEX idx_selections_user ON public.selections USING btree (user_id);
CREATE UNIQUE INDEX selections_option_id_user_id_key ON public.selections USING btree (option_id, user_id);
CREATE UNIQUE INDEX selections_pkey ON public.selections USING btree (id);
CREATE UNIQUE INDEX settlement_carryovers_pkey ON public.settlement_carryovers USING btree (id);
CREATE UNIQUE INDEX settlement_carryovers_source_pair_unique_idx ON public.settlement_carryovers USING btree (source_trip_id, from_user_id, to_user_id);
CREATE INDEX settlement_carryovers_source_trip_id_idx ON public.settlement_carryovers USING btree (source_trip_id);
CREATE INDEX settlement_carryovers_trip_id_idx ON public.settlement_carryovers USING btree (trip_id);
CREATE INDEX settlements_from_user_id_idx ON public.settlements USING btree (from_user_id);
CREATE UNIQUE INDEX settlements_pkey ON public.settlements USING btree (id);
CREATE INDEX settlements_to_user_id_idx ON public.settlements USING btree (to_user_id);
CREATE INDEX settlements_trip_id_idx ON public.settlements USING btree (trip_id);
CREATE UNIQUE INDEX site_announcements_pkey ON public.site_announcements USING btree (id);
CREATE UNIQUE INDEX trip_action_completions_pkey ON public.trip_action_completions USING btree (action_id, user_id);
CREATE INDEX trip_action_completions_trip_id_idx ON public.trip_action_completions USING btree (trip_id);
CREATE UNIQUE INDEX trip_action_reminders_pkey ON public.trip_action_reminders USING btree (action_id, user_id, stage);
CREATE INDEX trip_action_reminders_trip_id_idx ON public.trip_action_reminders USING btree (trip_id);
CREATE UNIQUE INDEX trip_actions_pkey ON public.trip_actions USING btree (id);
CREATE INDEX trip_actions_section_id_idx ON public.trip_actions USING btree (section_id);
CREATE INDEX trip_actions_trip_id_idx ON public.trip_actions USING btree (trip_id);
CREATE INDEX idx_chat_messages_trip ON public.trip_chat_messages USING btree (trip_id, created_at);
CREATE UNIQUE INDEX trip_chat_messages_pkey ON public.trip_chat_messages USING btree (id);
CREATE INDEX trip_chat_messages_thread_idx ON public.trip_chat_messages USING btree (trip_id, thread_user_id, created_at);
CREATE UNIQUE INDEX trip_chat_messages_turn_uidx ON public.trip_chat_messages USING btree (trip_id, thread_user_id, turn_id, role) WHERE (turn_id IS NOT NULL);
CREATE UNIQUE INDEX trip_chat_settings_pkey ON public.trip_chat_settings USING btree (trip_id);
CREATE UNIQUE INDEX trip_chat_threads_pkey ON public.trip_chat_threads USING btree (trip_id, user_id);
CREATE UNIQUE INDEX trip_checklists_pkey ON public.trip_checklists USING btree (id);
CREATE INDEX trip_checklists_trip_id_idx ON public.trip_checklists USING btree (trip_id);
CREATE INDEX idx_trip_notes_created_at ON public.trip_notes USING btree (created_at DESC);
CREATE INDEX idx_trip_notes_trip_id ON public.trip_notes USING btree (trip_id);
CREATE INDEX idx_trip_notes_user_id ON public.trip_notes USING btree (user_id);
CREATE UNIQUE INDEX trip_notes_pkey ON public.trip_notes USING btree (id);
CREATE INDEX idx_trip_participants_active ON public.trip_participants USING btree (trip_id, active);
CREATE INDEX idx_trip_participants_conditional ON public.trip_participants USING btree (trip_id, conditional_type) WHERE (conditional_type <> 'none'::conditional_type);
CREATE INDEX idx_trip_participants_confirmation_status ON public.trip_participants USING btree (trip_id, confirmation_status, confirmed_at);
CREATE INDEX idx_trip_participants_role ON public.trip_participants USING btree (role);
CREATE INDEX idx_trip_participants_trip ON public.trip_participants USING btree (trip_id);
CREATE INDEX idx_trip_participants_updated ON public.trip_participants USING btree (trip_id, updated_at);
CREATE INDEX idx_trip_participants_user ON public.trip_participants USING btree (user_id);
CREATE UNIQUE INDEX trip_participants_pkey ON public.trip_participants USING btree (trip_id, user_id);
CREATE INDEX idx_timeline_events_trip_date ON public.trip_timeline_events USING btree (trip_id, event_date);
CREATE UNIQUE INDEX trip_timeline_events_pkey ON public.trip_timeline_events USING btree (id);
CREATE INDEX trip_timeline_events_place_id_idx ON public.trip_timeline_events USING btree (place_id);
CREATE INDEX idx_trips_created_by ON public.trips USING btree (created_by);
CREATE INDEX idx_trips_dates ON public.trips USING btree (start_date, end_date);
CREATE INDEX idx_trips_status ON public.trips USING btree (status);
CREATE UNIQUE INDEX trips_pkey ON public.trips USING btree (id);
CREATE INDEX idx_users_avatar_data ON public.users USING gin (avatar_data);
CREATE UNIQUE INDEX users_email_key ON public.users USING btree (email);
CREATE UNIQUE INDEX users_pkey ON public.users USING btree (id);

-- Realtime publications (which tables, and which columns, are sent to the browser):
--   supabase_realtime: public.trip_action_completions (action_id, user_id, trip_id, completed_at)
--   supabase_realtime: public.trip_actions (id, trip_id, title, notes, created_by, assigned_to, deadline_kind, due_date, completed_at, completed_by, created_at, section_id, who_mode)
--   supabase_realtime: public.trip_chat_messages (id, trip_id, user_id, role, content, actions_executed, had_write_actions, metadata, created_at, thread_user_id, turn_id)
--   supabase_realtime: public.trip_timeline_events (id, trip_id, event_date, start_time, end_time, all_day, title, description, category, location, participant_ids, metadata, sort_order, source_option_id, created_by, created_at, updated_at, place_id)
--   supabase_realtime: public.users (id, email, full_name, avatar_url, role, created_at, updated_at, avatar_data, first_name, last_name, payment_details, email_notifications_enabled)
--   supabase_realtime_messages_publication: realtime.messages (topic, extension, payload, event, private, updated_at, inserted_at, id, binary_payload, skip_broadcast, expires_at) WHERE (NOT skip_broadcast)

-- Replica identity other than the default:
--   activity_feed: FULL
--   ai_proposals: FULL
--   bookings: FULL
--   expenses: FULL
--   notifications: FULL
--   places: FULL
--   planning_sections: FULL
--   reactions: FULL
--   settlement_carryovers: FULL
--   settlements: FULL
--   trip_action_completions: FULL
--   trip_actions: FULL
--   trip_chat_messages: FULL
--   trip_checklists: FULL
--   trip_notes: FULL
--   trip_participants: FULL
--   trip_timeline_events: FULL
--   trips: FULL
