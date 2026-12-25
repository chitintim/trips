/* eslint-disable @typescript-eslint/no-explicit-any -- loosely typed test data */
/** Fix round 2: a saved copy stays when a refresh fails, the offer's two clocks and its "take it back" step, and a few new words. */
import type { Locator, Page } from '@playwright/test'
import type { MockBackend } from '../support/mock'
import { test, expect, signIn, ID, day } from '../support/test'

const T = `/${ID.tripPlan}`
const named = (page: Page, name: string | RegExp) => page.getByRole('dialog', { name })
const trip = (mock: MockBackend) => mock.db.trips.find((t: any) => t.id === ID.tripPlan) as any
const member = (mock: MockBackend, id: string) => mock.db.trip_participants.find((p: any) => p.trip_id === ID.tripPlan && p.user_id === id) as any
function offered(mock: MockBackend, who: string, hours = 30) {
  trip(mock).capacity_limit = 3
  Object.assign(member(mock, who), { confirmation_status: 'waitlist', waitlist_offer_expires_at: new Date(Date.now() + hours * 3_600_000).toISOString() })
}

/** Every read fails from now on, the connection "returns", and the app reads everything on screen again. */
async function refreshFails(page: Page, mock: MockBackend) {
  let refused = 0
  mock.override({
    match: (target) => {
      const read = /^(rest|rpc)\//.test(target)
      if (read) refused++
      return read
    },
    status: 500,
    body: { message: 'no' },
  })
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await expect.poll(() => refused).toBeGreaterThan(0)
  // one retry, about a second later, then the queries say they have failed
  await page.waitForTimeout(2500)
}

async function stays(page: Page, mock: MockBackend, shown: () => Locator, failure: RegExp) {
  await expect(shown()).toBeVisible()
  await refreshFails(page, mock)
  await expect(page.getByText(failure)).toHaveCount(0)
  await expect(shown()).toBeVisible()
}

