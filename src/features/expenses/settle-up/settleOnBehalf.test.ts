import { describe, it, expect } from 'vitest'
import type { PayGate } from '../../../lib/money/payGate'
import type { Settlement } from '../../../lib/queries/useSettlements'
import type { ActivityFeedEntry } from '../../../lib/queries/useActivityFeed'
import {
  onBehalfActions,
  buildSettleAllList,
  canOfferSettleAll,
  ownPaymentLine,
  settleAllOwnLine,
  settleAllConfirmLabel,
  isEverythingSettled,
  onBehalfRecordsBySettlement,
  onBehalfLabel,
  summariseBatch,
  settleAllSkipReason,
  SKIPPED,
} from './settleOnBehalf'

const row = (o: Partial<Settlement>): Settlement => ({
  id: 's1',
  trip_id: 't',
  from_user_id: 'a',
  to_user_id: 'b',
  amount: 10,
  currency: 'GBP',
  status: 'suggested',
  created_at: '2026-11-01T10:00:00Z',
  created_by: 'o',
  settled_at: '2026-11-01T10:00:00Z',
  payment_method: null,
  notes: null,
  ...o,
})
const ctx = (o: Partial<{ organiser: boolean; siteAdmin: boolean; viewerId: string }> = {}) => ({ organiser: true, siteAdmin: false, viewerId: 'o', receiverName: 'Sam', ...o })

describe('onBehalfActions', () => {
  it('offers nothing to people who cannot manage the trip', () => {
    expect(onBehalfActions(row({}), ctx({ organiser: false }))).toEqual([])
  })
  it('suggested row: record as paid, and as paid and received', () => {
    expect(onBehalfActions(row({}), ctx()).map((a) => [a.label, a.to])).toEqual([
      ['Record as paid', 'marked_paid'],
      ['Record as paid and received', 'confirmed'],
    ])
  })
  it('skips "Record as paid" when the viewer is the payer (they have Mark paid)', () => {
    // the payer: nothing, above all nothing that confirms their own payment (ruling 182)
    expect(onBehalfActions(row({}), ctx({ viewerId: 'a' }))).toEqual([])
    expect(onBehalfActions(row({ status: 'marked_paid' }), ctx({ viewerId: 'a' }))).toEqual([])
  })
  it('marked_paid row: confirm on the receiver\'s behalf', () => {
    const a = onBehalfActions(row({ status: 'marked_paid' }), ctx())
    expect(a).toHaveLength(1)
    expect(a[0]).toMatchObject({ label: "Confirm received on Sam's behalf", to: 'confirmed' })
  })
  it('no on-behalf confirm for the receiver (own button) and none on confirmed rows', () => {
    expect(onBehalfActions(row({ status: 'marked_paid' }), ctx({ viewerId: 'b' }))).toEqual([])
    expect(onBehalfActions(row({ status: 'confirmed' }), ctx())).toEqual([])
  })
})

/** Every payer is asked for every listed row of theirs, unless said otherwise. */
const asked = (rows: Settlement[], other: Record<string, PayGate['kind']> = {}) => (id: string): PayGate => {
  const kind = other[id] ?? 'pay'
  return (kind === 'pay' ? { kind, rows: rows.filter((r) => r.from_user_id === id && r.status === 'suggested').map((r) => ({ to: r.to_user_id, minor: 1000, currency: 'GBP', listedId: r.id })) } : { kind }) as PayGate
}
const build = (rows: Settlement[], name: (id: string) => string, held?: Record<string, PayGate['kind']>, viewer?: string) => buildSettleAllList(rows, name, 'GBP', asked(rows, held), viewer)

describe('buildSettleAllList', () => {
  const name = (id: string) => id.toUpperCase()
  it('lists unfinished rows only, oldest first, with count and total', () => {
    const list = build(
      [
        row({ id: 'x', status: 'confirmed' }),
        row({ id: 'm', status: 'marked_paid', amount: 5.5, created_at: '2026-11-02T00:00:00Z' }),
        row({ id: 's', amount: 4.5 }),
      ],
      name
    )
    expect(list.rows.map((r) => r.id)).toEqual(['s', 'm'])
    expect(list.count).toBe(2)
    expect(list.totals).toEqual([{ currency: 'GBP', amount: 10 }])
    expect(list.rows[0]).toMatchObject({ fromName: 'A', toName: 'B', status: 'suggested' })
  })
  it('uses the base currency for rows without one and totals per currency', () => {
    const list = build([row({ id: '1', currency: null }), row({ id: '2', currency: 'EUR', amount: 3 })], name)
    expect(list.totals).toEqual([
      { currency: 'GBP', amount: 10 },
      { currency: 'EUR', amount: 3 },
    ])
  })
  it("never records a payment its receiver says hasn't arrived: listed apart, and not counted in the total", () => {
    const list = build([row({ id: 'fine', amount: 4 }), row({ id: 'no', status: 'marked_paid', amount: 7, receipt_disputed_at: '2026-11-03T00:00:00Z' })], name)
    expect(list.rows.map((r) => r.id)).toEqual(['fine'])
    expect(list.disputed.map((r) => r.id)).toEqual(['no'])
    expect([list.count, list.notAsked, list.totals]).toEqual([1, 0, [{ currency: 'GBP', amount: 4 }]])
    expect(summariseBatch({ done: ['fine'], failed: [], skipped: [] }, list)).toEqual({ tone: 'warning', message: '1 payment marked as settled', description: '1 not recorded: see the list.', notRecorded: 1 })
  })
  it('sums without float drift', () => {
    const list = build([row({ id: '1', amount: 0.1 }), row({ id: '2', amount: 0.2 })], name)
    expect(list.totals[0].amount).toBe(0.3)
  })
})

