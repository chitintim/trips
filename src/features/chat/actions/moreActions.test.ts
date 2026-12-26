/** The second set of actions: what the card says (from params and live data), the one write on confirm, Undo and stale cards. */
import { describe, expect, it, vi } from 'vitest'

vi.mock('../../../lib/supabase', () => ({ supabase: {} }))

import { moduleFor } from './index'
import { canUndo, confirmAction, resolveDuplicate, resolveStuck, outcomeLine } from '../lib/confirmFlow'
import type { ChatRpc } from '../lib/chatApi'
import type { ChatDeps } from './deps'
import type { ExecCtx, LiveData } from './types'
import { ANA, ME, SAM, envelope, liveFixture } from '../lib/chatFixtures'
import type { ActionKind } from '../lib/payload'
import { ALREADY_RECORDED, NOT_ON_RECORD, SECOND_SAVED } from './recordPayment'
import { DELETED_REFUSAL } from '../../expenses/settle-up/recordPaymentLogic'

const NOW = new Date('2026-11-17T12:00:00Z')

const trip = (over: Record<string, unknown> = {}) => ({ id: 't1', confirmation_enabled: true, confirmation_deadline: '2026-11-25', capacity_limit: null, time_zone: 'Europe/London', ...over }) as unknown as LiveData['trip']
const participant = (user_id: string, over: Record<string, unknown> = {}) => ({ user_id, active: true, confirmation_status: 'confirmed', confirmation_note: null, created_at: '2026-10-01T00:00:00Z', ...over })
const participants = (me: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) =>
  [participant(ME, me), participant(SAM), participant(ANA, extra)] as unknown as LiveData['participants']

function receipt(over: Record<string, unknown> = {}, claims: Array<Record<string, unknown>> = []) {
  return {
    id: 'e1', description: 'Kuroushi', vendor_name: 'Kuroushi', amount: 30, currency: 'GBP', base_currency_amount: null, fx_rate: null, paid_by: SAM, payment_date: '2026-11-16', ai_parsed: true, status: 'ready',
    participant_ids: null, claims_sent_at: '2026-11-16T12:00:00Z', claim_deadline: '2026-11-30T12:00:00Z', claims_closed_at: null, leftover_mode: null, leftover_user_id: null, splits: [],
    line_items: [
      { id: 'ramen', line_number: 1, name_english: 'Ramen', quantity: 2, total_amount: 20, shared_by_all: false },
      { id: 'beer', line_number: 2, name_english: 'Beer', quantity: 3, total_amount: 10, shared_by_all: false },
    ],
    claims: claims.map((c) => ({ source: 'self', leftover_quantity: 0, leftover_amount: 0, ...c })),
    ...over,
  }
}

const money = (expense = receipt(), extra: Partial<NonNullable<LiveData['money']>> = {}) =>
  ({ expenses: [expense], settlements: [], carryovers: [], responses: [], ...extra }) as unknown as LiveData['money']

const live = (over: Partial<LiveData> = {}) => liveFixture({ now: NOW, trip: trip(), participants: participants(), money: money(), ...over })

function deps() {
  return {
    saveMyReceiptClaims: vi.fn(async () => null),
    replyToReceipt: vi.fn(async () => null),
    saveConfirmation: vi.fn(async () => ({ status: 'waitlist' })),
    recordPayment: vi.fn(async () => ({ id: 's1', status: 'marked_paid', replayed: false })),
    removeRecordedPayment: vi.fn(async () => ({ removed: true, already: false })),
    confirmPayment: vi.fn(async () => undefined),
    readPayments: vi.fn(async (): Promise<unknown[]> => []),
    updateTodo: vi.fn(async () => undefined),
    updateChecklistItem: vi.fn(async () => undefined),
  }
}

function mkCtx(data: LiveData, d = deps()) {
  const ctx: ExecCtx = {
    tripId: 't1', userId: ME, queryClient: { invalidateQueries: vi.fn(async () => undefined), refetchQueries: vi.fn() } as never,
    live: () => data, refresh: vi.fn(async () => undefined), logActivity: vi.fn(), deps: d as unknown as ChatDeps, now: () => NOW,
  }
  return { ctx, d }
}

const rpc = () =>
  ({
    begin: vi.fn(async () => ({ started: true, action: null })),
    finish: vi.fn(async () => ({ action: null })),
    dismiss: vi.fn(),
    markUndone: vi.fn(),
  }) as unknown as ChatRpc

const finishOf = (r: ChatRpc) => (r as unknown as { finish: ReturnType<typeof vi.fn> }).finish
const writes = (d: ReturnType<typeof deps>) => Object.values(d).reduce((n, f) => n + f.mock.calls.length, 0)
const mod = (kind: ActionKind) => moduleFor(kind)!
const text = (kind: ActionKind, params: Record<string, unknown>, data: LiveData, over = {}) => JSON.stringify(mod(kind).view(envelope(kind, params, over), data))

