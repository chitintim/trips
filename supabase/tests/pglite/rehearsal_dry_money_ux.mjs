// Dry-run of supabase/rehearsal/20261222180000_money_ux_rehearsal.sql on pglite: the rehearsal must end in "REHEARSAL PASS", stay under the dashboard's message size, and leave NOTHING behind.
// Also proves the rollback file (20261222180000_money_ux_rollback.sql) on a second database: after migration + rollback the two replaced function bodies are back and the new functions are gone.
// Start state = what live is in before this migration: phase 1-4 migrations, the live splits key, plain-numeric money columns, then REH_PRE (wave-1 C, H, E, D) and the one object of B this migration needs.
// Run: node supabase/tests/pglite/run.mjs rehearsalmoneyux   (REH_PRE is set there)   or   REH_PRE=... node supabase/tests/pglite/rehearsal_dry_money_ux.mjs
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { ROOT, M, U, bootstrapBase } from '../lib/base.mjs'
import { openDb } from '../lib/openDb.mjs'

const REH_PRE = process.env.REH_PRE || '20261221100000_ai_budget.sql,20261221110000_time_zones.sql,20261221120000_save_expense.sql,20261221130000_ledger_v2.sql'
const md5 = t => crypto.createHash('md5').update(t, 'utf8').digest('hex')
let pass = 0, fail = 0
const ok = (label, cond, extra) => { if (cond) { pass++ } else { fail++; console.log('FAIL', label, extra !== undefined ? JSON.stringify(extra) : '') } }

// _trip_frozen_raw as live has it since B (api surface), copied from the B migration text
const migB = fs.readFileSync(M + '20261221090000_api_surface_hardening.sql', 'utf8')
const fa = migB.indexOf('CREATE OR REPLACE FUNCTION public._trip_frozen_raw(')
const frozenRaw = migB.slice(fa, migB.indexOf('$$;', migB.indexOf('AS $$', fa) + 5) + 3)

async function liveState() {
  const db = await openDb()
  await bootstrapBase(db)
  for (const f of ['20261124090000_receipt_claims_v2.sql', '20261126090000_receipt_deadline_tokens.sql', '20261128090000_freeze_enforcement.sql', '20261128100000_own_claims_rpc.sql']) await db.exec(fs.readFileSync(M + f, 'utf8'))
  await db.exec(`ALTER TABLE expense_splits ADD CONSTRAINT expense_splits_expense_id_user_id_key UNIQUE (expense_id, user_id);
    ALTER TABLE expense_splits ALTER COLUMN amount TYPE numeric(10,2), ALTER COLUMN base_currency_amount TYPE numeric(10,2);
    ALTER TABLE settlements ALTER COLUMN amount TYPE numeric(10,2)`)   // money is numeric(10,2) on live
  // settlement_carryovers is a live-only table (no repo migration): the stub the ledger part uses
  await db.exec(`CREATE TABLE IF NOT EXISTS settlement_carryovers (id uuid primary key default gen_random_uuid(), trip_id uuid not null references trips(id) on delete cascade, source_trip_id uuid not null references trips(id) on delete cascade,
    from_user_id uuid not null references users(id), to_user_id uuid not null references users(id), amount numeric not null, currency text not null, created_by uuid not null references users(id), created_at timestamptz not null default now(),
    constraint settlement_carryovers_different_users check (from_user_id <> to_user_id), constraint settlement_carryovers_amount_check check (amount > 0), constraint settlement_carryovers_different_trips check (trip_id <> source_trip_id));
    GRANT ALL ON settlement_carryovers TO anon, authenticated, service_role;
    ALTER TABLE expense_item_claims ALTER COLUMN amount_owed TYPE numeric;
    ALTER TABLE expense_line_items ALTER COLUMN unit_price TYPE numeric, ALTER COLUMN subtotal TYPE numeric, ALTER COLUMN total_amount TYPE numeric`)
  // the live pre-ledger body of the balance function (from the repo migration that created it), as the ledger part does
  { const m16 = fs.readFileSync(M + '20261116130000_guard_participant_removal.sql', 'utf8'); const a = m16.indexOf('CREATE OR REPLACE FUNCTION public.trip_participant_balance_minor'); await db.exec(m16.slice(a, m16.indexOf('$$;', m16.indexOf('AS $$', a) + 5) + 3)) }
  for (const f of REH_PRE.split(',').filter(Boolean)) await db.exec(fs.readFileSync(M + f, 'utf8'))
  await db.exec(frozenRaw)   // the only part of B this migration reads (is_trip_participant / is_trip_organizer / _settlement_can_manage come from the base)
  return db
}

