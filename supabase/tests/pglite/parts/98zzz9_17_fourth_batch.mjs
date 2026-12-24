// ======================================================================================================================================
// THE FOURTH BATCH AS ONE (20261224090000 to 20261224130000, packages P13 to P16 and review 115's contact rules), on LIVE-SHAPED databases of its own (lib/liveDb.mjs):
//   1. before AND after the money lockdown: each pre-flight says what it should, each rehearsal passes, each migration applies (twice) on the ones before it;
//   2. the end state: grants, row security, and the deleted-account guard on EVERY table;
//   3. the packages meeting: "Needs you" with the two email switches and replies written down; who reaches essentials and booking files
//      (the access rules here are review 115's);
//      deleting an account with rows in every new table;
//   4. the rollback files, newest first, leave the database as it was (bar the second email switch, kept on purpose), and the batch applies again.
// ======================================================================================================================================
{
  const live = await import('../../lib/liveDb.mjs')
  const { HOTFIX_AT } = await import('../../lib/hotfixAt.mjs')
  const read = f => fs.readFileSync(path.join(ROOT, 'supabase', f), 'utf8')
  const third = live.migrations().filter(f => f.slice(0, 14) > live.LIVE_NEWEST && f < '20261224')
  const lockdown = third.find(f => f.includes('money_lockdown'))
  const fourth = live.migrations().filter(f => f >= '20261224' && f < '20261225' && !f.includes('lockdown'))   // the last step has its own suite (users_lockdown.mjs)
  eq('fourth: six migrations, in this order', fourth.map(f => f.slice(0, 14)), ['20261224090000', '20261224100000', '20261224110000', '20261224120000', '20261224130000', '20261224140000'])
  const fileFor = (mig, kind) => 'rehearsal/' + mig.replace('.sql', `_${kind}.sql`)

  const build = async () => {
    const { db: d, problems } = await live.buildLiveDb()
    eq('fourth: the live-shaped database builds', problems, [])
    const reset = () => d.exec('RESET ROLE; SET search_path = public, extensions')
    const apply = async sql => { try { await d.exec(`BEGIN; SET LOCAL money_lockdown.rehearsal = 'on';\n${HOTFIX_AT}${sql}\n;COMMIT;`); await reset(); return null } catch (e) { await d.exec('ROLLBACK').catch(() => {}); await reset(); return e.message } }
    return { d, reset, apply }
  }
  // functions, tables, columns, triggers, policies, indexes and scheduled jobs of the public and storage schemas
  const catalogue = async d => (await d.query(`
    select 'function ' || p.oid::regprocedure::text || ' ' || md5(p.prosrc) || ' ' || coalesce((select string_agg(x::text, ',' order by x::text) from unnest(p.proacl) x), 'default') as line
      from pg_proc p where p.pronamespace = 'public'::regnamespace and not exists (select 1 from pg_depend x where x.objid = p.oid and x.deptype = 'e')
    union all select 'column ' || table_name || '.' || column_name from information_schema.columns where table_schema = 'public'
    union all select 'trigger ' || tgrelid::regclass::text || ' ' || tgname || ' ' || md5(pg_get_triggerdef(oid)) from pg_trigger where not tgisinternal
    union all select 'policy ' || schemaname || '.' || tablename || ' ' || policyname || ' ' || md5(coalesce(qual, '') || coalesce(with_check, '') || roles::text || cmd) from pg_policies
    union all select 'index ' || indexname from pg_indexes where schemaname = 'public'
    union all select 'job ' || jobname || ' ' || schedule from cron.job
    order by 1`)).rows.map(r => r.line)

  // ---------------------------------------------------------------------------------------------------- 1. apply, in both orders around the lockdown
  const preflightOk = {
    '20261224090000': rows => rows[0]?.version === 'from 20261223110000' && rows.filter(r => 'b_missing_column' in r).length === 0 && rows.some(r => r.c_invoker === true && r.c_stable === true && r.c_anon_may_call === false),
    '20261224100000': rows => rows.filter(r => 'ok' in r).length === 3 && rows.filter(r => 'ok' in r).every(r => r.ok === true),
    '20261224110000': rows => ['table_free', 'lifecycle_applied', 'delete_trip_as_expected', 'file_lock_as_expected', 'bucket_private_and_limited', 'cron_present'].every(k => rows[0]?.[k] === true),
    '20261224120000': rows => ['preview_is_expected', 'guard_is_expected', 'columns_free', 'set_reply_for_free', 'own_replies_free', 'deleted_guards_present', 'trigger_name_free'].every(k => rows[0]?.[k] === true),
    '20261224130000': rows => ['hotfix_recorded', 'hotfix_applied', 'replaced_functions_as_expected', 'handles_applied', 'policy_is_expected', 'functions_free', 'deleted_guard_present'].every(k => rows[0]?.[k] === true),
    '20261224140000': rows => ['ledger_is_expected', 'money_functions_applied', 'names_free'].every(k => rows[0]?.[k] === true) && Number(rows[0]?.three_decimal_trips) === 0,
  }
  let state
  for (const lockdownFirst of [false, true]) {
    const tag = lockdownFirst ? 'fourth after the lockdown' : 'fourth before the lockdown'
    const w = await build()
    for (const f of third) if (lockdownFirst || f !== lockdown) eq(`${tag}: ${f} applies`, await w.apply(read('migrations/' + f)), null)
    const before = await catalogue(w.d)
    for (const f of fourth) {
      const rows = (await w.d.exec(read(fileFor(f, 'preflight')))).flatMap(r => r.rows ?? [])
      await w.reset()
      ok(`${tag}: ${f.slice(0, 14)} pre-flight says go`, preflightOk[f.slice(0, 14)](rows), rows)
      const msg = await live.rehearse(w.d, fileFor(f, 'rehearsal').replace('rehearsal/', ''))
      ok(`${tag}: ${f.slice(0, 14)} REHEARSAL PASS`, !!msg && msg.startsWith('REHEARSAL PASS'), msg?.slice(0, 900))
      eq(`${tag}: ${f} applies`, await w.apply(read('migrations/' + f)), null)
      eq(`${tag}: ${f} applies again`, await w.apply(read('migrations/' + f)), null)
    }
    if (!lockdownFirst) {
      const msg = await live.rehearse(w.d, fileFor(lockdown, 'rehearsal').replace('rehearsal/', ''))
      ok(`${tag}: the lockdown's own rehearsal still passes on top`, !!msg && msg.startsWith('REHEARSAL PASS'), msg?.slice(0, 900))
      eq(`${tag}: and the lockdown applies on top`, await w.apply(read('migrations/' + lockdown)), null)
      state = w
    } else {
      // rollbacks are checked on this one, which has not been written to
      for (const f of [...fourth].reverse()) eq(`fourth: ${f.slice(0, 14)} rollback runs`, await w.apply(read(fileFor(f, 'rollback')).replace(/^(BEGIN|COMMIT);/gm, '')), null)
      const after = await catalogue(w.d)
      eq('fourth: after all five rollbacks nothing from before is missing or changed', before.filter(l => !after.includes(l)), [])
      eq('fourth: and only the second email switch and its guard are left, on purpose', after.filter(l => !before.includes(l)).map(l => l.replace(/ [0-9a-f]{32}.*$/, '')),
        ['column users.personal_emails_enabled', 'function guard_email_choices()', 'trigger users guard_email_choices'])
      for (const f of fourth) eq(`fourth: ${f.slice(0, 14)} applies again after the rollbacks`, await w.apply(read('migrations/' + f)), null)
      await w.d.close?.()
    }
  }

  // ---------------------------------------------------------------------------------------------------- the database the cross-package checks run on
  const { d, reset } = state
  const claims = async uid => {
    const c = uid === 'svc' ? { role: 'service_role' } : uid === 'anon' ? { role: 'anon' } : uid ? { sub: uid, role: 'authenticated' } : null
    await d.query(`select set_config('request.jwt.claims', $1, false), set_config('request.jwt.claim.sub', $2, false), set_config('request.jwt.claim.role', $3, false)`, [c ? JSON.stringify(c) : '', c?.sub ?? '', c?.role ?? ''])
  }
  const own = async (sql, p) => { await reset(); await claims(null); return (await d.query(sql, p)).rows }
  const as = async (uid, sql, p) => {
    await reset(); await claims(uid)
    await d.exec(`SET storage.allow_delete_query = 'true'; SET ROLE ${uid === 'svc' ? 'service_role' : uid === 'anon' ? 'anon' : 'authenticated'}`)
    try { const r = await d.query(sql, p); return { r: r.rows[0], rows: r.rows, n: r.affectedRows ?? r.rows.length } } catch (e) { return { e } } finally { await reset(); await claims(null) }
  }
  const good = async (label, uid, sql, p) => { const x = await as(uid, sql, p); ok(label, !x.e, x.e && [x.e.code, x.e.hint, x.e.message]); return x }
  const uuid = () => crypto.randomUUID()

  // ---------------------------------------------------------------------------------------------------- 2. the end state
  const fns = await own(`select p.proname n, has_function_privilege('anon', p.oid, 'EXECUTE') a, has_function_privilege('authenticated', p.oid, 'EXECUTE') u, has_function_privilege('service_role', p.oid, 'EXECUTE') s,
      p.prorettype = 'trigger'::regtype trig, p.prosecdef d, p.proconfig::text c, exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x where x.grantee = 0) pub
    from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and not exists (select 1 from pg_depend x where x.objid = p.oid and x.deptype = 'e')`)
  const rpcs = JSON.parse(fs.readFileSync(path.join(ROOT, 'supabase/tests/lib/client-rpcs.json'), 'utf8'))
  const lacks = (names, k) => names.filter(n => !fns.some(f => f.n === n) || fns.some(f => f.n === n && !f[k]))
  eq('fourth: every RPC the web app calls exists and is granted to signed-in people', lacks(rpcs.src, 'u'), [])
  eq('fourth: every RPC an edge function calls exists and is granted to the service role', lacks(rpcs.functions, 's'), [])
  eq('fourth: nothing is open to PUBLIC', fns.filter(f => f.pub).map(f => f.n), [])
  eq('fourth: no trigger function is callable through the API', fns.filter(f => f.trig && (f.a || f.u)).map(f => f.n), [])
  eq('fourth: every definer function pins its search path', fns.filter(f => f.d && !/search_path/.test(f.c ?? '')).map(f => f.n), [])
  const tables = async sql => (await own(`select c.relname t from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and ${sql} order by 1`)).map(r => r.t)
  eq('fourth: every table has row security', await tables('not c.relrowsecurity'), [])
  eq('fourth: every table refuses a deleted account\'s writes (attach_deleted_account_guards was run for the new ones)',
    await tables(`not exists (select 1 from pg_trigger g where g.tgrelid = c.oid and g.tgname = 'aa_refuse_deleted_account')`), [])

  // ---------------------------------------------------------------------------------------------------- 3i. "Needs you" with the switches and written-down replies
  const P = n => U(200 + n)
  const T = n => `10000000-0000-0000-0000-000000004b${String(n).padStart(2, '0')}`
  const trip = async (n, people, extra = '') => {
    await own(`insert into trips(id,name,location,created_by,base_currency,start_date,end_date,confirmation_enabled) values ($1,$2,'x',$3,'GBP',current_date+30,current_date+33,true)`, [T(n), 'Fourth ' + n, P(people[0])])
    for (const [i, u] of people.entries()) await own(`insert into trip_participants(trip_id,user_id,role,confirmation_status,confirmed_at) values ($1,$2,$3,$4::confirmation_status,case when $4::text = 'confirmed' then now() end) on conflict (trip_id,user_id) do update set role = excluded.role, confirmation_status = excluded.confirmation_status`,
      [T(n), P(u), i === 0 ? 'organizer' : 'participant', i === 0 ? 'confirmed' : 'pending'])
    if (extra) await own(`update trips set ${extra} where id = $1`, [T(n)])
    return T(n)
  }
  // the live role guard lets no one but a signed-in organiser change a role, the database owner included: fixtures set it with the triggers off
  const organiser = async (t, n, going) => {
    await own(`alter table trip_participants disable trigger user`)
    await own(`update trip_participants set role = 'organizer', confirmation_status = case when $3::boolean then 'confirmed'::confirmation_status else confirmation_status end, confirmed_at = case when $3::boolean then now() else confirmed_at end where trip_id=$1 and user_id=$2`, [t, P(n), going])
    await own(`alter table trip_participants enable trigger user`)
  }
  const needs = async (uid, t) => {
    const x = await as(uid, 'select my_dashboard() j')
    const listed = x.r?.j?.filter(v => v.trip.id === t) ?? []
    const e = listed[0]
    ok('needs you: the call works, the trip is listed once, attention is the sum of its items and no kind twice',
      !x.e && listed.length === 1 && e.attention === e.attention_items.reduce((a, i) => a + i.n, 0) && new Set(e.attention_items.map(i => i.kind)).size === e.attention_items.length, x.e?.message ?? listed)
    return Object.fromEntries((e?.attention_items ?? []).map(i => [i.kind, i.n]))
  }
  {
    const t = await trip(1, [1, 2, 3], `capacity_limit = 2, confirmation_deadline = now() + interval '10 days'`)
    await own(`insert into trip_actions(id,trip_id,title,created_by,assigned_to,deadline_kind,due_date) values ($1,$2,'Visa',$3,$4,'fixed',current_date - 2)`, [uuid(), t, P(1), P(2)])
    const asked = await needs(P(2), t)
    eq('needs you: not replied, the reply only', asked, { reply: 1 })
    await own(`update users set email_notifications_enabled = false, personal_emails_enabled = false where id = $1`, [P(2)])
    eq('needs you: both email switches off change nothing it counts', await needs(P(2), t), asked)
    const write = (who, status) => good(`needs you: organiser writes down ${status}`, P(1), `select set_reply_for($1,$2,$3) s`, [t, P(who), status])
    await write(2, 'confirmed')
    eq('needs you: written down as going, the to-do is now asked, the reply is not', await needs(P(2), t), { todos: 1 })
    await write(3, 'confirmed')
    eq('(full: the third waits)', (await own(`select confirmation_status::text s from trip_participants where trip_id=$1 and user_id=$2`, [t, P(3)]))[0].s, 'waitlist')
    eq('needs you: waiting on a full trip, nothing is asked', await needs(P(3), t), {})
    // their own "going" was written down for them, so the organiser may take it back
    await write(2, 'declined')
    eq('needs you: written down as not going, nothing but money is asked', await needs(P(2), t), {})
    eq('needs you: the freed place is the organiser\'s to offer, counted once', (await needs(P(1), t)).offer_place, 1)
    await good('needs you: the organiser offers it', P(1), `select offer_waitlist_place($1,$2) j`, [t, P(3)])
    eq('needs you: then the organiser has nothing to offer', (await needs(P(1), t)).offer_place, undefined)
    eq('needs you: the person has the offer and no second "reply"', await needs(P(3), t), { offer: 1 })
    await own(`update users set email_notifications_enabled = true, personal_emails_enabled = true where id = $1`, [P(2)])
  }

  // ---------------------------------------------------------------------------------------------------- 3iii. who reaches essentials and booking files
  {
    // 1 organiser; 2 going; 3 waitlisted; 4 not going; 5 left; 6 removed; 7 not sure; 8 no reply; 9 organiser of another trip; 10 on no trip; 11 second organiser who uploads and leaves
    const t = await trip(10, [1, 2, 3, 4, 5, 6, 7, 8, 11])
    const other = await trip(11, [9])
    for (const [u, s] of [[2, 'confirmed'], [3, 'waitlist'], [4, 'declined'], [5, 'confirmed'], [6, 'confirmed'], [7, 'interested'], [11, 'confirmed']])
      await own(`update trip_participants set confirmation_status = $3::confirmation_status where trip_id=$1 and user_id=$2`, [t, P(u), s])
    await organiser(t, 11, false)
    await good('matrix: an essential', P(1), `select save_trip_essential($1, '{"kind":"door","label":"Door","value":"0000"}'::jsonb, $2) j`, [t, uuid()])
    const fileBy = async (who, tripId, title) => {
      const file = `${P(who)}/bookings/${uuid()}.pdf`
      await own(`insert into storage.objects(bucket_id,name) values ('receipts',$1)`, [file])
      await good(`matrix: a booking with a file (${title})`, P(who), `select save_booking($1::jsonb, null, null, $2) j`, [JSON.stringify({ trip_id: tripId, title, document_url: file }), uuid()])
      return file
    }
    const file = await fileBy(1, t, 'Flat')
    const leaversFile = await fileBy(11, t, 'Hire')
    await good('matrix: the person leaves', P(5), `select leave_trip($1)`, [t])
    await good('matrix: the uploader leaves', P(11), `select leave_trip($1)`, [t])
    await own(`update trip_participants set active = false where trip_id=$1 and user_id=$2`, [t, P(6)])
    const archived = await trip(12, [12, 2])
    await own(`update trip_participants set confirmation_status = 'confirmed' where trip_id=$1 and user_id=$2`, [archived, P(2)])
    await good('matrix: an essential on the trip to be archived', P(12), `select save_trip_essential($1, '{"kind":"wifi","label":"Wi-Fi","value":"w"}'::jsonb, $2) j`, [archived, uuid()])
    const oldFile = await fileBy(12, archived, 'Old')
    await good('matrix: archived', P(12), `select set_trip_archived($1, true)`, [archived])

    // codes | codes by direct select | write codes | booking row | booking file
    const row = async (uid, tripId, filePath) => {
      const codes = await as(uid, `select get_trip_essentials($1) j`, [tripId])
      const direct = await as(uid, `select count(*)::int n from trip_essentials where trip_id = $1`, [tripId])
      const save = await as(uid, `select save_trip_essential($1, '{"kind":"other","label":"probe","value":"p"}'::jsonb, $2) j`, [tripId, uuid()])
      if (!save.e) await own(`delete from trip_essentials where trip_id = $1 and label = 'probe'`, [tripId])
      const booking = await as(uid, `select count(*)::int n from bookings where trip_id = $1 and document_url = $2`, [tripId, filePath])
      const stored = await as(uid, `select count(*)::int n from storage.objects where bucket_id = 'receipts' and name = $1`, [filePath])
      return [codes.e ? 'refused' : codes.r.j === null ? '-' : 'read', direct.e ? 'refused' : direct.r.n ? 'read' : '-', save.e ? '-' : 'write', booking.e ? 'refused' : booking.r.n ? 'see' : '-', stored.e ? 'refused' : stored.r.n ? 'open' : '-'].join(' ')
    }
    const matrix = [
      ['organiser', P(1), 'read read write see open'], ['going', P(2), 'read read - see open'], ['waitlisted', P(3), '- - - see -'], ['not going', P(4), '- - - see -'],
      ['left', P(5), '- - - - -'], ['removed', P(6), '- - - - -'], ['not sure', P(7), '- - - see -'], ['no reply', P(8), '- - - see -'],
      ['organiser of another trip', P(9), '- - - - -'], ['on no trip', P(10), '- - - - -'], ['signed out', 'anon', 'refused refused - refused -'],
    ]
    for (const [k, uid, want] of matrix) eq(`matrix (codes, direct select, write, booking, file): ${k}`, await row(uid, t, file), want)
    eq('matrix: an organiser who left but had uploaded the file', await row(P(11), t, leaversFile), '- - - - open')
    eq('matrix: organiser of an archived trip still reads, writes nothing', await row(P(12), archived, oldFile), 'read read - see open')
    eq('matrix: going on an archived trip', await row(P(2), archived, oldFile), 'read read - see open')
    const sneak = await as(P(9), `select save_booking($1::jsonb, null, null, $2) j`, [JSON.stringify({ trip_id: other, title: 'Mine', document_url: file }), uuid()])
    eq('matrix: another trip cannot point a booking at the file', sneak.e?.hint, 'bad_file')
    for (const [k, n] of [['going', 2], ['left', 5], ['organiser of another trip', 9]]) {
      // no error and no row: row security itself says no, not the platform's guard against a plain SQL delete
      const x = await as(P(n), `delete from storage.objects where bucket_id = 'receipts' and name = $1`, [file])
      eq(`matrix: ${k} cannot delete the file`, [x.e?.code ?? null, (await own(`select count(*)::int n from storage.objects where name = $1`, [file]))[0].n], [null, 1])
    }
  }

  // ---------------------------------------------------------------------------------------------------- 3iv. deleting an account with rows in every new table
  {
    // 13 organises with 14: writes a code, a message to the group, a file, a reply for 15
    for (const n of [13, 14, 15]) await own(`insert into auth.users(id, email) values ($1, $2)`, [P(n), `fourth-${n}@invalid.example`])
    const t = await trip(20, [14, 13, 15])
    await organiser(t, 13, true)
    const done = await trip(21, [14, 13])
    await organiser(done, 13, false)
    await good('deletion: a reply written down for them', P(14), `select set_reply_for($1,$2,'confirmed') s`, [done, P(13)])
    await own(`update reminder_engine_config set mode = 'live'`)
    const code = uuid()
    await good('deletion: a code', P(13), `select save_trip_essential($1, '{"kind":"door","label":"Door","value":"1111"}'::jsonb, $2) j`, [t, code])
    await good('deletion: a message to the group', P(13), `select tell_group($1,'plan','Dinner at eight',$2) j`, [t, uuid()])
    await good('deletion: a reply written for somebody', P(13), `select set_reply_for($1,$2,'interested') s`, [t, P(15)])
    const file = `${P(13)}/bookings/${uuid()}.pdf`
    await own(`insert into storage.objects(bucket_id,name) values ('receipts',$1)`, [file])
    await good('deletion: a booking file', P(13), `select save_booking($1::jsonb, null, null, $2) j`, [JSON.stringify({ trip_id: t, title: 'Lodge', document_url: file }), uuid()])
    await good('deletion: their second switch', P(13), `select set_email_choices(null, false)`)
    // the second trip is over, so their place (and organiser role) stays on it
    await own(`alter table trips disable trigger user`); await own(`update trips set start_date = current_date - 20, end_date = current_date - 17 where id = $1`, [done]); await own(`alter table trips enable trigger user`)

    const gone = await as('svc', `select delete_account($1,$1) j`, [P(13)])
    ok('deletion: goes through', gone.r?.j?.ok === true, gone.e?.message ?? gone.r)
    ok('deletion: the booking file is one that stays', gone.r?.j?.kept_receipts?.includes(file), gone.r?.j?.kept_receipts)
    eq('deletion: the message stays, under "Deleted member"', await own(`select u.full_name n, x.body b from trip_updates x join users u on u.id = x.author where x.trip_id = $1`, [t]), [{ n: 'Deleted member', b: 'Dinner at eight' }])
    eq('deletion: the code stays with the trip', (await own(`select count(*)::int n from trip_essentials where id = $1`, [code]))[0].n, 1)
    eq('deletion: the reply they wrote down stays, and points at the anonymised row', (await own(`select confirmation_status::text s, reply_set_by b from trip_participants where trip_id=$1 and user_id=$2`, [t, P(15)]))[0], { s: 'interested', b: P(13) })
    eq('deletion: off the coming trip, with no mark on their own row', (await own(`select active, reply_set_by b, reply_set_at a from trip_participants where trip_id=$1 and user_id=$2`, [t, P(13)]))[0], { active: false, b: null, a: null })

    // an access token lives on for a while after the account is deleted: it must not write anything, on the finished trip where the place stays
    const stale = async (label, sql, p) => { const x = await as(P(13), sql, p); eq(`deletion: ${label}`, x.e?.hint ?? (x.e ? x.e.code : 'it was allowed'), 'account_deleted') }
    await stale('a left-over token cannot save a code', `select save_trip_essential($1, '{"kind":"other","label":"x","value":"y"}'::jsonb, $2) j`, [done, uuid()])
    await stale('nor tell the group', `select tell_group($1,'other','x',$2) j`, [done, uuid()])
    ok('nor write a reply for somebody', !!(await as(P(13), `select set_reply_for($1,$2,'declined') s`, [done, P(14)])).e)

    // a sign-in account that never had money is removed outright (the dashboard): nothing may stand in the way, not even on an archived trip
    const who = '00000000-0000-4000-8000-0000000000f4'
    await own(`insert into auth.users(id, email) values ($1, 'fourth-gone@invalid.example')`, [who])
    const a = await trip(22, [14])
    await own(`insert into trip_participants(trip_id,user_id,role) values ($1,$2,'organizer')`, [a, who])
    await good('removal: a code', who, `select save_trip_essential($1, '{"kind":"door","label":"D","value":"2"}'::jsonb, $2) j`, [a, uuid()])
    await good('removal: a message', who, `select tell_group($1,'note','x',$2) j`, [a, uuid()])
    await good('removal: archived', P(14), `select set_trip_archived($1, true)`, [a])
    let m = null
    try { await own(`delete from auth.users where id = $1`, [who]) } catch (e) { m = e.message }
    eq('removal: goes through', m, null)
    eq('removal: their message goes with them, the code stays without a name', [(await own(`select count(*)::int n from trip_updates where trip_id=$1`, [a]))[0].n, await own(`select created_by from trip_essentials where trip_id=$1`, [a])], [0, [{ created_by: null }]])
  }
  await d.close?.()
}
