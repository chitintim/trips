// A LIVE-SHAPED database for the rehearsal dry runs and the post-check probe.
//
// The hand-written stand-in of lib/base.mjs is deliberately small, and three rehearsal fixtures passed on it that live refuses (a NOT NULL column, an enum label, a length check).
// This one is built from what live really is: the committed schema baseline (supabase/baseline: live functions, constraints, triggers, policies, grants, enums), then every
// migration applied on live since (20261221 … LIVE_NEWEST), then held against supabase/tests/lib/live-shape.json: every column's type (with its length / precision) and NOT NULL,
// every check constraint and every enum, read from the live catalogue. So a fixture that live would refuse is refused here too.
//
// Refresh live-shape.json (read only; schema only, no data) after a release: run lib/live-shape.sql (see supabase/tests/README.md).
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp'
import fs from 'node:fs'
import path from 'node:path'
import { ROOT, U } from './base.mjs'
import { openDb } from './openDb.mjs'

export const LIVE_NEWEST = '20261222180000'
export const ADMIN = U(10)
export const TEST_TRIP = '17c173d4-4200-461c-bd1c-c34d995e2210' // planning; the site admin only
export const FINISHED_TRIP = 'be551bc4-a524-4b6a-a0c9-b74a7168ced4' // finished; the site admin and one test participant
export const SHAPE = JSON.parse(fs.readFileSync(path.join(ROOT, 'supabase/tests/lib/live-shape.json'), 'utf8'))
const read = f => fs.readFileSync(path.join(ROOT, 'supabase', f), 'utf8')
export const migrations = () => fs.readdirSync(path.join(ROOT, 'supabase/migrations')).filter(f => f.endsWith('.sql')).sort()

const ident = s => s.split('.').map(p => `"${p}"`).join('.')

// the stand-in's own catalogue in the same form as live-shape.json
export async function shapeOf(db) {
  const columns = (await db.query(`select n.nspname||'.'||c.relname t, a.attname c, format_type(a.atttypid,a.atttypmod) ty, a.attnotnull nn
    from pg_attribute a join pg_class c on c.oid=a.attrelid join pg_namespace n on n.oid=c.relnamespace
    where (n.nspname='public' or (n.nspname='auth' and c.relname='users')) and c.relkind='r' and a.attnum>0 and not a.attisdropped`)).rows
  const checks = (await db.query(`select n.nspname||'.'||c.relname t, k.conname n, pg_get_constraintdef(k.oid) d from pg_constraint k join pg_class c on c.oid=k.conrelid
    join pg_namespace n on n.oid=c.relnamespace where k.contype='c' and n.nspname='public'`)).rows
  const enums = (await db.query(`select t.typname n, array_agg(e.enumlabel::text order by e.enumsortorder) l from pg_type t join pg_enum e on e.enumtypid=t.oid
    where t.typnamespace='public'::regnamespace group by 1`)).rows
  return { columns, checks, enums }
}

// what differs from live (empty = the stand-in refuses what live refuses). Extra tables / columns of later migrations are not differences.
export async function shapeDiff(db) {
  const got = await shapeOf(db)
  const col = new Map(got.columns.map(c => [c.t + '.' + c.c, c]))
  const chk = new Map(got.checks.map(c => [c.t + '.' + c.n, c.d]))
  const en = new Map(got.enums.map(e => [e.n, e.l]))
  const out = []
  for (const [t, c, type, nn] of SHAPE.columns) {
    if (t.startsWith('storage.')) continue // the platform's own table: a stand-in with the columns this app uses
    const g = col.get(t + '.' + c)
    if (!g) out.push(`missing column ${t}.${c}`)
    else {
      if (g.ty.replace(/^public\./, '') !== type.replace(/^public\./, '') && !t.startsWith('auth.') && !t.startsWith('storage.')) out.push(`type ${t}.${c}: ${g.ty} (live ${type})`)
      if (g.nn !== nn) out.push(`not null ${t}.${c}: ${g.nn} (live ${nn})`)
    }
  }
  for (const [t, n] of SHAPE.checks) if (!chk.has(t + '.' + n)) out.push(`missing check ${t}.${n}`)
  for (const [n, labels] of Object.entries(SHAPE.enums)) if (JSON.stringify(en.get(n)) !== JSON.stringify(labels)) out.push(`enum ${n}: ${JSON.stringify(en.get(n))}`)
  return out
}

