/**
 * Every way a sign-in can end leaves nothing of the person on the phone (review 127, S1; fix round item 1).
 * Built app, real service worker, real IndexedDB and Cache Storage.
 */
import { expect, test as base, type BrowserContext, type Page } from '@playwright/test'
import { ID, makeDb, NOW_DURING } from '../support/fixtures'
import { pinDate } from '../support/clock'
import { sessionFor } from '../support/mock'
import { Servers } from './servers'
import { signInOnDevice } from './signedIn'
import { STORAGE_KEY } from './env'

/* eslint-disable react-hooks/rules-of-hooks -- `use` is Playwright's fixture callback, not a React hook */
const test = base.extend<{ servers: Servers }>({
  // eslint-disable-next-line no-empty-pattern
  servers: async ({}, use) => {
    const servers = new Servers()
    // A page that leaves while it is still sending (a sign-out, somebody else's sign-in) is not a fault of the app: WebKit cuts the request
    // and the little server's read of it then throws "aborted".
    const api = servers as unknown as { serveApi: (req: unknown, res: unknown) => Promise<void> }
    const serve = api.serveApi.bind(servers)
    api.serveApi = (req, res) => serve(req, res).catch((error: Error) => { if (error.message !== 'aborted') throw error })
    const db = (servers.mock.db = makeDb({ stage: 'during' }))
    const event = db.trip_timeline_events[0]
    db.bookings.push({ id: ID.booking, trip_id: ID.tripPlan, title: 'Snow Lodge', vendor: 'Snow Lodge', confirmation_ref: 'ZZ-STAY-42', timeline_event_id: event.id, option_id: null,
      place_id: null, expense_id: null, amount: null, currency: null, booked_by: ID.olive, booking_date: null, cancellation_deadline: null, refundable: false, notes: null,
      document_url: `${ID.olive}/bookings/t.pdf`, status: 'confirmed', created_at: event.created_at, updated_at: event.updated_at })
    servers.mock.clock = NOW_DURING
    servers.mock.currentUserId = ID.pat
    servers.mock.override({ match: (t) => t === 'rpc/get_trip_essentials', body: [{ id: 'e1', kind: 'door', label: 'Door', value: 'DOORCODE-4471' }] })
    await servers.start()
    await use(servers)
    await servers.stop()
  },
})

const NOW = '2027-01-25T00:12:00.000Z'
const LIVE = '2027-01-26T00:00:00Z'
const STALE = '2027-01-24T00:00:00Z'
const sess = (s: Servers, at: string) => ({ ...sessionFor(s.mock.user()), expires_at: Math.floor(Date.parse(at) / 1000) })

/** What is left on the phone. */
const dump = (page: Page) =>
  page.evaluate(async () => {
    const names = (await indexedDB.databases?.())?.map((d) => d.name) ?? []
    const copies: Array<{ userId: string; tripId: string }> = names.length && !names.includes('trips-saved') ? [] : await new Promise((resolve) => {
      const open = indexedDB.open('trips-saved', 1)
      open.onupgradeneeded = () => open.result.createObjectStore('copies')
      open.onsuccess = () => {
        const all = open.result.transaction('copies').objectStore('copies').getAll()
        all.onsuccess = () => { open.result.close(); resolve(all.result) }
      }
    })
    const files: string[] = []
    for (const n of await caches.keys()) if (n.startsWith('trips-kept') || n.startsWith('trips-share')) for (const r of await (await caches.open(n)).keys()) files.push(new URL(r.url).pathname)
    return { copies: copies.length, files, local: Object.keys(localStorage).sort() }
  })

const personal = (keys: string[]) => keys.filter((k) => /^(draft:|trips[:.]|trips-chat|proposal-applied)/.test(k))

async function signOut(page: Page) {
  await page.getByRole('button', { name: 'Profile' }).click()
  await page.getByRole('button', { name: 'Sign out' }).click()
  await page.getByRole('dialog', { name: 'Sign out?' }).getByRole('button', { name: 'Sign out' }).click()
  await expect(page).toHaveURL(/\/login/, { timeout: 30_000 })
}

