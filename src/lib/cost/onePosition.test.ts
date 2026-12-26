/**
 * One figure on every screen (review 115 section 1.8). For every person on every made-up trip, unfrozen and frozen both ways, every place
 * that says what somebody owes or is owed must give the same signed number. Words are read back as printed.
 */
import { EVERYBODY_ASKED, PERMIT } from '../../test/payPermit'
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

/** The sentences under the figure that say what was paid, what was paid back and what came from other trips, added up as printed. */
function sentenceSum(sentence: string | null, currency: string): number {
  if (!sentence) return 0
  let sum = 0
  for (const part of sentence.split(/(?<=\.)\s+(?=[^a-z])/)) {
    const found = values(part.replace(/ (is )?from [^£¥]*\.$/, ' from').replace(/ is on .* now\.$/, ' moved'), currency)
    if (part.startsWith('You paid ')) sum += found[0] - (found[1] ?? 0)
    else if (part.startsWith('Your part is')) sum -= found[0]
    else if (part.startsWith('You have paid back') || part.includes('owed to you is left')) sum += found[0]
    else if (part.includes('has been paid back to you') || part.includes('you owe is')) sum -= found[0]
    else if (part.includes("of what you're owed is from") || part.startsWith('You were owed') || part.includes(' you owed is on ')) sum += found[0]
    else if (part.includes('of what you owe is from') || part.startsWith('You owed') || part.includes(' you were owed is on ')) sum -= found[0]
    else return NaN
  }
  return sum
}

/**
 * The "why" line read back: what was owed before anything waiting, and what each waiting payment does to it (sent counts for me, received against).
 * Null where it says nothing to add up (only look-alike sentences). NaN where a sentence is not one of 141 section 1.3's, or its "plus" or "less"
 * does not agree with its own figures.
 */