// bring the reconstructed baseline to the live shape (it has no lengths or precisions, and a few details are approximate)
async function overlay(db) {
  const got = await shapeOf(db)
  const col = new Map(got.columns.map(c => [c.t + '.' + c.c, c]))
  const chk = new Set(got.checks.map(c => c.t + '.' + c.n))
  const failed = []
  const run = async sql => { try { await db.exec(sql) } catch (e) { failed.push(sql + ' -> ' + e.message) } }
  for (const [t, c, type, nn] of SHAPE.columns) {
    const g = col.get(t + '.' + c)
    if (!g || t.startsWith('auth.') || t.startsWith('storage.')) continue
    if (g.ty.replace(/^public\./, '') !== type.replace(/^public\./, '')) await run(`ALTER TABLE ${ident(t)} ALTER COLUMN "${c}" TYPE ${type} USING "${c}"::${type}`)
    if (g.nn !== nn) await run(`ALTER TABLE ${ident(t)} ALTER COLUMN "${c}" ${nn ? 'SET' : 'DROP'} NOT NULL`)
  }
  for (const [t, n, def] of SHAPE.checks) if (!chk.has(t + '.' + n)) await run(`ALTER TABLE ${ident(t)} ADD CONSTRAINT "${n}" ${def.replace(/ NOT VALID$/, '')} NOT VALID`)
  return failed
}