async function opened(context: BrowserContext, page: Page, servers: Servers) {
  await pinDate(context, NOW)
  await signInOnDevice(page, sess(servers, LIVE))
  await page.goto(`/${ID.tripPlan}`)
  await expect(page.getByText('Onsen').first()).toBeVisible()
  await expect.poll(async () => (await dump(page)).copies, { timeout: 40_000 }).toBe(2)
  await expect.poll(() => page.evaluate(async () => { for (const n of await caches.keys()) if (n.startsWith('trips-app-') && (await (await caches.open(n)).match('/index.html', { ignoreVary: true }))) return true; return false }), { timeout: 30_000 }).toBe(true)
  await page.evaluate(async ([file, me]) => {
    await (await caches.open('trips-kept-files-v1')).put(file, new Response('TICKET', { headers: { 'content-type': 'application/pdf' } }))
    const now = Date.now()
    localStorage.setItem(`draft:${me}:note`, JSON.stringify({ values: { text: 'half written' }, savedAt: now }))
    localStorage.setItem(`trips.kept-expense.${me}.t.c1`, JSON.stringify({ v: 1, savedAt: now, draft: { amount: '5', clientId: 'c1' } }))
    localStorage.setItem(`trips.seen.${me}.t`, '{"amounts":1}')
    localStorage.setItem('trips-chat-asking', '{}')
  }, [`/__kept-files/${ID.tripPlan}/${ID.olive}/bookings/t.pdf`, ID.pat])
}

const refuse = (servers: Servers) => {
  servers.mock.override({ match: (t) => t.startsWith('auth/v1/token'), status: 400, body: { error: 'invalid_grant', error_description: 'Invalid Refresh Token: Refresh Token Not Found', code: 'refresh_token_not_found', error_code: 'refresh_token_not_found' } })
  servers.mock.override({ match: (t) => t.startsWith('rest/') || t.startsWith('rpc/') || t.startsWith('auth/v1/user'), status: 401, body: { code: 'PGRST301', message: 'JWT expired' } })
}
const expire = (page: Page, servers: Servers) => page.evaluate(({ k, v }) => localStorage.setItem(k, v), { k: STORAGE_KEY, v: JSON.stringify(sess(servers, STALE)) })

/** Refused: copies and files gone; what they were writing stays, and nothing else of theirs. */
async function cleanedButDrafts(page: Page) {
  await expect.poll(async () => (await dump(page)).copies, { timeout: 30_000 }).toBe(0)
  await expect.poll(async () => (await dump(page)).files).toEqual([])
  expect(personal((await dump(page)).local)).toEqual([`draft:${ID.pat}:note`, `trips.kept-expense.${ID.pat}.t.c1`])
}

/** Somebody else signs in on this phone: nothing of the last person but their unsent expense, which only they can see. */
async function secondPerson(page: Page, servers: Servers) {
  servers.mock.overrides.splice(0)
  // Let what is being sent arrive: a page left mid-request makes the little server here fail the test ("aborted").
  await page.waitForLoadState('networkidle')
  servers.mock.currentUserId = ID.olive
  await page.goto('/login')
  await page.waitForLoadState('networkidle')
  await page.evaluate(({ k, v }) => localStorage.setItem(k, v), { k: STORAGE_KEY, v: JSON.stringify(sess(servers, LIVE)) })
  await page.goto('/')
  await expect.poll(async () => personal((await dump(page)).local).filter((k) => k.includes(ID.pat)), { timeout: 30_000 }).toEqual([`trips.kept-expense.${ID.pat}.t.c1`])
  expect((await dump(page)).files).toEqual([])
}

