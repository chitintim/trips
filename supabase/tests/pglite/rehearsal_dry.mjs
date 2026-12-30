// Generated-suite header: assembled with the other parts by run.mjs into ONE module (the checks share their variables).
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { ROOT, M, U, T, T2, bootstrapBase, oldFreezeSrc } from '../lib/base.mjs'
import { openDb } from '../lib/openDb.mjs'

const MIG1 = M + '20261124090000_receipt_claims_v2.sql'
const MIG2 = M + '20261126090000_receipt_deadline_tokens.sql'
const MIG3 = M + '20261128090000_freeze_enforcement.sql'
const MIG4 = M + '20261128100000_own_claims_rpc.sql'
const db = await openDb()
let pass = 0, fail = 0
const ok = (label, cond, extra) => { if (cond) { pass++ } else { fail++; console.log('FAIL', label, extra !== undefined ? JSON.stringify(extra) : '') } }
const eq = (label, a, b) => ok(label, JSON.stringify(a) === JSON.stringify(b), { got: a, want: b })
const jsMd5 = t => crypto.createHash('md5').update(t, 'utf8').digest('hex')
const extractBody = b => b.slice(b.indexOf('AS $$') + 5, b.lastIndexOf('$$;'))
// u: a number = that signed-in person; null = no JWT at all; 'svc' = the service role (no sub); 'anon'
const jwt = async u => {
  const sub = typeof u === 'number' ? U(u) : ''
  const role = typeof u === 'number' ? 'authenticated' : u === 'svc' ? 'service_role' : u === 'anon' ? 'anon' : ''
  await db.query(`select set_config('request.jwt.claim.sub',$1,false), set_config('request.jwt.claim.role','',false), set_config('request.jwt.claims',$2,false)`, [sub, role ? JSON.stringify(sub ? { sub, role } : { role }) : ''])
}
// "Clients" are real: a number runs the statement as the non-superuser role `authenticated` (RLS applies, current_user is authenticated, so every client-only guard runs);
// 'anon' as anon; 'svc' as service_role (BYPASSRLS, like Supabase); null = no JWT, as the table owner (superuser) for fixtures and "no user" calls.
const as = async (u, sql, params) => {
  await jwt(u)
  const role = typeof u === 'number' ? 'authenticated' : u === 'anon' ? 'anon' : u === 'svc' ? 'service_role' : null
  if (!role) return db.query(sql, params)
  await db.exec(`SET ROLE ${role}`)
  try { return await db.query(sql, params) } finally { await db.exec('RESET ROLE') }
}
const call = async (u, sql, params) => { try { return { r: (await as(u, sql, params)).rows[0] } } catch (e) { return { e } } }
const fails = async (label, u, sql, params, want = {}) => {
  const x = await call(u, sql, params)
  if (!x.e) { ok(label + ' (should have failed)', false, x.r); return }
  if (want.hint) eq(label + ' hint', x.e.hint, want.hint)
  if (want.msg) ok(label + ' msg', x.e.message.includes(want.msg), x.e.message)
  if (want.code) eq(label + ' code', x.e.code, want.code)
  if (!want.hint && !want.msg && !want.code) pass++
}
const exec = (u, sql, params) => as(u, sql, params)
const SET = (u, eid, claims) => call(u, `select set_receipt_claims($1,$2::jsonb) j`, [eid, JSON.stringify(claims)])
const SHARE = (u, eid, mode, who = null, prev = false) => call(u, `select share_receipt_leftovers($1,$2,$3,$4) j`, [eid, mode, who, prev])
await bootstrapBase(db)
{
  const oldFreeze = oldFreezeSrc()
  const fsrc = s => { const a = s.indexOf('CREATE OR REPLACE FUNCTION public.freeze_settlements('); const u = s.indexOf('CREATE OR REPLACE FUNCTION public.unfreeze_settlements('); return s.slice(a, u >= 0 ? u : s.indexOf('$$;', s.indexOf('AS $$', a) + 5) + 3).trimEnd() }
  const cur = (await db.query(`select md5(prosrc) m from pg_proc where proname='freeze_settlements'`)).rows[0]
  eq('old freeze md5: file text == pg prosrc', jsMd5(extractBody(fsrc(oldFreeze))), cur.m)
}