// `target`: a real Postgres connection (an empty database) for the two-connection tests; default: a new, empty database (PGlite, or with TEST_PG_URL a real one).
// `before(file, db)`: called before each already-live migration is applied (to dry-run its rehearsal where it was meant to run).
export async function buildLiveDb({ seed = true, target, before } = {}) {
  const db = target ?? (process.env.TEST_PG_URL ? await openDb() : new PGlite({ extensions: { pgcrypto, uuid_ossp } }))
  // the CLI's record of what has been applied, as on live (no time column: a release check reads it by name)
  await db.exec('CREATE SCHEMA IF NOT EXISTS supabase_migrations; CREATE TABLE IF NOT EXISTS supabase_migrations.schema_migrations (version text PRIMARY KEY, statements text[], name text)')
  const authCols = SHAPE.columns.filter(r => r[0] === 'auth.users')
  // auth.users: live columns; defaults and NOT NULL only where a rehearsal could meet them
  const authDdl = authCols.map(([, c, type, nn]) => `"${c}" ${/^(uuid|text|boolean|jsonb|smallint|integer|timestamp with time zone|character varying(\(\d+\))?)$/.test(type) ? type : 'text'}${c === 'id' ? ' PRIMARY KEY' : ''}${c === 'is_sso_user' || c === 'is_anonymous' ? ' DEFAULT false' : ''}${nn ? ' NOT NULL' : ''}`).join(', ')
  await db.exec(`DO $r$ DECLARE r text; BEGIN
      FOREACH r IN ARRAY ARRAY['anon', 'authenticated', 'service_role', 'supabase_auth_admin'] LOOP
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('CREATE ROLE %I', r); END IF;
      END LOOP;
      ALTER ROLE service_role BYPASSRLS;
    END $r$;
    CREATE SCHEMA auth; CREATE SCHEMA extensions; CREATE SCHEMA storage; CREATE PUBLICATION supabase_realtime;
    CREATE SCHEMA cron;
    CREATE TABLE cron.job(jobid bigint generated always as identity primary key, jobname text, schedule text, command text, nodename text default 'localhost', nodeport int default 5432, database text default 'postgres', username text default 'postgres', active boolean default true);
    CREATE FUNCTION cron.schedule(p_name text, p_schedule text, p_command text) RETURNS bigint LANGUAGE sql AS $$
      WITH gone AS (DELETE FROM cron.job WHERE jobname = p_name) INSERT INTO cron.job(jobname, schedule, command) VALUES (p_name, p_schedule, p_command) RETURNING jobid $$;
    CREATE FUNCTION cron.alter_job(job_id bigint, schedule text DEFAULT NULL) RETURNS void LANGUAGE sql AS $$ UPDATE cron.job j SET schedule = coalesce($2, j.schedule) WHERE j.jobid = $1 $$;
    CREATE FUNCTION cron.unschedule(p_name text) RETURNS boolean LANGUAGE sql AS $$ WITH gone AS (DELETE FROM cron.job WHERE jobname = p_name RETURNING 1) SELECT EXISTS (SELECT 1 FROM gone) $$;
    CREATE EXTENSION pgcrypto SCHEMA extensions; CREATE EXTENSION "uuid-ossp" SCHEMA extensions;
    CREATE TABLE auth.users (${authDdl});
    CREATE TABLE auth.sessions(id uuid default gen_random_uuid(), user_id uuid references auth.users on delete cascade);
    CREATE TABLE auth.identities(id uuid default gen_random_uuid(), user_id uuid references auth.users on delete cascade, provider text);
    CREATE TABLE auth.mfa_factors(id uuid default gen_random_uuid(), user_id uuid references auth.users on delete cascade);
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''), (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'))::uuid $$;
    CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ select coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'))::text $$;
    CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''),'{}')::jsonb $$;
    CREATE TABLE storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[], versioning_status text not null default 'DISABLED');
    -- storage.objects exactly as live has it (supabase/tests/fixtures/storage-objects-live-shape.md). The unique indexes on (bucket_id, name) are PARTIAL.
    CREATE TABLE storage.objects(id uuid not null default gen_random_uuid() constraint objects_pkey primary key,
      bucket_id text constraint "objects_bucketId_fkey" references storage.buckets(id), name text, owner uuid,
      created_at timestamptz default now(), updated_at timestamptz default now(), last_accessed_at timestamptz default now(), metadata jsonb,
      path_tokens text[] generated always as (string_to_array(name, '/')) stored, version text, owner_id text, user_metadata jsonb,
      archived_at timestamptz, is_delete_marker boolean not null default false, is_versioned boolean not null default false);
    CREATE INDEX idx_objects_bucket_id_name ON storage.objects (bucket_id, name COLLATE "C");
    CREATE INDEX idx_objects_bucket_id_name_lower ON storage.objects (bucket_id, lower(name) COLLATE "C");
    CREATE UNIQUE INDEX idx_objects_current_version ON storage.objects (bucket_id, name COLLATE "C") WHERE (archived_at IS NULL);
    CREATE INDEX idx_objects_delete_markers ON storage.objects (bucket_id, name COLLATE "C") WHERE is_delete_marker;
    CREATE UNIQUE INDEX idx_objects_null_version ON storage.objects (bucket_id, name COLLATE "C") WHERE (NOT is_versioned);
    CREATE INDEX name_prefix_search ON storage.objects (name text_pattern_ops);
    CREATE INDEX objects_archived_due_idx ON storage.objects (bucket_id, archived_at, name COLLATE "C") INCLUDE (id, version, is_delete_marker) WHERE (archived_at IS NOT NULL);
    CREATE UNIQUE INDEX objects_archived_order_uq ON storage.objects (bucket_id, name COLLATE "C", archived_at) WHERE (archived_at IS NOT NULL);
    CREATE UNIQUE INDEX objects_bucket_id_name_version_key ON storage.objects (bucket_id, name COLLATE "C", version) NULLS NOT DISTINCT;
    CREATE FUNCTION storage.protect_delete() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF COALESCE(current_setting('storage.allow_delete_query', true), 'false') != 'true' THEN
        RAISE EXCEPTION 'Direct deletion from storage tables is not allowed. Use the Storage API instead.' USING ERRCODE = '42501';
      END IF;
      RETURN NULL;
    END $$;
    CREATE FUNCTION storage.update_updated_at_column() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.updated_at = now(); RETURN NEW; END $$;
    CREATE TRIGGER protect_objects_delete BEFORE DELETE ON storage.objects FOR EACH STATEMENT EXECUTE FUNCTION storage.protect_delete();
    CREATE TRIGGER update_objects_updated_at BEFORE UPDATE ON storage.objects FOR EACH ROW EXECUTE FUNCTION storage.update_updated_at_column();
    ALTER TABLE storage.buckets ENABLE ROW LEVEL SECURITY;
    ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
    CREATE FUNCTION storage.foldername(name text) RETURNS text[] LANGUAGE sql IMMUTABLE AS $$ select (string_to_array(name,'/'))[1:array_length(string_to_array(name,'/'),1)-1] $$;
    GRANT USAGE ON SCHEMA public, auth, storage, extensions TO anon, authenticated, service_role;
    GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA auth, storage TO anon, authenticated, service_role;
    GRANT SELECT, INSERT, UPDATE, DELETE ON storage.objects, storage.buckets TO anon, authenticated;
    GRANT ALL ON storage.objects, storage.buckets TO service_role;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;
    SET check_function_bodies = off; SET search_path = public, extensions;`)
  const problems = []
  // a column default the schema file needs before the functions file defines it (the real body replaces this one)
  await db.exec(`CREATE FUNCTION public.generate_invitation_code() RETURNS text LANGUAGE sql AS $$ select 'x'::text $$`)
  for (const part of ['schema', 'functions', 'constraints_indexes', 'triggers', 'policies', 'grants', 'storage']) {
    let sql = read(`baseline/20261221000000_baseline_${part}.sql`)
    if (part === 'triggers') sql = sql.replace(/^CREATE TRIGGER [^\n]* ON storage\.[^\n]*$/gm, '') // storage's own internals
    // the constraints file repeats the primary keys the schema file already made, so it goes statement by statement
    const chunks = part === 'constraints_indexes' ? sql.split(/;\s*$/m).filter(x => x.replace(/^\s*--.*$/gm, '').trim()) : [sql]
    for (const c of chunks) {
      try { await db.exec('SET check_function_bodies = off; ' + c) } catch (e) { if (!(part === 'constraints_indexes' && /already exists|multiple primary keys/.test(e.message))) problems.push(`baseline ${part}: ${e.message}`) }
    }
  }
  await db.exec('SET search_path = public, extensions')
  // the scheduled job a second-release rehearsal looks for (name and time as live; the command is not copied)
  await db.exec(`SELECT cron.schedule('auto-chase-daily', '0 9 * * *', 'SELECT 1')`)
  if (seed) await seedLive(db)
  for (const f of migrations().filter(f => f >= '20261221' && f.slice(0, 14) <= LIVE_NEWEST)) {
    if (before) await before(f, db)
    try { await db.exec(`BEGIN;\n${read('migrations/' + f)}\n;COMMIT;`) } catch (e) { problems.push(`${f}: ${e.message}`); await db.exec('ROLLBACK').catch(() => {}) }
    await db.exec('RESET ROLE; SET search_path = public, extensions')
  }
  problems.push(...await overlay(db))
  return { db, problems }
}

