// ======================================================================================================================================
// MONEY LOCKDOWN (20261223150000_money_rpcs, 20261223160000_money_lockdown; work package T7 / W3-C). Runs on the shared database after every earlier migration and
// BEFORE the combined-state part, so that part's grant checks cover the end state.
// ======================================================================================================================================
{
  const MIGA = fs.readFileSync(M + '20261223150000_money_rpcs.sql', 'utf8')
  const MIGB = fs.readFileSync(M + '20261223160000_money_lockdown.sql', 'utf8')
  const MIGP = fs.readFileSync(M + '20261223140000_removed_member_policies.sql', 'utf8')   // the removed-member policies, split out of part B: they go in before part A
  const ow = async (sql, params) => { await jwt(null); return (await db.query(sql, params)).rows }
  const ow1 = async (sql, params) => (await ow(sql, params))[0]
  const run = async sql => { await jwt(null); await db.exec(sql) }
  const tryRun = async sql => { try { await run(sql); return null } catch (e) { return e.message } }
  const TL = '10000000-0000-0000-0000-000000009701'   // U1 organiser, U2 U3 U4 participants, U24 declined, U28 removed; U9 outsider; U10 site admin; U11 creator (not on the roster)
  const TS = '10000000-0000-0000-0000-000000009702'   // an earlier trip, for the carried-over balance
  const tid = n => `97e00000-0000-0000-0000-${String(n).padStart(12, '0')}`
  const hint = x => x.e?.hint
  const rpc = (u, fn, args) => call(u, `select ${fn}(${args.map((_, i) => '$' + (i + 1)).join(',')}) j`, args.map(a => (a !== null && typeof a === 'object' ? JSON.stringify(a) : a)))

  // ---- the older inline-policy tables the stub lacks (live shapes), with the live policy texts
  await run(`
    CREATE TABLE IF NOT EXISTS comments (id uuid primary key default gen_random_uuid(), user_id uuid not null, section_id uuid, option_id uuid, content text not null default 'x');
    CREATE TABLE IF NOT EXISTS reactions (id uuid primary key default gen_random_uuid(), trip_id uuid not null, user_id uuid not null, emoji text not null default '+');
    CREATE SCHEMA IF NOT EXISTS storage;
    CREATE TABLE IF NOT EXISTS storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text not null, name text not null);
    CREATE OR REPLACE FUNCTION storage.foldername(name text) RETURNS text[] LANGUAGE sql IMMUTABLE AS $f$ SELECT (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $f$;
    GRANT USAGE ON SCHEMA storage TO anon, authenticated, service_role;
    GRANT ALL ON storage.objects, comments, reactions TO anon, authenticated, service_role;
    ALTER TABLE comments ENABLE ROW LEVEL SECURITY; ALTER TABLE reactions ENABLE ROW LEVEL SECURITY; ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
    ALTER TABLE planning_sections ENABLE ROW LEVEL SECURITY; ALTER TABLE options ENABLE ROW LEVEL SECURITY; ALTER TABLE selections ENABLE ROW LEVEL SECURITY;
    GRANT ALL ON planning_sections, options, selections TO authenticated;
  `)
  const inTrip = `EXISTS (SELECT 1 FROM planning_sections ps JOIN trip_participants tp ON tp.trip_id = ps.trip_id WHERE ps.id = %S AND tp.user_id = auth.uid())`
  const havePolicy = async (t, n) => !!(await ow1(`select 1 x from pg_policies where tablename=$1 and policyname=$2`, [t, n]))
  for (const [t, n, sql] of [
    ['comments', 'Users can view comments for their trips', `FOR SELECT USING (${inTrip.replace('%S', 'comments.section_id')})`],
    ['comments', 'Users can create comments on their trips', `FOR INSERT WITH CHECK (auth.uid() = user_id AND ${inTrip.replace('%S', 'comments.section_id')})`],
    ['comments', 'Users can update their own comments', `FOR UPDATE USING (auth.uid() = user_id)`],
    ['comments', 'Users can delete their own comments', `FOR DELETE USING (auth.uid() = user_id)`],
    ['reactions', 'Participants can view reactions', `FOR SELECT USING (can_view_trip(trip_id, auth.uid()))`],
    ['reactions', 'Users can delete their own reactions', `FOR DELETE USING (auth.uid() = user_id)`],
    ['selections', 'Users can view selections for their trips', `FOR SELECT USING (true)`],
    ['selections', 'Users can create their own selections', `FOR INSERT WITH CHECK (auth.uid() = user_id)`],
    ['selections', 'Users can update their own selections', `FOR UPDATE USING (auth.uid() = user_id)`],
    ['selections', 'Users can delete their own selections', `FOR DELETE USING (auth.uid() = user_id)`],
    ['storage.objects', 'Users can read receipts for their trips', `FOR SELECT TO authenticated USING (bucket_id = 'receipts' AND EXISTS (SELECT 1 FROM public.expenses e JOIN public.trip_participants tp ON tp.trip_id = e.trip_id WHERE e.receipt_url = objects.name AND tp.user_id = auth.uid()))`],
    ['storage.objects', 'Users can delete their own receipts', `FOR DELETE TO authenticated USING (bucket_id = 'receipts' AND (storage.foldername(name))[1] = auth.uid()::text)`],
  ]) if (!(await havePolicy(t.replace('storage.', ''), n))) await run(`CREATE POLICY "${n}" ON ${t} ${sql}`)

  await run(`ALTER TABLE settlement_carryovers ADD COLUMN IF NOT EXISTS source_trip_id uuid, ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();
    CREATE UNIQUE INDEX IF NOT EXISTS settlement_carryovers_source_pair_unique_idx ON settlement_carryovers (source_trip_id, from_user_id, to_user_id)`)

  // ---- fixtures
  await run(`INSERT INTO trips(id,created_by,base_currency,location) VALUES ('${TL}','${U(11)}','GBP','nowhere'), ('${TS}','${U(11)}','GBP','nowhere')`)
  for (const t of [TL, TS]) for (const [u, role, active, status] of [[1, 'organizer', true, null], [2, 'participant', true, 'confirmed'], [3, 'participant', true, 'confirmed'], [4, 'participant', true, null], [24, 'participant', true, 'declined'], [28, 'participant', false, null]])
    await run(`INSERT INTO trip_participants(trip_id,user_id,role,active,confirmation_status) VALUES ('${t}','${U(u)}','${role}',${active},${status ? `'${status}'` : 'NULL'})`)

  // ---- part A: applies, applies again, and changes nothing for the deployed app's direct writes
  eq('lockdown B before A: refused', /apply 20261223150000_money_rpcs.sql first/.test(await tryRun(MIGB)), true)
  eq('the removed-member policies apply, without part A or B', [await tryRun(MIGP), await tryRun(MIGP)], [null, null])
  eq('A applies', await tryRun(MIGA), null)
  const stamp = () => ow1(`select obj_description('delete_expense(uuid)'::regprocedure,'pg_proc') c`)
  const s1 = (await stamp()).c
  eq('A applies twice', await tryRun(MIGA), null)
  eq('... and keeps the day it first went in', (await stamp()).c, s1)
  {
    const d = await call(3, `insert into expenses(id,trip_id,paid_by,amount,currency,description) values ($1,$2,$3,9,'GBP','old tab') returning id`, [tid(1), TL, U(3)])
    ok('after A alone, an old tab still writes directly', !d.e, d.e?.message)
    const n = await ow1(`select count(*)::int n from client_direct_writes where tbl='expenses' and op='INSERT' and user_id=$1`, [U(3)])
    ok('... and it is counted (expenses are counted from A on)', n.n >= 1, n.n)
    const n0 = (await ow1(`select count(*)::int n from client_direct_writes`)).n
    await rpc(3, 'delete_expense', [tid(1)])
    eq('a write inside a function is not counted', (await ow1(`select count(*)::int n from client_direct_writes`)).n, n0)
  }

  // ---- the two rollback-only rehearsals, on the shared database as live will be when they are run (A in, B not yet)
  {
    const TZZ = '17c173d4-4200-461c-bd1c-c34d995e2210', TBE = 'be551bc4-a524-4b6a-a0c9-b74a7168ced4'
    await run(`INSERT INTO trips(id,created_by,base_currency,location) VALUES ('${TZZ}','${U(10)}','GBP','nowhere'), ('${TBE}','${U(10)}','GBP','nowhere') ON CONFLICT DO NOTHING`)
    await run(`INSERT INTO trip_participants(trip_id,user_id,role,active) VALUES ('${TZZ}','${U(10)}','organizer',true), ('${TBE}','${U(10)}','organizer',true) ON CONFLICT DO NOTHING`)
    const snap = async () => JSON.stringify([
      await ow1(`select (select count(*) from expenses) e, (select count(*) from expense_splits) s, (select count(*) from settlements) st, (select count(*) from trip_participants) tp, (select count(*) from expense_history) h, (select count(*) from planning_sections) ps`),
      await ow1(`select count(*)::int n, md5(string_agg(md5(prosrc), ',' order by proname, oid::text)) m from pg_proc where pronamespace='public'::regnamespace`),
      await ow1(`select count(*)::int n from pg_policies`), await ow1(`select string_agg(tgname, ',' order by tgname) t from pg_trigger where not tgisinternal`)])
    const before = await snap()
    for (const f of ['20261223150000_money_rpcs_rehearsal.sql', '20261223160000_money_lockdown_rehearsal.sql']) {
      const msg = await tryRun(fs.readFileSync(path.join(ROOT, 'supabase/rehearsal', f), 'utf8'))
      try { await db.exec('ROLLBACK') } catch {}
      console.log(f, (msg ?? '').slice(0, 1500))
      ok(`${f}: ends in REHEARSAL PASS`, !!msg && msg.startsWith('REHEARSAL PASS'), msg?.slice(0, 1500))
    }
    ok('the rehearsals leave nothing behind', before === await snap())
  }

  // ---- part B's gate
  {
    ok('gate: part A younger than 7 days -> refused', /NOT APPLIED\. Part A has been live since/.test(await tryRun(MIGB)))
    await run(`COMMENT ON FUNCTION public.delete_expense(uuid) IS 'money rpcs since 2026-01-01T00:00:00Z'`)
    await run(`DELETE FROM client_direct_writes`)
    await run(`INSERT INTO client_direct_writes(tbl,op,build,at) VALUES ('expense_splits','DELETE','trips-web/newbuild0000', now() - interval '10 days')`)
    const m = await tryRun(MIGB)
    ok('gate: a current build wrote directly -> refused, naming it', /NOT APPLIED\. Direct money writes/.test(m) && m.includes('trips-web/newbuild0000 expense_splits DELETE'), m)
    ok('gate: nothing was changed by the refusals', (await ow1(`select count(*)::int n from pg_trigger where tgname='a_money_lockdown'`)).n === 0 && !!(await havePolicy('expenses', 'Participants can create expenses')))
    // every front end that was ever published to the live site before the one that calls part A's functions (the repository's GitHub Pages deployment record).
    // An open tab of any of them writes directly, so the gate and its pre-flight must know each one without being told.
    const PUBLISHED = ['832f352f8604', '3727a7eb6bfd', '534f6aab9384', '6de02ad9e219', 'b0063db60f7b', '13fb64af9125', 'f755f5bc4588', '17efa9b0006d', 'dd9532594d82', 'e51d40361a7a'].map(b => 'trips-web/' + b)
    const wrote = async () => { await run(`DELETE FROM client_direct_writes`); for (const b of PUBLISHED) await run(`INSERT INTO client_direct_writes(tbl,op,build,at) VALUES ('expenses','UPDATE','${b}', now() - interval '10 days')`) }
    await wrote()
    const pre = fs.readFileSync(path.join(ROOT, 'supabase/rehearsal/20261223160000_money_lockdown_preflight.sql'), 'utf8').replace(/^\s*--.*$/gm, '').split(';')[0].replace('2999-01-01 00:00+00', new Date(Date.now() - 20 * 864e5).toISOString())
    eq('pre-flight: no published build counts as unknown or new', (await ow1(pre)).unknown_or_new, 0)
    const all = await tryRun('BEGIN;\n' + MIGB + ';\nROLLBACK;')
    try { await db.exec('ROLLBACK') } catch {}
    eq('gate: writes from every published build do not block, with no extra setting', all, null)
    await run(`DELETE FROM client_direct_writes`)
    await run(`INSERT INTO client_direct_writes(tbl,op,build,at) VALUES ('expense_splits','DELETE','trips-web/newbuild0000', now() - interval '10 days')`)
    await run(`UPDATE client_direct_writes SET build = 'trips-web/ee1cf9c57e59'`)
    await run(`UPDATE client_direct_writes SET at = now() - interval '10 days'`)
    await run(`INSERT INTO client_direct_writes(tbl,op,build,at) VALUES ('settlements','UPDATE','trips-web/secondrel000', now() - interval '10 days')`)
    ok('gate: a build not on the list still blocks', /secondrel000/.test(await tryRun(MIGB)))
    await run(`SET money_lockdown.old_builds = 'trips-web/secondrel000'`)
    await run(`INSERT INTO client_direct_writes(tbl,op,build) VALUES ('expenses','UPDATE','trips-web/ee1cf9c57e59')`)
    ok('gate: an old tab wrote in the last 72 hours -> refused', /in the last 72 hours/.test(await tryRun(MIGB)))
    await run(`SET money_lockdown.accept_old_tabs = 'on'`)
    await run(`COMMENT ON FUNCTION public.delete_expense(uuid) IS 'money rpcs since ${new Date(Date.now() - 9 * 864e5).toISOString().slice(0, 19)}Z'`)
    ok('... and may not be waived before 14 days', /in the last 72 hours/.test(await tryRun(MIGB)))
    await run(`COMMENT ON FUNCTION public.delete_expense(uuid) IS 'money rpcs since 2026-01-01T00:00:00Z'`)
    eq('gate: only old builds (listed, or named in the setting), waived after 14 days -> applies', await tryRun(MIGB), null)
    await run(`RESET money_lockdown.accept_old_tabs`)
    await run(`RESET money_lockdown.old_builds`)
    await run(`DELETE FROM client_direct_writes`)
    eq('B applies twice', await tryRun(MIGB), null)
  }

  // ---- after B: no direct writes, for any money table, any verb, any signed-in person (the organiser and a site admin included), or anon
  const MONEY = ['expenses', 'expense_splits', 'expense_line_items', 'expense_item_claims', 'expense_allocation_links', 'settlements', 'settlement_carryovers']
  {
    for (const t of MONEY) {
      const col = t === 'expenses' ? 'description' : t === 'settlement_carryovers' ? 'currency' : t === 'settlements' ? 'status' : 'id'
      for (const u of [1, 3, 10, 'anon']) {
        for (const [verb, sql] of [['insert', `insert into ${t} default values`], ['update', `update ${t} set ${col} = ${col}`], ['delete', `delete from ${t}`], ['update that matches nothing', `update ${t} set ${col} = ${col} where false`]]) {
          const x = await call(u, sql)
          if (u === 'anon') ok(`anon ${verb} ${t} refused`, !!x.e, x.e?.message)
          else ok(`person ${u}: direct ${verb} on ${t} refused with the reload message`, x.e?.hint === 'reload' && /out of date\. Reload/.test(x.e.message), x.e?.message ?? 'NOT REFUSED')
        }
      }
      ok(`${t}: no write policy left`, (await ow1(`select count(*)::int n from pg_policies where tablename=$1 and cmd<>'SELECT'`, [t])).n === 0)
      ok(`${t}: no TRUNCATE for signed-in people`, !(await ow1(`select has_table_privilege('authenticated',$1,'TRUNCATE') x`, ['public.' + t])).x)
    }
    ok('the service role still writes directly', !(await call('svc', `update expenses set description = description where trip_id = $1`, [TL])).e)
  }

  // ---- plain expenses: everyone may fix words, category, split and receipt; money is the payer's, the creator's or an organiser's
  const splits = (...p) => p.map(([u, a]) => ({ user_id: U(u), amount: a, split_type: 'custom' }))
  const base = { trip_id: TL, paid_by: U(2), amount: 30, currency: 'GBP', description: 'Dinner', payment_date: '2026-12-20' }
  const save = (u, id, exp, sp, at = null) => rpc(u, 'save_expense', [exp, sp, id, at])
  {
    const c = await save(3, tid(10), base, splits([2, 10], [3, 10], [4, 10]))
    ok('a member adds an expense somebody else paid', !c.e, c.e?.message)
    const at = async () => (await ow1(`select updated_at::text u from expenses where id=$1`, [tid(10)])).u
    let x = await save(4, tid(10), { description: 'Dinner at the harbour', category: 'food', receipt_url: 'r/1.jpg' }, splits([2, 15], [3, 15]), await at())
    ok('a bystander fixes the words, category, receipt and split', !x.e, x.e?.message)
    x = await save(4, tid(10), { amount: 40 }, splits([2, 20], [3, 20]), await at())
    eq('... but not the amount', [hint(x), x.e?.code], ['money_locked', '42501'])
    x = await save(4, tid(10), { currency: 'EUR', fx_rate: 0.8 }, splits([2, 15], [3, 15]), await at())
    eq('... nor the currency', hint(x), 'money_locked')
    x = await save(4, tid(10), { paid_by: U(4) }, null, await at())
    eq('... nor who paid', hint(x), 'payer_locked')
    x = await save(4, tid(10), { description: 'y' }, splits([2, 1], [3, 1]), await at())
    eq('split sums are enforced', hint(x), 'splits_dont_add_up')
    ok('the creator (not the payer) changes the amount', !(await save(3, tid(10), { amount: 40 }, splits([2, 20], [3, 20]), await at())).e)
    ok('the payer changes it', !(await save(2, tid(10), { amount: 36 }, splits([2, 18], [3, 18]), await at())).e)
    ok('an organiser changes it', !(await save(1, tid(10), { amount: 30 }, splits([2, 15], [3, 15]), await at())).e)
    ok('every change is in the history', (await ow1(`select count(*)::int n from expense_history where expense_id=$1`, [tid(10)])).n >= 5)
    // a foreign expense: a bystander moving the date sends a looked-up rate; the stored rate stays. A typed rate is refused.
    ok('foreign expense added', !(await save(2, tid(11), { ...base, currency: 'EUR', fx_rate: 0.85, rate_source: 'frankfurter', base_currency_amount: 25.5 }, splits([2, 15], [3, 15]))).e)
    const at11 = async () => (await ow1(`select updated_at::text u from expenses where id=$1`, [tid(11)])).u
    x = await save(4, tid(11), { payment_date: '2026-12-19', fx_rate: 0.9, fx_rate_date: '2026-12-19', base_currency_amount: 27, rate_source: 'frankfurter' }, null, await at11())
    ok('a bystander moves the date: saved', !x.e, x.e?.message)
    eq('... and the rate on the expense did not move', (await ow1(`select fx_rate::float r, base_currency_amount::float b, payment_date::text d from expenses where id=$1`, [tid(11)])), { r: 0.85, b: 25.5, d: '2026-12-19' })
    eq('a rate typed by a bystander is refused', hint(await save(4, tid(11), { fx_rate: 0.5, rate_source: 'manual' }, null, await at11())), 'money_locked')
    ok('the payer types a rate', !(await save(2, tid(11), { fx_rate: 0.8, rate_source: 'manual' }, null, await at11())).e)
  }

  // ---- itemised receipt: create, link, claims by units and by shares, "I wasn't there", deadline, re-itemise, convert, delete, restore
  const line = (name, qty, total, extra = {}) => ({ name_original: name, quantity: qty, unit_price: Math.round((total / qty) * 100) / 100, subtotal: total, tax_amount: 0, service_amount: 0, line_discount_amount: 0, total_amount: total, ...extra })
  const hdr = { trip_id: TL, paid_by: U(2), currency: 'GBP', description: 'Bistro', payment_date: '2026-12-20', amount: 999, ai_parsed: true, status: 'unallocated', participant_ids: [U(2), U(3), U(4)] }
  const R = tid(20)
  {
    const lines = [line('Beer', 3, 10), line('Pizza', 1, 12)]
    let c = await rpc(3, 'create_itemised_expense', [hdr, lines, 'CODE9701', R])
    ok('a member creates an itemised receipt', !c.e && c.r.j.code === 'CODE9701' && c.r.j.replayed === false, c.e?.message)
    eq('the total is the sum of the items, whatever was sent', (await ow1(`select amount::float a, ai_parsed p, status::text s from expenses where id=$1`, [R])), { a: 22, p: true, s: 'unallocated' })
    c = await rpc(3, 'create_itemised_expense', [hdr, lines, 'OTHER971', R])
    eq('sent again: the first one, nothing new', [c.r?.j.replayed, c.r?.j.code, (await ow1(`select count(*)::int n from expense_line_items where expense_id=$1`, [R])).n], [true, 'CODE9701', 2])
    eq('the same code on another receipt is refused', hint(await rpc(3, 'create_itemised_expense', [hdr, lines, 'CODE9701', tid(21)])), 'code_taken')
    eq('... and leaves nothing behind', (await ow1(`select count(*)::int n from expenses where id=$1`, [tid(21)])).n, 0)
    eq('a bad line is refused', hint(await rpc(3, 'create_itemised_expense', [hdr, [line('x', 1, 1.005)], 'CODE9702', tid(21)])), 'bad_line')
    eq('an outsider cannot create', hint(await rpc(9, 'create_itemised_expense', [hdr, lines, 'CODE9703', tid(21)])), 'not_member')
    eq('a removed person cannot create', hint(await rpc(28, 'create_itemised_expense', [hdr, lines, 'CODE9703', tid(21)])), 'not_member')
    eq('its total cannot be changed on its own', hint(await save(2, R, { amount: 50 }, null, (await ow1(`select updated_at::text u from expenses where id=$1`, [R])).u)), 'itemised_total')
    eq('the link: already there', (await rpc(2, 'ensure_claim_link', [R, 'NEW97011'])).r?.j.code, 'CODE9701')
    eq('a bystander cannot make links', hint(await rpc(4, 'ensure_claim_link', [R, 'NEW97012'])), 'forbidden')

    const li = Object.fromEntries((await ow(`select name_original n, id from expense_line_items where expense_id=$1`, [R])).map(x => [x.n, x.id]))
    // by units: the amount is worked out from the line (10.00 for 3: two beers are 6.67), and there is nowhere to send one
    let q = await rpc(3, 'set_my_receipt_claims', [R, [{ line_item_id: li.Beer, quantity: 2, amount_owed: 0.01 }]])
    ok('claim by units', !q.e, q.e?.message)
    eq('the amount is the server\'s, not the client\'s', (await ow1(`select amount_owed::float a from expense_item_claims where line_item_id=$1 and user_id=$2`, [li.Beer, U(3)])).a, 6.67)
    q = await SET(2, R, [{ line_item_id: li.Pizza, user_ids: [U(3), U(4)], amount_owed: 0 }])
    ok('claim by shares', !q.e, q.e?.message)
    eq('shares add up to the line', (await ow(`select amount_owed::float a from expense_item_claims where line_item_id=$1 order by user_id`, [li.Pizza])).map(x => x.a), [6, 6])
    const direct = await call(4, `update expense_item_claims set amount_owed = 0 where user_id = $1`, [U(4)])
    eq('a forged amount cannot be written', hint(direct), 'reload')
    q = await call(3, `select respond_to_receipt($1,'done') j`, [R])
    ok('"that\'s everything"', !q.e, q.e?.message)
    q = await call(2, `select respond_to_receipt($1,'undo') j`, [R])
    ok('the payer answers too', !q.e, q.e?.message)
    eq('a removed person cannot answer', hint(await call(28, `select respond_to_receipt($1,'done') j`, [R])), 'forbidden')
    q = await call(24, `select respond_to_receipt($1,'not_there') j`, [R])
    ok('a declined person can still say "I wasn\'t there"', !q.e, q.e?.message)

    // send, then the deadline is applied by the job (service role): the leftover beer is placed
    ok('sent to the table', !(await call(2, `select send_receipt_to_table($1,null) j`, [R])).e)
    await run(`UPDATE expenses SET claims_sent_at = now() - interval '2 days', claim_deadline = now() - interval '1 hour' WHERE id = '${R}'`)
    q = await call('svc', `select apply_receipt_deadline($1) j`, [R])
    ok('the deadline job applies the leftovers', !q.e && q.r.j.applied === true, q.e?.message ?? JSON.stringify(q.r?.j))
    eq('a closed receipt cannot be re-itemised or converted', [hint(await call(2, `select reitemize_expense($1,'{}'::jsonb,$2::jsonb,false) j`, [R, JSON.stringify(lines)])), hint(await rpc(2, 'convert_to_plain_expense', [R, {}, splits([2, 22]), (await ow1(`select updated_at::text u from expenses where id=$1`, [R])).u]))], ['claims_closed', 'claims_closed'])
    ok('the payer reopens it', !(await call(2, `select reopen_receipt_claims($1,null) j`, [R])).e)

    q = await call(2, `select reitemize_expense($1,$2::jsonb,$3::jsonb,false) j`, [R, '{}', JSON.stringify([{ ...lines[0], id: li.Beer }, line('Cake', 1, 5)])])
    ok('re-itemise (payer)', !q.e, q.e?.message)
    eq('a bystander cannot re-itemise', hint(await call(4, `select reitemize_expense($1,'{}'::jsonb,$2::jsonb,false) j`, [R, JSON.stringify(lines)])), 'forbidden')

    const at = async () => (await ow1(`select updated_at::text u from expenses where id=$1`, [R])).u
    const plain = { amount: 15, currency: 'GBP', description: 'Bistro (split evenly)', payment_date: '2026-12-20', paid_by: U(2) }
    eq('convert: refused while somebody has a claim', hint(await rpc(2, 'convert_to_plain_expense', [R, plain, splits([2, 5], [3, 10]), await at()])), 'has_claims')
    for (const u of [3, 4]) await rpc(u, 'set_my_receipt_claims', [R, [{ line_item_id: li.Beer, quantity: 0 }]])
    await run(`DELETE FROM expense_item_claims WHERE expense_id = '${R}'`)
    eq('convert: a bystander may not', hint(await rpc(4, 'convert_to_plain_expense', [R, plain, splits([2, 5], [3, 10]), await at()])), 'money_locked')
    eq('convert: an out-of-date form is refused', hint(await rpc(2, 'convert_to_plain_expense', [R, plain, splits([2, 5], [3, 10]), '2020-01-01T00:00:00Z'])), 'stale')
    eq('convert: a split that does not add up undoes everything', hint(await rpc(2, 'convert_to_plain_expense', [R, plain, splits([2, 5]), await at()])), 'splits_dont_add_up')
    eq('... items and link still there', (await ow1(`select (select count(*)::int from expense_line_items where expense_id=$1) l, (select count(*)::int from expense_allocation_links where expense_id=$1) k`, [R])), { l: 2, k: 1 })
    q = await rpc(2, 'convert_to_plain_expense', [R, plain, splits([2, 5], [3, 10]), await at()])
    ok('convert to a plain split', !q.e, q.e?.message)
    eq('... no items, no link, two splits, not itemised', (await ow1(`select (select count(*)::int from expense_line_items where expense_id=$1) l, (select count(*)::int from expense_allocation_links where expense_id=$1) k, (select count(*)::int from expense_splits where expense_id=$1) s, ai_parsed p from expenses where id=$1`, [R])), { l: 0, k: 0, s: 2, p: false })
    q = await call(2, `select reitemize_expense($1,'{}'::jsonb,$2::jsonb,false) j`, [R, JSON.stringify([line('Beer', 3, 15)])])
    ok('plain -> itemised again', !q.e && q.r.j.needs_link === true, q.e?.message)
    eq('... with a new link', (await rpc(2, 'ensure_claim_link', [R, 'NEW97013'])).r?.j.code, 'NEW97013')
  }

  // ---- delete and undo
  {
    eq('a bystander cannot delete', hint(await rpc(4, 'delete_expense', [R])), 'not_allowed')
    eq('a removed person cannot delete', hint(await rpc(28, 'delete_expense', [R])), 'not_allowed')
    eq('the payer deletes', (await rpc(2, 'delete_expense', [R])).r?.j.deleted, true)
    eq('... twice is harmless', (await rpc(2, 'delete_expense', [R])).r?.j.already, true)
    const u = await call(2, `select restore_expense($1) j`, [R])
    ok('... and it can be put back', !u.e && u.r.j.restored === true, u.e?.message)
    ok('an organiser deletes a plain expense', !(await rpc(1, 'delete_expense', [tid(11)])).e)
  }

  // ---- a booking with its expense, payments, carried-over balances
  {
    const b = await rpc(1, 'save_booking', [{ trip_id: TL, title: 'Hotel', status: 'paid', amount: 90, currency: 'GBP' }, null, { id: tid(31), expense: { paid_by: U(2), amount: 90, currency: 'GBP', description: 'Hotel', payment_date: '2026-12-20', category: 'accommodation' }, splits: splits([2, 45], [3, 45]) }, tid(30), null])
    ok('a booking saves its expense', !b.e, b.e?.message)
    const rec = await call(3, `select record_payment($1,$2,5,null,$3) j`, [TL, U(2), tid(40)])
    ok('a payment is recorded', !rec.e, rec.e?.message)
    const pid = rec.r.j.id
    eq('a bystander cannot confirm', hint(await rpc(4, 'set_payment_status', [pid, 'marked_paid', 'confirmed', {}])), 'not_allowed')
    ok('the payer cannot confirm their own', /^Payer may only mark/.test((await rpc(3, 'set_payment_status', [pid, 'marked_paid', 'confirmed', {}])).e?.message ?? ''))
    const d = await rpc(2, 'dispute_payment', [pid])
    ok('the receiver says it has not arrived', !d.e && d.r.j.changed === true && !!d.r.j.payment.receipt_disputed_at, d.e?.message)
    eq('... twice', (await rpc(2, 'dispute_payment', [pid])).r?.j.changed, false)
    eq('the payer cannot dispute', hint(await rpc(3, 'dispute_payment', [pid])), 'not_allowed')
    const c = await rpc(2, 'set_payment_status', [pid, 'marked_paid', 'confirmed', {}])
    ok('the receiver confirms', !c.e && c.r.j.changed === true && c.r.j.payment.status === 'confirmed' && c.r.j.payment.receipt_disputed_at === null, c.e?.message)
    eq('... twice', (await rpc(2, 'set_payment_status', [pid, 'marked_paid', 'confirmed', {}])).r?.j.changed, false)
    eq('a stale screen is told', hint(await rpc(3, 'set_payment_status', [pid, 'suggested', 'marked_paid', {}])), 'payment_changed')
    const p2 = tid(41)   // a suggested payment, as a freeze makes them
    await run(`INSERT INTO settlements(id,trip_id,from_user_id,to_user_id,amount,currency,status,created_by,settled_at) VALUES ('${p2}','${TL}','${U(3)}','${U(2)}',1,'GBP','suggested','${U(1)}',now())`)
    ok('mark a suggested payment paid, with a note', !(await rpc(3, 'set_payment_status', [p2, 'suggested', 'marked_paid', { payment_method: 'cash', notes: 'at the bar' }])).e)
    ok('... and take it back', !(await rpc(3, 'set_payment_status', [p2, 'marked_paid', 'suggested', {}])).e)
    ok('an organiser settles it on their behalf', !(await rpc(1, 'set_payment_status', [p2, 'suggested', 'confirmed', {}])).e)

    eq('a plain member cannot carry a balance over', hint(await rpc(3, 'add_settlement_carryover', [TL, TS, U(3), U(2), 4, 'GBP'])), 'not_allowed')
    const cy = await rpc(1, 'add_settlement_carryover', [TL, TS, U(3), U(2), 4, 'GBP']); ok('an organiser does', !cy.e, cy.e?.message)
    const cy2 = await rpc(1, 'add_settlement_carryover', [TL, TS, U(3), U(2), 4, 'GBP'])
    eq('the same call twice answers with the same row', [!cy2.e, cy2.r?.j === cy.r?.j, (await ow1(`select count(*)::int n from settlement_carryovers where source_trip_id=$1`, [TS])).n], [true, true, 1])
    eq('the same debt with another amount is refused in words', hint(await rpc(1, 'add_settlement_carryover', [TL, TS, U(3), U(2), 5, 'GBP'])), 'already_carried')
    eq('a silly amount is refused', hint(await rpc(1, 'add_settlement_carryover', [TL, TS, U(4), U(2), 1.005, 'GBP'])), 'bad_amount')
  }

  // ---- the expense's version: everything that changes what people owe moves updated_at, and reitemize_expense refuses an old one (hint stale, like save_expense)
  {
    const V = tid(70), W = tid(71)
    const stampOf = async id => (await ow1(`select updated_at::text u from expenses where id=$1`, [id])).u
    const made = await rpc(2, 'create_itemised_expense', [hdr, [line('Beer', 3, 10), line('Pizza', 1, 12)], 'CODE9770', V])
    ok('version: a receipt', !made.e, made.e?.message)
    eq('version: create answers the version that is stored', (await ow1(`select $1::timestamptz = updated_at x from expenses where id=$2`, [made.r.j.updated_at, V])).x, true)
    const lineIds = async () => Object.fromEntries((await ow(`select name_original n, id from expense_line_items where expense_id=$1`, [V])).map(x => [x.n, x.id]))
    const body = async (change = x => x) => {
      const li = await lineIds()
      return change([{ ...line('Beer', 3, 10), id: li.Beer }, { ...line('Pizza', 1, 12), id: li.Pizza }])
    }
    const re = (u, lines, at, preview = false) => call(u, `select reitemize_expense($1,'{}'::jsonb,$2::jsonb,$3,$4::timestamptz) j`, [V, JSON.stringify(lines), preview, at])
    const snap = async () => JSON.stringify([
      await ow(`select id, name_original, total_amount from expense_line_items where expense_id=$1 order by line_number`, [V]),
      await ow(`select line_item_id, user_id, amount_owed, leftover_amount from expense_item_claims where expense_id=$1 order by 1, 2`, [V]),
      await ow(`select user_id, response from expense_claim_responses where expense_id=$1 order by 1`, [V])])

    let at = await stampOf(V)
    let mine = await body()
    let q = await re(2, mine, at)
    ok('version: the current one is accepted, and the answer carries the new one', !q.e && (await ow1(`select $1::timestamptz = updated_at and updated_at > $2::timestamptz x from expenses where id=$3`, [q.r.j.updated_at, at, V])).x, q.e?.message ?? q.r.j.updated_at)
    eq('version: the used one is now stale', hint(await re(2, mine, at)), 'stale')
    eq('version: stale for a preview too', hint(await re(2, mine, at, true)), 'stale')
    at = await stampOf(V)
    q = await re(2, await body(), at, true)
    ok('version: a preview answers without a version and moves nothing', !q.e && !('updated_at' in q.r.j) && (await stampOf(V)) === at, q.e?.message)

    // each change below is made by someone else after the payer read the expense: the payer's write is refused and the change stays
    const changes = [
      ['a claim', () => rpc(3, 'set_my_receipt_claims', [V, [{ line_item_id: ids.Beer, quantity: 1 }]])],
      ['an unclaim', () => rpc(3, 'set_my_receipt_claims', [V, [{ line_item_id: ids.Beer, quantity: 0 }]])],
      ['a share set by the organiser', () => SET(1, V, [{ line_item_id: ids.Pizza, user_ids: [U(3), U(4)] }])],
      ['a "that\'s everything"', () => call(4, `select respond_to_receipt($1,'done') j`, [V])],
      ['an answer taken back', () => call(4, `select respond_to_receipt($1,'undo') j`, [V])],
      ['an "I wasn\'t there"', () => call(24, `select respond_to_receipt($1,'not_there') j`, [V])],
      ['the leftovers shared', () => call(1, `select share_receipt_leftovers($1,'payer') j`, [V])],
      ['a line added', async () => call(1, `select reitemize_expense($1,'{}'::jsonb,$2::jsonb) j`, [V, JSON.stringify([...(await body()), line('Cake', 1, 5)])])],
      ['a line re-priced', async () => call(1, `select reitemize_expense($1,'{}'::jsonb,$2::jsonb) j`, [V, JSON.stringify((await body()).map((l, i) => (i ? { ...l, unit_price: 14, subtotal: 14, total_amount: 14 } : l)))])],
      ['a line deleted', async () => call(1, `select reitemize_expense($1,'{}'::jsonb,$2::jsonb) j`, [V, JSON.stringify((await body()).slice(0, 1))])],
    ]
    let ids = {}
    for (const [what, change] of changes) {
      ids = await lineIds()
      at = await stampOf(V)
      mine = [{ ...line('Beer', 3, 10), id: ids.Beer }]
      const c = await change()
      ok(`version: ${what} goes through`, !c.e, c.e?.message)
      ok(`version: ${what} moves it`, (await ow1(`select updated_at > $1::timestamptz x from expenses where id=$2`, [at, V])).x)
      const before = await snap()
      eq(`version: after ${what} the old one is refused`, hint(await re(2, mine, at)), 'stale')
      eq(`version: ... and nothing was written (${what})`, await snap(), before)
      eq(`version: after ${what} save_expense refuses it too`, hint(await save(2, V, { description: 'Old form' }, null, at)), 'stale')
    }
    at = await stampOf(V)
    await call(4, `select respond_to_receipt($1,'done') j`, [V])
    at = await stampOf(V)
    await call(4, `select respond_to_receipt($1,'done') j`, [V])
    eq('version: the same answer given again changes nothing', await stampOf(V), at)
    const h0 = (await ow1(`select count(*)::int n from expense_history where expense_id=$1`, [V])).n
    await rpc(3, 'set_my_receipt_claims', [V, [{ line_item_id: (await lineIds()).Beer, quantity: 1 }]])
    eq('version: a claim adds no history row', (await ow1(`select count(*)::int n from expense_history where expense_id=$1`, [V])).n, h0)

    // no version (today's front end, four named arguments): accepted as before, however much changed meanwhile
    q = await call(2, `select reitemize_expense(p_expense_id => $1, p_header => '{}'::jsonb, p_lines => $2::jsonb, p_preview => false) j`, [V, JSON.stringify(await body(x => x.slice(0, 1)))])
    ok('version: left out, it behaves as before', !q.e && !!q.r.j.line_ids, q.e?.message)
    ok('version: null is the same as left out', !(await re(2, await body(x => x.slice(0, 1)), null)).e)

    // plain expenses: a split-only change by someone else moves it, and a plain -> itemised save with the old version is refused
    ok('version: a plain expense', !(await save(2, W, base, splits([2, 15], [3, 15]))).e)
    at = await stampOf(W)
    await run(`UPDATE expense_splits SET amount = amount WHERE expense_id = '${W}'`)
    eq('version: an update that changes nothing does not count', await stampOf(W), at)
    await run(`UPDATE expense_splits SET amount = CASE WHEN user_id = '${U(2)}' THEN 20 ELSE 10 END WHERE expense_id = '${W}'`)
    eq('version: a split changed -> itemising with the old version is refused', hint(await call(2, `select reitemize_expense($1,'{}'::jsonb,$2::jsonb,false,$3::timestamptz) j`, [W, JSON.stringify([line('x', 1, 30)]), at])), 'stale')
    ok('version: ... with the current one it is itemised', !(await call(2, `select reitemize_expense($1,'{}'::jsonb,$2::jsonb,false,$3::timestamptz) j`, [W, JSON.stringify([line('x', 1, 30)]), await stampOf(W)])).e)

    eq('version: one reitemize_expense, signed-in people only', (await ow1(`select count(*)::int n, bool_or(has_function_privilege('anon', oid, 'EXECUTE')) a, bool_and(has_function_privilege('authenticated', oid, 'EXECUTE')) u, bool_and(prosecdef) d from pg_proc where proname='reitemize_expense' and pronamespace='public'::regnamespace`)), { n: 1, a: false, u: true, d: true })
    for (const id of [V, W]) await rpc(2, 'delete_expense', [id])
  }

  // ---- frozen trip
  {
    await run(`UPDATE trips SET settlement_snapshot = '{}'::jsonb WHERE id = '${TL}'`)
    eq('frozen: no new receipt', hint(await rpc(3, 'create_itemised_expense', [hdr, [line('x', 1, 1)], 'CODE9799', tid(50)])), 'frozen')
    eq('frozen: no delete', hint(await rpc(2, 'delete_expense', [tid(10)])), 'frozen')
    eq('frozen: no convert', hint(await rpc(2, 'convert_to_plain_expense', [R, {}, splits([2, 15]), (await ow1(`select updated_at::text u from expenses where id=$1`, [R])).u])), 'frozen')
    eq('frozen: no new carried balance', hint(await rpc(1, 'add_settlement_carryover', [TL, TS, U(4), U(2), 2, 'GBP'])), 'frozen')
    ok('frozen: a payment can still be marked', !(await rpc(1, 'set_payment_status', [(await ow1(`select id from settlements where trip_id=$1 limit 1`, [TL])).id, 'confirmed', 'marked_paid', {}])).e)
    await run(`UPDATE trips SET settlement_snapshot = NULL WHERE id = '${TL}'`)
  }

  // ---- reading: declined keeps it, removed does not
  for (const [u, sees] of [[3, true], [24, true], [28, false], [9, false]]) {
    const n = (await as(u, `select count(*)::int n from expenses where trip_id=$1`, [TL])).rows[0].n
    ok(`person ${u} ${sees ? 'reads' : 'does not read'} the expenses`, sees ? n > 0 : n === 0, n)
  }

  // ---- DB-04: the older policies, by role x status x active
  {
    const S = tid(60), O = tid(61)
    await run(`INSERT INTO planning_sections(id,trip_id,title,section_type) VALUES ('${S}','${TL}','Where','activities');
      INSERT INTO options(id,section_id,title) VALUES ('${O}','${S}','Here');
      INSERT INTO comments(id,user_id,section_id) VALUES ('${tid(62)}','${U(28)}','${S}');
      INSERT INTO selections(id,user_id,option_id) VALUES ('${tid(63)}','${U(28)}','${O}');
      INSERT INTO reactions(id,trip_id,user_id) VALUES ('${tid(64)}','${TL}','${U(28)}');
      INSERT INTO option_votes(id,option_id,user_id) VALUES ('${tid(65)}','${O}','${U(28)}');
      UPDATE expenses SET receipt_url = '${U(28)}/r.jpg' WHERE id = '${tid(10)}';
      INSERT INTO storage.objects(bucket_id,name) VALUES ('receipts','${U(28)}/r.jpg'), ('receipts','${U(28)}/unused.jpg')`)
    // who: [person, active member, may edit the plan]
    const who = [[1, true, true], [2, true, false], [24, true, false], [28, false, false], [9, false, false]]
    for (const [u, member, editor] of who) {
      const count = async sql => (await as(u, sql)).rows.length
      eq(`person ${u}: sees sections, options, comments, selections`, [await count(`select 1 from planning_sections where id='${S}'`) > 0, await count(`select 1 from options where id='${O}'`) > 0, await count(`select 1 from comments where id='${tid(62)}'`) > 0, await count(`select 1 from selections where id='${tid(63)}'`) > 0], [member, member, member, member])
      eq(`person ${u}: comments`, !(await call(u, `insert into comments(user_id,section_id) values ($1,$2)`, [U(u), S])).e, member)
      eq(`person ${u}: comments on an option`, !(await call(u, `insert into comments(user_id,option_id) values ($1,$2)`, [U(u), O])).e, member)
      eq(`person ${u}: picks a choice`, !(await call(u, `insert into selections(user_id,option_id) values ($1,$2)`, [U(u), O])).e, member)
      eq(`person ${u}: adds a question`, !(await call(u, `insert into planning_sections(trip_id,title,section_type) values ($1,'q','activities')`, [TL])).e, editor)
      eq(`person ${u}: adds an option`, !(await call(u, `insert into options(section_id,title) values ($1,'o')`, [S])).e, editor)
      eq(`person ${u}: reads the receipt file of the trip`, await count(`select 1 from storage.objects where name='${U(28)}/r.jpg'`) > 0, member)
    }
    ok('the trip creator (not on the roster) can still add a question', !(await call(11, `insert into planning_sections(trip_id,title,section_type) values ($1,'by creator','activities')`, [TL])).e)
    await run(`INSERT INTO trip_participants(trip_id,user_id,role,active) VALUES ('${TL}','${U(11)}','organizer',false)`)
    ok('... but not once taken off the trip', /row-level security/.test((await call(11, `insert into planning_sections(trip_id,title,section_type) values ($1,'by removed creator','activities')`, [TL])).e?.message ?? ''))
    await run(`DELETE FROM trip_participants WHERE trip_id='${TL}' AND user_id='${U(11)}'`)
    const del = async sql => (await as(28, sql + ' returning 1')).rows.length
    eq('the removed person cannot delete their old comment, choice, reaction or vote', [await del(`delete from comments where id='${tid(62)}'`), await del(`delete from selections where id='${tid(63)}'`), await del(`delete from reactions where id='${tid(64)}'`), await del(`delete from option_votes where id='${tid(65)}'`)], [0, 0, 0, 0])
    eq('... nor a receipt file an expense of the trip uses', await del(`delete from storage.objects where name='${U(28)}/r.jpg'`), 0)
    await run(`CREATE POLICY t7_own_files ON storage.objects FOR SELECT TO authenticated USING ((storage.foldername(name))[1] = auth.uid()::text)`)
    eq('... but their own unused upload, yes', await del(`delete from storage.objects where name='${U(28)}/unused.jpg'`), 1)
    await run(`DROP POLICY t7_own_files ON storage.objects`)
    // an organiser's direct delete of an option still clears expenses.option_id (a cascade runs as the table owner)
    await run(`ALTER TABLE expenses ADD CONSTRAINT t7_option_fk FOREIGN KEY (option_id) REFERENCES options(id) ON DELETE SET NULL NOT VALID`)
    await run(`UPDATE expenses SET option_id = '${O}' WHERE id = '${tid(10)}'`)
    const od = await call(1, `delete from options where id=$1 returning id`, [O])
    ok('an organiser deletes an option an expense points at', !od.e && !!od.r, od.e?.message)
    eq('... and the expense lets go of it', (await ow1(`select option_id from expenses where id=$1`, [tid(10)])).option_id, null)
    await run(`ALTER TABLE expenses DROP CONSTRAINT t7_option_fk`)
  }

  // ---- grants
  {
    const priv = async f => ow1(`select has_function_privilege('anon',$1,'EXECUTE') a, has_function_privilege('authenticated',$1,'EXECUTE') u`, ['public.' + f])
    for (const f of ['create_itemised_expense(jsonb,jsonb,text,uuid)', 'ensure_claim_link(uuid,text)', 'convert_to_plain_expense(uuid,jsonb,jsonb,timestamptz)', 'delete_expense(uuid)', 'set_payment_status(uuid,text,text,jsonb)', 'dispute_payment(uuid)', 'add_settlement_carryover(uuid,uuid,uuid,uuid,numeric,text)'])
      eq(`privileges: ${f.split('(')[0]}`, await priv(f), { a: false, u: true })
    eq('privileges: the helpers', [await priv('_removed_from_trip(uuid,uuid)'), await priv('refuse_direct_money_write()')], [{ a: false, u: false }, { a: false, u: false }])
  }

  // ---- rollback: direct writes and the old policies come back; then the migrations apply again
  {
    eq('rollback B', await tryRun(fs.readFileSync(path.join(ROOT, 'supabase/rehearsal/20261223160000_money_lockdown_rollback.sql'), 'utf8')), null)
    ok('... a direct write works again', !(await call(1, `update expenses set description = description where id=$1 returning id`, [tid(10)])).e)
    ok('... the old policies are back', !!(await havePolicy('expenses', 'Participants can update trip expenses')) && !!(await havePolicy('settlements', 'Participants can create settlements')))
    await run(`SET money_lockdown.rehearsal = 'on'`)
    eq('... and B applies again', await tryRun(MIGB), null)
    await run(`RESET money_lockdown.rehearsal`)
    await run(`DELETE FROM client_direct_writes`)
  }
}
