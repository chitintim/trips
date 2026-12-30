# Receipt claims v2: migration rehearsal

`20261124090000_receipt_claims_rehearsal.sql` applies `supabase/migrations/20261124090000_receipt_claims_v2.sql` and exercises it on the
private test trip `7e577e57-0000-4000-8000-000000000002` ("TEST payment email - delete me"), then **ends in an error so that everything rolls
back**. Nothing is kept: no migration, no test expense, no claims. It does not send email, call `pg_net` or write to any other trip (other trips
are only read by the guard helpers).

## How to run

The test-trip ids in these files are made up. Fill in the real ones first, from the environment: `TEST_TRIP_ID=<planning test trip> FINISHED_TRIP_ID=<finished test trip> node scripts/with-test-trips.mjs <file>` writes a filled-in copy to a new file in the system temp directory, readable by you only, and prints its path (`--out <path>` chooses the place; a path inside any git checkout is refused, and the text is never written to the terminal). For the command line: `F=$(... node scripts/with-test-trips.mjs <file>) && { <command> --file "$F"; rm -f "$F"; }`. To paste: `pbcopy < "$F"; rm -f "$F"`.

Paste the whole filled-in copy into the Supabase dashboard SQL editor and run it **as ONE batch** (never in pieces, never with a `COMMIT` added). The
batch is `BEGIN; ...; <final DO block raising an exception>; ROLLBACK;`, so the result pane shows an error whose message is the report:

    REHEARSAL PASS (27 steps, 0 failed) [{"ok": true, "step": "...", "detail": "..."}, ...]
    REHEARSAL FAIL (27 steps, 2 failed) [{"ok": false, ...}, ...]      <- failing steps are listed first

Any other error (a syntax error, a lock timeout, a constraint failure inside the migration itself) also aborts and rolls back; its message
says where. If the pane shows no error at all, something is wrong: run `ROLLBACK;` on its own.

Run it at a quiet time. The migration takes `ACCESS EXCLUSIVE` locks on `expenses`, `expense_item_claims` and `expense_line_items` for about
1-3 seconds and `SHARE ROW EXCLUSIVE` on `users` (the new foreign keys); `lock_timeout` is 5 s and `statement_timeout` 60 s, so it fails fast
instead of queueing behind a long transaction.

## What it checks

Structure after apply (columns, the three CHECKs, the three new triggers plus the live status trigger, a single `freeze_settlements` overload
with the expected body md5, EXECUTE privileges for anon / authenticated / service_role on all 19 new or replaced functions); the freeze-guard
helpers `_trip_unclaimed_receipts` / `_trip_overclaimed_receipts` on every trip (only test trips may be flagged; counts are in the detail);
then on the test trip, impersonating the trip's creator (A, the payer) and another participant (B) through `request.jwt.claims` and
`SET LOCAL ROLE authenticated`: one itemised GBP expense (3 lines, a 3-unit line, a 0.01 line) and `set_receipt_claims` (sums, sources, status);
B toggling themself (allowed) and someone else (refused); B's direct INSERT with forged `source` / `created_by` / `leftover_*` (stored as
self / B / 0), UPDATE of their own claim, an over-claiming write (refused `overclaimed`) and a write with the wrong `expense_id` (refused
`bad_expense`); `freeze_settlements` refused with hint `unclaimed_receipts` while line 3 is open; `share_receipt_leftovers` preview (writes
nothing), `everyone` (every line and the receipt add up exactly, no duplicate keys, no zero-quantity rows) and `same` (identical rows); the
live status trigger and the final `expenses.status`; `freeze_settlements` succeeding; and, once frozen, `set_receipt_claims`,
`share_receipt_leftovers` and a direct claim INSERT all refused with hint `frozen`. Each step runs in its own sub-block and records into the
temp table `_rehearsal(step, ok, detail)`; a failed assertion is recorded, never raised.

If B happens to be able to manage the trip, "B toggling someone else" is reported as skipped (and passes). If other itemised receipts on the
test trip still have unclaimed value, the final freeze may be refused for *them*; that passes as long as the refusal does not name the
rehearsal receipt.

## The file is generated: rebuild after ANY migration edit

    node scripts/build-rehearsal.mjs

It embeds the migration verbatim into `rehearsal.template.sql` and computes the expected `freeze_settlements` body md5 from the migration
text, so the copy can never drift. Edit `rehearsal.template.sql`, never the generated `.sql`.

---

# Receipt deadline + links (phase 2): migration rehearsal