// the shape of live's data that the rehearsals rely on: the two private test trips, a site admin, and people who are on neither
export async function seedLive(db) {
  const person = (id, i) => db.query(`insert into auth.users(id, email) values ($1, $2)`, [id, `seed-${i}@invalid.example`])
  await person(ADMIN, 'admin')
  await db.exec(`alter table public.users disable trigger user; update public.users set role = 'admin', full_name = 'Seed Admin', first_name = 'Admin' where id = '${ADMIN}'; alter table public.users enable trigger user`)
  await person(U(200), 'test-participant')
  for (let i = 201; i <= 212; i++) await person(U(i), i)
  await db.exec(`insert into public.trips(id, name, location, created_by, start_date, end_date, base_currency) values
      ('${TEST_TRIP}', 'Seed planning trip', 'nowhere', '${ADMIN}', current_date + 40, current_date + 44, 'GBP'),
      ('${FINISHED_TRIP}', 'Seed finished trip', 'nowhere', '${ADMIN}', current_date - 300, current_date - 296, 'GBP');
    insert into public.trip_participants(trip_id, user_id, role) values ('${TEST_TRIP}', '${ADMIN}', 'organizer'), ('${FINISHED_TRIP}', '${ADMIN}', 'organizer') on conflict (trip_id, user_id) do update set role = 'organizer';
    insert into public.trip_participants(trip_id, user_id, role) values ('${FINISHED_TRIP}', '${U(200)}', 'participant') on conflict do nothing;
    update public.trips set status = 'trip_completed' where id = '${FINISHED_TRIP}';`)
}

// run a rehearsal file the way the SQL editor does: it must end in an error that starts with REHEARSAL PASS, and leave nothing behind
export async function rehearse(db, file) {
  let msg = null
  try { await db.exec(read('rehearsal/' + file)) } catch (e) { msg = e.message }
  await db.exec('ROLLBACK').catch(() => {})
  await db.exec('RESET ROLE; SET search_path = public, extensions')
  return msg
}