describe('batch gating and labels', () => {
  it('offers the batch only to managers on a frozen trip with something left', () => {
    expect(canOfferSettleAll({ canManageTrip: true, isFrozen: true, unfinishedCount: 2 })).toBe(true)
    expect(canOfferSettleAll({ canManageTrip: false, isFrozen: true, unfinishedCount: 2 })).toBe(false)
    expect(canOfferSettleAll({ canManageTrip: true, isFrozen: false, unfinishedCount: 2 })).toBe(false)
    expect(canOfferSettleAll({ canManageTrip: true, isFrozen: true, unfinishedCount: 0 })).toBe(false)
  })
  it('confirm button label counts', () => {
    expect(settleAllConfirmLabel(9)).toBe('Mark 9 payments as settled')
    expect(settleAllConfirmLabel(1)).toBe('Mark 1 payment as settled')
  })
  it('everything settled needs payments and all confirmed', () => {
    expect(isEverythingSettled([])).toBe(false)
    expect(isEverythingSettled([{ status: 'confirmed' }, { status: 'marked_paid' }])).toBe(false)
    expect(isEverythingSettled([{ status: 'confirmed' }, { status: 'confirmed' }])).toBe(true)
  })
  it('summarises a batch', () => {
    expect(summariseBatch({ done: ['a', 'b'], failed: [], skipped: [] })).toEqual({ tone: 'success', message: '2 payments marked as settled', notRecorded: 0 })
    expect(summariseBatch({ done: ['a'], failed: [{ id: 'b', message: 'x' }], skipped: [] })).toEqual({ tone: 'warning', message: '1 payment marked as settled', description: '1 not recorded: see the list.', notRecorded: 1 })
    expect(summariseBatch({ done: [], failed: [{ id: 'b', message: 'x' }], skipped: [] }).tone).toBe('error')
    const left = { row: build([row({})], (id) => id).rows[0]!, reason: SKIPPED.changed }
    expect(summariseBatch({ done: [], failed: [], skipped: [left] })).toEqual({ tone: 'warning', message: 'Nothing was recorded', description: '1 not recorded: see the list.', notRecorded: 1 })
    expect(summariseBatch({ done: ['a'], failed: [], skipped: [] }, { own: 1, notAsked: 2 })).toEqual({ tone: 'warning', message: '1 payment marked as settled', description: '3 not recorded: see the list.', notRecorded: 3 })
  })
})

describe('on-behalf records and label', () => {
  const entry = (o: Partial<ActivityFeedEntry>): ActivityFeedEntry =>
    ({
      id: 'e',
      trip_id: 't',
      actor: 'o',
      verb: 'settlement_recorded_on_behalf',
      entity: { type: 'settlement', id: 's1' },
      metadata: { from_status: 'suggested', to_status: 'confirmed' },
      created_at: '2026-11-16T09:00:00Z',
      ...o,
    }) as ActivityFeedEntry
  const fmt = () => '16 Nov 2026'

  it('keeps the latest entry per settlement and ignores other verbs', () => {
    const m = onBehalfRecordsBySettlement([
      entry({ id: '1', created_at: '2026-11-15T09:00:00Z', metadata: { from_status: 'suggested', to_status: 'marked_paid' } }),
      entry({ id: '2' }),
      entry({ id: '3', verb: 'settlement_confirmed' }),
      entry({ id: '4', entity: null }),
    ])
    expect(m.size).toBe(1)
    expect(m.get('s1')).toMatchObject({ toStatus: 'confirmed', actorId: 'o' })
  })
  it('labels each kind and hides once the row moved past it', () => {
    const rec = onBehalfRecordsBySettlement([entry({})]).get('s1')
    expect(onBehalfLabel({ status: 'confirmed', to_user_id: 'b' }, rec, 'Tim', 'Sam', fmt)).toBe('Recorded as paid and received by Tim on 16 Nov 2026, not by the people involved.')
    const paid = onBehalfRecordsBySettlement([entry({ metadata: { from_status: 'suggested', to_status: 'marked_paid' } })]).get('s1')
    expect(onBehalfLabel({ status: 'marked_paid', to_user_id: 'b' }, paid, 'Tim', 'Sam', fmt)).toBe('Recorded as paid by Tim on 16 Nov 2026, not by the payer.')
    expect(onBehalfLabel({ status: 'confirmed', to_user_id: 'b' }, paid, 'Tim', 'Sam', fmt)).toBeNull()
    const conf = onBehalfRecordsBySettlement([entry({ metadata: { from_status: 'marked_paid', to_status: 'confirmed' } })]).get('s1')
    expect(onBehalfLabel({ status: 'confirmed', to_user_id: 'b' }, conf, 'Tim', 'Sam', fmt)).toBe("Receipt confirmed on Sam's behalf by Tim on 16 Nov 2026.")
    expect(onBehalfLabel({ status: 'suggested', to_user_id: 'b' }, undefined, 'Tim', 'Sam', fmt)).toBeNull()
  })
})

