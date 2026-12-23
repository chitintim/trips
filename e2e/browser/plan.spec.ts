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

test.describe('either side of the trip', () => {
  // The trip runs from day 60 to day 67.
  const before = day(58)
  const after = day(68)

  /** The two database functions a person who is coming saves through; the mock keeps what they send. */
  function acceptMySaves(mock: MockBackend) {
    let n = 40
    const keep = (title: string, date: string, extra: Record<string, unknown>) =>
      addEvent(mock, n++, title, date, { participant_ids: [ID.pat], created_by: ID.pat, ...extra })
    mock.override({
      match: (target, _method, body) => {
        if (target !== 'rpc/save_my_plan_item') return false
        const item = (body as { p_item: { title: string; date: string } }).p_item
        keep(item.title, item.date, { all_day: true, start_time: null })
        return true
      },
      body: {},
    })
    mock.override({
      match: (target, _method, body) => {
        if (target !== 'rpc/set_my_travel') return false
        for (const leg of (body as { p_legs: Array<{ direction: 'arrival' | 'departure'; date: string; time: string | null }> }).p_legs) {
          keep(`Pat ${leg.direction === 'arrival' ? 'arrives' : 'departs'}`, leg.date, {
            category: 'flight',
            start_time: leg.time,
            metadata: { travel_details: true, direction: leg.direction },
          })
        }
        return true
      },
      body: { legs: [] },
    })
  }

  async function addFrom(page: Page, button: 'before' | 'after', title: string, date: string) {
    await page.getByRole('button', { name: `Add something ${button} the trip` }).click()
    const sheet = page.getByRole('dialog')
    const happening = sheet.getByRole('button', { name: /Something.*happening/ })
    if (await happening.isVisible().catch(() => false)) await happening.click()
    await sheet.getByRole('textbox', { name: /^What/ }).fill(title)
    const picker = sheet.getByLabel(/^Day/)
    await expect(picker).not.toHaveAttribute('min', /./)
    await expect(picker).not.toHaveAttribute('max', /./)
    await picker.fill(date)
    await sheet.getByRole('button', { name: 'Add to plan' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
  }

  test('a person who is coming adds plans and flights two days before and one day after, and they show in order', async ({ page, mock }) => {
    acceptMySaves(mock)
    await signIn(page, mock, 'participant')
    await openDays(page)
    await addFrom(page, 'before', 'Airport hotel', before)
    await addFrom(page, 'after', 'Museum on the way home', after)

    await page.goto(`${T}?open=travel-details`)
    const sheet = page.getByRole('dialog')
    await sheet.getByLabel('Arrive on').fill(before)
    await sheet.getByLabel('Leave on').fill(after)
    await sheet.getByRole('button', { name: /^Save/ }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)

    await openDays(page)
    const headings = await page.locator('[data-plan-day-header] h2').allTextContents()
    expect(headings[0]).toBe('Before the trip')
    expect(headings.at(-1)).toBe('After the trip')
    const beforeSection = page.getByRole('region', { name: 'Before the trip' })
    for (const title of ['Airport hotel', 'Pat arrives']) await expect(beforeSection.getByRole('button', { name: new RegExp(title) })).toBeVisible()
    const afterSection = page.getByRole('region', { name: 'After the trip' })
    for (const title of ['Museum on the way home', 'Pat departs']) await expect(afterSection.getByRole('button', { name: new RegExp(title) })).toBeVisible()
    await expect(page.getByText('Check the date')).toHaveCount(0)
  })
})

async function lens(page: Page, name: 'Questions' | 'Days' | 'Map') {
  await page.getByRole('tab', { name: new RegExp(`^${name}`) }).click()
}

const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)

test('all three views use the shell’s page edge, and no control is under 44px', async ({ page, mock }) => {
  await signIn(page, mock)
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await openDays(page)
    for (const name of ['Questions', 'Days', 'Map'] as const) {
      await lens(page, name)
      const organise = page.getByRole('button', { name: 'Organise with AI' })
      await expect(organise).toBeVisible()
      // The organiser's button is the content's full width: 358 on a 390 phone, the same edges as Today.
      const box = (await organise.boundingBox())!
      expect([Math.round(box.x), Math.round(box.width)]).toEqual([16, width - 32])
      expect(box.height).toBeGreaterThanOrEqual(44)
      expect(await sideways(page)).toBe(0)
    }
  }
})

