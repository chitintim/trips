/**
 * The server's surfaces ask exactly what the gate says (`payGate`): the reminder email, the organiser's nudge and the assistant, on random trips and,
 * for every person, against the gate's answer. The app's twin: src/features/expenses/settle-up/payGateSurfaces.test.tsx.
 *
 * Run: npx -y deno test --no-lock --node-modules-dir=none supabase/functions/_shared/money/payGateSurfaces.test.ts
 */
import { assert, assertEquals } from 'jsr:@std/assert@1'
import { baseTrip, notifications, person, user, world } from '../../auto-chase/scenario.ts'
import { supabaseNudgeReader, verifyNudge } from '../../nudge-draft/facts.ts'
import { minimizeTransactions } from './fewestPayments.ts'
import { payGate, type PayGate } from './payGate.ts'
import { positions, type PositionInput } from './position.ts'

// deno-lint-ignore no-explicit-any
type Any = any // eslint-disable-line @typescript-eslint/no-explicit-any -- rows as the database gives them

const IDS = ['anna', 'ben', 'cal', 'dee', 'eve']

function random(seed: number) {
  let s = seed
  return (n: number) => {
    s = (s * 48271) % 2147483647
    return s % n
  }
}

function make(seed: number) {
  const r = random(seed * 7 + 3)
  const trip = baseTrip({ base_currency: 'GBP', settlement_snapshot: { frozen_at: '2026-12-05' } })
  const pick = () => IDS[r(5)]!
  const other = (than: string) => IDS[(IDS.indexOf(than) + 1 + r(4)) % 5]!
  const expenses = Array.from({ length: 1 + r(4) }, (_, i) => {
    const payer = pick()
    const share = 10 * (1 + r(20))
    const some = IDS.filter((id) => id !== payer && r(2) === 0)
    const among = some.length ? some : [other(payer)]
    return { id: `e${i}`, trip_id: trip.id, description: 'x', amount: share * among.length, currency: 'GBP', fx_rate: null, paid_by: payer, status: null, ai_parsed: false, payment_date: '2026-11-02', created_at: '2026-11-02T00:00:00Z', line_items: [], claims: [], splits: among.map((id) => ({ user_id: id, amount: share })) }
  })
  const pay = (id: string, from: string, to: string, amount: number, status: string, at: string) =>
    ({ id, trip_id: trip.id, from_user_id: from, to_user_id: to, amount, currency: 'GBP', status, created_at: at, settled_at: null, receipt_disputed_at: null, notes: null, payment_method: null })
  const stands = positions({ expenses: expenses as never, settlements: [], participantIds: IDS, baseCurrency: 'GBP' })
  const listed = minimizeTransactions([...stands].map(([userId, m]) => ({ userId, name: userId, netBalance: m / 100 })), 0.01).map((t, i) => pay(`l${i}`, t.from, t.to, t.amount, 'suggested', '2026-12-05T00:00:00.000Z'))
  const lookAlike = Array.from({ length: r(3) }, (_, g) => {
    const from = pick()
    const to = other(from)
    const amount = 1 + r(40)
    return Array.from({ length: 2 + r(2) }, (_, i) => pay(`g${g}-${i}`, from, to, amount, i === 0 && r(4) === 0 ? 'confirmed' : 'marked_paid', `2026-12-0${6 + g}T00:0${i}:00.000Z`))
  }).flat()
  const sent = Array.from({ length: r(3) }, (_, i) => {
    const from = pick()
    return pay(`w${i}`, from, other(from), 20 + r(400), 'marked_paid', `2026-12-1${i}T00:00:00.000Z`)
  })
  return { trip, expenses, settlements: [...listed, ...lookAlike, ...sent] }
}

type World = ReturnType<typeof make>

const seedRows = ({ trip, expenses, settlements }: World) => ({
  trips: [trip],
  trip_actions: [],
  users: IDS.map((u) => user(u, u)),
  trip_participants: IDS.map((u) => person(trip.id, u, u === 'anna' ? { role: 'organizer' } : {})),
  expenses,
  expense_splits: expenses.flatMap((e) => e.splits.map((s) => ({ id: `${e.id}-${s.user_id}`, expense_id: e.id, ...s }))),
  settlements,
})