`20261126090000_receipt_deadline_rehearsal.sql` applies `supabase/migrations/20261126090000_receipt_deadline_tokens.sql` (phase 1, `20261124090000`, is
already live and is NOT embedded) and exercises it on the same private test trip, then **ends in an error so that everything rolls back**. Run it exactly like the
first one: paste the whole file into the SQL editor as ONE batch; the result pane shows `REHEARSAL PASS (65 steps, 0 failed) [...]` or `REHEARSAL FAIL ...`.
It sends no email and writes nothing outside the transaction (it also checks that `notifications` did not change).

What it checks, in order: before the migration, the live `_receipt_tagged` / `_receipt_leftover_confirmed` are exactly the phase-1 bodies (the migration replaces both) and the
phase-2 names are free; after it, the columns, the three tables with RLS (four policies on the responses, none on the token tables), the triggers, `freeze_settlements`
untouched, the EXECUTE matrix for the 16 new functions, and that `auth.uid()` / `auth.role()` follow `request.jwt.*` (what the link functions rely on). Then on the test
trip, as A (creator, payer) and B (another participant): an itemised receipt; A `send_receipt_to_table` twice (18:00 UTC default deadline, notify = [B], idempotent); B
cannot extend; B's direct UPDATE of the deadline columns is ignored; B's own answer through RLS (fresh `responded_at`), not for A, the payer cannot be "not there", B
with claims cannot be "not there", A reads B's answer; the token functions are closed to signed-in clients; as the service role: issue, peek, `toggle` off and on AS B
(rows exact, `created_by` B, settings restored), undo / done, the payer's link refuses "not there", an expired link, the rate-limit helper; the leftover rule (B confirmed,
A did not, so A takes the 6.00 dessert) through the PUBLIC preview; `extend_receipt_deadline`; `apply_receipt_deadline` as the service role (not due, then after the
deadline: applied once, receipt exact, a link refused with `deadline_passed` / `closed`, a second call a no-op); client answers refused once shared; and on a frozen trip
`send`, `apply` and a client answer are all refused with hint `frozen`. If the test trip is frozen it is unfrozen inside the transaction first.

Rebuild after ANY edit of the migration or `rehearsal_phase2.template.sql`:

    node scripts/build-rehearsal.mjs        # builds both rehearsal files

Phase 2 review additions: the rehearsal never uses `SET ROLE service_role` (only the claims-based impersonation the phase-1 rehearsal proved on live); it also
exercises a successful "I wasn't there" on a receipt with a table item (and undo), `apply_receipt_deadline` preview, a link toggle after leftovers were shared, re-itemise
with leftovers and a removed line, a plain expense with a real split row converted, and reopen + Share now. `pre.begin_live` / `pre.unfreeze_live` fail if the live bodies
of the replaced `_receipt_begin` / `unfreeze_settlements` differ from the repo text.

---

# Trip chat switches (`20261130090000_chat_settings`): migration rehearsal

`20261130090000_chat_settings_rehearsal.sql` (generated from `rehearsal_chat_settings.template.sql` + `supabase/migrations/20261130090000_chat_settings.sql` by `node scripts/build-rehearsal.mjs`)
applies ONLY that migration (the three trip-chat migrations are live), exercises the site and trip switches on the private test trip and **ends in an error so everything rolls back**. Run it
like the others: paste the whole file into the SQL editor as ONE batch; the result is `REHEARSAL PASS (31 steps, 0 failed) [...]` or `REHEARSAL FAIL ...`.
It uses the real site admin and a real organiser, plain member and outsider of the test trip (no user row is changed), impersonating them with claims + `SET LOCAL ROLE authenticated|anon`.
Checks: names free and helpers present before; RLS on, no policies, no client privilege, function privileges, seed (site `actions`/`upcoming`, test trip `actions = on`) after; member / organiser /
admin reads; anon, outsider, member-set, direct table read/write and organiser-as-admin all refused; organiser switch off / back to inherit / cannot force on / invalid value; admin force on; the
frozen test trip (frozen inside the transaction; a failing step if the database refuses that) still accepts the organiser; site mode `answers` and `off`; the admin list covers every trip;
the site row cannot be deleted. Pre-flight: group 26 of `supabase/PRE_APPLY_CHECKS.sql`.

---

# The fourth batch (`20261224090000` to `20261224130000`)

