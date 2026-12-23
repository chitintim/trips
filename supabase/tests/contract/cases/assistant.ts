/** The trip assistant: every kind of card it can confirm (run with the real shared functions), Undo, its bookkeeping, and the older "proposal" actions. */
import { describe, expect, it } from 'vitest'
import { moduleFor } from '../../../../src/features/chat/actions'
import { defaultDeps } from '../../../../src/features/chat/actions/deps'
import type { ExecCtx } from '../../../../src/features/chat/actions/types'
import type { ActionKind, ChatActionEnvelope } from '../../../../src/features/chat/lib/payload'
import { makeChatRpc, markChatSeen, startNewChat } from '../../../../src/features/chat/lib/chatApi'
import { fetchAdminChatSettings, fetchChatAvailability, setAdminChatSettings, setTripChatSettings } from '../../../../src/features/chat/lib/chatSettings'
import { applyAction, undoCreatedEntity, type CreatedEntityRef } from '../../../../src/features/chat/lib/applyProposal'
import { claimProposalAction, recordProposalCreated, releaseProposalAction } from '../../../../src/features/chat/lib/proposalClaims'
import { buildAutoApplyActivity, buildProposalApproved } from '../../../../src/features/chat/lib/autoApplyRows'
import { useUpdateProposalStatus } from '../../../../src/lib/queries/useProposals'
import { recordPayment } from '../../../../src/lib/queries/useRecordPayment'
import { ADMIN, ANNA, BEN, CAT, ORG, iso, one, sb, seedTrip, uuid } from '../world'
import { mutate, queryClient } from '../harness'
import { liveOf } from '../live'
import { addItemised, addPlain } from './money'
import { question } from './planning'

async function ctxFor(trip: string, userId: string): Promise<ExecCtx> {
  sb.signIn(userId)
  let live = await liveOf(trip, userId)
  return {
    tripId: trip, userId, queryClient: queryClient(), live: () => live,
    refresh: async () => { live = await liveOf(trip, userId) },
    logActivity: () => undefined, deps: defaultDeps, now: () => new Date(),
  }
}

/** Confirm a card (and, where the card offers it, Undo it). */
async function confirm(trip: string, userId: string, kind: ActionKind, params: Record<string, unknown>, undo = false) {
  const ctx = await ctxFor(trip, userId)
  const mod = moduleFor(kind)!
  expect(mod.validate(params)).toBe(true)
  const action = { id: uuid(), kind, params, preview: {}, basis: {}, status: 'proposed', result: null, created_at: new Date().toISOString() } as unknown as ChatActionEnvelope
  const out = await mod.execute(action, ctx).catch((e: Error) => { throw new Error(`${kind} ${JSON.stringify(params)}: ${e.message}`) })
  if (undo && mod.undo) {
    await ctx.refresh()
    await mod.undo({ ...action, status: 'done', result: out.result }, ctx)
  }
  return out
}

