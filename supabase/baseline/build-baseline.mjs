#!/usr/bin/env node
// Builds the reference baseline files in this folder from a folder of live catalogue dumps (the `*.rows.json` files; see capture-queries below).
//
//   node supabase/baseline/build-baseline.mjs <rows-dir> [--stamp 20261221]
//
// It is also imported by scripts/check-live-drift.mjs, which uses `fingerprints()` to compare a fresh dump with `manifest.json`.
//
// Rules: pure text in, text out. No network, no credentials. Anything that looks like a token is replaced before it is written
// (`redact`), and `assertClean` refuses to write a file that still contains one. Nothing here is ever applied to a database.
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'

export const md5 = t => crypto.createHash('md5').update(String(t), 'utf8').digest('hex')

// ---------------------------------------------------------------------------------------------------------------------------------
// Queries that produce each `*.rows.json` (run them read-only; the CLI route is in docs/RUNBOOK.md, "Check the live schema").
// Each returns the row shape the builder below reads. `list_tables_verbose.json` (columns, types, defaults) comes from the Supabase
// MCP `list_tables` tool with verbose output; it is only needed for the approximate table file.
// ---------------------------------------------------------------------------------------------------------------------------------
export const CAPTURE_QUERIES = {
  functions: `SELECT n.nspname AS schema, p.proname, pg_get_function_identity_arguments(p.oid) AS args, pg_get_function_result(p.oid) AS ret,
  pg_get_functiondef(p.oid) AS def, p.prosecdef AS secdef, p.proconfig::text AS proconfig, p.proacl::text AS acl,
  has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_x, has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_x
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.prokind = 'f'
  AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
ORDER BY p.proname, pg_get_function_identity_arguments(p.oid)`,
  policies: `SELECT schemaname, tablename, policyname, permissive, roles::text AS roles, cmd, qual, with_check
FROM pg_policies WHERE schemaname IN ('public', 'storage') ORDER BY schemaname, tablename, policyname`,
  triggers: `SELECT n.nspname AS sch, c.relname AS tbl, t.tgname, t.tgenabled::text AS tgenabled, pg_get_triggerdef(t.oid) AS def
FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE NOT t.tgisinternal AND n.nspname IN ('public', 'storage', 'auth') ORDER BY 1, 2, 3`,
  constraints: `SELECT cl.relname AS tbl, c.conname, c.contype::text AS contype, pg_get_constraintdef(c.oid) AS def
FROM pg_constraint c JOIN pg_class cl ON cl.oid = c.conrelid JOIN pg_namespace n ON n.oid = cl.relnamespace
WHERE n.nspname = 'public' AND c.contype IN ('f', 'c', 'u') ORDER BY 1, 2`,
  indexes: `SELECT tablename, indexname, indexdef FROM pg_indexes WHERE schemaname = 'public' ORDER BY 1, 2`,
  tablegrants: `SELECT grantee, table_name AS tbl, string_agg(privilege_type, ',' ORDER BY privilege_type) AS privs
FROM information_schema.role_table_grants WHERE table_schema = 'public' AND grantee IN ('anon', 'authenticated', 'service_role')
GROUP BY grantee, table_name ORDER BY 2, 1`,
  rls: `SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity, c.relreplident::text AS relreplident,
  (SELECT count(*) FROM pg_policy p WHERE p.polrelid = c.oid) AS npol
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind = 'r' ORDER BY 1`,
  pubs: `SELECT pubname, schemaname, tablename, attnames::text AS attnames, rowfilter FROM pg_publication_tables ORDER BY 1, 2, 3`,
  storage: `SELECT id, name, public, file_size_limit, allowed_mime_types, (SELECT count(*) FROM storage.objects o WHERE o.bucket_id = b.id) AS objs
FROM storage.buckets b ORDER BY id`,
  // A job's command holds the project service key, so it is never read out: the database hashes it itself, after blanking anything shaped like a
  // token (the same replacements as `redact` below, so a new key alone is not a difference).
  cron: String.raw`SELECT jobid, jobname, schedule, active,
  md5(btrim(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(command,
    'eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+', '<SERVICE_ROLE_JWT: kept in Supabase, never stored in the repo>', 'g'),
    'Bearer\s+\[REDACTED\]', 'Bearer <SERVICE_ROLE_JWT: kept in Supabase, never stored in the repo>', 'g'),
    'Bearer\s+[A-Za-z0-9._~+/=-]{16,}', 'Bearer <SERVICE_ROLE_JWT: kept in Supabase, never stored in the repo>', 'g'),
    '\ysk-[A-Za-z0-9_-]{16,}', '<API_KEY>', 'g'),
    '\yre_[A-Za-z0-9]{16,}', '<API_KEY>', 'g'),
    '\s+', ' ', 'g'))) AS command_md5
FROM cron.job ORDER BY jobid`,
  extensions: `SELECT extname, extversion FROM pg_extension ORDER BY 1`,
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Redaction: nothing that looks like a credential may reach a file or the manifest.
// ---------------------------------------------------------------------------------------------------------------------------------
const JWT_PLACEHOLDER = '<SERVICE_ROLE_JWT: kept in Supabase, never stored in the repo>'
export function redact(text) {
  return String(text)
    .replace(/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, JWT_PLACEHOLDER) // a JWT
    .replace(/Bearer\s+\[REDACTED\]/g, `Bearer ${JWT_PLACEHOLDER}`) // the dump already blanked it
    .replace(/Bearer\s+(?!<)[A-Za-z0-9._~+/=-]{16,}/g, `Bearer ${JWT_PLACEHOLDER}`)
    .replace(/\bsk-[A-Za-z0-9_-]{16,}/g, '<API_KEY>')
    .replace(/\bre_[A-Za-z0-9]{16,}/g, '<API_KEY>')
}
const FORBIDDEN = [/eyJ[A-Za-z0-9_-]{8,}/, /Bearer\s+(?!<SERVICE_ROLE_JWT)\S/, /\bsk-[A-Za-z0-9_-]{16,}/, /\bre_[A-Za-z0-9]{16,}/, /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z]{2,}/]
export function assertClean(name, text) {
  for (const re of FORBIDDEN) {
    const m = text.match(re)
    if (m) throw new Error(`${name}: refusing to write, it contains something that looks like a secret or an email address (${re}): ${m[0].slice(0, 12)}...`)
  }
}

