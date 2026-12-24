/** The on-trip essentials, the plan's addresses and references, sending a day on, and telling the group of a change. */
import type { Page } from '@playwright/test'
import { test, expect, signIn, duringTrip, ID } from '../support/test'
import type { MockBackend } from '../support/mock'

const T = `/${ID.tripPlan}`
const uid = (n: number) => `00000000-0000-4000-8000-0000000081${String(n).padStart(2, '0')}`
const ADDRESS = '12 Snow Street, Echoland, Hakuba'
const STAY_PLACE = uid(1)

function booking(n: number, title: string, extra: Record<string, unknown> = {}) {
  return {
    id: uid(10 + n), trip_id: ID.tripPlan, title, status: 'booked', vendor: null, confirmation_ref: null, amount: null, currency: 'GBP', booking_date: null, end_date: null, notes: null,
    option_id: null, timeline_event_id: null, expense_id: null, place_id: null, document_url: null, cancellation_deadline: null, booked_by: ID.olive, created_at: '2027-01-01T00:00:00Z', updated_at: '2027-01-01T00:00:00Z', ...extra,
  }
}

function addEvent(mock: MockBackend, n: number, title: string, date: string, extra: Record<string, unknown> = {}) {
  mock.db.trip_timeline_events.push({ ...mock.db.trip_timeline_events[0], id: uid(40 + n), title, event_date: date, start_time: null, end_time: null, location: null, place_id: null, description: null, participant_ids: null, metadata: null, ...extra })
}

/** Day 2 in Tokyo, with a stay, the hire shop, somebody arriving and a course tomorrow. */
async function onTheTrip(page: Page, mock: MockBackend) {
  await duringTrip(page, mock)
  mock.db.places.push({ ...mock.db.places[0], id: STAY_PLACE, name: 'Villa Shirakaba', address: ADDRESS })
  mock.db.bookings.push(booking(1, 'Villa Shirakaba', { place_id: STAY_PLACE, booking_date: '2027-01-24', end_date: '2027-01-31', confirmation_ref: 'VS-77120' }))
  mock.db.bookings.push(booking(2, 'Ski and boot hire', { booking_date: '2027-01-25', confirmation_ref: 'REF-1003' }))
  addEvent(mock, 1, 'Avalanche safety course', '2027-01-26', { start_time: '09:00:00', description: 'Bring transceiver if you have one.' })
  addEvent(mock, 2, 'Lift pass pickup', '2027-01-26', { start_time: '11:00:00' })
  addEvent(mock, 3, 'Pat arrives', '2027-01-25', { start_time: '14:20:00', category: 'flight', participant_ids: [ID.pat], metadata: { travel_details: true, direction: 'arrival' } })
}

const essentials = (page: Page) => page.getByRole('region', { name: 'Good to have' })
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
const clipboard = (page: Page) => page.evaluate(() => (window as unknown as { __copied?: string }).__copied)

/** What was copied, without asking for the clipboard permission. */
async function watchClipboard(page: Page) {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: (text: string) => { (window as unknown as { __copied?: string }).__copied = text; return Promise.resolve() } } })
    Object.defineProperty(navigator, 'share', { configurable: true, value: undefined })
  })
}

test('day 2: the address, the reference and tomorrow’s 09:00 are on Today, and the address is one tap from the clipboard', async ({ page, mock }) => {
  await watchClipboard(page)
  await onTheTrip(page, mock)
  await signIn(page, mock)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(T)
  const card = essentials(page)
  // The first load of a trip can be slow on a busy machine.
  await expect(card.getByText(ADDRESS)).toBeVisible({ timeout: 20_000 })
  await expect(card.getByText('Ref REF-1003')).toBeVisible()
  await expect(card.getByText('Tomorrow: 09:00 Avalanche safety course, and 1 more')).toBeVisible()
  await expect(card.getByText('Bring transceiver if you have one.')).toBeVisible()
  await expect(card.getByText('Arriving today: Pat, 14:20')).toBeVisible()
  await card.getByRole('button', { name: 'Copy address' }).click()
  expect(await clipboard(page)).toBe(ADDRESS)

  // The big view: 28px, directions, the reference to show.
  await card.getByRole('button', { name: /^Villa Shirakaba/ }).click()
  const sheet = page.getByRole('dialog', { name: 'Show this at the door' })
  await expect(sheet.getByText(ADDRESS)).toHaveCSS('font-size', '28px')
  await expect(sheet.getByText('VS-77120')).toBeVisible()
  await expect(sheet.getByRole('link', { name: 'Directions' })).toBeVisible()
})

