/* eslint-disable react-hooks/rules-of-hooks, no-empty-pattern -- `use` is Playwright's fixture callback, not a React hook */
/**
 * Review 143 item 10: the trip opened once, then reopened after more than a minute with no signal and an expired sign-in, on the real kept app.
 * The saved copy is by then older than the refresh time, so every screen tries to refresh it and fails: what was saved must STAY.
 *
 * The clock of the whole browser is MOVED (to 90 seconds after the save, and running from there); the wait for the refresh to give up is a real
 * one. A test that needs another package's screen carries that package's tag.
 */
import { expect, type BrowserContext, type Page } from '@playwright/test'
import { ID, makeDb, NOW_DURING } from '../support/fixtures'
import { moveDate, pinDate } from '../support/clock'
import { sessionFor } from '../support/mock'
import { Servers } from './servers'
import { signInOnDevice } from './signedIn'
import { test as base } from './test'
import { STORAGE_KEY } from './env'

const SAVED_AT = '2027-01-25T00:12:00.000Z' // 09:12 in Tokyo
const REOPENED_AT = '2027-01-25T00:13:30.000Z'
const EXPIRED_AT = '2027-01-25T00:11:00.000Z'
const REF = 'ZZ-STAY-42'
const DOOR = '4471#'
const ERRORS = /Couldn't load/

const test = base.extend<{ servers: Servers }>({
  servers: async ({}, use) => {
    const servers = new Servers()
    const db = (servers.mock.db = makeDb({ stage: 'during' }))
    const event = db.trip_timeline_events[0]
    Object.assign(event, { title: 'Snow Lodge', location: '1 Snow Lane, Testville' })
    db.bookings.push({
      id: ID.booking, trip_id: ID.tripPlan, title: 'Snow Lodge', vendor: 'Snow Lodge', confirmation_ref: REF, timeline_event_id: event.id, option_id: null,
      place_id: null, expense_id: null, amount: null, currency: null, booked_by: ID.olive, booking_date: null, cancellation_deadline: null,
      refundable: false, notes: null, document_url: null, status: 'confirmed', created_at: event.created_at, updated_at: event.updated_at,
    })
    servers.mock.override({ match: (target) => target === 'rpc/get_trip_essentials', body: [{ id: 'door-1', kind: 'door', label: 'Front door', value: DOOR }] })
    servers.mock.clock = NOW_DURING
    servers.mock.currentUserId = ID.pat
    await servers.start()
    await use(servers)
    await servers.stop()
  },
})

/** The parts of the trip that are in the saved copy. */
const savedParts = (page: Page) =>
  page.evaluate(
    (tripId) =>
      new Promise<string[]>((resolve) => {
        const open = indexedDB.open('trips-saved', 1)
        open.onupgradeneeded = () => open.result.createObjectStore('copies')
        open.onsuccess = () => {
          const all = open.result.transaction('copies').objectStore('copies').getAll()
          all.onsuccess = () => {
            open.result.close()
            const copy = (all.result as Array<{ tripId: string; queries: Array<{ queryKey: string[] }> }>).find((c) => c.tripId === tripId)
            resolve(copy?.queries.map((q) => q.queryKey[2] ?? q.queryKey[0]) ?? [])
          }
        }
      }),
    ID.tripPlan,
  )

const appKept = (page: Page) =>
  page.evaluate(async () => {
    for (const name of (await caches.keys()).filter((n) => n.startsWith('trips-app-'))) if (await (await caches.open(name)).match('/index.html', { ignoreVary: true })) return true
    return false
  })

const session = (servers: Servers, expiresAt: string) => ({ ...sessionFor(servers.mock.user()), expires_at: Math.floor(Date.parse(expiresAt) / 1000) })

interface Way {
  /** The phone says it has no signal; otherwise it claims to be online and reaches nothing. */
  airplane: boolean
  /** The access token ran out while the phone was in the pocket (the ruled case); otherwise it is still good. */
  expired: boolean
}

