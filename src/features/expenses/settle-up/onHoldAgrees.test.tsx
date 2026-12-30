// @vitest-environment happy-dom
/**
 * A person's pay-ask is on hold if and only if the answer to an unanswered look-alike question could change what THAT person is asked to pay, the
 * amount or to whom (`payOnHold`). With several questions open, their answers count together (review 181 ruling 4). After a freeze the listed payments
 * stand, and only a payer's own look-alikes hold theirs; somebody who owes and has nothing listed is judged as before the freeze. Today, the to-do line
 * in the app and on the server, and Settle up give the same answer for every person (review 171 M2).
 */
import { cleanup, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ me: '', expenses: [] as unknown[], settlements: [] as unknown[] }))
const IDS = vi.hoisted(() => ['anna', 'ben', 'cal', 'dee', 'eve'])
const people = vi.hoisted(() => ['anna', 'ben', 'cal', 'dee', 'eve'].map((id) => ({ user_id: id, role: id === 'anna' ? 'organizer' : 'participant', active: true, confirmation_status: 'confirmed', user: { id, full_name: `${id[0]!.toUpperCase()}${id.slice(1)} Person` } })))
const trip = vi.hoisted(() => ({ id: 't', name: 'Trip', base_currency: 'GBP', start_date: '2027-03-01', end_date: '2027-03-07', status: 'booking_details', confirmation_enabled: false, settlement_snapshot: null }))
const { read, write } = vi.hoisted(() => ({
  read: (data: unknown) => ({ data, isSuccess: true, isError: false, isPending: false, isLoading: false, refetch: async () => ({ data }) }),
  write: () => ({ mutate: () => undefined, mutateAsync: async () => undefined, isPending: false }),
}))
vi.mock('../../../lib/supabase', async () => (await import('../../../test/supabaseMock')).supabaseModule())
vi.mock('../../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: state.me } }) }))
vi.mock('../../../hooks/useTripPermissions', () => ({ useTripPermissions: () => ({ canManageTrip: false, isTripOrganizer: false }) }))
vi.mock('../../../lib/queries/useTrip', () => ({ useTrip: () => read(trip), useTrips: () => read([]), useParticipants: () => read(people), useAllParticipants: () => read(people) }))
vi.mock('../../../lib/queries/useExpenses', () => ({ useShareLeftovers: write, useLeftoversPreview: () => read(undefined), useExpenses: () => read({ expenses: state.expenses, settlements: state.settlements }) }))
vi.mock('../../../lib/queries/useSettlements', () => ({
  useSettlements: () => read(state.settlements), useSettlementCarryovers: () => read([]), fetchSettlements: async () => state.settlements,
  useUpdateSettlementStatus: write, useFreezeSettlements: write, useUnfreezeSettlements: write, useCreateSettlementCarryover: write, useSettleOnBehalf: write,
  useReceiverDisputeReceipt: write, useRetractPayment: write, useAskReceiverAgain: write, useRemoveDuplicateSettlement: write, confirmReceivedPayment: async () => true,
}))
vi.mock('./pay/usePayees', () => ({ PAYEES_KEY: 'payees', EMPTY_PAYEE: { handles: {}, other: { rails: [] } }, usePayees: () => read({}) }))
vi.mock('./useCarryoverCandidates', () => ({ useCarryoverCandidates: () => read([]) }))
vi.mock('../../../lib/queries/useActivityFeed', () => ({ useActivityFeed: () => read([]), useLogActivity: write }))
vi.mock('../../organizer/lib/activity', () => ({ useTripActivityLog: () => () => undefined }))
vi.mock('../money-space/useMoneyInputsSettled', () => ({ useMoneyInputsSettled: () => true }))
vi.mock('../../../lib/queries/useTripSecrets', () => ({ useTripSecrets: () => [] }))

import { renderWithProviders } from '../../../test/renderWithProviders'
import { ToastProvider } from '../../../components/ui/Toast'
import { SettleUpTab } from './SettleUpTab'
import { useMoneyPosition } from '../../today/lib/useMoneyPosition'
import { payLine } from '../../today/lib/costSoFar'
import { computeInfo } from '../../../lib/todos/computeTodos'
import { moneyForTodos } from '../../../lib/queries/useTodos'
import { heldPayers, payOnHold, positions, type PositionInput } from '../../../lib/money/position'
import { computeRemainingSuggestions, findDuplicatePayments } from './settleUpLogic'
import type { TripSnapshot } from '../../../lib/todos/types'
import type { Trip } from '../../../types'

// Named in a variable so the app's type check does not follow it into the server's files.
const SERVER = '../../../../supabase/functions/_shared/todos/computeTodos'
const NOW = new Date('2027-03-20T09:00:00Z')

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
    const payer = IDS[r(5)]!
    const share = 10 * (1 + r(20))
    const others = IDS.filter((id) => id !== payer && r(2) === 0)
    const among = others.length ? others : [IDS[(IDS.indexOf(payer) + 1) % 5]!]
    return { id: `e${i}`, trip_id: 't', description: 'x', amount: share * among.length, currency: 'GBP', fx_rate: null, paid_by: payer, status: null, ai_parsed: false, payment_date: '2027-03-02', line_items: [], claims: [], splits: among.map((id) => ({ user_id: id, amount: share })) }
  })
  // one to three sets of payments that look the same, between any two people, some of them answered
  const settlements = Array.from({ length: 1 + r(3) }, (_, g) => {
    const from = IDS[r(5)]!
    const to = IDS[(IDS.indexOf(from) + 1 + r(4)) % 5]!
    const amount = 5 * (1 + r(20))
    return Array.from({ length: 2 + r(2) }, (_, i) => ({ id: `g${g}-${i}`, trip_id: 't', from_user_id: from, to_user_id: to, amount, currency: 'GBP', status: i === 0 && r(3) === 0 ? 'confirmed' : 'marked_paid', created_at: `2027-03-${String(8 + g).padStart(2, '0')}T00:0${i}:00.000Z`, settled_at: null, receipt_disputed_at: null, notes: null, payment_method: null }))
  }).flat()
  return { expenses, settlements }
}