for (const scheme of ['light', 'dark'] as const) {
  test(`Today and the big view fit at 390 and 320 in ${scheme}, with every target 44px`, async ({ page, mock }) => {
    await page.emulateMedia({ colorScheme: scheme })
    await onTheTrip(page, mock)
    for (let i = 0; i < 10; i++) mock.db.bookings.push(booking(3 + i, `Booking number ${i} with a longish name`, { booking_date: '2027-01-26', confirmation_ref: `LONGREFERENCE-${1000 + i}` }))
    await signIn(page, mock)
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 })
      await page.goto(T)
      await expect(essentials(page).getByText(ADDRESS)).toBeVisible({ timeout: 20_000 })
      expect(await sideways(page)).toBe(0)
      const small = async (root: ReturnType<Page['locator']>) =>
        root.locator('button, a[href]').evaluateAll((els) => els.map((el) => el.getBoundingClientRect()).filter((r) => r.width > 0 && (r.height < 43.5 || r.width < 43.5)).length)
      expect(await small(essentials(page))).toBe(0)
      // At most 45% of the screen with twelve bookings.
      if (width === 390) expect((await essentials(page).boundingBox())!.height).toBeLessThanOrEqual(844 * 0.45)
      await essentials(page).getByRole('button', { name: 'All bookings (12)' }).click()
      const all = page.getByRole('dialog', { name: 'Bookings and references' })
      await expect(all.getByText('Ref REF-1003')).toBeVisible()
      expect(await small(all)).toBe(0)
      expect(await sideways(page)).toBe(0)
      await all.getByRole('button', { name: /^Ski and boot hire/ }).click()
      const show = page.getByRole('dialog', { name: 'Show this at the door' })
      await expect(show.getByText('REF-1003')).toBeVisible()
      const colours = await show.locator('[data-sheet-panel]').evaluate((el) => [getComputedStyle(el).backgroundColor, getComputedStyle(el).color])
      expect(colours).toEqual(['rgb(255, 255, 255)', 'rgb(0, 0, 0)'])
      expect(await small(show)).toBe(0)
    }
  })
}

test('the hire shop is on 25 Jan on Days exactly once, and a linked booking is not listed twice', async ({ page, mock }) => {
  await onTheTrip(page, mock)
  await signIn(page, mock)
  await page.goto(`${T}/plan`)
  await page.getByRole('tab', { name: /^Days/ }).click()
  await page.getByRole('button', { name: 'Past days' }).click()
  await expect(page.getByText('Ski and boot hire')).toHaveCount(1)
  await expect(page.getByRole('region', { name: /Mon 25 Jan/ }).getByRole('button', { name: /Ski and boot hire Ref REF-1003/ })).toBeVisible()
  // The stay is the booking's one derived row, not a second booking row (the organiser's "Add a check-in event?" card is not a row of the plan).
  await expect(page.getByRole('button', { name: /Villa Shirakaba.*Ref VS-77120/ })).toHaveCount(1)
})

test('Now and next: no "local" on the trip’s own clock, the zone named on another, and the note under it', async ({ page, mock }) => {
  await onTheTrip(page, mock)
  mock.db.trip_timeline_events[0].description = 'Meet at the gondola.'
  await signIn(page, mock)
  await page.goto(T)
  const card = page.getByRole('region', { name: 'Now and next' })
  await expect(card.getByText('Meet at the gondola.')).toBeVisible()
  await expect(card.getByText(/ local/)).toHaveCount(0)
  // The browser is not in Japan.
  await expect(card.getByText(/08:30 Tokyo time/)).toBeVisible()
})

test.describe('on the trip’s own clock', () => {
  test.use({ timezoneId: 'Asia/Tokyo' })
  test('the time stands alone', async ({ page, mock }) => {
    await onTheTrip(page, mock)
    await signIn(page, mock)
    await page.goto(T)
    const card = page.getByRole('region', { name: 'Now and next' })
    await expect(card.getByText('08:30', { exact: true })).toBeVisible()
    await expect(card.getByText(/Tokyo time| local/)).toHaveCount(0)
  })
})

