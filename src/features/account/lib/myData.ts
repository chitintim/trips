/**
 * "Download my data": everything the signed-in person can already see about THEMSELVES, built in the browser. Row level security is the guard; every query
 * here ALSO filters to the person, and only the fields named below are copied out, so nobody else's email, payment details or private chat can end up in the file.
 * Money uses the same ledger as the screens (computeBalances / expenseLedgerLines), so the totals match the app to the penny.
 */
import { supabase } from '../../../lib/supabase'
import { callRpc } from '../../../lib/callRpc'
import { fetchAll, type PageResult } from '../../../lib/queries/fetchAll'
import { fetchMyProfile } from '../../../lib/queries/myProfile'
import { fromMinorUnits } from '../../../lib/money'
import { positions } from '../../../lib/money/position'
import { payGate } from '../../../lib/money/payGate'
import { csvEscape } from '../../expenses/lib/csvExport'
import { computeBalances, expenseLedgerLines, settleFrozenDrift, withMoneyParticipants } from '../../expenses/lib/balances'
import type { ExpenseWithDetails } from '../../../lib/queries/useExpenses'
import { fetchSettlementCarryovers, type Settlement, type SettlementCarryover } from '../../../lib/queries/useSettlements'

export const RECEIPT_LINK_SECONDS = 7 * 24 * 60 * 60

/* The export reads tables and columns the generated types do not all know, so rows are typed loosely and every field that leaves is picked by name. */
/* eslint-disable @typescript-eslint/no-explicit-any */
/** The two database functions the download calls, on their own so the contract tests run the very calls. */
export const readPastTrips = () => callRpc<Row[]>('my_past_trips', {})
export const readMyCalendarLinks = () => callRpc<Row[]>('calendar_links_list', {})

type Row = Record<string, any>
type Query = any

export interface MyExpense {
  date: string | null
  description: string
  category: string | null
  amount: number
  currency: string
  you_paid: boolean
  /** Your share in the trip's currency; null when the expense has no exchange rate yet. */
  your_share: number | null
}

export interface MyPayment {
  direction: 'you paid' | 'paid to you'
  other_person: string
  amount: number
  currency: string | null
  status: string
  date: string | null
  method: string | null
  note: string | null
}

export interface MyTrip {
  name: string
  location: string | null
  start_date: string | null
  end_date: string | null
  currency: string
  your_role: string
  your_reply: string | null
  your_reply_note: string | null
  reminders_off_for_this_trip: boolean
  /** A "coming if…" reply: what kind, and the date if it has one. */
  your_reply_condition: { type: string; date: string | null } | null
  still_on_the_trip: boolean
  /** When an organiser last put your reply in for you; left out when it is your own, or the server does not say. */
  reply_put_in_by_an_organiser_on?: string
  /** Null when you are no longer on the trip (its money is no longer visible to you). */
  /** `balance` is the figure the screens show: payments still waiting to be confirmed are counted. */
  your_money: { you_paid: number; your_share: number; balance: number; balance_means: string; balance_received_payments_only: number } | null
  expenses: MyExpense[]
  payments: MyPayment[]
}

export interface MyData {
  about: { made_at: string; what_this_is: string }
  profile: Row
  trips: MyTrip[]
  votes_and_answers: Row[]
  to_dos: Row[]
  travel_and_plans: Row[]
  notes_and_comments: Row[]
  assistant_chat: Row[]
  /** Text you gave the assistant to turn into plans, and the change cards it made for you. */
  assistant_drafts: Row[]
  assistant_cards: Row[]
  reminders_sent_to_you: Row[]
  /** That you have a calendar link and when it was last read. The link itself is a secret the app does not keep, so it is never in the file. */
  calendar_links: { for: string; made_at: string | null; last_read_at: string | null }[]
  your_receipt_files: { file: string; link: string | null; link_expires_after_days: number }[]
  your_picture_files: { file: string; link: string }[]
  /** Files you attached to bookings. */
  your_booking_files: { file: string; link: string | null; link_expires_after_days: number }[]
  /** Essentials and group updates you wrote; left out while the server has no such thing. */
  essentials_you_wrote?: Row[]
  group_updates_you_wrote?: Row[]
}

