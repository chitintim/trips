// ======================================================================================================================================
// PAYMENT POWERS (20261230140200, ruling 182): nobody confirms a payment they paid; the writer of a row and the maker of the trip get nothing by being that. On the
// live-shaped database with every migration before it, then again with the money lockdown on top, and applied after the lockdown.
// ======================================================================================================================================
{
  const live = await import('../../lib/liveDb.mjs')
  const { HOTFIX_AT } = await import('../../lib/hotfixAt.mjs')
  const MIGW = '20261230140200_payment_powers.sql'
  const LOCK = '20261223160000_money_lockdown.sql'
  const file = f => fs.readFileSync(path.join(ROOT, 'supabase', f), 'utf8')
  for (const lockedFirst of [false, true]) {
    const tag = lockedFirst ? 'payment powers (lockdown first)' : 'payment powers'
    const { db: d, problems } = await live.buildLiveDb()
    eq(`${tag}: the live-shaped database builds`, problems, [])
    const reset = () => d.exec('RESET ROLE; SET search_path = public, extensions')
    const run = async sql => { try { await d.exec(`BEGIN; SET LOCAL money_lockdown.rehearsal = 'on';\n${sql}\n;COMMIT;`); await reset(); return null } catch (e) { await d.exec('ROLLBACK').catch(() => {}); await reset(); return e.message } }
    for (const f of live.migrations().filter(f => f.slice(0, 14) > live.LIVE_NEWEST && f.slice(0, 14) < MIGW.slice(0, 14) && !f.includes('lockdown'))) {
      eq(`${tag}: ${f} applies`, await run((f.startsWith('20261224130000') ? HOTFIX_AT : '') + file('migrations/' + f)), null)
    }
    if (lockedFirst) eq(`${tag}: the lockdown applies`, await run(file('migrations/' + LOCK)), null)
    const claims = async uid => {
      const c = uid ? { sub: uid, role: 'authenticated' } : null
      await d.query(`select set_config('request.jwt.claims', $1, false), set_config('request.jwt.claim.sub', $2, false), set_config('request.jwt.claim.role', $3, false)`, [c ? JSON.stringify(c) : '', c?.sub ?? '', c?.role ?? ''])
    }
    const own = async (sql, p) => { await reset(); await claims(null); return (await d.query(sql, p)).rows }
    const as = async (uid, sql, p, role = 'authenticated') => {
      await reset(); await claims(uid); await d.exec(`SET ROLE ${role}`)
      try { const r = await d.query(sql, p); return { rows: r.rows, n: r.affectedRows } } catch (e) { return { e: e.hint || e.message } } finally { await reset(); await claims(null) }
    }
    // M made the trip, O organises, R receives, X is only on it; ADMIN is the site admin and is not on it
    const [M_, O, R, X] = [U(201), U(202), U(203), U(204)]
    const AD = live.ADMIN
    const T = '10000000-0000-0000-0000-000000270001'
    await own(`insert into trips(id,name,location,created_by,base_currency,start_date,end_date) values ($1,'powers','x',$2,'GBP',current_date+30,current_date+33)`, [T, M_])
    for (const [u, role] of [[M_, 'participant'], [O, 'organizer'], [R, 'participant'], [X, 'participant']]) await own(`insert into trip_participants(trip_id,user_id,role) values ($1,$2,$3) on conflict (trip_id,user_id) do update set role = excluded.role`, [T, u, role])
    const be = async (u, role, active = true) => eq(`${tag}: set-up ${role} ${active}`, await run(`select set_config('app.trip_lifecycle', '1', true); insert into public.trip_participants(trip_id,user_id,role,active) values ('${T}','${u}','${role}',${active}) on conflict (trip_id,user_id) do update set role = excluded.role, active = excluded.active;`), null)
    const rec = async (payer, to = R) => (await as(payer, `select record_payment(p_trip_id => $1, p_to_user => $2, p_amount => 4, p_note => null, p_client_id => gen_random_uuid(), p_confirm_over => true) j`, [T, to])).rows[0].j.id
    const status = async id => (await own('select status from settlements where id=$1', [id]))[0]?.status ?? null
    const listed = async (payer, st = 'suggested', writer = O) => (await own(`insert into settlements(trip_id,from_user_id,to_user_id,amount,currency,status,created_by,settled_at) values ($1,$2,$3,5,'GBP',$4,$5,now()) returning id::text`, [T, payer, R, st, writer]))[0].id
    const move = async (who, id, from, to) => [(await as(who, `select set_payment_status($1,$2,$3)`, [id, from, to])).e ?? 'ok', await status(id)]
    const direct = async (who, id, to) => { const r = await as(who, `update settlements set status=$2 where id=$1`, [id, to]); return [r.e ?? 'no error', await status(id)] }

    const table = async (label, writes) => {
      // the payer, in every role: waiting to confirmed, and a listed one straight to confirmed
      for (const [who, role, id] of [['a participant', 'participant', M_], ['the maker of the trip, stepped down', 'participant', M_], ['an organiser', 'organizer', M_], ['a site admin on the trip', 'participant', AD], ['a site admin who organises', 'organizer', AD]]) {
        const u = id
        await be(u, role)
        const w = await rec(u)
        eq(`${label}: payer, ${who}: waiting to confirmed`, (await move(u, w, 'marked_paid', 'confirmed'))[1], 'marked_paid')
        const s = await listed(u, 'suggested', u)
        eq(`${label}: payer, ${who}: suggested to confirmed`, (await move(u, s, 'suggested', 'confirmed'))[1], 'suggested')
        if (writes) {
          eq(`${label}: payer, ${who}: writing the table`, [(await direct(u, w, 'confirmed'))[1], (await direct(u, s, 'confirmed'))[1]], ['marked_paid', 'suggested'])
          const ins = await as(u, `insert into settlements(trip_id,from_user_id,to_user_id,amount,currency,status,created_by,settled_at) values ($1,$2,$3,5,'GBP','confirmed',$2,now()) returning id`, [T, u, R])
          ok(`${label}: payer, ${who}: cannot insert it as confirmed`, !!ins.e, ins)
        }
        eq(`${label}: payer, ${who}: still takes their waiting record back`, (await as(u, `select delete_recorded_payment($1) j`, [w])).rows?.[0]?.j.removed, true)
        await own('delete from settlements where id=$1', [s])
      }
      await be(M_, 'participant'); await be(AD, 'participant', false)

      // the words, and who else may
      await be(M_, 'organizer')
      const mine = await rec(M_)
      eq(`${label}: the refusal is the sentence's`, (await as(M_, `select set_payment_status($1,'marked_paid','confirmed')`, [mine])).e, 'not_allowed')
      eq(`${label}: another organiser confirms it`, await move(O, mine, 'marked_paid', 'confirmed'), ['ok', 'confirmed'])
      const s1 = await listed(M_)
      eq(`${label}: another organiser records a listed one as paid and received`, await move(O, s1, 'suggested', 'confirmed'), ['ok', 'confirmed'])
      const theirs = await rec(R, X)
      eq(`${label}: an organiser confirms somebody else's`, await move(M_, theirs, 'marked_paid', 'confirmed'), ['ok', 'confirmed'])

      // a sole organiser as payer, and the rescue
      await be(M_, 'participant')
      await be(O, 'organizer')
      const sole = await rec(O)
      eq(`${label}: a sole organiser cannot confirm their own`, (await move(O, sole, 'marked_paid', 'confirmed'))[1], 'marked_paid')
      eq(`${label}: a bystander cannot either`, (await move(X, sole, 'marked_paid', 'confirmed'))[1], 'marked_paid')
      eq(`${label}: the site admin, not on the trip, does`, await move(AD, sole, 'marked_paid', 'confirmed'), ['ok', 'confirmed'])
      const sole2 = await rec(O)
      eq(`${label}: or the receiver`, await move(R, sole2, 'marked_paid', 'confirmed'), ['ok', 'confirmed'])

      // the maker of the trip, and whoever wrote a row, get nothing by that
      const w3 = await rec(R, X)
      eq(`${label}: the maker, stepped down, cannot confirm others'`, (await move(M_, w3, 'marked_paid', 'confirmed'))[1], 'marked_paid')
      const wrote = await listed(X, 'suggested', M_)
      eq(`${label}: nor does writing the row open it`, await move(M_, wrote, 'suggested', 'marked_paid'), ['not_allowed', 'suggested'])
      if (writes) {
        eq(`${label}: nor to a direct update`, (await direct(M_, wrote, 'marked_paid'))[1], 'suggested')
        await as(M_, 'delete from settlements where id=$1', [wrote])
        eq(`${label}: nor to a direct delete`, await status(wrote), 'suggested')
        const forged = await as(M_, `insert into settlements(trip_id,from_user_id,to_user_id,amount,currency,status,created_by,settled_at) values ($1,$2,$3,5,'GBP','marked_paid',$4,now()) returning id`, [T, R, X, M_])
        ok(`${label}: the maker, stepped down, cannot write a payment into the table`, !!forged.e, forged)
        await as(O, 'delete from settlements where id=$1', [wrote])
        eq(`${label}: an organiser still deletes a suggestion`, await status(wrote), null)
        // an organiser cannot turn somebody else's confirmed payment into their own
        const other = await listed(X, 'confirmed')
        await as(O, 'update settlements set from_user_id=$2 where id=$1', [other, O])
        eq(`${label}: an organiser cannot put themselves in as the payer of a confirmed one`, (await own('select from_user_id::text f from settlements where id=$1', [other]))[0].f, X)
      }
      // the emailed link (the edge function's two calls, as the service role)
      const linked = await rec(M_)
      const service = async (sql, p) => {
        await reset(); await d.query(`select set_config('request.jwt.claim.role','service_role',false), set_config('request.jwt.claims','{"role":"service_role"}',false)`); await d.exec('SET ROLE service_role')
        try { return (await d.query(sql, p)).rows[0].j.result } finally { await reset(); await claims(null) }
      }
      const hash = `${label.replaceAll(/\W/g, '')}`.padEnd(64, '0')
      eq(`${label}: link: issued`, await service(`select issue_payment_confirm_token($1,$2) j`, [linked, hash]), 'issued')
      const via = await service(`select confirm_payment_by_token($1) j`, [hash])
      eq(`${label}: the emailed link still confirms`, [via, await status(linked)], ['confirmed', 'confirmed'])
    }

    eq(`${tag}: applies`, await run(file('migrations/' + MIGW)), null)
    eq(`${tag}: applies again`, await run(file('migrations/' + MIGW)), null)
    await table(tag, !lockedFirst)
    const rules = async () => (await own(`select count(*)::int n from pg_policies where tablename='settlements' and cmd in ('UPDATE','DELETE')`))[0].n
    if (lockedFirst) eq(`${tag}: the rules the lockdown dropped stay dropped`, await rules(), 0)
    else {
      eq(`${tag}: the money lockdown applies on top`, await run(file('migrations/' + LOCK)), null)
      await table(`${tag}, locked after`, false)
    }
    eq(`${tag}: rollback`, await (async () => { try { await d.exec(file('rehearsal/' + MIGW.replace('.sql', '_rollback.sql'))); await reset(); return null } catch (x) { return x.message } })(), null)
    await be(O, 'organizer')
    eq(`${tag}: rolled back, an organiser confirms their own again`, (await move(O, await rec(O), 'marked_paid', 'confirmed'))[1], 'confirmed')
    eq(`${tag}: and applies after it`, await run(file('migrations/' + MIGW)), null)
    await d.close?.()
  }
}
