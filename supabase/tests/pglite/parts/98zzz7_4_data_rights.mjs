// ======================================================================================================================================
// DATA RIGHTS (20261223120000, package T4): delete an account without changing anyone's money, every step failing and being finished, the preconditions, the old
// token, charging, the admin's test accounts, hard and soft deletes of the sign-in account, names in frozen snapshots, and the chosen time zone. Runs on the shared database after the second release and BEFORE the combined-state
// part, so that part also checks this migration's grants.
// ======================================================================================================================================
{
  const MIGD = M + '20261223120000_data_rights.sql'
  const ROLLD = path.join(ROOT, 'supabase/rehearsal/20261223120000_data_rights_rollback.sql')
  const REHD = path.join(ROOT, 'supabase/rehearsal/20261223120000_data_rights_rehearsal.sql')
  const P = n => U(700 + n)
  const TR = n => `10000000-0000-0000-0000-0000000a${String(n).padStart(4, '0')}`
  const own = async (sql, params) => { await jwt(null); return (await db.query(sql, params)).rows }
  const own1 = async (sql, params) => (await own(sql, params))[0]
  const ownx = async sql => { await jwt(null); return db.exec(sql) }

  // ---- the stub shape the migration meets (live has all of these)
  await ownx(`
    CREATE TABLE IF NOT EXISTS auth.users (id uuid primary key, email text, raw_user_meta_data jsonb);
    ALTER TABLE users ADD COLUMN IF NOT EXISTS email text, ADD COLUMN IF NOT EXISTS last_name text, ADD COLUMN IF NOT EXISTS avatar_url text, ADD COLUMN IF NOT EXISTS avatar_data jsonb,
      ADD COLUMN IF NOT EXISTS payment_details jsonb, ADD COLUMN IF NOT EXISTS email_notifications_enabled boolean NOT NULL DEFAULT true, ADD COLUMN IF NOT EXISTS time_zone text;
    ALTER TABLE trips ADD COLUMN IF NOT EXISTS status text DEFAULT 'gathering_interest';
    ALTER TABLE trip_participants ADD COLUMN IF NOT EXISTS reminders_muted boolean NOT NULL DEFAULT false;
    ALTER TABLE expenses ADD COLUMN IF NOT EXISTS claims_sent_at timestamptz, ADD COLUMN IF NOT EXISTS claims_closed_at timestamptz;
    ALTER TABLE invitations ADD COLUMN IF NOT EXISTS created_by uuid, ADD COLUMN IF NOT EXISTS expires_at timestamptz, ADD COLUMN IF NOT EXISTS status text DEFAULT 'active',
      ADD COLUMN IF NOT EXISTS revoked_at timestamptz, ADD COLUMN IF NOT EXISTS revoked_by uuid;
    CREATE TABLE IF NOT EXISTS trip_actions (id uuid primary key default gen_random_uuid(), trip_id uuid not null, completed_at timestamptz, completed_by uuid, assigned_to uuid);
    ALTER TABLE trip_actions ADD COLUMN IF NOT EXISTS who_mode text;
    CREATE TABLE IF NOT EXISTS trip_checklists (id uuid primary key default gen_random_uuid(), trip_id uuid not null, assigned_to uuid, done boolean not null default false);
    CREATE TABLE IF NOT EXISTS trip_action_reminders (action_id uuid, user_id uuid);
    CREATE TABLE IF NOT EXISTS announcement_dismissals (announcement_id uuid, user_id uuid);
    CREATE TABLE IF NOT EXISTS admin_audit_log (id uuid primary key default gen_random_uuid(), admin_id uuid, action text, target_user_id uuid, detail jsonb);
    CREATE TABLE IF NOT EXISTS ai_proposals (id uuid primary key default gen_random_uuid(), trip_id uuid, created_by uuid not null, status text default 'pending');
    ALTER TABLE ai_proposals ADD COLUMN IF NOT EXISTS source_text text;
    CREATE TABLE IF NOT EXISTS bookings (id uuid primary key default gen_random_uuid(), trip_id uuid not null);
    ALTER TABLE bookings ADD COLUMN IF NOT EXISTS document_url text;
    CREATE TABLE IF NOT EXISTS client_errors (id uuid primary key default gen_random_uuid(), user_id uuid, message text);
    ALTER TABLE users DROP CONSTRAINT IF EXISTS users_id_fkey;
    -- the known-gaps part played the live cascade (users_id_fkey) with a trigger; here the real foreign key is made instead (below), so the stand-in goes
    DROP TRIGGER IF EXISTS known_gaps_user_gone ON auth.users;
    ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
    CREATE SCHEMA IF NOT EXISTS storage;
    CREATE TABLE IF NOT EXISTS storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text);
    ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS "stub upload" ON storage.objects;
    CREATE POLICY "stub upload" ON storage.objects FOR INSERT TO authenticated WITH CHECK (true);
    GRANT USAGE ON SCHEMA storage TO authenticated; GRANT SELECT, INSERT, UPDATE ON storage.objects TO authenticated;
    CREATE TABLE IF NOT EXISTS calendar_feed_links (id uuid primary key default gen_random_uuid(), user_id uuid not null, token_hash text);
    CREATE TABLE IF NOT EXISTS payment_handles (user_id uuid primary key, handles jsonb);
    ALTER TABLE settlement_carryovers ADD COLUMN IF NOT EXISTS source_trip_id uuid, ADD COLUMN IF NOT EXISTS created_by uuid, ADD COLUMN IF NOT EXISTS currency text;
  `)

  await ownx(`ALTER TABLE auth.users DISABLE TRIGGER on_auth_user_created`)   // the profile rows are made by hand here
  const PEOPLE = [1, 2, 3, 4, 5, 6, 7, 8]
  const addPerson = async (id, name, role = 'member') => {
    await own(`insert into auth.users(id, email) values ($1, $2) on conflict (id) do nothing`, [id, id + '@example.invalid'])
    await own(`insert into users(id, role, full_name, first_name, last_name, email, avatar_url, payment_details, time_zone) values ($1,$2,$3,$4,'Test',$5,'http://x/a.jpg','{"revolut":"@x"}','Europe/London') on conflict (id) do nothing`,
      [id, role, name + ' Test', name, id + '@example.invalid'])
  }
  for (const n of PEOPLE) await addPerson(P(n), 'Del' + n)
  await own(`update users set full_name='Org Admin', first_name='Org' where id=$1`, [U(10)])
  await own(`insert into auth.users(id) values ($1) on conflict do nothing`, [U(10)])
  const mkTrip = async (n, { end = '2999-01-10', status = 'gathering_interest', base = 'GBP' } = {}) => {
    await own(`insert into trips(id, name, created_by, base_currency, location, start_date, end_date, status) values ($1,$2,$3,$4,'nowhere','2000-01-01',$5,$6)`, [TR(n), 'Data ' + n, U(11), base, end, status])
    return TR(n)
  }
  const join = (t, u, role = 'participant') => own(`insert into trip_participants(trip_id, user_id, role, active, confirmation_status) values ($1,$2,$3,true,'pending')`, [t, u, role])
  const expense = async (t, payer, amount, shares) => {
    const id = (await own1(`insert into expenses(trip_id, paid_by, amount, currency, description) values ($1,$2,$3,'GBP','x') returning id`, [t, payer, amount])).id
    for (const [u, a] of shares) await own(`insert into expense_splits(expense_id, user_id, amount) values ($1,$2,$3)`, [id, u, a])
    return id
  }

  // ---- as LIVE has it: users.id -> auth.users(id) ON DELETE CASCADE, the insert policy, and the e-mail sync trigger (made by the test, never by the migration).
  // Both are taken away again at the end of this part: the later parts make profiles without sign-in rows.
  await ownx(`
    INSERT INTO auth.users(id, email) SELECT u.id, u.id::text || '@example.invalid' FROM users u WHERE NOT EXISTS (SELECT 1 FROM auth.users a WHERE a.id = u.id) ON CONFLICT DO NOTHING;
    ALTER TABLE users DROP CONSTRAINT IF EXISTS users_id_fkey;
    ALTER TABLE users ADD CONSTRAINT users_id_fkey FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE;
    DROP POLICY IF EXISTS "Users can insert own profile" ON users;
    CREATE POLICY "Users can insert own profile" ON users FOR INSERT WITH CHECK (auth.uid() = id);
  `)
  await ownx(fs.readFileSync(M + '20260726051224_sync_user_email_on_change.sql', 'utf8'))
  const fkDef = async () => (await own1(`select pg_get_constraintdef(oid) d, convalidated v from pg_constraint where conname='users_id_fkey' and conrelid='public.users'::regclass`))
  const authObjects = async () => JSON.stringify(await own(`select tgname, pg_get_triggerdef(oid) d from pg_trigger where tgrelid='auth.users'::regclass and not tgisinternal order by 1`))
  const keyBefore = await fkDef(), authBefore = await authObjects()

  // ---- the guard CI keeps: the migration and its rollback contain nothing that names the sign-in schema except auth.uid() / auth.role()
  for (const [label, file] of [['migration', MIGD], ['rollback', ROLLD]]) {
    const code = fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/--[^\n]*/g, '')
    const hits = [...code.matchAll(/\bauth\b\s*"?\s*\.?[^\n]{0,40}/gi)].map(m => m[0]).filter(m => !/^auth\.(uid|role)\(\)/.test(m))
    eq(`data rights ${label}: no statement touches the auth schema`, hits, [])
  }

  // ---- apply twice
  for (const k of [1, 2]) { let m = null; try { await jwt(null); await db.exec(fs.readFileSync(MIGD, 'utf8')) } catch (e) { m = e.message }; ok(`data rights apply #${k}`, m === null, m?.slice(0, 600)) }

  eq('the sign-in key is exactly as before', await fkDef(), keyBefore)
  eq('nothing was added to or removed from the sign-in table', await authObjects(), authBefore)
  eq('every public table refuses a deleted account', await own(`select c.relname from pg_class c where c.relnamespace='public'::regnamespace and c.relkind in ('r','p') and not exists (select 1 from pg_trigger g where g.tgrelid=c.oid and g.tgname='aa_refuse_deleted_account')`), [])

  const check = async u => (await call(u, `select account_deletion_check() j`)).r?.j
  const begin = async (target, actor = target) => (await call('svc', `select begin_account_deletion($1,$2) j`, [target, actor])).r?.j
  const note = async (u, step, good) => call('svc', `select note_account_deletion($1,$2,$3)`, [u, step, good])
  const rec = async u => own1(`select requested_by, attempts, data_removed_at is not null data, files_removed_at is not null files, finished_at is not null done, failed_step from account_deletions where user_id=$1`, [u])
  const softDelete = async u => own(`update auth.users set email = 'hash-' || id::text, deleted_at = now() where id=$1`, [u])
  const del = async (target, actor = target) => (await call('svc', `select delete_account($1,$2) j`, [target, actor])).r?.j
  const kinds = j => (j?.blockers ?? []).map(b => b.kind).sort()

  // ---- grants
  {
    const priv = f => own1(`select has_function_privilege('anon',$1,'EXECUTE') a, has_function_privilege('authenticated',$1,'EXECUTE') u, has_function_privilege('service_role',$1,'EXECUTE') s`, ['public.' + f])
    eq('delete_account: service role only', await priv('delete_account(uuid,uuid)'), { a: false, u: false, s: true })
    eq('begin and note: service role only', [await priv('begin_account_deletion(uuid,uuid)'), await priv('note_account_deletion(uuid,text,boolean)')], [{ a: false, u: false, s: true }, { a: false, u: false, s: true }])
    eq('attaching the guards is for the owner only', await priv('attach_deleted_account_guards()'), { a: false, u: false, s: false })
    eq('account_deletion_check: signed in', await priv('account_deletion_check()'), { a: false, u: true, s: true })
    eq('the blockers helper is not callable through the API', (await priv('_account_blockers(uuid)')).u, false)
    ok('a signed-in person cannot call delete_account', !!(await call(701, `select delete_account($1,$2)`, [P(1), P(1)])).e)
  }

  // ---- preconditions
  const A = await mkTrip(1)
  await join(A, P(1), 'organizer'); await join(A, P(2)); await join(A, P(3))
  const ex1 = await expense(A, P(2), 30, [[P(1), 10], [P(2), 10], [P(3), 10]])
  eq('blocked: last organiser and owes money', kinds(await check(701)), ['balance', 'last_organiser'])
  eq('... with the amount they owe, in minor units', (await check(701)).blockers.find(b => b.kind === 'balance').amount_minor, -1000)
  eq('blocked: is owed money', kinds(await check(702)), ['balance'])
  {
    const r = await del(P(1))
    eq('delete_account refuses and changes nothing', [r.ok, (await own1(`select deleted_at d from users where id=$1`, [P(1)])).d], [false, null])
  }
  {
    eq('a site admin with another admin left must give up the role first, or is the only one', ['admin_role', 'only_admin'].includes(kinds(await check(10))[0]), true)
    const others = (await own(`select id::text i from users where role='admin' and id<>$1`, [U(10)])).map(x => x.i)
    await own(`update users set deleted_at=now() where id = any($1)`, [others])
    ok('the only site admin cannot be deleted', kinds(await check(10)).includes('only_admin'))
    await own(`update users set deleted_at=null where id = any($1)`, [others])
  }
  // hand over and settle
  ok('the organiser hands over', !(await call(701, `update trip_participants set role='organizer' where trip_id=$1 and user_id=$2`, [A, P(2)])).e)
  await own(`insert into settlements(trip_id, from_user_id, to_user_id, amount, settled_at, created_by, status, currency) values ($1,$2,$3,10,now(),$2,'confirmed','GBP')`, [A, P(1), P(2)])
  eq('after handing over and settling, nothing blocks', kinds(await check(701)), [])
  // an open receipt split waiting for their answer
  await own(`update expenses set participant_ids=$2, claims_sent_at=now() where id=$1`, [ex1, [P(1), P(3)]])
  eq('an open receipt split blocks', kinds(await check(701)), ['open_receipt'])
  await own(`update expenses set claims_closed_at=now() where id=$1`, [ex1])

  // ---- things that are theirs, open and decided
  const sec = async status => (await own1(`insert into planning_sections(trip_id, section_type, title, status) values ($1,'activities','q',$2) returning id`, [A, status])).id
  const opt = async s => (await own1(`insert into options(section_id, title) values ($1,'o') returning id`, [s])).id
  const sOpen = await sec('in_progress'), sDone = await sec('completed')
  const oOpen = await opt(sOpen), oDone = await opt(sDone)
  await ownx(`ALTER TABLE option_votes DISABLE TRIGGER USER; ALTER TABLE selections DISABLE TRIGGER USER`)
  for (const o of [oOpen, oDone]) { await own(`insert into option_votes(option_id, user_id) values ($1,$2),($1,$3)`, [o, P(1), P(2)]); await own(`insert into selections(option_id, user_id) values ($1,$2),($1,$3)`, [o, P(1), P(2)]) }
  await ownx(`ALTER TABLE option_votes ENABLE TRIGGER USER; ALTER TABLE selections ENABLE TRIGGER USER`)
  await own(`insert into trip_actions(trip_id, assigned_to) values ($1,$2)`, [A, P(1)])
  await own(`insert into trip_checklists(trip_id, assigned_to) values ($1,$2)`, [A, P(1)])
  await own(`insert into trip_timeline_events(trip_id, event_date, title, participant_ids, created_by) values ($1,'2999-01-01','own flight',$2,$4),($1,'2999-01-01','shared taxi',$3,$4)`, [A, [P(1)], [P(1), P(2)], P(2)])
  await own(`insert into trip_chat_messages(trip_id, user_id, role, content, thread_user_id) values ($1,$2,'user','mine',$2),($1,null,'assistant','to me',$2),($1,$3,'user','theirs',$3)`, [A, P(1), P(2)])
  await own(`insert into invitations(code, created_by, trip_id) values ('DATA-1',$1,$2)`, [P(1), A])
  await own(`insert into activity_feed(trip_id, actor, verb, entity, metadata) values ($1,$2,'settlement_recorded_on_behalf', jsonb_build_object('type','settlement','id','x','label','Del1 Test → Del2 Test'), jsonb_build_object('payer_id',$3::text,'payer_name','Del1 Test','receiver_name','Del2 Test'))`, [A, P(2), P(1)])
  await own(`update trips set settlement_snapshot = jsonb_build_object('transactions', jsonb_build_array(jsonb_build_object('from',$2::text,'to',$3::text,'fromName','Del1 Test','toName','Del2 Test','amount',1)), 'balances', jsonb_build_array(jsonb_build_object('userId',$2::text,'name','Del1 Test','netBalance',0)), 'created_at','2026-01-01') where id=$1`, [A, P(1), P(2)])

  // a renamed person is renamed in the snapshot
  await own(`update users set full_name='Renamed Person' where id=$1`, [P(2)])
  eq('rename reaches the frozen snapshot', (await own1(`select settlement_snapshot->'transactions'->0->>'toName' n from trips where id=$1`, [A])).n, 'Renamed Person')

  await own(`insert into calendar_feed_links(user_id) values ($1),($2)`, [P(1), P(2)]).catch(async () => {
    await own(`insert into calendar_feed_links(user_id, token_hash) values ($1,'t4a'),($2,'t4b')`, [P(1), P(2)])
  })
  await own(`insert into payment_handles(user_id, handles) values ($1,'{}') on conflict do nothing`, [P(1)])
  const ledger = async t => own(`select user_id::text u, net_minor::text n from trip_ledger_minor($1) where net_minor <> 0 order by 1`, [t])
  const money = async () => JSON.stringify([await own(`select * from expenses where trip_id=$1 order by id`, [A]), await own(`select * from expense_splits order by id`), await own(`select * from settlements where trip_id=$1 order by id`, [A])])
  const before = [await ledger(A), await money()]

  // ---- a failure at every step, then finishing
  {
    eq('a refused start records nothing', [(await begin(P(2))).ok, await rec(P(2))], [false, undefined])
    eq('step 1: recorded before anything is removed', [(await begin(P(1))).ok, await rec(P(1))], [true, { requested_by: 'self', attempts: 1, data: false, files: false, done: false, failed_step: null }])
    eq('... and the person is told it is under way', [(await check(701)).in_progress, (await check(701)).deleted], [true, false])
    // the database step breaks half way: everything it did is rolled back, the record stays
    await ownx(`CREATE FUNCTION public.t_boom() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'boom'; END $$;
      CREATE TRIGGER t_boom BEFORE UPDATE OF full_name ON users FOR EACH ROW WHEN (NEW.full_name = 'Deleted member') EXECUTE FUNCTION public.t_boom()`)
    const snapAll = async () => JSON.stringify([await own(`select * from trip_participants where user_id=$1 order by trip_id`, [P(1)]), await own(`select * from trip_chat_messages where trip_id=$1 order by content`, [A]), await own(`select * from trip_actions where trip_id=$1`, [A])])
    const untouched = await snapAll()
    ok('step 2 breaks', !!(await call('svc', `select delete_account($1,$1)`, [P(1)])).e)
    eq('... and removed nothing at all', await snapAll(), untouched)
    await note(P(1), 'data', false)
    eq('... and shows where it stopped', (await rec(P(1))).failed_step, 'data')
    await ownx(`DROP TRIGGER t_boom ON users; DROP FUNCTION public.t_boom()`)
    eq('trying again counts the attempt', [(await begin(P(1))).ok, (await rec(P(1))).attempts, (await rec(P(1))).failed_step], [true, 2, null])
  }

  {
    const r = await del(P(1))
    eq('delete: ok', [r.ok, r.already], [true, false])
    eq('no balance moved', await ledger(A), before[0])
    eq('no money row changed', await money(), before[1])
    const u = await own1(`select full_name, first_name, last_name, email, avatar_url, payment_details, email_notifications_enabled e, time_zone, deleted_at is not null d from users where id=$1`, [P(1)])
    eq('the row is anonymous', u, { full_name: 'Deleted member', first_name: 'Deleted member', last_name: null, email: `deleted-${P(1)}@deleted.invalid`, avatar_url: null, payment_details: null, e: false, time_zone: null, d: true })
    const votes = async o => (await own(`select user_id::text u from option_votes where option_id=$1 union all select user_id::text from selections where option_id=$1`, [o])).map(x => x.u).filter(x => x === P(1)).length
    eq('votes and answers on the OPEN question are gone, the decided one keeps them', [await votes(oOpen), await votes(oDone)], [0, 2])
    eq('to-dos released to anyone', await own1(`select assigned_to a, who_mode w, (select assigned_to from trip_checklists where trip_id=$1) c from trip_actions where trip_id=$1`, [A]), { a: null, w: 'anyone', c: null })
    eq('own solo travel removed, shared keeps the others', (await own(`select title, participant_ids p from trip_timeline_events where trip_id=$1`, [A])), [{ title: 'shared taxi', p: [P(2)] }])
    eq('their chat thread is gone, others stay', (await own(`select content from trip_chat_messages where trip_id=$1`, [A])).map(x => x.content), ['theirs'])
    eq('their invite link is off', await own1(`select status::text s, revoked_at is not null r from invitations where code='DATA-1'`), { s: 'expired', r: true })
    eq('calendar links and payment details are gone, other people keep theirs', await own(`select (select count(*)::int from calendar_feed_links where user_id=$1) c, (select count(*)::int from calendar_feed_links where user_id=$2) o, (select count(*)::int from payment_handles where user_id=$1) h`, [P(1), P(2)]), [{ c: 0, o: 1, h: 0 }])
    eq('off the unfinished trip', (await own1(`select active a from trip_participants where trip_id=$1 and user_id=$2`, [A, P(1)])).a, false)
    const act = await own1(`select entity->>'label' l, metadata->>'payer_name' p, metadata->>'receiver_name' r from activity_feed where trip_id=$1 and verb='settlement_recorded_on_behalf'`, [A])
    eq('name scrubbed from the payment activity line', [act.l.startsWith('Deleted member'), act.p], [true, 'Deleted member'])
    eq('... and from the snapshot', (await own1(`select settlement_snapshot->'balances'->0->>'name' n, settlement_snapshot->'transactions'->0->>'fromName' f from trips where id=$1`, [A])), { n: 'Deleted member', f: 'Deleted member' })
    eq('one record, with the data step done', (await rec(P(1))), { requested_by: 'self', attempts: 2, data: true, files: false, done: false, failed_step: null })
    // the files step fails, then the sign-in step fails; each is visible and each is finished by going round again
    for (const step of ['files', 'sign_in']) {
      await note(P(1), step, false)
      eq(`failed at ${step}: visible`, [(await rec(P(1))).failed_step, (await rec(P(1))).done, (await check(701)).in_progress], [step, false, true])
      eq(`... a new attempt after ${step} is accepted`, (await begin(P(1))).ok, true)
      const again = await del(P(1))
      eq('... the database step says already', [again.ok, again.already], [true, true])
    }
    eq('the check says deleted (finish closing the sign-in)', (await check(701)).deleted, true)
    ok('the site admin may finish it, test account or not', (await begin(P(1), U(10))).ok && (await del(P(1), U(10))).already === true)
    await note(P(1), 'files', true)
    await softDelete(P(1))
    eq('the soft delete does not copy the scrambled address onto the profile', (await own1(`select email e from users where id=$1`, [P(1)])).e, `deleted-${P(1)}@deleted.invalid`)
    await note(P(1), 'sign_in', true)
    eq('finished', await rec(P(1)), { requested_by: 'self', attempts: 5, data: true, files: true, done: true, failed_step: null })
    eq('... and nothing is under way', (await check(701)).in_progress, false)
    eq('the admin can read the records, another person cannot', [(await call(10, `select count(*)::int n from account_deletions`)).r.n > 0, (await call(702, `select count(*)::int n from account_deletions`)).r.n], [true, 0])
    eq('the money history never moved', [await ledger(A), await money()], before)
  }

  // ---- a deleted account is out of the way
  {
    await fails('a deleted account cannot be added back', null, `update trip_participants set active=true where trip_id=$1 and user_id=$2`, [A, P(1)], { hint: 'account_deleted' })
    await ownx(`CREATE POLICY "t4 users own update" ON users FOR UPDATE USING (auth.uid() = id)`).catch(() => {})
    await fails('its old session cannot edit the profile', 701, `update users set full_name='Back' where id=$1 returning id`, [P(1)], { hint: 'account_deleted' })
    await fails('nobody can set deleted_at themselves', 703, `update users set deleted_at=now() where id=$1 returning id`, [P(3)], { hint: 'forbidden' })
    await call(703, `update users set is_test=true where id=$1`, [P(3)])
    eq('nobody can flag themselves a test account', (await own1(`select is_test t from users where id=$1`, [P(3)])).t, false)
    const list = (await call(10, `select id::text i from list_addable_people($1)`, [A]))
    ok('list_addable_people leaves deleted accounts out', !list.e && list.r?.i !== P(1), list.e?.message)
  }

  // ---- a token issued before the deletion cannot write anything
  {
    for (const [label, sql, params] of [
      ['edit an expense', `update expenses set description='x' where id=$1`, [ex1]],
      ['make a trip', `insert into trips(name, location, created_by) values ('x','x',$1)`, [P(1)]],
      ['comment', `insert into comments(user_id) values ($1)`, [P(1)]],
      ['make a calendar link', `select calendar_link_create(null)`, []],
    ]) {
      const r = await call(701, sql, params)
      // (a row-security refusal or "no rows" is fine too; what must not happen is a write)
      ok(`old token: ${label} is refused`, !!r.e, r.r)
    }
    await ownx(`CREATE OR REPLACE FUNCTION public.test_definer_write() RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path=public AS $$ insert into rate_limits(user_id, feature, tokens) values (auth.uid(), 'probe', 1) $$; GRANT EXECUTE ON FUNCTION public.test_definer_write() TO authenticated`)
    await fails('... including through a definer function', 701, `select test_definer_write()`, [], { hint: 'account_deleted' })
    await ownx(`DROP FUNCTION public.test_definer_write()`)
    ok('storage upload refused for the old token', !!(await call(701, `insert into storage.objects(bucket_id, name) values ('receipts', 'x')`)).e)
    ok('... and allowed for a live one', !(await call(702, `insert into storage.objects(bucket_id, name) values ('receipts', 'y')`)).e)
    eq('is_active_user', [(await call(701, 'select is_active_user() a')).r.a, (await call(702, 'select is_active_user() a')).r.a], [false, true])
  }

  // ---- nobody can create a profile row from the app (DB review S2)
  {
    eq('no INSERT policy is left on users', (await own(`select policyname from pg_policies where schemaname='public' and tablename='users' and cmd in ('INSERT','ALL')`)), [])
    await ownx(`ALTER TABLE auth.users DISABLE TRIGGER on_auth_user_created`)
    await own(`insert into auth.users(id, email) values ($1,'noprofile@example.invalid')`, [U(799)])
    const rls = (await own1(`select relrowsecurity r from pg_class where oid='public.users'::regclass`)).r
    await ownx(`ALTER TABLE users ENABLE ROW LEVEL SECURITY; GRANT INSERT ON users TO authenticated`)
    await fails('a signed-in person without a profile cannot make an admin one', 799, `insert into users(id, email, role, full_name) values ($1,'x@example.invalid','admin','x')`, [U(799)], { code: '42501' })
    if (!rls) await ownx(`ALTER TABLE users DISABLE ROW LEVEL SECURITY`)
    await own(`delete from auth.users where id=$1`, [U(799)])
  }

  // ---- a deleted account cannot be charged; what it already had stays
  {
    const G = await mkTrip(5, { end: '2001-01-05' })
    for (const n of [2, 3, 8]) await join(G, P(n), n === 2 ? 'organizer' : 'participant')
    const e1 = await expense(G, P(2), 30, [[P(2), 10], [P(3), 10], [P(8), 10]])
    await own(`insert into settlements(trip_id, from_user_id, to_user_id, amount, settled_at, created_by, status, currency) values ($1,$2,$3,10,now(),$2,'confirmed','GBP')`, [G, P(8), P(2)])
    eq('setup: the person to be deleted is square', (await del(P(8))).ok, true)
    const refused = { hint: 'account_deleted' }
    await fails('a new expense with them in the split', null, `with e as (insert into expenses(trip_id,paid_by,amount,currency,description) values ($1,$2,20,'GBP','new') returning id) insert into expense_splits(expense_id,user_id,amount) select id,$3,10 from e`, [G, P(2), P(8)], refused)
    await fails('a new expense they paid', null, `insert into expenses(trip_id,paid_by,amount,currency,description) values ($1,$2,20,'GBP','new')`, [G, P(8)], refused)
    await fails('a new receipt with them on it', null, `insert into expenses(trip_id,paid_by,amount,currency,description,participant_ids) values ($1,$2,20,'GBP','new',$3)`, [G, P(2), [P(2), P(8)]], refused)
    await fails('their share raised', null, `update expense_splits set amount=15 where expense_id=$1 and user_id=$2`, [e1, P(8)], refused)
    await fails('... by an upsert too', null, `insert into expense_splits(expense_id,user_id,amount) values ($1,$2,15) on conflict (expense_id,user_id) do update set amount=excluded.amount`, [e1, P(8)], refused)
    ok('the same share saved again is accepted', !(await call(null, `insert into expense_splits(expense_id,user_id,amount) values ($1,$2,10) on conflict (expense_id,user_id) do update set amount=excluded.amount`, [e1, P(8)])).e)
    await fails('a payment to them that is not owed', null, `insert into settlements(trip_id,from_user_id,to_user_id,amount,settled_at,created_by,status,currency) values ($1,$2,$3,5,now(),$2,'confirmed','GBP')`, [G, P(2), P(8)], refused)
    await fails('a balance carried in their name', null, `insert into settlement_carryovers(trip_id,source_trip_id,from_user_id,to_user_id,amount,currency,created_by) values ($1,$2,$3,$4,5,'GBP',$4)`, [G, A, P(8), P(2)], refused)
    const had = JSON.stringify(await own(`select user_id, amount from expense_splits where expense_id=$1 order by 1`, [e1]))
    ok('delete the old expense', !(await call(702, `select delete_expense($1)`, [e1])).e || !(await call(null, `delete from expenses where id=$1`, [e1])).e)
    const restored = await call(702, `select restore_expense($1) j`, [e1])
    ok('... and Undo puts it back, deleted member and all', !restored.e, restored.e?.message)
    eq('... exactly', JSON.stringify(await own(`select user_id, amount from expense_splits where expense_id=$1 order by 1`, [e1])), had)
    ok('a deleted person takes no new share of a receipt', !(await own1(`select $2::uuid = any(_receipt_tagged(id)) t from (insert into expenses(trip_id,paid_by,amount,currency,description,ai_parsed) values ($1,$3,9,'GBP','r',true) returning id) x`, [G, P(8), P(2)]).catch(async () => {
      const id = (await own1(`insert into expenses(trip_id,paid_by,amount,currency,description,ai_parsed) values ($1,$2,9,'GBP','r',true) returning id`, [G, P(2)])).id
      return own1(`select $2::uuid = any(_receipt_tagged($1)) t`, [id, P(8)])
    })).t)
  }

  // ---- hard deletes of the sign-in account (the dashboard): refused where records would go, allowed where nothing would
  {
    await fails('anonymised: refused', null, `delete from auth.users where id=$1`, [P(1)], { msg: 'money records' })
    const moneyNow = await money()
    await fails('never anonymised with money history: refused', null, `delete from auth.users where id=$1`, [P(2)], { msg: 'money records' })
    eq('... and nothing was lost', [(await own(`select 1 from users where id in ($1,$2)`, [P(1), P(2)])).length, await money()], [2, moneyNow])
    await addPerson(P(9), 'Empty')
    await own(`delete from auth.users where id=$1`, [P(9)])
    eq('never anonymised and nothing on it: removed by the cascade, as before', (await own(`select 1 from users where id=$1`, [P(9)])).length, 0)
  }

  // ---- receipts that can no longer be answered do not block for good (functions review S4)
  {
    for (const n of [20, 21]) await addPerson(P(n), 'R' + n)
    const R = await mkTrip(6)
    await join(R, P(2), 'organizer'); await join(R, P(20))
    const rid = (await own1(`insert into expenses(trip_id,paid_by,amount,currency,description,ai_parsed,participant_ids,claims_sent_at) values ($1,$2,12,'GBP','r',true,$3,now()) returning id`, [R, P(2), [P(2), P(20)]])).id
    eq('an answerable receipt blocks', kinds(await check(720)), ['open_receipt'])
    await own(`update expenses set claim_deadline = now() - interval '1 day' where id=$1`, [rid])
    eq('past its deadline it does not', kinds(await check(720)), [])
    await own(`update expenses set claim_deadline = null where id=$1`, [rid])
    await ownx(`ALTER TABLE trips DISABLE TRIGGER USER`)
    await own(`update trips set settlement_snapshot='{}'::jsonb where id=$1`, [R])
    eq('on a frozen trip it does not', kinds(await check(720)), [])
    await own(`update trips set settlement_snapshot=null, archived_at=now() where id=$1`, [R])
    await ownx(`ALTER TABLE trips ENABLE TRIGGER USER`)
    eq('on an archived trip it does not', kinds(await check(720)), [])
    const r = await del(P(20))
    eq('... and deletion goes through on the archived trip (the escape hatch), taking them off it', [r.ok, (await own1(`select active a from trip_participants where trip_id=$1 and user_id=$2`, [R, P(20)])).a], [true, false])
    eq('the trip is still archived and the receipt unchanged', await own1(`select (select archived_at is not null from trips where id=$1) a, (select claims_closed_at is null from expenses where id=$2) open`, [R, rid]), { a: true, open: true })
    eq('their share of the leftovers goes to the people still here', (await own1(`select $2::uuid = any(_receipt_tagged($1)) t`, [rid, P(20)])).t, false)
    // money on its way blocks until it is confirmed
    const Q = await mkTrip(7, { end: '2001-01-05' })
    await join(Q, P(2), 'organizer'); await join(Q, P(21))
    await expense(Q, P(2), 10, [[P(21), 10]])
    await own(`insert into settlements(trip_id,from_user_id,to_user_id,amount,settled_at,created_by,status,currency) values ($1,$2,$3,10,now(),$2,'marked_paid','GBP')`, [Q, P(21), P(2)])
    ok('a payment waiting to be confirmed blocks', kinds(await check(721)).includes('open_payment'), kinds(await check(721)))
  }

  // ---- DEPENDS ON THE FIX FOR DB REVIEW S1, which lives in 20261223110000_trip_lifecycle.sql (another package).
  // Live has CHECK (conditional_date >= CURRENT_DATE - 1) on trip_participants, so a member whose conditional date has passed cannot be updated, and deletion's
  // "leave" step fails with a raw 23514. Strict as soon as the lifecycle migration deals with that column; until then it reports PENDING and asserts the known fault.
  {
    await addPerson(P(22), 'Cond')
    const S = await mkTrip(8)
    await join(S, P(2), 'organizer'); await join(S, P(22))
    await ownx(`ALTER TABLE trip_participants DROP CONSTRAINT IF EXISTS conditional_date_future`)
    await own(`update trip_participants set conditional_type='date', conditional_date = current_date - 30 where trip_id=$1 and user_id=$2`, [S, P(22)])
    await ownx(`ALTER TABLE trip_participants ADD CONSTRAINT conditional_date_future CHECK (conditional_date >= CURRENT_DATE - 1) NOT VALID`)
    const LIFE = M + '20261223110000_trip_lifecycle.sql'
    const fixed = /conditional_date/.test(fs.readFileSync(LIFE, 'utf8'))
    if (fixed) { await jwt(null); await db.exec(fs.readFileSync(LIFE, 'utf8')) }
    const r = await call('svc', `select delete_account($1,$1) j`, [P(22)])
    if (fixed) eq('[needs S1 fix] a member with a past conditional date can delete their account', r.r?.j?.ok ?? r.e?.message, true)
    else {
      console.log('PENDING [needs S1 fix in 20261223110000] a member with a past conditional date cannot delete their account yet')
      ok('[S1 not merged] it fails on exactly that constraint, nothing else', !!r.e && r.e.message.includes('conditional_date_future'), r.e?.message ?? r.r)
    }
    await ownx(`ALTER TABLE trip_participants DROP CONSTRAINT IF EXISTS conditional_date_future`)
  }

  // ---- test accounts (site admin)
  {
    const B = await mkTrip(2)
    await join(B, U(10), 'organizer'); await join(B, P(4)); await join(B, P(5))
    await own(`update users set is_test=true where id=$1`, [P(4)])
    await expense(B, P(4), 20, [[P(4), 10], [P(5), 10]])
    eq('not a test account: the admin cannot remove it', kinds(await del(P(5), U(10))), ['not_test_account'])
    eq('a test account on a trip with a real person keeps the money rule', kinds(await del(P(4), U(10))), ['balance'])
    ok('a non-admin cannot remove another account', !!(await call('svc', `select delete_account($1,$2)`, [P(4), P(3)])).e)
    await own(`update users set is_test=true where id=$1`, [P(5)])
    const l = await ledger(B)
    const r = await del(P(4), U(10))
    eq('all test people and the admin: removed with the balance left as it was', [r.ok, await ledger(B)], [true, l])
    eq('audit says admin', (await own1(`select requested_by r from account_deletions where user_id=$1`, [P(4)])).r, 'admin')
  }

  // ---- finished trips keep the place
  {
    const C = await mkTrip(3, { end: '2001-01-05' })
    await join(C, P(6), 'organizer'); await join(C, P(7))
    eq('last organiser of a FINISHED trip is free to go', kinds(await check(706)), [])
    await del(P(6))
    eq('... and stays on its list under the new name', (await own1(`select active a from trip_participants where trip_id=$1 and user_id=$2`, [C, P(6)])).a, true)
  }

  // ---- the parity corpus: anonymising a person leaves every balance in every case exactly as it was
  {
    const corpus = JSON.parse(fs.readFileSync(path.join(ROOT, 'supabase/functions/_shared/money/ledgerParityCases.json'), 'utf8'))
    await ownx(`ALTER TABLE expense_item_claims DISABLE TRIGGER USER; ALTER TABLE settlements DISABLE TRIGGER USER; ALTER TABLE expenses DISABLE TRIGGER USER`)
    let bad = 0, n = 0
    const snap = async t => JSON.stringify(await own(`select user_id::text u, net_minor::text n, missing_rate_count m from trip_ledger_minor($1) order by 1`, [t]))
    for (const [i, c] of corpus.cases.entries()) {
      const trip = TR(1000 + i)
      const ids = new Map()
      const id = old => { if (!ids.has(old)) ids.set(old, `d0000000-${String(i).padStart(4, '0')}-0000-0000-${String(ids.size + 1).padStart(12, '0')}`); return ids.get(old) }
      const everyone = new Set([...c.people, ...c.expenses.flatMap(e => [e.paid_by, ...(e.splits ?? []).map(s => s.user_id), ...(e.itemised?.claims ?? []).map(k => k.user_id)]), ...c.settlements.flatMap(s => [s.from, s.to]), ...c.carryovers.flatMap(k => [k.from, k.to])])
      await mkTrip(1000 + i, { base: c.base })
      for (const p of everyone) { await own(`insert into auth.users(id) values ($1)`, [id(p)]); await own(`insert into users(id, role, full_name, email, is_test) values ($1,'member','C',$2,true)`, [id(p), id(p) + '@example.invalid']); await join(trip, id(p)) }
      for (const e of c.expenses) {
        const eid = (await own1(`insert into expenses(trip_id, paid_by, amount, currency, fx_rate, description, status, ai_parsed) values ($1,$2,$3,$4,$5,$6,$7,$8) returning id`,
          [trip, id(e.paid_by), e.amount, e.currency, e.fx_rate, 'c', e.itemised ? 'pending_allocation' : 'confirmed', !!e.itemised])).id
        for (const s of e.splits ?? []) await own(`insert into expense_splits(expense_id, user_id, amount) values ($1,$2,$3) on conflict (expense_id, user_id) do update set amount = expense_splits.amount + excluded.amount`, [eid, id(s.user_id), s.amount])
        if (e.itemised) {
          const lines = new Map()
          let ln = 0
          for (const l of e.itemised.lines) lines.set(l.id, (await own1(`insert into expense_line_items(expense_id, name_original, quantity, unit_price, subtotal, total_amount, line_number) values ($1,'i',1,$2,$2,$2,$3) returning id`, [eid, l.total, ++ln])).id)
          for (const k of e.itemised.claims) await own(`insert into expense_item_claims(line_item_id, user_id, expense_id, quantity_claimed, amount_owed) values ($1,$2,$3,1,$4)`, [lines.get(k.line_id), id(k.user_id), eid, k.amount_owed])
        }
      }
      for (const s of c.settlements) await own(`insert into settlements(trip_id, from_user_id, to_user_id, amount, settled_at, created_by, status, currency) values ($1,$2,$3,$4,now(),$2,$5,$6)`, [trip, id(s.from), id(s.to), s.amount, s.status, s.currency])
      for (const k of c.carryovers) await own(`insert into settlement_carryovers(trip_id, source_trip_id, from_user_id, to_user_id, amount, currency, created_by) values ($1,$2,$3,$4,$5,$6,$3)`, [trip, T2, id(k.from), id(k.to), k.amount, k.currency])
      const was = await snap(trip)
      for (const p of everyone) {
        const r = await del(id(p), U(10))
        n++
        if (!r?.ok || (await snap(trip)) !== was) { bad++; console.log('FAIL anonymise corpus', c.name, JSON.stringify(r)); break }
      }
    }
    await ownx(`ALTER TABLE expense_item_claims ENABLE TRIGGER USER; ALTER TABLE settlements ENABLE TRIGGER USER; ALTER TABLE expenses ENABLE TRIGGER USER`)
    ok(`anonymising each of ${n} people in ${corpus.cases.length} parity cases changes no balance`, bad === 0 && n > 80, { bad, n })
  }

  // ---- the chosen time zone survives the device report
  {
    await own(`update users set time_zone='Asia/Tokyo', time_zone_manual=true where id=$1`, [P(7)])
    eq('a chosen zone is kept', (await call(707, `select set_my_time_zone('Europe/Paris') z`)).r?.z, 'Asia/Tokyo')
    await own(`update users set time_zone_manual=false where id=$1`, [P(7)])
    eq('automatic again: the device zone is taken', (await call(707, `select set_my_time_zone('Europe/Paris') z`)).r?.z, 'Europe/Paris')
  }

  // ---- rehearsal (dry run), then rollback file
  if (fs.existsSync(REHD)) {
    const snap = async () => JSON.stringify([await own(`select count(*) from users`), await own(`select count(*) from auth.users`), await own(`select count(*) from trips`), await own(`select count(*) from account_deletions`)])
    await ownx(`ALTER TABLE auth.users ENABLE TRIGGER on_auth_user_created;
      INSERT INTO trips(id, name, location, created_by, start_date, end_date) VALUES ('17c173d4-4200-461c-bd1c-c34d995e2210','ZZ Test','x','${U(10)}','2999-01-11','2999-01-13') ON CONFLICT DO NOTHING;
      INSERT INTO trip_participants(trip_id, user_id, role, active) VALUES ('17c173d4-4200-461c-bd1c-c34d995e2210','${U(10)}','organizer',true) ON CONFLICT DO NOTHING;`)
    const b = await snap()
    let msg = null
    try { await jwt(null); await db.exec(fs.readFileSync(REHD, 'utf8')) } catch (e) { msg = e.message }
    try { await db.exec('ROLLBACK') } catch {}
    ok('data rights rehearsal ends in REHEARSAL PASS', !!msg && msg.startsWith('REHEARSAL PASS'), msg?.slice(0, 1500))
    ok('... and leaves nothing behind', b === (await snap()))
  }
  await ownx(`ALTER TABLE auth.users ENABLE TRIGGER on_auth_user_created`)
  { let m = null; try { await jwt(null); await db.exec(fs.readFileSync(path.join(ROOT, 'supabase/rehearsal/20261223120000_data_rights_preflight.sql'), 'utf8')) } catch (e) { m = e.message }; ok('pre-flight file runs', m === null, m) }
  if (fs.existsSync(ROLLD)) {
    let m = null; try { await jwt(null); await db.exec(fs.readFileSync(ROLLD, 'utf8')) } catch (e) { m = e.message }
    ok('rollback applies', m === null, m)
    eq('rollback: the sign-in key is as before, the deleted rows stay protected, the insert policy is back', [await fkDef(), (await own(`select 1 from pg_trigger where tgname='guard_profile_delete'`)).length, (await own(`select 1 from pg_policies where policyname='Users can insert own profile'`)).length], [keyBefore, 1, 1])
    await jwt(null); await db.exec(fs.readFileSync(MIGD, 'utf8'))
    eq('and applies again', await fkDef(), keyBefore)
  }
  await ownx(`ALTER TABLE users DROP CONSTRAINT users_id_fkey; DROP TRIGGER on_user_email_changed ON auth.users`)
}
