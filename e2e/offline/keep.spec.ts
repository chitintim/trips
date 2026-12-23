/* eslint-disable react-hooks/rules-of-hooks, no-empty-pattern -- `use` is Playwright's fixture callback, not a React hook */
/**
 * The app's own files are kept, every time: the page asks until the worker says that this build is complete. Accepted with
 * `--repeat-each=50` on both browsers; each run logs its stages.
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

/** Logs what the page sends the worker and what comes back, with the time since the page was asked for. */
async function watch(context: BrowserContext, page: Page, lose = 0) {
  const started = { at: Date.now() }
  const log: string[] = []
  page.on('console', (m) => { if (m.text().startsWith('KEEP ')) log.push(`${Date.now() - started.at}ms ${m.text().slice(5)}`) })
  await context.addInitScript((lost) => {
    let left = lost
    const real = ServiceWorker.prototype.postMessage
    ServiceWorker.prototype.postMessage = function (this: ServiceWorker, message: { type?: string }, transfer?: unknown) {
      if (message.type === 'KEEP_APP') {
        console.log(`KEEP sent (worker ${this.state})`)
        if (left-- > 0) return void console.log('KEEP lost on the way')
      }
      return (real as (...a: unknown[]) => void).call(this, message, transfer)
    } as typeof real
    const Channel = MessageChannel
    window.MessageChannel = class extends Channel {
      constructor() {
        super()
        this.port1.addEventListener('message', (e: MessageEvent<{ type?: string; complete?: boolean }>) => {
          if (e.data?.type === 'KEPT') console.log(`KEEP answered complete=${e.data.complete}`)
        })
      }
    }
  }, lose)
  return { log, started }
}

/** How many files of this build are kept, and whether its page is. */
const kept = (page: Page) =>
  page.evaluate(async () => {
    const cache = (await caches.has('trips-app-first')) ? await caches.open('trips-app-first') : null
    return { files: cache ? (await cache.keys()).length : 0, index: !!(await cache?.match('/index.html', { ignoreVary: true })) }
  })

async function open(context: BrowserContext, page: Page, servers: Servers) {
  await pinDate(context, '2027-01-25T00:12:00.000Z')
  await page.goto('/login')
  await page.evaluate(({ k, v }) => localStorage.setItem(k, v), { k: STORAGE_KEY, v: JSON.stringify({ ...sessionFor(servers.mock.user()), expires_at: Math.floor(Date.parse('2027-01-26T00:00:00Z') / 1000) }) })
  await page.goto(`/${ID.tripPlan}`)
  await expect(page.getByText('Onsen').first()).toBeVisible()
}

async function listed(page: Page): Promise<number> {
  return page.evaluate(async () => ((await (await fetch('/offline-files.json')).json()) as { files: string[] }).files.length)
}

/** Another look at the page, as when the phone is unlocked. */
const shownAgain = (page: Page) => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))

test('the app is kept, and the worker says so', async ({ context, page, servers }, info) => {
  const { log } = await watch(context, page)
  await open(context, page, servers)
  const ready = await page.evaluate(async () => (await navigator.serviceWorker.ready).active?.state)
  log.push(`ready, worker ${ready}`)
  await expect.poll(() => log.some((l) => l.endsWith('complete=true')), { timeout: 30_000 }).toBe(true)
  const now = await kept(page)
  log.push(`files ${now.files}, index.html ${now.index}`)
  console.log(`KEPT ${info.project.name} #${info.repeatEachIndex} | ${log.join(' | ')}`)
  expect(now).toEqual({ files: (await listed(page)) + 1, index: true })
})

test('a first message that never arrives is asked again', async ({ context, page, servers }) => {
  const { log } = await watch(context, page, 1)
  await open(context, page, servers)
  await expect.poll(() => log.some((l) => l.endsWith('complete=true')), { timeout: 40_000 }).toBe(true)
  expect(log.filter((l) => l.includes('sent'))).toHaveLength(2)
  expect((await kept(page)).index).toBe(true)
  // Told once that it is complete, the page does not ask again.
  await shownAgain(page)
  await page.waitForTimeout(1_000)
  expect(log.filter((l) => l.includes('sent'))).toHaveLength(2)
})

test('a keep that stops half way carries on from where it was', async ({ context, page, servers }) => {
  const { log } = await watch(context, page)
  const list = (await (await fetch(`${test.info().project.use.baseURL}/offline-files.json`)).json()) as { files: string[] }
  // Not a file the page itself loads: the last picture in the list.
  const missing = '/' + list.files.filter((f) => f.endsWith('.png')).at(-1)!
  await open(context, page, servers)
  servers.failOnce.add(missing)
  await expect.poll(() => log.some((l) => l.endsWith('complete=false')), { timeout: 30_000 }).toBe(true)
  expect((await kept(page)).index).toBe(false)
  const before = (await kept(page)).files
  expect(before).toBeGreaterThan(20)
  servers.served.length = 0
  await shownAgain(page)
  await expect.poll(() => log.some((l) => l.endsWith('complete=true')), { timeout: 30_000 }).toBe(true)
  // Only what was not there yet, the list and the page.
  expect(servers.served.filter((p) => p !== '/offline-files.json').length).toBeLessThanOrEqual(list.files.length - before + 1)

  // A file the phone has dropped since is put back at the next visit.
  await page.evaluate(async (path) => void (await (await caches.open('trips-app-first')).delete(path)), missing)
  await page.reload()
  await expect.poll(async () => (await kept(page)).files, { timeout: 30_000 }).toBe(list.files.length + 1)
})

test('with data saving on, nothing is asked for', async ({ context, page, servers }) => {
  await context.addInitScript(() => Object.defineProperty(Navigator.prototype, 'connection', { get: () => ({ saveData: true }), configurable: true }))
  const { log } = await watch(context, page)
  await open(context, page, servers)
  await page.waitForTimeout(7_000)
  await shownAgain(page)
  await page.waitForTimeout(1_000)
  expect(log).toEqual([])
  expect((await kept(page)).files).toBe(0)
})
