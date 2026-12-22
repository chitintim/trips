/** The second set of actions: what the card says (from params and live data), the one write on confirm, Undo and stale cards. */
import { describe, expect, it, vi } from 'vitest'

vi.mock('../../../lib/supabase', () => ({ supabase: {} }))

import { moduleFor } from './index'
import { canUndo, confirmAction, outcomeLine } from '../lib/confirmFlow'
import type { ChatRpc } from '../lib/chatApi'
import type { ChatDeps } from './deps'
import type { ExecCtx, LiveData } from './types'
import { ANA, ME, SAM, envelope, liveFixture } from '../lib/chatFixtures'
import type { ActionKind } from '../lib/payload'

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
    expect(t).toContain('non-refundable')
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
    expect(mod('rsvp').recheck(a, live({ trip: trip({ confirmation_enabled: false }) }))).toMatch(/no longer tracks/)
    expect(mod('rsvp').recheck(envelope('rsvp', { ...params, user_id: SAM }, { basis }), full())).toMatch(/different account/)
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
    expect((d.recordPayment.mock.calls[0] as unknown[])[1]).toEqual({ tripId: 't1', toUserId: SAM, fromUserId: null, amountMajor: 10, note: null, method: 'Cash', paidOn: '2026-11-17', clientId: 'cid-1' })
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
    expect(text('edit_todo', params, data())).toContain('→')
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