/** The trip opened once with signal at 09:12 (only Today is looked at), then: a minute and a half later, no server. */
async function openedThenOffline(context: BrowserContext, page: Page, servers: Servers, { airplane, expired }: Way) {
  await pinDate(context, SAVED_AT)
  await signInOnDevice(page, session(servers, '2027-01-26T00:00:00Z'))
  await page.goto(`/${ID.tripPlan}`)
  await expect(page.getByText('Onsen').first()).toBeVisible()
  await expect.poll(() => appKept(page), { timeout: 30_000 }).toBe(true)
  await expect.poll(() => savedParts(page), { timeout: 40_000 }).toEqual(expect.arrayContaining(['detail', 'expenses', 'bookings', 'timeline', 'essentials']))
  if (expired) await page.evaluate(({ k, v }) => localStorage.setItem(k, v), { k: STORAGE_KEY, v: JSON.stringify(session(servers, EXPIRED_AT)) })
  await page.close()
  await moveDate(context, REOPENED_AT)
  if (airplane) await context.addInitScript(() => Object.defineProperty(Navigator.prototype, 'onLine', { get: () => false, configurable: true }))
  await servers.set('stopped')
}

const banner = ({ airplane }: Way) => (airplane ? 'No signal. This is your saved copy from 09:12.' : 'Getting the latest. This is your copy from 09:12.')

/**
 * Lets every refresh give up. With a good token the request fails at once and is tried once more a second later. With an expired one
 * supabase-js first tries to renew it for 30 seconds by the clock, and then again for the retry (measured: the screen's error came after
 * 105 real seconds): so the clock is moved on by 40 seconds every few seconds, as if the phone lay there.
 */
async function givenUp(page: Page, way: Way) {
  if (!way.expired) return page.waitForTimeout(8_000)
  for (let i = 1; i <= 18; i++) {
    await page.waitForTimeout(3_000)
    await moveDate(page, Date.parse(REOPENED_AT) + i * 40_000)
  }
}

/** A cold start on `path`, then the time the refresh takes to give up. */
async function reopen(context: BrowserContext, path: string, way: Way) {
  const page = await context.newPage()
  await page.goto(path)
  // a sheet that the address opens shows the line itself and hides the page's copy behind it: whichever can be seen
  await expect(page.getByText(banner(way)).filter({ visible: true }).first()).toBeVisible({ timeout: 15_000 })
  await givenUp(page, way)
  await expect(page).not.toHaveURL(/login/)
  return page
}

async function stays(page: Page, way: Way, shows: Array<string | RegExp>) {
  await expect(page.getByText(banner(way)).first()).toBeVisible()
  for (const text of shows) await expect.soft(page.getByText(text).filter({ visible: true }).first(), `${text} is still there`).toBeVisible({ timeout: 2_000 })
  await expect.soft(page.getByText(ERRORS), 'no error over saved data').toHaveCount(0, { timeout: 1_000 })
}

const SIGN_INS = [
  { name: 'the sign-in expired', expired: true },
  { name: 'the sign-in still good', expired: false },
]

