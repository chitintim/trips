/**
 * A realistic-looking trip for design review screenshots (e2e/design): long names, dense lists, every reply state.
 * Everything is made up. All dates are fixed; the capture pins the browser clock to NOW so screens do not drift.
 * `makeDesignDb()` returns a fresh copy.
 */
import type { Db, Row } from '../../fixtures'

export const NOW = '2027-01-08T09:30:00.000Z'
/** Noon in Hakuba on day 2 of 8: the clock for `makeDesignDb({ stage: 'during' })`. */
export const NOW_DURING = '2027-01-25T03:00:00.000Z'

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

export const P = {
  olivia: uid(1),
  marcus: uid(2),
  priya: uid(3),
  alex: uid(4),
  siobhan: uid(5),
  jun: uid(6),
  barty: uid(7),
  elif: uid(8),
  tom: uid(9),
  hannah: uid(10),
  diego: uid(11),
  nora: uid(12),
  zed: uid(13),
} as const

export const D = {
  japow: uid(100),
  sail: uid(101),
  dolomites: uid(102),
  lisbon: uid(103),
  cornwall: uid(104),
  copenhagen: uid(105),
  /** Only there once `addOpenTrip` has put it there. */
  annecy: uid(106),
  qStay: uid(300),
  qTransfer: uid(301),
  qPass: uid(302),
  qDinner: uid(303),
  qDayTrip: uid(304),
  qGuide: uid(305),
  qIdeas: uid(306),
  expVilla: uid(400),
  expDinnerItem: uid(401),
  expPendingClaim: uid(402),
  expPlain: uid(403),
  settleConfirmed: uid(500),
  settlePending: uid(501),
  chatTurn: uid(950),
} as const

export const CLAIM_CODE_DESIGN = 'JAPOWDINE'

const NOW_MS = Date.parse(NOW)
/** An ISO instant `days` (may be fractional) from NOW. */
export const at = (days: number) => new Date(NOW_MS + days * 86_400_000).toISOString()
const dayOf = (days: number) => at(days).slice(0, 10)

const COLOURS = ['#0ea5e9', '#f97316', '#10b981', '#8b5cf6', '#ec4899', '#6b7280', '#ef4444', '#eab308']

function person(id: string, first: string, last: string, emoji: string | null, i: number, role = 'user'): Row {
  return {
    id,
    email: `${first.toLowerCase().normalize('NFD').replace(/[^a-z]/g, '')}@example.test`,
    full_name: `${first} ${last}`,
    first_name: first,
    last_name: last,
    avatar_url: null,
    avatar_data: emoji ? { emoji, accessory: null, bgColor: COLOURS[i % COLOURS.length] } : null,
    role,
    payment_details: null,
    email_notifications_enabled: true,
    time_zone: null,
    created_at: at(-500 + i),
    updated_at: at(-100),
  }
}

function member(trip_id: string, user_id: string, role: string, status: string, extra: Row = {}): Row {
  return {
    trip_id,
    user_id,
    role,
    active: true,
    confirmation_status: status,
    confirmed_at: status === 'confirmed' ? at(-40) : null,
    confirmation_note: null,
    conditional_date: null,
    conditional_type: null,
    conditional_user_ids: null,
    waitlist_offer_expires_at: null,
    waitlisted_at: status === 'waitlist' ? at(-20) : null,
    created_at: at(-60),
    updated_at: at(-10),
    ...extra,
  }
}

function trip(id: string, name: string, extra: Row): Row {
  return {
    id,
    name,
    location: '',
    created_by: P.olivia,
    base_currency: 'GBP',
    is_public: false,
    capacity_limit: null,
    confirmation_enabled: true,
    confirmation_deadline: null,
    confirmation_message: null,
    chase_settings: null,
    receipt_notices_enabled: true,
    accommodation_cost_currency: null,
    estimated_accommodation_cost: null,
    full_cost_link: null,
    settlement_snapshot: null,
    settlement_snapshot_at: null,
    settlement_snapshot_by: null,
    time_zone: 'Europe/London',
    created_at: at(-120),
    updated_at: at(-2),
    ...extra,
  }
}

const EIGHT = [P.olivia, P.marcus, P.priya, P.alex, P.siobhan, P.jun, P.barty, P.elif]
const RATE: Record<string, number> = { GBP: 1, JPY: 0.0052, EUR: 0.85 }

interface Spend {
  id: string
  paid: string
  desc: string
  amount: number
  cur?: string
  cat?: string
  ago: number
  who?: string[]
  extra?: Row
}

function spend(trip_id: string, s: Spend): [Row, Row[]] {
  const cur = s.cur ?? 'GBP'
  const who = s.who ?? EIGHT
  const unit = cur === 'JPY' ? 1 : 100
  const total = Math.round(s.amount * unit)
  const each = Math.floor(total / who.length)
  let left = total - each * who.length
  const base = Math.round(s.amount * RATE[cur] * 100) / 100
  const splits = who.map((user_id, i) => {
    const share = each + (left > 0 ? 1 : 0)
    left -= 1
    return {
      id: `${s.id.slice(0, -4)}${s.id.slice(-2)}${String(10 + i)}`,
      expense_id: s.id,
      user_id,
      amount: share / unit,
      base_currency_amount: Math.round((share / unit) * RATE[cur] * 100) / 100,
      split_type: 'equal',
      percentage: null,
      shares: null,
      created_at: at(-s.ago),
    }
  })
  return [
    {
      id: s.id,
      trip_id,
      paid_by: s.paid,
      description: s.desc,
      amount: s.amount,
      currency: cur,
      base_currency_amount: base,
      fx_rate: RATE[cur],
      fx_rate_date: dayOf(-s.ago),
      rate_source: cur === 'GBP' ? null : 'auto',
      category: s.cat ?? 'food',
      payment_date: dayOf(-s.ago),
      receipt_date: null,
      receipt_url: null,
      status: null,
      ai_parsed: false,
      option_id: null,
      booking_id: null,
      place_id: null,
      participant_ids: who,
      claim_deadline: null,
      claims_closed_at: null,
      claims_sent_at: null,
      vendor_name: null,
      location: null,
      created_at: at(-s.ago),
      updated_at: at(-s.ago),
      ...s.extra,
    },
    splits,
  ]
}