test('a member is not offered Organise with AI on any view', async ({ page, mock }) => {
  await signIn(page, mock, 'participant')
  await openDays(page)
  for (const name of ['Questions', 'Days', 'Map'] as const) {
    await lens(page, name)
    await expect(page.getByRole('tab', { name: new RegExp(`^${name}`) })).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByRole('button', { name: 'Organise with AI' })).toHaveCount(0)
  }
})

test('a row says its kind, a clash hides neither it nor the place, and no time column is empty', async ({ page, mock }) => {
  const place = mock.db.places[0]
  addEvent(mock, 1, 'Supper', day(60), { category: 'dining', start_time: '08:30:00', end_time: '10:00:00', place_id: place.id })
  addEvent(mock, 2, 'Hut shuttle', day(61), { category: 'transfer' })
  await signIn(page, mock)
  await openDays(page)

  const supper = page.getByRole('button', { name: /^08:30 Supper/ })
  await expect(supper.getByText('Clashes with Fly out')).toBeVisible()
  await expect(supper).toContainText(`Dining · Until 10:00 · ${place.name}`)
  await expect(page.getByRole('button', { name: /Hut shuttle Transfer/ })).toBeVisible()

  const empty = await page.locator('[data-row] span.w-14').evaluateAll((els) => els.filter((el) => !el.textContent && !el.querySelector('svg')).length)
  expect(empty).toBe(0)
})

for (const who of ['organiser', 'participant'] as const) {
  test(`Days says nothing about an arrival or departure day, and an early event still has its place, for ${who}`, async ({ page, mock }) => {
    addEvent(mock, 1, 'Airport hotel', day(58))
    await signIn(page, mock, who)
    await openDays(page)
    await expect(page.getByRole('region', { name: 'Before the trip' }).getByRole('button', { name: /Airport hotel/ })).toBeVisible()
    await expect(page.getByText('Fly out')).toBeVisible()
    await expect(page.getByText(/^(Arrival|Departure) day$/)).toHaveCount(0)
    await expect(page.getByRole('button', { name: /(Arrival|Departure) day/ })).toHaveCount(0)
  })
}

test('a saved event keeps its name, whatever the name is', async ({ page, mock }) => {
  addEvent(mock, 1, 'Arrival day', day(60), { start_time: null, end_time: null, metadata: { derived_key: 'arrival_day:trip' } })
  await signIn(page, mock)
  await openDays(page)
  await expect(page.getByRole('button', { name: /Arrival day/ })).toHaveCount(1)
  await expect(page.getByRole('button', { name: /^Make it an event/ })).toHaveCount(0)
})

test('a new trip says "Nothing planned yet.", with one filled button and the ways in before and after', async ({ page, mock }) => {
  mock.db.trip_timeline_events.length = 0
  mock.db.planning_sections.length = 0
  mock.db.options.length = 0
  await signIn(page, mock)
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await page.goto(`${T}/plan`)
    await page.getByRole('tab', { name: /^Days/ }).click()
    await expect(page.getByRole('heading', { name: 'Nothing planned yet.' })).toBeVisible()
    for (const name of ['Add something', 'Add something before the trip', 'Add something after the trip']) {
      const button = page.getByRole('button', { name, exact: true })
      await expect(button).toBeVisible()
      expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    }
    const filled = await page.evaluate(() => {
      const probe = document.createElement('span')
      probe.style.background = 'var(--action)'
      document.body.append(probe)
      const action = getComputedStyle(probe).backgroundColor
      probe.remove()
      return [...document.querySelectorAll('main button, main a')].filter((e) => getComputedStyle(e).backgroundColor === action).map((e) => e.textContent?.trim())
    })
    expect(filled).toEqual(['Add something'])
    await expect(page.getByText(/^(Arrival|Departure) day$/)).toHaveCount(0)
  }
})