const q = s => `'${String(s).replace(/'/g, "''")}'` // SQL string literal
const ident = s => (/^[a-z_][a-z0-9_]*$/.test(s) ? s : `"${String(s).replace(/"/g, '""')}"`)
const bool = v => String(v).toLowerCase() === 'true'
const pgArray = s => String(s).replace(/^\{|\}$/g, '').split(',').filter(Boolean) // "{a,b}" -> [a, b]

// ---------------------------------------------------------------------------------------------------------------------------------
// Fingerprints: what the drift check compares. Names plus a hash of the definition text; no definitions, no data.
// ---------------------------------------------------------------------------------------------------------------------------------
const norm = t => String(t ?? '').replace(/\s+/g, ' ').trim()

export function fingerprints(r) {
  const fp = {}
  fp.functions = Object.fromEntries((r.functions ?? []).map(f => [`${f.proname}(${f.args})`, md5(norm(f.def) + `|secdef=${bool(f.secdef)}|anon=${bool(f.anon_x)}|auth=${bool(f.auth_x)}`)]))
  fp.policies = Object.fromEntries((r.policies ?? []).map(p => [`${p.schemaname}.${p.tablename}: ${p.policyname}`, md5(norm([p.permissive, p.roles, p.cmd, p.qual, p.with_check].join('|')))]))
  fp.triggers = Object.fromEntries((r.triggers ?? []).map(t => [`${t.sch}.${t.tbl}: ${t.tgname}`, md5(norm(t.def) + `|${t.tgenabled}`)]))
  fp.constraints = Object.fromEntries((r.constraints ?? []).map(c => [`${c.tbl}: ${c.conname}`, md5(norm(c.def))]))
  fp.indexes = Object.fromEntries((r.indexes ?? []).map(i => [`${i.tablename}: ${i.indexname}`, md5(norm(i.indexdef))]))
  fp.tablegrants = Object.fromEntries((r.tablegrants ?? []).map(g => [`${g.tbl} -> ${g.grantee}`, md5(g.privs)]))
  fp.rls = Object.fromEntries((r.rls ?? []).map(t => [t.relname, md5(`${bool(t.relrowsecurity)}|${bool(t.relforcerowsecurity)}|${t.relreplident}|${t.npol}`)]))
  fp.cron = Object.fromEntries((r.cron ?? []).map(j => {
    if ('command' in j || !/^[0-9a-f]{32}$/.test(String(j.command_md5))) throw new Error("cron.rows.json is not from today's cron query: it must hold command_md5 and never the command itself (it has a key in it). Delete that file and take the dump again.")
    return [j.jobname, md5(`${j.schedule}|${bool(j.active)}|${j.command_md5}`)]
  }))
  fp.buckets = Object.fromEntries((r.storage ?? []).map(b => [b.id, md5(`${bool(b.public)}|${b.file_size_limit}|${(b.allowed_mime_types ?? []).join(',')}`)]))
  fp.tables = Object.fromEntries((r.list_tables?.tables ?? []).map(t => [t.name.replace(/^public\./, ''), md5(t.columns.map(c => `${c.name}:${c.format}:${c.options.includes('nullable')}:${c.default_value ?? ''}`).join(';'))]))
  return fp
}

