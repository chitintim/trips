/**
 * A scheduled job's command holds the project service key on the live database. No script, tool or SQL file in the repo may read it out of
 * `cron.job` (or `cron.job_run_details`, which has the same column). Allowed: testing it inside the database (`command ~ '...'`, `command = '...'`),
 * hashing it there (`md5(... command ...)`), and editing it in place (`cron.alter_job`). Tests with a made-up cron table are not checked.
 */
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { PGlite } from '@electric-sql/pglite'
import { describe, expect, it } from 'vitest'

const ROOT = resolve(__dirname, '../..')
const CHECKED = ['scripts', 'tools', 'supabase', 'docs', '.github']
const SKIPPED = ['supabase/tests', 'node_modules']
// ONE FILE, ALREADY RUN ON LIVE, is kept word for word as it was run, although its steps 8e and 8g read the command into a variable. The exception is that exact
// text and nothing else: change one byte of it and the file is checked like any other. Do not run those two steps again (an error there can quote the command).
const AS_RUN: Record<string, string> = { 'supabase/rehearsal/20261222150000_reminders_cron_cutover.sql': '6a9f56ea789fb3f9477934996418c23bb2ddaad2d7b672b835c550d4e3c4b815' }
const asRun = (file: string, text: string) => AS_RUN[file] === createHash('sha256').update(text).digest('hex')

/** Takes out every `name(...)`, brackets and quoted text included. */
function without(text: string, name: RegExp): string {
  let out = text
  for (let at = out.search(name); at >= 0; at = out.search(name)) {
    let depth = 0
    let quote = ''
    let end = out.indexOf('(', at)
    for (; end < out.length; end++) {
      const c = out[end]
      if (quote) quote = c === quote ? '' : quote
      else if (c === "'") quote = c
      else if (c === '(') depth++
      else if (c === ')' && --depth === 0) break
    }
    out = out.slice(0, at) + ' ' + out.slice(end + 1)
  }
  return out
}