Apply in number order, after the third release up to `20261223150000` and the contact hotfix `20261223147000` are live. None needs the money lockdown (`20261223160000`); each works before and after it. For each: run
the pre-flight (read only), then the rehearsal (one batch, ends in an error that starts `REHEARSAL PASS`, leaves nothing behind), then the migration. To undo, run the
rollback files newest first. The rehearsal files are generated from `rehearsal_<name>.template.sql` and the migration: `node scripts/build-rehearsal.mjs` rebuilds them all.
They never send email. `supabase/tests/pglite/parts/98zzz9_17_fourth_batch.mjs` runs all of this on a live-shaped database, in both orders around the lockdown.

| Migration | What the rehearsal checks | Pre-flight says go when | Rollback |
| --- | --- | --- | --- |
| `…090000_needs_you` | every counting rule of `my_dashboard` once, on temporary people and trips; a deleted account is told nothing | `from 20261223110000`, no missing column, invoker and stable, anon may not call | puts the earlier function back |
| `…100000_email_choices_and_updates` | the back-fill, who may change the second switch, a write of the old switch sets both, `tell_group` and its refusals, guards, a deleted account | all three lines `ok`; note the count of people with emails off | removes Tell the group and `set_email_choices`. Put the old functions back FIRST. The second switch and its guard stay, so nobody's choice is lost |
| `…110000_essentials_and_booking_files` | who writes and reads codes and booking files (one rule), a foreign receipt path, a saved code in a group message, a deleted account, the clean-up queue, the daily job, guards | every true/false column true; look at `receipts_named_by_more_than_one_trip` if not zero | the codes are LOST (export `trip_essentials` first); attached files stay, readable by their uploader only; removes the daily job and the receipt-path guard |
| `…120000_invites_and_replies_for_someone` | the invitation preview (message only when ticked, cleared when somebody else changes it, no passed reply-by, no total of places), `set_reply_for` and its refusals, a person's own answer is never written over (directly, through another state, after a reset), an organiser's direct write marked, a deleted account | every true/false column true; the message count is information only: those messages stay hidden | the memory of each person's own answer, who wrote each reply and every "show on the invitation" tick are LOST |
| `…130000_who_sees_contact_details` | who reads payment details and addresses (organiser, going; not somebody only added; a refusal is not joining), an added person can leave, a late "going" opens nothing until the organiser gives the place, own profile, admin list, a deleted account | every true/false column true, `hotfix_recorded` included; TELL THE OWNER `participant_rows_before_cutoff`, `participant_rows_after_cutoff`, `after_cutoff_without_own_action`, `participants_grandfathered`, `participants_made_after_hotfix`, `participants_not_yet_joined` (of `participants_active`; `not_yet_joined_on_coming_trips`), `people_with_handles`, `people_with_free_text` and `pairs_that_lose_sight` of `pairs_that_see_today` | the handles, codes and files open as before; the record of who joined by their own action and of late places is lost (a re-apply needs the cut-off line again) |
| `…140000_carried_debts_and_three_decimals` | a three-decimal trip currency is refused; a carried balance comes off the trip it came from and goes back when taken away; more than is owed is refused to somebody who does not run that trip; the error log keeps no invite code | every true/false column true and `three_decimal_trips` 0; TELL THE OWNER `carried_lines`, `carried_and_also_paid`, `carried_from_frozen_trips` | no data is lost; carried balances are asked for on both trips again |

**The cut-off (`…130000`).** The migration trusts every participant row made before the contact hotfix went on. That moment is one constant, `2026-12-24 02:40:34+00`
(review/125). The apply states it in the same transaction, written exactly so: `SET LOCAL contacts.hotfix_applied_at = '2026-12-24 02:40:34+00';`. Any other value or none,
or no `20261223147000` row in `supabase_migrations.schema_migrations`, and the migration fails and changes nothing. The pre-flight and the rehearsal need nothing set.

**The last step, `20261224190000_last_step_users_column_lockdown`,** is not part of the batch's apply and needs its own yes. It may go on only when the new front end, which selects
nothing but names and pictures from `users` (`src/lib/queries/usersColumns.test.ts` has an empty list), is the one in use. It refuses to run without
`SET LOCAL users_lockdown.owner_said_yes = 'on';` in the same transaction. Files: `…190000_…_{preflight,rehearsal,rollback}.sql`, then, after applying,
`…_old_client_probe.sql` (PROBE PASS = exactly the expected old screens break) and `…_new_client_probe.sql` (PROBE PASS = every new call works). Roll it back before rolling back
`…130000`.

