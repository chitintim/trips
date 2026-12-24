// ======================================================================================================================================
// REPLYING FOR SOMEBODY, AS A STATE MACHINE (round 3 behaviour review, M1). The rule: a person's own last answer is never changed by anyone else, not directly and not through
// any sequence of states, until the person changes it themself. An organiser writes a reply only for somebody who has never answered, or over a reply an organiser wrote that
// the person has not answered since. First the whole table (from-state x to-state x actor), then random sequences of organiser and person actions.
// ======================================================================================================================================
{
  const live = await import('../../lib/liveDb.mjs')
  const { HOTFIX_AT } = await import('../../lib/hotfixAt.mjs')
  const read = f => fs.readFileSync(path.join(ROOT, 'supabase', f), 'utf8')
  const { db: d, problems } = await live.buildLiveDb()
  eq('sm: the live-shaped database builds', problems, [])
  const reset = () => d.exec('RESET ROLE; SET search_path = public, extensions')
  const apply = async sql => { try { await d.exec(`BEGIN; SET LOCAL money_lockdown.rehearsal = 'on';\n${sql}\n;COMMIT;`); await reset(); return null } catch (e) { await d.exec('ROLLBACK').catch(() => {}); await reset(); return e.message } }
  for (const f of live.migrations().filter(f => f.slice(0, 14) > live.LIVE_NEWEST && !f.includes('lockdown'))) {
    eq(`sm: ${f} applies`, await apply((f.startsWith('20261224130000') ? HOTFIX_AT : '') + read('migrations/' + f)), null)
  }

  const claims = async uid => {
    const c = uid ? { sub: uid, role: 'authenticated' } : null
    await d.query(`select set_config('request.jwt.claims', $1, false), set_config('request.jwt.claim.sub', $2, false), set_config('request.jwt.claim.role', $3, false)`, [c ? JSON.stringify(c) : '', uid ?? '', c?.role ?? ''])
  }
  const own = async (sql, p) => { await reset(); await claims(null); return (await d.query(sql, p)).rows }
  const as = async (uid, sql, p) => {
    await reset(); await claims(uid); await d.exec('SET ROLE authenticated')
    try { const r = await d.query(sql, p); return { r: r.rows[0], n: r.affectedRows ?? r.rows.length } } catch (e) { return { e } } finally { await reset(); await claims(null) }
  }
  const said = x => x.e ? (x.e.hint || x.e.code) : 'ok'
  const P = n => U(200 + n)
  const ORG = P(1)

  let seq = 0
  const mkTrip = async (people, cap = null) => {
    const id = `10000000-0000-0000-0000-0000021${String(++seq).padStart(5, '0')}`
    await own(`insert into trips(id,name,location,created_by,base_currency,start_date,end_date,confirmation_enabled,capacity_limit,status) values ($1,'sm','x',$2,'GBP',current_date+30,current_date+33,true,$3,'confirming_participants')`, [id, ORG, cap])
    await own(`insert into trip_participants(trip_id,user_id,role) values ($1,$2,'organizer') on conflict (trip_id,user_id) do update set role = 'organizer'`, [id, ORG])
    for (const n of people) await own(`insert into trip_participants(trip_id,user_id) values ($1,$2)`, [id, P(n)])
    return id
  }
  const row = async (t, n) => (await own(`select confirmation_status::text s, confirmation_note note, reply_set_by by, active from trip_participants where trip_id=$1 and user_id=$2`, [t, P(n)]))[0]

  // the person's own actions
  const self = (t, n, status) => as(P(n), `update trip_participants set confirmation_status = $3::confirmation_status, confirmation_note = null, conditional_type = 'none', conditional_date = null where trip_id = $1 and user_id = $2 returning 1`, [t, P(n), status])
  const leave = (t, n) => as(P(n), `select leave_trip($1) j`, [t])
  // the organiser's
  const rpc = (t, n, status, note = null) => as(ORG, `select set_reply_for($1,$2,$3,$4) s`, [t, P(n), status, note])
  const direct = (t, n, status) => as(ORG, `update trip_participants set confirmation_status = $3::confirmation_status where trip_id = $1 and user_id = $2 returning 1`, [t, P(n), status])
  const resetAll = t => as(ORG, `select reset_trip_confirmations($1, true) j`, [t])
  const remove = (t, n) => as(ORG, `update trip_participants set active = false where trip_id = $1 and user_id = $2 returning 1`, [t, P(n)])
  const addBack = (t, n) => as(ORG, `select add_trip_participant($1,$2)`, [t, P(n)])

  const must = async (label, p) => { const x = await p; eq(`sm set-up: ${label}`, said(x), 'ok') }

  // ------------------------------------------------------------------------------------------------- the table
  // from-state: how it was reached, what the row then holds, and whose it is ('nobody' = never answered or withdrawn, 'organiser' = written down, 'own' = theirs for good)
  const FROM = [
    ['never answered', 'nobody', 'pending', async () => {}],
    ['organiser wrote going', 'organiser', 'confirmed', t => must('o', rpc(t, 2, 'confirmed'))],
    ['organiser wrote not sure', 'organiser', 'interested', t => must('o', rpc(t, 2, 'interested'))],
    ['organiser wrote not going', 'organiser', 'declined', t => must('o', rpc(t, 2, 'declined'))],
    ['organiser wrote it directly', 'organiser', 'interested', t => must('o', direct(t, 2, 'interested'))],
    ['organiser wrote, then a reset', 'nobody', 'pending', async t => { await must('o', rpc(t, 2, 'confirmed')); await must('r', resetAll(t)) }],
    ['they said going', 'own', 'confirmed', t => must('s', self(t, 2, 'confirmed'))],
    ['they said not sure', 'own', 'interested', t => must('s', self(t, 2, 'interested'))],
    ['they said not going', 'own', 'declined', t => must('s', self(t, 2, 'declined'))],
    ['they said if', 'own', 'conditional', t => must('s', self(t, 2, 'conditional'))],
    ['they joined the waitlist', 'own', 'waitlist', t => must('s', self(t, 2, 'waitlist'))],
    ['they answered over the organiser', 'own', 'declined', async t => { await must('o', rpc(t, 2, 'confirmed')); await must('s', self(t, 2, 'declined')) }],
    ['they said the same as the organiser wrote', 'own', 'interested', async t => { await must('o', rpc(t, 2, 'interested')); await must('s', self(t, 2, 'interested')) }],
    ['they withdrew their own answer', 'nobody', 'pending', async t => { await must('s', self(t, 2, 'declined')); await must('s', self(t, 2, 'pending')) }],
    ['they said not going, then a reset', 'own', 'pending', async t => { await must('s', self(t, 2, 'declined')); await must('r', resetAll(t)) }],
    ['they said going, then a reset', 'own', 'pending', async t => { await must('s', self(t, 2, 'confirmed')); await must('r', resetAll(t)) }],
    ['they said not going, then removed and added back', 'own', 'pending', async t => { await must('s', self(t, 2, 'declined')); await must('x', remove(t, 2)); await must('a', addBack(t, 2)) }],
    ['they said not sure, the organiser cleared it', 'own', 'pending', async t => { await must('s', self(t, 2, 'interested')); await must('o', direct(t, 2, 'pending')) }],
    ['they left, and were added back', 'own', 'pending', async t => { await must('l', leave(t, 2)); await must('a', addBack(t, 2)) }],
  ]
  const TO = ['confirmed', 'interested', 'declined']
  const REFUSAL = { confirmed: 'they_said_yes', declined: 'they_said_no' }
  let cells = 0
  for (const [label, whose, holds, reach] of FROM) {
    for (const to of TO) {
      for (const actor of ['organiser', 'organiser direct', 'the person', 'another member']) {
        const t = await mkTrip([2, 3])
        await reach(t)
        const before = await row(t, 2)
        if (to === TO[0] && actor === 'organiser') eq(`sm ${label}: holds`, before.s, holds)
        const x = actor === 'organiser' ? await rpc(t, 2, to) : actor === 'organiser direct' ? await direct(t, 2, to) : actor === 'the person' ? await self(t, 2, to) : await as(P(3), `select set_reply_for($1,$2,$3) s`, [t, P(2), to])
        const after = await row(t, 2)
        const tag = `sm [${label}] x ${to} x ${actor}`
        cells++
        if (actor === 'the person') eq(tag, [said(x), after.s, after.by], ['ok', to, null])
        else if (actor === 'another member') eq(tag, [said(x), after], ['not_organizer', before])
        else if (before.s === to) eq(`${tag}: nothing changes`, [after.s, after.by], [before.s, before.by])
        else if (whose === 'own') eq(`${tag}: refused`, [said(x), after], [before.s === holds && REFUSAL[holds] && holds !== 'pending' ? REFUSAL[holds] : 'they_answered', before])
        else eq(tag, [said(x), after.s, after.by], ['ok', to, ORG])
      }
    }
  }
  eq('sm: every cell of the table was run', cells, FROM.length * TO.length * 4)

  // ------------------------------------------------------------------------------------------------- random sequences
  let seed = 20261224
  const rnd = n => { seed = (seed * 48271) % 2147483647; return seed % n }
  const pick = a => a[rnd(a.length)]
  const PEOPLE = [2, 3, 4]
  const OPS = ['self', 'self', 'self', 'leave', 'rpc', 'rpc', 'rpc', 'rpc', 'direct', 'direct', 'reset', 'remove', 'addBack', 'addBack', 'offer']
  const ANSWERS = ['confirmed', 'interested', 'declined', 'conditional', 'waitlist']
  const broken = []
  let steps = 0, refusals = 0
  for (let s = 0; s < 120; s++) {
    const t = await mkTrip(PEOPLE, pick([null, 1, 2]))
    const mine = {}          // the person's own last answer, as the database stored it at that moment; absent: never answered or withdrawn
    const trail = []
    for (let i = 0; i < 14; i++) {
      const n = pick(PEOPLE), op = pick(OPS)
      const was = await row(t, n)
      const status = op === 'self' ? pick([...ANSWERS, 'pending']) : op === 'rpc' ? pick(['confirmed', 'interested', 'declined']) : op === 'direct' ? pick([...ANSWERS, 'pending']) : null
      const x = op === 'self' ? await self(t, n, status) : op === 'leave' ? await leave(t, n) : op === 'rpc' ? await rpc(t, n, status, pick([null, 'told me']))
        : op === 'direct' ? await direct(t, n, status) : op === 'reset' ? await resetAll(t) : op === 'remove' ? await remove(t, n) : op === 'addBack' ? await addBack(t, n)
        : await as(ORG, `select offer_waitlist_place($1,$2) j`, [t, P(n)])
      steps++
      if (x.e) refusals++
      trail.push(`${op} ${n} ${status ?? ''} -> ${said(x)}`)
      const now = await row(t, n)
      if (!x.e && op === 'self' && x.n > 0) { if (status === 'pending') delete mine[n]; else mine[n] = now.s }
      if (!x.e && op === 'leave' && was.active && !now.active && mine[n] !== 'declined') mine[n] = now.s
      for (const p of PEOPLE) {
        const r = await row(t, p)
        // the invariant: where they have an answer of their own, the row holds that answer, or no answer at all; never anybody else's
        if (mine[p] !== undefined && ANSWERS.includes(r.s) && (r.s !== mine[p] || r.by !== null)) broken.push({ s, i, p, mine: mine[p], row: r, trail: trail.slice(-6) })
      }
      if (broken.length) break
    }
    if (broken.length) break
  }
  eq('sm: over random sequences nobody else ever changes a person\'s own answer', broken.slice(0, 2), [])
  ok('sm: the sequences did run, and refused things', steps > 1000 && refusals > 100, [steps, refusals])
  await d.close?.()
}
