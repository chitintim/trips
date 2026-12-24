/** How a screen in screens.ts is set up and waited for: shared by the capture and by the one-filled-button sweep in e2e/browser. */
import type { Page } from '@playwright/test'
import { sessionFor, type MockBackend } from '../support/mock'
import { STORAGE_KEY } from '../support/env'
import { expect } from '../support/test'
import { D, NOW, NOW_DURING, P, at, dashboardFor, makeDesignDb } from '../support/fixtures/design/db'
import { VIEWER_ID, type Screen } from './screens'
import { TRIP_SET } from './out'

const NO_MOTION = `*, *::before, *::after { animation: none !important; transition: none !important; caret-color: transparent !important; scroll-behavior: auto !important; }
/* The map library fades tiles and popups in by Date.now(), which stands still here: left alone they stay invisible. */
.leaflet-tile, .leaflet-fade-anim .leaflet-popup { opacity: 1 !important; }`

export async function prepare(page: Page, mock: MockBackend, screen: Screen, tripSet: 'cool' | 'wide' | undefined = TRIP_SET) {
  mock.db = makeDesignDb(screen.db === 'during' ? { stage: 'during' } : {})
  // With all eight places taken the database would offer none: the pictures have no offer, and the offer screens free a place and set one
  // (states.ts, `offered`). The fixture itself keeps it, for the browser tests of the offer.
  const tom = mock.db.trip_participants.find((p) => p.trip_id === D.japow && p.user_id === P.tom)!
  tom.waitlist_offer_expires_at = null
  const now = screen.now ?? (screen.db === 'during' ? NOW_DURING : NOW)
  const me = screen.viewer === 'anonymous' ? null : VIEWER_ID[screen.viewer]
  mock.currentUserId = me ?? P.priya
  const answers: Record<string, unknown> = {
    'rpc/get_invitation_preview': [{ trip_name: 'Japow 2027', location: 'Hakuba, Nagano, Japan', start_date: '2027-01-24', end_date: '2027-01-31', accent_seed: D.japow, estimated_cost: 620, cost_currency: 'GBP', confirmed_count: 8, organizer_first_name: 'Olivia' }],
    'rpc/admin_health': health(),
    'rpc/admin_ai_usage_summary': usage(),
    'functions/receipt-claim': receiptPeek(),
    'functions/payment-confirm': { state: 'valid', payment: { payerName: 'Jun Tanaka', receiverName: 'Olivia Harrington', amount: 150, currency: 'GBP', formatted: '£150.00', tripName: 'Japow 2027', tripId: D.japow, note: 'Villa share, first half' } },
    'functions/email-unsubscribe': { ok: true, state: 'confirm', scope: 'trip', tripName: 'Japow 2027' },
    ...(me ? { 'rpc/my_dashboard': dashboardFor(mock.db, me) } : {}),
  }
  for (const [target, body] of Object.entries(answers)) mock.override({ match: (t) => t === target, body })

  // The date stands still; timers and performance.now are the browser's own. Playwright's clock (`setFixedTime`) also replaces every timer with
  // one it drives itself, and in WebKit under load that loop stalls: React Query hands each answer to React in a `setTimeout(…, 0)`, which was
  // then run seconds late (screen 106 drew its check 7 s after it arrived, with the answer already read).
  await page.addInitScript(freezeDate, Date.parse(now))
  if (me) {
    const session = sessionFor(mock.user(me))
    session.expires_at = Math.floor(Date.parse(now) / 1000) + 86_400
    await page.addInitScript(
      ({ key, value }) => {
        if (window.sessionStorage.getItem('e2e-seeded')) return
        window.sessionStorage.setItem('e2e-seeded', '1')
        window.localStorage.setItem(key, value)
        window.sessionStorage.setItem('trips-redirect-prompted', '1')
      },
      { key: STORAGE_KEY, value: JSON.stringify(session) }
    )
  }
  // addInitScript runs before <head> exists.
  await page.addInitScript((css) => {
    document.addEventListener('DOMContentLoaded', () => {
      const style = document.createElement('style')
      style.textContent = css
      // The page's CSP allows inline styles.
      document.head.appendChild(style)
    })
  }, NO_MOTION)
  if (tripSet) {
    // The page's own <html> says which set it wants, so say otherwise as the document is read, before anything is drawn.
    await page.addInitScript((set) => {
      const apply = () => {
        const html = document.documentElement
        if (html && html.getAttribute('data-trip-set') !== set) html.setAttribute('data-trip-set', set)
      }
      const observer = new MutationObserver(apply)
      observer.observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-trip-set'] })
      apply()
      document.addEventListener('DOMContentLoaded', () => {
        apply()
        observer.disconnect()
      })
    }, tripSet)
  }
}