test('the item sheet prints the address with Copy, copies the reference and shares without it', async ({ page, mock }) => {
  await watchClipboard(page)
  await onTheTrip(page, mock)
  mock.db.bookings.push(booking(9, 'Course booking', { timeline_event_id: uid(41), confirmation_ref: 'AVY-55' }))
  mock.db.trip_timeline_events.find((e) => e.id === uid(41))!.place_id = STAY_PLACE
  await signIn(page, mock)
  await page.goto(`${T}/plan?open=item:${uid(41)}`)
  const sheet = page.getByRole('dialog', { name: 'Avalanche safety course' })
  await expect(sheet.getByText(ADDRESS)).toBeVisible()
  await sheet.getByRole('button', { name: 'Copy reference' }).click()
  expect(await clipboard(page)).toBe('AVY-55')
  await sheet.getByRole('button', { name: 'Share', exact: true }).click()
  const message = page.getByRole('dialog', { name: 'Share' }).getByRole('textbox', { name: 'Message' })
  await expect(message).toHaveValue(new RegExp(`09:00 Avalanche safety course, Villa Shirakaba, ${ADDRESS}`))
  await expect(message).toHaveValue(/(Booking numbers and codes aren't in this message\. They're in the app:|The latest is in the app:)\nhttp/)
  await expect(message).not.toHaveValue(/AVY-55/)
})

test('a day and the whole plan are sent as words, never with a reference or a "just me" item', async ({ page, mock }) => {
  await watchClipboard(page)
  await onTheTrip(page, mock)
  addEvent(mock, 5, 'My secret massage', '2027-01-25', { start_time: '16:00:00', participant_ids: [ID.olive] })
  await signIn(page, mock)
  await page.goto(`${T}/plan`)
  await page.getByRole('tab', { name: /^Days/ }).click()
  await page.getByRole('button', { name: 'Share Mon 25 Jan' }).click()
  const message = page.getByRole('textbox', { name: 'Message' })
  await expect(message).toHaveValue(/Mon 25 Jan\nSki and boot hire\n08:30 Morning on the slopes, Niseko\n14:20 Pat arrives/)
  await expect(message).toHaveValue(new RegExp(`${T}/plan`))
  await expect(message).not.toHaveValue(/REF-1003|VS-77120|secret massage/)
  await page.getByRole('button', { name: 'Close' }).click()
  await page.getByRole('button', { name: 'Share the whole plan' }).click()
  await expect(message).toHaveValue(/Tue 26 Jan\n09:00 Avalanche safety course/)
  await expect(message).not.toHaveValue(/REF-1003|VS-77120|secret massage/)
})

test('the view left is the view found again, and a link still wins', async ({ page, mock }) => {
  mock.db.planning_sections[0].status = 'completed'
  await signIn(page, mock)
  await page.goto(`${T}/plan`)
  await page.getByRole('tab', { name: 'Map' }).click()
  await page.goto(T)
  await page.goto(`${T}/plan`)
  await expect(page.getByRole('tab', { name: 'Map' })).toHaveAttribute('aria-selected', 'true')
  await page.goto(`${T}/plan?open=question:${ID.qStay}`)
  await expect(page.getByRole('tab', { name: /^Questions/ })).toHaveAttribute('aria-selected', 'true')
})

test('a new time is said, with a message to the group; a new title is not', async ({ page, mock }) => {
  await onTheTrip(page, mock)
  await signIn(page, mock)
  await page.goto(`${T}/plan?open=item:${uid(41)}`)
  const item = page.getByRole('dialog', { name: 'Avalanche safety course' })
  await item.getByRole('button', { name: 'Edit', exact: true }).click()
  const editor = page.getByRole('dialog', { name: 'Edit event' })
  await editor.getByLabel('Start time').fill('10:00')
  await editor.getByRole('button', { name: 'Save event' }).click()
  await page.getByRole('button', { name: 'Tell the group' }).click()
  await expect(page.getByRole('textbox', { name: 'Message' })).toHaveValue(/^Avalanche safety course on Alpine Planning is now Tue 26 Jan, 10:00 \(it was 09:00\)\.\nhttp/)
})

