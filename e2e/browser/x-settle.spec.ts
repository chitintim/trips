/**
 * Settle up, round 3: "Fewest payments" chosen while freezing, payments that look recorded twice, no signal, and what happens when somebody else acts while the
 * freeze step is open. Against the mock: Pat owes Olive £15.00 and Gina owes Olive £30.00.
 */
import type { Page } from '@playwright/test'
import { expect, ID, signIn, test } from '../support/test'
import type { MockBackend } from '../support/mock'

/** The fixture's receipt has items nobody has claimed, which opens its own dialog before a freeze; no balance depends on it. */
const dropReceipt = (mock: MockBackend) => void (mock.db.expenses = mock.db.expenses.filter((e) => e.id !== ID.expReceipt))

const open = async (page: Page, mock: MockBackend, who: 'participant' | 'organiser' = 'participant', keepReceipt = false) => {
  if (!keepReceipt) dropReceipt(mock)
  await signIn(page, mock, who)
  await page.goto(`/${ID.tripPlan}/money`)
  await page.getByRole('button', { name: 'Settle up', exact: true }).click()
  await expect(page.getByRole('dialog').getByRole('button', { name: 'My payment details' })).toBeVisible()
}

/** Gina pays something for Pat: "fewest payments" sends all of Pat's money to Olive, paying each other back does not. */
function ginaPaysForPat(mock: MockBackend, amount = 20) {
  const taxi = mock.db.expenses.find((e) => e.id === ID.expTaxi)!
  const id = '00000000-0000-4000-9000-00000000e901'
  mock.db.expenses.push({ ...taxi, id, paid_by: ID.gina, description: 'Lift passes', amount, base_currency_amount: amount, participant_ids: [ID.pat] })
  mock.db.expense_splits.push({ ...mock.db.expense_splits.find((s) => s.expense_id === ID.expTaxi)!, id: '00000000-0000-4000-9000-00000000e902', expense_id: id, user_id: ID.pat, amount, base_currency_amount: amount })
}

const payment = (id: string, amount: number, over: Record<string, unknown> = {}) => ({
  id, trip_id: ID.tripPlan, from_user_id: ID.pat, to_user_id: ID.olive, amount, currency: 'GBP', status: 'marked_paid', notes: null, payment_method: 'Cash', recorded_adhoc: true,
  receipt_disputed_at: null, last_retracted_at: null, settled_at: new Date().toISOString(), created_at: new Date().toISOString(), created_by: ID.pat, ...over,
})

const step = (page: Page) => page.getByRole('dialog', { name: 'Freeze balances?' })
const openStep = async (page: Page) => {
  await page.getByRole('dialog').getByRole('button', { name: 'Freeze balances' }).click()
  await expect(step(page)).toBeVisible()
}
type FreezeBody = { p_suggestions: { from: string; to: string; amount: number }[] }
const freezes = (mock: MockBackend) => mock.writesTo('rpc/freeze_settlements').map((w) => w.body as FreezeBody)
const answerFreeze = (mock: MockBackend, deleted = 0) => mock.override({ match: (t) => t === 'rpc/freeze_settlements', body: { inserted: 2, deleted_suggested: deleted, skipped_duplicates: 0 } })
const rows = (mock: MockBackend) => freezes(mock)[0].p_suggestions.map((s) => `${s.from === ID.pat ? 'Pat' : 'Gina'}>${s.to === ID.olive ? 'Olive' : 'Gina'} ${s.amount}`).sort()

