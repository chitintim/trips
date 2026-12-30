// ROUND 4 ROLLBACKS (review 184, release S3 and access 1), on a live-shaped database (lib/liveDb.mjs).
//   * newest first, each rollback leaves every definition exactly as it was before its migration, and may be run twice;
//   * run out of order (a later migration that stands on it still applied), over a function somebody else has since changed, or (the creator rule) after the contacts
//     lockdown, it refuses in a sentence and changes nothing;
//   * the money lockdown's rollback does not hand the writer of a payment its powers back once 20261230140200 is in, and says what to run next;
//   * a rollback file from before round 4 refuses while round 4's later definition of what it puts back is there, and no earlier file overwrites round 4;
//   * the pre-flight of 20261230120000, and the count read before 20261230130000 (held against what auto_decide_question then really does).
import fs from 'node:fs'
import path from 'node:path'
import { ROOT, U } from '../lib/base.mjs'
import { HOTFIX_AT } from '../lib/hotfixAt.mjs'
import { buildLiveDb, migrations, LIVE_NEWEST } from '../lib/liveDb.mjs'

let pass = 0, fail = 0
const ok = (label, cond, extra) => { if (cond) pass++; else { fail++; console.log('FAIL', label, extra === undefined ? '' : JSON.stringify(extra).slice(0, 1200)) } }
const eq = (label, got, want) => ok(label, JSON.stringify(got) === JSON.stringify(want), { got, want })
const read = f => fs.readFileSync(path.join(ROOT, 'supabase', f), 'utf8')

const release = migrations().filter(f => f.slice(0, 14) > LIVE_NEWEST && !f.includes('lockdown'))
const earlier = release.filter(f => f < '20261230')
const round4 = release.filter(f => f >= '20261230')
const MONEY = '20261223160000_money_lockdown.sql'
const CONTACTS = '20261224190000_last_step_users_column_lockdown.sql'
const full = stamp => round4.find(f => f.startsWith(stamp))
const rollbackOf = f => `rehearsal/${f.replace('.sql', '_rollback.sql')}`

// a live-shaped database with every release migration before round 4 (and no lockdown)
async function open() {
  const { db, problems } = await buildLiveDb()
  eq('the live-shaped database builds', problems, [])
  const reset = () => db.exec('RESET ROLE; SET search_path = public, extensions')
  const run = async sql => { try { const r = await db.exec(sql); await reset(); run.last = r.at(-1)?.rows ?? []; return null } catch (e) { await db.exec('ROLLBACK').catch(() => {}); await reset(); return e.message } }
  const apply = f => run(`BEGIN; SET LOCAL money_lockdown.rehearsal = 'on'; SET LOCAL users_lockdown.owner_said_yes = 'on';\n${HOTFIX_AT}${read('migrations/' + f)}\n;COMMIT;`)
  const rows = async (sql, p) => (await db.query(sql, p)).rows
  for (const f of earlier) eq(`${f} applies`, await apply(f), null)
  // every definition a rollback could touch: functions (text, settings, who may call, comment), rules, triggers, column types, table grants
  const catalogue = async (on = db) => (await (async sql => (await on.query(sql)).rows)(`
    select 'function ' || p.oid::regprocedure::text || ' ' || md5(replace(pg_get_functiondef(p.oid), E'\\r', '')) || ' ' || coalesce((select string_agg(x::text, ',' order by x::text) from unnest(p.proacl) x), 'default') || ' ' || coalesce(obj_description(p.oid, 'pg_proc'), '') l
      from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'
    union all select concat_ws(' ', 'policy', tablename, policyname, permissive, roles::text, cmd, qual, with_check) from pg_policies where schemaname = 'public'
    union all select 'trigger ' || pg_get_triggerdef(t.oid) || ' ' || t.tgenabled::text from pg_trigger t join pg_class c on c.oid = t.tgrelid where c.relnamespace = 'public'::regnamespace and not t.tgisinternal
    union all select concat_ws(' ', 'column', table_name, column_name, data_type, numeric_precision, numeric_scale) from information_schema.columns where table_schema = 'public'
    union all select concat_ws(' ', 'grant', table_name, grantee, privilege_type) from information_schema.role_table_grants where table_schema = 'public'
    order by 1`)).map(r => r.l)
  const differs = (a, b) => [...a.filter(x => !b.includes(x)).map(x => '- ' + x), ...b.filter(x => !a.includes(x)).map(x => '+ ' + x)]
  const same = async (label, want) => eq(label, differs(want, await catalogue()), [])
  // the rollback must stop, say why, and leave every definition as it was
  const refuses = async (label, file, why) => {
    const before = await catalogue()
    const said = await run(read(file))
    ok(`${label}: refuses`, !!said && why.test(said), said ?? 'it ran')
    await same(`${label}: and changes nothing`, before)
  }
  return { db, run, apply, rows, catalogue, same, refuses }
}