const pick = (row: Row, keys: string[]): Row => Object.fromEntries(keys.map((k) => [k, row[k] ?? null]))

/** Every row of one query, page by page. `build` must order by something unique. */
function all(build: () => Query): Promise<Row[]> {
  return fetchAll<Row>((from, to) => build().range(from, to) as PromiseLike<PageResult<Row>>)
}

/** Rows of a table that may not exist yet on this server: then nothing, never an error. */
async function allIfThere(build: () => Query): Promise<Row[] | null> {
  try {
    return await all(build)
  } catch (e) {
    const code = (e as { code?: string } | null)?.code
    if (code === 'PGRST205' || code === '42P01') return null
    throw e
  }
}

const RECEIPT_PAGE = 1000
const table = (name: string): Query => (supabase as any).from(name)

async function tripMoney(tripId: string, me: string, base: string, names: (ids: string[]) => Promise<Map<string, string>>) {
  const [expenseRows, settlements, carryovers, participants, tripRows] = await Promise.all([
    all(() => table('expenses').select('*, splits:expense_splits(*), line_items:expense_line_items(*), claims:expense_item_claims(*)').eq('trip_id', tripId).order('created_at').order('id')), // copy-ok: table names
    all(() => table('settlements').select('*').eq('trip_id', tripId).order('created_at').order('id')),
    // both directions, as the screens read them: a line carried out of this trip counts here the other way round
    fetchSettlementCarryovers(tripId),
    all(() => table('trip_participants').select('user_id').eq('trip_id', tripId).order('user_id')),
    all(() => table('trips').select('id, settlement_snapshot').eq('id', tripId).order('id')),
  ])
  const expenses = expenseRows.map((e) => ({ ...e, splits: e.splits ?? [], line_items: e.line_items ?? [], claims: e.claims ?? [], allocation_link: null })) as unknown as ExpenseWithDetails[]
  const settled = settlements as unknown as Settlement[]
  const carried: SettlementCarryover[] = carryovers
  const ids = withMoneyParticipants(participants.map((p) => p.user_id as string), expenses, settled, base, carried)
  const computed = computeBalances(expenses, settled, ids, base, carried)
  const balances = tripRows[0]?.settlement_snapshot != null ? settleFrozenDrift(computed.balances, expenses, settled, base) : computed.balances
  const mine = balances.find((b) => b.userId === me)
  const position = positions({ expenses, settlements: settled, participantIds: ids, baseCurrency: base, carryovers: carried, frozen: tripRows[0]?.settlement_snapshot != null }).get(me) ?? 0
  // somebody who owes only because of money not yet confirmed is not told they owe; on hold is said as that
  const gate = payGate({ expenses, settlements: settled, participantIds: ids, baseCurrency: base, carryovers: carried, frozen: tripRows[0]?.settlement_snapshot != null }, me)
  const major = (minor: number) => fromMinorUnits(minor, base)

  const myExpenses: MyExpense[] = []
  for (const e of expenses) {
    const lines = expenseLedgerLines(e, base)
    const share = lines?.owed.get(me)
    const involved = lines ? share !== undefined : e.splits.some((s) => s.user_id === me) || e.claims.some((c) => c.user_id === me)
    if (e.paid_by !== me && !involved) continue
    myExpenses.push({
      date: e.payment_date ?? null,
      description: e.description,
      category: e.category ?? null,
      amount: Number(e.amount),
      currency: e.currency,
      you_paid: e.paid_by === me,
      your_share: lines ? major(share ?? 0) : null,
    })
  }

  const mineSettled = settlements.filter((s) => s.from_user_id === me || s.to_user_id === me)
  const who = await names(mineSettled.map((s) => (s.from_user_id === me ? s.to_user_id : s.from_user_id) as string))
  const payments: MyPayment[] = mineSettled.map((s) => ({
    direction: s.from_user_id === me ? 'you paid' : 'paid to you',
    other_person: who.get(s.from_user_id === me ? s.to_user_id : s.from_user_id) ?? 'Someone',
    amount: Number(s.amount),
    currency: s.currency ?? base,
    status: s.status,
    date: s.settled_at ?? null,
    method: s.payment_method ?? null,
    note: s.notes ?? null,
  }))

  return {
    money: {
      you_paid: major(mine?.totalPaidMinor ?? 0),
      your_share: major(mine?.totalOwedMinor ?? 0),
      balance: major(position),
      balance_means: gate.kind === 'held' ? 'a payment to you is not confirmed yet' : position > 0 ? 'you are owed this' : position < 0 ? (gate.kind === 'onHold' ? 'you owe this, on hold while payments that look the same are checked' : 'you owe this') : 'settled',
      balance_received_payments_only: major(mine?.netBalanceMinor ?? 0),
    },
    expenses: myExpenses,
    payments,
  }
}

