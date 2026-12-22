/**
 * The assistant's second set of actions against the mocked backend: a mocked stream proposes each card, the card shows the
 * facts from the app's own data, and one Confirm makes exactly one write through the same call the screens use.
 */
import type { Page } from '@playwright/test'
import { expect, ID, signIn, test } from '../support/test'
import { SUPABASE_URL } from '../support/env'
import type { MockBackend } from '../support/mock'

const RAMEN = '00000000-0000-4000-8000-000000000412'
const MY_TODO = '00000000-0000-4000-8000-000000000699'
const CARD = '00000000-0000-4000-9000-00000000c001'

interface Proposal {
  kind: string
  params: Record<string, unknown>
  basis: Record<string, unknown>
}

/** The function's stream: stores the turn and the card as the real one does, then sends the `action` event. */
async function propose(page: Page, mock: MockBackend, p: Proposal) {
  const turn = '00000000-0000-4000-9000-00000000d001'
  const stamp = new Date().toISOString()
  const action = { id: CARD, trip_id: ID.tripPlan, user_id: mock.currentUserId, turn_id: turn, preview: {}, requires: 'review', status: 'proposed', result: null, error: null, edited: false, created_at: stamp, expires_at: new Date(Date.now() + 86_400_000).toISOString(), started_at: null, finished_at: null, ...p }
  await page.context().route(`${SUPABASE_URL}/functions/v1/trip-chat`, async (route) => {
    if (route.request().method() === 'OPTIONS') return route.fallback()
    const body = route.request().postDataJSON()
    for (const [role, content] of [['user', body.message], ['assistant', 'Here is a card.']]) {
      mock.db.trip_chat_messages.push({ id: `${turn}-${role}`, trip_id: ID.tripPlan, role, content, user_id: mock.currentUserId, thread_user_id: mock.currentUserId, turn_id: action.turn_id, metadata: null, created_at: new Date().toISOString() })
    }
    mock.db.chat_actions.push(action)
    const events = [{ type: 'action', action }, { type: 'text', text: 'Here is a card.' }, { type: 'done', message: 'Here is a card.', message_id: `${turn}-assistant`, actions: [] }]
    await route.fulfill({ status: 200, contentType: 'text/event-stream', headers: { 'access-control-allow-origin': '*' }, body: events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('') })
  })
  const finish = (name: string, body: unknown) => mock.override({ match: (t) => t === `rpc/${name}`, status: 200, body })
  finish('begin_chat_action', { started: true, reason: null, action: null })
  finish('finish_chat_action', { finished: true, reason: null, action: null })
  await page.goto(`/${ID.tripPlan}`)
  await page.getByRole('button', { name: 'Ask the assistant' }).click()
  await page.getByPlaceholder('Ask about the trip…').fill('please')
  await page.getByRole('button', { name: 'Send' }).click()
  return page.getByTestId('action-card')
}

/** Every write of trip data (the assistant's own bookkeeping and the email request are not). */
const dataWrites = (mock: MockBackend) =>
  mock.writes.map((w) => `${w.method} ${w.target}`).filter((w) => !/chat_action|mark_chat|set_my_time_zone|functions\/|trip_chat|activity_feed|log_activity|client_error/.test(w))

async function confirmOnce(page: Page, mock: MockBackend, button: string | RegExp, write: string) {
  const card = page.getByTestId('action-card')
  await card.getByRole('button', { name: button }).click()
  await expect(card).toHaveAttribute('data-phase', 'done')
  expect(dataWrites(mock)).toEqual([write])
}

const sendReceipt = (mock: MockBackend) => Object.assign(mock.db.expenses.find((e) => e.id === ID.expReceipt)!, { claims_sent_at: new Date(Date.now() - 86_400_000).toISOString(), claim_deadline: new Date(Date.now() + 5 * 86_400_000).toISOString() })

test.beforeEach(async ({ page, mock }) => {
  await signIn(page, mock, 'participant')
})

