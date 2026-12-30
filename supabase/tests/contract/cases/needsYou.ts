/**
 * "Needs you" on Your trips and the to-dos inside the trip follow one rule (P13).
 *
 * Every trip below is read twice for the same person: the app's own dashboard hook (`useTrips`, so `my_dashboard()`) and by the app's own to-do rule (`todoSurfaceCore`, so
 * `computeTodos` + `splitHeldTodos`). A kind is in `attention_items`, with the same number, exactly when the engine has such a to-do that is urgent by these rules:
 *   offer = waitlist_offer · reply = rsvp · confirm_payment · respond_payment (mine, "hasn't arrived") · pay (a payment row) · questions = answer · receipts = claim on a receipt sent to the table ·
 *   todos = an overdue task · offer_place = the organiser's "offer the place".
 *
 * DELIBERATE DIFFERENCES (each has a trip here that shows it):
 *   D1  "Settle up: you owe" on a finished frozen trip with no payment row (needs the ledger): the badge does not count it.
 *   D3  the payer's own receipt chores ("Send to the table", "Sort out the rest"): not counted.
 *   D4  a receipt never sent to the table but with an old claim link: not counted.
 *   D5  a trip I hid from my list asks nothing (the trip itself still does once opened).
 *   Not compared at all: travel details and the organiser's other jobs (decide, book, set up, freeze) are not kinds; a to-do without a date is never overdue.
 *
 * To-dos for everyone also wait for somebody on the waitlist or not sure (before the trip, replies on): the engine does that itself, so nothing is adjusted here.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { cleanup, waitFor } from '@testing-library/react'
import fs from 'node:fs'
import path from 'node:path'
import { todoSurfaceCore } from '../../../../src/lib/queries/todoSurfaces'
import { buildTripSnapshot } from '../../../functions/_shared/todos/snapshot'
import { useTrips, type AttentionItem, type AttentionKind, type TripWithCount } from '../../../../src/lib/queries/useTrip'
import type { Todo, TripSnapshot } from '../../../../src/lib/todos/types'
import { U, one, sb, uuid } from '../world'
import held from '../../../functions/_shared/money/heldCases.json'
import { render } from '../harness'
import { LOOK_ALIKE_LABEL } from '../../../../src/lib/todos/copy'

const ME = U(951)
const BOSS = U(952)
const OTHER = U(953)
const THIRD = U(954)
const PEOPLE: Array<[string, string]> = [[ME, 'Mia Member'], [BOSS, 'Bo Boss'], [OTHER, 'Oz Other'], [THIRD, 'Thea Third']]

const KINDS: AttentionKind[] = ['offer', 'reply', 'confirm_payment', 'respond_payment', 'pay', 'questions', 'receipts', 'todos', 'offer_place']
type Want = Partial<Record<AttentionKind, number>>
const items = (w: Want): AttentionItem[] => KINDS.filter((k) => (w[k] ?? 0) > 0).map((kind) => ({ kind, n: w[kind] as number }))

// ---------------------------------------------------------------------------------------------------------------- fixtures (written by the database owner)
const sql = (text: string, params: unknown[] = []) => sb.admin(text, params)

interface Spec {
  start?: number
  end?: number
  zone?: string
  status?: string
  replies?: boolean
  /** reply-by, in days from now */
  replyBy?: number
  capacity?: number
  frozen?: boolean
  archived?: boolean
  hidden?: boolean
}
/** Mine: my reply. Others: everybody else's. BOSS organises and is going unless said otherwise. */
interface Person { cs?: string; type?: string; date?: number; offerHours?: number }

