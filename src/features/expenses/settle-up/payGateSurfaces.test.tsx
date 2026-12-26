// @vitest-environment happy-dom
/**
 * Every surface's ask is the gate's answer. Random trips (frozen and not, payments that look the same, people held by money not yet confirmed,
 * balances carried from another trip, somebody who has left) and, for every person, what each screen, to-do, link and card asks of them, held
 * against `payGate`. The to-do engine is run as the app's and as the server's copy; the reminder email has its own twin of this test on the server
 * (supabase/functions/_shared/money/payGateSurfaces.test.ts).
 */
import { cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ me: '', expenses: [] as unknown[], settlements: [] as unknown[], carryovers: [] as unknown[], trip: {} as Record<string, unknown>, active: [] as unknown[], all: [] as unknown[] }))
const { read, write } = vi.hoisted(() => ({
  read: (data: unknown) => ({ data, isSuccess: true, isError: false, isPending: false, isLoading: false, refetch: async () => ({ data }) }),
  write: () => ({ mutate: () => undefined, mutateAsync: async () => undefined, isPending: false }),
}))
vi.mock('../../../lib/supabase', async () => (await import('../../../test/supabaseMock')).supabaseModule())
vi.mock('../../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: state.me } }) }))
vi.mock('../../../hooks/useTripPermissions', () => ({ useTripPermissions: () => ({ canManageTrip: false, isTripOrganizer: false }) }))
vi.mock('../../../lib/queries/useTrip', () => ({ useTrip: () => read(state.trip), useTrips: () => read([]), useParticipants: () => read(state.active), useAllParticipants: () => read(state.all) }))
vi.mock('../../../lib/queries/useExpenses', () => ({ useShareLeftovers: write, useLeftoversPreview: () => read(undefined), useExpenses: () => read({ expenses: state.expenses, settlements: state.settlements }) }))
vi.mock('../../../lib/queries/useSettlements', () => ({
  useSettlements: () => read(state.settlements), useSettlementCarryovers: () => read(state.carryovers), fetchSettlements: async () => state.settlements,
  useUpdateSettlementStatus: write, useFreezeSettlements: write, useUnfreezeSettlements: write, useCreateSettlementCarryover: write, useSettleOnBehalf: write,
  useReceiverDisputeReceipt: write, useRetractPayment: write, useAskReceiverAgain: write, useRemoveDuplicateSettlement: write, confirmReceivedPayment: async () => true,
}))
vi.mock('./pay/usePayees', () => ({ PAYEES_KEY: 'payees', EMPTY_PAYEE: { handles: {}, other: { rails: [] } }, usePayees: () => read({}) }))
const exported = vi.hoisted(() => ({ csv: '' }))
vi.mock('../lib/csvExport', async (original) => ({ ...(await original<typeof import('../lib/csvExport')>()), downloadCsv: (_name: string, csv: string) => void (exported.csv = csv) }))
vi.mock('./useCarryoverCandidates', () => ({ useCarryoverCandidates: () => read([]) }))
vi.mock('../../../lib/queries/useActivityFeed', () => ({ useActivityFeed: () => read([]), useLogActivity: write }))
vi.mock('../../organizer/lib/activity', () => ({ useTripActivityLog: () => () => undefined }))
vi.mock('../money-space/useMoneyInputsSettled', () => ({ useMoneyInputsSettled: () => true }))
vi.mock('../../../lib/queries/useTripSecrets', () => ({ useTripSecrets: () => [] }))

import { renderWithProviders } from '../../../test/renderWithProviders'
import { ToastProvider } from '../../../components/ui/Toast'
import { SettleUpTab } from './SettleUpTab'
import { MarkPaidSheet } from './MarkPaidSheet'
import { StatementSheet } from './statement/StatementSheet'
import { RecordPaymentSheet } from './RecordPaymentSheet'
import { PayReturnPrompt } from './pay/PayReturnPrompt'
import { askAboutPayment, clearPayment } from './pay/pendingPayment'
import { MoneyPositionHeader } from '../money-space/MoneyPositionHeader'
import { useMoneyPosition } from '../../today/lib/useMoneyPosition'
import { usePayees } from '../../today/lib/usePayees'
import { payLine } from '../../today/lib/costSoFar'
import { SettleStatusCard } from '../../today/components/SettleStatusCard'
import { settleRows } from '../../people/lib/settleRows'
import { archiveLines, blockerSentences } from '../../trip-lifecycle/lib/lifecycle'
import { planPaymentLink } from '../../../pages/tripDeepLinks'
import { recordPaymentModule } from '../../chat/actions/recordPayment'
import { computeInfo, computeTodos } from '../../../lib/todos/computeTodos'
import { moneyForTodos } from '../../../lib/queries/useTodos'
import { payGate, type PayGate } from '../../../lib/money/payGate'
import { holdWords } from '../../../lib/money/positionWords'
import { positions, type PositionInput } from '../../../lib/money/position'
import { computeRemainingSuggestions } from './settleUpLogic'
import type { TripSnapshot } from '../../../lib/todos/types'
import type { Trip } from '../../../types'

// Named in a variable so the app's type check does not follow it into the server's files.
const SERVER = '../../../../supabase/functions/_shared/todos/computeTodos'
const NOW = new Date('2027-03-20T09:00:00Z')
const IDS = ['anna', 'ben', 'cal', 'dee', 'eve']
const NAME: Record<string, string> = { anna: 'Anna', ben: 'Ben', cal: 'Cal', dee: 'Dee', eve: 'Eve', fay: 'Fay' }
const person = (id: string) => ({ user_id: id, role: id === 'anna' ? 'organizer' : 'participant', active: id !== 'fay', confirmation_status: 'confirmed', user: { id, full_name: `${NAME[id]} Person` } })

function random(seed: number) {
  let s = seed
  return (n: number) => {
    s = (s * 48271) % 2147483647
    return s % n
  }
}

function make(seed: number) {
  const r = random(seed * 7 + 3)
  const frozen = r(2) === 0
  const left = r(4) === 0
  const everyone = left ? [...IDS, 'fay'] : IDS
  const pick = () => everyone[r(everyone.length)]!
  const other = (than: string) => everyone[(everyone.indexOf(than) + 1 + r(everyone.length - 1)) % everyone.length]!
  const expenses = Array.from({ length: 1 + r(4) }, (_, i) => {
    const payer = pick()
    const share = 10 * (1 + r(20))
    const some = everyone.filter((id) => id !== payer && r(2) === 0)
    const among = some.length ? some : [other(payer)]
    return { id: `e${i}`, trip_id: 't', description: 'x', amount: share * among.length, currency: 'GBP', fx_rate: null, paid_by: payer, status: null, ai_parsed: false, payment_date: '2027-03-02', line_items: [], claims: [], splits: among.map((id) => ({ user_id: id, amount: share })) }
  })
  const carryovers =
    r(4) === 0
      ? [(() => {
          const from = IDS[r(5)]!
          return { id: 'c0', trip_id: 't', source_trip_id: 's', from_user_id: from, to_user_id: IDS[(IDS.indexOf(from) + 1 + r(4)) % 5]!, amount: 5 * (1 + r(20)), currency: 'GBP', created_by: from, created_at: '2027-03-01T00:00:00Z' }
        })()]
      : []
  const pay = (id: string, from: string, to: string, amount: number, status: string, at: string, over: Record<string, unknown> = {}) =>
    ({ id, trip_id: 't', from_user_id: from, to_user_id: to, amount, currency: 'GBP', status, created_at: at, settled_at: null, receipt_disputed_at: null, notes: null, payment_method: null, ...over })
  // the frozen list is made first, then payments arrive after it
  const listed = frozen
    ? computeRemainingSuggestions(expenses as never, [], everyone.map((userId) => ({ userId, name: userId })), 'GBP', r(2) === 0, carryovers as never).map((t, i) => pay(`l${i}`, t.from, t.to, t.amount, 'suggested', '2027-03-05T00:00:00.000Z'))
    : []
  const lookAlike = Array.from({ length: r(3) }, (_, g) => {
    const from = pick()
    const to = other(from)
    const amount = 1 + r(40)
    return Array.from({ length: 2 + r(2) }, (_, i) => pay(`g${g}-${i}`, from, to, amount, i === 0 && r(4) === 0 ? 'confirmed' : 'marked_paid', `2027-03-0${8 + g}T00:0${i}:00.000Z`, i === 1 && r(8) === 0 ? { receipt_disputed_at: '2027-03-09T00:00:00Z' } : {}))
  }).flat()
  // money sent that is not confirmed, often more than was owed: this is what leaves somebody held
  const sent = Array.from({ length: r(3) }, (_, i) => {
    const from = pick()
    return pay(`w${i}`, from, other(from), 20 + r(400), 'marked_paid', `2027-03-1${i}T00:00:00.000Z`)
  })
  return { frozen, left, everyone, expenses, carryovers, settlements: [...listed, ...lookAlike, ...sent] }
}

type World = ReturnType<typeof make>

function set(world: World) {
  state.expenses = world.expenses
  state.settlements = world.settlements
  state.carryovers = world.carryovers
  state.all = world.everyone.map(person)
  state.active = IDS.map(person)
  state.trip = { id: 't', name: 'Trip', base_currency: 'GBP', start_date: '2027-03-01', end_date: '2027-03-07', status: 'booking_details', confirmation_enabled: false, settlement_snapshot: world.frozen ? {} : null }
}
const inputOf = (w: World): PositionInput => ({ expenses: w.expenses as never, settlements: w.settlements as never, participantIds: IDS, baseCurrency: 'GBP', carryovers: w.carryovers as never, frozen: w.frozen })

const mine = (w: World, me: string) => w.settlements.filter((s) => s.status === 'suggested' && s.from_user_id === me)
const owedTo = (w: World, me: string) => w.settlements.filter((s) => s.status === 'suggested' && s.to_user_id === me)

/** What is wrong for this person on this trip: one line for each surface that disagrees with the gate. */
async function disagreements(world: World, me: string, render_: boolean): Promise<string[]> {
  const out: string[] = []
  set(world)
  state.me = me
  const input = inputOf(world)
  const gate: PayGate = payGate(input, me)
  const asked = gate.kind === 'pay'
  const trip = state.trip as unknown as Trip
  const want = (surface: string, got: unknown, should: unknown) => {
    if (JSON.stringify(got) !== JSON.stringify(should)) out.push(`${surface}: ${JSON.stringify(got)} for ${gate.kind}, should be ${JSON.stringify(should)}`)
  }

  // the to-do list and the line under it, app and server
  const server = (await import(/* @vite-ignore */ SERVER)) as { computeTodos: typeof computeTodos; computeInfo: typeof computeInfo }
  const snapshot = { trip, participants: state.active, allParticipants: state.all, sections: [], votes: [], passes: [], actions: [], checklists: [], expenses: world.expenses, settlements: world.settlements, travelEvents: [], bookings: [], ...moneyForTodos(trip as never, IDS, world.expenses as never, world.settlements as never, world.carryovers as never, NOW) } as unknown as TripSnapshot
  const stands = positions(input).get(me) ?? 0
  for (const [where, todos, info] of [['app', computeTodos, computeInfo], ['server', server.computeTodos, server.computeInfo]] as const) {
    if (!IDS.includes(me)) break
    const pays = todos(snapshot, me, NOW).filter((t) => t.kind === 'pay')
    // once frozen: one per listed payment, or one for what is owed with none listed; before, paying is nobody's to-do
    want(`pay to-do (${where})`, pays.length, world.frozen && asked ? mine(world, me).length || (stands < 0 ? 1 : 0) : 0)
    const lines = info(snapshot, me, NOW).map((i) => i.text)
    const owes = !world.frozen && stands < 0
    want(`line under to-dos (${where})`, lines.length, owes && (asked || gate.kind === 'onHold') ? 1 : 0)
    if (gate.kind === 'onHold') want(`line says why (${where})`, lines.every((l) => l.includes(holdWords(gate.hold, me, me, (id) => NAME[id]!))), true)
    else want(`line invites (${where})`, lines.some((l) => /hold off/.test(l)), false)
  }

  // the link in an email
  for (const row of mine(world, me)) {
    const link = planPaymentLink(row.id, { userId: me, gate, settlements: world.settlements })
    want('emailed link', link.open?.sheet === 'mark-paid', asked)
  }

  // Settle up's rows as the leave and archive sheets take them
  const rows = settleRows({ expenses: world.expenses as never, settlements: world.settlements as never, carryovers: world.carryovers as never, active: state.active as never, all: state.all as never, baseCurrency: 'GBP', frozen: world.frozen })
  for (const row of rows) {
    const theirs = payGate(input, row.from)
    want('row held', !!row.held, theirs.kind === 'held')
    want('row on hold', !!row.onHold, theirs.kind === 'onHold')
  }
  const blockers = blockerSentences([{ code: 'balance', net_minor: stands, currency: 'GBP' }], [{ userId: me, name: me, netBalanceMinor: stands }], me, rows, { ids: new Set(world.everyone.filter((id) => payGate(input, id).kind === 'held')), disputed: false })
  const myLines = blockers.filter((l) => l.startsWith('You still owe '))
  if (rows.some((r) => r.from === me)) want('leave sheet says settle up', myLines.some((l) => l.endsWith('Settle up first.')), asked && stands < 0 && myLines.length > 0)
  for (const line of archiveLines(rows, me)) {
    if (/look the same/.test(line)) want('archive sheet’s hold line is a row’s', rows.some((r) => r.onHold?.(me) === line), true)
  }

  if (!IDS.includes(me)) return out

  // Today: the position, "Your cost", who is named to be paid
  const position = renderHook(() => useMoneyPosition(trip)).result.current!
  if (position.kind === 'owe' && !position.view.square) {
    const line = payLine({ position, frozen: world.frozen }).text
    want('Your cost invites', /You can pay now|pay when you/.test(line), asked && !position.view.check)
    want('Your cost holds', /hold off/.test(line), gate.kind === 'onHold')
  }
  if (position.kind === 'owe') want('Today names who is paid', renderHook(() => usePayees(trip, position.amount)).result.current.length > 0 && !asked, false)

  // "Did you pay?"
  askAboutPayment({ userId: me, tripId: 't', settlementId: null, toUserId: me === 'ben' ? 'cal' : 'ben', toName: 'Ben', amountMinor: 1000, currency: 'GBP', method: 'Cash', clientId: 'c' })
  renderWithProviders(<ToastProvider><PayReturnPrompt tripId="t" userId={me} /></ToastProvider>)
  want('"Did you pay?"', /Yes, mark as paid/.test(document.body.textContent!), asked || gate.kind === 'nothing')
  cleanup()
  clearPayment()

  // the assistant's "I paid" card
  const to = me === 'ben' ? 'cal' : 'ben'
  const live = { userId: me, tripId: 't', frozen: false, baseCurrency: 'GBP', roster: world.everyone.map((id) => ({ user_id: id, active: id !== 'fay', name: NAME[id], full_name: `${NAME[id]} Person` })), money: { expenses: world.expenses, settlements: world.settlements, carryovers: world.carryovers, responses: [] }, now: NOW }
  const action = { params: { direction: 'i_paid', other_user_id: to, amount_minor: 1, currency: 'GBP', paid_on: '2027-03-19' }, basis: {} }
  const card = recordPaymentModule.recheck(action as never, live as never)
  const unfrozenGate = payGate({ ...input, frozen: false, participantIds: live.roster.map((p) => p.user_id) }, me)
  if (unfrozenGate.kind === 'onHold') want('assistant card on hold', !!card && (card === holdWords(unfrozenGate.hold, me, me, (id) => NAME[id]!) || /already recorded/.test(card)), true)
  if (unfrozenGate.kind === 'held') want('assistant card held', card !== null, true)

  if (!render_) return out

  // the statement's export says what the screen says
  if (gate.kind === 'onHold' || gate.kind === 'held') {
    renderWithProviders(<ToastProvider><StatementSheet isOpen onClose={() => {}} trip={trip} forUserId={me} forName={`${NAME[me]} Person`} /></ToastProvider>)
    fireEvent.click(screen.getByRole('button', { name: 'Download statement (CSV)' }))
    const stands = exported.csv.split('\n').find((l) => l.startsWith('Where you stand'))!
    want('statement export says it waits', gate.kind === 'onHold' ? /look the same|hasn't arrived/.test(stands) : /Nothing to pay back/.test(stands), true)
    cleanup()
  }

  // the screens themselves
  renderWithProviders(<ToastProvider><SettleUpTab trip={trip} /></ToastProvider>)
  const buttons = [...document.body.querySelectorAll('button')].map((b) => b.textContent!.trim())
  const myButtons = buttons.filter((t) => t === 'Mark paid' || t === 'I’ve paid this' || t === "I've paid this")
  want('Settle up, my pay buttons', myButtons.length > 0, asked && (world.frozen ? mine(world, me).length > 0 : stands < 0))
  const reminders = buttons.filter((t) => t === 'Send a reminder').length
  const askable = (world.frozen ? owedTo(world, me).map((s) => s.from_user_id) : rows.filter((r) => r.to === me).map((r) => r.from)).filter((from) => payGate(input, from).kind === 'pay').length
  want('Settle up, reminders only to who may be asked', reminders <= askable, true)
  want('Settle up, "You can pay now"', /You can pay now/.test(document.body.textContent!) && !asked, false)
  cleanup()

  render(
    <MemoryRouter>
      <SettleStatusCard trip={trip} position={position} onNavigate={() => {}} filled waiting />
      <MoneyPositionHeader expenses={world.expenses as never} settlements={world.settlements as never} carryovers={world.carryovers as never} participants={state.active as never} allParticipants={state.all as never} currentUserId={me} baseCurrency="GBP" frozen={world.frozen} tripOver onSettleUp={() => {}} onSeeMyBreakdown={() => {}} onRecordPayment={null} />
    </MemoryRouter>
  )
  const today = document.querySelector('[data-testid="settle-status-card"]')!
  want('Today’s card, "Settle up"', [...today.querySelectorAll('button')].some((b) => b.textContent!.trim() === 'Settle up'), asked && position.kind === 'owe' && !position.view.square)
  want('Money header, "Settle up while everyone remembers"', /Settle up while/.test(document.body.textContent!) && (gate.kind === 'held' || gate.kind === 'onHold'), false)
  cleanup()

  for (const row of mine(world, me)) {
    renderWithProviders(<ToastProvider><MarkPaidSheet isOpen onClose={() => {}} tripId="t" toName="x" settlement={row as never} /></ToastProvider>)
    want('"Mark as paid" sheet', [...document.body.querySelectorAll('button')].some((b) => b.textContent!.trim() === 'Mark as paid'), asked)
    cleanup()
  }

  if (!world.frozen) {
    renderWithProviders(<ToastProvider><RecordPaymentSheet isOpen onClose={() => {}} tripId="t" baseCurrency="GBP" frozen={false} /></ToastProvider>)
    const amount = document.getElementById('rec-amount') as HTMLInputElement | null
    want('"Record a payment" filled in', !!amount?.value && !asked, false)
    cleanup()
  }
  return out
}

describe('every surface asks exactly what the gate says', () => {
  it('on random trips', async () => {
    const seen: Record<string, number> = {}
    const wrong: string[] = []
    for (let seed = 1; seed <= 500 && wrong.length < 12; seed++) {
      const world = make(seed)
      for (const me of world.everyone) {
        const gate = payGate(inputOf(world), me)
        const key = `${world.frozen ? 'frozen' : 'open'} ${gate.kind}`
        seen[key] = (seen[key] ?? 0) + 1
        // the screens are drawn for the first of each kind, many times over; the pure answers are compared for everybody
        const draw = seen[key]! <= 25
        wrong.push(...(await disagreements(world, me, draw)).map((line) => `trip ${seed}, ${me}: ${line}`))
      }
    }
    expect(wrong).toEqual([])
    // the trips did reach every answer
    for (const key of ['frozen pay', 'frozen held', 'frozen onHold', 'open pay', 'open held', 'open onHold', 'open nothing']) expect(seen[key] ?? 0, key).toBeGreaterThan(20)
  }, 600_000)
})
