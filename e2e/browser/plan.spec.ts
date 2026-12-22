/** Plan, Days and Map: the control stays in reach, today comes first on the trip, a row opens its sheet, and the map works in the dark. */
import type { Page } from '@playwright/test'
import { test, expect, signIn, ID, day } from '../support/test'
import type { MockBackend } from '../support/mock'

const T = `/${ID.tripPlan}`
const LONG = 'Snowshoe walk to the frozen waterfall and lunch at the old mill'

const uid = (n: number) => `00000000-0000-4000-8000-0000000072${String(n).padStart(2, '0')}`

function addEvent(mock: MockBackend, n: number, title: string, date: string, extra: Record<string, unknown> = {}) {
  mock.db.trip_timeline_events.push({ ...mock.db.trip_timeline_events[0], id: uid(n), title, event_date: date, place_id: null, location: null, category: 'activity', ...extra })
}

/** Makes today day 2 of the trip, with something yesterday, today and in three days. */
function onTheTrip(mock: MockBackend) {
  Object.assign(mock.db.trips.find((t) => t.id === ID.tripPlan)!, { status: 'trip_ongoing', start_date: day(-1), end_date: day(6), confirmation_deadline: null })
  mock.db.trip_timeline_events.length = 1
  mock.db.trip_timeline_events[0].event_date = day(-1)
  addEvent(mock, 1, 'First lifts', day(0), { start_time: '08:30:00', end_time: '15:30:00' })
  addEvent(mock, 2, 'Sushi night', day(3), { start_time: '19:00:00' })
}

async function openDays(page: Page) {
  await page.goto(`${T}/plan`)
  await page.getByRole('tab', { name: /^Days/ }).click()
  await expect(page.locator('[data-plan-day-header]').first()).toBeVisible()
}

const height = async (page: Page, name: string | RegExp) => (await page.getByRole('button', { name }).first().boundingBox())!.height

test('the Plan control is still in view after scrolling 2,000px', async ({ page, mock }) => {
  for (let i = 0; i < 60; i++) addEvent(mock, i, `Outing ${i}`, day(60 + (i % 8)), { start_time: '10:00:00' })
  await signIn(page, mock)
  await openDays(page)
  await page.evaluate(() => window.scrollTo(0, 2000))
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThanOrEqual(1999)
  const tab = page.getByRole('tab', { name: 'Days' })
  await expect(tab).toBeInViewport({ ratio: 1 })
  const covered = await tab.evaluate((el) => {
    const r = el.getBoundingClientRect()
    return !el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
  })
  expect(covered).toBe(false)
})

test('on the trip, today is the first heading and past days are folded away', async ({ page, mock }) => {
  onTheTrip(mock)
  await signIn(page, mock)
  await openDays(page)
  await expect(page.locator('[data-plan-day-header] h2').first()).toContainText('Day 2, today')
  await expect(page.getByText('First lifts')).toBeVisible()
  await expect(page.getByText('Fly out')).toHaveCount(0)
  // The two empty days after today share one heading.
  await expect(page.getByRole('heading', { name: / to .*: nothing planned$/ }).first()).toBeVisible()
  const past = page.getByRole('button', { name: 'Past days' })
  await expect(past).toHaveAttribute('aria-expanded', 'false')
  await past.click()
  await expect(page.getByText('Fly out')).toBeVisible()
})