async function trip(spec: Spec = {}, people: Record<string, Person> = {}, after?: (id: string) => Promise<void>): Promise<string> {
  const id = uuid()
  await sql(`insert into trips(id, name, location, created_by, start_date, end_date, base_currency, time_zone)
             values ($1, 'Needs you', 'Porto', $2, current_date + $3::int, current_date + $4::int, 'GBP', $5)`, [id, BOSS, spec.start ?? 40, spec.end ?? (spec.start ?? 40) + 4, spec.zone ?? null])
  const all: Record<string, Person> = { [BOSS]: { cs: 'confirmed' }, [ME]: { cs: 'confirmed' }, ...people }
  for (const [user, p] of Object.entries(all)) {
    const cs = p.cs ?? 'pending'
    await sql(`insert into trip_participants(trip_id, user_id, role, confirmation_status, confirmed_at, conditional_type, conditional_date)
               values ($1, $2, $3, $4::confirmation_status, case when $4 = 'confirmed' then now() end, coalesce($5, 'none')::conditional_type, current_date + $6::int)
               on conflict (trip_id, user_id) do update set confirmation_status = excluded.confirmation_status, confirmed_at = excluded.confirmed_at,
                 conditional_type = excluded.conditional_type, conditional_date = excluded.conditional_date`,
      [id, user, user === BOSS ? 'organizer' : 'participant', cs, p.type ?? null, p.date ?? null])
    if (p.offerHours !== undefined) await sql(`update trip_participants set waitlist_offer_expires_at = now() + make_interval(hours => $3) where trip_id = $1 and user_id = $2`, [id, user, p.offerHours])
  }
  await after?.(id)
  await sql(`update trips set confirmation_enabled = $2, confirmation_deadline = now() + make_interval(days => $3::int), capacity_limit = $4,
                              settlement_snapshot = case when $5 then '{"transactions":[]}'::jsonb end where id = $1`,
    [id, spec.replies ?? false, spec.replyBy ?? null, spec.capacity ?? null, spec.frozen ?? false])
  if (spec.status) await sql(`update trips set status = $2::trip_status where id = $1`, [id, spec.status])
  if (spec.hidden) await sql(`update trip_participants set hidden_at = now() where trip_id = $1 and user_id = $2`, [id, ME])
  if (spec.archived) await sql(`update trips set archived_at = now() where id = $1`, [id])
  return id
}

type Pay = { from?: string; to?: string; amount?: number; status: 'suggested' | 'marked_paid' | 'confirmed'; disputed?: boolean }
const payments = (...rows: Pay[]) => async (id: string) => {
  for (const r of rows) {
    await sql(`insert into settlements(trip_id, from_user_id, to_user_id, amount, currency, status, settled_at, created_by, receipt_disputed_at)
               values ($1, $2, $3, $4, 'GBP', $5, now(), $2, case when $6 then now() end)`, [id, r.from ?? ME, r.to ?? BOSS, r.amount ?? 7, r.status, r.disputed ?? false])
  }
}

/** I really owe Bo: without it, money Bo says they sent me is all I would owe, and nothing is asked until I have answered (147 HP 1). */
const debt = async (id: string) => {
  const e = uuid()
  await sql(`insert into expenses(id, trip_id, paid_by, amount, currency, description) values ($1, $2, $3, 7, 'GBP', 'Taxi')`, [e, id, BOSS])
  await sql(`insert into expense_splits(expense_id, user_id, amount, split_type) values ($1, $2, 7, 'equal')`, [e, ME])
}

interface Todo_ { to?: string | null; anyone?: boolean; due?: number | 'none' | 'before'; ticked?: string[]; done?: boolean; section?: string; zone?: string }
async function todo(tripId: string, t: Todo_) {
  const id = uuid()
  const due = t.due ?? -3
  // the date is written on the trip's own clock: that is the calendar "overdue" is read from
  await sql(`insert into trip_actions(id, trip_id, title, created_by, assigned_to, who_mode, deadline_kind, due_date, section_id, completed_at)
             values ($1, $2, 'Passport', $3, $4, $5, $6, (now() at time zone coalesce((select time_zone from trips where id = $2), 'Europe/London'))::date + $7::int, $8, case when $9 then now() end)`,
    [id, tripId, BOSS, t.to === undefined ? ME : t.to, t.anyone ? 'anyone' : null, due === 'before' ? 'before_trip' : 'fixed', typeof due === 'number' ? due : null, t.section ?? null, t.done ?? false])
  for (const u of t.ticked ?? []) await sql(`insert into trip_action_completions(action_id, user_id, trip_id) values ($1, $2, $3)`, [id, u, tripId])
}
const todos = (...rows: Todo_[]) => async (id: string) => { for (const r of rows) await todo(id, r) }

interface Question { options?: string[]; status?: string; meta?: Record<string, unknown>; by?: number; vote?: string; pick?: string; pass?: 'no_preference' | 'none_for_me' }
async function question(tripId: string, q: Question = {}) {
  const id = uuid()
  await sql(`insert into planning_sections(id, trip_id, section_type, title, status, vote_deadline, metadata)
             values ($1, $2, 'accommodation', 'Where do we stay', $3::section_status, now() + make_interval(days => $4::int), $5::jsonb)`,
    [id, tripId, q.status ?? 'not_started', q.by ?? null, JSON.stringify(q.meta ?? {})])
  const options: string[] = []
  for (const status of q.options ?? ['available']) {
    const o = uuid()
    options.push(o)
    await sql(`insert into options(id, section_id, title, status) values ($1, $2, 'A chalet', $3::option_status)`, [o, id, status])
  }
  if (q.vote) await sql(`insert into option_votes(option_id, user_id) values ($1, $2)`, [options[0], q.vote])
  if (q.pick) await sql(`insert into selections(option_id, user_id) values ($1, $2)`, [options[0], q.pick])
  if (q.pass) await sql(`insert into question_passes(section_id, user_id, kind) values ($1, $2, $3)`, [id, ME, q.pass])
  return id
}
const questions = (...rows: Question[]) => async (id: string) => { for (const r of rows) await question(id, r) }

