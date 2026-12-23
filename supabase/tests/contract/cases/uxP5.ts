/** Cases for what P5 sends: "I've paid this" and a payment typed in another currency, both through record_payment. No new call site. */
import { describe, expect, it } from 'vitest'
import { useRecordPayment, recordPayment } from '../../../../src/lib/queries/useRecordPayment'
import { ANNA, BEN, iso, one, sb, seedTrip, uuid } from '../world'
import { mutate, refused } from '../harness'
import { addPlain } from './money'

const rows = (trip: string) => one<{ n: number; method: string; status: string }>(`select count(*)::int as n, min(payment_method) as method, min(status) as status from public.settlements where trip_id = $1`, [trip])

describe('settle up, to the end', () => {
  it('"I\'ve paid this": a double answer records once, and the person owed recording it at the same moment is asked', async () => {
    const trip = await seedTrip()
    sb.signIn(ANNA)
    await addPlain(trip)
    sb.signIn(BEN)
    const answer = { toUserId: ANNA, amountMajor: 20, note: null, method: 'Bank transfer', clientId: uuid(), confirmOver: false, askDuplicate: true }
    await mutate(() => useRecordPayment(trip), answer)
    await mutate(() => useRecordPayment(trip), answer)
    sb.signIn(ANNA)
    await refused(() => recordPayment({ tripId: trip, toUserId: ANNA, fromUserId: BEN, amountMajor: 20, method: 'Bank transfer', paidOn: iso(0), clientId: uuid(), askDuplicate: true }), 'possible_duplicate')
    expect(await rows(trip)).toEqual({ n: 1, method: 'Bank transfer', status: 'marked_paid' })
  })

  it('keeps a note saying what was handed over in another currency', async () => {
    const trip = await seedTrip()
    sb.signIn(ANNA)
    await addPlain(trip)
    sb.signIn(BEN)
    await mutate(() => useRecordPayment(trip), { toUserId: ANNA, amountMajor: 20, note: '¥3,800 in cash', method: 'Cash', paidOn: iso(0), clientId: uuid(), askDuplicate: true })
    expect((await one<{ notes: string }>(`select notes from public.settlements where trip_id = $1`, [trip])).notes).toBe('¥3,800 in cash')
  })
})