function readsCommand(statement: string): boolean {
  if (!/\b(select|copy|table|returning)\b/i.test(statement) || !/\bcron\.job(_run_details)?\b/i.test(statement)) return false
  if (!/\b(from|join|copy|table|into|update)\s+cron\.job(_run_details)?\b/i.test(statement)) return false
  const rest = without(without(statement, /\bmd5\s*\(/i), /\bcron\.alter_job\s*\(/i)
    // A yes or no about the command, not its text.
    .replace(/\bcommand\s*(!~\*?|~\*?|=|<>)\s*'(?:[^']|'')*'/gi, ' ')
  const everyColumn = /(\bselect\b|\breturning\b|,)\s*(distinct\s+)?(\w+\.)?\*(?!\s*\d)/i.test(rest) || /\b(to_json|to_jsonb|row_to_json)\s*\(\s*\w+\s*\)/i.test(rest)
  return /\bcommand\b/i.test(rest) || everyColumn || /\b(copy|table)\s+cron\.job/i.test(rest)
}

/** The statements of a file. In a script a query is a string, so each string is looked at by itself. */
function statements(file: string, text: string): string[] {
  if (/\.(m?js|cjs|ts)$/.test(file)) {
    const code = text.replace(/^\s*(\/\/|\/\*|\*).*$/gm, '')
    return code.match(/`(?:\\.|[^`\\])*`|'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"/g) ?? []
  }
  return file.endsWith('.md') ? text.split(/```|`|\n\n/).flatMap(sqlStatements) : sqlStatements(text)
}

/** Split at each `;` that is not inside quoted text, the `--` comments taken out. */
const sqlStatements = (text: string): string[] => text.replace(/(^|\s)--.*$/gm, '$1').match(/(?:'(?:[^']|'')*'|[^;])+/g) ?? []

const offences = (file: string, text: string) => statements(file, text).filter(readsCommand)

function files(dir: string): string[] {
  return readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((e) => {
    const path = `${dir}/${e.name}`
    if (SKIPPED.some((s) => path === s || e.name === s)) return []
    return e.isDirectory() ? files(path) : /\.(sql|m?js|cjs|ts|sh|ya?ml|md)$/.test(e.name) ? [path] : []
  })
}

describe("a scheduled job's command is never read out of the database", () => {
  it('no script, tool, SQL file or written instruction in the repo selects it', () => {
    const all = CHECKED.flatMap(files)
    expect(all).toContain('supabase/baseline/build-baseline.mjs')
    expect(all).toContain('scripts/check-live-drift.mjs')
    const found = all.flatMap((file) => {
      const text = readFileSync(join(ROOT, file), 'utf8')
      return asRun(file, text) ? [] : offences(file, text).map((s) => `${file}: ${s.trim().slice(0, 120)}`)
    })
    expect(found).toEqual([])
  })

  it('excepts the one file that was run on live only as long as it reads exactly as it was run', () => {
    for (const file of Object.keys(AS_RUN)) {
      const text = readFileSync(join(ROOT, file), 'utf8')
      expect(asRun(file, text), file).toBe(true)
      expect(offences(file, text).length, file).toBeGreaterThan(0)
      expect(asRun(file, `${text}\n`), file).toBe(false)
    }
  })

  it('knows the ways of reading it', () => {
    for (const bad of [
      'SELECT jobid, jobname, schedule, active, command FROM cron.job ORDER BY jobid',
      'select * from cron.job',
      'select j.* from cron.job j',
      'select to_jsonb(j) from cron.job j',
      "select command into c from cron.job where jobname = 'x'",
      'select d.status, j.command from public.t d join cron.job j on true',
      'select (select 1), command from cron.job',
      'select * from cron.job_run_details order by start_time desc limit 3',
      'copy cron.job to stdout',
    ])
      expect(offences('x.sql', bad), bad).toHaveLength(1)
    expect(offences('x.mjs', 'const q = `SELECT command FROM cron.job`')).toHaveLength(1)
    for (const fine of [
      'select jobid, jobname, schedule, active from cron.job',
      'select md5(btrim(regexp_replace(command, \'a)\', \'\', \'g\'))) as command_md5 from cron.job',
      "select jobname, command ~ 'x-cron-secret' as sends_secret from cron.job",
      "select count(*) from cron.job where jobname = 'x' and command = 'select 1'",
      "select cron.alter_job(jobid, command := regexp_replace(command, 'a', 'b')) from cron.job where command !~ 'b'",
      '-- never select command from cron.job',
      "select count(*) from cron.job where command = 'select public.f();'",
    ])
      expect(offences('x.sql', fine), fine).toEqual([])
  })

  it("the drift check's query returns a hash of each command, the same whichever key is in it, and none of its text", async () => {
    const baseline = await import(pathToFileURL(join(ROOT, 'supabase/baseline/build-baseline.mjs')).href)
    const db = new PGlite()
    await db.exec('CREATE SCHEMA cron; CREATE TABLE cron.job (jobid int, jobname text, schedule text, active boolean, command text)')
    // Made up here, so that nothing shaped like a key is written in the file.
    const command = (key: string) => `\n  SELECT net.http_post(\n    headers := '{"Authorization": "Bearer ${key}"}'::jsonb,\n    body := '{}'::jsonb\n  );\n  `
    const jwt = (c: string) => ['eyJ' + c.repeat(20), c.repeat(20), c.repeat(20)].join('.')
    const commands = [command(jwt('a')), command(jwt('b')), command('k'.repeat(32))]
    for (const [i, text] of commands.entries()) await db.query('INSERT INTO cron.job VALUES ($1, $2, $3, true, $4)', [i, `job-${i}`, '0 * * * *', text])
    const rows = (await db.query<Record<string, unknown>>(baseline.CAPTURE_QUERIES.cron)).rows
    await db.close()

    expect(Object.keys(rows[0]).sort()).toEqual(['active', 'command_md5', 'jobid', 'jobname', 'schedule'])
    const expected = baseline.md5(baseline.redact(commands[0]).replace(/\s+/g, ' ').trim())
    expect(rows.map((r) => r.command_md5)).toEqual([expected, expected, expected])
    expect(() => baseline.fingerprints({ cron: rows })).not.toThrow()
    expect(() => baseline.fingerprints({ cron: [{ jobname: 'x', schedule: 's', active: true, command: 'text' }] })).toThrow(/never the command/)
  }, 60_000)
})