interface Receipt {
  paidBy?: string
  people?: string[] | null
  sent?: boolean
  closed?: boolean
  by?: number
  replied?: boolean
  /** my own claim on the line, or only a share of a shared-by-all line */
  claim?: 'own' | 'table'
}
async function receipt(tripId: string, r: Receipt = {}) {
  const id = uuid()
  await sql(`insert into expenses(id, trip_id, paid_by, amount, currency, description, status, ai_parsed, participant_ids, claims_sent_at, claims_closed_at, claim_deadline)
             values ($1, $2, $3, 10, 'GBP', 'Dinner', 'unallocated', true, $4, case when $5 then now() end, case when $6 then now() end, now() + make_interval(days => $7::int))`,
    [id, tripId, r.paidBy ?? BOSS, r.people === undefined ? [ME, BOSS] : r.people, r.sent ?? true, r.closed ?? false, r.by ?? null])
  const line = uuid()
  await sql(`insert into expense_line_items(id, expense_id, name_original, quantity, unit_price, subtotal, total_amount, line_number, shared_by_all)
             values ($1, $2, 'Soup', 2, 5, 10, 10, 1, $3)`, [line, id, r.claim === 'table'])
  if (r.claim) await sql(`insert into expense_item_claims(expense_id, line_item_id, user_id, quantity_claimed, amount_owed, source, created_by) values ($1, $2, $3, 1, 5, $4, $3)`, [id, line, ME, r.claim === 'table' ? 'shared' : 'self'])
  if (r.replied) await sql(`insert into expense_claim_responses(expense_id, user_id, response) values ($1, $2, 'done')`, [id, ME])
  return id
}
const receipts = (...rows: Receipt[]) => async (id: string) => { for (const r of rows) await receipt(id, r) }

const all = (...steps: Array<(id: string) => Promise<void>>) => async (id: string) => { for (const s of steps) await s(id) }

// ---------------------------------------------------------------------------------------------------------------- the two readings
async function dashboard(who: string): Promise<Map<string, TripWithCount>> {
  sb.signIn(who)
  const h = render(() => useTrips())
  await waitFor(() => expect(h.result.current.isSuccess).toBe(true), { timeout: 20_000 })
  const out = new Map(h.result.current.data!.map((t) => [t.id, t]))
  cleanup()
  return out
}

/**
 * The to-dos as the app shows them: the app's own `todoSurfaceCore` (computeTodos + splitHeldTodos) over the trip read back as that person, row security and all.
 * The snapshot is built by the trip assistant's flat reads (functions/_shared/todos/snapshot.ts, the server twin of `useTripSnapshot`), because this stand-in
 * client does not answer the embedded selects the screen's hooks use.
 */
async function engine(who: string, tripId: string) {
  sb.signIn(who)
  const snapshot = await buildTripSnapshot(sb as never, tripId)
  expect(snapshot, 'the trip reads back').not.toBeNull()
  return { shown: todoSurfaceCore(snapshot, who).todos, snapshot: snapshot! }
}

/** The engine's list, turned into what the badge should say, by the rules in the header. */
function byTheRule(shown: Todo[], snapshot: TripSnapshot): Want {
  const sent = new Set(snapshot.expenses.filter((e) => !!e.claims_sent_at).map((e) => e.id))
  const kindOf = (t: Todo): AttentionKind | null => {
    switch (t.kind) {
      case 'waitlist_offer': return 'offer'
      case 'rsvp': return 'reply'
      case 'confirm_payment': return 'confirm_payment'
      case 'respond_payment': return 'respond_payment'
      case 'pay': return t.id.startsWith('pay:settle:') ? null : 'pay' // D1
      case 'answer': return 'questions'
      case 'claim': return !t.id.endsWith(':payer') && sent.has(t.entityId) ? 'receipts' : null // D3, D4
      case 'task': return t.overdue ? 'todos' : null
      case 'org_setup': return t.id === 'org_setup:offer_place' ? 'offer_place' : null
      default: return null // travel, decide / tie / book
    }
  }
  const want: Want = {}
  for (const t of shown) {
    const kind = kindOf(t)
    if (kind) want[kind] = (want[kind] ?? 0) + 1
  }
  return want
}