const claimParams = { expense_id: 'e1', lines: [{ line_item_id: 'ramen', quantity: 1 }, { line_item_id: 'beer', quantity: 1 }] }
const claimBasis = { my_quantities: { ramen: 0, beer: 0 } }

describe('claim my items', () => {
  it('shows the items and what I will owe, from the live receipt, never from the preview', () => {
    const t = text('claim_items', claimParams, live(), { preview: { receipt_title: 'IGNORED', lines: [{ line_item_id: 'ramen', name: 'Caviar' }] } })
    expect(t).toContain('1 × Ramen: £10.00')
    expect(t).toContain('1 × Beer: £3.33')
    expect(t).toContain('£13.33 on this receipt')
    expect(t).not.toContain('Caviar')
  })

  it('confirms with exactly one save, and Undo saves what I had before', async () => {
    const data = live()
    const { ctx, d } = mkCtx(data)
    const out = await confirmAction(envelope('claim_items', claimParams, { basis: claimBasis }), { rpc: rpc(), ctx })
    expect(out.kind).toBe('done')
    expect(writes(d)).toBe(1)
    expect(d.saveMyReceiptClaims).toHaveBeenCalledWith({ expenseId: 'e1', lineItemIds: ['ramen', 'beer'], claims: [{ line_item_id: 'ramen', quantity_claimed: 1 }, { line_item_id: 'beer', quantity_claimed: 1 }] })
    const after = live({ money: money(receipt({}, [{ user_id: ME, line_item_id: 'ramen', quantity_claimed: 1, amount_owed: 10 }, { user_id: ME, line_item_id: 'beer', quantity_claimed: 1, amount_owed: 3.33 }])) })
    const done = envelope('claim_items', claimParams, { status: 'done', finished_at: NOW.toISOString(), result: (out as { result: Record<string, unknown> }).result })
    expect(canUndo(done, NOW.getTime(), after)).toBe(true)
    expect(canUndo(done, NOW.getTime(), live())).toBe(false)
    const u = mkCtx(after)
    await mod('claim_items').undo!(done, u.ctx)
    expect(u.d.saveMyReceiptClaims).toHaveBeenCalledWith({ expenseId: 'e1', lineItemIds: ['ramen', 'beer'], claims: [] })
  })

  it.each([
    ['frozen', live({ frozen: true }), /frozen/],
    ['closed', live({ money: money(receipt({ claims_closed_at: '2026-11-17T00:00:00Z' })) }), /closed/],
    ['someone took the items', live({ money: money(receipt({}, [{ user_id: ANA, line_item_id: 'ramen', quantity_claimed: 2, amount_owed: 20 }])) }), /enough|much of Ramen/],
    ['my own quantity moved', live({ money: money(receipt({}, [{ user_id: ME, line_item_id: 'beer', quantity_claimed: 2, amount_owed: 6.67 }])) }), /has changed/],
    ['gone', live({ money: money(receipt({ id: 'other' })) }), /no longer there/],
  ])('is stale when %s, and nothing is written', async (_name, data, reason) => {
    const { ctx, d } = mkCtx(data)
    const out = await confirmAction(envelope('claim_items', claimParams, { basis: claimBasis }), { rpc: rpc(), ctx })
    expect(out.kind).toBe('stale')
    expect((out as { reason: string }).reason).toMatch(reason)
    expect(writes(d)).toBe(0)
  })
})

describe("I wasn't there", () => {
  const params = { expense_id: 'e1' }
  it('writes one reply and can be undone', async () => {
    const { ctx, d } = mkCtx(live())
    const out = await confirmAction(envelope('not_there', params, { basis: { previous_response: null } }), { rpc: rpc(), ctx })
    expect(out.kind).toBe('done')
    expect(writes(d)).toBe(1)
    expect(d.replyToReceipt).toHaveBeenCalledWith({ expenseId: 'e1', response: 'not_there', deadline: '2026-11-30T12:00:00Z' })
    const said = live({ money: money(receipt(), { responses: [{ expense_id: 'e1', user_id: ME, response: 'not_there' }] }) })
    const u = mkCtx(said)
    const done = envelope('not_there', params, { status: 'done', finished_at: NOW.toISOString(), result: { previous: null } })
    expect(canUndo(done, NOW.getTime(), said)).toBe(true)
    await mod('not_there').undo!(done, u.ctx)
    expect(u.d.replyToReceipt).toHaveBeenCalledWith({ expenseId: 'e1', response: null })
  })

  it('is stale once I hold an item or the deadline has passed', () => {
    const a = envelope('not_there', params, { basis: { previous_response: null } })
    expect(mod('not_there').recheck(a, live({ money: money(receipt({}, [{ user_id: ME, line_item_id: 'beer', quantity_claimed: 1, amount_owed: 3.33 }])) }))).toMatch(/Take those off/)
    expect(mod('not_there').recheck(a, live({ money: money(receipt({ claim_deadline: '2026-11-17T00:00:00Z' })) }))).toMatch(/passed/)
  })
})

