// Dry-run of supabase/rehearsal/20261221120000_save_expense_rehearsal.sql on pglite: the rehearsal must end in "REHEARSAL PASS", stay under the dashboard's message size, and leave NOTHING behind.
// Starts from the LIVE state the migration is applied on (phase 1-4 receipt / freeze migrations applied, the live splits key, plain-numeric money columns) and the live test-trip shape
// (the site admin as its only organiser, plus one participant). Run: node supabase/tests/pglite/run.mjs rehearsalsaveexpense
import fs from 'node:fs'
import path from 'node:path'
import { ROOT, M, U, bootstrapBase } from '../lib/base.mjs'
import { openDb } from '../lib/openDb.mjs'

const db = await openDb()
let pass = 0, fail = 0
const ok = (label, cond, extra) => { if (cond) { pass++ } else { fail++; console.log('FAIL', label, extra !== undefined ? JSON.stringify(extra) : '') } }
await bootstrapBase(db)
for (const f of ['20261124090000_receipt_claims_v2.sql', '20261126090000_receipt_deadline_tokens.sql', '20261128090000_freeze_enforcement.sql', '20261128100000_own_claims_rpc.sql']) await db.exec(fs.readFileSync(M + f, 'utf8'))
await db.exec(`ALTER TABLE expense_splits ADD CONSTRAINT expense_splits_expense_id_user_id_key UNIQUE (expense_id, user_id);
  ALTER TABLE expenses ALTER COLUMN amount TYPE numeric, ALTER COLUMN base_currency_amount TYPE numeric, ALTER COLUMN fx_rate TYPE numeric`)
// REH_PRE: wave-1 migrations applied before this rehearsal (on live the earlier ones are applied first: order B, C, H, E, D)
for (const f of (process.env.REH_PRE ?? '').split(',').filter(Boolean)) await db.exec(fs.readFileSync(M + f, 'utf8'))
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
const script = fs.readFileSync(path.join(ROOT, 'supabase/rehearsal/20261221120000_save_expense_rehearsal.sql'), 'utf8')
let msg = null
try { await db.exec(script) } catch (e) { msg = e.message }
try { await db.exec('ROLLBACK') } catch {}
console.log('MESSAGE LENGTH', msg?.length)
console.log(msg)
ok('ends in a REHEARSAL error', !!msg && msg.startsWith('REHEARSAL'))
ok('reports PASS', !!msg && msg.startsWith('REHEARSAL PASS'))
ok('message under ~6,200 chars', !!msg && msg.length < 6300, msg?.length)
ok('nothing left behind (rows, functions, columns, tables, triggers, constraints, policies)', before === await snap())
console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