function whySum(why: string | null, currency: string): { before: number; figure: number } | null {
  if (!why) return null
  const text = why
    .split(/(?<=\.)\s+/)
    .filter((x) => !/look the same|^[A-Z][a-z]+ says it hasn't arrived\.$/.test(x))
    .join(' ')
  if (!text) return null
  const v = values(text, currency)
  const sent = /you sent/i.test(text) || /and sent /.test(text)
  let m: RegExpMatchArray | null
  if (text.startsWith('Before these, ')) {
    let before = 0
    let figure = 0
    for (const line of text.split(/(?<=\.)\s+/)) {
      const n = values(line, currency)[0] ?? 0
      if (line.startsWith('Before these')) before = line.includes('you owed') ? -n : line.includes('you were owed') ? n : 0
      else if (line.startsWith('You sent ')) figure += n
      else if (line.includes('says they sent you')) figure -= n
    }
    return { before, figure: before + figure }
  }
  if ((m = text.match(/^That's the .*? you (owed|were owed), (plus|less) /))) {
    const before = m[1] === 'owed' ? -v[0] : v[0]
    const figure = before + (sent ? v[1] : -v[1])
    const grew = Math.abs(figure) > Math.abs(before)
    return grew === (m[2] === 'plus') ? { before, figure } : { before, figure: NaN }
  }
  if (text.startsWith("That's everything you")) return { before: NaN, figure: 0 }
  if (text.startsWith("You didn't owe anything")) return { before: 0, figure: v[0] }
  if (text.startsWith('You were all square')) return { before: 0, figure: -v[0] }
  if ((m = text.match(/^You owed .*? and sent .*?/))) return { before: -v[0], figure: -v[0] + v[1] }
  if ((m = text.match(/^You were owed .* sent you .* would go back\./))) return { before: v[0], figure: v[0] - v[1] }
  return { before: NaN, figure: NaN }
}

/** Each sum of "How this adds up", added and taken away as printed, gives its own last row; the last of all is what the page's headline says. */
function printedSums(eq: MoneyEquation): number {
  const sums = buildMoneyPositionView(eq).sums
  if (sums.length === 0) return 0
  const figure = (amount: string) => values(amount, eq.currency)[0]
  let carried: number | null = null
  for (const sum of sums) {
    const lines = sum.rows.slice(0, -1)
    const last = sum.rows[sum.rows.length - 1]!
    const total = lines.reduce((t, r) => t + (r.sign === '\u2212' ? -figure(r.amount) : figure(r.amount)), 0)
    if (lines.length > 0 && (total !== figure(last.amount) || lines[0]!.sign !== '')) return NaN
    // the middle result is printed again as a line of the second sum
    if (carried !== null && carried !== 0 && !sum.rows.some((r) => r.key === 'before' && figure(r.amount) === carried)) return NaN
    carried = figure(last.amount)
  }
  const end = sums[sums.length - 1]!.rows.slice(-1)[0]!
  // (a held person's sum ends in "Would go back": the same figure, worded as nothing to pay)
  if (end.label === 'You owe' || end.label === 'Would go back') return -figure(end.amount)
  if (end.label === "You're owed" || end.label === 'More than you owed') return figure(end.amount)
  return figure(end.amount) === 0 ? 0 : NaN
}

function snapshot(trip: Trip, stands: Map<string, number>, me: string) {
  return {
    trip: { id: 't', name: 'Trip', base_currency: trip.currency, status: 'trip_completed', start_date: '2026-01-01', end_date: '2026-01-05', settlement_snapshot: {}, created_at: '2025-12-01T00:00:00Z' },
    participants: [...trip.active, ...trip.all.filter((p) => p.user_id === me && !trip.active.includes(p))].map((p) => ({ ...p, active: true, role: 'participant', confirmation_status: 'confirmed' })),
    sections: [], votes: [], actions: [], checklists: [], expenses: [], settlements: [], travelEvents: [], bookings: [],
    asks: EVERYBODY_ASKED,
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
      const why = whySum(eq2.why, currency)
      const paidSide = sentenceSum(positionSentence(eq), currency)
      same('3 sentence and why line', why ? why.figure : paidSide)
      if (why && !Number.isNaN(why.before) && paidSide !== why.before) fail('3 the why line starts from what the sentence adds up to', me, why.before, paidSide)
      same('4 the printed rows of How this adds up', printedSums(eq))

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
      // (a held person's line names what was sent, not a figure to pay: moneySeams.test.tsx has it)
      const line12 = payLine({ position: { kind: eq.headline.kind, view: { headline: eq2.headline, square: eq2.square }, hasExpenses: expenses.length > 0, gate: eq.gate }, frozen, organisers: ['Olivia'], viewerOrganises: false })
      if ((eq.headline.kind === 'owe' || eq.headline.kind === 'owed') && !eq2.square && !eq.held) {
        same('12 Today pay line', said(eq.headline.kind, values(line12.text.split('.').slice(0, currency === 'JPY' ? 1 : 2).join('.'), currency)[0]))
      }

      // Remove a person, the person sheet and "You currently owe".
      same('13 removal guard', evaluateRemovalGuard({ userId: me, expenses, settlements: rows, carryovers, activeUserIds: activeIds, baseCurrency: currency, frozen }).netBalanceMinor ?? NaN)
      const csv = buildStatementCsv(statement, { tripName: 'Trip', personName: NAMES[me] })
      const line = csv.split('\n').find((l) => l.startsWith('Total with the unconfirmed payments'))
      same('7 statement CSV', line ? toMinorUnits(Number(line.slice(line.lastIndexOf(',') + 1).replace("'", '')), currency) : NaN)

      same('8 What you paid and owe', toMinorUnits(computePersonalOverview(expenses, rows, activeIds, me, currency, '2026-01-01', '2026-01-05', carryovers, frozen).netBalanceMajor, currency))

      // The to-do engine says nothing under 0.01 of the currency (for a dinar, under 10 fils): its own floor, not the figure's.
      if (want < 0 && -want >= 0.01 * 10 ** getCurrencyExponent(currency)) {
        const todo = computeTodos(snapshot(trip, stands, me) as never, me, new Date('2027-02-01T12:00:00Z')).find((t) => t.id === `pay:settle:${me}`)
        // The to-do words the amount its own way (no fils on a near-whole dinar): the line must be those words for this figure.
        const words = settleUpTitle(PERMIT, formatMoney(-want / 10 ** getCurrencyExponent(currency), currency))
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