test('claim my items: the amount comes from the receipt, one save', async ({ page, mock }) => {
  mock.override({ match: (t) => t === 'rpc/set_my_receipt_claims', status: 200, body: { status: 'unallocated' } })
  const card = await propose(page, mock, { kind: 'claim_items', params: { expense_id: ID.expReceipt, lines: [{ line_item_id: RAMEN, quantity: 1 }] }, basis: { my_quantities: { [RAMEN]: 0 } } })
  await expect(card).toContainText('1 × Ramen: £10.00')
  await confirmOnce(page, mock, 'Save what I had', 'POST rpc/set_my_receipt_claims')
  expect(mock.writesTo('rpc/set_my_receipt_claims')[0].body).toEqual({ p_expense_id: ID.expReceipt, p_lines: [{ line_item_id: RAMEN, quantity: 1 }] })
})

test('I wasn’t there: one reply', async ({ page, mock }) => {
  sendReceipt(mock)
  mock.override({ match: (t) => t === 'rpc/respond_to_receipt', status: 200, body: { response: 'not_there' } })
  const card = await propose(page, mock, { kind: 'not_there', params: { expense_id: ID.expReceipt }, basis: { previous_response: null } })
  await expect(card).toContainText('Izakaya receipt')
  await confirmOnce(page, mock, 'I wasn’t there', 'POST rpc/respond_to_receipt')
})

test('Are you coming?: a full trip says waitlist, one update of my own row', async ({ page, mock }) => {
  mock.db.trips.find((t) => t.id === ID.tripPlan)!.capacity_limit = 2
  const mine = mock.db.trip_participants.find((p) => p.trip_id === ID.tripPlan && p.user_id === ID.pat)!
  mine.confirmation_status = 'pending'
  for (const p of mock.db.trip_participants) if (p.confirmation_status === 'waitlist') p.confirmation_status = 'pending'
  mock.db.trip_participants.find((p) => p.trip_id === ID.tripPlan && p.user_id === ID.nora)!.confirmation_status = 'confirmed'
  const card = await propose(page, mock, { kind: 'rsvp', params: { answer: 'in', status: 'confirmed', user_id: ID.pat }, basis: { previous_status: 'pending', will_waitlist: true } })
  await expect(card).toContainText('The trip is full — you’ll join the waitlist.')
  await confirmOnce(page, mock, 'I agree: join the waitlist', 'PATCH rest/trip_participants')
})

test('record a payment: says who is emailed, one record', async ({ page, mock }) => {
  mock.override({ match: (t) => t === 'rpc/record_payment', status: 200, body: { id: '00000000-0000-4000-9000-00000000e001', status: 'marked_paid', amount: 10, replayed: false } })
  const card = await propose(page, mock, { kind: 'record_payment', params: { direction: 'i_paid', other_user_id: ID.olive, amount_minor: 1000, currency: 'GBP', paid_on: new Date(Date.now() - 86_400_000).toISOString().slice(0, 10), method: null, note: null, client_id: '00000000-0000-4000-9000-00000000e002' }, basis: {} })
  await expect(card).toContainText('We\'ll email Olive Organiser to ask them to confirm')
  await confirmOnce(page, mock, 'Record payment', 'POST rpc/record_payment')
})

test('edit my to-do: one update', async ({ page, mock }) => {
  const due = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10)
  mock.db.trip_actions.push({ id: MY_TODO, trip_id: ID.tripPlan, title: 'Book the ferry', notes: null, assigned_to: ID.pat, who_mode: null, section_id: null, due_date: due, deadline_kind: 'fixed', completed_at: null, completed_by: null, created_by: ID.pat, created_at: new Date().toISOString() })
  const card = await propose(page, mock, { kind: 'edit_todo', params: { source: 'action', id: MY_TODO, title: 'Book the early ferry', due: 'keep', due_date: null }, basis: { title: 'Book the ferry', due_date: due, before_trip: false } })
  await expect(card).toContainText('Book the early ferry')
  await confirmOnce(page, mock, 'Save change', 'PATCH rest/trip_actions')
})

