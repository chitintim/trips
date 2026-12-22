/* eslint-disable @typescript-eslint/no-explicit-any -- loosely typed test data */
/**
 * Fixture data for the mock backend: one organiser (site admin) and one participant, a trip being planned and a past,
 * frozen and settled one. Everything is made up. `makeDb()` returns a fresh copy, so a test may change it freely.
 */

export type Row = Record<string, any>
export type Db = Record<string, Row[]>

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

export const ID = {
  olive: uid(1),
  pat: uid(2),
  gina: uid(3),
  wanda: uid(4),
  nora: uid(5),
  tripPlan: uid(100),
  tripDone: uid(200),
  qStay: uid(300),
  optA: uid(301),
  optB: uid(302),
  qDates: uid(310),
  optC: uid(311),
  expDinner: uid(400),
  expTaxi: uid(401),
  expReceipt: uid(402),
  expOld: uid(403),
  settleOld: uid(500),
  todo: uid(600),
  event: uid(700),
  booking: uid(800),
  place: uid(900),
} as const

export const CLAIM_CODE = 'CLAIMABC'
/** Noon in Tokyo on day 2 of 8 of the trip in `makeDb({ stage: 'during' })`. The test must pin the browser clock here: use `duringTrip` from ./test. */
export const NOW_DURING = '2027-01-25T03:00:00.000Z'
export const RECEIPT_PATH = `${ID.olive}/receipt_fixture.pdf`

/** YYYY-MM-DD, `days` from today. */
export function day(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)
}
const stamp = (days = -10) => new Date(Date.now() + days * 86_400_000).toISOString()

function person(id: string, first: string, last: string, role = 'user'): Row {
  return {
    id,
    email: `${first.toLowerCase()}@example.test`,
    full_name: `${first} ${last}`,
    first_name: first,
    last_name: last,
    avatar_url: null,
    avatar_data: null,
    role,
    payment_details: null,
    email_notifications_enabled: true,
    time_zone: null,
    created_at: stamp(-400),
    updated_at: stamp(-400),
  }
}

function member(trip_id: string, user_id: string, role: string, confirmation_status: string, extra: Row = {}): Row {
  return {
    trip_id,
    user_id,
    role,
    active: true,
    confirmation_status,
    confirmed_at: confirmation_status === 'confirmed' ? stamp(-5) : null,
    confirmation_note: null,
    conditional_date: null,
    conditional_type: null,
    conditional_user_ids: null,
    waitlist_offer_expires_at: null,
    waitlisted_at: confirmation_status === 'waitlist' ? stamp(-3) : null,
    created_at: stamp(-30),
    updated_at: stamp(-5),
    ...extra,
  }
}

function trip(id: string, name: string, extra: Row): Row {
  return {
    id,
    name,
    location: 'Niseko',
    created_by: ID.olive,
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
    created_at: stamp(-60),
    updated_at: stamp(-10),
    ...extra,
  }
}

function expense(id: string, trip_id: string, paid_by: string, description: string, amount: number, people: string[], extra: Row = {}): [Row, Row[]] {
  const each = Math.floor((amount * 100) / people.length)
  let left = Math.round(amount * 100) - each * people.length
  const splits = people.map((user_id, i) => {
    const cents = each + (left > 0 ? 1 : 0)
    left -= 1
    return {
      id: `${id.slice(0, -2)}${String(10 + i)}`,
      expense_id: id,
      user_id,
      amount: cents / 100,
      base_currency_amount: cents / 100,
      split_type: 'equal',
      percentage: null,
      shares: null,
      created_at: stamp(-4),
    }
  })
  return [
    {
      id,
      trip_id,
      paid_by,
      description,
      amount,
      currency: 'GBP',
      base_currency_amount: amount,
      fx_rate: 1,
      fx_rate_date: day(-4),
      rate_source: null,
      category: 'food',
      payment_date: day(-4),
      receipt_date: null,
      receipt_url: null,
      status: null,
      ai_parsed: false,
      option_id: null,
      booking_id: null,
      place_id: null,
      participant_ids: people,
      claim_deadline: null,
      claims_closed_at: null,
      claims_sent_at: null,
      vendor_name: null,
      location: null,
      created_at: stamp(-4),
      updated_at: stamp(-4),
      ...extra,
    },
    splits,
  ]
}