describe('Are you coming?', () => {
  const params = { answer: 'in', status: 'confirmed', user_id: ME }
  const basis = { previous_status: 'pending', will_waitlist: true }
  const full = () => live({ trip: trip({ capacity_limit: 2 }), participants: participants({ confirmation_status: 'pending' }) })

  it('says truthfully that a full trip means the waitlist, with what saying yes commits to', () => {
    const t = text('rsvp', params, full())
    expect(t).toContain('The trip is full — you’ll join the waitlist.')
    expect(t).toContain("You stay responsible for your share of what's booked for you")
    expect(text('rsvp', params, live({ participants: participants({ confirmation_status: 'pending' }) }))).not.toContain('waitlist')
    expect(text('rsvp', { ...params, answer: 'out', status: 'cancelled' }, live())).toContain('cancels your place')
  })

  it('writes my reply once through the chooser’s function, and reports what was stored', async () => {
    const { ctx, d } = mkCtx(full())
    const action = envelope('rsvp', params, { basis })
    const out = await confirmAction(action, { rpc: rpc(), ctx })
    expect(out.kind).toBe('done')
    expect(writes(d)).toBe(1)
    expect(d.saveConfirmation).toHaveBeenCalledWith({ tripId: 't1', userId: ME, status: 'confirmed', note: null, conditionalType: 'none' })
    const done = envelope('rsvp', params, { basis, status: 'done', result: (out as { result: Record<string, unknown> }).result })
    expect(outcomeLine(done)).toBe((out as { doneText: string }).doneText)
    expect(outcomeLine(done)).toContain('waitlist')
    expect('undo' in mod('rsvp')).toBe(false)
  })

  it('is stale when the reply changed, a place went or came, or tracking was switched off', () => {
    const a = envelope('rsvp', params, { basis })
    expect(mod('rsvp').recheck(a, full())).toBeNull()
    expect(mod('rsvp').recheck(a, live({ participants: participants({ confirmation_status: 'declined' }) }))).toMatch(/changed/)
    expect(mod('rsvp').recheck(a, live({ participants: participants({ confirmation_status: 'pending' }) }))).toMatch(/place is free/)
    expect(mod('rsvp').recheck(a, live({ trip: trip({ confirmation_enabled: false }) }))).toMatch(/isn’t asking for replies/)
    expect(mod('rsvp').recheck(envelope('rsvp', { ...params, user_id: SAM }, { basis }), full())).toMatch(/different account/)
  })
})