// ---- fixtures -------------------------------------------------------------------------------------------------------
const mkExpense = async ({ trip = T, payer = 2, amount, currency = 'EUR', desc, itemised = true, status = 'unallocated', tagged = null, lines = [] }) => {
  const id = (await db.query(`insert into expenses(trip_id,paid_by,amount,currency,description,status,ai_parsed,participant_ids) values ($1,$2,$3,$4,$5,$6,$7,$8) returning id`,
    [trip, U(payer), amount, currency, desc, status, itemised, tagged ? tagged.map(U) : null])).rows[0].id
  const ids = []
  let n = 0
  for (const [name, qty, total] of lines) {
    ids.push((await db.query(`insert into expense_line_items(expense_id,name_original,quantity,unit_price,subtotal,total_amount,line_number) values ($1,$2,$3,$4,$5,$5,$6) returning id`, [id, name, qty, total / qty, total, ++n])).rows[0].id)
  }
  return { id, lines: ids }
}
const claimRows = async eid => (await db.query(`select line_item_id l, user_id::text u, quantity_claimed::float q, amount_owed::float a, source s, created_by::text cb, leftover_quantity::float lq, leftover_amount::float la from expense_item_claims where expense_id=$1 order by line_item_id, user_id, source`, [eid])).rows
const statusOf = async eid => (await db.query(`select status::text s from expenses where id=$1`, [eid])).rows[0].s
const lineSums = async eid => (await db.query(`select li.line_number n, li.total_amount::float t, li.quantity::float qty, coalesce(sum(c.amount_owed),0)::float a, coalesce(sum(c.quantity_claimed),0)::float q from expense_line_items li left join expense_item_claims c on c.line_item_id=li.id where li.expense_id=$1 group by li.id order by li.line_number`, [eid])).rows
const near = (a, b) => Math.abs(a - b) < 1e-9
const cents = x => Math.round(x * 100)

