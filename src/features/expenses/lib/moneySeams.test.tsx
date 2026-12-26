/**
 * Two seams. (a) The same person on the same data gets the same money words on Money, on Today, on Settle up and from the assistant's money tool,
 * whose words the app shows. (b) What each of the two people sees, on every money surface, after the look-alike answer "Only one arrived".
 */
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ me: 'anna', expenses: [] as unknown[], settlements: [] as unknown[] }))
const people = vi.hoisted(() => ['anna', 'ben', 'cal'].map((id) => ({ user_id: id, role: 'participant', active: true, confirmation_status: 'confirmed', user: { id, full_name: `${id[0]!.toUpperCase()}${id.slice(1)} Person` } })))
const trip = vi.hoisted(() => ({ id: 't', base_currency: 'GBP', start_date: '2027-03-01', end_date: '2027-03-07', status: 'booking_details', confirmation_enabled: false, settlement_snapshot: null }))
vi.mock('../../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: state.me } }) }))
vi.mock('../../../hooks/useTripPermissions', () => ({ useTripPermissions: () => ({ canManageTrip: false }) }))
vi.mock('../money-space/useMoneyInputsSettled', () => ({ useMoneyInputsSettled: () => true }))
vi.mock('../../../lib/queries/useTrip', () => ({ useTrip: () => ({ data: trip }), useParticipants: () => ({ data: people }), useAllParticipants: () => ({ data: people }), useTrips: () => ({ data: [] }) }))
vi.mock('../../../lib/queries/useExpenses', () => ({ useExpenses: () => ({ data: { expenses: state.expenses } }) }))
vi.mock('../../../lib/queries/useSettlements', () => ({ useSettlements: () => ({ data: state.settlements }), useSettlementCarryovers: () => ({ data: [] }) }))
// The assistant's money tool is a server file: its one Deno-style import is pointed at the same library.
// the statement sheet's words, drawn where it stands (a sheet needs a browser to be drawn elsewhere)
vi.mock('../../../components/ui', async (original) => ({ ...(await original<Record<string, unknown>>()), Modal: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }))
vi.mock('npm:zod@3', async () => await import('zod'))

import { MoneyNowSection, SettleStatusCard } from '../../today/components/SettleStatusCard'
import { useMoneyPosition } from '../../today/lib/useMoneyPosition'
import { usePayees } from '../../today/lib/usePayees'
import { payLine } from '../../today/lib/costSoFar'
import { MoneyPositionHeader } from '../money-space/MoneyPositionHeader'
import { buildMoneyPositionView } from '../money-space/moneyPositionView'
import { explainMoneyPosition } from '../../../lib/cost/moneyEquation'
import { settleStatement } from '../settle-up/settleStatement'
import { lookAlikeCards } from '../settle-up/confirmPayments'
import { buildStatementCsv, statementRows } from '../settle-up/statement/statementCsv'
import { StatementSheet } from '../settle-up/statement/StatementSheet'
import { buildStatement } from '../settle-up/statement/buildStatement'
import { computeInfo, computeTodos } from '../../../lib/todos/computeTodos'
import { moneyForTodos } from '../../../lib/queries/useTodos'
import type { TripSnapshot } from '../../../lib/todos/types'
import type { Trip } from '../../../types'
import heldCases from '../../../../supabase/functions/_shared/money/heldCases.json'

/** The words of a piece of the screen as they are read, from its markup (node, not a browser: the server file next to it needs node). */
const words = (html: string) => html.replace(/<\/(p|h2|h3|div|button|li)>/g, ' ').replace(/<[^>]*>/g, '').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ')

// Named in a variable so the app's type check does not follow it into the server's files.
const ASSISTANT = '../../../../supabase/functions/trip-chat/tools/read/money'
interface Assistant {
  computeMoney: (data: unknown) => unknown
  computeMyMoneyLine: (ctx: unknown) => Promise<string | null>
  getMyMoneyTool: { run: (input: unknown, ctx: unknown) => Promise<{ content: unknown }> }
  getBalancesTool: { run: (input: unknown, ctx: unknown) => Promise<{ content: unknown }> }
  myMoneyHeadline: (m: unknown, ctx: unknown) => { text: string; note: string | null }
  heldSentence: (m: unknown, userId: string) => string | null
}

const NOW = new Date('2027-03-20T09:00:00Z')
import { heldWhy } from '../../../lib/money/positionWords'
const DISPUTED = "Nothing to pay back while you're saying it hasn't arrived."
const ASKS_TO_PAY = /You can pay now|to pay from the list|pay when you|Settle up first|Settle up while|still owe|has something to pay|to pay$/

const pay = (id: string, from: string, to: string, amount: number, status: string, over: Record<string, unknown> = {}) => ({
  id, trip_id: 't', from_user_id: from, to_user_id: to, amount, currency: 'GBP', status, created_at: `2027-03-0${id.length}T10:00:00Z`, settled_at: '2027-03-08T10:00:00Z', receipt_disputed_at: null, notes: null, payment_method: null, ...over,
})
/** Anna paid; Ben's part is `share`. */
const paidByAnna = (share: number) => [{ id: 'e', trip_id: 't', description: 'Room', amount: share * 2, currency: 'GBP', fx_rate: null, paid_by: 'anna', status: null, ai_parsed: false, payment_date: '2027-03-02', line_items: [], claims: [], splits: [{ user_id: 'anna', amount: share }, { user_id: 'ben', amount: share }] }]

interface Said {
  headline: string
  money: string
  card: string
  row: string
  cost: string
  statement: ReturnType<typeof settleStatement>
  statementLast: string
  sheet: string
  csv: string
  sums: string
  assistant: { text: string; held: string | null }
  payees: string[]
  todos: string[]
  filledSettleUp: boolean
}

async function surfaces(me: string, expenses: unknown[], settlements: unknown[]): Promise<Said> {
  state.me = me
  state.expenses = expenses
  state.settlements = settlements
  const names = { anna: 'Anna', ben: 'Ben', cal: 'Cal' }
  const equation = explainMoneyPosition({ expenses: expenses as never, settlements: settlements as never, participantUserIds: ['anna', 'ben', 'cal'], currentUserId: me, baseCurrency: 'GBP', names })
  const view = buildMoneyPositionView(equation)
  const text = (node: React.ReactElement) => {
    const html = renderToStaticMarkup(<MemoryRouter>{node}</MemoryRouter>)
    const filled = (html.match(/<button[^>]*>.*?<\/button>/g) ?? []).some((b) => words(b).trim() === 'Settle up' && b.includes('bg-[var(--action)]'))
    return { all: words(html), filled }
  }
  const money = text(<MoneyPositionHeader expenses={expenses as never} settlements={settlements as never} participants={people as never} currentUserId={me} baseCurrency="GBP" tripOver onSettleUp={() => {}} onRecordPayment={() => {}} onSeeMyBreakdown={() => {}} />)
  let payees: string[] = []
  const Today = ({ row }: { row: boolean }) => {
    const p = useMoneyPosition(trip as unknown as Trip)!
    payees = usePayees(trip as unknown as Trip, p.kind === 'owe' && !p.view.square ? p.amount : null)
    return row ? <MoneyNowSection trip={trip as unknown as Trip} position={p} onNavigate={() => {}} /> : <SettleStatusCard trip={trip as unknown as Trip} position={p} onNavigate={() => {}} filled />
  }
  const card = text(<Today row={false} />)
  const row = text(<Today row />)
  const server = (await import(/* @vite-ignore */ ASSISTANT)) as Assistant
  const m = server.computeMoney({ trip: { base_currency: 'GBP', settlement_snapshot: null }, participants: people.map((p) => ({ user_id: p.user_id })), expenses, settlements, carryovers: [] })
  const roster = people.map((p) => ({ userId: p.user_id, name: p.user.full_name }))
  const statement = buildStatement({ userId: me, expenses: expenses as never, settlements: settlements as never, carryovers: [], participantIds: ['anna', 'ben', 'cal'], baseCurrency: 'GBP', nameOf: (id) => names[id as 'anna'], frozen: false })
  const last = statementRows(statement, null).slice(-1)[0]!
  const snapshot = { trip, participants: people, allParticipants: people, sections: [], votes: [], passes: [], actions: [], checklists: [], expenses, settlements, travelEvents: [], bookings: [], ...moneyForTodos(trip as never, ['anna', 'ben', 'cal'], expenses as never, settlements as never, [], NOW) } as unknown as TripSnapshot
  return {
    headline: view.headline,
    money: money.all,
    card: card.all,
    row: row.all,
    cost: payLine({ position: { kind: equation.headline.kind, view, hasExpenses: expenses.length > 0, gate: equation.gate }, frozen: false }).text,
    statement: settleStatement({ equation, view, frozen: false, paymentsDone: false }),
    statementLast: `${last.label} ${last.amount}`,
    sheet: text(<StatementSheet isOpen onClose={() => {}} trip={trip as unknown as Trip} forUserId={me} forName={names[me as 'anna']} />).all,
    csv: buildStatementCsv(statement, { tripName: 'Trip', personName: names[me as 'anna'], heldLine: view.held?.ask }),
    sums: JSON.stringify(view.sums),
    assistant: { text: server.myMoneyHeadline(m, { userId: me, roster }).text, held: server.heldSentence(m, me) },
    payees,
    todos: [...computeTodos(snapshot, me, NOW).map((t) => `${t.kind}: ${t.title}`), ...computeInfo(snapshot, me, NOW).map((t) => `info: ${t.text}`)],
    filledSettleUp: money.filled,
  }
}

describe('(a) one person, one set of words', () => {
  const STATES: Array<[string, string, unknown[], unknown[], string]> = [
    ['owes', 'ben', paidByAnna(100), [], 'You owe £100.00'],
    ['is owed', 'anna', paidByAnna(100), [], "You're owed £100.00"],
    ['square', 'ben', paidByAnna(100), [pay('a', 'ben', 'anna', 100, 'confirmed')], 'All square'],
    ['held', 'anna', [], [pay('a', 'ben', 'anna', 40, 'marked_paid')], 'Ben says they sent you £40.00'],
    ['held, two senders', 'anna', [], [pay('a', 'ben', 'anna', 40, 'marked_paid'), pay('bb', 'cal', 'anna', 25, 'marked_paid')], 'Ben and Cal say they sent you £65.00'],
    ['held, a look-alike pair', 'anna', [], [pay('a', 'ben', 'anna', 40, 'marked_paid'), pay('b', 'ben', 'anna', 40, 'marked_paid')], 'Ben says they sent you £40.00'],
    ['overpaid', 'ben', paidByAnna(100), [pay('a', 'ben', 'anna', 150, 'marked_paid')], "You've sent £50.00 more than you owe"],
  ]
  it.each(STATES)('%s', async (name, me, expenses, settlements, headline) => {
    const said = await surfaces(me, expenses, settlements)
    const confirm = heldWhy((settlements as Array<{ status: string }>).filter((s) => s.status === 'marked_paid').length, false)
    expect(said.headline).toBe(headline)
    expect(said.money).toContain(headline)
    expect(said.card).toContain(headline)
    if (name !== 'square') expect(said.row).toContain(headline)
    else expect(said.row).toContain('All square')
    expect(said.statement.headline).toBe(headline)
    expect(said.assistant.text).toBe(headline)
    expect(said.sheet).toContain(headline)
    const held = name.startsWith('held')
    if (held) {
      // nothing they can read says they owe, or that they are square
      for (const [where, what] of Object.entries({ money: said.money, card: said.card, row: said.row, cost: said.cost, sheet: said.sheet, csv: said.csv, sums: said.sums, settle: JSON.stringify(said.statement), assistant: said.assistant.text, todos: said.todos.join(' ') })) {
        expect(what, where).not.toMatch(/You owe\b|you owe\)|All square|Nobody owes|you owe nothing/)
      }
      expect(said.statementLast).toMatch(/^Would go back /)
      expect(said.csv).toContain(`Where you stand,${headline}. ${confirm}`)
    }
    // held: Today's card and the assistant say the same sentence; the cost row says what there is to confirm in its place
    expect(said.assistant.held).toBe(held ? confirm : null)
    expect(said.card.includes(confirm)).toBe(held)
    expect(said.row.includes(confirm)).toBe(held)
    if (held) expect(said.cost).toBe(`${headline}. ${confirm}`)
    if (name === 'owes') expect(said.cost).toContain('You can pay now')
  })
})

