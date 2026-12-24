# Reminder emails: how they work, and how to switch them off

The reminder engine is the `auto-chase` function. It runs **every hour**, on the hour (pg_cron job `auto-chase-daily`, schedule `0 * * * *`; the job name is historic). The schedule below is also data in `supabase/functions/auto-chase/schedule.ts`, and a test checks the two stay in step.

## What a person gets

- **One email a day at most**, about 08:00 on **their own clock** (`users.time_zone`, the zone the app reports from their device; if unknown, the zone of the trip the email is about; if that is not set either, UK time). The first hourly run at or after 08:00 sends it; nothing goes out after 20:00 their time (it waits for the next morning).
- The email bundles everything open for that person across all their trips, one section per trip, with any messages an organiser told the group at the top of the trip's section ("From Olivia: Team dinner is now 20:00"). Times in it are written on their clock with the zone named ("Fri 12 Dec, 17:00 (HK time)"); calendar dates (a to-do's due date, a reply-by day) are just dates.
- The subject names the most important thing and its day ("Japow 2027: reply by Friday", "Japow 2027: 3 questions close tomorrow", "2 trips need you: reply today"), at most 60 characters, with no other person's name and no amount. There is one main button, to that first thing.
- Every email says why they got it and has a **Stop all reminder emails** link and, per trip, **Stop emails from this trip**. The links open the app's `/unsubscribe` page, which asks before it changes anything and can turn the emails back on; mail programs' one-click unsubscribe uses the `List-Unsubscribe` header. The header's address is built from `SUPABASE_URL` (provided by Supabase); if that or `UNSUBSCRIBE_SECRET` is missing the email still goes, without header or stop links, and the admin Health tab says so.
- A waitlist offer is its own email (see below). Receipt and payment emails are separate, immediate emails and unchanged.

## Who can switch what off

Each person has **two switches** (from 20261224100000):

- **Reminders** (`users.email_notifications_enabled`): the daily email and receipt reminders.
- **My money and my place** (`users.personal_emails_enabled`): "X says they paid you" and its answers, a receipt sent to the table, the receipt result, a place offered from the waitlist.

Stopping reminders never costs a person money or their place. People who had switched emails off before the second switch existed have both off. A deleted account has both off. Sign-in emails always come. On a database without the second column the functions keep the old rule: the one switch stops everything.

| Switch | Where | Covers |
|---|---|---|
| Person: reminders off | their profile, or the stop link in a reminder | the daily email and receipt reminders |
| Person: money and place off | their profile, or the stop link in one of those emails | payment emails, receipts sent to the table and their results, waitlist offers. **The offer itself stays and they keep their turn** |
| Person: mute one trip | the unsubscribe link in that trip's section | the daily email and receipt reminders for that trip |
| Trip: **Pause every reminder email** (`chase_settings.paused`) | organiser settings | the daily email (messages to the group included), the to-do reminders and receipt reminders |
| Trip: reminders (`enabled`) | organiser settings | the daily email's bundled reminders (not messages to the group). On for trips created after the cut-over switches the column default on (runbook 1.7, step 11); **off for older trips until an organiser turns it on** (they see a "Reminders are off for this trip. Turn on?" card) |
| Trip: to-do reminders (`action_reminders`) | organiser settings | the to-do deadline ladder. On unless switched off, on every trip |
| Trip: receipt notices (`receipt_notices_enabled`) | trip settings | the reminder before a receipt's claim deadline |
| Trip: quiet hours | organiser settings | holds that trip's items for people whose own clock is inside the window |
| Whole system | `reminder_engine_config.mode` | `off`, `dry_run`, `digest_preview` or `live` (below) |

Always sent, whatever the trip switches say, because they answer something a person just did: receipts you send to the table, payment emails, the receipt result notice, and a waitlist offer. Only the person's "money and place" switch stops those.

Links: a stop link names one thing (`all` = reminders, `trip` = one trip, `personal` = money and place) and changes only that. Old links keep working. Following a link can only stop; turning back on is a button on the page. The function's answer says what still comes (`stillComes`).

## Tell the group

An organiser can put a short message in the next daily email (`tell_group`, at most 500 characters, three a day per trip). It is offered only when `group_updates_go_out` is true: the engine is `live` and the trip is not paused or archived. The daily email carries it for 48 hours, once per person, never to its author, to people who are out, who muted the trip or who stopped reminders. It is never an email of its own: it rides in the one daily email (which may hold nothing else), so the cap of one a day is unchanged.

To-dos for everyone are not emailed to somebody on the waitlist or not sure, on a trip that asks who is coming and has not started (as in the app). Their own to-dos are.

## Modes (the kill switch)

`reminder_engine_config.mode`, read at the start of every run:

- `live`: sends.
- `digest_preview` (for the release window only): as `live`, but the daily email is only planned, except "We have an answer". Waitlist offers, receipt reminders and receipt results are sent.
- `dry_run` (the default, and what a missing table or row means): no email, no claim rows, no waitlist writes; only the housekeeping the old daily job did (moves a trip's stage when its dates say so, decides questions at their deadline, applies receipt deadlines). It records what **would** have been sent in `reminder_run_log.plan`, receipt reminders included (user ids, trip ids, kinds, subject lines, local time; never an address). The result emails for receipts closed meanwhile are sent after going live (they stay recoverable for 7 days).
- `off`: does nothing at all (also stops those three).

A request with `{"dry_run": true}` sends nothing and changes nothing except its own `reminder_run_log` row, in any mode.

`update public.reminder_engine_config set mode = 'off';` is the kill switch. Also: `select cron.alter_job((select jobid from cron.job where jobname = 'auto-chase-daily'), active := false);`. All the statements, in order, are in `supabase/rehearsal/20261222150000_reminders_cron_cutover.sql`.

## Every kind, in one table

Source of truth: `schedule.ts`. "n" is the number of earlier emails that really went out for the same item plus one. Caps count only emails with status `sent`.

| Kind | Trigger | Recipient | Timing | De-dup key | Cap | Switch |
|---|---|---|---|---|---|---|
| unclaimed_items | receipt items nobody claimed, 48 h after it was added | people on the receipt (or everyone), not the payer, not someone who claimed | daily email | `chase:unclaimed_items:<expense>:<user>:<n>` | 3 per item, then the Waiting-on board | summary; not frozen |
| unvoted_poll / unfilled_order | a question closes within 48 h | people who have not answered | daily email | `chase:<kind>:<question>:<user>:<n>` | 3 | summary |
| pending_rsvp | reply-by day ends within 72 h (trip's clock) | pending or interested people | daily email | `chase:pending_rsvp:<trip>:<user>:<n>` | 3 | summary; a place is free; replies open |
| conditional_date_arrived | the date a "not sure" person gave has come | that person | daily email | `chase:conditional_date_arrived:<trip>:<user>:<n>` | 3 | summary |
| unpaid_settlement | a suggested payment older than 3 days | the payer | daily email | `chase:unpaid_settlement:<payment>:<user>:<n>` | 3 | summary; **only while balances are frozen**; not while what the payer owes is only money waiting to be confirmed |
| unconfirmed_settlement | a payment marked paid, older than 3 days | the receiver | daily email | `chase:unconfirmed_settlement:<payment>:<user>:<n>` | 3 | summary; not if they were emailed about it in the last 20 h or disputed it |
| t30_no_transport | 30 to 1 calendar days before the start (trip's clock), nothing for travel planned | organisers | daily email | `chase:t30_no_transport:<trip>:<user>:<n>` | 3 | summary |
| t14_missing_arrival | 14 to 1 days before the start | confirmed people whose own travel details are missing | daily email | `chase:t14_missing_arrival:<trip>:<user>:<n>` | 3 | summary |
| t1_checkin | the eve of the trip | whoever made a flight booking with a reference | daily email | `chase:t1_checkin:<booking>:<user>:<n>` | 3 | summary |
| decision | a question was decided in the last 26 h | people asked, except who decided | daily email | `chase:decision:<question>:<option>:<user>:1` | once ever | summary |
| action_due_7d / action_due_1d / overdue_action | a to-do due in 2-7 days / today or tomorrow / past its day | assignee, or everyone for a to-do for everyone | daily email | `chase:<kind>:<todo>:<user>:<n>` | once per stage (`trip_action_reminders`) and 3 per to-do | to-do switch |
| unclaimed_todo | an unclaimed "anyone" to-do is due within 2 days or overdue | organisers | daily email | `chase:unclaimed_todo:<todo>:<user>:1` | once ever | to-do switch |
| group_update | an organiser told the group less than 48 hours ago | active people, not the author, not people who are out | daily email, first in the trip's section | `chase:group_update:<update>:<user>:1` | once ever | not paused; the person's reminder switch and trip mute |
| waitlist_offer | a place is free and this person is next, or an organiser offered it | the person holding a live offer with no email yet | own email, next hourly run | `offer:<trip>:<user>:<expiry epoch>` | 3 offers per person per waitlist stint | transactional |

Plus the bookkeeping row `digest:<user>:<local date>` (kind `digest`): the per-person, per-local-day lock that makes "one email a day" true even if two runs overlap. Organisers do not see it.

## How a send works (why it cannot double-send or lose a mail)

1. The row in `notifications` is **claimed first** (`status = 'pending'`; the unique `dedupe_key` is the lock). Two runs at once: one wins, the other skips.
2. The email goes to the provider with an `Idempotency-Key` built from the person, the local date and the set of items.
3. The row becomes `sent` (and only then counts toward caps), or `failed` (tried again by the next hourly run, unless the provider refused the address for good) or `skipped` (the person turned those emails off; no address; no provider).
4. A row left `pending` for more than 15 minutes means a run died: the next run claims it again, and the provider's idempotency key stops a second copy. Rows `pending` or `failed` for a day are closed off as `skipped` (`detail = gave_up`).

Rows written before this existed, and by the payment and receipt emails, have no status: they count as sent unless `channel = 'skipped'`.

## Waitlist

Queue order is when the person joined the waitlist. A free place goes to the first person who has not been offered one in this stint, **whether or not they can be emailed** (the app shows the offer); only a deleted account is passed over. Where no email goes, the log has a `skipped` row (`personal_off`, `opted_out` before the second switch, `no_email`) and that counts as their turn, so an offer that runs out (48 h) moves on to the next person; when everyone has had a turn the queue cycles to whoever was offered longest ago. Nobody is offered more than 3 times in one stint. An offer an organiser makes by hand is never refused but is emailed on the next hourly run like any other.

## Reading what happened

```sql
-- the last runs
select run_at, mode, ok, counts, error from public.reminder_run_log order by run_at desc limit 30;
-- what a dry run would have sent (user ids only)
select run_at, jsonb_pretty(plan) from public.reminder_run_log where plan is not null order by run_at desc limit 5;
-- emails that did not go out
select sent_at, kind, status, detail, trip_id from public.notifications where status in ('failed','skipped') order by sent_at desc limit 50;
```

Organisers see the same for their trip in **Emails** (status chip on every row).