const HOLD = /hold off/
const INVITE = /You can pay now/

type Trip_ = { expenses: ReturnType<typeof make>['expenses']; settlements: ReturnType<typeof make>['settlements'] }
const input = ({ expenses, settlements }: Trip_, frozen = false): PositionInput => ({ expenses: expenses as never, settlements: settlements as never, participantIds: IDS, baseCurrency: 'GBP', carryovers: [], frozen })

/** What Settle up would ask each person to pay: "to whom: how much", from the screen's own list function. */
function rows(expenses: unknown, settlements: unknown, me: string): string {
  const persons = IDS.map((id) => ({ userId: id, name: id }))
  return computeRemainingSuggestions(expenses as never, settlements as never, persons, 'GBP', true, []).filter((t) => t.from === me).map((t) => `${t.to}:${t.amount.toFixed(2)}`).sort().join(' ')
}

/**
 * The rule by brute force: every combination of answers to the open questions, each written out as the payments it would leave. Answers the fewest
 * questions that together make the person's rows come out different, or 0 where no answer does.
 */
function couldChange({ expenses, settlements }: Trip_, me: string): number {
  const now = rows(expenses, settlements, me)
  let answers = [{ moved: 0, settlements }]
  for (const g of findDuplicatePayments(settlements as never, 'GBP')) {
    const open = g.rows.filter((r) => r.status === 'marked_paid').map((r) => r.id)
    const confirmed = g.rows.length - open.length
    if (open.length === 0) continue
    answers = answers.flatMap((a) => {
      const out = [a]
      // "this many arrived": from what is counted now up to all of them
      for (let k = Math.max(1, confirmed) + 1; k <= g.rows.length; k++) {
        const arrived = new Set(open.slice(0, k - confirmed))
        out.push({ moved: a.moved + 1, settlements: a.settlements.flatMap((s) => (!open.includes(s.id) ? [s] : arrived.has(s.id) ? [{ ...s, status: 'confirmed' }] : [])) })
      }
      return out
    })
  }
  const changing = answers.filter((a) => a.moved > 0 && rows(expenses, a.settlements, me) !== now).map((a) => a.moved)
  return changing.length ? Math.min(...changing) : 0
}

