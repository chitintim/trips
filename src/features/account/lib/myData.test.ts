import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../lib/supabase', async () => (await import('../../../test/supabaseMock')).supabaseModule())
import { supabaseMock } from '../../../test/supabaseMock'
import { collectMyData, tripCsv } from './myData'
import { computeBalances } from '../../expenses/lib/balances'
import { positions } from '../../../lib/money/position'

const ME = 'me'
const BOB = 'bob'
const CAT = 'cat'
type Row = Record<string, unknown>

/** A tiny query builder that really applies eq / in / or / contains, so a query that forgets to filter to the person shows up as a failure. */
function fakeTables(tables: Record<string, Row[]>) {
  const asked: string[] = []
  supabaseMock.from.mockImplementation((name: string) => {
    asked.push(name)
    let rows = [...(tables[name] ?? [])]
    const q: Record<string, unknown> = {}
    const chain = (fn?: () => void) => {
      fn?.()
      return q
    }
    q.select = () => chain()
    q.order = () => chain()
    q.eq = (c: string, v: unknown) => chain(() => (rows = rows.filter((r) => r[c] === v)))
    q.in = (c: string, v: unknown[]) => chain(() => (rows = rows.filter((r) => v.includes(r[c]))))
    q.or = (expr: string) =>
      chain(() => {
        const parts = expr.split(',').map((p) => p.split('.eq.'))
        rows = rows.filter((r) => parts.some(([c, v]) => r[c] === v))
      })
    q.contains = (c: string, v: unknown[]) => chain(() => (rows = rows.filter((r) => v.every((x) => (r[c] as unknown[] | null)?.includes(x)))))
    q.maybeSingle = () => Promise.resolve({ data: rows[0] ?? null, error: null })
    q.range = (from: number, to: number) => Promise.resolve({ data: rows.slice(from, to + 1), error: null })
    // awaited without a range, as the real builder can be
    q.then = (done: (r: { data: Row[]; error: null }) => unknown) => Promise.resolve({ data: rows, error: null }).then(done)
    return q
  })
  supabaseMock.rpc.mockImplementation(async (fn: string) => ({
    data: fn === 'get_my_profile' ? (tables.users ?? []).filter((r) => r.id === ME) : fn === 'calendar_links_list' ? [{ id: 'l1', trip_id: 't1', created_at: '2026-12-01', last_fetched_at: null, token: 'SECRET-TOKEN' }] : null,
    error: null,
    status: 200,
  }))
  supabaseMock.storage.from.mockReturnValue({
    list: async (folder: string) => ({ data: folder === ME ? [{ id: '1', name: 'r.jpg' }] : [], error: null }),
    getPublicUrl: (path: string) => ({ data: { publicUrl: `https://public.invalid/${path}` } }),
    createSignedUrls: async (paths: string[]) => ({ data: paths.map((p) => ({ path: p, signedUrl: `https://signed.invalid/${p}` })), error: null }),
  })
  return asked
}

const person = (id: string, extra: Row = {}) => ({ id, full_name: `${id} Person`, first_name: id, email: `${id}@example.invalid`, payment_details: { revolut: `@${id}-secret` }, ...extra })
const expense = (id: string, paid_by: string, amount: number, currency: string, splits: [string, number][], extra: Row = {}) => ({
  id,
  trip_id: 't1',
  paid_by,
  amount,
  currency,
  fx_rate: currency === 'GBP' ? null : 0.8333,
  description: id,
  category: 'food',
  payment_date: '2026-08-01',
  created_at: id,
  ai_parsed: false,
  status: 'confirmed',
  splits: splits.map(([user_id, a]) => ({ user_id, amount: a })),
  line_items: [],
  claims: [],
  ...extra,
})

const expenses = [
  expense('dinner', ME, 30, 'GBP', [[ME, 10], [BOB, 10], [CAT, 10]]),
  expense('taxi', BOB, 10, 'EUR', [[ME, 3.34], [BOB, 3.33], [CAT, 3.33]]),
  expense('not-mine', BOB, 50, 'GBP', [[BOB, 25], [CAT, 25]]),
]
const settlements = [
  { id: 's1', trip_id: 't1', from_user_id: CAT, to_user_id: ME, amount: 5, currency: 'GBP', status: 'confirmed', settled_at: '2026-08-02', notes: 'cash' },
  { id: 's2', trip_id: 't1', from_user_id: CAT, to_user_id: BOB, amount: 7, currency: 'GBP', status: 'confirmed', notes: 'between others' },
]