// what must not be rolled back while what is named is still applied
const BLOCKED_BY = {
  '20261230130000': '20261230130300',
  '20261230130100': '20261230130200',
  '20261230140100': '20261230140200',
  '20261230140200': '20261230140300',
}

// ------------------------------------------------------------------------------------------------------------- order
{
  const d = await open()
  const before = {}
  for (const f of round4) { before[f] = await d.catalogue(); eq(`${f} applies`, await d.apply(f), null) }
  const applied = new Set(round4)
  for (const next of [...round4].reverse()) {
    // everything that is blocked in the state as it now is
    for (const [stamp, blocker] of Object.entries(BLOCKED_BY)) {
      const f = full(stamp), b = full(blocker)
      if (!applied.has(f) || !applied.has(b)) continue
      await d.refuses(`${rollbackOf(f)} while ${b} is in`, rollbackOf(f), new RegExp(`[Rr]un ${b.replace('.sql', '')}_rollback\\.sql first`))
    }
    eq(`${rollbackOf(next)} runs, newest first`, await d.run(read(rollbackOf(next))), null)
    applied.delete(next)
    await d.same(`${rollbackOf(next)}: exactly the earlier definitions`, before[next])
    eq(`${rollbackOf(next)} runs a second time`, await d.run(read(rollbackOf(next))), null)
    await d.same(`${rollbackOf(next)}: and changes nothing the second time`, before[next])
  }
  for (const f of round4) eq(`${f} applies after all the rollbacks`, await d.apply(f), null)
  await d.db.close?.()

  // a function a guarded rollback would overwrite, changed since by somebody else
  const GUARDED = {
    '20261230130000': ['auto_decide_question(uuid)'], '20261230130100': ['my_dashboard()'], '20261230130200': ['my_dashboard()'],
    '20261230130300': ['decide_question(uuid,uuid,jsonb,jsonb)'], '20261230140000': ['delete_recorded_payment(uuid)'], '20261230140100': ['guard_settlement_party_update()'],
    '20261230140200': ['set_payment_status(uuid,text,text,jsonb)', 'guard_settlement_party_update()', 'guard_settlement_insert()'],
    '20261230140300': ['set_payment_status(uuid,text,text,jsonb)'],
    '20261230150000': ['_assert_proposal_editor(uuid)'],
  }
  for (const [stamp, functions] of Object.entries(GUARDED)) {
    // the state in which this rollback is next in turn: everything after it left out
    const fresh = await open()
    for (const f of round4.filter(f => f.slice(0, 14) <= stamp)) eq(`${f} applies`, await fresh.apply(f), null)
    for (const fn of functions) {
      const [{ def }] = await fresh.rows(`select pg_get_functiondef('public.${fn}'::regprocedure) def`)
      const changed = def.replace(/\bAS (\$\w*\$)/, 'AS $1\n  -- changed since')
      ok(`${fn}: the change takes`, changed !== def)
      eq(`${fn}: changed by hand`, await fresh.run(changed), null)
      await fresh.refuses(`${rollbackOf(full(stamp))} over a changed ${fn}`, rollbackOf(full(stamp)), /is not the version this file undoes/)
      eq(`${fn}: put back`, await fresh.run(def), null)
    }
    await fresh.db.close?.()
  }
}