describe('record a payment: already on record at confirm time', () => {
  const params = { direction: 'i_paid', other_user_id: SAM, amount_minor: 1000, currency: 'GBP', paid_on: '2026-11-17', method: 'Cash', note: null, client_id: '00000000-0000-4000-9000-00000000e002' }
  const existing = { id: 's0', status: 'marked_paid' as const, recorded_by: SAM, recorded_by_name: 'Sam', recorded_at: NOW.toISOString() }
  const refuse = (d: ReturnType<typeof deps>) => d.recordPayment.mockRejectedValueOnce(Object.assign(new Error('raw'), { hint: 'possible_duplicate', details: JSON.stringify(existing) }))
  const data = (status = 'marked_paid', age = 60_000) =>
    live({ money: money(receipt(), { settlements: [{ id: 's0', status, from_user_id: ME, to_user_id: SAM, amount: 10, currency: 'GBP', created_at: new Date(NOW.getTime() - age).toISOString() }] as never }) })

  const row = (over: Record<string, unknown> = {}) => ({ id: 's0', status: 'marked_paid', from_user_id: ME, to_user_id: SAM, amount: 10, currency: 'GBP', client_id: 'theirs', created_at: NOW.toISOString(), ...over })
  const theirs = row({ from_user_id: SAM, to_user_id: ME })
  const onServer = (d: ReturnType<typeof deps>, ...rows: unknown[]) => d.readPayments.mockResolvedValue(rows)
  const answered = (out: unknown) => (out as { existing: typeof existing & { gone?: boolean; over?: boolean } }).existing

  it('a payment recorded minutes ago does not stale the card: the database is asked and writes nothing', () => {
    expect(mod('record_payment').recheck(envelope('record_payment', params), data())).toBeNull()
    expect(mod('record_payment').recheck(envelope('record_payment', params), data('confirmed'))).toBeNull()
    expect(mod('record_payment').recheck(envelope('record_payment', params), data('marked_paid', 11 * 60_000))).toMatch(/already recorded/)
  })

  it('the refusal leaves the action open, and "the same one" closes it with nothing written', async () => {
    const { ctx, d } = mkCtx(data())
    refuse(d)
    onServer(d, row())
    const r = rpc()
    const action = envelope('record_payment', params)
    expect(await confirmAction(action, { rpc: r, ctx })).toEqual({ kind: 'duplicate', existing })
    expect(finishOf(r)).not.toHaveBeenCalled()
    const out = await resolveDuplicate(action, 'same', existing, { rpc: r, ctx })
    expect(out).toMatchObject({ kind: 'done', result: { settlement_id: 's0', replayed: true }, doneText: ALREADY_RECORDED })
    expect(d.recordPayment).toHaveBeenCalledTimes(1)
    expect(d.confirmPayment).not.toHaveBeenCalled()
    expect(finishOf(r)).toHaveBeenCalledTimes(1)
  })

  it('"the same one" from the receiver confirms the waiting payment', async () => {
    const { ctx, d } = mkCtx(data())
    const action = envelope('record_payment', { ...params, direction: 'they_paid' })
    onServer(d, theirs)
    const out = await resolveDuplicate(action, 'same', existing, { rpc: rpc(), ctx })
    expect(ctx.logActivity).toHaveBeenCalledTimes(1)
    expect(d.confirmPayment).toHaveBeenCalledWith(expect.anything(), 't1', 's0')
    expect(d.recordPayment).not.toHaveBeenCalled()
    expect(out).toMatchObject({ kind: 'done', doneText: 'Payment confirmed.' })
    expect(outcomeLine(envelope('record_payment', params, { status: 'done', result: (out as { result: Record<string, unknown> }).result }))).toBe('Payment confirmed.')
  })

  it('the card was left and the other person removed their record: "the same one" says so instead of claiming it is saved', async () => {
    const { ctx, d } = mkCtx(data())
    const r = rpc()
    d.readPayments.mockResolvedValue([])
    const out = await resolveDuplicate(envelope('record_payment', params), 'same', existing, { rpc: r, ctx })
    expect(out).toEqual({ kind: 'duplicate', existing: { ...existing, gone: true } })
    expect(finishOf(r)).not.toHaveBeenCalled()
    expect(d.recordPayment).not.toHaveBeenCalled()
  })

  it('"record it" once the other payment has gone records under the card’s id, still asking', async () => {
    const { ctx, d } = mkCtx(data())
    const action = envelope('record_payment', params)
    expect(await resolveDuplicate(action, 'record', { ...existing, gone: true } as typeof existing, { rpc: rpc(), ctx })).toMatchObject({ kind: 'done', doneText: 'Payment recorded.' })
    expect((d.recordPayment.mock.calls[0] as unknown[])[1]).toMatchObject({ clientId: params.client_id, askDuplicate: true })
  })

  it('a taken-back payment counts as gone; a failed read claims nothing', async () => {
    const { ctx, d } = mkCtx(data())
    const action = envelope('record_payment', params)
    onServer(d, row({ status: 'suggested' }))
    expect(answered(await resolveDuplicate(action, 'same', existing, { rpc: rpc(), ctx })).gone).toBe(true)
    d.readPayments.mockRejectedValue({ message: 'Failed to fetch' })
    expect(await resolveDuplicate(action, 'same', existing, { rpc: rpc(), ctx })).toMatchObject({ kind: 'duplicate', message: expect.stringMatching(/Couldn’t check/) })
  })

  it('"record anyway" saved but its reply lost, then "the same one": says two are on record', async () => {
    const { ctx, d } = mkCtx(data())
    onServer(d, row(), row({ id: 's1', client_id: '00000000-0000-4000-9000-00000000e003' }))
    const out = await resolveDuplicate(envelope('record_payment', params), 'same', existing, { rpc: rpc(), ctx })
    expect(out).toMatchObject({ kind: 'done', result: { settlement_id: 's1', second: true }, doneText: SECOND_SAVED })
    expect(outcomeLine(envelope('record_payment', params, { status: 'done', result: (out as { result: Record<string, unknown> }).result }))).toBe(SECOND_SAVED)
    // or tapped again: the replay is this card's own payment
    d.recordPayment.mockResolvedValueOnce({ id: 's1', status: 'marked_paid', replayed: true })
    expect(await resolveDuplicate(envelope('record_payment', params), 'anyway', existing, { rpc: rpc(), ctx })).toMatchObject({ kind: 'done', doneText: 'Payment recorded.' })
  })

  it('"record anyway" over what is owed says so, and the next tap records it', async () => {
    const { ctx, d } = mkCtx(data())
    d.recordPayment.mockRejectedValueOnce(Object.assign(new Error('raw'), { hint: 'over_debt', details: '{"owes_minor":0,"amount_minor":1000}' }))
    const action = envelope('record_payment', params)
    const first = await resolveDuplicate(action, 'anyway', existing, { rpc: rpc(), ctx })
    expect(first).toMatchObject({ kind: 'duplicate', existing: { over: true }, message: expect.stringMatching(/Record it anyway if it is right/) })
    expect((await resolveDuplicate(action, 'anyway', answered(first), { rpc: rpc(), ctx })).kind).toBe('done')
    const sent = d.recordPayment.mock.calls.map((c) => (c as unknown[])[1] as { confirmOver?: boolean })
    expect(sent.map((s) => !!s.confirmOver)).toEqual([false, true])
  })

  it('no activity line when it turns out to be confirmed already', async () => {
    const { ctx, d } = mkCtx(data())
    const action = envelope('record_payment', { ...params, direction: 'they_paid' })
    onServer(d, { ...theirs, status: 'confirmed' })
    expect(await resolveDuplicate(action, 'same', existing, { rpc: rpc(), ctx })).toMatchObject({ kind: 'done', doneText: ALREADY_RECORDED })
    expect(d.confirmPayment).not.toHaveBeenCalled()
    onServer(d, theirs)
    d.confirmPayment.mockResolvedValueOnce(false as never)
    await resolveDuplicate(action, 'same', existing, { rpc: rpc(), ctx })
    expect(ctx.logActivity).not.toHaveBeenCalled()
  })

  it('"it went through" on another device is closed as done only for what is on record', async () => {
    const { ctx, d } = mkCtx(data())
    const action = envelope('record_payment', params, { status: 'executing' })
    const r = rpc()
    await expect(resolveStuck(action, true, r, ctx)).rejects.toThrow(NOT_ON_RECORD)
    onServer(d, row({ created_at: '2026-10-01T00:00:00Z' })) // an old one of the same amount is not this one
    await expect(resolveStuck(action, true, r, ctx)).rejects.toThrow(NOT_ON_RECORD)
    expect(finishOf(r)).not.toHaveBeenCalled()
    onServer(d, row())
    await resolveStuck(action, true, r, ctx)
    expect(finishOf(r)).toHaveBeenLastCalledWith(action.id, true, { settlement_id: 's0', status: 'marked_paid', replayed: true, confirmed_by_person: true })
    onServer(d, row({ client_id: params.client_id }))
    await resolveStuck(action, true, r, ctx)
    expect(finishOf(r)).toHaveBeenLastCalledWith(action.id, true, { settlement_id: 's0', status: 'marked_paid', confirmed_by_person: true })
  })

  it('a slow device clock does not get past "already recorded": the server’s start time is used', async () => {
    const slow = new Date(NOW.getTime() - 60 * 60_000)
    const { ctx, d } = mkCtx({ ...data('marked_paid', 65 * 60_000), now: slow })
    const action = envelope('record_payment', params)
    expect(mod('record_payment').recheck(action, ctx.live())).toBeNull() // the slow clock thinks it was just now
    const r = rpc()
    ;(r.begin as ReturnType<typeof vi.fn>).mockResolvedValue({ started: true, action: { ...action, status: 'executing', started_at: NOW.toISOString() } })
    expect(await confirmAction(action, { rpc: r, ctx })).toMatchObject({ kind: 'failed', message: expect.stringMatching(/already recorded/) })
    expect(d.recordPayment).not.toHaveBeenCalled()
    expect(finishOf(r)).toHaveBeenCalledWith(action.id, false, null, expect.stringMatching(/already recorded/))
  })

  it('a deleted member is refused outright, unless the payment settles what is left', () => {
    const roster = data().roster.map((x) => (x.user_id === SAM ? { ...x, active: false, deleted: true } : x))
    expect(mod('record_payment').recheck(envelope('record_payment', params), { ...data(), roster })).toBe(DELETED_REFUSAL)
    const owing = live({ roster, money: money(receipt({}, [{ user_id: ME, line_item_id: 'ramen', quantity_claimed: 1, amount_owed: 10 }])) })
    expect(mod('record_payment').recheck(envelope('record_payment', params), owing)).toBeNull()
  })

  it('"record anyway" writes under its own id without asking; a failure keeps the question', async () => {
    const { ctx, d } = mkCtx(data())
    d.recordPayment.mockRejectedValueOnce(Object.assign(new Error('raw'), { hint: 'frozen' }))
    const r = rpc()
    const action = envelope('record_payment', params)
    expect(await resolveDuplicate(action, 'anyway', existing, { rpc: r, ctx })).toMatchObject({ kind: 'duplicate', message: expect.stringMatching(/frozen/) })
    expect(finishOf(r)).not.toHaveBeenCalled()
    expect((await resolveDuplicate(action, 'anyway', existing, { rpc: r, ctx })).kind).toBe('done')
    const sent = d.recordPayment.mock.calls.map((c) => (c as unknown[])[1] as { clientId: string; askDuplicate: boolean })
    expect(sent.map((s) => s.askDuplicate)).toEqual([false, false])
    expect(sent[0].clientId).toBe('00000000-0000-4000-9000-00000000e003')
    expect(sent[1].clientId).toBe(sent[0].clientId)
  })
})

