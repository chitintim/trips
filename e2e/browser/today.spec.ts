/** Today in its five situations: what comes first, one filled button at most, ticking with Undo, and the reply releasing the to-dos. */
import type { Page } from '@playwright/test'
import { test, expect, signIn, ID, day } from '../support/test'
import type { MockBackend } from '../support/mock'

const T = `/${ID.tripPlan}`
const DONE = `/${ID.tripDone}`
const today = (page: Page) => page.getByTestId('trip-top').locator('xpath=..')
const todos = (page: Page) => page.getByRole('region', { name: 'Your to-dos' })
const planTrip = (mock: MockBackend) => mock.db.trips.find((t) => t.id === ID.tripPlan)!

/** The visible controls on Today painted in the action colour, by their words. A tick box is not a button. */
async function filled(page: Page): Promise<string[]> {
  await page.waitForLoadState('networkidle')
  return today(page).evaluate((root) => {
    const probe = document.createElement('span')
    probe.style.backgroundColor = 'var(--action)'
    document.body.append(probe)
    const action = getComputedStyle(probe).backgroundColor
    probe.remove()
    return [...root.querySelectorAll<HTMLElement>('button, a')]
      .filter((el) => el.offsetParent !== null && getComputedStyle(el).backgroundColor === action)
      .map((el) => el.innerText.trim())
  })
}

/** Nothing under 44px (links in text aside) and nothing sticking out sideways, at the narrowest phone. */
async function fits(page: Page) {
  await page.setViewportSize({ width: 320, height: 700 })
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
  const small = await today(page).evaluate((root) =>
    [...root.querySelectorAll<HTMLElement>('button, a[href]')]
      .filter((el) => el.offsetParent !== null && !el.closest('p'))
      .map((el) => ({ what: el.innerText || el.getAttribute('aria-label'), box: el.getBoundingClientRect() }))
      .filter(({ box }) => box.width < 43.5 || box.height < 43.5)
      .map(({ what, box }) => `${what} ${Math.round(box.width)}x${Math.round(box.height)}`)
  )
  expect(small).toEqual([])
}

