// The assistant says "It will be on Today, under Good to have, from 24 Jan": the day must be the one the app uses. The real tool is run, its loaders replaced.
import { describe, expect, it, vi } from 'vitest'
import { codeSeenLine } from './codesWords'
import { essentialsFrom } from './essentialsModel'
import { earliestOwnTravelDate } from '../../people/lib/travelDetails'
import type { TimelineEvent } from '../../../types'

const server = vi.hoisted(() => ({ timeline: [] as unknown[] }))
vi.mock('../../../../supabase/functions/trip-chat/tools/read/shared.ts', () => ({
  S: { object: () => ({}) },
  z: { object: () => ({ passthrough: () => ({}) }) },
  readTool: (tool: unknown) => tool,
  loadData: async () => ({ timeline: server.timeline }),
  dateWords: (s: string) => s,
  failed: () => ({ content: 'failed' }),
  personName: () => 'x',
}))

const PATH = '../../../../supabase/functions/trip-chat/tools/read/notes.ts'

const arrival = (date: string, setOffDate?: string) =>
  ({ id: date, title: 'Arrival', event_date: date, start_time: '10:00', category: 'flight', participant_ids: ['me'], metadata: { travel_details: true, direction: 'arrival', ...(setOffDate && { set_off_date: setOffDate }) } }) as unknown as TimelineEvent

async function serverSays(start: string, today: string, events: TimelineEvent[]) {
  const { getEssentialsTool } = await import(/* @vite-ignore */ PATH)
  server.timeline = events
  const rows = [{ kind: 'door', label: 'Front door', sort: 1 }]
  const query = { select: () => query, eq: () => query, order: () => query, then: (done: (v: unknown) => unknown) => done({ data: rows, error: null }) }
  const ctx = {
    userId: 'me',
    tripId: 't',
    today,
    private: true,
    trip: { start_date: start, end_date: '2027-02-07', confirmation_enabled: true },
    roster: [{ userId: 'me', active: true, role: 'participant', confirmationStatus: 'confirmed' }],
    client: { from: () => query },
  }
  return (await getEssentialsTool.run({}, ctx)).content as { on_today_from?: string; note: string }
}

describe('the app and the assistant work out the same day', () => {
  it.each([
    ['no journey of one’s own', '2027-01-31', [], '2027-01-24'],
    ['across a month', '2027-02-03', [], '2027-01-27'],
    ['an arrival well before', '2027-01-31', [arrival('2027-01-20')], '2027-01-19'],
    ['an arrival the day before the week', '2027-01-31', [arrival('2027-01-24')], '2027-01-23'],
    ['an arrival inside the week', '2027-01-31', [arrival('2027-01-28')], '2027-01-24'],
    ['setting off days before landing', '2027-01-31', [arrival('2027-01-25', '2027-01-22')], '2027-01-21'],
  ])('%s', async (_name, start, events, from) => {
    expect(essentialsFrom(start, earliestOwnTravelDate(events, 'me'))).toBe(from)
    expect((await serverSays(start, '2027-01-01', events)).on_today_from).toBe(from)
    expect((await serverSays(start, from, events)).on_today_from).toBeUndefined()
  })

  it('the form names the same day as the assistant', async () => {
    const said = await serverSays('2027-01-31', '2027-01-01', [])
    expect(said.note).toBe('It will be on Today, under Good to have, from 24 Jan.')
    expect(codeSeenLine({ start_date: '2027-01-31', confirmation_enabled: true }, '2027-01-01')).toContain('from 24 Jan,')
  })
})