test('refused and the app opened again; then somebody else signs in', async ({ context, page, servers }) => {
  await opened(context, page, servers)
  await expire(page, servers)
  await page.waitForLoadState('networkidle')
  await page.close()
  refuse(servers)
  const again = await context.newPage()
  await again.goto(`/${ID.tripPlan}`)
  await expect(again).toHaveURL(/\/login/, { timeout: 30_000 })
  await cleanedButDrafts(again)
  await secondPerson(again, servers)
})

test('refused while the page is open (reload)', async ({ context, page, servers }) => {
  await opened(context, page, servers)
  refuse(servers)
  await expire(page, servers)
  await page.reload()
  await cleanedButDrafts(page)
})

test('the same person signs in again after a refusal and finds what they were writing', async ({ context, page, servers }) => {
  await opened(context, page, servers)
  refuse(servers)
  await expire(page, servers)
  await page.reload()
  await cleanedButDrafts(page)
  servers.mock.overrides.splice(0)
  await page.goto('/login')
  await page.evaluate(({ k, v }) => localStorage.setItem(k, v), { k: STORAGE_KEY, v: JSON.stringify(sess(servers, LIVE)) })
  await page.goto('/')
  await expect(page.getByText('Alpine Planning').first()).toBeVisible()
  expect((await dump(page)).local).toContain(`draft:${ID.pat}:note`)
})

test('a phone with no signal keeps the copy, and cleans up at its first contact with the server', async ({ context, page, servers }) => {
  await opened(context, page, servers)
  refuse(servers)
  await expire(page, servers)
  await servers.set('stopped')
  await page.reload()
  await expect(page.getByText('Onsen').first()).toBeVisible({ timeout: 30_000 })
  expect((await dump(page)).copies).toBe(2)
  await servers.set('up')
  await page.reload()
  await cleanedButDrafts(page)
})

test('another tab signs out', async ({ context, page, servers }) => {
  await opened(context, page, servers)
  const other = await context.newPage()
  await other.goto('/')
  await signOut(other)
  await expect(page).toHaveURL(/\/login/, { timeout: 30_000 })
  // The sign-in page is loaded afresh: a look taken while it loads is looked again.
  await other.waitForLoadState('load')
  await expect.poll(() => dump(other).catch(() => null), { timeout: 30_000 }).toMatchObject({ copies: 0, files: [] })
  await expect.poll(() => dump(other).then((d) => personal(d.local), () => null)).toEqual([])
})

test('sign out with no server', async ({ context, page, servers }) => {
  await opened(context, page, servers)
  await page.goto('/')
  await expect(page.getByText('Alpine Planning').first()).toBeVisible()
  await servers.set('stopped')
  await signOut(page)
  await expect(page.getByText("You're signed out on this phone.")).toBeVisible()
  await expect.poll(() => dump(page)).toMatchObject({ copies: 0, files: [] })
  expect(personal((await dump(page)).local)).toEqual([])
})

test('past 60 days, the copy and its files go', async ({ context, page, servers }) => {
  await opened(context, page, servers)
  await servers.set('stopped')
  await pinDate(context, '2027-04-25T00:12:00.000Z')
  await page.reload()
  await expect.poll(async () => dump(page), { timeout: 30_000 }).toMatchObject({ copies: 0, files: [] })
})

test('somebody else’s sign-in replaces it, with no sign-out and no refusal in between', async ({ context, page, servers }) => {
  await opened(context, page, servers)
  await secondPerson(page, servers)
})

test('the same person’s sign-in changing (as after a new password) removes nothing', async ({ context, page, servers }) => {
  await opened(context, page, servers)
  const before = await dump(page)
  await page.evaluate(({ k, v }) => localStorage.setItem(k, v), { k: STORAGE_KEY, v: JSON.stringify({ ...sess(servers, LIVE), refresh_token: 'another' }) })
  await page.reload()
  await expect(page.getByText('Onsen').first()).toBeVisible()
  const after = await dump(page)
  expect(after.files).toEqual(before.files)
  expect(after.copies).toBe(2)
  expect(after.local).toContain(`draft:${ID.pat}:note`)
})
