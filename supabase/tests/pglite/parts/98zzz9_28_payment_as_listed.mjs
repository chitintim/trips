// ======================================================================================================================================
// LISTED PAYMENTS (20261230140300): "Mark everything as settled" sends what its list showed, and the database writes nothing where that no longer holds. Calls without
// it (the deployed front end) behave as before. Then again with the money lockdown on top.
// ======================================================================================================================================
{
  const live = await import('../../lib/liveDb.mjs')
  const { HOTFIX_AT } = await import('../../lib/hotfixAt.mjs')
  const MIGL = '20261230140300_payment_as_listed.sql'
  const file = f => fs.readFileSync(path.join(ROOT, 'supabase', f), 'utf8')
  const { db: d, problems } = await live.buildLiveDb()
  eq('listed payments: the live-shaped database builds', problems, [])
  const reset = () => d.exec('RESET ROLE; SET search_path = public, extensions')
  const run = async sql => { try { await d.exec(`BEGIN; SET LOCAL money_lockdown.rehearsal = 'on';\n${sql}\n;COMMIT;`); await reset(); return null } catch (e) { await d.exec('ROLLBACK').catch(() => {}); await reset(); return e.message } }
  for (const f of live.migrations().filter(f => f.slice(0, 14) > live.LIVE_NEWEST && f.slice(0, 14) < MIGL.slice(0, 14) && !f.includes('lockdown'))) {
    eq(`listed payments: ${f} applies`, await run((f.startsWith('20261224130000') ? HOTFIX_AT : '') + file('migrations/' + f)), null)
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
  const [O, P, R] = [U(201), U(202), U(203)]
  const T = '10000000-0000-0000-0000-000000280001'
  await own(`insert into trips(id,name,location,created_by,base_currency,start_date,end_date) values ($1,'listed','x',$2,'GBP',current_date+30,current_date+33)`, [T, O])
  for (const [u, role] of [[O, 'organizer'], [P, 'participant'], [R, 'participant']]) await own(`insert into trip_participants(trip_id,user_id,role) values ($1,$2,$3) on conflict (trip_id,user_id) do update set role = excluded.role`, [T, u, role])
  const make = async (st = 'marked_paid') => (await own(`insert into settlements(trip_id,from_user_id,to_user_id,amount,currency,status,created_by,settled_at) values ($1,$2,$3,40,'GBP',$4,$5,now()) returning id::text`, [T, P, R, st, O]))[0].id
  const frozen = on => own('update trips set settlement_snapshot = $2::jsonb where id=$1', [T, on ? '{"transactions":[]}' : null])
  const status = async id => (await own('select status from settlements where id=$1', [id]))[0]?.status
  const settle = async (id, from, listed) => { const r = await as(O, `select set_payment_status($1,$2,'confirmed',$3::jsonb) j`, [id, from, JSON.stringify(listed === undefined ? {} : { listed })]); return [r.e ?? (r.rows[0].j.changed ? 'written' : 'already'), await status(id)] }

  const table = async label => {
    await frozen(true)
    const a = await make()
    eq(`${label}: another amount than listed`, await settle(a, 'marked_paid', { amount: 39.99, disputed: false }), ['payment_changed', 'marked_paid'])
    eq(`${label}: the receiver says it has not arrived`, (await as(R, 'select dispute_payment($1)', [a])).e, undefined)
    eq(`${label}: said not to have arrived since the list`, await settle(a, 'marked_paid', { amount: 40, disputed: false }), ['payment_changed', 'marked_paid'])
    eq(`${label}: listed as disputed, and still so`, await settle(a, 'marked_paid', { amount: 40, disputed: true }), ['written', 'confirmed'])
    eq(`${label}: already recorded by somebody`, await settle(a, 'marked_paid', { amount: 40, disputed: false }), ['already', 'confirmed'])
    const b = await make('suggested')
    eq(`${label}: another state than listed`, await settle(b, 'marked_paid', { amount: 40, disputed: false }), ['payment_changed', 'suggested'])
    await frozen(false)
    eq(`${label}: unfrozen since the list`, await settle(b, 'suggested', { amount: 40, disputed: false }), ['payment_changed', 'suggested'])
    eq(`${label}: a broken "listed" writes nothing`, await settle(b, 'suggested', { amount: '40' }), ['payment_changed', 'suggested'])
    await frozen(true)
    eq(`${label}: as listed (40.00 and 40 are one number)`, await settle(b, 'suggested', { amount: 40, disputed: false }), ['written', 'confirmed'])
    await frozen(false)
    eq(`${label}: the deployed app sends no "listed": as before, frozen or not`, await settle(await make(), 'marked_paid'), ['written', 'confirmed'])
  }

  eq('listed payments: applies', await run(file('migrations/' + MIGL)), null)
  eq('listed payments: applies again', await run(file('migrations/' + MIGL)), null)
  await table('listed payments')
  eq('listed payments: the money lockdown applies on top', await run(file('migrations/20261223160000_money_lockdown.sql')), null)
  // (the table's own writes are the owner's, which the lockdown does not stop)
  await table('listed payments, locked down')
  eq('listed payments: rollback', await (async () => { try { await d.exec(file('rehearsal/' + MIGL.replace('.sql', '_rollback.sql'))); await reset(); return null } catch (x) { return x.message } })(), null)
  eq('listed payments: rolled back, "listed" is ignored', await settle(await make(), 'marked_paid', { amount: 1, disputed: false }), ['written', 'confirmed'])
  eq('listed payments: and applies after it', await run(file('migrations/' + MIGL)), null)
  await d.close?.()
}
