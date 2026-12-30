// ======================================================================================================================================
// EXPENSE CHANGES IN THE ACTIVITY FEED (20261230120000), through the app's own functions on the live-shaped database: one line per edit or delete, the name and
// nothing else, none for the system or for bookkeeping, and read only by active members. The rehearsal is run by the livethird suite.
// ======================================================================================================================================
{
  const live = await import('../../lib/liveDb.mjs')
  const { HOTFIX_AT } = await import('../../lib/hotfixAt.mjs')
  const { db: d, problems } = await live.buildLiveDb()
  eq('expense activity: the live-shaped database builds', problems, [])
  const MIGA = '20261230120000_expense_changes_in_activity.sql'
  const file = f => fs.readFileSync(path.join(ROOT, 'supabase', f), 'utf8')
  const reset = () => d.exec('RESET ROLE; SET search_path = public, extensions')
  const run = async sql => { try { await d.exec(`BEGIN;\n${sql}\n;COMMIT;`); await reset(); return null } catch (e) { await d.exec('ROLLBACK').catch(() => {}); await reset(); return e.message } }
  for (const f of live.migrations().filter(f => f.slice(0, 14) > live.LIVE_NEWEST && f.slice(0, 14) < MIGA.slice(0, 14) && !f.includes('lockdown'))) {
    eq(`expense activity: ${f} applies`, await run((f.startsWith('20261224130000') ? HOTFIX_AT : '') + file('migrations/' + f)), null)
  }
  const claims = async uid => {
    const c = uid ? { sub: uid, role: 'authenticated' } : null
    await d.query(`select set_config('request.jwt.claims', $1, false), set_config('request.jwt.claim.sub', $2, false), set_config('request.jwt.claim.role', $3, false)`, [c ? JSON.stringify(c) : '', c?.sub ?? '', c?.role ?? ''])
  }
  const own = async (sql, p) => { await reset(); await claims(null); return (await d.query(sql, p)).rows }
  const as = async (uid, sql, p) => {
    await reset(); await claims(uid); await d.exec('SET ROLE authenticated')
    try { return { rows: (await d.query(sql, p)).rows } } catch (e) { return { e: e.hint || e.message } } finally { await reset(); await claims(null) }
  }
  const [A, B, C, X] = [U(201), U(202), U(203), U(204)]
  const T = '10000000-0000-0000-0000-000000240001', Q = '10000000-0000-0000-0000-000000240002'
  await own(`insert into trips(id,name,location,created_by,base_currency,start_date,end_date) values ($1,'activity','x',$2,'GBP',current_date+30,current_date+33)`, [T, A])
  for (const [u, role] of [[A, 'organizer'], [B, 'participant'], [C, 'participant']]) await own(`insert into trip_participants(trip_id,user_id,role) values ($1,$2,$3) on conflict (trip_id,user_id) do update set role = excluded.role`, [T, u, role])
  // lines written before the migration: a new question, and an idea added to it
  await own(`insert into planning_sections(id,trip_id,section_type,title) values ($1,$2,'accommodation','Where to eat?')`, [Q, T])
  for (const label of ['Where to eat?', 'Noodle bar']) await own(`insert into activity_feed(trip_id,actor,verb,entity) values ($1,$2,'option_added',$3)`, [T, A, JSON.stringify({ type: 'section', id: Q, label })])

  eq('expense activity: applies', await run(file('migrations/' + MIGA)), null)
  eq('expense activity: applies again', await run(file('migrations/' + MIGA)), null)
  eq('expense activity: only the new question is marked', (await own(`select entity->>'label' l, metadata->>'question' q from activity_feed where trip_id=$1 and verb='option_added' order by 1`, [T])), [{ l: 'Noodle bar', q: null }, { l: 'Where to eat?', q: 'true' }])

  const E = crypto.randomUUID()
  const head = { trip_id: T, paid_by: B, amount: 30, currency: 'GBP', description: 'Lunch', category: 'food', payment_date: '2027-01-02', participant_ids: [A, B], fx_rate: 1, base_currency_amount: 30, rate_source: 'same_currency' }
  const split = (a, b) => [{ user_id: A, amount: a, split_type: 'custom', base_currency_amount: a }, { user_id: B, amount: b, split_type: 'custom', base_currency_amount: b }]
  const stamp = async () => (await own('select updated_at::text s from expenses where id=$1', [E]))[0]?.s ?? null
  const save = async (who, h, splits) => as(who, 'select public.save_expense($1,$2,$3,$4::timestamptz)', [JSON.stringify(h), splits ? JSON.stringify(splits) : null, E, await stamp()])
  const lines = async () => (await own(`select verb, actor, entity, metadata from activity_feed where entity->>'id'=$1 order by created_at, id`, [E]))
  const count = async verb => (await lines()).filter(l => l.verb === verb).length

  eq('expense activity: the save that creates it', (await save(B, head, split(15, 15))).e, undefined)
  eq('expense activity: creating writes no edit or delete line', await lines(), [])
  eq('expense activity: an edit', (await save(B, { ...head, description: 'Long lunch' }, split(15, 15))).e, undefined)
  eq('expense activity: one line, the name and nothing else', await lines(), [{ verb: 'expense_edited', actor: B, entity: { id: E, type: 'expense', label: 'Long lunch' }, metadata: {} }])
  eq('expense activity: a split-only edit', (await save(A, { ...head, description: 'Long lunch' }, split(10, 20))).e, undefined)
  eq('expense activity: is a line of its own', await count('expense_edited'), 2)
  eq('expense activity: saving with nothing changed', (await save(A, { ...head, description: 'Long lunch' }, split(10, 20))).e, undefined)
  eq('expense activity: writes nothing', await count('expense_edited'), 2)
  await own('update expenses set amount = 31 where id = $1', [E])
  eq('expense activity: the system\'s own change writes nothing', await count('expense_edited'), 2)
  await run(`select set_config('request.jwt.claim.sub', '${B}', true); update public.expenses set claims_sent_at = now() where id = '${E}';`)
  eq('expense activity: bookkeeping writes nothing', await count('expense_edited'), 2)
  await run(`select set_config('request.jwt.claim.sub', '${B}', true);
    update public.expenses set description = 'Lunch' where id = '${E}';
    insert into public.activity_feed(trip_id, actor, verb, entity) values ('${T}', '${B}', 'expense_reitemised', jsonb_build_object('type', 'expense', 'id', '${E}'));`)
  eq('expense activity: a change that writes its own line is not said twice', [await count('expense_edited'), await count('expense_reitemised')], [2, 1])

  eq('expense activity: delete', (await as(A, 'select public.delete_expense($1)', [E])).e, undefined)
  eq('expense activity: the delete line', (await lines()).filter(l => l.verb === 'expense_deleted'), [{ verb: 'expense_deleted', actor: A, entity: { id: E, type: 'expense', label: 'Lunch' }, metadata: {} }])
  eq('expense activity: put back', (await as(A, 'select public.restore_expense($1)', [E])).e, undefined)
  eq('expense activity: the put-back line, and no edit line with it', [(await lines()).filter(l => l.metadata?.restored === true).length, await count('expense_edited')], [1, 2])

  const seen = async who => (await as(who, `select count(*)::int n from activity_feed where trip_id=$1 and entity->>'type'='expense'`, [T])).rows?.[0]?.n
  const all = await seen(B)
  ok('expense activity: a member reads the expense lines', all >= 5, all)
  eq('expense activity: a stranger reads none', await seen(X), 0)
  await own('update trip_participants set active = false where trip_id=$1 and user_id=$2', [T, A])
  eq('expense activity: the creator, no longer on the trip, reads none', await seen(A), 0)
  eq('expense activity: nor any other line (having made the trip grants nothing, 20261230090000)', (await as(A, `select count(*)::int n from activity_feed where trip_id=$1 and verb='option_added'`, [T])).rows?.[0]?.n, 0)

  eq('expense activity: rollback', await (async () => { try { await d.exec(file('rehearsal/' + MIGA.replace('.sql', '_rollback.sql'))); await reset(); return null } catch (e) { return e.message } })(), null)
  eq('expense activity: and applies after it', await run(file('migrations/' + MIGA)), null)
  await d.close?.()
}