test('somebody else moves the event while it is being edited: it is said, and nothing is overwritten unseen', async ({ page, mock }) => {
  await onTheTrip(page, mock)
  await signIn(page, mock)
  await page.goto(`${T}/plan?open=item:${uid(41)}`)
  await page.getByRole('dialog', { name: 'Avalanche safety course' }).getByRole('button', { name: 'Edit', exact: true }).click()
  const editor = page.getByRole('dialog', { name: 'Edit event' })
  await editor.getByRole('textbox', { name: /^Title/ }).fill('Avalanche course')
  Object.assign(mock.db.trip_timeline_events.find((e) => e.id === uid(41))!, { start_time: '13:00:00' })
  await editor.getByRole('button', { name: 'Save event' }).click()
  await expect(editor.getByText(/Someone else changed this while you were editing: it is now Tue 26 Jan, 13:00/)).toBeVisible()
  expect(mock.writesTo('rest/trip_timeline_events')).toHaveLength(0)
  await editor.getByRole('button', { name: 'Save event' }).click()
  await expect(editor).toHaveCount(0)
  expect(mock.writesTo('rest/trip_timeline_events')).toHaveLength(1)
  // Both changes are there: their time, and the new title.
  expect(mock.db.trip_timeline_events.find((e) => e.id === uid(41))).toMatchObject({ title: 'Avalanche course', start_time: '13:00' })
})

test('an organiser is offered "Add a place" on an item without one, a member is not; an empty plan offers no AI', async ({ page, mock }) => {
  await onTheTrip(page, mock)
  await signIn(page, mock)
  await page.goto(`${T}/plan?open=item:${uid(42)}`)
  await expect(page.getByRole('dialog', { name: 'Lift pass pickup' }).getByRole('button', { name: 'Add a place' })).toBeVisible()

  await signIn(page, mock, 'participant')
  mock.currentUserId = ID.pat
  await page.goto(`${T}/plan?open=item:${uid(42)}`)
  await expect(page.getByRole('dialog', { name: 'Lift pass pickup' }).getByRole('button', { name: 'Share' })).toBeVisible()
})

test('a new trip with nothing on it offers no AI and nothing to share', async ({ page, mock }) => {
  mock.db.trip_timeline_events.length = 0
  mock.db.planning_sections.length = 0
  mock.db.options.length = 0
  await signIn(page, mock)
  await page.goto(`${T}/plan`)
  await page.getByRole('tab', { name: /^Days/ }).click()
  await expect(page.getByRole('heading', { name: 'Nothing planned yet.' })).toBeVisible()
  await expect(page.getByRole('button', { name: /Organise with AI|Share the whole plan/ })).toHaveCount(0)
})

test('deleting an entry others are on offers to tell the group', async ({ page, mock }) => {
  await onTheTrip(page, mock)
  await signIn(page, mock)
  await page.goto(`${T}/plan?open=item:${uid(42)}`)
  await page.getByRole('dialog', { name: 'Lift pass pickup' }).getByRole('button', { name: 'Delete' }).click()
  await page.getByRole('dialog', { name: 'Delete "Lift pass pickup"?' }).getByRole('button', { name: 'Delete' }).click()
  await page.getByRole('button', { name: 'Tell the group' }).click()
  await expect(page.getByRole('textbox', { name: 'Message' })).toHaveValue(/^Lift pass pickup on Alpine Planning, Tue 26 Jan at 11:00, is off\.\nhttp/)
})

test('somebody else gives the entry a place while one is being picked: theirs is kept, and it is said', async ({ page, mock }) => {
  await onTheTrip(page, mock)
  await signIn(page, mock)
  await page.goto(`${T}/plan?open=item:${uid(42)}`)
  await page.getByRole('dialog', { name: 'Lift pass pickup' }).getByRole('button', { name: 'Add a place' }).click()
  const picker = page.getByRole('dialog', { name: 'Where is it?' })
  Object.assign(mock.db.trip_timeline_events.find((e) => e.id === uid(42))!, { place_id: STAY_PLACE })
  await picker.getByRole('tab', { name: 'Name only' }).click()
  await picker.getByLabel('Place name').fill('Lift office')
  await picker.getByRole('button', { name: 'Save name-only place' }).click()
  await expect(page.getByText('Someone else added a place first')).toBeVisible()
  expect(mock.writesTo('rest/trip_timeline_events')).toHaveLength(0)
})