/** What the four surfaces say to `me` about paying now: [on hold, invited]. A surface that is saying something else first says nothing here. */
async function surfaces(world: Trip_, me: string): Promise<Array<[string, boolean, boolean, string]>> {
  const server = (await import(/* @vite-ignore */ SERVER)) as { computeInfo: typeof computeInfo }
  state.me = me
  state.expenses = world.expenses
  state.settlements = world.settlements
  const out: Array<[string, boolean, boolean, string]> = []
  const position = renderHook(() => useMoneyPosition(trip as unknown as Trip)).result.current!
  const today = payLine({ position, frozen: false }).text
  if (!position.view.check) out.push(['Today', HOLD.test(today), INVITE.test(today), today])
  const snapshot = { trip, participants: people, allParticipants: people, sections: [], votes: [], passes: [], actions: [], checklists: [], expenses: world.expenses, settlements: world.settlements, travelEvents: [], bookings: [], ...moneyForTodos(trip as never, IDS, world.expenses as never, world.settlements as never, [], NOW) } as unknown as TripSnapshot
  for (const [where, info] of [['to-do, app', computeInfo], ['to-do, server', server.computeInfo]] as const) {
    const line = info(snapshot, me, NOW).map((i) => i.text).join(' ')
    if (!/counting/.test(line)) out.push([where, HOLD.test(line), INVITE.test(line), line])
  }
  renderWithProviders(<ToastProvider><SettleUpTab trip={trip as unknown as Trip} /></ToastProvider>)
  const sheet = document.body.textContent!
  out.push(['Settle up', HOLD.test(sheet), INVITE.test(sheet), sheet])
  cleanup()
  return out
}

const spent = (id: string, payer: string, debtor: string, amount: number) => ({ id, trip_id: 't', description: 'x', amount, currency: 'GBP', fx_rate: null, paid_by: payer, status: null, ai_parsed: false, payment_date: '2027-03-02', line_items: [], claims: [], splits: [{ user_id: debtor, amount }] })
const times = (n: number, from: string, to: string, amount: number) => Array.from({ length: n }, (_, i) => i).map((i) => ({ id: `${from}-${to}-${i}`, trip_id: 't', from_user_id: from, to_user_id: to, amount, currency: 'GBP', status: 'marked_paid', created_at: `2027-03-08T00:0${i}:00.000Z`, settled_at: null, receipt_disputed_at: null, notes: null, payment_method: null }))
const twice = (from: string, to: string, amount: number) => times(2, from, to, amount)