// ---------------------------------------------------------------------------------------------------------------- the trips
interface Case {
  name: string
  make: () => Promise<string>
  want: Want
  who?: string
  /** A deliberate difference: what the engine says instead. */
  engine?: Want
}
const c = (name: string, want: Want, spec: Spec = {}, people: Record<string, Person> = {}, after?: (id: string) => Promise<void>, extra: Partial<Case> = {}): Case => ({ name, want, make: () => trip(spec, people, after), ...extra })
const asking: Spec = { replies: true }
const waitingList = (mine: Person): Record<string, Person> => ({ [ME]: mine })
/** Full: the one place is the organiser's, and somebody waits. */
const freePlace = (waiter: Person = { cs: 'waitlist' }): Record<string, Person> => ({ [OTHER]: waiter })
/** A to-do of each sort, all overdue. */
const threeTodos = todos({ to: ME }, { to: null }, { to: null, ticked: [ME] })

const CASES: Case[] = [
  // reply states
  c('reply: not answered', { reply: 1 }, asking, { [ME]: { cs: 'pending' } }),
  c('reply: replies are off', {}, {}, { [ME]: { cs: 'pending' } }),
  c('reply: going', {}, asking),
  c('reply: not going', {}, asking, { [ME]: { cs: 'declined' } }),
  c('reply: cancelled', {}, asking, { [ME]: { cs: 'cancelled' } }),
  c('reply: not sure, no reply-by date', {}, asking, { [ME]: { cs: 'interested' } }),
  c('reply: not sure, reply-by ahead', { reply: 1 }, { ...asking, replyBy: 5 }, { [ME]: { cs: 'interested' } }),
  c('reply: reply-by passed', { reply: 1 }, { ...asking, replyBy: -3 }, { [ME]: { cs: 'pending' } }),
  c('reply: waiting for a date that has come', { reply: 1 }, asking, { [ME]: { cs: 'conditional', type: 'date', date: 0 } }),
  c('reply: waiting for a date ahead', {}, asking, { [ME]: { cs: 'conditional', type: 'date', date: 9 } }),
  c('reply: waiting for people', {}, asking, { [ME]: { cs: 'conditional', type: 'users', date: 0 } }),
  c('reply: the trip is full', {}, { ...asking, capacity: 1 }, { [ME]: { cs: 'pending' } }),
  c('reply: the last place is spoken for by the waitlist', {}, { ...asking, capacity: 2 }, { [ME]: { cs: 'pending' }, ...freePlace() }),
  c('reply: bookings have started', {}, { ...asking, status: 'booked_awaiting_departure' }, { [ME]: { cs: 'pending' } }),
  c('reply: the trip is under way by its dates', {}, { ...asking, start: -1, end: 3 }, { [ME]: { cs: 'pending' } }),
  // offers
  c('offer: live', { offer: 1 }, { ...asking, capacity: 5 }, waitingList({ cs: 'waitlist', offerHours: 20 })),
  c('offer: ended', {}, { ...asking, capacity: 5 }, waitingList({ cs: 'waitlist', offerHours: -1 })),
  c('offer: waiting, none made', {}, { ...asking, capacity: 1 }, waitingList({ cs: 'waitlist' })),
  c('offer: live, replies since switched off', {}, { capacity: 5 }, waitingList({ cs: 'waitlist', offerHours: 20 })),
  c('offer place: free, waiting, nobody asked', { offer_place: 1 }, { ...asking, capacity: 3 }, freePlace(), undefined, { who: BOSS }),
  c('offer place: the offer ended', { offer_place: 1 }, { ...asking, capacity: 3 }, freePlace({ cs: 'waitlist', offerHours: -2 }), undefined, { who: BOSS }),
  c('offer place: a live offer is out', {}, { ...asking, capacity: 3 }, freePlace({ cs: 'waitlist', offerHours: 5 }), undefined, { who: BOSS }),
  c('offer place: no place is free', {}, { ...asking, capacity: 2 }, freePlace(), undefined, { who: BOSS }),
  c('offer place: nobody waits', {}, { ...asking, capacity: 5 }, {}, undefined, { who: BOSS }),
  c('offer place: a member is not asked', {}, { ...asking, capacity: 3 }, freePlace()),
  c('offer place: replies off', {}, { capacity: 3 }, freePlace(), undefined, { who: BOSS }),
  // payments
  c('payments: to make, not frozen', {}, {}, {}, payments({ status: 'suggested' })),
  c('payments: to make, frozen', { pay: 2 }, { frozen: true }, {}, payments({ status: 'suggested' }, { status: 'suggested', amount: 3 })),
  c('payments: to confirm, not frozen', { confirm_payment: 1 }, {}, {}, payments({ from: BOSS, to: ME, status: 'marked_paid' })),
  c('payments: to confirm two, frozen', { confirm_payment: 2 }, { frozen: true }, {}, payments({ from: BOSS, to: ME, status: 'marked_paid' }, { from: BOSS, to: ME, status: 'marked_paid', amount: 2 })),
  // payments that look like the same one are one thing to answer (review 143 item 4), in the badge as in the list
  c('payments: the same twice', { confirm_payment: 1 }, {}, {}, payments({ from: BOSS, to: ME, status: 'marked_paid' }, { from: BOSS, to: ME, status: 'marked_paid' })),
  c('payments: the same twice and another', { confirm_payment: 2 }, {}, {}, payments({ from: BOSS, to: ME, status: 'marked_paid' }, { from: BOSS, to: ME, status: 'marked_paid' }, { from: BOSS, to: ME, status: 'marked_paid', amount: 2 })),
  c('payments: the same twice, one already arrived', { confirm_payment: 1 }, {}, {}, payments({ from: BOSS, to: ME, status: 'confirmed' }, { from: BOSS, to: ME, status: 'marked_paid' })),
  c('payments: the same twice, one flagged', { confirm_payment: 1 }, {}, {}, payments({ from: BOSS, to: ME, status: 'marked_paid', disputed: true }, { from: BOSS, to: ME, status: 'marked_paid' })),
  c('payments: flagged as not arrived', {}, {}, {}, payments({ from: BOSS, to: ME, status: 'marked_paid', disputed: true })),
  c('payments: confirmed', {}, { frozen: true }, {}, payments({ from: BOSS, to: ME, status: 'confirmed' }, { status: 'confirmed' })),
  c('payments: mine, not arrived', { respond_payment: 1 }, {}, {}, payments({ status: 'marked_paid', disputed: true })),
  c('payments: mine, not arrived, on a finished frozen trip I said no to', { respond_payment: 1 }, { ...asking, start: -20, end: -16, frozen: true }, { [ME]: { cs: 'declined' } }, payments({ status: 'marked_paid', disputed: true })),
  c('payments: not going still pays and confirms', { confirm_payment: 1, pay: 1 }, { ...asking, frozen: true }, { [ME]: { cs: 'declined' } }, all(debt, payments({ status: 'suggested' }, { from: BOSS, to: ME, status: 'marked_paid' }))),
  c('payments: a finished trip', { confirm_payment: 1, pay: 1 }, { start: -20, end: -16, frozen: true }, {}, all(debt, payments({ status: 'suggested' }, { from: BOSS, to: ME, status: 'marked_paid' }))),
  // to-dos
  c('to-dos: mine and for everyone, overdue', { todos: 2 }, {}, {}, threeTodos),
  c('to-dos: ticked, done, undated, ahead, another person', {}, {}, {}, todos({ to: null, ticked: [ME] }, { done: true }, { due: 'none' }, { due: 2 }, { to: BOSS }, { to: null, anyone: true }, { due: 'before' })),
  c('to-dos: claimed from "anyone"', { todos: 1 }, {}, {}, todos({ to: ME, anyone: true })),
  c('to-dos: "before the trip" once under way', { todos: 2 }, { start: -1, end: 3 }, {}, todos({ due: 'before' }, { to: null, due: 'before' })),
  c('to-dos: due today at UTC+14', {}, { zone: 'Pacific/Kiritimati' }, {}, todos({ due: 0 }, { to: null, due: 0 })),
  c('to-dos: due yesterday at UTC+14', { todos: 1 }, { zone: 'Pacific/Kiritimati' }, {}, todos({ due: -1 })),
  c('to-dos: due today at UTC-12', {}, { zone: 'Etc/GMT+12' }, {}, todos({ due: 0 })),
  c('to-dos: due yesterday at UTC-12', { todos: 1 }, { zone: 'Etc/GMT+12' }, {}, todos({ due: -1 })),
  c('to-dos: not replied, all held', { reply: 1 }, asking, { [ME]: { cs: 'pending' } }, threeTodos),
  c('to-dos: waitlist, only mine', { todos: 1 }, { ...asking, capacity: 5 }, waitingList({ cs: 'waitlist' }), threeTodos),
  c('to-dos: not sure, only mine', { todos: 1 }, asking, { [ME]: { cs: 'interested' } }, threeTodos),
  c('to-dos: waiting for a date, only mine', { todos: 1 }, asking, { [ME]: { cs: 'conditional', type: 'date', date: 9 } }, threeTodos),
  c('to-dos: not sure but the trip is under way', { todos: 2 }, { ...asking, start: -1, end: 3 }, { [ME]: { cs: 'interested' } }, threeTodos),
  c('to-dos: not going', {}, asking, { [ME]: { cs: 'declined' } }, threeTodos),
  c('to-dos: a finished trip', {}, { start: -20, end: -16 }, {}, threeTodos),
  c('to-dos: tied to a question I answered, or a closed one', {}, {}, {}, async (id) => {
    await todo(id, { section: await question(id, { vote: ME }) })
    await todo(id, { to: null, section: await question(id, { status: 'completed' }) })
  }),
  c('to-dos: tied to a question still open', { todos: 1, questions: 1 }, {}, {}, async (id) => { await todo(id, { section: await question(id) }) }),
  // questions
  c('questions: two open, one past its date', { questions: 2 }, {}, {}, questions({}, { by: -2 })),
  c('questions: voted, picked, passed', {}, {}, {}, questions({ vote: ME }, { pick: ME }, { pass: 'no_preference' }, { meta: { decision_shape: 'personal' }, pass: 'none_for_me' })),
  c('questions: the wrong sort of answer does not count', { questions: 2 }, {}, {}, questions({ meta: { decision_shape: 'personal' }, vote: ME }, { pass: 'none_for_me' })),
  c('questions: decided, booked, cancelled, ideas', {}, {}, {}, questions({ status: 'completed' }, { options: ['available', 'booked'] }, { options: ['cancelled'] }, { meta: { ideas_bucket: true } })),
  c('questions: an own choice with a booking stays open', { questions: 1 }, {}, {}, questions({ options: ['available', 'booked'], meta: { decision_shape: 'personal' } })),
  c('questions: held until I reply', { reply: 1 }, asking, { [ME]: { cs: 'pending' } }, questions({})),
  c('questions: the waitlist is still asked', { questions: 1 }, { ...asking, capacity: 5 }, waitingList({ cs: 'waitlist' }), questions({})),
  c('questions: not going', {}, asking, { [ME]: { cs: 'declined' } }, questions({})),
  c('questions: a finished trip', {}, { start: -20, end: -16 }, {}, questions({})),
  // receipts
  c('receipts: sent and open, one past its date', { receipts: 2 }, {}, {}, receipts({}, { by: -1 })),
  c('receipts: replied, closed, never sent, mine, not on it', {}, {}, {}, receipts({ replied: true }, { closed: true }, { sent: false }, { paidBy: ME, by: 3 }, { people: [BOSS, OTHER] })),
  c('receipts: claimed but not finished', { receipts: 1 }, {}, {}, receipts({ claim: 'own' })),
  c('receipts: no list, replies off', { receipts: 1 }, {}, {}, receipts({ people: null })),
  c('receipts: no list, others are going and I am not sure', {}, asking, { [ME]: { cs: 'interested' } }, receipts({ people: null })),
  c('receipts: ...but I claimed something', { receipts: 1 }, asking, { [ME]: { cs: 'interested' } }, receipts({ people: null, claim: 'own' })),
  c('receipts: ...a share of a table item does not put me on it', {}, asking, { [ME]: { cs: 'interested' } }, receipts({ people: null, claim: 'table' })),
  c('receipts: balances frozen', {}, { frozen: true }, {}, receipts({})),
  c('receipts: not going but on the list', { receipts: 1 }, asking, { [ME]: { cs: 'declined' } }, receipts({})),
  c('receipts: a finished trip', { receipts: 1 }, { start: -20, end: -16 }, {}, receipts({})),
  // archived and hidden
  c('archived: only the payment to confirm', { confirm_payment: 1 }, { ...asking, archived: true, frozen: true, capacity: 5 }, { [ME]: { cs: 'waitlist', offerHours: 20 } },
    all(payments({ status: 'suggested' }, { from: BOSS, to: ME, status: 'marked_paid' }), todos({}), questions({}), receipts({}))),
  c('archived: an organiser is not asked to offer', {}, { ...asking, capacity: 3, archived: true }, freePlace(), undefined, { who: BOSS }),
  c('everything at once, in order', { confirm_payment: 1, pay: 1, questions: 1, todos: 2 }, { frozen: true }, {},
    all(debt, payments({ status: 'suggested' }, { from: BOSS, to: ME, status: 'marked_paid' }), questions({}), todos({}, { to: null }))),
  c('hidden from my list (D5)', {}, { start: -20, end: -16, hidden: true, frozen: true }, {}, payments({ status: 'suggested' }), { engine: { pay: 1 } }),
]

