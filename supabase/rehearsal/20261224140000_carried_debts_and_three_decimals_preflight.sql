-- Read-only. Run before applying 20261224140000_carried_debts_and_three_decimals.sql (after 20261223150000 and the rest of the fourth batch). Expected: every boolean true,
-- and three_decimal_trips = 0 (such a trip could take no more payments: change its currency first). The rest are counts to TELL THE OWNER:
--   carried_lines                  balances brought over between trips; from now each comes off the trip it came from;
--   carried_and_also_paid          of those, the ones where the same two people also recorded a payment on the source trip AFTER the line was made (they may have paid twice);
--   carried_from_frozen_trips      lines whose source trip is frozen now: its screens will say the balances changed since they were frozen.
SELECT
  (SELECT md5(prosrc) FROM pg_proc WHERE oid = to_regprocedure('public.trip_ledger_minor(uuid)')) = '472a844a4933ded13c9348733ca0d4dd' AS ledger_is_expected,
  to_regprocedure('public.add_settlement_carryover(uuid,uuid,uuid,uuid,numeric,text)') IS NOT NULL AS money_functions_applied,
  to_regprocedure('public.guard_three_decimal_base()') IS NULL AND to_regprocedure('public.guard_carried_debt()') IS NULL
    AND to_regprocedure('public._trip_position_minor(uuid)') IS NULL AND to_regprocedure('public.scrub_client_error()') IS NULL AND to_regprocedure('public.trim_carried_proposals()') IS NULL
    AND to_regprocedure('public.guard_carry_caller()') IS NULL AND to_regprocedure('public.guard_deleted_money_caller()') IS NULL AND to_regprocedure('public._trip_position_minor(uuid,uuid)') IS NULL AND to_regprocedure('public._carry_owed_minor(uuid,uuid)') IS NULL AS names_free,
  (SELECT count(*) FROM public.trips WHERE public.currency_exponent(base_currency) > 2) AS three_decimal_trips,
  (SELECT count(*) FROM public.expenses WHERE public.currency_exponent(currency) > 2) AS expenses_in_a_three_decimal_currency,
  (SELECT count(*) FROM public.settlement_carryovers) AS carried_lines,
  (SELECT count(*) FROM public.settlement_carryovers c WHERE EXISTS (SELECT 1 FROM public.settlements s WHERE s.trip_id = c.source_trip_id AND s.created_at > c.created_at
     AND coalesce(s.status, 'confirmed') <> 'suggested' AND s.from_user_id IN (c.from_user_id, c.to_user_id) AND s.to_user_id IN (c.from_user_id, c.to_user_id))) AS carried_and_also_paid,
  (SELECT count(*) FROM public.settlement_carryovers c JOIN public.trips t ON t.id = c.source_trip_id WHERE t.settlement_snapshot IS NOT NULL) AS carried_from_frozen_trips,
  -- listed payments on such a trip between people of a carried line: the migration does NOT touch existing ones; if not 0, unfreeze and freeze that trip again afterwards
  (SELECT count(*) FROM public.settlements s WHERE s.status = 'suggested' AND EXISTS (SELECT 1 FROM public.settlement_carryovers c JOIN public.trips t ON t.id = c.source_trip_id
     WHERE c.source_trip_id = s.trip_id AND t.settlement_snapshot IS NOT NULL AND (s.from_user_id IN (c.from_user_id, c.to_user_id) OR s.to_user_id IN (c.from_user_id, c.to_user_id)))) AS listed_payments_to_look_at;