test('the list is always fewest payments, and the choice is made in the freeze step, which shows what will be frozen', async ({ page, mock }) => {
  ginaPaysForPat(mock)
  answerFreeze(mock)
  await open(page, mock, 'organiser')
  await expect(page.getByRole('tablist', { name: 'Fewest payments' })).toHaveCount(0)
  await openStep(page)
  await expect(step(page).getByRole('radio', { name: /Fewest payments/ })).toHaveAttribute('aria-checked', 'true')
  await expect(step(page)).toContainText("Some people pay somebody who didn't pay for them. Nobody's total changes.")
  await expect(step(page)).toContainText('2 payments. You get £45.00.')
  const list = step(page).getByRole('list', { name: 'Payments to freeze' }).getByRole('listitem')
  await expect(list).toHaveCount(2)
  await expect(list.filter({ hasText: '£35.00' })).toContainText('Pat pays you')
  await step(page).getByRole('radio', { name: /Everyone pays back who paid for them/ }).click()
  await expect(step(page)).toContainText('Each person pays whoever paid for them. Easier to follow.')
  await expect(list).toHaveCount(3)
  expect(freezes(mock)).toHaveLength(0)
  await step(page).getByRole('button', { name: 'Freeze balances' }).dblclick()
  await expect.poll(() => freezes(mock).length).toBe(1)
  await expect(step(page)).toHaveCount(0)
  expect(rows(mock)).toEqual(['Gina>Olive 30', 'Pat>Gina 20', 'Pat>Olive 15'])
})

test('unclaimed items are dealt with first, and then the freeze step opens with nothing frozen yet', async ({ page, mock }) => {
  answerFreeze(mock)
  mock.override({ match: (t) => t === 'rpc/share_receipt_leftovers', body: { shared: true } })
  await open(page, mock, 'organiser', true)
  await page.getByRole('dialog').getByRole('button', { name: 'Freeze balances' }).click()
  await expect(step(page)).toHaveCount(0)
  const leftovers = page.getByRole('dialog').filter({ hasText: 'Share it out, then freeze' }).last()
  await leftovers.getByRole('radio').first().check()
  dropReceipt(mock)
  await leftovers.getByRole('button', { name: 'Share it out, then freeze' }).click()
  await expect(step(page)).toBeVisible()
  expect(freezes(mock)).toHaveLength(0)
})

// Also with the trip the last of the re-reads to answer: then the screen turns frozen after the Freeze button's own work has seen it, and they were told twice.
for (const slowTrip of [false, true]) test(`somebody else freezes while the step is open${slowTrip ? ', the trip the last to be re-read' : ''}: told once, and nothing is written`, async ({ page, mock }) => {
  answerFreeze(mock)
  await open(page, mock, 'organiser')
  await openStep(page)
  Object.assign(mock.db.trips.find((t) => t.id === ID.tripPlan)!, { settlement_snapshot: { transactions: [], balances: [] }, settlement_snapshot_by: ID.pat, settlement_snapshot_at: new Date().toISOString() })
  if (slowTrip) await page.route(/\/rest\/v1\/trips\?/, async (route) => { await new Promise((r) => setTimeout(r, 500)); await route.fallback() })
  await step(page).getByRole('button', { name: 'Freeze balances' }).click()
  await expect(page.getByText('Pat froze the balances first. These are the payments listed.')).toBeVisible()
  await expect(step(page)).toHaveCount(0)
  expect(freezes(mock)).toHaveLength(0)
})

test('somebody else freezes in the same moment: the second is told that theirs was replaced', async ({ page, mock }) => {
  answerFreeze(mock, 3)
  await open(page, mock, 'organiser')
  await openStep(page)
  await step(page).getByRole('button', { name: 'Freeze balances' }).click()
  await expect(page.getByText('Somebody else froze the balances just before you. Your choice replaced theirs.')).toBeVisible()
  expect(freezes(mock)).toHaveLength(1)
})

test('somebody else freezes just after: theirs stands, and the first is not told their own list is frozen', async ({ page, mock }) => {
  const theirs = { settlement_snapshot: { transactions: [], balances: [], created_at: '2026-01-01T00:00:00.000Z' }, settlement_snapshot_by: ID.pat, settlement_snapshot_at: new Date().toISOString() }
  mock.override({
    match: (t) => t === 'rpc/freeze_settlements',
    get body() {
      Object.assign(mock.db.trips.find((t) => t.id === ID.tripPlan)!, theirs)
      return { inserted: 2, deleted_suggested: 0, skipped_duplicates: 0 }
    },
  })
  await open(page, mock, 'organiser')
  await openStep(page)
  await step(page).getByRole('button', { name: 'Freeze balances' }).click()
  await expect(page.getByText('Pat froze the balances just after you. Their list is the one that stands.')).toBeVisible()
  await expect(page.getByText('Balances frozen. The list of who pays whom is ready.')).toHaveCount(0)
})

