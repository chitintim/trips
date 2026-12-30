// THE LAST STEP OF THE FOURTH BATCH (20261224190000, review 122 B1): the column lockdown of users, on LIVE-SHAPED databases, before and after the money lockdown:
// its gate, pre-flight, rehearsal, what a signed-in person can still read, the old-client and new-client probes, the old write probe (what breaks), rollback and apply again.
import fs from 'node:fs'
import path from 'node:path'
import { ROOT, U } from '../lib/base.mjs'
import { buildLiveDb, migrations, rehearse, LIVE_NEWEST, ADMIN } from '../lib/liveDb.mjs'
import { HOTFIX_AT } from '../lib/hotfixAt.mjs'
// A date written out goes stale: trips here are still to come whenever the suite runs (and May keeps London on summer time).
const NEXT_YEAR = new Date().getUTCFullYear() + 1

let pass = 0, fail = 0
const ok = (label, cond, extra) => { if (cond) pass++; else { fail++; console.log('FAIL', label, extra === undefined ? '' : JSON.stringify(extra).slice(0, 900)) } }
const eq = (label, got, want) => ok(label, JSON.stringify(got) === JSON.stringify(want), { got, want })
const read = f => fs.readFileSync(path.join(ROOT, 'supabase', f), 'utf8')
const NAME = '20261224190000_last_step_users_column_lockdown'
const YES = "SET LOCAL users_lockdown.owner_said_yes = 'on';\n"
const sql = read(`migrations/${NAME}.sql`)
const all = migrations().filter(f => f.slice(0, 14) > LIVE_NEWEST)
const money = all.find(f => f.includes('money_lockdown'))

// the batch ends at 24 December; a later migration ships without it and is applied before it here, as on live
eq('lockdown: it is the last migration of the batch', all.filter(f => f.startsWith('202612') && f < '20261225').at(-1), `${NAME}.sql`)

// old.profile.full_save is the probe's own form, `set full_name = full_name, ...`: copying a column onto itself needs the right to read it. The apps send the values themselves (the old-client probe
// shows the old front end's saves working), so it stands for no screen.
const OLD_WRITES_THAT_STOP = ['old.profile.full_save']

