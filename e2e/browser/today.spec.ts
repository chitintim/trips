/** Today in its five situations: what comes first, one filled button at most, ticking with Undo, and the reply releasing the to-dos. */
import type { Page } from '@playwright/test'
import { test, expect, signIn, duringTrip, ID, day } from '../support/test'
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
  await expect(today(page).getByRole('button', { name: /Shared to-dos/ })).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'What it might cost' })).toBeVisible()
  await expect(page.getByTestId('today-todo')).toHaveCount(0)
  await expect(today(page).getByText(/overdue/i)).toHaveCount(0)
  await expect(today(page).getByText(/You're not going/)).toHaveCount(0)
  expect(await filled(page)).toEqual(["I'm in"])
  await fits(page)

  await card.getByRole('button', { name: "I'm in" }).click()
  // From Today, "I'm in" opens straight at what it means.
  const sheet = page.getByRole('dialog').last()
  await sheet.getByRole('checkbox', { name: /I'm in/ }).check()
  await sheet.getByRole('button', { name: "I'm in" }).click()
  await expect(card).toHaveCount(0)
  // No reload: the held to-dos are on the page.
  await expect(todos(page).getByRole('checkbox', { name: 'Mark done: Bring your passport details' })).toBeVisible()
  await expect(todos(page).getByText(/was due/i)).toBeVisible()
  expect(problems.pageErrors).toEqual([])
})

test('not replied, place free: why to answer, the reply-by date in words, the places, and the organiser’s link before answering', async ({ page, mock }) => {
  await signIn(page, mock, 'nora')
  Object.assign(planTrip(mock), { capacity_limit: 10, full_cost_link: 'https://docs.example.com/costs' })
  await page.goto(T)
  const card = page.getByTestId('are-you-coming-card')
  await expect(card).toContainText('Your reply helps the organiser plan.')
  await expect(card.getByText(/^Reply by \w{3} \d+ \w{3} · \d+\sdays left$/)).toBeVisible()
  await expect(card).toContainText('3 of 10 places taken · 1 on the waitlist')
  // The same words on the reply-by row under "Who's coming".
  await expect(today(page).getByText(/^Reply by \w{3} \d+ \w{3} · \d+\sdays left$/)).toHaveCount(2)
  const link = today(page).getByRole('region', { name: 'What it might cost' }).getByRole('link', { name: 'Organiser’s link: docs.example.com' })
  await expect(link).toHaveAttribute('href', 'https://docs.example.com/costs')
  await expect(link).toHaveAttribute('target', '_blank')
  await expect(today(page).getByText(/d left/)).toHaveCount(0)
  expect(await filled(page)).toEqual(["I'm in"])
  await fits(page)
})

test('not replied on a full trip: "I’d still like to come" is the one filled button, with the places under the notice', async ({ page, mock }) => {
  await signIn(page, mock, 'nora')
  planTrip(mock).capacity_limit = 3
  await page.goto(T)
  const notice = page.getByTestId('rsvp-standing-card')
  await expect(notice).toContainText('Alpine Planning is full')
  await expect(notice).toContainText('3 of 3 places taken · 1 on the waitlist')
  await expect(page.getByTestId('are-you-coming-card')).toHaveCount(0)
  expect(await filled(page)).toEqual(["I'd still like to come"])
  await fits(page)
})

test('not replied, a freed place held for the waitlist: nothing is filled', async ({ page, mock }) => {
  await signIn(page, mock, 'nora')
  planTrip(mock).capacity_limit = 4
  mock.db.trip_participants.find((p) => p.trip_id === ID.tripPlan && p.user_id === ID.gina)!.confirmation_status = 'waitlist'
  await page.goto(T)
  await expect(page.getByTestId('rsvp-standing-card').getByRole('button', { name: "Can't make it" })).toBeVisible()
  expect(await filled(page)).toEqual([])
})

test('not replied with nothing waiting: Shared to-dos is still one tap away', async ({ page, mock }) => {
  await signIn(page, mock, 'nora')
  planTrip(mock).capacity_limit = 3
  // Nothing is asked of Nora: no question, and the only to-do is somebody else's.
  Object.assign(mock.db, { planning_sections: [], options: [], option_votes: [] })
  Object.assign(mock.db.trip_actions[0], { assigned_to: ID.pat, who_mode: 'one' })
  await page.goto(T)
  const row = today(page).getByRole('button', { name: 'Shared to-dos (1 open)' })
  await expect(row).toBeVisible()
  await expect(today(page).getByRole('button', { name: /waiting/ })).toHaveCount(0)
  await row.click()
  await expect(page.getByRole('dialog')).toContainText('Bring your passport details')
})

test('coming: questions on one button, tick a to-do and undo it', async ({ page, mock, problems }) => {
  await signIn(page, mock, 'participant')
  // Their own to-do: the mock does not join the completions of an "everyone" one back on.
  Object.assign(mock.db.trip_actions[0], { assigned_to: ID.pat, who_mode: 'one' })
  await page.goto(T)
  const tick = todos(page).getByRole('checkbox', { name: 'Mark done: Bring your passport details' })
  await expect(tick).toBeVisible()
  expect(await filled(page)).toEqual([expect.stringMatching(/^Answer \d+ questions?$/)])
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
  // The same words as on Bookings, and first because it is due within 3 days.
  await expect(organising.getByRole('button').first()).toContainText(/free cancellation ends.*19\shours left|free cancellation ends.*20\shours left/)
  await expect(organising.getByRole('button', { name: /Organiser tools/ })).toBeVisible()
  await expect(today(page).getByText(/to-dos in all/)).toHaveCount(0)
  expect((await filled(page)).length).toBeLessThanOrEqual(1)

  // What "Your to-dos" counts (the first card's included) and the organiser's to-do rows are the tab's number.
  const card = Number(await page.getByTestId('where-you-stand').getAttribute('data-todo-count'))
  const heading = today(page).getByRole('heading', { name: /^Your to-dos/ })
  const mine = (await heading.count()) ? Number((await heading.innerText()).match(/\d+/)?.[0] ?? 0) : 0
  const orgRows = await organising.getByRole('button', { name: /^(Decide|Book|Invite|Ask the group|Freeze|Close answers|Tie|A place is free)/ }).count()
  const jobInCard = (await page.getByTestId('where-you-stand').getAttribute('data-next')) === 'organiser' ? card : 0
  const total = (mine || card - jobInCard) + jobInCard + orgRows
  if (total > 0) await expect(page.getByRole('button', { name: new RegExp(`\\b${total} to-dos?\\b`) }).filter({ visible: true }).first()).toBeVisible()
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

test('on the trip: the day bar under "Day 2 of 8", and the order: now and next, money, to-dos, notes, cost', async ({ page, mock }) => {
  await duringTrip(page, mock)
  await signIn(page, mock, 'participant')
  await page.goto(T)
  const bar = page.getByTestId('trip-top').locator('[role="progressbar"]')
  // Today is shown in one piece: nothing is measured before it is.
  await expect(bar).toBeVisible()
  await expect(bar).toHaveAttribute('aria-valuenow', '2')
  await expect(bar).toHaveAttribute('aria-valuemax', '8')
  await expect(bar.locator('xpath=..')).toHaveAttribute('aria-hidden', 'true')
  expect((await bar.boundingBox())!.width).toBeGreaterThan(100)
  const cost = today(page).getByRole('region', { name: 'Your cost' })
  await expect(cost).toContainText('Your part of what’s been logged.')
  await expect(cost.getByRole('button', { name: 'What’s in it' })).toHaveAttribute('aria-expanded', 'true')
  const headings = await today(page).getByRole('heading', { level: 2 }).allInnerTexts()
  const order = ['Now and next', 'Money', 'Your to-dos', 'Latest note', 'Your cost'].map((h) => headings.findIndex((x) => x.startsWith(h))).filter((i) => i >= 0)
  expect(order).toEqual([...order].sort((a, b) => a - b))
  await expect(today(page).getByRole('region', { name: 'Where you stand' })).toBeVisible()
  await expect(today(page).getByRole('region', { name: 'Money' })).toContainText(/You owe £[\d,.]+ to Olive|All square|You're owed/)
  await fits(page)
})

test('finished and square: one statement, and no "You’re all set" beside it', async ({ page, mock }) => {
  await signIn(page, mock, 'participant')
  await page.goto(DONE)
  const card = page.getByTestId('settle-status-card')
  await expect(card).toContainText('All square')
  await expect(card).toContainText('Nothing here needs you any more.')
  await page.waitForLoadState('networkidle')
  await expect(today(page).getByText('You\'re all set')).toHaveCount(0)
})

test('latest note: how many there are, a composer with no types, and a long address wraps without cutting words', async ({ page, mock }) => {
  await signIn(page, mock, 'participant')
  const address = `https://example.com/${'b'.repeat(70)}`
  const contents = ['One', 'Two', 'Three', `Read [the very comprehensive accommodation handbook](https://example.com/handbook) and ${address}`]
  contents.forEach((content, i) =>
    mock.db.trip_notes.push({ id: `00000000-0000-4000-8000-00000000990${i}`, trip_id: ID.tripPlan, user_id: ID.olive, note_type: 'note', content, created_at: new Date(Date.now() - (9 - i) * 1000).toISOString(), updated_at: new Date().toISOString() })
  )
  await page.setViewportSize({ width: 320, height: 700 })
  await page.goto(T)
  const note = today(page).getByRole('region', { name: 'Latest note' })
  await expect(note.getByRole('button', { name: 'All notes (4)' })).toBeVisible()
  // Polled: each redraw of the note puts new elements in place of its links (components/ui/Markdown), and one found just before is by then
  // off the page, where every computed style reads "".
  await expect.poll(() => note.getByRole('link').evaluateAll((as) => as.map((a) => getComputedStyle(a).wordBreak))).toEqual(['normal', 'normal'])
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
  await note.getByRole('button', { name: 'Post a note' }).click()
  await expect(page.getByRole('dialog').getByRole('checkbox', { name: 'Keep at the top' })).not.toBeChecked()
  await expect(page.getByRole('dialog').getByText('Type', { exact: true })).toHaveCount(0)
})

test('bookings: a pending one says so, with or without a free-cancellation date', async ({ page, mock }) => {
  await signIn(page, mock, 'participant')
  mock.db.bookings.push({ id: ID.booking, trip_id: ID.tripPlan, title: 'Lodge by the lifts', status: 'pending', booked_by: ID.olive, cancellation_deadline: new Date(Date.now() + 49 * 3_600_000).toISOString(), option_id: null, amount: null, currency: 'GBP', created_at: new Date().toISOString() })
  await page.goto(T)
  await expect(today(page).getByRole('region', { name: 'Bookings' })).toContainText(/Not confirmed yet · Free cancellation: 2/)
})

test('time left is written in words: no "d left" on Today', async ({ page, mock }) => {
  await signIn(page, mock, 'participant')
  mock.db.bookings.push({ id: ID.booking, trip_id: ID.tripPlan, title: 'Lodge by the lifts', status: 'pending', booked_by: ID.olive, cancellation_deadline: new Date(Date.now() + 49 * 3_600_000).toISOString(), option_id: null, amount: null, currency: 'GBP', created_at: new Date().toISOString() })
  await page.goto(T)
  await expect(today(page).getByRole('region', { name: 'Bookings' })).toContainText('2 days left')
  await expect(today(page).getByText(/d left/)).toHaveCount(0)
})

test('a new trip’s first question carries the question icon, "Organiser tools" the gear', async ({ page, mock }) => {
  await signIn(page, mock, 'organiser')
  Object.assign(mock.db, { planning_sections: [], options: [], option_votes: [] })
  await page.goto(T)
  const organising = today(page).getByRole('region', { name: /^Organising/ })
  // While the setup list is up, the first question is a row of that list, and not a second time under Organising.
  const setUp = today(page).getByRole('region', { name: 'Set up the trip' })
  await expect(setUp.getByRole('button', { name: /first question/i }).locator('svg').first()).not.toHaveClass(/lucide-settings/)
  await expect(organising.getByRole('button', { name: /first question/i })).toHaveCount(0)
  await expect(organising.getByRole('button', { name: /Organiser tools/ }).locator('svg').first()).toHaveClass(/lucide-settings/)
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

for (const [name, capacity, held, words] of [
  ['free places', 10, false, '3 of 10 places taken · 1 on the waitlist'],
  ['full', 3, false, '3 of 3 places taken · 1 on the waitlist'],
  ['a place held', 4, false, '3 of 4 places taken · 1 on the waitlist · a free place is held for the waitlist'],
] as const) {
  test(`places, ${name}: Today and People say the same sentence`, async ({ page, mock }) => {
    if (held) mock.db.trip_participants.find((p) => p.trip_id === ID.tripPlan && p.user_id === ID.gina)!.confirmation_status = 'waitlist'
    await signIn(page, mock, 'participant')
    Object.assign(planTrip(mock), { status: 'confirming_participants', capacity_limit: capacity })
    await page.goto(T)
    // "Full · " is added by placesLine itself (another package), so the sentence is matched from its count.
    await expect(today(page).getByRole('region', { name: "Who's coming" })).toContainText(words)
    await expect(today(page).getByText(/places? left/)).toHaveCount(0)
    await page.goto(`${T}/people`)
    await expect(page.getByText(words).first()).toBeVisible()
  })
}

for (const [count, open] of [[3, 'true'], [5, 'false']] as const) {
  test(`planned cost with ${count} priced lines: ${open === 'true' ? 'open' : 'closed'}, each with its amount`, async ({ page, mock }) => {
    const section = mock.db.planning_sections[0]
    const option = mock.db.options[0]
    const id = (n: number) => `00000000-0000-4000-8000-00000000${n}`
    mock.db.planning_sections = Array.from({ length: count }, (_, i) => ({ ...section, id: id(3500 + i), title: `Priced thing ${i + 1}`, order_index: i }))
    mock.db.options = Array.from({ length: count }, (_, i) => ({ ...option, id: id(3600 + i), section_id: id(3500 + i) }))
    mock.db.option_votes = []
    await signIn(page, mock, 'participant')
    await page.goto(T)
    const cost = today(page).getByRole('region', { name: 'Your cost' })
    const toggle = cost.getByRole('button', { name: 'What’s in it' })
    await expect(toggle).toHaveAttribute('aria-expanded', open)
    if (open === 'false') await toggle.click()
    for (let i = 1; i <= count; i++) await expect(cost.locator('[data-row]').filter({ hasText: `Priced thing ${i}` })).toContainText('£120')
  })
}

for (const width of [390, 320]) {
  for (const colorScheme of ['light', 'dark'] as const) {
    test(`nothing waiting at ${width}px, ${colorScheme}: the first card says so, and promises an email only with reminders on`, async ({ page, mock }) => {
      Object.assign(mock.db, { planning_sections: [], options: [], option_votes: [], trip_actions: [], trip_checklists: [], expenses: [], expense_splits: [], expense_line_items: [], expense_allocation_links: [] })
      // Far enough off that nobody is asked for travel times yet.
      Object.assign(planTrip(mock), { status: 'confirming_participants', start_date: day(400), end_date: day(407) })
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      await page.setViewportSize({ width, height: 700 })
      await signIn(page, mock, 'participant')
      await page.goto(T)
      const card = page.getByTestId('where-you-stand')
      await expect(card).toContainText("You're going")
      await expect(card.getByText('Nothing needs you right now.', { exact: true })).toBeVisible()
      await expect(today(page)).not.toContainText("We'll email you")
      await expect(today(page)).not.toContainText("You're all set")
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
      planTrip(mock).chase_settings = { enabled: true }
      await page.reload()
      await expect(card).toContainText("We'll email you if that changes.")
    })
  }
}

test('finished and square: the one statement also says that an email will follow, with reminders on', async ({ page, mock }) => {
  mock.db.trips.find((t) => t.id === ID.tripDone)!.chase_settings = { enabled: true }
  await signIn(page, mock, 'participant')
  await page.goto(DONE)
  await expect(page.getByTestId('settle-status-card')).toContainText("We'll email you if that changes.")
})

test('a note and the organiser’s message never show a full address', async ({ page, mock }) => {
  await signIn(page, mock, 'participant')
  const address = 'https://example.test/villa-welcome-pack'
  mock.db.trip_notes.push({ id: '00000000-0000-4000-8000-000000009911', trip_id: ID.tripPlan, user_id: ID.olive, note_type: 'note', content: `Read this first ${address}`, created_at: new Date().toISOString(), updated_at: new Date().toISOString() })
  Object.assign(planTrip(mock), { status: 'confirming_participants', confirmation_message: `Costs are at ${address}` })
  await page.goto(T)
  for (const region of ['Latest note', 'From the organiser']) {
    const block = today(page).getByRole('region', { name: region })
    await expect(block.getByRole('link', { name: 'example.test', exact: true })).toHaveAttribute('href', address)
    await expect(block).not.toContainText('https://')
  }
})
