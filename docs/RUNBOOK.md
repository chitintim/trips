# Runbook

How to ship a change, undo it, switch things off, and check that the daily job ran. Written so someone who has never touched this project can follow it. Product behaviour is in [PRODUCT_MODEL.md](PRODUCT_MODEL.md); words in the app are in [GLOSSARY.md](GLOSSARY.md); what the live database looks like is in `supabase/baseline/` (see its README).

**The shape of the system.** The website is static files on GitHub Pages (https://trips.fontem.ai). Everything else is one Supabase project, ref `vrmhwfrpdaiovulornli`: Postgres with row level security, Auth, Storage, 12 Edge Functions, and two scheduled jobs (pg_cron). There is no staging copy. Production is the only database, so every step below is built to be undone or to run inside a transaction that rolls back.

**Rules that never bend**
- Nothing applies a migration for you. A person pastes it into the SQL editor.
- Every migration is additive and works with the front end and functions that are **currently live**, so any order of the three layers is safe for users in the gap. (If a migration cannot be, its header says so and the order below changes.)
- Never put a key, token, email address or real user or trip id in this repository. It is public.
- The two test-trip ids written here and in `supabase/` are made up (`7e577e57-...0001` planning, `...0002` finished). Before pasting a rehearsal, probe, check or console snippet that holds one, put the real ids in: `TEST_TRIP_ID=<planning test trip> FINISHED_TRIP_ID=<finished test trip> node scripts/with-test-trips.mjs <file>` prints the file filled in (find the ids in the app's address bar; keep them out of the repository). Unfilled, a rehearsal fails saying the test trip is not found, and rolls back.
- The finished test trip is `7e577e57-0000-4000-8000-000000000002`. It is in the "Finished" state, which hides many flows; create a second, unfinished test trip when you need to see those.

---

## 1. Release, start to finish

Order for a change that touches all three layers: **migration, then functions, then front end.** Skip the layers you did not change.

**Auth and project settings are not part of a release.** Never run `supabase config push` without reading its diff first: `supabase/config.toml` describes a local set-up, and pushing it replaces live settings (mail server, rate limits, who may sign up) with whatever the file says or leaves at a default.

### 1.1 Before anything leaves your machine
Run all of these in a clean checkout. All must pass.

```bash
npx tsc -b
npm run lint:ci
npx vitest run
npm run test:db
npx -y deno test --no-lock --allow-read --node-modules-dir=none supabase/functions
node scripts/check-contract-drift.mjs
node scripts/check-zindex.mjs
npx vite build
```

Notes: `deno test` can leave a root `deno.lock`; delete it. Never run `deno check --node-modules-dir=auto` in this repo (it overwrites `node_modules`; the cure is `rm -rf node_modules && npm ci`). Never run `npm install` unless you are changing dependencies.

CI (`.github/workflows/ci.yml`) repeats the front-end checks and adds Playwright; `.github/workflows/db.yml` runs the database suites. Deploy to Pages (`deploy.yml`) runs the front-end gates again on every push to `master`.

### 1.2 Migration: rehearse, check, apply, record

1. **Look at live first (read-only).**
   ```bash
   node scripts/check-live-drift.mjs --live
   ```
   It must say "No drift", or you must understand each line it prints. Drift means someone changed live by hand, or a migration was applied without refreshing the baseline. Fix the baseline (step 6) before adding more change on top.
2. **Pre-flight.** Run the migration's pre-flight SELECTs (a numbered group in `supabase/PRE_APPLY_CHECKS.sql`, or `supabase/rehearsal/<timestamp>_<name>_preflight.sql`). Each has a "Safe" line; read every result against it. To run them without the dashboard:
   ```bash
   npx -y supabase@latest db query --remote=vrmhwfrpdaiovulornli --read-only "$(cat path/to/preflight.sql)"
   ```
   `--read-only` makes the CLI refuse anything that writes. Use it for every query you run from a terminal.
3. **Rehearse.** Every migration has `supabase/rehearsal/<timestamp>_<name>_rehearsal.sql`. If you changed the migration, rebuild it: `node scripts/build-rehearsal.mjs`. Open the Supabase dashboard, SQL editor, paste the whole file and run it as **one batch** (never in pieces, never with a COMMIT added). It applies the migration inside a transaction, exercises it on the test trip, then raises an error on purpose so everything rolls back. The result pane must say `REHEARSAL PASS (n steps, 0 failed)`. A `FAIL` lists the failing steps first. If the pane shows no error at all, run `ROLLBACK;` on its own and investigate. Read `supabase/rehearsal/README.md` for the locks it takes (a second or three of `ACCESS EXCLUSIVE` on a few tables): run it at a quiet hour.
4. **Apply.** Paste the migration file into the SQL editor and run it. Read the header first: it says whether the file may be run twice. Do not edit it on the way in.
5. **Record it** so the history is true. In the same editor:
   ```sql
   select version, name from supabase_migrations.schema_migrations order by version desc limit 3;  -- see how the last ones look
   insert into supabase_migrations.schema_migrations (version, name)
   values ('<timestamp from the file name>', '<name part of the file name>');
   ```
   If the table has a `statements` column that is `not null`, copy what the previous rows hold. Afterwards the newest `version` in that table must equal the newest file name in `supabase/migrations/`.
6. **Refresh the baseline** and commit it with the migration, so git always shows what live looks like:
   ```bash
   node scripts/check-live-drift.mjs --live --update
   git diff --stat supabase/baseline
   ```
7. **Verify the grants.** Run the post-apply checks the migration's header lists (usually md5 of replaced functions and `has_function_privilege` for anon, authenticated, service_role).
8. **Regenerate types** if tables or columns changed: the coordinator does this after each batch (`src/types/database.types.ts` is generated, never edited by hand).

### 1.3 Edge functions
Deploy one at a time, from the repository root, after the migration is recorded. Shared files in `supabase/functions/_shared/` are bundled into every function that imports them, so **a change to a shared file means redeploying every function that imports it** (find them with `grep -rl "_shared/<file>" supabase/functions`).

```bash
npx -y supabase@latest functions deploy <name> --remote=vrmhwfrpdaiovulornli --use-api
```

Add `--yes` in a non-interactive shell and `--no-verify-jwt` **only** for the public functions (`payment-confirm`, `receipt-claim`, `email-unsubscribe`, `invite-signup`, `trip-calendar`); `supabase/config.toml` carries the `verify_jwt` setting of each. The 16 functions: `admin-invitation-account`, `auto-chase`, `delete-account`, `email-unsubscribe`, `ingest`, `invite-signup`, `nudge-draft`, `parse-receipt`, `payment-confirm`, `payment-notice`, `receipt-claim`, `receipt-notice`, `refresh-fx-rates`, `reorganize-plan`, `trip-calendar`, `trip-chat`.

**Order for the wave-1 release** (migrations B, C, H, E, D first, in that order; the front end as in section 1.4). Run each command from the repository root with `--remote=vrmhwfrpdaiovulornli --use-api --yes` as above, one function at a time. Before the first deploy, record the current versions (`list_edge_functions`) for rollback.

1. **Migration C (`ai_budget`) must be live before ANY AI function is deployed** (`trip-chat`, `parse-receipt`, `ingest`, `nudge-draft`, `reorganize-plan`). Check: `select to_regprocedure('public.ai_budget_reserve(uuid,uuid,text,numeric,boolean)') is not null;` is true and `select scope from ai_budget_config` lists all seven rows. Without it every assistant request is refused with a 503. Migration B (purge job) should be live too, or the public rate-limit tables grow.
2. **`ingest` first, alone, as a canary** (new import map, the real DNS lookup, a cross-folder import). Run its smoke tests before anything else: a normal public page pasted into "Paste a link" on the test trip must read (a `success: true`, one settled row in `ai_budget_reservations`), and `{"trip_id":"<test>","url":"http://169.254.169.254/latest/meta-data/"}` must answer 422 "Couldn't read that page" with no new `ai_usage` row. Read the function's logs: a line beginning `ingest: DNS lookup failed unexpectedly` means the lookup itself is failing on the real runtime (every link would be refused): stop and fix that before going on. The other functions do not depend on it.
3. `nudge-draft`, `parse-receipt`, `reorganize-plan`, then `trip-chat` (send one assistant message on the test trip straight after).
4. `receipt-notice`, `receipt-claim` (**`--no-verify-jwt`**), `payment-confirm` (**`--no-verify-jwt`**), `admin-invitation-account`.
5. **`refresh-fx-rates`, only after migration D (`apply_fx_rate`) is live and after the dry run.** Before D it runs but every write fails (it now answers 500 when every attempt fails). (From the second release the cron job authenticates with its own secret: section 1.7, step (6).) First call it once with the service-role key as a **dry run**, which writes nothing: `curl -X POST "$SUPABASE_URL/functions/v1/refresh-fx-rates" -H "Authorization: Bearer $SERVICE_ROLE_KEY" -H 'Content-Type: application/json' -d '{"dry_run": true}'`. Read `wouldUpdate` and `sample` in the answer (and the log lines "would change"). The job only fills a missing rate and finishes a rate left provisional (its own `latest`, or a dated rate within 7 days of the payment that predates the payment date's business day); it never changes a rate an expense has carried since it was entered, nor a manual one. If the count or the sample is not what you expect, stop. Counting the same rows by hand: `select count(*) from expenses e join trips t on t.id = e.trip_id where t.settlement_snapshot is null and e.currency is distinct from coalesce(t.base_currency,'GBP') and e.fx_rate is null;`. Then let the nightly job run, or call it without `dry_run` and check `failed` is 0.
6. **The new front end must be live before `auto-chase` and `payment-notice`.** Both build the new `#t=` payment links (`auto-chase` through the shared payment-notice code); the old front end only reads `?t=`, so the emailed links would be dead. Deploy `auto-chase`, then `payment-notice` last.

Which functions take `--no-verify-jwt`: `payment-confirm` and `receipt-claim` (and, from the second release, `email-unsubscribe` and `invite-signup`). Every other function is deployed with no extra flag (`verify_jwt = true` in `supabase/config.toml`): `trip-chat`, `parse-receipt`, `ingest`, `nudge-draft`, `reorganize-plan`, `refresh-fx-rates`, `auto-chase`, `receipt-notice`, `payment-notice`, `admin-invitation-account`. Example: `npx -y supabase@latest functions deploy ingest --remote=vrmhwfrpdaiovulornli --use-api --yes`; and for a public one `npx -y supabase@latest functions deploy payment-confirm --remote=vrmhwfrpdaiovulornli --use-api --yes --no-verify-jwt`.

Rolling back: if migration C is rolled back, roll the AI functions back first (otherwise they refuse every request).

Smoke test after each deploy: open the function's logs in the dashboard (Edge Functions, the function, Logs) and trigger it once from the app on the test trip. A function that changes the assistant's prompt, tools or loop must also be proven with real requests before it replaces the live one (the chat gate in 1.8); with a working API key, also run the paid evaluation (`scripts/eval-trip-chat.ts --run --max-spend 1`, key from your shell environment, never printed), which stops at the ceiling before the last cases.

### 1.4 Front end
Push (or merge) to `master`. `deploy.yml` runs the gates, builds with the repository secrets `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` and the variable `VITE_BASE` (`/`), and publishes to Pages. Watch the run in GitHub, Actions. People with the app open get the new version on their next load; a service worker (`public/sw.js`) can keep an old one for a visit, which is why migrations must stay compatible with the previous front end.

### 1.5 After a release
Check the live site loads and sign-in works, open the test trip, and read the last few minutes of function logs. If you touched anything the daily job uses, do section 4 the next morning.


### 1.6 Wave-1 release: the one list to follow

This is the single source for releasing the five wave-1 migrations (B, C, H, E, D), their edge functions and the front end. Section 1.2 explains each step; this section gives the order and the checks. Files are in `supabase/migrations/` (migration), `supabase/rehearsal/` (pre-flight, rehearsal, rollback).

**Ground rules for the whole release**
- **One at a time, at a quiet hour** (late night UK). Rehearsals and applies hold write-blocking locks while they run (B on `trip_participants`, E on `expenses`, D on `settlements`, `trips`, `settlement_carryovers`), and the AI budget rehearsal holds the budget lock. Never run a rehearsal and an apply in two tabs at once. Read each result before you start the next step.
- **Fail fast.** Every migration, rehearsal and rollback file begins with `SET LOCAL lock_timeout = '5s'` and `SET LOCAL statement_timeout` (60 to 120 s), so one that cannot get its locks quickly stops with an error and changes nothing, instead of queueing in front of people saving. `SET LOCAL` only works inside a transaction, so paste a migration like this (the files themselves contain no BEGIN or COMMIT):
  ```sql
  BEGIN;
  SET LOCAL lock_timeout = '5s';
  SET LOCAL statement_timeout = '120s';
  -- paste the whole migration file here, unedited
  COMMIT;
  ```
  If it errors, run `ROLLBACK;` on its own, read the error, and do not retry blindly. A lock timeout means someone was writing: wait a minute and retry once.
- **Before the first step.** `node scripts/check-live-drift.mjs --live` says "No drift" (or you understand each line). Note the current edge function versions (`list_edge_functions`) for rollback. Run the full suite of 1.1 on the commit you are releasing. Re-run each migration's pre-flight **immediately before** that migration: the counts change as people add expenses.
- **Order of layers.** All five migrations, then the AI functions, then the front end, then the two email functions. Between steps every old client keeps working (each migration is written for the front end and functions that are live today).

**The five migrations.** For each: pre-flight (read-only, paste or `db query --read-only`), rehearsal (paste as one batch, expect `REHEARSAL PASS`, it rolls back), apply (wrapper above), record it (1.2 step 5), then the checks. Rollback file in the last column.

| # | Migration | Pre-flight | Rehearsal | Rollback |
|---|---|---|---|---|
| B | `20261221090000_api_surface_hardening.sql` | `20261221090000_api_surface_preflight.sql` | `20261221090000_api_surface_rehearsal.sql` | `20261221090000_api_surface_rollback.sql` |
| C | `20261221100000_ai_budget.sql` | `20261221100000_ai_budget_preflight.sql` | `20261221100000_ai_budget_rehearsal.sql` | `20261221100000_ai_budget_rollback.sql` |
| H | `20261221110000_time_zones.sql` | `20261221110000_time_zones_preflight.sql` | `20261221110000_time_zones_rehearsal.sql` | `20261221110000_time_zones_rollback.sql` |
| E | `20261221120000_save_expense.sql` | `20261221120000_save_expense_preflight.sql` | `20261221120000_save_expense_rehearsal.sql` | `20261221120000_save_expense_rollback.sql` |
| D | `20261221130000_ledger_v2.sql` | `20261221130000_ledger_v2_preflight.sql` | `20261221130000_ledger_v2_rehearsal.sql` | `20261221130000_ledger_v2_rollback.sql` |

**What must be true before each apply (stop and ask if not)**
- **B.** Every "must" row ok; no trip without an active organiser (0); the 17 replaced functions have the expected bodies; 12 people are marked removed today and lose all access (their money pages included): read who, and check none is a person who should still be on a trip. Removed people **stay visible by name** in the money history of people who shared a trip with them.
- **C.** `consume_rate_limit` is still the old body; no feature in use that the config does not know (none); no `purge-logs` job needed first but B should already be live.
- **H.** Nothing of it exists yet (a = 0, b = 0, c = 0); 1194 zone names. The whole file, group D included, runs before the apply (it reads no time-zone column).
- **E.** All "must" rows ok; the "names free" row ok; the info rows are numbers to look at: plain expenses whose splits do not add up (re-saving such an old expense with its stored splits would be refused; the editor sends fresh splits), foreign expenses without a rate (0), inactive split people (an edit may keep them). `currency_exponent` is not executable by the read-only CLI role: that one info row (the "splits do NOT add up" row) fails through `db query --read-only` with `permission denied for function currency_exponent`; run it in the SQL editor.
- **D.** Payments in another currency (0), foreign expenses without a rate (0), carryovers (0), the one frozen trip (it stays as it is), the number of plain expenses whose splits do not add up (the new rule shares the base total in proportion: read the rehearsal's COMPARE list, per trip).

**Checks after each apply** (read-only SQL editor, then smoke-test in the app on the test trip)
- **B.** `supabase/checks/api_surface.sql`: every row ok. `select jobname, schedule from cron.job where jobname = 'purge-logs';` has one row. Smoke as three people: a normal active member (money page loads, names show), the site admin, and one removed person (an empty app and no error loop). A removed person's name still shows in the money history of the others.
- **C.** `select scope, daily_usd, monthly_usd from ai_budget_config order by 1;` shows 7 rows (`site` 15 / 150, `user:organizer` 3, `user:participant` 1.5, four `feature:` rows) and `select count(*) from rate_limit_config;` is 8; `select jobname from cron.job where jobname = 'ai-budget-expire';` has a row. Never delete the `site` row (every AI call would then be refused).
- **H.** `select table_name from information_schema.columns where column_name = 'time_zone' and table_schema = 'public';` shows `trips` and `users`; `set_my_time_zone` exists. No trip has a zone until an organiser sets one.
- **E.** `select to_regprocedure('public.save_expense(jsonb,jsonb,uuid,timestamptz)');` is not null; `select tgname from pg_trigger where tgrelid = 'public.expenses'::regclass and not tgisinternal;` lists `trg_log_expense_change`, `trg_log_expense_delete`, `trg_guard_expense_payer_change`. In the app (old front end is fine): add and edit an expense on the test trip, then `select action, actor, before, after from expense_history where trip_id = '<test trip>' order by seq;` shows the create and the edit in order. **Rows are ordered by `seq`, never by `at`.** If an expense ever fails to save and the log says `expense_history not written`, the history failed open: the expense was saved, only its log row is missing (look at the database logs for that line).
- **D.** `select proname from pg_proc where proname in ('trip_ledger_minor','apply_fx_rate');` has both; the frozen trip is still frozen (`select id, settlement_snapshot is not null from trips where settlement_snapshot is not null;`). Freezing an unfrozen trip from the OLD front end works even when two people are a penny out (the check allows one penny for everybody plus one per foreign-currency expense a person is in). Then refresh the baseline (1.2 step 6) and regenerate `database.types.ts`.

**Functions, in this order** (details and smoke tests in 1.3, which this list matches)
1. After **C**: `ingest` first and alone (canary), then `nudge-draft`, `parse-receipt`, `reorganize-plan`, `trip-chat`.
2. `receipt-notice`, `receipt-claim` and `payment-confirm` (both `--no-verify-jwt`), `admin-invitation-account`.
3. After **D**: `refresh-fx-rates`, only after its dry run reads sensibly. It fills a missing rate and replaces a provisional one; `apply_fx_rate` also refuses (reason `final`) to overwrite a rate that is final, one the expense carried since entry, or a manual one.
4. After the front end is live: `auto-chase`, then `payment-notice` last.

**Front end.** Push to `master` once B, C, H, E and D are recorded (1.4). The new front end saves expenses through `save_expense` (needs E), reads time zones (needs H) and the ledger rule (needs D). Ship it soon after D: until then the old front end still works (it freezes within the penny tolerance), but its balances can differ by pennies from the server's.

**Rolling back.** Reverse order D, E, H, C, B, running the matching rollback file as one batch (each starts with `BEGIN` and the timeouts). Roll the front end back first if it needs the migration (E: it calls `save_expense`; D: the rule), and roll the AI functions back before C. The E rollback keeps the history table; the D and B rollbacks restore the previous function bodies and policies; the H rollback refuses while any time zone is saved. Delete the migration's row from `supabase_migrations.schema_migrations` afterwards.

**Known gaps (accepted for this release; planned for later)**
- **DB-04.** Older inline money policies B does not touch (`expense_splits` "Expense creators can update/delete splits" and "Users can settle their own splits", `expense_item_claims` update/delete own, `expense_line_items` delete by payer, `expense_allocation_links` delete by creator, `settlements` update by a party). A removed person cannot read the rows, so these are mostly dead, but removal does not cut them off in the policy text. Planned for W3-C. Also still true: any member can change the amount of their own split row on an unfrozen trip (owner decision F-6).
- **`invitations.code`** has a default that calls `generate_invitation_code()`, which signed-in people can no longer run. Every insert path is `create_invitation` (security definer) or the service role; the app has no direct insert. A hand-written direct `INSERT` by a signed-in admin through the API would fail with a permission error: use `create_invitation`.
- **Split rounding.** `save_expense` accepts a split whose total is within half a minor unit per person of the amount (13p for 26 people); the ledger scales the shares so balances still add up, but a person's stored split can differ by pennies from the expense.
- **Replay.** Sending the same create twice returns the first answer without comparing the data (a double tap is harmless; a retry with edited data keeps the first version).
- **Spurious "changed meanwhile".** Any write to an expense (a claim moving its status, the nightly job) moves `updated_at`, so an open editor can be told to reload. An admin who is not on a trip can edit its expenses but not create one.
- **AI spend under-count.** If the `ai_usage` write fails, the settled amount is not counted by later reservations; the over-count while both exist is the safe direction. A person can overshoot their own cap by one call (see 3.3).
- **Guard on carryovers / base currency.** `guard_frozen_trip_money` treats a client's security-definer call as a client too; no function writes those today.
- **The baseline files drop column precision.** `supabase/baseline/*_baseline_schema.sql` shows `expenses.amount` as plain `numeric`; live is `numeric(10,2)` (amounts) and `numeric(10,6)` (`fx_rate`), checked 2026-12-21. `save_expense` therefore refuses amounts of 100,000,000 or more and rates of 10,000 or more, and a currency with more than 2 decimals (such as KWD) beyond 2 decimals, instead of letting the database round or overflow.
- pglite is one connection: lock queueing, the stale-reservation race and lock waits on hot tables are not tested; they rest on reading the code and on the quiet-hour rule above.

---

### 1.7 Second release (the thirteen later packages): the one list to follow

Releases branch `rest` on top of what is live after wave 1 and the fixes of 22 December (`master` = `b0063db`, five wave-1 migrations, 136 rows in `schema_migrations`). Start only when 1.1 passes on the commit being released. Ground rules: one step at a time, quiet hour, never leave a step half done. Do not push the front end before all eight migrations are applied.

Names used below: `REF=vrmhwfrpdaiovulornli`, `F=https://vrmhwfrpdaiovulornli.supabase.co/functions/v1`, "the test trip" = `7e577e57-0000-4000-8000-000000000001` ("ZZ Test — planning", the owner only; if a step needs an unfinished trip, this is it). No email to anyone but the owner; at most 3 assistant messages.

#### (1) Read-only pre-flights (change nothing)

```bash
git log --oneline -1 master            # still b0063db (or understand what moved)
node scripts/check-live-drift.mjs --live
npx -y supabase@latest db query --remote=$REF --read-only "select count(*), max(version) from supabase_migrations.schema_migrations"   # 136, 20261221130000
npx -y supabase@latest functions list --project-ref $REF                       # write down every version: these are the rollback targets
npx -y supabase@latest db query --remote=$REF --read-only "$(cat supabase/rehearsal/<file>_preflight.sql)"   # one per migration, all eight, read against each "Safe" line
```
Previous front end: nothing happens. Rollback: nothing to undo.

#### (2) Database: eight migrations, in this order

For EACH row: pre-flight (read-only) → rehearsal (paste the whole `_rehearsal.sql` file as one batch; it ends in `REHEARSAL PASS` and rolls itself back; anything else: stop) → apply the whole migration file in ONE transaction (the SQL editor does that with a pasted file; from a file, wrap it in `begin; ... commit;`) → add the row to `supabase_migrations.schema_migrations` → post-check → only then the next. Section 1.2 has the commands.

```sql
insert into supabase_migrations.schema_migrations (version, name) values ('<timestamp>', '<name>');
```

| # | Version and name (file in `supabase/migrations/`) | Files in `supabase/rehearsal/` | Post-check (read-only) | What someone on the previous front end notices | Rollback |
|---|---|---|---|---|---|
| 1 | `20261222090000` `atomic_creates` | `…_atomic_creates_preflight.sql`, `…_rehearsal.sql` | pre-flight group A now says 6 | Nothing. Edits to expenses, bookings and questions always move `updated_at`. | Statements in the migration header |
| 2 | `20261222100000` `admin_health` | `…_admin_health_preflight.sql`, `…_rehearsal.sql` | `select public.health_ping();` answers `ok: true` | Nothing. Adds `health_ping`, the one new function signed-out visitors can call. | Header |
| 3 | `20261222110000` `questions_one_scope_rule` | `…_questions_one_scope_rule_preflight.sql`, `…_rehearsal.sql` | the pre-flight's bodies now differ; `has_function_privilege('anon', …)` still false for the three | People who are out no longer count in decisions. | Re-create the three functions from `supabase/baseline/…_functions.sql` |
| 4 | `20261222120000` `plan_apply` (needs 1) | `…_plan_apply_preflight.sql`, `…_rehearsal.sql` | pre-flight group A: columns 2, functions 4, index 1 | A stale tab's "Put on the plan" for an option already there gets an error instead of a second entry. | Comment block at the bottom of the migration |
| 5 | `20261222130000` `dashboard_rpc` | `…_dashboard_rpc_preflight.sql`, `…_rehearsal.sql` | pre-flight group A: a = 1 | Nothing. | Header |
| 6 | `20261222140000` `people_waitlist_invites` (needs 1) | `…_people_preflight.sql`, `…_rehearsal.sql` | pre-flight group B: 5, 1, 17 functions, 5 triggers | A full trip really is full; the last organiser cannot be removed or demoted; people are removed, never deleted; an old cached tab cannot use a new organiser link. | `…_people_rollback.sql` |
| 7 | `20261222150000` `reminders` | `…_reminders_preflight.sql`, `…_rehearsal.sql` | pre-flight A: a = 3, b = 1, c = 2, d = 0; group C: still NO default; `select pg_get_constraintdef(oid) from pg_constraint where conname = 'reminder_engine_config_mode_check';` lists FOUR modes (with three, stop) | Nothing: the new-trip "reminders on" default is set in step (6), not here. | Cron statement 7 first if the cut-over ran, then the header |
| 8 | `20261222180000` `money_ux` | `…_money_ux_preflight.sql`, `…_rehearsal.sql` | pre-flight 1: the three functions exist with those arguments | Nothing until the new front end records a payment by hand. Signed-in people can no longer read who added an expense. | `…_money_ux_rollback.sql` |

After migration 5 (or any time after), the two indexes of `supabase/rehearsal/20261222130000_dashboard_indexes_concurrent.sql`, **one statement at a time, never in a transaction**; its statement 3 must show both valid (an invalid one: `DROP INDEX CONCURRENTLY`, create again). Previous front end: nothing. Rollback: `DROP INDEX CONCURRENTLY IF EXISTS` each.

Never run `…090000_atomic_creates` again once `…120000` or `…140000` are applied (it would put back a `save_booking` without end dates and a `redeem_invitation` that accepts switched-off links; the file refuses, do not rely on it), and never re-run the wave-1 `20261221120000_save_expense` after `…180000`. Roll the database back only after the functions and front end that use it, newest migration first.

Finally `node scripts/check-live-drift.mjs --live --update` and commit the baseline.

#### (3) Secrets (none is typed, shown or stored in the repo)

```bash
# Once, ever. Never regenerate it: every unsubscribe link already emailed would stop working. Skip if `secrets list` already shows the name.
npx -y supabase@latest secrets list --project-ref $REF | grep -c UNSUBSCRIBE_SECRET
npx -y supabase@latest secrets set UNSUBSCRIBE_SECRET="$(openssl rand -hex 32)" --project-ref $REF
```
The exchange-rate job's cron secret needs no command here: cron section 8a (step 6) generates it inside the database, and the function and the job both read it from `app_secrets`. Also needed, on your own machine only: a working `ANTHROPIC_API_KEY`, then the chat evaluation (`scripts/eval-trip-chat.ts --run`) before `trip-chat`. Previous front end: nothing. Rollback: leave the secrets.

#### (4) Edge functions, in this order, BEFORE the front end

`npx -y supabase@latest functions deploy <name> --project-ref $REF` (add `--no-verify-jwt` where marked). Deploy one, run its gate straight away, and roll back that function (deploy the folder from `git archive b0063db supabase` in a scratch directory) if it fails. Offline tests cannot show that the model API accepts a request: the gates marked "real request" are required.

| # | Function | Flag | Gate | Previous front end |
|---|---|---|---|---|
| 1 | `ingest` | | **real request** B: (a) paste a link to a public page; (b) booking text with a travel date and a different "booked on" date: the travel date is shown; (c) a receipt as text is read as a receipt. 200 each, no `API error` in the logs | Works as before |
| 2 | `parse-receipt` | | **real request** A: one synthetic multi-line receipt photo and one one-page PDF, one with a total that does not add up. Lines and category shown, one `ai_usage` row each, no `API error` | Extra fields are ignored. A very long scan may take longer than the old screen waits |
| 3 | `reorganize-plan` | | **real request** C: Organise with AI, "add one question about dinner": 200, one proposal; discard it | Works as before |
| 4 | `trip-chat` | | **real request** D (at most 3 messages): (1) "Who is coming, and are there places left? Then what are my to-dos?" (2) "Propose a to-do for me: book the transfer, tomorrow", discard the card. Keep the third for a retry. Streams, `ai_usage` row, no `Stream API error` | Works as before |
| 5 | `refresh-fx-rates` | | no-token call 401; the dry run is cron section 8e in step (6) | Nothing |
| 6 | `email-unsubscribe` (**new**) | `--no-verify-jwt` | `curl -si "$F/email-unsubscribe?t=bad"` 302 to `https://trips.fontem.ai/unsubscribe#t=bad`; `curl -si -X POST -H 'content-type: application/json' -d '{"t":"bad","action":"check"}' "$F/email-unsubscribe"` 400 `{"ok":false,"state":"invalid"}` | Not used yet |
| 7 | `invite-signup` (**new**) | `--no-verify-jwt` | preflight from `https://trips.fontem.ai` 204; POST with no Origin 403; `{"action":"check","code":"ZZZZNOPE"}` with that Origin `invalid_code`; a real code `valid` | Not used yet |
| 8 | `payment-notice` | | boots: no token 401 | Emails now link with `#t=` (live pages accept it since wave 1) |
| 9 | `payment-confirm` | `--no-verify-jwt` | bad token 400 | Same |
| 10 | `receipt-notice` | | boots: no token 401 | Same |
| 11 | `receipt-claim` | `--no-verify-jwt` | bad token 400 | Same |
| — | `auto-chase` | | **NOT yet: it waits for the front end** (its emails link to `/unsubscribe`, and it starts in `dry_run`). Step (6). | The live reminder job keeps running |

`admin-invitation-account` is unchanged (14 functions in all). `nudge-draft`, and `ingest` with a photo or PDF, have their own gates (in 1.8).

#### (5) Front end

Fast-forward `master` to the released commit and push (the owner's four uncommitted expense files are not touched by `rest`; if git refuses, stop). Watch the Actions run for this push:
- `checks` green (typecheck, `lint:ci` with the wording check, z-index, unit tests in three time zones, contract drift, database suites, Deno tests and type check, build);
- `build`: the "kept previous releases' assets" line, and `check-retained-assets` passes;
- `deploy` green; then `/version.json` shows the commit, `/assets/retained.json` lists `b0063db`'s files, a deep link loads, `/unsubscribe` shows "This link is not valid";
- CI (which now also runs the built-app browser tests, `playwright.browser.config.ts`, on Chromium and WebKit) and Database tests green too. The uptime check starts on this push and needs `health_ping` (migration 2). It reports one failure if no reminder heartbeat exists by 11:15 UTC.

Previous front end (a tab left open): keeps working; it is offered the new version. Rollback: `git revert` the release on `master` and push (the database and functions stay: they accept the old front end).

#### (6) Cron cut-over, LAST

File `supabase/rehearsal/20261222150000_reminders_cron_cutover.sql`; run its statements one at a time, never the whole file. It has been run on live and must never be run there again (the guard at its top refuses a paste of the whole file). Not within a few minutes of 09:00 UTC. In one sitting:

1. Deploy `auto-chase`. Unauthenticated call: 401. At once run statement 1b (`mode = 'digest_preview'`), then statements 1 and 2 (hourly).
   *Users:* waitlist offers, receipt notices and "We have an answer" are sent as usual; the rest of the daily email pauses and is only logged. *Rollback:* statement 7, in its order.
2. Send one test digest to the owner: `{"test_digest":{"trip_id":"<test trip>","user_id":"<owner>","to_email":"<owner>"}}` (needs one open dated to-do; writes nothing). The sender reads "Tim's Trip Planner". Open "Stop all reminder emails": the page asks, stops, and can turn them back on. The mail has the one-click unsubscribe header. Turn the owner's reminder emails back on in the profile.
3. Section 8, the exchange rates and both timeouts: 8a, 8b, 8c, 8d (both rows `true, true`), 8e (a dry run through the job's own request; it writes nothing), wait a minute, 8f (200, `"dryRun":true`; note how many it would change), 8g only if that looked right (one real run; a minute later 200, and a rate stored just now). No step of section 8 moves a schedule, so there is nothing to put back.
   *Users:* foreign-currency expenses with no rate or a provisional one get one; frozen trips and typed rates are never touched. *Rollback:* none needed for the job (the old function ignores the header).
4. After about 24 hours read what would have been sent (statement 3). If right: statement 4 (`live`), then at once statement 5 (new trips start with reminders on; write down the time it prints).
   *Users:* one daily email at 08:00 their own time. *Rollback:* statement 6 (kill switch) or 7.

Do not run statement 5 before the new `auto-chase` is deployed and `live`: the old function ignores the mode and would email a new trip's members.

#### (7) Live checks, on the test trip

No email to anyone but the owner, at most 3 assistant messages (gate D counts).
- Today, Plan, Money, People load; no console errors (watch for Content-Security-Policy violations on the map and a receipt PDF).
- Add an expense, delete it, undo; the history shows create, delete, restore. Record a payment to yourself is refused (there is nobody else); do not add people.
- Book something with an end date; put a decided option on the plan once.
- Make an organiser invite link, open it signed out, switch it off.
- Dashboard, Health tab: eight cards; Reminders green after the next hourly run (amber "queued but did not finish" means the cron call is being refused: section 4); Exchange rates green after 8g.
- Back button: open a sheet, press Back, the sheet closes and the trip stays.

Rollback of anything found: the layer it belongs to (section 2), front end first.

#### (8) The owner afterwards

1. One real sign-up with a new address through an invite link, while "Allow new users to sign up" is still ON (section 9, step 3).
2. Then turn open sign-up OFF (section 9), last. Previous front end: its sign-up page stops working ("Signups are currently disabled"), which is why it goes last. Rollback: switch it back on.
3. On a real phone: a HEIC photo twice (receipt and avatar), a receipt PDF, the back gesture with sheets and a half-typed form, airplane mode then open a trip, lock for an hour and unlock, the Android share target.
4. Set the time zone of each upcoming trip (Trip settings); Japow 2027 is `Asia/Tokyo`.
5. Paste the three sign-in, sign-up and password reset email templates (section 11).
6. Delete the two synthetic receipt PDFs in the `receipts` bucket when convenient.

Afterwards (whoever released): regenerate `src/types/database.types.ts`, run `node scripts/check-live-drift.mjs --live`, and refresh old tabs before reading anything into odd behaviour.

#### What each reminder mode does (`reminder_engine_config.mode`)

| Mode | Emails | Writes |
|---|---|---|
| `off` | none | none |
| `dry_run` (the migration's starting value) | none | only what the old once-a-day job already did by itself: trip stages follow their dates (UTC), questions are decided at their answer-by time, receipt claim deadlines are applied. No waitlist offers. |
| `digest_preview` (the 24-hour window) | waitlist offers, receipt reminders and results, and "We have an answer" are sent as in `live`; everything else in the new daily email is only logged in `reminder_run_log.plan` | as `live` for what it sends |
| `live` | all | all |

A request with `{"dry_run": true}` sends nothing and changes nothing except its own `reminder_run_log` row, in any mode. Payment and receipt emails sent by a person's action come from their own functions and are not affected by the mode. Do not stay in `digest_preview` longer than needed. **If `auto-chase` must be rolled back**, the old version ignores the mode: follow cron statement 7 in its order.

### 1.8 Third release: the one list to follow

Archive / leave / delete a trip, data download and account deletion, calendar links, saved payment details, five more assistant actions, the money lockdown (part A only) and the known gaps. Section 1.2 explains each database step. Everything here was proven on a local database and against a mocked backend only.

**Do not apply `20261223160000_money_lockdown.sql` in this release** (see (7)).

#### (0) Two sittings, then the lockdown a week later

| When | What |
|---|---|
| Before day 1 | (1). `git archive f755f5b supabase` into a `rollback-f755f5b/` folder: **the function rollback source is `f755f5b`** (the live hotfix), not `13fb64a` |
| Day 1 | migrations 1 to 7 of (2): everything except the money functions. The current front end stays. Then wait overnight: `client_errors` and the Health tab show nothing new |
| Day 2 | migration 8 (money, part A), functions (4), the chat canary, the front end and `trip-chat` (5), then the live checks (6) |
| A week or more later | the money lockdown (7), with its own go-ahead |

Each database step: not between :55 and :10 (hourly job) and not around 16:30 UTC (exchange rates). Creating the triggers takes brief exclusive locks on `trips`, `users` and `trip_participants` (rehearsals too, so each run can pause the app for a few seconds); `lock_timeout = 5s` fails safe. The database stays ahead of the front end throughout, and the safe place to pause is after any whole migration.

#### (1) Before anything (read only)

1. Live is the second release plus its two hotfixes: the front end's `/version.json` shows `17efa9b…` (the design-review fixes), and the edge functions are still those of `f755f5b` (`17efa9b` changed no function). Note the build ids you see; a build that is not on the lockdown's list of older builds (section (7)) is added there before part B.
2. `git merge-base --is-ancestor 17efa9b <released commit>` succeeds. CI and Database tests are green on the released branch (Database tests includes the live-shaped dry run and the two-connection races).
3. Run every pre-flight (`supabase/rehearsal/202612230*_preflight.sql` and `…202612231[0-5]*_preflight.sql`, eight files) with `npx -y supabase@latest db query --remote=vrmhwfrpdaiovulornli --read-only`, one statement at a time.
   Results on live on 2026-12-22 (counts only): 090000 four bodies expected, not applied, never-confirmed accounts 2; 100000 all three rows `ok = true`; 110000 no new names, five replaced bodies expected, **3 replies whose condition date has passed**, no blocking foreign keys; 120000 `a_missing = 2` (until 110000 is in; its group B expects `1, 0, 1, 0`), admins 1, profiles without a sign-in 0; 130000 all free, 0 people with free-text details; 140000 `policies = 20`, `new_functions = 0`, `helpers = 2`; 145000 `sync_functions = 2`, `new_functions = 0`, `mismatch = 0`; 150000 `new_functions = 0`, six bodies expected.
4. Record the current function versions (`list_edge_functions`) for rollback.
5. **Write probe**: run `supabase/rehearsal/third_release_write_probe.sql` in the SQL editor (it rolls back). It must say `PROBE PASS`. Keep the line: every later run must say the same (three steps more once the calendar table exists).

#### (2) Database: eight migrations, in this order

For each: pre-flight, then the rehearsal (the whole `…_rehearsal.sql` in the SQL editor: must answer `REHEARSAL PASS` and changes nothing), then the migration (wrapped in `BEGIN; … COMMIT;`, section 1.2), then record it, then the check, **then the write probe again**. One at a time. Each rehearsal expects the ones above it to be applied already. All of them, and the probe, pass locally on a live-shaped database (`node supabase/tests/pglite/run.mjs livethird`).

| # | Day | File (`supabase/migrations/`) | What changes | Check after | A tab left open on the current front end |
|---|---|---|---|---|---|
| 1 | 1 | `20261223090000_known_gaps` | "Put on the plan" and "Decide" at the same moment; a conditional-reply deadlock; a by-hand purge of never-confirmed sign-ups; the Health money card | Health tab, **Money adds up is green** | Nothing, except the card |
| 2 | 1 | `20261223100000_calendar_links` | `calendar_feed_links`, four functions, `trip_actions.updated_at` | `select has_function_privilege('anon','public.calendar_feed(text)','EXECUTE'), has_function_privilege('authenticated','public.calendar_feed(text)','EXECUTE');` both false | Nothing |
| 3 | 1 | `20261223110000_trip_lifecycle` | Archive (with a fast exit and an off switch), hide, leave, delete; `users.is_test`; the past-date rule on a conditional reply moves from a constraint to a trigger; the claim-link view knows "archived"; `my_dashboard`, `join_trip_via_link` replaced | `select count(*) from pg_trigger where tgname='aa_guard_archived_trip';` is 31; `select has_table_privilege('authenticated','public.trips','DELETE');` false; `select enabled from public.archive_guard_switch;` true; one hourly job finishes (`job_runs` ok) | Removing somebody now also gives their open to-dos back to "anyone" (no message). Deleting a trip row directly is refused (no screen does it). Nothing can be archived yet |
| 4 | 1 | `20261223120000_data_rights` (needs 3) | Account deletion and time-zone choice (details: **1.8.1**). The sign-in tables are not touched; one guard trigger is added to every public table | the queries in 1.8.1, "Checks after applying" | Nothing. Upload a photo (a receipt or a profile picture) from the old app: it must work. In the Supabase dashboard, deleting a user who has money records or a trip others are on is now refused |
| 5 | 1 | `20261223130000_payment_handles` | `payment_handles`, its functions, a "details changed" trigger on `users.payment_details` | `select has_table_privilege('anon','public.payment_handles','SELECT');` false; save free-text payment details from the old app | Nothing |
| 6 | 1 | `20261223140000_removed_member_policies` | Somebody taken off a trip loses its questions, options, comments, choices, own votes and reactions, and receipt files (no money in it) | `select count(*) from pg_proc where proname in ('_can_edit_plan','_receipt_file_locked');` is 2 | Nothing for anybody on the trip |
| 7 | 1 | `20261223145000_profile_email_guard` | A signed-in person can no longer write the `email` column of their own profile (the address every reminder and notice is sent to). Sign-up, the confirmed email change and the admin's correction still set it | `select tgenabled from pg_trigger where tgname='zz_guard_profile_email';` is `O`; save your name in the old app | Nothing (no screen sends the column) |
| 8 | 2 | `20261223150000_money_rpcs` (part A) | Money functions; `save_expense`, `record_payment` and the receipt functions replaced; direct writes are counted, not refused; `reitemize_expense` takes the version the form was opened with; 12 triggers move an expense's version with every claim, answer, line and split | `select obj_description('public.delete_expense(uuid)'::regprocedure,'pg_proc');` shows `money rpcs since …`; `select pg_get_function_identity_arguments(oid) from pg_proc where proname = 'record_payment';` is one row ending `p_ask_duplicate boolean`; from the **old** front end add, edit, delete and Undo an expense and record a payment; `supabase/checks/money_integrity.sql`; the two queries under "Part A, extra checks" below | Saving works. Two new refusals, each shown as a plain sentence by the old screen: only the payer, whoever added it or an organiser can change an expense's amount, currency, rate or payer; an itemised total cannot be changed on its own. A person removed from a trip can no longer use their receipt link. Recording a payment is as today (no "already recorded" question: only the new front end asks for it). **New:** saving an edit is refused ("Someone else changed this expense…") when anyone, the person included, claimed or unclaimed, answered "That's everything" or "not there", or the leftovers were shared, since the form opened (before, only a change of receipt status did that). The form keeps what was typed and saving again works. Re-itemising and switching off itemised split in the current front end are not affected |

After migration 5 and again after migration 8, run `select public.attach_deleted_account_guards();` (SQL editor) so that tables made after migration 4 refuse deleted accounts too (130000 also calls it itself); then the "unguarded tables" query in 1.8.1 must return no rows.

**Part A, extra checks (migration 8).**

1. `select pg_get_function_identity_arguments(oid) from pg_proc where pronamespace = 'public'::regnamespace and proname = 'reitemize_expense';` returns exactly **one** row, ending `p_expected_updated_at timestamp with time zone`.
2. `select c.relname, t.tgname, t.tgenabled from pg_trigger t join pg_class c on c.oid = t.tgrelid where t.tgname like 'trg\_touch\_expense\_%' order by 1, 2;` returns **12** rows, every `tgenabled` = `O`: `trg_touch_expense_del`, `trg_touch_expense_ins` and `trg_touch_expense_upd` on each of `expense_claim_responses`, `expense_item_claims`, `expense_line_items`, `expense_splits`.
3. The write probe now also covers: `new.version.form_opened_before_the_claim` (saves before part A, refused `stale` after it), `old.convert.*` (the current front end's direct switch back to a plain split, on an unclaimed receipt) and `old.cleanup.*` (its direct clean-up of a half-made receipt).
4. The write probe also covers (added 2026-12-23, each checked for what it leaves behind): a new trip (`create_trip_v2`), a single-use code and `redeem_invitation`, the waitlist offer, withdrawal and move, resetting replies, a member's own note, a group to-do tick, deleting a to-do and a thing to bring, editing and deleting an announcement, the receipt-claim writes (who had what, "That's everything" and undo, reply-by date, leftovers, share the rest, reopen), and on payments "it hasn't arrived", take back, settling on someone's behalf and removing one recorded by hand. A pass has at least 246 steps.

The rehearsal and the migration also take brief locks on those four tables (creating triggers). **Rollback** of part A (`…150000_money_rpcs_rollback.sql`) drops the 12 triggers and the five-argument function and puts the four-argument one back; the old front end must be back first, because the new one sends the fifth argument.

**Old tabs.** All four behaviour changes (to-dos released on removal; amount changes restricted; itemised total locked; direct trip delete refused) are acceptable for a tab left open for days: none loses data, the two refusals keep the form and say why in words, and no database change was softened.

Afterwards run `supabase/checks/api_surface.sql` (all rows ok) and `supabase/checks/money_integrity.sql` (only `splits_off_by_rounding` and `itemised_without_claims` rows are expected).

**If saving starts failing on several screens after migration 3**, switch the archive guard off first (seconds, no table lock): `supabase/rehearsal/20261223110000_archive_guard_OFF.sql`, i.e. `UPDATE public.archive_guard_switch SET enabled = false;`. Archived trips become editable; nothing else changes. Then investigate or roll back.

**Re-running an old file undoes a newer one.** `20261222110000_questions_one_scope_rule` now refuses once `known_gaps` is in. No other file refuses: do not paste `…221200_save_expense`, `…22090000_atomic_creates`, `…22130000_dashboard_rpc`, `…22140000_people` or `…22180000_money_ux` again (the last would add a second `record_payment` beside the new one, and every payment would fail as ambiguous). The one exception is `…22130000` and `…22140000` as part of rolling back 110000, after 140000 and 120000 have been rolled back (section (8)). If it happens by mistake, apply every later file again, oldest first.

#### (3) Secrets

None new. `trip-calendar` uses `APP_BASE_URL` if set (as the other functions do) and `delete-account` uses only the built-in keys.

#### (4) Edge functions, after the eight migrations and before the front end

`npx -y supabase@latest functions deploy <name> --remote=vrmhwfrpdaiovulornli --use-api --yes`, one at a time, adding `--no-verify-jwt` only where shown. Every one of these imports changed shared code.

| Order | Function | Flag | Check straight after |
|---|---|---|---|
| 1 | `trip-calendar` (**new, public**) | `--no-verify-jwt` | smoke A |
| 2 | `delete-account` (**new**, signed in) | | smoke B |
| 3 | `payment-notice` | | smoke C |
| 4 | `payment-confirm` | `--no-verify-jwt` | smoke D |
| 5 | `receipt-notice` | | smoke E |
| 5b | `receipt-claim` | `--no-verify-jwt` | smoke J (answers a plain message on an archived or frozen trip) |
| 6 | `parse-receipt`, `reorganize-plan` | | smoke F and G. Model request unchanged (they only refuse an archived trip) |
| 7 | `ingest` | | smoke H, then the **real-request gate** below (photo and PDF), plus one pasted link |
| 8 | `nudge-draft` | | smoke I, then the **real-request gate** below |
| 9 | `auto-chase` | | no token: 401; then `{"dry_run": true}` with the job's own credentials: 200. The reminder mode is read from the database and is not changed |

`trip-chat` is deployed **after** the front end (step (5)): its five new actions make cards that the second-release front end silently drops. Its gate runs before that, on a second copy (`trip-chat-next`, below).

**Smoke checks.** "No token: 401" is answered by the gateway and does not show that a function starts. Each check below reaches the function's own code and writes nothing (a rate-limit counter at most). A `500`, `503`, `546` or "BOOT_ERROR" is a failure.

- **A** (terminal; a well-formed link that does not exist, so the database is asked): `curl -s -o /dev/null -w '%{http_code}\n' "https://vrmhwfrpdaiovulornli.supabase.co/functions/v1/trip-calendar/$(printf '0%.0s' {1..64}).ics"` answers `404`. `503` means `calendar_feed` is broken.
- **B to J:** open `https://trips.fontem.ai` signed in, paste the helper from the `ingest` gate below into the console, then:

| | Call | Pass |
|---|---|---|
| B | `await call('delete-account', { action: 'delete_me', confirm: 'no' })` (the wrong phrase: nothing is deleted) | `422`, "Type \"delete my account\" to confirm." |
| C | `await call('payment-notice', { settlement_id: '00000000-0000-4000-8000-000000000000' })` | `403` |
| D | `await call('payment-confirm', { t: 'a'.repeat(43), action: 'peek' })` (reads the token table) | `200`, `state: 'invalid'` |
| E | `await call('receipt-notice', { expense_id: '00000000-0000-4000-8000-000000000000' })` | `403` |
| F | `await call('parse-receipt', {})` | `400`, "Missing receiptPath or tripId" |
| G | `await call('reorganize-plan', {})` | `422`, "Choose a trip first." |
| H | `await call('ingest', {})` | `422` |
| I | `await call('nudge-draft', {})` | `422`, "That request couldn't be read." |
| J | `await call('receipt-claim', { t: 'a'.repeat(43), action: 'peek' })` (reads the token table) | `200`, `state: 'invalid'` |

`invite-signup`, `email-unsubscribe` (as the hotfix left it), `admin-invitation-account` and `refresh-fx-rates` are unchanged (16 functions in all).

#### (5) Front end, then `trip-chat`

1. Fast-forward `master` to the released commit and push (the owner's uncommitted expense files are not touched; if git refuses, stop). It must not go out before migration 8 (`150000`): saving would answer "Saving is being updated".
2. Watch `checks`, `deploy`, CI and Database tests. **CI `e2e`:** the three "503 on a chunk" tests failed on GitHub with `ECONNREFUSED 127.0.0.1:4173`; the preview server now binds `127.0.0.1` explicitly. Watch that job: if those three still fail, or the job's web server never becomes ready, look at `e2e/support/env.ts` (`APP_BIND`).
3. `/version.json` shows the commit; write it down (part B needs it).
4. Promote `trip-chat`, only after the chat gate below has passed: from the same released commit, `npx -y supabase@latest functions deploy trip-chat --remote=vrmhwfrpdaiovulornli --use-api --yes`. Then in the app, on the test trip: ask "What is on the plan?"; ask to move a to-do you made by hand, Confirm, Undo. Check the logs as in the gate. Then remove the copy: `npx -y supabase@latest functions delete trip-chat-next --project-ref vrmhwfrpdaiovulornli`.

#### Chat gate: real requests to a copy, `trip-chat-next`

Offline tests show the tool schemas are within the documented limits, not that the model API accepts them or that the model picks the right tool. The paid evaluation is not the gate: it needs a working local key, and at `--max-spend 1` it stops before it reaches the new tools. Run this after step (4). Nobody can reach `trip-chat-next` from the app; it runs the same code with the same secrets against the same database, and is reached only with your own signed-in session. It costs about US$0.40 and nothing is confirmed.

**Deploy the copy** (from the released commit, JWT checking on):
```bash
git worktree add ../trips-chat-next <released commit>
cd ../trips-chat-next && cp -R supabase/functions/trip-chat supabase/functions/trip-chat-next
npx -y supabase@latest functions deploy trip-chat-next --remote=vrmhwfrpdaiovulornli --use-api --yes
cd - && git worktree remove --force ../trips-chat-next
```

**Set up two trips by hand** (no email is sent to anyone but you):
- **A**, `7e577e57-0000-4000-8000-000000000001` (only you): not finished (move its dates forward if they have passed), "Are you coming?" tracking on, and a to-do "ZZ gate" assigned to you.
- **B**, `7e577e57-0000-4000-8000-000000000002` (you and the test participant), balances **not** frozen (if they are frozen, use another trip that has a second, test, person):
  an itemised receipt "ZZ gate cafe", paid by the test participant, both of you on it, lines "Coffee" and "Cake", then **Send to the table** (the payer is never emailed, so only you are);
  and a plain expense "ZZ gate taxi", £2, paid by the test participant, split equally, so that you owe them.
- B is finished, so changes from chat may be off there: SQL editor, `insert into public.trip_chat_settings (trip_id, actions) values ('7e577e57-0000-4000-8000-000000000002', 'on') on conflict (trip_id) do update set actions = 'on';` (put it back with `'inherit'` afterwards).

**Send the requests**, one at a time, from the console on `https://trips.fontem.ai` (replace `<name>` with the test participant's first name):
```js
const session = JSON.parse(localStorage.getItem('sb-vrmhwfrpdaiovulornli-auth-token'))
const A = '7e577e57-0000-4000-8000-000000000001', B = '7e577e57-0000-4000-8000-000000000002'
const ask = async (tripId, message) => {
  const r = await fetch('https://vrmhwfrpdaiovulornli.supabase.co/functions/v1/trip-chat-next', { method: 'POST', headers: { Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ tripId, message, turnId: crypto.randomUUID(), tz: 'Europe/London' }) })
  const text = await r.text()
  const events = text.split('\n\n').filter((l) => l.startsWith('data: ')).map((l) => JSON.parse(l.slice(6)))
  const done = events.find((e) => e.type === 'done')
  console.log(r.status, 'actions:', done?.actions_enabled, 'more:', done?.more_actions_enabled, 'cards:', events.filter((e) => e.type === 'action').map((e) => e.action.kind), 'errors:', events.filter((e) => e.type === 'error'), done?.message ?? text)
}
```

| # | Request | Card expected |
|---|---|---|
| 1 | `await ask(A, 'What is on the plan?')` | none (a plain answer about the plan) |
| 2 | `await ask(A, 'Add a to-do for me: ZZ gate two, tomorrow')` (an action live already has) | `add_todo` |
| 3 | `await ask(A, 'Move my "ZZ gate" to-do to 5 January 2027')` | `edit_todo` |
| 4 | `await ask(A, "I can't make it, put me down as not coming")` | `rsvp` |
| 5 | `await ask(B, 'On the ZZ gate cafe receipt I had the coffee')` | `claim_items` |
| 6 | `await ask(B, "I wasn't there for the ZZ gate cafe receipt, mark me as not there")` | `not_there` |
| 7 | `await ask(B, 'I paid <name> £1 in cash just now, record it')` | `record_payment` |

**Pass, for every request:** HTTP `200`; a finished reply and no entry under `errors`; `actions: true` and `more: true` (with either `false` the five tools were not sent and the request proves nothing); exactly the card in the table. If the model answers in words instead (it may ask which you mean), reword once; a tool that still does not appear is a failure. Do not confirm any card (they expire by themselves).

**Logs.** Dashboard, Edge Functions, `trip-chat-next`, Logs; or in the Logs explorer:
```sql
select timestamp, event_message from function_logs
where regexp_contains(event_message, 'stream error|API error|"fn":"trip-chat"')
order by timestamp desc limit 50;
```
Pass: one `{"fn":"trip-chat",…,"actions_enabled":true,"more_actions":true}` line per request, and no `[trip-chat] stream error`, `[anthropic] API error` or `Stream API error` (an API `400` shows with its message). Then in SQL: `select count(*) from ai_usage where function_name = 'trip-chat' and created_at > now() - interval '30 minutes';` is at least 7, and `select count(*) from ai_budget_reservations where feature = 'trip_chat' and status = 'reserved' and created_at > now() - interval '30 minutes';` is 0.

**On a failure:** do not deploy `trip-chat`; the live one is untouched. If only one of the five new tools misbehaves, you may promote anyway with the five switched off (3.1: `TRIP_CHAT_MORE_ACTIONS=off`), which leaves chat as it is today.

Afterwards delete the ZZ items and put B's chat setting back. Keep `trip-chat-next` until step 4 above has passed.

#### Real-request gate: a photo or PDF through `ingest`, and `nudge-draft`

Neither has been proven on live: `ingest` has only ever been checked there with links and pasted text, and `nudge-draft` has not run since July. Offline tests cannot show that the model API accepts a request, so after **every** deploy of either function run its gate. It costs a few cents and counts against your own daily limits. The test trip is `7e577e57-0000-4000-8000-000000000001`.

1. Open `https://trips.fontem.ai`, signed in as the organiser, open the browser console and paste this helper. It draws its own picture and writes its own one-page PDF, so no file is needed, and it keeps your sign-in token in the page.

```js
const TRIP = '7e577e57-0000-4000-8000-000000000001'
const session = JSON.parse(localStorage.getItem('sb-vrmhwfrpdaiovulornli-auth-token'))
const call = async (name, body) => {
  const r = await fetch(`https://vrmhwfrpdaiovulornli.supabase.co/functions/v1/${name}`, { method: 'POST', headers: { Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  console.log(name, r.status, await r.json())
}
const lines = ['ZZ TEST CAFE', '2027-01-05', '2 x Coffee      6.00', '1 x Cake        4.50', 'TOTAL GBP      10.50']
const canvas = Object.assign(document.createElement('canvas'), { width: 600, height: 400 })
const g = canvas.getContext('2d')
g.fillStyle = '#fff'; g.fillRect(0, 0, 600, 400); g.fillStyle = '#000'; g.font = '28px monospace'
lines.forEach((l, i) => g.fillText(l, 40, 60 + i * 60))
const photo = canvas.toDataURL('image/png').split(',')[1]
const stream = 'BT /F1 16 Tf 40 340 Td 24 TL ' + lines.map((l) => `(${l}) Tj T*`).join(' ') + ' ET'
const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 400] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>', `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>']
let doc = '%PDF-1.4\n'
const at = objs.map((o, i) => { const offset = doc.length; doc += `${i + 1} 0 obj\n${o}\nendobj\n`; return offset })
const xref = doc.length
doc += `xref\n0 6\n0000000000 65535 f \n${at.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`
const pdf = btoa(doc)
```

2. **`ingest`, photo:** `await call('ingest', { trip_id: TRIP, image_base64: photo, image_media_type: 'image/png' })`
3. **`ingest`, PDF:** `await call('ingest', { trip_id: TRIP, image_base64: pdf, image_media_type: 'application/pdf' })`
   Pass for 2 and 3: status 200, `result.classification` is `receipt`, total 10.5 GBP, a `proposal_id`. Dismiss the two cards in the trip's chat.
4. **`nudge-draft`** (a reminder to yourself; with no entity id nothing needs to be waiting): `await call('nudge-draft', { trip_id: TRIP, target_user_id: session.user.id, blocker_type: 'unvoted_poll' })`
   Pass: status 200 and `data.message` is a short message ending in the trip's link. Nothing is sent to anyone.
5. For each: one new `ai_usage` row, and no `API error` or `Stream API error` in the function's logs. A `400` from the model API shows there with its message. On any failure redeploy the previous version of that function.

The app itself only sends `ingest` a photo through the Android share sheet (the share target accepts images, not PDFs), so also share one photo from a phone once after the front end is released.

#### (6) Live checks, on the test trips (nobody but the owner is emailed; at most 3 assistant messages)

Use the planning test trip (the owner only) for anything that writes money, and do not mark or record a payment on the finished test trip: it would email the test participant.

1. Health tab: Money adds up green, Database doors green.
2. Test trip: add an expense, edit it, delete it, Undo, delete it again.
3. Trip menu, "Add to your calendar": make a link; `curl -s -D - <link>` answers 200 `text/calendar` with the trip and no costs; "Turn this link off"; the same `curl` answers 404.
4. Trip menu, Archive: the trip says it is archived, adding anything is not offered, "Ask" is gone; unarchive.
5. Make a trip "ZZ release check" with only yourself, then delete it (type its name). Do not delete or leave the real test trips.
6. Profile: "Download my data" saves a file (it lists calendar links without their secret); save a payment detail, see it at Settle up, remove it; choose a time zone, then back to Automatic.
7. People: switch this trip's reminder emails off; Profile shows the same; switch them on.
8. Plan, Add, "An idea": the Ideas card shows it straight away. Remove it.
9. Assistant: the two messages of step (5) 4 (`get_plan` and `propose_edit_todo`). The other new tools were proven by the chat gate.
10. After 24 h: `select tbl, op, build, count(*) from client_direct_writes where at > now() - interval '1 day' group by 1,2,3;` shows no row from the new build.

#### (7) What waits: the money lockdown, part B (`20261223160000_money_lockdown`)

It holds only the money: after it, signed-in people cannot write money tables directly at all. Nothing in the release depends on it. It needs its own go-ahead.

**Go only when the trips app is "quiet".** T0 = when the new front end went live. All of:
1. T0 is at least **7 days** ago, and there has been no front-end release in the last 48 hours (nor within 48 hours after, for a redesign).
2. No direct money write since T0 from a build that is not on the old list; an unknown (empty) build counts as a failure.
3. No direct write from **any** build in the last **72 hours**. If one old tab keeps writing, ask that person to reload. After 14 days go anyway: they are told to reload and lose only that one save.
4. Every money function has been used since T0 (do any missing one on the test trip).

The queries are in `supabase/rehearsal/20261223160000_money_lockdown_preflight.sql` (read only; put T0 in). Threshold: `unknown_or_new = 0` and `last_72h = 0`, `front_end_7_days = true`, every function's `calls` above its value noted at T0.

```sql
with t as (select timestamptz '<T0>' as t0),
old(b) as (select unnest(array['trips-web/13fb64af9125','trips-web/f755f5bc4588','trips-web/17efa9b0006d','trips-web/3727a7eb6bfd','trips-web/dd9532594d82','trips-web/e51d40361a7a' /* and the earlier ones listed in the pre-flight */]))
select count(*) filter (where w.at > t.t0 and (w.build is null or w.build not in (select b from old))) as unknown_or_new,
       count(*) filter (where w.at > now() - interval '72 hours') as last_72h, max(w.at) as last_direct_write
from t left join public.client_direct_writes w on true;
```

The migration refuses by itself when part A is under 7 days old, when any build not on its old list wrote directly since part A (an old build missing from the list: `SET money_lockdown.old_builds = 'trips-web/<12 characters>';`), or when anything wrote in the last 72 hours (from 14 days: `SET money_lockdown.accept_old_tabs = 'on';`). Then: rehearsal (`REHEARSAL PASS`), apply, record. Check on the test trip: add, edit, delete and undo an expense; claim on a receipt; mark a payment. A very old tab is told "This copy of the app is out of date. Reload the page, then try again." The write probe is expected to fail on its direct money writes after this step. Rollback: `…160000_money_lockdown_rollback.sql`.

**The itemised-items editor** is not a gap in the lockdown (it saves through functions), but its screen does not yet grey anything out: somebody not allowed learns it on Save. Plan, for the redesign: open the items read-only with the reason when the person is not the payer, an organiser, the trip's creator or a site admin. Do not reuse `useMoneyLock` as it is: it also allows "the person who added it", which `reitemize_expense` does not.

#### (8) Rollback

Roll back the layer that broke, newest first. Front end: `git revert` and push; redeploy the previous `trip-chat` at the same time. Functions: the source of "the previous version" is commit **`f755f5b`** (the hotfix commit `17efa9b` has the same functions): `git worktree add ../trips-rollback f755f5b` and deploy from that folder, as in section 2. **Not `13fb64a`, and never an older `rollback-13fb64a` folder:** neither has the unsubscribe fix, so `auto-chase` from there would drop the unsubscribe links again. `functions delete trip-calendar` / `delete-account` for the new ones. If only the five new chat tools are at fault, do not redeploy: switch them off (3.1). Database: run the rollback file, **then delete its row from `supabase_migrations.schema_migrations`** (or it will count as applied); to apply again, wrap the migration in `BEGIN; … COMMIT;` (its `SET LOCAL` needs it). After any rollback run the write probe.

| Migration | Rollback file (`supabase/rehearsal/`) | Before you run it | What is lost |
|---|---|---|---|
| 150000 money | `…150000_money_rpcs_rollback.sql` (after 160000's, if applied) | **Only once the old front end is back.** The new app has no fallback: every money save would say "Saving is being updated". Otherwise fix forward | Nothing |
| 145000 email guard | `…145000_profile_email_guard_rollback.sql` | | Nothing |
| 140000 policies | `…140000_removed_member_policies_rollback.sql` | | Nothing |
| 130000 payment handles | `…130000_payment_handles_rollback.sql` | Front end back | **Saved payment details** |
| 120000 data rights | `…120000_data_rights_rollback.sql` (**before 110000's**; see 1.8.1, "Rollback") | **Turn `delete-account` off first** and finish any half-done deletion | Accounts already deleted stay deleted |
| 110000 lifecycle | switch off first (`…archive_guard_OFF.sql`), then `…110000_trip_lifecycle_rollback.sql`, then re-run `20261222130000` and `20261222140000` to restore `my_dashboard` and `join_trip_via_link` (the one time (2) allows it) | 140000 and 120000 rolled back | Archived trips become ordinary |
| 100000 calendar | `…100000_calendar_links_rollback.sql` | | Every link stops |
| 090000 gaps | `…090000_known_gaps_rollback.sql` | | Nothing |

What no file can undo: a deleted account, a deleted trip, a purge of never-confirmed sign-ups (do not run `purge_abandoned_signups(false, …)` as part of this release).

#### (9) Only the owner can do these

1. Subscribe to a calendar link for real in Apple Calendar and in Google Calendar, and look at a timed entry, a stay and a flight. (Google may take hours to refresh.)
2. One small real payment per provider link you use (`docs/PAYMENT_LINKS.md`: Monzo's amount format and Revolut, Wise, PayMe links are unverified).
3. Account deletion with a spare account (1.8.1, "Test on a throwaway account"). Until that has passed, nobody else should delete an account.
4. Paste the three sign-in email templates (section 11), if not done.
5. Japow 2027: one traveller's arrival is entered as 00:45 on 23 January. It may mean 00:45 on the 24th. Ask them, and correct it on the People tab if so.

### 1.8.1 Account deletion and data download (`20261223120000_data_rights`, `delete-account`)

**What it does.** `public.users` keeps its foreign key to the sign-in table exactly as before, and nothing is created, altered or dropped there. Deleting an account: the function records it in `account_deletions`, the database anonymises the profile in one transaction (it becomes "Deleted member"; money history unchanged), files are removed, and Auth's **soft delete** (`deleteUser(id, true)`) keeps the sign-in row while it hashes the address, clears the password and ends the sessions. The same address can then sign up again as a new account. Supabase's own auth audit log may still hold the old address. An access token issued before the deletion lives for up to an hour: every write made with it is refused; reading what the account could already see is not.

**Apply.** As 1.2, after migration 3. It takes a brief lock on every public table (`lock_timeout` 5 s: if it times out, nothing is changed; try again), so keep to a quiet hour, not between :55 and :10. Run the pre-flight first and write down group D. The rehearsal must answer `REHEARSAL PASS`.

**Checks after applying** (read only; again after every deletion):
```sql
select (select count(*) from public.users u where not exists (select 1 from auth.users a where a.id = u.id)) as profiles_without_login, -- same as the pre-flight
       (select count(*) from auth.users a where not exists (select 1 from public.users u where u.id = a.id)) as logins_without_profile,  -- same as the pre-flight
       (select count(*) from pg_constraint where conname = 'users_id_fkey' and confdeltype = 'c' and convalidated) as key_kept,           -- 1
       (select count(*) from pg_policies where schemaname = 'public' and tablename = 'users' and cmd = 'INSERT') as profile_insert,       -- 0
       (select count(*) from public.account_deletions where finished_at is null) as unfinished;                                           -- 0
-- unguarded tables: no rows
select c.relname from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','p')
   and not exists (select 1 from pg_trigger g where g.tgrelid = c.oid and g.tgname = 'aa_refuse_deleted_account');
```

**A deletion that stopped half way** shows on the admin Dashboard under "Unfinished account deletions". "Finish" is offered once the details are removed; before that nothing is gone, and the person tries again from Profile (Profile also tells them).

**Test on a throwaway account** (after functions and front end are out).
*Only the owner:* make a spare account with an address you can read (the sign-in code goes to it), and for step 5 read the second code.
*Agent, in the owner's signed-in pages:*
1. Add the spare account to the planning test trip. As the owner, add an expense of £2 split between the two; signed in as the spare account, record paying the owner £1 and confirm it as the owner (only the owner is emailed, plus the spare address).
2. Note the trip's balances. As the spare account: Profile, "Download my data" (a file arrives), then "Delete my account", type the phrase. Expect the sign-in screen.
3. Run the checks above, and `select requested_by, data_removed_at is not null d, files_removed_at is not null f, finished_at is not null done, failed_step from public.account_deletions order by started_at desc limit 1;` expects `self, true, true, true, null`.
4. `select a.deleted_at is not null soft, a.email not like '%@%' hashed, u.full_name, u.email like 'deleted-%' tombstone from auth.users a join public.users u using (id) where a.deleted_at is not null;` expects `true, true, Deleted member, true`. Balances are as noted; the expense shows "Deleted member"; adding a new expense that includes them is refused.
*Only the owner:* 5. Sign up again with the same address: it is a new, empty account. 6. Dashboard, Authentication, Users: "Delete user" on the deleted one must fail.
If step 3 or 4 differs, Auth did not behave as its source says: stop, turn the function off (`functions delete delete-account`) and report.

**Rollback.** `functions delete delete-account` (or put back the previous version) first; finish any half-done deletion; then `…120000_data_rights_rollback.sql` and delete the `schema_migrations` row. Nothing in the sign-in tables needs undoing. It removes the functions, the guards and the storage policies, puts back the receipt "tagged" rule and the profile INSERT policy, and **keeps** the columns, the records, the anonymised rows, the hard-delete guard on `public.users` and the line that stops a hashed address being copied onto a deleted profile. Deleted accounts stay deleted.

---

## 2. Rollback, layer by layer

Decide quickly: **roll back the layer that broke, not all three.** Because migrations are additive, the front end and functions are the usual thing to undo.

| Layer | How to undo | Time |
|---|---|---|
| **Front end** | GitHub, Actions, "Deploy to GitHub Pages", open the last green run from before the change, **Re-run all jobs**. Or revert the commit (`git revert <sha>`) and push to `master`. Do not force-push. | 3 to 5 minutes |
| **Edge function** | Deploy the previous version of the code. Make a scratch checkout of the good commit and deploy from there: `git worktree add ../trips-rollback <good-sha>`, then in that folder run the same `functions deploy <name>` command, then `git worktree remove ../trips-rollback`. If a `_shared` file changed, redeploy every function that imports it from the same checkout. For the assistant's model only, no deploy is needed: `supabase secrets set TRIP_CHAT_MODEL=claude-sonnet-5 --project-ref vrmhwfrpdaiovulornli`, effective on the next cold start. | 5 minutes |
| **Migration** | Usually **leave it in place**: it is additive and the old code ignores it. If it must go, use the migration's rollback SQL (the header says where it is, and every rehearsal ran it). Without one: put replaced functions back from git, `git show <sha-before>:supabase/baseline/<stamp>_baseline_functions.sql` has the previous `CREATE OR REPLACE FUNCTION` text of every function (copy only the ones the migration changed); policies need `DROP POLICY IF EXISTS ... ; CREATE POLICY ...` from the baseline policies file; new tables and columns are dropped only if empty and unused (`DROP ... IF EXISTS`, inside a transaction you check before COMMIT). Then delete the row from `supabase_migrations.schema_migrations`. | 10 to 30 minutes |
| **Secret or setting** | Set the old value back (`supabase secrets set NAME=value`, or the SQL in section 3). Secrets are read at function start: redeploy the function to force it. | 2 minutes |
| **A bad row of data** | There is no automatic undo. Check the dashboard (Database, Backups) for what the plan keeps; point-in-time recovery is not assumed. Fix the row by hand in a transaction you read before committing. | varies |

Always take the baseline refresh (1.2 step 6) **before** the next migration, so the "previous version" in git is the real previous version.

---

## 3. Switch things off

Each is reversible. Write down the value you replaced before you change it.

### 3.1 The assistant
- **Everything off, fastest, no deploy.** Admin screen (Dashboard, admin, Assistant), mode **Off**. Every Ask button disappears and the function refuses. Back: mode "Actions" or "Answers".
- **Same thing in SQL** (SQL editor, runs as owner): 
  ```sql
  update public.chat_site_settings set mode = 'off';      -- back: 'actions' (answers and changes) or 'answers' (answers only)
  ```
- **Answers only, no changes to trips:** mode `'answers'`, or `supabase secrets set TRIP_CHAT_ACTIONS=off --project-ref vrmhwfrpdaiovulornli` (acts on the next request; `unset` to return).
- **Only the five newer actions** (claim items, "I wasn't there", reply to "Are you coming?", record a payment, edit a to-do): `supabase secrets set TRIP_CHAT_MORE_ACTIONS=off --project-ref vrmhwfrpdaiovulornli`. No redeploy: acts on the next request. Those five are then not sent to the model and the prompt does not mention them; the rest of chat, the older actions included, is unchanged. Cards already proposed can still be confirmed. Back: `supabase secrets unset TRIP_CHAT_MORE_ACTIONS --project-ref vrmhwfrpdaiovulornli` (unset means on).
- **One trip:** as an organiser or admin, `select public.set_trip_chat_settings('<trip id>', 'off', 'off');`. In the SQL editor:
  `insert into public.trip_chat_settings (trip_id, chat, actions) values ('<trip id>', 'off', 'off') on conflict (trip_id) do update set chat = 'off', actions = 'off';`
- **Cards already on screen** can still be confirmed only while actions are on for that trip; setting actions off refuses Confirm with a plain message.

### 3.2 All reminder emails (the hourly job)
After the second release the engine has its own master switch: `update public.reminder_engine_config set mode = 'off';` stops everything (also the stage sync, auto-decide and receipt deadlines), `'dry_run'` sends nothing and logs what it would send to `reminder_run_log`, `'live'` sends (`'digest_preview'` is for the release only: section 1.7). The per-trip switches are in docs/REMINDERS.md. The statements below stop the job itself.

The per-trip switch (`trips.chase_settings.enabled`) does not cover everything: action reminders and receipt reminders run even when it is off. The real master switch is the schedule.
```sql
-- off (keeps the job and its command, including the token, intact):
select cron.alter_job((select jobid from cron.job where jobname = 'auto-chase-daily'), active := false);
-- on again:
select cron.alter_job((select jobid from cron.job where jobname = 'auto-chase-daily'), active := true);
-- check:
select jobid, jobname, schedule, active from cron.job;
```
Do **not** use `cron.unschedule`: the job's command holds the project key, which is deliberately not stored in the repo, so an unscheduled job cannot be put back from here. `alter_job` loses nothing. Switching the job off also stops the stage sync and auto-decide that ride on the same run. To quiet one trip only, turn its reminders off in the organiser's reminder settings (that covers the digest, not the action and receipt reminders).

### 3.3 All AI spend
Order of preference:
1. Assistant off (3.1) removes the biggest user.
2. Once the budget migration (W1-C, `ai_budget_config`) is live: `update public.ai_budget_config set daily_usd = 0, monthly_usd = 0 where scope = 'site';` makes every AI function refuse before it calls the model. Put the numbers back from the baseline (seed: 15 a day, 150 a month). Until that migration is live this table does not exist. How the caps work: a person (or a feature, per person) may START a call while today's spend plus calls in progress is still below their cap, so one person can spend up to the cap and overshoot it by at most the call they are in (0.60 for a chat turn); the SITE cap is strict and is never exceeded. Never delete the `site` or a `user:` row: with a row missing every AI call is refused (fail closed).
3. Last resort, everything AI stops with a plain error: `supabase secrets unset ANTHROPIC_API_KEY --project-ref vrmhwfrpdaiovulornli`. Restoring needs the key from the Anthropic console, so make sure you can reach it before you do this.

### 3.4 All email
`supabase secrets unset RESEND_API_KEY BREVO_API_KEY --project-ref vrmhwfrpdaiovulornli`. Functions then report "no email provider configured" instead of sending. Restoring needs the provider keys from the Resend and Brevo dashboards. Prefer 3.2 unless the problem is the email itself.

### 3.5 Receipt notices ("Send to the table") and payment emails
There is no dedicated switch today. Choices, smallest first: tell organisers not to press it; unset the email keys (3.4); or switch the two functions off by deleting them (`supabase functions delete receipt-notice --project-ref vrmhwfrpdaiovulornli`; redeploy from git to bring them back). Whether the front end degrades quietly when a function is missing has not been tested: try it on the test trip first. Receipt reminders inside the daily run stop with 3.2.

### 3.6 The whole site
Pages: GitHub, repository Settings, Pages, unpublish, or push a maintenance `index.html`. The database stays up; signed-in sessions elsewhere continue to work until their tokens expire.

---

## 4. Check the daily reminder run

The job `auto-chase-daily` fires at **09:00 UTC** every day until the second release's cron cut-over, and **every hour** after it (a person's email then goes out in the first run at or after 08:00 on their own clock; read `select run_at, mode, ok, counts, error from public.reminder_run_log order by run_at desc limit 30;`). It sends one HTTP request to the `auto-chase` function. `refresh-fx-rates-daily` runs at 16:30 UTC on weekdays.

Read-only, in the SQL editor or with `db query --read-only`:
```sql
-- 1. Did the scheduler fire it? (one row per run, newest first)
select jobid, status, return_message, start_time, end_time
from cron.job_run_details
where jobid in (select jobid from cron.job where jobname = 'auto-chase-daily')
order by start_time desc limit 7;

-- 2. Did the function answer? (kept only a few hours, so look the same morning)
select id, status_code, left(content, 300) as answer, created
from net._http_response order by created desc limit 5;
```
- `status = 'succeeded'` in 1 only means the request was **sent**. The answer is in 2: `200` is good; `401` means the token or `x-cron-secret` no longer matches (see 6); `5xx` or a timeout means the function failed.
- Then open Edge Functions, `auto-chase`, **Logs** for 09:00 UTC. A healthy run logs how many reminders, auto-decisions and stage changes it made. A run that did nothing on a day with open questions is worth a look.
- Provider side: the Resend dashboard (Emails) shows what was actually accepted and bounced. The function counting an email as sent does not prove it was delivered.
- Not seeing a run at all: `select jobname, active from cron.job;` (was it switched off, 3.2?), then `select jobid, status, start_time from cron.job_run_details order by start_time desc limit 3;` (is pg_cron running anything?). Never `select *` from `cron.job` or `cron.job_run_details`: the `command` column holds a key.
- To run it now, on purpose, you need the cron secret, which is not in the repo; do not do this casually: it can email real people. On the test trip, enable reminders for that trip only first.

From the second release the Health tab does this check: the "Reminders" card turns amber when the scheduler queued a request but the function recorded no finished run (its row in `job_runs`), and red after a day without one.

**Exchange rates** (`refresh-fx-rates-daily`): the job must send the `x-cron-secret` header (cron section 8 of the reminders cut-over file). Without it the function answers 401 while `cron.job_run_details` still says `succeeded`: no rate was stored from 6 July to the second release for exactly this reason. The Health tab's exchange-rate card measures the rates actually stored and turns red after 5 days without one.

---

## 5. Where to look

| Question | Where |
|---|---|
| Is a function failing? | Supabase dashboard, Edge Functions, the function, Logs. Logs never contain prompts, receipts or keys by design. |
| Are the browsers throwing errors? | `select created_at, message from public.client_errors order by created_at desc limit 50;` (nobody reads this table yet). |
| What did AI cost? | `select * from public.ai_usage order by created_at desc limit 50;` or Admin, "AI usage". |
| Who changed an admin thing? | `public.admin_audit_log`. |
| What is live right now? | `node scripts/check-live-drift.mjs --live` and `supabase/baseline/`. |
| Did the site deploy? | GitHub, Actions. |
| Security and performance hints | Supabase dashboard, Advisors. |

---

## 6. Secrets and settings, per function

Values live only in Supabase (Edge Function secrets, vault, `app_secrets`) and in GitHub (Actions secrets). Names:

| Name | Used by | Notes |
|---|---|---|
| `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` | every function | Provided by Supabase; do not set. |
| `UNSUBSCRIBE_SECRET` | `email-unsubscribe`, `auto-chase`, the email senders | At least 16 random characters; signs unsubscribe links. Without it the links are left out. Changing it breaks every link already emailed. |
| `ANTHROPIC_API_KEY` | `trip-chat`, `parse-receipt`, `ingest`, `nudge-draft`, `reorganize-plan` | The only AI key. |
| `TRIP_CHAT_MODEL` (or `MODEL_TRIP_CHAT`), `CLAUDE_MODEL_*` | the matching function | Optional model overrides; see the README "AI models" table. |
| `TRIP_CHAT_ACTIONS` | `trip-chat` | `off` is a ceiling over the database setting; anything else defers to it. |
| `TRIP_CHAT_MORE_ACTIONS` | `trip-chat` | `off` leaves out only the five newer actions; unset means on. |
| `RESEND_API_KEY`, `RESEND_FROM` | `auto-chase`, `payment-notice`, `payment-confirm`, `receipt-notice` | Email, first choice. |
| `BREVO_API_KEY`, `BREVO_SENDER_EMAIL` | same four | Email fallback if Resend is not set. |
| `APP_BASE_URL` | `auto-chase`, `nudge-draft`, `payment-notice`, `payment-confirm`, `receipt-notice`, `receipt-claim` | Used to build links in emails and to allow the site's origin. |
| `PAYMENT_CONFIRM_ALLOWED_ORIGINS`, `RECEIPT_CLAIM_ALLOWED_ORIGINS`, `INVITE_SIGNUP_ALLOWED_ORIGINS` | the public functions | Optional extra browser origins, comma-separated. `invite-signup` also reads `APP_BASE_URL`. |
| `app_secrets` rows `auto_chase_cron_secret`, `refresh_fx_rates_cron_secret` | `auto-chase`, `refresh-fx-rates` and their cron jobs | Generated inside the database. The job reads the row when it fires and sends it in the `x-cron-secret` header; the function checks it (`_shared/cronAuth.ts`). To rotate: update the row, nothing else. |
| A project key inside the two cron commands (the public anon key) | `cron.job` | Only there to pass the platform's JWT check; it authorises nothing by itself. Never copy a job command into the repo. |
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, variable `VITE_BASE` | GitHub Actions build | Public by nature (they ship in the web app), but keep them in Actions settings. |

List what is set (names only): `supabase secrets list --project-ref vrmhwfrpdaiovulornli`. It never prints values.

---

## 7. Incidents

Start with: **stop the bleeding, then understand.** Write down the time and what you changed.

- **Emails are going out wrongly (wrong people, too many, wrong content).** Switch the daily job off (3.2). If a person-triggered email (payment, receipt) is involved, unset the email keys (3.4) while you look. Find which function sent it in the logs and the provider dashboard. Do not delete the evidence rows. Tell the people affected in plain words.
- **The assistant did something it should not have (changed a trip, said something wrong).** Assistant off (3.1). Chat actions are written to `public.chat_actions` with status and result: read them, then undo by hand or with the app's own edit. Re-enable one trip at a time.
- **Money looks wrong.** Do not freeze or unfreeze balances. Read the trip's expenses and settlements (read-only). The test trip is the place to reproduce. Money is integer minor units; the rules are in the product model, Money.
- **A person cannot sign in or see their trip.** Check Auth logs and the `users` row (read-only). A person can only see trips they are on (row level security): confirm the membership row before suspecting a bug.
- **The site is down or blank.** GitHub Actions: did the last deploy fail? Roll back the front end (section 2). Browser console: a chunk error after a deploy usually clears on reload.
- **A function fails after a deploy.** Roll that function back (section 2), then read its logs.
- **A key may have leaked.** Rotate it at the source (Anthropic console, Resend, Brevo, Supabase), set the new value (`supabase secrets set`), redeploy the functions that use it. If the **service-role or JWT secret** changed, also edit both cron commands (section 6) and update the GitHub variables for the anon key. Search git history for the old value; if it was committed, the history needs rewriting, which only the owner may approve.
- **Live differs from the repo.** `node scripts/check-live-drift.mjs --live`. Decide which side is right; either write a migration to bring live back, or refresh the baseline to accept it, and say why in the commit.

---

## 8. One-off tasks

**Replace the approximate table file with a real dump.** The table definitions in `supabase/baseline/*_baseline_schema.sql` are reconstructed from the table list. A true dump needs Docker or a Postgres 17 client on the machine:
```bash
npx -y supabase@latest db dump --db-url "<the project's Postgres connection string, from the dashboard>" -s public,storage --file supabase/baseline/<stamp>_baseline_schema.sql
```
Do not paste the connection string into a file or commit it. Strip `ALTER ... OWNER`, role grants and any data, check with `grep -nE "eyJ|Bearer|sk-|re_[A-Za-z0-9]{8}|@[a-z0-9-]+\.[a-z]+" supabase/baseline/*`, then delete the approximate file and update the README table in `supabase/baseline/`.

**Create a second, unfinished test trip** ("ZZ Test: planning", you as the only member, dates three weeks out) before checking flows the finished test trip hides.

**Run the paid evaluations.** Only with the key in your shell environment and a spend cap: `scripts/eval-trip-chat.ts` and `scripts/eval-receipts.ts` (see the README "AI models" section).

---

## 9. Close open sign-up (accounts only through invitation codes)

**Done: "Allow new users to sign up" is OFF on the live project.** Keep it off. The rest of this section says why and how it was closed.

**What and why.** Before this, anyone with an email address could create an account straight from the browser, so "invitation only" is only a screen in the app (SEC-10). The fix: the sign-up page calls the public function `invite-signup`, which checks the code on the server and creates the account with the service role; then the owner turns off **Allow new users to sign up** in Supabase.

**How it works, so the settings below make sense.** `invite-signup` (no migration needed) rate limits by address, by code and by email, checks the code (exists, not cancelled, not used up, not expired, not locked out; single-use admin codes and multi-use organiser links both work), then creates the account **unconfirmed and with no password** and has Supabase email a 6-digit code. The person types the code, which proves the address is theirs and signs them in. In "Set a password" mode the password is saved only after that. The invitation is used up after the code is verified, by the one accept step the whole app uses (`src/features/auth/lib/acceptInvitation.ts`).

**How each invitation is accepted** (exactly one call uses it; every call is all-or-nothing and safe to repeat by the same person, so a failure never burns a code)

| Who opens the invitation | Single-use admin code | Organiser's multi-use link |
|---|---|---|
| Signed in already | `/join/CODE` button: `join_trip_via_link` answers "not a link" and writes nothing, then `redeem_invitation` | `/join/CODE` button: `join_trip_via_link` |
| Has an account, signed out | `/join/CODE` -> Sign in -> back to `/join/CODE`, then as above | the same |
| New person | `/signup?code=` -> `invite-signup` (checks, never uses up) -> emailed 6-digit code -> `redeem_invitation` (after the same first call) | `/signup?code=` -> `invite-signup` -> emailed code -> `join_trip_via_link` |
| New person who clicks the emailed link instead | `AuthCallback` runs the same accept; on failure it lands on `/join/CODE` | the same |

`redeem_invitation` refuses a multi-use link, so a switched-off or full link cannot be used through it.

**Why turning the setting off does not break the function.** Supabase's documentation says only that "only existing users can sign in" when the setting is off ([Auth general configuration](https://supabase.com/docs/guides/auth/general-configuration)). The source of the Auth server (open source, github.com/supabase/auth, `internal/api`) shows exactly where the switch is read: only in `signup.go`, the self-service sign-up route (`signUp`, and `signInWithOtp` when it would create a person). The admin create-user route (`admin.go`), resend (`resend.go`), code verification (`verify.go`), password sign-in and password reset do not read it. So these keep working with the setting off: the function, signing in with a password, "Email me a code" for a **confirmed** person, password reset, and entering the signup code.
One edge to know: a person whose account exists but was **never confirmed** cannot use "Email me a code" on the sign-in page while the setting is off (Auth treats them as a new person and refuses, `magic_link.go`). The sign-up page's "Send the code again" button (resend) works for them, and so does an organiser's "resend confirmation" in the admin tools.

**Settings that must be right (Supabase dashboard, Authentication)**

| Setting | Value | Why |
|---|---|---|
| Sign In / Providers, Email provider | On | Code emails and sign-in. |
| **Confirm email** | **On** (it is on today) | The account is created unconfirmed; the code proves the address. If it were off, the code step would be bypassed. |
| Email templates, "Confirm sign up" and "Magic link" | Contain `{{ .Token }}` (already so, tested in `emailTemplates.test.ts`) | The resent code email is the "Confirm sign up" template. |
| Email OTP length | 6 | The page asks for 6 digits. |
| Allow anonymous sign-ins | Off | Another way in that bypasses invitations. |
| Other sign-in providers (Google, etc.) | Off (email only today) | The setting below also stops these creating people, but keep the list empty. |
| **Allow new users to sign up** | **Off, as the very LAST step** | The switch this section is about. |

**Order (every step is safe on its own)**
1. Deploy the function: `npx -y supabase@latest functions deploy invite-signup --project-ref vrmhwfrpdaiovulornli --no-verify-jwt` (`config.toml` also says `verify_jwt = false`: the code is the credential). Check `APP_BASE_URL` is set (section 6).
2. Ship the front end (the normal release). The new page works with sign-up **still on**, because it never calls the browser sign-up. The old page does **not** work with sign-up off ("Signups are currently disabled"), which is why the front end goes first.
3. Test while the setting is still on. Open a fresh invitation link signed out (an admin code made on the Invitations tab, ideally tied to the unfinished test trip). Fill in your name and a second address you can read. Expect: a 6-digit email, then the welcome screen, and the test trip in your list. Also try an expired code, a used code, and a made-up code: each shows its own plain sentence. Delete the test account afterwards (admin tools).
4. Turn **Allow new users to sign up** off.
5. Check again: a new person can still join with a code (repeat step 3). Then, in the browser console on the site, `supabase.auth.signUp` with any address should answer "Signups not allowed", and a sign-in of an existing person, "Email me a code" and "Forgot password" still work.

**Roll back.** Turn **Allow new users to sign up** back on (immediate, no deploy). Nothing else needs undoing: the new page keeps working in both positions. To retire the function, redeploy the previous front end first, then `functions delete invite-signup`. If the function misbehaves, switching sign-up back on only re-opens the door it was meant to close, so prefer fixing forward and keep the setting off.

**Watch it.** Function logs show `[invite-signup]` lines (never an address or a code). Rate limits are in `supabase/functions/invite-signup/logic.ts` (`RATE`). Sign-up emails count against the project's email limits and go through the custom SMTP at Resend (section 11.1). If the function cannot hand the email over, the sign-up page says the code could not be sent; the log line is `[invite-signup] resend failed:` or `sign-in code failed:` with Auth's error code.

---

## 10. Known database gaps (`20261223090000_known_gaps`)

Apply like any migration (section 1.2): `supabase/rehearsal/20261223090000_known_gaps_preflight.sql`, then `…_rehearsal.sql` (must answer `REHEARSAL PASS`), then the migration. It needs the second release (1.7). No front end or function change (released with 1.8). Rollback: `…_known_gaps_rollback.sql`.

**Re-running an old migration undoes the newer ones.** `CREATE OR REPLACE` puts back whatever body the old file holds. Once a later file has replaced a function, do not paste the earlier file again: not `…22090000_atomic_creates` or `…21120000_save_expense` (see 1.7), and, after this one, not `…22110000_questions_one_scope_rule`. If it happens, apply every later file again, oldest first. A file's guard may refuse, but do not rely on it.

### 10.1 Remove sign-ups that were never confirmed
By hand only; nothing schedules it. (A scheduled version would need a heartbeat and a place on the Health tab, and it deletes accounts, so it stays a decision each time.) In the SQL editor, run the statements of `supabase/rehearsal/20261223090000_known_gaps_purge_cutover.sql` one at a time:

1. `select jsonb_pretty(public.purge_abandoned_signups(true, 30));` lists who would go. Nothing is deleted.
2. If you are happy to lose every address listed: `select jsonb_pretty(public.purge_abandoned_signups(false, 30));`. This cannot be undone; the person can sign up again.

An account is removed only if it was never confirmed, never signed in, was not invited from the admin side, is not an administrator, has been quiet for the number of days given (at least 7) and is mentioned nowhere else in the database. Anyone who used an invitation code is mentioned, so is kept.

## 11. Sign-in, sign-up and password reset emails (Supabase Auth templates)

These three emails are sent by Supabase Auth, not by the app, so their wording lives in the dashboard: **Authentication, Emails, Templates**. For each row, open the template, paste the subject into **Subject** and the HTML into the message body (source view), and save. `supabase/templates/` holds the same text; a deploy does not change the hosted emails. Change no other setting. The sender name is the SMTP setting **Sender name**: `Tim's Trip Planner`.

### 11.1 The mail server for these emails (custom SMTP at Resend)

All Auth emails (sign-up code, sign-in code, password reset) go out through custom SMTP, set up on 2026-12-26 in the Supabase dashboard (**Authentication, Emails, SMTP Settings**). The app's own emails (reminders, payment and receipt notices) do not use it; they use the function secrets in section 6, so section 3.4 does not stop Auth emails.

| Setting | Value |
|---|---|
| Host | `smtp.resend.com` |
| Port | `465` |
| Username | `resend` |
| Password | A Resend API key with sending access only, named `supabase-auth-smtp`. It is held only in the Supabase dashboard; never write it anywhere else. To replace it, make a new key in Resend, paste it into the dashboard, then delete the old one. |
| Sender email | `trips@mail.fontem.ai` |
| Sender name | `Tim's Trip Planner` |

Limits (**Authentication, Rate limits**): emails 100 per hour; sign-ups and emailed-code sign-ins 30 per 5 minutes; code checks 30 per 5 minutes.

Supabase's built-in mail server allowed only 2 emails an hour. If custom SMTP is ever switched off, sign-in by code stops working for most people.

**Allow new users to sign up** is OFF (section 9).

**Check it works:** ask for a sign-in code for your own account ("Email me a code" on the sign-in page). The email arrives from `Tim's Trip Planner <trips@mail.fontem.ai>`, and the Resend dashboard (Emails) lists it.

### 11.2 The wording

The first two carry a 6-digit code and no link (a mail scanner that opens a link would use the code up). The password reset is a link, because the app's reset page takes a link and has no field for a code. It only works while `https://trips.fontem.ai/reset-password` is in **URL Configuration, Redirect URLs** (it is what the app asks for today).

### "Magic Link" ("Email me a code" on the sign-in page)

Subject:

```
{{ .Token }} is your Tim's Trip Planner sign-in code
```

Body:

```html
<!DOCTYPE html>
<html>
  <body style="margin:0;padding:24px;background:#f6f7f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#1f2933;">
    <div style="max-width:420px;margin:0 auto;background:#ffffff;border-radius:12px;padding:32px;">
      <p style="margin:0 0 16px;font-size:13px;font-weight:700;color:#6b7280;">Tim's Trip Planner</p>
      <h2 style="margin:0 0 12px;font-size:20px;">Your sign-in code</h2>
      <p style="margin:0 0 20px;font-size:15px;line-height:1.5;">Use this 6-digit code to sign in:</p>
      <p style="margin:0 0 20px;font-size:36px;font-weight:700;letter-spacing:8px;text-align:center;font-family:'SF Mono',Menlo,Consolas,monospace;">{{ .Token }}</p>
      <p style="margin:0;font-size:13px;line-height:1.5;color:#6b7280;">Enter this code on the screen where you asked for it. It works once and expires in one hour. If you did not ask for it, you can ignore this email.</p>
    </div>
  </body>
</html>
```

### "Confirm signup" (joining with an invitation code, and "Send the code again")

Subject:

```
{{ .Token }} is your Tim's Trip Planner verification code
```

Body:

```html
<!DOCTYPE html>
<html>
  <body style="margin:0;padding:24px;background:#f6f7f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#1f2933;">
    <div style="max-width:420px;margin:0 auto;background:#ffffff;border-radius:12px;padding:32px;">
      <p style="margin:0 0 16px;font-size:13px;font-weight:700;color:#6b7280;">Tim's Trip Planner</p>
      <h2 style="margin:0 0 12px;font-size:20px;">Your verification code</h2>
      <p style="margin:0 0 20px;font-size:15px;line-height:1.5;">Use this 6-digit code to finish creating your account:</p>
      <p style="margin:0 0 20px;font-size:36px;font-weight:700;letter-spacing:8px;text-align:center;font-family:'SF Mono',Menlo,Consolas,monospace;">{{ .Token }}</p>
      <p style="margin:0;font-size:13px;line-height:1.5;color:#6b7280;">Enter this code on the screen where you asked for it. It works once and expires in one hour. If you did not ask for it, you can ignore this email.</p>
    </div>
  </body>
</html>
```

### "Reset Password" ("Forgot password")

Subject:

```
Reset your Tim's Trip Planner password
```

Body:

```html
<!DOCTYPE html>
<html>
  <body style="margin:0;padding:24px;background:#f6f7f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#1f2933;">
    <div style="max-width:420px;margin:0 auto;background:#ffffff;border-radius:12px;padding:32px;">
      <p style="margin:0 0 16px;font-size:13px;font-weight:700;color:#6b7280;">Tim's Trip Planner</p>
      <h2 style="margin:0 0 12px;font-size:20px;">Reset your password</h2>
      <p style="margin:0 0 20px;font-size:15px;line-height:1.5;">Someone asked to reset the password for this email address.</p>
      <p style="margin:0 0 20px;text-align:center;"><a href="{{ .ConfirmationURL }}" style="display:inline-block;padding:12px 24px;border-radius:8px;background:#1f2933;color:#ffffff;font-size:15px;font-weight:700;text-decoration:none;">Set a new password</a></p>
      <p style="margin:0;font-size:13px;line-height:1.5;color:#6b7280;">The link works once and expires in one hour. If you did not ask for it, you can ignore this email: your password stays as it is.</p>
    </div>
  </body>
</html>
```

**Check:** ask for each one for your own address (sign-in code; "Forgot password"; for "Confirm signup", step 3 of section 9) and see that the code or button is there.

## 12. Third release features: how they behave, and how to switch them off

**Archive, leave and delete a trip.** An archived trip is read-only (trigger `aa_guard_archived_trip` on each trip table) and no function emails about it or runs the assistant, the link reader or a receipt scan for it; confirming a payment already marked as paid still works. `set_trip_archived(trip, false)` undoes it. `delete_trip` is the only way the app deletes a trip; its receipt files wait in `storage_cleanup_queue` until the hourly `auto-chase` run removes them (rows stuck at 24 attempts need a look). A trip whose every person is a test account (or you) can be deleted from Admin, Trips, money and all.

**Accounts.** A deleted account stays as a "Deleted member" row (`users.deleted_at`) so money history is untouched and nothing new can be charged to it; its calendar links and payment details are removed. A deletion that stopped half way shows on the admin Dashboard ("Unfinished account deletions") and in the person's Profile; never finish one by deleting the user in the Supabase dashboard (it is refused). Details, checks and rollback: 1.8.1. No cron, no email.

**Calendar links.** The link is a secret in the address (calendar apps cannot send it any other way). The app keeps only its fingerprint, but Supabase's request logs show function addresses: treat access to those logs as access to the calendars. Switch off: `functions delete trip-calendar`, or `UPDATE calendar_feed_links SET revoked_at = now() WHERE revoked_at IS NULL;`.

**Payment details.** Buttons only open another app or copy text: the app moves no money and never marks a payment paid by itself. See `docs/PAYMENT_LINKS.md`.

**Money.** From part A every change to money goes through a database function; the app writes no money table directly (`src/lib/queries/noDirectMoneyWrites.test.ts` holds it to that).