// ------------------------------------------------------------------------------------------------------------- rollback files from BEFORE round 4
// Each of these puts back something round 4 redefines, so it refuses while the later definition is there and names the round-4 rollback to run first.
{
  const OLDER = {   // file: the round-4 migrations standing on it, newest first
    '20261221090000_api_surface_rollback.sql': ['20261230140200', '20261230140100', '20261230090000'],
    '20261222180000_money_ux_rollback.sql': ['20261230140200', '20261230140000'],
    '20261223090000_known_gaps_rollback.sql': ['20261230130300'],
    '20261223140000_removed_member_policies_rollback.sql': ['20261230090000'],
    '20261223150000_money_rpcs_rollback.sql': ['20261230140300', '20261230140200'],
    '20261224090000_needs_you_rollback.sql': ['20261230130200', '20261230130100'],
  }
  const d = await open()
  for (const f of round4) eq(`${f} applies`, await d.apply(f), null)
  const applied = new Set(round4)
  for (const next of [null, ...[...round4].reverse()]) {
    if (next) { eq(`${rollbackOf(next)} runs`, await d.run(read(rollbackOf(next))), null); applied.delete(next) }
    for (const [name, stamps] of Object.entries(OLDER)) {
      const first = stamps.map(full).find(f => applied.has(f))
      if (first) await d.refuses(`rehearsal/${name} while ${first} is in`, `rehearsal/${name}`, new RegExp(`NOT RUN, nothing was changed: ${first.replace('.sql', '')} is still applied.*Run ${first.replace('.sql', '')}_rollback\\.sql first`))
    }
  }
  for (const name of Object.keys(OLDER)) {
    const guard = /^DO \$guard\$[\s\S]*?^\$guard\$;$/m.exec(read(`rehearsal/${name}`))?.[0]
    ok(`rehearsal/${name}: has its guard`, !!guard)
    eq(`rehearsal/${name}: the guard lets it run once round 4 is rolled back`, await d.run(guard), null)
  }
  await d.db.close?.()

  // and none is missing: every earlier rollback file, run over round 4 on a copy of the database, leaves each thing round 4 made or changed as it is
  const base = await open()
  const before = await base.catalogue()
  for (const f of round4) eq(`${f} applies`, await base.apply(f), null)
  const after = await base.catalogue()
  const rounds = after.filter(l => !before.includes(l))
  ok('round 4 changes a good number of definitions', rounds.length > 20, rounds.length)
  const earlierFiles = fs.readdirSync(path.join(ROOT, 'supabase/rehearsal')).filter(f => /(_rollback|_OFF)\.sql$/.test(f) && f < '20261230')
  ok('the earlier rollback files are found', earlierFiles.length > 20, earlierFiles.length)
  for (const f of earlierFiles) {
    const copy = await base.db.clone()
    await copy.exec('SET search_path = public, extensions')
    try { await copy.exec(read(`rehearsal/${f}`)) } catch { await copy.exec('ROLLBACK').catch(() => {}) }
    await copy.exec('RESET ROLE; SET search_path = public, extensions')
    const now = await base.catalogue(copy)
    eq(`rehearsal/${f}: overwrites nothing of round 4`, rounds.filter(l => !now.includes(l)), [])
    await copy.close()
  }
  await base.db.close?.()
}

// ------------------------------------------------------------------------------------------------------------- the creator rule and the contacts lockdown
{
  const d = await open()
  for (const f of round4) eq(`${f} applies`, await d.apply(f), null)
  eq('the money lockdown applies', await d.apply(MONEY), null)
  eq('the contacts lockdown applies', await d.apply(CONTACTS), null)
  const file = rollbackOf(full('20261230090000'))
  await d.refuses(`${file} with both lockdowns applied`, file, /contacts lockdown \(20261224190000\) is applied/)
  eq('the contacts lockdown is rolled back', await d.run(read(rollbackOf(CONTACTS))), null)
  eq(`${file} then runs`, await d.run(read(file)), null)
  await d.db.close?.()
}

