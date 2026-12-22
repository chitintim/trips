/** Plan > Questions: a list you can read at a glance, everything about a question in its sheet, and the one-at-a-time answer flow. */
import type { Locator, Page } from '@playwright/test'
import { test, expect, signIn, ID } from '../support/test'
import type { MockBackend } from '../support/mock'

const T = `/${ID.tripPlan}`
const Q_RANK = '00000000-0000-4000-8000-000000009001'
const RANK_OPTIONS = [
  ['00000000-0000-4000-8000-000000009011', 'Izakaya'],
  ['00000000-0000-4000-8000-000000009012', 'Barbecue'],
  ['00000000-0000-4000-8000-000000009013', 'Tasting menu'],
] as const
const LONG = 'Where should the big Saturday dinner be, the one for all of us? Rank your favourites'

const dialog = (page: Page) => page.getByRole('dialog').last()
const rows = (page: Page) => page.getByTestId('question-row')

function addRankedQuestion(mock: MockBackend) {
  mock.db.planning_sections.push({ ...mock.db.planning_sections[0], id: Q_RANK, title: LONG, voting_method: 'ranked', order_index: 2 })
  RANK_OPTIONS.forEach(([id, title], i) => mock.db.options.push({ ...mock.db.options[0], id, section_id: Q_RANK, title, order_index: i }))
}

/** Buttons drawn in the action colour. */
async function filled(scope: Locator) {
  return scope.locator('button:visible, a:visible').evaluateAll((els) => {
    const probe = document.createElement('span')
    probe.style.backgroundColor = 'var(--action)'
    document.body.append(probe)
    const action = getComputedStyle(probe).backgroundColor
    probe.remove()
    return els.filter((el) => getComputedStyle(el).backgroundColor === action).map((el) => el.textContent)
  })
}

async function openList(page: Page) {
  await page.goto(`${T}/plan`)
  await expect(rows(page).first()).toBeVisible()
}

