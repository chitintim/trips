/**
 * The saved copy and "held" together. With no signal a held person is shown the saved copy's answer, marked as a copy, and is never left waiting;
 * no pay ask appears at any moment, from the dead spot until the fresh figures are in.
 */
import type { Page } from '@playwright/test'
import { test, expect } from '../support/test'
import { sessionFor, type MockBackend } from '../support/mock'
import { STORAGE_KEY, SUPABASE_URL } from '../support/env'
import { D, NOW, P, makeDesignDb } from '../support/fixtures/design/db'

const J = `/${D.japow}`
const ROW = '00000000-0000-4000-9000-00000000f203'
/** Asking words: a button that pays or writes a payment down, or a line naming what to pay. */
const ASK = /Mark as paid|Mark paid|I['’]ve paid this|^Pay |Yes, mark as paid/
const LATER = new Date(Date.parse(NOW) + 3_600_000).toISOString()
const LATER_STILL = new Date(Date.parse(NOW) + 7_200_000).toISOString()
const COPY = /This is your copy from|This is your saved copy from/
const HELD = 'Nothing to pay back until'

/** Frozen. Olivia is listed to pay Priya £50.00 only because Priya's £150.00 to her is not confirmed. */
async function start(page: Page, mock: MockBackend) {
  mock.db = makeDesignDb()
  mock.currentUserId = P.olivia
  mock.clock = NOW
  await page.clock.setFixedTime(new Date(NOW))
  const session = sessionFor(mock.user(P.olivia))
  session.expires_at = Math.floor(Date.parse(NOW) / 1000) + 86_400
  await page.addInitScript(
    ([key, value, ask]) => {
      window.localStorage.setItem(key!, value!)
      window.sessionStorage.setItem('trips-redirect-prompted', '1')
      const words = new RegExp(ask!)
      const seen: string[] = ((window as unknown as { asked: string[] }).asked = [])
      new MutationObserver(() => {
        for (const el of document.querySelectorAll('button, a, [data-row], p, h2')) {
          const text = (el.textContent ?? '').trim()
          if (words.test(text)) seen.push(text)
        }
      }).observe(document, { subtree: true, childList: true, characterData: true })
    },
    [STORAGE_KEY, JSON.stringify(session), ASK.source]
  )
  const [expense] = mock.db.expenses.filter((e) => e.trip_id === D.japow && e.currency === 'GBP' && !e.ai_parsed)
  mock.db.expenses = [Object.assign(expense!, { paid_by: P.olivia, amount: 200, base_currency_amount: 200 })]
  mock.db.expense_splits = [P.olivia, P.priya].map((user_id, i) => ({ id: `split-${i}`, expense_id: expense!.id, user_id, amount: 100, base_currency_amount: 100, percentage: null, split_type: 'equal' }))
  mock.db.expense_line_items = []
  mock.db.expense_item_claims = []
  mock.db.settlement_carryovers = []
  Object.assign(mock.db.trips.find((t) => t.id === D.japow)!, { settlement_snapshot: {} })
  const base = { ...mock.db.settlements.find((s) => s.trip_id === D.japow)!, currency: 'GBP', receipt_disputed_at: null, notes: null, settled_at: NOW, created_at: NOW }
  mock.db.settlements = [
    { ...base, id: '00000000-0000-4000-9000-00000000f204', from_user_id: P.priya, to_user_id: P.olivia, amount: 150, status: 'marked_paid', created_by: P.priya },
    { ...base, id: ROW, from_user_id: P.olivia, to_user_id: P.priya, amount: 50, status: 'suggested', created_by: P.olivia },
  ]
}

/** The parts of the trip that are in the copy on the device. */
function savedParts(page: Page, tripId: string): Promise<string[]> {
  return page.evaluate(
    (trip) =>
      new Promise<string[]>((resolve) => {
        const open = indexedDB.open('trips-saved', 1)
        open.onupgradeneeded = () => open.result.createObjectStore('copies')
        open.onsuccess = () => {
          const all = open.result.transaction('copies').objectStore('copies').getAll()
          all.onsuccess = () => {
            const mine = (all.result as { tripId: string; queries: { queryKey: unknown[] }[] }[]).find((r) => r.tripId === trip)
            open.result.close()
            resolve(mine ? mine.queries.filter((q) => q.queryKey[1] === trip).map((q) => String(q.queryKey[2])) : [])
          }
        }
      }),
    tripId
  )
}

/** Opened once with signal, so that everything "held" is worked out from is on the device. An hour later. */
async function savedOnce(page: Page, mock: MockBackend) {
  await start(page, mock)
  await page.goto(J)
  await expect(page.locator('main')).toContainText(HELD, { timeout: 20_000 })
  for (const part of ['detail', 'participants', 'expenses', 'settlements', 'settlementCarryovers', 'timeline', 'bookings']) {
    await expect.poll(() => savedParts(page, D.japow), { timeout: 20_000 }).toContain(part)
  }
  await page.clock.setFixedTime(new Date(LATER))
}

const asked = (page: Page) => page.evaluate(() => [...new Set((window as unknown as { asked: string[] }).asked)])
const sayOffline = (page: Page) => page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'onLine', { get: () => false, configurable: true }))