// ---------------------------------------------------------------------------------------------------------------------------------
// File builders
// ---------------------------------------------------------------------------------------------------------------------------------
const BANNER = (title, status, extra = '') => `-- =====================================================================================================================
-- REFERENCE ONLY. NEVER APPLY THIS FILE TO ANY DATABASE.
-- ${title}
-- Status of this file: ${status}
-- Captured from the live project on {DATE} (read-only catalogue queries). Regenerate with: node supabase/baseline/build-baseline.mjs <rows-dir>
-- It is a description of what is live, so a person or a script can read it. The migrations in supabase/migrations/ stay the only things that are applied.
-- No data, no secrets, no emails, no user or trip ids are in here.${extra ? '\n' + extra : ''}
-- =====================================================================================================================
`

function functionsSql(r) {
  const fns = [...r.functions].sort((a, b) => (a.proname + a.args).localeCompare(b.proname + b.args))
  let out = BANNER('Every function in schema public (bodies, search_path, who may execute).', 'DUMPED from pg_get_functiondef (exact).', `-- ${fns.length} functions. The comment above each one: secdef = SECURITY DEFINER, anon/auth = may anon / authenticated execute it, acl = raw privileges.`)
  for (const f of fns) {
    out += `\n-- ${f.proname}(${f.args}) secdef=${bool(f.secdef)} anon=${bool(f.anon_x)} auth=${bool(f.auth_x)} cfg=${f.proconfig ?? '[]'} acl=${f.acl ?? '(default)'}\n`
    out += String(f.def).trimEnd().replace(/;?$/, ';') + '\n'
  }
  return out
}

function policiesSql(r) {
  const pol = r.policies.filter(p => p.schemaname === 'public')
  let out = BANNER('Row level security on every public table: which tables have it switched on, and every policy.', 'DUMPED from pg_policies / pg_class (exact).')
  out += '\n-- Row level security switched on (and FORCE where set):\n'
  for (const t of [...r.rls].sort((a, b) => a.relname.localeCompare(b.relname))) {
    if (bool(t.relrowsecurity)) out += `ALTER TABLE public.${ident(t.relname)} ENABLE ROW LEVEL SECURITY;\n`
    if (bool(t.relforcerowsecurity)) out += `ALTER TABLE public.${ident(t.relname)} FORCE ROW LEVEL SECURITY;\n`
  }
  out += `\n-- ${pol.length} policies in schema public (storage policies are in the storage file).\n`
  out += policyStatements(pol)
  return out
}
function policyStatements(pol) {
  let out = ''
  for (const p of [...pol].sort((a, b) => (a.schemaname + a.tablename + a.policyname).localeCompare(b.schemaname + b.tablename + b.policyname))) {
    const roles = pgArray(p.roles).map(x => (x === 'public' ? 'PUBLIC' : ident(x))).join(', ')
    out += `\nCREATE POLICY ${'"' + p.policyname.replace(/"/g, '""') + '"'} ON ${p.schemaname}.${ident(p.tablename)} AS ${p.permissive} FOR ${p.cmd} TO ${roles}`
    if (p.qual) out += `\n  USING (${p.qual})`
    if (p.with_check) out += `\n  WITH CHECK (${p.with_check})`
    out += ';\n'
  }
  return out
}

function triggersSql(r) {
  let out = BANNER('Every non-internal trigger on public tables, on the storage tables, and on auth.users.', 'DUMPED from pg_get_triggerdef (exact). The trigger functions are in the functions file.')
  for (const t of r.triggers) {
    out += `\n-- ${t.sch}.${t.tbl}\n${t.def};\n`
    if (t.tgenabled !== 'O') out += `-- NOTE: this trigger is not in the normal enabled state (tgenabled = ${t.tgenabled}).\n`
  }
  return out
}