describe('record a payment', () => {
  const params = { direction: 'i_paid', other_user_id: SAM, amount_minor: 1000, currency: 'GBP', paid_on: '2026-11-17', method: 'Cash', note: null, client_id: 'cid-1' }
  const owing = () => live({ money: money(receipt({}, [{ user_id: ME, line_item_id: 'ramen', quantity_claimed: 1, amount_owed: 10 }])) })

  it('says who is emailed to confirm, and records once with the card’s id', async () => {
    expect(text('record_payment', params, owing())).toContain('We\'ll email Sam to ask them to confirm')
    expect(text('record_payment', { ...params, direction: 'they_paid' }, owing())).toContain('counts straight away')
    const { ctx, d } = mkCtx(owing())
    const out = await confirmAction(envelope('record_payment', params), { rpc: rpc(), ctx })
    expect(out.kind).toBe('done')
    expect(writes(d)).toBe(1)
    expect((d.recordPayment.mock.calls[0] as unknown[])[1]).toEqual({ tripId: 't1', toUserId: SAM, fromUserId: null, amountMajor: 10, note: null, method: 'Cash', paidOn: '2026-11-17', clientId: 'cid-1', askDuplicate: true, gate: expect.anything() })
  })

  it('offers Undo while it can still be removed', () => {
    const done = envelope('record_payment', params, { status: 'done', finished_at: NOW.toISOString(), result: { settlement_id: 's1' } })
    const at = (status: string) => live({ money: money(receipt(), { settlements: [{ id: 's1', status, from_user_id: ME, to_user_id: SAM, amount: 10, currency: 'GBP' }] as never }) })
    expect(canUndo(done, NOW.getTime(), at('marked_paid'))).toBe(true)
    expect(canUndo(done, NOW.getTime(), at('confirmed'))).toBe(false)
    expect(canUndo(done, NOW.getTime(), live())).toBe(false)
  })

  it('is stale when frozen, already recorded, or more than is now owed', () => {
    const a = envelope('record_payment', params)
    expect(mod('record_payment').recheck(a, owing())).toBeNull()
    expect(mod('record_payment').recheck(a, live({ frozen: true }))).toMatch(/frozen/)
    expect(mod('record_payment').recheck(a, live())).toMatch(/more than is owed/)
    const waiting = live({ money: money(receipt(), { settlements: [{ id: 's0', status: 'marked_paid', from_user_id: ME, to_user_id: SAM, amount: 10, currency: 'GBP' }] as never }) })
    expect(mod('record_payment').recheck(a, waiting)).toMatch(/already recorded/)
  })

  it('turns a database refusal into plain words', async () => {
    const d = deps()
    d.recordPayment.mockRejectedValueOnce(Object.assign(new Error('raw'), { hint: 'frozen' }))
    const out = await confirmAction(envelope('record_payment', params), { rpc: rpc(), ctx: mkCtx(owing(), d).ctx })
    expect(out.kind).toBe('failed')
    expect((out as { message: string }).message).toContain('Balances are frozen')
  })
})

