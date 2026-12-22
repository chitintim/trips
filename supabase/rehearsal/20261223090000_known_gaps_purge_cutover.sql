-- CUT-OVER for purge_abandoned_signups (20261223090000_known_gaps.sql). NOT a migration and never run by a test runner. The owner runs these BY HAND in the SQL editor,
-- one at a time, after the migration is applied. Nothing is scheduled: run it again whenever the sign-up list needs tidying.

-- 1. DRY RUN. Deletes nothing. Lists the accounts that step 2 would remove (email and date) and how many never-used accounts are kept because something refers to them.
select jsonb_pretty(public.purge_abandoned_signups(true, 30));

-- 2. Only if every address in the list is one you are happy to lose: remove them. This cannot be undone; the person can sign up again.
-- select jsonb_pretty(public.purge_abandoned_signups(false, 30));
