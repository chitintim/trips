/* eslint-disable react-hooks/rules-of-hooks, no-empty-pattern -- `use` is Playwright's fixture callback, not a React hook */
/**
 * "No signal" three ways, each with the real worker: the browser's offline switch, both servers stopped (navigator.onLine stays true), and
 * servers that accept and never answer. A new page on the same storage is a cold start.
 */
import { expect, test as base, type BrowserContext, type Page } from '@playwright/test'
import { ID, makeDb, NOW_DURING } from '../support/fixtures'
import { pinDate } from '../support/clock'
import { sessionFor } from '../support/mock'
import { Servers } from './servers'
import { signInOnDevice } from './signedIn'
import { APP_URL, STORAGE_KEY } from './env'

const AT_0912 = '2027-01-25T00:12:00.000Z'
const AT_1400 = '2027-01-25T05:00:00.000Z'
const AT_1800 = '2027-01-25T09:00:00.000Z'
const REF = 'ZZ-STAY-42'
const ADDRESS = '1 Snow Lane, Testville'

const test = base.extend<{ servers: Servers }>({
  servers: async ({}, use) => {
    const servers = new Servers()
    const db = (servers.mock.db = makeDb({ stage: 'during' }))
    const event = db.trip_timeline_events[0]
    Object.assign(event, { title: 'Snow Lodge', location: ADDRESS })
    db.bookings.push({
      id: ID.booking, trip_id: ID.tripPlan, title: 'Snow Lodge', vendor: 'Snow Lodge', confirmation_ref: REF, timeline_event_id: event.id, option_id: null,
      place_id: null, expense_id: null, amount: null, currency: null, booked_by: ID.olive, booking_date: null, cancellation_deadline: null,
      refundable: false, notes: null, document_url: null, status: 'confirmed', created_at: event.created_at, updated_at: event.updated_at,
    })
    servers.mock.clock = NOW_DURING
    servers.mock.currentUserId = ID.pat
    await servers.start()
    await use(servers)
    await servers.stop()
  },
})

const sessionExpiring = (servers: Servers, expiresAt: string) => ({ ...sessionFor(servers.mock.user()), expires_at: Math.floor(Date.parse(expiresAt) / 1000) })

