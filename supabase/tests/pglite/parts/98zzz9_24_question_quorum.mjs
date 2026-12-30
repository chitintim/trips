// ======================================================================================================================================
// QUESTION QUORUM (20261230130000, round 4 ruling 3): answers needed are measured against the people being asked. The made-up cases shared with the app are in part
// 96a, the app-against-database comparison in supabase/tests/contract/quorum.test.ts. Here, on a live-shaped database: the pre-flight, running twice, grants, the
// questions already due when it is applied, and the rollback.
// ======================================================================================================================================
{
  const live = await import('../../lib/liveDb.mjs')
  const { HOTFIX_AT } = await import('../../lib/hotfixAt.mjs')
  const { db: d, problems } = await live.buildLiveDb()
  eq('quorum: the live-shaped database builds', problems, [])
  const MIGQ = '20261230130000_question_quorum_asked.sql'
  const reset = () => d.exec('RESET ROLE; SET search_path = public, extensions')
  const apply = async sql => { try { await d.exec(`BEGIN;\n${sql}\n;COMMIT;`); await reset(); return null } catch (e) { await d.exec('ROLLBACK').catch(() => {}); await reset(); return e.message } }
  const file = f => fs.readFileSync(path.join(ROOT, 'supabase', f), 'utf8')
  for (const f of live.migrations().filter(f => f.slice(0, 14) > live.LIVE_NEWEST && !f.includes('lockdown') && f < MIGQ)) eq(`quorum: ${f} applies`, await apply((f.startsWith('20261224130000') ? HOTFIX_AT : '') + file('migrations/' + f)), null)
  const claims = async c => { await d.query(`select set_config('request.jwt.claims', $1, false), set_config('request.jwt.claim.sub', $2, false), set_config('request.jwt.claim.role', $3, false)`, [c ? JSON.stringify(c) : '', c?.sub ?? '', c?.role ?? '']) }
  const own = async (sql, p) => { await reset(); await claims(null); return (await d.query(sql, p)).rows }
  const as = async (role, sql, p) => {
    await reset(); await claims(role === 'service_role' ? { role } : { sub: U(201), role }); await d.exec(`SET ROLE ${role}`)
    try { return { r: (await d.query(sql, p)).rows[0] } } catch (e) { return { e } } finally { await reset(); await claims(null) }
  }
  const src = async () => (await own(`select md5(prosrc) m from pg_proc where oid = 'public.auto_decide_question(uuid)'::regprocedure`))[0].m
  const before = await src()

  // a trip of people[] with a question whose answer-by time is `at` (an SQL expression); everybody in `voters` picks the first option
  let seq = 0
  const question = async (people, voters, at, { replies = false, pending = [], passes = [] } = {}) => {
    const t = `10000000-0000-0000-0000-0000024${String(++seq).padStart(5, '0')}`
    await own(`insert into trips(id,name,location,created_by,start_date,end_date,chase_settings,confirmation_enabled) values ($1,'quorum','x',$2,current_date+30,current_date+33,'{"enabled": true, "auto_decide": true}',$3)`, [t, U(200 + people[0]), replies])
    for (const n of people) {
      await own(`insert into trip_participants(trip_id,user_id,role) values ($1,$2,'participant') on conflict (trip_id,user_id) do nothing`, [t, U(200 + n)])
      await own(`update trip_participants set confirmation_status = $3 where trip_id = $1 and user_id = $2`, [t, U(200 + n), pending.includes(n) ? 'pending' : 'confirmed'])
    }
    const s = crypto.randomUUID(), o = crypto.randomUUID()
    await own(`insert into planning_sections(id,trip_id,section_type,title,voting_method,vote_deadline) values ($1,$2,'accommodation','Where','single',${at})`, [s, t])
    await own(`insert into options(id,section_id,title) values ($1,$2,'A')`, [o, s])
    for (const n of voters) await own(`insert into option_votes(option_id,user_id) values ($1,$2)`, [o, U(200 + n)])
    for (const n of passes) await own(`insert into question_passes(section_id,user_id,kind) values ($1,$2,'no_preference')`, [s, U(200 + n)])
    return s
  }
  const job = async s => { const x = await as('service_role', `select auto_decide_question($1) j`, [s]); return x.e ? x.e.message : [x.r.j.decided, x.r.j.skipped ?? null, x.r.j.answered ?? x.r.j.answers ?? null, x.r.j.needed ?? null] }
  const ten = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]

  // ---- questions already due when the rule arrives: each has the outcome the old rule gives it
  const past = "now() - interval '1 hour'"
  const stuckNewWouldDecide = await question(ten, [1, 2, 3, 4], past, { replies: true, pending: [5, 6, 7, 8, 9, 10] })
  const passesWouldDecide = await question([1, 2, 3, 4, 5, 6], [1, 2], past, { passes: [3] })
  const oldDecides = await question([1, 2], [1], past)
  eq('quorum: before: the stuck question is stuck', await job(stuckNewWouldDecide), [false, 'not_enough_answers', 4, 5])

  // ---- pre-flight, apply, apply again
  await d.exec('BEGIN')
  await d.exec(`ALTER TABLE question_passes RENAME COLUMN kind TO kind_x`)
  { let msg = null; try { await d.exec(file('migrations/' + MIGQ)) } catch (e) { msg = e.message } ok('quorum pre-flight: a missing column is a clear failure', !!msg && msg.includes('question_passes.kind'), msg) }
  await d.exec('ROLLBACK'); await reset()
  eq('quorum: a failed pre-flight changed nothing', await src(), before)
  { const reh = await live.rehearse(d, '20261230130000_question_quorum_asked_rehearsal.sql'); ok('quorum: REHEARSAL PASS', !!reh && reh.startsWith('REHEARSAL PASS'), reh?.slice(0, 900)); await reset() }
  eq('quorum: the rehearsal left nothing', await src(), before)
  eq('quorum: applies', await apply(file('migrations/' + MIGQ)), null)
  const since = (await own(`select question_quorum_rule_since()::text s`))[0].s
  const after = await src()
  eq('quorum: applies again', await apply(file('migrations/' + MIGQ)), null)
  eq('quorum: and keeps the moment the rule arrived', [(await own(`select question_quorum_rule_since()::text s`))[0].s, await src()], [since, after])
  { let msg = null; try { await d.exec(file('rehearsal/20261230130000_question_quorum_asked_preflight.sql')) } catch (e) { msg = e.message } eq('quorum: the read-only pre-flight file runs', msg, null); await reset() }

  for (const fn of ['question_quorum_rule_since()', 'question_person_asked(uuid,uuid)', 'auto_decide_question(uuid)']) {
    const r = (await own(`select has_function_privilege('anon', $1, 'execute') a, has_function_privilege('authenticated', $1, 'execute') u, has_function_privilege('service_role', $1, 'execute') s`, ['public.' + fn]))[0]
    eq(`quorum: ${fn} is for the service role only`, r, { a: false, u: false, s: true })
  }

  eq('quorum: already due: the question the new numbers would decide stays undecided', await job(stuckNewWouldDecide), [false, 'not_enough_answers', 4, 5])
  eq('quorum: already due: "No preference" is not counted for it either', await job(passesWouldDecide), [false, 'not_enough_answers', 2, 3])
  eq('quorum: already due: and one the old rule decides still decides', await job(oldDecides), [true, null, 1, null])

  // ---- from then on
  eq('quorum: the same question due now decides', await job(await question(ten, [1, 2, 3, 4], 'now()', { replies: true, pending: [5, 6, 7, 8, 9, 10] })), [true, null, 4, null])
  eq('quorum: "No preference" reaches the number', await job(await question([1, 2, 3, 4, 5, 6], [1, 2], 'now()', { passes: [3] })), [true, null, 3, null])
  eq('quorum: two asked, one answered', await job(await question([1, 2], [1], 'now()')), [false, 'not_enough_answers', 1, 2])
  { // an answer-by time moved on after the change takes the new rule
    const s = await question([1, 2], [1], past)
    await own(`update planning_sections set vote_deadline = now() where id = $1`, [s])
    eq('quorum: a moved answer-by time takes the new rule', await job(s), [false, 'not_enough_answers', 1, 2])
  }

  // ---- one person asked: one answer is not a group's answer (review 186); a typed 1 is used as typed
  eq('quorum: one asked, one answered: it waits', await job(await question([1], [1], 'now()')), [false, 'not_enough_answers', 1, 2])
  { const s = await question([1], [1], 'now()')
    await own(`update planning_sections set quorum = 1 where id = $1`, [s])
    eq('quorum: one asked, typed 1: it decides', await job(s), [true, null, 1, null]) }

  // ---- a person is one answer on a one-choice question: the vote wins over a selection left behind; a multiple-choice question counts both; a completed one adds none
  { // two asked; person 1 votes for B and has an old pick on A; person 2 says "No preference"
    const made = async (method) => {
      const s = await question([1, 2], [], 'now()', { passes: [2] })
      await own(`update planning_sections set voting_method = $2 where id = $1`, [s, method])
      const [{ id: a }] = await own(`select id from options where section_id = $1`, [s])
      const b = crypto.randomUUID()
      await own(`insert into options(id,section_id,title) values ($1,$2,'B')`, [b, s])
      await own(`insert into option_votes(option_id,user_id) values ($1,$2)`, [b, U(201)])
      await own(`insert into selections(option_id,user_id) values ($1,$2)`, [a, U(201)])
      return { s, a, b }
    }
    const tally = async ({ s, a, b }) => { const rows = await own(`select opt_id, score from question_answer_tally($1)`, [s]); return [a, b].map(o => rows.find(r => r.opt_id === o).score) }
    const single = await made('single')
    eq('one answer: one choice: the vote for B counts, the old pick on A does not', await tally(single), [0, 1])
    { const x = await as('service_role', `select auto_decide_question($1) j`, [single.s])
      eq('one answer: one choice: the job decides B, no tie', [x.r.j.decided, x.r.j.option_id], [true, single.b]) }
    eq('one answer: a completed question adds no old picks', await tally(single), [0, 1])
    eq('one answer: multiple choice: both count', await tally(await made('approval')), [1, 1])
    const done = await made('approval')
    await own(`update planning_sections set status = 'completed' where id = $1`, [done.s])
    eq('one answer: a completed multiple-choice question is votes only', await tally(done), [0, 1])
    const gone = await made('single')
    await own(`update options set status = 'cancelled' where id = $1`, [gone.b])
    eq('one answer: a vote left on a cancelled option sets nothing aside', (await own(`select opt_id, score from question_answer_tally($1)`, [gone.s])).map(r => [r.opt_id === gone.a, r.score]), [[true, 1]])
  }

  // ---- the dashboard badge (20261230130100): a vote left on a cancelled option is no answer
  { const DASH = '20261230130100_dashboard_live_answers.sql'
    const md = async () => (await own(`select md5(prosrc) m from pg_proc where oid = 'public.my_dashboard()'::regprocedure`))[0].m
    const earlier = await md()
    const s = await question([1, 2], [1], "now() + interval '1 day'")
    const [{ trip_id: t }] = await own(`select trip_id from planning_sections where id = $1`, [s])
    await own(`insert into options(id,section_id,title) values (gen_random_uuid(),$1,'B')`, [s])
    await own(`update options set status = 'cancelled' where section_id = $1 and title = 'A'`, [s])
    const badge = async () => {
      await reset(); await claims({ sub: U(201), role: 'authenticated' }); await d.exec('SET ROLE authenticated')
      const rows = (await d.query(`select my_dashboard() j`)).rows[0].j; await reset(); await claims(null)
      return rows.find(r => r.trip.id === t).attention_items.find(i => i.kind === 'questions')?.n ?? 0
    }
    eq('dashboard: before, the cancelled vote counted as an answer', await badge(), 0)
    const reh = await live.rehearse(d, '20261230130100_dashboard_live_answers_rehearsal.sql')
    ok('dashboard: REHEARSAL PASS', !!reh && reh.startsWith('REHEARSAL PASS'), reh?.slice(0, 900))
    eq('dashboard: the rehearsal left nothing', await md(), earlier)
    { let msg = null; try { await d.exec(file('rehearsal/20261230130100_dashboard_live_answers_preflight.sql')) } catch (e) { msg = e.message } eq('dashboard: the pre-flight file runs', msg, null); await reset() }
    eq('dashboard: applies', await apply(file('migrations/' + DASH)), null)
    eq('dashboard: applies again', await apply(file('migrations/' + DASH)), null)
    eq('dashboard: now it is still to answer', await badge(), 1)
    await d.exec(file('rehearsal/20261230130100_dashboard_live_answers_rollback.sql')); await reset()
    eq('dashboard rollback: the earlier function', await md(), earlier)
    eq('dashboard: applies after a rollback', await apply(file('migrations/' + DASH)), null) }

  // ---- the dashboard and the creator column (20261230130200), and the organiser's "tied" flag (20261230130300)
  { const DASH = '20261230130200_dashboard_creator_column'
    const TIED = '20261230130300_decide_tied_counts_answers'
    const md = async fn => (await own(`select md5(prosrc) m from pg_proc where oid = $1::regprocedure`, [fn]))[0].m
    const dashboard = async u => { await reset(); await claims({ sub: U(200 + u), role: 'authenticated' }); await d.exec('SET ROLE authenticated')
      const rows = (await d.query(`select my_dashboard() j`)).rows[0].j; await reset(); await claims(null); return rows }
    // person 9 makes three trips: removed from one, has no row on another, stepped down on a third (full, with somebody waiting)
    const made = async (mine) => {
      const t = `10000000-0000-0000-0000-0000025${String(++seq).padStart(5, '0')}`
      await own(`insert into trips(id,name,location,created_by,start_date,end_date,confirmation_enabled,capacity_limit) values ($1,'made','x',$2,current_date+30,current_date+33,true,5)`, [t, U(209)])
      for (const [n, role] of [[1, 'organizer'], [2, 'participant']]) await own(`insert into trip_participants(trip_id,user_id,role) values ($1,$2,$3) on conflict (trip_id,user_id) do update set role = excluded.role`, [t, U(200 + n), role])
      await own(`update trip_participants set confirmation_status = 'waitlist' where trip_id = $1 and user_id = $2`, [t, U(202)])
      if (mine) { await own(`insert into trip_participants(trip_id,user_id,role) values ($1,$2,'participant') on conflict (trip_id,user_id) do update set role = 'participant'`, [t, U(209)])
        await own(`update trip_participants set active = $3, confirmation_status = 'confirmed' where trip_id = $1 and user_id = $2`, [t, U(209), mine === 'stepped']) }
      else await own(`delete from trip_participants where trip_id = $1 and user_id = $2`, [t, U(209)])
      return t
    }
    const removed = await made('removed'), norow = await made(null), stepped = await made('stepped')
    const seen = async u => { const rows = await dashboard(u); return [removed, norow, stepped].map(t => { const r = rows.find(x => x.trip.id === t); return r ? r.attention_items.map(i => i.kind).filter(k => k === 'offer_place') : null }) }
    eq('creator: before, the read rule (20261230090000) has already taken the trip from a removed creator and one with no row, but a stepped-down one is still asked to offer the place', await seen(9), [null, null, ['offer_place']])
    const organiser = await seen(1)
    const earlier = await md('public.my_dashboard()')
    { const reh = await live.rehearse(d, `${DASH}_rehearsal.sql`); ok('creator: REHEARSAL PASS', !!reh && reh.startsWith('REHEARSAL PASS'), reh?.slice(0, 900)) }
    eq('creator: the rehearsal left nothing', await md('public.my_dashboard()'), earlier)
    { let msg = null; try { await d.exec(file(`rehearsal/${DASH}_preflight.sql`)) } catch (e) { msg = e.message } eq('creator: the pre-flight file runs', msg, null); await reset() }
    eq('creator: applies', await apply(file(`migrations/${DASH}.sql`)), null)
    eq('creator: applies again', await apply(file(`migrations/${DASH}.sql`)), null)
    ok('creator: the earlier file now refuses to run over it', /do not run this older file/.test(await apply(file('migrations/20261230130100_dashboard_live_answers.sql')) ?? ''))
    eq('creator: removed and no row: no trip; stepped down: the trip, without the organiser job', await seen(9), [null, null, []])
    eq('creator: the organiser is asked as before', await seen(1), organiser)
    await d.exec(file(`rehearsal/${DASH}_rollback.sql`)); await reset()
    eq('creator rollback: the earlier function', await md('public.my_dashboard()'), earlier)
    eq('creator: applies after a rollback', await apply(file(`migrations/${DASH}.sql`)), null)

    const DQ = 'public.decide_question(uuid,uuid,jsonb,jsonb)'
    const before130300 = await md(DQ)
    const tied = async () => { // one vote for A, one old-style selection for B: level
      const s = await question([1, 2], [1], "now() + interval '1 day'")
      const b = crypto.randomUUID()
      await own(`insert into options(id,section_id,title) values ($1,$2,'B')`, [b, s])
      await own(`insert into selections(option_id,user_id) values ($1,$2)`, [b, U(202)])
      const [{ trip_id }] = await own(`select trip_id from planning_sections where id = $1`, [s])
      await own(`delete from trip_participants where trip_id = $1 and user_id = $2`, [trip_id, U(201)])
      await own(`insert into trip_participants(trip_id,user_id,role,confirmation_status) values ($1,$2,'organizer','confirmed')`, [trip_id, U(201)])
      const [{ id }] = await own(`select id from options where section_id = $1 and title = 'A'`, [s])
      const x = await as('authenticated', `select decide_question($1, $2) j`, [s, id])
      return x.e ? x.e.message : x.r.j.tied
    }
    eq('tied: before, an old-style selection is not seen', await tied(), false)
    { const reh = await live.rehearse(d, `${TIED}_rehearsal.sql`); ok('tied: REHEARSAL PASS', !!reh && reh.startsWith('REHEARSAL PASS'), reh?.slice(0, 900)) }
    eq('tied: the rehearsal left nothing', await md(DQ), before130300)
    { let msg = null; try { await d.exec(file(`rehearsal/${TIED}_preflight.sql`)) } catch (e) { msg = e.message } eq('tied: the pre-flight file runs', msg, null); await reset() }
    eq('tied: applies', await apply(file(`migrations/${TIED}.sql`)), null)
    eq('tied: applies again', await apply(file(`migrations/${TIED}.sql`)), null)
    eq('tied: now it is', await tied(), true)
    ok('quorum rollback refuses while decide_question uses the helper', await (async () => { try { await d.exec(file('rehearsal/20261230130000_question_quorum_asked_rollback.sql')); return false } catch (e) { await d.exec('ROLLBACK').catch(() => {}); await reset(); return /130300/.test(e.message) } })())
    await d.exec(file(`rehearsal/${TIED}_rollback.sql`)); await reset()
    eq('tied rollback: the earlier function', await md(DQ), before130300)
  }

  // ---- rollback, and on again
  { const s = await question([1, 2], [1], 'now()')
    await d.exec(file('rehearsal/20261230130000_question_quorum_asked_rollback.sql')); await reset()
    eq('quorum rollback: the job is the earlier one', await src(), before)
    eq('quorum rollback: the helpers are gone', (await own(`select to_regprocedure('public.question_person_asked(uuid,uuid)') is null a, to_regprocedure('public.question_quorum_rule_since()') is null b`))[0], { a: true, b: true })
    eq('quorum rollback: the earlier rule again', await job(s), [true, null, 1, null])
    eq('quorum: applies after a rollback', await apply(file('migrations/' + MIGQ)), null) }
  await d.close?.()
}
