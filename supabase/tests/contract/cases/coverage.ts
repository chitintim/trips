/**
 * The class stays closed: every database function the front end calls, and every table it writes, must have been called successfully by a case above.
 * A new `.rpc('…')` or a new direct write fails here until someone adds a case that runs the app's own code for it.
 */
import fs from 'node:fs'
import path from 'node:path'
import { expect, it } from 'vitest'
import list from '../../lib/client-rpcs.json'
import { ROOT } from '../../lib/base.mjs'

function sources(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) return e.name === 'test' ? [] : sources(p)
    return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [p] : []
  })
}

/** `table:op` for every write the source makes: a `.from('t')` chain, or one of the three checked helpers. */
export function tableWrites(): string[] {
  const found = new Set<string>()
  for (const file of sources(path.join(ROOT, 'src'))) {
    const text = fs.readFileSync(file, 'utf8').replace(/^\s*(\/\/|\*|\/\*).*$/gm, '')
    for (const m of text.matchAll(/\b(?:from|table)\(\s*'([a-z_]+)'(?: as never)?\s*\)\s*\.(insert|update|upsert|delete)\(/g)) {
      if (!text.slice(Math.max(0, m.index! - 8), m.index).includes('storage')) found.add(`${m[1]}:${m[2]}`)
    }
    for (const m of text.matchAll(/\b(insertIdempotent|updateChecked|deleteChecked)(?:<[^()]*?>)?\(\s*'([a-z_]+)'/g)) {
      found.add(`${m[2]}:${m[1] === 'insertIdempotent' ? 'insert' : m[1] === 'updateChecked' ? 'update' : 'delete'}`)
    }
  }
  return [...found].sort()
}

export function coverage(seen: Set<string>) {
  it('every database function the app calls has been run against the database', () => {
    expect(list.src.filter((name) => !seen.has(name))).toEqual([])
  })
  it('every table the app writes directly has been written by its own code', () => {
    expect(tableWrites().filter((w) => !seen.has(w))).toEqual([])
    console.log(`contract coverage: ${list.src.length} database functions, ${tableWrites().length} direct table writes`)
  })
}
