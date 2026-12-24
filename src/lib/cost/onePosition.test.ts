/**
 * One figure on every screen (review 115 section 1.8). For every person on every made-up trip, unfrozen and frozen both ways, every place
 * that says what somebody owes or is owed must give the same signed number. Words are read back as printed.
 */
import { describe, expect, it, vi } from 'vitest'
import { explainMoneyPosition, type MoneyEquation } from './moneyEquation'
import { IDS, NAMES, VARIANTS, freeze, makeTrip, type Trip, type Variant } from './positionLedger.testkit'
import { computeMoneyPosition, computePairwiseLedger, mergeSettlementsWithUsableCarryovers } from '../../features/expenses/money-space/moneyPosition'
import { buildMoneyPositionView, visiblePairRows } from '../../features/expenses/money-space/moneyPositionView'
import { positionSentence } from '../../features/expenses/money-space/positionSentence'
import { computeRemainingSuggestions } from '../../features/expenses/settle-up/settleUpLogic'
import { buildSettleUpPeople } from '../../features/expenses/settle-up/settleUpPeople'
import { payLine } from '../../features/today/lib/costSoFar'
import { evaluateRemovalGuard } from '../../features/people/lib/removalGuard'
import { buildStatement } from '../../features/expenses/settle-up/statement/buildStatement'
import { buildStatementCsv } from '../../features/expenses/settle-up/statement/statementCsv'
import { computePersonalOverview } from '../../features/expenses/my-spending/personalAnalytics'
import { withMoneyParticipants } from '../../features/expenses/lib/balances'
import { computeTodos } from '../todos/computeTodos'
import { formatMoney, settleUpTitle } from '../todos/copy'
import { findDuplicatePayments, positions } from '../money/position'
import { toMinorUnits } from '../money/minorUnits'
import { getCurrencyExponent } from '../money/currencyExponent'
import type { Settlement } from '../queries/useSettlements'

// The assistant's money tool is a server file: its one Deno-style import is pointed at the same library.
vi.mock('npm:zod@3', async () => await import('zod'))
// Named in a variable so the app's type check does not follow it into the server's files.
const ASSISTANT = '../../../supabase/functions/trip-chat/tools/read/money'
interface Assistant {
  computeMoney: (data: unknown) => unknown
  myMoneyHeadline: (m: unknown, ctx: unknown) => { kind: string; amount: number }
}

const TRIPS = 2000

/** The signed figure a headline says. */
function said(kind: string, amountMinor: number): number {
  if (kind === 'owe') return -amountMinor
  if (kind === 'owed' || kind === 'overpaid') return amountMinor
  return 0
}

const amounts = /\d[\d,]*(?:\.\d+)?/g
function values(text: string, currency: string): number[] {
  return (text.match(amounts) ?? []).map((t) => toMinorUnits(Number(t.replace(/,/g, '')), currency))
}

/** The sentence under the figure, added up as printed. */
function sentenceSum(sentence: string | null, currency: string): number {
  if (!sentence) return 0
  let sum = 0
  for (const part of sentence.split(/(?<=\.)\s+(?=[^a-z])/)) {
    const found = values(part.replace(/carried over from .*$/, 'carried over'), currency)
    if (part.startsWith('You paid ')) sum += found[0] - (found[1] ?? 0)
    else if (part.startsWith('Your part is')) sum -= found[0]
    else if (part.startsWith('You have paid back') || part.includes('you sent is waiting') || part.includes('owed to you is left')) sum += found[0]
    else if (part.includes('has been paid back to you') || part.includes('waiting for you to') || part.includes('you owe is')) sum -= found[0]
    else if (part.includes('is carried over from')) sum += found[0]
    else return NaN
  }
  return sum
}