const WAYS = [
  { name: 'the server cannot be reached', offline: false, silent: false },
  { name: 'the server never answers', offline: false, silent: true },
  { name: 'the phone says it is offline', offline: true, silent: false },
]

for (const way of WAYS) {
  test(`held, with a saved copy, when ${way.name}: the saved answer, marked as a copy, and no waiting for ever`, async ({ page, mock }) => {
    test.setTimeout(90_000)
    await savedOnce(page, mock)
    await page.route(`${SUPABASE_URL}/**`, (route) => (way.silent ? new Promise<void>(() => {}) : route.abort()))
    if (way.offline) await sayOffline(page)
    await page.goto(J)
    await expect(page.getByText(COPY)).toBeVisible({ timeout: 9_000 })
    await expect(page.locator('main')).toContainText(HELD, { timeout: 9_000 })
    // past the retries and the next turn of the timer: still the saved answer, not a skeleton and not a failed read
    await page.waitForTimeout(12_000)
    await expect(page.locator('main')).toContainText(HELD)
    await expect(page.getByText(/Couldn.t load/)).toHaveCount(0)
    expect(await asked(page)).toEqual([])
    // The email's link: a copy cannot take the confirmation, so it lands on Money with the saved payment, nothing to pay and no skeleton.
    await page.goto(`${J}/money?open=payment:${ROW}`)
    const main = page.locator('main')
    await expect(main).toContainText('Priya says they sent you £150.00', { timeout: 9_000 })
    await expect(page.getByText(COPY).first()).toBeVisible()
    // (while a request is still unanswered Money holds back the sentences that explain the figure: `useMoneyInputsSettled`)
    if (!way.silent) await expect(main).toContainText(HELD)
    if (way.offline) await expect(page.locator('main').getByRole('button', { name: 'Confirm received' })).toBeDisabled()
    await page.waitForTimeout(3_000)
    await expect(main).toContainText('Priya says they sent you £150.00')
    expect(await asked(page)).toEqual([])
    expect(mock.writes.filter((w) => w.target === 'rpc/set_payment_status')).toEqual([])
  })
}

test('held, the link followed in a dead spot: once signal is back the confirm step opens by itself', async ({ page, mock }) => {
  test.setTimeout(90_000)
  await savedOnce(page, mock)
  await page.route(`${SUPABASE_URL}/**`, (route) => route.abort())
  await page.goto(`${J}/money?open=payment:${ROW}`)
  await expect(page.getByText(COPY).first()).toBeVisible({ timeout: 9_000 })
  await expect(page.locator('main')).toContainText(HELD)
  await page.clock.setFixedTime(new Date(LATER_STILL))
  await page.unroute(`${SUPABASE_URL}/**`)
  await expect(page.getByRole('dialog', { name: 'Settle up' }).getByRole('button', { name: 'Confirm received' })).toBeVisible({ timeout: 20_000 })
  await expect(page.getByText(COPY)).toHaveCount(0)
  expect(await asked(page)).toEqual([])
})

test('held, signal back but the carried balances still failing: the copy stays marked; once they are read the mark goes, and no pay ask at any point', async ({ page, mock }) => {
  test.setTimeout(90_000)
  await savedOnce(page, mock)
  let down: 'all' | 'carried' | 'none' = 'all'
  await page.route(`${SUPABASE_URL}/**`, (route) => {
    const table = new URL(route.request().url()).pathname.split('/').pop()
    return down === 'all' || (down === 'carried' && table === 'settlement_carryovers') ? route.abort() : route.fallback()
  })
  await page.goto(J)
  await expect(page.getByText(COPY)).toBeVisible({ timeout: 9_000 })
  await expect(page.locator('main')).toContainText(HELD)
  down = 'carried'
  await page.clock.setFixedTime(new Date(LATER_STILL))
  await page.waitForTimeout(13_000)
  await expect(page.getByText(COPY)).toBeVisible()
  await expect(page.locator('main')).toContainText(HELD)
  down = 'none'
  await expect(page.getByText(COPY)).toHaveCount(0, { timeout: 15_000 })
  await expect(page.locator('main')).toContainText(HELD)
  expect(await asked(page)).toEqual([])
})
