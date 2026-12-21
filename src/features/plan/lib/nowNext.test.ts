import { describe, it, expect } from 'vitest'
import { pickNowNext } from './nowNext'
import type { PlanItem } from './planItems'

const item = (over: Partial<PlanItem>): PlanItem =>
  ({ id: 'i', title: 'Item', stage: 'decided', date: '2027-01-12', startTime: null, endTime: null, allDay: false, ...over }) as PlanItem
const at = (date: string, time: string) => ({ date, time })

describe('pickNowNext', () => {
  const hotel = item({ id: 'hotel', title: 'Hotel (all day)', allDay: true })
  const arrives = item({ id: 'arrives', title: 'Alice arrives' }) // no time at all
  const lesson = item({ id: 'lesson', title: 'Ski lesson', startTime: '09:00:00', endTime: '18:00:00' })
  const dinner = item({ id: 'dinner', title: 'Dinner', startTime: '19:30' })

  it('shows NOW on a day with an all-day item (the bug: the all-day item used to end the scan as "next")', () => {
    const r = pickNowNext([hotel, arrives, lesson, dinner], at('2027-01-12', '14:00'))
    expect(r.now?.id).toBe('lesson')
    expect(r.next?.id).toBe('dinner')
  })

  it('all-day and untimed items are never now or next', () => {
    expect(pickNowNext([hotel, arrives], at('2027-01-12', '14:00'))).toEqual({ now: null, next: null })
  })

  it('before the first timed item there is no NOW and the first one is NEXT', () => {
    const r = pickNowNext([hotel, lesson, dinner], at('2027-01-12', '07:30'))
    expect(r.now).toBeNull()
    expect(r.next?.id).toBe('lesson')
  })

  it('an item that has ended is not now: after 18:00 the lesson drops off and dinner is next', () => {
    const r = pickNowNext([lesson, dinner], at('2027-01-12', '18:00'))
    expect(r.now).toBeNull()
    expect(r.next?.id).toBe('dinner')
  })

  it('an item with no end time stays NOW once started (until the next one starts)', () => {
    const r = pickNowNext([item({ id: 'a', startTime: '10:00' }), dinner], at('2027-01-12', '15:00'))
    expect([r.now?.id, r.next?.id]).toEqual(['a', 'dinner'])
  })

  it('looks past today to the next day with something timed, and ignores yesterday', () => {
    const tomorrow = item({ id: 'tomorrow', date: '2027-01-13', startTime: '08:00' })
    const old = item({ id: 'old', date: '2027-01-11', startTime: '08:00', endTime: '09:00' })
    const r = pickNowNext([old, hotel, tomorrow], at('2027-01-12', '21:00'))
    expect([r.now, r.next?.id]).toEqual([null, 'tomorrow'])
  })

  it('an overnight item (a night train) is still NOW after midnight, until its end time', () => {
    const train = item({ id: 'train', date: '2027-01-11', startTime: '22:00', endTime: '06:30' })
    expect(pickNowNext([train], at('2027-01-12', '02:00')).now?.id).toBe('train')
    expect(pickNowNext([train], at('2027-01-12', '07:00')).now).toBeNull()
  })

  it('only decided or booked items count: an open proposal is never NOW or NEXT', () => {
    expect(pickNowNext([item({ stage: 'proposal', startTime: '10:00' })], at('2027-01-12', '09:00'))).toEqual({ now: null, next: null })
  })

  it('the day boundary across a month end is plain calendar arithmetic', () => {
    const train = item({ id: 'train', date: '2027-02-28', startTime: '23:00', endTime: '01:00' })
    expect(pickNowNext([train], at('2027-03-01', '00:30')).now?.id).toBe('train')
  })
})