export async function collectMyData(userId: string, now: Date = new Date()): Promise<MyData> {
  const me = userId
  const known = new Map<string, string>()
  const names = async (ids: string[]) => {
    const missing = [...new Set(ids)].filter((id) => !known.has(id))
    if (missing.length) {
      // names only: never another person's email or payment details
      for (const u of await all(() => table('users').select('id, full_name, first_name').in('id', missing).order('id'))) known.set(u.id, u.full_name || u.first_name || 'Someone')
    }
    return known
  }

  const [own, memberships] = await Promise.all([
    fetchMyProfile(me),
    all(() =>
      table('trip_participants')
        .select('*, trips(id, name, location, start_date, end_date, base_currency)')
        .eq('user_id', me)
        .order('trip_id')
    ),
  ])

  // row security hides a trip I am no longer on, so its name and dates come from a function that gives exactly those
  const past = await readPastTrips()
  const pastTrips = new Map((past.data ?? []).map((t) => [t.trip_id as string, t]))
  const tripOf = (m: Row): Row => m.trips ?? pastTrips.get(m.trip_id) ?? {}

  const trips: MyTrip[] = []
  // one trip at a time: gentle on the database, and a person has few trips
  for (const m of memberships) {
    const t = tripOf(m)
    const base = t.base_currency || 'GBP'
    const active = m.active !== false
    const money = active ? await tripMoney(m.trip_id, me, base, names) : null
    trips.push({
      name: t.name ?? (active ? 'Trip' : 'A trip you left'),
      location: t.location ?? null,
      start_date: t.start_date ?? null,
      end_date: t.end_date ?? null,
      currency: base,
      your_role: m.role,
      your_reply: m.confirmation_status ?? null,
      your_reply_note: m.confirmation_note ?? null,
      reminders_off_for_this_trip: !!m.reminders_muted,
      your_reply_condition: m.conditional_type && m.conditional_type !== 'none' ? { type: m.conditional_type, date: m.conditional_date ?? null } : null,
      still_on_the_trip: active,
      ...(m.reply_set_at ? { reply_put_in_by_an_organiser_on: m.reply_set_at as string } : {}),
      your_money: money?.money ?? null,
      expenses: money?.expenses ?? [],
      payments: money?.payments ?? [],
    })
  }

  const [votes, selections, passes, completions, actions, checklists, plans, notes, comments, chat, reminders, drafts, cards] = await Promise.all([
    all(() => table('option_votes').select('rank, created_at, options(title, planning_sections(title))').eq('user_id', me).order('id')),
    all(() => table('selections').select('selected_at, options(title, planning_sections(title))').eq('user_id', me).order('id')),
    all(() => table('question_passes').select('kind, created_at, section_id').eq('user_id', me).order('section_id')),
    all(() => table('trip_action_completions').select('completed_at, action_id').eq('user_id', me).order('action_id')),
    all(() => table('trip_actions').select('id, title, notes, due_date, completed_at, assigned_to, created_by').or(`assigned_to.eq.${me},created_by.eq.${me}`).order('id')),
    all(() => table('trip_checklists').select('id, title, done, done_at, assigned_to, created_by').or(`assigned_to.eq.${me},created_by.eq.${me}`).order('id')),
    all(() => table('trip_timeline_events').select('id, event_date, start_time, end_time, title, description, category, location').contains('participant_ids', [me]).order('event_date').order('id')),
    all(() => table('trip_notes').select('note_type, content, created_at').eq('user_id', me).order('id')),
    all(() => table('comments').select('content, created_at').eq('user_id', me).order('id')),
    all(() => table('trip_chat_messages').select('role, content, created_at').or(`thread_user_id.eq.${me},user_id.eq.${me}`).order('created_at').order('id')),
    all(() => table('notifications').select('kind, title, sent_at, channel').eq('user_id', me).order('sent_at').order('id')),
    all(() => table('ai_proposals').select('source_text, status, created_at').eq('created_by', me).order('id')),
    // not the card's contents: those can name other people
    all(() => table('chat_actions').select('kind, status, created_at').eq('user_id', me).order('id')),
  ])

  // structured payment details arrive with their own migration; before it there is nothing to read
  const handles = await table('payment_handles').select('handles').eq('user_id', me).maybeSingle()

  const calendarLinks = await readMyCalendarLinks()
  if (calendarLinks.error) throw calendarLinks.error
  const tripName = new Map(memberships.map((m) => [m.trip_id as string, (tripOf(m).name ?? 'a trip') as string]))

  // each list comes a page at a time
  const listOwn = async (folder: string) => {
    const found: string[] = []
    for (let offset = 0; ; offset += RECEIPT_PAGE) {
      const listed = await supabase.storage.from('receipts').list(folder, { limit: RECEIPT_PAGE, offset })
      if (listed.error) throw listed.error
      found.push(...(listed.data ?? []).filter((f) => f.id !== null).map((f) => `${folder}/${f.name}`))
      if ((listed.data ?? []).length < RECEIPT_PAGE) return found
    }
  }
  const receiptPaths = await listOwn(me)
  const bookingPaths = await listOwn(`${me}/bookings`)
  const paths = [...receiptPaths, ...bookingPaths]
  const signed = paths.length ? await supabase.storage.from('receipts').createSignedUrls(paths, RECEIPT_LINK_SECONDS) : { data: [], error: null }
  if (signed.error) throw signed.error
  const links = new Map((signed.data ?? []).map((s) => [s.path, s.signedUrl || null]))

  const files = (list: string[]) => list.map((p) => ({ file: p.slice(p.lastIndexOf('/') + 1), link: links.get(p) ?? null, link_expires_after_days: RECEIPT_LINK_SECONDS / 86400 }))

  const essentials = await allIfThere(() => table('trip_essentials').select('trip_id, kind, label, value, updated_at').eq('created_by', me).order('id'))
  const updates = await allIfThere(() => table('trip_updates').select('trip_id, kind, body, created_at').eq('author', me).order('id'))
  const ofTrip = (r: Row) => tripName.get(r.trip_id) ?? 'a trip'

  const pictures = await supabase.storage.from('avatars').list(me, { limit: 1000 })
  if (pictures.error) throw pictures.error
  const pictureFiles = (pictures.data ?? [])
    .filter((f) => f.id !== null)
    .map((f) => ({ file: f.name, link: supabase.storage.from('avatars').getPublicUrl(`${me}/${f.name}`).data.publicUrl }))

  const mine = (own.row ?? {}) as Row
  const answer = (kind: string, r: Row): Row => ({ kind, question: r.options?.planning_sections?.title ?? null, answer: r.options?.title ?? null, rank: r.rank ?? null, when: r.created_at ?? r.selected_at ?? null })
  return {
    about: {
      made_at: now.toISOString(),
      what_this_is: 'Everything this app holds about you that you can see yourself. Other people appear by name only, where a payment is between you and them.',
    },
    profile: {
      ...pick(mine, ['full_name', 'first_name', 'last_name', 'email', 'avatar_url', 'avatar_data', 'payment_details', 'time_zone', 'email_notifications_enabled', 'created_at']),
      // the second email switch, once the server has it
      ...(mine.personal_emails_enabled === undefined ? {} : { personal_emails_enabled: mine.personal_emails_enabled }),
      payment_handles: handles.data?.handles ?? null,
      // without this, an empty field would read as "nothing is held"
      ...(own.full ? {} : { not_included: 'Not in this file this time: your payment details text, time zone and email settings.' }),
    },
    trips,
    votes_and_answers: [...votes.map((v) => answer('vote', v)), ...selections.map((s) => answer('answer', s)), ...passes.map((p) => ({ kind: 'passed', question: null, answer: p.kind, rank: null, when: p.created_at }))],
    to_dos: [
      ...actions.map((a) => ({ ...pick(a, ['title', 'notes', 'due_date', 'completed_at']), for_you: a.assigned_to === me, added_by_you: a.created_by === me, you_ticked_it: completions.some((c) => c.action_id === a.id) })),
      ...checklists.map((c) => ({ ...pick(c, ['title', 'done', 'done_at']), for_you: c.assigned_to === me, added_by_you: c.created_by === me })),
      ...completions.filter((c) => !actions.some((a) => a.id === c.action_id)).map((c) => ({ title: null, you_ticked_it: true, completed_at: c.completed_at })),
    ],
    travel_and_plans: plans.map((p) => pick(p, ['event_date', 'start_time', 'end_time', 'title', 'description', 'category', 'location'])),
    notes_and_comments: [...notes.map((n) => ({ kind: n.note_type, text: n.content, when: n.created_at })), ...comments.map((c) => ({ kind: 'comment', text: c.content, when: c.created_at }))],
    assistant_chat: chat.map((c) => pick(c, ['role', 'content', 'created_at'])),
    assistant_drafts: drafts.map((d) => pick(d, ['source_text', 'status', 'created_at'])),
    assistant_cards: cards.map((c) => pick(c, ['kind', 'status', 'created_at'])),
    reminders_sent_to_you: reminders.map((n) => pick(n, ['kind', 'title', 'sent_at', 'channel'])),
    calendar_links: (calendarLinks.data ?? []).map((l) => ({
      for: l.trip_id ? (tripName.get(l.trip_id) ?? 'a trip') : 'all your trips',
      made_at: l.created_at ?? null,
      last_read_at: l.last_fetched_at ?? null,
    })),
    your_receipt_files: files(receiptPaths),
    your_booking_files: files(bookingPaths),
    ...(essentials ? { essentials_you_wrote: essentials.map((r) => ({ trip: ofTrip(r), ...pick(r, ['kind', 'label', 'value', 'updated_at']) })) } : {}),
    ...(updates ? { group_updates_you_wrote: updates.map((r) => ({ trip: ofTrip(r), ...pick(r, ['kind', 'body', 'created_at']) })) } : {}),
    your_picture_files: pictureFiles,
  }
}

/** One trip's expenses and payments as a spreadsheet. */
export function tripCsv(trip: MyTrip): string {
  const row = (values: Array<string | number | null>) => values.map(csvEscape).join(',')
  return [
    row(['Kind', 'Date', 'What', 'Category or method', 'Amount', 'Currency', 'You paid', 'Your share', 'Share currency', 'Status']),
    ...trip.expenses.map((e) => row(['Expense', e.date, e.description, e.category, e.amount, e.currency, e.you_paid ? 'yes' : 'no', e.your_share, trip.currency, ''])),
    ...trip.payments.map((p) => row(['Payment', p.date, `${p.direction === 'you paid' ? 'To' : 'From'} ${p.other_person}`, p.method, p.amount, p.currency, p.direction === 'you paid' ? 'yes' : 'no', '', '', p.status])),
  ].join('\n')
}

export function fileName(text: string): string {
  return text.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'trip'
}

export function downloadJson(name: string, data: unknown): void {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}
