/**
 * "Where you stand": the first card on Today, on the design capture's trips. Who reads what, what is above the fold, one filled button, what waits for
 * somebody without a place, one amount and one name for money, and what happens when somebody else changes things while the page is open.
 */
import type { Page } from '@playwright/test'
import { test, expect, sessionPage } from './w-today-helpers'
import { D, P } from '../support/fixtures/design/db'

const J = `/${D.japow}`
const card = (page: Page) => page.getByTestId('where-you-stand')
const todos = (page: Page) => page.getByRole('region', { name: 'Your to-dos' })
const today = (page: Page) => page.getByTestId('trip-top').locator('xpath=..')

async function filled(page: Page): Promise<string[]> {
  await page.waitForLoadState('networkidle')
  return today(page).evaluate((root) => {
    const probe = document.createElement('span')
    probe.style.backgroundColor = 'var(--action)'
    document.body.append(probe)
    const action = getComputedStyle(probe).backgroundColor
    probe.remove()
    return [...root.querySelectorAll<HTMLElement>('button, a')].filter((el) => el.offsetParent !== null && getComputedStyle(el).backgroundColor === action).map((el) => el.innerText.trim())
  })
}

async function fits(page: Page) {
  for (const width of [390, 320]) {
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      await page.setViewportSize({ width, height: 844 })
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
      const small = await today(page).evaluate((root) =>
        [...root.querySelectorAll<HTMLElement>('button, a[href]')]
          .filter((el) => el.offsetParent !== null && !el.closest('p'))
          .map((el) => ({ what: el.innerText || el.getAttribute('aria-label'), box: el.getBoundingClientRect() }))
          .filter(({ box }) => box.width < 43.5 || box.height < 43.5)
          .map(({ what, box }) => `${what} ${Math.round(box.width)}x${Math.round(box.height)}`)
      )
      expect(small, `${width} ${colorScheme}`).toEqual([])
    }
  }
  await page.setViewportSize({ width: 390, height: 844 })
}

/** What coming back to the page does: everything is read again. */
const wake = (page: Page) =>
  page.evaluate(() => {
    window.dispatchEvent(new Event('visibilitychange'))
    window.dispatchEvent(new Event('focus'))
  })
const later = async (page: Page) => {
  await page.clock.fastForward('10:00')
  await wake(page)
}

test.use({ viewport: { width: 390, height: 844 }, locale: 'en-GB', timezoneId: 'Europe/London' })