function line(n: number, expense_id: string, line_number: number, name: string, jp: string, quantity: number, unit_price: number): Row {
  return {
    id: uid(1000 + n),
    expense_id,
    line_number,
    name_original: jp,
    name_english: name,
    quantity,
    unit_price,
    subtotal: quantity * unit_price,
    total_amount: quantity * unit_price,
    tax_amount: 0,
    service_amount: 0,
    line_discount_amount: null,
    line_discount_percent: null,
    shared_by_all: false,
    notes: null,
    created_at: at(-3),
  }
}

export function makeDesignDb({ stage = 'before' }: { stage?: 'before' | 'during' } = {}): Db {
  const db = makeBeforeDb()
  if (stage === 'during') startTrip(db)
  return db
}

/**
 * Japow under way (in Asia/Tokyo): "First lifts at Happo-one" is now and "Onsen" next (both already on the plan), every question is settled, one to-do is
 * left, and the summit hut lunch is a receipt that was sent round and that not everybody has claimed.
 */
function startTrip(db: Db) {
  const japow = db.trips.find((t) => t.id === D.japow)!
  Object.assign(japow, { status: 'trip_ongoing', confirmation_deadline: '2027-01-10T23:59:00.000Z' })
  for (const s of db.planning_sections) if (s.trip_id === D.japow) s.status = 'completed'
  db.trip_actions = [
    {
      ...db.trip_actions[0],
      id: uid(1399),
      title: 'Hand your lift pass photo to the gondola desk',
      notes: null,
      assigned_to: null,
      who_mode: 'everyone',
      due_date: '2027-01-26',
      completed_at: null,
      completed_by: null,
      created_at: '2027-01-24T10:00:00.000Z',
    },
  ]
  db.trip_action_completions = []
  db.trip_checklists = []
  const lunch = db.expenses.find((e) => e.id === D.expPendingClaim)!
  Object.assign(lunch, { payment_date: '2027-01-24', created_at: '2027-01-24T05:00:00.000Z', updated_at: '2027-01-24T05:00:00.000Z', claims_sent_at: '2027-01-24T05:30:00.000Z', claim_deadline: '2027-01-28T14:59:00.000Z' })
}

