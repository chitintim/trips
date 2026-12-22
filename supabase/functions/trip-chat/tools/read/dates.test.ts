// W2-D: the assistant judges a trip on the trip's own calendar, not the server's UTC day.
import { assertEquals } from 'jsr:@std/assert@1'
import { replyWordsFor, stageWords } from './shared.ts'

const trip = {
  status: 'booking_details', start_date: '2027-03-06', end_date: '2027-03-13', time_zone: 'Asia/Tokyo',
  confirmation_enabled: true, confirmation_deadline: '2026-11-18T00:00:00+00:00', capacity_limit: null,
}

Deno.test('replies are closed once the reply-by day is over on the trip clock, while UTC is still on that day', () => {
  // 16:00 UTC on 18 November is 01:00 on the 19th in Tokyo.
  const r = replyWordsFor(trip, [{ user_id: 'u', confirmation_status: 'pending' }], new Date('2026-11-18T16:00:00Z'))
  assertEquals(r.repliesClosed, true)
})

Deno.test('the trip is on from its first midnight on the trip clock', () => {
  assertEquals(stageWords(trip, new Date('2027-03-05T16:00:00Z')), 'On the trip')
})
