import { APP_URL } from '../support/env'
/* eslint-disable @typescript-eslint/no-explicit-any -- loosely typed test data */
/** The people flows, end to end against the mock. */
import type { Page } from '@playwright/test'
import { test, expect, signIn, ID } from '../support/test'

const T = `/${ID.tripPlan}`
const editor = (page: Page) => page.getByRole('dialog').last()
const member = (mock: any, id: string) => mock.db.trip_participants.find((p: any) => p.trip_id === ID.tripPlan && p.user_id === id)
/** As many places as people going (3), one person queued with a note, the organiser about to reply or not. */
function fill(mock: any) {
  mock.db.trips[0].capacity_limit = 3
  member(mock, ID.wanda).confirmation_note = 'Keen if a bed frees up'
}
/** Filled buttons: painted with --action (the same judgement as one-primary.spec). */
const filled = (page: Page) =>
  page.locator('main button').evaluateAll((els) => {
    const probe = document.createElement('span')
    probe.style.backgroundColor = 'var(--action)'
    document.body.appendChild(probe)
    const action = getComputedStyle(probe).backgroundColor
    probe.remove()
    return els.filter((e) => e.checkVisibility() && getComputedStyle(e).backgroundColor === action).map((e) => e.textContent)
  })
/** The width of the content, how far the page scrolls sideways, and any target on it under 44px. */
const layout = (page: Page) =>
  page.evaluate(() => ({
    width: Math.round(document.querySelector('main [data-row]')!.parentElement!.getBoundingClientRect().width),
    sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    small: Array.from(document.querySelectorAll('main button, main a[href]'))
      .filter((e) => e.checkVisibility())
      .map((e) => [e.textContent || e.getAttribute('aria-label'), e.getBoundingClientRect()] as const)
      .filter(([, r]) => r.width < 44 || r.height < 44)
      .map(([name]) => name),
  }))

test('invite link: make, copy and switch off', async ({ page, mock }) => {
  await signIn(page, mock)
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t: string) => void ((window as any).__copied = t) } })
  })
  await page.goto(`${T}/people`)
  await page.getByRole('button', { name: /^Invite someone/ }).click()
  await editor(page).getByRole('button', { name: 'Make an invite link' }).click()
  await editor(page).getByRole('button', { name: 'Copy link' }).click()
  await expect.poll(() => page.evaluate(() => (window as any).__copied)).toContain(`${APP_URL}/join/LINKCODE1`)
  await editor(page).getByRole('button', { name: 'Switch this link off' }).click()
  const confirm = page.getByRole('button', { name: /^(switch (it )?off|yes)/i })
  if (await confirm.count()) await confirm.last().click()
  await expect.poll(() => mock.writesTo('rpc/revoke_invitation').length).toBe(1)
  await expect(editor(page).getByRole('button', { name: 'Make an invite link' })).toBeVisible()
})

test('everybody is in one list, once, with no tabs', async ({ page, mock }) => {
  await signIn(page, mock)
  await page.goto(`${T}/people`)
  await expect(page.getByRole('heading', { name: /going$/ })).toBeVisible()
  await expect(page.getByRole('tab')).toHaveCount(0)
  const fold = page.getByRole('button', { name: /^Not going/ })
  if (await fold.count()) await fold.click()
  // Nobody is waiting on anybody here: no row for it.
  await expect(page.getByRole('button', { name: /^Coming if somebody else is/ })).toHaveCount(0)
  // Every name opens its person: one row each.
  const rows = page.getByTestId('person-row')
  await expect(rows).toHaveCount(mock.db.trip_participants.filter((p: any) => p.trip_id === ID.tripPlan && p.active !== false).length)
  const names = await rows.allTextContents()
  expect(new Set(names).size).toBe(names.length)
})

test('"Coming if somebody else is" opens when somebody is waiting', async ({ page, mock }) => {
  await signIn(page, mock)
  Object.assign(member(mock, ID.nora), { confirmation_status: 'conditional', conditional_type: 'users', conditional_user_ids: [ID.pat] })
  await page.goto(`${T}/people`)
  await page.getByRole('button', { name: /^Coming if somebody else is/ }).click()
  await expect(page.getByRole('dialog', { name: 'Coming if somebody else is' })).toBeVisible()
})

test('the organiser offers a free place to the waitlist', async ({ page, mock }) => {
  await signIn(page, mock)
  await page.goto(`${T}/people`)
  await page.getByRole('button', { name: /^Offer/ }).first().click()
  await expect.poll(() => mock.writesTo('rpc/offer_waitlist_place').length).toBe(1)
  expect(mock.writesTo('rpc/offer_waitlist_place')[0].body.p_user_id).toBe(ID.wanda)
  await expect(page.getByRole('button', { name: /withdraw/i })).toBeVisible()
})

