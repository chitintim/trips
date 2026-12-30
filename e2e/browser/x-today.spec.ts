/**
 * The last week before a trip, on the design capture's trips: when "Good to have" shows and to whom, where an organiser types codes before then, a place
 * nobody gave, codes without signal, and a debt said once. The database's own rule for who is given codes is tested in supabase/tests; here the mock
 * answers as it would.
 */
import type { Page } from '@playwright/test'
import { test, expect, sessionPage } from './w-today-helpers'
import { D, P } from '../support/fixtures/design/db'
import { SUPABASE_URL } from '../support/env'
import type { MockBackend } from '../support/mock'
import type { Db } from '../support/fixtures'

const J = `/${D.japow}`
/** Japow starts on 24 Jan: "Good to have" from the 17th, on Tokyo's clock. */
const EARLIER = '2027-01-08T09:30:00.000Z'
const DAY_MINUS_7 = '2027-01-17T09:30:00.000Z'
const CODE = { id: '00000000-0000-4000-8000-000000009001', kind: 'door', label: 'Front door', value: '4471#' }

const essentials = (page: Page) => page.getByRole('region', { name: 'Good to have' })
const organising = (page: Page) => page.getByRole('region', { name: 'Organising' })
const codesRow = (page: Page) => organising(page).getByRole('button', { name: /Add door codes and Wi-Fi/ })
const give = (mock: MockBackend, items: unknown) => mock.override({ match: (target) => target === 'rpc/get_trip_essentials', body: items })
const loaded = async (page: Page) => {
  await expect(page.getByTestId('trip-top')).toBeVisible({ timeout: 20_000 })
  await page.waitForLoadState('networkidle')
}

test.use({ viewport: { width: 390, height: 844 }, locale: 'en-GB', timezoneId: 'Europe/London' })

test('an organiser adds a code weeks before; somebody going sees it from seven days before, not sooner', async ({ page, mock }) => {
  const organiser = await sessionPage(page, mock, P.olivia, 'before', undefined, EARLIER)
  give(mock, [])
  mock.override({ match: (target) => target === 'rpc/save_trip_essential', body: {} })
  await organiser.goto(J)
  await loaded(organiser)
  await expect(essentials(organiser)).toHaveCount(0)
  await expect(codesRow(organiser)).toContainText('People who are going see them from 17 Jan')
  await codesRow(organiser).click()
  const sheet = organiser.getByRole('dialog', { name: 'Codes and numbers' })
  await expect(sheet).toContainText('Nothing has been added yet.')
  await sheet.getByRole('button', { name: 'Add a code or number' }).click()
  const form = organiser.getByRole('dialog', { name: 'Add a code or number' })
  await expect(form).toContainText('People who are going see this from 17 Jan, a week before the trip. It is never put in an email.')
  await form.getByLabel('Label').fill('Front door')
  await form.getByLabel('Code or number').fill('4471#')
  await form.getByRole('button', { name: 'Save' }).click()
  await expect(organiser.getByText('Saved')).toBeVisible()
  expect(mock.writesTo('rpc/save_trip_essential')[0].body).toMatchObject({ p_item: { label: 'Front door', value: '4471#' } })
  await organiser.close()

  mock.overrides.length = 0
  give(mock, [CODE])
  const early = await sessionPage(page, mock, P.priya, 'before', undefined, EARLIER)
  await early.goto(J)
  await loaded(early)
  await expect(essentials(early)).toHaveCount(0)
  await expect(early.getByText('4471#')).toHaveCount(0)
  await early.close()

  const week = await sessionPage(page, mock, P.priya, 'before', undefined, DAY_MINUS_7)
  await week.goto(J)
  await loaded(week)
  await expect(essentials(week)).toContainText('4471#')
  await expect(essentials(week)).toContainText('Villa Shirakaba')
  // Above the to-dos, and the bookings are not listed a second time: only one that can still be cancelled for free.
  const card = (await essentials(week).boundingBox())!
  expect(card.y).toBeLessThan((await week.getByRole('region', { name: 'Your to-dos' }).boundingBox())!.y)
  await expect(week.getByRole('region', { name: 'Bookings' }).getByText('Villa Shirakaba, 7 nights')).toHaveCount(0)
})

