# Schema baseline (reference only)

These files describe what the live database looked like on **2026-12-21**. They are a reading aid and a diff target. **Never apply them.**
The only files that change the database are the ones in `supabase/migrations/`, applied by hand (see `docs/RUNBOOK.md`).

The repository is public. Nothing in here is data: no rows, no emails, no names, no user or trip ids, no keys. A scheduled job's command holds a key, so it is never read out of the database: the cron query returns a hash of it. `build-baseline.mjs` refuses to write a file that still looks like it holds a secret.

| File | What it holds | How good it is |
|---|---|---|
| `20261221000000_baseline_schema.sql` | Enum types, tables, columns, defaults | **Reconstructed, approximate.** Built from the Supabase table list, not from `pg_dump`. Known gaps are listed at the top of the file. |
| `20261221000000_baseline_constraints_indexes.sql` | Foreign keys, unique and check constraints, 164 indexes, realtime publications | **Dumped, exact.** Primary keys are reconstructed (their unique index is exact). |
| `20261221000000_baseline_functions.sql` | All 158 functions in `public`: bodies, `search_path`, security definer flag, who may execute | **Dumped, exact.** |
| `20261221000000_baseline_policies.sql` | Row level security switched on for 49 tables, 136 policies | **Dumped, exact.** |
| `20261221000000_baseline_triggers.sql` | 63 triggers (public, storage, and the three on `auth.users`) | **Dumped, exact.** |
| `20261221000000_baseline_grants.sql` | Table privileges for `anon` and `authenticated` | **Dumped, exact** for tables. |
| `20261221000000_baseline_storage.sql` | Storage buckets and the policies on `storage.objects` | **Dumped, exact.** |
| `20261221000000_baseline_cron.sql` | Scheduled jobs and installed extensions | **Dumped.** The 21 December copy holds the commands with every token replaced; a refresh writes names, schedules, on/off and a command hash only. |
| `manifest.json` | A name and a short hash of every object above | Used by `scripts/check-live-drift.mjs`. |
| `build-baseline.mjs` | The script that writes all of the above from a folder of catalogue dumps | |

## What is missing
- Exact table DDL (`pg_dump`). It needs Docker or a Postgres 17 client, which was not available. Until then the schema file is the approximation above. Replacing it is a one-off task in the runbook.
- Column-level grants, sequence grants, default privileges, and the grants on functions beyond the `acl` comment (the dump query for them failed once and was not retried).
- The Auth settings (leaked-password protection, rate limits, email templates, redirect URLs), Edge Function secrets, and the vault: names only, never values. They live in the Supabase dashboard.
- Data. By design.

## Refreshing
1. Run the queries in `CAPTURE_QUERIES` (top of `build-baseline.mjs`) read-only against the live project, one `<name>.rows.json` per query (the runbook shows the command).
2. `node supabase/baseline/build-baseline.mjs <folder>`.
3. `git diff supabase/baseline` is the schema change since last time. Commit it with the migration that caused it.
4. `node scripts/check-live-drift.mjs --from-dir <folder>` (or `--live`) tells you whether live still matches the committed manifest. Run it before each migration batch.
