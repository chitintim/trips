/* eslint-disable react-hooks/rules-of-hooks, no-empty-pattern -- `use` is Playwright's fixture callback, not a React hook */
/**
 * Every way in to "Add expense" (Today, Money, the Add sheet), with the network off and again with a dead server, on the real kept app: the form
 * opens from the kept files, the expense is kept, nothing reaches the server, the three places say so, and with signal two taps add it once.
 */
import { expect, test as base, type BrowserContext, type Page } from '@playwright/test'
import { ID, makeDb, NOW_DURING } from '../support/fixtures'
import { pinDate } from '../support/clock'
import { sessionFor } from '../support/mock'
import { Servers } from './servers'
import { STORAGE_KEY } from './env'

const test = base.extend<{ servers: Servers }>({
  servers: async ({}, use) => {
    const servers = new Servers()
    servers.mock.db = makeDb({ stage: 'during' })
    servers.mock.clock = NOW_DURING
    servers.mock.currentUserId = ID.pat
    await servers.start()
    await use(servers)
    await servers.stop()
  },
})

const KEPT_LINE = '1 expense on this phone, not added yet'

const ready = (page: Page) =>
  page.evaluate(async () => {
    let app = false
    for (const name of (await caches.keys()).filter((n) => n.startsWith('trips-app-'))) app ||= !!(await (await caches.open(name)).match('/index.html', { ignoreVary: true }))
    const trips = await new Promise<number>((resolve) => {
      const open = indexedDB.open('trips-saved', 1)
      open.onupgradeneeded = () => open.result.createObjectStore('copies')
      open.onsuccess = () => {
        const all = open.result.transaction('copies').objectStore('copies').getAll()
        all.onsuccess = () => {
          open.result.close()
          resolve(all.result.length)
        }
      }
    })
    return app && trips >= 2
  })

/** Signed in, the trip opened once with signal, the app and the trip kept. */
async function openedOnce(context: BrowserContext, page: Page, servers: Servers) {
  await pinDate(context, '2027-01-25T03:00:00.000Z')
  await page.goto('/login')
  await page.evaluate(({ k, v }) => localStorage.setItem(k, v), { k: STORAGE_KEY, v: JSON.stringify({ ...sessionFor(servers.mock.user()), expires_at: Math.floor(Date.parse('2027-01-26T00:00:00Z') / 1000) }) })
  await page.goto(`/${ID.tripPlan}`)
  await expect(page.getByText('Onsen').first()).toBeVisible()
  await expect.poll(() => ready(page), { timeout: 40_000 }).toBe(true)
}

const addButton = (page: Page) => page.getByRole('button', { name: 'Add expense' }).filter({ visible: true }).first()
const space = (page: Page, name: 'Today' | 'Money') => page.getByRole('navigation').getByRole('button', { name: new RegExp(`^${name}`) }).filter({ visible: true }).first()

/**
 * The network under an open page. Chromium has the real switch. This WebKit's switch also cuts the kept files off from the page, which says nothing
 * about the app, so there the servers are stopped and navigator.onLine says false, as a phone in airplane mode would.
 */
async function network(on: boolean, context: BrowserContext, page: Page, servers: Servers, webkit: boolean) {
  if (!webkit) return context.setOffline(!on)
  if (on) await servers.set('up')
  else await servers.set('stopped')
  await page.evaluate((online) => {
    Object.defineProperty(Navigator.prototype, 'onLine', { get: () => online, configurable: true })
    window.dispatchEvent(new Event(online ? 'online' : 'offline'))
  }, on)
}

const WAYS = [
  { name: 'Today', path: '', open: (page: Page) => addButton(page).click() },
  { name: 'Money', path: '/money', open: (page: Page) => addButton(page).click() },
  {
    name: 'the Add sheet',
    path: '',
    open: async (page: Page) => {
      await page.getByRole('button', { name: 'Add', exact: true }).filter({ visible: true }).first().click()
      await page.getByRole('dialog', { name: 'Add' }).getByRole('button', { name: /^Expense/ }).click()
    },
  },
]

for (const way of WAYS) {
  for (const cut of ['network off', 'dead server'] as const) {
    test(`from ${way.name} with the ${cut}: the expense is kept, shown in three places, and added once`, async ({ context, page: first, servers, browserName }) => {
      const webkit = browserName === 'webkit'
      await openedOnce(context, first, servers)
      let page = first
      if (cut === 'dead server') {
        // A cold start: the app and the form both come from the phone.
        await first.close()
        await servers.set('stopped')
        page = await context.newPage()
        await page.goto(`/${ID.tripPlan}${way.path}`)
      } else {
        // The switch is put on under an open page: this WebKit cannot open one with it on.
        if (way.path) await space(page, 'Money').click()
        await network(false, context, page, servers, webkit)
      }
      const writes = () => servers.mock.writes.filter((w) => w.target === 'rpc/save_expense').length
      const before = servers.mock.writes.length

      await way.open(page)
      await page.getByRole('textbox', { name: 'Amount' }).fill('12')
      await page.getByRole('textbox', { name: 'What was it for?' }).fill('Lift pass')
      const keep = page.getByRole('button', { name: 'Keep on this phone' })
      // With a dead server the phone still says it is online: adding gets no answer, and then offers to keep it.
      if (cut === 'dead server') await page.getByRole('button', { name: /^Add .12/ }).click()
      await keep.click()
      await expect(page.getByRole('dialog')).toHaveCount(0)

      await space(page, 'Today').click()
      await expect(page.getByText(KEPT_LINE)).toBeVisible()
      await space(page, 'Money').click()
      await expect(page.getByText(KEPT_LINE)).toBeVisible()
      await page.getByRole('button', { name: 'Back to your trips' }).click()
      await expect(page).toHaveURL(/\/$/)
      await expect(page.getByText(KEPT_LINE).first()).toBeVisible()
      expect(servers.mock.writes.length, 'nothing reached the server').toBe(before)

      if (cut === 'dead server') {
        await servers.set('up')
        await page.goto(`/${ID.tripPlan}/money`)
      } else {
        await network(true, context, page, servers, webkit)
        await page.getByText('Alpine Planning').first().click()
        await space(page, 'Money').click()
      }
      await page.waitForTimeout(2_000)
      expect(writes(), 'nothing is sent by itself').toBe(0)
      // Two taps: the kept row, then Add.
      await page.getByText(KEPT_LINE).click()
      await page.getByRole('button', { name: /^Add .12/ }).dblclick()
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await expect(page.getByText(KEPT_LINE)).toHaveCount(0)
      expect(writes()).toBe(1)
    })
  }
}