test('"Make it an event" is words, under the title on a narrow phone, and a day’s plus only opens the Add sheet', async ({ page, mock }) => {
  mock.db.bookings.push({ id: ID.booking, trip_id: ID.tripPlan, title: 'Chalet Morgenstern by the old mill', status: 'booked', vendor: null, confirmation_ref: null, amount: null, currency: 'GBP', booking_date: day(61), end_date: day(64), notes: null, option_id: null, timeline_event_id: null, expense_id: null, cancellation_deadline: null, created_at: new Date().toISOString() })
  await signIn(page, mock)
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await openDays(page)
    const button = page.getByRole('button', { name: 'Make it an event: Chalet Morgenstern by the old mill' })
    await expect(button).toHaveText('Make it an event')
    const box = (await button.boundingBox())!
    const title = (await button.locator('xpath=ancestor::div[contains(@class, "row-line")][1]').getByText('Chalet Morgenstern by the old mill').boundingBox())!
    expect(box.height).toBeGreaterThanOrEqual(44)
    expect(title.width).toBeGreaterThanOrEqual(80)
    // On a phone the words would be squeezed beside it, so it sits under them.
    expect(box.y).toBeGreaterThanOrEqual(title.y + title.height)
    expect(await sideways(page)).toBe(0)
  }
  const writes = mock.writesTo('rest/trip_timeline_events').length
  await page.getByRole('button', { name: /^Add to / }).first().click()
  await expect(page.getByRole('dialog')).toBeVisible()
  expect(mock.writesTo('rest/trip_timeline_events').length).toBe(writes)
})