await db.exec(fs.readFileSync(MIG1, 'utf8'))
if (process.env.REH_FILE && !process.env.REH_FILE.startsWith('20261124') && !process.env.REH_FILE.startsWith('20261126')) await db.exec(fs.readFileSync(MIG2, 'utf8'))
if (process.env.REH_FILE && (process.env.REH_FILE.startsWith('20261129') || process.env.REH_FILE.startsWith('20261130'))) { await db.exec(fs.readFileSync(M + '20261128090000_freeze_enforcement.sql', 'utf8')); await db.exec(fs.readFileSync(M + '20261128100000_own_claims_rpc.sql', 'utf8')) }   // chat rehearsal starts from the LIVE phase-4 state   // phase-4 rehearsals start from the LIVE phase-2 state     // LIVE since 2026-11-17
if (process.env.REH_FILE && process.env.REH_FILE.startsWith('20261130')) for (const f of ['20261129090000_chat_actions.sql', '20261129100000_chat_private_threads.sql', '20261129110000_admin_ai_usage.sql']) await db.exec(fs.readFileSync(M + f, 'utf8'))   // chat-settings rehearsal starts from the LIVE trip-chat state (applied 2026-11-18)
// REH_PRE = comma-separated migration file names applied (for real) BEFORE the rehearsal runs: on live the rehearsal of each wave-1 migration is run after the earlier ones are applied and
// recorded (order B, C, H, E, D), so the chain suite proves each rehearsal still passes on top of its predecessors. (B, the API surface migration, needs the live-shape stub of its own part, so it is not in this chain.)
if (process.env.REH_PRE) {
  const pre = process.env.REH_PRE.split(',').filter(Boolean)
  if (pre.some(f => f.startsWith('20261221120000'))) for (const f of ['20261128090000_freeze_enforcement.sql', '20261128100000_own_claims_rpc.sql']) await db.exec(fs.readFileSync(M + f, 'utf8'))   // the freeze and own-claims migrations are live before wave 1
  if (pre.some(f => f.startsWith('20261221120000'))) await db.exec(`ALTER TABLE expense_splits ADD CONSTRAINT expense_splits_expense_id_user_id_key UNIQUE (expense_id, user_id); ALTER TABLE expenses ALTER COLUMN amount TYPE numeric, ALTER COLUMN base_currency_amount TYPE numeric, ALTER COLUMN fx_rate TYPE numeric`)
  for (const f of pre) await db.exec(fs.readFileSync(M + f, 'utf8'))
}
const TT = 'be551bc4-a524-4b6a-a0c9-b74a7168ced4'
await db.query(`insert into trips(id,name,created_by,base_currency, location) values ($1,'TEST payment email - delete me',$2,'GBP', 'nowhere')`, [TT, U(1)])
// the chat-settings rehearsal mirrors the LIVE shape that once broke it: the test trip's only organiser is the site admin (U(10)) plus one plain participant
// the own-travel rehearsal needs the live test-trip dates (it refuses a trip with none); users 3.. are not on the trip, so it finds its three people
const ownTravel = !!process.env.REH_FILE && process.env.REH_FILE.startsWith('20261201')
if (ownTravel) await db.query(`update trips set start_date='2026-12-10', end_date='2026-12-11' where id=$1`, [TT])
const chatSettings = !!process.env.REH_FILE && process.env.REH_FILE.startsWith('20261130')
await db.query(`insert into trip_participants(trip_id,user_id,role,active) values ($1,$2,'organizer',true),($1,$3,'participant',true)`, [TT, U(chatSettings ? 10 : 1), U(2)])
if (process.env.FROZEN) await db.query(`update trips set settlement_snapshot='{"transactions":[]}' where id=$1`, [TT])
await db.query(`insert into notifications(trip_id,user_id,kind,dedupe_key) values ($1,$2,'action_due_7d','existing:1')`, [TT, U(1)])
// The ledger rehearsal sweeps EVERY trip, and live has a frozen trip whose ledger is a few pence out (rounding from before ledger v2): the check must accept the wrapper's 0 there,
// and still demand the exact ledger for a person outside the tolerance. GBP trip, one EUR 30.00 expense at 0.85 split three ways (850p each), one GBP 5.00 expense:
// U(2) paid 2p short, U(3) 2p over (both within the tolerance of 2); U(4) still owes 500p and U(1) is owed it (both outside).
if (process.env.REH_FILE?.startsWith('20261221130000')) {
  const F = 'f0f0f0f0-0000-4000-8000-000000000001'
  await db.query(`insert into trips(id,name,created_by,base_currency, location) values ($1,'frozen with rounding drift',$2,'GBP', 'nowhere')`, [F, U(1)])
  for (const [amount, currency, rate, who] of [[30, 'EUR', 0.85, [1, 2, 3]], [10, 'GBP', null, [1, 4]]]) {
    const id = (await db.query(`insert into expenses(trip_id,paid_by,amount,currency,description,fx_rate) values ($1,$2,$3,$4,'drift fixture',$5) returning id`, [F, U(1), amount, currency, rate])).rows[0].id
    for (const u of who) await db.query(`insert into expense_splits(expense_id,user_id,amount) values ($1,$2,$3)`, [id, U(u), amount / who.length])
  }
  for (const [from, amount] of [[2, 8.48], [3, 8.52]]) await db.query(`insert into settlements(trip_id,from_user_id,to_user_id,amount,currency,status,settled_at,created_by) values ($1,$2,$3,$4,'GBP','confirmed',now(),$2)`, [F, U(from), U(1), amount])
  await db.query(`update trips set settlement_snapshot='{"transactions":[]}' where id=$1`, [F])
}
const snap = async () => JSON.stringify([
  (await db.query(`select (select count(*) from expenses) e, (select count(*) from expense_line_items) li, (select count(*) from expense_item_claims) c, (select count(*) from activity_feed) a, (select count(*) from notifications) n, (select settlement_snapshot is not null from trips where id='${TT}') frozen`)).rows[0],
  (await db.query(`select count(*)::int n, md5(string_agg(proname||pg_get_function_identity_arguments(oid)||md5(prosrc), ',' order by proname, oid::text)) m from pg_proc where pronamespace='public'::regnamespace`)).rows[0],
  (await db.query(`select string_agg(table_name||'.'||column_name, ',' order by table_name, column_name) c from information_schema.columns where table_schema='public'`)).rows[0],
  (await db.query(`select string_agg(tgname, ',' order by tgname) t from pg_trigger where not tgisinternal`)).rows[0],
  (await db.query(`select string_agg(conname, ',' order by conname) c from pg_constraint where connamespace='public'::regnamespace`)).rows[0],
  (await db.query(`select string_agg(relname, ',' order by relname) t from pg_class where relnamespace='public'::regnamespace`)).rows[0],
  (await db.query(`select count(*)::int n from pg_policies`)).rows[0],
  (await db.query(`select to_regclass('pg_temp._rehearsal') is null as no_temp`)).rows[0],
])
const ownTravelState = async () => (await db.query(`select (select count(*)::int from trip_timeline_events) ev, (select count(*)::int from trip_participants) tp, (select count(*)::int from pg_proc where pronamespace='public'::regnamespace and proname in ('set_my_travel','save_my_plan_item')) fns`)).rows[0]
const snapBefore = await snap()
const otBefore = ownTravel ? await ownTravelState() : null
const script = fs.readFileSync(process.env.REH ?? path.join(ROOT, 'supabase/rehearsal/' + (process.env.REH_FILE ?? '20261126090000_receipt_deadline_rehearsal.sql')), 'utf8')
let msg = null
try { await db.exec(script) } catch (e) { msg = e.message }
try { await db.exec('ROLLBACK') } catch {}
console.log('MESSAGE LENGTH', msg?.length)
console.log(msg)
ok('ends in a REHEARSAL error', !!msg && msg.startsWith('REHEARSAL'))
ok('reports PASS', !!msg && msg.startsWith('REHEARSAL PASS'))
ok('message under ~6,200 chars', !!msg && msg.length < 6300, msg?.length)
const snapAfter = await snap()
ok('nothing left behind (rows, functions, columns, tables, triggers, constraints, policies, frozen flag)', snapBefore === snapAfter, snapBefore === snapAfter ? '' : { snapBefore, snapAfter })
if (ownTravel) {
  const otAfter = await ownTravelState()
  eq('own travel: no timeline events left, participants unchanged, both functions still absent', otAfter, otBefore)
  eq('own travel: the harness started without the two functions', otBefore.fns, 0)
}
console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