describe('money coming in to somebody who owes', () => {
  it('Today says to check it once, not twice', async () => {
    const said = await surfaces('ben', paidByAnna(100), [pay('a', 'anna', 'ben', 40, 'marked_paid')])
    for (const where of [said.card, said.row]) {
      expect(where).toContain('Check that in Money before you pay.')
      expect(where).not.toContain('Check it in Money.')
    }
  })
})

describe('(b) after "Only one arrived"', () => {
  // Ben owed £30.00 and recorded £30.00 twice; Anna answered that only one arrived.
  const expenses = paidByAnna(30)
  const answered = [pay('a', 'ben', 'anna', 30, 'confirmed'), pay('bb', 'ben', 'anna', 30, 'marked_paid', { receipt_disputed_at: '2027-03-09T00:00:00Z' })]

  it('the receiver is held: the figure, why nothing is asked, and nothing to press that pays', async () => {
    const said = await surfaces('anna', expenses, answered)
    expect(said.headline).toBe('Ben says they sent you £30.00')
    for (const where of [said.money, said.card, said.row, said.sheet]) {
      expect(where).toContain('Ben says they sent you £30.00')
      expect(where).not.toContain('You owe')
      expect(where).toContain(DISPUTED)
      expect(where).not.toMatch(ASKS_TO_PAY)
    }
    expect(said.money).toContain('It still counts until Ben answers.')
    expect(said.cost).toBe(`Ben says they sent you £30.00. ${DISPUTED}`)
    expect(said.statement.lines).toContain(DISPUTED)
    expect(said.statementLast).toBe('Would go back £30.00')
    expect(said.assistant).toEqual({ text: 'Ben says they sent you £30.00', held: DISPUTED })
    expect(said.payees).toEqual([])
    expect(said.filledSettleUp).toBe(false)
    expect(said.todos.filter((t) => /^(pay|confirm_payment|info)/.test(t))).toEqual([])
    expect(lookAlikeCards(answered as never, 'GBP', 'anna')).toEqual([])
  })

  it('the sender is owed it back until they answer, and is asked to answer, not to pay', async () => {
    const said = await surfaces('ben', expenses, answered)
    expect(said.headline).toBe("You've sent £30.00 more than you owe")
    for (const where of [said.money, said.card, said.row]) {
      expect(where).toContain(said.headline)
      expect(where).not.toContain('Nothing to pay back')
      expect(where).not.toMatch(ASKS_TO_PAY)
    }
    expect(said.money).toContain("Anna says it hasn't arrived")
    expect(said.statement.headline).toBe(said.headline)
    expect(said.statementLast).toBe('More than you owed £30.00')
    expect(said.assistant).toEqual({ text: said.headline, held: null })
    expect(said.cost).not.toContain('You can pay now')
    expect(said.payees).toEqual([])
    expect(said.todos.some((t) => t.startsWith('respond_payment'))).toBe(true)
    expect(said.todos.filter((t) => /^(pay|info)/.test(t))).toEqual([])
  })
})

describe('(c) the shared held cases: the app and the assistant read the same headline', () => {
  it.each(heldCases.cases.filter((c) => (c.held as string[]).includes(c.payer)))('$name', async (c) => {
    const server = (await import(/* @vite-ignore */ ASSISTANT)) as Assistant
    const names = { sam: 'Sam', olivia: 'Olivia' } as Record<string, string>
    const sender = c.payer === 'sam' ? 'Olivia' : 'Sam'
    const want = (c as { headline?: string }).headline!.replace('{name}', sender)
    const equation = explainMoneyPosition({ expenses: c.expenses as never, settlements: c.settlements as never, participantUserIds: heldCases.people, currentUserId: c.payer, baseCurrency: 'GBP', names })
    expect(buildMoneyPositionView(equation).headline).toBe(want)
    const m = server.computeMoney({ trip: { base_currency: 'GBP', settlement_snapshot: null }, participants: heldCases.people.map((u) => ({ user_id: u })), expenses: c.expenses, settlements: c.settlements, carryovers: [] })
    expect(server.myMoneyHeadline(m, { userId: c.payer, roster: heldCases.people.map((u) => ({ userId: u, name: names[u] })) }).text).toBe(want)
  })
})