for (const [who, id] of [['on the waitlist', P.hannah], ['not sure', P.diego], ['not replied', P.nora]] as const) {
  test(`somebody ${who} never sees "Good to have" before the trip`, async ({ page, mock }) => {
    const p = await sessionPage(page, mock, id, 'before', undefined, DAY_MINUS_7)
    // Even a server that answered too much would not put it on their screen.
    give(mock, [CODE])
    await p.goto(J)
    await loaded(p)
    await expect(essentials(p)).toHaveCount(0)
    await expect(p.getByText('4471#')).toHaveCount(0)
    await expect(codesRow(p)).toHaveCount(0)
  })
}

test('somebody not going never sees it either', async ({ page, mock }) => {
  const out = (db: Db) => {
    db.trip_participants.find((x) => x.trip_id === D.japow && x.user_id === P.elif)!.confirmation_status = 'declined'
  }
  const p = await sessionPage(page, mock, P.elif, 'before', out, DAY_MINUS_7)
  give(mock, [CODE])
  await p.goto(J)
  await loaded(p)
  await expect(essentials(p)).toHaveCount(0)
  await expect(p.getByText('4471#')).toHaveCount(0)
})

test('somebody who changes from going to not sure loses the code at the next refresh', async ({ page, mock }) => {
  const p = await sessionPage(page, mock, P.priya, 'before', undefined, DAY_MINUS_7)
  give(mock, [CODE])
  await p.goto(J)
  await loaded(p)
  await expect(essentials(p)).toContainText('4471#')
  mock.db.trip_participants.find((x) => x.trip_id === D.japow && x.user_id === P.priya)!.confirmation_status = 'conditional'
  mock.overrides.length = 0
  give(mock, null)
  await p.reload()
  await loaded(p)
  await expect(essentials(p)).toHaveCount(0)
  await expect(p.getByText('4471#')).toHaveCount(0)
})

/** Everything in the saved copies, as text. */
const savedOnPhone = () =>
  new Promise<string>((resolve) => {
    const open = indexedDB.open('trips-saved', 1)
    open.onupgradeneeded = () => open.result.createObjectStore('copies')
    open.onsuccess = () => {
      const all = open.result.transaction('copies').objectStore('copies').getAll()
      all.onsuccess = () => {
        open.result.close()
        resolve(JSON.stringify(all.result))
      }
    }
  })

test('closed and opened again without signal, somebody going still has the code and the address', async ({ page, mock }) => {
  test.setTimeout(90_000)
  const p = await sessionPage(page, mock, P.priya, 'before', undefined, DAY_MINUS_7)
  give(mock, [CODE])
  await p.goto(J)
  await loaded(p)
  await expect(essentials(p)).toContainText('4471#')
  // The copy is written a moment after the data arrives: wait until the code is in it.
  await expect.poll(() => p.evaluate(savedOnPhone), { timeout: 45_000 }).toContain('4471#')
  await p.route(`${SUPABASE_URL}/**`, (route) => route.abort())
  await p.addInitScript(() => Object.defineProperty(Navigator.prototype, 'onLine', { get: () => false, configurable: true }))
  await p.goto(J)
  await expect(essentials(p)).toContainText('4471#', { timeout: 20_000 })
  await expect(essentials(p)).toContainText('Echoland')
})

test('a place nobody gave: the card says why there are no codes', async ({ page, mock }) => {
  const p = await sessionPage(page, mock, P.priya, 'before', undefined, DAY_MINUS_7)
  mock.unplaced.add(P.priya)
  give(mock, null)
  await p.goto(J)
  await loaded(p)
  await expect(essentials(p)).toContainText("an organiser still needs to give you a place. Once they have, door codes, tickets and how to pay people show here.")
})

test('on the trip the debt is said once, with who it goes to, and Add expense says what happens without signal', async ({ page, mock, context }) => {
  const p = await sessionPage(page, mock, P.priya, 'during')
  await p.goto(J)
  await loaded(p)
  await expect(p.getByRole('region', { name: 'Money' })).toContainText('You owe £1,205.45 to Olivia')
  await expect(p.getByText(/You owe £/)).toHaveCount(1)
  await expect(p.getByTestId('cost-pay')).toHaveCount(0)
  await expect(p.getByText('A new expense is saved on this phone. Add it to the trip later.')).toHaveCount(0)
  await context.setOffline(true)
  await expect(p.getByText('A new expense is saved on this phone. Add it to the trip later.')).toBeVisible()
  await expect(p.getByRole('button', { name: 'Add expense', exact: true })).toBeEnabled()
})