// ------------------------------------------------------------------------------------------------------------- the money lockdown's rollback and the payment powers
{
  const settlementRules = async d => (await d.rows(`select concat_ws(' | ', policyname, cmd, qual, with_check) l from pg_policies where tablename = 'settlements' and cmd in ('UPDATE', 'DELETE') order by 1`)).map(r => r.l)
  const file = rollbackOf(MONEY)
  // without the payment powers: the rules live had
  const a = await open()
  const live = await settlementRules(a)
  eq('two settlement write rules before', live.length, 2)
  eq('money lockdown applies', await a.apply(MONEY), null)
  eq(`${file} runs`, await a.run(read(file)), null)
  ok(`${file}: says there is nothing more to run`, /^Done\./.test(a.run.last[0]?.read_this ?? ''), a.run.last)
  eq(`${file}: without 20261230140200, the rules live had`, await settlementRules(a), live)
  await a.db.close?.()
  // the payment powers before or after the lockdown: the rollback leaves 140200's rules
  const plain = await open()
  for (const f of round4) eq(`${f} applies`, await plain.apply(f), null)
  const wanted = await settlementRules(plain)
  await plain.db.close?.()
  for (const lockedFirst of [false, true]) {
    const tag = lockedFirst ? 'lockdown, then round 4' : 'round 4, then lockdown'
    const d = await open()
    if (lockedFirst) eq(`${tag}: money lockdown applies`, await d.apply(MONEY), null)
    for (const f of round4) eq(`${tag}: ${f} applies`, await d.apply(f), null)
    if (!lockedFirst) eq(`${tag}: money lockdown applies`, await d.apply(MONEY), null)
    for (const n of ['once', 'twice']) {
      eq(`${tag}: ${file} runs ${n}`, await d.run(read(file)), null)
      ok(`${tag}: and says what to run next (${n})`, /^NOT FINISHED\..*140200.*140300/.test(d.run.last[0]?.read_this ?? ''), d.run.last)
      eq(`${tag}: exactly the rules 20261230140200 leaves (${n})`, await settlementRules(d), wanted)
    }
    for (const f of [full('20261230140200'), full('20261230140300')]) eq(`${tag}: ${f} runs again, as told`, await d.apply(f), null)
    await d.db.close?.()
  }
}

// ------------------------------------------------------------------------------------------------------------- the pre-flight of 20261230120000
{
  const d = await open()
  const file = `rehearsal/${full('20261230120000').replace('.sql', '_preflight.sql')}`
  const columns = async () => (await d.rows(read(file)))[0]
  const good = { expense_history_as_expected: true, expense_changes_are_recorded: true, activity_feed_as_expected: true, membership_is_active_only: true, one_permissive_read_rule: true, names_free_or_already_applied: true }
  eq(`${file}: all true before`, await columns(), good)
  eq('... it applies', await d.apply(full('20261230120000')), null)
  eq(`${file}: all true after`, await columns(), good)
  await d.db.exec('DROP POLICY "Expense lines are for those on the trip" ON public.activity_feed')
  eq(`${file}: says so when only some of it is there`, await columns(), { ...good, names_free_or_already_applied: false })
  await d.db.exec('ALTER TABLE public.expenses DISABLE TRIGGER trg_log_expense_delete')
  eq(`${file}: says so when changes are no longer recorded`, (await columns()).expense_changes_are_recorded, false)
  await d.db.close?.()
}

