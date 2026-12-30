-- The ids and names in this file are made up: the real ones were taken out of this public repository. It was applied once and is not to be run again.
-- One-off data correction: fix a participant mix-up on the "sailing"
-- trip (id 7e577e57-0000-4000-8000-000000000003). The organizer added the
-- wrong two people while setting up the trip and asked (both directly, and
-- via the in-app trip chat on 2026-07-10: "can you remove A and B?
-- It's supposed to be D and C") to correct it.
--
-- Investigation confirmed this is a genuine participant swap, not a
-- placeholder-account rename:
--   - Person A (7e577e57-0000-4000-8000-000000000101) and
--     Person B (7e577e57-0000-4000-8000-000000000102) are real, established
--     accounts with their own emails, and A has extensive unrelated
--     activity (expenses, expense splits, invitation history, settlements)
--     on a separate trip (7e577e57-0000-4000-8000-000000000004). Renaming
--     either account would incorrectly relabel a real, unrelated person
--     everywhere they appear.
--   - Person C (7e577e57-0000-4000-8000-000000000103) and
--     Person D (7e577e57-0000-4000-8000-000000000104) already exist as
--     distinct real accounts too (also active on that same other trip), so
--     no new user needs to be created or invited.
--
-- Effect: on the sailing trip only, remove Person A and Person B
-- from trip_participants and add Person C and Person D as participants
-- (matching the 'participant' role / 'pending' confirmation state the two
-- removed rows had). No other trip's data is touched. Idempotent: safe to
-- re-run (delete of already-absent rows is a no-op; insert is deduped via
-- the trip_participants (trip_id, user_id) primary key).

DELETE FROM public.trip_participants
WHERE trip_id = '7e577e57-0000-4000-8000-000000000003'
  AND user_id IN (
    '7e577e57-0000-4000-8000-000000000101', -- Person A
    '7e577e57-0000-4000-8000-000000000102'  -- Person B
  );

INSERT INTO public.trip_participants (trip_id, user_id, role, confirmation_status, conditional_type, active)
VALUES
  ('7e577e57-0000-4000-8000-000000000003', '7e577e57-0000-4000-8000-000000000103', 'participant', 'pending', 'none', true), -- Person C
  ('7e577e57-0000-4000-8000-000000000003', '7e577e57-0000-4000-8000-000000000104', 'participant', 'pending', 'none', true)  -- Person D
ON CONFLICT (trip_id, user_id) DO NOTHING;