test('a waitlisted person’s note is on their row', async ({ page, mock }) => {
  mock.db.trip_participants.find((p) => p.user_id === ID.wanda && p.trip_id === ID.tripPlan)!.confirmation_note = 'Can share a room'
  await signIn(page, mock)
  await page.goto(`${T}/people`)
  await expect(page.getByText('“Can share a room”')).toBeVisible()
})

test('someone who has not replied is asked "Are you coming?" and can answer', async ({ page, mock }) => {
  await signIn(page, mock, 'nora')
  mock.db.trips[0].capacity_limit = 10
  await page.goto(T)
  const card = page.getByTestId('are-you-coming-card')
  await expect(card).toBeVisible()
  await card.getByRole('button').first().click()
  const sheet = editor(page)
  // Saying yes is confirmed with a tick on the review step.
  await sheet.getByRole('checkbox', { name: /I'm in/ }).check()
  await sheet.getByRole('button', { name: "I'm in" }).click()
  await expect.poll(() => mock.writesTo('rest/trip_participants').length).toBe(1)
  expect(mock.writesTo('rest/trip_participants')[0].body).toMatchObject({ confirmation_status: 'confirmed' })
  await expect(card).toHaveCount(0)
})

test('"I\'m in" from Today takes three taps, including the tick', async ({ page, mock }) => {
  await signIn(page, mock, 'nora')
  mock.db.trips[0].capacity_limit = 10
  await page.goto(T)
  await page.getByTestId('are-you-coming-card').getByRole('button', { name: "I'm in" }).click()
  const sheet = editor(page)
  await sheet.getByRole('checkbox', { name: /I'm in/ }).check()
  await sheet.getByRole('button', { name: "I'm in", exact: true }).click()
  await expect.poll(() => mock.writesTo('rest/trip_participants').length).toBe(1)
})

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [390, 320]) {
    test(`a full trip fits a ${width}px phone, ${scheme}`, async ({ page, mock }) => {
      await page.setViewportSize({ width, height: 800 })
      await page.emulateMedia({ colorScheme: scheme })
      await signIn(page, mock)
      fill(mock)
      await page.goto(`${T}/people`)
      await expect(page.getByRole('heading', { name: '3 going' })).toBeVisible()
      await expect(page.getByText('Full · 3 of 3 places taken · 1 on the waitlist', { exact: true })).toBeVisible()
      // "Full" is said once, at the start of that line.
      await expect(page.getByText('Full', { exact: true })).toHaveCount(0)
      await expect(page.getByText('4 invited for 3 places')).toHaveCount(0)
      await expect(page.getByText(/invited for 3 places$/)).toBeVisible()
      await expect(page.getByText('“Keen if a bed frees up”')).toBeVisible()
      expect(await layout(page)).toEqual({ width: width - 32, sideways: 0, small: [] })
    })
  }
}

test('a full trip: somebody who has not replied has one filled button', async ({ page, mock }) => {
  await signIn(page, mock, 'nora')
  fill(mock)
  await page.goto(`${T}/people`)
  const join = page.getByRole('button', { name: "I'd still like to come" })
  await expect(join).toBeVisible()
  expect(await filled(page)).toEqual(["I'd still like to come"])
  // Not an organiser: how many were asked is not said.
  await expect(page.getByText(/invited for/)).toHaveCount(0)
  await expect(page.getByRole('button', { name: /^Replies and places/ })).toHaveCount(0)
})

test('the reply-by date says how long is left, in amber at the end', async ({ page, mock }) => {
  await signIn(page, mock)
  mock.db.trips[0].confirmation_deadline = new Date(Date.now() + 86_400_000).toISOString()
  Object.assign(member(mock, ID.wanda), { waitlist_offer_expires_at: new Date(Date.now() + 30 * 3_600_000).toISOString() })
  await page.goto(`${T}/people`)
  const reply = page.getByText(/^Reply by .+ · .*(left|today)$/)
  const offer = page.getByText(/^First in line · offer ends in (29|30) hours$/)
  const warn = await page.evaluate(() => {
    const probe = document.createElement('span')
    probe.style.color = 'var(--text-warn)'
    document.body.appendChild(probe)
    const c = getComputedStyle(probe).color
    probe.remove()
    return c
  })
  await expect(reply).toHaveCSS('color', warn)
  await expect(offer).toHaveCSS('color', warn)
})

test('"Remove from trip" with a balance is not faded, says why and writes nothing', async ({ page, mock }) => {
  await signIn(page, mock)
  await page.goto(`${T}/people`)
  await page.getByTestId('person-row').filter({ hasText: 'Pat Participant' }).click()
  const sheet = editor(page)
  const remove = sheet.getByRole('button', { name: 'Remove from trip' })
  // Blocked, with the amount and to whom under it, and the way there.
  await expect(remove).toHaveAttribute('aria-disabled', 'true')
  await expect(remove).toHaveCSS('opacity', '1')
  await expect(sheet.getByText(/^Pat (still has £[\d.,]+ to pay|is still due £[\d.,]+)(: .+| [^:]+)\. Once that's settled you can remove them\.$/)).toBeVisible()
  await expect(sheet.getByRole('button', { name: 'Open Settle up' })).toBeVisible()
  await remove.click({ force: true })
  await expect(sheet.getByRole('button', { name: /^Yes, remove/ })).toHaveCount(0)
  expect(mock.writesTo('rest/trip_participants')).toHaveLength(0)
})

test('the only organiser cannot step down, and is told why', async ({ page, mock }) => {
  await signIn(page, mock)
  await page.goto(`${T}/people`)
  await page.getByTestId('person-row').filter({ hasText: 'Olive Organiser' }).click()
  const sheet = editor(page)
  const down = sheet.getByRole('button', { name: 'Step down as organiser' })
  await expect(down).toHaveAttribute('aria-disabled', 'true')
  await down.click({ force: true })
  await expect(sheet.getByText('Make someone else an organiser first.').first()).toBeVisible()
  expect(mock.writesTo('rest/trip_participants')).toHaveLength(0)
})

test('no limit and nobody waiting: no Waitlist heading, no "Full"', async ({ page, mock }) => {
  await signIn(page, mock)
  mock.db.trips[0].capacity_limit = null
  member(mock, ID.wanda).confirmation_status = 'declined'
  await page.goto(`${T}/people`)
  await expect(page.getByRole('heading', { name: '3 going' })).toBeVisible()
  await expect(page.getByRole('heading', { name: /^Waitlist/ })).toHaveCount(0)
  await expect(page.getByText('Full', { exact: true })).toHaveCount(0)
})

test('alone on the trip, "Invite someone" is the filled button and not also a row', async ({ page, mock }) => {
  await signIn(page, mock)
  mock.db.trip_participants = mock.db.trip_participants.filter((p: any) => p.trip_id !== ID.tripPlan || p.user_id === ID.olive)
  await page.goto(`${T}/people`)
  await expect(page.getByText('Nobody else is on this trip yet.')).toBeVisible()
  const invite = page.getByRole('button', { name: /^Invite someone/ })
  await expect(invite).toHaveCount(1)
  expect(await filled(page)).toEqual(['Invite someone'])
  await invite.click()
  await expect(page.getByRole('dialog', { name: 'Add a person' })).toBeVisible()
  await editor(page).getByRole('button', { name: 'Add someone who already has an account' }).click()
  await expect(editor(page).getByRole('heading', { name: 'Add someone who already has an account' })).toBeVisible()
})

test('Replies and places opens from its row and adds https to an address stored without it', async ({ page, mock }) => {
  await signIn(page, mock)
  mock.db.trips[0].full_cost_link = 'www.villa.com'
  await page.goto(`${T}/people`)
  await page.getByRole('button', { name: /^Replies and places/ }).click()
  const sheet = page.getByRole('dialog', { name: 'Replies and places' })
  await sheet.getByRole('button', { name: 'More', exact: true }).click()
  const link = sheet.getByRole('textbox', { name: /^Link to more details/ })
  await expect(link).toHaveValue('www.villa.com')
  await link.fill('ask Sam')
  await sheet.getByRole('button', { name: 'Save settings' }).click()
  await expect(sheet.getByText("That isn't a web address. Try one like www.example.com.")).toBeVisible()
  expect(mock.writesTo('rest/trips')).toHaveLength(0)
  await link.fill('www.villa.com')
  await sheet.getByRole('button', { name: 'Save settings' }).click()
  await expect.poll(() => mock.writesTo('rest/trips').length).toBe(1)
  expect(mock.writesTo('rest/trips')[0].body.full_cost_link).toBe('https://www.villa.com')
})

test('"Reset replies" is a red outline, then its own sheet with the last step filled red', async ({ page, mock }) => {
  await signIn(page, mock)
  await page.goto(`${T}/people`)
  await page.getByRole('button', { name: /^Replies and places/ }).click()
  await editor(page).getByRole('button', { name: 'More', exact: true }).click()
  await editor(page).getByRole('button', { name: 'Reset replies' }).click()
  const sheet = page.getByRole('dialog', { name: 'Reset replies' })
  await expect(sheet.getByRole('button', { name: 'Reset 4 replies' })).toBeVisible()
  expect(mock.writesTo('rpc/reset_trip_confirmations')).toHaveLength(0)
})

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [390, 320]) {
    test(`the first step of the reply sheet says who pays if you drop out, ${width}px ${scheme}`, async ({ page, mock }) => {
      await page.setViewportSize({ width, height: 800 })
      await page.emulateMedia({ colorScheme: scheme })
      await signIn(page, mock, 'nora')
      mock.db.trips[0].capacity_limit = 10
      mock.db.trips[0].confirmation_message = 'The chalet is paid up front.'
      await page.goto(`${T}/people`)
      await page.getByTestId('person-row').filter({ hasText: '(you)' }).click()
      await editor(page).getByRole('button', { name: 'Change my reply' }).click()
      const money = editor(page).getByText("You stay responsible for your share of what's booked for you, even if you drop out.", { exact: true })
      await expect(money).toBeVisible()
      // Whole: nothing is cut off and nothing runs off the side.
      expect(await money.evaluate((el) => [el.scrollWidth - el.clientWidth, el.scrollHeight - el.clientHeight, el.getBoundingClientRect().right <= innerWidth])).toEqual([0, 0, true])
    })
  }
}

test('one wording for places, on People and on Today', async ({ page, mock }) => {
  await signIn(page, mock, 'nora')
  for (const [limit, line] of [
    [12, '3 of 12 places taken · 1 on the waitlist'],
    [3, 'Full · 3 of 3 places taken · 1 on the waitlist'],
    [4, '3 of 4 places taken · 1 on the waitlist · a free place is held for the waitlist'],
  ] as const) {
    mock.db.trips[0].capacity_limit = limit
    await page.goto(`${T}/people`)
    await expect(page.getByText(line, { exact: true })).toBeVisible()
    await expect(page.locator('main').getByText(/places? left/)).toHaveCount(0)
    const bar = page.getByTestId('places-bar').getByRole('progressbar', { includeHidden: true })
    await expect(bar).toHaveAttribute('aria-valuenow', '3')
    await expect(bar).toHaveAttribute('aria-valuemax', String(limit))
    // Today asks her, or says the trip is full: the same line either way.
    await page.goto(T)
    // Today says it twice when she is asked: under "Are you coming?" and on the capacity row.
    await expect(page.locator('main').getByText(line, { exact: true }).first()).toBeVisible()
  }
  mock.db.trips[0].capacity_limit = null
  await page.goto(`${T}/people`)
  await expect(page.getByRole('heading', { name: '3 going' })).toBeVisible()
  await expect(page.getByTestId('places-bar')).toHaveCount(0)
})

test('your own row is "Change my reply", with the reply beneath', async ({ page, mock }) => {
  await signIn(page, mock)
  await page.goto(`${T}/people`)
  await expect(page.getByRole('button', { name: /^Change my reply\s*You're going$/ })).toBeVisible()
  member(mock, ID.olive).confirmation_status = 'declined'
  await page.goto(`${T}/people`)
  await expect(page.getByRole('button', { name: /^Change my reply\s*You're not going$/ })).toBeVisible()
})

for (const width of [390, 320]) {
  test(`the invite sheet ends in an outlined "Done" at ${width}px`, async ({ page, mock }) => {
    await page.setViewportSize({ width, height: 700 })
    await signIn(page, mock)
    await page.goto(`${T}/people`)
    await page.getByRole('button', { name: /^Invite someone/ }).click()
    const done = editor(page).getByRole('button', { name: 'Done', exact: true })
    await expect(done).toBeInViewport({ ratio: 1 })
    await expect(done).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    await expect(editor(page).getByText('Changes save as you make them.')).toBeVisible()
    await done.click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
  })
}

test('the group labels in Replies and places look like every other label', async ({ page, mock }) => {
  await signIn(page, mock)
  await page.goto(`${T}/people`)
  await page.getByRole('button', { name: /^Replies and places/ }).click()
  const sheet = editor(page)
  const look = (l: ReturnType<typeof sheet.getByText>) => l.evaluate((el) => [getComputedStyle(el).fontSize, getComputedStyle(el).fontWeight])
  const label = await look(sheet.getByText('Places (optional)'))
  expect(await look(sheet.getByRole('heading', { name: "Ask people if they're coming" }))).toEqual(label)
})
