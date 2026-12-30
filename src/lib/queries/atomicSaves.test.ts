import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../supabase', async () => (await import('../../test/supabaseMock')).supabaseModule())
vi.mock('../reportError', () => ({ reportError: vi.fn() }))
import { supabaseMock, resetSupabaseMock } from '../../test/supabaseMock'
import { createTripV2, isRedeemMissing, putOnPlan, redeemInvitation, saveBooking, BOOKING_GONE, saveQuestion } from './atomicSaves'

const ID = '00000000-0000-4000-8000-000000000001'

beforeEach(() => resetSupabaseMock())

describe('redeemInvitation', () => {
  it('sends only the code (the person is the signed-in one on the server)', async () => {
    supabaseMock.rpc.mockResolvedValue({ data: { invitation_id: 'i', trip_id: 't', replayed: false }, error: null })
    expect(await redeemInvitation('ABCD')).toEqual({ invitation_id: 'i', trip_id: 't', replayed: false })
    expect(supabaseMock.rpc).toHaveBeenCalledWith('redeem_invitation', { p_code: 'ABCD' })
  })

  it('a refusal keeps its plain message, hint and code', async () => {
    supabaseMock.rpc.mockResolvedValue({ data: null, error: { message: 'This invitation has already been used. Ask your organiser for a new one.', code: 'P0001', hint: 'invite_used' } })
    await expect(redeemInvitation('ABCD')).rejects.toMatchObject({ message: expect.stringMatching(/already been used/), hint: 'invite_used', code: 'P0001' })
  })

  it('a database without the function says it is being updated, and can be told apart', async () => {
    supabaseMock.rpc.mockResolvedValue({ data: null, error: { message: 'Could not find the function public.redeem_invitation(p_code) in the schema cache', code: 'PGRST202' } })
    const err = await redeemInvitation('ABCD').catch((e) => e)
    expect(err.message).toMatch(/being updated/)
    expect(isRedeemMissing(err)).toBe(true)
    expect(isRedeemMissing({ hint: 'invite_used' })).toBe(false)
  })

  it('a dropped connection becomes an error with the same shape', async () => {
    supabaseMock.rpc.mockRejectedValue(new TypeError('Failed to fetch'))
    await expect(redeemInvitation('ABCD')).rejects.toBeInstanceOf(Error)
  })
})

describe('createTripV2', () => {
  it('sends the trip, the date choices and the id the form made; undefined fields are left out', async () => {
    supabaseMock.rpc.mockResolvedValue({ data: ID, error: null })
    const id = await createTripV2({
      clientId: ID,
      trip: { name: 'Chamonix', location: 'France', start_date: '2027-03-01', end_date: '2027-03-05', time_zone: 'Europe/Paris', estimated_accommodation_cost: undefined },
      datePoll: { ranges: [{ start: '2027-03-01', end: '2027-03-05', title: '1–5 Mar 2027' }, { start: '2027-04-01', end: '2027-04-05', title: '1–5 Apr 2027' }] },
    })
    expect(id).toBe(ID)
    const [fn, args] = supabaseMock.rpc.mock.calls[0]
    expect(fn).toBe('create_trip_v2')
    expect(args.p_client_id).toBe(ID)
    expect(args.p_trip).toEqual({ name: 'Chamonix', location: 'France', start_date: '2027-03-01', end_date: '2027-03-05', time_zone: 'Europe/Paris' })
    expect(args.p_date_poll.ranges).toHaveLength(2)
  })

  it('the same id sent twice gives the same answer (the server replays it)', async () => {
    supabaseMock.rpc.mockResolvedValue({ data: ID, error: null })
    const a = await createTripV2({ clientId: ID, trip: { name: 'x', location: 'y', start_date: '2027-03-01', end_date: '2027-03-02' } })
    const b = await createTripV2({ clientId: ID, trip: { name: 'x', location: 'y', start_date: '2027-03-01', end_date: '2027-03-02' } })
    expect([a, b]).toEqual([ID, ID])
    expect(supabaseMock.rpc.mock.calls.every((c) => c[1].p_client_id === ID)).toBe(true)
  })
})

