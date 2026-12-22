# How the app handles dates and times

One page. The code is `src/lib/time/` (front end) and `supabase/functions/_shared/time/` (an identical copy for edge functions, kept in step by `node scripts/check-contract-drift.mjs`). Import from `src/lib/time` (the index) and never write your own date arithmetic.

## The three kinds of value

| Kind | Examples | Stored as | Whose clock | Shown as |
|---|---|---|---|---|
| **Calendar date** | trip `start_date` / `end_date`, `event_date`, `payment_date`, `due_date`, `conditional_date`, `booking_date` | `date` in the database, `"YYYY-MM-DD"` string in the app | none: it names a day, not a moment | the same day for everyone, always |
| **Plan time** | `start_time`, `end_time` of a plan item | `time` (no zone) | the destination's wall clock (the trip zone) | as stored ("09:00"); with the zone name ("09:00 Tokyo time") only when the viewer's clock differs |
| **Instant** | `vote_deadline`, `confirmation_deadline`, `waitlist_offer_expires_at`, `claim_deadline`, `created_at` | `timestamptz`, ISO string in the app | typed in and shown on the **trip's** clock | on the trip clock, with the zone name ("Sat 12 Dec, 17:00 (HK time)") only when the viewer's clock differs |

The **trip zone** is `trips.time_zone` (an IANA name such as `Asia/Tokyo`). It is empty on every trip made before the column existed; `tripZone(trip)` then gives `Europe/London`, which is how the app has always behaved. The **viewer's zone** is the device's (`deviceZone()`); it is saved to `users.time_zone` (`set_my_time_zone`, see `reportMyTimeZone`) only so that emails can use it.

## The eight rules

1. **A calendar date is a string.** Never `new Date('2026-01-05')` (that is midnight UTC: the evening before in New York). Parse with `parseYmd`, add days with `addDays`, count days with `diffDays`, compare with `<` on the strings or `isOverdue`. When a date picker or `toLocaleDateString` needs a `Date`, `ymdToLocalDate` gives local midnight, for display only.
2. **Plan times are the destination's wall clock, with no zone stored.** Show them as stored (`formatTime`, `formatPlanTime`). Do not convert them into the viewer's zone.
3. **Instants are entered and shown on the trip's clock.** A form that asks for a deadline says which clock ("Answer by (Tokyo time)") and uses `toZonedInput(value, tripZone)` to fill a `datetime-local` field and `fromZonedInput(field, tripZone)` to read it back. Write the field only when the person changed it (a round trip of an unchanged field is exact, except the second 01:30 of a clock-going-back night).
4. **Two different "todays".** Anything about the **trip**: its stage, overdue to-dos, "reply by has passed", NOW / NEXT, the plan's past days, "ongoing" on the dashboard: `tripToday(trip, now)`, the date on the trip's calendar. Anything about the **person at their device**: defaults in a form ("date paid", "date of expense"): `todayLocal()`. Never `new Date().toISOString().slice(0, 10)` (the UTC date).
5. **Reply-by means the end of that calendar day on the trip's clock.** The organiser picks a date; `replyByInstant(date, tripZone)` is what to store. Old rows hold exactly `00:00:00 UTC` of the picked date; `replyByEndsAt(stored, tripZone)` reads both shapes (a new row is never exactly midnight UTC, so they cannot be confused) and `isReplyByClosed` gives the same answer to every viewer.
6. **"Now" on screen ticks.** `useNow()` (a `Date`), `useTripToday(trip)` / `useTodayLocal()` (a date string that changes only at midnight) re-render every 60 seconds, when the app wakes, and at local midnight. A memo that decides overdue / today / next must depend on one of them, never on `new Date()` inside `useMemo`.
7. **One set of words.** `formatDate` "5 Jan 2026", `formatDay` "Mon 5 Jan", `formatDateLong` "Monday 5 January 2026", `formatDateRange` "5–7 Jan 2026", `formatTime` "09:00", `formatDeadline` "Sat 12 Dec, 17:00 (HK time)", `formatRelativeDay` "Tomorrow", `formatRelative` "In 3 hours". British spelling, built from numbers (not from `Intl` text), so "Sep" is never "Sept" and every device prints the same. **24-hour or 12-hour** is one value: `CLOCK_STYLE` in `src/lib/time/format.ts` and its twin `supabase/functions/_shared/time/format.ts` (change both; the drift check holds them together).
8. **Emails** write times on the recipient's `users.time_zone`, else the trip zone, and always name the zone (`formatDeadline(..., { always: true })`).

