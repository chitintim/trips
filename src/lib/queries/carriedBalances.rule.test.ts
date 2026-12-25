// Balances carried from another trip move every money figure. A screen that reads them as "none" until they arrive shows a figure that is wrong and a button
// that then goes. So there is one way to read them, `useCarriedBalances`, which says whether they have arrived, and every reader has to look.
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const src = path.resolve(__dirname, '../..')
const files = (readdirSync(src, { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f)).map((f) => f.split(path.sep).join('/'))
const read = (f: string) => readFileSync(path.join(src, f), 'utf8')
const SHARED = 'lib/queries/useCarriedBalances.ts'

describe('carried balances are read one way', () => {
  it('nothing but the shared hook uses the bare query', () => {
    expect(files.filter((f) => f !== SHARED && f !== 'lib/queries/useSettlements.ts' && /\buseSettlementCarryovers\b/.test(read(f)))).toEqual([])
  })

  it('every reader of the shared hook looks at whether they have arrived', () => {
    const readers = files.filter((f) => f !== SHARED && /\buseCarriedBalances\(/.test(read(f)))
    expect(readers.length).toBeGreaterThan(10)
    expect(readers.filter((f) => !/\bcarried\.(pending|known|query)\b/.test(read(f)))).toEqual([])
  })
})
