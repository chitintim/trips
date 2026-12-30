// ======================================================================================================================================
// KNOWN GAPS (20261223090000, package T1): put_on_plan / decide_question when someone else got there first, the conditional signal, purge_abandoned_signups.
// Runs on the shared database after every earlier migration. pglite has one connection, so "at the same moment" is played by a trigger that writes the other person's
// row just before ours, inside the same statement: the same unique-index conflict the loser meets on a real server.
// ======================================================================================================================================
{
  const MIGK = M + '20261223090000_known_gaps.sql'
  const R = f => fs.readFileSync(path.join(ROOT, 'supabase/rehearsal/20261223090000_known_gaps_' + f), 'utf8')
  const q1k = async (sql, params) => { await jwt(null); return (await db.query(sql, params)).rows[0] }
  const qak = async (sql, params) => { await jwt(null); return (await db.query(sql, params)).rows }
  const TT = 'be551bc4-a524-4b6a-a0c9-b74a7168ced4'
  await jwt(null)

  // ---- the sign-in tables (live columns the purge reads) and the live cascade from a sign-in to its profile
  await db.exec(`
    CREATE TABLE IF NOT EXISTS auth.users (id uuid primary key);
    ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS instance_id uuid, ADD COLUMN IF NOT EXISTS aud text, ADD COLUMN IF NOT EXISTS role text, ADD COLUMN IF NOT EXISTS email text,
      ADD COLUMN IF NOT EXISTS email_confirmed_at timestamptz, ADD COLUMN IF NOT EXISTS phone_confirmed_at timestamptz, ADD COLUMN IF NOT EXISTS confirmed_at timestamptz,
      ADD COLUMN IF NOT EXISTS last_sign_in_at timestamptz, ADD COLUMN IF NOT EXISTS invited_at timestamptz, ADD COLUMN IF NOT EXISTS created_at timestamptz default now(),
      ADD COLUMN IF NOT EXISTS updated_at timestamptz, ADD COLUMN IF NOT EXISTS confirmation_sent_at timestamptz, ADD COLUMN IF NOT EXISTS recovery_sent_at timestamptz,
      ADD COLUMN IF NOT EXISTS email_change_sent_at timestamptz, ADD COLUMN IF NOT EXISTS deleted_at timestamptz, ADD COLUMN IF NOT EXISTS is_sso_user boolean not null default false,
      ADD COLUMN IF NOT EXISTS is_anonymous boolean not null default false, ADD COLUMN IF NOT EXISTS raw_app_meta_data jsonb;
    CREATE TABLE IF NOT EXISTS auth.sessions (id uuid primary key default gen_random_uuid(), user_id uuid);
    CREATE TABLE IF NOT EXISTS auth.identities (id uuid primary key default gen_random_uuid(), user_id uuid, provider text);
    CREATE TABLE IF NOT EXISTS auth.mfa_factors (id uuid primary key default gen_random_uuid(), user_id uuid);
    ALTER TABLE users ADD COLUMN IF NOT EXISTS email text;
    ALTER TABLE trip_participants ADD COLUMN IF NOT EXISTS conditional_type text, ADD COLUMN IF NOT EXISTS conditional_user_ids uuid[], ADD COLUMN IF NOT EXISTS updated_at timestamptz default now();
    CREATE OR REPLACE FUNCTION public.handle_known_gaps_user_gone() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$ BEGIN DELETE FROM public.users WHERE id = OLD.id; RETURN OLD; END $$;
    DROP TRIGGER IF EXISTS known_gaps_user_gone ON auth.users;
    CREATE TRIGGER known_gaps_user_gone AFTER DELETE ON auth.users FOR EACH ROW EXECUTE FUNCTION public.handle_known_gaps_user_gone();`)
  // (the live on_auth_user_created trigger, which makes the profile row, is already on this database from 98zz)
  // notify_conditional_users as live has it (the earlier stub of it is only a placeholder)
  {
    const base = fs.readFileSync(path.join(ROOT, 'supabase/baseline/20261221000000_baseline_functions.sql'), 'utf8')
    const a = base.indexOf('CREATE OR REPLACE FUNCTION public.notify_conditional_users()')
    await db.exec(base.slice(a, base.indexOf('$function$;', a) + 11))
    await db.exec(`CREATE OR REPLACE FUNCTION public.check_conditions_met(p_trip_id uuid, p_user_id uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path = public AS $$ select true $$;
      DROP TRIGGER IF EXISTS trigger_notify_conditional_users ON trip_participants;
      CREATE TRIGGER trigger_notify_conditional_users AFTER INSERT OR UPDATE OF confirmation_status ON trip_participants FOR EACH ROW EXECUTE FUNCTION notify_conditional_users();
      REVOKE ALL ON FUNCTION public.notify_conditional_users() FROM PUBLIC, anon, authenticated;`)
  }
  // decide_question as 20261222110000 left it (that migration is tested in its own database, 96a_decide.mjs), with the columns it reads and a plain tally
  {
    const q = fs.readFileSync(M + '20261222110000_questions_one_scope_rule.sql', 'utf8')
    const a = q.indexOf('CREATE OR REPLACE FUNCTION public.decide_question(')
    await db.exec(`DO $$ BEGIN IF to_regtype('public.section_status') IS NULL THEN CREATE TYPE public.section_status AS ENUM ('not_started','in_progress','completed','cancelled'); END IF;
        IF to_regtype('public.option_status') IS NULL THEN CREATE TYPE public.option_status AS ENUM ('draft','available','booking','booked','cancelled'); END IF; END $$;
      ALTER TABLE planning_sections ADD COLUMN IF NOT EXISTS status public.section_status DEFAULT 'in_progress', ADD COLUMN IF NOT EXISTS metadata jsonb DEFAULT '{}'::jsonb;
      ALTER TABLE options ADD COLUMN IF NOT EXISTS description text, ADD COLUMN IF NOT EXISTS place_id uuid, ADD COLUMN IF NOT EXISTS status public.option_status DEFAULT 'available';
      CREATE OR REPLACE FUNCTION public.question_vote_tally(p_section_id uuid, p_in_scope boolean DEFAULT false) RETURNS TABLE(opt_id uuid, score integer) LANGUAGE sql STABLE SET search_path = public AS $$ select null::uuid, 0 where false $$;`)
    await db.exec(q.slice(a, q.indexOf('$function$;', a) + 11))
    await db.exec('REVOKE ALL ON FUNCTION public.decide_question(uuid, uuid, jsonb, jsonb) FROM PUBLIC, anon; GRANT EXECUTE ON FUNCTION public.decide_question(uuid, uuid, jsonb, jsonb) TO authenticated, service_role')
  }
  const fnSig = async () => JSON.stringify(await qak(`select proname n, md5(prosrc) m, prosecdef d, proconfig::text c, proacl::text a from pg_proc where pronamespace='public'::regnamespace and proname in ('put_on_plan','decide_question','notify_conditional_users','purge_abandoned_signups') order by 1`))
  const before = await fnSig()

  // ---- the guard refuses a function that is not the one this file was written from
  {
    const orig = (await q1k(`select pg_get_functiondef(oid) d from pg_proc where proname='put_on_plan' and pronamespace='public'::regnamespace`)).d
    await db.exec(orig.replace('serialise two people', 'somebody edited this'))
    let msg = null
    try { await db.exec(fs.readFileSync(MIGK, 'utf8')) } catch (e) { msg = e.message }
    ok('gaps: an unexpected put_on_plan is refused', !!msg && msg.includes('put_on_plan'), msg)
    eq('gaps: ... and nothing was created', (await qak(`select 1 from pg_proc where proname='purge_abandoned_signups'`)).length, 0)
    await db.exec(orig)
    eq('gaps: restored for the real apply', await fnSig(), before)
  }
  {
    const pre = (await db.exec(R('preflight.sql'))).filter(r => r?.rows)
    eq('gaps preflight A: the four functions are the expected ones, not yet applied', pre[0].rows.map(r => [r.expected, r.applied]), [[true, false], [true, false], [true, false], [true, false]])
  }
  await db.exec(fs.readFileSync(MIGK, 'utf8'))
  const after = await fnSig()
  await db.exec(fs.readFileSync(MIGK, 'utf8'))
  eq('gaps: applying twice changes nothing', await fnSig(), after)

  // ---- grants
  eq('gaps grants: the purge is for the service role only', await q1k(`select has_function_privilege('anon', f,'EXECUTE') a, has_function_privilege('authenticated', f,'EXECUTE') u, has_function_privilege('service_role', f,'EXECUTE') s, has_function_privilege('public', f,'EXECUTE') p from (select 'public.purge_abandoned_signups(boolean,integer)'::text f) x`), { a: false, u: false, s: true, p: false })
  eq('gaps grants: the three replaced functions as before', (await qak(`select p.proname n, has_function_privilege('anon', p.oid,'EXECUTE') a, has_function_privilege('authenticated', p.oid,'EXECUTE') u from pg_proc p where p.pronamespace='public'::regnamespace and p.proname in ('put_on_plan','decide_question','notify_conditional_users') order by 1`)),
    [{ n: 'decide_question', a: false, u: true }, { n: 'notify_conditional_users', a: false, u: false }, { n: 'put_on_plan', a: false, u: true }])

  // ---- item 2 of the brief: _expense_creator is already closed to signed-in people (money UX), and the functions that use it still work for them
  eq('gaps: _expense_creator is not callable by a signed-in person', (await q1k(`select has_function_privilege('authenticated','public._expense_creator(uuid)','EXECUTE') u`)).u, false)

  // ---- someone else got there first
  await db.exec(`CREATE OR REPLACE FUNCTION public.h_gap_race() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
    BEGIN
      IF current_setting('rehearsal.race', true) = 'on' AND NEW.source_option_id IS NOT NULL THEN
        PERFORM set_config('rehearsal.race', '', false);
        INSERT INTO public.trip_timeline_events (trip_id, event_date, title, source_option_id, created_by) VALUES (NEW.trip_id, NEW.event_date, 'first', NEW.source_option_id, NEW.created_by);
      END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER h_gap_race BEFORE INSERT ON trip_timeline_events FOR EACH ROW EXECUTE FUNCTION h_gap_race();`)
  {
    const TK = '10000000-0000-0000-0000-0000000097a1', SEC = '97a00000-0000-0000-0000-000000000001', O1 = '97a00000-0000-0000-0000-000000000011', O2 = '97a00000-0000-0000-0000-000000000012', O3 = '97a00000-0000-0000-0000-000000000013'
    await jwt(null)
    await db.query(`insert into trips(id,name,created_by,location) values ($1,'Gaps',$2,'nowhere')`, [TK, U(1)])
    await db.query(`insert into trip_participants(trip_id,user_id,role,active) values ($1,$2,'organizer',true)`, [TK, U(1)])
    await db.query(`insert into planning_sections(id, trip_id, title, section_type) values ($1,$2,'Where','accommodation')`, [SEC, TK])
    for (const [i, o] of [O1, O2, O3].entries()) await db.query(`insert into options(id, section_id, title) values ($1,$2,$3)`, [o, SEC, 'O' + i])
    const race = async () => { await jwt(null); await db.query(`select set_config('rehearsal.race','on',false)`) }
    const events = async o => (await qak(`select id, title from trip_timeline_events where source_option_id=$1`, [o]))
    const mine = '97a00000-0000-0000-0000-0000000000e1'
    const PUT = (opt, id) => call(1, `select put_on_plan($1::uuid, $2::jsonb, $3::uuid) j`, [opt, JSON.stringify({ title: 'mine', event_date: '2027-01-12' }), id])
    await race()
    const lost = await PUT(O1, mine)
    const ev1 = await events(O1)
    eq('gaps: put_on_plan loser gets the existing entry, not an error', [lost.e?.message, lost.r?.j.created, lost.r?.j.replayed, lost.r?.j.id, ev1.length, ev1[0]?.title], [undefined, false, true, ev1[0]?.id, 1, 'first'])
    const won = await PUT(O2, mine)
    eq('gaps: put_on_plan with nobody else still creates', [won.r?.j.created, won.r?.j.id, (await events(O2)).length], [true, mine, 1])
    eq('gaps: ... and the same call again is a replay', (await PUT(O2, mine)).r?.j, { id: mine, created: false, replayed: true })
    await race()
    const dec = await call(1, `select decide_question($1::uuid, $2::uuid, $3::jsonb, null) j`, [SEC, O3, JSON.stringify({ date: '2027-01-12' })])
    const ev3 = await events(O3)
    eq('gaps: decide_question loser decides and points at the existing entry', [dec.e?.message, dec.r?.j.event_id, ev3.length, ev3[0]?.title], [undefined, ev3[0]?.id, 1, 'first'])
    eq('gaps: ... and records that it was reused', (await q1k(`select metadata->>'event_reused' r from activity_feed where trip_id=$1 and verb='poll_closed'`, [TK])).r, 'true')
  }

  // ---- the conditional signal still reaches the person waiting
  {
    const TC = '10000000-0000-0000-0000-0000000097a2'
    await jwt(null)
    await db.query(`insert into trips(id,name,created_by,location) values ($1,'Gaps conditional',$2,'nowhere')`, [TC, U(1)])
    await db.query(`insert into trip_participants(trip_id,user_id,role,active,confirmation_status) values ($1,$2,'organizer',true,'pending'), ($1,$3,'participant',true,'conditional')`, [TC, U(1), U(2)])
    await db.query(`update trip_participants set conditional_type='users', conditional_user_ids=array[$2::uuid] where trip_id=$1 and user_id=$3`, [TC, U(1), U(2)])
    const ver = async () => (await q1k(`select ctid::text c from trip_participants where trip_id=$1 and user_id=$2`, [TC, U(2)])).c
    const v0 = await ver()
    await jwt(null); await db.query(`update trip_participants set confirmation_status='confirmed' where trip_id=$1 and user_id=$2`, [TC, U(1)])
    ok('gaps: a confirmation still touches the row of the person waiting on it', (await ver()) !== v0)
  }
  await db.exec(`DROP TRIGGER h_gap_race ON trip_timeline_events; DROP FUNCTION h_gap_race()`)

  // ---- the purge
  {
    const P = n => `97b00000-0000-0000-0000-${String(n).padStart(12, '0')}`
    const old = `now() - interval '100 days'`
    const mk = async (n, cols = '', vals = '') => { await jwt(null); await db.query(`insert into auth.users(id, email, created_at, updated_at${cols}) values ($1, $2, ${old}, ${old}${vals})`, [P(n), `p${n}@example.invalid`]) }
    const purge = async (args = '') => (await q1k(`select purge_abandoned_signups(${args}) j`)).j
    await db.exec(`delete from auth.users`)   // earlier parts' sign-ins (none are meant to be candidates here)
    await mk(1); await mk(2); await mk(3); await mk(4)                                    // 1, 2: plain abandoned; 3: on a trip; 4: named only inside a list
    await mk(5, ', email_confirmed_at', `, ${old}`); await mk(6, ', last_sign_in_at', `, ${old}`); await mk(7, ', invited_at', `, ${old}`)
    await mk(8, ', confirmation_sent_at', `, now() - interval '2 days'`)                  // asked again recently
    await mk(9); await mk(10); await mk(11); await mk(12, ', raw_app_meta_data', `, '{"provider":"google"}'`)
    await jwt(null)
    await db.query(`insert into auth.users(id, email) values ($1,'new@example.invalid')`, [P(13)])   // signed up today
    await db.query(`insert into trip_participants(trip_id,user_id,role,active) values ('${T}',$1,'participant',false)`, [P(3)])
    await db.query(`insert into expenses(trip_id,paid_by,amount,currency,description,participant_ids) values ('${T}',$1,1,'GBP','x',array[$2::uuid])`, [U(2), P(4)])
    await db.query(`insert into auth.sessions(user_id) values ($1)`, [P(9)])
    await db.query(`insert into activity_feed(trip_id,verb,entity) values ('${T}','x',jsonb_build_object('id',$1::text))`, [P(10)])
    await db.query(`update users set role = role where id=$1`, [P(11)])
    await jwt(10); await db.query(`update users set role='admin' where id=$1`, [P(11)]); await jwt(null)
    const all = async () => (await q1k(`select count(*)::int n from auth.users`)).n
    const n0 = await all()
    const dry = await purge()
    eq('gaps purge: the default is a dry run over 30 days: only the two plain abandoned accounts', [dry.dry_run, dry.older_than_days, dry.found, dry.deleted, dry.accounts.map(a => a.id), dry.kept_because_something_refers_to_them], [true, 30, 2, 0, [P(1), P(2)], 3])
    eq('gaps purge: a dry run deletes nothing', await all(), n0)
    eq('gaps purge: NULL means dry run, never a real one', (await purge('null')).deleted, 0)
    eq('gaps purge: a longer age finds nothing', (await purge('true, 365')).found, 0)
    for (const bad of ['true, 6', 'false, 0', 'false, null']) {
      const x = await call(null, `select purge_abandoned_signups(${bad})`)
      eq(`gaps purge: (${bad}) is refused`, x.e?.hint, 'too_recent')
    }
    await fails('gaps purge: a signed-in person cannot call it', 1, `select purge_abandoned_signups()`, [], { code: '42501' })
    await fails('gaps purge: anon cannot call it', 'anon', `select purge_abandoned_signups()`, [], { code: '42501' })
    const real = await call('svc', `select purge_abandoned_signups(false) j`)
    eq('gaps purge: the service role removes exactly those two', [real.e?.message, real.r?.j.deleted, await all()], [undefined, 2, n0 - 2])
    eq('gaps purge: their profile rows went too, the others stayed', [(await q1k(`select count(*)::int n from users where id in ($1,$2)`, [P(1), P(2)])).n, (await q1k(`select count(*)::int n from users where id in ($1,$2,$3)`, [P(3), P(4), P(10)])).n], [0, 3])
    eq('gaps purge: a second run has nothing to do', (await purge('false')).deleted, 0)
    await jwt(null)
    await db.query(`delete from expenses where description='x' and participant_ids = array[$1::uuid]`, [P(4)])
    await db.query(`delete from trip_participants where user_id=$1`, [P(3)])
  }

  // ---- rollback file puts the three back exactly; the rehearsal then applies the migration itself, passes, and leaves nothing
  await jwt(null); await db.exec(R('rollback.sql'))
  eq('gaps rollback: the three functions are as before and the purge is gone', await fnSig(), before)
  {
    await jwt(null)
    await db.query(`insert into trips(id,name,created_by,location) values ($1,'TEST payment email - delete me',$2,'nowhere') on conflict do nothing`, [TT, U(1)])
    await db.query(`insert into trip_participants(trip_id,user_id,role,active) values ($1,$2,'organizer',true) on conflict do nothing`, [TT, U(10)])
    const snap = async () => JSON.stringify([await fnSig(), await q1k(`select (select count(*) from auth.users) a, (select count(*) from users) u, (select count(*) from trip_timeline_events) e, (select count(*) from planning_sections) s, (select count(*) from trip_participants) p`)])
    const s0 = await snap()
    let msg = ''
    try { await db.exec(R('rehearsal.sql')) } catch (e) { msg = e.message }
    await db.exec('ROLLBACK').catch(() => {})
    ok('gaps rehearsal: PASS', /^REHEARSAL PASS/.test(msg), msg.slice(0, 2000))
    eq('gaps rehearsal: left nothing behind', await snap(), s0)
  }
  // leave the shared database as the live one will be after this release
  await jwt(null); await db.exec(fs.readFileSync(MIGK, 'utf8'))
  {
    const head = f => fs.readFileSync(path.join(ROOT, f), 'utf8').split('\n').slice(0, 14).join('\n')
    eq('gaps: migration, rehearsal and rollback set lock_timeout and statement_timeout', ['supabase/migrations/20261223090000_known_gaps.sql', 'supabase/rehearsal/20261223090000_known_gaps_rehearsal.sql', 'supabase/rehearsal/20261223090000_known_gaps_rollback.sql']
      .filter(f => !/SET LOCAL lock_timeout = '\d+s';/.test(head(f)) || !/SET LOCAL statement_timeout = '\d+s';/.test(head(f))), [])
  }

  // ---- the older file that created decide_question refuses to run over this one (it would put the old body back)
  let again = null
  await jwt(null)
  await db.exec(`DO $$ BEGIN IF to_regprocedure('public.auto_decide_question(uuid)') IS NULL THEN CREATE FUNCTION public.auto_decide_question(p uuid) RETURNS jsonb LANGUAGE sql AS 'select null::jsonb'; REVOKE ALL ON FUNCTION public.auto_decide_question(uuid) FROM PUBLIC, anon, authenticated; END IF; END $$;`)
  try { await db.exec('BEGIN; ' + fs.readFileSync(M + '20261222110000_questions_one_scope_rule.sql', 'utf8') + ' COMMIT;') } catch (e) { again = e.message }
  try { await db.exec('ROLLBACK') } catch {}
  ok('re-running 20261222110000 after known_gaps is refused', !!again && again.includes('has since replaced decide_question'), again)

  // ---- the Health tab's money card: rounding on old rows is a green count; real differences, nobody sharing, and any difference on a new row are red.
  // supabase/checks/money_integrity.sql must put every row in the same class.
  {
    await jwt(null)
    await db.exec('BEGIN')
    try {
      const card = async () => { const x = await call(10, 'select public.admin_health() j'); if (x.e) throw x.e; return x.r.j.checks.find(c => c.key === 'money') }
      const by = o => Object.fromEntries(Object.entries(o).sort())
      const listed = async () => by(Object.fromEntries((await qak(fs.readFileSync(path.join(ROOT, 'supabase/checks/money_integrity.sql'), 'utf8'))).filter(r => r.problem !== 'itemised_without_claims').map(r => [r.expense_id, r.problem])))
      await jwt(null)
      await db.exec(`DELETE FROM expense_item_claims; DELETE FROM expense_line_items; DELETE FROM expense_splits; DELETE FROM expenses;`)
      const trip = (await q1k(`select id from trips limit 1`)).id
      const people = (await qak(`select id from users order by id limit 7`)).map(x => x.id)
      const make = async (amount, shares, created) => {
        const id = (await q1k(`insert into expenses(trip_id, paid_by, amount, currency, description) values ($1,$2,$3,'GBP','health') returning id`, [trip, people[0], amount])).id
        for (const [i, a] of shares.entries()) await q1k(`insert into expense_splits(expense_id, user_id, amount) values ($1,$2,$3)`, [id, people[i], a])
        await q1k(`update expenses set created_at = $2 where id = $1`, [id, created])
        return id
      }
      const OLD = '2026-04-01T00:00:00Z', NEW = '2027-01-01T00:00:00Z'
      const seven = await make(100, [14.29, 14.29, 14.29, 14.29, 14.29, 14.29, 14.29], OLD)   // 3p over between seven people
      await make(10, [5, 5], NEW)
      let c = await card()
      eq('health money: old rounding only is green and counted', [c.status, c.summary], ['green', 'Every expense adds up. 1 older expense is off by rounding only; the ledger shares the remainder out.'])
      eq('... and the check file calls it rounding', await listed(), { [seven]: 'splits_off_by_rounding' })
      const big = await make(10, [4, 5.9], OLD)     // 10p between two people
      c = await card()
      eq('health money: more than a penny a person is red', [c.status, c.summary], ['red', '1 expense where the shares do not add up to the amount.'])
      const fresh = await make(10, [3.33, 3.33, 3.33], NEW)
      const none = await make(10, [], OLD)
      c = await card()
      eq('health money: a new expense out by a penny, and one nobody shares, are red', [c.status, c.summary], ['red', '2 expenses where the shares do not add up to the amount; 1 expense has nobody sharing the cost.'])
      eq('... the check file agrees', await listed(), by({ [seven]: 'splits_off_by_rounding', [big]: 'splits_do_not_add_up', [fresh]: 'splits_do_not_add_up', [none]: 'no_splits_or_lines' }))
    } catch (e) { ok('health money card classes', false, e.message) }
    await jwt(null); await db.exec('ROLLBACK')
  }
}