test('a title that is only a web address is read as words, with its link apart', async ({ page, mock }) => {
  const url = 'https://example.test/night-skiing-goryu'
  addEvent(mock, 1, url, day(60), { start_time: '18:00:00' })
  mock.db.planning_sections.push({ ...mock.db.planning_sections[0], id: uid(80), title: 'Ideas', voting_method: 'approval', metadata: { ideas_bucket: true }, order_index: 5 })
  mock.db.options.push({ ...mock.db.options[0], id: uid(81), section_id: uid(80), title: url, order_index: 0 })
  await signIn(page, mock)
  await openDays(page)

  await page.getByRole('button', { name: /^18:00 Night skiing goryu/ }).click()
  const item = page.getByRole('dialog', { name: 'Night skiing goryu' })
  await expect(item.getByRole('link', { name: 'example.test' })).toHaveAttribute('href', url)
  await expect(page.getByText(/https:\/\//)).toHaveCount(0)
  await item.getByRole('button', { name: 'Close' }).click()

  await lens(page, 'Questions')
  await page.getByRole('button', { name: /^Ideas/ }).click()
  const ideas = page.getByRole('dialog', { name: 'Ideas' })
  await expect(ideas.getByText('Night skiing goryu')).toBeVisible()
  await expect(ideas.getByRole('link', { name: 'example.test' })).toHaveAttribute('href', url)
  await expect(page.getByText(/https:\/\//)).toHaveCount(0)
})

test.describe('a map without pictures', () => {
  const refuse = (page: Page) => page.route(/tile\.openstreetmap\.org/, (route) => route.abort())

  for (const scheme of ['light', 'dark'] as const) {
    for (const width of [390, 320]) {
      test(`the Map tab lists everything pinned, and a tap opens it, ${width}px ${scheme}`, async ({ page, mock }) => {
        const place = mock.db.places[0]
        addEvent(mock, 1, 'Supper', day(61), { category: 'dining', place_id: place.id, start_time: '19:00:00' })
        await page.setViewportSize({ width, height: 800 })
        await page.emulateMedia({ colorScheme: scheme })
        await signIn(page, mock)
        await refuse(page)
        await page.goto(`${T}/plan`)
        await lens(page, 'Map')
        const list = page.getByTestId('map-list')
        // The map draws after the list: wait for its pins, then for one row each (a count read once is often 0).
        const pins = page.locator('.trips-pin')
        await expect(pins.first()).toBeAttached()
        await expect.poll(async () => (await list.getByRole('button').count()) - (await pins.count())).toBe(0)
        const row = list.getByRole('button', { name: /^Supper/ })
        await expect(row).toContainText(place.name)
        await expect(row).toContainText(/(Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d/)
        expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(44)
        expect(await sideways(page)).toBe(0)
        await row.click()
        await expect(page.getByRole('dialog', { name: 'Supper' })).toBeVisible()
      })
    }
  }

  test('the small map goes when its pictures do not come; the place and its links stay', async ({ page, mock }) => {
    await signIn(page, mock)
    await refuse(page)
    await openDays(page)
    const refused = page.waitForEvent('requestfailed', (r) => r.url().includes('tile.openstreetmap.org'))
    await page.getByRole('button', { name: /^09:00 Fly out/ }).click()
    await refused
    const sheet = page.getByRole('dialog', { name: 'Fly out' })
    await expect(sheet.getByRole('link', { name: 'Directions' })).toBeVisible()
    await expect(sheet.getByRole('link', { name: 'Open in Maps' })).toBeVisible()
    await expect(sheet.locator('.leaflet-container')).toHaveCount(0)
    await expect(sheet.getByTestId('place-map')).toHaveCount(0)
  })

  for (const scheme of ['light', 'dark'] as const) {
    test(`the one pin of the small map is the action colour, ${scheme}`, async ({ page, mock }) => {
      await page.emulateMedia({ colorScheme: scheme })
      await signIn(page, mock)
      await openDays(page)
      await page.getByRole('button', { name: /^09:00 Fly out/ }).click()
      const dot = page.getByRole('dialog').locator('.trips-pin div div').first()
      await expect(dot).toBeAttached()
      const [bg, action] = await dot.evaluate((el) => {
        const probe = document.createElement('span')
        probe.style.backgroundColor = 'var(--action)'
        document.body.append(probe)
        const a = getComputedStyle(probe).backgroundColor
        probe.remove()
        return [getComputedStyle(el).backgroundColor, a]
      })
      expect(bg).toBe(action)
    })
  }
})

for (const width of [390, 320]) {
  test(`a suggested check-in says "Add it" and "Dismiss" on one line at ${width}px`, async ({ page, mock }) => {
    await page.setViewportSize({ width, height: 800 })
    mock.db.bookings.push({ id: ID.booking, trip_id: ID.tripPlan, title: 'Chalet accommodation', status: 'booked', vendor: null, confirmation_ref: null, amount: 900, currency: 'GBP', booking_date: day(60), end_date: day(67), notes: null, option_id: null, timeline_event_id: null, expense_id: null, cancellation_deadline: null, created_at: new Date().toISOString() })
    await signIn(page, mock)
    await openDays(page)
    const add = page.getByRole('button', { name: 'Add it: Add a check-in event?' })
    const dismiss = page.getByRole('button', { name: 'Dismiss: Add a check-in event?' })
    await expect(add).toHaveText('Add it')
    await expect(dismiss).toHaveText('Dismiss')
    const [a, d] = [(await add.boundingBox())!, (await dismiss.boundingBox())!]
    expect(Math.abs(a.y - d.y)).toBeLessThan(1)
    expect(Math.min(a.height, d.height, a.width, d.width)).toBeGreaterThanOrEqual(44)
    expect(await sideways(page)).toBe(0)
    await add.click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click()
  })
}
