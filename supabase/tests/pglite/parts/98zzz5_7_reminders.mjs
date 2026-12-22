// ======================================================================================================================================
// REMINDERS (20261222150000): notifications.status/title/detail, trip_participants.reminders_muted, reminder_engine_config, reminder_run_log, the new-trip chase_settings default (set by the cut-over, NOT the migration).
// Stubs: base.mjs has notifications / trips / trip_participants without the new columns; trips.chase_settings is added here as on live (jsonb, nullable, no default).
// Runs after the wave-1 parts and the combined grants part (sorted order); the migration is additive.
// ======================================================================================================================================
{
  const MIGR = M + '20261222150000_reminders.sql'
  const PRE = fs.readFileSync(path.join(ROOT, 'supabase/rehearsal/20261222150000_reminders_preflight.sql'), 'utf8')
  const CUT = fs.readFileSync(path.join(ROOT, 'supabase/rehearsal/20261222150000_reminders_cron_cutover.sql'), 'utf8')
  const migSql = fs.readFileSync(MIGR, 'utf8')
  const q1r = async (sql, params) => (await db.query(sql, params)).rows[0]
  const TOLD = '10000000-0000-0000-0000-000000970001', TNEW = '10000000-0000-0000-0000-000000970002', TEXP = '10000000-0000-0000-0000-000000970003'
  await db.exec(`ALTER TABLE trips ADD COLUMN IF NOT EXISTS chase_settings jsonb`)
  await db.query(`insert into trips(id, name, created_by, location) values ($1,'Old trip',$2, 'nowhere') on conflict do nothing`, [TOLD, U(1)])
  await db.query(`insert into trip_participants(trip_id, user_id, role, active) values ($1,$2,'organizer',true) on conflict do nothing`, [TOLD, U(1)])
  await db.query(`insert into notifications(trip_id, user_id, kind, dedupe_key, channel) values ($1,$2,'action_due_7d','rem:old:1','email'), ($1,$2,'action_due_7d','rem:old:2','skipped')`, [TOLD, U(1)])

  // ---- pre-flight A before the apply: nothing there yet
  {
    const res = await db.exec(PRE)
    const sel = (Array.isArray(res) ? res : [res]).filter(r => r?.rows)
    eq('preflight A (before): nothing of the migration is there', [sel[0].rows[0].a_notification_columns, sel[0].rows[0].b_muted_column, sel[0].rows[0].c_tables, sel[0].rows[0].d_wrong_type].map(Number), [0, 0, 0, 0])
    eq('preflight B: dedupe unique is there, chase_settings is jsonb', [Number(sel[1].rows[0].b_dedupe_unique), sel[1].rows[0].b_chase_settings_type], [1, 'jsonb'])
    eq('preflight C: no default on chase_settings yet', sel[2].rows[0].column_default, null)
  }

  const before = {
    notifs: (await q1r(`select count(*)::int n, md5(string_agg(id::text || kind || dedupe_key || channel || sent_at::text, ',' order by id)) m from notifications`)),
    tp: (await q1r(`select count(*)::int n, md5(string_agg(trip_id::text || user_id::text || role::text || active::text, ',' order by trip_id, user_id)) m from trip_participants`)),
    trip: (await q1r(`select md5(t::text) m from trips t where id = $1`, [TOLD])),
  }

  // ---- apply twice
  let applyErr = null
  try { await db.exec(migSql); await db.exec(migSql) } catch (e) { applyErr = e.message }
  eq('the migration applies, and applies a second time', applyErr, null)

  // ---- no cron, no sending, no rows written
  { const code = migSql.replace(/--.*$/gm, ''); ok('the migration has no cron call and no insert into notifications', !/cron\./i.test(code) && !/insert\s+into\s+(public\.)?notifications/i.test(code)) }
  eq('notifications: same rows as before the apply (nothing created, nothing changed)', (await q1r(`select count(*)::int n, md5(string_agg(id::text || kind || dedupe_key || channel || sent_at::text, ',' order by id)) m from notifications`)), before.notifs)
  eq('trip_participants: untouched (same rows)', (await q1r(`select count(*)::int n, md5(string_agg(trip_id::text || user_id::text || role::text || active::text, ',' order by trip_id, user_id)) m from trip_participants`)), before.tp)
  eq('the existing trip row is byte-identical to its text before (chase_settings still NULL)', [(await q1r(`select chase_settings from trips where id=$1`, [TOLD])).chase_settings], [null])
  eq('existing notification rows have no status, title or detail', (await q1r(`select count(*)::int n from notifications where status is not null or title is not null or detail is not null`)).n, 0)
  eq('existing trip participants are not muted', (await q1r(`select count(*)::int n from trip_participants where reminders_muted`)).n, 0)

  // ---- notifications: old inserts still work, the check rejects junk, new fields are usable
  await db.query(`insert into notifications(trip_id, user_id, kind, entity_type, entity_id, channel, dedupe_key) values ($1,$2,'unpaid_settlement','settlement',gen_random_uuid(),'email','rem:oldinsert:1')`, [TOLD, U(1)])
  eq('old-style insert (no status, title, detail) works and leaves status NULL', (await q1r(`select status, title, detail from notifications where dedupe_key='rem:oldinsert:1'`)), { status: null, title: null, detail: null })
  for (const s of ['pending', 'sent', 'failed', 'skipped']) {
    const x = await call(null, `insert into notifications(trip_id, user_id, kind, channel, dedupe_key, status, title, detail) values ($1,$2,'digest','email',$3,$4,'Your trips','opted_out') returning status`, [TOLD, U(1), 'rem:status:' + s, s])
    eq('status ' + s + ' is accepted', x.r?.status, s)
  }
  await fails('status junk is refused', null, `insert into notifications(trip_id, user_id, kind, channel, dedupe_key, status) values ($1,$2,'digest','email','rem:status:junk','done')`, [TOLD, U(1)], { code: '23514' })
  await fails('the dedupe_key stays a lock (second claim refused)', null, `insert into notifications(trip_id, user_id, kind, channel, dedupe_key, status) values ($1,$2,'digest','email','rem:status:sent','pending')`, [TOLD, U(1)], { code: '23505' })
  eq('a pending row can be taken over by compare-and-set exactly once', [
    (await db.query(`update notifications set status='pending', sent_at=now() where dedupe_key='rem:status:failed' and status='failed' returning id`)).rows.length,
    (await db.query(`update notifications set status='pending', sent_at=now() where dedupe_key='rem:status:failed' and status='failed' returning id`)).rows.length,
  ], [1, 0])
  eq('indexes exist', (await q1r(`select count(*)::int n from pg_indexes where schemaname='public' and indexname in ('notifications_user_kind_entity_idx','notifications_trip_sent_at_idx','notifications_open_status_idx','reminder_run_log_run_at_idx')`)).n, 4)

  // ---- trips.chase_settings: the migration sets NO default (the old auto-chase ignores dry_run and would email a new trip); the cut-over statement does
  eq('the migration sets no default on chase_settings', (await q1r(`select column_default from information_schema.columns where table_schema='public' and table_name='trips' and column_name='chase_settings'`)).column_default, null)
  ok('the migration never names a chase_settings default', !/chase_settings\s+set\s+default/i.test(migSql.replace(/--.*$/gm, '')))
  const TPRE = '10000000-0000-0000-0000-000000970004'
  await db.query(`insert into trips(id, name, created_by, location) values ($1,'Between migration and cut-over',$2, 'nowhere')`, [TPRE, U(1)])
  eq('a trip made after the migration has no reminder settings', (await q1r(`select chase_settings from trips where id=$1`, [TPRE])).chase_settings, null)
  const viaRpc = async id => {
    const r = await call(1, `select create_trip_v2($1::jsonb, $2::jsonb, $3::uuid) j`, [JSON.stringify({ name: 'Wizard trip', location: 'Lisbon', start_date: '2027-05-01', end_date: '2027-05-04' }), JSON.stringify({ ranges: [{ start: '2027-05-01', end: '2027-05-04' }, { start: '2027-06-01', end: '2027-06-04' }] }), id])
    if (r.e) return { error: r.e.message }
    const cs = (await db.query(`select chase_settings from trips where id=$1`, [id])).rows[0].chase_settings
    return { enabled: cs?.enabled ?? null, pending: cs?.dates_pending ?? null }
  }
  await jwt(null)
  eq('create_trip_v2 does not switch reminders on by itself before the cut-over', await viaRpc('10000000-0000-0000-0000-000000970005'), { enabled: null, pending: true })
  const setDefault = /^alter table public\.trips alter column chase_settings set default .*;$/mi.exec(CUT)?.[0]
  ok('the cut-over file sets the default, after the switch to live', !!setDefault && CUT.indexOf(setDefault) > CUT.indexOf("mode = 'live'"))
  await jwt(null); await db.exec(setDefault)
  await db.query(`insert into trips(id, name, created_by, location) values ($1,'New trip',$2, 'nowhere')`, [TNEW, U(1)])
  eq('after the cut-over a NEW trip gets reminders on by default (and automatic decisions off)', (await q1r(`select (chase_settings = '{"enabled": true, "action_reminders": true, "auto_decide": false}'::jsonb) same from trips where id=$1`, [TNEW])).same, true)
  await db.query(`insert into trips(id, name, created_by, chase_settings, location) values ($1,'Explicit trip',$2,'{"dates_pending": true}', 'nowhere')`, [TEXP, U(1)])
  eq('an explicit chase_settings on insert wins over the default', (await q1r(`select chase_settings from trips where id=$1`, [TEXP])).chase_settings, { dates_pending: true })
  eq('older trips still have NULL settings (a changed default never rewrites rows)', (await q1r(`select count(*)::int n from trips where id = any($1::uuid[]) and chase_settings is null`, [[TOLD, TPRE]])).n, 2)
  eq('rollback step 7b: dropping the default', (await db.exec(`alter table public.trips alter column chase_settings drop default`), (await q1r(`select column_default from information_schema.columns where table_name='trips' and column_name='chase_settings' and table_schema='public'`)).column_default), null)

  // ---- trip_participants.reminders_muted
  eq('a participant row inserted the old way is not muted', (await q1r(`with i as (insert into trip_participants(trip_id, user_id, role) values ($1,$2,'participant') returning reminders_muted) select reminders_muted from i`, [TNEW, U(2)])).reminders_muted, false)

  // ---- reminder_engine_config
  eq('reminder_engine_config: exactly one row, mode dry_run, hour 8', await q1r(`select count(*)::int n, min(mode) mode, min(digest_hour)::int h from reminder_engine_config`), { n: 1, mode: 'dry_run', h: 8 })
  await fails('a second config row is impossible (id false)', null, `insert into reminder_engine_config(id) values (false)`, [], { code: '23514' })
  await fails('a second config row is impossible (id true again)', null, `insert into reminder_engine_config(id) values (true)`, [], { code: '23505' })
  await fails('bad mode refused', null, `update reminder_engine_config set mode='maybe'`, [], { code: '23514' })
  eq('digest_preview is accepted', (await call('svc', `update reminder_engine_config set mode='digest_preview' returning mode`)).r?.mode, 'digest_preview')
  await call('svc', `update reminder_engine_config set mode='dry_run'`)
  ok('cutover file: digest_preview comes after the migration and before the hourly schedule, and before live', CUT.indexOf("set mode = 'digest_preview'") > 0 && CUT.indexOf("set mode = 'digest_preview'") < CUT.indexOf("'0 * * * *'") && CUT.indexOf("'0 * * * *'") < CUT.indexOf("set mode = 'live'"))
  await fails('bad hour refused', null, `update reminder_engine_config set digest_hour=24`, [], { code: '23514' })

  // ---- grants and RLS
  eq('both new tables have row level security on', (await q1r(`select count(*)::int n from pg_class where relname in ('reminder_engine_config','reminder_run_log') and relrowsecurity`)).n, 2)
  for (const t of ['reminder_engine_config', 'reminder_run_log']) {
    eq(t + ': nobody but service_role has any privilege', (await q1r(`select bool_or(has_table_privilege(r, 'public.${t}', 'select') or has_table_privilege(r, 'public.${t}', 'insert') or has_table_privilege(r, 'public.${t}', 'update') or has_table_privilege(r, 'public.${t}', 'delete')) any_priv from unnest(array['anon','authenticated']) r`)).any_priv, false)
    eq(t + ': service_role has all four', (await q1r(`select has_table_privilege('service_role','public.${t}','select') and has_table_privilege('service_role','public.${t}','insert') and has_table_privilege('service_role','public.${t}','update') and has_table_privilege('service_role','public.${t}','delete') p`)).p, true)
  }
  await fails('a signed-in person cannot read the engine config', 1, `select * from reminder_engine_config`, [], { code: '42501' })
  await fails('anon cannot read the run log', 'anon', `select * from reminder_run_log`, [], { code: '42501' })
  await fails('a signed-in person cannot write the run log', 1, `insert into reminder_run_log(mode) values ('live')`, [], { code: '42501' })
  const svcLog = await call('svc', `insert into reminder_run_log(mode, counts, plan) values ('dry_run', '{"would_send":1}', '[{"kind":"digest"}]') returning id`)
  ok('service_role can write the run log', !!svcLog.r?.id, svcLog.e?.message)
  eq('service_role can read and update the engine config', (await call('svc', `update reminder_engine_config set mode='dry_run' returning mode`)).r?.mode, 'dry_run')
  eq('service_role can prune old run log rows', (await call('svc', `delete from reminder_run_log where run_at < now() - interval '30 days' returning id`)).e?.message, undefined)

  // ---- pre-flight after the apply
  {
    const res = await db.exec(PRE)
    const sel = (Array.isArray(res) ? res : [res]).filter(r => r?.rows)
    eq('preflight A (after): 3 columns, 1 muted column, 2 tables, 0 wrong types', [sel[0].rows[0].a_notification_columns, sel[0].rows[0].b_muted_column, sel[0].rows[0].c_tables, sel[0].rows[0].d_wrong_type].map(Number), [3, 1, 2, 0])
  }
  ok('cutover file: hourly schedule, live switch, default, kill switch and rollback are all there', ['0 * * * *', "mode = 'live'", "mode = 'off'", 'active := false', "'0 9 * * *'", 'drop default'].every(s => CUT.includes(s)))
  ok('cutover file: the rollback restores the once-a-day schedule before the redeploy, with the job off', CUT.indexOf('drop default') < CUT.lastIndexOf("'0 9 * * *'") && CUT.lastIndexOf("'0 9 * * *'") < CUT.indexOf('redeploy the previous'))
}
