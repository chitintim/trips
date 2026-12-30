/** A trip that is gone (deleted, left, or never there): nothing is asked about it, and no browser error is recorded. */
import type { Page } from '@playwright/test'
import { test, expect, signIn, ID } from '../support/test'
import { openTripMenuItem } from '../support/app'
import type { MockBackend } from '../support/mock'
import { SUPABASE_URL } from '../support/env'

interface Seen {
  url: string
  body: string
}

/** Every call to the backend, the failed answers, and the browser errors the app reported. */
function watch(page: Page) {
  const requests: Seen[] = []
  const failed: string[] = []
  page.on('request', (r) => {
    if (r.url().startsWith(SUPABASE_URL)) requests.push({ url: r.url(), body: r.postData() ?? '' })
  })
  page.on('response', (r) => {
    if (r.status() >= 400) failed.push(`${r.status()} ${r.url()}`)
  })
  return { requests, failed, reports: () => requests.filter((r) => r.url.includes('/rpc/log_client_error')) }
}

const rpc = (mock: MockBackend, name: string, body: unknown) => mock.override({ match: (target) => target === `rpc/${name}`, body })

/** The call takes the trip out of the mock's tables, so a later read of it gets the 406 the real service gives. Returns how many calls had been seen by then. */
async function takesAway(page: Page, mock: MockBackend, name: string, seen: { requests: Seen[] }) {
  const at = { count: -1 }
  await page.route(`**/rest/v1/rpc/${name}`, async (route) => {
    if (route.request().method() === 'POST') {
      mock.db.trips = mock.db.trips.filter((t) => t.id !== ID.tripPlan)
      mock.db.trip_participants = mock.db.trip_participants.filter((p) => p.trip_id !== ID.tripPlan)
      at.count = seen.requests.length
    }
    await route.fallback()
  })
  return at
}

/** Coming back to the tab reads again whatever is still on screen or still wanted. */
async function comeBack(page: Page) {
  await page.evaluate(() => {
    window.dispatchEvent(new Event('visibilitychange'))
    window.dispatchEvent(new Event('focus'))
  })
  await page.waitForTimeout(2_500) // the retry of a failed read, and the hold before a report
}

for (const [what, who, entry, fn, check] of [
  ['deleting', 'organiser', 'Delete trip', 'delete_trip', 'trip_delete_check'],
  ['leaving', 'participant', 'Leave trip', 'leave_trip', 'trip_leave_check'],
] as const) {
  test(`${what} a trip asks nothing more about it and records no error`, async ({ page, mock, problems }) => {
    await signIn(page, mock, who)
    rpc(mock, check, { can_delete: true, can_leave: true, blockers: [], reason: null, override_available: false, counts: { people: 4, expenses: 0, payments: 0 } })
    rpc(mock, fn, { ok: true })
    const seen = watch(page)
    const done = await takesAway(page, mock, fn, seen)
    await page.goto(`/${ID.tripPlan}`)
    // long enough on the trip for the parts read after the page is up (the saved copy's)
    await page.waitForTimeout(2_500)
    await openTripMenuItem(page, entry)
    if (what === 'deleting') {
      await page.getByRole('textbox', { name: /to confirm/ }).fill('Alpine Planning')
      await page.getByRole('button', { name: 'Delete for ever' }).click()
    } else await page.getByRole('dialog').getByRole('button', { name: 'Leave trip' }).click()
    await expect(page).toHaveURL(/localhost:\d+\/$/)
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await comeBack(page)
    await expect(page).toHaveURL(/localhost:\d+\/$/)
    await expect(page.getByRole('heading', { name: 'Alpine Planning' })).toHaveCount(0)

    expect(done.count).toBeGreaterThanOrEqual(0)
    const after = seen.requests.slice(done.count).filter((r) => !r.url.endsWith(`/rpc/${fn}`) && (r.url.includes(ID.tripPlan) || r.body.includes(ID.tripPlan)))
    expect(after.map((r) => r.url), 'calls about the trip after it was gone').toEqual([])
    expect(seen.failed, 'failed calls').toEqual([])
    expect(seen.reports().map((r) => r.body), 'browser errors reported').toEqual([])
    expect(problems.pageErrors).toEqual([])
  })
}

const NOT_FOUND = "We can't find this trip"

for (const path of ['/abc', '/abc/money', '/trips/abc', `/${ID.tripPlan}x`, '/abc?open=rsvp']) {
  test(`${path} is "not found": nothing is asked with that id, and nothing is reported`, async ({ page, mock, problems }) => {
    await signIn(page, mock, 'organiser')
    const seen = watch(page)
    await page.goto(path)
    await expect(page.getByText(NOT_FOUND)).toBeVisible()
    await page.waitForTimeout(2_500)
    const bad = path.startsWith(`/${ID.tripPlan}`) ? `${ID.tripPlan}x` : path.startsWith('/trips') ? 'eq.trips' : 'abc'
    expect(seen.requests.filter((r) => r.url.includes(bad) || r.body.includes(bad)).map((r) => r.url)).toEqual([])
    expect(seen.failed).toEqual([])
    expect(seen.reports()).toEqual([])
    expect(problems.pageErrors).toEqual([])
    await page.getByRole('button', { name: 'Back to your trips' }).click()
    await expect(page).toHaveURL(/localhost:\d+\/$/)
  })
}

// The database is asked here (the address is well formed) and says there is no such row: an answer, not a fault.
for (const [what, path, title] of [
  ['an unknown trip', '/00000000-0000-4000-8000-000000009999', NOT_FOUND],
  ['an unknown receipt link', '/claim/NOSUCHCODE', 'Link not found'],
] as const) {
  test(`${what} says so and records no error`, async ({ page, mock }) => {
    await signIn(page, mock, 'organiser')
    const seen = watch(page)
    await page.goto(path)
    await expect(page.getByText(title)).toBeVisible()
    await page.waitForTimeout(2_500)
    expect(seen.reports().map((r) => r.body)).toEqual([])
  })
}