// ------------------------------------------------------------------------------------------------------------- the count read before 20261230130000
{
  const d = await open()
  const own = (sql, p) => d.db.query(sql, p)
  const P = n => U(200 + n)
  const id = (kind, n) => `${kind}0000000-0000-0000-0000-${String(n).padStart(12, '0')}`
  const trip = async (n, { pending = [], reminders = true } = {}) => {
    const t = id('1', 700 + n)
    await own(`insert into trips(id,name,location,created_by,base_currency,start_date,end_date,confirmation_enabled,chase_settings) values ($1,'c','x',$2,'GBP',current_date+30,current_date+33,true,$3::jsonb)`,
      [t, P(1), JSON.stringify({ enabled: reminders })])
    for (let i = 1; i <= 5; i++) await own(`insert into trip_participants(trip_id,user_id,role,confirmation_status) values ($1,$2,$3,$4) on conflict (trip_id,user_id) do update set confirmation_status = excluded.confirmation_status`,
      [t, P(i), i === 1 ? 'organizer' : 'participant', pending.includes(i) ? 'pending' : 'confirmed'])
    return t
  }
  let q = 0, o = 0
  // votes: [person, option index, rank?]; picks: old-style selections [person, option index]; pass: people with "No preference"
  const question = async (t, { votes = [], picks = [], pass: passes = [], method = 'single', quorum = null, cancel = [], days = 3 } = {}) => {
    const s = id('2', ++q)
    await own(`insert into planning_sections(id,trip_id,section_type,title,voting_method,quorum,vote_deadline) values ($1,$2,'activities','Where',$3,$4,now() + make_interval(days => $5))`, [s, t, method, quorum, days])
    const options = []
    for (let i = 0; i < 3; i++) { options.push(id('3', ++o)); await own(`insert into options(id,section_id,title) values ($1,$2,'o')`, [options[i], s]) }
    for (const [p, i, rank] of votes) await own(`insert into option_votes(option_id,user_id,rank) values ($1,$2,$3)`, [options[i], P(p), rank ?? null])
    for (const [p, i] of picks) await own(`insert into selections(option_id,user_id) values ($1,$2)`, [options[i], P(p)])
    for (const p of passes) await own(`insert into question_passes(section_id,user_id,kind) values ($1,$2,'no_preference')`, [s, P(p)])
    for (const i of cancel) await own(`update options set status = 'cancelled' where id = $1`, [options[i]])
    return s
  }
  const five = await trip(1)                        // five asked
  const four = await trip(2, { pending: [5] })      // five in the trip, four asked
  const quiet = await trip(3, { reminders: false }) // the job never looks here
  const one = await trip(4, { pending: [2, 3, 4, 5] }) // one asked: one answer is not enough, and the job leaves it
  const jobs = [
    await question(five, { votes: [[1, 0], [2, 0], [3, 1]] }),                       // both rules decide
    await question(four, { votes: [[1, 0], [2, 0]] }),                               // only the new one: 2 of 4, not 3 of 5
    await question(five, { votes: [[1, 0], [2, 1], [3, 0], [4, 1]] }),               // tied
    await question(five, { picks: [[1, 0], [2, 0], [3, 0]] }),                       // old-style picks: only the new one
    await question(five, { votes: [[1, 0]], pass: [2, 3] }),                         // "No preference" answers: only the new one
    await question(five, { votes: [[1, 0], [2, 0], [3, 1], [4, 2]], cancel: [2] }),  // a vote on a cancelled choice is no answer: both decide
    await question(five, { votes: [[1, 0], [2, 0], [3, 0]], quorum: 4 }),            // the question's own number is not reached
    await question(five, { method: 'ranked', votes: [[1, 0, 1], [1, 1, 2], [2, 0, 1], [3, 1, 1], [3, 0, 2]] }),
    await question(five, { method: 'ranked', votes: [[1, 0, 1], [2, 0], [3, 0, 1]] }), // a vote with no rank stops both
    await question(one, { votes: [[1, 0]] }),                                       // one asked, one answer: neither decides
    await question(five, { votes: [[1, 1], [2, 1], [3, 0]], picks: [[1, 0], [2, 0]] }), // old picks left behind a vote count nowhere: both decide
    await question(five, { votes: [[1, 0], [2, 0], [3, 0]], days: 20 }),             // later than a week
  ]
  await question(quiet, { votes: [[1, 0], [2, 0], [3, 0]] })
  const file = 'rehearsal/20261230130000_question_quorum_asked_count_before.sql'
  const counted = Object.fromEntries(Object.entries((await own(read(file))).rows[0]).map(([k, v]) => [k, Number(v)]))
  // what the job's own function really does when each question's time comes now; rolled back each time
  const decides = async s => {
    await d.db.exec('BEGIN')
    try {
      await own(`update planning_sections set vote_deadline = now() where id = $1`, [s])
      return (await own(`select auto_decide_question($1) j`, [s])).rows[0].j.decided === true
    } finally { await d.db.exec('ROLLBACK') }
  }
  await d.db.exec(`BEGIN; SET LOCAL ROLE authenticated; SELECT set_config('request.jwt.claims', '', true)`)
  try {
    eq(`${file}: a role that row security filters is told so`, Number((await d.db.query(read(file))).rows[0].questions_this_role_can_see), 0)
  } finally { await d.db.exec('ROLLBACK') }
  const answers = async () => { const out = []; for (const s of jobs) out.push(await decides(s)); return out }
  const old = await answers()
  eq('... the migration applies', await d.apply(full('20261230130000')), null)
  const now = await answers()
  const later = jobs.length - 1
  const { questions_this_role_can_see: seen, ...verdicts } = counted
  eq(`${file}: says how many questions it could see`, seen, Number((await own('select count(*) n from planning_sections')).rows[0].n))
  eq(`${file}: matches what auto_decide_question does`, verdicts, {
    would_decide_new_rule: now.filter(Boolean).length,
    of_those_only_because_of_it: now.filter((x, i) => x && !old[i]).length,
    of_those_within_7_days: now.filter((x, i) => x && i !== later).length,
  })
  eq('... the seeded cases', verdicts, { would_decide_new_rule: 8, of_those_only_because_of_it: 3, of_those_within_7_days: 7 })
  await d.db.close?.()
}

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
