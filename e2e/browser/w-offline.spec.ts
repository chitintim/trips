/**
 * Reading without signal, on the normal mocked suite (WebKit has no service worker here: the app's files come from the running server, so these
 * cover signed-in-without-signal, the saved copy, the banner and signing out; the kept app itself is proved in e2e/offline/).
 * "No signal" here: the server unreachable while the phone says it is online, a server that never answers, and navigator.onLine false.
 */
import type { Page, Route } from '@playwright/test'
import { test, expect, signIn, duringTrip, ID } from '../support/test'
import { STORAGE_KEY, SUPABASE_URL } from '../support/env'
import type { MockBackend } from '../support/mock'

test.use({ timezoneId: 'Asia/Tokyo' })

const AT_0912 = '2027-01-25T00:12:00.000Z'
const AT_1400 = '2027-01-25T05:00:00.000Z'
const AT_1800 = '2027-01-25T09:00:00.000Z'

export const REF = 'ZZ-STAY-42'
export const ADDRESS = '1 Snow Lane, Testville'

function addStay(mock: MockBackend) {
  const event = mock.db.trip_timeline_events[0]
  // the stay's address, typed where the plan item says where it is
  Object.assign(event, { title: 'Snow Lodge', location: ADDRESS })
  mock.db.bookings.push({
    id: ID.booking, trip_id: ID.tripPlan, title: 'Snow Lodge', vendor: 'Snow Lodge', confirmation_ref: REF, timeline_event_id: event.id,
    option_id: null, place_id: null, expense_id: null, amount: null, currency: null, booked_by: ID.olive, booking_date: null,
    cancellation_deadline: null, refundable: false, notes: null, document_url: null, status: 'confirmed', created_at: event.created_at, updated_at: event.updated_at,
  })
}

type Saved = { savedAt: number; tripId: string }
/** What is in the saved copy's database. */
export function savedRecords(page: Page): Promise<Saved[]> {
  return page.evaluate(
    () =>
      new Promise<Saved[]>((resolve) => {
        const open = indexedDB.open('trips-saved', 1)
        open.onupgradeneeded = () => open.result.createObjectStore('copies')
        open.onsuccess = () => {
          const all = open.result.transaction('copies').objectStore('copies').getAll()
          all.onsuccess = () => {
            open.result.close()
            resolve(all.result)
          }
        }
      })
  )
}

/** Signed in, the trip opened once with signal at 09:12, the copy written. */
async function openedOnce(page: Page, mock: MockBackend) {
  await duringTrip(page, mock)
  addStay(mock)
  const session = await signIn(page, mock, 'participant')
  await page.clock.setFixedTime(new Date(AT_0912))
  // Straight into the trip: Your trips is never opened, and is saved all the same.
  await page.goto(`/${ID.tripPlan}`)
  await expect(page.getByText('Onsen').first()).toBeVisible()
  await expect.poll(async () => (await savedRecords(page)).find((r) => r.tripId === ID.tripPlan)?.savedAt, { timeout: 15_000 }).toBe(Date.parse(AT_0912))
  await expect.poll(async () => (await savedRecords(page)).some((r) => r.tripId === ''), { timeout: 15_000 }).toBe(true)
  return session
}

async function expire(page: Page, session: { expires_at: number }, hoursAgo: number, now: string) {
  await page.evaluate(({ k, v }) => localStorage.setItem(k, v), { k: STORAGE_KEY, v: JSON.stringify({ ...session, expires_at: Math.floor(Date.parse(now) / 1000) - hoursAgo * 3600 }) })
}

const noServer = (page: Page) => page.route(`${SUPABASE_URL}/**`, (route) => route.abort())
const silentServer = (page: Page) => page.route(`${SUPABASE_URL}/**`, () => new Promise<void>(() => {}))
const sayOffline = (page: Page) => page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'onLine', { get: () => false, configurable: true }))

const WAYS = [
  { name: 'the server cannot be reached', cut: noServer, banner: 'Getting the latest. This is your copy from 09:12.' },
  { name: 'the server never answers', cut: silentServer, banner: 'Getting the latest. This is your copy from 09:12.' },
  { name: 'the phone says it is offline', cut: async (page: Page) => { await noServer(page); await sayOffline(page) }, banner: 'No signal. This is your saved copy from 09:12.' },
]