const paymentCard = (mock: MockBackend) => ({ kind: 'record_payment', params: { direction: 'i_paid', other_user_id: ID.olive, amount_minor: 1000, currency: 'GBP', paid_on: new Date(Date.now() - 86_400_000).toISOString().slice(0, 10), method: null, note: null, client_id: '00000000-0000-4000-9000-00000000e002' }, basis: { seen_payment_ids: mock.db.settlements.map((s) => s.id) } })

test('a confirmed card stays confirmed when the assistant is opened again, and a double tap records once', async ({ page, mock }) => {
  mock.override({ match: (t) => t === 'rpc/record_payment', status: 200, body: { id: '00000000-0000-4000-9000-00000000e001', status: 'marked_paid', amount: 10, replayed: false } })
  const card = await propose(page, mock, paymentCard(mock))
  await card.getByRole('button', { name: 'Record payment' }).dblclick()
  await expect(card).toHaveAttribute('data-phase', 'done')
  expect(dataWrites(mock)).toEqual(['POST rpc/record_payment'])
  // What finish_chat_action stores (the mock answers it without writing the row).
  Object.assign(mock.db.chat_actions.find((a) => a.id === CARD)!, { status: 'done', finished_at: new Date().toISOString(), result: { settlement_id: '00000000-0000-4000-9000-00000000e001', status: 'marked_paid' } })
  await page.reload()
  await page.getByRole('button', { name: 'Ask the assistant' }).click()
  await expect(card).toHaveAttribute('data-phase', 'done')
  await expect(card.getByRole('button', { name: 'Record payment' })).toHaveCount(0)
})

const onRecord = (mock: MockBackend) =>
  mock.override({
    match: (t) => t === 'rpc/record_payment',
    status: 400,
    times: 1,
    body: { code: 'P0001', hint: 'possible_duplicate', message: 'This payment is already recorded', details: JSON.stringify({ id: '00000000-0000-4000-9000-00000000f001', status: 'marked_paid', recorded_by: ID.olive, recorded_by_name: 'Olive Organiser', recorded_at: new Date().toISOString() }) },
  })

const theirRecord = (mock: MockBackend) =>
  mock.db.settlements.push({ id: '00000000-0000-4000-9000-00000000f001', trip_id: ID.tripPlan, from_user_id: ID.pat, to_user_id: ID.olive, amount: 10, currency: 'GBP', status: 'marked_paid', notes: null, payment_method: null, recorded_adhoc: true, receipt_disputed_at: null, last_retracted_at: null, settled_at: null, created_at: new Date().toISOString(), created_by: ID.olive })

test('record a payment that is already on record: the card asks, nothing is written or sent, "the same one" closes it', async ({ page, mock }) => {
  const card = await propose(page, mock, paymentCard(mock))
  theirRecord(mock)
  onRecord(mock)
  await card.getByRole('button', { name: 'Record payment' }).click()
  await expect(card).toContainText('Olive Organiser already recorded this payment')
  await expect(card.getByRole('button', { name: 'Record payment' })).toHaveCount(0)
  expect(mock.writesTo('rpc/finish_chat_action')).toHaveLength(0)
  expect(mock.writesTo('functions/payment-notice')).toHaveLength(0)
  await card.getByRole('button', { name: 'It’s the same one' }).click()
  await expect(card).toHaveAttribute('data-phase', 'done')
  expect(mock.writesTo('rpc/record_payment')).toHaveLength(1)
  expect(mock.writesTo('functions/payment-notice')).toHaveLength(0)
})

test('the other record was removed while the card was asking: it says so and can record it', async ({ page, mock }) => {
  mock.override({ match: (t) => t === 'rpc/record_payment', status: 200, body: { id: '00000000-0000-4000-9000-00000000e001', status: 'marked_paid', amount: 10, replayed: false } })
  const card = await propose(page, mock, paymentCard(mock))
  onRecord(mock)
  mock.overrides.unshift(mock.overrides.pop()!)
  await card.getByRole('button', { name: 'Record payment' }).click()
  await card.getByRole('button', { name: 'It’s the same one' }).click()
  await expect(card).toContainText('That earlier payment has since been removed')
  expect(mock.writesTo('rpc/finish_chat_action')).toHaveLength(0)
  await card.getByRole('button', { name: 'Record it' }).click()
  await expect(card).toHaveAttribute('data-phase', 'done')
  const sent = mock.writesTo('rpc/record_payment').map((w) => w.body as { p_client_id: string; p_ask_duplicate: boolean })
  expect(sent.map((s) => s.p_ask_duplicate)).toEqual([true, true])
  expect(sent[1].p_client_id).toBe(sent[0].p_client_id)
})

