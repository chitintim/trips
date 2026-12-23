// ======================================================================================================================================
// WHO SEES CONTACT DETAILS (20261224130000, review 115 section 2) and THE DELETED-ACCOUNT RULE FOR THE WHOLE FOURTH BATCH: a deleted account's still-live token is
// refused by every function and policy the batch adds or changes. On LIVE-SHAPED databases of its own.
// ======================================================================================================================================
{
  const live = await import('../../lib/liveDb.mjs')
  const read = f => fs.readFileSync(path.join(ROOT, 'supabase', f), 'utf8')
  const MIGC = '20261224130000_who_sees_contact_details.sql'
  const { db: d, problems } = await live.buildLiveDb()
  eq('contacts: the live-shaped database builds', problems, [])
  const reset = () => d.exec('RESET ROLE; SET search_path = public, extensions')
  const apply = async sql => { try { await d.exec(`BEGIN; SET LOCAL money_lockdown.rehearsal = 'on';\n${sql}\n;COMMIT;`); await reset(); return null } catch (e) { await d.exec('ROLLBACK').catch(() => {}); await reset(); return e.message } }
  // everything before this migration; the money lockdown is left out here and applied at the end
  for (const f of live.migrations().filter(f => f.slice(0, 14) > live.LIVE_NEWEST && f < MIGC && !f.includes('money_lockdown'))) eq(`contacts: ${f} applies`, await apply(read('migrations/' + f)), null)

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
  const said = x => x.e ? x.e.hint || x.e.code : 'ok'
  const uuid = () => crypto.randomUUID()
  const P = n => U(200 + n)
  const ADMIN = live.ADMIN
  const T = n => `10000000-0000-0000-0000-0000000c${String(n).padStart(4, '0')}`
  for (let n = 13; n <= 24; n++) await own(`insert into auth.users(id, email) values ($1, $2) on conflict (id) do nothing`, [P(n), `contact-${n}@invalid.example`])

  // ---------------------------------------------------------------------------------------------------- the trips and people
  // t1, replies on. P1 owner of the details (going). Viewers: 2 going, 3 not sure, 4 waitlisted, 5 no reply, 6 not going without money, 7 not going with a split, 8 not going who paid,
  // 9 not going with a claim, 10 not going who sent a payment, 11 not going who is owed a carried balance, 12 organiser who is not going, 13 removed (had a split), 14 left (had a split),
  // 15 not going who receives a payment. 20 is on another trip only.
  const t1 = T(1), t2 = T(2), src = T(3)
  for (const [id, by, replies] of [[t1, 1, true], [t2, 20, true], [src, 1, false]])
    await own(`insert into trips(id,name,location,created_by,base_currency,start_date,end_date,confirmation_enabled) values ($1,'Contacts','x',$2,'GBP',current_date+30,current_date+33,$3)`, [id, P(by), replies])
  const states = { 1: 'confirmed', 2: 'confirmed', 3: 'interested', 4: 'waitlist', 5: 'pending', 6: 'declined', 7: 'declined', 8: 'declined', 9: 'declined', 10: 'declined', 11: 'declined', 12: 'declined', 13: 'declined', 14: 'declined', 15: 'declined' }
  await own('alter table trip_participants disable trigger user')
  for (const [n, s] of Object.entries(states)) {
    await own(`insert into trip_participants(trip_id,user_id,role,confirmation_status,confirmed_at) values ($1,$2,$3::participant_role,$4::confirmation_status,case when $4::text='confirmed' then now() end)
      on conflict (trip_id,user_id) do update set role = excluded.role, confirmation_status = excluded.confirmation_status, confirmed_at = excluded.confirmed_at, active = true`,
      [t1, P(Number(n)), n === '1' || n === '12' ? 'organizer' : 'participant', s])
  }
  await own(`insert into trip_participants(trip_id,user_id,role) values ($1,$2,'organizer') on conflict (trip_id,user_id) do update set role='organizer'`, [t2, P(20)])
  await own('alter table trip_participants enable trigger user')
  const expense = async (payer, sharers, extra = '') => {
    const id = uuid()
    await own(`insert into expenses(id,trip_id,paid_by,amount,currency,description) values ($1,$2,$3,10,'GBP','x')`, [id, t1, P(payer)])
    for (const u of sharers) await own(`insert into expense_splits(expense_id,user_id,amount) values ($1,$2,5)`, [id, P(u)])
    return id
  }
  await own('set session_replication_role = replica')
  await expense(1, [7, 13, 14])
  await expense(8, [1])
  const scanned = await expense(1, [])
  const line = uuid()
  await own(`insert into expense_line_items(id,expense_id,name_original,quantity,unit_price,subtotal,total_amount,line_number) values ($1,$2,'l',1,1,1,1,1)`, [line, scanned])
  await own(`insert into expense_item_claims(expense_id,line_item_id,user_id,quantity_claimed,amount_owed,source,created_by) values ($1,$2,$3,1,1,'self',$3)`, [scanned, line, P(9)])
  await own(`insert into settlements(trip_id,from_user_id,to_user_id,amount,currency,status,settled_at,created_by) values ($1,$2,$3,1,'GBP','marked_paid',now(),$2), ($1,$3,$4,1,'GBP','suggested',now(),$3)`, [t1, P(10), P(1), P(15)])
  await own(`insert into settlement_carryovers(trip_id,source_trip_id,from_user_id,to_user_id,amount,currency,created_by) values ($1,$2,$3,$4,3,'GBP',$3)`, [t1, src, P(1), P(11)])
  await own('set session_replication_role = origin')
  await own(`update trip_participants set active=false, left_at = case when user_id = $3 then now() end where trip_id=$1 and user_id in ($2,$3)`, [t1, P(13), P(14)])

  eq('contacts: the owner saves their handles', said(await as(P(1), `select set_payment_handles('{"monzo":"ownermonzo"}'::jsonb)`)), 'ok')
  await own(`update users set payment_details = '{"note":"free text with an account"}'::jsonb where id = $1`, [P(1)])
  const handles = async uid => (await as(uid, `select count(*)::int n from payment_handles where user_id = $1`, [P(1)])).r?.n
  eq('contacts BEFORE: somebody not going with no share reads the handles today', [await handles(P(6)), await handles(P(5))], [1, 1])

  const pre = async () => (await d.exec(read('rehearsal/' + MIGC.replace('.sql', '_preflight.sql')))).flatMap(r => r.rows ?? [])
  const preRows = await pre(); await reset()
  ok('contacts: the pre-flight says go and counts who loses sight', ['handles_applied', 'policy_is_expected', 'functions_free', 'deleted_guard_present'].every(k => preRows[0]?.[k] === true)
    && Number(preRows[0]?.people_with_handles) === 1 && Number(preRows[0]?.pairs_that_lose_sight) > 0, preRows)
  const rehearse = async () => live.rehearse(d, MIGC.replace('.sql', '_rehearsal.sql'))
  eq('contacts: applies', await apply(read('migrations/' + MIGC)), null)
  eq('contacts: applies again', await apply(read('migrations/' + MIGC)), null)
  // the number the owner is told before applying is the number that is left over afterwards
  eq('contacts: the pre-flight counted exactly the people left as not joined', Number(preRows[0]?.participants_not_yet_joined),
    Number((await own(`select count(*)::int n from trip_participants p where p.active and not exists (select 1 from trip_joins j where j.trip_id = p.trip_id and j.user_id = p.user_id)`))[0].n))

  // ---------------------------------------------------------------------------------------------------- the matrix: handles (direct), get_payees (handles + free text), addresses
  const seen = async uid => {
    const direct = await handles(uid)
    const payees = await as(uid, `select user_id, handles->>'monzo' m, payment_details->>'note' n, added_at is not null a from get_payees($1::uuid[])`, [`{${P(1)}}`])
    const full = payees.rows?.length === 1 && payees.rows[0].m === 'ownermonzo' && payees.rows[0].n === 'free text with an account' && payees.rows[0].a === true
    const emails = await as(uid, `select user_id, email from get_trip_emails($1)`, [t1])
    return [direct, payees.e ? said(payees) : full ? 'details' : payees.rows.length === 0 ? '-' : 'partial', emails.e ? said(emails) : emails.rows.length]
  }
  // 5 has done nothing on the trip (added only), so is not listed: 12 of the 13 active people are
  const no = [0, '-', 'not_organizer'], yes = [1, 'details', 'not_organizer']
  for (const [label, uid, want] of [
    ['yourself', P(1), [1, 'details', 12]], ['going', P(2), yes], ['not sure', P(3), no], ['waitlisted', P(4), no], ['no reply', P(5), no],
    // somebody not going reads nothing, whatever money they have on the trip (review 117, M1: anything a viewer could record themself unlocks nothing)
    ['not going, no share', P(6), no], ['not going, in a split', P(7), no], ['not going, paid an expense', P(8), no], ['not going, claimed a line', P(9), no],
    ['not going, sent a payment', P(10), no], ['not going, a payment is suggested to them', P(15), no], ['not going, a carried balance', P(11), no],
    ['organiser who is not going and has no money', P(12), [1, 'details', 12]],
    ['removed', P(13), no], ['left', P(14), no], ['a stranger on another trip', P(20), no],
    ['a site admin who is not on the trip', ADMIN, [0, '-', 12]],
  ]) eq(`contacts (handles, get_payees, addresses): ${label}`, await seen(uid), want)
  eq('contacts: signed out calls nothing', [said(await as('anon', `select * from get_payees(array[]::uuid[])`)), said(await as('anon', `select * from get_trip_emails($1)`, [t1])), said(await as('anon', `select * from get_my_profile()`)),
    said(await as('anon', `select * from list_users_for_admin()`)), said(await as('anon', `select can_see_payment_details($1)`, [P(1)]))], ['42501', '42501', '42501', '42501', '42501'])
  eq('contacts: addresses are of people on the trip now, not those removed or left', (await as(P(12), `select user_id from get_trip_emails($1)`, [t1])).rows.map(r => r.user_id).filter(u => u === P(13) || u === P(14)), [])
  ok('contacts: and are the right ones', (await as(P(12), `select email from get_trip_emails($1) where user_id = $2`, [t1, P(4)])).r?.email === (await own(`select email from users where id=$1`, [P(4)]))[0].email)
  eq('contacts: an organiser of another trip gets no addresses', said(await as(P(20), `select * from get_trip_emails($1)`, [t1])), 'not_organizer')
  // replies off: everybody active who shares the trip
  await own(`update trips set confirmation_enabled = false where id = $1`, [t1])
  eq('contacts: replies off, everybody on the trip; removed, left and strangers still not', [await handles(P(3)), await handles(P(4)), await handles(P(5)), await handles(P(6)), await handles(P(12)), await handles(P(13)), await handles(P(14)), await handles(P(20))], [1, 1, 1, 1, 1, 0, 0, 0])
  await own(`update trips set confirmation_enabled = true where id = $1`, [t1])
  // the owner no longer on the trip: nobody gets their details through it
  await own(`update trip_participants set active=false where trip_id=$1 and user_id=$2`, [t1, P(1)])
  eq('contacts: the owner off the trip, not even somebody going', [await handles(P(2)), (await seen(P(2)))[1]], [0, '-'])
  await own(`update trip_participants set active=true where trip_id=$1 and user_id=$2`, [t1, P(1)])

  // own row, admin list, limits
  eq('contacts: get_my_profile is your own whole row', (await as(P(6), `select id, email, role::text r from get_my_profile()`)).rows.map(r => [r.id, !!r.email, !!r.r]), [[P(6), true, true]])
  eq('contacts: the admin list is for site admins', [said(await as(P(12), `select * from list_users_for_admin()`)), (await as(ADMIN, `select count(*)::int n from list_users_for_admin()`)).r.n === (await own(`select count(*)::int n from users`))[0].n], ['not_admin', true])
  eq('contacts: at most 50 ids, and 50 are fine', [said(await as(P(2), `select * from get_payees($1::uuid[])`, [`{${Array.from({ length: 51 }, uuid).join(',')}}`])), said(await as(P(2), `select * from get_payees($1::uuid[])`, [`{${Array.from({ length: 50 }, uuid).join(',')}}`])), said(await as(P(2), `select * from get_payees(null)`))], ['too_many', 'ok', 'ok'])
  // the old front end: reads the same tables as before and gets fewer rows, never an error
  const old = await as(P(6), `select (select count(*) from payment_handles where user_id = $1)::int h, (select payment_details->>'note' from users where id = $1) n`, [P(1)])
  eq('contacts: the old front end still reads the users row (until the later lockdown) and gets no handles', [said(old), old.r?.h, old.r?.n], ['ok', 0, 'free text with an account'])
  const msg = await rehearse()
  ok('contacts: REHEARSAL PASS (applied again inside it)', !!msg && msg.startsWith('REHEARSAL PASS'), msg?.slice(0, 900))

  // ---------------------------------------------------------------------------------------------------- the later lockdown (a DRAFT: nothing applies it by itself)
  ok('lockdown draft: it is not among the migrations', !live.migrations().some(f => f.includes('users_column')))
  {
    const draft = read('drafts/users_column_lockdown.sql.draft')
    const lockdown = live.migrations().find(f => f.includes('money_lockdown'))
    eq('lockdown draft: the money lockdown applies first', await apply(read('migrations/' + lockdown)), null)
    ok('lockdown draft: refuses to run without its own yes', /needs its own approval/.test(await apply(draft) ?? ''))
    const yes = "SET LOCAL users_lockdown.owner_said_yes = 'on';\n"
    eq('lockdown draft: applies', await apply(yes + draft), null)
    eq('lockdown draft: applies again', await apply(yes + draft), null)
    eq('lockdown draft: select * on users by an ordinary member is refused', said(await as(P(2), `select * from users where id = $1`, [P(2)])), '42501')
    eq('lockdown draft: nor the address or the free text of another', [said(await as(P(2), `select email from users where id = $1`, [P(1)])), said(await as(P(2), `select payment_details from users where id = $1`, [P(1)]))], ['42501', '42501'])
    const names = await as(P(2), `select id, full_name, first_name, last_name, avatar_url, avatar_data, deleted_at from users where id = $1`, [P(1)])
    eq('lockdown draft: names and pictures still read', [said(names), names.rows?.length], ['ok', 1])
    eq('lockdown draft: the functions still give what each may see', [(await seen(P(2)))[1], (await seen(P(12)))[2], (await as(P(2), `select email from get_my_profile()`)).r?.email !== undefined], ['details', 12, true])
    // no policy or invoker function reads a column of users that a signed-in person can no longer select
    const tables = (await own(`select c.relname t from pg_class c where c.relnamespace='public'::regnamespace and c.relkind='r' and has_table_privilege('authenticated', c.oid, 'SELECT') order by 1`)).map(r => r.t)
    const broken = []
    for (const who of [P(2), P(12), ADMIN]) for (const t of tables.filter(t => t !== 'users')) { const x = await as(who, `select 1 from public."${t}" limit 1`); if (x.e) broken.push(`${t}: ${x.e.message}`) }
    eq('lockdown draft: every table a signed-in person could read before, still reads', broken, [])
    eq('lockdown draft: and writes that check the site role still work', [
      said(await as(P(2), `update users set first_name = first_name where id = $1`, [P(2)])), said(await as(P(12), `update trips set name = name where id = $1`, [t1])),
      said(await as(P(12), `update trip_participants set reminders_muted = reminders_muted where trip_id = $1`, [t1])), said(await as(P(2), `select my_dashboard()`))], ['ok', 'ok', 'ok', 'ok'])
  }

  // ---------------------------------------------------------------------------------------------------- a deleted account's still-live token, function by function
  {
    // a fresh organiser of a coming trip, with something of every kind, who is then only MARKED deleted: their places stay, so nothing but the guard can refuse them
    const t = T(9), me = P(16), pal = P(17), boss = P(18)
    await own(`insert into trips(id,name,location,created_by,base_currency,start_date,end_date,confirmation_enabled,capacity_limit) values ($1,'Deleted token','x',$2,'GBP',current_date+30,current_date+33,true,10)`, [t, me])
    await own('alter table trip_participants disable trigger user')
    for (const [u, role] of [[me, 'organizer'], [pal, 'participant'], [boss, 'organizer']]) await own(`insert into trip_participants(trip_id,user_id,role,confirmation_status,confirmed_at) values ($1,$2,$3::participant_role,'confirmed',now()) on conflict (trip_id,user_id) do update set role=excluded.role, confirmation_status='confirmed', active=true`, [t, u, role])
    await own('alter table trip_participants enable trigger user')
    await own('alter table users disable trigger user'); await own(`update users set role = 'admin' where id = $1`, [boss]); await own('alter table users enable trigger user')
    await own(`update reminder_engine_config set mode = 'live'`)
    const essential = uuid(), update = uuid(), bossUpdate = uuid(), bare = T(10)
    await own(`insert into trips(id,name,location,created_by,base_currency,start_date,end_date) values ($1,'No money','x',$2,'GBP',current_date+30,current_date+33)`, [bare, me])
    await own(`insert into trip_participants(trip_id,user_id,role) values ($1,$2,'organizer') on conflict (trip_id,user_id) do update set role='organizer'`, [bare, me])
    const file = `${me}/bookings/${uuid()}.pdf`, ownOnly = `${me}/bookings/${uuid()}.pdf`, receipt = `${me}/receipt_x.jpg`
    for (const f of [file, ownOnly, receipt]) await own(`insert into storage.objects(bucket_id,name,owner) values ('receipts',$1,$2)`, [f, me])
    await own('set session_replication_role = replica')
    await own(`insert into expenses(trip_id,paid_by,amount,currency,description,receipt_url) values ($1,$2,5,'GBP','x',$3)`, [t, me, receipt])
    await own('set session_replication_role = origin')
    const code = (await as(me, `select code from create_trip_invitation($1)`, [t])).r.code
    const rows = async (uid, sql, p) => { const x = await as(uid, sql, p); return x.e ? said(x) : x.rows.length }
    const calls = who => [
      ['save_trip_essential', () => as(who, `select save_trip_essential($1,'{"kind":"door","label":"D","value":"1"}'::jsonb,$2) j`, [t, essential])],
      ['tell_group', () => as(who, `select tell_group($1,'note','hello',$2) j`, [t, who === me ? update : bossUpdate])],
      ['set_reply_for (nothing to change, so nothing is written)', () => as(who, `select set_reply_for($1,$2,'confirmed') s`, [t, pal])],
      ['get_invitation_preview', () => as(who, `select trip_name from get_invitation_preview($1)`, [code])],
      ['get_payees', () => as(who, `select * from get_payees($1::uuid[])`, [`{${who}}`])],
      ['get_trip_emails', () => as(who, `select * from get_trip_emails($1)`, [t])],
      ['get_my_profile', () => as(who, `select * from get_my_profile()`)],
    ]
    for (const who of [me, boss]) for (const [label, run] of calls(who)) eq(`deleted token: CONTROL, ${label} works while the account is live (${who === me ? 'member' : 'admin'})`, label.startsWith('save_trip') && who === boss ? 'ok' : said(await run()), 'ok')
    eq('deleted token: CONTROL, the admin list', said(await as(boss, `select * from list_users_for_admin()`)), 'ok')
    eq('deleted token: CONTROL, a booking with a file', said(await as(me, `select save_booking($1::jsonb,null,null,$2) j`, [JSON.stringify({ trip_id: t, title: 'Stay', document_url: file }), uuid()])), 'ok')
    const reads = async who => ({
      essentials: (await as(who, `select get_trip_essentials($1) j`, [t])).r?.j?.length ?? null,
      essentialsDirect: await rows(who, `select 1 from trip_essentials where trip_id=$1`, [t]),
      groupMessages: await rows(who, `select 1 from trip_updates where trip_id=$1`, [t]),
      groupGoOut: (await as(who, `select group_updates_go_out($1) g`, [t])).r?.g,
      bookingFile: await rows(who, `select 1 from storage.objects where bucket_id='receipts' and name=$1`, [file]),
      ownFile: await rows(who, `select 1 from storage.objects where bucket_id='receipts' and name=$1`, [ownOnly]),
      receipt: await rows(who, `select 1 from storage.objects where bucket_id='receipts' and name=$1`, [receipt]),
      handles: (await as(who, `select can_see_payment_details($1) c`, [who])).r?.c,
      needsYou: (await as(who, `select jsonb_array_length(my_dashboard()) n`)).r?.n > 0,
    })
    eq('deleted token: CONTROL, every read works while the account is live', await reads(me), { essentials: 1, essentialsDirect: 1, groupMessages: 2, groupGoOut: true, bookingFile: 1, ownFile: 1, receipt: 1, handles: true, needsYou: true })
    await own(`update users set deleted_at = now() where id in ($1,$2)`, [me, boss])
    for (const who of [me, boss]) {
      for (const [label, run] of calls(who)) eq(`deleted token: ${label} is refused (${who === me ? 'member' : 'admin'})`, said(await run()), 'account_deleted')
      eq(`deleted token: the admin list is refused (${who === me ? 'member' : 'admin'})`, said(await as(who, `select * from list_users_for_admin()`)), 'account_deleted')
      eq(`deleted token: removing an essential that is not there is refused (${who === me ? 'member' : 'admin'})`, said(await as(who, `select delete_trip_essential($1)`, [uuid()])), 'account_deleted')
    }
    eq('deleted token: and one that is', said(await as(me, `select delete_trip_essential($1)`, [essential])), 'account_deleted')
    eq('deleted token: nothing reads', await reads(me), { essentials: null, essentialsDirect: 0, groupMessages: 0, groupGoOut: false, bookingFile: 0, ownFile: 0, receipt: 0, handles: false, needsYou: false })
    eq('deleted token: no stored file is removed', [(await as(me, `delete from storage.objects where bucket_id='receipts' and name=$1`, [ownOnly])).n, (await own(`select count(*)::int n from storage.objects where name=$1`, [ownOnly]))[0].n], [0, 1])
    eq('deleted token: a trip cannot be deleted', [said(await as(me, `select delete_trip($1,'No money')`, [bare])), (await own(`select count(*)::int n from trips where id=$1`, [bare]))[0].n], ['account_deleted', 1])
    eq('deleted token: signed out, the invitation still shows', said(await as('anon', `select trip_name from get_invitation_preview($1)`, [code])), 'ok')

    // group messages reach nobody who is off the trip, and no signed-out surface
    eq('group messages: somebody removed or a stranger reads none', [await rows(P(20), `select 1 from trip_updates where trip_id=$1`, [t]), await rows(ADMIN, `select 1 from trip_updates where trip_id=$1`, [t])], [0, 0])
    await own(`update trip_participants set active=false where trip_id=$1 and user_id=$2`, [t, pal])
    eq('group messages: removed', await rows(pal, `select 1 from trip_updates where trip_id=$1`, [t]), 0)
    await own(`update trip_participants set active=true, left_at=null where trip_id=$1 and user_id=$2`, [t, pal])
    eq('group messages: CONTROL, back on it', await rows(pal, `select 1 from trip_updates where trip_id=$1`, [t]), 2)
    await as(pal, `select leave_trip($1)`, [t])
    eq('group messages: left', await rows(pal, `select 1 from trip_updates where trip_id=$1`, [t]), 0)
    eq('group messages: signed out has no access to the table at all', said(await as('anon', `select 1 from trip_updates`)), '42501')
    ok('group messages: and the invitation preview carries none', !JSON.stringify((await as('anon', `select to_jsonb(r) j from get_invitation_preview($1) r`, [code])).rows).includes('hello'))
  }

  // ---------------------------------------------------------------------------------------------------- rollback
  await d.close?.()
  {
    const { db: r } = await live.buildLiveDb()
    const rreset = () => r.exec('RESET ROLE; SET search_path = public, extensions')
    const run = async sql => { try { await r.exec(sql.replace(/^(BEGIN|COMMIT);/gm, '')); await rreset(); return null } catch (e) { await rreset(); return e.message } }
    for (const f of live.migrations().filter(f => f.slice(0, 14) > live.LIVE_NEWEST && f < MIGC && !f.includes('money_lockdown'))) await run(read('migrations/' + f))
    const snap = async () => (await r.query(`select 'function ' || p.oid::regprocedure::text || ' ' || md5(prosrc) || ' ' || coalesce(proacl::text,'') l from pg_proc p where pronamespace='public'::regnamespace
      union all select 'policy ' || tablename || ' ' || policyname || ' ' || coalesce(qual,'') from pg_policies order by 1`)).rows.map(x => x.l)
    const before = await snap()
    eq('contacts: apply for the rollback', await run(read('migrations/' + MIGC)), null)
    eq('contacts: rollback runs', await run(read('rehearsal/' + MIGC.replace('.sql', '_rollback.sql'))), null)
    eq('contacts: rollback restores exactly what was there', await snap(), before)
    await r.close?.()
  }
}