/** What is stored: the app's caches that are complete, and the saved copies. */
function stored(page: Page) {
  return page.evaluate(async () => {
    const complete: string[] = []
    for (const name of (await caches.keys()).filter((n) => n.startsWith('trips-app-'))) {
      if (await (await caches.open(name)).match('/index.html', { ignoreVary: true })) complete.push(name)
    }
    const copies = await new Promise<Array<{ tripId: string; savedAt: number }>>((resolve) => {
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
    return { complete, trips: copies.map((c) => c.tripId), savedAt: copies.find((c) => c.tripId !== '')?.savedAt }
  })
}

/** Signed in, the trip opened with signal at 09:12, both the app and the trip kept. */
async function openedOnce(context: BrowserContext, page: Page, servers: Servers, build = 'first') {
  await pinDate(context, AT_0912)
  await signInOnDevice(page, sessionExpiring(servers, '2027-01-26T00:00:00Z'))
  await page.goto(`/${ID.tripPlan}`)
  await expect(page.getByText('Onsen').first()).toBeVisible()
  await expect.poll(async () => (await stored(page)).complete, { timeout: 30_000 }).toContain(`trips-app-${build}`)
  await expect.poll(async () => (await stored(page)).trips.sort(), { timeout: 20_000 }).toEqual(['', ID.tripPlan])
}

async function setExpiry(page: Page, servers: Servers, expiresAt: string) {
  await page.evaluate(({ k, v }) => localStorage.setItem(k, v), { k: STORAGE_KEY, v: JSON.stringify(sessionExpiring(servers, expiresAt)) })
}

const WAYS = [
  { name: 'the offline switch', cut: async (context: BrowserContext) => context.setOffline(true), banner: 'No signal. This is your saved copy from 09:12.' },
  { name: 'both servers stopped', cut: async (_c: BrowserContext, s: Servers) => s.set('stopped'), banner: 'Getting the latest. This is your copy from 09:12.' },
  // What the offline switch looks like to the app, where the switch itself cannot be used (see below).
  { name: 'both servers stopped and navigator.onLine false', cut: async (context: BrowserContext, s: Servers) => { await context.addInitScript(() => Object.defineProperty(Navigator.prototype, 'onLine', { get: () => false, configurable: true })); await s.set('stopped') }, banner: 'No signal. This is your saved copy from 09:12.' },
  { name: 'servers that never answer', cut: async (_c: BrowserContext, s: Servers) => s.set('silent'), banner: 'Getting the latest. This is your copy from 09:12.' },
]
const EXPIRY = [
  { name: 'still good', at: '2027-01-26T00:00:00Z' },
  { name: 'expired an hour ago', at: '2027-01-25T04:00:00Z' },
  { name: 'expired 8 days ago', at: '2027-01-17T05:00:00Z' },
]

/** A cold start: a new page on the same storage. Returns how long until `shows` was there. */
async function coldStart(context: BrowserContext, path: string, shows: (page: Page) => Promise<void>) {
  const page = await context.newPage()
  const started = Date.now()
  await page.goto(path, { waitUntil: 'commit' })
  await shows(page)
  const ms = Date.now() - started
  return { page, ms }
}

for (const way of WAYS) {
  for (const expiry of EXPIRY) {
    test(`with ${way.name} and a sign-in ${expiry.name}, every page of the trip opens within 6 seconds`, async ({ context, page, servers, browserName }) => {
      // NOT VERIFIED in WebKit: Playwright's offline switch fails the navigation itself ("WebKit encountered an internal error") before the
      // service worker is asked, so it says nothing about the app. Stopped and silent servers cover WebKit.
      test.fixme(browserName === 'webkit' && way.name === 'the offline switch', 'Playwright WebKit cannot open a page with its offline switch on')
      await openedOnce(context, page, servers)
      await setExpiry(page, servers, expiry.at)
      await page.close()
      await pinDate(context, AT_1400)
      await way.cut(context, servers)
      const see = (text: string | RegExp) => async (p: Page) => {
        await expect(p.getByText(way.banner).first()).toBeVisible({ timeout: 15_000 })
        await expect(p.getByText(text).first()).toBeVisible()
      }
      const pages: Array<[string, (p: Page) => Promise<void>]> = [
        [`/${ID.tripPlan}`, see('Onsen')],
        [`/${ID.tripPlan}/plan`, see('Snow Lodge')],
        [`/${ID.tripPlan}/money`, see('You owe')],
        ['/', see('Alpine Planning')],
      ]
      for (const [path, shows] of pages) {
        const opened = await coldStart(context, path, shows)
        console.log(`${test.info().project.name} | ${way.name} | ${expiry.name} | ${path.replace(ID.tripPlan, '<trip>')} | ${opened.ms} ms`)
        expect.soft(opened.ms, `${path} took too long`).toBeLessThan(6_000)
        if (path.endsWith('/plan')) {
          await opened.page.getByText('Snow Lodge').first().click()
          await expect(opened.page.getByRole('dialog').getByText(REF)).toBeVisible()
          await expect(opened.page.getByRole('dialog').getByText(ADDRESS).first()).toBeVisible()
        }
        await opened.page.close()
      }
    })
  }
}

// A receipt that still waits for the person is still said to on the copy: the replies to it are kept, the claim link is not (review 162).
for (const way of WAYS.slice(1)) {
  test(`with ${way.name}, a receipt that waits for me is still my to-do`, async ({ context, page, servers }) => {
    const receipt = servers.mock.db.expenses.find((e) => e.id === ID.expReceipt)!
    Object.assign(receipt, { claims_sent_at: '2027-01-24T00:00:00Z', claim_deadline: '2027-01-28T00:00:00Z' })
    await openedOnce(context, page, servers)
    await expect(page.getByText(/What did you have on Izakaya receipt/).first()).toBeVisible()
    await page.close()
    await pinDate(context, AT_1400)
    await way.cut(context, servers)
    const opened = await coldStart(context, `/${ID.tripPlan}`, async (p) => expect(p.getByText(way.banner).first()).toBeVisible({ timeout: 15_000 }))
    // long enough for the refetch of the replies to have failed
    await opened.page.waitForTimeout(4_000)
    await expect(opened.page.getByText(/What did you have on Izakaya receipt/).first()).toBeVisible()
    await expect(opened.page.getByText('Nothing needs you right now.')).toHaveCount(0)
  })
}

test('opened at 14:00 and again at 18:00, the copy still says 09:12', async ({ context, page, servers }) => {
  await openedOnce(context, page, servers)
  await page.close()
  await servers.set('stopped')
  for (const now of [AT_1400, AT_1800]) {
    await pinDate(context, now)
    const opened = await coldStart(context, `/${ID.tripPlan}`, async (p) => expect(p.getByText(/copy from 09:12/)).toBeVisible({ timeout: 15_000 }))
    await opened.page.waitForTimeout(3_000)
    await opened.page.close()
  }
})

test('after a new deploy an online start is the new build', async ({ context, page, servers }) => {
  await openedOnce(context, page, servers)
  await page.close()
  servers.build = 'second'
  const next = await context.newPage()
  const asked: string[] = []
  next.on('request', (r) => asked.push(r.url()))
  await next.goto(`/${ID.tripPlan}`)
  await expect(next.getByText('Onsen').first()).toBeVisible()
  const entry = () => next.evaluate(() => document.querySelector<HTMLScriptElement>('script[type="module"]')!.src)
  const served = await (await fetch(`${APP_URL}/offline-files.json`)).json()
  expect(await entry()).toContain(served.entry)
  expect(served.build).toBe('second')
  // It is kept in turn, and the one before it stays.
  await expect.poll(async () => (await stored(next)).complete.sort(), { timeout: 30_000 }).toEqual(['trips-app-first', 'trips-app-second'])
})

test('the off switch empties the kept app and stops answering', async ({ context, page, servers }) => {
  await openedOnce(context, page, servers)
  servers.override['/offline-files.json'] = '{"off": true}'
  await page.reload()
  await expect.poll(async () => (await stored(page)).complete, { timeout: 15_000 }).toEqual([])
})

test('with the kept app or the saved copy emptied by hand, it says so or the browser does; with signal all is normal again', async ({ context, page, servers }) => {
  await openedOnce(context, page, servers)

  // The saved copy gone: the app opens and says so.
  await page.evaluate(() => new Promise((done) => { const r = indexedDB.deleteDatabase('trips-saved'); r.onsuccess = r.onerror = r.onblocked = () => done(null) }))
  await page.close()
  await servers.set('stopped')
  const noCopy = await coldStart(context, `/${ID.tripPlan}`, async (p) => expect(p.getByText("This trip isn't saved on this phone yet.")).toBeVisible({ timeout: 25_000 }))
  // The entry file gone from the cache: it counts as no cache, and the browser says there is no connection.
  await noCopy.page.evaluate(async () => {
    for (const name of await caches.keys()) {
      const cache = await caches.open(name)
      for (const request of await cache.keys()) if (/\/assets\/index-[\w-]+\.js$/.test(request.url)) await cache.delete(request)
    }
  })
  await noCopy.page.close()
  const broken = await context.newPage()
  await broken.goto(`/${ID.tripPlan}`).then(
    () => expect(broken.locator('#bundle-heal-msg, #boot-shell')).not.toBeVisible(),
    () => {} // the browser's own "cannot open the page"
  )
  await broken.close()

  await servers.set('up')
  const back = await context.newPage()
  await back.goto(`/${ID.tripPlan}`)
  await expect(back.getByText('Onsen').first()).toBeVisible()
})

async function signOut(page: Page) {
  await page.goto('/')
  await page.getByRole('button', { name: 'Profile' }).click()
  await page.getByRole('button', { name: 'Sign out' }).click()
  // Sign-out ends by loading the sign-in page afresh (lib/signOut). The address reads /login before that, so wait for the new document,
  // not for the address: anything read earlier can be cut off by the load.
  const leftThePage = page.waitForEvent('load', { timeout: 20_000 })
  await page.getByRole('dialog', { name: 'Sign out?' }).getByRole('button', { name: 'Sign out' }).click()
  await leftThePage
  await expect(page).toHaveURL(/\/login/, { timeout: 20_000 })
}

test('after signing out with signal there is no database, and the app’s own files stay so that it still opens with no signal', async ({ context, page, servers }) => {
  await openedOnce(context, page, servers)
  await signOut(page)
  await expect(page.getByRole('button', { name: /sign in/i }).first()).toBeVisible()
  const left = await page.evaluate(async (personal) => {
    const holding: string[] = []
    for (const name of await caches.keys()) {
      const cache = await caches.open(name)
      for (const request of await cache.keys()) {
        const text = await (await cache.match(request, { ignoreVary: true }))!.text()
        if (personal.some((p) => text.includes(p))) holding.push(request.url)
      }
    }
    return { holding, dbs: (await indexedDB.databases?.())?.map((d) => d.name) ?? [], signedIn: localStorage.getItem('sb-localhost-auth-token') }
  }, [REF, ADDRESS, ID.tripPlan, servers.mock.user().email as string])
  expect(left.holding, 'nothing of the person or the trip in what is kept').toEqual([])
  expect(left.dbs).not.toContain('trips-saved')
  expect(left.signedIn).toBeNull()
  expect((await stored(page)).complete).toContain('trips-app-first')

  await servers.set('stopped')
  await page.close()
  const again = await context.newPage()
  await again.goto(`/${ID.tripPlan}`)
  await expect(again).toHaveURL(/\/login/, { timeout: 20_000 })
  await expect(again.getByRole('button', { name: /sign in/i }).first()).toBeVisible()
  await expect(again.getByText('Snow Lodge')).toHaveCount(0)
})

test('signing out with no server, then a restart: the sign-in page, and nothing of the trip', async ({ context, page, servers }) => {
  await openedOnce(context, page, servers)
  await page.goto('/')
  await expect(page.getByText('Alpine Planning').first()).toBeVisible()
  await servers.set('stopped')
  await signOut(page)
  await expect(page.getByText("You're signed out on this phone.")).toBeVisible()
  await page.close()
  const again = await context.newPage()
  await again.goto(`/${ID.tripPlan}`)
  await expect(again).toHaveURL(/\/login/, { timeout: 20_000 })
  await expect(again.getByText('Snow Lodge')).toHaveCount(0)
  expect((await stored(again)).trips).toEqual([])
})