test('"Record anyway" from a card records under its own id', async ({ page, mock }) => {
  mock.override({ match: (t) => t === 'rpc/record_payment', status: 200, body: { id: '00000000-0000-4000-9000-00000000e001', status: 'marked_paid', amount: 10, replayed: false } })
  const card = await propose(page, mock, paymentCard(mock))
  // the first matching override wins, so the refusal goes in front
  onRecord(mock)
  mock.overrides.unshift(mock.overrides.pop()!)
  await card.getByRole('button', { name: 'Record payment' }).click()
  await card.getByRole('button', { name: 'Record anyway' }).click()
  await expect(card).toHaveAttribute('data-phase', 'done')
  const sent = mock.writesTo('rpc/record_payment').map((w) => w.body as { p_client_id: string; p_ask_duplicate: boolean })
  expect(sent.map((s) => s.p_ask_duplicate)).toEqual([true, false])
  expect(sent[1].p_client_id).not.toBe(sent[0].p_client_id)
})

test('an expired card says so and offers no Confirm', async ({ page, mock }) => {
  const card = await propose(page, mock, { ...paymentCard(mock), expires_at: new Date(Date.now() - 1000).toISOString() } as Proposal)
  await expect(card).toContainText('This suggestion has expired.')
  await expect(card.getByRole('button', { name: 'Record payment' })).toHaveCount(0)
  expect(dataWrites(mock)).toEqual([])
})

for (const [width, scheme] of [
  [390, 'light'],
  [320, 'dark'],
  [390, 'dark'],
  [320, 'light'],
] as const) {
  test(`a failed to-do card at ${width}px ${scheme}: "Ask again" fills the message box and sends nothing`, async ({ page, mock }) => {
    await page.setViewportSize({ width, height: 800 })
    await page.emulateMedia({ colorScheme: scheme })
    const params = { title: 'Bring some yen in cash', notes: null, mode: 'everyone', person_id: null, before_trip: true, due_date: null, section_id: null }
    const card = await propose(page, mock, { kind: 'add_todo', params, basis: {}, status: 'failed', error: 'It couldn’t be added. Try again.' } as Proposal)
    await expect(card).toHaveAttribute('data-phase', 'failed')
    await expect(card).toContainText('It couldn’t be added.')
    await expect(card).not.toContainText(/try again/i)
    const again = card.getByRole('button', { name: 'Ask again' })
    await expect(card.getByRole('button')).toHaveCount(1)
    expect((await again.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    await expect(again).toHaveCSS('border-top-width', '1px')
    const before = mock.writes.length
    await again.click()
    await expect(page.getByPlaceholder('Ask about the trip…')).toHaveValue(/^Please check this again and suggest it fresh: Add to-do "Bring some yen in cash" for everyone$/)
    expect(mock.writes.length).toBe(before)
    expect(dataWrites(mock)).toEqual([])
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  })

}

test('the to-do card says who it is for in its title, once', async ({ page, mock }) => {
  const params = { title: 'Bring some yen in cash', notes: 'Small notes', mode: 'everyone', person_id: null, before_trip: false, due_date: new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10), section_id: null }
  const card = await propose(page, mock, { kind: 'add_todo', params, basis: {} })
  await expect(card.getByText('Add a to-do for everyone', { exact: true })).toBeVisible()
  await expect(card.locator('dt')).toHaveText(['To-do', 'Due', 'Reminders', 'Notes'])
  expect((await card.innerText()).match(/Bring some yen/g)).toHaveLength(1)
  await confirmOnce(page, mock, 'Add to-do', 'POST rest/trip_actions')
})
