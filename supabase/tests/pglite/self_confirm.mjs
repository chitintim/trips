// NOBODY CONFIRMS THEIR OWN PAYMENT (ruling 182): a second, independent net under the three places the database holds that rule (review 184/6, note 2; the first
// is parts/98zzz9_27_payment_powers.mjs in the phase2 suite). Every expectation here is written out: nothing is read from the functions to decide what should happen.
//   1. record_payment writes a payer's own record as waiting, never confirmed;
//   2. guard_settlement_party_update refuses a change to confirmed by the payer, whoever makes it (the app's function, the table, any database function);
//   3. guard_settlement_insert refuses a payment written down as confirmed by its payer.
// On the live-shaped database with every migration, then again with the money lockdown. An open trip, everybody on it.
import fs from 'node:fs'
import path from 'node:path'
import { ROOT, U } from '../lib/base.mjs'
import { HOTFIX_AT } from '../lib/hotfixAt.mjs'
import { buildLiveDb, migrations, LIVE_NEWEST, ADMIN } from '../lib/liveDb.mjs'

let pass = 0, fail = 0
const ok = (label, cond, extra) => { if (cond) pass++; else { fail++; console.log('FAIL', label, extra === undefined ? '' : JSON.stringify(extra).slice(0, 900)) } }
const eq = (label, got, want) => ok(label, JSON.stringify(got) === JSON.stringify(want), { got, want })
const read = f => fs.readFileSync(path.join(ROOT, 'supabase', f), 'utf8')
const SENTENCE = 'You made this payment, so somebody else has to confirm it: the person who received it, or another organiser.'

const { db, problems } = await buildLiveDb()
eq('the live-shaped database builds', problems, [])
const reset = () => db.exec('RESET ROLE; SET search_path = public, extensions')
const apply = async sql => { try { await db.exec(`BEGIN; SET LOCAL money_lockdown.rehearsal = 'on';\n${HOTFIX_AT}${sql}\n;COMMIT;`); await reset(); return null } catch (e) { await db.exec('ROLLBACK').catch(() => {}); await reset(); return e.message } }
const pending = migrations().filter(f => f.slice(0, 14) > LIVE_NEWEST)
for (const f of pending.filter(f => !f.includes('lockdown'))) eq(`${f} applies`, await apply(read('migrations/' + f)), null)

const claims = async uid => db.query(`select set_config('request.jwt.claims', $1, false), set_config('request.jwt.claim.sub', $2, false), set_config('request.jwt.claim.role', $3, false)`,
  uid ? [JSON.stringify({ sub: uid, role: 'authenticated' }), uid, 'authenticated'] : ['', '', ''])
const own = async (sql, p) => { await reset(); await claims(null); return (await db.query(sql, p)).rows }
const as = async (uid, sql, p) => {
  await reset(); await claims(uid); await db.exec('SET ROLE authenticated')
  try { return { rows: (await db.query(sql, p)).rows } } catch (e) { return { e: e.message, hint: e.hint } } finally { await reset(); await claims(null) }
}
// "any database function": writes as the owner, past row rules and grants, for the signed-in person. Only the guards on the table are left to say no.
await own(`create function public._t_as_a_function(p_sql text) returns void language plpgsql security definer set search_path = public as $f$ begin execute p_sql; end $f$`)
await own(`grant execute on function public._t_as_a_function(text) to authenticated`)
const inAFunction = (uid, sql) => as(uid, `select _t_as_a_function($1)`, [sql])