test('the list shows a title and one line, one filled button, and no options', async ({ page, mock }) => {
  addRankedQuestion(mock)
  await signIn(page, mock)
  await openList(page)
  await expect(page.getByRole('heading', { name: 'Needs your answer' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Answer all (3)' })).toBeVisible()
  await expect(rows(page)).toHaveCount(3)
  await expect(page.getByText('Lodge by the lifts')).toHaveCount(0)
  await expect(page.getByRole('button', { name: /^Manage/ })).toHaveCount(0)
  await expect.poll(() => filled(page.locator('main'))).toEqual(['Answer all (3)'])

  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    const titles = await rows(page).locator('button span.block:first-child').evaluateAll((els) => els.map((el) => ({ width: el.getBoundingClientRect().width, cut: el.scrollWidth > el.clientWidth + 1 })))
    expect(titles.length).toBe(3)
    for (const t of titles) {
      expect(t.cut).toBe(false)
      if (width === 390) expect(t.width).toBeGreaterThanOrEqual(200)
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  }
})

test('tapping a question opens everything about it, with Manage for organisers only', async ({ page, mock, problems }) => {
  await signIn(page, mock)
  await openList(page)
  await page.getByRole('button', { name: /^Where are we staying\?/ }).click()
  const sheet = dialog(page)
  await expect(sheet.getByRole('radio', { name: /Lodge by the lifts/ })).toBeVisible()
  await expect(sheet.getByText(/^1 of \d+ answered$/)).toBeVisible()
  await expect(sheet.getByText('1 person chose this')).toBeVisible()
  await expect(sheet.getByRole('button', { name: 'Who answered what' })).toBeVisible()
  await sheet.getByRole('button', { name: 'Manage question: Where are we staying?' }).click()
  await expect(dialog(page).getByRole('button', { name: 'Decide', exact: true })).toBeVisible()
  await expect.poll(() => filled(dialog(page))).toEqual(['Decide'])
  expect(problems.pageErrors).toEqual([])
})

test('somebody who is not an organiser gets no Manage', async ({ page, mock }) => {
  await signIn(page, mock, 'participant')
  await openList(page)
  await page.getByRole('button', { name: /^Where are we staying\?/ }).click()
  await expect(dialog(page).getByRole('radio', { name: /Chalet in town/ })).toBeVisible()
  await expect(dialog(page).getByRole('button', { name: /^Manage/ })).toHaveCount(0)
})

test('one question left: Answer opens the flow and the answer is saved', async ({ page, mock }) => {
  mock.db.selections.push({ id: '00000000-0000-4000-8000-000000009101', option_id: ID.optC, user_id: ID.olive, metadata: null, selected_at: new Date().toISOString(), created_at: new Date().toISOString(), updated_at: new Date().toISOString() })
  await signIn(page, mock)
  await openList(page)
  await page.getByRole('button', { name: 'Answer', exact: true }).click()
  const flow = dialog(page)
  await expect(flow.getByText('Question 1 of 1')).toBeVisible()
  await expect(flow.getByText('Pick one', { exact: true })).toBeVisible()
  await flow.getByRole('radio', { name: /Chalet in town/ }).click()
  await expect.poll(() => mock.writesTo('rest/option_votes').length).toBeGreaterThan(0)
  await flow.getByRole('button', { name: 'Finish' }).click()
  await expect(flow.getByText("You're all caught up")).toBeVisible()
})

test('answer all: Next says what is missing, Skip moves on, and the buttons stay on screen', async ({ page, mock }) => {
  addRankedQuestion(mock)
  await signIn(page, mock)
  await openList(page)
  await page.getByRole('button', { name: 'Answer all (3)' }).click()
  const flow = dialog(page)
  await expect(flow.getByText('Question 1 of 3')).toBeVisible()
  const next = flow.getByRole('button', { name: 'Next', exact: true })
  await expect(next).toBeEnabled()
  await expect.poll(() => filled(flow)).toEqual(['Next'])
  await next.click()
  await expect(flow.getByRole('alert')).toContainText('first, or skip.')
  await expect(flow.getByText('Question 1 of 3')).toBeVisible()
  await expect(next).toBeInViewport()
  await flow.getByRole('button', { name: 'Skip for now' }).click()
  await expect(flow.getByText('Question 2 of 3')).toBeVisible()
})

test('ranking numbers the options in the order tapped, and a second tap takes one out and closes the gap', async ({ page, mock }) => {
  addRankedQuestion(mock)
  await signIn(page, mock)
  await page.goto(`${T}?open=question:${Q_RANK}`)
  const flow = dialog(page)
  await expect(flow.getByText('Tap in order, favourite first')).toBeVisible()
  const option = (name: string) => flow.getByRole('button', { name: new RegExp(`^(\\d )?${name}`) })
  await option('Barbecue').click()
  await expect(option('Barbecue')).toHaveAccessibleName(/ranked 1st/)
  await option('Izakaya').click()
  await expect(option('Izakaya')).toHaveAccessibleName(/ranked 2nd/)
  await option('Barbecue').click()
  await expect(option('Izakaya')).toHaveAccessibleName(/ranked 1st/)
  await expect(option('Barbecue')).toHaveAttribute('aria-pressed', 'false')
})

test('a link to a question already answered opens its sheet, once', async ({ page, mock }) => {
  await signIn(page, mock, 'participant')
  mock.db.option_votes.push({ id: '00000000-0000-4000-8000-000000009201', option_id: ID.optA, user_id: ID.pat, rank: null, created_at: new Date().toISOString() })
  await page.goto(`${T}?open=question:${ID.qStay}`)
  await expect(dialog(page).getByRole('radio', { name: /Lodge by the lifts/ })).toHaveAttribute('aria-checked', 'true')
  await dialog(page).getByRole('button', { name: 'Close' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.getByRole('tab', { name: /^Days/ }).or(page.getByRole('radio', { name: /^Days/ })).first().click()
  await page.getByRole('tab', { name: /^Questions/ }).or(page.getByRole('radio', { name: /^Questions/ })).first().click()
  await expect(rows(page).first()).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('while to-dos wait for the reply nothing is asked for, and a question can still be opened', async ({ page, mock }) => {
  await signIn(page, mock, 'nora')
  await page.goto(`${T}/plan`)
  await page.getByRole('tab', { name: /^Questions/ }).or(page.getByRole('radio', { name: /^Questions/ })).first().click()
  await expect(rows(page)).toHaveCount(2)
  await expect(page.getByRole('heading', { name: 'Needs your answer' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /^Answer/ })).toHaveCount(0)
  await page.getByRole('button', { name: /^Where are we staying\?/ }).click()
  await expect(dialog(page).getByRole('radio', { name: /Chalet in town/ })).toBeEnabled()
})

test('a question you owe says so, amber on the count and by the answer-by time; nothing does while to-dos are held', async ({ page, mock }) => {
  const NOW = new Date('2027-01-07T12:00:00.000Z')
  mock.clock = NOW.toISOString()
  await page.clock.setFixedTime(NOW)
  Object.assign(mock.db.trips.find((t) => t.id === ID.tripPlan)!, { start_date: '2027-03-01', end_date: '2027-03-08', confirmation_deadline: null })
  const stay = mock.db.planning_sections.find((s) => s.id === ID.qStay)!
  const dates = mock.db.planning_sections.find((s) => s.id === ID.qDates)!
  stay.vote_deadline = '2027-01-09T09:00:00.000Z'
  dates.vote_deadline = '2027-01-06T09:00:00.000Z'
  await signIn(page, mock)
  await openList(page)

  const colour = (locator: Locator) => locator.evaluate((el) => getComputedStyle(el).color)
  const token = (name: string) =>
    page.evaluate((n) => {
      const probe = document.createElement('span')
      probe.style.color = `var(${n})`
      document.body.append(probe)
      const value = getComputedStyle(probe).color
      probe.remove()
      return value
    }, name)

  const count = page.getByRole('tab', { name: /^Questions/ }).locator('[aria-label$="open"]')
  expect(await colour(count)).toBe(await token('--text-warn'))
  expect(await count.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)')
  expect(await colour(rows(page).getByText(/^answer by Sat 9 Jan/))).toBe(await token('--text-warn'))
  expect(await colour(rows(page).getByText('answer-by time has passed'))).toBe(await token('--text-danger'))

  await page.getByRole('button', { name: /^Where are we staying\?/ }).click()
  await expect(dialog(page).getByText('Needs your answer', { exact: true })).toBeVisible()
  expect(await colour(dialog(page).getByText(/^answer by Sat 9 Jan/))).toBe(await token('--text-warn'))
  await dialog(page).getByRole('radio', { name: /Chalet in town/ }).click()
  await expect(dialog(page).getByText('Needs your answer', { exact: true })).toHaveCount(0)
  expect(await colour(dialog(page).getByText(/^answer by Sat 9 Jan/))).toBe(await token('--text-muted'))
})

test('while to-dos wait for the reply there is no badge, no count and no amber', async ({ page, mock }) => {
  await signIn(page, mock, 'nora')
  await page.goto(`${T}/plan`)
  await page.getByRole('tab', { name: /^Questions/ }).click()
  await expect(page.getByRole('tab', { name: 'Questions' }).locator('[aria-label$="open"]')).toHaveCount(0)
  await page.getByRole('button', { name: /^Where are we staying\?/ }).click()
  await expect(dialog(page).getByText('Needs your answer', { exact: true })).toHaveCount(0)
})
