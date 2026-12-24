/** 141 section 2.1 on made-up trips: read the rows as printed, start with the first amount, add, take away, and get the last one. */
import { describe, expect, it } from 'vitest'
import { explainMoneyPosition } from '../cost/moneyEquation'
import { freeze, makeTrip, NAMES, VARIANTS } from '../cost/positionLedger.testkit'
import { toMinorUnits } from './minorUnits'
import { positions } from './position'
import { positionSums, type SumRow, type Waiting } from './positionWords'

const TRIPS = 2100

/** What the printed amount says, in minor units. */
const read = (row: SumRow, currency: string) => toMinorUnits(Number(row.amount.replace(/[^0-9.]/g, '')), currency)

function addUp(rows: SumRow[], currency: string): number {
  return rows.slice(0, -1).reduce((total, r, k) => {
    expect(r.sign).toBe(k === 0 ? '' : r.sign === '−' ? '−' : '+')
    return r.sign === '−' ? total - read(r, currency) : total + read(r, currency)
  }, 0)
}

describe.each(['GBP', 'JPY'])('"How this adds up" in %s', (currency) => {
  it(`adds up as printed, for every person and every sum, on ${TRIPS} trips`, () => {
    let sums = 0
    for (let seed = 1; seed <= TRIPS; seed++) {
      const trip = makeTrip(seed, currency)
      const variant = VARIANTS[seed % VARIANTS.length]!
      const settlements = freeze(trip, variant)
      const frozen = variant !== 'unfrozen'
      const participantIds = trip.active.map((p) => p.user_id)
      const stands = positions({ expenses: trip.expenses, settlements, participantIds, baseCurrency: currency, carryovers: trip.carryovers, frozen })
      for (const userId of stands.keys()) {
        const eq = explainMoneyPosition({ expenses: trip.expenses, settlements, participantUserIds: participantIds, currentUserId: userId, baseCurrency: currency, carryovers: trip.carryovers, frozen, names: NAMES })
        const minor = (v: number) => toMinorUnits(v, currency)
        const waiting: Waiting[] = [...eq.sentPayments, ...eq.receivedPayments]
          .filter((p) => p.counted)
          .map((p) => ({ direction: eq.sentPayments.includes(p) ? 'sent' : 'received', personId: p.counterpartyId, name: p.counterpartyName, minor: minor(p.amount), disputed: !!p.disputed }))
        const position = stands.get(userId)!
        const ledger = position - minor(eq.sentWaiting) + minor(eq.receivedWaiting)
        const out = positionSums({
          currency,
          ledgerMinor: ledger,
          positionMinor: position,
          waiting,
          lookAlikes: [],
          paidMinor: minor(eq.paid),
          shareMinor: minor(eq.share),
          paidBackMinor: minor(eq.sentConfirmed),
          receivedBackMinor: minor(eq.receivedConfirmed),
          carried: eq.carriedOver.map((c) => ({ id: c.id, trip: c.tripLabel, person: c.otherPartyName, minor: (c.direction === 'owed_to_you' ? 1 : -1) * minor(c.amount), moved: !!c.moved })),
        })
        expect(out).toHaveLength(waiting.length ? 2 : 1)
        for (const { rows } of out) {
          sums++
          const last = rows[rows.length - 1]!
          const want = read(last, currency)
          expect(last.sign).toBe('=')
          for (const r of rows) expect(r.amount, `seed ${seed} ${r.label}`).not.toContain('-')
          const got = addUp(rows, currency)
          expect(got, `seed ${seed} ${variant} ${userId}: ${rows.map((r) => `${r.sign} ${r.label} ${r.amount}`).join(' / ')}`).toBe(want)
          if (!frozen) expect(rows.some((r) => r.key === 'rounding'), `seed ${seed}: rounding on a trip that is not frozen`).toBe(false)
        }
        const final = out[out.length - 1]!.rows
        expect(read(final[final.length - 1]!, currency)).toBe(Math.abs(position))
      }
    }
    expect(sums).toBeGreaterThan(TRIPS * 2)
  })
})
