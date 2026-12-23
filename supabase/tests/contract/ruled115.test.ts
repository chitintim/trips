/**
 * Review 115 against the real database functions on the live-shaped database:
 *   section 1.2 "against the server": the app's one position rule and record_payment / freeze_settlements agree on every case;
 *   section 2: the new contact-details functions, with the argument names and row shapes the app will use, and what today's app now gets;
 *   section 4: today's join page against the changed preview.
 * A file of its own, not one of cases/: the new functions have no call site in the app yet (those are the app's hand-off).
 */
import { beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('../../../src/lib/supabase', async () => {
  const { clientProxy } = await import('./world')
  return { supabase: clientProxy }
})

import { positions, findDuplicatePayments } from '../../../src/lib/money/position'
import { buildFreezeSuggestions, knownPaidIds } from '../../../src/features/expenses/settle-up/settlementFreeze'
import { buildSnapshot, computeRemainingSuggestions, dedupeTransactions } from '../../../src/features/expenses/settle-up/settleUpLogic'
import { computeBalances } from '../../../src/features/expenses/lib/balances'
import { fetchPayees } from '../../../src/features/expenses/settle-up/pay/usePayees'
import { fetchInvitationPreview } from '../../../src/features/auth/lib/invitationPreview'
import { moneyOf } from './live'
import { ADMIN, ANNA, BEN, CAT, ORG, buildWorld, iso, one, sb, seedTrip, uuid } from './world'

beforeAll(buildWorld)

type Row = { from: string; to: string; amount: number; status?: 'marked_paid' | 'confirmed' | 'suggested'; disputed?: boolean }
/** BEN owes ANNA 100.00 (ANNA paid 200.00 for the two of them), then the payments. */
async function debt(rows: Row[]) {
  const trip = await seedTrip([ANNA, BEN])
  const e = uuid()
  await sb.admin(`insert into public.expenses(id, trip_id, paid_by, amount, currency, description, payment_date) values ($1, $2, $3, 200, 'GBP', 'x', $4)`, [e, trip, ANNA, iso(0)])
  for (const u of [ANNA, BEN]) await sb.admin(`insert into public.expense_splits(expense_id, user_id, amount, base_currency_amount) values ($1, $2, 100, 100)`, [e, u])
  for (const r of rows) {
    await sb.admin(`insert into public.settlements(trip_id, from_user_id, to_user_id, amount, currency, status, settled_at, created_by, receipt_disputed_at)
      values ($1, $2, $3, $4, 'GBP', $5, now(), $2, case when $6 then now() end)`, [trip, r.from, r.to, r.amount, r.status ?? 'marked_paid', r.disputed ?? false])
  }
  return trip
}

const CASES: Array<[string, Row[], number]> = [
  ['nothing sent', [], -10000],
  ['waiting, part paid', [{ from: BEN, to: ANNA, amount: 60 }], -4000],
  ['waiting, paid in full', [{ from: BEN, to: ANNA, amount: 100 }], 0],
  ['waiting, sent the other way', [{ from: ANNA, to: BEN, amount: 40 }], -14000],
  ['waiting, more than the debt', [{ from: BEN, to: ANNA, amount: 150 }], 5000],
  ['received, part', [{ from: BEN, to: ANNA, amount: 60, status: 'confirmed' }], -4000],
  ['disputed', [{ from: BEN, to: ANNA, amount: 40, disputed: true }], -6000],
  ['looks recorded twice', [{ from: BEN, to: ANNA, amount: 50 }, { from: BEN, to: ANNA, amount: 50 }], -5000],
]

describe('115 section 1: the app\'s position and the database agree', () => {
  it.each(CASES)('%s', async (_name, rows, figure) => {
    const trip = await debt(rows)
    const { expenses, settlements, carryovers } = await moneyOf(trip)
    const people = [ORG, ANNA, BEN]
    const at = positions({ expenses, settlements, participantIds: people, baseCurrency: 'GBP', carryovers })
    expect(at.get(BEN)).toBe(figure)
    expect([...at.values()].reduce((a, b) => a + b, 0)).toBe(0)

    const lookAlike = findDuplicatePayments(settlements, 'GBP').length > 0
    const disputed = settlements.some((s) => !!s.receipt_disputed_at)
    // record_payment: what it says BEN owes is the same figure (it counts both rows of a look-alike pair: accepted, 1.2)
    sb.signIn(BEN)
    const asked = await sb.rpc('record_payment', { p_trip_id: trip, p_to_user: ANNA, p_amount: 5000, p_note: null, p_client_id: uuid() })
    expect(asked.error?.hint).toBe('over_debt')
    expect(JSON.parse(asked.error!.details!).owes_minor).toBe(lookAlike ? 0 : Math.max(0, -figure))
    sb.reset()

    if (lookAlike || disputed) return
    // freezing with the app's own suggestions is accepted
    const list = dedupeTransactions(computeRemainingSuggestions(expenses, settlements, people.map((id) => ({ userId: id, name: id })), 'GBP', true, carryovers))
    const { balances } = computeBalances(expenses, settlements, people, 'GBP', carryovers)
    const snapshot = buildSnapshot(list, people.map((id) => ({ userId: id, name: id })), new Map(balances.map((b) => [b.userId, b.netBalanceMinor])), 'GBP')
    sb.signIn(ORG)
    const froze = await sb.rpc('freeze_settlements', { p_trip_id: trip, p_snapshot: snapshot, p_suggestions: buildFreezeSuggestions(list, 'GBP'), p_known_paid_ids: knownPaidIds(settlements) })
    expect(froze.error).toBeNull()
  })
})

describe('115 section 1.6: a penny is a debt', () => {
  it('the app lists a payment of £0.01 and the real freeze_settlements accepts it', async () => {
    const trip = await seedTrip([ANNA, BEN])
    const e = uuid()
    await sb.admin(`insert into public.expenses(id, trip_id, paid_by, amount, currency, description, payment_date) values ($1, $2, $3, 0.02, 'GBP', 'x', $4)`, [e, trip, ANNA, iso(0)])
    for (const u of [ANNA, BEN]) await sb.admin(`insert into public.expense_splits(expense_id, user_id, amount, base_currency_amount) values ($1, $2, 0.01, 0.01)`, [e, u])
    const { expenses, settlements, carryovers } = await moneyOf(trip)
    const people = [ORG, ANNA, BEN].map((id) => ({ userId: id, name: id }))
    const list = dedupeTransactions(computeRemainingSuggestions(expenses, settlements, people, 'GBP', true, carryovers))
    expect(list.map((t) => [t.from, t.to, t.amount])).toEqual([[BEN, ANNA, 0.01]])
    const { balances } = computeBalances(expenses, settlements, people.map((p) => p.userId), 'GBP', carryovers)
    const snapshot = buildSnapshot(list, people, new Map(balances.map((b) => [b.userId, b.netBalanceMinor])), 'GBP')
    sb.signIn(ORG)
    const froze = await sb.rpc('freeze_settlements', { p_trip_id: trip, p_snapshot: snapshot, p_suggestions: buildFreezeSuggestions(list, 'GBP'), p_known_paid_ids: knownPaidIds(settlements) })
    expect(froze.error).toBeNull()
    sb.reset()
  })
})

describe('115 section 2: contact details', () => {
  it('today\'s Settle up read still works and simply shows no handles to somebody who does not pass the rule; the new functions give each what they may see', async () => {
    const trip = await seedTrip([ANNA, BEN, CAT])
    await sb.admin(`update public.trips set confirmation_enabled = true where id = $1`, [trip])
    await sb.admin(`update public.trip_participants set confirmation_status = 'confirmed', confirmed_at = now() where trip_id = $1 and user_id = $2`, [trip, BEN])
    await sb.admin(`update public.trip_participants set confirmation_status = 'declined', confirmed_at = null where trip_id = $1 and user_id = $2`, [trip, CAT])
    await sb.admin(`update public.users set payment_details = '{"note":"contract free text"}'::jsonb where id = $1`, [ANNA])
    sb.signIn(ANNA)
    expect((await sb.rpc('set_payment_handles', { p_handles: { monzo: 'contractanna' } })).error).toBeNull()

    for (const [who, sees] of [[BEN, true], [CAT, false]] as const) {
      sb.signIn(who)
      const old = await fetchPayees([ANNA])
      expect(old[ANNA].handles).toEqual(sees ? { monzo: 'contractanna' } : {})
      const next = await sb.rpc('get_payees', { p_ids: [ANNA] })
      expect(next.error).toBeNull()
      const rows = next.data as Array<Record<string, unknown>>
      expect(rows.map((r) => Object.keys(r).sort())).toEqual(sees ? [['added_at', 'changed_at', 'handles', 'payment_details', 'user_id']] : [])
      if (sees) expect([rows[0].handles, rows[0].payment_details]).toEqual([{ monzo: 'contractanna' }, { note: 'contract free text' }])
      const mine = await sb.rpc('get_my_profile', {})
      expect((mine.data as Array<{ id: string; email: string }>).map((r) => [r.id, !!r.email])).toEqual([[who, true]])
      expect((await sb.rpc('get_trip_emails', { p_trip_id: trip })).error?.hint).toBe('not_organizer')
      expect((await sb.rpc('list_users_for_admin', {})).error?.hint).toBe('not_admin')
    }
    sb.signIn(ORG)
    const emails = (await sb.rpc('get_trip_emails', { p_trip_id: trip })).data as Array<{ user_id: string; email: string }>
    expect(emails.map((r) => r.user_id).sort()).toEqual([ORG, ANNA, BEN, CAT].sort())
    expect(emails.every((r) => r.email.includes('@') && Object.keys(r).length === 2)).toBe(true)
    sb.signIn(ADMIN)
    expect(((await sb.rpc('list_users_for_admin', {})).data as unknown[]).length).toBeGreaterThan(5)
    sb.reset()
  })
})

describe('security review 117: the calls a person makes themself', () => {
  it('somebody only added to a trip is not listed until they act on it; set_email_choices answers the two switches; a saved code is refused with words', async () => {
    const trip = await seedTrip([ANNA])
    await sb.admin(`insert into public.trip_participants(trip_id, user_id, role) values ($1, $2, 'participant')`, [trip, BEN])
    const listed = async () => (((await sb.rpc('get_trip_emails', { p_trip_id: trip })).data ?? []) as Array<{ user_id: string }>).map((r) => r.user_id).sort()
    sb.signIn(ORG)
    expect(await listed()).toEqual([ORG, ANNA].sort())
    sb.signIn(BEN)
    expect((await sb.from('trip_participants').update({ confirmation_status: 'interested' }).eq('trip_id', trip).eq('user_id', BEN)).error).toBeNull()
    sb.signIn(ORG)
    expect(await listed()).toEqual([ORG, ANNA, BEN].sort())

    sb.signIn(BEN)
    expect((await sb.rpc('set_email_choices', { p_reminders: false, p_personal: true })).data).toEqual({ reminders: false, personal: true })
    expect((await sb.from('users').update({ email_notifications_enabled: false }).eq('id', BEN)).error).toBeNull() // the live app's switch
    expect(await one(`select personal_emails_enabled p from public.users where id = $1`, [BEN])).toEqual({ p: false })
    expect((await sb.rpc('set_email_choices', { p_reminders: true, p_personal: true })).error).toBeNull()

    await sb.admin(`update public.reminder_engine_config set mode = 'live'`)
    sb.signIn(ORG)
    expect((await sb.rpc('save_trip_essential', { p_trip_id: trip, p_item: { kind: 'door', label: 'Door', value: 'ZX 9021' }, p_client_id: uuid() })).error).toBeNull()
    const told = await sb.rpc('tell_group', { p_trip_id: trip, p_kind: 'note', p_body: 'the code is zx9021', p_client_id: uuid() })
    expect([told.error?.hint, told.error?.message.includes('9021')]).toEqual(['holds_code', false])
    sb.reset()
  })
})

describe('115 section 4: the join page', () => {
  it('shows no message written before the box existed, no total of places and no passed reply-by date', async () => {
    const trip = await seedTrip([ANNA])
    await sb.admin(`update public.trips set confirmation_enabled = true, capacity_limit = 6, confirmation_message = 'Pay me to 00-00-00', confirmation_deadline = now() - interval '3 days' where id = $1`, [trip])
    sb.signIn(ORG)
    expect((await sb.rpc('create_trip_invitation', { p_trip_id: trip })).error).toBeNull()
    const { code } = await one<{ code: string }>(`select code from public.invitations where trip_id = $1`, [trip])
    sb.signIn(null)
    const seen = (await fetchInvitationPreview(code)) as unknown as Record<string, unknown>
    expect([seen.organizer_message, seen.reply_by, 'capacity' in seen, seen.places_left]).toEqual([null, null, false, 6])
    await sb.admin(`update public.trips set message_on_invite = true where id = $1`, [trip])
    expect(((await fetchInvitationPreview(code)) as unknown as Record<string, unknown>).organizer_message).toBe('Pay me to 00-00-00')
  })
})
