// ======================================================================================================================================
// API SURFACE HARDENING (20261221090000): who may call which function, "member means active member", and the small integrity holes (package W1-B).
// Runs LAST (sorted after 98z_own_travel, before 99_end) on purpose: the migration changes grants and helper semantics for the whole schema, so every earlier part keeps testing the state it was written for.
// The stub database is first put into the LIVE shape the migration really meets (supabase/tests/lib/liveShape.mjs: the live policies and function bodies, dumped 2026-12-21),
// the pre-state is asserted (so the checks below bite), then the migration is applied twice, then BOTH directions are proved: the intended callers still work, and anon / strangers / removed people are refused.
// Finally the rollback file is applied (old behaviour is back) and the migration is applied again.
// ======================================================================================================================================
{
  const { LIVE_POLICIES, LIVE_FUNCTIONS } = await import('../../lib/liveShape.mjs')
  const MIGAPI = M + '20261221090000_api_surface_hardening.sql'
  const ROLLBACK = path.join(ROOT, 'supabase/rehearsal/20261221090000_api_surface_rollback.sql')
  const migSrc = fs.readFileSync(MIGAPI, 'utf8')
  const TA = '10000000-0000-0000-0000-00000000b0a1'   // the trip under test
  const TB = '10000000-0000-0000-0000-00000000b0a2'   // another trip (U4 organises it; U2 is not on it)
  const TP = '10000000-0000-0000-0000-00000000b0a3'   // a public trip nobody is on
  // no JWT, as the table owner: fixtures and "the SQL editor". (Every `as()` leaves the previous person's claims in the session, so these clear them first.)
  const exec0 = async sql => { await jwt(null); return db.exec(sql) }
  const dq = async (sql, params) => { await jwt(null); return db.query(sql, params) }
  const rows = async (u, sql, params) => (await as(u, sql, params)).rows
  const n = async (u, sql, params) => (await as(u, sql, params)).rows[0].n
  const owner = async (sql, params) => (await dq(sql, params)).rows
  const affected = r => r.affectedRows ?? r.rowCount
  // the number of rows a statement changed (an RLS-hidden row changes none and raises nothing), or 'ERR:<code>' when it raised
  const aff = async (u, sql, params) => { try { return affected(await as(u, sql, params)) } catch (e) { return 'ERR:' + e.code } }
  // CREATE OR REPLACE text of one function out of a repo migration (the repo copy of those is identical to live; checked in the review)
  const fnText = (file, name) => {
    const t = fs.readFileSync(M + file, 'utf8')
    const i = t.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`)
    if (i < 0) throw new Error(`${name} not found in ${file}`)
    const m = /\bAS\s+(\$\w*\$)/.exec(t.slice(i))
    const end = t.indexOf(m[1], i + m.index + m[0].length) + m[1].length
    return t.slice(i, end) + ';'
  }
  const hasX = async (role, sig) => (await owner(`select has_function_privilege($1, to_regprocedure($2), 'EXECUTE') x`, [role, sig]))[0].x
  const pubX = async sig => (await owner(`select exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where p.oid = to_regprocedure($1) and a.grantee = 0 and a.privilege_type = 'EXECUTE') x`, [sig]))[0].x

  // ---------------------------------------------------------------------------------------------------------------------------------
  // 0. the LIVE shape
  // ---------------------------------------------------------------------------------------------------------------------------------
  const MODELLED = ['expense_history', 'expenses', 'expense_splits', 'expense_line_items', 'expense_item_claims', 'expense_allocation_links', 'settlements', 'activity_feed', 'trip_participants', 'users']
  for (const t of MODELLED) for (const p of await owner(`select policyname from pg_policies where schemaname='public' and tablename=$1`, [t])) await exec0(`DROP POLICY "${p.policyname}" ON ${t}`)
  await exec0(`
    CREATE TYPE user_role AS ENUM ('admin','member');
    ALTER TABLE users ALTER COLUMN role DROP DEFAULT;
    DROP TRIGGER trigger_guard_user_role_change ON users;  -- a column named in a trigger cannot change type: put the live guard straight back
    ALTER TABLE users ALTER COLUMN role TYPE user_role USING role::user_role;
    CREATE TRIGGER trigger_guard_user_role_change BEFORE UPDATE OF role ON users FOR EACH ROW EXECUTE FUNCTION guard_user_role_change();
    ALTER TABLE users ALTER COLUMN role SET DEFAULT 'member';
    ALTER TABLE users ADD COLUMN IF NOT EXISTS email text, ADD COLUMN IF NOT EXISTS last_name text, ADD COLUMN IF NOT EXISTS avatar_data jsonb, ADD COLUMN IF NOT EXISTS avatar_url text;
    ALTER TABLE trips ADD COLUMN IF NOT EXISTS is_public boolean NOT NULL DEFAULT false, ADD COLUMN IF NOT EXISTS estimated_accommodation_cost numeric, ADD COLUMN IF NOT EXISTS accommodation_cost_currency text, ADD COLUMN IF NOT EXISTS location text;
    ALTER TABLE trip_participants ADD COLUMN IF NOT EXISTS waitlist_offer_expires_at timestamptz, ADD COLUMN IF NOT EXISTS created_at timestamptz DEFAULT now(), ADD COLUMN IF NOT EXISTS confirmed_at timestamptz;
    CREATE TYPE option_status AS ENUM ('proposed','booked','cancelled');
    CREATE TYPE invitation_status AS ENUM ('active','pending_verification','completed','expired','revoked');
    CREATE TABLE fx_rates (id uuid primary key default gen_random_uuid(), rate_date date not null, from_currency text not null, to_currency text not null, rate numeric not null, source text default 'frankfurter', fetched_at timestamptz default now(),
      unique (rate_date, from_currency, to_currency), constraint fx_rates_rate_positive check (rate > 0));
    CREATE TYPE section_type AS ENUM ('accommodation','transport','activity','other');
    CREATE TABLE planning_sections (id uuid primary key default gen_random_uuid(), trip_id uuid not null references trips(id) on delete cascade, section_type section_type not null default 'other', title text not null default 'section', metadata jsonb default '{}'::jsonb);
    CREATE TABLE options (id uuid primary key default gen_random_uuid(), section_id uuid not null references planning_sections(id) on delete cascade, title text not null default 'opt', status option_status not null default 'proposed', currency text, place_id uuid);
    CREATE TABLE option_votes (id uuid primary key default gen_random_uuid(), option_id uuid not null references options(id) on delete cascade, user_id uuid not null references users(id) on delete cascade, unique (option_id, user_id));
    CREATE TABLE ai_proposals (id uuid primary key default gen_random_uuid(), trip_id uuid not null references trips(id) on delete cascade, created_by uuid not null, status text not null default 'pending', actions jsonb not null default '[]'::jsonb);
    CREATE TABLE client_errors (id uuid primary key default gen_random_uuid(), created_at timestamptz not null default now(), message text not null, stack text, context text, url text, user_id uuid, user_agent text, app_version text);
    CREATE TABLE invitation_attempts (id uuid primary key default gen_random_uuid(), code_attempted text not null, ip_address inet, user_agent text, success boolean default false, created_at timestamptz default now());
    CREATE TABLE bookings (id uuid primary key default gen_random_uuid(), trip_id uuid not null references trips(id) on delete cascade, option_id uuid, title text not null, vendor text, confirmation_ref text, booked_by uuid not null, amount numeric(10,2), currency text, booking_date date,
      cancellation_deadline timestamptz, refundable boolean default false, status text not null default 'reserved', document_url text, expense_id uuid, timeline_event_id uuid, place_id uuid, notes text, created_at timestamptz default now(), updated_at timestamptz default now());
    CREATE TABLE IF NOT EXISTS settlement_carryovers (id uuid primary key default gen_random_uuid(), trip_id uuid not null, from_user_id uuid not null, to_user_id uuid not null, amount numeric not null, currency text not null, created_by uuid);
    CREATE TABLE trip_actions (id uuid primary key default gen_random_uuid(), trip_id uuid not null, completed_at timestamptz, completed_by uuid, assigned_to uuid);
    CREATE TABLE trip_action_completions (action_id uuid, user_id uuid, trip_id uuid, completed_at timestamptz default now(), unique (action_id, user_id));
    CREATE TABLE IF NOT EXISTS client_direct_writes (at timestamptz not null default now(), tbl text not null, op text not null, build text, user_id uuid);
    CREATE TABLE invitations (id uuid primary key default gen_random_uuid(), code text not null unique default '', created_by uuid, trip_id uuid references trips(id) on delete cascade, used_by uuid, used_at timestamptz, expires_at timestamptz default (now() + interval '7 days'),
      status invitation_status not null default 'active', max_uses int, current_uses int not null default 0, created_at timestamptz default now());
    ALTER TABLE trip_participants ADD CONSTRAINT trip_participants_trip_id_fkey FOREIGN KEY (trip_id) REFERENCES trips(id) ON DELETE CASCADE NOT VALID;
    ALTER TABLE trip_participants ADD CONSTRAINT trip_participants_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE NOT VALID;
    CREATE SCHEMA IF NOT EXISTS cron;
    CREATE TABLE cron.job (jobname text primary key, schedule text not null, command text not null);
    CREATE FUNCTION cron.schedule(job_name text, schedule text, command text) RETURNS bigint LANGUAGE sql AS $$ insert into cron.job values (job_name, schedule, command) on conflict (jobname) do update set schedule = excluded.schedule, command = excluded.command returning 1::bigint $$;
    CREATE FUNCTION cron.unschedule(job_name text) RETURNS boolean LANGUAGE sql AS $$ delete from cron.job where jobname = job_name returning true $$;
    CREATE TABLE auth.users (id uuid primary key, aud text, role text, email text, raw_user_meta_data jsonb default '{}'::jsonb);
    GRANT INSERT, SELECT ON auth.users TO authenticated;
    GRANT ALL ON ALL TABLES IN SCHEMA public TO anon, authenticated, service_role;
  `)
  // pgcrypto is not loaded in the in-memory database: a stand-in for gen_random_bytes with the same shape (the migration only needs the name to resolve)
  if (!(await owner(`select 1 from pg_proc where proname='gen_random_bytes'`)).length) {
    await exec0(`CREATE FUNCTION public.gen_random_bytes(n int) RETURNS bytea LANGUAGE sql VOLATILE AS $$ select decode(string_agg(lpad(to_hex(floor(random() * 256)::int), 2, '0'), ''), 'hex') from generate_series(1, n) $$`)
  }
  for (const t of ['fx_rates', 'planning_sections', 'options', 'option_votes', 'ai_proposals', 'users', 'trip_participants']) await exec0(`ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY`)
  // the live functions, in their live (pre-migration) form
  // (installed in an order that lets each body compile: SQL-language bodies are checked when created)
  for (const name of ['is_admin', 'is_trip_participant', 'is_trip_organizer', 'can_view_trip', 'shares_trip_with', 'assign_user_to_trip', 'mark_invitation_used', 'generate_invitation_code', 'create_invitation', 'guard_participant_role_change', 'handle_new_user', 'consume_rate_limit', 'get_recent_failed_attempts',
    'question_pass_trip_id', '_trip_frozen_for_write', '_expense_frozen_for_write', 'guard_immutable_keys', 'guard_settlement_party_update', 'log_client_error', 'receipt_claim_act', 'get_invitation_preview', 'guard_participant_removal', 'mark_booked']) await exec0(LIVE_FUNCTIONS[name])
  // functions with no behaviour under test here: present with the live signature so the grant lists can be checked
  await exec0(`
    CREATE FUNCTION public.check_conditions_met(p_trip_id uuid, p_user_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$ select true $$;
    CREATE FUNCTION public.get_confirmed_count(p_trip_id uuid) RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$ select 1 $$;
    CREATE FUNCTION public.get_confirmation_summary(p_trip_id uuid) RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$ select 1 $$;
    CREATE FUNCTION public.cleanup_expired_invitations() RETURNS integer LANGUAGE sql SECURITY DEFINER SET search_path TO 'public' AS $$ select 0 $$;
    CREATE FUNCTION public.update_invitation_on_confirm(p_user_id uuid) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path TO 'public' AS $$ select 1 $$;
    CREATE FUNCTION public.enforce_capacity_limit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$;
    CREATE FUNCTION public.notify_conditional_users() RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public', 'pg_temp' AS $$ BEGIN PERFORM check_conditions_met(NEW.trip_id, NEW.user_id); RETURN NEW; END $$;
    CREATE TRIGGER trigger_notify_conditional_users AFTER INSERT OR UPDATE OF confirmation_status ON trip_participants FOR EACH ROW EXECUTE FUNCTION notify_conditional_users();
    CREATE TRIGGER trigger_enforce_capacity BEFORE INSERT OR UPDATE OF confirmation_status ON trip_participants FOR EACH ROW EXECUTE FUNCTION enforce_capacity_limit();
  `)
  // functions the repo has (identical to live)
  for (const [file, name] of [['20260718134347_invitation_rpc_rate_limiting.sql', 'invitation_code_locked_out'], ['20260718134347_invitation_rpc_rate_limiting.sql', 'log_invitation_probe'], ['20260718134347_invitation_rpc_rate_limiting.sql', 'validate_invitation_code'],
    ['20260718134313_invitation_attempts_hardening.sql', 'log_invitation_attempt'], ['20261116130000_guard_participant_removal.sql', 'trip_participant_balance_minor'], ['20261118090000_decide_and_book.sql', 'assert_can_manage_trip']]) await exec0(fnText(file, name))
  await exec0(`
    DROP TRIGGER IF EXISTS trigger_guard_immutable_keys ON trip_participants;
    CREATE TRIGGER trigger_guard_immutable_keys BEFORE UPDATE ON trip_participants FOR EACH ROW EXECUTE FUNCTION guard_immutable_keys();
    DROP TRIGGER IF EXISTS trigger_guard_immutable_keys ON settlements;
    CREATE TRIGGER trigger_guard_immutable_keys BEFORE UPDATE ON settlements FOR EACH ROW EXECUTE FUNCTION guard_immutable_keys();
    CREATE TRIGGER guard_participant_removal BEFORE UPDATE OF active ON trip_participants FOR EACH ROW EXECUTE FUNCTION guard_participant_removal();
    CREATE TRIGGER trigger_guard_participant_role_change BEFORE UPDATE OF role ON trip_participants FOR EACH ROW EXECUTE FUNCTION guard_participant_role_change();
    CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION handle_new_user();
    ALTER TABLE invitations ALTER COLUMN code SET DEFAULT generate_invitation_code();
  `)
  // the live policies of the modelled tables, verbatim
  const tableOf = new Set((await owner(`select table_name from information_schema.tables where table_schema='public'`)).map(r => r.table_name))
  for (const p of LIVE_POLICIES) {
    if (!tableOf.has(p.table)) continue
    const roles = p.roles.join(', ')
    await exec0(`CREATE POLICY "${p.name}" ON public.${p.table} AS PERMISSIVE FOR ${p.cmd} TO ${roles}${p.qual ? ` USING (${p.qual})` : ''}${p.check ? ` WITH CHECK (${p.check})` : ''}`)
  }
  for (const t of ['expenses', 'expense_splits', 'expense_line_items', 'expense_item_claims', 'expense_allocation_links', 'settlements', 'activity_feed', 'fx_rates', 'option_votes', 'ai_proposals']) await exec0(`ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY`)
  // supabase default ACLs for the objects created above (every new function is open to the three API roles until a migration closes it)
  await exec0(`GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO anon, authenticated, service_role`)

  // ---------------------------------------------------------------------------------------------------------------------------------
  // fixtures
  // ---------------------------------------------------------------------------------------------------------------------------------
  for (const i of [201, 202]) await dq(`insert into users(id,role,full_name) values ($1,'member',$2)`, [U(i), 'API ' + i])
  await dq(`insert into trips(id,name,created_by,base_currency, location) values ($1,'API A',$3,'GBP', 'nowhere'),($2,'API B',$3,'GBP', 'nowhere')`, [TA, TB, U(11)])
  await dq(`insert into trips(id,name,created_by,base_currency,is_public, location) values ($1,'API public',$2,'GBP',true, 'nowhere')`, [TP, U(11)])
  await dq(`insert into trip_participants(trip_id,user_id,role,active,confirmation_status) values
    ($1,$2,'organizer',true,'confirmed'),($1,$3,'participant',true,'confirmed'),($1,$4,'participant',true,'declined'),($1,$5,'participant',true,'pending'),($1,$6,'participant',true,'confirmed'),($1,$7,'participant',true,'confirmed'),
    ($8,$5,'organizer',true,'confirmed')`, [TA, U(1), U(2), U(3), U(4), U(201), U(202), TB])
  const E1 = (await dq(`insert into expenses(trip_id,paid_by,amount,currency,description,status,ai_parsed) values ($1,$2,30,'GBP','API dinner','confirmed',false) returning id`, [TA, U(2)])).rows[0].id
  for (const u of [2, 3, 4]) await dq(`insert into expense_splits(expense_id,user_id,amount) values ($1,$2,10)`, [E1, U(u)])
  const SEC_A = (await dq(`insert into planning_sections(trip_id) values ($1) returning id`, [TA])).rows[0].id
  const SEC_B = (await dq(`insert into planning_sections(trip_id) values ($1) returning id`, [TB])).rows[0].id
  const OPT_A = (await dq(`insert into options(section_id,title) values ($1,'a') returning id`, [SEC_A])).rows[0].id
  const OPT_A2 = (await dq(`insert into options(section_id,title) values ($1,'a2') returning id`, [SEC_A])).rows[0].id
  const OPT_B = (await dq(`insert into options(section_id,title) values ($1,'b') returning id`, [SEC_B])).rows[0].id
  const PROP = (await dq(`insert into ai_proposals(trip_id,created_by) values ($1,$2) returning id`, [TA, U(2)])).rows[0].id

  // ---------------------------------------------------------------------------------------------------------------------------------
  // 1. BEFORE: the stub really is the live state (so every "refused" below is a change, not an accident)
  // ---------------------------------------------------------------------------------------------------------------------------------
  const SIGS = { assign: 'public.assign_user_to_trip(uuid,uuid)', mark: 'public.mark_invitation_used(uuid,uuid)', summary: 'public.get_confirmation_summary(uuid)', probe: 'public.log_invitation_probe(text,boolean,text)', gen: 'public.generate_invitation_code()', isp: 'public.is_trip_participant(uuid,uuid)' }
  ok('BEFORE: anon can execute assign_user_to_trip, get_confirmation_summary, log_invitation_probe, generate_invitation_code, is_trip_participant', (await Promise.all(Object.values(SIGS).map(s => hasX('anon', s)))).every(Boolean))
  eq('BEFORE: a person removed from the trip (active=false) still reads its expenses', await (async () => { await owner(`update trip_participants set active=false where trip_id=$1 and user_id=$2`, [TA, U(201)]); return n(201, `select count(*)::int n from expenses where trip_id=$1`, [TA]) })(), 1)
  eq('BEFORE: ... and can put themselves back', await (async () => { const r = await as(201, `update trip_participants set active=true where trip_id=$1 and user_id=$2`, [TA, U(201)]); return affected(r) })(), 1)
  eq('BEFORE: a client can insert an fx rate', (await call(2, `insert into fx_rates(rate_date,from_currency,to_currency,rate) values ('2026-12-01','USD','GBP',9999)`)).e === undefined, true)
  await owner(`delete from fx_rates`)
  eq('BEFORE: an activity row with no actor is accepted', (await call(2, `insert into activity_feed(trip_id,actor,verb) values ($1,null,'x')`, [TA])).e === undefined, true)
  await owner(`delete from activity_feed`)
  eq('BEFORE: anon can mark an invitation used for any user id', await (async () => {
    const inv = (await dq(`insert into invitations(code,trip_id,created_by) values ('PRE0','${TA}',$1) returning id`, [U(10)])).rows[0].id
    const r = await call('anon', `select mark_invitation_used($1,$2) j`, [inv, U(23)])
    await owner(`delete from invitations where id=$1`, [inv])
    return r.r?.j
  })(), true)


  // ---------------------------------------------------------------------------------------------------------------------------------
  // 1b. before applying: the bodies are the live ones (md5), the read-only pre-flight runs, and the rollback-only rehearsal passes its dry run and leaves nothing behind
  // ---------------------------------------------------------------------------------------------------------------------------------
  const md5Live = JSON.parse(fs.readFileSync(path.join(ROOT, 'supabase/rehearsal/api_surface_live_md5.json'), 'utf8'))
  eq('BEFORE: the 18 functions are byte for byte the live bodies (md5 of prosrc)', await owner(`select proname from pg_proc where pronamespace='public'::regnamespace and proname = any ($1::text[]) and md5(prosrc) <> ($2::jsonb ->> proname) order by 1`, [Object.keys(md5Live), JSON.stringify(md5Live)]), [])
  const TT = 'be551bc4-a524-4b6a-a0c9-b74a7168ced4'
  // the live shape of the private test trip: the site admin is its only organiser, plus one plain participant (an earlier part may have made the trip already)
  await dq(`insert into trips(id,name,created_by,base_currency,start_date,end_date,location) values ($1,'TEST payment email - delete me',$2,'GBP','2026-01-01','2026-01-02','nowhere') on conflict (id) do update set created_by=excluded.created_by, base_currency='GBP', start_date=excluded.start_date, end_date=excluded.end_date, location=excluded.location, settlement_snapshot=null`, [TT, U(10)])
  await dq(`delete from trip_participants where trip_id=$1`, [TT])
  await dq(`insert into trip_participants(trip_id,user_id,role,active) values ($1,$2,'organizer',true),($1,$3,'participant',true)`, [TT, U(10), U(2)])
  {
    const pf = fs.readFileSync(path.join(ROOT, 'supabase/rehearsal/20261221090000_api_surface_preflight.sql'), 'utf8')
    const res = await owner(pf)
    const failing = res.filter(r => !r.ok)
    ok('pre-flight: runs and returns every check', res.length >= 14, res.length)
    eq('pre-flight on the stub: the only failing check is the unlisted-function one, and only for the suite\'s own scratch helpers', failing.map(r => [r.check_name.startsWith('functions in public that the migration does not list'), (r.detail ?? '').split(',').every(x => /^(p1_|gen_random_bytes)/.test(x))]), [[true, true]])
    eq('pre-flight: the 18 bodies are exactly the live ones', res.find(r => r.check_name.startsWith('the 17 functions the migration replaces')).ok, true)
  }
  const fullSnap = async () => JSON.stringify([
    await owner(`select proname, pg_get_function_identity_arguments(oid) a, md5(prosrc) m, proacl::text acl, proconfig::text c from pg_proc where pronamespace='public'::regnamespace order by proname, a`),
    await owner(`select tablename, policyname, cmd, roles::text, qual, with_check from pg_policies where schemaname='public' order by tablename, policyname`),
    await owner(`select tgrelid::regclass::text t, tgname, tgenabled from pg_trigger where not tgisinternal order by 1, 2`),
    await owner(`select conrelid::regclass::text t, conname, pg_get_constraintdef(oid) d from pg_constraint where connamespace='public'::regnamespace order by 1, 2`),
    await owner(`select table_name||'.'||column_name c from information_schema.columns where table_schema in ('public','auth') order by 1`),
    await owner(`select indexname from pg_indexes where schemaname='public' order by 1`),
    await owner(`select * from cron.job order by 1`),
    await owner(`select table_schema||'.'||privilege_type||'.'||grantee||'.'||table_name g from information_schema.role_table_grants where table_name = 'fx_rates' and grantee in ('anon','authenticated') order by 1`),
    (await owner(`select (select count(*) from users) u, (select count(*) from trips) t, (select count(*) from trip_participants) tp, (select count(*) from expenses) e, (select count(*) from expense_splits) s, (select count(*) from activity_feed) a, (select count(*) from invitations) i,
        (select count(*) from planning_sections) ps, (select count(*) from options) o, (select count(*) from option_votes) ov, (select count(*) from notifications) n, (select count(*) from auth.users) au, (select count(*) from bookings) b, (select count(*) from client_errors) ce,
        (select count(*) from fx_rates) fx, (select count(*) from expense_line_items) li, (select count(*) from expense_item_claims) cl`))[0],
  ])
  {
    const reh = fs.readFileSync(path.join(ROOT, 'supabase/rehearsal/20261221090000_api_surface_rehearsal.sql'), 'utf8')
    ok('the rehearsal file embeds the migration verbatim and the grant lists come from it', reh.includes(migSrc.trimEnd()) && reh.includes("('assign_user_to_trip', false, true, true)"))
    const before = await fullSnap()
    let msg = null
    await exec0(`SET api_surface.expect_all = 'off'`)   // this stub has fewer functions than the live database
    try { await jwt(null); await db.exec(reh) } catch (e) { msg = e.message }
    try { await db.exec('ROLLBACK') } catch { /* already rolled back */ }
    await exec0(`RESET api_surface.expect_all`)
    if (!msg?.startsWith('REHEARSAL PASS') || process.env.API_REH_VERBOSE) console.log('REHEARSAL DRY RUN:', msg)
    ok('rehearsal dry run: ends in a REHEARSAL error and reports PASS', !!msg && msg.startsWith('REHEARSAL PASS'), msg?.slice(0, 300))
    ok('rehearsal dry run: the report fits in the SQL editor\'s message (under 6,300 characters)', !!msg && msg.length < 6300, msg?.length)
    const after = await fullSnap()
    ok('rehearsal dry run: nothing left behind (functions, grants, policies, triggers, constraints, columns, indexes, cron, row counts)', before === after, before === after ? '' : 'differs')
    eq('rehearsal dry run: no test trip data left (auth users, profiles)', (await owner(`select (select count(*)::int from auth.users) a, (select count(*)::int from users where email like 'rehearsal-%') u`))[0], { a: 0, u: 0 })
  }
  const preApplyAnon = (await owner(`select count(*)::int n from pg_proc p where p.pronamespace='public'::regnamespace and p.prokind='f' and has_function_privilege('anon', p.oid, 'EXECUTE')`))[0].n

  // ---------------------------------------------------------------------------------------------------------------------------------
  // 2. apply (twice: the second run must change nothing)
  // ---------------------------------------------------------------------------------------------------------------------------------
  await owner(`update trip_participants set active=false where trip_id=$1 and user_id=$2`, [TA, U(201)])   // U201 is "removed" from here on; the declined U3 stays active
  let lastSnap = null
  const snapshot = async () => (lastSnap = [
    // (a trigger function's service_role grant is left as it was by the migration, and the stub's default privileges differ from live there, so it is left out of the comparison)
    await owner(`select proname, pg_get_function_identity_arguments(oid) a, md5(prosrc) m, case when prorettype = 'trigger'::regtype then replace(replace(proacl::text, ',service_role=X/postgres', ''), 'service_role=X/postgres,', '') else proacl::text end acl from pg_proc where pronamespace='public'::regnamespace order by proname, a`),
    await owner(`select tablename, policyname, cmd, roles::text, qual, with_check from pg_policies where schemaname='public' order by tablename, policyname`),
    await owner(`select tgrelid::regclass::text t, tgname from pg_trigger where not tgisinternal order by 1, 2`),
    await owner(`select conrelid::regclass::text t, conname from pg_constraint where connamespace='public'::regnamespace order by 1, 2`),
    await owner(`select * from cron.job order by 1`),
  ], JSON.stringify(lastSnap))
  try { await db.exec(migSrc); pass++ } catch (e) { fail++; console.log('FAIL api-surface migration does not apply:', e.message, e.position) }
  const afterFirst = await snapshot()
  const afterFirstParts = lastSnap
  try { await db.exec(migSrc); pass++ } catch (e) { fail++; console.log('FAIL api-surface migration does not re-apply:', e.message, e.position) }
  eq('re-applying changes nothing (function bodies, grants, policies, triggers, constraints, cron)', (await snapshot()) === afterFirst, true)

  // ---------------------------------------------------------------------------------------------------------------------------------
  // 3. grants: every function, on purpose
  // ---------------------------------------------------------------------------------------------------------------------------------
  const listOf = name => { const m = new RegExp(`v_${name} text\\[\\] := ARRAY\\[([\\s\\S]*?)\\n  \\];`).exec(migSrc); return [...m[1].matchAll(/'([^']+)'/g)].map(x => x[1]) }
  const L = { anon: listOf('anon'), auth: listOf('auth'), svc: listOf('svc'), trig: listOf('trig') }
  const rpcs = JSON.parse(fs.readFileSync(path.join(ROOT, 'supabase/tests/lib/client-rpcs.json'), 'utf8'))
  eq('the anon list is exactly the four pre-sign-in functions', [...L.anon].sort(), ['get_invitation_preview', 'log_client_error', 'log_invitation_attempt', 'validate_invitation_code'])
  eq('no function name is on two lists', [...L.anon, ...L.auth, ...L.svc, ...L.trig].length, new Set([...L.anon, ...L.auth, ...L.svc, ...L.trig]).size)
  {
    const { pathToFileURL } = await import('node:url')
    const { build } = await import(pathToFileURL(path.join(ROOT, 'scripts/list-client-rpcs.mjs')).href)
    ok('supabase/tests/lib/client-rpcs.json is what scripts/list-client-rpcs.mjs finds in the code today (run it with --write after adding an RPC call)', JSON.stringify(build(), null, 2) + '\n' === fs.readFileSync(path.join(ROOT, 'supabase/tests/lib/client-rpcs.json'), 'utf8'))
  }
  // a name on none of the migration's lists is fine only if a later migration made it and granted it itself: it exists in the database and has the grant it needs (nothing else can be checked here)
  const existsFn = async (name, role) => (await owner(`select bool_and(has_function_privilege($2, p.oid, 'EXECUTE')) x, count(*)::int n from pg_proc p where p.pronamespace='public'::regnamespace and p.proname=$1`, [name, role]))[0]
  // (names that a LATER wave-1 migration creates do not exist yet when this part runs, because this part runs first, in live order; 98zzz6_combined_grants.mjs checks them once all five are applied)
  const LATER_WAVE1 = ['calendar_link_create', 'calendar_link_revoke', 'calendar_links_list', 'calendar_feed', 'save_expense', 'set_my_time_zone', 'ai_budget_reserve', 'ai_budget_settle', 'ai_budget_expire_stale', 'apply_fx_rate', 'trip_ledger_minor', 'my_dashboard',
    // W2-E (20261222090000_atomic_creates.sql): created after all of wave 1; 98zzz5_1_atomic_creates.mjs tests them and 98zzz6_combined_grants.mjs checks their grants
    'redeem_invitation', 'create_trip_v2', 'save_booking', 'save_question', 'put_on_plan',
    // W3-B (20261222120000_plan_apply.sql)
    'claim_proposal_action', 'release_proposal_action', 'record_proposal_created',
    // W4-A (20261222140000_people_waitlist_invites.sql)
    'add_trip_participant', 'create_trip_invitation', 'join_trip_via_link', 'lapse_expired_waitlist_offers', 'list_addable_people', 'list_trip_invitations', 'offer_waitlist_place', 'revoke_invitation', 'set_participant_role', 'withdraw_waitlist_offer',
    // W5-B (20261222180000_money_ux.sql)
    'record_payment', 'delete_recorded_payment', 'restore_expense',
    // T7 (20261223150000_money_rpcs.sql): 98zzz7_7_money_lockdown.mjs
    'create_itemised_expense', 'ensure_claim_link', '_expense_may_change_payer', 'convert_to_plain_expense', 'delete_expense', 'set_payment_status', 'dispute_payment', 'add_settlement_carryover',
    // W2-F (20261222100000_admin_health.sql)
    'admin_health',
    // T3 (20261223110000_trip_lifecycle.sql)
    'set_trip_archived', 'set_trip_hidden', 'trip_leave_check', 'leave_trip', 'trip_delete_check', 'delete_trip', 'set_user_test_flag', 'my_past_trips',
    // T4 (20261223120000_data_rights.sql)
    'account_deletion_check', 'delete_account', 'begin_account_deletion', 'note_account_deletion',
    // T5 (20261223130000_payment_handles.sql)
    'set_payment_handles']
  const missingSrc = []
  for (const r of rpcs.src) if (![...L.anon, ...L.auth, ...LATER_WAVE1].includes(r)) { const f = await existsFn(r, 'authenticated'); if ((!f.n && !FOURTH_NEW.has(r)) || (f.n && !f.x)) missingSrc.push(r) }
  eq('every RPC the web app calls is granted to signed-in people (list from scripts/list-client-rpcs.mjs)', missingSrc, [])
  const EDGE_CALLER_SIGN_IN = ['consume_rate_limit', 'is_trip_participant', 'is_trip_organizer', 'is_admin', 'send_receipt_to_table']
  eq('every RPC an edge function calls with the person\'s own sign-in is granted to signed-in people', EDGE_CALLER_SIGN_IN.filter(r => !L.auth.includes(r) || !rpcs.functions.includes(r)), [])
  const missingEdge = []
  for (const r of rpcs.functions) if (![...L.anon, ...L.auth, ...L.svc, ...LATER_WAVE1].includes(r)) { const f = await existsFn(r, 'service_role'); if ((!f.n && !FOURTH_NEW.has(r)) || (f.n && !f.x)) missingEdge.push(r) }
  eq('every other RPC an edge function calls is at least granted to the service role', missingEdge, [])
  const live = await owner(`select p.proname, p.oid::regprocedure::text sig, has_function_privilege('anon', p.oid, 'EXECUTE') a, has_function_privilege('authenticated', p.oid, 'EXECUTE') u, has_function_privilege('service_role', p.oid, 'EXECUTE') s,
      exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x where x.grantee = 0) pub from pg_proc p where p.pronamespace='public'::regnamespace and p.prokind='f'
      and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype='e')`)
  const bad = []
  for (const f of live) {
    const want = L.anon.includes(f.proname) ? { a: true, u: true, s: true } : L.auth.includes(f.proname) ? { a: false, u: true, s: true } : L.svc.includes(f.proname) ? { a: false, u: false, s: true } : L.trig.includes(f.proname) ? { a: false, u: false } : null
    // p1_* are scratch helpers of the phase-1 suite, gen_random_bytes is the stand-in above: neither is a live function
    if (!want) { if (f.a || f.pub) bad.push(['unlisted but open to anon / PUBLIC', f.sig]); continue }   // made by a later migration: its own grants, but never open to the public
    if (f.pub) bad.push(['PUBLIC still has EXECUTE', f.sig])
    if (f.a !== want.a || f.u !== want.u || (want.s !== undefined && f.s !== want.s)) bad.push(['grants', f.sig, f.a, f.u, f.s])
  }
  eq('every listed function has exactly the intended grants, PUBLIC holds none, and a function on no list is never open to anon', bad, [])
  eq('anon can execute exactly four functions', live.filter(f => f.a).map(f => f.proname).sort(), ['get_invitation_preview', 'log_client_error', 'log_invitation_attempt', 'validate_invitation_code'])
  // every function a policy or an invoker trigger calls must stay executable by signed-in people (they run as the person)
  {
    const fnNames = live.map(f => f.proname)
    const pol = await owner(`select tablename||'.'||policyname p, coalesce(qual,'')||' '||coalesce(with_check,'') t from pg_policies where schemaname='public'`)
    const used = new Map()
    for (const p of pol) for (const fnm of fnNames) if (new RegExp(`\\b${fnm}\\s*\\(`).test(p.t)) used.set(fnm, [...(used.get(fnm) ?? []), p.p])
    const invokerTrig = await owner(`select p.proname, p.prosrc from pg_proc p where p.pronamespace='public'::regnamespace and p.prorettype = 'trigger'::regtype and not p.prosecdef`)
    for (const t of invokerTrig) for (const fnm of fnNames) if (fnm !== t.proname && new RegExp(`\\b${fnm}\\s*\\(`).test(t.prosrc)) used.set(fnm, [...(used.get(fnm) ?? []), 'trigger ' + t.proname])
    const cut = [...used.keys()].filter(fnm => !L.anon.includes(fnm) && !L.auth.includes(fnm))
    eq('no function that a policy or an invoker trigger calls was cut off from signed-in people', cut, [])
    ok('the check above saw the policy helpers', ['is_trip_participant', 'is_trip_organizer', 'can_view_trip', 'is_admin', 'shares_trip_with'].every(x => used.has(x)), [...used.keys()])
  }
  // column defaults that call a revoked function: only invitations.code, which is only ever filled by create_invitation (a definer function)
  eq('the one default that calls a closed function is invitations.code (filled by create_invitation, which runs as its owner)', (await owner(`select table_name||'.'||column_name c from information_schema.columns where table_schema='public' and column_default like '%generate_invitation_code%'`)).map(r => r.c), ['invitations.code'])
  eq('purge-logs is scheduled once, daily at 03:00 UTC', await owner(`select jobname, schedule, command from cron.job`), [{ jobname: 'purge-logs', schedule: '0 3 * * *', command: 'SELECT public.purge_old_logs();' }])


  {
    await exec0(`SET api_surface.expect_all = 'off'`)
    const chk = await owner(fs.readFileSync(path.join(ROOT, 'supabase/checks/api_surface.sql'), 'utf8'))
    await exec0(`RESET api_surface.expect_all`)
    ok('supabase/checks/api_surface.sql: runs and returns every check', chk.length >= 14, chk.length)
    eq('supabase/checks/api_surface.sql: every check passes (with expect_all off, for this partial database)', chk.filter(r => !r.ok).map(r => [r.check_name, r.detail]), [])
  }

  // ---------------------------------------------------------------------------------------------------------------------------------
  // 4. anon: the four pre-sign-in functions work, everything else is refused
  // ---------------------------------------------------------------------------------------------------------------------------------
  {
    const inv = (await dq(`insert into invitations(code,trip_id,created_by) values ('API0VALIDCODE0000001','${TA}',$1) returning id`, [U(10)])).rows[0].id
    eq('anon: validate_invitation_code works', (await call('anon', `select to_jsonb(v) j from validate_invitation_code('api0validcode0000001') v`)).r?.j?.is_valid, true)
    eq('anon: get_invitation_preview works (confirmed count counts only active people: the organiser, one member and U202; the removed U201 is left out)', (await call('anon', `select to_jsonb(v) j from get_invitation_preview('API0VALIDCODE0000001') v`)).r?.j?.confirmed_count, 3)
    eq('anon: log_invitation_attempt works', (await call('anon', `select log_invitation_attempt('SOMETHING', false, 'ua') j`)).r?.j, true)
    eq('anon: log_client_error works', (await call('anon', `select log_client_error('boom') j`)).e === undefined, true)
    for (const [label, sql, params] of [
      ['assign_user_to_trip', `select assign_user_to_trip($1,$2)`, [inv, U(23)]], ['mark_invitation_used', `select mark_invitation_used($1,$2)`, [inv, U(23)]],
      ['log_invitation_probe (locks a known code out)', `select log_invitation_probe('API0VALIDCODE0000001', false, 'x')`, []], ['invitation_code_locked_out', `select invitation_code_locked_out('X')`, []],
      ['get_confirmation_summary', `select get_confirmation_summary($1)`, [TA]], ['get_confirmed_count', `select get_confirmed_count($1)`, [TA]], ['cleanup_expired_invitations', `select cleanup_expired_invitations()`, []],
      ['update_invitation_on_confirm', `select update_invitation_on_confirm($1)`, [U(2)]], ['generate_invitation_code', `select generate_invitation_code()`, []], ['is_admin', `select is_admin($1)`, [U(10)]],
      ['is_trip_participant', `select is_trip_participant($1,$2)`, [TA, U(2)]], ['can_view_trip', `select can_view_trip($1,$2)`, [TP, U(2)]], ['consume_rate_limit', `select consume_rate_limit('parse_receipt', 20, 20)`, []],
      ['create_invitation', `select * from create_invitation($1, null)`, [TA]], ['mark_booked', `select mark_booked($1, null)`, [OPT_A]], ['get_recent_failed_attempts', `select * from get_recent_failed_attempts(24)`, []],
      ['guard_immutable_keys (a trigger function)', `select guard_immutable_keys()`, []], ['handle_new_user (a trigger function)', `select handle_new_user()`, []],
    ]) await fails('anon refused: ' + label, 'anon', sql, params, { code: '42501', msg: 'permission denied' })
    await owner(`delete from invitations where id=$1`, [inv])
  }
  eq('anon: nothing readable through the tables (no policy applies, the helper functions are closed)', await (async () => { const r = await call('anon', `select count(*)::int n from expenses`); return !!r.e || r.r.n === 0 })(), true)

  // ---------------------------------------------------------------------------------------------------------------------------------
  // 5. "member" means active member
  // ---------------------------------------------------------------------------------------------------------------------------------
  const isp = (t, u) => owner(`select is_trip_participant($1,$2) p, is_trip_organizer($1,$2) o, can_view_trip($1,$2) v`, [t, U(u)]).then(r => r[0])
  eq('active organiser', await isp(TA, 1), { p: true, o: true, v: true })
  eq('active member', await isp(TA, 2), { p: true, o: false, v: true })
  eq('a person who declined stays active (still a member, keeps the money pages)', await isp(TA, 3), { p: true, o: false, v: true })
  eq('a removed person (active=false) is not a member', await isp(TA, 201), { p: false, o: false, v: false })
  eq('a stranger is not a member', await isp(TA, 9), { p: false, o: false, v: false })
  eq('the trip creator can still view (not a member)', await isp(TA, 11), { p: false, o: false, v: true })
  eq('a site admin can still view', await isp(TA, 10), { p: false, o: false, v: true })
  eq('anyone signed in can view a public trip', (await isp(TP, 9)).v, true)
  await owner(`update trip_participants set active=false where trip_id=$1 and user_id=$2`, [TA, U(1)])
  eq('a removed organiser is no longer an organiser', (await isp(TA, 1)).o, false)
  await owner(`update trip_participants set active=true where trip_id=$1 and user_id=$2`, [TA, U(1)])
  // visibility of other people's profiles (users policy -> shares_trip_with)
  const seen = async u => (await rows(u, `select id::text i from users where id = any ($1::uuid[]) order by id::text collate "C"`, [[U(2), U(3), U(201), U(9)]])).map(r => r.i)
  eq('a member sees the people they share a trip with, INCLUDING someone removed since (their name stays in the money history), not strangers', await seen(2), [U(2), U(3), U(201)].sort())
  eq('a removed person sees only themselves', await seen(201), [U(201)])
  eq('a stranger (shares no trip) does not see the removed person either', (await seen(9)).includes(U(201)), false)
  // money reads and writes
  eq('a member reads the trip\'s expenses', await n(2, `select count(*)::int n from expenses where trip_id=$1`, [TA]), 1)
  eq('a person who declined (still active) reads the trip\'s expenses and splits', [await n(3, `select count(*)::int n from expenses where trip_id=$1`, [TA]), await n(3, `select count(*)::int n from expense_splits where expense_id=$1`, [E1])], [1, 3])
  eq('a removed person reads no expense, no split, no settlement of the trip', [await n(201, `select count(*)::int n from expenses where trip_id=$1`, [TA]), await n(201, `select count(*)::int n from expense_splits where expense_id=$1`, [E1]), await n(201, `select count(*)::int n from settlements where trip_id=$1`, [TA])], [0, 0, 0])
  eq('a stranger reads nothing', await n(9, `select count(*)::int n from expenses where trip_id=$1`, [TA]), 0)
  await fails('a removed person cannot add an expense', 201, `insert into expenses(trip_id,paid_by,amount,currency,description) values ($1,$2,5,'GBP','sneaky')`, [TA, U(201)], { code: '42501' })
  await fails('a stranger cannot add an expense', 9, `insert into expenses(trip_id,paid_by,amount,currency,description) values ($1,$2,5,'GBP','sneaky')`, [TA, U(9)], { code: '42501' })
  eq('a member can add an expense', (await call(2, `insert into expenses(trip_id,paid_by,amount,currency,description) values ($1,$2,5,'GBP','lunch') returning id`, [TA, U(2)])).e === undefined, true)
  await owner(`delete from expenses where description='lunch'`)
  eq('a person who declined can still add an expense', (await call(3, `insert into expenses(trip_id,paid_by,amount,currency,description) values ($1,$2,5,'GBP','lunch2') returning id`, [TA, U(3)])).e === undefined, true)
  eq('a removed person cannot edit or delete an expense they paid', await (async () => {
    const id = (await dq(`insert into expenses(trip_id,paid_by,amount,currency,description) values ($1,$2,7,'GBP','paid by removed') returning id`, [TA, U(201)])).rows[0].id
    const u = affected(await as(201, `update expenses set description='edited' where id=$1`, [id]))
    const d = affected(await as(201, `delete from expenses where id=$1`, [id]))
    await owner(`delete from expenses where id=$1`, [id])
    return [u, d]
  })(), [0, 0])
  await owner(`delete from expenses where description='lunch2'`)
  // a removed person cannot put themselves back, nor anyone else's row
  await fails('a removed person cannot re-activate themselves', 201, `update trip_participants set active=true where trip_id=$1 and user_id=$2`, [TA, U(201)], { code: '42501', hint: 'forbidden' })
  eq('...and the row is unchanged', (await owner(`select active from trip_participants where trip_id=$1 and user_id=$2`, [TA, U(201)]))[0].active, false)
  eq('an organiser can bring them back (the app\'s upsert, role participant)', (await call(1, `insert into trip_participants(trip_id,user_id,role,active) values ($1,$2,'participant',true) on conflict (trip_id,user_id) do update set role='participant', active=true`, [TA, U(201)])).e === undefined, true)
  eq('...and then they are a member again, with the money pages', [(await isp(TA, 201)).p, await n(201, `select count(*)::int n from expenses where trip_id=$1`, [TA])], [true, 1])
  await owner(`update trip_participants set active=false where trip_id=$1 and user_id=$2`, [TA, U(201)])
  // self-update guard
  await fails('a member cannot make themselves an organiser', 2, `update trip_participants set role='organizer' where trip_id=$1 and user_id=$2`, [TA, U(2)], { code: '42501' })
  await fails('a member cannot give themselves a waitlist offer', 2, `update trip_participants set waitlist_offer_expires_at = now() + interval '2 days' where trip_id=$1 and user_id=$2`, [TA, U(2)], { code: '42501', hint: 'forbidden' })
  eq('a member can still change their own RSVP', (await call(2, `update trip_participants set confirmation_status='declined' where trip_id=$1 and user_id=$2`, [TA, U(2)])).e === undefined, true)
  await owner(`update trip_participants set confirmation_status='confirmed' where trip_id=$1 and user_id=$2`, [TA, U(2)])
  eq('an organiser can offer a waitlist place', (await call(1, `update trip_participants set waitlist_offer_expires_at = now() + interval '2 days' where trip_id=$1 and user_id=$2`, [TA, U(202)])).e === undefined, true)
  eq('the person offered can clear it (only hurts themselves)', (await call(202, `update trip_participants set waitlist_offer_expires_at = null where trip_id=$1 and user_id=$2`, [TA, U(202)])).e === undefined, true)
  eq('a site admin can change a role', (await call(10, `update trip_participants set role='organizer' where trip_id=$1 and user_id=$2`, [TA, U(202)])).e === undefined, true)
  await as(10, `update trip_participants set role='participant' where trip_id=$1 and user_id=$2`, [TA, U(202)])   // (the live role guard also refuses a caller with no sign-in, so the reset goes through the admin)
  // removal and leaving with a balance
  await fails('an organiser cannot remove a person with an open balance (declined, still active)', 1, `update trip_participants set active=false where trip_id=$1 and user_id=$2`, [TA, U(3)], { code: '23514', msg: 'open balance' })
  eq('...but can remove someone with nothing owed', (await call(1, `update trip_participants set active=false where trip_id=$1 and user_id=$2`, [TA, U(202)])).e === undefined, true)
  await owner(`update trip_participants set active=true where trip_id=$1 and user_id=$2`, [TA, U(202)])
  await fails('a person with a balance cannot leave by deleting their own row', 3, `delete from trip_participants where trip_id=$1 and user_id=$2`, [TA, U(3)], { code: '23514', msg: 'open balance' })
  await fails('...nor can the payer, owed money', 2, `delete from trip_participants where trip_id=$1 and user_id=$2`, [TA, U(2)], { code: '23514', msg: 'open balance' })
  await fails('an organiser cannot delete the row of a person with a balance', 1, `delete from trip_participants where trip_id=$1 and user_id=$2`, [TA, U(4)], { code: '23514' })
  eq('a person with nothing owed can leave', (await call(202, `delete from trip_participants where trip_id=$1 and user_id=$2`, [TA, U(202)])).e === undefined, true)
  await owner(`insert into trip_participants(trip_id,user_id,role,active,confirmation_status) values ($1,$2,'participant',true,'confirmed')`, [TA, U(202)])
  eq('a payment in progress also blocks leaving', await (async () => {
    await owner(`insert into settlements(trip_id,from_user_id,to_user_id,amount,settled_at,created_by,status,currency) values ($1,$2,$3,1,now(),$4,'suggested','GBP')`, [TA, U(202), U(2), U(1)])
    const r = await call(202, `delete from trip_participants where trip_id=$1 and user_id=$2`, [TA, U(202)])
    await owner(`delete from settlements where from_user_id=$1`, [U(202)])
    return r.e?.code
  })(), '23514')
  eq('the removed person\'s own (inactive) row can be deleted', (await call(201, `delete from trip_participants where trip_id=$1 and user_id=$2`, [TA, U(201)])).e === undefined, true)
  await owner(`insert into trip_participants(trip_id,user_id,role,active,confirmation_status) values ($1,$2,'participant',false,'confirmed')`, [TA, U(201)])
  eq('deleting a trip that has balances is not blocked (its rows go with it, even when a signed-in person deletes it)', await (async () => {
    const T3 = '10000000-0000-0000-0000-00000000b0a9'
    await owner(`insert into trips(id,created_by,base_currency, location) values ($1,$2,'GBP', 'nowhere')`, [T3, U(11)])
    await owner(`insert into trip_participants(trip_id,user_id,role) values ($1,$2,'participant'),($1,$3,'participant')`, [T3, U(2), U(3)])
    const e = (await dq(`insert into expenses(trip_id,paid_by,amount,currency,description) values ($1,$2,9,'GBP','gone') returning id`, [T3, U(2)])).rows[0].id
    await owner(`insert into expense_splits(expense_id,user_id,amount) values ($1,$2,4.5),($1,$3,4.5)`, [e, U(2), U(3)])
    const r = await call(2, `delete from trips where id=$1`, [T3])
    return [r.e?.message ?? null, (await owner(`select count(*)::int n from trip_participants where trip_id=$1`, [T3]))[0].n]
  })(), [null, 0])
  eq('a service-role / system change is never blocked by these guards', (await call('svc', `update trip_participants set active=true where trip_id=$1 and user_id=$2`, [TA, U(201)])).e === undefined, true)
  await owner(`update trip_participants set active=false where trip_id=$1 and user_id=$2`, [TA, U(201)])

  // ---------------------------------------------------------------------------------------------------------------------------------
  // 6. helpers answer only to people on the trip
  // ---------------------------------------------------------------------------------------------------------------------------------
  {
    const EX = (await dq(`insert into expenses(trip_id,paid_by,amount,currency,description) values ($1,$2,3,'GBP','frozen-check') returning id`, [TA, U(2)])).rows[0].id
    const ask = async (u, sql, params) => (await call(u, sql, params)).r?.v
    const frozenFor = async u => [await ask(u, `select _trip_frozen_for_write($1) v`, [TA]), await ask(u, `select _expense_frozen_for_write($1) v`, [EX]), await ask(u, `select question_pass_trip_id($1) v`, [SEC_A])]
    eq('not frozen: everyone gets false', [await frozenFor(2), await frozenFor(9)], [[false, false, TA], [false, false, null]])
    await owner(`update trips set settlement_snapshot='{"transactions":[]}' where id=$1`, [TA])
    eq('frozen: a member sees true', await frozenFor(2), [true, true, TA])
    eq('frozen: a declined member sees true', await frozenFor(3), [true, true, TA])
    eq('frozen: a removed person (still has a row) is still held to the freeze', await frozenFor(201), [true, true, TA])
    eq('frozen: the trip creator (no row) sees true', await frozenFor(11), [true, true, TA])
    eq('frozen: a site admin sees true', await frozenFor(10), [true, true, TA])
    eq('frozen: a stranger gets false / nothing (and no answer about the trip)', await frozenFor(9), [false, false, null])
    eq('frozen: the service role and the SQL editor get the real answer', [await frozenFor('svc'), await frozenFor(null)], [[true, true, TA], [true, true, TA]])
    eq('frozen: the person who paid an expense still gets the real answer for it, even with no row on the trip', await (async () => {
      const EXO = (await dq(`insert into expenses(trip_id,paid_by,amount,currency,description) values ($1,$2,3,'GBP','ex-member paid') returning id`, [TA, U(9)])).rows[0].id
      const v = await ask(9, `select _expense_frozen_for_write($1) v`, [EXO]); await owner(`delete from expenses where id=$1`, [EXO]); return v
    })(), true)
    await fails('the freeze guard still stops a member editing the amount on a frozen trip', 2, `update expenses set amount=99 where id=$1`, [EX], { hint: 'frozen' })
    await fails('the freeze guard still stops a member adding a split on a frozen trip', 2, `insert into expense_splits(expense_id,user_id,amount) values ($1,$2,1)`, [EX, U(4)], { hint: 'frozen' })
    // FOR SHARE leaves the locker's transaction id in the row's xmax: a stranger's call must not touch it, a member's call does
    eq('a stranger takes no lock on the trip row while asking; a member does (as before)', await (async () => {
      const xm = async () => (await owner(`select xmax::text x from trips where id=$1`, [TA]))[0].x
      await exec0('BEGIN')
      const x0 = await xm(); await as(9, `select _trip_frozen_for_write($1)`, [TA]); const x1 = await xm(); await as(2, `select _trip_frozen_for_write($1)`, [TA]); const x2 = await xm()
      await exec0('ROLLBACK'); return [x1 === x0, x2 !== x1]
    })(), [true, true])
    await owner(`update trips set settlement_snapshot=null where id=$1`, [TA])
    // the receipt helper keeps answering only to members
    eq('_receipt_response_state: a member gets an answer, a stranger nothing, the service role the answer', [!!(await ask(2, `select _receipt_response_state($1,$2) v`, [EX, U(3)])), await ask(9, `select _receipt_response_state($1,$2) v`, [EX, U(3)]), !!(await ask('svc', `select _receipt_response_state($1,$2) v`, [EX, U(3)]))], [true, null, true])
    await owner(`delete from expenses where id=$1`, [EX])
  }

  // ---------------------------------------------------------------------------------------------------------------------------------
  // 7. invitations: only for your own id, expiry, secure codes, the preview
  // ---------------------------------------------------------------------------------------------------------------------------------
  {
    let seq = 0
    const mkInv = async (o = {}) => (await dq(`insert into invitations(code,trip_id,created_by,used_by,used_at,expires_at) values ($1,$2,$3,$4,$5,$6) returning id`,
      [o.code ?? ('API' + String(++seq).padStart(17, '0')), o.trip ?? TA, U(10), o.used ?? null, o.usedAt ?? null, o.exp ?? new Date(Date.now() + 86400e3).toISOString()])).rows[0].id
    const inv = await mkInv()
    await fails('mark_invitation_used: for someone else\'s id is refused', 23, `select mark_invitation_used($1,$2)`, [inv, U(24)], { code: '42501', hint: 'forbidden' })
    eq('...and nothing was written', (await owner(`select used_by from invitations where id=$1`, [inv]))[0].used_by, null)
    eq('mark_invitation_used: for your own id works', (await call(23, `select mark_invitation_used($1,$2) j`, [inv, U(23)])).r?.j, true)
    eq('...the invitation is now theirs, pending verification', (await owner(`select used_by::text u, status::text s, current_uses c from invitations where id=$1`, [inv]))[0], { u: U(23), s: 'pending_verification', c: 1 })
    eq('...and retrying is fine (same person)', (await call(23, `select mark_invitation_used($1,$2) j`, [inv, U(23)])).r?.j, true)
    eq('a different person cannot take a used invitation', (await call(24, `select mark_invitation_used($1,$2) j`, [inv, U(24)])).r?.j, false)
    eq('an expired invitation cannot be marked used', (await call(25, `select mark_invitation_used($1,$2) j`, [await mkInv({ exp: new Date(Date.now() - 86400e3).toISOString() }), U(25)])).r?.j, false)
    eq('the service role can mark one for any person (admin tooling)', (await call('svc', `select mark_invitation_used($1,$2) j`, [await mkInv(), U(26)])).r?.j, true)
    await fails('assign_user_to_trip: for someone else\'s id is refused', 24, `select assign_user_to_trip($1,$2)`, [inv, U(23)], { code: '42501', hint: 'forbidden' })
    eq('assign_user_to_trip: for your own id puts you on the trip as a plain participant', [(await call(23, `select assign_user_to_trip($1,$2) j`, [inv, U(23)])).r?.j, (await owner(`select role::text r, active a from trip_participants where trip_id=$1 and user_id=$2`, [TA, U(23)]))[0]], [true, { r: 'participant', a: true }])
    eq('...and again is harmless', (await call(23, `select assign_user_to_trip($1,$2) j`, [inv, U(23)])).r?.j, true)
    eq('an invitation you did not use gives nothing', (await call(25, `select assign_user_to_trip($1,$2) j`, [inv, U(25)])).r?.j, false)
    const lateUse = await mkInv({ used: U(24), usedAt: new Date().toISOString(), exp: new Date(Date.now() - 86400e3).toISOString() })   // it had already expired when it was used
    eq('assign_user_to_trip: an invitation that had expired when it was used adds nobody', [(await call(24, `select assign_user_to_trip($1,$2) j`, [lateUse, U(24)])).r?.j, (await owner(`select count(*)::int n from trip_participants where trip_id=$1 and user_id=$2`, [TA, U(24)]))[0].n], [false, 0])
    const inTime = await mkInv({ used: U(24), usedAt: new Date(Date.now() - 2 * 86400e3).toISOString(), exp: new Date(Date.now() - 86400e3).toISOString() })   // used in time, finishing sign-up after it expired
    eq('assign_user_to_trip: one used in time still works after it expires (finishing sign-up late)', [(await call(24, `select assign_user_to_trip($1,$2) j`, [inTime, U(24)])).r?.j, (await owner(`select count(*)::int n from trip_participants where trip_id=$1 and user_id=$2`, [TA, U(24)]))[0].n], [true, 1])
    await owner(`delete from trip_participants where trip_id=$1 and user_id = any ($2::uuid[])`, [TA, [U(23), U(24)]])
    // codes
    const codes = []
    for (let i = 0; i < 60; i++) codes.push((await owner(`select generate_invitation_code() c`))[0].c)
    ok('generate_invitation_code: 20 capital hex characters', codes.every(c => /^[0-9A-F]{20}$/.test(c)), codes.slice(0, 3))
    eq('...all different', new Set(codes).size, codes.length)
    const gen = (await owner(`select prosrc, proconfig::text cfg from pg_proc where proname='generate_invitation_code'`))[0]
    ok('...from the secure random source, not md5(random())', /gen_random_bytes/.test(gen.prosrc) && !/md5|random\(\)/.test(gen.prosrc), gen.prosrc)
    ok('...with extensions on the search path (pgcrypto lives there on Supabase)', /extensions/.test(gen.cfg), gen.cfg)
    const made = await call(10, `select code c from create_invitation($1, null)`, [TA])
    ok('create_invitation: an admin gets a fresh secure code (through the default on invitations.code, called as the owner of the function)', /^[0-9A-F]{20}$/.test(made.r?.c ?? ''), made)
    await fails('create_invitation: a plain member is refused (checked inside)', 2, `select * from create_invitation($1, null)`, [TA], { msg: 'Only admins' })
    // the preview
    const prev = await mkInv({ code: 'PREVIEWCODE000000001' })
    const pv = async u => (await call(u, `select to_jsonb(v) j from get_invitation_preview('previewcode000000001') v`)).r?.j
    eq('get_invitation_preview: signed out and signed in see the same thing', JSON.stringify(await pv('anon')) === JSON.stringify(await pv(2)), true)
    eq('...a person who is removed and one who is not confirmed are not counted', (await pv('anon')).confirmed_count, 3)
    await owner(`update trip_participants set active=false where trip_id=$1 and user_id=$2`, [TA, U(202)])
    eq('...removing another confirmed person lowers it', (await pv('anon')).confirmed_count, 2)
    await owner(`update trip_participants set active=true where trip_id=$1 and user_id=$2`, [TA, U(202)])
    await owner(`delete from invitations where code like 'API%' or code like 'PREVIEW%'`)
  }

  // ---------------------------------------------------------------------------------------------------------------------------------
  // 8. fx_rates, activity_feed, option_votes, ai_proposals, settlements
  // ---------------------------------------------------------------------------------------------------------------------------------
  {
    await owner(`insert into fx_rates(rate_date,from_currency,to_currency,rate) values ('2026-12-01','EUR','GBP',0.85)`)
    await fails('fx_rates: a signed-in person cannot insert a rate', 2, `insert into fx_rates(rate_date,from_currency,to_currency,rate) values ('2026-12-02','USD','GBP',0.8)`, [], { code: '42501' })
    await fails('...nor upsert one over a real one', 2, `insert into fx_rates(rate_date,from_currency,to_currency,rate) values ('2026-12-01','EUR','GBP',9) on conflict (rate_date,from_currency,to_currency) do update set rate = excluded.rate`, [], { code: '42501' })
    eq('...nor change or delete one', [await aff(2, `update fx_rates set rate=5`), await aff(2, `delete from fx_rates`)], ['ERR:42501', 'ERR:42501'])
    eq('fx_rates: signed-in people can still read', await n(2, `select count(*)::int n from fx_rates`), 1)
    eq('fx_rates: anon cannot read', await (async () => { const r = await call('anon', `select count(*)::int n from fx_rates`); return !!r.e || r.r.n === 0 })(), true)
    eq('fx_rates: the service role (the refresh job) can write', (await call('svc', `insert into fx_rates(rate_date,from_currency,to_currency,rate) values ('2026-12-02','USD','GBP',0.8)`)).e === undefined, true)
    await fails('fx_rates: a rate of a million or more is refused even for the service role', 'svc', `insert into fx_rates(rate_date,from_currency,to_currency,rate) values ('2026-12-03','USD','GBP',1000000)`, [], { code: '23514' })
    await fails('fx_rates: a zero rate is still refused', 'svc', `insert into fx_rates(rate_date,from_currency,to_currency,rate) values ('2026-12-03','USD','GBP',0)`, [], { code: '23514' })
    eq('fx_rates: the new check exists once', (await owner(`select count(*)::int n from pg_constraint where conrelid='fx_rates'::regclass and conname='fx_rates_rate_sane'`))[0].n, 1)
    await owner(`delete from fx_rates`)

    const feed = (u, actor, trip = TA) => call(u, `insert into activity_feed(trip_id,actor,verb) values ($1,$2,'api_test')`, [trip, actor])
    eq('activity_feed: a member can write a row as themselves', (await feed(2, U(2))).e === undefined, true)
    eq('...a person who declined too', (await feed(3, U(3))).e === undefined, true)
    eq('...a row with no actor is still accepted from a member (the deployed app writes one while a profile loads)', (await call(2, `insert into activity_feed(trip_id,actor,verb) values ($1,null,'api_test')`, [TA])).e === undefined, true)
    await fails('...but a stranger cannot write a row with no actor', 9, `insert into activity_feed(trip_id,actor,verb) values ($1,null,'api_test')`, [TA], { code: '42501' })
    await fails('...nor a removed person', 201, `insert into activity_feed(trip_id,actor,verb) values ($1,null,'api_test')`, [TA], { code: '42501' })
    await exec0(`CREATE FUNCTION pg_temp_sys_writer(p uuid) RETURNS void LANGUAGE sql SECURITY DEFINER AS $f$ insert into activity_feed(trip_id,actor,verb) values (p,null,'api_test_definer') $f$; GRANT EXECUTE ON FUNCTION pg_temp_sys_writer(uuid) TO authenticated`)
    eq('...a security-definer system writer (auto-chase / auto-decide style, no auth.uid() actor) is accepted when called by a signed-in client', (await call(2, `select pg_temp_sys_writer($1)`, [TA])).e === undefined, true)
    await exec0(`DROP FUNCTION pg_temp_sys_writer(uuid)`)
    await fails('...a row in someone else\'s name is refused', 2, `insert into activity_feed(trip_id,actor,verb) values ($1,$2,'api_test')`, [TA, U(3)], { code: '42501' })
    await fails('...a stranger is refused', 9, `insert into activity_feed(trip_id,actor,verb) values ($1,$2,'api_test')`, [TA, U(9)], { code: '42501' })
    await fails('...a removed person is refused', 201, `insert into activity_feed(trip_id,actor,verb) values ($1,$2,'api_test')`, [TA, U(201)], { code: '42501' })
    eq('...the service role and the SQL editor can still write system rows (no actor)', [(await call('svc', `insert into activity_feed(trip_id,actor,verb) values ($1,null,'api_test_sys')`, [TA])).e === undefined, (await call(null, `insert into activity_feed(trip_id,actor,verb) values ($1,null,'api_test_sys')`, [TA])).e === undefined], [true, true])
    eq('...members read the feed, strangers and removed people do not', [await n(2, `select count(*)::int n from activity_feed where trip_id=$1`, [TA]), await n(9, `select count(*)::int n from activity_feed where trip_id=$1`, [TA]), await n(201, `select count(*)::int n from activity_feed where trip_id=$1`, [TA])], [6, 0, 0])
    await owner(`delete from activity_feed`)

    eq('option_votes: a member votes', (await call(2, `insert into option_votes(option_id,user_id) values ($1,$2)`, [OPT_A, U(2)])).e === undefined, true)
    eq('...and moves the vote to another option of the same trip', (await aff(2, `update option_votes set option_id=$1 where user_id=$2`, [OPT_A2, U(2)])), 1)
    await fails('...but cannot move it to an option of a trip they are not on', 2, `update option_votes set option_id=$1 where user_id=$2`, [OPT_B, U(2)], { code: '42501' })
    await fails('a removed person cannot vote', 201, `insert into option_votes(option_id,user_id) values ($1,$2)`, [OPT_A, U(201)], { code: '42501' })
    await fails('a stranger cannot vote', 9, `insert into option_votes(option_id,user_id) values ($1,$2)`, [OPT_A, U(9)], { code: '42501' })
    eq('members read votes, a removed person does not', [await n(3, `select count(*)::int n from option_votes`), await n(201, `select count(*)::int n from option_votes`)], [1, 0])
    await owner(`delete from option_votes`)

    eq('ai_proposals: the creator can still change the status', (await aff(2, `update ai_proposals set status='approved' where id=$1`, [PROP])), 1)
    await fails('ai_proposals: nobody can move one to another trip', 2, `update ai_proposals set trip_id=$1 where id=$2`, [TB, PROP], { msg: 'immutable' })
    await fails('...not even an organiser', 1, `update ai_proposals set trip_id=$1 where id=$2`, [TB, PROP], { msg: 'immutable' })
    eq('ai_proposals: an organiser can still review', (await aff(1, `update ai_proposals set status='rejected' where id=$1`, [PROP])), 1)

    const st = async (status, by = 1) => (await dq(`insert into settlements(trip_id,from_user_id,to_user_id,amount,settled_at,created_by,status,currency) values ($1,$2,$3,5,now(),$4,$5,'GBP') returning id`, [TA, U(3), U(2), U(by), status])).rows[0].id
    const sSug = await st('suggested'), sPaid = await st('marked_paid'), sOk = await st('confirmed')
    eq('settlements: the creator can no longer delete a payment that is marked paid or confirmed', [(await aff(1, `delete from settlements where id=$1`, [sPaid])), (await aff(1, `delete from settlements where id=$1`, [sOk]))], [0, 0])
    eq('...a suggestion they made is still deletable (creator, within 24 h)', (await aff(1, `delete from settlements where id=$1`, [sSug])), 1)
    eq('...an organiser who did not create it can delete a suggestion, not a confirmed payment', await (async () => {
      const s2 = await st('suggested', 10); const s3 = await st('confirmed', 10)
      const a = (await aff(1, `delete from settlements where id=$1`, [s2])); const b = (await aff(1, `delete from settlements where id=$1`, [s3]))
      await owner(`delete from settlements where id=$1`, [s3]); return [a, b]
    })(), [1, 0])
    await fails('settlements: an organiser cannot change the amount of a confirmed payment', 1, `update settlements set amount=1 where id=$1`, [await st('confirmed')], { hint: 'confirmed' })
    await fails('...nor its currency', 1, `update settlements set currency='USD' where id=$1`, [(await owner(`select id from settlements where status='confirmed' limit 1`))[0].id], { hint: 'confirmed' })
    const sS = await st('suggested')
    eq('...an organiser can change the amount of a suggestion', (await aff(1, `update settlements set amount=7 where id=$1`, [sS])), 1)
    eq('the payer can still mark a suggestion paid, and the payee can still confirm it (unchanged behaviour)', [(await aff(3, `update settlements set status='marked_paid' where id=$1`, [sS])), (await aff(2, `update settlements set status='confirmed' where id=$1`, [sS]))], [1, 1])
    await owner(`delete from settlements`)
  }

  // ---------------------------------------------------------------------------------------------------------------------------------
  // 9. log tables: the error cap, the clean-up job
  // ---------------------------------------------------------------------------------------------------------------------------------
  {
    await owner(`delete from client_errors`)
    await owner(`insert into client_errors(message) select 'e' || g from generate_series(1, 300) g`)
    eq('log_client_error: at 300 reports in 10 minutes a new one is still stored', [(await call('anon', `select log_client_error('the 301st')`)).e === undefined, (await owner(`select count(*)::int n from client_errors`))[0].n], [true, 301])
    eq('...above 300 it is not stored, and the caller sees no difference', [(await call('anon', `select log_client_error('the 302nd')`)).e === undefined, (await call(2, `select log_client_error('the 303rd')`)).e === undefined, (await owner(`select count(*)::int n from client_errors`))[0].n], [true, true, 301])
    await owner(`update client_errors set created_at = now() - interval '11 minutes' where message like 'e%' and message <> 'e1'`)
    eq('...once the burst is more than 10 minutes old, reports are stored again', [(await call('anon', `select log_client_error('after the burst', null, null, 'https://x.test/p?secret=1')`)).e === undefined, (await owner(`select count(*)::int n, bool_or(url = 'https://x.test/p') u from client_errors where message='after the burst'`))[0]], [true, { n: 1, u: true }])
    await owner(`delete from client_errors`)
    // the clean-up job
    await exec0(`delete from invitation_attempts; delete from payment_confirm_rate_limits; delete from receipt_claim_rate_limits; delete from client_direct_writes`)
    await owner(`insert into client_errors(message,created_at) values ('old', now() - interval '31 days'), ('fresh', now() - interval '29 days')`)
    await owner(`insert into invitation_attempts(code_attempted,created_at) values ('A', now() - interval '8 days'), ('B', now() - interval '6 days')`)
    await owner(`insert into payment_confirm_rate_limits(key,window_start,hits) values ('old', now() - interval '8 days', 1), ('new', now() - interval '1 day', 1)`)
    await owner(`insert into receipt_claim_rate_limits(key,window_start,hits) values ('old', now() - interval '8 days', 1), ('new', now() - interval '1 day', 1)`)
    await owner(`insert into client_direct_writes(at,tbl,op) values (now() - interval '61 days','expenses','INSERT'), (now() - interval '59 days','expenses','INSERT')`)
    await owner(`insert into rate_limits(user_id,feature,tokens,last_refill) values ($1,'purge_test',5, now() - interval '400 days')`, [U(2)])
    const before = { exp: (await owner(`select count(*)::int n from expenses`))[0].n }
    await fails('purge_old_logs: a signed-in person cannot run it', 2, `select purge_old_logs()`, [], { code: '42501' })
    await fails('...nor anon', 'anon', `select purge_old_logs()`, [], { code: '42501' })
    const res = (await call('svc', `select purge_old_logs() j`)).r?.j
    eq('purge_old_logs: deletes only what is older than its limit', Object.entries(res).sort(), [['client_direct_writes', 1], ['client_errors', 1], ['invitation_attempts', 1], ['payment_confirm_rate_limits', 1], ['receipt_claim_rate_limits', 1]])
    eq('...what is newer stays', [(await owner(`select message from client_errors`))[0].message, (await owner(`select code_attempted c from invitation_attempts`))[0].c, (await owner(`select key from payment_confirm_rate_limits`))[0].key, (await owner(`select key from receipt_claim_rate_limits`))[0].key, (await owner(`select count(*)::int n from client_direct_writes`))[0].n], ['fresh', 'B', 'new', 'new', 1])
    eq('...and the people\'s AI allowance (rate_limits) is not a log: untouched', (await owner(`select count(*)::int n from rate_limits where feature='purge_test'`))[0].n, 1)
    eq('...nothing else was touched', (await owner(`select count(*)::int n from expenses`))[0].n, before.exp)
    await exec0(`delete from rate_limits where feature='purge_test'; delete from client_errors; delete from invitation_attempts; delete from payment_confirm_rate_limits; delete from receipt_claim_rate_limits; delete from client_direct_writes`)
  }

  // ---------------------------------------------------------------------------------------------------------------------------------
  // 10. mark_booked: authorise before locking, validate what is stored
  // ---------------------------------------------------------------------------------------------------------------------------------
  {
    const mb = (u, booking, opt = OPT_A) => call(u, `select mark_booked($1, $2::jsonb) j`, [opt, booking === null ? null : JSON.stringify(booking)])
    const PL_A = (await dq(`insert into places(trip_id,name) values ($1,'Hotel place') returning id`, [TA])).rows[0].id
    const PL_B = (await dq(`insert into places(trip_id,name) values ($1,'Other trip place') returning id`, [TB])).rows[0].id
    const src = (await owner(`select prosrc from pg_proc where proname='mark_booked'`))[0].prosrc
    ok('mark_booked: the caller is authorised before the option row is locked', src.indexOf('assert_can_manage_trip') > -1 && src.indexOf('assert_can_manage_trip') < src.indexOf('FOR UPDATE'), [src.indexOf('assert_can_manage_trip'), src.indexOf('FOR UPDATE')])
    await fails('mark_booked: a plain member is refused', 2, `select mark_booked($1, null)`, [OPT_A], { code: '42501', hint: 'not_organizer' })
    await fails('...a stranger is refused', 9, `select mark_booked($1, null)`, [OPT_A], { code: '42501', hint: 'not_organizer' })
    await fails('...a removed person is refused', 201, `select mark_booked($1, null)`, [OPT_A], { code: '42501' })
    eq('...the option is untouched', (await owner(`select status::text s from options where id=$1`, [OPT_A]))[0].s, 'proposed')
    const bad = [
      ['a currency of four letters', { currency: 'GBPX' }], ['a currency with a digit', { currency: 'G1P' }], ['a currency of two letters', { currency: 'GB' }],
      ['a document link that is a script', { document_url: 'javascript:alert(1)' }], ['a document link on another protocol', { document_url: 'ftp://example.com/a.pdf' }], ['a document link with no protocol', { document_url: 'www.example.com/a.pdf' }],
      ['a place from another trip', { place_id: PL_B }], ['an amount of 100,000,000 (does not fit the column)', { amount: 100000000 }], ['an amount that is not a number (NaN)', { amount: 'NaN' }], ['a negative amount', { amount: -1 }],
    ]
    for (const [label, b] of bad) await fails('mark_booked: ' + label + ' is refused with a plain message', 1, `select mark_booked($1, $2::jsonb)`, [OPT_A, JSON.stringify(b)], { hint: 'invalid_booking' })
    eq('...and a refused call leaves nothing behind (option still open, no booking, no feed row)', [(await owner(`select status::text s from options where id=$1`, [OPT_A]))[0].s, (await owner(`select count(*)::int n from bookings`))[0].n, (await owner(`select count(*)::int n from activity_feed where verb like 'booking%'`))[0].n], ['proposed', 0, 0])
    const good = await mb(1, { title: 'Hotel', currency: 'gbp', amount: 120.5, document_url: 'https://example.com/booking.pdf', vendor: 'V', place_id: PL_A })
    eq('mark_booked: an organiser books it', [good.r?.j?.booking_created, (await owner(`select status::text s from options where id=$1`, [OPT_A]))[0].s], [true, 'booked'])
    eq('...the currency is stored in capitals, the link as given, the place kept', (await owner(`select currency c, amount::float a, document_url d, place_id::text p from bookings`))[0], { c: 'GBP', a: 120.5, d: 'https://example.com/booking.pdf', p: PL_A })
    eq('...and one activity row was written in the organiser\'s name by the function', (await owner(`select actor::text a, verb from activity_feed where verb like 'booking%'`)), [{ a: U(1), verb: 'booking_added' }])
    const again = await mb(1, { amount: 99, currency: 'eur', document_url: '' })
    eq('mark_booked: calling again updates the booking (currency capitals, an empty link clears it)', [again.r?.j?.booking_created, (await owner(`select currency c, amount::float a, document_url d from bookings`))[0]], [false, { c: 'EUR', a: 99, d: null }])
    eq('mark_booked: with no booking details it still just marks the option', (await mb(1, null, OPT_A2)).r?.j?.booking_id, null)
    await exec0(`delete from bookings; delete from activity_feed`)
  }

  // ---------------------------------------------------------------------------------------------------------------------------------
  // 11. receipt_claim_act: a person with an emailed link never sees a raw database message
  // ---------------------------------------------------------------------------------------------------------------------------------
  {
    const TK = await mkExpense({ trip: TA, payer: 2, amount: 60, desc: 'Api link receipt', tagged: [2, 4, 202], lines: [['pizza', 1, 12], ['beer', 3, 30], ['salad', 1, 18]] })
    await assign(TK, { 0: 4 })
    await SEND(2, TK.id)
    const tk = await issue(TK.id, 4)
    const tg = async () => { await exec0('BEGIN'); const r = await act(tk.hash, 'toggle', { line_item_id: TK.lines[2], on: true }); await exec0('COMMIT'); return r.r?.j }
    await exec0(`CREATE FUNCTION api_boom() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'secret detail from the database: relation x column y LEAKMARKzq'; END $$;
      CREATE FUNCTION api_hinted() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'That item has no more left to claim' USING HINT = 'overclaimed'; END $$;
      CREATE TRIGGER api_boom BEFORE INSERT ON expense_item_claims FOR EACH ROW EXECUTE FUNCTION api_boom()`)
    const raw = await tg()
    eq('an unexpected database error is shown as the generic line, with reason "error"', [raw?.result, raw?.reason, raw?.message], ['refused', 'error', 'Couldn\'t save that, try again'])
    ok('...and no part of the raw message leaks anywhere in the answer', !JSON.stringify(raw).includes('LEAKMARKzq') && !JSON.stringify(raw).includes('relation'), raw)
    await exec0(`DROP TRIGGER api_boom ON expense_item_claims; CREATE TRIGGER api_hinted BEFORE INSERT ON expense_item_claims FOR EACH ROW EXECUTE FUNCTION api_hinted()`)
    const hinted = await tg()
    eq('an error the app itself wrote (it carries a known hint) keeps its own wording', [hinted?.reason, hinted?.message], ['overclaimed', 'That item has no more left to claim'])
    await exec0(`DROP TRIGGER api_hinted ON expense_item_claims; DROP FUNCTION api_boom(); DROP FUNCTION api_hinted()`)
    const okToggle = await tg()
    eq('and with nothing in the way the toggle still works', [okToggle?.result, okToggle?.changed], ['ok', true])
    await owner(`delete from expenses where id=$1`, [TK.id])
  }

  // ---------------------------------------------------------------------------------------------------------------------------------
  // 12. triggers fire without EXECUTE; sign-up still creates the profile
  // ---------------------------------------------------------------------------------------------------------------------------------
  {
    ok('signed-in people have no EXECUTE on handle_new_user / the guard triggers', !(await hasX('authenticated', 'public.handle_new_user()')) && !(await hasX('authenticated', 'public.guard_participant_self_update()')) && !(await hasX('authenticated', 'public.guard_immutable_keys()')))
    const id = '00000000-0000-0000-0000-0000000f0001'
    // GoTrue creates the auth row as its own role; any role without EXECUTE on the trigger function proves the point
    await as(2, `insert into auth.users(id,email,raw_user_meta_data) values ($1,'new@example.invalid','{"first_name":"Nia","last_name":"Test"}'::jsonb)`, [id])
    eq('a new auth user still gets their profile (handle_new_user fires with no EXECUTE for the inserting role)', (await owner(`select first_name f, full_name n, role::text r from users where id=$1`, [id]))[0], { f: 'Nia', n: 'Nia Test', r: 'member' })
    eq('a person can still change their own RSVP (the guard triggers all fire for them)', [(await aff(2, `update trip_participants set confirmation_status='confirmed' where trip_id=$1 and user_id=$2`, [TA, U(2)]))], [1])
    await owner(`delete from users where id=$1`, [id]); await owner(`delete from auth.users where id=$1`, [id])
  }

  // ---------------------------------------------------------------------------------------------------------------------------------
  // 13. rollback: the previous behaviour comes back in full, and the migration can be applied again
  // ---------------------------------------------------------------------------------------------------------------------------------
  {
    try { await exec0(fs.readFileSync(ROLLBACK, 'utf8')); pass++ } catch (e) { fail++; console.log('FAIL the rollback file does not run:', e.message, e.position) }
    try { await exec0(fs.readFileSync(ROLLBACK, 'utf8')); pass++ } catch (e) { fail++; console.log('FAIL the rollback file does not re-run:', e.message) }
    eq('ROLLBACK: the 18 bodies are the live ones again', await owner(`select proname from pg_proc where pronamespace='public'::regnamespace and proname = any ($1::text[]) and md5(prosrc) <> ($2::jsonb ->> proname) order by 1`, [Object.keys(md5Live), JSON.stringify(md5Live)]), [])
    eq('ROLLBACK: the new functions, triggers and the cron job are gone', [(await owner(`select count(*)::int n from pg_proc where pronamespace='public'::regnamespace and proname in ('purge_old_logs','_caller_related_to_trip','_trip_frozen_raw','_assert_participant_removable','guard_participant_self_update','guard_participant_delete')`))[0].n,
      (await owner(`select count(*)::int n from pg_trigger where not tgisinternal and tgname in ('guard_participant_self_update','guard_participant_delete')`))[0].n, (await owner(`select count(*)::int n from cron.job`))[0].n], [0, 0, 0])
    eq('ROLLBACK: anon can call the old set again (as live had it)', await Promise.all(['assign_user_to_trip', 'mark_invitation_used', 'log_invitation_probe', 'get_confirmation_summary', 'is_trip_participant', 'can_view_trip', 'consume_rate_limit', 'generate_invitation_code', 'cleanup_expired_invitations', 'is_admin'].map(f => owner(`select has_function_privilege('anon', p.oid, 'EXECUTE') x from pg_proc p where p.pronamespace='public'::regnamespace and p.proname=$1`, [f]).then(r => r[0].x))), Array(10).fill(true))
    eq('ROLLBACK: ... and the helpers that were never open to anon stay closed to it', await Promise.all(['_trip_frozen_for_write', 'question_pass_trip_id', 'mark_booked'].map(f => owner(`select has_function_privilege('anon', p.oid, 'EXECUTE') x from pg_proc p where p.pronamespace='public'::regnamespace and p.proname=$1`, [f]).then(r => r[0].x))), [false, false, false])
    eq('ROLLBACK: a removed person reads the trip\'s expenses and can put themselves back, as before', [await n(201, `select count(*)::int n from expenses where trip_id=$1`, [TA]), await aff(201, `update trip_participants set active=true where trip_id=$1 and user_id=$2`, [TA, U(201)])], [1, 1])
    await owner(`update trip_participants set active=false where trip_id=$1 and user_id=$2`, [TA, U(201)])
    eq('ROLLBACK: a client can insert an fx rate and an activity row with no actor again', [(await call(2, `insert into fx_rates(rate_date,from_currency,to_currency,rate) values ('2026-12-09','USD','GBP',9999)`)).e === undefined, (await call(2, `insert into activity_feed(trip_id,actor,verb) values ($1,null,'x')`, [TA])).e === undefined], [true, true])
    await exec0(`delete from fx_rates; delete from activity_feed`)
    eq('ROLLBACK: a raw database message reaches a link holder again (the old behaviour)', await (async () => {
      const TK = await mkExpense({ trip: TA, payer: 2, amount: 30, desc: 'Api rollback receipt', tagged: [2, 4], lines: [['a', 1, 10], ['b', 1, 20]] })
      await SEND(2, TK.id)
      const tk = await issue(TK.id, 4)
      await exec0(`CREATE FUNCTION api_boom() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'secret detail 4711'; END $$; CREATE TRIGGER api_boom BEFORE INSERT ON expense_item_claims FOR EACH ROW EXECUTE FUNCTION api_boom()`)
      await exec0('BEGIN'); const r = await act(tk.hash, 'toggle', { line_item_id: TK.lines[1], on: true }); await exec0('COMMIT')
      await exec0(`DROP TRIGGER api_boom ON expense_item_claims; DROP FUNCTION api_boom()`)
      await owner(`delete from expenses where id=$1`, [TK.id])
      return r.r?.j?.message
    })(), 'secret detail 4711')
    // and forward again: the very same migration, applied on top of the rolled-back state, lands on the very same state
    try { await db.exec(migSrc); pass++ } catch (e) { fail++; console.log('FAIL the migration does not apply after a rollback:', e.message, e.position) }
    {
      const again = await snapshot()
      if (again !== afterFirst) afterFirstParts.forEach((part, i) => { const x = JSON.stringify(part), y = JSON.stringify(lastSnap[i]); if (x !== y) { const k = part.findIndex((r, j) => JSON.stringify(r) !== JSON.stringify(lastSnap[i][j])); console.log('SNAPSHOT DIFF part', i, JSON.stringify(part[k]), '=>', JSON.stringify(lastSnap[i][k])) } })
      eq('apply after rollback: functions, grants, policies, triggers, constraints and the cron job are exactly as after the first apply', again === afterFirst, true)
    }
    eq('apply after rollback: anon is back to the four functions', (await owner(`select string_agg(proname, ',' order by proname) s from pg_proc where pronamespace='public'::regnamespace and prokind='f' and has_function_privilege('anon', oid, 'EXECUTE')`))[0].s, 'get_invitation_preview,log_client_error,log_invitation_attempt,validate_invitation_code')
  }
}
