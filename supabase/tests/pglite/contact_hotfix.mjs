// The contact exposure hotfix (20261223147000) on the database exactly as LIVE has it: live-shaped baseline + every migration up to 20261223145000.
//   before : the attack works (so the refusals below are not vacuous) and the pre-flight counts it
//   after  : it is refused; the app's own ways of adding people and the avatar upload still work; other people's folders cannot be listed
//   then   : rehearsal, rollback (the hole is back), apply again
import fs from 'node:fs'
import path from 'node:path'
import { ROOT, U } from '../lib/base.mjs'
import { buildLiveDb, rehearse, migrations, LIVE_NEWEST } from '../lib/liveDb.mjs'

let pass = 0, fail = 0
const ok = (label, cond, extra) => { if (cond) pass++; else { fail++; console.log('FAIL', label, extra === undefined ? '' : JSON.stringify(extra).slice(0, 700)) } }
const eq = (label, got, want) => ok(label, JSON.stringify(got) === JSON.stringify(want), { got, want })
const read = f => fs.readFileSync(path.join(ROOT, 'supabase', f), 'utf8')
const HOTFIX = '20261223147000_contact_exposure_hotfix'
const BEFORE = '20261223145000'

const { db, problems } = await buildLiveDb()
eq('the stand-in builds', problems, [])
const reset = () => db.exec('RESET ROLE; SET search_path = public, extensions')
const apply = async sql => { try { await db.exec(`BEGIN;\n${sql}\n;COMMIT;`); await reset(); return null } catch (e) { await db.exec('ROLLBACK').catch(() => {}); await reset(); return e.message } }
for (const f of migrations().filter(f => f.slice(0, 14) > LIVE_NEWEST && f.slice(0, 14) <= BEFORE)) eq(`${f} applies`, await apply(read('migrations/' + f)), null)

const claims = async uid => {
  const c = uid === 'anon' ? { role: 'anon' } : uid ? { sub: uid, role: 'authenticated' } : null
  await db.query(`select set_config('request.jwt.claims', $1, false), set_config('request.jwt.claim.sub', $2, false), set_config('request.jwt.claim.role', $3, false)`, [c ? JSON.stringify(c) : '', c?.sub ?? '', c?.role ?? ''])
}
const own = async (sql, p) => { await reset(); await claims(null); return (await db.query(sql, p)).rows }
// one statement as PostgREST or the storage server would run it: the database role plus the token's claims
const as = async (uid, sql, p) => {
  await reset(); await claims(uid)
  await db.exec(`SET ROLE ${uid === 'anon' ? 'anon' : 'authenticated'}`)
  try { const r = await db.query(sql, p); return { rows: r.rows, n: r.rows.length || r.affectedRows || 0 } } catch (e) { return { e, rows: [], n: 0 } } finally { await reset(); await claims(null) }
}
const preflight = async () => (await own(read(`rehearsal/${HOTFIX}_preflight.sql`)))[0]

const P = n => U(200 + n) // seeded people: none of these is on any trip together at the start
const B = P(1), C = P(7), O = P(2), A = P(12), A2 = P(11)
const make = async who => {
  const r = await as(who, `select create_trip_v2($1::jsonb, null, $2) id`, [JSON.stringify({ name: 't', location: 'x', start_date: '2027-05-01', end_date: '2027-05-02' }), crypto.randomUUID()])
  if (r.e) throw r.e
  return r.rows[0].id
}
const contact = who => as(who, `select email, payment_details->>'notes' n from users where id = $1`, [B])
const insert = (who, trip, person) => as(who, `insert into trip_participants(trip_id,user_id,role) values ($1,$2,'participant')`, [trip, person])
const listFolders = who => as(who, `select name from storage.objects where bucket_id = 'avatars' order by name`)

