/** Money is written only by database functions (20261223150000 / 160000). This holds the web app to that: no table write on a money table anywhere in src. */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const MONEY = 'settlements|expenses|expense_splits|expense_line_items|expense_item_claims|expense_allocation_links|expense_claim_responses|settlement_carryovers'

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return sources(path)
    return /\.tsx?$/.test(name) && !/\.test\./.test(name) && name !== 'database.types.ts' ? [path] : []
  })
}

describe('no direct money writes', () => {
  it('no from(<money table>) chain inserts, updates, upserts or deletes', () => {
    const found: string[] = []
    for (const path of sources('src')) {
      const text = readFileSync(path, 'utf8')
      for (const m of text.matchAll(new RegExp(`(?:from|table)\\(\\s*['"\`](${MONEY})['"\`]`, 'g'))) {
        // the rest of this line, then the lines that carry the same chain on (they start with a dot)
        const [first, ...rest] = text.slice(m.index).split('\n')
        let chain = first
        for (const line of rest) {
          if (!line.trim().startsWith('.')) break
          chain += line.trim()
        }
        if (/\.(insert|update|upsert|delete)\(/.test(chain)) found.push(`${path}: ${m[1]}`)
      }
    }
    expect(found).toEqual([])
  })
})