describe('"Mark everything as settled" and the viewer\'s own payments (ruling 182)', () => {
  const rows = [row({ id: 'mine', from_user_id: 'o', to_user_id: 'b', status: 'marked_paid' }), row({ id: 'theirs' })]
  it('leaves them out and counts them', () => {
    const list = build(rows, (id) => id, {}, 'o')
    expect(list.rows.map((r) => r.id)).toEqual(['theirs'])
    expect(list.own).toBe(1)
    expect(list.totals).toHaveLength(1)
  })
  it('says who confirms, one or several, with another organiser or none', () => {
    expect(settleAllOwnLine(1, false)).toBe('Your own payment is left out. The person you pay confirms it.')
    expect(settleAllOwnLine(2, false)).toBe('Your own 2 payments are left out. The people you pay confirm them.')
    expect(settleAllOwnLine(2, true)).toBe('Your own 2 payments are left out. The people you pay confirm them, or another organiser.')
    // a receiver who has left the trip or deleted their account is not said to confirm
    expect(settleAllOwnLine(1, true, true)).toBe('Your own payment is left out. Another organiser can confirm it.')
    expect(settleAllOwnLine(2, true, true)).toBe('Your own 2 payments are left out. Another organiser can confirm them.')
    expect(settleAllOwnLine(1, false, true)).toBe('Your own payment is left out. There is no other organiser to confirm it.')
    expect(settleAllOwnLine(2, false, true)).toBe("Your own 2 payments are left out. You can't confirm your own payments.")
    expect(ownPaymentLine('Sam', 'organiser')).toBe("You can't confirm your own payment. Sam or another organiser can.")
    expect(ownPaymentLine('Sam', 'could-be-made')).toBe("You can't confirm your own payment. Sam can. If Sam can't, make another person an organiser: that person can confirm it.")
    expect(ownPaymentLine('Sam', 'none')).toBe("You can't confirm your own payment. Sam can.")
    expect(ownPaymentLine('Sam', 'organiser', false)).toBe("You can't confirm your own payment. Another organiser can.")
    expect(ownPaymentLine('Sam', 'could-be-made', false)).toBe("You can't confirm your own payment. Make another person an organiser: that person can confirm it.")
    expect(ownPaymentLine('Sam', 'none', false)).toBe("You can't confirm your own payment. There is no other organiser to confirm it.")
  })
})

describe('"Mark everything as settled": what is listed, and what is recorded after all', () => {
  const rows = [row({ id: 'due' }), row({ id: 'sent', from_user_id: 'c', status: 'marked_paid' })]
  it('lists nothing of a payer who is held or on hold, and no payment still to be made that is not asked for', () => {
    for (const kind of ['held', 'onHold'] as const) expect(build(rows, (id) => id, { a: kind, c: kind })).toMatchObject({ rows: [], count: 0, notAsked: 2 })
    for (const kind of ['nothing', 'unknown'] as const) expect(build(rows, (id) => id, { a: kind, c: kind }).rows.map((r) => r.id)).toEqual(['sent'])
  })
  it('records a listed row only while it is what was shown and still asked for', () => {
    const [due] = build(rows, (id) => id).rows
    const why = (now: Partial<Settlement> | null, kind: PayGate['kind'] = 'pay') => settleAllSkipReason(due!, now ? row({ id: 'due', ...now }) : undefined, asked([rows[0]!], { a: kind }), 'GBP')
    expect(why({})).toBeNull()
    expect(why(null)).toBe(SKIPPED.gone)
    expect(why({ status: 'confirmed' })).toBe(SKIPPED.recorded)
    for (const moved of [{ status: 'marked_paid' }, { amount: 11 }, { currency: 'EUR' }, { to_user_id: 'z' }, { receipt_disputed_at: '2026-11-03T00:00:00Z' }]) expect(why(moved)).toBe(SKIPPED.changed)
    expect(why({}, 'held')).toBe(SKIPPED.notAsked)
    expect(why({}, 'onHold')).toBe(SKIPPED.notAsked)
  })
})

describe('a site admin on the trip who does not organise it', () => {
  const admin = { organiser: false, siteAdmin: true }
  it('has exactly an organiser\'s actions, also on a payment still to be made to them (20261230140200)', () => {
    expect(onBehalfActions(row({}), ctx({ ...admin, viewerId: 'b' })).map((a) => a.kind)).toEqual(['record_paid', 'record_paid_and_received'])
    expect(onBehalfActions(row({}), ctx(admin)).map((a) => a.kind)).toEqual(['record_paid', 'record_paid_and_received'])
  })
})
