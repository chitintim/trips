import { describe, expect, it } from 'vitest'
import { PICTURE_VERSION, applyOwnChange, buildPicture, diffPictures, type TripPicture, type TripPictureParts } from './tripDiff'

const ctx = { userId: 'me', today: '2027-01-20' }
const picture = (parts: Partial<TripPictureParts> = {}, over: Partial<TripPicture> = {}): TripPicture => ({
  v: PICTURE_VERSION,
  currency: 'GBP',
  tracking: true,
  parts: { dates: { trip: { start: '2027-01-24', end: '2027-01-31' } }, items: {}, decided: {}, expenses: {}, payments: {}, notes: {}, going: {}, ...parts },
  ...over,
})
const item = (title: string, day: string | null, time: string | null, optionId: string | null = null) => ({ title, day, time, optionId })
const texts = (a: TripPicture, b: TripPicture) => diffPictures(a, b, ctx).map((c) => c.text)
const payment = (over: Record<string, unknown> = {}) => ({ status: 'marked_paid', disputed: false, from: 'jun', to: 'me', amount: 150, currency: 'GBP', name: 'Jun', ...over })

describe('what changed since last time', () => {
  it('says nothing when nothing changed, and throws away a picture of another version', () => {
    expect(texts(picture(), picture())).toEqual([])
    expect(texts(picture({}, { v: 0 }), picture({ items: { a: item('Ski hire', null, null) } }))).toEqual([])
  })

  it('words the trip dates, a moved time, a removed thing and a decision', () => {
    const was = picture({ items: { a: item('Team dinner', '2027-01-27', '19:00'), b: item('Ski hire', '2027-01-26', null) } })
    const is = picture({
      dates: { trip: { start: '2027-01-31', end: '2027-02-07' } },
      items: { a: item('Team dinner', '2027-01-27', '20:00') },
      decided: { q: { winner: 'o1', winnerTitle: 'Kappa-tei', title: 'Big dinner' } },
    })
    expect(texts(was, is)).toEqual(['The trip moved to 31 Jan – 7 Feb (was 24–31 Jan)', 'Decided: Kappa-tei for Big dinner', 'Team dinner is now 20:00 (was 19:00)', 'Ski hire is off the plan'])
  })

  it('treats a decided option that was put on the plan as the same thing', () => {
    const was = picture({ items: { opt: item('Night skiing', '2027-01-26', '18:00', 'opt') } })
    const is = picture({ items: { ev: item('Night skiing', '2027-01-27', '18:00', 'opt') } })
    expect(texts(was, is)).toEqual(['Night skiing is now Wed 27 Jan, 18:00 (was Tue 26 Jan, 18:00)'])
  })

  it('words new, changed and deleted expenses, payments, people and notes', () => {
    const was = picture({ expenses: { l: { title: 'Lift passes', part: 10000 }, z: { title: 'Taxi', part: 500 } }, payments: { mine: payment({ from: 'me', to: 'jun', status: 'marked_paid' }) }, going: { sam: 'Sam' } })
    const is = picture({
      expenses: { l: { title: 'Lift passes', part: 11200 }, n1: { title: 'A', part: 2000 }, n2: { title: 'B', part: 2210 }, n3: { title: 'C', part: 0 } },
      payments: { mine: payment({ from: 'me', to: 'jun', status: 'confirmed' }), p: payment() },
      going: { tom: 'Tom', me: 'Me' },
      notes: { n: { author: 'o', name: 'Olivia' } },
    })
    expect(texts(was, is)).toEqual([
      '3 new expenses. Your part: £42.10',
      'Your part of Lift passes went up by £12.00',
      'Taxi was deleted. Your part was £5.00',
      'Your £150.00 to Jun is marked received',
      'Jun says they sent you £150.00',
      'Tom is going',
      'Sam is no longer going',
      'New note from Olivia',
    ])
    expect(texts(picture(), picture({ expenses: { n: { title: 'A', part: 0 } } }))).toEqual(['1 new expense. You have no part in it'])
  })

  it('puts what touches today or tomorrow first, then money, then the rest', () => {
    const was = picture({ items: { far: item('Museum', '2027-01-30', '10:00'), near: item('Lesson', '2027-01-21', '09:00') } })
    const is = picture({ items: { far: item('Museum', '2027-01-30', '11:00'), near: item('Lesson', '2027-01-21', '10:00') }, expenses: { n: { title: 'A', part: 100 } } })
    expect(texts(was, is)).toEqual(['Lesson is now 10:00 (was 09:00)', '1 new expense. Your part: £1.00', 'Museum is now 11:00 (was 10:00)'])
  })

  it('leaves the person’s own change out and keeps what others did', () => {
    const stored = picture({ items: { a: item('Dinner', '2027-01-27', '19:00'), b: item('Bar', '2027-01-27', '22:00') } })
    // On this phone the data already held somebody else's move of the bar; then the person moved dinner.
    const before = { items: { a: item('Dinner', '2027-01-27', '19:00'), b: item('Bar', '2027-01-27', '23:00') } }
    const after = { items: { a: item('Dinner', '2027-01-27', '20:30'), b: item('Bar', '2027-01-27', '23:00') } }
    const patched = applyOwnChange(stored, before, after)
    expect(texts(patched, picture({ items: after.items }))).toEqual(['Bar is now 23:00 (was 22:00)'])
  })

  it('takes no picture while any part is missing', () => {
    const trip = { id: 't', start_date: '2027-01-24', end_date: '2027-01-31', base_currency: 'GBP', confirmation_enabled: true } as never
    expect(buildPicture({ userId: 'me', trip, participants: [], sections: [], votes: [], events: [], bookings: [], expenses: [], settlements: [] })).toBeNull()
    expect(buildPicture({ userId: 'me', trip, participants: [], sections: [], votes: [], events: [], bookings: [], expenses: [], settlements: [], notes: [] })).not.toBeNull()
  })
})