await as(B, `update users set payment_details = '{"notes":"FAKE bank text"}'::jsonb where id = $1`, [B])
// ---- storage, as the storage server writes it (fixtures/storage-objects-live-shape.md): ask as the caller and roll back, then write as the service role
const upsertSql = probe => `insert into storage.objects(name, bucket_id, owner, owner_id, version, is_delete_marker, is_versioned) values ($1, 'avatars', $2, $2::uuid::text, $3, false, ${probe})
  on conflict (bucket_id, name collate "C") where archived_at is null do update set owner = excluded.owner, owner_id = excluded.owner_id, version = excluded.version${probe ? '' : ', is_versioned = excluded.is_versioned'}
  returning bucket_id, name, version`
const removeSql = `delete from storage.objects where bucket_id = 'avatars' and name collate "C" = any($1::text[]) and archived_at is null returning name`
const asProbe = async (uid, sql, p) => {
  await reset(); await claims(uid)
  await db.exec(`BEGIN; SET LOCAL storage.allow_delete_query = 'true'; SET LOCAL ROLE ${uid === 'anon' ? 'anon' : 'authenticated'}`)
  try { const r = await db.query(sql, p); return { n: r.rows.length } } catch (e) { return { e, n: 0 } } finally { await db.exec('ROLLBACK'); await reset(); await claims(null) }
}
const asService = async (sql, p) => {
  await reset(); await claims(null)
  await db.exec(`BEGIN; SET LOCAL storage.allow_delete_query = 'true'; SET LOCAL ROLE service_role`)
  const r = await db.query(sql, p)
  await db.exec('COMMIT'); await reset()
  return r.rows.length
}
const mayUpload = (who, name, owner = who) => asProbe(who, upsertSql(true), [name, owner === 'anon' ? B : owner, 'probe'])
const upload = async (who, name, version) => {
  const p = await mayUpload(who, name)
  if (p.e) return p.e.message
  return (await asService(upsertSql(false), [name, who, version])) === 1 ? null : 'not written'
}
const stored = async name => (await own(`select version, owner, is_versioned from storage.objects where bucket_id = 'avatars' and name = $1`, [name])).map(r => [r.version, r.owner, r.is_versioned])
const refusal = r => [r.e?.code ?? null, r.e?.message ?? 'it was allowed']
const RLS = ['42501', 'new row violates row-level security policy for table "objects"']

// the stand-in's storage.objects is live's: indexes, constraints, triggers and columns, read from the fixture
const fixture = read('tests/fixtures/storage-objects-live-shape.md')
const block = tag => fixture.split('```' + tag + '\n')[1].split('\n```')[0].split('\n')
const list = async sql => (await own(sql)).map(r => r.d)
await own('set search_path = public')
eq('stand-in: the indexes are live\'s', await list(`select pg_get_indexdef(indexrelid) d from pg_index where indrelid = 'storage.objects'::regclass order by indexrelid::regclass::text collate "C"`), block('sql indexes'))
eq('stand-in: the constraints are live\'s', await list(`select conname || ': ' || pg_get_constraintdef(oid) d from pg_constraint where conrelid = 'storage.objects'::regclass and contype in ('p','f','u','c','x') order by conname`), block('text constraints'))
eq('stand-in: the triggers are live\'s', await list(`select tgname::text d from pg_trigger where tgrelid = 'storage.objects'::regclass and not tgisinternal order by 1`), block('text triggers'))
eq('stand-in: the columns are live\'s', await list(`select a.attname || ' ' || format_type(a.atttypid, a.atttypmod) || ' ' || case when attnotnull then 'yes' else 'no' end d from pg_attribute a where attrelid = 'storage.objects'::regclass and attnum > 0 and not attisdropped order by attnum`),
  fixture.split('## Columns')[1].split('## Indexes')[0].split('\n').filter(l => l.startsWith('| ')).slice(1).map(l => l.split('|').slice(1, 4).map(x => x.trim()).join(' ')))

eq('the victim uploads a picture', await upload(B, `${B}/avatar.jpg`, 'v-victim'), null)
eq('a conflict target without the index predicate is refused, as on live (42P10)', (await as(B, `insert into storage.objects(bucket_id,name,owner) values ('avatars',$1,$2) on conflict (bucket_id,name) do update set updated_at = now()`, [`${B}/avatar.jpg`, B])).e?.code, '42P10')