export function makeDb({ stage = 'before' }: { stage?: 'before' | 'during' } = {}): Db {
  const db = makeBeforeDb()
  if (stage === 'during') startTrip(db)
  return db
}

/**
 * "Alpine Planning" under way in Asia/Tokyo, 24 to 31 January 2027: one plan item now, one next, the one to-do due today, no question left open, and the
 * Izakaya receipt still unclaimed.
 */
function startTrip(db: Db) {
  const trip = db.trips.find((t) => t.id === ID.tripPlan)!
  Object.assign(trip, { status: 'trip_ongoing', start_date: '2027-01-24', end_date: '2027-01-31', time_zone: 'Asia/Tokyo', confirmation_deadline: '2027-01-10T23:59:00.000Z' })
  for (const s of db.planning_sections) s.status = 'completed'
  const item = db.trip_timeline_events[0]
  const on = (id: string, title: string, start_time: string, end_time: string, sort_order: number) => ({ ...item, id, title, category: 'activity', event_date: '2027-01-25', start_time, end_time, location: 'Niseko', place_id: null, sort_order })
  db.trip_timeline_events = [on(ID.event, 'Morning on the slopes', '08:30:00', '15:30:00', 0), on(uid(701), 'Onsen', '17:00:00', '18:30:00', 1)]
  db.trip_actions[0].due_date = '2027-01-25'
}

