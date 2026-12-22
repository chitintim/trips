-- PRE-FLIGHT for 20261223090000_known_gaps.sql. READ-ONLY (SELECTs only). Run before applying; every query has a "Safe if" line.

-- A. The four functions it replaces. Safe if: four rows and every "expected" is true (or the file has already been applied: "applied" true).
SELECT x.f AS function, md5(p.prosrc) = x.m AS expected, position('known_gaps' in p.prosrc) > 0 AS applied
FROM (VALUES ('put_on_plan', 'b2ebea7185b8e186c7cb749c53251c3b'), ('decide_question', 'c365386700e48b847907125b8a74080a'), ('notify_conditional_users', '183869f1e5abbf5d666ba74907c91300'), ('admin_health', 'bf81346fde0f5c8f881fc373b9a58b20')) AS x(f, m)
JOIN pg_proc p ON p.pronamespace = 'public'::regnamespace AND p.proname = x.f ORDER BY 1;

-- B. The index it relies on. Safe if: 1 row.
SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'trip_timeline_events_source_option_uidx';

-- C. The role that will own the purge (postgres, named so that this also answers through the read-only CLI) can read, lock and delete sign-in rows. Safe if: all true.
SELECT has_table_privilege('postgres', 'auth.users', 'DELETE') AS can_delete, has_table_privilege('postgres', 'auth.users', 'UPDATE') AS can_lock,
       has_table_privilege('postgres', 'auth.sessions', 'SELECT') AS sessions, has_table_privilege('postgres', 'auth.identities', 'SELECT') AS identities;

-- D. Information: how many accounts were never confirmed and never signed in (the most the purge could ever touch today).
SELECT count(*) AS never_used, count(*) FILTER (WHERE created_at < now() - interval '30 days') AS older_than_30_days
FROM auth.users WHERE email_confirmed_at IS NULL AND phone_confirmed_at IS NULL AND last_sign_in_at IS NULL AND invited_at IS NULL;
