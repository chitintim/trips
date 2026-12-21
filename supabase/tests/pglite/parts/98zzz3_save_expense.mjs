// ======================================================================================================================================
// SAVE EXPENSE (20261221120000): save_expense + expense_history + the payer guard. Runs after 80_ and before 95_phase4 (sorted order).
// Stubs it needs (created here): the unique (expense_id, user_id) the live splits table has, and the freeze guards (applied from the repo, as live has them).
// ======================================================================================================================================
{
  const MIGE = M + '20261221120000_save_expense.sql'
  const TS = '10000000-0000-0000-0000-0000000093e1'   // GBP trip; U1 organiser; U2, U3, U4 participants; U28 inactive participant; U9 outsider; U10 site admin (not on the trip)
  const TS2 = '10000000-0000-0000-0000-0000000093e2'  // second trip: U3 only
  const id = n => `93000000-0000-0000-0000-${String(n).padStart(12, '0')}`
  const SPLIT = (u, amt, extra = {}) => ({ user_id: U(u), amount: amt, split_type: 'equal', ...extra })
  const SAVE = (u, exp, splits, cid, stamp = null) => call(u, `select save_expense($1::jsonb,$2::jsonb,$3::uuid,$4::timestamptz) j`, [JSON.stringify(exp), splits == null ? null : JSON.stringify(splits), cid, stamp])
  const EXP = (over = {}) => ({ trip_id: TS, paid_by: U(2), amount: 30, currency: 'GBP', description: 'Dinner', category: 'food', payment_date: '2026-12-20', participant_ids: [U(2), U(3), U(4)], ...over })
  const S3 = [SPLIT(2, 10), SPLIT(3, 10), SPLIT(4, 10)]
  const hint = x => x.e?.hint
  const hist = async eid => (await qa(`select action, actor::text actor, before, after from expense_history where expense_id=$1 order by at, case action when 'create' then 0 when 'update' then 1 else 2 end, id`, [eid]))
  const row = async eid => q1(`select amount::float amount, description, fx_rate::float fx_rate, paid_by::text paid_by, updated_at::text updated_at, currency from expenses where id=$1`, [eid])
  const splitsOf = async eid => (await qa(`select user_id::text u, amount::float a from expense_splits where expense_id=$1 order by user_id`, [eid]))
  const bad = async (label, setup, want, undo) => {
    await db.exec(setup)
    let msg = null
    try { await db.exec(fs.readFileSync(MIGE, 'utf8')) } catch (e) { msg = e.message }
    await db.exec(undo)
    ok(label, !!msg && msg.includes(want), msg)
  }

  // ---- stubs: the unique key the live table has, and the freeze guards (live has them since 20261128)
  await db.exec(`ALTER TABLE expense_splits ADD CONSTRAINT expense_splits_expense_id_user_id_key UNIQUE (expense_id, user_id)`)
  // LIVE money columns are plain numeric (the shared base stub has numeric(10,2) / (10,6), which would round 10.005 silently); changed back at the end of this part
  await db.exec(`ALTER TABLE expenses ALTER COLUMN amount TYPE numeric, ALTER COLUMN base_currency_amount TYPE numeric, ALTER COLUMN fx_rate TYPE numeric`)
  // LIVE has these two admin policies on expenses ("Admins can update any expense" / "...delete any expense"); the shared stub lacks them
  await db.exec(`CREATE POLICY "stub: Admins can update any expense" ON expenses FOR UPDATE USING (EXISTS (SELECT 1 FROM users WHERE users.id = auth.uid() AND users.role = 'admin'));
    CREATE POLICY "stub: Admins can delete any expense" ON expenses FOR DELETE USING (EXISTS (SELECT 1 FROM users WHERE users.id = auth.uid() AND users.role = 'admin'))`)
  await db.exec(fs.readFileSync(M + '20261128090000_freeze_enforcement.sql', 'utf8'))
  await db.exec(fs.readFileSync(M + '20261128100000_own_claims_rpc.sql', 'utf8'))
  await db.query(`insert into trips(id,created_by,base_currency) values ($1,$2,'GBP'),($3,$2,'GBP')`, [TS, U(11), TS2])
  for (const [u, role, active] of [[1, 'organizer', true], [2, 'participant', true], [3, 'participant', true], [4, 'participant', true], [28, 'participant', false]]) await db.query(`insert into trip_participants(trip_id,user_id,role,active) values ($1,$2,$3,$4)`, [TS, U(u), role, active])
  await db.query(`insert into trip_participants(trip_id,user_id,role,active) values ($1,$2,'participant',true)`, [TS2, U(3)])

  // ---- pre-flight fails loudly on the wrong state
  await bad('pre-flight: expenses.claims_closed_at missing -> clear failure', 'ALTER TABLE expenses RENAME COLUMN claims_closed_at TO cca_x', 'expenses.claims_closed_at', 'ALTER TABLE expenses RENAME COLUMN cca_x TO claims_closed_at')
  await bad('pre-flight: _trip_frozen_for_write missing -> clear failure', 'ALTER FUNCTION _trip_frozen_for_write(uuid) RENAME TO tfw_x', '_trip_frozen_for_write', 'ALTER FUNCTION tfw_x(uuid) RENAME TO _trip_frozen_for_write')
  await bad('pre-flight: the unique key on splits missing -> clear failure', 'ALTER TABLE expense_splits DROP CONSTRAINT expense_splits_expense_id_user_id_key', 'unique (expense_id, user_id)', 'ALTER TABLE expense_splits ADD CONSTRAINT expense_splits_expense_id_user_id_key UNIQUE (expense_id, user_id)')
  await bad('pre-flight: save_expense taken with another signature -> clear failure', 'CREATE FUNCTION save_expense(x int) RETURNS int LANGUAGE sql AS $$ select 1 $$', 'another signature', 'DROP FUNCTION save_expense(int)')
  await bad('pre-flight: RLS off on expenses -> clear failure', 'ALTER TABLE expenses DISABLE ROW LEVEL SECURITY', 'row level security is OFF', 'ALTER TABLE expenses ENABLE ROW LEVEL SECURITY')

  // ---- apply, and apply again: nothing changes
  const snapFn = async () => qa(`select proname, pg_get_function_identity_arguments(oid) a, md5(prosrc) m, prosecdef s, proconfig::text c, proacl::text acl from pg_proc where pronamespace='public'::regnamespace order by 1,2`)
  const snapMisc = async () => ({
    pol: await qa(`select tablename, policyname, cmd, roles::text r, qual, with_check from pg_policies where schemaname='public' order by 1,2`),
    trg: await qa(`select tgrelid::regclass::text t, tgname, tgenabled from pg_trigger where not tgisinternal order by 1,2`),
    acl: await qa(`select relname, relacl::text a, relrowsecurity r from pg_class where relnamespace='public'::regnamespace and relkind='r' order by 1`),
    idx: await qa(`select indexname from pg_indexes where schemaname='public' order by 1`),
  })
  const policiesBefore = await qa(`select tablename, policyname, cmd, qual, with_check from pg_policies where tablename in ('expenses','expense_splits') order by 1,2`)
  await db.exec(fs.readFileSync(MIGE, 'utf8'))
  const a1 = [await snapFn(), JSON.stringify(await snapMisc())]
  await db.exec(fs.readFileSync(MIGE, 'utf8'))
  eq('second apply: functions identical (bodies, security, search_path, ACLs)', await snapFn(), a1[0])
  eq('second apply: policies, triggers, ACLs, indexes identical', JSON.stringify(await snapMisc()), a1[1])
  eq('the policies on expenses / expense_splits are NOT changed (old clients keep working)', await qa(`select tablename, policyname, cmd, qual, with_check from pg_policies where tablename in ('expenses','expense_splits') order by 1,2`), policiesBefore)
  const priv = async f => q1(`select has_function_privilege('anon',$1,'EXECUTE') a, has_function_privilege('authenticated',$1,'EXECUTE') u, has_function_privilege('public',$1,'EXECUTE') p`, ['public.' + f])
  eq('privileges: save_expense authenticated only', await priv('save_expense(jsonb,jsonb,uuid,timestamptz)'), { a: false, u: true, p: false })
  eq('privileges: the helpers are for signed-in people and the service only', [(await priv('_expense_may_change_payer(uuid,uuid)')).a, (await priv('_expense_creator(uuid)')).a], [false, false])
  eq('save_expense is security definer with a pinned search_path', await q1(`select prosecdef s, proconfig::text c from pg_proc where proname='save_expense'`), { s: true, c: '{"search_path=public, pg_temp"}' })
  eq('expense_history: clients read only (no write grants)', await q1(`select has_table_privilege('authenticated','expense_history','SELECT') s, has_table_privilege('authenticated','expense_history','INSERT') i, has_table_privilege('authenticated','expense_history','UPDATE') u, has_table_privilege('authenticated','expense_history','DELETE') d, has_table_privilege('anon','expense_history','SELECT') a`), { s: true, i: false, u: false, d: false, a: false })

  // ---- an OLD client (direct writes) still works, and is now recorded
  {
    const e1 = id(1)
    const r = await call(2, `insert into expenses(id,trip_id,paid_by,amount,currency,description) values ($1,$2,$3,20,'GBP','Old client taxi') returning id`, [e1, TS, U(2)])
    ok('old client: direct expense insert works', !r.e && r.r?.id === e1, r.e?.message)
    const s = await call(2, `insert into expense_splits(expense_id,user_id,amount) values ($1,$2,10),($1,$3,10) returning id`, [e1, U(2), U(3)])
    ok('old client: direct split insert works', !s.e, s.e?.message)
    const u = await call(3, `update expenses set description='Old client taxi (edited)' where id=$1 returning id`, [e1])
    ok('old client: a plain member can still edit the wording of another person\'s expense', !u.e && u.r?.id === e1, u.e?.message)
    const h = await hist(e1)
    eq('old client writes are recorded: create by U2, update by U3', h.map(x => [x.action, x.actor]), [['create', U(2)], ['update', U(3)]])
    eq('update row holds only the changed column (no updated_at / status)', [h[1].before, h[1].after], [{ description: 'Old client taxi' }, { description: 'Old client taxi (edited)' }])
    ok('create row is the whole new row without the scan text', h[0].after.amount !== undefined && h[0].after.description === 'Old client taxi' && !('ai_parsed_data' in h[0].after))
    const p = await call(3, `update expenses set paid_by=$2 where id=$1 returning id`, [e1, U(3)])
    eq('old client: a plain member (not payer, not creator) cannot change who paid', [p.e?.hint, p.e?.code], ['payer_locked', '42501'])
    const p2 = await call(2, `update expenses set paid_by=$2 where id=$1 returning id`, [e1, U(3)])
    ok('old client: the payer can hand it to someone else', !p2.e, p2.e?.message)
    const p3 = await call(2, `update expenses set paid_by=$2 where id=$1 returning id`, [e1, U(2)])
    eq('... and then U2 (the creator, no longer the payer) can take it back', [p3.e?.hint, p3.r?.id === e1], [undefined, true])
    const p4 = await call(1, `update expenses set paid_by=$2 where id=$1 returning id`, [e1, U(4)])
    ok('an organiser can change the payer', !p4.e, p4.e?.message)
    const p5 = await call(1, `update expenses set paid_by=$2 where id=$1 returning id`, [e1, U(2)])
    ok('... and set it back', !p5.e && p5.r?.id === e1, p5.e?.message)
    const d = await call(4, `delete from expenses where id=$1 returning id`, [e1])
    eq('delete: a plain member still cannot delete (policies unchanged)', d.r ?? null, null)
  }

  // ---- create, replay, double tap
  {
    const e = id(2)
    const r1 = await SAVE(2, EXP(), S3, e)
    ok('create: ok', !r1.e && r1.r.j.created === true && r1.r.j.replayed === false && r1.r.j.id === e, r1.e?.message)
    const r2 = await SAVE(2, EXP(), S3, e)
    ok('replay by the same person with the same id: ok, replayed, nothing written', !r2.e && r2.r.j.replayed === true && r2.r.j.created === false, r2.e?.message)
    const r3 = await SAVE(2, EXP({ description: 'Dinner' }), S3, e)
    eq('a double tap (third call) is still one expense', [(await q1(`select count(*)::int n from expenses where id=$1`, [e])).n, (await q1(`select count(*)::int n from expense_splits where expense_id=$1`, [e])).n, r3.r?.j.replayed], [1, 3, true])
    const h = await hist(e)
    eq('one create history row (the replays wrote none), with the splits in "after"', [h.length, h[0].action, h[0].actor, (h[0].after.splits ?? []).length], [1, 'create', U(2), 3])
    const r4 = await SAVE(3, EXP(), S3, e)
    eq('another person cannot replay somebody else\'s create: expense_exists', [hint(r4), r4.e?.code], ['expense_exists', 'P0001'])
    ok('exactly two expenses on the trip so far in this test (the old-client one and this one)', (await q1(`select count(*)::int n from expenses where trip_id=$1`, [TS])).n === 2)
    // a replay does not re-validate: it still answers after the trip froze
    await db.query(`update trips set settlement_snapshot='{"transactions":[]}' where id=$1`, [TS])
    const r5 = await SAVE(2, EXP(), S3, e)
    ok('a retry after the trip froze still gets the original answer', !r5.e && r5.r.j.replayed === true, r5.e?.message)
    await db.query(`update trips set settlement_snapshot=null where id=$1`, [TS])
  }

  // ---- validation
  {
    const n = x => id(100 + x)
    await fails('outsider cannot create', 9, `select save_expense($1::jsonb,$2::jsonb,$3::uuid,null) j`, [JSON.stringify(EXP()), JSON.stringify(S3), n(1)], { hint: 'not_member' })
    await fails('signed-out cannot create', 'anon', `select save_expense($1::jsonb,$2::jsonb,$3::uuid,null) j`, [JSON.stringify(EXP()), JSON.stringify(S3), n(1)], { code: '42501' })
    eq('splits that do not add up are refused', hint(await SAVE(2, EXP(), [SPLIT(2, 10), SPLIT(3, 10), SPLIT(4, 9)], n(2))), 'splits_dont_add_up')
    ok('... and nothing was written', (await q1(`select count(*)::int n from expenses where id=$1`, [n(2)])).n === 0)
    const ok3 = await SAVE(2, EXP({ amount: 10 }), [SPLIT(2, 3.33), SPLIT(3, 3.33), SPLIT(4, 3.33)], n(3))
    ok('three thirds of 10.00 (sum 9.99) are accepted: within half a penny each', !ok3.e, ok3.e?.message)
    eq('a split of the wrong total by more than the rounding allowance is refused', hint(await SAVE(2, EXP({ amount: 10 }), [SPLIT(2, 3.33), SPLIT(3, 3.33), SPLIT(4, 3.30)], n(4))), 'splits_dont_add_up')
    eq('no split at all on a plain expense', hint(await SAVE(2, EXP(), null, n(5))), 'bad_splits')
    eq('an empty split list', hint(await SAVE(2, EXP(), [], n(5))), 'bad_splits')
    eq('the same person twice', hint(await SAVE(2, EXP({ amount: 20 }), [SPLIT(2, 10), SPLIT(2, 10)], n(5))), 'bad_splits')
    eq('a zero share', hint(await SAVE(2, EXP({ amount: 10 }), [SPLIT(2, 10), SPLIT(3, 0)], n(5))), 'bad_splits')
    eq('a person who is not on the trip in the split', hint(await SAVE(2, EXP({ amount: 20 }), [SPLIT(2, 10), SPLIT(9, 10)], n(5))), 'not_member')
    eq('an inactive person in the split', hint(await SAVE(2, EXP({ amount: 20 }), [SPLIT(2, 10), SPLIT(28, 10)], n(5))), 'not_member')
    eq('a payer who is not on the trip', hint(await SAVE(2, EXP({ paid_by: U(9) }), S3, n(5))), 'not_member')
    eq('amount 0', hint(await SAVE(2, EXP({ amount: 0 }), S3, n(5))), 'bad_amount')
    eq('amount 1e9', hint(await SAVE(2, EXP({ amount: 1000000000 }), [SPLIT(2, 1000000000)], n(5))), 'bad_amount')
    eq('negative amount', hint(await SAVE(2, EXP({ amount: -5 }), S3, n(5))), 'bad_amount')
    eq('too many decimals for GBP', hint(await SAVE(2, EXP({ amount: 10.005 }), [SPLIT(2, 10.005)], n(5))), 'bad_amount')
    eq('lower-case currency', hint(await SAVE(2, EXP({ currency: 'gbp' }), S3, n(5))), 'bad_expense')
    eq('empty description', hint(await SAVE(2, EXP({ description: '   ' }), S3, n(5))), 'bad_expense')
    eq('a field this version cannot save', hint(await SAVE(2, EXP({ claims_closed_at: '2026-01-01' }), S3, n(5))), 'bad_expense')
    eq('a bad date', hint(await SAVE(2, EXP({ payment_date: 'not-a-date' }), S3, n(5))), 'bad_expense')
    eq('a missing trip', hint(await SAVE(2, { ...EXP(), trip_id: null }, S3, n(5))), 'bad_expense')
    const jpy = await SAVE(2, EXP({ amount: 1500, currency: 'JPY', fx_rate: 0.0052, base_currency_amount: 7.8, fx_rate_date: '2026-12-20', rate_source: 'test' }), [SPLIT(2, 750), SPLIT(3, 750)], n(6))
    ok('JPY (no decimals): a whole amount is fine', !jpy.e, jpy.e?.message)
    eq('JPY with a decimal', hint(await SAVE(2, EXP({ amount: 1500.5, currency: 'JPY' }), [SPLIT(2, 1500.5)], n(7))), 'bad_amount')
    eq('a rate of zero', hint(await SAVE(2, EXP({ currency: 'EUR', fx_rate: 0 }), S3, n(7))), 'bad_fx')
    ok('nothing was left behind by any refusal', (await q1(`select count(*)::int n from expenses where id = any($1::uuid[])`, [[n(1), n(2), n(4), n(5), n(7)]])).n === 0)
    // frozen: create refused with the plain message
    await db.query(`update trips set settlement_snapshot='{"transactions":[]}' where id=$1`, [TS])
    eq('frozen trip: create refused', hint(await SAVE(2, EXP(), S3, n(8))), 'frozen')
    await db.query(`update trips set settlement_snapshot=null where id=$1`, [TS])
  }

  // ---- update: stale stamp, only what was sent changes, history
  {
    const e = id(3)
    const c = await SAVE(2, EXP({ currency: 'EUR', fx_rate: 0.85, base_currency_amount: 25.5, fx_rate_date: '2026-12-20', rate_source: 'ecb' }), S3, e)
    ok('create a EUR expense with a stored rate', !c.e, c.e?.message)
    const t0 = (await row(e)).updated_at
    eq('update without a stamp is treated as a replay, not an edit', (await SAVE(2, { description: 'Hacked' }, null, e)).r.j.replayed, true)
    eq('... and changed nothing', (await row(e)).description, 'Dinner')
    eq('update with a stale stamp is refused', hint(await SAVE(3, { description: 'Late dinner' }, null, e, '2020-01-01T00:00:00Z')), 'stale')
    const u1 = await SAVE(3, { description: 'Late dinner' }, null, e, t0)
    ok('update with the right stamp works (a plain member may edit, as the policies already allow)', !u1.e && u1.r.j.created === false && u1.r.j.replayed === false, u1.e?.message)
    ok('the stamp moved on', u1.r.j.updated_at !== t0 && (await row(e)).updated_at === u1.r.j.updated_at.replace('T', ' ') || u1.r.j.updated_at !== t0)
    eq('a description-only edit leaves the stored exchange rate and the splits alone', [(await row(e)).fx_rate, await splitsOf(e)], [0.85, [{ u: U(2), a: 10 }, { u: U(3), a: 10 }, { u: U(4), a: 10 }]])
    const t1 = (await row(e)).updated_at
    // the rate may not be blanked
    eq('nulling the stored rate of a foreign-currency expense is refused', hint(await SAVE(3, { fx_rate: null, fx_rate_date: null, base_currency_amount: null, rate_source: null }, null, e, t1)), 'fx_rate_required')
    eq('... also when the amount changes and the rate is sent as null', hint(await SAVE(3, { amount: 33, fx_rate: null }, [SPLIT(2, 11), SPLIT(3, 11), SPLIT(4, 11)], e, t1)), 'fx_rate_required')
    eq('changing to another foreign currency without a rate is refused', hint(await SAVE(3, { currency: 'USD' }, null, e, t1)), 'fx_rate_required')
    eq('changing the amount without sending the new split is refused', hint(await SAVE(3, { amount: 33 }, null, e, t1)), 'bad_splits')
    eq('a rate is still the old one after all the refusals', (await row(e)).fx_rate, 0.85)
    const u2 = await SAVE(3, { amount: 33, fx_rate: 0.86, base_currency_amount: 28.38, fx_rate_date: '2026-12-21', rate_source: 'ecb' }, [SPLIT(2, 11), SPLIT(3, 11), SPLIT(4, 11, { base_currency_amount: 9.46 })], e, t1)
    ok('a new amount with a new rate and a new split is one save', !u2.e, u2.e?.message)
    eq('amount, rate and splits are all new', [(await row(e)).amount, (await row(e)).fx_rate, (await splitsOf(e)).map(s => s.a)], [33, 0.86, [11, 11, 11]])
    const t2 = (await row(e)).updated_at
    // dropping one person removes their split; a split-only edit still gets a history row
    const u3 = await SAVE(3, {}, [SPLIT(2, 16.5), SPLIT(3, 16.5)], e, t2)
    ok('removing a person from the split in a split-only edit', !u3.e, u3.e?.message)
    eq('their row is gone', (await splitsOf(e)).map(s => s.u), [U(2), U(3)])
    const h = await hist(e)
    eq('history: create, then three updates in order', h.map(x => x.action), ['create', 'update', 'update', 'update'])
    eq('history: the wording edit has just the description', [h[1].before, h[1].after], [{ description: 'Dinner' }, { description: 'Late dinner' }])
    ok('history: the money edit has the amount, rate and both splits (old and new)', h[2].before.amount === 30 && h[2].after.amount === 33 && h[2].before.splits.length === 3 && h[2].after.splits.length === 3 && h[2].after.fx_rate === 0.86, JSON.stringify(h[2]))
    ok('history: the split-only edit has just the splits', Object.keys(h[3].before).join() === 'splits' && h[3].before.splits.length === 3 && h[3].after.splits.length === 2, JSON.stringify(h[3]))
    eq('history: actors', h.map(x => x.actor), [U(2), U(3), U(3), U(3)])
    // an identical save writes no history row
    const t3 = (await row(e)).updated_at
    await SAVE(3, { description: 'Late dinner' }, [SPLIT(2, 16.5), SPLIT(3, 16.5)], e, t3)
    eq('saving the same thing again writes no new history row', (await hist(e)).length, 4)
    // payer rules through the function
    const t4 = (await row(e)).updated_at
    eq('save_expense: a plain member cannot change the payer of an expense they did not add', hint(await SAVE(4, { paid_by: U(4) }, null, e, t4)), 'payer_locked')
    const pay = await SAVE(2, { paid_by: U(3) }, null, e, t4)
    ok('save_expense: the payer can', !pay.e, pay.e?.message)
    const t5 = (await row(e)).updated_at
    ok('save_expense: an organiser can', !(await SAVE(1, { paid_by: U(2) }, null, e, t5)).e)
    const t6 = (await row(e)).updated_at
    ok('save_expense: a site admin who is not on the trip can edit and change the payer', !(await SAVE(10, { paid_by: U(3) }, null, e, t6)).e)
    eq('save_expense: the payer must be on the trip', hint(await SAVE(1, { paid_by: U(9) }, null, e, (await row(e)).updated_at)), 'not_member')
    eq('save_expense: an outsider cannot edit', hint(await SAVE(9, { description: 'x' }, null, e, (await row(e)).updated_at)), 'not_member')
    eq('the expense cannot be moved to another trip', hint(await SAVE(3, { trip_id: TS2 }, null, e, (await row(e)).updated_at)), 'bad_expense')
    // a person who left the trip keeps their old split when somebody else edits
    await db.query(`insert into expense_splits(expense_id,user_id,amount) values ($1,$2,0.01)`, [e, U(28)])
    const stamp = (await row(e)).updated_at
    ok('an existing inactive person may stay in the split on an edit', !(await SAVE(3, {}, [SPLIT(2, 16.5), SPLIT(3, 16.49), SPLIT(28, 0.01)], e, stamp)).e)
  }

  // ---- frozen trip: details only
  {
    const e = id(4)
    await SAVE(2, EXP(), S3, e)
    await db.query(`update trips set settlement_snapshot='{"transactions":[]}' where id=$1`, [TS])
    let t = (await row(e)).updated_at
    const w = await SAVE(3, { description: 'Dinner (fixed typo)', vendor_name: 'Pasta Place', category: 'food' }, null, e, t)
    ok('frozen: wording, shop and category can still be fixed', !w.e, w.e?.message)
    t = (await row(e)).updated_at
    eq('frozen: the amount cannot change', hint(await SAVE(3, { amount: 31 }, null, e, t)), 'frozen')
    eq('frozen: the payer cannot change', hint(await SAVE(2, { paid_by: U(3) }, null, e, t)), 'frozen')
    eq('frozen: the splits cannot change', hint(await SAVE(3, { description: 'x' }, S3, e, t)), 'frozen')
    eq('frozen: nothing changed by the refusals', [(await row(e)).description, (await row(e)).amount], ['Dinner (fixed typo)', 30])
    await db.query(`update trips set settlement_snapshot=null where id=$1`, [TS])
    // closed receipt
    await db.query(`update expenses set claims_closed_at=now() where id=$1`, [e])
    t = (await row(e)).updated_at
    eq('closed receipt: the amount cannot change', hint(await SAVE(3, { amount: 31 }, [SPLIT(2, 10.33), SPLIT(3, 10.33), SPLIT(4, 10.34)], e, t)), 'claims_closed')
    eq('closed receipt: the split cannot change', hint(await SAVE(3, {}, [SPLIT(2, 10), SPLIT(3, 10), SPLIT(4, 10)], e, t)), 'claims_closed')
    ok('closed receipt: the wording still can', !(await SAVE(3, { description: 'Dinner at Pasta Place' }, null, e, t)).e)
  }

  // ---- history is readable by the trip, not by outsiders, and not writable
  {
    const e = id(2)
    const mine = await call(3, `select count(*)::int n from expense_history where trip_id=$1`, [TS])
    ok('a trip member reads the history', !mine.e && mine.r.n > 0, mine.e?.message)
    eq('an outsider reads none of it', (await call(9, `select count(*)::int n from expense_history`)).r.n, 0)
    eq('a site admin reads it', (await call(10, `select count(*)::int n from expense_history where trip_id=$1`, [TS])).r.n > 0, true)
    eq('a member cannot write history', (await call(3, `insert into expense_history(expense_id,trip_id,action) values ($1,$2,'update')`, [e, TS])).e?.code, '42501')
    eq('a member cannot delete history', (await call(3, `delete from expense_history`)).e?.code, '42501')
    eq('anon cannot read history', (await call('anon', `select count(*) from expense_history`)).e?.code, '42501')
    eq('the helper that finds the creator answers for a member', (await call(3, `select _expense_creator($1)::text c`, [e])).r.c, U(2))
  }

  // ---- delete and cascade
  {
    const e = id(5)
    await SAVE(2, EXP(), S3, e)
    const d = await call(2, `delete from expenses where id=$1 returning id`, [e])
    ok('the payer can delete', !d.e && d.r?.id === e, d.e?.message)
    const h = await hist(e)
    eq('delete history: before holds the whole row and its splits', [h.map(x => x.action), h[1].after, h[1].before.description, h[1].before.splits.length], [['create', 'delete'], null, 'Dinner', 3])
    // a deleted trip takes its expenses with it and the delete trigger must not trip over it
    const T9 = '10000000-0000-0000-0000-0000000093e9'
    await db.query(`insert into trips(id,created_by,base_currency) values ($1,$2,'GBP')`, [T9, U(11)])
    await db.query(`insert into trip_participants(trip_id,user_id,role,active) values ($1,$2,'participant',true)`, [T9, U(2)])
    const e9 = id(9)
    await SAVE(2, EXP({ trip_id: T9 }), [SPLIT(2, 30)], e9)
    await db.query(`delete from trips where id=$1`, [T9])
    eq('deleting a trip works and its expense is gone', (await q1(`select count(*)::int n from expenses where id=$1`, [e9])).n, 0)
    ok('... and writes no "delete" history for the cascade', !(await hist(e9)).some(x => x.action === 'delete'))
  }

  // ---- put the shared stub columns back as the other parts expect them, and remove this part's stub policies
  await db.exec(`DROP POLICY "stub: Admins can update any expense" ON expenses; DROP POLICY "stub: Admins can delete any expense" ON expenses`)
  await db.exec(`ALTER TABLE expenses ALTER COLUMN amount TYPE numeric(10,2), ALTER COLUMN base_currency_amount TYPE numeric(10,2), ALTER COLUMN fx_rate TYPE numeric(10,6)`)
}
