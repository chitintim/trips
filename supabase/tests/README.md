# Database tests

`npm run test:db` runs three suites on an in-memory Postgres (PGlite): `phase1` (receipt claims, 20261124090000), `phase2` (everything after: deadline / links /
re-itemise / freeze enforcement / own claims; `pglite/parts/*.mjs` are concatenated into ONE module by `pglite/run.mjs` because the checks share variables) and
`rehearsal` / `rehearsal4` / `rehearsalchat` / `rehearsalsettings` (dry runs of the generated rollback-only rehearsal files in `supabase/rehearsal/`).
`node supabase/tests/pglite/run.mjs phase2` runs one suite. Rebuild the rehearsals first after editing a migration: `node scripts/build-rehearsal.mjs`.

`concurrency/locks.mjs` races real transactions on separate connections (lock-order, deadlocks, final money). It needs `TEST_PG_URL` (a Postgres 17); without it
it runs the same scenarios sequentially as a smoke test. CI: `.github/workflows/db.yml` (pglite job + a `postgres:17` service container job).

`pglite/real.mjs` runs the whole of `phase2` on that real server (`TEST_PG_URL`, localhost only) and fails on a crash or any failing check. With `TEST_PG_URL` set,
`openDb()` and `buildLiveDb()` without a target make a new database each time, as they make a new PGlite without it; connections that must share one use `pgAdapter`.

## Contract tests
`contract/` (suite `contract`, run by vitest) runs the app's own builders, hooks and data functions against the real database functions on the live-shaped database with
every migration applied, as the signed-in role the screen would use. `contract/pgSupabase.ts` is the supabase client it talks to (argument names choose the function, values
are cast as PostgREST casts them, unknown columns are refused). A case never types a database call itself. `contract/sites.ts` reads every call site in `src/` from the syntax
tree; `cases/coverage.ts` fails when a site has not been reached (or is not listed with a reason), and when what a site sends differs from `shapes.json` (keys and JSON types,
nested ones too). For a new site: keep the call in a function the screen and the case share, add a case, then `UPDATE_SHAPES=1 npx vitest run --config
supabase/tests/contract/vitest.config.ts` and read the diff.

## The old site on the new database
`pglite/old_site.mjs` (suite `oldsite`) runs the contract suite of the site that is live (commit `43c61163`, taken from git, so it cannot drift) on this checkout's migrations,
four times: live's state plus `20261230090000` alone; plus every later migration; plus the money lockdown; plus both lockdowns. A migration that breaks a call that site makes
turns it red. It proves the calls that succeed; the intended refusals are in the write probes. A shallow clone (CI) fetches that one commit. When a later release is live,
move `OLD_SITE`, `LIVE_STATE` and `TESTS` at the top of the file to it. About a minute and a half.

## Live-shaped database
`lib/base.mjs` is deliberately small, and fixtures passed on it that live refuses. `lib/liveDb.mjs` builds a second stand-in from the committed baseline (live functions, constraints, policies, triggers,
enums), every migration applied on live since, and `lib/live-shape.json` (every column's type and NOT NULL, every check and enum, read from the live catalogue). The `livethird` suite dry-runs every rehearsal
from 20261221 on there, plus the third release's write probe and rollbacks; `concurrency/third.mjs` races the third release's functions on it (real Postgres in CI). After a release, move `LIVE_NEWEST` and
refresh `live-shape.json` (read only, schema only): run `lib/live-shape.sql` with `db query --read-only` and save its `shape` value as that file.

## What is stubbed (honestly)
`lib/base.mjs` documents it at the top. In short: the Supabase roles, `auth.uid()/role()` over `request.jwt.claims`, the base tables with the LIVE constraints recorded in
`scratchpad/live-checks-*.md` (amount > 0, char-length limits, the real `expense_category` labels, NOT NULL columns of `expense_allocation_links`, UNIQUE / CHECKs on claims and
line items, the settlement triggers via the repo's own migrations), RLS with the policies recorded in the live checks, and re-implementations of `guard_immutable_keys`,
`handle_updated_at` and the live status trigger (their live bodies are unknown; only md5 and behaviour are recorded). NOT modelled: policies on trips / trip_participants /
users, the other triggers on trips and trip_participants, realtime, PostgREST (request headers are set with `set_config('request.headers', ...)`), and anything that
needs real wall-clock time (deadlines are moved with UPDATEs).