function grantsSql(r) {
  let out = BANNER('Table privileges for the API roles (anon, authenticated), and function privileges by reference.', 'DUMPED from information_schema.role_table_grants (exact). Owners and the postgres role are left out on purpose.',
    '-- Reading this file: Supabase gives anon and authenticated every privilege on every table by default; row level security (policies file) is what actually restricts them.\n-- Function execute rights are the acl= comment above each function in the functions file. Sequence grants, column grants and default privileges: not captured (see README.md).')
  const rows = [...r.tablegrants].sort((a, b) => (a.tbl + a.grantee).localeCompare(b.tbl + b.grantee))
  out += '\n'
  for (const g of rows) out += `GRANT ${g.privs.replace(/,/g, ', ')} ON public.${ident(g.tbl)} TO ${g.grantee};\n`
  return out
}

function storageSql(r) {
  const pol = r.policies.filter(p => p.schemaname === 'storage')
  let out = BANNER('Storage buckets and the policies on storage.objects.', 'DUMPED (buckets from storage.buckets, policies from pg_policies). Object counts and the objects themselves are not included.')
  out += '\n-- Buckets (file_size_limit in bytes):\n'
  for (const b of r.storage) {
    const mimes = (b.allowed_mime_types ?? []).map(q).join(', ')
    out += `INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types) VALUES (${q(b.id)}, ${q(b.name)}, ${bool(b.public)}, ${b.file_size_limit ?? 'NULL'}, ARRAY[${mimes}]::text[]) ON CONFLICT (id) DO NOTHING;\n`
  }
  out += `\n-- ${pol.length} policies on storage.objects:\n`
  out += policyStatements(pol)
  return out
}

function cronSql(r) {
  let out = BANNER('Scheduled jobs (pg_cron) and the extensions the project needs.', 'Names, schedules and on/off from cron.job, with a hash of each command. The command itself holds the project service key: it is never read.',
    '-- What a job runs is written by the migrations in supabase/migrations/ and the cut-over file in supabase/rehearsal/.\n-- To switch a job off and on again without losing its command, use cron.alter_job (docs/RUNBOOK.md, "Switch things off").')
  out += '\n-- Extensions installed:\n'
  for (const e of r.extensions) out += `--   ${e.extname} ${e.extversion}\n`
  out += '\n-- Jobs:\n'
  for (const j of r.cron) {
    out += `-- job ${j.jobid}: ${j.jobname}, schedule "${j.schedule}" (UTC), active = ${bool(j.active)}, command hash ${j.command_md5}\n`
  }
  return out
}

function constraintsIndexesSql(r) {
  const pk = Object.fromEntries((r.list_tables?.tables ?? []).map(t => [t.name.replace(/^public\./, ''), t.primary_keys]))
  let out = BANNER('Primary keys, foreign keys, unique and check constraints, and every index on public tables.',
    'Foreign keys, unique, check constraints and indexes are DUMPED (exact). Primary keys are RECONSTRUCTED from the table list (the primary key index itself is in the index list below, exact).')
  out += '\n-- Primary keys (reconstructed from list_tables primary_keys; the unique index named <table>_pkey below is the exact record):\n'
  for (const [t, cols] of Object.entries(pk).sort()) if (cols?.length) out += `ALTER TABLE public.${ident(t)} ADD PRIMARY KEY (${cols.map(ident).join(', ')});\n`
  const byType = { u: 'Unique constraints', c: 'Check constraints', f: 'Foreign keys' }
  for (const type of ['u', 'c', 'f']) {
    const rows = r.constraints.filter(c => c.contype === type).sort((a, b) => (a.tbl + a.conname).localeCompare(b.tbl + b.conname))
    out += `\n-- ${byType[type]} (${rows.length}):\n`
    for (const c of rows) out += `ALTER TABLE public.${ident(c.tbl)} ADD CONSTRAINT ${ident(c.conname)} ${c.def};\n`
  }
  out += `\n-- Indexes (${r.indexes.length}):\n`
  for (const i of [...r.indexes].sort((a, b) => (a.tablename + a.indexname).localeCompare(b.tablename + b.indexname))) out += `${i.indexdef};\n`
  out += '\n-- Realtime publications (which tables, and which columns, are sent to the browser):\n'
  for (const p of r.pubs) out += `--   ${p.pubname}: ${p.schemaname}.${p.tablename} (${pgArray(p.attnames).join(', ')})${p.rowfilter ? ' WHERE ' + p.rowfilter : ''}\n`
  const ri = r.rls.filter(t => t.relreplident !== 'd')
  if (ri.length) out += '\n-- Replica identity other than the default:\n' + ri.map(t => `--   ${t.relname}: ${t.relreplident === 'f' ? 'FULL' : t.relreplident}`).join('\n') + '\n'
  return out
}

