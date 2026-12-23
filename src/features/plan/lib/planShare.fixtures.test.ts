// No shared text holds a reference, a code or a "just me" entry, on the browser tests' own fixtures.
import { describe, expect, it } from 'vitest'
import { makeDb } from '../../../../e2e/support/fixtures'
import { dayMessage, isJustOnePerson, planMessage, type ShareLine } from './planShare'

describe('every fixture, as words', () => {
  for (const stage of ['before', 'during'] as const) {
    it(`keeps references, codes and "just me" out (${stage})`, () => {
      const db = makeDb({ stage })
      const secrets = ['REF-1003', '4471']
      db.trip_timeline_events.push({ ...db.trip_timeline_events[0], id: 'mine', title: 'My massage', participant_ids: ['me'] })
      const lines: ShareLine[] = db.trip_timeline_events
        .filter((e) => !isJustOnePerson(e as never))
        .map((e) => ({ date: e.event_date, time: e.start_time, title: `${e.title} ${secrets[0]}`, placeName: e.location, address: `door ${secrets[1]}` }))
      for (const text of [dayMessage('T', lines, 'L', secrets), planMessage('T', lines, 'L', secrets)]) expect(text).not.toMatch(/REF-1003|4471|massage/)
    })
  }
})