describe('edit my to-do', () => {
  const row = { id: 'a1', title: 'Book the ferry', completed_at: null, assigned_to: ME, created_by: ME, notes: 'keep me', deadline_kind: 'fixed', due_date: '2026-11-20', section_id: null, trip_action_completions: [] }
  const data = (over: Record<string, unknown> = {}) => live({ actions: [{ ...row, ...over }] as unknown as LiveData['actions'] })
  const params = { source: 'action', id: 'a1', title: null, due: 'date', due_date: '2026-11-22' }
  const basis = { title: 'Book the ferry', due_date: '2026-11-20', before_trip: false }

  it('saves the edit form’s columns once, keeping the notes, and Undo puts the old date back', async () => {
    expect(text('edit_todo', params, data())).toContain('(was ')
    const { ctx, d } = mkCtx(data())
    const out = await confirmAction(envelope('edit_todo', params, { basis }), { rpc: rpc(), ctx })
    expect(out.kind).toBe('done')
    expect(writes(d)).toBe(1)
    expect(d.updateTodo).toHaveBeenCalledWith({ id: 'a1', update: { title: 'Book the ferry', notes: 'keep me', assigned_to: ME, deadline_kind: 'fixed', due_date: '2026-11-22', section_id: null } })
    const done = envelope('edit_todo', params, { requires: 'tap', status: 'done', finished_at: NOW.toISOString(), result: (out as { result: Record<string, unknown> }).result })
    const after = data({ due_date: '2026-11-22' })
    expect(canUndo(done, NOW.getTime(), after)).toBe(true)
    expect(canUndo(done, NOW.getTime(), data())).toBe(false)
    const u = mkCtx(after)
    await mod('edit_todo').undo!(done, u.ctx)
    expect((u.d.updateTodo.mock.calls[0] as unknown as [{ update: { due_date: string } }])[0].update.due_date).toBe('2026-11-20')
  })

  it('renames a bring item through its own write', async () => {
    const bring = live({ checklists: [{ id: 'c1', title: 'Sunscreen', assigned_to: ME, created_by: ME, done: false }] as unknown as LiveData['checklists'] })
    const { ctx, d } = mkCtx(bring)
    await confirmAction(envelope('edit_todo', { source: 'checklist', id: 'c1', title: 'Sun cream', due: 'keep', due_date: null }, { basis: { title: 'Sunscreen' } }), { rpc: rpc(), ctx })
    expect(d.updateChecklistItem).toHaveBeenCalledWith({ id: 'c1', update: { title: 'Sun cream', assigned_to: ME } })
    expect(writes(d)).toBe(1)
  })

  it('is stale when it changed, is gone, is not mine or the trip finished', () => {
    const a = envelope('edit_todo', params, { basis })
    expect(mod('edit_todo').recheck(a, data({ due_date: '2026-11-21' }))).toMatch(/changed/)
    expect(mod('edit_todo').recheck(a, live({ actions: [] }))).toMatch(/no longer/)
    expect(mod('edit_todo').recheck(a, data({ created_by: SAM, assigned_to: SAM }))).toMatch(/can’t edit/)
    expect(mod('edit_todo').recheck(a, live({ finished: true }))).toMatch(/finished/)
  })
})

