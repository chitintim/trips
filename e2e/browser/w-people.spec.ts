/* eslint-disable @typescript-eslint/no-explicit-any -- loosely typed test data */
/** Replies and people: the offer, "Not sure yet", dropping out, the person sheet, arrivals, replies and places, the invite sheet. */
import type { Page } from '@playwright/test'
import { test, expect, signIn, ID } from '../support/test'

const T = `/${ID.tripPlan}`
const sheet = (page: Page) => page.getByRole('dialog').last()
const member = (mock: any, id: string) => mock.db.trip_participants.find((p: any) => p.trip_id === ID.tripPlan && p.user_id === id)
const trip = (mock: any) => mock.db.trips.find((t: any) => t.id === ID.tripPlan)
const writes = (mock: any) => mock.writesTo('rest/trip_participants')
/** Nora is first in the queue and holds an offer. */
function offered(mock: any) {
  trip(mock).capacity_limit = 4
  Object.assign(member(mock, ID.nora), { confirmation_status: 'waitlist', waitlist_offer_expires_at: new Date(Date.now() + 30 * 3_600_000).toISOString() })
}
const travel = (mock: any, user: string, direction: 'arrival' | 'departure', date: string, time: string, extra: Record<string, string> = {}) =>
  mock.db.trip_timeline_events.push({
    ...mock.db.trip_timeline_events[0], id: `travel-${user}-${direction}`, trip_id: ID.tripPlan, title: direction, category: 'flight', event_date: date, start_time: time, end_time: null,
    participant_ids: [user], metadata: { travel_details: true, direction, ...extra },
  })
/** Sideways scroll, and any target in the sheet under 44px. Polled: a button just tapped is still growing back from its pressed size. */
const fits = (page: Page) =>
  sheet(page).evaluate((el) => ({
    sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    small: Array.from(el.querySelectorAll('button, a[href]'))
      .filter((e) => e.checkVisibility())
      .filter((e) => e.getBoundingClientRect().width < 44 || e.getBoundingClientRect().height < 44)
      .map((e) => e.textContent || e.getAttribute('aria-label')),
  }))

