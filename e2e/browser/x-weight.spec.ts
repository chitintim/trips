/** What opening a trip fetches, what comes later and how it looks while it comes; and two things that must stay true of the plan. */
import fs from 'node:fs'
import zlib from 'node:zlib'
import type { Page } from '@playwright/test'
import { test, expect, signIn, duringTrip, ID } from '../support/test'
import { tab, openTripMenuItem, openAdd } from '../support/app'

const T = `/${ID.tripPlan}`

/**
 * The gzipped JavaScript asked for before the trip is drawn: 466 kB when this was written (654 before). A new screen or sheet belongs in
 * src/pages/TripDetailLater.tsx; raise this only for something every visit needs.
 */
const FIRST_LOAD_KB = 466

/** The chunks that only a tab or a sheet needs. */
const LATER = /\/assets\/(PlanTab|MoneySpace|PeopleTab|OrganizerConsole|ActionsSheet|SearchSheet|TravelDetailsSheet|AnswerFlow|QuestionManageSheet|ProfileModal|MarkPaidSheet|AssistantTripSettings)-[\w-]+\.js$/

function scripts(page: Page) {
  const seen = new Set<string>()
  page.on('request', (r) => {
    const { hostname, pathname } = new URL(r.url())
    if (hostname === 'localhost' && pathname.endsWith('.js')) seen.add(pathname)
  })
  return seen
}

const drawn = (page: Page) => expect(page.getByRole('heading', { name: 'Alpine Planning' })).toBeVisible()

