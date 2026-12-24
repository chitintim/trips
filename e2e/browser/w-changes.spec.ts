/** Today: "New since …", the one cost figure with when to pay, and recent activity that opens things. */
import type { Page } from '@playwright/test'
import { test, expect, signIn, ID, day } from '../support/test'
import type { MockBackend } from '../support/mock'

const T = `/${ID.tripPlan}`
const DINNER = '00000000-0000-4000-8000-000000009901'
const since = (page: Page) => page.getByRole('region', { name: /^New since / })
const rows = (page: Page) => page.getByTestId('since-row')
const cost = (page: Page) => page.getByRole('region', { name: 'Your cost' })
const uid = (n: number) => `00000000-0000-4000-8000-0000000${90000 + n}`

function dinner(mock: MockBackend, time: string) {
  const base = mock.db.trip_timeline_events[0]
  const found = mock.db.trip_timeline_events.find((e) => e.id === DINNER)
  if (found) Object.assign(found, { start_time: time })
  else mock.db.trip_timeline_events.push({ ...base, id: DINNER, title: 'Team dinner', category: 'food', event_date: day(30), start_time: time, place_id: null, location: null })
}

/** Today has been read and its picture kept. */
async function seen(page: Page) {
  await expect(page.getByTestId('cost-figure')).toBeVisible()
  await expect.poll(() => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('trips.seen.')).length)).toBeGreaterThan(0)
  await page.waitForLoadState('networkidle')
}

/** The kept picture was taken two days ago, then the app is opened again. Writes are held off so that leaving does not take a new one. */
async function comeBack(page: Page, path = T) {
  await page.evaluate(() => {
    const set = Storage.prototype.setItem
    for (const k of Object.keys(localStorage).filter((k) => k.startsWith('trips.seen.'))) {
      set.call(localStorage, k, JSON.stringify({ ...JSON.parse(localStorage.getItem(k)!), at: Date.now() - 2 * 86400000 }))
    }
    Storage.prototype.setItem = function (k: string, v: string) {
      if (!k.startsWith('trips.seen.')) set.call(this, k, v)
    }
  })
  await page.goto(path)
}

async function fits(page: Page) {
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
  const small = await page.locator('main').evaluate((root) =>
    [...root.querySelectorAll<HTMLElement>('button, a[href]')]
      .filter((el) => el.offsetParent !== null && !el.closest('p'))
      .map((el) => ({ what: el.innerText || el.getAttribute('aria-label'), box: el.getBoundingClientRect() }))
      .filter(({ box }) => box.width < 43.5 || box.height < 43.5)
      .map(({ what, box }) => `${what} ${Math.round(box.width)}x${Math.round(box.height)}`)
  )
  expect(small).toEqual([])
}

test('a dinner moved by somebody else is on the first screen, opens with a tap, and is not listed a second time', async ({ page, mock, problems }) => {
  dinner(mock, '19:00:00')
  await signIn(page, mock, 'participant')
  await page.goto(T)
  await seen(page)
  await expect(since(page)).toHaveCount(0)

  dinner(mock, '20:00:00')
  await comeBack(page)
  const row = rows(page).filter({ hasText: 'Team dinner is now 20:00 (was 19:00)' })
  await expect(row).toBeVisible()
  await expect(since(page).getByRole('heading')).toHaveText(/^New since (Sun|Mon|Tue|Wednes|Thurs|Fri|Satur)/)
  expect((await row.boundingBox())!.y).toBeLessThan(page.viewportSize()!.height)
  await expect(rows(page)).toHaveCount(1)
  await row.getByRole('button').click()
  await expect(page.getByRole('dialog')).toContainText('Team dinner')

  await page.goto(T)
  await seen(page)
  await expect(since(page)).toHaveCount(0)
  expect(problems.pageErrors).toEqual([])
})

test('the person who moves the dinner on this phone is not told; what somebody else did meanwhile still is', async ({ page, mock }) => {
  dinner(mock, '19:00:00')
  await signIn(page, mock, 'organiser')
  await page.goto(T)
  await seen(page)

  // Somebody else, before the organiser opens the plan.
  mock.db.trip_notes.push({ id: uid(1), trip_id: ID.tripPlan, user_id: ID.pat, note_type: 'note', content: 'Bring cash', created_at: new Date().toISOString(), updated_at: new Date().toISOString() })
  await page.goto(`${T}/plan?open=item:${DINNER}`)
  await page.getByRole('dialog').getByRole('button', { name: 'Edit' }).click()
  const editor = page.getByRole('dialog').last()
  await editor.getByLabel(/^Start/).first().fill('20:00')
  await editor.getByRole('button', { name: /^Save/ }).click()
  await expect.poll(() => mock.db.trip_timeline_events.find((e) => e.id === DINNER)!.start_time).toMatch(/^20:00/)
  // The save is over on the screen too, not only on the server.
  await expect(editor.getByRole('button', { name: /^Save/ })).toHaveCount(0)
  await page.waitForLoadState('networkidle')

  await comeBack(page)
  await expect(rows(page).filter({ hasText: /New note from/ })).toBeVisible()
  await expect.poll(() => rows(page).allInnerTexts()).toEqual([expect.stringMatching(/New note from/)])
  await rows(page).getByRole('button').click()
  await expect(page.getByRole('dialog', { name: 'Note' })).toContainText('Bring cash')
})