test('the list changes while the step is open: the new list is shown before anything is frozen', async ({ page, mock }) => {
  answerFreeze(mock)
  await open(page, mock, 'organiser')
  await openStep(page)
  ginaPaysForPat(mock)
  await step(page).getByRole('button', { name: 'Freeze balances' }).click()
  await expect(step(page).getByText('The payments changed while this was open. Check the new list, then freeze.')).toBeVisible()
  await expect(step(page)).toContainText('£35.00')
  expect(freezes(mock)).toHaveLength(0)
  await step(page).getByRole('button', { name: 'Freeze balances' }).click()
  await expect.poll(() => freezes(mock).length).toBe(1)
  expect(rows(mock)).toEqual(['Gina>Olive 10', 'Pat>Olive 35'])
})

test('sent more than is owed: "Record a payment" is not the filled button', async ({ page, mock }) => {
  mock.db.settlements.push(payment('00000000-0000-4000-9000-00000000f101', 65))
  await open(page, mock)
  await expect(page.getByRole('dialog').getByText("You've sent £50.00 more than you owe")).toBeVisible()
  const record = page.getByRole('dialog').getByRole('button', { name: 'Record a payment' })
  await expect(record).toHaveCount(1)
  expect(await record.evaluate((el) => !!el.closest('[data-row]'))).toBe(true)
})

test('two payments that look the same: rows with either person offer nothing to pay, and say why', async ({ page, mock }) => {
  mock.db.payment_handles = [{ user_id: ID.olive, handles: { monzo: 'olive' }, added_at: '2025-12-01T10:00:00Z', changed_at: '2025-12-01T10:00:00Z' }]
  mock.db.settlements.push(payment('00000000-0000-4000-9000-00000000f201', 5), payment('00000000-0000-4000-9000-00000000f202', 5))
  await open(page, mock)
  const sheet = page.getByRole('dialog')
  const sentence = "Two payments of £5.00 to Olive look the same, so only one is counted until that's sorted out."
  await expect(sheet.getByText(sentence)).toHaveCount(0)
  await expect(sheet).toContainText("Two payments of £5.00 look the same, so only one is counted until that's sorted out.")
  await expect(sheet.getByText("Your two £5.00 payments to Olive look the same, so hold off paying. Olive sorts that out, and there's nothing for you to do until then.")).toBeVisible()
  await expect(sheet.getByRole('button', { name: "I've paid this" })).toHaveCount(0)
  await expect(sheet.getByRole('link', { name: /with Monzo/ })).toHaveCount(0)
  await sheet.getByRole('button', { name: 'See the payments', exact: true }).click()
  await expect(page.locator('#duplicate-payments')).toBeFocused()
  await expect(page.locator('#duplicate-payments')).toBeInViewport()
})

test('two payments that look the same: the person owed can remind only somebody whose payment no answer changes', async ({ page, mock }) => {
  mock.db.settlements.push(payment('00000000-0000-4000-9000-00000000f201', 5), payment('00000000-0000-4000-9000-00000000f202', 5))
  await open(page, mock, 'organiser')
  await expect(page.getByRole('dialog').getByText("Pat's two £5.00 payments to you look the same, so this one waits. Say how many arrived first.").first()).toBeVisible()
  // The rule: on hold only where the answer could change what somebody is asked to pay. Pat pays £10 if one arrived and £5 if both did, so Pat is not
  // chased. Gina pays Olive £30 whatever the answer, so hers is the one reminder offered.
  const sheet = page.getByRole('dialog')
  await expect(sheet.getByRole('button', { name: 'Send a reminder' })).toHaveCount(1)
  await sheet.getByRole('button', { name: 'Send a reminder' }).click()
  await expect(page.getByRole('dialog', { name: 'Remind Gina' })).toContainText('£30.00')
})

