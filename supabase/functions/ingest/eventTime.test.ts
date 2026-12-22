import { assertEquals } from 'jsr:@std/assert@1'
import { ProposedActionSchema } from '../_shared/contracts/aiProposal.ts'
import { eventTime } from './eventTime.ts'

Deno.test('times written other ways become HH:MM; unreadable ones are left out, and nothing kept is refused by the contract', () => {
  const cases: Array<[string | null | undefined, string | null]> = [
    ['19:00', '19:00'], ['9:30', '09:30'], ['09:30:00', '09:30'], ['9.30', '09:30'], ['18h45', '18:45'], ['7pm', '19:00'], ['7:15 p.m.', '19:15'],
    ['12am', '00:00'], ['12 PM', '12:00'], ['', null], [null, null], [undefined, null], ['19', null], ['evening', null], ['25:00', null], ['13pm', null], ['10:75', null],
  ]
  for (const [raw, want] of cases) {
    assertEquals(eventTime(raw), want, String(raw))
    const id = '11111111-1111-4111-8111-111111111111'
    ProposedActionSchema.parse({ type: 'create_event', idempotency_key: 'k', trip_id: id, title: 'Dinner', event_date: '2027-01-05', start_time: eventTime(raw), end_time: null })
  }
})