function makeBeforeDb(): Db {
  const users = [
    person(ID.olive, 'Olive', 'Organiser', 'admin'),
    person(ID.pat, 'Pat', 'Participant'),
    person(ID.gina, 'Gina', 'Going'),
    person(ID.wanda, 'Wanda', 'Waiting'),
    person(ID.nora, 'Nora', 'Noreply'),
  ]

  const planTrip = trip(ID.tripPlan, 'Alpine Planning', {
    status: 'booking_details',
    start_date: day(60),
    end_date: day(67),
    capacity_limit: 4,
    confirmation_deadline: new Date(Date.now() + 14 * 86_400_000).toISOString(),
  })
  const doneTrip = trip(ID.tripDone, 'Harbour Settled', {
    status: 'trip_completed',
    start_date: day(-40),
    end_date: day(-35),
    location: 'Sicily',
    settlement_snapshot: { transactions: [], balances: [], created_at: stamp(-30) },
    settlement_snapshot_at: stamp(-30),
    settlement_snapshot_by: ID.olive,
  })

  // Newest first is the list's order, so each gets its own time: the dinner is always the top row.
  const [dinner, dinnerSplits] = expense(ID.expDinner, ID.tripPlan, ID.olive, 'Welcome dinner', 90, [ID.olive, ID.pat, ID.gina], { created_at: stamp(-3.9) })
  const [taxi, taxiSplits] = expense(ID.expTaxi, ID.tripPlan, ID.pat, 'Airport taxi', 30, [ID.olive, ID.pat], { category: 'transport', created_at: stamp(-4) })
  const [receipt, receiptSplits] = expense(ID.expReceipt, ID.tripPlan, ID.olive, 'Izakaya receipt', 40, [ID.olive, ID.pat], {
    ai_parsed: true,
    status: 'unallocated',
    receipt_url: RECEIPT_PATH,
    created_at: stamp(-4.1),
  })
  const [old, oldSplits] = expense(ID.expOld, ID.tripDone, ID.olive, 'Boat fuel', 50, [ID.olive, ID.pat], { category: 'transport' })

  const lineItems = [1, 2].map((n) => ({
    id: uid(410 + n),
    expense_id: ID.expReceipt,
    line_number: n,
    name_original: n === 1 ? 'Yakitori' : 'Ramen',
    name_english: n === 1 ? 'Yakitori' : 'Ramen',
    quantity: 2,
    unit_price: 10,
    subtotal: 20,
    total_amount: 20,
    tax_amount: 0,
    service_amount: 0,
    line_discount_amount: null,
    line_discount_percent: null,
    shared_by_all: false,
    notes: null,
    created_at: stamp(-4),
  }))

  const sections = [
    {
      id: ID.qStay,
      trip_id: ID.tripPlan,
      title: 'Where are we staying?',
      description: null,
      section_type: 'accommodation',
      status: 'in_progress',
      order_index: 0,
      allow_multiple_selections: false,
      hide_votes_until_close: false,
      metadata: { decision_shape: 'group' },
      quorum: null,
      vote_deadline: null,
      voting_method: 'single',
      created_at: stamp(-9),
      updated_at: stamp(-9),
    },
    {
      id: ID.qDates,
      trip_id: ID.tripPlan,
      title: 'Which activities?',
      description: null,
      section_type: 'activities',
      status: 'in_progress',
      order_index: 1,
      allow_multiple_selections: true,
      hide_votes_until_close: false,
      metadata: { decision_shape: 'personal' },
      quorum: null,
      vote_deadline: null,
      voting_method: 'approval',
      created_at: stamp(-8),
      updated_at: stamp(-8),
    },
  ]
  const option = (id: string, section_id: string, title: string, order_index: number) => ({
    id,
    section_id,
    title,
    description: null,
    order_index,
    price: 120,
    currency: 'GBP',
    price_type: 'per_person_fixed',
    status: 'available',
    locked: false,
    metadata: null,
    place_id: null,
    created_at: stamp(-8),
    updated_at: stamp(-8),
  })

  return {
    users,
    trips: [planTrip, doneTrip],
    trip_participants: [
      member(ID.tripPlan, ID.olive, 'organizer', 'confirmed'),
      member(ID.tripPlan, ID.pat, 'participant', 'confirmed'),
      member(ID.tripPlan, ID.gina, 'participant', 'confirmed'),
      member(ID.tripPlan, ID.wanda, 'participant', 'waitlist'),
      member(ID.tripPlan, ID.nora, 'participant', 'pending'),
      member(ID.tripDone, ID.olive, 'organizer', 'confirmed'),
      member(ID.tripDone, ID.pat, 'participant', 'confirmed'),
    ],
    planning_sections: sections,
    options: [option(ID.optA, ID.qStay, 'Lodge by the lifts', 0), option(ID.optB, ID.qStay, 'Chalet in town', 1), option(ID.optC, ID.qDates, 'Night skiing', 0)],
    option_votes: [{ id: uid(320), option_id: ID.optA, user_id: ID.gina, rank: null, created_at: stamp(-3) }],
    selections: [],
    question_passes: [],
    expenses: [dinner, taxi, receipt, old],
    expense_splits: [...dinnerSplits, ...taxiSplits, ...receiptSplits, ...oldSplits],
    expense_line_items: lineItems,
    expense_item_claims: [],
    expense_allocation_links: [{ id: uid(420), expense_id: ID.expReceipt, trip_id: ID.tripPlan, code: CLAIM_CODE, created_by: ID.olive, created_at: stamp(-4), expires_at: null }],
    expense_claim_responses: [],
    expense_history: [],
    settlements: [
      {
        id: ID.settleOld,
        trip_id: ID.tripDone,
        from_user_id: ID.pat,
        to_user_id: ID.olive,
        amount: 25,
        currency: 'GBP',
        status: 'confirmed',
        notes: null,
        payment_method: 'bank',
        receipt_disputed_at: null,
        last_retracted_at: null,
        settled_at: stamp(-20),
        created_at: stamp(-30),
        created_by: ID.olive,
      },
    ],
    settlement_carryovers: [],
    trip_actions: [
      {
        id: ID.todo,
        trip_id: ID.tripPlan,
        title: 'Bring your passport details',
        notes: null,
        assigned_to: null,
        who_mode: 'everyone',
        section_id: null,
        due_date: day(20),
        deadline_kind: 'soft',
        completed_at: null,
        completed_by: null,
        created_by: ID.olive,
        created_at: stamp(-6),
      },
    ],
    trip_action_completions: [],
    trip_checklists: [],
    trip_notes: [],
    trip_timeline_events: [
      {
        id: ID.event,
        trip_id: ID.tripPlan,
        title: 'Fly out',
        category: 'travel',
        event_date: day(60),
        start_time: '09:00:00',
        end_time: null,
        all_day: false,
        description: null,
        location: 'Heathrow',
        metadata: null,
        participant_ids: null,
        place_id: ID.place,
        sort_order: 0,
        source_option_id: null,
        created_by: ID.olive,
        created_at: stamp(-6),
        updated_at: stamp(-6),
      },
    ],
    bookings: [],
    places: [{ id: ID.place, trip_id: ID.tripPlan, name: 'Heathrow', address: 'London', lat: 51.47, lng: -0.4543, source: 'manual', google_maps_link: null, google_place_url: null, created_at: stamp(-6) }],
    activity_feed: [],
    notifications: [],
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