/** Inside a describe: the world is built by the suite's own first hook. */
async function seedPeople() {
  for (const [id, name] of PEOPLE) {
    await sql(`insert into auth.users(id, email) values ($1, $2) on conflict (id) do nothing`, [id, `needs-${id.slice(-3)}@example.test`])
    await sql(`update public.users set full_name = $2, first_name = split_part($2, ' ', 1) where id = $1`, [id, name])
  }
}

describe('needs you: the dashboard and the trip agree', () => {
  const made: Array<Case & { id: string }> = []
  let seen: Map<string, Map<string, TripWithCount>>
  beforeAll(async () => {
    await seedPeople()
    for (const one_ of CASES) made.push({ ...one_, id: await one_.make() })
    seen = new Map([[ME, await dashboard(ME)], [BOSS, await dashboard(BOSS)]])
  }, 240_000)
  afterAll(cleanup)

  it('has at least 40 trips', () => expect(made.length).toBeGreaterThanOrEqual(40))

  it.each(CASES.map((x, i) => [x.name, i] as const))('%s', async (_name, i) => {
    const x = made[i]
    const who = x.who ?? ME
    const row = seen.get(who)!.get(x.id)!
    expect(row.attention_items, 'the dashboard').toEqual(items(x.want))
    expect(row.attention_count, 'attention is the sum').toBe(Object.values(x.want).reduce((n, v) => n + (v ?? 0), 0))
    const { shown, snapshot } = await engine(who, x.id)
    expect(byTheRule(shown, snapshot), 'the to-do engine').toEqual(x.engine ?? x.want)
  })
})

