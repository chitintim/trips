import { describe, expect, it } from 'vitest'
import { explainMoneyPosition } from '../../../lib/cost/moneyEquation'
import { fromMinorUnits, toMinorUnits } from '../../../lib/money/minorUnits'
import { computeBalances } from '../lib/balances'
import { computeRemainingSuggestions, buildSnapshot } from '../settle-up/settleUpLogic'
import { buildSettleUpPeople } from '../settle-up/settleUpPeople'
import { positionSentence } from './positionSentence'
import { myPayments, paymentWords } from './myPayments'
import type { ExpenseWithDetails } from '../../../lib/queries/useExpenses'
import type { Settlement, SettlementCarryover } from '../../../lib/queries/useSettlements'

const IDS = ['a', 'b', 'c', 'd', 'e']
const PEOPLE = IDS.map((id) => ({ user_id: id, user: { full_name: id.toUpperCase(), email: null } }))

/** A repeatable random number source. */
function random(seed: number) {
  let s = seed
  return (n: number) => {
    s = (s * 1103515245 + 12345) % 2147483648
    return Math.floor((s / 2147483648) * n)
  }
}

function ledger(seed: number, currency: string) {
  const pick = random(seed)
  const major = (minor: number) => fromMinorUnits(minor, currency)
  const expenses = Array.from({ length: 1 + pick(8) }, (_, i) => {
    const who = IDS.filter(() => pick(3) > 0)
    const people = who.length ? who : ['a']
    const each = 1 + pick(5000)
    return {
      id: `e${i}`, trip_id: 't', description: `e${i}`, amount: major(each * people.length), currency, fx_rate: null,
      paid_by: IDS[pick(IDS.length)], status: null, ai_parsed: false, line_items: [], claims: [], payment_date: '2027-01-01',
      splits: people.map((u) => ({ user_id: u, amount: major(each), split_type: 'equal' })),
    } as unknown as ExpenseWithDetails
  })
  const carryovers = (pick(3) === 0
    ? [{ id: 'c1', trip_id: 't', source_trip_id: 'x', from_user_id: IDS[pick(2)], to_user_id: IDS[2 + pick(3)], amount: major(1 + pick(3000)), currency, created_at: '2027-01-01' }]
    : []) as unknown as SettlementCarryover[]
  // Payments from somebody who owes to somebody who is owed, never more than either: what the app itself suggests.
  const settlements: Settlement[] = []
  for (let i = 0; i < pick(4); i++) {
    const net = computeBalances(expenses, settlements.map((s) => ({ ...s, status: 'confirmed' as const })), IDS, currency, carryovers).balances
    const debtors = net.filter((b) => b.netBalanceMinor < 0)
    const creditors = net.filter((b) => b.netBalanceMinor > 0)
    if (!debtors.length || !creditors.length) break
    const from = debtors[pick(debtors.length)]
    const to = creditors[pick(creditors.length)]
    const max = Math.min(-from.netBalanceMinor, to.netBalanceMinor)
    const amount = pick(2) === 0 ? max : 1 + pick(max)
    settlements.push({
      id: `s${i}`, trip_id: 't', from_user_id: from.userId, to_user_id: to.userId, amount: major(amount), currency,
      status: pick(2) === 0 ? 'confirmed' : 'marked_paid', notes: null, settled_at: '2027-01-02', created_at: `2027-01-0${i + 2}T00:00:00Z`,
      receipt_disputed_at: null,
    } as unknown as Settlement)
  }
  return { expenses, settlements, carryovers }
}

/** The printed amounts, each with the sign its sentence gives it. */
function signedSum(sentence: string | null, currency: string): number {
  if (!sentence) return 0
  const value = (text: string) => toMinorUnits(Number(text.replace(/[^\d.]/g, '').replace(/\.$/, '')), currency)
  const amount = /[^\s]*\d[\d,]*(?:\.\d+)?/g
  let sum = 0
  for (const part of sentence.split(/(?<=\.)\s+(?=[^a-z])/)) {
    const found = (part.match(amount) ?? []).map(value)
    if (part.startsWith('You paid ')) sum += found[0] - (found[1] ?? 0)
    else if (part.startsWith('Your part is')) sum -= found[0]
    else if (part.startsWith('You have paid back') || part.includes('you sent is waiting') || part.includes('owed to you is left')) sum += found[0]
    else if (part.includes('has been paid back to you') || part.includes('waiting for you to check') || part.includes('you owe is')) sum -= found[0]
    else if (part.includes('is carried over from')) sum += found[0]
    else throw new Error(`unknown part: ${part}`)
  }
  return sum
}