// ---------------------------------------------------------------------------------------------------------------- before: the hole
const clean = await preflight()
eq('pre-flight before: state', [clean.client_insert_grant, Number(clean.public_avatar_policy), Number(clean.own_avatar_policy), Number(clean.other_object_read_policies)], [true, 1, 0, 0])
eq('pre-flight before any abuse: nothing flagged', [Number(clean.silent_strangers), Number(clean.strangers_trips_90d)], [0, 0])
const old = await make(A2)
eq('BEFORE: a stranger reads nothing', (await contact(A2)).n, 0)
eq('BEFORE: the direct insert is accepted', (await insert(A2, old, B)).e?.message ?? null, null)
eq('BEFORE: and the stranger then reads the address and the payment text', (await contact(A2)).rows.map(r => r.n), ['FAKE bank text'])
eq('BEFORE: signed out, the avatar folders can be listed', (await listFolders('anon')).n, 1)
const used = await preflight()
eq('pre-flight counts the abuse', [Number(used.added) - Number(clean.added), Number(used.no_join_record) - Number(clean.no_join_record), Number(used.silent_strangers), Number(used.strangers_trips_90d)], [1, 1, 1, 1])
await own(`delete from trip_participants where trip_id = $1 and user_id = $2`, [old, B])

// ---------------------------------------------------------------------------------------------------------------- the rehearsal, then the migration
const reh = await rehearse(db, `${HOTFIX}_rehearsal.sql`)
ok('rehearsal: PASS', !!reh && reh.startsWith('REHEARSAL PASS'), reh?.slice(0, 900))
eq('... and it left the hole as it was', (await preflight()).client_insert_grant, true)
eq('the migration applies', await apply(read(`migrations/${HOTFIX}.sql`)), null)
eq('the migration applies again', await apply(read(`migrations/${HOTFIX}.sql`)), null)

// ---------------------------------------------------------------------------------------------------------------- after
const mine = await make(A)
const denied = x => [x.e?.code ?? null, x.e?.message ?? 'it was allowed']
const DENIED = ['42501', 'permission denied for table trip_participants']
eq('direct insert', denied(await insert(A, mine, B)), DENIED)
eq('several people in one statement', denied(await as(A, `insert into trip_participants(trip_id,user_id,role) values ($1,$2,'participant'),($1,$3,'participant')`, [mine, B, C])), DENIED)
eq('upsert', denied(await as(A, `insert into trip_participants(trip_id,user_id,role) values ($1,$2,'participant') on conflict (trip_id,user_id) do update set active = true`, [mine, B])), DENIED)
eq('signed out', denied(await insert('anon', mine, B)), DENIED)
eq('the add function refuses a stranger', (await as(A, `select add_trip_participant($1,$2)`, [mine, B])).e?.hint, 'not_addable')
ok('moving their own row onto the victim', /keys are immutable/.test((await as(A, `update trip_participants set user_id = $2 where trip_id = $1 and user_id = $3`, [mine, B, A])).e?.message ?? ''))
ok('moving a row of their own trip onto another trip', !!(await as(A, `update trip_participants set trip_id = $2 where trip_id = $1`, [mine, old])).e)
eq('the victim is on none of their trips', (await own(`select count(*)::int n from trip_participants where user_id = $1 and trip_id in ($2,$3)`, [B, mine, old]))[0].n, 0)
eq('the address and payment text are not readable', (await contact(A)).n, 0)
eq('signed out lists no folder', (await listFolders('anon')).n, 0)
eq('a stranger lists no folder', (await listFolders(A)).n, 0)
eq('the owner of a picture lists their own', (await listFolders(B)).rows.map(r => r.name), [`${B}/avatar.jpg`])