`…110000` schedules a new daily job, `queue-orphan-booking-files` (03:30 UTC): a change to the live scheduled jobs, to be agreed with the batch. `…100000`, `…110000`,
`…120000` and `…130000` use existing people who are on no trip, added to a private test trip inside the transaction; `…090000` makes its own.


The live app's writes are checked before the batch and after each of its migrations by `third_release_write_probe.sql` (it now includes the old email switch setting both switches).
For the round-4 migrations run `payment_write_probe.sql` (`PROBE PASS (101 steps, 0 failed)`) and `round4_write_probe.sql` (`PROBE PASS (59 steps, 0 failed)`: bookings with amounts,
prices, the rough cost, carry-over, decisions, the dashboard, booking delete) too, before the first and after each. These two make the calls of the site live before round 4; the older probe does not.
The whole of that site's contract is the `oldsite` database suite (`supabase/tests/README.md`).
`…130000` also replaces `join_trip_via_link`, `redeem_invitation`, `list_addable_people`, `_leave_blockers`, `_account_blockers`, `guard_participant_removal`, `shares_trip_with`
and `_can_read_trip_private` (the rollback puts each back).
Release order for the functions: `email-unsubscribe` first (new reminder links stop reminders only; an older function reads them as "stop everything").

---

# `20261230090000_making_a_trip_grants_nothing`

Having made a trip grants no power on it and no sight of it (review 182). It goes to live FIRST and ALONE, before the new site; it needs nothing else of this batch.
Run the pre-flight (one query: every true/false column true; read the three counts, and give a trip with no organiser one first), the rehearsal
(`REHEARSAL PASS (9 steps, 0 failed)`), then the migration, then the write probe. Undo: `…_rollback.sql`.

---

# `20261230100000_booking_delete_for_managers`

The delete rule covers an active organiser and a site admin (it covered organisers only). One policy, no data.
Run the pre-flight (every column true), the rehearsal (`REHEARSAL PASS (9 steps, 0 failed)`), then the migration. The live site works before and after it. It needs neither
lockdown. Undo: `…_rollback.sql`.

---

# `20261230100300_money_decimals_refused`

A booking amount, option price or rough cost with more decimals than can be kept is refused in words, not rounded. Run the pre-flight, the rehearsal
(`REHEARSAL PASS (6 steps, 0 failed)`), then the migration. The live site works before and after it. Undo: `…_rollback.sql`.

---

# `20261230150000_proposal_doors_for_people_on_the_trip`

Somebody who has left a trip can no longer claim, release or record on their own assistant suggestion. One function, no data; the live site works before and after it.
Run the pre-flight (`known` true), the rehearsal (`REHEARSAL PASS (7 steps, 0 failed)`; `node scripts/build-rehearsal-proposal-doors.mjs` rebuilds it), then the migration.
Undo: `…_rollback.sql`.

---

# Undoing a round 4 migration (`20261230…`)

Run its `…_rollback.sql`, then delete its row from `supabase_migrations.schema_migrations` (the files do not touch that record). Undo newest first. Each file that could do
harm out of turn checks the database itself before changing anything and stops with a sentence starting `NOT RUN, nothing was changed`:

| Rollback | Refuses while |
| --- | --- |
| `090000` creator rule | the contacts lockdown (`20261224190000`) is applied |
| `130000` answers needed | `130300` is applied, or its function has been changed since |
| `130100` dashboard, cancelled options | `130200` is applied, or `my_dashboard` has been changed since |
| `140100` confirmed payment set back | `140200` is applied, or the guard has been changed since |
| `140200` payment powers | `140300` is applied, or one of its three functions has been changed since |
| `130200`, `130300`, `140000`, `140300` | their function has been changed since |

`100000`, `100300`, `120000` and `090000` stand on nothing else of this batch. After the MONEY lockdown's rollback, where `140200` is applied, run `140200` and then `140300`
again: the file prints this at its end. `supabase/tests/pglite/rollback_order.mjs` proves all of it.

**Rollbacks from before round 4** that put back something round 4 redefines refuse the same way while the later definition is in place (run the round-4 rollbacks first):
`20261221090000` api surface, `20261222180000` money ux, `20261223090000` known gaps, `20261223140000` removed member policies, `20261223150000` money rpcs and
`20261224090000` needs you. The public trips hotfix (`20261223148000`) already refused.

`20261230130000_question_quorum_asked_count_before.sql` (read only): run before applying `130000`; it counts the open questions that would decide themselves under the new rule. Its first figure is how many questions the role running it can see: 0 there means it cannot see the table, so do not trust the other counts.