test('forty changes: five rows, the rest on request, and "Got it" puts them away for good', async ({ page, mock }) => {
  await signIn(page, mock, 'participant')
  await page.goto(T)
  await seen(page)
  const base = mock.db.trip_timeline_events[0]
  for (let i = 0; i < 40; i++) mock.db.trip_timeline_events.push({ ...base, id: uid(100 + i), title: `New thing number ${i + 1}`, event_date: day(40), start_time: '10:00:00' })
  await comeBack(page)
  await expect(rows(page)).toHaveCount(5)
  await expect(since(page).getByRole('button', { name: 'Show 35 more' })).toBeVisible()
  for (const width of [390, 320]) {
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      await page.setViewportSize({ width, height: 700 })
      await fits(page)
    }
  }
  await since(page).getByRole('button', { name: 'Show 35 more' }).click()
  await expect(rows(page)).toHaveCount(40)
  await since(page).getByRole('button', { name: 'Got it' }).click()
  await expect(since(page)).toHaveCount(0)
  await page.reload()
  await seen(page)
  await expect(since(page)).toHaveCount(0)
})

test('nothing when one part could not be read, nothing when the device will not keep a picture', async ({ page, mock }) => {
  await signIn(page, mock, 'participant')
  await page.goto(T)
  await seen(page)
  dinner(mock, '20:00:00')
  await page.route('**/rest/v1/bookings*', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"message":"down"}' }))
  await comeBack(page)
  await page.waitForTimeout(3000)
  await expect(since(page)).toHaveCount(0)

  await page.unroute('**/rest/v1/bookings*')
  await page.addInitScript(() => {
    const set = Storage.prototype.setItem
    Storage.prototype.setItem = function (k: string, v: string) {
      if (k.startsWith('trips.seen.')) throw new DOMException('full', 'QuotaExceededError')
      set.call(this, k, v)
    }
  })
  await page.reload()
  await expect(page.getByTestId('cost-figure')).toBeVisible()
  await page.waitForLoadState('networkidle')
  await expect(since(page)).toHaveCount(0)
})

test('signing out takes the pictures with it', async ({ page, mock }) => {
  await signIn(page, mock, 'participant')
  await page.goto(T)
  await seen(page)
  await page.goto('/')
  await page.locator('header').getByRole('button').first().click() // the avatar, which opens Profile
  await page.getByRole('dialog', { name: 'Profile' }).getByRole('button', { name: 'Sign out' }).click()
  // Sign-out ends by loading the sign-in page afresh: wait for that document, not only for the address.
  const leftThePage = page.waitForEvent('load')
  await page.getByRole('dialog', { name: 'Sign out?' }).getByRole('button', { name: 'Sign out' }).click()
  await leftThePage
  await expect(page).toHaveURL(/\/login$/)
  await page.waitForLoadState('networkidle')
  expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('trips.seen.')))).toEqual([])
})

test('the cost: logged once there is something, never added to what is planned, and when to pay', async ({ page, mock }) => {
  await signIn(page, mock, 'participant')
  await page.goto(T)
  const figure = page.getByTestId('cost-figure')
  await expect(figure).toContainText(/£[\d,.]+ so far/)
  await expect(figure).toContainText('Your part of what’s been logged.')
  const logged = (await figure.innerText()).match(/£[\d,]+\.\d\d/)![0]
  await expect(page.getByTestId('cost-pay')).toContainText(/You owe £[\d,.]+\. You can pay now, and if expenses change later, only the difference is left\./)
  const owed = (await page.getByTestId('cost-pay').innerText()).match(/£[\d,]+\.\d\d/)![0]
  for (const width of [390, 320]) {
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      await page.setViewportSize({ width, height: 700 })
      await fits(page)
    }
  }
  await page.goto(`${T}/money`)
  await expect(page.getByText(`You owe ${owed}`).first()).toBeVisible()
  await expect(page.locator('main')).toContainText(logged)
})

test('the cost before anything is logged, with a loose expense, and on the waitlist', async ({ page, mock }) => {
  const all = { expenses: mock.db.expenses, expense_splits: mock.db.expense_splits }
  Object.assign(mock.db, { expenses: [], expense_splits: [], expense_line_items: [], expense_allocation_links: [] })
  await signIn(page, mock, 'participant')
  await page.goto(T)
  await expect(page.getByTestId('cost-figure')).toContainText(/About £[\d,]+.* for you/)
  await expect(page.getByTestId('cost-figure')).toContainText('From what’s planned so far.')
  await expect(page.getByTestId('cost-pay')).toContainText('Nothing to pay yet')

  const taxi = { ...all.expenses[0], category: 'accommodation', option_id: null, booking_id: null }
  mock.db.expenses = [taxi]
  mock.db.expense_splits = all.expense_splits.filter((s) => s.expense_id === taxi.id)
  await page.reload()
  await expect(cost(page)).toContainText('so far')
  await expect(cost(page)).toContainText('Some planned costs may already be in here.')
  await expect(cost(page)).not.toContainText('more is planned')

  mock.db.expenses = []
  mock.db.expense_splits = []
  const me = mock.db.trip_participants.find((p) => p.trip_id === ID.tripPlan && p.user_id === ID.pat)!
  me.confirmation_status = 'waitlist'
  await page.reload()
  await expect(cost(page)).toContainText('You’ll see your costs if you get a place.')
  await expect(page.getByTestId('cost-figure')).toHaveCount(0)
})

test('recent activity: a row about something opens it', async ({ page, mock }) => {
  mock.db.activity_feed.push({ id: uid(2), trip_id: ID.tripPlan, actor: ID.olive, verb: 'event_updated', entity: { type: 'timeline_event', id: ID.event, label: 'Fly out' }, metadata: null, created_at: new Date().toISOString() })
  await signIn(page, mock, 'participant')
  await page.goto(T)
  await page.getByRole('button', { name: 'Recent activity' }).click()
  await page.getByRole('button', { name: /updated "Fly out" on the plan/ }).click()
  await expect(page.getByRole('dialog')).toContainText('Fly out')
})
