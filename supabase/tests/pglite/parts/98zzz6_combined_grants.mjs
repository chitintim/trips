// ======================================================================================================================================
// COMBINED STATE (integration): every migration of both releases has now been applied on this one database, in the order they go on live (the parts above are
// named so they sort that way: wave 1 B, C, H, E, D, then 20261222090000 to 20261222180000). B's grant lists cannot know the functions the later migrations create,
// so each of those ends with its own grants. This part proves the end state.
// ======================================================================================================================================
{
  const ow = async (sql, params) => { await jwt(null); return (await db.query(sql, params)).rows }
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
    // names first created by a third-release migration (20261223…) do not exist yet here; 98zzz9_third_release.mjs checks every name at the end
    const third = new Set([...FOURTH_NEW, ...fs.readdirSync(M).filter(f => f.startsWith('20261223')).flatMap(f => [...fs.readFileSync(M + f, 'utf8').matchAll(/CREATE (?:OR REPLACE )?FUNCTION\s+public\.(\w+)/gi)].map(m => m[1]))])
    const lacking = []
    for (const r of rpcs.src) { if ([...anonL, ...authL].includes(r) || (third.has(r) && !(await roleOk(r, 'authenticated')).n)) continue   // on B's lists: checked by 98zz (several are live-only and absent from this stub)
      const f = await roleOk(r, 'authenticated'); if (!f.n || !f.x) lacking.push(r) }
    eq('combined: every RPC the web app calls exists and is granted to signed-in people', lacking, [])
    const lackingEdge = []
    for (const r of rpcs.functions) { if ([...anonL, ...authL, ...svcL].includes(r) || (third.has(r) && !(await roleOk(r, 'service_role')).n)) continue
      const f = await roleOk(r, 'service_role'); if (!f.n || !f.x) lackingEdge.push(r) }
    eq('combined: every RPC an edge function calls exists and is granted to the service role', lackingEdge, []) }
  const scratch = n => /^(scratch|tst_|_t_|test_|h_)/.test(n)
  const real = fns.filter(f => !scratch(f.n))
  eq('combined: no function is open to PUBLIC', real.filter(f => f.pub).map(f => f.n).sort(), [])
  eq('combined: only the four sign-up functions and health_ping are open to anon', real.filter(f => f.a).map(f => f.n).sort(), [...anonL, 'health_ping'].filter(n => real.some(f => f.n === n)).sort())
  ok('combined: health_ping exists and is open to anon', real.some(f => f.n === 'health_ping' && f.a))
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
      ...['090000_api_surface', '100000_ai_budget', '110000_time_zones', '120000_save_expense', '130000_ledger_v2'].map(n => `supabase/rehearsal/20261221${n}_rollback.sql`),
      ...['090000_atomic_creates', '100000_admin_health', '110000_questions_one_scope_rule', '120000_plan_apply', '130000_dashboard_rpc', '140000_people_waitlist_invites', '150000_reminders', '180000_money_ux'].map(n => `supabase/migrations/20261222${n}.sql`)]
    const slow = files.filter(f => { const head = R(f).split('\n').slice(0, 14).join('\n'); return !/SET LOCAL lock_timeout = '\d+s';/.test(head) || !/SET LOCAL statement_timeout = '\d+s';/.test(head) })
    eq('DB-09: every wave-1 migration, rehearsal and rollback sets SET LOCAL lock_timeout and statement_timeout at the top', slow, [])
    eq('DB-09: and the files that open a transaction do it BEFORE the timeouts (SET LOCAL needs one)', files.filter(f => /^BEGIN;/m.test(R(f).split('\n').slice(0, 14).join('\n')) && R(f).search(/^BEGIN;/m) > R(f).search(/SET LOCAL lock_timeout/)), []) }
}
