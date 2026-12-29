// Dry-run of supabase/rehearsal/20261222130000_dashboard_rpc_rehearsal.sql on pglite (W3-D): the rehearsal must end in "REHEARSAL PASS", stay under the dashboard's message size, and leave NOTHING behind.
// Starts from the shape the migration is applied on: the time zone migration applied (trips.time_zone), the planning / claims / to-do tables the function reads (small stubs with the live columns it
// uses), row security on trips (so "a private trip is not shown to a stranger" is really tested), and the live test-trip shape (the site admin as its only organiser, plus one participant).
// Run: node supabase/tests/pglite/run.mjs rehearsaldashboard
import fs from 'node:fs'
import path from 'node:path'
import { HOTFIX_AT } from '../lib/hotfixAt.mjs'
import { ROOT, M, U, bootstrapBase } from '../lib/base.mjs'
import { openDb } from '../lib/openDb.mjs'
import { buildLiveDb, rehearse, migrations, LIVE_NEWEST } from '../lib/liveDb.mjs'

const db = await openDb()
let pass = 0, fail = 0
const ok = (label, cond, extra) => { if (cond) { pass++ } else { fail++; console.log('FAIL', label, extra !== undefined ? JSON.stringify(extra) : '') } }
await bootstrapBase(db)
await db.exec(fs.readFileSync(M + '20261221110000_time_zones.sql', 'utf8'))
await db.exec(`
  CREATE TYPE trip_status AS ENUM ('gathering_interest','confirming_participants','booking_details','booked_awaiting_departure','trip_ongoing','trip_completed');
  ALTER TABLE trips ADD COLUMN status trip_status NOT NULL DEFAULT 'gathering_interest', ADD COLUMN capacity_limit integer, ADD COLUMN confirmation_deadline timestamptz, ADD COLUMN is_public boolean NOT NULL DEFAULT false;
  ALTER TABLE expenses ADD COLUMN claims_sent_at timestamptz, ADD COLUMN claims_closed_at timestamptz, ADD COLUMN claim_deadline timestamptz;
  CREATE TABLE planning_sections (id uuid primary key default gen_random_uuid(), trip_id uuid not null references trips(id) on delete cascade, section_type text not null default 'other', title text not null default 'section', status text not null default 'not_started', vote_deadline timestamptz, metadata jsonb default '{}'::jsonb);
  CREATE TABLE options (id uuid primary key default gen_random_uuid(), section_id uuid not null references planning_sections(id) on delete cascade, title text not null default 'opt', status text not null default 'available');
  CREATE TABLE selections (id uuid primary key default gen_random_uuid(), option_id uuid not null references options(id) on delete cascade, user_id uuid not null);
  CREATE TABLE option_votes (id uuid primary key default gen_random_uuid(), option_id uuid not null references options(id) on delete cascade, user_id uuid not null);
  CREATE TABLE question_passes (section_id uuid not null, user_id uuid not null, kind text not null default 'no_preference', created_at timestamptz not null default now());
  CREATE TABLE expense_claim_responses (expense_id uuid not null, user_id uuid not null, response text not null, responded_at timestamptz not null default now());
  CREATE TABLE trip_actions (id uuid primary key default gen_random_uuid(), trip_id uuid not null, title text not null default 'todo', created_by uuid, assigned_to uuid, completed_at timestamptz, deadline_kind text not null default 'fixed', due_date date);
  CREATE FUNCTION can_view_trip(p_trip_id uuid, p_user_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
    select exists (select 1 from trips t where t.id = p_trip_id and (t.is_public or t.created_by = p_user_id)) or exists (select 1 from trip_participants where trip_id = p_trip_id and user_id = p_user_id and active) $$;
  ALTER TABLE trips ENABLE ROW LEVEL SECURITY;
  CREATE POLICY "Users can view trips they participate in" ON trips FOR SELECT USING (can_view_trip(id, auth.uid()));
  GRANT ALL ON ALL TABLES IN SCHEMA public TO anon, authenticated, service_role;
  GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO anon, authenticated, service_role;
`)
const TT = 'be551bc4-a524-4b6a-a0c9-b74a7168ced4'
await db.query(`insert into trips(id,name,created_by,base_currency, location) values ($1,'TEST payment email - delete me',$2,'GBP', 'nowhere')`, [TT, U(1)])
await db.query(`insert into trip_participants(trip_id,user_id,role,active) values ($1,$2,'organizer',true),($1,$3,'participant',true)`, [TT, U(10), U(2)])
await db.query(`insert into notifications(trip_id,user_id,kind,dedupe_key) values ($1,$2,'action_due_7d','existing:1')`, [TT, U(1)])
const snap = async () => JSON.stringify([
  (await db.query(`select (select count(*) from expenses) e, (select count(*) from expense_splits) s, (select count(*) from activity_feed) a, (select count(*) from notifications) n, (select count(*) from trip_participants) tp`)).rows[0],
  (await db.query(`select count(*)::int n, md5(string_agg(proname||pg_get_function_identity_arguments(oid)||md5(prosrc), ',' order by proname, oid::text)) m from pg_proc where pronamespace='public'::regnamespace`)).rows[0],
  (await db.query(`select string_agg(table_name||'.'||column_name, ',' order by table_name, column_name) c from information_schema.columns where table_schema='public'`)).rows[0],
  (await db.query(`select string_agg(tgname, ',' order by tgname) t from pg_trigger where not tgisinternal`)).rows[0],
  (await db.query(`select string_agg(conname, ',' order by conname) c from pg_constraint where connamespace='public'::regnamespace`)).rows[0],
  (await db.query(`select string_agg(relname, ',' order by relname) t from pg_class where relnamespace='public'::regnamespace`)).rows[0],
  (await db.query(`select count(*)::int n from pg_policies`)).rows[0],
  (await db.query(`select to_regclass('pg_temp._rehearsal') is null as no_temp`)).rows[0],
])
const before = await snap()
const script = fs.readFileSync(path.join(ROOT, 'supabase/rehearsal/20261222130000_dashboard_rpc_rehearsal.sql'), 'utf8')
let msg = null
try { await db.exec(script) } catch (e) { msg = e.message }
try { await db.exec('ROLLBACK') } catch {}
console.log('MESSAGE LENGTH', msg?.length)
console.log(msg)
ok('ends in a REHEARSAL error', !!msg && msg.startsWith('REHEARSAL'))
ok('reports PASS', !!msg && msg.startsWith('REHEARSAL PASS'))
ok('message under ~6,200 chars', !!msg && msg.length < 6300, msg?.length)
ok('nothing left behind (rows, functions, columns, tables, triggers, constraints, policies)', before === await snap())

