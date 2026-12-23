// ======================================================================================================================================
// EMAIL SWITCHES AND "TELL THE GROUP" (20261224100000, P14), on a live-shaped database of its own: the rehearsal (rolls back), the back-fill, who may
// change the switch, tell_group, the rollback file, and the two orders around the money lockdown.
// ======================================================================================================================================
{
  const { buildLiveDb, migrations, rehearse, LIVE_NEWEST } = await import('../../lib/liveDb.mjs')
  const FILE = '20261224100000_email_choices_and_updates'
  const read = f => fs.readFileSync(path.join(ROOT, 'supabase', f), 'utf8')
  const P = n => U(200 + n)
  const build = async (lockdownFirst) => {
    const { db: d, problems } = await buildLiveDb()
    eq('email choices: the stand-in builds', problems, [])
    const reset = () => d.exec('RESET ROLE; SET search_path = public, extensions')
    const apply = async f => { await d.exec(`BEGIN; SET LOCAL money_lockdown.rehearsal = 'on';\n${read('migrations/' + f)}\n;COMMIT;`); await reset() }
    const third = migrations().filter(f => f.slice(0, 14) > LIVE_NEWEST && f.slice(0, 14) <= '20261223150000')
    for (const f of third) await apply(f)
    if (lockdownFirst) await apply(migrations().find(f => f.includes('money_lockdown')))
    return { d, reset, apply }
  }

  for (const lockdownFirst of [false, true]) {
    const tag = lockdownFirst ? 'lockdown first' : 'before the lockdown'
    const { d, reset, apply } = await build(lockdownFirst)
    const claims = async uid => {
      await d.query(`select set_config('request.jwt.claims', $1, false), set_config('request.jwt.claim.sub', $2, false), set_config('request.jwt.claim.role', $3, false)`,
        uid ? [JSON.stringify({ sub: uid, role: 'authenticated' }), uid, 'authenticated'] : ['', '', ''])
    }
    const own = async (sql, params) => { await reset(); await claims(null); return (await d.query(sql, params)).rows }
    const as = async (uid, sql, params) => {
      await reset(); await claims(uid); await d.exec('SET ROLE authenticated')
      try { const r = await d.query(sql, params); return { rows: r.rows, n: r.affectedRows } } catch (e) { return { e } } finally { await reset(); await claims(null) }
    }
    await own(`update users set email_notifications_enabled = false where id = $1`, [P(3)])
    const msg = await rehearse(d, FILE + '_rehearsal.sql')
    ok(`email choices (${tag}): the rehearsal reports PASS`, !!msg && msg.startsWith('REHEARSAL PASS'), msg?.slice(0, 900))
    eq(`email choices (${tag}): the rehearsal left nothing behind`, (await own(`select to_regclass('public.trip_updates') is null t, (select count(*)::int from information_schema.columns where table_name = 'users' and column_name = 'personal_emails_enabled') c`))[0], { t: true, c: 0 })
    await apply(FILE + '.sql')
    eq(`email choices (${tag}): people who had emails off keep both off, everybody else both on`,
      await own(`select count(*)::int n from users where personal_emails_enabled <> email_notifications_enabled`), [{ n: 0 }])
    // a later choice survives a second run
    ok(`email choices (${tag}): a person changes their own switch`, (await as(P(3), `update users set personal_emails_enabled = true where id = $1`, [P(3)])).n === 1)
    await apply(FILE + '.sql')
    eq(`email choices (${tag}): re-running does not switch it off again`, await own(`select personal_emails_enabled v from users where id = $1`, [P(3)]), [{ v: true }])
    const T = '10000000-0000-0000-0000-000000001401'
    await own(`insert into trips(id,name,location,created_by,base_currency,start_date,end_date) values ($1,'Told','x',$2,'GBP',current_date+30,current_date+33)`, [T, P(1)])
    await own(`insert into trip_participants(trip_id,user_id,role) values ($1,$2,'organizer'),($1,$3,'participant') on conflict (trip_id,user_id) do update set role = excluded.role`, [T, P(1), P(2)])
    await own(`update reminder_engine_config set mode = 'live'`)
    const tell = (uid, body, id = crypto.randomUUID(), kind = 'plan') => as(uid, `select tell_group($1,$2,$3,$4) j`, [T, kind, body, id])
    eq(`email choices (${tag}): bad bodies are refused`, [(await tell(P(1), '   ')).e?.hint, (await tell(P(1), 'x'.repeat(501))).e?.hint, (await tell(P(1), 'a\u0007b')).e?.hint, (await tell(P(1), 'ok', undefined, 'news')).e?.hint],
      ['bad_input', 'too_long', 'bad_input', 'bad_input'])
    eq(`email choices (${tag}): a message is trimmed and kept as plain text`, [(await tell(P(1), '  Two\r\nlines <b>  ')).e?.message ?? null, (await own(`select body from trip_updates`))[0].body], [null, 'Two\nlines <b>'])
    // yesterday's messages do not count towards today's three
    await own(`update trip_updates set created_at = now() - interval '26 hours'`)
    for (let i = 0; i < 3; i++) ok(`email choices (${tag}): message ${i + 1} of the day`, !(await tell(P(1), 'n' + i)).e)
    eq(`email choices (${tag}): the fourth is refused`, (await tell(P(1), 'no')).e?.hint, 'daily_limit')
    eq(`email choices (${tag}): switched off the engine, nothing is offered`, [(await own(`update reminder_engine_config set mode = 'dry_run' returning 1 x`)).length, (await as(P(1), `select group_updates_go_out($1) v`, [T])).rows?.[0].v, (await tell(P(1), 'z')).e?.hint], [1, false, 'not_sending'])
    await own(`delete from trips where id = $1`, [T])
    eq(`email choices (${tag}): messages go with the trip`, await own(`select count(*)::int n from trip_updates`), [{ n: 0 }])
    await reset(); await claims(null)
    await d.exec(read(`rehearsal/${FILE}_rollback.sql`))
    eq(`email choices (${tag}): the rollback takes the table and functions, and keeps the choices`,
      await own(`select to_regclass('public.trip_updates') is null t, to_regprocedure('public.tell_group(uuid,text,text,uuid)') is null f, (select personal_emails_enabled from users where id = $1) v`, [P(3)]), [{ t: true, f: true, v: true }])
    await apply(FILE + '.sql')
    if (!lockdownFirst) await apply(migrations().find(f => f.includes('money_lockdown')))
    await d.close()
  }
}