function schemaSql(r) {
  const tables = r.list_tables.tables
  const enums = new Map()
  for (const t of tables) for (const c of t.columns) if (c.enums) enums.set(c.format, c.enums)
  let out = BANNER('Tables, enum types and column defaults.', 'APPROXIMATE, RECONSTRUCTED from the Supabase table list (not from pg_dump). Column names, nullability, defaults and enum labels are right; see the list of gaps below.',
    `-- GAPS (what this reconstruction does not know): exact types of length-limited columns (varchar(n), numeric(p,s) show as plain varchar / numeric),
-- identity and generated columns, column order after later ALTERs, table comments, storage parameters, tablespaces, and any enum that is not used by a
-- column listed here. The primary keys, foreign keys, unique and check constraints and indexes are in the constraints file and are exact.
-- To replace this file with the real thing, run on a machine with Docker:
--   npx -y supabase@latest db dump --db-url "$LIVE_DB_URL" -s public,storage --file supabase/baseline/<date>_baseline_schema.sql   (docs/RUNBOOK.md, "Replace the approximate table file")
-- and delete this one.`)
  out += '\n-- Extensions the schema relies on (see the cron file for versions): pg_cron, pg_net, pgcrypto, uuid-ossp, supabase_vault.\n'
  out += '\n-- Enum types (labels in order):\n'
  for (const [name, labels] of [...enums].sort()) out += `CREATE TYPE public.${ident(name)} AS ENUM (${labels.map(q).join(', ')});\n`
  for (const t of [...tables].sort((a, b) => a.name.localeCompare(b.name))) {
    const name = t.name.replace(/^public\./, '')
    out += `\nCREATE TABLE public.${ident(name)} (\n`
    out += t.columns.map(c => {
      let type = c.data_type === 'USER-DEFINED' ? `public.${ident(c.format)}` : c.data_type === 'ARRAY' ? `${c.format.replace(/^_/, '')}[]` : c.data_type
      let s = `  ${ident(c.name)} ${type}`
      if (c.default_value != null) s += ` DEFAULT ${c.default_value}`
      if (!c.options.includes('nullable')) s += ' NOT NULL'
      return s
    }).join(',\n')
    out += '\n);\n'
    const comments = t.columns.filter(c => c.comment)
    for (const c of comments) out += `COMMENT ON COLUMN public.${ident(name)}.${ident(c.name)} IS ${q(c.comment)};\n`
  }
  return out
}

