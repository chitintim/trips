// ======================================================================================================================================
// CONFIRMED PAYMENT REMOVAL (20261230140000): who may remove a hand-recorded payment, on the live-shaped database with every migration before it, then again with the money
// lockdown on top. The rehearsal and the pre-flight are run by the livethird suite.
// ======================================================================================================================================
{
  const live = await import('../../lib/liveDb.mjs')
  const { HOTFIX_AT } = await import('../../lib/hotfixAt.mjs')
  const { db: d, problems } = await live.buildLiveDb()
  eq('confirmed removal: the live-shaped database builds', problems, [])
  const MIGR = '20261230140000_confirmed_payment_removal.sql'
  const file = f => fs.readFileSync(path.join(ROOT, 'supabase', f), 'utf8')
  const reset = () => d.exec('RESET ROLE; SET search_path = public, extensions')
  const run = async sql => { try { await d.exec(`BEGIN;\n${sql}\n;COMMIT;`); await reset(); return null } catch (e) { await d.exec('ROLLBACK').catch(() => {}); await reset(); return e.message } }
  for (const f of live.migrations().filter(f => f.slice(0, 14) > live.LIVE_NEWEST && f.slice(0, 14) < MIGR.slice(0, 14) && !f.includes('lockdown'))) {
    eq(`confirmed removal: ${f} applies`, await run((f.startsWith('20261224130000') ? HOTFIX_AT : '') + file('migrations/' + f)), null)
  }
  const claims = async uid => {
    const c = uid ? { sub: uid, role: 'authenticated' } : null
    await d.query(`select set_config('request.jwt.claims', $1, false), set_config('request.jwt.claim.sub', $2, false), set_config('request.jwt.claim.role', $3, false)`, [c ? JSON.stringify(c) : '', c?.sub ?? '', c?.role ?? ''])
  }
  const own = async (sql, p) => { await reset(); await claims(null); return (await d.query(sql, p)).rows }
  const as = async (uid, sql, p) => {
    await reset(); await claims(uid); await d.exec('SET ROLE authenticated')
    try { return { rows: (await d.query(sql, p)).rows } } catch (e) { return { e: e.hint || e.message } } finally { await reset(); await claims(null) }
  }
  // O organises, P pays, R receives, X is only on the trip, Z is not on it
  const [O, P, R, X, Z] = [U(201), U(202), U(203), U(204), U(215)]
  const T = '10000000-0000-0000-0000-000000250001'
  await own(`insert into trips(id,name,location,created_by,base_currency,start_date,end_date) values ($1,'removal','x',$2,'GBP',current_date+30,current_date+33)`, [T, O])
  for (const [u, role] of [[O, 'organizer'], [P, 'participant'], [R, 'participant'], [X, 'participant']]) await own(`insert into trip_participants(trip_id,user_id,role) values ($1,$2,$3) on conflict (trip_id,user_id) do update set role = excluded.role`, [T, u, role])

  const rec = async (who, to, from = null) => (await as(who, `select record_payment(p_trip_id => $1, p_to_user => $2, p_amount => 4, p_note => null, p_client_id => gen_random_uuid(), p_from_user => $3, p_confirm_over => true) j`, [T, to, from])).rows[0].j.id
  const confirm = (id, who = R) => as(who, `select set_payment_status($1, 'marked_paid', 'confirmed')`, [id])
  const confirmed = async () => { const id = await rec(P, R); await confirm(id); return id }
  const del = async (who, id) => { const r = await as(who, 'select delete_recorded_payment($1) j', [id]); return r.e ?? (r.rows[0].j.removed ? `removed ${r.rows[0].j.was_status}` : 'already') }
  const left = async id => (await own('select status from settlements where id=$1', [id]))[0]?.status ?? null
  const age = async id => { await own('alter table settlements disable trigger user'); await own(`update settlements set created_at = now() - interval '2 days' where id=$1`, [id]); await own('alter table settlements enable trigger user') }

  const table = async label => {
    const a = await confirmed()
    eq(`${label}: the payer, a minute after recording a confirmed payment`, [await del(P, a), await left(a)], ['not_allowed', 'confirmed'])
    eq(`${label}: a bystander`, await del(X, a), 'not_allowed')
    eq(`${label}: somebody not on the trip`, await del(Z, a), 'not_allowed')
    eq(`${label}: the receiver`, [await del(R, a), await left(a)], ['removed confirmed', null])
    eq(`${label}: again is a calm no-op`, await del(R, a), 'already')
    const b = await confirmed(); await age(b)
    eq(`${label}: the payer after 2 days`, await del(P, b), 'not_allowed')
    eq(`${label}: the receiver after 2 days`, await del(R, b), 'removed confirmed')
    const c = await confirmed(); await age(c)
    eq(`${label}: an organiser`, await del(O, c), 'removed confirmed')
    const mine = await rec(R, R, P)
    eq(`${label}: the receiver's own record ("they paid me"): not the payer`, await del(P, mine), 'not_allowed')
    eq(`${label}: ... the receiver`, await del(R, mine), 'removed confirmed')
    const w = await rec(P, R)
    eq(`${label}: waiting: not the receiver`, await del(R, w), 'not_allowed')
    eq(`${label}: waiting: the payer, as before`, await del(P, w), 'removed marked_paid')
    const w2 = await rec(P, R); await age(w2)
    eq(`${label}: waiting: an organiser`, await del(O, w2), 'removed marked_paid')
  }

  const before = await confirmed()
  eq('confirmed removal: before the migration the payer may, for 24 hours', await del(P, before), 'removed confirmed')
  eq('confirmed removal: applies', await run(file('migrations/' + MIGR)), null)
  eq('confirmed removal: applies again', await run(file('migrations/' + MIGR)), null)
  await table('confirmed removal')

  // the payer cannot get round it by sending the payment back to waiting (or to a suggestion) first
  const s = await confirmed()
  ok('confirmed removal: the payer cannot make a confirmed payment waiting again', !!(await as(P, `select set_payment_status($1, 'confirmed', 'marked_paid')`, [s])).e)
  ok('confirmed removal: nor a suggestion', !!(await as(P, `select set_payment_status($1, 'confirmed', 'suggested')`, [s])).e)
  await as(P, `update settlements set status = 'marked_paid' where id = $1`, [s])
  await as(P, 'delete from settlements where id = $1', [s])
  eq('confirmed removal: nor by writing to the table directly', await left(s), 'confirmed')
  eq('confirmed removal: the line says what went', (await own(`select distinct metadata->>'was_status' w from activity_feed where trip_id=$1 and verb='settlement_retracted' order by 1`, [T])).map(r => r.w), ['confirmed', 'marked_paid'])

  await own(`update trips set settlement_snapshot='{"transactions":[]}' where id=$1`, [T])
  eq('confirmed removal: frozen: the receiver and an organiser', [await del(R, s), await del(O, s)], ['frozen', 'frozen'])
  await own(`update trips set settlement_snapshot=null, archived_at=now() where id=$1`, [T])
  eq('confirmed removal: archived: the receiver and an organiser', [await del(R, s), await del(O, s), await left(s)], ['archived', 'archived', 'confirmed'])
  await own('update trips set archived_at=null where id=$1', [T])

  // the money lockdown on top (as it will be applied later)
  eq('confirmed removal: the money lockdown applies on top', await run(`SET LOCAL money_lockdown.rehearsal = 'on';\n${file('migrations/20261223160000_money_lockdown.sql')}`), null)
  await table('confirmed removal, locked down')

  eq('confirmed removal: rollback', await (async () => { try { await d.exec(file('rehearsal/' + MIGR.replace('.sql', '_rollback.sql'))); await reset(); return null } catch (e) { return e.message } })(), null)
  const back = await confirmed()
  eq('confirmed removal: rolled back, the payer may again', await del(P, back), 'removed confirmed')
  eq('confirmed removal: and applies after it', await run(file('migrations/' + MIGR)), null)
  await d.close?.()
}