// ---------------- 1. the rehearsal -------------------------------------------------------------------------------------------------------------------------
{
  const db = await liveState()
  const TT = 'be551bc4-a524-4b6a-a0c9-b74a7168ced4'
  await db.query(`insert into trips(id,name,created_by,base_currency, location) values ($1,'TEST payment email - delete me',$2,'GBP', 'nowhere')`, [TT, U(1)])
  await db.query(`insert into trip_participants(trip_id,user_id,role,active) values ($1,$2,'organizer',true),($1,$3,'participant',true)`, [TT, U(10), U(2)])
  await db.query(`insert into notifications(trip_id,user_id,kind,dedupe_key) values ($1,$2,'action_due_7d','existing:1')`, [TT, U(1)])
  const snap = async () => JSON.stringify([
    (await db.query(`select (select count(*) from expenses) e, (select count(*) from expense_splits) s, (select count(*) from settlements) st, (select count(*) from expense_history) h, (select count(*) from activity_feed) a, (select count(*) from notifications) n, (select count(*) from trip_participants) tp`)).rows[0],
    (await db.query(`select count(*)::int n, md5(string_agg(proname||pg_get_function_identity_arguments(oid)||md5(prosrc), ',' order by proname, oid::text)) m from pg_proc where pronamespace='public'::regnamespace`)).rows[0],
    (await db.query(`select string_agg(table_name||'.'||column_name, ',' order by table_name, column_name) c from information_schema.columns where table_schema='public'`)).rows[0],
    (await db.query(`select string_agg(tgname, ',' order by tgname) t from pg_trigger where not tgisinternal`)).rows[0],
    (await db.query(`select string_agg(conname, ',' order by conname) c from pg_constraint where connamespace='public'::regnamespace`)).rows[0],
    (await db.query(`select string_agg(relname, ',' order by relname) t from pg_class where relnamespace='public'::regnamespace`)).rows[0],
    (await db.query(`select count(*)::int n from pg_policies`)).rows[0],
    (await db.query(`select to_regclass('pg_temp._rehearsal') is null as no_temp`)).rows[0],
  ])
  const before = await snap()
  const script = fs.readFileSync(path.join(ROOT, 'supabase/rehearsal/20261222180000_money_ux_rehearsal.sql'), 'utf8')
  let msg = null
  try { await db.exec(script) } catch (e) { msg = e.message }
  try { await db.exec('ROLLBACK') } catch {}
  console.log('MESSAGE LENGTH', msg?.length)
  console.log(msg)
  ok('ends in a REHEARSAL error', !!msg && msg.startsWith('REHEARSAL'))
  ok('reports PASS', !!msg && msg.startsWith('REHEARSAL PASS'))
  ok('message under ~6,200 chars', !!msg && msg.length < 6300, msg?.length)
  ok('nothing left behind (rows, functions, columns, tables, triggers, constraints, policies)', before === await snap())
}

// ---------------- 2. the rollback file -----------------------------------------------------------------------------------------------------------------------
{
  const db = await liveState()
  const src = async n => (await db.query(`select md5(prosrc) m from pg_proc where proname=$1`, [n])).rows[0]?.m
  const base = fs.readFileSync(path.join(ROOT, 'supabase/baseline/20261221000000_baseline_functions.sql'), 'utf8')
  const a = base.indexOf('CREATE OR REPLACE FUNCTION public.guard_settlement_insert()')
  const g = base.slice(base.indexOf('AS $function$', a) + 13, base.indexOf('$function$;', a))
  const gsi0 = await src('guard_settlement_insert'), lec0 = await src('log_expense_change')
  await db.exec(fs.readFileSync(M + '20261222180000_money_ux.sql', 'utf8'))
  ok('the migration replaced both bodies', (await src('guard_settlement_insert')) !== gsi0 && (await src('log_expense_change')) !== lec0)
  await db.exec(fs.readFileSync(path.join(ROOT, 'supabase/rehearsal/20261222180000_money_ux_rollback.sql'), 'utf8'))
  ok('rollback: log_expense_change is back to its pre-migration body', (await src('log_expense_change')) === lec0)
  ok('rollback: guard_settlement_insert is back to the live (baseline) body', (await src('guard_settlement_insert')) === md5(g), { got: await src('guard_settlement_insert'), want: md5(g) })
  console.log('note: pre-migration guard_settlement_insert in this base equals the baseline body:', gsi0 === md5(g))
  const gone = (await db.query(`select count(*)::int n from pg_proc where pronamespace='public'::regnamespace and proname in ('record_payment','delete_recorded_payment','restore_expense','guard_recorded_payment')`)).rows[0].n
  ok('rollback: the new functions are gone', gone === 0, gone)
  ok('rollback: the new trigger is gone', (await db.query(`select count(*)::int n from pg_trigger where tgname='trigger_guard_recorded_payment'`)).rows[0].n === 0)
  ok('rollback: the data columns and index stay', (await db.query(`select count(*)::int n from information_schema.columns where table_name='settlements' and column_name in ('recorded_adhoc','client_id')`)).rows[0].n === 2
    && (await db.query(`select count(*)::int n from pg_indexes where indexname='settlements_trip_client_id_key'`)).rows[0].n === 1)
  let again = null
  try { await db.exec(fs.readFileSync(path.join(ROOT, 'supabase/rehearsal/20261222180000_money_ux_rollback.sql'), 'utf8')) } catch (e) { again = e.message }
  ok('rollback is re-runnable', again === null, again)
  let reapply = null
  try { await db.exec(fs.readFileSync(M + '20261222180000_money_ux.sql', 'utf8')) } catch (e) { reapply = e.message }
  ok('the migration applies again after a rollback', reapply === null, reapply)
}
console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