describe('needs you: look-alike payments, over generated trips', () => {
  beforeAll(seedPeople)
  it('the badge counts what the to-do list shows', async () => {
    let state = 1234
    const roll = (n: number) => { state = (state * 48271) % 2147483647; return state % n }
    const made: string[] = []
    for (let k = 0; k < 40; k++) {
      made.push(await trip({}, { [OTHER]: { cs: 'confirmed' } }, async (id) => {
        for (let r = 0; r < 3 + roll(6); r++) {
          const status = ['marked_paid', 'marked_paid', 'marked_paid', 'confirmed', 'suggested'][roll(5)]!
          await sql(`insert into settlements(trip_id, from_user_id, to_user_id, amount, currency, status, settled_at, created_by, receipt_disputed_at, created_at)
                     values ($1, $2, $3, $4, 'GBP', $5, now(), $2, case when $6 then now() end, timestamptz '2026-01-01' + make_interval(hours => $7))`,
            [id, roll(4) === 0 ? OTHER : BOSS, ME, roll(5) === 0 ? 7.5 : 7, status, status === 'marked_paid' && roll(6) === 0, roll(6) * 12])
        }
      }))
    }
    const seen = await dashboard(ME)
    let grouped = 0
    for (const id of made) {
      const { shown, snapshot } = await engine(ME, id)
      const rows = shown.filter((t) => t.kind === 'confirm_payment')
      if (rows.some((t) => t.actionLabel === LOOK_ALIKE_LABEL)) grouped++
      expect(seen.get(id)!.attention_items.find((a) => a.kind === 'confirm_payment')?.n ?? 0, id).toBe(rows.length)
      expect(snapshot.settlements.length).toBeGreaterThan(0)
    }
    expect(grouped).toBeGreaterThan(10)
  }, 240_000)
})

