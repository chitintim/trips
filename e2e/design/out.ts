import path from 'node:path'

export const OUT = path.resolve(process.env.DESIGN_OUT ?? 'test-results/design')
export const SHOTS = path.join(OUT, 'shots')
export const MEASUREMENTS = path.join(OUT, 'measurements')
export const TEXT = path.join(OUT, 'text')

/**
 * DESIGN_TRIP_SET=cool|wide: pictures of one set of date-tile colours, on the six screens that show them, with the set in each file's name. It adds to a
 * folder that already holds a run, so both sets can sit beside each other.
 */
export const TRIP_SET = tripSet(process.env.DESIGN_TRIP_SET)
/** A run without DESIGN_TRIP_SET pictures these in both sets as well: the dashboard and one trip's Today. */
export const BOTH_SETS_SCREENS = [4, 10]
export const TRIP_SET_SCREENS = [3, 4, 5, 10, 126, 131]

function tripSet(value: string | undefined): 'cool' | 'wide' | undefined {
  if (!value) return undefined
  if (value !== 'cool' && value !== 'wide') throw new Error(`DESIGN_TRIP_SET is "cool" or "wide", not "${value}"`)
  return value
}
