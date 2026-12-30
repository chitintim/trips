// Review 182: having made a trip grants no power on it and no sight of it. The database's half is swept in supabase/tests/pglite/creator_rule.mjs;
// this is the screens' and functions' half: a trip's `created_by` compared with a person, or `isTripCreator` used, only where it is listed here.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/** File -> why it may. Deleting a trip is the one place: there being its maker NARROWS what an organiser may do. */
const ALLOWED: Record<string, string> = {
  'src/hooks/useTripPermissions.ts': 'works out isTripCreator for the delete menu; it is no part of canManageTrip',
  'src/pages/TripDetail.tsx': 'the delete entry of the trip menu (maker AND organiser)',
}
const COMPARES = /(trip\??\.created_by|tripCreatedBy)\s*[!=]==|[!=]==\s*[\w?.]*(trip\??\.created_by|tripCreatedBy)|\bisTripCreator\b|organiserIds\.add\([^)]*created_by|trip\??\.created_by\]/

const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? sources(join(dir, e.name)) : /\.tsx?$/.test(e.name) && !/\.(test|pw|spec|testkit)\./.test(e.name) ? [join(dir, e.name)] : []))

describe('a trip maker is checked for only where deleting a trip asks', () => {
  it('no screen or function compares a trip’s maker with a person outside the list', () => {
    const found = [...sources('src'), ...sources('supabase/functions')].filter((file) => COMPARES.test(readFileSync(file, 'utf8')))
    expect(found.sort()).toEqual(Object.keys(ALLOWED).sort())
  })

  it('would see one', () => {
    for (const line of ['if (trip.created_by === userId)', 'const x = userId === input.tripCreatedBy', 'organiserIds.add(s.trip.created_by)', 'viewer.isTripCreator']) expect(line).toMatch(COMPARES)
  })
})