test('the card stays under 45% of the screen with a stay, two codes and an arrival', async ({ page, mock }) => {
  const p = await sessionPage(page, mock, P.priya, 'during', (db) => {
    const event = db.trip_timeline_events.find((e) => e.trip_id === D.japow)!
    // The stay (from the plan) and the arrival only. With a booking as well, its "All bookings" row adds 56px and the card is at 46%, as before this change.
    db.bookings = db.bookings.filter((b) => b.trip_id !== D.japow)
    db.trip_timeline_events = db.trip_timeline_events.filter((e) => e.trip_id !== D.japow || e.category === 'accommodation')
    db.trip_timeline_events.push({ ...event, id: '00000000-0000-4000-8000-000000009002', title: 'Jun lands', event_date: '2027-01-25', start_time: '14:20:00', category: 'flight', participant_ids: [P.jun], metadata: { travel_details: true, direction: 'arrival' }, source_option_id: null })
  })
  give(mock, [CODE, { id: '00000000-0000-4000-8000-000000009003', kind: 'wifi', label: 'Wi-Fi', value: 'sakura2027' }])
  await p.goto(J)
  await loaded(p)
  await expect(essentials(p)).toContainText('sakura2027')
  await expect(essentials(p)).toContainText('Arriving today: Jun, 14:20')
  const height = (await essentials(p).boundingBox())!.height
  expect(height).toBeLessThanOrEqual(844 * 0.45)
})

test('with a booked stay as well, the card is still under 45% of the screen', async ({ page, mock }) => {
  const p = await sessionPage(page, mock, P.priya, 'during', (db) => {
    const event = db.trip_timeline_events.find((e) => e.trip_id === D.japow)!
    // The stay, with its booking, and the arrival only.
    const stays = new Set(db.trip_timeline_events.filter((e) => e.trip_id === D.japow && e.category === 'accommodation').map((e) => e.id))
    db.bookings = db.bookings.filter((b) => b.trip_id !== D.japow || stays.has(b.timeline_event_id))
    db.trip_timeline_events = db.trip_timeline_events.filter((e) => e.trip_id !== D.japow || e.category === 'accommodation')
    db.trip_timeline_events.push({ ...event, id: '00000000-0000-4000-8000-000000009002', title: 'Jun lands', event_date: '2027-01-25', start_time: '14:20:00', category: 'flight', participant_ids: [P.jun], metadata: { travel_details: true, direction: 'arrival' }, source_option_id: null })
  })
  give(mock, [CODE, { id: '00000000-0000-4000-8000-000000009003', kind: 'wifi', label: 'Wi-Fi', value: 'sakura2027' }])
  await p.goto(J)
  await loaded(p)
  await expect(essentials(p)).toContainText('sakura2027')
  await expect(essentials(p)).toContainText('Arriving today: Jun, 14:20')
  const above = (await essentials(p).getByRole('button', { name: 'All bookings (1)' }).boundingBox())!
  const below = (await essentials(p).getByRole('link', { name: 'Directions' }).boundingBox())!
  expect(below.y - (above.y + above.height), 'the heading’s button and "Directions" stand apart').toBeGreaterThanOrEqual(8)
  expect((await essentials(p).boundingBox())!.height).toBeLessThanOrEqual(844 * 0.45)
})

// 142 section 5.5: under 600px of height the card keeps where you sleep and how you get in; bookings and tomorrow are said elsewhere.
for (const [who, id, most] of [['a member', P.priya, 0.5], ['an organiser, with "Add a code or number"', P.olivia, 0.6]] as const) {
  test(`on a small phone the card is at most ${most * 100}% of the window for ${who}`, async ({ page, mock }) => {
    const p = await sessionPage(page, mock, id, 'during')
    await p.setViewportSize({ width: 320, height: 568 })
    give(mock, [CODE, { id: '00000000-0000-4000-8000-000000009003', kind: 'wifi', label: 'Wi-Fi', value: 'sakura2027' }])
    await p.goto(J)
    await loaded(p)
    await expect(essentials(p)).toContainText('sakura2027')
    await expect(essentials(p)).toContainText('Where we’re staying')
    await expect(essentials(p)).not.toContainText(/Arriving today|Tomorrow|Ref /)
    expect((await essentials(p).boundingBox())!.height).toBeLessThanOrEqual(568 * most)
  })
}
