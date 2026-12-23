import { describe, expect, it } from 'vitest'
import { namesList } from './whoWasThere'

const NAMES: Record<string, string> = { a: 'Marcus Oyelaran', b: 'Priya Raman', c: 'Alexander Featherstonehaugh', d: 'Olivia Harrington', e: 'Jun Tanaka', f: 'Elif Yilmaz', g: 'Tom Whitfield' }
const nameOf = (id: string) => NAMES[id]!

describe('the names on "Same as last time"', () => {
  it('names everybody while the line is short', () => {
    expect(namesList(['a', 'me', 'b'], 'me', nameOf)).toBe('You, Marcus Oyelaran and Priya Raman')
  })
  it('says a long list short, you first, and how many more', () => {
    const said = namesList(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'me'], 'me', nameOf)
    expect(said).toBe('You, Marcus Oyelaran, Priya Raman and 5 more')
    expect(said.length).toBeLessThan(120)
  })
  it('keeps very long names under the limit too', () => {
    const long = (id: string) => `${id} ${'x'.repeat(60)}`
    expect(namesList(['a', 'b', 'c', 'd', 'e'], 'me', long).length).toBeLessThan(120)
  })
})