const tables: Record<string, Row[]> = {
  users: [person(ME, { time_zone: 'Europe/London' }), person(BOB), person(CAT)],
  trip_participants: [ME, BOB, CAT].map((u) => ({
    trip_id: 't1',
    user_id: u,
    role: 'participant',
    active: true,
    confirmation_status: 'confirmed',
    confirmation_note: `${u} note`,
    trips: { id: 't1', name: 'Japow 2027', location: 'Niseko', base_currency: 'GBP' },
  })),
  trips: [{ id: 't1', settlement_snapshot: null }],
  ai_proposals: [
    { created_by: ME, source_text: 'my pasted booking', status: 'pending', created_at: 'x' },
    { created_by: BOB, source_text: 'bob pasted booking', status: 'pending', created_at: 'x' },
  ],
  chat_actions: [
    { user_id: ME, kind: 'add_todo', status: 'proposed', created_at: 'x', params: { note: 'card contents' } },
    { user_id: BOB, kind: 'bob_card', status: 'proposed', created_at: 'x' },
  ],
  payment_handles: [
    { user_id: ME, handles: { revolut: 'mine' } },
    { user_id: BOB, handles: { revolut: 'bob-handle' } },
  ],
  expenses,
  settlements,
  settlement_carryovers: [],
  trip_chat_messages: [
    { user_id: ME, thread_user_id: ME, role: 'user', content: 'my question' },
    { user_id: null, thread_user_id: ME, role: 'assistant', content: 'answer to me' },
    { user_id: BOB, thread_user_id: BOB, role: 'user', content: 'bob private chat' },
    { user_id: null, thread_user_id: null, role: 'assistant', content: 'old shared history' },
  ],
  notifications: [
    { user_id: ME, kind: 'reminder', title: 'Book', sent_at: 'x' },
    { user_id: BOB, kind: 'reminder', title: 'bob reminder', sent_at: 'x' },
  ],
  trip_notes: [
    { user_id: ME, note_type: 'note', content: 'my note' },
    { user_id: BOB, note_type: 'note', content: 'bob note' },
  ],
  trip_timeline_events: [
    { participant_ids: [ME, BOB], title: 'shared taxi', event_date: '2026-08-01' },
    { participant_ids: [BOB], title: 'bob flight', event_date: '2026-08-01' },
  ],
}

beforeEach(() => fakeTables(tables))

describe('collectMyData', () => {
  it('totals match the app to the penny', async () => {
    const data = await collectMyData(ME, new Date('2026-12-22T10:00:00Z'))
    const app = computeBalances(expenses as never, settlements as never, [ME, BOB, CAT], 'GBP').balances.find((b) => b.userId === ME)!
    const money = data.trips[0].your_money!
    expect(Math.round(money.you_paid * 100)).toBe(app.totalPaidMinor)
    expect(Math.round(money.your_share * 100)).toBe(app.totalOwedMinor)
    expect(Math.round(money.balance * 100)).toBe(app.netBalanceMinor)
    // the rows add up to the totals: EUR 10.00 at 0.8333 is 833p, of which my share is 278p
    expect(data.trips[0].expenses.map((e) => [e.description, e.your_share])).toEqual([
      ['dinner', 10],
      ['taxi', 2.78],
    ])
    expect(data.trips[0].payments).toEqual([expect.objectContaining({ direction: 'paid to you', other_person: 'cat Person', amount: 5 })])
  })

  it("holds nothing that is another person's alone", async () => {
    const text = JSON.stringify(await collectMyData(ME))
    expect(text).toContain('me@example.invalid')
    for (const secret of ['bob@example.invalid', 'cat@example.invalid', '@bob-secret', '@cat-secret', 'bob private chat', 'bob reminder', 'bob note', 'bob flight', 'between others', 'not-mine', 'bob note', 'cat note', 'old shared history', 'bob-handle', 'bob pasted booking', 'bob_card', 'card contents']) {
      expect(text, secret).not.toContain(secret)
    }
    expect(text).toContain('my question')
    expect(text).toContain('answer to me')
    expect(text).toContain('https://signed.invalid/me/r.jpg')
  })

  it('holds what deleting the account would remove', async () => {
    const data = await collectMyData(ME)
    expect(data.assistant_drafts).toEqual([{ source_text: 'my pasted booking', status: 'pending', created_at: 'x' }])
    expect(data.assistant_cards).toEqual([{ kind: 'add_todo', status: 'proposed', created_at: 'x' }])
    expect(data.your_picture_files).toEqual([{ file: 'r.jpg', link: 'https://public.invalid/me/r.jpg' }])
    expect(data.profile.payment_handles).toEqual({ revolut: 'mine' })
  })

  it('says which calendar links exist and never the secret', async () => {
    const data = await collectMyData(ME)
    expect(data.calendar_links).toEqual([{ for: 'Japow 2027', made_at: '2026-12-01', last_read_at: null }])
    expect(JSON.stringify(data)).not.toContain('SECRET-TOKEN')
  })

  it('a trip the person has left shows no money', async () => {
    fakeTables({ ...tables, trip_participants: [{ ...tables.trip_participants[0], active: false }] })
    const data = await collectMyData(ME)
    expect(data.trips[0].your_money).toBeNull()
    expect(data.trips[0].expenses).toEqual([])
  })

  it('a failed read fails the whole download rather than giving a partial file', async () => {
    fakeTables(tables)
    supabaseMock.storage.from.mockReturnValue({ list: async () => ({ data: null, error: new Error('nope') }) })
    await expect(collectMyData(ME)).rejects.toThrow('nope')
  })

  it('makes a spreadsheet per trip', async () => {
    const data = await collectMyData(ME)
    const csv = tripCsv(data.trips[0]).split('\n')
    expect(csv).toHaveLength(4)
    expect(csv[2]).toBe('Expense,2026-08-01,taxi,food,10,EUR,no,2.78,GBP,')
    expect(csv[3]).toBe('Payment,2026-08-02,From cat Person,,5,GBP,no,,,confirmed')
  })
})