// what the new SELECT policy and the existing INSERT / UPDATE / DELETE policies allow, with the server's statements
const mineFile = `${A}/avatar.jpg`, theirs = `${B}/avatar.jpg`
eq('upload own picture', await upload(A, mineFile, 'v1'), null)
eq('... stored', await stored(mineFile), [['v1', A, false]])
eq('replace own picture', await upload(A, mineFile, 'v2'), null)
eq('... one row, the new version', await stored(mineFile), [['v2', A, false]])
eq('lists own folder only', (await listFolders(A)).rows.map(r => r.name), [mineFile])
eq('cannot list another folder', (await as(A, `select name from storage.objects where bucket_id = 'avatars' and name like $1`, [`${B}/%`])).n, 0)
eq('... nor signed out', (await listFolders('anon')).n, 0)
eq('cannot upload into another folder', refusal(await mayUpload(A, `${B}/other.jpg`)), RLS)
eq('cannot replace another picture', refusal(await mayUpload(A, theirs)), RLS)
eq('signed out cannot upload', refusal(await mayUpload('anon', theirs, 'anon')), RLS)
eq('... the victim\'s picture is untouched', await stored(theirs), [['v-victim', B, false]])
eq('cannot delete another picture', (await asProbe(A, removeSql, [[theirs]])).n, 0)
eq('may delete own picture', (await asProbe(A, removeSql, [[mineFile]])).n, 1)
eq('... and the server deletes it', [await asService(removeSql, [[mineFile]]), await stored(mineFile)], [1, []])
eq('the bucket stays public (picture links do not use the policy)', (await own(`select public from storage.buckets where id = 'avatars'`))[0].public, true)
// the steps are not vacuous: without the own-folder SELECT policy the same upload-with-replace is refused, for a new picture and an existing one
const policy = 'CREATE POLICY "Users can read their own avatar" ON storage.objects FOR SELECT TO authenticated USING (bucket_id = \'avatars\' AND (storage.foldername(name))[1] = auth.uid()::text)'
await own('DROP POLICY "Users can read their own avatar" ON storage.objects')
eq('control, no SELECT policy: a first upload is refused', refusal(await mayUpload(A, mineFile)), RLS)
eq('control, no SELECT policy: a replace is refused', refusal(await mayUpload(B, theirs)), RLS)
await own(policy)
eq('... and allowed again with it', (await mayUpload(B, theirs)).n, 1)

// the app's ways in
const t = await make(O)
const code = (await as(O, `select code from create_trip_invitation($1)`, [t])).rows[0].code
eq('join by link', (await as(C, `select join_trip_via_link($1) j`, [code])).e?.message ?? null, null)
const t2 = await make(O)
eq('the organiser adds a co-traveller to another trip', (await as(O, `select add_trip_participant($1,$2)`, [t2, C])).e?.message ?? null, null)
await own(`insert into invitations(trip_id, created_by, code) values ($1,$2,'HOTFIXSINGLE1')`, [t2, O])
eq('join by single-use code', (await as(P(8), `select redeem_invitation('HOTFIXSINGLE1') j`)).e?.message ?? null, null)
eq('the organiser removes and adds back', [(await as(O, `update trip_participants set active = false where trip_id=$1 and user_id=$2`, [t2, C])).n, (await as(O, `update trip_participants set active = true where trip_id=$1 and user_id=$2`, [t2, C])).n], [1, 1])

// what the hotfix does NOT close, stated as facts so a change in them is noticed
eq('OPEN: an organiser who shares a trip can add that person elsewhere without asking', (await as(C, `select add_trip_participant($1,$2)`, [await make(C), O])).e?.message ?? null, null)
eq('OPEN: a person who has not replied reads a trip-mate\'s payment text', (await as(C, `select email from users where id = $1`, [O])).n, 1)

// ---------------------------------------------------------------------------------------------------------------- rollback, then again
let m = null
try { await db.exec(read(`rehearsal/${HOTFIX}_rollback.sql`)) } catch (e) { m = e.message; await db.exec('ROLLBACK').catch(() => {}) }
await reset(); await claims(null)
eq('the rollback runs', m, null)
eq('... and restores the grant and the old policy', [(await preflight()).client_insert_grant, Number((await preflight()).public_avatar_policy), (await listFolders('anon')).n], [true, 1, 1])
eq('the migration applies after the rollback', await apply(read(`migrations/${HOTFIX}.sql`)), null)
eq('... closed again', denied(await insert(A, mine, B)), DENIED)

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