function readmeMd(stamp, counts) {
  return `# Schema baseline (reference only)

These files describe what the live database looked like on **{DATE}**. They are a reading aid and a diff target. **Never apply them.**
The only files that change the database are the ones in \`supabase/migrations/\`, applied by hand (see \`docs/RUNBOOK.md\`).

The repository is public. Nothing in here is data: no rows, no emails, no names, no user or trip ids, no keys. Every token in a scheduled job is replaced by a placeholder, and \`build-baseline.mjs\` refuses to write a file that still looks like it holds a secret.

| File | What it holds | How good it is |
|---|---|---|
| \`${stamp}_baseline_schema.sql\` | Enum types, tables, columns, defaults | **Reconstructed, approximate.** Built from the Supabase table list, not from \`pg_dump\`. Known gaps are listed at the top of the file. |
| \`${stamp}_baseline_constraints_indexes.sql\` | Foreign keys, unique and check constraints, ${counts.indexes} indexes, realtime publications | **Dumped, exact.** Primary keys are reconstructed (their unique index is exact). |
| \`${stamp}_baseline_functions.sql\` | All ${counts.functions} functions in \`public\`: bodies, \`search_path\`, security definer flag, who may execute | **Dumped, exact.** |
| \`${stamp}_baseline_policies.sql\` | Row level security switched on for ${counts.rls} tables, ${counts.policies} policies | **Dumped, exact.** |
| \`${stamp}_baseline_triggers.sql\` | ${counts.triggers} triggers (public, storage, and the three on \`auth.users\`) | **Dumped, exact.** |
| \`${stamp}_baseline_grants.sql\` | Table privileges for \`anon\` and \`authenticated\` | **Dumped, exact** for tables. |
| \`${stamp}_baseline_storage.sql\` | Storage buckets and the policies on \`storage.objects\` | **Dumped, exact.** |
| \`${stamp}_baseline_cron.sql\` | Scheduled jobs and installed extensions | **Dumped, tokens redacted.** |
| \`manifest.json\` | A name and a short hash of every object above | Used by \`scripts/check-live-drift.mjs\`. |
| \`build-baseline.mjs\` | The script that writes all of the above from a folder of catalogue dumps | |

## What is missing
- Exact table DDL (\`pg_dump\`). It needs Docker or a Postgres 17 client, which was not available. Until then the schema file is the approximation above. Replacing it is a one-off task in the runbook.
- Column-level grants, sequence grants, default privileges, and the grants on functions beyond the \`acl\` comment (the dump query for them failed once and was not retried).
- The Auth settings (leaked-password protection, rate limits, email templates, redirect URLs), Edge Function secrets, and the vault: names only, never values. They live in the Supabase dashboard.
- Data. By design.

## Refreshing
1. Run the queries in \`CAPTURE_QUERIES\` (top of \`build-baseline.mjs\`) read-only against the live project, one \`<name>.rows.json\` per query (the runbook shows the command).
2. \`node supabase/baseline/build-baseline.mjs <folder>\`.
3. \`git diff supabase/baseline\` is the schema change since last time. Commit it with the migration that caused it.
4. \`node scripts/check-live-drift.mjs --from-dir <folder>\` (or \`--live\`) tells you whether live still matches the committed manifest. Run it before each migration batch.
`
}

// ---------------------------------------------------------------------------------------------------------------------------------
export function loadRows(dir) {
  const rd = f => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))
  const rows = {}
  for (const k of Object.keys(CAPTURE_QUERIES)) {
    const f = `${k}.rows.json`
    rows[k] = fs.existsSync(path.join(dir, f)) ? rd(f) : []
  }
  if (fs.existsSync(path.join(dir, 'list_tables_verbose.json'))) rows.list_tables = rd('list_tables_verbose.json')
  return rows
}

export function buildAll(r, { stamp, date }) {
  if (!r.functions.length || !r.policies.length) throw new Error('functions / policies rows are empty: wrong folder?')
  const files = {
    [`${stamp}_baseline_functions.sql`]: functionsSql(r),
    [`${stamp}_baseline_policies.sql`]: policiesSql(r),
    [`${stamp}_baseline_triggers.sql`]: triggersSql(r),
    [`${stamp}_baseline_grants.sql`]: grantsSql(r),
    [`${stamp}_baseline_storage.sql`]: storageSql(r),
    [`${stamp}_baseline_cron.sql`]: cronSql(r),
    [`${stamp}_baseline_constraints_indexes.sql`]: constraintsIndexesSql(r),
  }
  if (r.list_tables) files[`${stamp}_baseline_schema.sql`] = schemaSql(r)
  const counts = { functions: r.functions.length, policies: r.policies.filter(p => p.schemaname === 'public').length, triggers: r.triggers.length, indexes: r.indexes.length, rls: r.rls.length }
  files['README.md'] = readmeMd(stamp, counts)
  for (const k of Object.keys(files)) files[k] = files[k].replaceAll('{DATE}', date)
  const manifest = { note: 'Names and hashes only (no definitions, no data). Compared by scripts/check-live-drift.mjs.', captured: date, ...fingerprints(r) }
  files['manifest.json'] = JSON.stringify(manifest, null, 1) + '\n'
  for (const [name, text] of Object.entries(files)) assertClean(name, text)
  return files
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const dir = args.find(a => !a.startsWith('--'))
  if (!dir) { console.error('usage: node supabase/baseline/build-baseline.mjs <rows-dir> [--stamp 20261221] [--date 2026-12-21]'); process.exit(2) }
  const opt = n => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined }
  const date = opt('--date') ?? new Date().toISOString().slice(0, 10)
  const stamp = opt('--stamp') ?? date.replaceAll('-', '') + '000000'
  const out = path.dirname(fileURLToPath(import.meta.url))
  const files = buildAll(loadRows(dir), { stamp, date })
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(out, name), text)
  console.log(`wrote ${Object.keys(files).length} files to ${out}`)
}