describe('collectMyData: the balance is the figure on the screens', () => {
  it('counts a payment that is still waiting, and keeps the received-payments figure beside it', async () => {
    fakeTables({ ...tables, settlements: [...settlements, { id: 's3', trip_id: 't1', from_user_id: CAT, to_user_id: ME, amount: 4, currency: 'GBP', status: 'marked_paid', created_at: 'x' }] })
    const money = (await collectMyData(ME)).trips[0].your_money!
    const ids = [ME, BOB, CAT]
    const withWaiting = positions({ expenses: expenses as never, settlements: [...settlements, { id: 's3', from_user_id: CAT, to_user_id: ME, amount: 4, currency: 'GBP', status: 'marked_paid' }] as never, participantIds: ids, baseCurrency: 'GBP' }).get(ME)!
    const received = computeBalances(expenses as never, settlements as never, ids, 'GBP').balances.find((b) => b.userId === ME)!.netBalanceMinor
    expect(Math.round(money.balance * 100)).toBe(withWaiting)
    expect(Math.round(money.balance_received_payments_only * 100)).toBe(received)
    expect(received - withWaiting).toBe(400)
  })
})

describe('collectMyData: a balance carried out of a trip', () => {
  it('counts on the trip it came from as dealt with, as the screens count it', async () => {
    const before = (await collectMyData(ME)).trips[0].your_money!.balance
    // Bob's debt to me on t1, carried into t2
    fakeTables({
      ...tables,
      trips: [...tables.trips, { id: 't2', settlement_snapshot: null, base_currency: 'GBP' }],
      settlement_carryovers: [{ id: 'c1', trip_id: 't2', source_trip_id: 't1', from_user_id: BOB, to_user_id: ME, amount: 3, currency: 'GBP', created_at: 'x' }],
    })
    const after = (await collectMyData(ME)).trips[0].your_money!.balance
    expect(Math.round((before - after) * 100)).toBe(300)
  })
})

describe('collectMyData: a database without get_my_profile', () => {
  it('asks the table for nothing but names and pictures, and says what is not in the file', async () => {
    fakeTables(tables)
    const real = supabaseMock.from.getMockImplementation()!
    const asked: string[] = []
    supabaseMock.from.mockImplementation((t: string) => {
      const q = real(t)
      if (t === 'users') {
        const select = q.select
        q.select = (cols: string) => {
          asked.push(cols)
          q.single = async () => ({ data: { id: ME, full_name: 'me Person' }, error: null })
          return select()
        }
      }
      return q
    })
    supabaseMock.rpc.mockImplementation(async (fn: string) => (fn === 'get_my_profile' ? { data: null, error: { code: 'PGRST202', message: 'missing' }, status: 404 } : { data: [], error: null, status: 200 }))
    const data = await collectMyData(ME)
    expect(asked[0]).toBe('id, full_name, first_name, last_name, avatar_url, avatar_data, deleted_at')
    expect(data.profile).toMatchObject({ full_name: 'me Person', payment_details: null })
    expect(data.profile.not_included).toMatch(/payment details/)
  })
})