test.describe('a saved copy stays when the refresh fails', () => {
  test('Your trips', async ({ page, mock }) => {
    await signIn(page, mock)
    await page.goto('/')
    await stays(page, mock, () => page.getByTestId('trip-card').first(), /Couldn't load your trips/)
  })

  test('People', async ({ page, mock }) => {
    await signIn(page, mock)
    await page.goto(`${T}/people`)
    await stays(page, mock, () => page.getByTestId('person-row').first(), /Couldn't load this trip's people/)
  })

  for (const [view, failure] of [
    ['Waiting on', /Couldn't load (Organiser tools|who you're waiting on)/],
    ['Bookings', /Couldn't load (Organiser tools|the bookings)/],
    ['Activity', /Couldn't load (Organiser tools|the activity)/],
    ['Emails', /Couldn't load (Organiser tools|the emails)/],
  ] as const) {
    test(`Organiser tools, ${view}`, async ({ page, mock }) => {
      mock.db.activity_feed ??= []
      mock.db.activity_feed.push({ id: 'a1', trip_id: ID.tripPlan, actor: ID.olive, verb: 'vote_cast', entity: null, metadata: null, created_at: new Date().toISOString() })
      await signIn(page, mock)
      await page.goto(`${T}?tab=console`)
      const tools = named(page, 'Organiser tools')
      await tools.getByRole('button', { name: view }).or(tools.getByRole('radio', { name: view })).or(tools.getByRole('tab', { name: view })).first().click()
      await page.waitForTimeout(500)
      const before = await tools.innerText()
      await refreshFails(page, mock)
      await expect(page.getByText(failure)).toHaveCount(0)
      expect((await tools.innerText()).length).toBeGreaterThan(before.length / 2)
    })
  }

  test('the invite link', async ({ page, mock }) => {
    mock.db.invitations.push({ id: 'inv-1', trip_id: ID.tripPlan, code: 'LIVECODE', created_by: ID.olive, created_by_name: 'Olive', created_at: new Date().toISOString(), expires_at: new Date(Date.now() + 86_400_000).toISOString(), max_uses: 30, current_uses: 0, revoked_at: null, multi_use: true, state: 'live' })
    await signIn(page, mock)
    await page.goto(`${T}/people`)
    await page.getByRole('button', { name: /^Invite someone/ }).click()
    await stays(page, mock, () => page.getByTestId('invite-link-url'), /couldn.t load the invite links/i)
  })
})

test('Today’s "Take the place" opens a step that says by when, on both clocks', async ({ page, mock }) => {
  offered(mock, ID.nora)
  await signIn(page, mock, 'nora')
  await page.goto(T)
  await page.getByRole('button', { name: 'Take the place' }).first().click()
  await expect(named(page, 'Take the place').getByText(/^The place is yours if you say by \w{3} \d{1,2} \w{3}.*\d\d:\d\d.*\.$/)).toBeVisible()
})

test('taking an offer back asks first, and writes once', async ({ page, mock }) => {
  offered(mock, ID.wanda)
  await signIn(page, mock)
  await page.goto(`${T}/people`)
  await page.getByRole('button', { name: 'Withdraw offer' }).click()
  const step = named(page, 'Take the offer back from Wanda?')
  await expect(step.getByText("They may have had an email about it, so it's kind to tell them yourself. They stay on the waitlist.")).toBeVisible()
  await step.getByRole('button', { name: 'Leave it' }).click()
  await expect(step).toHaveCount(0)
  expect(mock.writesTo('rpc/withdraw_waitlist_offer')).toHaveLength(0)
  await page.getByRole('button', { name: 'Withdraw offer' }).click()
  await step.getByRole('button', { name: 'Take it back' }).click()
  await expect(page.getByText('Offer to Wanda taken back')).toBeVisible()
  expect(mock.writesTo('rpc/withdraw_waitlist_offer')).toHaveLength(1)
})

test('they accept while the organiser is in that step: nothing is taken back', async ({ page, mock }) => {
  offered(mock, ID.wanda)
  await signIn(page, mock)
  await page.goto(`${T}/people`)
  await page.getByRole('button', { name: 'Withdraw offer' }).click()
  const step = named(page, 'Take the offer back from Wanda?')
  Object.assign(member(mock, ID.wanda), { confirmation_status: 'confirmed', waitlist_offer_expires_at: null })
  await step.getByRole('button', { name: 'Take it back' }).click()
  await expect(step).toHaveCount(0)
  await expect(page.getByText("They've just taken the place, so there's nothing to take back.")).toHaveCount(1)
  expect(mock.writesTo('rpc/withdraw_waitlist_offer')).toHaveLength(0)
})

test('the box that makes a trip public says what that shows', async ({ page, mock }) => {
  await signIn(page, mock)
  await page.goto(T)
  await page.getByRole('button', { name: 'Trip menu' }).filter({ visible: true }).first().click()
  await named(page, 'Trip menu').getByRole('button', { name: 'Edit trip' }).click()
  const edit = named(page, 'Edit trip')
  await expect(edit.getByRole('checkbox', { name: /^Make this trip publicly visible/ })).toBeVisible()
  await expect(edit.getByText('Other people with an account see only its name, place, dates and how many are going. They can’t open it or join from it.')).toBeVisible()
  await expect(edit.getByText(/ask to join/)).toHaveCount(0)
})

test('dates not decided: the reply sheet says so instead of the placeholder dates', async ({ page, mock }) => {
  trip(mock).chase_settings = { dates_pending: true }
  // Not sure yet, so the reply sheet opens on the three answers, where the trip is named.
  Object.assign(member(mock, ID.pat), { confirmation_status: 'interested' })
  await signIn(page, mock, 'participant')
  await page.goto(`${T}/people`)
  await page.getByRole('button', { name: /^Change my reply/ }).click()
  await expect(page.getByRole('dialog').getByText(/Alpine Planning\. The dates aren't decided yet\. You can change your reply once they are\./)).toBeVisible()
})

test('moved dates: one sheet says nobody has been told, with no toast over it', async ({ page, mock }) => {
  await signIn(page, mock)
  await page.goto(T)
  await page.getByRole('button', { name: 'Trip menu' }).filter({ visible: true }).first().click()
  await named(page, 'Trip menu').getByRole('button', { name: 'Edit trip' }).click()
  const edit = named(page, 'Edit trip')
  await edit.getByLabel(/^Start date/).fill(day(67))
  await edit.getByLabel(/^End date/).fill(day(74))
  await edit.getByRole('button', { name: 'Save changes' }).click()
  await named(page, 'Move the trip?').getByRole('button', { name: 'Move the trip' }).click()
  const tell = named(page, 'Tell the group')
  await expect(tell.getByText('Dates changed. Nobody has been told yet.')).toBeVisible()
  await expect(tell.getByRole('textbox', { name: 'Message' })).toHaveValue(/ is now .+ instead of [\s\S]+\nhttp\S+$/)
  await expect(page.getByText('Trip updated')).toHaveCount(0)
})

test('"Admin" with something wrong carries a shape of 20px, not a dot', async ({ page, mock }) => {
  await signIn(page, mock)
  await page.goto('/')
  const icon = page.getByRole('link', { name: 'Admin, something needs a look' }).locator('svg')
  await expect(icon).toBeVisible()
  expect((await icon.boundingBox())!.width).toBe(20)
})