test('not replied: the question first, the to-dos waiting in one line, and they appear after the reply', async ({ page, mock, problems }) => {
  await signIn(page, mock, 'nora')
  planTrip(mock).capacity_limit = 10
  mock.db.trip_actions[0].due_date = day(-3)
  await page.goto(T)
  const card = page.getByTestId('are-you-coming-card')
  await expect(card).toBeVisible()
  await expect(today(page).getByRole('button', { name: /to-dos? (is|are) waiting/ })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'What it might cost' })).toBeVisible()
  await expect(page.getByTestId('today-todo')).toHaveCount(0)
  await expect(today(page).getByText(/overdue/i)).toHaveCount(0)
  await expect(today(page).getByText(/You're not going/)).toHaveCount(0)
  expect(await filled(page)).toEqual(["I'm in"])
  await fits(page)

  await card.getByRole('button', { name: "I'm in" }).click()
  const sheet = page.getByRole('dialog').last()
  await sheet.getByRole('button', { name: 'Next' }).click()
  await sheet.getByRole('checkbox', { name: /I'm in/ }).check()
  await sheet.getByRole('button', { name: "I'm in" }).click()
  await expect(card).toHaveCount(0)
  // No reload: the held to-dos are on the page.
  await expect(todos(page).getByRole('checkbox', { name: 'Mark done: Bring your passport details' })).toBeVisible()
  await expect(todos(page).getByText(/overdue/i)).toBeVisible()
  expect(problems.pageErrors).toEqual([])
})

test('not replied on a full trip: the standing notice, and no filled button', async ({ page, mock }) => {
  await signIn(page, mock, 'nora')
  planTrip(mock).capacity_limit = 3
  await page.goto(T)
  await expect(page.getByTestId('rsvp-standing-card')).toContainText('Alpine Planning is full')
  await expect(page.getByTestId('are-you-coming-card')).toHaveCount(0)
  expect(await filled(page)).toEqual([])
})

test('coming: questions on one button, tick a to-do and undo it', async ({ page, mock, problems }) => {
  await signIn(page, mock, 'participant')
  // Their own to-do: the mock does not join the completions of an "everyone" one back on.
  Object.assign(mock.db.trip_actions[0], { assigned_to: ID.pat, who_mode: 'one' })
  await page.goto(T)
  const tick = todos(page).getByRole('checkbox', { name: 'Mark done: Bring your passport details' })
  await expect(tick).toBeVisible()
  expect(await filled(page)).toEqual([expect.stringMatching(/^Answer( all \(\d+\))?$/)])
  await expect(page.getByRole('heading', { name: 'Organising' })).toHaveCount(0)
  await fits(page)

  await tick.click()
  await expect(tick).toHaveCount(0)
  await expect.poll(() => mock.writesTo('rest/trip_actions').length).toBe(1)
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(tick).toBeVisible()
  await expect(tick).not.toBeChecked()
  await expect.poll(() => mock.writesTo('rest/trip_actions').length).toBe(2)
  expect(problems.pageErrors).toEqual([])
})

test('organiser: own to-dos, then the Organising list, and the two counts add up to the trip’s', async ({ page, mock }) => {
  await signIn(page, mock, 'organiser')
  mock.db.bookings.push({
    id: ID.booking,
    trip_id: ID.tripPlan,
    title: 'Lodge by the lifts',
    status: 'confirmed',
    booked_by: ID.olive,
    cancellation_deadline: new Date(Date.now() + 20 * 3_600_000).toISOString(),
    option_id: null,
    amount: null,
    currency: 'GBP',
    created_at: new Date().toISOString(),
  })
  await page.goto(T)
  const organising = today(page).getByRole('region', { name: /^Organising/ })
  await expect(organising.getByRole('button', { name: /free cancellation ends/ })).toContainText('1 day left')
  await expect(organising.getByRole('button', { name: /Organiser tools/ })).toBeVisible()
  expect((await filled(page)).length).toBeLessThanOrEqual(1)

  const number = async (name: RegExp) => {
    const heading = today(page).getByRole('heading', { name })
    return (await heading.count()) ? Number((await heading.innerText()).match(/\d+/)?.[0] ?? 0) : 0
  }
  const total = (await number(/^Your to-dos/)) + (await number(/^Organising/))
  const shown = page.getByRole('button', { name: new RegExp(`\\b${total} to-dos?\\b`) })
  if (total > 0) await expect(shown.filter({ visible: true }).first()).toBeVisible()
  await fits(page)

  await organising.getByRole('button', { name: /Waiting on \d+/ }).click()
  await expect(page.getByRole('dialog', { name: 'Organiser tools' })).toBeVisible()
})

test('on the trip: now and next, then Add expense as the one filled button', async ({ page, mock }) => {
  await signIn(page, mock, 'participant')
  Object.assign(planTrip(mock), { start_date: day(-1), end_date: day(6) })
  Object.assign(mock.db.trip_timeline_events[0], { event_date: day(1), title: 'First lifts' })
  await page.goto(T)
  await expect(page.getByTestId('trip-top')).toContainText('Day 2 of 8')
  await expect(page.getByRole('heading', { name: 'Now and next' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Directions to Heathrow' })).toBeVisible()
  expect(await filled(page)).toEqual(['Add expense'])
  await fits(page)
})

test('after it: what you owe, once, with Settle up', async ({ page, mock }) => {
  await signIn(page, mock, 'participant')
  const done = mock.db.trips.find((t) => t.id === ID.tripDone)!
  Object.assign(done, { settlement_snapshot: null, settlement_snapshot_at: null, settlement_snapshot_by: null })
  const old = mock.db.expenses.find((e) => e.id === ID.expOld)!
  Object.assign(old, { amount: 445, base_currency_amount: 445 })
  for (const s of mock.db.expense_splits.filter((x) => x.expense_id === ID.expOld)) Object.assign(s, { amount: 222.5, base_currency_amount: 222.5 })
  await page.goto(DONE)
  const owe = page.getByTestId('settle-status-card')
  await expect(owe).toContainText('You owe')
  await expect(owe).toContainText('£197.50')
  await expect(page.getByRole('heading', { name: 'Looking back' })).toBeVisible()
  expect(await filled(page)).toEqual(['Settle up'])
  await expect(today(page).getByText(/£197\.50/)).toHaveCount(1)
  await fits(page)
})

test('an archived trip has nothing filled and nothing to tick', async ({ page, mock }) => {
  await signIn(page, mock, 'organiser')
  planTrip(mock).archived_at = new Date().toISOString()
  await page.goto(T)
  await expect(page.getByTestId('trip-top')).toBeVisible()
  expect(await filled(page)).toEqual([])
  await expect(today(page).getByRole('checkbox')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Post a note' })).toHaveCount(0)
})