describe('positionSentence', () => {
  for (const currency of ['GBP', 'JPY', 'KWD']) {
    it(`what it prints adds up to the headline, and one answer to "what do I owe" (${currency})`, () => {
      let checked = 0
      for (let seed = 1; seed <= 400; seed++) {
        const { expenses, settlements, carryovers } = ledger(seed, currency)
        const frozen = seed % 2 === 0
        const simplify = seed % 3 !== 0
        const people = buildSettleUpPeople({ expenses, settlements, carryovers, baseCurrency: currency, active: PEOPLE, all: PEOPLE })
        const toPay = computeRemainingSuggestions(expenses, settlements, people, currency, simplify, carryovers)
        const rows = frozen
          ? [...settlements, ...toPay.map((t, i) => ({ id: `f${i}`, from_user_id: t.from, to_user_id: t.to, amount: t.amount, currency, status: 'suggested' }) as unknown as Settlement)]
          : settlements
        if (frozen) buildSnapshot(toPay, people, new Map(), currency)
        for (const me of IDS) {
          const eq = explainMoneyPosition({ expenses, settlements: rows, participantUserIds: IDS, currentUserId: me, baseCurrency: currency, carryovers, frozen })
          const sum = signedSum(positionSentence(eq), currency)
          const amount = toMinorUnits(eq.headline.amount, currency)
          const h = eq.headline.kind
          const context = `seed ${seed} ${me} ${h}: ${positionSentence(eq)}`
          if (h === 'owe') expect(sum, context).toBe(-amount)
          else if (h === 'owed' || h === 'overpaid') expect(sum, context).toBe(amount)
          else expect(sum, context).toBe(0)

          const payments = myPayments({ expenses, settlements: rows, carryovers, active: PEOPLE, all: PEOPLE, me, baseCurrency: currency, frozen, simplify })
          const net = payments.reduce((s, p) => s + (p.to === me ? 1 : -1) * toMinorUnits(p.amount, currency), 0)
          // Settle up's rows to and from me come to the headline's figure, in its direction.
          expect(net, context).toBe(h === 'owe' ? -amount : h === 'owed' ? amount : h === 'overpaid' ? net : 0)
          checked++
        }
      }
      expect(checked).toBe(2000)
    })
  }

  it('reads as agreed, and leaves out what is zero', () => {
    const base = { currency: 'GBP', kind: 'owed', paid: 7655.22, share: 1335.43, receivedConfirmed: 400, sentConfirmed: 0, receivedWaiting: 150, sentWaiting: 0, overpaid: 0, carriedOver: [], net: 5919.79, stale: false }
    expect(positionSentence(base as never)).toBe('You paid £7,655.22 and your part is £1,335.43. £400.00 has been paid back to you. £150.00 more is waiting for you to check.')
    expect(
      positionSentence({ ...base, kind: 'owe', paid: 0, share: 500, receivedConfirmed: 0, receivedWaiting: 0, sentConfirmed: 80, sentWaiting: 60, carriedOver: [{ id: 'c', tripLabel: 'Dolomites 2026', amount: 265, direction: 'owed_by_you' }] } as never)
    ).toBe('Your part is £500.00. You have paid back £80.00. £60.00 you sent is waiting to be checked. £265.00 you owe is carried over from Dolomites 2026.')
  })

  it('names who to pay, or who pays me', () => {
    const name = (id: string) => (id === 'o' ? 'Olivia' : 'Priya')
    expect(paymentWords([{ from: 'me', to: 'o', amount: 1205.45, currency: 'GBP' }], 'me', name)).toBe('you pay Olivia £1,205.45')
    expect(paymentWords([{ from: 'p', to: 'me', amount: 5, currency: 'GBP' }], 'me', name)).toBe('Priya pays you £5.00')
    expect(paymentWords([], 'me', name)).toBeNull()
  })
})
