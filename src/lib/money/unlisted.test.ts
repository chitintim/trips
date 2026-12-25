/**
 * After a freeze, a listed amount is what it was when it was listed (review 166 M1): nothing says it counts money sent later, what was sent later is
 * said once to the person it was sent to, and no payment is claimed by two lines.
 */
import { describe, expect, it, vi } from 'vitest'

// The assistant's money tool is a server file: its one Deno-style import is pointed at the same library.
vi.mock('npm:zod@3', async () => await import('zod'))
import { computeTodos } from '../todos/computeTodos'
import { moneyForTodos } from '../queries/useTodos'
import { computeRemainingSuggestions } from '../../features/expenses/settle-up/settleUpLogic'
import type { TripSnapshot } from '../todos/types'
import { explainMoneyPosition } from '../cost/moneyEquation'
import { formatMoneyExact } from './format'
import { receivedUnlisted } from './position'

// Named in a variable so the app's type check does not follow it into the server's files.
const ASSISTANT = '../../../supabase/functions/trip-chat/tools/read/money'
interface Assistant {
  computeMoney: (data: unknown) => unknown
  myMoneyHeadline: (m: unknown, ctx: unknown) => { unlisted: string | null }
}

const NOW = new Date('2027-03-20T09:00:00Z')
const FROZE = '2027-03-10T00:00:00.000Z'
const IDS = ['anna', 'ben', 'cal', 'dee']
const people = IDS.map((id) => ({ user_id: id, role: 'participant', active: true, confirmation_status: 'confirmed', user: { id, full_name: `${id[0]!.toUpperCase()}${id.slice(1)} Person` } }))
const trip = { id: 't', base_currency: 'GBP', start_date: '2027-03-01', end_date: '2027-03-07', status: 'booking_details', confirmation_enabled: false, settlement_snapshot: { created_at: FROZE, transactions: [], balances: [] } }

/** A small repeatable random source. */
function random(seed: number) {
  let s = seed
  return (n: number) => {
    s = (s * 48271) % 2147483647
    return s % n
  }
}

function make(seed: number) {
  const r = random(seed)
  const expenses = Array.from({ length: 1 + r(4) }, (_, i) => {
    const payer = IDS[r(4)]!
    const share = (1 + r(200)) / 2
    const others = IDS.filter((id) => id !== payer && r(2) === 0)
    const among = others.length ? others : [IDS[(IDS.indexOf(payer) + 1) % 4]!]
    return { id: `e${i}`, trip_id: 't', description: 'x', amount: share * among.length, currency: 'GBP', fx_rate: null, paid_by: payer, status: null, ai_parsed: false, payment_date: '2027-03-02', line_items: [], claims: [], splits: among.map((id) => ({ user_id: id, amount: share })) }
  })
  const row = (id: string, from: string, to: string, amount: number, status: string, at: string) => ({ id, trip_id: 't', from_user_id: from, to_user_id: to, amount, currency: 'GBP', status, created_at: at, settled_at: at, receipt_disputed_at: null, notes: null, payment_method: null })
  const pair = () => {
    const from = IDS[r(4)]!
    return [from, IDS[(IDS.indexOf(from) + 1 + r(3)) % 4]!] as const
  }
  // sent before the freeze: the list was made with them in it
  const before = Array.from({ length: r(3) }, (_, i) => {
    const [from, to] = pair()
    return row(`b${i}`, from, to, 1 + r(60), 'marked_paid', '2027-03-08T00:00:00.000Z')
  })
  const persons = IDS.map((id) => ({ userId: id, name: id }))
  const listed = computeRemainingSuggestions(expenses as never, before as never, persons as never, 'GBP', r(2) === 0, []).map((t, i) => row(`l${i}`, t.from, t.to, t.amount, 'suggested', FROZE))
  const after = Array.from({ length: r(4) }, (_, i) => {
    const [from, to] = pair()
    return row(`a${i}`, from, to, 1 + r(60), 'marked_paid', `2027-03-1${1 + i}T00:00:00.000Z`)
  })
  return { expenses, settlements: [...before, ...listed, ...after], before, listed, after }
}