test.describe('what is fetched', () => {
  // The service worker's own fetches would be counted otherwise.
  test.use({ serviceWorkers: 'block' })

  test('opening a trip fetches no more than it did, and nothing for tabs and sheets nobody has opened', async ({ page, mock }) => {
    await signIn(page, mock)
    const seen = scripts(page)
    await page.goto(T)
    await drawn(page)
    const first = [...seen]
    const kb = first.reduce((n, p) => n + zlib.gzipSync(fs.readFileSync(`dist${p}`), { level: 9 }).length, 0) / 1000
    expect(kb, `first load of a trip, kB gzip: ${first.join(' ')}`).toBeLessThanOrEqual(FIRST_LOAD_KB * 1.05)
    expect(first.filter((p) => LATER.test(p))).toEqual([])
    // Once the page is idle they all come, without a tap.
    await expect.poll(() => [...seen].filter((p) => LATER.test(p)).length, { timeout: 15_000 }).toBe(12)
  })

  test('with data saving on, nothing is fetched ahead of a tap', async ({ page, mock }) => {
    await page.addInitScript(() => Object.defineProperty(navigator, 'connection', { configurable: true, get: () => ({ saveData: true }) }))
    await signIn(page, mock)
    const seen = scripts(page)
    await page.goto(T)
    await drawn(page)
    await page.waitForTimeout(5000)
    expect([...seen].filter((p) => LATER.test(p))).toEqual([])
    await tab(page, 'People').click()
    await expect(page.getByRole('heading', { name: /^Going/ }).first()).toBeVisible()
  })

  /** Holds a chunk back until released. */
  async function hold(page: Page, chunk: string) {
    let release = () => {}
    const gate = new Promise<void>((r) => (release = r))
    await page.route(`**/assets/${chunk}-*.js`, async (route) => {
      await gate
      await route.fallback()
    })
    return () => release()
  }

  test('a tab tapped before its code is here shows rows at once, then the tab', async ({ page, mock }) => {
    await signIn(page, mock)
    const release = await hold(page, 'PeopleTab')
    await page.goto(T)
    await drawn(page)
    await tab(page, 'People').click()
    await expect(page.locator('main').getByRole('status', { name: 'Loading' }).first()).toBeVisible({ timeout: 1000 })
    release()
    await expect(page.getByRole('heading', { name: /^Going/ }).first()).toBeVisible()
  })

  test('a sheet tapped before its code is here opens at once under its own name, and Back closes it', async ({ page, mock }) => {
    await signIn(page, mock)
    const release = await hold(page, 'SearchSheet')
    await page.goto(T)
    await drawn(page)
    await openTripMenuItem(page, /^Search this trip/)
    const sheet = page.getByRole('dialog', { name: 'Search this trip' })
    await expect(sheet).toBeVisible({ timeout: 1000 })
    release()
    await expect(sheet.getByRole('searchbox')).toBeVisible()
    await page.goBack()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await drawn(page)
  })

  test('a sheet whose code cannot be fetched: at most one refresh, then it says so in a sheet, which closes back to the trip', async ({ page, mock }) => {
    // Nothing fetched ahead: the failure is met by the tap itself.
    await page.addInitScript(() => Object.defineProperty(navigator, 'connection', { configurable: true, get: () => ({ saveData: true }) }))
    await signIn(page, mock)
    await page.route('**/assets/SearchSheet-*.js', (route) => route.abort('failed'))
    let loads = 0
    page.on('request', (r) => {
      if (r.isNavigationRequest() && r.frame() === page.mainFrame()) loads++
    })
    await page.goto(T)
    await drawn(page)
    await openTripMenuItem(page, /^Search this trip/)
    const sheet = page.getByRole('dialog', { name: 'Search this trip' })
    const card = sheet.getByRole('button', { name: /^(Reload|Try again)$/ })
    // The app may refresh the page once by itself (updates.spec.ts), which closes what was open.
    await page.waitForTimeout(3000)
    if (!(await card.isVisible())) {
      await drawn(page)
      await openTripMenuItem(page, /^Search this trip/)
    }
    await expect(card).toBeVisible()
    await sheet.getByRole('button', { name: 'Close' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await drawn(page)
    expect(loads, 'the first load and at most one refresh').toBeLessThanOrEqual(2)
  })

  /**
   * A fetch made ahead of need is nobody's request: when it fails the page says and does nothing. `typing` is a form that is open meanwhile.
   */
  for (const typing of [false, true]) {
    test(`a part that fails to arrive ahead of need ${typing ? 'leaves a half-typed form alone' : 'refreshes nothing and says nothing'}`, async ({ page, mock }) => {
      await signIn(page, mock)
      let failed = 0
      // the tabs and sheets, and whatever shared files only they need
      let drawnYet = false
      await page.route('**/assets/*.js', (route) => {
        if (LATER.test(new URL(route.request().url()).pathname) || (drawnYet && !typing)) {
          failed++
          return route.abort('failed')
        }
        return route.fallback()
      })
      let loads = 0
      page.on('request', (r) => {
        if (r.isNavigationRequest() && r.frame() === page.mainFrame()) loads++
      })
      await page.goto(T)
      await drawn(page)
      drawnYet = true
      await page.evaluate(() => ((window as unknown as { marker: number }).marker = 1))
      let field
      if (typing) {
        await openAdd(page, 'Expense')
        field = page.getByRole('dialog').getByRole('textbox').first()
        await field.fill('Lift passes for two')
      }
      await expect.poll(() => failed, { timeout: 20_000 }).toBeGreaterThan(5)
      await page.waitForTimeout(3000)
      expect(loads, 'no refresh').toBe(1)
      expect(await page.evaluate(() => (window as unknown as { marker?: number }).marker)).toBe(1)
      await expect(page.getByText(/did not load|Reload/)).toHaveCount(0)
      if (field) await expect(field).toHaveValue('Lift passes for two')
    })
  }

  test('the add form opens on the kind picked, the first time too', async ({ page, mock }) => {
    await signIn(page, mock)
    await page.goto(`${T}/plan`)
    await openAdd(page, 'Something that’s happening')
    await expect(page.getByRole('dialog').getByRole('textbox').first()).toBeVisible()
  })
})

test('every script of the build is in the list of files kept for no signal', async () => {
  const listed = new Set((JSON.parse(fs.readFileSync('dist/offline-files.json', 'utf8')) as { files: string[] }).files)
  const missing = fs.readdirSync('dist/assets').filter((f) => f.endsWith('.js') && !f.startsWith('heic-to') && !listed.has(`assets/${f}`))
  expect(missing).toEqual([])
})

const uid = (n: number) => `00000000-0000-4000-8000-0000000082${String(n).padStart(2, '0')}`

test('a booked answer that moves to another day is offered to the group, without its reference', async ({ page, mock }) => {
  await duringTrip(page, mock)
  mock.db.planning_sections[0].status = 'completed'
  mock.db.trip_timeline_events.push({ ...mock.db.trip_timeline_events[0], id: uid(1), title: 'Coach QX-55120', event_date: '2027-01-26', start_time: '09:00:00', end_time: null, participant_ids: null, metadata: null, source_option_id: ID.optA })
  mock.db.bookings.push({ id: uid(2), trip_id: ID.tripPlan, title: 'Coach', status: 'booked', confirmation_ref: 'QX-55120', option_id: ID.optA, timeline_event_id: uid(1), booking_date: '2027-01-26', end_date: null, currency: 'GBP', amount: null, booked_by: ID.olive, created_at: '2027-01-01T00:00:00Z', updated_at: '2027-01-01T00:00:00Z' })
  await signIn(page, mock)
  await page.goto(`${T}/plan?open=item:${uid(1)}`)
  await page.getByRole('dialog', { name: /Coach/ }).getByRole('button', { name: 'Edit', exact: true }).click()
  const editor = page.getByRole('dialog', { name: 'Edit event' })
  await editor.getByLabel('Date', { exact: true }).fill('2027-01-27')
  await editor.getByRole('button', { name: 'Save event' }).click()
  await page.getByRole('button', { name: 'Tell the group' }).click()
  const message = page.getByRole('textbox', { name: 'Message' })
  await expect(message).toHaveValue(/^Change to Alpine Planning: Coach is now Wed 27 Jan/)
  await expect(message).not.toHaveValue(/QX-55120/)
})

test('at 320px the plan’s neighbouring buttons stand 8px apart', async ({ page, mock }) => {
  await page.setViewportSize({ width: 320, height: 844 })
  await duringTrip(page, mock)
  mock.db.places.push({ ...mock.db.places[0], id: uid(3), name: 'Villa Shirakaba', address: '12 Snow Street, Echoland, Hakuba' })
  mock.db.bookings.push({ id: uid(4), trip_id: ID.tripPlan, title: 'Villa Shirakaba, 7 nights', status: 'booked', confirmation_ref: null, place_id: uid(3), option_id: null, timeline_event_id: null, booking_date: '2027-01-26', end_date: '2027-01-31', currency: 'GBP', amount: null, booked_by: ID.olive, created_at: '2027-01-01T00:00:00Z', updated_at: '2027-01-01T00:00:00Z' })
  mock.db.trip_timeline_events.push({ ...mock.db.trip_timeline_events[0], id: uid(5), title: 'Dinner', event_date: '2027-01-26', start_time: '19:00:00', place_id: uid(3), location: 'Villa Shirakaba', participant_ids: null, metadata: null })
  await signIn(page, mock)
  await page.goto(`${T}/plan`)
  const gap = async (a: ReturnType<Page['locator']>, b: ReturnType<Page['locator']>) => {
    const [x, y] = [(await a.boundingBox())!, (await b.boundingBox())!]
    return Math.hypot(Math.max(0, x.x - (y.x + y.width), y.x - (x.x + x.width)), Math.max(0, x.y - (y.y + y.height), y.y - (x.y + x.height)))
  }
  const make = page.getByRole('button', { name: /^Make it an event: Villa/ }).first()
  const row = page.getByRole('button', { name: /Villa Shirakaba, 7 nights.*Check-in/ }).first()
  await expect.poll(() => gap(row, make)).toBeGreaterThanOrEqual(8)
  await page.goto(`${T}/plan?open=item:${uid(5)}`)
  const item = page.getByRole('dialog', { name: 'Dinner' })
  // Polled: the sheet is still sliding up when it first shows.
  await expect.poll(() => gap(item.getByRole('button', { name: 'Copy address' }), item.getByRole('link', { name: 'Open in Maps' }))).toBeGreaterThanOrEqual(8)
})