describe('needs you: things the badge leaves to the trip', () => {
  it('D1, D3, D4: the engine has a to-do, the badge does not count it', async () => {
    // D1: finished, frozen, I owe by the ledger but no payment row
    const d1 = await trip({ start: -20, end: -16 }, {}, async (id) => {
      const e = uuid()
      await sql(`insert into expenses(id, trip_id, paid_by, amount, currency, description) values ($1, $2, $3, 20, 'GBP', 'Taxi')`, [e, id, BOSS])
      for (const u of [ME, BOSS]) await sql(`insert into expense_splits(expense_id, user_id, amount, split_type) values ($1, $2, 10, 'equal')`, [e, u])
    })
    await sql(`update trips set settlement_snapshot = '{"transactions":[]}'::jsonb where id = $1`, [d1])
    // D3: my own receipt past its answer-by with nobody's reply. D4: an unsent receipt with an old claim link
    const d3 = await trip({}, {}, async (id) => {
      await receipt(id, { paidBy: ME, by: -3 })
      const old = await receipt(id, { sent: false })
      await sql(`insert into expense_allocation_links(expense_id, trip_id, code, created_by) values ($1, $2, 'NEEDS001', $3)`, [old, id, BOSS])
    })
    const seen = await dashboard(ME)
    expect(seen.get(d1)!.attention_items).toEqual([])
    expect(seen.get(d3)!.attention_items).toEqual([])
    expect((await engine(ME, d1)).shown.map((t) => t.kind)).toContain('pay')
    expect((await engine(ME, d3)).shown.filter((t) => t.kind === 'claim').length).toBe(2)
  })
})

