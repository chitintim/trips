// @vitest-environment node
// THE LAST STEP OF THE FOURTH BATCH (supabase/migrations/…_last_step_users_column_lockdown.sql) lets a signed-in person select only some columns of `users`, their own row included.
// This test reads the app's source and fails on any query that asks for more, so that the app can never come to need another person's address, free-text payment field, payment
// handles, email settings or time zone from a table. Own row: get_my_profile(). Others: get_trip_emails, get_payees, list_users_for_admin, get_trip_people.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import allowlist from './contact-columns-allowlist.json'

const ROOT = join(__dirname, '..', '..', '..')

/** The columns the migration grants, read from the migration itself. */
const ALLOWED = (() => {
  const dir = join(ROOT, 'supabase', 'migrations')
  const file = readdirSync(dir).find((f) => f.endsWith('_users_column_lockdown.sql'))!
  const grant = /GRANT SELECT \(([^)]+)\) ON TABLE public\.users TO authenticated/.exec(readFileSync(join(dir, file), 'utf8'))!
  return new Set(grant[1].split(',').map((c) => c.trim()))
})()

/** Columns of a select list that are not allowed. Nested embeds (`name(...)`) are their own matches, so they are dropped here. */
export function refused(columns: string): string[] {
  let flat = columns
  for (let prev = ''; prev !== flat; ) {
    prev = flat
    flat = flat.replace(/[\w!:.]+\s*\([^()]*\)/g, '')
  }
  return flat
    .split(',')
    .map((c) => c.trim().split(':').pop()!.trim())
    .filter((c) => c !== '' && !ALLOWED.has(c))
}

