#!/usr/bin/env node
// Compares the live database with the committed baseline (supabase/baseline/manifest.json). Read-only. Run it before each migration batch and after it.
//
//   node scripts/check-live-drift.mjs --from-dir <folder of *.rows.json>   compare a dump you already took (no network)
//   node scripts/check-live-drift.mjs --live                               take the dump now, read-only, through the Supabase CLI
//   node scripts/check-live-drift.mjs --live --update                      ... and rewrite the baseline files (supabase/baseline/) from it
//   Options: --project <ref> (default vrmhwfrpdaiovulornli), --keep <dir> (keep the fresh dump there), --only functions,policies,... , --json
//
// Exit 0 = no difference, 1 = live differs from the baseline, 2 = the check could not run.
// What counts as a difference: an object (function, policy, trigger, constraint, index, grant, RLS state, cron job, bucket, table) that was added, removed or
// changed on live since the baseline. A new migration that you have just applied WILL show up: that is the point; refresh the baseline in the same commit.
// It never prints a definition, only names, so its output is safe to paste into a chat or an issue.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const baselineDir = path.join(root, 'supabase', 'baseline')
const { CAPTURE_QUERIES, fingerprints, loadRows, buildAll } = await import(pathToFileURL(path.join(baselineDir, 'build-baseline.mjs')).href)

const args = process.argv.slice(2)
const flag = n => args.includes(n)
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d }

export function diffFingerprints(base, fresh, only) {
  const out = []
  for (const kind of Object.keys(base)) {
    if (kind === 'note' || kind === 'captured') continue
    if (only && !only.includes(kind)) continue
    const a = base[kind] ?? {}, b = fresh[kind] ?? {}
    for (const k of Object.keys(b)) if (!(k in a)) out.push({ kind, change: 'added on live', name: k })
    for (const k of Object.keys(a)) if (!(k in b)) out.push({ kind, change: 'missing on live', name: k })
    for (const k of Object.keys(a)) if (k in b && a[k] !== b[k]) out.push({ kind, change: 'changed on live', name: k })
  }
  return out
}

function runQuery(project, sql) {
  // The read-only flag makes the CLI refuse anything that writes. Credentials come from the CLI's own login; they are never read or printed here.
  const r = spawnSync('npx', ['-y', 'supabase@latest', 'db', 'query', `--remote=${project}`, '--read-only', sql], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
  if (r.status !== 0) throw new Error(`query failed (exit ${r.status}): ${(r.stderr || r.stdout || '').slice(0, 300)}`)
  const text = r.stdout.trim()
  const start = text.search(/[[{]/)
  const json = JSON.parse(text.slice(start)) // the CLI prints either a bare array or { boundary, rows: [...] }
  return Array.isArray(json) ? json : json.rows
}

function main() {
  let rows, dir = opt('--from-dir')
  const manifestPath = path.join(baselineDir, 'manifest.json')
  if (!fs.existsSync(manifestPath)) { console.error('supabase/baseline/manifest.json is missing: build the baseline first (supabase/baseline/README.md).'); return 2 }
  const base = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))

  if (flag('--live')) {
    const project = opt('--project', 'vrmhwfrpdaiovulornli')
    dir = opt('--keep') ?? fs.mkdtempSync(path.join(os.tmpdir(), 'trips-live-dump-'))
    fs.mkdirSync(dir, { recursive: true })
    for (const [name, sql] of Object.entries(CAPTURE_QUERIES)) {
      try { fs.writeFileSync(path.join(dir, `${name}.rows.json`), JSON.stringify(runQuery(project, sql))) } catch (e) { console.error(`could not read "${name}" from live: ${e.message}`); return 2 }
    }
    // Table columns come from list_tables (an MCP tool); the live run cannot take them, so reuse the committed ones: tables are then not compared.
    console.error('note: table columns are not compared in --live mode (they come from the Supabase table list, not SQL); everything else is.')
  } else if (!dir) { console.error('give --from-dir <folder> or --live'); return 2 }

  rows = loadRows(dir)
  if (!rows.functions.length) { console.error(`no functions found in ${dir}: wrong folder?`); return 2 }
  const only = opt('--only')?.split(',')
  let fresh
  try { fresh = fingerprints(rows) } catch (e) { console.error(e.message); return 2 }
  if (flag('--live')) delete fresh.tables
  const diffs = diffFingerprints(flag('--live') ? { ...base, tables: undefined } : base, fresh, only)

  if (flag('--live') && flag('--update')) {
    const date = new Date().toISOString().slice(0, 10)
    const prior = fs.readdirSync(baselineDir).find(f => /^\d{14}_baseline_functions\.sql$/.test(f))
    const stamp = prior ? prior.slice(0, 14) : date.replaceAll('-', '') + '000000'
    const hasTables = Boolean(rows.list_tables)
    if (!hasTables) console.error('note: no list_tables_verbose.json in the dump, so the approximate schema file and the table hashes are left as they are.')
    const files = buildAll(rows, { stamp, date })
    if (!hasTables) { delete files[`${stamp}_baseline_schema.sql`]; const m = JSON.parse(files['manifest.json']); m.tables = base.tables; files['manifest.json'] = JSON.stringify(m, null, 1) + '\n' }
    for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(baselineDir, name), text)
    console.log(`baseline rewritten (${Object.keys(files).length} files). Review with: git diff --stat supabase/baseline`)
  }

  if (flag('--json')) console.log(JSON.stringify(diffs, null, 1))
  else if (!diffs.length) console.log(`No drift: live matches the baseline (${Object.entries(fresh).map(([k, v]) => `${Object.keys(v).length} ${k}`).join(', ')}).`)
  else {
    console.log(`DRIFT: ${diffs.length} difference(s) between live and supabase/baseline (captured ${base.captured}):`)
    for (const d of diffs) console.log(`  ${d.kind.padEnd(12)} ${d.change.padEnd(16)} ${d.name}`)
    console.log('\nIf you just applied a migration, refresh the baseline in the same commit: node scripts/check-live-drift.mjs --live --update')
  }
  return diffs.length ? 1 : 0
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exit(main())
