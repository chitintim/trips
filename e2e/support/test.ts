/* eslint-disable @typescript-eslint/no-explicit-any, react-hooks/rules-of-hooks -- `use` is Playwright's fixture callback, not a React hook */
/**
 * The test object of the browser pass. Every test gets a mock backend, and fails if any request tried to leave
 * localhost for a host that is not mocked. CSP violations, page errors and console errors are collected.
 */
import { test as base, expect, type Page } from '@playwright/test'
import { MockBackend, sessionFor } from './mock'
import { ID, NOW_DURING, makeDb } from './fixtures'
import { pinDate, shiftDate } from './clock'
import { cutOffByLeaving } from './cutOff'
import { STORAGE_KEY, SUPABASE_URL } from './env'

export { expect }
export { ID, CLAIM_CODE, RECEIPT_PATH, NOW_DURING, day } from './fixtures'

export interface Violation {
  directive: string
  blocked: string
  page: string
  source?: string
}

export interface Problems {
  csp: Violation[]
  pageErrors: string[]
  consoleErrors: string[]
}

export const test = base.extend<{ mock: MockBackend; problems: Problems }>({
  // `clock.setFixedTime` pins the date only (see clock.ts). After `clock.install` it is Playwright's own again.
  context: async ({ context }, use) => {
    const clock = context.clock
    const own = { install: clock.install.bind(clock), setFixedTime: clock.setFixedTime.bind(clock) }
    let installed = false
    clock.install = (options) => {
      installed = true
      return own.install(options)
    }
    clock.setFixedTime = (at) => (installed ? own.setFixedTime(at) : pinDate(context, at))
    // tools/clock-shift/run.mjs: this process's clock is moved, so the page's moves with it. A test that pins or installs a clock still has its own.
    if (process.env.CLOCK_SHIFT_MS) await shiftDate(context, Number(process.env.CLOCK_SHIFT_MS))
    await use(context)
  },
  mock: [
    async ({ context }, use) => {
      const mock = new MockBackend()
      await mock.install(context)
      // A WebSocket is not seen by request routing: any that is not for the unresolvable mock host is a leak too.
      context.on('page', (page) => watchSockets(page, mock))
      context.pages().forEach((page) => watchSockets(page, mock))
      await use(mock)
      expect(mock.leaks, 'requests that tried to leave localhost').toEqual([])
    },
    { auto: true },
  ],
  problems: async ({ context }, use) => {
    const problems: Problems = { csp: [], pageErrors: [], consoleErrors: [] }
    await context.exposeBinding('__reportCsp', (_source, v: Violation) => {
      problems.csp.push(v)
    })
    await context.addInitScript(() => {
      document.addEventListener('securitypolicyviolation', (e) => {
        ;(window as any).__reportCsp({ directive: e.effectiveDirective, blocked: e.blockedURI, page: location.pathname, source: `${e.sourceFile.replace(location.origin, '')}:${e.lineNumber}:${e.columnNumber}` })
      })
    })
    const watch = (page: Page) => {
      const cutOff = cutOffByLeaving(page)
      page.on('pageerror', (err) => {
        const text = `${err.name}: ${err.message}`
        if (!cutOff(text)) problems.pageErrors.push(text)
      })
      page.on('console', (msg) => {
        if (msg.type() !== 'error') return
        const text = msg.text()
        // The realtime socket is meant to fail: the mock host does not resolve.
        if (/websocket/i.test(text) && text.includes('trips-mock')) return
        // WebKit does not know this viewport key (it is there for Chrome on Android) and says so as an error.
        if (text.includes('Viewport argument key "interactive-widget"')) return
        problems.consoleErrors.push(text)
      })
    }
    context.on('page', watch)
    context.pages().forEach(watch)
    await use(problems)
  },
})

function watchSockets(page: Page, mock: MockBackend) {
  page.on('websocket', (ws) => {
    const host = new URL(ws.url()).hostname
    if (host !== 'localhost' && host !== new URL(SUPABASE_URL).hostname) mock.leaks.push(ws.url())
  })
}

export type Who = 'organiser' | 'participant' | 'nora'
const WHO: Record<Who, string> = { organiser: ID.olive, participant: ID.pat, nora: ID.nora }

/** Puts a fake session in storage (once per tab, so a later sign-out stays signed out). Call before the first `goto`. */
export async function signIn(page: Page, mock: MockBackend, who: Who = 'organiser') {
  mock.currentUserId = WHO[who]
  const session = sessionFor(mock.user())
  // A pinned clock ahead of the real one must not find the session already expired.
  if (mock.clock) session.expires_at = Math.floor(Date.parse(mock.clock) / 1000) + 86_400
  await page.addInitScript(
    ({ key, value }) => {
      if (window.sessionStorage.getItem('e2e-seeded')) return
      window.sessionStorage.setItem('e2e-seeded', '1')
      window.localStorage.setItem(key, value)
      // One-time prompts that would sit over the screen under test.
      window.sessionStorage.setItem('trips-redirect-prompted', '1')
    },
    { key: STORAGE_KEY, value: JSON.stringify(session) }
  )
  return session
}

/** The trip under way: day 2 of 8, noon in Tokyo. Call before `signIn` and before the first `goto`. */
export async function duringTrip(page: Page, mock: MockBackend) {
  mock.db = makeDb({ stage: 'during' })
  mock.clock = NOW_DURING
  await pinDate(page.context(), NOW_DURING)
}