describe('needs you: other people at the same time', () => {
  const read = async (id: string, who = ME) => (await dashboard(who)).get(id)!.attention_items

  it('an offer that ends, a payment confirmed and a trip frozen change the next answer', async () => {
    const offered = await trip({ replies: true, capacity: 5 }, waitingList({ cs: 'waitlist', offerHours: 20 }))
    const paid = await trip({}, {}, payments({ from: BOSS, to: ME, status: 'marked_paid' }, { status: 'suggested' }))
    expect(await read(offered)).toEqual(items({ offer: 1 }))
    expect(await read(paid)).toEqual(items({ confirm_payment: 1 }))
    await sql(`update trip_participants set waitlist_offer_expires_at = now() - interval '1 second' where trip_id = $1 and user_id = $2`, [offered, ME])
    // the payee confirms: under their claims, as the settlement guard wants
    await sb.db.exec('BEGIN')
    await sb.db.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: ME, role: 'authenticated' })])
    await sb.db.query(`update settlements set status = 'confirmed' where trip_id = $1 and status = 'marked_paid'`, [paid])
    await sb.db.exec('COMMIT')
    expect(await read(offered)).toEqual([])
    expect(await read(paid)).toEqual([])
    await sql(`update trips set settlement_snapshot = '{"transactions":[]}'::jsonb where id = $1`, [paid])
    expect(await read(paid)).toEqual(items({ pay: 1 }))
  })

  it('the app before the database has it: no attention_items, the number as before', async () => {
    const id = await trip({}, {}, payments({ from: BOSS, to: ME, status: 'marked_paid' }))
    const file = (f: string) => fs.readFileSync(path.join(process.cwd(), 'supabase', f), 'utf8')
    // the later definitions of my_dashboard come off first, newest first: the older rollback refuses while one is in place
    const LATER = ['20261230130100_dashboard_live_answers', '20261230130200_dashboard_creator_column']
    for (const name of [...LATER].reverse()) await sb.db.exec(file(`rehearsal/${name}_rollback.sql`))
    await sb.db.exec(file('rehearsal/20261224090000_needs_you_rollback.sql'))
    await sb.db.exec('RESET ROLE; SET search_path = public, extensions')
    try {
      const row = (await dashboard(ME)).get(id)!
      expect('attention_items' in row).toBe(false)
      expect(row.attention_count).toBe(0) // the old rule: confirm only on a frozen trip
    } finally {
      for (const name of ['20261224090000_needs_you', ...LATER]) await sb.db.exec(`BEGIN;\n${file(`migrations/${name}.sql`)}\n;COMMIT;`)
      await sb.db.exec('RESET ROLE; SET search_path = public, extensions')
    }
    expect((await one<{ n: number }>(`select count(*)::int as n from pg_proc where proname = 'my_dashboard'`)).n).toBe(1)
    expect((await dashboard(ME)).get(id)!.attention_items).toEqual(items({ confirm_payment: 1 }))
  })
})

// Held payments (review 143 item 2; 147 HP 1): the cases the app and the Deno tests read, here through the badge and the to-do rule together.
describe('needs you: somebody who owes only because of money not yet confirmed is not asked to pay', () => {
  const who: Record<string, string> = { sam: ME, olivia: BOSS }
  it.each(held.cases)('$name', async (c) => {
    const id = await trip({ start: -20, end: -16, frozen: true }, {}, async (tripId) => {
      for (const e of c.expenses) {
        const eid = uuid()
        await sql(`insert into expenses(id, trip_id, paid_by, amount, currency, description) values ($1, $2, $3, $4, 'GBP', 'Dinner')`, [eid, tripId, who[e.paid_by], e.amount])
        for (const sp of e.splits) await sql(`insert into expense_splits(expense_id, user_id, amount, split_type) values ($1, $2, $3, 'equal')`, [eid, who[sp.user_id], sp.amount])
      }
      for (const r of c.settlements) {
        await sql(`insert into settlements(trip_id, from_user_id, to_user_id, amount, currency, status, settled_at, created_by, receipt_disputed_at, created_at)
                   values ($1, $2, $3, $4, 'GBP', $5, now(), $2, $6, '2026-08-02T10:00:00Z')`, [tripId, who[r.from_user_id], who[r.to_user_id], r.amount, r.status, r.receipt_disputed_at])
      }
    })
    const payer = who[c.payer]!
    const asked = !(c.held as string[]).includes(c.payer)
    const badge = (await dashboard(payer)).get(id)!.attention_items ?? []
    const list = (await engine(payer, id)).shown.filter((t) => t.kind === 'pay')
    expect([badge.filter((i) => i.kind === 'pay').length > 0, list.length > 0]).toEqual([asked, asked])
  })
})