/** Runs in the page: `new Date()` and `Date.now()` answer this one moment. Must be self-contained. */
function freezeDate(moment: number) {
  const Real = Date
  class Fixed extends Real {
    constructor(...args: unknown[]) {
      super(...((args.length ? args : [moment]) as ConstructorParameters<DateConstructor>))
    }
    static now() {
      return moment
    }
  }
  window.Date = Fixed as DateConstructor
}

/** How long nothing may arrive before the page counts as quiet, and how long to wait for that before giving up. */
const QUIET_MS = 800
const GIVE_UP_MS = 20_000

/**
 * Waits until a screen has finished loading: no loading row or block on the page (the shared Skeleton is a status named "Loading") and no visible
 * "Loading…", the mock backend has
 * answered everything asked of it and nothing new has arrived for 800ms, and the page has stopped changing. A screen that never gets there is an error:
 * better no picture than a picture of a loading state.
 */
export async function settled(page: Page, mock: MockBackend, screen: string, timeout = GIVE_UP_MS) {
  const started = Date.now()
  let last = ''
  let same = 0
  for (;;) {
    const now = await page.evaluate(() => {
      // The shared Skeleton, and the few places that only say "Loading…" (Settle up's own payment details, for one).
      const words = [...document.querySelectorAll('body *')].filter((el) => [...el.childNodes].some((n) => n.nodeType === 3 && /^\s*Loading(…|\.\.\.)\s*$/.test(n.textContent ?? '')) && el.getClientRects().length > 0 && !el.closest('.sr-only'))
      const loading = [...document.querySelectorAll('[role="status"][aria-label="Loading"]'), ...words].map((el) => {
        // Said by where it is: the sheet or section it sits in.
        const home = el.closest('[role="dialog"], section, main')
        return `loading ${home?.getAttribute('aria-label') ?? home?.querySelector('h1, h2, h3')?.textContent ?? home?.tagName.toLowerCase() ?? 'block'}`
      })
      return { loading, shape: `${document.querySelectorAll('*').length}:${document.body.innerText.length}` }
    })
    same = now.shape === last ? same + 1 : 0
    last = now.shape
    const waiting = [...now.loading, ...mock.pending().map((request) => `unanswered ${request}`)]
    if (!waiting.length && same >= 2 && Date.now() - mock.lastRequestAt >= QUIET_MS) return
    if (Date.now() - started > timeout) {
      throw new Error(`${screen}: still loading after ${timeout / 1000}s: ${waiting.join('; ') || (same < 2 ? 'the page keeps changing' : 'requests keep arriving')}`)
    }
    await page.waitForTimeout(150)
  }
}

function health() {
  const card = (key: string, title: string, status: string, summary: string, todo: string, details: Record<string, unknown> = {}) => ({ key, title, status, summary, todo, details })
  return {
    generated_at: at(0),
    checks: [
      card('reminders', 'Reminder emails', 'green', 'Ran this hour.', 'Nothing to do.'),
      card('daily_run', 'Daily jobs', 'green', 'All three scheduled jobs ran today.', 'Nothing to do.', { scheduler: [{ job: 'auto-chase', status: 'succeeded' }, { job: 'fx-rates', status: 'succeeded' }] }),
      card('emails', 'Email delivery', 'amber', '2 emails bounced in the last 7 days.', 'Check the address on the profile.'),
      card('ai_spend', 'AI spend', 'green', 'US$3.12 in the last 30 days.', 'Nothing to do.', { calls_30d: 214 }),
      card('client_errors', 'Errors in browsers', 'red', '14 errors today from 3 people.', 'Look at the list below.', { by_message: [{ message: 'TypeError: Cannot read properties of undefined (reading "full_name")', count: 9, versions: ['13fb64a'] }, { message: 'Failed to fetch dynamically imported module', count: 5, versions: ['3102693', '13fb64a'] }] }),
      card('fx_rates', 'Exchange rates', 'green', 'Updated today.', 'Nothing to do.'),
      card('storage', 'Receipt storage', 'green', '38 MB of 1 GB used.', 'Nothing to do.'),
      card('database', 'Database', 'green', 'Healthy.', 'Nothing to do.'),
    ],
  }
}

function usage() {
  const rows = [0, 1, 2, 3, 4].flatMap((d) =>
    (
      [
        ['trip-chat', 'claude-sonnet-5-5', 14, 0.21],
        ['parse-receipt', 'claude-sonnet-5-5', 5, 0.09],
        ['ingest', 'claude-haiku-5-5', 3, 0.004],
      ] as const
    ).map(([function_name, model, calls, cost]) => ({ day: at(-d).slice(0, 10), function_name, model, calls: calls - d, input_tokens: 18000 * (calls - d), output_tokens: 900 * (calls - d), cache_read_tokens: 42000, cache_write_tokens: 6000, cost_usd: cost }))
  )
  return { days: 30, usage: rows, actions: [{ kind: 'add_todo', proposed: 12, started: 9, done: 8, failed: 1, dismissed: 2, expired: 1, edited: 0 }, { kind: 'add_expense', proposed: 7, started: 6, done: 6, failed: 0, dismissed: 1, expired: 0, edited: 2 }] }
}