/** The last row of "How this adds up". */
function lastRow(eq: MoneyEquation): number {
  const rows = buildMoneyPositionView(eq).rows
  const last = rows[rows.length - 1]
  if (!last) return 0
  const words = `${last.label} ${last.amount ?? ''}`
  const v = values(words, eq.currency)[0]
  if (/too much|you're owed|you were owed/i.test(words)) return v
  if (/still to pay|you owe|you owed/i.test(words)) return -v
  return 0
}

function snapshot(trip: Trip, stands: Map<string, number>, me: string) {
  return {
    trip: { id: 't', name: 'Trip', base_currency: trip.currency, status: 'trip_completed', start_date: '2026-01-01', end_date: '2026-01-05', settlement_snapshot: {}, created_at: '2025-12-01T00:00:00Z' },
    participants: [...trip.active, ...trip.all.filter((p) => p.user_id === me && !trip.active.includes(p))].map((p) => ({ ...p, active: true, role: 'participant', confirmation_status: 'confirmed' })),
    sections: [], votes: [], actions: [], checklists: [], expenses: [], settlements: [], travelEvents: [], bookings: [],
    balances: Object.fromEntries([...stands].map(([id, m]) => [id, m / 10 ** getCurrencyExponent(trip.currency)])),
  }
}

type Failures = Record<string, { count: number; first: string }>

async function check(currency: string, variant: Variant, assistant: Assistant, failures: Failures) {
  let checked = 0
  for (let seed = 1; seed <= TRIPS; seed++) {
    const trip = makeTrip(seed, currency)
    const rows = freeze(trip, variant)
    const frozen = variant !== 'unfrozen'
    const { expenses, carryovers } = trip
    const activeIds = trip.active.map((p) => p.user_id)
    const stands = positions({ expenses, settlements: rows, participantIds: activeIds, baseCurrency: currency, carryovers, frozen })
    const fail = (what: string, who: string, got: unknown, want: unknown) => {
      failures[what] ??= { count: 0, first: `seed ${seed} ${currency} ${variant} ${who}: ${String(got)} instead of ${String(want)}` }
      failures[what].count++
    }
    const total = [...stands.values()].reduce((a, b) => a + b, 0)
    if (total !== 0) fail('positions sum to zero', '-', total, 0)

    const people = buildSettleUpPeople({ expenses, settlements: rows, carryovers, baseCurrency: currency, active: trip.active, all: trip.all })
    const settleRows = frozen
      ? rows.filter((s) => s.status === 'suggested').map((s) => ({ from: s.from_user_id, to: s.to_user_id, amount: s.amount }))
      : computeRemainingSuggestions(expenses, rows, people, currency, true, carryovers)
    const ledgerIds = withMoneyParticipants(activeIds, expenses, rows, currency, carryovers)
    const chat = assistant.computeMoney({ trip: { base_currency: currency, settlement_snapshot: frozen ? {} : null }, participants: activeIds.map((user_id) => ({ user_id })), expenses, settlements: rows, carryovers })
    const roster = IDS.map((userId) => ({ userId, name: NAMES[userId] }))

    for (const { user_id: me } of trip.all) {
      const want = stands.get(me) ?? 0
      const eq = explainMoneyPosition({ expenses, settlements: rows, participantUserIds: activeIds, currentUserId: me, baseCurrency: currency, carryovers, frozen, names: NAMES })
      const eq2 = buildMoneyPositionView(eq)
      const same = (what: string, got: number) => {
        if (got !== want) fail(what, me, got, want)
      }
      same('1 position on the equation', toMinorUnits(eq.position, currency))
      same('2 headline', said(eq.headline.kind, toMinorUnits(eq.headline.amount, currency)))
      if (eq.stale) fail('frozen a moment ago is never stale', me, 'stale', 'not stale')
      same('3 sentence', sentenceSum(positionSentence(eq), currency))
      same('4 last row of How this adds up', lastRow(eq))

      const by = computeMoneyPosition(expenses, rows, activeIds, me, currency, carryovers)
      const shown = visiblePairRows(by.perPerson, { frozen, square: eq2.square, toleranceMinor: 0 })
      same('5 person by person', shown.reduce((s, p) => s + p.netMinor, 0))
      const merged = mergeSettlementsWithUsableCarryovers(rows, carryovers, currency, ledgerIds)
      for (const p of by.perPerson) {
        const lines = computePairwiseLedger(expenses, merged, me, p.userId, currency).reduce((s, e) => s + e.amountMinor, 0)
        if (lines !== p.netMinor) fail("5 a person's lines add up to their row", me, lines, p.netMinor)
      }

      same('6 Settle up rows', settleRows.reduce((s, t) => s + (t.to === me ? 1 : t.from === me ? -1 : 0) * toMinorUnits(t.amount, currency), 0))

      const statement = buildStatement({ userId: me, expenses, settlements: rows, carryovers, participantIds: activeIds, baseCurrency: currency, nameOf: (x) => NAMES[x], frozen })
      same('7 statement', statement.headlineNetMinor)

      // The freeze step's list, whichever way the organiser chooses (and, for "What you would pay without that", paying each other back).
      if (!frozen) {
        for (const fewest of [true, false]) {
          const list = computeRemainingSuggestions(expenses, rows, people, currency, fewest, carryovers)
          same(`11 freeze step, fewest=${fewest}`, list.reduce((s, t) => s + (t.to === me ? 1 : t.from === me ? -1 : 0) * toMinorUnits(t.amount, currency), 0))
        }
      }

      // Today's line under "what this trip costs you".
      const line12 = payLine({ position: { kind: eq.headline.kind, view: { headline: eq2.headline, square: eq2.square }, hasExpenses: expenses.length > 0 }, frozen, organisers: ['Olivia'], viewerOrganises: false })
      if ((eq.headline.kind === 'owe' || eq.headline.kind === 'owed') && !eq2.square) {
        same('12 Today pay line', said(eq.headline.kind, values(line12.text.split('.').slice(0, currency === 'JPY' ? 1 : 2).join('.'), currency)[0]))
      }

      // Remove a person, the person sheet and "You currently owe".
      same('13 removal guard', evaluateRemovalGuard({ userId: me, expenses, settlements: rows, carryovers, activeUserIds: activeIds, baseCurrency: currency, frozen }).netBalanceMinor ?? NaN)
      const csv = buildStatementCsv(statement, { tripName: 'Trip', personName: NAMES[me] })
      const line = csv.split('\n').find((l) => l.startsWith('"Net, with payments waiting'))
      same('7 statement CSV', line ? toMinorUnits(Number(line.slice(line.lastIndexOf(',') + 1).replace("'", '')), currency) : NaN)

      same('8 What you paid and owe', toMinorUnits(computePersonalOverview(expenses, rows, activeIds, me, currency, '2026-01-01', '2026-01-05', carryovers, frozen).netBalanceMajor, currency))

      // The to-do engine says nothing under 0.01 of the currency (for a dinar, under 10 fils): its own floor, not the figure's.
      if (want < 0 && -want >= 0.01 * 10 ** getCurrencyExponent(currency)) {
        const todo = computeTodos(snapshot(trip, stands, me) as never, me, new Date('2027-02-01T12:00:00Z')).find((t) => t.id === `pay:settle:${me}`)
        // The to-do words the amount its own way (no fils on a near-whole dinar): the line must be those words for this figure.
        const words = settleUpTitle(formatMoney(-want / 10 ** getCurrencyExponent(currency), currency))
        if (todo?.title !== words) fail('9 to-do', me, todo?.title, words)
      }

      const h = assistant.myMoneyHeadline(chat, { userId: me, roster })
      same('10 the assistant', said(h.kind, toMinorUnits(h.amount, currency)))
      checked++
    }

    // Changing a waiting payment to received changes nobody's figure, unless it settles a look-alike pair.
    if (variant === 'unfrozen') {
      const alike = new Set(findDuplicatePayments(rows, currency).flatMap((g) => g.rows.map((r) => r.id)))
      for (const w of rows.filter((s) => s.status === 'marked_paid' && !alike.has(s.id))) {
        const received = rows.map((s) => (s.id === w.id ? ({ ...s, status: 'confirmed' } as Settlement) : s))
        const after = positions({ expenses, settlements: received, participantIds: activeIds, baseCurrency: currency, carryovers })
        for (const [id, v] of stands) if ((after.get(id) ?? 0) !== v) fail('received changes no figure', id, after.get(id), v)
        const eq = explainMoneyPosition({ expenses, settlements: received, participantUserIds: activeIds, currentUserId: w.from_user_id, baseCurrency: currency, carryovers })
        const got = toMinorUnits(eq.position, currency)
        if (got !== (stands.get(w.from_user_id) ?? 0)) fail('received changes no figure', w.from_user_id, got, stands.get(w.from_user_id))
      }
    }
  }
  return checked
}

describe('one figure on every screen', () => {
  it.each(['GBP', 'JPY', 'KWD'].flatMap((c) => VARIANTS.map((v) => [c, v] as const)))(
    `${TRIPS} trips in %s, %s`,
    async (currency, variant) => {
      const assistant = (await import(/* @vite-ignore */ ASSISTANT)) as Assistant
      const failures: Failures = {}
      const checked = await check(currency, variant, assistant, failures)
      expect(checked).toBeGreaterThan(TRIPS * 2)
      expect(failures).toEqual({})
    },
    900_000
  )
})