for (const way of WAYS) {
  for (const hoursAgo of [1, 8 * 24]) {
    test(`a cold start when ${way.name}, the sign-in expired ${hoursAgo} hours ago, shows the saved trip`, async ({ page, mock }) => {
      const session = await openedOnce(page, mock)
      await expire(page, session, hoursAgo, AT_1400)
      await page.clock.setFixedTime(new Date(AT_1400))
      await way.cut(page)
      // A new document with the same storage: nothing in memory.
      await page.goto(`/${ID.tripPlan}`)
      await expect(page.getByText(way.banner)).toBeVisible({ timeout: 9_000 })
      await expect(page.getByText('Onsen').first()).toBeVisible()
      await expect(page).not.toHaveURL(/login/)

      await page.goto(`/${ID.tripPlan}/plan`)
      await expect(page.getByText('Snow Lodge').first()).toBeVisible({ timeout: 9_000 })
      await page.getByText('Snow Lodge').first().click()
      await expect(page.getByRole('dialog').getByText(REF)).toBeVisible()
      await expect(page.getByRole('dialog').getByText(ADDRESS).first()).toBeVisible()

      await page.goto(`/${ID.tripPlan}/money`)
      await expect(page.getByText('You owe').first()).toBeVisible({ timeout: 9_000 })
      await expect(page.getByText(way.banner).first()).toBeVisible()

      await page.goto('/')
      await expect(page.getByText(way.banner)).toBeVisible({ timeout: 9_000 })
      await expect(page.getByText('Alpine Planning').first()).toBeVisible()
    })
  }
}

/** Review 143 item 10: the copy is older than the refresh time and the refresh fails. The cold starts above look at the first paint only. */
test('reopened a minute later with no signal, the saved money and plan stay once the refresh has given up', async ({ page, mock }) => {
  test.setTimeout(60_000)
  await openedOnce(page, mock)
  await page.clock.setFixedTime(new Date(Date.parse(AT_0912) + 60_000))
  await noServer(page)
  await page.goto(`/${ID.tripPlan}/money`)
  await expect(page.getByText(WAYS[0].banner).first()).toBeVisible({ timeout: 9_000 })
  // the refresh's retries are over by now
  await page.waitForTimeout(9_000)
  await expect(page.getByText("Couldn't load expenses")).toHaveCount(0, { timeout: 1 })
})

test('the time stays the time of the data, however often it is opened', async ({ page, mock }) => {
  await openedOnce(page, mock)
  await noServer(page)
  await sayOffline(page)
  for (const now of [AT_1400, AT_1800]) {
    await page.clock.setFixedTime(new Date(now))
    await page.goto(`/${ID.tripPlan}`)
    await expect(page.getByText('No signal. This is your saved copy from 09:12.')).toBeVisible()
    await page.waitForTimeout(3_000)
  }
  expect((await savedRecords(page)).find((r) => r.tripId === ID.tripPlan)?.savedAt).toBe(Date.parse(AT_0912))
})

test('a trip never opened on this phone says so, with a way back', async ({ page, mock }) => {
  await signIn(page, mock, 'participant')
  await page.goto('/')
  await noServer(page)
  await sayOffline(page)
  await page.goto(`/${ID.tripDone}`)
  await expect(page.getByText("This trip isn't saved on this phone.")).toBeVisible({ timeout: 9_000 })
  await expect(page.getByText('It loads by itself when your phone has signal.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Your trips', exact: true })).toBeVisible()
})

test('a slow start with signal never shows old data, and fresh data replaces a saved copy', async ({ page, mock }) => {
  await openedOnce(page, mock)
  mock.db.trip_timeline_events[1].title = 'Sauna'
  await page.clock.setFixedTime(new Date(AT_1400))
  await page.goto(`/${ID.tripPlan}`)
  await expect(page.getByText('Sauna').first()).toBeVisible()
  await expect(page.getByText(/saved copy|copy from/)).toHaveCount(0)
  // the fresh copy is on the phone before the page is thrown away, every time and not only on a slow machine
  await expect.poll(async () => (await savedRecords(page)).find((r) => r.tripId === ID.tripPlan)?.savedAt, { timeout: 15_000 }).toBe(Date.parse(AT_1400))

  // A dead spot, then signal again: somebody moved the plan meanwhile.
  await noServer(page)
  await page.goto(`/${ID.tripPlan}`)
  await expect(page.getByText(/This is your copy from/)).toBeVisible({ timeout: 9_000 })
  mock.db.trip_timeline_events[1].title = 'Dinner'
  // Time has passed. Under a stopped clock the fresh answer would be stamped no later than the copy, and the banner would rightly stay: that is what
  // failed on CI's WebKit, where the machine was slow enough for the 14:00 copy to be written before the reload.
  await page.clock.setFixedTime(new Date(AT_1800))
  await page.unroute(`${SUPABASE_URL}/**`)
  await expect(page.getByText('Dinner').first()).toBeVisible({ timeout: 25_000 })
  await expect(page.getByText(/This is your copy from/)).toHaveCount(0)
})

