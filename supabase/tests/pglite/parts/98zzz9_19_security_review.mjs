// ======================================================================================================================================
// SECURITY REVIEW 117 OF THE FOURTH BATCH: each of its probes as a check. The attacks are made with the calls a real client can make (create_trip_v2, add_trip_participant,
// join_trip_via_link, record_payment, save_expense, direct table writes), on a LIVE-SHAPED database with every migration applied, money lockdown included.
// ======================================================================================================================================
{
  const live = await import('../../lib/liveDb.mjs')
  const { HOTFIX_AT } = await import('../../lib/hotfixAt.mjs')
  const read = f => fs.readFileSync(path.join(ROOT, 'supabase', f), 'utf8')
  const { db: d, problems } = await live.buildLiveDb()
  eq('review: the live-shaped database builds', problems, [])
  const reset = () => d.exec('RESET ROLE; SET search_path = public, extensions')
  for (const f of live.migrations().filter(f => f.slice(0, 14) > live.LIVE_NEWEST && !f.includes('users_column_lockdown'))) {
    try { await d.exec(`BEGIN; SET LOCAL money_lockdown.rehearsal = 'on';\n${HOTFIX_AT}${read('migrations/' + f)}\n;COMMIT;`) } catch (e) { eq(`review: ${f} applies`, e.message, null); await d.exec('ROLLBACK') }
    await reset()
  }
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
  for (let n = 13; n <= 45; n++) await own(`insert into auth.users(id, email) values ($1,$2) on conflict do nothing`, [P(n), `review-${n}@invalid.example`])
  const tripBody = name => JSON.stringify({ name, location: 'x', start_date: `${NEXT_YEAR}-05-01`, end_date: `${NEXT_YEAR}-05-04` })
  // a trip made the way the app makes one: by its organiser, others arriving through its link
  const makeTrip = async (organiser, name, joiners = [], replies = true) => {
    const id = uuid()
    eq(`review: ${name} is created`, said(await as(organiser, `select create_trip_v2($1::jsonb, null, $2) j`, [tripBody(name), id])), 'ok')
    await as(organiser, `update trips set confirmation_enabled = $2 where id = $1`, [id, replies])
    const code = (await as(organiser, `select code from create_trip_invitation($1)`, [id])).r.code
    for (const u of joiners) eq(`review: ${name}: joins by the link`, said(await as(u, `select join_trip_via_link($1) j`, [code])), 'ok')
    return { id, code }
  }
  const answer = (t, u, status, note = null) => as(u, `update trip_participants set confirmation_status = $3::confirmation_status, confirmation_note = $4 where trip_id = $1 and user_id = $2`, [t, u, status, note])
  const ORG = P(1), GOING = P(2), WAIT = P(3), NOREPLY = P(4), NO = P(5), LINK = P(30), STRANGER = P(31)
  const main = await makeTrip(ORG, 'Review', [GOING, WAIT, NOREPLY, NO])
  const T = main.id
  await answer(T, ORG, 'confirmed'); await answer(T, GOING, 'confirmed'); await answer(T, NO, 'declined')
  await own(`update trip_participants set confirmation_status = 'waitlist' where trip_id = $1 and user_id = $2`, [T, WAIT])
  await own(`update users set payment_details = '{"note":"SORT 00-00-00 ACC 0000"}'::jsonb where id in ($1, $2)`, [ORG, GOING])
  await as(ORG, `select set_payment_handles('{"monzo":"ownerhandle"}'::jsonb)`)
  // what somebody can read of a person: get_payees rows, and payment_handles rows directly
  const pay = async (who, of = ORG) => [(await as(who, `select count(*)::int n from get_payees($1::uuid[])`, [`{${of}}`])).r?.n, (await as(who, `select count(*)::int n from payment_handles where user_id = $1`, [of])).r?.n]

  // ------------------------------------------------------------------------------------------------ M1: a relationship the viewer made themself unlocks nothing
  eq('M1: somebody going reads; the organiser reads a going person', [await pay(GOING), await pay(ORG, GOING)], [[1, 1], [1, 1]])
  for (const [label, who] of [['waitlisted', WAIT], ['no reply', NOREPLY], ['not going', NO]]) {
    eq(`M1: ${label}: nothing to begin with`, await pay(who), [0, 0])
    eq(`M1: ${label}: records a 0.01 payment over the amount`, said(await as(who, `select record_payment($1,$2,0.01,null,$3,null,null,null,true) j`, [T, ORG, uuid()])), 'ok')
    eq(`M1: ${label}: still nothing after a payment they made themself`, await pay(who), [0, 0])
    eq(`M1: ${label}: adds an expense of their own`, said(await as(who, `select save_expense($1::jsonb,$2::jsonb,$3) j`, [JSON.stringify({ trip_id: T, paid_by: who, amount: 0.01, currency: 'GBP', description: 'x', category: 'other', payment_date: '2026-12-01' }), JSON.stringify([{ user_id: who, amount: 0.01, split_type: 'custom' }]), uuid()])), 'ok')
    eq(`M1: ${label}: still nothing after an expense they made themself`, await pay(who), [0, 0])
  }

  // ------------------------------------------------------------------------------------------------ M2: being added by somebody else creates no trust
  eq('M2: a link holder joins', said(await as(LINK, `select join_trip_via_link($1) j`, [main.code])), 'ok')
  const mine = (await makeTrip(LINK, 'Made up')).id
  eq('M2: and adds the organiser and another to a trip of their own', [said(await as(LINK, `select add_trip_participant($1,$2)`, [mine, ORG])), said(await as(LINK, `select add_trip_participant($1,$2)`, [mine, GOING]))], ['ok', 'ok'])
  eq('M2: no bank details by that road', [await pay(LINK), await pay(LINK, GOING)], [[0, 0], [0, 0]])
  const emails = async (who, trip) => (await as(who, `select user_id from get_trip_emails($1) order by 1`, [trip])).rows?.map(r => r.user_id)
  eq('M2: no addresses by that road (only the asker\'s own)', await emails(LINK, mine), [LINK])
  // nothing the attacker does writes the fact for somebody else
  await as(LINK, `update trip_participants set confirmation_status = 'confirmed' where trip_id = $1 and user_id = $2`, [mine, ORG])
  await as(LINK, `select set_reply_for($1,$2,'interested')`, [mine, GOING])
  await as(LINK, `insert into expenses(trip_id,paid_by,amount,currency,description) values ($1,$2,5,'GBP','x')`, [mine, ORG])
  eq('M2: not by writing replies or expenses in their name either', [await pay(LINK), await pay(LINK, GOING), await emails(LINK, mine)], [[0, 0], [0, 0], [LINK]])
  eq('M2: the messages are held back: the server lists both as not to be emailed about the made-up trip',
    ((await as('svc', `select emails_held_back(array[$1,$2]::uuid[]) j`, [mine, T])).r?.j ?? []).filter(x => x.startsWith(mine)).sort(), [`${mine}:${ORG}`, `${mine}:${GOING}`].sort())
  eq('M2: a signed-in person cannot ask that, nor write the fact', [said(await as(LINK, `select emails_held_back(array[$1]::uuid[])`, [T])), said(await as(LINK, `insert into trip_joins(trip_id,user_id) values ($1,$2)`, [mine, ORG]))], ['42501', '42501'])
  eq('M2: once the organiser answers on it themself, it is theirs', [said(await answer(mine, ORG, 'interested')), await pay(LINK), await emails(LINK, mine)], ['ok', [1, 1], [ORG, LINK].sort()])
  // an existing person added to a trip who then opens its link
  const second = await makeTrip(P(32), 'Added')
  await as(P(32), `update trip_participants set confirmation_status = 'confirmed' where trip_id = $1 and user_id = $2`, [second.id, P(32)])
  await own(`insert into trip_participants(trip_id,user_id,role) values ($1,$2,'participant')`, [second.id, P(33)])
  eq('M2: added: held back', ((await as('svc', `select emails_held_back(array[$1]::uuid[]) j`, [second.id])).r?.j ?? []), [`${second.id}:${P(33)}`])
  eq('M2: added: pressing the trip\'s link is accepting', [said(await as(P(33), `select join_trip_via_link($1) j`, [second.code])), (await as('svc', `select emails_held_back(array[$1]::uuid[]) j`, [second.id])).r?.j], ['ok', []])

  // ------------------------------------------------------------------------------------------------ M3: the old screen's switch still means everything
  const flags = async u => (await own(`select email_notifications_enabled r, personal_emails_enabled p from users where id = $1`, [u]))[0]
  const oldSwitch = (u, on) => as(u, `update users set email_notifications_enabled = $2 where id = $1`, [u, on])
  eq('M3: old switch off', [said(await oldSwitch(GOING, false)), await flags(GOING)], ['ok', { r: false, p: false }])
  eq('M3: old switch on', [said(await oldSwitch(GOING, true)), await flags(GOING)], ['ok', { r: true, p: true }])
  eq('M3: the new function sets one alone', [said(await as(GOING, `select set_email_choices(false, true)`)), await flags(GOING)], ['ok', { r: false, p: true }])
  eq('M3: an old "off" on top of an old "off" still stops everything', [said(await oldSwitch(GOING, false)), await flags(GOING)], ['ok', { r: false, p: false }])
  eq('M3: the second switch alone is not written directly', [said(await as(GOING, `update users set personal_emails_enabled = true where id = $1`, [GOING])), await flags(GOING)], ['use_set_email_choices', { r: false, p: false }])
  eq('M3: nor another person\'s through the function', said(await as(GOING, `select set_email_choices(true, true, $1)`, [ORG])), 'forbidden')
  eq('M3: the unsubscribe page: reminders only for one person', [said(await as('svc', `select set_email_choices(true, true, $1)`, [GOING])), said(await as('svc', `select set_email_choices(false, null, $1)`, [GOING])), await flags(GOING)], ['ok', 'ok', { r: false, p: true }])

  // ------------------------------------------------------------------------------------------------ S1: an organiser's direct write is marked as theirs
  const row = async (t, u) => (await own(`select confirmation_status::text s, confirmation_note note, reply_set_by b from trip_participants where trip_id=$1 and user_id=$2`, [t, u]))[0]
  await answer(T, LINK, 'confirmed')
  // round 3, behaviour M1: their own answer is not written over at all, directly either; a person with no answer of their own still is, and the write is marked
  eq('S1: direct write over somebody\'s own "going"', [said(await answer(T, GOING, 'declined')), said(await as(ORG, `update trip_participants set confirmation_status='declined' where trip_id=$1 and user_id=$2`, [T, LINK])), await row(T, LINK)], ['ok', 'they_said_yes', { s: 'confirmed', note: null, b: null }])
  eq('S1: a person who had not replied', [said(await as(ORG, `update trip_participants set confirmation_status='confirmed' where trip_id=$1 and user_id=$2`, [T, NOREPLY])), (await row(T, NOREPLY)).b], ['ok', ORG])
  eq('S1: so it can be corrected', said(await as(ORG, `select set_reply_for($1,$2,'declined')`, [T, NOREPLY])), 'ok')
  eq('S1: a note alone over their own answer is refused too', [said(await as(ORG, `update trip_participants set confirmation_note='x' where trip_id=$1 and user_id=$2`, [T, NO])), (await row(T, NO)).b], ['they_said_no', null])
  eq('S1: their own answer clears the mark', [said(await answer(T, NOREPLY, 'declined', 'no')), (await row(T, NOREPLY)).b], ['ok', null])
  eq('S1: a reset to "no reply" marks nothing', [said(await as(ORG, `update trip_participants set confirmation_status='pending', confirmation_note=null where trip_id=$1 and user_id=$2`, [T, LINK])), (await row(T, LINK)).b], ['ok', null])
  const invited = uuid()
  await own(`insert into auth.users(id, email) values ($1,'review-ins@invalid.example')`, [invited])
  eq('S1: nor can one be inserted at all, as "going" or otherwise (20261223147000)', said(await as(ORG, `insert into trip_participants(trip_id,user_id,role,confirmation_status) values ($1,$2,'participant','confirmed')`, [T, invited])), '42501')

  // ------------------------------------------------------------------------------------------------ S2: a person's own "no" is not written over
  await answer(T, NOREPLY, 'declined', 'I cannot afford it')
  eq('S2: "going" over their own "not going" is refused', [said(await as(ORG, `select set_reply_for($1,$2,'confirmed')`, [T, NOREPLY])), await row(T, NOREPLY)], ['they_said_no', { s: 'declined', note: 'I cannot afford it', b: null }])
  eq('S2: nor is it softened to "not sure", the first of the two saves', [said(await as(ORG, `select set_reply_for($1,$2,'interested')`, [T, NOREPLY])), await row(T, NOREPLY)], ['they_said_no', { s: 'declined', note: 'I cannot afford it', b: null }])

  // ------------------------------------------------------------------------------------------------ S3: a receipt path is not a key
  const rc = `${GOING}/receipt-old.jpg`, gone = P(34)
  await own(`insert into trip_participants(trip_id,user_id,role,confirmation_status) values ($1,$2,'participant','confirmed')`, [T, gone])
  await as(GOING, `insert into storage.objects(bucket_id,name,owner) values ('receipts',$1,$2)`, [rc, GOING])
  const spend = (who, trip, url) => as(who, `select save_expense($1::jsonb,$2::jsonb,$3) j`, [JSON.stringify({ trip_id: trip, paid_by: who, amount: 1, currency: 'GBP', description: 'y', category: 'other', payment_date: '2026-12-01', receipt_url: url }), JSON.stringify([{ user_id: who, amount: 1, split_type: 'custom' }]), uuid()])
  eq('S3: a receipt on the trip', said(await spend(GOING, T, rc)), 'ok')
  eq('S3: a second expense of the same trip may name it', said(await spend(ORG, T, rc)), 'ok')
  await own(`update trip_participants set active=false where trip_id=$1 and user_id=$2`, [T, gone])
  const theirs = (await makeTrip(gone, 'Theirs')).id
  const sees = async (who, name) => (await as(who, `select count(*)::int n from storage.objects where bucket_id='receipts' and name=$1`, [name])).r?.n
  eq('S3: removed person cannot name it on a trip of their own', [said(await spend(gone, theirs, rc)), await sees(gone, rc)], ['bad_file', 0])
  eq('S3: nor a path that climbs out of their own folder, nor a booking file', [said(await spend(gone, theirs, `${gone}/../${rc}`)), said(await spend(gone, theirs, `${gone}/bookings/${uuid()}.pdf`))], ['bad_file', 'bad_file'])
  eq('S3: their own upload and a web address are fine', [said(await spend(gone, theirs, `${gone}/receipt-mine.jpg`)), said(await spend(gone, theirs, 'https://example.invalid/r.jpg'))], ['ok', 'ok'])
  // a direct write (what old screens do before the money lockdown) is held to the same: the trigger reads the signed-in person
  await reset(); await claims(gone)
  let direct = null
  try { await d.query(`update expenses set receipt_url=$2 where trip_id=$1`, [theirs, rc]) } catch (e) { direct = e.hint }
  await claims(null)
  eq('S3: a direct write is held to the same', direct, 'bad_file')

  // ------------------------------------------------------------------------------------------------ S4: the invitation message and who ticked it
  const preview = async () => (await as('anon', `select organizer_message m from get_invitation_preview($1)`, [main.code])).r?.m
  const ticked = async () => (await own(`select message_on_invite t from trips where id=$1`, [T]))[0].t
  const CO = P(35)
  await own(`insert into trip_participants(trip_id,user_id,role) values ($1,$2,'participant')`, [T, CO])
  eq('S4: the second organiser', said(await as(ORG, `select set_participant_role($1,$2,'organizer')`, [T, CO])), 'ok')
  await as(ORG, `update trips set confirmation_message='Key is under the mat', message_on_invite=false where id=$1`, [T])
  eq('S4: hidden until ticked, then shown', [await preview(), said(await as(ORG, `update trips set message_on_invite=true where id=$1`, [T])), await preview()], [null, 'ok', 'Key is under the mat'])
  await as(ORG, `update trips set confirmation_message='Bring boots' where id=$1`, [T])
  eq('S4: the organiser who ticked edits: still their choice', [await ticked(), await preview()], [true, 'Bring boots'])
  await as(CO, `update trips set confirmation_message=confirmation_message, confirmation_deadline = now() + interval '9 days' where id=$1`, [T])
  eq('S4: another organiser saves without changing the words', await ticked(), true)
  await as(CO, `update trips set confirmation_message='Door code is 4471' where id=$1`, [T])
  eq('S4: another organiser changes them: the tick is cleared', [await ticked(), await preview()], [false, null])
  eq('S4: they tick for themself', [said(await as(CO, `update trips set message_on_invite=true where id=$1`, [T])), await preview()], ['ok', 'Door code is 4471'])
  await own(`update trips set created_by=$2 where id=$1`, [T, P(36)]).catch(async () => { await own('alter table trips disable trigger user'); await own(`update trips set created_by=$2 where id=$1`, [T, P(36)]); await own('alter table trips enable trigger user') })
  await as(P(36), `update trips set confirmation_message='written by someone who left' where id=$1`, [T])
  eq('S4: somebody who made the trip and left changes them: cleared, and they cannot tick', [await ticked(), said(await as(P(36), `update trips set message_on_invite=true where id=$1`, [T])), await preview()], [false, 'not_organizer', null])
  eq('note 1: nor switch the replies off', [said(await as(P(36), `update trips set confirmation_enabled=false where id=$1`, [T])), (await own(`select confirmation_enabled e from trips where id=$1`, [T]))[0].e], ['not_organizer', true])

  // ------------------------------------------------------------------------------------------------ S6: a saved code cannot be told to the group
  await own(`update reminder_engine_config set mode='live'`)
  eq('S6: a code is saved', said(await as(ORG, `select save_trip_essential($1,'{"kind":"door","label":"Door","value":"AB 4471#"}'::jsonb,$2)`, [T, uuid()])), 'ok')
  const tell = body => as(ORG, `select tell_group($1,'note',$2,$3) j`, [T, body, uuid()])
  eq('S6: refused however it is spaced or cased', [said(await tell('The door is AB 4471# tonight')), said(await tell('ab4471#')), said(await tell('a b 4 4 7 1 #'))], ['holds_code', 'holds_code', 'holds_code'])
  const refused = await tell('code AB 4471#')
  ok('S6: without quoting it', !!refused.e && !JSON.stringify([refused.e.message, refused.e.detail]).includes('4471'), refused.e?.message)
  eq('S6: other words go', said(await tell('Dinner at eight')), 'ok')

  // ------------------------------------------------------------------------------------------------ note 6: a kept file that becomes an orphan again is queued again
  const orphan = `${ORG}/bookings/${uuid()}.pdf`
  await own(`insert into storage.objects(bucket_id,name,created_at) values ('receipts',$1, now() - interval '3 days')`, [orphan])
  await own(`select queue_orphaned_booking_files()`)
  await own(`update storage_cleanup_queue set done_at = now() where path = $1`, [orphan])
  await own(`select queue_orphaned_booking_files()`)
  eq('note 6: queued again', (await own(`select done_at from storage_cleanup_queue where path=$1`, [orphan]))[0].done_at, null)
  await d.close?.()
}
