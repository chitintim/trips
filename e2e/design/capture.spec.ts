/* eslint-disable @typescript-eslint/no-explicit-any -- loosely typed test data */
/**
 * Screenshots (and, for the light phone profile and the 320 wide one, measurements) of every screen in screens.ts. The backend is the mock:
 * the shared fixture fails a test if anything tries to reach a host that is not mocked.
 */
import fs from 'node:fs'
import path from 'node:path'
import type { Page } from '@playwright/test'
import { test } from '../support/test'
import { sessionFor, type MockBackend } from '../support/mock'
import { STORAGE_KEY } from '../support/env'
import { D, NOW, NOW_DURING, P, at, dashboardFor, makeDesignDb } from '../support/fixtures/design/db'
import { SCREENS, VIEWER_ID, type Screen } from './screens'
import { measure, measureEnds } from './measure'
import { MEASUREMENTS, SHOTS } from './out'

const NO_MOTION = `*, *::before, *::after { animation: none !important; transition: none !important; caret-color: transparent !important; scroll-behavior: auto !important; }`

async function prepare(page: Page, mock: MockBackend, screen: Screen) {
  mock.db = makeDesignDb(screen.db === 'during' ? { stage: 'during' } : {})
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

  await page.clock.setFixedTime(new Date(now))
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
}

async function settled(page: Page) {
  let last = ''
  let same = 0
  for (let i = 0; i < 40 && same < 4; i++) {
    const now = await page.evaluate(() => `${document.querySelectorAll('*').length}:${document.body.innerText.length}:${document.querySelectorAll('.animate-pulse, .animate-shimmer, .skeleton').length}`)
    same = now === last ? same + 1 : 0
    last = now
    await page.waitForTimeout(300)
  }
}

/** How much taller the viewport must be for an open sheet to show all of its contents. */
const sheetOverflow = (page: Page) =>
  page.evaluate(() => {
    const d = [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].pop()
    if (!d) return null
    return Math.max(0, ...[d, ...d.querySelectorAll<HTMLElement>('*')].filter((el) => /(auto|scroll)/.test(getComputedStyle(el).overflowY)).map((el) => el.scrollHeight - el.clientHeight))
  })

const pngSize = (file: string) => {
  const b = fs.readFileSync(file)
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20), bytes: b.length }
}

for (const screen of SCREENS) {
  const id = `${String(screen.nn).padStart(2, '0')}-${screen.screen}-${screen.state}`
  test(`${id} ${screen.viewer}`, async ({ page, mock }, info) => {
    const project = info.project.name
    test.skip(project === 'desktop-light' && !screen.desktop, 'desktop shots only for the main screens')
    const [profile, scheme] = project.split('-')
    // The 320 wide project only measures: no pictures, numbers in measurements/320/.
    const narrow = project === 'iphone-320'
    const steps = [screen.viewer === 'anonymous' ? 'signed out' : `signed in as ${screen.viewer}`]
    const ctx = { page, mock, steps }
    await prepare(page, mock, screen)
    await screen.before?.(ctx)
    steps.push(`open ${screen.url}`)
    await page.goto(screen.url, { waitUntil: screen.busy ? 'commit' : 'load' })
    if (!screen.busy) {
      await page.waitForLoadState('networkidle')
      await page.locator('#root > *').first().waitFor()
    }
    await screen.act?.(ctx)
    if (!screen.busy) await page.waitForLoadState('networkidle')
    await page.evaluate(() => document.fonts.ready.then(() => undefined))
    await page.waitForTimeout(500)
    // Some cards arrive after the network first goes quiet: wait until the page has stopped changing.
    if (!screen.busy) await settled(page)

    const base = `${id}--${screen.viewer}--${profile}-${scheme}`
    const entries: any[] = []
    const viewport = page.viewportSize()!
    const shoot = async (kind: 'viewport' | 'full') => {
      const file = `${base}${kind === 'full' ? '--full' : ''}.png`
      const target = path.join(SHOTS, file)
      const overflow = kind === 'full' ? await sheetOverflow(page) : null
      let cutOff = 0
      if (overflow === null) await page.screenshot({ path: target, fullPage: kind === 'full', animations: 'disabled' })
      else {
        // A sheet scrolls inside itself: a taller window shows all of it.
        // The sheet's height is a share of the window's, so it can take more than one go.
        let height = viewport.height
        for (let left = overflow, i = 0; left > 0 && i < 4; i++, left = (await sheetOverflow(page)) ?? 0) {
          height = Math.min(height + Math.ceil(left * 1.15), 10_000)
          await page.setViewportSize({ width: viewport.width, height })
          await page.waitForTimeout(250)
        }
        cutOff = (await sheetOverflow(page)) ?? 0
        await page.screenshot({ path: target, animations: 'disabled' })
        if (overflow > 0) await page.setViewportSize(viewport)
      }
      entries.push({ file, kind, screen: screen.screen, state: screen.state, viewer: screen.viewer, profile, colourScheme: scheme, pixels: pngSize(target), route: screen.url, steps, ...(cutOff > 8 ? { sheetCutOffPx: cutOff } : {}) })
    }
    if (!narrow) await shoot('viewport')
    // Measured before the full-page shot, which may resize the window.
    if (project === 'iphone-light' || narrow) {
      const data = await page.evaluate(measure)
      const behindBars = await page.evaluate(measureEnds)
      const file = path.join(MEASUREMENTS, narrow ? '320' : '', `${id}--${screen.viewer}.json`)
      fs.writeFileSync(file, JSON.stringify({ screen: screen.screen, state: screen.state, viewer: screen.viewer, route: screen.url, steps, ...data, behindBars }, null, 2))
    }
    if (!narrow) {
      await shoot('full')
      fs.writeFileSync(path.join(SHOTS, '.index', `${base}.json`), JSON.stringify(entries))
    }
    if (mock.unhandled.length) info.annotations.push({ type: 'unmocked', description: mock.unhandled.join('; ') })
    if (mock.unhandled.length) console.log(`UNMOCKED ${id}: ${[...new Set(mock.unhandled)].join('; ')}`)
  })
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
      expense: { id: D.expPendingClaim, trip_id: D.japow, trip_name: 'Japow 2027', title: 'Lunch at the summit hut', currency: 'JPY', payer_first_name: 'Marcus' },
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