// ---- "needs you" (20261224090000): its rehearsal where the money lockdown has ALREADY been applied (the livethird suite runs it the other way round, the lockdown last)
{
  const { db: live, problems } = await buildLiveDb()
  ok('needs you: the live-shaped database builds', problems.length === 0, problems)
  const apply = async (f) => {
    await live.exec(`BEGIN; SET LOCAL money_lockdown.rehearsal = 'on';\n${HOTFIX_AT}${fs.readFileSync(path.join(ROOT, 'supabase/migrations', f), 'utf8')}\n;COMMIT;`)
    await live.exec('RESET ROLE; SET search_path = public, extensions')
  }
  for (const f of migrations().filter(f => f.slice(0, 14) > LIVE_NEWEST && f.slice(0, 14) < '20261224')) await apply(f)   // up to and including the lockdown
  const counts = async () => JSON.stringify((await live.query(`select (select count(*) from trips) t, (select count(*) from users) u, (select count(*) from expenses) e, (select count(*) from settlements) s,
    (select md5(prosrc) from pg_proc where proname = 'my_dashboard') m`)).rows[0])
  const start = await counts()
  const m = await rehearse(live, '20261224090000_needs_you_rehearsal.sql')
  ok('needs you, after the lockdown: REHEARSAL PASS', !!m && m.startsWith('REHEARSAL PASS'), m?.slice(0, 1500))
  ok('needs you: the message is under ~6,200 chars', !!m && m.length < 6300, m?.length)
  ok('needs you: nothing left behind', start === await counts())
  // A live database may hold a public trip that the rehearsal's people are not on: its card on the dashboard is shorter than a member's (no attention list).
  const open = (await live.query(`insert into trips (name, created_by, location, is_public, start_date, end_date) select 'Public walk', id, 'nowhere', true, current_date + 30, current_date + 33 from users limit 1 returning id`)).rows[0].id
  const withPublic = await rehearse(live, '20261224090000_needs_you_rehearsal.sql')
  ok('needs you: it passes with a public trip that nobody in the rehearsal is on', !!withPublic && withPublic.startsWith('REHEARSAL PASS'), withPublic?.slice(0, 1500))
  await live.query(`delete from trips where id = $1`, [open])
  await apply('20261224090000_needs_you.sql')
  const again = await rehearse(live, '20261224090000_needs_you_rehearsal.sql')
  ok('needs you: the rehearsal also passes once the migration is in', !!again && again.startsWith('REHEARSAL PASS'), again?.slice(0, 1500))
}

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
