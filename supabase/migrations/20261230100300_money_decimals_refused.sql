SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- A booking amount, an option price or a rough cost with more decimals than can be kept is refused in words, as an expense's is. It is no longer rounded without a word.
--
-- WHAT WAS WRONG
--   bookings.amount, options.price and trips.estimated_accommodation_cost are numeric(10,2): the column rounded 12.505 to 12.51 before anything could look at it.
--
-- WHAT CHANGES, IN PLAIN WORDS
--   The three columns become plain numeric (no rows are rewritten) and a rule on each refuses a NEW or CHANGED amount that has more decimals than its currency has, or
--   than two (the rule save_expense applies), or is 100,000,000 or more. What passes is stored as before, with two decimals. An amount already stored is not looked at
--   until it or its currency changes. So the one amount refused that used to be kept as typed is a fraction in a currency that has none (12.5 yen).
--   Every way in is covered: the form's functions, "Mark booked" and direct writes. A plan entry's cost is kept as JSON and was never rounded.
--
-- OLD SCREENS: nothing to reload. The refusal carries the hint bad_amount and a sentence written for a person, which they show as it is.
-- DEPENDS ON: 20261223150000 (public.currency_exponent is older; the wording follows save_expense), and neither lockdown. RE-RUNNABLE.
-- ROLLBACK: supabase/rehearsal/20261230100300_money_decimals_refused_rollback.sql.

DO $$
BEGIN
  IF to_regprocedure('public.currency_exponent(text)') IS NULL THEN
    RAISE EXCEPTION 'money decimals: currency_exponent is not here, so this is not the expected database';
  END IF;
END
$$;

CREATE OR REPLACE FUNCTION public._check_money_amount(p_amount numeric, p_currency text)
RETURNS numeric
LANGUAGE plpgsql
STABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_places integer := least(public.currency_exponent(p_currency), 2);
BEGIN
  IF p_amount IS NULL THEN
    RETURN NULL;
  END IF;
  IF p_amount >= 100000000 THEN
    RAISE EXCEPTION 'That amount is too large: it has to be under 100,000,000.' USING ERRCODE = '22023', HINT = 'bad_amount';
  END IF;
  IF p_amount <> round(p_amount, v_places) THEN
    IF v_places = 0 THEN
      RAISE EXCEPTION '% amounts have no decimal places, so that amount cannot be saved as it is.', p_currency USING ERRCODE = '22023', HINT = 'bad_amount';
    END IF;
    RAISE EXCEPTION '% amounts can be saved with at most % decimal places, so that amount cannot be saved as it is.', p_currency, v_places USING ERRCODE = '22023', HINT = 'bad_amount';
  END IF;
  RETURN round(p_amount, 2);
END
$$;
REVOKE ALL ON FUNCTION public._check_money_amount(numeric, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.guard_booking_amount()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.amount IS NOT DISTINCT FROM OLD.amount AND NEW.currency IS NOT DISTINCT FROM OLD.currency THEN
      RETURN NEW;
    END IF;
  END IF;
  NEW.amount := public._check_money_amount(NEW.amount, coalesce(NEW.currency, (SELECT t.base_currency FROM public.trips t WHERE t.id = NEW.trip_id), 'GBP'));
  RETURN NEW;
END
$$;
CREATE OR REPLACE FUNCTION public.guard_option_price()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.price IS NOT DISTINCT FROM OLD.price AND NEW.currency IS NOT DISTINCT FROM OLD.currency THEN
      RETURN NEW;
    END IF;
  END IF;
  NEW.price := public._check_money_amount(NEW.price,
    coalesce(NEW.currency, (SELECT t.base_currency FROM public.planning_sections s JOIN public.trips t ON t.id = s.trip_id WHERE s.id = NEW.section_id), 'GBP'));
  RETURN NEW;
END
$$;
CREATE OR REPLACE FUNCTION public.guard_rough_cost()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.estimated_accommodation_cost IS NOT DISTINCT FROM OLD.estimated_accommodation_cost AND NEW.accommodation_cost_currency IS NOT DISTINCT FROM OLD.accommodation_cost_currency THEN
      RETURN NEW;
    END IF;
  END IF;
  NEW.estimated_accommodation_cost := public._check_money_amount(NEW.estimated_accommodation_cost, coalesce(NEW.accommodation_cost_currency, 'GBP'));
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION public.guard_booking_amount(), public.guard_option_price(), public.guard_rough_cost() FROM PUBLIC, anon, authenticated;

ALTER TABLE public.bookings ALTER COLUMN amount TYPE numeric;
ALTER TABLE public.options ALTER COLUMN price TYPE numeric;
ALTER TABLE public.trips ALTER COLUMN estimated_accommodation_cost TYPE numeric;

DROP TRIGGER IF EXISTS guard_booking_amount ON public.bookings;
CREATE TRIGGER guard_booking_amount BEFORE INSERT OR UPDATE ON public.bookings FOR EACH ROW EXECUTE FUNCTION public.guard_booking_amount();
DROP TRIGGER IF EXISTS guard_option_price ON public.options;
CREATE TRIGGER guard_option_price BEFORE INSERT OR UPDATE ON public.options FOR EACH ROW EXECUTE FUNCTION public.guard_option_price();
DROP TRIGGER IF EXISTS guard_rough_cost ON public.trips;
CREATE TRIGGER guard_rough_cost BEFORE INSERT OR UPDATE ON public.trips FOR EACH ROW EXECUTE FUNCTION public.guard_rough_cost();

NOTIFY pgrst, 'reload schema';