/** `users(...)`, `user:users!fk (...)` and `alias:<column that points at users> (...)` anywhere in a select string. */
const EMBED = /(?:\busers(?:!\w+)?|\b\w+\s*:\s*(?:user_id|paid_by|from_user_id|to_user_id|created_by|actor|author|done_by|used_by)(?:!\w+)?)\s*\(/g

function embeds(text: string): string[] {
  const out: string[] = []
  for (const m of text.matchAll(EMBED)) {
    let depth = 1
    let i = m.index + m[0].length
    const from = i
    for (; i < text.length && depth > 0; i++) depth += text[i] === '(' ? 1 : text[i] === ')' ? -1 : 0
    if (depth === 0) out.push(text.slice(from, i - 1))
  }
  return out
}

export interface Offence {
  line: number
  what: string
}

/** Every way a file asks for a column it may not have, one entry per query, with the line it is on. */
export function located(source: string, constants: Record<string, string> = {}): Offence[] {
  // comments go, their line breaks stay, so that the line numbers are the file's
  const blank = (s: string) => s.replace(/[^\n]/g, '')
  const code = source.replace(/\/\*[\s\S]*?\*\//g, blank).replace(/^[^\S\n]*\/\/.*$/gm, '')
  const fill = (s: string) => s.replace(/\$\{(\w+)\}/g, (all, name) => constants[name] ?? all)
  const lineAt = (index: number) => code.slice(0, index).split('\n').length
  const found: Offence[] = []
  // 1. a read of the table itself
  for (const m of code.matchAll(/\b(?:from|table)\(\s*['"]users['"][^)]*\)/g)) {
    const chain = code.slice(m.index + m[0].length, m.index + m[0].length + 400).split(/\b(?:from|table)\(|\n\s*\n/)[0]
    const select = /\.select\(\s*(?:(['"`])([\s\S]*?)\1|([A-Z_][A-Z0-9_]*)|(\)))/.exec(chain)
    if (!select) continue
    const list = select[4] ? '*' : fill(select[3] ? (constants[select[3]] ?? '*') : select[2])
    const bad = refused(list)
    if (bad.length) found.push({ line: lineAt(m.index), what: `users: ${bad.join(', ')}` })
  }
  // 2. embedded in a read of another table
  // (a backslash is taken by the first branch only: taken by both, a quote left open inside a regular expression makes the search run for ever)
  for (const literal of code.matchAll(/(['"`])((?:\\[\s\S]|(?!\1)[^\\])*?)\1/g)) {
    const text = fill(literal[2])
    let from = 0
    for (const list of embeds(text)) {
      const at = text.indexOf(list, from)
      from = at + 1
      const bad = refused(list)
      if (bad.length) found.push({ line: lineAt(literal.index) + text.slice(0, at).split('\n').length - 1, what: `embed: ${bad.join(', ')}` })
    }
  }
  // 3. somebody else's payment handles straight from their table (your own, by .eq on your id, is fine)
  for (const m of code.matchAll(/\b(?:from|table)\(\s*['"]payment_handles['"][^)]*\)/g)) {
    const chain = code.slice(m.index + m[0].length, m.index + m[0].length + 300).split(/\n\s*\n/)[0]
    if (/\.select\(/.test(chain) && !/\.eq\(\s*['"]user_id['"]/.test(chain)) found.push({ line: lineAt(m.index), what: 'payment_handles: of other people' })
  }
  return found
}

export const offences = (source: string, constants: Record<string, string> = {}): string[] => located(source, constants).map((o) => o.what)

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return sources(path)
    return /\.tsx?$/.test(name) && !/\.(test|spec)\.tsx?$|database\.types\.ts$/.test(name) ? [path] : []
  })
}

function scan(): Record<string, Offence[]> {
  const files = sources(join(ROOT, 'src'))
  const constants: Record<string, string> = {}
  for (const f of files) for (const m of readFileSync(f, 'utf8').matchAll(/const ([A-Z_][A-Z0-9_]*)\s*=\s*'([^']*)'/g)) constants[m[1]] = m[2]
  const out: Record<string, Offence[]> = {}
  for (const f of files) {
    const found = located(readFileSync(f, 'utf8'), constants)
    if (found.length) out[relative(ROOT, f)] = found
  }
  return out
}

/**
 * KNOWN FAILING (the app hand-off, review 122 B1): what still asks for too much is listed in contact-columns-allowlist.json, one entry per query. THE LAST STEP MAY BE
 * APPLIED ONLY WHEN THAT FILE IS `{}` AND THAT APP IS LIVE. Fixing a query removes its entry (the test fails until it does). Never add one.
 */
const KNOWN: Record<string, string[]> = allowlist

/** `file:line  what` for every offending query found now. */
const report = (found: Record<string, Offence[]>) =>
  Object.entries(found).flatMap(([file, list]) => [...list].sort((a, b) => a.line - b.line).map((o) => `  ${file}:${o.line}  ${o.what}`)).sort()

describe('no query asks a users row for more than names and pictures', () => {
  it('the detector sees each way of asking', () => {
    expect(offences(`supabase.from('users').select('*').eq('id', id)`)).toHaveLength(1)
    expect(offences(`supabase.from('users').select().eq('id', id)`)).toHaveLength(1)
    expect(offences(`(supabase as any).from('users').select('id, full_name, email')`)).toEqual(['users: email'])
    expect(offences(`table('users').select('time_zone' as never)`)).toEqual(['users: time_zone'])
    expect(offences(`from('users').select(COLS)`, { COLS: 'id, payment_details' })).toEqual(['users: payment_details'])
    expect(offences("from('x').select(`*, user:user_id (${COLS})`)", { COLS: 'id, email' })).toEqual(['embed: email'])
    expect(offences(`from('x').select('*, splits:expense_splits(*, user:user_id(*))')`)).toEqual(['embed: *'])
    expect(offences(`from('x').select('user:users(*)')`)).toEqual(['embed: *'])
    expect(offences(`from('x').select('*, user:users!fk (id, role)')`)).toEqual(['embed: role'])
    expect(offences(`from('payment_handles' as never).select('handles').in('user_id', ids)`)).toEqual(['payment_handles: of other people'])
  })

  it('and lets the harmless ones by', () => {
    expect(offences(`from('users').select('full_name').eq('id', id)`)).toEqual([])
    expect(offences(`from('users').update({ full_name }).eq('id', id)`)).toEqual([])
    expect(offences(`from('users').update(x).eq('id', id).select('id')`)).toEqual([])
    expect(offences(`from('x').select('*, user:users!fk (id, full_name, avatar_url, avatar_data)')`)).toEqual([])
    expect(offences(`from('payment_handles').select('handles').eq('user_id', me)`)).toEqual([])
    expect(offences(`supabase.rpc('get_my_profile')`)).toEqual([])
  })

  it('the source asks for nothing new (and the list of what is left only shrinks)', () => {
    const found = scan()
    const lines = report(found)
    if (lines.length) process.stderr.write(`\nKNOWN FAILING: ${lines.length} queries still ask a users row for more than names and pictures:\n${lines.join('\n')}\n`)
    const now = Object.fromEntries(Object.entries(found).map(([file, list]) => [file, list.map((o) => o.what).sort()]))
    expect(now, `offending queries now:\n${lines.join('\n')}`).toEqual(KNOWN)
  })

  it('reports the line of the query', () => {
    expect(located("// a\n/* b\n */\nfrom('users').select('email')\n\nfrom('x').select(`*,\n  user:user_id (email)`)").map((o) => o.line)).toEqual([4, 7])
  })
})