test('with no signal "I\'ve paid this" and "Record a payment" say so, and nothing is kept to send later', async ({ page, context, mock }) => {
  await open(page, mock)
  const sheet = page.getByRole('dialog')
  await context.setOffline(true)
  const paid = sheet.getByRole('button', { name: "I've paid this" })
  const record = sheet.getByRole('button', { name: 'Record a payment' })
  await expect(paid).toHaveAttribute('aria-disabled', 'true')
  await expect(record).toHaveAttribute('aria-disabled', 'true')
  // Each says why, by its own line or the one line they share.
  await expect(paid).toHaveAccessibleDescription(/Needs signal/)
  await expect(record).toHaveAccessibleDescription(/Needs signal/)
  // said by each control where it is, and no loose line beside them: under "I've paid this" and on the "Record a payment" row
  await expect(sheet.getByText('Needs signal', { exact: true })).toHaveCount(2)
  // A forced click does not wait for the sheet to stop moving, and while it slides in the tap can land on a neighbour.
  let last = -1
  await expect.poll(async () => {
    const y = (await record.boundingBox())?.y ?? -1
    const still = y === last
    last = y
    return still
  }, { intervals: [250] }).toBe(true)
  await paid.click({ force: true })
  await record.click({ force: true })
  await expect(page.getByRole('region', { name: 'Did you pay?' })).toHaveCount(0)
  await expect(page.getByRole('dialog', { name: 'Record a payment' })).toHaveCount(0)
  await context.setOffline(false)
  await expect(paid).not.toHaveAttribute('aria-disabled', 'true')
  expect(mock.writesTo('rpc/record_payment')).toHaveLength(0)
})

test('the signal goes while a payment is being written down: it cannot be saved, and is not sent when it returns', async ({ page, context, mock }) => {
  await open(page, mock)
  await page.getByRole('dialog').getByRole('button', { name: 'Record a payment' }).click()
  const sheet = page.getByRole('dialog', { name: 'Record a payment' })
  await expect(sheet.getByLabel(/^Amount/)).toHaveValue('15.00')
  await context.setOffline(true)
  const save = sheet.locator('button[type="submit"]')
  await expect(save).toHaveAttribute('aria-disabled', 'true')
  await expect(save).toHaveAccessibleDescription('Needs signal')
  await save.click({ force: true })
  await context.setOffline(false)
  await expect(save).not.toHaveAttribute('aria-disabled', 'true')
  await page.waitForTimeout(500)
  expect(mock.writesTo('rpc/record_payment')).toHaveLength(0)
})

test('at 320px a name wraps only between words, and the amount keeps one line', async ({ page, mock }) => {
  await page.setViewportSize({ width: 320, height: 844 })
  mock.db.users.find((u) => u.id === ID.olive)!.full_name = 'Olivia Harrington'
  mock.db.settlements.push(payment('00000000-0000-4000-9000-00000000f301', 1234.56), payment('00000000-0000-4000-9000-00000000f302', 2345.67, { status: 'confirmed' }))
  await open(page, mock)
  await expect(page.getByRole('dialog').getByText('Not confirmed yet', { exact: true }).first()).toBeVisible()
  const split = await page.evaluate(() => {
    const out: string[] = []
    for (const row of document.querySelectorAll('[role="dialog"] [data-row]')) {
      const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT)
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        for (const word of node.textContent!.matchAll(/\S+/g)) {
          const range = document.createRange()
          range.setStart(node, word.index)
          range.setEnd(node, word.index + word[0].length)
          if (new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top))).size > 1) out.push(word[0])
        }
      }
    }
    return out
  })
  expect(split).toEqual([])
})

test('payment details the viewer may not see: the row says whom to ask, never that none were added', async ({ page, mock }) => {
  mock.hiddenPayees.add(ID.olive)
  await open(page, mock)
  await expect(page.getByRole('dialog').getByText("Ask an organiser for Olive's payment details.")).toBeVisible()
  await expect(page.getByRole('dialog').getByText(/hasn't added/)).toHaveCount(0)
})