for (const { name, expired } of SIGN_INS) {
  for (const airplane of [true, false]) {
    const way = { airplane, expired }
    const how = airplane ? 'in airplane mode' : 'with a server that cannot be reached'
    test(`reopened after a minute ${how}, ${name}: the header, the banner with its time and Your trips stay`, async ({ context, page, servers }) => {
      test.setTimeout(200_000)
      await openedThenOffline(context, page, servers, way)
      // Both at once: the wait for the refresh to give up is the long part.
      const [trip, list] = await Promise.all([reopen(context, `/${ID.tripPlan}`, way), reopen(context, '/', way)])
      await expect(trip.getByText(banner(way)).first()).toBeVisible()
      await expect(trip.getByRole('heading', { level: 1 })).toContainText('Alpine Planning')
      await stays(list, way, ['Alpine Planning'])
    })
  }

  const way = { airplane: true, expired }
  test(`reopened after a minute with no signal, ${name}: Today keeps the day, the booking reference and the door code`, async ({ context, page, servers }) => {
    test.setTimeout(200_000)
    await openedThenOffline(context, page, servers, way)
    const today = await reopen(context, `/${ID.tripPlan}`, way)
    await stays(today, way, ['Onsen', 'Snow Lodge', DOOR])
    await today.getByText('Snow Lodge').filter({ visible: true }).first().click()
    await expect(today.getByRole('dialog').getByText(REF)).toBeVisible()
  })

  test(`reopened after a minute with no signal, ${name}: Plan keeps the plan and the booking reference`, async ({ context, page, servers }) => {
    test.setTimeout(200_000)
    await openedThenOffline(context, page, servers, way)
    const plan = await reopen(context, `/${ID.tripPlan}/plan`, way)
    await stays(plan, way, ['Onsen', 'Snow Lodge'])
    await plan.getByText('Snow Lodge').filter({ visible: true }).first().click()
    await expect(plan.getByRole('dialog').getByText(REF)).toBeVisible()
  })

  test(`reopened after a minute with no signal, ${name}: Money keeps "You owe" with its amount`, async ({ context, page, servers }) => {
    test.setTimeout(200_000)
    await openedThenOffline(context, page, servers, way)
    const money = await reopen(context, `/${ID.tripPlan}/money`, way)
    await stays(money, way, ['You owe', '£15.00', 'Welcome dinner'])
  })

  test(`reopened after a minute with no signal, ${name}: People keeps the people`, async ({ context, page, servers }) => {
    test.setTimeout(200_000)
    await openedThenOffline(context, page, servers, way)
    const people = await reopen(context, `/${ID.tripPlan}/people`, way)
    await stays(people, way, [/Olive/, /Gina/])
  })
}

// Payment details are never written to the phone, so with no signal Settle up never has them: that is said once, quietly, and is not an error.
for (const airplane of [true, false]) {
  const way = { airplane, expired: false }
  const how = airplane ? 'with no signal' : 'with a server that cannot be reached'
  test(`reopened after a minute ${how}: Settle up keeps who pays whom and says once that payment details need signal`, async ({ context, page, servers }) => {
    test.setTimeout(200_000)
    await openedThenOffline(context, page, servers, way)
    const money = await reopen(context, `/${ID.tripPlan}/money?open=settle`, way)
    const sheet = money.getByRole('dialog')
    await expect(sheet.getByText(/You pay Olive|Who pays whom/).first()).toBeVisible()
    await expect(sheet.getByText("Payment details aren't kept on this phone. They show when you're back online.")).toHaveCount(1)
    await expect.soft(money.getByText(/Couldn't load|couldn't be loaded/), 'no error over saved data').toHaveCount(0, { timeout: 1_000 })
  })
}

test('an expense typed with no signal is still there when the signal is back, and is added once', async ({ context, page, servers }) => {
  test.setTimeout(200_000)
  const way = { airplane: false, expired: true }
  await openedThenOffline(context, page, servers, way)
  const trip = await context.newPage()
  await trip.goto(`/${ID.tripPlan}`)
  await expect(trip.getByText(banner(way)).first()).toBeVisible({ timeout: 15_000 })
  await trip.getByRole('button', { name: 'Add', exact: true }).filter({ visible: true }).first().click()
  await trip.getByRole('dialog', { name: 'Add' }).getByRole('button', { name: /^Expense/ }).click()
  const amount = trip.getByRole('textbox', { name: 'Amount' })
  const what = trip.getByRole('textbox', { name: 'What was it for?' })
  await amount.fill('12')
  await what.fill('Lift pass')

  // Signal back under the open form. (WebKit and Chromium alike: the servers come back and the page is told.)
  await servers.set('up')
  await trip.evaluate(() => window.dispatchEvent(new Event('online')))
  await expect(trip.getByText(/copy from 09:12/)).toHaveCount(0, { timeout: 45_000 })
  await expect(amount).toHaveValue('12')
  await expect(what).toHaveValue('Lift pass')
  expect(servers.mock.writes.filter((w) => w.target === 'rpc/save_expense'), 'nothing is sent by itself').toHaveLength(0)
  await trip.getByRole('button', { name: /^Add .12/ }).click()
  await expect(trip.getByRole('dialog')).toHaveCount(0)
  expect(servers.mock.writes.filter((w) => w.target === 'rpc/save_expense')).toHaveLength(1)
})
