// ======================================================================================================================================
// THE SECOND SECURITY REVIEW OF THE FOURTH BATCH (review 122), its probes as checks, on a LIVE-SHAPED database: the contact hotfix first, then rows made BEFORE the
// hotfix's time (all of them trusted, by ruling), rows made AFTER it (trusted only by the person's own action, however they are dressed up), then the batch.
// ======================================================================================================================================
{
  const live = await import('../../lib/liveDb.mjs')
  const read = f => fs.readFileSync(path.join(ROOT, 'supabase', f), 'utf8')
  const MIGC = '20261224130000_who_sees_contact_details.sql'
  const { db: d, problems } = await live.buildLiveDb()
  eq('r2: the live-shaped database builds', problems, [])
  const reset = () => d.exec('RESET ROLE; SET search_path = public, extensions')
  const apply = async sql => { try { await d.exec(`BEGIN; SET LOCAL money_lockdown.rehearsal = 'on';\n${sql}\n;COMMIT;`); await reset(); return null } catch (e) { await d.exec('ROLLBACK').catch(() => {}); await reset(); return e.message } }
  for (const f of live.migrations().filter(f => f.slice(0, 14) > live.LIVE_NEWEST && f < MIGC && !f.includes('lockdown'))) eq(`r2: ${f} applies`, await apply(read('migrations/' + f)), null)

  const claims = async uid => {
    const c = uid === 'svc' ? { role: 'service_role' } : uid === 'anon' ? { role: 'anon' } : uid ? { sub: uid, role: 'authenticated' } : null
    await d.query(`select set_config('request.jwt.claims', $1, false), set_config('request.jwt.claim.sub', $2, false), set_config('request.jwt.claim.role', $3, false)`, [c ? JSON.stringify(c) : '', c?.sub ?? '', c?.role ?? ''])
  }
  const own = async (sql, p) => { await reset(); await claims(null); return (await d.query(sql, p)).rows }
  const as = async (uid, sql, p) => {
    await reset(); await claims(uid)
    await d.exec(`SET ROLE ${uid === 'svc' ? 'service_role' : uid === 'anon' ? 'anon' : 'authenticated'}`)
    try { const r = await d.query(sql, p); return { r: r.rows[0], rows: r.rows, n: r.affectedRows ?? r.rows.length } } catch (e) { return { e } } finally { await reset(); await claims(null) }
  }
  const said = x => x.e ? (x.e.hint || x.e.code) : 'ok'
  const uuid = () => crypto.randomUUID()
  const P = n => U(200 + n)
  for (let n = 13; n <= 90; n++) await own(`insert into auth.users(id, email) values ($1,$2) on conflict do nothing`, [P(n), `r2-${n}@invalid.example`])
  await own(`update users set full_name = 'Person ' || right(id::text, 2), payment_details = '{"note":"SORT 00-00-00"}'::jsonb where id::text like '%-0000000002__' or right(id::text, 3)::int between 213 and 290`).catch(async () =>
    own(`update users set full_name = 'Person', payment_details = '{"note":"SORT 00-00-00"}'::jsonb`))
  const mk = async (u, { replies = true, start = 30, end = 33 } = {}) => {
    const id = uuid()
    const body = JSON.stringify({ name: 't', location: 'x', start_date: `${NEXT_YEAR}-05-01`, end_date: `${NEXT_YEAR}-05-04` })
    eq('r2: a trip is made', said(await as(u, `select create_trip_v2($1::jsonb, null, $2) j`, [body, id])), 'ok')
    await own(`update trips set confirmation_enabled = $2, start_date = current_date + $3::int, end_date = current_date + $4::int where id = $1`, [id, replies, start, end])
    const code = (await as(u, `select code from create_trip_invitation($1)`, [id])).r.code
    return { id, code }
  }
  const join = (u, t) => as(u, `select join_trip_via_link($1) j`, [t.code])
  const answer = (t, u, status, by = u) => as(by, `update trip_participants set confirmation_status = $3::confirmation_status where trip_id = $1 and user_id = $2 returning 1`, [t, u, status])
  const add = (org, t, u) => as(org, `select add_trip_participant($1,$2)`, [t, u])
  const pay = async (who, of) => (await as(who, `select count(*)::int n from get_payees($1::uuid[])`, [`{${of}}`])).r?.n
  const mails = async (who, t, of) => (await as(who, `select count(*)::int n from get_trip_emails($1) where user_id = $2`, [t, of])).r?.n
  const users = async (who, of) => (await as(who, `select count(*)::int n from users where id = $1`, [of])).r?.n
  const held = async (t, u) => ((await as('svc', `select emails_held_back(array[$1]::uuid[]) j`, [t])).r?.j ?? []).includes(`${t}:${u}`)
  const joined = async (t, u) => (await own(`select count(*)::int n from trip_joins where trip_id = $1 and user_id = $2 and ended_at is null`, [t, u]))[0].n

  // ------------------------------------------------------------------------------------------------------------- M2: the cutoff
  // before the hotfix: an organiser adds somebody (trusted by ruling), somebody else is added and removed
  const ORG = P(13), ADDED_OLD = P(14), GONE_OLD = P(15), LINK_OLD = P(16), ATT = P(30), VICTIM = P(33)
  const old = await mk(ORG)
  await join(LINK_OLD, old)
  await own(`insert into trip_participants(trip_id,user_id) values ($1,$2), ($1,$3)`, [old.id, ADDED_OLD, GONE_OLD])
  await own(`update trip_participants set active = false where trip_id = $1 and user_id = $2`, [old.id, GONE_OLD])
  // the attacker and the victim share an earlier trip
  await join(ATT, old); await join(VICTIM, old)
  const spam = []
  for (let i = 0; i < 7; i++) spam.push(await mk(ATT))
  // the hotfix "went on" here: every row made so far is from before the cut-off (the one constant), every row made from now on is after it
  const { HOTFIX_CUTOFF: cutoff, HOTFIX_RECORDED, HOTFIX_SET } = await import('../../lib/hotfixAt.mjs')
  await own(`update trip_participants set created_at = timestamptz '${cutoff}' - interval '1 day'`)
  await own(`update activity_feed set created_at = timestamptz '${cutoff}' - interval '1 day' where verb = 'participant_joined'`)
  // after the hotfix, before the batch: every way there is of dressing an added person up
  const forge = [
    ['only added', async () => ({ rows: [1] })],
    ['a reply written by the organiser', t => answer(t, VICTIM, 'confirmed', ATT)],
    ['a note written by the organiser', t => as(ATT, `update trip_participants set confirmation_note = 'n' where trip_id = $1 and user_id = $2 returning 1`, [t, VICTIM])],
    ['a plan entry signed with their name', t => as(ATT, `insert into trip_timeline_events(trip_id,created_by,title,event_date) values ($1,$2,'e',current_date+30) returning 1`, [t, VICTIM])],
    ['a to-do ticked in their name', t => as(ATT, `insert into trip_checklists(trip_id,created_by,title,done_by) values ($1,$2,'c',$3) returning 1`, [t, ATT, VICTIM])],
    ['the row dated back before the hotfix', t => as(ATT, `update trip_participants set created_at = '2026-01-01' where trip_id = $1 and user_id = $2 returning 1`, [t, VICTIM])],
    ['a payment in their name', t => as(ATT, `insert into settlements(trip_id,from_user_id,to_user_id,amount,currency,status,created_by) values ($1,$2,$3,1,'GBP','marked_paid',$3) returning 1`, [t, ATT, VICTIM])],
  ]
  for (const [i, [label, f]] of forge.entries()) {
    eq(`r2 M2 set-up: ${label}: added`, said(await add(ATT, spam[i].id, VICTIM)), 'ok')
    await f(spam[i].id)
  }
  const LINK_NEW = P(17), MAKER_NEW = P(18), ADDED_NEW = P(19)
  await join(LINK_NEW, old)
  const made = await mk(MAKER_NEW)
  eq('r2 M2 set-up: a legitimate add after the hotfix', said(await add(ORG, made.id, ADDED_NEW).then(async x => x.e ? (await own(`insert into trip_participants(trip_id,user_id) values ($1,$2)`, [made.id, ADDED_NEW]), { rows: [] }) : x)), 'ok')

  // one cut-off and no other, and the hotfix on record (review 127, note 3)
  const sql = read('migrations/' + MIGC)
  const given = v => apply(`SET LOCAL contacts.hotfix_applied_at = '${v}';\n` + sql)
  await d.exec(HOTFIX_RECORDED)
  for (const [label, attempt] of [['nothing given', () => apply(sql)], ['empty', () => given('')], ['1970', () => given('1970-01-01+00')], ['a second early', () => given('2026-12-24 02:40:33+00')],
    ['a second late', () => given('2026-12-24 02:40:35+00')], ['no zone', () => given('2026-12-24 02:40:34')], ['the same moment in another zone', () => given('2026-12-24 10:40:34+08')], ['the future', () => given('2099-01-01+00')]]) {
    ok(`r2 M2: ${label}: refused, loudly`, /cut-off must be stated exactly/.test(await attempt() ?? ''))
  }
  await own(`delete from supabase_migrations.schema_migrations where version = '20261223147000'`)
  ok('r2 M2: the right time, but the hotfix not on record: refused', /not in supabase_migrations/.test(await given(cutoff) ?? ''))
  eq('r2 M2: and nothing was made', (await own(`select to_regclass('public.trip_joins') is null f`))[0].f, true)
  const pre = async () => { await reset(); const rows = (await d.exec(read('rehearsal/' + MIGC.replace('.sql', '_preflight.sql')))).flatMap(r => r.rows ?? []); await reset(); return rows[0] }
  eq('r2 M2: the pre-flight says when the hotfix is not on record', (await pre())?.hotfix_recorded, false)
  await d.exec(HOTFIX_RECORDED)
  const withTime = await pre()
  eq('r2 M2: the pre-flight with it on record', [withTime?.hotfix_recorded, new Date(withTime?.cutoff).toISOString()], [true, '2026-12-24T02:40:34.000Z'])
  const sides = (await own(`select count(*) filter (where created_at < $1)::int b, count(*) filter (where created_at >= $1)::int a from trip_participants`, [cutoff]))[0]
  eq('r2 M2: it counts the rows on each side of the cut-off', [Number(withTime?.participant_rows_before_cutoff), Number(withTime?.participant_rows_after_cutoff)], [sides.b, sides.a])
  eq('r2 M2: the batch applies, told the constant', await apply(HOTFIX_SET + sql), null)
  eq('r2 M2: and applies again with nothing to tell', await apply(sql), null)
  eq('r2 M2: after the cut-off, without an own action = what the pre-flight said', Number(withTime?.after_cutoff_without_own_action),
    (await own(`select count(*)::int n from trip_participants p where p.created_at >= $1 and not exists (select 1 from trip_joins j where j.trip_id=p.trip_id and j.user_id=p.user_id)`, [cutoff]))[0].n)

  for (const [i, [label]] of forge.entries()) eq(`r2 M2: ${label}: not joined, nothing to read, held back`,
    [await joined(spam[i].id, VICTIM), await mails(ATT, spam[i].id, VICTIM), await held(spam[i].id, VICTIM)], [0, 0, true])
  eq('r2 M2: every row from before the hotfix counts as joined (the organiser-added one too); the removed one has ended',
    [await joined(old.id, ORG), await joined(old.id, ADDED_OLD), await joined(old.id, LINK_OLD), await joined(old.id, GONE_OLD)], [1, 1, 1, 0])
  eq('r2 M2: after the hotfix, using the link or making the trip is one\'s own action; being added is not',
    [await joined(old.id, LINK_NEW), await joined(made.id, MAKER_NEW), await joined(made.id, ADDED_NEW)], [1, 1, 0])
  eq('r2 M2: the pre-flight counted both', [Number(withTime?.participants_grandfathered), Number(withTime?.participants_not_yet_joined)],
    [Number((await own(`select count(*)::int n from trip_participants where active and created_at < $1`, [cutoff]))[0].n) - 1,
      Number((await own(`select count(*)::int n from trip_participants p where p.active and not exists (select 1 from trip_joins j where j.trip_id=p.trip_id and j.user_id=p.user_id and j.ended_at is null)`))[0].n)])

  // the batch needs the hotfix
  {
    const w = await live.buildLiveDb()
    const run = async s => { try { await w.db.exec(`BEGIN; SET LOCAL money_lockdown.rehearsal = 'on';\n${s}\n;COMMIT;`); return null } catch (e) { await w.db.exec('ROLLBACK').catch(() => {}); return e.message } finally { await w.db.exec('RESET ROLE; SET search_path = public, extensions') } }
    for (const f of live.migrations().filter(f => f.slice(0, 14) > live.LIVE_NEWEST && f < MIGC && !f.includes('lockdown') && !f.includes('hotfix'))) await run(read('migrations/' + f))
    ok('r2 M2: it refuses on a database without the hotfix', /apply the hotfix/.test(await run(HOTFIX_SET + sql) ?? ''))
    await w.db.close?.()
  }

  // ------------------------------------------------------------------------------------------------------------- M1: what counts as joining, one function, every value
  const counts = async (kind, reply = null) => (await own(`select _counts_as_joining($1,$2) c`, [kind, reply]))[0].c
  for (const [kind, reply, want] of [
    ['made_trip', null, true], ['invite_link', null, true], ['invite_code', null, true],
    ['reply', 'confirmed', true], ['reply', 'interested', true], ['reply', 'conditional', true], ['reply', 'waitlist', true],
    ['reply', 'declined', false], ['reply', 'cancelled', false], ['reply', 'pending', false], ['reply', null, false],
    ...['expense', 'payment', 'payment_disputed', 'payment_confirmed', 'payment_declined', 'receipt_claim', 'claim_response', 'vote', 'selection', 'question_pass', 'comment', 'note', 'plan_entry', 'booking', 'todo_tick', 'action_completion', 'being_added', 'being_assigned', 'leaving', 'anything_else', null].map(k => [k, null, false]),
  ]) eq(`r2 M1 table: ${kind} ${reply ?? ''}`, await counts(kind, reply), want)

  // and the same, done for real by somebody who was only added: every reply value
  const host = await mk(ATT)
  let n = 40
  const fresh = async () => { const u = P(n++); await join(u, old); eq('r2 M1: added', said(await add(ATT, host.id, u)), 'ok'); return u }
  for (const [status, want] of [['confirmed', 1], ['interested', 1], ['conditional', 1], ['waitlist', 1], ['declined', 0], ['cancelled', 0], ['pending', 0]]) {
    const u = await fresh()
    eq(`r2 M1: their own reply "${status}" is written`, said(await answer(host.id, u, status)), 'ok')
    eq(`r2 M1: their own reply "${status}": joined, listed, mailed`, [await joined(host.id, u), await mails(ATT, host.id, u), await held(host.id, u)], [want, want, !want])
  }
  // and every activity kind, done by the added person themself
  const q = await own(`insert into planning_sections(trip_id, title, section_type) values ($1,'Q','activities') returning id`, [host.id])
  const o = await own(`insert into options(section_id, title) values ($1,'A') returning id`, [q[0].id])
  const spend = (u, payer, rest = {}) => as(u, `select save_expense($1::jsonb,$2::jsonb,$3) j`, [JSON.stringify({ trip_id: host.id, paid_by: payer, amount: 1, currency: 'GBP', description: 'y', category: 'other', payment_date: '2026-12-01', ...rest }), JSON.stringify([{ user_id: u, amount: 1, split_type: 'custom' }]), uuid()])
  for (const [kind, act] of [
    ['an expense', u => spend(u, u)],
    ['a payment they record', u => as(u, `select record_payment($1,$2,1,null,$3,null,null,null,true) j`, [host.id, ATT, uuid()])],
    ['disputing a payment somebody else recorded', async u => { await as(ATT, `select record_payment($1,$2,1,'note',$3,null,null,null,true) j`, [host.id, u, uuid()]); const s = (await own(`select id from settlements where trip_id=$1 and to_user_id=$2`, [host.id, u]))[0]?.id; return as(u, `select dispute_payment($1)`, [s]) }],
    ['a note', u => as(u, `insert into trip_notes(trip_id,user_id,content) values ($1,$2,'hello') returning 1`, [host.id, u])],
    ['a vote', u => as(u, `insert into option_votes(option_id,user_id) values ($1,$2) returning 1`, [o[0].id, u])],
    ['a choice', u => as(u, `insert into selections(option_id,user_id) values ($1,$2) returning 1`, [o[0].id, u])],
    ['a comment', u => as(u, `insert into comments(section_id,user_id,content) values ($1,$2,'c') returning 1`, [q[0].id, u])],
    ['a to-do', u => as(u, `insert into trip_checklists(trip_id,created_by,title,done_by) values ($1,$2,'c',$2) returning 1`, [host.id, u])],
    ['muting reminders', u => as(u, `update trip_participants set reminders_muted = true where trip_id=$1 and user_id=$2 returning 1`, [host.id, u])],
    ['a note on their reply alone', u => as(u, `update trip_participants set confirmation_note = 'x' where trip_id=$1 and user_id=$2 returning 1`, [host.id, u])],
  ]) {
    const u = await fresh()
    const x = await act(u)
    eq(`r2 M1: ${kind} is done`, said(x), 'ok')
    eq(`r2 M1: ${kind} does not count`, [await joined(host.id, u), await mails(ATT, host.id, u)], [0, 0])
  }
  // the reviewer's sequence: "not going" on the attacker's trip opens nothing
  eq('r2 M1: add the victim to another', said(await add(ATT, host.id, VICTIM)), 'ok')
  await answer(host.id, VICTIM, 'declined')
  eq('r2 M1: "not going" on the spam trip: no address, no bank details, no group message', [await mails(ATT, host.id, VICTIM), await held(host.id, VICTIM)], [0, true])
  eq('r2 M1: but it is theirs if they say they might come', [said(await answer(host.id, VICTIM, 'interested')), await mails(ATT, host.id, VICTIM)], ['ok', 1])

  // ------------------------------------------------------------------------------------------------------------- M3: removal, leaving and deletion cut access
  const VV = P(34), EV = P(31), O2 = P(35)
  await join(VV, old); await join(EV, old)
  await own(`update trips set confirmation_enabled = false where id = $1`, [old.id])
  await as(VV, `select set_payment_handles('{"monzo":"vv"}'::jsonb)`)
  const mine = await mk(EV, { replies: false })
  eq('r2 M3: the link holder adds the victim to a trip of their own', said(await add(EV, mine.id, VV)), 'ok')
  eq('r2 M3: while on the shared trip they read the row (as everybody on it does, until the lockdown)', await users(EV, VV), 1)
  await as(ORG, `update trip_participants set active = false where trip_id = $1 and user_id = $2`, [old.id, EV])
  eq('r2 M3: removed: nothing through their own trip: row, handles, bank details, address', [await users(EV, VV), (await as(EV, `select count(*)::int n from payment_handles where user_id=$1`, [VV])).r.n, await pay(EV, VV), await mails(EV, mine.id, VV)], [0, 0, 0, 0])
  eq('r2 M3: nor can the victim be added to a further trip by them', said(await add(EV, (await mk(EV)).id, VV)), 'not_addable')
  // other members still see an added person's name; somebody who left keeps theirs on the trip
  const T1 = await mk(ORG, { replies: false }); const Y = P(36), LEAVER = P(37)
  await join(Y, old); await join(LEAVER, old); await join(Y, T1)
  eq('r2 M3: the organiser adds a friend', said(await add(ORG, T1.id, LEAVER)), 'ok')
  eq('r2 M3: another member of that trip reads their name', await users(Y, LEAVER), 1)
  await own(`update trip_participants set active = false where trip_id = $1 and user_id = $2`, [T1.id, LEAVER])
  await as(LEAVER, `select leave_trip($1)`, [old.id])
  eq('r2 M3: somebody who left is still named to the trip', await users(ORG, LEAVER), 1)
  eq('r2 M3: but no details or address', [await pay(ORG, LEAVER), await mails(ORG, old.id, LEAVER)], [0, 0])
  // removal ends the mark: being added back needs a new action of their own (review note 1)
  const BACK = P(38); await join(BACK, old); await join(BACK, T1)
  await as(ORG, `update trip_participants set active = false where trip_id = $1 and user_id = $2`, [T1.id, BACK])
  await add(ORG, T1.id, BACK)
  eq('r2 M3: removed and added back: not joined until they act', [await joined(T1.id, BACK), await mails(ORG, T1.id, BACK)], [0, 0])
  eq('r2 M3: pressing the trip\'s link once added back is acting', [said(await join(BACK, T1)), await mails(ORG, T1.id, BACK)], ['ok', 1])
  await as(ORG, `update trip_participants set active = false where trip_id = $1 and user_id = $2`, [T1.id, BACK])
  eq('r2 M3: removed, the link does not let them back', said(await join(BACK, T1)), 'removed')
  await own(`delete from trip_participants where trip_id = $1 and user_id = $2`, [T1.id, BACK]); await add(ORG, T1.id, BACK)
  eq('r2 M3: nor does a deleted and re-made row', await joined(T1.id, BACK), 0)
  // coming back by the link after leaving
  eq('r2 M3: leaving and coming back by the link joins again', [said(await as(Y, `select leave_trip($1)`, [T1.id])), await joined(T1.id, Y), said(await join(Y, T1)), await joined(T1.id, Y)], ['ok', 0, 'ok', 1])
  // account deletion
  const DEL = P(39); await join(DEL, T1)
  eq('r2 M3: account deletion ends everything', [said(await as('svc', `select delete_account($1,$1) j`, [DEL])), await joined(T1.id, DEL), await pay(ORG, DEL), await mails(ORG, T1.id, DEL), await users(DEL, ORG)], ['ok', 0, 0, 0, 0])
  // the people of a trip by name, for screens that must name those who have gone (nothing but names and pictures)
  const people = await as(ORG, `select * from get_trip_people($1)`, [old.id])
  ok('r2 B1: get_trip_people names everybody who has been on the trip', !!people.rows?.some(r => r.user_id === LEAVER && r.on_trip === false) && !!people.rows?.some(r => r.user_id === ORG && r.on_trip === true), people.e?.message)
  eq('r2 B1: with names and pictures only', Object.keys(people.rows?.[0] ?? {}).sort(), ['avatar_data', 'avatar_url', 'first_name', 'full_name', 'last_name', 'on_trip', 'user_id'])
  eq('r2 B1: only for people on the trip', [said(await as(EV, `select * from get_trip_people($1)`, [old.id])), said(await as('anon', `select * from get_trip_people($1)`, [old.id]))], ['not_on_trip', '42501'])

  // ------------------------------------------------------------------------------------------------------------- SHOULD 3: an added person cannot be trapped
  const trap = await mk(ATT), TR = P(70)
  await join(TR, old).catch(() => {}); await own(`insert into trip_participants(trip_id,user_id) values ($1,$2) on conflict do nothing`, [old.id, TR])
  await add(ATT, trap.id, TR)
  await as(ATT, `select record_payment($1,$2,1,'attacker text',$3,null,null,null,true) j`, [trap.id, TR, uuid()])
  const s = (await own(`select id from settlements where trip_id=$1`, [trap.id]))[0].id
  await as(TR, `select dispute_payment($1)`, [s])
  eq('r2 S3: somebody who never chose to be on it can leave, payment or no payment', [said(await as(TR, `select leave_trip($1)`, [trap.id])), (await own(`select active from trip_participants where trip_id=$1 and user_id=$2`, [trap.id, TR]))[0].active], ['ok', false])
  eq('r2 S3: and having left, nothing of that trip stands in the way of deleting the account', (await own(`select _account_blockers($1) b`, [TR]))[0].b.filter(x => x.trip_id === trap.id), [])
  const stay = await mk(ATT), ST = P(71)
  await join(ST, old).catch(() => {}); await own(`insert into trip_participants(trip_id,user_id) values ($1,$2) on conflict do nothing`, [old.id, ST])
  await add(ATT, stay.id, ST); await answer(stay.id, ST, 'confirmed')
  await as(ATT, `select record_payment($1,$2,1,null,$3,null,null,null,true) j`, [stay.id, ST, uuid()])
  eq('r2 S3: somebody who did choose is held by an open payment as before', said(await as(ST, `select leave_trip($1)`, [stay.id])), 'cannot_leave')

  // ------------------------------------------------------------------------------------------------------------- SHOULD 1: "going" after the fact opens no codes or files
  const C = await mk(ORG)
  const code = await as(ORG, `select save_trip_essential($1,'{"kind":"door","label":"Door","value":"CODE-4471"}'::jsonb,$2)`, [C.id, uuid()])
  eq('r2 S1: a code', said(code), 'ok')
  const file = `${ORG}/bookings/${uuid()}.pdf`
  await as(ORG, `insert into storage.objects(bucket_id,name,owner) values ('receipts',$1,$2)`, [file, ORG])
  eq('r2 S1: a booking file', said(await as(ORG, `select save_booking($1::jsonb,null,null,$2)`, [JSON.stringify({ trip_id: C.id, title: 'Stay', document_url: file }), uuid()])), 'ok')
  await answer(C.id, ORG, 'confirmed')
  const sees = async u => [(await as(u, `select get_trip_essentials($1) j`, [C.id])).r?.j?.length ?? 0, (await as(u, `select count(*)::int n from storage.objects where bucket_id='receipts' and name=$1`, [file])).r?.n, await pay(u, ORG)]
  const set = async (s) => own(`update trips set ${s} where id = $1`, [C.id])
  const G = P(72), L = P(73), B = P(74), F = P(75), W = P(76), R = P(77)
  for (const u of [G, L, B, F, W]) await join(u, C)
  eq('r2 S1: going while the trip is open: codes, file, details', [said(await answer(C.id, G, 'confirmed')), await sees(G)], ['ok', [1, 1, 1]])
  await set(`confirmation_deadline = now() - interval '3 days'`)
  eq('r2 S1: "going" after replies closed is recorded and opens nothing', [said(await answer(C.id, L, 'confirmed')), await sees(L)], ['ok', [0, 0, 0]])
  eq('r2 S1: whoever was going before keeps their place, saying so again included', [said(await answer(C.id, G, 'confirmed')), await sees(G)], ['ok', [1, 1, 1]])
  eq('r2 S1: the organiser sees who has no place yet', (await as(ORG, `select user_id from get_unplaced_people($1)`, [C.id])).rows?.map(r => r.user_id), [L])
  eq('r2 S1: nobody grants it to themself', said(await as(L, `select grant_trip_place($1,$2)`, [C.id, L])), 'not_organizer')
  eq('r2 S1: the organiser grants it', [said(await as(ORG, `select grant_trip_place($1,$2)`, [C.id, L])), await sees(L)], ['ok', [1, 1, 1]])
  await set(`confirmation_deadline = null, status = 'booked_awaiting_departure'`)
  eq('r2 S1: booked, so replies are closed', [said(await answer(C.id, B, 'confirmed')), await sees(B)], ['ok', [0, 0, 0]])
  eq('r2 S1: an organiser writing their reply grants it too', [said(await answer(C.id, B, 'confirmed', ORG)), await sees(B)], ['ok', [1, 1, 1]])
  await set(`status = 'gathering_interest', start_date = current_date - 20, end_date = current_date - 15`)
  eq('r2 S1: "going" after the trip has ended opens nothing', [said(await answer(C.id, F, 'confirmed')), await sees(F)], ['ok', [0, 0, 0]])
  eq('r2 S1: nor does switching away and back', [said(await answer(C.id, F, 'pending')), said(await answer(C.id, F, 'confirmed')), await sees(F)], ['ok', 'ok', [0, 0, 0]])
  await set(`confirmation_enabled = false`)
  eq('r2 S1: replies off, a link joiner after the end reads nothing', [said(await join(R, C)), await sees(R)], ['ok', [0, 0, 0]])
  await set(`confirmation_enabled = true, start_date = current_date + 30, end_date = current_date + 33, capacity_limit = 3`)
  eq('r2 S1: a full trip gives the waitlist, and nothing', [said(await answer(C.id, W, 'confirmed')), (await own(`select confirmation_status::text s from trip_participants where trip_id=$1 and user_id=$2`, [C.id, W]))[0].s, await sees(W)], ['ok', 'waitlist', [0, 0, 0]])
  await set(`capacity_limit = 20, confirmation_deadline = now() - interval '3 days'`)
  await own(`update trip_participants set waitlist_offer_expires_at = now() + interval '1 day' where trip_id = $1 and user_id = $2`, [C.id, W])
  eq('r2 S1: taking a place that was offered is a granted place, even late', [said(await answer(C.id, W, 'confirmed')), await sees(W)], ['ok', [1, 1, 1]])

  // ------------------------------------------------------------------------------------------------------------- note 2: a code written without its dash
  await own(`update reminder_engine_config set mode='live'`)
  await set(`confirmation_deadline = null`)
  const tell = body => as(ORG, `select tell_group($1,'note',$2,$3) j`, [C.id, body, uuid()])
  eq('r2 note 2: letters and digits are what is compared', [said(await tell('code CODE4471')), said(await tell('CODE‑4471')), said(await tell('c o d e . 4 4 7 1'))], ['holds_code', 'holds_code', 'holds_code'])
  eq('r2 note 2: other words go', said(await tell('Dinner at eight')), 'ok')

  // ------------------------------------------------------------------------------------------------------------- normal use: an organiser and five friends arriving by the link
  {
    const six = [13, 80, 81, 82, 83, 84].map(P), trip = await mk(six[0], { start: 40, end: 44 })
    for (const u of six.slice(1)) await join(u, trip)
    let bad = []
    for (const u of six) { if (said(await answer(trip.id, u, 'confirmed')) !== 'ok') bad.push('reply'); await as(u, `select set_payment_handles('{"monzo":"h"}'::jsonb)`) }
    for (const u of six) {
      if (await pay(u, six.join(',')) !== 6) bad.push('payees')
      if ((await as(u, `select count(*)::int n from users where id = any($1::uuid[])`, [`{${six}}`])).r?.n !== 6) bad.push('names')
    }
    if ((await as(six[0], `select count(*)::int n from get_trip_emails($1)`, [trip.id])).r?.n !== 6) bad.push('addresses')
    if (((await as('svc', `select emails_held_back(array[$1]::uuid[]) j`, [trip.id])).r?.j ?? []).length) bad.push('held')
    eq('r2 normal: six friends see each other, their payees, and nobody is held back', bad, [])
  }
  eq('r2 note 8: signed out lists no pictures (the hotfix)', (await as('anon', `select name from storage.objects where bucket_id='avatars'`)).rows?.length ?? 0, 0)
  await d.close?.()
}