## What to call

| You have | You want | Call |
|---|---|---|
| a `date` column value | text | `formatDay`, `formatDate`, `formatDateLong`, `formatDateRange(start, end)` |
| two date columns | days between / until | `diffDays(from, to)`; "days until" is `diffDays(tripToday(trip, now), date)` |
| a due date | is it overdue | `isOverdue(due, tripToday(trip, now))` |
| a date | a date picker `Date` | `ymdToLocalDate(date)` and back with `localDateToYmd` |
| an instant | the trip-zone date / clock | `todayInZone(instant, tz)`, `wallClock(instant, tz)` |
| an instant | text | `formatDeadline(instant, tz, { now })`, `formatInstantDay`, `formatDateTime(instant, tz)`, `formatRelative(instant, now)` |
| a stored plan time and its date | text | `formatPlanTime(time, date, tripZone)` |
| a date and a wall time in a zone | the instant | `wallTimeToInstant(date, 'HH:mm', tz)` |
| NOW / NEXT | the trip's current wall clock | `tripWallClock(trip, now)` → `{ date, time, minutes }`, compared with the stored `HH:mm` of items on `date` |

Old pattern → new: `new Date(trip.start_date).toLocaleDateString(...)` → `formatDay(trip.start_date)`; `new Date().toISOString().slice(0,10)` → `todayLocal()` (form) or `tripToday(trip, now)` (trip logic); `new Date(x + 'T00:00:00')` → `ymdToLocalDate(x)`; a local `daysUntil` → `diffDays`.

## Daylight saving and the Date Line

- A wall time that **does not exist** (clocks jumped forward) moves forward by the length of the jump: 01:30 on 29 Mar 2026 in London is 02:30 BST. A wall time that **happens twice** (clocks went back) is the first of the two. This is JavaScript's own rule.
- Day arithmetic never goes through a `Date`, so a 23-hour or 25-hour day is still one day. `startOfDayInZone` / `endOfDayInZone` give the real first and last moments of a day on a zone's clock, including odd days: London 29 Mar 2026 is 23 hours, 25 Oct 25 hours, and Samoa's 30 Dec 2011 (the Date Line moved) is empty.
- Zones are always passed in. Nothing in `zones.ts` reads the machine's zone except `deviceZone()`; the test suite is run under `TZ=Asia/Hong_Kong`, `America/Los_Angeles`, `Pacific/Auckland`, `UTC` (and others) and must pass in all of them.

## The lint

`src/lib/time/lintRules.mjs` exports `DATE_LINT_RULES`, selectors for `no-restricted-syntax` that flag `toISOString().slice/split/substring(...)`, `new Date(<a date column>)` and `new Date('YYYY-MM-DD')`. `eslint.config.js` spreads them in as **errors**. A line that needs day arithmetic on a pure date uses `addDays` / `diffDays` from here instead of silencing the rule.

## Database

`trips.time_zone` and `users.time_zone` (both nullable `text`, migration `20261221110000_time_zones.sql`), `set_my_time_zone(p_tz)` (own row, validated against `pg_timezone_names`, writes nothing if unchanged) and a guard trigger that refuses an unknown name written straight to either table. No existing trip was given a zone: a zone cannot be told from the free-text location, and "not set means London" is exactly how things behaved before. To set one: `UPDATE trips SET time_zone = 'Asia/Tokyo' WHERE id = '…'`.

## Known limits

- The second occurrence of a repeated wall time (01:30 on the night clocks go back) comes back from `fromZonedInput` as the first. Hence rule 3: write only when the field changed.
- A legacy reply-by saved by some other path as a local-midnight instant (not UTC midnight) is read as its trip-zone date.
- `todayLocal()` on an edge function is the UTC date; edge code uses `tripToday`.