const [ORG, ORG2, REC, MEM] = [U(201), U(202), U(203), U(204)]
const T = '10000000-0000-0000-0000-000000290001'
await own(`insert into trips(id,name,location,created_by,base_currency,start_date,end_date) values ($1,'own payments','x',$2,'GBP',current_date+30,current_date+33)`, [T, ORG])
for (const [u, role] of [[ORG, 'organizer'], [ORG2, 'organizer'], [REC, 'participant'], [MEM, 'participant'], [ADMIN, 'participant']]) {
  await own(`insert into trip_participants(trip_id,user_id,role) values ($1,$2,$3) on conflict (trip_id,user_id) do update set role = excluded.role, active = true`, [T, u, role])
}
const PAYERS = { 'a participant': MEM, 'an organiser': ORG, 'a site admin on the trip': ADMIN }
// written by the database's owner: a payment from `payer` as it stands before the attempt
const row = async (payer, status) => (await own(`insert into settlements(trip_id,from_user_id,to_user_id,amount,currency,status,created_by,settled_at) values ($1,$2,$3,5,'GBP',$4,$5,now()) returning id::text id`, [T, payer, REC, status, ORG2]))[0].id
const status = async id => (await own('select status from settlements where id=$1', [id]))[0]?.status
const insertSql = (payer, id) => `insert into public.settlements(id,trip_id,from_user_id,to_user_id,amount,currency,status,created_by,settled_at) values ('${id}','${T}','${payer}','${REC}',5,'GBP','confirmed','${payer}',now())`

const guards = async (tag, directWrites) => {
  for (const [who, payer] of Object.entries(PAYERS)) {
    // ---- 1. record_payment
    const r = await as(payer, `select record_payment(p_trip_id => $1, p_to_user => $2, p_amount => 4, p_note => null, p_client_id => gen_random_uuid(), p_confirm_over => true) j`, [T, REC])
    eq(`${tag}: record_payment by the payer, ${who}: recorded, and waiting`, [r.e ?? null, await status(r.rows?.[0]?.j.id)], [null, 'marked_paid'])

    // ---- 2. the update guard
    for (const from of ['marked_paid', 'suggested']) {
      const id = await row(payer, from)
      const viaApp = await as(payer, `select set_payment_status($1,$2,'confirmed')`, [id, from])
      ok(`${tag}: update guard, ${who}, ${from}: the app's call is refused`, viaApp.hint === 'not_allowed', viaApp)
      eq(`${tag}: update guard, ${who}, ${from}: ... and nothing changed`, await status(id), from)
      const viaFunction = await inAFunction(payer, `update public.settlements set status = 'confirmed' where id = '${id}'`)
      eq(`${tag}: update guard, ${who}, ${from}: a database function is refused in the same words`, [viaFunction.e, await status(id)], [SENTENCE, from])
      if (directWrites) {
        await as(payer, `update settlements set status = 'confirmed' where id = $1`, [id])
        eq(`${tag}: update guard, ${who}, ${from}: writing the table changes nothing`, await status(id), from)
      }
    }

    // ---- 3. the insert guard
    const id = crypto.randomUUID()
    const viaFunction = await inAFunction(payer, insertSql(payer, id))
    eq(`${tag}: insert guard, ${who}: a database function cannot write it down as confirmed`, [viaFunction.e, await status(id)], [SENTENCE, undefined])
    if (directWrites) {
      const direct = await as(payer, insertSql(payer, id))
      eq(`${tag}: insert guard, ${who}: nor can a write into the table`, [!!direct.e, await status(id)], [true, undefined])
    }
  }
  // the guards are not simply refusing everything: the receiver confirms, and another organiser writes it down for them
  const id = await row(MEM, 'marked_paid')
  const got = await as(REC, `select set_payment_status($1,'marked_paid','confirmed')`, [id])
  eq(`${tag}: the receiver confirms`, [got.e ?? null, await status(id)], [null, 'confirmed'])
  const other = crypto.randomUUID()
  const written = await inAFunction(ORG2, insertSql(MEM, other).replace(`'${MEM}',now())`, `'${ORG2}',now())`))
  eq(`${tag}: and an organiser may write down somebody else's as confirmed`, [written.e ?? null, await status(other)], [null, 'confirmed'])
  await own('delete from settlements where trip_id = $1', [T])
}

await guards('every migration', true)
const lockdown = pending.find(f => f.includes('money_lockdown'))
eq('the money lockdown applies', await apply(read('migrations/' + lockdown)), null)
await guards('with the money lockdown', false)

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
