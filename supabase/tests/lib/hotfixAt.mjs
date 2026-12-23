// 20261224130000 must be told when the contact hotfix (20261223147000) was applied on live: it never assumes "now". The test harnesses answer "at this moment", so that every
// row a fixture made before the batch counts as older than the hotfix. Put this in front of the migration, inside the same transaction. A time already set wins.
export const HOTFIX_AT = "SELECT set_config('contacts.hotfix_applied_at', coalesce(nullif(current_setting('contacts.hotfix_applied_at', true), ''), now()::text), true);\n"
