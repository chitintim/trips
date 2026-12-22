import { describe, it, expect } from 'vitest'
import { ProposedActionSchema } from './aiProposal'

const EVENT = '22222222-2222-4222-8222-222222222222'
const TRIP = '11111111-1111-4111-8111-111111111111'
const update = (over: Record<string, unknown>) => ProposedActionSchema.safeParse({ type: 'update_event', idempotency_key: 'k', event_id: EVENT, ...over })
const create = (over: Record<string, unknown>) => ProposedActionSchema.safeParse({ type: 'create_event', idempotency_key: 'k', trip_id: TRIP, title: 'Dinner', event_date: '2027-01-12', ...over })

describe('times in an event suggestion', () => {
  it('accepts a 24-hour clock time (seconds tolerated) and null', () => {
    for (const t of ['19:00', '00:45', '23:59', '07:05:00', null]) {
      expect(update({ start_time: t }).success, String(t)).toBe(true)
      expect(create({ start_time: t, end_time: t }).success, String(t)).toBe(true)
    }
  })

  it('refuses text that would only fail at the database once approved', () => {
    for (const t of ['7pm', 'evening', '19.00', '24:00', '19:60', '9:00', '', '19:00:99']) {
      expect(update({ start_time: t }).success, t).toBe(false)
      expect(update({ end_time: t }).success, t).toBe(false)
      expect(create({ start_time: t }).success, t).toBe(false)
    }
  })

  it('leaves the field out entirely when the suggestion does not change the time', () => {
    expect(update({ title: 'Dinner at 7' }).success).toBe(true)
  })
})