for (const moneyFirst of [false, true]) {
  const tag = moneyFirst ? 'after the money lockdown' : 'before the money lockdown'
  const { db: d, problems } = await buildLiveDb()
  eq(`${tag}: builds`, problems, [])
  const reset = () => d.exec('RESET ROLE; SET search_path = public, extensions')
  const apply = async s => { try { await d.exec(`BEGIN; SET LOCAL money_lockdown.rehearsal = 'on';\n${HOTFIX_AT}${s}\n;COMMIT;`); await reset(); return null } catch (e) { await d.exec('ROLLBACK').catch(() => {}); await reset(); return e.message } }
  for (const f of all.filter(f => !f.includes('users_column_lockdown') && (moneyFirst || f !== money))) eq(`${tag}: ${f} applies`, await apply(read('migrations/' + f)), null)
  const claims = async uid => {
    const c = uid ? { sub: uid, role: 'authenticated' } : null
    await d.query(`select set_config('request.jwt.claims', $1, false), set_config('request.jwt.claim.sub', $2, false), set_config('request.jwt.claim.role', $3, false)`, [c ? JSON.stringify(c) : '', c?.sub ?? '', c?.role ?? ''])
  }
  const own = async (s, p) => { await reset(); await claims(null); return (await d.query(s, p)).rows }
  const as = async (uid, s, p) => {
    await reset(); await claims(uid)
    await d.exec(`SET ROLE ${uid === 'anon' ? 'anon' : 'authenticated'}`)
    try { const r = await d.query(s, p); return { r: r.rows[0], rows: r.rows } } catch (e) { return { e } } finally { await reset(); await claims(null) }
  }
  const said = x => x.e ? x.e.hint || x.e.code : 'ok'
  const uuid = () => crypto.randomUUID()
  const P = n => U(200 + n)
  for (let n = 13; n <= 20; n++) await own(`insert into auth.users(id, email) values ($1,$2) on conflict do nothing`, [P(n), `lock-${n}@invalid.example`])
  const catalogue = async () => (await own(`select 'function ' || p.oid::regprocedure::text || ' ' || md5(prosrc) || ' ' || coalesce((select string_agg(x::text, ',' order by x::text) from unnest(proacl) x), '') l from pg_proc p where pronamespace='public'::regnamespace
    union all select 'policy ' || tablename || ' ' || policyname || ' ' || coalesce(qual,'') || coalesce(with_check,'') from pg_policies
    union all select 'grant ' || grantee || ' ' || privilege_type from information_schema.role_table_grants where table_schema='public' and table_name='users' and grantee in ('anon','authenticated')
    union all select 'table ' || tablename from pg_tables where schemaname='public' order by 1`)).map(r => r.l)

  // a trip with an organiser, somebody going, somebody removed, somebody who left, somebody only added
  const t = uuid(), ORG = P(13), GO = P(14), GONE = P(15), LEFT = P(16), ADDED = P(17), OUT = P(18)
  eq(`${tag}: a trip`, said(await as(ORG, `select create_trip_v2($1::jsonb,null,$2) j`, [JSON.stringify({ name: 't', location: 'x', start_date: `${NEXT_YEAR}-05-01`, end_date: `${NEXT_YEAR}-05-04` }), t])), 'ok')
  const code = (await as(ORG, `select code from create_trip_invitation($1)`, [t])).r.code
  for (const u of [GO, GONE, LEFT]) eq(`${tag}: joins`, said(await as(u, `select join_trip_via_link($1) j`, [code])), 'ok')
  // ADDED was on an earlier trip of the organiser's by their own action, and has only been added to this one
  const earlier = uuid()
  await as(ORG, `select create_trip_v2($1::jsonb,null,$2) j`, [JSON.stringify({ name: 'e', location: 'x', start_date: `${NEXT_YEAR}-03-01`, end_date: `${NEXT_YEAR}-03-04` }), earlier])
  eq(`${tag}: joins the earlier trip`, said(await as(ADDED, `select join_trip_via_link($1) j`, [(await as(ORG, `select code from create_trip_invitation($1)`, [earlier])).r.code])), 'ok')
  eq(`${tag}: and is added to this one`, said(await as(ORG, `select add_trip_participant($1,$2)`, [t, ADDED])), 'ok')
  await as(ORG, `update trip_participants set active=false where trip_id=$1 and user_id=$2`, [t, GONE])
  await as(LEFT, `select leave_trip($1)`, [t])
  await as(ORG, `update trip_participants set confirmation_status='confirmed' where trip_id=$1 and user_id=$2`, [t, ORG])
  await own(`update users set full_name = 'Named', payment_details = '{"note":"SORT"}'::jsonb where id = any($1::uuid[])`, [`{${[ORG, GO, GONE, LEFT, ADDED]}}`])
  const named = async (who, of) => (await as(who, `select count(*)::int n from (select id, full_name from users where id = $1) q`, [of])).r?.n

  eq(`${tag}: BEFORE, a removed person and an address are readable (the exposure this closes)`, [await named(GO, GONE), said(await as(GO, `select email from users where id=$1`, [ORG]))], [1, 'ok'])
  const before = await catalogue()
  // the old site's payment writes, and what round 4 touches, keep the outcome their own probes expect, lockdown or not
  const payments = async label => { for (const file of ['payment_write_probe.sql', 'round4_write_probe.sql']) {
    const w = await rehearse(d, file); ok(`${tag}: ${file} ${label}: PROBE PASS`, !!w && w.startsWith('PROBE PASS'), w?.slice(0, 1500)) } }
  const failures = async () => { const w = await rehearse(d, 'third_release_write_probe.sql'); ok(`${tag}: the old write probe ran`, !!w && /^PROBE (PASS|FAIL)/.test(w), w?.slice(0, 900))
    return w.startsWith('PROBE PASS') ? [] : w.slice(w.indexOf(') ') + 2).split(' | ').map(x => x.split(': ')[0]).sort() }
  const failedBefore = await failures()
  await payments('before')
  const pre = (await d.exec(read(`rehearsal/${NAME}_preflight.sql`))).flatMap(r => r.rows ?? [])[0]; await reset()
  ok(`${tag}: the pre-flight says go`, pre?.contact_functions_present && pre.not_yet_applied && pre.private_columns_still_readable && pre.money_lockdown_applied_information_only === moneyFirst, pre)
  const reh = await rehearse(d, `${NAME}_rehearsal.sql`)
  ok(`${tag}: REHEARSAL PASS`, !!reh && reh.startsWith('REHEARSAL PASS'), reh?.slice(0, 900))
  eq(`${tag}: the rehearsal left nothing`, await catalogue(), before)
  ok(`${tag}: it refuses without its own yes`, /needs its own approval/.test(await apply(sql) ?? ''))
  eq(`${tag}: applies`, await apply(YES + sql), null)
  eq(`${tag}: applies again`, await apply(YES + sql), null)

  // --------------------------------------------------------------- what a signed-in person can still read
  const columns = (await own(`select column_name c from information_schema.columns where table_schema='public' and table_name='users' order by ordinal_position`)).map(r => r.c)
  const readable = []
  for (const c of columns) if (!(await as(GO, `select "${c}" from users where id = $1`, [GO])).e) readable.push(c)
  eq(`${tag}: exactly the harmless columns, your own row included`, readable.sort(), ['avatar_data', 'avatar_url', 'deleted_at', 'first_name', 'full_name', 'id', 'last_name'])
  eq(`${tag}: no filter on a private column either`, said(await as(GO, `select id from users where email like '%@%'`)), '42501')
  eq(`${tag}: anon reads nothing`, said(await as('anon', `select id from users`)), '42501')
  eq(`${tag}: names of those on the trip now, the added one included; not of the removed or the left; a stranger none`,
    [await named(GO, ORG), await named(GO, ADDED), await named(GO, GONE), await named(GO, LEFT), await named(OUT, ORG), await named(GONE, GO)], [1, 1, 0, 0, 0, 0])
  eq(`${tag}: those gone are still named by get_trip_people`, (await as(GO, `select user_id from get_trip_people($1) where not on_trip and full_name = 'Named' order by 1`, [t])).rows?.map(r => r.user_id), [GONE, LEFT])
  eq(`${tag}: the functions give what each may see`, [(await as(GO, `select count(*)::int n from get_payees($1::uuid[])`, [`{${ORG}}`])).r?.n, (await as(ORG, `select count(*)::int n from get_trip_emails($1)`, [t])).r?.n,
    said(await as(GO, `select * from get_trip_emails($1)`, [t])), (await as(ADMIN, `select count(*)::int n from list_users_for_admin()`)).r?.n > 5, (await as(GO, `select email from get_my_profile()`)).r?.email.includes('@')], [1, 2, 'not_organizer', true, true])
  // no function a signed-in person can call hands out another's address except the named ones
  const givers = (await own(`select proname n from pg_proc p where pronamespace='public'::regnamespace and has_function_privilege('authenticated', oid, 'EXECUTE') and prosecdef
    and pg_get_function_result(oid) ~* '(email|payment_details|SETOF (public\\.)?users)' order by 1`)).map(r => r.n)
  eq(`${tag}: the functions that return addresses or whole rows are the known ones`, givers, ['get_invitation_admin_details', 'get_my_profile', 'get_payees', 'get_trip_emails', 'list_users_for_admin'])
  eq(`${tag}: the admin-only one refuses a member`, said(await as(GO, `select * from get_invitation_admin_details()`)) !== 'ok', true)
  // every table a signed-in person could read before still reads, and writes whose row rules look at the site role still work
  const tables = (await own(`select c.relname t from pg_class c where c.relnamespace='public'::regnamespace and c.relkind='r' and has_table_privilege('authenticated', c.oid, 'SELECT') and c.relname <> 'users' order by 1`)).map(r => r.t)
  const broken = []
  for (const who of [GO, ORG, ADMIN]) for (const tb of tables) { const x = await as(who, `select 1 from public."${tb}" limit 1`); if (x.e) broken.push(`${tb}: ${x.e.message}`) }
  eq(`${tag}: no table stops reading`, broken, [])
  eq(`${tag}: writes`, [
    said(await as(GO, `update users set first_name = 'x' where id = $1`, [GO])), said(await as(ORG, `update trips set name = name where id = $1`, [t])),
    said(await as(ADMIN, `update trips set name = name where id = $1`, [t])), said(await as(ORG, `update trip_participants set reminders_muted = reminders_muted where trip_id = $1`, [t])),
    said(await as(GO, `update trip_participants set confirmation_status='conditional', conditional_type='users', conditional_user_ids=array[$3]::uuid[] where trip_id=$1 and user_id=$2`, [t, GO, ORG])),
    said(await as(ORG, `update trip_participants set confirmation_status='confirmed' where trip_id=$1 and user_id=$2`, [t, ORG])),
    said(await as(GO, `select my_dashboard()`))], ['ok', 'ok', 'ok', 'ok', 'ok', 'ok', 'ok'])
  eq(`${tag}: a deleted account reads nobody`, await (async () => { await own(`update users set deleted_at = now() where id = $1`, [LEFT]); return named(LEFT, LEFT) })(), 1)

  // --------------------------------------------------------------- the probes
  for (const [label, file] of [['old-client probe', `${NAME}_old_client_probe.sql`], ['new-client probe', `${NAME}_new_client_probe.sql`]]) {
    const msg = await rehearse(d, file)
    ok(`${tag}: ${label}: PROBE PASS`, !!msg && msg.startsWith('PROBE PASS'), msg?.slice(0, 1500))
  }
  // the third release's write probe (everything the live app writes): what fails now and did not just before is what this step stops. Listed here so that it cannot grow unnoticed.
  const stopped = (await failures()).filter(x => !failedBefore.includes(x))
  eq(`${tag}: old writes that stop at this step`, stopped, OLD_WRITES_THAT_STOP)
  await payments('after')

  // --------------------------------------------------------------- rollback
  eq(`${tag}: rollback runs`, await apply(read(`rehearsal/${NAME}_rollback.sql`).replace(/^(BEGIN|COMMIT);/gm, '')), null)
  eq(`${tag}: and restores exactly what was there`, await catalogue(), before)
  eq(`${tag}: applies again after the rollback`, await apply(YES + sql), null)

  // the public-roster rule cannot come back through this file: even where the roster rule is still the old one (the public-trips hotfix undone), what this step
  // writes has no "public trip" branch
  eq(`${tag}: rolled back once more`, await apply(read(`rehearsal/${NAME}_rollback.sql`).replace(/^(BEGIN|COMMIT);/gm, '')), null)
  await d.exec(`ALTER POLICY "View trip participants" ON public.trip_participants USING (((SELECT users.role FROM public.users WHERE users.id = auth.uid()) = 'admin'::public.user_role) OR (user_id = auth.uid())
    OR public.is_trip_participant(trip_id, auth.uid()) OR ((SELECT t.is_public FROM public.trips t WHERE t.id = trip_participants.trip_id) = true))`)
  eq(`${tag}: applies over the old roster rule`, await apply(YES + sql), null)
  eq(`${tag}: and no rule reads is_public afterwards`, await own(`select tablename, policyname from pg_policies where coalesce(qual,'') || coalesce(with_check,'') ~ 'is_public'`), [])
  await d.close?.()
}

console.log(`${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
