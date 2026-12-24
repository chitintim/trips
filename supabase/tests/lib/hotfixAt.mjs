// 20261224130000 takes ONE cut-off and no other: the moment the contact hotfix (20261223147000) was applied on live, and it wants the hotfix on record in schema_migrations.
// The test harnesses build their fixtures "today", after that moment, and mean them to be old rows, so they are dated back first. Put HOTFIX_AT in front of the migration,
// inside the same transaction; it does nothing to rows once the batch is in (trip_joins exists).
export const HOTFIX_CUTOFF = '2026-12-24 02:40:34+00'

// the release sheet's own line
export const HOTFIX_SET = `SELECT set_config('contacts.hotfix_applied_at', '${HOTFIX_CUTOFF}', true);\n`

// what the release leaves behind: the hotfix in the record of applied migrations
export const HOTFIX_RECORDED = `CREATE SCHEMA IF NOT EXISTS supabase_migrations;
CREATE TABLE IF NOT EXISTS supabase_migrations.schema_migrations (version text PRIMARY KEY, statements text[], name text);
INSERT INTO supabase_migrations.schema_migrations (version, name) VALUES ('20261223147000', 'contact_exposure_hotfix') ON CONFLICT (version) DO NOTHING;\n`

// fixtures "from before the hotfix": their rows (and any "added by an organiser" line) dated before the cut-off
export const HOTFIX_BACKDATE = `DO $hf$ BEGIN
  IF to_regclass('public.trip_joins') IS NULL THEN
    UPDATE public.trip_participants SET created_at = timestamptz '${HOTFIX_CUTOFF}' - interval '30 days' WHERE created_at >= timestamptz '${HOTFIX_CUTOFF}'
      AND NOT coalesce(conditional_date < current_date, false);   -- an update of such a row is refused by live's date check
    IF to_regclass('public.activity_feed') IS NOT NULL THEN
      UPDATE public.activity_feed SET created_at = timestamptz '${HOTFIX_CUTOFF}' - interval '30 days' WHERE verb = 'participant_joined' AND created_at >= timestamptz '${HOTFIX_CUTOFF}';
    END IF;
  END IF;
END $hf$;\n`

export const HOTFIX_AT = HOTFIX_RECORDED + HOTFIX_BACKDATE + HOTFIX_SET
