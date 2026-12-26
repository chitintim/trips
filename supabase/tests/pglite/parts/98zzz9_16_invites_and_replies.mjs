// ======================================================================================================================================
// THE INVITATION PREVIEW AND REPLYING FOR SOMEONE (20261224120000, package P16). On its own LIVE-SHAPED database (lib/liveDb.mjs), not the shared stand-in:
// every status x capacity x offer x role, the capacity parity cases through the new path, the column guard, the preview, and apply / rollback / lockdown-first.
// ======================================================================================================================================
{
  const { buildLiveDb, migrations: all16, LIVE_NEWEST: newest16, ADMIN: admin16 } = await import('../../lib/liveDb.mjs')
  const MIG = '20261224120000_invites_and_replies_for_someone.sql'
  const file = f => fs.readFileSync(path.join(ROOT, 'supabase', f), 'utf8')
  const cases = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/features/people/lib/capacityRuleCases.json'), 'utf8')).cases
  const P = n => U(200 + n) // seeded: 201..212

  const build = async ({ lockdownFirst }) => {
    const { db: d, problems } = await buildLiveDb()
    eq('p16: the live-shaped database builds', problems, [])
    const reset = () => d.exec('RESET ROLE; SET search_path = public, extensions')
    const apply = async sql => { try { await d.exec(`BEGIN; SET LOCAL money_lockdown.rehearsal = 'on';\n${sql}\n;COMMIT;`); await reset(); return null } catch (e) { await d.exec('ROLLBACK').catch(() => {}); await reset(); return e.message } }
    for (const f of all16().filter(f => f.slice(0, 14) > newest16 && f < '20261224' && (lockdownFirst || !f.includes('money_lockdown')))) eq(`p16: ${f} applies`, await apply(file('migrations/' + f)), null)
    return { d, reset, apply }
  }

  const catalogue = async d => (await d.query(`select p.oid::regprocedure::text s, has_function_privilege('anon', p.oid, 'EXECUTE') a, coalesce(p.proacl::text, '') acl, md5(prosrc) m
    from pg_proc p where p.pronamespace = 'public'::regnamespace order by 1`)).rows

  const { d, reset, apply } = await build({ lockdownFirst: false })
  const before = await catalogue(d)
  eq('p16: applies', await apply(file('migrations/' + MIG)), null)
  eq('p16: applies again', await apply(file('migrations/' + MIG)), null)
  const after = await catalogue(d)
  const anon = rows => rows.filter(r => r.a).map(r => r.s).sort()
  eq('p16: signed out can call exactly what it could before', anon(after), anon(before))
  eq('p16: the preview keeps its grants', after.find(r => r.s.startsWith('get_invitation_preview')).acl.split(/[{,}]/).filter(Boolean).sort(), before.find(r => r.s.startsWith('get_invitation_preview')).acl.split(/[{,}]/).filter(Boolean).sort())

  const claims = async (uid, role) => {
    const c = uid ? { sub: uid, role: role ?? 'authenticated' } : role ? { role } : null
    await d.query(`select set_config('request.jwt.claims', $1, false), set_config('request.jwt.claim.sub', $2, false), set_config('request.jwt.claim.role', $3, false)`, [c ? JSON.stringify(c) : '', uid ?? '', c?.role ?? ''])
  }
  const own = async (sql, p) => { await reset(); await claims(null); return (await d.query(sql, p)).rows }
  const one = async (sql, p) => (await own(sql, p))[0]
  const call = async (who, sql, p) => {
    await reset()
    if (who === 'anon') { await claims(null, 'anon'); await d.exec('SET ROLE anon') } else if (who === 'svc') { await claims(null, 'service_role'); await d.exec('SET ROLE service_role') } else { await claims(who); await d.exec('SET ROLE authenticated') }
    try { const r = await d.query(sql, p); return { r: r.rows[0], rows: r.rows } } catch (e) { return { e } } finally { await reset(); await claims(null) }
  }
  const reply = async (who, trip, person, status, note) => {
    const x = await call(who, `select set_reply_for($1, $2, $3, $4) s`, [trip, person, status, note ?? null])
    return x.e ? x.e.hint || x.e.code : x.r.s
  }
  const refusedP = async (label, who, hint, sql, p) => { const x = await call(who, sql, p); ok(label, !!x.e && (x.e.hint === hint || x.e.code === hint), x.e ? [x.e.code, x.e.hint, x.e.message] : 'it was allowed') }

  let seq = 0
  // people: [n, status, {offer:'live'|'expired', joined, active, by}]; person 1 is always the organiser and is not going
  const trip = async (people, { cap = null, tracking = true, start = 30, end = 33, extra = '' } = {}) => {
    const id = `10000000-0000-0000-0000-0000016${String(++seq).padStart(5, '0')}`
    await own(`insert into trips(id,name,location,created_by,base_currency,start_date,end_date,confirmation_enabled,capacity_limit) values ($1,'Replies','x',$2,'GBP',current_date+$3::int,current_date+$4::int,$5,$6)`, [id, P(1), start, end, tracking, cap])
    await own(`insert into trip_participants(trip_id,user_id,role) values ($1,$2,'organizer') on conflict (trip_id,user_id) do update set role = 'organizer'`, [id, P(1)])
    await d.exec('ALTER TABLE trip_participants DISABLE TRIGGER trigger_enforce_capacity')
    for (const [n, status, o = {}] of people) {
      await own(`insert into trip_participants(trip_id,user_id,role,active,confirmation_status,confirmed_at,waitlisted_at,waitlist_offer_expires_at,reply_set_by,reply_set_at)
        values ($1,$2,'participant',$3,$4,$5::timestamptz,$6::timestamptz,$7::timestamptz,$8::uuid,$9::timestamptz)`,
        [id, P(n), o.active !== false, status, status === 'confirmed' ? new Date().toISOString() : null, status === 'waitlist' ? new Date(Date.UTC(2026, 0, 1, 0, o.joined ?? 1)).toISOString() : null,
          o.offer ? new Date(Date.now() + (o.offer === 'live' ? 86400000 : -86400000)).toISOString() : null, o.by ?? null, o.by ? new Date().toISOString() : null])
    }
    await d.exec('ALTER TABLE trip_participants ENABLE TRIGGER trigger_enforce_capacity')
    if (extra) await own(`update trips set ${extra} where id = $1`, [id])
    return id
  }
  const row = (t, n) => one(`select confirmation_status::text s, confirmation_note note, reply_set_by by, reply_set_at at, waitlisted_at w, confirmed_at c, conditional_type::text ct from trip_participants where trip_id=$1 and user_id=$2`, [t, P(n)])
  const feed = async t => (await own(`select actor, entity, metadata from activity_feed where trip_id=$1 and verb='rsvp_changed'`, [t]))

  // ---------------- every status x asked x capacity (and the three offer states of the waitlist)
  // every answer twice: the person's own (nobody recorded as writing it) and one an organiser wrote down (round 3, behaviour M1: only the second may be written over)
  const answers = { confirmed: ['confirmed'], interested: ['interested'], declined: ['declined'], conditional: ['conditional'], waitlist: ['waitlist'], waitlist_live: ['waitlist', { offer: 'live' }], waitlist_expired: ['waitlist', { offer: 'expired' }] }
  const states = { pending: ['pending'] }
  for (const [name, [status, o]] of Object.entries(answers)) {
    states[`${name}_own`] = [status, o]
    states[`${name}_org`] = [status, { ...o, by: P(1) }]
  }
  let combos = 0
  const wrong = []
  for (const [name, [status, o]] of Object.entries(states)) {
    for (const asked of ['confirmed', 'interested', 'declined']) {
      for (const size of ['unlimited', 'room', 'full']) {
        const sits = status === 'confirmed'
        const cap = size === 'unlimited' ? null : size === 'room' ? 3 : sits ? 2 : 1
        const t = await trip([[2, status, o], [3, 'confirmed']], { cap })
        const was = await row(t, 2)
        const got = await reply(P(1), t, P(2), asked)
        const now = await row(t, 2)
        const theirs = !o?.by && status !== 'pending'
        const same = asked === status || (!theirs && asked === 'confirmed' && status === 'waitlist' && size === 'full')
        const refused = theirs && !same ? (status === 'confirmed' ? 'they_said_yes' : status === 'declined' ? 'they_said_no' : 'they_answered') : null
        const want = refused ?? (same ? status : asked === 'confirmed' && size === 'full' ? 'waitlist' : asked)
        const written = !refused && !same
        const fine = got === want && now.s === (refused ? status : want) && (written ? now.by === P(1) && !!now.at && now.ct === 'none' : now.by === was.by) &&
          (await feed(t)).length === (written ? 1 : 0) && (now.s === 'confirmed') === !!now.c && (now.s === 'waitlist') === !!now.w
        if (!fine) wrong.push({ name, asked, size, got, want, now })
        combos++
      }
    }
  }
  eq('p16: every status x asked x capacity x offer', wrong.slice(0, 5), [])
  eq('p16: ... all of them were run', combos, 135)

  // ---------------- never more than capacity, the queue, offers
  {
    const t = await trip([[2, 'confirmed', { by: P(1) }], [3, 'waitlist', { joined: 1, by: P(1) }], [4, 'waitlist', { joined: 2, offer: 'live', by: P(1) }], [5, 'pending']], { cap: 2 })
    eq('p16: somebody not waiting cannot jump the queue', await reply(P(1), t, P(5), 'confirmed'), 'waitlist')
    eq('p16: the queue waits for the offer holder', await reply(P(1), t, P(3), 'confirmed'), 'waitlist')
    eq('p16: ... and was not moved', [(await row(t, 3)).by, new Date((await row(t, 3)).w).getUTCMinutes()], [P(1), 1])
    eq('p16: a live offer is taken', await reply(P(1), t, P(4), 'confirmed'), 'confirmed')
    eq('p16: going never exceeds capacity', (await one(`select count(*)::int n from trip_participants where trip_id=$1 and active and confirmation_status='confirmed'`, [t])).n, 2)
  }

  // ---------------- the parity cases of capacityRuleCases.json, through set_reply_for
  let ran = 0
  for (const c of cases) {
    const num = id => Number(id.slice(1)) + 1 // u01 -> person 2 (person 1 is the organiser)
    // every reply in the case is one an organiser wrote down, so that the capacity rule is what is being asked (a person's own answer would be refused first)
    const t = await trip(c.people.map(p => [num(p.id), p.status, p.status === 'pending' ? p : { ...p, by: P(1) }]), { cap: c.capacity || null, tracking: c.tracking !== false })
    const got = await reply(P(1), t, P(num(c.actor)), 'confirmed')
    eq(`p16 parity: ${c.name}`, got, c.tracking === false ? 'replies_off' : c.expect)
    ran++
  }
  eq('p16: every parity case ran', ran, cases.length)

  // ---------------- who may, and when
  {
    const t = await trip([[2, 'pending'], [3, 'pending'], [6, 'pending', { active: false }]], {})
    await own(`insert into trip_participants(trip_id,user_id,role,active) values ($1,$2,'organizer',false)`, [t, P(7)])
    for (const [label, who, want] of [['a member', P(3), 'not_organizer'], ['an outsider', P(12), 'not_organizer'], ['a removed organiser', P(7), 'not_organizer'], ['signed out', 'anon', '42501'], ['the service role', 'svc', '42501']]) {
      eq(`p16: ${label} is refused`, await reply(who, t, P(2), 'declined'), want)
    }
    eq('p16: a site admin who is not on the trip may', await reply(admin16, t, P(2), 'declined'), 'declined')
    eq('p16: not for yourself', await reply(P(1), t, P(1), 'declined'), 'self')
    eq('p16: not for a removed person', await reply(P(1), t, P(6), 'declined'), 'not_on_trip')
    eq('p16: not for a stranger', await reply(P(1), t, P(12), 'declined'), 'not_on_trip')
    for (const bad of ['waitlist', 'pending', 'cancelled', 'conditional', null]) eq(`p16: status ${bad} is refused`, await reply(P(1), t, P(3), bad), 'bad_status')
    eq('p16: a long note is refused', await reply(P(1), t, P(3), 'declined', 'x'.repeat(501)), 'note_too_long')
    eq('p16: 500 is fine', await reply(P(1), t, P(3), 'declined', 'x'.repeat(500)), 'declined')
    eq('p16: the note on a written-down reply can be corrected', [await reply(P(1), t, P(3), 'declined', '  away that week '), (await row(t, 3)).note], ['declined', 'away that week'])
    eq('p16: the activity line says who and for whom', (await feed(t)).find(f => f.metadata.for === P(3)), { actor: P(1), entity: { id: P(3), type: 'confirmation', label: 'declined' }, metadata: { for: P(3) } })
    for (const [label, opts, want] of [
      ['replies off', { tracking: false }, 'replies_off'], ['over', { start: -9, end: -3 }, 'trip_over'], ['marked completed', { extra: `status = 'trip_completed'` }, 'trip_over'],
      ['archived', { extra: `archived_at = now()` }, 'archived'], ['on its last day', { start: -3, end: 1 }, 'interested'], ['past the reply-by', { extra: `confirmation_deadline = now() - interval '9 days'` }, 'interested'],
    ]) eq(`p16: a trip that is ${label}`, await reply(P(1), await trip([[2, 'pending']], opts), P(2), 'interested'), want)
  }

  // ---------------- the two columns: nobody signed in writes them
  {
    const t = await trip([[2, 'pending'], [3, 'pending']], {})
    for (const [label, who] of [['the organiser', P(1)], ['a site admin', admin16], ['the person', P(2)]]) {
      await refusedP(`p16: ${label} cannot write reply_set_by`, who, 'forbidden', `update trip_participants set reply_set_by = $3 where trip_id=$1 and user_id=$2`, [t, P(2), P(3)])
      await refusedP(`p16: ${label} cannot write reply_set_at`, who, 'forbidden', `update trip_participants set reply_set_at = now() where trip_id=$1 and user_id=$2`, [t, P(2)])
    }
    await refusedP('p16: ... nor with a status in the same write', P(1), 'forbidden', `update trip_participants set confirmation_status='declined', reply_set_by=$3, reply_set_at=now() where trip_id=$1 and user_id=$2`, [t, P(2), P(1)])
    await refusedP('p16: ... nor on a new row', P(1), '42501', `insert into trip_participants(trip_id,user_id,reply_set_by) values ($1,$2,$3)`, [t, P(4), P(1)])
    await refusedP('p16: ... nor by an upsert', P(1), '42501', `insert into trip_participants(trip_id,user_id) values ($1,$2) on conflict (trip_id,user_id) do update set reply_set_by = $3`, [t, P(2), P(1)])
    ok('p16: writing back the empty value is allowed', !(await call(P(1), `update trip_participants set reply_set_by = null where trip_id=$1 and user_id=$2`, [t, P(2)])).e)
    await reply(P(1), t, P(2), 'declined')
    await refusedP('p16: a mark cannot be taken off directly either', P(1), 'forbidden', `update trip_participants set reply_set_by = null where trip_id=$1 and user_id=$2`, [t, P(2)])
    // the guard's older rules still hold
    await refusedP('p16: a member still cannot change roles', P(2), 'forbidden', `update trip_participants set role='organizer' where trip_id=$1 and user_id=$2`, [t, P(2)])
    await refusedP('p16: ... nor offer themself a place', P(2), 'forbidden', `update trip_participants set waitlist_offer_expires_at = now() + interval '1 day' where trip_id=$1 and user_id=$2`, [t, P(2)])
  }

  // ---------------- when the mark goes
  {
    const marked = async () => { const t = await trip([[2, 'pending'], [3, 'pending']], {}); await reply(P(1), t, P(2), 'interested', 'maybe'); return t }
    const gone = async (label, run, stays = false) => {
      const t = await marked()
      const x = await run(t)
      ok(`p16: ${label}: the write works`, !x.e, x.e?.message)
      eq(`p16: ${label}: the mark ${stays ? 'stays' : 'goes'}`, (await row(t, 2)).by, stays ? P(1) : null)
    }
    await gone('the person gives the same answer', t => call(P(2), `update trip_participants set confirmation_status='interested', confirmation_note=null where trip_id=$1 and user_id=$2`, [t, P(2)]))
    await gone('the person changes it', t => call(P(2), `update trip_participants set confirmation_status='declined' where trip_id=$1 and user_id=$2`, [t, P(2)]))
    await gone('the person mutes reminders', t => call(P(2), `update trip_participants set reminders_muted = true where trip_id=$1 and user_id=$2`, [t, P(2)]), true)
    // still not the person's own words, so it stays marked as written down (review 117, S1)
    await gone('an organiser changes it the old way', t => call(P(1), `update trip_participants set confirmation_status='declined' where trip_id=$1 and user_id=$2`, [t, P(2)]), true)
    await gone('an organiser touches only the role', t => call(P(1), `update trip_participants set role='organizer' where trip_id=$1 and user_id=$2`, [t, P(2)]), true)
    await gone('replies are reset', t => call(P(1), `select reset_trip_confirmations($1)`, [t]))
    await gone('the person is removed', t => call(P(1), `update trip_participants set active=false where trip_id=$1 and user_id=$2`, [t, P(2)]))
    await gone('the person leaves', t => call(P(2), `select leave_trip($1)`, [t]))
  }

  // ---------------- the invitation preview
  {
    const keysBefore = ['trip_name', 'location', 'start_date', 'end_date', 'accent_seed', 'estimated_cost', 'cost_currency', 'confirmed_count', 'organizer_first_name']
    const keys = [...keysBefore, 'places_left', 'is_full', 'reply_by', 'organizer_message', 'dates_pending']
    const t = await trip([[2, 'confirmed'], [3, 'waitlist'], [4, 'confirmed', { active: false }], [5, 'interested']], { cap: 3 })
    await own(`update users set full_name = 'Olive Organiser', first_name = 'Olive' where id=$1`, [P(1)])
    const code = (await call(P(1), `select code from create_trip_invitation($1)`, [t])).r.code
    const see = async c => (await call('anon', `select to_jsonb(r) j from get_invitation_preview($1) r`, [c ?? code])).rows?.map(x => x.j)
    const set = (sql, p) => own(`update trips set ${sql} where id = '${t}'`, p)
    await set(`confirmation_message = '  Are you in?  ', confirmation_deadline = null`)
    let [j] = await see()
    eq('p16: exactly these fields, and no total number of places', Object.keys(j).sort(), [...keys].sort())
    // review 115 section 4: a message written before the box existed is hidden, and stays hidden when something else is saved
    eq('p16: the column starts false on every trip', (await one(`select count(*)::int n from trips where message_on_invite is distinct from false`)).n, 0)
    eq('p16: an existing message is hidden', j.organizer_message, null)
    // T39: dates still being chosen. Only a true true counts, as in the app; anything else in the settings is "decided", never an error
    eq('T39: nothing said: the dates are the dates', j.dates_pending, false)
    for (const [label, settings, want] of [
      ['pending', '{"dates_pending": true}', true], ['decided', '{"dates_pending": false}', false], ['a word', '{"dates_pending": "soon"}', false], ['the word true', '{"dates_pending": "true"}', false],
      ['a number', '{"dates_pending": 1}', false], ['an object', '{"dates_pending": {}}', false], ['not an object', '[true]', false], ['nothing at all', null, false],
    ]) {
      await set(`chase_settings = $1::jsonb`, [settings])
      eq(`T39: ${label}`, (await see())[0].dates_pending, want)
    }
    await set(`chase_settings = null`)
    await set(`confirmation_deadline = now() + interval '20 days'`)
    eq('p16: still hidden after the reply-by date alone is changed', (await see())[0].organizer_message, null)
    await set(`confirmation_deadline = null`)
    const denied = await call(P(2), `update trips set message_on_invite = true where id = $1 returning id`, [t])
    ok('p16: a member cannot tick the box', (!!denied.e || denied.rows.length === 0) && (await one(`select message_on_invite m from trips where id = $1`, [t])).m === false, denied.e?.message ?? denied.rows)
    ok('p16: an organiser can', !(await call(P(1), `update trips set message_on_invite = true where id = $1`, [t])).e)
    ;[j] = await see()
    eq('p16: places', [j.confirmed_count, j.places_left, j.is_full, j.reply_by, j.organizer_message], [1, 1, false, null, 'Are you in?'])
    ok('p16: no other person, address or id of theirs in it', !/Person|@|0000000002/.test(JSON.stringify(j).replace(t, '')) && j.organizer_first_name === 'Olive', j)
    await set(`capacity_limit = 1`)
    ;[j] = await see()
    eq('p16: never below nought', [j.places_left, j.is_full], [0, true])
    await set(`capacity_limit = null`)
    ;[j] = await see()
    eq('p16: no limit', [j.places_left, j.is_full], [null, false])
    for (const [label, zone, stored, want] of [
      ['a legacy date', null, `${NEXT_YEAR}-05-10T00:00:00Z`, `${NEXT_YEAR}-05-10`], ['a legacy date far west', 'America/Los_Angeles', `${NEXT_YEAR}-05-10T00:00:00Z`, `${NEXT_YEAR}-05-10`],
      ['end of day in Tokyo', 'Asia/Tokyo', `${NEXT_YEAR}-05-10T14:59:59.999Z`, `${NEXT_YEAR}-05-10`], ['end of day in Los Angeles', 'America/Los_Angeles', `${NEXT_YEAR}-05-11T06:59:59.999Z`, `${NEXT_YEAR}-05-10`],
      ['end of day, no zone (London, summer)', null, `${NEXT_YEAR}-05-10T22:59:59.999Z`, `${NEXT_YEAR}-05-10`],
    ]) {
      await set(`time_zone = $1, confirmation_deadline = $2`, [zone, stored])
      eq(`p16: reply by, ${label}`, (await see())[0].reply_by, want)
    }
    // a date that has passed on the trip's clock is not shown; today's is
    for (const [label, zone, days, shown] of [['yesterday', 'Asia/Tokyo', -1, false], ['today', 'Asia/Tokyo', 0, true], ['tomorrow', 'America/Los_Angeles', 1, true], ['ten days ago', null, -10, false], ['yesterday, far west', 'Pacific/Pago_Pago', -1, false]]) {
      const day = (await one(`select ((now() at time zone coalesce($1, 'Europe/London'))::date + $2::int)::text d`, [zone, days])).d
      await set(`time_zone = $1, confirmation_deadline = ($2::date + time '23:59:59') at time zone coalesce($1, 'Europe/London')`, [zone, day])
      eq(`p16: reply by ${label}`, (await see())[0].reply_by, shown ? day : null)
    }
    // a change of the words by anybody but whoever ticked (here the database itself) clears the tick (review 117, S4): it is ticked again
    await set(`confirmation_message = $1`, ['é'.repeat(900)])
    await set(`message_on_invite = true`)
    eq('p16: the message is cut at 500', [...(await see())[0].organizer_message].length, 500)
    await set(`confirmation_message = '   '`)
    await set(`message_on_invite = true`)
    eq('p16: a blank message is none', (await see())[0].organizer_message, null)
    await set(`confirmation_enabled = false, capacity_limit = 3, confirmation_message = 'secret'`)
    ;[j] = await see()
    eq('p16: replies off: the four are null and the rest is there', [j.places_left, j.is_full, j.reply_by, j.organizer_message, j.confirmed_count], [null, null, null, null, 1])
    ok('p16: what the old app reads is all still there', keysBefore.every(k => k in j))
    eq('p16: an unknown code is nothing', await see('NOSUCHCODE'), [])
    ok('p16: ... and is counted', (await one(`select count(*)::int n from invitation_attempts where code_attempted='NOSUCHCODE' and not success`)).n === 1)
    await own(`insert into invitation_attempts(code_attempted, success) select $1, false from generate_series(1, 31)`, [code])
    eq('p16: failures written against a code do not lock it (20261223148000: the lock is on the caller)', (await see()).length, 1)
    await own(`delete from invitation_attempts`)
    await own(`update invitations set expires_at = now() - interval '1 minute' where code = $1`, [code])
    eq('p16: an expired or switched-off link is nothing', await see(), [])
  }

  // ---------------- roll back, apply again; and with the money lockdown first
  {
    eq('p16: rollback runs', await (async () => { try { await reset(); await d.exec(file('rehearsal/' + MIG.replace('.sql', '_rollback.sql'))); await reset(); return null } catch (e) { return e.message } })(), null)
    const back = await catalogue(d)
    eq('p16: rollback restores the two bodies and removes the new functions', back.map(r => [r.s, r.m, r.a]), before.map(r => [r.s, r.m, r.a]))
    eq('p16: applies after the rollback', await apply(file('migrations/' + MIG)), null)
    const L = await build({ lockdownFirst: true })
    eq('p16: applies after the money lockdown', await L.apply(file('migrations/' + MIG)), null)
    let msg = null
    const M2 = await build({ lockdownFirst: true })
    try { await M2.d.exec(file('rehearsal/' + MIG.replace('.sql', '_rehearsal.sql'))) } catch (e) { msg = e.message }
    ok('p16: the rehearsal passes with the lockdown applied', !!msg && msg.startsWith('REHEARSAL PASS'), msg?.slice(0, 900))
    await L.d.close?.(); await M2.d.close?.()
  }
  await d.close?.()
}
