import { describe, expect, it } from 'vitest'
import { TRIP_HUES, tripHue } from './tripColour'

describe('trip colour', () => {
  it('gives the same trip the same hue, always one of the six', () => {
    const ids = Array.from({ length: 200 }, (_, i) => `trip-${i}`)
    for (const id of ids) expect(TRIP_HUES).toContain(tripHue(id))
    expect(tripHue('trip-1')).toBe(tripHue('trip-1'))
    expect(new Set(ids.map(tripHue)).size).toBe(TRIP_HUES.length)
  })
})