function makeBeforeDb(): Db {
  const users = [
    { ...person(P.olivia, 'Olivia', 'Harrington', '⛷️', 0, 'admin'), payment_details: { rails: [{ label: 'Revolut', value: '@olivia-harrington' }, { label: 'Bank transfer', value: 'Sort 00-00-00 · Acc 00000000 (example)' }] } },
    person(P.marcus, 'Marcus', 'Oyelaran', '🏂', 1),
    person(P.priya, 'Priya', 'Raman', '😎', 2),
    person(P.alex, 'Alexander', 'Featherstonehaugh-Cholmondeley', '🤩', 3),
    person(P.siobhan, 'Siobhán', 'O’Sullivan ❄️', '🥳', 4),
    person(P.jun, 'Jun', 'Tanaka', null, 5),
    person(P.barty, 'Bartholomew', 'Mensah-Addo', '🌟', 6),
    person(P.elif, 'Elif', 'Yıldız', '🤗', 7),
    person(P.tom, 'Tom', 'Reyes', '🎿', 8),
    person(P.hannah, 'Hannah', 'Lindqvist', '😄', 9),
    person(P.diego, 'Diego', 'Fernández', '⭐', 10),
    person(P.nora, 'Nora', 'Whitcombe', '😊', 11),
    person(P.zed, 'Zed', 'Newcomer', null, 12),
  ]

  const trips = [
    trip(D.japow, 'Japow 2027', {
      location: 'Hakuba, Nagano, Japan',
      status: 'booking_details',
      start_date: '2027-01-24',
      end_date: '2027-01-31',
      time_zone: 'Asia/Tokyo',
      capacity_limit: 8,
      confirmation_deadline: at(5),
      confirmation_message: 'Villa sleeps eight. Flights are your own; we share transfers, lift passes and most dinners.',
      estimated_accommodation_cost: 620,
      accommodation_cost_currency: 'GBP',
    }),
    trip(D.sail, 'Croatia Sailing 2027', {
      location: 'Split',
      status: 'gathering_interest',
      start_date: '2027-06-12',
      end_date: '2027-06-19',
    }),
    trip(D.dolomites, 'Dolomites 2026', {
      location: 'Selva di Val Gardena',
      status: 'trip_completed',
      start_date: '2026-03-07',
      end_date: '2026-03-14',
      settlement_snapshot: { transactions: [], balances: [], created_at: at(-290) },
      settlement_snapshot_at: at(-290),
      settlement_snapshot_by: P.olivia,
    }),
    trip(D.lisbon, 'Lisbon Long Weekend (the one with all the custard tarts)', {
      location: 'Lisbon',
      status: 'trip_completed',
      start_date: '2024-05-03',
      end_date: '2024-05-06',
      confirmation_enabled: false,
    }),
    // Two more for Priya, so Your trips shows six different date tiles. No money, no plan: the totals elsewhere stay as they are.
    trip(D.cornwall, 'Cornwall Surf Week 2027', {
      location: 'Newquay',
      status: 'gathering_interest',
      created_by: P.marcus,
      start_date: '2027-09-04',
      end_date: '2027-09-11',
    }),
    trip(D.copenhagen, 'Copenhagen Design Weekend 2025', {
      location: 'Copenhagen',
      status: 'trip_completed',
      created_by: P.marcus,
      start_date: '2025-10-10',
      end_date: '2025-10-13',
      confirmation_enabled: false,
    }),
  ]

  const J = D.japow
  const trip_participants = [
    member(J, P.olivia, 'organizer', 'confirmed'),
    member(J, P.marcus, 'organizer', 'confirmed'),
    member(J, P.priya, 'participant', 'confirmed'),
    member(J, P.alex, 'participant', 'confirmed'),
    member(J, P.siobhan, 'participant', 'confirmed'),
    member(J, P.jun, 'participant', 'confirmed'),
    member(J, P.barty, 'participant', 'confirmed'),
    member(J, P.elif, 'participant', 'confirmed'),
    // No offer here: with all eight places taken the database would offer none. The offer screens free a place and set one (states.ts, `offered`).
    member(J, P.tom, 'participant', 'waitlist', { waitlisted_at: at(-22) }),
    member(J, P.hannah, 'participant', 'waitlist', { waitlisted_at: at(-9) }),
    // Not sure, and waiting on somebody: "Who's waiting on whom" has a line to show.
    member(J, P.diego, 'participant', 'conditional', { conditional_type: 'users', conditional_user_ids: [P.hannah], confirmation_note: 'Waiting to hear about leave from work, should know next week.' }),
    member(J, P.nora, 'participant', 'pending'),
    member(D.sail, P.olivia, 'organizer', 'confirmed'),
    member(D.sail, P.priya, 'participant', 'pending'),
    ...[P.olivia, P.marcus, P.priya, P.alex].map((u, i) => member(D.dolomites, u, i === 0 ? 'organizer' : 'participant', 'confirmed')),
    ...[P.olivia, P.priya].map((u, i) => member(D.lisbon, u, i === 0 ? 'organizer' : 'participant', 'confirmed')),
    ...[P.marcus, P.priya, P.jun].map((u, i) => member(D.cornwall, u, i === 0 ? 'organizer' : 'participant', 'confirmed')),
    ...[P.marcus, P.priya, P.elif].map((u, i) => member(D.copenhagen, u, i === 0 ? 'organizer' : 'participant', 'confirmed')),
  ]

  // ---------------------------------------------------------------- money
  const list: Spend[] = [
    { id: D.expVilla, paid: P.olivia, desc: 'Villa Shirakaba, 7 nights (deposit and balance)', amount: 4960, cat: 'accommodation', ago: 34 },
    { id: uid(410), paid: P.marcus, desc: 'Narita to Hakuba private coach', amount: 148000, cur: 'JPY', cat: 'transport', ago: 30 },
    { id: uid(411), paid: P.olivia, desc: 'Early-bird lift passes (6 days)', amount: 1776, cat: 'activities', ago: 27 },
    { id: uid(412), paid: P.alex, desc: 'Avalanche safety course deposit', amount: 320, cat: 'activities', ago: 24 },
    { id: uid(413), paid: P.marcus, desc: 'Ski and boot hire reservation', amount: 96000, cur: 'JPY', cat: 'equipment', ago: 21 },
    { id: uid(414), paid: P.priya, desc: 'Pre-trip pub planning night', amount: 86.4, ago: 19, who: [P.olivia, P.marcus, P.priya, P.siobhan, P.barty] },
    { id: uid(415), paid: P.olivia, desc: 'Group travel insurance top-up', amount: 212.8, cat: 'other', ago: 17 },
    { id: uid(416), paid: P.siobhan, desc: 'Matching beanies (yes, really)', amount: 74, cat: 'equipment', ago: 15 },
    { id: uid(417), paid: P.marcus, desc: 'Onsen town day pass vouchers', amount: 18400, cur: 'JPY', cat: 'activities', ago: 14 },
    { id: uid(418), paid: P.barty, desc: 'Welcome hamper order', amount: 12800, cur: 'JPY', ago: 12 },
    { id: uid(419), paid: P.olivia, desc: 'Izakaya table deposit for Saturday', amount: 24000, cur: 'JPY', ago: 10 },
    { id: uid(420), paid: P.jun, desc: 'Pocket Wi-Fi rental x3', amount: 15900, cur: 'JPY', cat: 'other', ago: 9 },
    { id: uid(421), paid: P.marcus, desc: 'Snow chains for the hire van', amount: 9800, cur: 'JPY', cat: 'transport', ago: 8 },
    { id: uid(422), paid: P.elif, desc: 'Transit cards float', amount: 16000, cur: 'JPY', cat: 'transport', ago: 7.5 },
    { id: uid(423), paid: P.alex, desc: 'Airport lounge (long layover)', amount: 132, cat: 'other', ago: 7, who: [P.alex, P.priya, P.elif] },
    { id: uid(424), paid: P.olivia, desc: 'Van parking permit', amount: 7000, cur: 'JPY', cat: 'transport', ago: 6.5 },
    { id: uid(425), paid: P.priya, desc: 'Board games for the villa', amount: 38.5, cat: 'other', ago: 6 },
    { id: uid(426), paid: P.marcus, desc: 'Backcountry guide deposit', amount: 30000, cur: 'JPY', cat: 'activities', ago: 5.5, who: [P.marcus, P.olivia, P.alex, P.jun] },
    { id: uid(427), paid: P.siobhan, desc: 'First-aid kit and hand warmers', amount: 46.2, cat: 'equipment', ago: 5 },
    { id: uid(428), paid: P.olivia, desc: 'Sake tasting tickets', amount: 22000, cur: 'JPY', cat: 'activities', ago: 4.5 },
    { id: uid(429), paid: P.barty, desc: 'Printed piste maps', amount: 12, cat: 'other', ago: 4 },
    { id: uid(430), paid: P.olivia, desc: 'Grocery pre-order, first two breakfasts', amount: 31450, cur: 'JPY', ago: 3.6 },
    { id: uid(431), paid: P.jun, desc: 'Night bus seat reservation', amount: 5600, cur: 'JPY', cat: 'transport', ago: 3, who: [P.jun, P.elif] },
    { id: uid(432), paid: P.marcus, desc: 'Airport coffee float', amount: 24.6, ago: 2.6, who: [P.marcus, P.priya] },
    { id: uid(433), paid: P.elif, desc: 'Goggles bulk order', amount: 189, cat: 'equipment', ago: 2 },
    { id: uid(434), paid: P.alex, desc: 'Cancellation cover for the villa', amount: 64, cat: 'other', ago: 1.6 },
    { id: D.expPlain, paid: P.olivia, desc: 'Ramen crawl booking fee', amount: 8800, cur: 'JPY', ago: 1.2, extra: { vendor_name: 'Menya Fixture', receipt_url: `${P.olivia}/ramen.pdf` } },
    { id: D.expDinnerItem, paid: P.olivia, desc: 'Team dinner at Kappa-tei', amount: 42600, cur: 'JPY', ago: 1, extra: { ai_parsed: true, status: 'allocated', receipt_url: `${P.olivia}/kappa.pdf`, vendor_name: 'Kappa-tei' } },
    { id: D.expPendingClaim, paid: P.marcus, desc: 'Lunch at the summit hut', amount: 18700, cur: 'JPY', ago: 0.4, extra: { ai_parsed: true, status: 'unallocated', receipt_url: `${P.marcus}/hut.pdf`, vendor_name: 'Summit Hut 1831', claim_deadline: at(3), claims_sent_at: at(-0.3) } },
  ]
  const expenses: Row[] = []
  const expense_splits: Row[] = []
  for (const s of list) {
    const [e, sp] = spend(J, s)
    expenses.push(e)
    expense_splits.push(...sp)
  }
  for (const s of [
    { id: uid(460), paid: P.olivia, desc: 'Apartment in Selva', amount: 2240, cat: 'accommodation', ago: 320, who: [P.olivia, P.marcus, P.priya, P.alex] },
    { id: uid(461), paid: P.marcus, desc: 'Lift passes', amount: 1180, cat: 'activities', ago: 300, who: [P.olivia, P.marcus, P.priya, P.alex] },
    { id: uid(462), paid: P.priya, desc: 'Rifugio lunches', amount: 212.4, ago: 296, who: [P.olivia, P.marcus, P.priya, P.alex] },
  ] as Spend[]) {
    const [e, sp] = spend(D.dolomites, s)
    expenses.push(e)
    expense_splits.push(...sp)
  }

  const expense_line_items = [
    line(1, D.expDinnerItem, 1, 'Wagyu shabu-shabu set', '和牛しゃぶしゃぶ', 4, 4800),
    line(2, D.expDinnerItem, 2, 'Assorted tempura (large)', '天ぷら盛り合わせ', 3, 2200),
    line(3, D.expDinnerItem, 3, 'Draft beer', '生ビール', 14, 700),
    line(4, D.expDinnerItem, 4, 'Yuzu sour with extra shochu', 'ゆずサワー', 6, 650),
    line(5, D.expDinnerItem, 5, 'Matcha ice cream', '抹茶アイス', 5, 600),
    line(11, D.expPendingClaim, 1, 'Katsu curry', 'カツカレー', 5, 1800),
    line(12, D.expPendingClaim, 2, 'Miso ramen', '味噌ラーメン', 4, 1500),
    line(13, D.expPendingClaim, 3, 'Gyoza plate', '餃子', 3, 700),
    line(14, D.expPendingClaim, 4, 'Hot chocolate', 'ホットチョコレート', 4, 400),
  ]
  const claim = (n: number, expense_id: string, lineNo: number, user_id: string, qty: number, amount: number): Row => ({
    id: uid(1100 + n),
    expense_id,
    line_item_id: uid(1000 + lineNo),
    user_id,
    quantity_claimed: qty,
    amount_owed: amount,
    leftover_amount: 0,
    leftover_quantity: 0,
    confirmed: true,
    source: 'self',
    created_by: user_id,
    claimed_at: at(-0.2),
    updated_at: at(-0.2),
  })
  const expense_item_claims = [
    ...EIGHT.slice(0, 4).map((u, i) => claim(i, D.expDinnerItem, 1, u, 1, 4800)),
    ...EIGHT.map((u, i) => claim(10 + i, D.expDinnerItem, 3, u, 1, 700)),
    claim(30, D.expDinnerItem, 2, P.siobhan, 3, 6600),
    claim(31, D.expDinnerItem, 4, P.barty, 6, 3900),
    claim(32, D.expDinnerItem, 5, P.elif, 5, 3000),
    claim(40, D.expPendingClaim, 11, P.marcus, 1, 1800),
    claim(41, D.expPendingClaim, 11, P.alex, 1, 1800),
    claim(42, D.expPendingClaim, 12, P.jun, 1, 1500),
  ]
  const link = (n: number, expense_id: string, code: string): Row => ({ id: uid(1200 + n), expense_id, trip_id: J, code, created_by: P.olivia, created_at: at(-1), expires_at: null })

  const settlement = (id: string, trip_id: string, from: string, to: string, amount: number, status: string, ago: number, extra: Row = {}): Row => ({
    id,
    trip_id,
    from_user_id: from,
    to_user_id: to,
    amount,
    currency: 'GBP',
    status,
    notes: null,
    payment_method: 'bank',
    recorded_adhoc: true,
    receipt_disputed_at: null,
    last_retracted_at: null,
    settled_at: at(-ago),
    created_at: at(-ago),
    created_by: from,
    ...extra,
  })

  // ---------------------------------------------------------------- plan
  const section = (id: string, trip_id: string, title: string, type: string, order: number, extra: Row = {}): Row => ({
    id,
    trip_id,
    title,
    description: null,
    section_type: type,
    status: 'in_progress',
    order_index: order,
    allow_multiple_selections: false,
    hide_votes_until_close: false,
    metadata: { decision_shape: 'vote' },
    quorum: null,
    vote_deadline: null,
    voting_method: 'single',
    created_at: at(-30 + order),
    updated_at: at(-3),
    ...extra,
  })
  const planning_sections = [
    section(D.qStay, J, 'Where are we staying?', 'accommodation', 0, { status: 'completed' }),
    section(D.qTransfer, J, 'How are we getting from Tokyo to Hakuba?', 'transport', 1, { status: 'completed' }),
    section(D.qPass, J, 'Which lift pass should we get?', 'activities', 2, { status: 'completed' }),
    section(D.qDinner, J, 'Where should the big Saturday dinner be? Rank your favourites', 'activities', 3, { voting_method: 'ranked', description: 'Table for eight. The tasting menu place needs a deposit.' }),
    section(D.qDayTrip, J, 'Which day for the Nozawa Onsen day trip?', 'activities', 4, { voting_method: 'approval', allow_multiple_selections: true, description: 'Tick every day that works for you.' }),
    section(D.qGuide, J, 'Guided backcountry day?', 'activities', 5, { vote_deadline: at(1), description: 'Needs at least four people. Avalanche kit is included in the price.' }),
    section(D.qIdeas, J, 'Ideas', 'activities', 6, { voting_method: 'approval', allow_multiple_selections: true, description: 'Things people have suggested. Tell us which you like.', metadata: { decision_shape: 'vote', ideas_bucket: true } }),
  ]
  const option = (n: number, section_id: string, title: string, order: number, extra: Row = {}): Row => ({
    id: uid(600 + n),
    section_id,
    title,
    description: null,
    order_index: order,
    price: null,
    currency: 'GBP',
    price_type: 'per_person_fixed',
    status: 'available',
    locked: false,
    metadata: null,
    place_id: null,
    created_at: at(-20),
    updated_at: at(-5),
    ...extra,
  })
  const options = [
    option(1, D.qStay, 'Villa Shirakaba, Echoland', 0, { price: 620, status: 'booked', place_id: uid(901), description: 'Four bedrooms, drying room, five minutes to the shuttle stop.' }),
    option(2, D.qStay, 'Two apartments by Happo bus terminal', 1, { price: 540 }),
    option(3, D.qTransfer, 'Private coach from Narita', 0, { price: 96, status: 'booked' }),
    option(4, D.qTransfer, 'Shinkansen to Nagano, then local bus', 1, { price: 82 }),
    option(5, D.qPass, 'Hakuba Valley 6-day all-resort pass', 0, { price: 222 }),
    option(6, D.qPass, 'Day tickets as we go', 1, { price: 45 }),
    option(7, D.qDinner, 'Kappa-tei izakaya (private room)', 0, { price: 38 }),
    option(8, D.qDinner, 'Seven-course kaiseki tasting menu at Sharaku', 1, { price: 96, description: 'Long evening, set menu, vegetarian possible with notice.' }),
    option(9, D.qDinner, 'Yakiniku barbecue near the villa', 2, { price: 44 }),
    option(10, D.qDayTrip, 'Tuesday 26 January', 0, { metadata: { date_range: { start: '2027-01-26', end: '2027-01-26' } } }),
    option(11, D.qDayTrip, 'Wednesday 27 January', 1, { metadata: { date_range: { start: '2027-01-27', end: '2027-01-27' } } }),
    option(12, D.qDayTrip, 'Friday 29 January', 2, { metadata: { date_range: { start: '2027-01-29', end: '2027-01-29' } } }),
    option(13, D.qGuide, 'Yes, I’m in', 0, { price: 140 }),
    option(14, D.qGuide, 'Not this time', 1),
    option(15, D.qIdeas, 'Snow monkeys at Jigokudani', 0, { place_id: uid(904) }),
    option(16, D.qIdeas, 'Karaoke night', 1),
    option(17, D.qIdeas, 'https://example.test/night-skiing-goryu', 2),
  ]
  let v = 0
  const vote = (option_n: number, user_id: string, rank: number | null = null): Row => ({ id: uid(700 + ++v), option_id: uid(600 + option_n), user_id, rank, created_at: at(-4) })
  const option_votes = [
    ...[P.olivia, P.marcus, P.alex, P.siobhan, P.jun].map((u) => vote(1, u)),
    vote(2, P.priya),
    ...[P.olivia, P.marcus, P.barty, P.elif].map((u) => vote(3, u)),
    ...[P.olivia, P.alex, P.siobhan, P.jun, P.elif].map((u) => vote(5, u)),
    ...[P.marcus, P.alex, P.jun].flatMap((u) => [vote(7, u, 1), vote(9, u, 2), vote(8, u, 3)]),
    ...[P.siobhan, P.elif].flatMap((u) => [vote(8, u, 1), vote(7, u, 2), vote(9, u, 3)]),
    ...[P.olivia, P.marcus, P.alex, P.barty].map((u) => vote(10, u)),
    ...[P.olivia, P.siobhan, P.jun, P.elif, P.alex].map((u) => vote(11, u)),
    vote(12, P.barty),
    ...[P.olivia, P.marcus, P.alex].map((u) => vote(13, u)),
    vote(14, P.siobhan),
    ...[P.jun, P.elif, P.siobhan, P.alex, P.barty].map((u) => vote(15, u)),
    ...[P.siobhan, P.barty].map((u) => vote(16, u)),
  ]

  const place = (n: number, name: string, address: string, lat: number, lng: number): Row => ({ id: uid(900 + n), trip_id: J, name, address, lat, lng, source: 'manual', google_maps_link: null, google_place_url: null, created_at: at(-20) })
  const places = [
    place(1, 'Villa Shirakaba', 'Echoland, Hakuba, Nagano', 36.7001, 137.8612),
    place(2, 'Happo-one Gondola base', 'Happo, Hakuba', 36.7025, 137.8325),
    place(3, 'Kappa-tei izakaya', 'Wadano, Hakuba', 36.7052, 137.8419),
    place(4, 'Jigokudani Monkey Park', 'Yamanouchi, Nagano', 36.7326, 138.4623),
    place(5, 'Hakuba Goryu Escal Plaza', 'Kamishiro, Hakuba', 36.6647, 137.8379),
    place(6, 'Narita Airport Terminal 1', 'Narita, Chiba', 35.772, 140.3929),
  ]

  let ev = 0
  const event = (date: string, title: string, category: string, start: string | null, end: string | null, extra: Row = {}): Row => ({
    id: uid(800 + ++ev),
    trip_id: J,
    title,
    category,
    event_date: date,
    start_time: start,
    end_time: end,
    all_day: start === null,
    description: null,
    location: null,
    metadata: null,
    participant_ids: null,
    place_id: null,
    sort_order: ev,
    source_option_id: null,
    created_by: P.olivia,
    created_at: at(-15),
    updated_at: at(-15),
    ...extra,
  })
  const travel = (date: string, title: string, start: string, who: string, direction: string, ref: string) =>
    event(date, title, 'flight', start, null, { participant_ids: [who], metadata: { travel_details: true, direction, flight_ref: ref, airport_code: 'NRT' }, created_by: who })
  const trip_timeline_events = [
    travel('2027-01-22', 'Olivia arrives at Narita', '17:40:00', P.olivia, 'arrival', 'BA 005'),
    travel('2027-01-23', 'Marcus arrives at Narita', '09:15:00', P.marcus, 'arrival', 'JL 044'),
    travel('2027-01-23', 'Siobhán arrives at Haneda (late, via Helsinki and Istanbul)', '22:05:00', P.siobhan, 'arrival', 'TK 198'),
    event('2027-01-24', 'Coach from Narita to Hakuba', 'transfer', '10:00:00', '15:30:00', { location: 'Terminal 1, stop 16', place_id: uid(906), source_option_id: uid(603) }),
    event('2027-01-24', 'Check in at Villa Shirakaba', 'accommodation', '16:00:00', null, { place_id: uid(901), source_option_id: uid(601) }),
    event('2027-01-24', 'Welcome dinner', 'dining', '19:30:00', '21:30:00', { place_id: uid(903) }),
    event('2027-01-25', 'First lifts at Happo-one', 'activity', '08:30:00', '15:30:00', { place_id: uid(902) }),
    event('2027-01-25', 'Onsen', 'activity', '17:00:00', '18:30:00'),
    event('2027-01-26', 'Avalanche safety course', 'activity', '09:00:00', '12:00:00', { description: 'Bring transceiver if you have one.' }),
    event('2027-01-26', 'Grocery run', 'other', '16:00:00', null),
    event('2027-01-27', 'Powder day at Cortina', 'activity', null, null),
    event('2027-01-27', 'Night skiing at Goryu', 'activity', '18:00:00', '21:00:00', { place_id: uid(905) }),
    event('2027-01-28', 'Rest morning', 'other', null, null),
    event('2027-01-28', 'Sake tasting', 'activity', '17:30:00', '19:00:00'),
    event('2027-01-29', 'Guided backcountry day', 'activity', '07:45:00', '16:00:00', { description: 'Meet the guide at the gondola base.', place_id: uid(902) }),
    event('2027-01-30', 'Last ski day, group photo at the top', 'activity', '09:00:00', '15:00:00'),
    event('2027-01-30', 'Big Saturday dinner', 'dining', '19:00:00', null),
    event('2027-01-31', 'Check out of the villa', 'accommodation', '10:00:00', null, { place_id: uid(901) }),
    event('2027-01-31', 'Coach back to Narita', 'transfer', '10:30:00', '16:00:00'),
    travel('2027-01-31', 'Olivia departs Narita', '21:50:00', P.olivia, 'departure', 'BA 008'),
  ]

  const booking = (n: number, title: string, vendor: string, status: string, amount: number, currency: string, extra: Row = {}): Row => ({
    id: uid(850 + n),
    trip_id: J,
    title,
    vendor,
    status,
    amount,
    currency,
    booked_by: P.olivia,
    booking_date: null,
    cancellation_deadline: null,
    confirmation_ref: `REF-${1000 + n}`,
    notes: null,
    document_url: null,
    expense_id: null,
    option_id: null,
    place_id: null,
    refundable: true,
    timeline_event_id: null,
    created_at: at(-20 + n),
    updated_at: at(-5),
    ...extra,
  })
  const bookings = [
    booking(1, 'Villa Shirakaba, 7 nights', 'Hakuba Stays K.K.', 'paid', 4960, 'GBP', { booking_date: '2027-01-24', end_date: '2027-01-31', option_id: uid(601), expense_id: D.expVilla, timeline_event_id: uid(805), place_id: uid(901), cancellation_deadline: at(2) }),
    booking(2, 'Private coach, both ways', 'Alpico Transport', 'paid', 148000, 'JPY', { booking_date: '2027-01-24', option_id: uid(603), expense_id: uid(410), timeline_event_id: uid(804) }),
    booking(3, 'Ski and boot hire for eight', 'Spicy Rentals', 'reserved', 96000, 'JPY', { booking_date: '2027-01-25', cancellation_deadline: '2027-01-17T23:59:00+09:00' }),
    booking(4, 'Snowcat tour', 'Hakuba Cat Co', 'cancelled', 88000, 'JPY', { booking_date: '2027-01-28', notes: 'Cancelled by the operator, full refund.' }),
  ]

  // ---------------------------------------------------------------- to-dos, notes, chat
  let t = 0
  const todo = (title: string, extra: Row = {}): Row => ({
    id: uid(1300 + ++t),
    trip_id: J,
    title,
    notes: null,
    assigned_to: null,
    who_mode: 'everyone',
    section_id: null,
    due_date: null,
    deadline_kind: 'soft',
    completed_at: null,
    completed_by: null,
    created_by: P.olivia,
    created_at: at(-14 + t / 10),
    ...extra,
  })
  const mine = (u: string) => ({ assigned_to: u, who_mode: 'person' })
  const done = (u: string) => ({ completed_at: at(-3), completed_by: u })
  const trip_actions = [
    todo('Send me your passport number for the villa check-in form', { due_date: '2027-01-05' }),
    todo('Buy travel insurance that covers off-piste skiing', { due_date: '2027-01-15', notes: 'Check it names backcountry with a guide.' }),
    todo('Book the airport parking', { ...mine(P.olivia), due_date: '2027-01-12' }),
    todo('Confirm vegetarian options with Kappa-tei', { ...mine(P.priya), due_date: '2027-01-06' }),
    todo('Pay the avalanche course balance', { ...mine(P.priya), due_date: '2027-01-20' }),
    todo('Chase Diego about his annual leave', { ...mine(P.marcus), due_date: '2027-01-10' }),
    todo('Bring a portable speaker', { who_mode: 'anyone' }),
    todo('Pick up the pocket Wi-Fi at the airport', { who_mode: 'anyone', due_date: '2027-01-23' }),
    todo('Print the coach voucher', { ...mine(P.jun), due_date: '2027-01-22' }),
    todo('Share your ski boot size with the hire shop', { due_date: '2027-01-18' }),
    todo('Choose the villa', { ...mine(P.olivia), ...done(P.olivia), due_date: '2026-12-15' }),
    todo('Collect deposits from everyone', { ...mine(P.marcus), ...done(P.marcus) }),
  ]
  const trip_checklists = ['Transceiver, shovel, probe', 'Plug adaptor (type A)', 'Onsen towel', 'Spare goggles'].map((title, i) => ({
    id: uid(1350 + i),
    trip_id: J,
    title,
    assigned_to: i % 2 ? P.priya : null,
    done: i === 2,
    done_at: i === 2 ? at(-1) : null,
    done_by: i === 2 ? P.priya : null,
    created_by: P.olivia,
    created_at: at(-10 + i),
  }))

  const note = (n: number, user_id: string, note_type: string, content: string, ago: number): Row => ({ id: uid(1400 + n), trip_id: J, user_id, note_type, content, created_at: at(-ago), updated_at: at(-ago) })
  const trip_notes = [
    note(1, P.olivia, 'announcement', 'Villa balance is paid. Please add your flights under “Your travel” so we can plan the coach pickup. Details: https://example.test/villa-welcome-pack', 1),
    note(2, P.marcus, 'announcement', 'The coach leaves at 10:00 sharp from Terminal 1. It will not wait.', 6),
    note(3, P.siobhan, 'note', 'I have a spare pair of 172cm powder skis if anyone wants to borrow them.', 3),
    note(4, P.jun, 'note', 'Cash is still king at the small places up there. ATMs at 7-Eleven take foreign cards.', 8),
  ]

  const feed = (n: number, actor: string, verb: string, ago: number, metadata: Row | null = null): Row => ({ id: uid(1500 + n), trip_id: J, actor, verb, entity: null, metadata, created_at: at(-ago) })
  const activity_feed = [
    feed(1, P.marcus, 'expense_added', 0.3),
    feed(2, P.priya, 'vote_cast', 0.8),
    feed(3, P.olivia, 'booking_updated', 1.5),
    feed(4, P.siobhan, 'rsvp_changed', 2.5),
    feed(5, P.jun, 'settlement_marked_paid', 3),
    feed(6, P.olivia, 'event_added', 4),
    feed(7, P.elif, 'option_suggested', 5),
  ]

  const emailRow = (n: number, user_id: string, kind: string, ago: number): Row => ({ id: uid(1600 + n), trip_id: J, user_id, kind, channel: 'email', dedupe_key: `k${n}`, entity_id: null, entity_type: null, sent_at: at(-ago) })
  const notifications = [emailRow(1, P.nora, 'pending_rsvp', 2), emailRow(2, P.priya, 'unvoted_poll', 3), emailRow(3, P.diego, 'pending_rsvp', 4), emailRow(4, P.tom, 'waitlist_offer', 0.5)]

  return {
    users,
    trips,
    trip_participants,
    planning_sections,
    options,
    option_votes,
    selections: [],
    question_passes: [],
    expenses,
    expense_splits,
    expense_line_items,
    expense_item_claims,
    expense_allocation_links: [link(1, D.expDinnerItem, 'KAPPATEI1'), link(2, D.expPendingClaim, CLAIM_CODE_DESIGN)],
    expense_claim_responses: [],
    expense_history: [],
    settlements: [
      settlement(D.settleConfirmed, J, P.alex, P.olivia, 400, 'confirmed', 2.2),
      settlement(D.settlePending, J, P.jun, P.olivia, 150, 'marked_paid', 0.6),
      // These cover every balance exactly, so the finished trip really is square.
      settlement(uid(520), D.dolomites, P.alex, P.olivia, 908.1, 'confirmed', 285),
      settlement(uid(521), D.dolomites, P.priya, P.olivia, 423.8, 'confirmed', 284),
      settlement(uid(522), D.dolomites, P.priya, P.marcus, 271.9, 'confirmed', 283),
    ],
    settlement_carryovers: [],
    trip_actions,
    trip_action_completions: [EIGHT[1], EIGHT[3]].map((u) => ({ action_id: uid(1301), trip_id: J, user_id: u, completed_at: at(-2) })),
    trip_checklists,
    trip_notes,
    trip_timeline_events,
    bookings,
    places,
    activity_feed,
    notifications,
    site_announcements: [],
    announcement_dismissals: [],
    invitations: [],
    chat_actions: [],
    trip_chat_messages: [],
    trip_chat_threads: [],
    ai_proposals: [],
    receipts: [],
    fx_rates: [],
    client_errors: [],
    reactions: [],
    comments: [],
  }
}

