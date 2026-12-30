// ======================================================================================================================================
// PROPOSAL DOORS (20261230150000_proposal_doors_for_people_on_the_trip): the person who asked for a suggestion acts on it only while they are on the trip. On the live-shaped database
// after every round-4 migration, with the pre-flight, the rehearsal and the rollback.
// ======================================================================================================================================
{
  const live = await import('../../lib/liveDb.mjs')
  const { HOTFIX_AT } = await import('../../lib/hotfixAt.mjs')
  const file = f => fs.readFileSync(path.join(ROOT, 'supabase', f), 'utf8')
  const NAME = '20261230150000_proposal_doors_for_people_on_the_trip'
  const { db: d, problems } = await live.buildLiveDb()
  eq('proposal doors: the live-shaped database builds', problems, [])
  const reset = () => d.exec('RESET ROLE; SET search_path = public, extensions')
  const run = async sql => { try { await d.exec(`BEGIN;\n${sql}\n;COMMIT;`); await reset(); return null } catch (e) { await d.exec('ROLLBACK').catch(() => {}); await reset(); return e.message } }
  for (const f of live.migrations().filter(f => f.slice(0, 14) > live.LIVE_NEWEST && f.slice(0, 14) < NAME.slice(0, 14) && !f.includes('lockdown'))) {
    eq(`proposal doors: ${f} applies`, await run((f.startsWith('20261224130000') ? HOTFIX_AT : '') + file('migrations/' + f)), null)
  }
  const claims = async uid => {
    const c = uid ? { sub: uid, role: 'authenticated' } : null
    await d.query(`select set_config('request.jwt.claims', $1, false), set_config('request.jwt.claim.sub', $2, false), set_config('request.jwt.claim.role', $3, false)`, [c ? JSON.stringify(c) : '', c?.sub ?? '', c?.role ?? ''])
  }
  const own = async (sql, p) => { await reset(); await claims(null); return (await d.query(sql, p)).rows }
  const as = async (uid, sql, p) => {
    await reset(); await claims(uid); await d.exec('SET ROLE authenticated')
    try { return (await d.query(sql, p)).rows[0].j } catch (e) { return e.hint || e.message } finally { await reset(); await claims(null) }
  }
  // O organises, A asks for a suggestion, X is only on the trip
  const [O, A, X] = [U(201), U(202), U(203)]
  const T = '10000000-0000-0000-0000-000000300001'
  await own(`insert into trips(id,name,location,created_by,base_currency,start_date,end_date) values ($1,'doors','x',$2,'GBP',current_date+30,current_date+33)`, [T, O])
  const be = async (u, role, active = true) => eq(`proposal doors: set-up ${role} ${active}`, await run(`select set_config('app.trip_lifecycle', '1', true); insert into public.trip_participants(trip_id,user_id,role,active) values ('${T}','${u}','${role}',${active}) on conflict (trip_id,user_id) do update set role = excluded.role, active = excluded.active;`), null)
  await be(O, 'organizer'); await be(A, 'participant'); await be(X, 'participant')
  const fresh = async () => (await own(`insert into ai_proposals(trip_id,created_by,actions) values ($1,$2,'[]'::jsonb) returning id::text`, [T, A]))[0].id
  const doors = async who => {
    const p = await fresh()
    await own(`update ai_proposals set applied_keys = '{}'::jsonb where id = $1`, [p])
    return [await as(who, `select claim_proposal_action($1,'a') j`, [p]), await as(who, `select record_proposal_created($1,'a',gen_random_uuid()) j`, [p]), await as(who, `select release_proposal_action($1,'b') j`, [p])]
  }
  const open_ = v => v.every(x => typeof x === 'boolean')
  const shut = ['not_allowed', 'not_allowed', 'not_allowed']
  const preflight = async () => (await own(file(`rehearsal/${NAME}_preflight.sql`).replace(/^--.*$/gm, '').split(';')[0]))[0].known

  await be(A, 'participant', false)
  ok('proposal doors: BEFORE: somebody who left could still act on their own', open_(await doors(A)))
  eq('proposal doors: pre-flight before', await preflight(), true)
  await be(A, 'participant')
  {
    const said = await run(file(`rehearsal/${NAME}_rehearsal.sql`).replace(/^BEGIN;$/m, '').replace(/^ROLLBACK;$/m, ''))
    ok('proposal doors: the rehearsal passes', /REHEARSAL PASS \(\d+ steps, 0 failed\)/.test(said ?? ''), said)
  }
  eq('proposal doors: applies', await run(file(`migrations/${NAME}.sql`)), null)
  eq('proposal doors: applies again', await run(file(`migrations/${NAME}.sql`)), null)
  eq('proposal doors: pre-flight after', await preflight(), true)
  ok('proposal doors: the asker on the trip', open_(await doors(A)))
  ok('proposal doors: an organiser', open_(await doors(O)))
  ok('proposal doors: the site admin', open_(await doors(live.ADMIN)))
  eq('proposal doors: somebody else on the trip', await doors(X), shut)
  await be(A, 'participant', false)
  eq('proposal doors: the asker who left', await doors(A), shut)
  await be(A, 'organizer', false)
  eq('proposal doors: the asker, an organiser taken off', await doors(A), shut)
  const roll = async () => { try { await d.exec(file(`rehearsal/${NAME}_rollback.sql`)); await reset(); return null } catch (x) { await d.exec('ROLLBACK').catch(() => {}); await reset(); return x.message } }
  eq('proposal doors: rollback', await roll(), null)
  eq('proposal doors: rollback again', await roll(), null)
  ok('proposal doors: rolled back, the old rule', open_(await doors(A)))
  eq('proposal doors: and applies after it', await run(file(`migrations/${NAME}.sql`)), null)
  await d.close?.()
}