/** Signed in, saved, then opened again in a dead spot that the phone does not know about. `held` names a table whose requests wait for an answer. */
async function inADeadSpot(page: Page, mock: MockBackend, held?: string) {
  await openedOnce(page, mock)
  await page.clock.setFixedTime(new Date(AT_1400))
  const server = { down: new Set<string>(['*']), waiting: [] as Route[], refused: [] as string[] }
  await page.route(`${SUPABASE_URL}/**`, (route) => {
    const table = new URL(route.request().url()).pathname.split('/').pop()!
    if (held === table && server.down.has('*')) return void server.waiting.push(route)
    if (!server.down.has('*') && !server.down.has(table)) return route.fallback()
    server.refused.push(table)
    return route.abort()
  })
  await page.goto(`/${ID.tripPlan}`)
  await expect(page.getByText(/This is your copy from/)).toBeVisible({ timeout: 9_000 })
  return server
}
const triedTwice = (server: { refused: string[] }, table: string) => () => server.refused.filter((t) => t === table).length >= 2

/**
 * CI run 51827601092: the plan's own request was still waiting when the signal came back, the others had already given up, and the banner stayed
 * over the fresh plan until the ten-second timer. The first answer is the signal to ask for the rest.
 */
test('when the first fresh answer arrives, the parts that had given up are asked for at once', async ({ page, mock }) => {
  const server = await inADeadSpot(page, mock, 'trip_timeline_events')
  for (const table of ['trips', 'bookings', 'expenses']) await expect.poll(triedTwice(server, table), { intervals: [100] }).toBe(true)
  await expect.poll(() => server.waiting.length).toBeGreaterThan(0)
  mock.db.trip_timeline_events[1].title = 'Dinner'
  await page.clock.setFixedTime(new Date(AT_1800))
  server.down.clear()
  for (const route of server.waiting.splice(0)) await route.fallback()
  await expect(page.getByText('Dinner').first()).toBeVisible()
  // Well inside the ten seconds of the timer.
  await expect(page.getByText(/This is your copy from/)).toHaveCount(0, { timeout: 3_000 })
})

test('the banner stays while a balance carried from another trip is still the saved one', async ({ page, mock }) => {
  const server = await inADeadSpot(page, mock)
  for (const table of ['settlement_carryovers', 'bookings', 'expenses']) await expect.poll(triedTwice(server, table), { intervals: [100] }).toBe(true)
  mock.db.trip_timeline_events[1].title = 'Dinner'
  await page.clock.setFixedTime(new Date(AT_1800))
  server.down = new Set(['settlement_carryovers'])
  // Every other part is fresh by now, the plan included.
  await expect(page.getByText('Dinner').first()).toBeVisible({ timeout: 15_000 })
  const before = server.refused.length
  await expect.poll(() => server.refused.length, { timeout: 15_000 }).toBeGreaterThan(before)
  await expect(page.getByText(/This is your copy from/)).toBeVisible()
  server.down.clear()
  await expect(page.getByText(/This is your copy from/)).toHaveCount(0, { timeout: 15_000 })
})

test('somebody who has been taken off the trip loses the saved copy', async ({ page, mock }) => {
  await openedOnce(page, mock)
  mock.db.trip_participants = mock.db.trip_participants.filter((p) => !(p.trip_id === ID.tripPlan && p.user_id === ID.pat))
  await page.reload()
  await expect.poll(async () => (await savedRecords(page)).some((r) => r.tripId === ID.tripPlan), { timeout: 15_000 }).toBe(false)
})