/**
 * A trip with places still free, for the screens that ask somebody to reply: 9 of its 12 are taken and Nora has not answered. Japow is full, with 8
 * places, on every screen that shows it, so a screen that needs a free place uses this one and not a second limit for Japow.
 */
export function addOpenTrip(db: Db) {
  db.trips.push(
    trip(D.annecy, 'Annecy Paddle Weekend 2027', {
      location: 'Annecy',
      status: 'booking_details',
      start_date: '2027-05-14',
      end_date: '2027-05-17',
      capacity_limit: 12,
      confirmation_deadline: at(20),
      confirmation_message: 'The house sleeps twelve. Trains are your own; we share the boards and dinners.',
      estimated_accommodation_cost: 180,
      accommodation_cost_currency: 'GBP',
    })
  )
  const going = [P.olivia, P.marcus, P.priya, P.alex, P.siobhan, P.jun, P.barty, P.elif, P.tom]
  db.trip_participants.push(...going.map((u, i) => member(D.annecy, u, i === 0 ? 'organizer' : 'participant', 'confirmed')), member(D.annecy, P.nora, 'participant', 'pending'))
}

/** A short private thread with one card waiting to be confirmed, for one viewer. */
export function addChatThread(db: Db, userId: string) {
  const msg = (n: number, role: string, content: string, ago: number, turn: string) => ({
    id: uid(960 + n),
    trip_id: D.japow,
    role,
    content,
    user_id: userId,
    thread_user_id: userId,
    turn_id: turn,
    metadata: null,
    actions_executed: null,
    had_write_actions: false,
    created_at: at(-ago),
  })
  const turn2 = uid(951)
  db.trip_chat_messages.push(
    msg(1, 'user', 'When do we get picked up from Narita, and what is still to pay?', 0.02, D.chatTurn),
    msg(2, 'assistant', 'The coach leaves **Terminal 1, stop 16** at 10:00 on Sunday 24 January.\n\nStill open for you:\n- Ski hire is reserved but not paid\n- The guided backcountry vote closes tomorrow', 0.019, D.chatTurn),
    msg(3, 'user', 'Remind everyone to bring cash for the small restaurants, due the week before we go', 0.01, turn2),
    msg(4, 'assistant', 'Here is a to-do for everyone. Nothing is added until you confirm it.', 0.009, turn2)
  )
  db.chat_actions.push({
    id: uid(970),
    trip_id: D.japow,
    user_id: userId,
    turn_id: turn2,
    message_id: uid(964),
    kind: 'add_todo',
    params: { title: 'Bring some yen in cash for small restaurants', notes: '7-Eleven machines take foreign cards.', mode: 'everyone', person_id: null, before_trip: false, due_date: '2027-01-17', section_id: null },
    preview: {},
    basis: {},
    requires: 'review',
    status: 'proposed',
    result: null,
    error: null,
    edited: false,
    created_at: at(-0.009),
    expires_at: at(1),
    started_at: null,
    finished_at: null,
  })
}

/** What `my_dashboard` would answer for this person. */
export function dashboardFor(db: Db, me: string): Row[] {
  const attention: Record<string, number> = { [D.japow]: 4, [D.sail]: 1 }
  return db.trips
    .filter((t) => db.trip_participants.some((p) => p.trip_id === t.id && p.user_id === me && p.active))
    .map((t) => {
      const people = db.trip_participants.filter((p) => p.trip_id === t.id && p.active)
      return {
        trip: t,
        is_member: true,
        my_role: people.find((p) => p.user_id === me)!.role,
        going: people.filter((p) => p.confirmation_status === 'confirmed').length,
        invited: people.filter((p) => p.confirmation_status === 'pending').length,
        participant_count: people.length,
        capacity: t.capacity_limit,
        attention: attention[t.id as string] ?? 0,
      }
    })
}