describe('assistant cards', () => {
  it('adds, edits, ticks, claims and undoes to-dos', async () => {
    const trip = await seedTrip()
    for (const mode of ['everyone', 'person', 'anyone'] as const) {
      await confirm(trip, ANNA, 'add_todo', { title: `T ${mode}`, notes: null, mode, person_id: mode === 'person' ? ANNA : null, before_trip: false, due_date: iso(9), section_id: null }, mode === 'everyone')
    }
    await confirm(trip, ANNA, 'add_todo', { title: 'Keep', notes: 'n', mode: 'anyone', person_id: null, before_trip: true, due_date: null, section_id: null })
    const { id } = await one<{ id: string }>(`select id from public.trip_actions where trip_id = $1 and title = 'Keep'`, [trip])
    await confirm(trip, ANNA, 'edit_todo', { source: 'action', id, title: 'Kept', due: 'date', due_date: iso(12) }, true)
    for (const [op, anyone] of [['claim', true], ['tick', true], ['untick', true], ['give_back', true]] as const) {
      await confirm(trip, BEN, 'tick_todo', { source: 'action', id, op, user_id: BEN, is_group_action: false, anyone }, op === 'tick')
    }
    await confirm(trip, ANNA, 'add_todo', { title: 'All', notes: null, mode: 'everyone', person_id: null, before_trip: true, due_date: null, section_id: null })
    const all = await one<{ id: string }>(`select id from public.trip_actions where trip_id = $1 and title = 'All'`, [trip])
    await confirm(trip, BEN, 'tick_todo', { source: 'action', id: all.id, op: 'tick', user_id: BEN, is_group_action: true, anyone: false }, true)
    sb.signIn(ANNA)
    await sb.from('trip_checklists').insert({ id: uuid(), trip_id: trip, title: 'Bring', created_by: ANNA })
    const item = await one<{ id: string }>(`select id from public.trip_checklists where trip_id = $1`, [trip])
    await confirm(trip, ANNA, 'edit_todo', { source: 'checklist', id: item.id, title: 'Bring more', due: 'keep', due_date: null }, true)
    for (const op of ['claim', 'tick', 'untick', 'give_back'] as const) {
      await confirm(trip, BEN, 'tick_todo', { source: 'checklist', id: item.id, op, user_id: BEN, is_group_action: false, anyone: true }, op === 'tick')
      if (op === 'tick') await confirm(trip, BEN, 'tick_todo', { source: 'checklist', id: item.id, op: 'tick', user_id: BEN, is_group_action: false, anyone: true })
    }
  })

  it('answers, asks a question, adds and suggests options', async () => {
    const trip = await seedTrip()
    const q = await question(trip)
    const [a] = await sb.admin<{ id: string }>(`select id from public.options where section_id = $1`, [q])
    await confirm(trip, ANNA, 'answer', { section_id: q, op: 'pick', mode: 'single', option_ids: [a.id], answer_actions: [{ type: 'pick', optionId: a.id }] }, true)
    await confirm(trip, ORG, 'create_question', { title: 'Where to eat?', shape: 'vote', method: 'ranked', answer_by: new Date(Date.now() + 5 * 86_400_000).toISOString(), hide_results: true, currency: 'GBP', price_basis: 'each', options: [{ title: 'A', note: null, price: '10' }, { title: 'B', note: 'x', price: null }], section_type: 'activities' })
    await confirm(trip, ORG, 'add_option', { section_id: q, shape: 'vote', title: 'Four', note: 'n', price: '12', currency: 'GBP', price_basis: 'each' })
    await confirm(trip, ANNA, 'suggest_option', { section_id: q, idea: false, title: 'Five', note: 'n', link: 'https://example.invalid/5' })
    await confirm(trip, ANNA, 'suggest_option', { section_id: null, idea: true, title: 'Six', note: null, link: null })
  })

  it('adds an expense, sets travel, adds to the plan', async () => {
    const trip = await seedTrip()
    await confirm(trip, ANNA, 'add_expense', { description: 'Taxi', amount_minor: 3000, currency: 'GBP', exponent: 2, paid_by: ANNA, payment_date: iso(0), category: 'transport', split_mode: 'equal', base_currency: 'GBP', splits: [{ user_id: ANNA, amount_minor: 1500 }, { user_id: BEN, amount_minor: 1500 }] })
    await confirm(trip, ANNA, 'add_expense', { description: 'Tea', amount_minor: 500, currency: 'GBP', exponent: 2, paid_by: BEN, payment_date: iso(0), category: 'food', split_mode: 'custom', base_currency: 'GBP', splits: [{ user_id: ANNA, amount_minor: 400 }, { user_id: BEN, amount_minor: 100 }] })
    const travel = { direction: 'arrival', leg: 'main', date: iso(40), id: null, title: null, time: '09:00', flight_ref: 'BA1', airport_code: 'OPO', set_off_date: null, set_off_time: null, home_date: null, home_time: null, replaces_event_id: null }
    await confirm(trip, ANNA, 'set_travel', travel, true)
    await confirm(trip, ANNA, 'set_travel', travel)
    await confirm(trip, ANNA, 'add_plan_item', { title: 'Run', date: iso(41), start_time: '07:00', end_time: '08:00', for: 'me', notes: null }, true)
    await confirm(trip, ORG, 'add_plan_item', { title: 'Tour', date: iso(41), start_time: null, end_time: null, for: 'everyone', notes: 'n' }, true)
  })

  it('claims receipt items, says "not there", replies, records a payment', async () => {
    const trip = await seedTrip()
    sb.signIn(ANNA)
    const made = await addItemised(trip)
    await addPlain(trip) // BEN owes ANNA 20, so there is something to pay
    await sb.admin(`update public.expenses set claims_sent_at = now(), claim_deadline = now() + interval '2 days' where id = $1`, [made.id])
    const [pizza] = await sb.admin<{ id: string }>(`select id from public.expense_line_items where expense_id = $1 order by line_number`, [made.id])
    await confirm(trip, BEN, 'claim_items', { expense_id: made.id, lines: [{ line_item_id: pizza.id, quantity: 1 }] }, true)
    await confirm(trip, CAT, 'not_there', { expense_id: made.id }, true)
    await sb.admin(`update public.trips set confirmation_enabled = true where id = $1`, [trip])
    for (const [answer, status] of [['in', 'confirmed'], ['maybe', 'interested'], ['out', 'declined']] as const) {
      await confirm(trip, CAT, 'rsvp', { answer, status, user_id: CAT })
    }
    const pay = { direction: 'i_paid', other_user_id: ANNA, amount_minor: 1000, currency: 'GBP', paid_on: iso(0), method: 'Cash', note: null, client_id: uuid() }
    await confirm(trip, BEN, 'record_payment', pay, true)
    await confirm(trip, ANNA, 'record_payment', { ...pay, direction: 'they_paid', other_user_id: BEN, client_id: uuid() }, true)
    // "the same one": the receiver confirms what the payer had recorded
    sb.signIn(BEN)
    const existing = await recordPayment({ tripId: trip, toUserId: ANNA, amountMajor: 7, clientId: uuid() })
    const mod = moduleFor('record_payment')!
    const ctx = await ctxFor(trip, ANNA)
    const params = { ...pay, direction: 'they_paid', other_user_id: BEN, amount_minor: 700, client_id: uuid() }
    await mod.resolveDuplicate!({ id: uuid(), params } as never, ctx, 'same', { id: existing.id } as never)
    expect((await one<{ status: string }>(`select status from public.settlements where id = $1`, [existing.id])).status).toBe('confirmed')
  })

  it('keeps its own books and settings', async () => {
    const trip = await seedTrip()
    const card = async () => (await one<{ id: string }>(
      `insert into public.chat_actions(trip_id, user_id, turn_id, kind, params, preview, basis, requires) values ($1, $2, gen_random_uuid(), 'add_todo', '{}', '{}', '{}', 'tap') returning id`, [trip, ANNA])).id
    const one1 = await card()
    const two = await card()
    sb.signIn(ANNA)
    const rpc = makeChatRpc(sb as never)
    await rpc.begin(one1)
    await rpc.finish(one1, true, { created_id: uuid() })
    await rpc.markUndone!(one1)
    await rpc.dismiss(two)
    await rpc.markEdited(await card(), { note: 'x' })
    await startNewChat(trip, sb as never)
    await markChatSeen(trip, sb as never)
    expect(await fetchChatAvailability(trip)).not.toBeNull()
    sb.signIn(ORG)
    await setTripChatSettings(trip, { chat: 'off' })
    await setTripChatSettings(trip, { actions: 'inherit', chat: 'inherit' })
    sb.signIn(ADMIN)
    const before = await fetchAdminChatSettings()
    await setAdminChatSettings({ mode: before.mode })
    await setAdminChatSettings({ actionsScope: before.actionsScope })
  })

  it('applies every kind of proposed change, claims each once, and undoes', async () => {
    const trip = await seedTrip()
    const q = await question(trip)
    const q2 = await question(trip)
    const [o1, o2] = await sb.admin<{ id: string }>(`select id from public.options where section_id = $1`, [q])
    sb.signIn(ORG)
    const proposal = (await one<{ id: string }>(`insert into public.ai_proposals(trip_id, created_by, actions) values ($1, $2, '[]') returning id`, [trip, ORG])).id
    expect(await claimProposalAction(proposal, 'a')).toBe('claimed')
    await releaseProposalAction(proposal, 'a')
    expect(await claimProposalAction(proposal, 'a')).toBe('claimed')
    await recordProposalCreated(proposal, 'a', uuid())
    const ctx = { tripId: trip, userId: ORG, baseCurrency: 'GBP' }
    const apply = (a: Record<string, unknown>) => applyAction({ idempotency_key: uuid(), ...a } as never, ctx)
    const made: CreatedEntityRef[] = []
    for (const a of [
      { type: 'create_event', title: 'E', event_date: iso(41), start_time: '10:00' },
      { type: 'create_option', section_id: q, title: 'N', price: 5, currency: 'GBP', price_type: 'per_person_fixed' },
      { type: 'create_booking_draft', title: 'B', amount: 10, option_id: o1.id, booking_date: iso(41) },
      { type: 'create_expense_draft', description: 'X', amount: 10, currency: 'GBP', participant_ids: [ORG, ANNA] },
      { type: 'create_section', title: 'S', section_type: 'activities', decision_shape: 'vote' },
    ]) made.push((await apply(a))!)
    const [event, option, booking] = made
    await apply({ type: 'update_event', event_id: event.id, title: 'E2', start_time: null, location: 'L' })
    await apply({ type: 'update_option', option_id: option.id, title: 'N2', price: 6, metadata_patch: { grid_row: 'a' } })
    await apply({ type: 'update_section', section_id: q, title: 'S2', description: null, vote_deadline: new Date(Date.now() + 86_400_000).toISOString(), metadata_patch: { cost_scope: 'opt_in' } })
    await apply({ type: 'move_option', option_id: o2.id, to_section_id: q2 })
    await apply({ type: 'delete_request', entity_type: 'option', entity_id: o2.id })
    await apply({ type: 'delete_request', entity_type: 'booking', entity_id: booking.id })
    await apply({ type: 'delete_request', entity_type: 'event', entity_id: event.id })
    sb.signIn(ANNA)
    const mine = await addPlain(trip)
    sb.signIn(ORG)
    await sb.from('trip_checklists').insert({ id: uuid(), trip_id: trip, title: 'Old', created_by: ORG })
    const item = await one<{ id: string }>(`select id from public.trip_checklists where trip_id = $1`, [trip])
    await apply({ type: 'delete_request', entity_type: 'checklist_item', entity_id: item.id })
    await apply({ type: 'delete_request', entity_type: 'expense', entity_id: mine.id })
    for (const ref of [made[1], made[3], made[4]]) await undoCreatedEntity(ref)
    await mutate(() => useUpdateProposalStatus(trip), { id: proposal, status: 'approved', reviewedBy: ORG, appliedAt: new Date().toISOString() })
    // the share page, after applying one by itself
    expect((await sb.from('ai_proposals').update(buildProposalApproved(ORG)).eq('id', proposal)).error).toBeNull()
    expect((await sb.from('activity_feed').insert(buildAutoApplyActivity(trip, ORG, proposal, 'Added'))).error).toBeNull()
  })
})