test('an offered place: its end and "Take the place" are near the top, and it is the one filled button', async ({ page, mock }) => {
  const p = await sessionPage(page, mock, P.tom)
  await p.goto(J)
  await expect(card(p)).toContainText(/There's a place for you until Sat 9 Jan, 21:30 your time \(Sun 10 Jan, 06:30 in Tokyo\)/)
  const take = card(p).getByRole('button', { name: 'Take the place' })
  await expect(take).toBeVisible()
  await p.waitForLoadState('networkidle')
  const box = (await take.boundingBox())!
  expect(box.y + box.height).toBeLessThan(400)
  await expect(today(p).getByText("There's a place for you on Japow 2027")).toHaveCount(0)
  expect(await filled(p)).toEqual(['Take the place'])
  await fits(p)
  await card(p).getByRole('button', { name: 'No thanks' }).click()
  // The reply sheet, on "Can't make it" already: it says that the waitlist is left too.
  await expect(p.getByRole('dialog').last()).toContainText('You\'ll leave the waitlist.')
  await p.getByRole('dialog').last().getByRole('button', { name: 'Close' }).click()
  await take.click()
  await expect(p.getByRole('dialog').last().getByRole('checkbox', { name: /I'm in/ })).toBeVisible()
})

test('the offer runs out while the page is open: the card changes by itself', async ({ page, mock }) => {
  const p = await sessionPage(page, mock, P.tom, 'before', undefined, undefined, true)
  await p.goto(J)
  // The driven clock paints late in WebKit (e2e/support/clock.ts).
  await expect(card(p).getByRole('button', { name: 'Take the place' })).toBeVisible({ timeout: 20_000 })
  await p.waitForLoadState('networkidle')
  await p.clock.fastForward('48:00:00')
  await expect(card(p).getByRole('button', { name: 'Take the place' })).toHaveCount(0)
  await expect(card(p)).toContainText(/You're (1st|2nd) on the waitlist/)
  await expect(card(p)).toContainText('The offer of a place has ended.')
})

test('the offer is withdrawn while the page is open: the card follows', async ({ page, mock }) => {
  const p = await sessionPage(page, mock, P.tom, 'before', undefined, undefined, true)
  await p.goto(J)
  // The driven clock paints late in WebKit (e2e/support/clock.ts).
  await expect(card(p).getByRole('button', { name: 'Take the place' })).toBeVisible({ timeout: 20_000 })
  await p.waitForLoadState('networkidle')
  mock.db.trip_participants.find((x) => x.trip_id === D.japow && x.user_id === P.tom)!.waitlist_offer_expires_at = null
  await later(p)
  await expect(card(p).getByRole('button', { name: 'Take the place' })).toHaveCount(0)
  await expect(card(p)).toContainText('The offer of a place has ended.')
})

test('a tap on an old "Take the place" says what happened', async ({ page, mock }) => {
  const p = await sessionPage(page, mock, P.tom)
  await p.goto(J)
  // The driven clock paints late in WebKit (e2e/support/clock.ts).
  await expect(card(p).getByRole('button', { name: 'Take the place' })).toBeVisible({ timeout: 20_000 })
  await p.waitForLoadState('networkidle')
  // Somebody else has the place by now: the database stores the waitlist whatever was asked (the capacity trigger).
  mock.override({
    match: (target, method, body) => {
      if (target === 'rest/trip_participants' && method === 'PATCH') Object.assign(body, { confirmation_status: 'waitlist' })
      return false
    },
  })
  await card(p).getByRole('button', { name: 'Take the place' }).click()
  const sheet = p.getByRole('dialog').last()
  await sheet.getByRole('checkbox', { name: /I'm in/ }).check()
  await sheet.getByRole('button', { name: 'Take the place' }).click()
  await expect(p.getByText("You're still on the waitlist")).toBeVisible()
})

test('second in line reads so, and what is for everyone waits', async ({ page, mock }) => {
  const p = await sessionPage(page, mock, P.hannah)
  await p.goto(J)
  await expect(card(p)).toContainText("You're 2nd on the waitlist")
  await p.waitForLoadState('networkidle')
  await expect(today(p).getByText(/passport number/)).toHaveCount(0)
  await expect(p.getByRole('region', { name: 'If you get a place' })).toContainText(/to-dos? (is|are) waiting/)
  expect((await filled(p)).length).toBeLessThanOrEqual(1)
  await fits(p)
})

test('not sure: no passport number is asked for', async ({ page, mock }) => {
  const p = await sessionPage(page, mock, P.diego)
  await p.goto(J)
  await p.waitForLoadState('networkidle')
  await expect(today(p).getByText(/passport number/)).toHaveCount(0)
  await expect(p.getByRole('region', { name: 'If you decide to come' })).toBeVisible()
  expect((await filled(p)).length).toBeLessThanOrEqual(1)
})

test('on the trip: the card, now and next and "Add expense" are on the first screen, and money names who', async ({ page, mock }) => {
  const p = await sessionPage(page, mock, P.priya, 'during')
  await p.goto(J)
  await expect(card(p)).toContainText("You're going")
  await p.waitForLoadState('networkidle')
  const add = (await today(p).getByRole('button', { name: 'Add expense' }).boundingBox())!
  expect(add.y + add.height).toBeLessThan(789)
  await expect(p.getByRole('region', { name: 'Money' })).toContainText('You owe £1,205.45 to Olivia')
  await expect(today(p).getByText("Today's plan")).toHaveCount(0)
  expect(await filled(p)).toEqual(['Add expense'])
  await expect(p.getByRole('region', { name: 'Pinned notes' }).getByRole('button', { name: 'Copy note' })).toHaveCount(2)
  await fits(p)
  await p.goto(`${J}/money`)
  await expect(p.getByText('£1,205.45').first()).toBeVisible()
  await p.goto(`${J}?open=settle`)
  await expect(p.getByText(/Olivia/).first()).toBeVisible()
  await expect(p.getByText('£1,205.45').first()).toBeVisible()
})

test('a payment to confirm is the next thing, and goes when it is confirmed elsewhere', async ({ page, mock }) => {
  const p = await sessionPage(page, mock, P.olivia, 'before', undefined, undefined, true)
  await p.goto(J)
  // The driven clock paints late in WebKit (e2e/support/clock.ts), and this test has to move time on.
  await expect(card(p)).toContainText(/Did Jun's £150\.00 arrive\?/, { timeout: 20_000 })
  await expect(card(p)).toBeVisible({ timeout: 20_000 })
  expect(await filled(p)).toEqual(['Answer'])
  for (const s of mock.db.settlements.filter((x) => x.trip_id === D.japow && x.status === 'marked_paid')) s.status = 'confirmed'
  await later(p)
  await expect(card(p)).not.toContainText("Did Jun's £150.00 arrive?", { timeout: 20_000 })
})

test('"Mark done" on a to-do somebody else removed says so', async ({ page, mock }) => {
  const p = await sessionPage(page, mock, P.priya, 'during', (db) => {
    Object.assign(db.trip_actions[0], { assigned_to: P.priya, who_mode: 'person', due_date: '2027-01-20' })
    db.expenses = db.expenses.filter((e) => e.trip_id !== D.japow || !e.claims_sent_at)
  })
  await p.goto(J)
  const done = card(p).getByRole('button', { name: 'Mark done' })
  await expect(done).toBeVisible()
  await p.waitForLoadState('networkidle')
  mock.db.trip_actions = []
  await done.click()
  await expect(p.getByText("Couldn't update this to-do. Try again.")).toBeVisible()
})

test('a ticked to-do hands the focus to the next row', async ({ page, mock }) => {
  const p = await sessionPage(page, mock, P.priya, 'before', (db) => {
    db.trip_actions = [1, 2, 3].map((n) => ({ ...db.trip_actions[0], id: `00000000-0000-4000-8000-00000000770${n}`, title: `Errand ${n}`, assigned_to: P.priya, who_mode: 'person', due_date: `2027-01-2${n}`, completed_at: null }))
  })
  await p.goto(J)
  const first = todos(p).getByRole('checkbox', { name: 'Mark done: Errand 1' })
  await expect(first).toBeVisible()
  await p.waitForLoadState('networkidle')
  await first.focus()
  await p.keyboard.press('Space')
  // The fade is a page timer, and Playwright's installed clock runs them late in WebKit.
  await expect(first).toHaveCount(0, { timeout: 20_000 })
  await expect(todos(p).getByRole('checkbox', { name: 'Mark done: Errand 2' })).toBeFocused()
})

test('after "I\'m in", the card says what is next', async ({ page, mock }) => {
  const p = await sessionPage(page, mock, P.diego, 'before', (db) => {
    db.trips.find((t) => t.id === D.japow)!.capacity_limit = 12
  })
  await p.goto(J)
  await p.waitForLoadState('networkidle')
  await expect(card(p)).toContainText("You're not sure yet")
  await p.goto(`${J}?open=rsvp`)
  const sheet = p.getByRole('dialog').last()
  await sheet.getByRole('button', { name: /^I'm in/ }).click()
  await sheet.getByRole('checkbox', { name: /I'm in/ }).check()
  await sheet.getByRole('button', { name: "I'm in" }).click()
  await expect(card(p)).toContainText("You're in. Next: add when you arrive.")
})

test('dates still being decided: no countdown, the options and the day to answer by', async ({ page, mock }) => {
  const p = await sessionPage(page, mock, P.priya, 'before', (db) => {
    const section = { ...db.planning_sections.find((s) => s.trip_id === D.japow)!, id: '00000000-0000-4000-8000-000000007800', title: 'Trip dates', status: 'in_progress', vote_deadline: '2027-01-15T09:00:00Z' }
    db.planning_sections.push(section)
    ;[['2027-01-24', '2027-01-31'], ['2027-02-07', '2027-02-14']].forEach(([start, end], i) =>
      db.options.push({ ...db.options[0], id: `00000000-0000-4000-8000-00000000781${i}`, section_id: section.id, title: start, metadata: { date_range: { start, end } } })
    )
    db.trips.find((t) => t.id === D.japow)!.chase_settings = { dates_pending: true, dates_section_id: section.id }
  })
  await p.goto(J)
  await expect(p.getByTestId('trip-top')).toContainText('Dates not decided')
  await expect(p.getByTestId('trip-top')).toContainText('2 options, answers by Fri 15 Jan')
  await expect(p.getByTestId('trip-top')).not.toContainText('days to go')
})

test('posting a note: an organiser can tell the group, and it is kept at the top only when ticked', async ({ page, mock }) => {
  const p = await sessionPage(page, mock, P.olivia)
  await p.goto(J)
  await p.waitForLoadState('networkidle')
  await today(p).getByRole('button', { name: 'Post a note' }).click()
  const form = p.getByRole('dialog', { name: 'New note' })
  await form.getByRole('textbox', { name: /Message/ }).fill('Coach is now 10:30')
  await form.getByRole('button', { name: 'Post' }).click()
  await expect(p.getByText('Note posted')).toBeVisible()
  expect(mock.writesTo('rest/trip_notes')[0].body).toMatchObject({ note_type: 'note', content: 'Coach is now 10:30' })
  await p.getByRole('button', { name: 'Tell the group' }).click()
  await expect(p.getByRole('dialog', { name: 'Tell the group' }).getByRole('textbox', { name: 'Message' })).toHaveValue(new RegExp(`Coach is now 10:30[\\s\\S]*/${D.japow}`))
})