async function signOutFromProfile(page: Page) {
  await page.goto('/')
  await page.getByRole('button', { name: 'Profile' }).click()
  await page.getByRole('button', { name: 'Sign out' }).click()
  // Signing out draws the sign-in page at once and THEN loads it again (lib/signOut.ts): its heading and address are there before the second
  // load, which would cut a read of the page in half. A mark left on this document is gone once the new one is here.
  await page.evaluate(() => Object.assign(window, { signedInDocument: true }))
  await page.getByRole('dialog', { name: 'Sign out?' }).getByRole('button', { name: 'Sign out' }).click()
  await page.waitForFunction(() => !('signedInDocument' in window))
  await expect(page).toHaveURL(/\/login/)
  await expect(page.getByRole('heading', { name: 'Sign in', exact: true })).toBeVisible()
}
const storedSignIn = (page: Page) => page.evaluate((k) => localStorage.getItem(k), STORAGE_KEY)

test('signing out leaves no sign-in, no saved copy and no kept files', async ({ page, mock }) => {
  await openedOnce(page, mock)
  await signOutFromProfile(page)
  expect(await storedSignIn(page)).toBeNull()
  expect(await savedRecords(page)).toEqual([])
})

test('signing out without signal takes the sign-in off the phone, and it stays off after a restart', async ({ page, mock }) => {
  await openedOnce(page, mock)
  await noServer(page)
  await signOutFromProfile(page)
  await expect(page.getByText("You're signed out on this phone.")).toBeVisible()
  expect(await storedSignIn(page)).toBeNull()
  expect(await savedRecords(page)).toEqual([])
  await page.unroute(`${SUPABASE_URL}/**`)
  await page.goto(`/${ID.tripPlan}`)
  await expect(page).toHaveURL(/\/login/)
})

test('the phone cleared the saved copy but not the sign-in: the trip says it is not saved, shows nothing as empty, and loads once there is signal', async ({ page, mock }) => {
  await openedOnce(page, mock)
  await page.evaluate(async () => {
    await new Promise((done) => {
      const gone = indexedDB.deleteDatabase('trips-saved')
      gone.onsuccess = gone.onerror = gone.onblocked = () => done(null)
    })
    if ('caches' in window) for (const name of await caches.keys()) await caches.delete(name)
  })
  await noServer(page)
  await sayOffline(page)
  await page.goto(`/${ID.tripPlan}`)
  await expect(page.getByText("This trip isn't saved on this phone.")).toBeVisible({ timeout: 9_000 })
  await expect(page.getByText('It loads by itself when your phone has signal.')).toBeVisible()
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0)
  // Your trips, with its copy gone too: said, not "No trips yet".
  await page.getByRole('button', { name: 'Your trips', exact: true }).click()
  await expect(page.getByText("Your trips aren't saved on this phone. Open Trips with signal to see them.")).toBeVisible()
  await expect(page.getByText('No trips yet')).toHaveCount(0)
})

test('with signal that gets no answer and no copy, the trip offers to try again, and loads', async ({ page, mock }) => {
  await signIn(page, mock, 'participant')
  await page.goto('/login')
  await noServer(page)
  await page.goto(`/${ID.tripPlan}`)
  await expect(page.getByText("This trip isn't saved on this phone.")).toBeVisible({ timeout: 20_000 })
  await page.unroute(`${SUPABASE_URL}/**`)
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
})

test('everything the site stored is gone: with signal it opens on sign-in, with no error', async ({ page, mock }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await openedOnce(page, mock)
  // A file of this site that runs none of the app, so that nothing writes while it is being cleared.
  await page.goto('/sw.js')
  await page.evaluate(async () => {
    // (sessionStorage stays: it holds the test's own note that the sign-in has been put there once.)
    localStorage.clear()
    indexedDB.deleteDatabase('trips-saved')
    if ('caches' in window) for (const name of await caches.keys()) await caches.delete(name)
  })
  await page.goto(`/${ID.tripPlan}`)
  await expect(page).toHaveURL(/\/login/)
  await expect(page.getByRole('button', { name: /sign in/i }).first()).toBeVisible()
  await expect(page.getByRole('alert')).toHaveCount(0)
  expect(errors).toEqual([])
})