test('a row has at most one badge, "Booked"; a tap opens when, where, cost, who and notes', async ({ page, mock }) => {
  addEvent(mock, 1, LONG, day(60), { start_time: '08:30:00', end_time: '10:00:00' })
  mock.db.bookings.push({ id: ID.booking, trip_id: ID.tripPlan, title: 'Flights out', status: 'booked', vendor: 'Air Test', confirmation_ref: 'ABC123', amount: 120, currency: 'GBP', booking_date: day(60), end_date: null, notes: null, option_id: null, timeline_event_id: ID.event, expense_id: null, cancellation_deadline: null, created_at: new Date().toISOString() })
  await signIn(page, mock)
  await page.setViewportSize({ width: 320, height: 700 })
  await openDays(page)

  const row = page.getByRole('button', { name: /^09:00 Fly out/ })
  await expect(row).toContainText('Booked')
  await expect(page.getByText(/\bAuto\b/)).toHaveCount(0)
  await expect(page.getByRole('button', { name: new RegExp(`^08:30 ${LONG}`) })).toContainText('Clashes with Fly out')
  expect(await height(page, /^09:00 Fly out/)).toBeGreaterThanOrEqual(56)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0)

  // Nothing on Days is a filled button.
  const filled = await page.evaluate(() => {
    const probe = document.createElement('span')
    probe.style.background = 'var(--action)'
    document.body.append(probe)
    const action = getComputedStyle(probe).backgroundColor
    probe.remove()
    return [...document.querySelectorAll('main button')].filter((b) => getComputedStyle(b).backgroundColor === action).map((b) => b.textContent)
  })
  expect(filled).toEqual([])
  await expect(page.getByRole('button', { name: 'Organise with AI' })).toBeVisible()

  await row.click()
  const sheet = page.getByRole('dialog', { name: 'Fly out' })
  for (const fact of ['When', 'Where', 'Cost', 'Who is going']) await expect(sheet.getByRole('img', { name: fact })).toBeVisible()
  await expect(sheet.getByRole('link', { name: 'Directions' })).toHaveAttribute('href', /google\.com\/maps\/dir/)
  await expect(sheet.getByText('Ref ABC123')).toBeVisible()
  const actions = sheet.getByRole('group', { name: 'Actions' })
  for (const name of ['Edit', 'Edit booking', 'Delete']) await expect(actions.getByRole('button', { name, exact: true })).toBeVisible()
})

test.describe('the map in dark mode', () => {
  test.use({ colorScheme: 'dark' })

  test('thumb-sized pins and zoom buttons, readable popup words, and places without a pin folded away', async ({ page, mock }) => {
    mock.db.places.push({ ...mock.db.places[0], id: uid(90), name: 'Mountain hut', lat: null, lng: null })
    await signIn(page, mock)
    await page.goto(`${T}/plan`)
    await page.getByRole('tab', { name: 'Map' }).click()
    const pin = page.locator('.trips-pin').first()
    await expect(pin).toBeVisible()
    for (const target of [pin, page.getByRole('button', { name: 'Zoom in' }), page.getByRole('button', { name: 'Zoom out' })]) {
      const box = (await target.boundingBox())!
      expect(Math.round(Math.min(box.width, box.height))).toBeGreaterThanOrEqual(44)
    }
    await expect(pin).toHaveAttribute('title', 'Fly out')
    await expect(pin.locator('svg')).toHaveCount(1)
    await expect(page.getByText(/isn’t on the map/)).toBeVisible()
    await expect(page.getByText('Mountain hut')).toHaveCount(0)

    await pin.click()
    await page.keyboard.press('Escape')
    const colours = await page.locator('.leaflet-popup-content-wrapper').evaluate((el) => ({ bg: getComputedStyle(el).backgroundColor, fg: getComputedStyle(el).color }))
    const light = (rgb: string) => rgb.match(/\d+/g)!.slice(0, 3).reduce((s, v) => s + Number(v), 0) / 3
    expect(light(colours.bg)).toBeLessThan(80)
    expect(light(colours.fg)).toBeGreaterThan(180)
  })

  test('tiles that do not load are said on the map, with a way to try again', async ({ page, mock }) => {
    await signIn(page, mock)
    await page.route(/tile\.openstreetmap\.org/, (route) => route.fulfill({ status: 503, body: '' }))
    await page.goto(`${T}/plan`)
    await page.getByRole('tab', { name: 'Map' }).click()
    await expect(page.getByText('The map pictures didn’t load.')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible()
  })
})