describe('saveBooking', () => {
  it('sends the booking, the plan entry and the expense envelope together, with the edit stamp', async () => {
    supabaseMock.rpc.mockResolvedValue({ data: { id: ID, created: true, replayed: false, expense_id: 'e', timeline_event_id: 'v', updated_at: 'now' }, error: null })
    const res = await saveBooking({
      clientId: ID,
      booking: { trip_id: 't', title: 'Chalet', notes: undefined },
      event: { id: 'v', title: 'Chalet', event_date: '2027-01-10' },
      expense: { id: 'e', expense: { amount: 10, description: 'Chalet', place_id: undefined }, splits: [{ user_id: 'u', amount: 10, extra: undefined }] },
      expectedUpdatedAt: null,
    })
    expect(res.expense_id).toBe('e')
    const args = supabaseMock.rpc.mock.calls[0][1]
    expect(supabaseMock.rpc.mock.calls[0][0]).toBe('save_booking')
    expect(args).toEqual({
      p_booking: { trip_id: 't', title: 'Chalet' },
      p_event: { id: 'v', title: 'Chalet', event_date: '2027-01-10' },
      p_expense: { id: 'e', expense: { amount: 10, description: 'Chalet' }, splits: [{ user_id: 'u', amount: 10 }] },
      p_client_id: ID,
      p_expected_updated_at: null,
      p_options: null,
    })
  })

  it('a frozen trip refusal arrives with its hint, so the screen can say why and refresh', async () => {
    supabaseMock.rpc.mockResolvedValue({ data: null, error: { message: 'Balances are frozen', code: 'P0001', hint: 'frozen' } })
    await expect(saveBooking({ clientId: ID, booking: { title: 'x' } })).rejects.toMatchObject({ hint: 'frozen' })
  })

  it('an edit of a booking somebody else has deleted says so; a new booking with no trip keeps the database words', async () => {
    const message = 'That booking is not linked to a trip. Reload the page and try again.'
    supabaseMock.rpc.mockResolvedValue({ data: null, error: { message, code: '22023', hint: 'bad_booking' } })
    await expect(saveBooking({ clientId: ID, booking: { title: 'x' }, expectedUpdatedAt: 'stamp' })).rejects.toMatchObject({ message: BOOKING_GONE, hint: 'bad_booking' })
    await expect(saveBooking({ clientId: ID, booking: { title: 'x' } })).rejects.toMatchObject({ message })
  })

  it('passes the cancel follow-ups', async () => {
    supabaseMock.rpc.mockResolvedValue({ data: { id: ID }, error: null })
    await saveBooking({ clientId: ID, booking: { status: 'cancelled' }, expectedUpdatedAt: 'stamp', options: { remove_expense: true, remove_event: false } })
    expect(supabaseMock.rpc.mock.calls[0][1]).toMatchObject({ p_expected_updated_at: 'stamp', p_options: { remove_expense: true, remove_event: false } })
  })
})

describe('saveQuestion / putOnPlan', () => {
  it('saveQuestion sends the section and its options in one call', async () => {
    supabaseMock.rpc.mockResolvedValue({ data: { id: ID, created: true, replayed: false, updated_at: 'n', option_ids: ['a', 'b'] }, error: null })
    const r = await saveQuestion({ clientId: ID, section: { trip_id: 't', title: 'Where?' }, options: [{ title: 'A', order_index: 0 }, { title: 'B', order_index: 1 }] })
    expect(r.option_ids).toEqual(['a', 'b'])
    expect(supabaseMock.rpc).toHaveBeenCalledTimes(1)
    expect(supabaseMock.rpc.mock.calls[0][1]).toMatchObject({ p_client_id: ID, p_options: [{ title: 'A' }, { title: 'B' }], p_expected_updated_at: null })
  })

  it('putOnPlan returns the entry that already exists on a second tap', async () => {
    supabaseMock.rpc.mockResolvedValueOnce({ data: { id: 'first', created: true, replayed: false }, error: null }).mockResolvedValueOnce({ data: { id: 'first', created: false, replayed: true }, error: null })
    const a = await putOnPlan({ optionId: 'o', clientId: ID, event: { title: 'x', event_date: '2027-01-10' } })
    const b = await putOnPlan({ optionId: 'o', clientId: ID, event: { title: 'x', event_date: '2027-01-10' } })
    expect([a.created, b.created, b.id]).toEqual([true, false, 'first'])
    expect(supabaseMock.rpc.mock.calls[0]).toEqual(['put_on_plan', { p_option_id: 'o', p_event: { title: 'x', event_date: '2027-01-10' }, p_client_id: ID }])
  })
})
