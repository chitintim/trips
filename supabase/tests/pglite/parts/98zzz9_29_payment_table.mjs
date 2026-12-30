// ======================================================================================================================================
// THE PAYMENT TABLE (rulings 181/2 and 182): every role, by every action, by the trip's state, on the live-shaped database after every round-4 migration; then again with
// the money lockdown on top (functions only: it closes the direct writes). The expectations are computed from the few lines of `may` below, which are the rule.
// ======================================================================================================================================
{
  const live = await import('../../lib/liveDb.mjs')
  const { HOTFIX_AT } = await import('../../lib/hotfixAt.mjs')
  const file = f => fs.readFileSync(path.join(ROOT, 'supabase', f), 'utf8')
  const { db: d, problems } = await live.buildLiveDb()
  eq('payment table: the live-shaped database builds', problems, [])
  const reset = () => d.exec('RESET ROLE; SET search_path = public, extensions')
  const run = async sql => { try { await d.exec(`BEGIN; SET LOCAL money_lockdown.rehearsal = 'on';\n${sql}\n;COMMIT;`); await reset(); return null } catch (e) { await d.exec('ROLLBACK').catch(() => {}); await reset(); return e.message } }
  for (const f of live.migrations().filter(f => f.slice(0, 14) > live.LIVE_NEWEST && !f.includes('lockdown'))) {
    eq(`payment table: ${f} applies`, await run((f.startsWith('20261224130000') ? HOTFIX_AT : '') + file('migrations/' + f)), null)
  }
  const claims = async uid => {
    const c = uid ? { sub: uid, role: 'authenticated' } : null
    await d.query(`select set_config('request.jwt.claims', $1, false), set_config('request.jwt.claim.sub', $2, false), set_config('request.jwt.claim.role', $3, false)`, [c ? JSON.stringify(c) : '', c?.sub ?? '', c?.role ?? ''])
  }
  const own = async (sql, p) => { await reset(); await claims(null); return (await d.query(sql, p)).rows }
  const as = async (uid, sql, p) => {
    await reset(); await claims(uid); await d.exec('SET ROLE authenticated')
    try { const r = await d.query(sql, p); return { rows: r.rows } } catch (e) { return { e: e.hint || e.message, m: e.message } } finally { await reset(); await claims(null) }
  }
  // M made the trip and has stepped down; P pays, R receives, O organises, X is only on it; ADMIN is the site admin
  const [M_, P, R, O, X] = [U(201), U(202), U(203), U(204), U(205)]
  const AD = live.ADMIN
  const T = '10000000-0000-0000-0000-000000290001'
  await own(`insert into trips(id,name,location,created_by,base_currency,start_date,end_date) values ($1,'table','x',$2,'GBP',current_date+30,current_date+33)`, [T, M_])
  const be = async (u, role, active = true) => eq(`payment table: set-up ${role} ${active}`, await run(`select set_config('app.trip_lifecycle', '1', true); insert into public.trip_participants(trip_id,user_id,role,active) values ('${T}','${u}','${role}',${active}) on conflict (trip_id,user_id) do update set role = excluded.role, active = excluded.active;`), null)
  for (const [u, role] of [[M_, 'participant'], [P, 'participant'], [R, 'participant'], [O, 'organizer'], [X, 'participant']]) await be(u, role)
  const offTrip = u => own('delete from trip_participants where trip_id=$1 and user_id=$2', [T, u])

  // who is looking: side = which side of the payment they are; organiser / admin = their own standing; on = an active participant
  const PEOPLE = [
    { who: 'payer', u: P, side: 'payer' },
    { who: 'receiver', u: R, side: 'receiver' },
    { who: 'organiser', u: O, organiser: true },
    { who: 'organiser who is the payer', u: O, organiser: true, side: 'payer' },
    { who: 'organiser who is the receiver', u: O, organiser: true, side: 'receiver' },
    { who: 'somebody else on the trip', u: X },
    { who: 'maker, stepped down', u: M_ },
    { who: 'maker, stepped down, who is the payer', u: M_, side: 'payer' },
    { who: 'site admin on the trip', u: AD, admin: true },
    { who: 'site admin on the trip who is the payer', u: AD, admin: true, side: 'payer' },
    { who: 'site admin on the trip who is the receiver', u: AD, admin: true, side: 'receiver' },
    { who: 'site admin who organises', u: AD, admin: true, organiser: true },
    { who: 'site admin off the trip', u: AD, admin: true, off: true },
    { who: 'left the trip', u: X, left: true },
    { who: 'left the trip, was the payer', u: P, side: 'payer', left: true },
    { who: 'left the trip, was the receiver', u: R, side: 'receiver', left: true },
  ]
  // THE RULE. m = holds an organiser's payment powers. Somebody who left does nothing. Returns who may, on an open trip.
  const may = (v, action) => {
    if (v.left) return false
    const m = !!(v.organiser || v.admin)
    const payer = v.side === 'payer', receiver = v.side === 'receiver'
    switch (action) {
      case 'confirm': return !payer && (receiver || m)
      case 'paid and received': return !payer && m
      case 'record paid': return payer || m
      case 'take back': return payer || m
      case 'set back': return receiver || m
      case 'back to the list': return m
      case 'remove confirmed': return receiver || m
      case 'remove waiting': return payer || m
    }
  }
  const ACTIONS = {
    'confirm': { from: 'marked_paid', to: 'confirmed' },
    'paid and received': { from: 'suggested', to: 'confirmed' },
    'record paid': { from: 'suggested', to: 'marked_paid' },
    'take back': { from: 'marked_paid', to: 'suggested' },
    'set back': { from: 'confirmed', to: 'marked_paid' },
    'back to the list': { from: 'confirmed', to: 'suggested' },
    'remove confirmed': { from: 'confirmed', remove: true },
    'remove waiting': { from: 'marked_paid', remove: true },
  }
  // what frozen and archived take away: frozen, a confirmed payment is neither set back nor removed (nor a hand-recorded one at all); archived, only an answer to a waiting one
  const stands = (state, a) => state === 'open' ? true
    : state === 'frozen' ? !['set back', 'back to the list', 'remove confirmed', 'remove waiting'].includes(a)
    : ['confirm', 'take back'].includes(a)

  const make = async (v, from, adhoc) => {
    const payer = v.side === 'payer' ? v.u : (v.u === P && v.side === 'receiver' ? R : P)
    const receiver = v.side === 'receiver' ? v.u : R
    return (await own(`insert into settlements(trip_id,from_user_id,to_user_id,amount,currency,status,created_by,settled_at,recorded_adhoc) values ($1,$2,$3,5,'GBP',$4,$5,now(),$6) returning id::text`, [T, payer, receiver, from, M_, adhoc]))[0].id
  }
  const status = async id => (await own('select status from settlements where id=$1', [id]))[0]?.status ?? 'gone'
  const setState = state => own(`update trips set settlement_snapshot = $2::jsonb, archived_at = $3::timestamptz where id=$1`, [T, state === 'frozen' ? '{"transactions":[]}' : null, state === 'archived' ? new Date().toISOString() : null])
  const stand = async v => {
    await be(O, 'organizer'); await be(P, 'participant'); await be(R, 'participant'); await be(X, 'participant'); await be(M_, 'participant'); await offTrip(AD)
    if (v.admin && !v.off) await be(AD, v.organiser ? 'organizer' : 'participant')
    if (v.left) await be(v.u, v.side ? 'participant' : 'participant', false)
    if (v.organiser && !v.admin) await be(v.u, 'organizer')
  }
  const table = async (label, writes) => {
    for (const v of PEOPLE) {
      await setState('open')
      await stand(v)
      for (const state of ['open', 'frozen', 'archived']) {
        await setState(state)
        for (const [action, a] of Object.entries(ACTIONS)) {
          const id = await make(v, a.from, !!a.remove)
          const allowed = may(v, action) && stands(state, action)
          const got = a.remove ? await as(v.u, 'select delete_recorded_payment($1)', [id]) : await as(v.u, 'select set_payment_status($1,$2,$3)', [id, a.from, a.to])
          const after = await status(id)
          eq(`${label}: ${v.who}, ${state}: ${action}`, after, allowed ? (a.remove ? 'gone' : a.to) : a.from)
          // somebody who may on an open trip is told why not now, in the trip's own word
          if (!allowed && may(v, action)) eq(`${label}: ${v.who}, ${state}: ${action}: says why`, got.e, state)
          await own('delete from settlements where id=$1', [id])
        }
        if (!writes) continue
        // the direct writes: never more than the functions. A person who is not on the trip reads no payment, so they reach none.
        const sees = !v.off && !v.left
        for (const [action, sql, from, to] of [
          ['confirm', `update settlements set status='confirmed' where id=$1`, 'marked_paid', 'confirmed'],
          ['set back', `update settlements set status='marked_paid' where id=$1`, 'confirmed', 'marked_paid'],
          ['back to the list', `update settlements set status='suggested' where id=$1`, 'confirmed', 'suggested'],
          ['delete confirmed', `delete from settlements where id=$1`, 'confirmed', null],
          ['delete waiting', `delete from settlements where id=$1`, 'marked_paid', null],
          ['delete suggested', `delete from settlements where id=$1`, 'suggested', null],
        ]) {
          const id = await make(v, from, false)
          await as(v.u, sql, [id])
          const after = await status(id)
          const allowed = sees && (action === 'delete suggested' ? !!(v.organiser || v.admin) && state !== 'archived'
            : action.startsWith('delete') ? false : may(v, action) && stands(state, action))
          eq(`${label}: ${v.who}, ${state}: writing the table: ${action}`, after, allowed ? (to ?? 'gone') : from)
          await own('delete from settlements where id=$1', [id])
        }
        const inserted = await as(v.u, `insert into settlements(trip_id,from_user_id,to_user_id,amount,currency,status,created_by,settled_at) values ($1,$2,$3,5,'GBP','confirmed',$2,now()) returning id`, [T, v.u, v.u === R ? P : R])
        ok(`${label}: ${v.who}, ${state}: cannot write their own payment in as confirmed`, !!inserted.e, inserted)
      }
    }
    await setState('open')
  }

  await table('payment table', true)

  // the words a signed-in person gets while frozen (the live site shows them as they are)
  await stand(PEOPLE[1]); await setState('frozen')
  const id = await make(PEOPLE[1], 'confirmed', false)
  eq('payment table: the frozen refusal', (await as(R, `select set_payment_status($1,'confirmed','marked_paid')`, [id])).m, 'Balances are frozen, so a confirmed payment cannot be set back. To change it, an organiser first unfreezes balances in Settle up.')
  eq('payment table: the payer is refused as before, frozen or not', (await as(P, `select set_payment_status($1,'confirmed','marked_paid')`, [id])).e, 'not_allowed')
  await own('delete from settlements where id=$1', [id])
  // the way out: an organiser unfreezes, and the receiver may
  const id2 = await make(PEOPLE[1], 'confirmed', false)
  eq('payment table: an organiser unfreezes', (await as(O, 'select unfreeze_settlements($1)', [T])).e, undefined)
  eq('payment table: then the receiver sets it back', [(await as(R, `select set_payment_status($1,'confirmed','marked_paid')`, [id2])).e, await status(id2)], [undefined, 'marked_paid'])
  await own('delete from settlements where id=$1', [id2])
  // whoever wrote a waiting hand-recorded row has nothing by that
  await stand(PEOPLE[1]); await setState('open')
  const wrote = await make(PEOPLE[1], 'marked_paid', true)
  eq('payment table: the writer of a waiting record who is neither payer nor organiser cannot remove it', [(await as(M_, 'select delete_recorded_payment($1)', [wrote])).e, await status(wrote)], ['not_allowed', 'marked_paid'])
  await own('delete from settlements where id=$1', [wrote])

  eq('payment table: the money lockdown applies on top', await run(file('migrations/20261223160000_money_lockdown.sql')), null)
  await table('payment table, locked down', false)
  await d.close?.()
}