describe('collectMyData: trips I am no longer on', () => {
  it('names a left trip and its dates from my_past_trips, with no money', async () => {
    fakeTables({ ...tables, trip_participants: [{ trip_id: 'gone', user_id: ME, role: 'participant', active: false, confirmation_status: 'confirmed', trips: null }] })
    supabaseMock.rpc.mockImplementation(async (fn: string) => ({
      data: fn === 'my_past_trips' ? [{ trip_id: 'gone', name: 'Old Alps', start_date: '2025-01-05', end_date: '2025-01-12' }] : [],
      error: null,
      status: 200,
    }))
    const data = await collectMyData(ME)
    expect(data.trips[0]).toMatchObject({ name: 'Old Alps', start_date: '2025-01-05', end_date: '2025-01-12', still_on_the_trip: false, your_money: null })
  })

  it('still makes the file when the database has no such function yet', async () => {
    fakeTables({ ...tables, trip_participants: [{ trip_id: 'gone', user_id: ME, role: 'participant', active: false, trips: null }] })
    supabaseMock.rpc.mockImplementation(async (fn: string) => (fn === 'my_past_trips' ? { data: null, error: { code: 'PGRST202', message: 'missing' }, status: 404 } : { data: [], error: null, status: 200 }))
    expect((await collectMyData(ME)).trips[0].name).toBe('A trip you left')
  })
})

describe('collectMyData: what newer servers also hold', () => {
  const missing = (name: string) => {
    const real = supabaseMock.from.getMockImplementation()!
    supabaseMock.from.mockImplementation((t: string) => {
      if (t !== name) return real(t)
      const q: Record<string, unknown> = {}
      q.select = q.eq = q.order = () => q
      q.range = async () => ({ data: null, error: { code: 'PGRST205', message: 'no such table' } })
      return q
    })
  }

  it('skips a table the server does not have, without an error', async () => {
    fakeTables(tables)
    missing('trip_essentials')
    const data = await collectMyData(ME)
    expect(data).not.toHaveProperty('essentials_you_wrote')
    expect(data.group_updates_you_wrote).toEqual([])
    expect(data.profile).not.toHaveProperty('personal_emails_enabled')
  })

  it('holds the second switch, my essentials and group updates, the reply put in for me and my booking files', async () => {
    fakeTables({
      ...tables,
      users: [person(ME, { personal_emails_enabled: false })],
      trip_participants: [{ ...tables.trip_participants[0], reply_set_at: '2026-12-20T10:00:00Z', reply_set_by: BOB }],
      trip_essentials: [
        { trip_id: 't1', created_by: ME, kind: 'wifi', label: 'Lodge', value: 'snow', updated_at: 'x' },
        { trip_id: 't1', created_by: BOB, kind: 'door', label: 'bob door', value: '0000', updated_at: 'x' },
      ],
      trip_updates: [
        { trip_id: 't1', author: ME, kind: 'plan', body: 'Dinner at eight', created_at: 'x' },
        { trip_id: 't1', author: BOB, kind: 'plan', body: 'bob update', created_at: 'x' },
      ],
    })
    const storage = supabaseMock.storage.from()
    supabaseMock.storage.from.mockReturnValue({
      ...storage,
      list: async (folder: string) => ({ data: folder === ME ? [{ id: '1', name: 'r.jpg' }, { id: null, name: 'bookings' }] : folder === `${ME}/bookings` ? [{ id: '2', name: 'ticket.pdf' }] : [], error: null }),
    })
    const data = await collectMyData(ME)
    expect(data.profile.personal_emails_enabled).toBe(false)
    expect(data.trips[0].reply_put_in_by_an_organiser_on).toBe('2026-12-20T10:00:00Z')
    expect(data.essentials_you_wrote).toEqual([{ trip: 'Japow 2027', kind: 'wifi', label: 'Lodge', value: 'snow', updated_at: 'x' }])
    expect(data.group_updates_you_wrote).toEqual([{ trip: 'Japow 2027', kind: 'plan', body: 'Dinner at eight', created_at: 'x' }])
    expect(data.your_receipt_files.map((f) => f.file)).toEqual(['r.jpg'])
    expect(data.your_booking_files).toEqual([{ file: 'ticket.pdf', link: `https://signed.invalid/${ME}/bookings/ticket.pdf`, link_expires_after_days: 7 }])
  })
})
