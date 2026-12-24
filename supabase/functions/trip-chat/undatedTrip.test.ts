// While the group is still choosing, the trip's stored dates are a placeholder: the assistant is not given them (round 2, ruling 143 item 12).
import { assert, assertStringIncludes } from 'jsr:@std/assert@1'
import { tripBlock } from './prompt.ts'
import type { ChatTrip } from './tools/types.ts'

const trip = (chase_settings: unknown) =>
  ({ id: 't', name: 'Japow', location: 'Hakuba', start_date: '2027-02-06', end_date: '2027-02-13', status: 'gathering_interest', base_currency: 'GBP', created_by: null, confirmation_enabled: false, confirmation_deadline: null, settlement_snapshot: null, chase_settings }) as unknown as ChatTrip

Deno.test('undecided dates are said as undecided, with no date for the model to repeat', () => {
  const block = tripBlock(trip({ dates_pending: true }), [], 'planning', new Date('2027-01-05T12:00:00Z'))
  assertStringIncludes(block, '- Dates: not decided yet')
  assert(!/2027-0|Feb/.test(block), block)
  assertStringIncludes(tripBlock(trip(null), [], 'planning', new Date('2027-01-05T12:00:00Z')), '2027-02-06')
})
