// ======================================================================================================================================
// QUESTIONS: ONE RULE FOR WHO COUNTS (20261222110000, work package W3-A): question_voter_in_scope, question_vote_tally (ranked by order),
// auto_decide_question and decide_question's "tied" flag. Runs in its OWN in-memory database (base stubs + stub question tables), so the shared
// database later parts snapshot is never touched. The ONE parity corpus (supabase/functions/_shared/decisions/decisionParityCases.json, also run by
// vitest and Deno) is loaded case by case: the SQL scores, leaders and the job's decision must equal what the client and the edge copy say.
// The pre-migration functions are installed from the baseline dump first, so the BEFORE behaviour (the bug) is recorded next to the AFTER.
// ======================================================================================================================================
{
  const DMIG = M + '20261222110000_questions_one_scope_rule.sql'
  const dd = await openDb()
  const dq = async (sql, params) => (await dd.query(sql, params)).rows
  const dq1 = async (sql, params) => (await dq(sql, params))[0]
  const dasRole = async (u, sql, params) => {
    const sub = typeof u === 'number' ? U(u) : ''
    const role = typeof u === 'number' ? 'authenticated' : u === 'svc' ? 'service_role' : u === 'anon' ? 'anon' : ''
    await dd.query(`select set_config('request.jwt.claim.sub',$1,false), set_config('request.jwt.claim.role','',false), set_config('request.jwt.claims',$2,false)`, [sub, role ? JSON.stringify(sub ? { sub, role } : { role }) : ''])
    if (!role) return dd.query(sql, params)
    await dd.exec(`SET ROLE ${role}`)
    try { return await dd.query(sql, params) } finally { await dd.exec('RESET ROLE') }
  }
  const dcall = async (u, sql, params) => { try { return { r: (await dasRole(u, sql, params)).rows[0] } } catch (e) { return { e } } }
  const dfails = async (label, u, sql, params, want = {}) => {
    const x = await dcall(u, sql, params)
    if (!x.e) { ok(label + ' (should have failed)', false, x.r); return }
    if (want.code) eq(label + ' code', x.e.code, want.code)
    else pass++
  }

  // ---- the state the migration is written for: the stub question tables + the three pre-migration functions from the baseline dump
  const prepare = async db => {
    await bootstrapBase(db)
    await db.exec(`
      CREATE TYPE section_status AS ENUM ('not_started', 'in_progress', 'completed');
      CREATE TYPE option_status AS ENUM ('draft', 'available', 'booking', 'booked', 'cancelled');
      CREATE TYPE section_type AS ENUM ('accommodation', 'flights', 'transport', 'equipment', 'insurance', 'activities', 'lessons');
      CREATE TABLE planning_sections (id uuid primary key default gen_random_uuid(), trip_id uuid not null references trips(id) on delete cascade, section_type section_type not null default 'accommodation', title text not null default 'Where to stay',
        status section_status not null default 'in_progress', vote_deadline timestamptz, quorum integer, voting_method text not null default 'single', hide_votes_until_close boolean not null default true, metadata jsonb);
      CREATE TABLE options (id uuid primary key default gen_random_uuid(), section_id uuid not null references planning_sections(id) on delete cascade, title text not null default 'option', description text, metadata jsonb default '{}'::jsonb,
        status option_status not null default 'available', place_id uuid, order_index integer default 0);
      CREATE TABLE option_votes (id uuid primary key default gen_random_uuid(), option_id uuid not null references options(id) on delete cascade, user_id uuid not null, rank integer, created_at timestamptz not null default now(), unique (option_id, user_id));
      ALTER TABLE trips ADD COLUMN IF NOT EXISTS status text DEFAULT 'booking_details', ADD COLUMN IF NOT EXISTS chase_settings jsonb;
      ALTER TABLE trip_participants ADD COLUMN IF NOT EXISTS created_at timestamptz DEFAULT now();
      CREATE FUNCTION assert_can_manage_trip(p_trip_id uuid, p_user_id uuid) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF NOT public.is_trip_organizer(p_trip_id, p_user_id) THEN RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501'; END IF; END $$;
    `)
    const baseFns = fs.readFileSync(path.join(ROOT, 'supabase/baseline/20261221000000_baseline_functions.sql'), 'utf8')
    const grab = name => { const i = baseFns.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`); return baseFns.slice(i, baseFns.indexOf('$function$;', baseFns.indexOf('AS $function$', i) + 10) + 11) }
    for (const n of ['question_vote_tally', 'auto_decide_question', 'decide_question']) await db.exec(grab(n))
  }
  await prepare(dd)
  const oldMd5 = await dq(`select proname, md5(prosrc) m from pg_proc where proname in ('question_vote_tally','auto_decide_question','decide_question') order by proname`)

  // ---- pre-flight fails loudly on the wrong state
  await dd.exec(`ALTER TABLE option_votes RENAME TO option_votes_x`)
  { let msg = null; try { await dd.exec(fs.readFileSync(DMIG, 'utf8')) } catch (e) { msg = e.message } ok('decide pre-flight: option_votes missing -> clear failure', !!msg && msg.includes('option_votes'), msg) }
  await dd.exec(`ALTER TABLE option_votes_x RENAME TO option_votes`)
  await dd.exec(`ALTER TABLE planning_sections RENAME COLUMN quorum TO quorum_x`)
  { let msg = null; try { await dd.exec(fs.readFileSync(DMIG, 'utf8')) } catch (e) { msg = e.message } ok('decide pre-flight: planning_sections.quorum missing -> clear failure', !!msg && msg.includes('planning_sections.quorum'), msg) }
  await dd.exec(`ALTER TABLE planning_sections RENAME COLUMN quorum_x TO quorum`)
  eq('a failed pre-flight changed nothing', await dq(`select proname, md5(prosrc) m from pg_proc where proname in ('question_vote_tally','auto_decide_question','decide_question') order by proname`), oldMd5)
  ok('before: the scope function does not exist', !(await dq1(`select to_regprocedure('public.question_voter_in_scope(uuid,uuid)') f`)).f)

  // ---- the people, the BEFORE record of the bug (BUG-PLAN-07), then the migration (twice: it must be re-runnable)
  const UU = n => `bbbbbbbb-0000-4000-8000-${String(n).padStart(12, '0')}`
  const OO = n => `cccccccc-0000-4000-8000-${String(n).padStart(12, '0')}`
  for (let n = 1; n <= 12; n++) await dd.query(`insert into users(id, role, full_name) values ($1, 'member', $2)`, [UU(n), 'D' + n])
  const mkTrip = async (i, extra = {}) => {
    const id = `10000000-0000-0000-0002-${String(i + 1).padStart(12, '0')}`
    await dd.query(`insert into trips(id, name, created_by, status, chase_settings, location) values ($1, $2, $3, 'booking_details', $4, 'nowhere')`, [id, 'decide ' + i, UU(1), extra.chase ?? null])
    return id
  }
  const mkSection = async (trip, c, i) => {
    const sid = `20000000-0000-0000-0002-${String(i + 1).padStart(12, '0')}`
    await dd.query(`insert into planning_sections(id, trip_id, voting_method, quorum, vote_deadline) values ($1, $2, $3, $4, now() - interval '1 day')`, [sid, trip, c.method, c.quorum])
    for (const [k, o] of c.options.entries()) await dd.query(`insert into options(id, section_id, title, status, order_index) values ($1, $2, $3, $4::option_status, $5)`, [o.id.replace(/^cccccccc/, i.toString(16).padStart(8, '0')), sid, 'o' + k, o.status, k])
    return sid
  }
  // the signed-in people of the harness: U(1) organises, U(2) is a plain participant (neither has a vote, so the counts are unchanged)
  const org = async t => { await dd.query(`insert into trip_participants(trip_id, user_id, role, active, confirmation_status) values ($1, $2, 'organizer', true, 'confirmed'), ($1, $3, 'participant', true, 'confirmed') on conflict do nothing`, [t, U(1), U(2)]) }
  const remap = (id, i) => id.replace(/^cccccccc/, i.toString(16).padStart(8, '0'))
  const fill = async (trip, sid, c, i) => {
    for (const p of c.people) await dd.query(`insert into trip_participants(trip_id, user_id, role, active, confirmation_status) values ($1, $2, 'participant', $3, $4)`, [trip, p.user, p.active, p.status])
    for (const v of c.votes) await dd.query(`insert into option_votes(option_id, user_id, rank) values ($1, $2, $3)`, [remap(v.option, i), v.user, v.rank])
  }
  const corpus = JSON.parse(fs.readFileSync(path.join(ROOT, 'supabase/functions/_shared/decisions/decisionParityCases.json'), 'utf8'))
  ok('the corpus has at least 20 cases', corpus.cases.length >= 20, corpus.cases.length)
  // BEFORE (the old functions): the BUG-PLAN-07 case ties 3 to 3 on the raw count and the organiser's flag says tied
  const bugCase = corpus.cases.findIndex(c => c.name.startsWith('BUG-PLAN-07'))
  { const t = await mkTrip(100); const c = corpus.cases[bugCase]; const s = await mkSection(t, c, 100); await fill(t, s, c, 100)
    await org(t)
    const old = await dcall(1, `select decide_question($1, $2) j`, [s, remap(c.options[0].id, 100)])
    ok('BEFORE: decide_question flags tied although in-scope Osaka leads 3 to 2 (the bug)', old.r && old.r.j.tied === true, old) }

  await dd.exec(fs.readFileSync(DMIG, 'utf8'))
  const afterOnce = await dq1(`select md5(string_agg(proname || md5(prosrc), ',' order by proname)) m, count(*)::int n from pg_proc where pronamespace='public'::regnamespace`)
  await dd.exec(fs.readFileSync(DMIG, 'utf8'))
  eq('the migration is re-runnable: the same functions, the same bodies', await dq1(`select md5(string_agg(proname || md5(prosrc), ',' order by proname)) m, count(*)::int n from pg_proc where pronamespace='public'::regnamespace`), afterOnce)
  ok('the three functions were replaced', (await dq(`select proname, md5(prosrc) m from pg_proc where proname in ('question_vote_tally','auto_decide_question','decide_question') order by proname`)).every((r, k) => r.m !== oldMd5[k].m))
  ok('the scope function exists and the three share it', (await dq(`select proname from pg_proc where prosrc like '%question_voter_in_scope%' order by 1`)).map(r => r.proname).join() === 'auto_decide_question,question_vote_tally')
  ok('decide_question counts in-scope voters only in its tied flag', (await dq1(`select prosrc like '%question_vote_tally(p_section_id, true)%' f, prosrc not like '%question_vote_tally(p_section_id)%' g from pg_proc where proname='decide_question'`)).f)

  // ---- grants
  const acl = async fn => (await dq1(`select proacl::text a from pg_proc where oid = $1::regprocedure`, [fn])).a ?? ''
  for (const fn of ['question_voter_in_scope(uuid,uuid)', 'question_vote_tally(uuid,boolean)', 'auto_decide_question(uuid)']) {
    const a = await acl(fn)
    ok(`${fn}: service_role only (no PUBLIC, anon or authenticated)`, a.includes('service_role=X') && !a.includes('anon=') && !a.includes('authenticated=') && !/(^\{|,)=X/.test(a), a)
  }
  { const a = await acl('decide_question(uuid,uuid,jsonb,jsonb)'); ok('decide_question: authenticated and service_role, not anon or PUBLIC', a.includes('authenticated=X') && a.includes('service_role=X') && !a.includes('anon=') && !/(^\{|,)=X/.test(a), a) }
  await dfails('a signed-in person cannot read the tally function', 1, `select * from question_vote_tally('${UU(1)}', true)`, [], { code: '42501' })
  await dfails('a signed-in person cannot run the job function', 1, `select auto_decide_question('${UU(1)}')`, [], { code: '42501' })
  await dfails('anon cannot decide', 'anon', `select decide_question('${UU(1)}', null)`, [], { code: '42501' })

  // ---- THE PARITY CORPUS: SQL tally, leaders and the job's decision equal the client's, for every case
  // The job's quorum is 20261230130000's (the people asked), applied here on top; its own tests are in part 98zzz9_24.
  await dd.exec(`ALTER TABLE trips ADD COLUMN IF NOT EXISTS time_zone text;
    CREATE TABLE IF NOT EXISTS selections (id uuid primary key default gen_random_uuid(), option_id uuid not null references options(id) on delete cascade, user_id uuid not null);
    CREATE TABLE IF NOT EXISTS question_passes (section_id uuid not null references planning_sections(id) on delete cascade, user_id uuid not null, kind text not null, primary key (section_id, user_id))`)
  await dd.exec(fs.readFileSync(M + '20261230130000_question_quorum_asked.sql', 'utf8'))
  await dasRole(null, 'select 1')
  for (const [i, c] of corpus.cases.entries()) {
    const t = await mkTrip(i); const sid = await mkSection(t, c, i); await fill(t, sid, c, i)
    await dd.query(`update trips set confirmation_enabled = $2, start_date = current_date + $3::int, end_date = current_date + 40 where id = $1`, [t, c.replies === true, c.started ? -1 : 30])
    for (const s of c.selections ?? []) await dd.query(`insert into selections(option_id, user_id) values ($1, $2)`, [remap(s.option, i), s.user])
    for (const p of c.passes ?? []) await dd.query(`insert into question_passes(section_id, user_id, kind) values ($1, $2, $3)`, [sid, p.user, p.kind])
    // answer-by time: after the rule arrived (so the current rule applies) and already passed
    await dd.query(`update planning_sections set vote_deadline = now() where id = $1`, [sid])
    eq(`[${c.name}] people asked`, (await dq1(`select count(*)::int n from trip_participants where trip_id = $1 and question_person_asked($1, user_id)`, [t])).n, c.expect.asked ?? c.expect.inScope)
    const rows = await dq(`select opt_id::text o, score s, first_places f, null_rank_votes nn from question_vote_tally($1, true)`, [sid])
    const live = c.options.filter(o => o.status !== 'cancelled')
    if (c.expect.scores) {
      eq(`[${c.name}] in-scope scores`, Object.fromEntries(rows.map(r => [r.o, r.s])), Object.fromEntries(live.map(o => [remap(o.id, i), c.expect.scores[o.id]])))
      const top = Math.max(...rows.map(r => r.s))
      eq(`[${c.name}] leaders`, rows.filter(r => r.s === top).map(r => r.o).sort(), c.expect.leaders.map(id => remap(id, i)).sort())
    } else ok(`[${c.name}] null-rank votes are counted`, rows.every(r => r.nn >= 1), rows)
    const j = (await dcall('svc', `select auto_decide_question($1) j`, [sid])).r.j
    const want = c.expect.autoDecide
    if (want.decided) { ok(`[${c.name}] job decides`, j.decided === true && j.option_id === remap(want.decided, i), j); eq(`[${c.name}] the question is closed with the stamp`, (await dq1(`select status::text s, metadata->>'decided_option_id' d from planning_sections where id=$1`, [sid])), { s: 'completed', d: remap(want.decided, i) }) }
    else if (want.tied) { ok(`[${c.name}] job leaves a tie`, j.tied === true && JSON.stringify([...j.tied_option_ids].sort()) === JSON.stringify(want.tied.map(id => remap(id, i)).sort()), j) }
    else { eq(`[${c.name}] job skips`, j.skipped, want.skipped); if (want.skipped === 'not_enough_answers') eq(`[${c.name}] answered / needed`, [j.answered, j.needed], [c.expect.answered, c.expect.needed]) }
    if (want.decided) eq(`[${c.name}] answers reported`, j.answers, c.expect.answered)
  }
  // ---- the same table of "answers needed" the client and the edge copy run (answersNeededTable.json), through the job itself
  { const table = JSON.parse(fs.readFileSync(path.join(ROOT, 'supabase/functions/_shared/decisions/answersNeededTable.json'), 'utf8'))
    for (let n = 13; n <= 20; n++) await dd.query(`insert into users(id, role, full_name) values ($1, 'member', $2) on conflict do nothing`, [UU(n), 'D' + n])
    const held = UU(20)
    let trip = 0
    for (const row of table.rows) {
      for (const [typed, needed] of row.needed) {
        const got = [], want = []
        for (let answers = 0; answers <= row.asked; answers++) {
          const t = await mkTrip(300 + trip)
          await dd.query(`update trips set confirmation_enabled = true, start_date = current_date + 30, end_date = current_date + 40 where id = $1`, [t])
          const sid = crypto.randomUUID(), oid = crypto.randomUUID(); trip++
          await dd.query(`insert into planning_sections(id, trip_id, voting_method, quorum, vote_deadline) values ($1, $2, 'single', $3, now())`, [sid, t, typed || null])
          await dd.query(`insert into options(id, section_id) values ($1, $2)`, [oid, sid])
          for (let p = 1; p <= row.asked; p++) await dd.query(`insert into trip_participants(trip_id, user_id, role, active, confirmation_status) values ($1, $2, 'participant', true, 'confirmed')`, [t, UU(p)])
          await dd.query(`insert into trip_participants(trip_id, user_id, role, active, confirmation_status) values ($1, $2, 'participant', true, 'pending')`, [t, held])
          const voters = row.asked === 0 ? [held] : Array.from({ length: answers }, (_, k) => UU(k + 1))
          for (const v of voters) await dd.query(`insert into option_votes(option_id, user_id) values ($1, $2)`, [oid, v])
          const j = (await dcall('svc', `select auto_decide_question($1) j`, [sid])).r.j
          got.push(j.decided ? [true] : [false, j.skipped, j.answered ?? null, j.needed ?? null])
          want.push(voters.length === 0 ? [false, 'no_answers', null, null] : answers >= needed ? [true] : [false, 'not_enough_answers', answers, needed])
        }
        eq(`needed table (database): ${row.asked} asked, typed ${typed}`, got, want)
      }
    }
  }
  // the raw (everyone) tally still exists for callers that ask for it, and shows what the old rule saw
  { const c = corpus.cases[bugCase]; const sid = `20000000-0000-0000-0002-${String(bugCase + 1).padStart(12, '0')}`
    const raw = await dq(`select score s from question_vote_tally($1, false) order by opt_id`, [sid])
    eq('the all-voters tally still counts the declined voter (3 to 3)', raw.map(r => r.s), [3, 3]) }

  // ---- decide_question: the tied flag counts in-scope voters only
  { const c = corpus.cases[bugCase]; const t = await mkTrip(200); const s = await mkSection(t, c, 200); await fill(t, s, c, 200)
    await org(t)
    const r = await dcall(1, `select decide_question($1, $2) j`, [s, remap(c.options[0].id, 200)])
    ok('AFTER: decide_question is not tied (in-scope Osaka 3, Kyoto 2)', r.r && r.r.j.tied === false && r.r.j.already_decided === false, r) }
  { const c = corpus.cases.find(x => x.name.startsWith('a declined voter does not break a tie')); const t = await mkTrip(201); const s = await mkSection(t, c, 201); await fill(t, s, c, 201)
    await org(t)
    const r = await dcall(1, `select decide_question($1, $2) j`, [s, remap(c.options[1].id, 201)])
    ok('AFTER: decide_question is still tied when the in-scope voters tie', r.r && r.r.j.tied === true, r) }
  { const c = corpus.cases[0]; const t = await mkTrip(202); const s = await mkSection(t, c, 202); await fill(t, s, c, 202)
    await org(t)
    await dfails('a non-organiser still cannot decide', 2, `select decide_question($1, $2)`, [s, remap(c.options[0].id, 202)], { code: '42501' }) }
  await dd.close?.()

  // ---- the rollback-only rehearsal (supabase/rehearsal/20261222110000_questions_one_scope_rule_rehearsal.sql) dry-runs here, on a fresh database in the pre-migration state with the live test trip's shape
  { const TT = '7e577e57-0000-4000-8000-000000000002'
    const dr = await openDb()
    await prepare(dr)
    await dr.query(`insert into trips(id, name, created_by, base_currency, status, location) values ($1, 'TEST payment email - delete me', $2, 'GBP', 'trip_completed', 'nowhere')`, [TT, U(10)])
    for (let n = 1; n <= 12; n++) await dr.query(`insert into users(id, role, full_name) values ($1, $2, $3) on conflict do nothing`, [U(n), n === 10 ? 'admin' : 'member', 'R' + n])
    await dr.query(`insert into trip_participants(trip_id, user_id, role, active, confirmation_status) values ($1, $2, 'organizer', true, 'confirmed'), ($1, $3, 'participant', true, 'confirmed')`, [TT, U(10), U(2)])
    const snap = async () => JSON.stringify([
      (await dr.query(`select (select count(*) from planning_sections) s, (select count(*) from options) o, (select count(*) from option_votes) v, (select count(*) from trip_participants) p, (select count(*) from activity_feed) a, (select count(*) from notifications) n, (select status from trips where id='${TT}') st`)).rows[0],
      (await dr.query(`select md5(string_agg(proname||pg_get_function_identity_arguments(oid)||md5(prosrc), ',' order by proname, oid::text)) m from pg_proc where pronamespace='public'::regnamespace`)).rows[0],
      (await dr.query(`select to_regclass('pg_temp._rehearsal') is null as no_temp`)).rows[0],
    ])
    const before = await snap()
    let msg = null
    try { await dr.exec(fs.readFileSync(path.join(ROOT, 'supabase/rehearsal/20261222110000_questions_one_scope_rule_rehearsal.sql'), 'utf8')) } catch (e) { msg = e.message }
    try { await dr.exec('ROLLBACK') } catch {}
    ok('decide rehearsal: ends in a REHEARSAL error', !!msg && msg.startsWith('REHEARSAL'), msg)
    ok('decide rehearsal: reports PASS', !!msg && msg.startsWith('REHEARSAL PASS'), msg)
    ok('decide rehearsal: message under ~6,200 chars', !!msg && msg.length < 6300, msg?.length)
    ok('decide rehearsal: nothing left behind (rows, functions, trip status)', before === (await snap()), { before, after: await snap() })
    await dr.close?.() }
}