describe('on hold: whether an open question could change what you are asked to pay', () => {
  // Anna owes Ben £60. Cal owed Ben £40 and has written it down twice: if both arrived, Ben is owed only £20 and Anna pays Cal too.
  const payee = { expenses: [spent('e1', 'ben', 'anna', 60), spent('e2', 'ben', 'cal', 40)], settlements: twice('cal', 'ben', 40) }
  // Anna owes Ben £100. Cal owed Dee £10 and has written it down twice: whatever the answer, Anna pays Ben £100.
  const apart = { expenses: [spent('e1', 'ben', 'anna', 100), spent('e2', 'dee', 'cal', 10)], settlements: twice('cal', 'dee', 10) }

  it('a doubled payment to the person you pay, which would lower what they are owed: on hold everywhere', async () => {
    expect(couldChange(payee, 'anna')).toBe(1)
    for (const [where, held, invited, said] of await surfaces(payee, 'anna')) expect([held, invited], `${where}: ${said}`).toEqual([true, false])
  })

  it('a doubled payment that cannot change your rows: not on hold anywhere, and you are asked to pay', async () => {
    expect(couldChange(apart, 'anna')).toBe(0)
    const said = await surfaces(apart, 'anna')
    expect(said).toHaveLength(4)
    for (const [where, held, invited, text] of said) expect([held, invited], `${where}: ${text}`).toEqual([false, true])
  })

  it('three of them: an answer in between can change your rows where "all three" would not', async () => {
    // Ben wrote £70 to Cal down three times. Eve pays Ben £70 and Anna £15 if one arrived, the same if all three did, and Ben £85 if two did.
    const world = { expenses: [spent('e1', 'cal', 'eve', 70), spent('e2', 'anna', 'eve', 15)], settlements: times(3, 'ben', 'cal', 70) }
    expect(couldChange(world, 'eve')).toBe(1)
    expect(payOnHold(input(world), 'eve')).toBe(3)
    for (const [where, held, invited, said] of await surfaces(world, 'eve')) expect([held, invited], `${where}: ${said}`).toEqual([true, false])
  })

  it('two questions that only together change your rows: on hold everywhere', async () => {
    // Cal owes Eve £70, Dee owes Anna £90, Ben owes Eve £70; Ben wrote £20 to Anna down twice and Cal £70. Dee pays Eve £90, unless both pairs were real.
    const world = { expenses: [spent('e1', 'eve', 'cal', 70), spent('e2', 'anna', 'dee', 90), spent('e3', 'eve', 'ben', 70)], settlements: [...twice('ben', 'anna', 20), ...twice('cal', 'anna', 70)] }
    expect(couldChange(world, 'dee')).toBe(2)
    for (const [where, held, invited, said] of await surfaces(world, 'dee')) expect([held, invited], `${where}: ${said}`).toEqual([true, false])
  })

  it('after a freeze the listed payments stand: only a payer’s own look-alikes hold theirs', () => {
    const listed = { ...times(1, 'anna', 'ben', 60)[0]!, id: 'listed', status: 'suggested' }
    const frozen = { ...payee, settlements: [...payee.settlements, listed] }
    expect(payOnHold(input(frozen, true), 'anna')).toBe(0)
    expect(payOnHold(input(frozen, true), 'cal')).toBe(2)
    expect(payOnHold(input(payee, false), 'anna')).toBe(2)
    // nothing listed and still owing: asked from the fewest payments, so somebody else's question can move it
    expect(payOnHold(input(payee, true), 'anna')).toBe(2)
  })

  it('on random trips the rule matches brute force for every person, and Today, both to-do lines and Settle up agree', async () => {
    const seen = { held: 0, invited: 0, notTheirs: 0, together: 0, cases: 0, mismatches: 0, two: 0, three: 0 }
    for (let seed = 1; seed <= 400; seed++) {
      const world = make(seed)
      const stands = positions(input(world))
      const open = findDuplicatePayments(world.settlements as never, 'GBP').filter((g) => g.rows.some((r) => r.status === 'marked_paid')).length
      if (open === 2) seen.two++
      if (open === 3) seen.three++
      const owedNothingFor = heldPayers(input(world))
      for (const me of IDS) {
        const fewest = couldChange(world, me)
        const want = fewest > 0
        const context = `seed ${seed}, ${me}`
        seen.cases++
        if ((payOnHold(input(world), me) > 0) !== want) seen.mismatches++
        expect(payOnHold(input(world), me) > 0, context).toBe(want)
        // frozen with nothing listed: whoever still owes is judged the same way, everybody else by their own payments
        const own = world.settlements.some((s) => s.from_user_id === me && s.status === 'marked_paid')
        const owes = (positions(input(world, true)).get(me) ?? 0) < 0
        expect(payOnHold(input(world, true), me) > 0, context).toBe(owes ? want : own)
        // frozen with a row listed for them: only their own payments
        const listed = { ...times(1, me, IDS.find((id) => id !== me)!, 1)[0]!, id: 'listed', status: 'suggested' }
        expect(payOnHold(input({ ...world, settlements: [...world.settlements, listed] }, true), me) > 0, context).toBe(own)
        if ((stands.get(me) ?? 0) >= 0 || owedNothingFor.has(me)) continue
        for (const [where, held, invited, said] of await surfaces(world, me)) expect([held, invited], `${where}: ${context}: ${said}`).toEqual([want, !want])
        seen[want ? 'held' : 'invited']++
        if (fewest > 1) seen.together++
        if (want && !world.settlements.some((s) => s.from_user_id === me)) seen.notTheirs++
      }
    }
    console.log(JSON.stringify(seen))
    expect(seen.mismatches).toBe(0)
    expect(seen.two).toBeGreaterThan(80)
    expect(seen.three).toBeGreaterThan(80)
    // held only by two or more answers together: without these the run would not test the combinations
    expect(seen.together).toBeGreaterThan(5)
    expect(seen.held).toBeGreaterThan(50)
    expect(seen.invited).toBeGreaterThan(100)
    // held by somebody else's doubled payment
    expect(seen.notTheirs).toBeGreaterThan(5)
  }, 240_000)
})
