-- PRE-FLIGHT for 20261221120000_save_expense.sql. READ-ONLY (selects only): paste into the SQL editor before applying. Nothing is written.
-- Expected: every "must" row says ok = true; the "info" rows are numbers to look at (they never block the migration).

-- 1. The tables, columns and keys the migration needs (must)
select 'must: tables exist' as check, (to_regclass('public.expenses') is not null and to_regclass('public.expense_splits') is not null and to_regclass('public.trips') is not null and to_regclass('public.trip_participants') is not null and to_regclass('public.users') is not null) as ok;
select 'must: expenses and splits columns' as check, count(*) = 0 as ok, string_agg(x.t || '.' || x.c, ', ') as missing
  from (values ('expenses','paid_by'),('expenses','amount'),('expenses','currency'),('expenses','description'),('expenses','category'),('expenses','vendor_name'),('expenses','location'),('expenses','payment_date'),
               ('expenses','receipt_url'),('expenses','receipt_date'),('expenses','place_id'),('expenses','option_id'),('expenses','booking_id'),('expenses','participant_ids'),('expenses','fx_rate'),('expenses','fx_rate_date'),
               ('expenses','base_currency_amount'),('expenses','rate_source'),('expenses','ai_parsed'),('expenses','updated_at'),('expenses','claims_closed_at'),
               ('expense_splits','split_type'),('expense_splits','percentage'),('expense_splits','shares'),('expense_splits','base_currency_amount'),('trips','base_currency'),('trip_participants','active'),('trip_participants','role')) as x(t, c)
 where not exists (select 1 from information_schema.columns k where k.table_schema = 'public' and k.table_name = x.t and k.column_name = x.c);
select 'must: unique (expense_id, user_id) on expense_splits' as check, exists (select 1 from pg_constraint c where c.conrelid = 'public.expense_splits'::regclass and c.contype in ('u','p')
  and (select array_agg(a.attname::text order by a.attname) from pg_attribute a where a.attrelid = c.conrelid and a.attnum = any (c.conkey)) = array['expense_id','user_id']) as ok;
select 'must: helper functions exist' as check, (to_regprocedure('public.is_trip_participant(uuid,uuid)') is not null and to_regprocedure('public.is_trip_organizer(uuid,uuid)') is not null
  and to_regprocedure('public._trip_frozen_for_write(uuid)') is not null and to_regprocedure('public.currency_exponent(text)') is not null) as ok;
select 'must: RLS on expenses' as check, relrowsecurity as ok from pg_class where oid = 'public.expenses'::regclass;

-- 2. The new names are free (must)
select 'must: names free' as check, (select count(*) from pg_proc where pronamespace = 'public'::regnamespace and proname in ('save_expense','log_expense_change','guard_expense_payer_change','purge_expense_history_of_deleted_trip','_expense_creator','_expense_may_change_payer')) = 0
  and to_regclass('public.expense_history') is null as ok;

-- 3. info: what exists today that the new rules will meet
select 'info: expenses / splits / trips' as check, (select count(*) from public.expenses) as expenses, (select count(*) from public.expense_splits) as splits, (select count(*) from public.trips) as trips;
select 'info: plain expenses whose splits do NOT add up to the amount (re-saving them with their stored splits would be refused; the editor always sends fresh splits, so this only matters for old data)' as check, count(*) as n
  from public.expenses e where not coalesce(e.ai_parsed, false) and exists (select 1 from public.expense_splits s where s.expense_id = e.id)
   and abs((select sum(s.amount) from public.expense_splits s where s.expense_id = e.id) - e.amount) > 0.5 * power(10::numeric, -public.currency_exponent(e.currency)) * (select count(*) from public.expense_splits s where s.expense_id = e.id);
select 'info: plain expenses with no splits at all' as check, count(*) as n from public.expenses e where not coalesce(e.ai_parsed, false) and not exists (select 1 from public.expense_splits s where s.expense_id = e.id);
select 'info: foreign-currency expenses with no stored rate (an edit of these stays allowed; a wording edit never touches the rate)' as check, count(*) as n
  from public.expenses e join public.trips t on t.id = e.trip_id where e.currency <> t.base_currency and e.fx_rate is null;
select 'info: expenses whose currency is not three capital letters (these can still be read; only a NEW save of such a currency is refused)' as check, count(*) as n from public.expenses where currency !~ '^[A-Z]{3}$';
select 'info: split people who are inactive on the trip (an edit may keep them)' as check, count(*) as n
  from public.expense_splits s join public.expenses e on e.id = s.expense_id join public.trip_participants tp on tp.trip_id = e.trip_id and tp.user_id = s.user_id where tp.active is false;
select 'info: policies on expenses and expense_splits (the migration changes none of them)' as check, tablename, policyname, cmd from pg_policies where schemaname = 'public' and tablename in ('expenses','expense_splits') order by 2, 3;
select 'info: triggers on expenses today' as check, string_agg(tgname, ', ' order by tgname) as triggers from pg_trigger where tgrelid = 'public.expenses'::regclass and not tgisinternal;
select 'info: expenses with an amount of 100,000,000 or more (the new save refuses to EDIT such an amount; none expected)' as check, count(*) as n from public.expenses where amount >= 100000000;
select 'info: column types of the money columns (numeric(10,2) and numeric(10,6) on live 2026-12-21: the new save refuses amounts of 100,000,000 or more and rates of 10,000 or more)' as check, table_name, column_name, data_type, numeric_precision, numeric_scale
  from information_schema.columns where table_schema = 'public' and ((table_name = 'expenses' and column_name in ('amount','base_currency_amount','fx_rate')) or (table_name = 'expense_splits' and column_name in ('amount','base_currency_amount'))) order by 2, 3;