function receiptPeek() {
  return {
    state: 'ok',
    receipt: {
      expense: { id: D.expPendingClaim, trip_id: D.japow, trip_name: 'Japow 2027', trip_time_zone: 'Asia/Tokyo', title: 'Lunch at the summit hut', currency: 'JPY', payer_first_name: 'Marcus' },
      me: { first_name: 'Priya', is_payer: false },
      on_receipt: true,
      response: null,
      deadline: at(3),
      closed_at: null,
      frozen: false,
      editable: true,
      my_items: [{ line_item_id: 'l1', name_english: 'Katsu curry', total: 9000, my_amount: 1800, leftover_amount: 0, others: ['Alexander'], shared_by_all: false, can_toggle: true }],
      available_items: [
        { line_item_id: 'l2', name_english: 'Miso ramen', total: 6000, others: ['Jun'] },
        { line_item_id: 'l3', name_english: 'Gyoza plate', total: 2100, others: [] },
        { line_item_id: 'l4', name_english: 'Hot chocolate', total: 1600, others: [] },
      ],
      my_total: 1800,
      my_leftover_total: 0,
    },
  }
}

/** Opens a screen of the capture list and waits until it has stopped changing. Returns what it did, for the index. */
export async function openScreen(page: Page, mock: MockBackend, screen: Screen, tripSet?: 'cool' | 'wide'): Promise<string[]> {
  const steps = [screen.viewer === 'anonymous' ? 'signed out' : `signed in as ${screen.viewer}`]
  const ctx = { page, mock, steps }
  await prepare(page, mock, screen, tripSet)
  if (screen.viewport) await page.setViewportSize(screen.viewport)
  await screen.before?.(ctx)
  steps.push(`open ${screen.url}`)
  await page.goto(screen.url, { waitUntil: screen.busy ? 'commit' : 'load' })
  if (!screen.busy) {
    await page.waitForLoadState('networkidle')
    await page.locator('#root > *').first().waitFor()
  }
  await screen.act?.(ctx)
  if (!screen.busy) await page.waitForLoadState('networkidle')
  if (!screen.busy) await page.evaluate(() => document.fonts.ready.then(() => undefined))
  await page.waitForTimeout(500)
  // Some cards arrive after the network first goes quiet: wait for the loading rows to go and the mock to have answered.
  if (!screen.busy) await settled(page, mock, `${screen.nn} ${screen.screen} ${screen.state} (${screen.viewer})`)
  if (screen.textSize) {
    steps.push(`text at ${screen.textSize}%`)
    await page.addStyleTag({ content: `html{font-size:${screen.textSize}% !important}` })
    await page.waitForTimeout(400)
  }
  await wordsAreThere(page, screen)
  return steps
}

/** What can be read on the top layer: the last sheet if there is one, else the page, with what is typed into its boxes, and any toast. */
export function readable(page: Page): Promise<string> {
  return page.evaluate(() => {
    const top = ([...document.querySelectorAll<HTMLElement>('[role="dialog"]')].pop() ?? document.body) as HTMLElement
    const said = [...document.querySelectorAll<HTMLElement>('[data-sonner-toast], [role="status"], [role="alert"]')].filter((el) => !top.contains(el) && el.getClientRects().length > 0)
    const boxes = [...top.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>('input:not([type="hidden"]), textarea, select')].filter((el) => el.getClientRects().length > 0).map((el) => el.value)
    // A pop-up is put at the end of the page, outside the app and outside any sheet.
    const popped = [...document.body.children].filter((el): el is HTMLElement => el instanceof HTMLElement && el.id !== 'root' && el !== top && !el.contains(top) && !/^(SCRIPT|STYLE|NOSCRIPT)$/.test(el.tagName) && el.getClientRects().length > 0)
    return [top.innerText, ...said.map((el) => el.innerText), ...popped.map((el) => el.innerText), ...boxes].join('\n').replace(/[ \t\u00a0]+/g, ' ')
  })
}

const has = (text: string, word: string | RegExp) => (typeof word === 'string' ? text.replace(/\s+/g, ' ').includes(word.replace(/\s+/g, ' ')) : word.test(text))

/** The words of wanted.ts, before any picture: all of those that must be there, and none of those that must not. */
async function wordsAreThere(page: Page, screen: Screen) {
  const label = `${screen.nn} ${screen.screen} ${screen.state}`
  for (const word of screen.words ?? []) await expect.poll(async () => has(await readable(page), word) || (await readable(page)).slice(0, 1500), { message: `${label}: "${word}" must be readable`, timeout: 7000 }).toBe(true)
  if (screen.absent?.length) {
    const text = await readable(page)
    expect(screen.absent.filter((word) => has(text, word)).map(String), `${label}: must not be said`).toEqual([])
  }
}