test('with storage blocked the trip still opens, and without signal it says it is not saved', async ({ page, mock }) => {
  await page.addInitScript(() => {
    IDBFactory.prototype.open = () => ({}) as IDBOpenDBRequest // hangs for ever
  })
  await signIn(page, mock, 'participant')
  await page.goto(`/${ID.tripPlan}`)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await noServer(page)
  await sayOffline(page)
  await page.goto(`/${ID.tripPlan}`)
  await expect(page.getByText("This trip isn't saved on this phone.")).toBeVisible({ timeout: 9_000 })
})

test('with storage full nothing breaks, and nothing is half saved', async ({ page, mock }) => {
  await page.addInitScript(() => {
    IDBObjectStore.prototype.put = () => {
      throw new DOMException('full', 'QuotaExceededError')
    }
  })
  await signIn(page, mock, 'participant')
  await page.goto(`/${ID.tripPlan}`)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await page.waitForTimeout(4_000)
  expect(await savedRecords(page)).toEqual([])
  await noServer(page)
  await sayOffline(page)
  await page.goto(`/${ID.tripPlan}`)
  await expect(page.getByText("This trip isn't saved on this phone.")).toBeVisible({ timeout: 9_000 })
})

test('only the three trips opened last stay, and nothing older than 60 days or somebody else\'s', async ({ page, mock }) => {
  await signIn(page, mock, 'participant')
  // Trips the person is on (a copy of a trip they are not on goes by itself).
  const plan = mock.db.trips.find((t) => t.id === ID.tripPlan)!
  for (let n = 1; n <= 3; n++) {
    mock.db.trips.push({ ...plan, id: `old-${n}`, name: `Old ${n}` })
    mock.db.trip_participants.push({ ...mock.db.trip_participants.find((p) => p.trip_id === ID.tripPlan && p.user_id === ID.pat)!, trip_id: `old-${n}` })
  }
  await page.goto('/login')
  await savedRecords(page)
  await page.evaluate(
    ({ me }) =>
      new Promise<void>((done) => {
        const open = indexedDB.open('trips-saved', 1)
        open.onsuccess = () => {
          const tx = open.result.transaction('copies', 'readwrite')
          const put = (userId: string, tripId: string, openedAt: number, savedAt = Date.now()) =>
            tx.objectStore('copies').put({ v: 1, userId, tripId, savedAt, openedAt, queries: [] }, `${userId}/${tripId}`)
          for (let n = 1; n <= 3; n++) put(me, `old-${n}`, n)
          put(me, 'ancient', Date.now(), Date.now() - 61 * 86_400_000)
          put('somebody-else', 'theirs', Date.now())
          tx.oncomplete = () => {
            open.result.close()
            done()
          }
        }
      }),
    { me: ID.pat }
  )
  await page.goto(`/${ID.tripPlan}`)
  await expect.poll(async () => (await savedRecords(page)).map((r) => r.tripId).sort(), { timeout: 15_000 }).toEqual(['', 'old-2', 'old-3', ID.tripPlan].sort())
})

test('offline, the save buttons are unavailable and nothing is sent', async ({ page, mock, context }) => {
  await openedOnce(page, mock)
  await context.setOffline(true)
  const before = mock.writes.length
  const writes = page.locator('[data-write]:visible')
  await expect(page.getByText('No signal. What you see may be out of date.')).toBeVisible()
  for (const button of await writes.all()) {
    await button.click({ force: true, timeout: 1_000 }).catch(() => {})
  }
  expect(mock.writes.length).toBe(before)
})

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [320, 390]) {
    test(`the new screens fit at ${width}px in ${scheme}`, async ({ page, mock }) => {
      await page.emulateMedia({ colorScheme: scheme })
      await page.setViewportSize({ width, height: 720 })
      await openedOnce(page, mock)
      await noServer(page)
      await sayOffline(page)
      const check = async () => {
        expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
      }
      await page.goto(`/${ID.tripPlan}`)
      await expect(page.getByText(/saved copy from 09:12/)).toBeVisible()
      await check()
      await page.goto(`/${ID.tripDone}`)
      await expect(page.getByText("This trip isn't saved on this phone.")).toBeVisible()
      await check()
      for (const button of await page.locator('main button:visible, [aria-label="Back to your trips"]').all()) expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    })
  }
}
