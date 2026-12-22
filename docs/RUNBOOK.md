# Runbook

How to ship a change, undo it, switch things off, and check that the daily job ran. Written so someone who has never touched this project can follow it. Product behaviour is in [PRODUCT_MODEL.md](PRODUCT_MODEL.md); words in the app are in [GLOSSARY.md](GLOSSARY.md); what the live database looks like is in `supabase/baseline/` (see its README).

**The shape of the system.** The website is static files on GitHub Pages (https://trips.fontem.ai). Everything else is one Supabase project, ref `vrmhwfrpdaiovulornli`: Postgres with row level security, Auth, Storage, 12 Edge Functions, and two scheduled jobs (pg_cron). There is no staging copy. Production is the only database, so every step below is built to be undone or to run inside a transaction that rolls back.

**Rules that never bend**
- Nothing applies a migration for you. A person pastes it into the SQL editor.
- Every migration is additive and works with the front end and functions that are **currently live**, so any order of the three layers is safe for users in the gap. (If a migration cannot be, its header says so and the order below changes.)
- Never put a key, token, email address or real user or trip id in this repository. It is public.
- The test trip is `be551bc4-a524-4b6a-a0c9-b74a7168ced4`. It is in the "Finished" state, which hides many flows; create a second, unfinished test trip when you need to see those.

---

## 1. Release, start to finish

Order for a change that touches all three layers: **migration, then functions, then front end.** Skip the layers you did not change.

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

Add `--yes` in a non-interactive shell and `--no-verify-jwt` **only** for the public functions (`payment-confirm`, `receipt-claim`, `email-unsubscribe`, `invite-signup`); `supabase/config.toml` carries the `verify_jwt` setting of each. The 14 functions: `admin-invitation-account`, `auto-chase`, `email-unsubscribe`, `ingest`, `invite-signup`, `nudge-draft`, `parse-receipt`, `payment-confirm`, `payment-notice`, `receipt-claim`, `receipt-notice`, `refresh-fx-rates`, `reorganize-plan`, `trip-chat`.

**Order for the wave-1 release** (migrations B, C, H, E, D first, in that order; the front end as in section 1.4). Run each command from the repository root with `--remote=vrmhwfrpdaiovulornli --use-api --yes` as above, one function at a time. Before the first deploy, record the current versions (`list_edge_functions`) for rollback.

1. **Migration C (`ai_budget`) must be live before ANY AI function is deployed** (`trip-chat`, `parse-receipt`, `ingest`, `nudge-draft`, `reorganize-plan`). Check: `select to_regprocedure('public.ai_budget_reserve(uuid,uuid,text,numeric,boolean)') is not null;` is true and `select scope from ai_budget_config` lists all seven rows. Without it every assistant request is refused with a 503. Migration B (purge job) should be live too, or the public rate-limit tables grow.
2. **`ingest` first, alone, as a canary** (new import map, the real DNS lookup, a cross-folder import). Run its smoke tests before anything else: a normal public page pasted into "Paste a link" on the test trip must read (a `success: true`, one settled row in `ai_budget_reservations`), and `{"trip_id":"<test>","url":"http://169.254.169.254/latest/meta-data/"}` must answer 422 "Couldn't read that page" with no new `ai_usage` row. Read the function's logs: a line beginning `ingest: DNS lookup failed unexpectedly` means the lookup itself is failing on the real runtime (every link would be refused): stop and fix that before going on. The other functions do not depend on it.
3. `nudge-draft`, `parse-receipt`, `reorganize-plan`, then `trip-chat` (send one assistant message on the test trip straight after).
4. `receipt-notice`, `receipt-claim` (**`--no-verify-jwt`**), `payment-confirm` (**`--no-verify-jwt`**), `admin-invitation-account`.
5. **`refresh-fx-rates`, only after migration D (`apply_fx_rate`) is live and after the dry run.** Before D it runs but every write fails (it now answers 500 when every attempt fails). First call it once with the service-role key as a **dry run**, which writes nothing: `curl -X POST "$SUPABASE_URL/functions/v1/refresh-fx-rates" -H "Authorization: Bearer $SERVICE_ROLE_KEY" -H 'Content-Type: application/json' -d '{"dry_run": true}'`. Read `wouldUpdate` and `sample` in the answer (and the log lines "would change"). The job only fills a missing rate and finishes a rate left provisional (its own `latest`, or a dated rate within 7 days of the payment that predates the payment date's business day); it never changes a rate an expense has carried since it was entered, nor a manual one. If the count or the sample is not what you expect, stop. Counting the same rows by hand: `select count(*) from expenses e join trips t on t.id = e.trip_id where t.settlement_snapshot is null and e.currency is distinct from coalesce(t.base_currency,'GBP') and e.fx_rate is null;`. Then let the nightly job run, or call it without `dry_run` and check `failed` is 0.
6. **The new front end must be live before `auto-chase` and `payment-notice`.** Both build the new `#t=` payment links (`auto-chase` through the shared payment-notice code); the old front end only reads `?t=`, so the emailed links would be dead. Deploy `auto-chase`, then `payment-notice` last.

Which functions take `--no-verify-jwt`: only `payment-confirm` and `receipt-claim`. Every other function is deployed with no extra flag (`verify_jwt = true` in `supabase/config.toml`): `trip-chat`, `parse-receipt`, `ingest`, `nudge-draft`, `reorganize-plan`, `refresh-fx-rates`, `auto-chase`, `receipt-notice`, `payment-notice`, `admin-invitation-account`. Example: `npx -y supabase@latest functions deploy ingest --remote=vrmhwfrpdaiovulornli --use-api --yes`; and for a public one `npx -y supabase@latest functions deploy payment-confirm --remote=vrmhwfrpdaiovulornli --use-api --yes --no-verify-jwt`.

Rolling back: if migration C is rolled back, roll the AI functions back first (otherwise they refuse every request).

Smoke test after each deploy: open the function's logs in the dashboard (Edge Functions, the function, Logs) and trigger it once from the app on the test trip. A function that changes the assistant's prompt, tools or loop must also pass the paid evaluation once (`scripts/eval-trip-chat.ts --run --max-spend 1`, key from your shell environment, never printed).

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

Start only after the wave-1 release (1.6) is complete and checked. Same ground rules as 1.6: one step at a time, quiet hour, each migration as pre-flight (read-only) then rollback-only rehearsal then apply then record. Never push the front end before all eight migrations are applied.

**Migrations (apply order), and what people on the wave-1 front end notice after each**

| # | Migration (`supabase/migrations/`) | Pre-flight / rehearsal / rollback (`supabase/rehearsal/`) | On the wave-1 front end |
|---|---|---|---|
| 1 | `20261222090000_atomic_creates` | preflight, rehearsal; rollback in the file header | Nothing. Edits to expenses, bookings and questions now always move `updated_at`. |
| 2 | `20261222100000_admin_health` | preflight, rehearsal | Nothing. Adds `health_ping` (the one new function signed-out visitors can call). |
| 3 | `20261222110000_questions_one_scope_rule` | preflight, rehearsal | People who are out no longer count in decisions. |
| 4 | `20261222120000_plan_apply` (needs 1) | preflight, rehearsal; rollback in the file. **Refuses if two plan entries already point at one option: run the pre-flight first.** | A stale tab's "Put on the plan" for an option already there gets a duplicate error instead of a second entry. |
| 5 | `20261222130000_dashboard_rpc` | preflight, rehearsal | Nothing. Then run `20261222130000_dashboard_indexes_concurrent.sql` **one statement at a time**. |
| 6 | `20261222140000_people_waitlist_invites` (needs 1) | preflight, rehearsal, rollback | A full trip really is full; the last organiser cannot be removed or demoted; people are removed, never deleted. |
| 7 | `20261222150000_reminders` | preflight, rehearsal | Nothing. It changes nothing about who gets email: the new-trip "reminders on" default is set by the cut-over file (step 11), not by the migration. |
| 8 | `20261222180000_money_ux` | preflight, rehearsal, rollback | Nothing until the new front end records a payment by hand. Signed-in people can no longer read who added an expense (`_expense_creator`). |

**Applying each file**
- Apply a whole file in one transaction (the SQL editor does that with a pasted file; otherwise wrap it in `begin; ... commit;`). Never statement by statement: each file starts with `SET LOCAL lock_timeout` / `statement_timeout`, which only work inside a transaction. The one exception is the index file `20261222130000_dashboard_indexes_concurrent.sql`, which must NOT be in a transaction: run its statements one at a time.
- **Never run `20261222090000_atomic_creates` again once `120000` or `140000` are applied** (it would put back a `save_booking` without end dates and a `redeem_invitation` that accepts switched-off links). The file now refuses, but do not rely on it. In the same way never re-run the wave-1 `20261221120000_save_expense` after `180000`: it would undo the richer delete record (undo of receipts) and hand `_expense_creator` back to signed-in people. That one does not refuse.
- Pre-flight `120000`: group B must be empty (two plan entries for one option on one trip). Group B2 counts entries that point at another trip's option (0 on 22 Dec 2026).

**Rolling back the database** (only after the front end and functions that use it are rolled back), newest first: `180000` rollback file; reminders (cron statement 7 first, then the statements in the migration header); `140000` rollback file; `120000` block at the bottom of the migration; the others have their statements in the file header and are harmless to leave.

**Before the functions**
1. The `reminder_engine_config.mode` check must allow `digest_preview` (part of migration `20261222150000_reminders`). Check: `select pg_get_constraintdef(oid) from pg_constraint where conname = 'reminder_engine_config_mode_check';` lists four modes. If it lists three, stop: step 10 cannot be done.
2. `npx supabase secrets set UNSUBSCRIBE_SECRET="$(openssl rand -hex 32)" --project-ref vrmhwfrpdaiovulornli`. Once. Never regenerate it: every emailed unsubscribe link would stop working.
3. A working `ANTHROPIC_API_KEY` locally, then the chat evaluation (`scripts/eval-trip-chat.ts --run`). Offline tests cannot show that the API accepts a request (it refused two schemas that passed every check), so the gates below are real requests.

**Edge functions, in this order** (record the current versions first; 1.3 has the commands). Deploy one, run its gate straight away on the unfinished test trip, and roll that function back if it fails.
1. `ingest` (canary), then gate B. 2. `parse-receipt`, gate A. 3. `reorganize-plan`, gate C. 4. `refresh-fx-rates` (call it with `{"dry_run":true}` and the service credential: same answer shape as before). Known fault, not fixed by this release: the nightly cron job sends the project's public (anon) key while the function requires the service key, so no rates have been stored since 6 July 2026 although `cron.job_run_details` says "succeeded" (that only means the request was queued). The Health tab's exchange-rate card stays red until the job or the function is changed. 5. `trip-chat`, gate D.
6. `email-unsubscribe` (**new**, `--no-verify-jwt`), `invite-signup` (**new**, `--no-verify-jwt`), gate E.
7. `payment-notice`, `payment-confirm` (`--no-verify-jwt`), `receipt-notice`, `receipt-claim` (`--no-verify-jwt`). Gate: they boot (no-token call answers 401, a bad token 400). No sends.
8. **Not `auto-chase` yet** (step 10). `nudge-draft` and `admin-invitation-account` did not change.

**The model gates (one real request each is required for `parse-receipt`, `ingest`, `reorganize-plan` and `trip-chat`)**
- **A, `parse-receipt`.** Through the app, scan one synthetic multi-line receipt photo and one synthetic one-page PDF, one of the two with a total that does not add up (that runs the second, repair, request). Pass: the lines and a category are shown, one `ai_usage` row for each scan, no `API error` in the function's logs.
- **B, `ingest`.** (a) paste a link to a public page; (b) paste booking text with a travel date and a different "booked on" date: the date shown is the travel date; (c) paste a receipt as text: it is read as a receipt. Pass: HTTP 200 each, no `API error` in the logs.
- **C, `reorganize-plan`.** Organise with AI with the instruction "add one question about dinner". Pass: 200 and one proposal. Discard it.
- **D, `trip-chat`** (at most 3 messages). (1) "Who is coming, and are there places left? Then what are my to-dos?" (2) "Propose a to-do for me: book the transfer, tomorrow", then discard the card. Keep the third for a retry. Pass: the answer streams in, an `ai_usage` row appears, no `Stream API error` in the logs.
- **E, the two new public functions.** `curl -si "$F/email-unsubscribe?t=bad"` answers 302 to `https://trips.fontem.ai/unsubscribe#t=bad`; `curl -si -X POST -H 'content-type: application/json' -d '{"t":"bad","action":"check"}' "$F/email-unsubscribe"` answers 400 `{"ok":false,"state":"invalid"}`. `invite-signup`: a preflight from `https://trips.fontem.ai` 204; a POST with no Origin 403; `{"action":"check","code":"ZZZZNOPE"}` with that Origin answers `invalid_code`; a real code answers `valid`.

**Then**
9. Push the front end (the deploy gates run as usual). It must contain the `/unsubscribe` page before step 10, because the emails link to it. Test on the unfinished test trip: add, delete and undo an expense; record a payment; book something; make an invite link and open it signed out. Then one real sign-up with a new address (section 9); leave "Allow new users to sign up" ON until it has worked.
10. **Reminder cut-over.** Not within a few minutes of 09:00 UTC (the daily job's time). In one sitting:
    1. Deploy `auto-chase`. Unauthenticated call: 401.
    2. At once: `update public.reminder_engine_config set mode = 'digest_preview', updated_at = now();`
    3. Run cron statements 1 and 2 of `20261222150000_reminders_cron_cutover.sql` (hourly).
    4. Send one test digest to the owner: `{"test_digest":{"trip_id":ZZ,"user_id":<owner>,"to_email":<owner>}}` (needs one open dated to-do; writes nothing). Open its "Stop all reminder emails" link: the app page asks, stops, and can turn them back on. Check the mail has the one-click unsubscribe header, then turn the owner's emails back on in the profile.
11. After about 24 hours read what would have been sent (cron statement 3). If right: statement 4 (`live`), then statement 5 at once (new trips start with reminders on; write down the time it prints, a rollback needs it). Kill switch: statement 6. Do not run statement 5 before the new `auto-chase` is deployed and `live`: the old function ignores the mode and would email a new trip's members.
12. Turn open sign-up off (section 9), LAST, and soon after the first real sign-up has worked.
13. Regenerate `src/types/database.types.ts`; run `node scripts/check-live-drift.mjs --live`. Refresh tabs still on the old front end before reading anything into odd behaviour.

**What each reminder mode does** (`reminder_engine_config.mode`)

| Mode | Emails | Writes |
|---|---|---|
| `off` | none | none |
| `dry_run` (the migration's starting value) | none | only what the old once-a-day job already did by itself: trip stages follow their dates (UTC), questions are decided at their answer-by time, receipt claim deadlines are applied. No waitlist offers. |
| `digest_preview` (the 24-hour window) | waitlist offers, receipt reminders and results, and "We have an answer" are sent as in `live`; everything else in the new daily email is only logged in `reminder_run_log.plan` | as `live` for what it sends |
| `live` | all | all |

A request with `{"dry_run": true}` sends nothing and changes nothing except its own `reminder_run_log` row, in any mode. Payment and receipt emails sent by a person's action come from their own functions and are not affected by the mode. While in `digest_preview` people do not get the ordinary reminders, so do not leave it longer than needed. **If `auto-chase` must be rolled back**, the old version ignores the mode, so follow cron statement 7 in its order: job off; drop the new-trip default; switch reminders off on trips created since statement 5; put the `0 9 * * *` schedule back; redeploy the previous version; only then switch the job on.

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
- Not seeing a run at all: `select jobname, active from cron.job;` (was it switched off, 3.2?), then `select * from cron.job_run_details order by start_time desc limit 3;` (is pg_cron running anything?).
- To run it now, on purpose, you need the cron secret, which is not in the repo; do not do this casually: it can email real people. On the test trip, enable reminders for that trip only first.

A health card and an alert for failed runs are planned (finding NTF-5/OPS-12); until they exist this check is by hand.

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
| `RESEND_API_KEY`, `RESEND_FROM` | `auto-chase`, `payment-notice`, `payment-confirm`, `receipt-notice` | Email, first choice. |
| `BREVO_API_KEY`, `BREVO_SENDER_EMAIL` | same four | Email fallback if Resend is not set. |
| `APP_BASE_URL` | `auto-chase`, `nudge-draft`, `payment-notice`, `payment-confirm`, `receipt-notice`, `receipt-claim` | Used to build links in emails and to allow the site's origin. |
| `PAYMENT_CONFIRM_ALLOWED_ORIGINS`, `RECEIPT_CLAIM_ALLOWED_ORIGINS`, `INVITE_SIGNUP_ALLOWED_ORIGINS` | the public functions | Optional extra browser origins, comma-separated. `invite-signup` also reads `APP_BASE_URL`. |
| `app_secrets` row `auto_chase_cron_secret` | `auto-chase` and the cron job | Sent by the job in the `x-cron-secret` header; the function checks it. |
| Service-role key inside the two cron commands | `cron.job` | Stored in the job text. Rotating the service key means editing both jobs: `select cron.alter_job(<jobid>, command := $$...$$);`. |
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

**What and why.** Today anyone with an email address can create an account straight from the browser, so "invitation only" is only a screen in the app (SEC-10). The fix: the sign-up page calls the public function `invite-signup`, which checks the code on the server and creates the account with the service role; then the owner turns off **Allow new users to sign up** in Supabase.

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

**Watch it.** Function logs show `[invite-signup]` lines (never an address or a code). Rate limits are in `supabase/functions/invite-signup/logic.ts` (`RATE`). Sign-up emails count against the project's email limits: with Supabase's built-in mail server the limit is very low, so use the custom SMTP that is already set up.
