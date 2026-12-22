// ======================================================================================================================================
// PAYMENT HANDLES (20261223130000, T5): who may read and write them, the per-field allow-list (the SAME cases the TypeScript check runs), the changed_at stamp,
// the rehearsal (rolls back) and the rollback file. Runs after the second release and BEFORE the combined-grants part, so that part checks these grants too.
// ======================================================================================================================================
{
  const MIGH = M + '20261223130000_payment_handles.sql'
  const R = f => fs.readFileSync(path.join(ROOT, 'supabase/rehearsal/20261223130000_payment_handles_' + f + '.sql'), 'utf8')
  const cases = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/features/expenses/settle-up/pay/handleCases.json'), 'utf8'))
  const own = async (sql, params) => { await jwt(null); return (await db.query(sql, params)).rows }
  const ownx = async sql => { await jwt(null); return db.exec(sql) }
  const P = n => U(5500 + n)   // 1 payer, 2 payee, 3 stranger (own trip), 4 inactive on the shared trip
  const TRIP = '10000000-0000-0000-0000-000000005501', OTHER = '10000000-0000-0000-0000-000000005502'
  // the data-rights part made a stand-in table (that migration goes in first on live and only deletes from it if it is there): the real one replaces it
  await ownx(`DROP TABLE IF EXISTS payment_handles`)
  await ownx(`ALTER TABLE users ADD COLUMN IF NOT EXISTS payment_details jsonb`)
  // live lets a person update their own users row (the old free-text save)
  await ownx(`GRANT SELECT, UPDATE ON users TO authenticated;
    DROP POLICY IF EXISTS t5_own_update ON users; CREATE POLICY t5_own_update ON users FOR UPDATE TO authenticated USING (id = auth.uid()) WITH CHECK (id = auth.uid())`)
  for (const n of [1, 2, 3, 4]) await own(`insert into users(id, full_name) values ($1,$2)`, [P(n), 'Pay ' + n])
  await own(`insert into trips(id,name,created_by,base_currency,location) values ($1,'Pay trip',$2,'GBP','x'), ($3,'Other trip',$4,'GBP','x')`, [TRIP, P(1), OTHER, P(3)])
  await own(`insert into trip_participants(trip_id,user_id,role,active) values ($1,$2,'organizer',true),($1,$3,'participant',true),($1,$4,'participant',false),($5,$6,'organizer',true)`, [TRIP, P(1), P(2), P(4), OTHER, P(3)])

  // ---- the rehearsal, before the migration is applied: PASS, and nothing left behind
  await own(`insert into trips(id,name,created_by,base_currency,location) values ('be551bc4-a524-4b6a-a0c9-b74a7168ced4','TEST payment email - delete me',$1,'GBP','nowhere') on conflict (id) do nothing`, [P(1)])
  const exists = async () => (await own(`select to_regclass('public.payment_handles') is not null t, (select count(*)::int from trip_participants) n, (select count(*)::int from users where payment_details is not null) d`))[0]
  const before = await exists()
  let msg = null
  try { await jwt(null); await db.exec(R('rehearsal')) } catch (e) { msg = e.message }
  try { await db.exec('ROLLBACK') } catch {}
  ok('pay handles: the rehearsal reports PASS', !!msg && msg.startsWith('REHEARSAL PASS'), msg)
  eq('pay handles: the rehearsal left nothing behind', await exists(), before)

  await ownx('begin; ' + fs.readFileSync(MIGH, 'utf8') + '; commit;')
  await ownx('begin; ' + fs.readFileSync(MIGH, 'utf8') + '; commit;')   // re-runnable

  // ---- the allow-list: SQL and TypeScript agree
  const valid = async h => (await own(`select public.payment_handles_valid($1::jsonb) v`, [JSON.stringify(h)]))[0].v
  const wrongValid = [], wrongInvalid = []
  for (const c of cases.valid) if (!(await valid(c))) wrongValid.push(c)
  for (const c of cases.invalid) if (await valid(c)) wrongInvalid.push(c)
  eq('pay handles: every valid case passes in SQL', wrongValid, [])
  eq('pay handles: every invalid case is refused in SQL', wrongInvalid, [])
  eq('pay handles: not an object is refused', [await valid([]), await valid('x')], [false, false])

  const save = (u, h) => call(u, `select set_payment_handles($1::jsonb) j`, [JSON.stringify(h)])
  const seen = async (u, of) => (await as(u, `select handles from payment_handles where user_id = $1`, [of])).rows.length
  ok('pay handles: the payee saves their own', !(await save(5502, { monzo: 'sam' })).e)
  eq('pay handles: a co-participant reads them', await seen(5501, P(2)), 1)
  eq('pay handles: a stranger does not', await seen(5503, P(2)), 0)
  eq('pay handles: a person removed from the trip does not', await seen(5504, P(2)), 0)
  await own(`update trip_participants set active=false where trip_id=$1 and user_id=$2`, [TRIP, P(2)])
  eq('pay handles: hidden once the payee is removed', await seen(5501, P(2)), 0)
  eq('pay handles: the payee still reads their own', await seen(5502, P(2)), 1)
  await own(`update trip_participants set active=true where trip_id=$1 and user_id=$2`, [TRIP, P(2)])
  await fails('pay handles: anon cannot read', 'anon', `select * from payment_handles`, [], { code: '42501' })
  await fails('pay handles: anon cannot save', 'anon', `select set_payment_handles('{}'::jsonb)`, [], { code: '42501' })
  await fails('pay handles: no direct insert', 5501, `insert into payment_handles(user_id, handles) values ($1, '{}')`, [P(1)], { code: '42501' })
  await fails('pay handles: no direct update (timestamps cannot be forged)', 5502, `update payment_handles set changed_at = now() - interval '1 year'`, [], { code: '42501' })
  await fails('pay handles: no delete', 5502, `delete from payment_handles`, [], { code: '42501' })
  await fails('pay handles: a bad handle is refused', 5502, `select set_payment_handles('{"wise":"https://evil.test/pay/x"}'::jsonb)`, [], { hint: 'bad_handles' })

  const times = async () => (await own(`select added_at = changed_at first, changed_at > now() - interval '1 minute' recent from payment_handles where user_id=$1`, [P(2)]))[0]
  const age = () => own(`update payment_handles set added_at = now() - interval '9 days', changed_at = now() - interval '9 days' where user_id=$1`, [P(2)])
  await age(); await save(5502, { monzo: 'sam' })
  eq('pay handles: saving the same again does not count as a change', await times(), { first: true, recent: false })
  await save(5502, { monzo: 'sam2' })
  eq('pay handles: a change moves changed_at and keeps added_at', await times(), { first: false, recent: true })
  await age(); ok('pay handles: the free text is saved as before', !(await call(5502, `update users set payment_details = '{"rails":[],"notes":"cash"}'::jsonb where id = $1`, [P(2)])).e)
  eq('pay handles: a free-text change moves changed_at too', await times(), { first: false, recent: true })
  await call(5501, `update users set payment_details = '{"rails":[],"notes":"new"}'::jsonb where id = $1`, [P(1)])
  eq('pay handles: a first free text counts as added', (await own(`select added_at = changed_at first, handles = '{}'::jsonb empty from payment_handles where user_id=$1`, [P(1)]))[0], { first: true, empty: true })

  // ---- rollback, then back to applied for the combined-grants part
  await jwt(null); await db.exec(R('rollback'))
  eq('pay handles: rollback removes the table and functions', (await own(`select to_regclass('public.payment_handles') is null t, (select count(*)::int from pg_proc where proname in ('set_payment_handles','payment_handles_valid','shares_active_trip_with','note_payment_details_change')) n`))[0], { t: true, n: 0 })
  eq('pay handles: rollback keeps the free text', (await own(`select count(*)::int n from users where id = $1 and payment_details->>'notes' = 'cash'`, [P(2)]))[0].n, 1)
  await ownx('begin; ' + fs.readFileSync(MIGH, 'utf8') + '; commit;')
}
