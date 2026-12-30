// ======================================================================================================================================
// CONFIRMED PAYMENT REOPEN (20261230140100): who may move a payment out of "confirmed", on the live-shaped database. It first shows the way round that was open (a payer
// who made the trip), then the rule, then again with the money lockdown on top.
// ======================================================================================================================================
{
  const live = await import('../../lib/liveDb.mjs')
  const { HOTFIX_AT } = await import('../../lib/hotfixAt.mjs')
  const { db: d, problems } = await live.buildLiveDb()
  eq('confirmed reopen: the live-shaped database builds', problems, [])
  const MIGO = '20261230140100_confirmed_payment_reopen.sql'
  const file = f => fs.readFileSync(path.join(ROOT, 'supabase', f), 'utf8')
  const reset = () => d.exec('RESET ROLE; SET search_path = public, extensions')
  const run = async sql => { try { await d.exec(`BEGIN;\n${sql}\n;COMMIT;`); await reset(); return null } catch (e) { await d.exec('ROLLBACK').catch(() => {}); await reset(); return e.message } }
  for (const f of live.migrations().filter(f => f.slice(0, 14) > live.LIVE_NEWEST && f.slice(0, 14) < MIGO.slice(0, 14) && !f.includes('lockdown'))) {
    eq(`confirmed reopen: ${f} applies`, await run((f.startsWith('20261224130000') ? HOTFIX_AT : '') + file('migrations/' + f)), null)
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
  // C made the trip and pays (not an organiser), R receives, O organises, X is only on the trip
  const [C, R, O, X] = [U(201), U(202), U(203), U(204)]
  const T = '10000000-0000-0000-0000-000000260001'
  await own(`insert into trips(id,name,location,created_by,base_currency,start_date,end_date) values ($1,'reopen','x',$2,'GBP',current_date+30,current_date+33)`, [T, C])
  for (const [u, role] of [[C, 'participant'], [R, 'participant'], [O, 'organizer'], [X, 'participant']]) await own(`insert into trip_participants(trip_id,user_id,role) values ($1,$2,$3) on conflict (trip_id,user_id) do update set role = excluded.role`, [T, u, role])
  // as the system would (the participant guards let the trip lifecycle functions through)
  const be = async (u, role, active = true) => eq(`confirmed reopen: set-up, ${role} ${active}`, await run(`select set_config('app.trip_lifecycle', '1', true); update public.trip_participants set role = '${role}', active = ${active} where trip_id = '${T}' and user_id = '${u}';`), null)

  const rec = async (who = C, to = R) => (await as(who, `select record_payment(p_trip_id => $1, p_to_user => $2, p_amount => 4, p_note => null, p_client_id => gen_random_uuid(), p_confirm_over => true) j`, [T, to])).rows[0].j.id
  const status = async id => (await own('select status from settlements where id=$1', [id]))[0]?.status ?? null
  const confirmed = async () => { const id = await rec(); await as(R, `select set_payment_status($1,'marked_paid','confirmed')`, [id]); return id }
  const set = async (who, id, to) => [(await as(who, `select set_payment_status($1,'confirmed',$2)`, [id, to])).e ?? 'ok', await status(id)]
  const direct = async (who, id, to, extra = '') => { const r = await as(who, `update settlements set status=$2${extra} where id=$1`, [id, to]); return [r.e ?? 'no error', await status(id)] }

  // ---- before the migration: the creator rule (20261230090000, earlier in the order) has already stopped the maker who pays acting as an organiser
  const PAYER_ONLY = 'Payer may only mark a suggested settlement as paid, clear a not-received flag, or take a payment back'
  const was = await confirmed()
  eq('confirmed reopen: BEFORE: the payer who made the trip cannot set their confirmed payment back', await set(C, was, 'marked_paid'), [PAYER_ONLY, 'confirmed'])
  eq('confirmed reopen: BEFORE: nor remove it', [(await as(C, 'select delete_recorded_payment($1) j', [was])).rows?.[0]?.j.removed, await status(was)], [undefined, 'confirmed'])

  eq('confirmed reopen: applies', await run(file('migrations/' + MIGO)), null)
  eq('confirmed reopen: applies again', await run(file('migrations/' + MIGO)), null)

  const table = async (label, writesDirectly) => {
    const a = await confirmed()
    eq(`${label}: the payer who made the trip`, await set(C, a, 'marked_paid'), ['not_allowed', 'confirmed'])
    eq(`${label}: ... and cannot then remove it`, (await as(C, 'select delete_recorded_payment($1)', [a])).e, 'not_allowed')
    eq(`${label}: a bystander`, (await set(X, a, 'marked_paid'))[1], 'confirmed')
    eq(`${label}: the receiver cannot make it a suggestion`, (await set(R, a, 'suggested'))[1], 'confirmed')
    if (writesDirectly) {
      eq(`${label}: the payer who made the trip, writing the table`, await direct(C, a, 'marked_paid'), ['not_allowed', 'confirmed'])
      eq(`${label}: the receiver cannot change the amount with it`, await direct(R, a, 'marked_paid', ', amount = 5'), ['not_allowed', 'confirmed'])
    }
    eq(`${label}: the receiver`, await set(R, a, 'marked_paid'), ['ok', 'marked_paid'])
    const b = await confirmed()
    eq(`${label}: an organiser`, await set(O, b, 'marked_paid'), ['ok', 'marked_paid'])
    // the maker of the trip who IS an organiser passes as one; taken off the trip they do not
    const c = await confirmed()
    await be(C, 'organizer')
    eq(`${label}: the maker of the trip, organising it`, await set(C, c, 'marked_paid'), ['ok', 'marked_paid'])
    await be(C, 'participant')
    const e = await confirmed()
    await be(C, 'organizer', false)
    eq(`${label}: the maker of the trip, taken off it`, (await set(C, e, 'marked_paid'))[1], 'confirmed')
    if (writesDirectly) eq(`${label}: ... writing the table`, (await direct(C, e, 'marked_paid'))[1], 'confirmed')
    await be(C, 'participant')
    // an organiser and a receiver taken off the trip
    await be(O, 'organizer', false); await be(R, 'participant', false)
    eq(`${label}: an organiser taken off the trip`, (await set(O, e, 'marked_paid'))[1], 'confirmed')
    eq(`${label}: a receiver taken off the trip`, (await set(R, e, 'marked_paid'))[1], 'confirmed')
    await be(O, 'organizer'); await be(R, 'participant')
  }
  await table('confirmed reopen', true)

  // a payment that came from the list: its row is the organiser's, and the same rule holds
  const listed = (await own(`insert into settlements(trip_id,from_user_id,to_user_id,amount,currency,status,created_by,settled_at) values ($1,$2,$3,5,'GBP','confirmed',$2,now()) returning id::text`, [T, C, R]))[0].id
  eq('confirmed reopen: a listed payment: the payer who made the trip', await set(C, listed, 'suggested'), ['not_allowed', 'confirmed'])
  eq('confirmed reopen: a listed payment: an organiser may make it a suggestion', await set(O, listed, 'suggested'), ['ok', 'suggested'])

  eq('confirmed reopen: the money lockdown applies on top', await run(`SET LOCAL money_lockdown.rehearsal = 'on';\n${file('migrations/20261223160000_money_lockdown.sql')}`), null)
  await table('confirmed reopen, locked down', false)

  eq('confirmed reopen: rollback', await (async () => { try { await d.exec(file('rehearsal/' + MIGO.replace('.sql', '_rollback.sql'))); await reset(); return null } catch (x) { return x.message } })(), null)
  eq('confirmed reopen: rolled back, the creator rule still stops the payer', await set(C, await confirmed(), 'marked_paid'), [PAYER_ONLY, 'confirmed'])
  eq('confirmed reopen: and applies after it', await run(file('migrations/' + MIGO)), null)
  await d.close?.()
}