const inputOf = ({ expenses, settlements }: World): PositionInput => ({ expenses: expenses as never, settlements: settlements as never, participantIds: IDS, baseCurrency: 'GBP', carryovers: [], frozen: true })

const emailed = async (made: World) => {
  const w = world(seedRows(made))
  await w.run()
  return { w, ids: notifications(w.db, { kind: 'unpaid_settlement' }).map((n) => n.entity_id as string).sort() }
}

Deno.test('the reminder email and the nudge: only the listed payments the gate says yes to, on random trips', async () => {
  const seen: Record<string, number> = {}
  for (let seed = 1; seed <= 150; seed++) {
    const made = make(seed)
    const input = inputOf(made)
    const { w, ids } = await emailed(made)
    const listed = made.settlements.filter((s) => s.status === 'suggested')
    const gates = new Map<string, PayGate>(IDS.map((id) => [id, payGate(input, id)]))
    assertEquals(ids, listed.filter((s) => gates.get(s.from_user_id)!.kind === 'pay').map((s) => s.id).sort(), `trip ${seed}`)
    const reader = supabaseNudgeReader(w.db as never)
    const nudge = (who: string, entityId: string | null) => verifyNudge(reader, { tripId: made.trip.id as string, targetUserId: who, blockerType: 'unpaid_settlement', entityId }).then(() => true, () => false)
    for (const s of listed) assertEquals(await nudge(s.from_user_id, s.id), gates.get(s.from_user_id)!.kind === 'pay', `trip ${seed}, ${s.id}`)
    for (const id of IDS) {
      const kind = gates.get(id)!.kind
      seen[kind] = (seen[kind] ?? 0) + 1
      // with no payment named: what they owe on a finished trip
      assertEquals(await nudge(id, null), kind === 'pay', `trip ${seed}, ${id}: ${kind}`)
    }
  }
  for (const kind of ['pay', 'held', 'onHold', 'nothing']) assert((seen[kind] ?? 0) > 10, `${kind}: ${seen[kind]}`)
})

// review 172 M1: after a freeze, a payer on hold over their own doubled payment was still emailed "Pay ... to settle up"
Deno.test('frozen, the payer’s own payment sent twice: no reminder is sent and none can be written', async () => {
  const trip = baseTrip({ base_currency: 'GBP', settlement_snapshot: { frozen_at: '2026-12-05' } })
  const at = '2026-12-06T00:00:00.000Z'
  const row = (id: string, amount: number, status: string) => ({ id, trip_id: trip.id, from_user_id: 'ben', to_user_id: 'anna', amount, currency: 'GBP', status, created_at: at, settled_at: null, receipt_disputed_at: null, notes: null, payment_method: null })
  const expenses = [{ id: 'e', trip_id: trip.id, description: 'x', amount: 100, currency: 'GBP', fx_rate: null, paid_by: 'anna', status: null, ai_parsed: false, payment_date: '2026-11-02', created_at: '2026-11-02T00:00:00Z', line_items: [], claims: [], splits: [{ user_id: 'ben', amount: 100 }] }]
  const made = { trip, expenses, settlements: [row('l', 100, 'suggested'), row('a', 10, 'marked_paid'), row('b', 10, 'marked_paid')] } as unknown as World
  const { w, ids } = await emailed(made)
  assertEquals(ids, [])
  const refused = await verifyNudge(supabaseNudgeReader(w.db as never), { tripId: trip.id as string, targetUserId: 'ben', blockerType: 'unpaid_settlement', entityId: 'l' }).then(() => '', (e: Any) => String(e.message))
  assert(refused.includes('look the same'), refused)
  // and with one of the two gone, the reminder goes
  assertEquals((await emailed({ ...made, settlements: made.settlements.slice(0, 2) })).ids, ['l'])
})
