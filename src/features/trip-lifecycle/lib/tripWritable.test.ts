import { describe, expect, it } from 'vitest'
import { tripWriteState, type TripWriteViewer } from './tripWritable'

const open = {}
const frozen = { settlement_snapshot: { transactions: [] } }
const archived = { archived_at: '2026-01-01T00:00:00Z' }
const both = { ...archived, ...frozen }

const admin: TripWriteViewer = { isSiteAdmin: true }
const organiser: TripWriteViewer = { isTripOrganizer: true }
const creator: TripWriteViewer = { isTripCreator: true }
const person: TripWriteViewer = {}

const rows: Array<[string, object, TripWriteViewer, string | null, string | null, boolean, boolean, boolean]> = [
  // state, trip, viewer, readOnly, moneyLocked, canMarkPaid, canManage, canUnarchive
  ['open, admin', open, admin, null, null, true, true, false],
  ['open, organiser', open, organiser, null, null, true, true, false],
  ['open, creator', open, creator, null, null, true, true, false],
  ['open, person', open, person, null, null, true, false, false],
  ['frozen, admin', frozen, admin, null, 'frozen', true, true, false],
  ['frozen, organiser', frozen, organiser, null, 'frozen', true, true, false],
  ['frozen, creator', frozen, creator, null, 'frozen', true, true, false],
  ['frozen, person', frozen, person, null, 'frozen', true, false, false],
  ['archived, admin', archived, admin, 'archived', 'archived', false, false, true],
  ['archived, organiser', archived, organiser, 'archived', 'archived', false, false, true],
  ['archived, creator', archived, creator, 'archived', 'archived', false, false, false],
  ['archived, person', archived, person, 'archived', 'archived', false, false, false],
  ['archived and frozen, organiser', both, organiser, 'archived', 'archived', false, false, true],
  ['archived and frozen, person', both, person, 'archived', 'archived', false, false, false],
]

describe('tripWriteState', () => {
  it.each(rows)('%s', (_name, trip, viewer, readOnly, moneyLocked, canMarkPaid, canManage, canUnarchive) => {
    expect(tripWriteState(trip, viewer)).toMatchObject({ readOnly, moneyLocked, canMarkPaid, canManage, canUnarchive })
  })

  it('treats a trip that has not loaded as writable (nothing is offered before it loads anyway)', () => {
    expect(tripWriteState(undefined)).toMatchObject({ readOnly: null, moneyLocked: null })
  })
})
