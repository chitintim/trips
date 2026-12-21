// ======================================================================================================================================
// WAVE 1 COMBINED STATE (integration): the five wave-1 migrations have now been applied in their LIVE order on this one database
// (B 20261221090000 api surface, then C ai budget, H time zones, E save expense, D ledger v2: the parts above are named so they sort in that order).
// B's grant lists cannot know the functions the later four create, so each of those migrations ends with its own grants. This part proves the end state.
// ======================================================================================================================================
{
  const ow = async (sql, params) => { await jwt(null); return (await db.query(sql, params)).rows }
  // D (ledger v2) runs last in the live order. Its own part uses a separate database, so apply it here on top of B, C, H and E: its guard block must still pass and its grants must close its own functions.
  { let m = null
    try { await jwt(null); await db.exec(fs.readFileSync(M + '20261221130000_ledger_v2.sql', 'utf8')) } catch (e) { m = e.message }
    ok('combined: the ledger migration applies on top of the API surface, AI budget, time zone and save-expense migrations', m === null, m?.slice(0, 400)) }
  const migB = fs.readFileSync(M + '20261221090000_api_surface_hardening.sql', 'utf8')
  const list = name => { const m = new RegExp(`v_${name} text\\[\\] := ARRAY\\[([^\\]]*)\\]`).exec(migB); return [...m[1].matchAll(/'([^']+)'/g)].map(x => x[1]) }
  const anonL = list('anon'), authL = list('auth'), svcL = list('svc'), trigL = list('trig')
  const listed = new Set([...anonL, ...authL, ...svcL, ...trigL])
  const fns = await ow(`select p.proname n, p.prokind k, has_function_privilege('anon', p.oid, 'EXECUTE') a, has_function_privilege('authenticated', p.oid, 'EXECUTE') u, has_function_privilege('service_role', p.oid, 'EXECUTE') s,
    exists (select 1 from pg_proc p2, aclexplode(coalesce(p2.proacl, acldefault('f', p2.proowner))) x where p2.oid = p.oid and x.grantee = 0 and x.privilege_type = 'EXECUTE') pub, p.prorettype = 'trigger'::regtype trig
    from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')`)
  // every RPC the app and the edge functions call exists now and is granted to the role that calls it (the two checks 98zz_api_surface.mjs could only do for names that existed when it ran)
  { const rpcs = JSON.parse(fs.readFileSync(path.join(ROOT, 'supabase/tests/lib/client-rpcs.json'), 'utf8'))
    const roleOk = async (name, role) => (await ow(`select count(*)::int n, coalesce(bool_and(has_function_privilege($2, p.oid, 'EXECUTE')), false) x from pg_proc p where p.pronamespace='public'::regnamespace and p.proname=$1`, [name, role]))[0]
    const lacking = []
    for (const r of rpcs.src) { if ([...anonL, ...authL].includes(r)) continue   // on B's lists: checked by 98zz (several are live-only and absent from this stub)
      const f = await roleOk(r, 'authenticated'); if (!f.n || !f.x) lacking.push(r) }
    eq('combined: every RPC the web app calls exists and is granted to signed-in people', lacking, [])
    const lackingEdge = []
    for (const r of rpcs.functions) { if ([...anonL, ...authL, ...svcL].includes(r)) continue
      const f = await roleOk(r, 'service_role'); if (!f.n || !f.x) lackingEdge.push(r) }
    eq('combined: every RPC an edge function calls exists and is granted to the service role', lackingEdge, []) }
  const scratch = n => /^(scratch|tst_|_t_|test_|h_)/.test(n)
  const real = fns.filter(f => !scratch(f.n))
  eq('combined: no function is open to PUBLIC', real.filter(f => f.pub).map(f => f.n).sort(), [])
  eq('combined: only the four sign-up functions are open to anon', real.filter(f => f.a).map(f => f.n).sort(), [...anonL].filter(n => real.some(f => f.n === n)).sort())
  eq('combined: no trigger function is callable through the API', real.filter(f => f.trig && (f.a || f.u)).map(f => f.n).sort(), [])
  // the functions later migrations created, and where they ended up
  const later = real.filter(f => !listed.has(f.n)).map(f => `${f.n}:${f.a ? 'anon+' : ''}${f.u ? 'auth' : 'no-auth'}${f.s ? '+svc' : ''}`).sort()
  console.log('combined: functions not on B\'s lists (they carry the grants of the migration that made them):', later.join(' '))
  const called = await ow(`select distinct p.proname n, has_function_privilege('authenticated', p.oid, 'EXECUTE') u
    from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and (
      exists (select 1 from pg_policy pol where pg_get_expr(pol.polqual, pol.polrelid) ~ ('\\m' || p.proname || '\\(') or pg_get_expr(pol.polwithcheck, pol.polrelid) ~ ('\\m' || p.proname || '\\('))
      or exists (select 1 from pg_trigger t join pg_proc tf on tf.oid = t.tgfoid where not t.tgisinternal and tf.prosecdef is false and tf.prosrc ~ ('\\m' || p.proname || '\\(') ))`)
  eq('combined: every function a policy or an invoker trigger calls is open to signed-in people', called.filter(f => !f.u).map(f => f.n).sort(), [])
  // DB-09: every wave-1 migration, rehearsal and rollback fails fast instead of queueing for its locks (the runbook runs them one at a time, at a quiet hour)
  { const R = f => fs.readFileSync(path.join(ROOT, f), 'utf8')
    const files = [...['090000_api_surface_hardening', '100000_ai_budget', '110000_time_zones', '120000_save_expense', '130000_ledger_v2'].map(n => `supabase/migrations/20261221${n}.sql`),
      ...['090000_api_surface', '100000_ai_budget', '110000_time_zones', '120000_save_expense', '130000_ledger_v2'].map(n => `supabase/rehearsal/20261221${n}_rehearsal.sql`),
      ...['090000_api_surface', '100000_ai_budget', '110000_time_zones', '120000_save_expense', '130000_ledger_v2'].map(n => `supabase/rehearsal/20261221${n}_rollback.sql`)]
    const slow = files.filter(f => { const head = R(f).split('\n').slice(0, 14).join('\n'); return !/SET LOCAL lock_timeout = '\d+s';/.test(head) || !/SET LOCAL statement_timeout = '\d+s';/.test(head) })
    eq('DB-09: every wave-1 migration, rehearsal and rollback sets SET LOCAL lock_timeout and statement_timeout at the top', slow, [])
    eq('DB-09: and the files that open a transaction do it BEFORE the timeouts (SET LOCAL needs one)', files.filter(f => /^BEGIN;/m.test(R(f).split('\n').slice(0, 14).join('\n')) && R(f).search(/^BEGIN;/m) > R(f).search(/SET LOCAL lock_timeout/)), []) }
}
