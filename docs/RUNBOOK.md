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

Add `--yes` in a non-interactive shell and `--no-verify-jwt` **only** for the two public functions (`payment-confirm`, `receipt-claim`); `supabase/config.toml` carries the `verify_jwt` setting of each. The 12 functions: `admin-invitation-account`, `auto-chase`, `ingest`, `nudge-draft`, `parse-receipt`, `payment-confirm`, `payment-notice`, `receipt-claim`, `receipt-notice`, `refresh-fx-rates`, `reorganize-plan`, `trip-chat`.

Smoke test after each deploy: open the function's logs in the dashboard (Edge Functions, the function, Logs) and trigger it once from the app on the test trip. A function that changes the assistant's prompt, tools or loop must also pass the paid evaluation once (`scripts/eval-trip-chat.ts --run --max-spend 1`, key from your shell environment, never printed).

### 1.4 Front end
Push (or merge) to `master`. `deploy.yml` runs the gates, builds with the repository secrets `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` and the variable `VITE_BASE` (`/`), and publishes to Pages. Watch the run in GitHub, Actions. People with the app open get the new version on their next load; a service worker (`public/sw.js`) can keep an old one for a visit, which is why migrations must stay compatible with the previous front end.

### 1.5 After a release
Check the live site loads and sign-in works, open the test trip, and read the last few minutes of function logs. If you touched anything the daily job uses, do section 4 the next morning.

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

### 3.2 All reminder emails (the daily job)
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
2. Once the budget migration (W1-C, `ai_budget_config`) is live: `update public.ai_budget_config set daily_usd = 0, monthly_usd = 0 where scope = 'site';` makes every AI function refuse before it calls the model. Put the numbers back from the baseline (seed: 15 a day, 150 a month). Until that migration is live this table does not exist.
3. Last resort, everything AI stops with a plain error: `supabase secrets unset ANTHROPIC_API_KEY --project-ref vrmhwfrpdaiovulornli`. Restoring needs the key from the Anthropic console, so make sure you can reach it before you do this.

### 3.4 All email
`supabase secrets unset RESEND_API_KEY BREVO_API_KEY --project-ref vrmhwfrpdaiovulornli`. Functions then report "no email provider configured" instead of sending. Restoring needs the provider keys from the Resend and Brevo dashboards. Prefer 3.2 unless the problem is the email itself.

### 3.5 Receipt notices ("Send to the table") and payment emails
There is no dedicated switch today. Choices, smallest first: tell organisers not to press it; unset the email keys (3.4); or switch the two functions off by deleting them (`supabase functions delete receipt-notice --project-ref vrmhwfrpdaiovulornli`; redeploy from git to bring them back). Whether the front end degrades quietly when a function is missing has not been tested: try it on the test trip first. Receipt reminders inside the daily run stop with 3.2.

### 3.6 The whole site
Pages: GitHub, repository Settings, Pages, unpublish, or push a maintenance `index.html`. The database stays up; signed-in sessions elsewhere continue to work until their tokens expire.

---

## 4. Check the daily reminder run

The job `auto-chase-daily` fires at **09:00 UTC** every day (09:00 in the UK in winter, 10:00 in summer). It sends one HTTP request to the `auto-chase` function. `refresh-fx-rates-daily` runs at 16:30 UTC on weekdays.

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
| `ANTHROPIC_API_KEY` | `trip-chat`, `parse-receipt`, `ingest`, `nudge-draft`, `reorganize-plan` | The only AI key. |
| `TRIP_CHAT_MODEL` (or `MODEL_TRIP_CHAT`), `CLAUDE_MODEL_*` | the matching function | Optional model overrides; see the README "AI models" table. |
| `TRIP_CHAT_ACTIONS` | `trip-chat` | `off` is a ceiling over the database setting; anything else defers to it. |
| `RESEND_API_KEY`, `RESEND_FROM` | `auto-chase`, `payment-notice`, `payment-confirm`, `receipt-notice` | Email, first choice. |
| `BREVO_API_KEY`, `BREVO_SENDER_EMAIL` | same four | Email fallback if Resend is not set. |
| `APP_BASE_URL` | `auto-chase`, `nudge-draft`, `payment-notice`, `payment-confirm`, `receipt-notice`, `receipt-claim` | Used to build links in emails and to allow the site's origin. |
| `PAYMENT_CONFIRM_ALLOWED_ORIGINS`, `RECEIPT_CLAIM_ALLOWED_ORIGINS`, `INVITE_SIGNUP_ALLOWED_ORIGINS` | the three public functions | Optional extra browser origins, comma-separated. `invite-signup` also reads `APP_BASE_URL`. |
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

**How it works, so the settings below make sense.** `invite-signup` (no migration needed) rate limits by address, by code and by email, checks the code (exists, not cancelled, not used up, not expired, not locked out; single-use admin codes and multi-use organiser links both work), then creates the account **unconfirmed and with no password** and has Supabase email a 6-digit code. The person types the code, which proves the address is theirs and signs them in. In "Set a password" mode the password is saved only after that. The invitation is used up after the code is verified, by the same accept step as before (it becomes one call, `redeem_invitation`, when the atomic-writes change lands; nothing here changes when it does).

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