describe('a card with unreadable params never runs', () => {
  it.each(['claim_items', 'not_there', 'rsvp', 'record_payment', 'edit_todo'] as const)('%s', async (kind) => {
    const { ctx, d } = mkCtx(live())
    expect((await confirmAction(envelope(kind, { nonsense: true }), { rpc: rpc(), ctx })).kind).toBe('invalid')
    expect(writes(d)).toBe(0)
  })
})

// Two cards for one thing (the same request sent twice) and two taps at the same moment: one change, and the second says why.
describe('a second card for the same thing writes nothing', () => {
  const finished = (kind: ActionKind, params: Record<string, unknown>, result: Record<string, unknown>) => envelope(kind, params, { status: 'done', finished_at: NOW.toISOString(), result })

  async function stale(kind: ActionKind, params: Record<string, unknown>, basis: Record<string, unknown>, after: LiveData, reason: RegExp) {
    const { ctx, d } = mkCtx(after)
    const out = await confirmAction(envelope(kind, params, { id: 'second', basis }), { rpc: rpc(), ctx })
    expect(out.kind).toBe('stale')
    expect((out as { reason: string }).reason).toMatch(reason)
    expect(writes(d)).toBe(0)
  }

  /** Both cards read the same live data before either writes. */
  async function together(kind: ActionKind, params: Record<string, unknown>, basis: Record<string, unknown>, data: LiveData, d = deps()) {
    const run = (id: string) => confirmAction(envelope(kind, params, { id, basis }), { rpc: rpc(), ctx: mkCtx(data, d).ctx })
    return { out: await Promise.all([run('one'), run('two')]), d }
  }

  const theyPaid = { direction: 'they_paid', other_user_id: SAM, amount_minor: 4000, currency: 'GBP', paid_on: '2026-11-17', method: null, note: null, client_id: 'cid-2' }
  /** Sam owes me £100. */
  const samOwes = (settlements: unknown[] = []) =>
    live({ money: money(receipt({ paid_by: ME, amount: 100 }, [{ user_id: SAM, line_item_id: 'ramen', quantity_claimed: 2, amount_owed: 100 }]), { settlements: settlements as never }) })
  const recorded = { id: 's1', status: 'confirmed', from_user_id: SAM, to_user_id: ME, amount: 40, currency: 'GBP' }

  it('"Sam paid me £40" twice: the second card says it is already recorded, though £40 is still under what is owed', async () => {
    const basis = { owes_minor: 10000, seen_payment_ids: [] }
    expect(mod('record_payment').recheck(envelope('record_payment', theyPaid, { basis }), samOwes())).toBeNull()
    await stale('record_payment', theyPaid, basis, samOwes([recorded]), /already recorded/)
    // A card made after that payment was on record is a second payment, and may run.
    expect(mod('record_payment').recheck(envelope('record_payment', theyPaid, { basis: { seen_payment_ids: ['s1'] } }), samOwes([recorded]))).toBeNull()
  })

  it('two payment cards confirmed at once: the database keeps one row per id, and the loser says so and offers no Undo', async () => {
    const rows = new Map<string, string>()
    const d = deps()
    d.recordPayment.mockImplementation((async (_q: unknown, args: { clientId: string }) => {
      const replayed = rows.has(args.clientId)
      if (!replayed) rows.set(args.clientId, 's1')
      return { id: 's1', status: 'confirmed', replayed }
    }) as never)
    const { out } = await together('record_payment', theyPaid, { seen_payment_ids: [] }, samOwes(), d)
    expect(rows.size).toBe(1)
    const texts = out.map((o) => (o as { doneText: string }).doneText).sort()
    expect(texts).toEqual(['Payment recorded.', 'That payment is already recorded, so nothing new was added.'])
    const loser = finished('record_payment', theyPaid, { settlement_id: 's1', replayed: true })
    expect(outcomeLine(loser)).toMatch(/already recorded/)
    expect(canUndo(loser, NOW.getTime(), samOwes([recorded]))).toBe(false)
  })

  it('claim, "I wasn’t there", RSVP and to-do change: once it is so, the second card says it is', async () => {
    const claimed = live({ money: money(receipt({}, [{ user_id: ME, line_item_id: 'ramen', quantity_claimed: 1, amount_owed: 10 }, { user_id: ME, line_item_id: 'beer', quantity_claimed: 1, amount_owed: 3.33 }])) })
    await stale('claim_items', claimParams, claimBasis, claimed, /already saved/)
    const said = live({ money: money(receipt(), { responses: [{ expense_id: 'e1', user_id: ME, response: 'not_there' }] as never }) })
    await stale('not_there', { expense_id: 'e1' }, { previous_response: null }, said, /already said/)
    await stale('rsvp', { answer: 'out', status: 'declined', user_id: ME }, { previous_status: 'pending' }, live({ participants: participants({ confirmation_status: 'declined' }) }), /already saved/)
    await stale('rsvp', { answer: 'in', status: 'confirmed', user_id: ME }, { previous_status: 'pending', will_waitlist: true }, live({ participants: participants({ confirmation_status: 'waitlist' }) }), /already saved/)
    const moved = live({ actions: [{ id: 'a1', title: 'Book the ferry', assigned_to: ME, created_by: ME, deadline_kind: 'fixed', due_date: '2026-11-22', trip_action_completions: [] }] as unknown as LiveData['actions'] })
    await stale('edit_todo', { source: 'action', id: 'a1', title: null, due: 'date', due_date: '2026-11-22' }, { title: 'Book the ferry', due_date: '2026-11-20', before_trip: false }, moved, /already been made/)
  })

  // These writes set a value rather than add one, so two at the same moment leave the same result as one.
  it('two cards confirmed at once send the identical write', async () => {
    const todo = live({ actions: [{ id: 'a1', title: 'Book the ferry', notes: null, assigned_to: ME, created_by: ME, deadline_kind: 'fixed', due_date: '2026-11-20', section_id: null, trip_action_completions: [] }] as unknown as LiveData['actions'] })
    const cases: Array<[ActionKind, Record<string, unknown>, Record<string, unknown>, LiveData, keyof ReturnType<typeof deps>]> = [
      ['claim_items', claimParams, claimBasis, live(), 'saveMyReceiptClaims'],
      ['not_there', { expense_id: 'e1' }, { previous_response: null }, live(), 'replyToReceipt'],
      ['rsvp', { answer: 'out', status: 'cancelled', user_id: ME }, { previous_status: 'confirmed' }, live(), 'saveConfirmation'],
      ['edit_todo', { source: 'action', id: 'a1', title: null, due: 'date', due_date: '2026-11-22' }, { title: 'Book the ferry', due_date: '2026-11-20', before_trip: false }, todo, 'updateTodo'],
    ]
    for (const [kind, params, basis, data, write] of cases) {
      const { d } = await together(kind, params, basis, data)
      const calls = d[write].mock.calls as unknown[][]
      expect(calls).toHaveLength(2)
      expect(calls[1]).toEqual(calls[0])
    }
  })

  it('one card tapped twice at once writes once', async () => {
    const { ctx, d } = mkCtx(samOwes())
    const action = envelope('record_payment', theyPaid)
    const out = await Promise.all([confirmAction(action, { rpc: rpc(), ctx }), confirmAction(action, { rpc: rpc(), ctx })])
    expect(out.map((o) => o.kind).sort()).toEqual(['busy', 'done'])
    expect(writes(d)).toBe(1)
  })
})

describe('an archived trip', () => {
  it('refuses Confirm on a card made before it was archived, writes nothing and never begins it', async () => {
    const { ctx, d } = mkCtx(live({ archived: true }))
    const begin = vi.fn()
    const out = await confirmAction(envelope('claim_items', claimParams, { basis: claimBasis }), { rpc: { ...rpc(), begin }, ctx })
    expect(out).toEqual({ kind: 'stale', reason: 'This trip is archived, so it can’t be changed.' })
    expect(writes(d)).toBe(0)
    expect(begin).not.toHaveBeenCalled()
  })

  it('offers no Undo', () => {
    const done = envelope('claim_items', claimParams, { status: 'done', finished_at: NOW.toISOString(), requires: 'tap', result: { before: [] } })
    expect(canUndo(done, NOW.getTime(), live({ archived: true }))).toBe(false)
  })

  it('names a to-do that has gone, never "a to-do"', () => {
    const t = text('edit_todo', { source: 'action', id: 'gone', title: null, due: 'none', due_date: null }, live(), { basis: { title: 'Book the hut' }, preview: {} })
    expect(t).toContain('Book the hut')
    expect(t).not.toContain('"value":"a to-do"')
  })
})