test('an offer: its end is named, and the place is taken in three taps', async ({ page, mock }) => {
  await signIn(page, mock, 'nora')
  offered(mock)
  await page.goto(`${T}/people`)
  await page.getByRole('button', { name: /^A place is offered to you/ }).click()
  const d = page.getByRole('dialog', { name: "There's a place for you" })
  await expect(d.getByText(/^Say by \w{3} \d{1,2} \w{3}.*, \d\d:\d\d.*\. After that it goes to the next person\.$/)).toBeVisible()
  await expect(d.getByText(/Reply by/)).toHaveCount(0)
  await d.getByRole('button', { name: 'Take the place' }).click()
  await sheet(page).getByRole('checkbox', { name: /I'm in/ }).check()
  await sheet(page).getByRole('button', { name: 'Take the place' }).click()
  await expect.poll(() => writes(mock).length).toBe(1)
  expect(writes(mock)[0].body).toMatchObject({ confirmation_status: 'confirmed' })
})

test('an offer turned down leaves the waitlist', async ({ page, mock }) => {
  await signIn(page, mock, 'nora')
  offered(mock)
  await page.goto(`${T}/people`)
  await page.getByRole('button', { name: /^A place is offered to you/ }).click()
  await expect(sheet(page).getByText("You'll leave the waitlist.")).toBeVisible()
  await sheet(page).getByRole('button', { name: 'No thanks' }).click()
  await sheet(page).getByRole('button', { name: 'No thanks' }).click()
  await expect.poll(() => writes(mock).length).toBe(1)
  expect(writes(mock)[0].body).toMatchObject({ confirmation_status: 'declined' })
})

test('the trip fills while the sheet is open: the save says waitlist, never "You\'re in"', async ({ page, mock }) => {
  await signIn(page, mock, 'nora')
  trip(mock).capacity_limit = 10
  await page.goto(`${T}/people`)
  await page.getByTestId('people-reply').getByRole('button', { name: "I'm in" }).click()
  await page.route(/trip_participants\?select=confirmation_status&/, (r) => r.fulfill({ json: { confirmation_status: 'waitlist' }, headers: { 'access-control-allow-origin': '*' } }))
  await sheet(page).getByRole('checkbox', { name: /I'm in/ }).check()
  await sheet(page).getByRole('button', { name: "I'm in", exact: true }).click()
  await expect(page.getByText(/The trip is full, so you.re on the waitlist\./)).toBeVisible()
  await expect(page.getByText("You're in", { exact: true })).toHaveCount(0)
})

test('"Not sure yet" saves with two taps, and the note says who reads it', async ({ page, mock }) => {
  await signIn(page, mock, 'nora')
  trip(mock).capacity_limit = 10
  await page.goto(`${T}/people`)
  await page.getByTestId('people-reply').getByRole('button', { name: 'Not sure yet' }).click()
  await expect(sheet(page).getByText('Everyone on the trip can see this.')).toBeVisible()
  await sheet(page).getByRole('button', { name: 'Save', exact: true }).click()
  await expect.poll(() => writes(mock).length).toBe(1)
  expect(writes(mock)[0].body).toMatchObject({ confirmation_status: 'interested', conditional_type: 'none', conditional_date: null, conditional_user_ids: null })
})

test('a reply that waits on a date and a person opens with both', async ({ page, mock }) => {
  await signIn(page, mock)
  Object.assign(member(mock, ID.olive), { confirmation_status: 'conditional', conditional_type: 'both', conditional_date: '2099-01-02', conditional_user_ids: [ID.nora] })
  await page.goto(`${T}/people`)
  await page.getByRole('button', { name: /^Change my reply/ }).click()
  await sheet(page).getByRole('button', { name: /^Not sure yet/ }).click()
  await expect(sheet(page).getByLabel(/know by this date/)).toHaveValue('2099-01-02')
  await expect(sheet(page).getByRole('checkbox', { name: /Nora Noreply/ })).toBeChecked()
  await sheet(page).getByRole('button', { name: 'Save', exact: true }).click()
  await expect.poll(() => writes(mock).length).toBe(1)
  expect(writes(mock)[0].body).toMatchObject({ confirmation_status: 'conditional', conditional_type: 'both', conditional_date: '2099-01-02', conditional_user_ids: [ID.nora] })
})

test('somebody else changes my reply while the sheet is open: I am told', async ({ page, mock }) => {
  await signIn(page, mock, 'nora')
  trip(mock).capacity_limit = 10
  await page.goto(T)
  await page.getByTestId('are-you-coming-card').getByRole('button', { name: 'Not sure yet' }).click()
  member(mock, ID.nora).confirmation_status = 'declined'
  await page.evaluate(() => {
    window.dispatchEvent(new Event('offline'))
    window.dispatchEvent(new Event('online'))
  })
  await expect(sheet(page).getByText('Your reply was changed while you had this open. It now says Not going. Saving here replaces it.')).toBeVisible()
  expect(writes(mock)).toHaveLength(0)
})

test('"I\'m in" with nothing booked and no message carries no talk of money already spent', async ({ page, mock }) => {
  await signIn(page, mock, 'nora')
  trip(mock).confirmation_message = null
  trip(mock).capacity_limit = 10
  trip(mock).confirmation_deadline = new Date(Date.now() + 10 * 86_400_000).toISOString()
  await page.goto(`${T}/people`)
  await expect(page.getByText("You can still reply after that, but we can't hold a place for you.")).toBeVisible()
  await page.getByTestId('people-reply').getByRole('button', { name: "I'm in" }).click()
  await expect(sheet(page).getByText("You can still reply after that, but we can't hold a place for you.")).toBeVisible()
  await expect(sheet(page).getByText(/booked for you|non-refundable|insurance/)).toHaveCount(0)
})

const book = (mock: any) =>
  mock.db.bookings.push(
    { id: 'b1', trip_id: ID.tripPlan, title: 'Villa', status: 'paid', expense_id: ID.expDinner, created_at: '2026-01-01' },
    { id: 'b2', trip_id: ID.tripPlan, title: 'Coach', status: 'reserved', expense_id: ID.expTaxi, created_at: '2026-01-01' }
  )

test('dropping out: what is booked for me and what I owe', async ({ page, mock }) => {
  await signIn(page, mock, 'participant')
  book(mock)
  await page.goto(`${T}/people`)
  await page.getByRole('button', { name: /^Change my reply/ }).click()
  await expect(sheet(page).getByText('Booked for you so far: Villa £30.00, Coach £15.00.')).toBeVisible()
  await expect(sheet(page).getByText(/^At the moment you owe £[\d.,]+ to .+\.$/)).toBeVisible()
  await sheet(page).getByRole('button', { name: "Can't make it: cancel my place" }).click()
  await expect(sheet(page).getByText('Booked for you so far: Villa £30.00, Coach £15.00.')).toBeVisible()
  await sheet(page).getByRole('button', { name: 'Cancel my place' }).click()
  await expect.poll(() => writes(mock).length).toBe(1)
  expect(writes(mock)[0].body).toMatchObject({ confirmation_status: 'cancelled' })
})

test('dropping out with no share of anything booked reads no booked figure', async ({ page, mock }) => {
  await signIn(page, mock, 'nora')
  member(mock, ID.nora).confirmation_status = 'confirmed'
  mock.db.bookings.push({ id: 'b2', trip_id: ID.tripPlan, title: 'Coach', status: 'paid', expense_id: ID.expTaxi, created_at: '2026-01-01' })
  await page.goto(`${T}/people`)
  await page.getByRole('button', { name: /^Change my reply/ }).click()
  await expect(sheet(page).getByText(/Costs already booked for you still stand\./)).toBeVisible()
  await expect(sheet(page).getByText(/Booked for you so far/)).toHaveCount(0)
})

test('a name opens the person, and an organiser reminds them from there', async ({ page, mock }) => {
  await signIn(page, mock)
  // A place is free, so their own screen asks them to reply: that is what they can be reminded about.
  trip(mock).capacity_limit = null
  mock.db.notifications.push({ id: 'n1', trip_id: ID.tripPlan, user_id: ID.nora, kind: 'rsvp', channel: 'email', status: 'sent', sent_at: new Date(Date.now() - 3 * 86_400_000).toISOString() })
  travel(mock, ID.nora, 'arrival', '2027-01-23', '09:15:00', { airport_code: 'NRT', flight_ref: 'BA 5' })
  await page.goto(`${T}/people`)
  await expect(page.getByText('No reply · reminded 3 days ago')).toBeVisible()
  await page.getByTestId('person-row').filter({ hasText: 'Nora Noreply' }).click()
  const d = page.getByRole('dialog', { name: 'Nora Noreply' })
  await expect(d.getByText(/Arrive Sat 23 Jan.*BA 5 · NRT/)).toBeVisible()
  await expect(d.getByRole('button', { name: 'Write down their reply' })).toHaveCount(0)
  await expect(d.getByRole('button', { name: 'Make organiser' })).toBeVisible()
  await expect(d.getByRole('button', { name: 'Remove from trip' })).toBeVisible()
  await d.getByRole('button', { name: 'Send a reminder' }).click()
  await expect(page.getByRole('dialog', { name: /^Remind Nora/ })).toBeVisible()
})

test('a member sees reply and travel on a person, and no organiser tools', async ({ page, mock }) => {
  await signIn(page, mock, 'nora')
  await page.goto(`${T}/people`)
  await page.getByTestId('person-row').filter({ hasText: 'Pat Participant' }).click()
  const d = page.getByRole('dialog', { name: 'Pat Participant' })
  await expect(d.getByText('Nothing added yet.')).toBeVisible()
  await expect(d.getByRole('button', { name: /reminder|organiser|Remove|their reply/i })).toHaveCount(0)
})

test('arrivals and departures by day, who has not said, and the text to share', async ({ page, mock }) => {
  await signIn(page, mock)
  travel(mock, ID.pat, 'arrival', '2027-01-23', '09:15:00', { airport_code: 'NRT', flight_ref: 'BA 5' })
  travel(mock, ID.olive, 'arrival', '2027-01-23', '11:00:00', { airport_code: 'NRT' })
  await page.goto(`${T}/people`)
  await expect(page.getByText('Pat lands at 09:15 the same day, also at NRT.')).toBeVisible()
  await page.getByRole('button', { name: /^Arrivals and departures/ }).click()
  const d = page.getByRole('dialog', { name: 'Arrivals and departures' })
  await expect(d.getByRole('heading', { name: 'Sat 23 Jan' })).toBeVisible()
  await expect(d.getByText('Arrives · BA 5 · NRT')).toBeVisible()
  await expect(d.getByText(/^No travel added yet: \S/)).toBeVisible()
  await d.getByRole('button', { name: 'Share' }).click()
  await expect(sheet(page).getByLabel('Message')).toHaveValue(/09:15 Pat Participant arrives, BA 5, NRT[\s\S]*Not on here yet\? Add yours and it'll show up:\nhttp\S+$/)
})

test('replies and places: the switch first, and fewer places than people going is said', async ({ page, mock }) => {
  await signIn(page, mock)
  await page.goto(`${T}/people`)
  await page.getByRole('button', { name: /^Replies and places/ }).click()
  const d = page.getByRole('dialog', { name: 'Replies and places' })
  await expect(d.getByRole('switch', { name: "Ask people if they're coming" })).toBeVisible()
  await expect(d.getByLabel(/^Rough cost/)).toHaveCount(0)
  await d.getByLabel('Places (optional)').fill('2')
  await expect(d.getByText('3 people are already going. Nobody is removed, but anyone new goes on the waitlist.')).toBeVisible()
  // Another organiser sets the reply-by date meanwhile: it is shown, and saving does not put the old one back.
  trip(mock).confirmation_deadline = '2027-03-04T23:59:59.999Z'
  await page.evaluate(() => {
    window.dispatchEvent(new Event('offline'))
    window.dispatchEvent(new Event('online'))
  })
  await expect(d.getByText(/Somebody else changed these settings/)).toBeVisible()
  await expect(d.getByLabel('Reply by (optional)')).toHaveValue('2027-03-04')
  await d.getByRole('button', { name: 'Save anyway' }).click()
  await expect.poll(() => mock.writesTo('rest/trips').length).toBe(1)
  expect(mock.writesTo('rest/trips')[0].body.capacity_limit).toBe(2)
  expect(mock.writesTo('rest/trips')[0].body).not.toHaveProperty('confirmation_deadline')
})

test('with replies off the invite sheet says so and offers to ask', async ({ page, mock }) => {
  await signIn(page, mock)
  trip(mock).confirmation_enabled = false
  await page.goto(`${T}/people`)
  await page.getByRole('button', { name: /^Invite someone/ }).click()
  await expect(sheet(page).getByText("Anyone with this link can join the trip. You aren't asking if people are coming.")).toBeVisible()
  await expect(sheet(page).getByText(/say if they/)).toHaveCount(0)
  await sheet(page).getByRole('button', { name: "Ask if they're coming" }).click()
  await expect(page.getByRole('dialog', { name: 'Replies and places' })).toBeVisible()
})

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [390, 320]) {
    test(`the new sheets fit ${width}px, ${scheme}`, async ({ page, mock }) => {
      await page.setViewportSize({ width, height: 800 })
      await page.emulateMedia({ colorScheme: scheme })
      await signIn(page, mock)
      travel(mock, ID.pat, 'arrival', '2027-01-23', '09:15:00', { airport_code: 'NRT', flight_ref: 'BA 5' })
      await page.goto(`${T}/people`)
      for (const [row, inside] of [[/^Arrivals and departures/, null], ['Pat Participant', null], [/^Replies and places/, 'More'], [/^Change my reply/, "Can't make it: cancel my place"]] as const) {
        await (typeof row === 'string' ? page.getByTestId('person-row').filter({ hasText: row }) : page.getByRole('button', { name: row })).click()
        if (inside) await sheet(page).getByRole('button', { name: inside, exact: true }).click()
        await expect.poll(() => fits(page)).toEqual({ sideways: 0, small: [] })
        await page.goto(`${T}/people`)
      }
      offered(mock)
      member(mock, ID.olive).confirmation_status = 'waitlist'
      member(mock, ID.olive).waitlist_offer_expires_at = new Date(Date.now() + 3_600_000).toISOString()
      await page.goto(`${T}/people`)
      await page.getByRole('button', { name: /^A place is offered to you/ }).click()
      await expect.poll(() => fits(page)).toEqual({ sideways: 0, small: [] })
      await sheet(page).getByRole('button', { name: 'Close' }).click()
      member(mock, ID.olive).confirmation_status = 'pending'
      trip(mock).capacity_limit = 10
      await page.goto(`${T}/people`)
      await page.getByTestId('people-reply').getByRole('button', { name: 'Not sure yet' }).click()
      await sheet(page).getByRole('button', { name: 'A date' }).click()
      await sheet(page).getByRole('button', { name: 'Someone else' }).click()
      await expect.poll(() => fits(page)).toEqual({ sideways: 0, small: [] })
    })
  }
}