describe('random frozen trips with later unconfirmed payments', () => {
  it('no listed amount claims to include money, later money is said once, and no payment is claimed twice', async () => {
    const server = (await import(/* @vite-ignore */ ASSISTANT)) as Assistant
    const roster = people.map((p) => ({ userId: p.user_id, name: p.user.full_name }))
    let said = 0
    for (let seed = 1; seed <= 600; seed++) {
      const t = make(seed)
      const snapshot = { trip, participants: people, allParticipants: people, sections: [], votes: [], passes: [], actions: [], checklists: [], expenses: t.expenses, settlements: t.settlements, travelEvents: [], bookings: [], ...moneyForTodos(trip as never, IDS, t.expenses as never, t.settlements as never, [], NOW) } as unknown as TripSnapshot
      for (const me of IDS) {
        const todos = computeTodos(snapshot, me, NOW).filter((x) => x.kind === 'pay' && !x.id.startsWith('pay:settle'))
        const unlisted = receivedUnlisted(t.settlements, me, 'GBP')
        // never anything from before the list
        for (const p of unlisted) expect(p.created_at! > FROZE, `seed ${seed}`).toBe(true)
        const lines = todos.map((x) => x.subtitle ?? '').filter(Boolean)
        for (const line of lines) expect(line, `seed ${seed} ${me}`).not.toMatch(/Counting/i)
        const notListed = lines.filter((l) => l.includes("isn't in the list"))
        expect(notListed.length, `seed ${seed} ${me}`).toBe(todos.length > 0 && unlisted.length > 0 ? 1 : 0)
        if (notListed[0]) {
          said++
          const sum = unlisted.reduce((s, p) => s + Math.round(p.amount * 100), 0) / 100
          expect(notListed[0], `seed ${seed} ${me}`).toContain(`sent you ${formatMoneyExact(sum, 'GBP')}.`)
        }
        // Money, beside what is still to be paid from the list: the same sentence, or none
        const eq = explainMoneyPosition({ expenses: t.expenses as never, settlements: t.settlements as never, participantUserIds: IDS, currentUserId: me, baseCurrency: 'GBP', frozen: true, names: { anna: 'Anna', ben: 'Ben', cal: 'Cal', dee: 'Dee' } })
        if (todos.length > 0) expect(eq.headline.unlisted ?? null, `seed ${seed} ${me}`).toBe(notListed[0] ?? null)
        if (eq.held) expect(eq.headline.unlisted ?? null).toBeNull()
        // the assistant says what Money says
        const m = server.computeMoney({ trip: { base_currency: 'GBP', settlement_snapshot: trip.settlement_snapshot }, participants: people.map((p) => ({ user_id: p.user_id })), expenses: t.expenses, settlements: t.settlements, carryovers: [] })
        expect(server.myMoneyHeadline(m, { userId: me, roster }).unlisted, `seed ${seed} ${me}`).toBe(eq.headline.unlisted ?? null)
      }
    }
    expect(said).toBeGreaterThan(50)
  })

  it('one listed payment and then £40 recorded to the payer: the to-do says it is not in the list', () => {
    const expenses = [{ id: 'e', trip_id: 't', description: 'x', amount: 50, currency: 'GBP', fx_rate: null, paid_by: 'anna', status: null, ai_parsed: false, payment_date: '2027-03-02', line_items: [], claims: [], splits: [{ user_id: 'ben', amount: 50 }] }]
    const row = (id: string, from: string, to: string, amount: number, status: string, at: string) => ({ id, from_user_id: from, to_user_id: to, amount, currency: 'GBP', status, created_at: at, settled_at: at, receipt_disputed_at: null })
    const settlements = [row('l', 'ben', 'anna', 50, 'suggested', FROZE), row('a', 'cal', 'ben', 40, 'marked_paid', '2027-03-12T00:00:00.000Z')]
    const snapshot = { trip, participants: people, allParticipants: people, sections: [], votes: [], passes: [], actions: [], checklists: [], expenses, settlements, travelEvents: [], bookings: [], ...moneyForTodos(trip as never, IDS, expenses as never, settlements as never, [], NOW) } as unknown as TripSnapshot
    const [todo] = computeTodos(snapshot, 'ben', NOW).filter((x) => x.kind === 'pay')
    expect(todo?.title).toContain('£50.00')
    expect(todo?.subtitle).toBe("Cal says they sent you £40.00. That isn't in the list of payments.")
  })
})
