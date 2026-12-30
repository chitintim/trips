-- Drops the three rules and puts the columns back to numeric(10,2). Stored amounts all have two decimals or fewer, so nothing changes in them. Amounts round again.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
DROP TRIGGER IF EXISTS guard_booking_amount ON public.bookings;
DROP TRIGGER IF EXISTS guard_option_price ON public.options;
DROP TRIGGER IF EXISTS guard_rough_cost ON public.trips;
DROP FUNCTION IF EXISTS public.guard_booking_amount();
DROP FUNCTION IF EXISTS public.guard_option_price();
DROP FUNCTION IF EXISTS public.guard_rough_cost();
DROP FUNCTION IF EXISTS public._check_money_amount(numeric, text);
ALTER TABLE public.bookings ALTER COLUMN amount TYPE numeric(10,2);
ALTER TABLE public.options ALTER COLUMN price TYPE numeric(10,2);
ALTER TABLE public.trips ALTER COLUMN estimated_accommodation_cost TYPE numeric(10,2);
NOTIFY pgrst, 'reload schema';
COMMIT;
